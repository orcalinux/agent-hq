# Agent HQ Architecture

This guide documents Agent HQ's modular codebase layout, exact directory and file responsibilities, the dependency rules that keep every barrel facade cycle-free, and step-by-step contributor workflows for adding routes, LLM provider drivers, specialist domains, and Zustand slices without creating monoliths.

## 1. High-Level Architecture

Agent HQ consists of a React 19 + Zustand renderer (`src/`) paired with a local Node HTTP/SSE server (`server/`), hosted either as Vite dev middleware (`npm run dev`), as a standalone production server (`server/standalone.ts` via `npm start` or `agent-hq --serve`), or embedded inside the sandboxed Electron desktop shell (`electron/`).

The renderer never calls external model endpoints or touches the host filesystem directly. Every chat stream, worktree verification check, memory query, and git operation flows over the loopback-only `/api/*` surface (`127.0.0.1` / `::1`).

```mermaid
flowchart TD
  subgraph UI["UI Layer (src/components/ + src/store/)"]
    Views["Views & Panels (Workspace, Scalable Office, Tasks, Settings)"]
    Slices["Zustand Slices (useAgentStore -> roster, mission, chatAndActivity, settings)"]
    SideStores["Domain Stores (useMemoryStore, useProgressStore, useWorkspaceStore, useConnectionsStore)"]
    Views --> Slices
    Views --> SideStores
  end

  subgraph Engine["Orchestration Engine (src/engine/)"]
    Facade["liveOrchestrator.ts (Cycle-free public barrel facade)"]
    Orch["orchestrator/ (planning, taskRunner, qaAndMerge, modelCaller, contextBuilder, autoResume, proposedChanges, lifecycle, state)"]
    AutoL["autoLearning.ts (Bilingual signal distillation & auto-specialist creation)"]
    Pure["Pure Domain Engines (scheduler, modelRouting, failover, threeWayMerge, memory, progress)"]
    Facade --> Orch
    Orch --> AutoL
    Orch --> Pure
  end

  subgraph API["Loopback HTTP & SSE API (server/)"]
    Client["src/api/client.ts (Typed fetch & SSE reader)"]
    Middleware["server/api.ts (73-route table, loopback guard & error mapper)"]
    Routes["server/routes/ (http, workspace, providers, memoryAndProgress, terminalAndComputer)"]
    Client --> Middleware
    Middleware --> Routes
  end

  subgraph Drivers["Provider Drivers (server/providers/)"]
    ProvFacade["server/providers.ts (Barrel facade & CLI-vs-HTTP chat dispatcher)"]
    HttpDrv["httpAdapters.ts + httpTransport.ts (SSE & JSON streaming)"]
    CliDrv["cliAdapters.ts + cliDiscovery.ts (stdin-piped subprocesses & model caches)"]
    Catalog["catalog.ts + types.ts (Descriptors, pricing parsers & shared contracts)"]
    ProvFacade --> HttpDrv
    ProvFacade --> CliDrv
    HttpDrv --> Catalog
    CliDrv --> Catalog
  end

  subgraph Host["Local Persistence, Worktrees & Desktop Shell"]
    MemDisk[("Project Memory & Progress (.agent-hq/memory, .agent-hq/progress)")]
    Worktrees[("Isolated Git Worktrees (server/taskWorkspaces.ts)")]
    BgRuns[("Detached Background Runs & MCP (server/runManager.ts, server/mcp.ts)")]
    Electron["Electron Shell (electron/main.ts, preload.ts, trayPanel.ts, updater.ts)"]
  end

  Views --> Facade
  Orch --> Slices
  Orch --> SideStores
  Orch -- "HTTP + SSE" --> Client
  Routes --> ProvFacade
  Routes --> MemDisk
  Routes --> Worktrees
  Routes --> BgRuns
  Electron -- "startStandaloneServer" --> Middleware
  Electron -. "contextBridge IPC" .-> Views
  ProvFacade -- "HTTPS / Loopback / Subprocess" --> Upstreams["Anthropic, OpenAI, Google, DeepSeek, OpenRouter, Ollama, Magpie & Local CLIs"]
```

