<p align="center">
  <img src="public/logo.svg" alt="Agent HQ logo" width="112" />
</p>

<h1 align="center">Agent HQ</h1>

<p align="center">
  <strong>A local command center for coordinated teams of AI coding agents.</strong>
</p>

<p align="center">
  Plan DAG waves with <b>Sovereign</b>, delegate specialists across isolated Git worktrees, gate every change with verification &amp; Sentinel QA, and keep persistent multi-session memory and progress on your machine.
</p>

<p align="center">
  <a href="https://github.com/orcalinux/agent-hq/actions/workflows/ci.yml"><img src="https://github.com/orcalinux/agent-hq/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  <a href="CHANGELOG.md"><img src="https://img.shields.io/github/package-json/v/orcalinux/agent-hq?label=version&color=2563eb" alt="Version" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-15803d" alt="License: MIT" /></a>
  <img src="https://img.shields.io/badge/React-19-149eca?logo=react&amp;logoColor=white" alt="React 19" />
  <img src="https://img.shields.io/badge/TypeScript-7-3178c6?logo=typescript&amp;logoColor=white" alt="TypeScript 7" />
  <img src="https://img.shields.io/badge/Vite-8-646cff?logo=vite&amp;logoColor=white" alt="Vite 8" />
  <img src="https://img.shields.io/badge/Tailwind-4-0891b2?logo=tailwindcss&amp;logoColor=white" alt="Tailwind CSS 4" />
  <img src="https://img.shields.io/badge/providers-Claude%20Code%20%7C%20Codex%20%7C%20Gemini%20%7C%20DeepSeek%20%7C%20Ollama%20%7C%20Magpie-7c3aed" alt="Providers" />
  <img src="https://img.shields.io/badge/desktop-Linux%20%7C%20Windows%20%7C%20macOS-0f766e?logo=electron&amp;logoColor=white" alt="Desktop: Linux, Windows, macOS" />
  <img src="https://img.shields.io/badge/runtime-local-15803d" alt="Runtime: local" />
</p>

<p align="center">
  <a href="https://github.com/orcalinux/agent-hq/releases/latest"><b>Download Desktop</b></a> ·
  <a href="https://orcalinux.github.io/agent-hq/"><b>Website</b></a> ·
  <a href="#quick-start"><b>Quick start</b></a> ·
  <a href="#desktop-app"><b>Desktop app</b></a> ·
  <a href="#features"><b>Features</b></a> ·
  <a href="#how-a-run-works"><b>Architecture</b></a> ·
  <a href="#persistent-task-manager-progress-ledger"><b>Task manager</b></a> ·
  <a href="#agent-memory"><b>Memory</b></a> ·
  <a href="#connecting-models"><b>Connections</b></a> ·
  <a href="#architecture-and-security"><b>Security</b></a> ·
  <a href="#testing"><b>Testing</b></a> ·
  <a href="#benchmarks"><b>Benchmarks</b></a>
</p>

<p align="center">
  <img src="docs/screenshots/workspace.png" alt="Agent HQ Chat-first workspace with Sovereign orchestrator, 5-task plan, diff viewer and pending Changes workbench" width="900" />
</p>

| Runtime | Model Ecosystem | Execution Safety | Held-Out Benchmark |
| --- | --- | --- | --- |
| **Local-First & Zero Telemetry**<br />Runs web, desktop (`Linux`/`macOS`/`Windows`), CLI & MCP locally with encrypted secrets. | **Multi-Provider Routing**<br />Claude Code, Codex, Gemini, DeepSeek API, Ollama, Magpie gateway & API keys with auto-failover. | **Isolated Worktree Gate**<br />Parallel Git worktrees, N+1 mentor checks, allow-listed verification & Sentinel QA before apply. | **Verified Parity**<br />`241/241` (`100%`) Python (`tabsplit 3.0`) & `72/72` (`100%`) TS/Node (`pulsequeue 2.0`). |

---
## What it is

You open a project folder, describe what you need to **Sovereign** (the orchestrator), review the plan it proposes, and approve it. Agents then work on the tasks in dependency order (independent tasks run in parallel), each with the model Sovereign picked for that task. Everything runs on your machine and uses the AI subscriptions, local models, and CLIs you already have.

> [!TIP]
> Start from a clean zero-bloat workspace and add reusable agents, lessons, custom slash commands, or goal blueprints anytime via **Settings → Modular packs** (`.agenthq-pack.json`) — or inspect live progress across restarts with `/progress` and `/continue`.

<p align="center">
  <img src="docs/diagrams/concept-command-center.png" alt="Agent HQ System Architecture: Sovereign Conductor coordinating parallel isolated Git worktree specialists, N+1 mentor review, Sentinel QA, Persistent Progress Ledger, and Hybrid Memory" width="900" /><br />
  <sub>End-to-end local studio architecture: Sovereign delegates parallel specialist worktrees while Persistent Progress and Hybrid Project Memory preserve continuity across runs.</sub>
</p>

## Highlights

