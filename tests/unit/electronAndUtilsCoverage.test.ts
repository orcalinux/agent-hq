import { afterEach, describe, expect, it, vi } from 'vitest';
import { installDesktopBridge } from '@/desktop/bridge';
import { DEFAULT_FAILOVER_ORDER } from '@/engine/failover';
import { PRELOADED_MISSIONS, parseUnifiedDiffLines } from '@/engine/preloadedMissions';
import { createInitialSOPSnapshot, getNextSOPStage, getSOPStageIndex, transitionSOPMachine } from '@/engine/simulationEngine';
import { DEFAULT_NOTIFICATION_PREFS } from '@/store/defaultState';
import { useAgentStore } from '@/store/useAgentStore';
import { useLayoutStore } from '@/store/useLayoutStore';
import { useWorkspaceStore } from '@/store/useWorkspaceStore';
import { applySettingsProfile, exportSettingsProfile, parseSettingsProfile } from '@/utils/profileExport';
import { playNotificationChime } from '@/utils/sound';
import {
  FOCUS_TERMINAL_EVENT,
  hideWorkspaceBottom,
  openIntegratedTerminal,
  openWorkspaceBottomTab,
  toggleWorkspaceBottom,
  toggleWorkspaceExplorer,
} from '@/utils/terminalActions';
import { DEFAULT_TYPOGRAPHY } from '@/utils/typography';

