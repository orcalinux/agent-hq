import { api, type ChatImagePayload } from '@/api/client';
import { useWorkspaceStore } from '@/store/useWorkspaceStore';
import type { AgentProfile, KanbanTaskCard, MissionState, ProposedFileChange } from '@/types';
import {
  autoAppliesChanges,
  blameTasks,
  checkpointProposals,
  evidencedQaIssues,
  finalFileDigest,
  qaIssueKey,
  replaceMergedProposals,
  resolveNonOverlappingConflicts,
  reworkClosure,
  runCreatedTests,
  runModifiedTests,
  selectAutoApply,
  selectQaReworkTargets,
  verificationCouldNotRun,
} from '../approval';
import { compactToolHistory } from '../computerPolicy';
import { isMemoryPath, memoryBrief, noteFeedback } from '../memory';
import { compactFileOutputs, extractFileBlocks, parseQaVerdict, stripThinking, truncate } from '../orchestratorParsing';
import { progressBrief } from '../progress';
import { MAX_PROJECT_TURNS, parseProjectRequest, PROJECT_TOOL_INSTRUCTIONS } from '../projectTools';
import {
  activeContinuityContext,
  attachmentContext,
  projectContext,
  projectToolReply,
  recordModelResult,
} from './contextBuilder';
import { callAgent, toChatImages, type CallResult } from './modelCaller';
import { autoApplyChanges, revertProposedChange } from './proposedChanges';
import { agentsState, currentMission, isAbort, QA_TASK_ID, servedByTask, taskById } from './state';
import { usageTokens } from './taskRunner';

const MAX_QA_LOOPS = 2;
/** Task-rework rounds caused by a failing verification that the integrator could not repair. Counted apart from QA rejections. */
const MAX_VERIFY_LOOPS = 3;
/** Extra rework rounds granted only when QA finds an evidenced defect the team has never been asked to fix. */
const MAX_NEW_DEFECT_ROUNDS = 2;
/** Rounds in which one integrator fixes the team's combined files against the real verification output. */
const MAX_REPAIR_ROUNDS = 3;
const MAX_MERGE_ROUNDS = 2;

async function resolveProjectReads(
  messages: Array<{ role: 'user' | 'assistant'; content: string; images?: ChatImagePayload[] }>,
  ask: () => Promise<CallResult>,
  exhaustedMessage: string,
): Promise<CallResult> {
  let result = await ask();
  for (let turn = 0; ; turn++) {
    const parsed = parseProjectRequest(result.text);
    if (!parsed) break;
    if (turn >= MAX_PROJECT_TURNS) throw new Error(exhaustedMessage);
    messages.push({ role: 'assistant', content: result.text }, { role: 'user', content: await projectToolReply(parsed) });
    compactToolHistory(messages, 4);
    result = await ask();
  }
  return result;
}

export async function verifyNow(command: string) {
  const res = await useWorkspaceStore.getState().runCommand(command);
  const raw = `${res.stdout ?? ''}\n${res.stderr ?? ''}`.trim();
  const verification = { command, exitCode: res.exitCode ?? null, output: truncate(raw, 20_000), durationMs: res.durationMs ?? 0, ranAt: Date.now() };
  agentsState().updateMission({ verification });
  const passed = res.exitCode === 0;
  const unrunnable = !passed && (!!res.rejected || verificationCouldNotRun(res.exitCode ?? null, raw));
  const why = res.rejected ? String(res.stderr) : raw.split('\n').find((line) => line.trim()) ?? `exit ${res.exitCode}`;
  return { passed, unrunnable, raw, why, verification, exitCode: res.exitCode };
}

type Verified = Awaited<ReturnType<typeof verifyNow>>;

export async function runDeterministicMerge(signal: AbortSignal): Promise<{ merged: string[]; unresolved: string[] }> {
  const store = agentsState();
  const mission = currentMission();
  if (!mission) return { merged: [], unresolved: [] };
  const conflicted = selectAutoApply(mission.proposedChanges ?? [], mission.tasks).conflicted;
  if (!conflicted.length) return { merged: [], unresolved: [] };

  const clashPaths = [...new Set(conflicted.map((c) => c.path))];
  const baseByPath: Record<string, string | null | undefined> = {};
  for (const path of clashPaths) {
    signal.throwIfAborted();
    try {
      const disk = await api.readFileIfExists(path);
      if (disk && typeof disk.exists === 'boolean') {
        baseByPath[path] = disk.exists ? (disk.binary ? undefined : disk.content) : null;
      } else if (disk && typeof disk.content === 'string') {
        baseByPath[path] = disk.content;
      }
    } catch (err) {
      if (isAbort(err)) throw err;
      // Leave undefined so resolveNonOverlappingConflicts falls back to previousContent or keeps originals safely.
    }
  }
  const integratorId = store.agents['agent-architect']?.id ?? store.agents['agent-manager']?.id;
  const resolution = resolveNonOverlappingConflicts(
    currentMission()?.proposedChanges ?? [],
    currentMission()?.tasks ?? [],
    baseByPath,
    integratorId,
  );
  if (resolution.merged.length) {
    store.updateMission({ proposedChanges: resolution.changes });
    store.logActivity({
      kind: 'info',
      level: 'success',
      runId: mission.id,
      agentId: integratorId,
      text: `Auto-merged non-overlapping edits via 3-way merge: ${resolution.merged.join(', ')}`,
    });
  }
  return { merged: resolution.merged, unresolved: resolution.unresolved };
}

