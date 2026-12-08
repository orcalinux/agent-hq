import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { E2E_PORT, E2E_WORKSPACE, resetFixtureWorkspace } from './fixture';
import { auditLayout, stressText } from './layoutAudit';
import { mockProvider, trapErrors } from './mocks';

interface MockRunEvent {
  seq: number;
  type: string;
  ts: number;
  data: Record<string, unknown>;
}

interface MockServerRun {
  id: string;
  workspace: string;
  status: 'queued' | 'running' | 'completed' | 'failed' | 'cancelled' | 'interrupted';
  resumable: boolean;
  source: string;
  prompt: string;
  mode: 'ask' | 'plan' | 'build';
  verify?: string;
  worktree: boolean;
  autoApply: boolean;
  createdAt: number;
  updatedAt: number;
  startedAt?: number;
  completedAt?: number;
  appliedFiles?: string[];
  appliedAt?: number;
  eventCount: number;
  droppedEvents: number;
  events: MockRunEvent[];
  result?: {
    ok: boolean;
    mode: 'ask' | 'plan' | 'build';
    model: string;
    workspace: string;
    proposedFiles?: Array<{ path: string; content: string; taskId: string; conflict?: boolean }>;
    appliedFiles?: string[];
    verification?: { command: string; exitCode: number | null; output: string; durationMs: number };
    usage: { inputTokens: number; outputTokens: number };
  };
}

function formatSseFrame(event: string, data: unknown): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

test.beforeEach(() => resetFixtureWorkspace());

