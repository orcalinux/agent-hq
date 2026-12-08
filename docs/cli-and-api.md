# CLI, Man Pages, and Local HTTP/SSE API

Agent HQ includes full Unix manual pages (`agent-hq(1)`, `agent-hq-config(5)`, and `agent-hq-api(7)`), desktop/headless CLI options, and a loopback HTTP/SSE API so developers can script workflows or build tools on top of Agent HQ.

## Unix Man Pages

On Debian/Ubuntu (`.deb`) and Fedora/RHEL (`.rpm`) packages, the manual pages are installed directly into `/usr/share/man`:

```bash
man agent-hq              # CLI options, headless run, MCP stdio, deep links, chat commands
man 5 agent-hq-config     # config.json, secret.key, worktrees, runs, memory, progress ledger, packs
man 7 agent-hq-api        # All 72 loopback HTTP & SSE endpoints, OpenAPI 3.1, 17 MCP tools & examples
```

You can also open any page directly from the binary, from source, or with `man -l`:

```bash
agent-hq --man            # same as --man cli / --man 1
agent-hq --man config     # configuration & storage formats (section 5)
agent-hq --man api        # HTTP & SSE API reference (section 7)

# Or from a source checkout:
npm start -- --man api
man -l docs/man/agent-hq.1
```

## CLI Usage & Options

```text
agent-hq [OPTIONS] [PROJECT_DIR | agenthq://...]
agent-hq run "<prompt>" [RUN OPTIONS]
agent-hq mcp [--workspace <dir>]
npm start -- [OPTIONS | run "<prompt>" | mcp]
```

| Flag / Command | Description |
| --- | --- |
| `-h`, `--help` | Print command-line help and exit |
| `-V`, `--version` | Print installed version and exit |
| `-w`, `--workspace <dir>`, `--open <dir>` | Open or pin a project workspace directory (`AGENT_HQ_WORKSPACE` on startup; focuses existing window on second launch) |
| `--view <name>` | Focus a view (`workspace`, `agents`, `tasks`, `reports`, `growth`, `connections`, `settings`) |
| `--serve` | Run headless HTTP/SSE API + built UI server without GUI windows or tray |
| `--port <n>` | HTTP port for `--serve` or `npm start` (`0` picks an ephemeral free port) |
| `--lan` | Bind listener to `0.0.0.0` (`/api/*` still requires loopback `127.0.0.1` / `::1`) |
| `--json` | Output structured JSON (`--serve` startup metadata or `run` result) |
| `mcp`, `--mcp` | Run a zero-dependency JSON-RPC 2.0 MCP stdio server (`2024-11-05`) |
| `run "<prompt>"` | Execute a single prompt or orchestrated multi-task build headlessly |
| `--mode <ask\|plan\|build>` | Headless `run` execution mode (`ask` default, `plan` JSON, `build` DAG waves) |
| `--model <provider:model>` | Explicit model reference for `run` (uses first connected model when omitted) |
| `--verify <cmd>` | Allow-listed command run inside an isolated detached Git worktree before `--apply` |
| `--apply` | Write verified non-conflicting changes into the workspace in headless `build` mode |
| `--worktree` | Force isolated detached Git worktree staging in headless `build` mode |
| `--goal <id>` | Bind headless `run` to a persistent progress goal ID in `.agent-hq/progress/goals.json` |
| `--continue` | Synthesize continuation prompt from the active goal's open items and latest checkpoint (can omit `<prompt>`) |
| `--man [topic]` | Render man page (`1`/`cli`, `5`/`config`, `7`/`api`) |

## Building on Top of Agent HQ

### OpenAPI 3.1 & Headless HTTP/SSE API

Run the backend headlessly on an ephemeral port, inspect its OpenAPI 3.1 schema, or drive endpoints from scripts:

```bash
INFO=$(agent-hq --serve --port 0 --workspace /path/to/repo --json)
URL=$(printf '%s' "$INFO" | node -e "console.log(JSON.parse(require('fs').readFileSync(0,'utf8')).url)")

curl -sf "$URL/api/health"
curl -sf "$URL/api/openapi.json"
curl -sf "$URL/api/connections"
curl -sf -X POST "$URL/api/runs" \
  -H "Content-Type: application/json" \
  -d '{"prompt":"Audit input validation","mode":"build","verify":"npm test","worktree":true}'
curl -sf -X POST "$URL/api/workspace/execute" \
  -H "Content-Type: application/json" \
  -d '{"command":"git status"}'
```

