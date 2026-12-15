import { api, type ChatImagePayload } from '@/api/client';
import { resolveAgentModel } from '@/store/useAgentStore';
import { useWorkspaceStore } from '@/store/useWorkspaceStore';
import type { AgentProfile, ChatUsage, KanbanTaskCard, MissionState, ProposedFileChange } from '@/types';
import type { ComputerTool } from '@/types/computerUse';
import { usageCounts } from '@/utils/usage';
import { autoAppliesChanges, markConflicts, verificationCouldNotRun } from '../approval';
import { compactToolHistory, computerInstructions, describeComputerAction, formatComputerResult, isComputerAction, MAX_COMPUTER_STEPS, parseComputerRequest } from '../computerPolicy';
import { isQuotaError } from '../failover';
import { isMemoryPath, memoryBrief, noteFeedback } from '../memory';
import { adoptMentorRevision, compactFileOutputs, extractFileBlocks, parseMentorVerdict, stripThinking, topoOrder, truncate } from '../orchestratorParsing';
import { progressBrief } from '../progress';
import { isAlreadySatisfiedRework, MAX_PROJECT_TURNS, missingImplementation, parseProjectRequest, PROJECT_TOOL_INSTRUCTIONS } from '../projectTools';
import { DESKTOP_INTERRUPTED, STOPPED_BEFORE_COMPLETION } from '../runRecovery';
import { parallelLimit, planNextWave } from '../scheduler';
import { selectRelevantFiles } from '../taskContext';
import { activeContinuityContext, projectContext, projectToolReply, recordModelResult, taskFileContext } from './contextBuilder';
import { callAgent, toChatImages, type CallResult } from './modelCaller';
import { agentsState, currentMission, getRunGuard, isAbort, QA_TASK_ID, servedByTask, taskById, throttle } from './state';

export async function desktopTools(runId: string): Promise<ComputerTool[]> {
  try {
    const tools = (await api.computerTools())?.tools;
    return Array.isArray(tools) ? tools : [];
  } catch (err) {
    agentsState().logActivity({ kind: 'info', level: 'warn', runId, text: `Desktop tools are unavailable for this task: ${truncate((err as Error).message, 160)}` });
    return [];
  }
}

export function mergeChatUsage(prev?: ChatUsage, next?: ChatUsage): ChatUsage | undefined {
  if (!prev) return next;
  if (!next) return prev;
  const add = (a?: number, b?: number) => (a === undefined && b === undefined ? undefined : (a ?? 0) + (b ?? 0));
  return {
    inputTokens: add(prev.inputTokens, next.inputTokens),
    outputTokens: add(prev.outputTokens, next.outputTokens),
    totalTokens: add(prev.totalTokens, next.totalTokens),
    cacheReadTokens: add(prev.cacheReadTokens, next.cacheReadTokens),
    cacheWriteTokens: add(prev.cacheWriteTokens, next.cacheWriteTokens),
    cacheWrite1hTokens: add(prev.cacheWrite1hTokens, next.cacheWrite1hTokens),
  };
}

export function usageTokens(usage?: ChatUsage): number {
  return usageCounts(usage).total;
}

