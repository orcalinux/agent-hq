import type { ChatImagePayload } from '@/api/client';
import { resolveAgentModel } from '@/store/useAgentStore';
import { listAvailableModels, useConnectionsStore } from '@/store/useConnectionsStore';
import { useMagpieStore } from '@/store/useMagpieStore';
import { useMemoryStore } from '@/store/useMemoryStore';
import { useModelWatchStore } from '@/store/useModelWatchStore';
import { useProgressStore } from '@/store/useProgressStore';
import { useWorkspaceStore } from '@/store/useWorkspaceStore';
import type {
  AgentProfile,
  ChatImageAttachment,
  ManagerChatMessage,
  MissionState,
  OrchestratorMode,
  OrchestratorPlan,
  ProposedAgent,
  KanbanTaskCard,
  ViewMode,
} from '@/types';
import { providerOfRef, TEAM_MEMORY } from '@/types';
import { autoStartsRuns } from '../approval';
import { autoLearnFromUserMessage, specialistToNewAgentSpec } from '../autoLearning';
import { expandTaskMentions, interpretChatCommand, parseChatCommand } from '../chatCommands';
import { compactToolHistory } from '../computerPolicy';
import { memoryBrief, parseRemember } from '../memory';
import { assignAgentModels, assignPlanModels, hireModel, isGroupRef, taskComplexity } from '../modelRouting';
import { parsePlan, stripThinking, topoOrder, truncate } from '../orchestratorParsing';
import { buildContinuePrompt, computeGoalProgress, progressBrief } from '../progress';
import { parseProjectRequest, PROJECT_TOOL_INSTRUCTIONS } from '../projectTools';
import { isNetworkOutageError } from '../retry';
import { pickModel, suggestMentor } from '../team';
import { cancelPendingChatRetry, scheduleNetworkAutoResume } from './autoResume';
import {
  activeContinuityContext,
  ASK_INSTRUCTIONS,
  attachmentContext,
  availableModels,
  mentionableTasks,
  modelCatalog,
  planInstructions,
  projectContext,
  projectToolReply,
  rosterDescription,
  routing,
  routingPolicy,
} from './contextBuilder';
import { callAgent, toChatImages } from './modelCaller';
import {
  agentsState,
  currentMission,
  getChatController,
  getLifecycleBridge,
  isAbort,
  QA_TASK_ID,
  setChatController,
  throttle,
} from './state';
import { mergeChatUsage } from './taskRunner';

export function stopChat() {
  cancelPendingChatRetry();
  getChatController()?.abort();
}

function createChatStreamUpdater(replyId: string) {
  return throttle((full) => {
    const t = stripThinking(full).trimStart();
    if (!t.startsWith('```project-call') && !'```project-call'.startsWith(t)) {
      agentsState().updateChatMessage(replyId, { text: full });
    }
  }, 120);
}

async function runChatWithProjectTools(args: {
  agent: AgentProfile;
  system: string;
  messages: Array<{ role: 'user' | 'assistant'; content: string; images?: ChatImagePayload[] }>;
  signal: AbortSignal;
  onDelta: (full: string) => void;
  note: string;
  toolNotice?: string;
  maxProjectTurns: number;
}) {
  let result = await callAgent(args.agent, {
    system: args.system,
    messages: args.messages,
    signal: args.signal,
    onDelta: args.onDelta,
    note: args.note,
    toolNotice: args.toolNotice,
  });
  let totalUsage = result.usage;
  let totalLatencyMs = result.latencyMs;
  for (let turn = 0; turn < args.maxProjectTurns; turn++) {
    const parsed = parseProjectRequest(result.text);
    if (!parsed) break;
    args.messages.push({ role: 'assistant', content: result.text }, { role: 'user', content: await projectToolReply(parsed) });
    compactToolHistory(args.messages, 4);
    result = await callAgent(args.agent, {
      system: args.system,
      messages: args.messages,
      signal: args.signal,
      onDelta: args.onDelta,
      note: args.note,
      toolNotice: args.toolNotice,
    });
    totalUsage = mergeChatUsage(totalUsage, result.usage);
    totalLatencyMs += result.latencyMs;
  }
  return { result, totalUsage, totalLatencyMs };
}

