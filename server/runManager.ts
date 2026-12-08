import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import type { ChatRequest, ChatResult } from './providers';
import { runHeadlessMission, type HeadlessRunEvent, type HeadlessRunMode, type HeadlessRunOptions, type HeadlessRunResult, type ResolvedHeadlessModel } from './headlessRun';
import { parseAllowedCommand } from './security';
import { writeFile } from './workspace';

/**
 * Server-owned background runs.
 *
 * A background run wraps `runHeadlessMission` so a mission keeps executing after the
 * HTTP request (or MCP call) that started it has returned. Each run keeps a bounded
 * ring of structured events (replayed to SSE subscribers) and is persisted atomically
 * under `<workspace>/.agent-hq/runs/<runId>.json` so it survives a server restart.
 * Runs that were still `queued`/`running` when their owning process died are
 * reconciled to `interrupted` (resumable) the next time the registry is loaded.
 */

export const MAX_RUNS = 50;
export const MAX_EVENTS = 500;
export const MAX_ACTIVE_RUNS = 8;
export const RUN_ID_PATTERN = /^[a-zA-Z0-9_-]{4,64}$/;
export const RUNS_DIR = path.join('.agent-hq', 'runs');
export const INTERRUPTED_MESSAGE = 'Server restarted while run was in progress; partial outputs preserved.';

export const DEFAULT_RUN_TIMEOUT_MS = 300_000;
export const MIN_RUN_TIMEOUT_MS = 1_000;
export const MAX_RUN_TIMEOUT_MS = 600_000;
const MAX_PROMPT_CHARS = 64 * 1024;
const MAX_PERSIST_BYTES = 8 * 1024 * 1024;
const MAX_EVENT_STRING = 4000;
const CANCEL_SETTLE_MS = 5000;
const KEEPALIVE_MS = 20000;
const STALE_TMP_MS = 60 * 1000;

export type ServerRunStatus = 'queued' | 'running' | 'completed' | 'failed' | 'cancelled' | 'interrupted';
const VALID_STATUSES: ReadonlySet<string> = new Set(['queued', 'running', 'completed', 'failed', 'cancelled', 'interrupted']);
const ACTIVE_STATUSES: ReadonlySet<ServerRunStatus> = new Set(['queued', 'running']);
const TERMINAL_EVENT_TYPES = new Set(['completed', 'failed', 'cancelled', 'interrupted']);
const HEADLESS_TERMINAL_EVENTS = new Set(['completed', 'failed', 'cancelled']);

export interface ServerRunEvent {
  seq: number;
  type: string;
  ts: number;
  data: Record<string, unknown>;
}

export interface ServerRun {
  id: string;
  workspace: string;
  status: ServerRunStatus;
  resumable: boolean;
  source: 'api' | 'mcp';
  prompt: string;
  mode: HeadlessRunMode;
  model?: string;
  verify?: string;
  worktree: boolean;
  autoApply: boolean;
  goalId?: string;
  continueGoal?: boolean;
  timeoutMs: number;
  ownerPid: number;
  createdAt: number;
  updatedAt: number;
  startedAt?: number;
  completedAt?: number;
  cancelRequested?: boolean;
  error?: string;
  result?: HeadlessRunResult;
  appliedFiles?: string[];
  appliedAt?: number;
  eventCount: number;
  droppedEvents: number;
  events: ServerRunEvent[];
}

export type ServerRunSummary = Omit<ServerRun, 'events' | 'result'> & {
  resultOk?: boolean;
  proposedFiles: number;
  conflictedFiles: number;
};

export interface StartServerRunOptions {
  prompt?: unknown;
  mode?: unknown;
  model?: unknown;
  verify?: unknown;
  worktree?: unknown;
  apply?: unknown;
  goalId?: unknown;
  continueGoal?: unknown;
  timeoutMs?: unknown;
  source?: 'api' | 'mcp';
  /** Test/embedding hooks forwarded to `runHeadlessMission`. */
  chatFn?: (req: ChatRequest) => Promise<ChatResult>;
  resolveModelFn?: (ref?: string) => Promise<ResolvedHeadlessModel>;
  /** Replace the mission runner entirely (tests). Must honour `signal`. */
  runner?: (opts: HeadlessRunOptions) => Promise<HeadlessRunResult>;
}

