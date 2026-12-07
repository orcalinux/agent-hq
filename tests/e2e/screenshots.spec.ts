import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Locator, type Page, type Route } from '@playwright/test';
import { E2E_WORKSPACE, resetFixtureWorkspace } from './fixture';
import { pick } from './mocks';

/** Regenerates docs/screenshots/*.png from deterministic v0.30.0 runs:
 *   AGENT_HQ_SCREENSHOTS=1 npm run test:e2e -- screenshots
 */
const OUT = path.resolve('docs/screenshots');

test.skip(!process.env.AGENT_HQ_SCREENSHOTS, 'Set AGENT_HQ_SCREENSHOTS=1 to regenerate docs/screenshots.');
test.use({ viewport: { width: 1600, height: 960 } });

const shot = (page: Page, name: string) => page.screenshot({ path: path.join(OUT, `${name}.png`) });

const SCREENSHOT_PROVIDERS = [
  {
    id: 'magpie',
    name: 'Magpie gateway',
    methods: ['local_endpoint'],
    envVars: ['MAGPIE_GATEWAY'],
    envKeyPresent: false,
    docsUrl: 'https://usemagpie.ai',
    notes: 'Uses the models, routing groups, subscriptions and failover you set up in Magpie, through its local gateway.',
    connection: { method: 'local_endpoint', connectedAt: '2026-12-06T12:00:00.000Z', endpointUrl: 'http://127.0.0.1:3425' },
    models: [
      { ref: 'magpie:group/smart-coding', providerId: 'magpie', id: 'group/smart-coding', name: 'smart-coding · routing group', via: 'local_endpoint', capabilities: ['chat', 'tools'] },
      { ref: 'magpie:group/daily-coding', providerId: 'magpie', id: 'group/daily-coding', name: 'daily-coding · routing group', via: 'local_endpoint', capabilities: ['chat', 'tools'] },
      { ref: 'magpie:claude/claude-opus-5-5', providerId: 'magpie', id: 'claude/claude-opus-5-5', name: 'Claude Opus 5.5', via: 'local_endpoint', capabilities: ['chat', 'tools'] },
      { ref: 'magpie:claude/claude-sonnet-5-5', providerId: 'magpie', id: 'claude/claude-sonnet-5-5', name: 'Claude Sonnet 5.5', via: 'local_endpoint', capabilities: ['chat', 'tools'] },
      { ref: 'magpie:claude/claude-haiku-5-5', providerId: 'magpie', id: 'claude/claude-haiku-5-5', name: 'Claude Haiku 5.5', via: 'local_endpoint', capabilities: ['chat', 'tools'] },
      { ref: 'magpie:codex/gpt-5.3-codex', providerId: 'magpie', id: 'codex/gpt-5.3-codex', name: 'GPT-5.3 Codex', via: 'local_endpoint', capabilities: ['chat', 'tools'] },
    ],
  },
  {
    id: 'deepseek',
    name: 'DeepSeek',
    methods: ['api_key', 'env_key'],
    envVars: ['DEEPSEEK_API_KEY'],
    envKeyPresent: false,
    docsUrl: 'https://platform.deepseek.com',
    notes: 'Direct DeepSeek API with automatic HTTP 402 credit failover.',
    connection: { method: 'api_key', connectedAt: '2026-12-06T12:05:00.000Z', maskedKey: 'sk-d••••live' },
    models: [
      { ref: 'deepseek:deepseek-reasoner', providerId: 'deepseek', id: 'deepseek-reasoner', name: 'DeepSeek Reasoner (R1)', via: 'api_key', capabilities: ['chat', 'reasoning'] },
      { ref: 'deepseek:deepseek-chat', providerId: 'deepseek', id: 'deepseek-chat', name: 'DeepSeek Chat', via: 'api_key', capabilities: ['chat'] },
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
      { ref: 'anthropic:claude-sonnet-5-5', providerId: 'anthropic', id: 'claude-sonnet-5-5', name: 'Claude Sonnet 5.5', via: 'api_key', capabilities: ['chat', 'tools'] },
      { ref: 'anthropic:claude-haiku-5-5', providerId: 'anthropic', id: 'claude-haiku-5-5', name: 'Claude Haiku 5.5', via: 'api_key', capabilities: ['chat', 'tools'] },
    ],
  },
];