async function runSideChat(args: {
  agent: AgentProfile;
  prompt: string;
  userText: string;
  attachments: string[];
  images?: ChatImageAttachment[];
  sideQuestion: boolean;
  speakerId?: string;
  speakerName?: string;
}) {
  const store = agentsState();
  const { agent, prompt, userText, attachments, images, sideQuestion } = args;
  store.appendChatMessage({
    sender: 'user',
    text: userText,
    mode: 'ask',
    sideQuestion,
    attachedFiles: attachments.length ? attachments : undefined,
    attachedImages: images?.length ? images : undefined,
  });
  const model = resolveAgentModel(agent, store.roleDefaults);
  const replyId = store.appendChatMessage({
    sender: 'manager',
    text: '',
    mode: 'ask',
    model,
    streaming: true,
    sideQuestion,
    speakerId: args.speakerId ?? agent.id,
    speakerName: args.speakerName ?? agent.name,
  });

  getChatController()?.abort();
  const controller = new AbortController();
  setChatController(controller);

  const expandedPrompt = expandTaskMentions(prompt, mentionableTasks());
  const content = `${expandedPrompt}${await attachmentContext(attachments)}`;
  const [lessons, progress] = await Promise.all([memoryBrief(agent.id, prompt), progressBrief()]);
  const specialtyNote = agent.specialty ? `\nSpecialty: ${agent.specialty}` : '';
  const focusNote = agent.focus ? `\nDomain focus: ${agent.focus}` : '';
  const roleLabel = agent.id === 'agent-manager'
    ? ASK_INSTRUCTIONS
    : `Mode: ASK (specialist consultation as ${agent.name}, ${agent.title}). Answer directly from your expertise and inspect project files with project-call if needed. Do not claim to have edited files.`;
  const continuity = activeContinuityContext(currentMission(), false);
  const system = `${agent.systemPrompt}${specialtyNote}${focusNote}${lessons}${progress}${continuity}\n\n${roleLabel}\n\nTeam roster (id | name | title):\n${rosterDescription()}\n\n${projectContext()}`;
  const update = createChatStreamUpdater(replyId);

  try {
    const sideImages = toChatImages(images);
    const sideMessages: Array<{ role: 'user' | 'assistant'; content: string; images?: ChatImagePayload[] }> = [
      { role: 'user', content, ...(sideImages ? { images: sideImages } : {}) },
    ];
    const note = sideQuestion ? 'Side question (/btw)' : `Consult @${agent.name}`;
    const { result, totalUsage, totalLatencyMs } = await runChatWithProjectTools({
      agent,
      system,
      messages: sideMessages,
      signal: controller.signal,
      onDelta: update,
      note,
      toolNotice: PROJECT_TOOL_INSTRUCTIONS,
      maxProjectTurns: 4,
    });
    update.flush();
    agentsState().updateChatMessage(replyId, {
      text: result.text,
      streaming: false,
      usage: totalUsage,
      latencyMs: totalLatencyMs,
      model: result.model,
    });
  } catch (err) {
    update.flush();
    agentsState().updateChatMessage(replyId, (m) => ({
      streaming: false,
      error: isAbort(err) ? 'Stopped.' : (err as Error).message,
      text: m.text,
    }));
  } finally {
    if (getChatController() === controller) setChatController(null);
  }
}