export async function mergeConflictingChanges(signal: AbortSignal): Promise<{ merged: string[]; unresolved: string[] }> {
  const store = agentsState();
  const mission = currentMission();
  const merged: string[] = [];
  const unresolved: string[] = [];
  if (!mission) return { merged, unresolved };
  const clashing = new Map<string, ProposedFileChange[]>();
  for (const change of selectAutoApply(mission.proposedChanges ?? [], mission.tasks).conflicted) {
    clashing.set(change.path, [...(clashing.get(change.path) ?? []), change]);
  }
  if (!clashing.size) return { merged, unresolved };
  const integrator = store.agents['agent-architect'] ?? store.agents['agent-manager'];
  if (!integrator) return { merged, unresolved: [...clashing.keys()] };
  const workTasks = mission.tasks.filter((t) => t.id !== QA_TASK_ID);
  const modelOverride = workTasks.find((t) => t.complexity === 'complex' && t.model)?.model ?? workTasks.find((t) => t.model)?.model;
  store.setAgentStatus(integrator.id, 'coding', 'Merging files changed by several tasks');
  try {
    for (const [path, versions] of clashing) {
      signal.throwIfAborted();
      const base = await api.readFileIfExists(path);
      const titleOf = (taskId: string) => mission.tasks.find((t) => t.id === taskId)?.title ?? taskId;
      store.logActivity({ kind: 'info', level: 'info', runId: mission.id, agentId: integrator.id, text: `${integrator.name} is merging ${versions.length} versions of ${path} written by separate tasks` });
      let content: string | undefined;
      if (versions.some((version) => version.content.length > 60_000) || (base?.content?.length ?? 0) > 60_000) {
        unresolved.push(path);
        continue;
      }
      const messages: Array<{ role: 'user' | 'assistant'; content: string }> = [{
        role: 'user',
        content: `Request:\n${mission.prompt}${await attachmentContext(mission.contextFiles)}\n\nCurrent file on disk:\n${base?.content ?? '(does not exist yet)'}\n\n${versions.map((v, index) => `VERSION ${index + 1} — from task "${titleOf(v.taskId)}":\n${v.content}`).join('\n\n')}`,
      }];
      for (let round = 1; round <= MAX_MERGE_ROUNDS && content === undefined; round++) {
        const result = await callAgent(integrator, {
          system: `${integrator.systemPrompt}\n\nYou are the integrator. Several engineers changed the same file independently, each without seeing the others' work. Produce ONE version of the file that contains every change from every version: all new functions, flags, options, fields and fixes. Where two versions changed the same lines, combine them so both behaviours still hold. Keep unrelated existing code as it is. Do not drop a change because another version looks similar.\nOutput the complete merged file in one fenced block whose info string contains path=${path}, and nothing else of substance.`,
          messages,
          signal,
          note: `Merge ${path}, round ${round}`,
          countInRun: true,
          modelOverride,
        });
        const blocks = extractFileBlocks(result.text);
        if (blocks.length === 1 && blocks[0].path === path && blocks[0].content.trim()) {
          content = blocks[0].content;
        } else {
          messages.push({ role: 'assistant', content: result.text }, { role: 'user', content: `The merge was not accepted: return exactly one complete, nonempty file block with path=${path}. Both original proposals remain unchanged.` });
        }
      }
      if (content === undefined) {
        unresolved.push(path);
        store.logActivity({ kind: 'info', level: 'warn', runId: mission.id, agentId: integrator.id, text: `${integrator.name} could not produce a merged ${path}` });
        continue;
      }
      const keep = versions[0];
      const mergedChange: ProposedFileChange = {
        id: `merge:${path}:${crypto.randomUUID()}`, path, content, taskId: keep.taskId, agentId: integrator.id,
        sourceTaskIds: [...new Set(versions.flatMap((version) => [version.taskId, ...(version.sourceTaskIds ?? [])]))],
        status: 'pending',
      };
      await api.stageWorker(mission.id, `merge-${crypto.randomUUID()}`, 1, [{ path, content }]);
      store.updateMission({
        proposedChanges: replaceMergedProposals(currentMission()?.proposedChanges ?? [], versions, mergedChange),
      });
      merged.push(path);
      store.logActivity({ kind: 'info', level: 'success', runId: mission.id, agentId: integrator.id, text: `Merged ${versions.length} versions of ${path} into one` });
    }
  } finally {
    store.setAgentStatus(integrator.id, 'idle');
  }
  return { merged, unresolved };
}

/** Project files a failure output names, read from disk, that are not already among the written changes. */
export async function filesNamedIn(output: string, skip: Set<string>, limit = 10): Promise<Array<{ path: string; content: string }>> {
  const tree = useWorkspaceStore.getState().tree.filter((entry) => entry.type === 'file' && !skip.has(entry.path)).map((entry) => entry.path);
  const named = tree.filter((path) => output.includes(path)).slice(0, limit);
  const files = await Promise.all(named.map(async (path) => ({ path, content: (await api.readFileIfExists(path))?.content ?? null })));
  return files.filter((file): file is { path: string; content: string } => typeof file.content === 'string');
}

/**
 * When the team's combined files fail verification, one integrator sees all of them with the real output and returns
 * corrected files, which are written and verified again. This is the edit-and-test loop a single coding agent runs,
 * and it fixes the cross-task mismatches that per-task rework cannot see. Returns the repairs that made it pass, or
 * undoes them and returns null.
 */
