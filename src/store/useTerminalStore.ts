import { create } from 'zustand';
import { Terminal, type ITheme } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { WebLinksAddon } from '@xterm/addon-web-links';
import { api, type TerminalInfo } from '@/api/client';
import { useAgentStore } from '@/store/useAgentStore';
import { buildMonoFontStack, DEFAULT_TYPOGRAPHY, TYPOGRAPHY_CHANGED_EVENT } from '@/utils/typography';

export interface TerminalRuntime {
  info: TerminalInfo;
  term: Terminal;
  fit: FitAddon;
  host: HTMLDivElement;
  source: EventSource | null;
  connected: boolean;
  dispose: () => void;
}

const runtimes = new Map<string, TerminalRuntime>();

export function getRuntime(id: string): TerminalRuntime | undefined {
  return runtimes.get(id);
}

const ANSI_DARK = {
  black: '#2a2a30', red: '#f0645c', green: '#4cc38a', yellow: '#e2b04a', blue: '#6aa3ff', magenta: '#c59af2', cyan: '#7dc4c4', white: '#d4d6da',
  brightBlack: '#5c5c66', brightRed: '#ff8a83', brightGreen: '#7ee0ad', brightYellow: '#f2c96d', brightBlue: '#8fbaff', brightMagenta: '#d9b8f8', brightCyan: '#9fdcdc', brightWhite: '#ffffff',
};
const ANSI_LIGHT = {
  black: '#18181b', red: '#c43a31', green: '#1a7f4e', yellow: '#a16207', blue: '#2563eb', magenta: '#8250df', cyan: '#0e7490', white: '#d0d0d8',
  brightBlack: '#6b6b76', brightRed: '#d9534a', brightGreen: '#23a064', brightYellow: '#b7791f', brightBlue: '#3b82f6', brightMagenta: '#9d6cf0', brightCyan: '#0891b2', brightWhite: '#f6f6f8',
};

export function terminalTheme(): ITheme {
  const root = document.documentElement;
  const css = getComputedStyle(root);
  const read = (name: string, fallback: string) => css.getPropertyValue(name).trim() || fallback;
  const light = root.getAttribute('data-theme') === 'light';
  return {
    background: read('--canvas', light ? '#f6f6f8' : '#131316'),
    foreground: read('--fg', light ? '#18181b' : '#ececef'),
    cursor: read('--accent', '#6aa3ff'),
    cursorAccent: read('--canvas', '#131316'),
    selectionBackground: light ? 'rgba(37, 99, 235, 0.22)' : 'rgba(106, 163, 255, 0.28)',
    scrollbarSliderBackground: light ? 'rgba(24, 24, 27, 0.16)' : 'rgba(236, 236, 239, 0.14)',
    scrollbarSliderHoverBackground: light ? 'rgba(24, 24, 27, 0.3)' : 'rgba(236, 236, 239, 0.28)',
    scrollbarSliderActiveBackground: light ? 'rgba(37, 99, 235, 0.45)' : 'rgba(106, 163, 255, 0.45)',
    ...(light ? ANSI_LIGHT : ANSI_DARK),
  };
}

function applyThemeToAll() {
  const theme = terminalTheme();
  for (const runtime of runtimes.values()) runtime.term.options.theme = theme;
}

function currentTerminalTypography() {
  const typography = useAgentStore?.getState?.()?.typography ?? DEFAULT_TYPOGRAPHY;
  return {
    fontFamily: buildMonoFontStack(typography.monoFont),
    fontSize: typography.monoFontSize || DEFAULT_TYPOGRAPHY.monoFontSize,
  };
}

function applyTypographyToAll() {
  const { fontFamily, fontSize } = currentTerminalTypography();
  for (const runtime of runtimes.values()) {
    runtime.term.options.fontFamily = fontFamily;
    runtime.term.options.fontSize = fontSize;
    try {
      if (runtime.host.offsetWidth > 0 && runtime.host.offsetHeight > 0) {
        runtime.fit.fit();
        runtime.term.refresh(0, runtime.term.rows - 1);
      }
    } catch {
      /* terminal not mounted or measurable yet */
    }
  }
}

let themeObserver: MutationObserver | null = null;
if (typeof document !== 'undefined' && typeof MutationObserver !== 'undefined') {
  const g = globalThis as typeof globalThis & { __ahqTermThemeObserver?: MutationObserver; __ahqTermTypoHandler?: () => void };
  g.__ahqTermThemeObserver?.disconnect();
  themeObserver = new MutationObserver(applyThemeToAll);
  themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  g.__ahqTermThemeObserver = themeObserver;
  if (typeof window !== 'undefined') {
    if (g.__ahqTermTypoHandler) window.removeEventListener(TYPOGRAPHY_CHANGED_EVENT, g.__ahqTermTypoHandler);
    g.__ahqTermTypoHandler = applyTypographyToAll;
    window.addEventListener(TYPOGRAPHY_CHANGED_EVENT, applyTypographyToAll);
  }
}

