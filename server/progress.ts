import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { resolveInside } from './security';
import {
  PROGRESS_GOAL_STATUSES,
  PROGRESS_ITEM_STATUSES,
  type ProgressCheckpoint,
  type ProgressGoal,
  type ProgressGoalStatus,
  type ProgressItem,
  type ProgressItemStatus,
  type ProgressStoreFile,
} from '../src/types/progress';

export const PROGRESS_DIR = '.agent-hq/progress';
export const PROGRESS_FILE = `${PROGRESS_DIR}/goals.json`;
export const PROGRESS_MARKDOWN_FILE = `${PROGRESS_DIR}/PROGRESS.md`;
export const PROGRESS_GITIGNORE_FILE = `${PROGRESS_DIR}/.gitignore`;

const MAX_ITEMS_PER_GOAL = 200;
const MAX_CHECKPOINTS_PER_GOAL = 100;

export class ProgressError extends Error {
  constructor(public status: number, message: string) {
    super(message);
    this.name = 'ProgressError';
  }
}

function defaultStore(): ProgressStoreFile {
  return { version: 1, activeGoalId: null, keepLocal: false, goals: [] };
}

function cleanText(raw: unknown, max = 1200): string {
  return String(raw ?? '').replace(/\r\n/g, '\n').trim().slice(0, max);
}

function cleanLineArray(raw: unknown, maxItems = 40, maxLen = 300): string[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((entry) => cleanText(entry, maxLen).replace(/\n+/g, ' '))
    .filter(Boolean)
    .slice(0, maxItems);
}

function normalizeStatus(raw: unknown): ProgressItemStatus {
  const s = String(raw ?? '').trim().toLowerCase() as ProgressItemStatus;
  return (PROGRESS_ITEM_STATUSES as readonly string[]).includes(s) ? s : 'pending';
}

function normalizeGoalStatus(raw: unknown): ProgressGoalStatus {
  const s = String(raw ?? '').trim().toLowerCase() as ProgressGoalStatus;
  return (PROGRESS_GOAL_STATUSES as readonly string[]).includes(s) ? s : 'active';
}

function normalizeItem(raw: Partial<ProgressItem> & { title?: unknown }, now: number): ProgressItem | null {
  if (!raw || typeof raw !== 'object') return null;
  const title = cleanText(raw.title, 200).replace(/\n+/g, ' ');
  if (!title) return null;
  const status = normalizeStatus(raw.status);
  const id = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim().slice(0, 64) : `item-${randomUUID().slice(0, 8)}`;
  const item: ProgressItem = {
    id,
    title,
    status,
    updatedAt: typeof raw.updatedAt === 'number' && Number.isFinite(raw.updatedAt) ? raw.updatedAt : now,
  };
  const description = cleanText(raw.description, 1000);
  if (description) item.description = description;
  const criteria = cleanLineArray(raw.acceptanceCriteria, 20, 240);
  if (criteria.length) item.acceptanceCriteria = criteria;
  if (typeof raw.ownerAgentId === 'string' && raw.ownerAgentId.trim()) item.ownerAgentId = raw.ownerAgentId.trim().slice(0, 80);
  if (typeof raw.linkedTaskId === 'string' && raw.linkedTaskId.trim()) item.linkedTaskId = raw.linkedTaskId.trim().slice(0, 80);
  if (status === 'verified') {
    item.verifiedAt = typeof raw.verifiedAt === 'number' && Number.isFinite(raw.verifiedAt) ? raw.verifiedAt : now;
  }
  if (typeof raw.verificationCommand === 'string' && raw.verificationCommand.trim()) {
    item.verificationCommand = raw.verificationCommand.trim().slice(0, 200);
  }
  const notes = cleanText(raw.notes, 800);
  if (notes) item.notes = notes;
  return item;
}