### End-to-End Turn Pipeline (Chat, Smart Learning & Plan Execution)

```mermaid
flowchart LR
  Msg["User prompt in ChatPanel"] --> Hook["planning.ts: runAutoLearningBeforePlan"]
  Hook --> Detect["autoLearning.ts: detect signals + uncovered specialty"]
  Detect --> Roster["rosterSlice: addCustomAgent + useMemoryStore.add"]
  Roster --> Notice["ChatPanel: dismissible chat-auto-learning-notice"]
  Roster --> Context["contextBuilder.ts: rosterDescription + memoryBrief + progressBrief"]
  Context --> Stream["modelCaller.ts -> POST /api/chat -> server/providers/*"]
  Stream --> Plan["Plan card -> approveAndRun -> taskRunner.ts waves"]
  Plan --> Gate["qaAndMerge.ts: 3-way merge + isolated worktree verify + Sentinel QA"]
```

---

## 2. Dependency Layering & Cycle-Free Barrel Facades

Every decomposed subsystem exposes a **thin public barrel facade** while enforcing strict one-way intra-package imports so TypeScript, Vite, and Vitest never encounter circular initialization hazards.

### Global Layering Rules

| Layer | Location | Allowed Internal Imports | Forbidden Imports |
| --- | --- | --- | --- |
| **4. Presentation** | `src/components/**`, `src/desktop/**` | `src/store/*`, `@/engine/liveOrchestrator` (facade), pure `src/engine/*` helpers, `src/api/client`, `src/types`, `src/utils` | Deep `src/engine/orchestrator/*` internals, `server/**`, `electron/**` |
| **3. Engine** | `src/engine/**` | `src/store/*`, `src/api/client`, `src/types`, `src/utils` | `src/components/**`, `server/**`, `electron/**` |
| **2. State Stores** | `src/store/**` | `src/types`, `src/utils`, pure normalizers (`budgets`, `chatCommands`, `failover`, `retry`, `runLimits`, `runRecovery`) | `src/components/**`, `@/engine/liveOrchestrator`, `server/**` |
| **1. Shared Leaves** | `src/types/**`, `src/utils/**`, `src/api/client.ts` | Only sibling `src/types` or `src/utils` | Stores, engine orchestrator, components, server |
| **Server Routes** | `server/routes/*` | `./http` and domain services (`server/memory.ts`, `server/providers.ts`, `server/taskWorkspaces.ts`, etc.) | Sibling route files (`routes/workspace` never imports `routes/providers`), `src/components/**` |
| **Server Providers** | `server/providers/*` | Lower layers inside `server/providers/` + `server/config`, `server/network`, `server/modelPricingCatalog`, `server/cliModelIdentity`, `server/codexEvents` | `server/routes/*`, `server/api.ts`, renderer stores |

### How `src/engine/orchestrator/` Stays Acyclic (`LifecycleBridge`)

Within `src/engine/orchestrator/`, `lifecycle.ts` sits at the top of the graph (`executeRun`, `resumeRun`, `stopRun`, `learnFromRun`) and imports `planning.ts`, `qaAndMerge.ts`, `taskRunner.ts`, `proposedChanges.ts`, `autoResume.ts`, `modelCaller.ts`, and `state.ts`.

Lower modules (`planning.ts` when `approveAndRun` launches a build, and `autoResume.ts` when a quota/network timer fires) occasionally need to invoke `executeRun`, `resumeRun`, `stopRun`, or `sendToOrchestrator`. Instead of importing `lifecycle.ts`—which would create a static cycle—`state.ts` defines a lightweight runtime registry (`registerLifecycleBridge` / `getLifecycleBridge`). `lifecycle.ts` registers its handlers once on module load, keeping every static import edge strictly top-down:

