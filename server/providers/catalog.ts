import fs from 'fs';
import os from 'os';
import path from 'path';
import type { ConnectionMethod, ProviderId, StoredConnection } from '../config';
import { endpointFromHost, validateEndpoint } from '../network';
import type { ModelPricing } from '../../src/types/model';
import type { DeepSeekModelEntry, MagpieModelEntry, ModelInfo, ProviderDescriptor } from './types';

export const PROVIDERS: ProviderDescriptor[] = [
  {
    id: 'anthropic',
    name: 'Anthropic',
    methods: ['api_key', 'env_key', 'cli'],
    envVars: ['ANTHROPIC_API_KEY'],
    cliBinary: 'claude',
    docsUrl: 'https://docs.anthropic.com/en/api/getting-started',
    notes:
      'API keys come from the Anthropic Console. The Claude Code CLI ("claude") can be used with whatever account it is already signed in to, including a Claude subscription, by running it in non-interactive print mode.',
  },
  {
    id: 'openai',
    name: 'OpenAI',
    methods: ['api_key', 'env_key', 'cli'],
    envVars: ['OPENAI_API_KEY'],
    cliBinary: 'codex',
    docsUrl: 'https://platform.openai.com/docs/quickstart',
    notes:
      'API keys come from the OpenAI Platform; a ChatGPT subscription does not include API access. The Codex CLI ("codex") can run with its own sign-in (including ChatGPT plans) via "codex exec" in a read-only sandbox.',
  },
  {
    id: 'google',
    name: 'Google Gemini',
    methods: ['api_key', 'env_key', 'cli'],
    envVars: ['GEMINI_API_KEY', 'GOOGLE_API_KEY'],
    cliBinary: 'gemini',
    docsUrl: 'https://ai.google.dev/gemini-api/docs/api-key',
    notes:
      'API keys come from Google AI Studio. The Gemini CLI ("gemini") can be used with its own sign-in in non-interactive prompt mode.',
  },
  {
    id: 'deepseek',
    name: 'DeepSeek',
    methods: ['api_key', 'env_key'],
    envVars: ['DEEPSEEK_API_KEY'],
    docsUrl: 'https://platform.deepseek.com/api_keys',
    notes:
      'API keys come from the DeepSeek Platform. Supports DeepSeek chat and reasoning models over the OpenAI-compatible API.',
  },
  {
    id: 'openrouter',
    name: 'OpenRouter',
    methods: ['api_key', 'env_key'],
    envVars: ['OPENROUTER_API_KEY'],
    docsUrl: 'https://openrouter.ai/docs/quickstart',
    notes: 'One API key for many hosted models. Model pricing and context windows are reported by OpenRouter.',
  },
  {
    id: 'ollama',
    name: 'Ollama (local)',
    methods: ['local_endpoint'],
    envVars: ['OLLAMA_HOST'],
    cliBinary: 'ollama',
    defaultEndpoint: 'http://127.0.0.1:11434',
    docsUrl: 'https://github.com/ollama/ollama',
    notes: 'Runs models on this machine. No account or API cost. Install models with "ollama pull <model>".',
  },
  {
    id: 'magpie',
    name: 'Magpie gateway',
    methods: ['local_endpoint'],
    envVars: ['MAGPIE_GATEWAY'],
    defaultEndpoint: 'http://127.0.0.1:3425',
    docsUrl: 'https://usemagpie.ai',
    notes:
      'Uses the models, routing groups, subscriptions and failover you set up in Magpie, through its local gateway. Agent HQ stores no keys for it; set MAGPIE_API_KEY only if your gateway requires a caller key.',
  },
];

/** Looks up the static descriptor for a provider ID. */
export function providerDescriptor(id: ProviderId): ProviderDescriptor | undefined {
  return PROVIDERS.find((p) => p.id === id);
}

/** Returns the first non-empty API key environment variable configured for a provider. */
export function envKeyFor(id: ProviderId): string | undefined {
  if (id === 'magpie') return undefined;
  const desc = providerDescriptor(id);
  for (const name of desc?.envVars ?? []) {
    const value = process.env[name];
    if (value && name !== 'OLLAMA_HOST') return value;
  }
  return undefined;
}

/** The Magpie gateway address: MAGPIE_GATEWAY, then the address Magpie itself recorded, then its default. */
export function magpieEndpoint(): string {
  const fromEnv = process.env.MAGPIE_GATEWAY?.trim();
  if (fromEnv) return endpointFromHost(fromEnv, 'http://127.0.0.1:3425');
  try {
    const file = path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'magpie', 'gateway.json');
    const addr = (JSON.parse(fs.readFileSync(file, 'utf8')) as { addr?: unknown }).addr;
    if (typeof addr === 'string' && /^[\w.\-[\]:]+:\d+$/.test(addr)) return validateEndpoint(`http://${addr}`);
  } catch {
    // Magpie is not installed or has not started its gateway yet
  }
  return 'http://127.0.0.1:3425';
}

