import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  buildAnthropicMessages,
  buildClaudeCliStreamInput,
  buildGeminiContents,
  buildOllamaMessages,
  buildOpenAIMessages,
  parseClaudeCliOutput,
  type ChatImage,
  type ChatMessage,
} from '../../server/providers';

const SAMPLE_PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const img: ChatImage = { mimeType: 'image/png', data: SAMPLE_PNG_B64, name: 'screenshot.png' };

describe('provider multimodal message formatting', () => {
  const messages: ChatMessage[] = [
    { role: 'user', content: 'What is in this image?', images: [img] },
    { role: 'assistant', content: 'A pixel.' },
    { role: 'user', content: 'Thanks!' },
  ];

  it('builds Anthropic image + text content blocks only when images exist', () => {
    const out = buildAnthropicMessages(messages);
    expect(out[0]).toEqual({
      role: 'user',
      content: [
        { type: 'image', source: { type: 'base64', media_type: 'image/png', data: SAMPLE_PNG_B64 } },
        { type: 'text', text: 'What is in this image?' },
      ],
    });
    expect(out[1]).toEqual({ role: 'assistant', content: 'A pixel.' });
    expect(out[2]).toEqual({ role: 'user', content: 'Thanks!' });
  });

  it('builds OpenAI/OpenRouter/Magpie/DeepSeek data-URI image_url blocks', () => {
    const out = buildOpenAIMessages('System prompt', messages);
    expect(out[0]).toEqual({ role: 'system', content: 'System prompt' });
    expect(out[1]).toEqual({
      role: 'user',
      content: [
        { type: 'text', text: 'What is in this image?' },
        { type: 'image_url', image_url: { url: `data:image/png;base64,${SAMPLE_PNG_B64}` } },
      ],
    });
    expect(out[2]).toEqual({ role: 'assistant', content: 'A pixel.' });
  });

  it('builds Google Gemini inlineData parts and Ollama images arrays', () => {
    const gemini = buildGeminiContents(messages);
    expect(gemini[0]).toEqual({
      role: 'user',
      parts: [
        { text: 'What is in this image?' },
        { inlineData: { mimeType: 'image/png', data: SAMPLE_PNG_B64 } },
      ],
    });
    expect(gemini[1].role).toBe('model');

    const ollama = buildOllamaMessages('Sys', messages);
    expect(ollama[0]).toEqual({ role: 'system', content: 'Sys' });
    expect(ollama[1]).toEqual({ role: 'user', content: 'What is in this image?', images: [SAMPLE_PNG_B64] });
    expect(ollama[3]).toEqual({ role: 'user', content: 'Thanks!' });
  });

  it('builds Claude CLI stream-json payload and parses NDJSON result frames', () => {
    const line = buildClaudeCliStreamInput('Analyze image', [img]);
    const parsedInput = JSON.parse(line);
    expect(parsedInput.type).toBe('user');
    expect(parsedInput.message.content[0]).toEqual({
      type: 'image',
      source: { type: 'base64', media_type: 'image/png', data: SAMPLE_PNG_B64 },
    });
    expect(parsedInput.message.content[1]).toEqual({ type: 'text', text: 'Analyze image' });

    const ndjson = [
      JSON.stringify({ type: 'system', subtype: 'init' }),
      JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: 'Working' }] } }),
      JSON.stringify({ type: 'result', result: 'Detected screenshot.', is_error: false, usage: { input_tokens: 12, output_tokens: 5 } }),
    ].join('\n');
    expect(parseClaudeCliOutput(ndjson)).toMatchObject({ result: 'Detected screenshot.', is_error: false });
  });
});

describe('/api/chat image validation', () => {
  const prevConfigDir = process.env.AGENT_HQ_CONFIG_DIR;
  const prevWorkspace = process.env.AGENT_HQ_WORKSPACE;
  const prevOllamaHost = process.env.OLLAMA_HOST;
  const prevMagpieGateway = process.env.MAGPIE_GATEWAY;

  const cfgDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ahq-mm-cfg-'));
  const wsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ahq-mm-ws-'));
  const uiDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ahq-mm-ui-'));
  fs.writeFileSync(path.join(uiDir, 'index.html'), '<!doctype html><html><body>OK</body></html>');
  fs.writeFileSync(path.join(wsDir, 'README.md'), '# Test\n');
  execFileSync('git', ['init', '-q'], { cwd: wsDir });

  let baseUrl = '';
  let closeServer: (() => Promise<void>) | null = null;

  beforeAll(async () => {
    process.env.AGENT_HQ_CONFIG_DIR = cfgDir;
    process.env.AGENT_HQ_WORKSPACE = wsDir;
    process.env.OLLAMA_HOST = '127.0.0.1:9';
    process.env.MAGPIE_GATEWAY = '127.0.0.1:9';
    const { resetConfigCache } = await import('../../server/config');
    const { startStandaloneServer } = await import('../../server/standalone');
    resetConfigCache();
    const server = await startStandaloneServer({ staticDir: uiDir, host: '127.0.0.1', ports: [0] });
    baseUrl = server.url;
    closeServer = server.close;
  });

  afterAll(async () => {
    if (closeServer) await closeServer();
    if (prevConfigDir === undefined) delete process.env.AGENT_HQ_CONFIG_DIR;
    else process.env.AGENT_HQ_CONFIG_DIR = prevConfigDir;
    if (prevWorkspace === undefined) delete process.env.AGENT_HQ_WORKSPACE;
    else process.env.AGENT_HQ_WORKSPACE = prevWorkspace;
    if (prevOllamaHost === undefined) delete process.env.OLLAMA_HOST;
    else process.env.OLLAMA_HOST = prevOllamaHost;
    if (prevMagpieGateway === undefined) delete process.env.MAGPIE_GATEWAY;
    else process.env.MAGPIE_GATEWAY = prevMagpieGateway;
    fs.rmSync(cfgDir, { recursive: true, force: true });
    fs.rmSync(wsDir, { recursive: true, force: true });
    fs.rmSync(uiDir, { recursive: true, force: true });
  });

  const postChat = (body: unknown) =>
    fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });

  it('rejects unsupported MIME types, invalid base64, and too many images with HTTP 400 before provider dispatch', async () => {
    const badMime = await postChat({
      model: 'anthropic:claude-opus-5-5',
      messages: [{ role: 'user', content: 'hi', images: [{ mimeType: 'image/svg+xml', data: SAMPLE_PNG_B64 }] }],
    });
    expect(badMime.status).toBe(400);

    const badB64 = await postChat({
      model: 'anthropic:claude-opus-5-5',
      messages: [{ role: 'user', content: 'hi', images: [{ mimeType: 'image/png', data: 'not!valid!base64***' }] }],
    });
    expect(badB64.status).toBe(400);

    const tooMany = await postChat({
      model: 'anthropic:claude-opus-5-5',
      messages: [{ role: 'user', content: 'hi', images: Array.from({ length: 7 }, () => ({ mimeType: 'image/png', data: SAMPLE_PNG_B64 })) }],
    });
    expect(tooMany.status).toBe(400);

    // Valid image shape proceeds past image validation to model/provider check (409 disconnected)
    const valid = await postChat({
      model: 'anthropic:claude-opus-5-5',
      messages: [{ role: 'user', content: 'Analyze', images: [{ mimeType: 'image/png', data: SAMPLE_PNG_B64, name: 'ok.png' }] }],
    });
    expect(valid.status).toBe(409);
  });
});
