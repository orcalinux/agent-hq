import fs from 'fs';
import path from 'path';
import type { ViewMode } from '../src/types';

export type ManTopic = '1' | '5' | '7';

export type CliRunMode = 'ask' | 'plan' | 'build';

export interface ParsedCliArgs {
  action: 'gui' | 'help' | 'version' | 'man' | 'serve' | 'mcp' | 'run';
  manTopic?: ManTopic;
  workspace?: string;
  view?: ViewMode;
  deepLink?: string;
  port?: number;
  lan?: boolean;
  json?: boolean;
  prompt?: string;
  mode?: CliRunMode;
  model?: string;
  verify?: string;
  apply?: boolean;
  worktree?: boolean;
  goal?: string;
  continueGoal?: boolean;
  error?: string;
}

const VALID_VIEWS: readonly ViewMode[] = ['workspace', 'agents', 'tasks', 'reports', 'growth', 'connections', 'settings'];
const VALID_RUN_MODES: readonly CliRunMode[] = ['ask', 'plan', 'build'];

function defaultExistsDir(target: string): boolean {
  try {
    return fs.statSync(target).isDirectory();
  } catch {
    return false;
  }
}

function parseManTopic(raw: string | undefined): ManTopic | null {
  if (!raw) return '1';
  const normalized = raw.trim().toLowerCase();
  if (normalized === '1' || normalized === 'cli' || normalized === 'agent-hq') return '1';
  if (normalized === '5' || normalized === 'config' || normalized === 'agent-hq-config') return '5';
  if (normalized === '7' || normalized === 'api' || normalized === 'agent-hq-api') return '7';
  return null;
}

function parsePort(raw: string | undefined): number | null {
  if (!raw || !/^\d+$/.test(raw.trim())) return null;
  const n = Number(raw.trim());
  return Number.isSafeInteger(n) && n >= 0 && n <= 65535 ? n : null;
}

function parseView(raw: string | undefined): ViewMode | null {
  if (!raw) return null;
  const v = raw.trim().toLowerCase() as ViewMode;
  return (VALID_VIEWS as readonly string[]).includes(v) ? v : null;
}

/**
 * Parses Agent HQ CLI flags while ignoring Chromium/Electron/Playwright flags
 * (such as `--no-sandbox`, `--remote-debugging-port=...`, or `--user-data-dir=...`).
 */
