import { resolveAgentModel } from '@/store/useAgentStore';
import { useConnectionsStore } from '@/store/useConnectionsStore';
import { useMemoryStore } from '@/store/useMemoryStore';
import { useProgressStore } from '@/store/useProgressStore';
import { useWorkspaceStore } from '@/store/useWorkspaceStore';
import type { MissionState, RunRecord } from '@/types';
import { autoAppliesChanges, verificationCouldNotRun } from '../approval';
import { DEFAULT_BUDGET_POLICY, monthKeyOf } from '../budgets';
import { isModelExhausted, isProviderExhausted, quotaScopeKey } from '../failover';
import { feedbackLessons, parseLessons, REFLECTION_INSTRUCTIONS, reflectionPrompt, shouldReflect, takeJournal } from '../memory';
import { truncate } from '../orchestratorParsing';
import { flushRunJournalNow } from '../runJournal';
import { WARN_RATIO } from '../runLimits';
import { buildContinuitySnapshot, DESKTOP_INTERRUPTED, formatContinuityBrief, resetInFlightTasks, shouldAutoResume } from '../runRecovery';
import {
  cancelNetworkAutoResume,
  cancelPendingChatRetry,
  cancelQuotaAutoResume,
  checkNetworkNow,
  enableNetworkAutoResumeForCurrentMission,
  enableQuotaAutoResumeForCurrentMission,
  scheduleNetworkAutoResume,
  scheduleQuotaAutoResume,
} from './autoResume';
import { callAgent } from './modelCaller';
import { sendToOrchestrator } from './planning';
import { applyProposedChange, autoApplyChanges, revertProposedChange } from './proposedChanges';
import { restorePassingCandidate, runQa, sha256 } from './qaAndMerge';
import {
  agentsState,
  buildAgentSpend,
  currentMission,
  enforceQuietly,
  getRunController,
  getRunGuard,
  isAbort,
  limitStopError,
  QA_TASK_ID,
  registerLifecycleBridge,
  runTotals,
  servedByTask,
  setRunController,
  setRunGuard,
  type RunGuard,
} from './state';
import { runWorkTasks } from './taskRunner';

export {
  applyProposedChange,
  autoApplyChanges,
  cancelNetworkAutoResume,
  cancelPendingChatRetry,
  cancelQuotaAutoResume,
  checkNetworkNow,
  enableNetworkAutoResumeForCurrentMission,
  enableQuotaAutoResumeForCurrentMission,
  revertProposedChange,
  scheduleNetworkAutoResume,
  scheduleQuotaAutoResume,
};

function recordProgressCheckpoint(
  m: MissionState,
  record: RunRecord,
  status: MissionState['status'],
  error?: string,
) {
  const pStore = useProgressStore.getState();
  const activeGoal = pStore.goals.find((g) => g.id === pStore.activeGoalId);
  if (!activeGoal) return;

  const doneTasks = m.tasks.filter((t) => t.id !== QA_TASK_ID && t.status === 'completed');
  const matchedIds = activeGoal.items
    .filter((item) => {
      if (item.status === 'verified') return false;
      const itemTitle = item.title.trim().toLowerCase();
      return doneTasks.some((t) => {
        if (item.linkedTaskId === t.id) return true;
        const taskTitle = t.title.trim().toLowerCase();
        if (itemTitle === taskTitle) return true;
        const minLen = Math.min(itemTitle.length, taskTitle.length);
        return minLen >= 4 && (taskTitle.includes(itemTitle) || itemTitle.includes(taskTitle));
      });
    })
    .map((item) => item.id);
  const hasAppliedChanges = (m.proposedChanges ?? []).some((c) => c.status === 'applied');
  const hasProposals = (m.proposedChanges ?? []).length > 0;
  const verifiedOk =
    m.verification?.exitCode === 0 ||
    (m.qaCertificate?.qaVerdict === 'approve' && (hasAppliedChanges || (!hasProposals && autoAppliesChanges(agentsState().approvalMode))));
  const touchedFiles = [...new Set((m.proposedChanges ?? []).map((c) => c.path))];
  const blockers = [
    ...(error ? [error] : []),
    ...m.tasks.filter((t) => t.status === 'failed' && t.error).map((t) => `${t.title}: ${t.error}`),
  ].slice(0, 10);
  void pStore
    .addCheckpoint({
      goalId: activeGoal.id,
      summary: `Run "${m.title}" ${status} (${record.tasksCompleted}/${record.tasksTotal} tasks done)`,
      completedItemIds: matchedIds,
      verifiedItemIds: verifiedOk ? matchedIds : [],
      touchedFiles,
      verification: m.verification ? { command: m.verification.command, exitCode: m.verification.exitCode } : undefined,
      qaVerdict: m.qaCertificate?.qaVerdict,
      blockers,
      nextHandoff:
        status === 'completed'
          ? 'Review/apply remaining changes if needed and continue next checklist item.'
          : m.continuity
            ? formatContinuityBrief(m, m.continuity, 1_500)
            : error || 'Resume paused/interrupted tasks or adjust plan.',
      runId: m.id,
      source: 'auto',
    })
    .catch(() => undefined);
}

