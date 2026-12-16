import { expect, test, type Page } from '@playwright/test';
import { mockProvider } from './mocks';

interface SeededAgent {
  id: string;
  name: string;
  title: string;
  role: 'manager' | 'architect' | 'frontend' | 'backend' | 'qa' | 'intern';
  department: 'Executive' | 'Architecture' | 'Engineering' | 'Quality & Security' | 'Incubator';
  avatar: string;
  accentColor: string;
  systemPrompt: string;
  model: string;
  capabilities: string[];
  reviewResponsibilities: string;
  taskHistory: never[];
  autonomyLevel: 'Autonomous';
  status: 'idle' | 'coding' | 'thinking' | 'reviewing';
  roomLocation: 'Executive Suite' | 'Architecture Lab' | 'Dev Bay' | 'QA Vault' | 'Incubator Pod';
  specialty?: string;
  taskProgress: number;
  thoughtStream: string[];
  velocityMetrics: { tasksCompleted: number; tasksFailed: number; totalDurationMs: number };
  tokenUsage: {
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
    estimatedCostUSD: number;
    unpricedTokens: number;
    calls: number;
  };
  canvasPosition: { x: number; y: number };
  currentTask?: string;
}

const DEPARTMENTS: Array<{
  department: SeededAgent['department'];
  roomLocation: SeededAgent['roomLocation'];
  role: SeededAgent['role'];
  color: string;
  specialty: string;
}> = [
  { department: 'Engineering', roomLocation: 'Dev Bay', role: 'backend', color: '#38bdf8', specialty: 'Distributed Systems' },
  { department: 'Engineering', roomLocation: 'Dev Bay', role: 'frontend', color: '#a855f7', specialty: 'Design Systems' },
  { department: 'Architecture', roomLocation: 'Architecture Lab', role: 'architect', color: '#6366f1', specialty: 'Cloud Platform' },
  { department: 'Quality & Security', roomLocation: 'QA Vault', role: 'qa', color: '#f59e0b', specialty: 'Security Audits' },
  { department: 'Incubator', roomLocation: 'Incubator Pod', role: 'intern', color: '#10b981', specialty: 'Automation' },
  { department: 'Executive', roomLocation: 'Executive Suite', role: 'manager', color: '#ec4899', specialty: 'Program Ops' },
];

function buildScaledOfficeState(theme: 'dark' | 'light') {
  const agents: Record<string, SeededAgent> = {};
  const now = Date.now() + 60_000; // Future-biased timestamp so 9s speaking window stays active throughout assertions.
  const activity: Array<{
    id: string;
    timestamp: number;
    clock: string;
    agentId: string;
    text: string;
    kind: string;
    level: string;
  }> = [];

  for (let i = 0; i < 36; i += 1) {
    // Force heavy overflow in Dev Bay (first 16 agents) plus spread across all other departments.
    const bucket = i < 16 ? DEPARTMENTS[i % 2] : DEPARTMENTS[i % DEPARTMENTS.length];
    const id = i === 0 ? 'agent-manager' : `agent-scale-${String(i).padStart(2, '0')}`;
    const name = i === 0 ? 'Sovereign' : `Scale${String(i).padStart(2, '0')}`;
    const isWorking = i < 20;
    agents[id] = {
      id,
      name,
      title: i === 0 ? 'Orchestrator' : `${bucket.specialty} Lead`,
      role: i === 0 ? 'manager' : bucket.role,
      department: i === 0 ? 'Executive' : bucket.department,
      avatar: name.slice(0, 2).toUpperCase(),
      accentColor: bucket.color,
      systemPrompt: `Specialist agent ${name}.`,
      model: '',
      capabilities: [bucket.specialty],
      reviewResponsibilities: `Review ${bucket.specialty} changes.`,
      taskHistory: [],
      autonomyLevel: 'Autonomous',
      status: isWorking ? 'coding' : 'idle',
      roomLocation: i === 0 ? 'Executive Suite' : bucket.roomLocation,
      specialty: bucket.specialty,
      taskProgress: isWorking ? 55 : 0,
      thoughtStream: [],
      velocityMetrics: { tasksCompleted: i % 7, tasksFailed: 0, totalDurationMs: (i % 7) * 1500 },
      tokenUsage: {
        promptTokens: 600 + i * 100,
        completionTokens: 400 + i * 150,
        totalTokens: 1000 + i * 250,
        estimatedCostUSD: 0,
        unpricedTokens: 1000 + i * 250,
        calls: i % 5,
      },
      canvasPosition: { x: 120 + (i % 6) * 180, y: 120 + Math.floor(i / 6) * 140 },
      ...(isWorking ? { currentTask: `Executing task batch #${i}` } : {}),
    };

    if (i < 20) {
      activity.push({
        id: `act-scale-${i}`,
        timestamp: now - i * 10,
        clock: '12:00:00',
        agentId: id,
        text: `${name} streaming live progress update on wing task ${i + 1}`,
        kind: 'message',
        level: 'info',
      });
    }
  }

  return {
    state: {
      agents,
      activity,
      themePreference: theme,
      themeMode: theme,
      activeView: 'agents',
      autoLearning: true,
      autoCreateSpecialists: true,
    },
    version: 2,
  };
}

