// Refreshes the real Electron desktop screenshots in docs/screenshots/ (desktop.png, desktop-magpie.png):
//   xvfb-run --auto-servernum --server-args="-screen 0 1920x1080x24" bash -c "openbox --sm-disable & sleep 2 && node scripts/capture-desktop-screenshots.mjs"
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(root, 'docs/screenshots');
const base = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-hq-desktop-shot-'));
const workspace = path.join(base, 'agent-hq');
const config = path.join(base, 'config');
const userData = path.join(base, 'user-data');

fs.mkdirSync(path.join(workspace, 'src/engine'), { recursive: true });
fs.mkdirSync(path.join(workspace, 'docs/man'), { recursive: true });
fs.writeFileSync(
  path.join(workspace, 'package.json'),
  JSON.stringify({ name: 'agent-hq', version: '0.30.2', private: true }, null, 2),
);
fs.writeFileSync(
  path.join(workspace, 'README.md'),
  '# Agent HQ\n\nLocal command center for teams of AI coding agents.\n',
);
fs.writeFileSync(
  path.join(workspace, 'src/engine/failover.ts'),
  'export const DEFAULT_FAILOVER_ORDER = ["anthropic", "openai", "google", "deepseek", "openrouter", "magpie", "ollama"];\n',
);

const PROVIDERS = [
  {
    id: 'magpie',
    name: 'Magpie gateway',
    methods: ['local_endpoint'],
    envVars: ['MAGPIE_GATEWAY'],
    envKeyPresent: false,
    docsUrl: 'https://usemagpie.ai',
    notes: 'Uses your local Magpie gateway routing groups and subscriptions.',
    connection: { method: 'local_endpoint', connectedAt: '2026-12-06T12:00:00.000Z', endpointUrl: 'http://127.0.0.1:3425' },
    models: [
      { ref: 'magpie:group/smart-coding', providerId: 'magpie', id: 'group/smart-coding', name: 'smart-coding · routing group', via: 'local_endpoint', contextWindow: 1000000, capabilities: ['chat', 'vision', 'tools'] },
      { ref: 'magpie:group/daily-coding', providerId: 'magpie', id: 'group/daily-coding', name: 'daily-coding · routing group', via: 'local_endpoint', contextWindow: 1000000, capabilities: ['chat', 'vision', 'tools'] },
      { ref: 'magpie:group/fast-review', providerId: 'magpie', id: 'group/fast-review', name: 'fast-review · routing group', via: 'local_endpoint', contextWindow: 200000, capabilities: ['chat', 'tools'] },
      {
        ref: 'magpie:claude/claude-opus-5-5',
        providerId: 'magpie',
        id: 'claude/claude-opus-5-5',
        name: 'Claude Opus 5.5 · Claude Code',
        via: 'local_endpoint',
        contextWindow: 1000000,
        capabilities: ['chat', 'vision', 'tools'],
        pricing: { source: 'account', inputPerM: 4, outputPerM: 20, cacheReadPerM: 0.2, cacheWritePerM: 5 },
      },
      {
        ref: 'magpie:claude/claude-sonnet-5-5',
        providerId: 'magpie',
        id: 'claude/claude-sonnet-5-5',
        name: 'Claude Sonnet 5.5 · Claude Code',
        via: 'local_endpoint',
        contextWindow: 1000000,
        capabilities: ['chat', 'vision', 'tools'],
        pricing: { source: 'account', inputPerM: 2, outputPerM: 10, cacheReadPerM: 0.1, cacheWritePerM: 2.5 },
      },
      {
        ref: 'magpie:claude/claude-haiku-5-5',
        providerId: 'magpie',
        id: 'claude/claude-haiku-5-5',
        name: 'Claude Haiku 5.5 · Claude Code',
        via: 'local_endpoint',
        contextWindow: 1000000,
        capabilities: ['chat', 'vision', 'tools'],
        pricing: { source: 'account', inputPerM: 0.1, outputPerM: 0.5, cacheReadPerM: 0.01, cacheWritePerM: 0.125 },
      },
      {
        ref: 'magpie:codex/gpt-5.3-codex',
        providerId: 'magpie',
        id: 'codex/gpt-5.3-codex',
        name: 'GPT-5.3 Codex · Codex',
        via: 'local_endpoint',
        contextWindow: 400000,
        capabilities: ['chat', 'vision', 'tools'],
        pricing: { source: 'account', inputPerM: 1.75, outputPerM: 14, cacheReadPerM: 0.175 },
      },
      {
        ref: 'magpie:codex/gpt-5.4',
        providerId: 'magpie',
        id: 'codex/gpt-5.4',
        name: 'GPT-5.4 · Codex',
        via: 'local_endpoint',
        contextWindow: 400000,
        capabilities: ['chat', 'vision', 'tools'],
        pricing: { source: 'account', inputPerM: 2.5, outputPerM: 15, cacheReadPerM: 0.25 },
      },
      {
        ref: 'magpie:gemini/gemini-2.5-pro',
        providerId: 'magpie',
        id: 'gemini/gemini-2.5-pro',
        name: 'Gemini 2.5 Pro · Gemini CLI',
        via: 'local_endpoint',
        contextWindow: 1000000,
        capabilities: ['chat', 'vision', 'tools'],
        pricing: { source: 'account', inputPerM: 1.25, outputPerM: 10, cacheReadPerM: 0.31 },
      },
      {
        ref: 'magpie:codex/o4-mini',
        providerId: 'magpie',
        id: 'codex/o4-mini',
        name: 'o4-mini · Codex',
        via: 'local_endpoint',
        contextWindow: 200000,
        capabilities: ['chat', 'reasoning', 'tools'],
        pricing: { source: 'account', inputPerM: 1.1, outputPerM: 4.4, cacheReadPerM: 0.275 },
      },
    ],
  },
  {
    id: 'deepseek',
    name: 'DeepSeek',
    methods: ['api_key', 'env_key'],
    envVars: ['DEEPSEEK_API_KEY'],
    envKeyPresent: false,
    docsUrl: 'https://platform.deepseek.com',
    notes: 'Direct DeepSeek API with HTTP 402 automatic credit failover.',
    connection: { method: 'api_key', connectedAt: '2026-12-06T12:05:00.000Z', maskedKey: 'sk-d••••live' },
    models: [
      {
        ref: 'deepseek:deepseek-reasoner',
        providerId: 'deepseek',
        id: 'deepseek-reasoner',
        name: 'DeepSeek Reasoner (R1)',
        via: 'api_key',
        contextWindow: 128000,
        capabilities: ['chat', 'reasoning'],
        pricing: { source: 'provider', inputPerM: 0.55, outputPerM: 2.19, cacheReadPerM: 0.14 },
      },
      {
        ref: 'deepseek:deepseek-chat',
        providerId: 'deepseek',
        id: 'deepseek-chat',
        name: 'DeepSeek Chat',
        via: 'api_key',
        contextWindow: 128000,
        capabilities: ['chat', 'tools'],
        pricing: { source: 'provider', inputPerM: 0.27, outputPerM: 1.1, cacheReadPerM: 0.07 },
      },
    ],
  },
  {
    id: 'anthropic',
    name: 'Anthropic',
    methods: ['api_key', 'env_key', 'cli'],
    envVars: ['ANTHROPIC_API_KEY'],
    envKeyPresent: false,
    docsUrl: 'https://docs.anthropic.com',
    notes: '',
    connection: { method: 'api_key', connectedAt: '2026-12-06T12:10:00.000Z', maskedKey: 'sk-a••••live' },
    models: [
      {
        ref: 'anthropic:claude-opus-5-5',
        providerId: 'anthropic',
        id: 'claude-opus-5-5',
        name: 'Claude Opus 5.5',
        via: 'api_key',
        contextWindow: 1000000,
        capabilities: ['chat', 'vision', 'tools'],
        pricing: { source: 'provider', inputPerM: 4, outputPerM: 20, cacheReadPerM: 0.2, cacheWritePerM: 5 },
      },
      {
        ref: 'anthropic:claude-sonnet-5-5',
        providerId: 'anthropic',
        id: 'claude-sonnet-5-5',
        name: 'Claude Sonnet 5.5',
        via: 'api_key',
        contextWindow: 1000000,
        capabilities: ['chat', 'vision', 'tools'],
        pricing: { source: 'provider', inputPerM: 2, outputPerM: 10, cacheReadPerM: 0.1, cacheWritePerM: 2.5 },
      },
      {
        ref: 'anthropic:claude-haiku-5-5',
        providerId: 'anthropic',
        id: 'claude-haiku-5-5',
        name: 'Claude Haiku 5.5',
        via: 'api_key',
        contextWindow: 1000000,
        capabilities: ['chat', 'vision', 'tools'],
        pricing: { source: 'provider', inputPerM: 0.1, outputPerM: 0.5, cacheReadPerM: 0.01, cacheWritePerM: 0.125 },
      },
      {
        ref: 'anthropic:claude-haiku-4-5',
        providerId: 'anthropic',
        id: 'claude-haiku-4-5',
        name: 'Claude Haiku 4.5',
        via: 'api_key',
        contextWindow: 200000,
        capabilities: ['chat', 'vision', 'tools'],
        pricing: { source: 'provider', inputPerM: 1, outputPerM: 5, cacheReadPerM: 0.1, cacheWritePerM: 1.25 },
      },
    ],
  },
];

