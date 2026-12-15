import { execFile } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import type { ConnectionMethod, ProviderId, StoredConnection } from '../config';
import { claudeModelChoices } from '../cliModelIdentity';
import { withKnownPricing } from '../modelPricingCatalog';
import { apiKeyFor, magpieEndpoint, magpieHeaders, parseDeepSeekModels, parseMagpieModels } from './catalog';
import { httpJson } from './httpTransport';
import type { CliInfo, DeepSeekModelEntry, MagpieModelEntry, ModelInfo } from './types';

/** Ensures the parent directory of an absolute binary path is included on PATH during child execution. */
export function envFor(binary: string): NodeJS.ProcessEnv {
  if (!path.isAbsolute(binary)) return process.env;
  const dir = path.dirname(binary);
  const current = process.env.PATH || '';
  return current.split(path.delimiter).includes(dir) ? process.env : { ...process.env, PATH: dir + path.delimiter + current };
}

/** Executes a CLI subprocess directly without a shell and captures exit code and output. */
export function run(
  file: string,
  args: string[],
  opts: { timeoutMs?: number; cwd?: string; input?: string } = {},
): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    const child = execFile(
      file,
      args,
      { timeout: opts.timeoutMs ?? 4000, cwd: opts.cwd, maxBuffer: 4 * 1024 * 1024, env: envFor(file), shell: false },
      (error, stdout, stderr) => {
        const code = error ? (typeof error.code === 'number' ? error.code : 1) : 0;
        resolve({ code, stdout: String(stdout ?? ''), stderr: String(stderr ?? '') || (error && !stdout ? error.message : '') });
      },
    );
    if (opts.input !== undefined) {
      child.stdin?.end(opts.input);
    }
  });
}

function nodeVersionBins(root: string): string[] {
  try {
    return fs
      .readdirSync(root)
      .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
      .map((v) => path.join(root, v, 'bin'));
  } catch {
    return [];
  }
}

/** Common install locations that are often missing from the PATH of a process started outside a login shell. */
function extraBinDirs(): string[] {
  const home = os.homedir();
  return [
    path.join(home, '.local', 'bin'),
    path.join(home, '.claude', 'local'),
    path.join(home, '.npm-global', 'bin'),
    path.join(home, '.bun', 'bin'),
    path.join(home, '.volta', 'bin'),
    path.join(home, '.yarn', 'bin'),
    ...nodeVersionBins(path.join(home, '.nvm', 'versions', 'node')),
    ...nodeVersionBins(path.join(home, '.config', 'nvm', 'versions', 'node')),
    ...(process.env.NVM_DIR ? nodeVersionBins(path.join(process.env.NVM_DIR, 'versions', 'node')) : []),
    '/usr/local/bin',
    '/opt/homebrew/bin',
    '/usr/lib/chatgpt/resources',
    '/Applications/ChatGPT.app/Contents/Resources',
  ];
}

/** Locates an executable binary on PATH or common developer tool directories. */
export function findOnPath(binary: string): string | undefined {
  if (!binary) return undefined;
  const dirs = (process.env.PATH || '').split(path.delimiter);
  const exts = process.platform === 'win32' && !path.extname(binary)
    ? (process.env.PATHEXT || '.EXE;.CMD;.BAT;.COM').split(';').filter(Boolean)
    : [''];
  for (const dir of [...dirs, ...extraBinDirs()]) {
    if (!dir) continue;
    for (const ext of exts) {
      const candidate = path.join(dir, `${binary}${ext}`);
      try {
        fs.accessSync(candidate, process.platform === 'win32' ? fs.constants.F_OK : fs.constants.X_OK);
        if (fs.statSync(candidate).isFile()) return candidate;
      } catch {
        // not here
      }
    }
  }
  return undefined;
}

const CLI_PURPOSE: Record<string, { purpose: string; executionSupported: boolean }> = {
  claude: { purpose: 'Claude Code CLI — model execution with its own sign-in', executionSupported: true },
  codex: { purpose: 'OpenAI Codex CLI — model execution with its own sign-in', executionSupported: true },
  gemini: { purpose: 'Gemini CLI — model execution with its own sign-in', executionSupported: true },
  ollama: { purpose: 'Ollama — local model runtime (used through its HTTP endpoint)', executionSupported: true },
  gh: { purpose: 'GitHub CLI — repository tooling (not a model provider)', executionSupported: false },
  agy: { purpose: 'Detected, but Agent HQ has no supported non-interactive integration for it', executionSupported: false },
};

export const DETECTED_CLIS = ['claude', 'codex', 'gemini', 'ollama', 'gh', 'agy'];

