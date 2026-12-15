import { DEFAULT_BUDGET_POLICY, normalizeBudgetPolicy, type BudgetPolicy } from '@/engine/budgets';
import { normalizeCustomCommands } from '@/engine/chatCommands';
import { DEFAULT_FAILOVER_ORDER, normalizeFailoverOrder } from '@/engine/failover';
import { MAX_TRANSIENT_RETRIES, normalizeMaxRetries } from '@/engine/retry';
import { DEFAULT_RUN_LIMITS, normalizeLimits, type RunLimits } from '@/engine/runLimits';
import { DEFAULT_NOTIFICATION_PREFS, DEFAULT_ROLE_MODELS, normalizeNotificationPrefs } from '@/store/defaultState';
import { useAgentStore, type AgentStoreState } from '@/store/useAgentStore';
import type {
  AgentRole,
  AIModelId,
  AIProviderId,
  ApprovalMode,
  Complexity,
  CustomChatCommand,
  LearningMode,
  LevelMode,
  ModelScope,
  NotificationPreferences,
  TeamStrategy,
  ThemePreference,
} from '@/types';
import { normalizeTypography, type TypographySettings } from '@/utils/typography';

export const PROFILE_SCHEMA_VERSION = 1;
export const MAX_PROFILE_BYTES = 256 * 1024;

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const THEMES = new Set<ThemePreference>(['system', 'light', 'dark']);
const STRATEGIES = new Set<TeamStrategy>(['adaptive', 'fixed']);
const APPROVALS = new Set<ApprovalMode>(['ask', 'auto', 'full']);
const LEARNINGS = new Set<LearningMode>(['every-run', 'feedback', 'off']);
const SCOPES = new Set<ModelScope>(['any', 'sovereign']);
const COMPLEXITY_SET = new Set<Complexity>(['simple', 'standard', 'complex']);
const ROLE_SET = new Set<AgentRole>(['manager', 'architect', 'frontend', 'backend', 'qa', 'intern']);
const LEVEL_MODES = new Set<LevelMode>(['preferred', 'locked']);

export interface SettingsProfileV1 {
  schemaVersion: 1;
  exportedAt: string;
  appVersion?: string;
  themePreference: ThemePreference;
  typography: TypographySettings;
  teamStrategy: TeamStrategy;
  maxParallel: number;
  approvalMode: ApprovalMode;
  learningMode: LearningMode;
  autoLearning?: boolean;
  autoCreateSpecialists?: boolean;
  modelScope: ModelScope;
  complexityRouting: boolean;
  forceSetup: boolean;
  tierModels: Partial<Record<Complexity, AIModelId>>;
  tierModes: Partial<Record<Complexity, LevelMode>>;
  roleDefaults: Record<AgentRole, AIModelId>;
  failoverOrder: AIProviderId[];
  maxTransientRetries: number;
  runLimits: RunLimits;
  budgetPolicy: BudgetPolicy;
  verificationCommand: string;
  customCommands: CustomChatCommand[];
  notificationPrefs: NotificationPreferences;
}

function hasForbiddenKeys(value: unknown, depth = 0): boolean {
  if (depth > 20) return true;
  if (value === null || typeof value !== 'object') return false;
  if (Array.isArray(value)) return value.some((item) => hasForbiddenKeys(item, depth + 1));
  for (const key of Object.keys(value as Record<string, unknown>)) {
    if (FORBIDDEN_KEYS.has(key)) return true;
    if (hasForbiddenKeys((value as Record<string, unknown>)[key], depth + 1)) return true;
  }
  return false;
}

function sanitizeStringMap<K extends string>(input: unknown, allowedKeys: ReadonlySet<K>): Partial<Record<K, string>> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return {};
  const out: Partial<Record<K, string>> = {};
  for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
    if (allowedKeys.has(k as K) && typeof v === 'string' && v.length <= 256) {
      out[k as K] = v;
    }
  }
  return out;
}

function sanitizeTierModes(input: unknown): Partial<Record<Complexity, LevelMode>> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return {};
  const out: Partial<Record<Complexity, LevelMode>> = {};
  for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
    if (COMPLEXITY_SET.has(k as Complexity) && LEVEL_MODES.has(v as LevelMode)) {
      out[k as Complexity] = v as LevelMode;
    }
  }
  return out;
}