```mermaid
flowchart TD
  Facade["liveOrchestrator.ts (Public Facade)"] --> lifecycle["lifecycle.ts (Top Coordinator)"]
  Facade --> planning["planning.ts"]
  Facade --> taskRunner["taskRunner.ts"]
  Facade --> contextBuilder["contextBuilder.ts"]
  Facade --> modelCaller["modelCaller.ts"]

  lifecycle --> planning
  lifecycle --> qaAndMerge["qaAndMerge.ts"]
  lifecycle --> taskRunner
  lifecycle --> proposedChanges["proposedChanges.ts"]
  lifecycle --> autoResume["autoResume.ts"]
  lifecycle --> modelCaller

  planning --> taskRunner
  planning --> autoResume
  planning --> contextBuilder
  planning --> modelCaller

  qaAndMerge --> taskRunner
  qaAndMerge --> proposedChanges
  qaAndMerge --> contextBuilder
  qaAndMerge --> modelCaller

  taskRunner --> contextBuilder
  taskRunner --> modelCaller

  autoResume --> state["state.ts (Leaf: RunGuard, AbortControllers, LifecycleBridge)"]
  contextBuilder --> state
  modelCaller --> state
  proposedChanges --> state
  taskRunner --> state
  qaAndMerge --> state
  planning --> state
  lifecycle --> state
```

### Summary of Public Barrel Facades

| Public Facade | Underlying Submodules | Purpose |
| --- | --- | --- |
| `src/engine/liveOrchestrator.ts` | `src/engine/orchestrator/*.ts` | Preserves a stable `@/engine/liveOrchestrator` import contract for all UI views, startup hooks, and unit/E2E tests. |
| `src/store/useAgentStore.ts` | `src/store/agentSlices/*.ts` | Composes the four Zustand slices into a single persisted `agent-hq.state` store (`version: 2`) with `partialize`, `migrate`, and `onRehydrateStorage` normalization. |
| `server/api.ts` | `server/routes/*.ts` | Maps all `73` `"METHOD /api/..."` routes to domain handler groups, enforces `isLoopbackRequest(req)`, and translates typed domain errors to HTTP status codes. |
| `server/providers.ts` | `server/providers/*.ts` | Re-exports provider discovery, message builders, CLI parsers, and the unified `chat(req)` entry point (`cli` vs. HTTP dispatch). |

---

## 3. Complete Module Map

### `src/engine/orchestrator/` — Live Multi-Agent Mission Engine

| File | Exact Responsibilities |
| --- | --- |
| `state.ts` | Zero-sibling-import leaf. Holds active run/chat `AbortController`s, `RunGuard` and cumulative `runTotals`, `servedByTask` tracking, store shortcuts (`agentsState`, `currentMission`, `taskById`), budget & per-agent/per-run limit checks (`enforceLimits`, `stopForLimit`), stream `throttle`, and the `LifecycleBridge` registry. |
| `modelCaller.ts` | `callAgent`, multimodal `toChatImages`, `TEXT_ONLY_NOTICE`, transient retry backoff, automatic tier-preserving provider failover on `402`/`429` quota errors, and quota/network pause triggers. |
| `contextBuilder.ts` | Builds prompt context: workspace tree & referenced file injection (`projectContext`, `taskFileContext`), progress continuity (`activeContinuityContext`), read-only project tool responses (`projectToolReply`), active team roster (`rosterDescription`), and complexity routing catalog helpers (`recordModelResult`). |
| `planning.ts` | User chat & planning entry point (`sendToOrchestrator`), slash-command & `/remember` dispatch, pre-plan automatic learning hook (`runAutoLearningBeforePlan`), plan JSON extraction, adaptive specialist materialization, `updatePlan`, `routePlanModels`, and `approveAndRun`. |
| `taskRunner.ts` | Single-task execution (`runTask`) and file-ownership-aware wave execution (`runWorkTasks` via `planNextWave`), computer-use tool loop (`desktopTools`), isolated worktree staging & per-task self-repair verification, N+1 senior mentor review for junior agents, and `extractMentionedFilePaths`. |
| `proposedChanges.ts` | Applies (`applyProposedChange`) and reverts (`revertProposedChange`) candidate workspace edits while preserving previous file snapshots for one-click undo. |
| `qaAndMerge.ts` | Deterministic 3-way line merge (`runDeterministicMerge`), AI conflict integrator (`mergeConflictingChanges`), isolated worktree verification (`verifyNow`), bounded multi-turn integration repair (`repairIntegration`), Sentinel QA review (`runQa`), and `restorePassingCandidate` rollback protection. |
| `autoResume.ts` | Scheduled quota-reset timers and offline-to-online network probe recovery (`scheduleQuotaAutoResume`, `scheduleNetworkAutoResume`, `checkNetworkNow`, `cancelPendingChatRetry`). |
| `lifecycle.ts` | Top-level run lifecycle (`executeRun`, `resumeRun`, `resumeInterruptedRun`, `retryTask`, `stopRun`), post-run Sovereign lesson reflection (`learnFromRun`), automatic change application (`autoApplyChanges`), and `registerLifecycleBridge(...)` initialization. |