export class RunManagerError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

type Listener = (event: ServerRunEvent, terminal: boolean) => void;

interface RunEntry {
  run: ServerRun;
  controller?: AbortController;
  listeners: Set<Listener>;
  done?: Promise<void>;
  detached: boolean;
  applying: boolean;
}

interface WorkspaceRegistry {
  root: string;
  runs: Map<string, RunEntry>;
}

const registries = new Map<string, WorkspaceRegistry>();

// ------------------------------------------------------------------ helpers

export function isValidRunId(id: unknown): id is string {
  return typeof id === 'string' && RUN_ID_PATTERN.test(id);
}

function assertRunId(id: unknown): string {
  if (!isValidRunId(id)) throw new RunManagerError(400, 'Invalid run id.');
  return id;
}

function capString(value: string, max = MAX_EVENT_STRING): string {
  return value.length > max ? `${value.slice(0, max)}…` : value;
}

function sanitizeEventType(type: string): string {
  const cleaned = String(type || 'event').replace(/[^a-zA-Z0-9_.-]/g, '_');
  return cleaned || 'event';
}

function sanitizeData(data: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(data ?? {})) {
    out[key] = typeof value === 'string' ? capString(value) : value;
  }
  return out;
}

/** Returns `<root>/.agent-hq/runs` if it exists as a real directory confined to the workspace (no symlink hops). */
function existingRunsDir(root: string): string | null {
  let realRoot: string;
  try {
    realRoot = fs.realpathSync(root);
  } catch {
    return null;
  }
  let cur = realRoot;
  for (const segment of RUNS_DIR.split(path.sep)) {
    cur = path.join(cur, segment);
    try {
      const st = fs.lstatSync(cur);
      if (st.isSymbolicLink() || !st.isDirectory()) return null;
    } catch {
      return null;
    }
  }
  return cur;
}

/** Ensures `<root>/.agent-hq/runs` exists as a real directory confined to the workspace (no symlink hops). */
function ensureRunsDir(root: string): string {
  const realRoot = fs.realpathSync(root);
  let cur = realRoot;
  for (const segment of RUNS_DIR.split(path.sep)) {
    cur = path.join(cur, segment);
    let st: fs.Stats | null = null;
    try {
      st = fs.lstatSync(cur);
    } catch {
      st = null;
    }
    if (st?.isSymbolicLink()) throw new RunManagerError(403, `${path.relative(realRoot, cur)} is a symbolic link; refusing to persist runs.`);
    if (st && !st.isDirectory()) throw new RunManagerError(409, `${path.relative(realRoot, cur)} is not a directory.`);
    if (!st) fs.mkdirSync(cur, { mode: 0o700 });
  }
  return cur;
}

function runFile(dir: string, id: string): string {
  return path.join(dir, `${assertRunId(id)}.json`);
}

function diskShape(run: ServerRun): string {
  let body = JSON.stringify(run);
  if (Buffer.byteLength(body) <= MAX_PERSIST_BYTES || !run.result) return body;
  // Too large: drop verbose task output first, then proposed file bodies.
  const slim: ServerRun = {
    ...run,
    result: { ...run.result, tasks: run.result.tasks?.map((t) => ({ ...t, output: t.output ? capString(t.output, 2000) : t.output })) },
  };
  body = JSON.stringify(slim);
  if (Buffer.byteLength(body) <= MAX_PERSIST_BYTES) return body;
  slim.result = { ...slim.result!, proposedFiles: slim.result!.proposedFiles?.map((f) => ({ ...f, content: '' })) };
  slim.error = slim.error ?? 'Run result was too large to persist in full; proposed file contents were dropped from disk.';
  return JSON.stringify(slim);
}

