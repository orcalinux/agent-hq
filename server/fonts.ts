import crypto from 'crypto';
import { execFile } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { configDir } from './config';
import { resolveInside } from './security';

const NERD_FONTS_TAG = 'v3.5.1';
const NERD_FONTS_BASE_URL = `https://raw.githubusercontent.com/ryanoasis/nerd-fonts/${NERD_FONTS_TAG}/patched-fonts/`;
const MAX_FONT_BYTES = 12 * 1024 * 1024;
const DOWNLOAD_TIMEOUT_MS = 30_000;
const SYSTEM_FONT_CACHE_TTL_MS = 60_000;

export class FontError extends Error {
  constructor(public status: number, message: string) {
    super(message);
    this.name = 'FontError';
  }
}

export interface EmbeddedFontInfo {
  id: string;
  family: string;
  label: string;
  kind: 'ui' | 'mono';
}

export interface NerdFontVariantSpec {
  style: 'normal' | 'italic';
  weight: '400' | '500' | '700';
  filename: string;
  repoPath: string;
}

export interface NerdFontCatalogItem {
  id: string;
  family: string;
  label: string;
  description: string;
  ligatures: boolean;
  approxSizeMb: number;
  variants: NerdFontVariantSpec[];
}

export interface InstalledFontFile {
  style: 'normal' | 'italic';
  weight: '400' | '500' | '700';
  filename: string;
  format: 'truetype' | 'opentype' | 'woff2';
  url: string;
}

export type FontInstallScope = 'app' | 'system';

export interface InstalledFontRecord {
  id: string;
  family: string;
  label: string;
  scope: FontInstallScope;
  systemPath?: string;
  installedAt: string;
  files: InstalledFontFile[];
}

export interface SystemFontInfo {
  family: string;
  mono: boolean;
  nerd: boolean;
}

export const EMBEDDED_FONTS: EmbeddedFontInfo[] = [
  { id: 'ibm-plex-sans-arabic', family: 'IBM Plex Sans Arabic', label: 'IBM Plex Sans Arabic (Default · AR/EN)', kind: 'ui' },
  { id: 'jetbrains-mono', family: 'JetBrains Mono', label: 'JetBrains Mono (Default · Code & Terminal)', kind: 'mono' },
];