async function handleProgressAction(
  action: { type: 'progress' } | { type: 'checkpoint'; note: string } | { type: 'continue'; prompt?: string },
  attachments: string[],
  images: ChatImageAttachment[],
) {
  const store = agentsState();
  const p = useProgressStore.getState();
  if (!p.loaded) await p.load();
  if (action.type === 'checkpoint') {
    try {
      const cp = await useProgressStore.getState().addCheckpoint({ summary: action.note, nextHandoff: action.note, source: 'manual' });
      agentsState().appendChatMessage({ sender: 'system', text: `Saved checkpoint [${cp.id}] on active goal.` });
    } catch (err) {
      agentsState().appendChatMessage({ sender: 'system', text: `Could not save checkpoint: ${(err as Error).message}` });
    }
    return;
  }
  const latest = useProgressStore.getState();
  const goal = latest.goals.find((g) => g.id === latest.activeGoalId);
  if (action.type === 'progress') {
    if (!goal) {
      agentsState().appendChatMessage({
        sender: 'system',
        text: 'No active persistent progress goal. Open Tasks → Progress (or Settings → Modular packs for goal blueprints) to start tracking a multi-step goal.',
      });
    } else {
      const stats = computeGoalProgress(goal);
      const cp = goal.checkpoints[goal.checkpoints.length - 1];
      const nextItems = goal.items.filter((i) => i.status !== 'verified').slice(0, 5).map((i) => `- [${i.status}] ${i.title}`).join('\n');
      agentsState().appendChatMessage({
        sender: 'system',
        text: [
          `Goal "${goal.title}" [${goal.id}] — ${stats.verified}/${stats.total} verified (${stats.percentVerified}% verified, ${stats.percentDone}% done)`,
          cp ? `Last checkpoint: ${cp.summary}\nNext handoff: ${cp.nextHandoff}` : 'No checkpoints recorded yet.',
          nextItems ? `Next items:\n${nextItems}` : 'All checklist items are verified.',
        ].join('\n'),
      });
    }
    return;
  }
  if (!goal) {
    agentsState().appendChatMessage({
      sender: 'system',
      text: 'No active persistent progress goal to continue. Create one in Tasks → Progress first.',
    });
    return;
  }
  if (store.orchestratorMode === 'ask') store.setOrchestratorMode('plan');
  const nextPrompt = buildContinuePrompt(goal, action.prompt);
  return sendToOrchestrator(nextPrompt, attachments, { skipCommands: true, suppressUserEcho: true, images });
}

async function handleChatCommand(
  command: NonNullable<ReturnType<typeof parseChatCommand>>,
  text: string,
  attachments: string[],
  images: ChatImageAttachment[],
  mode: OrchestratorMode,
  sovereign: AgentProfile,
) {
  const store = agentsState();
  const workspace = useWorkspaceStore.getState();
  const projectName = (workspace.root || '').replace(/[\\/]+$/, '').split(/[\\/]/).pop() || '';
  const result = interpretChatCommand(command, {
    mode,
    approval: store.approvalMode,
    strategy: store.teamStrategy,
    running: store.isLiveRunning,
    sovereignModel: resolveAgentModel(sovereign, store.roleDefaults) ?? '',
    agents: store.agents,
    availableModels: listAvailableModels(useConnectionsStore.getState().providers).map((m) => ({ ref: m.ref, label: m.label })),
    customCommands: store.customCommands,
    activeFile: workspace.activePath ?? '',
    projectName,
  });
  const handledBySideChat = result.actions.some((a) => a.type === 'btw' || a.type === 'consult');
  if (command.name !== 'clear' && command.name !== 'new' && !handledBySideChat) {
    store.appendChatMessage({
      sender: 'user',
      text,
      mode,
      attachedFiles: attachments.length ? attachments : undefined,
      attachedImages: images.length ? images : undefined,
    });
  }
  for (const action of result.actions) {
    if (action.type === 'mode') store.setOrchestratorMode(action.mode);
    else if (action.type === 'approval') store.setApprovalMode(action.mode);
    else if (action.type === 'strategy') store.setTeamStrategy(action.strategy);
    else if (action.type === 'model') store.reassignModel(action.agentId, action.model);
    else if (action.type === 'clear') {
      getChatController()?.abort();
      store.clearChat();
    } else if (action.type === 'stop') {
      getChatController()?.abort();
      getLifecycleBridge().stopRun();
    } else if (action.type === 'resume') void getLifecycleBridge().resumeRun();
    else if (action.type === 'open') store.setActiveView(action.view as ViewMode);
    else if (action.type === 'progress' || action.type === 'checkpoint' || action.type === 'continue') {
      return handleProgressAction(action, attachments, images);
    } else if (action.type === 'btw') {
      await runSideChat({ agent: sovereign, prompt: action.prompt, userText: text, attachments, images, sideQuestion: true });
      return;
    } else if (action.type === 'consult') {
      const specialist = store.agents[action.agentId];
      if (specialist) {
        await runSideChat({
          agent: specialist,
          prompt: action.prompt,
          userText: text,
          attachments,
          images,
          sideQuestion: false,
          speakerId: specialist.id,
          speakerName: specialist.name,
        });
        return;
      }
    }
  }
  const message = result.error ?? result.reply;
  if (message) agentsState().appendChatMessage({ sender: 'system', text: message });
  if (result.prompt) return sendToOrchestrator(result.prompt, attachments, { skipCommands: true, suppressUserEcho: true, images });
}