function persist(entry: RunEntry): void {
  if (entry.detached) return;
  const { run } = entry;
  run.updatedAt = Date.now();
  try {
    const dir = ensureRunsDir(run.workspace);
    const file = runFile(dir, run.id);
    const tmp = `${file}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`;
    try {
      fs.writeFileSync(tmp, diskShape(run), { mode: 0o600 });
      fs.renameSync(tmp, file);
    } catch (err) {
      fs.rmSync(tmp, { force: true });
      throw err;
    }
  } catch {
    /* persistence is best-effort; the in-memory registry stays authoritative */
  }
}

function removeRunFile(root: string, id: string): void {
  try {
    const dir = existingRunsDir(root);
    if (!dir) return;
    fs.rmSync(runFile(dir, id), { force: true });
  } catch {
    /* ignore */
  }
}

function normalizeLoadedRun(value: unknown, id: string, root: string): ServerRun | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const v = value as Partial<ServerRun>;
  if (v.id !== id || typeof v.status !== 'string' || !VALID_STATUSES.has(v.status) || typeof v.prompt !== 'string') {
    return null;
  }
  const now = Date.now();
  const mode: HeadlessRunMode = v.mode === 'ask' || v.mode === 'plan' || v.mode === 'build' ? v.mode : 'build';
  const rawEvents = Array.isArray(v.events)
    ? v.events
        .filter((e): e is ServerRunEvent => Boolean(e && typeof e === 'object' && typeof (e as ServerRunEvent).type === 'string'))
        .slice(-MAX_EVENTS)
    : [];
  const createdAt = typeof v.createdAt === 'number' && Number.isFinite(v.createdAt) ? v.createdAt : now;
  const updatedAt = typeof v.updatedAt === 'number' && Number.isFinite(v.updatedAt) ? v.updatedAt : createdAt;
  const timeoutRaw = typeof v.timeoutMs === 'number' && Number.isFinite(v.timeoutMs) ? v.timeoutMs : DEFAULT_RUN_TIMEOUT_MS;
  return {
    ...v,
    id,
    workspace: root,
    status: v.status as ServerRunStatus,
    resumable: v.resumable === true,
    source: v.source === 'mcp' ? 'mcp' : 'api',
    prompt: v.prompt,
    mode,
    worktree: v.worktree === true,
    autoApply: v.autoApply === true,
    timeoutMs: Math.min(MAX_RUN_TIMEOUT_MS, Math.max(MIN_RUN_TIMEOUT_MS, Math.round(timeoutRaw))),
    ownerPid: typeof v.ownerPid === 'number' && Number.isFinite(v.ownerPid) ? v.ownerPid : 0,
    createdAt,
    updatedAt,
    eventCount: typeof v.eventCount === 'number' && Number.isFinite(v.eventCount) ? Math.max(v.eventCount, rawEvents.length) : rawEvents.length,
    droppedEvents: typeof v.droppedEvents === 'number' && Number.isFinite(v.droppedEvents) ? Math.max(0, v.droppedEvents) : 0,
    events: rawEvents,
  };
}

function pushEvent(
  entry: RunEntry,
  type: string,
  data: Record<string, unknown> = {},
  ts = Date.now(),
  persistBeforeNotify = false,
): ServerRunEvent {
  const { run } = entry;
  const safeType = sanitizeEventType(type);
  run.eventCount += 1;
  const event: ServerRunEvent = { seq: run.eventCount, type: safeType, ts, data: sanitizeData(data) };
  run.events.push(event);
  while (run.events.length > MAX_EVENTS) {
    run.events.shift();
    run.droppedEvents += 1;
  }
  if (persistBeforeNotify) persist(entry);
  const terminal = TERMINAL_EVENT_TYPES.has(safeType) && !ACTIVE_STATUSES.has(run.status);
  for (const listener of Array.from(entry.listeners)) {
    try {
      listener(event, terminal);
    } catch {
      entry.listeners.delete(listener);
    }
  }
  return event;
}