export async function repairIntegration(command: string, failure: Verified, signal: AbortSignal): Promise<{ result: Verified; added: string[] } | null> {
  const store = agentsState();
  const mission = currentMission()!;
  const integrator = store.agents['agent-architect'] ?? store.agents['agent-manager'];
  if (!integrator) return null;
  const workTasks = mission.tasks.filter((t) => t.id !== QA_TASK_ID);
  const modelOverride = workTasks.find((t) => t.complexity === 'complex' && t.model)?.model ?? workTasks.find((t) => t.model)?.model;
  const added: string[] = [];
  const repairIds: string[] = [];
  let keepRepairs = false;
  let last = failure;
  store.setAgentStatus(integrator.id, 'coding', 'Integrating the team\'s changes');
  try {
    for (let round = 1; round <= MAX_REPAIR_ROUNDS; round++) {
      const applied = new Map<string, ProposedFileChange>();
      for (const change of currentMission()?.proposedChanges ?? []) if (change.status === 'applied') applied.set(change.path, change);
      const related = await filesNamedIn(last.raw, new Set(applied.keys()));
      const written = [...applied.values()].map((c) => `FILE ${c.path} (written by ${c.taskId})\n${c.content}`).join('\n\n');
      const ownTests = runCreatedTests(currentMission()?.proposedChanges ?? []);
      const modifiedTests = runModifiedTests(currentMission()?.proposedChanges ?? []);
      const modTestNote = modifiedTests.length
        ? `\n\nExisting test files modified by the team during this run (${modifiedTests.join(', ')}): keep every pre-existing test in them intact, while any new test assertions added during this run are held to the requirements and may be corrected (or moved into a new test file) if wrong.`
        : '';
      const testNote = (ownTests.length
        ? `\n\nTests created by the team during this run (not part of the original project): ${ownTests.join(', ')}. These are part of the candidate and may be wrong. If one contradicts the request or the attached requirements, correct that test and state the requirement it contradicted. Tests that existed before this run are the project's contract and stay protected.`
        : '') + modTestNote;
      store.logActivity({ kind: 'verification', level: 'info', runId: mission.id, agentId: integrator.id, text: `${integrator.name} is fixing the combined changes against the verification output (round ${round} of ${MAX_REPAIR_ROUNDS})` });
      const messages: Array<{ role: 'user' | 'assistant'; content: string }> = [{
        role: 'user',
        content: `Request:\n${mission.prompt}${await attachmentContext(mission.contextFiles)}\n\nVerification command: ${command} (exit ${last.exitCode})\nOutput (end):\n${last.raw.slice(-12_000)}\n\nFiles the team wrote:\n${truncate(written, 140_000)}${
          related.length ? `\n\nOther project files named in the output:\n${truncate(related.map((file) => `FILE ${file.path}\n${file.content}`).join('\n\n'), 40_000)}` : ''}${testNote}\n\n${projectContext()}`,
      }];
      const ask = () => callAgent(integrator, {
        system: `${integrator.systemPrompt}\n\nYou are the integrator. Several engineers each wrote part of the change below, and their files are now in the project together. The verification command fails. Find why from the real output and fix the code so it passes while still meeting the request. Usually the cause is a mismatch between files (signatures, names, data formats) or one missing piece.\nRules: never delete, skip or weaken tests that existed before this run to make them pass; fix the code. A test the team created during this run is held to the requirements, not the other way round: when it asserts behaviour the requirements contradict, correct the test. Keep every behaviour the request asks for. Add a focused regression test for any defect that is not already covered by the failing tests. Output each file you change in full in a fenced block whose info string contains path=<relative path>, and only the files you change. You must output at least one file; asking the user is not possible during a run. Keep explanations to a few lines.`,
        messages,
        signal,
        note: `Integration repair, round ${round}`,
        countInRun: true,
        modelOverride,
        toolNotice: PROJECT_TOOL_INSTRUCTIONS,
      });
      const result = await resolveProjectReads(messages, ask, 'Integration exhausted its project read turns.');
      const blocks = extractFileBlocks(result.text).filter((file) => !isMemoryPath(file.path));
      if (!blocks.length) {
        if (round < MAX_REPAIR_ROUNDS) {
          last = { ...last, raw: `${last.raw}\n\nYour previous answer changed no files:\n${truncate(stripThinking(result.text), 3_000)}\nNo one can answer questions during the run. Decide from the request and the attached requirements, and output the corrected files.` };
          continue;
        }
        break;
      }
      const candidates = (currentMission()?.proposedChanges ?? []).map((c) => (c.status === 'applied' ? { ...c, status: 'pending' as const } : c));
      const fallbackTask = blameTasks(last.raw, candidates, workTasks)[0]?.id ?? workTasks[0].id;
      const repairs: ProposedFileChange[] = blocks.map((file) => ({
        id: `integration:${file.path}:${crypto.randomUUID()}`,
        path: file.path,
        content: file.content,
        taskId: applied.get(file.path)?.taskId ?? fallbackTask,
        agentId: integrator.id,
        status: 'pending',
      }));
      const preserved = await api.stageWorker(mission.id, `integration-${mission.qaRejectCount ?? 0}`, round, [
        ...[...applied.values()].map(({ path, content }) => ({ path, content })),
        ...blocks,
      ]);
      store.logActivity({ kind: 'verification', level: 'info', runId: mission.id, text: preserved.path ? `Integration round ${round} recovery copy: ${preserved.path}` : preserved.reason ?? 'Integration changes are retained as proposals.' });
      store.updateMission({ proposedChanges: [...(currentMission()?.proposedChanges ?? []), ...repairs] });
      repairIds.push(...repairs.map((repair) => repair.id));
      const outcome = await autoApplyChanges();
      const ids = new Set(repairs.map((r) => r.id));
      added.push(...(currentMission()?.proposedChanges ?? []).filter((c) => ids.has(c.id) && c.status === 'applied').map((c) => c.id));
      if (outcome.failed) break;
      last = await verifyNow(command);
      store.logActivity({ kind: 'verification', level: last.passed ? 'success' : 'error', runId: mission.id, agentId: integrator.id, text: `Verification ${last.passed ? 'passed' : `failed (exit ${last.exitCode})`} after ${integrator.name}'s round ${round} (${repairs.length} file${repairs.length === 1 ? '' : 's'})` });
      if (last.passed) {
        keepRepairs = true;
        return { result: last, added };
      }
      if (last.unrunnable) break;
    }
    return null;
  } finally {
    if (!keepRepairs) {
      for (const id of [...repairIds].reverse()) {
        await revertProposedChange(id);
        store.setProposedChangeStatus(id, 'discarded');
      }
    }
    store.setAgentStatus(integrator.id, 'idle');
  }
}