const app = await electron.launch({
  args: [root, ...(process.platform === 'linux' && process.env.CI ? ['--no-sandbox'] : [])],
  cwd: root,
  env: {
    ...process.env,
    AGENT_HQ_WORKSPACE: workspace,
    AGENT_HQ_CONFIG_DIR: config,
    AGENT_HQ_USER_DATA: userData,
    AGENT_HQ_NO_UPDATES: '1',
    MAGPIE_GATEWAY: '127.0.0.1:9',
    OLLAMA_HOST: '127.0.0.1:9',
  },
});

try {
  const page = await app.firstWindow();
  await page.setViewportSize({ width: 1600, height: 960 });
  await page.emulateMedia({ colorScheme: 'dark' });

  await page.route('**/api/connections', (route) => route.fulfill({ json: { ok: true, providers: PROVIDERS } }));
  await page.route('**/api/magpie/**', (route) =>
    route.fulfill({ json: route.request().url().includes('/quotas') ? { ok: true, quotas: [] } : { ok: true, results: [] } }),
  );
  await page.route('**/api/chat', async (route) => {
    const reply = [
      'Based on `README.md` and `src/engine/failover.ts`:',
      '',
      '- **What Agent HQ does:** Plans tasks with **Sovereign**, runs independent waves in parallel inside isolated Git worktrees, enforces N+1 senior & Sentinel QA reviews, and tracks durable verification state in `.agent-hq/progress/goals.json`.',
      '- **Multi-provider failover:** Combines **Magpie gateway** (`group/smart-coding`), **DeepSeek** (`deepseek-reasoner`, with automatic `HTTP 402` balance failover), and direct **Anthropic** keys.',
      '- **Persistent memory:** Learns per-project lessons via BM25 + optional Ollama embeddings (`nomic-embed-text`) fused with `RRF (k=60)`.',
    ].join('\n');
    const events = [
      { type: 'start', model: 'magpie:claude/claude-sonnet-5-5', via: 'local_endpoint' },
      { type: 'delta', text: reply },
      { type: 'done', usage: { inputTokens: 280, outputTokens: 145 }, latencyMs: 420 },
    ].map((e) => `data: ${JSON.stringify(e)}\n\n`).join('');
    await route.fulfill({ status: 200, headers: { 'content-type': 'text/event-stream' }, body: events });
  });

  await page.waitForFunction(() => localStorage.getItem('agent-hq.state'));
  const nav = page.getByRole('navigation', { name: 'Primary' });
  const themeBtn = nav.getByRole('button', { name: /^Theme:/ });
  for (let i = 0; i < 4; i += 1) {
    const label = await themeBtn.getAttribute('aria-label');
    if (label?.startsWith('Theme: Dark.')) break;
    await themeBtn.click();
  }

  await page.reload();
  await page.waitForSelector('nav[aria-label="Primary"]');

  // Assign role defaults so Sovereign and team have models active
  await nav.getByRole('button', { name: 'Connections', exact: true }).click();
  await page.getByRole('tab', { name: 'Role defaults', exact: true }).click();
  await page.getByRole('button', { name: 'Fill empty roles', exact: true }).click();
  await nav.getByRole('button', { name: 'Workspace', exact: true }).click();

  // Open Files & Terminal workbench alongside Chat-first orchestrator answer
  await page.getByRole('button', { name: 'Toggle explorer (Ctrl+B)', exact: true }).click();
  await page.getByRole('button', { name: 'Toggle bottom panel (Ctrl+J)', exact: true }).click();
  await page.getByRole('tab', { name: 'Ask', exact: true }).click();
  await page.getByRole('textbox', { name: 'Message Sovereign' }).fill('Summarize how Agent HQ coordinates providers, failover, and persistent memory.');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await page.getByText('Multi-provider failover:').waitFor({ state: 'visible', timeout: 15_000 });
  await page.waitForTimeout(450);
  await page.screenshot({ path: path.join(outDir, 'desktop.png') });

  // Switch to Connections -> Models to showcase all connected models across Magpie, DeepSeek, and Anthropic
  await nav.getByRole('button', { name: 'Connections', exact: true }).click();
  await page.getByRole('tab', { name: 'Models', exact: true }).click();
  await page.getByText('deepseek:deepseek-reasoner').waitFor({ state: 'visible', timeout: 10_000 });
  await page.waitForTimeout(350);
  await page.screenshot({ path: path.join(outDir, 'desktop-magpie.png') });
  console.log('Captured desktop.png and desktop-magpie.png cleanly.');
} finally {
  await app.close();
  fs.rmSync(base, { recursive: true, force: true });
}
