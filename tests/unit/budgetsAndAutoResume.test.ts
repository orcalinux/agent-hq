import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { checkBudgetPolicy, computeMonthlyUsage, DEFAULT_BUDGET_POLICY, describeBudget, normalizeBudgetPolicy } from '../../src/engine/budgets';
import { buildRunsCsv, buildUsageExportJson, escapeCsvCell } from '../../src/engine/reportExport';
import { cancelQuotaAutoResume, scheduleQuotaAutoResume } from '../../src/engine/liveOrchestrator';
import { useAgentStore } from '../../src/store/useAgentStore';
import { useConnectionsStore } from '../../src/store/useConnectionsStore';
import type { AgentProfile, MissionState, RunRecord } from '../../src/types';

function makeRun(overrides: Partial<RunRecord> = {}): RunRecord {
  return {
    id: 'run-1',
    title: 'Sample',
    source: 'live',
    status: 'completed',
    startedAt: new Date(2026, 10, 10, 12, 0, 0).getTime(),
    tasksTotal: 1,
    tasksCompleted: 1,
    tasksFailed: 0,
    promptTokens: 600,
    completionTokens: 400,
    costUSD: 2.5,
    unpricedTokens: 0,
    filesProposed: 1,
    filesApplied: 1,
    qaRejectCount: 0,
    ...overrides,
  };
}

describe('cross-run monthly budgets', () => {
  it('sums only runs in the current calendar month and avoids double-counting the active run', () => {
    const now = new Date(2026, 10, 26, 15, 0, 0).getTime();
    const prevMonth = new Date(2026, 9, 28, 12, 0, 0).getTime();
    const history: RunRecord[] = [
      makeRun({ id: 'old', startedAt: prevMonth, costUSD: 99, promptTokens: 90000, completionTokens: 10000 }),
      makeRun({ id: 'r1', startedAt: new Date(2026, 10, 5, 10, 0, 0).getTime(), costUSD: 3.0, promptTokens: 1500, completionTokens: 500 }),
      makeRun({ id: 'active-resumed', startedAt: now - 60_000, costUSD: 1.0, promptTokens: 200, completionTokens: 100 }),
    ];
    const usage = computeMonthlyUsage(history, { id: 'active-resumed', costUSD: 2.0, tokens: 800 }, now);
    expect(usage.monthKey).toBe('2026-11');
    expect(usage.costUSD).toBeCloseTo(5.0);
    expect(usage.tokens).toBe(2800);
    expect(usage.runsCount).toBe(2);
  });

  it('normalizes budget policy defaults with auto-resume disabled by default', () => {
    expect(DEFAULT_BUDGET_POLICY).toEqual({
      monthlyCostUSD: null,
      monthlyCostPerAgentUSD: null,
      monthlyTokens: null,
      autoResumeOnQuotaReset: false,
    });
    expect(normalizeBudgetPolicy({ monthlyCostUSD: -5, monthlyCostPerAgentUSD: 2.5, monthlyTokens: 0, autoResumeOnQuotaReset: true })).toEqual({
      monthlyCostUSD: null,
      monthlyCostPerAgentUSD: 2.5,
      monthlyTokens: null,
      autoResumeOnQuotaReset: true,
    });
  });

  it('triggers warnings at 80% and stops at 100%', () => {
    const policy = { monthlyCostUSD: 10, monthlyCostPerAgentUSD: null, monthlyTokens: 10_000, autoResumeOnQuotaReset: false };
    const warnCheck = checkBudgetPolicy(policy, { monthKey: '2026-11', costUSD: 8.5, tokens: 5000, runsCount: 1 });
    expect(warnCheck.stop).toBeNull();
    expect(warnCheck.warnings).toHaveLength(1);
    expect(describeBudget(warnCheck.warnings[0])).toContain('$8.50 of the $10.00 budget');

    const stopCheck = checkBudgetPolicy(policy, { monthKey: '2026-11', costUSD: 6, tokens: 10_000, runsCount: 2 });
    expect(stopCheck.stop?.kind).toBe('monthlyTokens');
    expect(describeBudget(stopCheck.stop!)).toContain('10,000');
  });

  it('enforces per-agent monthly spend limits across runs without double-counting active run', () => {
    const now = new Date(2026, 10, 26, 15, 0, 0).getTime();
    const history: RunRecord[] = [
      makeRun({
        id: 'r1',
        startedAt: new Date(2026, 10, 4, 9, 0, 0).getTime(),
        agentSpend: {
          'agent-backend': { costUSD: 1.8, tokens: 2000 },
          'agent-frontend': { costUSD: 0.5, tokens: 500 },
        },
      }),
      makeRun({
        id: 'active-run',
        startedAt: now - 30_000,
        agentSpend: { 'agent-backend': { costUSD: 0.4, tokens: 400 } },
      }),
    ];
    const usage = computeMonthlyUsage(
      history,
      { id: 'active-run', costUSD: 3.0, tokens: 3000, agentSpend: { 'agent-backend': { costUSD: 1.7, tokens: 1200 } } },
      now,
    );
    expect(usage.byAgent?.['agent-backend']?.costUSD).toBeCloseTo(3.5);
    expect(usage.byAgent?.['agent-frontend']?.costUSD).toBeCloseTo(0.5);

    const policy = { monthlyCostUSD: null, monthlyCostPerAgentUSD: 4.0, monthlyTokens: null, autoResumeOnQuotaReset: false };
    const warnCheck = checkBudgetPolicy(policy, usage);
    expect(warnCheck.stop).toBeNull();
    expect(warnCheck.warnings).toHaveLength(1);
    expect(warnCheck.warnings[0].agentId).toBe('agent-backend');
    expect(describeBudget(warnCheck.warnings[0], 'Forge')).toContain('Forge $3.50 of the $4.00 per-agent budget');

    const stopUsage = {
      ...usage,
      byAgent: { ...usage.byAgent, 'agent-backend': { costUSD: 4.2, tokens: 3600 } },
    };
    const stopCheck = checkBudgetPolicy(policy, stopUsage);
    expect(stopCheck.stop?.kind).toBe('monthlyCostPerAgent');
    expect(stopCheck.stop?.agentId).toBe('agent-backend');
  });
});