async function verifyAskModeWorktree(command: string, mission: MissionState, qaAttempt: number, signal: AbortSignal) {
  const store = agentsState();
  let verificationNote = '';
  let verified = false;
  let verifiedProposals: ProposedFileChange[] | null = null;

  const { apply: cleanProposals, conflicted } = selectAutoApply(
    currentMission()?.proposedChanges ?? [],
    currentMission()?.tasks ?? [],
  );
  const cleanFiles = cleanProposals.map((c) => ({ path: c.path, content: c.content }));
  const clashPaths = [...new Set(conflicted.map((c) => c.path))];
  let staged: Awaited<ReturnType<typeof api.stageWorker>> | null = null;
  let stageError: string | null = null;
  try {
    staged = await api.stageWorker(mission.id, 'ask-verify', qaAttempt, cleanFiles);
  } catch (err) {
    if (isAbort(err)) throw err;
    stageError = (err as Error).message || 'Could not create an isolated Git worktree.';
  }
  signal.throwIfAborted();
  if (!staged || staged.kind !== 'worktree' || !staged.path) {
    const reason = stageError ?? staged?.reason ?? 'Isolated Git worktree verification is unavailable in this workspace.';
    store.logActivity({
      kind: 'verification',
      level: 'info',
      runId: mission.id,
      text: `Verification "${command}" was not run in Ask mode (${reason}). Main workspace was not modified; run it after applying proposals.`,
    });
    return { verificationNote, verified, verifiedProposals };
  }

  store.logActivity({
    kind: 'verification',
    level: 'info',
    runId: mission.id,
    text: `Running verification in isolated Git worktree (${staged.path}) without modifying the main workspace: ${command}`,
  });
  let res: Awaited<ReturnType<typeof api.verifyWorker>>;
  try {
    res = await api.verifyWorker(staged.path, command);
  } catch (err) {
    if (isAbort(err)) throw err;
    res = {
      ok: false,
      command,
      stdout: '',
      stderr: (err as Error).message || 'Isolated worktree verification failed to run.',
      exitCode: null,
      durationMs: 0,
    };
  }
  signal.throwIfAborted();
  const raw = `${res.stdout ?? ''}\n${res.stderr ?? ''}`.trim();
  const verification = {
    command,
    exitCode: res.exitCode ?? null,
    output: truncate(raw, 20_000),
    durationMs: res.durationMs ?? 0,
    ranAt: Date.now(),
  };
  store.updateMission({ verification });
  const passed = res.exitCode === 0 && !res.rejected;
  const unrunnable = !passed && (!!res.rejected || verificationCouldNotRun(res.exitCode ?? null, raw));
  const why = res.rejected ? String(res.stderr) : raw.split('\n').find((line) => line.trim()) ?? `exit ${res.exitCode}`;
  store.logActivity({
    kind: 'verification',
    level: unrunnable ? 'warn' : passed ? 'success' : 'error',
    runId: mission.id,
    text: unrunnable
      ? `Isolated worktree verification could not run, so it says nothing about the code: ${why}`
      : `Isolated worktree verification ${passed ? 'passed (exit 0)' : `failed (exit ${res.exitCode})`} without modifying the main workspace`,
  });
  const conflictCaveat = clashPaths.length
    ? ` Note: unresolved conflicted file(s) (${clashPaths.join(', ')}) were not staged and remain for manual review.`
    : '';
  if (unrunnable) {
    verificationNote = `\n\nVerification: "${command}" could not run in the isolated Git worktree (${why}).${conflictCaveat}`;
  } else if (passed) {
    verificationNote = `\n\nVerification: "${command}" passed (exit 0) when run in an isolated Git worktree on the proposed changes.${conflictCaveat} Output (end):\n${raw.slice(-1500)}`;
    verified = clashPaths.length === 0;
    if (verified) {
      const alreadyApplied = (currentMission()?.proposedChanges ?? []).filter((c) => c.status === 'applied');
      verifiedProposals = [...alreadyApplied, ...cleanProposals.map((c) => ({ ...c, status: 'applied' as const }))];
    }
  } else {
    verificationNote = `\n\nVerification: "${command}" failed (exit ${res.exitCode ?? 'unknown'}) when run in an isolated Git worktree on the proposed changes.${conflictCaveat} Output (end):\n${raw.slice(-1500)}`;
  }
  return { verificationNote, verified, verifiedProposals };
}

