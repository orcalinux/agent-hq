# Benchmark

Agent HQ separates model-level coding smoke checks from deterministic engine benchmarks:

1. **Model Benchmark Suite v2 (`scripts/benchmark.mjs`)**: 25 tiered JavaScript coding tasks (`easy`, `medium`, `hard`, `adversarial`) across algorithms, parsing, security hardening, bug fixing, concurrency, and architecture, graded in a strict Node `vm` sandbox (2 second per-check timeout). Works against any OpenAI-compatible endpoint (`--provider deepseek|openrouter|openai|ollama|magpie`).
2. **Deterministic CI Orchestration Benchmark (`scripts/bench-orchestrator.ts`)**: Zero-network performance + correctness regression suite (`npm run bench:ci`) running on every push and PR to verify `modelRouting`, `officeBubbleLayout`, `graphLayout`, `scheduler`, `lineDiff`/`diffParser`, `memory.bm25`, and offline validation of all 25 Benchmark v2 tasks (`npm run bench:self-test`).

## Model Benchmark Suite v2

### Usage

```bash
# Offline validation of all 25 tasks and reference solutions
npm run bench:self-test

# Compare DeepSeek models directly (reads DEEPSEEK_API_KEY)
node scripts/benchmark.mjs --provider deepseek --models deepseek-chat,deepseek-reasoner --runs 2

# Filter by difficulty or write a Markdown table
node scripts/benchmark.mjs --provider openrouter --models deepseek/deepseek-r1,anthropic/claude-sonnet-4 --tier hard,adversarial --markdown bench-summary.md

# Local Ollama check
node scripts/benchmark.mjs --provider ollama --models qwen2.5:7b --runs 2
```

### Task tiers (`25` tasks)

- **Easy (`6`)**: `slugify`, `rangeMerge`, `romanToInt`, `groupAnagrams`, `parseDuration`, `formatBytesTable`
- **Medium (`8`)**: `wrapText`, `buildOrder`, `lru`, `semverSort`, `sanitizeCsvCell`, `sseParser`, `fixOffByOneBinarySearch`, `parseIniStrict`
- **Hard (`8`)**: `evalExpr`, `minWindow`, `cronNext`, `diffMyers`, `tokenBucket`, `dagParallelSchedule`, `mergeIntervalsWeighted`, `circuitBreaker`
- **Adversarial / Security (`3`)**: `safePathResolve`, `jsonPatchApply`, `globMatch` (ReDoS stress)

## Suite v2 Measured Results (`v0.30.0`, 25 tasks × 1 run, local Ollama)

Measured on `2026-12-06` local time (`2026-12-07` UTC in [`benchmark-results.json`](benchmark-results.json)) against a local Ollama daemon (`http://127.0.0.1:11434/v1`) running on `NVIDIA GeForce RTX 3050 6GB` (`0` transport/timeout errors across `50` total attempts):

| Model | Passed | Pass@1 | Median latency | P95 latency | Completion tok | Reasoning tok | Cache hit tok |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `qwen3:4b-instruct-2507-q4_K_M` | `10 / 25` | `40.0%` | `7,674 ms` | `37,556 ms` | `11,049` | `0` | `118` |
| `qwen2.5:7b` | `8 / 25` | `32.0%` | `6,917 ms` | `15,381 ms` | `4,994` | `0` | `622` |

Per-tier breakdown:

| Model | Easy (`/6`) | Medium (`/8`) | Hard (`/8`) | Adversarial (`/3`) |
| --- | --- | --- | --- | --- |
| `qwen3:4b-instruct-2507-q4_K_M` | `4 / 6` | `3 / 8` | `3 / 8` | `0 / 3` |
| `qwen2.5:7b` | `3 / 6` | `3 / 8` | `2 / 8` | `0 / 3` |

## Deterministic CI Engine Benchmark (`v0.30.0`, `npm run bench:ci`)

| Workload | Scale | Median | Max | Budget | Detail |
| --- | --- | --- | --- | --- | --- |
| `modelRouting.rankModels` | `500 models / 7 providers` | `17.72 ms` | `26.12 ms` | `500 ms` | `ranked=500` |
| `officeBubbleLayout` | `24 concurrent agents` | `4.57 ms` | `9.71 ms` | `500 ms` | `placed=24/24` |
| `graphLayout` | `36 agents x 4 viewports` | `0.65 ms` | `1.42 ms` | `1500 ms` | `nodes=36` |
| `scheduler.planNextWave` | `120-task DAG` | `1.21 ms` | `1.67 ms` | `250 ms` | `scheduled=120` |
| `lineDiff+diffParser` | `1,500-line LCS + diff` | `39.67 ms` | `45.88 ms` | `800 ms` | `+61/-60` |
| `memory.bm25` | `3,000 lessons query` | `10.45 ms` | `17.16 ms` | `500 ms` | `hits=1, top=lsn-2999` |
| `benchmarkV2.selfTest` | `25 sandboxed tasks` | `23.08 ms` | `23.08 ms` | `5000 ms` | `25/25 tasks` |

## Historical v1 Baseline (2026-11-22, 10-task smoke check, through a local Magpie gateway)

| Model | Passed | Median latency | Completion tokens |
| --- | --- | --- | --- |
| claude/claude-haiku-5-5 | 20 / 20 | 4.0 s | 15,721 |
| claude/claude-sonnet-5-5 | 20 / 20 | 3.2 s | 7,803 |
| codex/gpt-6-luna | 20 / 20 | 4.6 s | 4,129 |
| codex/gpt-6.1-terra | 20 / 20 | 4.5 s | 4,415 |

See [desktop-comparison-protocol.md](desktop-comparison-protocol.md) and [competitive-study.md](competitive-study.md) for full-project Tier 2/3 benchmarks (`tabsplit` 3.0 and `pulsequeue` 2.0).

## What `benchmark.mjs` does and does not show

- The v1 10-task set saturated at `20 / 20`; Suite v2 adds 15 harder parsing, concurrency, prototype-pollution, path-containment, and ReDoS checks plus p95 latency, Pass@1, reasoning-token, and cache-read reporting.
- Live latency includes provider network round-trips; use `npm run bench:ci` for hardware-local regression tracking of Agent HQ itself.
