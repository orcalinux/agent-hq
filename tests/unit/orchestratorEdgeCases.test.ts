import { beforeEach, describe, expect, it, vi } from 'vitest';

const apiMocks = vi.hoisted(() => ({
  connections: vi.fn(),
  refresh: vi.fn(),
  rescanModels: vi.fn(),
  syncMagpieGroups: vi.fn(),
  removeMagpieGroups: vi.fn(),
  magpieQuotas: vi.fn(),
}));

vi.mock('@/api/client', () => ({
  api: {
    connections: apiMocks.connections,
    refresh: apiMocks.refresh,
    rescanModels: apiMocks.rescanModels,
    syncMagpieGroups: apiMocks.syncMagpieGroups,
    removeMagpieGroups: apiMocks.removeMagpieGroups,
    magpieQuotas: apiMocks.magpieQuotas,
  },
}));

import { useAgentStore } from '@/store/useAgentStore';
import { useConnectionsStore } from '@/store/useConnectionsStore';
import { activeMagpieGroups, useMagpieStore } from '@/store/useMagpieStore';
import { useModelWatchStore } from '@/store/useModelWatchStore';
import { checkBudgetPolicy, computeMonthlyUsage, DEFAULT_BUDGET_POLICY, monthKeyOf } from '@/engine/budgets';
import { checkLimits, DEFAULT_RUN_LIMITS } from '@/engine/runLimits';
import type { InstalledPackRecord, ProviderState, RunRecord } from '@/types';

const MOCK_PROVIDERS: ProviderState[] = [
  {
    id: 'anthropic',
    name: 'Anthropic',
    methods: ['api_key'],
    envVars: [],
    envKeyPresent: false,
    docsUrl: '',
    notes: '',
    connection: { method: 'api_key', connectedAt: '2026-12-01T00:00:00Z' },
    models: [{ ref: 'anthropic:claude-sonnet-4', providerId: 'anthropic', id: 'claude-sonnet-4', name: 'Claude Sonnet 4', via: 'api_key', capabilities: ['chat'] }],
  },
  {
    id: 'magpie',
    name: 'Magpie',
    methods: ['local_endpoint'],
    envVars: [],
    envKeyPresent: false,
    docsUrl: '',
    notes: '',
    connection: { method: 'local_endpoint', connectedAt: '2026-12-01T00:00:00Z', endpointUrl: 'http://127.0.0.1:3425' },
    models: [
      { ref: 'magpie:group/ahq-standard', providerId: 'magpie', id: 'group/ahq-standard', name: 'ahq-standard', via: 'local_endpoint', capabilities: ['chat'] },
      { ref: 'magpie:claude/claude-sonnet-4', providerId: 'magpie', id: 'claude/claude-sonnet-4', name: 'Claude Sonnet 4', via: 'local_endpoint', capabilities: ['chat'] },
      { ref: 'magpie:codex/gpt-5', providerId: 'magpie', id: 'codex/gpt-5', name: 'GPT-5 Codex', via: 'local_endpoint', capabilities: ['chat'] },
    ],
  },
];