describe('electron bridge, simulation engine, terminal actions, profile & sound coverage', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.resetModules();
    vi.doUnmock('electron');
  });

  it('snapshots application menus cleanly and dispatches valid menu roles while ignoring malformed ids', async () => {
    const clicked: unknown[] = [];
    let fullScreen = false;
    let maximized = false;
    const fakeMenu = {
      items: [
        { label: '&File && Edit', visible: true, enabled: true, type: 'normal', submenu: {
          items: [
            { label: 'Hidden', visible: false, enabled: true, type: 'normal' },
            { label: 'Disabled', visible: true, enabled: false, type: 'normal', role: 'copy' },
            { label: 'sep', visible: true, enabled: true, type: 'separator' },
            { label: '&Zoom In', visible: true, enabled: true, type: 'checkbox', checked: true, accelerator: 'CmdOrCtrl+=', role: 'zoomin' },
            { label: 'Custom Action', visible: true, enabled: true, type: 'normal', click: (item: unknown) => clicked.push((item as { label: string }).label) },
          ],
        } },
      ],
    };
    const showAboutPanel = vi.fn();
    let zoom = 0;
    const fakeWindow = {
      isFullScreen: () => fullScreen,
      setFullScreen: (v: boolean) => { fullScreen = v; },
      isMaximized: () => maximized,
      maximize: () => { maximized = true; },
      unmaximize: () => { maximized = false; },
      minimize: vi.fn(),
      close: vi.fn(),
      focus: vi.fn(),
      webContents: {
        undo: vi.fn(),
        redo: vi.fn(),
        cut: vi.fn(),
        copy: vi.fn(),
        paste: vi.fn(),
        pasteAndMatchStyle: vi.fn(),
        delete: vi.fn(),
        selectAll: vi.fn(),
        reload: vi.fn(),
        reloadIgnoringCache: vi.fn(),
        toggleDevTools: vi.fn(),
        getZoomLevel: () => zoom,
        setZoomLevel: (v: number) => { zoom = v; },
      },
    };
    vi.doMock('electron', () => ({
      app: { showAboutPanel },
      Menu: { getApplicationMenu: () => fakeMenu },
    }));

    const { menuSnapshot, runMenuItem } = await import('../../electron/applicationMenu');
    const snap = menuSnapshot();
    expect(snap).toHaveLength(1);
    expect(snap[0].label).toBe('File & Edit');
    expect(snap[0].children?.map((c) => c.label)).toEqual(['Disabled', 'sep', 'Zoom In', 'Custom Action']);
    expect(snap[0].children?.[2]).toMatchObject({ checked: true, shortcut: 'CmdOrCtrl+=' });

    runMenuItem('0.3', fakeWindow as never);
    expect(zoom).toBe(0.5);
    runMenuItem('0.4', fakeWindow as never);
    expect(clicked).toEqual(['Custom Action']);

    // Invalid IDs, disabled item, and separator are safely ignored
    runMenuItem('../evil', fakeWindow as never);
    runMenuItem('0.1', fakeWindow as never);
    runMenuItem('0.2', fakeWindow as never);
    expect(fakeWindow.webContents.copy).not.toHaveBeenCalled();
  });

  it('exposes hardened preload and trayPreload APIs with unsubscribe cleanup', async () => {
    const exposed = new Map<string, unknown>();
    const handlers = new Map<string, (...args: unknown[]) => void>();
    const ipcRenderer = {
      sendSync: vi.fn((ch: string) => (ch === 'desktop:version' ? '0.30.0' : null)),
      send: vi.fn(),
      invoke: vi.fn(async () => true),
      on: vi.fn((ch: string, fn: (...args: unknown[]) => void) => handlers.set(ch, fn)),
      removeListener: vi.fn((ch: string) => handlers.delete(ch)),
    };
    vi.doMock('electron', () => ({
      contextBridge: { exposeInMainWorld: (name: string, api: unknown) => exposed.set(name, api) },
      ipcRenderer,
    }));

    await import('../../electron/preload');
    await import('../../electron/trayPreload');

    const desktopApi = exposed.get('agentHqDesktop') as Record<string, (...a: unknown[]) => unknown>;
    expect(desktopApi).toBeDefined();
    expect(desktopApi.version).toBe('0.30.0');
    desktopApi.setTheme('weird');
    expect(ipcRenderer.send).toHaveBeenCalledWith('desktop:theme', 'dark');
    desktopApi.showMenu(12.7, Number.NaN);
    expect(ipcRenderer.send).toHaveBeenCalledWith('desktop:menu', { x: 13, y: 0 });
    desktopApi.installUpdate('other');
    expect(ipcRenderer.send).toHaveBeenCalledWith('desktop:update-install', 'now');

    const maxCb = vi.fn();
    const unsub = desktopApi.onMaximized(maxCb) as () => void;
    handlers.get('desktop:maximized')?.({}, 1);
    expect(maxCb).toHaveBeenCalledWith(true);
    unsub();
    expect(ipcRenderer.removeListener).toHaveBeenCalled();

    const trayApi = exposed.get('agentHqTray') as Record<string, (...a: unknown[]) => unknown>;
    expect(trayApi).toBeDefined();
    const trayCb = vi.fn();
    const unsubTray = trayApi.onState(trayCb) as () => void;
    handlers.get('desktop:tray-state')?.({}, { status: 'idle' });
    expect(trayCb).toHaveBeenCalledWith({ status: 'idle' });
    unsubTray();
  });

  it('transitions simulationEngine SOP states and parses preloaded mission diffs accurately', () => {
    expect(PRELOADED_MISSIONS.length).toBeGreaterThanOrEqual(3);
    for (const m of PRELOADED_MISSIONS) {
      expect(m.id && m.title && m.prompt && m.mermaidDiagram).toBeTruthy();
    }
    expect(getSOPStageIndex('implementation')).toBeGreaterThan(0);
    expect(getNextSOPStage('briefing')).toBe('architecture');
    expect(getNextSOPStage('shipped')).toBe('shipped');

    let snap = createInitialSOPSnapshot();
    expect(snap.status).toBe('idle');
    snap = transitionSOPMachine(snap, { type: 'STEP_START', stage: 'implementation' } as never);
    expect(snap).toMatchObject({ currentStage: 'implementation', status: 'running' });
    snap = transitionSOPMachine(snap, { type: 'QA_REJECT_LOOPBACK', returnToStage: 'implementation' } as never);
    expect(snap).toMatchObject({ status: 'qa_loopback', qaRejectCount: 1 });
    snap = transitionSOPMachine(snap, { type: 'COMMIT_CREATED', commit: { isPatch: true } } as never);
    expect(snap).toMatchObject({ status: 'running', patchCommitCount: 1 });
    snap = transitionSOPMachine(snap, { type: 'QA_APPROVAL_PULSE' } as never);
    expect(snap).toMatchObject({ currentStage: 'qa_review', qaApproved: true });

    const hunkLines = parseUnifiedDiffLines('@@ -10,2 +20,2 @@\n same\n-old\n+new');
    expect(hunkLines).toEqual([
      { type: 'normal', oldLineNumber: 10, newLineNumber: 20, content: 'same' },
      { type: 'del', oldLineNumber: 11, content: 'old' },
      { type: 'add', newLineNumber: 21, content: 'new' },
    ]);
  });

  it('toggles Chat-first workbench panes and dispatches terminal focus events cleanly', () => {
    const prevLayout = { ...useLayoutStore.getState() };
    const prevView = useAgentStore.getState().activeView;
    const prevTabs = useWorkspaceStore.getState().openTabs;
    const dispatched: string[] = [];
    const origWindow = globalThis.window;
    const origRaf = globalThis.requestAnimationFrame;
    try {
      globalThis.requestAnimationFrame = ((cb: FrameRequestCallback) => { cb(0); return 1; }) as typeof requestAnimationFrame;
      globalThis.window = { dispatchEvent: (ev: Event) => { dispatched.push(ev.type); return true; } } as unknown as Window & typeof globalThis;

      useWorkspaceStore.setState({ openTabs: [] });
      useLayoutStore.getState().set({ workspaceLayout: 'chat', workbenchOpen: false, workbenchExplorerVisible: false, workbenchBottomVisible: false });

      toggleWorkspaceExplorer();
      expect(useLayoutStore.getState()).toMatchObject({ workbenchOpen: true, workbenchExplorerVisible: true });

      openWorkspaceBottomTab('changes', true);
      expect(useLayoutStore.getState()).toMatchObject({ workbenchBottomVisible: true, bottomTab: 'changes' });

      // Toggling same active tab closes bottom panel while keeping explorer open
      openWorkspaceBottomTab('changes', true);
      expect(useLayoutStore.getState()).toMatchObject({ workbenchBottomVisible: false, workbenchOpen: true });

      openIntegratedTerminal();
      expect(useAgentStore.getState().activeView).toBe('workspace');
      expect(useLayoutStore.getState().bottomTab).toBe('terminal');
      expect(dispatched).toEqual([FOCUS_TERMINAL_EVENT]);

      hideWorkspaceBottom();
      toggleWorkspaceExplorer();
      expect(useLayoutStore.getState().workbenchOpen).toBe(false);

      toggleWorkspaceBottom();
      expect(useLayoutStore.getState()).toMatchObject({ workbenchOpen: true, workbenchBottomVisible: true });
    } finally {
      globalThis.window = origWindow;
      globalThis.requestAnimationFrame = origRaf;
      useLayoutStore.setState(prevLayout);
      useAgentStore.setState({ activeView: prevView });
      useWorkspaceStore.setState({ openTabs: prevTabs });
    }
  });

  it('exports/imports secret-free settings profiles and handles sound chimes safely', () => {
    const prev = useAgentStore.getState();
    try {
      const exported = exportSettingsProfile({
        themePreference: 'light',
        typography: { ...DEFAULT_TYPOGRAPHY, uiFontSize: 16 },
        teamStrategy: 'fixed',
        maxParallel: 5,
        approvalMode: 'auto',
        learningMode: 'feedback',
        modelScope: 'sovereign',
        complexityRouting: false,
        forceSetup: true,
        tierModels: { complex: 'deepseek:deepseek-reasoner' },
        tierModes: { complex: 'locked' },
        roleDefaults: { ...prev.roleDefaults, manager: 'deepseek:deepseek-chat' },
        failoverOrder: ['deepseek', 'anthropic'],
        maxTransientRetries: 4,
        runLimits: prev.runLimits,
        budgetPolicy: prev.budgetPolicy,
        verificationCommand: 'npm test',
        customCommands: [],
        notificationPrefs: { ...DEFAULT_NOTIFICATION_PREFS, playSound: true },
      });
      const json = JSON.stringify(exported);
      expect(json).not.toContain('apiKey');
      const parsed = parseSettingsProfile(json);
      expect(parsed.ok).toBe(true);
      if (parsed.ok) {
        expect(parsed.profile.failoverOrder[0]).toBe('deepseek');
        expect(parsed.profile.failoverOrder).toHaveLength(DEFAULT_FAILOVER_ORDER.length);
        applySettingsProfile(parsed.profile);
        expect(useAgentStore.getState().maxParallel).toBe(5);
        expect(useAgentStore.getState().maxTransientRetries).toBe(4);
        expect(useAgentStore.getState().notificationPrefs.playSound).toBe(true);
      }

      // Safe headless chime returns false with no window, true when AudioContext exists
      expect(playNotificationChime('success')).toBe(false);
    } finally {
      useAgentStore.setState({
        themePreference: prev.themePreference,
        typography: prev.typography,
        teamStrategy: prev.teamStrategy,
        maxParallel: prev.maxParallel,
        approvalMode: prev.approvalMode,
        learningMode: prev.learningMode,
        modelScope: prev.modelScope,
        complexityRouting: prev.complexityRouting,
        forceSetup: prev.forceSetup,
        tierModels: prev.tierModels,
        tierModes: prev.tierModes,
        roleDefaults: prev.roleDefaults,
        failoverOrder: prev.failoverOrder,
        maxTransientRetries: prev.maxTransientRetries,
        verificationCommand: prev.verificationCommand,
        notificationPrefs: prev.notificationPrefs,
      });
    }
  });

  it('triggers Web Audio chime in browser mode and respects notificationPrefs in desktop mode', () => {
    const prev = useAgentStore.getState();
    const origWindow = globalThis.window;
    const origDocument = globalThis.document;
    const startMock = vi.fn();
    const stopMock = vi.fn();
    class FakeAudioContext {
      currentTime = 0;
      state = 'running';
      destination = {};
      createOscillator() {
        return {
          type: 'sine',
          frequency: { setValueAtTime: vi.fn() },
          connect: vi.fn(),
          start: startMock,
          stop: stopMock,
        };
      }
      createGain() {
        return {
          gain: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() },
          connect: vi.fn(),
        };
      }
    }

    let cleanupBrowser: (() => void) | undefined;
    let cleanupDesktop: (() => void) | undefined;
    try {
      // Browser mode (no agentHqDesktop): chime fires when playSound is enabled and mission completes
      globalThis.window = { AudioContext: FakeAudioContext } as unknown as Window & typeof globalThis;
      useAgentStore.setState({
        notificationPrefs: { ...DEFAULT_NOTIFICATION_PREFS, onRunComplete: true, playSound: true },
        activeMission: { id: 'm1', title: 'Test', status: 'running', tasks: [] } as never,
      });
      cleanupBrowser = installDesktopBridge();
      useAgentStore.setState({
        activeMission: { id: 'm1', title: 'Test', status: 'completed', tasks: [] } as never,
      });
      expect(startMock).toHaveBeenCalledTimes(2);
      cleanupBrowser();
      cleanupBrowser = undefined;

      // Desktop mode: notify fires only when matching notificationPref is enabled
      const notify = vi.fn();
      const desktopMock = {
        platform: 'linux',
        onCommand: vi.fn(() => () => {}),
        setTheme: vi.fn(),
        setStatus: vi.fn(),
        setTraySnapshot: vi.fn(),
        notify,
      };
      globalThis.window = { agentHqDesktop: desktopMock, AudioContext: FakeAudioContext } as unknown as Window & typeof globalThis;
      globalThis.document = {
        hidden: true,
        hasFocus: () => false,
        documentElement: { dataset: {} },
      } as unknown as Document;

      useAgentStore.setState({
        notificationPrefs: { ...DEFAULT_NOTIFICATION_PREFS, onRunComplete: true, playSound: false },
        activeMission: { id: 'm2', title: 'Ship', status: 'running', tasks: [] } as never,
      });
      cleanupDesktop = installDesktopBridge();
      useAgentStore.setState({
        activeMission: { id: 'm2', title: 'Ship', status: 'completed', tasks: [], proposedChanges: [] } as never,
      });
      expect(notify).toHaveBeenCalledWith('Run finished', 'Ship');

      notify.mockClear();
      useAgentStore.setState({
        notificationPrefs: { ...DEFAULT_NOTIFICATION_PREFS, onRunComplete: false, playSound: false },
        activeMission: { id: 'm3', title: 'Quiet', status: 'running', tasks: [] } as never,
      });
      useAgentStore.setState({
        activeMission: { id: 'm3', title: 'Quiet', status: 'completed', tasks: [], proposedChanges: [] } as never,
      });
      expect(notify).not.toHaveBeenCalled();
    } finally {
      cleanupBrowser?.();
      cleanupDesktop?.();
      globalThis.window = origWindow;
      globalThis.document = origDocument;
      useAgentStore.setState({
        activeMission: prev.activeMission,
        notificationPrefs: prev.notificationPrefs,
      });
    }
  });
});