/** Detects whether a developer CLI is installed, its version, and its authentication status. */
export async function detectCli(binary: string): Promise<CliInfo> {
  const meta = CLI_PURPOSE[binary] ?? { purpose: 'Developer CLI', executionSupported: false };
  const binPath = findOnPath(binary);
  if (!binPath) return { binary, detected: false, executionSupported: meta.executionSupported, purpose: meta.purpose };
  const ver = await run(binPath, ['--version'], { timeoutMs: 4000 });
  const version = (ver.stdout || ver.stderr).split('\n').find((l) => l.trim())?.trim().slice(0, 80);
  const info: CliInfo = {
    binary,
    detected: true,
    path: binPath,
    version,
    executionSupported: meta.executionSupported,
    purpose: meta.purpose,
  };
  if (binary === 'gh') {
    const auth = await run(binPath, ['auth', 'status'], { timeoutMs: 6000 });
    const text = (auth.stdout + auth.stderr).trim();
    const account = text.match(/account\s+(\S+)/i)?.[1] || text.match(/as\s+(\S+)/i)?.[1];
    info.auth = { checked: true, ok: auth.code === 0, detail: auth.code === 0 ? `Signed in${account ? ` as ${account}` : ''}` : 'Not signed in (run "gh auth login")' };
  } else if (binary === 'codex') {
    const auth = await run(binPath, ['login', 'status'], { timeoutMs: 6000 });
    const text = (auth.stdout + auth.stderr).trim().split('\n')[0];
    info.auth = { checked: true, ok: auth.code === 0, detail: auth.code === 0 ? text || 'Signed in' : 'Not signed in (run "codex login")' };
  } else if (binary === 'claude' || binary === 'gemini') {
    info.auth = { checked: false, detail: 'Sign-in is confirmed by running a test prompt.' };
  }
  return info;
}

/** Resolves the fixed CLI binary path for providers that support CLI execution. */
export function providerCliPath(id: ProviderId): string | undefined {
  switch (id) {
    case 'anthropic': return findOnPath('claude');
    case 'openai': return findOnPath('codex');
    case 'google': return findOnPath('gemini');
    default: return undefined;
  }
}

/** Models the signed-in Codex account can use, from the Codex CLI's own model cache. */
export function codexCachedModels(): Array<[string, string, number | undefined]> {
  const home = process.env.CODEX_HOME || path.join(os.homedir(), '.codex');
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(home, 'models_cache.json'), 'utf8')) as {
      models?: Array<{ slug?: string; display_name?: string; visibility?: string; context_window?: number }>;
    };
    return (raw.models ?? [])
      .filter((m) => m.slug && !m.slug.includes('/') && (m.visibility ?? 'list') === 'list')
      .map((m) => [m.slug!, (m.display_name || m.slug!) + ' · Codex CLI', m.context_window]);
  } catch {
    return [];
  }
}

/** Lists selectable CLI model entries for a CLI-connected provider. */
export function cliModels(conn: StoredConnection, cwd: string): ModelInfo[] {
  if (conn.providerId === 'anthropic') {
    return claudeModelChoices(conn, cwd).map((model) => ({
      ...model,
      ref: `anthropic:cli:${model.id}`,
      id: `cli:${model.id}`,
      providerId: 'anthropic',
      via: 'cli',
    }));
  }
  const codex = conn.providerId === 'openai' ? codexCachedModels() : [];
  const aliases: Partial<Record<ProviderId, Array<[string, string]>>> = {
    openai: [['default', 'Codex CLI (configured default model)'], ...codex.map(([id, name]) => [id, name] as [string, string])],
    google: [['default', 'Gemini CLI (configured default model)']],
  };
  const contextOf = new Map(codex.map(([id, , ctx]) => [id, ctx]));
  return (aliases[conn.providerId] ?? []).map(([id, name]) => ({
    ...(contextOf.get(id) ? { contextWindow: contextOf.get(id) } : {}),
    ref: `${conn.providerId}:cli:${id}`,
    providerId: conn.providerId,
    id: `cli:${id}`,
    name,
    via: 'cli' as const,
    capabilities: ['chat'],
  }));
}

const OPENAI_NON_CHAT = /(embedding|whisper|tts|dall-e|moderation|davinci|babbage|image|audio|realtime|transcribe|search|computer-use|sora)/i;

async function discoverOpenRouterModels(key: string, method: ConnectionMethod): Promise<ModelInfo[]> {
  await httpJson('https://openrouter.ai/api/v1/key', { headers: { authorization: `Bearer ${key}` } });
  const data = (await httpJson('https://openrouter.ai/api/v1/models', {
    headers: { authorization: `Bearer ${key}` },
    timeoutMs: 20_000,
  })) as {
    data?: Array<{ id: string; name?: string; context_length?: number; pricing?: { prompt?: string; completion?: string } }>;
  };
  return (data.data ?? []).map((m) => {
    const inP = Number(m.pricing?.prompt);
    const outP = Number(m.pricing?.completion);
    return {
      ref: `openrouter:${m.id}`,
      providerId: 'openrouter',
      id: m.id,
      name: m.name || m.id,
      via: method,
      contextWindow: m.context_length,
      capabilities: ['chat'],
      pricing:
        Number.isFinite(inP) && Number.isFinite(outP) && inP >= 0 && outP >= 0
          ? { inputPerM: inP * 1_000_000, outputPerM: outP * 1_000_000, source: 'provider' as const }
          : undefined,
    };
  });
}

