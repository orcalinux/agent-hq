import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApiMiddleware } from '../../server/api';
import { runHeadlessMission, type HeadlessRunEvent } from '../../server/headlessRun';
import { handleMcpRequest, MCP_TOOLS } from '../../server/mcp';
import type { ChatRequest, ChatResult } from '../../server/providers';
import {
  applyServerRun,
  cancelServerRun,
  getServerRun,
  INTERRUPTED_MESSAGE,
  isValidRunId,
  listServerRuns,
  MAX_EVENTS,
  MAX_RUN_TIMEOUT_MS,
  MAX_RUNS,
  MIN_RUN_TIMEOUT_MS,
  reloadServerRuns,
  resetServerRunsForTests,
  RUNS_DIR,
  RunManagerError,
  startServerRun,
  streamServerRun,
  waitForServerRun,
  type ServerRun,
  type ServerRunEvent,
} from '../../server/runManager';

const MOCK_RESOLVED_MODEL = async () => ({
  conn: {
    providerId: 'anthropic' as const,
    method: 'api_key' as const,
    apiKey: 'sk-test-mock',
    connectedAt: new Date().toISOString(),
  },
  model: 'mock-model',
  ref: 'anthropic:mock-model',
});

function parseSseFrames(raw: string): Array<{ id?: string; event?: string; data?: string }> {
  const frames: Array<{ id?: string; event?: string; data?: string }> = [];
  for (const block of raw.split('\n\n')) {
    const lines = block.split('\n').filter((l) => l && !l.startsWith(':'));
    if (!lines.length) continue;
    const frame: { id?: string; event?: string; data?: string } = {};
    for (const line of lines) {
      if (line.startsWith('id:')) frame.id = line.slice(3).trim();
      else if (line.startsWith('event:')) frame.event = line.slice(6).trim();
      else if (line.startsWith('data:')) frame.data = frame.data ? `${frame.data}\n${line.slice(5).trim()}` : line.slice(5).trim();
    }
    frames.push(frame);
  }
  return frames;
}

