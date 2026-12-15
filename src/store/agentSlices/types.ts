import type { StateCreator } from 'zustand';
import type { TypographySettings } from '@/utils/typography';
import type { BudgetPolicy } from '../../engine/budgets';
import type { RunLimits } from '../../engine/runLimits';
import type {
  ActiveBeamEvent,
  ActivityEvent,
  AgentProfile,
  AgentRole,
  AgentStatus,
  AIModelId,
  AIProviderId,
  ApprovalMode,
  AutonomyLevel,
  ChatImageAttachment,
  ChatUsage,
  CodeDiffFile,
  Complexity,
  CustomChatCommand,
  EmailNotificationConfig,
  GitCommitEntry,
  InstalledGoalBlueprint,
  InstalledPackRecord,
  InternOnboardSpec,
  KanbanTaskCard,
  LearningMode,
  LevelMode,
  ManagerChatMessage,
  MissionPreset,
  MissionState,
  ModelScope,
  NewAgentSpec,
  NotificationPreferences,
  OrchestratorMode,
  ProposedFileChange,
  QADebateMessage,
  RunRecord,
  SentEmailRecord,
  SimulationEvent,
  SOPStage,
  TeamStrategy,
  TerminalLogEntry,
  ThemeMode,
  ThemePreference,
  ViewMode,
} from '../../types';

export interface NetworkWatchState {
  active: boolean;
  provider: string;
  target: 'run' | 'chat';
  checks: number;
  lastCheckedAt?: number;
  nextCheckAt?: number;
  lastError?: string;
}

export interface PendingChatRetryState {
  text: string;
  attachments: string[];
  images: ChatImageAttachment[];
  replyId: string;
  provider: string;
  since: number;
  lastError: string;
}

export interface RosterSlice {
  agents: Record<string, AgentProfile>;
  selectedAgentId: string | null;
  roleDefaults: Record<AgentRole, AIModelId>;

  selectAgent: (agentId: string | null) => void;
  setAgentModelLocked: (agentId: string, locked: boolean) => void;
  setRoleDefault: (role: AgentRole, model: AIModelId) => void;
  reassignModel: (agentId: string, model: AIModelId) => void;
  updateAgent: (
    agentId: string,
    patch: Partial<
      Pick<
        AgentProfile,
        | 'name'
        | 'title'
        | 'specialty'
        | 'focus'
        | 'description'
        | 'systemPrompt'
        | 'capabilities'
        | 'reviewResponsibilities'
        | 'autonomyLevel'
      >
    >,
  ) => void;
  updateAgentPrompt: (agentId: string, systemPrompt: string) => void;
  updateAgentAutonomy: (agentId: string, autonomyLevel: AutonomyLevel) => void;
  addCustomAgent: (spec: NewAgentSpec) => string;
  removeAgent: (agentId: string) => void;
  onboardIntern: (spec: InternOnboardSpec) => string;
  /** Makes another senior the junior's N+1 mentor (reviewer). */
  setMentor: (internId: string, mentorId: string) => void;
  awardInternXp: (internId: string, xpDelta: number, reason: string, skillUnlocked?: string, seniorAgentId?: string) => void;
  graduateIntern: (internId: string) => void;
  resetAgentUsage: () => void;
  setAgentStatus: (agentId: string, status: AgentStatus, currentTask?: string, waitingFor?: AgentProfile['waitingFor'] | null) => void;
  recordAgentCall: (agentId: string, args: { model: string; usage?: ChatUsage; costUSD: number | null; referenceCost?: boolean; note?: string }) => void;
  recordAgentTask: (agentId: string, record: AgentProfile['taskHistory'][number]) => void;
}

