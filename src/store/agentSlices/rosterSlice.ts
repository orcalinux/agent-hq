import { usageCounts } from '@/utils/usage';
import { applyInternXpGain, createNewInternProfile, promoteGraduatedIntern } from '../../engine/internshipSystem';
import { juniorsOf, mentorCandidates, suggestMentor } from '../../engine/team';
import type { AgentProfile, AgentRole, AIModelId, Complexity, ModelInfo, TerminalLogEntry } from '../../types';
import { CORE_AGENT_IDS, DEFAULT_AGENTS, DEFAULT_ROLE_MODELS, emptyUsage } from '../defaultState';
import { pushTerminalLog, uid } from './shared';
import type { AgentSliceCreator, AgentStoreState, RosterSlice } from './types';

export { DEFAULT_AGENTS, uid };
export type { RosterSlice };

/** Reassigns a junior agent's N+1 mentor while updating any pending mentor-wait metadata. */
export function withMentor(junior: AgentProfile, mentor: AgentProfile): AgentProfile {
  const old = junior.internship!.mentorId;
  return {
    ...junior,
    internship: { ...junior.internship!, mentorId: mentor.id },
    waitingFor:
      junior.waitingFor && junior.waitingFor.agentId === old
        ? { ...junior.waitingFor, agentId: mentor.id, agentName: `${mentor.name} (N+1 Mentor)` }
        : junior.waitingFor,
  };
}

/** Reassigns any interns whose mentor was removed to the best remaining senior candidate. */
export function reassignOrphanedJuniors(
  agents: Record<string, AgentProfile>,
  removedAgentIds: Iterable<string>,
  logs: TerminalLogEntry[],
): { agents: Record<string, AgentProfile>; logs: TerminalLogEntry[] } {
  const nextAgents = { ...agents };
  let nextLogs = logs;
  for (const removedId of removedAgentIds) {
    for (const junior of juniorsOf(nextAgents, removedId)) {
      const nextMentorId = suggestMentor(nextAgents, junior.internship!.specialty, junior.internship!.baseRole);
      if (!nextMentorId) continue;
      const mentor = nextAgents[nextMentorId];
      nextAgents[junior.id] = withMentor(junior, mentor);
      nextLogs = pushTerminalLog(
        { level: 'info', agentId: junior.id, agentName: junior.name, text: `${junior.name} is now mentored by ${mentor.name}` },
        nextLogs,
      );
    }
  }
  return { agents: nextAgents, logs: nextLogs };
}

/** The model an agent actually runs on: its own override, else the default for its role. */
export function resolveAgentModel(agent: AgentProfile | undefined, roleDefaults: Record<AgentRole, AIModelId>): AIModelId {
  if (!agent) return '';
  return agent.model || roleDefaults[agent.role] || '';
}

type RosterStoreLike = {
  getState: () => Pick<AgentStoreState, 'agents' | 'roleDefaults' | 'tierModels'>;
  setState: (partial: Partial<Pick<AgentStoreState, 'agents' | 'roleDefaults' | 'tierModels'>>) => void;
};

let boundRosterStore: RosterStoreLike | null = null;

/** Binds the composed store instance so canonicalization avoids circular module imports. */
export function bindRosterStore(store: RosterStoreLike): void {
  boundRosterStore = store;
}

/** Rewrites legacy alias model references on agents, role defaults, and tiers to canonical refs. */
export function canonicalizeAgentModels(models: ModelInfo[]): void {
  if (!boundRosterStore) return;
  const redirects = new Map(models.filter((model) => model.canonicalRef).map((model) => [model.ref, model.canonicalRef!]));
  if (redirects.size === 0) return;
  const state = boundRosterStore.getState();
  let changed = false;
  const resolve = (ref: AIModelId) => {
    const next = redirects.get(ref) ?? ref;
    if (next !== ref) changed = true;
    return next;
  };
  const agents = Object.fromEntries(Object.entries(state.agents).map(([id, agent]) => [id, { ...agent, model: resolve(agent.model) }]));
  const roleDefaults = Object.fromEntries(Object.entries(state.roleDefaults).map(([role, ref]) => [role, resolve(ref)])) as Record<AgentRole, AIModelId>;
  const tierModels = Object.fromEntries(
    Object.entries(state.tierModels).map(([tier, ref]) => [tier, ref ? resolve(ref) : ref]),
  ) as Partial<Record<Complexity, AIModelId>>;
  if (changed) boundRosterStore.setState({ agents, roleDefaults, tierModels });
}