export function parseCliArgs(
  argv: string[],
  opts: { isDefaultApp?: boolean; isPackaged?: boolean; existsDir?: (p: string) => boolean; cwd?: string } = {},
): ParsedCliArgs {
  const cwd = opts.cwd ?? process.cwd();
  const existsDir = opts.existsDir ?? defaultExistsDir;
  const second = argv[1] ?? '';
  const skipTwo = !opts.isPackaged && (Boolean(opts.isDefaultApp) || second === '.' || /\.(?:[cm]?js|ts)$/i.test(second));
  const args = argv.slice(skipTwo ? 2 : 1);

  const out: ParsedCliArgs = { action: 'gui' };
  const promptParts: string[] = [];

  const takeValue = (flag: string, i: number, inline?: string): { value?: string; nextIndex: number; missing?: boolean } => {
    if (inline !== undefined) return { value: inline, nextIndex: i };
    const next = args[i + 1];
    if (next === undefined || next.startsWith('-')) return { nextIndex: i, missing: true };
    return { value: next, nextIndex: i + 1 };
  };

  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (!arg) continue;

    if (arg === '--') {
      if (out.action === 'run') {
        promptParts.push(...args.slice(i + 1).filter(Boolean));
        break;
      }
      const rest = args[i + 1];
      if (rest && !out.workspace && existsDir(path.resolve(cwd, rest))) out.workspace = path.resolve(cwd, rest);
      break;
    }

    if (arg === '-h' || arg === '--help') {
      out.action = 'help';
      return out;
    }
    if (arg === '-V' || arg === '--version') {
      out.action = 'version';
      return out;
    }
    if (arg === '--serve') {
      out.action = 'serve';
      continue;
    }
    if (arg === '--mcp' || (arg === 'mcp' && out.action === 'gui')) {
      out.action = 'mcp';
      continue;
    }
    if (arg === 'run' && out.action === 'gui') {
      out.action = 'run';
      continue;
    }
    if (arg === '--lan') {
      out.lan = true;
      continue;
    }
    if (arg === '--json') {
      out.json = true;
      continue;
    }
    if (arg === '--apply') {
      out.apply = true;
      continue;
    }
    if (arg === '--worktree') {
      out.worktree = true;
      continue;
    }
    if (arg === '--continue') {
      out.continueGoal = true;
      continue;
    }

    if (arg === '--goal' || arg.startsWith('--goal=')) {
      const inline = arg.startsWith('--goal=') ? arg.slice('--goal='.length) : undefined;
      const picked = takeValue('--goal', i, inline);
      if (picked.missing || !picked.value?.trim()) return { ...out, error: '--goal requires a progress goal ID.' };
      out.goal = picked.value.trim();
      i = picked.nextIndex;
      continue;
    }

    if (arg === '--mode' || arg.startsWith('--mode=')) {
      const inline = arg.startsWith('--mode=') ? arg.slice('--mode='.length) : undefined;
      const picked = takeValue('--mode', i, inline);
      if (picked.missing || !picked.value) return { ...out, error: `--mode requires one of: ${VALID_RUN_MODES.join(', ')}.` };
      const mode = picked.value.trim().toLowerCase() as CliRunMode;
      if (!(VALID_RUN_MODES as readonly string[]).includes(mode)) {
        return { ...out, error: `Unknown mode "${picked.value}". Use one of: ${VALID_RUN_MODES.join(', ')}.` };
      }
      out.mode = mode;
      i = picked.nextIndex;
      continue;
    }

    if (arg === '--model' || arg.startsWith('--model=')) {
      const inline = arg.startsWith('--model=') ? arg.slice('--model='.length) : undefined;
      const picked = takeValue('--model', i, inline);
      if (picked.missing || !picked.value?.trim()) return { ...out, error: '--model requires a <provider:model> reference.' };
      out.model = picked.value.trim();
      i = picked.nextIndex;
      continue;
    }

    if (arg === '--verify' || arg.startsWith('--verify=')) {
      const inline = arg.startsWith('--verify=') ? arg.slice('--verify='.length) : undefined;
      const picked = takeValue('--verify', i, inline);
      if (picked.missing || !picked.value?.trim()) return { ...out, error: '--verify requires a command string.' };
      out.verify = picked.value.trim();
      i = picked.nextIndex;
      continue;
    }

    if (arg === '--man' || arg.startsWith('--man=')) {
      const inline = arg.startsWith('--man=') ? arg.slice('--man='.length) : undefined;
      let rawTopic = inline;
      if (rawTopic === undefined && args[i + 1] && !args[i + 1].startsWith('-')) {
        rawTopic = args[i + 1];
        i += 1;
      }
      const topic = parseManTopic(rawTopic);
      if (!topic) {
        return { ...out, error: `Unknown man page topic "${rawTopic}". Use 1 (cli), 5 (config), or 7 (api).` };
      }
      out.action = 'man';
      out.manTopic = topic;
      return out;
    }

    if (arg === '--port' || arg.startsWith('--port=')) {
      const inline = arg.startsWith('--port=') ? arg.slice('--port='.length) : undefined;
      const picked = takeValue('--port', i, inline);
      if (picked.missing) return { ...out, error: '--port requires a port number (0-65535).' };
      const port = parsePort(picked.value);
      if (port === null) return { ...out, error: `Invalid port "${picked.value}". Expected 0-65535.` };
      out.port = port;
      i = picked.nextIndex;
      continue;
    }

    if (arg === '-w' || arg === '--workspace' || arg.startsWith('--workspace=') || arg === '--open' || arg.startsWith('--open=')) {
      const inline = arg.includes('=') ? arg.slice(arg.indexOf('=') + 1) : undefined;
      const picked = takeValue(arg.split('=')[0], i, inline);
      if (picked.missing || !picked.value) return { ...out, error: `${arg.split('=')[0]} requires a directory path.` };
      out.workspace = path.resolve(cwd, picked.value);
      i = picked.nextIndex;
      continue;
    }

    if (arg === '--view' || arg.startsWith('--view=')) {
      const inline = arg.startsWith('--view=') ? arg.slice('--view='.length) : undefined;
      const picked = takeValue('--view', i, inline);
      if (picked.missing) return { ...out, error: `--view requires one of: ${VALID_VIEWS.join(', ')}.` };
      const view = parseView(picked.value);
      if (!view) return { ...out, error: `Unknown view "${picked.value}". Use one of: ${VALID_VIEWS.join(', ')}.` };
      out.view = view;
      i = picked.nextIndex;
      continue;
    }

    if (arg.startsWith('agenthq://')) {
      out.deepLink = arg;
      continue;
    }

    if (arg.startsWith('-')) {
      // Ignore Chromium/Electron flags (--no-sandbox, --user-data-dir=..., etc.).
      continue;
    }

    if (out.action === 'run') {
      promptParts.push(arg);
    } else if (!out.workspace && existsDir(path.resolve(cwd, arg))) {
      out.workspace = path.resolve(cwd, arg);
    }
  }

  if (out.action === 'run') {
    const joined = promptParts.join(' ').trim();
    if (!joined && !out.continueGoal) return { ...out, error: 'run requires a prompt string (or --continue).' };
    if (joined) out.prompt = joined;
  }

  return out;
}

