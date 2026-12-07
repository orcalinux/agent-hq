import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { getWorkspaceRoot, loadConfig, type ProviderId, type StoredConnection } from './config';
import { currentEmbedder } from './embeddings';
import { memoryContext } from './memory';
import { chat, discoverModels, PROVIDERS, providerDescriptor, type ChatRequest, type ChatResult } from './providers';
import { addCheckpoint, progressContext } from './progress';
import { saveJournal } from './runJournal';
import { stageTaskWorkspace, verifyTaskWorkspace } from './taskWorkspaces';
import { scanTree, writeFile } from './workspace';
import { parallelLimit, planNextWave, type SchedulableTask } from '../src/engine/scheduler';

export type HeadlessRunMode = 'ask' | 'plan' | 'build';

export interface ResolvedHeadlessModel {
  conn: StoredConnection;
  model: string;
  ref: string;
}

export interface HeadlessPlanTask {
  id: string;
  title: string;
  description: string;
  agentId: string;
  dependsOn: string[];
}

export interface HeadlessRunOptions {
  prompt: string;
  mode?: HeadlessRunMode;
  model?: string;
  workspace?: string;
  verify?: string;
  apply?: boolean;
  worktree?: boolean;
  goalId?: string;
  continueGoal?: boolean;
  source?: 'cli' | 'mcp' | 'server';
  /** Stable run identifier (used for staging/journal); defaults to a random `headless-xxxxxxxx`. */
  runId?: string;
  /** Caller-owned cancellation signal; aborting it cancels in-flight model calls and skips staging/apply. */
  signal?: AbortSignal;
  /** Structured lifecycle events for background/server-owned runs. */
  onEvent?: (event: HeadlessRunEvent) => void;
  onProgress?: (line: string) => void;
  chatFn?: (req: ChatRequest) => Promise<ChatResult>;
  resolveModelFn?: (ref?: string) => Promise<ResolvedHeadlessModel>;
}

export type HeadlessRunEventType =
  | 'started'
  | 'planned'
  | 'task_started'
  | 'task_completed'
  | 'task_failed'
  | 'staged'
  | 'verified'
  | 'applied'
  | 'completed'
  | 'failed'
  | 'cancelled';

export interface HeadlessRunEvent {
  type: HeadlessRunEventType | (string & {});
  ts: number;
  data: Record<string, unknown>;
}

export interface HeadlessRunResult {
  ok: boolean;
  /** True when the run stopped because the caller's AbortSignal fired. */
  cancelled?: boolean;
  mode: HeadlessRunMode;
  model: string;
  workspace: string;
  answer?: string;
  plan?: {
    summary: string;
    tasks: HeadlessPlanTask[];
  };
  tasks?: Array<{
    id: string;
    title: string;
    status: 'completed' | 'failed';
    output?: string;
    error?: string;
    filesProposed: string[];
  }>;
  proposedFiles?: Array<{ path: string; content: string; taskId: string; conflict?: boolean }>;
  appliedFiles?: string[];
  stagedWorktreePath?: string;
  verification?: {
    command: string;
    exitCode: number | null;
    output: string;
    durationMs: number;
    worktreePath?: string;
  };
  usage: { inputTokens: number; outputTokens: number };
  error?: string;
}

