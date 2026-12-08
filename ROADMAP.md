# Roadmap

What comes next, in priority order, and what "done" means for each item. It follows from the gaps listed in [docs/competitive-study.md](docs/competitive-study.md). Dates are deliberately absent; an item ships when its criteria are met.

## 1. First-run success

Status: **partly done (0.15.0).** `scripts/test-clean-install.sh` installs the real packages in clean Debian 13, Ubuntu 24.04 and Fedora 42 containers and launches the app: all three pass (installing took 54 to 178 s, mostly downloading dependencies; the server answered 1 to 4 s after launch). It already caught a missing ALSA dependency. Not covered: connecting a subscription and finishing a task from a clean install (needs a real sign-in), and a timed end-to-end first task.

A new user installs, connects one subscription and gets a finished task without reading docs.

- Done when: a clean install on Debian/Ubuntu and Fedora reaches a completed task in under five minutes, measured by a scripted run, and every failure on the way shows what to do next.

## 2. Durable runs

Status: **done for server-owned background runs, crashes, restarts, and persistent multi-session goal tracking (0.15.0 / 0.26.0 / 0.30.x); interactive visual canvas missions remain renderer-hosted by design.** Detached runs started from the **Background runs** workbench tab, `POST /api/runs`, or MCP (`agent_hq_start_background_run` / `agent_hq_get_background_run`) execute directly inside the Node server (`server/runManager.ts` + `server/headlessRun.ts`), persist atomically under `<workspace>/.agent-hq/runs/<runId>.json`, stream live events over SSE (`GET /api/runs/stream` honoring `Last-Event-ID`), survive browser reloads and window closes, and reconcile orphaned `queued`/`running` records to `interrupted` (`resumable: true`) with preserved partial outputs on server restart. For interactive multi-agent canvas missions (`src/engine/liveOrchestrator.ts`), a desktop test kills the running app with SIGKILL and, on the next start with a new profile, finished work and a pending approval are intact and the run is marked interrupted; closing the window hides the app to the tray and the run continues. Project-local persistent progress tracking (`.agent-hq/progress/goals.json` & auto-rendered `PROGRESS.md`, with verification-backed `verified` status, automatic checkpoints, `/progress`/`/checkpoint`/`/continue`, and CLI `run --continue` / MCP tools) complements `run-journal.json` across restarts, context clears, quota pauses, and model switches.

Runs are owned by the server, not the window.

- Execute detached runs on the server (`server/runManager.ts`) so reloading or closing the browser/window does not cancel work, while journaling interactive canvas missions (`src/engine/liveOrchestrator.ts`).
- On restart, reconcile every run: resume where safe, otherwise mark it interrupted/failed with a clear reason and an audit entry.
- Done when: server-owned runs survive reloads and process restarts with reconciled state, and a desktop test kills the app mid-run with state and pending approvals intact on restart.

## 3. Isolated workers

