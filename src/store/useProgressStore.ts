import { create } from 'zustand';
import { api } from '@/api/client';
import type {
  ProgressCheckpoint,
  ProgressGoal,
  ProgressGoalStatus,
  ProgressItem,
  ProgressStoreFile,
} from '@/types';
import { useWorkspaceStore } from './useWorkspaceStore';

interface ProgressState {
  goals: ProgressGoal[];
  activeGoalId: string | null;
  keepLocal: boolean;
  file: string;
  markdownFile: string;
  loaded: boolean;
  loading: boolean;
  error: string | null;

  load: () => Promise<void>;
  upsertGoal: (input: {
    id?: string;
    title: string;
    summary?: string;
    status?: ProgressGoalStatus;
    acceptanceCriteria?: string[];
    decisions?: string[];
    verifyCommand?: string;
    items?: Array<Partial<ProgressItem> & { title: string }>;
    templatePackId?: string;
    setActive?: boolean;
  }) => Promise<ProgressGoal>;
  patchGoal: (id: string, patch: Record<string, unknown>) => Promise<ProgressGoal>;
  setActiveGoal: (id: string | null) => Promise<void>;
  deleteGoal: (id: string) => Promise<void>;
  addCheckpoint: (input: {
    goalId?: string;
    summary: string;
    completedItemIds?: string[];
    verifiedItemIds?: string[];
    touchedFiles?: string[];
    verification?: { command: string; exitCode: number | null };
    qaVerdict?: 'approve' | 'reject';
    blockers?: string[];
    nextHandoff?: string;
    runId?: string;
    source?: 'auto' | 'manual' | 'cli' | 'mcp';
  }) => Promise<ProgressCheckpoint>;
  setKeepLocal: (keepLocal: boolean) => Promise<void>;
}

function applyStore(store: ProgressStoreFile) {
  return {
    goals: store.goals,
    activeGoalId: store.activeGoalId,
    keepLocal: Boolean(store.keepLocal),
    loaded: true,
    loading: false,
    error: null,
  };
}

export const useProgressStore = create<ProgressState>()((set, get) => ({
  goals: [],
  activeGoalId: null,
  keepLocal: false,
  file: '.agent-hq/progress/goals.json',
  markdownFile: '.agent-hq/progress/PROGRESS.md',
  loaded: false,
  loading: false,
  error: null,

  load: async () => {
    set({ loading: true, error: null });
    try {
      const res = await api.progress();
      set({ ...applyStore(res.store), file: res.file, markdownFile: res.markdownFile });
    } catch (err) {
      set({ goals: [], activeGoalId: null, loaded: true, loading: false, error: (err as Error).message });
    }
  },

  upsertGoal: async (input) => {
    try {
      const res = await api.upsertProgressGoal(input);
      set(applyStore(res.store));
      return res.goal;
    } catch (err) {
      set({ error: (err as Error).message });
      throw err;
    }
  },

  patchGoal: async (id, patch) => {
    try {
      const res = await api.patchProgressGoal(id, patch);
      set(applyStore(res.store));
      return res.goal;
    } catch (err) {
      set({ error: (err as Error).message });
      throw err;
    }
  },

  setActiveGoal: async (id) => {
    const target = id ?? get().activeGoalId;
    if (!target) return;
    try {
      const res = await api.patchProgressGoal(target, { setActive: id !== null });
      set(applyStore(res.store));
    } catch (err) {
      set({ error: (err as Error).message });
      throw err;
    }
  },

  deleteGoal: async (id) => {
    try {
      const res = await api.deleteProgressGoal(id);
      set(applyStore(res.store));
    } catch (err) {
      set({ error: (err as Error).message });
      throw err;
    }
  },

  addCheckpoint: async (input) => {
    try {
      const res = await api.addProgressCheckpoint(input);
      set(applyStore(res.store));
      return res.checkpoint;
    } catch (err) {
      set({ error: (err as Error).message });
      throw err;
    }
  },

  setKeepLocal: async (keepLocal) => {
    const prev = get().keepLocal;
    set({ keepLocal, error: null });
    try {
      const res = await api.setProgressSettings(keepLocal);
      set(applyStore(res.store));
    } catch (err) {
      set({ keepLocal: prev, error: (err as Error).message });
    }
  },
}));

let lastProgressRoot: string | null = null;
useWorkspaceStore.subscribe((s) => {
  if (!s.root || s.root === lastProgressRoot) return;
  lastProgressRoot = s.root;
  useProgressStore.setState({ goals: [], activeGoalId: null, loaded: false, error: null });
  void useProgressStore.getState().load();
});
