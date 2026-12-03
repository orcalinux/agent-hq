import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowUp, ChevronsUpDown, GitFork, Folder, FolderGit2, FolderOpen, FolderPlus, Home, RefreshCw, Search } from 'lucide-react';
import { api } from '@/api/client';
import { useWorkspaceStore } from '@/store/useWorkspaceStore';
import { useAgentStore } from '@/store/useAgentStore';
import { Dialog } from '@/components/ui/Dialog';
import { Badge, Button, Field, IconButton, Input, Spinner, Tabs, Textarea } from '@/components/ui/primitives';
import { cn } from '@/utils/cn';
import { SideLabel } from './SideLabel';
import { cloneFolderName } from '@/utils/cloneInput';

type Listing = Awaited<ReturnType<typeof api.browse>>;

function useBrowser(initial: string) {
  const [listing, setListing] = useState<Listing | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [hidden, setHidden] = useState(false);
  const go = useCallback(
    async (path?: string, showHidden = hidden) => {
      setLoading(true);
      try {
        setListing(await api.browse(path, showHidden));
        setError(null);
      } catch (err) {
        setError((err as Error).message);
      } finally {
        setLoading(false);
      }
    },
    [hidden]
  );
  const goRef = useRef(go);
  goRef.current = go;
  useEffect(() => {
    void goRef.current(initial || undefined);
  }, [initial]);
  const toggleHidden = () => {
    setHidden(!hidden);
    void go(listing?.path, !hidden);
  };
  return { listing, error, loading, go, hidden, toggleHidden };
}

