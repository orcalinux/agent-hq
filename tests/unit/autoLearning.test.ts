import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AUTO_LEARNING_DISTILL_PROMPT,
  autoLearnFromUserMessage,
  buildAutoLearningDistillPrompt,
  detectAutoLearningSignals,
  detectUnmatchedSpecialty,
  parseAutoLearningResponse,
  specialistToNewAgentSpec,
} from '../../src/engine/autoLearning';
import { DEFAULT_AGENTS } from '../../src/store/defaultState';
import { DEFAULT_TYPOGRAPHY } from '../../src/utils/typography';
import { applySettingsProfile, exportSettingsProfile, parseSettingsProfile } from '../../src/utils/profileExport';
import { useAgentStore } from '../../src/store/useAgentStore';
import { LESSON_SOURCE_LABEL, LESSON_SOURCES, type AgentProfile, type Lesson } from '../../src/types';
import {
  addLessons,
  LESSON_SOURCES as SERVER_LESSON_SOURCES,
  loadLessons,
  searchLessons,
} from '../../server/memory';

function makeLesson(over: Partial<Lesson> = {}): Lesson {
  return {
    id: `lsn-${Math.random().toString(36).slice(2, 8)}`,
    agentId: 'team',
    kind: 'convention',
    text: 'Always use pnpm instead of npm.',
    source: 'auto',
    createdAt: 1000,
    updatedAt: 1000,
    reinforced: 0,
    uses: 0,
    ...over,
  };
}

function makeCustomAgent(over: Partial<AgentProfile>): AgentProfile {
  return {
    ...DEFAULT_AGENTS['agent-backend'],
    id: 'agent-custom-1',
    name: 'Custom',
    ...over,
  };
}

describe('memory source type & profile export defaults', () => {
  it('registers auto as a valid lesson source across client and server', () => {
    expect(LESSON_SOURCES).toContain('auto');
    expect(SERVER_LESSON_SOURCES).toContain('auto');
    expect(LESSON_SOURCE_LABEL.auto).toBe('Auto-learned');
    expect(LESSON_SOURCE_LABEL.user).toBe('Taught by you');
  });

  it('defaults and round-trips autoLearning and autoCreateSpecialists in settings profiles', () => {
    const prev = useAgentStore.getState();
    try {
      const exported = exportSettingsProfile({
        ...prev,
        typography: DEFAULT_TYPOGRAPHY,
        autoLearning: false,
        autoCreateSpecialists: false,
      });
      expect(exported.autoLearning).toBe(false);
      expect(exported.autoCreateSpecialists).toBe(false);

      const parsed = parseSettingsProfile(JSON.stringify(exported));
      expect(parsed.ok).toBe(true);
      if (parsed.ok) {
        expect(parsed.profile.autoLearning).toBe(false);
        expect(parsed.profile.autoCreateSpecialists).toBe(false);
        applySettingsProfile(parsed.profile);
        const updated = useAgentStore.getState();
        expect(updated.autoLearning).toBe(false);
        expect(updated.autoCreateSpecialists).toBe(false);
      }

      // Legacy profile without the two flags defaults both to true
      const legacy = { ...exported } as Record<string, unknown>;
      delete legacy.autoLearning;
      delete legacy.autoCreateSpecialists;
      const legacyParsed = parseSettingsProfile(JSON.stringify(legacy));
      expect(legacyParsed.ok).toBe(true);
      if (legacyParsed.ok) {
        expect(legacyParsed.profile.autoLearning).toBe(true);
        expect(legacyParsed.profile.autoCreateSpecialists).toBe(true);
      }
    } finally {
      useAgentStore.setState({
        themePreference: prev.themePreference,
        typography: prev.typography,
        teamStrategy: prev.teamStrategy,
        maxParallel: prev.maxParallel,
        approvalMode: prev.approvalMode,
        learningMode: prev.learningMode,
        autoLearning: prev.autoLearning,
        autoCreateSpecialists: prev.autoCreateSpecialists,
        modelScope: prev.modelScope,
        complexityRouting: prev.complexityRouting,
        forceSetup: prev.forceSetup,
        tierModels: prev.tierModels,
        tierModes: prev.tierModes,
        roleDefaults: prev.roleDefaults,
        failoverOrder: prev.failoverOrder,
        maxTransientRetries: prev.maxTransientRetries,
        verificationCommand: prev.verificationCommand,
        notificationPrefs: prev.notificationPrefs,
      });
    }
  });
});