async function buildTaskPrompts(task: KanbanTaskCard, mission: MissionState, agent: AgentProfile) {
  const store = agentsState();
  const depOutputs = (task.dependsOn ?? [])
    .map((d) => taskById(d))
    .filter((d): d is KanbanTaskCard => Boolean(d?.output))
    .map((d) => `### Output of "${d.title}" (${store.agents[d.assignedAgentId]?.name})\n${d.stage === 'implementation' ? compactFileOutputs(d.output!, 4_000) : truncate(stripThinking(d.output!), 6_000)}`)
    .join('\n\n');

  const [taskLessons, taskProgress] = await Promise.all([
    memoryBrief(agent.id, `${task.title}\n${task.description}\n${task.qaFeedback ?? ''}`),
    progressBrief(),
  ]);
  const system = `${agent.systemPrompt}
${agent.specialty ? `\nYour specialty is ${agent.specialty}.` : ''}
${agent.focus ? `\nYour domain instructions: ${agent.focus}` : ''}

You are executing one task of a larger plan coordinated by Sovereign.
When you create or change files, output each file in full inside a fenced block whose info string contains path=<relative path>, e.g.:
\`\`\`ts path=src/example.ts
// full file content
\`\`\`
Agent HQ extracts your path= file blocks and writes them to the project automatically, even if your underlying CLI sandbox is read-only. Never say you cannot write files or ask for write tools. Files are applied to the project after verification/QA approves the run. Keep explanations short.
When updating existing entry points (CLI commands, HTTP routes, or handlers), inspect sibling handlers in the same module so input bounds, error reporting, exit/status codes, and output formatting stay consistent. Check data-layer scope invariants (such as per-parent vs global counters or keys) and worst-case runtime complexity against stated input bounds.
When adding new tests, create a new test file rather than editing pre-existing test files unless the task explicitly requires changing an existing test file.
When you change an existing file, start from its current contents (provided below when available) and preserve unrelated code.${taskLessons}${taskProgress}`;

  const hasPriorChange = (currentMission()?.proposedChanges ?? []).some((c) => c.taskId === task.id && (c.status === 'pending' || c.status === 'applied'));
  const fileContext = await taskFileContext(task, mission);
  const continuityContext = activeContinuityContext(currentMission(), true);
  const user = `Overall request:\n${mission.prompt}\n\nYour task: ${task.title}\n${task.description}${
    task.qaFeedback ? `\n\nQA feedback to address (this task was rejected):\n${task.qaFeedback}${hasPriorChange ? '\n\nIf you inspect the current files and confirm your previous changes already satisfy every point above with zero code edits needed, start your reply with ALREADY_SATISFIED: followed by a brief proof instead of emitting redundant or empty file blocks.' : ''}` : ''
  }${depOutputs ? `\n\nResults from tasks you depend on:\n${depOutputs}` : ''}${continuityContext}${fileContext}\n\n${projectContext()}`;

  return { system, user, hasPriorChange };
}

async function runTaskToolLoop(args: {
  task: KanbanTaskCard;
  mission: MissionState;
  agent: AgentProfile;
  tools: ComputerTool[];
  messages: Array<{ role: 'user' | 'assistant'; content: string; images?: ChatImagePayload[] }>;
  ask: (note: string) => Promise<CallResult>;
  hasPriorChange: boolean;
  signal: AbortSignal;
}) {
  const store = agentsState();
  const { task, mission, agent, tools, messages, ask, hasPriorChange, signal } = args;
  let result = await ask(`Task: ${task.title}`);
  let tokens = usageTokens(result.usage);
  let projectTurns = 0;
  let desktopTurns = 0;
  let desktopReads = 0;
  let requestedDeliverable = false;

  for (;;) {
    const project = parseProjectRequest(result.text);
    if (project) {
      if (++projectTurns > MAX_PROJECT_TURNS) throw new Error(`Used all ${MAX_PROJECT_TURNS} project read turns without finishing.`);
      const reply = await projectToolReply(project);
      if ('request' in project) {
        store.logActivity({ kind: 'info', level: 'info', runId: mission.id, taskId: task.id, agentId: agent.id, text: `${agent.name} requested project context: ${project.request.name}${project.request.name === 'read_files' ? ` (${project.request.paths.join(', ')})` : ''}` });
      }
      messages.push({ role: 'assistant', content: result.text }, { role: 'user', content: reply });
      compactToolHistory(messages, 4);
      result = await ask(`Task: ${task.title} (project read ${projectTurns})`);
      tokens += usageTokens(result.usage);
      continue;
    }
    const parsed = parseComputerRequest(result.text);
    if (!parsed) {
      const cleanText = stripThinking(result.text);
      const fileCount = extractFileBlocks(result.text).filter((file) => !isMemoryPath(file.path)).length;
      if (isAlreadySatisfiedRework(cleanText, hasPriorChange) || !missingImplementation(task.stage, fileCount, desktopReads)) break;
      if (requestedDeliverable) throw new Error('Implementation returned no file changes. The task is blocked, not completed. Read the needed source with project-call and retry.');
      requestedDeliverable = true;
      const reworkHint = hasPriorChange
        ? ' If your existing changes already satisfy the QA feedback with no edits needed, start your reply with ALREADY_SATISFIED: and explain why.'
        : '';
      messages.push({ role: 'assistant', content: result.text }, { role: 'user', content: `No implementation was delivered. Read missing source with project-call, then return complete path= file blocks.${reworkHint} Agent HQ writes your path= blocks itself even if your CLI sandbox is read-only. A description, request for context, or reporting a read-only workspace does not complete the task.` });
      result = await ask(`Task: ${task.title} (missing deliverable)`);
      tokens += usageTokens(result.usage);
      continue;
    }
    if (!tools.length) throw new Error('Desktop tools are not enabled. Use project-call to read project files.');
    if (++desktopTurns > MAX_COMPUTER_STEPS) throw new Error(`Used all ${MAX_COMPUTER_STEPS} desktop tool turns without finishing.`);
    let reply: string;
    if ('error' in parsed) {
      reply = parsed.error;
    } else {
      const { request } = parsed;
      if (isComputerAction(request.name)) {
        const done = taskById(task.id);
        const entry = describeComputerAction(request);
        agentsState().updateTask(task.id, { computerActions: (done?.computerActions ?? 0) + 1, computerLog: [...(done?.computerLog ?? []), entry].slice(-40) });
        agentsState().logActivity({ kind: 'info', level: 'info', runId: mission.id, agentId: agent.id, taskId: task.id, text: `${agent.name} used the desktop: ${entry}` });
      }
      try {
        reply = formatComputerResult(request.name, (await api.computerCall(request.name, request.arguments, signal)).result);
        desktopReads++;
      } catch (err) {
        if (isAbort(err)) throw err;
        reply = `Error from ${request.name}: ${(err as Error).message}`;
      }
    }
    messages.push({ role: 'assistant', content: result.text }, { role: 'user', content: reply });
    compactToolHistory(messages);
    result = await ask(`Task: ${task.title} (desktop step ${desktopTurns})`);
    tokens += usageTokens(result.usage);
  }

  return { result, tokens, desktopReads };
}

