import type { ClaudeCliUsage } from '../cliModelIdentity';
import type { ConnectionMethod, ProviderId, StoredConnection } from '../config';
import type { ModelPricing } from '../../src/types/model';

/** Model metadata returned by provider discovery and exposed to the UI and router. */
export interface ModelInfo {
  ref: string;
  providerId: ProviderId;
  id: string;
  name: string;
  via: ConnectionMethod;
  selectable?: boolean;
  canonicalRef?: string;
  contextWindow?: number;
  capabilities: string[];
  pricing?: ModelPricing;
}

export type ChatImageMime = 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif';

export interface ChatImage {
  mimeType: ChatImageMime;
  data: string;
  name?: string;
}

export interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
  images?: ChatImage[];
}

export interface ChatUsage {
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  cacheWrite1hTokens?: number;
}

export interface ChatResult {
  text: string;
  usage?: ChatUsage;
  latencyMs: number;
  resolvedModels?: string[];
  /** The model that actually answered, when a gateway routed the request (Magpie groups). */
  servedModel?: string;
}

export interface ChatRequest {
  connection: StoredConnection;
  model: string;
  system?: string;
  messages: ChatMessage[];
  maxTokens?: number;
  cwd: string;
  signal: AbortSignal;
  onDelta: (text: string) => void;
}

export interface ProviderDescriptor {
  id: ProviderId;
  name: string;
  methods: ConnectionMethod[];
  envVars: string[];
  cliBinary?: string;
  defaultEndpoint?: string;
  docsUrl: string;
  notes: string;
}

export interface MagpieModelEntry {
  id?: unknown;
  magpie_label?: unknown;
  display_name?: unknown;
  context_length?: unknown;
  context_window?: unknown;
  modalities?: { input?: unknown };
  supported_parameters?: unknown;
  reasoning?: unknown;
  /** USD per token, as decimal strings (OpenRouter-compatible). */
  pricing?: { prompt?: unknown; completion?: unknown; input_cache_read?: unknown; input_cache_write?: unknown };
}

export interface CliInfo {
  binary: string;
  detected: boolean;
  path?: string;
  version?: string;
  auth?: { checked: boolean; ok?: boolean; detail?: string };
  executionSupported: boolean;
  purpose: string;
}

export interface DeepSeekModelEntry {
  id?: unknown;
  name?: unknown;
  display_name?: unknown;
  context_length?: unknown;
  context_window?: unknown;
}

export interface ClaudeCliParsedResult {
  result?: string;
  is_error?: boolean;
  modelUsage?: unknown;
  usage?: ClaudeCliUsage;
  type?: string;
}
