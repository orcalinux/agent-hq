/**
 * Public facade for the live orchestrator engine.
 *
 * Re-exports the decomposed modules under `./orchestrator/` so all UI components,
 * startup hooks, and test suites keep importing from `@/engine/liveOrchestrator` unchanged.
 */

export { TEXT_ONLY_NOTICE } from './orchestrator/modelCaller';
export { projectToolReply } from './orchestrator/contextBuilder';
export {
  approveAndRun,
  routePlanModels,
  sendToOrchestrator,
  stopChat,
  updatePlan,
} from './orchestrator/planning';
export { extractMentionedFilePaths } from './orchestrator/taskRunner';
export {
  applyProposedChange,
  autoApplyChanges,
  cancelNetworkAutoResume,
  cancelPendingChatRetry,
  cancelQuotaAutoResume,
  checkNetworkNow,
  enableNetworkAutoResumeForCurrentMission,
  enableQuotaAutoResumeForCurrentMission,
  executeRun,
  learnFromRun,
  resumeInterruptedRun,
  resumeRun,
  retryTask,
  revertProposedChange,
  scheduleNetworkAutoResume,
  scheduleQuotaAutoResume,
  stopRun,
} from './orchestrator/lifecycle';
