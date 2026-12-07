import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { knownApiPricing, withKnownPricing } from '../../server/modelPricingCatalog';
import { buildGeminiCliArgs, chat, discoverModels } from '../../server/providers';

describe('buildGeminiCliArgs', () => {
  it('uses non-interactive stdin mode and no model flag for the default alias', () => {
    expect(buildGeminiCliArgs('default')).toEqual(['-p', '']);
    expect(buildGeminiCliArgs('')).toEqual(['-p', '']);
    expect(buildGeminiCliArgs(undefined)).toEqual(['-p', '']);
  });

  it('forwards an explicit model with -m', () => {
    expect(buildGeminiCliArgs('gemini-2.5-pro')).toEqual(['-p', '', '-m', 'gemini-2.5-pro']);
  });

  it('never lets a model alias act as an extra CLI flag', () => {
    expect(buildGeminiCliArgs('--yolo')).toEqual(['-p', '']);
  });
});

describe('knownApiPricing', () => {
  const p = (provider: string, id: string) => knownApiPricing(provider, id);

  it('prices Anthropic Claude API models across naming schemes and dated snapshots', () => {
    expect(p('anthropic', 'claude-opus-4-5-20251101')).toMatchObject({ source: 'provider', inputPerM: 5, outputPerM: 25, cacheReadPerM: 0.5, cacheWritePerM: 6.25 });
    expect(p('anthropic', 'claude-opus-4-1-20250805')).toMatchObject({ inputPerM: 15, outputPerM: 75, cacheReadPerM: 1.5 });
    expect(p('anthropic', 'claude-opus-4-20250514')).toMatchObject({ inputPerM: 15, outputPerM: 75 });
    expect(p('anthropic', 'claude-sonnet-4-5-20250929')).toMatchObject({ inputPerM: 3, outputPerM: 15, cacheReadPerM: 0.3, cacheWritePerM: 3.75 });
    expect(p('anthropic', 'claude-sonnet-4-20250514')).toMatchObject({ inputPerM: 3, outputPerM: 15 });
    expect(p('anthropic', 'claude-3-7-sonnet-latest')).toMatchObject({ inputPerM: 3, outputPerM: 15 });
    expect(p('anthropic', 'claude-haiku-4-5-20251001')).toMatchObject({ inputPerM: 1, outputPerM: 5 });
    expect(p('anthropic', 'claude-3-5-haiku-20241022')).toMatchObject({ inputPerM: 0.8, outputPerM: 4 });
    expect(p('anthropic', 'claude-3-haiku-20240307')).toMatchObject({ inputPerM: 0.25, outputPerM: 1.25, cacheReadPerM: 0.03 });
    expect(p('anthropic', 'claude-3-opus-20240229')).toMatchObject({ inputPerM: 15, outputPerM: 75 });
  });

  it('prices OpenAI GPT and o-series models, including dated snapshots', () => {
    expect(p('openai', 'gpt-5')).toMatchObject({ inputPerM: 1.25, outputPerM: 10, cacheReadPerM: 0.125 });
    expect(p('openai', 'gpt-5-mini-2025-08-07')).toMatchObject({ inputPerM: 0.25, outputPerM: 2 });
    expect(p('openai', 'gpt-5-nano')).toMatchObject({ inputPerM: 0.05, outputPerM: 0.4 });
    expect(p('openai', 'gpt-4.1')).toMatchObject({ inputPerM: 2, outputPerM: 8 });
    expect(p('openai', 'gpt-4o-2024-08-06')).toMatchObject({ inputPerM: 2.5, outputPerM: 10, cacheReadPerM: 1.25 });
    expect(p('openai', 'gpt-4o-2024-05-13')).toEqual({ source: 'provider', inputPerM: 5, outputPerM: 15 });
    expect(p('openai', 'chatgpt-4o-latest')).toEqual({ source: 'provider', inputPerM: 5, outputPerM: 15 });
    expect(p('openai', 'gpt-4o-mini')).toMatchObject({ inputPerM: 0.15, outputPerM: 0.6 });
    expect(p('openai', 'o3')).toMatchObject({ inputPerM: 2, outputPerM: 8 });
    expect(p('openai', 'o3-mini')).toMatchObject({ inputPerM: 1.1, outputPerM: 4.4 });
    expect(p('openai', 'o4-mini')).toMatchObject({ inputPerM: 1.1, outputPerM: 4.4 });
    expect(p('openai', 'o1')).toMatchObject({ inputPerM: 15, outputPerM: 60 });
  });

  it('prices Google Gemini API models, with the long-prompt tier for 2.5 Pro', () => {
    expect(p('google', 'gemini-2.5-pro')).toMatchObject({
      inputPerM: 1.25, outputPerM: 10, longPrompt: { abovePromptTokens: 200_000, inputPerM: 2.5, outputPerM: 15 },
    });
    expect(p('google', 'gemini-2.5-flash')).toMatchObject({ inputPerM: 0.3, outputPerM: 2.5 });
    expect(p('google', 'models/gemini-2.5-flash-lite')).toMatchObject({ inputPerM: 0.1, outputPerM: 0.4 });
    expect(p('google', 'gemini-2.0-flash-001')).toMatchObject({ inputPerM: 0.1, outputPerM: 0.4 });
    expect(p('google', 'gemini-3-pro-preview')).toMatchObject({ inputPerM: 2, outputPerM: 12 });
  });

  it('prices DeepSeek chat, reasoner and v4 models', () => {
    expect(p('deepseek', 'deepseek-chat')).toMatchObject({ inputPerM: 0.28, outputPerM: 0.42 });
    expect(p('deepseek', 'deepseek-reasoner')).toMatchObject({ inputPerM: 0.28, outputPerM: 0.42 });
    expect(p('deepseek', 'deepseek-v4-pro')).toMatchObject({ inputPerM: 1.32, outputPerM: 3.96, cacheReadPerM: 0.044 });
    expect(p('deepseek', 'deepseek-v4-pro-0813')).toMatchObject({ inputPerM: 1.32, outputPerM: 3.96 });
    expect(p('deepseek', 'deepseek-v4-flash')).toMatchObject({ inputPerM: 0.3, outputPerM: 1.2, cacheReadPerM: 0.006 });
    expect(p('deepseek', 'deepseek-v4-flash-vision-exp')).toMatchObject({ inputPerM: 0.3, outputPerM: 1.2 });
    expect(p('deepseek', 'deepseek-v4.1-flash-1017')).toMatchObject({ inputPerM: 0.3, outputPerM: 1.2 });
  });

  it('never invents pricing (or $0) for unknown, custom, fine-tuned or non-API models', () => {
    const unknown: Array<[string, string]> = [
      ['openai', 'ft:gpt-4o-2024-08-06:acme::abc123'],
      ['openai', 'gpt-4o-search-preview'],
      ['openai', 'gpt-99'],
      ['openai', 'my-gpt-5'],
      ['anthropic', 'claude-opus-9-9'],
      ['anthropic', 'claude-mystery-4-5'],
      ['anthropic', 'cli:default'],
      ['google', 'gemini-2.5-flash-image'],
      ['google', 'gemma-3-27b-it'],
      ['deepseek', 'deepseek-custom'],
      ['deepseek', 'deepseek-v4-max'],
      ['deepseek', 'deepseek-v4'],
      ['deepseek', 'deepseek-v4-pro:ft-acme'],
      ['deepseek', 'deepseek-v4-pro-custom-ft'],
      ['deepseek', 'deepseek-embedding-v1'],
      ['ollama', 'gpt-4o'],
      ['openrouter', 'openai/gpt-4o'],
      ['magpie', 'claude/claude-sonnet-4-5'],
      ['openai', ''],
    ];
    for (const [provider, id] of unknown) expect(p(provider, id), `${provider}:${id}`).toBeUndefined();
  });

  it('only attaches fallback pricing when the provider did not report pricing itself', () => {
    const live = { source: 'provider' as const, inputPerM: 0, outputPerM: 0 };
    const kept = withKnownPricing({ providerId: 'anthropic', id: 'claude-sonnet-4-5', pricing: live });
    expect(kept.pricing).toBe(live);
    expect(withKnownPricing({ providerId: 'anthropic', id: 'claude-sonnet-4-5' }).pricing?.inputPerM).toBe(3);
    expect(withKnownPricing({ providerId: 'anthropic', id: 'custom' })).not.toHaveProperty('pricing');
  });
});