export function exportSettingsProfile(state: Pick<
  AgentStoreState,
  | 'themePreference'
  | 'typography'
  | 'teamStrategy'
  | 'maxParallel'
  | 'approvalMode'
  | 'learningMode'
  | 'modelScope'
  | 'complexityRouting'
  | 'forceSetup'
  | 'tierModels'
  | 'tierModes'
  | 'roleDefaults'
  | 'failoverOrder'
  | 'maxTransientRetries'
  | 'runLimits'
  | 'budgetPolicy'
  | 'verificationCommand'
  | 'customCommands'
  | 'notificationPrefs'
> & { autoLearning?: boolean; autoCreateSpecialists?: boolean }): SettingsProfileV1 {
  return {
    schemaVersion: PROFILE_SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    appVersion: typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : undefined,
    themePreference: state.themePreference,
    typography: normalizeTypography(state.typography),
    teamStrategy: state.teamStrategy,
    maxParallel: Math.max(0, Math.floor(state.maxParallel)),
    approvalMode: state.approvalMode,
    learningMode: state.learningMode,
    autoLearning: typeof state.autoLearning === 'boolean' ? state.autoLearning : true,
    autoCreateSpecialists: typeof state.autoCreateSpecialists === 'boolean' ? state.autoCreateSpecialists : true,
    modelScope: state.modelScope,
    complexityRouting: Boolean(state.complexityRouting),
    forceSetup: Boolean(state.forceSetup),
    tierModels: sanitizeStringMap(state.tierModels, COMPLEXITY_SET),
    tierModes: sanitizeTierModes(state.tierModes),
    roleDefaults: { ...DEFAULT_ROLE_MODELS, ...sanitizeStringMap(state.roleDefaults, ROLE_SET) },
    failoverOrder: normalizeFailoverOrder(state.failoverOrder),
    maxTransientRetries: normalizeMaxRetries(state.maxTransientRetries),
    runLimits: normalizeLimits(state.runLimits),
    budgetPolicy: normalizeBudgetPolicy(state.budgetPolicy),
    verificationCommand: typeof state.verificationCommand === 'string' ? state.verificationCommand.slice(0, 512) : '',
    customCommands: normalizeCustomCommands(state.customCommands),
    notificationPrefs: normalizeNotificationPrefs(state.notificationPrefs),
  };
}