function finalize(status: MissionState['status'], error?: string, autoApplied?: { applied: number; failed: number }) {
  const store = agentsState();
  const mission = currentMission();
  if (!mission) return;
  const now = Date.now();
  store.updateMission({
    status,
    error,
    completedAt: status === 'paused' ? undefined : now,
    ...(status === 'completed'
      ? { continuity: undefined, networkOutage: undefined, runLimitPause: undefined, providerLimit: undefined }
      : {}),
  });
  store.setLiveRunning(false);
  for (const a of Object.values(store.agents)) {
    if (['thinking', 'coding', 'reviewing', 'waiting'].includes(a.status)) store.setAgentStatus(a.id, 'idle');
  }
  const m = currentMission()!;
  const guard = getRunGuard();
  const agentSpend = guard ? buildAgentSpend(guard) : undefined;
  const record: RunRecord = {
    id: m.id,
    title: m.title,
    source: 'live',
    status,
    startedAt: m.startedAt,
    completedAt: status === 'paused' ? undefined : now,
    tasksTotal: m.tasks.length,
    tasksCompleted: m.tasks.filter((t) => t.status === 'completed').length,
    tasksFailed: m.tasks.filter((t) => t.status === 'failed').length,
    promptTokens: runTotals.promptTokens,
    completionTokens: runTotals.completionTokens + runTotals.otherTokens,
    costUSD: runTotals.costUSD,
    unpricedTokens: runTotals.unpricedTokens,
    filesProposed: m.proposedChanges?.length ?? 0,
    filesApplied: m.proposedChanges?.filter((c) => c.status === 'applied').length ?? 0,
    qaVerdict: m.qaCertificate?.qaVerdict,
    qaRejectCount: m.qaRejectCount ?? 0,
    certificateHash: m.qaCertificate?.sha256Hash,
    verification: m.verification,
    qaConcerns: m.qaConcerns,
    ...(agentSpend && Object.keys(agentSpend).length ? { agentSpend } : {}),
  };
  store.finalizeRun(record);
  store.logActivity({
    kind: 'run',
    level: status === 'completed' ? 'success' : status === 'cancelled' || status === 'paused' ? 'warn' : 'error',
    runId: m.id,
    text: `Run ${status}${error ? `: ${error}` : ''}`,
  });
  store.appendChatMessage({
    sender: 'system',
    text:
      status !== 'completed'
        ? `Run ${status}${error ? `: ${error}` : '.'}`
        : m.qaConcerns
          ? `Run completed with unresolved QA concerns. ${autoAppliesChanges(agentsState().approvalMode) ? 'Verified changes are on disk.' : 'Verified proposals are ready in the Changes panel.'} ${m.qaConcerns}`
          : autoApplied
          ? `Run completed and approved by QA. Auto mode wrote ${autoApplied.applied} file(s) to the project${autoApplied.failed ? `; ${autoApplied.failed} could not be written` : ''}. Undo any of them in the Changes panel.`
          : `Run completed and approved by QA. ${m.proposedChanges?.length ?? 0} proposed file change(s) are ready to review in the Changes panel.`,
  });
  recordProgressCheckpoint(m, record, status, error);
}

