import fs from 'fs';
import path from 'path';
import { expect, test, type Page } from '@playwright/test';
import { E2E_WORKSPACE, FIXTURE_FILES, resetFixtureWorkspace } from './fixture';
import { mockProvider, pick, trapErrors } from './mocks';

const go = (page: Page, view: string) =>
  page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: view, exact: true }).click();

test.beforeEach(() => resetFixtureWorkspace());

for (const theme of ['light', 'dark'] as const) {
  test(`agent list uses the shared surface and supports search and keyboard in ${theme} theme`, async ({ page }, testInfo) => {
    const errors = trapErrors(page);
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    await mockProvider(page);
    await page.goto('/');
    await go(page, 'Connections');
    await page.getByRole('tab', { name: 'Role defaults' }).click();
    await page.getByRole('button', { name: 'Fill empty roles' }).click();
    await go(page, 'Agents');
    await page.getByRole('tab', { name: 'List', exact: true }).click();
    const team = page.getByRole('region', { name: 'Agent team', exact: true });
    const table = team.getByRole('table', { name: 'Agents', exact: true });
    const rows = table.locator('tbody tr');
    await expect(rows).toHaveCount(7);
    await expect(team).toContainText('7 with a model · 0 working');
    for (const width of [1000, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await page.screenshot({ path: testInfo.outputPath(`agent-list-${width}.png`) });
    }
    const search = page.getByRole('textbox', { name: 'Search agents', exact: true });
    await search.fill('  SOVEREIGN  ');
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText('Sovereign');
    await search.fill('frontend');
    await expect(rows).toHaveCount(2);
    await search.fill('Mock Model');
    await expect(rows).toHaveCount(7);
    await search.fill('nothing matches this');
    await expect(team).toContainText('No agents match your search');
    await team.getByRole('button', { name: 'Clear search' }).click();
    await expect(search).toHaveValue('');
    await expect(rows).toHaveCount(7);
    await rows.first().focus();
    await page.keyboard.press('Enter');
    const panel = page.getByRole('complementary', { name: 'Sovereign', exact: true });
    await expect(panel).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(panel).toHaveCount(0);
    await page.getByRole('button', { name: 'Configure Pulse', exact: true }).click();
    await expect(page.getByRole('complementary', { name: 'Pulse', exact: true })).toBeVisible();
    expect(errors).toEqual([]);
  });

  test(`agent details match the app and preserve edits in ${theme} theme`, async ({ page }, testInfo) => {
    const errors = trapErrors(page);
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    await mockProvider(page);
    await page.goto('/');
    await go(page, 'Agents');
    await page.getByRole('tab', { name: 'List', exact: true }).click();
    await page.getByText('Sovereign', { exact: true }).first().click();
    const panel = page.getByRole('complementary', { name: 'Sovereign', exact: true });
    await expect(panel).toBeVisible();
    await expect(panel.getByTestId('agent-stats')).toContainText('Tasks done / failed');
    for (const name of ['Model', 'Role and instructions', 'Prompt and review', 'Task history', 'Recent activity']) {
      await expect(panel.getByRole('region', { name, exact: true })).toBeVisible();
    }
    const title = panel.getByRole('textbox', { name: 'Title', exact: true });
    const original = await title.inputValue();
    await expect(panel.getByTestId('agent-save-bar')).toHaveCount(0);
    await title.fill('Temporary title');
    await expect(panel.getByTestId('agent-save-bar')).toContainText('Unsaved changes');
    await panel.getByRole('button', { name: 'Discard', exact: true }).click();
    await expect(title).toHaveValue(original);
    await expect(panel.getByTestId('agent-save-bar')).toHaveCount(0);
    await title.fill('Updated orchestrator');
    await panel.getByRole('button', { name: 'Save changes', exact: true }).click();
    await expect(panel.getByRole('status')).toHaveText('Saved');
    await expect(panel).toContainText('Updated orchestrator');
    await panel.getByRole('button', { name: 'Close details', exact: true }).click();
    await expect(panel).toHaveCount(0);
    await page.reload();
    await page.getByText('Sovereign', { exact: true }).first().click();
    await expect(title).toHaveValue('Updated orchestrator');
    for (const width of [1000, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      expect(await panel.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await page.screenshot({ path: testInfo.outputPath(`agent-detail-${width}.png`) });
    }
    await page.keyboard.press('Escape');
    await expect(panel).toHaveCount(0);
    expect(errors).toEqual([]);
  });
}

test('role onboarding, individual assignment and reload preserve the team', async ({ page }) => {
  const errors = trapErrors(page);
  await mockProvider(page, 100, { magpie: true });
  await page.goto('/');
  await go(page, 'Connections');
  await page.getByRole('tab', { name: 'Role defaults' }).click();
  await expect(page.getByRole('img', { name: '0 of 6 roles ready' })).toBeVisible();
  await pick(page, 'Default model for Orchestrator (Sovereign)', 'Mock Model');
  await expect(page.getByRole('img', { name: '1 of 6 roles ready' })).toBeVisible();
  await page.getByRole('button', { name: 'Fill empty roles' }).click();
  await expect(page.getByRole('heading', { name: 'Your team is ready' })).toBeVisible();
  await expect(page.getByRole('img', { name: '6 of 6 roles ready' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Default model for Orchestrator (Sovereign)', exact: true })).toContainText('Mock Model');
  await page.reload();
  await page.getByRole('tab', { name: 'Role defaults' }).click();
  await expect(page.getByRole('img', { name: '6 of 6 roles ready' })).toBeVisible();
  await go(page, 'Workspace');
  await expect(page.getByText('Pick a model for Sovereign to start.')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('Settings follows system appearance, persists explicit choices, saves QA and confirms permissions', async ({ page }) => {
  const errors = trapErrors(page);
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
  await mockProvider(page);
  await page.goto('/');
  await go(page, 'Settings');
  const theme = page.getByRole('tablist', { name: 'Theme', exact: true });
  await expect(theme.getByRole('tab', { name: 'System', exact: true })).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await theme.getByRole('tab', { name: 'Light', exact: true }).click();
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await expect(theme.getByRole('tab', { name: 'Light', exact: true })).toHaveAttribute('aria-selected', 'true');
  await theme.getByRole('tab', { name: 'Dark', exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await theme.getByRole('tab', { name: 'System', exact: true }).click();
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');

  const nav = page.getByRole('navigation', { name: 'Settings sections' });
  await nav.getByRole('button', { name: 'Chat commands' }).click();
  await expect(page.locator('#settings-commands')).toBeVisible();
  await page.waitForTimeout(350);
  const shellState = await page.evaluate(() => ({
    docScrollTop: document.documentElement.scrollTop,
    bodyScrollTop: document.body.scrollTop,
    headerTop: document.querySelector('main header')?.getBoundingClientRect().top ?? -1,
    sidebarTop: document.querySelector('nav[aria-label="Primary"]')?.getBoundingClientRect().top ?? -1,
    footerBottomDelta: Math.abs((document.querySelector('footer')?.getBoundingClientRect().bottom ?? 0) - window.innerHeight),
  }));
  expect(shellState.docScrollTop).toBe(0);
  expect(shellState.bodyScrollTop).toBe(0);
  expect(shellState.headerTop).toBeGreaterThanOrEqual(0);
  expect(shellState.sidebarTop).toBeGreaterThanOrEqual(0);
  expect(shellState.footerBottomDelta).toBeLessThanOrEqual(1);

  await page.evaluate(() => {
    const scroller = document.querySelector<HTMLElement>('[data-settings-scroll]');
    const packs = document.getElementById('settings-packs');
    if (!scroller || !packs) return;
    scroller.scrollTop += packs.getBoundingClientRect().top - scroller.getBoundingClientRect().top - 16;
  });
  await expect(nav.getByRole('button', { name: 'Modular packs' })).toHaveAttribute('aria-current', 'true');
  expect(await page.evaluate(() => document.documentElement.scrollTop)).toBe(0);

  await nav.getByRole('button', { name: 'QA verification' }).click();
  const qa = page.getByRole('region', { name: 'QA verification' });
  await qa.getByRole('textbox').fill('npm test');
  await qa.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(qa.getByRole('status')).toHaveText('Saved');
  await page.reload();
  await expect(qa.getByRole('textbox')).toHaveValue('npm test');
  await page.getByRole('radio', { name: /Full access/ }).click();
  const dialog = page.getByRole('dialog', { name: /Turn on full access/ });
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByRole('radio', { name: /Ask every time/ })).toHaveAttribute('aria-checked', 'true');
  await page.getByRole('radio', { name: /Auto-apply changes/ }).click();
  await page.getByRole('button', { name: 'Turn on auto-apply' }).click();
  await expect(page.getByRole('radio', { name: /Auto-apply changes/ })).toHaveAttribute('aria-checked', 'true');
  expect(errors).toEqual([]);
});

test('editor saves with button and keyboard, reverts, switches tabs and survives sidebar collapse', async ({ page }) => {
  const errors = trapErrors(page);
  await mockProvider(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Toggle explorer (Ctrl+B)' }).click();
  await page.getByRole('textbox', { name: 'Search files', exact: true }).fill('greeting');
  await page.getByRole('treeitem').filter({ hasText: 'src/greeting.ts' }).click();
  const editor = page.getByRole('textbox', { name: 'Editing src/greeting.ts', exact: true });
  const original = FIXTURE_FILES['src/greeting.ts'];
  await editor.fill(original + '// saved with button\n');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect.poll(() => fs.readFileSync(path.join(E2E_WORKSPACE, 'src/greeting.ts'), 'utf8')).toContain('saved with button');
  await editor.fill(original + '// saved with keyboard\n');
  await editor.press('ControlOrMeta+s');
  await expect.poll(() => fs.readFileSync(path.join(E2E_WORKSPACE, 'src/greeting.ts'), 'utf8')).toContain('saved with keyboard');
  await editor.fill('discard this edit');
  await page.getByRole('button', { name: 'Revert', exact: true }).click();
  await expect(editor).toHaveValue(original + '// saved with keyboard\n');
  await page.getByRole('textbox', { name: 'Search files', exact: true }).fill('math');
  await page.getByRole('treeitem').filter({ hasText: 'src/math.ts' }).click();
  await page.getByRole('tab', { name: 'greeting.ts', exact: true }).click();
  await expect(editor).toBeVisible();
  await page.getByRole('button', { name: 'Collapse sidebar' }).click();
  await expect(page.getByRole('button', { name: 'Expand sidebar' })).toBeVisible();
  await go(page, 'Tasks');
  await expect(page.getByRole('main').getByRole('heading', { level: 1 })).toContainText('Tasks');
  await page.getByRole('button', { name: 'Expand sidebar' }).click();
  await go(page, 'Workspace');
  await page.getByRole('button', { name: 'Close src/math.ts', exact: true }).click();
  await expect(page.getByRole('tab', { name: 'math.ts', exact: true })).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('install helpers and system terminal send the intended requests without running installers', async ({ page }) => {
  const errors = trapErrors(page);
  const bodies: unknown[] = [];
  await mockProvider(page);
  await page.route('**/api/workspace/open-terminal', async (route) => {
    bodies.push(route.request().postDataJSON());
    await route.fulfill({ json: { ok: true, terminal: 'mock-terminal', cwd: E2E_WORKSPACE, command: null } });
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Toggle bottom panel (Ctrl+J)' }).click();
  await page.getByRole('button', { name: 'Open in external terminal app', exact: true }).click();
  await expect.poll(() => bodies).toEqual([{}]);
  await go(page, 'Connections');
  const row = page.getByRole('row').filter({ hasText: 'npm i -g @google/gemini-cli' });
  await row.getByRole('button', { name: 'Install', exact: true }).click();
  await expect.poll(() => bodies).toEqual([{}, { install: 'gemini' }]);
  await expect(row.getByRole('link', { name: 'Docs' })).toHaveAttribute('href', 'https://github.com/google-gemini/gemini-cli');
  expect(errors).toEqual([]);
});

test('failed lazy view offers a reload that preserves saved data', async ({ page }) => {
  await mockProvider(page);
  const chunk = /\/(?:assets\/TasksView[^/?]*\.js|src\/components\/tasks\/TasksView\.tsx)(?:\?|$)/;
  await page.route(chunk, (route) => route.abort('failed'));
  await page.goto('/');
  await page.evaluate(() => localStorage.setItem('agent-hq.recovery-test', 'keep this'));
  await go(page, 'Tasks');
  await expect(page.getByRole('heading', { name: 'Reload to load this view' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Clear saved browser data' })).toHaveCount(0);
  await page.unroute(chunk);
  await page.getByRole('button', { name: 'Reload app' }).click();
  await expect(page.getByRole('main').getByRole('heading', { level: 1 })).toContainText('Tasks');
  await expect(page.getByRole('main').getByRole('alert')).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem('agent-hq.recovery-test'))).toBe('keep this');
});

test('project picker overlays the full app, traps focus and opens or creates projects', async ({ page }, testInfo) => {
  const errors = trapErrors(page);
  await mockProvider(page);
  let workspace = E2E_WORKSPACE;
  const parent = path.dirname(workspace);
  const selected = path.join(parent, 'selected-project');
  const calls: Array<{ kind: string; body: Record<string, unknown> }> = [];
  await page.route('**/api/workspace', (route) => route.fulfill({
    json: { ok: true, root: workspace, name: path.basename(workspace), lockedByEnv: false, recent: [] },
  }));
  await page.route('**/api/fs/browse**', (route) => route.fulfill({
    json: { ok: true, path: parent, parent: path.dirname(parent), home: parent, dirs: [{ name: 'selected-project', path: selected, isProject: true }], truncated: false },
  }));
  await page.route('**/api/workspace/root', async (route) => {
    const body = route.request().postDataJSON();
    calls.push({ kind: 'open', body });
    workspace = body.path;
    await route.fulfill({ json: { ok: true, root: workspace, name: path.basename(workspace) } });
  });
  await page.route('**/api/workspace/create', async (route) => {
    const body = route.request().postDataJSON();
    calls.push({ kind: 'create', body });
    workspace = path.join(body.parent, body.name);
    await route.fulfill({ json: { ok: true, root: workspace, name: body.name, git: 'initialized' } });
  });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  const trigger = page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: /demo-app/ });
  await trigger.click();
  const dialog = page.getByRole('dialog', { name: 'Project', exact: true });
  await expect(dialog).toBeVisible();
  const bounds = await dialog.boundingBox();
  expect(bounds!.width).toBeGreaterThan(600);
  expect(Math.abs(bounds!.x + bounds!.width / 2 - 720)).toBeLessThan(2);
  expect(await dialog.evaluate((node) => node.parentElement?.parentElement === document.body)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath('project-picker.png') });
  await dialog.getByRole('button', { name: /^Open “/ }).focus();
  await page.keyboard.press('Tab');
  await expect(dialog.getByRole('button', { name: 'Close', exact: true })).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(dialog.getByRole('button', { name: /^Open “/ })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(trigger).toBeFocused();
  await page.getByRole('button', { name: 'Collapse sidebar' }).click();
  await page.getByRole('button', { name: 'Switch project', exact: true }).click();
  expect((await dialog.boundingBox())!.width).toBeGreaterThan(600);
  await dialog.getByRole('option', { name: /selected-project/ }).getByRole('button').first().click();
  await dialog.getByRole('button', { name: 'Open “selected-project”', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect(calls[0]).toEqual({ kind: 'open', body: { path: selected } });
  await page.getByRole('button', { name: 'Switch project', exact: true }).click();
  await dialog.getByRole('tab', { name: 'New project' }).click();
  await dialog.getByRole('textbox', { name: 'Project name', exact: true }).fill('new-project');
  await dialog.getByRole('button', { name: 'Create project', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect(calls[1]).toEqual({ kind: 'create', body: { parent, name: 'new-project', gitInit: true, description: '' } });
  expect(errors).toEqual([]);
});

for (const width of [1000, 1440]) {
  for (const theme of ['light', 'dark'] as const) {
    test(`updated pages fit ${width}px in ${theme} theme with reduced motion`, async ({ page }, testInfo) => {
      const errors = trapErrors(page);
      await page.setViewportSize({ width, height: 900 });
      await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
      await mockProvider(page);
      await page.goto('/');
      await go(page, 'Connections');
      await page.getByRole('tab', { name: 'Role defaults' }).click();
      await expect(page.getByRole('heading', { name: 'Choose a model for each role' })).toBeVisible();
      await expect(page.getByRole('button', { name: /^Default model for/ })).toHaveCount(6);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await page.screenshot({ path: testInfo.outputPath('role-defaults.png') });
      await go(page, 'Settings');
      await expect(page.getByRole('heading', { name: 'Project', exact: true })).toBeVisible();
      await expect(page.getByRole('heading', { name: 'Keyboard shortcuts', exact: true })).toHaveCount(1);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await page.screenshot({ path: testInfo.outputPath('settings.png') });
      await go(page, 'Agents');
      await page.getByRole('tab', { name: 'Office', exact: true }).click();
      await expect(page.getByRole('img', { name: 'Office floor plan' })).toBeVisible();
      for (const lighting of ['Day', 'Night', 'Auto']) {
        await page.getByRole('radio', { name: lighting, exact: true }).click();
        await expect(page.getByRole('radio', { name: lighting, exact: true })).toHaveAttribute('aria-checked', 'true');
      }
      expect(errors).toEqual([]);
    });
  }
}

test('typing in the project dialog filters folders and Enter goes into the match', async ({ page }) => {
  const errors = trapErrors(page);
  const parent = path.dirname(E2E_WORKSPACE);
  for (const name of ['alpha-lib', 'beta-app', 'alpine-notes']) fs.mkdirSync(path.join(parent, name), { recursive: true });
  await mockProvider(page);
  await page.goto('/');
  await page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: /demo-app/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Project', exact: true });
  const folders = dialog.getByRole('listbox', { name: 'Folders' });
  await expect(dialog.getByRole('textbox', { name: 'Filter folders' })).toBeFocused();
  await expect(folders.getByRole('option')).toHaveCount(4);
  await page.keyboard.type('alp');
  await expect(folders.getByRole('option')).toHaveCount(2);
  await expect(folders).not.toContainText('beta-app');
  await page.keyboard.type('ine');
  await expect(folders.getByRole('option')).toHaveCount(1);
  await page.keyboard.press('Enter');
  await expect(dialog.getByRole('textbox', { name: 'Folder path' })).toHaveValue(path.join(parent, 'alpine-notes'));
  await expect(dialog.getByRole('textbox', { name: 'Filter folders' })).toHaveValue('');
  await page.keyboard.press('Backspace');
  await expect(dialog.getByRole('textbox', { name: 'Folder path' })).toHaveValue(parent);
  await page.keyboard.type('zzz');
  await expect(folders).toContainText('No folder matches');
  await page.keyboard.press('Escape');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('textbox', { name: 'Filter folders' })).toHaveValue('');
  expect(errors).toEqual([]);
});

test('opening the workspace with the Changes tab saved and no mission does not crash', async ({ page }) => {
  const errors = trapErrors(page);
  await mockProvider(page);
  await page.addInitScript(() => localStorage.setItem('agent-hq.layout', JSON.stringify({ state: { bottomTab: 'changes', bottomVisible: true }, version: 0 })));
  await page.goto('/');
  await expect(page.getByText(/failed to render/i)).toHaveCount(0);
  await expect(page.getByRole('tab', { name: 'Changes' })).toHaveAttribute('aria-selected', 'true');
  await page.getByRole('tab', { name: 'Terminal', exact: true }).click();
  await expect(page.getByTestId('integrated-terminal')).toBeVisible();
  expect(errors).toEqual([]);
});

test('workspace opens Chat-first, opens right code/diff workbench on demand, and toggles Code IDE', async ({ page }) => {
  const errors = trapErrors(page);
  await mockProvider(page);
  await page.goto('/');

  await expect(page.getByRole('button', { name: 'Chat', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('button', { name: 'Code', exact: true })).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByRole('region', { name: 'Code and diffs panel' })).toHaveCount(0);
  await expect(page.locator('#orchestrator-input')).toBeVisible();

  await page.getByRole('button', { name: 'Toggle explorer (Ctrl+B)' }).click();
  const workbench = page.getByRole('region', { name: 'Code and diffs panel' });
  await expect(workbench).toBeVisible();
  await page.getByRole('textbox', { name: 'Search files', exact: true }).fill('greeting');
  await page.getByRole('treeitem').filter({ hasText: 'src/greeting.ts' }).click();
  await expect(workbench.getByRole('tab', { name: 'greeting.ts', exact: true })).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('#orchestrator-input')).toBeVisible();

  await workbench.getByRole('button', { name: 'Close code panel' }).click();
  await expect(workbench).toHaveCount(0);

  await page.getByRole('button', { name: 'Code', exact: true }).click();
  await expect(page.getByRole('tree', { name: 'Project files' })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Problems' })).toBeVisible();
  await expect(page.locator('#orchestrator-input')).toBeVisible();
  expect(errors).toEqual([]);
});

test('smart role fill assigns models by complexity tier and links to Routing rules', async ({ page }) => {
  const errors = trapErrors(page);
  await mockProvider(page);
  await page.route('**/api/connections', (route) => route.fulfill({
    json: {
      providers: [
        {
          id: 'anthropic',
          name: 'Anthropic',
          methods: ['api_key'],
          envVars: [],
          envKeyPresent: false,
          docsUrl: 'https://example.invalid',
          notes: '',
          connection: { method: 'api_key', connectedAt: new Date().toISOString(), maskedKey: 'sk-t••••test' },
          models: [
            { ref: 'anthropic:cli:claude-opus-5-5', providerId: 'anthropic', id: 'cli:claude-opus-5-5', name: 'Claude Opus 5.5', via: 'cli', capabilities: ['chat', 'reasoning'], contextWindow: 1_000_000 },
            { ref: 'anthropic:cli:claude-sonnet-5-5', providerId: 'anthropic', id: 'cli:claude-sonnet-5-5', name: 'Claude Sonnet 5.5', via: 'cli', capabilities: ['chat'], contextWindow: 1_000_000 },
            { ref: 'anthropic:cli:claude-haiku-5-5', providerId: 'anthropic', id: 'cli:claude-haiku-5-5', name: 'Claude Haiku 5.5', via: 'cli', capabilities: ['chat'], contextWindow: 1_000_000 },
          ],
        },
      ],
    },
  }));
  await page.goto('/');
  await go(page, 'Connections');
  await page.getByRole('tab', { name: 'Role defaults' }).click();
  await page.getByRole('button', { name: 'Fill empty roles' }).click();

  await expect(page.getByRole('button', { name: 'Default model for Orchestrator (Sovereign)', exact: true })).toContainText('Claude Opus 5.5');
  await expect(page.getByRole('button', { name: 'Default model for Architect (Aegis)', exact: true })).toContainText('Claude Opus 5.5');
  await expect(page.getByRole('button', { name: 'Default model for QA and security (Sentinel)', exact: true })).toContainText('Claude Opus 5.5');
  await expect(page.getByRole('button', { name: 'Default model for Frontend (Pulse)', exact: true })).toContainText('Claude Sonnet 5.5');
  await expect(page.getByRole('button', { name: 'Default model for Backend (Titan)', exact: true })).toContainText('Claude Sonnet 5.5');
  await expect(page.getByRole('button', { name: 'Default model for Junior agents (Nova, Byte)', exact: true })).toContainText('Claude Haiku 5.5');
  await expect(page.getByText('Tier-matched', { exact: true })).toBeVisible();

  await pick(page, 'Default model for Junior agents (Nova, Byte)', 'Claude Opus 5.5');
  const smartFill = page.getByRole('button', { name: 'Smart-fill roles', exact: true });
  await expect(smartFill).toBeVisible();
  await smartFill.click();
  await expect(page.getByRole('button', { name: 'Default model for Junior agents (Nova, Byte)', exact: true })).toContainText('Claude Haiku 5.5');
  await expect(page.getByText('Tier-matched', { exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Routing rules', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Models and routing' })).toBeVisible();
  expect(errors).toEqual([]);
});

test('composer converts pasted rich Markdown into formatted preview and renders tables in chat', async ({ page }) => {
  const errors = trapErrors(page);
  await mockProvider(page);
  await page.route('**/api/chat', async (route) => {
    const events = [
      { type: 'start', model: 'anthropic:mock-model', via: 'api_key' },
      { type: 'delta', text: 'Looks clear.' },
      { type: 'done', usage: { inputTokens: 12, outputTokens: 5 }, latencyMs: 5 },
    ];
    await route.fulfill({
      status: 200,
      headers: { 'content-type': 'text/event-stream' },
      body: events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join(''),
    });
  });

  await page.goto('/');
  await go(page, 'Connections');
  await page.getByRole('tab', { name: 'Role defaults' }).click();
  await page.getByRole('button', { name: 'Fill empty roles' }).click();
  await go(page, 'Workspace');
  await page.getByRole('tab', { name: 'Ask' }).click();

  const composer = page.getByRole('textbox', { name: 'Message Sovereign' });
  await composer.evaluate((el) => {
    const dt = new DataTransfer();
    dt.setData(
      'text/html',
      '<div><h3>Live status (production, tested today)</h3><ol start="3"><li>Performance matrix</li></ol><table><thead><tr><th>URL</th><th>Live now</th></tr></thead><tbody><tr><td><code>/services/used-bedrooms</code></td><td><strong>200</strong></td></tr><tr><td><code>/services/used-sofas</code></td><td><strong>200</strong></td></tr></tbody></table></div>',
    );
    dt.setData('text/plain', 'Live status\nURL\tLive now\n/services/used-bedrooms\t200');
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  });

  const preview = page.getByTestId('composer-markdown-preview');
  await expect(preview).toBeVisible();
  await expect(preview.getByRole('heading', { name: 'Live status (production, tested today)' })).toBeVisible();
  await expect(preview.locator('ol[start="3"]')).toHaveText('Performance matrix');
  await expect(preview.locator('table th')).toHaveText(['URL', 'Live now']);
  await expect(preview.locator('table tbody td code')).toHaveText(['/services/used-bedrooms', '/services/used-sofas']);

  // Verify Markdown table fills its bordered container edge-to-edge without any right scrollbar gutter gap
  const assertEdgeToEdgeTable = async (container: import('@playwright/test').Locator) => {
    const metrics = await container.getByRole('region', { name: 'Markdown table' }).evaluate((wrap) => {
      const tbl = wrap.querySelector('table');
      const lastTh = tbl?.querySelector('thead th:last-child');
      const lastTd = tbl?.querySelector('tbody tr:first-child td:last-child');
      if (!tbl || !lastTh || !lastTd) return null;
      const cs = getComputedStyle(wrap);
      const wrapRect = wrap.getBoundingClientRect();
      const tblRect = tbl.getBoundingClientRect();
      const thRect = lastTh.getBoundingClientRect();
      const tdRect = lastTd.getBoundingClientRect();
      return {
        overflowY: cs.overflowY,
        leftDelta: Math.abs(tblRect.left - (wrapRect.left + parseFloat(cs.borderLeftWidth))),
        rightDelta: Math.abs(tblRect.right - (wrapRect.right - parseFloat(cs.borderRightWidth))),
        thRightDelta: Math.abs(thRect.right - tblRect.right),
        tdRightDelta: Math.abs(tdRect.right - tblRect.right),
      };
    });
    expect(metrics).not.toBeNull();
    expect(metrics!.overflowY).toBe('hidden');
    expect(metrics!.leftDelta).toBeLessThanOrEqual(1.5);
    expect(metrics!.rightDelta).toBeLessThanOrEqual(1.5);
    expect(metrics!.thRightDelta).toBeLessThanOrEqual(1.5);
    expect(metrics!.tdRightDelta).toBeLessThanOrEqual(1.5);
  };
  await assertEdgeToEdgeTable(preview);

  // Verify concentric rounded controls sit cleanly above and inset from the rounded composer container
  const previewLayout = await page.evaluate(() => {
    const controls = document.querySelector('[data-testid="composer-controls"]') as HTMLElement | null;
    const previewEl = document.querySelector('[data-testid="composer-markdown-preview"]') as HTMLElement | null;
    const outer = previewEl?.closest('.rounded-2xl') as HTMLElement | null;
    const btns = Array.from(controls?.querySelectorAll('button') ?? []) as HTMLButtonElement[];
    if (!controls || !previewEl || !outer || btns.length < 2) return null;
    const cRect = controls.getBoundingClientRect();
    const pRect = previewEl.getBoundingClientRect();
    const oRect = outer.getBoundingClientRect();
    return {
      radii: btns.map((b) => parseFloat(getComputedStyle(b).borderTopLeftRadius)),
      controlsAboveScroll: cRect.bottom <= pRect.top + 1,
      insetLeft: pRect.left - oRect.left,
      insetRight: oRect.right - pRect.right,
      insetTop: pRect.top - oRect.top,
    };
  });
  expect(previewLayout).not.toBeNull();
  for (const r of previewLayout!.radii) expect(r).toBeGreaterThanOrEqual(12);
  expect(previewLayout!.controlsAboveScroll).toBe(true);
  expect(previewLayout!.insetLeft).toBeGreaterThanOrEqual(6);
  expect(previewLayout!.insetRight).toBeGreaterThanOrEqual(6);
  expect(previewLayout!.insetTop).toBeGreaterThanOrEqual(6);

  // Pasting plain text while already in Preview mode appends to the draft without dropping Preview
  await preview.evaluate((el) => {
    const dt = new DataTransfer();
    dt.setData('text/plain', 'Follow-up plain note');
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  });
  await expect(preview).toContainText('Follow-up plain note');

  await page.getByRole('button', { name: 'Edit Markdown', exact: true }).click();
  const textarea = page.getByRole('textbox', { name: 'Message Sovereign' });
  const editLayout = await textarea.evaluate((el) => {
    const controls = document.querySelector('[data-testid="composer-controls"]') as HTMLElement | null;
    const outer = el.closest('.rounded-2xl') as HTMLElement | null;
    if (!controls || !outer) return null;
    const cRect = controls.getBoundingClientRect();
    const tRect = el.getBoundingClientRect();
    const oRect = outer.getBoundingClientRect();
    return {
      controlsAboveTextarea: cRect.bottom <= tRect.top + 1,
      insetLeft: tRect.left - oRect.left,
      insetRight: oRect.right - tRect.right,
      insetTop: tRect.top - oRect.top,
    };
  });
  expect(editLayout).toEqual({
    controlsAboveTextarea: true,
    insetLeft: expect.any(Number),
    insetRight: expect.any(Number),
    insetTop: expect.any(Number),
  });
  expect(editLayout!.insetLeft).toBeGreaterThanOrEqual(6);
  expect(editLayout!.insetRight).toBeGreaterThanOrEqual(6);
  expect(editLayout!.insetTop).toBeGreaterThanOrEqual(6);

  const textareaValue = await textarea.inputValue();
  expect(textareaValue).toContain('### Live status (production, tested today)');
  expect(textareaValue).toContain('| `/services/used-bedrooms` | **200** |');
  expect(textareaValue).toContain('Follow-up plain note');

  await page.getByRole('button', { name: 'Send' }).click();
  const userBubble = page.locator('.prose-chat-user');
  const renderedTable = userBubble.locator('table');
  await expect(renderedTable).toBeVisible();
  await expect(userBubble.locator('ol[start="3"]')).toHaveText('Performance matrix');
  await expect(renderedTable.locator('tbody td code')).toHaveText(['/services/used-bedrooms', '/services/used-sofas']);
  await assertEdgeToEdgeTable(userBubble);

  // Verify RTL Arabic scrollable draft keeps both top-left and top-right inset clear of the rounded corner
  await textarea.fill('مرحبا بك في فحص التمرير والتنسيق\n'.repeat(16));
  const rtlLayout = await textarea.evaluate((el) => {
    const outer = el.closest('.rounded-2xl') as HTMLElement | null;
    if (!outer) return null;
    const tRect = el.getBoundingClientRect();
    const oRect = outer.getBoundingClientRect();
    return {
      direction: getComputedStyle(el).direction,
      scrollHeight: el.scrollHeight,
      clientHeight: el.clientHeight,
      insetLeft: tRect.left - oRect.left,
      insetRight: oRect.right - tRect.right,
      insetTop: tRect.top - oRect.top,
    };
  });
  expect(rtlLayout).not.toBeNull();
  expect(rtlLayout!.direction).toBe('rtl');
  expect(rtlLayout!.scrollHeight).toBeGreaterThan(rtlLayout!.clientHeight);
  expect(rtlLayout!.insetLeft).toBeGreaterThanOrEqual(6);
  expect(rtlLayout!.insetRight).toBeGreaterThanOrEqual(6);
  expect(rtlLayout!.insetTop).toBeGreaterThanOrEqual(6);
  await textarea.fill('');
  expect(errors).toEqual([]);
});

test('composer accepts pasted and uploaded images, sends them to /api/chat, and opens lightbox preview', async ({ page }) => {
  const errors = trapErrors(page);
  await mockProvider(page);
  const postedBodies: Array<{ messages: Array<{ role: string; content: string; images?: Array<{ mimeType: string; data: string }> }> }> = [];
  await page.route('**/api/chat', async (route) => {
    postedBodies.push(route.request().postDataJSON());
    const events = [
      { type: 'start', model: 'anthropic:mock-model', via: 'api_key' },
      { type: 'delta', text: 'Analyzed the screenshot.' },
      { type: 'done', usage: { inputTokens: 15, outputTokens: 8 }, latencyMs: 5 },
    ];
    await route.fulfill({
      status: 200,
      headers: { 'content-type': 'text/event-stream' },
      body: events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join(''),
    });
  });

  await page.goto('/');
  await go(page, 'Connections');
  await page.getByRole('tab', { name: 'Role defaults' }).click();
  await page.getByRole('button', { name: 'Fill empty roles' }).click();
  await go(page, 'Workspace');
  await page.getByRole('tab', { name: 'Ask' }).click();

  const pngBytes = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64',
  );

  // Paste image screenshot into composer
  const composer = page.getByRole('textbox', { name: 'Message Sovereign' });
  await composer.evaluate((el, b64) => {
    const raw = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const file = new File([raw], 'screenshot.png', { type: 'image/png' });
    const dt = new DataTransfer();
    dt.items.add(file);
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  }, pngBytes.toString('base64'));

  const strip = page.getByTestId('composer-image-strip');
  await expect(strip).toBeVisible();
  await expect(strip.getByAltText('screenshot.png')).toBeVisible();

  // Attach second image via file input and remove it cleanly
  await page.getByLabel('Upload image files').setInputFiles({
    name: 'second.png',
    mimeType: 'image/png',
    buffer: pngBytes,
  });
  await expect(strip.getByAltText('second.png')).toBeVisible();
  await strip.getByRole('button', { name: 'Remove image second.png' }).click();
  await expect(strip.getByAltText('second.png')).toHaveCount(0);

  // Send image without typing text -> sends Analyze prompt + base64 payload
  await page.getByRole('button', { name: 'Send' }).click();
  await expect.poll(() => postedBodies.length).toBe(1);
  expect(postedBodies[0].messages[0].content).toBe('Analyze the attached image.');
  expect(postedBodies[0].messages[0].images?.[0]).toMatchObject({
    mimeType: 'image/png',
    data: pngBytes.toString('base64'),
  });
  await expect(strip).toHaveCount(0);

  // Thumbnail inside sent message opens native dialog lightbox
  const sentImg = page.getByRole('button', { name: /screenshot\.png/ }).first();
  await expect(sentImg).toBeVisible();
  await sentImg.click();
  const dialog = page.getByRole('dialog', { name: 'screenshot.png' });
  await expect(dialog).toBeVisible();
  await expect(dialog).toHaveAttribute('closedby', 'any');
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(dialog).not.toBeVisible();
  expect(errors).toEqual([]);
});
