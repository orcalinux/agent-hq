import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { StoredConnection } from '../../server/config';
import { chat } from '../../server/providers';
import {
  DEFAULT_FAILOVER_ORDER,
  isQuotaError,
  normalizeFailoverOrder,
  pickFallbackModel,
} from '@/engine/failover';
import { fallbackForTier } from '@/engine/modelRouting';
import { abortableSleep, isTransientError, normalizeMaxRetries, normalizeRetryPolicy, retryDelayMs } from '@/engine/retry';
import type { ProviderState } from '@/types';

function makeConn(providerId: StoredConnection['providerId'], endpointUrl?: string): StoredConnection {
  return {
    providerId,
    method: providerId === 'magpie' ? 'local_endpoint' : 'api_key',
    apiKey: providerId === 'magpie' ? undefined : 'sk-test-key',
    endpointUrl,
    connectedAt: new Date().toISOString(),
  };
}

function makeProviders(): ProviderState[] {
  return [
    {
      id: 'anthropic',
      name: 'Anthropic',
      methods: ['api_key'],
      envVars: ['ANTHROPIC_API_KEY'],
      docsUrl: 'https://docs.anthropic.com',
      notes: '',
      connection: makeConn('anthropic'),
      models: [
        { ref: 'anthropic:claude-opus-5-5', providerId: 'anthropic', id: 'claude-opus-5-5', name: 'Claude Opus 5.5', via: 'api_key', capabilities: ['chat'] },
        { ref: 'anthropic:claude-haiku-5-5', providerId: 'anthropic', id: 'claude-haiku-5-5', name: 'Claude Haiku 5.5', via: 'api_key', capabilities: ['chat'] },
      ],
    },
    {
      id: 'openai',
      name: 'OpenAI',
      methods: ['api_key'],
      envVars: ['OPENAI_API_KEY'],
      docsUrl: 'https://platform.openai.com',
      notes: '',
      connection: makeConn('openai'),
      models: [
        { ref: 'openai:gpt-6-pro', providerId: 'openai', id: 'gpt-6-pro', name: 'GPT-6 Pro', via: 'api_key', capabilities: ['chat'] },
        { ref: 'openai:gpt-6-mini', providerId: 'openai', id: 'gpt-6-mini', name: 'GPT-6 Mini', via: 'api_key', capabilities: ['chat'] },
      ],
    },
    {
      id: 'deepseek',
      name: 'DeepSeek',
      methods: ['api_key'],
      envVars: ['DEEPSEEK_API_KEY'],
      docsUrl: 'https://platform.deepseek.com',
      notes: '',
      connection: makeConn('deepseek'),
      models: [
        { ref: 'deepseek:deepseek-reasoner', providerId: 'deepseek', id: 'deepseek-reasoner', name: 'DeepSeek Reasoner', via: 'api_key', capabilities: ['chat', 'reasoning'] },
        { ref: 'deepseek:deepseek-chat', providerId: 'deepseek', id: 'deepseek-chat', name: 'DeepSeek Chat', via: 'api_key', capabilities: ['chat'] },
      ],
    },
    {
      id: 'ollama',
      name: 'Ollama (local)',
      methods: ['local_endpoint'],
      envVars: ['OLLAMA_HOST'],
      docsUrl: 'https://ollama.com',
      notes: '',
      connection: { providerId: 'ollama', method: 'local_endpoint', endpointUrl: 'http://127.0.0.1:11434', connectedAt: new Date().toISOString() },
      models: [
        { ref: 'ollama:qwen2.5:7b', providerId: 'ollama', id: 'qwen2.5:7b', name: 'qwen2.5:7b', via: 'local_endpoint', capabilities: ['chat'] },
      ],
    },
  ];
}