async function handleRememberCommand(
  remember: NonNullable<ReturnType<typeof parseRemember>>,
  text: string,
  mode: OrchestratorMode,
) {
  const store = agentsState();
  store.appendChatMessage({ sender: 'user', text, mode });
  if ('error' in remember) {
    store.appendChatMessage({ sender: 'system', text: remember.error });
    return;
  }
  const owner = remember.agentId === 'team' ? 'the team' : store.agents[remember.agentId]?.name ?? remember.agentId;
  try {
    const res = await useMemoryStore.getState().add([{ agentId: remember.agentId, kind: 'convention', text: remember.text, source: 'user' }]);
    agentsState().appendChatMessage({ sender: 'system', text: res.added.length ? `Saved to ${owner}'s memory. It is used on every relevant task from now on.` : `${owner} already knew that; the lesson was reinforced.` });
    agentsState().logActivity({ kind: 'learning', level: 'success', agentId: remember.agentId === 'team' ? undefined : remember.agentId, text: `You taught ${owner}: ${truncate(remember.text, 100)}` });
  } catch (err) {
    agentsState().appendChatMessage({ sender: 'system', text: `Could not save to memory: ${(err as Error).message}` });
  }
}

function buildChatHistory(
  managerChatMessages: ManagerChatMessage[],
  options?: { suppressUserEcho?: boolean; reuseReplyId?: string },
) {
  const sourceMessages = options?.reuseReplyId
    ? (() => {
        const idx = managerChatMessages.findIndex((m) => m.id === options.reuseReplyId);
        if (idx < 0) return managerChatMessages;
        const before = managerChatMessages.slice(0, idx);
        const after = managerChatMessages.slice(idx + 1);
        const trimmedBefore = options.suppressUserEcho && before.at(-1)?.sender === 'user' ? before.slice(0, -1) : before;
        return [...trimmedBefore, ...after];
      })()
    : options?.suppressUserEcho && managerChatMessages.at(-1)?.sender === 'user'
      ? managerChatMessages.slice(0, -1)
      : managerChatMessages;
  const recentRaw = sourceMessages
    .filter((m) => (m.sender === 'user' || m.sender === 'manager') && !m.error && !m.streaming && !m.pendingRetry && m.text && !m.sideQuestion)
    .slice(-16);
  const recentImageMsgIds = new Set(
    recentRaw
      .filter((m) => m.sender === 'user' && m.attachedImages?.some((img) => Boolean(img.data)))
      .slice(-2)
      .map((m) => m.id),
  );
  return recentRaw.map((m) => {
    const msgImages = m.sender === 'user' && recentImageMsgIds.has(m.id) ? toChatImages(m.attachedImages) : undefined;
    return {
      role: (m.sender === 'user' ? 'user' : 'assistant') as 'user' | 'assistant',
      content: m.plan
        ? `[Proposed plan] ${m.plan.summary}`
        : m.sender === 'manager' && m.speakerName && m.speakerId && m.speakerId !== 'agent-manager'
          ? `[${m.speakerName}]: ${m.text}`
          : m.text,
      ...(msgImages ? { images: msgImages } : {}),
    };
  });
}