const PARALLEL_OFFICE_PLAN = {
  summary: 'Ship checkout UI, DeepSeek 402 failover, progress API verification, and collision-free office checks.',
  tasks: [
    { id: 't1', title: 'Build responsive checkout drawer & live diff preview', description: 'Update src/greeting.ts for the checkout banner.', stage: 'implementation', agentId: 'agent-frontend', priority: 'high', dependsOn: [] },
    { id: 't2', title: 'Add DeepSeek 402 failover & streaming SSE parser', description: 'Add subtract helper and error mapping in src/math.ts.', stage: 'implementation', agentId: 'agent-backend', priority: 'high', dependsOn: [] },
    { id: 't3', title: 'Write Playwright checks for collision-free office bubbles', description: 'Validate adjacent desk bubble spacing in docs/CHANGES.md.', stage: 'implementation', agentId: 'agent-intern-1', priority: 'medium', dependsOn: [] },
    { id: 't4', title: 'Verify persistent progress ledger checkpoints & API', description: 'Cross-check verified checklist gating and handoff notes.', stage: 'implementation', agentId: 'agent-intern-2', priority: 'medium', dependsOn: [] },
    { id: 't5', title: 'Document failover priority & architecture handoff', description: 'Summarize verified changes in docs/CHANGES.md.', stage: 'architecture', agentId: 'agent-architect', priority: 'low', dependsOn: ['t1', 't2', 't3', 't4'] },
  ],
};

function sseReply(text: string, model = 'magpie:group/daily-coding'): string {
  return [
    { type: 'start', model, via: 'local_endpoint' },
    { type: 'delta', text },
    { type: 'done', usage: { inputTokens: 420, outputTokens: 190 }, latencyMs: 14 },
  ].map((e) => `data: ${JSON.stringify(e)}\n\n`).join('');
}

async function ensureTheme(nav: Locator, target: 'Light' | 'Dark') {
  const btn = nav.getByRole('button', { name: /^Theme:/ });
  for (let i = 0; i < 4; i += 1) {
    const label = await btn.getAttribute('aria-label');
    if (label?.startsWith(`Theme: ${target}.`)) return;
    await btn.click();
  }
}

async function assertNoOfficeOverlaps(page: Page, expectedMinBubbles: number) {
  const layout = await page.evaluate(() => {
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
    const overlaps = (boxes: ReturnType<typeof readBoxes>) => {
      const hits: Array<[string, string]> = [];
      for (let i = 0; i < boxes.length; i += 1) {
        const a = boxes[i];
        for (let j = i + 1; j < boxes.length; j += 1) {
          const b = boxes[j];
          if (a.left < b.right - 0.5 && a.right > b.left + 0.5 && a.top < b.bottom - 0.5 && a.bottom > b.top + 0.5) {
            hits.push([a.id, b.id]);
          }
        }
      }
      return hits;
    };
    const bubbles = readBoxes('[data-office-bubble]');
    const pills = readBoxes('[data-agent-pill]');
    const outOfBounds = planRect
      ? bubbles.filter((b) => b.left < planRect.left - 1 || b.right > planRect.right + 1 || b.top < planRect.top - 1 || b.bottom > planRect.bottom + 1).map((b) => b.id)
      : ['missing-floor-plan'];
    return { bubbleCount: bubbles.length, bubbleOverlaps: overlaps(bubbles), pillOverlaps: overlaps(pills), outOfBounds };
  });

  expect(layout.bubbleCount).toBeGreaterThanOrEqual(expectedMinBubbles);
  expect(layout.bubbleOverlaps).toEqual([]);
  expect(layout.pillOverlaps).toEqual([]);
  expect(layout.outOfBounds).toEqual([]);
}