describe('detectAutoLearningSignals (English & Arabic)', () => {
  it('detects English conventions, pitfalls, decisions, preferences, and routes owners', () => {
    const teamRule = detectAutoLearningSignals('We use pnpm instead of npm across the project.', [], DEFAULT_AGENTS);
    expect(teamRule).toHaveLength(1);
    expect(teamRule[0]).toMatchObject({ agentId: 'team', source: 'auto', kind: 'decision' });

    const feRule = detectAutoLearningSignals(
      'Always use the shared Tailwind Button component for UI actions and never use inline styles.',
      [],
      DEFAULT_AGENTS
    );
    expect(feRule).toHaveLength(1);
    expect(feRule[0].agentId).toBe('agent-frontend');

    const pitfallRule = detectAutoLearningSignals(
      'Never commit .env secrets or skip request validation on API routes.',
      [],
      DEFAULT_AGENTS
    );
    expect(pitfallRule).toHaveLength(1);
    expect(pitfallRule[0].kind).toBe('pitfall');

    const prefRule = detectAutoLearningSignals(
      'Prefer Zustand slice creators rather than monolithic store files.',
      [],
      DEFAULT_AGENTS
    );
    expect(prefRule).toHaveLength(1);
    expect(prefRule[0].kind).toBe('preference');

    const explicitMention = detectAutoLearningSignals(
      'Rule: @Sentinel must verify every release with npm run typecheck.',
      [],
      DEFAULT_AGENTS
    );
    expect(explicitMention).toHaveLength(1);
    expect(explicitMention[0]).toMatchObject({ agentId: 'agent-qa', kind: 'convention' });

    const factRule = detectAutoLearningSignals(
      'Fact: The Stripe webhook secret lives in config/webhooks.ts.',
      [],
      DEFAULT_AGENTS
    );
    expect(factRule).toHaveLength(1);
    expect(factRule[0].kind).toBe('fact');
  });

  it('extracts durable rules in mixed sentences while dropping single-task clutter', () => {
    const signals = detectAutoLearningSignals(
      'Fix typo on line 12 in Header.tsx. Also make sure all React components use Tailwind tokens instead of hardcoded colors.',
      [],
      DEFAULT_AGENTS
    );
    expect(signals).toHaveLength(1);
    expect(signals[0].text).toContain('React components');
    expect(signals[0].text).not.toContain('line 12');
    expect(signals[0].agentId).toBe('agent-frontend');
  });

  it('detects Egyptian and Modern Standard Arabic durable rules including mixed English terms', () => {
    const ar1 = detectAutoLearningSignals('دايمًا استخدم pnpm بدل npm في كل السكربتات.', [], DEFAULT_AGENTS);
    expect(ar1).toHaveLength(1);
    expect(ar1[0]).toMatchObject({ agentId: 'team', source: 'auto' });

    const ar2 = detectAutoLearningSignals('لازم كل الـ API endpoints تتحقق من المدخلات باستخدام Zod.', [], DEFAULT_AGENTS);
    expect(ar2).toHaveLength(1);
    expect(ar2[0].agentId).toBe('agent-backend');

    const ar3 = detectAutoLearningSignals('بلاش نستخدم inline styles في مكونات React.', [], DEFAULT_AGENTS);
    expect(ar3).toHaveLength(1);
    expect(ar3[0]).toMatchObject({ agentId: 'agent-frontend', kind: 'pitfall' });

    const ar4 = detectAutoLearningSignals('ممنوع تعديل الـ migrations القديمة بعد تطبيقها.', [], DEFAULT_AGENTS);
    expect(ar4).toHaveLength(1);
    expect(ar4[0].kind).toBe('pitfall');

    const ar5 = detectAutoLearningSignals('المشروع بيستخدم Vite و Tailwind في الواجهة.', [], DEFAULT_AGENTS);
    expect(ar5).toHaveLength(1);
    expect(ar5[0].kind).toBe('decision');
  });

  it('rejects greetings, questions, slash commands, short chatter, and single-task noise', () => {
    const noisy = [
      '',
      'hi',
      'status?',
      'thanks!',
      'مرحبا',
      'ازيك عامل ايه؟',
      'fix typo on line 12',
      'what is in App.tsx?',
      'Should we always use Vitest?',
      '/remember always use pnpm',
      '/help',
      'use dark theme',
      'never mind',
      'Please add a settings button in Header.tsx',
      'build a todo app',
    ];
    for (const msg of noisy) {
      expect(detectAutoLearningSignals(msg, [], DEFAULT_AGENTS), `Expected rejection for "${msg}"`).toEqual([]);
    }
  });

  it('accepts concise short messages only when explicit durable cues and technical substance exist', () => {
    const shortRule = detectAutoLearningSignals('Always use pnpm', [], DEFAULT_AGENTS);
    expect(shortRule).toHaveLength(1);
    expect(shortRule[0].agentId).toBe('team');
  });

  it('deduplicates against existingLessons and keeps opposite-polarity rules separate', () => {
    const existing = [
      makeLesson({ id: 'lsn-1', agentId: 'team', text: 'Always use pnpm instead of npm' }),
      makeLesson({ id: 'lsn-2', agentId: 'agent-frontend', text: 'Use Tailwind CSS classes for button styling' }),
      makeLesson({ id: 'lsn-3', agentId: 'team', text: 'Always use strict TypeScript config' }),
    ];

    // Exact / paraphrase duplicate is skipped
    expect(detectAutoLearningSignals('We always use pnpm rather than npm.', existing, DEFAULT_AGENTS)).toEqual([]);
    expect(detectAutoLearningSignals('Use pnpm instead of npm.', existing, DEFAULT_AGENTS)).toEqual([]);

    // Opposite polarity is NOT falsely dropped as duplicate
    const opposite = detectAutoLearningSignals('Never use strict TypeScript config overrides in tests.', existing, DEFAULT_AGENTS);
    expect(opposite).toHaveLength(1);

    // Expanding phrasing with moderate overlap carries reinforce metadata
    const expanded = detectAutoLearningSignals(
      'Always use Tailwind CSS classes for button styling and hover focus rings.',
      existing,
      DEFAULT_AGENTS
    );
    expect(expanded).toHaveLength(1);
    expect(expanded[0].novelty).toBeGreaterThan(0);
    expect(expanded[0].novelty).toBeLessThan(1);
  });
});