function createRuntime(info: TerminalInfo): TerminalRuntime {
  const { fontFamily, fontSize } = currentTerminalTypography();
  const term = new Terminal({
    fontFamily,
    fontSize,
    lineHeight: 1.25,
    cursorBlink: true,
    cursorStyle: 'bar',
    scrollback: 5000,
    allowProposedApi: true,
    macOptionIsMeta: true,
    overviewRuler: { width: 8 },
    theme: terminalTheme(),
  });
  const fit = new FitAddon();
  term.loadAddon(fit);
  term.loadAddon(new WebLinksAddon((_event, uri) => window.open(uri, '_blank', 'noopener,noreferrer')));
  const host = document.createElement('div');
  host.className = 'agent-hq-terminal h-full w-full';

  let disposed = false;
  let pending = '';
  let sending = false;
  const flush = async () => {
    if (sending || disposed) return;
    sending = true;
    while (pending && !disposed) {
      const data = pending;
      pending = '';
      try {
        await api.terminalInput(info.id, data);
      } catch {
        pending = '';
        break;
      }
    }
    sending = false;
  };
  let replaying = false;
  term.onData((data) => {
    if (replaying || disposed) return;
    pending += data;
    void flush();
  });

  let resizeTimer: ReturnType<typeof setTimeout> | undefined;
  term.onResize(({ cols, rows }) => {
    if (disposed) return;
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      if (!disposed) void api.terminalResize(info.id, cols, rows).catch(() => undefined);
    }, 60);
  });

  term.attachCustomKeyEventHandler((event) => {
    if (event.type !== 'keydown') return true;
    replaying = false;
    const mod = event.ctrlKey || event.metaKey;
    if (mod && event.shiftKey && event.code === 'KeyC') {
      const selection = term.getSelection();
      if (selection) void navigator.clipboard?.writeText(selection).catch(() => undefined);
      return false;
    }
    if (mod && event.shiftKey && event.code === 'KeyV') {
      return false;
    }
    return true;
  });

  const runtime: TerminalRuntime = { info, term, fit, host, source: null, connected: false, dispose: () => undefined };

  let opened = false;
  const connect = () => {
    const source = new EventSource(api.terminalStreamUrl(info.id));
    runtime.source = source;
    source.addEventListener('open', () => {
      if (disposed) return;
      if (opened) term.reset();
      opened = true;
      runtime.connected = true;
      useTerminalStore.getState().touch();
    });
    source.addEventListener('replay', (event) => {
      if (disposed) return;
      replaying = true;
      term.write(JSON.parse((event as MessageEvent).data) as string, () => {
        replaying = false;
      });
    });
    source.addEventListener('data', (event) => {
      if (disposed) return;
      term.write(JSON.parse((event as MessageEvent).data) as string);
    });
    source.addEventListener('exit', (event) => {
      if (disposed) return;
      const raw = String((event as MessageEvent).data ?? '').replace(/"/g, '').trim();
      const parsed = raw === '' || raw === 'null' ? null : Number(raw);
      useTerminalStore.getState().markExited(info.id, parsed !== null && Number.isFinite(parsed) ? parsed : null);
      runtime.connected = false;
      source.close();
      if (runtime.source === source) runtime.source = null;
    });
    source.addEventListener('closed', () => {
      source.close();
      if (runtime.source === source) runtime.source = null;
      if (!disposed) {
        runtimes.delete(info.id);
        runtime.dispose();
        useTerminalStore.getState().removeSessionLocal(info.id);
      }
    });
    source.addEventListener('error', () => {
      runtime.connected = false;
      if (disposed) return;
      if (source.readyState === EventSource.CLOSED) {
        const cur = useTerminalStore.getState().sessions.find((s) => s.id === info.id);
        if (!cur?.exited) useTerminalStore.getState().markExited(info.id, null);
      }
      useTerminalStore.getState().touch();
    });
  };
  connect();

  runtime.dispose = () => {
    if (disposed) return;
    disposed = true;
    pending = '';
    clearTimeout(resizeTimer);
    runtime.source?.close();
    runtime.source = null;
    term.dispose();
    host.remove();
  };
  return runtime;
}

interface TerminalState {
  sessions: TerminalInfo[];
  activeId: string | null;
  error: string | null;
  creating: boolean;
  version: number;
  pendingFocusAt: number | null;
  touch: () => void;
  requestFocus: () => void;
  consumeFocus: () => boolean;
  sync: () => Promise<void>;
  create: () => Promise<string | null>;
  close: (id: string) => Promise<void>;
  restart: (id: string) => Promise<void>;
  select: (id: string) => void;
  markExited: (id: string, code: number | null) => void;
  removeSessionLocal: (id: string) => void;
}

