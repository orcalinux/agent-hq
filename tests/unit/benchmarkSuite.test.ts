import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  computeSummary,
  extractCode,
  grade,
  passAtK,
  percentile,
  PROVIDER_PRESETS,
  REFERENCE_SOLUTIONS,
  renderMarkdownReport,
  resolveCliConfig,
  runSelfTest,
  TASKS,
} from '../../scripts/benchmark.mjs';

describe('Benchmark Suite v2', () => {
  it('defines 25 well-formed tiered tasks with unique IDs and non-empty tests', () => {
    const raw = fs.readFileSync(path.resolve('scripts/benchmark.mjs'), 'utf8');
    expect(raw.startsWith('#!')).toBe(false);
    expect(TASKS).toHaveLength(25);
    const ids = new Set(TASKS.map((t) => t.id));
    expect(ids.size).toBe(25);
    const tiers = new Set(['easy', 'medium', 'hard', 'adversarial']);
    const categories = new Set(['algorithms', 'parsing', 'bugfix', 'security', 'concurrency', 'architecture']);
    for (const task of TASKS) {
      expect(tiers.has(task.tier)).toBe(true);
      expect(categories.has(task.category)).toBe(true);
      expect(task.prompt.length).toBeGreaterThan(20);
      expect(task.tests.length).toBeGreaterThanOrEqual(1);
      expect(typeof REFERENCE_SOLUTIONS[task.id as keyof typeof REFERENCE_SOLUTIONS]).toBe('string');
    }
  });

  it('passes 25/25 tasks via runSelfTest() inside isolated vm sandboxes', () => {
    const summary = runSelfTest();
    expect(summary.total).toBe(25);
    expect(summary.passed).toBe(25);
    for (const row of summary.details) {
      expect(row.pass, `reference solution failed for ${row.id}`).toBe(true);
    }
  });

  it('rejects wrong answers, missing functions, syntax errors, and infinite loops', () => {
    const slugTask = TASKS.find((t) => t.id === 'slugify')!;
    expect(grade('function slugify() { return "wrong"; }', slugTask)).toBe(false);
    expect(grade('function otherName(x) { return x; }', slugTask)).toBe(false);
    expect(grade('function slugify( {', slugTask)).toBe(false);
    expect(grade('function slugify() { while (true) {} }', slugTask, 50)).toBe(false);
  });

  it('extracts fenced code blocks across js/ts/plain fences', () => {
    expect(extractCode('Here is the code:\n```javascript\nfunction f() { return 1; }\n```\nDone.')).toBe('function f() { return 1; }');
    expect(extractCode('```ts\nfunction g() { return 2; }\n```')).toBe('function g() { return 2; }');
    expect(extractCode('function h() { return 3; }')).toBe('function h() { return 3; }');
  });

  it('computes pass@1, percentiles, per-tier breakdowns, and markdown tables cleanly', () => {
    const results = [
      { model: 'deepseek-chat', task: 'slugify', tier: 'easy', category: 'parsing', run: 1, pass: true, ms: 400, tokens: 120, promptTokens: 50, reasoningTokens: 0, cacheReadTokens: 25 },
      { model: 'deepseek-chat', task: 'evalExpr', tier: 'hard', category: 'parsing', run: 1, pass: false, ms: 900, tokens: 300, promptTokens: 80, reasoningTokens: 0, cacheReadTokens: 0 },
      { model: 'deepseek-reasoner', task: 'slugify', tier: 'easy', category: 'parsing', run: 1, pass: true, ms: 1200, tokens: 800, promptTokens: 50, reasoningTokens: 600, cacheReadTokens: 50 },
      { model: 'deepseek-reasoner', task: 'evalExpr', tier: 'hard', category: 'parsing', run: 1, pass: true, ms: 1800, tokens: 1100, promptTokens: 80, reasoningTokens: 850, cacheReadTokens: 0 },
    ];
    expect(passAtK(3, 4)).toBe(0.75);
    expect(passAtK(0, 0)).toBe(0);
    expect(percentile([100, 200, 400, 800, 1000], 95)).toBe(1000);
    expect(percentile([], 95)).toBeNull();

    const summary = computeSummary(['deepseek-chat', 'deepseek-reasoner'], results);
    expect(summary[0]).toMatchObject({ model: 'deepseek-chat', attempts: 2, passed: 1, passRate: 0.5, p95Ms: 900, tokens: 420, cacheReadTokens: 25 });
    expect(summary[0].byTier).toEqual({ easy: { passed: 1, total: 1 }, hard: { passed: 0, total: 1 } });
    expect(summary[1]).toMatchObject({ model: 'deepseek-reasoner', passed: 2, passRate: 1, reasoningTokens: 1450 });

    const md = renderMarkdownReport({ date: '2026-12-06', tasks: ['slugify', 'evalExpr'], runs: 1, summary });
    expect(md).toContain('Benchmark Suite v2');
    expect(md).toContain('| deepseek-reasoner | 2 / 2 | 100.0% |');
  });

  it('supports DeepSeek and OpenRouter CLI presets and filters by tier/category', () => {
    expect(PROVIDER_PRESETS.deepseek).toEqual({
      base: 'https://api.deepseek.com',
      envKey: 'DEEPSEEK_API_KEY',
      defaultModel: 'deepseek-chat',
    });
    const cfg = resolveCliConfig(
      ['--provider', 'deepseek', '--models', 'deepseek-chat,deepseek-reasoner', '--tier', 'adversarial', '--runs', '3'],
      { DEEPSEEK_API_KEY: 'sk-ds-test' },
    );
    expect(cfg.base).toBe('https://api.deepseek.com');
    expect(cfg.key).toBe('sk-ds-test');
    expect(cfg.models).toEqual(['deepseek-chat', 'deepseek-reasoner']);
    expect(cfg.runs).toBe(3);
    expect(cfg.selectedTasks.map((t) => t.id)).toEqual(['safePathResolve', 'jsonPatchApply', 'globMatch']);
  });
});