async function verifyAutoModeCandidate(args: {
  command: string;
  mission: MissionState;
  qa: AgentProfile;
  workTasks: KanbanTaskCard[];
  mergeOutcome: { merged: string[]; unresolved: string[] };
  signal: AbortSignal;
}): Promise<
  | { earlyOutcome: 'rejected' | 'retry'; candidateApplied: string[]; verificationNote: string; verified: boolean }
  | { earlyOutcome: null; candidateApplied: string[]; verificationNote: string; verified: boolean }
> {
  const store = agentsState();
  const { command, mission, qa, workTasks, mergeOutcome, signal } = args;
  const pendingBefore = new Set((currentMission()?.proposedChanges ?? []).filter((c) => c.status === 'pending').map((c) => c.id));
  const written = await autoApplyChanges();
  if (written.failed || currentMission()?.proposedChanges?.some((change) => change.status === 'pending')) {
    const left = mergeOutcome.unresolved.length ? ` Could not merge: ${mergeOutcome.unresolved.join(', ')}.` : '';
    throw new Error(`Verification cannot certify this candidate: some proposed files could not be written or have unresolved conflicts.${left}`);
  }
  let candidateApplied = (currentMission()?.proposedChanges ?? []).filter((c) => c.status === 'applied' && pendingBefore.has(c.id)).map((c) => c.id);
  store.logActivity({ kind: 'verification', level: 'info', runId: mission.id, text: `Running verification on the proposed changes: ${command}` });
  let check = await verifyNow(command);
  const firstFailure = check;
  store.logActivity({
    kind: 'verification',
    level: check.unrunnable ? 'warn' : check.passed ? 'success' : 'error',
    runId: mission.id,
    text: check.unrunnable ? `Verification could not run, so it says nothing about the code: ${check.why}` : `Verification ${check.passed ? 'passed' : `failed (exit ${check.exitCode})`}`,
  });
  if (check.unrunnable) {
    store.setAgentStatus(qa.id, 'idle');
    store.updateTask(QA_TASK_ID, { status: 'pending', progress: 0 });
    throw new Error(`Verification "${command}" could not run: ${check.why}. Install or configure the test runner in this project's environment, then Resume. The candidate files are preserved; no QA approval was issued.`);
  }
  if (!check.passed && !check.unrunnable) {
    try {
      const repaired = await repairIntegration(command, check, signal);
      if (repaired) {
        check = repaired.result;
        candidateApplied = [...candidateApplied, ...repaired.added];
      }
    } catch (error) {
      await withdrawCandidate(candidateApplied);
      throw error;
    }
  }
  if (check.unrunnable) throw new Error(`Verification "${command}" became unavailable during repair: ${check.why}. Fix the environment and Resume; no QA approval was issued.`);
  const { passed, raw, verification } = check;
  if (!passed) {
    await withdrawCandidate(candidateApplied);
    const tail = firstFailure.raw.slice(-4000);
    noteFeedback(mission.id, { agentId: 'team', source: 'verification', text: `"${command}" failed (exit ${firstFailure.exitCode}): ${tail.slice(-500)}` });
    const rejectCount = (currentMission()?.qaRejectCount ?? 0) + 1;
    const verifyLoops = (currentMission()?.verifyLoopCount ?? 0) + 1;
    store.updateMission({ qaRejectCount: rejectCount, verifyLoopCount: verifyLoops, status: 'qa_loopback' });
    store.setAgentStatus(qa.id, 'idle');
    if (verifyLoops > MAX_VERIFY_LOOPS) {
      await restorePassingCandidate(`Verification failed after ${MAX_VERIFY_LOOPS} rework rounds.`);
      store.updateTask(QA_TASK_ID, { status: 'rejected', progress: 100, qaFeedback: `Verification "${command}" still failed after ${MAX_VERIFY_LOOPS} rework rounds.` });
      return { earlyOutcome: 'rejected', candidateApplied, verificationNote: '', verified: false };
    }
    const current = currentMission()!;
    for (const task of reworkClosure(blameTasks(tail, current.proposedChanges ?? [], workTasks), workTasks)) {
      recordModelResult(servedByTask.get(task.id) ?? task.model, false);
      const feedback = `Verification "${command}" failed (exit ${firstFailure.exitCode}) on the changes the team proposed. Fix the cause. Output (end):\n${tail}`;
      store.updateTask(task.id, { status: 'rejected', qaFeedback: feedback, stage: 'implementation' });
      noteFeedback(mission.id, { agentId: task.assignedAgentId, source: 'verification', text: `${task.title}: ${tail.slice(-300)}`, taskId: task.id });
    }
    store.updateTask(QA_TASK_ID, { status: 'pending', progress: 0 });
    return { earlyOutcome: 'retry', candidateApplied, verificationNote: '', verified: false };
  }
  const verificationNote = `\n\nVerification: "${command}" passed (exit 0) when run on the proposed changes. Output (end):\n${raw.slice(-1500)}`;
  if (passed) {
    const current = currentMission()!;
    store.updateMission({ passingCandidate: structuredClone({ changes: current.proposedChanges ?? [], tasks: current.tasks, verification }) });
  }
  return { earlyOutcome: null, candidateApplied, verificationNote, verified: passed };
}

