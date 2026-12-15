import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, ArrowUp, Brain, FileDiff, ImagePlus, Paperclip, Sparkles, Square, Trash2, WifiOff, X } from 'lucide-react';
import { useAgentStore, resolveAgentModel } from '@/store/useAgentStore';
import { useConnectionsStore, isModelAvailable } from '@/store/useConnectionsStore';
import { useWorkspaceStore } from '@/store/useWorkspaceStore';
import { approveAndRun, cancelPendingChatRetry, checkNetworkNow, resumeRun, routePlanModels, sendToOrchestrator, stopChat, stopRun, updatePlan } from '@/engine/liveOrchestrator';
import { stripThinking } from '@/engine/orchestratorParsing';
import type { ChatImageAttachment, Complexity, CustomChatCommand, ManagerChatMessage, ModelSource, OrchestratorMode, OrchestratorPlan, PlanTask, TeamStrategy } from '@/types';
import { Badge, Button, EmptyState, IconButton, Input, ProgressBar, Select, Tabs } from '@/components/ui/primitives';
import { ModelSelect, fmtTokens, modelLabel } from '@/components/ui/helpers';
import { ApprovalModeSelect } from '@/components/shell/ApprovalMode';
import { useRouting } from '@/components/models/useRouting';
import { COMPLEXITIES, COMPLEXITY_LABEL, SOURCE_HINT, SOURCE_LABEL, isGroupRef, taskComplexity } from '@/engine/modelRouting';
import { cn } from '@/utils/cn';
import { formatImageSize, prepareImageAttachments } from '@/utils/imageAttachments';
import { openWorkspaceBottomTab } from '@/utils/terminalActions';
import { Markdown } from './Markdown';
import { ChatInput } from './ChatInput';
import { RunRecoveryBanner } from './RunRecoveryBanner';
import { parseChatCommand } from '@/engine/chatCommands';

const STARTER_PROMPTS = [
  'Explain this codebase architecture',
  'Plan a new feature with tests',
  '/progress',
];

/** Local commands such as /help, /stop or /model work without a current model; prompts sent to an agent do need one. */
function draftNeedsModel(text: string, customCommands: CustomChatCommand[]): boolean {
  const command = parseChatCommand(text, customCommands);
  if (!command) return true;
  if (customCommands.some((cmd) => cmd.name === command.name)) return true;
  return ['ask', 'plan', 'build', 'btw', 'consult'].includes(command.name) && Boolean(command.rest) || command.name === 'continue';
}

const SOURCE_TONE: Record<ModelSource, 'neutral' | 'accent' | 'success' | 'warning'> = {
  you: 'accent',
  agent: 'neutral',
  locked: 'warning',
  sovereign: 'accent',
  preferred: 'neutral',
  auto: 'success',
};

/** Who chose a task's model, with Sovereign's reason in the tooltip. */
function SourceBadge({ task }: { task: PlanTask }) {
  const source = task.modelSource ?? (task.model ? 'sovereign' : 'agent');
  const via = isGroupRef(task.model) ? ' · via Magpie' : '';
  const title = `${SOURCE_HINT[source]}${task.modelReason ? ` ${task.modelReason}` : ''}${via ? ' Magpie picks the account with room left.' : ''}`;
  return (
    <Badge tone={SOURCE_TONE[source]} title={title} className="shrink-0">
      {SOURCE_LABEL[source]}
      {via}
    </Badge>
  );
}

const MODES: Array<{ id: OrchestratorMode; label: string; hint: string }> = [
  { id: 'ask', label: 'Ask', hint: 'Discuss and inspect. Never starts work or changes files.' },
  { id: 'plan', label: 'Plan', hint: 'Sovereign proposes tasks and agents. You review before anything runs.' },
  { id: 'build', label: 'Build', hint: 'Sovereign proposes a plan; approving it runs the agents.' },
];

