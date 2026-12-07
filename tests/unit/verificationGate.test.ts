import { beforeEach, describe, expect, it, vi } from 'vitest';

const apiMocks = vi.hoisted(() => ({
  streamChat: vi.fn(),
  stageWorker: vi.fn(),
  verifyWorker: vi.fn(),
  readFileIfExists: vi.fn(),
  writeFile: vi.fn(),
}));

vi.mock('@/api/client', () => ({
  streamChat: apiMocks.streamChat,
  api: new Proxy(
    {
      stageWorker: apiMocks.stageWorker,
      verifyWorker: apiMocks.verifyWorker,
      readFileIfExists: apiMocks.readFileIfExists,
      writeFile: apiMocks.writeFile,
    },
    {
      get(target, prop: string) {
        if (prop in target) return target[prop as keyof typeof target];
        return async () => ({ tools: [], content: '', exists: false });
      },
    },
  ),
  ApiError: class ApiError extends Error {},
}));

const { streamChat } = await import('@/api/client');
const { useAgentStore } = await import('@/store/useAgentStore');
const { useWorkspaceStore } = await import('@/store/useWorkspaceStore');
const { executeRun } = await import('@/engine/liveOrchestrator');

describe('unavailable verification', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    apiMocks.streamChat.mockImplementation(async () => {
      throw new Error('No model call should be made when verification is unavailable.');
    });
    useAgentStore.setState({
      approvalMode: 'auto',
      verificationCommand: 'python -m pytest -q',
      learningMode: 'off',
      runHistory: [],
      activity: [],
      runLimits: { maxCostUSD: null, maxTokens: null, maxMinutes: null, maxCallsPerAgent: null, maxCostPerAgentUSD: null },
      activeMission: {
        id: 'verify-gate', title: 'Verify', source: 'live', status: 'running',
        startedAt: Date.now(), currentStage: 'implementation', stageIndex: 2,
        tasks: [{
          id: 'qa-review', title: 'QA', stage: 'qa_review', assignedAgentId: 'agent-qa',
          status: 'pending', priority: 'medium', progress: 0, tags: [], dependsOn: [],
        }],
        proposedChanges: [],
      } as never,
    });
  });

  it('stops before model calls when pytest is missing and leaves QA pending for resume', async () => {
    useWorkspaceStore.setState({ runCommand: vi.fn(async () => ({
      exitCode: 1, stdout: '', stderr: '/usr/bin/python: No module named pytest',
    })) } as never);
    await executeRun();
    const mission = useAgentStore.getState().activeMission!;
    expect(mission.status).toBe('failed');
    expect(mission.error).toContain('Verification "python -m pytest -q" is unavailable');
    expect(mission.error).toContain('Resume');
    expect(mission.tasks[0].status).toBe('pending');
    expect(mission.qaCertificate).toBeUndefined();
    expect(streamChat).not.toHaveBeenCalled();
  });

  it('does not certify a candidate if the runner disappears after preflight', async () => {
    const runCommand = vi.fn()
      .mockResolvedValueOnce({ exitCode: 0, stdout: '1 passed', stderr: '' })
      .mockResolvedValueOnce({ exitCode: 127, stdout: '', stderr: 'python: command not found' });
    useWorkspaceStore.setState({ runCommand } as never);
    await executeRun();
    const mission = useAgentStore.getState().activeMission!;
    expect(runCommand).toHaveBeenCalledTimes(2);
    expect(mission.status).toBe('failed');
    expect(mission.error).toContain('could not run');
    expect(mission.tasks[0].status).toBe('pending');
    expect(mission.qaCertificate).toBeUndefined();
    expect(streamChat).not.toHaveBeenCalled();
  });

  it('reports a rejected command before any implementation', async () => {
    useWorkspaceStore.setState({ runCommand: vi.fn(async () => ({
      rejected: true, exitCode: null, stdout: '', stderr: 'Command is not allowed',
    })) } as never);
    await executeRun();
    expect(useAgentStore.getState().activeMission?.error).toContain('Command is not allowed');
    expect(streamChat).not.toHaveBeenCalled();
  });
});