export const NERD_FONT_CATALOG: NerdFontCatalogItem[] = [
  {
    id: 'jetbrains-mono-nf',
    family: 'JetBrainsMono Nerd Font',
    label: 'JetBrainsMono Nerd Font',
    description: 'Clean coding proportions, sharp italics, ligatures & full Nerd Font glyphs.',
    ligatures: true,
    approxSizeMb: 7.4,
    variants: [
      { style: 'normal', weight: '400', filename: 'JetBrainsMonoNerdFont-Regular.ttf', repoPath: 'JetBrainsMono/Ligatures/JetBrainsMonoNerdFont-Regular.ttf' },
      { style: 'normal', weight: '700', filename: 'JetBrainsMonoNerdFont-Bold.ttf', repoPath: 'JetBrainsMono/Ligatures/JetBrainsMonoNerdFont-Bold.ttf' },
      { style: 'italic', weight: '400', filename: 'JetBrainsMonoNerdFont-Italic.ttf', repoPath: 'JetBrainsMono/Ligatures/JetBrainsMonoNerdFont-Italic.ttf' },
      { style: 'italic', weight: '700', filename: 'JetBrainsMonoNerdFont-BoldItalic.ttf', repoPath: 'JetBrainsMono/Ligatures/JetBrainsMonoNerdFont-BoldItalic.ttf' },
    ],
  },
  {
    id: 'fira-code-nf',
    family: 'FiraCode Nerd Font',
    label: 'FiraCode Nerd Font',
    description: 'Popular programming ligatures for arrows, comparisons & terminal prompts.',
    ligatures: true,
    approxSizeMb: 4.8,
    variants: [
      { style: 'normal', weight: '400', filename: 'FiraCodeNerdFont-Regular.ttf', repoPath: 'FiraCode/FiraCodeNerdFont-Regular.ttf' },
      { style: 'normal', weight: '500', filename: 'FiraCodeNerdFont-Medium.ttf', repoPath: 'FiraCode/FiraCodeNerdFont-Medium.ttf' },
      { style: 'normal', weight: '700', filename: 'FiraCodeNerdFont-Bold.ttf', repoPath: 'FiraCode/FiraCodeNerdFont-Bold.ttf' },
    ],
  },
  {
    id: 'caskaydia-cove-nf',
    family: 'CaskaydiaCove Nerd Font',
    label: 'CaskaydiaCove Nerd Font',
    description: 'Cascadia Code patched with Powerline, Devicons, and expressive italic forms.',
    ligatures: true,
    approxSizeMb: 7.2,
    variants: [
      { style: 'normal', weight: '400', filename: 'CaskaydiaCoveNerdFont-Regular.ttf', repoPath: 'CascadiaCode/CaskaydiaCoveNerdFont-Regular.ttf' },
      { style: 'normal', weight: '700', filename: 'CaskaydiaCoveNerdFont-Bold.ttf', repoPath: 'CascadiaCode/CaskaydiaCoveNerdFont-Bold.ttf' },
      { style: 'italic', weight: '400', filename: 'CaskaydiaCoveNerdFont-Italic.ttf', repoPath: 'CascadiaCode/CaskaydiaCoveNerdFont-Italic.ttf' },
      { style: 'italic', weight: '700', filename: 'CaskaydiaCoveNerdFont-BoldItalic.ttf', repoPath: 'CascadiaCode/CaskaydiaCoveNerdFont-BoldItalic.ttf' },
    ],
  },
  {
    id: 'hack-nf',
    family: 'Hack Nerd Font',
    label: 'Hack Nerd Font',
    description: 'Open-source bitmap-inspired source font with large x-height and crisp contrast.',
    ligatures: false,
    approxSizeMb: 6.1,
    variants: [
      { style: 'normal', weight: '400', filename: 'HackNerdFont-Regular.ttf', repoPath: 'Hack/HackNerdFont-Regular.ttf' },
      { style: 'normal', weight: '700', filename: 'HackNerdFont-Bold.ttf', repoPath: 'Hack/HackNerdFont-Bold.ttf' },
      { style: 'italic', weight: '400', filename: 'HackNerdFont-Italic.ttf', repoPath: 'Hack/HackNerdFont-Italic.ttf' },
      { style: 'italic', weight: '700', filename: 'HackNerdFont-BoldItalic.ttf', repoPath: 'Hack/HackNerdFont-BoldItalic.ttf' },
    ],
  },
  {
    id: 'meslo-lgm-nf',
    family: 'MesloLGM Nerd Font',
    label: 'MesloLGM Nerd Font',
    description: 'Recommended for Powerlevel10k, Starship prompts, and dense terminal dashboards.',
    ligatures: false,
    approxSizeMb: 7.5,
    variants: [
      { style: 'normal', weight: '400', filename: 'MesloLGMNerdFont-Regular.ttf', repoPath: 'Meslo/M/MesloLGMNerdFont-Regular.ttf' },
      { style: 'normal', weight: '700', filename: 'MesloLGMNerdFont-Bold.ttf', repoPath: 'Meslo/M/MesloLGMNerdFont-Bold.ttf' },
      { style: 'italic', weight: '400', filename: 'MesloLGMNerdFont-Italic.ttf', repoPath: 'Meslo/M/MesloLGMNerdFont-Italic.ttf' },
      { style: 'italic', weight: '700', filename: 'MesloLGMNerdFont-BoldItalic.ttf', repoPath: 'Meslo/M/MesloLGMNerdFont-BoldItalic.ttf' },
    ],
  },
  {
    id: 'iosevka-nf',
    family: 'Iosevka Nerd Font',
    label: 'Iosevka Nerd Font',
    description: 'Slender condensed monospace ideal for split diffs, sidebars, and wide output.',
    ligatures: true,
    approxSizeMb: 8.6,
    variants: [
      { style: 'normal', weight: '400', filename: 'IosevkaNerdFont-Regular.ttf', repoPath: 'Iosevka/IosevkaNerdFont-Regular.ttf' },
      { style: 'normal', weight: '700', filename: 'IosevkaNerdFont-Bold.ttf', repoPath: 'Iosevka/IosevkaNerdFont-Bold.ttf' },
      { style: 'italic', weight: '400', filename: 'IosevkaNerdFont-Italic.ttf', repoPath: 'Iosevka/IosevkaNerdFont-Italic.ttf' },
      { style: 'italic', weight: '700', filename: 'IosevkaNerdFont-BoldItalic.ttf', repoPath: 'Iosevka/IosevkaNerdFont-BoldItalic.ttf' },
    ],
  },
  {
    id: 'victor-mono-nf',
    family: 'VictorMono Nerd Font',
    label: 'VictorMono Nerd Font',
    description: 'Crisp semi-condensed shapes paired with cursive italics for syntax comments.',
    ligatures: true,
    approxSizeMb: 5.9,
    variants: [
      { style: 'normal', weight: '400', filename: 'VictorMonoNerdFont-Regular.ttf', repoPath: 'VictorMono/VictorMonoNerdFont-Regular.ttf' },
      { style: 'normal', weight: '700', filename: 'VictorMonoNerdFont-Bold.ttf', repoPath: 'VictorMono/VictorMonoNerdFont-Bold.ttf' },
      { style: 'italic', weight: '400', filename: 'VictorMonoNerdFont-Italic.ttf', repoPath: 'VictorMono/VictorMonoNerdFont-Italic.ttf' },
      { style: 'italic', weight: '700', filename: 'VictorMonoNerdFont-BoldItalic.ttf', repoPath: 'VictorMono/VictorMonoNerdFont-BoldItalic.ttf' },
    ],
  },
  {
    id: 'roboto-mono-nf',
    family: 'RobotoMono Nerd Font',
    label: 'RobotoMono Nerd Font',
    description: 'Familiar geometric Android/Google monospace enhanced with Nerd Font icons.',
    ligatures: false,
    approxSizeMb: 5.5,
    variants: [
      { style: 'normal', weight: '400', filename: 'RobotoMonoNerdFont-Regular.ttf', repoPath: 'RobotoMono/RobotoMonoNerdFont-Regular.ttf' },
      { style: 'normal', weight: '700', filename: 'RobotoMonoNerdFont-Bold.ttf', repoPath: 'RobotoMono/RobotoMonoNerdFont-Bold.ttf' },
      { style: 'italic', weight: '400', filename: 'RobotoMonoNerdFont-Italic.ttf', repoPath: 'RobotoMono/RobotoMonoNerdFont-Italic.ttf' },
      { style: 'italic', weight: '700', filename: 'RobotoMonoNerdFont-BoldItalic.ttf', repoPath: 'RobotoMono/RobotoMonoNerdFont-BoldItalic.ttf' },
    ],
  },
];

