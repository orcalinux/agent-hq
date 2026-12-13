import { describe, expect, it } from 'vitest';
import {
  buildContinuitySnapshot,
  DESKTOP_INTERRUPTED,
  formatContinuityBrief,
  INTERRUPTED_MESSAGE,
  reconcileInterrupted,
  resetInFlightTasks,
  shouldAutoResume,
  STOPPED_BEFORE_COMPLETION,
} from '@/engine/runRecovery';
import { useAgentStore } from '@/store/useAgentStore';
import type { MissionState } from '@/types';

const task = (id: string, status: string, output?: string) => ({ id, title: id, description: '', stage: 'implementation', assignedAgentId: 'agent-frontend', status, priority: 'medium', progress: status === 'completed' ? 100 : 40, tags: [], dependsOn: [], output });

const running = (): MissionState =>
  ({
    id: 'run-1', title: 'Run', source: 'live', status: 'running', startedAt: 1, currentStage: 'implementation', stageIndex: 2,
    tasks: [task('done', 'completed', 'kept output'), task('mid', 'in_progress'), task('rev', 'review'), task('todo', 'pending')],
  }) as never;

describe('interrupted runs', () => {
  it('keep finished work and put mid-flight tasks back to pending', () => {
    const saved = reconcileInterrupted(running());
    expect(saved).toMatchObject({ status: 'cancelled', interrupted: true, error: INTERRUPTED_MESSAGE });
    expect(saved.tasks.map((t) => t.status)).toEqual(['completed', 'pending', 'pending', 'pending']);
    expect(saved.tasks[0].output).toBe('kept output');
  });

  it('leave runs that already ended untouched', () => {
    const done = { ...running(), status: 'completed' } as MissionState;
    expect(reconcileInterrupted(done)).toBe(done);
  });

  it('fail a task that already acted on the desktop and stop Full access from resuming', () => {
    const mission = running();
    mission.tasks[1] = { ...mission.tasks[1], computerActions: 2, computerLog: ['click s00000001:1', 'type_text s00000001:0 (5 characters)'] };
    const saved = reconcileInterrupted(mission);
    expect(saved.tasks[1]).toMatchObject({ status: 'failed', error: DESKTOP_INTERRUPTED, computerActions: 2 });
    expect(saved.tasks[2].status).toBe('pending');
    expect(shouldAutoResume(saved, 'full', false)).toBe(false);
  });

  it('are reconciled by the store when it saves', () => {
    useAgentStore.setState({ activeMission: running() });
    const persisted = useAgentStore.persist.getOptions().partialize!(useAgentStore.getState()) as { activeMission: MissionState };
    expect(persisted.activeMission.interrupted).toBe(true);
    expect(persisted.activeMission.tasks.find((t) => t.id === 'mid')!.status).toBe('pending');
  });

  it('resume by themselves only in Full access and only when nothing is running', () => {
    const saved = reconcileInterrupted(running());
    expect(shouldAutoResume(saved, 'full', false)).toBe(true);
    expect(shouldAutoResume(saved, 'auto', false)).toBe(false);
    expect(shouldAutoResume(saved, 'ask', false)).toBe(false);
    expect(shouldAutoResume(saved, 'full', true)).toBe(false);
    expect(shouldAutoResume({ ...saved, interrupted: undefined }, 'full', false)).toBe(false);
    expect(shouldAutoResume(null, 'full', false)).toBe(false);
  });

  it('builds a continuity snapshot and formatted brief preserving finished outputs and files', () => {
    const mission = {
      ...running(),
      proposedChanges: [
        { id: 'c1', path: 'src/done.ts', content: 'export const x = 1;', taskId: 'done', agentId: 'agent-frontend', status: 'pending' },
      ],
      verification: { command: 'npm test', exitCode: 0, output: 'ok', durationMs: 120, ranAt: 5 },
    } as MissionState;
    const saved = reconcileInterrupted(mission);
    expect(saved.continuity).toMatchObject({
      reason: 'interrupted',
      totalTasks: 4,
    });
    expect(saved.continuity?.completedTasks.map((t) => t.id)).toEqual(['done']);
    expect(saved.continuity?.pendingTasks.map((t) => t.id)).toEqual(['mid', 'rev', 'todo']);

    const netSnap = buildContinuitySnapshot(
      { ...mission, tasks: resetInFlightTasks([...mission.tasks, { ...task('aborted', 'pending'), error: STOPPED_BEFORE_COMPLETION } as never]) },
      { reason: 'network', detail: 'ENOTFOUND api.anthropic.com', agents: { 'agent-frontend': { name: 'Pulse' } }, usage: { costUSD: 0.12, tokens: 1200 } },
    );
    expect(netSnap.touchedFiles).toEqual([{ path: 'src/done.ts', status: 'pending' }]);
    expect(netSnap.pendingTasks.find((t) => t.id === 'aborted')?.error).toBeUndefined();

    const brief = formatContinuityBrief(mission, netSnap);
    expect(brief).toContain('## Active Run Recovery Context');
    expect(brief).toContain('Network outage');
    expect(brief).toContain('src/done.ts (pending)');
    expect(brief).toContain('Auto-resumes when internet connectivity returns');
  });
});