describe('Ask-mode isolated Git worktree verification', () => {
  const roleDefaults = Object.fromEntries(
    Object.keys(useAgentStore.getState().roleDefaults).map((r) => [r, 'test:model']),
  ) as never;

  const baseTasks = () => [
    {
      id: 't1', title: 'Add util', description: 'Create src/util.ts', stage: 'implementation',
      assignedAgentId: 'agent-backend', status: 'completed', priority: 'medium', progress: 100, tags: [], dependsOn: [],
      output: 'Added src/util.ts',
    },
    {
      id: 't2', title: 'Wire app', description: 'Update src/app.ts', stage: 'implementation',
      assignedAgentId: 'agent-frontend', status: 'completed', priority: 'medium', progress: 100, tags: [], dependsOn: ['t1'],
      output: 'Updated src/app.ts',
    },
    {
      id: 'qa-review', title: 'QA', description: 'Review', stage: 'qa_review',
      assignedAgentId: 'agent-qa', status: 'pending', priority: 'high', progress: 0, tags: ['gate'], dependsOn: ['t1', 't2'],
    },
  ];

  const baseProposals = () => [
    { id: 'p-superseded', path: 'src/app.ts', content: 'export const v = 1;\n', taskId: 't1', agentId: 'agent-backend', status: 'pending' as const },
    { id: 'p-util', path: 'src/util.ts', content: 'export const add = (a: number, b: number) => a + b;\n', taskId: 't1', agentId: 'agent-backend', status: 'pending' as const },
    { id: 'p-app', path: 'src/app.ts', content: 'export const v = 2;\n', taskId: 't2', agentId: 'agent-frontend', status: 'pending' as const },
  ];

  let runCommandSpy: ReturnType<typeof vi.fn>;
  let writeAndReloadSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.clearAllMocks();
    runCommandSpy = vi.fn(async () => {
      throw new Error('Main workspace runCommand must never be called in Ask mode');
    });
    writeAndReloadSpy = vi.fn(async () => {
      throw new Error('Main workspace writeAndReload must never be called in Ask mode');
    });
    apiMocks.readFileIfExists.mockResolvedValue({ exists: false, content: '' });
    useWorkspaceStore.setState({
      root: '/tmp/ask-verify-repo',
      tree: [{ path: 'src/app.ts', name: 'app.ts', type: 'file' }],
      buffers: {},
      runCommand: runCommandSpy,
      writeAndReload: writeAndReloadSpy,
    } as never);
    useAgentStore.setState({
      roleDefaults,
      approvalMode: 'ask',
      verificationCommand: 'npm test',
      learningMode: 'off',
      runHistory: [],
      activity: [],
      runLimits: { maxCostUSD: null, maxTokens: null, maxMinutes: null, maxCallsPerAgent: null, maxCostPerAgentUSD: null },
      activeMission: {
        id: 'ask-verify-run', title: 'Ask Verify', prompt: 'Verify in isolated worktree', source: 'live',
        status: 'running', startedAt: Date.now(), currentStage: 'implementation', stageIndex: 2,
        tasks: baseTasks(),
        proposedChanges: baseProposals(),
      } as never,
    });
  });

  it('stages clean pending proposals into a detached worktree, runs verifyWorker, and feeds results to QA without writing to main workspace', async () => {
    apiMocks.stageWorker.mockResolvedValue({ kind: 'worktree', path: '/tmp/workers/ask-wt-1' });
    apiMocks.verifyWorker.mockResolvedValue({
      ok: true, command: 'npm test', stdout: '12 passed (0 failed)', stderr: '', exitCode: 0, durationMs: 85,
    });
    let qaPrompt = '';
    apiMocks.streamChat.mockImplementation(async (req: { messages: Array<{ content: string }> }) => {
      qaPrompt = req.messages[0]?.content ?? '';
      return { text: '{"verdict":"approve","summary":"Verified in isolated worktree","issues":[]}', latencyMs: 5 };
    });

    await executeRun();

    expect(apiMocks.stageWorker).toHaveBeenCalledWith('ask-verify-run', 'ask-verify', 1, [
      { path: 'src/util.ts', content: 'export const add = (a: number, b: number) => a + b;\n' },
      { path: 'src/app.ts', content: 'export const v = 2;\n' },
    ]);
    expect(apiMocks.verifyWorker).toHaveBeenCalledWith('/tmp/workers/ask-wt-1', 'npm test');
    expect(runCommandSpy).not.toHaveBeenCalled();
    expect(writeAndReloadSpy).not.toHaveBeenCalled();
    expect(apiMocks.writeFile).not.toHaveBeenCalled();

    const mission = useAgentStore.getState().activeMission!;
    expect(mission.status).toBe('completed');
    expect(mission.verification).toMatchObject({ command: 'npm test', exitCode: 0, output: '12 passed (0 failed)', durationMs: 85 });
    expect(mission.qaCertificate?.verificationCommand).toBe('npm test');
    expect(mission.qaCertificate?.verificationExitCode).toBe(0);
    expect(mission.proposedChanges!.every((c) => c.status === 'pending')).toBe(true);

    expect(qaPrompt).toContain('Verification: "npm test" passed (exit 0) when run in an isolated Git worktree');
    expect(qaPrompt).toContain('12 passed (0 failed)');
    expect(qaPrompt).toContain('FILE src/app.ts');
    expect(qaPrompt).toContain('export const v = 2;');

    const logs = useAgentStore.getState().activity.filter((a) => a.kind === 'verification');
    expect(logs.some((a) => a.level === 'success' && a.text.includes('passed (exit 0)'))).toBe(true);
  });

  it('feeds real failure output and exit code from isolated worktree verification into Sentinel QA without touching main workspace', async () => {
    apiMocks.stageWorker.mockResolvedValue({ kind: 'worktree', path: '/tmp/workers/ask-wt-fail' });
    apiMocks.verifyWorker.mockResolvedValue({
      ok: false, command: 'npm test', stdout: '1 failed', stderr: 'AssertionError: expected 2 to equal 3', exitCode: 1, durationMs: 42,
    });
    let qaPrompt = '';
    apiMocks.streamChat.mockImplementation(async (req: { messages: Array<{ content: string }> }) => {
      qaPrompt = req.messages[0]?.content ?? '';
      return { text: '{"verdict":"approve","summary":"Reviewed with failure noted","issues":[]}', latencyMs: 5 };
    });

    await executeRun();

    expect(apiMocks.verifyWorker).toHaveBeenCalledWith('/tmp/workers/ask-wt-fail', 'npm test');
    expect(runCommandSpy).not.toHaveBeenCalled();
    expect(writeAndReloadSpy).not.toHaveBeenCalled();
    expect(apiMocks.writeFile).not.toHaveBeenCalled();

    const mission = useAgentStore.getState().activeMission!;
    expect(mission.verification).toMatchObject({ command: 'npm test', exitCode: 1 });
    expect(mission.verification?.output).toContain('AssertionError: expected 2 to equal 3');
    expect(qaPrompt).toContain('Verification: "npm test" failed (exit 1) when run in an isolated Git worktree');
    expect(qaPrompt).toContain('AssertionError: expected 2 to equal 3');
    expect(useAgentStore.getState().activity.some((a) => a.kind === 'verification' && a.level === 'error' && a.text.includes('exit 1'))).toBe(true);
  });

  it('falls back gracefully in non-Git or proposals-only workspaces without running verifyWorker or writing to disk', async () => {
    apiMocks.stageWorker.mockResolvedValue({
      kind: 'proposals',
      reason: 'This folder is not a Git repository; changes stay in the proposal review flow.',
    });
    apiMocks.streamChat.mockResolvedValue({
      text: '{"verdict":"approve","summary":"Approved in proposals-only mode","issues":[]}',
      latencyMs: 5,
    });

    await executeRun();

    expect(apiMocks.stageWorker).toHaveBeenCalledTimes(1);
    expect(apiMocks.verifyWorker).not.toHaveBeenCalled();
    expect(runCommandSpy).not.toHaveBeenCalled();
    expect(writeAndReloadSpy).not.toHaveBeenCalled();
    expect(apiMocks.writeFile).not.toHaveBeenCalled();

    const mission = useAgentStore.getState().activeMission!;
    expect(mission.status).toBe('completed');
    expect(mission.verification).toBeUndefined();
    expect(
      useAgentStore.getState().activity.some(
        (a) => a.kind === 'verification' && a.text.includes('not a Git repository') && a.text.includes('Main workspace was not modified'),
      ),
    ).toBe(true);
  });

  it('falls back gracefully when stageWorker throws in Ask mode', async () => {
    apiMocks.stageWorker.mockRejectedValue(new Error('Uncommitted project data exceeds the 32 MB worktree snapshot limit.'));
    apiMocks.streamChat.mockResolvedValue({
      text: '{"verdict":"approve","summary":"Approved after stage fallback","issues":[]}',
      latencyMs: 5,
    });

    await executeRun();

    expect(apiMocks.verifyWorker).not.toHaveBeenCalled();
    expect(runCommandSpy).not.toHaveBeenCalled();
    expect(writeAndReloadSpy).not.toHaveBeenCalled();
    expect(useAgentStore.getState().activeMission?.status).toBe('completed');
    expect(
      useAgentStore.getState().activity.some(
        (a) => a.kind === 'verification' && a.text.includes('32 MB worktree snapshot limit'),
      ),
    ).toBe(true);
  });

  it('grounds Sentinel rejections after Ask-mode worktree verification against the verified pending proposal content and increments attempt on retry', async () => {
    useAgentStore.setState({
      activeMission: {
        id: 'ask-verify-rework', title: 'Ask Rework', prompt: 'Fix division', source: 'live',
        status: 'running', startedAt: Date.now(), currentStage: 'implementation', stageIndex: 2,
        tasks: [
          {
            id: 't1', title: 'Calc', description: 'Edit src/app.ts', stage: 'implementation',
            assignedAgentId: 'agent-backend', status: 'completed', priority: 'medium', progress: 100, tags: [], dependsOn: [],
            output: 'Wrote src/app.ts',
          },
          {
            id: 'qa-review', title: 'QA', description: 'Review', stage: 'qa_review',
            assignedAgentId: 'agent-qa', status: 'pending', priority: 'high', progress: 0, tags: ['gate'], dependsOn: ['t1'],
          },
        ],
        proposedChanges: [
          { id: 'p-bug', path: 'src/app.ts', content: 'export const broken = amount / 0;\n', taskId: 't1', agentId: 'agent-backend', status: 'pending' },
        ],
      } as never,
    });
    apiMocks.readFileIfExists.mockResolvedValue({ exists: true, content: 'export const staleDisk = true;\n' });
    apiMocks.stageWorker.mockImplementation(async (_runId: string, taskId: string, attempt: number) => ({
      kind: 'worktree',
      path: `/tmp/workers/${taskId}-${attempt}`,
    }));
    apiMocks.verifyWorker.mockResolvedValue({ ok: true, command: 'npm test', stdout: 'ok', stderr: '', exitCode: 0, durationMs: 10 });

    let qaRound = 0;
    apiMocks.streamChat.mockImplementation(async (req: { messages: Array<{ content: string }> }) => {
      const prompt = req.messages[0]?.content ?? '';
      if (prompt.includes('Your task: Calc')) {
        return { text: '```ts path=src/app.ts\nexport const safe = (a: number, b: number) => (b ? a / b : 0);\n```', latencyMs: 1 };
      }
      qaRound++;
      if (qaRound === 1) {
        return {
          text: JSON.stringify({
            verdict: 'reject',
            summary: 'Division by zero in pending proposal',
            issues: [{ taskId: 't1', problem: 'Divides by zero', path: 'src/app.ts', evidence: 'const broken = amount / 0;' }],
          }),
          latencyMs: 1,
        };
      }
      return { text: '{"verdict":"approve","summary":"Fixed","issues":[]}', latencyMs: 1 };
    });

    await executeRun();

    expect(qaRound).toBe(2);
    const askVerifyCalls = apiMocks.stageWorker.mock.calls.filter((call) => call[1] === 'ask-verify');
    expect(askVerifyCalls.map((call) => call[2])).toEqual([1, 2]);
    expect(runCommandSpy).not.toHaveBeenCalled();
    expect(writeAndReloadSpy).not.toHaveBeenCalled();
    expect(apiMocks.writeFile).not.toHaveBeenCalled();
    expect(useAgentStore.getState().activeMission?.status).toBe('completed');
  });
});