async function setupRichRoutes(page: Page, waveGate?: Promise<void>) {
  await page.route('**/api/magpie/**', (route) =>
    route.fulfill({ json: route.request().url().includes('/quotas') ? { ok: true, quotas: [] } : { ok: true, results: [] } }),
  );
  await page.route('**/api/connections', (route) => route.fulfill({ json: { ok: true, providers: SCREENSHOT_PROVIDERS } }));
  await page.route('**/api/connections/detect', (route) =>
    route.fulfill({
      json: {
        ok: true,
        clis: [
          { binary: 'claude', detected: true, signedIn: true, executionSupported: true, purpose: 'Claude Code CLI — model execution with its own sign-in' },
          { binary: 'codex', detected: false, executionSupported: true, purpose: 'OpenAI Codex CLI — model execution with its own sign-in' },
          { binary: 'gemini', detected: false, executionSupported: true, purpose: 'Gemini CLI — model execution with its own sign-in' },
        ],
        installs: {
          claude: { name: 'Claude Code', command: 'npm i -g @anthropic-ai/claude-code', url: 'https://docs.claude.com/en/docs/claude-code/setup' },
          codex: { name: 'Codex CLI', command: 'npm i -g @openai/codex', url: 'https://github.com/openai/codex' },
          gemini: { name: 'Gemini CLI', command: 'npm i -g @google/gemini-cli', url: 'https://github.com/google/gemini-cli' },
          ollama: { name: 'Ollama', command: 'curl -fsSL https://ollama.com/install.sh | sh', url: 'https://ollama.com/download' },
          magpie: { name: 'Magpie', command: 'curl -fsSL https://usemagpie.ai/install.sh | sh', url: 'https://usemagpie.ai' },
        },
        ollama: { reachable: true, endpoint: 'http://127.0.0.1:11434', models: 1 },
        magpie: { reachable: true, endpoint: 'http://127.0.0.1:3425', models: 6 },
      },
    }),
  );

  await page.route('**/api/chat', async (route: Route) => {
    const body = route.request().postDataJSON() as { system: string; messages: Array<{ content: string }> };
    const user = body.messages[body.messages.length - 1].content;
    let reply: string;

    if (body.system.includes('Mode: PLAN')) {
      reply = JSON.stringify(PARALLEL_OFFICE_PLAN);
    } else if (body.system.includes('long-term memory')) {
      reply = JSON.stringify({
        lessons: [
          { agentId: 'agent-frontend', kind: 'convention', text: 'Recompute Office speech bubble boxes with ResizeObserver after multi-line wraps.' },
          { agentId: 'agent-backend', kind: 'pitfall', text: 'Treat DeepSeek HTTP 402 balance responses as immediate cross-provider failover triggers.' },
        ],
      });
    } else if (body.system.includes('You are the N+1 senior mentor reviewing')) {
      reply = 'VERDICT: APPROVE\nNOTES: Verified adjacent desk assertions and checkpoint API cleanly.';
    } else if (body.system.includes('"verdict"')) {
      reply = JSON.stringify({ verdict: 'approve', summary: 'All 5 parallel tasks verified without conflicts.', issues: [] });
    } else {
      const taskTitle = /Your task: (.+)/.exec(user)?.[1] ?? '';
      const isParallelWave = PARALLEL_OFFICE_PLAN.tasks.slice(0, 4).some((t) => t.title === taskTitle);
      if (isParallelWave && waveGate) await waveGate;
      if (taskTitle === PARALLEL_OFFICE_PLAN.tasks[0].title) {
        reply = "Implemented checkout drawer.\n```ts path=src/greeting.ts\nexport const greeting = 'Welcome to Agent HQ Checkout';\n```";
      } else if (taskTitle === PARALLEL_OFFICE_PLAN.tasks[1].title) {
        reply = 'Added subtract helper and DeepSeek failover hook.\n```ts path=src/math.ts\nexport const add = (a: number, b: number) => a + b;\nexport const subtract = (a: number, b: number) => a - b;\n```';
      } else if (taskTitle === PARALLEL_OFFICE_PLAN.tasks[2].title) {
        reply = 'Added Playwright bubble overlap assertion.\n```ts path=tests/office-bubbles.spec.ts\nexport const minBubbleGapPx = 10;\n```';
      } else if (taskTitle === PARALLEL_OFFICE_PLAN.tasks[3].title) {
        reply = 'Verified progress checkpoint transitions.\n```ts path=src/progress-check.ts\nexport const verifiedRequiresExitZero = true;\n```';
      } else if (taskTitle === PARALLEL_OFFICE_PLAN.tasks[4].title) {
        reply = 'Architecture handoff documented.\n```md path=docs/CHANGES.md\n# Verified Changes\n\n- Responsive checkout drawer\n- DeepSeek 402 failover\n- Collision-free office speech layout\n```';
      } else {
        reply = `Verified ${taskTitle}.\n\`\`\`md path=docs/NOTES.md\nVerified ${taskTitle}.\n\`\`\``;
      }
    }

    await route.fulfill({
      status: 200,
      headers: { 'content-type': 'text/event-stream' },
      body: sseReply(reply),
    });
  });
}