async function runAutoLearningBeforePlan(text: string): Promise<void> {
  const store = agentsState();
  if (store.autoLearning === false || !text.trim()) return;

  const memory = useMemoryStore.getState();
  if (!memory.loaded) {
    try {
      await memory.load();
    } catch {
      // Never block chat if memory API is unreachable.
    }
  }
  const currentMemory = useMemoryStore.getState();
  if (currentMemory.error) return;
  const existingLessons = Array.isArray(currentMemory.lessons) ? currentMemory.lessons : [];

  try {
    const result = await autoLearnFromUserMessage({
      text,
      agents: agentsState().agents,
      existingLessons,
      autoLearningEnabled: agentsState().autoLearning !== false,
      autoCreateSpecialistsEnabled: agentsState().autoCreateSpecialists !== false,
      createSpecialist: (spec) => {
        const current = agentsState();
        const available = availableModels().map((m) => m.ref);
        const sovereignModel = resolveAgentModel(current.agents['agent-manager'], current.roleDefaults);
        const model = pickModel(undefined, spec.baseRole, current.roleDefaults, sovereignModel, available);
        const prevSelected = current.selectedAgentId;
        const newId = current.addCustomAgent({ ...specialistToNewAgentSpec(spec), model });
        if (agentsState().selectedAgentId !== prevSelected) {
          agentsState().selectAgent(prevSelected);
        }
        agentsState().logActivity({
          kind: 'learning',
          level: 'info',
          agentId: newId,
          text: `Auto-created specialist ${spec.name} (${spec.specialty})`,
        });
        return newId;
      },
      addLessons: async (inputs) => {
        try {
          const res = await useMemoryStore.getState().add(inputs);
          return {
            added: Array.isArray(res?.added) ? res.added : [],
            reinforced: Array.isArray(res?.reinforced) ? res.reinforced : [],
          };
        } catch (err) {
          agentsState().logActivity({
            kind: 'learning',
            level: 'warn',
            text: `Could not save auto-learned lessons: ${(err as Error).message}`,
          });
          return { added: [], reinforced: [] };
        }
      },
    });

    const agents = agentsState().agents;
    const byAgent = new Map<string, typeof result.lessonsAdded>();
    for (const lesson of result.lessonsAdded) {
      const list = byAgent.get(lesson.agentId) ?? [];
      list.push(lesson);
      byAgent.set(lesson.agentId, list);
    }
    for (const [agentId, items] of byAgent) {
      const who = agentId === TEAM_MEMORY ? 'Team memory' : agents[agentId]?.name ?? agentId;
      const summary =
        items.length === 1
          ? `Auto-learned for ${who}: ${truncate(items[0].text, 90)}`
          : `Auto-learned ${items.length} lessons for ${who}`;
      agentsState().logActivity({
        kind: 'learning',
        level: 'success',
        agentId: agentId === TEAM_MEMORY ? undefined : agentId,
        text: summary,
      });
    }
    if (result.reinforcedCount > 0) {
      agentsState().logActivity({
        kind: 'learning',
        level: 'info',
        text:
          result.reinforcedCount === 1
            ? 'Confirmed known lesson again'
            : `Confirmed ${result.reinforcedCount} known lessons again`,
      });
    }
  } catch {
    // Auto-learning is strictly best-effort and must never interrupt chat.
  }
}

