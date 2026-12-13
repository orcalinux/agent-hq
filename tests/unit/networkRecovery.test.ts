import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { probeProviderConnectivity, probeUrlReachable } from '../../server/network';

const { streamChatMock, probeNetworkMock, journalSaveMock } = vi.hoisted(() => ({
  streamChatMock: vi.fn(),
  probeNetworkMock: vi.fn(),
  journalSaveMock: vi.fn(async () => ({ ok: true as const })),
}));

vi.mock('@/api/client', () => ({
  streamChat: streamChatMock,
  api: new Proxy(
    { probeNetwork: probeNetworkMock },
    {
      get(target, prop) {
        if (prop in target) return target[prop as keyof typeof target];
        if (prop === 'stageWorker') return async () => ({ kind: 'proposals' as const });
        if (prop === 'readFileIfExists') return async () => ({ exists: false, content: '', size: 0, binary: false });
        if (prop === 'memoryContext') return async () => ({ lessons: [], total: 0, mode: 'keyword' as const });
        if (prop === 'progressContext') {
          return async () => ({
            goal: null,
            text: '',
            stats: { total: 0, verified: 0, completed: 0, inProgress: 0, blocked: 0, pending: 0 },
          });
        }
        if (prop === 'computerTools') return async () => ({ tools: [] });
        if (prop === 'computerStatus') return async () => ({ access: 'off' as const, available: false });
        return async () => ({ ok: true });
      },
    },
  ),
  runJournalApi: {
    load: async () => ({ journal: null }),
    save: journalSaveMock,
    clear: async () => ({ ok: true as const }),
  },
  ApiError: class ApiError extends Error {
    constructor(public status: number, message: string) {
      super(message);
    }
  },
}));

const { useAgentStore } = await import('@/store/useAgentStore');
const { useConnectionsStore } = await import('@/store/useConnectionsStore');
const { useWorkspaceStore } = await import('@/store/useWorkspaceStore');
const {
  cancelNetworkAutoResume,
  cancelPendingChatRetry,
  executeRun,
  resumeRun,
  sendToOrchestrator,
} = await import('@/engine/liveOrchestrator');
const { startRunJournal } = await import('@/engine/runJournal');

describe('server connectivity probes', () => {
  it('validates SSRF allowlist and handles cloud, local ollama, and magpie probes', async () => {
    await expect(probeUrlReachable('https://evil.example/secret')).rejects.toThrow(/approved provider endpoint/);

    const fetchOk = vi.fn(async () => new Response(null, { status: 401 }));
    const direct = await probeUrlReachable('https://api.openai.com', 3_000, fetchOk as never);
    expect(direct.ok).toBe(true);
    expect(direct.status).toBe(401);

    const fetchDnsFail = vi.fn(async () => {
      throw new Error('getaddrinfo ENOTFOUND api.anthropic.com');
    });
    const offline = await probeProviderConnectivity({
      providerId: 'anthropic',
      connections: {},
      fetchImpl: fetchDnsFail as never,
    });
    expect(offline.online).toBe(false);
    expect(offline.checked).toEqual(['https://api.anthropic.com']);
    expect(offline.error).toContain('ENOTFOUND');

    // Magpie requires BOTH local gateway AND WAN internet reachability
    const magpiePartial = vi.fn(async (input: string | URL) => {
      const s = String(input);
      if (s.startsWith('http://127.0.0.1:3425')) return new Response(null, { status: 200 });
      throw new Error('ENETUNREACH');
    });
    const magpieOffline = await probeProviderConnectivity({
      providerId: 'magpie',
      connections: {},
      magpieUrl: 'http://127.0.0.1:3425',
      fetchImpl: magpiePartial as never,
    });
    expect(magpieOffline.online).toBe(false);
    expect(magpieOffline.checked).toEqual([
      'http://127.0.0.1:3425/v1/models',
      'https://api.openai.com',
      'https://api.anthropic.com',
    ]);

    const ollamaOnline = await probeProviderConnectivity({
      providerId: 'ollama',
      connections: {},
      ollamaUrl: 'http://127.0.0.1:11434',
      fetchImpl: vi.fn(async () => new Response(null, { status: 200 })) as never,
    });
    expect(ollamaOnline.online).toBe(true);
    expect(ollamaOnline.checked).toEqual(['http://127.0.0.1:11434/api/tags']);
  });
});