async function openScaledOffice(page: Page, theme: 'dark' | 'light') {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => pageErrors.push(err.message));

  await mockProvider(page, 50);
  const seeded = buildScaledOfficeState(theme);
  await page.addInitScript((payload) => {
    window.localStorage.setItem('agent-hq.state', JSON.stringify(payload));
  }, seeded);

  await page.goto('/');
  await page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'Agents', exact: true }).click();
  await page.getByRole('tab', { name: 'Office', exact: true }).click();

  const floorPlan = page.locator('svg[aria-label="Office floor plan"]');
  await expect(floorPlan).toBeVisible();
  await expect(page.locator('[data-agent-pill]')).toHaveCount(36);
  // Allow layout effect to measure bubbles and settle placement.
  await page.waitForTimeout(300);

  return { consoleErrors, pageErrors, floorPlan };
}

for (const theme of ['dark', 'light'] as const) {
  test(`scalable office (${theme} theme): 36 agents, expansion wings, zero pill overlap, bubble cap, and HUD controls`, async ({ page }) => {
    const { consoleErrors, pageErrors, floorPlan } = await openScaledOffice(page, theme);

    // 1. Expansion wings render cleanly beyond base PLAN_H (760) and minimap scales proportionally.
    const planDims = await floorPlan.evaluate((el) => ({
      w: Number(el.getAttribute('width')),
      h: Number(el.getAttribute('height')),
    }));
    expect(planDims.w).toBeGreaterThanOrEqual(1200);
    expect(planDims.h, 'floor plan should expand vertically with annex wings for 36 agents').toBeGreaterThan(760);
    await expect(page.getByText(/· \d+ wings?/)).toBeVisible();

    const minimapSvg = page.locator('[aria-label="Minimap"] svg');
    await expect(minimapSvg).toBeVisible();
    const mini = await minimapSvg.evaluate((el) => ({
      w: Number(el.getAttribute('width')),
      h: Number(el.getAttribute('height')),
      viewBox: el.getAttribute('viewBox') || '',
    }));
    expect(mini.viewBox).toBe(`0 0 ${planDims.w} ${planDims.h}`);
    const planRatio = planDims.w / planDims.h;
    const miniRatio = mini.w / mini.h;
    expect(Math.abs(planRatio - miniRatio), 'minimap aspect ratio matches expanded floor plan').toBeLessThan(0.08);

    // 2. Strict pairwise bounding-box non-overlap check across all 36 agent pills.
    const pillBoxes = await page.locator('[data-agent-pill]').evaluateAll((els) =>
      els.map((el) => {
        const r = el.getBoundingClientRect();
        return {
          id: el.getAttribute('data-agent-pill') || '',
          left: r.left,
          right: r.right,
          top: r.top,
          bottom: r.bottom,
          width: r.width,
          height: r.height,
        };
      }),
    );
    expect(pillBoxes).toHaveLength(36);
    const overlaps: string[] = [];
    for (let i = 0; i < pillBoxes.length; i += 1) {
      const a = pillBoxes[i];
      expect(a.width, `pill ${a.id} has non-zero width`).toBeGreaterThan(0);
      expect(a.height, `pill ${a.id} has non-zero height`).toBeGreaterThan(0);
      for (let j = i + 1; j < pillBoxes.length; j += 1) {
        const b = pillBoxes[j];
        const intersects = a.left < b.right - 0.5 && a.right > b.left + 0.5 && a.top < b.bottom - 0.5 && a.bottom > b.top + 0.5;
        if (intersects) {
          overlaps.push(`${a.id} <-> ${b.id}`);
        }
      }
    }
    expect(overlaps, `Expected 0 overlapping agent pills, found: ${overlaps.join(', ')}`).toEqual([]);

    // 3. Simultaneous expanded bubbles capped <= 12, extra speakers show compact overflow indicators.
    const expandedCount = await page.locator('[data-office-bubble]').count();
    const overflowCount = await page.locator('[data-office-speaking-dot]').count();
    expect(expandedCount).toBeGreaterThan(0);
    expect(expandedCount).toBeLessThanOrEqual(12);
    expect(overflowCount, '20 speaking agents minus <=12 expanded leaves overflow indicators').toBeGreaterThanOrEqual(8);
    expect(expandedCount + overflowCount).toBe(20);

    // 4. Exercise HUD status filters (Working / Idle / All).
    const statusGroup = page.getByRole('group', { name: 'Filter agents by status' });
    await statusGroup.getByRole('button', { name: /Working/ }).click();
    const jumpRegion = page.getByRole('region', { name: 'Agent quick jump' });
    await expect(jumpRegion).toBeVisible();
    await expect(jumpRegion.locator('button')).toHaveCount(20);

    await statusGroup.getByRole('button', { name: /Idle/ }).click();
    await expect(jumpRegion.locator('button')).toHaveCount(16);

    await statusGroup.getByRole('button', { name: /All/ }).click();

    // 5. Exercise custom modern room/wing selector (zero native <select> elements).
    await expect(page.locator('select')).toHaveCount(0);
    const roomSelect = page.getByRole('button', { name: 'Filter by room or wing' });
    await expect(roomSelect).toHaveAttribute('aria-haspopup', 'listbox');
    await roomSelect.click();
    const roomListbox = page.getByRole('listbox', { name: 'Filter by room or wing' });
    await expect(roomListbox).toBeVisible();
    const wingOption = roomListbox.getByRole('option', { name: /annex|wing/i }).first();
    await expect(wingOption, 'room/wing selector should include dynamically created expansion wing').toBeVisible();
    await wingOption.click();
    await expect(roomListbox).toBeHidden();
    await expect(jumpRegion).toBeVisible();
    expect(await jumpRegion.locator('button').count()).toBeGreaterThan(0);

    await roomSelect.click();
    await roomListbox.getByRole('option', { name: /^All rooms/ }).click();
    await expect(roomListbox).toBeHidden();

    // 6. Exercise search input and clicking an agent jump target.
    const searchInput = page.getByLabel('Search office agents');
    await searchInput.fill('Scale35');
    await expect(jumpRegion).toBeVisible();
    const targetChip = jumpRegion.getByRole('button', { name: /Scale35/ });
    await expect(targetChip).toBeVisible();
    await targetChip.click();

    // Verify Scale35 agent button is now selected.
    const scale35Avatar = page.getByRole('button', { name: /^Scale35,/ });
    await expect(scale35Avatar).toHaveAttribute('aria-pressed', 'true');

    await page.getByRole('button', { name: 'Clear search' }).click();
    await expect(searchInput).toHaveValue('');

    // 7. Zero console errors or uncaught page errors.
    expect(consoleErrors, `Console errors in ${theme} theme`).toEqual([]);
    expect(pageErrors, `Page errors in ${theme} theme`).toEqual([]);
  });
}