const MONO_NAME_RE = /\b(mono|code|console|terminal|courier|consolas|menlo|fixed|iosevka|hack|meslo|inconsolata|victor|fantasque|terminess|saucecode|caskaydia|droid sans mono)\b|nerd\s*font|\bnfm?\b|\bnfp\b/i;
const NERD_NAME_RE = /nerd\s*font|\bnfm?\b|\bnfp\b/i;

export function fontsDir(): string {
  return path.join(configDir(), 'fonts');
}

export function systemUserFontsDir(
  id?: string,
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
): string | null {
  const home = env.HOME || env.USERPROFILE || os.homedir();
  let base: string | null = null;
  if (platform === 'linux') {
    const xdgData = env.XDG_DATA_HOME || (home ? path.join(home, '.local', 'share') : '');
    base = xdgData ? path.join(xdgData, 'fonts', 'agent-hq') : null;
  } else if (platform === 'darwin') {
    base = home ? path.join(home, 'Library', 'Fonts', 'AgentHQ') : null;
  } else if (platform === 'win32') {
    const localAppData = env.LOCALAPPDATA || (home ? path.join(home, 'AppData', 'Local') : '');
    base = localAppData ? path.join(localAppData, 'Microsoft', 'Windows', 'Fonts') : null;
  }
  if (!base) return null;
  if (!id) return base;
  if (!VALID_ID_RE.test(id)) return null;
  return platform === 'win32' ? base : path.join(base, id);
}

export function systemFontsInstallTargetLabel(
  platform: NodeJS.Platform = process.platform,
): string {
  if (platform === 'darwin') return '~/Library/Fonts/AgentHQ';
  if (platform === 'win32') return '%LOCALAPPDATA%\\Microsoft\\Windows\\Fonts';
  return '~/.local/share/fonts/agent-hq';
}

