import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  clearSystemFontCache,
  FontError,
  installNerdFont,
  isValidFontBuffer,
  listInstalledFonts,
  NERD_FONT_CATALOG,
  parseFcListOutput,
  parseWindowsRegFonts,
  readInstalledFontFile,
  removeNerdFont,
  systemFontsInstallTargetLabel,
  systemUserFontsDir,
} from '../../server/fonts';
import {
  buildMonoFontStack,
  buildUiFontStack,
  DEFAULT_TYPOGRAPHY,
  MONO_FONT_MAX,
  MONO_FONT_MIN,
  normalizeTypography,
  sanitizeFontName,
  UI_FONT_MAX,
  UI_FONT_MIN,
} from '../../src/utils/typography';

describe('server/fonts discovery and Nerd Font installer', () => {
  const prevConfigDir = process.env.AGENT_HQ_CONFIG_DIR;
  let tmpDir = '';

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ahq-fonts-test-'));
    process.env.AGENT_HQ_CONFIG_DIR = tmpDir;
    clearSystemFontCache();
  });

  afterEach(() => {
    if (prevConfigDir === undefined) delete process.env.AGENT_HQ_CONFIG_DIR;
    else process.env.AGENT_HQ_CONFIG_DIR = prevConfigDir;
    fs.rmSync(tmpDir, { recursive: true, force: true });
    clearSystemFontCache();
  });

  it('parses fc-list output, removes duplicates/hidden names, and detects monospace & Nerd Fonts', () => {
    const sample = [
      'JetBrainsMono Nerd Font,JetBrainsMono NF:spacing=100',
      'IBM Plex Sans Arabic,IBM Plex Sans Arabic Medium:',
      '.LastResort:',
      'DejaVu Sans Mono:spacing=100',
      'Arial:',
      'Arial:',
      'Cascadia Code:spacing=90',
    ].join('\n');

    const parsed = parseFcListOutput(sample);
    const byName = new Map(parsed.map((f) => [f.family, f]));

    expect(byName.has('.LastResort')).toBe(false);
    expect(parsed.filter((f) => f.family === 'Arial')).toHaveLength(1);
    expect(byName.get('Arial')).toEqual({ family: 'Arial', mono: false, nerd: false });
    expect(byName.get('IBM Plex Sans Arabic')).toEqual({ family: 'IBM Plex Sans Arabic', mono: false, nerd: false });
    expect(byName.get('DejaVu Sans Mono')).toEqual({ family: 'DejaVu Sans Mono', mono: true, nerd: false });
    expect(byName.get('JetBrainsMono Nerd Font')).toEqual({ family: 'JetBrainsMono Nerd Font', mono: true, nerd: true });
    expect(byName.get('JetBrainsMono NF')).toEqual({ family: 'JetBrainsMono NF', mono: true, nerd: true });
    expect(byName.get('Cascadia Code')).toEqual({ family: 'Cascadia Code', mono: true, nerd: false });
  });

  it('parses Windows registry font values and strips style suffixes', () => {
    const regOut = [
      'HKEY_LOCAL_MACHINE\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Fonts',
      '    Segoe UI (TrueType)    REG_SZ    segoeui.ttf',
      '    Segoe UI Bold Italic (TrueType)    REG_SZ    segoeuiz.ttf',
      '    Cascadia Mono Regular (TrueType)    REG_SZ    CascadiaMono.ttf',
      '    Hack Nerd Font Bold (OpenType)    REG_SZ    HackNerdFont-Bold.ttf',
    ].join('\n');

    const parsed = parseWindowsRegFonts(regOut);
    expect(parsed.map((p) => p.family)).toEqual(['Cascadia Mono', 'Hack Nerd Font', 'Segoe UI']);
    expect(parsed.find((p) => p.family === 'Cascadia Mono')?.mono).toBe(true);
    expect(parsed.find((p) => p.family === 'Hack Nerd Font')).toEqual({ family: 'Hack Nerd Font', mono: true, nerd: true });
  });

  it('validates font binary magic headers and rejects HTML/corrupt payloads', () => {
    const ttf = Buffer.concat([Buffer.from([0x00, 0x01, 0x00, 0x00]), Buffer.alloc(32)]);
    const otf = Buffer.concat([Buffer.from('OTTO'), Buffer.alloc(32)]);
    const woff2 = Buffer.concat([Buffer.from('wOF2'), Buffer.alloc(32)]);
    const html = Buffer.from('<!doctype html><html>404</html>');

    expect(isValidFontBuffer(ttf)).toBe(true);
    expect(isValidFontBuffer(otf)).toBe(true);
    expect(isValidFontBuffer(woff2)).toBe(true);
    expect(isValidFontBuffer(html)).toBe(false);
    expect(isValidFontBuffer(Buffer.alloc(4))).toBe(false);
  });

  it('installs, lists, serves, and removes a curated Nerd Font pack atomically', async () => {
    const fakeTtf = Buffer.concat([Buffer.from([0x00, 0x01, 0x00, 0x00]), Buffer.alloc(64, 0x41)]);
    const requestedUrls: string[] = [];
    const mockFetch = (async (url: string | URL) => {
      requestedUrls.push(String(url));
      return new Response(fakeTtf, {
        status: 200,
        headers: { 'content-length': String(fakeTtf.length) },
      });
    }) as unknown as typeof fetch;

    const installed = await installNerdFont('fira-code-nf', { fetchImpl: mockFetch });
    const expectedSpec = NERD_FONT_CATALOG.find((c) => c.id === 'fira-code-nf')!;
    expect(installed.id).toBe('fira-code-nf');
    expect(installed.family).toBe('FiraCode Nerd Font');
    expect(installed.files).toHaveLength(expectedSpec.variants.length);
    expect(requestedUrls.every((u) => u.startsWith('https://raw.githubusercontent.com/ryanoasis/nerd-fonts/'))).toBe(true);

    const listed = listInstalledFonts();
    expect(listed).toHaveLength(1);
    expect(listed[0].files[0].url).toContain('/api/fonts/file?id=fira-code-nf');

    const served = readInstalledFontFile('fira-code-nf', expectedSpec.variants[0].filename);
    expect(served.contentType).toBe('font/ttf');
    expect(served.buffer.equals(fakeTtf)).toBe(true);

    expect(() => readInstalledFontFile('../etc', 'passwd')).toThrow(FontError);
    expect(() => readInstalledFontFile('fira-code-nf', '../../evil.ttf')).toThrow(FontError);

    await removeNerdFont('fira-code-nf', { execCmd: async () => '' });
    expect(listInstalledFonts()).toEqual([]);
  });

  it('resolves per-user OS font folders across platforms and rejects path traversal', () => {
    expect(systemUserFontsDir('fira-code-nf', 'linux', { XDG_DATA_HOME: '/tmp/xdg' } as unknown as NodeJS.ProcessEnv))
      .toBe(path.join('/tmp/xdg', 'fonts', 'agent-hq', 'fira-code-nf'));
    expect(systemUserFontsDir('fira-code-nf', 'darwin', { HOME: '/Users/demo' } as unknown as NodeJS.ProcessEnv))
      .toBe(path.join('/Users/demo', 'Library', 'Fonts', 'AgentHQ', 'fira-code-nf'));
    expect(systemUserFontsDir('fira-code-nf', 'win32', { LOCALAPPDATA: 'C:\\Users\\Demo\\AppData\\Local' } as unknown as NodeJS.ProcessEnv))
      .toBe(path.join('C:\\Users\\Demo\\AppData\\Local', 'Microsoft', 'Windows', 'Fonts'));
    expect(systemUserFontsDir('../evil', 'linux', { XDG_DATA_HOME: '/tmp/xdg' } as unknown as NodeJS.ProcessEnv)).toBeNull();
    expect(systemFontsInstallTargetLabel('linux')).toBe('~/.local/share/fonts/agent-hq');
    expect(systemFontsInstallTargetLabel('darwin')).toBe('~/Library/Fonts/AgentHQ');
    expect(systemFontsInstallTargetLabel('win32')).toContain('%LOCALAPPDATA%');
  });

  it('installs Nerd Fonts to per-user system fonts folder, promotes app-only without re-downloading, and cleans up both scopes', async () => {
    const fakeTtf = Buffer.concat([Buffer.from([0x00, 0x01, 0x00, 0x00]), Buffer.alloc(64, 0x42)]);
    const xdgDir = path.join(tmpDir, 'xdg-data');
    const mockEnv = { ...process.env, XDG_DATA_HOME: xdgDir };
    const cmds: Array<{ cmd: string; args: string[] }> = [];
    const execCmd = async (cmd: string, args: string[]) => {
      cmds.push({ cmd, args });
      return '';
    };
    let fetchCount = 0;
    const mockFetch = (async () => {
      fetchCount++;
      return new Response(fakeTtf, {
        status: 200,
        headers: { 'content-length': String(fakeTtf.length) },
      });
    }) as unknown as typeof fetch;

    // 1. Install app-only first
    const appRec = await installNerdFont('fira-code-nf', {
      scope: 'app',
      fetchImpl: mockFetch,
      execCmd,
      platform: 'linux',
      env: mockEnv,
    });
    expect(appRec.scope).toBe('app');
    expect(appRec.systemPath).toBeUndefined();
    const downloadsAfterApp = fetchCount;
    expect(downloadsAfterApp).toBe(appRec.files.length);

    // 2. Promote app-only -> system: zero additional network fetches!
    const sysRec = await installNerdFont('fira-code-nf', {
      scope: 'system',
      fetchImpl: mockFetch,
      execCmd,
      platform: 'linux',
      env: mockEnv,
    });
    expect(fetchCount).toBe(downloadsAfterApp);
    expect(sysRec.scope).toBe('system');
    const expectedSysDir = path.join(xdgDir, 'fonts', 'agent-hq', 'fira-code-nf');
    expect(sysRec.systemPath).toBe(expectedSysDir);
    for (const f of sysRec.files) {
      expect(fs.existsSync(path.join(expectedSysDir, f.filename))).toBe(true);
    }
    expect(cmds.some((c) => c.cmd === 'fc-cache' && c.args[0] === '-f')).toBe(true);

    // Manifest persists scope + systemPath cleanly
    expect(listInstalledFonts()[0]?.scope).toBe('system');

    // 3. Uninstall removes both app-local cache and system font folder + refreshes fontconfig
    await removeNerdFont('fira-code-nf', { execCmd, platform: 'linux', env: mockEnv });
    expect(listInstalledFonts()).toEqual([]);
    expect(fs.existsSync(expectedSysDir)).toBe(false);

    // 4. Windows registry flow (reg add / reg delete)
    const winLocalAppData = path.join(tmpDir, 'win-localappdata');
    const winCmds: Array<{ cmd: string; args: string[] }> = [];
    const winExec = async (cmd: string, args: string[]) => {
      winCmds.push({ cmd, args });
      return 'The operation completed successfully.';
    };
    const winRec = await installNerdFont('hack-nf', {
      scope: 'system',
      fetchImpl: mockFetch,
      execCmd: winExec,
      platform: 'win32',
      env: { ...process.env, LOCALAPPDATA: winLocalAppData },
    });
    expect(winRec.scope).toBe('system');
    expect(winCmds.some((c) => c.cmd === 'reg' && c.args[0] === 'add')).toBe(true);
    await removeNerdFont('hack-nf', {
      execCmd: winExec,
      platform: 'win32',
      env: { ...process.env, LOCALAPPDATA: winLocalAppData },
    });
    expect(winCmds.some((c) => c.cmd === 'reg' && c.args[0] === 'delete')).toBe(true);
  });

  it('rejects unknown Nerd Font ids and invalid font bytes without leaving temp files behind', async () => {
    await expect(installNerdFont('not-in-allowlist')).rejects.toThrow(FontError);

    const badFetch = (async () => new Response('<html>error</html>', { status: 200 })) as unknown as typeof fetch;
    await expect(installNerdFont('hack-nf', { fetchImpl: badFetch })).rejects.toThrow(/valid/i);
    expect(listInstalledFonts()).toEqual([]);
  });
});

