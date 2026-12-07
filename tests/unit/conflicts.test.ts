import { beforeEach, describe, expect, it, vi } from 'vitest';

const apiMocks = vi.hoisted(() => ({
  streamChat: vi.fn(),
  readFileIfExists: vi.fn(),
  stageWorker: vi.fn(),
  verifyWorker: vi.fn(),
  writeFile: vi.fn(),
}));

vi.mock('@/api/client', () => ({
  streamChat: apiMocks.streamChat,
  api: new Proxy(
    {
      readFileIfExists: apiMocks.readFileIfExists,
      stageWorker: apiMocks.stageWorker,
      verifyWorker: apiMocks.verifyWorker,
      writeFile: apiMocks.writeFile,
    },
    {
      get(target, prop: string) {
        if (prop in target) return target[prop as keyof typeof target];
        return async () => ({ exists: false, content: '', tools: [] });
      },
    },
  ),
  ApiError: class ApiError extends Error {},
}));

const { useAgentStore } = await import('@/store/useAgentStore');
const { useWorkspaceStore } = await import('@/store/useWorkspaceStore');
const { executeRun, autoApplyChanges, extractMentionedFilePaths } = await import('@/engine/liveOrchestrator');

describe('parallel edits of the same file in a run', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    apiMocks.readFileIfExists.mockResolvedValue({ exists: false, content: '' });
    apiMocks.stageWorker.mockResolvedValue({ kind: 'proposals', reason: 'mock' });
    apiMocks.verifyWorker.mockResolvedValue({ ok: true, command: '', stdout: '', stderr: '', exitCode: 0, durationMs: 1 });
    useWorkspaceStore.setState({ tree: [], root: '/tmp/conflicts-test', buffers: {} } as never);
    useAgentStore.setState({
      approvalMode: 'ask',
      verificationCommand: '',
      learningMode: 'off',
      runHistory: [],
      activity: [],
      runLimits: { maxCostUSD: null, maxTokens: null, maxMinutes: null, maxCallsPerAgent: null, maxCostPerAgentUSD: null },
    });
  });

  it('are reported as a conflict and never auto-applied, while other files still are', async () => {
    apiMocks.streamChat.mockImplementation(async (req: { system: string }) => ({
      text: '```ts path=src/shared.ts\nexport const owner = ' + JSON.stringify(req.system.slice(0, 12)) + ';\n```\n```ts path=src/only-mine-' + Math.random().toString(36).slice(2, 6) + '.ts\nexport {};\n```',
      usage: { inputTokens: 10, outputTokens: 10 },
    }));

    const roleDefaults = Object.fromEntries(Object.keys(useAgentStore.getState().roleDefaults).map((r) => [r, 'test:model'])) as never;
    const task = (id: string, agentId: string) => ({ id, title: `Task ${id}`, description: 'Edit.', stage: 'implementation', assignedAgentId: agentId, status: 'pending', priority: 'medium', progress: 0, tags: [], dependsOn: [] });
    useAgentStore.setState({
      roleDefaults,
      maxParallel: 2,
      activity: [],
      activeMission: {
        id: 'run-conflict', title: 'Conflict', source: 'live', status: 'running', startedAt: Date.now(), currentStage: 'implementation', stageIndex: 2,
        tasks: [task('ui', 'agent-frontend'), task('api', 'agent-backend'), { ...task('qa-review', 'agent-qa'), dependsOn: ['ui', 'api'], stage: 'qa_review' }],
      } as never,
    });
    await executeRun();

    const proposals = useAgentStore.getState().activeMission!.proposedChanges!;
    const shared = proposals.filter((p) => p.path === 'src/shared.ts');
    expect(shared.map((p) => p.conflictsWith)).toEqual([['api'], ['ui']]);
    expect(useAgentStore.getState().activity.some((a) => a.text.startsWith('Conflict:') && a.text.includes('src/shared.ts'))).toBe(true);
    expect(useAgentStore.getState().activity.some((a) => a.text.includes('Unresolved merge conflict') && a.text.includes('src/shared.ts'))).toBe(true);

    const written: string[] = [];
    useWorkspaceStore.setState({ writeAndReload: async (path: string) => void written.push(path) } as never);
    const result = await autoApplyChanges();
    expect(written).not.toContain('src/shared.ts');
    expect(written.length).toBe(2);
    expect(result).toEqual({ applied: 2, failed: 0 });
    expect(useAgentStore.getState().activeMission!.proposedChanges!.filter((p) => p.path === 'src/shared.ts').every((p) => p.status === 'pending')).toBe(true);
  });

  it('deterministically 3-way merges non-overlapping parallel edits in Ask mode without writing to disk', async () => {
    const base = 'export const alpha = 1;\n\nexport const middle = 2;\n\nexport const omega = 3;\n';
    apiMocks.readFileIfExists.mockImplementation(async (path: string) =>
      path === 'src/shared.ts' ? { path, exists: true, content: base, size: base.length, binary: false } : { path, exists: false, content: '', size: 0, binary: false },
    );

    const written: string[] = [];
    useWorkspaceStore.setState({ writeAndReload: vi.fn(async (path: string) => void written.push(path)) } as never);

    apiMocks.streamChat.mockImplementation(async (req: { system: string; messages: Array<{ content: string }> }) => {
      const prompt = req.messages[0]?.content ?? '';
      if (prompt.includes('Your task: Task ui')) {
        return { text: '```ts path=src/shared.ts\n' + base.replace('alpha = 1', 'alpha = 10') + '```', usage: { inputTokens: 10, outputTokens: 10 }, latencyMs: 1 };
      }
      if (prompt.includes('Your task: Task api')) {
        return { text: '```ts path=src/shared.ts\n' + base.replace('omega = 3', 'omega = 30') + '```', usage: { inputTokens: 10, outputTokens: 10 }, latencyMs: 1 };
      }
      if (req.system.includes('You are the integrator')) {
        throw new Error('LLM integrator should not be called when 3-way merge resolves cleanly');
      }
      return { text: '{"verdict":"approve","summary":"Merged cleanly","issues":[]}', usage: { inputTokens: 10, outputTokens: 10 }, latencyMs: 1 };
    });

    const roleDefaults = Object.fromEntries(Object.keys(useAgentStore.getState().roleDefaults).map((r) => [r, 'test:model'])) as never;
    const task = (id: string, agentId: string) => ({ id, title: `Task ${id}`, description: 'Edit.', stage: 'implementation', assignedAgentId: agentId, status: 'pending', priority: 'medium', progress: 0, tags: [], dependsOn: [] });
    useAgentStore.setState({
      roleDefaults,
      approvalMode: 'ask',
      maxParallel: 2,
      activeMission: {
        id: 'run-3way-ask', title: '3-way Ask Merge', prompt: 'Update both ends of shared.ts', source: 'live', status: 'running', startedAt: Date.now(), currentStage: 'implementation', stageIndex: 2,
        tasks: [task('ui', 'agent-frontend'), task('api', 'agent-backend'), { ...task('qa-review', 'agent-qa'), dependsOn: ['ui', 'api'], stage: 'qa_review' }],
      } as never,
    });

    await executeRun();

    const mission = useAgentStore.getState().activeMission!;
    expect(mission.status).toBe('completed');
    expect(written).toEqual([]);
    expect(apiMocks.writeFile).not.toHaveBeenCalled();

    const pending = (mission.proposedChanges ?? []).filter((c) => c.path === 'src/shared.ts' && c.status === 'pending');
    expect(pending).toHaveLength(1);
    expect(pending[0].content).toBe('export const alpha = 10;\n\nexport const middle = 2;\n\nexport const omega = 30;\n');
    expect(pending[0].sourceTaskIds?.sort()).toEqual(['api', 'ui']);
    expect(pending[0].conflictsWith).toBeUndefined();

    const discarded = (mission.proposedChanges ?? []).filter((c) => c.path === 'src/shared.ts' && c.status === 'discarded');
    expect(discarded).toHaveLength(2);
    expect(useAgentStore.getState().activity.some((a) => a.text.includes('3-way merge') && a.text.includes('src/shared.ts'))).toBe(true);
  });

  it('extracts explicit relative file paths cleanly and avoids scheduling same-file tasks concurrently', async () => {
    expect(
      extractMentionedFilePaths(
        'Update ./src/engine/approval.ts:42, create `src/engine/threeWayMerge.ts`, edit path=tests/unit/approval.test.ts and package.json. Ignore https://example.com/src/fake.ts, /etc/passwd, ../escape/bad.ts, and res.json().',
      ),
    ).toEqual([
      'src/engine/approval.ts',
      'src/engine/threeWayMerge.ts',
      'tests/unit/approval.test.ts',
      'package.json',
    ]);

    const active = new Set<string>();
    let sameFileOverlap = false;
    let independentRanConcurrently = false;
    let releaseFirst!: () => void;
    const firstDone = new Promise<void>((r) => { releaseFirst = r; });

    apiMocks.streamChat.mockImplementation(async (req: { messages: Array<{ content: string }> }) => {
      const prompt = req.messages[0]?.content ?? '';
      if (prompt.includes('Your task: Edit src/new-feature.ts part 1')) {
        active.add('t1');
        if (active.has('t2')) sameFileOverlap = true;
        await firstDone;
        active.delete('t1');
        return { text: '```ts path=src/new-feature.ts\nexport const a = 1;\n```', latencyMs: 1 };
      }
      if (prompt.includes('Your task: Edit src/new-feature.ts part 2')) {
        active.add('t2');
        if (active.has('t1')) sameFileOverlap = true;
        active.delete('t2');
        return { text: '```ts path=src/new-feature.ts\nexport const b = 2;\n```', latencyMs: 1 };
      }
      if (prompt.includes('Your task: Create src/other.ts')) {
        active.add('t3');
        if (active.has('t1')) independentRanConcurrently = true;
        releaseFirst();
        active.delete('t3');
        return { text: '```ts path=src/other.ts\nexport const other = true;\n```', latencyMs: 1 };
      }
      return { text: '{"verdict":"approve","summary":"OK","issues":[]}', latencyMs: 1 };
    });

    const roleDefaults = Object.fromEntries(Object.keys(useAgentStore.getState().roleDefaults).map((r) => [r, 'test:model'])) as never;
    const task = (id: string, title: string, description: string, agentId: string) => ({
      id, title, description, stage: 'implementation', assignedAgentId: agentId, status: 'pending', priority: 'medium', progress: 0, tags: [], dependsOn: [],
    });

    // Note: workspace tree is intentionally empty to prove explicit path extraction works even for brand-new files.
    useWorkspaceStore.setState({ tree: [], root: '/tmp/wave-test', buffers: {} } as never);
    useAgentStore.setState({
      roleDefaults,
      approvalMode: 'ask',
      maxParallel: 3,
      activeMission: {
        id: 'run-wave-ownership', title: 'Wave ownership', prompt: 'Schedule safely', source: 'live', status: 'running', startedAt: Date.now(), currentStage: 'implementation', stageIndex: 2,
        tasks: [
          task('t1', 'Edit src/new-feature.ts part 1', 'Implement alpha in src/new-feature.ts', 'agent-frontend'),
          task('t2', 'Edit src/new-feature.ts part 2', 'Implement beta in ./src/new-feature.ts', 'agent-backend'),
          task('t3', 'Create src/other.ts', 'Write helper in src/other.ts', 'agent-architect'),
          { ...task('qa-review', 'QA', 'Review', 'agent-qa'), dependsOn: ['t1', 't2', 't3'], stage: 'qa_review' },
        ],
      } as never,
    });

    await executeRun();

    expect(sameFileOverlap).toBe(false);
    expect(independentRanConcurrently).toBe(true);
  });
});