test('Background runs tab launches detached server run, streams live SSE events, survives reload, and applies verified changes', async ({ page }) => {
  const errors = trapErrors(page);
  await mockProvider(page);

  const runs = new Map<string, MockServerRun>();
  let streamConnections = 0;
  const startBodies: Array<Record<string, unknown>> = [];
  const appliedIds: string[] = [];

  await page.route('**/api/runs**', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const key = `${req.method()} ${url.pathname}`;

    if (key === 'GET /api/runs') {
      const summaries = [...runs.values()].map(({ events: _events, result: _result, ...summary }) => summary);
      await route.fulfill({ status: 200, json: { ok: true, runs: summaries } });
      return;
    }

    if (key === 'POST /api/runs') {
      const body = (req.postDataJSON() ?? {}) as Record<string, unknown>;
      startBodies.push(body);
      const now = Date.now();
      const run: MockServerRun = {
        id: 'run-bg-reload-1',
        workspace: E2E_WORKSPACE,
        status: 'running',
        resumable: false,
        source: 'api',
        prompt: String(body.prompt ?? ''),
        mode: (body.mode as 'ask' | 'plan' | 'build') ?? 'build',
        verify: typeof body.verify === 'string' ? body.verify : undefined,
        worktree: Boolean(body.worktree),
        autoApply: Boolean(body.apply),
        createdAt: now,
        updatedAt: now,
        startedAt: now,
        eventCount: 2,
        droppedEvents: 0,
        events: [
          { seq: 1, type: 'started', ts: now, data: { mode: 'build', prompt: String(body.prompt ?? '') } },
          { seq: 2, type: 'task_started', ts: now + 10, data: { taskId: 't1', title: 'Add multiply helper to src/math.ts' } },
        ],
      };
      runs.set(run.id, run);
      await route.fulfill({ status: 201, json: { ok: true, run } });
      return;
    }

    if (key === 'GET /api/runs/detail') {
      const id = url.searchParams.get('id') ?? '';
      const run = runs.get(id);
      if (!run) {
        await route.fulfill({ status: 404, json: { ok: false, error: 'Run not found' } });
        return;
      }
      await route.fulfill({ status: 200, json: { ok: true, run } });
      return;
    }

    if (key === 'GET /api/runs/stream') {
      const id = url.searchParams.get('id') ?? '';
      const run = runs.get(id);
      if (!run) {
        await route.fulfill({ status: 404, json: { ok: false, error: 'Run not found' } });
        return;
      }
      streamConnections += 1;

      if (streamConnections === 1) {
        // First connection (before reload): emit initial snapshot + live task_started event while still running
        const body = [
          formatSseFrame('snapshot', { run }),
          ...run.events.map((ev) => formatSseFrame('event', ev)),
        ].join('');
        await route.fulfill({
          status: 200,
          headers: { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-cache' },
          body,
        });
        return;
      }

      // Second connection (after page reload!): server run continued while UI reloaded and now finishes verification
      const now = Date.now();
      const extraEvents: MockRunEvent[] = [
        { seq: 3, type: 'task_completed', ts: now, data: { taskId: 't1', title: 'Add multiply helper to src/math.ts', filesProposed: ['src/math.ts'] } },
        { seq: 4, type: 'verified', ts: now + 15, data: { command: 'npm test', exitCode: 0 } },
        { seq: 5, type: 'completed', ts: now + 25, data: { ok: true } },
      ];
      const completedRun: MockServerRun = {
        ...run,
        status: 'completed',
        updatedAt: now + 25,
        completedAt: now + 25,
        eventCount: 5,
        events: [...run.events.slice(0, 2), ...extraEvents],
        result: {
          ok: true,
          mode: 'build',
          model: 'anthropic:mock-model',
          workspace: E2E_WORKSPACE,
          proposedFiles: [
            {
              path: 'src/math.ts',
              content: 'export const add = (a: number, b: number) => a + b;\nexport const multiply = (a: number, b: number) => a * b;\n',
              taskId: 't1',
            },
          ],
          verification: {
            command: 'npm test',
            exitCode: 0,
            output: 'All tests passed',
            durationMs: 42,
          },
          usage: { inputTokens: 120, outputTokens: 64 },
        },
      };
      runs.set(id, completedRun);
      const body = [
        formatSseFrame('snapshot', { run }),
        ...completedRun.events.map((ev) => formatSseFrame('event', ev)),
        formatSseFrame('done', { id, status: 'completed', run: completedRun }),
      ].join('');
      await route.fulfill({
        status: 200,
        headers: { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-cache' },
        body,
      });
      return;
    }

    if (key === 'POST /api/runs/apply') {
      const { id } = (req.postDataJSON() ?? {}) as { id: string };
      appliedIds.push(id);
      const run = runs.get(id)!;
      const updated: MockServerRun = {
        ...run,
        appliedFiles: ['src/math.ts'],
        appliedAt: Date.now(),
        result: run.result ? { ...run.result, appliedFiles: ['src/math.ts'] } : undefined,
      };
      runs.set(id, updated);
      await route.fulfill({ status: 200, json: { ok: true, appliedFiles: ['src/math.ts'], skipped: [], run: updated } });
      return;
    }

    await route.continue();
  });

  await page.goto('/');
  await page.getByRole('button', { name: 'Toggle bottom panel (Ctrl+J)' }).click();
  await page.getByRole('tab', { name: 'Background runs' }).click();

  const tabPanel = page.getByTestId('server-runs-tab');
  await expect(tabPanel.getByText('No background runs yet')).toBeVisible();

  await tabPanel.getByRole('textbox', { name: 'Background run prompt' }).fill('Add multiply helper to src/math.ts');
  await tabPanel.getByRole('textbox', { name: 'Verify command' }).fill('npm test');
  await tabPanel.getByRole('button', { name: 'Start run' }).click();

  expect(startBodies).toEqual([
    {
      prompt: 'Add multiply helper to src/math.ts',
      mode: 'build',
      verify: 'npm test',
      worktree: true,
    },
  ]);

  await expect(tabPanel.getByTestId('server-run-events')).toContainText('Add multiply helper to src/math.ts');
  await expect(tabPanel.getByRole('button', { name: 'Cancel run' })).toBeVisible();

  // Reload mid-run: tab selection persists, listServerRuns() + EventSource reconnect automatically, and run completes!
  await page.reload();
  await expect(page.getByRole('tab', { name: 'Background runs' })).toHaveAttribute('aria-selected', 'true');
  await expect.poll(() => streamConnections).toBeGreaterThanOrEqual(2);

  await expect(tabPanel.getByTestId('server-run-events')).toContainText('npm test (exit 0)');
  await expect(tabPanel.getByTestId('server-run-files')).toContainText('src/math.ts');
  await expect(tabPanel.getByText('verified', { exact: true }).first()).toBeVisible();

  await tabPanel.getByRole('button', { name: 'Apply changes' }).click();
  expect(appliedIds).toEqual(['run-bg-reload-1']);
  await expect(tabPanel.getByTestId('server-run-applied')).toContainText('Applied files: src/math.ts');
  expect(errors).toEqual([]);
});

test('Background runs tab supports cancelling active runs and keeps BottomPanel responsive from 640px to 1280px', async ({ page }) => {
  const errors = trapErrors(page);
  await mockProvider(page);

  const now = Date.now();
  let activeRun: MockServerRun = {
    id: 'run-cancel-1',
    workspace: E2E_WORKSPACE,
    status: 'running',
    resumable: false,
    source: 'api',
    prompt: 'Audit repository edge cases across modules',
    mode: 'build',
    worktree: true,
    autoApply: false,
    createdAt: now,
    updatedAt: now,
    startedAt: now,
    eventCount: 1,
    droppedEvents: 0,
    events: [{ seq: 1, type: 'started', ts: now, data: { mode: 'build', prompt: 'Audit repository edge cases across modules' } }],
  };

  await page.route('**/api/runs**', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const key = `${req.method()} ${url.pathname}`;

    if (key === 'GET /api/runs') {
      await route.fulfill({ status: 200, json: { ok: true, runs: [activeRun] } });
      return;
    }
    if (key === 'GET /api/runs/detail') {
      await route.fulfill({ status: 200, json: { ok: true, run: activeRun } });
      return;
    }
    if (key === 'GET /api/runs/stream') {
      const body = [formatSseFrame('snapshot', { run: activeRun }), ...activeRun.events.map((e) => formatSseFrame('event', e))].join('');
      await route.fulfill({
        status: 200,
        headers: { 'content-type': 'text/event-stream; charset=utf-8' },
        body,
      });
      return;
    }
    if (key === 'POST /api/runs/cancel') {
      activeRun = {
        ...activeRun,
        status: 'cancelled',
        updatedAt: Date.now(),
        completedAt: Date.now(),
        eventCount: 2,
        events: [...activeRun.events, { seq: 2, type: 'cancelled', ts: Date.now(), data: { message: 'Cancelled by user' } }],
      };
      await route.fulfill({ status: 200, json: { ok: true, run: activeRun } });
      return;
    }
    await route.continue();
  });

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  await page.getByRole('button', { name: 'Toggle bottom panel (Ctrl+J)' }).click();
  await page.getByRole('tab', { name: 'Background runs' }).click();
  await expect(page.getByTestId('server-runs-tab')).toContainText('Audit repository edge cases across modules');

  // Verify zero horizontal overflow, clipping, or wrapping across narrow 640px-1280px viewports
  const layoutIssues: string[] = [];
  for (const width of [640, 880, 1024, 1280]) {
    await page.setViewportSize({ width, height: 760 });
    for (const stress of [false, true]) {
      await stressText(page, stress);
      await page.waitForTimeout(50);
      for (const issue of await auditLayout(page)) {
        layoutIssues.push(`${width}${stress ? ' stress' : ''} | ${issue.kind} | ${issue.text} | ${issue.where}`);
      }
      await stressText(page, false);
    }
  }
  expect(layoutIssues).toEqual([]);
  expect(await page.locator('select').count()).toBe(0);

  await page.getByTestId('server-runs-tab').getByRole('button', { name: 'Cancel run' }).click();
  await expect(page.getByTestId('server-runs-tab')).toContainText('cancelled');
  await expect(page.getByTestId('server-runs-tab').getByRole('button', { name: 'Cancel run' })).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('real backend integration: live /api/runs*, SSE stream, cancel, .agent-hq/runs persistence, and Background runs survival across reload', async ({
  page,
  request,
}) => {
  const errors = trapErrors(page);
  // Mock only browser-side provider UI polls (/api/connections*, /api/magpie*); leave /api/runs* 100% unmocked.
  await mockProvider(page);

  execFileSync('git', ['init', '-q'], { cwd: E2E_WORKSPACE });
  execFileSync('git', ['config', 'core.autocrlf', 'false'], { cwd: E2E_WORKSPACE });
  execFileSync('git', ['config', 'user.email', 'e2e@example.com'], { cwd: E2E_WORKSPACE });
  execFileSync('git', ['config', 'user.name', 'E2E Runner'], { cwd: E2E_WORKSPACE });
  execFileSync('git', ['add', '.'], { cwd: E2E_WORKSPACE });
  execFileSync('git', ['commit', '-q', '-m', 'init'], { cwd: E2E_WORKSPACE });

  let notifyCancelInFlight = () => {};
  const cancelInFlight = new Promise<void>((resolve) => {
    notifyCancelInFlight = resolve;
  });
  let serverSideAborted = false;

  let notifyBuildTaskInFlight = () => {};
  const buildTaskInFlight = new Promise<void>((resolve) => {
    notifyBuildTaskInFlight = resolve;
  });
  let releaseBuildTask = () => {};
  const buildTaskGate = new Promise<void>((resolve) => {
    releaseBuildTask = resolve;
  });

  const activeSockets = new Set<import('node:net').Socket>();
  const ollamaServer = http.createServer((req, res) => {
    if (req.method === 'GET' && req.url === '/api/tags') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ models: [{ name: 'e2e-coder:latest' }] }));
      return;
    }
    if (req.method === 'POST' && req.url === '/api/show') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ capabilities: ['chat'] }));
      return;
    }
    if (req.method === 'POST' && req.url === '/api/chat') {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        const raw = Buffer.concat(chunks).toString('utf8');
        if (raw.includes('SLOW_CANCEL_TEST')) {
          res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
          res.write(`${JSON.stringify({ message: { content: 'Inspecting...' }, done: false })}\n`);
          notifyCancelInFlight();
          const markAborted = () => {
            if (!res.writableEnded) serverSideAborted = true;
          };
          req.on('close', markAborted);
          res.on('close', markAborted);
          return;
        }
        if (raw.includes('Produce a concrete execution plan as strict JSON only:')) {
          const planJson = JSON.stringify({
            summary: 'Add subtract helper',
            tasks: [
              {
                id: 't1',
                title: 'Add subtract helper to src/math.ts',
                description: 'Export subtract next to add in src/math.ts',
                agentId: 'agent-backend',
                dependsOn: [],
              },
            ],
          });
          res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
          res.end(
            `${JSON.stringify({ message: { content: planJson }, done: false })}\n` +
              `${JSON.stringify({ done: true, prompt_eval_count: 34, eval_count: 26 })}\n`,
          );
          return;
        }
        notifyBuildTaskInFlight();
        void buildTaskGate.then(() => {
          if (res.writableEnded || res.destroyed) return;
          const reply = [
            'Added subtract helper.',
            '```ts path=src/math.ts',
            'export const add = (a: number, b: number) => a + b;',
            'export const subtract = (a: number, b: number) => a - b;',
            '```',
          ].join('\n');
          res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
          res.end(
            `${JSON.stringify({ message: { content: reply }, done: false })}\n` +
              `${JSON.stringify({ done: true, prompt_eval_count: 48, eval_count: 30 })}\n`,
          );
        });
      });
      return;
    }
    res.writeHead(404);
    res.end();
  });
  ollamaServer.on('connection', (sock) => {
    activeSockets.add(sock);
    sock.on('close', () => activeSockets.delete(sock));
  });

  await new Promise<void>((resolve) => ollamaServer.listen(0, '127.0.0.1', () => resolve()));
  const endpointUrl = `http://127.0.0.1:${(ollamaServer.address() as AddressInfo).port}`;

  try {
    const connectRes = await request.post('/api/connections/connect', {
      data: { providerId: 'ollama', method: 'local_endpoint', endpointUrl },
    });
    expect(connectRes.ok()).toBe(true);
    const connected = (await connectRes.json()) as { ok: boolean; error?: string };
    expect(connected.ok, connected.error).toBe(true);

    // 1. Real REST + SSE + cancel + disk persistence lifecycle against live server/runManager.ts
    const startCancelRes = await request.post('/api/runs', {
      data: { prompt: 'SLOW_CANCEL_TEST long audit', mode: 'ask' },
    });
    expect(startCancelRes.ok()).toBe(true);
    const { run: cancelTarget } = (await startCancelRes.json()) as { ok: boolean; run: { id: string } };
    expect(cancelTarget.id).toMatch(/^run-[a-f0-9]+$/);
    await cancelInFlight;

    const streamAbort = new AbortController();
    const streamRes = await fetch(`http://127.0.0.1:${E2E_PORT}/api/runs/stream?id=${encodeURIComponent(cancelTarget.id)}`, {
      signal: streamAbort.signal,
    });
    expect(streamRes.status).toBe(200);
    expect(streamRes.headers.get('content-type')).toContain('text/event-stream');
    const reader = streamRes.body!.getReader();
    const decoder = new TextDecoder();
    let initialSse = '';
    while (!initialSse.includes('event: event')) {
      const { done, value } = await reader.read();
      if (done) break;
      initialSse += decoder.decode(value, { stream: true });
    }
    streamAbort.abort();
    expect(initialSse).toContain('event: snapshot');
    expect(initialSse).toContain(cancelTarget.id);

    const cancelRes = await request.post('/api/runs/cancel', { data: { id: cancelTarget.id } });
    expect(cancelRes.ok()).toBe(true);
    const cancelledPayload = (await cancelRes.json()) as { ok: boolean; run: { id: string; status: string } };
    expect(cancelledPayload.run.status).toBe('cancelled');
    await expect.poll(() => serverSideAborted).toBe(true);

    const detailCancelledRes = await request.get(`/api/runs/detail?id=${encodeURIComponent(cancelTarget.id)}`);
    expect(detailCancelledRes.ok()).toBe(true);
    const detailCancelled = (await detailCancelledRes.json()) as { run: { status: string; events: Array<{ type: string }> } };
    expect(detailCancelled.run.status).toBe('cancelled');
    expect(detailCancelled.run.events.some((ev) => ev.type === 'cancelled')).toBe(true);

    const cancelDiskPath = path.join(E2E_WORKSPACE, '.agent-hq', 'runs', `${cancelTarget.id}.json`);
    expect(fs.existsSync(cancelDiskPath)).toBe(true);
    expect(JSON.parse(fs.readFileSync(cancelDiskPath, 'utf8')).status).toBe('cancelled');

    // 2. Real UI Background runs launch -> mid-run page.reload() -> live SSE reconnect -> isolated worktree verify -> Apply changes
    await page.goto('/');
    await page.getByRole('button', { name: 'Toggle bottom panel (Ctrl+J)' }).click();
    await page.getByRole('tab', { name: 'Background runs' }).click();

    const tabPanel = page.getByTestId('server-runs-tab');
    await expect(tabPanel).toContainText('SLOW_CANCEL_TEST long audit');

    await tabPanel.getByRole('textbox', { name: 'Background run prompt' }).fill('Add subtract helper to src/math.ts');
    await tabPanel.getByRole('textbox', { name: 'Verify command' }).fill('git status');
    await tabPanel.getByRole('button', { name: 'Start run' }).click();

    await buildTaskInFlight;
    await expect(tabPanel.getByTestId('server-run-events')).toContainText('t1: Add subtract helper to src/math.ts');
    await expect(tabPanel.getByRole('button', { name: 'Cancel run' })).toBeVisible();

    const listMidRun = (await (await request.get('/api/runs')).json()) as {
      ok: boolean;
      runs: Array<{ id: string; prompt: string; status: string }>;
    };
    const activeBuild = listMidRun.runs.find((r) => r.prompt === 'Add subtract helper to src/math.ts');
    expect(activeBuild).toBeDefined();
    expect(activeBuild!.status).toBe('running');
    const buildDiskPath = path.join(E2E_WORKSPACE, '.agent-hq', 'runs', `${activeBuild!.id}.json`);
    expect(fs.existsSync(buildDiskPath)).toBe(true);

    // Reload browser mid-run while server/runManager.ts keeps running t1 in the background
    await page.reload();
    await expect(page.getByRole('tab', { name: 'Background runs' })).toHaveAttribute('aria-selected', 'true');
    await expect(tabPanel.getByTestId('server-run-events')).toContainText('t1: Add subtract helper to src/math.ts');
    await expect(tabPanel.getByRole('button', { name: 'Cancel run' })).toBeVisible();

    // Release in-flight task so server finishes staging, worktree verification, and completion over live SSE
    releaseBuildTask();

    await expect(tabPanel.getByTestId('server-run-events')).toContainText('git status (exit 0)');
    await expect(tabPanel.getByTestId('server-run-files')).toContainText('src/math.ts');
    await expect(tabPanel.getByText('verified', { exact: true }).first()).toBeVisible();

    // Worktree verification stayed isolated: main workspace src/math.ts is still untouched before Apply
    expect(fs.readFileSync(path.join(E2E_WORKSPACE, 'src', 'math.ts'), 'utf8')).not.toContain('subtract');

    await tabPanel.getByRole('button', { name: 'Apply changes' }).click();
    await expect(tabPanel.getByTestId('server-run-applied')).toContainText('Applied files: src/math.ts');
    expect(fs.readFileSync(path.join(E2E_WORKSPACE, 'src', 'math.ts'), 'utf8')).toContain('export const subtract = (a: number, b: number) => a - b;');

    const persistedBuild = JSON.parse(fs.readFileSync(buildDiskPath, 'utf8')) as { status: string; appliedFiles?: string[] };
    expect(persistedBuild.status).toBe('completed');
    expect(persistedBuild.appliedFiles).toEqual(['src/math.ts']);
    expect(errors).toEqual([]);
  } finally {
    releaseBuildTask();
    await request.post('/api/connections/disconnect', { data: { providerId: 'ollama' } }).catch(() => undefined);
    await request.delete('/api/runs/journal').catch(() => undefined);
    for (const sock of activeSockets) sock.destroy();
    await new Promise<void>((resolve) => ollamaServer.close(() => resolve()));
  }
});