function reconcileInterrupted(entry: RunEntry): boolean {
  const { run } = entry;
  if (entry.controller || !ACTIVE_STATUSES.has(run.status)) return false;
  const previousStatus = run.status;
  run.status = 'interrupted';
  run.resumable = true;
  run.completedAt = Date.now();
  run.error = INTERRUPTED_MESSAGE;
  pushEvent(entry, 'interrupted', { message: INTERRUPTED_MESSAGE, previousStatus });
  persist(entry);
  return true;
}

function loadFromDisk(root: string, into: Map<string, RunEntry>): void {
  const dir = existingRunsDir(root);
  if (!dir) return;
  let names: string[] = [];
  try {
    names = fs.readdirSync(dir);
  } catch {
    return;
  }
  const now = Date.now();
  for (const name of names) {
    const full = path.join(dir, name);
    if (name.endsWith('.tmp')) {
      try {
        const st = fs.lstatSync(full);
        if (!st.isSymbolicLink() && st.isFile() && now - st.mtimeMs > STALE_TMP_MS) fs.rmSync(full, { force: true });
      } catch {
        /* ignore */
      }
      continue;
    }
    if (!name.endsWith('.json')) continue;
    const id = name.slice(0, -'.json'.length);
    if (!isValidRunId(id) || into.has(id)) continue;
    try {
      const st = fs.lstatSync(full);
      if (st.isSymbolicLink() || !st.isFile() || st.size > MAX_PERSIST_BYTES * 2) continue;
      const parsed = JSON.parse(fs.readFileSync(full, 'utf8')) as unknown;
      const run = normalizeLoadedRun(parsed, id, root);
      if (!run) continue;
      const entry: RunEntry = { run, listeners: new Set(), detached: false, applying: false };
      into.set(id, entry);
      reconcileInterrupted(entry);
    } catch {
      /* skip unreadable or corrupt run files */
    }
  }
}

function registryFor(workspaceRoot: string): WorkspaceRegistry {
  const root = path.resolve(workspaceRoot);
  let reg = registries.get(root);
  if (!reg) {
    reg = { root, runs: new Map() };
    loadFromDisk(root, reg.runs);
    registries.set(root, reg);
    prune(reg, 0);
  }
  return reg;
}

function sortedEntries(reg: WorkspaceRegistry): RunEntry[] {
  return Array.from(reg.runs.values()).sort((a, b) => b.run.createdAt - a.run.createdAt);
}

/** Drops the oldest finished runs so that `reserve` new runs fit under MAX_RUNS. */
function prune(reg: WorkspaceRegistry, reserve: number): void {
  if (reg.runs.size + reserve <= MAX_RUNS) return;
  const finished = sortedEntries(reg)
    .filter((e) => !ACTIVE_STATUSES.has(e.run.status) && !e.controller)
    .reverse();
  for (const entry of finished) {
    if (reg.runs.size + reserve <= MAX_RUNS) break;
    reg.runs.delete(entry.run.id);
    removeRunFile(reg.root, entry.run.id);
  }
}

function mustGet(workspaceRoot: string, id: unknown): { reg: WorkspaceRegistry; entry: RunEntry } {
  const runId = assertRunId(id);
  const reg = registryFor(workspaceRoot);
  const entry = reg.runs.get(runId);
  if (!entry) throw new RunManagerError(404, `Run ${runId} was not found.`);
  return { reg, entry };
}

function cloneRun(run: ServerRun): ServerRun {
  return JSON.parse(JSON.stringify(run)) as ServerRun;
}

export function summarizeServerRun(run: ServerRun): ServerRunSummary {
  const { events: _events, result, ...rest } = run;
  void _events;
  return {
    ...JSON.parse(JSON.stringify(rest)),
    ...(result ? { resultOk: result.ok } : {}),
    proposedFiles: result?.proposedFiles?.length ?? 0,
    conflictedFiles: result?.proposedFiles?.filter((f) => f.conflict).length ?? 0,
  };
}

// ------------------------------------------------------------------ public API

/** Lists background runs for a workspace, newest first (summaries without events or full results). */
export function listServerRuns(workspaceRoot: string): ServerRunSummary[] {
  const reg = registryFor(workspaceRoot);
  return sortedEntries(reg).map((entry) => summarizeServerRun(entry.run));
}