/** Optional caller authorization header for a secured Magpie gateway. */
export function magpieHeaders(): Record<string, string> {
  const key = process.env.MAGPIE_API_KEY?.trim();
  return key ? { authorization: `Bearer ${key}` } : {};
}

/** USD-per-token → USD-per-million, rounded so 0.000003 becomes 3 and not 3.0000000000000004. */
const perMillion = (perToken: unknown): number | undefined => {
  if (perToken === null || perToken === undefined || perToken === '' || typeof perToken === 'boolean') return undefined;
  const n = Number(perToken);
  return Number.isFinite(n) && n >= 0 ? Number((n * 1_000_000).toFixed(6)) : undefined;
};

/** Live Magpie pricing. Only reported when both prompt and completion rates are valid; never guessed. */
export function magpiePricing(raw: MagpieModelEntry['pricing']): ModelPricing | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const inputPerM = perMillion(raw.prompt);
  const outputPerM = perMillion(raw.completion);
  if (inputPerM === undefined || outputPerM === undefined) return undefined;
  const cacheReadPerM = perMillion(raw.input_cache_read);
  const cacheWritePerM = perMillion(raw.input_cache_write);
  return {
    inputPerM,
    outputPerM,
    ...(cacheReadPerM !== undefined ? { cacheReadPerM } : {}),
    ...(cacheWritePerM !== undefined ? { cacheWritePerM } : {}),
    source: 'provider',
  };
}

/** Turns Magpie's /v1/models answer into Agent HQ models. Routing groups come first. */
export function parseMagpieModels(data: { data?: MagpieModelEntry[] }, via: ConnectionMethod = 'local_endpoint'): ModelInfo[] {
  const models: ModelInfo[] = [];
  for (const m of data.data ?? []) {
    if (typeof m.id !== 'string' || !m.id) continue;
    const label = typeof m.magpie_label === 'string' ? m.magpie_label : typeof m.display_name === 'string' ? m.display_name : m.id;
    const ctx = Number(m.context_length ?? m.context_window);
    const capabilities = ['chat'];
    if (Array.isArray(m.modalities?.input) && m.modalities.input.includes('image')) capabilities.push('vision');
    if (Array.isArray(m.supported_parameters) && m.supported_parameters.includes('tools')) capabilities.push('tools');
    if (m.reasoning === true || (Array.isArray(m.supported_parameters) && m.supported_parameters.includes('reasoning'))) capabilities.push('reasoning');
    const pricing = magpiePricing(m.pricing);
    models.push({
      ref: `magpie:${m.id}`,
      providerId: 'magpie',
      id: m.id,
      name: label,
      via,
      ...(Number.isFinite(ctx) && ctx > 0 ? { contextWindow: ctx } : {}),
      capabilities,
      ...(pricing ? { pricing } : {}),
    });
  }
  return models.sort((a, b) => Number(!a.id.startsWith('group/')) - Number(!b.id.startsWith('group/')));
}

/** Parses DeepSeek's /models response, skipping embedding models and marking reasoning models. */
export function parseDeepSeekModels(
  data: { data?: DeepSeekModelEntry[] },
  via: ConnectionMethod = 'api_key',
): ModelInfo[] {
  const models: ModelInfo[] = [];
  for (const m of data.data ?? []) {
    if (typeof m.id !== 'string' || !m.id || /embedding/i.test(m.id)) continue;
    const name =
      typeof m.display_name === 'string' && m.display_name.trim()
        ? m.display_name.trim()
        : typeof m.name === 'string' && m.name.trim()
          ? m.name.trim()
          : m.id;
    const ctx = Number(m.context_length ?? m.context_window);
    const capabilities = /reasoner|\br1\b|\bpro\b/i.test(m.id) ? ['chat', 'reasoning'] : ['chat'];
    models.push({
      ref: `deepseek:${m.id}`,
      providerId: 'deepseek',
      id: m.id,
      name,
      via,
      ...(Number.isFinite(ctx) && ctx > 0 ? { contextWindow: ctx } : {}),
      capabilities,
    });
  }
  return models.sort((a, b) => a.id.localeCompare(b.id));
}

/** Resolves the API key for a stored provider connection. */
export function apiKeyFor(conn: StoredConnection): string | undefined {
  if (conn.method === 'env_key') return envKeyFor(conn.providerId);
  return conn.apiKey;
}
