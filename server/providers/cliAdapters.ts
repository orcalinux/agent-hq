import { spawn } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { claudeCliUsage, reportedClaudeModels } from '../cliModelIdentity';
import { parseCodexEvents } from '../codexEvents';
import { envFor, providerCliPath } from './cliDiscovery';
import type { ChatImage, ChatImageMime, ChatMessage, ChatRequest, ChatResult, ClaudeCliParsedResult } from './types';

/** Flattens system instructions and multi-turn messages into a single prompt for non-interactive CLIs. */
export function flattenForCli(system: string | undefined, messages: ChatMessage[]): string {
  const parts: string[] = [];
  if (system) parts.push(`<instructions>\n${system}\n</instructions>`);
  if (messages.length === 1) {
    parts.push(messages[0].content);
  } else {
    parts.push(
      messages
        .map((m) => `${m.role === 'user' ? 'User' : 'Assistant'}: ${m.content}`)
        .join('\n\n'),
    );
    parts.push('Respond to the last User message.');
  }
  return parts.join('\n\n');
}

/** Runs a CLI subprocess directly with abort/timeout support and stdin piping. */
export function runCliStreaming(
  binary: string,
  args: string[],
  input: string | undefined,
  cwd: string,
  signal: AbortSignal,
  timeoutMs = 10 * 60_000,
): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      const err = new Error('Aborted');
      err.name = 'AbortError';
      reject(err);
      return;
    }
    const child = spawn(binary, args, { cwd, env: envFor(binary), stdio: ['pipe', 'pipe', 'pipe'], shell: false });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => child.kill('SIGTERM'), timeoutMs);
    const onAbort = () => child.kill('SIGTERM');
    signal.addEventListener('abort', onAbort, { once: true });
    child.stdin.on('error', () => undefined);
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    child.on('error', (err) => {
      clearTimeout(timer);
      signal.removeEventListener('abort', onAbort);
      reject(err);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      signal.removeEventListener('abort', onAbort);
      if (signal.aborted) {
        const err = new Error('Aborted');
        err.name = 'AbortError';
        reject(err);
        return;
      }
      resolve({ code: code ?? 1, stdout, stderr });
    });
    if (input !== undefined) child.stdin.end(input);
    else child.stdin.end();
  });
}

/**
 * Gemini CLI arguments. The prompt is piped over stdin (`-p ''` switches it to non-interactive mode and
 * the empty value is appended to the stdin text), so prompt size is not bound by the OS argv limit.
 */
export function buildGeminiCliArgs(alias?: string): string[] {
  const args = ['-p', ''];
  const model = alias?.trim();
  if (model && model !== 'default' && !model.startsWith('-')) args.push('-m', model);
  return args;
}

/** Formats a prompt plus base64 images as a Claude CLI `stream-json` input frame. */
export function buildClaudeCliStreamInput(prompt: string, images: ChatImage[]): string {
  const content: Array<Record<string, unknown>> = images.map((img) => ({
    type: 'image',
    source: { type: 'base64', media_type: img.mimeType, data: img.data },
  }));
  content.push({ type: 'text', text: prompt });
  return JSON.stringify({ type: 'user', message: { role: 'user', content } });
}

/** Parses NDJSON or JSON stdout from Claude CLI, preferring the terminal result frame. */
export function parseClaudeCliOutput(stdout: string): ClaudeCliParsedResult | undefined {
  const lines = stdout.trim().split('\n').filter(Boolean);
  let lastParsed: ClaudeCliParsedResult | undefined;
  let lastResult: ClaudeCliParsedResult | undefined;
  for (const line of lines) {
    try {
      const obj = JSON.parse(line) as ClaudeCliParsedResult;
      if (obj && typeof obj === 'object') {
        lastParsed = obj;
        if (obj.type === 'result' || typeof obj.result === 'string' || typeof obj.is_error === 'boolean') {
          lastResult = obj;
        }
      }
    } catch {
      /* ignore non-JSON debug lines */
    }
  }
  return lastResult ?? lastParsed;
}

function imageExt(mime: ChatImageMime): string {
  if (mime === 'image/jpeg') return 'jpg';
  if (mime === 'image/webp') return 'webp';
  if (mime === 'image/gif') return 'gif';
  return 'png';
}