async function runMentorReview(
  task: KanbanTaskCard,
  mission: MissionState,
  agent: AgentProfile,
  initialOutput: string,
  servedModel: string,
  signal: AbortSignal,
) {
  const mentorId = agent.internship?.isIntern ? agent.internship.mentorId : undefined;
  const mentor = mentorId ? agentsState().agents[mentorId] : undefined;
  if (!mentor) return { output: initialOutput, tokens: 0, latencyMs: 0 };

  let output = initialOutput;
  agentsState().updateTask(task.id, { status: 'review', n1ReviewStatus: 'reviewing', progress: 92, output });
  agentsState().setAgentStatus(agent.id, 'waiting', `Waiting for ${mentor.name}'s review`);
  agentsState().setAgentStatus(mentor.id, 'reviewing', `N+1 review: ${task.title}`);
  const review = await callAgent(mentor, {
    system: `${mentor.systemPrompt}\n\nYou are the N+1 senior mentor reviewing a junior engineer's work.${await memoryBrief(mentor.id, `${task.title}\n${task.description}`)}`,
    messages: [
      {
        role: 'user',
        content: `Task: ${task.title}\n${task.description}\n\nJunior output from ${agent.name}:\n${truncate(stripThinking(output), 16000)}\n\nYou cannot run commands or open other files in this review. Do not choose REVISE only because something is unverified; REVISE only for a defect you can see in the output above, and then include the complete corrected file blocks.\n\nReply in this exact format:\nVERDICT: APPROVE or REVISE\nNOTES: <short review notes>\nREVISED OUTPUT:\n<only if REVISE: the full corrected output, including complete file blocks>`,
      },
    ],
    signal,
    note: `N+1 review of ${agent.name}: ${task.title}`,
    countInRun: true,
  });
  const tokens = usageTokens(review.usage);
  const verdict = parseMentorVerdict(review.text);
  if (verdict.verdict === 'revise') output = adoptMentorRevision(output, verdict.revised);
  if (verdict.verdict === 'revise') recordModelResult(servedModel, false);
  if (verdict.verdict === 'revise' && verdict.notes) noteFeedback(mission.id, { agentId: agent.id, source: 'mentor', text: verdict.notes, taskId: task.id });
  agentsState().updateTask(task.id, {
    n1ReviewStatus: verdict.verdict === 'approve' ? 'approved' : 'bug_fixed',
    n1ReviewNote: verdict.notes,
  });
  agentsState().setAgentStatus(mentor.id, 'idle');
  agentsState().logActivity({
    kind: 'review',
    level: verdict.verdict === 'approve' ? 'success' : 'warn',
    runId: mission.id,
    agentId: mentor.id,
    taskId: task.id,
    text: `${mentor.name} ${verdict.verdict === 'approve' ? 'approved' : 'revised'} ${agent.name}'s work on "${task.title}"`,
  });
  agentsState().awardInternXp(
    agent.id,
    verdict.verdict === 'approve' ? 25 : 10,
    `${verdict.verdict === 'approve' ? 'Approved' : 'Revised'} in N+1 review: ${task.title}`,
    undefined,
    mentor.id,
  );
  return { output, tokens, latencyMs: review.latencyMs };
}

