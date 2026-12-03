import { api } from '@/api/client';
import type { ProgressGoal } from '@/types';

export const PROGRESS_BUDGET_CHARS = 2500;

export function formatProgressBrief(text: string): string {
  const clean = text.trim();
  if (!clean) return '';
  return `\n\nPersistent Progress Tracker (verified items are done; focus on remaining work and locked decisions):\n${clean}`;
}

export async function progressBrief(goalId?: string): Promise<string> {
  try {
    const res = await api.progressContext(goalId, PROGRESS_BUDGET_CHARS);
    return formatProgressBrief(res.text);
  } catch {
    return '';
  }
}

export function computeGoalProgress(goal: ProgressGoal | null | undefined): {
  total: number;
  verified: number;
  completed: number;
  inProgress: number;
  blocked: number;
  pending: number;
  percentDone: number;
  percentVerified: number;
} {
  if (!goal) {
    return { total: 0, verified: 0, completed: 0, inProgress: 0, blocked: 0, pending: 0, percentDone: 0, percentVerified: 0 };
  }
  const total = goal.items.length;
  const verified = goal.items.filter((i) => i.status === 'verified').length;
  const completed = goal.items.filter((i) => i.status === 'completed').length;
  const inProgress = goal.items.filter((i) => i.status === 'in_progress').length;
  const blocked = goal.items.filter((i) => i.status === 'blocked').length;
  const pending = goal.items.filter((i) => i.status === 'pending').length;
  return {
    total,
    verified,
    completed,
    inProgress,
    blocked,
    pending,
    percentDone: total ? Math.round(((verified + completed) / total) * 100) : 0,
    percentVerified: total ? Math.round((verified / total) * 100) : 0,
  };
}

export function buildContinuePrompt(goal: ProgressGoal, extra?: string): string {
  const latest = goal.checkpoints[goal.checkpoints.length - 1];
  const open = goal.items.filter((i) => i.status !== 'verified');
  const shown = open.slice(0, 12);
  const more = open.length > shown.length ? `\n…and ${open.length - shown.length} more` : '';
  const checkpointLine = latest
    ? `Latest checkpoint (${new Date(latest.timestamp).toLocaleString()}): ${latest.summary}${latest.nextHandoff?.trim() ? `\nNext handoff: ${latest.nextHandoff.trim()}` : ''}`
    : '';
  const itemsBlock = open.length
    ? `Remaining items (${open.length}):\n${shown
        .map((i) => `- [${i.status}] ${i.title}${i.description ? ` — ${i.description}` : ''}${i.notes ? `: ${i.notes}` : ''}`)
        .join('\n')}${more}`
    : goal.items.length
      ? 'Verify that all goal acceptance criteria are satisfied and tested.'
      : 'No checklist items defined yet. Follow the goal summary and acceptance criteria.';
  const lines = [
    `Continue persistent goal "${goal.title}" [${goal.id}].`,
    goal.summary ? `Summary: ${goal.summary}` : '',
    goal.verifyCommand ? `Verification command: ${goal.verifyCommand}` : '',
    goal.decisions.length ? `Locked decisions:\n${goal.decisions.map((d) => `- ${d}`).join('\n')}` : '',
    goal.acceptanceCriteria.length ? `Acceptance criteria:\n${goal.acceptanceCriteria.map((c) => `- ${c}`).join('\n')}` : '',
    itemsBlock,
    checkpointLine,
    latest?.blockers?.length ? `Open blockers to resolve:\n${latest.blockers.map((b) => `- ${b}`).join('\n')}` : '',
    extra?.trim() ? `Additional direction: ${extra.trim()}` : '',
  ].filter(Boolean);
  return lines.join('\n\n');
}
