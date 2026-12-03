import { useEffect, useId, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { Check, Download, Package, Sparkles, Trash2, Upload } from 'lucide-react';
import { useAgentStore } from '@/store/useAgentStore';
import { useMemoryStore } from '@/store/useMemoryStore';
import { useProgressStore } from '@/store/useProgressStore';
import { STARTER_PACKS } from '@/engine/starterPacks';
import { countPackItems, defaultPackSelection, exportUserPack, parsePackJson, type PackSelection } from '@/engine/packs';
import {
  TEAM_MEMORY,
  type AgentHqPack,
  type AgentProfile,
  type InstalledGoalBlueprint,
  type InstalledPackRecord,
  type PackAgentTemplate,
} from '@/types';
import { Badge, Button, Input, Tabs, Textarea } from '@/components/ui/primitives';

const ROLE_PLACEMENT: Record<PackAgentTemplate['role'], { department: AgentProfile['department']; roomLocation: AgentProfile['roomLocation'] }> = {
  architect: { department: 'Architecture', roomLocation: 'Architecture Lab' },
  frontend: { department: 'Engineering', roomLocation: 'Dev Bay' },
  backend: { department: 'Engineering', roomLocation: 'Dev Bay' },
  qa: { department: 'Quality & Security', roomLocation: 'QA Vault' },
};

function ChecklistRow({
  checked,
  onChange,
  title,
  detail,
  badge,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  title: string;
  detail?: string;
  badge?: string;
}) {
  return (
    <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-line bg-surface-2 px-2.5 py-2 text-[12px] hover:border-line-strong">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="mt-0.5 h-4 w-4 shrink-0 rounded border-line bg-surface accent-accent"
      />
      <span className="min-w-0 flex-1 space-y-0.5">
        <span className="flex flex-wrap items-center gap-1.5 font-medium text-fg">
          <span>{title}</span>
          {badge ? <Badge tone="warning">{badge}</Badge> : null}
        </span>
        {detail ? <span className="block text-[11.5px] text-fg-muted">{detail}</span> : null}
      </span>
    </label>
  );
}

function toggleKey(list: string[], key: string, checked: boolean): string[] {
  if (checked) return list.includes(key) ? list : [...list, key];
  return list.filter((k) => k !== key);
}

export function PacksSettings() {
  const agents = useAgentStore((s) => s.agents);
  const customCommands = useAgentStore((s) => s.customCommands);
  const installedPacks = useAgentStore((s) => s.installedPacks);
  const addCustomAgent = useAgentStore((s) => s.addCustomAgent);
  const upsertCustomCommand = useAgentStore((s) => s.upsertCustomCommand);
  const addGoalBlueprints = useAgentStore((s) => s.addGoalBlueprints);
  const recordInstalledPack = useAgentStore((s) => s.recordInstalledPack);
  const removeInstalledPack = useAgentStore((s) => s.removeInstalledPack);

  const lessons = useMemoryStore((s) => s.lessons);
  const memoryLoaded = useMemoryStore((s) => s.loaded);
  const loadMemory = useMemoryStore((s) => s.load);
  const addLessons = useMemoryStore((s) => s.add);
  const updateLesson = useMemoryStore((s) => s.update);
  const removeLesson = useMemoryStore((s) => s.remove);

  const goals = useProgressStore((s) => s.goals);
  const progressLoaded = useProgressStore((s) => s.loaded);
  const loadProgress = useProgressStore((s) => s.load);

  const [tab, setTab] = useState<'browse' | 'exchange' | 'installed'>('browse');
  const [importedCatalog, setImportedCatalog] = useState<AgentHqPack[]>([]);
  const [inspectingPack, setInspectingPack] = useState<AgentHqPack | null>(null);
  const [selection, setSelection] = useState<PackSelection>({ agentKeys: [], lessonKeys: [], commandKeys: [], blueprintKeys: [] });
  const [busy, setBusy] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  // Import JSON state
  const [importJson, setImportJson] = useState('');
  const [importTouched, setImportTouched] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const importErrorId = useId();
  const importInputRef = useRef<HTMLTextAreaElement>(null);

  // Export My Pack state
  const [exportName, setExportName] = useState('');
  const [exportAuthor, setExportAuthor] = useState('');
  const [exportVersion, setExportVersion] = useState('1.0.0');
  const [exportDesc, setExportDesc] = useState('');
  const [exportNameTouched, setExportNameTouched] = useState(false);
  const [exportSubmitAttempted, setExportSubmitAttempted] = useState(false);
  const [pickedAgentIds, setPickedAgentIds] = useState<string[]>([]);
  const [pickedLessonIds, setPickedLessonIds] = useState<string[]>([]);
  const [pickedCommandIds, setPickedCommandIds] = useState<string[]>([]);
  const [pickedGoalIds, setPickedGoalIds] = useState<string[]>([]);
  const [announcement, setAnnouncement] = useState('');

  const exportNameInputRef = useRef<HTMLInputElement>(null);
  const exportNameId = useId();
  const exportHintId = useId();
  const exportErrorId = useId();
  const announceTimerRef = useRef<number | undefined>(undefined);

  useEffect(() => {
    if (!memoryLoaded) void loadMemory();
    if (!progressLoaded) void loadProgress();
  }, [memoryLoaded, loadMemory, progressLoaded, loadProgress]);

  useEffect(() => () => window.clearTimeout(announceTimerRef.current), []);

  const catalog = useMemo(() => [...importedCatalog, ...STARTER_PACKS], [importedCatalog]);
  const installedIds = useMemo(() => new Set(installedPacks.map((p) => p.id)), [installedPacks]);

  const exportableAgents = useMemo(
    () => Object.values(agents).filter((a) => a.role !== 'manager' && a.role !== 'intern'),
    [agents],
  );

  const exportNameError = !exportName.trim() ? 'Enter a name for your exported pack.' : null;
  const showExportNameError = Boolean((exportNameTouched || exportSubmitAttempted) && exportNameError);

  const announce = (msg: string) => {
    window.clearTimeout(announceTimerRef.current);
    setAnnouncement('');
    announceTimerRef.current = window.setTimeout(() => setAnnouncement(msg), 400);
  };

  const openInspector = (pack: AgentHqPack) => {
    setInspectingPack(pack);
    setSelection(defaultPackSelection(pack));
    setStatusMessage(null);
  };

  const selectedCount =
    selection.agentKeys.length + selection.lessonKeys.length + selection.commandKeys.length + selection.blueprintKeys.length;

  const handleInstallSelected = async () => {
    if (!inspectingPack || selectedCount === 0) return;
    setBusy(true);
    setStatusMessage(null);
    try {
      const createdAgentIds: string[] = [];
      const keyToAgentId = new Map<string, string>();
      for (const tpl of inspectingPack.agents ?? []) {
        if (!selection.agentKeys.includes(tpl.key)) continue;
        const place = ROLE_PLACEMENT[tpl.role];
        const newId = addCustomAgent({
          name: tpl.name,
          role: tpl.role,
          title: tpl.title,
          specialty: tpl.specialty,
          focus: tpl.focus,
          department: place.department,
          roomLocation: place.roomLocation,
          systemPrompt: tpl.systemPrompt,
          sourcePackId: inspectingPack.id,
        });
        createdAgentIds.push(newId);
        keyToAgentId.set(tpl.key, newId);
      }

      const addedLessonIds: string[] = [];
      const selectedLessons = (inspectingPack.lessons ?? []).filter((l) => selection.lessonKeys.includes(l.key));
      if (selectedLessons.length > 0) {
        const res = await addLessons(
          selectedLessons.map((l) => ({
            agentId: (l.agentId && keyToAgentId.get(l.agentId)) || TEAM_MEMORY,
            kind: l.kind,
            text: l.text,
            source: 'user' as const,
          })),
        );
        for (let i = 0; i < res.added.length; i += 1) {
          const added = res.added[i];
          addedLessonIds.push(added.id);
          const matchTpl = selectedLessons.find((s) => s.text === added.text);
          if (matchTpl?.pinned) {
            await updateLesson(added.id, { pinned: true });
          }
        }
      }

      const addedCommandIds: string[] = [];
      for (const cmd of inspectingPack.commands ?? []) {
        if (!selection.commandKeys.includes(cmd.key)) continue;
        const out = upsertCustomCommand({
          name: cmd.name,
          description: cmd.description,
          template: cmd.template,
          mode: cmd.mode,
          sourcePackId: inspectingPack.id,
        });
        if (out.ok) addedCommandIds.push(out.command.id);
      }

      const addedBlueprints: InstalledGoalBlueprint[] = [];
      for (const bp of inspectingPack.goalBlueprints ?? []) {
        if (!selection.blueprintKeys.includes(bp.key)) continue;
        addedBlueprints.push({
          ...bp,
          id: `${inspectingPack.id}:${bp.key}`,
          sourcePackId: inspectingPack.id,
          sourcePackName: inspectingPack.name,
        });
      }
      if (addedBlueprints.length > 0) addGoalBlueprints(addedBlueprints);

      recordInstalledPack({
        id: inspectingPack.id,
        name: inspectingPack.name,
        version: inspectingPack.version,
        author: inspectingPack.author,
        installedAt: Date.now(),
        agentIds: createdAgentIds,
        lessonIds: addedLessonIds,
        commandIds: addedCommandIds,
        blueprintKeys: addedBlueprints.map((b) => b.key),
      });

      const parts = [
        createdAgentIds.length ? `${createdAgentIds.length} agent(s)` : '',
        addedLessonIds.length ? `${addedLessonIds.length} lesson(s)` : '',
        addedCommandIds.length ? `${addedCommandIds.length} command(s)` : '',
        addedBlueprints.length ? `${addedBlueprints.length} goal blueprint(s)` : '',
      ].filter(Boolean);
      const summary = parts.length ? parts.join(', ') : 'existing items reinforced';
      setStatusMessage(`Installed from "${inspectingPack.name}": ${summary}.`);
      setInspectingPack(null);
    } finally {
      setBusy(false);
    }
  };

  const handleUninstallPack = async (record: InstalledPackRecord) => {
    setBusy(true);
    try {
      for (const lessonId of record.lessonIds) {
        try {
          await removeLesson(lessonId);
        } catch {
          /* ignore if user already deleted lesson manually */
        }
      }
      removeInstalledPack(record.id);
      setStatusMessage(`Removed pack "${record.name}". Your manually created items were kept.`);
    } finally {
      setBusy(false);
    }
  };

  const inspectRawPack = (raw: string) => {
    setImportTouched(true);
    const parsed = parsePackJson(raw);
    if (!parsed.ok) {
      setImportError(parsed.error);
      announce(`Pack JSON: Error: ${parsed.error}`);
      importInputRef.current?.focus();
      return;
    }
    setImportError(null);
    setImportedCatalog((prev) => [parsed.pack, ...prev.filter((p) => p.id !== parsed.pack.id)]);
    openInspector(parsed.pack);
    setTab('browse');
  };

  const handleFileUpload = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const content = String(reader.result ?? '');
      setImportJson(content);
      inspectRawPack(content);
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const handleExportPack = (e: FormEvent) => {
    e.preventDefault();
    setExportSubmitAttempted(true);
    if (exportNameError) {
      announce(`Pack name: Error: ${exportNameError}`);
      exportNameInputRef.current?.focus();
      return;
    }
    const pack = exportUserPack({
      id: exportName,
      name: exportName,
      version: exportVersion,
      author: exportAuthor,
      description: exportDesc,
      agents: exportableAgents.filter((a) => pickedAgentIds.includes(a.id)),
      lessons: lessons.filter((l) => pickedLessonIds.includes(l.id)),
      commands: customCommands.filter((c) => pickedCommandIds.includes(c.id)),
      goals: goals.filter((g) => pickedGoalIds.includes(g.id)),
    });
    const blob = new Blob([`${JSON.stringify(pack, null, 2)}\n`], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${pack.id}.agenthq-pack.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    setStatusMessage(`Exported "${pack.name}" (${pack.id}.agenthq-pack.json).`);
  };

  return (
    <div className="space-y-4">
      <div className="sr-only" aria-live="polite">{announcement}</div>

      <p className="text-[12.5px] text-fg-muted">
        Plug-and-play modularity: zero packs are pre-installed. Start fresh and train your own team, or inspect starter and community{' '}
        <code className="font-mono">.agenthq-pack.json</code> bundles and cherry-pick only the agents, lessons, commands, or goal blueprints you want.
      </p>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <Tabs<'browse' | 'exchange' | 'installed'>
          label="Modular packs sections"
          value={tab}
          onChange={setTab}
          items={[
            { id: 'browse', label: 'Browse & Pick', count: catalog.length },
            { id: 'exchange', label: 'Import / Export' },
            { id: 'installed', label: 'Installed', count: installedPacks.length },
          ]}
        />
        {statusMessage ? (
          <p role="status" className="text-[12px] text-success">
            {statusMessage}
          </p>
        ) : null}
      </div>

      {tab === 'browse' ? (
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            {catalog.map((pack) => {
              const installed = installedIds.has(pack.id);
              const total = countPackItems(pack);
              return (
                <article key={pack.id} className="flex flex-col justify-between gap-2 rounded-xl border border-line bg-surface-2 p-3.5">
                  <div className="space-y-1.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <h3 className="truncate text-[13px] font-semibold">{pack.name}</h3>
                        <p className="truncate text-[11px] text-fg-subtle">
                          v{pack.version} · by {pack.author}
                        </p>
                      </div>
                      {installed ? <Badge tone="success">Installed</Badge> : <Badge tone="neutral">{total} {total === 1 ? 'item' : 'items'}</Badge>}
                    </div>
                    <p className="text-[12px] text-fg-muted">{pack.description}</p>
                    <div className="flex flex-wrap gap-1.5 text-[11px] text-fg-subtle">
                      {pack.agents?.length ? <Badge tone="neutral">{pack.agents.length} {pack.agents.length === 1 ? 'agent' : 'agents'}</Badge> : null}
                      {pack.lessons?.length ? <Badge tone="neutral">{pack.lessons.length} {pack.lessons.length === 1 ? 'lesson' : 'lessons'}</Badge> : null}
                      {pack.commands?.length ? <Badge tone="neutral">{pack.commands.length} {pack.commands.length === 1 ? 'command' : 'commands'}</Badge> : null}
                      {pack.goalBlueprints?.length ? <Badge tone="neutral">{pack.goalBlueprints.length} {pack.goalBlueprints.length === 1 ? 'blueprint' : 'blueprints'}</Badge> : null}
                    </div>
                  </div>
                  <div className="flex justify-end pt-1">
                    <Button size="sm" variant={installed ? 'secondary' : 'primary'} icon={Sparkles} onClick={() => openInspector(pack)}>
                      Inspect &amp; pick items
                    </Button>
                  </div>
                </article>
              );
            })}
          </div>

          {inspectingPack ? (
            <div data-testid="pack-cherry-picker" className="space-y-4 rounded-xl border border-accent/40 bg-surface p-4 shadow-card">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-2.5">
                <div>
                  <h4 className="text-[13.5px] font-semibold">Cherry-pick from {inspectingPack.name}</h4>
                  <p className="text-[11.5px] text-fg-muted">Uncheck anything you do not want added to your workspace.</p>
                </div>
                <div className="flex items-center gap-2">
                  <Button size="sm" variant="ghost" onClick={() => setInspectingPack(null)}>Cancel</Button>
                  <Button size="sm" variant="primary" icon={Check} loading={busy} disabled={selectedCount === 0} onClick={() => void handleInstallSelected()}>
                    Install selected ({selectedCount})
                  </Button>
                </div>
              </div>

              {inspectingPack.agents?.length ? (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-[12px] font-semibold text-fg-muted">
                    <span>Agents ({selection.agentKeys.length}/{inspectingPack.agents.length})</span>
                    <div className="flex gap-2">
                      <button type="button" className="text-[11.5px] text-accent hover:underline" onClick={() => setSelection((s) => ({ ...s, agentKeys: inspectingPack.agents!.map((a) => a.key) }))}>Select all</button>
                      <button type="button" className="text-[11.5px] text-fg-subtle hover:underline" onClick={() => setSelection((s) => ({ ...s, agentKeys: [] }))}>Clear</button>
                    </div>
                  </div>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {inspectingPack.agents.map((a) => {
                      const dup = Object.values(agents).some((ex) => ex.name.toLowerCase() === a.name.toLowerCase());
                      return (
                        <ChecklistRow
                          key={a.key}
                          checked={selection.agentKeys.includes(a.key)}
                          onChange={(chk) => setSelection((s) => ({ ...s, agentKeys: toggleKey(s.agentKeys, a.key, chk) }))}
                          title={`${a.name} — ${a.title}`}
                          detail={a.specialty}
                          badge={dup ? 'Name exists' : undefined}
                        />
                      );
                    })}
                  </div>
                </div>
              ) : null}

              {inspectingPack.lessons?.length ? (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-[12px] font-semibold text-fg-muted">
                    <span>Memory lessons ({selection.lessonKeys.length}/{inspectingPack.lessons.length})</span>
                    <div className="flex gap-2">
                      <button type="button" className="text-[11.5px] text-accent hover:underline" onClick={() => setSelection((s) => ({ ...s, lessonKeys: inspectingPack.lessons!.map((l) => l.key) }))}>Select all</button>
                      <button type="button" className="text-[11.5px] text-fg-subtle hover:underline" onClick={() => setSelection((s) => ({ ...s, lessonKeys: [] }))}>Clear</button>
                    </div>
                  </div>
                  <div className="space-y-1.5">
                    {inspectingPack.lessons.map((l) => (
                      <ChecklistRow
                        key={l.key}
                        checked={selection.lessonKeys.includes(l.key)}
                        onChange={(chk) => setSelection((s) => ({ ...s, lessonKeys: toggleKey(s.lessonKeys, l.key, chk) }))}
                        title={`[${l.kind}] ${l.text}`}
                        badge={l.pinned ? 'Pinned' : undefined}
                      />
                    ))}
                  </div>
                </div>
              ) : null}

              {inspectingPack.commands?.length ? (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-[12px] font-semibold text-fg-muted">
                    <span>Slash commands ({selection.commandKeys.length}/{inspectingPack.commands.length})</span>
                    <div className="flex gap-2">
                      <button type="button" className="text-[11.5px] text-accent hover:underline" onClick={() => setSelection((s) => ({ ...s, commandKeys: inspectingPack.commands!.map((c) => c.key) }))}>Select all</button>
                      <button type="button" className="text-[11.5px] text-fg-subtle hover:underline" onClick={() => setSelection((s) => ({ ...s, commandKeys: [] }))}>Clear</button>
                    </div>
                  </div>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {inspectingPack.commands.map((c) => {
                      const dup = customCommands.some((ex) => ex.name === c.name);
                      return (
                        <ChecklistRow
                          key={c.key}
                          checked={selection.commandKeys.includes(c.key)}
                          onChange={(chk) => setSelection((s) => ({ ...s, commandKeys: toggleKey(s.commandKeys, c.key, chk) }))}
                          title={`/${c.name}`}
                          detail={c.description}
                          badge={dup ? 'Exists' : undefined}
                        />
                      );
                    })}
                  </div>
                </div>
              ) : null}

              {inspectingPack.goalBlueprints?.length ? (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-[12px] font-semibold text-fg-muted">
                    <span>Goal blueprints ({selection.blueprintKeys.length}/{inspectingPack.goalBlueprints.length})</span>
                    <div className="flex gap-2">
                      <button type="button" className="text-[11.5px] text-accent hover:underline" onClick={() => setSelection((s) => ({ ...s, blueprintKeys: inspectingPack.goalBlueprints!.map((b) => b.key) }))}>Select all</button>
                      <button type="button" className="text-[11.5px] text-fg-subtle hover:underline" onClick={() => setSelection((s) => ({ ...s, blueprintKeys: [] }))}>Clear</button>
                    </div>
                  </div>
                  <div className="space-y-1.5">
                    {inspectingPack.goalBlueprints.map((b) => (
                      <ChecklistRow
                        key={b.key}
                        checked={selection.blueprintKeys.includes(b.key)}
                        onChange={(chk) => setSelection((s) => ({ ...s, blueprintKeys: toggleKey(s.blueprintKeys, b.key, chk) }))}
                        title={b.title}
                        detail={`${b.summary} (${b.items.length} ${b.items.length === 1 ? 'step' : 'steps'})`}
                      />
                    ))}
                  </div>
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}

      {tab === 'exchange' ? (
        <div className="grid gap-4 lg:grid-cols-2">
          <div className="space-y-3 rounded-xl border border-line bg-surface-2 p-4">
            <h3 className="flex items-center gap-2 text-[13px] font-semibold">
              <Upload className="h-4 w-4 text-accent" />
              Import community `.agenthq-pack.json`
            </h3>
            <p className="text-[12px] text-fg-muted">
              Nothing installs automatically. Importing validates the schema and opens the cherry-picker so you pick each item.
            </p>
            <div>
              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 py-1.5 text-[12px] font-medium hover:bg-surface-3">
                <Upload className="h-3.5 w-3.5" />
                <span>Choose .json file…</span>
                <input type="file" accept=".json,.agenthq-pack.json" onChange={handleFileUpload} className="sr-only" />
              </label>
            </div>
            <label className="block space-y-1">
              <span className="block text-[12px] font-medium text-fg-muted">Or paste pack JSON</span>
              <Textarea
                ref={importInputRef}
                value={importJson}
                onChange={(e) => {
                  setImportJson(e.target.value);
                  if (importTouched) setImportError(null);
                }}
                aria-invalid={importError ? 'true' : 'false'}
                aria-describedby={importError ? importErrorId : undefined}
                placeholder='{"schemaVersion":1,"id":"my-pack","name":"My Pack",...}'
              />
            </label>
            {importError ? (
              <p id={importErrorId} role="alert" className="text-[12px] text-danger">
                <span role="img" aria-label="Error">⚠</span> {importError}
              </p>
            ) : null}
            <Button size="sm" variant="primary" disabled={!importJson.trim()} onClick={() => inspectRawPack(importJson)}>
              Inspect pack JSON
            </Button>
          </div>

          <form onSubmit={handleExportPack} noValidate className="space-y-3 rounded-xl border border-line bg-surface-2 p-4">
            <h3 className="flex items-center gap-2 text-[13px] font-semibold">
              <Download className="h-4 w-4 text-accent" />
              Export your trained modules
            </h3>
            <p className="text-[12px] text-fg-muted">
              Share your custom agents, lessons, slash commands, or goal blueprints with zero API keys or machine paths.
            </p>
            <div className="space-y-1">
              <label htmlFor={exportNameId} className="block text-[12px] font-medium text-fg-muted">
                Pack name
              </label>
              <span id={exportHintId} className="block text-[11px] text-fg-subtle">Example: Rust CLI &amp; Test Hardening</span>
              <Input
                ref={exportNameInputRef}
                id={exportNameId}
                value={exportName}
                onChange={(e) => setExportName(e.target.value)}
                onBlur={() => setExportNameTouched(true)}
                aria-invalid={showExportNameError ? 'true' : 'false'}
                aria-describedby={showExportNameError ? `${exportHintId} ${exportErrorId}` : exportHintId}
                placeholder="Pack name"
              />
              {showExportNameError ? (
                <p id={exportErrorId} role="alert" className="text-[12px] text-danger">
                  <span role="img" aria-label="Error">⚠</span> {exportNameError}
                </p>
              ) : null}
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              <label className="block space-y-1">
                <span className="block text-[12px] font-medium text-fg-muted">Author</span>
                <Input value={exportAuthor} onChange={(e) => setExportAuthor(e.target.value)} placeholder="Your name or handle" />
              </label>
              <label className="block space-y-1">
                <span className="block text-[12px] font-medium text-fg-muted">Version</span>
                <Input value={exportVersion} onChange={(e) => setExportVersion(e.target.value)} placeholder="1.0.0" />
              </label>
            </div>
            <label className="block space-y-1">
              <span className="block text-[12px] font-medium text-fg-muted">Description</span>
              <Input value={exportDesc} onChange={(e) => setExportDesc(e.target.value)} placeholder="What this pack helps with" />
            </label>

            <div className="max-h-44 space-y-2 overflow-y-auto rounded-lg border border-line bg-surface p-2.5 text-[12px]">
              {exportableAgents.length + lessons.length + customCommands.length + goals.length === 0 ? (
                <p className="text-fg-subtle">Add custom agents, `/remember` lessons, `/commands`, or progress goals to export them here.</p>
              ) : (
                <>
                  {exportableAgents.map((a) => (
                    <label key={a.id} className="flex cursor-pointer items-center gap-2">
                      <input type="checkbox" checked={pickedAgentIds.includes(a.id)} onChange={(e) => setPickedAgentIds((p) => toggleKey(p, a.id, e.target.checked))} className="h-4 w-4 rounded accent-accent" />
                      <span className="truncate">Agent: {a.name} ({a.title})</span>
                    </label>
                  ))}
                  {lessons.map((l) => (
                    <label key={l.id} className="flex cursor-pointer items-center gap-2">
                      <input type="checkbox" checked={pickedLessonIds.includes(l.id)} onChange={(e) => setPickedLessonIds((p) => toggleKey(p, l.id, e.target.checked))} className="h-4 w-4 rounded accent-accent" />
                      <span className="truncate">Lesson: [{l.kind}] {l.text}</span>
                    </label>
                  ))}
                  {customCommands.map((c) => (
                    <label key={c.id} className="flex cursor-pointer items-center gap-2">
                      <input type="checkbox" checked={pickedCommandIds.includes(c.id)} onChange={(e) => setPickedCommandIds((p) => toggleKey(p, c.id, e.target.checked))} className="h-4 w-4 rounded accent-accent" />
                      <span className="truncate">Command: /{c.name}</span>
                    </label>
                  ))}
                  {goals.map((g) => (
                    <label key={g.id} className="flex cursor-pointer items-center gap-2">
                      <input type="checkbox" checked={pickedGoalIds.includes(g.id)} onChange={(e) => setPickedGoalIds((p) => toggleKey(p, g.id, e.target.checked))} className="h-4 w-4 rounded accent-accent" />
                      <span className="truncate">Goal blueprint: {g.title}</span>
                    </label>
                  ))}
                </>
              )}
            </div>

            <Button type="submit" size="sm" variant="primary" icon={Download}>
              Download .agenthq-pack.json
            </Button>
          </form>
        </div>
      ) : null}

      {tab === 'installed' ? (
        <div className="space-y-2">
          {installedPacks.length === 0 ? (
            <div className="rounded-xl border border-line bg-surface-2 p-4 text-[12.5px] text-fg-muted">
              <div className="flex items-center gap-2 font-medium text-fg">
                <Package className="h-4 w-4 text-fg-subtle" />
                Clean workspace — no packs installed
              </div>
              <p className="mt-1 text-[12px]">
                You can train Agent HQ yourself from scratch, or open Browse &amp; Pick / Import to add specific modules anytime.
              </p>
            </div>
          ) : (
            installedPacks.map((rec) => (
              <div key={rec.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-surface-2 px-3.5 py-2.5">
                <div className="min-w-0 space-y-0.5">
                  <div className="flex items-center gap-2">
                    <span className="font-medium text-[13px]">{rec.name}</span>
                    <Badge tone="neutral">v{rec.version}</Badge>
                  </div>
                  <p className="text-[11.5px] text-fg-muted">
                    Added {rec.agentIds.length} {rec.agentIds.length === 1 ? 'agent' : 'agents'}, {rec.lessonIds.length} {rec.lessonIds.length === 1 ? 'lesson' : 'lessons'}, {rec.commandIds.length} {rec.commandIds.length === 1 ? 'command' : 'commands'}, {rec.blueprintKeys.length} {rec.blueprintKeys.length === 1 ? 'blueprint' : 'blueprints'} · Installed {new Date(rec.installedAt).toLocaleDateString()}
                  </p>
                </div>
                <Button size="sm" variant="danger" icon={Trash2} loading={busy} onClick={() => void handleUninstallPack(rec)}>
                  Uninstall pack
                </Button>
              </div>
            ))
          )}
        </div>
      ) : null}
    </div>
  );
}