async function stageAndVerifyWorktree(args: {
  task: KanbanTaskCard;
  mission: MissionState;
  agent: AgentProfile;
  attempts: number;
  initialFiles: Array<{ path: string; content: string }>;
  initialOutput: string;
  messages: Array<{ role: 'user' | 'assistant'; content: string; images?: ChatImagePayload[] }>;
  ask: (note: string) => Promise<CallResult>;
}) {
  const store = agentsState();
  const { task, mission, agent, attempts, messages, ask } = args;
  let files = args.initialFiles;
  let output = args.initialOutput;
  let tokens = 0;

  const base = new Map<string, { path: string; content: string }>();
  for (const change of currentMission()?.proposedChanges ?? []) {
    if (change.status === 'applied' || change.status === 'pending') base.set(change.path, { path: change.path, content: change.content });
  }
  for (const file of files) base.set(file.path, file);
  let isolated = await api.stageWorker(mission.id, task.id, attempts, [...base.values()]);
  store.updateTask(task.id, { worktreePath: isolated.path });
  store.logActivity({ kind: 'info', level: 'info', runId: mission.id, taskId: task.id, text: isolated.kind === 'worktree' ? `Preserved ${task.title} in an isolated Git worktree: ${isolated.path}` : isolated.reason ?? 'Changes remain proposals.' });

  const verifyCmd = agentsState().verificationCommand.trim();
  if (isolated.kind === 'worktree' && isolated.path && verifyCmd) {
    let check: Awaited<ReturnType<typeof api.verifyWorker>> | null = null;
    try {
      check = await api.verifyWorker(isolated.path, verifyCmd, 60_000);
    } catch {
      check = null;
    }
    const checkOut = check ? `${check.stdout ?? ''}\n${check.stderr ?? ''}`.trim() : '';
    const touchesOwnFiles = files.some((f) => {
      const baseName = f.path.slice(f.path.lastIndexOf('/') + 1);
      return checkOut.includes(f.path) || (baseName.length >= 4 && checkOut.includes(baseName));
    });
    if (check && !check.rejected && check.exitCode !== 0 && !verificationCouldNotRun(check.exitCode, checkOut) && touchesOwnFiles) {
      store.logActivity({ kind: 'verification', level: 'warn', runId: mission.id, agentId: agent.id, taskId: task.id, text: `Isolated worktree verification caught a failure in ${agent.name}'s files for "${task.title}" (exit ${check.exitCode}); running 1 self-repair turn.` });
      messages.push(
        { role: 'assistant', content: output },
        { role: 'user', content: `Isolated worktree verification ran "${verifyCmd}" on your proposed files and failed (exit ${check.exitCode}):\n\n${checkOut.slice(-4000)}\n\nFix the defect in your files and return complete path= file blocks (only files you change).` },
      );
      compactToolHistory(messages, 4);
      let repaired = await ask(`Task: ${task.title} (worktree self-repair)`);
      tokens += usageTokens(repaired.usage);
      for (let rt = 0; rt < 2; rt++) {
        const rp = parseProjectRequest(repaired.text);
        if (!rp) break;
        messages.push({ role: 'assistant', content: repaired.text }, { role: 'user', content: await projectToolReply(rp) });
        compactToolHistory(messages, 4);
        repaired = await ask(`Task: ${task.title} (worktree self-repair read ${rt + 1})`);
        tokens += usageTokens(repaired.usage);
      }
      const repairedFiles = extractFileBlocks(repaired.text).filter((f) => !isMemoryPath(f.path));
      if (repairedFiles.length) {
        output = repaired.text;
        const merged = new Map(files.map((f) => [f.path, f]));
        for (const rf of repairedFiles) {
          merged.set(rf.path, rf);
          base.set(rf.path, rf);
        }
        files = [...merged.values()];
        try {
          isolated = await api.stageWorker(mission.id, `${task.id}-repair`, attempts, [...base.values()]);
          store.updateTask(task.id, { worktreePath: isolated.path });
        } catch {
          // Keep the initial staged worktree path if re-staging repair fails.
        }
      }
    }
  }

  const changes: ProposedFileChange[] = files.map((f) => ({
    id: `${task.id}:${f.path}:${crypto.randomUUID()}`,
    path: f.path,
    content: f.content,
    taskId: task.id,
    agentId: agent.id,
    status: 'pending',
  }));
  const existing = (currentMission()?.proposedChanges ?? []).filter((c) => c.taskId !== task.id || c.status === 'applied');
  const marked = markConflicts([...existing, ...changes], currentMission()?.tasks ?? []);
  agentsState().updateMission({ proposedChanges: marked });
  for (const c of marked) {
    if (c.taskId !== task.id || !c.conflictsWith?.length) continue;
    const names = c.conflictsWith.map((id) => `"${taskById(id)?.title ?? id}"`).join(', ');
    const next = autoAppliesChanges(store.approvalMode)
      ? 'Agent HQ will attempt to merge these proposals before QA.'
      : 'Agent HQ will attempt to merge these proposals before QA; any remaining conflicts stay in the Changes tab for manual review.';
    agentsState().logActivity({ kind: 'info', level: 'warn', runId: mission.id, agentId: agent.id, taskId: task.id, text: `Conflict: ${agent.name} and ${names} both changed ${c.path} independently. ${next}` });
  }

  return { files, output, tokens };
}

