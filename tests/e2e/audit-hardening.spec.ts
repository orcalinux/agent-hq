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

test('borderless composer dock, embedded bilingual defaults, font scaling, system fonts, and Nerd Fonts installer', async ({ page }) => {
  const errors = trapErrors(page);
  await mockProvider(page, 100);

  const installCalls: Array<{ id: string; scope?: string }> = [];
  let installedFonts: Array<{
    id: string;
    family: string;
    label: string;
    scope?: 'app' | 'system';
    systemPath?: string;
    installedAt: string;
    files: Array<{ style: 'normal' | 'italic'; weight: '400' | '500' | '700'; filename: string; format: 'truetype'; url: string }>;
  }> = [];

  await page.route('**/api/fonts**', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.pathname === '/api/fonts/file') {
      const tinyTtf = Buffer.concat([Buffer.from([0x00, 0x01, 0x00, 0x00]), Buffer.alloc(64)]);
      await route.fulfill({ status: 200, headers: { 'content-type': 'font/ttf' }, body: tinyTtf });
      return;
    }
    if (url.pathname === '/api/fonts/install' && req.method() === 'POST') {
      const payload = (req.postDataJSON() ?? {}) as { id?: string; scope?: 'app' | 'system' };
      const id = payload.id || 'fira-code-nf';
      const scope = payload.scope === 'system' ? 'system' : 'app';
      installCalls.push({ id, scope });
      const rec = {
        id,
        family: id === 'jetbrains-mono-nf' ? 'JetBrainsMono Nerd Font' : 'FiraCode Nerd Font',
        label: id === 'jetbrains-mono-nf' ? 'JetBrainsMono Nerd Font' : 'FiraCode Nerd Font',
        scope,
        ...(scope === 'system' ? { systemPath: `~/.local/share/fonts/agent-hq/${id}` } : {}),
        installedAt: new Date().toISOString(),
        files: [
          {
            style: 'normal' as const,
            weight: '400' as const,
            filename: 'FiraCodeNerdFont-Regular.ttf',
            format: 'truetype' as const,
            url: `/api/fonts/file?id=${id}&file=FiraCodeNerdFont-Regular.ttf`,
          },
        ],
      };
      installedFonts = [...installedFonts.filter((x) => x.id !== rec.id), rec];
      await route.fulfill({ status: 200, json: { ok: true, font: rec } });
      return;
    }
    if (url.pathname === '/api/fonts' && req.method() === 'DELETE') {
      const id = url.searchParams.get('id');
      installedFonts = installedFonts.filter((f) => f.id !== id);
      await route.fulfill({ status: 200, json: { ok: true, id } });
      return;
    }
    await route.fulfill({
      status: 200,
      json: {
        ok: true,
        embedded: [
          { id: 'ibm-plex-sans-arabic', family: 'IBM Plex Sans Arabic', label: 'IBM Plex Sans Arabic (Default · AR/EN)', kind: 'ui' },
          { id: 'jetbrains-mono', family: 'JetBrains Mono', label: 'JetBrains Mono (Default · Code & Terminal)', kind: 'mono' },
        ],
        catalog: [
          {
            id: 'jetbrains-mono-nf',
            family: 'JetBrainsMono Nerd Font',
            label: 'JetBrainsMono Nerd Font',
            description: 'Already on system test entry.',
            ligatures: true,
            approxSizeMb: 5.2,
          },
          {
            id: 'fira-code-nf',
            family: 'FiraCode Nerd Font',
            label: 'FiraCode Nerd Font',
            description: 'Programming ligatures and glyphs.',
            ligatures: true,
            approxSizeMb: 4.8,
          },
        ],
        installed: installedFonts,
        system: [
          { family: 'Cairo', mono: false, nerd: false },
          { family: 'DejaVu Sans Mono', mono: true, nerd: false },
          { family: 'JetBrainsMono Nerd Font', mono: true, nerd: true },
        ],
        systemInstallDir: '~/.local/share/fonts/agent-hq',
      },
    });
  });

  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');

  // 1. Borderless main composer dock & embedded bilingual/monospace defaults
  const composer = page.getByRole('textbox', { name: 'Message Sovereign' });
  await expect(composer).toBeVisible();
  const initialTypo = await composer.evaluate((el) => {
    const dock = el.closest('.shrink-0');
    const rootStyle = getComputedStyle(document.documentElement);
    return {
      dockBorderTop: dock ? getComputedStyle(dock).borderTopWidth : null,
      sansVar: rootStyle.getPropertyValue('--ahq-font-sans'),
      monoVar: rootStyle.getPropertyValue('--ahq-font-mono'),
      uiScaledAttr: document.documentElement.getAttribute('data-ui-scaled'),
    };
  });
  expect(initialTypo.dockBorderTop).toBe('0px');
  expect(initialTypo.sansVar).toContain('IBM Plex Sans Arabic');
  expect(initialTypo.monoVar).toContain('JetBrains Mono');
  expect(initialTypo.uiScaledAttr).toBeNull();

  // 2. Navigate to Settings -> Appearance and customize font sizes, system font, and Nerd Font scopes
  await page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('navigation', { name: 'Settings sections' }).getByRole('button', { name: 'Appearance', exact: true }).click();

  const incUi = page.getByRole('button', { name: 'Increase application font size' });
  for (let i = 0; i < 4; i++) await incUi.click();
  await expect(page.getByText('15px', { exact: true })).toBeVisible();

  const incMono = page.getByRole('button', { name: 'Increase terminal font size' });
  for (let i = 0; i < 4; i++) await incMono.click();
  await expect(page.getByText('14.5px', { exact: true })).toBeVisible();

  await page.getByLabel('Application font family').click();
  await page.getByRole('option', { name: 'Cairo', exact: true }).click();

  // OS-installed Nerd Font shows "On system" badge & immediate Use in Terminal without downloading
  const sysCard = page.locator('[data-nerd-font-card="jetbrains-mono-nf"]');
  await expect(sysCard.getByText('On system', { exact: true })).toBeVisible();
  await expect(sysCard.getByRole('button', { name: 'Use in Terminal', exact: true })).toBeVisible();

  // Toggle System destination shows OS user fonts path note, then return to Agent HQ only
  await page.getByRole('tab', { name: 'System (all apps)', exact: true }).click();
  await expect(page.getByText('~/.local/share/fonts/agent-hq')).toBeVisible();
  await page.getByRole('tab', { name: 'Agent HQ only', exact: true }).click();

  // Install Nerd Font in app-only scope, promote to System, then activate in Terminal & Code
  const firaCard = page.locator('[data-nerd-font-card="fira-code-nf"]');
  await firaCard.getByRole('button', { name: 'Install in app', exact: true }).click();
  await expect(firaCard.getByText('App only', { exact: true })).toBeVisible();
  await firaCard.getByRole('button', { name: 'Add to system', exact: true }).click();
  await expect(firaCard.getByText('System', { exact: true })).toBeVisible();
  expect(installCalls).toEqual([
    { id: 'fira-code-nf', scope: 'app' },
    { id: 'fira-code-nf', scope: 'system' },
  ]);

  await firaCard.getByRole('button', { name: 'Use in Terminal', exact: true }).click();
  await expect(firaCard.getByRole('button', { name: 'Selected in Terminal', exact: true })).toBeVisible();

  const styleCss = await page.evaluate(() => document.getElementById('ahq-installed-fonts')?.textContent ?? '');
  expect(styleCss).toContain('FiraCode Nerd Font');

  // 3. Verify live scaling in Workspace chat & EditorPane, plus persistence across reload
  await page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'Workspace', exact: true }).click();
  await expect(composer).toBeVisible();
  const scaledFontPx = await composer.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  expect(scaledFontPx).toBeGreaterThan(15);

  await page.getByRole('button', { name: /Toggle explorer/ }).click();
  await page.getByRole('treeitem', { name: 'README.md', exact: true }).click();
  const editor = page.getByRole('textbox', { name: 'Editing README.md' });
  await expect(editor).toBeVisible();
  const editorFontPx = await editor.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  expect(editorFontPx).toBe(14.5);

  await page.reload();
  const persisted = await page.evaluate(() => {
    const cs = getComputedStyle(document.documentElement);
    return {
      scaled: document.documentElement.getAttribute('data-ui-scaled'),
      monoSize: cs.getPropertyValue('--ahq-mono-font-size').trim(),
      sans: cs.getPropertyValue('--ahq-font-sans'),
      mono: cs.getPropertyValue('--ahq-font-mono'),
    };
  });
  expect(persisted.scaled).toBe('true');
  expect(persisted.monoSize).toBe('14.5px');
  expect(persisted.sans).toContain('Cairo');
  expect(persisted.mono).toContain('FiraCode Nerd Font');

  // 4. Reset fonts restores defaults cleanly
  await page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('navigation', { name: 'Settings sections' }).getByRole('button', { name: 'Appearance', exact: true }).click();
  await page.getByRole('button', { name: 'Reset fonts', exact: true }).click();
  const reset = await page.evaluate(() => ({
    scaled: document.documentElement.getAttribute('data-ui-scaled'),
    monoSize: getComputedStyle(document.documentElement).getPropertyValue('--ahq-mono-font-size').trim(),
  }));
  expect(reset.scaled).toBeNull();
  expect(reset.monoSize).toBe('12.5px');

  expect(errors).toEqual([]);
});

