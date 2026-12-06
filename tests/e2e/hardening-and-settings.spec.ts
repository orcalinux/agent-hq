import fs from 'node:fs';
import { expect, test } from '@playwright/test';
import { resetFixtureWorkspace } from './fixture';
import { mockProvider, pick, trapErrors } from './mocks';

test.beforeEach(() => resetFixtureWorkspace());

test('Settings profile export and import round-trip without exposing API keys', async ({ page }, testInfo) => {
  const errors = trapErrors(page);
  await mockProvider(page, 60);
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto('/');

  await page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('button', { name: 'Data', exact: true }).click();

  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export settings', exact: true }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe('agent-hq-profile.json');

  const downloadPath = testInfo.outputPath('exported-profile.json');
  await download.saveAs(downloadPath);
  const exportedRaw = fs.readFileSync(downloadPath, 'utf8');
  const exported = JSON.parse(exportedRaw) as Record<string, unknown>;
  expect(exported.schemaVersion).toBe(1);
  expect(exportedRaw).not.toContain('apiKey');
  expect(Array.isArray(exported.failoverOrder)).toBe(true);

  const modified = {
    ...exported,
    maxParallel: 5,
    maxTransientRetries: 3,
    failoverOrder: ['deepseek', 'anthropic', 'openai', 'google', 'openrouter', 'magpie', 'ollama'],
  };
  const modifiedPath = testInfo.outputPath('modified-profile.json');
  fs.writeFileSync(modifiedPath, JSON.stringify(modified));
  await page.locator('input[aria-label="Import settings file"]').setInputFiles(modifiedPath);
  await expect(page.getByRole('status').filter({ hasText: /Imported \d+ settings/ })).toBeVisible();

  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('agent-hq.state')!).state);
  expect(stored.maxParallel).toBe(5);
  expect(stored.maxTransientRetries).toBe(3);
  expect(stored.failoverOrder[0]).toBe('deepseek');

  // Unsafe __proto__ payload is rejected with an accessible alert without corrupting state
  const unsafePath = testInfo.outputPath('unsafe-profile.json');
  fs.writeFileSync(unsafePath, '{"schemaVersion":1,"__proto__":{"pwned":true}}');
  await page.locator('input[aria-label="Import settings file"]').setInputFiles(unsafePath);
  await expect(page.getByRole('alert')).toContainText(/unsafe prototype/i);

  expect(errors).toEqual([]);
});

test('Failover priority reordering, transient retry setting, and notification prefs persist across reload', async ({ page }) => {
  const errors = trapErrors(page);
  await mockProvider(page, 60);
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto('/');

  await page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('button', { name: 'Models and routing', exact: true }).click();

  const list = page.getByRole('list', { name: 'Failover provider priority' });
  await expect(list).toBeVisible();
  const moveDeepSeekUp = page.getByRole('button', { name: 'Move DeepSeek up', exact: true });
  await moveDeepSeekUp.click();
  await moveDeepSeekUp.click();
  await moveDeepSeekUp.click();
  await expect(list.locator('li').first()).toContainText('DeepSeek');

  await page.getByRole('tablist', { name: 'Retries on temporary errors' }).getByRole('tab', { name: '3', exact: true }).click();

  await page.getByRole('button', { name: 'Notifications', exact: true }).click();
  const chimeCheckbox = page.getByRole('checkbox', { name: 'Play subtle sound chime' });
  await expect(chimeCheckbox).not.toBeChecked();
  await chimeCheckbox.check();
  await expect(chimeCheckbox).toBeChecked();
  await page.getByRole('button', { name: 'Test chime', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: /chime/i })).toBeVisible();

  await page.reload();
  await page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'Settings', exact: true }).click();
  await expect(page.getByRole('list', { name: 'Failover provider priority' }).locator('li').first()).toContainText('DeepSeek');
  await expect(page.getByRole('tablist', { name: 'Retries on temporary errors' }).getByRole('tab', { name: '3', exact: true })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('checkbox', { name: 'Play subtle sound chime' })).toBeChecked();

  await page.getByRole('button', { name: 'Reset order', exact: true }).click();
  await expect(page.getByRole('list', { name: 'Failover provider priority' }).locator('li').first()).toContainText('Anthropic');

  expect(errors).toEqual([]);
});

