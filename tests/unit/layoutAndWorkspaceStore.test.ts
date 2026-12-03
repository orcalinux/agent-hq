import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const apiMocks = vi.hoisted(() => ({
  workspace: vi.fn(),
  files: vi.fn(),
  gitStatus: vi.fn(),
  setWorkspaceRoot: vi.fn(),
  readFile: vi.fn(),
}));

vi.mock('@/api/client', () => ({
  api: {
    workspace: apiMocks.workspace,
    files: apiMocks.files,
    gitStatus: apiMocks.gitStatus,
    setWorkspaceRoot: apiMocks.setWorkspaceRoot,
    readFile: apiMocks.readFile,
  },
}));

import { useLayoutStore } from '@/store/useLayoutStore';
import { useWorkspaceStore } from '@/store/useWorkspaceStore';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('useLayoutStore & useWorkspaceStore hardening', () => {
  beforeEach(() => {
    useLayoutStore.getState().reset();
    useWorkspaceStore.setState({
      root: '',
      name: '',
      lockedByEnv: false,
      recent: [],
      tree: [],
      truncated: false,
      loading: false,
      error: null,
      buffers: {},
      openTabs: [],
      activePath: null,
      editorMode: 'code',
      problems: [],
      problemsCheckedAt: null,
      problemsRunning: false,
      terminal: [],
      git: null,
      diffTarget: null,
    });
    vi.clearAllMocks();
    apiMocks.gitStatus.mockResolvedValue({ isRepo: false, files: [] });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('defaults to Chat-first workbench closed and resets workbenchWidthCustom', () => {
    const layout = useLayoutStore.getState();
    expect(layout.workspaceLayout).toBe('chat');
    expect(layout.workbenchOpen).toBe(false);
    expect(layout.workbenchWidthCustom).toBe(false);

    layout.set({ workbenchOpen: true, workbenchWidth: 680, workbenchWidthCustom: true });
    expect(useLayoutStore.getState().workbenchWidthCustom).toBe(true);

    useLayoutStore.getState().reset();
    expect(useLayoutStore.getState().workbenchWidth).toBe(560);
    expect(useLayoutStore.getState().workbenchWidthCustom).toBe(false);
    expect(useLayoutStore.getState().workbenchOpen).toBe(false);
  });

  it('migrates corrupt or legacy v0 layout payloads safely', () => {
    const migrate = useLayoutStore.persist.getOptions().migrate!;
    const fromArray = migrate(['bad'], 0) as ReturnType<typeof useLayoutStore.getState>;
    expect(fromArray.workspaceLayout).toBe('chat');
    expect(fromArray.workbenchWidth).toBe(560);
    expect(fromArray.workbenchWidthCustom).toBe(false);
    expect(fromArray.chatVisible).toBe(true);

    const legacy = migrate({ workspaceLayout: 'code', bottomVisible: false, workbenchWidth: Number.NaN, chatVisible: false }, 0) as ReturnType<typeof useLayoutStore.getState>;
    expect(legacy.workspaceLayout).toBe('chat');
    expect(legacy.chatVisible).toBe(true);
    expect(legacy.workbenchWidth).toBe(560);
    expect(legacy.bottomVisible).toBe(false);

    const v1Valid = migrate({ workspaceLayout: 'code', chatVisible: false, workbenchWidth: 640, workbenchWidthCustom: true, bottomVisible: false }, 1) as ReturnType<typeof useLayoutStore.getState>;
    expect(v1Valid.workspaceLayout).toBe('code');
    expect(v1Valid.chatVisible).toBe(false);
    expect(v1Valid.workbenchWidth).toBe(640);
    expect(v1Valid.workbenchWidthCustom).toBe(true);
  });

  it('preserves diff mode only when preserveMode is passed and resets diff on showDiff(null)', async () => {
    apiMocks.readFile.mockResolvedValue({ path: 'src/a.ts', content: 'const a = 1;\n', binary: false });
    await useWorkspaceStore.getState().openFile('src/a.ts');
    useWorkspaceStore.getState().showDiff({ path: 'src/a.ts', content: 'const a = 2;\n', label: 'proposal' });
    expect(useWorkspaceStore.getState().editorMode).toBe('diff');

    await useWorkspaceStore.getState().openFile('src/a.ts', { preserveMode: true });
    expect(useWorkspaceStore.getState().editorMode).toBe('diff');

    await useWorkspaceStore.getState().openFile('src/a.ts');
    expect(useWorkspaceStore.getState().editorMode).toBe('code');

    useWorkspaceStore.getState().showDiff({ path: 'src/a.ts', content: 'const a = 2;\n', label: 'proposal' });
    useWorkspaceStore.getState().showDiff(null);
    expect(useWorkspaceStore.getState().diffTarget).toBeNull();
    expect(useWorkspaceStore.getState().editorMode).toBe('code');
  });

  it('collapses Chat workbench when closing the last open tab with no explorer or bottom drawer', async () => {
    apiMocks.readFile.mockResolvedValue({ path: 'src/a.ts', content: 'const a = 1;\n', binary: false });
    await useWorkspaceStore.getState().openFile('src/a.ts');
    expect(useLayoutStore.getState().workbenchOpen).toBe(true);

    useWorkspaceStore.getState().closeTab('src/a.ts');
    expect(useWorkspaceStore.getState().openTabs).toEqual([]);
    expect(useLayoutStore.getState().workbenchOpen).toBe(false);
  });

  it('ignores stale in-flight readFile and refreshTree responses after root switches', async () => {
    const staleTree = deferred<{ files: Array<{ name: string; path: string; type: 'file' }>; truncated: boolean }>();
    const staleRead = deferred<{ path: string; content: string; binary: boolean }>();

    apiMocks.files.mockReturnValueOnce(staleTree.promise);
    const oldRefresh = useWorkspaceStore.getState().refreshTree();

    apiMocks.readFile.mockReturnValueOnce(staleRead.promise);
    const oldOpen = useWorkspaceStore.getState().openFile('old.ts');

    apiMocks.setWorkspaceRoot.mockResolvedValueOnce({ root: '/new-root', name: 'new-root', recent: [] });
    apiMocks.workspace.mockResolvedValueOnce({ root: '/new-root', name: 'new-root', lockedByEnv: false, recent: [] });
    apiMocks.files.mockResolvedValueOnce({ files: [{ name: 'fresh.ts', path: 'fresh.ts', type: 'file' }], truncated: false });

    await useWorkspaceStore.getState().setRoot('/new-root');
    expect(useWorkspaceStore.getState().root).toBe('/new-root');
    expect(useWorkspaceStore.getState().tree.map((f) => f.path)).toEqual(['fresh.ts']);
    expect(useWorkspaceStore.getState().openTabs).toEqual([]);
    expect(useWorkspaceStore.getState().diffTarget).toBeNull();
    expect(useWorkspaceStore.getState().problemsCheckedAt).toBeNull();

    staleTree.resolve({ files: [{ name: 'stale.ts', path: 'stale.ts', type: 'file' }], truncated: false });
    staleRead.resolve({ path: 'old.ts', content: 'stale content', binary: false });
    await Promise.all([oldRefresh, oldOpen]);

    expect(useWorkspaceStore.getState().tree.map((f) => f.path)).toEqual(['fresh.ts']);
    expect(useWorkspaceStore.getState().buffers['old.ts']).toBeUndefined();
  });

  it('excludes transient editorMode from persisted partial state', () => {
    useWorkspaceStore.setState({ root: '', openTabs: ['src/a.ts'], activePath: 'src/a.ts', editorMode: 'diff' });
    const partialize = useWorkspaceStore.persist.getOptions().partialize!(useWorkspaceStore.getState());
    expect(partialize).toEqual({ root: '', openTabs: ['src/a.ts'], activePath: 'src/a.ts' });
    expect('editorMode' in (partialize as Record<string, unknown>)).toBe(false);
  });
});