### `src/engine/autoLearning.ts` — Smart Automatic Learning & Auto-Specialist Creation

`autoLearning.ts` is a pure, side-effect-injected engine (no direct Zustand or `fetch` imports; persistence and roster callbacks are passed via `AutoLearnArgs`):

- **Bilingual Signal Extraction (`detectAutoLearningSignals`)**: Splits user prompts into candidate clauses, detects durable project conventions, pitfalls, architectural decisions, preferences, and facts across English and Arabic cues (including Arabic diacritic/alef/ta-marbuta normalization), rejects greetings, slash commands, status questions, and line-specific one-off edits, deduplicates against existing lessons via token Jaccard similarity (reinforcing near-matches instead of duplicating), and caps extraction at `MAX_AUTO_LESSONS_PER_MESSAGE` (`3`).
- **Uncovered Specialty Detection (`detectUnmatchedSpecialty` & `specialistToNewAgentSpec`)**: Evaluates `10` built-in technical `DOMAIN_CLUSTERS` (`devops-cloud`, `rust-systems`, `mobile-cross`, `api-integrations`, `database-data`, `ml-ai`, `security-auth`, `a11y-i18n`, `perf-caching`, `observability-telemetry`) plus explicit module-introduction phrases (`detectExplicitModuleProposal`). Proposes at most `MAX_AUTO_SPECIALISTS_PER_MESSAGE` (`1`) autonomous specialist only when no existing non-intern agent covers the domain.
- **Optional LLM Distillation (`buildAutoLearningDistillPrompt`, `parseAutoLearningResponse`)**: Structured JSON distillation contract when an `llmDistill` callback is supplied.
- **Orchestrator & UI Wiring**: `planning.ts` runs `runAutoLearningBeforePlan(text)` ahead of Sovereign's prompt assembly whenever `autoLearning` is enabled (skipping slash commands, retries, and `suppressUserEcho`). Newly created specialists and saved lessons are immediately visible to Sovereign's `rosterDescription()` and `memoryBrief()` on the **same turn**, logged as `kind: 'learning'` activity entries, surfaced as a lightweight dismissible status banner (`data-testid="chat-auto-learning-notice"`) in `ChatPanel.tsx` without polluting `managerChatMessages`, controllable in **Settings → Memory and learning** (`MemorySettings.tsx`), and included in secret-free profile exports (`src/utils/profileExport.ts`).

### `src/store/useAgentStore.ts` & `src/store/agentSlices/` — Modular Zustand State