export function isValidFontBuffer(buf: Buffer): boolean {
  if (!Buffer.isBuffer(buf) || buf.length < 16) return false;
  // TTF (00 01 00 00) or Mac 'true'
  if (buf[0] === 0x00 && buf[1] === 0x01 && buf[2] === 0x00 && buf[3] === 0x00) return true;
  const tag = buf.subarray(0, 4).toString('ascii');
  return tag === 'OTTO' || tag === 'wOF2' || tag === 'wOFF' || tag === 'true' || tag === 'ttcf';
}

function fontFormat(filename: string): { format: 'truetype' | 'opentype' | 'woff2'; contentType: string } {
  const ext = path.extname(filename).toLowerCase();
  if (ext === '.otf') return { format: 'opentype', contentType: 'font/otf' };
  if (ext === '.woff2') return { format: 'woff2', contentType: 'font/woff2' };
  return { format: 'truetype', contentType: 'font/ttf' };
}

function classifyFont(family: string, spacingMono = false): SystemFontInfo {
  const nerd = NERD_NAME_RE.test(family);
  const mono = spacingMono || nerd || MONO_NAME_RE.test(family);
  return { family, mono, nerd };
}

function dedupeAndSortFonts(items: SystemFontInfo[]): SystemFontInfo[] {
  const byName = new Map<string, SystemFontInfo>();
  for (const item of items) {
    const clean = item.family.trim();
    if (!clean || clean.startsWith('.')) continue;
    const prev = byName.get(clean);
    if (!prev) byName.set(clean, { family: clean, mono: item.mono, nerd: item.nerd });
    else byName.set(clean, { family: clean, mono: prev.mono || item.mono, nerd: prev.nerd || item.nerd });
  }
  return Array.from(byName.values()).sort((a, b) => a.family.localeCompare(b.family));
}

export function parseFcListOutput(stdout: string): SystemFontInfo[] {
  const items: SystemFontInfo[] = [];
  for (const rawLine of stdout.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const colon = line.lastIndexOf(':');
    const familiesPart = colon === -1 ? line : line.slice(0, colon);
    const propsPart = colon === -1 ? '' : line.slice(colon + 1);
    const spacingMatch = /spacing=(\d+)/i.exec(propsPart);
    const spacingNum = spacingMatch ? Number(spacingMatch[1]) : 0;
    const spacingMono = spacingNum === 90 || spacingNum === 100 || spacingNum === 110;
    for (const part of familiesPart.split(',')) {
      const family = part.trim();
      if (!family || family.startsWith('.')) continue;
      items.push(classifyFont(family, spacingMono));
    }
  }
  return dedupeAndSortFonts(items);
}

const STYLE_SUFFIX_RE = /\s+(?:Regular|Bold|Italic|Oblique|Light|Thin|Medium|SemiBold|SemiLight|ExtraBold|ExtraLight|Black|Heavy|Book|Condensed|Extended)+$/i;

export function parseWindowsRegFonts(stdout: string): SystemFontInfo[] {
  const items: SystemFontInfo[] = [];
  for (const rawLine of stdout.split(/\r?\n/)) {
    const match = /^\s*(.+?)\s+\((?:TrueType|OpenType|All Res)\)\s+REG_/i.exec(rawLine);
    if (!match) continue;
    let family = match[1].trim();
    // Strip multiple chained weight/style words if any (e.g. "JetBrains Mono Bold Italic").
    let prev = '';
    while (family !== prev) {
      prev = family;
      family = family.replace(STYLE_SUFFIX_RE, '').trim();
    }
    if (!family || family.startsWith('.')) continue;
    items.push(classifyFont(family, false));
  }
  return dedupeAndSortFonts(items);
}

function runCommand(cmd: string, args: string[], timeout = 5000): Promise<string | null> {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout, maxBuffer: 4 * 1024 * 1024, encoding: 'utf8' }, (err, stdout) => {
      if (err) return resolve(null);
      resolve(stdout || '');
    });
  });
}

function scanMacFontDirs(): SystemFontInfo[] {
  const dirs = ['/System/Library/Fonts', '/System/Library/Fonts/Supplemental', '/Library/Fonts', path.join(os.homedir(), 'Library/Fonts')];
  const found: SystemFontInfo[] = [];
  for (const dir of dirs) {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!entry.isFile() || !/\.(ttf|otf|ttc)$/i.test(entry.name) || entry.name.startsWith('.')) continue;
      const base = entry.name.replace(/\.(ttf|otf|ttc)$/i, '').split('-')[0].replace(/([a-z])([A-Z])/g, '$1 $2').trim();
      if (base) found.push(classifyFont(base, false));
    }
  }
  return dedupeAndSortFonts(found);
}

