import { applyTypography, DEFAULT_TYPOGRAPHY, normalizeTypography } from '@/utils/typography';
import { DEFAULT_BUDGET_POLICY, normalizeBudgetPolicy } from '../../engine/budgets';
import { normalizeCustomCommands, validateCustomCommandInput } from '../../engine/chatCommands';
import { DEFAULT_FAILOVER_ORDER, normalizeFailoverOrder } from '../../engine/failover';
import { MAX_TRANSIENT_RETRIES, normalizeMaxRetries } from '../../engine/retry';
import { DEFAULT_RUN_LIMITS, normalizeLimits } from '../../engine/runLimits';
import type { CustomChatCommand, InstalledPackRecord, SentEmailRecord, ThemeMode, ThemePreference } from '../../types';
import { DEFAULT_EMAIL_CONFIG, DEFAULT_NOTIFICATION_PREFS, normalizeNotificationPrefs } from '../defaultState';
import { reassignOrphanedJuniors } from './rosterSlice';
import { uid } from './shared';
import type { AgentSliceCreator, SettingsSlice } from './types';

export type { SettingsSlice };

export function applyTheme(mode: ThemeMode): void {
  if (typeof document !== 'undefined') {
    document.documentElement.setAttribute('data-theme', mode);
    document.documentElement.style.colorScheme = mode;
  }
}

export function systemQuery(): MediaQueryList | null {
  return typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
}

export function resolveTheme(preference: ThemePreference): ThemeMode {
  if (preference !== 'system') return preference;
  const query = systemQuery();
  return query && !query.matches ? 'light' : 'dark';
}

const THEME_CYCLE: ThemePreference[] = ['system', 'light', 'dark'];

/** The sidebar button cycles System → Light → Dark. */
export function nextThemePreference(preference: ThemePreference): ThemePreference {
  return THEME_CYCLE[(THEME_CYCLE.indexOf(preference) + 1) % THEME_CYCLE.length];
}