export async function sendToOrchestrator(
  text: string,
  attachments: string[] = [],
  options?: { skipCommands?: boolean; suppressUserEcho?: boolean; images?: ChatImageAttachment[]; reuseReplyId?: string },
) {
  const store = agentsState();
  if (!options?.reuseReplyId) {
    cancelPendingChatRetry({ silent: true });
  }
  const mode = store.orchestratorMode;
  const sovereign = store.agents['agent-manager'];
  const images = options?.images ?? [];
  if (!sovereign) return;
  const command = options?.skipCommands ? null : parseChatCommand(text, store.customCommands);
  if (command) {
    await handleChatCommand(command, text, attachments, images, mode, sovereign);
    return;
  }
  const remember = options?.skipCommands ? null : parseRemember(text, store.agents);
  if (remember) {
    await handleRememberCommand(remember, text, mode);
    return;
  }

  const history = buildChatHistory(store.managerChatMessages, options);

  if (!options?.suppressUserEcho) {
    store.appendChatMessage({
      sender: 'user',
      text,
      mode,
      attachedFiles: attachments.length ? attachments : undefined,
      attachedImages: images.length ? images : undefined,
    });
  }
  const model = resolveAgentModel(sovereign, store.roleDefaults);
  let replyId: string;
  if (options?.reuseReplyId && store.managerChatMessages.some((m) => m.id === options.reuseReplyId)) {
    replyId = options.reuseReplyId;
    store.updateChatMessage(replyId, { text: '', mode, model, streaming: true, pendingRetry: false, error: undefined });
  } else {
    replyId = store.appendChatMessage({ sender: 'manager', text: '', mode, model, streaming: true });
  }

  getChatController()?.abort();
  const controller = new AbortController();
  setChatController(controller);

  if (!options?.suppressUserEcho && !options?.reuseReplyId && store.autoLearning !== false && text.trim()) {
    await runAutoLearningBeforePlan(text);
  }

  if (mode !== 'ask' && useMagpieStore.getState().enabled) await useMagpieStore.getState().loadQuotas(true);
  const content = `${expandTaskMentions(text, mentionableTasks())}${await attachmentContext(attachments)}`;
  const [lessons, progress] = await Promise.all([memoryBrief(sovereign.id, text), progressBrief()]);
  const continuity = activeContinuityContext(currentMission(), false);
  const system = `${sovereign.systemPrompt}${lessons}${progress}${continuity}\n\n${mode === 'ask' ? ASK_INSTRUCTIONS : planInstructions(store.teamStrategy, store.complexityRouting)}\n\nTeam roster (id | name | title):\n${rosterDescription()}\n\n${mode === 'ask' ? '' : modelCatalog() + '\n\n'}${projectContext()}`;
  const update = createChatStreamUpdater(replyId);

  try {
    const currentImages = toChatImages(images);
    const planMessages: Array<{ role: 'user' | 'assistant'; content: string; images?: ChatImagePayload[] }> = [
      ...history,
      { role: 'user', content, ...(currentImages ? { images: currentImages } : {}) },
    ];
    const toolNotice = mode === 'ask' ? undefined : PROJECT_TOOL_INSTRUCTIONS;
    const { result, totalUsage, totalLatencyMs } = await runChatWithProjectTools({
      agent: sovereign,
      system,
      messages: planMessages,
      signal: controller.signal,
      onDelta: update,
      note: `Chat (${mode})`,
      toolNotice,
      maxProjectTurns: mode === 'ask' ? 0 : 6,
    });
    update.flush();
    const patch: Partial<ManagerChatMessage> = {
      text: result.text,
      streaming: false,
      usage: totalUsage,
      latencyMs: totalLatencyMs,
      model: result.model,
    };
    if (mode !== 'ask') {
      try {
        const plan = parsePlan(result.text, agentsState().agents, availableModels().map((m) => m.ref));
        if (agentsState().teamStrategy === 'fixed' && plan.newAgents?.length) {
          const keys = new Set(plan.newAgents.map((n) => n.key));
          plan.tasks = plan.tasks.map((t) => (keys.has(t.agentId) ? { ...t, agentId: 'agent-manager' } : t));
          plan.newAgents = [];
        }
        patch.plan = routePlanModels(plan);
      } catch (err) {
        patch.planError = `Could not read a plan from the response: ${(err as Error).message}`;
      }
    }
    agentsState().updateChatMessage(replyId, patch);
    const now = agentsState();
    if (patch.plan && autoStartsRuns(now.approvalMode, mode) && !now.isLiveRunning && !now.isSimulating) {
      now.appendChatMessage({ sender: 'system', text: 'Full access is on: running the plan without waiting for approval.' });
      now.logActivity({ kind: 'info', level: 'warn', text: 'Full access: plan started without approval' });
      void approveAndRun(replyId).catch((err) => agentsState().appendChatMessage({ sender: 'system', text: `Could not start the run: ${(err as Error).message}` }));
    }
  } catch (err) {
    update.flush();
    const message = (err as Error)?.message ?? '';
    const offlineNow = typeof navigator !== 'undefined' && navigator.onLine === false;
    const isOutage = !isAbort(err)
      && (Boolean((err as { networkOutage?: boolean })?.networkOutage) || isNetworkOutageError(message) || offlineNow);
    if (isOutage && agentsState().autoResumeOnReconnect !== false) {
      const provider = (err as { provider?: string })?.provider || providerOfRef(model) || model || 'provider';
      agentsState().setPendingChatRetry({
        text,
        attachments,
        images,
        replyId,
        provider,
        since: Date.now(),
        lastError: message || 'Network connection lost.',
      });
      agentsState().updateChatMessage(replyId, (m) => ({
        streaming: false,
        pendingRetry: true,
        error: undefined,
        text: m.text,
      }));
      agentsState().logActivity({
        kind: 'info',
        level: 'warn',
        text: `Sovereign lost connection to ${provider} — saved request and watching for internet to auto-retry.`,
        model,
      });
      scheduleNetworkAutoResume('chat', provider);
      return;
    }
    agentsState().updateChatMessage(replyId, (m) => ({
      streaming: false,
      pendingRetry: false,
      error: isAbort(err) ? 'Stopped.' : message,
      text: m.text,
    }));
  } finally {
    if (getChatController() === controller) setChatController(null);
  }
}

export function updatePlan(messageId: string, plan: OrchestratorPlan) {
  agentsState().updateChatMessage(messageId, { plan });
}

