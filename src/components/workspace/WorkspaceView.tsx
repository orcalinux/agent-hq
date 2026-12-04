import { useEffect, useRef } from 'react';
import { FileDiff, FolderTree, MessageSquare, PanelBottom, PanelLeft, PanelRight, PanelsTopLeft, SquareTerminal, X } from 'lucide-react';
import { useAgentStore } from '@/store/useAgentStore';
import { useLayoutStore } from '@/store/useLayoutStore';
import { useWorkspaceStore } from '@/store/useWorkspaceStore';
import { Badge, Button, IconButton } from '@/components/ui/primitives';
import { Splitter } from '@/components/ui/Splitter';
import { useElementWidth } from '@/components/ui/useElementWidth';
import { fitWorkspacePanes } from '@/utils/overflow';
import { openWorkspaceBottomTab, toggleWorkspaceBottom, toggleWorkspaceExplorer } from '@/utils/terminalActions';
import { Explorer } from './Explorer';
import { EditorPane } from './EditorPane';
import { BottomPanel } from './BottomPanel';
import { ChatPanel } from './ChatPanel';
import { cn } from '@/utils/cn';

const EDITOR_MIN = 320;
const CHAT_MIN = 360;
const WORKBENCH_MIN = 340;

// Persist auto-open suppression across view switches so closing Changes stays closed.
let lastAutoOpenedRoot: string | null = null;
let lastAutoOpenedKey: string | null = null;