function normalizeCheckpoint(raw: Partial<ProgressCheckpoint>, now: number): ProgressCheckpoint | null {
  const summary = cleanText(raw.summary, 600);
  if (!summary) return null;
  const source = raw.source === 'manual' || raw.source === 'cli' || raw.source === 'mcp' ? raw.source : 'auto';
  const cp: ProgressCheckpoint = {
    id: typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim().slice(0, 64) : `cp-${randomUUID().slice(0, 8)}`,
    timestamp: typeof raw.timestamp === 'number' && Number.isFinite(raw.timestamp) ? raw.timestamp : now,
    summary,
    completedItemIds: Array.isArray(raw.completedItemIds) ? raw.completedItemIds.map(String).filter(Boolean).slice(0, 100) : [],
    touchedFiles: Array.isArray(raw.touchedFiles) ? raw.touchedFiles.map(String).filter(Boolean).slice(0, 100) : [],
    nextHandoff: cleanText(raw.nextHandoff ?? '', 800) || summary,
    source,
  };
  if (raw.verification && typeof raw.verification.command === 'string') {
    cp.verification = {
      command: raw.verification.command.slice(0, 200),
      exitCode: typeof raw.verification.exitCode === 'number' || raw.verification.exitCode === null ? raw.verification.exitCode : null,
    };
  }
  if (raw.qaVerdict === 'approve' || raw.qaVerdict === 'reject') cp.qaVerdict = raw.qaVerdict;
  const blockers = cleanLineArray(raw.blockers, 20, 300);
  if (blockers.length) cp.blockers = blockers;
  if (typeof raw.runId === 'string' && raw.runId.trim()) cp.runId = raw.runId.trim().slice(0, 80);
  return cp;
}

function normalizeGoal(raw: Partial<ProgressGoal>, now: number): ProgressGoal | null {
  const title = cleanText(raw.title, 200).replace(/\n+/g, ' ');
  if (!title) return null;
  const id = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim().slice(0, 64) : `goal-${randomUUID().slice(0, 8)}`;
  const items = Array.isArray(raw.items)
    ? raw.items.map((item) => (item && typeof item === 'object' ? normalizeItem(item, now) : null)).filter((i): i is ProgressItem => Boolean(i)).slice(0, MAX_ITEMS_PER_GOAL)
    : [];
  const checkpoints = Array.isArray(raw.checkpoints)
    ? raw.checkpoints.map((cp) => (cp && typeof cp === 'object' ? normalizeCheckpoint(cp, now) : null)).filter((c): c is ProgressCheckpoint => Boolean(c)).slice(-MAX_CHECKPOINTS_PER_GOAL)
    : [];
  const goal: ProgressGoal = {
    id,
    title,
    summary: cleanText(raw.summary, 2000),
    status: normalizeGoalStatus(raw.status),
    acceptanceCriteria: cleanLineArray(raw.acceptanceCriteria, 40, 300),
    decisions: cleanLineArray(raw.decisions, 40, 300),
    items,
    checkpoints,
    createdAt: typeof raw.createdAt === 'number' && Number.isFinite(raw.createdAt) ? raw.createdAt : now,
    updatedAt: typeof raw.updatedAt === 'number' && Number.isFinite(raw.updatedAt) ? raw.updatedAt : now,
  };
  if (typeof raw.verifyCommand === 'string' && raw.verifyCommand.trim()) goal.verifyCommand = raw.verifyCommand.trim().slice(0, 200);
  if (typeof raw.templatePackId === 'string' && raw.templatePackId.trim()) goal.templatePackId = raw.templatePackId.trim().slice(0, 80);
  return goal;
}

function atomicWrite(target: string, content: string): void {
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const tmp = `${target}.${process.pid}.${randomUUID().slice(0, 6)}.tmp`;
  try {
    fs.writeFileSync(tmp, content, 'utf8');
    fs.renameSync(tmp, target);
  } catch (err) {
    fs.rmSync(tmp, { force: true });
    throw err;
  }
}