### Headless CLI Runner (`run`) & MCP Stdio Server (`--mcp`)

```bash
# Headless build with worktree verification and guarded apply:
agent-hq run "Add input validation" --mode build --verify "npm test" --apply --json

# Continue the active persistent progress goal from its latest checkpoint:
agent-hq run --continue --mode build --verify "npm test" --apply --json

# Expose 17 Agent HQ tools (including agent_hq_start_background_run & agent_hq_get_background_run) over MCP stdio:
agent-hq --mcp --workspace /path/to/repo
```

### API Surface Overview (72 routes — see `man 7 agent-hq-api` for full schemas)

- **Health, Schema & Crash Recovery**: `GET /api/health`, `GET /api/openapi.json`, `GET/PUT/DELETE /api/runs/journal`
- **Server-Owned Background Runs**: `GET /api/runs`, `POST /api/runs`, `GET /api/runs/detail`, `GET /api/runs/stream` (`text/event-stream`), `POST /api/runs/cancel`, `POST /api/runs/apply`
- **Persistent Progress Tracker**: `GET /api/progress`, `POST /api/progress/goals`, `PATCH /api/progress/goal`, `DELETE /api/progress/goal`, `POST /api/progress/checkpoint`, `POST /api/progress/context`, `PUT /api/progress/settings`
- **Providers & Streaming Chat**: `GET /api/connections`, `GET /api/connections/detect`, `GET /api/agents/updates`, `POST /api/connections/{test,connect,disconnect,refresh}`, `POST /api/models/rescan`, `POST /api/chat` (`text/event-stream`)
- **Workspace & Safe Execution**: `GET /api/workspace`, `POST /api/workspace/root`, `GET /api/fs/browse`, `POST /api/workspace/{create,clone,upload,execute,open-terminal}`, `GET /api/workspace/{files,git,allowed-commands}`, `GET/PUT/DELETE /api/workspace/file`
- **Isolated Worker Worktrees**: `GET/PUT /api/workers/settings`, `POST /api/workers/{stage,verify}`
- **Project Memory & Hybrid Search**: `GET /api/memory`, `GET /api/memory/status`, `POST /api/memory/lessons`, `PATCH/DELETE /api/memory/lesson`, `POST /api/memory/{search,context,embedding,reindex}`, `POST /api/memory/embedding/pull`
- **Interactive PTY Terminals**: `GET/POST /api/terminal/sessions`, `GET /api/terminal/stream` (SSE), `POST /api/terminal/{input,resize,close}`
- **Magpie Gateway & Computer Access**: `GET /api/magpie/quotas`, `POST /api/magpie/groups`, `POST /api/magpie/groups/remove`, `GET /api/computer/status`, `PUT /api/computer/access`, `GET /api/computer/tools`, `POST /api/computer/call`
- **Typography & Fonts**: `GET /api/fonts`, `POST /api/fonts/install`, `DELETE /api/fonts`, `GET /api/fonts/file`

### Important Environment Variables

- `AGENT_HQ_WORKSPACE` — Pins the workspace folder and locks switching in UI/API (HTTP 409).
- `AGENT_HQ_CONFIG_DIR` — Overrides `~/.config/agent-hq` for config, sealed `secret.key`, and worktree storage.
- `AGENT_HQ_USER_DATA` — Overrides Electron profile storage (`~/.config/Agent HQ`).
- `AGENT_HQ_ALLOWED_ENDPOINTS` — Comma-separated allowed remote origins for Ollama or Magpie gateways.
- `MAGPIE_GATEWAY`, `MAGPIE_API_KEY`, `OLLAMA_HOST`, `PORT`, `TERMINAL`, `AGENT_HQ_NO_UPDATES`, `AGENT_HQ_NO_KEYCHAIN`, `AGENT_HQ_HIDDEN`, `AGENT_HQ_SKIP_QUIT_CONFIRM`.

Source man pages live in [docs/man/](man/).