describe('detectUnmatchedSpecialty', () => {
  it('proposes specialists for uncovered technical domains when strong evidence exists', () => {
    const k8s = detectUnmatchedSpecialty(
      'We use Kubernetes with Helm charts and Terraform for staging deployments.',
      DEFAULT_AGENTS,
      []
    );
    expect(k8s).not.toBeNull();
    expect(k8s?.key).toBe('devops-cloud');
    expect(k8s?.baseRole).toBe('backend');
    expect(k8s?.department).toBe('Engineering');
    expect(k8s?.room).toBe('Dev Bay');

    const rust = detectUnmatchedSpecialty(
      'Always compile the Rust audio DSP core to WebAssembly with Cargo without unsafe blocks.',
      DEFAULT_AGENTS,
      []
    );
    expect(rust?.key).toBe('rust-systems');

    const mobile = detectUnmatchedSpecialty(
      'المشروع بيستخدم Flutter و Dart لتطبيق الموبايل.',
      DEFAULT_AGENTS,
      []
    );
    expect(mobile?.key).toBe('mobile-cross');
    expect(mobile?.baseRole).toBe('frontend');

    const db = detectUnmatchedSpecialty(
      'Always write reversible PostgreSQL Drizzle migrations and add GIN indexing on JSONB columns.',
      DEFAULT_AGENTS,
      []
    );
    expect(db?.key).toBe('database-data');

    const auth = detectUnmatchedSpecialty(
      'All client logins must enforce OAuth2 OIDC with PKCE and SOC2 audit compliance.',
      DEFAULT_AGENTS,
      []
    );
    expect(auth?.key).toBe('security-auth');
    expect(auth?.baseRole).toBe('qa');

    const a11y = detectUnmatchedSpecialty(
      'Always meet WCAG AA contrast ratios and support full Arabic RTL i18n layouts.',
      DEFAULT_AGENTS,
      []
    );
    expect(a11y?.key).toBe('a11y-i18n');

    const otel = detectUnmatchedSpecialty(
      'Every service must emit OpenTelemetry traces and structured telemetry metrics to Grafana.',
      DEFAULT_AGENTS,
      []
    );
    expect(otel?.key).toBe('observability-telemetry');
  });

  it('proposes a specialist for explicit user module introductions outside built-in clusters', () => {
    const mod = detectUnmatchedSpecialty(
      "We're adding a WebRTC video streaming module for live rooms.",
      DEFAULT_AGENTS,
      []
    );
    expect(mod).not.toBeNull();
    expect(mod?.specialty.toLowerCase()).toContain('webrtc');
    const spec = specialistToNewAgentSpec(mod!);
    expect(spec.name).toBe(mod?.name);
    expect(spec.department).toBe(mod?.department);
    expect(spec.roomLocation).toBe(mod?.room);
  });

  it('does not propose specialists for greetings, trivial app prompts, core domains, or questions', () => {
    expect(detectUnmatchedSpecialty('hi', DEFAULT_AGENTS, [])).toBeNull();
    expect(detectUnmatchedSpecialty('status?', DEFAULT_AGENTS, [])).toBeNull();
    expect(detectUnmatchedSpecialty('build a todo app', DEFAULT_AGENTS, [])).toBeNull();
    expect(detectUnmatchedSpecialty('What is Docker and Kubernetes?', DEFAULT_AGENTS, [])).toBeNull();
    expect(detectUnmatchedSpecialty('Always use React hooks and Tailwind buttons.', DEFAULT_AGENTS, [])).toBeNull();
    expect(detectUnmatchedSpecialty('Always validate REST API payloads with Zod.', DEFAULT_AGENTS, [])).toBeNull();
  });

  it('does not duplicate a specialist when an existing agent already covers the domain', () => {
    const agentsWithK8s = {
      ...DEFAULT_AGENTS,
      'agent-devops': makeCustomAgent({
        id: 'agent-devops',
        name: 'Atlas',
        specialty: 'Kubernetes, Helm & Terraform',
        title: 'DevOps Engineer',
        focus: 'Manage Docker and CI/CD infrastructure',
      }),
    };
    const proposed = detectUnmatchedSpecialty(
      'Always set CPU and memory limits in Kubernetes Helm deployments.',
      agentsWithK8s,
      []
    );
    expect(proposed).toBeNull();
  });

  it('chooses non-colliding crisp names when preferred candidate names are already taken', () => {
    const agentsWithAtlas = {
      ...DEFAULT_AGENTS,
      'agent-atlas': makeCustomAgent({ id: 'agent-atlas', name: 'Atlas', specialty: 'Billing' }),
    };
    const k8s = detectUnmatchedSpecialty(
      'We use Kubernetes with Helm charts and Terraform.',
      agentsWithAtlas,
      []
    );
    expect(k8s).not.toBeNull();
    expect(k8s?.name).not.toBe('Atlas');
    expect(k8s?.name).toBe('Kube');
  });
});

