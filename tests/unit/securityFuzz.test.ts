import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { parseDeepLink } from '../../electron/deepLink';
import { checkedRequestUrl, providerFetch, validateEndpoint } from '../../server/network';
import { executionTimeoutMs, parseAllowedCommand, resolveInside } from '../../server/security';
import { deleteFile, writeFile } from '../../server/workspace';
import { escapeCsvCell } from '@/engine/reportExport';
import { MAX_PROFILE_BYTES, parseSettingsProfile } from '@/utils/profileExport';

describe('security fuzzing suite', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ahq-fuzz-root-'));
  const sibling = `${root}-evil`;
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'ahq-fuzz-out-'));
  fs.mkdirSync(sibling, { recursive: true });
  fs.mkdirSync(path.join(root, 'src'), { recursive: true });
  fs.writeFileSync(path.join(sibling, 'secret.txt'), 'sibling-secret');
  fs.writeFileSync(path.join(outside, 'secret.txt'), 'outside-secret');
  if (process.platform !== 'win32') {
    fs.symlinkSync(outside, path.join(root, 'src', 'escape-link'));
    fs.symlinkSync(path.join(outside, 'secret.txt'), path.join(root, 'src', 'file-link.txt'));
  }

  afterAll(() => {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(sibling, { recursive: true, force: true });
    fs.rmSync(outside, { recursive: true, force: true });
  });

  afterEach(() => vi.unstubAllEnvs());

  it('blocks 20+ workspace path traversal, sibling prefix, null byte, and symlink escape payloads', () => {
    const siblingName = path.basename(sibling);
    const vectors = [
      '',
      '.',
      './',
      '\0',
      'src/file\0.ts',
      'src/..',
      '../etc/passwd',
      '../../secret.txt',
      '../../../etc/shadow',
      `../${siblingName}/secret.txt`,
      `src/../../${siblingName}/secret.txt`,
      '/etc/passwd',
      '//etc/passwd',
      sibling,
      `${sibling}/secret.txt`,
      'src/../../../../../../tmp/evil',
      ...(process.platform !== 'win32' ? ['src/escape-link/secret.txt', 'src/escape-link/new.txt', 'src/file-link.txt'] : []),
      ...(process.platform === 'win32' ? ['src\\..\\..\\outside.txt', 'C:\\Windows\\System32\\cmd.exe'] : []),
    ];

    for (const vec of vectors) {
      expect(resolveInside(root, vec), `resolveInside should block ${JSON.stringify(vec)}`).toBeNull();
      expect(() => writeFile(root, vec, 'pwned'), `writeFile should reject ${JSON.stringify(vec)}`).toThrow();
      expect(() => deleteFile(root, vec), `deleteFile should reject ${JSON.stringify(vec)}`).toThrow();
    }
    expect(fs.readFileSync(path.join(sibling, 'secret.txt'), 'utf8')).toBe('sibling-secret');
    expect(fs.readFileSync(path.join(outside, 'secret.txt'), 'utf8')).toBe('outside-secret');
  });

  it('blocks SSRF metadata, IPv6-mapped IPv4, lookalike hostnames, credentialed URLs, and redirects', async () => {
    vi.stubEnv('AGENT_HQ_ALLOWED_ENDPOINTS', '');
    const evilUrls = [
      'http://169.254.169.254/latest/meta-data/',
      'http://[::ffff:169.254.169.254]/',
      'http://[::ffff:127.0.0.1]/v1/models',
      'http://0.0.0.0:3425',
      'https://api.deepseek.com.evil.example/models',
      'https://api.openai.com@evil.example/v1/chat/completions',
      'https://user:pass@api.anthropic.com/v1/messages',
      'http://127.0.0.1:3425/#fragment',
      'javascript:alert(1)',
      'file:///etc/hosts',
      'ftp://127.0.0.1/file',
    ];
    for (const u of evilUrls) {
      expect(() => validateEndpoint(u), u).toThrow();
      await expect(providerFetch(u), u).rejects.toThrow();
    }

    // Also reject redirects at runtime
    let redirectTargetHit = false;
    const targetSrv = http.createServer((_req, res) => {
      redirectTargetHit = true;
      res.end('ok');
    });
    const bounceSrv = http.createServer((_req, res) => {
      const port = (targetSrv.address() as AddressInfo).port;
      res.writeHead(302, { location: `http://127.0.0.1:${port}/steal` });
      res.end();
    });
    await new Promise<void>((r) => targetSrv.listen(0, '127.0.0.1', r));
    await new Promise<void>((r) => bounceSrv.listen(0, '127.0.0.1', r));
    try {
      const bouncePort = (bounceSrv.address() as AddressInfo).port;
      expect(checkedRequestUrl(`http://127.0.0.1:${bouncePort}/`).hostname).toBe('127.0.0.1');
      await expect(providerFetch(`http://127.0.0.1:${bouncePort}/`)).rejects.toThrow();
      expect(redirectTargetHit).toBe(false);
    } finally {
      bounceSrv.close();
      targetSrv.close();
    }
  });

  it('blocks shell metacharacters, git write/exec flags, and out-of-root args in command allowlist', () => {
    const injections = [
      'git status; whoami',
      'git status && cat /etc/passwd',
      'git status || id',
      'git status | sh',
      'git status `id`',
      'git status $(whoami)',
      'git status\nrm -rf /',
      'git diff --output=/tmp/pwned',
      'git diff --ext-diff',
      'git log --textconv',
      'git ls-files --upload-pack=evil',
      'git -c core.sshCommand=evil status',
      'git --exec-path=/tmp status',
      'ls /etc/passwd',
      'ls --color=auto ../outside',
      'npx evil-remote-pkg',
      'node -e "process.exit(1)"',
      'bash -c "id"',
    ];
    for (const cmd of injections) {
      expect(parseAllowedCommand(cmd).ok, `expected refusal for: ${cmd}`).toBe(false);
    }
    expect(executionTimeoutMs(Number.NaN)).toBe(120_000);
    expect(executionTimeoutMs(-999)).toBe(1000);
    expect(executionTimeoutMs(10_000_000)).toBe(600_000);
  });

  it('sanitizes agenthq:// deep links and blocks malformed/relative paths or wrong schemes', () => {
    expect(parseDeepLink('agenthq://view/settings')).toEqual({ type: 'navigate', view: 'settings' });
    expect(parseDeepLink('agenthq://open?path=/tmp/project/../safe')).toEqual({ type: 'open-project', path: '/tmp/safe' });
    for (const bad of [
      'http://view/settings',
      'javascript://open?path=/tmp',
      'agenthq://view/unknownview',
      'agenthq://open?path=relative/dir',
      'agenthq://open?path=/tmp/bad%00path',
      'agenthq://exec?cmd=rm',
      'not a url',
    ]) {
      expect(parseDeepLink(bad), bad).toBeNull();
    }
  });

  it('blocks prototype pollution and oversized payloads in imported settings profiles', () => {
    const protoJson = '{"schemaVersion":1,"__proto__":{"polluted":true},"typography":{"uiFontSize":14}}';
    const r1 = parseSettingsProfile(protoJson);
    expect(r1.ok).toBe(false);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();

    const ctorJson = '{"schemaVersion":1,"runLimits":{"constructor":{"prototype":{"pwn":true}}}}';
    expect(parseSettingsProfile(ctorJson).ok).toBe(false);

    const oversized = JSON.stringify({ schemaVersion: 1, verificationCommand: 'x'.repeat(MAX_PROFILE_BYTES + 10) });
    expect(parseSettingsProfile(oversized).ok).toBe(false);

    expect(parseSettingsProfile('[]').ok).toBe(false);
    expect(parseSettingsProfile('{"schemaVersion":99}').ok).toBe(false);

    let deep: Record<string, unknown> = { leaf: 1 };
    for (let i = 0; i < 25; i++) deep = { nested: deep };
    expect(parseSettingsProfile(JSON.stringify({ schemaVersion: 1, extra: deep })).ok).toBe(false);
  });

  it('neutralizes spreadsheet formula injection in CSV exports across dangerous prefixes', () => {
    for (const dangerous of ['=SUM(A1:A2)', '+cmd|"/C calc"!A0', '-2+3', '@SUM(1+1)', '\t=1', '\r=1']) {
      const escaped = escapeCsvCell(dangerous);
      const unquoted = escaped.startsWith('"') ? escaped.slice(1) : escaped;
      expect(unquoted.startsWith("'"), `missing leading quote for ${JSON.stringify(dangerous)} -> ${escaped}`).toBe(true);
    }
    expect(escapeCsvCell(-42)).toBe('-42');
    expect(escapeCsvCell('normal "text", ok')).toBe('"normal ""text"", ok"');
  });
});
