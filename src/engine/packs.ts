import { RESERVED_CHAT_COMMANDS, normalizeCommandName } from './chatCommands';
import {
  LESSON_KINDS,
  type AgentHqPack,
  type AgentProfile,
  type CustomChatCommand,
  type Lesson,
  type OrchestratorMode,
  type PackAgentTemplate,
  type PackCommandTemplate,
  type PackGoalBlueprint,
  type PackLessonTemplate,
  type ProgressGoal,
} from '@/types';

const PACK_ID_RE = /^[a-z0-9][a-z0-9-_]{1,63}$/;
const COMMAND_SLUG_RE = /^[a-z][a-z0-9-]{0,31}$/;
const AGENT_ROLES = new Set<PackAgentTemplate['role']>(['architect', 'frontend', 'backend', 'qa']);

export interface PackSelection {
  agentKeys: string[];
  lessonKeys: string[];
  commandKeys: string[];
  blueprintKeys: string[];
}

export function defaultPackSelection(pack: AgentHqPack): PackSelection {
  return {
    agentKeys: (pack.agents ?? []).map((a) => a.key),
    lessonKeys: (pack.lessons ?? []).map((l) => l.key),
    commandKeys: (pack.commands ?? []).map((c) => c.key),
    blueprintKeys: (pack.goalBlueprints ?? []).map((b) => b.key),
  };
}

export function countPackItems(pack: AgentHqPack): number {
  return (pack.agents?.length ?? 0) + (pack.lessons?.length ?? 0) + (pack.commands?.length ?? 0) + (pack.goalBlueprints?.length ?? 0);
}

export function slugifyPackId(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return cleaned.length >= 2 ? cleaned : `pack-${Date.now().toString(36)}`;
}

/**
 * Validates and sanitizes an external or community `.agenthq-pack.json` payload.
 * Refuses built-in command overrides, malformed roles/lesson kinds, or unexpected top-level payloads.
 */
