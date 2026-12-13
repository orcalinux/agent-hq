import { isBusy, modelLabel } from '@/components/ui/helpers';
import { api } from '@/api/client';
import { resolveAgentModel, useAgentStore } from '@/store/useAgentStore';
import { useConnectionsStore } from '@/store/useConnectionsStore';
import { useUpdateStore } from './useUpdate';
import { useAboutStore } from '@/components/shell/AboutDialog';
import { makeTraySnapshot } from './traySnapshot';
import { useWorkspaceStore } from '@/store/useWorkspaceStore';
import { useMemoryStore } from '@/store/useMemoryStore';
import type { ViewMode } from '@/types';
import { playNotificationChime } from '@/utils/sound';
import { openIntegratedTerminal } from '@/utils/terminalActions';
import type { DesktopApi, DesktopCommand, DesktopStatus } from './types';

const VIEWS: ViewMode[] = ['workspace', 'agents', 'tasks', 'reports', 'growth', 'connections', 'settings'];

export function desktopApi(): DesktopApi | undefined {
  return typeof window !== 'undefined' ? window.agentHqDesktop : undefined;
}

export function isDesktop(): boolean {
  return Boolean(desktopApi());
}

export function statusFrom(state: ReturnType<typeof useAgentStore.getState>): DesktopStatus {
  const busy = Object.values(state.agents).filter((a) => isBusy(a.status)).length;
  const mission = state.activeMission;
  const running = state.isLiveRunning || mission?.status === 'running' || mission?.status === 'qa_loopback';
  let label = 'Idle';
  if (running) {
    const done = mission?.tasks.filter((t) => t.status === 'completed').length ?? 0;
    const total = mission?.tasks.length ?? 0;
    label = `${busy} agent${busy === 1 ? '' : 's'} working` + (total ? ` · ${done}/${total} tasks` : '');
  } else if (mission?.status === 'completed') label = 'Last run finished';
  else if (mission?.status === 'failed') label = 'Last run failed';
  else if (mission?.status === 'paused') {
    if (mission.networkOutage) label = 'Paused · waiting for internet';
    else if (mission.runLimitPause) label = 'Paused · run limit reached';
    else if (mission.providerLimit) label = `Paused · ${mission.providerLimit.provider} usage limit`;
    else label = 'Run paused';
  }
  return { busy, label, running };
}

function handleCommand(command: DesktopCommand): void {
  const store = useAgentStore.getState();
  switch (command.type) {
    case 'navigate':
      if (VIEWS.includes(command.view)) store.setActiveView(command.view);
      break;
    case 'open-project':
      store.setActiveView('workspace');
      void useWorkspaceStore.getState().setRoot(command.path);
      break;
    case 'command-palette':
      store.setCommandPaletteOpen(true);
      break;
    case 'toggle-theme':
      store.toggleThemeMode();
      break;
    case 'open-terminal':
      openIntegratedTerminal();
      break;
    case 'show-agent':
      if (store.agents[command.agentId]) {
        store.selectAgent(command.agentId);
        store.setActiveView('agents');
      }
      break;
    case 'show-updates':
      store.setActiveView('settings');
      useUpdateStore.getState().openNotes(useUpdateStore.getState().state?.status === 'ready' ? 'confirm' : 'browse');
      break;
    case 'check-updates':
      useUpdateStore.getState().check();
      break;
    case 'show-about':
      useAboutStore.getState().show();
      break;
  }
}

function windowInBackground(): boolean {
  return typeof document !== 'undefined' && (document.hidden || !document.hasFocus());
}