export function renderProgressMarkdown(store: ProgressStoreFile): string {
  const lines: string[] = [
    '# Agent HQ Progress Tracker',
    '',
    `> Updated: ${new Date().toISOString()} · Active goal: ${store.activeGoalId ?? 'none'} · Storage: ${store.keepLocal ? 'local (.gitignore)' : 'shared in git'}`,
    '',
  ];
  if (store.goals.length === 0) {
    lines.push('_No progress goals recorded yet._', '');
    return lines.join('\n');
  }
  for (const goal of store.goals) {
    const verified = goal.items.filter((i) => i.status === 'verified').length;
    const completed = goal.items.filter((i) => i.status === 'completed' || i.status === 'verified').length;
    const activeMark = store.activeGoalId === goal.id ? ' (active)' : '';
    lines.push(`## ${goal.title} \`[${goal.id}]\` — ${goal.status}${activeMark}`, '');
    if (goal.summary) lines.push(goal.summary, '');
    lines.push(`- **Progress:** ${verified} verified / ${completed} completed / ${goal.items.length} total`);
    if (goal.verifyCommand) lines.push(`- **Verification command:** \`${goal.verifyCommand}\``);
    if (goal.templatePackId) lines.push(`- **Pack template:** \`${goal.templatePackId}\``);
    lines.push('');
    if (goal.decisions.length) {
      lines.push('### Decisions & Constraints');
      for (const d of goal.decisions) lines.push(`- ${d}`);
      lines.push('');
    }
    if (goal.acceptanceCriteria.length) {
      lines.push('### Acceptance Criteria');
      for (const c of goal.acceptanceCriteria) lines.push(`- ${c}`);
      lines.push('');
    }
    if (goal.items.length) {
      lines.push('### Checklist');
      for (const item of goal.items) {
        const mark = item.status === 'verified' ? 'x' : item.status === 'completed' || item.status === 'in_progress' ? '~' : item.status === 'blocked' ? '!' : ' ';
        const owner = item.ownerAgentId ? ` (@${item.ownerAgentId})` : '';
        lines.push(`- [${mark}] **${item.title}** \`[${item.id}]\` (${item.status})${owner}${item.notes ? ` — ${item.notes}` : ''}`);
      }
      lines.push('');
    }
    if (goal.checkpoints.length) {
      lines.push('### Recent Checkpoints');
      for (const cp of goal.checkpoints.slice(-8).reverse()) {
        const when = new Date(cp.timestamp).toISOString();
        lines.push(`- **${when}** (${cp.source}): ${cp.summary}`);
        if (cp.verification) lines.push(`  - Verify \`${cp.verification.command}\`: exit ${cp.verification.exitCode ?? 'null'}`);
        if (cp.touchedFiles.length) lines.push(`  - Files: ${cp.touchedFiles.join(', ')}`);
        if (cp.blockers?.length) lines.push(`  - Blockers: ${cp.blockers.join('; ')}`);
        lines.push(`  - Next handoff: ${cp.nextHandoff}`);
      }
      lines.push('');
    }
  }
  return lines.join('\n');
}

export function loadProgress(root: string): ProgressStoreFile {
  const file = resolveInside(root, PROGRESS_FILE);
  if (!file) throw new ProgressError(400, 'Workspace path is invalid.');
  if (!fs.existsSync(file)) return defaultStore();
  let parsed: unknown;
  try {
    parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    throw new ProgressError(422, `${PROGRESS_FILE} is not valid JSON. Repair or remove it before saving progress.`);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new ProgressError(422, `${PROGRESS_FILE} must be a JSON object.`);
  }
  const obj = parsed as Partial<ProgressStoreFile>;
  const now = Date.now();
  const goals = Array.isArray(obj.goals)
    ? obj.goals.map((g) => (g && typeof g === 'object' ? normalizeGoal(g, now) : null)).filter((g): g is ProgressGoal => Boolean(g))
    : [];
  const activeGoalId =
    obj.activeGoalId === null
      ? null
      : typeof obj.activeGoalId === 'string' && goals.some((g) => g.id === obj.activeGoalId)
        ? obj.activeGoalId
        : goals.find((g) => g.status === 'active')?.id ?? null;
  return {
    version: 1,
    activeGoalId,
    keepLocal: Boolean(obj.keepLocal),
    goals,
  };
}

