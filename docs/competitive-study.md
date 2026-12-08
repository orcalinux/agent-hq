# Competitive study

A study of seven open-source projects in the same space as Agent HQ, begun on 2026-11-22. The initial source inspection is followed below by real graded task runs. The goal is to learn what each does well and measure improvements to Agent HQ. Single runs cannot establish an overall product ranking.

## How strong the evidence is

Four kinds of evidence are used, and each finding says which one it rests on:

| Kind | Meaning |
| --- | --- |
| **Source** | Read in the repository at the pinned commit. Says what the code and docs describe, not that it works well. |
| **Startup** | The packaged Linux desktop app was launched on an isolated virtual display with an isolated profile. Only the first screens were observed. No model prompt was sent and no paid task was run. |
| **Static** | Selected files of the packaged app were analysed with REA (reverse-engineering tooling). Partial coverage; it shows what is shipped, not how it behaves. |
| **Measured run** | Controlled task execution against an isolated starter clone under the benchmark runner, graded afterward against held-out acceptance tests outside every workspace. |

Competitors' own comparison tables and self-reported scores were not used.

## Projects studied

Star counts are a 2026-11-22 snapshot from the GitHub API. Licenses were checked in each repository's `LICENSE` file, not only the API field.

| Project | Version / commit | License | Stars | Studied by |
| --- | --- | --- | --- | --- |
| Paperclip (`paperclipai/paperclip`) | `be08705` | MIT | ~116k | Source, measured Tier 3 run |
| OpenHands (`OpenHands/OpenHands`) | `3e9cf43` | MIT | ~94k | Source, measured Tier 3 run |
| MetaGPT (`FoundationAgents/MetaGPT`) | `11cdf46` | MIT | ~71k | Source, measured Tier 3 run |
| Paradev, formerly Superset (`ParadevAI/Paradev`) | 2.0.11 / `b79b4ba` | MIT | ~16k | Source, startup log |
| Agent Orchestrator (`OrchestratorInc/agent-orchestrator`) | 0.15.3 / `1f13629` | Apache-2.0 | ~15k | Source, startup, static, measured Tier 2 & 3 runs |
| Maestro (`RunMaestro/Maestro`) | 1.0.4 / `a386772` | **AGPL-3.0** | ~3.6k | Source, startup, static, measured Tier 2 & 3 runs |
| Agent Teams AI (`777genius/agent-teams-ai`) | 2.18.7 / `45315e8` | **AGPL-3.0** | ~2.5k | Source, startup, measured Tier 3 run |

Four desktop apps were installed (extracted from their `.deb` packages, no system install, SHA-256 checked against the release metadata). Paperclip, OpenHands and MetaGPT were initially source-only on Node `v22.20.0`, and were later executed and graded in the 2026-11-26 Tier 3 sweep below using isolated Node `v24.22.3` (`nvm`) and Python `uvx`/virtualenv environments while preserving the host's default Node `v22.20.0`.

**License rule.** No code from any of these projects is in Agent HQ. The two AGPL projects are design references only; their code must not be copied into an MIT codebase.

## What was observed at startup

- **Maestro** asks for a typography choice before the welcome screen. Observed in the packaged app.
- **Agent Orchestrator** shows Automations, Artifacts, Sessions and Projects, reports its daemon as ready, offers an optional sign-in and a "Get started" welcome.
- **Agent Teams AI** shows a provider list and a team and folder picker. It found pre-existing local CLI session history even with a redirected config directory; the correct override is `AGENT_TEAMS_ELECTRON_CLAUDE_ROOT`. Its captures are not published because they showed private project names.
- **Paradev** loaded its `#/sign-in` page according to its log. Remote debugging was refused, so its UI could not be inspected further. Nothing else is claimed.

These are first-screen observations. None of them says anything about reliability during real work.

## What each project does that Agent HQ could learn from

| Area | Reference (source) | Takeaway |
| --- | --- | --- |
| Governance and budgets | Paperclip: `docs/guides/board-operator/costs-and-budgets.md`, `approvals.md` | Per-agent monthly budgets with 80% alerts and a pause at 100%, plus approve / reject / request-revision flows for hires and strategy. The closest match to Agent HQ's "team of employees" idea. Org charts and reporting lines are **not** unique to Agent HQ. |
| Crash and quota resilience | Maestro: `docs/agent-resilience.md`, `src/main/agent-run/recover-runs.ts` | Retries with backoff, quota-reset handling, cancellation. On restart, runs with no live process are marked failed with an audit event; they are not silently resumed. |
| Terminal survives the UI | Paradev: `apps/desktop/src/main/lib/terminal-host/client.ts` | A separate terminal daemon with reconnect, request timeouts and queue limits, so closing the window does not kill sessions. |
| Isolated workspaces | Agent Orchestrator: `backend/internal/adapters/workspace/gitworktree/`; Maestro: `docs/git-worktrees.md` | One Git worktree per task or worker so parallel agents cannot overwrite each other's files. |
| Restart with pending approval | Agent Orchestrator: `backend/e2e/chat_approval_restart_stub_test.go` | An end-to-end test that an approval request survives a restart. |
| Retry policy | Agent Teams AI: `src/features/team-runtime-recovery/core/domain/RuntimeRecoveryPolicy.ts` | Bounded retries, opt-in defaults, jitter, user cancellation, scheduled retry after a rate-limit reset. |
| Tool approval UI | Agent Teams AI: `ToolApprovalSheet.tsx`, `ToolApprovalDiffPreview.tsx` | Per-action approval with a diff preview. |
| Server separation | OpenHands: `src/api/agent-server-adapter.ts` | An agent server separate from the UI, with an optional per-conversation Docker sandbox. Its default local path can run without a sandbox, so default isolation must not be assumed. |
| Team serialization and cost cap | MetaGPT: `metagpt/team.py` | Teams can be serialized and restored; `cost_manager.max_budget` caps spend. A framework, not a comparable desktop app. |

One naming trap: `backend/internal/ports/spawn_budget.go` in Agent Orchestrator is a request **timeout** budget, not a spending budget.

## Chat commands and mentions (added 2026-11-23)

Evidence kind for every row is **Source** (README or code in the research bundle). Maestro and Agent Teams AI are AGPL-3.0, so they are design references only; no code was copied.

| Project | What its chat offers | Evidence |
| --- | --- | --- |
| OpenHands | Built-in menu commands `/new`, `/btw` (side question), `/model` (list or switch model), `/goal`, `/plan` and `/code` (switch mode) | `src/utils/constants.ts` |
| Maestro | Slash commands with autocomplete and user-defined commands with template variables; `@agent` consults another agent inline as a single-turn background call; `@` for files | `README.md` |
| Agent Teams AI | Slash commands, `#task-id` mentions, `@team-name`, attached code context; a runnable-action command palette is still on its roadmap | `README.md` |
| Agent Orchestrator | Skills act as slash commands only at the start of a message; `@` can follow any whitespace; emails, URLs and paths stay plain text | `packages/mobile/lib/chat/composerSuggestions.ts` |
| Paradev | Slash-command discovery runs host-side and is exposed over RPC | `plans/chat-ui-greenfield-research.md` |
| MetaGPT | Framework without a chat composer; nothing to compare | repository search |
| Paperclip | Not in the local bundle; not re-checked | none |