/** Returns the full run record, including buffered events and the mission result. */
export function getServerRun(workspaceRoot: string, id: unknown): ServerRun {
  return cloneRun(mustGet(workspaceRoot, id).entry.run);
}

function parseOptions(opts: StartServerRunOptions) {
  const continueGoal = opts.continueGoal === true;
  const prompt = typeof opts.prompt === 'string' ? opts.prompt.trim() : '';
  if (opts.prompt !== undefined && typeof opts.prompt !== 'string') throw new RunManagerError(400, 'prompt must be a string.');
  if (!prompt && !continueGoal) throw new RunManagerError(400, 'A non-empty prompt is required (or pass continueGoal: true).');
  if (prompt.length > MAX_PROMPT_CHARS) throw new RunManagerError(413, `Prompt exceeds ${MAX_PROMPT_CHARS} characters.`);
  const mode = opts.mode === undefined ? 'build' : opts.mode;
  if (mode !== 'ask' && mode !== 'plan' && mode !== 'build') throw new RunManagerError(400, 'mode must be one of ask, plan, or build.');
  let model: string | undefined;
  if (opts.model !== undefined && opts.model !== null && opts.model !== '') {
    if (typeof opts.model !== 'string' || !/^[^:\s]+:\S+$/.test(opts.model.trim())) {
      throw new RunManagerError(400, 'model must be a <providerId>:<modelId> reference.');
    }
    model = opts.model.trim();
  }
  let verify: string | undefined;
  if (opts.verify !== undefined && opts.verify !== null && opts.verify !== '') {
    if (typeof opts.verify !== 'string') throw new RunManagerError(400, 'verify must be a string.');
    const trimmedVerify = opts.verify.trim();
    if (trimmedVerify) {
      const parsed = parseAllowedCommand(trimmedVerify);
      if (!parsed.ok) throw new RunManagerError(400, parsed.error || 'Verification command is not allowed.');
      verify = trimmedVerify;
    }
  }
  let goalId: string | undefined;
  if (opts.goalId !== undefined && opts.goalId !== null && opts.goalId !== '') {
    if (typeof opts.goalId !== 'string') throw new RunManagerError(400, 'goalId must be a string.');
    goalId = opts.goalId.trim() || undefined;
  }
  let timeoutMs = DEFAULT_RUN_TIMEOUT_MS;
  if (opts.timeoutMs !== undefined && opts.timeoutMs !== null && opts.timeoutMs !== '') {
    const n = Number(opts.timeoutMs);
    if (typeof opts.timeoutMs === 'boolean' || !Number.isFinite(n)) throw new RunManagerError(400, 'timeoutMs must be a number.');
    timeoutMs = Math.min(MAX_RUN_TIMEOUT_MS, Math.max(MIN_RUN_TIMEOUT_MS, Math.round(n)));
  }
  return {
    prompt,
    continueGoal,
    mode: mode as HeadlessRunMode,
    model,
    verify,
    worktree: opts.worktree === true,
    autoApply: opts.apply === true,
    goalId,
    timeoutMs,
  };
}

/**
 * Starts a background mission owned by this server process. Returns immediately with the
 * queued run; progress is observable through `getServerRun` / `streamServerRun`.
 */