let cachedSystemFonts: { at: number; platform: NodeJS.Platform; list: SystemFontInfo[] } | null = null;

export async function discoverSystemFonts(forceRefresh = false): Promise<SystemFontInfo[]> {
  if (!forceRefresh && cachedSystemFonts && cachedSystemFonts.platform === process.platform && Date.now() - cachedSystemFonts.at < SYSTEM_FONT_CACHE_TTL_MS) {
    return cachedSystemFonts.list;
  }
  let list: SystemFontInfo[] = [];
  if (process.platform === 'win32') {
    const [hklm, hkcu] = await Promise.all([
      runCommand('reg', ['query', 'HKLM\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Fonts']),
      runCommand('reg', ['query', 'HKCU\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Fonts']),
    ]);
    list = parseWindowsRegFonts([hklm ?? '', hkcu ?? ''].join('\n'));
  } else {
    const fc = await runCommand('fc-list', [':', 'family', 'spacing']);
    if (fc) list = parseFcListOutput(fc);
    else if (process.platform === 'darwin') list = scanMacFontDirs();
  }
  cachedSystemFonts = { at: Date.now(), platform: process.platform, list };
  return list;
}

export function clearSystemFontCache(): void {
  cachedSystemFonts = null;
}

function fileUrlFor(id: string, filename: string): string {
  return `/api/fonts/file?id=${encodeURIComponent(id)}&file=${encodeURIComponent(filename)}`;
}

const VALID_ID_RE = /^[a-z0-9-]+$/;
const VALID_FILE_RE = /^[A-Za-z0-9._-]+\.(ttf|otf|woff2)$/;

function safeFontPath(rel: string): string {
  const target = resolveInside(fontsDir(), rel);
  if (!target) throw new FontError(400, 'Invalid font path.');
  return target;
}

export function listInstalledFonts(): InstalledFontRecord[] {
  const dir = fontsDir();
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const records: InstalledFontRecord[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith('.') || !VALID_ID_RE.test(entry.name)) continue;
    const folder = path.join(dir, entry.name);
    const manifestPath = path.join(folder, 'manifest.json');
    try {
      const raw = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as {
        id?: unknown;
        family?: unknown;
        label?: unknown;
        scope?: unknown;
        systemPath?: unknown;
        installedAt?: unknown;
        files?: Array<{ style?: unknown; weight?: unknown; filename?: unknown }>;
      };
      if (raw.id !== entry.name || typeof raw.family !== 'string' || typeof raw.label !== 'string' || !Array.isArray(raw.files)) continue;
      const files: InstalledFontFile[] = [];
      for (const f of raw.files) {
        if (typeof f?.filename !== 'string' || !VALID_FILE_RE.test(f.filename)) continue;
        const full = path.join(folder, f.filename);
        if (!fs.existsSync(full)) continue;
        const style = f.style === 'italic' ? 'italic' : 'normal';
        const weight = f.weight === '500' || f.weight === '700' ? f.weight : '400';
        const { format } = fontFormat(f.filename);
        files.push({ style, weight, filename: f.filename, format, url: fileUrlFor(entry.name, f.filename) });
      }
      if (files.length === 0) continue;
      const scope: FontInstallScope = raw.scope === 'system' ? 'system' : 'app';
      const systemPath = typeof raw.systemPath === 'string' && raw.systemPath ? raw.systemPath : undefined;
      records.push({
        id: raw.id,
        family: raw.family,
        label: raw.label,
        scope,
        ...(systemPath ? { systemPath } : {}),
        installedAt: typeof raw.installedAt === 'string' ? raw.installedAt : new Date().toISOString(),
        files,
      });
    } catch {
      /* ignore corrupt or partial manifest */
    }
  }
  return records.sort((a, b) => a.label.localeCompare(b.label));
}

