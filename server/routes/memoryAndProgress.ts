import { getWorkspaceRoot, updateConfig } from '../config';
import { currentEmbedder, embeddingStatus, forgetEmbedder, pullModel } from '../embeddings';
import {
  addLessons,
  deleteLesson,
  indexLessons,
  LESSONS_FILE,
  lessonsFor,
  loadLessons,
  memoryContext,
  MemoryError,
  searchLessons,
  updateLesson,
  type LessonInput,
} from '../memory';
import {
  addCheckpoint,
  type AddCheckpointInput,
  deleteGoal,
  loadProgress,
  patchGoal,
  PROGRESS_FILE,
  PROGRESS_MARKDOWN_FILE,
  progressContext,
  setProgressKeepLocal,
  upsertGoal,
  type UpsertGoalInput,
} from '../progress';
import { clearJournal, loadJournal, saveJournal } from '../runJournal';
import { applyServerRun, cancelServerRun, getServerRun, listServerRuns, startServerRun, streamServerRun } from '../runManager';
import { HttpError, readJson, type RouteHandler, send, startSseStream } from './http';

const listRuns: RouteHandler = async (_req, res) => {
  send(res, 200, { ok: true, runs: listServerRuns(getWorkspaceRoot()) });
};

const startRun: RouteHandler = async (req, res) => {
  const body = await readJson(req);
  const run = startServerRun(getWorkspaceRoot(), {
    prompt: body.prompt,
    mode: body.mode,
    model: body.model,
    verify: body.verify,
    worktree: body.worktree,
    apply: body.apply,
    goalId: body.goalId,
    continueGoal: body.continueGoal,
    timeoutMs: body.timeoutMs,
    source: 'api',
  });
  send(res, 200, { ok: true, run });
};

const getRunDetail: RouteHandler = async (_req, res, url) => {
  const run = getServerRun(getWorkspaceRoot(), url.searchParams.get('id'));
  send(res, 200, { ok: true, run });
};

const streamRun: RouteHandler = async (req, res, url) => {
  streamServerRun(req, res, getWorkspaceRoot(), url.searchParams.get('id'));
};

const cancelRun: RouteHandler = async (req, res) => {
  const body = await readJson(req);
  const run = await cancelServerRun(getWorkspaceRoot(), body.id);
  send(res, 200, { ok: true, run });
};

const applyRun: RouteHandler = async (req, res) => {
  const body = await readJson(req);
  const out = applyServerRun(getWorkspaceRoot(), body.id);
  send(res, 200, { ok: true, appliedFiles: out.appliedFiles, skipped: out.skipped, run: out.run });
};

const getRunJournal: RouteHandler = async (_req, res) => {
  send(res, 200, { ok: true, journal: loadJournal(getWorkspaceRoot()) });
};

const saveRunJournal: RouteHandler = async (req, res) => {
  const body = await readJson(req);
  if (!body.mission || typeof body.mission !== 'object' || Array.isArray(body.mission)) throw new HttpError(400, 'A mission object is required.');
  try {
    saveJournal(getWorkspaceRoot(), body.mission);
  } catch (err) {
    const msg = (err as Error).message;
    if (/too large/i.test(msg)) throw new HttpError(413, msg);
    throw err;
  }
  send(res, 200, { ok: true });
};

const clearRunJournal: RouteHandler = async (_req, res) => {
  clearJournal(getWorkspaceRoot());
  send(res, 200, { ok: true });
};

const getProgress: RouteHandler = async (_req, res) => {
  const store = loadProgress(getWorkspaceRoot());
  send(res, 200, { ok: true, file: PROGRESS_FILE, markdownFile: PROGRESS_MARKDOWN_FILE, store });
};