function PlanCard({ message, projectFiles }: { message: ManagerChatMessage; projectFiles: Set<string> }) {
  const plan = message.plan as OrchestratorPlan;
  const agents = useAgentStore((s) => s.agents);
  const openFile = useWorkspaceStore((s) => s.openFile);
  const running = useAgentStore((s) => s.isLiveRunning || s.isSimulating);
  const [error, setError] = useState<string | null>(null);
  const editable = plan.status === 'proposed';
  const routing = useRouting();

  const setAgent = (taskId: string, agentId: string) =>
    updatePlan(message.id, { ...plan, tasks: plan.tasks.map((t) => (t.id === taskId ? { ...t, agentId } : t)) });
  const setTaskModel = (taskId: string, model: string) =>
    updatePlan(
      message.id,
      model
        ? { ...plan, tasks: plan.tasks.map((t) => (t.id === taskId ? { ...t, model, modelSource: 'you' as const, modelReason: undefined } : t)) }
        : routePlanModels({ ...plan, tasks: plan.tasks.map((t) => (t.id === taskId ? { ...t, model: undefined, modelSource: undefined, modelReason: undefined } : t)) })
    );
  const setComplexity = (taskId: string, complexity: Complexity) =>
    updatePlan(
      message.id,
      routePlanModels({
        ...plan,
        tasks: plan.tasks.map((t) => (t.id === taskId ? { ...t, complexity, ...(t.modelSource === 'you' ? {} : { model: undefined, modelSource: undefined, modelReason: undefined }) } : t)),
      })
    );
  const newAgents = plan.newAgents ?? [];
  const setNewAgentModel = (key: string, model: string) =>
    updatePlan(message.id, { ...plan, newAgents: newAgents.map((n) => (n.key === key ? { ...n, model: model || undefined } : n)) });
  const dropNewAgent = (key: string) => {
    const dropped = newAgents.find((n) => n.key === key);
    const fallback = Object.values(agents).find((a) => a.role === dropped?.role && !a.internship?.isIntern)?.id ?? 'agent-manager';
    updatePlan(message.id, {
      ...plan,
      newAgents: newAgents.filter((n) => n.key !== key),
      tasks: plan.tasks.map((t) => (t.agentId === key ? { ...t, agentId: fallback } : t)),
    });
  };
  const removeTask = (taskId: string) =>
    updatePlan(message.id, {
      ...plan,
      tasks: plan.tasks.filter((t) => t.id !== taskId).map((t) => ({ ...t, dependsOn: t.dependsOn.filter((d) => d !== taskId) })),
    });

  const run = async () => {
    setError(null);
    try {
      await approveAndRun(message.id);
    } catch (err) {
      setError((err as Error).message);
    }
  };

  return (
    <div className="mt-2 overflow-hidden rounded-xl border border-line bg-surface-2 shadow-card">
      <div className="border-b border-line px-3 py-2">
        <div className="flex items-center justify-between gap-2">
          <span className="min-w-0 truncate text-[12px] font-semibold">Proposed plan · {plan.tasks.length} {plan.tasks.length === 1 ? 'task' : 'tasks'}</span>
          <Badge className="shrink-0" tone={plan.status === 'executed' ? 'success' : plan.status === 'discarded' ? 'neutral' : 'accent'}>{plan.status}</Badge>
        </div>
        {plan.summary ? (
          <div className="mt-1 text-[12px] text-fg-muted">
            <Markdown text={plan.summary} projectFiles={projectFiles} onOpenFile={(p) => void openFile(p)} />
          </div>
        ) : null}
        {editable ? <p className="mt-1 text-[11.5px] text-fg-subtle">Each model shows who chose it: Auto, your Preferred or Locked setup, Sovereign (hover for its reason) or You. Change any task&apos;s Complexity or Model before approving; your change wins.</p> : null}
      </div>
      {newAgents.length ? (
        <div className="border-b border-line bg-accent-soft/40 px-3 py-2">
          <div className="mb-1.5 truncate text-[12px] font-semibold">Sovereign is adding {newAgents.length === 1 ? 'an agent' : `${newAgents.length} agents`} to the team</div>
          <ul className="space-y-1.5">
            {newAgents.map((n) => {
              const mentor = n.junior ? (n.mentor ? agents[n.mentor]?.name ?? newAgents.find((m) => m.key === n.mentor)?.name : undefined) : undefined;
              return (
              <li key={n.key} className="rounded-lg border border-line bg-surface px-2 py-1.5" data-testid="new-agent">
                <div className="flex items-start gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex min-w-0 items-center gap-1 whitespace-nowrap text-[12.5px] font-medium"><span className="min-w-0 truncate">{n.name} <span className="font-normal text-fg-muted">· {n.title}</span></span> {n.junior ? <Badge tone="accent" className="shrink-0">junior</Badge> : <Badge className="shrink-0">{n.role}</Badge>}</div>
                    {n.junior ? <p className="truncate text-[11.5px] text-fg-muted">Reports to {mentor ?? 'the best-matching senior'} (N+1 review)</p> : null}
                    {n.reason ? <p className="text-[11.5px] text-fg-muted">{n.reason}</p> : null}
                  </div>
                  {editable ? <IconButton icon={X} label={`Don't add ${n.name}`} size="sm" onClick={() => dropNewAgent(n.key)} /> : null}
                </div>
                <div className="mt-1 flex items-center gap-2">
                  <span className="shrink-0 text-[11px] text-fg-subtle">Model</span>
                  <ModelSelect value={n.model ?? ''} onChange={(ref) => setNewAgentModel(n.key, ref)} emptyLabel={`${n.junior ? 'Junior' : n.role} default`} disabled={!editable} className="h-6 flex-1" aria-label={`Model for ${n.name}`} only={routing.scope === 'sovereign' ? routing.refs : undefined} />
                </div>
              </li>
              );
            })}
          </ul>
          {editable ? <p className="mt-1 text-[11px] text-fg-subtle">They join the team when the plan runs and keep learning on later tasks. Nothing to edit; remove one only if you want its tasks given to an existing agent.</p> : null}
        </div>
      ) : null}
      <ol className="divide-y divide-line">
        {plan.tasks.map((t, i) => (
          <li key={t.id} className="space-y-1 px-3 py-2">
            <div className="flex items-start gap-2">
              <span className="mt-0.5 font-mono text-[11px] text-fg-subtle">{i + 1}</span>
              <div className="min-w-0 flex-1">
                <div className="truncate text-[12.5px] font-medium">{t.title}</div>
                <div className="text-[12px] text-fg-muted">
                  <Markdown text={t.description} projectFiles={projectFiles} onOpenFile={(p) => void openFile(p)} />
                </div>
              </div>
              {editable ? <IconButton icon={X} label={`Remove task ${t.title}`} size="sm" onClick={() => removeTask(t.id)} /> : null}
            </div>
            <div className="flex flex-wrap items-center gap-2 pl-4 text-[11.5px] text-fg-subtle">
              <Badge>{t.stage}</Badge>
              <Badge tone={t.priority === 'critical' || t.priority === 'high' ? 'warning' : 'neutral'}>{t.priority}</Badge>
              {t.dependsOn.length ? <span className="whitespace-nowrap">after {t.dependsOn.join(', ')}</span> : null}
              <Select
                aria-label={`Complexity for ${t.title}`}
                value={taskComplexity(t, Boolean(agents[t.agentId]?.internship?.isIntern) || Boolean(newAgents.find((n) => n.key === t.agentId)?.junior))}
                disabled={!editable}
                onChange={(e) => setComplexity(t.id, e.target.value as Complexity)}
                className="h-6 w-28"
              >
                {COMPLEXITIES.map((c) => (
                  <option key={c} value={c}>{COMPLEXITY_LABEL[c]}</option>
                ))}
              </Select>
              <Select
                aria-label={`Agent for ${t.title}`}
                value={t.agentId}
                disabled={!editable}
                onChange={(e) => setAgent(t.id, e.target.value)}
                className="ml-auto h-6 w-40"
              >
                {newAgents.length ? (
                  <optgroup label="New for this plan">
                    {newAgents.map((n) => (
                      <option key={n.key} value={n.key}>{n.name} · {n.title}</option>
                    ))}
                  </optgroup>
                ) : null}
                {Object.values(agents).map((a) => (
                  <option key={a.id} value={a.id}>{a.name} · {a.title}</option>
                ))}
              </Select>
              <ModelSelect value={t.model ?? ''} onChange={(ref) => setTaskModel(t.id, ref)} emptyLabel="Agent's model" disabled={!editable} className="h-6 w-44" aria-label={`Model for ${t.title}`} only={routing.scope === 'sovereign' ? routing.refs : undefined} />
              <SourceBadge task={t} />
            </div>
            {t.modelSource === 'sovereign' && t.modelReason ? <p className="truncate pl-4 text-[11.5px] text-fg-subtle" title={t.modelReason}>Sovereign: {t.modelReason}</p> : null}
          </li>
        ))}
      </ol>
      {editable ? (
        <div className="flex items-center justify-between gap-2 border-t border-line px-3 py-2">
          <span className="min-w-0 truncate text-[11.5px] text-fg-subtle">{running ? 'Another run is in progress.' : 'Nothing runs until you approve.'}</span>
          <div className="flex shrink-0 gap-2">
            <Button size="sm" onClick={() => updatePlan(message.id, { ...plan, status: 'discarded' })}>Discard</Button>
            <Button size="sm" variant="primary" disabled={running || plan.tasks.length === 0} onClick={() => void run()}>{'Approve & run'}</Button>
          </div>
        </div>
      ) : null}
      {error ? <p className="border-t border-line px-3 py-2 text-[12px] text-danger" role="alert">{error}</p> : null}
    </div>
  );
}

