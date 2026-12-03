import { useAgentStore } from '@/store/useAgentStore';
import { useLayoutStore, type BottomTab } from '@/store/useLayoutStore';
import { useTerminalStore } from '@/store/useTerminalStore';
import { useWorkspaceStore } from '@/store/useWorkspaceStore';

export const FOCUS_TERMINAL_EVENT = 'agent-hq:focus-terminal';

/** Shows the integrated terminal in the workspace and puts the keyboard focus in it. */
export function openIntegratedTerminal(): void {
  useAgentStore.getState().setActiveView('workspace');
  useTerminalStore.getState().requestFocus();
  openWorkspaceBottomTab('terminal', false);
  requestAnimationFrame(() => window.dispatchEvent(new Event(FOCUS_TERMINAL_EVENT)));
}

/** Toggles the Explorer tree in either Chat-first right workbench or classic Code layout. */
export function toggleWorkspaceExplorer(): void {
  const layout = useLayoutStore.getState();
  if (layout.workspaceLayout === 'chat') {
    if (!layout.workbenchOpen) {
      layout.set({ workbenchOpen: true, workbenchExplorerVisible: true });
      return;
    }
    const next = !layout.workbenchExplorerVisible;
    const keepOpen = next || layout.workbenchBottomVisible || useWorkspaceStore.getState().openTabs.length > 0;
    layout.set({ workbenchExplorerVisible: next, workbenchOpen: keepOpen });
    return;
  }
  layout.toggle('explorerVisible');
}

/** Toggles the bottom utility panel (Terminal/Changes/Problems) in either layout mode. */
export function toggleWorkspaceBottom(): void {
  const layout = useLayoutStore.getState();
  if (layout.workspaceLayout === 'chat') {
    if (!layout.workbenchOpen) {
      layout.set({ workbenchOpen: true, workbenchBottomVisible: true });
      return;
    }
    const next = !layout.workbenchBottomVisible;
    const keepOpen = next || layout.workbenchExplorerVisible || useWorkspaceStore.getState().openTabs.length > 0;
    layout.set({ workbenchBottomVisible: next, workbenchOpen: keepOpen });
    return;
  }
  layout.toggle('bottomVisible');
}

/** Hides the bottom utility panel and collapses the Chat-first right workbench if nothing else is open. */
export function hideWorkspaceBottom(): void {
  const layout = useLayoutStore.getState();
  if (layout.workspaceLayout === 'chat') {
    const keepOpen = layout.workbenchExplorerVisible || useWorkspaceStore.getState().openTabs.length > 0;
    layout.set({ workbenchBottomVisible: false, workbenchOpen: keepOpen });
    return;
  }
  layout.set({ bottomVisible: false });
}

/** Opens (or optionally toggles) a specific bottom panel tab inside the active workspace layout. */
export function openWorkspaceBottomTab(tab: BottomTab, toggleIfActive = false): void {
  const layout = useLayoutStore.getState();
  if (layout.workspaceLayout === 'chat') {
    if (toggleIfActive && layout.workbenchOpen && layout.workbenchBottomVisible && layout.bottomTab === tab) {
      hideWorkspaceBottom();
      return;
    }
    layout.set({ workbenchOpen: true, workbenchBottomVisible: true, bottomTab: tab });
    return;
  }
  if (toggleIfActive && layout.bottomVisible && layout.bottomTab === tab) {
    layout.set({ bottomVisible: false });
    return;
  }
  layout.set({ bottomVisible: true, bottomTab: tab });
}