| File | Exact Responsibilities |
| --- | --- |
| `agentSlices/types.ts` | Type contracts for `RosterSlice`, `MissionSlice`, `ChatAndActivitySlice`, `SettingsSlice`, combined `AgentStoreState`, and `AgentSliceCreator<T>`. |
| `agentSlices/shared.ts` | Leaf utilities (`uid`, `formatClock`, `pushTerminalLog`, `LOG_LIMIT = 500`, `ACTIVITY_LIMIT = 500`). |
| `agentSlices/rosterSlice.ts` | `DEFAULT_AGENTS`, custom specialist creation (`addCustomAgent`), junior onboarding (`onboardIntern`), N+1 mentor assignment & orphan reassignment (`withMentor`, `reassignOrphanedJuniors`), `resolveAgentModel`, and `canonicalizeAgentModels`. |
| `agentSlices/missionSlice.ts` | `activeMission`, Kanban task transitions, `proposedChanges` lifecycle, QA debate log, checkpoints, `runHistory`, and demo/simulation state. |
| `agentSlices/chatAndActivitySlice.ts` | `managerChatMessages` streaming updates, attachments, `activity` ring buffer (`logActivity`), and terminal log buffer. |
| `agentSlices/settingsSlice.ts` | Theme resolution (`applyTheme`, `resolveTheme`), `approvalMode`, `teamStrategy`, `maxParallel`, `runLimits`, `budgetPolicy`, routing tiers, `failoverOrder`, `learningMode`, `autoLearning`, `autoCreateSpecialists`, `customCommands`, notifications, and modular packs. |
| `useAgentStore.ts` | Thin store composition barrel combining all four slices under `zustand/middleware` `persist` (`agent-hq.state`, `version: 2`) with backward-compatible migration and storage rehydration guards. |

### `src/components/agents/` & `src/components/agents/office/` — Scalable Live Office

| File | Exact Responsibilities |
| --- | --- |
| `office/officePlan.ts` | Pure floor-plan geometry. Defines the `25` base room desk slots (`Executive Suite`, `Architecture Lab`, `Dev Bay`, `QA Vault`, `Incubator Pod`, plus `Break Room`) and `buildOfficeLayout(agents)`, which dynamically appends **Annex Wing** rows (`SLOTS_PER_WING_BAY = 8` desks per bay, `2` bays = `16` desks per wing row below `y = 760`) whenever teams grow past base room capacity, theming each wing by its dominant department (`Engineering Annex`, `QA Annex`, `Incubator Annex`, `Architecture Annex`, `Command Annex`). |
| `office/bubbleLayout.ts` | Collision-free 2D bubble solver (`layoutOfficeBubbles`), pill width and obstacle boxes (`computePillMaxWidths`, `buildAgentObstacles`), leader lines (`computeLeaderLine`), and `partitionSpeakingBubbles`, which caps simultaneous expanded speech bubbles at `MAX_EXPANDED_BUBBLES` (`12`)—prioritizing selected, actively working, and most recent speakers while turning extra concurrent speakers into compact overflow indicators. |
| `office/officeArt.tsx` | Memoized, stateless SVG architectural primitives (`OfficeDefs`, `Desk`, `Chair`, `Laptop`, `ConferenceTable`, `ServerRack`, `TestBench`, `BreakRoomFixtures`, `DoorSwing`, `WindowPane`, `AnnexCorridorDecor`, `WingBayDecor`). |
| `AgentOffice.tsx` | Interactive floor-plan view: day/night lighting, proportional minimap across expanded wings, glass HUD with status filter (`All` / `Working` / `Idle`), room & annex wing selector, live agent search, click-to-focus camera jump, and empty-filter reset. |
| `PanZoom.tsx` | Shared zoom/pan/auto-fit/focus viewport (`computeFitView`, `computeFocusView`) backing both `AgentOffice` and `AgentGraph`. |

### `server/api.ts` & `server/routes/` — Loopback HTTP/SSE API Layer

