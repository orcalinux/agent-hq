import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  computeSummary,
  extractCode,
  grade,
  mergeBenchmarkPayload,
  passAtK,
  percentile,
  PROVIDER_PRESETS,
  REFERENCE_SOLUTIONS,
  renderMarkdownReport,
  resolveCliConfig,
  runSelfTest,
  runWithConcurrency,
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
    expect(cfg.concurrency).toBe(1);
    expect(cfg.merge).toBe(false);
    expect(cfg.selectedTasks.map((t) => t.id)).toEqual(['safePathResolve', 'jsonPatchApply', 'globMatch']);
  });

  it('strips <think>...</think>, leading ...</think>, and unclosed <think> blocks before fence extraction', () => {
    const withThink = `<think>
Let me draft an idea:
\`\`\`js
function slugify() { return 'wrong-draft'; }
\`\`\`
</think>
Here is the final answer:
\`\`\`javascript
function slugify(text) { return text.toLowerCase(); }
\`\`\``;
    expect(extractCode(withThink, 'slugify')).toBe('function slugify(text) { return text.toLowerCase(); }');

    const leadingClose = `reasoning without opening tag...\n</think>\n\`\`\`js\nfunction f() { return 42; }\n\`\`\``;
    expect(extractCode(leadingClose, 'f')).toBe('function f() { return 42; }');

    const unclosed = `\`\`\`js\nfunction ok() { return 1; }\n\`\`\`\n<think>trailing unclosed reasoning`;
    expect(extractCode(unclosed, 'ok')).toBe('function ok() { return 1; }');

    const onlyUnclosed = `<think>still thinking...`;
    expect(extractCode(onlyUnclosed, 'ok')).toBe('');
  });

  it('selects the JS/TS fenced block defining fnName when multiple blocks exist and stays backward-compatible', () => {
    const multiBlock = `Example input:
\`\`\`json
{ "input": "Hello, World!" }
\`\`\`

Usage:
\`\`\`js
console.log(slugify("Hello, World!"));
\`\`\`

Implementation:
\`\`\`javascript
function slugify(text) {
  return String(text).normalize('NFD').replace(/[\\u0300-\\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}
\`\`\`

Python comparison:
\`\`\`python
def slugify(text):
    return text.lower()
\`\`\``;

    const extracted = extractCode(multiBlock, 'slugify');
    expect(extracted).toContain('function slugify(text)');
    const slugTask = TASKS.find((t) => t.id === 'slugify')!;
    expect(grade(extracted, slugTask)).toBe(true);

    // Without fnName, keeps backward-compatible first JS/TS block behavior
    expect(extractCode(multiBlock)).toBe('console.log(slugify("Hello, World!"));');
  });

  it('strips ESM export/export default prefixes so extracted functions execute cleanly in vm.runInContext', () => {
    const slugTask = TASKS.find((t) => t.id === 'slugify')!;
    const body = `String(text).normalize('NFD').replace(/[\\u0300-\\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')`;

    const variants = [
      `\`\`\`js\nexport function slugify(text) { return ${body}; }\n\`\`\``,
      `\`\`\`js\nexport default function slugify(text) { return ${body}; }\n\`\`\``,
      `\`\`\`js\nexport const slugify = (text) => ${body};\n\`\`\``,
      `\`\`\`js\nexport let slugify = function(text) { return ${body}; };\n\`\`\``,
      `\`\`\`js\nexport class Helper {}\nexport function slugify(text) { return ${body}; }\n\`\`\``,
      `\`\`\`js\nexport default function(text) { return ${body}; }\n\`\`\``,
      `\`\`\`js\nfunction slugify(text) { return ${body}; }\nexport default slugify;\n\`\`\``,
      `\`\`\`js\nfunction slugify(text) { return ${body}; }\nexport { slugify };\n\`\`\``,
    ];

    for (const reply of variants) {
      const code = extractCode(reply, 'slugify');
      expect(code).not.toMatch(/^\s*export\b/m);
      expect(grade(code, slugTask), `failed grading variant:\n${code}`).toBe(true);
    }
  });

  it('parses and clamps --concurrency (1..8) and executes runWithConcurrency with bounded parallelism and preserved order', async () => {
    expect(resolveCliConfig([], {}).concurrency).toBe(1);
    expect(resolveCliConfig(['--concurrency', '3'], {}).concurrency).toBe(3);
    expect(resolveCliConfig(['--concurrency', '0'], {}).concurrency).toBe(1);
    expect(resolveCliConfig(['--concurrency', '-4'], {}).concurrency).toBe(1);
    expect(resolveCliConfig(['--concurrency', '99'], {}).concurrency).toBe(8);
    expect(resolveCliConfig(['--concurrency', 'abc'], {}).concurrency).toBe(1);

    let active = 0;
    let peak = 0;
    const items = [1, 2, 3, 4, 5, 6, 7];
    const out = await runWithConcurrency(items, 3, async (n) => {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise((r) => setTimeout(r, (8 - n) * 2));
      active -= 1;
      return n * 10;
    });
    expect(out).toEqual([10, 20, 30, 40, 50, 60, 70]);
    expect(peak).toBeLessThanOrEqual(3);
    expect(peak).toBeGreaterThanOrEqual(2);
  });

  it('parses --merge and merges follow-up provider runs and single-model retries without overwriting existing results', () => {
    expect(resolveCliConfig(['--merge'], {}).merge).toBe(true);

    const tasks = [
      { id: 'slugify', tier: 'easy', category: 'parsing' },
      { id: 'evalExpr', tier: 'hard', category: 'parsing' },
    ];
    const magpieResults = [
      { model: 'claude/claude-sonnet-5-5', task: 'slugify', tier: 'easy', category: 'parsing', run: 1, pass: true, ms: 800, tokens: 90, promptTokens: 40, reasoningTokens: 0, cacheReadTokens: 0 },
      { model: 'claude/claude-sonnet-5-5', task: 'evalExpr', tier: 'hard', category: 'parsing', run: 1, pass: true, ms: 1200, tokens: 320, promptTokens: 60, reasoningTokens: 0, cacheReadTokens: 0 },
      { model: 'deepseek/deepseek-v4-pro', task: 'slugify', tier: 'easy', category: 'parsing', run: 1, pass: false, ms: 0, tokens: 0, error: 'HTTP 429' },
      { model: 'deepseek/deepseek-v4-pro', task: 'evalExpr', tier: 'hard', category: 'parsing', run: 1, pass: true, ms: 2100, tokens: 500, promptTokens: 60, reasoningTokens: 300, cacheReadTokens: 10 },
    ];
    const existing = {
      suiteVersion: 2,
      date: '2026-12-07',
      base: 'http://127.0.0.1:3425/v1',
      runs: 1,
      tasks,
      summary: computeSummary(['claude/claude-sonnet-5-5', 'deepseek/deepseek-v4-pro'], magpieResults),
      results: magpieResults,
    };

    // 1) Merge local Ollama run without losing Magpie results
    const ollamaResults = [
      { model: 'qwen2.5:7b', task: 'slugify', tier: 'easy', category: 'parsing', run: 1, pass: false, ms: 5000, tokens: 80, promptTokens: 50, reasoningTokens: 0, cacheReadTokens: 0 },
      { model: 'qwen2.5:7b', task: 'evalExpr', tier: 'hard', category: 'parsing', run: 1, pass: false, ms: 9000, tokens: 300, promptTokens: 70, reasoningTokens: 0, cacheReadTokens: 0 },
    ];
    const mergedOllama = mergeBenchmarkPayload(existing, {
      suiteVersion: 2,
      date: '2026-12-07',
      base: 'http://127.0.0.1:11434/v1',
      runs: 1,
      tasks,
      summary: computeSummary(['qwen2.5:7b'], ollamaResults),
      results: ollamaResults,
    });

    expect(mergedOllama.summary.map((s) => s.model)).toEqual([
      'claude/claude-sonnet-5-5',
      'deepseek/deepseek-v4-pro',
      'qwen2.5:7b',
    ]);
    expect(mergedOllama.results).toHaveLength(6);
    expect(mergedOllama.bases).toEqual(['http://127.0.0.1:3425/v1', 'http://127.0.0.1:11434/v1']);

    // 2) Retry a single errored model/task with --merge replaces only that slot
    const retryResults = [
      { model: 'deepseek/deepseek-v4-pro', task: 'slugify', tier: 'easy', category: 'parsing', run: 1, pass: true, ms: 950, tokens: 110, promptTokens: 40, reasoningTokens: 40, cacheReadTokens: 0 },
    ];
    const mergedRetry = mergeBenchmarkPayload(mergedOllama, {
      suiteVersion: 2,
      date: '2026-12-07',
      base: 'http://127.0.0.1:3425/v1',
      runs: 1,
      tasks: [tasks[0]],
      summary: computeSummary(['deepseek/deepseek-v4-pro'], retryResults),
      results: retryResults,
    });

    expect(mergedRetry.results).toHaveLength(6);
    const dsSummary = mergedRetry.summary.find((s) => s.model === 'deepseek/deepseek-v4-pro')!;
    expect(dsSummary.passed).toBe(2);
    expect(dsSummary.errors).toBe(0);
    expect(mergedRetry.summary.find((s) => s.model === 'qwen2.5:7b')!.attempts).toBe(2);
  });
});
