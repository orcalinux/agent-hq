# Changelog

Every release of Agent HQ is listed here, newest first. Versions follow [Semantic Versioning](https://semver.org): a fix bumps the patch number (0.2.**1**), new features bump the minor number (0.**3**.0).

The version shown in the app (Settings → What's new), the desktop installers and the README badge all come from `package.json`, so a release only needs:

```bash
npm version patch   # or: npm version minor
git push --follow-tags
```

…plus a new section in this file describing what changed.

## [0.34.1] — 2026-12-16

### Changed & Fixed
- **Office room/wing filter upgraded to modern `Select` (`src/components/agents/AgentOffice.tsx`, `tests/e2e/office-scale.spec.ts`)**: Replaced the last remaining native `<select>` in the Office HUD with the custom portal-based `Select` component (built-in search when `> 8` rooms, viewport-aware flip positioning, and motion transitions), eliminating all native `<select>` menus across the entire application.
- **Branded `Checkbox`, `Radio`, `RangeSlider`, disclosure & inline confirmation primitives (`src/styles/globals.css`, `src/components/ui/primitives.tsx`, `src/components/settings/`, `src/components/shell/`, `src/components/tasks/`, `src/components/workspace/`)**: Replaced every remaining unstyled native control across Settings, Project Switcher, Progress Board, Markdown task lists, Run Recovery details (`.ahq-details` animated disclosure), and Error Boundary (`window.confirm` replaced with an inline confirmation prompt) with theme-matched accessible CSS primitives supporting dark/light themes, RTL layouts, reduced motion, and forced-colors mode.
- **Modern controls regression guard (`tests/unit/modernControls.test.ts`)**: Enforces zero native `<select>` tags, zero `window.confirm`/`alert`/`prompt` calls, zero raw checkbox/radio/range inputs outside `primitives.tsx`, and `.ahq-details` styling on all `<details>` disclosures across `src/`.

## [0.34.0] — 2026-12-16

### Added
- **Scalable Live Office floorplan, search/focus HUD & bubble cap (`src/components/agents/office/officePlan.ts`, `src/components/agents/office/bubbleLayout.ts`, `src/components/agents/AgentOffice.tsx`, `src/components/agents/PanZoom.tsx`, `src/styles/globals.css`)**: Dynamically expands annex wings (`buildOfficeLayout`) for arbitrarily large agent teams, adds a search/status-filter/focus HUD with keyboard navigation and `content-visibility: auto`, caps visible speech bubbles at 12 with an overflow badge, and keeps rendering smooth up to 36+ agents in both dark and light themes.
- **Smart Automatic Learning & Auto-Specialist creation (`src/engine/autoLearning.ts`, `src/engine/orchestrator/planning.ts`, `src/components/workspace/ChatPanel.tsx`, `src/components/settings/MemorySettings.tsx`, `src/components/growth/GrowthView.tsx`, `src/components/agents/AgentMemory.tsx`, `server/memory.ts`, `src/utils/profileExport.ts`)**: Automatically detects unfamiliar user domains (English & Arabic), captures reusable learnings (`source: 'auto'`) without requiring manual "Remember" clicks, creates dedicated specialist agents when no team member covers a new domain, wires toggles (default ON) into Settings and profile export/import, and surfaces auto-learned entries in Growth and Agent Memory views.

### Changed
- **Modular core architecture (`src/store/agentSlices/`, `server/routes/`, `server/providers/`, `src/engine/orchestrator/`, `docs/architecture.md`)**: Decomposed the four largest monoliths into focused, typed modules with clean barrel facades — `src/store/useAgentStore.ts` (`1,211` → `152` lines across 6 store slices), `server/api.ts` (`1,235` → `124` lines across 5 route modules), `server/providers.ts` (`1,139` → `54` lines across 6 provider/transport modules), and `src/engine/liveOrchestrator.ts` (`3,053` → `36` lines across 9 orchestrator modules).

### Testing & Documentation
- **Zero-mock live multi-provider QA & 36-agent Office E2E stress suites (`scripts/test-live-real.mjs`, `tests/e2e/office-scale.spec.ts`, `tests/unit/officeScalability.test.ts`, `tests/unit/autoLearning.test.ts`, `tests/unit/autoLearningIntegration.test.ts`, `tests/e2e/memory.spec.ts`)**: Added end-to-end live verification against real Magpie, Ollama (`nomic-embed-text` hybrid memory), Claude Code CLI, Codex CLI, isolated Git worktrees, detached background runs, and MCP stdio (`17` tools), plus 36-agent Office stress tests and auto-learning unit/integration/E2E coverage.
- **Architecture & README documentation (`docs/architecture.md`, `README.md`)**: Added a comprehensive modular architecture guide and updated README with ARM64 and real live-provider test status.

## [0.33.1] — 2026-12-13

### Fixed
- **Windows `conpty.node` & `conpty.dll` native prebuild verification (`scripts/electron-builder-hooks.mjs`, `tests/unit/multiArchPackaging.test.ts`)**: Recognized Windows `@lydell/node-pty-win32-*` packages' native binary layout (`prebuilds/win32-<arch>/conpty.node` and `prebuilds/win32-<arch>/conpty/conpty.dll` instead of `pty.node`) in `expectedPrebuildRelativePath` and `afterPack`, with PE machine architecture validation for both `x64` and `arm64` installers.

### Summary of 0.33.x Multi-Architecture Support
- Ships native **`ARM64`** alongside **`x64`** installers across Linux (`.deb`, `.rpm`, `AppImage`, `latest-linux-arm64.yml`), Windows (`.exe`, `.blockmap`, merged multi-arch `latest.yml`), and macOS (`arm64` & `x64` `.dmg`/`.zip`), plus QEMU `binfmt` + Docker `linux/arm64` clean-install & live `node-pty` verification and website ARM64 download links.

## [0.33.0] — 2026-12-13

### Added
- **Full ARM64 multi-architecture desktop packaging (`electron-builder.yml`, `scripts/electron-builder-hooks.mjs`, `scripts/merge-update-yml.mjs`)**: Added native `ARM64` installers alongside `x64` across Linux (`.deb`, `.rpm`, `AppImage`, `latest-linux-arm64.yml`), Windows (`.exe`, `.blockmap`, `nsis.buildUniversalInstaller: false` + merged dual-arch `latest.yml` for `electron-updater` architecture routing), and macOS (`arm64` & `x64`). Implemented SHA-512 lockfile-verified cross-arch `@lydell/node-pty` prebuild staging (`beforePack`), foreign-arch pruning and ELF/Mach-O/PE machine verification (`afterPack`), and automatic cleanup (`afterAllArtifactBuild`).
- **QEMU ARM64 clean-install verification (`scripts/test-clean-install.sh`, `scripts/verify-linux-package.mjs`, `package.json`)**: Auto-detects target container architecture (`linux/arm64` vs `linux/amd64`), registers `qemu-aarch64` via `tonistiigi/binfmt` when running cross-arch on `x86_64` hosts, verifies package architecture metadata and `pty.node` prebuild paths without foreign-arch leakage, executes a live ARM64 `@lydell/node-pty` spawn check (`uname -m === aarch64`) using the packaged binary, and serves/verifies the UI health check (`dist:linux:x64`, `dist:linux:arm64`, `dist:linux:all`, `test:install:arm64`).
- **Native ARM64 CI & Release pipelines and website downloads (`.github/workflows/ci.yml`, `.github/workflows/release.yml`, `site/`, `tests/unit/multiArchPackaging.test.ts`, `tests/site/website.spec.ts`)**: Added `ubuntu-24.04-arm` to CI unit tests, expanded the Release matrix to build natively on `ubuntu-latest`, `ubuntu-24.04-arm`, `windows-latest`, `windows-11-arm`, and `macos-latest` (`23` release assets with merged Windows `latest.yml`), and updated the download cards and tests for all 10 architecture-specific installer links.

### Fixed
- **macOS multi-arch native PTY bundling & desktop E2E isolation (`scripts/electron-builder-hooks.mjs`, `tests/desktop/desktop.spec.ts`)**: Pre-staged both `darwin-arm64` and `darwin-x64` optional prebuilds before `NpmNodeModulesCollector` caches the dependency graph so Intel macOS builds no longer miss `node-pty`, and isolated the quota-journal desktop E2E test workspace/config dirs so persisted cooldowns cannot leak into subsequent tests.

## [0.32.2] — 2026-12-13

### Fixed
- **Markdown table edge-to-edge alignment & scrollbar gutter (`src/components/workspace/Markdown.tsx`, `src/styles/globals.css`)**: Removed `scrollbar-gutter: stable` from `.ahq-scroll` and added `.ahq-scroll-x` (`overflow-x: auto; overflow-y: hidden`) for Markdown table wrappers so headers, borders, alternating rows (`nth-child(even)`), and row hover backgrounds stretch flush to the right border with zero phantom scrollbar gap.
- **Separated bordered tables, tabular numbers & ordered list `start` offsets (`src/styles/globals.css`, `src/components/workspace/Markdown.tsx`)**: Switched `.prose-chat table` to `border-collapse: separate; border-spacing: 0` with `tabular-nums`, and preserved explicit non-1 `<ol start={...}>` numbering on rendered Markdown lists.
- **Expanded Markdown table & list E2E regression assertions (`tests/e2e/ui-regression.spec.ts`)**: Verified `overflowY === 'hidden'`, right-edge table/header/cell alignment (`<= 1.5px` tolerance), multi-row tables, and `<ol start="3">` rendering in both composer Preview and sent chat bubbles.

## [0.32.1] — 2026-12-13

### Fixed
- **Concentric rounded composer controls & symmetric RTL/LTR scroll inset (`src/components/workspace/ChatInput.tsx`, `src/styles/globals.css`)**: Moved the composer `Preview` / `Edit` pill and circular `Expand` / `Collapse` button into a dedicated rounded top control strip (`composer-controls`) above a symmetrically inset `composer-scroll-inset` container so native thin scrollbars stay clear of both top-right LTR and top-left RTL `rounded-2xl` corners without overlapping composer text.
- **Logical CSS properties for Arabic / RTL composer & Markdown rendering (`src/styles/globals.css`, `src/components/workspace/Markdown.tsx`)**: Switched composer padding (`padding-block` / `padding-inline`), Markdown list indentation (`padding-inline-start`), task list negative start offset (`-ms-4`), blockquotes (`border-inline-start`), and table headers (`text-align: start`) to CSS logical properties.
- **Preview plain-text paste & image lightbox dialog hardening (`src/components/workspace/ChatInput.tsx`, `src/components/workspace/ChatPanel.tsx`)**: Preserved plain-text pastes while already in composer Markdown Preview mode (clearing stale caret refs cleanly), added declarative `closedby="any"` light-dismiss with bounding-box click fallback on the image preview `<dialog>`, and guarded `showModal()` against rapid double-click `InvalidStateError`.
- **Expanded Playwright E2E composer & dialog regression tests (`tests/e2e/ui-regression.spec.ts`)**: Added layout geometry assertions for rounded control radii, LTR and Arabic RTL scrollbar corner insets, plain-text paste in Preview mode, and `closedby="any"` on the image lightbox dialog.

## [0.32.0] — 2026-12-13

### Added
- **Rich Markdown paste, preview & GFM rendering (`src/utils/clipboardMarkdown.ts`, `src/components/workspace/ChatInput.tsx`, `src/components/workspace/Markdown.tsx`, `src/styles/globals.css`)**: Converts copied rich HTML (tables, headings, lists, blockquotes, links, inline code, emphasis) from ChatGPT and web pages cleanly into GFM Markdown via inert DOM parsing, adds an interactive `Preview` / `Edit` composer toggle and `Expand` / `Collapse` mode, and renders aligned keyboard-scrollable tables, `h1`–`h4` headings, blockquotes, task lists, and user-bubble Markdown (`prose-chat-user`) cleanly.
- **Full-stack multimodal image analysis (`src/utils/imageAttachments.ts`, `src/components/workspace/ChatPanel.tsx`, `src/api/client.ts`, `server/api.ts`, `server/providers.ts`, `src/engine/liveOrchestrator.ts`)**: Paste, drag-and-drop, or attach images (`PNG`, `JPEG`, `WEBP`, `GIF`, auto-downscaled to `<= 2048px`), preview them in a native modal lightbox, persist safely without `localStorage` quota overflow, and route vision payloads end-to-end across Anthropic, OpenAI, Gemini, Ollama, Claude CLI (`--input-format stream-json --output-format stream-json --verbose`), and Codex CLI (`-i` temp-file staging) into Sovereign plans, task workers, and QA reviews.
- **Offline auto-pause & automatic reconnect resume (`POST /api/network/probe`, `server/network.ts`, `src/engine/retry.ts`, `src/engine/liveOrchestrator.ts`)**: Distinguishes DNS, offline, fetch, and timeout outages (`isNetworkOutageError`) from 5xx/4xx/quota errors; automatically pauses mid-run on connectivity drops with an adaptive allowlisted `/api/network/probe` + browser `online` watcher (`4s`–`30s` cap); automatically resumes runs once connectivity returns (`autoResumeOnReconnect`, enabled by default); and queues interrupted Sovereign chat messages in-place without duplicating user turns or losing context.
- **Zero-loss recovery checkpoints & self-orienting continuity handoff (`src/engine/runRecovery.ts`, `src/engine/runJournal.ts`, `src/types/mission.ts`, `src/components/workspace/RunRecoveryBanner.tsx`, `src/components/shell/StatusBar.tsx`)**: Converts run-limit and monthly-budget stops (`runLimitPause`) as well as outage pauses into clean `paused` checkpoints (`MissionContinuitySnapshot`), flushes the server run journal immediately on pause, logs checkpoints to `.agent-hq/PROGRESS.md`, injects structured `Active Run Recovery Context` briefs into resumed Sovereign, worker, and QA turns, and surfaces live countdown/probe status, `Check now`, `Adjust limits`, and `Copy handoff` controls.
- **Tests & documentation (`tests/unit/clipboardMarkdown.test.ts`, `tests/unit/multimodalChat.test.ts`, `tests/unit/networkRecovery.test.ts`, `tests/e2e/network-auto-resume.spec.ts`, `tests/e2e/ui-regression.spec.ts`, `docs/man/agent-hq-api.7`, `server/openapi.ts`)**: Updated OpenAPI & man pages for 73 HTTP/SSE routes and added unit, API contract, and Playwright E2E coverage across clipboard HTML conversion, multimodal `/api/chat` dispatch, SSRF-safe network probing, outage auto-resume, run-limit checkpoint recovery, and offline chat retry.

## [0.31.1] — 2026-12-09

### Improved
- **Smart role-aware model auto-fill (`suggestRoleDefaults`, `ROLE_COMPLEXITY` in `src/engine/modelRouting.ts`; `RoleDefaults` in `src/components/connections/ModelsPanel.tsx`)**: Matches each team role to its complexity tier (`Complex` for Orchestrator, Architect & QA; `Standard` for Frontend & Backend; `Simple` for Junior agents), spreads same-tier roles across healthy peer vendors while avoiding exhausted or low-quota subscriptions, adds a one-click **Smart-fill roles** action for already-populated teams, inline role tier badges, keyboard-accessible table semantics, and a runtime routing summary with a **Routing rules** shortcut to `Settings → Models and routing`.
- **Modern multi-signal model ranking (`src/engine/modelRouting.ts`, `src/engine/liveOrchestrator.ts`)**: Adds vendor and family recognition for Moonshot (Kimi), Alibaba (Qwen), Zhipu (GLM), Mistral (Codestral/Devstral), xAI (Grok), Meta (Llama), and MiniMax; uses `reasoning` capabilities, `contextWindow`, and `simple`-tier pricing as tie-breakers; and includes `reasoning` and `$in/M` price metadata in Sovereign's planning catalog (`modelCatalog`).
- **Tests**: Added unit coverage in `tests/unit/modelRouting.test.ts` and multi-tier Playwright E2E coverage in `tests/e2e/ui-regression.spec.ts`.

## [0.31.0] — 2026-12-08

### Added
- **Server-owned background runs (`server/runManager.ts`, `server/headlessRun.ts`, `server/api.ts`, `server/openapi.ts`, `server/mcp.ts`, `src/components/workspace/ServerRunsTab.tsx`)**: Persistent `.agent-hq/runs/<runId>.json` (`0600`) run execution with SSE streaming (`snapshot`/`event`/`done`), startup `interrupted` reconciliation, symlink-confined apply, 72 OpenAPI routes, 17 MCP tools, and the **Background runs** UI tab in `BottomPanel`.
- **Isolated Git worktree verification & deterministic 3-way merge (`src/engine/threeWayMerge.ts`, `src/engine/approval.ts`, `src/engine/liveOrchestrator.ts`)**: Added `stageWorker` and `verifyWorker` Ask-mode Git worktree isolation (zero main-workspace writes prior to merge), deterministic 3-way line merge across approval modes, and file-ownership-aware `planNextWave`.
- **Live Magpie pricing & Benchmark Suite v2 (`server/providers.ts`, `server/modelPricingCatalog.ts`, `scripts/benchmark.mjs`, `docs/benchmark.md`, `README.md`)**: Live Magpie `/v1/models` pricing & `reasoning` parsing with published API fallback rate card, `--concurrency`/`--max-tokens`/`--merge` benchmark options, live 7-model / 175-attempt Suite v2 results, and updated `docs/cli-and-api.md`, `docs/man/`, `ROADMAP.md`, `docs/competitive-study.md`, and `site/index.html`.

### Fixed
- **Intra-Magpie sub-vendor quota isolation & failover (`src/engine/failover.ts`, `src/engine/modelRouting.ts`, `src/engine/liveOrchestrator.ts`, `tests/unit/providerLimit.test.ts`)**: Scoped Magpie quota exhaustion and failover per sub-vendor so rate limits on one upstream model family do not block healthy Magpie routes.
- **Provider CLI parsing & prompt transport (`server/codexEvents.ts`, `server/providers.ts`)**: Improved Codex CLI event parsing (`content[]`, deltas, `turn.completed`) and switched Gemini CLI prompts to `stdin` via `buildGeminiCliArgs`.
- **Workspace UI, terminal state & test isolation (`src/components/agents/PanZoom.tsx`, `src/store/useTerminalStore.ts`, `tests/unit/apiContract.test.ts`, `tests/e2e/server-runs.spec.ts`)**: Added `useLayoutEffect` mount auto-fit, `sessionStorage` active terminal tab persistence across reload, isolated `OLLAMA_HOST`/`MAGPIE_GATEWAY` test env defaults, and live `/api/runs*` E2E coverage.

## [0.30.2] — 2026-12-07

### Changed
- **Full-height `Connections → Models` catalog & provider filter tabs (`src/components/connections/ConnectionsView.tsx`, `src/components/connections/ModelsPanel.tsx`, `tests/e2e/audit-hardening.spec.ts`)**: Replaced the fixed `520px` table height cap with a flex-expanding scroll region (`min-h-0 max-h-full`) that uses the full desktop window height while keeping `Settings → Models and routing` compact; added 1-click provider filter tabs (`All` + connected providers), widened the search input and `Assigned to` column with `<Truncate>` tooltips, and kept capability badges on a single horizontal line.
- **Modernized `README.md`, 2× orthogonal architecture diagrams & refreshed desktop screenshots (`README.md`, `docs/diagrams/`, `docs/screenshots/desktop-magpie.png`, `docs/screenshots/desktop.png`, `scripts/render-readme-diagrams.mjs`, `scripts/capture-desktop-screenshots.mjs`)**: Added 4 DOM-measured `2×` orthogonal rounded-elbow architecture diagrams (`concept-command-center.png`, `how-a-run-works.png`, `persistent-task-manager.png`, `agent-memory.png`) alongside the visible technical Mermaid diagrams, modernized the README hero and feature highlights, and regenerated the desktop `Connections → Models` screenshot with real context windows, pricing, and full-height table coverage.

## [0.30.1] — 2026-12-07

### Added
- **Refreshed v0.30 screenshots & architecture diagrams (`README.md`, `docs/screenshots/`, `scripts/capture-desktop-screenshots.mjs`)**: Regenerated all 16 application and desktop screenshots (including collision-free parallel Office speech bubbles, Persistent Progress, Memory, and real Electron captures) and added Persistent Task Manager & Hybrid Memory Mermaid diagrams.
- **Measured `v0.30.0` Engine & Suite v2 benchmarks (`README.md`, `docs/benchmark.md`, `docs/benchmark-results.json`)**: Published measured `npm run bench:ci` results across 7 core engine workloads and local Ollama Benchmark Suite v2 results (`25` tiered tasks across `qwen3:4b-instruct-2507-q4_K_M` and `qwen2.5:7b`), while keeping the `0.24.8` Tier 3 multi-competitor held-out sweep clearly attributed.

### Fixed
- **Website light-mode workspace screenshot & benchmark link (`scripts/build-site.mjs`, `site/index.html`, `tests/site/website.spec.ts`)**: Fixed Light-mode theme preview to swap to `assets/workspace-light.png` instead of dark `workspace.png` and added a direct link to `docs/benchmark.md`.
- **Security hardening & alert cleanup (`server/taskWorkspaces.ts`, `server/api.ts`, `package.json`, `docs/security-review.md`, `docs/github-administration.md`)**: Added explicit `1_000–600_000 ms` call-site bounds check around `executionTimeoutMs` (closing CodeQL `#17`), validated `launch.cwd` control characters before `systemd-run`, bumped the `minimatch` override to `11.0.10` (closing Dependabot `#29`), and updated security triage and GitHub administration snapshots.

### Changed
- **Dependency & toolchain upgrades (`package.json`, `demo/package.json`, `.github/workflows/`, `tsconfig.json`, `src/version.d.ts`)**: Upgraded Electron (`45.6.1`), Vite (`8.4.1`), Vitest (`5.1.2`), TypeScript (`7.0.2` with `tsconfig.json` and CSS module declaration updates), Playwright (`1.65.2`), `lucide-react` (`1.87.0`), `tailwind-merge` (`^3.7.3`), `/demo` Remotion (`4.0.548`), and GitHub Actions (`checkout@v7`, `setup-node@v7`, `upload-artifact@v7`, `download-artifact@v8`, Pages `v5`/`v6`).

## [0.30.0] — 2026-12-06

### Added
- **Configurable failover priority & transient retry limit (`Settings → Models and routing`, `src/engine/failover.ts`, `src/engine/modelRouting.ts`, `src/engine/retry.ts`, `src/engine/liveOrchestrator.ts`)**: Reorder provider failover priority across all 7 supported providers (`anthropic`, `openai`, `google`, `deepseek`, `openrouter`, `magpie`, `ollama`), reset to defaults in one click, and tune the temporary error retry cap (`0`–`5`, default `2`).
- **Granular notifications & Web Audio chime (`Settings → Notifications`, `src/desktop/bridge.ts`, `src/utils/sound.ts`)**: Toggle per-event desktop alerts (`onRunComplete`, `onRunFailed`, `onPlanReady`, `onQuotaPause`), enable a subtle 2-tone Web Audio chime in both desktop and web UI modes, and preview it with `Test chime`.
- **Portable secret-free Settings Profile Export/Import (`Settings → Data`, `src/utils/profileExport.ts`)**: Export and import schema-validated (`schemaVersion: 1`, 256 KiB cap, prototype-pollution and deep-nesting checks) JSON profiles covering theme, typography, routing, failover order, limits, budgets, verification commands, custom commands, and notification preferences while keeping all API keys strictly on the local server.
- **Benchmark Suite v2 & Deterministic CI Engine Benchmark (`scripts/benchmark.mjs`, `scripts/bench-orchestrator.ts`, `scripts/compare-desktop.mjs`, `docs/benchmark.md`)**: Expanded live coding benchmarks from 8 to 25 tiered tasks (`easy`, `medium`, `hard`, `adversarial`) with `deepseek`, `openrouter`, `openai`, `ollama`, and `magpie` presets, `Pass@1`, `p95` latency, reasoning/cache token telemetry, `--self-test` (`25/25`), plus zero-network `npm run bench:ci` across 7 core engine workloads.
- **Expanded security, chaos, concurrency & E2E suites**: Added `tests/unit/benchmarkSuite.test.ts`, `tests/unit/securityFuzz.test.ts`, `tests/unit/providerChaos.test.ts`, `tests/unit/orchestratorConcurrency.test.ts`, `tests/unit/electronAndUtilsCoverage.test.ts`, and `tests/e2e/hardening-and-settings.spec.ts`, plus `@vitest/coverage-v8` (`npm run test:coverage`).
- **Upgraded parallel multi-OS CI, Nightly verification & Dependabot (`.github/workflows/ci.yml`, `.github/workflows/nightly.yml`, `.github/dependabot.yml`)**: 6 parallel CI jobs with Ubuntu/Windows/macOS unit testing, coverage summaries/artifacts, production `npm audit` (root + `demo`), deterministic `bench:ci`, sharded Playwright dev & built E2E (`1/2`, `2/2`), Electron desktop checks, daily Node 24 + clean-container `.deb`/`.rpm` + packaged updater verification, and grouped weekly Dependabot updates.

### Fixed
- **DeepSeek HTTP `402` automatic quota failover (`src/engine/failover.ts`)**: HTTP `402` / insufficient balance / payment required errors are now recognized as quota/billing failures and automatically fail over along `failoverOrder` instead of failing the task immediately.
- **Sandbox execution timeout in `scripts/benchmark.mjs`**: Candidate test invocations now execute inside `vm.runInContext(..., { timeout })` so infinite-loop submissions terminate cleanly within the timeout budget.

## [0.29.0] — 2026-12-03

### Added
- **DeepSeek API provider (`server/providers.ts`, `server/network.ts`, `src/engine/modelRouting.ts`)**: Connect DeepSeek directly via API key or `DEEPSEEK_API_KEY` environment variable in **Connections**, with HTTPS origin allowlisting (`https://api.deepseek.com`), live model discovery (`GET /models`), OpenAI-compatible SSE chat streaming (`POST /chat/completions`) that filters `reasoning_content` while capturing `prompt_cache_hit_tokens` cache-read usage, HTTP `402` balance error guidance, and complexity tier routing (`deepseek-reasoner`/`r1` as complex, `deepseek-chat` as standard).
- **Tests & documentation**: Added `tests/unit/deepseek.test.ts`, DeepSeek allowlist tests in `tests/unit/network.test.ts`, a Playwright connection-wizard E2E test in `tests/e2e/audit-hardening.spec.ts`, and updated `docs/man/agent-hq.1`, `README.md`, and `site/index.html`.

### Fixed
- **Immediate run-journal cleanup on run completion (`src/engine/runJournal.ts`)**: Live runs now cancel any pending debounced write and clear the server run journal immediately upon reaching a terminal state (`completed`, `failed`, or non-interrupted `cancelled`), preventing stale mid-run snapshots from falsely restoring as interrupted runs on next launch.
- **Workspace Changes drawer auto-open behavior (`src/components/workspace/WorkspaceView.tsx`)**: Preserved auto-open state across view switches and guarded against auto-opening the right-hand Changes workbench for restored interrupted runs or on compact viewports (`< 760px`) where it would obscure the chat composer.

## [0.28.1] — 2026-12-03

### Fixed
- **Collision-free Office speech bubbles & name pills (`src/components/agents/office/bubbleLayout.ts`, `AgentOffice`)**: Added a deterministic 2D solver with real DOM `offsetWidth`/`offsetHeight` measurement feedback and `ResizeObserver` updates so adjacent agents working simultaneously never overlap speech bubbles (`>= 10px` separation), avatars, name pills, or room labels; draws colored SVG leader lines and compact agent badges when a bubble moves aside, supports `dir="auto"` wrapping, and caps same-row name pill widths by neighbor spacing (`computePillMaxWidths`).
- **Tests**: Added 6 unit tests in `tests/unit/officeBubbleLayout.test.ts` (side-by-side desks, 3-desk QA row, 8-seat Incubator Pod, 18-agent crowd stress test, priority selection, and pill width bounds) plus a 4-worker parallel Office Playwright E2E test in `tests/e2e/audit-hardening.spec.ts`.

## [0.28.0] — 2026-12-03

### Added
- **Embedded bilingual & developer typography (`Settings → Appearance`)**: Bundled offline-ready `IBM Plex Sans Arabic` (default bilingual AR/EN UI font) and `JetBrains Mono` (default code & terminal font) via `@fontsource`, with live independent scaling for application UI (`11px`–`18px`) and terminal/code views (`10px`–`22px`), pre-paint hydration (`public/theme-init.js`), live integrated `xterm.js` & editor font syncing, and an `"Appearance & Fonts"` command palette shortcut.
- **System font discovery & 1-click Nerd Fonts installer with App vs System scope**: Cross-platform OS font discovery (`fc-list`, macOS font directories, Windows registry) and 8 curated `v3.5.1` Nerd Font packs (`GET/POST/DELETE /api/fonts*`), supporting installation either isolated to **Agent HQ only** (`~/.config/agent-hq/fonts/`) or for **System (all apps)** in the user's OS fonts folder without admin/sudo (`~/.local/share/fonts/agent-hq/` + `fc-cache`, `~/Library/Fonts/AgentHQ/`, `%LOCALAPPDATA%\Microsoft\Windows\Fonts\` + `HKCU` registry), automatic `On system` detection with direct activation, zero-network `Add to system` promotion, and clean dual-scope uninstall.
- **Expanded tests**: Added `tests/unit/fonts.test.ts` and `tests/unit/settingsScrollSpy.test.ts`, and expanded `tests/e2e/audit-hardening.spec.ts` covering typography scaling, Nerd Fonts App/System installation scopes, 30-model 2D scrollable tables, and Settings ScrollSpy behavior.

### Improved
- **Borderless chat composer dock**: Removed the horizontal separator line and shaded bottom band above the main floating orchestrator composer for a cleaner Chat-first layout.
- **Bounded 2D scrollable model tables**: Added `.ahq-scroll` thin custom 2D scrollbars, sticky `<thead>` headers, keyboard-focusable scrollable regions (`tabIndex={0}`, `role="region"`), live search filtering, model counts, and removed the 40-row ranking cap across `Settings → Models and routing` (`Model ranking`, `Recent decisions`, provider quotas) and `Connections → Models`.

### Fixed
- **Progressive Reading-Line Settings ScrollSpy (`src/components/settings/scrollSpy.ts`, `SettingsView`)**: Replaced the abrupt bottom-jump threshold with a progressive reading-line tracker, exact-aligned sidebar click targets, smooth-scroll anti-flicker locking, `ResizeObserver` layout sync, `tabIndex={-1}` section focusability, and brief card spotlight highlights so short bottom sections (`QA verification`, `Notifications`, `Data`, `Keyboard shortcuts`) are visited cleanly and stay highlighted when clicked.

## [0.27.1] — 2026-12-03

### Improved
- **Auto-growing chat composer**: The orchestrator prompt box now expands smoothly with multi-line input up to a viewport-safe ceiling (`min(220px, 32vh)` in Chat layout, `min(168px, 26vh)` in compact Code layout), transitions into clean internal vertical scrolling with accessible thin scrollbars, shrinks back on clear/send, keeps the message list pinned above the growing composer, and supports automatic `dir="auto"` text direction.
- **Tests**: Added Playwright E2E coverage in `tests/e2e/audit-hardening.spec.ts` verifying composer growth, scroll capping, completion popover positioning above expanded input, reset-on-clear, and compact Code-layout sizing.

## [0.27.0] — 2026-12-03

### Added
- **Chat-first workspace workbench**: Orchestrator chat leads as the main view while Code, Files, Diffs, Terminal, Commands, Logs, Problems, and Changes open in a collapsible, resizable right-hand workbench (`workbenchRatio` / custom Splitter support) alongside a `Code` layout toggle.
- **Persistent composer state across layout switches**: Unsent prompt drafts and attached workspace files survive switches between `Chat` and `Code` layouts and across project reloads via `useAgentStore`.
- **Keyboard shortcuts & deterministic section navigation**: Added `Alt+1` through `Alt+6` view shortcuts, `"Focus orchestrator chat"` command palette action, `Ctrl/Cmd+L` cross-view terminal focus via `requestFocus()`, and deterministic `Growth` -> `Settings` (`Modular packs`) jump.
- **Expanded test suites**: Added `tests/unit/layoutAndWorkspaceStore.test.ts`, `tests/unit/terminalAndProgressStores.test.ts`, `tests/unit/orchestratorEdgeCases.test.ts`, `tests/unit/diffParser.test.ts`, `tests/unit/auditHardeningBackend.test.ts`, `tests/unit/auditHardeningEngine.test.ts`, and `tests/e2e/audit-hardening.spec.ts`.

### Fixed
- **Scroll & viewport containment**: Replaced all `scrollIntoView` calls in `src/` with container-local scrolling (`scrollItemIntoContainer`), tightened `Dialog` and `Select` max-heights on short viewports, fixed horizontal overflow and `OverflowTooltip` wheel interference, and boosted `--fg-subtle` contrast in dark/light themes.
- **UI accessibility & stacking**: Added `aria-activedescendant`, global `Escape` handling, and dismiss-only focus restoration in `CommandPalette` and `Dialog`; fixed `PlanCard` pluralization, `CodeView` / `DiffView` scrollbars, `Markdown` file link normalization (`./`, `\`, `#L`, `:line:col`, bolded inline paths), and `WorkspaceView` project-switch panel reset.
- **Orchestrator & store resilience**: Gate Magpie routing groups in `liveOrchestrator` to sessions that configure Magpie models, preserve `extractJson` error reporting in `parseLessons`, and synchronize initial theme persistence on hydration.

### Security & Backend Hardening
- Hardened backend/Electron path containment, PTY/command execution safeguards, OpenAPI/API input validation (`422`, `429`, `501`, `502` responses documented), standalone request size/header handling, and storage persistence integrity.

## [0.26.1] — 2026-12-02

### Fixed
- **Settings & App Shell scroll containment**: Locked `html, body, #root` with `overflow: clip` and tightened app shell `overflow-hidden`/`min-h-0` containment so navigating Settings sections never shifts `TitleBar`, `Sidebar`, `Settings` header, or `StatusBar` out of the viewport; replaced `scrollIntoView()` jumps in `SettingsView`, `GrowthView`, and `ProgressBoard` with container-scoped `scrollTo`, added scroll-spy active section tracking in Settings, and fixed singular/plural count badges in **Settings → Modular packs**.
- **Website visual polish**: Fixed unintended horizontal scroll-edge mask fading on non-overflowing tab lists (`Headless CLI`) and replaced the clipped `MIT LICENSED` watermark with an inline `MIT License` pill.

### Changed
- **Redesigned & modularized showcase website (`https://orcalinux.github.io/agent-hq/`)**: Split styles and scripts into modular cascade-layered CSS (`site/styles/*.css`) and ES modules (`site/scripts/*.js`) with zero-dependency static bundling, synchronized Light/Dark theming, 7-screen interactive Studio Tour, Persistent Progress & Modular Packs Bento Grid, and 4-tab Developer Workbench.

## [0.26.0] — 2026-12-02

### Added
- **Persistent progress ledger (`Tasks → Progress`)**: Project-local durable goal tracking stored atomically in `.agent-hq/progress/goals.json` and auto-rendered to `.agent-hq/progress/PROGRESS.md` with an opt-in **Keep local (`.gitignore`)** toggle. Survives app restarts, `/clear`, quota pauses, and model switches, and promotes checklist items to `verified` only on passing checks (`exitCode: 0` / `qaVerdict: 'approve'`) or explicit manual sign-off. Includes `/progress`, `/checkpoint <note>`, `/continue [direction]`, headless `agent-hq run --goal <id> --continue`, 7 `/api/progress*` endpoints, and 3 MCP tools (`agent_hq_progress_get`, `agent_hq_progress_upsert`, `agent_hq_progress_checkpoint`).
- **Modular plug-and-play packs (`Settings → Modular packs`)**: Starts completely clean with zero pre-installed packs so teams can train agents from scratch, or inspect curated MIT starter packs and external `.agenthq-pack.json` bundles and cherry-pick individual agents, memory lessons, custom `/slash` commands, and goal blueprints before installing. Tracks `sourcePackId` provenance for clean one-click uninstall without touching manually created items, and exports user-trained setups cleanly with zero API keys or private paths.
- **Headless CLI runner, MCP stdio server, and OpenAPI 3.1**: Added `agent-hq run "<prompt>"` (`--mode ask|plan|build`, `--verify`, `--apply`, `--worktree`, `--goal`, `--continue`, `--json`), built-in zero-dependency JSON-RPC 2.0 MCP server (`agent-hq --mcp`, 15 tools), standalone `agent-hq --serve`, and live OpenAPI 3.1 specification at `GET /api/openapi.json` covering all 62 loopback HTTP/SSE endpoints.
- **Unix manual pages & developer docs**: Added `agent-hq(1)`, `agent-hq-config(5)`, and `agent-hq-api(7)` accessible via `--man [cli|config|api]`, installed into `/usr/share/man` by `.deb`/`.rpm` packages, plus `docs/cli-and-api.md` and synchronized product website highlights.
- **Per-agent monthly budgets & telemetry exports**: Added `monthlyCostPerAgentUSD` calendar-month spend caps, `RunRecord.agentSpend` attribution, and formula-safe CSV/JSON cost/usage exports from **Reports**.

### Fixed
- **Release packaging & dependency security**: Enforced `.deb` and `.rpm` content verification (`scripts/verify-linux-package.mjs`) in release CI builds (confirming embedded `man` pages and runtime files), and resolved transitive `cross-spawn`, `tar`, and `ws` dependency advisories across both the root workspace and `demo/` Remotion lockfile (`0 vulnerabilities`).

## [0.25.2] — 2026-11-28

### Fixed
- Linux `.deb` and `.rpm` in-app updates, **Install in terminal**, external workspace terminals, and post-update app relaunches now run through `systemd-run --user` when available so `pkexec` and `sudo` are not blocked by Chromium/AppArmor `NoNewPrivs: 1` (`pkexec must be setuid root`, exit code 127).
- Linux installer error messages now include stderr details on exit code 127, and single-instance locks release cleanly before post-update relaunch.

## [0.25.1] — 2026-11-27

### Added
- **User-defined custom slash commands with templates**: Create, edit, and delete reusable `/command` templates in **Settings → Chat commands** with `/` autocomplete, `/help` listing, optional `Ask`/`Plan`/`Build` mode switch, single-pass template expansion (`{{input}}`, `$ARGUMENTS`, positional `$1`–`$9`, `{{file}}`, `{{project}}`), and reserved built-in command protection.

### Fixed
- Retried temporary directory cleanup after PTY teardown on Windows (`tests/unit/stress.test.ts`) so Windows release builds do not fail with `EBUSY`.
- Eliminated duplicate user chat bubbles when slash commands forward prompts, and replaced in-page `location.reload()` with awaited Playwright reloads in desktop recovery tests.

## [0.25.0] — 2026-11-27

### Added
- **Chat commands and task mentions**: `/model` inspects or switches Sovereign's or any `@agent`'s model with connected-model fuzzy matching and autocomplete; `/btw` asks a quick side question without mutating Sovereign's main conversation history; `/consult @Agent` sends a single-turn specialist question backed by read-only `project-call` inspection; `#task` mentions complete active mission tasks and expand structured task metadata (`title`, `status`, `description`, `qaFeedback`, `error`) into prompts.
- **Persistent monthly budgets & quota auto-resume**: Calendar-month spend and token caps in **Settings → Run limits** persist across runs with 80% alerts and 100% stops. Quota-paused runs support an opt-in automatic countdown scheduler that resumes once a provider's reset window arrives.
- **Per-worker Git worktree verification**: `POST /api/workers/verify` runs allow-listed checks inside each task's isolated Git worktree and gives coding tasks one bounded self-repair turn when failures land inside their own changed files before integration.
- **Targeted QA rework & multi-stack comparison harnesses**: Targeted rework limits QA rejection loops to failing tasks, `runModifiedTests` keeps agent-modified test files verified alongside new tests during integration repair, and multi-competitor harnesses (`compare-agent-teams.mjs`, `compare-metagpt.mjs`, `compare-openhands.mjs`, `compare-paperclip.mjs`) document Tier 3 Python (`tabsplit`) and held-out TypeScript/Node (`pulsequeue`) benchmark results.

### Fixed
- Tightened `runQa` specification-boundary rules and `project-call` read-only guidance, compacted bulky tool transcripts and repeated file reads, and added cross-platform Windows `npm`/`npx` CLI resolution (`resolveSpawnTarget`) plus `core.autocrlf=false` and `realpathSync.native` handling for worktree verification.
- Hardened workspace security allow-list flags, atomic lesson persistence, failover reset-time parsing, scheduler transitive dependency blocking, and terminal SSE stream close checks.

## [0.24.8] — 2026-11-24

### Fixed
- Desktop settings, chats, run history and unfinished work no longer appear missing when another local process occupies the app's usual port. The desktop keeps an atomic, profile-scoped backup of its saved stores and restores the latest values when the local origin changes, including when returning to an older port. Existing browser storage migrates when opened; intentional resets remain resets. Web browser storage is unchanged.

### Added
- Real desktop benchmark attempts can be deliberately stopped after a completed task and resumed from a copied profile into separate evidence. The driver checks preserved outputs and pinned settings before resuming; the original stopped attempt stays intact. A bare Claude Code runner records independent task output, wall time and sampled process-tree memory.

## [0.24.7] — 2026-11-24

### Fixed
- Claude's “hit your 5-hour limit” and Codex's usage-limit responses pause a run when no other connected provider is available. Finished tasks, file proposals and work awaiting QA are kept. Dependent tasks stay pending, and a quota pause does not trigger reflection calls, QA rejection or a failed model score.
- Provider cooldowns survive restarting the app. Known reset times, including named time zones and relative durations, appear in Workspace and Tasks. Resume before reset makes no model calls unless another provider is available. If no reset time was supplied, the app labels its 30-minute retry estimate.
- Linux updates offer **Install in terminal** after administrator authentication fails. The app waits for the installer's exit status before restarting; launching a terminal alone is not success. Failed authentication no longer incorrectly states that no polkit agent is running. Automatic restart requests are cleared on an install attempt to prevent repeated administrator prompts after failure.
- A Debian install retries the downloaded package after dependency repair, so a successful dependency repair alone cannot be mistaken for a successful update.

## [0.24.6] — 2026-11-24

### Fixed
- Newly hired specialists obey forced setup and locked level models even when complexity routing is off. A planner could previously assign a new specialist a different model while the existing roster remained pinned, bypassing the user's setup.

## [0.24.5] — 2026-11-24

### Fixed
- QA now reviews one final version of each changed file, with the most recently changed files first. Previously every task's version of a file was listed in order, and the size limit cut off the end of that list, which is where rework lands. QA could then review pre-fix code and re-report a defect that had already been fixed. Files left out for space are now named, so QA reads them with project-call. Task reports are marked as possibly superseded.
- Tests created by the team during a run are no longer treated as protected project tests. The integrator, QA and rework feedback are told which tests the run created. A wrong new test can be corrected; tests that existed before the run stay protected. Integrators used to refuse to touch a test written minutes earlier, which blocked runs whose only defect was that test.
- An integrator answer that changes no files gets another repair round with that answer as context, instead of ending integration repair at once. Asking the user is not possible during a run.
- Verification-failure rework and QA-rejection rework now have separate budgets: 3 and 2 rounds. A defect QA has not reported before earns up to two extra rework rounds before the run can fail, and a claim QA repeats is marked as repeated in the rework feedback. Previously one shared counter could fail a run on a defect the team was never asked to fix.

## [0.24.4] — 2026-11-24

### Fixed
- Choosing a chat completion with Tab, Enter or a click places the caret as soon as the inserted text renders, instead of on the next animation frame. Typing right after a completion could otherwise be put in the wrong place. For example, `/remember ` followed by `@pu` became `/remember pu@`, and the agent menu never opened.

## [0.24.3] — 2026-11-24

### Fixed
- A configured verification command now runs a baseline check before implementation. Missing test runners and disallowed commands stop the run with instructions to fix the environment and Resume. QA cannot approve a candidate whose verification could not run.
- Allowed Python test commands use a project's `.venv` or `venv` interpreter when available, including environments created after the desktop was launched. Dependencies are not installed globally or silently.
- In automatic modes, an integrator combines independent proposals for the same file before QA instead of stopping at a conflict or selecting one version and dropping the other. Original proposals and a recovery copy are retained. Invalid merge responses are retried; unresolved merges block completion.
- QA and integration repairs receive attached requirements. QA can read the current project and check exact code citations in shared or unchanged files, so passing a narrow test suite does not hide a concrete unmet requirement.
- Completion and certificates are blocked when proposed files remain unwritten.
- Exhausted repairs retain the last passing files without marking unresolved defects as a successful run. QA rework includes the offending file and code citation and requests a regression test. Certificates include final merged and repaired file contents.
- Website deployment waits for uploaded Pages artifact metadata and uses a unique artifact name for each workflow attempt, preventing missing-artifact races and duplicate artifacts after a retry.

## [0.24.2] — 2026-11-24

### Fixed
- Windows Git worktree recovery resolves short DOS paths and long paths with the native filesystem API before comparing them. The release runner uses `RUNNER~1` for its temporary folder while Git reports `runneradmin`; treating them as different folders blocked the Windows build and prevented publishing 0.24.1.

## [0.24.1] — 2026-11-24

### Fixed
- Restored desktop release publishing after Windows test failures prevented v0.24.0 from being published. Worktree recovery now compares canonical paths using platform path rules, so Windows drive-letter casing and separators do not incorrectly reject the repository root.
- PATH lookup tests now use the current Node executable and platform delimiter. The Linux package-installer responsiveness test runs on Linux, where its shell and package manager are available. Windows unit tests now run on every change as well as during releases.

## [0.24.0] — 2026-11-23

### Fixed
- Failed verification now sends the team's combined files and real command output to one integration agent for up to three edit-and-test rounds. Every model call counts toward run limits and usage. Repairs retain local recovery snapshots and are rolled back when verification still fails; a passing result still goes through QA. This addresses cross-file interface mismatches that individual task rework could miss.
- Rework uses the current proposal rather than silently restarting from the original file. It invalidates dependent tasks, and dependency order decides which proposal owns a shared file instead of whichever task happened to finish last.
- Task context follows file references in attached specifications and dependency outputs. Workers and integration repair can request project file listings and bounded, line-numbered reads, including pending dependency edits. Implementation answers without files receive one correction turn and then fail rather than allowing QA to certify an unchanged starter.
- A senior mentor's review no longer deletes a junior's files. When the mentor answered REVISE with prose and no file blocks, that reply replaced a correct implementation and the task failed with "no file deliverable", blocking every dependent task. The junior's files are now kept unless the revision supplies replacement files, and the reviewer is told it cannot run commands, so it revises only visible defects. On the real Tier 2 task with Haiku 5.5, Agent HQ went from failing (86/141) to 141/141 on the independent hidden suite, with the original tests untouched, in 586 s.
- Cached prompt tokens count toward run token limits and task totals. Prompt reports include cache reads and writes once; pricing still uses the separate cached and uncached rates.

### Added
- Optional local desktop access in Settings → Agent permissions, off by default. An installed Cua Driver can offer read-only window access or accessibility-based control after confirmation. The host uses a private driver session, serializes desktop tasks and tool calls, logs action names without typed text, and stops the driver when access is disabled or the server closes. Desktop APIs are restricted to loopback clients.
- Agents can request desktop tools through a bounded text protocol. Every model turn is included in normal usage accounting. Interrupted tasks that already attempted desktop actions require inspection and explicit Retry rather than automatic replay. This integration supports accessibility trees, not screenshots or pixel clicks; apps without accessible controls remain unsupported.
- The real desktop benchmark runner supports pinned Codex models as well as Claude, with a separate bare-Codex control runner. Codex usage now comes from structured CLI events, including cache reads counted once, instead of a text-log token estimate.

### Verification
- Real isolated-display checks cover Cua Driver reads, typing, clicking, access restrictions, shutdown and Settings layouts at 768, 1000 and 1440 pixels in both themes. They do not call a model. Coding quality is measured separately with the retained independent Tier 2 benchmark; unit tests and desktop checks are not a benchmark pass.

## [0.23.0] — 2026-11-23

### Added
- Workspace start screen with the current folder, recent projects, open-folder, new-project and clone-repository actions. Project actions open the corresponding dialog tab directly and respect active-run and fixed-folder restrictions.
- Settings → Updates now checks the installed Claude Code, Codex and Gemini CLIs against their stable npm releases. Installation methods are detected before suggesting a command; application-managed binaries are left to their host installer. Prepare opens a fresh integrated terminal with the command ready for review and Enter. Nothing is updated automatically or while a run is active.
- Each coding task attempt in a Git repository now keeps a detached worktree recovery snapshot, including the current uncommitted files and earlier proposals. Parallel tasks cannot overwrite each other's recovery copies. Find the saved path in task details, and choose Git worktrees or proposals only in Settings → Agent permissions. Snapshots remain local; Git-ignored files, dependencies and submodule contents are not copied, and the worktree is not a security sandbox. The existing verification and approval flow still controls writes to the project.

### Fixed
- Reports preserve unresolved QA concerns in run history instead of presenting a retained candidate as QA approved.
- Double-clicking a folder cannot bypass the project switch restrictions while a run is active.
- The Claude text transport now explicitly disables built-in tools and inherited MCP servers, matching the proposal-only execution contract instead of relying on a prompt to prevent direct tool calls.

## [0.22.2] — 2026-11-23

### Fixed
- Rework proposals now have unique revision IDs. Previously a revised file could reuse the ID of an already applied proposal and be skipped during apply.
- A QA rejection after passing verification must identify a proposed file, its task and an exact code excerpt. Unsupported concerns remain visible without discarding the verified files. This is an evidence gate, not proof that passing tests cover every requirement.
- Keep a persisted snapshot of the last candidate that passed verification. When rework fails or exhausts its retries, restore that candidate and run verification again before completing with unresolved QA concerns. These runs do not receive a QA approval certificate.
- Undo verification writes in reverse order, and stop if a file was edited externally. Partial writes or unresolved proposal conflicts cannot be certified by a passing verification command.

## [0.22.1] — 2026-11-23

### Fixed
- **Verification could not run Python projects.** The terminal allowlist refused `python`, and the run then told the agents their code had failed when the command had never started. A command that is refused, or whose test runner is missing (exit 127, `No module named pytest`, `command not found`, a missing npm script), now counts as "could not run": it is logged as a warning, QA is told nothing was tested, and nobody is sent back to rework for it. An import error in the project's own code is still a real failure.

- **Tasks no longer overwrite each other's edits to the same file.** Agents propose whole files, so when three tasks changed `money.py` the last proposal silently dropped the other two tasks' additions, and the project failed to import. Tasks that name the same file now run one after another, and a later task is shown the latest *proposed* version of the file instead of the stale one on disk. Reference files (the attachments, Markdown and text) don't count, so they don't slow tasks down. Found by the benchmark: the verification output pointed at `cannot import name 'convert_cents'`.

### Added
- Test runners on the terminal allowlist: `python -m pytest`, `python -m unittest` (and `python3`), `pytest`, `cargo test|check` and `go test|vet|build`. `python` is allowed only with `-m pytest` or `-m unittest`, so it is not a general interpreter. Arguments must still stay inside the project.

## [0.22.0] — 2026-11-23

### Fixed
- **Verification now tests the team's work, not the old code.** The optional verification command (Settings) used to run before any proposed change was written, so a pass meant nothing and a failure couldn't be traced to the agents. In an auto-apply mode the changes are now written first, the command runs on them, and a failure is undone and sent back as rework. Found by running Agent HQ on a benchmark task: QA reviewed text only, and the run ended with no files changed.
- In manual approval nothing is written until you approve, so the command can't run on the new code. Agent HQ now says so in the activity log instead of silently testing the old files.

### Changed
- **Real test output drives rework.** When verification fails, the end of its output goes to the tasks whose files it names (or to every task that proposed a change when it names none). QA also sees the result of a passing verification, and a QA rejection undoes the changes that were written for the test.
- Rework rounds raised from 1 to 2, because a round now starts from a concrete failure instead of a model's opinion.

### Tests
- Unit tests for choosing which tasks a failing command points at, for recognising a missing test runner, and for the same-file scheduling rule.

## [0.21.0] — 2026-11-23

### Added
- **Clone a repository from the project dialog.** A new "Clone repo" tab takes an https or ssh address, or `owner/repo` for GitHub, and a destination folder, then clones and opens the project. Local paths, `file://`, `ext::`, `git://` and plain `http://` addresses are refused, as is anything that looks like a git option. An existing folder is never overwritten and a failed clone leaves nothing behind.
- **Git and GitHub detection.** The Changes tab now shows the branch, whether it is ahead of or behind its upstream, the GitHub repository (linked), and the last commit. It warns when there is no remote, the branch is not pushed, the repository has no commits, or the GitHub CLI is missing or not signed in. The status bar shows ahead/behind counts.
- Unit tests for remote parsing, clone address validation, repository details (including detached HEAD and empty repositories) and the summary text.

## [0.20.0] — 2026-11-23

### Changed
- **A new product website.** Rebuilt the GitHub Pages site with a larger editorial introduction, an animated illustration of agent delegation, an interactive tour of real Workspace, Tasks, Office and Growth screens, a four-step workflow, and clear explanations of permissions and project memory.
- **Downloads for your system.** Separate Linux packages, Apple silicon and Intel macOS installers, and Windows downloads resolve against the latest published GitHub release. Missing builds or failed lookups fall back to the release page. Checksums and setup instructions stay close to the downloads.

### Added
- Keyboard navigation for the product tour, an expandable screenshot viewer, a mobile navigation menu, accessible FAQ disclosures, and motion pause and reduced-motion support. The site uses no additional runtime dependencies, cookies or analytics.
- A website regression suite covering eight viewport sizes, keyboard interactions, release asset resolution, unavailable release data, reduced motion and browsing without JavaScript. Run it with `npm run test:site`; see `docs/website.md`.

## [0.19.2] — 2026-11-23

### Changed
- Removed the Magpie design-inspiration entry from About → Credits. The existing technology credits remain.

## [0.19.1] — 2026-11-23

### Fixed
- **Restart to update did nothing on Linux.** Installing a downloaded `.deb` ran the administrator step in a way that froze the whole app while it waited for a prompt that might never appear, so the button seemed dead and opening Agent HQ again found the frozen copy. The install now runs in the background and never blocks the app, and it no longer installs silently when you quit.
- When an install does not happen (prompt cancelled, no polkit agent running, missing `pkexec`), the update dialog stays open, says why, offers **Try again**, and shows the command to run by hand with a Copy button. Agent HQ keeps running its current version.
- Opening Agent HQ again always brings up a window, even if the first one was closed.

## [0.19.0] — 2026-11-23

### Added
- **Retry with backoff.** A model call that fails with a temporary error (HTTP 500, 502, 503 or 504, a dropped connection, a timeout) is retried up to twice, after about 1 s and 2 s with random jitter, before the task fails. Each retry is logged in Activity, and pressing Stop cancels the wait immediately. Quota, rate-limit, authentication and bad-request errors are never retried; quota errors still switch to another connected provider.
- **Cost per agent limit** (Settings → Run limits). The most one agent may spend in a run. It warns at 80%, stops the run at 100% naming the agent, and leaves unfinished tasks pending for Resume. It is off by default, so existing runs behave as before, and settings saved by older versions load unchanged.

### Notes
- Both ideas come from the open-source projects in `docs/competitive-study.md` (Paperclip budgets; Maestro and Agent Teams AI retry policy). No code was copied.

## [0.18.2] — 2026-11-23

### Fixed
- **Quota left was stale.** It was read once when Settings opened and cached for 2 minutes, so Codex could show 7% left when Magpie already reported 0%. It now refreshes every 15 seconds while the panel is open and again when the window regains focus.
- Before Sovereign makes a plan, quotas are read fresh, so routing never uses an old number. A forced refresh no longer reuses an answer that was already in flight.
- When a refresh fails, the last reading stays visible but is labelled "Could not refresh · last reading …" with a warning, instead of looking current.

### Added
- The quota panel shows **Live · updated …** and a **Refresh** button. A subscription Magpie has not read for over 10 minutes gets a "stale" badge.

## [0.18.1] — 2026-11-23

### Fixed
- The attach-file popover in the chat (paperclip) stayed open until you clicked the paperclip again. It now closes on a click anywhere outside it, on **Escape** from anywhere, and when focus leaves it.

## [0.18.0] — 2026-11-23

### Added
- **Chat commands that do things.** Type `/` in the chat to pick from `/help`, `/status`, `/clear` (alias `/new`), `/ask`, `/plan`, `/build`, `/approval`, `/team`, `/stop`, `/resume`, `/open` and `/remember`. `/plan`, `/ask` and `/build` switch Sovereign's mode, and any text after them is sent in that mode, for example `/plan add a login page`.
- **Argument completion.** After `/approval`, `/team` or `/open`, the menu lists the valid options, so there is nothing to memorise. **Tab** or **Enter** inserts, **Escape** closes.
- Commands that need no model (`/help`, `/status`, `/stop`, `/clear` and the others) work even before a model is picked.

### Safety
- `/approval` can only make approvals stricter. Loosening them (to `auto` or `full`) still needs the confirmation dialog in the approval picker.

### Notes
- `docs/competitive-study.md` has a new section on what the studied open-source projects offer in chat, with the evidence kind for each finding. No code was copied.

## [0.17.0] — 2026-11-23

### Added
- Chat suggestions for supported slash commands and the current agent roster. Type `/` to discover `/remember`, or `@` to find an agent by name, title or ID. Choose with ↑/↓ and insert with Tab, Enter or a click; Escape dismisses the menu. Completing text never sends a message.
- Suggestions follow the cursor, replace only the current token and preserve the rest of the draft. Multiword and duplicate names insert unique references compatible with the memory command. Selected text, multiline editing and IME composition keep their editing behaviour.
- The themed suggestion menu appears above the composer, outside clipping containers, and repositions on resize. It includes keyboard hints and screen-reader announcements while focus stays in the message input.

## [0.16.4] — 2026-11-23

### Changed
- Number fields in Settings → Run limits no longer use the browser's basic spinner. They now have a themed stepper with − and + buttons, press-and-hold to repeat, ↑ and ↓ keys, an inline unit label, and a floor at zero. Typing is limited to numbers, values commit as you step, and screen readers still hear a spin button with its current value.

## [0.16.3] — 2026-11-23

### Fixed
- The About window on Linux and Windows showed a broken icon and empty Credits and License. It is now an in-app dialog with the Agent HQ logo, version, links, open-source credits and the full MIT license, themed like the rest of the app. The Help menu and the application menu both open it; macOS keeps its native About panel.

## [0.16.2] — 2026-11-23

Includes the themed desktop menus, immediate update checks and updater repair introduced in 0.16.0.

### Fixed
- Collect all platform installers in one publishing job instead of letting parallel builders select or create separate draft releases. Verify the full installer and updater metadata set, generate checksums for every installer and publish once after upload completes.

## [0.16.1] — 2026-11-23

### Fixed
- Windows installer builds: limit Unix file-mode assertions to Unix platforms. The encryption, persistence and run-journal tests continue running on Windows.
- Keep new releases in draft until Linux, Windows and macOS installers, updater metadata, release notes and checksums have all completed. A failed platform build no longer exposes an incomplete stable update.

## [0.16.0] — 2026-11-23

### Added
- **Check for updates whenever you want.** A permanent title-bar action and a pinned application-menu action check immediately, independently of the automatic schedule. An in-app update window shows checking, current version, errors with retry, download progress and the option to review release notes before restarting.

### Changed
- **Themed desktop menu.** File, Edit, View, Window and Help now open in a compact, scrollable panel with consistent icons, shortcut hints, focus states and the app's shared opening/closing motion. Nested menus stay within the panel instead of spilling outside narrow windows. Arrow keys, Home/End, typing to select, Escape and focus restoration are supported. Native menus and shortcuts remain available, including the macOS menu bar.
- Manual update checks from the native Help menu use the same in-app update window instead of operating-system message boxes.

### Fixed
- Load the real updater through the package's CommonJS default export. Installed builds could otherwise fail a real update check with an undefined updater even though simulated checks worked.
- Preserve focus and background modality when moving between update status and release notes. Title-bar status yields space to update and window controls at narrow widths.

## [0.15.2] — 2026-11-23

### Fixed
- Preserve the configured `localhost` hostname during provider requests so HTTPS certificate verification and IPv6-only local services keep working. The destination allowlist and redirect protection remain enforced.

## [0.15.1] — 2026-11-23

### Added
- **GitHub administration guide** ([docs/github-administration.md](docs/github-administration.md)): saved repository identity, branch rules, security settings, workflow permissions, Pages setup, read-only verification commands and maintenance/release checklists. Distinguishes API-verified settings from settings recorded in setup screenshots.
- **Security review record** ([docs/security-review.md](docs/security-review.md)): alert-by-alert fixes, test results and documented false-positive reviews.

### Security
- Upgrade Vitest and its mocker to 4.1.12, removing Tinypool, and override affected Minimatch versions used by desktop packaging with 11.0.9.
- Validate all provider and embedding HTTP destinations centrally and refuse redirects. Local services work by default; remote Ollama and Magpie origins require explicit trust through `AGENT_HQ_ALLOWED_ENDPOINTS`. Embedded URL credentials and fragments are rejected.
- Resolve provider CLI executables from the supported provider list rather than stored executable overrides. Command execution uses the allowlisted program, explicit shell-free spawning and finite timeouts bounded to 1–600 seconds.
- Quote configured shell paths literally when reopening a terminal after installation; reject inherited property names as installer IDs.
- Match release-note versions as literal text instead of inserting command-line input into a regular expression.

## [0.15.0] — 2026-11-22

### Added
- **Run limits.** Every run has hard caps per run and per agent: cost ($10), tokens (5M), wall time (90 min) and model calls (60 per agent). You get a warning at 80% and the run stops at 100% with the reason logged; stopped tasks return to pending. Models with unknown pricing count against the token cap and are never treated as free. Change the caps in **Settings → Run limits**.
- **Conflict detection.** Agents propose changes instead of writing to disk, so two agents proposing the same file are now flagged with a "conflict" badge in the Changes tab. Auto-apply skips conflicted paths and manual apply discards the rival proposals, so nothing is lost silently.
- **Diff preview.** Each proposed change shows a line diff against the file on disk with +/− counts. The Full access dialog now lists exactly what it allows.
- **Interrupted-run recovery.** If the app closes mid-run, finished tasks are kept, in-flight tasks go back to pending and the mission is marked interrupted. In Full access the run resumes automatically on start. Quitting while a run is active asks for confirmation.
- **Server-side run journal.** The active run is mirrored to a per-project file in the config folder (`runs/`, mode 0600). If browser storage is cleared or the profile is new, an unfinished run is restored from it with mid-flight tasks reset to pending. Finished or dismissed runs are not brought back. A desktop test kills the app with SIGKILL mid-run and checks that finished work and a pending approval survive the restart.
- **Benchmark harness** (`scripts/benchmark.mjs`, [docs/benchmark.md](docs/benchmark.md)): ten real coding tasks run against any OpenAI-compatible endpoint with hidden tests. First results: four Claude and Codex models passed all 80 attempts, so it is a connection smoke test, not a ranking.
- **Clean-install test** (`scripts/test-clean-install.sh`, `npm run test:install`): installs the built `.deb`/`.rpm` in a fresh Debian 13, Ubuntu 24.04 or Fedora 42 container, launches the app on a virtual display and checks that its server answers and serves the UI.
- **Project website source** (`site/`, `npm run build:site`): a static, dependency-free page with a live download button, quick start and limitations. Built locally only; it is not published anywhere yet.
- **`SECURITY.md`** and a `SHA256SUMS.txt` file published with each release so downloads can be verified.
- **API keys encrypted at rest.** Stored keys are AES-256-GCM encrypted with a random key kept in a separate `0600` file; existing plain-text configs are upgraded the next time the config is saved. This protects a config file that is copied or shared on its own. When the desktop app finds a usable system keychain, the key file is also sealed by it; otherwise it falls back to the plain key file. If a sealed key cannot be read, saving is refused instead of dropping your keys.

### Fixed
- **Clean Debian install failed to launch.** The `.deb` did not depend on the ALSA library (`libasound2`), so on a fresh Debian 13 the app could not start. The `.deb` now depends on `libasound2t64 | libasound2` and the `.rpm` on `alsa-lib`. Found by the new clean-install test.

### Changed
- Agent graph layout and narrow-window fixes from 0.14.2 are now covered by unit and end-to-end tests.

## [0.14.2] — 2026-11-22

### Fixed
- **Desktop tiling.** Lowered the minimum window size from 1024×640 to 640×360 so operating-system tiling shortcuts can place the app beside another window or above/below it. Your desktop's configured shortcuts are used; Agent HQ does not register its own tiling keys. Saved tiled sizes are preserved on restart.
- **Agent graph never overlaps cards.** A crowded tier now wraps onto extra rows instead of shrinking cards on top of each other, and the canvas grows to fit any team size. A dragged or saved card that would land on another moves to the nearest free spot, and the other cards stay put. Covered by unit tests up to 350 agents and an end-to-end check at two window sizes.
- **Narrow windows.** Below 800 px of workspace width the Code/Chat switch shows one main surface at a time instead of squeezing both, which removed a 46 px horizontal overflow at 640 px. The chat composer stays mounted so an unsent draft survives switching, and Ctrl/Cmd+L switches to Chat before focusing it. The bottom panel is capped at 55% of the height so short tiled windows keep an editor.

### Added
- **MIT license.** Added `LICENSE`, the `license` field in `package.json`, a README badge and `CONTRIBUTING.md`.
- **Competitive study** ([docs/competitive-study.md](docs/competitive-study.md)) and **[ROADMAP.md](ROADMAP.md)**: seven open-source projects reviewed from source, with what was and was not verified.
- `npm run test:tiling`: runs the real window manager on isolated 1920×1080 and 1280×800 displays with custom Ctrl+Alt tiling shortcuts, so tiling is verified with non-Super keys.

## [0.14.1] — 2026-11-22

### Fixed
- **Sharp videos.** The tutorials were captured at 1440×810 and upscaled, because Chromium's screencast ignores the page's device scale. Recordings now start Chromium at 2× and capture true 2880×1620 frames (the recorder refuses smaller ones), every video renders as a 4K master, and the 1080p file is supersampled from it at a higher bitrate. 4K versions (`*.4k.mp4`) are included.

## [0.14.0] — 2026-11-22

### Added
- **Tutorial video series.** The single walkthrough is replaced by six recorded tutorials, one per scenario: setup, manual mode (approve, apply, undo, discard), auto-apply and Full access, models and routing, a growing team (interns, mentors, lessons), and the workspace tools (explorer, editor, palette, terminal). Each is a real recording of the built app with narration, captions, a step bar, a guided camera and a visible pointer. Model replies are scripted, so making the videos uses no credit; file writes, git and the terminal are real.
- **`npm run demo -- <id>`** builds one video (`overview` or a tutorial id) instead of the whole series.

### Changed
- **Overview video.** The narrated explainer is now `00-overview.mp4`; the recorded chapter moved into the tutorials.

### Fixed
- **Files written by agents keep their final newline.** Proposed files no longer lose the last line break, so diffs stop showing "No newline at end of file" and applied files match what the agent wrote.
- **Overview team cards.** Long role descriptions stay inside the card instead of overflowing it.
- **Overview closing cards.** The three steps now have equal height.

### Security
- **No personal details in the videos.** Recordings run terminals through a neutral demo shell (no personal prompt, startup output or saved history), and each recording fails if the account's user name or host prompt is ever on screen.

## [0.13.2] — 2026-11-21

### Fixed
- **Duplicate GitHub releases.** The Linux, Windows and macOS builds could each create their own release for the same version, splitting the installers between two releases and failing the release notes step. The release is now created once before the builds start, and all installers are uploaded to it.

## [0.13.1] — 2026-11-21

### Added
- **Walkthrough video.** `npm run demo` makes a narrated, animated 1080p tour of the whole app (about 4½ minutes): connecting, role defaults, a full plan → approve → run → review, who picks each model, Models and routing, Magpie account routing, juniors and mentors, permissions and reports. It drives the real app with scripted providers, so no credit is used. Built with Playwright, edge-tts voices, Remotion and ffmpeg; see `docs/demo-video.md`.

## [0.13.0] — 2026-11-21

### Added
- **Who decides each model, made explicit.** Order: you, a locked agent, a Locked level, Sovereign (with a reason), a Preferred pin, the level's Magpie group, then Auto peers. Each task in the plan card shows a badge for who decided, and Sovereign's reason.
- **Preferred / Locked levels and Force my setup.** Pins can be a starting point Sovereign may override, or locked; Force locks everything.
- **Always this model** per agent (Agents → agent → How this model is used).
- **Magpie account routing** (off by default): managed `agenthq-simple|standard|complex` groups created through the Magpie CLI, weighted by score, with usage, pace, rotate and weight balancing.
- **Quota-aware routing** that avoids a subscription with less than 10% left while another has room, plus quota cards in Settings.
- **Recent model decisions** table, and learning credited to the model that really served the request.
- **In-app guide** explaining the order of decision and the manual setup.

### Changed
- Ranking and update checks ignore the managed `agenthq` groups.

### Verification
- Unit tests for the decision order, Magpie groups and the CLI command builder; browser tests for badges, Force, locked agent, Magpie sync/remove and the decisions table.

## [0.12.0] — 2026-11-21

### Fixed
- **GPT models were read as "unknown".** Names such as GPT-6.1-Sol, Astra, Terra and Luna were not understood, so every GPT scored the same and Claude always won. Tier names are now understood (Astra and Sol large, Terra mid, Luna small), and a model the name does not explain is sized by its price, borrowed from the same model's Magpie listing.

### Added
- **Fair ranking across vendors.** One scale for every provider, with points lost for older versions and no vendor favoured.
- **Equally good models take turns.** Peers within 2 points (for example Claude Opus 5.5 and GPT-6.1-Sol) share a level's tasks.
- **Learning from real results.** QA approvals and rejections, mentor revisions and task errors adjust a model's score once it has 3 results.
- **Ranking table** in Settings → Models and routing, with level filters, an "In use" badge, backups for Magpie duplicates, why each model scored as it did, and **Reset learned results**.
- **In-app explanation** that model choice is dynamic per task, with a short guide to choosing models by hand, plus a hint in the plan card.

### Changed
- Magpie copies of a model you also have directly are backups, and the "configured default" alias is left out of the ranking.

### Verification
- Unit tests for GPT name reading, price-based sizing, alias and duplicate handling, peer alternation, pins and learning; browser tests for the explanation panel and ranking table.

## [0.11.0] — 2026-11-21

### Changed
- **Routing uses every connected provider by default.** Settings → Models and routing now defaults to **All connected providers**: each level (simple, standard, complex) gets the strongest model of that level across Claude Code, Codex, Gemini, Ollama, Magpie and API keys. One provider still works on its own. *Only Sovereign's provider* remains an option; the 0.10.0 default is switched once, and a choice you made yourself is kept.
- Models are ranked by family and strength across providers (Opus and Fable, GPT-5 and Gemini Pro for complex work; Sonnet for standard; Haiku, mini and Flash for simple; local models below hosted ones; unknown families as standard). Within a family the newest version wins, and a subscription or local model wins over a per-token API key for the same model.
- Sovereign's model list is sorted strongest first with provider, level and strength, and Sovereign may set another provider's model on a task when it fits better.
- **Failover by level:** when a provider runs out of credit, a task moves to the best model of the same level on another provider.
- The Auto choice in Settings shows which provider it comes from.

### Verification
- Unit tests for cross-provider ranking, local and unknown models, subscription preference and same-level failover; browser tests for a plan mixing providers, the new default, and the one-time switch from the 0.10.0 default.

## [0.10.0] — 2026-11-21

### Added
- **One subscription for the whole team.** Settings → Models and routing → *Models agents may use*: **Sovereign's provider only** (default) keeps every agent on the provider Sovereign runs on, so signing in to Claude Code alone is enough. *Any connected provider* restores the old behaviour.
- **A model per task, by complexity.** Sovereign rates each task simple, standard or complex, and the task runs on the model for that level (Haiku, Sonnet and Opus with Claude), whichever agent does it. The plan card has a complexity picker per task, which re-picks the model; model pickers only offer models in scope. Pin a model for any level in Settings, or leave it on Auto.
- **Model update check for every provider.** Agent HQ re-reads the model lists of all connected providers on startup when due and every 1, 6 (default) or 24 hours, or on **Check now**. No prompt is sent (new `POST /api/models/rescan`). New and removed models are logged, listed in Settings and announced by a desktop notification, and Auto levels move to the newest model of their family.

### Changed
- Model suggestions are version-aware: the newest model of a family wins whatever order a provider lists them in, and release dates in ids are ignored.
- New agents Sovereign creates without a model get the model for their level (juniors simple, architects and QA complex, others standard).

### Verification
- Unit tests for tiers, versions, scope (including the CLI default alias), task routing, plan parsing, the model diff and the check interval; browser tests for a Claude-only plan routed by complexity and for pinning tiers and picking up a newly released model.

## [0.9.0] — 2026-11-21

### Added
- **Tasks running at once is now a setting.** Settings → Team building → *Tasks running at once*: 1, 2, 3 (default), 5, 8 or **No limit**. With no limit every task whose dependencies are done starts immediately. One agent still never works on two tasks at once, and the choice is saved.

### Verification
- Unit tests for the setting and the scheduler with and without a limit; the browser Settings test changes it.

## [0.8.0] — 2026-11-21

### Added
- **N+1 mentors for juniors.** Every junior has a direct manager: a senior, or Sovereign. Onboarding suggests the best match for the specialty (shared words, same role, and the senior with the fewest juniors), and you can change the **Mentor** at any time in the agent's Internship card.
- **Mentors card.** A senior with juniors lists them in their details; click one to open it.
- **Sovereign builds the team by itself.** In a plan, Sovereign decides how many agents the work needs, their names, an exact model for each, and which are juniors with which mentor. Nothing needs to be edited by hand, and new agents stay on the team after the run.
- **No caps.** The 4-agent and 20-task limits on a plan are gone. Seniors are created before their juniors so every mentor exists.
- **Settings → Team building.** Choose **Sovereign, automatically** (default) or **Only my agents**.
- The plan card shows a junior badge and who it reports to (N+1 review).

### Changed
- Removing a senior moves their juniors to the best remaining mentor and logs each move.
- Sovereign's roster shows who each junior reports to and who each senior mentors.

### Verification
- Unit tests for mentor candidates, suggestion and model picking; browser tests for onboarding with a suggested mentor, changing a mentor, Settings, and a Sovereign plan that adds a senior with a junior under it.

## [0.7.0] — 2026-11-20

### Added
- **Growth page** (Insights → Growth, `Alt+6`) to follow how each agent specializes on the project. Every agent has a card with its level (Newcomer, Learning, Practiced, Skilled, Expert) and progress to the next, focus areas drawn from its lessons, lessons, confirmations, prompt uses and finished tasks with the success rate, the mix of lesson kinds, lessons per week over 8 weeks, how much came from reviews or from you, and its latest lesson.
- Team totals, a team learning chart and a feed of the newest lessons. Sort agents by experience, recent learning or name; **Open memory** jumps to the agent's Memory panel.
- The desktop tray's quick status shows how many lessons the team has learned, this week's count and the most experienced agent, and opens Growth.
- Reports → Learning links to Growth. Growth is also in the View menu, the command palette and `agenthq://` links.

### Verification
- Unit tests for lesson weighting, levels, focus areas, weekly buckets, per-agent growth and the tray summary; browser tests for the Growth page, sorting, the shortcut, opening memory and the empty state; Growth added to the layout audit at every window width.

## [0.6.0] — 2026-11-20

### Added
- **Agent memory.** Every project now has a long-term memory at `.agent-hq/memory/lessons.json`: plain JSON of short lessons (convention, pitfall, decision, preference, fact), each for one agent or the whole team.
- **Teach agents.** `/remember [@Agent] text` in chat, plus a Memory panel in each agent's details with a Teach form, search, pin, edit and delete.
- **Agents learn on their own.** Mentor revisions, QA rejections and failed verification are journaled, and after each run Sovereign saves up to 6 reflected lessons. Near-duplicates reinforce an existing lesson. The activity log shows what was learned.
- **Lessons are used.** Tasks, mentor reviews, QA and Sovereign chat receive pinned and relevant lessons within a fixed character budget.
- **Search by meaning.** Keyword (BM25) search is always on. With Ollama running, an embedding model (`nomic-embed-text` preferred) adds meaning search, fused with keywords. Settings → Memory and learning can install the model with progress, rebuild the index, or turn it off.
- **Learning mode** setting: every run (default), only from feedback, or off.

### Safety
- Memory paths are confined to the project, including through symlinks. Agents cannot overwrite `.agent-hq/` through file blocks; the attempt is dropped with a warning. A malformed memory file is reported and never overwritten.

### Verification
- Unit tests for storage, merging, search ranking, the meaning-match filter, prompt budgeting, Ollama embeddings and the learning loop; browser tests for the full teach, learn and reuse loop, the settings install flow and layout at every window width.

## [0.5.4] — 2026-11-20

### Fixed
- Claude model pickers now list exact names and versions from Claude Code's account-specific local catalog, following the discovery approach in Magpie's open-source implementation.
- Removed aliases and automatic entries from model choices, model tables, model counts, new role assignments and orchestration suggestions. Choices pass explicit model IDs to Claude Code.
- Previously saved assignments migrate to exact IDs when their model is known. Unknown old assignments ask for an exact model instead of guessing a version.
- Catalog discovery matches the signed-in account, supports older model caches, respects explicit access denials and requires no model-generation call.

### Added
- Claude models show prices automatically, read from the API rate card Claude Code caches for the signed-in account, as Magpie does. The Models table shows input, output and cache rates and the long-prompt tier where one applies.
- Cost estimates count Claude cache reads and 5-minute and 1-hour cache writes at their own rates. The whole call is priced at the long-prompt tier once the full prompt crosses it.
- Reports and agent details label Claude Code subscription usage as valued at API rates, not a bill. Invalid, zero or missing rates are skipped, so those models stay unpriced.

### Verification
- Added account isolation, cache format, denied-model and malformed-cache tests.
- Added rate-card parsing, malformed-rate, cache-token and tiered cost tests, plus browser checks for the pricing column and the Reports cost note.
- Updated the browser regression to check exact-only choices, assignment migration, explicit execution IDs, persistence and model counts.

## [0.5.3] — 2026-11-20

### Fixed
- Claude CLI assignments now show the actual model IDs reported during verification or execution instead of the generic "Claude Code (CLI default model)" label.
- Automatic selections and aliases show their last used model without changing existing assignments. Exact reported IDs also become selectable in the model pickers.
- Model identity updates propagate immediately to agent and role labels, survive restarts, and stay scoped to the project where they were observed. Unverified aliases never claim a guessed version.

### Verification
- Added coverage for CLI response parsing, verification, exact model arguments, persistence, independent aliases, multiple reported models and workspace isolation.
- Added a browser regression for updated agent labels and model choices after a response.

## [0.5.2] — 2026-11-20

### Fixed
- The integrated terminal no longer takes keyboard focus away from the editor, file search or another field when it finishes starting a moment after the page loads. It still focuses itself when you open it, switch terminal tabs, or create a new terminal.

### Verification
- Added a regression test that delays terminal startup and checks that focus stays where the user was typing.
- CI now runs the desktop tests under a window manager so the window buttons are exercised the way they behave on a real Linux desktop, and the terminal exit test no longer depends on the previous command's status.

## [0.5.1] — 2026-11-20

### Fixed
- The "Live communication" panel header in the agent graph and office views no longer wraps when the side panel is narrow or fonts render wider; its title and subtitle now truncate with an ellipsis like the rest of the app. This was the one layout check failing in CI since 0.4.3, so the CI workflow is green again.

## [0.5.0] — 2026-11-20

### Changed
- Shared motion timings across buttons, icon buttons, text fields, tabs, navigation, dialogs, dropdowns and details panels, informed by a comparison with Magpie's open-source UI.
- Tab and sidebar selections now slide between items and refit immediately when the window or their contents resize.
- Dialogs fade their scrim independently from the surface. Dialogs, dropdowns and details panels remain mounted briefly to finish closing; reopening interrupts the exit.
- Sidebar labels fade during collapse without stretching, and controls give restrained press feedback. Existing colors, typography and content remain unchanged.
- Reduced motion disables positional movement and closes overlays immediately. Dialog focus trapping and background inertness remain active until the overlay is removed.

### Verification
- Added interaction checks for selection alignment at 880, 1280 and 1920 px, repeated sidebar toggles, overlay keyboard behavior, focus restoration, reduced motion and interrupted dropdown closing.
- Documented the source comparison and shared motion conventions in `docs/ui-motion.md`.

## [0.4.3] — 2026-11-20

### Fixed
- **Window buttons on Linux now match the app.** Minimize, maximize/restore and close are drawn inside the title bar, so its bottom line runs the full width instead of breaking under the system buttons. They follow the light and dark theme, ease in on hover, and Close turns red.

### Tested
- A desktop test checks the buttons sit inside the title bar and that minimize, maximize, restore and close work.

## [0.4.2] — 2026-11-20

### Fixed
- **Table columns no longer run into each other.** In narrow windows the first column of the Reports tables (run title, agent name and title, model) could shrink below its text, and the text spilled over the Calls and Input columns. Every flexible table column (Reports, Agents, Providers, Local tools, Models and Role defaults) now keeps a readable minimum width. When a table doesn't fit, it scrolls inside its card instead of overlapping.
- Reports tables keep their first column pinned while you scroll sideways, so each row keeps its name.
- In Usage by agent, the agent's name stays whole and its title is shortened first.

### Tested
- The layout audit now flags content that is wider than its table cell, the check that would have caught this bug. It also runs at 880 px for window managers that ignore the 1024 px minimum, and waits for each screen to finish loading before measuring.

## [0.4.1] — 2026-11-20

### Changed
- **Responsive text everywhere**: single-line labels (tabs, sidebar and settings navigation, buttons, badges, breadcrumbs, table headers and cells, card titles, dropdowns, toolbars, dialogs and the tray panel) stay on one line and end in an ellipsis when the window is too narrow. They show in full again as soon as there is room.
- **Overflow tooltip**: hovering or keyboard-focusing cut-off text shows the full text after a short delay. It only appears when text is actually cut off, never gets clipped by its container, can be selected, and closes on Escape, scroll or click.
- Workspace panes fit the window: the chat narrows first, then the explorer, so the editor keeps at least 320 px. Your saved widths come back when the window grows.
- Tables on Agents, Connections, Models and Tasks hide their lowest-priority columns in narrow windows instead of scrolling the page. The data stays available in each detail panel.
- The task board, tab strips and window title bar no longer force a minimum width or overlap at 1024 px.

### Tested
- New layout audit of 20 screens and dialogs at 1024, 1280 and 1920 px, with normal and artificially widened text. It checks for wrapped labels, text that spills or is cut off without an ellipsis, and page-level horizontal scroll.
- Tooltip tests (only when cut off, keyboard focus, Escape, inside the window) and a live-resize test that confirms truncation follows the window without a reload.

## [0.4.0] — 2026-11-20

### Added
- **Tray quick status**: clicking the system tray icon opens a compact panel with Overview, Agents and Activity tabs.
- Live project and run status, task progress, pending changes to review, provider counts, measured tokens and estimated cost.
- Agent status and models, recent activity and errors, and direct shortcuts to agent configuration, Workspace, Tasks, Connections and Settings.
- A downloaded update appears in the panel and opens its release notes in the main window before installation.
- **View → Quick status**, also available with Ctrl+Shift+Space (Cmd+Shift+Space on macOS).

### Changed
- Closing the main window keeps Agent HQ available in the tray while idle as well as during a run. Quit exits the app.
- The popup follows the app's theme, fits within the current display, and dismisses on Escape or when focus leaves it.

### Tested
- Popup placement at screen edges, on another monitor and on small displays.
- Live updates, light and dark themes, long and Arabic text, unpriced usage, keyboard dismissal, navigation, and the popup's isolated preload API.

## [0.3.2] — 2026-11-20

### Changed
- The Agents list now uses the same inset, rounded table surface as Connections, with Settings' shared icon tile and consistent spacing and typography.
- Agent avatars, status badges and grouped model/provider and usage information make the team easier to scan.
- Added team readiness counts, search by name, role, provider or model, and an explicit Configure action for every agent.

### Tested
- Search, empty-state recovery, keyboard navigation and agent configuration in light and dark themes.
- Agents list layout at 1000px and 1440px widths and interaction in the desktop app.

## [0.3.1] — 2026-11-20

### Changed
- Agent details now share Settings' icon tiles, card surfaces, borders and typography, with a clearer avatar header and model and status badges.
- Measured usage appears in compact stat tiles, with separate sections for model selection, role instructions, prompts, history and activity.
- Editing shows an explicit Save changes and Discard bar.
- Detail panels open with a short slide transition that respects reduced motion.

### Tested
- Agent editing, discarding, saving and persistence in light and dark themes, at 1000px and 1440px widths.
- Agent detail interaction in the desktop shell.

## [0.3.0] — 2026-11-20

### Added
- **Update button** in the title bar: once a newer version is downloaded, an **↑ Update** pill appears. Its × hides it for 3 days.
- **What's new before updating**: the pill opens the release notes of every version between yours and the new one, with **Restart to update** and **Later**.
- **Updates that wait for your agents**: if agents are working, **When agents finish** restarts by itself once they are done, and the pill says **Waiting to update**.
- **What's new after an update**: the first launch of a new version shows its notes once.
- **Settings › Updates**: the version and its status, **Check now**, What's new, and options for the update button, automatic updates, how often to check (1, 6, 12 or 24 hours), automatic download (off for metered networks) and automatic restart.
- Tray menu item **Restart to update** and a system notification when an update is ready.
- GitHub release pages now show the notes from this changelog.

### Fixed
- Windows installers were missing from 0.2.0 because two terminal tests used a Linux-only folder.

## [0.2.0] — 2026-11-20

### Added
- **Desktop app** (Electron) with tray icon, notifications, `agent-hq://` deep links, auto-update, and installers: AppImage, `.deb` (Debian/Ubuntu), `.rpm` (Fedora/RHEL), Windows and macOS (Intel and Apple Silicon).
- **Custom title bar** showing the project, run status, the app menu and window controls that match the theme.
- **Integrated terminal**: a real shell (PTY) with tabs, opened in the current project folder with your own shell.
- **Magpie gateway** as a model provider, alongside Anthropic, OpenAI, Gemini, OpenRouter and Ollama.
- **Auto mode**: Ask, Auto-apply or Full access, with a confirmation step, a log of applied changes, and undo.
- **Parallel wave scheduler**: independent tasks run at the same time, and each task gets the files it needs as context.
- **Live Office view** that shows what every agent is doing.
- **Tool install helpers**: missing CLIs (gemini, ollama…) can be installed or copied in one click from Connections.
- **Open in terminal** from the workspace.
- **Type-to-filter** in the project folder picker.
- Version number and a "What's new" link in Settings.
- Unit, end-to-end and desktop test suites, with a scripted provider and a live-Ollama test.

### Changed
- **UI redesign** in a Magpie-inspired style, with a smoother sidebar and modern editor tabs.
- The theme now follows the **system theme** by default.
- **Role defaults** now use the same table layout, borders, status dots and type sizes as Providers and Local tools, with a simple progress bar for team readiness.
- **Settings** redesigned with section navigation and icon cards.
- New logo, social preview, screenshots and README.

### Fixed
- Workspace crashed when the Changes tab was open with no mission.
- Dialogs were cut off inside the sidebar instead of covering the whole window.
- Views failed to load after an update; they now recover from outdated cached files.
- Security hardening of the command runner and file access.

## [0.1.0] — 2026-11-17

First release: web UI, real provider connections, and an orchestrator that adapts when a provider runs out of credit.

[0.4.0]: https://github.com/orcalinux/agent-hq/releases/tag/v0.4.0
[0.3.2]: https://github.com/orcalinux/agent-hq/releases/tag/v0.3.2
[0.3.1]: https://github.com/orcalinux/agent-hq/releases/tag/v0.3.1
[0.3.0]: https://github.com/orcalinux/agent-hq/releases/tag/v0.3.0
[0.2.0]: https://github.com/orcalinux/agent-hq/releases/tag/v0.2.0
[0.1.0]: https://github.com/orcalinux/agent-hq/commit/ad75829