async function handleQaRejection(args: {
  verdict: ReturnType<typeof parseQaVerdict>;
  verified: boolean;
  verifiedProposals: ProposedFileChange[] | null;
  candidateApplied: string[];
  ownTests: string[];
  workTasks: KanbanTaskCard[];
  mission: MissionState;
  qa: AgentProfile;
}): Promise<'rejected' | 'retry' | 'retained'> {
  const store = agentsState();
  const { verdict, verified, verifiedProposals, candidateApplied, ownTests, workTasks, mission, qa } = args;
  if (verified) {
    const available = new Set(useWorkspaceStore.getState().tree.filter((entry) => entry.type === 'file').map((entry) => entry.path));
    const verifiedPaths = new Set((verifiedProposals ?? []).map((entry) => entry.path));
    const paths = [...new Set(verdict.issues.map((issue) => issue.path).filter((path): path is string => !!path && available.has(path) && !verifiedPaths.has(path)))];
    const inspected = await Promise.all(paths.map(async (path) => ({ path, content: (await api.readFileIfExists(path))?.content })));
    const issues = evidencedQaIssues(verdict, verifiedProposals ?? (currentMission()?.proposedChanges ?? []), inspected.filter((file): file is { path: string; content: string } => typeof file.content === 'string'));
    if (!issues.length) {
      store.updateMission({ qaConcerns: `Verification passed; QA raised advisory concerns without a concrete code citation: ${verdict.summary}` });
      store.updateTask(QA_TASK_ID, { status: 'completed', progress: 100, completedAt: Date.now(), qaFeedback: verdict.summary });
      store.logActivity({ kind: 'qa', level: 'warn', runId: mission.id, text: 'Kept the verified changes. QA supplied no concrete code evidence for rejection; its concerns remain visible.' });
      return 'retained';
    }
    verdict.issues = issues;
  } else {
    await withdrawCandidate(candidateApplied);
  }
  const rejectCount = (currentMission()?.qaRejectCount ?? 0) + 1;
  const reviewRejects = (currentMission()?.qaReviewRejectCount ?? 0) + 1;
  const raised = new Set(currentMission()?.qaRaisedIssues ?? []);
  const repeated = new Set(verdict.issues.filter((issue) => raised.has(qaIssueKey(issue))).map(qaIssueKey));
  const fresh = verdict.issues.filter((issue) => !repeated.has(qaIssueKey(issue)));
  const newDefectRound = verified && fresh.length > 0 && reviewRejects <= MAX_QA_LOOPS + MAX_NEW_DEFECT_ROUNDS;
  store.updateMission({ qaRejectCount: rejectCount, qaReviewRejectCount: reviewRejects, status: 'qa_loopback', qaRaisedIssues: [...raised, ...fresh.map(qaIssueKey)] });
  const flagged = new Set(verdict.issues.map((i) => i.taskId).filter(Boolean));
  const targets = selectQaReworkTargets(flagged, workTasks);
  store.logActivity({ kind: 'qa', level: 'warn', runId: mission.id, agentId: qa.id, text: `Sentinel rejected ${targets.length} task(s): ${verdict.summary}` });
  if (reviewRejects > MAX_QA_LOOPS && !newDefectRound) {
    await restorePassingCandidate(verdict.summary);
    store.updateTask(QA_TASK_ID, { status: 'rejected', progress: 100, qaFeedback: verdict.summary });
    return 'rejected';
  }
  if (reviewRejects > MAX_QA_LOOPS) {
    store.logActivity({ kind: 'qa', level: 'info', runId: mission.id, agentId: qa.id, text: `QA found ${fresh.length} defect(s) the team was never asked to fix, so one more rework round runs before the run can fail.` });
  }
  for (const t of targets) {
    recordModelResult(servedByTask.get(t.id) ?? t.model, false);
    const evidence = verdict.issues.filter((i) => i.taskId === t.id || !i.taskId).map((i) => `- ${i.problem}${i.path ? `\nFile: ${i.path}` : ''}${i.evidence ? `\nOffending code: ${i.evidence}` : ''}${repeated.has(qaIssueKey(i)) ? '\nQA raised this before. If the final code already handles it, show that with a regression test for the exact failing input and say so; otherwise fix it.' : ''}`).join('\n') || verdict.summary;
    const feedback = `${evidence}\nAdd a focused regression test that reproduces the reported defect. Preserve the tests that existed before this run and all other requested behavior.${ownTests.length ? ` Tests created by the team during this run (${ownTests.join(', ')}) are not protected: if one asserts behaviour the requirements contradict, correct it in the same change.` : ''}`;
    store.updateTask(t.id, { status: 'rejected', qaFeedback: feedback, stage: 'implementation' });
    noteFeedback(mission.id, { agentId: t.assignedAgentId, source: 'qa', text: `${t.title}: ${feedback}`, taskId: t.id });
  }
  store.updateTask(QA_TASK_ID, { status: 'pending', progress: 0 });
  return 'retry';
}