function Message({
  message,
  projectFiles,
  onInspectImage,
}: {
  message: ManagerChatMessage;
  projectFiles: Set<string>;
  onInspectImage?: (img: ChatImageAttachment) => void;
}) {
  const providers = useConnectionsStore((s) => s.providers);
  const openFile = useWorkspaceStore((s) => s.openFile);
  if (message.sender === 'system') {
    if (message.text.includes('\n')) {
      return <div data-testid="chat-system-note" className="whitespace-pre-line break-words rounded-xl border border-line bg-surface-2 px-3 py-2 text-left text-[11.5px] leading-relaxed text-fg-muted">{message.text}</div>;
    }
    return <div data-testid="chat-system-note" className="px-1 text-center text-[11.5px] text-fg-subtle">{message.text}</div>;
  }
  if (message.sender === 'user') {
    return (
      <div className="flex justify-end">
        <div className="max-w-[88%] rounded-2xl rounded-br-md border border-accent/20 bg-accent-soft px-3.5 py-2 text-[13px] shadow-card">
          {message.attachedImages?.length ? (
            <div className="mb-2 flex flex-wrap gap-1.5">
              {message.attachedImages.map((img) =>
                img.data ? (
                  <button
                    key={img.id}
                    type="button"
                    onClick={() => onInspectImage?.(img)}
                    title={`Inspect ${img.name} (${formatImageSize(img.sizeBytes)})`}
                    className="group relative overflow-hidden rounded-lg border border-accent/30 bg-surface"
                  >
                    <img
                      src={`data:${img.mimeType};base64,${img.data}`}
                      alt={img.name}
                      className="h-20 w-24 object-cover transition-transform group-hover:scale-105"
                    />
                  </button>
                ) : (
                  <Badge key={img.id}>{img.name} · {formatImageSize(img.sizeBytes)}</Badge>
                ),
              )}
            </div>
          ) : null}
          {message.text ? <Markdown text={message.text} projectFiles={projectFiles} onOpenFile={(p) => void openFile(p)} className="prose-chat-user" /> : null}
          {message.sideQuestion || message.attachedFiles?.length ? (
            <div className="mt-1 flex flex-wrap gap-1">
              {message.sideQuestion ? <Badge>side question</Badge> : null}
              {message.attachedFiles?.map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => void openFile(f)}
                  title={`Open ${f}`}
                  className="inline-flex max-w-full items-center truncate rounded-md border border-accent/30 bg-surface/80 px-1.5 py-0.5 font-mono text-[11px] text-accent hover:border-accent hover:bg-surface"
                >
                  {f}
                </button>
              ))}
            </div>
          ) : null}
        </div>
      </div>
    );
  }
  const text = stripThinking(message.text);
  const showText = !message.plan || message.planError;
  return (
    <div className="space-y-1">
      <div className="flex items-center gap-2 text-[11.5px] text-fg-subtle">
        <span className="font-semibold text-fg-muted">{message.speakerName ?? 'Sovereign'}</span>
        {message.sideQuestion ? <Badge>btw</Badge> : null}
        {message.speakerId && message.speakerId !== 'agent-manager' && !message.sideQuestion ? <Badge tone="accent">consult</Badge> : null}
        {message.mode && !message.sideQuestion ? <span>{message.mode}</span> : null}
        {message.model ? <span className="min-w-0 truncate font-mono">{modelLabel(providers, message.model)}</span> : null}
      </div>
      {showText && text ? <Markdown text={text} projectFiles={projectFiles} onOpenFile={(p) => void openFile(p)} /> : null}
      {message.streaming && !text ? <p className="text-[12.5px] text-fg-subtle">Thinking…</p> : null}
      {message.pendingRetry ? (
        <p className="flex items-start gap-1.5 text-[12px] text-warning" role="status">
          <WifiOff className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          Waiting for internet connection — will retry automatically when online.
        </p>
      ) : null}
      {message.planError ? <p className="text-[12px] text-warning">{message.planError}</p> : null}
      {message.error ? <p className="flex items-start gap-1.5 text-[12.5px] text-danger" role="alert"><AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />{message.error}</p> : null}
      {message.plan ? <PlanCard message={message} projectFiles={projectFiles} /> : null}
      {!message.streaming && message.usage ? (
        <p className="text-[11px] text-fg-subtle">
          {message.usage.totalTokens !== undefined ? `${fmtTokens(message.usage.totalTokens)} tokens` : null}
          {message.latencyMs ? ` · ${(message.latencyMs / 1000).toFixed(1)}s` : null}
        </p>
      ) : null}
    </div>
  );
}