function handleRunExecutionError(err: unknown, guard: RunGuard) {
  const store = agentsState();
  const current = currentMission();
  const totalTokens = runTotals.promptTokens + runTotals.completionTokens + runTotals.otherTokens;
  const usage = { costUSD: runTotals.costUSD, tokens: totalTokens };
  if (guard.networkOutage && current) {
    const outage = guard.networkOutage;
    const resetTasks = resetInFlightTasks(current.tasks);
    const continuity = buildContinuitySnapshot(
      { ...current, tasks: resetTasks },
      { reason: 'network', detail: outage.lastError, agents: store.agents, usage, pausedAt: outage.since },
    );
    store.updateMission({
      networkOutage: outage,
      providerLimit: undefined,
      runLimitPause: undefined,
      tasks: resetTasks,
      continuity,
    });
    finalize(
      'paused',
      `Connection lost while reaching ${outage.provider} (${truncate(outage.lastError, 140)}). Finished work and recovery checkpoint are saved — waiting for internet to auto-resume.`,
    );
    void flushRunJournalNow();
    if (agentsState().autoResumeOnReconnect !== false) {
      scheduleNetworkAutoResume('run', outage.provider);
    }
  } else if (guard.providerLimit && current) {
    const limit = guard.providerLimit;
    const until = new Date(limit.resetAt).toLocaleString();
    const quotaMessage = `${limit.provider} usage limit reached. ${limit.resetKnown ? `Resets ${until}` : `Reset time unknown; try again after ${until}`}. Finished work is kept. Resume after reset or connect another provider.`;
    const resetTasks = resetInFlightTasks(current.tasks);
    const continuity = buildContinuitySnapshot(
      { ...current, tasks: resetTasks },
      { reason: 'quota', detail: quotaMessage, agents: store.agents, usage },
    );
    store.updateMission({
      providerLimit: limit,
      networkOutage: undefined,
      runLimitPause: undefined,
      tasks: resetTasks,
      continuity,
    });
    finalize('paused', quotaMessage);
    void flushRunJournalNow();
    if ((agentsState().budgetPolicy ?? DEFAULT_BUDGET_POLICY).autoResumeOnQuotaReset) {
      scheduleQuotaAutoResume(limit.resetAt);
    }
  } else if (guard.stopReason && current) {
    const resetTasks = resetInFlightTasks(current.tasks);
    const runLimitPause = { reason: guard.stopReason, pausedAt: Date.now() };
    const limitMessage = `Paused by run limit: ${guard.stopReason}. Finished work and recovery checkpoint are saved. Raise the limit in Settings → Run limits, then Resume.`;
    const continuity = buildContinuitySnapshot(
      { ...current, tasks: resetTasks },
      { reason: 'run_limit', detail: guard.stopReason, agents: store.agents, usage, pausedAt: runLimitPause.pausedAt },
    );
    store.updateMission({
      runLimitPause,
      networkOutage: undefined,
      providerLimit: undefined,
      tasks: resetTasks,
      continuity,
    });
    finalize('paused', limitMessage);
    void flushRunJournalNow();
  } else if (isAbort(err)) {
    finalize('cancelled', 'Stopped by user.');
  } else {
    finalize('failed', (err as Error).message);
  }
}