export function startServerRun(workspaceRoot: string, opts: StartServerRunOptions = {}): ServerRun {
  const parsed = parseOptions(opts);
  const reg = registryFor(workspaceRoot);
  try {
    if (!fs.statSync(reg.root).isDirectory()) throw new Error();
  } catch {
    throw new RunManagerError(400, 'The workspace folder does not exist.');
  }
  const active = Array.from(reg.runs.values()).filter((e) => ACTIVE_STATUSES.has(e.run.status)).length;
  if (active >= MAX_ACTIVE_RUNS) throw new RunManagerError(429, `At most ${MAX_ACTIVE_RUNS} background runs can be active at once.`);
  prune(reg, 1);
  if (reg.runs.size >= MAX_RUNS) throw new RunManagerError(429, `At most ${MAX_RUNS} background runs are retained; cancel or finish some first.`);
  ensureRunsDir(reg.root);

  let id = '';
  do id = `run-${randomUUID().replace(/-/g, '').slice(0, 16)}`;
  while (reg.runs.has(id));

  const now = Date.now();
  const run: ServerRun = {
    id,
    workspace: reg.root,
    status: 'queued',
    resumable: false,
    source: opts.source === 'mcp' ? 'mcp' : 'api',
    prompt: parsed.prompt,
    mode: parsed.mode,
    ...(parsed.model ? { model: parsed.model } : {}),
    ...(parsed.verify ? { verify: parsed.verify } : {}),
    worktree: parsed.worktree,
    autoApply: parsed.autoApply,
    ...(parsed.goalId ? { goalId: parsed.goalId } : {}),
    ...(parsed.continueGoal ? { continueGoal: true } : {}),
    timeoutMs: parsed.timeoutMs,
    ownerPid: process.pid,
    createdAt: now,
    updatedAt: now,
    eventCount: 0,
    droppedEvents: 0,
    events: [],
  };
  const entry: RunEntry = { run, controller: new AbortController(), listeners: new Set(), detached: false, applying: false };
  reg.runs.set(id, entry);
  pushEvent(entry, 'queued', { mode: run.mode, model: run.model ?? null });
  persist(entry);
  entry.done = execute(entry, opts);
  return cloneRun(run);
}

async function execute(entry: RunEntry, opts: StartServerRunOptions): Promise<void> {
  await new Promise<void>((resolve) => setImmediate(resolve));
  const { run } = entry;
  const controller = entry.controller!;
  let timedOut = false;
  let headlessTerminal: HeadlessRunEvent | null = null;
  const boundedTimeout = run.timeoutMs;
  const durationLimit =
    Number.isFinite(boundedTimeout) && boundedTimeout >= 1_000 && boundedTimeout <= 600_000
      ? boundedTimeout
      : DEFAULT_RUN_TIMEOUT_MS;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, durationLimit);
  timer.unref?.();

  let result: HeadlessRunResult | undefined;
  let thrown: Error | undefined;
  if (!controller.signal.aborted) {
    run.status = 'running';
    run.startedAt = Date.now();
    persist(entry);
    const runner = opts.runner ?? runHeadlessMission;
    try {
      result = await runner({
        prompt: run.prompt,
        mode: run.mode,
        model: run.model,
        workspace: run.workspace,
        verify: run.verify,
        worktree: run.worktree,
        apply: false,
        goalId: run.goalId,
        continueGoal: run.continueGoal,
        source: run.source === 'mcp' ? 'mcp' : 'server',
        runId: run.id,
        signal: controller.signal,
        chatFn: opts.chatFn,
        resolveModelFn: opts.resolveModelFn,
        onProgress: (line) => {
          if (entry.detached) return;
          pushEvent(entry, 'progress', { message: String(line) });
          persist(entry);
        },
        onEvent: (event) => {
          if (entry.detached) return;
          if (HEADLESS_TERMINAL_EVENTS.has(event.type)) {
            headlessTerminal = event;
            return;
          }
          pushEvent(entry, event.type, event.data ?? {}, event.ts);
          persist(entry);
        },
      });
    } catch (err) {
      thrown = err as Error;
    }
  }
  clearTimeout(timer);
  entry.controller = undefined;
  if (entry.detached) return;

  run.completedAt = Date.now();
  if (result) run.result = result;
  const terminalData: Record<string, unknown> = { ...((headlessTerminal as HeadlessRunEvent | null)?.data ?? {}) };
  if (timedOut) {
    run.status = 'failed';
    run.error = `Run timed out after ${run.timeoutMs} ms.`;
  } else if (controller.signal.aborted || result?.cancelled) {
    run.status = 'cancelled';
    run.error = 'Run cancelled.';
  } else if (thrown) {
    run.status = 'failed';
    run.error = thrown.message || 'Run failed.';
  } else if (result?.ok) {
    run.status = 'completed';
    delete run.error;
  } else {
    run.status = 'failed';
    run.error = result?.error || 'Run failed.';
  }

  if (run.status === 'completed' && run.autoApply && run.mode === 'build' && run.result?.proposedFiles?.length) {
    try {
      const applied = applyEntry(entry);
      terminalData.appliedFiles = applied.appliedFiles;
    } catch (err) {
      pushEvent(entry, 'apply_failed', { error: (err as Error).message });
    }
  }

  pushEvent(
    entry,
    run.status,
    { ...terminalData, status: run.status, ...(run.error ? { error: run.error } : {}) },
    Date.now(),
    true,
  );
  entry.listeners.clear();
}