function syncProgressGitignore(root: string, keepLocal: boolean): void {
  const ignorePath = resolveInside(root, PROGRESS_GITIGNORE_FILE);
  if (!ignorePath) return;
  if (keepLocal) {
    atomicWrite(ignorePath, '# Ignore local agent-hq progress state\n*\n!.gitignore\n');
  } else {
    fs.rmSync(ignorePath, { force: true });
  }
}

export function saveProgress(root: string, store: ProgressStoreFile): ProgressStoreFile {
  const jsonFile = resolveInside(root, PROGRESS_FILE);
  const mdFile = resolveInside(root, PROGRESS_MARKDOWN_FILE);
  if (!jsonFile || !mdFile) throw new ProgressError(400, 'Workspace path is invalid.');
  const normalized: ProgressStoreFile = {
    version: 1,
    activeGoalId:
      store.activeGoalId === null
        ? null
        : store.activeGoalId && store.goals.some((g) => g.id === store.activeGoalId)
          ? store.activeGoalId
          : store.goals.find((g) => g.status === 'active')?.id ?? null,
    keepLocal: Boolean(store.keepLocal),
    goals: store.goals,
  };
  atomicWrite(jsonFile, `${JSON.stringify(normalized, null, 2)}\n`);
  atomicWrite(mdFile, renderProgressMarkdown(normalized));
  syncProgressGitignore(root, Boolean(normalized.keepLocal));
  return normalized;
}

export function setProgressKeepLocal(root: string, keepLocal: boolean): ProgressStoreFile {
  const store = loadProgress(root);
  store.keepLocal = Boolean(keepLocal);
  return saveProgress(root, store);
}

export interface UpsertGoalInput {
  id?: string;
  title: string;
  summary?: string;
  status?: ProgressGoalStatus;
  acceptanceCriteria?: string[];
  decisions?: string[];
  verifyCommand?: string;
  items?: Array<Partial<ProgressItem> & { title: string }>;
  templatePackId?: string;
  setActive?: boolean;
}

export function upsertGoal(
  root: string,
  input: UpsertGoalInput,
  now = Date.now(),
): { store: ProgressStoreFile; goal: ProgressGoal } {
  const title = cleanText(input.title, 200).replace(/\n+/g, ' ');
  if (!title) throw new ProgressError(400, 'A goal title is required.');
  const store = loadProgress(root);
  const existing = input.id ? store.goals.find((g) => g.id === input.id) : undefined;
  if (existing) {
    existing.title = title;
    if (input.summary !== undefined) existing.summary = cleanText(input.summary, 2000);
    if (input.status !== undefined) existing.status = normalizeGoalStatus(input.status);
    if (input.acceptanceCriteria !== undefined) existing.acceptanceCriteria = cleanLineArray(input.acceptanceCriteria, 40, 300);
    if (input.decisions !== undefined) existing.decisions = cleanLineArray(input.decisions, 40, 300);
    if (input.verifyCommand !== undefined) existing.verifyCommand = input.verifyCommand.trim().slice(0, 200) || undefined;
    if (input.templatePackId !== undefined) existing.templatePackId = input.templatePackId.trim().slice(0, 80) || undefined;
    if (input.items !== undefined) {
      existing.items = input.items.map((item) => normalizeItem(item, now)).filter((i): i is ProgressItem => Boolean(i)).slice(0, MAX_ITEMS_PER_GOAL);
    }
    existing.updatedAt = now;
    if (input.setActive) store.activeGoalId = existing.id;
    const saved = saveProgress(root, store);
    return { store: saved, goal: saved.goals.find((g) => g.id === existing.id)! };
  }

  const normalized = normalizeGoal(
    {
      id: input.id,
      title,
      summary: input.summary ?? '',
      status: input.status ?? 'active',
      acceptanceCriteria: input.acceptanceCriteria ?? [],
      decisions: input.decisions ?? [],
      verifyCommand: input.verifyCommand,
      templatePackId: input.templatePackId,
      items: (input.items ?? []).map((item) => normalizeItem(item, now)).filter((i): i is ProgressItem => Boolean(i)),
      checkpoints: [],
      createdAt: now,
      updatedAt: now,
    },
    now,
  )!;

  store.goals.unshift(normalized);
  if (input.setActive !== false) store.activeGoalId = normalized.id;
  const saved = saveProgress(root, store);
  return { store: saved, goal: saved.goals.find((g) => g.id === normalized.id)! };
}