const FILE_BLOCK_FOUR = /````[^\n`]*?\bpath=["']?([^\s"'`]+)["']?[^\n]*\r?\n([\s\S]*?)````/g;
const FILE_BLOCK_THREE = /```[^\n`]*?\bpath=["']?([^\s"'`]+)["']?[^\n]*\r?\n([\s\S]*?)```/g;

function stripThinking(text: string): string {
  return text
    .replace(/<think>[\s\S]*?<\/think>\s*/gi, '')
    .replace(/^[\s\S]*?<\/think>\s*/i, '')
    .replace(/<think>[\s\S]*$/i, '');
}

function extractJsonObject(text: string): unknown {
  const clean = stripThinking(text);
  const fences = Array.from(clean.matchAll(/```(?:json)?\s*\r?\n([\s\S]*?)```/gi), (m) => m[1]);
  const candidates = [...fences, clean];
  for (const candidate of candidates) {
    let offset = 0;
    while (offset < candidate.length) {
      const start = candidate.indexOf('{', offset);
      if (start < 0) break;
      let depth = 0;
      let inString = false;
      let escaped = false;
      let matched = false;
      for (let i = start; i < candidate.length; i += 1) {
        const ch = candidate[i];
        if (inString) {
          if (escaped) escaped = false;
          else if (ch === '\\') escaped = true;
          else if (ch === '"') inString = false;
          continue;
        }
        if (ch === '"') inString = true;
        else if (ch === '{') depth += 1;
        else if (ch === '}') {
          depth -= 1;
          if (depth === 0) {
            matched = true;
            try {
              return JSON.parse(candidate.slice(start, i + 1));
            } catch {
              break;
            }
          }
        }
      }
      offset = start + 1;
      if (!matched && depth > 0) continue;
    }
  }
  throw new Error('The response did not contain valid JSON.');
}

function extractFileBlocks(text: string): Array<{ path: string; content: string }> {
  const clean = stripThinking(text);
  const out = new Map<string, string>();
  const consume = (raw: string, content: string) => {
    if (raw.startsWith('/') || raw.startsWith('\\') || /^[A-Za-z]:/.test(raw)) return;
    const normalized = raw.replace(/\\/g, '/').replace(/^(\.\/+)+/, '');
    const parts = normalized.split('/');
    if (!normalized || parts.includes('..') || parts.some((p) => p.toLowerCase() === '.git')) return;
    out.set(normalized, content);
  };
  let stripped = clean;
  for (const m of clean.matchAll(FILE_BLOCK_FOUR)) consume(m[1], m[2]);
  stripped = clean.replace(FILE_BLOCK_FOUR, '');
  for (const m of stripped.matchAll(FILE_BLOCK_THREE)) consume(m[1], m[2]);
  return Array.from(out, ([filePath, content]) => ({ path: filePath, content }));
}

function topoSortTasks<T extends { id: string; dependsOn: string[] }>(tasks: T[]): T[] {
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const state = new Map<string, 'visiting' | 'done'>();
  const out: T[] = [];
  const visit = (task: T) => {
    const current = state.get(task.id);
    if (current === 'done') return;
    if (current === 'visiting') throw new Error(`Plan has a dependency cycle involving "${task.id}".`);
    state.set(task.id, 'visiting');
    for (const dep of task.dependsOn) {
      const target = byId.get(dep);
      if (target) visit(target);
    }
    state.set(task.id, 'done');
    out.push(task);
  };
  for (const t of tasks) visit(t);
  return out;
}

function ancestorsMap(tasks: Array<{ id: string; dependsOn: string[] }>): Map<string, Set<string>> {
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const memo = new Map<string, Set<string>>();
  for (const task of tasks) {
    const seen = new Set<string>();
    const queue = [...task.dependsOn];
    for (let i = 0; i < queue.length; i += 1) {
      const dep = queue[i];
      if (seen.has(dep)) continue;
      seen.add(dep);
      for (const next of byId.get(dep)?.dependsOn ?? []) {
        if (!seen.has(next)) queue.push(next);
      }
    }
    memo.set(task.id, seen);
  }
  return memo;
}

function parsePlanTasks(text: string, fallbackPrompt: string): { summary: string; tasks: HeadlessPlanTask[] } {
  const raw = extractJsonObject(text) as { summary?: unknown; tasks?: unknown };
  if (!raw || !Array.isArray(raw.tasks) || raw.tasks.length === 0) {
    throw new Error('The plan has no tasks.');
  }
  const usedIds = new Set<string>();
  const rawTasks = raw.tasks.filter((t): t is Record<string, unknown> => Boolean(t && typeof t === 'object' && !Array.isArray(t)));
  if (rawTasks.length === 0) {
    throw new Error('The plan has no valid tasks.');
  }
  const tasks: HeadlessPlanTask[] = rawTasks.map((t, idx) => {
    let id = String(t.id ?? `t${idx + 1}`).trim() || `t${idx + 1}`;
    while (usedIds.has(id)) id = `${id}-${idx + 1}`;
    usedIds.add(id);
    return {
      id,
      title: String(t.title ?? `Task ${idx + 1}`).trim().slice(0, 160) || `Task ${idx + 1}`,
      description: String(t.description ?? fallbackPrompt),
      agentId: String(t.agentId ?? t.agent ?? t.assignee ?? 'agent-backend').trim() || 'agent-backend',
      dependsOn: Array.isArray(t.dependsOn) ? t.dependsOn.map(String) : [],
    };
  });
  const idSet = new Set(tasks.map((t) => t.id));
  for (const task of tasks) {
    task.dependsOn = task.dependsOn.filter((dep) => idSet.has(dep) && dep !== task.id);
  }
  const sorted = topoSortTasks(tasks);
  return {
    summary: String(raw.summary ?? 'Headless execution plan').trim() || 'Headless execution plan',
    tasks: sorted,
  };
}

async function defaultResolveModel(ref: string | undefined, workspaceRoot: string): Promise<ResolvedHeadlessModel> {
  const cfg = loadConfig();
  if (ref) {
    const idx = ref.indexOf(':');
    const providerId = ref.slice(0, idx) as ProviderId;
    const model = ref.slice(idx + 1);
    const desc = providerDescriptor(providerId);
    if (idx <= 0 || !desc || !model) {
      throw new Error(`Invalid model reference "${ref}". Expected <providerId>:<modelId>.`);
    }
    const conn = cfg.connections[providerId];
    if (!conn) {
      throw new Error(`${desc.name} is not connected. Connect it in Agent HQ Connections before running headless missions.`);
    }
    if (model.startsWith('cli:') !== (conn.method === 'cli')) {
      throw new Error(`Model ${model} does not match the current ${providerId} connection method (${conn.method}).`);
    }
    return { conn, model, ref };
  }
  for (const p of PROVIDERS) {
    const conn = cfg.connections[p.id];
    if (!conn) continue;
    try {
      const models = await discoverModels(conn, conn.method === 'cli' ? workspaceRoot : '');
      const selectable = models.find((m) => m.selectable !== false);
      if (selectable) {
        const model = selectable.ref.slice(selectable.ref.indexOf(':') + 1);
        return { conn, model, ref: selectable.ref };
      }
    } catch {
      /* try next connected provider */
    }
  }
  throw new Error('No connected model available. Pass --model <provider:model> or configure a connection in Agent HQ.');
}

async function buildWorkspaceContext(root: string, prompt: string, goalId?: string): Promise<string> {
  const tree = scanTree(root, 5);
  const files = tree.entries.filter((e) => e.type === 'file').slice(0, 120).map((e) => e.path);
  let lessonsText = '';
  try {
    const { embedder } = await currentEmbedder();
    const mem = await memoryContext(root, { agentId: 'team', query: prompt, budgetChars: 3000 }, embedder);
    if (mem.lessons.length) {
      lessonsText = `\n\nProject memory:\n${mem.lessons.map((l) => `- [${l.kind}] ${l.text}`).join('\n')}`;
    }
  } catch {
    /* optional memory context */
  }
  let progressText = '';
  try {
    const progress = progressContext(root, { goalId, budgetChars: 2500 });
    if (progress.text) {
      progressText = `\n\nPersistent Progress Tracker:\n${progress.text}`;
    }
  } catch {
    /* optional progress context */
  }
  const treeText = files.length ? files.join('\n') : '(empty workspace)';
  return `Workspace root: ${root}\nFiles (${files.length}${tree.truncated ? ', truncated' : ''}):\n${treeText}${lessonsText}${progressText}`;
}

class HeadlessCancelledError extends Error {
  constructor() {
    super('Run cancelled.');
  }
}

type EmitFn = (type: HeadlessRunEventType, data?: Record<string, unknown>) => void;

/**
 * Executes a prompt or orchestrated multi-task build headlessly from CLI or MCP
 * without requiring the Chromium/Electron UI runtime.
 */
export async function runHeadlessMission(opts: HeadlessRunOptions): Promise<HeadlessRunResult> {
  const controller = new AbortController();
  const onAbort = () => controller.abort();
  if (opts.signal) {
    if (opts.signal.aborted) controller.abort();
    else opts.signal.addEventListener('abort', onAbort, { once: true });
  }
  const emit: EmitFn = (type, data = {}) => {
    if (!opts.onEvent) return;
    try {
      opts.onEvent({ type, ts: Date.now(), data });
    } catch {
      /* event listeners must never break a run */
    }
  };
  try {
    let result = await executeHeadlessMission(opts, controller, emit);
    if (controller.signal.aborted && !result.ok) {
      result = { ...result, cancelled: true, error: 'Run cancelled.' };
    }
    if (result.cancelled) {
      emit('cancelled', { error: result.error ?? 'Run cancelled.' });
    } else if (result.ok) {
      emit('completed', {
        ok: true,
        mode: result.mode,
        model: result.model,
        usage: result.usage,
        tasks: result.tasks?.length ?? 0,
        proposedFiles: result.proposedFiles?.length ?? 0,
        appliedFiles: result.appliedFiles ?? [],
      });
    } else {
      emit('failed', { error: result.error ?? 'Run failed.', usage: result.usage });
    }
    return result;
  } finally {
    opts.signal?.removeEventListener('abort', onAbort);
  }
}

async function executeHeadlessMission(opts: HeadlessRunOptions, controller: AbortController, emit: EmitFn): Promise<HeadlessRunResult> {
  const throwIfCancelled = () => {
    if (controller.signal.aborted) throw new HeadlessCancelledError();
  };
  const mode: HeadlessRunMode = opts.mode ?? 'ask';
  let prompt = String(opts.prompt ?? '').trim();
  const root = opts.workspace ? path.resolve(opts.workspace) : getWorkspaceRoot();
  const usageTotals = { inputTokens: 0, outputTokens: 0 };

  let activeGoal = null as ReturnType<typeof progressContext>['goal'];
  try {
    activeGoal = progressContext(root, { goalId: opts.goalId, budgetChars: 2500 }).goal;
  } catch {
    activeGoal = null;
  }

  if (!prompt && opts.continueGoal) {
    if (!activeGoal) {
      return { ok: false, mode, model: opts.model ?? '', workspace: root, usage: usageTotals, error: 'No active progress goal found to continue.' };
    }
    const latest = activeGoal.checkpoints[activeGoal.checkpoints.length - 1];
    const open = activeGoal.items.filter((i) => i.status !== 'verified').slice(0, 6).map((i) => i.title);
    prompt = [
      `Continue goal "${activeGoal.title}".`,
      open.length ? `Remaining checklist items: ${open.join('; ')}.` : '',
      latest?.nextHandoff ? `Next handoff from previous session: ${latest.nextHandoff}` : '',
    ]
      .filter(Boolean)
      .join(' ');
  }

  if (!prompt) {
    return { ok: false, mode, model: opts.model ?? '', workspace: root, usage: usageTotals, error: 'A non-empty prompt is required.' };
  }

  if (controller.signal.aborted) {
    return { ok: false, cancelled: true, mode, model: opts.model ?? '', workspace: root, usage: usageTotals, error: 'Run cancelled.' };
  }

  const runChat = opts.chatFn ?? chat;
  const noopDelta = () => undefined;
  let resolved: ResolvedHeadlessModel;
  try {
    resolved = opts.resolveModelFn ? await opts.resolveModelFn(opts.model) : await defaultResolveModel(opts.model, root);
  } catch (err) {
    return { ok: false, mode, model: opts.model ?? '', workspace: root, usage: usageTotals, error: (err as Error).message };
  }
  if (controller.signal.aborted) {
    return { ok: false, cancelled: true, mode, model: resolved.ref, workspace: root, usage: usageTotals, error: 'Run cancelled.' };
  }

  const runId = opts.runId ?? `headless-${randomUUID().slice(0, 8)}`;
  emit('started', { runId, mode, model: resolved.ref, workspace: root });

  const recordUsage = (res: ChatResult) => {
    usageTotals.inputTokens += res.usage?.inputTokens ?? 0;
    usageTotals.outputTokens += res.usage?.outputTokens ?? 0;
  };

  try {
    throwIfCancelled();
    const context = await buildWorkspaceContext(root, prompt, opts.goalId);
    throwIfCancelled();

    if (mode === 'ask') {
      opts.onProgress?.(`Running ask prompt with ${resolved.ref}...`);
      const res = await runChat({
        connection: resolved.conn,
        model: resolved.model,
        cwd: root,
        system: `You are Agent HQ operating in headless ASK mode.\n\n${context}`,
        messages: [{ role: 'user', content: prompt }],
        signal: controller.signal,
        onDelta: noopDelta,
      });
      recordUsage(res);
      throwIfCancelled();
      return {
        ok: true,
        mode,
        model: resolved.ref,
        workspace: root,
        answer: stripThinking(res.text).trim(),
        usage: usageTotals,
      };
    }

    opts.onProgress?.(`Planning mission with ${resolved.ref}...`);
    const planPrompt = [
      'Produce a concrete execution plan as strict JSON only:',
      '{"summary":"one line summary","tasks":[{"id":"t1","title":"...","description":"...","agentId":"agent-backend","dependsOn":[]}]}',
      `Workspace context:\n${context}`,
    ].join('\n\n');

    const planRes = await runChat({
      connection: resolved.conn,
      model: resolved.model,
      cwd: root,
      system: planPrompt,
      messages: [{ role: 'user', content: prompt }],
      signal: controller.signal,
      onDelta: noopDelta,
    });
    recordUsage(planRes);
    throwIfCancelled();

    let plan: { summary: string; tasks: HeadlessPlanTask[] };
    if (mode === 'plan') {
      plan = parsePlanTasks(planRes.text, prompt);
      emit('planned', { summary: plan.summary, tasks: plan.tasks.map((t) => ({ id: t.id, title: t.title, agentId: t.agentId, dependsOn: t.dependsOn })) });
      return {
        ok: true,
        mode,
        model: resolved.ref,
        workspace: root,
        plan,
        usage: usageTotals,
      };
    }

    try {
      plan = parsePlanTasks(planRes.text, prompt);
    } catch {
      plan = {
        summary: prompt.slice(0, 120),
        tasks: [{ id: 't1', title: 'Execute request', description: prompt, agentId: 'agent-backend', dependsOn: [] }],
      };
    }
    throwIfCancelled();
    emit('planned', { summary: plan.summary, tasks: plan.tasks.map((t) => ({ id: t.id, title: t.title, agentId: t.agentId, dependsOn: t.dependsOn })) });

    interface LiveTask extends SchedulableTask {
      description: string;
      dependsOn: string[];
      output?: string;
      error?: string;
      filesProposed: string[];
    }

    const workTasks: LiveTask[] = plan.tasks.map((t) => ({
      id: t.id,
      title: t.title,
      status: 'pending',
      assignedAgentId: t.agentId,
      dependsOn: t.dependsOn,
      description: t.description,
      filesProposed: [],
    }));

    const proposedRaw: Array<{ path: string; content: string; taskId: string }> = [];
    const byId = new Map(workTasks.map((t) => [t.id, t]));
    const running = new Map<string, Promise<void>>();
    const maxParallel = parallelLimit(undefined);

    for (;;) {
      if (controller.signal.aborted) {
        for (const t of workTasks) {
          if (t.status === 'pending') {
            t.status = 'failed';
            t.error = 'Run cancelled.';
          }
        }
      }
      const { start, blocked } = planNextWave(workTasks, new Set(running.keys()), maxParallel);
      for (const b of blocked) {
        b.task.status = 'failed';
        b.task.error = `Blocked by failed dependency ${b.dependency.id}`;
        emit('task_failed', { taskId: b.task.id, title: b.task.title, error: b.task.error });
      }
      for (const task of start) {
        task.status = 'in_progress';
        opts.onProgress?.(`Executing task ${task.id}: ${task.title}`);
        emit('task_started', { taskId: task.id, title: task.title, agentId: task.assignedAgentId ?? null });
        const depOutputs = task.dependsOn
          .map((depId) => byId.get(depId))
          .filter((d): d is LiveTask => Boolean(d && d.output))
          .map((d) => `Output from ${d.id} (${d.title}):\n${d.output}`)
          .join('\n\n');

        const promise = (async () => {
          try {
            const taskSystem = [
              'You are executing one task in a headless Agent HQ build mission.',
              'For every file to create or update, output a fenced code block with `path=relative/file.ext` in its info string.',
              context,
            ].join('\n\n');
            const taskMessage = [
              `Mission prompt: ${prompt}`,
              `Your task (${task.id}): ${task.title}`,
              `Details: ${task.description}`,
              ...(depOutputs ? [depOutputs] : []),
            ].join('\n\n');
            const taskRes = await runChat({
              connection: resolved.conn,
              model: resolved.model,
              cwd: root,
              system: taskSystem,
              messages: [{ role: 'user', content: taskMessage }],
              signal: controller.signal,
              onDelta: noopDelta,
            });
            recordUsage(taskRes);
            throwIfCancelled();
            const cleanText = stripThinking(taskRes.text).trim();
            task.output = cleanText;
            const blocks = extractFileBlocks(taskRes.text);
            task.filesProposed = blocks.map((b) => b.path);
            for (const b of blocks) proposedRaw.push({ path: b.path, content: b.content, taskId: task.id });
            task.status = 'completed';
            emit('task_completed', { taskId: task.id, title: task.title, filesProposed: task.filesProposed });
          } catch (err) {
            task.status = 'failed';
            task.error = (err as Error).message;
            emit('task_failed', { taskId: task.id, title: task.title, error: task.error });
          }
        })();
        running.set(task.id, promise);
      }

      if (running.size === 0) break;
      const doneKey = await Promise.race(
        [...running.entries()].map(([id, p]) => p.then(() => id)),
      );
      running.delete(doneKey);
    }
    throwIfCancelled();

    const ancestors = ancestorsMap(plan.tasks);
    const related = (a: string, b: string) => a === b || Boolean(ancestors.get(a)?.has(b)) || Boolean(ancestors.get(b)?.has(a));
    const proposedByPath = new Map<string, Array<{ path: string; content: string; taskId: string }>>();
    for (const item of proposedRaw) {
      proposedByPath.set(item.path, [...(proposedByPath.get(item.path) ?? []), item]);
    }

    const proposedFiles = proposedRaw.map((item) => {
      const others = (proposedByPath.get(item.path) ?? []).filter((other) => !related(other.taskId, item.taskId));
      return { ...item, ...(others.length > 0 ? { conflict: true } : {}) };
    });

    const latestClean = new Map<string, { path: string; content: string; taskId: string }>();
    for (const file of proposedFiles) {
      if (file.conflict) continue;
      const prev = latestClean.get(file.path);
      if (!prev || ancestors.get(file.taskId)?.has(prev.taskId)) {
        latestClean.set(file.path, { path: file.path, content: file.content, taskId: file.taskId });
      }
    }
    const cleanFiles = [...latestClean.values()];

    let stagedWorktreePath: string | undefined;
    let verification: HeadlessRunResult['verification'];

    if (opts.worktree || opts.verify) {
      opts.onProgress?.('Staging worker worktree...');
      const staged = await stageTaskWorkspace(
        root,
        runId,
        'headless',
        1,
        cleanFiles.map(({ path: filePath, content }) => ({ path: filePath, content })),
      );
      emit('staged', { kind: staged.kind, worktreePath: staged.path ?? null, files: cleanFiles.map((f) => f.path), ...(staged.reason ? { reason: staged.reason } : {}) });
      throwIfCancelled();
      if (staged.kind === 'worktree' && staged.path) {
        stagedWorktreePath = staged.path;
        if (opts.verify) {
          opts.onProgress?.(`Verifying inside worktree: ${opts.verify}`);
          const res = await verifyTaskWorkspace(root, staged.path, opts.verify);
          const output = `${res.stdout}${res.stderr ? `\n${res.stderr}` : ''}`.trim();
          verification = {
            command: res.command,
            exitCode: res.exitCode,
            output,
            durationMs: res.durationMs,
            worktreePath: staged.path,
          };
          emit('verified', { command: verification.command, exitCode: verification.exitCode, durationMs: verification.durationMs });
        }
      } else if (opts.verify) {
        verification = {
          command: opts.verify,
          exitCode: null,
          output: staged.reason ?? 'Could not stage an isolated worktree for verification.',
          durationMs: 0,
        };
        emit('verified', { command: verification.command, exitCode: null, durationMs: 0 });
      }
    }
    throwIfCancelled();

    const appliedFiles: string[] = [];
    const failedTasks = workTasks.filter((t) => t.status === 'failed');
    const canApply = Boolean(opts.apply) && failedTasks.length === 0 && (!opts.verify || verification?.exitCode === 0);
    if (canApply) {
      for (const file of cleanFiles) {
        writeFile(root, file.path, file.content, { overwrite: true });
        appliedFiles.push(file.path);
      }
      if (appliedFiles.length) emit('applied', { files: appliedFiles });
    }

    const ok = failedTasks.length === 0 && (!opts.verify || verification?.exitCode === 0);
    try {
      saveJournal(root, {
        id: runId,
        source: 'live',
        title: plan.summary,
        prompt,
        status: ok ? 'completed' : 'failed',
        startedAt: Date.now(),
        completedAt: Date.now(),
        tasks: workTasks.map((t) => ({
          id: t.id,
          title: t.title,
          status: t.status,
          output: t.output,
          error: t.error,
        })),
        verification,
      });
    } catch {
      /* journal save is best-effort for headless CLI runs */
    }

    if (activeGoal) {
      try {
        const doneTitles = workTasks.filter((t) => t.status === 'completed').map((t) => t.title.toLowerCase());
        const matchedIds = activeGoal.items
          .filter((item) => item.status !== 'verified' && doneTitles.some((dt) => dt.includes(item.title.toLowerCase()) || item.title.toLowerCase().includes(dt)))
          .map((item) => item.id);
        const touchedFiles = [...new Set(proposedFiles.map((f) => f.path))];
        addCheckpoint(root, {
          goalId: activeGoal.id,
          summary: `${ok ? 'Completed' : 'Attempted'} headless build "${plan.summary}" (${workTasks.filter((t) => t.status === 'completed').length}/${workTasks.length} tasks)`,
          completedItemIds: matchedIds,
          verifiedItemIds: verification?.exitCode === 0 ? matchedIds : [],
          touchedFiles,
          verification: verification ? { command: verification.command, exitCode: verification.exitCode } : undefined,
          blockers: failedTasks.map((t) => `${t.title}: ${t.error || 'failed'}`),
          nextHandoff: ok ? 'Review applied/staged files and continue next pending items.' : 'Inspect failing task or verification error and retry.',
          runId,
          source: opts.source === 'server' ? 'auto' : (opts.source ?? 'cli'),
        });
      } catch {
        /* progress checkpoint is best-effort */
      }
    }

    return {
      ok,
      mode,
      model: resolved.ref,
      workspace: root,
      plan,
      tasks: workTasks.map((t) => ({
        id: t.id,
        title: t.title,
        status: t.status === 'completed' ? 'completed' : 'failed',
        ...(t.output !== undefined ? { output: t.output } : {}),
        ...(t.error !== undefined ? { error: t.error } : {}),
        filesProposed: t.filesProposed,
      })),
      proposedFiles,
      ...(appliedFiles.length ? { appliedFiles } : {}),
      ...(stagedWorktreePath ? { stagedWorktreePath } : {}),
      ...(verification ? { verification } : {}),
      usage: usageTotals,
      ...(!ok && failedTasks.length ? { error: `${failedTasks.length} task(s) failed.` } : {}),
      ...(!ok && !failedTasks.length && opts.verify && verification?.exitCode !== 0
        ? { error: `Verification "${opts.verify}" failed (exit ${verification?.exitCode ?? 'null'}).` }
        : {}),
    };
  } catch (err) {
    const cancelled = err instanceof HeadlessCancelledError || controller.signal.aborted;
    return {
      ok: false,
      ...(cancelled ? { cancelled: true } : {}),
      mode,
      model: resolved.ref,
      workspace: root,
      usage: usageTotals,
      error: cancelled ? 'Run cancelled.' : (err as Error).message,
    };
  }
}

export function formatHeadlessRunText(result: HeadlessRunResult): string {
  const lines: string[] = [];
  if (result.answer) lines.push(result.answer);
  if (result.plan) {
    lines.push(`Plan: ${result.plan.summary}`);
    for (const t of result.plan.tasks) {
      const deps = t.dependsOn.length ? ` (after ${t.dependsOn.join(', ')})` : '';
      lines.push(`  - [${t.id}] ${t.title} (@${t.agentId})${deps}`);
    }
  }
  if (result.tasks?.length) {
    lines.push('Tasks:');
    for (const t of result.tasks) {
      lines.push(`  - [${t.status}] ${t.id}: ${t.title}${t.filesProposed.length ? ` -> ${t.filesProposed.join(', ')}` : ''}${t.error ? ` (${t.error})` : ''}`);
    }
  }
  if (result.stagedWorktreePath) lines.push(`Worktree: ${result.stagedWorktreePath}`);
  if (result.verification) {
    lines.push(`Verification (${result.verification.command}): exit ${result.verification.exitCode ?? 'null'}`);
    if (result.verification.output) lines.push(result.verification.output);
  }
  if (result.appliedFiles?.length) lines.push(`Applied files: ${result.appliedFiles.join(', ')}`);
  if (result.error) lines.push(`Error: ${result.error}`);
  return `${lines.join('\n')}\n`;
}