describe('typography normalization and stacks', () => {
  it('clamps sizes, sanitizes CSS-unsafe characters, and preserves Arabic fallbacks', () => {
    expect(normalizeTypography(undefined)).toEqual(DEFAULT_TYPOGRAPHY);
    expect(sanitizeFontName('Inter"; body { color: red }')).toBe('Inter body  color red');

    const clamped = normalizeTypography({
      uiFont: 'Cairo',
      uiFontSize: 99,
      monoFont: 'JetBrainsMono Nerd Font;url(x)',
      monoFontSize: 4,
    });
    expect(clamped.uiFontSize).toBe(UI_FONT_MAX);
    expect(clamped.monoFontSize).toBe(MONO_FONT_MIN);

    const lowUi = normalizeTypography({ uiFontSize: 2, monoFontSize: 50 });
    expect(lowUi.uiFontSize).toBe(UI_FONT_MIN);
    expect(lowUi.monoFontSize).toBe(MONO_FONT_MAX);

    expect(buildUiFontStack('default')).toContain('"IBM Plex Sans Arabic"');
    expect(buildUiFontStack('Cairo')).toContain('"Cairo", "IBM Plex Sans Arabic"');
    expect(buildMonoFontStack('default')).toContain('"JetBrains Mono", "IBM Plex Sans Arabic"');
    expect(buildMonoFontStack('FiraCode Nerd Font')).toContain('"FiraCode Nerd Font", "JetBrains Mono", "IBM Plex Sans Arabic"');
  });
});