describe('discoverModels attaches published fallback pricing', () => {
  afterEach(() => vi.restoreAllMocks());

  const mockJson = (body: unknown) =>
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } }));
  const byId = (models: Awaited<ReturnType<typeof discoverModels>>) => Object.fromEntries(models.map((m) => [m.id, m.pricing]));

  it('Anthropic', async () => {
    mockJson({ data: [{ id: 'claude-sonnet-4-5-20250929', display_name: 'Claude Sonnet 4.5' }, { id: 'claude-future-9' }] });
    const pricing = byId(await discoverModels({ providerId: 'anthropic', method: 'api_key', apiKey: 'k', connectedAt: 'now' }));
    expect(pricing['claude-sonnet-4-5-20250929']).toMatchObject({ source: 'provider', inputPerM: 3, outputPerM: 15 });
    expect(pricing['claude-future-9']).toBeUndefined();
  });

  it('OpenAI', async () => {
    mockJson({ data: [{ id: 'gpt-4o' }, { id: 'ft:gpt-4o:acme::1' }] });
    const pricing = byId(await discoverModels({ providerId: 'openai', method: 'api_key', apiKey: 'k', connectedAt: 'now' }));
    expect(pricing['gpt-4o']).toMatchObject({ inputPerM: 2.5, outputPerM: 10 });
    expect(pricing['ft:gpt-4o:acme::1']).toBeUndefined();
  });

  it('Google', async () => {
    mockJson({
      models: [
        { name: 'models/gemini-2.5-flash', supportedGenerationMethods: ['generateContent'] },
        { name: 'models/tunedModels-x', supportedGenerationMethods: ['generateContent'] },
        { name: 'models/embedding-001', supportedGenerationMethods: ['embedContent'] },
      ],
    });
    const models = await discoverModels({ providerId: 'google', method: 'api_key', apiKey: 'k', connectedAt: 'now' });
    expect(models.map((m) => m.id)).toEqual(['gemini-2.5-flash', 'tunedModels-x']);
    expect(byId(models)['gemini-2.5-flash']).toMatchObject({ inputPerM: 0.3, outputPerM: 2.5 });
    expect(byId(models)['tunedModels-x']).toBeUndefined();
  });

  it('OpenRouter keeps its own live pricing and Magpie never gets a fallback', async () => {
    mockJson({ data: [{ id: 'openai/gpt-4o', pricing: { prompt: '0.000001', completion: '0.000002' } }, { id: 'x/unpriced' }] });
    const or = byId(await discoverModels({ providerId: 'openrouter', method: 'api_key', apiKey: 'k', connectedAt: 'now' }));
    expect(or['openai/gpt-4o']).toEqual({ inputPerM: 1, outputPerM: 2, source: 'provider' });
    expect(or['x/unpriced']).toBeUndefined();
    mockJson({ data: [{ id: 'claude/claude-sonnet-4-5' }] });
    const mp = await discoverModels({ providerId: 'magpie', method: 'local_endpoint', endpointUrl: 'http://127.0.0.1:3425', connectedAt: 'now' });
    expect(mp[0].pricing).toBeUndefined();
  });
});

