import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  PROGRESS_FILE,
  PROGRESS_GITIGNORE_FILE,
  PROGRESS_MARKDOWN_FILE,
  ProgressError,
  addCheckpoint,
  deleteGoal,
  loadProgress,
  patchGoal,
  progressContext,
  setProgressKeepLocal,
  upsertGoal,
} from '../../server/progress';
import { buildContinuePrompt, computeGoalProgress, formatProgressBrief } from '../../src/engine/progress';

const createdRoots: string[] = [];

function makeTempRoot(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ahq-progress-'));
  createdRoots.push(dir);
  return dir;
}

afterEach(() => {
  while (createdRoots.length) {
    const dir = createdRoots.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('server/progress persistent progress ledger', () => {
  it('creates goals.json and PROGRESS.md atomically, updates goals, and rejects blank titles', () => {
    const root = makeTempRoot();
    expect(loadProgress(root)).toEqual({ version: 1, activeGoalId: null, keepLocal: false, goals: [] });

    expect(() => upsertGoal(root, { title: '   ' })).toThrow(ProgressError);
    try {
      upsertGoal(root, { title: '   ' });
    } catch (err) {
      expect((err as ProgressError).status).toBe(400);
    }

    const created = upsertGoal(root, {
      id: 'goal-auth',
      title: 'Harden authentication',
      summary: 'Add PKCE flow and session rotation',
      verifyCommand: 'npm test',
      decisions: ['Keep JWT stateless'],
      acceptanceCriteria: ['All unit tests pass'],
      items: [
        { id: 'item-1', title: 'Implement PKCE helper' },
        { id: 'item-2', title: 'Add integration tests' },
      ],
    });

    expect(created.store.activeGoalId).toBe('goal-auth');
    expect(created.goal.items).toHaveLength(2);
    expect(fs.existsSync(path.join(root, PROGRESS_FILE))).toBe(true);
    expect(fs.existsSync(path.join(root, PROGRESS_MARKDOWN_FILE))).toBe(true);

    const md = fs.readFileSync(path.join(root, PROGRESS_MARKDOWN_FILE), 'utf8');
    expect(md).toContain('# Agent HQ Progress Tracker');
    expect(md).toContain('Harden authentication');
    expect(md).toContain('Keep JWT stateless');
    expect(md).toContain('Implement PKCE helper');

    const updated = upsertGoal(root, {
      id: 'goal-auth',
      title: 'Harden OAuth2 PKCE authentication',
      summary: 'Updated scope',
    });
    expect(updated.store.goals).toHaveLength(1);
    expect(updated.goal.title).toBe('Harden OAuth2 PKCE authentication');
    expect(updated.goal.summary).toBe('Updated scope');
    expect(updated.goal.items).toHaveLength(2);
  });

  it('supports patchGoal item mutations, decisions, active switching, and deleteGoal', () => {
    const root = makeTempRoot();
    upsertGoal(root, {
      id: 'goal-1',
      title: 'Primary goal',
      items: [{ id: 'i1', title: 'Step A' }],
    });
    upsertGoal(root, {
      id: 'goal-2',
      title: 'Secondary goal',
      status: 'paused',
      setActive: false,
    });

    expect(loadProgress(root).activeGoalId).toBe('goal-1');

    const patched = patchGoal(root, 'goal-1', {
      addItem: { id: 'i2', title: 'Step B', ownerAgentId: 'agent-backend' },
      updateItem: { id: 'i1', status: 'verified', notes: 'Covered in unit tests' },
      decisions: ['Use strict Zod schemas'],
      verifyCommand: 'npm run typecheck',
    });
    expect(patched.goal.items).toHaveLength(2);
    expect(patched.goal.items[0].status).toBe('verified');
    expect(patched.goal.items[0].verifiedAt).toBeTypeOf('number');
    expect(patched.goal.items[1].ownerAgentId).toBe('agent-backend');
    expect(patched.goal.decisions).toEqual(['Use strict Zod schemas']);

    patchGoal(root, 'goal-1', { updateItem: { id: 'i1', status: 'in_progress' } });
    expect(loadProgress(root).goals.find((g) => g.id === 'goal-1')?.items[0].verifiedAt).toBeUndefined();

    patchGoal(root, 'goal-1', { removeItemId: 'i2', setActive: false });
    expect(loadProgress(root).activeGoalId).toBeNull();
    patchGoal(root, 'goal-2', { status: 'active', setActive: true });
    expect(loadProgress(root).activeGoalId).toBe('goal-2');

    expect(() => patchGoal(root, 'missing-goal', {})).toThrow(ProgressError);
    expect(() => patchGoal(root, 'goal-1', { updateItem: { id: 'missing-item', status: 'pending' } })).toThrow(ProgressError);

    const afterDelete = deleteGoal(root, 'goal-2');
    expect(afterDelete.goals.map((g) => g.id)).toEqual(['goal-1']);
    expect(afterDelete.activeGoalId).toBe('goal-1');

    const finalStore = deleteGoal(root, 'goal-1');
    expect(finalStore.goals).toEqual([]);
    expect(finalStore.activeGoalId).toBeNull();
    expect(() => deleteGoal(root, 'goal-1')).toThrow(ProgressError);
  });

  it('toggles keepLocal .gitignore cleanly', () => {
    const root = makeTempRoot();
    upsertGoal(root, { id: 'g1', title: 'Track migration' });

    const enabled = setProgressKeepLocal(root, true);
    expect(enabled.keepLocal).toBe(true);
    const ignoreFile = path.join(root, PROGRESS_GITIGNORE_FILE);
    expect(fs.existsSync(ignoreFile)).toBe(true);
    expect(fs.readFileSync(ignoreFile, 'utf8')).toContain('*\n!.gitignore\n');

    const disabled = setProgressKeepLocal(root, false);
    expect(disabled.keepLocal).toBe(false);
    expect(fs.existsSync(ignoreFile)).toBe(false);
  });

  it('enforces verification-backed verified status on auto checkpoints and completes goals when all items verify', () => {
    const root = makeTempRoot();
    upsertGoal(root, {
      id: 'g-verify',
      title: 'Verification rule',
      items: [
        { id: 'i1', title: 'Write module' },
        { id: 'i2', title: 'Add regression test' },
      ],
    });

    // Failing verification command must NOT mark items verified
    const failedRun = addCheckpoint(root, {
      goalId: 'g-verify',
      summary: 'Implemented code but tests failed',
      completedItemIds: ['i1'],
      verifiedItemIds: ['i1'],
      verification: { command: 'npm test', exitCode: 1 },
      source: 'auto',
      nextHandoff: 'Fix test failure in i1',
    });
    expect(failedRun.goal.items[0].status).toBe('completed');
    expect(failedRun.goal.items[0].verifiedAt).toBeUndefined();
    expect(failedRun.goal.status).toBe('active');

    // Passing verification promotes item to verified
    const passedFirst = addCheckpoint(root, {
      goalId: 'g-verify',
      summary: 'Tests passed for i1',
      verifiedItemIds: ['i1'],
      verification: { command: 'npm test', exitCode: 0 },
      qaVerdict: 'approve',
      source: 'auto',
      nextHandoff: 'Verify i2 next',
    });
    expect(passedFirst.goal.items[0].status).toBe('verified');
    expect(passedFirst.goal.items[0].verifiedAt).toBeTypeOf('number');
    expect(passedFirst.goal.items[0].verificationCommand).toBe('npm test');
    expect(passedFirst.goal.status).toBe('active');

    // Manual sign-off on final remaining item completes the goal
    const manualSecond = addCheckpoint(root, {
      goalId: 'g-verify',
      summary: 'Signed off i2 manually',
      verifiedItemIds: ['i2'],
      source: 'manual',
      nextHandoff: 'Ready to merge',
    });
    expect(manualSecond.goal.items[1].status).toBe('verified');
    expect(manualSecond.goal.status).toBe('completed');
  });

  it('builds budget-capped progressContext and throws 422 on corrupted JSON', () => {
    const root = makeTempRoot();
    const decisions = Array.from({ length: 12 }, (_, idx) => `Locked architectural decision #${idx + 1}: ${'x'.repeat(60)}`);
    upsertGoal(root, {
      id: 'g-ctx',
      title: 'Long-running rewrite',
      summary: 'Large modular refactoring across subsystems.',
      decisions,
      items: Array.from({ length: 12 }, (_, idx) => ({
        id: `step-${idx + 1}`,
        title: `Complete subsystem ${idx + 1}`,
        status: idx < 2 ? 'verified' : 'pending',
      })),
    });
    addCheckpoint(root, {
      goalId: 'g-ctx',
      summary: 'Finished subsystems 1 and 2',
      blockers: ['Waiting on schema freeze for module 3'],
      nextHandoff: 'Continue with step-3 next',
      source: 'cli',
    });

    const full = progressContext(root, { budgetChars: 4000 });
    expect(full.goal?.id).toBe('g-ctx');
    expect(full.stats).toEqual({ total: 12, verified: 2, completed: 0, inProgress: 0, blocked: 0, pending: 10 });
    expect(full.text).toContain('Active persistent goal [g-ctx]: Long-running rewrite');
    expect(full.text).toContain('Next handoff: Continue with step-3 next');
    expect(full.text).toContain('Waiting on schema freeze for module 3');

    const capped = progressContext(root, { budgetChars: 400 });
    expect(capped.text.length).toBeLessThanOrEqual(400);
    expect(capped.text).toContain('…[truncated]');

    fs.writeFileSync(path.join(root, PROGRESS_FILE), '{not-valid-json', 'utf8');
    expect(() => loadProgress(root)).toThrowError(ProgressError);
    try {
      loadProgress(root);
    } catch (err) {
      expect((err as ProgressError).status).toBe(422);
    }
  });
});

describe('src/engine/progress pure helpers', () => {
  it('computes progress ratios and formats brief and continue prompts', () => {
    expect(computeGoalProgress(null)).toEqual({
      total: 0,
      verified: 0,
      completed: 0,
      inProgress: 0,
      blocked: 0,
      pending: 0,
      percentDone: 0,
      percentVerified: 0,
    });
    expect(formatProgressBrief('   ')).toBe('');
    expect(formatProgressBrief('Active persistent goal')).toContain('Persistent Progress Tracker');

    const prompt = buildContinuePrompt(
      {
        id: 'goal-9',
        title: 'Ship API v2',
        summary: 'Migrate endpoints cleanly',
        status: 'active',
        acceptanceCriteria: ['Zero breaking changes'],
        decisions: ['Preserve v1 aliases'],
        items: [
          { id: 'i1', title: 'Routes', status: 'verified', updatedAt: 1 },
          { id: 'i2', title: 'Docs', status: 'in_progress', notes: 'Draft man pages', updatedAt: 2 },
        ],
        checkpoints: [
          {
            id: 'cp-1',
            timestamp: 1_796_000_000_000,
            summary: 'Routes passing',
            completedItemIds: ['i1'],
            touchedFiles: ['server/api.ts'],
            blockers: ['Need E2E spec'],
            nextHandoff: 'Write E2E coverage and update man7',
            source: 'auto',
          },
        ],
        createdAt: 1,
        updatedAt: 2,
      },
      'Prioritize docs sync',
    );
    expect(prompt).toContain('Continue persistent goal "Ship API v2" [goal-9].');
    expect(prompt).toContain('Preserve v1 aliases');
    expect(prompt).toContain('[in_progress] Docs: Draft man pages');
    expect(prompt).toContain('Write E2E coverage and update man7');
    expect(prompt).toContain('Need E2E spec');
    expect(prompt).toContain('Prioritize docs sync');

    expect(
      computeGoalProgress({
        id: 'g',
        title: 'G',
        summary: '',
        status: 'active',
        acceptanceCriteria: [],
        decisions: [],
        items: [
          { id: '1', title: 'A', status: 'verified', updatedAt: 1 },
          { id: '2', title: 'B', status: 'completed', updatedAt: 1 },
          { id: '3', title: 'C', status: 'blocked', updatedAt: 1 },
          { id: '4', title: 'D', status: 'pending', updatedAt: 1 },
        ],
        checkpoints: [],
        createdAt: 1,
        updatedAt: 1,
      }),
    ).toEqual({
      total: 4,
      verified: 1,
      completed: 1,
      inProgress: 0,
      blocked: 1,
      pending: 1,
      percentDone: 50,
      percentVerified: 25,
    });
  });
});
