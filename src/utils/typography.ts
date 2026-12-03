export interface TypographySettings {
  /** 'default' (embedded IBM Plex Sans Arabic), 'system', or an explicit font family name */
  uiFont: string;
  /** Base UI & chat font size in px (default 13) */
  uiFontSize: number;
  /** 'default' (embedded JetBrains Mono), 'system', or an explicit font family name */
  monoFont: string;
  /** Terminal & code font size in px (default 12.5) */
  monoFontSize: number;
}

export interface EmbeddedFontInfo {
  id: string;
  family: string;
  label: string;
  kind: 'ui' | 'mono';
}

export interface NerdFontCatalogItem {
  id: string;
  family: string;
  label: string;
  description: string;
  ligatures: boolean;
  approxSizeMb: number;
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
  scope?: FontInstallScope;
  systemPath?: string;
  installedAt: string;
  files: InstalledFontFile[];
}

export interface SystemFontInfo {
  family: string;
  mono: boolean;
  nerd: boolean;
}

export interface FontsResponse {
  ok: true;
  embedded: EmbeddedFontInfo[];
  catalog: NerdFontCatalogItem[];
  installed: InstalledFontRecord[];
  system: SystemFontInfo[];
  systemInstallDir?: string;
}

export const DEFAULT_TYPOGRAPHY: TypographySettings = {
  uiFont: 'default',
  uiFontSize: 13,
  monoFont: 'default',
  monoFontSize: 12.5,
};

export const UI_FONT_MIN = 11;
export const UI_FONT_MAX = 18;
export const MONO_FONT_MIN = 10;
export const MONO_FONT_MAX = 22;

export const UI_FONT_FALLBACK = '"IBM Plex Sans Arabic", "Inter", ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';
export const SYSTEM_UI_STACK = 'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", "IBM Plex Sans Arabic", Arial, sans-serif';
export const MONO_FONT_FALLBACK = '"JetBrains Mono", "IBM Plex Sans Arabic", ui-monospace, "SF Mono", Menlo, Monaco, Consolas, "Liberation Mono", monospace';
export const SYSTEM_MONO_STACK = 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "IBM Plex Sans Arabic", monospace';

export const TYPOGRAPHY_CHANGED_EVENT = 'agent-hq:typography';

function roundHalf(n: number): number {
  return Math.round(n * 2) / 2;
}

function clamp(n: unknown, min: number, max: number, fallback: number): number {
  const num = typeof n === 'number' && Number.isFinite(n) ? n : Number(n);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, roundHalf(num)));
}

export function sanitizeFontName(raw: unknown): string {
  if (typeof raw !== 'string') return 'default';
  const cleaned = raw.replace(/[;:{}\r\n"'\0\\]/g, '').trim().slice(0, 80);
  return cleaned || 'default';
}

export function normalizeTypography(raw?: Partial<TypographySettings> | null): TypographySettings {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_TYPOGRAPHY };
  return {
    uiFont: sanitizeFontName(raw.uiFont),
    uiFontSize: clamp(raw.uiFontSize, UI_FONT_MIN, UI_FONT_MAX, DEFAULT_TYPOGRAPHY.uiFontSize),
    monoFont: sanitizeFontName(raw.monoFont),
    monoFontSize: clamp(raw.monoFontSize, MONO_FONT_MIN, MONO_FONT_MAX, DEFAULT_TYPOGRAPHY.monoFontSize),
  };
}

export function buildUiFontStack(uiFont: string): string {
  const clean = sanitizeFontName(uiFont);
  if (clean === 'default') return UI_FONT_FALLBACK;
  if (clean === 'system') return SYSTEM_UI_STACK;
  return `"${clean}", ${UI_FONT_FALLBACK}`;
}

export function buildMonoFontStack(monoFont: string): string {
  const clean = sanitizeFontName(monoFont);
  if (clean === 'default') return MONO_FONT_FALLBACK;
  if (clean === 'system') return SYSTEM_MONO_STACK;
  return `"${clean}", ${MONO_FONT_FALLBACK}`;
}

function notifyTypographyChanged(): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(TYPOGRAPHY_CHANGED_EVENT));
}

export function applyTypography(settings: TypographySettings): void {
  if (typeof document === 'undefined') return;
  const normalized = normalizeTypography(settings);
  const root = document.documentElement;
  const scale = Number((normalized.uiFontSize / DEFAULT_TYPOGRAPHY.uiFontSize).toFixed(4));
  root.style.setProperty('--ahq-ui-scale', String(scale));
  if (Math.abs(normalized.uiFontSize - DEFAULT_TYPOGRAPHY.uiFontSize) > 0.01) {
    root.setAttribute('data-ui-scaled', 'true');
  } else {
    root.removeAttribute('data-ui-scaled');
  }
  root.style.setProperty('--ahq-mono-font-size', `${normalized.monoFontSize}px`);
  root.style.setProperty('--ahq-font-sans', buildUiFontStack(normalized.uiFont));
  root.style.setProperty('--ahq-font-mono', buildMonoFontStack(normalized.monoFont));
  notifyTypographyChanged();
}

export function isDefaultTypography(t: TypographySettings): boolean {
  return t.uiFont === DEFAULT_TYPOGRAPHY.uiFont
    && t.uiFontSize === DEFAULT_TYPOGRAPHY.uiFontSize
    && t.monoFont === DEFAULT_TYPOGRAPHY.monoFont
    && t.monoFontSize === DEFAULT_TYPOGRAPHY.monoFontSize;
}

export function registerInstalledFonts(installed: InstalledFontRecord[]): void {
  if (typeof document === 'undefined') return;
  const id = 'ahq-installed-fonts';
  let el = document.getElementById(id) as HTMLStyleElement | null;
  if (!el) {
    el = document.createElement('style');
    el.id = id;
    document.head.appendChild(el);
  }
  const rules: string[] = [];
  for (const font of installed) {
    const family = font.family.replace(/["\\\r\n;]/g, '');
    if (!family) continue;
    for (const file of font.files) {
      const safeUrl = file.url.replace(/["\\\r\n)]/g, '');
      rules.push(
        `@font-face {\n  font-family: "${family}";\n  font-style: ${file.style === 'italic' ? 'italic' : 'normal'};\n  font-weight: ${file.weight};\n  font-display: swap;\n  src: url("${safeUrl}") format("${file.format}");\n}`,
      );
    }
  }
  const nextCss = rules.join('\n');
  if (el.textContent !== nextCss) {
    el.textContent = nextCss;
    notifyTypographyChanged();
    if ('fonts' in document && document.fonts?.ready) {
      void document.fonts.ready.then(() => notifyTypographyChanged());
    }
  }
}