describe('agent store, per-agent limits & Magpie/ModelWatch hardening', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    apiMocks.connections.mockResolvedValue({ providers: MOCK_PROVIDERS });
    apiMocks.refresh.mockResolvedValue({ ok: true, models: MOCK_PROVIDERS[1].models, detail: 'ok' });
    useConnectionsStore.setState({
      providers: MOCK_PROVIDERS,
      exhausted: {},
      loaded: true,
    });
    useMagpieStore.setState({
      enabled: false,
      synced: { standard: { ref: 'magpie:group/ahq-standard', models: ['claude/claude-sonnet-4', 'codex/gpt-5'] } },
      signature: '',
      syncing: false,
      syncError: null,
    });
    useModelWatchStore.setState({ checking: false, lastCheckedAt: null, known: {}, history: [], tierMoves: [] });
  });

  it('merges provenance on duplicate pack installs and reassigns orphaned intern mentors on uninstall', () => {
    useAgentStore.setState((s) => ({
      agents: {
        ...s.agents,
        'pack-mentor': {
          id: 'pack-mentor',
          name: 'SeniorPack',
          title: 'Senior Reviewer',
          role: 'backend',
          description: '',
          systemPrompt: '',
          model: '',
          capabilities: [],
          reviewResponsibilities: '',
          autonomyLevel: 'Semi-Autonomous',
          status: 'idle',
          avatar: 'SP',
          accentColor: '#3b82f6',
          sourcePackId: 'p1',
          tokenUsage: { promptTokens: 0, completionTokens: 0, totalTokens: 0, estimatedCostUSD: 0, calls: 0, unpricedTokens: 0 },
          taskProgress: 0,
          taskHistory: [],
        },
        'local-junior': {
          id: 'local-junior',
          name: 'LocalJunior',
          title: 'Junior',
          role: 'intern',
          description: '',
          systemPrompt: '',
          model: '',
          capabilities: [],
          reviewResponsibilities: '',
          autonomyLevel: 'Supervised',
          status: 'idle',
          avatar: 'LJ',
          accentColor: '#10b981',
          tokenUsage: { promptTokens: 0, completionTokens: 0, totalTokens: 0, estimatedCostUSD: 0, calls: 0, unpricedTokens: 0 },
          taskProgress: 0,
          taskHistory: [],
          internship: { isIntern: true, mentorId: 'pack-mentor', specialty: 'Backend', startedAt: 1, xp: 0, targetXp: 100, level: 1, levelTitle: 'Junior' },
        },
      },
    }));

    const store = useAgentStore.getState();
    const p1: InstalledPackRecord = { id: 'p1', name: 'Pack', version: '1.0.0', installedAt: 1, agentIds: ['pack-mentor'], lessonIds: ['l1'], commandIds: ['c1'], blueprintKeys: ['b1'] };
    const p2: InstalledPackRecord = { id: 'p1', name: 'Pack', version: '1.1.0', installedAt: 2, agentIds: ['pack-mentor'], lessonIds: ['l1', 'l2'], commandIds: ['c2'], blueprintKeys: ['b1'] };
    store.recordInstalledPack(p1);
    store.recordInstalledPack(p2);

    const installed = useAgentStore.getState().installedPacks.filter((x) => x.id === 'p1');
    expect(installed).toHaveLength(1);
    expect(installed[0].lessonIds).toEqual(['l1', 'l2']);
    expect(installed[0].commandIds).toEqual(['c1', 'c2']);

    store.removeInstalledPack('p1');
    const junior = useAgentStore.getState().agents['local-junior'];
    expect(junior.internship?.mentorId).not.toBe('pack-mentor');
    expect(junior.internship?.mentorId).toBeTruthy();
  });

  it('keeps chatDraft, chatAttachments, and settingsSectionRequested non-persisted and supports updater callback', () => {
    const s = useAgentStore.getState();
    s.setChatDraft('draft prompt');
    s.setChatAttachments((prev) => [...prev, 'README.md']);
    s.requestSettingsSection('packs');
    expect(useAgentStore.getState().chatDraft).toBe('draft prompt');
    expect(useAgentStore.getState().chatAttachments).toEqual(['README.md']);
    expect(useAgentStore.getState().settingsSectionRequested).toBe('packs');

    const partial = useAgentStore.persist.getOptions().partialize!(useAgentStore.getState()) as Record<string, unknown>;
    expect('chatDraft' in partial).toBe(false);
    expect('chatAttachments' in partial).toBe(false);
    expect('settingsSectionRequested' in partial).toBe(false);
  });

  it('scopes checkLimits and checkBudgetPolicy accurately to the requesting agent', () => {
    const usage = {
      costUSD: 2,
      tokens: 10_000,
      elapsedMs: 1000,
      callsByAgent: { a1: 2, a2: 1 },
      costByAgent: { a1: 2, a2: 0.1 },
    };
    const limits = { ...DEFAULT_RUN_LIMITS, maxCallsPerAgent: 2, maxCostPerAgentUSD: 1.5 };

    const a2Check = checkLimits(limits, usage, { agentId: 'a2' });
    expect(a2Check.stop).toBeNull();

    const a1Pre = checkLimits({ ...limits, maxCostPerAgentUSD: null }, usage, { agentId: 'a1' });
    expect(a1Pre.stop?.kind).toBe('calls');
    const a1Post = checkLimits({ ...limits, maxCostPerAgentUSD: null }, usage, { agentId: 'a1', skipCalls: true });
    expect(a1Post.stop).toBeNull();

    const now = Date.now();
    monthKeyOf(now);
    const runs: RunRecord[] = [
      {
        id: 'r1',
        title: 'Run',
        prompt: 'p',
        startedAt: now,
        finishedAt: now,
        status: 'completed',
        source: 'live',
        tasksTotal: 2,
        tasksDone: 2,
        tasksFailed: 0,
        promptTokens: 300,
        completionTokens: 200,
        costUSD: 3,
        durationMs: 100,
        summary: 'ok',
        agentSpend: { a1: { costUSD: 2.8, tokens: 400 }, a2: { costUSD: 0.2, tokens: 100 } },
      },
    ];
    const monthly = computeMonthlyUsage(runs, undefined, now);
    const budget = { ...DEFAULT_BUDGET_POLICY, monthlyCostPerAgentUSD: 2.5 };
    expect(checkBudgetPolicy(budget, monthly, { agentId: 'a2' }).stop).toBeNull();
    expect(checkBudgetPolicy(budget, monthly, { agentId: 'a1' }).stop).toMatchObject({ kind: 'monthlyCostPerAgent', agentId: 'a1' });
  });

  it('disables activeMagpieGroups when magpie is exhausted and stops mid-flight sync when disabled', async () => {
    useMagpieStore.setState({ enabled: true });
    expect(activeMagpieGroups().standard).toBe('magpie:group/ahq-standard');

    useConnectionsStore.setState((s) => ({ ...s, exhausted: { magpie: Date.now() + 60_000 } }));
    expect(activeMagpieGroups()).toEqual({});

    useMagpieStore.setState({ synced: {} });
    useConnectionsStore.setState((s) => ({ ...s, exhausted: {} }));
    let resolveSync!: (v: unknown) => void;
    apiMocks.syncMagpieGroups.mockReturnValueOnce(new Promise((r) => { resolveSync = r; }));

    const syncing = useMagpieStore.getState().sync(true);
    useMagpieStore.setState({ enabled: false });
    resolveSync({ ok: true, results: [{ id: 'ahq-standard', ok: true }] });
    await syncing;

    expect(useMagpieStore.getState().synced).toEqual({});
    expect(useMagpieStore.getState().syncing).toBe(false);
  });

  it('prunes disconnected providers from known models and resets checking on total rescan failure', async () => {
    apiMocks.connections.mockResolvedValue({ providers: [MOCK_PROVIDERS[0]] });
    useModelWatchStore.setState({
      known: {
        'anthropic:claude-sonnet-4': { name: 'Claude Sonnet 4', provider: 'anthropic' },
        'openai:removed': { name: 'Removed', provider: 'openai' },
      },
    });
    apiMocks.rescanModels.mockResolvedValueOnce({ results: [{ providerId: 'anthropic', ok: true }] });
    await useModelWatchStore.getState().check();
    expect(useModelWatchStore.getState().known['openai:removed']).toBeUndefined();
    expect(useModelWatchStore.getState().lastCheckedAt).not.toBeNull();

    useModelWatchStore.setState({ lastCheckedAt: 1234 });
    apiMocks.rescanModels.mockResolvedValueOnce({ results: [{ providerId: 'anthropic', ok: false, error: 'timeout' }] });
    await useModelWatchStore.getState().check();
    expect(useModelWatchStore.getState().lastCheckedAt).toBe(1234);
    expect(useModelWatchStore.getState().checking).toBe(false);
  });
});
