import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LessonInput } from '@/types';
import {
  addLessons as serverAddLessons,
  LESSONS_FILE,
  loadLessons as serverLoadLessons,
  memoryContext as serverMemoryContext,
} from '../../server/memory';

const state = vi.hoisted(() => ({
  root: '',
  failMemoryLoad: false,
  failMemoryAdd: false,
  chatCalls: [] as Array<{ model: string; system: string; messages: Array<{ role: string; content: string }> }>,
}));

vi.mock('@/api/client', () => ({
  streamChat: vi.fn(async (req: { model: string; system: string; messages: Array<{ role: string; content: string }>; onDelta?: (chunk: string, full: string) => void; signal?: AbortSignal }) => {
    if (req.signal?.aborted) throw Object.assign(new Error('Aborted'), { name: 'AbortError' });
    state.chatCalls.push({ model: req.model, system: req.system, messages: req.messages });
    const text = 'Acknowledged.';
    req.onDelta?.(text, text);
    return {
      text,
      model: req.model,
      usage: { inputTokens: 40, outputTokens: 10, totalTokens: 50 },
      latencyMs: 5,
    };
  }),
  api: {
    memory: vi.fn(async () => {
      if (state.failMemoryLoad) throw new Error('memory GET failed');
      return { ok: true, file: LESSONS_FILE, lessons: serverLoadLessons(state.root) };
    }),
    addLessons: vi.fn(async (inputs: LessonInput[]) => {
      if (state.failMemoryAdd) throw new Error('memory POST 500');
      return { ok: true, ...serverAddLessons(state.root, inputs) };
    }),
    memoryContext: vi.fn(async (agentId: string, query: string, budgetChars?: number) => {
      if (state.failMemoryLoad) throw new Error('memoryContext failed');
      return { ok: true, ...(await serverMemoryContext(state.root, { agentId, query, budgetChars }, null)) };
    }),
    memoryStatus: vi.fn(async () => ({
      ok: true,
      mode: 'keyword' as const,
      embedding: { endpoint: 'http://127.0.0.1:11434', reachable: false, preference: 'auto', recommended: 'nomic-embed-text', installed: [] },
    })),
    progressContext: vi.fn(async () => ({
      goal: null,
      text: '',
      stats: { total: 0, verified: 0, completed: 0, inProgress: 0, blocked: 0, pending: 0 },
    })),
  },
  ApiError: class ApiError extends Error {},
}));

const { useAgentStore } = await import('@/store/useAgentStore');
const { useConnectionsStore } = await import('@/store/useConnectionsStore');
const { useMemoryStore } = await import('@/store/useMemoryStore');
const { useWorkspaceStore } = await import('@/store/useWorkspaceStore');
const { sendToOrchestrator } = await import('@/engine/liveOrchestrator');
const { DEFAULT_AGENTS } = await import('@/store/defaultState');
const { applySettingsProfile, exportSettingsProfile, parseSettingsProfile } = await import('@/utils/profileExport');
const { MemorySettings } = await import('@/components/settings/MemorySettings');