export const createSettingsSlice: AgentSliceCreator<SettingsSlice> = (set, get) => ({
  activeView: 'workspace',
  themeMode: resolveTheme('system'),
  themePreference: 'system',
  isCommandPaletteOpen: false,

  orchestratorMode: 'ask',
  teamStrategy: 'adaptive',
  maxParallel: 3,
  runLimits: DEFAULT_RUN_LIMITS,
  budgetPolicy: DEFAULT_BUDGET_POLICY,
  autoResumeOnReconnect: true,
  modelScope: 'any',
  modelScopeChosen: false,
  complexityRouting: true,
  tierModels: {},
  tierModes: {},
  forceSetup: false,
  failoverOrder: [...DEFAULT_FAILOVER_ORDER],
  maxTransientRetries: MAX_TRANSIENT_RETRIES,
  approvalMode: 'ask',
  learningMode: 'every-run',
  autoLearning: true,
  autoCreateSpecialists: true,
  settingsSectionRequested: null,
  customCommands: [],
  installedPacks: [],
  installedGoalBlueprints: [],
  emailConfig: DEFAULT_EMAIL_CONFIG,
  sentEmails: [],
  notificationPrefs: { ...DEFAULT_NOTIFICATION_PREFS },
  verificationCommand: '',
  typography: DEFAULT_TYPOGRAPHY,

  setActiveView: (view) => set({ activeView: view }),
  setThemeMode: (mode) => get().setThemePreference(mode),
  setThemePreference: (preference) => {
    const mode = resolveTheme(preference);
    applyTheme(mode);
    set({ themePreference: preference, themeMode: mode });
  },
  toggleThemeMode: () => get().setThemePreference(nextThemePreference(get().themePreference)),

  setTypography: (patch) => {
    const next = normalizeTypography({ ...get().typography, ...patch });
    applyTypography(next);
    set({ typography: next });
  },
  resetTypography: () => {
    applyTypography(DEFAULT_TYPOGRAPHY);
    set({ typography: { ...DEFAULT_TYPOGRAPHY } });
  },

  setCommandPaletteOpen: (open) => set({ isCommandPaletteOpen: open }),
  setOrchestratorMode: (mode) => set({ orchestratorMode: mode }),
  setTeamStrategy: (strategy) => set({ teamStrategy: strategy }),
  setMaxParallel: (limit) => set({ maxParallel: Math.max(0, Math.floor(limit)) }),
  setRunLimits: (patch) => set((s) => ({ runLimits: normalizeLimits({ ...s.runLimits, ...patch }) })),
  setBudgetPolicy: (patch) => set((s) => ({ budgetPolicy: normalizeBudgetPolicy({ ...s.budgetPolicy, ...patch }) })),
  setAutoResumeOnReconnect: (autoResumeOnReconnect) => set({ autoResumeOnReconnect }),
  setModelScope: (scope) => set({ modelScope: scope, modelScopeChosen: true }),
  setComplexityRouting: (on) => set({ complexityRouting: on }),

  setTierModel: (tier, model) =>
    set((s) => {
      const next = { ...s.tierModels };
      if (model) next[tier] = model;
      else delete next[tier];
      return { tierModels: next };
    }),

  setTierMode: (tier, mode) => set((s) => ({ tierModes: { ...s.tierModes, [tier]: mode } })),
  setForceSetup: (on) => set({ forceSetup: on }),
  setFailoverOrder: (order) => set({ failoverOrder: normalizeFailoverOrder(order) }),
  resetFailoverOrder: () => set({ failoverOrder: [...DEFAULT_FAILOVER_ORDER] }),
  setMaxTransientRetries: (count) => set({ maxTransientRetries: normalizeMaxRetries(count) }),
  setApprovalMode: (mode) => set({ approvalMode: mode }),
  setLearningMode: (mode) => set({ learningMode: mode }),
  setAutoLearning: (enabled) => set({ autoLearning: Boolean(enabled) }),
  setAutoCreateSpecialists: (enabled) => set({ autoCreateSpecialists: Boolean(enabled) }),
  requestSettingsSection: (settingsSectionRequested) => set({ settingsSectionRequested }),

  upsertCustomCommand: (input) => {
    const current = get().customCommands;
    const res = validateCustomCommandInput(input, current, input.id);
    if (!res.ok) return { ok: false as const, field: res.field, error: res.error };
    const id = input.id && current.some((c) => c.id === input.id) ? input.id : uid('cmd');
    const command: CustomChatCommand = { id, ...res.value, ...(input.sourcePackId ? { sourcePackId: input.sourcePackId } : {}) };
    set({
      customCommands: current.some((c) => c.id === id) ? current.map((c) => (c.id === id ? command : c)) : [...current, command],
    });
    return { ok: true as const, command };
  },

  removeCustomCommand: (id) => set((s) => ({ customCommands: s.customCommands.filter((c) => c.id !== id) })),

  recordInstalledPack: (record) =>
    set((s) => {
      const existing = s.installedPacks.find((p) => p.id === record.id);
      const merge = (a?: string[], b?: string[]) => [...new Set([...(a ?? []), ...(b ?? [])])];
      const merged: InstalledPackRecord = existing
        ? {
            ...record,
            agentIds: merge(existing.agentIds, record.agentIds),
            lessonIds: merge(existing.lessonIds, record.lessonIds),
            commandIds: merge(existing.commandIds, record.commandIds),
            blueprintKeys: merge(existing.blueprintKeys, record.blueprintKeys),
          }
        : record;
      return {
        installedPacks: [merged, ...s.installedPacks.filter((p) => p.id !== record.id)],
      };
    }),

  removeInstalledPack: (packId) =>
    set((s) => {
      const removedIds = Object.entries(s.agents)
        .filter(([, a]) => a.sourcePackId === packId)
        .map(([id]) => id);
      const remaining = Object.fromEntries(Object.entries(s.agents).filter(([, a]) => a.sourcePackId !== packId));
      const { agents, logs } = reassignOrphanedJuniors(remaining, removedIds, s.terminalLogs);
      return {
        agents,
        terminalLogs: logs,
        selectedAgentId: s.selectedAgentId && !agents[s.selectedAgentId] ? null : s.selectedAgentId,
        customCommands: s.customCommands.filter((c) => c.sourcePackId !== packId),
        installedGoalBlueprints: s.installedGoalBlueprints.filter((b) => b.sourcePackId !== packId),
        installedPacks: s.installedPacks.filter((p) => p.id !== packId),
      };
    }),

  addGoalBlueprints: (blueprints) =>
    set((s) => ({
      installedGoalBlueprints: [
        ...s.installedGoalBlueprints.filter((existing) => !blueprints.some((b) => b.id === existing.id)),
        ...blueprints,
      ],
    })),

  removeGoalBlueprint: (id) =>
    set((s) => ({ installedGoalBlueprints: s.installedGoalBlueprints.filter((b) => b.id !== id) })),

  updateEmailConfig: (cfg) => set((s) => ({ emailConfig: { ...s.emailConfig, ...cfg } })),
  updateNotificationPrefs: (patch) => set((s) => ({ notificationPrefs: normalizeNotificationPrefs({ ...s.notificationPrefs, ...patch }) })),

  sendExecutiveEmail: async (customSubject) => {
    const s = get();
    const missionTitle = s.activeMission?.title || 'No mission';
    const record: SentEmailRecord = {
      id: uid('email'),
      to: s.emailConfig.email.trim(),
      subject: customSubject || `[Agent HQ] ${missionTitle}`,
      missionTitle,
      sentAt: new Date().toISOString(),
      bodyPreview: s.activeMission?.qaNotes || `Run status: ${s.activeMission?.status ?? 'n/a'}`,
      certificateHash: s.activeMission?.qaCertificate?.sha256Hash || '',
      status: 'outbox_logged',
    };
    set((prev) => ({ sentEmails: [record, ...prev.sentEmails.slice(0, 49)] }));
    return record;
  },

  setVerificationCommand: (command) => set({ verificationCommand: command }),
});