describe('provider failover, DeepSeek 402 & SSE chaos tests', () => {
  afterEach(() => vi.restoreAllMocks());

  it('detects DeepSeek HTTP 402 balance/payment errors as quota failover errors and rejects client 4xx bugs', () => {
    expect(isQuotaError('HTTP 402: Insufficient balance or payment required')).toBe(true);
    expect(isQuotaError('DeepSeek HTTP 402: insufficient balance')).toBe(true);
    expect(isQuotaError('HTTP 429: rate limit exceeded')).toBe(true);
    expect(isQuotaError('HTTP 400: bad request')).toBe(false);
    expect(isQuotaError('HTTP 401: authentication failed')).toBe(false);
    expect(isTransientError('HTTP 402: Insufficient balance')).toBe(false);
    expect(isTransientError('HTTP 503: service unavailable')).toBe(true);
    expect(isTransientError('socket hang up')).toBe(true);
  });

  it('honors custom failoverOrder in normalizeFailoverOrder, pickFallbackModel, and fallbackForTier', () => {
    const normalized = normalizeFailoverOrder(['deepseek', 'deepseek', 'unknown-provider' as never, 'openai']);
    expect(normalized).toEqual(['deepseek', 'openai', 'anthropic', 'google', 'openrouter', 'magpie', 'ollama']);
    expect(normalizeFailoverOrder(null)).toEqual(DEFAULT_FAILOVER_ORDER);

    const providers = makeProviders();
    const customOrder = normalizeFailoverOrder(['deepseek', 'openai', 'anthropic', 'google', 'openrouter', 'magpie', 'ollama']);
    // Anthropic complex model fails -> picks DeepSeek complex model first because deepseek leads customOrder
    expect(fallbackForTier(providers, 'anthropic:claude-opus-5-5', () => false, customOrder)).toBe('deepseek:deepseek-reasoner');
    // When DeepSeek fails, next in customOrder is OpenAI
    expect(fallbackForTier(providers, 'deepseek:deepseek-reasoner', () => false, customOrder)).toBe('openai:gpt-6-pro');
    // pickFallbackModel follows customOrder and keeps exhausted providers out
    expect(pickFallbackModel(providers, { openai: Date.now() + 60_000 }, 'anthropic:claude-opus-5-5', Date.now(), customOrder)).toBe('deepseek:deepseek-reasoner');
    // When every cloud provider is exhausted, falls back to local Ollama
    expect(
      pickFallbackModel(
        providers,
        { anthropic: Date.now() + 60_000, deepseek: Date.now() + 60_000 },
        'openai:gpt-6-pro',
        Date.now(),
        customOrder,
      ),
    ).toBe('ollama:qwen2.5:7b');
  });

  it('bounds retry policy values and aborts sleep immediately when signal fires', async () => {
    expect(normalizeMaxRetries(-2)).toBe(0);
    expect(normalizeMaxRetries(99)).toBe(5);
    expect(normalizeMaxRetries('bad')).toBe(2);
    expect(normalizeRetryPolicy({ maxRetries: 4, baseDelayMs: 50, maxDelayMs: 200 })).toEqual({
      maxRetries: 4,
      baseDelayMs: 250,
      maxDelayMs: 1000,
    });
    expect(retryDelayMs(3, () => 0.5, { baseDelayMs: 500, maxDelayMs: 1500 })).toBe(1500);

    const ac = new AbortController();
    const pending = abortableSleep(5000, ac.signal);
    ac.abort();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('survives fragmented SSE chunks, malformed JSON frames, keepalives, and aborts over a real loopback HTTP server', async () => {
    const server = http.createServer((req, res) => {
      if (req.url === '/503/v1/chat/completions') {
        res.writeHead(503, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: { message: 'Temporary overload' } }));
        return;
      }
      if (req.url === '/chaos/v1/chat/completions') {
        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
        // Split valid JSON across two chunks, mix malformed JSON frame & comment keepalive
        const parts = [
          ': keepalive\n\ndata: {"choic',
          'es":[{"delta":{"content":"Hel"}}]}\n\n',
          'data: {corrupt-json}\n\n',
          'data: {"choices":[{"delta":{"content":"lo!"}}]}\n\n',
          'data: {"choices":[],"usage":{"prompt_tokens":12,"completion_tokens":4,"prompt_cache_hit_tokens":6}}\n\n',
          'data: [DONE]\n\n',
        ];
        parts.forEach((chunk, idx) => {
          setTimeout(() => {
            if (!res.writableEnded) res.write(chunk);
            if (idx === parts.length - 1 && !res.writableEnded) res.end();
          }, idx * 8);
        });
        return;
      }
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write('data: {"choices":[{"delta":{"content":"first"}}]}\n\n');
      // Leave open so client abort cancels mid-stream
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as AddressInfo).port;
    try {
      // Fragmented + corrupt SSE recovery
      const deltas: string[] = [];
      const res = await chat({
        connection: makeConn('magpie', `http://127.0.0.1:${port}/chaos`),
        model: 'claude/claude-haiku-5-5',
        messages: [{ role: 'user', content: 'hi' }],
        cwd: process.cwd(),
        signal: new AbortController().signal,
        onDelta: (t) => deltas.push(t),
      });
      expect(res.text).toBe('Hello!');
      expect(deltas).toEqual(['Hel', 'lo!']);
      expect(res.usage).toEqual({ inputTokens: 12, outputTokens: 4, cacheReadTokens: 6 });

      // 503 surface as transient HTTP error
      await expect(
        chat({
          connection: makeConn('magpie', `http://127.0.0.1:${port}/503`),
          model: 'claude/claude-haiku-5-5',
          messages: [{ role: 'user', content: 'hi' }],
          cwd: process.cwd(),
          signal: new AbortController().signal,
          onDelta: () => {},
        }),
      ).rejects.toThrow(/503/);

      // Mid-stream abort
      const ac = new AbortController();
      const stalled = chat({
        connection: makeConn('magpie', `http://127.0.0.1:${port}/stall`),
        model: 'claude/claude-haiku-5-5',
        messages: [{ role: 'user', content: 'hi' }],
        cwd: process.cwd(),
        signal: ac.signal,
        onDelta: () => ac.abort(),
      });
      await expect(stalled).rejects.toThrow();
    } finally {
      server.closeAllConnections?.();
      server.close();
    }
  });
});