What Agent HQ took: commands that run real actions (new conversation, mode switch with an optional prompt, run control, navigation, `/model`, `/btw` side questions, `/consult @Agent`), argument/model/task completion (`/` at start, `@` for agents, `#task` mentions with context expansion), user-defined custom slash commands in Settings (`{{input}}`, `$ARGUMENTS`, `$1`–`$9`, `{{file}}`, `{{project}}`, optional mode switch), and chat safety (chat cannot loosen approvals or override built-in commands; `/btw` stays out of Sovereign's main conversation history).

No core composer gap from peers remains in chat commands or mentions.

## What Agent HQ has taken so far (verified 2026-11-23)

Checked against this repository's code and tests, not only the changelog.

| Idea | From | Status | Evidence in this repo |
| --- | --- | --- | --- |
| Run limits with 80% warning and hard stop | Paperclip, MetaGPT | Built (0.15.0) | `src/engine/runLimits.ts`, called from `enforceLimits` in `liveOrchestrator.ts`; `tests/unit/runLimits.test.ts` runs a real run to the limit |
| Cost cap per agent | Paperclip | Built (0.19.0), per run, off by default | same files; a real-run test stops the run on one agent's spend |
| Monthly budgets that persist across runs | Paperclip | Built (0.25.0+, workspace/token & per-agent monthly caps + CSV/JSON export) | `src/engine/budgets.ts`, `src/engine/reportExport.ts`, `src/store/useAgentStore.ts`, `tests/unit/budgetsAndAutoResume.test.ts` |
| Retry with backoff for temporary errors | Maestro, Agent Teams AI | Built (0.19.0) | `src/engine/retry.ts`; `tests/e2e/retry.spec.ts` drives the real call path |
| Quota-reset scheduled retry | Agent Teams AI | Built (0.25.0, opt-in per-policy or per-run countdown auto-resume) | `scheduleQuotaAutoResume` in `liveOrchestrator.ts`, `tests/unit/budgetsAndAutoResume.test.ts` |
| Diff preview, 3-way merge & conflict flags | Agent Teams AI, Agent Orchestrator | Built (0.15.0 / 0.30.x, deterministic 3-way line merge across all modes + conflict flags on overlapping hunks) | `src/engine/threeWayMerge.ts`, `src/engine/approval.ts`, `BottomPanel.tsx`; `tests/unit/threeWayMerge.test.ts`, `tests/unit/conflicts.test.ts`, `tests/e2e/safety.spec.ts` |
| Server-owned background runs & crash recovery | OpenHands, Maestro, Agent Orchestrator | Built (0.15.0 crash journal; 0.30.x detached server-owned `/api/runs*` + SSE + restart reconciliation + MCP tools) | `server/runManager.ts`, `src/components/workspace/ServerRunsTab.tsx`, `tests/unit/runManager.test.ts`, `tests/e2e/server-runs.spec.ts` |
| Terminal that survives the UI | Paradev | Built for browser reloads & view switches (`server/pty.ts` + `sessionStorage` active tab reconnect); separate OS daemon across full server quit **not built** | `server/pty.ts`, `src/store/useTerminalStore.ts`, `tests/e2e/terminal.spec.ts` |
| One worktree per task + Ask-mode/worker verify + file-aware waves | Agent Orchestrator, Maestro | Built (0.23.0–0.30.x, `planNextWave` `filesOf`, detached Git worktree staging & `POST /api/workers/verify` in all modes incl. Ask) | `server/taskWorkspaces.ts`, `src/engine/liveOrchestrator.ts`, `tests/unit/workerVerify.test.ts`, `tests/unit/verificationGate.test.ts` |
| Chat commands, mentions, `/` at message start | OpenHands, Maestro, Agent Orchestrator | Built (0.17.0–0.25.0+, incl. `/model`, `/btw`, `/consult`, `#task`, and user-defined custom slash command templates) | `src/engine/chatCommands.ts`, `src/utils/chatCompletion.ts`, `src/components/settings/CustomCommandSettings.tsx` and tests |

No code from any studied project is in Agent HQ.

## Where Agent HQ stands today (own source)

Current architecture and remaining boundaries confirmed in this repository, listed so the roadmap stays honest:

- **Run ownership.** Detached missions started from the **Background runs** workbench tab, `POST /api/runs`, or MCP (`agent_hq_start_background_run` / `agent_hq_get_background_run`) run directly inside the Node server (`server/runManager.ts`), persist atomically under `<workspace>/.agent-hq/runs/<runId>.json`, stream buffered + live events over SSE (`GET /api/runs/stream` with `Last-Event-ID`), survive browser reloads or window closes, and reconcile orphaned active runs to `interrupted` across server restarts. Interactive visual multi-agent canvas missions (`src/engine/liveOrchestrator.ts`) remain renderer-hosted across the UI stores, backed by `.agent-hq/run-journal.json` and `.agent-hq/progress/` recovery.
- **Worktree isolation & 3-way merge boundary.** Wave scheduling (`planNextWave` `filesOf` + `extractMentionedFilePaths`) avoids concurrent edits to the same target file, candidate verification in every approval mode (including **Ask every time**) stages and verifies inside detached Git worktrees (`server/taskWorkspaces.ts`, `POST /api/workers/stage` + `POST /api/workers/verify`) without mutating the main workspace, and clashing parallel file proposals run through deterministic 3-way line merge (`src/engine/threeWayMerge.ts`) before flagging genuine overlapping line conflicts. CLI models still run in text/read-only mode without raw shell access, and Git worktrees are an isolation/verification boundary rather than a container sandbox.
- **Pricing, budgets & CLI adapters.** Live provider pricing (OpenRouter, Magpie `/v1/models` with `reasoning` detection, Claude Code rate cards) and published official API fallback rates (`server/modelPricingCatalog.ts` for Anthropic, OpenAI, Google Gemini, and DeepSeek) feed `src/engine/runLimits.ts` and `src/engine/budgets.ts` (80% warnings, 100% hard stops, Reports CSV/JSON exports), while unrecognised or custom models remain honestly unpriced (never `$0`) and count against token caps. Gemini CLI prompts pipe over `stdin` (`-p ''` + `-m <model>`, avoiding OS `argv` caps, though live external `gemini` CLI binary execution requires a local `gemini` install), and `server/codexEvents.ts` parses structured content blocks, streaming deltas, and `turn.completed` text fields.
- **Credentials at rest.** API keys are stored in a JSON file with mode 0600 in a 0700 directory, written atomically. Secrets are sealed with AES-256-GCM (`encryptSecret` in `server/config.ts`), with the key protected by the OS credential store through Electron safeStorage.
- **Unsigned installers.** Releases are built with signing discovery turned off; the README says so.

## Where Agent HQ is different

These are product choices, not proof of superiority: automatic role-to-model routing across several providers with a local gateway, mentor links for onboarding juniors, a project-scoped memory with retrieval, narrated tutorials built from real recordings, and a desktop app whose layout works down to 640 px wide so OS tiling works.

## Recommendation

Pick strengths by dimension instead of merging whole products: governance from Paperclip's model, resilience from Maestro's docs, isolation from worktree-per-task designs, a terminal host from Paradev's pattern. The ordered plan is in [ROADMAP.md](../ROADMAP.md).

## Reproducing the study

The installs, sources, release metadata and the 282 MB REA evidence bundle are kept **outside Git**, in `~/.local/share/agent-hq-research` on the machine that ran the study. The initial startup inspection used isolated profiles. The subsequent measured runs below use the user's existing subscription login; profiles and authentication data are not published. REA records:

- Agent Orchestrator `app.asar`, SHA-256 `2172ddf7…a3dc44`, evidence `ev_c60b2f3a0702938153a200974ee07a02cf74d65c95df846c5845f990d52c4e64`.
- Maestro `app.asar`, SHA-256 `7ee7f5cf…add35de4`, evidence `ev_ad0a710208ca3a032febcdc7aa1297d3635ed66cf37f5cfda8b5e7a3ac937f0e`.

Both analyses covered only selected files (`package.json`, main and preload bundles), so they are partial. The packaged `package.json` of Agent Orchestrator says MIT while the repository root is Apache-2.0; treat the license of that project as Apache-2.0 for the repo and verify per component before reuse.

## Limits of this study

- The original study ran no real tasks. Follow-ups added a Maestro smoke test, graded Tier 2 runs, and the 2026-11-26 Tier 3 sweep across six competitors (`Paperclip`, `OpenHands`, `Maestro`, `Agent Orchestrator`, `Agent Teams AI`, `MetaGPT`) plus bare CLI controls. These remain single-run samples per setup on one codebase, not a general product ranking.
- Only Paradev past `#/sign-in` remained unmeasured at runtime due to interactive OAuth gating.
- Stars measure attention, not fitness for your work.


## Measured results (retained installs)

Added 2026-11-23. Measurements below are observations from this machine, with accounting limitations stated explicitly.

**Setup.** The four desktop competitors stay installed under `~/.local/share/agent-hq-research` with their own profiles. Launch them from the application menu ("... (comparison)") or `launchers/<name>`. Remove them only on request. Paperclip, OpenHands and MetaGPT were initially source-only during the November 23 desktop pass; see the [Tier 3 sweep below](#tier-3-tabsplit-issues-21-to-26-across-local-competitors-on-gpt-6-luna) for their November 26 graded runs.

**Task.** `bench/task-template`: fix `slugify()` so five tests pass (punctuation, whitespace collapse, accents, empty result). Same starting commit, same prompt, standard library only.

| Tool | Engine / auth | Wall time | Tokens | Tests | Notes |
|---|---|---|---|---|---|
| Codex CLI 0.167 (preliminary baseline) | Provider/model not verified for that run | 37.2 s | 36,290 reported by CLI | 5/5 pass | Headless `codex exec --sandbox workspace-write`; not a controlled comparison |
| Maestro 1.0.4, build 508ef120 | Codex 0.171.0 → local Magpie → `group/daily-coding` | 40.238 s (Maestro event duration) | 322,920 final Codex session total | 5/5 pass | Dispatched through the running desktop app; tests independently checked with pytest |
| Agent HQ, Agent Orchestrator, Agent Teams AI, Paradev | not run | n/a | n/a | n/a | Pending setup/testing |

These two runs are smoke tests, not a controlled performance comparison: CLI versions, context, and underlying routed models were not matched. A routing-group identifier does not establish the actual upstream model or subscription used. Logged-in CLI status alone also does not establish that a run used subscription authentication.

**Maestro evidence.** Desktop agent `Maestro benchmark — Codex`, tab `ceb0f5f7-0fc8-4ffd-b865-e785ff45a690`, provider session `01a20979-3fb3-71e1-8893-1de132c0869d`. The user prompt was recorded at 17:34:30.307 UTC; the final assistant message at 17:35:08.278 UTC. The isolated task copy is `bench/maestro-codex-01`. Only `slugify.py` changed among the tracked task files; the test file stayed unchanged. Independent verification: `uv run --quiet --with pytest python -m pytest -q test_slugify.py` → 5 passed.

**Accounting limitations.** Maestro's event reports 275,299 input tokens, 683 output tokens, 232,064 cached input tokens, and `cost_usd: 0`. The final Codex session counters instead report 322,172 input tokens (236,032 cached) and 748 output tokens, including 59 reasoning tokens. Cached tokens are included in input, not added again. The discrepancy remains unresolved; zero reported cost does not prove free usage or a measured bill. Actual upstream model, billed cost and subscription quota consumed remain unverified.

**Not yet measured.** No multi-agent, recovery, larger-project or controlled cross-app comparison exists. Maestro's packaged CLI can dispatch to the open desktop app using `MAESTRO_USER_DATA` set to its isolated profile, so manual UI control is not required for each task. Other apps may also expose automation; manual sign-in requirements must be checked individually. Maestro detects Claude Code as available even though the earlier shell PATH check did not locate it.

## Benchmark v2: graded backlog tasks (2026-11-23)

The slugify smoke test above cannot separate anything. A second suite uses a small "tabsplit" expense-sharing codebase (money, splitting, balances, SQLite, HTTP API, CLI) with **hidden acceptance tests** that the agent never sees, and a grader that also checks that the existing tests were left untouched and that only the standard library was used. The suite is held out of this repository on purpose so that agents working in it cannot read the answers.

| Tier | Task | Hidden tests |
|---|---|---|
| 1 | Build the app from a spec | 87 |
| 2 | Six backlog issues on a 1.0 codebase: database migration (all-or-nothing, byte-for-byte rollback), CSV line numbers, performance limits, multi-currency, a negative-cents bug, a tie-break bug | 141 (54 new + 87 regression) |
| 3 | Six independent issues on a 2.0 codebase: exact percentage splits, minimum-payment settle-up (a subset problem where greedy is wrong), edit/delete with an audit log under a "do not change `user_version`, do not touch the file on open" constraint, date recurrence with month-end clamping, a ledger export, and one deliberately vague issue ("add a `settle` command") | 241 (100 new + 141 regression) |

Every tier has a reference solution that scores 100% and a starter that scores well below (16/87, 87/141, 143/241), so the tests are known to be passable and to test something.

### Results (Claude Code, headless, subscription, real runs)

| Model | Tier | Hidden tests | Provider duration | Runner wall time | Turns | API-rate cost |
|---|---|---|---|---|---|---|
| Sonnet 5.5 | 1 | 87/87 | 66.1 s | 68.9 s | 8 | $0.30 |
| Sonnet 5.5 | 2 | 141/141 | 152.0 s | 154.5 s | 14 | $0.56 |
| Haiku 5.5 | 2 | 141/141 | 263.7 s | 266.7 s | 20 | $0.12 |
| Haiku 5.5 | 3 | 240/241 | 176.3 s | not retained | 18 | $0.05 |

The only missed test is the vague issue's edge case: `settle` on an unknown group should exit with an error, and the run let the exception escape. Costs are API-rate valuations of subscription usage, not money billed. Earlier versions of this table labelled the provider durations as wall time; the retained runner metadata supplies the corrected wall times above.

### Apps on Tier 2, same task and model (Haiku 5.5, Claude Code engine, same subscription)

| Setup | Hidden tests | Wall time | API-rate cost | Cached input tokens | Output tokens |
|---|---|---|---|---|---|
| Claude Code CLI alone | 141/141 | 266.7 s runner wall | $0.124 | 1.53 M | 62.5 k |
| Agent Orchestrator 0.15.3, one worker session | 141/141 | 256.0 s recorded turn; 264 s polled wall | $0.169 | 2.42 M | 56.1 k |
| Maestro 1.0.4, one agent | 141/141 | 283 s | $0.222 (+79%) | 2.59 M | 61.7 k |
| Agent HQ 0.21.0, adaptive team, all roles pinned to Haiku 5.5 | **86/141 (no project file changed)** | 997.8 s, run marked failed | $0.282 across 22 calls | 1.25 M total tokens | n/a |
| Agent HQ 0.22.1, same setup plus `python -m pytest -q` as verification | **86/141 (no project file changed)** | 1103.9 s, run marked failed | $0.301 across 23 calls | 1.34 M total tokens | n/a |

**Agent HQ result, reported as measured.** The run produced 9 file proposals across 9 completed tasks, then Sentinel (QA) rejected the result twice and the run was marked failed. Every proposal stayed `pending`, so the project directory was unchanged. The 86/141 score is therefore the untouched starter's baseline (82/87 regression tests plus 4 existing), not evidence of Agent HQ's code. Existing tests were untouched. Three causes were observed in the retained call log and code, not guessed: (1) the optional verification command was off in this run, and when set it ran *before* proposals were written, so it could never test the team's work (fixed in 0.22.0); (2) QA is a model reading text and never runs the code, yet it rejected correctly: it found real gaps in the #14 work, including `Expense` missing the new fields; (3) task agents do receive files named in their task text and see upstream proposals, but a task that says "all `tabsplit/*.py`" names no path, so the architect saw only `storage.py`. Proposals were not discarded: they stayed pending in the Changes tab, but nothing reached disk, which is what the grader measures. This is a single sample on one task.

**Agent HQ with verification (0.22.1), reported as measured.** Verification ran on the team's real changes. The first attempt failed on real test errors, the output went back as rework, and the second attempt **passed (167 tests, the team's own)**. Sentinel (QA) then rejected anyway, because those tests do not show the hidden acceptance cases, and a third rework round introduced a collection error. After three rejections the run failed and the last candidate was withdrawn, so the disk was again the untouched starter and the grade is the baseline, not Agent HQ's code. Earlier attempts in the same session each exposed a separate defect that is now fixed (the terminal allowlist refused `python`; a missing `pytest` was reported as the agents' failure; tasks that edited the same file overwrote each other, which produced `cannot import name 'convert_cents'`). Evidence for each is kept. **Still open:** a state that passed real tests is thrown away when a text-only QA model disagrees, and QA cannot run anything itself. This is single samples on one task, so it is not a ranking.

