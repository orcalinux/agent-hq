import { useAgentStore } from '@/store/useAgentStore';
import type { MissionState, NetworkOutageState } from '@/types';
import { checkBudgetPolicy, computeMonthlyUsage, DEFAULT_BUDGET_POLICY, describeBudget } from '../budgets';
import { checkLimits, describeLimit, type LimitKind, type LimitReading } from '../runLimits';

export const QA_TASK_ID = 'qa-review';

/**
 * Runtime dispatch bridge registered by `lifecycle.ts` so lower layers (`planning.ts`, `autoResume.ts`)
 * can invoke lifecycle operations without creating circular static imports.
 */
export interface LifecycleBridge {
  executeRun: () => Promise<void>;
  resumeRun: () => Promise<void>;
  stopRun: () => void;
  sendToOrchestrator: (
    text: string,
    attachments?: string[],
    options?: { skipCommands?: boolean; suppressUserEcho?: boolean; images?: import('@/types').ChatImageAttachment[]; reuseReplyId?: string },
  ) => Promise<void>;
}

let lifecycleBridge: LifecycleBridge | null = null;

export function registerLifecycleBridge(bridge: LifecycleBridge): void {
  lifecycleBridge = bridge;
}

export function getLifecycleBridge(): LifecycleBridge {
  if (!lifecycleBridge) {
    throw new Error('Orchestrator lifecycle bridge is not initialized.');
  }
  return lifecycleBridge;
}

let runController: AbortController | null = null;
let chatController: AbortController | null = null;

export function getRunController(): AbortController | null {
  return runController;
}

export function setRunController(controller: AbortController | null): void {
  runController = controller;
}

export function getChatController(): AbortController | null {
  return chatController;
}

export function setChatController(controller: AbortController | null): void {
  chatController = controller;
}

export const runTotals = {
  promptTokens: 0,
  completionTokens: 0,
  otherTokens: 0,
  costUSD: 0,
  unpricedTokens: 0,
};

export interface RunGuard {
  startedAt: number;
  priorMonthSpend?: { costUSD: number; tokens: number; byAgent: Record<string, { costUSD: number; tokens: number }> };
  callsByAgent: Record<string, number>;
  costByAgent: Record<string, number>;
  tokensByAgent: Record<string, number>;
  warned: Set<LimitKind>;
  warnedBudgets: Set<string>;
  stopReason: string | null;
  providerLimit?: MissionState['providerLimit'];
  networkOutage?: NetworkOutageState;
  timers: Array<ReturnType<typeof setTimeout>>;
}

let runGuard: RunGuard | null = null;

export function getRunGuard(): RunGuard | null {
  return runGuard;
}

export function setRunGuard(guard: RunGuard | null): void {
  runGuard = guard;
}

/** The model that really did a task: the member of a Magpie group that answered, when known. */
export const servedByTask = new Map<string, string>();

export const agentsState = () => useAgentStore.getState();

export function currentMission(): MissionState | null {
  const m = agentsState().activeMission;
  return m && m.source === 'live' ? m : null;
}

export function taskById(id: string) {
  return currentMission()?.tasks.find((t) => t.id === id);
}

export function isAbort(err: unknown): boolean {
  return (err as Error)?.name === 'AbortError';
}

export function throttle(fn: (v: string) => void, ms = 200) {
  let last = 0;
  let pending: string | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const flush = () => {
    if (pending !== null) fn(pending);
    pending = null;
    last = Date.now();
    timer = null;
  };
  const wrapped = (v: string) => {
    pending = v;
    if (Date.now() - last >= ms) flush();
    else if (!timer) timer = setTimeout(flush, ms);
  };
  wrapped.flush = () => {
    if (timer) clearTimeout(timer);
    flush();
  };
  return wrapped as typeof wrapped & { flush: () => void };
}

export function limitStopError(reason: string): Error {
  return Object.assign(new Error(`Stopped by run limit: ${reason}`), { name: 'AbortError' });
}

export function enforceQuietly(guard: RunGuard): void {
  try {
    enforceLimits(guard);
  } catch {
    /* the stop is recorded on the guard and the run controller is aborted */
  }
}

export function limitText(r: LimitReading): string {
  return describeLimit(r, r.agentId ? agentsState().agents[r.agentId]?.name : undefined);
}

