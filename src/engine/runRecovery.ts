import type {
  ApprovalMode,
  ContinuityPauseReason,
  ContinuityTaskSummary,
  KanbanTaskCard,
  MissionContinuitySnapshot,
  MissionState,
  ProposedFileChange,
} from '@/types';
import { compactFileOutputs, stripThinking, truncate } from './orchestratorParsing';

export const INTERRUPTED_MESSAGE = 'Interrupted: Agent HQ closed or reloaded during the run. Finished tasks are kept; Resume continues the rest.';
export const DESKTOP_INTERRUPTED = 'Interrupted after desktop actions. They may have taken effect; check the app, then Retry this task.';
export const STOPPED_BEFORE_COMPLETION = 'Stopped before completion.';

/** Resets mid-flight tasks back to pending while guarding tasks that already took desktop actions. */
export function resetInFlightTasks(tasks: KanbanTaskCard[]): KanbanTaskCard[] {
  return tasks.map((t) => {
    if (t.status === 'in_progress' || t.status === 'review') {
      if (t.computerActions) {
        return { ...t, status: 'failed', progress: 0, error: DESKTOP_INTERRUPTED, computerNeedsReview: true };
      }
      return { ...t, status: 'pending', progress: 0, error: undefined };
    }
    if (t.status === 'pending' && t.error === STOPPED_BEFORE_COMPLETION) {
      return { ...t, error: undefined };
    }
    return t;
  });
}

function summarizeTaskOutput(output?: string): string | undefined {
  if (!output) return undefined;
  const compact = compactFileOutputs(output, 240)
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .join(' ')
    .trim();
  if (!compact) return undefined;
  return compact.length <= 160 ? compact : `${compact.slice(0, 157)}...`;
}

function nextActionForReason(
  reason: ContinuityPauseReason,
  pendingTasks: ContinuityTaskSummary[],
): string {
  const nextTitle = pendingTasks[0] ? `"${pendingTasks[0].title}"` : 'QA review';
  switch (reason) {
    case 'network':
      return `Auto-resumes when internet connectivity returns, continuing from ${nextTitle}.`;
    case 'quota':
      return `Resumes after provider quota resets or when another provider is connected, continuing from ${nextTitle}.`;
    case 'run_limit':
      return `Raise limits in Settings -> Run limits and press Resume to continue from ${nextTitle}.`;
    case 'interrupted':
      return `Resume continues from ${nextTitle} while keeping completed outputs and preserved files.`;
  }
}

export function buildContinuitySnapshot(
  mission: MissionState,
  opts: {
    reason: ContinuityPauseReason;
    detail: string;
    agents?: Record<string, { name: string }>;
    usage?: { costUSD: number; tokens: number };
    pausedAt?: number;
  },
): MissionContinuitySnapshot {
  const pausedAt = opts.pausedAt ?? Date.now();
  const changes = mission.proposedChanges ?? [];
  const filesByTask = new Map<string, Set<string>>();
  const latestFiles = new Map<string, ProposedFileChange['status']>();
  for (const c of changes) {
    latestFiles.set(c.path, c.status);
    const ids = [c.taskId, ...(c.sourceTaskIds ?? [])].filter(Boolean);
    for (const id of ids) {
      let set = filesByTask.get(id);
      if (!set) {
        set = new Set<string>();
        filesByTask.set(id, set);
      }
      set.add(c.path);
    }
  }

  const completedTasks: ContinuityTaskSummary[] = [];
  const pendingTasks: ContinuityTaskSummary[] = [];
  const blockedTasks: ContinuityTaskSummary[] = [];

  for (const task of mission.tasks ?? []) {
    const agentId = task.assignedAgentId || 'agent-manager';
    const agentName = opts.agents?.[agentId]?.name ?? task.dependsOnAgentName ?? agentId;
    const files = filesByTask.has(task.id) ? [...filesByTask.get(task.id)!] : undefined;
    const entry: ContinuityTaskSummary = {
      id: task.id,
      title: task.title || task.id,
      agentId,
      agentName,
      stage: task.stage ?? mission.currentStage ?? 'implementation',
      ...(task.status === 'completed' ? { summary: summarizeTaskOutput(task.output) } : {}),
      ...(files?.length ? { files } : {}),
      ...(task.dependsOn?.length ? { dependsOn: task.dependsOn } : {}),
      ...(task.error ? { error: stripThinking(task.error).slice(0, 200) } : {}),
    };
    if (task.status === 'completed') {
      completedTasks.push(entry);
    } else if (task.status === 'failed' || task.status === 'cancelled') {
      blockedTasks.push(entry);
    } else {
      pendingTasks.push(entry);
    }
  }

  return {
    version: 1,
    reason: opts.reason,
    detail: opts.detail,
    pausedAt,
    stage: mission.currentStage ?? 'implementation',
    totalTasks: mission.tasks?.length ?? 0,
    completedTasks,
    pendingTasks,
    blockedTasks,
    touchedFiles: [...latestFiles.entries()].map(([path, status]) => ({ path, status })),
    ...(mission.verification
      ? {
          verification: {
            command: mission.verification.command,
            exitCode: mission.verification.exitCode,
            passed: mission.verification.exitCode === 0,
          },
        }
      : {}),
    ...(opts.usage ? { usage: opts.usage } : {}),
    nextAction: nextActionForReason(opts.reason, pendingTasks),
  };
}

