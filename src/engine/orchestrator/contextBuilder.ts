import { api } from '@/api/client';
import { resolveAgentModel } from '@/store/useAgentStore';
import { useConnectionsStore } from '@/store/useConnectionsStore';
import { BALANCES, activeMagpieGroups, isLowQuota, useMagpieStore } from '@/store/useMagpieStore';
import { useModelWatchStore } from '@/store/useModelWatchStore';
import { useWorkspaceStore } from '@/store/useWorkspaceStore';
import { providerOfRef, type KanbanTaskCard, type MissionState, type TeamStrategy } from '@/types';
import { selectAutoApply } from '../approval';
import { isModelExhausted, isProviderExhausted } from '../failover';
import { isMemoryPath } from '../memory';
import { COMPLEXITIES, COMPLEXITY_HINT, rankModels, routingFor, type RoutingPolicy } from '../modelRouting';
import { stripThinking, truncate } from '../orchestratorParsing';
import { parseProjectRequest, readProjectRequest } from '../projectTools';
import { formatContinuityBrief } from '../runRecovery';
import { selectRelevantFiles } from '../taskContext';
import { juniorsOf } from '../team';
import { agentsState, currentMission } from './state';

const TASK_FILE_CONTEXT_CHARS = 36_000;

export const ASK_INSTRUCTIONS = 'Mode: ASK. Discuss, explain, inspect and advise. Do not propose an execution plan unless asked, and do not claim to have changed any files.';

export function projectContext(): string {
  const ws = useWorkspaceStore.getState();
  if (!ws.root) return 'No workspace is loaded.';
  const files = ws.tree.filter((e) => e.type === 'file').map((e) => e.path);
  const shown = files.slice(0, 250);
  return `Workspace: ${ws.name} (${ws.root})\nFiles (${files.length}${files.length > shown.length ? `, first ${shown.length} shown` : ''}):\n${shown.join('\n')}`;
}

export function activeContinuityContext(mission: MissionState | null | undefined, forWorker = false): string {
  if (!mission || mission.source !== 'live') return '';
  if (forWorker) {
    if (!mission.continuity) return '';
    return `\n\n${formatContinuityBrief(mission, mission.continuity, 1_800)}`;
  }
  const hasPausedState = Boolean(mission.continuity || mission.status === 'paused' || mission.interrupted);
  if (!hasPausedState) return '';
  return `\n\n${formatContinuityBrief(mission, mission.continuity, 2_000)}`;
}

export async function attachmentContext(paths: string[] | undefined): Promise<string> {
  if (!paths?.length) return '';
  const parts = await fileContents(paths, Infinity);
  return `\n\nAttached files:\n${parts.join('\n\n')}`;
}

/** Reads files from open editor buffers or the workspace, stopping once the character budget is used. */
export async function fileContents(paths: string[], budget: number, overrides?: Map<string, string>): Promise<string[]> {
  const ws = useWorkspaceStore.getState();
  const parts: string[] = [];
  let used = 0;
  for (const p of paths) {
    if (used >= budget) {
      parts.push(`--- ${p} ---\n[omitted: context budget reached]`);
      continue;
    }
    let content = overrides?.get(p) ?? ws.buffers[p]?.content;
    if (content === undefined) {
      try {
        content = (await api.readFile(p)).content;
      } catch {
        content = '[could not read file]';
      }
    }
    const shown = truncate(content, Math.min(20_000, budget - used));
    used += shown.length;
    parts.push(`--- ${p} ---\n${shown}`);
  }
  return parts;
}