test('capture README screenshots across v0.30.0 views', async ({ page }) => {
  test.setTimeout(150_000);
  resetFixtureWorkspace();
  let releaseWave!: () => void;
  const waveGate = new Promise<void>((resolve) => { releaseWave = resolve; });
  await setupRichRoutes(page, waveGate);

  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/');
  const nav = page.getByRole('navigation', { name: 'Primary' });
  const go = (view: string) => nav.getByRole('button', { name: view, exact: true }).click();
  await ensureTheme(nav, 'Dark');

  await go('Connections');
  await page.waitForTimeout(350);
  await shot(page, 'connections');
  await page.getByRole('tab', { name: 'Role defaults' }).click();
  await page.waitForTimeout(300);
  await page.getByRole('button', { name: 'Fill empty roles' }).click();
  await page.waitForTimeout(200);
  await shot(page, 'role-defaults');

  await go('Settings');
  const parallelTabs = page.getByRole('tablist', { name: 'Tasks running at once' });
  await parallelTabs.getByRole('tab', { name: '5', exact: true }).click();

  await go('Workspace');
  await page.getByRole('tab', { name: 'Plan' }).click();
  await pick(page, 'Team strategy', 'Only use my existing agents');
  await page.getByRole('textbox', { name: 'Message Sovereign' }).fill('Build checkout UI, add DeepSeek 402 failover, and verify office bubbles.');
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(page.getByText('Proposed plan · 5 tasks')).toBeVisible();
  await page.getByRole('button', { name: 'Approve & run' }).click();

  // Wait for all 4 parallel adjacent agents to begin working simultaneously
  await go('Agents');
  await page.getByRole('tab', { name: 'Office', exact: true }).click();
  for (const id of ['agent-frontend', 'agent-backend', 'agent-intern-1', 'agent-intern-2']) {
    await expect(page.locator(`[data-office-bubble="${id}"]`)).toBeVisible({ timeout: 15_000 });
  }
  await page.getByRole('radio', { name: 'Night' }).click();
  await page.waitForTimeout(550);
  await assertNoOfficeOverlaps(page, 4);
  await shot(page, 'office');

  // Switch to Day lighting + Light theme with the exact same 4 adjacent neighbors talking
  await ensureTheme(nav, 'Light');
  await page.getByRole('radio', { name: 'Day' }).click();
  await page.waitForTimeout(550);
  await assertNoOfficeOverlaps(page, 4);
  await shot(page, 'office-day');

  // Restore Auto lighting & Dark theme for mid-run Graph and Tasks Kanban captures
  await page.getByRole('radio', { name: 'Auto' }).click();
  await ensureTheme(nav, 'Dark');
  await page.getByRole('tab', { name: 'Graph', exact: true }).click();
  await page.waitForTimeout(600);
  await shot(page, 'agents');

  await go('Tasks');
  await page.waitForTimeout(450);
  await shot(page, 'tasks');

  // Complete the run cleanly
  releaseWave();
  await go('Workspace');
  await expect(page.getByText(/Run completed and approved by QA/)).toBeVisible({ timeout: 35_000 });

  await go('Reports');
  await page.waitForTimeout(400);
  await shot(page, 'reports');

  await go('Settings');
  await page.getByRole('radio', { name: /Auto-apply changes/ }).click();
  await page.getByRole('button', { name: 'Turn on auto-apply' }).click();
  await page.getByRole('navigation', { name: 'Settings sections' }).getByRole('button', { name: 'Appearance', exact: true }).click();
  await page.waitForTimeout(550);
  await shot(page, 'settings');

  // Light theme Workspace shots:
  // 1) workspace.png: Chat-first hero with right-hand workbench showing math.ts diff & pending changes
  // 2) workspace-light.png: Clean pure Chat-first view with right workbench toggled off
  // 3) workspace-collapsed.png: Collapsed icon-rail sidebar + Code IDE layout
  await ensureTheme(nav, 'Light');
  await go('Workspace');
  const changesToggle = page.getByRole('button', { name: 'Toggle changes', exact: true });
  if ((await changesToggle.getAttribute('aria-pressed')) !== 'true') {
    await changesToggle.click();
  }
  const workbench = page.getByRole('region', { name: 'Code and diffs panel' });
  await workbench.getByRole('tab', { name: /^Changes/ }).click();
  await workbench.getByRole('button', { name: 'Diff', exact: true }).nth(1).click();
  await page.waitForTimeout(450);
  await shot(page, 'workspace');

  await page.getByRole('button', { name: 'Toggle code panel', exact: true }).click();
  await page.waitForTimeout(400);
  await shot(page, 'workspace-light');

  await page.getByRole('button', { name: 'Code', exact: true }).click();
  await nav.getByRole('button', { name: /Collapse/ }).click();
  await page.waitForTimeout(550);
  await shot(page, 'workspace-collapsed');
});