export function parsePackJson(raw: string): { ok: true; pack: AgentHqPack } | { ok: false; error: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, error: 'The pack file is not valid JSON.' };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, error: 'Pack root must be a JSON object.' };
  }
  const obj = parsed as Record<string, unknown>;
  if (obj.schemaVersion !== 1) {
    return { ok: false, error: 'Unsupported pack schemaVersion (expected 1).' };
  }
  const id = String(obj.id ?? '').trim().toLowerCase();
  if (!PACK_ID_RE.test(id)) {
    return { ok: false, error: 'Pack id must use lowercase letters, digits, hyphens, or underscores (2-64 chars).' };
  }
  const name = String(obj.name ?? '').trim().slice(0, 80);
  if (!name) return { ok: false, error: 'Pack name is required.' };
  const version = String(obj.version ?? '1.0.0').trim().slice(0, 32) || '1.0.0';
  const author = String(obj.author ?? 'Community').trim().slice(0, 80) || 'Community';
  const description = String(obj.description ?? '').trim().slice(0, 400);
  const tags = Array.isArray(obj.tags)
    ? obj.tags.map((t) => String(t ?? '').trim().toLowerCase().slice(0, 24)).filter(Boolean).slice(0, 10)
    : [];

  const agents: PackAgentTemplate[] = [];
  if (obj.agents !== undefined) {
    if (!Array.isArray(obj.agents)) return { ok: false, error: 'Pack agents must be an array.' };
    for (let i = 0; i < Math.min(obj.agents.length, 25); i += 1) {
      const a = obj.agents[i] as Record<string, unknown> | null;
      if (!a || typeof a !== 'object') return { ok: false, error: `Invalid agent template at index ${i}.` };
      const role = String(a.role ?? '').trim() as PackAgentTemplate['role'];
      if (!AGENT_ROLES.has(role)) return { ok: false, error: `Invalid agent role "${role}" in pack.` };
      const aName = String(a.name ?? '').trim().slice(0, 40);
      const title = String(a.title ?? '').trim().slice(0, 80);
      const systemPrompt = String(a.systemPrompt ?? '').trim().slice(0, 4000);
      if (!aName || !systemPrompt) return { ok: false, error: `Agent at index ${i} needs a name and systemPrompt.` };
      agents.push({
        key: String(a.key ?? `agent-${i + 1}`).trim().slice(0, 64) || `agent-${i + 1}`,
        name: aName,
        role,
        title: title || `${role} specialist`,
        ...(typeof a.specialty === 'string' && a.specialty.trim() ? { specialty: a.specialty.trim().slice(0, 120) } : {}),
        ...(typeof a.focus === 'string' && a.focus.trim() ? { focus: a.focus.trim().slice(0, 1200) } : {}),
        systemPrompt,
        ...(Array.isArray(a.skills) ? { skills: a.skills.map((s) => String(s).trim().slice(0, 40)).filter(Boolean).slice(0, 12) } : {}),
      });
    }
  }

  const lessons: PackLessonTemplate[] = [];
  if (obj.lessons !== undefined) {
    if (!Array.isArray(obj.lessons)) return { ok: false, error: 'Pack lessons must be an array.' };
    for (let i = 0; i < Math.min(obj.lessons.length, 50); i += 1) {
      const l = obj.lessons[i] as Record<string, unknown> | null;
      if (!l || typeof l !== 'object') return { ok: false, error: `Invalid lesson template at index ${i}.` };
      const kind = String(l.kind ?? '').trim() as PackLessonTemplate['kind'];
      if (!(LESSON_KINDS as readonly string[]).includes(kind)) {
        return { ok: false, error: `Invalid lesson kind "${kind}" at index ${i}.` };
      }
      const text = String(l.text ?? '').trim().slice(0, 400);
      if (!text) return { ok: false, error: `Lesson at index ${i} cannot be empty.` };
      lessons.push({
        key: String(l.key ?? `lesson-${i + 1}`).trim().slice(0, 64) || `lesson-${i + 1}`,
        agentId: typeof l.agentId === 'string' && l.agentId.trim() ? l.agentId.trim().slice(0, 64) : undefined,
        kind,
        text,
        pinned: Boolean(l.pinned),
      });
    }
  }

  const commands: PackCommandTemplate[] = [];
  if (obj.commands !== undefined) {
    if (!Array.isArray(obj.commands)) return { ok: false, error: 'Pack commands must be an array.' };
    for (let i = 0; i < Math.min(obj.commands.length, 25); i += 1) {
      const c = obj.commands[i] as Record<string, unknown> | null;
      if (!c || typeof c !== 'object') return { ok: false, error: `Invalid command template at index ${i}.` };
      const slug = normalizeCommandName(String(c.name ?? ''));
      if (!COMMAND_SLUG_RE.test(slug)) {
        return { ok: false, error: `Invalid command name "${c.name}" in pack.` };
      }
      if (RESERVED_CHAT_COMMANDS.has(slug)) {
        return { ok: false, error: `Pack command "/${slug}" cannot override a built-in command.` };
      }
      const template = String(c.template ?? '').trim().slice(0, 4000);
      if (!template) return { ok: false, error: `Command "/${slug}" needs a template.` };
      const modeRaw = typeof c.mode === 'string' ? c.mode.trim().toLowerCase() : undefined;
      const mode: OrchestratorMode | undefined =
        modeRaw === 'ask' || modeRaw === 'plan' || modeRaw === 'build' ? modeRaw : undefined;
      commands.push({
        key: String(c.key ?? `cmd-${i + 1}`).trim().slice(0, 64) || `cmd-${i + 1}`,
        name: slug,
        description: String(c.description ?? '').trim().slice(0, 160),
        template,
        ...(mode ? { mode } : {}),
      });
    }
  }

  const goalBlueprints: PackGoalBlueprint[] = [];
  if (obj.goalBlueprints !== undefined) {
    if (!Array.isArray(obj.goalBlueprints)) return { ok: false, error: 'Pack goalBlueprints must be an array.' };
    for (let i = 0; i < Math.min(obj.goalBlueprints.length, 20); i += 1) {
      const g = obj.goalBlueprints[i] as Record<string, unknown> | null;
      if (!g || typeof g !== 'object') return { ok: false, error: `Invalid goal blueprint at index ${i}.` };
      const bpTitle = String(g.title ?? '').trim().slice(0, 200);
      if (!bpTitle) return { ok: false, error: `Goal blueprint at index ${i} needs a title.` };
      const itemsRaw = Array.isArray(g.items) ? (g.items as Array<Record<string, unknown>>) : [];
      const items = itemsRaw
        .map((it) => ({
          title: String(it?.title ?? '').trim().slice(0, 200),
          ...(typeof it?.description === 'string' && it.description.trim() ? { description: it.description.trim().slice(0, 800) } : {}),
        }))
        .filter((it) => Boolean(it.title))
        .slice(0, 100);
      goalBlueprints.push({
        key: String(g.key ?? `bp-${i + 1}`).trim().slice(0, 64) || `bp-${i + 1}`,
        title: bpTitle,
        summary: String(g.summary ?? '').trim().slice(0, 1200),
        ...(typeof g.verifyCommand === 'string' && g.verifyCommand.trim() ? { verifyCommand: g.verifyCommand.trim().slice(0, 200) } : {}),
        acceptanceCriteria: Array.isArray(g.acceptanceCriteria) ? g.acceptanceCriteria.map((c) => String(c).trim().slice(0, 300)).filter(Boolean).slice(0, 30) : [],
        ...(Array.isArray(g.decisions) ? { decisions: g.decisions.map((d) => String(d).trim().slice(0, 300)).filter(Boolean).slice(0, 30) } : {}),
        items,
      });
    }
  }

  if (agents.length + lessons.length + commands.length + goalBlueprints.length === 0) {
    return { ok: false, error: 'Pack contains no importable agents, lessons, commands, or goal blueprints.' };
  }

  return {
    ok: true,
    pack: {
      schemaVersion: 1,
      id,
      name,
      version,
      author,
      description,
      tags,
      ...(agents.length ? { agents } : {}),
      ...(lessons.length ? { lessons } : {}),
      ...(commands.length ? { commands } : {}),
      ...(goalBlueprints.length ? { goalBlueprints } : {}),
    },
  };
}