async function downloadFontBinary(url: string, fetchImpl: typeof fetch): Promise<Buffer> {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), DOWNLOAD_TIMEOUT_MS);
  try {
    const res = await fetchImpl(url, { signal: ac.signal });
    if (!res.ok) {
      throw new FontError(502, `Could not download font asset (HTTP ${res.status}).`);
    }
    const contentLength = Number(res.headers.get('content-length') || 0);
    if (contentLength > MAX_FONT_BYTES) {
      throw new FontError(502, 'Downloaded font file exceeds the 12 MB safety limit.');
    }
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > MAX_FONT_BYTES) {
      throw new FontError(502, 'Downloaded font file exceeds the 12 MB safety limit.');
    }
    if (!isValidFontBuffer(buf)) {
      throw new FontError(502, 'Downloaded asset is not a valid TrueType/OpenType/WOFF2 font binary.');
    }
    return buf;
  } catch (err) {
    if (err instanceof FontError) throw err;
    const message = (err as Error).name === 'AbortError'
      ? 'Timed out while downloading Nerd Font.'
      : `Could not download font: ${(err as Error).message}`;
    throw new FontError(502, message);
  } finally {
    clearTimeout(timer);
  }
}

export type FontExecCmd = (cmd: string, args: string[], timeout?: number) => Promise<string | null>;

export interface InstallNerdFontOptions {
  scope?: FontInstallScope;
  fetchImpl?: typeof fetch;
  execCmd?: FontExecCmd;
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
}

export interface RemoveNerdFontOptions {
  execCmd?: FontExecCmd;
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
}

const WIN_FONT_REG_KEY = 'HKCU\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Fonts';

function windowsVariantLabel(weight: InstalledFontFile['weight'], style: InstalledFontFile['style']): string {
  if (weight === '700' && style === 'italic') return 'Bold Italic';
  if (weight === '700') return 'Bold';
  if (weight === '500' && style === 'italic') return 'Medium Italic';
  if (weight === '500') return 'Medium';
  if (style === 'italic') return 'Italic';
  return 'Regular';
}

function windowsRegistryValueName(family: string, file: InstalledFontFile): string {
  const extTag = path.extname(file.filename).toLowerCase() === '.otf' ? 'OpenType' : 'TrueType';
  return `${family} ${windowsVariantLabel(file.weight, file.style)} (${extTag})`;
}

async function installFilesToSystem(
  id: string,
  family: string,
  sourceDir: string,
  files: InstalledFontFile[],
  opts: { execCmd: FontExecCmd; platform: NodeJS.Platform; env: NodeJS.ProcessEnv },
): Promise<string> {
  const targetDir = systemUserFontsDir(id, opts.platform, opts.env);
  if (!targetDir) {
    throw new FontError(500, 'Could not determine your per-user OS fonts folder.');
  }
  const copiedWinFiles: { dest: string; regValue: string }[] = [];
  try {
    fs.mkdirSync(targetDir, { recursive: true, mode: 0o755 });
    for (const file of files) {
      if (!VALID_FILE_RE.test(file.filename)) throw new FontError(500, 'Invalid font filename.');
      const src = path.join(sourceDir, file.filename);
      const dest = resolveInside(targetDir, file.filename);
      if (!dest) throw new FontError(500, 'Invalid system font target path.');
      fs.copyFileSync(src, dest);
      if (opts.platform === 'win32') {
        copiedWinFiles.push({ dest, regValue: windowsRegistryValueName(family, file) });
      }
    }
    if (opts.platform === 'linux') {
      await opts.execCmd('fc-cache', ['-f', targetDir], 15_000);
    } else if (opts.platform === 'win32') {
      for (const item of copiedWinFiles) {
        const out = await opts.execCmd(
          'reg',
          ['add', WIN_FONT_REG_KEY, '/v', item.regValue, '/t', 'REG_SZ', '/d', item.dest, '/f'],
          5000,
        );
        if (out === null) {
          throw new FontError(500, 'Could not register font in per-user Windows registry (HKCU).');
        }
      }
    }
    return targetDir;
  } catch (err) {
    // Clean up any partial copy on failure so system directory stays tidy.
    if (opts.platform === 'win32') {
      for (const item of copiedWinFiles) {
        fs.rmSync(item.dest, { force: true });
        await opts.execCmd('reg', ['delete', WIN_FONT_REG_KEY, '/v', item.regValue, '/f'], 3000).catch(() => null);
      }
    } else {
      fs.rmSync(targetDir, { recursive: true, force: true });
    }
    if (err instanceof FontError) throw err;
    throw new FontError(500, `Could not copy font into ${targetDir}: ${(err as Error).message}`);
  }
}