export async function runQa(signal: AbortSignal): Promise<'approved' | 'rejected' | 'retry' | 'retained'> {
  const store = agentsState();
  const mission = currentMission()!;
  const qa = store.agents['agent-qa'];
  const workTasks = mission.tasks.filter((t) => t.id !== QA_TASK_ID);
  const started = Date.now();
  const qaAttempt = (taskById(QA_TASK_ID)?.attempts ?? 0) + 1;
  store.updateTask(QA_TASK_ID, { status: 'in_progress', progress: 20, startedAt: started, error: undefined, attempts: qaAttempt });
  store.updateMission({ currentStage: 'qa_review', stageIndex: 3 });
  store.setAgentStatus(qa.id, 'reviewing', 'QA & security review');
  store.logActivity({ kind: 'qa', level: 'info', runId: mission.id, agentId: qa.id, text: 'Sentinel started QA review' });

  const command = store.verificationCommand.trim();
  const canAutoApply = () => autoAppliesChanges(agentsState().approvalMode);
  await runDeterministicMerge(signal);
  const mergeOutcome = await mergeConflictingChanges(signal);
  if (mergeOutcome.unresolved.length) {
    if (canAutoApply()) {
      throw new Error(`Cannot review the candidate: could not merge ${mergeOutcome.unresolved.join(', ')}. The original proposals are preserved.`);
    }
    store.logActivity({
      kind: 'info',
      level: 'warn',
      runId: mission.id,
      text: `Unresolved merge conflict(s) remain in ${mergeOutcome.unresolved.join(', ')}. Original proposals are preserved for manual review in the Changes tab.`,
    });
  }
  let candidateApplied: string[] = [];
  let verificationNote = '';
  let verified = false;
  let verifiedProposals: ProposedFileChange[] | null = null;
  if (command && !canAutoApply()) {
    const askRes = await verifyAskModeWorktree(command, mission, qaAttempt, signal);
    verificationNote = askRes.verificationNote;
    verified = askRes.verified;
    verifiedProposals = askRes.verifiedProposals;
  }
  if (command && canAutoApply()) {
    const autoRes = await verifyAutoModeCandidate({ command, mission, qa, workTasks, mergeOutcome, signal });
    if (autoRes.earlyOutcome) return autoRes.earlyOutcome;
    candidateApplied = autoRes.candidateApplied;
    verificationNote = autoRes.verificationNote;
    verified = autoRes.verified;
  }

  const digest = verified
    ? finalFileDigest(verifiedProposals ?? (currentMission()?.proposedChanges ?? []), 80_000)
    : undefined;
  const finalFiles = digest && (digest.text || digest.omitted.length)
    ? `\n\nFinal file contents (authoritative; this is the ${verifiedProposals ? 'proposed code that isolated worktree verification ran against' : 'code on disk that verification ran against'}, one version per file, most recently changed first):\n${digest.text}${digest.omitted.length ? `\n\nNot shown above for space, read with project-call before judging them: ${digest.omitted.join(', ')}` : ''}`
    : '';
  const deliverables = workTasks
    .map((t) => `## [${t.id}] ${t.title} — ${store.agents[t.assignedAgentId]?.name}\n${digest?.text ? compactFileOutputs(t.output ?? '', 4_000) : truncate(stripThinking(t.output ?? ''), 8_000)}`)
    .join('\n\n');
  const ownTests = runCreatedTests(currentMission()?.proposedChanges ?? []);
  const modifiedTests = runModifiedTests(currentMission()?.proposedChanges ?? []);
  const modTestNote = modifiedTests.length
    ? `\n\nExisting test files modified by the team during this run (${modifiedTests.join(', ')}): keep every pre-existing test in them intact, while any new test assertions added during this run are held to the requirements and may be corrected (or moved into a new test file) if wrong.`
    : '';
  const ownTestsNote = (ownTests.length
    ? `\n\nTests created by the team during this run (not part of the original project, so the user's rule about existing tests does not protect them): ${ownTests.join(', ')}. Hold them to the requirements like any other new code. If one pins behaviour the requirements contradict, report it as a defect in that test file; the team can correct it.`
    : '') + modTestNote;
  const qaImages = toChatImages(currentMission()?.contextImages);
  const qaContinuity = activeContinuityContext(currentMission(), true);
  const qaMessages: Array<{ role: 'user' | 'assistant'; content: string; images?: ChatImagePayload[] }> = [{
    role: 'user',
    content: `Request:\n${mission.prompt}${await attachmentContext(mission.contextFiles)}\n\nDeliverables (task reports; code quoted in them may be superseded by later rework, so judge code only from the final file contents or project-call):\n${deliverables}${verificationNote}${verified ? '\nThe verification above was run by Agent HQ on the final files; you do not need to run it yourself.' : ''}${finalFiles}${ownTestsNote}${qaContinuity}\n\n${projectContext()}\n\nCompare each requested behavior with the current code, including entry points and shared files. Read the attached requirements and any file clipped or absent above using project-call BEFORE giving your JSON verdict — never reject because source or a file was omitted from the prompt. Audit entry-point boundary/error-handling consistency across sibling handlers, data/storage scope invariants in touched and untouched modules, and worst-case complexity against stated bounds. Before reporting a defect, check that the cited code path is the one the failing input actually reaches in the final files. Passing tests cover only their assertions; concrete unmet requirements still need repair.`,
    ...(qaImages ? { images: qaImages } : {}),
  }];
  const [qaLessons, qaProgress] = await Promise.all([memoryBrief(qa.id, mission.prompt), progressBrief()]);
  const review = async () => callAgent(qa, {
    system: `${qa.systemPrompt}${qaLessons}${qaProgress}\n\nIf any file you need to inspect is omitted or clipped in the prompt, reply FIRST with a single \`\`\`project-call\`\`\` read_files/list_files block (per the project tools notice) and wait for its result — do NOT reject for missing context or unprovided project-call output. Once you have inspected every needed file, respond with ONLY a single JSON object: {"verdict": "approve" | "reject", "summary": "...", "issues": [{"taskId": "<exact task id such as t1, t2 from Deliverables (never an issue number)>", "problem": "<concrete defect and failing input or unmet requirement>", "path": "<exact proposed file path>", "evidence": "<exact code excerpt of at least 12 characters causing the defect>"}]}. Reject only for real defects, security problems or unmet requirements. Judge only against requirements stated in the request/attached specs and pre-existing baseline behavior — do not invent unrequested edge-case contracts or out-of-spec caller assumptions as grounds to reject. Pre-existing behavior in untouched files (routes, CLI commands, public functions, or storage behavior) is part of the baseline contract unless the request or attached issues explicitly ask to change or remove it — never instruct the team to remove or alter working pre-existing endpoints merely because a summary spec omits them. Passing verification is direct execution evidence. Missing hidden tests, hypothetical failures, lack of visibility and requests for more test coverage are advisory concerns, not grounds for rejection. For a rejection after passing verification, cite the exact offending code from the supplied file contents and explain its incorrect behavior.`,
    messages: qaMessages,
    signal,
    note: 'QA review',
    countInRun: true,
    toolNotice: PROJECT_TOOL_INSTRUCTIONS,
  });
  const result = await resolveProjectReads(qaMessages, review, 'QA exhausted its project read turns without producing a verdict.');
  const tokens = usageTokens(result.usage);
  let verdict;
  try {
    verdict = parseQaVerdict(result.text, workTasks.map((t) => t.id), workTasks);
  } catch (err) {
    store.updateTask(QA_TASK_ID, { status: 'failed', error: `Could not parse QA verdict: ${(err as Error).message}`, output: result.text });
    store.setAgentStatus(qa.id, 'error');
    throw new Error('QA review returned an unreadable verdict.');
  }
  store.updateTask(QA_TASK_ID, {
    output: result.text,
    tokens: (taskById(QA_TASK_ID)?.tokens ?? 0) + tokens,
    durationMs: Date.now() - started,
    model: result.model,
  });
  store.updateMission({ qaNotes: verdict.summary });
  store.setAgentStatus(qa.id, 'idle');

  if (verdict.verdict === 'reject') {
    return handleQaRejection({
      verdict,
      verified,
      verifiedProposals,
      candidateApplied,
      ownTests,
      workTasks,
      mission,
      qa,
    });
  }

  store.updateTask(QA_TASK_ID, { status: 'completed', progress: 100, completedAt: Date.now() });
  for (const t of workTasks) if (currentMission()?.tasks.find((x) => x.id === t.id)?.status === 'completed') recordModelResult(servedByTask.get(t.id) ?? currentMission()!.tasks.find((x) => x.id === t.id)!.model, true);
  store.logActivity({ kind: 'qa', level: 'success', runId: mission.id, agentId: qa.id, text: `Sentinel approved the run: ${verdict.summary}` });
  return 'approved';
}

