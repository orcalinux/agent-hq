import { beforeEach, describe, expect, it, vi } from 'vitest';

interface HookHarness {
  states: unknown[];
  refs: Array<{ current: unknown }>;
  callbacks: Array<{ fn: (...args: unknown[]) => unknown; deps?: readonly unknown[] }>;
  layoutEffects: Array<{ fn: () => void | (() => void); deps?: readonly unknown[]; cleanup?: void | (() => void) }>;
  passiveEffects: Array<{ fn: () => void | (() => void); deps?: readonly unknown[]; cleanup?: void | (() => void) }>;
  stateCursor: number;
  refCursor: number;
  cbCursor: number;
   pendingLayout: Array<{ idx: number; fn: () => void | (() => void); deps?: readonly unknown[] }>;
  pendingPassive: Array<{ idx: number; fn: () => void | (() => void); deps?: readonly unknown[] }>;
  dirty: boolean;
}

const hookRuntime = vi.hoisted(() => ({
  active: null as HookHarness | null,
}));

function depsSame(a?: readonly unknown[], b?: readonly unknown[]): boolean {
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (!Object.is(a[i], b[i])) return false;
  }
  return true;
}

vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>();
  return {
    ...actual,
    useState<T>(initial: T | (() => T)): [T, (next: T | ((prev: T) => T)) => void] {
      const h = hookRuntime.active;
      if (!h) return actual.useState(initial);
      const idx = h.stateCursor++;
      if (idx >= h.states.length) {
        h.states.push(typeof initial === 'function' ? (initial as () => T)() : initial);
      }
      const setState = (next: T | ((prev: T) => T)) => {
        const prev = h.states[idx] as T;
        const resolved = typeof next === 'function' ? (next as (p: T) => T)(prev) : next;
        if (!Object.is(prev, resolved)) {
          h.states[idx] = resolved;
          h.dirty = true;
        }
      };
      return [h.states[idx] as T, setState];
    },
    useRef<T>(initial: T): { current: T } {
      const h = hookRuntime.active;
      if (!h) return actual.useRef(initial);
      const idx = h.refCursor++;
      if (idx >= h.refs.length) {
        h.refs.push({ current: initial });
      }
      return h.refs[idx] as { current: T };
    },
    useCallback<T extends (...args: never[]) => unknown>(fn: T, deps: readonly unknown[]): T {
      const h = hookRuntime.active;
      if (!h) return actual.useCallback(fn, deps);
      const idx = h.cbCursor++;
      const prev = h.callbacks[idx];
      if (prev && depsSame(prev.deps, deps)) return prev.fn as T;
      h.callbacks[idx] = { fn: fn as (...args: unknown[]) => unknown, deps };
      return fn;
    },
    useLayoutEffect(fn: () => void | (() => void), deps?: readonly unknown[]) {
      const h = hookRuntime.active;
      if (!h) return actual.useLayoutEffect(fn, deps);
      const idx = h.pendingLayout.length;
      h.pendingLayout.push({ idx, fn, deps });
    },
    useEffect(fn: () => void | (() => void), deps?: readonly unknown[]) {
      const h = hookRuntime.active;
      if (!h) return actual.useEffect(fn, deps);
      const idx = h.pendingPassive.length;
      h.pendingPassive.push({ idx, fn, deps });
    },
  };
});

const apiMocks = vi.hoisted(() => ({
  terminalSessions: vi.fn(),
  createTerminal: vi.fn(),
  closeTerminal: vi.fn(),
  terminalInput: vi.fn(),
  terminalResize: vi.fn(),
  terminalStreamUrl: vi.fn((id: string) => `/api/terminal/stream?id=${id}`),
}));