describe('Gemini CLI execution over stdin', () => {
  let dir = '';
  const saved = process.env.PATH;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ahq-gemini-cli-'));
  });
  afterEach(() => {
    process.env.PATH = saved;
    fs.rmSync(dir, { recursive: true, force: true });
  });

  function installFakeGemini(): { argsFile: string; stdinFile: string } {
    const argsFile = path.join(dir, 'args.txt');
    const stdinFile = path.join(dir, 'stdin.txt');
    const bin = path.join(dir, 'bin');
    fs.mkdirSync(bin);
    const script = `#!/bin/sh
for a in "$@"; do printf '%s\\n' "$a"; done > '${argsFile}'
cat > '${stdinFile}'
printf 'stdin-bytes=%s' "$(wc -c < '${stdinFile}' | tr -d ' ')"
`;
    fs.writeFileSync(path.join(bin, 'gemini'), script, { mode: 0o755 });
    process.env.PATH = `${bin}${path.delimiter}${saved ?? ''}`;
    return { argsFile, stdinFile };
  }

  const run = (model: string, content: string, system?: string) => {
    const deltas: string[] = [];
    return chat({
      connection: { providerId: 'google', method: 'cli', connectedAt: 'now' },
      model,
      system,
      messages: [{ role: 'user', content }],
      cwd: dir,
      signal: new AbortController().signal,
      onDelta: (t) => deltas.push(t),
    }).then((res) => ({ res, deltas }));
  };

  it.skipIf(process.platform === 'win32')('streams a >120KB prompt over stdin and forwards -m', async () => {
    const { argsFile, stdinFile } = installFakeGemini();
    const big = 'x'.repeat(130_000) + ' END-MARKER';
    const { res, deltas } = await run('cli:gemini-2.5-pro', big, 'be brief');

    const sent = fs.readFileSync(stdinFile, 'utf8');
    expect(sent.length).toBeGreaterThan(120_000);
    expect(sent).toContain('<instructions>\nbe brief\n</instructions>');
    expect(sent.endsWith('END-MARKER')).toBe(true);
    expect(res.text).toBe(`stdin-bytes=${Buffer.byteLength(sent)}`);
    expect(deltas.join('')).toBe(res.text);

    // the prompt is never put on argv: only `-p ''` and the model flag
    expect(fs.readFileSync(argsFile, 'utf8')).toBe('-p\n\n-m\ngemini-2.5-pro\n');
  });

  it.skipIf(process.platform === 'win32')('omits -m for the default model alias', async () => {
    const { argsFile } = installFakeGemini();
    await run('cli:default', 'hello');
    expect(fs.readFileSync(argsFile, 'utf8')).toBe('-p\n\n');
  });

  it.skipIf(process.platform === 'win32')('surfaces a non-zero exit as an error with stderr', async () => {
    const bin = path.join(dir, 'bin');
    fs.mkdirSync(bin);
    fs.writeFileSync(path.join(bin, 'gemini'), "#!/bin/sh\ncat >/dev/null\necho 'auth required' >&2\nexit 3\n", { mode: 0o755 });
    process.env.PATH = `${bin}${path.delimiter}${saved ?? ''}`;
    await expect(run('cli:default', 'hi')).rejects.toThrow('auth required');
  });
});
