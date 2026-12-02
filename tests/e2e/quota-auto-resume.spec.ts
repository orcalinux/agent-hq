import { expect, test } from '@playwright/test';
import { resetFixtureWorkspace } from './fixture';
import { mockProvider } from './mocks';

const nav = (page: import('@playwright/test').Page, view: string) =>
  page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: view, exact: true }).click();

async function setupPausedQuotaRun(page: import('@playwright/test').Page) {
  let injectQuotaError = true;
  let chatCalls = 0;

  await mockProvider(page, 10);
  await page.route('**/api/chat', (route) => {
    chatCalls += 1;
    const body = route.request().postDataJSON() as { system?: string };
    if (injectQuotaError && !body.system?.includes('Mode: PLAN')) {
      return route.fulfill({
        status: 200,
        headers: { 'content-type': 'text/event-stream' },
        body: `data: ${JSON.stringify({ type: 'error', message: 'HTTP 429: usage limit reached. Retry after 3s' })}\n\n`,
      });
    }
    return route.fallback();
  });

  await page.goto('/');
  await nav(page, 'Connections');
  await page.getByRole('tab', { name: 'Role defaults' }).click();
  await page.getByRole('button', { name: 'Fill empty roles' }).click();

  await nav(page, 'Settings');
  await page.getByLabel(/Auto-resume paused runs when provider quota resets/).check();

  await nav(page, 'Workspace');
  await page.getByRole('tab', { name: 'Plan' }).click();
  await page.getByRole('textbox', { name: 'Message Sovereign' }).fill('Greet the user and add subtraction.');
  await page.getByRole('button', { name: 'Send' }).click();

  await expect(page.getByText(/Proposed plan/)).toBeVisible({ timeout: 15_000 });
  await page.getByRole('button', { name: 'Approve & run' }).click();

  await expect(page.getByText(/Auto-resuming in \d+s/)).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole('button', { name: 'Cancel auto-resume' })).toBeVisible();

  const callsAtPause = chatCalls;
  injectQuotaError = false;
  return {
    getCallsSincePause: () => chatCalls - callsAtPause,
  };
}

test.beforeEach(() => resetFixtureWorkspace());

test('auto-resumes a quota-paused run after the reset window without firing early', async ({ page }) => {
  const tracker = await setupPausedQuotaRun(page);

  // Confirm no premature /api/chat calls happen while still inside the cooldown window.
  await page.waitForTimeout(1200);
  expect(tracker.getCallsSincePause()).toBe(0);

  await expect(page.getByText(/Run completed and approved by QA/)).toBeVisible({ timeout: 20_000 });
  expect(tracker.getCallsSincePause()).toBeGreaterThan(0);
});

test('cancelling auto-resume prevents the timer from resuming automatically after reset', async ({ page }) => {
  const tracker = await setupPausedQuotaRun(page);

  await page.getByRole('button', { name: 'Cancel auto-resume' }).click();
  await expect(page.getByRole('button', { name: 'Auto-resume at reset' })).toBeVisible();

  // Wait past the 3s quota reset window and confirm no automatic call ran.
  await page.waitForTimeout(3800);
  expect(tracker.getCallsSincePause()).toBe(0);
});