const DEMO_LESSONS: Array<{ agentId: string; kind: string; text: string; reinforced: number; uses: number; daysAgo: number; pinned?: boolean }> = [
  { agentId: 'agent-frontend', kind: 'convention', text: 'Use Office 2D collision layout with SVG leader lines whenever adjacent desks speak simultaneously.', reinforced: 3, uses: 9, daysAgo: 2, pinned: true },
  { agentId: 'agent-frontend', kind: 'pitfall', text: 'Replace element.scrollIntoView() with scrollItemIntoContainer() inside drawers and Settings panels.', reinforced: 2, uses: 6, daysAgo: 7, pinned: true },
  { agentId: 'agent-frontend', kind: 'decision', text: 'Dialogs and side panels share Dialog focus restoration and Escape dismiss handling.', reinforced: 1, uses: 4, daysAgo: 14 },
  { agentId: 'agent-frontend', kind: 'preference', text: 'Default UI font to IBM Plex Sans Arabic and code views to JetBrains Mono.', reinforced: 0, uses: 2, daysAgo: 21 },
  { agentId: 'agent-backend', kind: 'pitfall', text: 'Classify DeepSeek HTTP 402 balance errors under quota failover instead of retrying the same key.', reinforced: 2, uses: 7, daysAgo: 1 },
  { agentId: 'agent-backend', kind: 'fact', text: 'Persist run checkpoints atomically via temp-file rename inside .agent-hq/progress/goals.json.', reinforced: 1, uses: 4, daysAgo: 12 },
  { agentId: 'agent-backend', kind: 'convention', text: 'Block SSRF redirects, lookalike hostnames, and symlink escapes across every workspace/network helper.', reinforced: 1, uses: 3, daysAgo: 25 },
  { agentId: 'agent-qa', kind: 'pitfall', text: 'Require verification exit 0 before promoting any Persistent Progress item from completed to verified.', reinforced: 2, uses: 5, daysAgo: 5 },
  { agentId: 'agent-qa', kind: 'convention', text: 'Enforce strict DOM bounding-box overlap assertions across Day and Night Office lighting checks.', reinforced: 1, uses: 3, daysAgo: 16 },
  { agentId: 'agent-architect', kind: 'decision', text: 'Fuse BM25 keyword scores with Ollama nomic-embed-text vectors via RRF (k=60) for semantic recall.', reinforced: 2, uses: 6, daysAgo: 9 },
  { agentId: 'agent-intern-1', kind: 'pitfall', text: 'Scope Playwright getByRole("tab") queries inside a named tablist when numeric tab labels coexist.', reinforced: 1, uses: 2, daysAgo: 3 },
  { agentId: 'team', kind: 'preference', text: 'Keep API keys sealed in secret.key/OS keychain and exclude secrets from portable profile exports.', reinforced: 1, uses: 8, daysAgo: 18 },
];

