import { observeCliModels } from '../cliModelIdentity';
import type { StoredConnection } from '../config';
import { apiKeyFor, magpieEndpoint, magpieHeaders, providerDescriptor } from './catalog';
import { chatViaCli } from './cliAdapters';
import { cliModels, detectCli, discoverModels } from './cliDiscovery';
import { describeHttpError, httpJson, readLines, readSseData, streamingPost } from './httpTransport';
import type { ChatMessage, ChatRequest, ChatResult, ChatUsage, ModelInfo } from './types';

export { describeHttpError, httpJson, streamingPost };

/** Formats chat messages for Anthropic's Messages API, encoding image attachments as base64 content blocks. */
export function buildAnthropicMessages(messages: ChatMessage[]) {
  return messages.map((m) => {
    if (!m.images?.length) return { role: m.role, content: m.content };
    const blocks: Array<Record<string, unknown>> = m.images.map((img) => ({
      type: 'image',
      source: { type: 'base64', media_type: img.mimeType, data: img.data },
    }));
    if (m.content) blocks.push({ type: 'text', text: m.content });
    return { role: m.role, content: blocks };
  });
}

/** Formats system prompt and chat messages for OpenAI-compatible chat completions APIs. */
export function buildOpenAIMessages(system: string | undefined, messages: ChatMessage[]) {
  const out: Array<Record<string, unknown>> = [];
  if (system) out.push({ role: 'system', content: system });
  for (const m of messages) {
    if (!m.images?.length) {
      out.push({ role: m.role, content: m.content });
      continue;
    }
    const parts: Array<Record<string, unknown>> = [];
    if (m.content) parts.push({ type: 'text', text: m.content });
    for (const img of m.images) {
      parts.push({ type: 'image_url', image_url: { url: `data:${img.mimeType};base64,${img.data}` } });
    }
    out.push({ role: m.role, content: parts });
  }
  return out;
}

/** Formats chat messages as Google Gemini `contents` entries with inlineData attachments. */
export function buildGeminiContents(messages: ChatMessage[]) {
  return messages.map((m) => {
    const parts: Array<Record<string, unknown>> = [];
    if (m.content || !m.images?.length) parts.push({ text: m.content });
    for (const img of m.images ?? []) {
      parts.push({ inlineData: { mimeType: img.mimeType, data: img.data } });
    }
    return { role: m.role === 'assistant' ? 'model' : 'user', parts };
  });
}

/** Formats system prompt and chat messages for Ollama's `/api/chat` payload. */
export function buildOllamaMessages(system: string | undefined, messages: ChatMessage[]) {
  const out: Array<Record<string, unknown>> = [];
  if (system) out.push({ role: 'system', content: system });
  for (const m of messages) {
    out.push({
      role: m.role,
      content: m.content,
      ...(m.images?.length ? { images: m.images.map((img) => img.data) } : {}),
    });
  }
  return out;
}

async function streamAnthropicChat(req: ChatRequest, key: string | undefined, usage: ChatUsage, emit: (text: string) => void) {
  if (!key) throw new Error('No Anthropic API key available.');
  const body = await streamingPost(
    'https://api.anthropic.com/v1/messages',
    { 'x-api-key': key, 'anthropic-version': '2023-06-01' },
    { model: req.model, system: req.system, messages: buildAnthropicMessages(req.messages), max_tokens: req.maxTokens ?? 8192, stream: true },
    req.signal,
  );
  for await (const data of readSseData(body)) {
    let ev: Record<string, any>;
    try {
      ev = JSON.parse(data);
    } catch {
      continue;
    }
    if (ev.type === 'message_start') usage.inputTokens = ev.message?.usage?.input_tokens;
    else if (ev.type === 'content_block_delta' && ev.delta?.type === 'text_delta') emit(ev.delta.text);
    else if (ev.type === 'message_delta' && ev.usage) usage.outputTokens = ev.usage.output_tokens;
    else if (ev.type === 'error') throw new Error(ev.error?.message || 'Anthropic stream error');
  }
}

async function streamOpenAICompatibleChat(
  req: ChatRequest,
  key: string | undefined,
  usage: ChatUsage,
  emit: (text: string) => void,
): Promise<string | undefined> {
  const { connection, model, system, messages, signal } = req;
  const isMagpie = connection.providerId === 'magpie';
  const isDeepSeek = connection.providerId === 'deepseek';
  if (!key && !isMagpie) throw new Error('No API key available.');
  const url = isMagpie
    ? `${(connection.endpointUrl || magpieEndpoint()).replace(/\/+$/, '')}/v1/chat/completions`
    : connection.providerId === 'openai'
      ? 'https://api.openai.com/v1/chat/completions'
      : isDeepSeek
        ? 'https://api.deepseek.com/chat/completions'
        : 'https://openrouter.ai/api/v1/chat/completions';
  const headers: Record<string, string> = isMagpie
    ? magpieHeaders()
    : { authorization: `Bearer ${key}`, ...(connection.providerId === 'openrouter' ? { 'X-Title': 'Agent HQ' } : {}) };
  let servedModel: string | undefined;
  const body = await streamingPost(
    url,
    headers,
    {
      model,
      stream: true,
      stream_options: { include_usage: true },
      ...(isDeepSeek && req.maxTokens ? { max_tokens: req.maxTokens } : {}),
      messages: buildOpenAIMessages(system, messages),
    },
    signal,
    (res) => {
      const served = res.headers.get('x-magpie-model');
      if (isMagpie && served && served !== model) servedModel = `magpie:${served}`;
    },
  );
  for await (const data of readSseData(body)) {
    if (data === '[DONE]') break;
    let ev: Record<string, any>;
    try {
      ev = JSON.parse(data);
    } catch {
      continue;
    }
    if (ev.error) throw new Error(ev.error.message || 'Stream error');
    emit(ev.choices?.[0]?.delta?.content ?? '');
    if (ev.usage) {
      usage.inputTokens = ev.usage.prompt_tokens;
      usage.outputTokens = ev.usage.completion_tokens;
      const cacheHit = ev.usage.prompt_cache_hit_tokens ?? ev.usage.prompt_tokens_details?.cached_tokens;
      if (typeof cacheHit === 'number' && cacheHit > 0) usage.cacheReadTokens = cacheHit;
    }
  }
  return servedModel;
}