function currentSize(): { cols: number; rows: number } {
  const active = [...runtimes.values()].find((runtime) => runtime.host.isConnected && runtime.host.offsetWidth > 0);
  return { cols: active?.term.cols ?? 100, rows: active?.term.rows ?? 14 };
}

let terminalMutationEpoch = 0;
const closingTerminalIds = new Set<string>();

export const ACTIVE_TERMINAL_STORAGE_KEY = 'agent-hq.active-terminal';

function getSessionStorage(): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null {
  try {
    if (typeof globalThis !== 'undefined' && 'sessionStorage' in globalThis && globalThis.sessionStorage) {
      return globalThis.sessionStorage;
    }
  } catch {
    /* storage unavailable or blocked */
  }
  return null;
}

function readStoredActiveTerminalId(): string | null {
  try {
    const value = getSessionStorage()?.getItem(ACTIVE_TERMINAL_STORAGE_KEY);
    return value && value.trim() ? value : null;
  } catch {
    return null;
  }
}

function writeStoredActiveTerminalId(id: string | null): void {
  try {
    const storage = getSessionStorage();
    if (!storage) return;
    if (id) storage.setItem(ACTIVE_TERMINAL_STORAGE_KEY, id);
    else storage.removeItem(ACTIVE_TERMINAL_STORAGE_KEY);
  } catch {
    /* ignore storage quota/security errors */
  }
}

export const useTerminalStore = create<TerminalState>((set, get) => ({
  sessions: [],
  activeId: readStoredActiveTerminalId(),
  error: null,
  creating: false,
  version: 0,
  pendingFocusAt: null,
  touch: () => set((s) => ({ version: s.version + 1 })),
  requestFocus: () => set({ pendingFocusAt: Date.now() }),
  consumeFocus: () => {
    const at = get().pendingFocusAt;
    if (!at) return false;
    set({ pendingFocusAt: null });
    return Date.now() - at < 15_000;
  },
  sync: async () => {
    const startEpoch = terminalMutationEpoch;
    try {
      const { sessions } = await api.terminalSessions();
      if (startEpoch !== terminalMutationEpoch) return;
      const filtered = sessions.filter((info) => !closingTerminalIds.has(info.id));
      for (const info of filtered) if (!runtimes.has(info.id)) runtimes.set(info.id, createRuntime(info));
      for (const id of [...runtimes.keys()]) {
        if (!filtered.some((info) => info.id === id)) {
          runtimes.get(id)?.dispose();
          runtimes.delete(id);
        }
      }
      set((s) => {
        const preferred = s.activeId ?? readStoredActiveTerminalId();
        const activeId = preferred && filtered.some((i) => i.id === preferred) ? preferred : (filtered[0]?.id ?? null);
        writeStoredActiveTerminalId(activeId);
        return {
          sessions: filtered,
          error: null,
          activeId,
        };
      });
    } catch (err) {
      set({ error: (err as Error).message });
    }
  },
  create: async () => {
    if (get().creating) return null;
    set({ creating: true, error: null });
    terminalMutationEpoch += 1;
    try {
      const size = currentSize();
      const { session } = await api.createTerminal(size.cols, size.rows);
      terminalMutationEpoch += 1;
      runtimes.set(session.id, createRuntime(session));
      writeStoredActiveTerminalId(session.id);
      set((s) => ({ sessions: [...s.sessions, session], activeId: session.id, creating: false }));
      return session.id;
    } catch (err) {
      set({ error: (err as Error).message, creating: false });
      return null;
    }
  },
  close: async (id) => {
    closingTerminalIds.add(id);
    terminalMutationEpoch += 1;
    runtimes.get(id)?.dispose();
    runtimes.delete(id);
    set((s) => {
      const sessions = s.sessions.filter((info) => info.id !== id);
      const index = s.sessions.findIndex((info) => info.id === id);
      const activeId = s.activeId === id ? (sessions[Math.min(index, sessions.length - 1)]?.id ?? null) : s.activeId;
      writeStoredActiveTerminalId(activeId);
      return { sessions, activeId };
    });
    try {
      await api.closeTerminal(id);
    } catch {
      /* already gone */
    } finally {
      closingTerminalIds.delete(id);
    }
  },
  restart: async (id) => {
    await get().close(id);
    await get().create();
  },
  select: (id) => {
    writeStoredActiveTerminalId(id);
    set({ activeId: id });
  },
  markExited: (id, code) =>
    set((s) => ({ sessions: s.sessions.map((info) => (info.id === id ? { ...info, exited: true, exitCode: code } : info)) })),
  removeSessionLocal: (id) =>
    set((s) => {
      const sessions = s.sessions.filter((info) => info.id !== id);
      const index = s.sessions.findIndex((info) => info.id === id);
      const activeId = s.activeId === id ? (sessions[Math.min(index, sessions.length - 1)]?.id ?? null) : s.activeId;
      writeStoredActiveTerminalId(activeId);
      return { sessions, activeId };
    }),
}));
