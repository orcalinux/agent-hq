import type { LessonKind } from './memory';
import type { OrchestratorMode } from './mission';

export interface PackAgentTemplate {
  key: string;
  name: string;
  role: 'architect' | 'frontend' | 'backend' | 'qa';
  title: string;
  specialty?: string;
  focus?: string;
  systemPrompt: string;
  skills?: string[];
}

export interface PackLessonTemplate {
  key: string;
  agentId?: string;
  kind: LessonKind;
  text: string;
  pinned?: boolean;
}

export interface PackCommandTemplate {
  key: string;
  name: string;
  description: string;
  template: string;
  mode?: OrchestratorMode;
}

export interface PackGoalBlueprint {
  key: string;
  title: string;
  summary: string;
  verifyCommand?: string;
  acceptanceCriteria: string[];
  decisions?: string[];
  items: Array<{ title: string; description?: string }>;
}

export interface AgentHqPack {
  schemaVersion: 1;
  id: string;
  name: string;
  version: string;
  author: string;
  description: string;
  tags: string[];
  agents?: PackAgentTemplate[];
  lessons?: PackLessonTemplate[];
  commands?: PackCommandTemplate[];
  goalBlueprints?: PackGoalBlueprint[];
}

export interface InstalledPackRecord {
  id: string;
  name: string;
  version: string;
  author: string;
  installedAt: number;
  agentIds: string[];
  lessonIds: string[];
  commandIds: string[];
  blueprintKeys: string[];
}

export interface InstalledGoalBlueprint extends PackGoalBlueprint {
  id: string;
  sourcePackId?: string;
  sourcePackName?: string;
}