async function streamGeminiChat(req: ChatRequest, key: string | undefined, usage: ChatUsage, emit: (text: string) => void) {
  if (!key) throw new Error('No Gemini API key available.');
  const body = await streamingPost(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(req.model)}:streamGenerateContent?alt=sse`,
    { 'x-goog-api-key': key },
    {
      ...(req.system ? { systemInstruction: { parts: [{ text: req.system }] } } : {}),
      contents: buildGeminiContents(req.messages),
    },
    req.signal,
  );
  for await (const data of readSseData(body)) {
    let ev: Record<string, any>;
    try {
      ev = JSON.parse(data);
    } catch {
      continue;
    }
    const parts = ev.candidates?.[0]?.content?.parts ?? [];
    for (const p of parts) if (typeof p.text === 'string' && !p.thought) emit(p.text);
    if (ev.usageMetadata) {
      usage.inputTokens = ev.usageMetadata.promptTokenCount;
      usage.outputTokens = ev.usageMetadata.candidatesTokenCount;
    }
  }
}

async function streamOllamaChat(req: ChatRequest, usage: ChatUsage, emit: (text: string) => void) {
  const base = (req.connection.endpointUrl || 'http://127.0.0.1:11434').replace(/\/+$/, '');
  const body = await streamingPost(
    `${base}/api/chat`,
    {},
    { model: req.model, stream: true, messages: buildOllamaMessages(req.system, req.messages) },
    req.signal,
  );
  for await (const line of readLines(body)) {
    if (!line.trim()) continue;
    let ev: Record<string, any>;
    try {
      ev = JSON.parse(line);
    } catch {
      continue;
    }
    if (ev.error) throw new Error(ev.error);
    emit(ev.message?.content ?? '');
    if (ev.done) {
      usage.inputTokens = ev.prompt_eval_count;
      usage.outputTokens = ev.eval_count;
    }
  }
}

/** Dispatches an HTTP streaming chat completion across supported provider APIs. */
export async function chatViaHttp(req: ChatRequest): Promise<ChatResult> {
  const { connection, onDelta } = req;
  const start = Date.now();
  const key = apiKeyFor(connection);
  let text = '';
  const usage: ChatUsage = {};
  let servedModel: string | undefined;
  const emit = (t: string) => {
    if (!t) return;
    text += t;
    onDelta(t);
  };

  switch (connection.providerId) {
    case 'anthropic':
      await streamAnthropicChat(req, key, usage, emit);
      break;
    case 'openai':
    case 'deepseek':
    case 'openrouter':
    case 'magpie':
      servedModel = await streamOpenAICompatibleChat(req, key, usage, emit);
      break;
    case 'google':
      await streamGeminiChat(req, key, usage, emit);
      break;
    case 'ollama':
      await streamOllamaChat(req, usage, emit);
      break;
    default:
      throw new Error('Unsupported provider.');
  }
  const hasUsage = usage.inputTokens !== undefined || usage.outputTokens !== undefined;
  return { text, usage: hasUsage ? usage : undefined, latencyMs: Date.now() - start, ...(servedModel ? { servedModel } : {}) };
}

/** Verifies provider credentials or CLI auth and returns discovered models plus a status summary. */
export async function verifyConnection(conn: StoredConnection, cwd: string): Promise<{ models: ModelInfo[]; detail: string }> {
  if (conn.method === 'cli') {
    const desc = providerDescriptor(conn.providerId);
    const binary = desc?.cliBinary;
    if (!binary) throw new Error('This provider has no supported CLI.');
    const info = await detectCli(binary);
    if (!info.detected) throw new Error(`"${binary}" was not found on PATH.`);
    if (info.auth?.checked && !info.auth.ok) throw new Error(info.auth.detail || `${binary} is not signed in.`);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 120_000);
    try {
      const result = await chatViaCli({
        connection: conn,
        model: 'cli:default',
        messages: [{ role: 'user', content: 'Reply with exactly the word OK and nothing else.' }],
        cwd,
        signal: controller.signal,
        onDelta: () => {},
      });
      if (!result.text.trim()) throw new Error(`${binary} returned an empty response.`);
      observeCliModels(conn, cwd, 'cli:default', result.resolvedModels ?? []);
      return { models: cliModels(conn, cwd), detail: `${info.version ?? binary} answered a test prompt in ${result.latencyMs} ms` };
    } catch (err) {
      if ((err as Error).name === 'AbortError') throw new Error(`${binary} did not answer within 120 s.`);
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }
  const models = await discoverModels(conn);
  if (conn.providerId === 'ollama' && models.length === 0) {
    return { models, detail: 'Ollama is running but has no models installed. Run "ollama pull <model>".' };
  }
  if (conn.providerId === 'magpie' && models.length === 0) {
    return { models, detail: 'Magpie is running but offers no models yet. Add a provider or a routing group in Magpie.' };
  }
  return { models, detail: `Verified · ${models.length} model${models.length === 1 ? '' : 's'} available` };
}