function handleTaskError(task: KanbanTaskCard, mission: MissionState, agent: AgentProfile, started: number, err: unknown) {
  const durationMs = Date.now() - started;
  const aborted = isAbort(err);
  const guard = getRunGuard();
  const pausing = Boolean(guard?.providerLimit || guard?.networkOutage || guard?.stopReason);
  const desktopInterrupted = !!taskById(task.id)?.computerActions;
  agentsState().updateTask(task.id, {
    status: aborted && !desktopInterrupted ? 'pending' : 'failed',
    error: desktopInterrupted ? DESKTOP_INTERRUPTED : aborted ? (pausing ? undefined : STOPPED_BEFORE_COMPLETION) : (err as Error).message,
    computerNeedsReview: desktopInterrupted || undefined,
    progress: 0,
    durationMs,
  });
  agentsState().setAgentStatus(agent.id, aborted ? 'idle' : 'error');
  if (agent.internship?.mentorId) agentsState().setAgentStatus(agent.internship.mentorId, 'idle');
  agentsState().recordAgentTask(agent.id, {
    runId: mission.id,
    taskId: task.id,
    title: task.title,
    status: aborted ? 'cancelled' : 'failed',
    model: task.model || resolveAgentModel(agent, agentsState().roleDefaults),
    durationMs,
    tokens: 0,
    timestamp: Date.now(),
    error: pausing ? undefined : (err as Error).message,
  });
  agentsState().logActivity({
    kind: 'step_failed',
    level: aborted ? 'warn' : 'error',
    runId: mission.id,
    agentId: agent.id,
    taskId: task.id,
    text: aborted
      ? (pausing ? `${agent.name} paused "${task.title}" (saved for resume)` : `${agent.name} stopped "${task.title}"`)
      : `${agent.name} failed "${task.title}": ${(err as Error).message}`,
  });
  if (!aborted && !isQuotaError((err as Error).message)) recordModelResult(task.model || resolveAgentModel(agent, agentsState().roleDefaults), false);
  if (aborted) throw err;
}

