import type { RunRecord } from '../types';
import { normalizeLimit, WARN_RATIO } from './runLimits';

export interface BudgetPolicy {
  monthlyCostUSD: number | null;
  monthlyCostPerAgentUSD: number | null;
  monthlyTokens: number | null;
  autoResumeOnQuotaReset: boolean;
}

export const DEFAULT_BUDGET_POLICY: BudgetPolicy = {
  monthlyCostUSD: null,
  monthlyCostPerAgentUSD: null,
  monthlyTokens: null,
  autoResumeOnQuotaReset: false,
};

export type BudgetKind = 'monthlyCost' | 'monthlyCostPerAgent' | 'monthlyTokens';

export interface AgentMonthlySpend {
  costUSD: number;
  tokens: number;
}

export interface MonthlyUsage {
  monthKey: string;
  costUSD: number;
  tokens: number;
  runsCount: number;
  byAgent?: Record<string, AgentMonthlySpend>;
}

export interface BudgetReading {
  kind: BudgetKind;
  used: number;
  limit: number;
  ratio: number;
  agentId?: string;
}

export interface BudgetCheck {
  stop: BudgetReading | null;
  warnings: BudgetReading[];
}

export function monthKeyOf(timestamp: number): string {
  const d = new Date(timestamp);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

export function normalizeBudgetPolicy(value: Partial<BudgetPolicy> | undefined): BudgetPolicy {
  const v = value ?? {};
  return {
    monthlyCostUSD: 'monthlyCostUSD' in v ? normalizeLimit(v.monthlyCostUSD) : DEFAULT_BUDGET_POLICY.monthlyCostUSD,
    monthlyCostPerAgentUSD: 'monthlyCostPerAgentUSD' in v ? normalizeLimit(v.monthlyCostPerAgentUSD) : DEFAULT_BUDGET_POLICY.monthlyCostPerAgentUSD,
    monthlyTokens: 'monthlyTokens' in v ? normalizeLimit(v.monthlyTokens) : DEFAULT_BUDGET_POLICY.monthlyTokens,
    autoResumeOnQuotaReset: Boolean(v.autoResumeOnQuotaReset),
  };
}

function mergeAgentSpend(target: Record<string, AgentMonthlySpend>, source?: Record<string, AgentMonthlySpend>) {
  if (!source) return;
  for (const [agentId, spend] of Object.entries(source)) {
    if (!agentId || !spend) continue;
    const costUSD = Number.isFinite(spend.costUSD) ? spend.costUSD : 0;
    const tokens = Number.isFinite(spend.tokens) ? spend.tokens : 0;
    const prev = target[agentId] ?? { costUSD: 0, tokens: 0 };
    target[agentId] = { costUSD: prev.costUSD + costUSD, tokens: prev.tokens + tokens };
  }
}

/** Sums recorded cost and tokens for the current local calendar month, avoiding double counting an active run already in runHistory. */
export function computeMonthlyUsage(
  runHistory: RunRecord[],
  activeRun?: { id?: string; costUSD: number; tokens: number; agentSpend?: Record<string, AgentMonthlySpend> },
  now = Date.now(),
): MonthlyUsage {
  const key = monthKeyOf(now);
  let costUSD = 0;
  let tokens = 0;
  let runsCount = 0;
  const byAgent: Record<string, AgentMonthlySpend> = {};
  for (const r of runHistory) {
    if (monthKeyOf(r.startedAt) !== key) continue;
    if (activeRun?.id && r.id === activeRun.id) continue;
    costUSD += Number.isFinite(r.costUSD) ? r.costUSD : 0;
    tokens += (Number.isFinite(r.promptTokens) ? r.promptTokens : 0) + (Number.isFinite(r.completionTokens) ? r.completionTokens : 0);
    mergeAgentSpend(byAgent, r.agentSpend);
    runsCount += 1;
  }
  if (activeRun) {
    costUSD += Number.isFinite(activeRun.costUSD) ? activeRun.costUSD : 0;
    tokens += Number.isFinite(activeRun.tokens) ? activeRun.tokens : 0;
    mergeAgentSpend(byAgent, activeRun.agentSpend);
    if (activeRun.id || activeRun.costUSD > 0 || activeRun.tokens > 0) runsCount += 1;
  }
  return { monthKey: key, costUSD, tokens, runsCount, byAgent };
}

export function checkBudgetPolicy(policy: BudgetPolicy, usage: MonthlyUsage, opts?: { agentId?: string }): BudgetCheck {
  const readings: BudgetReading[] = [];
  if (policy.monthlyCostUSD !== null) {
    readings.push({ kind: 'monthlyCost', used: usage.costUSD, limit: policy.monthlyCostUSD, ratio: usage.costUSD / policy.monthlyCostUSD });
  }
  if (policy.monthlyTokens !== null) {
    readings.push({ kind: 'monthlyTokens', used: usage.tokens, limit: policy.monthlyTokens, ratio: usage.tokens / policy.monthlyTokens });
  }
  if (policy.monthlyCostPerAgentUSD !== null && usage.byAgent) {
    const entries = opts?.agentId
      ? (usage.byAgent[opts.agentId] ? [[opts.agentId, usage.byAgent[opts.agentId]] as const] : [])
      : Object.entries(usage.byAgent);
    for (const [agentId, spend] of entries) {
      readings.push({
        kind: 'monthlyCostPerAgent',
        agentId,
        used: spend.costUSD,
        limit: policy.monthlyCostPerAgentUSD,
        ratio: spend.costUSD / policy.monthlyCostPerAgentUSD,
      });
    }
  }
  const over = readings.filter((r) => r.ratio >= 1).sort((a, b) => b.ratio - a.ratio);
  return { stop: over[0] ?? null, warnings: readings.filter((r) => r.ratio >= WARN_RATIO && r.ratio < 1) };
}

export function describeBudget(reading: BudgetReading, agentName?: string): string {
  if (reading.kind === 'monthlyCostPerAgent') {
    const label = agentName ?? reading.agentId ?? 'agent';
    return `monthly spend for ${label} $${reading.used.toFixed(2)} of the $${reading.limit.toFixed(2)} per-agent budget`;
  }
  return reading.kind === 'monthlyCost'
    ? `monthly spend $${reading.used.toFixed(2)} of the $${reading.limit.toFixed(2)} budget`
    : `monthly usage ${Math.round(reading.used).toLocaleString('en-US')} of the ${Math.round(reading.limit).toLocaleString('en-US')} token budget`;
}
