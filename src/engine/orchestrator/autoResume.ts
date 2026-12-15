import { api } from '@/api/client';
import { useConnectionsStore } from '@/store/useConnectionsStore';
import { useWorkspaceStore } from '@/store/useWorkspaceStore';
import { providerOfRef } from '@/types';
import { networkProbeDelayMs } from '../retry';
import {
  agentsState,
  currentMission,
  getLifecycleBridge,
  isAbort,
} from './state';

const MAX_TIMEOUT_MS = 2_147_483_647;
let quotaResumeTimer: ReturnType<typeof setTimeout> | null = null;
let quotaResumeUnsubRoot: (() => void) | null = null;

export function cancelQuotaAutoResume() {
  if (quotaResumeTimer) {
    clearTimeout(quotaResumeTimer);
    quotaResumeTimer = null;
  }
  if (quotaResumeUnsubRoot) {
    quotaResumeUnsubRoot();
    quotaResumeUnsubRoot = null;
  }
  agentsState().setQuotaAutoResumeAt?.(null);
}

export function scheduleQuotaAutoResume(resetAt: number) {
  cancelQuotaAutoResume();
  const delay = Math.max(1_000, resetAt - Date.now());
  const resumeAt = Date.now() + delay;
  const mission = currentMission();
  const expectedMissionId = mission?.id;
  const expectedRoot = useWorkspaceStore.getState().root;
  agentsState().setQuotaAutoResumeAt?.(resumeAt);
  agentsState().logActivity({
    kind: 'run',
    level: 'info',
    runId: mission?.id,
    text: `Scheduled automatic resume for ${new Date(resumeAt).toLocaleTimeString()} when provider quota resets.`,
  });
  quotaResumeUnsubRoot = useWorkspaceStore.subscribe((s) => {
    if (s.root !== expectedRoot) cancelQuotaAutoResume();
  });
  const arm = () => {
    const remaining = resumeAt - Date.now();
    if (remaining > 0) {
      quotaResumeTimer = setTimeout(arm, Math.min(remaining, MAX_TIMEOUT_MS));
      return;
    }
    cancelQuotaAutoResume();
    const current = currentMission();
    if (!current || agentsState().isLiveRunning || current.status !== 'paused') return;
    if (expectedMissionId && current.id !== expectedMissionId) return;
    if (useWorkspaceStore.getState().root !== expectedRoot) return;
    if (current.providerLimit) useConnectionsStore.getState().clearExhausted(current.providerLimit.provider);
    agentsState().logActivity({ kind: 'run', level: 'info', runId: current.id, text: 'Provider quota reset window reached — auto-resuming run.' });
    void getLifecycleBridge().resumeRun();
  };
  quotaResumeTimer = setTimeout(arm, Math.min(delay, MAX_TIMEOUT_MS));
}

export function enableQuotaAutoResumeForCurrentMission(): boolean {
  const m = currentMission();
  if (!m?.providerLimit || m.status !== 'paused') return false;
  scheduleQuotaAutoResume(m.providerLimit.resetAt);
  return true;
}

const KNOWN_PROVIDER_IDS = new Set(['anthropic', 'openai', 'google', 'deepseek', 'openrouter', 'ollama', 'magpie']);

function resolveProbeProviderId(provider: string | undefined): string | undefined {
  if (!provider) return undefined;
  const fromRef = providerOfRef(provider);
  if (fromRef) return fromRef;
  return KNOWN_PROVIDER_IDS.has(provider) ? provider : undefined;
}

let networkWatchTimer: ReturnType<typeof setTimeout> | null = null;
let networkWatchUnsubRoot: (() => void) | null = null;
let networkWatchOnlineHandler: (() => void) | null = null;
let networkWatchAbort: AbortController | null = null;
let networkWatchInFlight = false;
let networkWatchToken = 0;
let activeNetworkProbeTrigger: ((force?: boolean) => Promise<boolean>) | null = null;