describe('auto-learning end-to-end wiring in sendToOrchestrator, store, and MemorySettings', () => {
  const initialAgents = structuredClone(DEFAULT_AGENTS);

  beforeEach(() => {
    state.root = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-hq-autolearn-int-'));
    state.failMemoryLoad = false;
    state.failMemoryAdd = false;
    state.chatCalls = [];
    vi.clearAllMocks();

    const roleDefaults = Object.fromEntries(Object.keys(initialAgents).map((id) => [initialAgents[id].role, 'test:model'])) as never;
    useConnectionsStore.setState({
      loaded: true,
      exhausted: {} as never,
      providers: [
        {
          id: 'test',
          name: 'Test',
          methods: ['api_key'],
          envVars: [],
          envKeyPresent: false,
          docsUrl: 'https://example.invalid',
          notes: '',
          connection: { method: 'api_key', connectedAt: '2026-12-01T00:00:00.000Z' },
          models: [{ ref: 'test:model', providerId: 'test', id: 'model', name: 'Test Model', via: 'api_key', capabilities: ['chat'] }],
        },
      ],
    });
    useWorkspaceStore.setState({
      root: state.root,
      name: 'int-ws',
      tree: [{ name: 'index.ts', path: 'src/index.ts', type: 'file' }],
      buffers: {},
    } as never);
    useMemoryStore.setState({ lessons: [], loaded: false, error: null, status: null });
    useAgentStore.setState({
      agents: structuredClone(initialAgents),
      selectedAgentId: null,
      roleDefaults,
      activeMission: null,
      isLiveRunning: false,
      managerChatMessages: [],
      activity: [],
      terminalLogs: [],
      orchestratorMode: 'ask',
      teamStrategy: 'adaptive',
      learningMode: 'off',
      autoLearning: true,
      autoCreateSpecialists: true,
      modelScope: 'any',
      complexityRouting: false,
      forceSetup: false,
    });
  });

  afterEach(() => {
    fs.rmSync(state.root, { recursive: true, force: true });
  });

  it('loads memory if needed, creates an unmatched specialist, saves source=auto lessons, logs activity, and injects both into Sovereign on the SAME turn', async () => {
    await sendToOrchestrator(
      'We use pnpm instead of npm across the project. Always set CPU and memory limits on Kubernetes pods and Helm charts.',
      [],
    );

    expect(state.chatCalls).toHaveLength(1);
    const systemPrompt = state.chatCalls[0].system;

    // Specialist was created before rosterDescription() ran for this turn
    const agents = Object.values(useAgentStore.getState().agents);
    const devops = agents.find((a) => a.specialty?.includes('Kubernetes'));
    expect(devops).toBeDefined();
    expect(devops?.role).toBe('backend');
    expect(devops?.department).toBe('Engineering');
    expect(devops?.roomLocation).toBe('Dev Bay');
    expect(devops?.model).toBe('test:model');
    expect(useAgentStore.getState().selectedAgentId).toBeNull();
    expect(systemPrompt).toContain(devops!.name);
    expect(systemPrompt).toContain(devops!.specialty!);

    // Lessons were persisted to memory and injected into Sovereign's memoryBrief on the same turn
    const persisted = serverLoadLessons(state.root);
    expect(persisted).toHaveLength(2);
    expect(persisted.every((l) => l.source === 'auto')).toBe(true);
    expect(persisted.find((l) => l.text.includes('Kubernetes'))?.agentId).toBe(devops!.id);
    expect(persisted.find((l) => l.text.includes('pnpm'))?.agentId).toBe('team');
    expect(useMemoryStore.getState().loaded).toBe(true);
    expect(useMemoryStore.getState().lessons).toHaveLength(2);
    expect(systemPrompt).toContain('pnpm instead of npm');

    // Concise learning activity logs recorded without adding noisy system bubbles to chat
    const learningLogs = useAgentStore.getState().activity.filter((a) => a.kind === 'learning');
    expect(learningLogs.some((a) => a.text.includes('Auto-created specialist'))).toBe(true);
    expect(learningLogs.some((a) => a.text.startsWith('Auto-learned'))).toBe(true);
    expect(useAgentStore.getState().managerChatMessages.some((m) => m.sender === 'system')).toBe(false);

    // Follow-up message in the same domain reuses the specialist without duplicating it
    const countBefore = Object.keys(useAgentStore.getState().agents).length;
    await sendToOrchestrator('Never deploy Kubernetes pods as root user in Helm templates.', []);
    expect(Object.keys(useAgentStore.getState().agents)).toHaveLength(countBefore);
    const updatedLessons = serverLoadLessons(state.root);
    expect(updatedLessons).toHaveLength(3);
    expect(updatedLessons.find((l) => l.text.includes('root user'))?.agentId).toBe(devops!.id);
  });

  it('logs confirmation activity when a closely related rule reinforces an existing lesson', async () => {
    serverAddLessons(state.root, [
      { agentId: 'agent-frontend', kind: 'convention', text: 'Use Tailwind CSS tokens for button styling', source: 'auto' },
    ]);

    await sendToOrchestrator('Always use Tailwind CSS tokens for button styling and focus states.', []);

    const persisted = serverLoadLessons(state.root);
    expect(persisted).toHaveLength(1);
    expect(persisted[0].reinforced).toBe(1);
    const logs = useAgentStore.getState().activity.filter((a) => a.kind === 'learning');
    expect(logs.some((a) => /Confirmed .*known lesson/i.test(a.text))).toBe(true);
  });

  it('respects autoLearning=false and autoCreateSpecialists=false store toggles', async () => {
    useAgentStore.getState().setAutoLearning(false);
    await sendToOrchestrator('Always set CPU and memory limits on Kubernetes pods and Helm charts.', []);
    expect(serverLoadLessons(state.root)).toEqual([]);
    expect(Object.keys(useAgentStore.getState().agents)).toHaveLength(Object.keys(initialAgents).length);

    useAgentStore.getState().setAutoLearning(true);
    useAgentStore.getState().setAutoCreateSpecialists(false);
    await sendToOrchestrator('Always set CPU and memory limits on Kubernetes pods and Helm charts.', []);
    expect(Object.keys(useAgentStore.getState().agents)).toHaveLength(Object.keys(initialAgents).length);
    const persisted = serverLoadLessons(state.root);
    expect(persisted).toHaveLength(1);
    expect(persisted[0].source).toBe('auto');
  });

  it('skips auto-learning on suppressUserEcho, reuseReplyId, and short generic E2E prompts', async () => {
    await sendToOrchestrator('Always use pnpm instead of npm across the project.', [], { suppressUserEcho: true });
    await sendToOrchestrator('Always use pnpm instead of npm across the project.', [], { reuseReplyId: 'missing-id' });
    await sendToOrchestrator('Greet the user.', []);
    await sendToOrchestrator('Greet the user and add subtraction.', []);
    await sendToOrchestrator('Fix the firmware greeting.', []);

    expect(serverLoadLessons(state.root)).toEqual([]);
    expect(Object.keys(useAgentStore.getState().agents)).toHaveLength(Object.keys(initialAgents).length);
    expect(useAgentStore.getState().activity.filter((a) => a.kind === 'learning')).toEqual([]);
  });

  it('never throws or blocks chat when /api/memory GET or POST fails', async () => {
    state.failMemoryAdd = true;
    await sendToOrchestrator('Always use pnpm instead of npm across the project.', []);
    const reply1 = useAgentStore.getState().managerChatMessages.filter((m) => m.sender === 'manager').at(-1);
    expect(reply1?.text).toBe('Acknowledged.');
    expect(reply1?.error).toBeUndefined();
    expect(useAgentStore.getState().activity.some((a) => a.kind === 'learning' && a.level === 'warn')).toBe(true);

    useMemoryStore.setState({ lessons: [], loaded: false, error: null });
    state.failMemoryAdd = false;
    state.failMemoryLoad = true;
    await sendToOrchestrator('Always use pnpm instead of npm across the project.', []);
    const reply2 = useAgentStore.getState().managerChatMessages.filter((m) => m.sender === 'manager').at(-1);
    expect(reply2?.text).toBe('Acknowledged.');
    expect(reply2?.error).toBeUndefined();
  });

  it('wires MemorySettings markup, store actions, subscriptions, and profileExport directly to typed AgentStoreState', async () => {
    const React = await import('react');
    const { renderToStaticMarkup } = await import('react-dom/server');
    const observed: Array<{ autoLearning: boolean; autoCreateSpecialists: boolean }> = [];
    const unsubscribe = useAgentStore.subscribe((s) => {
      observed.push({ autoLearning: s.autoLearning, autoCreateSpecialists: s.autoCreateSpecialists });
    });

    try {
      const html = renderToStaticMarkup(React.createElement(MemorySettings));
      expect(html).toContain('data-testid="auto-learning-toggle"');
      expect(html).toContain('data-testid="auto-create-specialists-toggle"');
      expect(html).toContain('Automatic smart learning');
      expect(html).toContain('Auto-create specialist agents for new domains');

      const store = useAgentStore.getState();
      store.setAutoLearning(false);
      store.setAutoCreateSpecialists(false);

      expect(useAgentStore.getState().autoLearning).toBe(false);
      expect(useAgentStore.getState().autoCreateSpecialists).toBe(false);
      expect(observed.at(-1)).toEqual({ autoLearning: false, autoCreateSpecialists: false });

      const exported = exportSettingsProfile(useAgentStore.getState());
      expect(exported.autoLearning).toBe(false);
      expect(exported.autoCreateSpecialists).toBe(false);

      store.setAutoLearning(true);
      store.setAutoCreateSpecialists(true);
      expect(useAgentStore.getState().autoLearning).toBe(true);
      expect(useAgentStore.getState().autoCreateSpecialists).toBe(true);

      const parsed = parseSettingsProfile(JSON.stringify(exported));
      expect(parsed.ok).toBe(true);
      if (parsed.ok) {
        applySettingsProfile(parsed.profile);
        expect(useAgentStore.getState().autoLearning).toBe(false);
        expect(useAgentStore.getState().autoCreateSpecialists).toBe(false);
      }
    } finally {
      unsubscribe();
    }
  });
});