const ROLE_PLACEMENT: Record<ProposedAgent['role'], { department: AgentProfile['department']; room: AgentProfile['roomLocation'] }> = {
  architect: { department: 'Architecture', room: 'Architecture Lab' },
  frontend: { department: 'Engineering', room: 'Dev Bay' },
  backend: { department: 'Engineering', room: 'Dev Bay' },
  qa: { department: 'Quality & Security', room: 'QA Vault' },
};

/**
 * With routing by complexity, every task without a deliberate model gets the model for its complexity
 * (juniors default to simple work). Models outside the allowed scope are replaced the same way.
 */
export function routePlanModels(plan: OrchestratorPlan): OrchestratorPlan {
  const store = agentsState();
  const { models, tiers, peers } = routing();
  const allowed = new Set(models.map((m) => m.ref));
  const policy = routingPolicy(models);
  void useMagpieStore.getState().sync();
  const newAgents = plan.newAgents?.map((agent) => ({
    ...agent,
    model: hireModel(agent, allowed, policy, store.complexityRouting ? tiers : {}),
  }));
  if (!store.complexityRouting) return { ...plan, newAgents, tasks: assignAgentModels(plan.tasks, allowed, policy) };
  const juniorKeys = new Set((plan.newAgents ?? []).filter((n) => n.junior).map((n) => n.key));
  return {
    ...plan,
    newAgents,
    tasks: assignPlanModels(plan.tasks, { tiers, peers }, allowed, (t) => juniorKeys.has(t.agentId) || Boolean(store.agents[t.agentId]?.internship?.isIntern), policy),
  };
}

/** Creates the agents Sovereign proposed for this plan and points their tasks at the new agent ids. */
export function materializeNewAgents(plan: OrchestratorPlan): OrchestratorPlan {
  const proposed = plan.newAgents ?? [];
  if (!proposed.length) return plan;
  const store = agentsState();
  const idFor = new Map<string, string>();
  const available = availableModels().map((m) => m.ref);
  const sovereignModel = resolveAgentModel(store.agents['agent-manager'], store.roleDefaults);
  const ordered = [...proposed.filter((p) => !p.junior), ...proposed.filter((p) => p.junior)];
  for (const p of ordered) {
    const existing = Object.values(store.agents).find((a) => a.name.toLowerCase() === p.name.toLowerCase());
    if (existing) {
      idFor.set(p.key, existing.id);
      continue;
    }
    const place = ROLE_PLACEMENT[p.role];
    const roleDefaults = agentsState().roleDefaults;
    const model = pickModel(p.model, p.junior ? 'intern' : p.role, roleDefaults, sovereignModel, available) || pickModel(undefined, p.role, roleDefaults, sovereignModel, available);
    if (p.junior) {
      const specialty = p.specialty || p.title;
      const current = agentsState().agents;
      const asked = p.mentor ? (idFor.get(p.mentor) ?? p.mentor) : '';
      const mentorId = current[asked] && !current[asked].internship?.isIntern ? asked : suggestMentor(current, specialty, p.role);
      const id = store.onboardIntern({ name: p.name, specialty, baseRole: p.role, focus: p.focus, mentorId, model, systemPrompt: p.systemPrompt });
      idFor.set(p.key, id);
      store.logActivity({ kind: 'info', level: 'info', agentId: id, text: `Sovereign added junior ${p.name} (${specialty}), mentored by ${agentsState().agents[mentorId]?.name ?? mentorId}${p.reason ? `: ${p.reason}` : ''}` });
      continue;
    }
    const id = store.addCustomAgent({ name: p.name, role: p.role, title: p.title, specialty: p.specialty, focus: p.focus, department: place.department, roomLocation: place.room, model, systemPrompt: p.systemPrompt });
    idFor.set(p.key, id);
    store.logActivity({ kind: 'info', level: 'info', agentId: id, text: `Sovereign added ${p.name} (${p.title})${p.reason ? `: ${p.reason}` : ''}` });
  }
  agentsState().selectAgent(null);
  return { ...plan, newAgents: [], tasks: plan.tasks.map((t) => (idFor.has(t.agentId) ? { ...t, agentId: idFor.get(t.agentId)! } : t)) };
}