export function patchGoal(
  root: string,
  id: string,
  patch: Record<string, unknown>,
  now = Date.now(),
): { store: ProgressStoreFile; goal: ProgressGoal } {
  if (!id) throw new ProgressError(400, 'Goal id is required.');
  const store = loadProgress(root);
  const goal = store.goals.find((g) => g.id === id);
  if (!goal) throw new ProgressError(404, 'Progress goal not found.');

  if (patch.title !== undefined) {
    const title = cleanText(patch.title, 200).replace(/\n+/g, ' ');
    if (!title) throw new ProgressError(400, 'Goal title cannot be empty.');
    goal.title = title;
  }
  if (patch.summary !== undefined) goal.summary = cleanText(patch.summary, 2000);
  if (patch.status !== undefined) goal.status = normalizeGoalStatus(patch.status);
  if (patch.verifyCommand !== undefined) {
    const v = String(patch.verifyCommand ?? '').trim().slice(0, 200);
    if (v) goal.verifyCommand = v;
    else delete goal.verifyCommand;
  }
  if (patch.acceptanceCriteria !== undefined) goal.acceptanceCriteria = cleanLineArray(patch.acceptanceCriteria, 40, 300);
  if (patch.decisions !== undefined) goal.decisions = cleanLineArray(patch.decisions, 40, 300);
  if (Array.isArray(patch.items)) {
    goal.items = patch.items
      .map((item) => (item && typeof item === 'object' ? normalizeItem(item as Partial<ProgressItem>, now) : null))
      .filter((i): i is ProgressItem => Boolean(i))
      .slice(0, MAX_ITEMS_PER_GOAL);
  }
  if (patch.addItem && typeof patch.addItem === 'object') {
    const created = normalizeItem(patch.addItem as Partial<ProgressItem>, now);
    if (!created) throw new ProgressError(400, 'Checklist item needs a title.');
    if (goal.items.length >= MAX_ITEMS_PER_GOAL) throw new ProgressError(400, `A goal supports up to ${MAX_ITEMS_PER_GOAL} items.`);
    goal.items.push(created);
  }
  if (patch.updateItem && typeof patch.updateItem === 'object') {
    const upd = patch.updateItem as Record<string, unknown>;
    const item = goal.items.find((i) => i.id === String(upd.id ?? ''));
    if (!item) throw new ProgressError(404, 'Checklist item not found.');
    if (upd.title !== undefined) {
      const nextTitle = cleanText(upd.title, 200).replace(/\n+/g, ' ');
      if (!nextTitle) throw new ProgressError(400, 'Item title cannot be empty.');
      item.title = nextTitle;
    }
    if (upd.description !== undefined) {
      const desc = cleanText(upd.description, 1000);
      if (desc) item.description = desc;
      else delete item.description;
    }
    if (upd.status !== undefined) {
      item.status = normalizeStatus(upd.status);
      if (item.status === 'verified') item.verifiedAt = now;
      else delete item.verifiedAt;
    }
    if (upd.notes !== undefined) {
      const notes = cleanText(upd.notes, 800);
      if (notes) item.notes = notes;
      else delete item.notes;
    }
    if (upd.ownerAgentId !== undefined) {
      const owner = String(upd.ownerAgentId ?? '').trim().slice(0, 80);
      if (owner) item.ownerAgentId = owner;
      else delete item.ownerAgentId;
    }
    if (upd.linkedTaskId !== undefined) {
      const linked = String(upd.linkedTaskId ?? '').trim().slice(0, 80);
      if (linked) item.linkedTaskId = linked;
      else delete item.linkedTaskId;
    }
    if (upd.verificationCommand !== undefined) {
      const cmd = String(upd.verificationCommand ?? '').trim().slice(0, 200);
      if (cmd) item.verificationCommand = cmd;
      else delete item.verificationCommand;
    }
    item.updatedAt = now;
  }
  if (typeof patch.removeItemId === 'string' && patch.removeItemId) {
    goal.items = goal.items.filter((i) => i.id !== patch.removeItemId);
  }
  if (patch.setActive === true) {
    store.activeGoalId = goal.id;
  } else if (patch.setActive === false && store.activeGoalId === goal.id) {
    store.activeGoalId = null;
  }

  goal.updatedAt = now;
  const saved = saveProgress(root, store);
  return { store: saved, goal: saved.goals.find((g) => g.id === goal.id)! };
}