async function discoverOllamaModels(conn: StoredConnection): Promise<ModelInfo[]> {
  const base = (conn.endpointUrl || 'http://127.0.0.1:11434').replace(/\/+$/, '');
  const data = (await httpJson(`${base}/api/tags`, { timeoutMs: 5000 })) as {
    models?: Array<{ name: string; details?: { parameter_size?: string } }>;
  };
  const models = data.models ?? [];
  return Promise.all(
    models.map(async (m) => {
      let contextWindow: number | undefined;
      let capabilities: string[] = ['chat'];
      try {
        const show = (await httpJson(`${base}/api/show`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ model: m.name }),
          timeoutMs: 5000,
        })) as { model_info?: Record<string, unknown>; capabilities?: string[] };
        const ctxKey = Object.keys(show.model_info ?? {}).find((k) => k.endsWith('.context_length'));
        if (ctxKey) contextWindow = Number(show.model_info?.[ctxKey]) || undefined;
        if (Array.isArray(show.capabilities) && show.capabilities.length) {
          capabilities = show.capabilities.map((c) => (c === 'completion' ? 'chat' : c));
        }
      } catch {
        // details are optional
      }
      return {
        ref: `ollama:${m.name}`,
        providerId: 'ollama',
        id: m.name,
        name: m.details?.parameter_size ? `${m.name} (${m.details.parameter_size})` : m.name,
        via: conn.method,
        contextWindow,
        capabilities,
        pricing: { inputPerM: 0, outputPerM: 0, source: 'local' as const },
      };
    }),
  );
}

function requireApiKey(key: string | undefined): string {
  if (!key) throw new Error('No API key available.');
  return key;
}

async function discoverAnthropicModels(key: string, method: ConnectionMethod): Promise<ModelInfo[]> {
  const data = (await httpJson('https://api.anthropic.com/v1/models?limit=100', {
    headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01' },
  })) as { data?: Array<{ id: string; display_name?: string }> };
  return (data.data ?? []).map((m) => withKnownPricing({
    ref: `anthropic:${m.id}`,
    providerId: 'anthropic',
    id: m.id,
    name: m.display_name || m.id,
    via: method,
    capabilities: ['chat'],
  }));
}

async function discoverOpenAIModels(key: string, method: ConnectionMethod): Promise<ModelInfo[]> {
  const data = (await httpJson('https://api.openai.com/v1/models', {
    headers: { authorization: `Bearer ${key}` },
  })) as { data?: Array<{ id: string }> };
  return (data.data ?? [])
    .filter((m) => !OPENAI_NON_CHAT.test(m.id))
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((m) => withKnownPricing({ ref: `openai:${m.id}`, providerId: 'openai', id: m.id, name: m.id, via: method, capabilities: ['chat'] }));
}

async function discoverGoogleModels(key: string, method: ConnectionMethod): Promise<ModelInfo[]> {
  const data = (await httpJson('https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000', {
    headers: { 'x-goog-api-key': key },
  })) as {
    models?: Array<{ name: string; displayName?: string; inputTokenLimit?: number; supportedGenerationMethods?: string[] }>;
  };
  return (data.models ?? [])
    .filter((m) => m.supportedGenerationMethods?.includes('generateContent'))
    .map((m) => {
      const id = m.name.replace(/^models\//, '');
      return withKnownPricing({
        ref: `google:${id}`,
        providerId: 'google',
        id,
        name: m.displayName || id,
        via: method,
        contextWindow: m.inputTokenLimit,
        capabilities: ['chat'],
      });
    });
}

/** Discovers available models for a connected provider via CLI caches or provider HTTP APIs. */
export async function discoverModels(conn: StoredConnection, cwd = ''): Promise<ModelInfo[]> {
  const { providerId, method } = conn;
  if (method === 'cli') return cliModels(conn, cwd);
  const key = apiKeyFor(conn);
  switch (providerId) {
    case 'anthropic':
      return discoverAnthropicModels(requireApiKey(key), method);
    case 'openai':
      return discoverOpenAIModels(requireApiKey(key), method);
    case 'google':
      return discoverGoogleModels(requireApiKey(key), method);
    case 'deepseek': {
      const data = (await httpJson('https://api.deepseek.com/models', {
        headers: { authorization: `Bearer ${requireApiKey(key)}` },
      })) as { data?: DeepSeekModelEntry[] };
      return parseDeepSeekModels(data, method).map(withKnownPricing);
    }
    case 'openrouter':
      return discoverOpenRouterModels(requireApiKey(key), method);
    case 'ollama':
      return discoverOllamaModels(conn);
    case 'magpie': {
      const base = (conn.endpointUrl || magpieEndpoint()).replace(/\/+$/, '');
      const data = (await httpJson(`${base}/v1/models`, { headers: magpieHeaders(), timeoutMs: 5000 })) as { data?: MagpieModelEntry[] };
      return parseMagpieModels(data, method);
    }
    default:
      return [];
  }
}