test('DeepSeek HTTP 402 automatically fails over to Anthropic in Ask mode', async ({ page }) => {
  const errors = trapErrors(page);
  await mockProvider(page, 60);

  const providers = [
    {
      id: 'deepseek',
      name: 'DeepSeek',
      methods: ['api_key'],
      envVars: ['DEEPSEEK_API_KEY'],
      envKeyPresent: false,
      docsUrl: 'https://platform.deepseek.com/api_keys',
      notes: '',
      connection: { method: 'api_key', connectedAt: new Date().toISOString(), maskedKey: 'sk-d••••test' },
      models: [
        { ref: 'deepseek:deepseek-chat', providerId: 'deepseek', id: 'deepseek-chat', name: 'DeepSeek Chat', via: 'api_key', capabilities: ['chat'] },
      ],
    },
    {
      id: 'anthropic',
      name: 'Anthropic',
      methods: ['api_key'],
      envVars: ['ANTHROPIC_API_KEY'],
      envKeyPresent: false,
      docsUrl: 'https://docs.anthropic.com',
      notes: '',
      connection: { method: 'api_key', connectedAt: new Date().toISOString(), maskedKey: 'sk-a••••test' },
      models: [
        { ref: 'anthropic:mock-model', providerId: 'anthropic', id: 'mock-model', name: 'Mock Model', via: 'api_key', capabilities: ['chat'] },
      ],
    },
  ];
  await page.unroute('**/api/connections');
  await page.route('**/api/connections', (route) => route.fulfill({ json: { ok: true, providers } }));

  const seenModels: string[] = [];
  await page.unroute('**/api/chat');
  await page.route('**/api/chat', async (route) => {
    const body = route.request().postDataJSON() as { model: string };
    seenModels.push(body.model);
    if (body.model.startsWith('deepseek:')) {
      await route.fulfill({
        status: 200,
        headers: { 'content-type': 'text/event-stream' },
        body: `data: ${JSON.stringify({ type: 'error', message: 'HTTP 402: Insufficient balance or payment required' })}\n\n`,
      });
      return;
    }
    const events = [
      { type: 'start', model: body.model, via: 'api_key' },
      { type: 'delta', text: 'Recovered via Anthropic failover cleanly.' },
      { type: 'done', usage: { inputTokens: 20, outputTokens: 12 }, latencyMs: 5 },
    ];
    await route.fulfill({
      status: 200,
      headers: { 'content-type': 'text/event-stream' },
      body: events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join(''),
    });
  });

  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');
  await page.getByRole('tab', { name: 'Ask' }).click();
  await pick(page, 'Sovereign model', 'DeepSeek Chat');

  const composer = page.getByRole('textbox', { name: 'Message Sovereign' });
  await composer.fill('Verify automatic failover');
  await page.getByRole('button', { name: 'Send' }).click();

  await expect(page.getByText('Recovered via Anthropic failover cleanly.')).toBeVisible();
  expect(seenModels).toEqual(['deepseek:deepseek-chat', 'anthropic:mock-model']);
  expect(errors).toEqual([]);
});

test('supports Arabic RTL input in composer and keyboard view navigation across landmarks', async ({ page }) => {
  const errors = trapErrors(page);
  await mockProvider(page, 60);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');

  const composer = page.getByRole('textbox', { name: 'Message Sovereign' });
  await composer.fill('مرحبا فريق العمل، ابدأ مراجعة المشروع الآن');
  await expect(composer).toHaveAttribute('dir', 'auto');

  const shortcuts: Array<[string, string]> = [
    ['Alt+1', 'workspace'],
    ['Alt+2', 'agents'],
    ['Alt+3', 'tasks'],
    ['Alt+4', 'reports'],
    ['Alt+5', 'connections'],
    ['Alt+6', 'growth'],
  ];
  for (const [key, landmark] of shortcuts) {
    await page.keyboard.press(key);
    await expect(page.getByRole('main')).toHaveAttribute('aria-label', landmark);
  }
  expect(errors).toEqual([]);
});