/** Connects the app to the desktop shell: tray status, notifications and menu commands. Keeps Web Audio notification chimes active in browser mode too. */
export function installDesktopBridge(): () => void {
  const api = desktopApi();
  if (api && typeof document !== 'undefined') {
    document.documentElement.dataset.desktop = api.platform;
  }

  const offCommand = api ? api.onCommand(handleCommand) : undefined;

  let lastStatus = '';
  let lastTheme = '';
  let lastSnapshot = '';
  let lastMissionStatus = useAgentStore.getState().activeMission?.status;
  const notifiedPlans = new Set<string>();
  for (const m of useAgentStore.getState().managerChatMessages) if (m.plan?.status === 'proposed') notifiedPlans.add(m.id);

  const publish = (state: ReturnType<typeof useAgentStore.getState>) => {
    if (api) {
      if (state.themeMode !== lastTheme) {
        lastTheme = state.themeMode;
        api.setTheme(state.themeMode === 'light' ? 'light' : 'dark');
      }
      const status = statusFrom(state);
      const key = JSON.stringify(status);
      if (key !== lastStatus) {
        lastStatus = key;
        api.setStatus(status);
      }
    }

    const mission = state.activeMission;
    const prefs = state.notificationPrefs;
    if (mission && mission.status !== lastMissionStatus) {
      const completed = mission.status === 'completed';
      const failed = mission.status === 'failed';
      const quotaPaused = mission.status === 'paused' && Boolean(mission.providerLimit);
      const networkPaused = mission.status === 'paused' && Boolean(mission.networkOutage);
      const limitPaused = mission.status === 'paused' && Boolean(mission.runLimitPause);
      const shouldNotify = (completed && prefs?.onRunComplete !== false)
        || (failed && prefs?.onRunFailed !== false)
        || ((quotaPaused || networkPaused || limitPaused) && prefs?.onQuotaPause !== false);
      if (prefs?.playSound && shouldNotify) {
        playNotificationChime(completed ? 'success' : 'attention');
      }
      if (api && windowInBackground()) {
        if (completed && prefs?.onRunComplete !== false) {
          const changes = mission.proposedChanges?.filter((c) => c.status === 'pending').length ?? 0;
          api.notify('Run finished', `${mission.title}${changes ? ` · ${changes} change${changes === 1 ? '' : 's'} ready to review` : ''}`);
        } else if (failed && prefs?.onRunFailed !== false) {
          api.notify('Run failed', mission.error || mission.title);
        } else if (quotaPaused && prefs?.onQuotaPause !== false) {
          api.notify('Run paused (quota)', `${mission.providerLimit!.provider} quota reached · waiting to resume`);
        } else if (networkPaused && prefs?.onQuotaPause !== false) {
          api.notify('Run paused (offline)', 'Waiting for internet to auto-resume');
        } else if (limitPaused && prefs?.onQuotaPause !== false) {
          api.notify('Run paused (limit)', mission.runLimitPause!.reason);
        }
      }
    }
    lastMissionStatus = mission?.status;

    for (const m of state.managerChatMessages) {
      if (m.plan?.status !== 'proposed' || notifiedPlans.has(m.id)) continue;
      notifiedPlans.add(m.id);
      if (prefs?.onPlanReady !== false) {
        if (prefs?.playSound) playNotificationChime('attention');
        if (api && windowInBackground()) {
          const n = m.plan.tasks.length;
          api.notify('Plan ready for review', `${n} task${n === 1 ? '' : 's'} · approve it to start the run`);
        }
      }
    }
  };

  publish(useAgentStore.getState());
  const publishSnapshot = () => {
    if (!api) return;
    const state = useAgentStore.getState();
    const providers = useConnectionsStore.getState().providers;
    const memory = useMemoryStore.getState();
    const snapshot = makeTraySnapshot(state, useWorkspaceStore.getState(), providers, statusFrom(state),
      (agent) => resolveAgentModel(agent, state.roleDefaults), (model) => modelLabel(providers, model), memory.loaded ? memory.lessons : undefined);
    const key = JSON.stringify(snapshot);
    if (key !== lastSnapshot) {
      lastSnapshot = key;
      api.setTraySnapshot(snapshot);
    }
  };
  publishSnapshot();
  const offStore = useAgentStore.subscribe((state) => {
    publish(state);
    publishSnapshot();
  });
  const offWorkspace = api ? useWorkspaceStore.subscribe(publishSnapshot) : undefined;
  const offConnections = api ? useConnectionsStore.subscribe(publishSnapshot) : undefined;
  const offMemory = api ? useMemoryStore.subscribe(publishSnapshot) : undefined;
  return () => {
    offCommand?.();
    offStore();
    offWorkspace?.();
    offConnections?.();
    offMemory?.();
  };
}