/** Requests cancellation of a queued/running run and waits briefly for it to settle. */
export async function cancelServerRun(workspaceRoot: string, id: unknown): Promise<ServerRun> {
  const { entry } = mustGet(workspaceRoot, id);
  const { run } = entry;
  if (run.status === 'cancelled') return cloneRun(run);
  if (!ACTIVE_STATUSES.has(run.status)) throw new RunManagerError(409, `Run ${run.id} already finished (${run.status}).`);
  if (!entry.controller) throw new RunManagerError(409, `Run ${run.id} is owned by another Agent HQ process (pid ${run.ownerPid}).`);
  if (!run.cancelRequested) {
    run.cancelRequested = true;
    pushEvent(entry, 'cancel_requested', {});
    persist(entry);
  }
  entry.controller.abort();
  if (entry.done) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([entry.done, new Promise<void>((resolve) => (timer = setTimeout(resolve, CANCEL_SETTLE_MS)))]);
    if (timer) clearTimeout(timer);
  }
  return cloneRun(entry.run);
}

function applyEntry(entry: RunEntry): { appliedFiles: string[]; skipped: Array<{ path: string; reason: string }> } {
  const { run } = entry;
  if (entry.applying) throw new RunManagerError(409, `Run ${run.id} is already being applied.`);
  if (run.status !== 'completed' || !run.result?.ok) throw new RunManagerError(409, `Only completed, successful runs can be applied (run is ${run.status}).`);
  if (run.appliedAt) throw new RunManagerError(409, `Run ${run.id} was already applied.`);
  const proposed = run.result.proposedFiles ?? [];
  if (!proposed.length) throw new RunManagerError(409, `Run ${run.id} has no proposed files to apply.`);
  entry.applying = true;
  try {
    const conflicted = new Set(proposed.filter((f) => f.conflict).map((f) => f.path));
    // proposedFiles is in completion order; dependants finish after their dependencies,
    // so the last non-conflicted proposal for a path is the newest version.
    const latest = new Map<string, { path: string; content: string }>();
    for (const file of proposed) {
      if (conflicted.has(file.path) || typeof file.path !== 'string' || typeof file.content !== 'string') continue;
      latest.set(file.path, { path: file.path, content: file.content });
    }
    const appliedFiles: string[] = [];
    const skipped: Array<{ path: string; reason: string }> = [...conflicted].map((p) => ({ path: p, reason: 'conflict' }));
    for (const file of latest.values()) {
      try {
        writeFile(run.workspace, file.path, file.content, { overwrite: true });
        appliedFiles.push(file.path);
      } catch (err) {
        skipped.push({ path: file.path, reason: (err as Error).message });
      }
    }
    run.appliedFiles = appliedFiles;
    run.appliedAt = Date.now();
    pushEvent(entry, 'applied', { files: appliedFiles, skipped });
    persist(entry);
    return { appliedFiles, skipped };
  } finally {
    entry.applying = false;
  }
}

/**
 * Writes the clean (non-conflicting) proposed files of a completed run into the workspace
 * through the symlink-confined `writeFile`. Conflicted paths are skipped and reported.
 */