Each run is a single sample, so the timing differences cannot establish a speed ranking. Orchestrator reported adding about 18 KB of system prompt for this session. That is one possible contributor to its usage, not proof of a causal cost difference. These task-level costs do not cover every auxiliary action; the audit below corrects the earlier description of Maestro's title call as small overhead.

**Auxiliary-call audit.** Retained native Claude session logs in the Maestro task directory contain two sessions started together: the Haiku task and a Sonnet prompt beginning “Generate a 2-4 word tab name”. The title session's final `cost-state` reports 467,070 cache-creation input tokens, 16 output tokens, and **$1.868444** at provider rates. The task event reports $0.222286; its final session cost is $0.236935 after additional session activity. The two observed native sessions therefore total **$2.105379**. This is a single measurement in this machine's CLI configuration, not a claim about all Maestro installations or an additional bill.

Orchestrator's conversation records report $0.168508 for the task, and its separate usage event reports $0.000637 for an auxiliary Haiku call: **$0.169145** in these observed records. The bare CLI's final native cost is **$0.123648**. Workflow-level accounting must include auxiliary calls and distinguish final native totals from an app's earlier task event. `scripts/claude-session-costs.mjs` extracts native final cost records without publishing prompts.

**Memory.** Measured as proportional set size (PSS, which does not double-count pages shared between Electron processes) with `smaps_rollup`:

