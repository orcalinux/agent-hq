import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { applyTypography, normalizeTypography } from '@/utils/typography';
import { normalizeBudgetPolicy } from '../engine/budgets';
import { normalizeCustomCommands } from '../engine/chatCommands';
import { normalizeFailoverOrder } from '../engine/failover';
import { normalizeMaxRetries } from '../engine/retry';
import { normalizeLimits } from '../engine/runLimits';
import { reconcileInterrupted } from '../engine/runRecovery';
import type { AgentStatus, ModelScope } from '../types';
import { createChatAndActivitySlice, formatClock } from './agentSlices/chatAndActivitySlice';
import { createMissionSlice } from './agentSlices/missionSlice';
import { bindRosterStore, canonicalizeAgentModels, createRosterSlice, resolveAgentModel } from './agentSlices/rosterSlice';
import { applyTheme, createSettingsSlice, nextThemePreference, resolveTheme, systemQuery } from './agentSlices/settingsSlice';
import type { AgentStoreState } from './agentSlices/types';
import { normalizeNotificationPrefs } from './defaultState';
import { safeStorage } from './storage';

export type { AgentStoreState };
export { canonicalizeAgentModels, formatClock, nextThemePreference, resolveAgentModel, resolveTheme };

export const useAgentStore = create<AgentStoreState>()(
  persist(
    (...a) => ({
      ...createRosterSlice(...a),
      ...createMissionSlice(...a),
      ...createChatAndActivitySlice(...a),
      ...createSettingsSlice(...a),
    }),
    {
      name: 'agent-hq.state',
      version: 2,
      storage: safeStorage,
      partialize: (s) => ({
        agents: Object.fromEntries(
          Object.entries(s.agents).map(([id, a]) => [
            id,
            {
              ...a,
              status: (a.status === 'graduated' ? 'graduated' : 'idle') as AgentStatus,
              currentTask: undefined,
              waitingFor: a.role === 'intern' ? a.waitingFor : undefined,
              speechBubble: undefined,
            },
          ]),
        ),
        roleDefaults: s.roleDefaults,
        themeMode: s.themeMode,
        themePreference: s.themePreference,
        activeView: s.activeView,
        orchestratorMode: s.orchestratorMode,
        teamStrategy: s.teamStrategy,
        maxParallel: s.maxParallel,
        runLimits: s.runLimits,
        budgetPolicy: s.budgetPolicy,
        autoResumeOnReconnect: s.autoResumeOnReconnect,
        modelScope: s.modelScope,
        modelScopeChosen: s.modelScopeChosen,
        complexityRouting: s.complexityRouting,
        tierModels: s.tierModels,
        tierModes: s.tierModes,
        forceSetup: s.forceSetup,
        failoverOrder: s.failoverOrder,
        maxTransientRetries: s.maxTransientRetries,
        approvalMode: s.approvalMode,
        learningMode: s.learningMode,
        autoLearning: s.autoLearning,
        autoCreateSpecialists: s.autoCreateSpecialists,
        managerChatMessages: s.managerChatMessages.slice(-100).map((m) => {
          const base = m.streaming
            ? { ...m, streaming: false, pendingRetry: undefined, error: m.error ?? 'Interrupted' }
            : m.pendingRetry
              ? { ...m, pendingRetry: undefined }
              : m;
          if (!base.attachedImages?.length) return base;
          return {
            ...base,
            attachedImages: base.attachedImages.map((img) => (img.data.length > 24_000 ? { ...img, data: '' } : img)),
          };
        }),
        customCommands: s.customCommands,
        installedPacks: s.installedPacks,
        installedGoalBlueprints: s.installedGoalBlueprints,
        emailConfig: s.emailConfig,
        sentEmails: s.sentEmails,
        notificationPrefs: s.notificationPrefs,
        verificationCommand: s.verificationCommand,
        typography: s.typography,
        checkpoints: s.checkpoints,
        runHistory: s.runHistory,
        activity: s.activity.slice(-200),
        terminalLogs: s.terminalLogs.filter((l) => !l.text.startsWith('[sim]')).slice(-200),
        activeMission:
          s.activeMission?.source === 'live'
            ? (() => {
                const rec = reconcileInterrupted(s.activeMission);
                return rec.contextImages?.length
                  ? { ...rec, contextImages: rec.contextImages.map((img) => (img.data.length > 24_000 ? { ...img, data: '' } : img)) }
                  : rec;
              })()
            : null,
      }),
      migrate: (persisted) => {
        if (!persisted || typeof persisted !== 'object' || Array.isArray(persisted)) {
          return {} as AgentStoreState;
        }
        const record = persisted as Partial<AgentStoreState>;
        return {
          ...record,
          autoLearning: record.autoLearning !== false,
          autoCreateSpecialists: record.autoCreateSpecialists !== false,
        } as AgentStoreState;
      },
      onRehydrateStorage: () => (state) => {
        if (!state) return;
        const preference = state.themePreference ?? 'system';
        const resolved = resolveTheme(preference);
        applyTheme(resolved);
        const typography = normalizeTypography(state.typography);
        applyTypography(typography);
        const fixed = {
          runLimits: normalizeLimits(state.runLimits),
          budgetPolicy: normalizeBudgetPolicy(state.budgetPolicy),
          autoResumeOnReconnect: state.autoResumeOnReconnect !== false,
          autoLearning: state.autoLearning !== false,
          autoCreateSpecialists: state.autoCreateSpecialists !== false,
          customCommands: normalizeCustomCommands(state.customCommands),
          failoverOrder: normalizeFailoverOrder(state.failoverOrder),
          maxTransientRetries: normalizeMaxRetries(state.maxTransientRetries),
          notificationPrefs: normalizeNotificationPrefs(state.notificationPrefs),
          installedPacks: Array.isArray(state.installedPacks) ? state.installedPacks : [],
          installedGoalBlueprints: Array.isArray(state.installedGoalBlueprints) ? state.installedGoalBlueprints : [],
          modelScope: (!state.modelScopeChosen && state.modelScope !== 'any' ? 'any' : state.modelScope) as ModelScope,
          themePreference: preference,
          themeMode: resolved,
          typography,
        };
        Object.assign(state, fixed);
        queueMicrotask(() => {
          useAgentStore?.setState?.({ themeMode: resolved });
        });
      },
    },
  ),
);

bindRosterStore(useAgentStore);

systemQuery()?.addEventListener('change', () => {
  const state = useAgentStore.getState();
  if (state.themePreference === 'system') state.setThemePreference('system');
});