| File | Exact Responsibilities |
| --- | --- |
| `routes/http.ts` | Leaf route toolkit: `RouteHandler`, `SseStream`, `HttpError`, `readJson` (with body size enforcement), `send`, `startSseStream`, `modelCache`, `publicConnection`, `buildConnection`, `ensureModels`, and `resolveModelRef`. |
| `routes/workspace.ts` | `/api/health`, `/api/openapi.json`, workspace root/browse/create/clone, file tree & CRUD/upload, `/api/workspace/git`, allow-listed command execution (`/api/workspace/execute`), isolated task worktrees (`/api/workers/*`), external terminal launch, and custom UI fonts (`/api/fonts*`). |
| `routes/providers.ts` | Provider listing & CLI detection (`/api/connections*`), connection verification, model rescan (`/api/models/rescan`), Magpie quotas & managed routing groups (`/api/magpie/*`), network connectivity probe, CLI update checks, and streaming **`POST /api/chat`**. |
| `routes/memoryAndProgress.ts` | Hybrid project memory (`/api/memory*`, Ollama embedding pull & reindex), Persistent Task Manager ledger (`/api/progress*`), crash recovery journal (`/api/runs/journal`), and detached server-owned background runs (`/api/runs*` + SSE stream). |
| `routes/terminalAndComputer.ts` | Loopback-only interactive user PTY sessions (`/api/terminal/*`, never exposed to agents) and guarded desktop computer-use endpoints (`/api/computer/*`). |
| `api.ts` | Central `73`-route dispatch map and `createApiMiddleware()` enforcing loopback origin checks and structured JSON error responses. |

### `server/providers.ts` & `server/providers/` — Multi-Provider LLM Drivers

Inside `server/providers/`, imports flow strictly one-way (`types` / `httpTransport` → `catalog` → `cliDiscovery` → `cliAdapters` → `httpAdapters` → `../providers.ts`):

| File | Exact Responsibilities |
| --- | --- |
| `providers/types.ts` | Shared interfaces (`ModelInfo`, `ChatMessage`, `ChatImage`, `ChatUsage`, `ChatRequest`, `ChatResult`, `ProviderDescriptor`, `CliInfo`, `ClaudeCliParsedResult`). |
| `providers/httpTransport.ts` | `httpJson`, `streamingPost`, `readLines`, `readSseData`, and `describeHttpError` built on `providerFetch` (enforcing `AGENT_HQ_ALLOWED_ENDPOINTS` and refusing HTTP redirects). |
| `providers/catalog.ts` | `PROVIDERS` metadata registry (`anthropic`, `openai`, `google`, `deepseek`, `openrouter`, `ollama`, `magpie`), `apiKeyFor`, `envKeyFor`, Magpie gateway discovery & `/v1/models` pricing/capability parser, and DeepSeek model parser. |
| `providers/cliDiscovery.ts` | Binary resolution across `PATH` and common version managers (`findOnPath`, `DETECTED_CLIS`, `detectCli`) plus `discoverModels` (CLI caches, Ollama tags, Magpie `/v1/models`, and first-party `/models` enriched via `server/modelPricingCatalog.ts`). |
| `providers/cliAdapters.ts` | Non-interactive subprocess drivers (`chatViaCli`) for Claude Code (`claude`), Codex (`codex exec` + `server/codexEvents.ts`), and Gemini CLI (`stdin` prompt piping via `-p ''` + `-m <model>` to avoid OS `argv` limits). |
| `providers/httpAdapters.ts` | Streaming HTTP drivers (`chatViaHttp`) for Anthropic Messages, OpenAI-compatible Chat Completions (OpenAI, DeepSeek, OpenRouter, Magpie `X-Magpie-Model`), Google Gemini, and Ollama, plus `verifyConnection`. |
| `providers.ts` | Thin barrel facade re-exporting public helpers and dispatching `chat(req)` by `req.connection.method === 'cli'`. |

### `electron/` — Sandboxed Desktop Shell