export async function taskFileContext(task: KanbanTaskCard, mission: MissionState): Promise<string> {
  const ws = useWorkspaceStore.getState();
  const files = new Set(ws.tree.filter((e) => e.type === 'file').map((e) => e.path));
  const changes = currentMission()?.proposedChanges ?? [];
  for (const change of changes) if (change.status === 'pending' || change.status === 'applied') files.add(change.path);
  const references = await fileContents((mission.contextFiles ?? []).filter((path) => files.has(path)), 30_000);
  const dependencyOutputs = mission.tasks.filter((other) => task.dependsOn?.includes(other.id)).map((other) => stripThinking(other.output ?? '')).join('\n');
  const mentioned = selectRelevantFiles(`${task.title}\n${task.description}\n${task.qaFeedback ?? ''}\n${mission.prompt}\n${dependencyOutputs}\n${references.join('\n')}`, [...files], 8);
  const previous = changes.filter((change) => change.taskId === task.id && change.status !== 'discarded').map((change) => change.path);
  const paths = [...new Set([...previous, ...mentioned, ...(mission.contextFiles ?? []).filter((p) => files.has(p))])];
  if (!paths.length) return '';
  const proposed = new Map<string, string>();
  for (const change of [...changes.filter((change) => change.status === 'applied'), ...selectAutoApply(changes, currentMission()?.tasks ?? []).apply]) {
    if (paths.includes(change.path)) proposed.set(change.path, change.content);
  }
  const parts = await fileContents(paths, TASK_FILE_CONTEXT_CHARS, proposed);
  const earlier = proposed.size ? `\n\nThese files already include edits proposed by earlier tasks, so keep those edits: ${[...proposed.keys()].join(', ')}.` : '';
  return `\n\nCurrent contents of relevant files (edit these rather than rewriting from scratch; keep everything you do not intend to change):\n${parts.join('\n\n')}${earlier}`;
}

export async function projectToolReply(parsed: NonNullable<ReturnType<typeof parseProjectRequest>>): Promise<string> {
  if ('error' in parsed) return parsed.error;
  const current = currentMission();
  const changes = current?.proposedChanges ?? [];
  const overrides = new Map<string, string>();
  for (const change of [...changes.filter((change) => change.status === 'applied'), ...selectAutoApply(changes, current?.tasks ?? []).apply]) overrides.set(change.path, change.content);
  const workspace = useWorkspaceStore.getState();
  const files = [...new Set([...workspace.tree.filter((entry) => entry.type === 'file').map((entry) => entry.path), ...overrides.keys()])].filter((path) => !isMemoryPath(path));
  return readProjectRequest(parsed.request, files, async (path) => overrides.get(path) ?? workspace.buffers[path]?.content ?? (await api.readFile(path)).content);
}

export function rosterDescription(): string {
  const agents = agentsState().agents;
  return Object.values(agents)
    .map((a) => {
      const mentor = a.internship?.isIntern ? `, junior — reports to and is reviewed by ${agents[a.internship.mentorId]?.name ?? a.internship.mentorId}` : '';
      const juniors = juniorsOf(agents, a.id).map((j) => j.name);
      const mentors = juniors.length ? ` | Mentors: ${juniors.join(', ')}` : '';
      return `- ${a.id} | ${a.name} | ${a.title} (${a.role}${mentor})${a.specialty ? ` | Specialty: ${a.specialty}` : ''}${a.focus ? ` | Focus: ${a.focus}` : ''}${mentors}`;
    })
    .join('\n');
}

/** Models agents may use (only Sovereign's provider when the scope is one subscription) and the model per complexity. */
export function routing() {
  const { providers, exhausted } = useConnectionsStore.getState();
  const store = agentsState();
  return routingFor(providers, {
    scope: store.modelScope,
    overrides: store.tierModels,
    sovereignModel: resolveAgentModel(store.agents['agent-manager'], store.roleDefaults),
    skip: (id) => isProviderExhausted(exhausted, id),
    skipModel: (ref) => isModelExhausted(exhausted, ref),
    results: useModelWatchStore.getState().results,
  });
}

