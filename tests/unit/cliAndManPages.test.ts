import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawnSync } from 'child_process';
import { describe, expect, it } from 'vitest';
import { findManPageFile, formatCliHelp, manPageFilename, parseCliArgs } from '../../electron/cli';

const repoRoot = path.resolve(import.meta.dirname, '../..');
const manDir = path.join(repoRoot, 'docs', 'man');

function hasGroff(): boolean {
  if (process.platform === 'win32') return false;
  return spawnSync('groff', ['--version'], { stdio: 'ignore' }).status === 0;
}

describe('CLI argument parser', () => {
  it('handles --help, --version, and --man topics across packaged and dev argv layouts', () => {
    expect(parseCliArgs(['/usr/bin/agent-hq', '--help'])).toEqual({ action: 'help' });
    expect(parseCliArgs(['/usr/bin/electron', '.', '-V'], { isDefaultApp: true })).toEqual({ action: 'version' });
    expect(parseCliArgs(['/usr/bin/agent-hq', '--man'])).toEqual({ action: 'man', manTopic: '1' });
    expect(parseCliArgs(['/usr/bin/agent-hq', '--man', 'config'])).toEqual({ action: 'man', manTopic: '5' });
    expect(parseCliArgs(['/usr/bin/agent-hq', '--man=api'])).toEqual({ action: 'man', manTopic: '7' });
    expect(parseCliArgs(['/usr/bin/agent-hq', '--man=bad']).error).toMatch(/Unknown man page topic/);
  });

  it('parses --serve, --port, --lan, --json, --workspace, --view, deep links, and positional dirs', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ahq-cli-'));
    try {
      const serve = parseCliArgs(
        ['node', 'server/start.ts', '--serve', '--port=0', '--lan', '--json', '--workspace', tmpDir],
        { isDefaultApp: true },
      );
      expect(serve).toEqual({
        action: 'serve',
        port: 0,
        lan: true,
        json: true,
        workspace: path.resolve(tmpDir),
      });

      const gui = parseCliArgs(['/opt/Agent HQ/agent-hq', tmpDir, '--view', 'tasks', '--no-sandbox', '--remote-debugging-port=0']);
      expect(gui).toEqual({
        action: 'gui',
        workspace: path.resolve(tmpDir),
        view: 'tasks',
      });

      const deepLink = parseCliArgs(['/opt/Agent HQ/agent-hq', 'agenthq://view/reports']);
      expect(deepLink).toEqual({ action: 'gui', deepLink: 'agenthq://view/reports' });
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('rejects invalid ports and views while ignoring Electron Chromium flags', () => {
    expect(parseCliArgs(['agent-hq', '--port', '99999']).error).toMatch(/Invalid port/);
    expect(parseCliArgs(['agent-hq', '--port']).error).toMatch(/requires a port/);
    expect(parseCliArgs(['agent-hq', '--view=unknown']).error).toMatch(/Unknown view/);
    expect(parseCliArgs(['agent-hq', '--open']).error).toMatch(/requires a directory/);
    expect(parseCliArgs(['agent-hq', '--no-sandbox', '--user-data-dir=/tmp/profile'])).toEqual({ action: 'gui' });
  });

  it('parses headless run, mcp subcommand, and validates run flags', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ahq-cli-run-'));
    try {
      expect(parseCliArgs(['/usr/bin/agent-hq', '--mcp', '--workspace', tmpDir])).toEqual({
        action: 'mcp',
        workspace: path.resolve(tmpDir),
      });
      expect(parseCliArgs(['/usr/bin/agent-hq', 'mcp'])).toEqual({ action: 'mcp' });

      expect(
        parseCliArgs([
          '/usr/bin/agent-hq',
          'run',
          'Add',
          'tests',
          '--mode',
          'build',
          '--model=openai:gpt-5.1',
          '--verify',
          'npm test',
          '--apply',
          '--worktree',
          '--json',
          '-w',
          tmpDir,
        ]),
      ).toEqual({
        action: 'run',
        prompt: 'Add tests',
        mode: 'build',
        model: 'openai:gpt-5.1',
        verify: 'npm test',
        apply: true,
        worktree: true,
        json: true,
        workspace: path.resolve(tmpDir),
      });

      expect(parseCliArgs(['/usr/bin/agent-hq', 'run']).error).toMatch(/requires a prompt/);
      expect(parseCliArgs(['/usr/bin/agent-hq', 'run', 'hi', '--mode', 'bad']).error).toMatch(/Unknown mode/);
      expect(parseCliArgs(['/usr/bin/agent-hq', 'run', '--continue', '--goal', 'goal-1', '--mode', 'build'])).toEqual({
        action: 'run',
        continueGoal: true,
        goal: 'goal-1',
        mode: 'build',
      });
      expect(parseCliArgs(['/usr/bin/agent-hq', 'run', '--goal']).error).toMatch(/requires a progress goal ID/);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('formats CLI help and resolves bundled or repo man page paths', () => {
    const help = formatCliHelp('0.25.2');
    expect(help).toContain('Agent HQ 0.25.2');
    expect(help).toContain('--serve');
    expect(help).toContain('man 7 agent-hq-api');

    expect(manPageFilename('1')).toBe('agent-hq.1');
    expect(manPageFilename('5')).toBe('agent-hq-config.5');
    expect(manPageFilename('7')).toBe('agent-hq-api.7');
    expect(findManPageFile('7', ['/nonexistent-dir', manDir])).toBe(path.join(manDir, 'agent-hq-api.7'));
  });
});

describe('Unix man pages & API documentation sync', () => {
  const pages: Array<{ file: string; heading: RegExp; sections: string[] }> = [
    { file: 'agent-hq.1', heading: /^\.TH AGENT-HQ 1 /m, sections: ['NAME', 'SYNOPSIS', 'DESCRIPTION', 'OPTIONS', 'ENVIRONMENT', 'SEE ALSO'] },
    { file: 'agent-hq-config.5', heading: /^\.TH AGENT-HQ-CONFIG 5 /m, sections: ['NAME', 'DESCRIPTION', 'FILES', 'SECURITY NOTES', 'SEE ALSO'] },
    { file: 'agent-hq-api.7', heading: /^\.TH AGENT-HQ-API 7 /m, sections: ['NAME', 'DESCRIPTION', 'SEE ALSO'] },
  ];

  it('includes valid headers and required sections in all three man pages', () => {
    for (const page of pages) {
      const text = fs.readFileSync(path.join(manDir, page.file), 'utf8');
      expect(text).toMatch(page.heading);
      for (const section of page.sections) {
        expect(text).toContain(`.SH ${section}`);
      }
    }
  });

  it('documents every HTTP/SSE API route defined in server/api.ts inside agent-hq-api(7)', () => {
    const apiSource = fs.readFileSync(path.join(repoRoot, 'server', 'api.ts'), 'utf8');
    const manApi = fs.readFileSync(path.join(manDir, 'agent-hq-api.7'), 'utf8');
    const routes = Array.from(apiSource.matchAll(/^\s*'((?:GET|POST|PUT|PATCH|DELETE) \/api\/[^']+)'/gm), (m) => m[1]);
    expect(routes.length).toBeGreaterThanOrEqual(62);
    for (const route of routes) {
      expect(manApi, `Missing API route in docs/man/agent-hq-api.7: ${route}`).toContain(route);
    }
  });

  it.runIf(hasGroff())('renders every man page cleanly with zero groff warnings', () => {
    for (const page of pages) {
      const res = spawnSync('groff', ['-man', '-Tutf8', '-ww', path.join(manDir, page.file)], { encoding: 'utf8' });
      expect(res.status).toBe(0);
      expect(res.stderr.trim()).toBe('');
      expect(res.stdout).toContain('AGENT-HQ');
    }
  });
});