export function applyServerRun(
  workspaceRoot: string,
  id: unknown,
): { appliedFiles: string[]; skipped: Array<{ path: string; reason: string }>; run: ServerRun } {
  const { entry } = mustGet(workspaceRoot, id);
  const out = applyEntry(entry);
  return { ...out, run: cloneRun(entry.run) };
}

/**
 * Streams a run as Server-Sent Events:
 * 1. `event: snapshot` with the full `ServerRun`
 * 2. `event: event` (with `id: <seq>`) for each buffered event (`seq > Last-Event-ID`) and each live event
 * 3. `event: done` with the terminal `ServerRun` before closing cleanly, plus 20s `: ping` keepalive.
 */
export function streamServerRun(req: IncomingMessage, res: ServerResponse, workspaceRoot: string, id: unknown): void {
  const { entry } = mustGet(workspaceRoot, id);
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  let keepAlive: ReturnType<typeof setInterval> | null = null;
  let closed = false;
  const cleanup = () => {
    if (keepAlive) {
      clearInterval(keepAlive);
      keepAlive = null;
    }
    entry.listeners.delete(listener);
  };
  const finish = () => {
    if (closed) return;
    closed = true;
    cleanup();
    if (!res.writableEnded && !res.destroyed) {
      res.write(`event: done\ndata: ${JSON.stringify(cloneRun(entry.run))}\n\n`);
      res.end();
    }
  };
  const write = (event: ServerRunEvent) => {
    if (res.writableEnded || res.destroyed) {
      cleanup();
      return false;
    }
    res.write(`id: ${event.seq}\nevent: event\ndata: ${JSON.stringify(event)}\n\n`);
    return true;
  };
  const listener: Listener = (event, terminal) => {
    if (!write(event)) return;
    if (terminal) finish();
  };
  const lastIdRaw = req.headers['last-event-id'];
  const lastId = Number(Array.isArray(lastIdRaw) ? lastIdRaw[0] : lastIdRaw);
  const after = Number.isFinite(lastId) && lastId > 0 ? lastId : 0;

  res.write(`event: snapshot\ndata: ${JSON.stringify(cloneRun(entry.run))}\n\n`);
  for (const event of entry.run.events) {
    if (event.seq > after && !write(event)) return;
  }
  if (!ACTIVE_STATUSES.has(entry.run.status)) {
    finish();
    return;
  }
  entry.listeners.add(listener);
  keepAlive = setInterval(() => {
    if (res.writableEnded || res.destroyed) {
      cleanup();
      return;
    }
    res.write(': ping\n\n');
  }, KEEPALIVE_MS);
  keepAlive.unref?.();
  req.on('close', cleanup);
  res.on('close', cleanup);
}

/** Waits until a run reaches a terminal state (in-process runs only). */
export async function waitForServerRun(workspaceRoot: string, id: unknown): Promise<ServerRun> {
  const { entry } = mustGet(workspaceRoot, id);
  if (entry.done) await entry.done;
  return cloneRun(entry.run);
}

/**
 * Drops cached finished/foreign runs for a workspace and re-reads `<workspace>/.agent-hq/runs`,
 * reconciling stale `queued`/`running` records to `interrupted`. Runs actively executing in
 * this process are kept untouched.
 */
export function reloadServerRuns(workspaceRoot: string): ServerRunSummary[] {
  const root = path.resolve(workspaceRoot);
  const existing = registries.get(root);
  const runs = new Map<string, RunEntry>();
  if (existing) {
    for (const [id, entry] of existing.runs) if (entry.controller) runs.set(id, entry);
  }
  loadFromDisk(root, runs);
  const reg: WorkspaceRegistry = { root, runs };
  registries.set(root, reg);
  prune(reg, 0);
  return listServerRuns(root);
}

/**
 * Test helper: simulates the process forgetting every run (as after a crash). In-flight runs are
 * aborted and detached so they no longer write to disk.
 */
export function resetServerRunsForTests(): void {
  for (const reg of registries.values()) {
    for (const entry of reg.runs.values()) {
      entry.detached = true;
      entry.listeners.clear();
      entry.controller?.abort();
    }
  }
  registries.clear();
}
