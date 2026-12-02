import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react';
import { BookmarkPlus, CheckCircle2, Play, Plus, ShieldCheck, Sparkles, Trash2 } from 'lucide-react';
import { useAgentStore } from '@/store/useAgentStore';
import { useProgressStore } from '@/store/useProgressStore';
import { computeGoalProgress } from '@/engine/progress';
import { sendToOrchestrator } from '@/engine/liveOrchestrator';
import {
  PROGRESS_GOAL_STATUSES,
  PROGRESS_ITEM_STATUSES,
  type InstalledGoalBlueprint,
  type ProgressGoalStatus,
  type ProgressItemStatus,
} from '@/types';
import { Badge, Button, EmptyState, Input, ProgressBar, Section, Select, Textarea } from '@/components/ui/primitives';
import type { Tone } from '@/components/ui/helpers';

const ITEM_TONE: Record<ProgressItemStatus, Tone> = {
  pending: 'neutral',
  in_progress: 'accent',
  blocked: 'danger',
  completed: 'warning',
  verified: 'success',
};

const GOAL_TONE: Record<ProgressGoalStatus, Tone> = {
  active: 'accent',
  paused: 'warning',
  completed: 'success',
  archived: 'neutral',
};

export function ProgressBoard() {
  const {
    goals,
    activeGoalId,
    keepLocal,
    file,
    markdownFile,
    loaded,
    loading,
    error,
    load,
    upsertGoal,
    patchGoal,
    setActiveGoal,
    deleteGoal,
    addCheckpoint,
    setKeepLocal,
  } = useProgressStore();

  const blueprints = useAgentStore((s) => s.installedGoalBlueprints);
  const setActiveView = useAgentStore((s) => s.setActiveView);
  const isLiveRunning = useAgentStore((s) => s.isLiveRunning);

  const [creating, setCreating] = useState(false);
  const [titleDraft, setTitleDraft] = useState('');
  const [summaryDraft, setSummaryDraft] = useState('');
  const [verifyDraft, setVerifyDraft] = useState('');
  const [itemsDraft, setItemsDraft] = useState('');
  const [titleInteracted, setTitleInteracted] = useState(false);
  const [submitAttempted, setSubmitAttempted] = useState(false);
  const [selectedBlueprintId, setSelectedBlueprintId] = useState('');

  const [newItemTitle, setNewItemTitle] = useState('');
  const [newDecision, setNewDecision] = useState('');
  const [cpSummary, setCpSummary] = useState('');
  const [cpHandoff, setCpHandoff] = useState('');
  const [announcement, setAnnouncement] = useState('');

  const titleInputRef = useRef<HTMLInputElement>(null);
  const announceTimerRef = useRef<number | undefined>(undefined);
  const titleId = useId();
  const titleHintId = useId();
  const titleErrorId = useId();

  useEffect(() => {
    if (!loaded && !loading) void load();
  }, [loaded, loading, load]);

  useEffect(() => () => window.clearTimeout(announceTimerRef.current), []);

  const activeGoal = useMemo(
    () => goals.find((g) => g.id === activeGoalId) ?? goals[0] ?? null,
    [goals, activeGoalId],
  );
  const stats = useMemo(() => computeGoalProgress(activeGoal), [activeGoal]);

  const titleError = !titleDraft.trim() ? 'Enter a concise goal title.' : null;
  const showTitleError = Boolean((titleInteracted || submitAttempted) && titleError);

  const announce = (text: string) => {
    window.clearTimeout(announceTimerRef.current);
    setAnnouncement('');
    announceTimerRef.current = window.setTimeout(() => setAnnouncement(text), 400);
  };

  const handleCreateGoal = async (e: FormEvent) => {
    e.preventDefault();
    setSubmitAttempted(true);
    if (titleError) {
      announce(`Goal title: Error: ${titleError}`);
      titleInputRef.current?.focus();
      return;
    }
    const items = itemsDraft
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => ({ title: line }));
    await upsertGoal({
      title: titleDraft.trim(),
      summary: summaryDraft.trim(),
      verifyCommand: verifyDraft.trim() || undefined,
      items,
      setActive: true,
    });
    setTitleDraft('');
    setSummaryDraft('');
    setVerifyDraft('');
    setItemsDraft('');
    setTitleInteracted(false);
    setSubmitAttempted(false);
    setCreating(false);
  };

  const applyBlueprint = async (bpId: string) => {
    const bp = blueprints.find((b) => b.id === bpId) as InstalledGoalBlueprint | undefined;
    if (!bp) return;
    await upsertGoal({
      title: bp.title,
      summary: bp.summary,
      verifyCommand: bp.verifyCommand,
      acceptanceCriteria: bp.acceptanceCriteria,
      decisions: bp.decisions ?? [],
      items: bp.items.map((it) => ({ title: it.title, description: it.description })),
      templatePackId: bp.sourcePackId,
      setActive: true,
    });
    setSelectedBlueprintId('');
  };

  const openPacksSettings = () => {
    setActiveView('settings');
    window.setTimeout(() => {
      const target = document.getElementById('settings-packs');
      const container = target?.closest<HTMLElement>('[data-settings-scroll]');
      if (target && container) {
        const top = target.getBoundingClientRect().top - container.getBoundingClientRect().top + container.scrollTop - 16;
        container.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
      }
    }, 80);
  };

  const handleContinueFromCheckpoint = () => {
    setActiveView('workspace');
    void sendToOrchestrator('/continue');
  };

  const handleAddItem = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeGoal || !newItemTitle.trim()) return;
    await patchGoal(activeGoal.id, { addItem: { title: newItemTitle.trim() } });
    setNewItemTitle('');
  };

  const handleAddDecision = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeGoal || !newDecision.trim()) return;
    await patchGoal(activeGoal.id, { decisions: [...activeGoal.decisions, newDecision.trim()] });
    setNewDecision('');
  };

  const handleAddCheckpoint = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeGoal || !cpSummary.trim()) return;
    await addCheckpoint({
      goalId: activeGoal.id,
      summary: cpSummary.trim(),
      nextHandoff: cpHandoff.trim() || cpSummary.trim(),
      source: 'manual',
    });
    setCpSummary('');
    setCpHandoff('');
  };

  return (
    <div className="mx-auto max-w-5xl space-y-4 p-4">
      <div className="sr-only" aria-live="polite">{announcement}</div>

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-surface p-3.5 shadow-card">
        <div className="min-w-0 space-y-0.5">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-[13.5px] font-semibold">Persistent Progress Tracker</h2>
            <Badge tone="neutral">{file}</Badge>
            <Badge tone="neutral">{markdownFile}</Badge>
          </div>
          <p className="text-[12px] text-fg-muted">
            Survives app restarts, `/clear`, quota pauses, and model switches. Only real passing checks or manual sign-off mark items verified.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-line bg-surface-2 px-2.5 py-1 text-[12px] text-fg">
            <input
              type="checkbox"
              checked={keepLocal}
              onChange={(e) => void setKeepLocal(e.target.checked)}
              className="h-4 w-4 rounded border-line bg-surface accent-accent"
            />
            <span>Keep local (.gitignore)</span>
          </label>
          <Button size="sm" variant="primary" icon={Plus} onClick={() => setCreating((v) => !v)}>
            {creating ? 'Close form' : 'New goal'}
          </Button>
        </div>
      </div>

      {error ? (
        <p role="alert" className="rounded-lg border border-danger/40 bg-danger-soft px-3 py-2 text-[12.5px] text-danger">
          <span role="img" aria-label="Error">⚠</span> {error}
        </p>
      ) : null}

      {creating ? (
        <form onSubmit={(e) => void handleCreateGoal(e)} noValidate className="space-y-3 rounded-xl border border-line bg-surface p-4 shadow-card">
          <h3 className="text-[13px] font-semibold">Create a persistent progress goal</h3>
          <div className="space-y-1">
            <label htmlFor={titleId} className="block text-[12px] font-medium text-fg-muted">
              Goal title
            </label>
            <span id={titleHintId} className="block text-[11.5px] text-fg-subtle">
              Example: Migrate payment webhooks to v2 and add regression suite
            </span>
            <Input
              ref={titleInputRef}
              id={titleId}
              value={titleDraft}
              onChange={(e) => setTitleDraft(e.target.value)}
              onBlur={() => setTitleInteracted(true)}
              aria-invalid={showTitleError ? 'true' : 'false'}
              aria-describedby={showTitleError ? `${titleHintId} ${titleErrorId}` : titleHintId}
              placeholder="Goal title"
            />
            {showTitleError ? (
              <p id={titleErrorId} className="text-[12px] text-danger">
                <span role="img" aria-label="Error">⚠</span> {titleError}
              </p>
            ) : null}
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block space-y-1">
              <span className="block text-[12px] font-medium text-fg-muted">Summary</span>
              <Input value={summaryDraft} onChange={(e) => setSummaryDraft(e.target.value)} placeholder="Outcome, scope, or architecture goal" />
            </label>
            <label className="block space-y-1">
              <span className="block text-[12px] font-medium text-fg-muted">Verification command (optional)</span>
              <Input value={verifyDraft} onChange={(e) => setVerifyDraft(e.target.value)} placeholder="npm test" />
            </label>
          </div>

          <label className="block space-y-1">
            <span className="block text-[12px] font-medium text-fg-muted">Initial checklist items (one per line)</span>
            <Textarea
              value={itemsDraft}
              onChange={(e) => setItemsDraft(e.target.value)}
              placeholder={'Define data schemas\nImplement server routes\nAdd integration tests'}
            />
          </label>

          <div className="flex flex-wrap items-center justify-between gap-2">
            {blueprints.length > 0 ? (
              <div className="flex items-center gap-2">
                <Select
                  aria-label="Goal blueprint"
                  value={selectedBlueprintId}
                  onChange={(e) => {
                    const v = e.target.value;
                    setSelectedBlueprintId(v);
                    if (v) void applyBlueprint(v);
                  }}
                  className="w-64"
                >
                  <option value="">Start from installed blueprint…</option>
                  {blueprints.map((bp) => (
                    <option key={bp.id} value={bp.id}>
                      {bp.title}{bp.sourcePackName ? ` (${bp.sourcePackName})` : ''}
                    </option>
                  ))}
                </Select>
              </div>
            ) : (
              <Button size="sm" variant="ghost" icon={Sparkles} onClick={openPacksSettings}>
                Get blueprints from Modular packs
              </Button>
            )}
            <Button type="submit" size="sm" variant="primary" icon={Plus}>
              Save goal
            </Button>
          </div>
        </form>
      ) : null}

      {goals.length === 0 ? (
        <div className="rounded-xl border border-line bg-surface shadow-card">
          <EmptyState
            icon={ShieldCheck}
            title="No persistent goals yet"
            action={
              <div className="flex flex-wrap items-center justify-center gap-2">
                <Button variant="primary" icon={Plus} onClick={() => setCreating(true)}>
                  Create first goal
                </Button>
                {blueprints.length > 0 ? (
                  <Select
                    aria-label="Start from blueprint"
                    value={selectedBlueprintId}
                    onChange={(e) => void applyBlueprint(e.target.value)}
                    className="w-64"
                  >
                    <option value="">Start from blueprint…</option>
                    {blueprints.map((bp) => (
                      <option key={bp.id} value={bp.id}>
                        {bp.title}
                      </option>
                    ))}
                  </Select>
                ) : (
                  <Button variant="ghost" icon={Sparkles} onClick={openPacksSettings}>
                    Browse starter packs
                  </Button>
                )}
              </div>
            }
          >
            Track long-running multi-session work here so Sovereign, workers, CLI `agent-hq run --continue`, and MCP tools share exact verified progress.
          </EmptyState>
        </div>
      ) : activeGoal ? (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-surface p-4 shadow-card">
            <div className="min-w-0 flex-1 space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <Select
                  aria-label="Select goal"
                  value={activeGoal.id}
                  onChange={(e) => void setActiveGoal(e.target.value)}
                  className="max-w-sm font-medium"
                >
                  {goals.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.title} ({g.status})
                    </option>
                  ))}
                </Select>
                <Badge tone={GOAL_TONE[activeGoal.status]}>{activeGoal.status}</Badge>
                <Badge tone="success">{stats.verified}/{stats.total} verified</Badge>
                {stats.blocked > 0 ? <Badge tone="danger">{stats.blocked} blocked</Badge> : null}
              </div>
              {activeGoal.summary ? <p className="text-[12.5px] text-fg-muted">{activeGoal.summary}</p> : null}
              <ProgressBar value={stats.percentVerified} tone={stats.percentVerified === 100 && stats.total > 0 ? 'success' : 'accent'} />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Select
                aria-label="Goal status"
                value={activeGoal.status}
                onChange={(e) => void patchGoal(activeGoal.id, { status: e.target.value })}
                className="w-32"
              >
                {PROGRESS_GOAL_STATUSES.map((s) => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </Select>
              <Button
                size="sm"
                variant="primary"
                icon={Play}
                disabled={isLiveRunning}
                onClick={handleContinueFromCheckpoint}
              >
                Continue from checkpoint
              </Button>
              <Button
                size="sm"
                variant="danger"
                icon={Trash2}
                aria-label="Delete goal"
                onClick={() => void deleteGoal(activeGoal.id)}
              >
                Delete
              </Button>
            </div>
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <Section title={`Checklist (${stats.verified} verified · ${stats.completed} done · ${stats.total} total)`} className="rounded-xl border border-line bg-surface p-3.5 shadow-card">
              <div className="space-y-2">
                {activeGoal.items.length === 0 ? (
                  <p className="text-[12px] text-fg-subtle">No checklist items yet. Add milestones below.</p>
                ) : (
                  activeGoal.items.map((item) => (
                    <div key={item.id} className="flex items-start justify-between gap-2 rounded-lg border border-line bg-surface-2 px-2.5 py-2">
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex items-center gap-1.5">
                          <CheckCircle2 className={`h-3.5 w-3.5 shrink-0 ${item.status === 'verified' ? 'text-success' : 'text-fg-subtle'}`} />
                          <span className="truncate text-[12.5px] font-medium">{item.title}</span>
                        </div>
                        {item.notes ? <p className="text-[11.5px] text-fg-muted">{item.notes}</p> : null}
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <Badge tone={ITEM_TONE[item.status]}>{item.status.replace('_', ' ')}</Badge>
                        <Select
                          aria-label={`Status for ${item.title}`}
                          value={item.status}
                          onChange={(e) => void patchGoal(activeGoal.id, { updateItem: { id: item.id, status: e.target.value } })}
                          className="h-6 w-28 text-[11.5px]"
                        >
                          {PROGRESS_ITEM_STATUSES.map((st) => (
                            <option key={st} value={st}>{st.replace('_', ' ')}</option>
                          ))}
                        </Select>
                        <button
                          type="button"
                          aria-label={`Remove ${item.title}`}
                          onClick={() => void patchGoal(activeGoal.id, { removeItemId: item.id })}
                          className="rounded p-1 text-fg-subtle hover:bg-surface-3 hover:text-danger"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>

              <form onSubmit={(e) => void handleAddItem(e)} className="mt-2 flex gap-2">
                <Input
                  value={newItemTitle}
                  onChange={(e) => setNewItemTitle(e.target.value)}
                  placeholder="Add milestone / checklist item…"
                  aria-label="New checklist item"
                />
                <Button type="submit" size="sm" icon={Plus} disabled={!newItemTitle.trim()}>
                  Add
                </Button>
              </form>
            </Section>

            <div className="space-y-4">
              <Section title="Decisions & Acceptance Criteria" className="rounded-xl border border-line bg-surface p-3.5 shadow-card">
                {activeGoal.decisions.length === 0 && activeGoal.acceptanceCriteria.length === 0 ? (
                  <p className="text-[12px] text-fg-subtle">Pin architecture decisions so later sessions keep them consistent.</p>
                ) : (
                  <ul className="space-y-1 text-[12px] text-fg-muted">
                    {activeGoal.decisions.map((d, idx) => (
                      <li key={`d-${idx}`} className="flex items-start gap-1.5">
                        <Badge tone="accent" className="shrink-0">Decision</Badge>
                        <span>{d}</span>
                      </li>
                    ))}
                    {activeGoal.acceptanceCriteria.map((c, idx) => (
                      <li key={`c-${idx}`} className="flex items-start gap-1.5">
                        <Badge tone="neutral" className="shrink-0">Criteria</Badge>
                        <span>{c}</span>
                      </li>
                    ))}
                  </ul>
                )}
                <form onSubmit={(e) => void handleAddDecision(e)} className="mt-2 flex gap-2">
                  <Input
                    value={newDecision}
                    onChange={(e) => setNewDecision(e.target.value)}
                    placeholder="Lock architectural decision…"
                    aria-label="New architectural decision"
                  />
                  <Button type="submit" size="sm" icon={Plus} disabled={!newDecision.trim()}>
                    Pin
                  </Button>
                </form>
              </Section>

              <Section title={`Checkpoints (${activeGoal.checkpoints.length})`} className="rounded-xl border border-line bg-surface p-3.5 shadow-card">
                <div className="max-h-60 space-y-2 overflow-y-auto">
                  {activeGoal.checkpoints.length === 0 ? (
                    <p className="text-[12px] text-fg-subtle">Checkpoints are recorded automatically after runs or manually via `/checkpoint`.</p>
                  ) : (
                    [...activeGoal.checkpoints].reverse().map((cp) => (
                      <div key={cp.id} className="rounded-lg border border-line bg-surface-2 px-2.5 py-2 text-[12px]">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-medium text-fg">{cp.summary}</span>
                          <div className="flex items-center gap-1.5">
                            <Badge tone="neutral">{cp.source}</Badge>
                            {cp.verification ? (
                              <Badge tone={cp.verification.exitCode === 0 ? 'success' : 'danger'}>
                                exit {cp.verification.exitCode ?? 'null'}
                              </Badge>
                            ) : null}
                          </div>
                        </div>
                        <p className="mt-0.5 text-[11.5px] text-fg-muted">Next handoff: {cp.nextHandoff}</p>
                        <p className="mt-0.5 text-[11px] text-fg-subtle">{new Date(cp.timestamp).toLocaleString()}</p>
                      </div>
                    ))
                  )}
                </div>
                <form onSubmit={(e) => void handleAddCheckpoint(e)} className="mt-2 space-y-2 border-t border-line pt-2">
                  <Input
                    value={cpSummary}
                    onChange={(e) => setCpSummary(e.target.value)}
                    placeholder="Checkpoint summary…"
                    aria-label="Checkpoint summary"
                  />
                  <div className="flex gap-2">
                    <Input
                      value={cpHandoff}
                      onChange={(e) => setCpHandoff(e.target.value)}
                      placeholder="Next handoff instruction (optional)…"
                      aria-label="Next handoff instruction"
                    />
                    <Button type="submit" size="sm" icon={BookmarkPlus} disabled={!cpSummary.trim()}>
                      Save checkpoint
                    </Button>
                  </div>
                </form>
              </Section>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
