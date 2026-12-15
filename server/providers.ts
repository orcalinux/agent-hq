import { chatViaCli } from './providers/cliAdapters';
import { chatViaHttp } from './providers/httpAdapters';
import type { ChatRequest, ChatResult } from './providers/types';

export type {
  ChatImage,
  ChatImageMime,
  ChatMessage,
  ChatRequest,
  ChatResult,
  ChatUsage,
  ClaudeCliParsedResult,
  CliInfo,
  DeepSeekModelEntry,
  MagpieModelEntry,
  ModelInfo,
  ProviderDescriptor,
} from './providers/types';

export {
  apiKeyFor,
  envKeyFor,
  magpieEndpoint,
  parseDeepSeekModels,
  parseMagpieModels,
  providerDescriptor,
  PROVIDERS,
} from './providers/catalog';

export {
  DETECTED_CLIS,
  detectCli,
  discoverModels,
  findOnPath,
} from './providers/cliDiscovery';

export {
  buildClaudeCliStreamInput,
  buildGeminiCliArgs,
  parseClaudeCliOutput,
} from './providers/cliAdapters';

export {
  buildAnthropicMessages,
  buildGeminiContents,
  buildOllamaMessages,
  buildOpenAIMessages,
  verifyConnection,
} from './providers/httpAdapters';

/** Executes a single streaming chat request over either the provider CLI or HTTP API. */
export async function chat(req: ChatRequest): Promise<ChatResult> {
  return req.connection.method === 'cli' ? chatViaCli(req) : chatViaHttp(req);
}