export async function executeRun() {
  const store = agentsState();
  const mission = currentMission();
  if (!mission) return;
  const runRoot = useWorkspaceStore.getState().root;
  servedByTask.clear();
  cancelQuotaAutoResume();
  cancelNetworkAutoResume();
  getRunController()?.abort();
  const controller = new AbortController();
  setRunController(controller);
  const previous = store.runHistory.find((r) => r.id === mission.id);
  runTotals.promptTokens = previous?.promptTokens ?? 0;
  runTotals.completionTokens = previous?.completionTokens ?? 0;
  runTotals.otherTokens = 0;
  runTotals.costUSD = previous?.costUSD ?? 0;
  runTotals.unpricedTokens = previous?.unpricedTokens ?? 0;
  store.setLiveRunning(true);
  store.updateMission({ status: 'running', error: undefined, interrupted: undefined, qaCertificate: undefined, networkOutage: undefined, runLimitPause: undefined });
  const prevStartedPrevMonth = previous && monthKeyOf(previous.startedAt) !== monthKeyOf(Date.now());
  const prevAgentSpend = Object.fromEntries(Object.entries(previous?.agentSpend ?? {}).map(([id, s]) => [id, { costUSD: s.costUSD, tokens: s.tokens }]));
  const guard: RunGuard = {
    startedAt: Date.now(),
    ...(prevStartedPrevMonth
      ? {
          priorMonthSpend: {
            costUSD: previous.costUSD ?? 0,
            tokens: (previous.promptTokens ?? 0) + (previous.completionTokens ?? 0),
            byAgent: prevAgentSpend,
          },
        }
      : {}),
    callsByAgent: {},
    costByAgent: Object.fromEntries(Object.entries(previous?.agentSpend ?? {}).map(([id, s]) => [id, s.costUSD])),
    tokensByAgent: Object.fromEntries(Object.entries(previous?.agentSpend ?? {}).map(([id, s]) => [id, s.tokens])),
    warned: new Set(),
    warnedBudgets: new Set(),
    stopReason: null,
    timers: [],
  };
  setRunGuard(guard);
  const minutes = store.runLimits.maxMinutes;
  if (minutes !== null) {
    const ms = minutes * 60_000;
    guard.timers.push(setTimeout(() => getRunGuard() === guard && enforceQuietly(guard), ms * WARN_RATIO));
    guard.timers.push(setTimeout(() => getRunGuard() === guard && enforceQuietly(guard), ms));
  }

  try {
    const command = store.verificationCommand.trim();
    if (command && autoAppliesChanges(agentsState().approvalMode)) {
      const result = await useWorkspaceStore.getState().runCommand(command);
      const output = `${result.stdout ?? ''}\n${result.stderr ?? ''}`.trim();
      if (result.rejected || verificationCouldNotRun(result.exitCode ?? null, output)) {
        throw new Error(`Verification "${command}" is unavailable: ${output.slice(-2000)}. Install or configure the test runner in this project's environment, then Resume. No implementation calls were made.`);
      }
      store.logActivity({ kind: 'verification', level: 'info', runId: mission.id, text: `Verification preflight finished (exit ${result.exitCode ?? 'unknown'}). Its result is a baseline, not acceptance of the changes.` });
    }
    let retained = false;
    for (;;) {
      await runWorkTasks(controller.signal);
      if (guard.stopReason) throw limitStopError(guard.stopReason);
      const failed = currentMission()!.tasks.filter((t) => t.id !== QA_TASK_ID && t.status === 'failed');
      if (failed.length) {
        await restorePassingCandidate(`${failed.length} rework task(s) failed.`);
        finalize('failed', `${failed.length} task(s) failed. Fix the cause and use Retry.`);
        return;
      }
      const outcome = await runQa(controller.signal);
      if (guard.stopReason) throw limitStopError(guard.stopReason);
      if (outcome === 'retry') continue;
      if (outcome === 'rejected') {
        finalize('failed', 'QA rejected the result after the allowed rework loop.');
        return;
      }
      retained = outcome === 'retained';
      break;
    }

    if (autoAppliesChanges(agentsState().approvalMode)) {
      if (command && currentMission()?.proposedChanges?.some((change) => change.status === 'pending')) {
        throw new Error('Cannot complete this run: file proposals changed after verification. Resume to verify the complete candidate again.');
      }
      const outcome = await autoApplyChanges();
      if (outcome.failed || currentMission()?.proposedChanges?.some((change) => change.status === 'pending')) {
        throw new Error('Cannot complete this run: some proposed files were not written. Resolve the remaining changes and Resume.');
      }
    }
    const m = currentMission()!;
    const finalFiles = new Map<string, string>();
    for (const change of m.proposedChanges ?? []) if (change.status === 'applied' || change.status === 'pending') finalFiles.set(change.path, change.content);
    const payload = [
      ...m.tasks.map((t) => `${t.id}\n${t.output ?? ''}`),
      ...[...finalFiles].sort(([first], [second]) => first.localeCompare(second)).map(([path, content]) => `FILE ${path}\n${content}`),
    ].join('\n\n');
    const hash = await sha256(payload);
    const qa = agentsState().agents['agent-qa'];
    agentsState().updateMission({
      currentStage: 'shipped',
      stageIndex: 4,
      tasks: m.tasks.map((t) => ({ ...t, stage: 'shipped' })),
      qaCertificate: retained ? undefined : {
        certificateId: `cert-${m.id}`,
        missionId: m.id,
        missionTitle: m.title,
        signedByAgentId: qa.id,
        signedByName: qa.name,
        signedByModel: resolveAgentModel(qa, agentsState().roleDefaults),
        sha256Hash: hash,
        hashScope: `Outputs of ${m.tasks.length} tasks and ${finalFiles.size} final file proposals`,
        timestamp: new Date().toISOString(),
        source: 'live',
        qaVerdict: 'approve',
        verificationCommand: m.verification?.command,
        verificationExitCode: m.verification?.exitCode,
        summaryNotes: m.qaNotes ?? '',
      },
    });
    const autoApplied = autoAppliesChanges(agentsState().approvalMode)
      ? { applied: (m.proposedChanges ?? []).filter((change) => change.status === 'applied').length, failed: 0 }
      : undefined;
    finalize('completed', undefined, autoApplied);
  } catch (err) {
    handleRunExecutionError(err, guard);
  } finally {
    guard.timers.forEach(clearTimeout);
    if (getRunGuard() === guard) setRunGuard(null);
    if (getRunController() === controller) setRunController(null);
    const pausedCleanly = Boolean(guard.providerLimit || guard.networkOutage || guard.stopReason);
    if (!guard.providerLimit) store.updateMission({ providerLimit: undefined });
    if (!guard.networkOutage) store.updateMission({ networkOutage: undefined });
    if (!guard.stopReason) store.updateMission({ runLimitPause: undefined });
    if (!pausedCleanly) {
      void learnFromRun(mission.id, runRoot);
    }
  }
}