/** Puts changes that were written for verification back, and makes them proposals again so a later round can use them. */
async function withdrawCandidate(ids: string[]) {
  for (const id of [...ids].reverse()) {
    try {
      await revertProposedChange(id);
    } catch (err) {
      agentsState().logActivity({ kind: 'info', level: 'error', runId: currentMission()?.id, text: `Could not undo a verification write: ${(err as Error).message}` });
      throw err;
    }
    agentsState().updateProposedChange(id, { status: 'pending', appliedAt: undefined, autoApplied: undefined });
  }
}

export async function restorePassingCandidate(concerns: string): Promise<boolean> {
  const store = agentsState();
  const current = currentMission();
  const checkpoint = current?.passingCandidate;
  if (!checkpoint || !autoAppliesChanges(store.approvalMode)) return false;
  await withdrawCandidate((current.proposedChanges ?? []).filter((change) => change.status === 'applied').map((change) => change.id));
  store.updateMission({
    proposedChanges: checkpointProposals(checkpoint.changes),
    tasks: structuredClone(checkpoint.tasks),
  });
  const written = await autoApplyChanges();
  if (written.failed) throw new Error('Could not restore all files from the passing candidate.');
  const result = await useWorkspaceStore.getState().runCommand(checkpoint.verification.command);
  const verification = {
    command: checkpoint.verification.command,
    exitCode: result.exitCode ?? null,
    output: truncate(`${result.stdout ?? ''}\n${result.stderr ?? ''}`.trim(), 20_000),
    durationMs: result.durationMs ?? 0,
    ranAt: Date.now(),
  };
  store.updateMission({ verification });
  if (result.rejected || result.exitCode !== 0) throw new Error('Restored candidate no longer passes verification; review the verification output.');
  store.updateMission({ qaConcerns: `Restored the last passing candidate. Unresolved QA concerns: ${concerns}` });
  store.updateTask(QA_TASK_ID, { status: 'completed', progress: 100, completedAt: Date.now(), qaFeedback: concerns });
  store.logActivity({ kind: 'qa', level: 'warn', runId: current.id, text: 'Restored the last passing candidate and verified it again. QA concerns remain unresolved.' });
  return true;
}

export async function sha256(text: string): Promise<string> {
  const data = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}
