export const PROGRESS_ITEM_STATUSES = ['pending', 'in_progress', 'blocked', 'completed', 'verified'] as const;
export type ProgressItemStatus = (typeof PROGRESS_ITEM_STATUSES)[number];

export const PROGRESS_GOAL_STATUSES = ['active', 'paused', 'completed', 'archived'] as const;
export type ProgressGoalStatus = (typeof PROGRESS_GOAL_STATUSES)[number];

export interface ProgressItem {
  id: string;
  title: string;
  description?: string;
  status: ProgressItemStatus;
  acceptanceCriteria?: string[];
  ownerAgentId?: string;
  linkedTaskId?: string;
  verifiedAt?: number;
  verificationCommand?: string;
  notes?: string;
  updatedAt: number;
}

export interface ProgressCheckpoint {
  id: string;
  timestamp: number;
  summary: string;
  completedItemIds: string[];
  touchedFiles: string[];
  verification?: {
    command: string;
    exitCode: number | null;
  };
  qaVerdict?: 'approve' | 'reject';
  blockers?: string[];
  nextHandoff: string;
  runId?: string;
  source: 'auto' | 'manual' | 'cli' | 'mcp';
}

export interface ProgressGoal {
  id: string;
  title: string;
  summary: string;
  status: ProgressGoalStatus;
  acceptanceCriteria: string[];
  decisions: string[];
  verifyCommand?: string;
  items: ProgressItem[];
  checkpoints: ProgressCheckpoint[];
  templatePackId?: string;
  createdAt: number;
  updatedAt: number;
}

export interface ProgressStoreFile {
  version: 1;
  activeGoalId: string | null;
  keepLocal?: boolean;
  goals: ProgressGoal[];
}
