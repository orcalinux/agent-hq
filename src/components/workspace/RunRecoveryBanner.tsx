import { useEffect, useState } from 'react';
import { Check, Clock, Copy, Gauge, RefreshCw, WifiOff } from 'lucide-react';
import type { MissionState } from '@/types';
import { useAgentStore } from '@/store/useAgentStore';
import {
  cancelNetworkAutoResume,
  cancelQuotaAutoResume,
  checkNetworkNow,
  enableNetworkAutoResumeForCurrentMission,
  enableQuotaAutoResumeForCurrentMission,
} from '@/engine/liveOrchestrator';
import { formatContinuityBrief } from '@/engine/runRecovery';
import { Badge, Button } from '@/components/ui/primitives';
import { cn } from '@/utils/cn';

export function RunRecoveryBanner({
  mission,
  compact = false,
}: {
  mission: MissionState;
  compact?: boolean;
}) {
  const networkWatch = useAgentStore((s) => s.networkWatch);
  const quotaAutoResumeAt = useAgentStore((s) => s.quotaAutoResumeAt);
  const liveRunning = useAgentStore((s) => s.isLiveRunning);
  const setView = useAgentStore((s) => s.setActiveView);
  const requestSettingsSection = useAgentStore((s) => s.requestSettingsSection);

  const [nowTick, setNowTick] = useState(() => Date.now());
  const [checking, setChecking] = useState(false);
  const [copied, setCopied] = useState(false);

  const watchingNetwork = !liveRunning && mission.status === 'paused' && Boolean(networkWatch?.active && networkWatch.target === 'run');
  const watchingQuota = !liveRunning && mission.status === 'paused' && Boolean(mission.providerLimit && quotaAutoResumeAt);

  useEffect(() => {
    if (!watchingNetwork && !watchingQuota) return;
    setNowTick(Date.now());
    const id = setInterval(() => setNowTick(Date.now()), 1_000);
    return () => clearInterval(id);
  }, [watchingNetwork, watchingQuota]);

  const handleCheckNow = async () => {
    if (checking) return;
    setChecking(true);
    try {
      await checkNetworkNow();
    } finally {
      setChecking(false);
    }
  };

  const handleCopyHandoff = async () => {
    if (!mission.continuity || typeof navigator === 'undefined' || !navigator.clipboard?.writeText) return;
    try {
      await navigator.clipboard.writeText(formatContinuityBrief(mission, mission.continuity));
      setCopied(true);
      setTimeout(() => setCopied(false), 1_500);
    } catch {
      // Clipboard write unavailable or denied; ignore cleanly.
    }
  };

  const outage = mission.networkOutage;
  const limitPause = mission.runLimitPause;
  const providerLimit = mission.providerLimit;
  const continuity = mission.continuity;

  if (!outage && !limitPause && !providerLimit && !continuity) {
    return null;
  }

  const nextCheckSecs =
    watchingNetwork && networkWatch?.nextCheckAt
      ? Math.max(0, Math.ceil((networkWatch.nextCheckAt - nowTick) / 1000))
      : null;
  const checksCount = networkWatch?.active && networkWatch.target === 'run'
    ? networkWatch.checks
    : outage?.checks ?? 0;

  return (
    <div className={cn('space-y-1.5', compact && 'text-[12px]')}>
      {outage ? (
        <div className="space-y-1 rounded-lg border border-warning/35 bg-warning-soft/50 px-2.5 py-2">
          <div className="flex items-start gap-2 text-[12px] text-warning" role="status">
            <WifiOff className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <div className="min-w-0 flex-1 space-y-0.5">
              <p className="font-medium text-fg">
                {mission.error || `Waiting for internet connection to reach ${outage.provider}.`}
              </p>
              <p className="text-[11.5px] text-fg-muted">
                {watchingNetwork
                  ? nextCheckSecs === 0
                    ? 'Checking connection now…'
                    : `Auto-resuming automatically when online · checked ${checksCount} ${checksCount === 1 ? 'time' : 'times'}${nextCheckSecs !== null ? ` · next check in ${nextCheckSecs}s` : ''}`
                  : 'Automatic reconnect monitoring is paused.'}
              </p>
            </div>
          </div>
          {!liveRunning && mission.status === 'paused' ? (
            <div className="flex flex-wrap items-center gap-2 pl-5">
              <Button size="sm" icon={RefreshCw} disabled={checking} onClick={() => void handleCheckNow()}>
                {checking ? 'Checking…' : 'Check now'}
              </Button>
              {watchingNetwork ? (
                <Button size="sm" variant="ghost" onClick={cancelNetworkAutoResume}>
                  Cancel auto-resume
                </Button>
              ) : (
                <Button size="sm" variant="ghost" onClick={() => enableNetworkAutoResumeForCurrentMission()}>
                  Auto-resume when online
                </Button>
              )}
            </div>
          ) : null}
        </div>
      ) : null}

      {limitPause ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-warning/35 bg-warning-soft/50 px-2.5 py-2">
          <div className="flex min-w-0 flex-1 items-start gap-2 text-[12px] text-warning" role="status">
            <Gauge className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span className="min-w-0 flex-1">{mission.error || `Paused by run limit: ${limitPause.reason}`}</span>
          </div>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              requestSettingsSection('limits');
              setView('settings');
            }}
          >
            Adjust limits
          </Button>
        </div>
      ) : null}

      {providerLimit ? (
        <div className="space-y-1">
          {mission.error ? (
            <p role="status" className="flex items-start gap-1.5 text-[12px] text-warning">
              <Clock className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{mission.error}</span>
            </p>
          ) : null}
          {!liveRunning && mission.status === 'paused' && quotaAutoResumeAt ? (
            <p className="text-[11.5px] text-fg-muted">
              Auto-resuming in {Math.max(0, Math.ceil((quotaAutoResumeAt - nowTick) / 1000))}s ({new Date(quotaAutoResumeAt).toLocaleTimeString()})
            </p>
          ) : null}
          {!liveRunning && mission.status === 'paused' ? (
            <div className="flex flex-wrap gap-2">
              {quotaAutoResumeAt ? (
                <Button size="sm" variant="ghost" onClick={cancelQuotaAutoResume}>
                  Cancel auto-resume
                </Button>
              ) : (
                <Button size="sm" variant="ghost" onClick={() => enableQuotaAutoResumeForCurrentMission()}>
                  Auto-resume at reset
                </Button>
              )}
            </div>
          ) : null}
        </div>
      ) : null}

      {continuity ? (
        <div
          data-testid="recovery-checkpoint"
          className="rounded-lg border border-line bg-surface px-2.5 py-1.5 text-[11.5px] text-fg-muted"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
              <Badge tone="accent">Checkpoint saved</Badge>
              <span className="font-medium text-fg">
                {continuity.completedTasks.length}/{continuity.totalTasks} done
              </span>
              {continuity.touchedFiles.length > 0 ? (
                <span>
                  · {continuity.touchedFiles.length} {continuity.touchedFiles.length === 1 ? 'file' : 'files'} preserved
                </span>
              ) : null}
              {continuity.pendingTasks[0] ? (
                <span className="min-w-0 truncate">· Next: {continuity.pendingTasks[0].title}</span>
              ) : null}
            </div>
            <Button
              size="sm"
              variant="ghost"
              icon={copied ? Check : Copy}
              onClick={() => void handleCopyHandoff()}
              className="h-6 px-2 text-[11px]"
            >
              {copied ? 'Copied' : 'Copy handoff'}
            </Button>
          </div>
          {!compact ? (
            <details className="mt-1">
              <summary className="cursor-pointer select-none text-[11px] text-fg-subtle hover:text-fg">
                View preserved progress &amp; remaining tasks
              </summary>
              <div className="mt-1.5 space-y-1 border-t border-line pt-1.5 text-[11px]">
                <p className="text-fg-muted">{continuity.nextAction}</p>
                {continuity.completedTasks.length > 0 ? (
                  <div>
                    <span className="font-medium text-fg">Completed:</span>{' '}
                    {continuity.completedTasks.map((t) => t.title).join(', ')}
                  </div>
                ) : null}
                {continuity.pendingTasks.length > 0 ? (
                  <div>
                    <span className="font-medium text-fg">Remaining:</span>{' '}
                    {continuity.pendingTasks.map((t) => t.title).join(', ')}
                  </div>
                ) : null}
                {continuity.touchedFiles.length > 0 ? (
                  <div className="font-mono text-[10.5px] text-fg-subtle">
                    Files: {continuity.touchedFiles.map((f) => f.path).join(', ')}
                  </div>
                ) : null}
              </div>
            </details>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