test('model ranking and connections tables stay bounded with 2D scrollbars, sticky headers, and filtering', async ({ page }) => {
  const errors = trapErrors(page);
  await mockProvider(page, 100);

  const mk = (providerId: string, id: string, name: string) => ({
    ref: `${providerId}:api:${id}`,
    providerId,
    id: `api:${id}`,
    name,
    via: 'api_key',
    capabilities: ['chat', 'code', 'reasoning'],
    contextWindow: 256_000,
    pricing: { inputPerM: 1.5, outputPerM: 6, source: 'provider' },
    selectable: true,
  });

  const manyModels = [
    ...Array.from({ length: 15 }, (_, i) => mk('openai', `gpt-5-${i + 1}`, `GPT-5.${i + 1} Reasoning Preview Edition`)),
    ...Array.from({ length: 10 }, (_, i) => mk('anthropic', `claude-4-${i + 1}`, `Claude 4.${i + 1} Enterprise Long Name`)),
    mk('openai', 'kimi-code-2-5', 'Kimi Code 2.5 Extended Reasoning & Agentic Refactor Engine'),
    ...Array.from({ length: 4 }, (_, i) => mk('anthropic', `claude-haiku-next-${i + 1}`, `Claude Haiku Next ${i + 1}`)),
  ];

  const baseConn = {
    methods: ['api_key'],
    envVars: [],
    envKeyPresent: false,
    docsUrl: 'https://example.invalid',
    notes: '',
    connection: { method: 'api_key', connectedAt: new Date().toISOString() },
  };
  await page.route('**/api/connections', (route) =>
    route.fulfill({
      json: {
        ok: true,
        providers: [
          { ...baseConn, id: 'openai', name: 'OpenAI', models: manyModels.filter((m) => m.providerId === 'openai') },
          { ...baseConn, id: 'anthropic', name: 'Anthropic', models: manyModels.filter((m) => m.providerId === 'anthropic') },
        ],
      },
    }),
  );

  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');

  // 1. Settings -> Models and routing
  await page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'Settings', exact: true }).click();
  const modelsSection = page.locator('#settings-models');
  await expect(modelsSection.getByText('30 models', { exact: true })).toBeVisible();

  const rankingRegion = modelsSection.getByRole('region', { name: 'Model ranking table' });
  await expect(rankingRegion).toBeVisible();
  await expect(rankingRegion.getByText('Kimi Code 2.5', { exact: false })).toBeAttached();

  const verticalMetrics = await rankingRegion.evaluate((el) => {
    el.scrollTop = 220;
    const th = el.querySelector('thead th') as HTMLElement;
    const wrapRect = el.getBoundingClientRect();
    const thRect = th.getBoundingClientRect();
    return {
      clientHeight: el.clientHeight,
      scrollHeight: el.scrollHeight,
      scrollTop: el.scrollTop,
      stickyDelta: Math.abs(thRect.top - wrapRect.top),
    };
  });
  expect(verticalMetrics.clientHeight).toBeLessThanOrEqual(400);
  expect(verticalMetrics.scrollHeight).toBeGreaterThan(verticalMetrics.clientHeight);
  expect(verticalMetrics.scrollTop).toBeGreaterThan(100);
  expect(verticalMetrics.stickyDelta).toBeLessThanOrEqual(4);

  // Horizontal scroll check at narrower width
  await page.setViewportSize({ width: 760, height: 800 });
  const horizontalMetrics = await rankingRegion.evaluate((el) => {
    el.scrollLeft = 180;
    return {
      clientWidth: el.clientWidth,
      scrollWidth: el.scrollWidth,
      scrollLeft: el.scrollLeft,
    };
  });
  expect(horizontalMetrics.scrollWidth).toBeGreaterThan(horizontalMetrics.clientWidth);
  expect(horizontalMetrics.scrollLeft).toBeGreaterThan(80);

  // Filter ranking table by Kimi Code
  await page.setViewportSize({ width: 1280, height: 800 });
  await modelsSection.getByRole('textbox', { name: 'Search model ranking' }).fill('Kimi Code');
  await expect(modelsSection.getByText('1 of 30 models', { exact: true })).toBeVisible();
  await expect(rankingRegion.getByText('Kimi Code 2.5', { exact: false })).toBeVisible();
  await expect(rankingRegion.getByText('GPT-5.1')).toHaveCount(0);

  // 2. Connections -> Models
  await page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'Connections', exact: true }).click();
  await page.getByRole('tab', { name: 'Models', exact: true }).click();
  await expect(page.getByText('30 models', { exact: true })).toBeVisible();

  const connRegion = page.getByRole('region', { name: 'Connected models table' });
  await expect(connRegion).toBeVisible();
  const connMetrics = await connRegion.evaluate((el) => {
    el.scrollTop = 220;
    const th = el.querySelector('thead th') as HTMLElement;
    const wrapRect = el.getBoundingClientRect();
    const thRect = th.getBoundingClientRect();
    return {
      clientHeight: el.clientHeight,
      scrollHeight: el.scrollHeight,
      scrollTop: el.scrollTop,
      stickyDelta: Math.abs(thRect.top - wrapRect.top),
    };
  });
  expect(connMetrics.clientHeight).toBeGreaterThan(520);
  expect(connMetrics.clientHeight).toBeLessThan(740);
  expect(connMetrics.scrollHeight).toBeGreaterThan(connMetrics.clientHeight);
  expect(connMetrics.scrollTop).toBeGreaterThan(100);
  expect(connMetrics.stickyDelta).toBeLessThanOrEqual(4);

  // Verify tall desktop windows expand the Connections -> Models table dynamically
  await page.setViewportSize({ width: 1280, height: 1080 });
  const tallHeight = await connRegion.evaluate((el) => el.clientHeight);
  expect(tallHeight).toBeGreaterThan(740);
  expect(tallHeight).toBeLessThan(1020);
  await page.setViewportSize({ width: 1280, height: 800 });

  // Provider filter tabs & text search compose cleanly
  const providerFilter = page.getByRole('tablist', { name: 'Filter by provider' });
  await expect(providerFilter).toBeVisible();
  await providerFilter.getByRole('tab', { name: 'Anthropic', exact: true }).click();
  await expect(page.getByText(/\d+ of 30 models/)).toBeVisible();
  await providerFilter.getByRole('tab', { name: 'All', exact: true }).click();

  await page.getByRole('textbox', { name: 'Filter models' }).fill('Kimi Code');
  await expect(page.getByText('1 of 30 models', { exact: true })).toBeVisible();
  await expect(connRegion.getByText('Kimi Code 2.5', { exact: false })).toBeVisible();

  expect(errors).toEqual([]);
});