export interface MissionSlice {
  activeMission: MissionState | null;
  selectedTaskId: string | null;
  missionPresets: MissionPreset[];
  runHistory: RunRecord[];
  activeCodeDiffs: CodeDiffFile[];
  commitHistory: GitCommitEntry[];
  qaDebateMessages: QADebateMessage[];
  qaRejectLoopCount: number;
  activeBeam: ActiveBeamEvent | null;
  activeBeams: ActiveBeamEvent[];
  isSimulating: boolean;
  isPaused: boolean;
  simulationSpeed: 1 | 2 | 5;
  checkpoints: Record<SOPStage, boolean>;
  isLiveRunning: boolean;
  /** Epoch timestamp when a paused quota-limited run is scheduled to auto-resume. */
  quotaAutoResumeAt: number | null;
  networkWatch: NetworkWatchState | null;

  selectTask: (taskId: string | null) => void;
  setQuotaAutoResumeAt: (at: number | null) => void;
  setNetworkWatch: (watch: NetworkWatchState | null) => void;
  startLiveMission: (mission: MissionState) => void;
  updateMission: (patch: Partial<MissionState>) => void;
  updateTask: (taskId: string, patch: Partial<KanbanTaskCard>) => void;
  setProposedChangeStatus: (changeId: string, status: ProposedFileChange['status']) => void;
  updateProposedChange: (changeId: string, patch: Partial<ProposedFileChange>) => void;
  finalizeRun: (record: RunRecord) => void;
  setLiveRunning: (running: boolean) => void;
  clearRunHistory: () => void;
  launchMission: (missionIdOrCustom: string, customPrompt?: string) => void;
  pauseMission: () => void;
  resumeMission: () => void;
  stepForward: () => void;
  resetMission: () => void;
  setSimulationSpeed: (speed: 1 | 2 | 5) => void;
  toggleCheckpoint: (stage: SOPStage) => void;
  dispatchSimulationEvent: (event: SimulationEvent) => void;
}

export interface ChatAndActivitySlice {
  managerChatMessages: ManagerChatMessage[];
  chatDraft: string;
  chatAttachments: string[];
  chatImages: ChatImageAttachment[];
  pendingChatRetry: PendingChatRetryState | null;
  terminalLogs: TerminalLogEntry[];
  activity: ActivityEvent[];

  appendChatMessage: (msg: Omit<ManagerChatMessage, 'id' | 'timestamp'> & { id?: string }) => string;
  updateChatMessage: (id: string, patch: Partial<ManagerChatMessage> | ((m: ManagerChatMessage) => Partial<ManagerChatMessage>)) => void;
  clearChat: () => void;
  setChatDraft: (draft: string) => void;
  setChatAttachments: (files: string[] | ((prev: string[]) => string[])) => void;
  setChatImages: (images: ChatImageAttachment[] | ((prev: ChatImageAttachment[]) => ChatImageAttachment[])) => void;
  setPendingChatRetry: (pending: PendingChatRetryState | null) => void;
  logActivity: (event: Omit<ActivityEvent, 'id' | 'timestamp'>) => void;
  clearTerminalLogs: () => void;
  addTerminalLog: (entry: Omit<TerminalLogEntry, 'id' | 'timestamp' | 'formattedTime'>) => void;
}

export interface SettingsSlice {
  activeView: ViewMode;
  themeMode: ThemeMode;
  /** The user's choice; `themeMode` is what it resolves to right now. */
  themePreference: ThemePreference;
  isCommandPaletteOpen: boolean;

