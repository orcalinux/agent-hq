import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, Play, RefreshCw, Square } from 'lucide-react';
import {
  api,
  type ServerRunDetail,
  type ServerRunEvent,
  type ServerRunMode,
  type ServerRunProposedFile,
  type ServerRunStatus,
  type ServerRunSummary,
} from '@/api/client';
import { formatClock } from '@/store/useAgentStore';
import { useWorkspaceStore } from '@/store/useWorkspaceStore';
import { Badge, Button, EmptyState, IconButton, Input, Select, Spinner, StatusDot } from '@/components/ui/primitives';
import { cn } from '@/utils/cn';

const ACTIVE_RUN_STORAGE_KEY = 'agent-hq.active-server-run';

const TERMINAL_STATUSES = new Set<ServerRunStatus>(['completed', 'failed', 'cancelled', 'interrupted']);
const TERMINAL_EVENT_TYPES = new Set(['completed', 'failed', 'cancelled', 'interrupted', 'done', 'end', 'close']);
const NAMED_LIFECYCLE_EVENTS = [
  'started',
  'planned',
  'task_started',
  'task_completed',
  'task_failed',
  'staged',
  'verified',
  'applied',
  'completed',
  'failed',
  'cancelled',
  'interrupted',
  'progress',
] as const;

function readStoredRunId(): string | null {
  try {
    if (typeof globalThis !== 'undefined' && 'sessionStorage' in globalThis && globalThis.sessionStorage) {
      const v = globalThis.sessionStorage.getItem(ACTIVE_RUN_STORAGE_KEY);
      return v && v.trim() ? v : null;
    }
  } catch {
    /* ignore */
  }
  return null;
}

function writeStoredRunId(id: string | null): void {
  try {
    if (typeof globalThis !== 'undefined' && 'sessionStorage' in globalThis && globalThis.sessionStorage) {
      if (id) globalThis.sessionStorage.setItem(ACTIVE_RUN_STORAGE_KEY, id);
      else globalThis.sessionStorage.removeItem(ACTIVE_RUN_STORAGE_KEY);
    }
  } catch {
    /* ignore */
  }
}

function isActiveStatus(status: ServerRunStatus | undefined): boolean {
  return status === 'queued' || status === 'running';
}

function statusTone(status: ServerRunStatus): 'accent' | 'success' | 'warning' | 'danger' | 'neutral' {
  switch (status) {
    case 'running':
    case 'queued':
      return 'accent';
    case 'completed':
      return 'success';
    case 'interrupted':
      return 'warning';
    case 'failed':
      return 'danger';
    case 'cancelled':
    default:
      return 'neutral';
  }
}

function eventTone(type: string): 'accent' | 'success' | 'warning' | 'danger' | 'neutral' {
  if (type === 'completed' || type === 'task_completed' || type === 'applied' || type === 'verified') return 'success';
  if (type === 'failed' || type === 'task_failed') return 'danger';
  if (type === 'interrupted' || type === 'cancelled') return 'warning';
  if (type === 'started' || type === 'planned' || type === 'task_started' || type === 'staged') return 'accent';
  return 'neutral';
}

function eventKey(ev: ServerRunEvent): string {
  if (typeof ev.seq === 'number') return `seq:${ev.seq}`;
  return `${ev.ts}:${ev.type}:${ev.message ?? JSON.stringify(ev.data ?? {})}`;
}

export function mergeRunEvents(existing: ServerRunEvent[], incoming: ServerRunEvent[]): ServerRunEvent[] {
  if (incoming.length === 0) return existing;
  const byKey = new Map<string, ServerRunEvent>();
  for (const ev of existing) byKey.set(eventKey(ev), ev);
  for (const ev of incoming) byKey.set(eventKey(ev), ev);
  const merged = [...byKey.values()];
  merged.sort((a, b) => {
    if (typeof a.seq === 'number' && typeof b.seq === 'number') return a.seq - b.seq;
    return (a.ts || 0) - (b.ts || 0);
  });
  return merged;
}