test('settings scrollspy visits short bottom sections without skipping and keeps clicked bottom sections active', async ({ page }) => {
  const errors = trapErrors(page);
  await mockProvider(page, 100);
  await page.route('**/api/agent-updates**', (route) =>
    route.fulfill({ status: 200, json: { ok: true, checkedAt: new Date().toISOString(), agents: [] } }),
  );
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');

  await page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'Settings', exact: true }).click();
  const nav = page.getByRole('navigation', { name: 'Settings sections' });
  await expect(nav).toBeVisible();
  await expect(page.locator('#settings-appearance [data-nerd-font-card]').first()).toBeVisible();
  await page.waitForTimeout(150);

  const visited: string[] = [];
  let y = 0;
  let reachedEnd = false;
  while (!reachedEnd) {
    const step = await page.evaluate((requestedY) => {
      return new Promise<{ activeTitle: string | null; atEnd: boolean; maxScroll: number }>((resolve) => {
        const scroller = document.querySelector<HTMLElement>('[data-settings-scroll]');
        if (!scroller) return resolve({ activeTitle: null, atEnd: true, maxScroll: 0 });
        const maxScroll = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
        const targetY = Math.min(requestedY, maxScroll);
        scroller.scrollTop = targetY;
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            const btn = document.querySelector<HTMLButtonElement>('nav[aria-label="Settings sections"] button[aria-current="true"]');
            resolve({
              activeTitle: btn?.textContent?.trim() ?? null,
              atEnd: targetY >= maxScroll,
              maxScroll,
            });
          });
        });
      });
    }, y);
    expect(step.maxScroll).toBeGreaterThan(200);
    if (step.activeTitle && visited[visited.length - 1] !== step.activeTitle) {
      visited.push(step.activeTitle);
    }
    reachedEnd = step.atEnd;
    y += 40;
  }

  for (const label of ['Updates', 'QA verification', 'Notifications', 'Data', 'Keyboard shortcuts']) {
    expect(visited).toContain(label);
  }
  const qaIdx = visited.indexOf('QA verification');
  const notifIdx = visited.indexOf('Notifications');
  const dataIdx = visited.indexOf('Data');
  const shortcutsIdx = visited.indexOf('Keyboard shortcuts');
  expect(qaIdx).toBeLessThan(notifIdx);
  expect(notifIdx).toBeLessThan(dataIdx);
  expect(dataIdx).toBeLessThan(shortcutsIdx);

  // Clicking short bottom sections keeps them highlighted and visible after scroll settles
  await nav.getByRole('button', { name: 'Notifications', exact: true }).click();
  await page.waitForTimeout(450);
  await expect(nav.getByRole('button', { name: 'Notifications', exact: true })).toHaveAttribute('aria-current', 'true');
  const notifVisible = await page.evaluate(() => {
    const scroller = document.querySelector<HTMLElement>('[data-settings-scroll]')!;
    const card = document.getElementById('settings-notifications')!;
    const sr = scroller.getBoundingClientRect();
    const cr = card.getBoundingClientRect();
    return cr.top >= sr.top - 4 && cr.top < sr.bottom - 32;
  });
  expect(notifVisible).toBe(true);

  await nav.getByRole('button', { name: 'Data', exact: true }).click();
  await page.waitForTimeout(450);
  await expect(nav.getByRole('button', { name: 'Data', exact: true })).toHaveAttribute('aria-current', 'true');
  const dataVisible = await page.evaluate(() => {
    const scroller = document.querySelector<HTMLElement>('[data-settings-scroll]')!;
    const card = document.getElementById('settings-data')!;
    const sr = scroller.getBoundingClientRect();
    const cr = card.getBoundingClientRect();
    return cr.top >= sr.top - 4 && cr.top < sr.bottom - 32;
  });
  expect(dataVisible).toBe(true);

  expect(errors).toEqual([]);
});

