# Benchmark

Agent HQ separates model-level coding smoke checks from deterministic engine benchmarks:

1. **Model Benchmark Suite v2 (`scripts/benchmark.mjs`)**: 25 tiered JavaScript coding tasks (`easy`, `medium`, `hard`, `adversarial`) across algorithms, parsing, security hardening, bug fixing, concurrency, and architecture, graded in a strict Node `vm` sandbox (2 second per-check timeout). Works against any OpenAI-compatible endpoint (`--provider deepseek|openrouter|openai|ollama|magpie`), strips `<think>...</think>` reasoning blocks, matches the JS/TS fence defining the target function, strips ESM `export` prefixes, and supports `--concurrency N` (`1..8`), `--max-tokens N`, and `--merge`.
2. **Deterministic CI Orchestration Benchmark (`scripts/bench-orchestrator.ts`)**: Zero-network performance + correctness regression suite (`npm run bench:ci`) running on every push and PR to verify `modelRouting`, `officeBubbleLayout`, `graphLayout`, `scheduler`, `lineDiff`/`diffParser`, `memory.bm25`, and offline validation of all 25 Benchmark v2 tasks (`npm run bench:self-test`).

## Model Benchmark Suite v2

### Usage

```bash
# Offline validation of all 25 tasks and reference solutions
npm run bench:self-test

# Run frontier models concurrently through a local Magpie gateway
node scripts/benchmark.mjs --provider magpie --models claude/claude-sonnet-5-5,claude/claude-haiku-5-5,deepseek/deepseek-v4-pro,deepseek/deepseek-flash,kimi-code/kimi-for-coding --runs 1 --concurrency 3 --out docs/benchmark-results.json

# Merge local Ollama models into the same JSON report without overwriting frontier results
node scripts/benchmark.mjs --provider ollama --models qwen3:4b-instruct-2507-q4_K_M,qwen2.5:7b --runs 1 --concurrency 1 --merge --out docs/benchmark-results.json

# Compare DeepSeek models directly (reads DEEPSEEK_API_KEY)
node scripts/benchmark.mjs --provider deepseek --models deepseek-chat,deepseek-reasoner --runs 2 --concurrency 3

# Filter by difficulty or write a Markdown table
node scripts/benchmark.mjs --provider openrouter --models deepseek/deepseek-r1,anthropic/claude-sonnet-4 --tier hard,adversarial --markdown bench-summary.md
```

### Task tiers (`25` tasks)

- **Easy (`6`)**: `slugify`, `rangeMerge`, `romanToInt`, `groupAnagrams`, `parseDuration`, `formatBytesTable`
- **Medium (`8`)**: `wrapText`, `buildOrder`, `lru`, `semverSort`, `sanitizeCsvCell`, `sseParser`, `fixOffByOneBinarySearch`, `parseIniStrict`
- **Hard (`8`)**: `evalExpr`, `minWindow`, `cronNext`, `diffMyers`, `tokenBucket`, `dagParallelSchedule`, `mergeIntervalsWeighted`, `circuitBreaker`
- **Adversarial / Security (`3`)**: `safePathResolve`, `jsonPatchApply`, `globMatch` (ReDoS stress)

## Suite v2 Measured Results (`2026-12-08`, 25 tasks × 1 run, Frontier Magpie + Local Ollama)

Measured live on `2026-12-07`–`2026-12-08` (`2026-12-08` UTC in [`benchmark-results.json`](benchmark-results.json)) across 7 models (`175` total live attempts) combining a local Magpie gateway (`http://127.0.0.1:3425/v1`) and local Ollama (`http://127.0.0.1:11434/v1` on `NVIDIA GeForce RTX 3050 6GB`) merged via `--merge`:

| Model | Endpoint | Passed | Pass@1 | Errors | Median latency | P95 latency | Completion tok | Reasoning tok | Cache hit tok |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `claude/claude-sonnet-5-5` | Magpie | `25 / 25` | `100.0%` | `0` | `4,120 ms` | `9,734 ms` | `11,587` | `1,934` | `46,175` |
| `kimi-code/kimi-for-coding` | Magpie | `25 / 25` | `100.0%` | `0` | `11,043 ms` | `74,172 ms` | `41,793` | `33,218` | `0` |
| `claude/claude-haiku-5-5` | Magpie | `24 / 25` | `96.0%` | `0` | `5,497 ms` | `17,626 ms` | `34,386` | `23,302` | `63,900` |
| `deepseek/deepseek-flash` | Magpie | `22 / 25` | `88.0%` | `2` | `9,519 ms` | `65,086 ms` | `85,033` | `78,957` | `0` |
| `deepseek/deepseek-v4-pro` | Magpie | `16 / 25` | `64.0%` | `8` | `20,754 ms` | `239,006 ms` | `71,365` | `67,273` | `896` |
| `qwen3:4b-instruct-2507-q4_K_M` | Ollama (local) | `8 / 25` | `32.0%` | `0` | `6,367 ms` | `31,787 ms` | `11,799` | `0` | `118` |
| `qwen2.5:7b` | Ollama (local) | `5 / 25` | `20.0%` | `0` | `7,691 ms` | `19,411 ms` | `5,950` | `0` | `622` |

