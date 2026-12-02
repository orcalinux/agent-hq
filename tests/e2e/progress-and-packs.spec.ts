import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { E2E_WORKSPACE, resetFixtureWorkspace } from './fixture';
import { mockProvider, pick, trapErrors } from './mocks';

test.beforeEach(() => resetFixtureWorkspace());

const nav = (page: Page, name: string) =>
  page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name, exact: true }).click();

test('persistent progress tracks goals across reloads, enforces deferred form validation, and responds to chat commands', async ({ page }) => {
  const errors = trapErrors(page);
  await mockProvider(page, 20);
  await page.goto('/');

  await nav(page, 'Tasks');
  await page.getByRole('tab', { name: 'Progress' }).click();

  await page.getByRole('button', { name: 'New goal' }).click();

  // Deferred validation on empty submit focuses Goal title and marks aria-invalid="true"
  const titleInput = page.getByLabel('Goal title');
  await expect(titleInput).toHaveAttribute('aria-invalid', 'false');
  await page.getByRole('button', { name: 'Save goal' }).click();
  await expect(titleInput).toHaveAttribute('aria-invalid', 'true');
  await expect(titleInput).toBeFocused();
  await expect(page.getByText('Enter a concise goal title.')).toBeVisible();

  await titleInput.fill('Ship persistent progress');
  await expect(titleInput).toHaveAttribute('aria-invalid', 'false');
  await page.getByLabel('Summary').fill('Multi-session delivery');
  await page.getByLabel('Verification command (optional)').fill('npm test');
  await page.getByLabel('Initial checklist items (one per line)').fill('Schema setup\nAPI routes');
  await page.getByRole('button', { name: 'Save goal' }).click();

  await expect(page.getByText('0/2 verified')).toBeVisible();
  await expect(page.getByText('Schema setup')).toBeVisible();
  await expect(page.getByText('API routes')).toBeVisible();

  const progressJsonPath = path.join(E2E_WORKSPACE, '.agent-hq/progress/goals.json');
  const progressMdPath = path.join(E2E_WORKSPACE, '.agent-hq/progress/PROGRESS.md');
  expect(fs.existsSync(progressJsonPath)).toBe(true);
  expect(fs.existsSync(progressMdPath)).toBe(true);
  expect(fs.readFileSync(progressMdPath, 'utf8')).toContain('Ship persistent progress');

  const keepLocalBox = page.getByRole('checkbox', { name: 'Keep local (.gitignore)' });
  await keepLocalBox.check();
  await expect.poll(() => fs.existsSync(path.join(E2E_WORKSPACE, '.agent-hq/progress/.gitignore'))).toBe(true);

  await page.getByLabel('Checkpoint summary').fill('Schema done');
  await page.getByLabel('Next handoff instruction').fill('Wire API routes next');
  await page.getByRole('button', { name: 'Save checkpoint' }).click();
  await expect(page.getByText('Schema done')).toBeVisible();
  await expect(page.getByText('Next handoff: Wire API routes next')).toBeVisible();

  // Persist across full page reload
  await page.reload();
  await nav(page, 'Tasks');
  await page.getByRole('tab', { name: 'Progress' }).click();
  await expect(page.getByText('Schema setup')).toBeVisible();
  await expect(page.getByText('Schema done')).toBeVisible();

  // Workspace chat commands inspect and update the active goal
  await nav(page, 'Workspace');
  const chatInput = page.getByRole('textbox', { name: 'Message Sovereign' });
  const notes = page.getByTestId('chat-system-note');

  await chatInput.fill('/progress');
  await chatInput.press('Escape');
  await chatInput.press('Enter');
  await expect(notes.last()).toContainText('Goal "Ship persistent progress"');
  await expect(notes.last()).toContainText('Last checkpoint: Schema done');

  await chatInput.fill('/checkpoint Handed off from chat');
  await chatInput.press('Escape');
  await chatInput.press('Enter');
  await expect(notes.last()).toContainText('Saved checkpoint');
  await expect.poll(() => JSON.parse(fs.readFileSync(progressJsonPath, 'utf8')).goals[0].checkpoints.length).toBe(2);

  expect(errors).toEqual([]);
});

test('modular packs start empty, support cherry-pick install and goal blueprint launch, and uninstall cleanly without touching manual items', async ({ page }) => {
  const errors = trapErrors(page);
  await mockProvider(page, 20);
  await page.goto('/');

  await nav(page, 'Settings');

  // Create one manual custom command first to prove uninstall never removes user-created items
  const commandsSection = page.locator('#settings-commands');
  await commandsSection.scrollIntoViewIfNeeded();
  await commandsSection.getByLabel(/Command name/).fill('my-local-cmd');
  await commandsSection.getByLabel(/Prompt template/).fill('Local workflow {{input}}');
  await commandsSection.getByRole('button', { name: 'Add command' }).click();
  await expect(commandsSection.locator('code', { hasText: '/my-local-cmd' })).toBeVisible();

  // Verify clean-start default (Installed starts empty) and cherry-pick items from a starter pack
  const packsSection = page.locator('#settings-packs');
  await packsSection.scrollIntoViewIfNeeded();
  await expect(packsSection.getByRole('tab', { name: 'Installed', exact: true })).toHaveText('Installed');
  await packsSection.getByRole('tab', { name: 'Installed', exact: true }).click();
  await expect(packsSection.getByText('Clean workspace — no packs installed')).toBeVisible();
  await packsSection.getByRole('tab', { name: /Browse & Pick/ }).click();

  const tsCard = packsSection.locator('article', { hasText: 'TypeScript & React Engineering' });
  await tsCard.getByRole('button', { name: 'Inspect & pick items' }).click();

  const picker = packsSection.getByTestId('pack-cherry-picker');
  await expect(picker).toBeVisible();
  await picker.getByLabel(/Strict — TypeScript API & State Architect/).uncheck();
  await picker.getByLabel(/\/ts-plan/).uncheck();
  await picker.getByRole('button', { name: /Install selected \(6\)/ }).click();
  await expect(packsSection.getByRole('status')).toContainText('Installed from "TypeScript & React Engineering"');

  // Selected agent Aria installed; unchecked Strict NOT installed
  await nav(page, 'Agents');
  await page.getByRole('tab', { name: 'List', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Configure Aria', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Configure Strict', exact: true })).toHaveCount(0);

  // Spawn a persistent goal directly from the installed blueprint
  await nav(page, 'Tasks');
  await page.getByRole('tab', { name: 'Progress' }).click();
  await pick(page, 'Start from blueprint', 'Modular UI & State Feature Rollout');
  await expect(page.getByText('0/3 verified')).toBeVisible();
  await expect(page.getByText('Define shared types and pure state/engine logic')).toBeVisible();

  // Uninstall pack cleanly and verify Aria & /ui-audit are removed while /my-local-cmd remains
  await nav(page, 'Settings');
  await packsSection.scrollIntoViewIfNeeded();
  await packsSection.getByRole('tab', { name: /Installed/ }).click();
  await packsSection.getByRole('button', { name: 'Uninstall pack' }).click();
  await expect(packsSection.getByRole('status')).toContainText('Removed pack "TypeScript & React Engineering"');

  await commandsSection.scrollIntoViewIfNeeded();
  await expect(commandsSection.locator('code', { hasText: '/ui-audit' })).toHaveCount(0);
  await expect(commandsSection.locator('code', { hasText: '/my-local-cmd' })).toBeVisible();

  await nav(page, 'Agents');
  await page.getByRole('tab', { name: 'List', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Configure Aria', exact: true })).toHaveCount(0);

  expect(errors).toEqual([]);
});
