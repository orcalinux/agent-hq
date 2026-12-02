import { useEffect, useMemo } from 'react';
import { useAgentStore } from '@/store/useAgentStore';
import { useConnectionsStore } from '@/store/useConnectionsStore';
import { memoryStats, useMemoryStore } from '@/store/useMemoryStore';
import { TEAM_MEMORY } from '@/types';
import { Badge, Button, EmptyState, PageTitle, Section } from '@/components/ui/primitives';
import { fmtCost, fmtDateTime, fmtDuration, fmtRelative, fmtTokens, modelLabel, usageCostLabel } from '@/components/ui/helpers';
import { computeMonthlyUsage } from '@/engine/budgets';
import { buildRunsCsv, buildUsageExportJson } from '@/engine/reportExport';

function triggerDownload(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Report tables keep every cell on one line. The first column takes the leftover width and ellipsises
 * (see <FlexCell>), but never below a readable minimum: when even that does not fit, the table scrolls
 * inside its card and the first column stays pinned so each row keeps its name.
 */
function Table({ headers, children }: { headers: string[]; children: React.ReactNode }) {
  return (
    <div className="overflow-x-auto rounded-xl border border-line bg-surface shadow-card">
      <table className="w-full text-left text-[12.5px] [&_td]:whitespace-nowrap">
        <thead className="border-b border-line bg-surface-2 text-[11.5px] uppercase tracking-wide text-fg-subtle">
          <tr>{headers.map((h, i) => <th key={h} scope="col" className={'px-3 py-1.5 font-medium' + (i === 0 ? ' sticky left-0 z-[1] bg-surface-2' : '')}>{h}</th>)}</tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

function FlexCell({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <td className={'ahq-flex-cell sticky left-0 z-[1] bg-surface px-3 py-1.5 ' + (className ?? '')}>
      <div className="flex min-w-0 items-baseline gap-1.5">{children}</div>
    </td>
  );
}

export default function ReportsView() {
  const runs = useAgentStore((s) => s.runHistory);
  const agents = useAgentStore((s) => s.agents);
  const mission = useAgentStore((s) => s.activeMission);
  const providers = useConnectionsStore((s) => s.providers);

  const live = useMemo(() => runs.filter((r) => r.source === 'live'), [runs]);
  const totals = useMemo(() => {
    const all = Object.values(agents);
    return {
      tokens: all.reduce((n, a) => n + a.tokenUsage.totalTokens, 0),
      cost: all.reduce((n, a) => n + a.tokenUsage.estimatedCostUSD, 0),
      reference: all.reduce((n, a) => n + (a.tokenUsage.referenceCostUSD ?? 0), 0),
      unpriced: all.reduce((n, a) => n + a.tokenUsage.unpricedTokens, 0),
      calls: all.reduce((n, a) => n + a.tokenUsage.calls, 0),
    };
  }, [agents]);
  const byModel = useMemo(() => {
    const map = new Map<string, { tasks: number; tokens: number; failed: number }>();
    Object.values(agents).forEach((a) =>
      a.taskHistory.forEach((t) => {
        const row = map.get(t.model) ?? { tasks: 0, tokens: 0, failed: 0 };
        row.tasks += 1;
        row.tokens += t.tokens;
        if (t.status === 'failed') row.failed += 1;
        map.set(t.model, row);
      })
    );
    return [...map.entries()].sort((a, b) => b[1].tokens - a[1].tokens);
  }, [agents]);

  const completed = live.filter((r) => r.status === 'completed').length;
  const failed = live.filter((r) => r.status === 'failed').length;
  const cert = mission?.source === 'live' ? mission.qaCertificate : undefined;
  const changes = mission?.source === 'live' ? (mission.proposedChanges ?? []) : [];
  const verification = mission?.source === 'live' ? mission.verification : undefined;
  const monthly = useMemo(() => computeMonthlyUsage(runs), [runs]);
  const dateStamp = new Date().toISOString().slice(0, 10);

  return (
    <div className="flex h-full flex-col">
      <header className="flex min-h-14 shrink-0 items-center justify-between gap-3 border-b border-line bg-surface/70 px-5 py-2 backdrop-blur">
        <PageTitle group="Insights" title="Reports" subtitle="Measured from real runs. Values with no data source show a dash." />
        <div className="flex shrink-0 items-center gap-2">
          <Button
            size="sm"
            variant="ghost"
            onClick={() => triggerDownload(`agent-hq-runs-${dateStamp}.csv`, buildRunsCsv(runs), 'text/csv;charset=utf-8')}
          >
            Export CSV
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={() =>
              triggerDownload(
                `agent-hq-report-${dateStamp}.json`,
                buildUsageExportJson({
                  exportedAt: new Date().toISOString(),
                  monthKey: monthly.monthKey,
                  monthly,
                  runs,
                  agents: Object.values(agents),
                }),
                'application/json;charset=utf-8',
              )
            }
          >
            Export JSON
          </Button>
        </div>
      </header>
      <div className="min-h-0 flex-1 space-y-6 overflow-y-auto p-4">
        <dl className="grid grid-cols-2 gap-x-8 gap-y-2 text-[12.5px] sm:grid-cols-3 lg:grid-cols-6">
          {[
            ['Runs', String(live.length)],
            ['Completed', String(completed)],
            ['Failed', String(failed)],
            ['Model calls', String(totals.calls)],
            ['Tokens', totals.calls ? fmtTokens(totals.tokens) : '—'],
            ['Estimated cost', totals.calls ? (totals.unpriced > 0 ? fmtCost(totals.cost) + '+' : fmtCost(totals.cost)) : '—'],
          ].map(([k, v]) => (
            <div key={k} className="min-w-0"><dt className="truncate text-fg-muted">{k}</dt><dd className="truncate text-[18px] font-semibold tabular-nums">{v}</dd></div>
          ))}
        </dl>
        {totals.unpriced > 0 || totals.reference > 0 ? (
          <p className="-mt-3 text-[11.5px] text-fg-subtle" data-testid="cost-note">
            {totals.reference > 0 ? `Includes ${fmtCost(totals.reference)} of Claude Code usage valued at your account's API rates; a subscription is not billed per token. ` : ''}
            {totals.unpriced > 0 ? `Cost excludes ${fmtTokens(totals.unpriced)} tokens from models with no known price.` : ''}
          </p>
        ) : null}

        <Section title="Run history">
          {runs.length === 0 ? <EmptyState title="No runs yet">Approve a plan in Workspace to create the first real run.</EmptyState> : (
            <Table headers={['Run', 'Type', 'Status', 'Started', 'Duration', 'Tasks', 'Tokens', 'Cost', 'QA', 'Files proposed / applied']}>
              {runs.map((r) => (
                <tr key={r.id} className="border-b border-line last:border-0">
                  <FlexCell className="font-medium"><span className="min-w-0 truncate">{r.title}</span></FlexCell>
                  <td className="px-3 py-1.5">{r.source === 'live' ? <Badge tone="accent">Live</Badge> : <Badge tone="warning">Simulated</Badge>}</td>
                  <td className="px-3 py-1.5"><Badge tone={r.qaConcerns ? 'warning' : r.status === 'completed' ? 'success' : r.status === 'failed' ? 'danger' : 'neutral'}>{r.qaConcerns ? 'Completed with concerns' : r.status}</Badge></td>
                  <td className="px-3 py-1.5 text-fg-muted">{fmtDateTime(r.startedAt)}</td>
                  <td className="px-3 py-1.5 tabular-nums">{r.completedAt ? fmtDuration(r.completedAt - r.startedAt) : '—'}</td>
                  <td className="px-3 py-1.5 tabular-nums">{r.tasksCompleted}/{r.tasksTotal}{r.tasksFailed ? ' (' + r.tasksFailed + ' failed)' : ''}</td>
                  <td className="px-3 py-1.5 tabular-nums">{r.source === 'live' ? fmtTokens(r.promptTokens + r.completionTokens) : '—'}</td>
                  <td className="px-3 py-1.5 tabular-nums">{r.source !== 'live' ? '—' : r.unpricedTokens > 0 && r.costUSD === 0 ? 'unpriced' : fmtCost(r.costUSD) + (r.unpricedTokens > 0 ? '+' : '')}</td>
                  <td className="px-3 py-1.5">{r.qaConcerns ? <span className="text-warning">{r.qaConcerns}</span> : r.qaVerdict ? <Badge tone={r.qaVerdict === 'approve' ? 'success' : 'danger'}>{r.qaVerdict}{r.qaRejectCount ? ' · ' + r.qaRejectCount + ' rework' : ''}</Badge> : '—'}</td>
                  <td className="px-3 py-1.5 tabular-nums">{r.filesProposed} / {r.filesApplied}</td>
                </tr>
              ))}
            </Table>
          )}
        </Section>

        <Section title="Usage by agent">
          <Table headers={['Agent', 'Calls', 'Input', 'Output', 'Total tokens', 'Est. cost', 'Tasks done', 'Tasks failed', 'Time on tasks']}>
            {Object.values(agents).map((a) => (
              <tr key={a.id} className="border-b border-line last:border-0">
                <FlexCell className="font-medium"><span className="max-w-full shrink-0 truncate">{a.name}</span><span className="min-w-0 truncate font-normal text-fg-subtle">{a.title}</span></FlexCell>
                <td className="px-3 py-1.5 tabular-nums">{a.tokenUsage.calls}</td>
                <td className="px-3 py-1.5 tabular-nums">{a.tokenUsage.calls ? fmtTokens(a.tokenUsage.promptTokens) : '—'}</td>
                <td className="px-3 py-1.5 tabular-nums">{a.tokenUsage.calls ? fmtTokens(a.tokenUsage.completionTokens) : '—'}</td>
                <td className="px-3 py-1.5 tabular-nums">{a.tokenUsage.calls ? fmtTokens(a.tokenUsage.totalTokens) : '—'}</td>
                <td className="px-3 py-1.5 tabular-nums">{usageCostLabel(a.tokenUsage)}</td>
                <td className="px-3 py-1.5 tabular-nums">{a.velocityMetrics.tasksCompleted}</td>
                <td className="px-3 py-1.5 tabular-nums">{a.velocityMetrics.tasksFailed}</td>
                <td className="px-3 py-1.5 tabular-nums">{a.velocityMetrics.totalDurationMs ? fmtDuration(a.velocityMetrics.totalDurationMs) : '—'}</td>
              </tr>
            ))}
          </Table>
        </Section>

        <LearningSection />

        <Section title="Usage by model">
          {byModel.length === 0 ? <p className="text-[12px] text-fg-subtle">No task history yet.</p> : (
            <Table headers={['Model', 'Tasks', 'Failed', 'Tokens']}>
              {byModel.map(([ref, row]) => (
                <tr key={ref} className="border-b border-line last:border-0">
                  <FlexCell className="font-mono text-[12px]"><span className="min-w-0 truncate">{modelLabel(providers, ref)}</span></FlexCell>
                  <td className="px-3 py-1.5 tabular-nums">{row.tasks}</td>
                  <td className="px-3 py-1.5 tabular-nums">{row.failed}</td>
                  <td className="px-3 py-1.5 tabular-nums">{fmtTokens(row.tokens)}</td>
                </tr>
              ))}
            </Table>
          )}
        </Section>

        <Section title="Latest live run: verification and release">
          {!mission || mission.source !== 'live' ? <p className="text-[12px] text-fg-subtle">No live run in this session.</p> : (
            <div className="space-y-3 text-[12.5px]">
              {mission.qaConcerns ? <p role="status" className="rounded-md border border-warning/30 bg-warning-soft p-2 text-warning">{mission.qaConcerns}</p> : null}
              <div>
                <span className="text-fg-muted">Verification command: </span>
                {verification ? (
                  <>
                    <code className="font-mono">{verification.command}</code>{' '}
                    <Badge tone={verification.exitCode === 0 ? 'success' : 'danger'}>exit {verification.exitCode ?? '—'}</Badge>
                    <pre className="mt-1 max-h-40 overflow-auto rounded-md border border-line bg-surface-2 p-2 font-mono text-[11.5px]">{verification.output || '(no output)'}</pre>
                  </>
                ) : <span className="text-fg-subtle">none was run. Set one in Settings to have QA run real checks.</span>}
              </div>
              <div>
                <div className="mb-1 text-fg-muted">Files proposed by agents</div>
                {changes.length === 0 ? <p className="text-fg-subtle">None.</p> : changes.map((c) => (
                  <div key={c.id} className="flex items-center justify-between gap-2 border-b border-line py-1 last:border-0"><span className="min-w-0 truncate font-mono text-[12px]">{c.path}</span><Badge className="shrink-0" tone={c.status === 'applied' ? 'success' : c.status === 'discarded' ? 'neutral' : 'warning'}>{c.status}</Badge></div>
                ))}
              </div>
              <div>
                <div className="mb-1 text-fg-muted">Release certificate</div>
                {cert ? (
                  <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-0.5">
                    <dt className="text-fg-muted">Certificate</dt><dd className="font-mono text-[12px]">{cert.certificateId}</dd>
                    <dt className="text-fg-muted">Signed by</dt><dd>{cert.signedByName} ({modelLabel(providers, cert.signedByModel)})</dd>
                    <dt className="text-fg-muted">Verdict</dt><dd>{cert.qaVerdict ?? '—'}</dd>
                    <dt className="text-fg-muted">SHA-256</dt><dd className="break-all font-mono text-[11.5px]">{cert.sha256Hash}</dd>
                    <dt className="text-fg-muted">Covers</dt><dd>{cert.hashScope ?? '—'}</dd>
                    <dt className="text-fg-muted">Notes</dt><dd className="whitespace-pre-wrap">{cert.summaryNotes}</dd>
                  </dl>
                ) : <p className="text-fg-subtle">Issued only when the QA gate approves a live run.</p>}
              </div>
            </div>
          )}
        </Section>
      </div>
    </div>
  );
}

/** How much each agent has learned on this project, from the project's memory file. */
function LearningSection() {
  const agents = useAgentStore((s) => s.agents);
  const lessons = useMemoryStore((s) => s.lessons);
  const loaded = useMemoryStore((s) => s.loaded);
  const load = useMemoryStore((s) => s.load);
  const select = useAgentStore((s) => s.selectAgent);
  const setActiveView = useAgentStore((s) => s.setActiveView);
  useEffect(() => {
    if (!loaded) void load();
  }, [loaded, load]);
  const total = memoryStats(lessons);
  const team = memoryStats(lessons, TEAM_MEMORY);
  const rows = Object.values(agents).map((a) => ({ agent: a, stats: memoryStats(lessons, a.id) }));
  return (
    <Section title="Learning" action={<Button size="sm" variant="ghost" onClick={() => setActiveView('growth')}>Open Growth</Button>}>
      {total.count === 0 ? (
        <p className="text-[12px] text-fg-subtle">No lessons yet. Agents learn from QA and mentor feedback and after each run; you can also teach them from an agent's panel or with /remember in the chat.</p>
      ) : (
        <>
          <p className="text-[12px] text-fg-muted" data-testid="learning-summary">
            {total.count} lesson{total.count === 1 ? '' : 's'} on this project, {total.thisWeek} learned this week{team.count ? `, ${team.count} shared by the whole team` : ''}. Lessons were used {total.uses} time{total.uses === 1 ? '' : 's'} in prompts.
          </p>
          <Table headers={['Agent', 'Lessons', 'This week', 'Confirmed again', 'Used in prompts', 'Last learned']}>
            {rows.map(({ agent: a, stats }) => (
              <tr key={a.id} className="border-b border-line last:border-0">
                <FlexCell className="font-medium">
                  <button type="button" className="max-w-full shrink-0 truncate hover:underline" onClick={() => { setActiveView('agents'); select(a.id); }}>{a.name}</button>
                  <span className="min-w-0 truncate font-normal text-fg-subtle">{a.title}</span>
                </FlexCell>
                <td className="px-3 py-1.5 tabular-nums">{stats.count || '—'}</td>
                <td className="px-3 py-1.5 tabular-nums">{stats.thisWeek || '—'}</td>
                <td className="px-3 py-1.5 tabular-nums">{stats.reinforced || '—'}</td>
                <td className="px-3 py-1.5 tabular-nums">{stats.uses || '—'}</td>
                <td className="px-3 py-1.5 text-fg-muted">{stats.lastLearnedAt ? fmtRelative(stats.lastLearnedAt) : '—'}</td>
              </tr>
            ))}
          </Table>
        </>
      )}
    </Section>
  );
}