function describeRunEvent(ev: ServerRunEvent): string {
  if (ev.message && ev.message.trim()) return ev.message.trim();
  const d = ev.data;
  if (!d || typeof d !== 'object') return ev.type;
  if (typeof d.message === 'string' && d.message.trim()) return d.message.trim();
  if (typeof d.note === 'string' && d.note.trim()) return d.note.trim();
  if (typeof d.error === 'string' && d.error.trim()) {
    const prefix = typeof d.taskId === 'string' ? `${d.taskId}: ` : '';
    return `${prefix}${d.error.trim()}`;
  }
  if (typeof d.summary === 'string' && d.summary.trim()) {
    const count = typeof d.taskCount === 'number' ? ` (${d.taskCount} tasks)` : Array.isArray(d.tasks) ? ` (${d.tasks.length} tasks)` : '';
    return `${d.summary.trim()}${count}`;
  }
  if (typeof d.taskId === 'string' || typeof d.title === 'string') {
    const id = typeof d.taskId === 'string' ? d.taskId : typeof d.id === 'string' ? d.id : '';
    const title = typeof d.title === 'string' ? d.title : '';
    const files = Array.isArray(d.filesProposed) && d.filesProposed.length ? ` -> ${d.filesProposed.join(', ')}` : '';
    return `${[id, title].filter(Boolean).join(': ')}${files}`;
  }
  if (typeof d.command === 'string') {
    const code = d.exitCode !== undefined && d.exitCode !== null ? ` (exit ${String(d.exitCode)})` : '';
    return `${d.command}${code}`;
  }
  if (Array.isArray(d.appliedFiles) && d.appliedFiles.length) return `Applied ${d.appliedFiles.join(', ')}`;
  if (Array.isArray(d.files) && d.files.length) return `Files: ${d.files.join(', ')}`;
  if (typeof d.worktreePath === 'string') return d.worktreePath;
  if (typeof d.path === 'string') return d.path;
  if (typeof d.prompt === 'string') {
    const mode = typeof d.mode === 'string' ? `[${d.mode}] ` : '';
    return `${mode}${d.prompt}`;
  }
  const entries = Object.entries(d)
    .filter(([, v]) => v !== undefined && v !== null && typeof v !== 'object')
    .slice(0, 4)
    .map(([k, v]) => `${k}=${String(v)}`);
  return entries.length ? entries.join(' · ') : ev.type;
}

