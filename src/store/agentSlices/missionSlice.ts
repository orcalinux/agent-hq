import { getSOPStageIndex, simulationController } from '../../engine/simulationEngine';
import type { ActiveBeamEvent, AgentStatus, MissionState, ProposedFileChange, SimulationEvent } from '../../types';
import { DEFAULT_CHECKPOINTS, DEFAULT_PRESETS } from '../defaultState';
import { pushTerminalLog, uid } from './shared';
import type { AgentSliceCreator, AgentStoreState, MissionSlice } from './types';

export type { MissionSlice };

function pushBeam(
  activeBeams: ActiveBeamEvent[],
  beam: Omit<ActiveBeamEvent, 'id' | 'timestamp'>,
  now: number,
): Pick<MissionSlice, 'activeBeam' | 'activeBeams'> {
  const entry: ActiveBeamEvent = { ...beam, id: uid('beam'), timestamp: now };
  return { activeBeam: entry, activeBeams: [entry, ...activeBeams.slice(0, 7)] };
}

function mapProposedChanges(
  mission: MissionState | null,
  changeId: string,
  updater: (c: ProposedFileChange) => ProposedFileChange,
): Partial<AgentStoreState> {
  if (!mission) return {};
  return {
    activeMission: {
      ...mission,
      proposedChanges: (mission.proposedChanges ?? []).map((c) => (c.id === changeId ? updater(c) : c)),
    },
  };
}

function applySimulationEvent(state: AgentStoreState, event: SimulationEvent, now: number): Partial<AgentStoreState> | AgentStoreState {
  switch (event.type) {
    case 'STEP_START': {
      const target = state.agents[event.agentId];
      return {
        agents: target
          ? { ...state.agents, [event.agentId]: { ...target, currentTask: event.description, taskProgress: event.progress ?? target.taskProgress } }
          : state.agents,
        activeMission: state.activeMission
          ? { ...state.activeMission, currentStage: event.stage, stageIndex: getSOPStageIndex(event.stage), status: 'running' }
          : null,
      };
    }
    case 'AGENT_STATUS_CHANGED': {
      const target = state.agents[event.agentId];
      if (!target) return state;
      return {
        agents: {
          ...state.agents,
          [event.agentId]: {
            ...target,
            status: event.status,
            currentTask: event.currentTask ?? target.currentTask,
            taskProgress: event.taskProgress ?? target.taskProgress,
            waitingFor: event.waitingFor === null ? undefined : event.waitingFor !== undefined ? event.waitingFor : target.waitingFor,
          },
        },
      };
    }
    case 'THOUGHT_CHUNK': {
      // Simulated thoughts are shown but never counted as token usage.
      const target = state.agents[event.agentId];
      if (!target) return state;
      return {
        agents: { ...state.agents, [event.agentId]: { ...target, thoughtStream: [`[sim] ${event.thought}`, ...target.thoughtStream.slice(0, 29)] } },
      };
    }
    case 'SPEECH_BUBBLE': {
      const target = state.agents[event.agentId];
      if (!target) return state;
      return {
        agents: { ...state.agents, [event.agentId]: { ...target, speechBubble: { text: event.text, type: event.bubbleType, timestamp: now } } },
      };
    }
    case 'BEAM_FIRED':
      return pushBeam(state.activeBeams, event.beam, now);
    case 'TERMINAL_LOG': {
      const agent = event.agentId ? state.agents[event.agentId] : undefined;
      return {
        terminalLogs: pushTerminalLog(
          { level: event.level, text: `[sim] ${event.text}`, agentId: event.agentId, agentName: agent?.name, stage: event.stage },
          state.terminalLogs,
        ),
      };
    }
    case 'CODE_DIFF_READY': {
      const exists = state.activeCodeDiffs.some((d) => d.id === event.file.id);
      return {
        activeCodeDiffs: exists
          ? state.activeCodeDiffs.map((d) => (d.id === event.file.id ? event.file : d))
          : [...state.activeCodeDiffs, event.file],
      };
    }
    case 'COMMIT_CREATED':
      return { commitHistory: [event.commit, ...state.commitHistory] };
    case 'TASK_UPDATED': {
      if (!state.activeMission) return state;
      return {
        activeMission: {
          ...state.activeMission,
          tasks: state.activeMission.tasks.map((t) => (t.id === event.task.id ? { ...t, ...event.task, updatedAt: now } : t)),
        },
      };
    }
    case 'QA_DEBATE_MESSAGE':
      return { qaDebateMessages: [...state.qaDebateMessages, event.debate] };
    case 'QA_REJECT_LOOPBACK': {
      const agents = { ...state.agents };
      if (agents[event.fromAgentId]) agents[event.fromAgentId] = { ...agents[event.fromAgentId], status: 'rejected' };
      if (agents[event.toAgentId]) agents[event.toAgentId] = { ...agents[event.toAgentId], status: 'debating' };
      return {
        agents,
        qaRejectLoopCount: state.qaRejectLoopCount + 1,
        ...pushBeam(
          state.activeBeams,
          { fromAgentId: event.fromAgentId, toAgentId: event.toAgentId, type: 'qa_reject', label: 'QA reject', color: '#DC2626' },
          now,
        ),
        activeMission: state.activeMission
          ? {
              ...state.activeMission,
              currentStage: event.returnToStage,
              stageIndex: getSOPStageIndex(event.returnToStage),
              status: 'qa_loopback',
              qaRejectCount: (state.activeMission.qaRejectCount ?? 0) + 1,
              tasks: state.activeMission.tasks.map((t) =>
                t.id === 'task-4' || t.id === 'task-5' ? { ...t, status: 'rejected', qaFeedback: event.reason } : t,
              ),
            }
          : null,
      };
    }
    case 'QA_APPROVAL_PULSE': {
      const agents = { ...state.agents };
      for (const key of Object.keys(agents)) {
        if (agents[key].role !== 'intern') agents[key] = { ...agents[key], status: 'approved', taskProgress: 100 };
      }
      return {
        agents,
        ...pushBeam(
          state.activeBeams,
          { fromAgentId: 'agent-qa', toAgentId: 'agent-manager', type: 'qa_approve', label: 'QA approved', color: '#059669' },
          now,
        ),
        activeMission: state.activeMission ? { ...state.activeMission, qaCertificate: { ...event.certificate, source: 'simulation' } } : null,
      };
    }
    case 'INTERN_XP_GAINED':
      // Simulated XP is logged only; it does not change persistent intern progress.
      return {
        ...pushBeam(
          state.activeBeams,
          { fromAgentId: event.seniorAgentId || 'agent-frontend', toAgentId: event.internId, type: 'mentorship', label: 'mentorship', color: '#0891B2' },
          now,
        ),
        terminalLogs: pushTerminalLog({ level: 'info', text: `[sim] Intern shadowing: ${event.reason}` }, state.terminalLogs),
      };
    case 'MERMAID_UPDATED':
      return state.activeMission ? { activeMission: { ...state.activeMission, mermaidDiagram: event.mermaidDiagram } } : state;
    case 'MISSION_COMPLETE': {
      const agents = { ...state.agents };
      for (const [id, agent] of Object.entries(agents)) {
        agents[id] = { ...agent, status: agent.status === 'graduated' ? 'graduated' : 'approved', taskProgress: 100, waitingFor: undefined };
      }
      return {
        isSimulating: false,
        isPaused: false,
        agents,
        activeMission: state.activeMission
          ? {
              ...state.activeMission,
              currentStage: 'shipped',
              stageIndex: 4,
              status: 'completed',
              completedAt: now,
              qaCertificate: { ...event.dossier.certificate, source: 'simulation' },
              dossier: event.dossier,
              tasks: state.activeMission.tasks.map((t) => ({ ...t, stage: 'shipped', status: 'completed', progress: 100 })),
            }
          : null,
      };
    }
    default:
      return state;
  }
}