async function chatViaClaudeCli(binary: string, alias: string, prompt: string, allImages: ChatImage[], req: ChatRequest, start: number): Promise<ChatResult> {
  const args = allImages.length
    ? ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--tools', '', '--strict-mcp-config', '--no-session-persistence']
    : ['-p', '--output-format', 'json', '--tools', '', '--strict-mcp-config'];
  if (alias && alias !== 'default') args.push('--model', alias);
  const stdinPayload = allImages.length ? buildClaudeCliStreamInput(prompt, allImages) : prompt;
  const out = await runCliStreaming(binary, args, stdinPayload, req.cwd, req.signal);
  const parsed = parseClaudeCliOutput(out.stdout);
  if (out.code !== 0 || !parsed || parsed.is_error) {
    throw new Error(parsed?.result || out.stderr.trim().slice(0, 400) || `claude exited with code ${out.code}`);
  }
  const text = parsed.result ?? '';
  req.onDelta(text);
  return {
    text,
    resolvedModels: reportedClaudeModels(parsed),
    usage: parsed.usage ? claudeCliUsage(parsed.usage) : undefined,
    latencyMs: Date.now() - start,
  };
}

async function chatViaCodexCli(binary: string, alias: string, prompt: string, allImages: ChatImage[], req: ChatRequest, start: number): Promise<ChatResult> {
  const args = ['exec', '--json', '--skip-git-repo-check', '--sandbox', 'read-only'];
  if (alias && alias !== 'default') args.push('-m', alias);
  let tmpDir: string | undefined;
  try {
    if (allImages.length) {
      tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-hq-img-'));
      try {
        fs.chmodSync(tmpDir, 0o700);
      } catch {
        /* ignore chmod failure on unsupported filesystems */
      }
      allImages.forEach((img, index) => {
        const filePath = path.join(tmpDir!, `img-${index}.${imageExt(img.mimeType)}`);
        fs.writeFileSync(filePath, Buffer.from(img.data, 'base64'), { mode: 0o600 });
        args.push('-i', filePath);
      });
    }
    args.push('-');
    const out = await runCliStreaming(binary, args, prompt, req.cwd, req.signal);
    const parsed = parseCodexEvents(out.stdout);
    if (out.code !== 0 || parsed.error) throw new Error(parsed.error || out.stderr.trim().split('\n').slice(-3).join(' ').slice(0, 400) || `codex exited with code ${out.code}`);
    if (!parsed.text) throw new Error('Codex returned no final message.');
    req.onDelta(parsed.text);
    return {
      text: parsed.text,
      usage: parsed.usage,
      latencyMs: Date.now() - start,
    };
  } finally {
    if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

async function chatViaGeminiCli(binary: string, alias: string, prompt: string, allImages: ChatImage[], req: ChatRequest, start: number): Promise<ChatResult> {
  if (allImages.length) {
    throw new Error('Google Gemini CLI does not support image attachments in non-interactive prompt mode. Use Google Gemini API, Magpie, Claude CLI, or Codex CLI to analyze images.');
  }
  const out = await runCliStreaming(binary, buildGeminiCliArgs(alias), prompt, req.cwd, req.signal);
  if (out.code !== 0) throw new Error(out.stderr.trim().slice(0, 400) || `gemini exited with code ${out.code}`);
  req.onDelta(out.stdout);
  return { text: out.stdout, latencyMs: Date.now() - start };
}

/** Dispatches a chat request to the configured provider CLI binary. */
export async function chatViaCli(req: ChatRequest): Promise<ChatResult> {
  const start = Date.now();
  const { connection, model } = req;
  const binary = providerCliPath(connection.providerId);
  if (!binary) throw new Error('The provider CLI is not installed or not on PATH.');
  const alias = model.replace(/^cli:/, '');
  const allImages = req.messages.flatMap((m) => m.images ?? []);
  const prompt = flattenForCli(req.system, req.messages);

  if (connection.providerId === 'anthropic') return chatViaClaudeCli(binary, alias, prompt, allImages, req, start);
  if (connection.providerId === 'openai') return chatViaCodexCli(binary, alias, prompt, allImages, req, start);
  if (connection.providerId === 'google') return chatViaGeminiCli(binary, alias, prompt, allImages, req, start);

  throw new Error('This provider has no CLI execution support.');
}