function normalizeEvent(raw: unknown, fallbackType = 'event'): ServerRunEvent | null {
  if (typeof raw === 'string') {
    return { type: fallbackType, ts: Date.now(), message: raw };
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const type = typeof obj.type === 'string' && obj.type ? obj.type : fallbackType;
  const ts = typeof obj.ts === 'number' && Number.isFinite(obj.ts) ? obj.ts : Date.now();
  const seq = typeof obj.seq === 'number' && Number.isFinite(obj.seq) ? obj.seq : undefined;
  const message = typeof obj.message === 'string' ? obj.message : undefined;
  const data =
    obj.data && typeof obj.data === 'object' && !Array.isArray(obj.data)
      ? (obj.data as Record<string, unknown>)
      : Object.fromEntries(Object.entries(obj).filter(([k]) => !['seq', 'type', 'ts', 'message'].includes(k)));
  return { ...(seq !== undefined ? { seq } : {}), type, ts, data, ...(message ? { message } : {}) };
}

function isRunObject(value: unknown): value is ServerRunDetail {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const r = value as Record<string, unknown>;
  return typeof r.id === 'string' && typeof r.status === 'string' && typeof r.prompt === 'string';
}

export function ServerRunsTab() {
  const [runs, setRuns] = useState<ServerRunSummary[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(() => readStoredRunId());
  const [detailsById, setDetailsById] = useState<Record<string, ServerRunDetail>>({});
  const [eventsById, setEventsById] = useState<Record<string, ServerRunEvent[]>>({});
  const [loading, setLoading] = useState(true);
  const [starting, setStarting] = useState(false);
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  const [applyingId, setApplyingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [streamConnected, setStreamConnected] = useState(false);

  const [prompt, setPrompt] = useState('');
  const [mode, setMode] = useState<ServerRunMode>('build');
  const [verifyCmd, setVerifyCmd] = useState('');

  const eventsEndRef = useRef<HTMLDivElement>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const upsertRunDetail = useCallback((run: ServerRunDetail) => {
    setDetailsById((prev) => {
      const cur = prev[run.id];
      if (cur && TERMINAL_STATUSES.has(cur.status) && isActiveStatus(run.status)) {
        return prev;
      }
      return { ...prev, [run.id]: { ...cur, ...run } };
    });
    if (Array.isArray(run.events) && run.events.length > 0) {
      setEventsById((prev) => ({
        ...prev,
        [run.id]: mergeRunEvents(prev[run.id] ?? [], run.events ?? []),
      }));
    }
    setRuns((prev) => {
      const idx = prev.findIndex((r) => r.id === run.id);
      if (idx < 0) return [run, ...prev];
      const cur = prev[idx];
      if (TERMINAL_STATUSES.has(cur.status) && isActiveStatus(run.status)) return prev;
      const next = [...prev];
      next[idx] = { ...cur, ...run };
      return next;
    });
  }, []);

  const loadDetail = useCallback(
    async (id: string) => {
      try {
        const res = await api.getServerRun(id);
        if (!mountedRef.current) return;
        if (res.run) upsertRunDetail(res.run);
      } catch {
        /* detail fetch is best-effort while streaming or if run was pruned */
      }
    },
    [upsertRunDetail],
  );

  const refreshRuns = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    try {
      const res = await api.listServerRuns();
      if (!mountedRef.current) return;
      const list = Array.isArray(res.runs) ? res.runs : [];
      setRuns(list);
      setError(null);
      setSelectedId((prev) => {
        const candidate = prev ?? readStoredRunId();
        if (candidate && list.some((r) => r.id === candidate)) {
          writeStoredRunId(candidate);
          return candidate;
        }
        const next = list.find((r) => isActiveStatus(r.status))?.id ?? list[0]?.id ?? null;
        writeStoredRunId(next);
        return next;
      });
    } catch (err) {
      if (!mountedRef.current) return;
      if (!quiet) setError((err as Error).message);
    } finally {
      if (mountedRef.current && !quiet) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshRuns(false);
  }, [refreshRuns]);

  const selectRun = useCallback((id: string) => {
    writeStoredRunId(id);
    setSelectedId(id);
  }, []);

  const selectedSummary = useMemo(() => runs.find((r) => r.id === selectedId) ?? null, [runs, selectedId]);
  const selectedDetail = selectedId ? detailsById[selectedId] ?? null : null;
  const activeRun = selectedDetail ?? selectedSummary;
  const activeStatus = activeRun?.status;
  const shouldStream = Boolean(selectedId && (!activeStatus || isActiveStatus(activeStatus)));

  useEffect(() => {
    if (!selectedId) return;
    void loadDetail(selectedId);
  }, [selectedId, loadDetail]);

  useEffect(() => {
    if (!selectedId || !shouldStream || typeof EventSource === 'undefined') {
      setStreamConnected(false);
      return undefined;
    }

    let closed = false;
    const source = new EventSource(api.serverRunStreamUrl(selectedId));

    const markStatus = (nextStatus: ServerRunStatus) => {
      setRuns((prev) => prev.map((r) => (r.id === selectedId ? { ...r, status: nextStatus } : r)));
      setDetailsById((prev) => {
        const cur = prev[selectedId];
        return cur ? { ...prev, [selectedId]: { ...cur, status: nextStatus } } : prev;
      });
    };

    const finishStream = () => {
      if (closed) return;
      closed = true;
      setStreamConnected(false);
      source.close();
      void loadDetail(selectedId);
      void refreshRuns(true);
    };

    const ingestEventList = (items: ServerRunEvent[]) => {
      if (items.length === 0) return;
      setEventsById((prev) => ({
        ...prev,
        [selectedId]: mergeRunEvents(prev[selectedId] ?? [], items),
      }));
      for (const item of items) {
        if (item.type === 'started' || item.type === 'planned' || item.type === 'task_started') {
          markStatus('running');
        } else if (item.type === 'completed') {
          markStatus('completed');
        } else if (item.type === 'failed') {
          markStatus('failed');
        } else if (item.type === 'cancelled') {
          markStatus('cancelled');
        } else if (item.type === 'interrupted') {
          markStatus('interrupted');
        }
        if (TERMINAL_EVENT_TYPES.has(item.type)) {
          finishStream();
        }
      }
    };

    const handleFrame = (eventName: string, rawData: string) => {
      if (closed || !mountedRef.current) return;
      let parsed: unknown = rawData;
      if (rawData) {
        try {
          parsed = JSON.parse(rawData);
        } catch {
          parsed = rawData;
        }
      }

      if (eventName === 'snapshot' || eventName === 'run') {
        if (isRunObject(parsed)) {
          upsertRunDetail(parsed);
          if (TERMINAL_STATUSES.has(parsed.status)) finishStream();
          return;
        }
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          const wrapper = parsed as { run?: unknown; events?: unknown };
          if (isRunObject(wrapper.run)) {
            upsertRunDetail(wrapper.run);
            if (TERMINAL_STATUSES.has(wrapper.run.status)) finishStream();
          }
          if (Array.isArray(wrapper.events)) {
            ingestEventList(wrapper.events.map((e) => normalizeEvent(e)).filter((e): e is ServerRunEvent => Boolean(e)));
          }
          return;
        }
      }

      if (eventName === 'done' || eventName === 'end' || eventName === 'close') {
        if (isRunObject(parsed)) {
          upsertRunDetail(parsed);
        } else if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          const obj = parsed as { run?: unknown; status?: unknown };
          if (isRunObject(obj.run)) upsertRunDetail(obj.run);
          else if (typeof obj.status === 'string' && TERMINAL_STATUSES.has(obj.status as ServerRunStatus)) {
            markStatus(obj.status as ServerRunStatus);
          }
        }
        finishStream();
        return;
      }

      if (Array.isArray(parsed)) {
        ingestEventList(parsed.map((e) => normalizeEvent(e)).filter((e): e is ServerRunEvent => Boolean(e)));
        return;
      }

      if (parsed && typeof parsed === 'object') {
        const obj = parsed as { run?: unknown; events?: unknown };
        if (isRunObject(obj.run)) upsertRunDetail(obj.run);
        if (Array.isArray(obj.events)) {
          ingestEventList(obj.events.map((e) => normalizeEvent(e)).filter((e): e is ServerRunEvent => Boolean(e)));
          return;
        }
      }

      const fallback = eventName === 'message' || eventName === 'event' || eventName === 'replay' ? 'event' : eventName;
      const ev = normalizeEvent(parsed, fallback);
      if (ev) ingestEventList([ev]);
    };

    source.addEventListener('open', () => {
      if (!closed && mountedRef.current) setStreamConnected(true);
    });

    for (const evtName of ['message', 'snapshot', 'run', 'replay', 'event', 'done', 'end', 'close', ...NAMED_LIFECYCLE_EVENTS]) {
      source.addEventListener(evtName, (e) => {
        handleFrame(evtName, String((e as MessageEvent).data ?? ''));
      });
    }

    source.addEventListener('error', () => {
      if (closed || !mountedRef.current) return;
      setStreamConnected(false);
      if (source.readyState === EventSource.CLOSED) {
        closed = true;
        void loadDetail(selectedId);
      }
    });

    return () => {
      closed = true;
      setStreamConnected(false);
      source.close();
    };
  }, [selectedId, shouldStream, loadDetail, refreshRuns, upsertRunDetail]);

  const events = useMemo(() => (selectedId ? eventsById[selectedId] ?? selectedDetail?.events ?? [] : []), [selectedId, eventsById, selectedDetail]);

  useEffect(() => {
    const el = eventsEndRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [events.length]);

  const handleStart = async () => {
    const trimmed = prompt.trim();
    if (!trimmed || starting) return;
    setStarting(true);
    setError(null);
    try {
      const verify = verifyCmd.trim();
      const res = await api.startServerRun({
        prompt: trimmed,
        mode,
        ...(verify ? { verify, worktree: true } : {}),
      });
      if (!mountedRef.current) return;
      setPrompt('');
      upsertRunDetail(res.run);
      selectRun(res.run.id);
    } catch (err) {
      if (mountedRef.current) setError((err as Error).message);
    } finally {
      if (mountedRef.current) setStarting(false);
    }
  };

  const handleCancel = async (id: string) => {
    if (cancellingId) return;
    setCancellingId(id);
    setError(null);
    try {
      const res = await api.cancelServerRun(id);
      if (!mountedRef.current) return;
      if (res.run) upsertRunDetail(res.run);
    } catch (err) {
      if (mountedRef.current) setError((err as Error).message);
    } finally {
      if (mountedRef.current) setCancellingId(null);
    }
  };

  const handleApply = async (id: string) => {
    if (applyingId) return;
    setApplyingId(id);
    setError(null);
    try {
      const res = await api.applyServerRun(id);
      if (!mountedRef.current) return;
      if (res.run) {
        upsertRunDetail({
          ...res.run,
          appliedFiles: res.appliedFiles ?? res.run.appliedFiles,
        });
      }
      void useWorkspaceStore.getState().refreshTree().catch(() => undefined);
      void useWorkspaceStore.getState().loadGit().catch(() => undefined);
    } catch (err) {
      if (mountedRef.current) setError((err as Error).message);
    } finally {
      if (mountedRef.current) setApplyingId(null);
    }
  };

  const proposedFiles: ServerRunProposedFile[] = useMemo(
    () => selectedDetail?.proposedFiles ?? selectedDetail?.result?.proposedFiles ?? [],
    [selectedDetail],
  );
  const appliedFiles: string[] = useMemo(
    () => selectedDetail?.appliedFiles ?? selectedDetail?.result?.appliedFiles ?? [],
    [selectedDetail],
  );
  const appliedSet = useMemo(() => new Set(appliedFiles), [appliedFiles]);
  const verification = selectedDetail?.verification ?? selectedDetail?.result?.verification;
  const answer = selectedDetail?.answer ?? selectedDetail?.result?.answer;
  const runError = selectedDetail?.error ?? selectedDetail?.result?.error ?? selectedSummary?.error;
  const cleanProposed = useMemo(() => proposedFiles.filter((f) => !f.conflict), [proposedFiles]);
  const unappliedCleanCount = useMemo(
    () => cleanProposed.filter((f) => !appliedSet.has(f.path)).length,
    [cleanProposed, appliedSet],
  );
  const verificationFailed = Boolean(verification && verification.exitCode !== 0);
  const canApply = Boolean(
    activeRun &&
      !isActiveStatus(activeRun.status) &&
      cleanProposed.length > 0 &&
      unappliedCleanCount > 0 &&
      !verificationFailed,
  );

  return (
    <div className="flex h-full min-h-0 min-w-0 flex-col" data-testid="server-runs-tab">
      <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-b border-line px-3 py-1.5">
        <Input
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          aria-label="Background run prompt"
          placeholder="Launch a detached server run…"
          className="min-w-[140px] flex-1"
          onKeyDown={(e) => {
            if (e.key === 'Enter') void handleStart();
          }}
        />
        <div className="w-24 shrink-0">
          <Select aria-label="Background run mode" value={mode} onChange={(e) => setMode(e.target.value as ServerRunMode)}>
            <option value="build">Build</option>
            <option value="plan">Plan</option>
            <option value="ask">Ask</option>
          </Select>
        </div>
        <Input
          value={verifyCmd}
          onChange={(e) => setVerifyCmd(e.target.value)}
          aria-label="Verify command"
          placeholder="Verify (optional)"
          className="w-32 min-w-[96px] shrink"
          onKeyDown={(e) => {
            if (e.key === 'Enter') void handleStart();
          }}
        />
        <Button size="sm" variant="primary" icon={Play} loading={starting} disabled={!prompt.trim()} onClick={() => void handleStart()}>
          Start run
        </Button>
        <IconButton icon={RefreshCw} label="Refresh background runs" size="sm" onClick={() => void refreshRuns(false)} />
      </div>

      {error ? (
        <p role="alert" className="shrink-0 border-b border-line bg-danger-soft px-3 py-1 text-[12px] text-danger">
          {error}
        </p>
      ) : null}

      {runs.length > 0 ? (
        <div
          role="list"
          aria-label="Background runs"
          className="flex shrink-0 items-center gap-1 overflow-x-auto border-b border-line bg-surface-2/40 px-2 py-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          {runs.map((run) => {
            const selected = run.id === selectedId;
            return (
              <button
                key={run.id}
                type="button"
                aria-pressed={selected}
                onClick={() => selectRun(run.id)}
                className={cn(
                  'inline-flex h-6 max-w-52 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md px-2 text-[11.5px] transition-colors',
                  selected ? 'bg-surface-3 text-fg shadow-card' : 'text-fg-muted hover:bg-surface-2 hover:text-fg',
                )}
              >
                <StatusDot tone={statusTone(run.status)} pulse={isActiveStatus(run.status)} />
                <span className="min-w-0 truncate">{run.prompt || run.id}</span>
              </button>
            );
          })}
        </div>
      ) : null}

      <div ref={eventsEndRef} className="min-h-0 flex-1 overflow-y-auto">
        {loading && runs.length === 0 ? (
          <div className="grid h-full place-items-center p-4">
            <Spinner />
          </div>
        ) : !activeRun ? (
          <EmptyState title="No background runs yet">
            Server-owned runs execute headlessly on the local server and keep running across tab switches and page reloads.
          </EmptyState>
        ) : (
          <div className="space-y-2 px-3 py-2 text-[12px]">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <Badge tone={statusTone(activeRun.status)}>{`${activeRun.status}`}</Badge>
              <Badge tone="neutral">{`${activeRun.mode}`}</Badge>
              {streamConnected ? <Badge tone="accent">live stream</Badge> : null}
              {verification ? (
                <Badge tone={verification.exitCode === 0 ? 'success' : 'danger'}>
                  {verification.exitCode === 0 ? 'verified' : `verify exit ${verification.exitCode ?? '—'}`}
                </Badge>
              ) : null}
              <span className="min-w-0 flex-1 truncate font-medium text-fg">{activeRun.prompt}</span>
              <span className="max-w-36 shrink-0 truncate font-mono text-[11px] text-fg-subtle">{activeRun.id}</span>
              {isActiveStatus(activeRun.status) ? (
                <Button
                  size="sm"
                  variant="danger"
                  icon={Square}
                  loading={cancellingId === activeRun.id}
                  onClick={() => void handleCancel(activeRun.id)}
                >
                  Cancel run
                </Button>
              ) : null}
              {canApply ? (
                <Button
                  size="sm"
                  variant="primary"
                  icon={Check}
                  loading={applyingId === activeRun.id}
                  onClick={() => void handleApply(activeRun.id)}
                >
                  Apply changes
                </Button>
              ) : null}
            </div>

            {activeRun.status === 'interrupted' ? (
              <p className="text-[11.5px] text-warning">
                Server restarted while this run was in progress; partial outputs and audit events were preserved.
              </p>
            ) : null}

            {runError ? (
              <p role="alert" className="text-[11.5px] text-danger">
                {runError}
              </p>
            ) : null}

            {appliedFiles.length > 0 ? (
              <p className="text-[11.5px] text-success" data-testid="server-run-applied">
                {`Applied files: ${appliedFiles.join(', ')}`}
              </p>
            ) : null}

            {proposedFiles.length > 0 ? (
              <div className="rounded-md border border-line bg-surface-2/40 px-2.5 py-1.5" data-testid="server-run-files">
                <div className="mb-1 truncate text-[11px] font-semibold uppercase tracking-wide text-fg-subtle">
                  {`Proposed files (${proposedFiles.length})`}
                </div>
                <div className="space-y-1">
                  {proposedFiles.map((file, idx) => {
                    const isApplied = appliedSet.has(file.path);
                    return (
                      <div key={`${file.path}:${file.taskId ?? idx}`} className="flex min-w-0 items-center gap-2">
                        <span className="min-w-0 flex-1 truncate font-mono text-[11.5px] text-fg">{file.path}</span>
                        <Badge tone={file.conflict ? 'danger' : isApplied ? 'success' : 'neutral'}>
                          {file.conflict ? 'conflict' : isApplied ? 'applied' : 'ready'}
                        </Badge>
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : null}

            {answer ? (
              <pre className="max-h-40 overflow-auto whitespace-pre-wrap break-words rounded-md border border-line bg-surface-2/40 p-2 font-mono text-[11.5px] text-fg-muted">
                {answer}
              </pre>
            ) : null}

            <div className="space-y-0.5 font-mono text-[11.5px]" data-testid="server-run-events">
              {events.length === 0 ? (
                <p className="font-sans text-[11.5px] text-fg-subtle">
                  {isActiveStatus(activeRun.status) ? 'Waiting for live server events…' : 'No events recorded for this run.'}
                </p>
              ) : (
                events.map((ev, idx) => (
                  <div key={eventKey(ev) + ':' + idx} className="log-row flex min-w-0 items-baseline gap-2 py-0.5">
                    <span className="shrink-0 text-fg-subtle">{formatClock(ev.ts)}</span>
                    <Badge tone={eventTone(ev.type)} className="shrink-0">
                      {`${ev.type}`}
                    </Badge>
                    <span data-multiline className="min-w-0 flex-1 break-words text-fg-muted">
                      {describeRunEvent(ev)}
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
