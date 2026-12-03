import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const apiMocks = vi.hoisted(() => ({
  terminalSessions: vi.fn(),
  createTerminal: vi.fn(),
  closeTerminal: vi.fn(),
  restartTerminal: vi.fn(),
  writeTerminal: vi.fn(),
  resizeTerminal: vi.fn(),
  terminalStreamUrl: vi.fn((id: string) => `/api/terminal/stream?id=${id}`),
  progress: vi.fn(),
  upsertProgressGoal: vi.fn(),
  patchProgressGoal: vi.fn(),
  deleteProgressGoal: vi.fn(),
  addProgressCheckpoint: vi.fn(),
  memory: vi.fn(),
}));

vi.mock('@/api/client', () => ({
  api: {
    terminalSessions: apiMocks.terminalSessions,
    createTerminal: apiMocks.createTerminal,
    closeTerminal: apiMocks.closeTerminal,
    restartTerminal: apiMocks.restartTerminal,
    writeTerminal: apiMocks.writeTerminal,
    resizeTerminal: apiMocks.resizeTerminal,
    terminalStreamUrl: apiMocks.terminalStreamUrl,
    progress: apiMocks.progress,
    upsertProgressGoal: apiMocks.upsertProgressGoal,
    patchProgressGoal: apiMocks.patchProgressGoal,
    deleteProgressGoal: apiMocks.deleteProgressGoal,
    addProgressCheckpoint: apiMocks.addProgressCheckpoint,
    memory: apiMocks.memory,
  },
}));

vi.mock('@xterm/xterm', () => ({
  Terminal: class MockTerminal {
    cols = 100;
    rows = 24;
    options: Record<string, unknown> = {};
    element: HTMLElement | null = null;
    loadAddon() {}
    open() {}
    focus() {}
    clear() {}
    refresh() {}
    write() {}
    reset() {}
    dispose() {}
    attachCustomKeyEventHandler() {}
    onData() { return { dispose() {} }; }
    onResize() { return { dispose() {} }; }
  },
}));

vi.mock('@xterm/addon-fit', () => ({
  FitAddon: class MockFitAddon {
    fit() {}
  },
}));

vi.mock('@xterm/addon-web-links', () => ({
  WebLinksAddon: class MockWebLinksAddon {},
}));

class MockEventSource {
  static CLOSED = 2;
  static instances: MockEventSource[] = [];
  readyState = 1;
  listeners = new Map<string, Array<(e: { data?: string }) => void>>();
  closed = false;
  constructor(public url: string) {
    MockEventSource.instances.push(this);
  }
  addEventListener(type: string, cb: (e: { data?: string }) => void) {
    const arr = this.listeners.get(type) ?? [];
    arr.push(cb);
    this.listeners.set(type, arr);
  }
  emit(type: string, data?: string) {
    for (const cb of this.listeners.get(type) ?? []) cb({ data });
  }
  close() {
    this.closed = true;
    this.readyState = MockEventSource.CLOSED;
  }
}

const docEl = {
  getAttribute: () => 'dark',
  setAttribute: () => {},
};
vi.stubGlobal('EventSource', MockEventSource);
vi.stubGlobal('document', {
  documentElement: docEl,
  createElement: () => ({ style: {}, remove: () => {}, isConnected: false, offsetWidth: 0, parentElement: null }),
});
vi.stubGlobal('getComputedStyle', () => ({ getPropertyValue: () => '' }));

import { getRuntime, useTerminalStore } from '@/store/useTerminalStore';
import { useProgressStore } from '@/store/useProgressStore';
import { useMemoryStore } from '@/store/useMemoryStore';
import { useWorkspaceStore } from '@/store/useWorkspaceStore';