### Orchestration & Intelligent Routing
- **Plan first, then build.** Sovereign decomposes work into tasks, assigns specialist agents and complexity tiers, and lets you edit, remove, or reassign before approving.
- **Parallel Git worktrees & 3-way merge.** Independent tasks run concurrently in file-ownership-aware waves (`1` to `8`, or unlimited in Settings → Team building, never two at once for the same agent or target file) inside detached worktrees with automatic project context injection, and non-overlapping same-file edits combine deterministically via 3-way line merge across all approval modes.
- **Worktree verification & N+1 QA.** Juniors get an N+1 senior mentor review. A configured verification command executes inside isolated detached Git worktrees across every approval mode (including **Ask every time**, without touching your main working tree — triggering `1` bounded self-repair turn if a worker's own changed files fail), verifies the environment upfront (using `.venv`/`venv` for Python when present), and tests combined changes across up to `3` integration repair cycles before Sentinel approves or targets only flagged tasks.
- **Sovereign builds the team.** For each plan, Sovereign picks team size, names, exact models, and junior/senior mentorship links with no hard caps on agents or tasks, or restricts work to your existing roster. See [Team building and mentors](#team-building-and-mentors).
- **The right model per task.** Connected subscriptions and API keys (Claude Code, Codex, Gemini, DeepSeek, OpenRouter, Ollama, Magpie) are ranked on one fair complexity scale (`simple`, `standard`, `complex`), checked every `6` hours for new releases, and failed over automatically on `402`/`429` quota errors. See [Models and routing](#models-and-routing).

### Durable Continuity & Hybrid Memory
- **Persistent Task Manager.** Long multi-session work lives atomically in `.agent-hq/progress/goals.json` (with live `PROGRESS.md` mirror and opt-in `.gitignore` toggle) across restarts, `/clear`, quota pauses, model switches, and headless CLI runs — promoting checklist items to `verified` only after passing checks or manual sign-off.
- **Agents that learn automatically.** Project rules live in `.agent-hq/memory/lessons.json` from **Smart Automatic Learning** (distilling durable conventions, pitfalls, architectural decisions, and preferences directly from ordinary English or Arabic chat prompts without `/remember`), direct `/remember` teaching, N+1 mentor reviews, QA rejections, and post-run reflections — recalled via Pinned priority + stemmed BM25 + optional local Ollama `nomic-embed-text` vectors (`RRF k=60`) and visualized in **Insights → Growth**. When a prompt introduces an uncovered technical domain or explicit new module, Agent HQ can also **auto-create a matching specialist** ahead of Sovereign's plan on the same turn. See [Agent memory](#agent-memory).
- **Scalable Live Office.** When teams grow past the `25` base room desks, the interactive Office floor plan dynamically appends department-themed **Annex Wings** (`16` desks per wing row across dual `8`-desk bays), scales its live minimap proportionally, adds HUD status/room/wing filters and live agent search with click-to-focus jumps, and caps concurrent expanded speech bubbles at `12` with compact overflow indicators.
- **Modular plug-and-play packs.** Zero pre-installed clutter; import curated MIT packs or shared `.agenthq-pack.json` bundles in **Settings → Modular packs** with full `sourcePackId` provenance for clean uninstall, and export secret-free setups in one click.

### Safety & Human Control
- **Granular trust modes.** By default (**Ask every time**), edits verify inside isolated worktrees and land as line diffs in the **Changes** workbench; **Auto-apply** writes QA-approved diffs automatically with one-click per-file **Undo**, and **Full access** runs straight through while still enforcing QA rejection stops and symlink-confined workspace boundaries.
- **Bring your own tools.** **Connections → Local tools** provides one-click **Install** commands inside your terminal for missing CLIs (Claude Code, Codex, Gemini CLI, Ollama, Magpie), alongside an integrated interactive multi-tab `$SHELL` terminal (`` Ctrl+` ``) and external terminal launcher.

### Desktop, CLI & MCP
- **Cross-platform desktop, background runs & automation.** Native `.deb`, `.rpm`, AppImage, Windows, and macOS installers with live tray status, per-event desktop notifications + Web Audio chimes, `agenthq://` deep links, portable settings export/import, auto-update, detached server-owned **Background runs** (`/api/runs*` + SSE + workbench tab), headless `agent-hq run` CLI, built-in `agent-hq --mcp` server (`17` tools), Unix man pages, and `72`-route HTTP/SSE OpenAPI API.

### Visual workspace tour

<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/office.png" alt="Agent office floor plan at night with four adjacent agents working in parallel and collision-free speech bubbles" /><br /><sub><b>Office (Night)</b>: adjacent desks speak in parallel with collision-free 2D bubbles, leader lines and glowing monitors</sub></td>
    <td width="50%"><img src="docs/screenshots/office-day.png" alt="The office in daylight with sunbeams, glass room signs, live minimap and non-overlapping speech bubbles" /><br /><sub><b>Office (Daylight)</b>: sunbeams, live minimap and automatic spacing when neighboring agents collaborate simultaneously</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/agents.png" alt="Live agent dependency graph showing four parallel coding specialists under Sovereign" /><br /><sub><b>Agents</b>: live interactive dependency graph with parallel active waves and N+1 junior edges</sub></td>
    <td width="50%"><img src="docs/screenshots/tasks.png" alt="Task board mid-run with Board and Progress switcher and N+1 review badges" /><br /><sub><b>Tasks</b>: live Kanban from briefing to shipped with the <code>Board | Progress</code> switcher</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/progress.png" alt="Persistent Task Manager showing active multi-session goal, verified checklist items, architectural decisions and checkpoints" /><br /><sub><b>Persistent Task Manager</b>: durable checklist goals, decisions and verified checkpoints in <code>Tasks → Progress</code></sub></td>
    <td width="50%"><img src="docs/screenshots/memory.png" alt="Agent memory drawer displaying pinned lessons, reinforcement counts, hybrid search and Teach form" /><br /><sub><b>Agent Memory</b>: pinned and reinforced project lessons with Teach controls and BM25 + Ollama semantic search</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/growth.png" alt="Growth page with a card per agent showing level, focus areas, lesson kinds and weekly learning" /><br /><sub><b>Growth</b>: each agent's mastery level, focus tags, lesson kinds and 8-week learning sparklines</sub></td>
    <td width="50%"><img src="docs/screenshots/reports.png" alt="Reports with run history, per-agent cost attribution, learning summary and CSV/JSON exports" /><br /><sub><b>Reports</b>: run history, per-agent usage, learning metrics and formula-safe CSV/JSON exports</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/connections.png" alt="Connections displaying Magpie gateway, DeepSeek, Anthropic and local CLI detection" /><br /><sub><b>Connections</b>: Magpie gateway, DeepSeek API, Anthropic and detected local CLIs</sub></td>
    <td width="50%"><img src="docs/screenshots/settings.png" alt="Settings showing custom failover provider priority, retry policy, model ranking and recent model decisions" /><br /><sub><b>Settings</b>: failover priority, retry cap, model ranking, appearance fonts and portable profile export/import</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/workspace-light.png" alt="Chat-first workspace focus layout in light theme with borderless composer" /><br /><sub><b>Chat-first focus</b>: light theme synced to OS with the right workbench tucked away</sub></td>
    <td width="50%"><img src="docs/screenshots/workspace-collapsed.png" alt="Collapsed icon-rail sidebar and three-pane Code IDE layout" /><br /><sub><b>Code IDE &amp; collapsed sidebar</b>: slim icon rail with Explorer, Diff editor, Changes and Chat side by side</sub></td>
  </tr>
</table>

## How a run works

<p align="center">
  <img src="docs/diagrams/how-a-run-works.png" alt="How a Mission Runs: Stage 1 Plan and Context, Stage 2 Parallel Worktree Wave with 402/429 failover, Stage 3 Isolated Verification and Sentinel QA with targeted rework loop, Stage 4 Permission-gated delivery and Post-run reflection" width="900" /><br />
  <sub>End-to-end execution flow: bounded targeted rework, isolated worktree verification, permission modes, and post-run checkpoint + reflection loops.</sub>
</p>

```mermaid
flowchart LR
  A["Your request"] --> B["Sovereign plans (Memory + Progress recall)"]
  B --> C["Review & edit plan"]
  C --> D["Approve wave"]
  D --> E["Parallel Git worktrees + 402/429 failover"]
  E --> F["N+1 mentor review for juniors"]
  F --> G["Verification command (isolated worktree)"]
  G --> H{"Sentinel QA"}
  H -- "rejected" --> I["Targeted rework"] --> H
  H -- "approved" --> J{"Approval mode"}
  J -- "Ask" --> K["Changes tab: apply diffs manually"]
  J -- "Auto / Full access" --> L["Applied automatically (per-file undo)"]
  K --> M["Reflect lessons + save Progress checkpoint"]
  L --> M
```

## Agent permissions (auto mode)

Like the permission modes in Claude Code and Codex, you decide how much the agents may do without asking. Pick a mode in **Settings → Agent permissions** or in the chat panel; the title bar and status bar show it while it is on.

| Mode | Plans | File changes |
| --- | --- | --- |
| **Ask every time** (default) | You approve each plan | You apply each change in the Changes tab |
| **Auto-apply changes** | You approve each plan | Written automatically once Sentinel QA approves the run |
| **Full access** | Build requests start running at once | Written automatically once Sentinel QA approves the run |

Turning on a more permissive mode asks for confirmation first. Auto mode never writes work that QA rejected, only writes inside the project folder, and keeps each file's previous contents: **Undo** in the Changes tab restores the file, or deletes it if the agent created it. Every automatic write is logged in the activity panel.

### Run limits and conflicts

Each run is capped per run and per agent (defaults: $10, 5M tokens, 90 minutes, 60 model calls per agent). An optional **cost per agent** limit stops the run when one agent spends its share, and optional **monthly spend, per-agent monthly spend, and token budgets** cap cumulative usage across runs in the same calendar month (Settings → Run limits). You can also export run and per-agent cost telemetry as formula-safe CSV or JSON from **Reports**. Temporary provider errors (a 5xx or a dropped connection) are retried up to twice with growing delays and jitter before a task fails; quota and rate-limit errors switch to another connected provider or pause with an opt-in **auto-resume at reset** schedule (global in Settings or per run from the paused banner). You are warned at 80% of any limit and the run stops at 100%, with the reason logged. Wave scheduling (`planNextWave` `filesOf`) avoids running concurrent tasks that target the same file; when parallel agents still propose edits to the same file, deterministic 3-way line merge (`src/engine/threeWayMerge.ts`) automatically combines non-overlapping changes across all permission modes (including **Ask every time**, preserving `sourceTaskIds` provenance). Genuine overlapping line conflicts stay marked **conflict** in the Changes tab (or escalate to the AI integrator in **Auto-apply** / **Full access**), auto-apply skips unresolved conflicts, and nothing is overwritten silently. Every proposal shows a line diff before you apply it.

## Persistent Task Manager (Progress Ledger)

Multi-hour or multi-session projects should never lose context across window restarts, `/clear`, quota pauses, or model switches. Agent HQ separates **transient live run state** from the **durable project goal ledger** anchored inside `<project>/.agent-hq/progress/`:

> [!IMPORTANT]
> Live AI runs can propose checklist items as `completed`, **but can never self-certify `verified`**. Only a passing isolated verification command (`exit 0`) or explicit manual human sign-off promotes an item to `verified`.

<p align="center">
  <img src="docs/diagrams/persistent-task-manager.png" alt="Persistent Task Manager continuity architecture: Continuity Bridge spanning restarts and model switches, Durable Vault (goals.json and PROGRESS.md), and strict verification gate" width="900" /><br />
  <sub>Continuity across restarts and provider switches: UI, chat commands, and CLI/MCP sync into atomic <code>goals.json</code> &amp; <code>PROGRESS.md</code>, promoting items to <code>verified</code> only after passing checks or manual sign-off.</sub>
</p>

<p align="center">
  <img src="docs/screenshots/progress.png" alt="Agent HQ Persistent Progress Tracker showing checklist verification status, architectural decisions, acceptance criteria and recorded checkpoints" width="900" />
</p>

```mermaid
flowchart TD
  subgraph Entry["Entry Points"]
    UI["Tasks → Progress Board"]
    Chat["Chat Commands (/progress, /checkpoint, /continue)"]
    CLI["CLI & MCP (agent-hq run --continue | --mcp)"]
  end

  subgraph Store["Durable Ledger (.agent-hq/progress/)"]
    Goals["goals.json (atomic temp-file write)"]
    MD["PROGRESS.md (auto-rendered human summary)"]
    GitIgnore["Optional .gitignore (Keep local toggle)"]
    Goals --> MD
    Goals --- GitIgnore
  end

  subgraph Gate["Verification & Recovery Loop"]
    Plan["Sovereign Plan & Continue Context"]
    Run["Parallel Wave in Git Worktrees + Run Journal"]
    Check{"Verify exit == 0 or Manual Sign-off?"}
    Verified["Item status -> verified + Checkpoint (files, nextHandoff)"]
    Blocked["Stay in_progress / completed / blocked (needs check)"]
    Run --> Check
    Check -- "yes" --> Verified
    Check -- "no" --> Blocked
  end

  UI --> Goals
  Chat --> Goals
  CLI --> Goals
  Goals --> Plan
  Plan --> Run
  Verified --> Goals
  Blocked --> Goals
```

- **Strict verification gating:** Checklist items move through `pending` → `in_progress` → `completed` → `verified` (or `blocked`). Live AI runs cannot self-certify `verified` — only a passing verification command (`exit 0`) or explicit manual sign-off promotes an item to `verified`.
- **Portable checkpoints & handoffs:** Every checkpoint records `touchedFiles`, verification exit status, `qaVerdict`, blockers, and `nextHandoff`, so `/continue`, **Continue from checkpoint**, or `agent-hq run --continue` resumes from the exact verified frontier even after switching providers or restarting the app.
- **Git-shared or local-only:** Keep `.agent-hq/progress/` tracked in Git for team collaboration, or toggle **Keep local (.gitignore)** in **Tasks → Progress** to exclude it automatically.

| Artifact / State | Location / Values | Purpose |
| --- | --- | --- |
| **Canonical Ledger** | `.agent-hq/progress/goals.json` | Goals, acceptance criteria, locked architectural decisions, checklist items (`<= 200`), checkpoints (`<= 100`) |
| **Readable Mirror** | `.agent-hq/progress/PROGRESS.md` | Auto-generated Markdown summary synced after every atomic save |
| **Background Runs** | `.agent-hq/runs/<runId>.json` | Atomic records (`<= 50` runs, `<= 500` events each) for detached server-owned background missions (`POST /api/runs`, MCP, workbench tab) |
| **Crash Journal** | `.agent-hq/run-journal.json` | Mid-run recovery snapshot cleared immediately once a live canvas mission reaches a terminal state |
| **Item States** | `pending`, `in_progress`, `blocked`, `completed`, `verified` | Separates unverified AI output (`completed`) from test/review-backed work (`verified`) |

## Agent memory

Agents keep what they learn **per project**, in plain JSON you can read, edit and commit: `<project>/.agent-hq/memory/lessons.json`. A `.gitignore` inside `.agent-hq/memory/` keeps the vector cache (`embeddings.json`) out of git.

<p align="center">
  <img src="docs/diagrams/agent-memory.png" alt="Hybrid Project Memory Architecture: 4 learning sources flowing through Jaccard deduplication into lessons.json and embeddings.json, retrieved via Pinned + BM25 + Ollama cosine RRF into Growth mastery" width="900" /><br />
  <sub>Write Path (Teaching, N+1 Mentors, QA Failures, Reflection) → Jaccard deduplication &amp; local JSON Vault → Pinned + BM25 + Ollama RRF recall &amp; Growth mastery.</sub>
</p>

<p align="center">
  <img src="docs/screenshots/memory.png" alt="Agent memory side panel showing pinned lessons, kinds, usage counters, Teach form and hybrid search" width="900" />
</p>

```mermaid
flowchart TD
  subgraph WritePath["Learning Sources (Write Path)"]
    AutoLearn["Smart Automatic Learning (bilingual chat distillation, source: auto)"]
    UserTeach["Direct Teaching (/remember + Agent Memory form)"]
    Mentor["N+1 Mentor Revisions"]
    QAFail["Sentinel QA Rejections & Verification Failures"]
    Reflect["Post-run Sovereign Reflection (up to 6 lessons)"]
  end

  subgraph MemoryStore["Project Memory Store (.agent-hq/memory/)"]
    Dedup{"Jaccard Similarity >= 0.6?"}
    Reinforce["Increment reinforced counter + timestamp"]
    Insert["Add sanitized Lesson (max 2,000, write-protected from agents)"]
    LessonsJSON["lessons.json (atomic write, Git-friendly)"]
    EmbedIdx["embeddings.json (.gitignore excluded, batched 32)"]
    Dedup -- "match" --> Reinforce --> LessonsJSON
    Dedup -- "novel" --> Insert --> LessonsJSON
    LessonsJSON -. "optional local index" .-> EmbedIdx
  end

  subgraph ReadPath["Hybrid Recall & Growth (Read Path)"]
    Pinned["Pinned Lessons First (always included)"]
    BM25["BM25 Keyword Ranking (stemmed tokens)"]
    Ollama["Ollama nomic-embed-text Cosine + standsOut filter"]
    RRF["Reciprocal Rank Fusion (RRF, k=60)"]
    Prompt["Task Prompt Injection within Token Budget (tracks uses)"]
    Growth["Insights -> Growth (Newcomer to Expert mastery + focus tags)"]
    BM25 --> RRF
    Ollama --> RRF
    Pinned --> Prompt
    RRF --> Prompt
    Prompt --> Growth
  end

  AutoLearn --> Dedup
  UserTeach --> Dedup
  Mentor --> Dedup
  QAFail --> Dedup
  Reflect --> Dedup
  LessonsJSON --> Pinned
  LessonsJSON --> BM25
  EmbedIdx --> Ollama
```

- **Smart automatic learning & auto-specialist creation (`src/engine/autoLearning.ts`).** Before Sovereign plans an ordinary chat message, Agent HQ scans the prompt (English and Arabic cues) for durable conventions, pitfalls, architectural decisions, preferences, and facts — saving up to `3` novel lessons (`source: 'auto'`) or reinforcing existing rules via Jaccard deduplication while ignoring greetings, slash commands, status questions, and one-off line edits. When a prompt introduces strong evidence for an uncovered technical domain (`10` built-in clusters covering DevOps/Kubernetes, Rust/Systems, Mobile, API Integrations, Databases/Data, ML/AI, Security/Auth, Accessibility/i18n, Performance/Caching, and Observability, plus explicit new-module requests) and no existing non-intern agent covers it, Agent HQ creates up to `1` autonomous specialist ahead of planning so Sovereign's same-turn roster and memory recall see both immediately, displaying a lightweight dismissible status notice above the composer. Toggle **Automatic smart learning** and **Auto-create missing specialists** independently in **Settings → Memory and learning** (included in portable profile exports).
- **Teach directly.** In chat, `/remember Always run the formatter before QA` saves a lesson for the whole team; `/remember @Pulse Use Tailwind classes, not inline styles` saves it for one agent. Agents → pick an agent → **Memory** has a Teach form, search, pin, edit and delete.
- **Chat commands.** Type `/` to pick a command, `@` to search the team by name, title or ID, and `#` to cite an active task (expanding its status, error and QA feedback into your prompt). **↑/↓** choose, **Tab** or **Enter** insert, **Escape** closes. Built-in commands: `/help`, `/status`, `/model [ref | @agent <ref>]` (show or switch Sovereign's or an agent's model with connected-model autocomplete), `/btw <question>` (quick side question isolated from Sovereign's main conversation history), `/consult @agent <question>` (ask a specialist directly using its own persona and model), `/clear` (or `/new`), `/ask`, `/plan`, `/build` (add text to send it in that mode, such as `/plan add a login page`), `/approval ask|auto|full`, `/team adaptive|fixed`, `/stop`, `/resume`, `/progress`, `/checkpoint <note>`, `/continue [direction]`, `/open <view>` and `/remember`. You can also define **custom slash commands** in **Settings → Chat commands** using reusable prompt templates with `{{input}}` / `$ARGUMENTS`, positional `$1`–`$9`, `{{file}}`, and `{{project}}`, plus an optional mode switch (or install/export them via **Settings → Modular packs**). Options complete after `/model`, `/approval`, `/team` and `/open`. `/approval` can only tighten approvals; loosening them needs the confirmation in the approval picker. Custom commands cannot override built-in commands or change approvals. Completion keeps your draft and never sends it. Names with spaces or duplicate names insert the agent's unique ID so `/remember` and `/consult` reach the correct agent. In ordinary messages, mentions remain context for Sovereign rather than sending a separate message to that agent.
- **Learn from feedback.** Mentor revisions, QA rejections and failed verification are journaled; after the run Sovereign reflects on them and saves up to 6 short lessons. Repeats reinforce the existing lesson instead of adding a copy.
- **Use it.** Pinned lessons come first, then the ones that best match the task, within a fixed prompt budget. The activity log shows when an agent learned something.
- **Learning mode** (Settings → Memory and learning): **Every run** (default), **Only from feedback**, or **Off**.
- **Search by meaning.** Lessons are always searched by keyword. If [Ollama](https://ollama.com) is running, Agent HQ also uses an embedding model (`nomic-embed-text` preferred) so "change the look of a button" finds a lesson about Tailwind. Install it from Settings with one click; otherwise search stays keyword-only. Everything stays on your computer.
- **Safe by design.** Memory files stay inside the project, agents cannot overwrite them through file blocks, and a malformed file is reported rather than replaced.

### Watching agents grow

**Insights → Growth** (`Alt+6`) has a card per agent, so you can follow each one's specialization:

- **Level**, from Newcomer through Learning, Practiced and Skilled to Expert, with progress to the next level. Points come from the agent's own lessons (each lesson 1, plus 0.5 per time it was confirmed again up to 6, 0.2 per time it was used in a prompt up to 10, 0.5 if pinned) and 0.5 per finished task.
- **Focus areas**: the subjects that come up in at least two of its lessons, such as `tailwind` or `migration`.
- **Lessons, confirmations, uses and tasks** with the success rate, the mix of lesson kinds, lessons per week over the last 8 weeks, how many came from reviews or from you, and the latest lesson.
- Team totals, a team learning chart and a feed of the newest lessons. **Open memory** jumps to the agent's Memory panel. On the desktop, the tray's quick status shows the lesson count and the most experienced agent.

## Models and routing

- **Dynamic, not a one-time setup.** At every plan Sovereign rates each task, and the model is chosen from whatever is connected at that moment. **Auto** levels follow your connections, new releases and real results; **Pinned** levels stay exactly as you set them. Failover happens during a run.
- **Every provider you connect is used.** Models of all connected providers (Claude Code, Codex, Gemini, Ollama, Magpie, API keys) are ranked by level (simple, standard, complex). One subscription is enough; with several, the best of each is used.
- **One fair scale for every vendor.** A model is sized from its name (Opus, Sonnet, Haiku, Sol, Terra, Luna, Pro, Flash, mini…) and, when the name does not say, from its verified price — read live from the provider (OpenRouter, Magpie `/v1/models`, Claude Code rate cards) or from the published official API fallback catalog (`server/modelPricingCatalog.ts` for Anthropic, OpenAI, Google Gemini, and DeepSeek), while unknown or custom models remain honestly unpriced. Newer versions of a model win, so a new release such as GPT-6.2 is recognised without an app update.
- **Equally good models take turns.** When models from different vendors are within 2 points (for example Claude Opus 5.5 and GPT-6.1-Sol), tasks alternate between them, spreading the work over your subscriptions. A model reached through Magpie that you also have directly is kept only as a backup.
- **It learns from real results.** QA approvals and rejections, mentor revisions and task errors nudge a model's score (needs 3 results, between −10 and +5). Settings → Models and routing → **Ranking** shows each model's level, score, results and the reason, with **Reset learned results**.
- **Choose models yourself, three ways.** In the plan card before approving, change a task's Complexity or Model; pin a model for a level in Settings → Models and routing; or turn *Pick the model by task complexity* Off so each agent uses its own model (Agents → agent → Model, or Connections → Role defaults).
- **Agent HQ decides what a task needs; Magpie decides where it runs.** Who picks each task's model, from first to last: **you** (a model chosen in the plan card), a **locked agent**, a **Locked** level, **Sovereign** (it may choose a better model and shows its reason), a **Preferred** pin, the level's Magpie group, then Auto peers taking turns.
- **Preferred, Locked, Force.** Each pinned level is *Preferred* (the starting point, which Sovereign may override with a reason) or *Locked* (always used). **Force my setup** locks every pin at once and ignores Sovereign's model choices. Per agent, Agents → agent → *How this model is used* → **Always this model** keeps that agent on its own model.
- **Magpie routing (off by default).** Settings → Models and routing → *Let Magpie pick the account* creates three groups in your Magpie, `agenthq-simple`, `agenthq-standard` and `agenthq-complex`, from each level's peers weighted by score. Balance accounts by usage, pace, rotation or weight. Turning it off removes the groups.
- **Quota aware.** A subscription with less than 10% left is avoided while another peer has room. Quotas are read from the local Magpie gateway; account emails are never stored or shown.
- **Decisions log.** Every approved task records who decided its model. Settings → *Recent model decisions* lists them, and learning is credited to the model that actually served the request (read from Magpie's `X-Magpie-Model` header).
- **A model per task.** Sovereign sees every model with its provider, level and strength, and may choose another provider's model for a task when it fits better.
- **Failover by level.** If a provider runs out of credit during a run, the task moves to the best model of the same level on another connected provider.
- **Restrict it if you want.** *Only Sovereign's provider* keeps every agent on the provider Sovereign runs on.
- **Always current.** Every 6 hours by default (or hourly, daily, off, or **Check now**), Agent HQ re-reads the model list of every connected provider. No prompt is sent. New or removed models are logged, and levels left on **Auto** move to the newest, strongest model.

## Team building and mentors

- **Every junior has a mentor.** A senior, or Sovereign as the direct manager, reviews their work (N+1). Onboarding suggests one by specialty; change it any time in the agent's **Internship** card. A senior's **Mentors** card lists their juniors.
- **Sovereign builds the team.** In a plan it chooses the number of agents, their names, exact models, and juniors with mentors, then creates them when you approve. They stay on the team.
- **No caps** on agents or tasks. How many tasks run at once is a setting (default 3, up to no limit) in Settings → Team building.
- **Settings → Team building:** *Sovereign, automatically* (default) or *Only my agents*.

## Features

| Area | What you get |
| --- | --- |
| **Workspace** | Chat-first workspace with the orchestrator chat as the primary canvas and an on-demand right-hand workbench (file explorer, multi-tab editor, diff view, integrated PTY terminal with persistent active tab across reloads, allow-listed **Agent commands** runner, detached **Background runs** manager with live SSE streaming, logs, problems, and agent changes), plus resizable panels and a `Code` layout toggle. |
| **Orchestrator** | Ask, Plan and Build modes. Plans list tasks, assigned agents and models; you can edit, remove or reassign before approving. Runs execute in file-ownership-aware dependency waves (`planNextWave` `filesOf`), up to 3 tasks at once by default (configurable, or no limit) and never two at once for the same agent or target file. Non-overlapping parallel edits combine via deterministic 3-way line merge across all approval modes, and verification runs inside isolated detached Git worktrees (including **Ask every time**) before applying changes. Each task receives the current contents of attached and referenced workspace files so agents edit existing code instead of rewriting it. |
| **Server background runs** | Detached missions started from the **Background runs** workbench tab, `POST /api/runs`, or MCP (`agent_hq_start_background_run`) execute inside `server/runManager.ts`, persist under `.agent-hq/runs/<runId>.json`, stream live events over SSE (`GET /api/runs/stream`), reconcile orphaned runs on restart, and survive browser reloads and window closes. |
| **Adaptive team** | Sovereign designs the team for the work, with no limit on agents or tasks, exact models and juniors with mentors; or restrict it to your own agents in Settings → Team building. |
| **Agents & Scalable Office** | Graph, Office and List views (`PanZoom.tsx` auto-fit, zoom, pan, focus jump and reset). The Office (`src/components/agents/AgentOffice.tsx` + `office/`) is a live floor plan with day-to-night lighting, animated avatars, lit monitors, proportional minimap, and dynamic **Annex Wings** (`16` desks per wing row across dual `8`-desk department-themed bays whenever teams exceed the `25` base room desks). Includes a glass HUD with status filter (`All` / `Working` / `Idle`), room & annex wing selector, live agent search, and a `12`-bubble simultaneous expanded speech-bubble cap (`MAX_EXPANDED_BUBBLES = 12`) with compact overflow indicators. |
| **Smart learning & custom specialties** | Automatic bilingual lesson distillation and uncovered-domain auto-specialist creation (`src/engine/autoLearning.ts`), plus manual agent creation/editing with any free-text role/specialty (IoT, embedded firmware, robotics, Kubernetes, or custom study tracks for juniors) and domain instructions injected on every task. |
| **Connections & Models** | Detects installed CLIs, connects providers, discovers real models with live pricing (Magpie `/v1/models` pricing & `reasoning` capabilities, OpenRouter, Claude Code rate cards) plus published official API rate fallbacks (`server/modelPricingCatalog.ts`), and sets default models per role. Routes each task by complexity and checks providers for new models. |
| **Failover** | If a provider runs out of credit during a run, affected agents are rerouted to another connected provider and the switch is logged. |
| **Tasks** | Kanban with the stages Briefing, Architecture, Implementation, Code Review & QA, Shipped, and the N+1 senior review. |
| **Reports** | Usage, cost and run history from recorded data, with one-click CSV and JSON exports. |

## Connecting models

Agent HQ only uses supported mechanisms. It never reads or reuses another tool's credentials.

| Provider | Methods |
| --- | --- |
| Anthropic | API key, environment key (`ANTHROPIC_API_KEY`), **Claude Code CLI** (uses its own sign-in) |
| OpenAI | API key, environment key (`OPENAI_API_KEY`), **Codex CLI** (uses its own sign-in) |
| Google | API key, environment key (`GEMINI_API_KEY` / `GOOGLE_API_KEY`), **Gemini CLI** (`stdin` prompt piping + `-m` model flag) |
| DeepSeek | API key, environment key (`DEEPSEEK_API_KEY`) |
| OpenRouter | API key, environment key (`OPENROUTER_API_KEY`) |
| Ollama | Local HTTP endpoint, installed models are listed |
| [Magpie](https://usemagpie.ai) | Its local gateway: every model and routing group you set up in Magpie, with live `/v1/models` pricing, `reasoning`/`vision`/`tools` capabilities, subscriptions and failover |

**Magpie.** If you use [Magpie](https://usemagpie.ai) to manage models and accounts, connect **Magpie gateway** and every model and routing group it offers (for example `group/smart-coding`) becomes available to each agent — including live per-token pricing and `reasoning` capability flags reported by `/v1/models` — without Agent HQ holding any keys. The address is read from Magpie's own `gateway.json` (default `http://127.0.0.1:3425`); set `MAGPIE_GATEWAY` to point elsewhere and `MAGPIE_API_KEY` if your gateway requires a caller key.

**Official API pricing fallback.** First-party `/models` endpoints (Anthropic, OpenAI, Google Gemini, DeepSeek) omit list prices; `server/modelPricingCatalog.ts` attaches their published standard API rates (including cache-read/write and long-prompt tiers where published) while keeping live provider prices authoritative and leaving unrecognised, custom, or fine-tuned models honestly unpriced (never fabricated as `$0`).

**Remote services.** Ollama and Magpie accept loopback endpoints by default. To use a service on another machine, set `AGENT_HQ_ALLOWED_ENDPOINTS` in the app/server launch environment to its exact origin, for example `http://192.168.1.20:11434`. Separate multiple origins with commas, include any nonstandard port, and restart the app after changing it. Then enter the endpoint in Connections. Existing remote connections also require this setting after upgrading. Provider requests do not follow redirects; enter the final service address.

<p align="center"><img src="docs/screenshots/desktop-magpie.png" alt="Agent HQ desktop app Connections Models catalog with provider filter tabs across Magpie gateway, DeepSeek, and Anthropic" width="900" /><br /><sub>Full-height <b>Connections → Models</b> catalog in the desktop app with 1-click provider filter tabs (<b>Magpie gateway</b> routing groups, <b>DeepSeek</b>, and <b>Anthropic</b>), context windows, API &amp; account pricing cards, single-line capability pills, and role assignments.</sub></p>

Agent HQ talks to models as plain text and tells every model that it has no tools, because gateways that wrap an agent account (Magpie with Claude Code or Codex) may otherwise let a model try a tool call and leak it into the answer.

CLIs are looked up on `PATH` plus common install locations (nvm, npm global, bun, volta, `~/.claude/local`). A connection is only marked connected after a real test call succeeds. Codex models are read from the CLI's own model cache, and `server/codexEvents.ts` extracts responses cleanly across structured `content` part arrays, streaming deltas, and `turn.completed` final-message fields. Gemini CLI prompts are piped over `stdin` (`-p ''` plus `-m <model>` for explicit models) so large workspace contexts never hit OS `argv` size limits.

Claude Code models come from the signed-in account's local catalog, matched to its account and organization, plus the older model caches in `.claude.json`. Pickers show exact model names and versions, such as **Claude Opus 5.5**, and selections pass the explicit model ID to the CLI. Account-denied models are excluded. No aliases are offered as model choices. Previously saved automatic assignments migrate to the exact ID once a verification or run has identified it; unresolved assignments ask you to choose an exact model. **Verify** runs a short test prompt, and a subsequent response can add a newly reported model when no local catalog exists.

## Quick start

```bash
npm install
npm run dev        # http://localhost:5173
```

1. Open **Connections** and connect a provider (or a signed-in CLI).
2. Under **Role defaults**, assign models, or press **Fill empty roles**.
3. Click the project button in the sidebar to open or create a project folder.
4. In **Workspace**, choose **Plan**, describe the work, review the plan, and **Approve & run**.

| Shortcut | Action |
| --- | --- |
| `Alt+1` to `Alt+6` | Workspace, Agents, Tasks, Reports, Connections, Growth |
| `Ctrl+K` | Command palette |
| `+` `-` `0` and arrows | Zoom and pan on the agent canvas |

Other scripts: `npm start` (build once and serve on `127.0.0.1:5173` without Vite), `npm run build`, `npm run typecheck`, `npm test` (unit tests), `npm run test:e2e`, `npm run dev:lan` (also listen on the LAN).

## CLI, MCP, man pages & local API

Both the desktop package and standalone server (`npm start -- ...`) accept CLI flags, run headless missions (`agent-hq run`), manage detached server-owned background runs (`/api/runs*`), expose a built-in MCP stdio server (`agent-hq --mcp` with 17 tools including `agent_hq_start_background_run` and `agent_hq_get_background_run`), bundle Unix manual pages, and serve all 72 loopback HTTP/SSE routes plus an OpenAPI 3.1 schema (`GET /api/openapi.json`):

```bash
agent-hq --help
agent-hq --serve --port 0 --workspace /path/to/repo --json
agent-hq run "Add tests" --mode build --verify "npm test" --apply --json
agent-hq run --continue --mode build --verify "npm test" --apply --json
agent-hq --mcp --workspace /path/to/repo
agent-hq /path/to/repo --view tasks

# Unix man pages (installed under /usr/share/man by .deb/.rpm packages, or read via --man):
man agent-hq              # CLI options, run, MCP, deep links, chat commands, allowlisted execution
man 5 agent-hq-config     # config.json, secret.key, worktrees, runs, lessons.json, progress ledger, packs
man 7 agent-hq-api        # Complete 73-route HTTP/SSE API reference, OpenAPI, 17 MCP tools & examples
agent-hq --man api        # Works on Linux, macOS, Windows, or via `npm start -- --man api`
```

See [docs/cli-and-api.md](docs/cli-and-api.md) and [docs/man/](docs/man/) for complete references.

## Desktop app

Download the installer for your system from [Releases](https://github.com/orcalinux/agent-hq/releases), then:

| System | Architecture | File | Install |
| --- | --- | --- | --- |
| Debian, Ubuntu, Mint, Pop!\_OS | `x64` / `ARM64` | `.deb` | `sudo apt install ./Agent-HQ-*.deb` |
| Fedora, RHEL, Rocky, Alma, openSUSE | `x64` / `ARM64` | `.rpm` | `sudo dnf install ./Agent-HQ-*.rpm` (`sudo zypper install` on openSUSE) |
| Any Linux | `x64` / `ARM64` | `.AppImage` | `chmod +x Agent-HQ-*.AppImage` and run it |
| Windows | `x64` / `ARM64` | `.exe` | Run the installer |
| macOS | `Apple silicon (arm64)` / `Intel (x64)` | `.dmg` | Drag Agent HQ to Applications |

The `.deb` and `.rpm` packages pull in their dependencies, add Agent HQ to the application menu and register `agenthq://` links. Or run it from source:

```bash
npm run desktop               # build and open the desktop app
npm run desktop:dev           # the desktop app on the Vite dev server, with hot reload
npm run dist:desktop          # build installers for this host architecture into release/
npm run dist:linux:arm64      # cross-build Linux ARM64 installers with native pty prebuilds
npm run dist:linux:all        # build both Linux x64 and ARM64 installers
npm run test:install:arm64 -- release/Agent-HQ-*-linux-arm64.deb  # verify ARM64 install in QEMU
```

<p align="center"><img src="docs/screenshots/desktop.png" alt="Agent HQ desktop app on Linux answering a question through the Magpie gateway" width="900" /><br /><sub>The desktop app on Linux: Sovereign answers through a Magpie routed Claude model.</sub></p>

The desktop app runs the same UI and server inside one window, so there is nothing to start first. It shares connections and settings with the browser version (`~/.config/agent-hq`).

- **Custom title bar** in the app's design, with the project name, the live run status and an application menu; the native window buttons follow the light or dark theme.
- **Tray quick status**: click the icon beside your system's battery and network icons to see the project, task progress, measured usage, agent models and recent activity. Its Overview, Agents and Activity tabs use the app's theme; select an agent to open its configuration. Escape or clicking outside dismisses the panel. **View → Quick status** (`Ctrl+Shift+Space`, or `Cmd+Shift+Space` on macOS) opens the same panel. Some Linux tray hosts show a menu first; choose **Quick status** there.
- Closing the main window keeps Agent HQ in the tray, including when idle. Use **Quit** in the panel or application menu to exit.
- **Desktop alerts, failover order & portable profiles.** In **Settings → Models and routing**, configure custom provider failover priority (including DeepSeek HTTP `402` balance failover) and temporary-error retry limits; in **Settings → Notifications**, toggle per-event desktop alerts and subtle audio chime previews; in **Settings → Data**, export/import portable JSON settings profiles without including API keys.
- **Notifications** when a plan is ready for review or a run finishes, pauses on quota, or fails while the window is in the background.
- **Native menu**: open a project (`Ctrl+O`), switch views, command palette, zoom, full screen.
- **`agenthq://` links**: `agenthq://open?path=/abs/project` opens a project after asking you, `agenthq://view/agents` shows a view.
- **Single instance**, remembered window size and position.
- **Updates itself** from GitHub releases (AppImage, `.deb`, `.rpm`, Windows and macOS). A new version downloads in the background; an **↑ Update** pill in the title bar shows what changed and restarts into it, or waits until no agent is working. Click the **Check for updates** icon in the title bar or its pinned action in the application menu to check immediately, even with automatic checks off. The update window shows progress, errors with retry, and release notes before restarting. **Settings › Updates** sets how often it checks, whether it downloads and restarts by itself, and opens What's new. See the [desktop menu and updates guide](docs/desktop-menu-updates.md).

To publish a release, bump `version` in `package.json` and push a tag such as `v0.2.0`. `.github/workflows/release.yml` builds the installers on Linux, Windows and macOS and attaches them to the GitHub release. The builds are not code-signed yet, so Windows SmartScreen and macOS Gatekeeper warn on first launch; on macOS, right-click the app and choose **Open**.

## Testing

`npm run test:e2e` starts its own server on `127.0.0.1:5180` (override with `AGENT_HQ_E2E_PORT`) against a throwaway project in the system temp folder, with a separate config folder, so it never touches your projects or connections. The model provider is replaced by scripted responses, so no account is needed. The suite covers every view, the terminal allowlist, and a full plan → approve → run → QA → apply flow, including parallel tasks and file context.

The UI regression suite also checks role assignment and persistence, System/Light/Dark themes, permission confirmation and cancellation, QA settings, editor save/revert and keyboard shortcuts, sidebar collapse, Office lighting, and recovery from a missing view module without clearing saved data. The project picker is checked above the full app with both expanded and collapsed sidebars, including keyboard focus, folder selection and project creation. Installer and external-terminal requests are mocked so tests do not install tools or open terminal windows. The integrated terminal is tested against real shells in the browser and inside Electron, including cleanup on quit, and the project picker's type-to-filter is covered too.

Run `npm run build && AGENT_HQ_E2E_BUILT=1 npm run test:e2e` to exercise the production bundle rather than the development server. CI runs both modes. Layout checks capture Role defaults and Settings at 1000px and 1440px in light and dark themes with reduced motion; screenshots stay in `test-results/`.

Local builds retain existing hashed assets so an open desktop window can still load its views during a rebuild. If a module is unavailable, **Reload app** loads the latest entry point without clearing saved agents, conversations or settings.

To run the same flow against a real model with nothing mocked, pass an installed Ollama model: `AGENT_HQ_E2E_LIVE_MODEL=qwen2.5:7b npm run test:e2e -- live-provider` (set `AGENT_HQ_E2E_OLLAMA` if Ollama is not on `127.0.0.1:11434`), or a Magpie model: `AGENT_HQ_E2E_LIVE_PROVIDER=magpie AGENT_HQ_E2E_LIVE_MODEL=claude/claude-haiku-5-5 npm run test:e2e -- live-provider`. Without the variable the live test is skipped. Ollama answers parallel requests one at a time unless `OLLAMA_NUM_PARALLEL` is raised.

For full multi-provider live verification (`node scripts/test-live-real.mjs`), Agent HQ boots `dist-electron/server.cjs` against an isolated temp Git workspace and exercises zero-mock SSE streaming, model discovery, hybrid `nomic-embed-text` semantic memory recall, smart automatic learning (`source: 'auto'`) + uncovered-domain specialist auto-creation, a full Chromium multi-agent coding mission (Sovereign plan → worker execution → isolated Git worktree `npm test` verification → Sentinel QA approval → post-run lesson reflection), detached `/api/runs` SSE execution, and `17`-tool MCP stdio JSON-RPC 2.0 across live Magpie, Ollama, Claude Code CLI, and Codex CLI connections. Scalable Office geometry at `36` agents and `20` concurrent speakers (dynamic Annex Wings, proportional minimap, pairwise non-overlapping `[data-agent-pill]` bounding boxes, `<= 12` expanded speech-bubble cap with compact overflow indicators, and HUD search/status/wing filters in dark and light themes) is verified via `AGENT_HQ_E2E_BUILT=1 npx playwright test tests/e2e/office-scale.spec.ts`.

`npm run test:desktop` builds the desktop app and drives it with Playwright: its own server, the preload bridge (with no Node access in the page), menus, external links opening outside the app, remembered window size, and hiding to the tray during a run. It uses throwaway folders for the project, config and app data.

Desktop tests also open every view from the built app, check the role cards and Settings navigation, and simulate a missing JavaScript module to verify reload recovery. Desktop traces are stored separately in `test-results-desktop/`.

`npm run demo` makes a narrated walkthrough video of the whole app from the same scripted run, with no credit used; see [docs/demo-video.md](docs/demo-video.md).

To regenerate the README screenshots: `AGENT_HQ_SCREENSHOTS=1 npm run test:e2e -- screenshots` (web/UI suite) and `node scripts/capture-desktop-screenshots.mjs` under `xvfb-run` + `openbox` (Electron desktop views); run `node scripts/render-readme-diagrams.mjs` to regenerate the illustrated README architecture visuals (`docs/diagrams/*.png`). After changing the logo, `npm run icons` renders the app, installer and tray icons. Run `npm run test:coverage` for unit coverage across frontend, server, and Electron modules, `npm run bench:self-test` for offline Benchmark Suite v2 verification (`scripts/benchmark.mjs`), and `npm run bench:ci` for the zero-network orchestration benchmark (`scripts/bench-orchestrator.ts`). GitHub CI ([.github/workflows/ci.yml](.github/workflows/ci.yml)) runs cross-OS unit tests (`ubuntu-latest`, `windows-latest`, `macos-latest`), dependency audits, `bench:ci`, website checks, sharded dev/built E2E suites, and Electron desktop tests, alongside nightly clean-container install and Node 24 checks ([.github/workflows/nightly.yml](.github/workflows/nightly.yml)).

## Benchmarks

### Deterministic engine benchmark (`v0.30.0` — `npm run bench:ci`)

Runs with zero network on every push and pull request in GitHub CI (`scripts/bench-orchestrator.ts`) to guard routing, canvas layout, DAG scheduling, diffing, memory recall, and the 25-task Benchmark v2 reference suite against latency or correctness regressions:

| Workload | Scale | Median | Max | Budget | Result |
| --- | --- | --- | --- | --- | --- |
| `modelRouting.rankModels` | `500 models / 7 providers` | `17.72 ms` | `26.12 ms` | `500 ms` | Pass (`ranked=500`) |
| `officeBubbleLayout` | `24 concurrent agents` | `4.57 ms` | `9.71 ms` | `500 ms` | Pass (`placed=24/24`) |
| `graphLayout` | `36 agents x 4 viewports` | `0.65 ms` | `1.42 ms` | `1500 ms` | Pass (`nodes=36`) |
| `scheduler.planNextWave` | `120-task DAG` | `1.21 ms` | `1.67 ms` | `250 ms` | Pass (`scheduled=120`) |
| `lineDiff+diffParser` | `1,500-line LCS + diff` | `39.67 ms` | `45.88 ms` | `800 ms` | Pass (`+61/-60`) |
| `memory.bm25` | `3,000 lessons query` | `10.45 ms` | `17.16 ms` | `500 ms` | Pass (`hits=1, top=lsn-2999`) |
| `benchmarkV2.selfTest` | `25 sandboxed tasks` | `23.08 ms` | `23.08 ms` | `5000 ms` | Pass (`25/25 tasks`) |

### Model Benchmark Suite v2 (`2026-12-08` — 25 tiered tasks, Frontier Magpie + Local Ollama)

Measured live with `node scripts/benchmark.mjs` (`25` tasks × `1` run across `easy`, `medium`, `hard`, and `adversarial` tiers = `175` attempts) across our local Magpie gateway (`http://127.0.0.1:3425/v1`) and local Ollama (`NVIDIA GeForce RTX 3050 6GB`):

| Model | Endpoint | Passed | Pass@1 | Errors | Median latency | P95 latency | Completion tokens |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `claude/claude-sonnet-5-5` | Magpie | `25 / 25` | `100.0%` | `0` | `4,120 ms` | `9,734 ms` | `11,587` |
| `kimi-code/kimi-for-coding` | Magpie | `25 / 25` | `100.0%` | `0` | `11,043 ms` | `74,172 ms` | `41,793` |
| `claude/claude-haiku-5-5` | Magpie | `24 / 25` | `96.0%` | `0` | `5,497 ms` | `17,626 ms` | `34,386` |
| `deepseek/deepseek-flash` | Magpie | `22 / 25` | `88.0%` | `2` | `9,519 ms` | `65,086 ms` | `85,033` |
| `deepseek/deepseek-v4-pro` | Magpie | `16 / 25` | `64.0%` | `8` | `20,754 ms` | `239,006 ms` | `71,365` |
| `qwen3:4b-instruct-2507-q4_K_M` | Ollama (local) | `8 / 25` | `32.0%` | `0` | `6,367 ms` | `31,787 ms` | `11,799` |
| `qwen2.5:7b` | Ollama (local) | `5 / 25` | `20.0%` | `0` | `7,691 ms` | `19,411 ms` | `5,950` |

*Note: All `codex/*` models in Magpie returned ChatGPT Plus weekly quota exhaustion (`HTTP 429` resetting `2026-12-10 02:45 UTC-5`) during this sweep and were omitted rather than scoring 0% quota errors; `deepseek/*` errors reflect `16,384`-token reasoning budget exhaustion / `240 s` timeouts counted as failures in `Pass@1`.*

See [docs/benchmark.md](docs/benchmark.md) and [docs/benchmark-results.json](docs/benchmark-results.json) for tier breakdowns and commands to run Suite v2 against `deepseek`, `openrouter`, `openai`, `ollama`, or `magpie`.

### Held-out multi-competitor Tier 3 sweep (`2026-11-26`, measured on Agent HQ `0.24.8`)

These tables preserve the latest full 7-competitor held-out project runs against `tabsplit` 3.0 and `pulsequeue` 2.0 on their exact measured version (`Agent HQ 0.24.8`); the same isolated-worktree verification and rollback guards remain active in `v0.30.0`.

#### Python (`tabsplit` 3.0 — `241` hidden checks, `gpt-6-luna`, `medium` effort)

| Setup | Hidden total | New (`/100`) | Regr. (`/141`) | Time | Peak PSS | Notes |
| --- | --- | --- | --- | --- | --- | --- |
| **Agent HQ `0.24.8` (post-fix)** | **241/241 (100.0%)** | **100/100** | **141/141** | 882.6 s | 1815.4 MiB | Full score across `percent` (`26/26`), `settle` (`23/23`), `audit` (`14/14`), `schedule` (`24/24`), `ledger` (`8/8`), and `vague` (`5/5`); `55/55` visible tests untouched; `restorePassingCandidate` verified disk tree (`runHistory.status: "failed"`) |
| **Agent HQ `0.24.8` (baseline)** | **239/241 (99.2%)** | 98/100 | 141/141 | 707.4 s | 1699.3 MiB | Missed 1 `ledger`, 1 `vague` |
| **Codex CLI `0.172.0` (bare control)** | **239/241 (99.2%)** | 98/100 | 141/141 | 218.8 s | 772.5 MiB | Missed 2 `vague` |
| **Agent HQ `0.24.8` (worktree-verify + targeted rework)** | **238/241 (98.8%)** | 97/100 | 140/141 | 1215.9 s | 2503.3 MiB | **`completed`** (`8/8` tasks, `0` failed, `qaVerdict: "approve"`); isolated worktree checks auto-repaired 2 tasks before integration; `77/77` visible tests untouched; missed 2 `vague` & 1 pre-existing route regression |
| **Paperclip** (`codex_local`, Node `v24.22.3`) | **238/241 (98.8%)** | 97/100 | 141/141 | 299.9 s | 2415.3 MiB | Headless server + embedded Postgres; missed 1 `ledger`, 2 `vague` |
| **OpenHands** (`agent-server 1.63.1`) | **238/241 (98.8%)** | 97/100 | 141/141 | 161.0 s | 479.4 MiB | `uvx` backend via Magpie `/v1`; missed 1 `ledger`, 2 `vague` |
| **Maestro `1.0.4`** | **237/241 (98.3%)** | 96/100 | 141/141 | 165.2 s | 2020.1 MiB | Missed 1 `percent`, 1 `ledger`, 2 `vague` |
| **Agent Orchestrator `0.15.3`** | **237/241 (98.3%)** | 96/100 | 141/141 | 209.8 s | 2148.3 MiB | Executed in isolated worktree; missed 1 `percent`, 1 `ledger`, 2 `vague` |
| **Agent Teams AI `2.18.7`** | **235/241 (97.5%)** | 94/100 | 141/141 | 361.1 s | 1673.2 MiB | `codex-native` team; missed 3 `settle`, 1 `ledger`, 2 `vague` |
| **MetaGPT `11cdf46`** | **143/241 (59.3%)** | 2/100 | 141/141 | 1200.0 s (timeout) | 410.6 MiB | Blocked by an upstream Linux non-PTY pipe deadlock in `metagpt/tools/libs/terminal.py` |

#### TypeScript/Node (`pulsequeue` 2.0 — `72` held-out points across 6 modules)

| Setup | Model (`medium`) | Score (`/72`) | Time | Peak PSS | Notes |
| --- | --- | --- | --- | --- | --- |
| **Agent HQ `0.24.8` Desktop** | `anthropic:cli:claude-haiku-5-5` | **72/72 (100.0%)** | 573.4 s | **637.5 MiB** | **`completed`** (`10/10` tasks, `qaVerdict: "approve"`, `75/75` visible checks); Sentinel caught an idempotency delimiter collision before approval; lower peak PSS than bare Claude CLI |
| **Claude Code `2.1.332` alone** | `claude-haiku-5-5` | **72/72 (100.0%)** | 194.3 s | 780.5 MiB | `$0.0554` API valuation; `918.6 MiB` peak RSS |
| **Codex CLI `0.172.0` alone** | `gpt-6-luna` | **72/72 (100.0%)** | 174.8 s | 839.7 MiB | `1092 MiB` peak RSS |
| **Agent HQ `0.24.8` Desktop** | `openai:cli:gpt-6-luna` | **72/72 (100.0%)** | 1199.5 s | 1870.6 MiB | Isolated worktree check self-repaired `exporter`; bonus rework turn failed (`Codex returned no final message`) so `restorePassingCandidate` restored & re-verified `23/23` visible checks (`runHistory.status: "failed"`) |

Paradev (`2.0.11`) launched to `#/sign-in` on Linux but remained gated behind interactive OAuth login and was not run unauthenticated. On `pulsequeue` (`gpt-6-luna`), two earlier pre-fix 25-minute Agent HQ attempts timed out while solving `60/60` issue points before adding `runModifiedTests` and the QA specification-boundary guard. See [docs/competitive-study.md](docs/competitive-study.md) and [docs/desktop-comparison-protocol.md](docs/desktop-comparison-protocol.md) for methodology, token totals, earlier Tier 2 comparisons, and limits.

## Architecture and security

See **[docs/architecture.md](docs/architecture.md)** for the full system flowchart, cycle-free dependency layering rules, directory-by-directory module map, and step-by-step contributor guide.

- `src/` React 19, modular Zustand slices (`src/store/useAgentStore.ts` composing `src/store/agentSlices/{roster,mission,chatAndActivity,settings}Slice.ts` alongside standalone domain stores), and Tailwind 4.
  - **Engine (`src/engine/`):** `src/engine/liveOrchestrator.ts` serves as a cycle-free barrel facade over `src/engine/orchestrator/` (`state`, `modelCaller`, `contextBuilder`, `planning`, `taskRunner`, `proposedChanges`, `qaAndMerge`, `autoResume`, `lifecycle`), paired with `src/engine/autoLearning.ts` (smart automatic learning & auto-specialist creation) and `src/engine/threeWayMerge.ts` (deterministic 3-way conflict resolution).
  - **Scalable Office (`src/components/agents/office/`):** `officePlan.ts` (base rooms + dynamic annex wing expansion), `bubbleLayout.ts` (2D obstacle-aware solver + `<= 12` expanded bubble cap), `officeArt.tsx` (memoized SVG primitives), and `PanZoom.tsx` (shared viewport math).
- `server/` 73-route loopback HTTP/SSE API (`server/api.ts` dispatching into `server/routes/{http,workspace,providers,memoryAndProgress,terminalAndComputer}.ts`) and modular provider drivers (`server/providers.ts` over `server/providers/{types,httpTransport,catalog,cliDiscovery,cliAdapters,httpAdapters}.ts`), served as Vite middleware in development and by `server/standalone.ts` in `npm start` and the desktop app: provider connections, chat streaming, detached server-owned background runs (`server/runManager.ts` + `server/headlessRun.ts` persisted under `.agent-hq/runs/`), MCP stdio (`server/mcp.ts`, 17 tools), isolated Git worktrees (`server/taskWorkspaces.ts`), project filesystem, git and the restricted command runner. Server code does not hot-reload; restart `npm run dev` after changing it.
- `electron/` the sandboxed desktop shell (`main.ts`, `preload.ts`, `trayPanel.ts`, `trayPosition.ts`, `applicationMenu.ts`, `windowState.ts`, `stateStorage.ts`, `updater.ts`, `packageInstall.ts`, `deepLink.ts`, `cli.ts`) with native `x64` and `ARM64` installers across Linux, Windows, and macOS. The page runs sandboxed with context isolation and no Node access; it only gets a small preload bridge (status, notifications, commands). Navigation away from the app opens in your browser instead, permissions other than notifications are refused, and the built UI is served with a strict Content Security Policy.
- Agents run only inside the opened project folder. File access resolves symlinks, so a link inside the project cannot reach files outside it.
- The integrated terminal is a real shell for *you*; it is only reachable from this machine and is never available to agents. Agents and the **Agent commands** tab run allow-listed programs without a shell. Git options that write files or run helpers (`--output`, `--ext-diff`, `--textconv`, …) are refused, paths outside the project are refused (including in `--option=value`), and `npx` only runs packages that are already installed.
- The dev server listens on `127.0.0.1` only. `npm run dev:lan` also listens on the LAN; the API still accepts only loopback requests, but do not use it on an untrusted network.

## Limitations

- In the default **Ask every time** mode, agent file changes are not written to your main working tree until you apply them from the **Changes** tab (**Auto-apply** and **Full access** write QA-approved changes automatically). However, **Ask every time** still verifies candidate edits inside isolated detached Git worktrees without mutating your workspace, and combines non-overlapping same-file edits via deterministic 3-way line merge (only overlapping line conflicts remain flagged in Changes for manual review).
- **Interactive canvas missions vs. server-owned background runs:** Live multi-agent visual canvas runs (`src/engine/liveOrchestrator.ts`) remain hosted in the renderer window (journaled to `.agent-hq/run-journal.json` so closing the window preserves completed work and marks the run interrupted, or continues in the desktop tray). Detached runs launched from the **Background runs** workbench tab, `POST /api/runs`, or MCP (`agent_hq_start_background_run`) execute directly inside the Node server (`server/runManager.ts`), persist under `.agent-hq/runs/`, stream live SSE events, reconcile across server restarts, and survive browser reloads or window closes.
- A demo run exists for exploring the visualizations and is labelled `demo` everywhere it appears.
- Cost is shown when reported live by the provider (OpenRouter, Magpie `/v1/models`, Claude Code rate cards) or matched in the published first-party API fallback catalog (`server/modelPricingCatalog.ts` for standard Anthropic, OpenAI, Google Gemini, and DeepSeek models); unrecognised, custom, or fine-tuned models remain honestly unpriced (tokens shown without a fabricated `$0` price). On a subscription, API-rate valuation is an estimate and not a bill.
- **Live provider & external CLI verification boundaries:** End-to-end zero-mock live testing (`node scripts/test-live-real.mjs`) has been verified against **Magpie gateway** (`34` models), **local Ollama** (`7` models including `nomic-embed-text:latest` hybrid semantic recall), **Claude Code CLI** (`2.1.337`), and **Codex CLI** (`0.176.0`) across live SSE chat, smart automatic learning & auto-specialist creation, multi-agent Git worktree verification + Sentinel QA, detached server background runs, and `17`-tool MCP stdio. **Gemini CLI** prompt piping over `stdin` (`-p ''` + `-m <model>`) is unit-tested without OS `argv` caps, while live end-to-end execution against the external `gemini` binary still requires `gemini` to be installed and signed in locally (not installed on the verification host).
- **Multi-architecture installers & OS code-signing:** Desktop packages build for both `x64` and `ARM64` across Linux (`.deb`, `.rpm`, `AppImage`, with ELF/PE/Mach-O native `node-pty` prebuild checks, merged `x64` + `arm64` updater manifests, and Linux `arm64` `.deb` install verification under QEMU via `npm run test:install:arm64`), Windows, and macOS. Installers are **not code-signed yet**, so Windows SmartScreen and macOS Gatekeeper may warn on first launch.

## Project

- [docs/architecture.md](docs/architecture.md): modular architecture flowchart, cycle-free dependency layering, complete module map and step-by-step contributor guide.
- [docs/benchmark.md](docs/benchmark.md): Benchmark Suite v2 (25 tiered coding tasks) and deterministic CI engine benchmarks (`npm run bench:ci`).
- [docs/cli-and-api.md](docs/cli-and-api.md): CLI options, headless `--serve` mode, Unix man pages, environment variables and local HTTP/SSE API overview.
- [docs/man/](docs/man/): troff Unix man pages (`agent-hq(1)`, `agent-hq-config(5)`, `agent-hq-api(7)`).
- [docs/github-administration.md](docs/github-administration.md): saved GitHub settings, branch protection, security, Pages and release checklist.
- [docs/security-review.md](docs/security-review.md): dependency and code-scanning alert review, fixes and verification boundaries.
- [ROADMAP.md](ROADMAP.md): what is planned and the criteria for each item.
- [docs/competitive-study.md](docs/competitive-study.md): source study and graded live Tier 2 / Tier 3 benchmark comparisons across seven open-source competitors, plus what the results do and do not show.
- [CONTRIBUTING.md](CONTRIBUTING.md): how to set up, test and send a pull request.
- [CHANGELOG.md](CHANGELOG.md): every release.

## License

[MIT](LICENSE). Use it, change it and ship it, keeping the copyright notice.
