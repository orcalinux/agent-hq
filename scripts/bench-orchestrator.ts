#!/usr/bin/env tsx
/**
 * Deterministic zero-network CI orchestration benchmark.
 * Validates correctness + generous performance regression budgets for core Agent HQ algorithms.
 *
 * Usage: npx tsx scripts/bench-orchestrator.ts [--json FILE] [--markdown FILE]
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { bm25, type Lesson } from '../server/memory';
import { layoutGraph, CLEARANCE, NODE_H } from '../src/components/agents/graphLayout';
import {
  buildAgentObstacles,
  computePillMaxWidths,
  estimateBubbleSize,
  layoutOfficeBubbles,
  type BubbleInput,
} from '../src/components/agents/office/bubbleLayout';
import { assignSeats, PLAN_H, PLAN_W } from '../src/components/agents/office/officePlan';
import { rankModels } from '../src/engine/modelRouting';
import { planNextWave } from '../src/engine/scheduler';
import type { AgentProfile } from '../src/types';
import { parseUnifiedDiff, toSplitRows } from '../src/utils/diffParser';
import { diffStats, lineDiff } from '../src/utils/lineDiff';
import { runSelfTest } from './benchmark.mjs';

interface BenchCase {
  name: string;
  scale: string;
  budgetMs: number;
  iterations: number;
  run: () => string;
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? 0;
}

const CASES: BenchCase[] = [
  {
    name: 'modelRouting.rankModels',
    scale: '500 models / 7 providers',
    budgetMs: 500,
    iterations: 5,
    run: () => {
      const providers = ['anthropic', 'openai', 'google', 'deepseek', 'openrouter', 'magpie', 'ollama'];
      const families = ['opus-5-5', 'sonnet-5-5', 'haiku-5-5', 'gpt-6-pro', 'gemini-3-flash', 'deepseek-reasoner', 'deepseek-chat', 'qwen2.5:32b'];
      const models = Array.from({ length: 500 }, (_, i) => {
        const prov = providers[i % providers.length];
        const fam = families[i % families.length];
        return {
          ref: `${prov}:${fam}-v${Math.floor(i / 20)}-${i}`,
          name: `${fam} #${i}`,
          price: prov === 'ollama' ? undefined : (i % 4) + 0.5,
        };
      });
      const ranked = rankModels(models);
      assert.equal(ranked.length, 500);
      assert.ok(ranked.some((m) => m.vendor === 'DeepSeek' && m.tier === 'complex'));
      assert.ok(ranked.some((m) => m.vendor === 'DeepSeek' && m.tier === 'standard'));
      assert.ok(ranked[0].score >= ranked[ranked.length - 1].score);
      return `ranked=${ranked.length}`;
    },
  },
  {
    name: 'officeBubbleLayout',
    scale: '24 concurrent agents',
    budgetMs: 500,
    iterations: 5,
    run: () => {
      const rooms: AgentProfile['roomLocation'][] = [
        'Executive Suite',
        'Architecture Lab',
        'Engineering Bay',
        'QA Lab',
        'Incubator Pod',
      ];
      const agents: AgentProfile[] = Array.from({ length: 24 }, (_, i) => ({
        id: `agent-${i}`,
        name: `Specialist Agent ${i}`,
        title: `Engineer ${i}`,
        role: i === 0 ? 'manager' : i < 4 ? 'architect' : i < 16 ? 'backend' : 'qa',
        department: 'Engineering',
        avatar: `A${i}`,
        accentColor: '#3b82f6',
        model: 'deepseek:deepseek-chat',
        autonomyLevel: 'Balanced',
        status: 'working',
        roomLocation: rooms[i % rooms.length],
        systemPrompt: '',
        description: '',
        capabilities: [],
        reviewResponsibilities: '',
        tools: [],
        usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0, estimatedCostUSD: 0, unpricedTokens: 0, calls: 0 },
        velocity: { tasksCompleted: 0, tasksFailed: 0, totalDurationMs: 0 },
        taskHistory: [],
      }));
      const seats = assignSeats(agents);
      const pillMaxWidths = computePillMaxWidths(seats);
      const obstacles = buildAgentObstacles(seats, pillMaxWidths);
      const inputs: BubbleInput[] = [];
      agents.forEach((a, idx) => {
        const seat = seats.get(a.id);
        if (!seat) return;
        const text = `Implementing parallel module #${idx} and verifying contracts across interfaces.`;
        const { w, h } = estimateBubbleSize(text, 1);
        inputs.push({
          id: a.id,
          x: seat.slot.x,
          y: seat.slot.y,
          facing: seat.slot.facing,
          w,
          h,
          roomRect: seat.room.rect,
          priority: idx < 4,
        });
      });
      const placed = layoutOfficeBubbles(inputs, { planW: PLAN_W, planH: PLAN_H, agentObstacles: obstacles });
      const list = [...placed.values()];
      assert.ok(list.length >= 10);
      for (let i = 0; i < list.length; i++) {
        const a = list[i];
        assert.ok(a.x >= 0 && a.y >= 0 && a.x + a.w <= PLAN_W && a.y + a.h <= PLAN_H);
        for (let j = i + 1; j < list.length; j++) {
          const b = list[j];
          const overlap = a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
          assert.equal(overlap, false);
        }
      }
      return `placed=${list.length}/${inputs.length}`;
    },
  },
  {
    name: 'graphLayout',
    scale: '36 agents x 4 viewports',
    budgetMs: 1500,
    iterations: 3,
    run: () => {
      const nodes = [
        { id: 'mgr', tier: 0 },
        { id: 'arch-1', tier: 1 },
        { id: 'arch-2', tier: 1 },
        ...Array.from({ length: 20 }, (_, i) => ({ id: `dev-${i}`, tier: 2 })),
        ...Array.from({ length: 13 }, (_, i) => ({ id: `qa-${i}`, tier: 3 })),
      ];
      for (const [w, h] of [[360, 560], [800, 600], [1280, 800], [1920, 1080]]) {
        const layout = layoutGraph(nodes, w, h, {});
        const pts = [...layout.positions.values()];
        assert.equal(pts.length, nodes.length);
        for (let i = 0; i < pts.length; i++) {
          for (let j = i + 1; j < pts.length; j++) {
            const apart = Math.abs(pts[i].x - pts[j].x) >= layout.nodeW + CLEARANCE - 1e-6
              || Math.abs(pts[i].y - pts[j].y) >= NODE_H + CLEARANCE - 1e-6;
            assert.ok(apart);
          }
        }
      }
      return `nodes=${nodes.length}`;
    },
  },
  {
    name: 'scheduler.planNextWave',
    scale: '120-task DAG',
    budgetMs: 250,
    iterations: 10,
    run: () => {
      const working = new Map(
        Array.from({ length: 120 }, (_, i) => [
          `t-${i}`,
          {
            id: `t-${i}`,
            title: `Task ${i}`,
            assignedAgentId: `agent-${i % 6}`,
            status: 'pending',
            dependsOn: i === 0 ? [] : [`t-${Math.floor((i - 1) / 3)}`],
          },
        ]),
      );
      let scheduled = 0;
      for (;;) {
        const remaining = [...working.values()];
        const wave = planNextWave(remaining, new Set<string>(), 6);
        assert.equal(wave.blocked.length, 0);
        if (!wave.start.length) break;
        scheduled += wave.start.length;
        for (const t of wave.start) t.status = 'completed';
      }
      assert.equal(scheduled, 120);
      return `scheduled=${scheduled}`;
    },
  },
  {
    name: 'lineDiff+diffParser',
    scale: '1,500-line LCS + diff',
    budgetMs: 800,
    iterations: 5,
    run: () => {
      const aLines = Array.from({ length: 1500 }, (_, i) => `export const line_${i} = ${i};`);
      const bLines = aLines.map((line, i) => (i % 25 === 0 ? `${line} // updated` : line));
      bLines.splice(750, 0, 'export const injected = true;');
      const ops = lineDiff(aLines.join('\n'), bLines.join('\n'));
      const stats = diffStats(ops);
      assert.equal(stats.added, 61);
      assert.equal(stats.removed, 60);
      const patch = [
        '@@ -1,4 +1,5 @@',
        ' context',
        '-removed',
        '+added1',
        '+added2',
        ' end',
      ].join('\n');
      const parsed = parseUnifiedDiff(patch);
      const split = toSplitRows(parsed);
      assert.ok(split.length >= 4);
      return `+${stats.added}/-${stats.removed}`;
    },
  },
  {
    name: 'memory.bm25',
    scale: '3,000 lessons query',
    budgetMs: 500,
    iterations: 5,
    run: () => {
      const docs: Lesson[] = Array.from({ length: 3000 }, (_, i) => ({
        id: `lsn-${i}`,
        agentId: 'team',
        kind: i % 2 === 0 ? 'convention' : 'pitfall',
        text: i === 2999
          ? 'Always normalize custom provider endpoints via checkedRequestUrl and block private metadata IPs'
          : `Standard module handler guideline number ${i} for queue worker synchronization`,
        source: 'qa',
        createdAt: 1700000000000 + i,
        updatedAt: 1700000000000 + i,
        reinforced: 0,
        uses: 0,
      }));
      const scores = bm25('checkedRequestUrl metadata provider endpoint', docs);
      const top = [...scores.entries()].sort((a, b) => b[1] - a[1])[0];
      assert.equal(top?.[0], 'lsn-2999');
      return `hits=${scores.size}, top=${top?.[0]}`;
    },
  },
  {
    name: 'benchmarkV2.selfTest',
    scale: '25 sandboxed tasks',
    budgetMs: 5000,
    iterations: 1,
    run: () => {
      const res = runSelfTest();
      assert.equal(res.passed, res.total);
      return `${res.passed}/${res.total} tasks`;
    },
  },
];

function parseArgs(argv: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith('--') && argv[i + 1] && !argv[i + 1].startsWith('--')) {
      out[argv[i].slice(2)] = argv[i + 1];
      i++;
    }
  }
  return out;
}

const args = parseArgs(process.argv.slice(2));
const rows: Array<{ name: string; scale: string; medianMs: number; maxMs: number; budgetMs: number; pass: boolean; detail: string }> = [];

for (const c of CASES) {
  const samples: number[] = [];
  let detail = '';
  let ok = true;
  try {
    for (let i = 0; i < c.iterations; i++) {
      const t0 = performance.now();
      detail = c.run();
      samples.push(Math.round((performance.now() - t0) * 100) / 100);
    }
  } catch (err) {
    ok = false;
    detail = (err as Error).message;
  }
  const med = median(samples);
  const max = samples.length ? Math.max(...samples) : 0;
  const pass = ok && med <= c.budgetMs;
  rows.push({ name: c.name, scale: c.scale, medianMs: med, maxMs: max, budgetMs: c.budgetMs, pass, detail });
}

console.table(rows);
const failed = rows.filter((r) => !r.pass);
const mdLines = [
  '## Deterministic Engine Benchmark',
  '',
  '| Benchmark | Scale | Median | Max | Budget | Result | Detail |',
  '| --- | --- | --- | --- | --- | --- | --- |',
  ...rows.map((r) => `| \`${r.name}\` | ${r.scale} | ${r.medianMs} ms | ${r.maxMs} ms | ${r.budgetMs} ms | ${r.pass ? 'PASS' : 'FAIL'} | ${r.detail} |`),
];

if (args.json) {
  fs.writeFileSync(path.resolve(args.json), `${JSON.stringify({ date: new Date().toISOString(), rows }, null, 2)}\n`);
}
if (args.markdown) {
  fs.writeFileSync(path.resolve(args.markdown), `${mdLines.join('\n')}\n`);
}
if (failed.length) {
  console.error(`Benchmark failed (${failed.map((f) => f.name).join(', ')})`);
  process.exit(1);
}