| File | Exact Responsibilities |
| --- | --- |
| `main.ts` | Electron main process: boots `startStandaloneServer`, wires OS keyring encryption (`setSecretProtector` via `safeStorage`), enforces `sandbox: true` + `contextIsolation: true` + `nodeIntegration: false` + strict CSP, blocks external navigation/permissions, and cleans up PTYs & computer-use drivers on exit. |
| `preload.ts` & `trayPreload.ts` | Minimal `contextBridge` APIs for the main window and tray quick-status window. |
| `trayPanel.ts` & `trayPosition.ts` | System tray icon, live quick-status popover window, and cross-OS monitor positioning. |
| `applicationMenu.ts` | Native application menu template and command dispatch. |
| `windowState.ts` & `stateStorage.ts` | Display-clamped window bounds persistence and atomic desktop JSON storage backup. |
| `updater.ts` & `packageInstall.ts` | GitHub Releases auto-updater and Linux `.deb`/`.rpm`/AppImage package-install coordination. |
| `deepLink.ts` & `cli.ts` | `agenthq://` URL validation, headless CLI flag parsing (`run`, `--serve`, `--mcp`, `--man`), and Unix man page lookup. |

---

## 4. Step-by-Step Contributor Guide

Follow three core rules whenever extending Agent HQ:
1. **Never grow a monolith.** Add focused sibling modules or handlers instead of appending hundreds of unrelated lines to an existing file.
2. **Import downward only.** External callers import barrel facades (`@/engine/liveOrchestrator`, `useAgentStore`, `server/api`, `server/providers`); sibling files inside a package import lower leaves directly without cycles.
3. **Inject side effects into pure logic.** Keep layout math, parsers, scoring, and learning heuristics pure so Vitest covers them in milliseconds without DOM or network mocks.

### How to Add a New API Route

1. **Implement domain logic in a service module** under `server/` (for example `server/memory.ts` or a new `server/<feature>.ts`) rather than embedding filesystem or subprocess logic inside HTTP handlers.
2. **Add the HTTP handler** in the matching `server/routes/<group>.ts` file (`workspace.ts`, `providers.ts`, `memoryAndProgress.ts`, or `terminalAndComputer.ts`)—or create `server/routes/<newGroup>.ts` importing **only** `./http` and your domain service:
   - Parse JSON input with `await readJson(req)`.
   - Reject invalid parameters via `throw new HttpError(400, 'Clear message')`.
   - Respond via `send(res, 200, { ok: true, ... })` or `startSseStream(res)` for streaming endpoints.
3. **Register the route** in the `routes` map in `server/api.ts` (`'POST /api/your/route': groupHandlers.yourHandler`). Do **not** bypass `isLoopbackRequest(req)`. If your service throws a custom error class with an HTTP `.status`, add it to the `instanceof` check in `createApiMiddleware()`.
4. **Document & type the contract**:
   - Add the OpenAPI 3.1 operation in `server/openapi.ts`.
   - Add a typed client method in `src/api/client.ts`.
   - Update route counts/tables in `docs/cli-and-api.md`, `docs/man/agent-hq-api.7`, and `README.md`.
5. **Test**: Add contract and error-status coverage in `tests/unit/apiContract.test.ts` and run `npm run typecheck && npm test`.

### How to Add a New LLM Provider Driver

1. **Extend provider IDs**: Add the new literal ID to both `ProviderId` in `server/config.ts` and `AIProviderId` in `src/types/model.ts`.
2. **Register catalog metadata**: Append a `ProviderDescriptor` to `PROVIDERS` in `server/providers/catalog.ts` (`id`, `name`, `methods`, `envVars`, optional `cliBinary` / `defaultEndpoint`, `docsUrl`, and transparent `notes`). Add pricing parsing if the provider returns live token rates; leave unverified models unpriced (`undefined`, never a fabricated `$0`).
3. **Add model discovery**: Update `discoverModels` (and `DETECTED_CLIS` / `providerCliPath` if CLI-backed) in `server/providers/cliDiscovery.ts`. Add published standard rates to `server/modelPricingCatalog.ts` only if verified first-party documentation exists.
4. **Implement streaming chat & verification**:
   - *HTTP API*: If OpenAI-compatible, route to `streamOpenAICompatibleChat` inside `chatViaHttp` (`server/providers/httpAdapters.ts`); otherwise add a dedicated `stream<Provider>Chat` helper using `streamingPost` and `readSseData` from `./httpTransport`, plus a `verifyConnection` branch.
   - *Local CLI*: Add `chatVia<Provider>Cli` in `server/providers/cliAdapters.ts` using `runCliStreaming` (pipe prompts over `stdin`, never `argv`, and execute without a shell).