const upsertProgressGoal: RouteHandler = async (req, res) => {
  const body = await readJson(req);
  if (typeof body.title !== 'string' || !body.title.trim()) throw new HttpError(400, 'A goal title is required.');
  if (body.items !== undefined && (!Array.isArray(body.items) || !body.items.every((item) => item && typeof item === 'object' && !Array.isArray(item)))) {
    throw new HttpError(400, 'Goal items must be an array of objects.');
  }
  const out = upsertGoal(getWorkspaceRoot(), body as unknown as UpsertGoalInput);
  send(res, 200, { ok: true, ...out });
};

const patchProgressGoal: RouteHandler = async (req, res) => {
  const body = await readJson(req);
  const patch = body.patch && typeof body.patch === 'object' ? (body.patch as Record<string, unknown>) : {};
  const out = patchGoal(getWorkspaceRoot(), String(body.id || ''), patch);
  send(res, 200, { ok: true, ...out });
};

const deleteProgressGoal: RouteHandler = async (req, res) => {
  const body = await readJson(req);
  const store = deleteGoal(getWorkspaceRoot(), String(body.id || ''));
  send(res, 200, { ok: true, store });
};

const addProgressCheckpoint: RouteHandler = async (req, res) => {
  const body = await readJson(req);
  if (typeof body.summary !== 'string' || !body.summary.trim()) throw new HttpError(400, 'Checkpoint summary is required.');
  const out = addCheckpoint(getWorkspaceRoot(), body as unknown as AddCheckpointInput);
  send(res, 200, { ok: true, ...out });
};

const getProgressContext: RouteHandler = async (req, res) => {
  const body = await readJson(req);
  const goalId = typeof body.goalId === 'string' && body.goalId ? body.goalId : undefined;
  const budgetChars = typeof body.budgetChars === 'number' ? body.budgetChars : undefined;
  const result = progressContext(getWorkspaceRoot(), { goalId, budgetChars });
  send(res, 200, { ok: true, ...result });
};

const updateProgressSettings: RouteHandler = async (req, res) => {
  const body = await readJson(req);
  if (typeof body.keepLocal !== 'boolean') throw new HttpError(400, 'keepLocal boolean is required.');
  const store = setProgressKeepLocal(getWorkspaceRoot(), body.keepLocal);
  send(res, 200, { ok: true, store });
};

const getMemory: RouteHandler = async (_req, res, url) => {
  const root = getWorkspaceRoot();
  const agentId = url.searchParams.get('agentId') || undefined;
  let lessons: ReturnType<typeof loadLessons> = [];
  let error: string | undefined;
  try {
    lessons = lessonsFor(loadLessons(root), agentId);
  } catch (err) {
    if (!(err instanceof MemoryError)) throw err;
    error = err.message;
  }
  send(res, 200, { ok: true, file: LESSONS_FILE, lessons, error });
};

const getMemoryStatus: RouteHandler = async (_req, res) => {
  forgetEmbedder();
  const { status } = await currentEmbedder();
  send(res, 200, { ok: true, embedding: status, mode: status.active ? 'hybrid' : 'keyword' });
};

const addMemoryLessons: RouteHandler = async (req, res) => {
  const body = await readJson(req);
  const rawInputs = Array.isArray(body.lessons) ? body.lessons : null;
  if (!rawInputs || !rawInputs.length) throw new HttpError(400, 'No lessons to save.');
  if (!rawInputs.every((l) => l && typeof l === 'object' && !Array.isArray(l))) {
    throw new HttpError(400, 'Each lesson must be an object.');
  }
  const inputs = rawInputs as LessonInput[];
  send(res, 200, { ok: true, ...addLessons(getWorkspaceRoot(), inputs) });
};

const updateMemoryLesson: RouteHandler = async (req, res) => {
  const body = await readJson(req);
  const patch = body.patch && typeof body.patch === 'object' ? (body.patch as Record<string, unknown>) : {};
  send(res, 200, { ok: true, lesson: updateLesson(getWorkspaceRoot(), String(body.id || ''), patch) });
};

const deleteMemoryLesson: RouteHandler = async (req, res) => {
  const body = await readJson(req);
  deleteLesson(getWorkspaceRoot(), String(body.id || ''));
  send(res, 200, { ok: true });
};