/** After a run, Sovereign distills durable lessons from it into project memory. */
export async function learnFromRun(runId: string, expectedRoot?: string) {
  const feedback = takeJournal(runId);
  const store = agentsState();
  const mission = currentMission();
  const sovereign = store.agents['agent-manager'];
  if (!mission || mission.id !== runId || !sovereign) return;
  if (!shouldReflect(store.learningMode, mission.status, feedback.length)) return;
  if (expectedRoot && useWorkspaceStore.getState().root !== expectedRoot) return;
  const memory = useMemoryStore.getState();
  if (memory.error) return;
  const ids = Object.keys(store.agents);
  let lessons;
  try {
    const result = await callAgent(sovereign, {
      system: `${sovereign.systemPrompt}\n\n${REFLECTION_INSTRUCTIONS}`,
      messages: [{ role: 'user', content: reflectionPrompt({ mission, agents: store.agents, feedback, known: memory.lessons }) }],
      signal: new AbortController().signal,
      note: 'Learning from the run',
    });
    lessons = parseLessons(result.text, ids, runId);
  } catch (err) {
    if (!feedback.length) {
      agentsState().logActivity({ kind: 'learning', level: 'warn', runId, text: `No lessons saved from this run: ${(err as Error).message}` });
      return;
    }
    lessons = feedbackLessons(feedback, runId);
  }
  if (!lessons.length) return;
  if (expectedRoot && useWorkspaceStore.getState().root !== expectedRoot) return;
  try {
    const res = await useMemoryStore.getState().add(lessons);
    const agents = agentsState().agents;
    const byAgent = new Map<string, number>();
    for (const l of res.added) byAgent.set(l.agentId, (byAgent.get(l.agentId) ?? 0) + 1);
    for (const [agentId, count] of byAgent) {
      const who = agentId === 'team' ? 'Team memory' : agents[agentId]?.name ?? agentId;
      agentsState().logActivity({ kind: 'learning', level: 'success', runId, agentId: agentId === 'team' ? undefined : agentId, text: `${who} learned ${count} lesson${count === 1 ? '' : 's'}` });
    }
    if (res.reinforced.length) {
      agentsState().logActivity({ kind: 'learning', level: 'info', runId, text: `${res.reinforced.length} known lesson${res.reinforced.length === 1 ? ' was' : 's were'} confirmed again` });
    }
  } catch (err) {
    agentsState().logActivity({ kind: 'learning', level: 'warn', runId, text: `Could not save lessons: ${(err as Error).message}` });
  }
}