export async function runTask(task: KanbanTaskCard, signal: AbortSignal) {
  const store = agentsState();
  const mission = currentMission()!;
  const agent = store.agents[task.assignedAgentId];
  const started = Date.now();
  if (!agent) {
    store.updateTask(task.id, { status: 'failed', error: `Agent ${task.assignedAgentId} no longer exists.` });
    return;
  }
  const attempts = (task.attempts ?? 0) + 1;
  store.updateTask(task.id, { status: 'in_progress', progress: 10, startedAt: started, error: undefined, worktreePath: undefined, attempts });
  store.updateMission({ currentStage: task.stage, stageIndex: ['briefing', 'architecture', 'implementation'].indexOf(task.stage) });
  store.setAgentStatus(agent.id, agent.role === 'architect' || agent.role === 'manager' ? 'thinking' : 'coding', task.title, null);
  store.logActivity({ kind: 'step_started', level: 'info', runId: mission.id, agentId: agent.id, taskId: task.id, text: `${agent.name} started "${task.title}"` });

  const { system, user, hasPriorChange } = await buildTaskPrompts(task, mission, agent);
  const update = throttle((full) => agentsState().updateTask(task.id, { output: full, progress: Math.min(90, 10 + Math.floor(full.length / 80)) }), 250);
  try {
    const tools = await desktopTools(mission.id);
    const toolNotice = PROJECT_TOOL_INSTRUCTIONS + (tools.length ? computerInstructions(tools, task.computerLog) : '');
    const taskImages = toChatImages(mission.contextImages);
    const messages: Array<{ role: 'user' | 'assistant'; content: string; images?: ChatImagePayload[] }> = [
      { role: 'user', content: user, ...(taskImages ? { images: taskImages } : {}) },
    ];
    const ask = (note: string) => callAgent(agent, { system, messages, signal, onDelta: update, note, countInRun: true, modelOverride: task.model, toolNotice });
    const loop = await runTaskToolLoop({ task, mission, agent, tools, messages, ask, hasPriorChange, signal });
    let result = loop.result;
    let tokens = loop.tokens;
    servedByTask.set(task.id, result.model);
    update.flush();

    const review = await runMentorReview(task, mission, agent, result.text, result.model, signal);
    let output = review.output;
    tokens += review.tokens;
    result = { ...result, latencyMs: result.latencyMs + review.latencyMs };

    const blocks = extractFileBlocks(output);
    let files = blocks.filter((f) => !isMemoryPath(f.path));
    if (files.length < blocks.length) {
      agentsState().logActivity({ kind: 'learning', level: 'warn', runId: mission.id, agentId: agent.id, taskId: task.id, text: `${agent.name} tried to edit the project memory folder; those file changes were dropped` });
    }
    const keptPriorRework = files.length === 0 && isAlreadySatisfiedRework(stripThinking(output), hasPriorChange);
    if (!keptPriorRework && missingImplementation(task.stage, files.length, loop.desktopReads)) throw new Error('The reviewed implementation contains no file deliverable.');
    if (files.length) {
      const staged = await stageAndVerifyWorktree({ task, mission, agent, attempts, initialFiles: files, initialOutput: output, messages, ask });
      files = staged.files;
      output = staged.output;
      tokens += staged.tokens;
    }

    const durationMs = Date.now() - started;
    agentsState().updateTask(task.id, {
      status: 'completed',
      progress: 100,
      output,
      tokens: (task.tokens ?? 0) + tokens,
      durationMs,
      completedAt: Date.now(),
      model: result.model,
      tags: files.length ? [`${files.length} file${files.length > 1 ? 's' : ''}`] : keptPriorRework ? ['kept prior changes'] : [],
    });
    agentsState().setAgentStatus(agent.id, 'idle');
    agentsState().recordAgentTask(agent.id, { runId: mission.id, taskId: task.id, title: task.title, status: 'completed', model: result.model, durationMs, tokens, timestamp: Date.now() });
    agentsState().logActivity({
      kind: 'step_completed',
      level: 'success',
      runId: mission.id,
      agentId: agent.id,
      taskId: task.id,
      model: result.model,
      tokens,
      durationMs,
      text: `${agent.name} finished "${task.title}"${files.length ? ` — ${files.length} file change(s) proposed` : keptPriorRework ? ' — verified prior changes need no edits' : ''}`,
    });
  } catch (err) {
    update.flush();
    handleTaskError(task, mission, agent, started, err);
  }
}

const CODE_BARE_EXTS =
  'ts|tsx|mts|cts|js|jsx|mjs|cjs|py|go|rs|java|kt|kts|rb|php|cc|cpp|cxx|hh|hpp|cs|swift|sql|yaml|yml|toml|html|htm|css|scss|sass|less|vue|svelte|prisma|graphql|gql|sh|bash|zsh';