5. **Re-export & wire UI**: Re-export any new pure message builder/parser from `server/providers.ts` for unit testing, add UI connection affordances in `src/components/connections/`, and check tier sizing heuristics in `src/engine/modelRouting.ts`.
6. **Test**: Add unit tests for message formatting, stream framing, quota/error classification (`402`/`429`), and model discovery alongside `tests/unit/providerChaos.test.ts`.

### How to Add a New Specialist Domain (Auto-Learning)

1. **Define the domain cluster**: Open `src/engine/autoLearning.ts` and add an entry to `DOMAIN_CLUSTERS` with:
   - `key` (kebab-case slug) and human-readable `specialty`,
   - `baseRole` (`'architect' | 'frontend' | 'backend' | 'qa'`) — `specialtyMeta` in `src/engine/internshipSystem.ts` automatically maps this to the right department and Office room/annex theme,
   - `names` (crisp single-word candidate names so `pickUniqueName` avoids roster collisions),
   - `signals` (domain keywords compiled with `termRegex`, supporting both English and Arabic terms),
   - `coverageTerms` (terms checked against existing non-intern agents' `specialty`, `focus`, `title`, and `name` so covered domains never spawn duplicate agents),
   - `focusTemplate` and `promptTemplate` (`{{name}}` placeholder).
2. **Keep caps intact**: Never bypass `MAX_AUTO_SPECIALISTS_PER_MESSAGE` (`1`) or `MAX_AUTO_LESSONS_PER_MESSAGE` (`3`).
3. **Test**: Add positive detection, existing-roster suppression, and transient-noise rejection cases in `tests/unit/autoLearning.test.ts` and `tests/unit/autoLearningIntegration.test.ts`.

### How to Add a New Zustand Slice (or Standalone Store)

1. **Decide between a slice and a standalone store**:
   - If the state owns an independent server resource or persistence lifecycle (like `useMemoryStore`, `useProgressStore`, or `useTerminalStore`), create a **standalone store** `src/store/use<Domain>Store.ts`.
   - Only add a slice to `useAgentStore` when the state belongs to the persisted `agent-hq.state` profile and must be accessed synchronously alongside `agents` / `activeMission` / settings.
2. **Declare slice types**: Add `<Name>Slice` to `src/store/agentSlices/types.ts` and include it in the `AgentStoreState` intersection type.
3. **Create the slice module**: Add `src/store/agentSlices/<name>Slice.ts` exporting `create<Name>Slice: AgentSliceCreator<<Name>Slice>`. Import only `./types` and `./shared` (avoid cross-slice cycles).
4. **Compose & migrate**: Spread `...create<Name>Slice(...a)` in `src/store/useAgentStore.ts`. Persist only durable, secret-free fields in `partialize`, supply safe defaults in `migrate` and `onRehydrateStorage`, and include portable preferences in `src/utils/profileExport.ts` if appropriate.
5. **Test**: Add unit tests under `tests/unit/` covering initial defaults, actions, and rehydration migration from older persisted states.

---

## 5. Related Documentation

- [README.md](../README.md) — Product overview, setup, benchmarks, security model, and verified limitations.
- [docs/cli-and-api.md](cli-and-api.md) — Headless CLI flags, MCP tools, environment variables, and the 73-route HTTP/SSE API.
- [docs/benchmark.md](benchmark.md) — Deterministic CI benchmarks (`npm run bench:ci`) and live Model Benchmark Suite v2.
- [docs/security-review.md](security-review.md) — Workspace symlink confinement, allow-listed execution, and loopback guarantees.
- [CONTRIBUTING.md](../CONTRIBUTING.md) — Local development workflow and pull-request checklist.