Per-tier breakdown:

| Model | Easy (`/6`) | Medium (`/8`) | Hard (`/8`) | Adversarial (`/3`) |
| --- | --- | --- | --- | --- |
| `claude/claude-sonnet-5-5` | `6 / 6` | `8 / 8` | `8 / 8` | `3 / 3` |
| `kimi-code/kimi-for-coding` | `6 / 6` | `8 / 8` | `8 / 8` | `3 / 3` |
| `claude/claude-haiku-5-5` | `6 / 6` | `8 / 8` | `7 / 8` | `3 / 3` |
| `deepseek/deepseek-flash` | `6 / 6` | `8 / 8` | `7 / 8` | `1 / 3` |
| `deepseek/deepseek-v4-pro` | `5 / 6` | `6 / 8` | `5 / 8` | `0 / 3` |
| `qwen3:4b-instruct-2507-q4_K_M` | `3 / 6` | `3 / 8` | `2 / 8` | `0 / 3` |
| `qwen2.5:7b` | `4 / 6` | `0 / 8` | `1 / 8` | `0 / 3` |

Notes on this measured sweep:

- **ChatGPT/Codex (`codex/*`) quota exhaustion**: All `codex/*` models exposed by Magpie (`codex/gpt-6.2-sol`, `codex/gpt-6-luna`, `codex/gpt-6.1-terra`, `codex/gpt-5.6-luna`, etc.) returned HTTP `429 insufficient_quota` during the `2026-12-07`–`2026-12-08` sweep (ChatGPT Plus weekly allowance exhausted until `2026-12-10 02:45 UTC-5`). They were excluded rather than reporting 0% quota errors, and `deepseek/deepseek-flash` + `kimi-code/kimi-for-coding` were evaluated alongside Claude and DeepSeek V4 Pro.
- **Reasoning-budget & timeout errors**: Errors count as failed attempts in `Pass@1` (`passed / 25`). `deepseek/deepseek-flash` hit `2` HTTP `502` responses (`cronNext`, `jsonPatchApply`) where the full `16,384`-token output budget was spent on reasoning before emitting code (and `safePathResolve` truncated at `16,384` tokens). `deepseek/deepseek-v4-pro` completed `17 / 25` tasks (`16 / 17` passed) and hit the `240 s` per-request timeout on `8` hard/adversarial tasks due to extended reasoning traces.
- **Live-provider E2E smoke test** (`AGENT_HQ_E2E_LIVE_PROVIDER=magpie AGENT_HQ_E2E_LIVE_MODEL=claude/claude-haiku-5-5 npm run test:e2e -- live-provider`): the run-limit pause & resume check passed (`20.2 s`, `2` task calls, `0` page errors); the end-to-end plan+run check planned `2` independent tasks with `claude/claude-haiku-5-5` in `13.3 s`, then gracefully paused with preserved work when Auto complexity routing selected `codex/gpt-6-luna` and hit Magpie's ChatGPT Plus HTTP `429` allowance limit.

## Deterministic CI Engine Benchmark (`2026-12-08`, `npm run bench:ci`)

| Workload | Scale | Median | Max | Budget | Detail |
| --- | --- | --- | --- | --- | --- |
| `modelRouting.rankModels` | `500 models / 7 providers` | `17.50 ms` | `27.34 ms` | `500 ms` | `ranked=500` |
| `officeBubbleLayout` | `24 concurrent agents` | `4.57 ms` | `9.18 ms` | `500 ms` | `placed=24/24` |
| `graphLayout` | `36 agents x 4 viewports` | `0.75 ms` | `1.45 ms` | `1500 ms` | `nodes=36` |
| `scheduler.planNextWave` | `120-task DAG` | `1.15 ms` | `1.66 ms` | `250 ms` | `scheduled=120` |
| `lineDiff+diffParser` | `1,500-line LCS + diff` | `40.04 ms` | `48.46 ms` | `800 ms` | `+61/-60` |
| `memory.bm25` | `3,000 lessons query` | `10.21 ms` | `15.85 ms` | `500 ms` | `hits=1, top=lsn-2999` |
| `benchmarkV2.selfTest` | `25 sandboxed tasks` | `24.94 ms` | `24.94 ms` | `5000 ms` | `25/25 tasks` |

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
- Live latency includes provider network round-trips and reasoning-token generation; use `npm run bench:ci` for hardware-local regression tracking of Agent HQ itself.
