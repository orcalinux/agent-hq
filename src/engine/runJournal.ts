import { runJournalApi } from '@/api/client';
import { reconcileInterrupted } from '@/engine/runRecovery';
import { useAgentStore } from '@/store/useAgentStore';
import { useConnectionsStore } from '@/store/useConnectionsStore';
import { useWorkspaceStore } from '@/store/useWorkspaceStore';
import type { MissionState } from '@/types';

function isRestorableLiveMission(mission: MissionState | null | undefined): mission is MissionState {
  if (!mission || mission.source !== 'live' || !Array.isArray(mission.tasks)) return false;
  return mission.status === 'running'
    || (mission.status === 'paused' && Boolean(mission.providerLimit || mission.networkOutage || mission.runLimitPause))
    || (mission.status === 'cancelled' && mission.interrupted === true);
}

/** Only an unfinished live run is worth bringing back; finished or dismissed runs stay gone. */
export function restorableFromJournal(mission: unknown): MissionState | null {
  const candidate = mission as MissionState | null;
  return isRestorableLiveMission(candidate) ? reconcileInterrupted(candidate) : null;
}

/** If browser storage lost the active run (cleared data, new profile), bring it back from the server's journal. */
export async function restoreFromJournal(): Promise<boolean> {
  if (useAgentStore.getState().activeMission) return false;
  try {
    const { journal } = await runJournalApi.load();
    const mission = restorableFromJournal(journal?.mission);
    if (!mission || useAgentStore.getState().activeMission) return false;
    if (mission.providerLimit && mission.providerLimit.resetAt > Date.now()) {
      useConnectionsStore.getState().markExhausted(mission.providerLimit.provider, mission.providerLimit.resetAt);
    }
    useAgentStore.setState({ activeMission: mission });
    return true;
  } catch {
    return false;
  }
}

let stopJournalFn: (() => void) | null = null;
let flushPendingFn: (() => Promise<void>) | null = null;

/** Flushes any buffered run journal write immediately to disk so pause/outage checkpoints are never lost in a debounce window. */
export async function flushRunJournalNow(): Promise<void> {
  if (flushPendingFn) {
    await flushPendingFn();
    return;
  }
  const mission = useAgentStore.getState().activeMission;
  if (isRestorableLiveMission(mission)) {
    try {
      await runJournalApi.save(mission);
    } catch {
      // Ignore offline/test flush errors; localStorage store still preserves state.
    }
  }
}

/** Mirrors the live run into the server's journal (throttled, immediate on pause) and clears it when the run is dismissed. */
export function startRunJournal(): () => void {
  if (stopJournalFn) return stopJournalFn;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pendingMission: MissionState | null = null;
  let pendingRoot = useWorkspaceStore.getState().root;
  let last: MissionState | null = useAgentStore.getState().activeMission;
  const queue: Array<() => Promise<unknown>> = [];
  let activeDrain: Promise<void> | null = null;

  const drain = () => {
    if (activeDrain) return activeDrain;
    activeDrain = (async () => {
      try {
        while (queue.length) {
          const next = queue.shift()!;
          try {
            await next();
          } catch {
            // Ignore best-effort journal write failures.
          }
        }
      } finally {
        activeDrain = null;
        if (queue.length) drain();
      }
    })();
    return activeDrain;
  };

  const enqueue = (op: () => Promise<unknown>) => {
    queue.push(op);
    void drain();
  };

  const flushPending = () => {
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
    if (!pendingMission) return;
    const missionToSave = pendingMission;
    const expectedRoot = pendingRoot;
    pendingMission = null;
    enqueue(() => {
      if (useWorkspaceStore.getState().root !== expectedRoot) return Promise.resolve();
      return runJournalApi.save(missionToSave);
    });
  };

  flushPendingFn = () => {
    flushPending();
    return activeDrain ?? Promise.resolve();
  };

  const unsubAgent = useAgentStore.subscribe((state) => {
    const mission = state.activeMission;
    const prev = last;
    if (mission === prev) return;
    const dismissed = prev !== null && mission === null;
    const finished = isRestorableLiveMission(prev) && !isRestorableLiveMission(mission);
    last = mission;
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
    pendingMission = null;
    if (dismissed || finished) {
      const expectedRoot = useWorkspaceStore.getState().root;
      enqueue(() => {
        if (useWorkspaceStore.getState().root !== expectedRoot) return Promise.resolve();
        return runJournalApi.clear();
      });
      return;
    }
    if (!isRestorableLiveMission(mission)) return;
    pendingMission = mission;
    pendingRoot = useWorkspaceStore.getState().root;
    if (mission.status === 'paused' && prev?.status !== 'paused') {
      flushPending();
      return;
    }
    timer = setTimeout(flushPending, 800);
  });

  const onPageHide = () => flushPending();
  if (typeof window !== 'undefined') {
    window.addEventListener('pagehide', onPageHide);
    window.addEventListener('beforeunload', onPageHide);
  }

  stopJournalFn = () => {
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
    pendingMission = null;
    flushPendingFn = null;
    unsubAgent();
    if (typeof window !== 'undefined') {
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('beforeunload', onPageHide);
    }
    stopJournalFn = null;
  };
  return stopJournalFn;
}