async function removeFilesFromSystem(
  id: string,
  family: string,
  filenames: InstalledFontFile[],
  opts: { execCmd: FontExecCmd; platform: NodeJS.Platform; env: NodeJS.ProcessEnv },
): Promise<boolean> {
  const targetDir = systemUserFontsDir(id, opts.platform, opts.env);
  if (!targetDir) return false;
  let removedAny = false;
  if (opts.platform === 'win32') {
    for (const file of filenames) {
      if (!VALID_FILE_RE.test(file.filename)) continue;
      const dest = resolveInside(targetDir, file.filename);
      if (dest && fs.existsSync(dest)) {
        fs.rmSync(dest, { force: true });
        removedAny = true;
      }
      await opts.execCmd(
        'reg',
        ['delete', WIN_FONT_REG_KEY, '/v', windowsRegistryValueName(family, file), '/f'],
        3000,
      ).catch(() => null);
    }
  } else if (fs.existsSync(targetDir)) {
    fs.rmSync(targetDir, { recursive: true, force: true });
    removedAny = true;
    if (opts.platform === 'linux') {
      const parent = systemUserFontsDir(undefined, opts.platform, opts.env);
      if (parent && fs.existsSync(parent)) {
        await opts.execCmd('fc-cache', ['-f', parent], 15_000);
      }
    }
  }
  return removedAny;
}

function buildFilesFromLocalDir(spec: NerdFontCatalogItem, dir: string): InstalledFontFile[] | null {
  if (!fs.existsSync(dir)) return null;
  const files: InstalledFontFile[] = [];
  for (const variant of spec.variants) {
    if (!VALID_FILE_RE.test(variant.filename)) return null;
    const full = resolveInside(dir, variant.filename);
    if (!full || !fs.existsSync(full)) return null;
    try {
      const buf = fs.readFileSync(full);
      if (!isValidFontBuffer(buf)) return null;
    } catch {
      return null;
    }
    const { format } = fontFormat(variant.filename);
    files.push({
      style: variant.style,
      weight: variant.weight,
      filename: variant.filename,
      format,
      url: fileUrlFor(spec.id, variant.filename),
    });
  }
  return files;
}

const inFlightInstalls = new Map<string, { scope: FontInstallScope; promise: Promise<InstalledFontRecord> }>();

