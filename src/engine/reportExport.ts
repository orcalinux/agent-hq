import type { AgentProfile, RunRecord } from '../types';
import type { MonthlyUsage } from './budgets';

/**
 * Escapes a single CSV cell per RFC 4180 while neutralizing spreadsheet formula injection
 * when string values begin with `=`, `+`, `-`, `@`, tab, or carriage return.
 */
export function escapeCsvCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  let str = String(value);
  if (typeof value !== 'number' && /^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

const CSV_HEADERS = [
  'id',
  'title',
  'source',
  'status',
  'startedAt',
  'completedAt',
  'durationMs',
  'tasksCompleted',
  'tasksTotal',
  'tasksFailed',
  'promptTokens',
  'completionTokens',
  'totalTokens',
  'costUSD',
  'unpricedTokens',
  'qaVerdict',
  'filesProposed',
  'filesApplied',
] as const;

export function buildRunsCsv(runs: RunRecord[]): string {
  const fmtIso = (ts: number | undefined) => (typeof ts === 'number' && Number.isFinite(ts) ? new Date(ts).toISOString() : '');
  const rows = [CSV_HEADERS.join(',')];
  for (const r of runs) {
    const validRange = typeof r.completedAt === 'number' && Number.isFinite(r.completedAt) && Number.isFinite(r.startedAt);
    const durationMs = validRange ? Math.max(0, r.completedAt! - r.startedAt) : '';
    const totalTokens = (Number.isFinite(r.promptTokens) ? r.promptTokens : 0) + (Number.isFinite(r.completionTokens) ? r.completionTokens : 0);
    const cells = [
      r.id,
      r.title,
      r.source,
      r.status,
      fmtIso(r.startedAt),
      fmtIso(r.completedAt),
      durationMs,
      r.tasksCompleted,
      r.tasksTotal,
      r.tasksFailed,
      r.promptTokens,
      r.completionTokens,
      totalTokens,
      Number.isFinite(r.costUSD) ? r.costUSD.toFixed(6) : '0.000000',
      r.unpricedTokens,
      r.qaVerdict ?? '',
      r.filesProposed,
      r.filesApplied,
    ];
    rows.push(cells.map(escapeCsvCell).join(','));
  }
  return `${rows.join('\n')}\n`;
}

export function buildUsageExportJson(input: {
  exportedAt: string;
  monthKey: string;
  monthly: MonthlyUsage;
  runs: RunRecord[];
  agents: AgentProfile[];
}): string {
  return JSON.stringify(
    {
      exportedAt: input.exportedAt,
      monthKey: input.monthKey,
      monthly: input.monthly,
      agents: input.agents.map((a) => ({
        id: a.id,
        name: a.name,
        role: a.role,
        title: a.title,
        tokenUsage: {
          calls: a.tokenUsage.calls,
          promptTokens: a.tokenUsage.promptTokens,
          completionTokens: a.tokenUsage.completionTokens,
          totalTokens: a.tokenUsage.totalTokens,
          estimatedCostUSD: a.tokenUsage.estimatedCostUSD,
          referenceCostUSD: a.tokenUsage.referenceCostUSD ?? 0,
          unpricedTokens: a.tokenUsage.unpricedTokens,
        },
        velocityMetrics: a.velocityMetrics,
      })),
      runs: input.runs,
    },
    null,
    2,
  );
}
