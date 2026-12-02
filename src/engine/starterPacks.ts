import type { AgentHqPack } from '@/types';

export const STARTER_PACKS: AgentHqPack[] = [
  {
    schemaVersion: 1,
    id: 'pack-ts-react',
    name: 'TypeScript & React Engineering',
    version: '1.0.0',
    author: 'Agent HQ Community',
    description: 'Accessible React UI engineer, strict TypeScript core reviewer, UI regression slash commands, and a UI feature goal blueprint.',
    tags: ['typescript', 'react', 'accessibility', 'playwright'],
    agents: [
      {
        key: 'ts-ui',
        name: 'Aria',
        role: 'frontend',
        title: 'Accessibility & React UI Engineer',
        specialty: 'React 19, Tailwind CSS, ARIA & Web Accessibility',
        focus: 'Use native semantic HTML controls, preserve keyboard navigation, and verify TypeScript compilation.',
        systemPrompt: 'You build accessible React components with semantic HTML, keyboard support, minimal diffs, and strict TypeScript types.',
        skills: ['react', 'typescript', 'accessibility'],
      },
      {
        key: 'ts-core',
        name: 'Strict',
        role: 'architect',
        title: 'TypeScript API & State Architect',
        specialty: 'Type-safe contracts, Zustand state & boundary checks',
        focus: 'Design pure shared engines separated from DOM/Node bindings with explicit validation and zero duplicate helpers.',
        systemPrompt: 'You design pure, strictly typed TypeScript modules and cleanly decoupled state/server boundaries.',
        skills: ['typescript', 'architecture', 'testing'],
      },
    ],
    lessons: [
      {
        key: 'ts-no-any',
        kind: 'convention',
        text: 'Avoid adding `any` or unchecked casts across shared TypeScript API contracts; narrow unknown inputs explicitly.',
        pinned: true,
      },
      {
        key: 'ts-a11y-errors',
        kind: 'convention',
        text: 'Defer inline form validation feedback until blur or submit and pair visual error styles with aria-invalid and aria-describedby.',
        pinned: false,
      },
      {
        key: 'ts-pure-engine',
        kind: 'decision',
        text: 'Keep business rules inside pure src/engine modules with zero React/DOM imports so Node CLI and unit tests share one source of truth.',
        pinned: false,
      },
    ],
    commands: [
      {
        key: 'ts-component-audit',
        name: 'ui-audit',
        description: 'Audit a component or view for accessibility, TypeScript safety, and layout issues',
        mode: 'ask',
        template: 'Audit {{input}} (or {{file}} if unspecified) for keyboard navigation, semantic ARIA states, empty/error states, and strict TypeScript types. List concrete issues with file paths.',
      },
      {
        key: 'ts-feature-plan',
        name: 'ts-plan',
        description: 'Plan a strict TypeScript + React feature with unit and Playwright coverage',
        mode: 'plan',
        template: 'Plan how to implement {{input}} in {{project}} with pure core helpers, clean React components, unit tests, and E2E verification.',
      },
    ],
    goalBlueprints: [
      {
        key: 'bp-ts-feature',
        title: 'Modular UI & State Feature Rollout',
        summary: 'End-to-end delivery tracker for a frontend + state feature with typecheck, unit tests, and browser E2E checks.',
        verifyCommand: 'npm run typecheck && npm test',
        acceptanceCriteria: [
          'Zero TypeScript errors across app and node tsconfigs',
          'Accessible form states, keyboard navigation, and empty/error states',
          'Passing unit and Playwright E2E regression tests',
        ],
        decisions: [
          'Keep shared pure logic outside React components for direct Vitest testing',
          'Reuse existing UI primitives rather than duplicating styles',
        ],
        items: [
          { title: 'Define shared types and pure state/engine logic', description: 'Specify data models, validators, and edge cases.' },
          { title: 'Implement UI component and wire store actions', description: 'Follow accessible form and keyboard semantics.' },
          { title: 'Add unit tests and Playwright E2E coverage', description: 'Verify persistence across reload and error paths.' },
        ],
      },
    ],
  },
  {
    schemaVersion: 1,
    id: 'pack-python-backend',
    name: 'Python & FastAPI Backend',
    version: '1.0.0',
    author: 'Agent HQ Community',
    description: 'Backend API specialist, Pydantic/pytest lessons, API endpoint planning command, and service hardening blueprint.',
    tags: ['python', 'fastapi', 'pytest', 'backend'],
    agents: [
      {
        key: 'py-api',
        name: 'Viper',
        role: 'backend',
        title: 'Python & FastAPI Engineer',
        specialty: 'FastAPI, Pydantic validation, async services & pytest',
        focus: 'Enforce strict schema validation, clean dependency injection, and pytest fixture isolation.',
        systemPrompt: 'You design resilient Python services with explicit Pydantic schemas, parameterized storage queries, and comprehensive pytest coverage.',
        skills: ['python', 'fastapi', 'pytest'],
      },
    ],
    lessons: [
      {
        key: 'py-pydantic',
        kind: 'convention',
        text: 'Validate all external Python API request and configuration payloads through explicit Pydantic models rather than unvalidated dicts.',
        pinned: true,
      },
      {
        key: 'py-sql-param',
        kind: 'pitfall',
        text: 'Never interpolate user input into raw SQL queries or shell commands; always use bound parameters and argument lists.',
        pinned: false,
      },
      {
        key: 'py-pytest-iso',
        kind: 'convention',
        text: 'Isolate Python tests using tmp_path fixtures and avoid mutating global module state across test functions.',
        pinned: false,
      },
    ],
    commands: [
      {
        key: 'py-endpoint',
        name: 'py-endpoint',
        description: 'Plan a validated Python backend endpoint with pytest cases',
        mode: 'plan',
        template: 'Design and plan a Python backend endpoint for {{input}}, covering schema validation, error status codes, storage changes, and pytest coverage.',
      },
      {
        key: 'py-review',
        name: 'py-review',
        description: 'Review Python files for edge cases, error handling, and typing',
        mode: 'ask',
        template: 'Review {{input}} (defaulting to {{file}}) for missing type hints, blocked event loops, exception handling gaps, and test edge cases.',
      },
    ],
    goalBlueprints: [
      {
        key: 'bp-py-service',
        title: 'Python API Endpoint & Service Delivery',
        summary: 'Structured delivery checklist for a Python API module with isolated tests.',
        verifyCommand: 'python -m pytest -q',
        acceptanceCriteria: [
          'Input schemas validate and return structured 4xx errors on invalid payloads',
          'All new endpoints have isolated pytest coverage for happy and failure paths',
        ],
        decisions: [
          'Keep HTTP handlers thin and move domain logic into testable pure Python helpers',
        ],
        items: [
          { title: 'Define request/response models and error contract' },
          { title: 'Implement domain service and storage layer' },
          { title: 'Add happy-path and negative pytest suite' },
        ],
      },
    ],
  },
  {
    schemaVersion: 1,
    id: 'pack-security-qa',
    name: 'Security & QA Hardening',
    version: '1.0.0',
    author: 'Agent HQ Community',
    description: 'Adversarial security reviewer, boundary & path-traversal rules, threat-check command, and hardening checklist.',
    tags: ['security', 'qa', 'hardening', 'owasp'],
    agents: [
      {
        key: 'sec-auditor',
        name: 'Warden',
        role: 'qa',
        title: 'Application Security Auditor',
        specialty: 'Input validation, path/command safety, secret redaction & auth checks',
        focus: 'Inspect file paths, spawned commands, serialization bounds, formula injection, and error paths before shipping.',
        systemPrompt: 'You perform focused application security reviews verifying path containment, non-shell execution, secret redaction, and boundary checks.',
        skills: ['security', 'code-review', 'testing'],
      },
    ],
    lessons: [
      {
        key: 'sec-path',
        kind: 'pitfall',
        text: 'Resolve every workspace-relative path with symlink-aware containment checks before reading, writing, or deleting.',
        pinned: true,
      },
      {
        key: 'sec-no-shell',
        kind: 'convention',
        text: 'Spawn subprocesses with explicit argument arrays and shell: false; reject shell metacharacters and unapproved flags.',
        pinned: false,
      },
      {
        key: 'sec-secrets',
        kind: 'pitfall',
        text: 'Never include plaintext API keys, environment tokens, or private machine credentials in exports, logs, or API responses.',
        pinned: true,
      },
      {
        key: 'sec-csv',
        kind: 'fact',
        text: 'Prefix spreadsheet formula characters (=, +, -, @, tab) with an apostrophe when serializing untrusted strings to CSV.',
        pinned: false,
      },
    ],
    commands: [
      {
        key: 'sec-audit-cmd',
        name: 'sec-check',
        description: 'Run a targeted threat and boundary audit on a target file or subsystem',
        mode: 'ask',
        template: 'Perform a security and abuse audit on {{input}} (or {{file}}). Check input validation, path containment, command execution, secret leakage, and DoS bounds.',
      },
      {
        key: 'sec-test-cmd',
        name: 'neg-tests',
        description: 'Generate negative security/boundary tests for a subsystem',
        mode: 'plan',
        template: 'Plan negative boundary tests for {{input}} covering malformed inputs, unauthorized callers, traversal attempts, and size limits.',
      },
    ],
    goalBlueprints: [
      {
        key: 'bp-sec-audit',
        title: 'Security & Boundary Hardening Pass',
        summary: 'Systematic audit and regression test pass for exposed APIs, CLI flags, and persistence formats.',
        verifyCommand: 'npm test',
        acceptanceCriteria: [
          'All path/file inputs enforce containment and reject traversal/symlinks',
          'Sensitive fields redacted from responses and shareable exports',
          'Negative security unit tests added for every checked boundary',
        ],
        decisions: [
          'Fail closed with explicit error messages and HTTP 4xx status codes',
        ],
        items: [
          { title: 'Audit input parsers and file/command boundaries' },
          { title: 'Harden serialization, exports, and error handling' },
          { title: 'Write negative regression tests and verify audit passes' },
        ],
      },
    ],
  },
  {
    schemaVersion: 1,
    id: 'pack-large-refactor',
    name: 'Large Refactor & Migration Playbook',
    version: '1.0.0',
    author: 'Agent HQ Community',
    description: 'Incremental migration strategist, zero-breakage strangler rules, and phased refactor blueprint with verification checkpoints.',
    tags: ['refactor', 'migration', 'architecture', 'checkpoints'],
    agents: [
      {
        key: 'ref-lead',
        name: 'Atlas',
        role: 'architect',
        title: 'Incremental Migration Lead',
        specialty: 'Zero-downtime refactors, adapter shims & phased cutovers',
        focus: 'Split large refactors into independently verifiable steps so every checkpoint leaves tests green.',
        systemPrompt: 'You break large migrations into safe, incremental steps with compatibility shims and checkpoint-verified cutovers.',
        skills: ['refactoring', 'architecture'],
      },
    ],
    lessons: [
      {
        key: 'ref-green-steps',
        kind: 'decision',
        text: 'During large refactors, keep the build and existing test suite green at every intermediate checkpoint via narrow compatibility shims.',
        pinned: true,
      },
      {
        key: 'ref-no-big-bang',
        kind: 'pitfall',
        text: 'Do not rewrite unrelated callers in the first wave; extract and test the new module before swapping callers in bounded batches.',
        pinned: false,
      },
      {
        key: 'ref-cleanup-last',
        kind: 'convention',
        text: 'Remove legacy adapters and deprecated exports only in the final verified wave after all callers pass tests.',
        pinned: false,
      },
    ],
    commands: [
      {
        key: 'ref-wave-plan',
        name: 'refactor-waves',
        description: 'Split a large refactoring task into checkpoint-safe incremental waves',
        mode: 'plan',
        template: 'Break refactoring {{input}} into small, independently verifiable waves where the codebase stays compiling and green after every wave.',
      },
    ],
    goalBlueprints: [
      {
        key: 'bp-large-migration',
        title: 'Multi-Wave Architecture Refactor',
        summary: 'Phased refactor checklist keeping tests green across every checkpoint until legacy shims are removed.',
        verifyCommand: 'npm run typecheck && npm test',
        acceptanceCriteria: [
          'Build and full test suite pass at every intermediate checkpoint',
          'Public behavior preserved or explicitly migrated across all callers',
          'Temporary compatibility shims cleanly removed in the final step',
        ],
        decisions: [
          'Ship additive extraction first, migrate callers in small batches, prune dead paths last',
        ],
        items: [
          { title: 'Baseline: verify current tests and capture architectural contracts' },
          { title: 'Wave 1: extract target module behind compatibility adapter' },
          { title: 'Wave 2: migrate callers in tested batches' },
          { title: 'Final wave: remove legacy paths and re-verify full suite' },
        ],
      },
    ],
  },
];