function FolderBrowser({ browser, selected, onSelect, onOpen }: { browser: ReturnType<typeof useBrowser>; selected: string | null; onSelect: (p: string) => void; onOpen?: (p: string) => void }) {
  const { listing, error, loading, go, hidden, toggleHidden } = browser;
  const [typed, setTyped] = useState('');
  const [filter, setFilter] = useState('');
  const [active, setActive] = useState(0);
  const filterRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (listing) {
      setTyped(listing.path);
      setFilter('');
      setActive(0);
    }
  }, [listing]);
  const needle = filter.trim().toLowerCase();
  const dirs = (listing?.dirs ?? []).filter((d) => !needle || d.name.toLowerCase().includes(needle));
  const activeDir = dirs[Math.min(active, dirs.length - 1)];
  const onFilterKey = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const next = Math.max(0, Math.min(dirs.length - 1, active + (event.key === 'ArrowDown' ? 1 : -1)));
      setActive(next);
      if (dirs[next]) onSelect(dirs[next].path);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      if (filter.startsWith('/') || filter.startsWith('~')) {
        void go(filter.startsWith('~') ? (listing?.home ?? '') + filter.slice(1) : filter);
      } else if (activeDir) {
        if (event.ctrlKey || event.metaKey) onOpen?.(activeDir.path);
        else void go(activeDir.path);
      }
    } else if (event.key === 'Backspace' && !filter && listing?.parent) {
      void go(listing.parent);
    } else if (event.key === 'Escape' && filter) {
      event.preventDefault();
      event.stopPropagation();
      setFilter('');
    }
  };
  const typeAhead = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    if (target.tagName === 'INPUT' || event.ctrlKey || event.metaKey || event.altKey || event.key.length !== 1) return;
    filterRef.current?.focus();
  };
  const crumbs = listing ? listing.path.split('/').filter(Boolean) : [];
  return (
    <div className="rounded-md border border-line" onKeyDownCapture={typeAhead}>
      <div className="flex items-center gap-1 border-b border-line p-1.5">
        <IconButton size="sm" icon={ArrowUp} label="Parent folder" disabled={!listing?.parent} onClick={() => void go(listing?.parent ?? undefined)} />
        <IconButton size="sm" icon={Home} label="Home folder" onClick={() => void go(listing?.home)} />
        <form
          className="min-w-0 flex-1"
          onSubmit={(e) => {
            e.preventDefault();
            void go(typed);
          }}
        >
          <Input value={typed} onChange={(e) => setTyped(e.target.value)} aria-label="Folder path" className="font-mono text-[12px]" />
        </form>
        <IconButton size="sm" icon={RefreshCw} label="Refresh" onClick={() => void go(listing?.path)} />
      </div>
      <div className="flex items-center gap-2 whitespace-nowrap border-b border-line px-2 py-1 text-[11.5px] text-fg-muted">
        <nav aria-label="Folder path" className="flex min-w-0 flex-1 items-center gap-0.5 overflow-hidden">
          <button type="button" className="shrink-0 rounded px-1 hover:bg-surface-2 hover:text-fg" onClick={() => void go('/')}>/</button>
          {crumbs.map((c, i) => (
            <span key={i} className="flex min-w-0 items-center" style={{ flexShrink: crumbs.length - i, minWidth: i === crumbs.length - 1 ? '2.5rem' : '1.5rem' }}>
              <button type="button" className="min-w-0 truncate rounded px-1 hover:bg-surface-2 hover:text-fg" onClick={() => void go('/' + crumbs.slice(0, i + 1).join('/'))}>{c}</button>
              {i < crumbs.length - 1 ? <span className="shrink-0 text-fg-subtle">/</span> : null}
            </span>
          ))}
        </nav>
        <label className="ml-auto flex shrink-0 items-center gap-1.5 text-fg-subtle">
          <input type="checkbox" checked={hidden} onChange={toggleHidden} className="accent-[var(--accent)]" />
          Hidden
        </label>
      </div>
      <div className="relative border-b border-line p-1.5">
        <Search className="pointer-events-none absolute left-3.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-fg-subtle" />
        <Input
          ref={filterRef}
          data-autofocus
          data-escape-clears
          value={filter}
          onChange={(e) => {
            setFilter(e.target.value);
            setActive(0);
          }}
          onKeyDown={onFilterKey}
          placeholder="Type to filter folders, or paste a path"
          aria-label="Filter folders"
          className="pl-7 text-[12.5px]"
        />
      </div>
      <ul role="listbox" aria-label="Folders" className="h-64 overflow-y-auto p-1">
        {loading && !listing ? <li className="flex justify-center p-4"><Spinner /></li> : null}
        {error ? <li className="p-2 text-[12px] text-danger">{error}</li> : null}
        {listing && dirs.length === 0 && !error ? <li className="p-2 text-[12px] text-fg-subtle">{needle ? 'No folder matches “' + filter.trim() + '”.' : 'No sub-folders here.'}</li> : null}
        {dirs.map((d) => (
          <li key={d.path} role="option" aria-selected={selected === d.path}>
            <button
              type="button"
              onClick={() => onSelect(d.path)}
              onDoubleClick={() => (onOpen ? onOpen(d.path) : void go(d.path))}
              tabIndex={-1}
              className={cn('flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-[12.5px]', selected === d.path || (needle && activeDir?.path === d.path) ? 'bg-accent-soft text-fg' : 'text-fg-muted hover:bg-surface-2 hover:text-fg')}
            >
              {d.isProject ? <FolderGit2 className="h-3.5 w-3.5 shrink-0 text-accent" /> : <Folder className="h-3.5 w-3.5 shrink-0" />}
              <span className="min-w-0 flex-1 truncate">{d.name}</span>
              {d.isProject ? <Badge tone="accent">project</Badge> : null}
              <span
                role="button"
                tabIndex={-1}
                onClick={(e) => {
                  e.stopPropagation();
                  void go(d.path);
                }}
                className="rounded px-1.5 text-[11px] text-fg-subtle hover:bg-surface-3 hover:text-fg"
              >
                Enter ›
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function ProjectDialog({ open, onClose, initialTab = 'open' }: { open: boolean; onClose: () => void; initialTab?: 'open' | 'new' | 'clone' }) {
  const root = useWorkspaceStore((s) => s.root);
  const recent = useWorkspaceStore((s) => s.recent);
  const locked = useWorkspaceStore((s) => s.lockedByEnv);
  const setRoot = useWorkspaceStore((s) => s.setRoot);
  const createProject = useWorkspaceStore((s) => s.createProject);
  const cloneRepo = useWorkspaceStore((s) => s.cloneRepo);
  const running = useAgentStore((s) => s.isLiveRunning);
  const [tab, setTab] = useState<'open' | 'new' | 'clone'>(initialTab);
  const [selected, setSelected] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [gitInit, setGitInit] = useState(true);
  const [cloneUrl, setCloneUrl] = useState('');
  const parentDir = root ? root.replace(/\/[^/]+\/?$/, '') || '/' : '';
  const browser = useBrowser(parentDir);

  const blocked = locked ? 'The project folder is fixed by the AGENT_HQ_WORKSPACE environment variable.' : running ? 'Stop the current run before switching projects.' : null;

  const openFolder = async (path: string) => {
    if (blocked || busy) return;
    setBusy(true);
    setError(null);
    try {
      await setRoot(path);
      onClose();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const create = async () => {
    if (blocked || busy) return;
    setBusy(true);
    setError(null);
    try {
      await createProject({ parent: browser.listing?.path ?? '', name: name.trim(), gitInit, description });
      setName('');
      setDescription('');
      onClose();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const clone = async () => {
    if (blocked || busy) return;
    setBusy(true);
    setError(null);
    try {
      await cloneRepo({ url: cloneUrl.trim(), parent: browser.listing?.path ?? '' });
      setCloneUrl('');
      onClose();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const target = selected ?? browser.listing?.path ?? '';
  const cloneName = cloneFolderName(cloneUrl);

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Project"
      description="Agents read, write and run commands only inside the project folder."
      width="max-w-2xl"
      footer={
        <div className="flex w-full items-center gap-2">
          {error ? <span className="min-w-0 flex-1 truncate text-[12px] text-danger" title={error}>{error}</span> : blocked ? <span className="min-w-0 flex-1 truncate text-[12px] text-warning">{blocked}</span> : <span className="flex-1" />}
          <Button onClick={onClose}>Cancel</Button>
          {tab === 'open' ? (
            <Button variant="primary" icon={FolderOpen} loading={busy} className="min-w-0 max-w-[60%] shrink" disabled={!target || Boolean(blocked) || target === root} onClick={() => void openFolder(target)}>
              {target ? `Open “${target.split('/').filter(Boolean).pop()}”` : 'Open'}
            </Button>
          ) : tab === 'clone' ? (
            <Button variant="primary" icon={GitFork} loading={busy} disabled={!cloneName || !browser.listing || Boolean(blocked)} onClick={() => void clone()}>
              {busy ? 'Cloning…' : 'Clone and open'}
            </Button>
          ) : (
            <Button variant="primary" icon={FolderPlus} loading={busy} disabled={!name.trim() || !browser.listing || Boolean(blocked)} onClick={() => void create()}>
              Create project
            </Button>
          )}
        </div>
      }
    >
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <Tabs<'open' | 'new' | 'clone'> label="Project action" value={tab} onChange={setTab} items={[{ id: 'open', label: 'Open folder' }, { id: 'clone', label: 'Clone repo' }, { id: 'new', label: 'New project' }]} />
          <span className="min-w-0 truncate font-mono text-[11.5px] text-fg-subtle" title={root}>Current: {root || 'none'}</span>
        </div>

        {tab === 'open' ? (
          <>
            {recent.filter((r) => r !== root).length ? (
              <section>
                <h3 className="mb-1 text-[11.5px] font-medium uppercase tracking-wide text-fg-subtle">Recent</h3>
                <ul className="grid gap-1 sm:grid-cols-2">
                  {recent
                    .filter((r) => r !== root)
                    .map((r) => (
                      <li key={r}>
                        <button
                          type="button"
                          disabled={Boolean(blocked) || busy}
                          onClick={() => void openFolder(r)}
                          className="flex w-full items-center gap-2 rounded-md border border-line px-2 py-1.5 text-left hover:bg-surface-2 disabled:opacity-50"
                        >
                          <FolderGit2 className="h-4 w-4 shrink-0 text-accent" />
                          <span className="min-w-0">
                            <span className="block truncate text-[12.5px] font-medium">{r.split(/[\\/]/).filter(Boolean).pop() || r}</span>
                            <span className="block truncate font-mono text-[11px] text-fg-subtle">{r}</span>
                          </span>
                        </button>
                      </li>
                    ))}
                </ul>
              </section>
            ) : null}
            <section>
              <h3 className="mb-1 text-[11.5px] font-medium uppercase tracking-wide text-fg-subtle">Browse</h3>
              <FolderBrowser browser={browser} selected={selected} onSelect={setSelected} onOpen={(p) => void openFolder(p)} />
              <p className="mt-1 text-[11.5px] text-fg-subtle">Click to select, double-click to open. “Enter ›” goes into a folder. With nothing selected, the folder you are in is opened.</p>
            </section>
          </>
        ) : tab === 'clone' ? (
          <>
            <Field label="Repository" hint="Paste an https or ssh address, or type owner/repo for GitHub. Private repositories use your existing git or ssh credentials.">
              <Input value={cloneUrl} onChange={(e) => setCloneUrl(e.target.value)} placeholder="orcalinux/agent-hq" autoFocus disabled={busy} onKeyDown={(e) => { if (e.key === 'Enter' && cloneName && !busy && !blocked) void clone(); }} />
            </Field>
            <section>
              <h3 className="mb-1 text-[11.5px] font-medium uppercase tracking-wide text-fg-subtle">Clone into</h3>
              <FolderBrowser browser={browser} selected={null} onSelect={(p) => void browser.go(p)} />
              <p className="mt-1 truncate font-mono text-[11.5px] text-fg-muted" title={(browser.listing?.path ?? '…') + '/' + (cloneName || '<repository>')}>
                Will create: {(browser.listing?.path ?? '…') + '/' + (cloneName || '<repository>')}
              </p>
            </section>
          </>
        ) : (
          <>
            <Field label="Project name">
              <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="my-new-app" autoFocus />
            </Field>
            <Field label="What is it? (optional)" hint="Saved as README.md so Sovereign and the agents have context from the start.">
              <Textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={3} placeholder="A web app that…" className="min-h-20 resize-y" />
            </Field>
            <label className="flex items-center gap-2 text-[12.5px]">
              <input type="checkbox" checked={gitInit} onChange={(e) => setGitInit(e.target.checked)} className="accent-[var(--accent)]" />
              Initialize a git repository (lets you review and undo agent changes)
            </label>
            <section>
              <h3 className="mb-1 text-[11.5px] font-medium uppercase tracking-wide text-fg-subtle">Location</h3>
              <FolderBrowser browser={browser} selected={null} onSelect={(p) => void browser.go(p)} />
              <p className="mt-1 font-mono text-[11.5px] text-fg-muted">
                Will create: {(browser.listing?.path ?? '…') + '/' + (name.trim() || '<name>')}
              </p>
            </section>
          </>
        )}
      </div>
    </Dialog>
  );
}

export function ProjectSwitcher({ collapsed }: { collapsed: boolean }) {
  const [open, setOpen] = useState(false);
  const [initialTab, setInitialTab] = useState<'open' | 'new' | 'clone'>('open');
  const name = useWorkspaceStore((s) => s.name);
  const root = useWorkspaceStore((s) => s.root);
  useEffect(() => {
    const onOpen = (event: Event) => {
      const tab = (event as CustomEvent<{ tab?: string }>).detail?.tab;
      setInitialTab(tab === 'clone' || tab === 'new' ? tab : 'open');
      setOpen(true);
    };
    window.addEventListener('agent-hq:open-project', onOpen);
    return () => {
      window.removeEventListener('agent-hq:open-project', onOpen);
    };
  }, []);
  return (
    <>
      <button
        type="button"
        onClick={() => { setInitialTab('open'); setOpen(true); }}
        title={root ? 'Project: ' + root + ' (click to switch)' : 'Choose a project'}
        aria-label={collapsed ? 'Switch project' : undefined}
        className={cn(
          'flex w-full items-center gap-2 rounded-lg border px-[11px] py-1.5 text-left transition-colors duration-300',
          collapsed ? 'border-transparent bg-transparent hover:bg-surface-2' : 'border-line bg-surface-2 hover:border-line-strong hover:bg-surface-3'
        )}
      >
        <FolderGit2 className="h-4 w-4 shrink-0 text-accent" />
        <SideLabel collapsed={collapsed} className="flex-1">
          <span className="block truncate text-[12.5px] font-medium">{name || 'No project'}</span>
          <span className="block truncate font-mono text-[10.5px] text-fg-subtle">{root ? root.replace(/^\/home\/[^/]+/, '~') : 'Choose a folder'}</span>
        </SideLabel>
        <ChevronsUpDown className={cn('h-3.5 w-3.5 shrink-0 text-fg-subtle transition-opacity duration-200', collapsed && 'opacity-0')} />
      </button>
      {open ? <ProjectDialog open initialTab={initialTab} onClose={() => setOpen(false)} /> : null}
    </>
  );
}