export function stopRun() {
  cancelQuotaAutoResume();
  cancelNetworkAutoResume();
  const m = currentMission();
  if (m && !agentsState().isLiveRunning) takeJournal(m.id);
  getRunController()?.abort();
}

/** Called once at startup: restores auto-resume watchers (network outage or quota reset) or auto-resumes in Full access. */
export async function resumeInterruptedRun() {
  const store = agentsState();
  const m = currentMission();
  if (m?.status === 'paused' && m.networkOutage && !store.isLiveRunning) {
    if (store.autoResumeOnReconnect !== false) {
      store.logActivity({ kind: 'run', level: 'info', runId: m.id, text: 'Restored offline-paused run — watching for internet to auto-resume.' });
      scheduleNetworkAutoResume('run', m.networkOutage.provider, { immediate: true });
    }
    return;
  }
  if (m?.status === 'paused' && m.providerLimit && !store.isLiveRunning) {
    if ((store.budgetPolicy ?? DEFAULT_BUDGET_POLICY).autoResumeOnQuotaReset) {
      scheduleQuotaAutoResume(m.providerLimit.resetAt);
    }
    return;
  }
  if (!shouldAutoResume(m, store.approvalMode, store.isLiveRunning)) return;
  store.logActivity({ kind: 'run', level: 'info', runId: m!.id, text: 'Full access: resuming the run that was interrupted when Agent HQ closed' });
  await resumeRun();
}

export async function resumeRun() {
  cancelQuotaAutoResume();
  cancelNetworkAutoResume();
  const m = currentMission();
  if (!m || agentsState().isLiveRunning) return;
  if (m.providerLimit && isProviderExhausted(useConnectionsStore.getState().exhausted, m.providerLimit.provider)) {
    const { providers, exhausted } = useConnectionsStore.getState();
    const blocked = m.providerLimit.provider;
    const available = providers.some((provider) => provider.id !== blocked && provider.connection
      && !isProviderExhausted(exhausted, provider.id)
      && provider.models.some((model) => model.selectable !== false && !isModelExhausted(exhausted, model.ref) && quotaScopeKey(model.ref) !== blocked));
    if (!available) {
      agentsState().logActivity({ kind: 'run', level: 'warn', runId: m.id, text: m.error ?? 'Provider usage limit has not reset yet.' });
      return;
    }
  }
  if (m.tasks.some((task) => task.computerNeedsReview || task.error === DESKTOP_INTERRUPTED)) {
    agentsState().logActivity({ kind: 'run', level: 'warn', runId: m.id, text: 'Inspect the desktop app, then Retry the interrupted desktop task before resuming. Its actions may already have taken effect.' });
    return;
  }
  agentsState().updateMission({ networkOutage: undefined, runLimitPause: undefined });
  for (const t of m.tasks) {
    if (t.status === 'failed' || t.status === 'cancelled' || t.status === 'in_progress' || t.status === 'review') {
      agentsState().updateTask(t.id, { status: 'pending', error: undefined });
    }
  }
  agentsState().logActivity({ kind: 'run', level: 'info', runId: m.id, text: 'Run resumed' });
  await executeRun();
}

export async function retryTask(taskId: string) {
  const m = currentMission();
  if (!m || agentsState().isLiveRunning) return;
  agentsState().updateTask(taskId, { status: 'pending', error: undefined, output: undefined, computerNeedsReview: undefined });
  await resumeRun();
}

registerLifecycleBridge({
  executeRun,
  resumeRun,
  stopRun,
  sendToOrchestrator,
});