export async function installNerdFont(
  id: string,
  opts: InstallNerdFontOptions = {},
): Promise<InstalledFontRecord> {
  if (typeof id !== 'string' || !VALID_ID_RE.test(id)) {
    throw new FontError(400, 'Invalid font identifier.');
  }
  if (opts.scope !== undefined && opts.scope !== 'app' && opts.scope !== 'system') {
    throw new FontError(400, 'Font install scope must be "app" or "system".');
  }
  const scope: FontInstallScope = opts.scope === 'system' ? 'system' : 'app';
  const spec = NERD_FONT_CATALOG.find((item) => item.id === id);
  if (!spec) {
    throw new FontError(400, `Unknown Nerd Font "${id}".`);
  }
  while (true) {
    const active = inFlightInstalls.get(id);
    if (!active) break;
    if (active.scope === scope) return active.promise;
    await active.promise.catch(() => undefined);
  }

  const execCmd = opts.execCmd ?? runCommand;
  const platform = opts.platform ?? process.platform;
  const env = opts.env ?? process.env;

  const work = (async (): Promise<InstalledFontRecord> => {
    const root = fontsDir();
    fs.mkdirSync(root, { recursive: true, mode: 0o755 });
    const finalDir = safeFontPath(id);
    const localFiles = buildFilesFromLocalDir(spec, finalDir);

    // Fast path: reuse verified app-cached font files (e.g. upgrading Agent HQ only -> System)
    if (localFiles) {
      let systemPath: string | undefined;
      if (scope === 'system') {
        systemPath = await installFilesToSystem(spec.id, spec.family, finalDir, localFiles, { execCmd, platform, env });
        clearSystemFontCache();
      } else {
        const hadSystem = await removeFilesFromSystem(spec.id, spec.family, localFiles, { execCmd, platform, env });
        if (hadSystem) clearSystemFontCache();
      }
      const existingManifest = listInstalledFonts().find((item) => item.id === id);
      const record: InstalledFontRecord = {
        id: spec.id,
        family: spec.family,
        label: spec.label,
        scope,
        ...(systemPath ? { systemPath } : {}),
        installedAt: existingManifest?.installedAt ?? new Date().toISOString(),
        files: localFiles,
      };
      const manifestTmp = path.join(finalDir, `.manifest-${process.pid}.json`);
      fs.writeFileSync(manifestTmp, JSON.stringify(record, null, 2), { mode: 0o644 });
      fs.renameSync(manifestTmp, path.join(finalDir, 'manifest.json'));
      return record;
    }

    const stageDir = path.join(root, `.tmp-${id}-${process.pid}-${crypto.randomBytes(4).toString('hex')}`);
    const fetchImpl = opts.fetchImpl ?? fetch;
    const files: InstalledFontFile[] = [];
    let systemPath: string | undefined;
    try {
      fs.mkdirSync(stageDir, { recursive: true, mode: 0o755 });
      const downloaded = await Promise.all(
        spec.variants.map(async (variant) => {
          const buf = await downloadFontBinary(`${NERD_FONTS_BASE_URL}${variant.repoPath}`, fetchImpl);
          return { variant, buf };
        }),
      );
      for (const { variant, buf } of downloaded) {
        if (!VALID_FILE_RE.test(variant.filename)) throw new FontError(500, 'Invalid font filename.');
        fs.writeFileSync(path.join(stageDir, variant.filename), buf, { mode: 0o644 });
        const { format } = fontFormat(variant.filename);
        files.push({
          style: variant.style,
          weight: variant.weight,
          filename: variant.filename,
          format,
          url: fileUrlFor(spec.id, variant.filename),
        });
      }
      if (scope === 'system') {
        systemPath = await installFilesToSystem(spec.id, spec.family, stageDir, files, { execCmd, platform, env });
      }
      const installedAt = new Date().toISOString();
      const record: InstalledFontRecord = {
        id: spec.id,
        family: spec.family,
        label: spec.label,
        scope,
        ...(systemPath ? { systemPath } : {}),
        installedAt,
        files,
      };
      fs.writeFileSync(path.join(stageDir, 'manifest.json'), JSON.stringify(record, null, 2), { mode: 0o644 });
      fs.rmSync(finalDir, { recursive: true, force: true });
      fs.renameSync(stageDir, finalDir);
      if (scope === 'system') clearSystemFontCache();
      return record;
    } catch (err) {
      if (systemPath) {
        await removeFilesFromSystem(spec.id, spec.family, files, { execCmd, platform, env }).catch(() => false);
      }
      fs.rmSync(stageDir, { recursive: true, force: true });
      throw err;
    }
  })().finally(() => {
    const cur = inFlightInstalls.get(id);
    if (cur?.promise === work) inFlightInstalls.delete(id);
  });

  inFlightInstalls.set(id, { scope, promise: work });
  return work;
}

export async function removeNerdFont(id: string, opts: RemoveNerdFontOptions = {}): Promise<void> {
  if (typeof id !== 'string' || !VALID_ID_RE.test(id)) {
    throw new FontError(400, 'Invalid font identifier.');
  }
  const execCmd = opts.execCmd ?? runCommand;
  const platform = opts.platform ?? process.platform;
  const env = opts.env ?? process.env;
  const existing = listInstalledFonts().find((item) => item.id === id);
  const spec = NERD_FONT_CATALOG.find((item) => item.id === id);
  const family = existing?.family ?? spec?.family ?? '';
  const files: InstalledFontFile[] = existing?.files
    ?? (spec?.variants.map((v) => ({
      style: v.style,
      weight: v.weight,
      filename: v.filename,
      format: fontFormat(v.filename).format,
      url: fileUrlFor(spec.id, v.filename),
    })) ?? []);

  const removedSystem = await removeFilesFromSystem(id, family, files, { execCmd, platform, env });
  const target = safeFontPath(id);
  fs.rmSync(target, { recursive: true, force: true });
  if (removedSystem || existing?.scope === 'system') {
    clearSystemFontCache();
  }
}

export function readInstalledFontFile(id: string, filename: string): { buffer: Buffer; contentType: string } {
  if (typeof id !== 'string' || !VALID_ID_RE.test(id)) {
    throw new FontError(400, 'Invalid font identifier.');
  }
  if (typeof filename !== 'string' || !VALID_FILE_RE.test(filename)) {
    throw new FontError(400, 'Invalid font file name.');
  }
  const filePath = safeFontPath(path.join(id, filename));
  if (!fs.existsSync(filePath)) {
    throw new FontError(404, 'Font file not found.');
  }
  const buffer = fs.readFileSync(filePath);
  const { contentType } = fontFormat(filename);
  return { buffer, contentType };
}
