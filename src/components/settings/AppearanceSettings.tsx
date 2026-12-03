import { useEffect, useMemo, useState } from 'react';
import { Check, Download, Minus, Plus, RefreshCw, RotateCcw, Trash2 } from 'lucide-react';
import { api } from '@/api/client';
import { useAgentStore } from '@/store/useAgentStore';
import { useLayoutStore } from '@/store/useLayoutStore';
import { Badge, Button, IconButton, Select, Spinner, Tabs } from '@/components/ui/primitives';
import type { ThemePreference } from '@/types';
import {
  buildMonoFontStack,
  buildUiFontStack,
  isDefaultTypography,
  MONO_FONT_MAX,
  MONO_FONT_MIN,
  registerInstalledFonts,
  UI_FONT_MAX,
  UI_FONT_MIN,
  type FontInstallScope,
  type FontsResponse,
  type SystemFontInfo,
} from '@/utils/typography';

function deduplicateSystem(system: SystemFontInfo[], excluded: Set<string>): { mono: SystemFontInfo[]; proportional: SystemFontInfo[] } {
  const mono: SystemFontInfo[] = [];
  const proportional: SystemFontInfo[] = [];
  for (const item of system) {
    if (excluded.has(item.family.toLowerCase())) continue;
    if (item.mono) mono.push(item);
    else proportional.push(item);
  }
  mono.sort((a, b) => Number(b.nerd) - Number(a.nerd) || a.family.localeCompare(b.family));
  return { mono, proportional };
}