describe('network outage pause, auto-resume, limit pause, and self-orienting continuity', () => {
  const initialAgents = useAgentStore.getState().agents;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.resetAllMocks();
    cancelNetworkAutoResume();
    cancelPendingChatRetry({ silent: true });
    useWorkspaceStore.setState({ root: '/tmp/net-recovery-ws', name: 'net-recovery-ws', tree: [] } as never);
    useConnectionsStore.setState({
      loaded: true,
      exhausted: {},
      providers: [
        {
          id: 'anthropic',
          name: 'Anthropic',
          methods: ['api_key'],
          envVars: [],
          envKeyPresent: false,
          docsUrl: 'https://example.invalid',
          notes: '',
          connection: { method: 'api_key', connectedAt: '2026-12-01T00:00:00.000Z' },
          models: [{ ref: 'anthropic:claude-sonnet-5-5', providerId: 'anthropic', id: 'claude-sonnet-5-5', name: 'Claude Sonnet 5.5', via: 'api_key', capabilities: ['chat'] }],
        },
      ],
    });
    useAgentStore.setState({
      agents: Object.fromEntries(
        Object.entries(structuredClone(initialAgents)).map(([id, agent]) => [id, { ...agent, model: 'anthropic:claude-sonnet-5-5' }]),
      ),
      roleDefaults: Object.fromEntries(Object.keys(initialAgents).map((r) => [initialAgents[r].role, 'anthropic:claude-sonnet-5-5'])) as never,
      approvalMode: 'ask',
      orchestratorMode: 'ask',
      verificationCommand: '',
      learningMode: 'off',
      maxParallel: 1,
      maxTransientRetries: 0,
      autoResumeOnReconnect: true,
      isLiveRunning: false,
      quotaAutoResumeAt: null,
      networkWatch: null,
      pendingChatRetry: null,
      runHistory: [],
      activity: [],
      managerChatMessages: [],
      runLimits: { maxCostUSD: null, maxTokens: null, maxMinutes: null, maxCallsPerAgent: null, maxCostPerAgentUSD: null },
    });
  });

  afterEach(() => {
    cancelNetworkAutoResume();
    cancelPendingChatRetry({ silent: true });
    useAgentStore.setState({ activeMission: null, isLiveRunning: false, networkWatch: null, pendingChatRetry: null });
    vi.useRealTimers();
  });

  it('pauses on network outage with continuity checkpoint, preserves finished work, and auto-resumes when probe reports online', async () => {
    const stopJournal = startRunJournal();
    const t2Prompts: string[] = [];
    const t1Prompts: string[] = [];
    try {
      useAgentStore.setState({
        activeMission: {
          id: 'run-net-auto',
          presetId: 'custom',
          source: 'live',
          title: 'Build auth module',
          prompt: 'Create auth helpers and tests.',
          currentStage: 'implementation',
          stageIndex: 2,
          status: 'running',
          startedAt: Date.now(),
          stepIndex: 0,
          totalSteps: 2,
          mermaidDiagram: '',
          proposedChanges: [],
          tasks: [
            { id: 't1', title: 'Write auth helper', description: 'Create src/auth.ts', stage: 'implementation', assignedAgentId: 'agent-backend', status: 'pending', priority: 'high', progress: 0, tags: [], dependsOn: [] },
            { id: 't2', title: 'Write auth tests', description: 'Create tests/auth.test.ts', stage: 'implementation', assignedAgentId: 'agent-frontend', status: 'pending', priority: 'medium', progress: 0, tags: [], dependsOn: ['t1'] },
            { id: 'qa-review', title: 'QA', description: '', stage: 'qa_review', assignedAgentId: 'agent-qa', status: 'pending', priority: 'medium', progress: 0, tags: [], dependsOn: ['t2'] },
          ],
        } as never,
      });

      streamChatMock.mockImplementation(async (req: { messages: Array<{ content: string }> }) => {
        const user = req.messages[0]?.content ?? '';
        if (user.includes('Your task: Write auth helper')) {
          t1Prompts.push(user);
          return { text: '```ts path=src/auth.ts\nexport const ok = true;\n```', usage: { inputTokens: 100, outputTokens: 50 }, latencyMs: 5 };
        }
        throw new Error('Could not reach api.anthropic.com.');
      });
      probeNetworkMock.mockResolvedValue({ ok: true, online: false, checked: ['https://api.anthropic.com'], latencyMs: 5, error: 'ENOTFOUND' });

      await executeRun();

      const paused = useAgentStore.getState().activeMission!;
      expect(paused.status).toBe('paused');
      expect(paused.networkOutage?.provider).toBe('anthropic');
      expect(paused.tasks.map((t) => t.status)).toEqual(['completed', 'pending', 'pending']);
      expect(paused.continuity?.completedTasks.map((t) => t.id)).toEqual(['t1']);
      expect(paused.continuity?.pendingTasks.map((t) => t.id)).toEqual(['t2', 'qa-review']);
      expect(paused.continuity?.touchedFiles).toEqual([{ path: 'src/auth.ts', status: 'pending' }]);
      expect(journalSaveMock).toHaveBeenCalled();

      // Advance 4s -> first probe still offline -> stays paused
      await vi.advanceTimersByTimeAsync(4_000);
      expect(probeNetworkMock).toHaveBeenCalledTimes(1);
      expect(useAgentStore.getState().activeMission?.status).toBe('paused');

      // Internet returns before 2nd probe (6s later) -> swaps chat mock to succeed
      streamChatMock.mockImplementation(async (req: { messages: Array<{ content: string }> }) => {
        const user = req.messages[0]?.content ?? '';
        if (user.includes('Your task: Write auth tests')) {
          t2Prompts.push(user);
          return { text: '```ts path=tests/auth.test.ts\nexport const tested = true;\n```', usage: { inputTokens: 80, outputTokens: 40 }, latencyMs: 5 };
        }
        return { text: '{"verdict":"approve","summary":"Looks good","issues":[]}', usage: { inputTokens: 50, outputTokens: 20 }, latencyMs: 5 };
      });
      probeNetworkMock.mockResolvedValue({ ok: true, online: true, checked: ['https://api.anthropic.com'], latencyMs: 5 });

      await vi.advanceTimersByTimeAsync(6_000);
      vi.useRealTimers();
      await vi.waitFor(
        () => expect(useAgentStore.getState().activeMission?.status).toBe('completed'),
        { timeout: 5_000 },
      );

      const finished = useAgentStore.getState().activeMission!;
      expect(finished.status).toBe('completed');
      expect(finished.networkOutage).toBeUndefined();
      expect(finished.continuity).toBeUndefined();
      expect(t1Prompts).toHaveLength(1);
      expect(t2Prompts).toHaveLength(1);
      expect(t2Prompts[0]).toContain('## Active Run Recovery Context');
      expect(t2Prompts[0]).toContain('src/auth.ts (pending)');
    } finally {
      stopJournal();
    }
  });

  it('pauses on run limit with zero loss and injects continuity checkpoint on resumeRun', async () => {
    useAgentStore.getState().setRunLimits({ maxTokens: 300 });
    const t2Prompts: string[] = [];
    useAgentStore.setState({
      activeMission: {
        id: 'run-limit-zero-loss',
        presetId: 'custom',
        source: 'live',
        title: 'Two-part feature',
        prompt: 'Build part 1 and part 2.',
        currentStage: 'implementation',
        stageIndex: 2,
        status: 'running',
        startedAt: Date.now(),
        stepIndex: 0,
        totalSteps: 2,
        mermaidDiagram: '',
        proposedChanges: [],
        tasks: [
          { id: 't1', title: 'Part 1', description: 'Build part 1.', stage: 'implementation', assignedAgentId: 'agent-backend', status: 'pending', priority: 'high', progress: 0, tags: [], dependsOn: [] },
          { id: 't2', title: 'Part 2', description: 'Build part 2.', stage: 'implementation', assignedAgentId: 'agent-frontend', status: 'pending', priority: 'medium', progress: 0, tags: [], dependsOn: ['t1'] },
          { id: 'qa-review', title: 'QA', description: '', stage: 'qa_review', assignedAgentId: 'agent-qa', status: 'pending', priority: 'medium', progress: 0, tags: [], dependsOn: ['t2'] },
        ],
      } as never,
    });

    streamChatMock
      .mockResolvedValueOnce({ text: '```ts path=src/part1.ts\nexport const p1 = 1;\n```', usage: { inputTokens: 150, outputTokens: 100 }, latencyMs: 5 })
      .mockResolvedValueOnce({ text: '```ts path=src/part2.ts\nexport const p2 = 2;\n```', usage: { inputTokens: 80, outputTokens: 40 }, latencyMs: 5 })
      .mockImplementationOnce(async (req: { messages: Array<{ content: string }> }) => {
        t2Prompts.push(req.messages[0]?.content ?? '');
        return { text: '```ts path=src/part2.ts\nexport const p2 = 2;\n```', usage: { inputTokens: 80, outputTokens: 40 }, latencyMs: 5 };
      })
      .mockResolvedValueOnce({ text: '{"verdict":"approve","summary":"Verified","issues":[]}', usage: { inputTokens: 40, outputTokens: 20 }, latencyMs: 5 });

    await executeRun();

    const paused = useAgentStore.getState().activeMission!;
    expect(paused.status).toBe('paused');
    expect(paused.runLimitPause?.reason).toContain('300 token limit');
    expect(paused.continuity?.completedTasks.map((t) => t.id)).toEqual(['t1']);
    expect(paused.continuity?.pendingTasks.map((t) => t.id)).toEqual(['t2', 'qa-review']);
    expect(paused.proposedChanges?.map((c) => c.path)).toEqual(['src/part1.ts']);

    // Raise limit and resume without re-running Part 1
    useAgentStore.getState().setRunLimits({ maxTokens: 10_000 });
    await resumeRun();

    const completed = useAgentStore.getState().activeMission!;
    expect(completed.status).toBe('completed');
    expect(t2Prompts).toHaveLength(1);
    expect(t2Prompts[0]).toContain('## Active Run Recovery Context');
    expect(t2Prompts[0]).toContain('src/part1.ts');
    expect(completed.proposedChanges?.map((c) => c.path)).toEqual(['src/part1.ts', 'src/part2.ts']);
  });

  it('queues failed Sovereign chat during outage and auto-retries in-place when online', async () => {
    streamChatMock.mockRejectedValueOnce(new Error('Failed to fetch'));
    await sendToOrchestrator('Summarize src/auth.ts');

    const queuedState = useAgentStore.getState();
    expect(queuedState.pendingChatRetry?.text).toBe('Summarize src/auth.ts');
    expect(queuedState.managerChatMessages.filter((m) => m.sender === 'user')).toHaveLength(1);
    const pendingMsg = queuedState.managerChatMessages.at(-1)!;
    expect(pendingMsg.pendingRetry).toBe(true);
    expect(pendingMsg.error).toBeUndefined();

    streamChatMock.mockResolvedValueOnce({ text: 'src/auth.ts exports `ok = true`.', usage: { inputTokens: 20, outputTokens: 15 }, latencyMs: 5 });
    probeNetworkMock.mockResolvedValueOnce({ ok: true, online: true, checked: ['https://api.anthropic.com'], latencyMs: 5 });

    await vi.advanceTimersByTimeAsync(4_000);
    vi.useRealTimers();
    await vi.waitFor(
      () => {
        const state = useAgentStore.getState();
        expect(state.pendingChatRetry).toBeNull();
        expect(state.managerChatMessages.find((m) => m.id === pendingMsg.id)?.text).toBe('src/auth.ts exports `ok = true`.');
      },
      { timeout: 5_000 },
    );

    const finalState = useAgentStore.getState();
    expect(finalState.pendingChatRetry).toBeNull();
    expect(finalState.managerChatMessages.filter((m) => m.sender === 'user')).toHaveLength(1);
    const updatedReply = finalState.managerChatMessages.find((m) => m.id === pendingMsg.id)!;
    expect(updatedReply.text).toBe('src/auth.ts exports `ok = true`.');
    expect(updatedReply.pendingRetry).toBeFalsy();
    expect(updatedReply.error).toBeUndefined();
  });
});
