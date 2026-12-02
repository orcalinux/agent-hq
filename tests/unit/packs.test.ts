import { afterEach, describe, expect, it } from 'vitest';
import { countPackItems, defaultPackSelection, exportUserPack, parsePackJson, slugifyPackId } from '@/engine/packs';
import { STARTER_PACKS } from '@/engine/starterPacks';
import { useAgentStore } from '@/store/useAgentStore';
import type { AgentProfile, CustomChatCommand, Lesson, ProgressGoal } from '@/types';

const initialStateSnapshot = (() => {
  const s = useAgentStore.getState();
  return {
    agents: s.agents,
    selectedAgentId: s.selectedAgentId,
    customCommands: s.customCommands,
    installedPacks: s.installedPacks,
    installedGoalBlueprints: s.installedGoalBlueprints,
  };
})();

afterEach(() => {
  useAgentStore.setState(initialStateSnapshot);
});

describe('Modular plug-and-play packs validation and serialization', () => {
  it('validates every curated pack in STARTER_PACKS via parsePackJson', () => {
    expect(STARTER_PACKS).toHaveLength(4);
    for (const pack of STARTER_PACKS) {
      expect(countPackItems(pack)).toBeGreaterThan(0);
      const sel = defaultPackSelection(pack);
      expect(
        sel.agentKeys.length + sel.lessonKeys.length + sel.commandKeys.length + sel.blueprintKeys.length,
      ).toBe(countPackItems(pack));

      const parsed = parsePackJson(JSON.stringify(pack));
      expect(parsed.ok, `Pack "${pack.id}" failed validation`).toBe(true);
      if (parsed.ok) {
        expect(parsed.pack.id).toBe(pack.id);
        expect(parsed.pack.schemaVersion).toBe(1);
      }
    }
  });

  it('rejects invalid JSON, bad schema/ids/roles/lesson kinds, empty packs, and built-in command shadowing', () => {
    expect(parsePackJson('{not json')).toMatchObject({ ok: false, error: expect.stringContaining('JSON') });
    expect(parsePackJson('[]')).toMatchObject({ ok: false, error: expect.stringContaining('object') });
    expect(parsePackJson(JSON.stringify({ schemaVersion: 2, id: 'p1', name: 'P' }))).toMatchObject({
      ok: false,
      error: expect.stringContaining('schemaVersion'),
    });
    expect(parsePackJson(JSON.stringify({ schemaVersion: 1, id: 'Bad Pack!', name: 'P' }))).toMatchObject({
      ok: false,
      error: expect.stringContaining('Pack id'),
    });
    expect(parsePackJson(JSON.stringify({ schemaVersion: 1, id: 'ok-pack', name: 'Empty' }))).toMatchObject({
      ok: false,
      error: expect.stringContaining('no importable'),
    });

    for (const badRole of ['manager', 'intern', 'hacker']) {
      const res = parsePackJson(
        JSON.stringify({
          schemaVersion: 1,
          id: 'role-test',
          name: 'Role Test',
          agents: [{ name: 'X', role: badRole, title: 'T', systemPrompt: 'Do work' }],
        }),
      );
      expect(res.ok).toBe(false);
    }

    const badLesson = parsePackJson(
      JSON.stringify({
        schemaVersion: 1,
        id: 'lesson-test',
        name: 'Lesson Test',
        lessons: [{ kind: 'bogus_kind', text: 'Something' }],
      }),
    );
    expect(badLesson.ok).toBe(false);

    for (const reserved of ['help', 'approval', 'progress', 'checkpoint', 'continue', 'remember']) {
      const res = parsePackJson(
        JSON.stringify({
          schemaVersion: 1,
          id: 'shadow-test',
          name: 'Shadow Test',
          commands: [{ name: reserved, description: 'Shadow', template: 'Run {{input}}' }],
        }),
      );
      expect(res.ok, `Command /${reserved} must be rejected`).toBe(false);
      if (!res.ok) expect(res.error).toContain('built-in command');
    }
  });

  it('exportUserPack strips manager/intern roles and secrets and round-trips through parsePackJson', () => {
    expect(slugifyPackId('  Rust CLI & Test Hardening! ')).toBe('rust-cli-test-hardening');

    const agents: AgentProfile[] = [
      {
        ...(useAgentStore.getState().agents['agent-manager'] as AgentProfile),
        id: 'agent-manager',
        role: 'manager',
      },
      {
        ...(useAgentStore.getState().agents['agent-backend'] as AgentProfile),
        id: 'custom-rust',
        name: 'Ferris',
        role: 'backend',
        title: 'Rust CLI Engineer',
        specialty: 'Cargo & async',
        focus: 'Zero unsafe code',
        systemPrompt: 'Write idiomatic Rust with cargo test checks.',
      },
      {
        ...(useAgentStore.getState().agents['agent-backend'] as AgentProfile),
        id: 'intern-1',
        name: 'Junior',
        role: 'intern',
      },
    ];
    const lessons: Lesson[] = [
      {
        id: 'l-1',
        agentId: 'team',
        kind: 'convention',
        text: 'Avoid unwrap() in library crates.',
        source: 'user',
        pinned: true,
        uses: 4,
        confirmations: 2,
        createdAt: 1,
        lastUsedAt: 1,
      },
    ];
    const commands: CustomChatCommand[] = [
      { id: 'c-1', name: 'rust-check', description: 'Run cargo audit & test checklist', template: 'Check {{input}}', mode: 'ask' },
    ];
    const goals: ProgressGoal[] = [
      {
        id: 'g-1',
        title: 'Harden CLI errors',
        summary: 'Convert panics to structured errors',
        status: 'active',
        verifyCommand: 'cargo test',
        acceptanceCriteria: ['No panic paths'],
        decisions: ['Use thiserror'],
        items: [{ id: 'i-1', title: 'Replace unwrap calls', description: 'In src/cli', status: 'verified', updatedAt: 1 }],
        checkpoints: [],
        createdAt: 1,
        updatedAt: 1,
      },
    ];

    const exported = exportUserPack({
      id: 'My Rust Pack',
      name: 'Rust CLI Hardening',
      version: '1.2.0',
      author: 'Mahmoud',
      description: 'Clean shareable Rust pack',
      agents,
      lessons,
      commands,
      goals,
    });

    expect(exported.id).toBe('my-rust-pack');
    expect(exported.agents).toHaveLength(1);
    expect(exported.agents?.[0].name).toBe('Ferris');
    expect(JSON.stringify(exported)).not.toContain('agent-manager');
    expect(JSON.stringify(exported)).not.toContain('apiKey');

    const reimported = parsePackJson(JSON.stringify(exported));
    expect(reimported.ok).toBe(true);
    if (reimported.ok) {
      expect(reimported.pack.goalBlueprints?.[0].title).toBe('Harden CLI errors');
      expect(reimported.pack.commands?.[0].name).toBe('rust-check');
    }
  });

  it('tracks sourcePackId provenance in useAgentStore and uninstalls cleanly without removing user items', () => {
    const store = useAgentStore.getState();
    expect(store.installedPacks).toEqual([]);
    expect(store.installedGoalBlueprints).toEqual([]);

    const manualAgentId = store.addCustomAgent({
      name: 'MyManualDev',
      role: 'backend',
      title: 'Manual Specialist',
      specialty: 'Custom',
      focus: 'User trained',
      department: 'Engineering',
      roomLocation: 'Dev Bay',
      systemPrompt: 'Manual agent prompt',
    });
    const manualCmdRes = store.upsertCustomCommand({
      name: 'my-manual-cmd',
      description: 'User created command',
      template: 'Inspect {{input}}',
    });
    expect(manualCmdRes.ok).toBe(true);

    const packAgentId = store.addCustomAgent({
      name: 'AriaPack',
      role: 'frontend',
      title: 'Pack UI Engineer',
      specialty: 'A11y',
      focus: 'ARIA',
      department: 'Engineering',
      roomLocation: 'Dev Bay',
      systemPrompt: 'Pack agent prompt',
      sourcePackId: 'pack-test',
    });
    const packCmdRes = store.upsertCustomCommand({
      name: 'pack-cmd',
      description: 'From pack',
      template: 'Check {{input}}',
      sourcePackId: 'pack-test',
    });
    expect(packCmdRes.ok).toBe(true);

    store.addGoalBlueprints([
      {
        id: 'pack-test:bp-1',
        key: 'bp-1',
        title: 'Pack Blueprint',
        summary: 'Checklist from pack',
        acceptanceCriteria: ['Done'],
        items: [{ title: 'Step 1' }],
        sourcePackId: 'pack-test',
        sourcePackName: 'Test Pack',
      },
    ]);
    store.recordInstalledPack({
      id: 'pack-test',
      name: 'Test Pack',
      version: '1.0.0',
      author: 'Community',
      installedAt: Date.now(),
      agentIds: [packAgentId],
      lessonIds: [],
      commandIds: packCmdRes.ok ? [packCmdRes.command.id] : [],
      blueprintKeys: ['bp-1'],
    });

    expect(useAgentStore.getState().agents[packAgentId]?.sourcePackId).toBe('pack-test');
    expect(useAgentStore.getState().installedPacks).toHaveLength(1);
    expect(useAgentStore.getState().installedGoalBlueprints).toHaveLength(1);

    useAgentStore.getState().removeInstalledPack('pack-test');
    const after = useAgentStore.getState();
    expect(after.installedPacks).toEqual([]);
    expect(after.installedGoalBlueprints).toEqual([]);
    expect(after.agents[packAgentId]).toBeUndefined();
    expect(after.customCommands.some((c) => c.name === 'pack-cmd')).toBe(false);

    // Manually created agent & command must survive intact
    expect(after.agents[manualAgentId]).toBeDefined();
    expect(after.customCommands.some((c) => c.name === 'my-manual-cmd')).toBe(true);
  });
});