describe('usage report CSV & JSON export', () => {
  it('neutralizes CSV formula injection payloads and exports structured CSV & JSON reports', () => {
    expect(escapeCsvCell('=CMD("calc")')).toBe('"\'=CMD(""calc"")"');
    expect(escapeCsvCell('+1+2')).toBe("'+1+2");
    expect(escapeCsvCell('-sum(A1)')).toBe("'-sum(A1)");
    expect(escapeCsvCell('@SUM(1,2)')).toBe('"\'@SUM(1,2)"');
    expect(escapeCsvCell('Normal title, v2')).toBe('"Normal title, v2"');
    expect(escapeCsvCell(42)).toBe('42');

    const run = makeRun({
      id: 'run-csv',
      title: '=HYPERLINK("http://evil")',
      completedAt: new Date(2026, 10, 10, 12, 1, 0).getTime(),
      qaVerdict: 'approve',
      agentSpend: { 'agent-backend': { costUSD: 2.5, tokens: 1000 } },
    });
    const csv = buildRunsCsv([run]);
    const lines = csv.trim().split('\n');
    expect(lines[0]).toContain('id,title,source,status');
    expect(lines[1]).toContain('"\'=HYPERLINK(""http://evil"")"');

    const agents: AgentProfile[] = [
      {
        id: 'agent-backend',
        name: 'Forge',
        role: 'backend',
        title: 'Backend Engineer',
        specialty: '',
        focus: '',
        modelId: 'anthropic:mock',
        temperature: 0.2,
        maxTokens: 4096,
        systemPrompt: '',
        status: 'idle',
        progress: 0,
        tokensPerSec: 0,
        tokenUsage: { promptTokens: 600, completionTokens: 400, totalTokens: 1000, estimatedCostUSD: 2.5, unpricedTokens: 0, calls: 1 },
        velocityMetrics: { avgTokensPerSec: 50, tasksCompleted: 1, tasksFailed: 0, totalDurationMs: 1200 },
        taskHistory: [],
        skills: [],
      },
    ];
    const monthly = computeMonthlyUsage([run], undefined, run.startedAt);
    const json = JSON.parse(
      buildUsageExportJson({
        exportedAt: '2026-11-10T12:02:00.000Z',
        monthKey: monthly.monthKey,
        monthly,
        runs: [run],
        agents,
      }),
    ) as { monthly: { byAgent: Record<string, { costUSD: number }> }; agents: Array<{ name: string }>; runs: RunRecord[] };
    expect(json.monthly.byAgent['agent-backend'].costUSD).toBeCloseTo(2.5);
    expect(json.agents[0].name).toBe('Forge');
    expect(json.runs).toHaveLength(1);
  });
});

describe('quota auto-resume scheduler', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 10, 26, 12, 0, 0));
  });

  afterEach(() => {
    cancelQuotaAutoResume();
    vi.useRealTimers();
    useAgentStore.setState({ activeMission: null, quotaAutoResumeAt: null, isLiveRunning: false });
    useConnectionsStore.getState().clearExhausted();
  });

  it('schedules and cancels auto-resume timers cleanly and clears provider exhaustion when reset arrives', async () => {
    const resetAt = Date.now() + 5_000;
    const pausedMission: MissionState = {
      id: 'run-paused',
      presetId: 'custom',
      source: 'live',
      title: 'Quota paused run',
      prompt: 'test',
      currentStage: 'implementation',
      stageIndex: 2,
      status: 'paused',
      providerLimit: { provider: 'openai', resetAt, resetKnown: true },
      startedAt: Date.now() - 10_000,
      stepIndex: 0,
      totalSteps: 1,
      tasks: [],
      mermaidDiagram: '',
    };
    useConnectionsStore.getState().markExhausted('openai', resetAt);
    useAgentStore.setState({ activeMission: pausedMission, isLiveRunning: false });

    scheduleQuotaAutoResume(resetAt);
    expect(useAgentStore.getState().quotaAutoResumeAt).toBe(resetAt);

    // Cancelling stops timer and clears scheduled timestamp
    cancelQuotaAutoResume();
    expect(useAgentStore.getState().quotaAutoResumeAt).toBeNull();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(useConnectionsStore.getState().exhausted.openai).toBe(resetAt);

    // Rescheduling executes cleanly when reset window arrives (note: setting activeMission null mid-callback keeps test offline without hitting /api/chat)
    scheduleQuotaAutoResume(Date.now() + 5_000);
    useAgentStore.setState({ activeMission: { ...pausedMission, tasks: [] } });
    // Intercept resume by clearing activeMission just before timer or verify exhausted cleared when timer runs with paused status
    await vi.advanceTimersByTimeAsync(5_000);
    expect(useAgentStore.getState().quotaAutoResumeAt).toBeNull();
    expect(useConnectionsStore.getState().exhausted.openai).toBeUndefined();
  });
});