  orchestratorMode: OrchestratorMode;
  teamStrategy: TeamStrategy;
  maxParallel: number;
  /** Spending, time and loop limits applied to every run. */
  runLimits: RunLimits;
  /** Cross-run monthly spending/token budget and automatic quota-reset resume policy. */
  budgetPolicy: BudgetPolicy;
  /** Automatically pause on connectivity outages and auto-resume when online again. */
  autoResumeOnReconnect: boolean;
  modelScope: ModelScope;
  /** False until the user picks a scope; 0.10.0 saved 'sovereign' as the default for everyone. */
  modelScopeChosen: boolean;
  complexityRouting: boolean;
  tierModels: Partial<Record<Complexity, AIModelId>>;
  /** Preferred (default) or Locked, per pinned level. */
  tierModes: Partial<Record<Complexity, LevelMode>>;
  /** Force my setup: pins and locked agents always win; Sovereign cannot change models. */
  forceSetup: boolean;
  failoverOrder: AIProviderId[];
  maxTransientRetries: number;
  approvalMode: ApprovalMode;
  learningMode: LearningMode;
  /** Automatically extract durable lessons from user messages without manual /remember. */
  autoLearning: boolean;
  /** Automatically create specialist agents when the user introduces uncovered domains. */
  autoCreateSpecialists: boolean;
  settingsSectionRequested: string | null;
  customCommands: CustomChatCommand[];
  installedPacks: InstalledPackRecord[];
  installedGoalBlueprints: InstalledGoalBlueprint[];
  emailConfig: EmailNotificationConfig;
  sentEmails: SentEmailRecord[];
  notificationPrefs: NotificationPreferences;
  verificationCommand: string;
  typography: TypographySettings;

  setActiveView: (view: ViewMode) => void;
  setThemeMode: (mode: ThemeMode) => void;
  setThemePreference: (preference: ThemePreference) => void;
  toggleThemeMode: () => void;
  setTypography: (patch: Partial<TypographySettings>) => void;
  resetTypography: () => void;
  setCommandPaletteOpen: (open: boolean) => void;
  setOrchestratorMode: (mode: OrchestratorMode) => void;
  setTeamStrategy: (strategy: TeamStrategy) => void;
  setMaxParallel: (limit: number) => void;
  setRunLimits: (patch: Partial<RunLimits>) => void;
  setBudgetPolicy: (patch: Partial<BudgetPolicy>) => void;
  setAutoResumeOnReconnect: (on: boolean) => void;
  setModelScope: (scope: ModelScope) => void;
  setComplexityRouting: (on: boolean) => void;
  /** Pin a model for a complexity, or pass '' to go back to the automatic (newest) choice. */
  setTierModel: (tier: Complexity, model: AIModelId) => void;
  setTierMode: (tier: Complexity, mode: LevelMode) => void;
  setForceSetup: (on: boolean) => void;
  setFailoverOrder: (order: AIProviderId[]) => void;
  resetFailoverOrder: () => void;
  setMaxTransientRetries: (count: number) => void;
  setApprovalMode: (mode: ApprovalMode) => void;
  setLearningMode: (mode: LearningMode) => void;
  setAutoLearning: (enabled: boolean) => void;
  setAutoCreateSpecialists: (enabled: boolean) => void;
  requestSettingsSection: (sectionId: string | null) => void;
  upsertCustomCommand: (input: { id?: string; name: string; description?: string; template: string; mode?: OrchestratorMode; sourcePackId?: string }) =>
    | { ok: true; command: CustomChatCommand }
    | { ok: false; field: 'name' | 'template'; error: string };
  removeCustomCommand: (id: string) => void;
  recordInstalledPack: (record: InstalledPackRecord) => void;
  removeInstalledPack: (packId: string) => void;
  addGoalBlueprints: (blueprints: InstalledGoalBlueprint[]) => void;
  removeGoalBlueprint: (id: string) => void;
  updateEmailConfig: (cfg: Partial<EmailNotificationConfig>) => void;
  sendExecutiveEmail: (customSubject?: string) => Promise<SentEmailRecord>;
  updateNotificationPrefs: (patch: Partial<NotificationPreferences>) => void;
  setVerificationCommand: (command: string) => void;
}

export type AgentStoreState = RosterSlice & MissionSlice & ChatAndActivitySlice & SettingsSlice;

export type AgentSliceCreator<T> = StateCreator<AgentStoreState, [['zustand/persist', unknown]], [], T>;