export function cancelNetworkAutoResume() {
  networkWatchToken += 1;
  networkWatchInFlight = false;
  activeNetworkProbeTrigger = null;
  if (networkWatchTimer) {
    clearTimeout(networkWatchTimer);
    networkWatchTimer = null;
  }
  if (networkWatchAbort) {
    networkWatchAbort.abort();
    networkWatchAbort = null;
  }
  if (networkWatchOnlineHandler && typeof window !== 'undefined') {
    window.removeEventListener('online', networkWatchOnlineHandler);
    networkWatchOnlineHandler = null;
  }
  if (networkWatchUnsubRoot) {
    networkWatchUnsubRoot();
    networkWatchUnsubRoot = null;
  }
  agentsState().setNetworkWatch?.(null);
  const current = currentMission();
  if (current?.networkOutage?.nextCheckAt !== undefined) {
    agentsState().updateMission({ networkOutage: { ...current.networkOutage, nextCheckAt: undefined } });
  }
}

export function cancelPendingChatRetry(opts?: { silent?: boolean }) {
  const store = agentsState();
  const pending = store.pendingChatRetry;
  if (store.networkWatch?.target === 'chat') {
    cancelNetworkAutoResume();
  }
  if (!pending) return;
  store.setPendingChatRetry?.(null);
  store.updateChatMessage(pending.replyId, (m) => ({
    streaming: false,
    pendingRetry: false,
    ...(opts?.silent ? {} : { error: 'Cancelled while waiting for connection.' }),
    text: m.text,
  }));
}

function handleNetworkRestored(target: 'run' | 'chat') {
  if (target === 'run') {
    const current = currentMission();
    if (!current || agentsState().isLiveRunning || current.status !== 'paused') return;
    agentsState().updateMission({ networkOutage: undefined });
    agentsState().logActivity({
      kind: 'run',
      level: 'success',
      runId: current.id,
      text: 'Internet connection restored — automatically resuming run from saved checkpoint.',
    });
    agentsState().appendChatMessage({
      sender: 'system',
      text: 'Internet connection restored — automatically resuming the paused run from the saved checkpoint.',
    });
    void getLifecycleBridge().resumeRun();
    return;
  }
  const pending = agentsState().pendingChatRetry;
  if (!pending) return;
  agentsState().setPendingChatRetry?.(null);
  agentsState().logActivity({
    kind: 'info',
    level: 'success',
    text: 'Internet connection restored — automatically retrying Sovereign request.',
  });
  void getLifecycleBridge().sendToOrchestrator(pending.text, pending.attachments, {
    images: pending.images,
    suppressUserEcho: true,
    reuseReplyId: pending.replyId,
  });
}

function isNetworkWatchTargetValid(target: 'run' | 'chat', myToken: number, expectedRoot: string, expectedMissionId?: string): boolean {
  if (networkWatchToken !== myToken) return false;
  if (useWorkspaceStore.getState().root !== expectedRoot) return false;
  if (target === 'run') {
    const current = currentMission();
    if (!current || agentsState().isLiveRunning || current.status !== 'paused' || !current.networkOutage) return false;
    if (expectedMissionId && current.id !== expectedMissionId) return false;
    return true;
  }
  return Boolean(agentsState().pendingChatRetry);
}

