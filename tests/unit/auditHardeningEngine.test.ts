import { describe, expect, it } from 'vitest';
import { assignPlanModels, chooseTiers, compareModels, type RoutingModel } from '@/engine/modelRouting';
import { exportUserPack, parsePackJson } from '@/engine/packs';
import { expandCustomCommandTemplate, parseCommandArgs } from '@/engine/chatCommands';
import { applyCompletion, completionToken } from '@/utils/chatCompletion';
import { buildContinuePrompt } from '@/engine/progress';
import type { ProgressGoal } from '@/types';

describe('engine routing, packs, chat commands & progress hardening', () => {
  it('keeps compareModels strictly reflexive and antisymmetric across comparable pairs', () => {
    const models: RoutingModel[] = [
      { ref: 'anthropic:claude-opus-4-6', name: 'Claude Opus 4.6', provider: 'anthropic', canonicalRef: 'anthropic:claude-opus-4-6' },
      { ref: 'openai:gpt-5-1', name: 'GPT-5.1', provider: 'openai', canonicalRef: 'openai:gpt-5-1' },
      { ref: 'openai:gpt-4o-mini', name: 'GPT-4o mini', provider: 'openai', canonicalRef: 'openai:gpt-4o-mini' },
      { ref: 'ollama:llama3.2', name: 'Llama 3.2', provider: 'ollama', canonicalRef: 'ollama:llama3.2' },
    ];
    for (const a of models) {
      expect(compareModels(a, a)).toBe(0);
      for (const b of models) {
        const ab = Math.sign(compareModels(a, b));
        const ba = Math.sign(compareModels(b, a));
        expect(ab + ba).toBe(0);
      }
    }
  });

  it('withholds Magpie groups in assignPlanModels when Magpie is out of model scope', () => {
    const allowedOnlyAnthropic: RoutingModel[] = [
      { ref: 'anthropic:claude-sonnet-4', name: 'Claude Sonnet 4', provider: 'anthropic' },
    ];
    const plan = [
      { id: 't1', title: 'Write tests', description: 'test', agentId: 'agent-backend', stage: 'implementation' as const, complexity: 'standard' as const, priority: 'medium' as const, dependsOn: [] },
    ];
    const out = assignPlanModels(
      plan,
      chooseTiers(allowedOnlyAnthropic),
      new Set(allowedOnlyAnthropic.map((m) => m.ref)),
      () => false,
      { groups: { standard: 'magpie:group/ahq-standard' } },
    );
    expect(out[0].model).toBe('anthropic:claude-sonnet-4');
  });

  it('rejects duplicate section keys and duplicate command names in parsePackJson, and guards empty exportUserPack', () => {
    const dupKeys = parsePackJson(JSON.stringify({
      schemaVersion: 1,
      id: 'dup-keys',
      name: 'Dup Keys',
      version: '1.0.0',
      author: 'Test',
      description: 'Test',
      lessons: [
        { key: 'same', kind: 'fact', text: 'First lesson text long enough' },
        { key: 'same', kind: 'fact', text: 'Second lesson text long enough' },
      ],
    }));
    expect(dupKeys.ok).toBe(false);

    const dupCmd = parsePackJson(JSON.stringify({
      schemaVersion: 1,
      id: 'dup-cmds',
      name: 'Dup Cmds',
      version: '1.0.0',
      author: 'Test',
      description: 'Test',
      commands: [
        { key: 'c1', name: 'review', description: 'one', template: 'Review A' },
        { key: 'c2', name: 'review', description: 'two', template: 'Review B' },
      ],
    }));
    expect(dupCmd.ok).toBe(false);

    expect(() =>
      exportUserPack({
        id: 'empty',
        name: 'Empty',
        version: '1.0.0',
        author: 'User',
        description: 'Empty',
        agents: [],
        lessons: [],
        commands: [],
        goals: [],
      }),
    ).toThrow(/at least one valid item/i);
  });

  it('handles $ARGUMENTS word boundary, mid-token quotes, and /model slash completion', () => {
    expect(parseCommandArgs('--flag="hello world" plain')).toEqual(['--flag=hello world', 'plain']);
    expect(expandCustomCommandTemplate('Check $ARGUMENTS_EXTRA vs $ARGUMENTS', 'src/a.ts')).toBe(
      'Check $ARGUMENTS_EXTRA vs src/a.ts',
    );

    const tok = completionToken('/model openai/gpt', '/model openai/gpt'.length);
    expect(tok).toMatchObject({ kind: 'argument', command: 'model', query: 'openai/gpt' });
    const applied = applyCompletion('/model openai/gpt', tok!, {
      id: 'm1',
      label: 'GPT-5',
      detail: 'OpenAI',
      insert: 'openai:gpt-5',
    });
    expect(applied.text).toBe('/model openai:gpt-5 ');
  });

  it('includes verifyCommand, item descriptions, capped overflow count, and omits blank nextHandoff in buildContinuePrompt', () => {
    const items = Array.from({ length: 14 }, (_, i) => ({
      id: `i-${i + 1}`,
      title: `Task ${i + 1}`,
      description: i === 0 ? 'First item detail' : undefined,
      status: 'pending' as const,
      createdAt: 1,
      updatedAt: 1,
    }));
    const goal: ProgressGoal = {
      id: 'g-1',
      title: 'Hardening Release',
      summary: 'Audit fixes',
      status: 'active',
      verifyCommand: 'npm test',
      acceptanceCriteria: ['All green'],
      decisions: ['Keep API backwards-compatible'],
      items,
      checkpoints: [{
        id: 'cp-1',
        timestamp: 1_700_000_000_000,
        summary: 'Core done',
        completedItemIds: [],
        touchedFiles: [],
        nextHandoff: '   ',
        source: 'manual',
      }],
      createdAt: 1,
      updatedAt: 1,
    };
    const prompt = buildContinuePrompt(goal);
    expect(prompt).toContain('Verification command: npm test');
    expect(prompt).toContain('Task 1 — First item detail');
    expect(prompt).toContain('…and 2 more');
    expect(prompt).not.toContain('Next handoff:');

    const emptyGoal: ProgressGoal = { ...goal, items: [], checkpoints: [] };
    expect(buildContinuePrompt(emptyGoal)).toContain('No checklist items defined yet');
  });
});