test('office view prevents speech bubbles and name pills from overlapping when adjacent agents work in parallel', async ({ page }) => {
  const errors = trapErrors(page);
  await mockProvider(page, 250);

  const parallelPlan = {
    summary: 'Parallel tasks for adjacent seated agents.',
    tasks: [
      {
        id: 't1',
        title: 'Implementing responsive checkout UI & state synchronization',
        description: 'Frontend task.',
        stage: 'implementation',
        agentId: 'agent-frontend',
        priority: 'high',
        dependsOn: [],
      },
      {
        id: 't2',
        title: 'جاري تحديث مسارات الواجهة البرمجية وفحص الاتصال الآن',
        description: 'Backend task.',
        stage: 'implementation',
        agentId: 'agent-backend',
        priority: 'high',
        dependsOn: [],
      },
      {
        id: 't3',
        title: 'Writing unit tests and verifying edge cases for form validation',
        description: 'Intern 1 task.',
        stage: 'implementation',
        agentId: 'agent-intern-1',
        priority: 'medium',
        dependsOn: [],
      },
      {
        id: 't4',
        title: 'Benchmarking bundle chunks and auditing accessibility attributes',
        description: 'Intern 2 task.',
        stage: 'implementation',
        agentId: 'agent-intern-2',
        priority: 'medium',
        dependsOn: [],
      },
    ],
  };

  await page.route('**/api/chat', async (route) => {
    const body = route.request().postDataJSON() as { system: string };
    let reply: string;
    if (body.system.includes('Mode: PLAN')) {
      reply = JSON.stringify(parallelPlan);
    } else if (body.system.includes('"verdict"')) {
      reply = JSON.stringify({ verdict: 'approve', summary: 'All parallel checks passed.', issues: [] });
    } else {
      await new Promise((r) => setTimeout(r, 250));
      reply = 'Done.\n```ts path=src/ok.ts\nexport const ok = true;\n```';
    }
    const events = [
      { type: 'start', model: 'anthropic:mock-model', via: 'api_key' },
      { type: 'delta', text: reply },
      { type: 'done', usage: { inputTokens: 50, outputTokens: 25 }, latencyMs: 5 },
    ];
    await route.fulfill({
      status: 200,
      headers: { 'content-type': 'text/event-stream' },
      body: events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join(''),
    });
  });

  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');

  await page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'Connections', exact: true }).click();
  await page.getByRole('tab', { name: 'Role defaults' }).click();
  await page.getByRole('button', { name: 'Fill empty roles' }).click();
  await page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'Workspace', exact: true }).click();

  await page.getByRole('tab', { name: 'Plan' }).click();
  await pick(page, 'Team strategy', 'Only use my existing agents');
  await page.getByRole('textbox', { name: 'Message Sovereign' }).fill('Run four parallel tasks in the office.');
  await page.getByRole('button', { name: 'Send' }).click();

  await expect(page.getByText('Proposed plan · 4 tasks')).toBeVisible();
  await page.getByRole('button', { name: 'Approve & run' }).click();

  await page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'Agents', exact: true }).click();
  await page.getByRole('tab', { name: 'Office', exact: true }).click();

  for (const id of ['agent-frontend', 'agent-backend', 'agent-intern-1', 'agent-intern-2']) {
    await expect(page.locator(`[data-office-bubble="${id}"]`)).toBeVisible({ timeout: 15_000 });
  }
  // Allow CSS left/top transition & ResizeObserver pass to settle before reading bounding boxes
  await page.waitForTimeout(300);

  const layoutCheck = await page.evaluate(() => {
    const planEl = document.querySelector<SVGElement>('svg[aria-label="Office floor plan"]');
    const planRect = planEl?.getBoundingClientRect();
    const readBoxes = (selector: string) =>
      [...document.querySelectorAll<HTMLElement>(selector)].map((el) => {
        const r = el.getBoundingClientRect();
        return {
          id: el.getAttribute('data-office-bubble') ?? el.getAttribute('data-agent-pill') ?? '',
          left: r.left,
          right: r.right,
          top: r.top,
          bottom: r.bottom,
        };
      });

    const findOverlaps = (boxes: ReturnType<typeof readBoxes>) => {
      const hits: Array<[string, string]> = [];
      for (let i = 0; i < boxes.length; i++) {
        const a = boxes[i];
        for (let j = i + 1; j < boxes.length; j++) {
          const b = boxes[j];
          const overlapX = a.left < b.right - 0.5 && a.right > b.left + 0.5;
          const overlapY = a.top < b.bottom - 0.5 && a.bottom > b.top + 0.5;
          if (overlapX && overlapY) hits.push([a.id, b.id]);
        }
      }
      return hits;
    };

    const bubbles = readBoxes('[data-office-bubble]');
    const pills = readBoxes('[data-agent-pill]');
    const outOfBounds = planRect
      ? bubbles
          .filter(
            (b) =>
              b.left < planRect.left - 1
              || b.right > planRect.right + 1
              || b.top < planRect.top - 1
              || b.bottom > planRect.bottom + 1,
          )
          .map((b) => b.id)
      : ['missing-floor-plan'];

    return {
      bubbleCount: bubbles.length,
      pillCount: pills.length,
      bubbleOverlaps: findOverlaps(bubbles),
      pillOverlaps: findOverlaps(pills),
      outOfBounds,
    };
  });

  expect(layoutCheck.bubbleCount).toBeGreaterThanOrEqual(4);
  expect(layoutCheck.pillCount).toBeGreaterThanOrEqual(4);
  expect(layoutCheck.bubbleOverlaps).toEqual([]);
  expect(layoutCheck.pillOverlaps).toEqual([]);
  expect(layoutCheck.outOfBounds).toEqual([]);
  expect(errors).toEqual([]);
});