export function buildAgentSpend(guard: RunGuard): Record<string, { costUSD: number; tokens: number }> {
  const out: Record<string, { costUSD: number; tokens: number }> = {};
  for (const agentId of new Set([...Object.keys(guard.costByAgent), ...Object.keys(guard.tokensByAgent)])) {
    out[agentId] = {
      costUSD: guard.costByAgent[agentId] ?? 0,
      tokens: guard.tokensByAgent[agentId] ?? 0,
    };
  }
  return out;
}

/** Checks the run's per-run limits and cross-run monthly budgets; warns at 80% and stops the whole run at 100%. */
export function enforceLimits(guard: RunGuard, agentId?: string, opts?: { skipCalls?: boolean }): void {
  if (guard.stopReason) throw limitStopError(guard.stopReason);
  const { stop, warnings } = checkLimits(
    agentsState().runLimits,
    {
      costUSD: runTotals.costUSD,
      tokens: runTotals.promptTokens + runTotals.completionTokens + runTotals.otherTokens,
      elapsedMs: Date.now() - guard.startedAt,
      callsByAgent: guard.callsByAgent,
      costByAgent: guard.costByAgent,
    },
    { agentId, skipCalls: opts?.skipCalls },
  );
  const runId = currentMission()?.id;
  for (const w of warnings) {
    if (guard.warned.has(w.kind)) continue;
    guard.warned.add(w.kind);
    agentsState().logActivity({ kind: 'run', level: 'warn', runId, text: `Run limit at ${Math.round(w.ratio * 100)}%: ${limitText(w)}` });
  }
  if (stop) {
    stopForLimit(guard, limitText(stop));
    throw limitStopError(guard.stopReason!);
  }
  const allSpend = buildAgentSpend(guard);
  const baseline = guard.priorMonthSpend;
  const activeMonthSpend = baseline
    ? Object.fromEntries(
        Object.entries(allSpend).map(([id, s]) => [
          id,
          {
            costUSD: Math.max(0, s.costUSD - (baseline.byAgent[id]?.costUSD ?? 0)),
            tokens: Math.max(0, s.tokens - (baseline.byAgent[id]?.tokens ?? 0)),
          },
        ]),
      )
    : allSpend;
  const totalTokens = runTotals.promptTokens + runTotals.completionTokens + runTotals.otherTokens;
  const monthlyUsage = computeMonthlyUsage(agentsState().runHistory ?? [], {
    id: runId,
    costUSD: baseline ? Math.max(0, runTotals.costUSD - baseline.costUSD) : runTotals.costUSD,
    tokens: baseline ? Math.max(0, totalTokens - baseline.tokens) : totalTokens,
    agentSpend: activeMonthSpend,
  });
  const budgetCheck = checkBudgetPolicy(agentsState().budgetPolicy ?? DEFAULT_BUDGET_POLICY, monthlyUsage, agentId ? { agentId } : undefined);
  for (const w of budgetCheck.warnings) {
    const warnKey = w.agentId ? `${w.kind}:${w.agentId}` : w.kind;
    if (guard.warnedBudgets.has(warnKey)) continue;
    guard.warnedBudgets.add(warnKey);
    const agentName = w.agentId ? agentsState().agents[w.agentId]?.name : undefined;
    agentsState().logActivity({ kind: 'run', level: 'warn', runId, text: `Monthly budget at ${Math.round(w.ratio * 100)}%: ${describeBudget(w, agentName)}` });
  }
  if (budgetCheck.stop) {
    const stopAgentName = budgetCheck.stop.agentId ? agentsState().agents[budgetCheck.stop.agentId]?.name : undefined;
    stopForLimit(guard, describeBudget(budgetCheck.stop, stopAgentName));
    throw limitStopError(guard.stopReason!);
  }
}

export function stopForLimit(guard: RunGuard, reason: string): void {
  if (guard.stopReason) return;
  guard.stopReason = reason;
  agentsState().logActivity({ kind: 'run', level: 'warn', runId: currentMission()?.id, text: `Run paused by limit: ${reason}. Finished work and recovery checkpoint are saved. Raise the limit in Settings → Run limits, then Resume.` });
  runController?.abort();
}