describe('parseAutoLearningResponse & prompt builder', () => {
  it('builds a distillation prompt and safely parses bounded JSON with thinking blocks', () => {
    const prompt = buildAutoLearningDistillPrompt({
      text: 'Always use pnpm and Postgres migrations.',
      agents: DEFAULT_AGENTS,
      existingLessons: [makeLesson({ text: 'Run vitest before pushing' })],
    });
    expect(AUTO_LEARNING_DISTILL_PROMPT).toContain('"lessons"');
    expect(prompt).toContain('Always use pnpm');
    expect(prompt).toContain('Already known');

    const raw = `<think>Extracting durable rules</think>
\`\`\`json
{
  "lessons": [
    { "agentId": "team", "kind": "convention", "text": "Use pnpm for all workspace scripts." },
    { "agentId": "new-specialist", "kind": "pitfall", "text": "Never edit applied Postgres migrations." },
    { "agentId": "agent-ghost", "kind": "fact", "text": "Unknown agent should be ignored." },
    { "agentId": "team", "kind": "fact", "text": "short" },
    { "agentId": "agent-frontend", "kind": "preference", "text": "Prefer semantic HTML buttons." },
    { "agentId": "agent-qa", "kind": "fact", "text": "Fourth valid lesson must be dropped by cap of 3." }
  ],
  "specialist": {
    "key": "postgres-dba",
    "name": "Pulse",
    "specialty": "PostgreSQL & Migrations",
    "baseRole": "backend",
    "focus": "Own schemas and migrations.",
    "systemPrompt": "You are a PostgreSQL specialist.",
    "reason": "Postgres domain detected."
  }
}
\`\`\``;

    const parsed = parseAutoLearningResponse(raw, Object.keys(DEFAULT_AGENTS), ['Pulse', 'Titan']);
    expect(parsed.lessons).toHaveLength(3);
    expect(parsed.lessons.map((l) => l.text)).not.toContain('Unknown agent should be ignored.');
    expect(parsed.lessons.map((l) => l.text)).not.toContain('Fourth valid lesson must be dropped by cap of 3.');
    expect(parsed.lessons[1].agentId).toBe('postgres-dba');
    expect(parsed.specialist).not.toBeNull();
    expect(parsed.specialist?.name).toBe('Pulse-2');
    expect(parsed.specialist?.department).toBe('Engineering');
    expect(parsed.specialist?.room).toBe('Dev Bay');
  });

  it('returns empty safe defaults when LLM output is malformed', () => {
    expect(parseAutoLearningResponse('not valid json at all', ['agent-frontend'])).toEqual({
      lessons: [],
      specialist: null,
    });
  });
});