export function parseSettingsProfile(
  raw: string,
): { ok: true; profile: SettingsProfileV1; fieldsApplied: string[] } | { ok: false; error: string } {
  if (typeof raw !== 'string' || !raw.trim()) {
    return { ok: false, error: 'Profile file is empty.' };
  }
  if (raw.length > MAX_PROFILE_BYTES) {
    return { ok: false, error: 'Profile file exceeds the 256 KiB size limit.' };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, error: 'Profile file is not valid JSON.' };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, error: 'Profile root must be a JSON object.' };
  }
  if (hasForbiddenKeys(parsed)) {
    return { ok: false, error: 'Profile contains unsafe prototype keys or excessive nesting.' };
  }
  const rec = parsed as Record<string, unknown>;
  if (rec.schemaVersion !== PROFILE_SCHEMA_VERSION) {
    return { ok: false, error: `Unsupported profile schemaVersion (expected ${PROFILE_SCHEMA_VERSION}).` };
  }

  const maxParallelRaw = rec.maxParallel;
  const maxParallel = typeof maxParallelRaw === 'number' && Number.isFinite(maxParallelRaw)
    ? Math.max(0, Math.min(16, Math.floor(maxParallelRaw)))
    : 3;

  const profile: SettingsProfileV1 = {
    schemaVersion: PROFILE_SCHEMA_VERSION,
    exportedAt: typeof rec.exportedAt === 'string' ? rec.exportedAt : new Date().toISOString(),
    ...(typeof rec.appVersion === 'string' ? { appVersion: rec.appVersion } : {}),
    themePreference: THEMES.has(rec.themePreference as ThemePreference) ? (rec.themePreference as ThemePreference) : 'system',
    typography: normalizeTypography(rec.typography as Partial<TypographySettings> | undefined),
    teamStrategy: STRATEGIES.has(rec.teamStrategy as TeamStrategy) ? (rec.teamStrategy as TeamStrategy) : 'adaptive',
    maxParallel,
    approvalMode: APPROVALS.has(rec.approvalMode as ApprovalMode) ? (rec.approvalMode as ApprovalMode) : 'ask',
    learningMode: LEARNINGS.has(rec.learningMode as LearningMode) ? (rec.learningMode as LearningMode) : 'every-run',
    autoLearning: typeof rec.autoLearning === 'boolean' ? rec.autoLearning : true,
    autoCreateSpecialists: typeof rec.autoCreateSpecialists === 'boolean' ? rec.autoCreateSpecialists : true,
    modelScope: SCOPES.has(rec.modelScope as ModelScope) ? (rec.modelScope as ModelScope) : 'any',
    complexityRouting: typeof rec.complexityRouting === 'boolean' ? rec.complexityRouting : true,
    forceSetup: typeof rec.forceSetup === 'boolean' ? rec.forceSetup : false,
    tierModels: sanitizeStringMap(rec.tierModels, COMPLEXITY_SET),
    tierModes: sanitizeTierModes(rec.tierModes),
    roleDefaults: { ...DEFAULT_ROLE_MODELS, ...sanitizeStringMap(rec.roleDefaults, ROLE_SET) },
    failoverOrder: Array.isArray(rec.failoverOrder) ? normalizeFailoverOrder(rec.failoverOrder) : [...DEFAULT_FAILOVER_ORDER],
    maxTransientRetries: rec.maxTransientRetries !== undefined ? normalizeMaxRetries(rec.maxTransientRetries) : MAX_TRANSIENT_RETRIES,
    runLimits: normalizeLimits(rec.runLimits ?? DEFAULT_RUN_LIMITS),
    budgetPolicy: normalizeBudgetPolicy(rec.budgetPolicy ?? DEFAULT_BUDGET_POLICY),
    verificationCommand: typeof rec.verificationCommand === 'string' ? rec.verificationCommand.trim().slice(0, 512) : '',
    customCommands: normalizeCustomCommands(rec.customCommands),
    notificationPrefs: normalizeNotificationPrefs(rec.notificationPrefs ?? DEFAULT_NOTIFICATION_PREFS),
  };

  const fieldsApplied = Object.keys(rec).filter((k) => k !== 'schemaVersion' && k !== 'exportedAt' && k !== 'appVersion');
  return { ok: true, profile, fieldsApplied };
}

export function applySettingsProfile(profile: SettingsProfileV1): void {
  const store = useAgentStore.getState();
  store.setThemePreference(profile.themePreference);
  store.setTypography(profile.typography);
  const autoLearningPatch: Partial<{ autoLearning: boolean; autoCreateSpecialists: boolean }> = {
    autoLearning: typeof profile.autoLearning === 'boolean' ? profile.autoLearning : true,
    autoCreateSpecialists: typeof profile.autoCreateSpecialists === 'boolean' ? profile.autoCreateSpecialists : true,
  };
  useAgentStore.setState({
    teamStrategy: profile.teamStrategy,
    maxParallel: profile.maxParallel,
    approvalMode: profile.approvalMode,
    learningMode: profile.learningMode,
    modelScope: profile.modelScope,
    modelScopeChosen: true,
    complexityRouting: profile.complexityRouting,
    forceSetup: profile.forceSetup,
    tierModels: profile.tierModels,
    tierModes: profile.tierModes,
    roleDefaults: profile.roleDefaults,
    failoverOrder: profile.failoverOrder,
    maxTransientRetries: profile.maxTransientRetries,
    runLimits: profile.runLimits,
    budgetPolicy: profile.budgetPolicy,
    verificationCommand: profile.verificationCommand,
    customCommands: profile.customCommands,
    notificationPrefs: profile.notificationPrefs,
    ...(autoLearningPatch as unknown as Partial<AgentStoreState>),
  });
}