vi.mock('@/api/client', () => ({
  api: {
    terminalSessions: apiMocks.terminalSessions,
    createTerminal: apiMocks.createTerminal,
    closeTerminal: apiMocks.closeTerminal,
    terminalInput: apiMocks.terminalInput,
    terminalResize: apiMocks.terminalResize,
    terminalStreamUrl: apiMocks.terminalStreamUrl,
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
    onData() {
      return { dispose() {} };
    }
    onResize() {
      return { dispose() {} };
    }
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
  close() {
    this.closed = true;
    this.readyState = MockEventSource.CLOSED;
  }
}

class MockResizeObserver {
  static instances: MockResizeObserver[] = [];
  observed: unknown[] = [];
  disconnected = false;
  constructor(public callback: () => void) {
    MockResizeObserver.instances.push(this);
  }
  observe(target: unknown) {
    this.observed.push(target);
  }
  disconnect() {
    this.disconnected = true;
  }
}

function createMemoryStorage() {
  const store = new Map<string, string>();
  return {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, String(value));
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
    clear: () => {
      store.clear();
    },
  };
}

const mockSessionStorage = createMemoryStorage();

vi.stubGlobal('EventSource', MockEventSource);
vi.stubGlobal('ResizeObserver', MockResizeObserver);
vi.stubGlobal('sessionStorage', mockSessionStorage);
vi.stubGlobal('document', {
  documentElement: {
    getAttribute: () => 'dark',
    setAttribute: () => {},
  },
  createElement: () => ({ style: {}, remove: () => {}, isConnected: false, offsetWidth: 0, parentElement: null }),
});
vi.stubGlobal('getComputedStyle', () => ({ getPropertyValue: () => '' }));

import { PanZoom, computeFitView, type View } from '@/components/agents/PanZoom';
import { ACTIVE_TERMINAL_STORAGE_KEY, getRuntime, useTerminalStore } from '@/store/useTerminalStore';
import { mergeRunEvents } from '@/components/workspace/ServerRunsTab';

interface FakeContainerElement {
  clientWidth: number;
  clientHeight: number;
  getBoundingClientRect: () => { width: number; height: number; left: number; top: number };
  addEventListener: () => void;
  removeEventListener: () => void;
  setPointerCapture: () => void;
  closest: () => null;
}

function mountPanZoom(
  renderFn: () => { props: Record<string, unknown>; ref?: { current: unknown } },
  containerEl: FakeContainerElement,
) {
  const harness: HookHarness = {
    states: [],
    refs: [],
    callbacks: [],
    layoutEffects: [],
    passiveEffects: [],
    stateCursor: 0,
    refCursor: 0,
    cbCursor: 0,
    pendingLayout: [],
    pendingPassive: [],
    dirty: false,
  };

  let rootVNode: { props: Record<string, unknown>; ref?: { current: unknown } } = { props: {} };

  const flushLayoutEffects = () => {
    for (const item of harness.pendingLayout) {
      const prev = harness.layoutEffects[item.idx];
      if (!prev || !depsSame(prev.deps, item.deps)) {
        prev?.cleanup?.();
        const cleanup = item.fn();
        harness.layoutEffects[item.idx] = { fn: item.fn, deps: item.deps, cleanup };
      }
    }
  };

  const flushPassiveEffects = () => {
    for (const item of harness.pendingPassive) {
      const prev = harness.passiveEffects[item.idx];
      if (!prev || !depsSame(prev.deps, item.deps)) {
        prev?.cleanup?.();
        const cleanup = item.fn();
        harness.passiveEffects[item.idx] = { fn: item.fn, deps: item.deps, cleanup };
      }
    }
  };

  const renderCommitLayoutOnly = () => {
    let guard = 0;
    do {
      guard += 1;
      if (guard > 10) throw new Error('Infinite layout effect loop');
      harness.dirty = false;
      harness.stateCursor = 0;
      harness.refCursor = 0;
      harness.cbCursor = 0;
      harness.pendingLayout = [];
      harness.pendingPassive = [];
      hookRuntime.active = harness;
      try {
        rootVNode = renderFn();
      } finally {
        hookRuntime.active = null;
      }
      const refObj = rootVNode.props?.ref as { current: unknown } | undefined;
      if (refObj && typeof refObj === 'object' && 'current' in refObj) {
        refObj.current = containerEl;
      }
      flushLayoutEffects();
    } while (harness.dirty);
  };

  // Phase 1: Initial mount + synchronous useLayoutEffect BEFORE paint / BEFORE passive useEffect & ResizeObserver!
  renderCommitLayoutOnly();

  return {
    getRootProps: () => rootVNode.props,
    flushPassive: () => {
      flushPassiveEffects();
      if (harness.dirty) renderCommitLayoutOnly();
    },
    rerender: () => {
      renderCommitLayoutOnly();
      flushPassiveEffects();
      if (harness.dirty) renderCommitLayoutOnly();
    },
    unmount: () => {
      for (const eff of harness.layoutEffects) eff?.cleanup?.();
      for (const eff of harness.passiveEffects) eff?.cleanup?.();
    },
  };
}

describe('PanZoom synchronous mount autoFit & ResizeObserver behavior', () => {
  beforeEach(() => {
    MockResizeObserver.instances = [];
  });

  it('computes centered, clamped fit transforms via computeFitView', () => {
    // 1200x760 Office plan inside 780x620 viewport at 1280px screen width
    const fitted = computeFitView(780, 620, 1200, 760, 1.6);
    expect(fitted.zoom).toBeCloseTo((780 - 16) / 1200, 5);
    expect(fitted.x).toBeCloseTo(8, 5);
    expect(fitted.y).toBeGreaterThan(50);

    // Zero-sized unmeasured container returns identity view without NaN or negative zoom
    expect(computeFitView(0, 600, 1200, 760, 1.6)).toEqual({ zoom: 1, x: 0, y: 0 });
    expect(computeFitView(800, 0, 1200, 760, 1.6)).toEqual({ zoom: 1, x: 0, y: 0 });

    // Respects maxFitZoom cap when container is huge
    const capped = computeFitView(3000, 2000, 1200, 760, 1.2);
    expect(capped.zoom).toBe(1.2);
  });

  it('fits synchronously in useLayoutEffect on mount before ResizeObserver fires, and updates on resize unless touched', () => {
    const container: FakeContainerElement = {
      clientWidth: 780,
      clientHeight: 620,
      getBoundingClientRect: () => ({ width: container.clientWidth, height: container.clientHeight, left: 0, top: 0 }),
      addEventListener: () => {},
      removeEventListener: () => {},
      setPointerCapture: () => {},
      closest: () => null,
    };

    let observedView: View = { zoom: 1, x: 0, y: 0 };
    const mounted = mountPanZoom(
      () =>
        PanZoom({
          contentWidth: 1200,
          contentHeight: 760,
          autoFit: true,
          maxFitZoom: 1.6,
          children: (v) => {
            observedView = v;
            return null;
          },
        }) as unknown as { props: Record<string, unknown>; ref?: { current: unknown } },
      container,
    );

    // BEFORE passive useEffect / ResizeObserver has even been registered, useLayoutEffect already fitted synchronously!
    expect(MockResizeObserver.instances).toHaveLength(0);
    expect(observedView.zoom).toBeCloseTo((780 - 16) / 1200, 5);
    expect(observedView.x).toBeCloseTo(8, 5);

    // Now flush passive useEffects to register ResizeObserver
    mounted.flushPassive();
    expect(MockResizeObserver.instances).toHaveLength(1);
    const ro = MockResizeObserver.instances[0];

    // Resize container wider -> ResizeObserver refits automatically
    container.clientWidth = 1040;
    container.clientHeight = 720;
    ro.callback();
    mounted.rerender();
    expect(observedView.zoom).toBeCloseTo((1040 - 16) / 1200, 5);

    // Simulate user panning (sets touched.current = true) -> subsequent ResizeObserver callbacks do NOT clobber view
    const onPointerDown = mounted.getRootProps().onPointerDown as (e: unknown) => void;
    onPointerDown({
      button: 0,
      pointerId: 1,
      clientX: 100,
      clientY: 100,
      target: { closest: () => null },
      currentTarget: container,
    });
    const zoomAfterTouch = observedView.zoom;
    container.clientWidth = 640;
    ro.callback();
    mounted.rerender();
    expect(observedView.zoom).toBe(zoomAfterTouch);

    mounted.unmount();
    expect(ro.disconnected).toBe(true);
  });
});

describe('useTerminalStore sessionStorage active tab persistence & server run event deduplication', () => {
  const makeSession = (id: string) => ({
    id,
    title: 'bash',
    shell: 'bash',
    cwd: '/workspace',
    pid: 1000,
    createdAt: 1,
    exited: false,
    exitCode: null,
  });

  beforeEach(() => {
    MockEventSource.instances = [];
    mockSessionStorage.clear();
    for (const s of useTerminalStore.getState().sessions) {
      getRuntime(s.id)?.dispose();
    }
    useTerminalStore.setState({ sessions: [], activeId: null, error: null, creating: false, pendingFocusAt: null });
    vi.clearAllMocks();
  });

  it('persists selected terminal tab in sessionStorage and restores it across reload + sync()', async () => {
    const s1 = makeSession('term-tab-1');
    const s2 = makeSession('term-tab-2');
    const s3 = makeSession('term-tab-3');
    apiMocks.terminalSessions.mockResolvedValueOnce({ sessions: [s1, s2, s3], root: '/workspace' });

    await useTerminalStore.getState().sync();
    expect(useTerminalStore.getState().activeId).toBe('term-tab-1');

    // User selects tab 2
    useTerminalStore.getState().select('term-tab-2');
    expect(useTerminalStore.getState().activeId).toBe('term-tab-2');
    expect(mockSessionStorage.getItem(ACTIVE_TERMINAL_STORAGE_KEY)).toBe('term-tab-2');

    // Simulate page reload: in-memory store resets to empty, while sessionStorage survives
    for (const s of useTerminalStore.getState().sessions) {
      getRuntime(s.id)?.dispose();
    }
    useTerminalStore.setState({ sessions: [], activeId: null });

    apiMocks.terminalSessions.mockResolvedValueOnce({ sessions: [s1, s2, s3], root: '/workspace' });
    await useTerminalStore.getState().sync();

    expect(useTerminalStore.getState().activeId).toBe('term-tab-2');
    expect(mockSessionStorage.getItem(ACTIVE_TERMINAL_STORAGE_KEY)).toBe('term-tab-2');
  });

  it('falls back cleanly to tab 0 when the persisted active terminal was closed or missing on sync()', async () => {
    const s1 = makeSession('term-alive-1');
    const s2 = makeSession('term-alive-2');
    mockSessionStorage.setItem(ACTIVE_TERMINAL_STORAGE_KEY, 'term-gone-99');

    apiMocks.terminalSessions.mockResolvedValueOnce({ sessions: [s1, s2], root: '/workspace' });
    await useTerminalStore.getState().sync();

    expect(useTerminalStore.getState().activeId).toBe('term-alive-1');
    expect(mockSessionStorage.getItem(ACTIVE_TERMINAL_STORAGE_KEY)).toBe('term-alive-1');

    // Closing active tab updates sessionStorage to remaining tab, then removes key when empty
    apiMocks.closeTerminal.mockResolvedValue({ ok: true });
    await useTerminalStore.getState().close('term-alive-1');
    expect(useTerminalStore.getState().activeId).toBe('term-alive-2');
    expect(mockSessionStorage.getItem(ACTIVE_TERMINAL_STORAGE_KEY)).toBe('term-alive-2');

    await useTerminalStore.getState().close('term-alive-2');
    expect(useTerminalStore.getState().activeId).toBeNull();
    expect(mockSessionStorage.getItem(ACTIVE_TERMINAL_STORAGE_KEY)).toBeNull();
  });

  it('deduplicates replayed and live server run events by sequence number in chronological order', () => {
    const merged = mergeRunEvents(
      [
        { seq: 1, type: 'started', ts: 100, data: { mode: 'build' } },
        { seq: 2, type: 'planned', ts: 200, data: { summary: 'Two tasks' } },
      ],
      [
        { seq: 2, type: 'planned', ts: 200, data: { summary: 'Two tasks' } },
        { seq: 3, type: 'completed', ts: 300, data: { ok: true } },
      ],
    );
    expect(merged.map((e) => e.seq)).toEqual([1, 2, 3]);
  });
});
