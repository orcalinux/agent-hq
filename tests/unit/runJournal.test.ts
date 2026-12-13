import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearJournal, loadJournal, saveJournal } from '../../server/runJournal';
import { runJournalApi } from '@/api/client';
import { restorableFromJournal, startRunJournal } from '@/engine/runJournal';
import { useAgentStore } from '@/store/useAgentStore';
import { useWorkspaceStore } from '@/store/useWorkspaceStore';

describe('server run journal', () => {
  let dir: string;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-hq-journal-'));
    process.env.AGENT_HQ_CONFIG_DIR = dir;
  });
  afterEach(() => {
    delete process.env.AGENT_HQ_CONFIG_DIR;
  });

  it('round-trips a mission per project and keeps projects apart', () => {
    saveJournal('/work/a', { id: 'run-a' });
    saveJournal('/work/b', { id: 'run-b' });
    expect(loadJournal('/work/a')?.mission).toEqual({ id: 'run-a' });
    expect(loadJournal('/work/b')?.mission).toEqual({ id: 'run-b' });
    expect(loadJournal('/work/c')).toBeNull();
  });

  it('overwrites atomically, clears, and survives a corrupt file', () => {
    saveJournal('/work/a', { id: 1 });
    saveJournal('/work/a', { id: 2 });
    expect(loadJournal('/work/a')?.mission).toEqual({ id: 2 });
    const file = path.join(dir, 'runs', fs.readdirSync(path.join(dir, 'runs'))[0]);
    if (process.platform !== 'win32') expect(fs.statSync(file).mode & 0o777).toBe(0o600);
    expect(fs.readdirSync(path.join(dir, 'runs')).some((name) => name.endsWith('.tmp'))).toBe(false);
    fs.writeFileSync(file, '{ broken');
    expect(loadJournal('/work/a')).toBeNull();
    saveJournal('/work/a', { id: 3 });
    clearJournal('/work/a');
    expect(loadJournal('/work/a')).toBeNull();
  });

  it('refuses a journal over the size cap', () => {
    expect(() => saveJournal('/work/a', { blob: 'x'.repeat(5 * 1024 * 1024) })).toThrow(/too large/);
  });
});

describe('restoring from the journal', () => {
  const base = { id: 'r', title: 'Run', source: 'live', tasks: [{ id: 't1', status: 'in_progress', progress: 30 }, { id: 't2', status: 'completed', progress: 100 }] };

  it('brings back an unfinished run with mid-flight work reset', () => {
    const restored = restorableFromJournal({ ...base, status: 'running' });
    expect(restored).toMatchObject({ status: 'cancelled', interrupted: true });
    expect(restored?.tasks.map((task) => task.status)).toEqual(['pending', 'completed']);
  });

  it('does not bring back finished, demo or malformed runs', () => {
    expect(restorableFromJournal({ ...base, status: 'completed' })).toBeNull();
    expect(restorableFromJournal({ ...base, status: 'running', source: 'demo' })).toBeNull();
    expect(restorableFromJournal({ ...base, status: 'running', tasks: 'nope' })).toBeNull();
    expect(restorableFromJournal(null)).toBeNull();
  });

  it('recovers a quota pause without starting it automatically or losing the reset time', () => {
    const paused = {
      ...base, status: 'paused', providerLimit: { provider: 'anthropic', resetAt: Date.now() + 60_000, resetKnown: true },
      tasks: [{ id: 't1', status: 'pending', progress: 0 }, base.tasks[1]],
    };
    expect(restorableFromJournal(paused)).toEqual(paused);
    expect(restorableFromJournal({ ...paused, providerLimit: undefined })).toBeNull();
    const networkPaused = {
      ...base,
      status: 'paused',
      networkOutage: { provider: 'openai', lastError: 'Failed to fetch', since: Date.now(), checks: 1 },
      tasks: [{ id: 't1', status: 'pending', progress: 0 }, base.tasks[1]],
    };
    expect(restorableFromJournal(networkPaused)).toEqual(networkPaused);

    const limitPaused = {
      ...base,
      status: 'paused',
      runLimitPause: { reason: '2,200 of the 2,000 token limit', pausedAt: Date.now() },
      tasks: [{ id: 't1', status: 'pending', progress: 0 }, base.tasks[1]],
    };
    expect(restorableFromJournal(limitPaused)).toEqual(limitPaused);
  });

  it('flushes immediately when a live mission transitions to paused without waiting for debounce', async () => {
    const prevMission = useAgentStore.getState().activeMission;
    const prevRoot = useWorkspaceStore.getState().root;
    const saveSpy = vi.spyOn(runJournalApi, 'save').mockResolvedValue({ ok: true });
    vi.useFakeTimers();
    let stop: (() => void) | null = null;
    try {
      useWorkspaceStore.setState({ root: '/work/journal-pause-flush' });
      useAgentStore.setState({ activeMission: null });
      stop = startRunJournal();

      const liveMission = {
        id: 'run-net',
        title: 'Network pause test',
        source: 'live',
        status: 'running',
        tasks: [{ id: 't1', status: 'in_progress', progress: 10 }],
      } as never;
      useAgentStore.setState({ activeMission: liveMission });
      expect(saveSpy).not.toHaveBeenCalled();

      useAgentStore.setState({
        activeMission: {
          ...liveMission,
          status: 'paused',
          networkOutage: { provider: 'anthropic', lastError: 'ENOTFOUND', since: Date.now(), checks: 0 },
          tasks: [{ id: 't1', status: 'pending', progress: 0 }],
        } as never,
      });

      await vi.advanceTimersByTimeAsync(0);
      expect(saveSpy).toHaveBeenCalledTimes(1);
    } finally {
      stop?.();
      vi.useRealTimers();
      vi.restoreAllMocks();
      useAgentStore.setState({ activeMission: prevMission });
      useWorkspaceStore.setState({ root: prevRoot });
    }
  });
});