/**
 * Packages selected user-created agents, lessons, slash commands, and progress goals
 * into a clean, shareable `.agenthq-pack.json` containing zero secrets or private workspace paths.
 */
export function exportUserPack(input: {
  id: string;
  name: string;
  version: string;
  author: string;
  description: string;
  tags?: string[];
  agents: AgentProfile[];
  lessons: Lesson[];
  commands: CustomChatCommand[];
  goals: ProgressGoal[];
}): AgentHqPack {
  const agents: PackAgentTemplate[] = input.agents
    .filter((a) => a.role !== 'manager' && a.role !== 'intern')
    .map((a, idx) => ({
      key: `agent-${idx + 1}`,
      name: a.name,
      role: a.role as PackAgentTemplate['role'],
      title: a.title,
      ...(a.specialty ? { specialty: a.specialty } : {}),
      ...(a.focus ? { focus: a.focus } : {}),
      systemPrompt: a.systemPrompt,
    }));

  const lessons: PackLessonTemplate[] = input.lessons.map((l, idx) => ({
    key: `lesson-${idx + 1}`,
    kind: l.kind,
    text: l.text,
    ...(l.pinned ? { pinned: true } : {}),
  }));

  const commands: PackCommandTemplate[] = input.commands.map((c, idx) => ({
    key: `cmd-${idx + 1}`,
    name: c.name,
    description: c.description,
    template: c.template,
    ...(c.mode ? { mode: c.mode } : {}),
  }));

  const goalBlueprints: PackGoalBlueprint[] = input.goals.map((g, idx) => ({
    key: `bp-${idx + 1}`,
    title: g.title,
    summary: g.summary,
    ...(g.verifyCommand ? { verifyCommand: g.verifyCommand } : {}),
    acceptanceCriteria: g.acceptanceCriteria,
    ...(g.decisions.length ? { decisions: g.decisions } : {}),
    items: g.items.map((item) => ({
      title: item.title,
      ...(item.description ? { description: item.description } : {}),
    })),
  }));

  return {
    schemaVersion: 1,
    id: slugifyPackId(input.id || input.name),
    name: input.name.trim(),
    version: input.version.trim() || '1.0.0',
    author: input.author.trim() || 'Community',
    description: input.description.trim(),
    tags: input.tags?.length ? input.tags : ['custom'],
    ...(agents.length ? { agents } : {}),
    ...(lessons.length ? { lessons } : {}),
    ...(commands.length ? { commands } : {}),
    ...(goalBlueprints.length ? { goalBlueprints } : {}),
  };
}