describe('server/runManager & headlessRun background execution', () => {
  const tempDirs: string[] = [];
  let workspace: string;
  let configDir: string;
  let prevWorkspaceEnv: string | undefined;
  let prevConfigEnv: string | undefined;
  let prevOllamaEnv: string | undefined;
  let prevMagpieEnv: string | undefined;

  beforeEach(() => {
    prevWorkspaceEnv = process.env.AGENT_HQ_WORKSPACE;
    prevConfigEnv = process.env.AGENT_HQ_CONFIG_DIR;
    prevOllamaEnv = process.env.OLLAMA_HOST;
    prevMagpieEnv = process.env.MAGPIE_GATEWAY;

    workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'ahq-runmgr-ws-'));
    configDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ahq-runmgr-cfg-'));
    tempDirs.push(workspace, configDir);
    fs.writeFileSync(path.join(workspace, 'README.md'), '# test repo\n', 'utf8');

    process.env.AGENT_HQ_WORKSPACE = workspace;
    process.env.AGENT_HQ_CONFIG_DIR = configDir;
    process.env.OLLAMA_HOST = '127.0.0.1:9';
    process.env.MAGPIE_GATEWAY = '127.0.0.1:9';
    resetServerRunsForTests();
  });

  afterEach(() => {
    resetServerRunsForTests();
    vi.useRealTimers();
    if (prevWorkspaceEnv === undefined) delete process.env.AGENT_HQ_WORKSPACE;
    else process.env.AGENT_HQ_WORKSPACE = prevWorkspaceEnv;
    if (prevConfigEnv === undefined) delete process.env.AGENT_HQ_CONFIG_DIR;
    else process.env.AGENT_HQ_CONFIG_DIR = prevConfigEnv;
    if (prevOllamaEnv === undefined) delete process.env.OLLAMA_HOST;
    else process.env.OLLAMA_HOST = prevOllamaEnv;
    if (prevMagpieEnv === undefined) delete process.env.MAGPIE_GATEWAY;
    else process.env.MAGPIE_GATEWAY = prevMagpieEnv;
    for (const dir of tempDirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('emits structured headlessRun lifecycle events and supports AbortSignal cancellation', async () => {
    const events: HeadlessRunEvent[] = [];
    const res = await runHeadlessMission({
      prompt: 'Create greeting module',
      mode: 'build',
      workspace,
      runId: 'custom-run-1234',
      resolveModelFn: MOCK_RESOLVED_MODEL,
      onEvent: (ev) => events.push(ev),
      chatFn: async (req: ChatRequest): Promise<ChatResult> => {
        if (req.system?.includes('Produce a concrete execution plan')) {
          return {
            text: JSON.stringify({
              summary: 'Add greet helper',
              tasks: [{ id: 't1', title: 'Write greet.ts', description: 'Add greet function', agentId: 'agent-backend', dependsOn: [] }],
            }),
            usage: { inputTokens: 12, outputTokens: 8 },
            latencyMs: 1,
          };
        }
        return {
          text: '```ts path=src/greet.ts\nexport const greet = (n: string) => `hi ${n}`;\n```',
          usage: { inputTokens: 15, outputTokens: 10 },
          latencyMs: 1,
        };
      },
    });

    expect(res.ok).toBe(true);
    expect(res.proposedFiles).toHaveLength(1);
    expect(events.map((e) => e.type)).toEqual(['started', 'planned', 'task_started', 'task_completed', 'completed']);
    expect(events[0].data.runId).toBe('custom-run-1234');

    // Pre-aborted signal returns cancelled immediately without invoking model resolution
    const preAborted = new AbortController();
    preAborted.abort();
    const resolveSpy = vi.fn(MOCK_RESOLVED_MODEL);
    const cancelEvents: HeadlessRunEvent[] = [];
    const cancelledRes = await runHeadlessMission({
      prompt: 'Should never run',
      mode: 'ask',
      workspace,
      signal: preAborted.signal,
      resolveModelFn: resolveSpy,
      onEvent: (ev) => cancelEvents.push(ev),
    });
    expect(cancelledRes.ok).toBe(false);
    expect(cancelledRes.cancelled).toBe(true);
    expect(resolveSpy).not.toHaveBeenCalled();
    expect(cancelEvents.map((e) => e.type)).toEqual(['cancelled']);
  });

  it('executes full background run lifecycle, persists atomically with 0o600, and lists summaries', async () => {
    const queued = startServerRun(workspace, {
      prompt: 'Add utility file',
      mode: 'build',
      resolveModelFn: MOCK_RESOLVED_MODEL,
      chatFn: async (req: ChatRequest): Promise<ChatResult> => {
        if (req.system?.includes('Produce a concrete execution plan')) {
          return {
            text: JSON.stringify({
              summary: 'Utility build',
              tasks: [{ id: 't1', title: 'Add util.ts', description: 'Create util', agentId: 'agent-backend', dependsOn: [] }],
            }),
            usage: { inputTokens: 10, outputTokens: 10 },
            latencyMs: 1,
          };
        }
        return {
          text: '```ts path=util.ts\nexport const answer = 42;\n```',
          usage: { inputTokens: 20, outputTokens: 10 },
          latencyMs: 1,
        };
      },
    });

    expect(queued.status).toBe('queued');
    expect(isValidRunId(queued.id)).toBe(true);

    const completed = await waitForServerRun(workspace, queued.id);
    expect(completed.status).toBe('completed');
    expect(completed.resumable).toBe(false);
    expect(completed.result?.ok).toBe(true);
    expect(completed.result?.proposedFiles?.map((f) => f.path)).toEqual(['util.ts']);
    expect(completed.events.map((e) => e.type)).toEqual(
      expect.arrayContaining(['queued', 'started', 'planned', 'task_started', 'task_completed', 'completed']),
    );
    expect(completed.events.every((e, idx) => e.seq === idx + 1)).toBe(true);

    const runsPath = path.join(workspace, RUNS_DIR);
    const persistedPath = path.join(runsPath, `${queued.id}.json`);
    expect(fs.existsSync(persistedPath)).toBe(true);
    expect(fs.readdirSync(runsPath).some((name) => name.endsWith('.tmp'))).toBe(false);
    if (process.platform !== 'win32') {
      expect(fs.statSync(persistedPath).mode & 0o777).toBe(0o600);
    }

    const list = listServerRuns(workspace);
    expect(list).toHaveLength(1);
    expect(list[0].id).toBe(queued.id);
    expect(list[0].status).toBe('completed');
    expect(list[0].proposedFiles).toBe(1);
    expect(list[0].conflictedFiles).toBe(0);
    expect((list[0] as unknown as Record<string, unknown>).events).toBeUndefined();

    const detail = getServerRun(workspace, queued.id);
    expect(detail.id).toBe(queued.id);
    expect(detail.events.length).toBeGreaterThanOrEqual(5);
  });

  it('replays buffered SSE events, streams live events, respects Last-Event-ID, emits ping keepalive, and closes on terminal state', async () => {
    let releaseTask!: () => void;
    const taskGate = new Promise<void>((resolve) => {
      releaseTask = resolve;
    });
    let taskEntered!: () => void;
    const enteredGate = new Promise<void>((resolve) => {
      taskEntered = resolve;
    });

    const started = startServerRun(workspace, {
      prompt: 'Live SSE test',
      mode: 'ask',
      runner: async (opts) => {
        opts.onEvent?.({ type: 'started', ts: Date.now(), data: { runId: opts.runId } });
        taskEntered();
        await taskGate;
        opts.onProgress?.('finishing work');
        return {
          ok: true,
          mode: 'ask',
          model: 'anthropic:mock-model',
          workspace,
          answer: 'done',
          usage: { inputTokens: 1, outputTokens: 1 },
        };
      },
    });

    await enteredGate;

    const server = http.createServer((req, res) => {
      const url = new URL(req.url || '/', 'http://127.0.0.1');
      if (url.pathname === '/api/runs/stream') {
        streamServerRun(req, res, workspace, url.searchParams.get('id'));
        return;
      }
      res.statusCode = 404;
      res.end();
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address() as { port: number };
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    try {
      const streamPromise = fetch(`${baseUrl}/api/runs/stream?id=${encodeURIComponent(started.id)}`).then(async (res) => {
        expect(res.status).toBe(200);
        expect(res.headers.get('content-type')).toContain('text/event-stream');
        return await res.text();
      });

      // Give SSE connection a brief tick to attach while run is live, then finish the run
      await new Promise((r) => setTimeout(r, 40));
      releaseTask();

      const sseBody = await streamPromise;
      const frames = parseSseFrames(sseBody);
      expect(frames[0].event).toBe('snapshot');
      const snapshotRun = JSON.parse(frames[0].data!) as ServerRun;
      expect(snapshotRun.id).toBe(started.id);

      const eventFrames = frames.filter((f) => f.event === 'event');
      const eventTypes = eventFrames.map((f) => (JSON.parse(f.data!) as ServerRunEvent).type);
      expect(eventTypes).toEqual(expect.arrayContaining(['queued', 'started', 'progress', 'completed']));

      const doneFrame = frames[frames.length - 1];
      expect(doneFrame.event).toBe('done');
      const doneRun = JSON.parse(doneFrame.data!) as ServerRun;
      expect(doneRun.status).toBe('completed');

      // Reconnecting to a finished run with Last-Event-ID replays only unseen events + done and closes cleanly
      const allSeqs = eventFrames.map((f) => Number(f.id));
      const penultimateSeq = allSeqs[allSeqs.length - 2];
      const reconnectRes = await fetch(`${baseUrl}/api/runs/stream?id=${encodeURIComponent(started.id)}`, {
        headers: { 'Last-Event-ID': String(penultimateSeq) },
      });
      const reconnectFrames = parseSseFrames(await reconnectRes.text());
      const replayedEvents = reconnectFrames.filter((f) => f.event === 'event');
      expect(replayedEvents).toHaveLength(1);
      expect(Number(replayedEvents[0].id)).toBe(allSeqs[allSeqs.length - 1]);
      expect(reconnectFrames[reconnectFrames.length - 1].event).toBe('done');
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('cancels an in-flight background run via AbortSignal and enforces bounded timeouts', async () => {
    let signalAborted = false;
    let entered!: () => void;
    const enteredPromise = new Promise<void>((resolve) => {
      entered = resolve;
    });

    const started = startServerRun(workspace, {
      prompt: 'Long-running cancellable run',
      mode: 'ask',
      timeoutMs: 999_999_999, // must clamp to MAX_RUN_TIMEOUT_MS
      runner: async (opts) => {
        entered();
        await new Promise<void>((resolve) => {
          if (opts.signal?.aborted) {
            signalAborted = true;
            resolve();
            return;
          }
          opts.signal?.addEventListener(
            'abort',
            () => {
              signalAborted = true;
              resolve();
            },
            { once: true },
          );
        });
        return {
          ok: false,
          cancelled: true,
          mode: 'ask',
          model: 'anthropic:mock-model',
          workspace,
          usage: { inputTokens: 0, outputTokens: 0 },
          error: 'Run cancelled.',
        };
      },
    });

    expect(started.timeoutMs).toBe(MAX_RUN_TIMEOUT_MS);
    await enteredPromise;

    const cancelled = await cancelServerRun(workspace, started.id);
    expect(signalAborted).toBe(true);
    expect(cancelled.status).toBe('cancelled');
    expect(cancelled.events.some((e) => e.type === 'cancel_requested')).toBe(true);
    expect(cancelled.events.some((e) => e.type === 'cancelled')).toBe(true);

    // Timeout lower bound clamps to MIN_RUN_TIMEOUT_MS (1_000ms)
    const fast = startServerRun(workspace, {
      prompt: 'Clamp low timeout',
      mode: 'ask',
      timeoutMs: 5,
      runner: async () => ({
        ok: true,
        mode: 'ask',
        model: 'anthropic:mock-model',
        workspace,
        answer: 'ok',
        usage: { inputTokens: 0, outputTokens: 0 },
      }),
    });
    expect(fast.timeoutMs).toBe(MIN_RUN_TIMEOUT_MS);
    await waitForServerRun(workspace, fast.id);
  });

  it('reconciles queued and running runs to interrupted (resumable) with audit event on startup/reload', async () => {
    const runsDir = path.join(workspace, RUNS_DIR);
    fs.mkdirSync(runsDir, { recursive: true, mode: 0o700 });

    const runningFixture: Partial<ServerRun> = {
      id: 'run-crashed-running',
      workspace,
      status: 'running',
      resumable: false,
      source: 'api',
      prompt: 'In-flight mission before crash',
      mode: 'build',
      worktree: true,
      autoApply: false,
      timeoutMs: 60_000,
      ownerPid: 1, // Even if PID 1 exists on POSIX, unowned runs loaded from disk must reconcile!
      createdAt: Date.now() - 5000,
      updatedAt: Date.now() - 4000,
      startedAt: Date.now() - 4500,
      eventCount: 1,
      droppedEvents: 0,
      events: [{ seq: 1, type: 'started', ts: Date.now() - 4500, data: { partial: true } }],
    };

    const queuedFixture: Partial<ServerRun> = {
      id: 'run-crashed-queued',
      workspace,
      status: 'queued',
      resumable: false,
      source: 'mcp',
      prompt: 'Queued mission before crash',
      mode: 'plan',
      worktree: false,
      autoApply: false,
      timeoutMs: 60_000,
      ownerPid: 999_999,
      createdAt: Date.now() - 3000,
      updatedAt: Date.now() - 3000,
      eventCount: 1,
      droppedEvents: 0,
      events: [{ seq: 1, type: 'queued', ts: Date.now() - 3000, data: {} }],
    };

    const completedFixture: Partial<ServerRun> = {
      id: 'run-finished-ok',
      workspace,
      status: 'completed',
      resumable: false,
      source: 'api',
      prompt: 'Already finished mission',
      mode: 'ask',
      worktree: false,
      autoApply: false,
      timeoutMs: 60_000,
      ownerPid: 999_999,
      createdAt: Date.now() - 10_000,
      updatedAt: Date.now() - 9000,
      completedAt: Date.now() - 9000,
      eventCount: 1,
      droppedEvents: 0,
      events: [{ seq: 1, type: 'completed', ts: Date.now() - 9000, data: {} }],
    };

    fs.writeFileSync(path.join(runsDir, 'run-crashed-running.json'), JSON.stringify(runningFixture), { mode: 0o600 });
    fs.writeFileSync(path.join(runsDir, 'run-crashed-queued.json'), JSON.stringify(queuedFixture), { mode: 0o600 });
    fs.writeFileSync(path.join(runsDir, 'run-finished-ok.json'), JSON.stringify(completedFixture), { mode: 0o600 });

    const summaries = reloadServerRuns(workspace);
    expect(summaries).toHaveLength(3);

    const reconciledRunning = getServerRun(workspace, 'run-crashed-running');
    expect(reconciledRunning.status).toBe('interrupted');
    expect(reconciledRunning.resumable).toBe(true);
    expect(reconciledRunning.error).toBe(INTERRUPTED_MESSAGE);
    const auditEvent = reconciledRunning.events[reconciledRunning.events.length - 1];
    expect(auditEvent.type).toBe('interrupted');
    expect(auditEvent.data.message).toBe(INTERRUPTED_MESSAGE);
    expect(auditEvent.data.previousStatus).toBe('running');
    // Original buffered events preserved
    expect(reconciledRunning.events[0].type).toBe('started');

    const reconciledQueued = getServerRun(workspace, 'run-crashed-queued');
    expect(reconciledQueued.status).toBe('interrupted');
    expect(reconciledQueued.resumable).toBe(true);
    expect(reconciledQueued.events[reconciledQueued.events.length - 1].data.message).toBe(INTERRUPTED_MESSAGE);

    // Persisted file on disk reflects reconciled state
    const onDisk = JSON.parse(fs.readFileSync(path.join(runsDir, 'run-crashed-running.json'), 'utf8')) as ServerRun;
    expect(onDisk.status).toBe('interrupted');
    expect(onDisk.resumable).toBe(true);

    // Completed run remains untouched
    const finished = getServerRun(workspace, 'run-finished-ok');
    expect(finished.status).toBe('completed');
    expect(finished.resumable).toBe(false);
  });

  it('rejects invalid and path-traversal runIds, disallowed verify commands, and symlinked runs directories', async () => {
    const badIds = ['', 'abc', '../etc/passwd', '..\\win', 'run/nested', 'run.json', 'has space', 'a'.repeat(65), null, 123];
    for (const bad of badIds) {
      expect(isValidRunId(bad)).toBe(false);
      expect(() => getServerRun(workspace, bad)).toThrowError(RunManagerError);
      try {
        getServerRun(workspace, bad);
      } catch (err) {
        expect((err as RunManagerError).status).toBe(400);
      }
      await expect(cancelServerRun(workspace, bad)).rejects.toMatchObject({ status: 400 });
      expect(() => applyServerRun(workspace, bad)).toThrowError(RunManagerError);
    }

    expect(() =>
      startServerRun(workspace, {
        prompt: 'Try shell injection',
        verify: 'git status && rm -rf /',
      }),
    ).toThrowError(RunManagerError);

    if (process.platform !== 'win32') {
      const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'ahq-runmgr-outside-'));
      tempDirs.push(outside);
      const evilWs = fs.mkdtempSync(path.join(os.tmpdir(), 'ahq-runmgr-sym-'));
      tempDirs.push(evilWs);
      fs.symlinkSync(outside, path.join(evilWs, '.agent-hq'));
      expect(() => startServerRun(evilWs, { prompt: 'Test symlink guard', mode: 'ask' })).toThrowError(RunManagerError);
    }
  });

  it('guards applyServerRun: writes clean files via symlink-confined writeFile, skips conflicted & symlink paths, prevents double-apply', async () => {
    const outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ahq-runmgr-escape-'));
    tempDirs.push(outsideDir);
    const outsideTarget = path.join(outsideDir, 'secret.txt');
    fs.writeFileSync(outsideTarget, 'original-secret', 'utf8');
    if (process.platform !== 'win32') {
      fs.symlinkSync(outsideTarget, path.join(workspace, 'escape-link.txt'));
    }

    const started = startServerRun(workspace, {
      prompt: 'Propose clean + conflicted + unsafe files',
      mode: 'build',
      runner: async () => ({
        ok: true,
        mode: 'build',
        model: 'anthropic:mock-model',
        workspace,
        proposedFiles: [
          { path: 'src/clean.ts', content: 'export const ok = 1;\n', taskId: 't1' },
          { path: 'src/shared.ts', content: 'version A\n', taskId: 't1', conflict: true },
          { path: 'src/shared.ts', content: 'version B\n', taskId: 't2', conflict: true },
          { path: '../escaped.txt', content: 'pwned', taskId: 't1' },
          ...(process.platform !== 'win32' ? [{ path: 'escape-link.txt', content: 'pwned-link', taskId: 't1' }] : []),
        ],
        usage: { inputTokens: 1, outputTokens: 1 },
      }),
    });

    await waitForServerRun(workspace, started.id);

    const applied = applyServerRun(workspace, started.id);
    expect(applied.appliedFiles).toEqual(['src/clean.ts']);
    expect(applied.skipped.map((s) => s.path)).toEqual(expect.arrayContaining(['src/shared.ts', '../escaped.txt']));
    expect(fs.readFileSync(path.join(workspace, 'src/clean.ts'), 'utf8')).toBe('export const ok = 1;\n');
    expect(fs.existsSync(path.join(workspace, 'src/shared.ts'))).toBe(false);
    expect(fs.readFileSync(outsideTarget, 'utf8')).toBe('original-secret');
    expect(applied.run.appliedFiles).toEqual(['src/clean.ts']);
    expect(applied.run.events.some((e) => e.type === 'applied')).toBe(true);

    // Double-apply must reject with 409
    expect(() => applyServerRun(workspace, started.id)).toThrowError(RunManagerError);
    try {
      applyServerRun(workspace, started.id);
    } catch (err) {
      expect((err as RunManagerError).status).toBe(409);
    }

    // Applying a failed run must reject with 409
    const failedRun = startServerRun(workspace, {
      prompt: 'Will fail',
      mode: 'build',
      runner: async () => ({
        ok: false,
        mode: 'build',
        model: 'anthropic:mock-model',
        workspace,
        error: 'Task failed',
        usage: { inputTokens: 0, outputTokens: 0 },
      }),
    });
    await waitForServerRun(workspace, failedRun.id);
    expect(() => applyServerRun(workspace, failedRun.id)).toThrowError(RunManagerError);
  });

  it('caps buffered events at MAX_EVENTS and prunes oldest finished runs past MAX_RUNS', async () => {
    const noisy = startServerRun(workspace, {
      prompt: 'Emit many events',
      mode: 'ask',
      runner: async (opts) => {
        for (let i = 0; i < MAX_EVENTS + 40; i += 1) {
          opts.onEvent?.({ type: 'progress', ts: Date.now(), data: { i } });
        }
        return {
          ok: true,
          mode: 'ask',
          model: 'anthropic:mock-model',
          workspace,
          answer: 'done',
          usage: { inputTokens: 0, outputTokens: 0 },
        };
      },
    });
    const done = await waitForServerRun(workspace, noisy.id);
    expect(done.events).toHaveLength(MAX_EVENTS);
    expect(done.droppedEvents).toBeGreaterThanOrEqual(40);
    expect(done.eventCount).toBe(done.events.length + done.droppedEvents);

    // Seed MAX_RUNS finished runs on disk and verify starting one more prunes oldest to stay <= MAX_RUNS
    resetServerRunsForTests();
    const runsDir = path.join(workspace, RUNS_DIR);
    fs.rmSync(runsDir, { recursive: true, force: true });
    fs.mkdirSync(runsDir, { recursive: true, mode: 0o700 });
    for (let i = 0; i < MAX_RUNS; i += 1) {
      const id = `run-seed-${String(i).padStart(3, '0')}`;
      fs.writeFileSync(
        path.join(runsDir, `${id}.json`),
        JSON.stringify({
          id,
          workspace,
          status: 'completed',
          resumable: false,
          source: 'api',
          prompt: `seeded ${i}`,
          mode: 'ask',
          worktree: false,
          autoApply: false,
          timeoutMs: 60_000,
          ownerPid: 0,
          createdAt: 1_000_000 + i,
          updatedAt: 1_000_000 + i,
          completedAt: 1_000_000 + i,
          eventCount: 0,
          droppedEvents: 0,
          events: [],
        }),
        { mode: 0o600 },
      );
    }

    const extra = startServerRun(workspace, {
      prompt: 'One past MAX_RUNS',
      mode: 'ask',
      runner: async () => ({
        ok: true,
        mode: 'ask',
        model: 'anthropic:mock-model',
        workspace,
        answer: 'ok',
        usage: { inputTokens: 0, outputTokens: 0 },
      }),
    });
    await waitForServerRun(workspace, extra.id);
    const listed = listServerRuns(workspace);
    expect(listed).toHaveLength(MAX_RUNS);
    expect(listed.some((r) => r.id === 'run-seed-000')).toBe(false);
    expect(fs.existsSync(path.join(runsDir, 'run-seed-000.json'))).toBe(false);
  });

  it('wires all 6 /api/runs* HTTP routes and MCP background run tools cleanly', async () => {
    const middleware = createApiMiddleware();
    const server = http.createServer((req, res) => {
      void middleware(req, res, () => {
        res.statusCode = 404;
        res.end();
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address() as { port: number };
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    try {
      // Seed a completed run directly so we can exercise detail/stream/apply over HTTP deterministically
      const seeded = startServerRun(workspace, {
        prompt: 'HTTP API contract test',
        mode: 'build',
        runner: async () => ({
          ok: true,
          mode: 'build',
          model: 'anthropic:mock-model',
          workspace,
          proposedFiles: [{ path: 'hello.txt', content: 'hello api\n', taskId: 't1' }],
          usage: { inputTokens: 3, outputTokens: 2 },
        }),
      });
      await waitForServerRun(workspace, seeded.id);

      const listRes = await fetch(`${baseUrl}/api/runs`);
      expect(listRes.status).toBe(200);
      const listJson = (await listRes.json()) as { ok: boolean; runs: Array<{ id: string }> };
      expect(listJson.ok).toBe(true);
      expect(listJson.runs.some((r) => r.id === seeded.id)).toBe(true);

      const badDetail = await fetch(`${baseUrl}/api/runs/detail?id=../evil`);
      expect(badDetail.status).toBe(400);

      const missingDetail = await fetch(`${baseUrl}/api/runs/detail?id=run-does-not-exist`);
      expect(missingDetail.status).toBe(404);

      const detailRes = await fetch(`${baseUrl}/api/runs/detail?id=${encodeURIComponent(seeded.id)}`);
      expect(detailRes.status).toBe(200);
      const detailJson = (await detailRes.json()) as { ok: boolean; run: ServerRun };
      expect(detailJson.ok).toBe(true);
      expect(detailJson.run.id).toBe(seeded.id);

      const streamRes = await fetch(`${baseUrl}/api/runs/stream?id=${encodeURIComponent(seeded.id)}`);
      expect(streamRes.status).toBe(200);
      const streamFrames = parseSseFrames(await streamRes.text());
      expect(streamFrames[0].event).toBe('snapshot');
      expect(streamFrames[streamFrames.length - 1].event).toBe('done');

      const badStream = await fetch(`${baseUrl}/api/runs/stream?id=../escape`);
      expect(badStream.status).toBe(400);
      const missingStream = await fetch(`${baseUrl}/api/runs/stream?id=run-unknown-9999`);
      expect(missingStream.status).toBe(404);

      // Loopback Origin policy rejects cross-origin requests to /api/runs
      const badOrigin = await fetch(`${baseUrl}/api/runs`, { headers: { origin: 'https://evil.example.com' } });
      expect(badOrigin.status).toBe(403);

      const applyRes = await fetch(`${baseUrl}/api/runs/apply`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ id: seeded.id }),
      });
      expect(applyRes.status).toBe(200);
      const applyJson = (await applyRes.json()) as { ok: boolean; appliedFiles: string[]; run: ServerRun };
      expect(applyJson.ok).toBe(true);
      expect(applyJson.appliedFiles).toEqual(['hello.txt']);
      expect(fs.readFileSync(path.join(workspace, 'hello.txt'), 'utf8')).toBe('hello api\n');

      // Cancel already-completed run returns 409
      const cancelDone = await fetch(`${baseUrl}/api/runs/cancel`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ id: seeded.id }),
      });
      expect(cancelDone.status).toBe(409);

      // POST /api/runs validates empty prompt (400) and starts a run cleanly when valid
      const badStart = await fetch(`${baseUrl}/api/runs`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ prompt: '' }),
      });
      expect(badStart.status).toBe(400);

      const postStart = await fetch(`${baseUrl}/api/runs`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ prompt: 'Run via POST /api/runs', mode: 'ask' }),
      });
      expect(postStart.status).toBe(200);
      const startedJson = (await postStart.json()) as { ok: boolean; run: ServerRun };
      expect(startedJson.ok).toBe(true);
      expect(isValidRunId(startedJson.run.id)).toBe(true);
      await waitForServerRun(workspace, startedJson.run.id);

      // MCP tools exposure and invocation
      expect(MCP_TOOLS.map((t) => t.name)).toEqual(
        expect.arrayContaining(['agent_hq_start_background_run', 'agent_hq_get_background_run']),
      );
      const mcpListReply = (await handleMcpRequest(
        { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'agent_hq_get_background_run', arguments: {} } },
        { workspace },
      )) as { result: { isError: boolean; content: Array<{ text: string }> } };
      expect(mcpListReply.result.isError).toBe(false);
      const mcpListPayload = JSON.parse(mcpListReply.result.content[0].text) as { ok: boolean; runs: Array<{ id: string }> };
      expect(mcpListPayload.ok).toBe(true);
      expect(mcpListPayload.runs.some((r) => r.id === seeded.id)).toBe(true);

      const mcpGetReply = (await handleMcpRequest(
        { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'get_background_run', arguments: { id: seeded.id } } },
        { workspace },
      )) as { result: { isError: boolean; content: Array<{ text: string }> } };
      expect(mcpGetReply.result.isError).toBe(false);
      expect((JSON.parse(mcpGetReply.result.content[0].text) as { run: ServerRun }).run.id).toBe(seeded.id);

      const mcpStartReply = (await handleMcpRequest(
        {
          jsonrpc: '2.0',
          id: 3,
          method: 'tools/call',
          params: { name: 'agent_hq_start_background_run', arguments: { prompt: 'Started from MCP', mode: 'ask' } },
        },
        { workspace },
      )) as { result: { isError: boolean; content: Array<{ text: string }> } };
      expect(mcpStartReply.result.isError).toBe(false);
      const mcpStarted = (JSON.parse(mcpStartReply.result.content[0].text) as { run: ServerRun }).run;
      expect(mcpStarted.source).toBe('mcp');
      await waitForServerRun(workspace, mcpStarted.id);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('emits 20s SSE : ping keepalives while active, cleans up on disconnect, and reconciles a live run after simulated crash', async () => {
    let entered!: () => void;
    const enteredPromise = new Promise<void>((resolve) => {
      entered = resolve;
    });

    const live = startServerRun(workspace, {
      prompt: 'Live crash + keepalive test',
      mode: 'ask',
      runner: async (opts) => {
        opts.onEvent?.({ type: 'started', ts: Date.now(), data: { step: 1 } });
        entered();
        await new Promise<void>((resolve) => {
          opts.signal?.addEventListener('abort', () => resolve(), { once: true });
        });
        return {
          ok: false,
          cancelled: true,
          mode: 'ask',
          model: 'anthropic:mock-model',
          workspace,
          usage: { inputTokens: 0, outputTokens: 0 },
          error: 'Run cancelled.',
        };
      },
    });
    await enteredPromise;

    // Exercise 20s SSE : ping keepalive using fake timers on a mock req/res stream
    vi.useFakeTimers();
    const chunks: string[] = [];
    const mockReq = Object.assign(new EventEmitter(), { headers: {} }) as unknown as http.IncomingMessage;
    const mockRes = Object.assign(new EventEmitter(), {
      writableEnded: false,
      destroyed: false,
      writeHead: vi.fn(),
      write: (chunk: string) => {
        chunks.push(chunk);
        return true;
      },
      end: () => {
        (mockRes as { writableEnded: boolean }).writableEnded = true;
      },
    }) as unknown as http.ServerResponse;

    streamServerRun(mockReq, mockRes, workspace, live.id);
    vi.advanceTimersByTime(20_000);
    expect(chunks).toContain(': ping\n\n');

    const countBeforeClose = chunks.length;
    mockReq.emit('close');
    vi.advanceTimersByTime(60_000);
    expect(chunks.length).toBe(countBeforeClose);
    vi.useRealTimers();

    // Simulate abrupt server restart while run is actively running
    resetServerRunsForTests();
    const afterRestart = listServerRuns(workspace);
    const recovered = afterRestart.find((r) => r.id === live.id);
    expect(recovered?.status).toBe('interrupted');
    expect(recovered?.resumable).toBe(true);

    const recoveredDetail = getServerRun(workspace, live.id);
    expect(recoveredDetail.events.some((e) => e.type === 'started')).toBe(true);
    expect(recoveredDetail.events[recoveredDetail.events.length - 1]).toMatchObject({
      type: 'interrupted',
      data: { message: INTERRUPTED_MESSAGE },
    });
  });

  it('aborts runHeadlessMission mid-flight during build tasks without writing workspace files', async () => {
    const ac = new AbortController();
    const events: HeadlessRunEvent[] = [];
    const res = await runHeadlessMission({
      prompt: 'Build and abort mid-task',
      mode: 'build',
      apply: true,
      workspace,
      signal: ac.signal,
      resolveModelFn: MOCK_RESOLVED_MODEL,
      onEvent: (ev) => events.push(ev),
      chatFn: async (req: ChatRequest): Promise<ChatResult> => {
        if (req.system?.includes('Produce a concrete execution plan')) {
          return {
            text: JSON.stringify({
              summary: 'Two-step build',
              tasks: [
                { id: 't1', title: 'Step 1', description: 'First file', agentId: 'agent-backend', dependsOn: [] },
                { id: 't2', title: 'Step 2', description: 'Second file', agentId: 'agent-backend', dependsOn: ['t1'] },
              ],
            }),
            usage: { inputTokens: 5, outputTokens: 5 },
            latencyMs: 1,
          };
        }
        // Abort while task 1 is in flight
        ac.abort();
        expect(req.signal.aborted).toBe(true);
        return {
          text: '```ts path=should-not-write.ts\nexport const x = 1;\n```',
          usage: { inputTokens: 5, outputTokens: 5 },
          latencyMs: 1,
        };
      },
    });

    expect(res.ok).toBe(false);
    expect(res.cancelled).toBe(true);
    expect(events[events.length - 1]?.type).toBe('cancelled');
    expect(fs.existsSync(path.join(workspace, 'should-not-write.ts'))).toBe(false);
  });
});