export function manPageFilename(topic: ManTopic): string {
  if (topic === '5') return 'agent-hq-config.5';
  if (topic === '7') return 'agent-hq-api.7';
  return 'agent-hq.1';
}

export function findManPageFile(topic: ManTopic, searchDirs: string[]): string | null {
  const filename = manPageFilename(topic);
  for (const dir of searchDirs) {
    if (!dir) continue;
    const candidate = path.join(dir, filename);
    try {
      if (fs.statSync(candidate).isFile()) return candidate;
    } catch {
      /* keep looking */
    }
  }
  return null;
}

export function formatCliHelp(version: string): string {
  return `Agent HQ ${version} — Local command center and HTTP/SSE runtime for AI coding teams

Usage:
  agent-hq [OPTIONS] [PROJECT_DIR | agenthq://...]
  agent-hq run "<prompt>" [RUN OPTIONS]
  agent-hq mcp [--workspace <dir>]
  npm start -- [OPTIONS | run "<prompt>" | mcp]

Options:
  -h, --help                Show this help text and exit
  -V, --version             Print the version and exit
  -w, --workspace <dir>     Pin the active workspace directory (same as --open)
      --open <dir>          Open or focus a project folder
      --view <name>         Open a view: workspace|agents|tasks|reports|growth|connections|settings
      --serve               Start the standalone local HTTP/SSE API and UI server without GUI
      --port <n>            Port for --serve (0 picks a free port; default: 5173 or PORT env)
      --lan                 Bind --serve to 0.0.0.0 (API still accepts loopback requests only)
      --json                Print structured JSON output for --serve or run
      --mcp                 Start a JSON-RPC 2.0 MCP server over stdio (same as "mcp")
      --mode <mode>         Headless run mode: ask (default), plan, or build
      --model <provider:id> Model reference for headless "run" (e.g. openai:gpt-5.1)
      --verify <cmd>        Run allow-listed verification command in isolated worktree during "run"
      --apply               Write verified non-conflicting changes to workspace in headless "build" mode
      --worktree            Stage candidate changes in an isolated Git worktree during headless "run"
      --goal <id>           Target a persistent progress goal in headless "run"
      --continue            Continue from the active progress goal's latest checkpoint
      --man [topic]         Show manual page: 1|cli (default), 5|config, or 7|api

Environment:
  AGENT_HQ_WORKSPACE        Fix the workspace folder and lock in-app switching
  AGENT_HQ_CONFIG_DIR       Override config directory (default: ~/.config/agent-hq)
  AGENT_HQ_ALLOWED_ENDPOINTS  Comma-separated remote Ollama/Magpie origin allowlist
  MAGPIE_GATEWAY            Magpie gateway URL (default: from gateway.json or 127.0.0.1:3425)
  OLLAMA_HOST               Ollama base URL (default: http://127.0.0.1:11434)
  PORT                      Default HTTP port for npm start (default: 5173)

Documentation:
  man agent-hq              Command-line, desktop, chat commands, and allowlisted tools
  man 5 agent-hq-config     Config files, secrets encryption, project memory, and journals
  man 7 agent-hq-api        Complete HTTP & SSE API reference for building on Agent HQ
`;
}