Status: **done — file-ownership-aware wave scheduling, detached worktree verification across all approval modes, and deterministic 3-way conflict merge (0.25.0 / 0.30.x).** Wave scheduling (`planNextWave` `filesOf` + `extractMentionedFilePaths`) prevents concurrent tasks in the same wave from targeting the same file. Every coding task attempt and combined integration check — including **Ask every time** mode — stages dirty project files plus candidate proposals into an isolated detached Git worktree (`server/taskWorkspaces.ts`, `POST /api/workers/stage`) and executes allow-listed verification (`POST /api/workers/verify`) there without writing to the main workspace tree (triggering one bounded self-repair turn when a worker's own changed files fail). When parallel tasks still propose edits to the same file, deterministic 3-way line merge (`src/engine/threeWayMerge.ts` + `resolveNonOverlappingConflicts`) combines non-overlapping changes automatically across all approval modes with combined `sourceTaskIds` provenance, leaving only genuine overlapping line conflicts flagged in Changes (or handed to the AI integrator in Auto-apply / Full access). Non-Git or unborn repositories fall back to proposals. Worktrees remain an isolation and verification boundary, not an OS container sandbox.

Parallel agents must not overwrite each other.

- One Git worktree per worker, with deterministic 3-way merge back and explicit conflict reporting.
- Scheduler aware of file ownership, not just dependencies.
- Done when: two agents editing different regions of a file merge cleanly, overlapping edits produce a reported conflict, and verification never mutates the main workspace silently.

## 4. Spending and loop limits

Status: **done with live Magpie & official API pricing, cross-run workspace & per-agent monthly budgets, CSV/JSON export, and opt-in quota-reset auto-resume (0.25.0 / 0.30.x).** Live provider pricing (OpenRouter, Magpie `/v1/models`, Claude Code rate cards) and published first-party API fallback rates (`server/modelPricingCatalog.ts` for Anthropic, OpenAI, Google Gemini, and DeepSeek) value usage accurately while custom or unrecognised models stay unpriced (never `$0`) and count against token caps. Per-run and per-agent caps (with 80% warnings and 100% stops), persistent calendar-month workspace and per-agent spend caps, CSV/JSON usage exports in Reports, and an opt-in automatic resume scheduler when provider quotas reset live in Settings → Run limits and the paused run banner.

- Hard caps per run, per agent, and across runs per calendar month for tokens, cost and wall time, plus a loop guard.
- Models with unknown pricing count against a token cap and are never treated as free.
- Alert at 80%, stop at 100%, and say why.
- Done when: a test run with a tiny cap stops on the cap and reports it.

## 5. Clear approvals

Status: **done (0.15.0).** Diff preview in the Changes tab and an explicit Full access dialog.

- Per-action approval with a diff preview for risky actions.
- Full access states exactly what it allows (writes inside the project, no shell for agents) before it is enabled.

## 6. Evidence, not claims

Status: **real multi-stack comparisons available (Python & TypeScript/Node); broader repeated validation and multi-OS coverage remain open.** `scripts/benchmark.mjs` and [docs/benchmark.md](docs/benchmark.md) run ten real coding tasks across Claude and Codex models.

The harder Tier 3 Python study (`tabsplit` 3.0, 241 hidden checks) compares Agent HQ against bare Codex/Claude CLIs, Paperclip, OpenHands, Maestro, Agent Orchestrator, Agent Teams AI, and MetaGPT on pinned `gpt-6-luna` (`medium`). A second held-out TypeScript/Node multi-module benchmark (`pulsequeue` 2.0, 72 weighted checks across 6 modules) pairs bare Codex CLI vs Agent HQ Desktop (`gpt-6-luna`) and bare Claude Code CLI vs Agent HQ Desktop (`claude-haiku-5-5`, both scoring `72/72` `100.0%`). On Codex `pulsequeue` (`gpt-6-luna`), Agent HQ scored `72/72` on disk via `restorePassingCandidate` (`runHistory.status: "failed"` during a rework round), whereas on Haiku 5.5 Agent HQ finished `completed` in `573.4 s` with `637.5 MiB` peak PSS (`75/75` visible checks). A second operating system, repeated statistical runs per configuration, and live unattended multi-hour quota-reset end-to-end validation remain open. See [the method](docs/desktop-comparison-protocol.md), [retained results](docs/competitive-study.md) and [sanitized run summaries](docs/desktop-tier2-results.json).

- A small public benchmark of real tasks across at least two providers and two operating systems, with the method and raw results published.
- Until it exists, the README makes no "best" or "fastest" claims.

## 7. Trust and distribution

Status: **checksums, private reporting and secret protection enabled; signing remains open.** Release 0.25.2 published installers and checksums (including Linux `systemd-run --user` `NoNewPrivs` escape for in-app `.deb`/`.rpm` updates); the Linux `.deb` checksum and local installation were verified. API keys are encrypted at rest with AES-256-GCM; the key is sealed with the OS keychain (Electron `safeStorage`) when one is available, with the fallback described in SECURITY.md. Real keyring validation and installer code signing remain open. Repository settings are recorded in [docs/github-administration.md](docs/github-administration.md); the security review is in [docs/security-review.md](docs/security-review.md).

- Signed installers and published checksums.
- A private way to report vulnerabilities (GitHub private reporting is enabled; validate the reporting flow without submitting a fabricated vulnerability).
- Encrypted-at-rest option for stored API keys, using the OS keychain where available.

## Website

Status: **published through GitHub Pages.** `site/` holds the product website (`npm run build:site` writes `site-dist/`) with the version and download button resolved from the latest GitHub release, the quick start, limitations and privacy information. Hosting and deployment are configured; this is no longer a hosting prerequisite. A custom domain and continued documentation/demo maintenance are separate follow-up work. See [docs/website.md](docs/website.md) for the implementation and checks.

- One-line headline, current version and working download links generated from the latest release.
- A short real demo and a five-step quick start.
- Docs, changelog, license (MIT) and privacy statement.
- A truthful limitations section.

## How to help

See [CONTRIBUTING.md](CONTRIBUTING.md). Small, focused pull requests against one roadmap item are the easiest to review.
