import { expect, test } from '@playwright/test';
import { E2E_WORKSPACE, resetFixtureWorkspace } from './fixture';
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