const searchMemoryLessons: RouteHandler = async (req, res) => {
  const body = await readJson(req);
  const root = getWorkspaceRoot();
  const query = String(body.query || '').slice(0, 4000);
  const all = loadLessons(root);
  const agentId = typeof body.agentId === 'string' && body.agentId ? body.agentId : undefined;
  const candidates = lessonsFor(all, agentId);
  const { embedder } = await currentEmbedder();
  const limit = Math.min(Math.max(Number(body.limit) || 8, 1), 50);
  send(res, 200, { ok: true, ...(await searchLessons(root, candidates, query, embedder, limit, new Set(all.map((l) => l.id)))) });
};

const getMemoryContext: RouteHandler = async (req, res) => {
  const body = await readJson(req);
  const agentId = String(body.agentId || '');
  if (!agentId) throw new HttpError(400, 'Which agent is the context for?');
  const { embedder } = await currentEmbedder();
  const result = await memoryContext(getWorkspaceRoot(), { agentId, query: String(body.query || '').slice(0, 8000), budgetChars: Number(body.budgetChars) || undefined }, embedder);
  send(res, 200, { ok: true, ...result });
};

const setEmbeddingModel: RouteHandler = async (req, res) => {
  const body = await readJson(req);
  const model = String(body.model || 'auto').trim();
  if (!/^[A-Za-z0-9._:/-]{1,100}$/.test(model)) throw new HttpError(400, 'That is not a model name.');
  updateConfig((cfg) => {
    cfg.memory = { ...cfg.memory, embeddingModel: model };
  });
  forgetEmbedder();
  const status = await embeddingStatus();
  send(res, 200, { ok: true, embedding: status, mode: status.active ? 'hybrid' : 'keyword' });
};

const reindexMemory: RouteHandler = async (_req, res) => {
  const root = getWorkspaceRoot();
  forgetEmbedder();
  const { embedder, status } = await currentEmbedder();
  if (!embedder) throw new HttpError(409, status.reachable ? 'No embedding model is installed in Ollama.' : `Ollama is not reachable at ${status.endpoint}.`);
  const lessons = loadLessons(root);
  const started = Date.now();
  try {
    await indexLessons(root, lessons, embedder);
  } catch (err) {
    throw new HttpError(502, (err as Error).message);
  }
  send(res, 200, { ok: true, indexed: lessons.length, model: embedder.model, durationMs: Date.now() - started });
};

const pullEmbeddingModel: RouteHandler = async (req, res) => {
  const body = await readJson(req);
  const model = String(body.model || '').trim();
  if (!/^[A-Za-z0-9._:/-]{1,100}$/.test(model)) throw new HttpError(400, 'That is not a model name.');
  const { write, controller } = startSseStream(res);
  try {
    await pullModel(model, (ev) => write({ type: 'progress', ...ev }), controller.signal);
    const status = await embeddingStatus();
    write({ type: 'done', embedding: status, mode: status.active ? 'hybrid' : 'keyword' });
  } catch (err) {
    if ((err as Error).name !== 'AbortError') write({ type: 'error', message: (err as Error).message });
  }
  res.end();
};

/** Memory, embedding, progress goal/checkpoint, run journal, and server run route handlers. */
export const memoryAndProgressHandlers = {
  listRuns,
  startRun,
  getRunDetail,
  streamRun,
  cancelRun,
  applyRun,
  getRunJournal,
  saveRunJournal,
  clearRunJournal,
  getProgress,
  upsertProgressGoal,
  patchProgressGoal,
  deleteProgressGoal,
  addProgressCheckpoint,
  getProgressContext,
  updateProgressSettings,
  getMemory,
  getMemoryStatus,
  addMemoryLessons,
  updateMemoryLesson,
  deleteMemoryLesson,
  searchMemoryLessons,
  getMemoryContext,
  setEmbeddingModel,
  reindexMemory,
  pullEmbeddingModel,
} satisfies Record<string, RouteHandler>;