describe('autoLearnFromUserMessage & server/memory persistence', () => {
  let root: string;
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-hq-autolearn-'));
  });
  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('creates an unmatched specialist, attaches domain + team lessons with source=auto, and persists to server/memory', async () => {
    const roster: Record<string, AgentProfile> = { ...DEFAULT_AGENTS };
    const createSpecialist = vi.fn((spec) => {
      const id = `agent-spec-${spec.key}`;
      roster[id] = makeCustomAgent({
        id,
        name: spec.name,
        role: spec.baseRole,
        specialty: spec.specialty,
        focus: spec.focus,
        department: spec.department,
        roomLocation: spec.room,
        systemPrompt: spec.systemPrompt,
      });
      return id;
    });

    const result = await autoLearnFromUserMessage({
      text: 'We use pnpm instead of npm across the project. Always define CPU and memory limits on Kubernetes pods and Helm charts.',
      agents: roster,
      existingLessons: loadLessons(root),
      autoLearningEnabled: true,
      autoCreateSpecialistsEnabled: true,
      createSpecialist,
      addLessons: (inputs) => addLessons(root, inputs),
    });

    expect(createSpecialist).toHaveBeenCalledTimes(1);
    expect(result.createdSpecialist).not.toBeNull();
    expect(result.createdSpecialist?.agentId).toBe('agent-spec-devops-cloud');
    expect(result.lessonsAdded).toHaveLength(2);
    expect(result.lessonsAdded.every((l) => l.source === 'auto')).toBe(true);
    expect(result.lessonsAdded.find((l) => l.text.includes('Kubernetes'))?.agentId).toBe('agent-spec-devops-cloud');
    expect(result.lessonsAdded.find((l) => l.text.includes('pnpm'))?.agentId).toBe('team');

    const persisted = loadLessons(root);
    expect(persisted).toHaveLength(2);
    const search = await searchLessons(root, persisted, 'Kubernetes pod memory limits', null);
    expect(search.hits).toHaveLength(1);
    expect(search.hits[0].lesson.source).toBe('auto');

    // Sending another Kubernetes rule now reuses the created specialist without creating a duplicate agent
    const second = await autoLearnFromUserMessage({
      text: 'Never deploy Kubernetes pods as root user in Helm templates.',
      agents: roster,
      existingLessons: persisted,
      autoLearningEnabled: true,
      autoCreateSpecialistsEnabled: true,
      createSpecialist,
      addLessons: (inputs) => addLessons(root, inputs),
    });
    expect(createSpecialist).toHaveBeenCalledTimes(1);
    expect(second.createdSpecialist).toBeNull();
    expect(second.lessonsAdded).toHaveLength(1);
    expect(second.lessonsAdded[0].agentId).toBe('agent-spec-devops-cloud');
  });

  it('respects autoLearningEnabled=false and autoCreateSpecialistsEnabled=false toggles', async () => {
    const createSpecialist = vi.fn(() => 'agent-spec-1');
    const addSpy = vi.fn((inputs) => addLessons(root, inputs));
    const llmSpy = vi.fn();

    const off = await autoLearnFromUserMessage({
      text: 'Always use Kubernetes with Helm charts.',
      agents: DEFAULT_AGENTS,
      existingLessons: [],
      autoLearningEnabled: false,
      autoCreateSpecialistsEnabled: true,
      createSpecialist,
      addLessons: addSpy,
      llmDistill: llmSpy,
    });
    expect(off).toEqual({
      lessonsAdded: [],
      reinforcedCount: 0,
      createdSpecialist: null,
      skippedReason: 'disabled',
    });
    expect(createSpecialist).not.toHaveBeenCalled();
    expect(addSpy).not.toHaveBeenCalled();
    expect(llmSpy).not.toHaveBeenCalled();

    const noSpec = await autoLearnFromUserMessage({
      text: 'Always use Kubernetes with Helm charts for deployments.',
      agents: DEFAULT_AGENTS,
      existingLessons: [],
      autoLearningEnabled: true,
      autoCreateSpecialistsEnabled: false,
      createSpecialist,
      addLessons: addSpy,
    });
    expect(createSpecialist).not.toHaveBeenCalled();
    expect(noSpec.createdSpecialist).toBeNull();
    expect(noSpec.lessonsAdded).toHaveLength(1);
    expect(noSpec.lessonsAdded[0].source).toBe('auto');
  });

  it('uses optional llmDistill when valid and falls back to deterministic extraction on error', async () => {
    const createSpecialist = vi.fn(() => 'agent-ml-1');

    const distilled = await autoLearnFromUserMessage({
      text: 'We are building a PyTorch RAG retrieval service with vector embeddings.',
      agents: DEFAULT_AGENTS,
      existingLessons: [],
      autoLearningEnabled: true,
      autoCreateSpecialistsEnabled: true,
      createSpecialist,
      addLessons: (inputs) => addLessons(root, inputs),
      llmDistill: async () =>
        JSON.stringify({
          lessons: [
            { agentId: 'new-specialist', kind: 'decision', text: 'Use PyTorch embeddings for the RAG retrieval pipeline.' },
          ],
          specialist: {
            key: 'ml-rag',
            name: 'Vector',
            specialty: 'PyTorch & RAG',
            baseRole: 'backend',
            focus: 'Own embeddings and retrieval quality.',
            systemPrompt: 'You are Vector, an ML & RAG specialist.',
            reason: 'RAG pipeline introduced.',
          },
        }),
    });
    expect(distilled.createdSpecialist?.agentId).toBe('agent-ml-1');
    expect(distilled.lessonsAdded[0]).toMatchObject({ agentId: 'agent-ml-1', source: 'auto' });

    const fallback = await autoLearnFromUserMessage({
      text: 'Always use Vitest for unit testing in TypeScript.',
      agents: DEFAULT_AGENTS,
      existingLessons: loadLessons(root),
      autoLearningEnabled: true,
      autoCreateSpecialistsEnabled: true,
      createSpecialist,
      addLessons: (inputs) => addLessons(root, inputs),
      llmDistill: async () => {
        throw new Error('provider offline');
      },
    });
    expect(fallback.lessonsAdded).toHaveLength(1);
    expect(fallback.lessonsAdded[0]).toMatchObject({ agentId: 'agent-qa', source: 'auto' });
  });

  it('reinforces closely related rules instead of duplicating and returns skip reasons on duplicates or noise', async () => {
    addLessons(root, [
      { agentId: 'agent-frontend', kind: 'convention', text: 'Use Tailwind CSS tokens for button styling', source: 'auto' },
      { agentId: 'team', kind: 'convention', text: 'Always use pnpm instead of npm', source: 'auto' },
    ]);

    const reinforced = await autoLearnFromUserMessage({
      text: 'Always use Tailwind CSS tokens for button styling and focus states.',
      agents: DEFAULT_AGENTS,
      existingLessons: loadLessons(root),
      autoLearningEnabled: true,
      autoCreateSpecialistsEnabled: true,
      addLessons: (inputs) => addLessons(root, inputs),
    });
    expect(reinforced.lessonsAdded).toHaveLength(0);
    expect(reinforced.reinforcedCount).toBe(1);
    expect(loadLessons(root).find((l) => l.agentId === 'agent-frontend')?.reinforced).toBe(1);

    const dup = await autoLearnFromUserMessage({
      text: 'Always use pnpm instead of npm.',
      agents: DEFAULT_AGENTS,
      existingLessons: loadLessons(root),
      autoLearningEnabled: true,
      autoCreateSpecialistsEnabled: true,
      addLessons: (inputs) => addLessons(root, inputs),
    });
    expect(dup).toEqual({
      lessonsAdded: [],
      reinforcedCount: 0,
      createdSpecialist: null,
      skippedReason: 'duplicate',
    });

    const slash = await autoLearnFromUserMessage({
      text: '/remember Always use pnpm',
      agents: DEFAULT_AGENTS,
      existingLessons: loadLessons(root),
      addLessons: (inputs) => addLessons(root, inputs),
    });
    expect(slash.skippedReason).toBe('slash-command');

    const noise = await autoLearnFromUserMessage({
      text: 'what is in App.tsx?',
      agents: DEFAULT_AGENTS,
      existingLessons: loadLessons(root),
      addLessons: (inputs) => addLessons(root, inputs),
    });
    expect(noise.skippedReason).toBe('no-durable-signals');
  });
});