const REASON_LABEL: Record<ContinuityPauseReason, string> = {
  network: 'Network outage',
  quota: 'Provider quota limit',
  run_limit: 'Run or monthly budget limit',
  interrupted: 'Interrupted run',
};

export function formatContinuityBrief(
  mission: MissionState,
  snapshot?: MissionContinuitySnapshot,
  maxChars = 2_600,
): string {
  const snap = snapshot ?? mission.continuity ?? buildContinuitySnapshot(mission, {
    reason: mission.networkOutage
      ? 'network'
      : mission.providerLimit
        ? 'quota'
        : mission.runLimitPause
          ? 'run_limit'
          : 'interrupted',
    detail: mission.error ?? 'Run paused.',
  });
  const lines: string[] = [
    '## Active Run Recovery Context',
    `Mission: ${mission.title} (${mission.id})`,
    `Pause reason: ${REASON_LABEL[snap.reason]} — ${snap.detail}`,
    `Paused at: ${new Date(snap.pausedAt).toISOString()} · Stage: ${snap.stage} · Progress: ${snap.completedTasks.length}/${snap.totalTasks} completed, ${snap.pendingTasks.length} remaining${snap.blockedTasks.length ? `, ${snap.blockedTasks.length} blocked` : ''}`,
  ];
  if (snap.completedTasks.length) {
    lines.push('Completed tasks (keep intact, do not redo):');
    for (const t of snap.completedTasks.slice(0, 12)) {
      const files = t.files?.length ? ` [files: ${t.files.join(', ')}]` : '';
      const summary = t.summary ? ` — ${t.summary}` : '';
      lines.push(`- ${t.title} (${t.agentName})${files}${summary}`);
    }
  }
  if (snap.pendingTasks.length) {
    lines.push('Remaining tasks:');
    for (const t of snap.pendingTasks.slice(0, 12)) {
      const deps = t.dependsOn?.length ? ` (after ${t.dependsOn.join(', ')})` : '';
      lines.push(`- ${t.title} (${t.agentName}, ${t.stage})${deps}`);
    }
  }
  if (snap.blockedTasks.length) {
    lines.push('Blocked or failed tasks:');
    for (const t of snap.blockedTasks.slice(0, 8)) {
      lines.push(`- ${t.title} (${t.agentName})${t.error ? `: ${t.error}` : ''}`);
    }
  }
  if (snap.touchedFiles.length) {
    lines.push(
      `Preserved files (${snap.touchedFiles.length}): ${snap.touchedFiles
        .slice(0, 20)
        .map((f) => `${f.path} (${f.status})`)
        .join(', ')}`,
    );
  }
  if (snap.verification) {
    lines.push(
      `Last verification: ${snap.verification.command} (exit ${snap.verification.exitCode ?? 'unknown'})`,
    );
  }
  lines.push(`Next step: ${snap.nextAction}`);
  return truncate(lines.join('\n'), maxChars);
}

/**
 * The saved form of a run that was still going when the app stopped. Finished tasks keep their output; tasks that
 * were mid-flight go back to pending so Resume redoes only them, unless they already acted on the desktop: those
 * fail with a note, because replaying a click or keystroke can do it twice. Runs that already ended are saved unchanged.
 */
export function reconcileInterrupted(mission: MissionState): MissionState {
  if (mission.source !== 'live' || mission.status !== 'running') return mission;
  const resetTasks = resetInFlightTasks(mission.tasks);
  const pausedAt = Date.now();
  const base: MissionState = {
    ...mission,
    status: 'cancelled',
    error: INTERRUPTED_MESSAGE,
    interrupted: true,
    tasks: resetTasks,
  };
  return {
    ...base,
    continuity: buildContinuitySnapshot(base, {
      reason: 'interrupted',
      detail: INTERRUPTED_MESSAGE,
      pausedAt,
    }),
  };
}

/** In Full access an interrupted run picks up again on its own, unless a task stopped mid-way through desktop actions. */
export function shouldAutoResume(mission: MissionState | null, mode: ApprovalMode, running: boolean): boolean {
  return !!mission && mission.source === 'live' && !!mission.interrupted && mission.status === 'cancelled' && mode === 'full' && !running
    && !mission.tasks.some((t) => t.computerNeedsReview || t.error === DESKTOP_INTERRUPTED);
}
