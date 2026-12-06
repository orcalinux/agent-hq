import { afterEach, describe, expect, it, vi } from 'vitest';
import { runJournalApi } from '@/api/client';
import { markConflicts, selectAutoApply } from '@/engine/approval';
import { checkBudgetPolicy, computeMonthlyUsage, type BudgetPolicy } from '@/engine/budgets';
import { startRunJournal } from '@/engine/runJournal';
import { useAgentStore } from '@/store/useAgentStore';
import { useWorkspaceStore } from '@/store/useWorkspaceStore';
import type { KanbanTaskCard, ProposedFileChange, RunRecord } from '@/types';

function makeTask(id: string, assignedAgentId: string, status: KanbanTaskCard['status'] = 'completed'): KanbanTaskCard {
  return {
    id,
    title: `Task ${id}`,
    description: '',
    stage: 'implementation',
    assignedAgentId,
    status,
    priority: 'medium',
    progress: status === 'completed' ? 100 : 50,
    tags: [],
    dependsOn: [],
  };
}

describe('orchestrator concurrency & journal ordering', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('detects 6-worker parallel file collisions cleanly and only auto-applies non-conflicting files', () => {
    const tasks = [
      makeTask('t1', 'agent-a'),
      makeTask('t2', 'agent-b'),
      makeTask('t3', 'agent-c'),
      makeTask('t4', 'agent-d'),
      makeTask('t5', 'agent-e'),
      makeTask('t6', 'agent-f'),
    ];
    const proposals: ProposedFileChange[] = [
      { id: 't1:shared.ts', path: 'src/shared.ts', content: 'a', taskId: 't1', agentId: 'agent-a', status: 'pending' },
      { id: 't2:shared.ts', path: 'src/shared.ts', content: 'b', taskId: 't2', agentId: 'agent-b', status: 'pending' },
      { id: 't3:shared.ts', path: 'src/shared.ts', content: 'c', taskId: 't3', agentId: 'agent-c', status: 'pending' },
      { id: 't4:only4.ts', path: 'src/only4.ts', content: 'd', taskId: 't4', agentId: 'agent-d', status: 'pending' },
      { id: 't5:only5.ts', path: 'src/only5.ts', content: 'e', taskId: 't5', agentId: 'agent-e', status: 'pending' },
      { id: 't6:only6.ts', path: 'src/only6.ts', content: 'f', taskId: 't6', agentId: 'agent-f', status: 'pending' },
    ];
    const marked = markConflicts(proposals, tasks);
    const shared = marked.filter((p) => p.path === 'src/shared.ts');
    expect(shared).toHaveLength(3);
    for (const s of shared) expect(s.conflictsWith?.length).toBe(2);

    const plan = selectAutoApply(marked, tasks);
    expect(plan.apply.map((p) => p.path)).toEqual(['src/only4.ts', 'src/only5.ts', 'src/only6.ts']);
    expect(plan.conflicted.map((p) => p.id)).toEqual(['t1:shared.ts', 't2:shared.ts', 't3:shared.ts']);
  });

  it('serializes out-of-order journal HTTP writes and aborts pending saves across workspace root switches', async () => {
    const prevMission = useAgentStore.getState().activeMission;
    const prevRoot = useWorkspaceStore.getState().root;
    const ops: string[] = [];
    let releaseFirst!: () => void;
    const firstSavePending = new Promise<void>((r) => { releaseFirst = r; });
    vi.spyOn(runJournalApi, 'save').mockImplementation(async (m: unknown) => {
      const id = (m as { id: string }).id;
      ops.push(`start:${id}`);
      if (id === 'run-1') await firstSavePending;
      ops.push(`done:${id}`);
      return { ok: true };
    });
    const clearSpy = vi.spyOn(runJournalApi, 'clear').mockImplementation(async () => {
      ops.push('clear');
      return { ok: true };
    });

    vi.useFakeTimers();
    let stop: (() => void) | null = null;
    try {
      useWorkspaceStore.setState({ root: '/tmp/ws-one' });
      useAgentStore.setState({ activeMission: null });
      stop = startRunJournal();

      useAgentStore.setState({
        activeMission: { id: 'run-1', title: 'R1', source: 'live', status: 'running', tasks: [makeTask('t1', 'a', 'in_progress')] } as never,
      });
      await vi.advanceTimersByTimeAsync(800);

      // Workspace switches before run-2 flushes -> stale write is skipped when root changes
      useWorkspaceStore.setState({ root: '/tmp/ws-two' });
      useAgentStore.setState({
        activeMission: { id: 'run-2', title: 'R2', source: 'live', status: 'completed', tasks: [makeTask('t1', 'a', 'completed')] } as never,
      });
      await vi.advanceTimersByTimeAsync(0);
      releaseFirst();
      await vi.advanceTimersByTimeAsync(50);

      expect(ops[0]).toBe('start:run-1');
      expect(ops).toContain('done:run-1');
      expect(ops.indexOf('done:run-1')).toBeLessThan(ops.indexOf('clear'));
      expect(clearSpy).toHaveBeenCalledTimes(1);
    } finally {
      stop?.();
      useAgentStore.setState({ activeMission: prevMission });
      useWorkspaceStore.setState({ root: prevRoot });
    }
  });

  it('enforces monthly workspace + per-agent caps simultaneously across runs', () => {
    const now = Date.UTC(2026, 11, 6, 12, 0, 0);
    const history: RunRecord[] = [
      {
        id: 'prior-1',
        title: 'Prior run',
        source: 'live',
        status: 'completed',
        startedAt: now - 3600_000,
        completedAt: now - 3000_000,
        tasksTotal: 2,
        tasksCompleted: 2,
        tasksFailed: 0,
        promptTokens: 4000,
        completionTokens: 2000,
        costUSD: 4.2,
        unpricedTokens: 0,
        filesProposed: 1,
        filesApplied: 1,
        qaRejectCount: 0,
        agentSpend: {
          'agent-backend': { costUSD: 3.1, tokens: 4500 },
          'agent-qa': { costUSD: 1.1, tokens: 1500 },
        },
      },
    ];
    const monthly = computeMonthlyUsage(
      history,
      { id: 'active-2', costUSD: 1.0, tokens: 1200, agentSpend: { 'agent-backend': { costUSD: 0.9, tokens: 1000 } } },
      now,
    );
    const policy: BudgetPolicy = {
      monthlyCostUSD: 10,
      monthlyCostPerAgentUSD: 4,
      monthlyTokens: 10_000,
      autoResumeOnQuotaReset: true,
    };
    const check = checkBudgetPolicy(policy, monthly, { agentId: 'agent-backend' });
    expect(check.stop).toMatchObject({ kind: 'monthlyCostPerAgent', agentId: 'agent-backend', used: 4, limit: 4 });
  });
});
