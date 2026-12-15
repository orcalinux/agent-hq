import { api } from '@/api/client';
import { useWorkspaceStore } from '@/store/useWorkspaceStore';
import { markConflicts, selectAutoApply } from '../approval';
import { agentsState, currentMission } from './state';

async function currentContent(path: string): Promise<string | null> {
  const file = await api.readFileIfExists(path);
  if (!file.exists) return null;
  if (file.binary) throw new Error(`${path} is a binary file; it is not overwritten.`);
  return file.content;
}

export async function applyProposedChange(changeId: string, opts: { auto?: boolean } = {}) {
  const m = currentMission();
  const change = m?.proposedChanges?.find((c) => c.id === changeId);
  if (!change || change.status === 'applied') return;
  const previousContent = await currentContent(change.path);
  await useWorkspaceStore.getState().writeAndReload(change.path, change.content);
  agentsState().updateProposedChange(changeId, { status: 'applied', appliedAt: Date.now(), previousContent, autoApplied: opts.auto || undefined });
  agentsState().logActivity({
    kind: 'info',
    level: 'success',
    runId: m!.id,
    agentId: change.agentId,
    text: `${opts.auto ? 'Auto-applied' : 'Applied'} ${change.path}${previousContent === null ? ' (new file)' : ''}`,
  });
  if (change.conflictsWith?.length) {
    const rivals = (currentMission()?.proposedChanges ?? []).filter((c) => c.id !== changeId && c.path === change.path && c.status === 'pending');
    for (const rival of rivals) agentsState().setProposedChangeStatus(rival.id, 'discarded');
    if (rivals.length) agentsState().logActivity({ kind: 'info', level: 'info', runId: m!.id, text: `Kept this version of ${change.path}; discarded ${rivals.length} competing proposal${rivals.length === 1 ? '' : 's'}` });
  }
  const after = currentMission();
  if (after?.proposedChanges) agentsState().updateMission({ proposedChanges: markConflicts(after.proposedChanges, after.tasks) });
}

/** Puts a file back the way it was before the change was applied; deletes it if the change created it. */
export async function revertProposedChange(changeId: string) {
  const m = currentMission();
  const change = m?.proposedChanges?.find((c) => c.id === changeId);
  if (!change || change.status !== 'applied' || change.previousContent === undefined) return;
  if (await currentContent(change.path) !== change.content) {
    throw new Error(`${change.path} changed after Agent HQ wrote it. Undo stopped to preserve external edits.`);
  }
  const workspace = useWorkspaceStore.getState();
  if (change.previousContent === null) {
    await api.deleteFile(change.path);
    await workspace.refreshTree();
    void workspace.loadGit();
  } else {
    await workspace.writeAndReload(change.path, change.previousContent);
  }
  agentsState().updateProposedChange(changeId, { status: 'reverted' });
  agentsState().logActivity({ kind: 'info', level: 'warn', runId: m!.id, text: `Undid ${change.path}${change.previousContent === null ? ' (deleted the new file)' : ''}` });
}

/** Auto mode: writes QA-approved changes, one per path, and keeps what each file held before so it can be undone. */
export async function autoApplyChanges(): Promise<{ applied: number; failed: number }> {
  const { apply, superseded, conflicted } = selectAutoApply(currentMission()?.proposedChanges ?? [], currentMission()?.tasks ?? []);
  for (const change of superseded) agentsState().setProposedChangeStatus(change.id, 'discarded');
  const clashPaths = [...new Set(conflicted.map((c) => c.path))];
  if (clashPaths.length) {
    agentsState().logActivity({ kind: 'info', level: 'warn', runId: currentMission()?.id, text: `Not written automatically, because independent tasks changed the same file: ${clashPaths.join(', ')}. Choose a version in the Changes tab.` });
  }
  let applied = 0;
  let failed = 0;
  for (const change of apply) {
    try {
      await applyProposedChange(change.id, { auto: true });
      applied++;
    } catch (err) {
      failed++;
      agentsState().logActivity({ kind: 'info', level: 'error', runId: currentMission()?.id, text: `Could not auto-apply ${change.path}: ${(err as Error).message}` });
    }
  }
  return { applied, failed };
}