| App | Idle, nothing open | During the Tier 2 run (app plus its agent processes) |
|---|---|---|
| Agent HQ 0.17 (installed) | 124 MB | not measured |
| Maestro 1.0.4 | 195 MB | about 416-452 MB |
| Agent Orchestrator | 199 MB | about 600-630 MB (its own `session top` reports 864 MB RSS for the one session) |

These are historical approximate samples, **not equivalent process-tree measurements**: processes were matched by install path, which can miss CLI descendants. They must not be used to rank memory efficiency. A later complete-tree audit with completed sessions retained measured about 206 MiB PSS for Maestro, 805 MiB for Orchestrator and 188 MiB for the older installed Agent HQ. Orchestrator still held a Claude session process; that is not comparable to a fresh empty app. The new Agent HQ comparison uses the Linux process-tree sampler in `scripts/process-memory.mjs`, including children started by non-main threads. The bare CLI's memory during its earlier run was not measured.

### What this shows, and what it does not

- **The recorded CLI, Maestro and Orchestrator runs saturate Tier 2.** This leaves no room to demonstrate a quality improvement in those samples. It does not prove that every app will pass, that orchestration is useless, or that larger tasks behave the same way.
- The differences still worth measuring include **workflow overhead**, **parallel speed**, **recovery** when a provider runs out of quota mid-run, **isolation** of parallel edits, and **human steps** needed. Independent grading of Agent HQ is essential before claiming parity.
- Maestro and Orchestrator were run through their real CLIs; sign-in was not needed for each task. During the November 23 Tier 2 pass, Agent Teams AI, Paradev and the server-oriented competitors had no graded result here; Agent Teams AI, Paperclip, OpenHands and MetaGPT were later graded in the [November 26 Tier 3 sweep](#tier-3-tabsplit-issues-21-to-26-across-local-competitors-on-gpt-6-luna). Subscription quota exhaustion is recorded rather than silently changing providers.
- A grader bug was found and fixed during this work: it dropped the `*.db` migration fixtures from its scratch copy, which made one run look like it failed 2 of its own tests. Earlier "existing tests" counts for Tier 2 should be disregarded; the hidden-test scores were not affected.

The current method, including the actual Electron/UI driver and safeguards against treating model QA as test execution, is documented in [the desktop comparison protocol](desktop-comparison-protocol.md).

### Reliability follow-up, November 23

Re-read Maestro's `src/main/agent-run/recover-runs.ts` and Orchestrator's `backend/internal/adapters/workspace/gitworktree/workspace_preserve_test.go`. The useful design lessons are explicit recovery state and independently recoverable written work. No source was copied.

Agent HQ 0.22.2 adds a persisted passing-candidate checkpoint, evidence requirements for QA rejection after passing verification, reverse-order rollback and unique proposal revision IDs. Unique IDs matter because rework previously reused an applied proposal's ID, so a revised write could be skipped. A retained candidate is reverified, carries unresolved QA concerns and does not receive an approval certificate.

The first real 0.22.2 rerun reached verification with files written. Its verification command exceeded five minutes and was terminated, which triggered rework. The shell hosting the benchmark runner was then terminated before the run completed. This is an **interrupted observation with no final grade**, not a passing or failing benchmark result. The partial call logs, memory samples and run state are retained outside Git. Subsequent long runs must use a detached process.

Agent HQ 0.23.0 also adds local project onboarding, CLI version checks and a detached worktree recovery snapshot for each coding task attempt. Worktree tests use real temporary Git repositories and confirm that parallel same-file edits produce separate recoverable copies while leaving the original alone. These snapshots preserve proposed files; agents still use the text proposal protocol, and collective verification still runs through the existing apply/undo flow. Git-ignored dependencies and submodule contents are not copied. Worktrees are not a security sandbox.

Local onboarding verification opens the real built application, clones a public repository through its dialog, stages a real detached worktree, reopens a recent project and checks the layouts at 768, 1000 and 1440 pixels in both themes. It does not submit model calls. This validates those UI flows, not coding quality.

### Context and false-completion follow-up

Two further real runs exposed additional failures. The 0.23.0 Claude attempt
finished failed after 825.0 seconds and 17 calls including learning. It graded
86/141, with no project change retained and the four original tests untouched.
The combined files initially disagreed about storage interfaces; task rework
did not reliably preserve the complete downstream changes.

An initial 0.24.0 Codex attempt, pinned to `gpt-6-sol`, reported completed after
242.9 seconds and made 12 calls including learning. Independent grading was
again **86/141 with no implementation on disk**. This was a false completion:
workers requested source files instead of delivering changes, those answers
were marked completed, and QA accepted the four passing starter tests.
The worker context selector matched paths named in task descriptions, but did
not follow source references inside attached specifications or requests in
dependency output. It could therefore provide the requirements without the
source needed to implement them.

Source inspection of Maestro's
`src/main/process-manager/spawners/ChildProcessSpawner.ts` and Orchestrator's
`backend/internal/adapters/agent/codex/codex.go` confirms that their native
engines launch in the actual task workspace. Their agents can discover files
and run an edit/test loop, rather than depending on a single initial context
selection. Agent HQ keeps its proposal approval boundary, but now exposes
bounded project reads to workers and integration repair, follows specification
and dependency file references, and fails empty implementation answers.
Dependency invalidation, descendant proposal ownership and combined-file
verification repair address the separate integration failure. These are
independent implementations of observed design lessons; no competitor source
was copied.

The Codex group uses fresh clones, the unchanged 141-check hidden suite, pinned
`gpt-6-sol`, medium effort, sequential runs and process-tree memory samples.
Claude and Codex outcomes belong to separate groups; changing engines cannot
establish that an app became better.

### Mentor-revision fix and Agent HQ result (Haiku 5.5)

A fresh 0.24.0 run on `anthropic:cli:claude-haiku-5-5` first ended **failed**
after 232 seconds, not falsely completed. The call log showed the cause: a
junior's correct `format_cents` change and tests were reviewed by a mentor that
cannot run commands or read files. The mentor answered REVISE because the work
was "unverified", and its prose reply replaced the junior's output. That left no
file deliverable, and five dependent tasks were blocked. The fix keeps the
junior's files unless the revision supplies replacement files, and tells the
reviewer what it cannot do.

On a fresh clone of the same starter, the rebuilt app completed in **586 s**
and graded **141/141** on the unchanged hidden suite, with the original tests
untouched. This joins the Haiku group (Claude alone, Orchestrator and Maestro,
all 141/141). Summing the native Claude session's final cost-state once per call
gives $0.1213 across 15 calls, including planning, review and post-run learning.
The sampled process-tree peak was 742 MiB PSS. A repeat on another fresh clone
also completed (617 s) and graded 141/141 with
the original tests untouched, so the result held across two runs. It is still
one task and one model, so it shows that the failure is fixed, not that Agent HQ
is faster or cheaper. The repeat used 17 calls, valued at $0.1353, and peaked at
654 MiB PSS. Native assistant messages in all 32 sessions report
`claude-haiku-5-5`; these calls went directly through Claude Code rather than
Magpie, so their cost source is the native session record, not a gateway
estimate. These figures are API-rate valuations, not additional subscription
charges. Comparable live memory was not captured for the earlier Haiku controls.

The first Orchestrator Codex run was interrupted when the account hit its usage
limit at 22:38 UTC. Its transcript also records three failed edit commands
before that error: `apply_patch` was absent, and two subsequent `git apply`
attempts used invalid patches. Its worktree was unchanged. This is an
interrupted attempt with tool failures, not a completed quality comparison;
quota exhaustion alone does not explain why no files had been written.

### Completed Codex comparison, November 24

The open runs were completed after quota returned. All four setups used
Codex CLI 0.171.0 and `gpt-6-sol` at medium effort for the coding task, with
fresh clones of starter `57f7898aa5a317312f1494be2833c9a0f44c88aa`.
The unchanged task's SHA-256 is
`9659c6388a250083f99c560913ad1c4e1a1940c0dd3dab070db2d05900cb54c0`.
Native session settings and gateway records were audited separately. Model
runs were sequential; the CLI and Maestro runs are from November 23, and the
two new runs are from November 24.

| Setup | New cases | Regression | Wall time | Workflow API-rate value | Sampled peak PSS |
| --- | --- | --- | --- | --- | --- |
| Codex CLI alone | 54/54 | 87/87 | 636.0 s | $1.733 | 720 MiB |
| Maestro, one Codex agent | 54/54 | 87/87 | 497.6 s | $1.633 | 882 MiB |
| Agent Orchestrator, one Codex worker | 54/54 | 87/87 | 777.2 s | $2.477 | 1,526 MiB |
| Agent HQ 0.24.2, adaptive team | 54/54 | 87/87 | 740.2 s | $3.541 | 1,580 MiB |

Every result is **141/141**, preserves the original tests, and introduces no
third-party runtime imports. The archived CLI and Maestro outputs were also
graded again with the same unchanged suite. Agent HQ's two Haiku outputs were
regraded too and both remain 141/141. Machine-readable measurements and
qualifications are in [desktop-tier2-results.json](desktop-tier2-results.json).

**Workflow differences and cost scope.** Agent HQ uses three task slots,
planning, mentor reviews, combined-file verification, QA and learning. Its
operator attaches `SPEC.md` and `ISSUES.md`; native controls discover files
using their own tools. These are different workflows, not identical tool
environments. Agent HQ made 19 host calls that produced 24 gateway requests;
all 24 were served by `gpt-6-sol` at medium effort. Orchestrator's 42 gateway
requests were also served by that model at medium effort. The successful
Orchestrator run still encountered missing `apply_patch`, malformed patches and
a failed completion-report command, then recovered without operator edits.

The Maestro total includes its task, an automatic title call valued at
$0.068423 that was served by `gpt-6.1-sol` at low effort, and a low-effort
`gpt-6-sol` synopsis requested after the coding task completed. Its coding
requests used `gpt-6-sol` at medium effort. Thus its primary model is controlled,
but its auxiliary workflow is not entirely the same model and effort.
Agent HQ's total includes planning, reviews and post-run learning. Completion
times exclude post-run learning and synopsis generation. These are the
gateway's API-rate valuations, not additional subscription charges.

**Memory and timing limits.** Memory is the Linux process-tree PSS sum, sampled
about every two seconds, including model and tool children. It is neither GPU
memory nor a continuous maximum. Maestro and Orchestrator retain previous
sessions; Agent HQ uses a fresh profile. Their initial sampled PSS values were
156, 198 and 366 MiB respectively. The new Orchestrator observer captured its
root throughout; two samples missed short-lived children. Brief update-feed
probes on the same host overlapped the Agent HQ run, but no other benchmark
model run overlapped it. The desktop remained in use: the installed Agent HQ
package was upgraded from 0.19.0 to 0.24.2 at 07:39:29–07:39:36 UTC, during the
Orchestrator run. These differences and the lack of repeated Codex runs prevent
a reliable speed or memory ranking.

The fixes now establish quality parity on this task with both tested engines.
They do not establish that Agent HQ is better than the competitors: on this
Codex sample it took longer and used more API-rate value and sampled memory
than bare Codex and Maestro. Repeated context and engine startup, review cost,
recovery and harder independent tasks remain areas to measure and improve.

### Reliability follow-up: November 24

The successful samples above are measurements of those runs, not a guarantee
that every run succeeds. Three subsequent Haiku 5.5 samples exposed additional
failures, with the same starter and unchanged hidden suite:

| Run | Hidden checks | Desktop outcome | Diagnosis |
| --- | --- | --- | --- |
| `agent-hq-0243-haiku-1124-055714` | 138/141 | Failed, 695 s | Independent edits to `tabsplit/cli.py` remained unresolved. The three missing checks covered CSV physical line reporting and a CLI currency field. |
| `agent-hq-0243c-haiku-1124-064323` | 103/141 | Completed, 810 s | The configured Python interpreter had no pytest. QA approved the code despite no executable verification; 52 of 59 visible tests passed under the independent grader. |
| `agent-hq-feedback-haiku-1124-070354` | 137/141 | Completed, 1,158 s | The integrator combined competing money proposals and local verification passed. QA identified incomplete CLI/API and CSV behavior, but a repair timed out. The old completion path restored the last locally passing files and incorrectly completed despite unresolved QA defects. |

These were development builds carrying version 0.24.2, not published 0.24.3
installers. Their names are evidence labels. Original tests were untouched;
the graders ran in separate scratch copies. Neither result is excluded from
the study because it performed poorly.

The 0.24.3 changes address orchestration failures rather than patching the
benchmark solution: verifier preflight and a completion gate, automatic
integration of conflicting file proposals, access to attached requirements
and current project files during QA, exact citations in rework feedback,
and preservation of the last passing files without certifying known defects.
Python verification can use a project's local virtual environment. Failed
verification already feeds into three integration attempts per QA cycle;
concrete QA defects can trigger two task-rework cycles. These loops remain
bounded by the run's time, token, call and cost settings.

Hidden acceptance tests stay outside the agent workspaces. They assess the
finished output and are never supplied as model feedback. A passing local
suite alone is insufficient evidence of complete requirement coverage, and
an unresolved run must remain visibly failed.

The final 0.24.3 Sonnet 5.5 validation
(`agent-hq-0243-final-sonnet-1124-072434`) completed in 615.907 s and scored
**141/141 hidden checks and 222/222 visible checks**, with the original
tests untouched. The full loop was exercised: combined-file verification
failed, the integrator fixed one file and reran it successfully, then QA
cited an actual API contract defect and triggered task rework with a
regression test. Verification and QA passed on the resulting files.
The agents received only the user request, attached project requirements,
project files and locally executed test output; the independent grader ran
after the desktop finished.

This is a quality validation sample using Sonnet, not a speed or cost
comparison against the earlier Haiku or Codex controls. Browser and desktop
regression tests overlapped parts of this validation. Their resource use
prevents treating these timings or memory samples as a performance ranking.

### Feedback-loop follow-up: November 24

Independent grading of three further completed attempts found **141/141**
hidden checks passing in every retained candidate. However, all three
desktop runs ended **failed**. Passing code and a reliable workflow are
separate requirements; these runs count as workflow failures.

| Run | Build | Hidden checks | Visible checks | Desktop outcome |
| --- | --- | --- | --- | --- |
| `agent-hq-0243-final-haiku-1124-073540` | 0.24.3 | 141/141 | 145/145 | Failed, 1,339.8 s |
| `agent-hq-0245-haiku-1124-080556` | 0.24.4 plus first QA digest changes | 141/141 | 293/293 | Failed, 1,438.8 s |
| `agent-hq-0245b-haiku-1124-083345` | 0.24.4 plus further loop changes | 141/141 | 92/93, one expected failure | Failed, 1,318.7 s |

The first run was **not an all-Haiku comparison**: the planner hired a
specialist on Opus, and seven calls used Opus despite the existing roster
and levels being pinned to Haiku. Its API-rate valuation cannot be compared
with the all-Haiku controls. The served-model audit exposed a forced-setup
bypass for new specialists when complexity routing was off. Version 0.24.6
applies the model policy to hires too, and the benchmark runner checks both
requested and reported models before accepting a pinned comparison.

The failures exposed two other workflow defects. QA received superseded
versions of files in task reports and a digest that could truncate the
latest repairs. It also treated tests written during the run as protected
original tests, preventing correction of a newly written test whose
expectation contradicted the requirements. Verification failures and QA
rejections shared a retry counter, so a new defect could exhaust the
budget before the team had an opportunity to repair it.

Version 0.24.5 sends QA one final version per path, prioritizes recent
changes, names omitted files for project reads, and distinguishes tests
created during the run from original project tests. Verification rework
and QA rework have separate bounded budgets. New evidenced defects can
receive additional rework; repeated findings are identified in feedback.
An integration answer with no file changes receives another repair
attempt rather than silently ending repair.

The next Haiku attempt, `agent-hq-0245c-haiku-1124-085748`, stopped after
117 seconds because the subscription reached its five-hour limit before
implementation. It is a provider-blocked attempt, not evidence about
implementation quality. Follow-up validation uses Codex while Claude is
unavailable. Original tests remain untouched and hidden graders remain
outside the agents' workspaces.

### Provider limits during the Codex follow-up

Both 0.24.6 Codex attempts stopped on a subscription limit:
`agent-hq-0246-codex-1124-090216` after 922.078 seconds and
`agent-hq-0246-repeat-codex-1124-091522` after 146.863 seconds.
Independent Tier 2 grading scored **86/141** for each workspace, with
original tests unchanged and no implementation files on disk. These are
incomplete, provider-blocked attempts, not successful quality comparisons.
Codex reported “You've hit your usage limit” and a retry clock time;
the first attempt had completed task proposals before that response.

Version 0.24.7 handles exhausted providers as a resumable pause, with
completed work retained and dependent tasks pending. Known cooldowns
survive restarting the app; an early Resume does not call the blocked
provider. Parallel in-flight calls are aborted and QA remains pending if
its review was interrupted. The app does not ask the exhausted model to
reflect on the paused run. Regression tests cover these control paths;
they do not establish end-to-end benchmark success after the reset.

### Completed Haiku validation after the reset

The fresh real desktop run `agent-hq-0247-haiku-1124-153652` completed
successfully in **900.485 seconds**. All 15 tasks, including QA, finished;
the independent grader passed **141/141 hidden checks** and **228/228
visible project checks**, with the original tests untouched and no
third-party implementation dependencies. The served-model audit confirmed
that every reported model remained the pinned Claude Haiku 5.5.

This run used the clean 0.24.7 build from `dde56fe`, before the small
follow-up that makes an explicit provider **Retry now** override the pause.
The integration loop combined proposals, encountered a failing project
verification, repaired one file and reran verification successfully.
QA then approved the files on disk. Hidden tests were run only after
completion and were never supplied to the agents.

This is one successful full workflow after the fixes, not evidence of
production reliability across projects or a new speed/cost ranking.
The two earlier provider-blocked Codex attempts remain unsuccessful
attempts and are not replaced by this result.

### Tier 3 (tabsplit issues #21 to #26) on real Haiku 5.5

Both runs used the same starter, the same issue text, the pinned model
`claude-haiku-5-5`, and the same independent hidden suite (241 checks,
kept outside every workspace and never given to the agents).

| Setup | Hidden checks | Time | Notes |
|---|---|---|---|
| Agent HQ 0.24.7 (desktop) | 241/241 | 456 s | 121/121 visible checks, original tests untouched |
| Claude Code alone | 224/241 | 191 s | $0.055; failed 16 of 23 `settle` checks and 1 of 5 `vague` checks |

The bare control wrote `settle_min` so that it reached the minimum
payment count but routed money through a third member, and it said so
in its own summary. Agent HQ's review loop caught that case.

Limits: one sample per setup, one project, one model. This shows the
workflow can pass where a single bare call did not; it does not show
Agent HQ is faster or cheaper (it was slower here), and it is not a
ranking.

### Tier 3 (`tabsplit` issues #21 to #26) across local competitors on `gpt-6-luna`

Because the Claude Pro 5-hour quota window hit `90%`–`100%` used during earlier setup checks, the expanded multi-competitor Tier 3 comparison was run sequentially on Codex Plus pinned to `gpt-6-luna` at `medium` effort (`codex-cli 0.172.0` natively on the desktop/CLI tools, and `codex/gpt-6-luna` via Magpie's local `/v1` OpenAI-compatible proxy on MetaGPT). All runs started from the same clean `tabsplit` 3.0 starter commit (`96d0764`), with `241` hidden checks (`100` across `#21`–`#26` plus `141` 1.0/2.0 regression checks) kept outside every workspace and run only after completion.

#### Runtime and auth prerequisites on the remaining local repos/installs

- **Paperclip** (`engines.node >= 24.11.0`) & **OpenHands** (`@openhands/agent-canvas`, `engines.node >= 24`): unblocked by installing Node `v24.22.3` via `nvm` (while preserving `v22.20.0` as `default`). Paperclip ran via its local Node 24 server + embedded Postgres (`codex_local` adapter with `runner: "legacy"`); OpenHands ran via `scripts/dev-safe.mjs` + `uvx` `openhands-agent-server==1.63.1` routed to `openai/codex/gpt-6-luna` on Magpie `/v1`.
- **Paradev / Superset `2.0.11`**: launches Electron to `#/sign-in`, gated behind interactive OAuth login (no unauthenticated/pre-authenticated local workspace control).

#### Graded Tier 3 results (`gpt-6-luna`, `medium` effort)

| Setup & Run ID | Hidden total | New (`/100`) | Regr. (`/141`) | Time | Peak PSS | Notes |
|---|---|---|---|---|---|---|
| Agent HQ `0.24.8` post-fix (`agent-hq-0248-v2-tier3-luna-1126-174224`) | **241/241 (100.0%)** | 100/100 | 141/141 | 882.6 s | 1815.4 MiB | `26/26` `percent`, `23/23` `settle`, `14/14` `audit`, `24/24` `schedule`, `8/8` `ledger`, `5/5` `vague`; 36 calls (`3,637,074` prompt / `40,429` completion tokens); 1 rework task failed after QA rejected 5 tasks, so Agent HQ restored & verified its passing `55/55` candidate (`runHistory.status: "failed"`); existing tests untouched |
| Agent HQ `0.24.8` baseline (`agent-hq-0248-tier3-luna-1126-093649`) | **239/241 (99.2%)** | 98/100 | 141/141 | 707.4 s | 1699.3 MiB | Missed 1 `ledger`, 1 `vague`; 26 calls (`2,072,398` prompt / `28,080` completion tokens in `runHistory`); repaired failing round-2 verification in round 3 (`tabsplit/storage.py`); `37/37` visible tests untouched |
| Codex CLI alone (`codex-cli-tier3-luna-1126-093233`) | **239/241 (99.2%)** | 98/100 | 141/141 | 218.8 s | 772.5 MiB | Missed 2 `vague`; `837,583` input (`779,392` cached) / `9,941` output (`1,756` reasoning) tokens; `4/4` existing tests untouched |
| Agent HQ `0.24.8` full-rework + worktree-verify (`agent-hq-0248-v4-tier3-luna-1126-194255`) | **238/241 (98.8%)** | 97/100 | 140/141 | 1215.9 s | 2503.3 MiB | **`completed`** (`8/8` tasks, `0` failed, `qaVerdict: "approve"`, `qaRejectCount: 2`); 49 calls (`2,605,312` prompt / `46,258` completion tokens); isolated worktree verification caught & auto-repaired `t4` & `t6`; targeted rework touched only `t4`; `77/77` visible tests untouched; missed `2 vague` + `1 regression` after QA asked `t4` to alter a baseline `tabsplit/api.py` group route |
| Paperclip (`paperclip-t3-luna-1126-153539-r2`) | **238/241 (98.8%)** | 97/100 | 141/141 | 299.9 s | 2415.3 MiB | Node `v24.22.3` server + embedded Postgres; `codex_local` CEO agent (`runner: "legacy"`, 3 runs, `200,140` input incl. `196,096` cached / `315` output tokens); missed 1 `ledger`, 2 `vague`; `4/4` existing tests untouched |
| OpenHands `agent-server 1.63.1` (`openhands-t3-luna-1126-172430`) | **238/241 (98.8%)** | 97/100 | 141/141 | 161.0 s | 479.4 MiB | Magpie `/v1` (`openai/codex/gpt-6-luna`, `worktree=false`); 59 events (`453,704` prompt incl. `416,000` cached / `6,267` completion incl. `809` reasoning tokens); missed 1 `ledger`, 2 `vague`; `4/4` existing tests untouched |
| Maestro `1.0.4` (`maestro-t3-luna-1126-095300`) | **237/241 (98.3%)** | 96/100 | 141/141 | 165.2 s | 2020.1 MiB | Missed 1 `percent`, 1 `ledger`, 2 `vague`; `738,180` input (`688,768` cached) / `8,387` output (`1,542` reasoning) tokens; `4/4` existing tests untouched |
| Agent Orchestrator `0.15.3` (`orchestrator-t3-luna-1126-095757`) | **237/241 (98.3%)** | 96/100 | 141/141 | 209.8 s | 2148.3 MiB | Missed 1 `percent`, 1 `ledger`, 2 `vague`; required an `origin` remote + `remote set-head` before spawn; executed in an isolated Git worktree; `4/4` existing tests untouched |
| Agent Teams AI `2.18.7` (`agent-teams-t3-luna-1126-135947`) | **235/241 (97.5%)** | 94/100 | 141/141 | 361.1 s | 1673.2 MiB | `codex-native` team (`team-lead` + `builder`); missed 3 `settle`, 1 `ledger`, 2 `vague`; `4/4` existing tests untouched |
| MetaGPT `11cdf46` (`metagpt-t3-luna-1126-143537`) | **143/241 (59.3%)** | 2/100 | 141/141 | 1200.0 s (timeout) | 410.6 MiB | `software_company --inc` via Magpie `/v1`; 0 repo edits before 20 min timeout; blocked by an upstream Linux pipe deadlock in `metagpt/tools/libs/terminal.py:157-160` |

#### Observations and limits

- **General-purpose Agent HQ fixes (`239/241` → `241/241`, plus `v4` `completed`)**: Inspecting the `239/241` baseline (`state.json`/`calls.json` and public `SPEC.md`/`ISSUES.md` only) showed Sovereign had no `project-call` loop before planning and `evidencedQaIssues` dropped valid code-evidenced Sentinel rejections when Sentinel put issue tags like `"#22"` in `taskId`. Adding a bounded `project-call` pre-planning loop in `sendToOrchestrator`, normalizing requirement-tag citations in `parseQaVerdict` plus empty-`taskId` inference in `evidencedQaIssues`, and reminding workers/QA to check sibling handler consistency and data/complexity invariants raised Agent HQ to `241/241` (`100.0%`), solving `ledger` (`8/8`) and `vague` (`5/5`) where every competitor missed `1` `ledger` and `2` `vague` checks (`235`–`239/241`). Follow-up fixes (explicit read-only CLI sandbox messaging, targeted QA rework via `selectQaReworkTargets`, `ALREADY_SATISFIED:` no-op rework preservation, per-worker Git worktree verification + 1-turn self-repair, and baseline route preservation rules) eliminated the rework task failure in `v4` (`agent-hq-0248-v4-tier3-luna-1126-194255`, `completed`, `8/8` tasks, `238/241`).
- **Node 24 setups (Paperclip & OpenHands)**: Both Paperclip and OpenHands scored `238/241` (`98.8%`) with `141/141` regression, missing only `1` `ledger` and `2` `vague` checks. Paperclip's Node + embedded Postgres stack had the highest memory footprint (`2415.3 MiB` peak PSS), while headless `openhands-agent-server` (`1.63.1`, without `tmux` or the Vite frontend) was the fastest (`161.0 s`) and lightest live run (`479.4 MiB` peak PSS).
- **Upstream MetaGPT Linux terminal bug**: On upstream MetaGPT commit `11cdf46` (right after PR `#1897` `windows_terminal_adaptation`), `Mike` (`TeamLeader`) dispatched task #1 to `Alex` (`Engineer2`), which hung permanently inside `Engineer2._format_instruction()` waiting on `Terminal.run_command("pwd")`. Reproducing `Terminal().run_command("pwd")` directly under Python showed `bash` actually printed the working directory and `END_MARKER_VALUE`, but `metagpt/tools/libs/terminal.py:160` (`*lines, tmp = output.splitlines(True)`) leaves the final `\n`-terminated marker line in `tmp` until another byte arrives—something `cmd.exe` emits with a new prompt on Windows, whereas non-PTY Linux `bash` never emits after `\n`.
- **Limits**: Single run per setup on one Python standard-library codebase (`tabsplit` 3.0) with one medium-effort model (`gpt-6-luna`). OpenHands and MetaGPT used Magpie's `/v1` OpenAI-compatible HTTP endpoint rather than the native `codex` CLI harness used by the other setups, and `scripts/compare-{maestro,orchestrator,agent-teams,metagpt,paperclip,openhands}.mjs` measure distinct tool startup/readiness/idle boundaries as recorded in each evidence `metadata.json`.

### TypeScript/Node multi-module benchmark (`pulsequeue` 2.0, `72` held-out points)

To validate beyond Python on TypeScript/Node 24 native type-stripping (`node --test`), a second held-out benchmark (`pulsequeue` 2.0) was built across 6 modules (`src/{types,store,limiter,scheduler,exporter,cli}.ts`, zero external dependencies) covering 6 coupled issues (`#1`–`#6`: per-tenant idempotency + starvation aging + concurrency caps, amortized-O(1) sliding-window rate limiting + priority bypass + atomic dispatch, exponential retry backoff + DLQ replay, atomic NDJSON ledger persistence + crash-line recovery, numeric quantiles + RFC-4180/CSV formula sanitization, and strict CLI exit-code/JSON contracts). The unedited starter scores `16/72` (`22.2%`, `4/17` checks).

| Setup & Run ID | Model (`medium`) | Grade (`/72`) | Status / Visible tests | Time | Peak PSS | Notes |
|---|---|---|---|---|---|---|
| **Agent HQ `0.24.8` Desktop** (`agent-hq-0248-pulsequeue-haiku-1126-232442`) | `anthropic:cli:claude-haiku-5-5` | **72/72 (100.0%)** | **`completed`** · `75/75` visible | 573.4 s | **637.5 MiB** | `10/10` tasks, `qaVerdict: "approve"`, `qaRejectCount: 1`; Sentinel caught an idempotency delimiter collision & drove a targeted regression fix; `18` calls (`410,656` prompt / `133,990` completion tokens, `$0.1401` API valuation); lighter peak PSS than bare Claude CLI |
| **Claude Code `2.1.332` alone** (`claude-cli-pulsequeue-haiku-1126-232113`) | `claude-haiku-5-5` | **72/72 (100.0%)** | `completed` | 194.3 s | 780.5 MiB | `$0.0554` API valuation; `918.6 MiB` peak RSS |
| **Codex CLI `0.172.0` alone** (`codex-cli-pulsequeue-luna-1126-200837`) | `gpt-6-luna` | **72/72 (100.0%)** | `completed` | 174.8 s | 839.7 MiB | `1092 MiB` peak RSS |
| **Agent HQ `0.24.8` Desktop** (`agent-hq-0248-v3-pulsequeue-luna-1126-225752`) | `openai:cli:gpt-6-luna` | **72/72 (100.0%)** | `failed` (candidate restored: `23/23` visible) | 1199.5 s | 1870.6 MiB | `1,742,000` prompt / `40,533` completion tokens; isolated worktree check self-repaired `exporter`; bonus rework turn hit `"Codex returned no final message"` so `restorePassingCandidate` restored & re-verified the `72/72` passing tree |

Pre-fix Codex `pulsequeue` diagnostics preserved alongside `v3`: `v1` (`agent-hq-pulsequeue-luna-1126-201146`, 25m timeout/`runner-error`, `1823.8 MiB` peak PSS) solved `60/60` issue points in isolated integration worktrees (`66/72`) but failed `npm test` because an agent appended a bad assertion into pre-existing `tests/public.test.ts` (addressed afterward by `runModifiedTests`); `v2` (`agent-hq-0248-v2-pulsequeue-luna-1126-223026`, 25m timeout/`runner-error`, `1838.0 MiB` peak PSS, `66/72` on disk) bounced twice on unrequested out-of-spec clock reversal assertions before Aegis was mid-repair at timeout (addressed afterward by adding a general specification-boundary rule to `runQa`).