test('capture Growth, Memory, and Persistent Progress screenshots', async ({ page }) => {
  test.setTimeout(90_000);
  resetFixtureWorkspace();
  const now = Date.now();
  const day = 24 * 3600 * 1000;
  const sources = ['qa', 'reflection', 'mentor', 'user'];

  const lessons = DEMO_LESSONS.map((row, i) => ({
    id: `demo-${i}`,
    agentId: row.agentId,
    kind: row.kind,
    text: row.text,
    source: sources[i % sources.length],
    createdAt: now - row.daysAgo * day,
    updatedAt: now - Math.max(0, row.daysAgo - 1) * day,
    reinforced: row.reinforced,
    uses: row.uses,
    ...(row.pinned ? { pinned: true } : {}),
  }));
  fs.mkdirSync(path.join(E2E_WORKSPACE, '.agent-hq/memory'), { recursive: true });
  fs.writeFileSync(path.join(E2E_WORKSPACE, '.agent-hq/memory/lessons.json'), JSON.stringify({ version: 1, lessons }, null, 2));

  const progressStore = {
    version: 1,
    activeGoalId: 'goal-v30-hardening',
    keepLocal: false,
    goals: [
      {
        id: 'goal-v30-hardening',
        title: 'Multi-session release hardening & provider failover',
        summary: 'Maintain durable verified checklists and handoffs across chats, IDE restarts, and model switches until every gate passes.',
        status: 'active',
        verifyCommand: 'npm run typecheck && npm test',
        acceptanceCriteria: [
          'DeepSeek HTTP 402 quota errors automatically fail over in configured provider order',
          'Parallel Office desk speech bubbles maintain >= 10px spacing with zero text overlap',
          'Only passing verification runs or explicit review sign-off mark items verified',
        ],
        decisions: [
          'Persist durable state atomically in .agent-hq/progress/goals.json + auto-rendered PROGRESS.md',
          'Fuse BM25 keyword scores with Ollama embeddings (RRF k=60) without sending project memory off-device',
        ],
        items: [
          { id: 'it-1', title: 'Configurable provider failover order & retry cap', status: 'verified', ownerAgentId: 'agent-backend', verificationCommand: 'npm test', verifiedAt: now - 3 * 3600 * 1000, updatedAt: now - 3 * 3600 * 1000 },
          { id: 'it-2', title: 'Collision-free Office speech bubble solver', status: 'verified', ownerAgentId: 'agent-frontend', verificationCommand: 'npm run test:e2e', verifiedAt: now - 2 * 3600 * 1000, updatedAt: now - 2 * 3600 * 1000 },
          { id: 'it-3', title: 'Portable secret-free Settings profile export/import', status: 'verified', ownerAgentId: 'agent-architect', verificationCommand: 'npm test', verifiedAt: now - 5400 * 1000, updatedAt: now - 5400 * 1000 },
          { id: 'it-4', title: 'Sharded cross-OS Playwright & Windows CRLF CI checks', status: 'in_progress', ownerAgentId: 'agent-qa', notes: 'Verifying Windows Vite SSR import guard.', updatedAt: now - 900 * 1000 },
          { id: 'it-5', title: 'Regenerate v0.30.0 screenshots & architecture diagrams', status: 'pending', ownerAgentId: 'agent-frontend', updatedAt: now - 600 * 1000 },
        ],
        checkpoints: [
          {
            id: 'cp-1',
            timestamp: now - 3 * 3600 * 1000,
            summary: 'Implemented failover priority list, DeepSeek 402 detector, and RetryPolicy normalization.',
            completedItemIds: ['it-1', 'it-2'],
            touchedFiles: ['src/engine/failover.ts', 'src/engine/retry.ts', 'src/components/agents/office/bubbleLayout.ts'],
            verification: { command: 'npm test', exitCode: 0 },
            qaVerdict: 'approve',
            nextHandoff: 'Verify portable profile schema import bounds and run built Playwright shards.',
            source: 'auto',
          },
          {
            id: 'cp-2',
            timestamp: now - 900 * 1000,
            summary: 'All 79 unit suites passed (518 tests); Windows CI green after CRLF benchmark guard.',
            completedItemIds: ['it-1', 'it-2', 'it-3'],
            touchedFiles: ['src/utils/profileExport.ts', 'scripts/benchmark.mjs', 'tests/unit/securityFuzz.test.ts'],
            verification: { command: 'npm run typecheck && npm test', exitCode: 0 },
            qaVerdict: 'approve',
            nextHandoff: 'Capture updated Office, Memory, and Progress screenshots and update README architecture diagrams.',
            source: 'manual',
          },
        ],
        createdAt: now - 4 * 3600 * 1000,
        updatedAt: now - 900 * 1000,
      },
    ],
  };
  fs.mkdirSync(path.join(E2E_WORKSPACE, '.agent-hq/progress'), { recursive: true });
  fs.writeFileSync(path.join(E2E_WORKSPACE, '.agent-hq/progress/goals.json'), JSON.stringify(progressStore, null, 2));

  await setupRichRoutes(page);
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/');
  const nav = page.getByRole('navigation', { name: 'Primary' });
  await ensureTheme(nav, 'Dark');

  await nav.getByRole('button', { name: 'Connections', exact: true }).click();
  await page.getByRole('tab', { name: 'Role defaults' }).click();
  await page.getByRole('button', { name: 'Fill empty roles' }).click();

  await nav.getByRole('button', { name: 'Tasks', exact: true }).click();
  await page.getByRole('tab', { name: 'Progress', exact: true }).click();
  await expect(page.getByText('Multi-session release hardening & provider failover')).toBeVisible();
  await page.waitForTimeout(450);
  await shot(page, 'progress');

  await nav.getByRole('button', { name: 'Growth', exact: true }).click();
  await expect(page.getByTestId('growth-card').first()).toHaveAttribute('aria-label', 'Pulse growth');
  await page.waitForTimeout(550);
  await shot(page, 'growth');

  await page.getByRole('button', { name: "Open Pulse's memory" }).click();
  const pulseDrawer = page.getByRole('complementary', { name: 'Pulse' });
  await expect(pulseDrawer).toBeVisible();
  await expect(pulseDrawer.getByTestId('lesson').first()).toBeVisible();
  await page.evaluate(() => {
    const drawer = document.querySelector('[aria-label="Pulse"]');
    const heading = [...(drawer?.querySelectorAll('h3, p, div') ?? [])].find((el) => el.textContent?.trim() === 'Memory');
    const card = heading?.closest('.rounded-2xl') ?? heading?.parentElement?.parentElement?.parentElement;
    const scroller = drawer?.querySelector('.overflow-y-auto') ?? card?.closest('.overflow-y-auto');
    if (card && scroller) {
      const cRect = card.getBoundingClientRect();
      const sRect = scroller.getBoundingClientRect();
      scroller.scrollTop += cRect.top - sRect.top - 8;
    }
  });
  await page.waitForTimeout(350);
  await shot(page, 'memory');
});
