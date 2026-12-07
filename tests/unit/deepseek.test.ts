import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadConfig, resetConfigCache, saveConfig } from '../../server/config';
import {
  chat,
  discoverModels,
  envKeyFor,
  parseDeepSeekModels,
  providerDescriptor,
  verifyConnection,
} from '../../server/providers';
import { chooseTiers, profileOf, vendorOf } from '../../src/engine/modelRouting';

function sseStream(chunks: string[]): ReadableStream<Uint8Array> {
  const enc = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const c of chunks) controller.enqueue(enc.encode(c));
      controller.close();
    },
  });
}

describe('DeepSeek API provider support', () => {
  let tmpDir = '';

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ahq-deepseek-test-'));
    process.env.AGENT_HQ_CONFIG_DIR = tmpDir;
    resetConfigCache();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    delete process.env.AGENT_HQ_CONFIG_DIR;
    resetConfigCache();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('registers DeepSeek in PROVIDERS with api_key/env_key support and resolves DEEPSEEK_API_KEY', () => {
    const desc = providerDescriptor('deepseek');
    expect(desc).toBeDefined();
    expect(desc?.name).toBe('DeepSeek');
    expect(desc?.methods).toEqual(['api_key', 'env_key']);
    expect(desc?.envVars).toEqual(['DEEPSEEK_API_KEY']);
    expect(desc?.docsUrl).toContain('platform.deepseek.com');

    vi.stubEnv('DEEPSEEK_API_KEY', 'sk-ds-env-123');
    expect(envKeyFor('deepseek')).toBe('sk-ds-env-123');
  });

  it('parses DeepSeek /models payloads, skips embeddings, and flags reasoning models', () => {
    const models = parseDeepSeekModels(
      {
        data: [
          { id: 'deepseek-chat', context_length: 131_072 },
          { id: 'deepseek-reasoner', display_name: 'DeepSeek Reasoner', context_window: 131_072 },
          { id: 'deepseek-flash', context_length: 1_000_000 },
          { id: 'deepseek-v4-pro', context_length: 1_000_000 },
          { id: 'deepseek-embedding-v1' },
          { id: '' },
        ],
      },
      'api_key',
    );

    expect(models.map((m) => m.ref)).toEqual([
      'deepseek:deepseek-chat',
      'deepseek:deepseek-flash',
      'deepseek:deepseek-reasoner',
      'deepseek:deepseek-v4-pro',
    ]);
    expect(models.find((m) => m.id === 'deepseek-reasoner')).toMatchObject({
      providerId: 'deepseek',
      name: 'DeepSeek Reasoner',
      contextWindow: 131_072,
      capabilities: ['chat', 'reasoning'],
      via: 'api_key',
    });
    expect(models.find((m) => m.id === 'deepseek-v4-pro')?.capabilities).toEqual(['chat', 'reasoning']);
    expect(models.find((m) => m.id === 'deepseek-chat')?.capabilities).toEqual(['chat']);
  });

  it('attaches published fallback pricing to known DeepSeek models and leaves unknown ones unpriced', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ data: [{ id: 'deepseek-chat' }, { id: 'deepseek-reasoner' }, { id: 'deepseek-v4-pro' }, { id: 'deepseek-flash' }, { id: 'deepseek-custom-ft' }] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );
    const models = await discoverModels({ providerId: 'deepseek', method: 'api_key', apiKey: 'sk-ds', connectedAt: 'now' });
    const byId = Object.fromEntries(models.map((m) => [m.id, m.pricing]));
    expect(byId['deepseek-chat']).toMatchObject({ source: 'provider', inputPerM: 0.28, outputPerM: 0.42, cacheReadPerM: 0.028 });
    expect(byId['deepseek-reasoner']).toMatchObject({ source: 'provider', inputPerM: 0.28, outputPerM: 0.42 });
    expect(byId['deepseek-v4-pro']?.inputPerM).toBeGreaterThan(byId['deepseek-flash']!.inputPerM);
    expect(byId['deepseek-custom-ft']).toBeUndefined();
  });

  it('verifies DeepSeek connections via https://api.deepseek.com/models and reports HTTP 402 clearly', async () => {
    const requests: Array<{ url: string; auth: string | null }> = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const headers = new Headers(init?.headers);
      requests.push({ url, auth: headers.get('authorization') });
      return new Response(
        JSON.stringify({
          data: [
            { id: 'deepseek-chat' },
            { id: 'deepseek-reasoner' },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    });

    const verified = await verifyConnection(
      { providerId: 'deepseek', method: 'api_key', apiKey: 'sk-ds-secret', connectedAt: 'now' },
      tmpDir,
    );
    expect(requests).toEqual([{ url: 'https://api.deepseek.com/models', auth: 'Bearer sk-ds-secret' }]);
    expect(verified.models).toHaveLength(2);
    expect(verified.detail).toContain('2 models available');

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ error: { message: 'Insufficient Balance' } }), { status: 402 }),
    );
    await expect(
      discoverModels({ providerId: 'deepseek', method: 'api_key', apiKey: 'sk-ds-empty', connectedAt: 'now' }),
    ).rejects.toThrow(/Insufficient balance/i);
  });

  it('streams OpenAI-compatible SSE from https://api.deepseek.com/chat/completions, excludes reasoning_content, and reads cache tokens', async () => {
    let capturedUrl = '';
    let capturedBody: Record<string, unknown> | undefined;
    let capturedAuth = '';

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      capturedUrl = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      capturedAuth = new Headers(init?.headers).get('authorization') ?? '';
      capturedBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return new Response(
        sseStream([
          'data: {"choices":[{"delta":{"reasoning_content":"hidden internal step"}}]}\n\n',
          'data: {"choices":[{"delta":{"content":"Hello "}}]}\n\n',
          'data: {"choices":[{"delta":{"content":"from DeepSeek"}}]}\n\n',
          'data: {"choices":[],"usage":{"prompt_tokens":120,"completion_tokens":45,"prompt_cache_hit_tokens":80}}\n\n',
          'data: [DONE]\n\n',
        ]),
        { status: 200, headers: { 'content-type': 'text/event-stream' } },
      );
    });

    const deltas: string[] = [];
    const res = await chat({
      connection: { providerId: 'deepseek', method: 'api_key', apiKey: 'sk-ds-live', connectedAt: 'now' },
      model: 'deepseek-reasoner',
      system: 'Respond concisely.',
      messages: [{ role: 'user', content: 'Hi' }],
      maxTokens: 4096,
      cwd: tmpDir,
      signal: new AbortController().signal,
      onDelta: (t) => deltas.push(t),
    });

    expect(capturedUrl).toBe('https://api.deepseek.com/chat/completions');
    expect(capturedAuth).toBe('Bearer sk-ds-live');
    expect(capturedBody).toMatchObject({
      model: 'deepseek-reasoner',
      stream: true,
      max_tokens: 4096,
      stream_options: { include_usage: true },
    });
    expect(deltas.join('')).toBe('Hello from DeepSeek');
    expect(res.text).toBe('Hello from DeepSeek');
    expect(res.usage).toEqual({ inputTokens: 120, outputTokens: 45, cacheReadTokens: 80 });
  });

  it('persists DeepSeek API keys encrypted at rest', () => {
    saveConfig({
      connections: {
        deepseek: { providerId: 'deepseek', method: 'api_key', apiKey: 'sk-ds-encrypted-value', connectedAt: 'now' },
      },
    });
    const raw = fs.readFileSync(path.join(tmpDir, 'config.json'), 'utf8');
    expect(raw).not.toContain('sk-ds-encrypted-value');
    resetConfigCache();
    expect(loadConfig().connections.deepseek?.apiKey).toBe('sk-ds-encrypted-value');
  });

  it('identifies DeepSeek vendor and tiers DeepSeek models across complexity levels', () => {
    const flash = { ref: 'deepseek:deepseek-flash', name: 'DeepSeek Flash' };
    const chatModel = { ref: 'deepseek:deepseek-chat', name: 'DeepSeek Chat' };
    const reasoner = { ref: 'deepseek:deepseek-reasoner', name: 'DeepSeek Reasoner' };
    const v4Pro = { ref: 'deepseek:deepseek-v4-pro', name: 'DeepSeek V4 Pro' };

    expect(vendorOf(chatModel)).toBe('DeepSeek');
    expect(profileOf(flash)).toEqual({ tier: 'simple', score: 60 });
    expect(profileOf(chatModel)).toEqual({ tier: 'standard', score: 80 });
    expect(profileOf(reasoner)).toEqual({ tier: 'complex', score: 90 });
    expect(profileOf(v4Pro)).toEqual({ tier: 'complex', score: 90 });

    const choice = chooseTiers([flash, chatModel, reasoner]);
    expect(choice.tiers).toEqual({
      simple: 'deepseek:deepseek-flash',
      standard: 'deepseek:deepseek-chat',
      complex: 'deepseek:deepseek-reasoner',
    });
  });
});