export function deleteGoal(root: string, id: string): ProgressStoreFile {
  const store = loadProgress(root);
  const next = store.goals.filter((g) => g.id !== id);
  if (next.length === store.goals.length) throw new ProgressError(404, 'Progress goal not found.');
  store.goals = next;
  if (store.activeGoalId === id) {
    store.activeGoalId = next.find((g) => g.status === 'active')?.id ?? next[0]?.id ?? null;
  }
  return saveProgress(root, store);
}

export interface AddCheckpointInput {
  goalId?: string;
  summary: string;
  completedItemIds?: string[];
  verifiedItemIds?: string[];
  touchedFiles?: string[];
  verification?: { command: string; exitCode: number | null };
  qaVerdict?: 'approve' | 'reject';
  blockers?: string[];
  nextHandoff?: string;
  runId?: string;
  source?: 'auto' | 'manual' | 'cli' | 'mcp';
}

export function addCheckpoint(
  root: string,
  input: AddCheckpointInput,
  now = Date.now(),
): { store: ProgressStoreFile; goal: ProgressGoal; checkpoint: ProgressCheckpoint } {
  const store = loadProgress(root);
  const targetId = input.goalId || store.activeGoalId;
  const goal = targetId ? store.goals.find((g) => g.id === targetId) : undefined;
  if (!goal) throw new ProgressError(404, 'No active progress goal found to record a checkpoint.');

  const summary = cleanText(input.summary, 600);
  if (!summary) throw new ProgressError(400, 'Checkpoint summary is required.');

  const source = input.source === 'manual' || input.source === 'cli' || input.source === 'mcp' ? input.source : 'auto';
  const canVerify = input.verification?.exitCode === 0 || input.qaVerdict === 'approve' || source === 'manual';

  const completedSet = new Set(Array.isArray(input.completedItemIds) ? input.completedItemIds.map(String) : []);
  const verifiedSet = new Set(Array.isArray(input.verifiedItemIds) ? input.verifiedItemIds.map(String) : []);

  for (const item of goal.items) {
    if (verifiedSet.has(item.id) && canVerify) {
      item.status = 'verified';
      item.verifiedAt = now;
      if (input.verification?.command) item.verificationCommand = input.verification.command.slice(0, 200);
      item.updatedAt = now;
    } else if (completedSet.has(item.id) && item.status !== 'verified') {
      item.status = 'completed';
      item.updatedAt = now;
    }
  }

  const checkpoint = normalizeCheckpoint(
    {
      summary,
      completedItemIds: [...new Set([...completedSet, ...(canVerify ? verifiedSet : [])])],
      touchedFiles: input.touchedFiles ?? [],
      verification: input.verification,
      qaVerdict: input.qaVerdict,
      blockers: input.blockers ?? [],
      nextHandoff: input.nextHandoff ?? summary,
      runId: input.runId,
      source,
      timestamp: now,
    },
    now,
  )!;

  goal.checkpoints = [...goal.checkpoints, checkpoint].slice(-MAX_CHECKPOINTS_PER_GOAL);
  if (goal.items.length > 0 && goal.items.every((i) => i.status === 'verified')) {
    goal.status = 'completed';
  }
  goal.updatedAt = now;

  const saved = saveProgress(root, store);
  const savedGoal = saved.goals.find((g) => g.id === goal.id)!;
  return { store: saved, goal: savedGoal, checkpoint };
}