export function WorkspaceView() {
  const L = useLayoutStore();
  const root = useWorkspaceStore((s) => s.root);
  const name = useWorkspaceStore((s) => s.name);
  const openTabs = useWorkspaceStore((s) => s.openTabs);
  const activePath = useWorkspaceStore((s) => s.activePath);
  const mission = useAgentStore((s) => s.activeMission);
  const pendingChanges = (mission?.proposedChanges ?? []).filter((p) => p.status === 'pending').length;
  const proposedCount = mission?.proposedChanges?.length ?? 0;
  const chatFocus = L.workspaceLayout === 'chat';
  const panesRef = useRef<HTMLDivElement>(null);
  const available = useElementWidth(panesRef);
  const compactChat = available > 0 && available < 760;

  useEffect(() => {
    if (lastAutoOpenedRoot !== root) {
      lastAutoOpenedRoot = root;
      lastAutoOpenedKey = null;
    }
    if (!chatFocus || !mission || proposedCount === 0) {
      if (proposedCount === 0) lastAutoOpenedKey = null;
      return;
    }
    const narrowWindow = typeof window !== 'undefined' && window.innerWidth < 760;
    if (mission.interrupted || compactChat || narrowWindow) return;
    const key = `${mission.id}:${proposedCount}`;
    if (lastAutoOpenedKey !== key) {
      lastAutoOpenedKey = key;
      L.set({ workbenchOpen: true, workbenchBottomVisible: true, bottomTab: 'changes' });
    }
  }, [chatFocus, compactChat, root, mission?.id, mission?.interrupted, proposedCount, L.set]);

  const workbenchMax = available > 0 ? Math.max(WORKBENCH_MIN, available - CHAT_MIN) : 900;
  const responsiveCap = available > 0 ? Math.max(WORKBENCH_MIN, Math.min(workbenchMax, Math.round(available * 0.48))) : L.workbenchWidth;
  const workbenchWidth = available > 0
    ? Math.min(L.workbenchWidth, L.workbenchWidthCustom ? workbenchMax : responsiveCap)
    : L.workbenchWidth;

  const compact = available > 0 && available < 800;
  const showExplorer = L.explorerVisible && !chatFocus && (!compact || available >= 485);
  const showBottom = L.bottomVisible && !chatFocus;
  const showChat = L.chatVisible && (!compact || chatFocus);
  const fit = fitWorkspacePanes(available, { explorer: L.explorerWidth, chat: L.chatWidth }, { explorer: showExplorer, chat: showChat && !chatFocus });
  const roomFor = (other: number, min: number, max: number) => (available > 0 ? Math.max(min, Math.min(max, available - other - EDITOR_MIN)) : max);

  const showWorkbenchEditor = openTabs.length > 0 || (!L.workbenchBottomVisible && !L.workbenchExplorerVisible);
  const changesActive = L.workbenchOpen && L.workbenchBottomVisible && L.bottomTab === 'changes';
  const terminalActive = L.workbenchOpen && L.workbenchBottomVisible && L.bottomTab === 'terminal';
  const filesActive = L.workbenchOpen && L.workbenchExplorerVisible;
  const toggleCodePanel = () => {
    if (L.workbenchOpen) {
      L.set({ workbenchOpen: false });
    } else if (openTabs.length === 0 && !L.workbenchExplorerVisible && !L.workbenchBottomVisible) {
      L.set({ workbenchOpen: true, workbenchExplorerVisible: true });
    } else {
      L.set({ workbenchOpen: true });
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex min-h-9 shrink-0 flex-wrap items-center gap-x-2 gap-y-1 border-b border-line bg-surface px-3 py-1">
        <span className="min-w-0 truncate text-[13px] font-medium">{name || 'Workspace'}</span>
        <div className="ml-auto flex min-w-0 flex-wrap items-center gap-1">
          <div className="mr-1 flex shrink-0 items-center rounded-md border border-line p-0.5" role="group" aria-label="Layout">
            <button type="button" aria-pressed={chatFocus} onClick={() => L.set({ workspaceLayout: 'chat', chatVisible: true, ...(compactChat ? { workbenchOpen: false } : {}) })} className={cn('h-6 whitespace-nowrap rounded px-2 text-[12px]', chatFocus ? 'bg-surface-3 text-fg' : 'text-fg-muted hover:text-fg')}>Chat</button>
            <button type="button" aria-pressed={!chatFocus} onClick={() => L.set({ workspaceLayout: 'code' })} className={cn('h-6 whitespace-nowrap rounded px-2 text-[12px]', !chatFocus ? 'bg-surface-3 text-fg' : 'text-fg-muted hover:text-fg')}>Code</button>
          </div>
          {chatFocus ? (
            <>
              <button
                type="button"
                aria-label="Toggle explorer (Ctrl+B)"
                aria-pressed={filesActive}
                title="Toggle explorer (Ctrl+B)"
                onClick={toggleWorkspaceExplorer}
                className={cn(
                  'inline-flex h-7 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md px-2 text-[12px] transition-colors',
                  filesActive ? 'bg-accent-soft text-accent' : 'text-fg-muted hover:bg-surface-2 hover:text-fg',
                )}
              >
                <FolderTree className="h-3.5 w-3.5 shrink-0" />
                <span>Files</span>
              </button>
              <button
                type="button"
                aria-label="Toggle changes"
                aria-pressed={changesActive}
                title="Review proposed changes & Git status"
                onClick={() => openWorkspaceBottomTab('changes', true)}
                className={cn(
                  'inline-flex h-7 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md px-2 text-[12px] transition-colors',
                  changesActive ? 'bg-accent-soft text-accent' : 'text-fg-muted hover:bg-surface-2 hover:text-fg',
                )}
              >
                <FileDiff className="h-3.5 w-3.5 shrink-0" />
                <span>Changes</span>
                {pendingChanges > 0 ? <Badge tone="accent" className="px-1 py-0 text-[10.5px]">{pendingChanges}</Badge> : null}
              </button>
              <button
                type="button"
                aria-label="Toggle bottom panel (Ctrl+J)"
                aria-pressed={terminalActive}
                title="Toggle terminal & bottom panel (Ctrl+J)"
                onClick={() => openWorkspaceBottomTab('terminal', true)}
                className={cn(
                  'inline-flex h-7 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md px-2 text-[12px] transition-colors',
                  terminalActive ? 'bg-accent-soft text-accent' : 'text-fg-muted hover:bg-surface-2 hover:text-fg',
                )}
              >
                <SquareTerminal className="h-3.5 w-3.5 shrink-0" />
                <span>Terminal</span>
              </button>
              <IconButton icon={PanelRight} label="Toggle code panel" active={L.workbenchOpen} onClick={toggleCodePanel} />
              <IconButton icon={PanelsTopLeft} label="Reset panel layout" onClick={L.reset} />
            </>
          ) : (
            <>
              <IconButton icon={PanelLeft} label="Toggle explorer (Ctrl+B)" active={showExplorer} onClick={() => L.toggle('explorerVisible')} />
              <IconButton icon={PanelBottom} label="Toggle bottom panel (Ctrl+J)" active={showBottom} onClick={() => L.toggle('bottomVisible')} />
              <IconButton icon={MessageSquare} label="Toggle orchestrator chat (Ctrl+L)" active={showChat} onClick={() => compact ? L.set({ workspaceLayout: 'chat', chatVisible: true }) : L.toggle('chatVisible')} />
              <IconButton icon={PanelsTopLeft} label="Reset panel layout" onClick={L.reset} />
            </>
          )}
        </div>
      </div>
      <div ref={panesRef} className="flex min-h-0 min-w-0 flex-1">
        {chatFocus ? (
          <>
            <div className={cn('min-h-0 min-w-0 flex-1 overflow-hidden', compactChat && L.workbenchOpen ? 'hidden' : 'flex flex-col')}>
              <ChatPanel variant="main" />
            </div>
            {L.workbenchOpen ? (
              <>
                {!compactChat ? (
                  <Splitter orientation="vertical" side="end" size={workbenchWidth} onResize={(v) => L.set({ workbenchWidth: v, workbenchWidthCustom: true })} min={WORKBENCH_MIN} max={workbenchMax} label="Resize code panel" />
                ) : null}
                <section
                  aria-label="Code and diffs panel"
                  style={compactChat ? undefined : { width: workbenchWidth }}
                  className={cn('flex h-full min-h-0 min-w-0 flex-col overflow-hidden border-l border-line bg-canvas', compactChat ? 'flex-1' : 'shrink-0')}
                >
                  <div className="flex h-8 shrink-0 items-center justify-between gap-2 border-b border-line bg-surface px-2.5">
                    <div className="flex min-w-0 items-center gap-2">
                      {compactChat ? (
                        <Button size="sm" variant="ghost" onClick={() => L.set({ workbenchOpen: false })}>Back to chat</Button>
                      ) : null}
                      <span className="min-w-0 truncate text-[12px] font-medium text-fg-muted">
                        {activePath ? activePath : L.workbenchBottomVisible ? (L.bottomTab === 'changes' ? 'Changes & Diffs' : L.bottomTab === 'terminal' ? 'Terminal' : 'Workbench') : 'Files & Editor'}
                      </span>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <IconButton icon={PanelLeft} label="Toggle files sidebar" size="sm" active={L.workbenchExplorerVisible} onClick={toggleWorkspaceExplorer} />
                      <IconButton icon={PanelBottom} label="Toggle workbench drawer" size="sm" active={L.workbenchBottomVisible} onClick={toggleWorkspaceBottom} />
                      <IconButton icon={X} label="Close code panel" size="sm" onClick={() => L.set({ workbenchOpen: false, workbenchExplorerVisible: false, workbenchBottomVisible: false })} />
                    </div>
                  </div>
                  <div className="flex min-h-0 min-w-0 flex-1">
                    {L.workbenchExplorerVisible ? (
                      <div className={cn('min-w-0 overflow-hidden border-r border-line', showWorkbenchEditor || L.workbenchBottomVisible ? 'w-52 max-w-[42%] shrink-0' : 'flex-1')}>
                        <Explorer />
                      </div>
                    ) : null}
                    {showWorkbenchEditor || L.workbenchBottomVisible ? (
                      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
                        {showWorkbenchEditor ? <div className="min-h-0 flex-1 bg-canvas"><EditorPane /></div> : null}
                        {L.workbenchBottomVisible ? (
                          showWorkbenchEditor ? (
                            <>
                              <Splitter orientation="horizontal" side="end" size={L.bottomHeight} onResize={(v) => L.set({ bottomHeight: v })} min={120} max={520} label="Resize bottom panel" />
                              <div style={{ height: `min(${L.bottomHeight}px, 55%)` }} className="shrink-0 overflow-hidden"><BottomPanel /></div>
                            </>
                          ) : (
                            <div className="min-h-0 flex-1 overflow-hidden"><BottomPanel /></div>
                          )
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                </section>
              </>
            ) : null}
          </>
        ) : (
          <>
            {showExplorer ? (
              <>
                <div style={{ width: fit.explorer }} className="shrink-0 overflow-hidden"><Explorer /></div>
                <Splitter orientation="vertical" side="start" size={fit.explorer} onResize={(v) => L.set({ explorerWidth: v })} min={160} max={roomFor(fit.chat, 160, 480)} label="Resize explorer" />
              </>
            ) : null}
            <div className="flex min-w-0 flex-1 flex-col">
              <div className="min-h-0 flex-1 bg-canvas"><EditorPane /></div>
              {showBottom ? (
                <>
                  <Splitter orientation="horizontal" side="end" size={L.bottomHeight} onResize={(v) => L.set({ bottomHeight: v })} min={100} max={520} label="Resize bottom panel" />
                  <div style={{ height: `min(${L.bottomHeight}px, 55%)` }} className="shrink-0 overflow-hidden"><BottomPanel /></div>
                </>
              ) : null}
            </div>
            {L.chatVisible ? (
              <>
                {!compact ? <Splitter orientation="vertical" side="end" size={fit.chat} onResize={(v) => L.set({ chatWidth: v })} min={300} max={roomFor(fit.explorer, 300, 760)} label="Resize chat" /> : null}
                <div style={{ width: fit.chat }} className={cn('overflow-hidden', !showChat && 'hidden', 'shrink-0')}><ChatPanel variant="sidebar" /></div>
              </>
            ) : null}
          </>
        )}
      </div>
    </div>
  );
}