/** Your manual setup as the router applies it: pins with their mode, locked agents, Force, Magpie groups and quota. */
export function routingPolicy(models: Array<{ ref: string }>): RoutingPolicy {
  const store = agentsState();
  const inScope = new Set(models.map((m) => m.ref));
  const allowMagpie = models.some((m) => providerOfRef(m.ref) === 'magpie');
  const pinned = Object.fromEntries(Object.entries(store.tierModels).filter(([, ref]) => ref && inScope.has(ref)));
  const lockedAgents = Object.fromEntries(Object.values(store.agents).filter((a) => a.modelLocked && a.model).map((a) => [a.id, a.model]));
  return { pinned, modes: store.tierModes, force: store.forceSetup, lockedAgents, groups: allowMagpie ? activeMagpieGroups() : undefined, low: isLowQuota };
}

export function recordModelResult(model: string | undefined, passed: boolean): void {
  if (model) useModelWatchStore.getState().recordResult(model, passed);
}

export function availableModels(): Array<{ ref: string; name: string; provider: string; contextWindow?: number }> {
  return routing().models;
}

export function modelCatalog(): string {
  const { models, peers } = routing();
  if (!models.length) return 'Available models: none besides the agents\u2019 own assignments.';
  const providerCount = new Set(models.map((m) => m.provider)).size;
  const ranked = rankModels(models, useModelWatchStore.getState().results).filter((m) => !m.duplicateOf);
  const list =
    `Available models across ${providerCount} connected provider${providerCount === 1 ? '' : 's'}, strongest first (ref | name | provider | level | strength 0-100, same scale for every vendor, adjusted by real results):\n` +
    ranked.map((m) => `- ${m.ref} | ${m.name} | ${m.provider} | ${m.tier} | ${m.score}${m.capabilities?.includes('reasoning') ? ' | reasoning' : ''}${m.contextWindow ? ` | ${Math.round(m.contextWindow / 1000)}k context` : ''}${m.price !== undefined ? ` | $${m.price}/M in` : ''}`).join('\n');
  const store = agentsState();
  const policy = routingPolicy(models);
  const name = (ref: string) => models.find((m) => m.ref === ref)?.name ?? store.agents[ref]?.name ?? ref;
  const lockedAgents = Object.entries(policy.lockedAgents ?? {});
  const notes = [
    policy.force ? 'The user forced their setup: do NOT set "model" on tasks, it is ignored. Only rate complexity.' : '',
    lockedAgents.length ? `Agents with a locked model (their tasks always use it): ${lockedAgents.map(([id, ref]) => `${name(id)} → ${ref}`).join(', ')}.` : '',
  ].filter(Boolean);
  if (!store.complexityRouting) return [list, ...notes].join('\n\n');
  const balance = BALANCES.find((b) => b.id === useMagpieStore.getState().balance)?.label.toLowerCase() ?? 'quota left';
  const level = (c: (typeof COMPLEXITIES)[number]) => {
    const pin = policy.pinned?.[c];
    if (pin && (policy.force || policy.modes?.[c] === 'locked')) return `${pin} (${name(pin)}) — LOCKED by the user, always used`;
    if (pin) return `${pin} (${name(pin)}) — the user's preferred model; set another "model" on a task only with a one-line "modelReason"`;
    const group = policy.groups?.[c];
    if (group) return `${group} — Magpie group of ${peers[c].map(name).join(' and ')}; Magpie picks the account by ${balance}`;
    return peers[c].map((r) => `${r} (${name(r)})`).join(' or ');
  };
  return `${list}\n\nModel for each task complexity (used when a task has no "model"; equally good models take turns):\n${COMPLEXITIES.map((c) => `- ${c}: ${level(c)} — ${COMPLEXITY_HINT[c]}`).join('\n')}${notes.length ? `\n\n${notes.join('\n')}` : ''}`;
}