test('connects DeepSeek via API key in Connections wizard and lists discovered models', async ({ page }) => {
  const errors = trapErrors(page);
  await mockProvider(page, 100);

  const deepseekModels = [
    {
      ref: 'deepseek:deepseek-chat',
      providerId: 'deepseek',
      id: 'deepseek-chat',
      name: 'deepseek-chat',
      via: 'api_key',
      contextWindow: 131_072,
      capabilities: ['chat'],
      selectable: true,
    },
    {
      ref: 'deepseek:deepseek-reasoner',
      providerId: 'deepseek',
      id: 'deepseek-reasoner',
      name: 'deepseek-reasoner',
      via: 'api_key',
      contextWindow: 131_072,
      capabilities: ['chat', 'reasoning'],
      selectable: true,
    },
  ];

  let deepseekConnected = false;
  const seenTestPayloads: Array<{ providerId: string; method: string; apiKey?: string }> = [];
  const baseProviders = [
    {
      id: 'deepseek',
      name: 'DeepSeek',
      methods: ['api_key', 'env_key'],
      envVars: ['DEEPSEEK_API_KEY'],
      envKeyPresent: false,
      docsUrl: 'https://platform.deepseek.com/api_keys',
      notes: 'API keys come from the DeepSeek Platform.',
    },
  ];

  await page.route('**/api/connections', (route) =>
    route.fulfill({
      json: {
        ok: true,
        providers: baseProviders.map((p) =>
          deepseekConnected
            ? {
                ...p,
                connection: { method: 'api_key', connectedAt: new Date().toISOString(), maskedKey: 'sk-d••••-key' },
                models: deepseekModels,
              }
            : { ...p, connection: null, models: [] },
        ),
      },
    }),
  );

  await page.route('**/api/connections/test', async (route) => {
    const body = route.request().postDataJSON() as { providerId: string; method: string; apiKey?: string };
    seenTestPayloads.push(body);
    await route.fulfill({
      json: {
        ok: true,
        detail: 'Verified · 2 models available',
        models: deepseekModels,
      },
    });
  });

  await page.route('**/api/connections/connect', async (route) => {
    deepseekConnected = true;
    await route.fulfill({
      json: {
        ok: true,
        detail: 'Verified · 2 models available',
        models: deepseekModels,
      },
    });
  });

  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');

  await page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'Connections', exact: true }).click();
  const row = page.locator('tr', { hasText: 'DeepSeek' });
  await expect(row).toBeVisible();
  await row.getByRole('button', { name: 'Connect', exact: true }).click();

  const dialog = page.getByRole('dialog', { name: 'Connect a provider' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('radio', { name: /^API key/ }).click();
  await dialog.getByRole('button', { name: 'Next', exact: true }).click();

  await dialog.getByPlaceholder('Paste key').fill('sk-deepseek-demo-key');
  await dialog.getByRole('button', { name: 'Next', exact: true }).click();

  await expect(dialog.getByText('2 models discovered')).toBeVisible();
  await expect(dialog.getByText('deepseek-reasoner', { exact: true })).toBeVisible();
  expect(seenTestPayloads).toEqual([
    { providerId: 'deepseek', method: 'api_key', apiKey: 'sk-deepseek-demo-key' },
  ]);

  await dialog.getByRole('button', { name: 'Save connection', exact: true }).click();
  await dialog.getByRole('button', { name: 'Done', exact: true }).click();

  await expect(row).toContainText('Connected');
  await page.getByRole('tab', { name: 'Models', exact: true }).click();
  const modelsRegion = page.getByRole('region', { name: 'Connected models table' });
  await expect(modelsRegion.getByText('deepseek:deepseek-chat', { exact: true })).toBeVisible();
  await expect(modelsRegion.getByText('deepseek:deepseek-reasoner', { exact: true })).toBeVisible();

  expect(errors).toEqual([]);
});