export const createRosterSlice: AgentSliceCreator<RosterSlice> = (set, get) => ({
  agents: DEFAULT_AGENTS,
  selectedAgentId: null,
  roleDefaults: DEFAULT_ROLE_MODELS,

  selectAgent: (agentId) => set({ selectedAgentId: agentId }),
  setAgentModelLocked: (agentId, locked) =>
    set((s) => {
      const agent = s.agents[agentId];
      if (!agent) return {};
      return { agents: { ...s.agents, [agentId]: { ...agent, modelLocked: locked || undefined } } };
    }),
  setRoleDefault: (role, model) => set((s) => ({ roleDefaults: { ...s.roleDefaults, [role]: model } })),

  reassignModel: (agentId, model) =>
    set((s) => {
      const target = s.agents[agentId];
      if (!target) return s;
      return {
        agents: { ...s.agents, [agentId]: { ...target, model } },
        terminalLogs: pushTerminalLog(
          {
            level: 'system',
            agentId,
            agentName: target.name,
            text: model ? `Model set to ${model}` : 'Model reset to role default',
          },
          s.terminalLogs,
        ),
      };
    }),

  updateAgent: (agentId, patch) =>
    set((s) => (s.agents[agentId] ? { agents: { ...s.agents, [agentId]: { ...s.agents[agentId], ...patch } } } : s)),

  updateAgentPrompt: (agentId, systemPrompt) => get().updateAgent(agentId, { systemPrompt }),
  updateAgentAutonomy: (agentId, autonomyLevel) => get().updateAgent(agentId, { autonomyLevel }),

  addCustomAgent: (spec) => {
    const count = Object.keys(get().agents).length;
    const id = `agent-${spec.role}-${Date.now().toString(36)}-${count + 1}`;
    const name = spec.name.trim() || `Agent ${count + 1}`;
    const agent: AgentProfile = {
      id,
      name,
      role: spec.role,
      specialty: spec.specialty?.trim() || undefined,
      focus: spec.focus?.trim() || undefined,
      title: spec.title.trim() || `${spec.role[0].toUpperCase()}${spec.role.slice(1)} specialist`,
      description: `Custom ${spec.department} agent.`,
      avatar: name.slice(0, 2).toUpperCase(),
      accentColor: '#64748B',
      department: spec.department,
      systemPrompt: spec.systemPrompt || `You are ${name}, ${spec.title || 'a specialist'} on an AI software engineering team.`,
      model: !spec.model || spec.model === 'auto' ? '' : spec.model,
      capabilities: [],
      reviewResponsibilities: '',
      taskHistory: [],
      autonomyLevel: spec.autonomyLevel || 'Autonomous',
      status: 'idle',
      roomLocation: spec.roomLocation,
      ...(spec.sourcePackId ? { sourcePackId: spec.sourcePackId } : {}),
      taskProgress: 0,
      thoughtStream: [],
      velocityMetrics: { tasksCompleted: 0, tasksFailed: 0, totalDurationMs: 0 },
      tokenUsage: emptyUsage(),
      canvasPosition: { x: 0, y: 0 },
    };
    set((s) => ({
      agents: { ...s.agents, [id]: agent },
      selectedAgentId: id,
      terminalLogs: pushTerminalLog({ level: 'system', agentId: id, agentName: name, text: `Agent ${name} added (${spec.role})` }, s.terminalLogs),
    }));
    return id;
  },

  removeAgent: (agentId) =>
    set((s) => {
      if (CORE_AGENT_IDS.includes(agentId) || !s.agents[agentId]) return s;
      const remaining = { ...s.agents };
      delete remaining[agentId];
      const { agents, logs } = reassignOrphanedJuniors(remaining, [agentId], s.terminalLogs);
      return { agents, terminalLogs: logs, selectedAgentId: s.selectedAgentId === agentId ? null : s.selectedAgentId };
    }),

  setMentor: (internId, mentorId) =>
    set((s) => {
      const junior = s.agents[internId];
      const mentor = s.agents[mentorId];
      if (!junior?.internship?.isIntern || !mentor || mentorId === internId || !mentorCandidates(s.agents).some((a) => a.id === mentorId)) return s;
      if (junior.internship.mentorId === mentorId) return s;
      return {
        agents: { ...s.agents, [internId]: withMentor(junior, mentor) },
        terminalLogs: pushTerminalLog({ level: 'info', agentId: internId, agentName: junior.name, text: `${junior.name} is now mentored by ${mentor.name}` }, s.terminalLogs),
      };
    }),

  onboardIntern: (spec) => {
    const existing = Object.values(get().agents).filter((a) => a.role === 'intern' || a.internship).length;
    const mentor = get().agents[spec.mentorId];
    const intern: AgentProfile = {
      ...createNewInternProfile(spec, existing),
      avatar: (spec.name.trim() || 'IN').slice(0, 2).toUpperCase(),
      waitingFor: {
        agentId: spec.mentorId,
        agentName: `${mentor?.name || spec.mentorId} (N+1 Mentor)`,
        reason: 'N+1 Senior Mentor code review & bug-fix gate',
      },
    };
    set((s) => ({
      agents: { ...s.agents, [intern.id]: intern },
      selectedAgentId: intern.id,
      terminalLogs: pushTerminalLog(
        { level: 'info', agentId: intern.id, agentName: intern.name, text: `Onboarded ${intern.name}, mentored by ${mentor?.name ?? spec.mentorId}` },
        s.terminalLogs,
      ),
    }));
    return intern.id;
  },

  awardInternXp: (internId, xpDelta, reason, skillUnlocked, seniorAgentId) =>
    set((s) => {
      const target = s.agents[internId];
      if (!target?.internship) return s;
      const updated = applyInternXpGain(target, xpDelta, reason, skillUnlocked, seniorAgentId);
      return {
        agents: { ...s.agents, [internId]: updated },
        terminalLogs: pushTerminalLog({ level: 'info', agentId: internId, agentName: target.name, text: `+${xpDelta} XP — ${reason}` }, s.terminalLogs),
      };
    }),

  graduateIntern: (internId) =>
    set((s) => {
      const target = s.agents[internId];
      if (!target?.internship) return s;
      const graduated = promoteGraduatedIntern(target);
      return {
        agents: { ...s.agents, [internId]: { ...graduated, waitingFor: undefined } },
        terminalLogs: pushTerminalLog({ level: 'qa_pass', agentId: internId, agentName: target.name, text: `${target.name} graduated to ${graduated.title}` }, s.terminalLogs),
      };
    }),

  resetAgentUsage: () =>
    set((s) => ({
      agents: Object.fromEntries(
        Object.entries(s.agents).map(([id, a]) => [
          id,
          { ...a, tokenUsage: emptyUsage(), velocityMetrics: { tasksCompleted: 0, tasksFailed: 0, totalDurationMs: 0 }, taskHistory: [] },
        ]),
      ),
    })),

  setAgentStatus: (agentId, status, currentTask, waitingFor) =>
    set((s) => {
      const a = s.agents[agentId];
      if (!a) return s;
      return {
        agents: {
          ...s.agents,
          [agentId]: {
            ...a,
            status,
            currentTask: currentTask ?? (status === 'idle' ? undefined : a.currentTask),
            waitingFor: waitingFor === null ? undefined : (waitingFor ?? a.waitingFor),
          },
        },
      };
    }),

  recordAgentCall: (agentId, { usage, costUSD, referenceCost, note }) =>
    set((s) => {
      const a = s.agents[agentId];
      if (!a) return s;
      const { prompt: inT, completion: outT, total } = usageCounts(usage);
      const u = a.tokenUsage;
      return {
        agents: {
          ...s.agents,
          [agentId]: {
            ...a,
            thoughtStream: note ? [note, ...a.thoughtStream.slice(0, 29)] : a.thoughtStream,
            tokenUsage: {
              promptTokens: u.promptTokens + inT,
              completionTokens: u.completionTokens + outT,
              totalTokens: u.totalTokens + total,
              estimatedCostUSD: u.estimatedCostUSD + (costUSD ?? 0),
              ...(referenceCost || u.referenceCostUSD
                ? { referenceCostUSD: (u.referenceCostUSD ?? 0) + (referenceCost ? costUSD ?? 0 : 0) }
                : {}),
              unpricedTokens: u.unpricedTokens + (costUSD === null ? total : 0),
              calls: u.calls + 1,
            },
          },
        },
      };
    }),

  recordAgentTask: (agentId, record) =>
    set((s) => {
      const a = s.agents[agentId];
      if (!a) return s;
      const v = a.velocityMetrics;
      return {
        agents: {
          ...s.agents,
          [agentId]: {
            ...a,
            taskHistory: [record, ...a.taskHistory.slice(0, 49)],
            velocityMetrics: {
              tasksCompleted: v.tasksCompleted + (record.status === 'completed' ? 1 : 0),
              tasksFailed: v.tasksFailed + (record.status === 'failed' ? 1 : 0),
              totalDurationMs: v.totalDurationMs + record.durationMs,
            },
          },
        },
      };
    }),
});
