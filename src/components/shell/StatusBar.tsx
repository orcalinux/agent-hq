import { useEffect, useMemo, useState } from 'react';
import { describeRepo } from '@/utils/repoSummary';
import { Activity, GitBranch, Search } from 'lucide-react';
import { useAgentStore } from '@/store/useAgentStore';
import { selectAllModels, useConnectionsStore } from '@/store/useConnectionsStore';
import { useWorkspaceStore } from '@/store/useWorkspaceStore';
import { useLayoutStore } from '@/store/useLayoutStore';
import { Kbd, StatusDot } from '@/components/ui/primitives';
import { isBusy } from '@/components/ui/helpers';
import { ApprovalModeBadge } from './ApprovalMode';

export function StatusBar() {
  const workspaceName = useWorkspaceStore((s) => s.name);
  const branch = useWorkspaceStore((s) => s.git?.branch);
  const details = useWorkspaceStore((s) => s.git?.details);
  const repo = useMemo(() => describeRepo(details), [details]);
  const connectedCount = useConnectionsStore((s) => s.providers.filter((p) => p.connection).length);
  const modelCount = useConnectionsStore((s) => selectAllModels(s.providers).length);
  const mission = useAgentStore((s) => s.activeMission);
  const networkWatch = useAgentStore((s) => s.networkWatch);
  const busyAgents = useAgentStore((s) => Object.values(s.agents).filter((a) => isBusy(a.status)).length);
  const toggle = useLayoutStore((s) => s.toggle);
  const activityOpen = useLayoutStore((s) => s.activityOpen);
  const setPalette = useAgentStore((s) => s.setCommandPaletteOpen);
  const setView = useAgentStore((s) => s.setActiveView);
  const [browserOnline, setBrowserOnline] = useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine));

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onOnline = () => setBrowserOnline(true);
    const onOffline = () => setBrowserOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  const running = mission?.status === 'running' || mission?.status === 'qa_loopback';
  const done = mission ? mission.tasks.filter((t) => t.status === 'completed').length : 0;
  const offlineWaiting = !browserOnline || Boolean(networkWatch?.active) || Boolean(mission?.networkOutage);
  const limitPaused = mission?.status === 'paused' && Boolean(mission?.runLimitPause);

  return (
    <footer className="flex h-6 shrink-0 items-center gap-3 whitespace-nowrap border-t border-line bg-surface px-2.5 text-[11.5px] text-fg-muted">
      <span className="min-w-0 shrink-[2] truncate">{workspaceName || 'No workspace'}</span>
      {branch ? (
        <span className="flex min-w-0 shrink-[3] items-center gap-1"><GitBranch className="h-3 w-3 shrink-0" /><span className="min-w-0 truncate" title={repo?.remote ? `${branch} · ${repo.remote}` : branch}>{branch}</span>{repo?.sync && repo.sync !== 'up to date' ? <span className="shrink-0 text-warning">{repo.sync}</span> : null}</span>
      ) : null}
      <button type="button" onClick={() => setView('connections')} className="flex min-w-0 items-center gap-1.5 hover:text-fg" title="Open Connections & Models">
        <StatusDot tone={connectedCount ? 'success' : 'warning'} />
        <span className="min-w-0 truncate">{connectedCount ? `${connectedCount} provider${connectedCount === 1 ? '' : 's'} · ${modelCount} model${modelCount === 1 ? '' : 's'}` : 'No AI provider connected'}</span>
      </button>
      <div className="ml-auto flex shrink-0 items-center gap-3">
        {offlineWaiting ? (
          <button
            type="button"
            onClick={() => setView('workspace')}
            className="flex items-center gap-1.5 text-warning hover:underline"
            title="Waiting for internet connection to auto-resume"
          >
            <StatusDot tone="warning" pulse />
            <span>{networkWatch?.active || mission?.networkOutage ? 'Offline · waiting to resume' : 'Offline'}</span>
          </button>
        ) : limitPaused ? (
          <button
            type="button"
            onClick={() => setView('workspace')}
            className="flex items-center gap-1.5 text-warning hover:underline"
            title="Paused by run limit · checkpoint preserved"
          >
            <StatusDot tone="warning" />
            <span>Paused · checkpoint saved</span>
          </button>
        ) : null}
        <ApprovalModeBadge className="py-0" />
        <button
          type="button"
          onClick={() => toggle('activityOpen')}
          aria-pressed={activityOpen}
          className="flex items-center gap-1.5 hover:text-fg"
          title="Toggle activity monitor"
        >
          <Activity className="h-3 w-3" />
          {running && mission ? (
            <>
              <StatusDot tone="accent" pulse />
              <span>
                {mission.source === 'simulation' ? 'Demo' : 'Run'} · {done}/{mission.tasks.length} {mission.tasks.length === 1 ? 'task' : 'tasks'}
                {busyAgents ? ` · ${busyAgents} active` : ''}
              </span>
            </>
          ) : (
            <span>Activity</span>
          )}
        </button>
        <button type="button" onClick={() => setPalette(true)} className="flex items-center gap-1.5 hover:text-fg" title="Command palette">
          <Search className="h-3 w-3" />
          <Kbd>Ctrl K</Kbd>
        </button>
      </div>
    </footer>
  );
}