describe('useTerminalStore, useProgressStore & useMemoryStore hardening', () => {
  beforeEach(() => {
    MockEventSource.instances = [];
    for (const s of useTerminalStore.getState().sessions) {
      getRuntime(s.id)?.dispose();
    }
    useTerminalStore.setState({ sessions: [], activeId: null, error: null, creating: false, pendingFocusAt: null });
    useProgressStore.setState({ goals: [], activeGoalId: null, loaded: false, loading: false, error: null });
    useMemoryStore.setState({ lessons: [], loaded: false, loading: false, error: null });
    useWorkspaceStore.setState({ root: '/proj-a' });
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('tracks single-shot terminal focus requests with 15s TTL expiry', () => {
    vi.useFakeTimers();
    expect(useTerminalStore.getState().consumeFocus()).toBe(false);

    useTerminalStore.getState().requestFocus();
    expect(useTerminalStore.getState().consumeFocus()).toBe(true);
    expect(useTerminalStore.getState().consumeFocus()).toBe(false);

    useTerminalStore.getState().requestFocus();
    vi.advanceTimersByTime(16_000);
    expect(useTerminalStore.getState().consumeFocus()).toBe(false);
  });

  it('parses empty SSE exit as null, preserves exit code across error events, and cleans up on closed', async () => {
    const session = { id: 'term-1', shell: 'bash', cwd: '/proj-a', cols: 100, rows: 24, exited: false };
    apiMocks.terminalSessions.mockResolvedValueOnce({ available: true, sessions: [session] });

    await useTerminalStore.getState().sync();
    const es = MockEventSource.instances[0];
    expect(es).toBeDefined();

    es.emit('exit', '');
    expect(useTerminalStore.getState().sessions[0]).toMatchObject({ exited: true, exitCode: null });
    expect(es.closed).toBe(true);

    useTerminalStore.getState().markExited('term-1', 127);
    expect(useTerminalStore.getState().sessions[0].exitCode).toBe(127);
    es.readyState = MockEventSource.CLOSED;
    es.emit('error');
    expect(useTerminalStore.getState().sessions[0].exitCode).toBe(127);

    es.emit('closed');
    expect(useTerminalStore.getState().sessions).toHaveLength(0);
  });

  it('ignores stale sync results when close runs during an in-flight sync', async () => {
    const session = { id: 'term-race', shell: 'bash', cwd: '/proj-a', cols: 100, rows: 24, exited: false };
    let resolveSync!: (v: unknown) => void;
    apiMocks.terminalSessions.mockReturnValueOnce(new Promise((r) => { resolveSync = r; }));
    apiMocks.closeTerminal.mockResolvedValueOnce(undefined);

    const syncing = useTerminalStore.getState().sync();
    await useTerminalStore.getState().close('term-race');
    resolveSync({ available: true, sessions: [session] });
    await syncing;

    expect(useTerminalStore.getState().sessions).toHaveLength(0);
  });

  it('resets progress & memory stores on workspace root change and surfaces mutation errors', async () => {
    apiMocks.progress.mockResolvedValueOnce({
      store: {
        version: 1,
        goals: [{ id: 'g1', title: 'Old goal', status: 'active', summary: '', acceptanceCriteria: [], decisions: [], items: [], checkpoints: [], createdAt: 1, updatedAt: 1 }],
        activeGoalId: 'g1',
        keepLocal: false,
      },
      file: '.agent-hq/progress/goals.json',
      markdownFile: '.agent-hq/progress/PROGRESS.md',
    });
    await useProgressStore.getState().load();
    expect(useProgressStore.getState().loaded).toBe(true);
    expect(useProgressStore.getState().goals).toHaveLength(1);

    useMemoryStore.setState({
      lessons: [{ id: 'l1', agentId: 'team', kind: 'fact', text: 'stale lesson', source: 'user', createdAt: 1, updatedAt: 1, uses: 0, reinforced: 0 }],
      loaded: true,
    });

    useWorkspaceStore.setState({ root: '/proj-b' });
    expect(useProgressStore.getState().loaded).toBe(false);
    expect(useProgressStore.getState().goals).toEqual([]);
    expect(useMemoryStore.getState().loaded).toBe(false);
    expect(useMemoryStore.getState().lessons).toEqual([]);

    apiMocks.upsertProgressGoal.mockRejectedValueOnce(new Error('Disk read-only'));
    await expect(useProgressStore.getState().upsertGoal({ title: 'Fail goal' })).rejects.toThrow('Disk read-only');
    expect(useProgressStore.getState().error).toBe('Disk read-only');

    useProgressStore.setState({
      goals: [{ id: 'stale', title: 'Stale', status: 'active', summary: '', acceptanceCriteria: [], decisions: [], items: [], checkpoints: [], createdAt: 1, updatedAt: 1 }],
    });
    apiMocks.progress.mockRejectedValueOnce(new Error('Network down'));
    await useProgressStore.getState().load();
    expect(useProgressStore.getState().goals).toEqual([]);
    expect(useProgressStore.getState().error).toBe('Network down');
  });
});
