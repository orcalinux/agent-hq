import { expect, test } from '@playwright/test';
import { resetFixtureWorkspace } from './fixture';
import { mockProvider } from './mocks';

const nav = (page: import('@playwright/test').Page, view: string) =>
  page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: view, exact: true }).click();

test.beforeEach(() => resetFixtureWorkspace());

test('pauses on mid-run internet drop with checkpoint and auto-resumes automatically once connection returns', async ({ page }) => {
  let injectNetworkDrop = true;
  let probeOnline = false;
  let chatCalls = 0;
  let trackingResumed = false;
  const resumedTasks: string[] = [];

  await mockProvider(page, 10);
  await page.route('**/api/network/probe', (route) =>
    route.fulfill({
      status: 200,
      json: {
        ok: true,
        online: probeOnline,
        checked: ['https://api.anthropic.com'],
        latencyMs: 5,
        ...(probeOnline ? {} : { error: 'getaddrinfo ENOTFOUND api.anthropic.com' }),
      },
    }),
  );
  await page.route('**/api/chat', (route) => {
    chatCalls += 1;
    const body = route.request().postDataJSON() as { system?: string; messages?: Array<{ content: string }> };
    const lastUser = body.messages?.[body.messages.length - 1]?.content ?? '';
    if (trackingResumed && !body.system?.includes('distill')) {
      const m = /Your task: (.+)/.exec(lastUser);
      if (m) resumedTasks.push(m[1]);
      else if (body.system?.includes('"verdict"')) resumedTasks.push('qa-review');
    }
    if (injectNetworkDrop && lastUser.includes('Your task: Document the changes')) {
      return route.fulfill({
        status: 200,
        headers: { 'content-type': 'text/event-stream' },
        body: `data: ${JSON.stringify({ type: 'error', message: 'Could not reach api.anthropic.com: getaddrinfo ENOTFOUND api.anthropic.com' })}\n\n`,
      });
    }
    return route.fallback();
  });

  await page.goto('/');
  await nav(page, 'Connections');
  await page.getByRole('tab', { name: 'Role defaults' }).click();
  await page.getByRole('button', { name: 'Fill empty roles' }).click();

  await nav(page, 'Workspace');
  await page.getByRole('tab', { name: 'Plan' }).click();
  await page.getByRole('textbox', { name: 'Message Sovereign' }).fill('Greet the user, add subtraction, and document both.');
  await page.getByRole('button', { name: 'Send' }).click();

  await expect(page.getByText(/Proposed plan/)).toBeVisible({ timeout: 15_000 });
  await page.getByRole('button', { name: 'Approve & run' }).click();

  // First two independent tasks succeed, then wave 2 hits the network drop and pauses with checkpoint
  await expect(page.getByText(/Auto-resuming automatically when online/)).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId('recovery-checkpoint')).toContainText('2/4 done');
  await expect(page.getByTestId('recovery-checkpoint')).toContainText('2 files preserved');
  await expect(page.getByRole('button', { name: 'Cancel auto-resume' })).toBeVisible();

  const callsAtPause = chatCalls;
  await page.waitForTimeout(1200);
  expect(chatCalls - callsAtPause).toBe(0);

  // Restore connectivity and fire browser online event -> resumes without user intervention
  trackingResumed = true;
  injectNetworkDrop = false;
  probeOnline = true;
  await page.evaluate(() => window.dispatchEvent(new Event('online')));

  await expect(page.getByText(/Run completed and approved by QA/)).toBeVisible({ timeout: 15_000 });
  // Only t3 ("Document the changes") and qa-review ran after resume (t1 and t2 were not repeated)
  expect(resumedTasks).toEqual(['Document the changes', 'qa-review']);
});

test('pauses cleanly when a run limit is hit, preserves checkpoint, and completes after raising limits', async ({ page }) => {
  await mockProvider(page, 10);

  await page.goto('/');
  await nav(page, 'Connections');
  await page.getByRole('tab', { name: 'Role defaults' }).click();
  await page.getByRole('button', { name: 'Fill empty roles' }).click();

  // Run sequentially (1 task at a time) with a 200-token cap so Task 1 finishes (150 tok) and Task 2 pauses at 300 tok
  await nav(page, 'Settings');
  await page.getByRole('tablist', { name: 'Tasks running at once' }).getByRole('tab', { name: '1', exact: true }).click();
  const tokensInput = page.getByRole('spinbutton', { name: /Tokens per run/ });
  await tokensInput.fill('200');
  await tokensInput.press('Enter');

  await nav(page, 'Workspace');
  await page.getByRole('tab', { name: 'Plan' }).click();
  await page.getByRole('textbox', { name: 'Message Sovereign' }).fill('Build greeting and subtract helper.');
  await page.getByRole('button', { name: 'Send' }).click();

  await expect(page.getByText(/Proposed plan/)).toBeVisible({ timeout: 15_000 });
  await page.getByRole('button', { name: 'Approve & run' }).click();

  await expect(page.getByText(/Paused by run limit:.*200 token limit/).first()).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId('recovery-checkpoint')).toContainText('1/4 done');
  await expect(page.getByRole('button', { name: 'Resume run' })).toBeVisible();

  // Jump straight to Run limits via Adjust limits button, remove limit, and resume cleanly
  await page.getByRole('button', { name: 'Adjust limits' }).click();
  const limitField = page.getByRole('spinbutton', { name: /Tokens per run/ });
  await expect(limitField).toBeVisible();
  await limitField.fill('');
  await limitField.press('Enter');

  await nav(page, 'Workspace');
  await page.getByRole('button', { name: 'Resume run' }).click();
  await expect(page.getByText(/Run completed and approved by QA/)).toBeVisible({ timeout: 15_000 });
});