export function planInstructions(strategy: TeamStrategy, byComplexity: boolean): string {
  const teamRule =
    strategy === 'adaptive'
      ? `Team design: you build the team yourself; the user does not edit it. First think about what THIS request actually needs (stack, domain, size, risk) and size the team to the work: one agent for a small fix, as many as the work needs for a large feature. There is no limit on the number of agents. Use existing roster agents where they fit. When the work needs a specialist the roster lacks (for example mobile, data/ML, DevOps, database, game, embedded, security), add it in "newAgents" with a short distinct name that is not already on the roster, a role (architect|frontend|backend|qa), a title, a specialty, focused systemPrompt instructions for this project, and a one-line reason. Always set "model" on every new agent to an exact ref from the available models: a strong model for architecture, security and hard logic, a fast and cheap one for simple, well-scoped work. For small, well-scoped work that a senior should review, add a junior instead: set "junior": true and "mentor" to the roster agent id or the key of a new senior in this plan who reviews it (N+1); prefer a mentor with the same specialty. Assign tasks to new agents by their "key". Do not add agents you do not use. New agents stay on the team for later requests and keep learning.`
      : 'Team design: use ONLY agents from the roster. Do not propose new agents.';
  return `Mode: PLAN. Produce an execution plan. Respond with ONLY a JSON object (no prose outside it) of the form:
{"summary": "one paragraph", "newAgents": [{"key": "mobile", "name": "Orion", "role": "frontend", "title": "Mobile Engineer", "specialty": "<any project domain, such as IoT & Embedded>", "focus": "<domain instructions and verification requirements>", "systemPrompt": "...", "model": "<exact model ref>", "reason": "...", "junior": false, "mentor": "<for juniors: roster agent id or new senior key>"}], "tasks": [{"id": "t1", "title": "...", "description": "concrete instructions", "stage": "briefing|architecture|implementation", "agentId": "<roster agent id or new agent key>", "complexity": "simple|standard|complex", "model": "<optional model ref for this task>", "modelReason": "<one line, only when you set model>", "priority": "critical|high|medium|low", "dependsOn": ["t0"]}]}
The role field is a workflow routing category only. Specialty is unrestricted: choose the expertise required by the project, including IoT, embedded firmware, electronics, robotics or any other domain.
Rules: as many tasks as the work needs, each one concrete and independently checkable. When planning changes in an existing project, use project-call first to inspect relevant entry points, storage/data modules, and existing tests so task descriptions reflect actual interfaces, error contracts, and invariants rather than assumptions. Account for every numbered issue, explicit requirement and affected entry point in the request and attached files. Before returning the plan, check that each requirement has an implementing task and a regression check; include the requirement reference and expected behavior in that task's description. Shared library changes alone do not complete requested CLI, API, import or export behavior. Split work so tasks that depend on each other say so in dependsOn (outputs of dependencies are handed to the dependent task). Juniors only get small, well-scoped tasks; their mentor reviews them automatically. Do not add a QA task: QA review by Sentinel runs automatically. Dependencies must reference earlier task ids.
${
  byComplexity
    ? 'Model choice: rate EVERY task\'s "complexity" honestly (simple, standard or complex). By default leave "model" out: the task then runs on the best model for its complexity across all connected providers, so simple work does not spend the strongest model. Set "model" yourself when another provider\'s model clearly fits a task better (for example a model known to be strong at that language or domain, a long context window for large files, or spreading parallel work over providers to avoid rate limits), and only with a ref from the available models list, and say why in "modelReason".'
    : 'Model choice: set "model" on a task only when it clearly benefits (a strong model for architecture or hard logic, a fast cheap model for simple edits); otherwise omit it and the agent\'s own model is used. Only use refs from the available models list. Still rate each task\'s "complexity".'
}
${teamRule}`;
}

export function mentionableTasks() {
  const store = agentsState();
  return (currentMission()?.tasks ?? []).map((t) => ({
    id: t.id,
    title: t.title,
    status: t.status,
    description: t.description,
    assignedAgentId: t.assignedAgentId,
    agentName: store.agents[t.assignedAgentId]?.name,
    error: t.error,
    qaFeedback: t.qaFeedback,
  }));
}
