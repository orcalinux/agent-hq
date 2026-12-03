import { expect, test } from '@playwright/test';
import { resetFixtureWorkspace } from './fixture';
import { mockProvider, pick, trapErrors } from './mocks';

test.beforeEach(() => resetFixtureWorkspace());

test('chat-first workbench lifecycle, draft preservation, markdown links & diff mode', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = trapErrors(page);
  await mockProvider(page, 120);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');

  // 1. Starts Chat-first with workbench closed
  const chatLayoutBtn = page.getByRole('button', { name: 'Chat', exact: true });
  const codePanel = page.getByRole('region', { name: 'Code and diffs panel' });
  await expect(chatLayoutBtn).toHaveAttribute('aria-pressed', 'true');
  await expect(codePanel).toBeHidden();

  // 2. Toggle code panel opens Explorer when empty; Close clears explorer/bottom state
  const togglePanel = page.getByRole('button', { name: 'Toggle code panel' });
  await togglePanel.click();
  await expect(codePanel).toBeVisible();
  await expect(page.getByRole('tree', { name: 'Project files' })).toBeVisible();

  await page.getByRole('button', { name: 'Close code panel' }).click();
  await expect(codePanel).toBeHidden();
  await expect(page.getByRole('button', { name: 'Toggle explorer (Ctrl+B)' })).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByRole('button', { name: 'Toggle bottom panel (Ctrl+J)' })).toHaveAttribute('aria-pressed', 'false');

  // 3. Dragging workbench splitter resizes beyond responsive default; Reset restores default
  await togglePanel.click();
  const initialBox = await codePanel.boundingBox();
  const splitter = page.getByRole('separator', { name: 'Resize code panel' });
  const splBox = await splitter.boundingBox();
  expect(initialBox && splBox).toBeTruthy();
  await page.mouse.move(splBox!.x + splBox!.width / 2, splBox!.y + splBox!.height / 2);
  await page.mouse.down();
  await page.mouse.move(splBox!.x - 220, splBox!.y + splBox!.height / 2);
  await page.mouse.up();
  const resizedBox = await codePanel.boundingBox();
  expect(resizedBox!.width).toBeGreaterThan(initialBox!.width + 120);

  await page.getByRole('button', { name: 'Reset panel layout' }).click();
  await expect(codePanel).toBeHidden();

  // 4. Draft and attachment survive Chat <-> Code switches
  await page.getByRole('button', { name: 'Attach a project file' }).click();
  await page.getByRole('textbox', { name: 'Search files to attach' }).fill('README');
  await page.getByRole('button', { name: 'README.md', exact: true }).click();
  const composer = page.getByRole('textbox', { name: 'Message Sovereign' });
  await composer.fill('Keep my draft across layouts');

  await page.getByRole('button', { name: 'Code', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Message Sovereign' })).toHaveValue('Keep my draft across layouts');
  await expect(page.getByRole('button', { name: 'Remove README.md' })).toBeVisible();

  await page.getByRole('button', { name: 'Chat', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Message Sovereign' })).toHaveValue('Keep my draft across layouts');
  await expect(page.getByRole('button', { name: 'Remove README.md' })).toBeVisible();
  await page.getByRole('button', { name: 'Remove README.md' }).click();
  await composer.fill('');

  // 5. Markdown links handle ./ prefix, #L lines, :line:col, and bolded code
  await page.route('**/api/chat', async (route) => {
    const events = [
      { type: 'start', model: 'anthropic:mock-model', via: 'api_key' },
      { type: 'delta', text: 'Inspect **`README.md`**, `./src/greeting.ts`, and `src/math.ts#L1` or `src/greeting.ts:1:1`.' },
      { type: 'done', usage: { inputTokens: 10, outputTokens: 10 }, latencyMs: 5 },
    ];
    await route.fulfill({
      status: 200,
      headers: { 'content-type': 'text/event-stream' },
      body: events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join(''),
    });
  });
  await page.getByRole('tab', { name: 'Ask' }).click();
  await pick(page, 'Sovereign model', 'Mock Model');
  await composer.fill('Show paths');
  await page.getByRole('button', { name: 'Send' }).click();
  await page.getByRole('button', { name: 'README.md', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Editing README.md' })).toBeVisible();
  await page.getByRole('button', { name: 'src/math.ts#L1' }).click();
  await expect(page.getByRole('textbox', { name: 'Editing src/math.ts' })).toBeVisible();

  expect(errors).toEqual([]);
});

test('command palette accessibility/escape, deterministic settings-packs jump, and 1000px diff toolbar', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = trapErrors(page);
  await mockProvider(page, 100);
  await page.setViewportSize({ width: 1000, height: 760 });
  await page.goto('/');

  // Command palette: aria-activedescendant, empty results ArrowDown, Escape restores focus
  const composer = page.getByRole('textbox', { name: 'Message Sovereign' });
  await composer.focus();
  await page.keyboard.press('Control+k');
  const combo = page.getByRole('combobox', { name: 'Command' });
  await expect(combo).toBeFocused();
  await expect(combo).toHaveAttribute('aria-activedescendant', 'palette-item-0');

  await combo.fill('zzzz-nothing-matches-here');
  await expect(page.getByText('No matching commands')).toBeVisible();
  await combo.press('ArrowDown');
  await combo.press('ArrowUp');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Command palette' })).toBeHidden();
  await expect(composer).toBeFocused();

  // Deterministic Growth -> Modular packs jump
  const nav = page.getByRole('navigation', { name: 'Primary' });
  await nav.getByRole('button', { name: 'Growth', exact: true }).click();
  await page.getByRole('button', { name: 'Modular packs' }).click();
  const packsHeading = page.getByRole('heading', { name: 'Modular packs' });
  await expect(packsHeading).toBeVisible();
  await expect.poll(async () => (await packsHeading.boundingBox())?.y ?? 9999).toBeLessThan(650);

  // Proposal Diff stays in diff mode & Revert/Save remain unclipped at 1000px
  await nav.getByRole('button', { name: 'Workspace', exact: true }).click();
  await nav.getByRole('button', { name: 'Connections', exact: true }).click();
  await page.getByRole('tab', { name: 'Role defaults' }).click();
  await page.getByRole('button', { name: 'Fill empty roles' }).click();
  await nav.getByRole('button', { name: 'Workspace', exact: true }).click();

  await page.getByRole('tab', { name: 'Plan' }).click();
  await page.getByRole('textbox', { name: 'Message Sovereign' }).fill('Greet the user and add subtraction.');
  await page.getByRole('button', { name: 'Send' }).click();
  await page.getByRole('button', { name: 'Approve & run' }).click();
  await expect(page.getByText(/Run completed/)).toBeVisible({ timeout: 30_000 });

  await page.getByRole('button', { name: 'Diff' }).first().click();
  await expect(page.getByText('Saved file ↔ agent proposal')).toBeVisible();
  await page.getByRole('button', { name: 'Clear proposal' }).click();
  await expect(page.getByRole('textbox', { name: /^Editing (src\/math\.ts|src\/greeting\.ts)$/ })).toBeVisible();

  const revertBtn = page.getByRole('button', { name: 'Revert' });
  const saveBtn = page.getByRole('button', { name: 'Save', exact: true });
  const saveBox = await saveBtn.boundingBox();
  const revBox = await revertBtn.boundingBox();
  expect(saveBox && revBox).toBeTruthy();
  expect(saveBox!.x + saveBox!.width).toBeLessThanOrEqual(1000);
  expect(revBox!.x + revBox!.width).toBeLessThanOrEqual(1000);

  expect(errors).toEqual([]);
});

test('chat composer auto-grows to max height, scrolls cleanly, shrinks on clear, and keeps completion popover above', async ({ page }) => {
  const errors = trapErrors(page);
  await mockProvider(page, 100);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');

  const composer = page.getByRole('textbox', { name: 'Message Sovereign' });
  await expect(composer).toBeVisible();

  const initialBox = await composer.boundingBox();
  expect(initialBox).toBeTruthy();
  const initialH = initialBox!.height;
  expect(initialH).toBeGreaterThanOrEqual(48);
  expect(initialH).toBeLessThanOrEqual(68);

  const midLines = Array.from({ length: 5 }, (_, i) => `Line ${i + 1}`).join('\n');
  await composer.fill(midLines);
  const midBox = await composer.boundingBox();
  expect(midBox).toBeTruthy();
  expect(midBox!.height).toBeGreaterThan(initialH + 35);
  expect(midBox!.height).toBeLessThanOrEqual(225);
  const midMetrics = await composer.evaluate((el) => ({ scrollH: el.scrollHeight, clientH: el.clientHeight }));
  expect(midMetrics.scrollH).toBeLessThanOrEqual(midMetrics.clientH + 2);

  const longLines = Array.from({ length: 25 }, (_, i) => `Long prompt line ${i + 1} with detail`).join('\n');
  await composer.fill(longLines);
  const maxBox = await composer.boundingBox();
  expect(maxBox).toBeTruthy();
  expect(maxBox!.height).toBeLessThanOrEqual(225);
  expect(maxBox!.height).toBeGreaterThanOrEqual(200);

  const scrollMetrics = await composer.evaluate((el) => {
    const cs = getComputedStyle(el);
    el.scrollTop = el.scrollHeight;
    return {
      overflowY: cs.overflowY,
      scrollH: el.scrollHeight,
      clientH: el.clientHeight,
      scrollTop: el.scrollTop,
      docOverflowX: document.documentElement.scrollWidth - window.innerWidth,
      docOverflowY: document.documentElement.scrollHeight - window.innerHeight,
    };
  });
  expect(scrollMetrics.overflowY).toBe('auto');
  expect(scrollMetrics.scrollH).toBeGreaterThan(scrollMetrics.clientH + 50);
  expect(scrollMetrics.scrollTop).toBeGreaterThan(0);
  expect(scrollMetrics.docOverflowX).toBeLessThanOrEqual(0);
  expect(scrollMetrics.docOverflowY).toBeLessThanOrEqual(0);

  await composer.click();
  await composer.press('Control+End');
  await composer.press('Shift+Enter');
  await page.keyboard.type('@');
  const popover = page.getByTestId('chat-completions');
  await expect(popover).toBeVisible();
  const [popBox, areaBox] = await Promise.all([popover.boundingBox(), composer.boundingBox()]);
  expect(popBox && areaBox).toBeTruthy();
  expect(popBox!.y).toBeGreaterThanOrEqual(0);
  expect(popBox!.y + popBox!.height).toBeLessThanOrEqual(areaBox!.y + 2);

  await composer.press('Escape');
  await expect(popover).toBeHidden();
  await composer.fill('');
  const resetBox = await composer.boundingBox();
  expect(Math.abs(resetBox!.height - initialH)).toBeLessThanOrEqual(2);
  const resetScroll = await composer.evaluate((el) => el.scrollTop);
  expect(resetScroll).toBe(0);

  // Switch to Code layout and verify compact composer sizing
  await page.getByRole('button', { name: 'Code', exact: true }).click();
  const compactComposer = page.getByRole('textbox', { name: 'Message Sovereign' });
  await expect(compactComposer).toBeVisible();
  const wrapAttr = await compactComposer.evaluate((el) => el.parentElement?.getAttribute('data-compact'));
  expect(wrapAttr).toBe('true');

  const compactInitialBox = await compactComposer.boundingBox();
  expect(compactInitialBox!.height).toBeLessThanOrEqual(56);
  await compactComposer.fill(longLines);
  const compactMaxBox = await compactComposer.boundingBox();
  expect(compactMaxBox!.height).toBeLessThanOrEqual(176);

  expect(errors).toEqual([]);
});