export function goalStats(goal: ProgressGoal | null) {
  if (!goal) return { total: 0, verified: 0, completed: 0, inProgress: 0, blocked: 0, pending: 0 };
  let verified = 0;
  let completed = 0;
  let inProgress = 0;
  let blocked = 0;
  let pending = 0;
  for (const item of goal.items) {
    if (item.status === 'verified') verified += 1;
    else if (item.status === 'completed') completed += 1;
    else if (item.status === 'in_progress') inProgress += 1;
    else if (item.status === 'blocked') blocked += 1;
    else pending += 1;
  }
  return { total: goal.items.length, verified, completed, inProgress, blocked, pending };
}

export function progressContext(
  root: string,
  opts: { goalId?: string; budgetChars?: number } = {},
): {
  goal: ProgressGoal | null;
  text: string;
  stats: ReturnType<typeof goalStats>;
} {
  const store = loadProgress(root);
  const targetId = opts.goalId ?? store.activeGoalId;
  const goal = (targetId ? store.goals.find((g) => g.id === targetId) : undefined) ?? null;
  if (!goal || goal.status === 'archived') {
    return { goal: null, text: '', stats: goalStats(null) };
  }

  const budget = Math.max(400, Math.min(opts.budgetChars ?? 2500, 12_000));
  const stats = goalStats(goal);
  const latest = goal.checkpoints[goal.checkpoints.length - 1];
  const openItems = goal.items.filter((i) => i.status !== 'verified');
  const verifiedItems = goal.items.filter((i) => i.status === 'verified');

  const lines: string[] = [
    `Active persistent goal [${goal.id}]: ${goal.title} (${goal.status}, ${stats.verified}/${stats.total} verified)`,
  ];
  if (goal.summary) lines.push(`Goal summary: ${goal.summary.slice(0, 320)}`);
  if (goal.verifyCommand) lines.push(`Verification command: ${goal.verifyCommand}`);
  if (goal.decisions.length) {
    lines.push('Locked decisions:');
    for (const d of goal.decisions.slice(0, 8)) lines.push(`- ${d}`);
  }
  if (verifiedItems.length) {
    lines.push(`Verified completed (${verifiedItems.length}): ${verifiedItems.slice(0, 8).map((i) => i.title).join('; ')}`);
  }
  if (openItems.length) {
    lines.push('Remaining / open checklist items:');
    for (const item of openItems.slice(0, 12)) {
      lines.push(`- [${item.status}] ${item.id}: ${item.title}${item.notes ? ` (${item.notes})` : ''}`);
    }
  }
  if (latest) {
    lines.push(`Latest checkpoint (${new Date(latest.timestamp).toISOString()}): ${latest.summary}`);
    if (latest.blockers?.length) lines.push(`Blockers: ${latest.blockers.join('; ')}`);
    lines.push(`Next handoff: ${latest.nextHandoff}`);
  }

  let text = lines.join('\n');
  if (text.length > budget) {
    text = `${text.slice(0, Math.max(0, budget - 20))}\n…[truncated]`;
  }
  return { goal, text, stats };
}