const ROOT_CONFIG_FILES = new Set([
  'package.json',
  'tsconfig.json',
  'tsconfig.node.json',
  'tsconfig.app.json',
  'composer.json',
  'manifest.json',
]);
const SLASH_PATH_RE =
  /(?:^|[\s(`'"[\]{}=,:;])((?:\.\/)?(?:[A-Za-z0-9_@.-]+\/)+[A-Za-z0-9_.-]+\.[A-Za-z][A-Za-z0-9]{0,9})(?=$|[\s)`'"[\]{},:;!?#]|\.(?:\s|$))/g;
const BARE_FILE_RE = new RegExp(
  `(?:^|[\\s(\`'"[\\]{}=,:;])([A-Za-z0-9_-][A-Za-z0-9_.-]*\\.(?:${CODE_BARE_EXTS}|json))(?=$|[\\s)\`'"[\\]{},:;!?#]|\\.(?:\\s|$))`,
  'gi',
);

/**
 * Extracts normalized explicit relative file paths mentioned in a task title or description,
 * including paths for files that do not yet exist in the workspace tree.
 */
export function extractMentionedFilePaths(text: string): string[] {
  if (!text) return [];
  const sanitized = text.replace(/\b(?:https?|file|ssh|git):\/\/\S+/gi, ' ');
  const found: string[] = [];
  const seen = new Set<string>();
  const add = (raw: string) => {
    const normalized = raw.replace(/^(?:\.\/)+/, '').replace(/\/{2,}/g, '/');
    if (!normalized || normalized.startsWith('/')) return;
    const segments = normalized.split('/');
    if (segments.some((seg) => !seg || seg === '.' || seg === '..')) return;
    if (!seen.has(normalized)) {
      seen.add(normalized);
      found.push(normalized);
    }
  };
  for (const match of sanitized.matchAll(SLASH_PATH_RE)) {
    add(match[1]);
  }
  for (const match of sanitized.matchAll(BARE_FILE_RE)) {
    const token = match[1];
    if (/\.json$/i.test(token) && !ROOT_CONFIG_FILES.has(token.toLowerCase())) continue;
    add(token);
  }
  return found;
}

/** Runs pending work tasks in dependency waves, several at once, never two for the same agent or target file. */
export async function runWorkTasks(signal: AbortSignal) {
  const desktopEnabled = (await desktopTools(currentMission()!.id)).length > 0;
  const running = new Map<string, Promise<void>>();
  let fatal: unknown = null;
  for (;;) {
    if (signal.aborted && !fatal) fatal = Object.assign(new Error('Aborted'), { name: 'AbortError' });
    if (!fatal) {
      const work = topoOrder(currentMission()!.tasks.filter((t) => t.id !== QA_TASK_ID));
      const reference = new Set(currentMission()?.contextFiles ?? []);
      const workspaceFiles = useWorkspaceStore.getState().tree.filter((e) => e.type === 'file' && !reference.has(e.path) && !/\.(md|txt)$/i.test(e.path)).map((e) => e.path);
      const filesOf = (t: { title: string; description?: string }) => {
        const text = `${t.title}\n${t.description ?? ''}`;
        const fromTree = selectRelevantFiles(text, workspaceFiles, 12);
        const explicit = extractMentionedFilePaths(text).filter((p) => !reference.has(p) && !/\.(md|txt)$/i.test(p));
        return [...new Set([...fromTree, ...explicit])];
      };
      const { start, blocked } = planNextWave(work, new Set(running.keys()), desktopEnabled ? 1 : parallelLimit(agentsState().maxParallel), filesOf);
      for (const { task, dependency } of blocked) {
        agentsState().updateTask(task.id, { status: 'failed', error: `Blocked: dependency "${dependency.title}" did not complete.` });
      }
      for (const task of start) {
        const done = runTask(task, signal)
          .catch((err) => {
            fatal ??= err;
          })
          .finally(() => running.delete(task.id));
        running.set(task.id, done);
      }
    }
    if (!running.size) break;
    await Promise.race(running.values());
  }
  if (fatal) throw fatal;
  for (const t of currentMission()!.tasks) {
    if (t.id !== QA_TASK_ID && t.status !== 'completed' && t.status !== 'failed') {
      agentsState().updateTask(t.id, { status: 'failed', error: 'Could not be scheduled: a dependency never completed.' });
    }
  }
}