function AttachPicker({ onPick }: { onPick: (path: string) => void }) {
  const tree = useWorkspaceStore((s) => s.tree);
  const activePath = useWorkspaceStore((s) => s.activePath);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const rootRef = useRef<HTMLDivElement>(null);
  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    return tree.filter((f) => f.type === 'file' && (!q || f.path.toLowerCase().includes(q))).slice(0, 8);
  }, [tree, query]);
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('keydown', escape);
    };
  }, [open]);
  return (
    <div
      ref={rootRef}
      className="relative"
      onBlur={(event) => {
        if (open && !event.currentTarget.contains(event.relatedTarget as Node | null)) setOpen(false);
      }}
    >
      <IconButton icon={Paperclip} label="Attach a project file" active={open} onClick={() => setOpen((o) => !o)} />
      {open ? (
        <div className="absolute bottom-9 left-0 z-20 w-72 rounded-xl border border-line-strong bg-surface p-1.5 shadow-pop">
          {activePath ? (
            <button type="button" className="mb-1 w-full rounded px-2 py-1 text-left text-[12px] text-accent hover:bg-surface-2" onClick={() => { onPick(activePath); setOpen(false); }}>
              Attach open file: {activePath.split('/').pop()}
            </button>
          ) : null}
          <Input autoFocus value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search project files" aria-label="Search files to attach" className="h-6" onKeyDown={(e) => e.key === 'Escape' && setOpen(false)} />
          <div className="mt-1 max-h-40 overflow-y-auto">
            {results.map((f) => (
              <button key={f.path} type="button" className="block w-full truncate rounded px-2 py-1 text-left font-mono text-[11.5px] hover:bg-surface-2" onClick={() => { onPick(f.path); setOpen(false); setQuery(''); }}>
                {f.path}
              </button>
            ))}
            {results.length === 0 ? <p className="px-2 py-1 text-[11.5px] text-fg-subtle">No files</p> : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}

const isAutoLearnActivity = (entry: { kind: string; text: string }) =>
  entry.kind === 'learning' && /^Auto-(?:created|learned)/.test(entry.text);

export function ChatPanel({ variant = 'sidebar' }: { variant?: 'main' | 'sidebar' }) {
  const isMain = variant === 'main';
  const messages = useAgentStore((s) => s.managerChatMessages);
  const activity = useAgentStore((s) => s.activity);
  const mode = useAgentStore((s) => s.orchestratorMode);
  const setMode = useAgentStore((s) => s.setOrchestratorMode);
  const teamStrategy = useAgentStore((s) => s.teamStrategy);
  const setTeamStrategy = useAgentStore((s) => s.setTeamStrategy);
  const sovereign = useAgentStore((s) => s.agents['agent-manager']);
  const roleDefaults = useAgentStore((s) => s.roleDefaults);
  const reassign = useAgentStore((s) => s.reassignModel);
  const clearChat = useAgentStore((s) => s.clearChat);
  const mission = useAgentStore((s) => s.activeMission);
  const liveRunning = useAgentStore((s) => s.isLiveRunning);
  const pendingChatRetry = useAgentStore((s) => s.pendingChatRetry);
  const customCommands = useAgentStore((s) => s.customCommands);
  const setView = useAgentStore((s) => s.setActiveView);
  const providers = useConnectionsStore((s) => s.providers);
  const loaded = useConnectionsStore((s) => s.loaded);
  const tree = useWorkspaceStore((s) => s.tree);
  const openFile = useWorkspaceStore((s) => s.openFile);
  const showDiff = useWorkspaceStore((s) => s.showDiff);
  const draft = useAgentStore((s) => s.chatDraft);
  const setDraft = useAgentStore((s) => s.setChatDraft);
  const attachments = useAgentStore((s) => s.chatAttachments);
  const setAttachments = useAgentStore((s) => s.setChatAttachments);
  const chatImages = useAgentStore((s) => s.chatImages);
  const setChatImages = useAgentStore((s) => s.setChatImages);
  const [imageError, setImageError] = useState<string | null>(null);
  const [draggingImages, setDraggingImages] = useState(false);
  const [lightboxImage, setLightboxImage] = useState<ChatImageAttachment | null>(null);
  const [dismissedAutoLearnId, setDismissedAutoLearnId] = useState<string | null>(
    () => useAgentStore.getState().activity.filter(isAutoLearnActivity).at(-1)?.id ?? null,
  );
  const imageInputRef = useRef<HTMLInputElement>(null);
  const lightboxRef = useRef<HTMLDialogElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const stick = useRef(true);

  const autoLearnNotice = useMemo(() => {
    const autoEvents = activity.filter(isAutoLearnActivity);
    const latest = autoEvents.at(-1);
    if (!latest || latest.id === dismissedAutoLearnId) return null;
    const dismissedIdx = dismissedAutoLearnId ? autoEvents.findIndex((e) => e.id === dismissedAutoLearnId) : -1;
    const recent = autoEvents
      .slice(dismissedIdx + 1)
      .filter((e) => latest.timestamp - e.timestamp <= 2_000);
    if (!recent.length) return null;
    const created = recent.filter((e) => e.text.startsWith('Auto-created'));
    const learned = recent.filter((e) => e.text.startsWith('Auto-learned'));
    const parts: string[] = [];
    if (created.length) parts.push(created.map((e) => e.text).join(' · '));
    if (learned.length === 1) {
      parts.push(learned[0].text);
    } else if (learned.length > 1) {
      const total = learned.reduce((sum, e) => {
        const m = /^Auto-learned (\d+) lessons\b/.exec(e.text);
        return sum + (m ? Number(m[1]) : 1);
      }, 0);
      parts.push(`Auto-learned ${total} lessons`);
    }
    return parts.length ? { id: latest.id, text: parts.join(' · ') } : null;
  }, [activity, dismissedAutoLearnId]);

  const handleClearChat = () => {
    const latest = activity.filter(isAutoLearnActivity).at(-1);
    if (latest) setDismissedAutoLearnId(latest.id);
    clearChat();
  };

  const projectFiles = useMemo(() => new Set(tree.filter((e) => e.type === 'file').map((e) => e.path)), [tree]);
  const proposals = mission?.proposedChanges ?? [];
  const pendingProposals = useMemo(() => proposals.filter((p) => p.status === 'pending'), [proposals]);
  const uniqueProposalFiles = useMemo(() => {
    const byPath = new Map<string, (typeof proposals)[number]>();
    for (const p of proposals) byPath.set(p.path, p);
    return Array.from(byPath.values());
  }, [proposals]);

  const model = resolveAgentModel(sovereign, roleDefaults);
  const modelOk = isModelAvailable(providers, model);
  const streaming = messages.some((m) => m.streaming);
  const hint = MODES.find((m) => m.id === mode)?.hint;
  const live = mission?.source === 'live' ? mission : null;
  const done = live ? live.tasks.filter((t) => t.status === 'completed').length : 0;

  useEffect(() => {
    const el = listRef.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [messages]);

  useEffect(() => {
    const el = listRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      if (stick.current) el.scrollTop = el.scrollHeight;
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const openLightbox = (img: ChatImageAttachment) => {
    setLightboxImage(img);
    requestAnimationFrame(() => {
      const dialog = lightboxRef.current;
      if (dialog && !dialog.open) dialog.showModal();
    });
  };

  const closeLightbox = () => {
    lightboxRef.current?.close();
    setLightboxImage(null);
  };

  const addImageFiles = async (files: File[]) => {
    if (!files.length) return;
    setImageError(null);
    const currentCount = useAgentStore.getState().chatImages.length;
    const { added, errors } = await prepareImageAttachments(files, currentCount);
    if (added.length) {
      setChatImages((prev) => [...prev, ...added]);
    }
    if (errors.length) {
      setImageError(errors[0]);
    }
  };

  const rawTrimmed = draft.trim();
  const hasComposerContent = Boolean(rawTrimmed || chatImages.length > 0);
  const requiresModel = rawTrimmed ? draftNeedsModel(rawTrimmed, customCommands) : true;
  const canSend = hasComposerContent && (!requiresModel || modelOk);

  const send = () => {
    const raw = draft.trim();
    const images = chatImages;
    if (!raw && !images.length) return;
    const text = raw || (images.length === 1 ? 'Analyze the attached image.' : 'Analyze the attached images.');
    if ((raw ? draftNeedsModel(raw, customCommands) : true) && (streaming || !modelOk)) return;
    setDraft('');
    const files = attachments;
    setAttachments([]);
    setChatImages([]);
    setImageError(null);
    stick.current = true;
    void sendToOrchestrator(text, files, { images });
  };

  const inspectProposal = (p: (typeof proposals)[number]) => {
    if (projectFiles.has(p.path)) {
      showDiff({ path: p.path, content: p.content, label: 'agent proposal' });
      void openFile(p.path, { preserveMode: true });
    } else {
      openWorkspaceBottomTab('changes', false);
    }
  };

  return (
    <div className={cn('flex h-full min-w-0 flex-col', isMain ? 'bg-canvas' : 'bg-surface')}>
      {isMain ? (
        <div className="flex shrink-0 flex-wrap items-center gap-x-2.5 gap-y-1.5 border-b border-line bg-surface/80 px-4 py-1.5">
          <Tabs<OrchestratorMode> label="Orchestrator mode" value={mode} onChange={setMode} items={MODES.map((m) => ({ id: m.id, label: m.label }))} />
          <div className="flex min-w-[170px] max-w-[260px] flex-1 items-center gap-1.5">
            <span className="shrink-0 whitespace-nowrap text-[11.5px] text-fg-subtle">Model</span>
            <ModelSelect value={model} onChange={(ref) => reassign('agent-manager', ref)} emptyLabel="Choose a model" className="h-6 min-w-0 flex-1" aria-label="Sovereign model" />
          </div>
          {mode !== 'ask' ? (
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <Select value={teamStrategy} onChange={(e) => setTeamStrategy(e.target.value as TeamStrategy)} aria-label="Team strategy" className="h-6 w-48 max-w-full">
                <option value="adaptive">Sovereign designs the team for this project</option>
                <option value="fixed">Only use my existing agents</option>
              </Select>
              <ApprovalModeSelect className="h-6 w-36 shrink-0" />
            </div>
          ) : null}
          <div className="ml-auto shrink-0">
            <IconButton icon={Trash2} label="Clear conversation" size="sm" disabled={messages.length === 0 || streaming} onClick={handleClearChat} />
          </div>
        </div>
      ) : (
        <>
          <div className="flex h-8 shrink-0 items-center justify-between gap-2 border-b border-line px-1.5">
            <Tabs<OrchestratorMode> label="Orchestrator mode" value={mode} onChange={setMode} items={MODES.map((m) => ({ id: m.id, label: m.label }))} />
            <IconButton icon={Trash2} label="Clear conversation" size="sm" disabled={messages.length === 0 || streaming} onClick={handleClearChat} />
          </div>
          <div className="flex shrink-0 items-center gap-2 border-b border-line px-3 py-1.5">
            <span className="shrink-0 whitespace-nowrap text-[11.5px] text-fg-subtle">Sovereign model</span>
            <ModelSelect value={model} onChange={(ref) => reassign('agent-manager', ref)} emptyLabel="Choose a model" className="h-6 flex-1" aria-label="Sovereign model" />
          </div>
          {mode !== 'ask' ? (
            <div className="flex shrink-0 items-center gap-2 border-b border-line px-3 py-1.5">
              <span className="shrink-0 whitespace-nowrap text-[11.5px] text-fg-subtle">Team</span>
              <Select value={teamStrategy} onChange={(e) => setTeamStrategy(e.target.value as TeamStrategy)} aria-label="Team strategy" className="h-6 flex-1">
                <option value="adaptive">Sovereign designs the team for this project</option>
                <option value="fixed">Only use my existing agents</option>
              </Select>
            </div>
          ) : null}
          {mode !== 'ask' ? (
            <div className="flex shrink-0 items-center gap-2 border-b border-line px-3 py-1.5">
              <span className="shrink-0 whitespace-nowrap text-[11.5px] text-fg-subtle">Approval</span>
              <ApprovalModeSelect className="h-6 flex-1" />
            </div>
          ) : null}
        </>
      )}
      {live && (liveRunning || live.status === 'paused' || live.status === 'failed' || live.status === 'cancelled') ? (
        <div className="shrink-0 border-b border-line bg-surface-2 px-4 py-1.5">
          <div className={cn('space-y-1', isMain && 'mx-auto w-full max-w-3xl')}>
            <div className="flex items-center justify-between gap-2 text-[12px]">
              <span className="min-w-0 truncate">{live.title}</span>
              <span className="shrink-0 text-fg-muted">{done}/{live.tasks.length} · {live.status}</span>
            </div>
            <ProgressBar value={live.tasks.length ? (done / live.tasks.length) * 100 : 0} />
            <RunRecoveryBanner mission={live} />
            <div className="flex flex-wrap gap-2">
              {liveRunning ? <Button size="sm" variant="danger" icon={Square} onClick={stopRun}>Stop run</Button> : null}
              {!liveRunning && (live.status === 'cancelled' || live.status === 'failed' || live.status === 'paused') ? <Button size="sm" onClick={() => void resumeRun()}>Resume run</Button> : null}
              <Button size="sm" variant="ghost" onClick={() => setView('tasks')}>Open tasks</Button>
            </div>
          </div>
        </div>
      ) : null}
      <div
        ref={listRef}
        onScroll={(e) => {
          const el = e.currentTarget;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
        }}
        className={cn('min-h-0 flex-1 overflow-y-auto', isMain ? 'px-5 py-4' : 'px-3 py-3')}
        aria-live="polite"
      >
        <div className={cn(isMain ? 'mx-auto w-full max-w-3xl space-y-4' : 'space-y-3')}>
          {messages.length === 0 ? (
            <div className="space-y-3">
              <EmptyState title="Talk to Sovereign">
                Describe what you want built or changed. Use Ask to discuss, Plan to get a task breakdown with agent assignments, and approve it to run. Click any file path or diff to inspect it {isMain ? 'on the right' : 'in the editor'}.
              </EmptyState>
              {isMain ? (
                <div className="flex flex-wrap items-center justify-center gap-2">
                  {STARTER_PROMPTS.map((prompt) => (
                    <button
                      key={prompt}
                      type="button"
                      onClick={() => {
                        setDraft(prompt);
                        requestAnimationFrame(() => document.getElementById('orchestrator-input')?.focus());
                      }}
                      className="inline-flex max-w-full items-center gap-1.5 whitespace-nowrap rounded-full border border-line bg-surface px-3 py-1 text-[12px] text-fg-muted shadow-card transition-colors hover:border-accent/50 hover:text-fg"
                    >
                      <Sparkles className="h-3 w-3 shrink-0 text-accent" />
                      <span className="truncate">{prompt}</span>
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}
          {messages.map((m) => <Message key={m.id} message={m} projectFiles={projectFiles} onInspectImage={openLightbox} />)}
        </div>
      </div>
      {isMain && uniqueProposalFiles.length > 0 ? (
        <div className="max-h-24 shrink-0 overflow-y-auto border-t border-line bg-surface/60 px-5 py-2">
          <div className="mx-auto flex w-full max-w-3xl flex-wrap items-center gap-1.5">
            <span className="flex shrink-0 items-center gap-1 text-[11.5px] font-medium text-fg-muted">
              <FileDiff className="h-3.5 w-3.5 text-accent" />
              Changed files
            </span>
            {uniqueProposalFiles.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => inspectProposal(p)}
                title={`Inspect ${p.path} (${p.status})`}
                className="inline-flex max-w-[220px] items-center gap-1.5 rounded-md border border-line bg-surface px-2 py-0.5 font-mono text-[11.5px] text-fg hover:border-accent/60 hover:text-accent"
              >
                <span
                  aria-hidden
                  className={cn(
                    'h-1.5 w-1.5 shrink-0 rounded-full',
                    p.status === 'pending' ? 'bg-warning' : p.status === 'applied' ? 'bg-success' : 'bg-fg-subtle',
                  )}
                />
                <span className="min-w-0 truncate">{p.path}</span>
              </button>
            ))}
            <div className="ml-auto shrink-0">
              <Button size="sm" onClick={() => openWorkspaceBottomTab('changes', false)}>
                Review changes{pendingProposals.length ? ` (${pendingProposals.length})` : ''}
              </Button>
            </div>
          </div>
        </div>
      ) : null}
      <div className={cn('shrink-0', isMain ? 'px-5 pb-3.5 pt-1.5' : 'border-t border-line p-2')}>
        <div className={cn(isMain && 'mx-auto w-full max-w-3xl')}>
          {loaded && !modelOk ? (
            <div className="mb-2 flex items-center gap-2 rounded-md border border-warning/30 bg-warning-soft px-2 py-1.5 text-[12px] text-warning">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              <span className="min-w-0 flex-1 truncate">{model ? 'The selected model is not available.' : 'Pick a model for Sovereign to start.'}</span>
              <Button size="sm" onClick={() => setView('connections')}>Connections</Button>
            </div>
          ) : null}
          {pendingChatRetry ? (
            <div data-testid="chat-offline-retry" className="mb-2 flex flex-wrap items-center gap-2 rounded-md border border-warning/35 bg-warning-soft px-2.5 py-1.5 text-[12px] text-warning" role="status">
              <WifiOff className="h-3.5 w-3.5 shrink-0" />
              <span className="min-w-0 flex-1">Connection lost — waiting for internet to resend your message…</span>
              <div className="flex shrink-0 items-center gap-1.5">
                <Button size="sm" onClick={() => void checkNetworkNow()}>Check now</Button>
                <Button size="sm" variant="ghost" onClick={() => cancelPendingChatRetry()}>Cancel</Button>
              </div>
            </div>
          ) : null}
          {autoLearnNotice ? (
            <div data-testid="chat-auto-learning-notice" className="mb-2 flex items-center gap-2 rounded-md border border-accent/25 bg-accent-soft/60 px-2.5 py-1 text-[11.5px] text-fg" role="status">
              <Brain className="h-3.5 w-3.5 shrink-0 text-accent" />
              <span className="min-w-0 flex-1 truncate">{autoLearnNotice.text}</span>
              <button type="button" onClick={() => setView('growth')} className="shrink-0 font-medium text-accent hover:underline">
                Growth
              </button>
              <button type="button" aria-label="Dismiss auto-learning notice" onClick={() => setDismissedAutoLearnId(autoLearnNotice.id)} className="shrink-0 text-fg-subtle hover:text-fg">
                <X className="h-3 w-3" />
              </button>
            </div>
          ) : null}
          {imageError ? (
            <div className="mb-1.5 flex items-center gap-2 rounded-md border border-danger/30 bg-danger-soft px-2 py-1 text-[11.5px] text-danger" role="alert">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              <span className="min-w-0 flex-1 truncate">{imageError}</span>
              <button type="button" aria-label="Dismiss image error" onClick={() => setImageError(null)} className="shrink-0"><X className="h-3 w-3" /></button>
            </div>
          ) : null}
          {attachments.length ? (
            <div className="mb-1.5 flex flex-wrap gap-1">
              {attachments.map((a) => (
                <Badge key={a} tone="accent" className="gap-1">
                  <span className="min-w-0 truncate">{a}</span>
                  <button type="button" className="shrink-0" aria-label={`Remove ${a}`} onClick={() => setAttachments((x) => x.filter((p) => p !== a))}><X className="h-3 w-3" /></button>
                </Badge>
              ))}
            </div>
          ) : null}
          {chatImages.length ? (
            <div data-testid="composer-image-strip" className="mb-2 flex flex-wrap gap-2">
              {chatImages.map((img) => (
                <div key={img.id} className="group relative flex items-center gap-2 rounded-xl border border-line bg-surface p-1 pr-6 shadow-card">
                  <button
                    type="button"
                    onClick={() => openLightbox(img)}
                    title={`Preview ${img.name}`}
                    className="h-12 w-12 shrink-0 overflow-hidden rounded-lg border border-line bg-surface-2"
                  >
                    <img src={`data:${img.mimeType};base64,${img.data}`} alt={img.name} className="h-full w-full object-cover" />
                  </button>
                  <div className="min-w-0 max-w-[140px]">
                    <div className="truncate text-[11.5px] font-medium text-fg">{img.name}</div>
                    <div className="text-[10.5px] text-fg-subtle">{formatImageSize(img.sizeBytes)}</div>
                  </div>
                  <button
                    type="button"
                    aria-label={`Remove image ${img.name}`}
                    onClick={() => setChatImages((x) => x.filter((item) => item.id !== img.id))}
                    className="absolute right-1.5 top-1.5 rounded-full p-0.5 text-fg-subtle transition-colors hover:bg-surface-2 hover:text-fg"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              ))}
            </div>
          ) : null}
          <div
            onDragOver={(e) => {
              const hasImg = Array.from(e.dataTransfer.items ?? []).some((item) => item.type.startsWith('image/'))
                || Array.from(e.dataTransfer.files ?? []).some((file) => file.type.startsWith('image/'));
              if (hasImg) {
                e.preventDefault();
                setDraggingImages(true);
              }
            }}
            onDragLeave={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDraggingImages(false);
            }}
            onDrop={(e) => {
              setDraggingImages(false);
              const files = Array.from(e.dataTransfer.files ?? []).filter((f) => f.type.startsWith('image/'));
              if (files.length) {
                e.preventDefault();
                void addImageFiles(files);
              }
            }}
            className={cn(
              'overflow-hidden shadow-card transition-[border-color,box-shadow] focus-within:border-accent focus-within:ring-2 focus-within:ring-accent-soft',
              isMain ? 'rounded-2xl border border-line-strong/80 bg-surface' : 'rounded-xl border border-line bg-surface-2',
              draggingImages && 'border-accent ring-2 ring-accent/40',
            )}
          >
            <ChatInput
              value={draft}
              onChange={setDraft}
              onSend={send}
              onPasteImages={(files) => void addImageFiles(files)}
              projectFiles={projectFiles}
              onOpenFile={(p) => void openFile(p)}
              placeholder={mode === 'ask' ? 'Ask about the project…' : 'Describe what to build or change…'}
              compact={!isMain}
            />
            <div className={cn('flex items-center justify-between gap-2', isMain ? 'px-2.5 pb-2 pt-0.5' : 'px-1.5 pb-1.5')}>
              <div className="flex items-center gap-0.5">
                <AttachPicker onPick={(p) => setAttachments((x) => (x.includes(p) ? x : [...x, p]))} />
                <input
                  ref={imageInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/gif"
                  multiple
                  className="hidden"
                  aria-label="Upload image files"
                  onChange={(e) => {
                    const files = Array.from(e.target.files ?? []);
                    e.target.value = '';
                    void addImageFiles(files);
                  }}
                />
                <IconButton icon={ImagePlus} label="Attach an image" onClick={() => imageInputRef.current?.click()} />
              </div>
              <div className="flex min-w-0 items-center gap-2">
                <span className="min-w-0 truncate text-[11px] text-fg-subtle" title={hint}>{hint?.split('.')[0]}</span>
                {streaming ? (
                  <Button size="sm" variant="danger" icon={Square} onClick={stopChat}>Stop</Button>
                ) : (
                  <Button size="sm" variant="primary" icon={ArrowUp} disabled={!canSend} onClick={send}>Send</Button>
                )}
              </div>
            </div>
          </div>
          <dialog
            ref={lightboxRef}
            {...({ closedby: 'any' } as Record<string, string>)}
            aria-label={lightboxImage?.name ?? 'Image preview'}
            onClose={() => setLightboxImage(null)}
            onClick={(e) => {
              if ('closedBy' in HTMLDialogElement.prototype || e.target !== e.currentTarget) return;
              const rect = e.currentTarget.getBoundingClientRect();
              const inside =
                rect.top <= e.clientY
                && e.clientY <= rect.top + rect.height
                && rect.left <= e.clientX
                && e.clientX <= rect.left + rect.width;
              if (!inside) closeLightbox();
            }}
            className="m-auto max-h-[90vh] max-w-[90vw] rounded-2xl border border-line-strong bg-surface p-3 text-fg shadow-pop backdrop:bg-black/70"
          >
            {lightboxImage ? (
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-4 border-b border-line pb-2">
                  <div className="min-w-0">
                    <div className="truncate text-[13px] font-semibold">{lightboxImage.name}</div>
                    <div className="text-[11px] text-fg-subtle">
                      {lightboxImage.mimeType} · {formatImageSize(lightboxImage.sizeBytes)}
                      {lightboxImage.width && lightboxImage.height ? ` · ${lightboxImage.width}×${lightboxImage.height}` : ''}
                    </div>
                  </div>
                  <Button size="sm" onClick={closeLightbox}>Close</Button>
                </div>
                <img
                  src={`data:${lightboxImage.mimeType};base64,${lightboxImage.data}`}
                  alt={lightboxImage.name}
                  className="max-h-[75vh] max-w-[82vw] rounded-lg object-contain"
                />
              </div>
            ) : null}
          </dialog>
        </div>
      </div>
    </div>
  );
}