export function AppearanceSettings() {
  const themePreference = useAgentStore((s) => s.themePreference);
  const setThemePreference = useAgentStore((s) => s.setThemePreference);
  const typography = useAgentStore((s) => s.typography);
  const setTypography = useAgentStore((s) => s.setTypography);
  const resetTypography = useAgentStore((s) => s.resetTypography);
  const resetLayout = useLayoutStore((s) => s.reset);

  const [fontsData, setFontsData] = useState<FontsResponse | null>(null);
  const [loadingFonts, setLoadingFonts] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [installScope, setInstallScope] = useState<FontInstallScope>('app');
  const [installingId, setInstallingId] = useState<string | null>(null);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadFonts = async (refresh = false) => {
    setError(null);
    if (refresh) setRefreshing(true);
    else setLoadingFonts(true);
    try {
      const data = await api.fonts(refresh);
      setFontsData(data);
      registerInstalledFonts(data.installed);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoadingFonts(false);
      setRefreshing(false);
    }
  };

  useEffect(() => {
    void loadFonts(false);
  }, []);

  const installed = fontsData?.installed ?? [];
  const catalog = fontsData?.catalog ?? [];
  const system = fontsData?.system ?? [];
  const installedById = useMemo(() => new Map(installed.map((f) => [f.id, f])), [installed]);
  const systemFamilyMap = useMemo(
    () => new Map(system.map((s) => [s.family.toLowerCase(), s])),
    [system],
  );

  const excludedDefaults = useMemo(() => {
    const s = new Set(['ibm plex sans arabic', 'jetbrains mono']);
    for (const f of installed) s.add(f.family.toLowerCase());
    return s;
  }, [installed]);

  const { mono: sysMono, proportional: sysProp } = useMemo(
    () => deduplicateSystem(system, excludedDefaults),
    [system, excludedDefaults],
  );

  const installFont = async (id: string, scope: FontInstallScope = installScope) => {
    setError(null);
    setInstallingId(id);
    try {
      const { font } = await api.installFont(id, scope);
      setFontsData((prev) => {
        const nextInstalled = [...(prev?.installed ?? []).filter((x) => x.id !== font.id), font]
          .sort((a, b) => a.label.localeCompare(b.label));
        registerInstalledFonts(nextInstalled);
        return prev ? { ...prev, installed: nextInstalled } : null;
      });
      if (font.scope === 'system') {
        try {
          const fresh = await api.fonts(true);
          setFontsData(fresh);
          registerInstalledFonts(fresh.installed);
        } catch {
          /* ignore background refresh failure after successful install */
        }
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setInstallingId(null);
    }
  };

  const removeFont = async (id: string, family: string) => {
    setError(null);
    setRemovingId(id);
    const wasSystem = installedById.get(id)?.scope === 'system';
    try {
      await api.removeFont(id);
      setFontsData((prev) => {
        const nextInstalled = (prev?.installed ?? []).filter((x) => x.id !== id);
        registerInstalledFonts(nextInstalled);
        return prev ? { ...prev, installed: nextInstalled } : null;
      });
      if (typography.monoFont === family) setTypography({ monoFont: 'default' });
      if (typography.uiFont === family) setTypography({ uiFont: 'default' });
      if (wasSystem) {
        try {
          const fresh = await api.fonts(true);
          setFontsData(fresh);
          registerInstalledFonts(fresh.installed);
        } catch {
          /* ignore background refresh failure after removal */
        }
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setRemovingId(null);
    }
  };

  const isCustomUiMissing = typography.uiFont !== 'default'
    && typography.uiFont !== 'system'
    && !installed.some((f) => f.family === typography.uiFont)
    && !system.some((s) => s.family === typography.uiFont);

  const isCustomMonoMissing = typography.monoFont !== 'default'
    && typography.monoFont !== 'system'
    && !installed.some((f) => f.family === typography.monoFont)
    && !system.some((s) => s.family === typography.monoFont);

  return (
    <>
      <div className="space-y-1">
        <p className="text-[12px] font-medium text-fg-muted">Theme</p>
        <Tabs<ThemePreference>
          label="Theme"
          value={themePreference}
          onChange={setThemePreference}
          className="w-fit"
          items={[
            { id: 'system', label: 'System' },
            { id: 'light', label: 'Light' },
            { id: 'dark', label: 'Dark' },
          ]}
        />
        <p className="text-[11.5px] text-fg-subtle">System follows your operating system and switches when it does.</p>
      </div>

      {/* Application & Chat Typography */}
      <div className="space-y-2.5 border-t border-line pt-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-[12.5px] font-medium text-fg">Application &amp; chat font</p>
            <p className="text-[11.5px] text-fg-subtle">Applies across chat, menus, cards, and inputs. Bilingual Arabic + English fallback stays embedded.</p>
          </div>
          {!isDefaultTypography(typography) ? (
            <Button size="sm" variant="ghost" icon={RotateCcw} onClick={resetTypography}>Reset fonts</Button>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Select
            aria-label="Application font family"
            value={typography.uiFont}
            onChange={(e) => setTypography({ uiFont: e.target.value })}
            className="min-w-[220px] flex-1"
          >
            <optgroup label="Embedded default (offline ready)">
              <option value="default">IBM Plex Sans Arabic (Default · AR/EN)</option>
              <option value="system">Operating system UI font</option>
            </optgroup>
            {isCustomUiMissing ? (
              <optgroup label="Saved selection">
                <option value={typography.uiFont}>{typography.uiFont}</option>
              </optgroup>
            ) : null}
            {installed.length > 0 ? (
              <optgroup label="Downloaded Nerd Fonts">
                {installed.map((f) => (
                  <option key={f.id} value={f.family}>{f.label}</option>
                ))}
              </optgroup>
            ) : null}
            {sysProp.length > 0 || sysMono.length > 0 ? (
              <optgroup label={`System fonts (${sysProp.length + sysMono.length})`}>
                {[...sysProp, ...sysMono].map((f) => (
                  <option key={f.family} value={f.family}>{f.family}</option>
                ))}
              </optgroup>
            ) : null}
          </Select>
          <IconButton
            icon={RefreshCw}
            label="Refresh system fonts"
            size="md"
            disabled={refreshing}
            onClick={() => void loadFonts(true)}
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="w-16 shrink-0 text-[11.5px] text-fg-muted">Size</span>
          <IconButton
            icon={Minus}
            label="Decrease application font size"
            size="sm"
            disabled={typography.uiFontSize <= UI_FONT_MIN}
            onClick={() => setTypography({ uiFontSize: typography.uiFontSize - 0.5 })}
          />
          <input
            type="range"
            aria-label="Application font size"
            min={UI_FONT_MIN}
            max={UI_FONT_MAX}
            step={0.5}
            value={typography.uiFontSize}
            onChange={(e) => setTypography({ uiFontSize: Number(e.target.value) })}
            className="h-1.5 min-w-[120px] flex-1 accent-[var(--accent)]"
          />
          <IconButton
            icon={Plus}
            label="Increase application font size"
            size="sm"
            disabled={typography.uiFontSize >= UI_FONT_MAX}
            onClick={() => setTypography({ uiFontSize: typography.uiFontSize + 0.5 })}
          />
          <span className="w-14 shrink-0 text-right font-mono text-[11.5px] text-fg-muted">{typography.uiFontSize}px</span>
        </div>

        <div
          dir="auto"
          className="rounded-lg border border-line bg-surface-2/60 px-3 py-2 text-fg"
          style={{ fontFamily: buildUiFontStack(typography.uiFont), fontSize: `${typography.uiFontSize}px` }}
        >
          Agent HQ plans with Sovereign — تصميم واضح ومريح لقراءة العربية والإنجليزية معاً.
        </div>
      </div>

      {/* Terminal & Code Typography */}
      <div className="space-y-2.5 border-t border-line pt-3.5">
        <div>
          <p className="text-[12.5px] font-medium text-fg">Terminal &amp; code font</p>
          <p className="text-[11.5px] text-fg-subtle">Updates the integrated PTY terminal, code editor, and diff view live.</p>
        </div>

        <Select
          aria-label="Terminal and code font family"
          value={typography.monoFont}
          onChange={(e) => setTypography({ monoFont: e.target.value })}
          className="w-full"
        >
          <optgroup label="Embedded default (offline ready)">
            <option value="default">JetBrains Mono (Default · Code &amp; Terminal)</option>
            <option value="system">System monospace font</option>
          </optgroup>
          {isCustomMonoMissing ? (
            <optgroup label="Saved selection">
              <option value={typography.monoFont}>{typography.monoFont}</option>
            </optgroup>
          ) : null}
          {installed.length > 0 ? (
            <optgroup label="Downloaded Nerd Fonts">
              {installed.map((f) => (
                <option key={f.id} value={f.family}>{f.label}</option>
              ))}
            </optgroup>
          ) : null}
          {sysMono.length > 0 ? (
            <optgroup label={`System monospace & Nerd Fonts (${sysMono.length})`}>
              {sysMono.map((f) => (
                <option key={f.family} value={f.family}>{f.nerd ? `${f.family} · Nerd Font` : f.family}</option>
              ))}
            </optgroup>
          ) : null}
          {sysProp.length > 0 ? (
            <optgroup label={`Other system fonts (${sysProp.length})`}>
              {sysProp.map((f) => (
                <option key={f.family} value={f.family}>{f.family}</option>
              ))}
            </optgroup>
          ) : null}
        </Select>

        <div className="flex flex-wrap items-center gap-2">
          <span className="w-16 shrink-0 text-[11.5px] text-fg-muted">Size</span>
          <IconButton
            icon={Minus}
            label="Decrease terminal font size"
            size="sm"
            disabled={typography.monoFontSize <= MONO_FONT_MIN}
            onClick={() => setTypography({ monoFontSize: typography.monoFontSize - 0.5 })}
          />
          <input
            type="range"
            aria-label="Terminal and code font size"
            min={MONO_FONT_MIN}
            max={MONO_FONT_MAX}
            step={0.5}
            value={typography.monoFontSize}
            onChange={(e) => setTypography({ monoFontSize: Number(e.target.value) })}
            className="h-1.5 min-w-[120px] flex-1 accent-[var(--accent)]"
          />
          <IconButton
            icon={Plus}
            label="Increase terminal font size"
            size="sm"
            disabled={typography.monoFontSize >= MONO_FONT_MAX}
            onClick={() => setTypography({ monoFontSize: typography.monoFontSize + 0.5 })}
          />
          <span className="w-14 shrink-0 text-right font-mono text-[11.5px] text-fg-muted">{typography.monoFontSize}px</span>
        </div>

        <pre
          className="overflow-x-auto rounded-lg border border-line bg-canvas px-3 py-2 text-fg"
          style={{ fontFamily: buildMonoFontStack(typography.monoFont), fontSize: `${typography.monoFontSize}px`, lineHeight: 1.45 }}
        >
          {'~/agent-hq git:(main) ❯ const ready = items.length >= 1 && ok !== false; // جاهز للتشغيل'}
        </pre>
      </div>

      {/* Nerd Fonts Installer */}
      <div className="space-y-2.5 border-t border-line pt-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="text-[12.5px] font-medium text-fg">Nerd Fonts catalog</p>
            <p className="text-[11.5px] text-fg-subtle">
              {installScope === 'system'
                ? (
                  <>
                    Installs to your OS user fonts folder (
                    <code className="font-mono text-fg-muted">{fontsData?.systemInstallDir ?? '~/.local/share/fonts/agent-hq'}</code>
                    , no sudo/admin) so terminals and editors can use them too.
                  </>
                )
                : 'Downloads inside Agent HQ only — isolated from the OS and ready immediately via @font-face.'}
            </p>
          </div>
          <div className="flex items-center gap-2">
            {loadingFonts ? <Spinner /> : null}
            <Tabs<FontInstallScope>
              label="Nerd Font install destination"
              value={installScope}
              onChange={setInstallScope}
              items={[
                { id: 'app', label: 'Agent HQ only' },
                { id: 'system', label: 'System (all apps)' },
              ]}
            />
          </div>
        </div>

        {error ? (
          <p role="alert" className="rounded-lg border border-danger/40 bg-danger-soft px-3 py-2 text-[12px] text-danger">
            {error}
          </p>
        ) : null}

        <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
          {catalog.map((item) => {
            const inst = installedById.get(item.id);
            const sysMatch = systemFamilyMap.get(item.family.toLowerCase());
            const activeFamily = inst?.family ?? sysMatch?.family ?? item.family;
            const isInstalling = installingId === item.id;
            const isRemoving = removingId === item.id;
            const isActiveMono = typography.monoFont === activeFamily;
            const isActiveUi = typography.uiFont === activeFamily;
            return (
              <div
                key={item.id}
                data-nerd-font-card={item.id}
                className="flex min-w-0 flex-col justify-between gap-2 rounded-xl border border-line bg-surface-2/45 p-3"
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="min-w-0 truncate text-[12.5px] font-semibold text-fg">{item.label}</span>
                    {item.ligatures ? <Badge>Ligatures</Badge> : null}
                    <Badge>~{item.approxSizeMb.toFixed(1)} MB</Badge>
                    {inst?.scope === 'system' ? (
                      <Badge tone="accent" title={inst.systemPath}>System</Badge>
                    ) : inst ? (
                      <Badge>App only</Badge>
                    ) : sysMatch ? (
                      <Badge tone="success">On system</Badge>
                    ) : null}
                    {isActiveMono ? <Badge tone="success">Active</Badge> : null}
                  </div>
                  <p className="text-[11.5px] text-fg-subtle">{item.description}</p>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {inst ? (
                    <>
                      <Button
                        size="sm"
                        variant={isActiveMono ? 'ghost' : 'primary'}
                        icon={isActiveMono ? Check : undefined}
                        disabled={isActiveMono}
                        onClick={() => setTypography({ monoFont: inst.family })}
                      >
                        {isActiveMono ? 'Selected in Terminal' : 'Use in Terminal'}
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={isActiveUi}
                        onClick={() => setTypography({ uiFont: inst.family })}
                      >
                        {isActiveUi ? 'Active in UI' : 'Use in UI'}
                      </Button>
                      {inst.scope !== 'system' ? (
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={isInstalling || Boolean(installingId)}
                          onClick={() => void installFont(item.id, 'system')}
                        >
                          {isInstalling ? 'Adding…' : 'Add to system'}
                        </Button>
                      ) : null}
                      <IconButton
                        icon={Trash2}
                        label={`Remove ${item.label}`}
                        size="sm"
                        disabled={isRemoving}
                        onClick={() => void removeFont(item.id, inst.family)}
                      />
                    </>
                  ) : sysMatch ? (
                    <>
                      <Button
                        size="sm"
                        variant={isActiveMono ? 'ghost' : 'primary'}
                        icon={isActiveMono ? Check : undefined}
                        disabled={isActiveMono}
                        onClick={() => setTypography({ monoFont: sysMatch.family })}
                      >
                        {isActiveMono ? 'Selected in Terminal' : 'Use in Terminal'}
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={isActiveUi}
                        onClick={() => setTypography({ uiFont: sysMatch.family })}
                      >
                        {isActiveUi ? 'Active in UI' : 'Use in UI'}
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        icon={Download}
                        disabled={isInstalling || Boolean(installingId)}
                        onClick={() => void installFont(item.id, installScope)}
                      >
                        {isInstalling ? 'Downloading…' : 'Download copy'}
                      </Button>
                    </>
                  ) : (
                    <Button
                      size="sm"
                      variant="primary"
                      icon={Download}
                      disabled={isInstalling || Boolean(installingId)}
                      onClick={() => void installFont(item.id, installScope)}
                    >
                      {isInstalling
                        ? (installScope === 'system' ? 'Installing to system…' : 'Installing…')
                        : (installScope === 'system' ? 'Install to system' : 'Install in app')}
                    </Button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <div className="border-t border-line pt-3">
        <Button onClick={resetLayout}>Reset panel layout</Button>
      </div>
    </>
  );
}