describe('startRunJournal lifecycle', () => {
  it('saves running missions after debounce, clears immediately on completion, and ignores post-completion edits', async () => {
    const prevMission = useAgentStore.getState().activeMission;
    const prevRoot = useWorkspaceStore.getState().root;
    const saveSpy = vi.spyOn(runJournalApi, 'save').mockResolvedValue({ ok: true });
    const clearSpy = vi.spyOn(runJournalApi, 'clear').mockResolvedValue({ ok: true });
    vi.useFakeTimers();
    let stop: (() => void) | null = null;
    try {
      useWorkspaceStore.setState({ root: '/work/journal-lifecycle' });
      useAgentStore.setState({ activeMission: null });
      stop = startRunJournal();

      const liveMission = {
        id: 'run-live',
        title: 'Live run',
        source: 'live',
        status: 'running',
        tasks: [{ id: 't1', status: 'in_progress', progress: 25 }],
      } as never;
      useAgentStore.setState({ activeMission: liveMission });

      await vi.advanceTimersByTimeAsync(799);
      expect(saveSpy).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(1);
      expect(saveSpy).toHaveBeenCalledTimes(1);
      expect(saveSpy).toHaveBeenCalledWith(liveMission);

      // Schedule another debounced write, then complete before it flushes
      useAgentStore.setState({
        activeMission: {
          ...liveMission,
          tasks: [{ id: 't1', status: 'in_progress', progress: 75 }],
        } as never,
      });
      useAgentStore.setState({
        activeMission: {
          ...liveMission,
          status: 'completed',
          tasks: [{ id: 't1', status: 'completed', progress: 100 }],
        } as never,
      });

      await vi.advanceTimersByTimeAsync(0);
      expect(clearSpy).toHaveBeenCalledTimes(1);

      await vi.advanceTimersByTimeAsync(800);
      expect(saveSpy).toHaveBeenCalledTimes(1);

      // Post-completion updates (e.g. proposal status changes) neither save nor re-clear
      useAgentStore.setState({
        activeMission: {
          ...liveMission,
          status: 'completed',
          proposedChanges: [{ id: 'p1', path: 'a.ts', status: 'applied' }],
          tasks: [{ id: 't1', status: 'completed', progress: 100 }],
        } as never,
      });
      await vi.advanceTimersByTimeAsync(800);
      expect(saveSpy).toHaveBeenCalledTimes(1);
      expect(clearSpy).toHaveBeenCalledTimes(1);
    } finally {
      stop?.();
      vi.useRealTimers();
      vi.restoreAllMocks();
      useAgentStore.setState({ activeMission: prevMission });
      useWorkspaceStore.setState({ root: prevRoot });
    }
  });
});