export function buildMission(plan: OrchestratorPlan, request: string, contextFiles?: string[], contextImages?: ChatImageAttachment[]): MissionState {
  const now = Date.now();
  const id = `run-${now.toString(36)}`;
  const agents = agentsState().agents;
  const tasks: KanbanTaskCard[] = topoOrder(plan.tasks).map((t) => {
    const agent = agents[t.agentId];
    const mentorId = agent?.internship?.isIntern ? agent.internship.mentorId : undefined;
    return {
      id: t.id,
      title: t.title,
      description: t.description,
      stage: t.stage,
      assignedAgentId: t.agentId,
      status: 'pending',
      priority: t.priority,
      model: t.model,
      complexity: t.complexity,
      progress: 0,
      tags: [],
      dependsOn: t.dependsOn,
      dependsOnAgentName: t.dependsOn.length ? t.dependsOn.join(', ') : undefined,
      n1ReviewerId: mentorId,
      n1ReviewerName: mentorId ? agents[mentorId]?.name : undefined,
      n1ReviewStatus: mentorId ? 'pending' : undefined,
      attempts: 0,
      updatedAt: now,
    };
  });
  tasks.push({
    id: QA_TASK_ID,
    title: 'QA & security review',
    description: 'Sentinel reviews all task outputs and either approves the run or sends tasks back to implementation.',
    stage: 'qa_review',
    assignedAgentId: 'agent-qa',
    status: 'pending',
    priority: 'high',
    progress: 0,
    tags: ['gate'],
    dependsOn: plan.tasks.map((t) => t.id),
    attempts: 0,
    updatedAt: now,
  });
  return {
    id,
    presetId: 'live',
    source: 'live',
    title: plan.summary ? truncate(plan.summary.split(/(?<=\.)\s/)[0], 120) : truncate(request, 120),
    prompt: request,
    contextFiles: contextFiles?.length ? contextFiles : undefined,
    contextImages: contextImages?.length ? contextImages : undefined,
    currentStage: 'briefing',
    stageIndex: 0,
    status: 'running',
    startedAt: now,
    stepIndex: 0,
    totalSteps: tasks.length,
    tasks,
    mermaidDiagram: '',
    proposedChanges: [],
    qaRejectCount: 0,
  };
}

export function recordDecisions(plan: OrchestratorPlan) {
  const store = agentsState();
  const juniors = new Set((plan.newAgents ?? []).filter((n) => n.junior).map((n) => n.key));
  const at = Date.now();
  useModelWatchStore.getState().recordDecisions(
    plan.tasks.map((t) => ({
      at,
      task: t.title,
      agent: store.agents[t.agentId]?.name ?? plan.newAgents?.find((n) => n.key === t.agentId)?.name ?? t.agentId,
      tier: taskComplexity(t, juniors.has(t.agentId) || Boolean(store.agents[t.agentId]?.internship?.isIntern)),
      model: t.model || resolveAgentModel(store.agents[t.agentId], store.roleDefaults) || '',
      source: t.modelSource ?? (t.model ? 'sovereign' : 'agent'),
      ...(t.modelReason ? { reason: t.modelReason } : {}),
      ...(isGroupRef(t.model) ? { viaMagpie: true } : {}),
    })),
  );
}

export async function approveAndRun(messageId: string) {
  const store = agentsState();
  if (store.isLiveRunning || store.isSimulating) throw new Error('Another run is in progress.');
  const msg = store.managerChatMessages.find((m) => m.id === messageId);
  if (!msg?.plan) return;
  const idx = store.managerChatMessages.findIndex((m) => m.id === messageId);
  const requestMessage = [...store.managerChatMessages.slice(0, idx)].reverse().find((m) => m.sender === 'user');
  const request = requestMessage?.text ?? msg.plan.summary;
  recordDecisions(msg.plan);
  const plan = materializeNewAgents(msg.plan);
  const mission = buildMission(plan, request, requestMessage?.attachedFiles, requestMessage?.attachedImages);
  store.updateChatMessage(messageId, { plan: { ...plan, status: 'executed', runId: mission.id } });
  store.setOrchestratorMode('build');
  store.startLiveMission(mission);
  store.logActivity({ kind: 'run', level: 'info', runId: mission.id, text: `Run started: ${mission.title} (${mission.tasks.length} tasks)` });
  store.appendChatMessage({ sender: 'system', text: `Execution started — ${mission.tasks.length} tasks. Follow progress in Tasks or the activity panel.` });
  await getLifecycleBridge().executeRun();
}
