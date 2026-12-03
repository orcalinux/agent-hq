import { runJournalApi } from '@/api/client';
import { reconcileInterrupted } from '@/engine/runRecovery';
import { useAgentStore } from '@/store/useAgentStore';
import { useConnectionsStore } from '@/store/useConnectionsStore';
import { useWorkspaceStore } from '@/store/useWorkspaceStore';
import type { MissionState } from '@/types';

/** Only an unfinished live run is worth bringing back; finished or dismissed runs stay gone. */
export function restorableFromJournal(mission: unknown): MissionState | null {
  const candidate = mission as MissionState | null;
  if (!candidate || candidate.source !== 'live' || !Array.isArray(candidate.tasks)) return null;
  const unfinished = candidate.status === 'running' || (candidate.status === 'paused' && !!candidate.providerLimit)
    || (candidate.status === 'cancelled' && candidate.interrupted === true);
  return unfinished ? reconcileInterrupted(candidate) : null;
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

/** Mirrors the live run into the server's journal (throttled) and clears it when the run is dismissed. */
export function startRunJournal(): () => void {
  if (stopJournalFn) return stopJournalFn;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pendingMission: MissionState | null = null;
  let pendingRoot = useWorkspaceStore.getState().root;
  let last: MissionState | null = useAgentStore.getState().activeMission;
  let writeChain: Promise<unknown> = Promise.resolve();

  const enqueue = (op: () => Promise<unknown>) => {
    writeChain = writeChain.catch(() => undefined).then(() => op()).catch(() => undefined);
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

  const unsubAgent = useAgentStore.subscribe((state) => {
    const mission = state.activeMission;
    if (mission === last) return;
    const dismissed = last !== null && mission === null;
    last = mission;
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
    pendingMission = null;
    if (dismissed) {
      const expectedRoot = useWorkspaceStore.getState().root;
      enqueue(() => {
        if (useWorkspaceStore.getState().root !== expectedRoot) return Promise.resolve();
        return runJournalApi.clear();
      });
      return;
    }
    if (!mission || mission.source !== 'live') return;
    pendingMission = mission;
    pendingRoot = useWorkspaceStore.getState().root;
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
    unsubAgent();
    if (typeof window !== 'undefined') {
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('beforeunload', onPageHide);
    }
    stopJournalFn = null;
  };
  return stopJournalFn;
}