export const createMissionSlice: AgentSliceCreator<MissionSlice> = (set, get) => ({
  activeMission: null,
  selectedTaskId: null,
  missionPresets: DEFAULT_PRESETS,
  runHistory: [],
  activeCodeDiffs: [],
  commitHistory: [],
  qaDebateMessages: [],
  qaRejectLoopCount: 0,
  activeBeam: null,
  activeBeams: [],
  isSimulating: false,
  isPaused: false,
  simulationSpeed: 1,
  checkpoints: DEFAULT_CHECKPOINTS,
  isLiveRunning: false,
  quotaAutoResumeAt: null,
  networkWatch: null,

  selectTask: (taskId) => set({ selectedTaskId: taskId }),
  setQuotaAutoResumeAt: (quotaAutoResumeAt) => set({ quotaAutoResumeAt }),
  setNetworkWatch: (networkWatch) => set({ networkWatch }),

  startLiveMission: (mission) => {
    simulationController.stop();
    set({
      activeMission: mission,
      selectedTaskId: null,
      isSimulating: false,
      isPaused: false,
      isLiveRunning: true,
      qaRejectLoopCount: 0,
      qaDebateMessages: [],
      activeCodeDiffs: [],
      commitHistory: [],
    });
  },

  updateMission: (patch) => set((s) => (s.activeMission ? { activeMission: { ...s.activeMission, ...patch } } : s)),

  updateTask: (taskId, patch) =>
    set((s) =>
      s.activeMission
        ? {
            activeMission: {
              ...s.activeMission,
              tasks: s.activeMission.tasks.map((t) => (t.id === taskId ? { ...t, ...patch, updatedAt: Date.now() } : t)),
            },
          }
        : s,
    ),

  setProposedChangeStatus: (changeId, status) =>
    set((s) =>
      s.activeMission
        ? mapProposedChanges(s.activeMission, changeId, (c) => ({
            ...c,
            status,
            appliedAt: status === 'applied' ? Date.now() : c.appliedAt,
          }))
        : s,
    ),

  updateProposedChange: (changeId, patch) =>
    set((s) => (s.activeMission ? mapProposedChanges(s.activeMission, changeId, (c) => ({ ...c, ...patch })) : s)),

  finalizeRun: (record) =>
    set((s) => ({ runHistory: [record, ...s.runHistory.filter((r) => r.id !== record.id)].slice(0, 100) })),
  setLiveRunning: (running) => set({ isLiveRunning: running }),
  clearRunHistory: () => set({ runHistory: [] }),

  launchMission: (missionIdOrCustom, customPrompt) => {
    if (get().isLiveRunning) return;
    const now = Date.now();
    const plan = simulationController.startMission(
      missionIdOrCustom,
      customPrompt,
      get().simulationSpeed,
      (ev, cursor, total) => {
        get().dispatchSimulationEvent(ev);
        set((s) => (s.activeMission ? { activeMission: { ...s.activeMission, stepIndex: cursor, totalSteps: total } } : s));
      },
      (stage) => {
        const shouldPause = get().checkpoints[stage];
        if (shouldPause) {
          set((s) => ({ isPaused: true, activeMission: s.activeMission ? { ...s.activeMission, status: 'paused' } : null }));
        }
        return shouldPause;
      },
    );
    set((prev) => ({
      isSimulating: true,
      isPaused: false,
      qaRejectLoopCount: 0,
      qaDebateMessages: [],
      activeCodeDiffs: [],
      commitHistory: [],
      selectedTaskId: null,
      agents: Object.fromEntries(
        Object.entries(prev.agents).map(([id, a]) => [id, { ...a, status: 'idle' as AgentStatus, currentTask: undefined, waitingFor: undefined }]),
      ),
      activeMission: {
        id: `sim-${now}`,
        presetId: plan.preset.id,
        source: 'simulation',
        title: plan.preset.title,
        prompt: plan.preset.prompt,
        currentStage: 'briefing',
        stageIndex: 0,
        status: 'running',
        startedAt: now,
        stepIndex: 0,
        totalSteps: plan.events.length,
        tasks: plan.initialTasks,
        mermaidDiagram: plan.preset.mermaidDiagram,
      },
      terminalLogs: pushTerminalLog(
        { level: 'system', text: `[SIMULATION] Demo run started: "${plan.preset.title}" (scripted, no models are called)` },
        prev.terminalLogs,
      ),
    }));
  },

  pauseMission: () => {
    simulationController.pause();
    set((s) => ({ isPaused: true, activeMission: s.activeMission ? { ...s.activeMission, status: 'paused' } : null }));
  },

  resumeMission: () => {
    simulationController.resume();
    set((s) => ({ isPaused: false, isSimulating: true, activeMission: s.activeMission ? { ...s.activeMission, status: 'running' } : null }));
  },

  stepForward: () => {
    const s = get();
    if (!s.activeMission || s.activeMission.source !== 'simulation' || s.activeMission.status === 'completed') {
      get().launchMission('fintech-crypto');
      simulationController.pause();
    }
    simulationController.stepForward();
  },

  resetMission: () => {
    simulationController.stop();
    set((s) => ({
      isSimulating: false,
      isPaused: false,
      activeMission: s.activeMission?.source === 'simulation' ? null : s.activeMission,
      activeCodeDiffs: [],
      commitHistory: [],
      qaDebateMessages: [],
      activeBeam: null,
      activeBeams: [],
      agents: Object.fromEntries(
        Object.entries(s.agents).map(([id, a]) => [
          id,
          { ...a, status: 'idle' as AgentStatus, currentTask: undefined, waitingFor: undefined, speechBubble: undefined },
        ]),
      ),
    }));
  },

  setSimulationSpeed: (speed) => {
    simulationController.setSpeed(speed);
    set({ simulationSpeed: speed });
  },

  toggleCheckpoint: (stage) => set((s) => ({ checkpoints: { ...s.checkpoints, [stage]: !s.checkpoints[stage] } })),

  dispatchSimulationEvent: (event) => {
    const now = Date.now();
    set((state) => applySimulationEvent(state, event, now));
  },
});