export function scheduleNetworkAutoResume(
  target: 'run' | 'chat',
  provider: string,
  opts?: { immediate?: boolean },
) {
  cancelNetworkAutoResume();
  const myToken = networkWatchToken;
  const mission = currentMission();
  const expectedMissionId = target === 'run' ? mission?.id : undefined;
  const expectedRoot = useWorkspaceStore.getState().root;
  const probeProviderId = resolveProbeProviderId(provider);
  const initialDelay = opts?.immediate ? 0 : networkProbeDelayMs(1);
  const initialNextCheckAt = Date.now() + initialDelay;
  const existingChecks = target === 'run' ? mission?.networkOutage?.checks ?? 0 : 0;

  agentsState().setNetworkWatch?.({
    active: true,
    provider,
    target,
    checks: existingChecks,
    nextCheckAt: initialNextCheckAt,
    lastError: target === 'run' ? mission?.networkOutage?.lastError : agentsState().pendingChatRetry?.lastError,
  });
  if (target === 'run' && mission?.networkOutage) {
    agentsState().updateMission({ networkOutage: { ...mission.networkOutage, nextCheckAt: initialNextCheckAt } });
  }
  agentsState().logActivity({
    kind: 'run',
    level: 'info',
    runId: expectedMissionId,
    text: `Watching connectivity (${probeProviderId ?? 'internet'}) — will automatically ${target === 'run' ? 'resume run' : 'retry message'} when online.`,
  });

  networkWatchUnsubRoot = useWorkspaceStore.subscribe((s) => {
    if (s.root !== expectedRoot) cancelNetworkAutoResume();
  });

  const probeOnce = async (force = false): Promise<boolean> => {
    if (!isNetworkWatchTargetValid(target, myToken, expectedRoot, expectedMissionId)) {
      cancelNetworkAutoResume();
      return false;
    }
    if (networkWatchInFlight) return false;
    if (networkWatchTimer) {
      clearTimeout(networkWatchTimer);
      networkWatchTimer = null;
    }

    const prevChecks = agentsState().networkWatch?.checks ?? (target === 'run' ? currentMission()?.networkOutage?.checks ?? 0 : 0);
    const checks = prevChecks + 1;
    const checkedAt = Date.now();

    let online = false;
    let lastError = 'Still offline.';
    if (!force && typeof navigator !== 'undefined' && navigator.onLine === false) {
      lastError = 'Browser reports offline.';
    } else {
      networkWatchInFlight = true;
      const probeCtrl = new AbortController();
      networkWatchAbort = probeCtrl;
      try {
        const res = await api.probeNetwork?.(probeProviderId, probeCtrl.signal);
        if (res?.online) online = true;
        else if (res?.error) lastError = res.error;
      } catch (err) {
        if (isAbort(err) || networkWatchToken !== myToken) return false;
        lastError = (err as Error)?.message || 'Network probe failed.';
      } finally {
        if (networkWatchToken === myToken) {
          networkWatchInFlight = false;
          networkWatchAbort = null;
        }
      }
    }

    if (!isNetworkWatchTargetValid(target, myToken, expectedRoot, expectedMissionId)) {
      cancelNetworkAutoResume();
      return false;
    }

    if (online) {
      cancelNetworkAutoResume();
      handleNetworkRestored(target);
      return true;
    }

    const delay = networkProbeDelayMs(checks + 1);
    const nextCheckAt = Date.now() + delay;
    agentsState().setNetworkWatch?.({
      active: true,
      provider,
      target,
      checks,
      lastCheckedAt: checkedAt,
      nextCheckAt,
      lastError,
    });
    const current = currentMission();
    if (target === 'run' && current?.networkOutage) {
      agentsState().updateMission({
        networkOutage: {
          ...current.networkOutage,
          checks,
          lastCheckedAt: checkedAt,
          nextCheckAt,
          lastError,
        },
      });
    }
    networkWatchTimer = setTimeout(() => void probeOnce(false), delay);
    return false;
  };

  activeNetworkProbeTrigger = probeOnce;
  if (typeof window !== 'undefined') {
    networkWatchOnlineHandler = () => {
      if (networkWatchToken !== myToken) return;
      void probeOnce(true);
    };
    window.addEventListener('online', networkWatchOnlineHandler);
  }
  networkWatchTimer = setTimeout(() => void probeOnce(false), initialDelay);
}

export function enableNetworkAutoResumeForCurrentMission(): boolean {
  const m = currentMission();
  if (!m?.networkOutage || m.status !== 'paused') return false;
  scheduleNetworkAutoResume('run', m.networkOutage.provider, { immediate: true });
  return true;
}

export async function checkNetworkNow(): Promise<boolean> {
  if (activeNetworkProbeTrigger) {
    return activeNetworkProbeTrigger(true);
  }
  const store = agentsState();
  const pending = store.pendingChatRetry;
  if (pending) {
    try {
      const res = await api.probeNetwork?.(resolveProbeProviderId(pending.provider));
      if (res?.online) {
        handleNetworkRestored('chat');
        return true;
      }
    } catch {
      // Remain in waiting state.
    }
    return false;
  }
  const m = currentMission();
  if (m?.status === 'paused' && m.networkOutage && !store.isLiveRunning) {
    const checkedAt = Date.now();
    try {
      const res = await api.probeNetwork?.(resolveProbeProviderId(m.networkOutage.provider));
      if (res?.online) {
        handleNetworkRestored('run');
        return true;
      }
      store.updateMission({
        networkOutage: {
          ...m.networkOutage,
          checks: m.networkOutage.checks + 1,
          lastCheckedAt: checkedAt,
          lastError: res?.error || 'Still offline.',
        },
      });
    } catch (err) {
      store.updateMission({
        networkOutage: {
          ...m.networkOutage,
          checks: m.networkOutage.checks + 1,
          lastCheckedAt: checkedAt,
          lastError: (err as Error)?.message || 'Network probe failed.',
        },
      });
    }
  }
  return false;
}
