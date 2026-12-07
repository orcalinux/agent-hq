// Renders bespoke isometric & vector architecture diagrams for README.md into docs/diagrams/*.png
// Uses local offline @fontsource fonts and public/logo.svg; enforces zero clipping and zero overlap.
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const OUT_DIR = path.join(ROOT, 'docs', 'diagrams');

function fontDataUrl(pkg, file) {
  const buf = fs.readFileSync(path.join(ROOT, 'node_modules', '@fontsource', pkg, 'files', file));
  return `data:font/woff2;base64,${buf.toString('base64')}`;
}

function loadFontsCss() {
  const sansWeights = [400, 500, 600, 700];
  const monoWeights = [400, 500, 600, 700];
  const rules = [];
  for (const w of sansWeights) {
    const url = fontDataUrl('ibm-plex-sans-arabic', `ibm-plex-sans-arabic-latin-${w}-normal.woff2`);
    rules.push(`@font-face{font-family:'BrandSans';font-style:normal;font-weight:${w};src:url('${url}') format('woff2');}`);
  }
  for (const w of monoWeights) {
    const url = fontDataUrl('jetbrains-mono', `jetbrains-mono-latin-${w}-normal.woff2`);
    rules.push(`@font-face{font-family:'BrandMono';font-style:normal;font-weight:${w};src:url('${url}') format('woff2');}`);
  }
  return rules.join('\n');
}

const LOGO_SVG = fs.readFileSync(path.join(ROOT, 'public', 'logo.svg'), 'utf8')
  .replace(/<svg[^>]*>/, '')
  .replace('</svg>', '')
  .replace(/id="tile"/g, 'id="logo-tile"')
  .replace(/id="ink"/g, 'id="logo-ink"')
  .replace(/url\(#tile\)/g, 'url(#logo-tile)')
  .replace(/url\(#ink\)/g, 'url(#logo-ink)');

// ---- True 30-degree Isometric Math Helpers ----
const COS30 = 0.8660254;
const SIN30 = 0.5;

function iso(x, y, z, ox, oy) {
  return [
    +(ox + (x - y) * COS30).toFixed(1),
    +(oy + (x + y) * SIN30 - z).toFixed(1),
  ];
}

function ptsStr(pts) {
  return pts.map(([px, py]) => `${px},${py}`).join(' ');
}

/** Draw an isometric prism block with top, left (+y front), and right (+x front) faces */
function isoBox(ox, oy, x, y, z, w, d, h, {
  top = 'rgba(26, 36, 58, 0.94)',
  left = 'rgba(13, 18, 30, 0.95)',
  right = 'rgba(19, 27, 45, 0.95)',
  stroke = 'rgba(148, 163, 184, 0.28)',
  topEdge = 'rgba(255, 255, 255, 0.14)',
  glowFilter = '',
} = {}) {
  const p = (dx, dy, dz) => iso(x + dx, y + dy, z + dz, ox, oy);
  const t0 = p(0, 0, h);
  const t1 = p(w, 0, h);
  const t2 = p(w, d, h);
  const t3 = p(0, d, h);
  const b1 = p(w, 0, 0);
  const b2 = p(w, d, 0);
  const b3 = p(0, d, 0);

  return `
    <g ${glowFilter ? `filter="url(#${glowFilter})"` : ''}>
      <polygon points="${ptsStr([t3, t2, b2, b3])}" fill="${left}" stroke="${stroke}" stroke-width="1.1" stroke-linejoin="round" />
      <polygon points="${ptsStr([t1, t2, b2, b1])}" fill="${right}" stroke="${stroke}" stroke-width="1.1" stroke-linejoin="round" />
      <polygon points="${ptsStr([t0, t1, t2, t3])}" fill="${top}" stroke="${stroke}" stroke-width="1.1" stroke-linejoin="round" />
      <polyline points="${ptsStr([t3, t0, t1])}" fill="none" stroke="${topEdge}" stroke-width="1.3" stroke-linecap="round" />
    </g>
  `;
}

/** Draw an angled isometric display screen hovering slightly above a desk */
function isoScreen(ox, oy, x, y, z, w, h, {
  fill = 'rgba(22, 37, 68, 0.92)',
  border = '#7db2ff',
  accent = '#9cc3ff',
  lines = 3,
} = {}) {
  const p0 = iso(x, y, z, ox, oy);
  const p1 = iso(x + w, y, z, ox, oy);
  const p2 = iso(x + w, y, z + h, ox, oy);
  const p3 = iso(x, y, z + h, ox, oy);
  let codeLines = '';
  for (let i = 0; i < lines; i++) {
    const frac = 0.28 + i * 0.24;
    const len = i === 1 ? 0.72 : i === 2 ? 0.55 : 0.82;
    const a = iso(x + w * 0.14, y, z + h * frac, ox, oy);
    const b = iso(x + w * (0.14 + len * 0.7), y, z + h * frac, ox, oy);
    codeLines += `<line x1="${a[0]}" y1="${a[1]}" x2="${b[0]}" y2="${b[1]}" stroke="${accent}" stroke-width="2" stroke-linecap="round" opacity="${i === 0 ? 0.95 : 0.65}" />`;
  }
  return `
    <g>
      <polygon points="${ptsStr([p0, p1, p2, p3])}" fill="${fill}" stroke="${border}" stroke-width="1.5" stroke-linejoin="round" />
      ${codeLines}
    </g>
  `;
}

const SHARED_DEFS = `
  <defs>
    <filter id="glow-sm" x="-35%" y="-35%" width="170%" height="170%">
      <feGaussianBlur stdDeviation="4" result="blur" />
      <feMerge><feMergeNode in="blur" /><feMergeNode in="SourceGraphic" /></feMerge>
    </filter>
    <filter id="glow-lg" x="-50%" y="-50%" width="200%" height="200%">
      <feGaussianBlur stdDeviation="10" result="blur" />
      <feMerge><feMergeNode in="blur" /><feMergeNode in="SourceGraphic" /></feMerge>
    </filter>
    <linearGradient id="grad-sapphire" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#9cc3ff" />
      <stop offset="100%" stop-color="#3b82f6" />
    </linearGradient>
    <linearGradient id="grad-emerald" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#6ee7b7" />
      <stop offset="100%" stop-color="#10b981" />
    </linearGradient>
    <linearGradient id="grad-amethyst" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#ddd6fe" />
      <stop offset="100%" stop-color="#8b5cf6" />
    </linearGradient>
    <linearGradient id="grad-amber" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#fde68a" />
      <stop offset="100%" stop-color="#f59e0b" />
    </linearGradient>
    <linearGradient id="grad-rose" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#fecdd3" />
      <stop offset="100%" stop-color="#f43f5e" />
    </linearGradient>
    <linearGradient id="grad-bridge" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="#7db2ff" />
      <stop offset="50%" stop-color="#6ee7b7" />
      <stop offset="100%" stop-color="#fcd34d" />
    </linearGradient>
    <radialGradient id="aura-sapphire" cx="50%" cy="50%" r="50%">
      <stop offset="0%" stop-color="#7db2ff" stop-opacity="0.28" />
      <stop offset="100%" stop-color="#7db2ff" stop-opacity="0" />
    </radialGradient>
    <radialGradient id="aura-emerald" cx="50%" cy="50%" r="50%">
      <stop offset="0%" stop-color="#6ee7b7" stop-opacity="0.24" />
      <stop offset="100%" stop-color="#6ee7b7" stop-opacity="0" />
    </radialGradient>
    <radialGradient id="aura-amethyst" cx="50%" cy="50%" r="50%">
      <stop offset="0%" stop-color="#c4b5fd" stop-opacity="0.26" />
      <stop offset="100%" stop-color="#c4b5fd" stop-opacity="0" />
    </radialGradient>
    <radialGradient id="aura-amber" cx="50%" cy="50%" r="50%">
      <stop offset="0%" stop-color="#fcd34d" stop-opacity="0.22" />
      <stop offset="100%" stop-color="#fcd34d" stop-opacity="0" />
    </radialGradient>
    <marker id="arr-sapphire" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse">
      <path d="M 1 1.5 L 8.5 5 L 1 8.5 z" fill="#7db2ff" />
    </marker>
    <marker id="arr-emerald" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse">
      <path d="M 1 1.5 L 8.5 5 L 1 8.5 z" fill="#6ee7b7" />
    </marker>
    <marker id="arr-amber" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse">
      <path d="M 1 1.5 L 8.5 5 L 1 8.5 z" fill="#fcd34d" />
    </marker>
    <marker id="arr-amethyst" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse">
      <path d="M 1 1.5 L 8.5 5 L 1 8.5 z" fill="#c4b5fd" />
    </marker>
    <marker id="arr-rose" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse">
      <path d="M 1 1.5 L 8.5 5 L 1 8.5 z" fill="#fda4af" />
    </marker>
  </defs>
`;

const BASE_CSS = (fontsCss, width, height) => `
  ${fontsCss}
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body {
    width: ${width}px;
    height: ${height}px;
    overflow: hidden;
    background: #080a0f;
    color: #f2f5fa;
    font-family: 'BrandSans', -apple-system, BlinkMacSystemFont, sans-serif;
    -webkit-font-smoothing: antialiased;
  }
  .canvas {
    position: relative;
    width: ${width}px;
    height: ${height}px;
    padding: 28px 36px 26px;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    background:
      radial-gradient(900px 420px at 18% 8%, rgba(125, 178, 255, 0.10), transparent 70%),
      radial-gradient(760px 380px at 84% 16%, rgba(196, 181, 253, 0.08), transparent 70%),
      radial-gradient(840px 420px at 52% 92%, rgba(110, 231, 183, 0.07), transparent 70%),
      radial-gradient(circle, rgba(148, 163, 184, 0.10) 1px, transparent 1px) 0 0 / 24px 24px,
      #080a0f;
  }
  .header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 20px;
    flex-shrink: 0;
    z-index: 2;
  }
  .brand-left {
    display: flex;
    align-items: center;
    gap: 16px;
  }
  .logo-badge {
    width: 48px;
    height: 48px;
    flex-shrink: 0;
    filter: drop-shadow(0 6px 18px rgba(91, 155, 255, 0.25));
  }
  .eyebrow {
    font-family: 'BrandMono', monospace;
    font-size: 11px;
    font-weight: 600;
    letter-spacing: 0.14em;
    text-transform: uppercase;
    color: #7db2ff;
    margin-bottom: 4px;
  }
  h1 {
    font-size: 25px;
    font-weight: 700;
    letter-spacing: -0.025em;
    line-height: 1.15;
    color: #f8fafc;
  }
  .header-pill {
    font-family: 'BrandMono', monospace;
    font-size: 12px;
    font-weight: 500;
    color: #cbd5e1;
    padding: 7px 14px;
    border-radius: 999px;
    background: rgba(15, 19, 28, 0.85);
    border: 1px solid rgba(148, 163, 184, 0.22);
    white-space: nowrap;
  }
  .card {
    background: rgba(15, 19, 28, 0.88);
    border: 1px solid rgba(148, 163, 184, 0.18);
    border-radius: 14px;
    box-shadow: 0 18px 44px -22px rgba(0, 0, 0, 0.78), inset 0 1px 0 rgba(255, 255, 255, 0.06);
  }
  .mono { font-family: 'BrandMono', monospace; }
  .pill {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-family: 'BrandMono', monospace;
    font-size: 11px;
    font-weight: 600;
    padding: 3px 9px;
    border-radius: 999px;
    border: 1px solid transparent;
    white-space: nowrap;
  }
  .pill-sapphire { color: #a6cbff; background: rgba(125, 178, 255, 0.13); border-color: rgba(125, 178, 255, 0.30); }
  .pill-emerald { color: #6ee7b7; background: rgba(110, 231, 183, 0.13); border-color: rgba(110, 231, 183, 0.32); }
  .pill-amethyst { color: #ddd6fe; background: rgba(196, 181, 253, 0.13); border-color: rgba(196, 181, 253, 0.30); }
  .pill-amber { color: #fde68a; background: rgba(252, 211, 77, 0.12); border-color: rgba(252, 211, 77, 0.30); }
  .pill-rose { color: #fecdd3; background: rgba(253, 164, 175, 0.13); border-color: rgba(253, 164, 175, 0.32); }
  .pill-slate { color: #cbd5e1; background: rgba(148, 163, 184, 0.12); border-color: rgba(148, 163, 184, 0.25); }
`;

function renderConceptHtml(fontsCss) {
  const oxSov = 760;
  const oySov = 148;

  // Helper to build a full sculpted workstation island
  function workstation(ox, oy, color, glowHex, title, badge, opts = {}) {
    const isMentor = Boolean(opts.mentor);
    const isQA = Boolean(opts.qa);
    return `
      <ellipse cx="${ox}" cy="${oy + 24}" rx="120" ry="52" fill="url(#aura-${color})" />
      ${isoBox(ox, oy, -44, -44, 0, 88, 88, 12, {
        top: 'rgba(20, 28, 46, 0.94)',
        left: 'rgba(11, 15, 24, 0.96)',
        right: 'rgba(15, 22, 36, 0.96)',
        stroke: glowHex,
        topEdge: glowHex,
      })}
      ${isoBox(ox, oy, -30, -24, 12, 60, 40, 14, {
        top: 'rgba(28, 39, 64, 0.96)',
        stroke: 'rgba(148, 163, 184, 0.32)',
      })}
      ${isoScreen(ox, oy, -24, -18, 30, 44, 28, { border: glowHex, accent: glowHex, lines: 3 })}
      ${isMentor ? `
        ${isoBox(ox + 34, oy - 38, -18, -18, 4, 38, 38, 10, { top: 'rgba(42, 29, 74, 0.94)', stroke: '#c4b5fd', topEdge: '#ddd6fe' })}
        <path d="M ${ox + 8} ${oy - 28} Q ${ox + 28} ${oy - 68} ${ox + 38} ${oy - 44}" fill="none" stroke="#c4b5fd" stroke-width="2" stroke-dasharray="4 4" marker-end="url(#arr-amethyst)" />
      ` : ''}
      ${isQA ? `
        <g transform="translate(${ox + 36}, ${oy - 46})" filter="url(#glow-sm)">
          <path d="M0,-22 L19,-14 L19,4 C19,17 9,25 0,29 C-9,25 -19,17 -19,4 L-19,-14 Z" fill="rgba(16,185,129,0.20)" stroke="#6ee7b7" stroke-width="2" />
          <path d="M-7,2 L-2,8 L9,-5" fill="none" stroke="#6ee7b7" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" />
        </g>
      ` : ''}
      <g transform="translate(${ox}, ${oy + 88})">
        <rect x="-88" y="-16" width="176" height="32" rx="10" fill="rgba(12, 16, 25, 0.92)" stroke="${glowHex}" stroke-opacity="0.45" />
        <text x="0" y="4" text-anchor="middle" fill="#f1f5f9" font-family="BrandSans" font-size="13" font-weight="600">${title} · <tspan fill="${glowHex}" font-family="BrandMono" font-size="11.5">${badge}</tspan></text>
      </g>
    `;
  }

  // Lower-left Ledger Vault artwork
  const vx = 240;
  const vy = 436;
  const vaultArt = `
    <ellipse cx="${vx}" cy="${vy + 20}" rx="156" ry="58" fill="url(#aura-amber)" />
    ${isoBox(vx, vy, -56, -42, 0, 112, 84, 14, { top: 'rgba(24, 31, 48, 0.95)', stroke: '#7db2ff', topEdge: '#9cc3ff' })}
    ${isoBox(vx, vy, -38, -26, 16, 76, 52, 10, { top: 'rgba(30, 58, 110, 0.85)', left: 'rgba(18, 35, 70, 0.9)', right: 'rgba(23, 47, 92, 0.9)', stroke: '#7db2ff', topEdge: '#bae6fd' })}
    ${isoBox(vx, vy, -34, -22, 30, 68, 44, 10, { top: 'rgba(92, 65, 16, 0.88)', left: 'rgba(56, 38, 10, 0.9)', right: 'rgba(72, 50, 14, 0.9)', stroke: '#fcd34d', topEdge: '#fde68a' })}
    ${isoBox(vx, vy, -22, -16, 46, 44, 32, 12, { top: 'rgba(16, 120, 86, 0.92)', left: 'rgba(9, 72, 52, 0.95)', right: 'rgba(13, 96, 69, 0.95)', stroke: '#6ee7b7', topEdge: '#a7f3d0', glowFilter: 'glow-sm' })}
    <g transform="translate(${vx}, ${vy + 82})">
      <rect x="-152" y="-16" width="304" height="32" rx="10" fill="rgba(12, 16, 25, 0.95)" stroke="#fcd34d" stroke-opacity="0.45" />
      <text x="0" y="4" text-anchor="middle" fill="#fde68a" font-family="BrandMono" font-size="11.2" font-weight="600">.agent-hq/progress/goals.json · PROGRESS.md</text>
    </g>
  `;

  // Lower-right Hybrid Memory Prism artwork
  const mx = 1280;
  const my = 436;
  const memoryArt = `
    <ellipse cx="${mx}" cy="${my + 18}" rx="156" ry="58" fill="url(#aura-amethyst)" />
    ${isoBox(mx, my, -52, -40, 0, 104, 80, 14, { top: 'rgba(30, 24, 54, 0.95)', stroke: '#c4b5fd', topEdge: '#ddd6fe' })}
    <ellipse cx="${mx}" cy="${my - 42}" rx="68" ry="22" fill="none" stroke="#fcd34d" stroke-width="1.3" stroke-dasharray="5 5" opacity="0.7" />
    <g transform="translate(${mx}, ${my - 48})" filter="url(#glow-sm)">
      <polygon points="0,-42 32,-12 0,24 -32,-12" fill="rgba(196,181,253,0.18)" stroke="#ddd6fe" stroke-width="1.8" />
      <polygon points="0,-42 32,-12 0,-6" fill="rgba(125,178,255,0.42)" stroke="#a6cbff" stroke-width="1.1" />
      <polygon points="0,-42 -32,-12 0,-6" fill="rgba(196,181,253,0.34)" stroke="#ddd6fe" stroke-width="1.1" />
      <polygon points="0,-6 32,-12 0,24" fill="rgba(110,231,183,0.28)" stroke="#6ee7b7" stroke-width="1.1" />
      <polygon points="0,-6 -32,-12 0,24" fill="rgba(139,92,246,0.36)" stroke="#c4b5fd" stroke-width="1.1" />
    </g>
    <g transform="translate(${mx}, ${my + 82})">
      <rect x="-150" y="-16" width="300" height="32" rx="10" fill="rgba(12, 16, 25, 0.95)" stroke="#c4b5fd" stroke-opacity="0.45" />
      <text x="0" y="4" text-anchor="middle" fill="#ddd6fe" font-family="BrandMono" font-size="11.2" font-weight="600">.agent-hq/memory/ · BM25 + Ollama RRF</text>
    </g>
  `;

  // Central Sovereign Conductor Hub
  const sovereignArt = `
    <ellipse cx="${oxSov}" cy="${oySov + 10}" rx="220" ry="72" fill="url(#aura-sapphire)" />
    <ellipse cx="${oxSov}" cy="${oySov + 6}" rx="176" ry="52" fill="none" stroke="rgba(125,178,255,0.26)" stroke-width="1.2" stroke-dasharray="6 6" />
    ${isoBox(oxSov, oySov, -66, -48, 0, 132, 96, 18, {
      top: 'rgba(26, 44, 82, 0.95)',
      left: 'rgba(13, 21, 39, 0.96)',
      right: 'rgba(19, 32, 58, 0.96)',
      stroke: '#7db2ff',
      topEdge: '#bae6fd',
      glowFilter: 'glow-sm',
    })}
    <g transform="translate(${oxSov - 24}, ${oySov - 78}) scale(0.375)">
      ${LOGO_SVG}
    </g>
    <g transform="translate(${oxSov}, ${oySov + 52})">
      <rect x="-120" y="-15" width="240" height="30" rx="15" fill="rgba(10, 16, 28, 0.95)" stroke="#7db2ff" stroke-width="1.2" />
      <text x="0" y="4" text-anchor="middle" fill="#f8fafc" font-family="BrandSans" font-size="13" font-weight="700">Sovereign Conductor <tspan fill="#7db2ff" font-family="BrandMono" font-size="11.5">· Plan &amp; Route</tspan></text>
    </g>
  `;

  // Connecting Fiber Optic Beams
  const stations = [
    { x: 205, y: 204, color: 'sapphire', hex: '#7db2ff', title: 'Frontend Agent', badge: 'wt-1', opts: {} },
    { x: 565, y: 256, color: 'sapphire', hex: '#38bdf8', title: 'Backend Agent', badge: 'wt-2', opts: {} },
    { x: 955, y: 256, color: 'amethyst', hex: '#c4b5fd', title: 'Junior + Mentor', badge: 'N+1', opts: { mentor: true } },
    { x: 1315, y: 204, color: 'emerald', hex: '#6ee7b7', title: 'Sentinel QA', badge: 'Gate', opts: { qa: true } },
  ];

  const beams = `
    <!-- Sovereign to 4 workstations -->
    <path d="M ${oxSov - 80} ${oySov + 8} C 500 132, 340 144, ${stations[0].x + 26} ${stations[0].y - 34}" fill="none" stroke="rgba(125,178,255,0.24)" stroke-width="6" />
    <path d="M ${oxSov - 80} ${oySov + 8} C 500 132, 340 144, ${stations[0].x + 26} ${stations[0].y - 34}" fill="none" stroke="#7db2ff" stroke-width="2" marker-end="url(#arr-sapphire)" />

    <path d="M ${oxSov - 38} ${oySov + 26} C 660 198, 610 206, ${stations[1].x + 8} ${stations[1].y - 36}" fill="none" stroke="rgba(56,189,248,0.22)" stroke-width="6" />
    <path d="M ${oxSov - 38} ${oySov + 26} C 660 198, 610 206, ${stations[1].x + 8} ${stations[1].y - 36}" fill="none" stroke="#38bdf8" stroke-width="2" marker-end="url(#arr-sapphire)" />

    <path d="M ${oxSov + 38} ${oySov + 26} C 860 198, 910 206, ${stations[2].x - 8} ${stations[2].y - 36}" fill="none" stroke="rgba(196,181,253,0.22)" stroke-width="6" />
    <path d="M ${oxSov + 38} ${oySov + 26} C 860 198, 910 206, ${stations[2].x - 8} ${stations[2].y - 36}" fill="none" stroke="#c4b5fd" stroke-width="2" marker-end="url(#arr-amethyst)" />

    <path d="M ${oxSov + 80} ${oySov + 8} C 1020 132, 1180 144, ${stations[3].x - 26} ${stations[3].y - 34}" fill="none" stroke="rgba(110,231,183,0.22)" stroke-width="6" />
    <path d="M ${oxSov + 80} ${oySov + 8} C 1020 132, 1180 144, ${stations[3].x - 26} ${stations[3].y - 34}" fill="none" stroke="#6ee7b7" stroke-width="2" marker-end="url(#arr-emerald)" />

    <!-- Stations to Progress Ledger Vault & Memory Prism -->
    <path d="M ${stations[0].x} ${stations[0].y + 106} C ${stations[0].x - 10} 360, ${vx - 30} 352, ${vx - 20} ${vy - 34}" fill="none" stroke="#fcd34d" stroke-width="1.8" stroke-dasharray="5 5" marker-end="url(#arr-amber)" />
    <path d="M ${stations[1].x} ${stations[1].y + 106} C 540 396, 420 420, ${vx + 86} ${vy - 4}" fill="none" stroke="#7db2ff" stroke-width="1.8" stroke-dasharray="5 5" marker-end="url(#arr-sapphire)" />
    <path d="M ${stations[2].x} ${stations[2].y + 106} C 980 396, 1100 420, ${mx - 86} ${my - 4}" fill="none" stroke="#c4b5fd" stroke-width="1.8" stroke-dasharray="5 5" marker-end="url(#arr-amethyst)" />
    <path d="M ${stations[3].x} ${stations[3].y + 106} C ${stations[3].x + 10} 360, ${mx + 30} 352, ${mx + 20} ${my - 34}" fill="none" stroke="#6ee7b7" stroke-width="1.8" stroke-dasharray="5 5" marker-end="url(#arr-emerald)" />

    <!-- Sovereign Recall & Checkpoint return bridge -->
    <path d="M ${vx - 46} ${vy - 48} C 240 84, 480 76, ${oxSov - 88} ${oySov - 10}" fill="none" stroke="rgba(252, 211, 77, 0.34)" stroke-width="1.6" stroke-dasharray="4 4" marker-end="url(#arr-amber)" />
    <path d="M ${mx + 46} ${my - 68} C 1280 84, 1040 76, ${oxSov + 88} ${oySov - 10}" fill="none" stroke="rgba(196, 181, 253, 0.34)" stroke-width="1.6" stroke-dasharray="4 4" marker-end="url(#arr-amethyst)" />

    <!-- Subtle Floating Pill Labels on feedback arcs -->
    <g transform="translate(465, 84)">
      <rect x="-92" y="-12" width="184" height="24" rx="12" fill="rgba(15, 19, 28, 0.96)" stroke="#fcd34d" stroke-opacity="0.40" />
      <text x="0" y="4" text-anchor="middle" fill="#fde68a" font-family="BrandMono" font-size="11" font-weight="600">/continue · Checkpoint</text>
    </g>
    <g transform="translate(1055, 84)">
      <rect x="-94" y="-12" width="188" height="24" rx="12" fill="rgba(15, 19, 28, 0.96)" stroke="#c4b5fd" stroke-opacity="0.40" />
      <text x="0" y="4" text-anchor="middle" fill="#ddd6fe" font-family="BrandMono" font-size="11" font-weight="600">Hybrid Recall + /remember</text>
    </g>
    <g transform="translate(760, 444)">
      <rect x="-164" y="-16" width="328" height="32" rx="12" fill="rgba(15, 19, 28, 0.94)" stroke="rgba(110, 231, 183, 0.35)" />
      <text x="0" y="4" text-anchor="middle" fill="#a7f3d0" font-family="BrandMono" font-size="11.5" font-weight="600">Ask | Auto | Full Access · Git Worktree Safety</text>
    </g>
  `;

  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8" />
<style>
  ${BASE_CSS(fontsCss, 1600, 920)}
  .stage-wrap {
    position: relative;
    flex: 1;
    display: flex;
    align-items: center;
    justify-content: center;
    margin: 6px 0 8px;
  }
  .cards-row {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    gap: 16px;
    flex-shrink: 0;
  }
  .callout {
    padding: 15px 18px;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .callout-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .callout-title {
    font-size: 15px;
    font-weight: 700;
    color: #f8fafc;
  }
  .callout p {
    font-size: 13px;
    line-height: 1.42;
    color: #9eaabf;
  }
</style>
</head>
<body>
  <div class="canvas">
    <header class="header">
      <div class="brand-left">
        <svg class="logo-badge" viewBox="0 0 128 128" fill="none">${LOGO_SVG}</svg>
        <div>
          <div class="eyebrow">SYSTEM CONCEPT · LOCAL MULTI-AGENT STUDIO</div>
          <h1>One Conductor. Parallel Specialists. Verified Local Delivery.</h1>
        </div>
      </div>
      <div class="header-pill">Local-First · Bring Your Own Subscriptions &amp; Keys</div>
    </header>

    <div class="stage-wrap">
      <svg width="1528" height="540" viewBox="0 0 1520 540" overflow="visible">
        ${SHARED_DEFS}
        ${beams}
        ${sovereignArt}
        ${stations.map((s) => workstation(s.x, s.y, s.color, s.hex, s.title, s.badge, s.opts)).join('\n')}
        ${vaultArt}
        ${memoryArt}
      </svg>
    </div>

    <div class="cards-row" data-check-overlap="true">
      <div class="card callout" data-text-card="true">
        <div class="callout-top">
          <span class="callout-title">Sovereign Orchestrator</span>
          <span class="pill pill-sapphire">PLAN</span>
        </div>
        <p>Builds a dependency DAG, assembles specialist roles, and routes every task by complexity across connected providers.</p>
      </div>
      <div class="card callout" data-text-card="true">
        <div class="callout-top">
          <span class="callout-title">Isolated Git Worktrees</span>
          <span class="pill pill-amethyst">PARALLEL</span>
        </div>
        <p>Independent waves execute side-by-side inside detached worktrees with N+1 mentor checks and 402/429 provider failover.</p>
      </div>
      <div class="card callout" data-text-card="true">
        <div class="callout-top">
          <span class="callout-title">Persistent Progress Ledger</span>
          <span class="pill pill-amber">DURABLE</span>
        </div>
        <p>Separates crash-safe atomic checkpoints in <code>goals.json</code> from transient runs; only verified exits turn green.</p>
      </div>
      <div class="card callout" data-text-card="true">
        <div class="callout-top">
          <span class="callout-title">Hybrid Project Memory</span>
          <span class="pill pill-emerald">LEARN</span>
        </div>
        <p>Captures mentor feedback, QA rejections, and reflections into <code>lessons.json</code> recalled via BM25 + Ollama cosine RRF.</p>
      </div>
    </div>
  </div>
</body>
</html>`;
}

function renderRunPipelineHtml(fontsCss) {
  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8" />
<style>
  ${BASE_CSS(fontsCss, 1600, 920)}
  .board {
    position: relative;
    flex: 1;
    margin-top: 10px;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
  }
  .overlay-svg {
    position: absolute;
    inset: 0;
    width: 1528px;
    height: 774px;
    pointer-events: none;
    z-index: 3;
  }
  .rework-spacer {
    height: 58px;
    flex-shrink: 0;
  }
  .stages {
    display: grid;
    grid-template-columns: 332px 346px 346px 332px;
    justify-content: space-between;
    align-items: stretch;
    height: 598px;
    position: relative;
    z-index: 2;
  }
  .stage {
    padding: 18px 18px 16px;
    display: flex;
    flex-direction: column;
    gap: 11px;
  }
  .stage-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding-bottom: 10px;
    border-bottom: 1px solid rgba(148, 163, 184, 0.14);
  }
  .stage-num {
    font-family: 'BrandMono', monospace;
    font-size: 11px;
    font-weight: 700;
    letter-spacing: 0.1em;
    color: #8695ad;
    text-transform: uppercase;
  }
  .stage-title {
    font-size: 17px;
    font-weight: 700;
    color: #f8fafc;
    margin-top: 2px;
  }
  .subcard {
    background: rgba(20, 25, 37, 0.90);
    border: 1px solid rgba(148, 163, 184, 0.16);
    border-radius: 11px;
    padding: 11px 13px;
  }
  .subcard h3 {
    font-size: 13.5px;
    font-weight: 700;
    color: #f1f5f9;
    margin-bottom: 4px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .subcard p {
    font-size: 12.2px;
    line-height: 1.42;
    color: #9eaabf;
  }
  .chip-row {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin-top: 7px;
  }
  .swimlane {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 9px 11px;
    border-radius: 9px;
    background: rgba(15, 22, 36, 0.95);
    border: 1px solid rgba(125, 178, 255, 0.22);
    font-size: 12.5px;
    font-weight: 600;
    color: #e2e8f0;
  }
  .lane-stack { display: flex; flex-direction: column; gap: 7px; margin-top: 7px; }
  .shield-box {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 12px 13px;
    border-radius: 11px;
    background: linear-gradient(135deg, rgba(16, 185, 129, 0.14), rgba(15, 23, 42, 0.92));
    border: 1px solid rgba(110, 231, 183, 0.36);
  }
  .return-rail {
    height: 92px;
    padding: 14px 22px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 24px;
    background: linear-gradient(90deg, rgba(196, 181, 253, 0.12), rgba(15, 19, 28, 0.92) 50%, rgba(252, 211, 77, 0.12));
    border: 1px solid rgba(148, 163, 184, 0.24);
    z-index: 2;
  }
  .rail-item {
    display: flex;
    align-items: center;
    gap: 14px;
    flex: 1;
  }
  .rail-icon {
    width: 42px;
    height: 42px;
    border-radius: 10px;
    display: flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }
  .step-arrow {
    text-align: center;
    font-family: 'BrandMono', monospace;
    font-size: 11px;
    color: #7db2ff;
    line-height: 1;
    margin: -3px 0;
  }
  code {
    font-family: 'BrandMono', monospace;
    font-size: 11.2px;
    color: #cbd5e1;
    background: rgba(148, 163, 184, 0.12);
    padding: 1px 5px;
    border-radius: 4px;
  }
</style>
</head>
<body>
  <div class="canvas">
    <header class="header">
      <div class="brand-left">
        <svg class="logo-badge" viewBox="0 0 128 128" fill="none">${LOGO_SVG}</svg>
        <div>
          <div class="eyebrow">EXECUTION PIPELINE · END-TO-END ORCHESTRATION</div>
          <h1>How a Mission Runs — Plan, Isolate, Verify, Reflect</h1>
        </div>
      </div>
      <div class="header-pill">Modes: Ask Every Time · Auto-Apply · Full Access</div>
    </header>

    <div class="board">
      <svg class="overlay-svg" viewBox="0 0 1528 774">
        ${SHARED_DEFS}
        <!-- Stage 1 -> Stage 2 -->
        <path d="M 332 345 C 352 345, 360 345, 384 345" fill="none" stroke="rgba(125,178,255,0.28)" stroke-width="6" />
        <path d="M 332 345 C 352 345, 360 345, 384 345" fill="none" stroke="#7db2ff" stroke-width="2.2" marker-end="url(#arr-sapphire)" />
        <!-- Stage 2 -> Stage 3 -->
        <path d="M 738 345 C 756 345, 766 345, 784 345" fill="none" stroke="rgba(196,181,253,0.28)" stroke-width="6" />
        <path d="M 738 345 C 756 345, 766 345, 784 345" fill="none" stroke="#c4b5fd" stroke-width="2.2" marker-end="url(#arr-amethyst)" />
        <!-- Stage 3 -> Stage 4 (Approved) -->
        <path d="M 1138 345 C 1158 345, 1168 345, 1190 345" fill="none" stroke="rgba(110,231,183,0.28)" stroke-width="6" />
        <path d="M 1138 345 C 1158 345, 1168 345, 1190 345" fill="none" stroke="#6ee7b7" stroke-width="2.2" marker-end="url(#arr-emerald)" />
        <g transform="translate(1164, 323)">
          <rect x="-32" y="-11" width="64" height="20" rx="10" fill="#0f172a" stroke="#6ee7b7" stroke-opacity="0.55" />
          <text x="0" y="3" text-anchor="middle" fill="#6ee7b7" font-family="BrandMono" font-size="10" font-weight="700">PASS</text>
        </g>

        <!-- Upper Targeted Rework Loop: Stage 3 top -> Stage 2 top (above cards, zero overlap) -->
        <path d="M 960 58 C 960 20, 560 20, 560 54" fill="none" stroke="rgba(253, 164, 175, 0.28)" stroke-width="7" />
        <path d="M 960 58 C 960 20, 560 20, 560 54" fill="none" stroke="#fda4af" stroke-width="2.2" stroke-dasharray="6 4" marker-end="url(#arr-rose)" />
        <g transform="translate(760, 29)">
          <rect x="-184" y="-14" width="368" height="28" rx="14" fill="rgba(15, 19, 28, 0.96)" stroke="#fda4af" stroke-opacity="0.58" />
          <text x="0" y="4" text-anchor="middle" fill="#fecdd3" font-family="BrandMono" font-size="11.5" font-weight="600">QA Rejected → Targeted Rework (flagged tasks only)</text>
        </g>

        <!-- Bottom Delivery -> Return Rail -> Stage 1 Feed -->
        <path d="M 1362 656 L 1362 678" fill="none" stroke="#6ee7b7" stroke-width="2.2" marker-end="url(#arr-emerald)" />
        <path d="M 780 726 L 748 726" fill="none" stroke="#c4b5fd" stroke-width="2" marker-end="url(#arr-amethyst)" />
        <path d="M 166 682 L 166 660" fill="none" stroke="#fcd34d" stroke-width="2.2" marker-end="url(#arr-amber)" />
      </svg>

      <div class="rework-spacer"></div>

      <div class="stages" data-check-overlap="true">
        <!-- STAGE 1 -->
        <section class="card stage" data-text-card="true">
          <div class="stage-head">
            <div>
              <div class="stage-num">Stage 01</div>
              <div class="stage-title">Plan &amp; Context</div>
            </div>
            <span class="pill pill-sapphire">Sovereign</span>
          </div>
          <div class="subcard">
            <h3><span>Prompt + Attached Context</span><span class="pill pill-slate">Input</span></h3>
            <p>Ingests your request, referenced files, active symbol context, and persistent session goals.</p>
            <div class="chip-row">
              <span class="pill pill-amethyst">+ Hybrid Memory Recall</span>
              <span class="pill pill-amber">+ Progress Checkpoint</span>
            </div>
          </div>
          <div class="step-arrow">▼</div>
          <div class="subcard">
            <h3><span>DAG Task Breakdown</span><span class="pill pill-sapphire">Auto-Route</span></h3>
            <p>Splits work into dependency waves, pins or routes models per task complexity (<code>simple</code> / <code>standard</code> / <code>complex</code>), and assigns N+1 mentors.</p>
          </div>
          <div class="step-arrow">▼</div>
          <div class="subcard" style="border-color: rgba(125, 178, 255, 0.36); background: rgba(24, 36, 62, 0.72);">
            <h3><span>Human Review &amp; Approve</span><span class="pill pill-sapphire">Gate</span></h3>
            <p>Edit tasks, swap models or agents in the interactive Plan Card before approving Wave 1 (skipped in Full Access).</p>
          </div>
        </section>

        <!-- STAGE 2 -->
        <section class="card stage" data-text-card="true">
          <div class="stage-head">
            <div>
              <div class="stage-num">Stage 02</div>
              <div class="stage-title">Parallel Worktree Wave</div>
            </div>
            <span class="pill pill-amethyst">Isolated</span>
          </div>
          <div class="subcard">
            <h3><span>Concurrent Git Worktrees</span><span class="pill pill-slate">1–8 / Free</span></h3>
            <p>Independent tasks execute simultaneously inside detached Git worktrees with zero file stomp:</p>
            <div class="lane-stack">
              <div class="swimlane"><span>⎇ wt-1 · Frontend Specialist</span><span class="pill pill-sapphire">Running</span></div>
              <div class="swimlane"><span>⎇ wt-2 · Backend Specialist</span><span class="pill pill-sapphire">Running</span></div>
              <div class="swimlane" style="border-color: rgba(196, 181, 253, 0.34);"><span>⎇ wt-3 · Junior Agent</span><span class="pill pill-amethyst">N+1 Review</span></div>
            </div>
          </div>
          <div class="step-arrow">▼</div>
          <div class="subcard" style="border-color: rgba(252, 211, 77, 0.36); background: rgba(54, 39, 14, 0.35);">
            <h3><span>402 / 429 Quota Failover</span><span class="pill pill-amber">Resilient</span></h3>
            <p>Temporary 5xx errors retry with jitter up to the configured cap; billing/quota pauses cleanly reroute along your priority chain:</p>
            <div class="chip-row">
              <span class="pill pill-amber">Anthropic → OpenAI → DeepSeek → Ollama</span>
            </div>
          </div>
        </section>

        <!-- STAGE 3 -->
        <section class="card stage" data-text-card="true">
          <div class="stage-head">
            <div>
              <div class="stage-num">Stage 03</div>
              <div class="stage-title">Verify &amp; Sentinel QA</div>
            </div>
            <span class="pill pill-emerald">Gated</span>
          </div>
          <div class="subcard">
            <h3><span>Worktree Self-Verification</span><span class="pill pill-emerald">exit 0</span></h3>
            <p>Each worker runs the allow-listed test/build command inside its own worktree (triggers 1 bounded self-repair turn on failure).</p>
          </div>
          <div class="step-arrow">▼</div>
          <div class="subcard">
            <h3><span>Integration Merge Check</span><span class="pill pill-slate">≤ 3 repairs</span></h3>
            <p>Combines candidate diffs in an integration tree and runs full project tests before review.</p>
          </div>
          <div class="step-arrow">▼</div>
          <div class="shield-box">
            <svg width="46" height="52" viewBox="0 0 46 52" flex-shrink="0" style="flex-shrink:0">
              <path d="M23 3 L42 10 L42 26 C42 38 33 46 23 50 C13 46 4 38 4 26 L4 10 Z" fill="rgba(16,185,129,0.20)" stroke="#6ee7b7" stroke-width="2.2" />
              <path d="M15 26 L21 32 L32 19" fill="none" stroke="#6ee7b7" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round" />
            </svg>
            <div>
              <div style="font-size:14px; font-weight:700; color:#6ee7b7; margin-bottom:3px;">Sentinel QA Verdict</div>
              <div style="font-size:12px; line-height:1.38; color:#cbd5e1;">Checks hidden specs &amp; diff hygiene. Verified tasks stay untouched if rework is triggered.</div>
            </div>
          </div>
        </section>

        <!-- STAGE 4 -->
        <section class="card stage" data-text-card="true">
          <div class="stage-head">
            <div>
              <div class="stage-num">Stage 04</div>
              <div class="stage-title">Permission Delivery</div>
            </div>
            <span class="pill pill-emerald">Safe Apply</span>
          </div>
          <div class="subcard">
            <h3><span>Ask Every Time (Default)</span><span class="pill pill-slate">Diff Review</span></h3>
            <p>Inspect every line diff side-by-side in the <strong>Changes</strong> workbench tab and apply selected files manually.</p>
          </div>
          <div class="step-arrow">or</div>
          <div class="subcard" style="border-color: rgba(110, 231, 183, 0.34); background: rgba(12, 46, 36, 0.42);">
            <h3><span>Auto-Apply / Full Access</span><span class="pill pill-emerald">Atomic Undo</span></h3>
            <p>Writes QA-approved changes directly inside project boundaries, flagging overlapping file conflicts cleanly with 1-click Undo.</p>
          </div>
          <div class="subcard" style="border-color: rgba(148, 163, 184, 0.24);">
            <h3><span>Telemetry &amp; Audit Log</span><span class="pill pill-slate">CSV / JSON</span></h3>
            <p>Records per-agent cost attribution, token usage, and clears the transient crash-recovery journal immediately.</p>
          </div>
        </section>
      </div>

      <div class="card return-rail" data-check-overlap="true">
        <div class="rail-item" data-text-card="true">
          <div class="rail-icon" style="background: rgba(196, 181, 253, 0.16); border: 1px solid rgba(196, 181, 253, 0.38);">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#c4b5fd" stroke-width="2" stroke-linecap="round"><path d="M12 20V4m0 13C5 17 3 13 3 7c6 0 9 3 9 7m0-3c0-5 3-7 9-7 0 7-3 10-9 10" /></svg>
          </div>
          <div>
            <div style="font-size:14.5px; font-weight:700; color:#f8fafc;">Post-Run Reflection Loop <span class="mono" style="color:#c4b5fd; font-size:12px;">→ .agent-hq/memory/lessons.json</span></div>
            <div style="font-size:12.5px; color:#9eaabf; margin-top:2px;">Distills up to 6 lessons from QA rejections &amp; mentor reviews, deduplicates (Jaccard ≥ 0.6), and ranks agent growth.</div>
          </div>
        </div>
        <div style="width:1px; height:48px; background:rgba(148,163,184,0.2);"></div>
        <div class="rail-item" data-text-card="true">
          <div class="rail-icon" style="background: rgba(252, 211, 77, 0.14); border: 1px solid rgba(252, 211, 77, 0.38);">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#fcd34d" stroke-width="2" stroke-linecap="round"><rect x="4" y="4" width="16" height="16" rx="3" /><path d="M8 12l2.5 2.5L16 9" /></svg>
          </div>
          <div>
            <div style="font-size:14.5px; font-weight:700; color:#f8fafc;">Save Verified Checkpoint <span class="mono" style="color:#fcd34d; font-size:12px;">→ goals.json &amp; PROGRESS.md</span></div>
            <div style="font-size:12.5px; color:#9eaabf; margin-top:2px;">Appends touched files, exit code &amp; next handoff note so the next <code>/continue</code> resumes from the verified frontier.</div>
          </div>
        </div>
      </div>
    </div>
  </div>
</body>
</html>`;
}

function renderTaskManagerHtml(fontsCss) {
  // Top bespoke isometric continuity bridge + vault visual stage (1528 x 330)
  const vx = 764;
  const vy = 205;
  const topSvg = `
    <!-- Soft Ambient Glows -->
    <ellipse cx="220" cy="180" rx="180" ry="70" fill="url(#aura-sapphire)" />
    <ellipse cx="${vx}" cy="${vy - 10}" rx="280" ry="95" fill="url(#aura-emerald)" />
    <ellipse cx="1308" cy="180" rx="180" ry="70" fill="url(#aura-amber)" />

    <!-- Session Break Chasms (underneath unbroken bridge) -->
    <g opacity="0.9">
      <rect x="344" y="132" width="248" height="106" rx="12" fill="rgba(253, 164, 175, 0.06)" stroke="rgba(253, 164, 175, 0.30)" stroke-dasharray="5 5" />
      <rect x="936" y="132" width="248" height="106" rx="12" fill="rgba(196, 181, 253, 0.06)" stroke="rgba(196, 181, 253, 0.30)" stroke-dasharray="5 5" />
      <path d="M474 150 L460 174 L476 174 L462 198" fill="none" stroke="#fda4af" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" />
      <path d="M1066 150 L1052 174 L1068 174 L1054 198" fill="none" stroke="#c4b5fd" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" />
      <text x="468" y="222" text-anchor="middle" fill="#fecdd3" font-family="BrandMono" font-size="10.8" font-weight="600">App Restart · /clear · Quota Pause</text>
      <text x="1060" y="222" text-anchor="middle" fill="#ddd6fe" font-family="BrandMono" font-size="10.8" font-weight="600">Model Switch · CLI / MCP Resume</text>
    </g>

    <!-- Left Session 1 Platform (Isometric) -->
    ${isoBox(215, 195, -82, -52, 0, 164, 104, 16, { top: 'rgba(24, 38, 68, 0.94)', stroke: '#7db2ff', topEdge: '#bae6fd' })}
    ${isoBox(215, 195, -52, -32, 16, 104, 64, 12, { top: 'rgba(32, 52, 92, 0.90)', stroke: '#7db2ff' })}
    <g transform="translate(215, 290)">
      <rect x="-102" y="-15" width="204" height="30" rx="10" fill="rgba(12, 16, 25, 0.94)" stroke="#7db2ff" stroke-opacity="0.45" />
      <text x="0" y="4" text-anchor="middle" fill="#f1f5f9" font-family="BrandSans" font-size="13" font-weight="700">Session 1 <tspan fill="#7db2ff" font-family="BrandMono" font-size="11">· Checkpoint #1</tspan></text>
    </g>

    <!-- Right Session 2 / Resume Platform (Isometric) -->
    ${isoBox(1313, 195, -82, -52, 0, 164, 104, 16, { top: 'rgba(58, 45, 16, 0.94)', stroke: '#fcd34d', topEdge: '#fde68a' })}
    ${isoBox(1313, 195, -52, -32, 16, 104, 64, 12, { top: 'rgba(20, 62, 48, 0.92)', stroke: '#6ee7b7' })}
    <g transform="translate(1313, 290)">
      <rect x="-112" y="-15" width="224" height="30" rx="10" fill="rgba(12, 16, 25, 0.94)" stroke="#fcd34d" stroke-opacity="0.48" />
      <text x="0" y="4" text-anchor="middle" fill="#f1f5f9" font-family="BrandSans" font-size="13" font-weight="700">Next Session <tspan fill="#fcd34d" font-family="BrandMono" font-size="11">· /continue</tspan></text>
    </g>

    <!-- Unbroken Continuity Bridge spanning across both chasms -->
    <path d="M 290 132 C 440 82, 560 92, ${vx - 88} 122" fill="none" stroke="rgba(125,178,255,0.24)" stroke-width="10" />
    <path d="M 290 132 C 440 82, 560 92, ${vx - 88} 122" fill="none" stroke="url(#grad-bridge)" stroke-width="3.2" marker-end="url(#arr-emerald)" />
    <path d="M ${vx + 88} 122 C 970 92, 1090 82, 1236 132" fill="none" stroke="rgba(252,211,77,0.22)" stroke-width="10" />
    <path d="M ${vx + 88} 122 C 970 92, 1090 82, 1236 132" fill="none" stroke="url(#grad-bridge)" stroke-width="3.2" marker-end="url(#arr-amber)" />
    <circle cx="435" cy="96" r="5" fill="#7db2ff" filter="url(#glow-sm)" />
    <circle cx="525" cy="100" r="4" fill="#6ee7b7" filter="url(#glow-sm)" />
    <circle cx="1010" cy="100" r="4" fill="#6ee7b7" filter="url(#glow-sm)" />
    <circle cx="1105" cy="96" r="5" fill="#fcd34d" filter="url(#glow-sm)" />

    <!-- Centerpiece 3D Isometric Obsidian-Glass Ledger Vault -->
    ${isoBox(vx, vy, -96, -68, 0, 192, 136, 18, { top: 'rgba(22, 30, 48, 0.96)', stroke: '#7db2ff', topEdge: '#bae6fd' })}
    ${isoBox(vx, vy, -70, -48, 22, 140, 96, 13, { top: 'rgba(30, 64, 124, 0.88)', left: 'rgba(18, 38, 76, 0.94)', right: 'rgba(24, 52, 102, 0.94)', stroke: '#7db2ff', topEdge: '#bae6fd' })}
    ${isoBox(vx, vy, -62, -40, 40, 124, 80, 13, { top: 'rgba(110, 78, 18, 0.90)', left: 'rgba(68, 48, 11, 0.94)', right: 'rgba(90, 64, 15, 0.94)', stroke: '#fcd34d', topEdge: '#fde68a' })}
    ${isoBox(vx, vy, -46, -28, 58, 92, 56, 14, { top: 'rgba(16, 128, 90, 0.92)', left: 'rgba(9, 76, 54, 0.95)', right: 'rgba(13, 102, 72, 0.95)', stroke: '#6ee7b7', topEdge: '#a7f3d0', glowFilter: 'glow-sm' })}

    <!-- Hovering Emerald Verification Seal Crystal -->
    <g transform="translate(${vx}, ${vy - 122})" filter="url(#glow-sm)">
      <path d="M0,-28 L25,-16 L25,5 C25,19 13,29 0,34 C-13,29 -25,19 -25,5 L-25,-16 Z" fill="rgba(16,185,129,0.24)" stroke="#6ee7b7" stroke-width="2.2" />
      <path d="M-9,3 L-2,10 L11,-6" fill="none" stroke="#a7f3d0" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" />
    </g>

    <g transform="translate(${vx}, 290)">
      <rect x="-152" y="-16" width="304" height="32" rx="10" fill="rgba(12, 16, 25, 0.96)" stroke="#6ee7b7" stroke-opacity="0.55" />
      <text x="0" y="4" text-anchor="middle" fill="#f8fafc" font-family="BrandMono" font-size="12" font-weight="700">Durable Vault <tspan fill="#6ee7b7">· .agent-hq/progress/</tspan></text>
    </g>
  `;

  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8" />
<style>
  ${BASE_CSS(fontsCss, 1600, 1040)}
  .art-stage {
    position: relative;
    height: 320px;
    flex-shrink: 0;
    margin-top: 8px;
  }
  .arch-wrap {
    position: relative;
    flex: 1;
    margin-top: 10px;
  }
  .conn-svg {
    position: absolute;
    inset: 0;
    width: 1528px;
    height: 550px;
    pointer-events: none;
    z-index: 3;
  }
  .cols {
    display: grid;
    grid-template-columns: 440px 510px 486px;
    justify-content: space-between;
    height: 540px;
    position: relative;
    z-index: 2;
  }
  .col {
    padding: 20px 22px;
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .col-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding-bottom: 10px;
    border-bottom: 1px solid rgba(148, 163, 184, 0.14);
  }
  .col-tag {
    font-family: 'BrandMono', monospace;
    font-size: 11px;
    font-weight: 700;
    letter-spacing: 0.12em;
    color: #8695ad;
    text-transform: uppercase;
  }
  .col-title {
    font-size: 18px;
    font-weight: 700;
    color: #f8fafc;
    margin-top: 2px;
  }
  .item-card {
    background: rgba(20, 25, 37, 0.90);
    border: 1px solid rgba(148, 163, 184, 0.16);
    border-radius: 11px;
    padding: 13px 15px;
  }
  .item-card h3 {
    font-size: 14px;
    font-weight: 700;
    color: #f1f5f9;
    margin-bottom: 5px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .item-card p {
    font-size: 12.8px;
    line-height: 1.44;
    color: #9eaabf;
  }
  .state-flow {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    padding: 12px 14px;
    border-radius: 11px;
    background: rgba(20, 25, 37, 0.92);
    border: 1px solid rgba(148, 163, 184, 0.18);
  }
  .lock-gate {
    display: flex;
    align-items: center;
    gap: 14px;
    padding: 14px 16px;
    border-radius: 12px;
    background: linear-gradient(135deg, rgba(16, 185, 129, 0.16), rgba(15, 23, 42, 0.92));
    border: 1.5px solid rgba(110, 231, 183, 0.48);
  }
  .two-mini {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 10px;
  }
  code {
    font-family: 'BrandMono', monospace;
    font-size: 11.4px;
    color: #cbd5e1;
    background: rgba(148, 163, 184, 0.12);
    padding: 1px 5px;
    border-radius: 4px;
  }
</style>
</head>
<body>
  <div class="canvas">
    <header class="header">
      <div class="brand-left">
        <svg class="logo-badge" viewBox="0 0 128 128" fill="none">${LOGO_SVG}</svg>
        <div>
          <div class="eyebrow">PERSISTENT TASK MANAGER · CONTINUITY ARCHITECTURE</div>
          <h1>Durable Multi-Session Progress Ledger (.agent-hq/progress/)</h1>
        </div>
      </div>
      <div class="header-pill">Survives Restarts · /clear · Failover · CLI</div>
    </header>

    <div class="art-stage">
      <svg width="1528" height="320" viewBox="0 0 1528 320" overflow="visible">
        ${SHARED_DEFS}
        ${topSvg}
      </svg>
    </div>

    <div class="arch-wrap">
      <svg class="conn-svg" viewBox="0 0 1528 550">
        ${SHARED_DEFS}
        <!-- Col 1 -> Col 2 -->
        <path d="M 440 265 C 460 265, 468 265, 486 265" fill="none" stroke="rgba(125,178,255,0.28)" stroke-width="6" />
        <path d="M 440 265 C 460 265, 468 265, 486 265" fill="none" stroke="#7db2ff" stroke-width="2.2" marker-end="url(#arr-sapphire)" />
        <!-- Col 2 -> Col 3 -->
        <path d="M 996 265 C 1016 265, 1024 265, 1042 265" fill="none" stroke="rgba(110,231,183,0.28)" stroke-width="6" />
        <path d="M 996 265 C 1016 265, 1024 265, 1042 265" fill="none" stroke="#6ee7b7" stroke-width="2.2" marker-end="url(#arr-emerald)" />
      </svg>

      <div class="cols" data-check-overlap="true">
        <!-- COL 1: SYNCED ENTRY POINTS -->
        <section class="card col" data-text-card="true">
          <div class="col-head">
            <div>
              <div class="col-tag">01 · Entry Points</div>
              <div class="col-title">Synced Interfaces</div>
            </div>
            <span class="pill pill-sapphire">3 Surfaces</span>
          </div>
          <div class="item-card">
            <h3><span>Tasks → Progress Board</span><span class="pill pill-sapphire">UI</span></h3>
            <p>Interactive goal checklist, locked architectural decisions, acceptance criteria, manual sign-off, and checkpoint timeline.</p>
          </div>
          <div class="item-card">
            <h3><span>Chat Slash Commands</span><span class="pill pill-amber">Sovereign</span></h3>
            <p><code>/progress</code> inspects active milestones; <code>/checkpoint &lt;note&gt;</code> snapshots state; <code>/continue</code> resumes straight from frontier.</p>
          </div>
          <div class="item-card">
            <h3><span>Headless CLI &amp; MCP Tools</span><span class="pill pill-amethyst">Automation</span></h3>
            <p><code>agent-hq run --continue</code> in CI scripts or <code>agent-hq --mcp</code> exposes ledger read/checkpoint tools externally.</p>
          </div>
        </section>

        <!-- COL 2: DURABLE LEDGER -->
        <section class="card col" data-text-card="true">
          <div class="col-head">
            <div>
              <div class="col-tag">02 · Atomic Store</div>
              <div class="col-title">Local Progress Vault</div>
            </div>
            <span class="pill pill-amber">.agent-hq/progress/</span>
          </div>
          <div class="item-card" style="border-color: rgba(125, 178, 255, 0.36); background: rgba(20, 32, 56, 0.72);">
            <h3><span>goals.json · Canonical Ledger</span><span class="pill pill-sapphire">Atomic Write</span></h3>
            <p>Written via temp-file + rename so crashes never corrupt JSON. Holds goals, decisions, up to <code>200</code> checklist items &amp; <code>100</code> checkpoints.</p>
          </div>
          <div style="text-align:center; font-family:'BrandMono', monospace; font-size:11.5px; color:#fcd34d; margin:-4px 0;">↓ auto-renders live on every atomic save</div>
          <div class="item-card" style="border-color: rgba(252, 211, 77, 0.36); background: rgba(54, 40, 14, 0.35);">
            <h3><span>PROGRESS.md · Readable Mirror</span><span class="pill pill-amber">Human-First</span></h3>
            <p>Clean Markdown summary checked straight into repos or read by external editors without parsing JSON.</p>
          </div>
          <div class="two-mini">
            <div class="item-card" style="padding:11px 12px;">
              <div style="font-size:12.5px; font-weight:700; color:#f1f5f9; margin-bottom:4px;">Git Control</div>
              <p style="font-size:11.8px;">Commit shared progress or flip <strong>Keep local (.gitignore)</strong> in 1 click.</p>
            </div>
            <div class="item-card" style="padding:11px 12px;">
              <div style="font-size:12.5px; font-weight:700; color:#f1f5f9; margin-bottom:4px;">run-journal.json</div>
              <p style="font-size:11.8px;">Crash snapshot; cleared immediately once a live run completes.</p>
            </div>
          </div>
        </section>

        <!-- COL 3: VERIFICATION GATE -->
        <section class="card col" data-text-card="true">
          <div class="col-head">
            <div>
              <div class="col-tag">03 · Integrity Gate</div>
              <div class="col-title">Verification &amp; Handoffs</div>
            </div>
            <span class="pill pill-emerald">Zero False Done</span>
          </div>
          <div class="state-flow">
            <span class="pill pill-slate">pending</span>
            <span style="color:#64748b;">→</span>
            <span class="pill pill-sapphire">in_progress</span>
            <span style="color:#64748b;">→</span>
            <span class="pill pill-amber">completed*</span>
          </div>
          <div style="font-size:12px; color:#fde68a; margin-top:-4px; padding:0 4px;">
            *Live AI runs can propose <code>completed</code>, but <strong>never self-certify <code>verified</code></strong>.
          </div>
          <div class="lock-gate">
            <svg width="42" height="42" viewBox="0 0 42 42" style="flex-shrink:0">
              <circle cx="21" cy="21" r="19" fill="rgba(16,185,129,0.18)" stroke="#6ee7b7" stroke-width="1.8" />
              <path d="M13 21l5.5 5.5L29 16" fill="none" stroke="#6ee7b7" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round" />
            </svg>
            <div>
              <div style="font-size:14px; font-weight:700; color:#6ee7b7;">Promotion Gate → <code>verified ✓</code></div>
              <div style="font-size:12.3px; line-height:1.4; color:#cbd5e1; margin-top:2px;">Requires command verification <code>exit == 0</code> in worktree or explicit human manual sign-off.</div>
            </div>
          </div>
          <div class="item-card">
            <h3><span>Checkpoint Handoff Payload</span><span class="pill pill-emerald">Resumable</span></h3>
            <p>Stores <code>touchedFiles</code>, <code>qaVerdict</code>, verification exit code, blockers, and <code>nextHandoff</code> note for Sovereign's next turn.</p>
          </div>
          <div class="item-card" style="border-color: rgba(253, 164, 175, 0.34); background: rgba(68, 16, 26, 0.25); padding:10px 14px;">
            <p style="color:#fecdd3; font-size:12.2px;"><strong style="color:#fda4af;">blocked / failed check:</strong> Stays unverified with diagnostic output ready for Resume.</p>
          </div>
        </section>
      </div>
    </div>
  </div>
</body>
</html>`;
}

function renderMemoryHtml(fontsCss) {
  // Top bespoke isometric Memory Prism + Dual Refraction visual stage (1528 x 330)
  const px = 764;
  const py = 195;
  const topSvg = `
    <ellipse cx="260" cy="165" rx="200" ry="80" fill="url(#aura-sapphire)" />
    <ellipse cx="${px}" cy="${py - 18}" rx="230" ry="105" fill="url(#aura-amethyst)" />
    <ellipse cx="1290" cy="155" rx="210" ry="90" fill="url(#aura-emerald)" />

    <!-- Left: 4 Incoming Knowledge Streams converging cleanly from pill edges into Prism -->
    <g>
      <path d="M 300 66 C 410 66, 510 124, ${px - 68} 138" fill="none" stroke="rgba(252,211,77,0.22)" stroke-width="7" />
      <path d="M 300 66 C 410 66, 510 124, ${px - 68} 138" fill="none" stroke="#fcd34d" stroke-width="2.2" marker-end="url(#arr-amber)" />

      <path d="M 300 120 C 420 120, 505 140, ${px - 70} 148" fill="none" stroke="rgba(196,181,253,0.22)" stroke-width="7" />
      <path d="M 300 120 C 420 120, 505 140, ${px - 70} 148" fill="none" stroke="#c4b5fd" stroke-width="2.2" marker-end="url(#arr-amethyst)" />

      <path d="M 300 176 C 420 176, 505 162, ${px - 70} 158" fill="none" stroke="rgba(110,231,183,0.22)" stroke-width="7" />
      <path d="M 300 176 C 420 176, 505 162, ${px - 70} 158" fill="none" stroke="#6ee7b7" stroke-width="2.2" marker-end="url(#arr-emerald)" />

      <path d="M 300 232 C 410 232, 510 182, ${px - 68} 168" fill="none" stroke="rgba(125,178,255,0.22)" stroke-width="7" />
      <path d="M 300 232 C 410 232, 510 182, ${px - 68} 168" fill="none" stroke="#7db2ff" stroke-width="2.2" marker-end="url(#arr-sapphire)" />

      <!-- Source Nodes -->
      <circle cx="88" cy="66" r="6" fill="#fcd34d" filter="url(#glow-sm)" />
      <circle cx="88" cy="120" r="6" fill="#c4b5fd" filter="url(#glow-sm)" />
      <circle cx="88" cy="176" r="6" fill="#6ee7b7" filter="url(#glow-sm)" />
      <circle cx="88" cy="232" r="6" fill="#7db2ff" filter="url(#glow-sm)" />

      <rect x="108" y="52" width="192" height="28" rx="9" fill="rgba(12,16,25,0.95)" stroke="#fcd34d" stroke-opacity="0.45" />
      <text x="204" y="70" text-anchor="middle" fill="#fde68a" font-family="BrandMono" font-size="11.2" font-weight="600">/remember Direct Teach</text>

      <rect x="108" y="106" width="192" height="28" rx="9" fill="rgba(12,16,25,0.95)" stroke="#c4b5fd" stroke-opacity="0.45" />
      <text x="204" y="124" text-anchor="middle" fill="#ddd6fe" font-family="BrandMono" font-size="11.2" font-weight="600">N+1 Mentor Feedback</text>

      <rect x="108" y="162" width="192" height="28" rx="9" fill="rgba(12,16,25,0.95)" stroke="#6ee7b7" stroke-opacity="0.45" />
      <text x="204" y="180" text-anchor="middle" fill="#a7f3d0" font-family="BrandMono" font-size="11.2" font-weight="600">QA &amp; Test Failures</text>

      <rect x="108" y="218" width="192" height="28" rx="9" fill="rgba(12,16,25,0.95)" stroke="#7db2ff" stroke-opacity="0.45" />
      <text x="204" y="236" text-anchor="middle" fill="#bae6fd" font-family="BrandMono" font-size="11.2" font-weight="600">Post-Run Reflection</text>
    </g>

    <!-- Centerpiece: Obsidian Vault Pedestal + Hovering Faceted Memory Prism -->
    ${isoBox(px, py + 32, -78, -56, 0, 156, 112, 16, { top: 'rgba(28, 22, 52, 0.96)', stroke: '#c4b5fd', topEdge: '#ddd6fe' })}
    ${isoBox(px, py + 32, -52, -36, 16, 104, 72, 10, { top: 'rgba(38, 30, 74, 0.92)', stroke: '#c4b5fd' })}
    <ellipse cx="${px}" cy="${py - 44}" rx="86" ry="26" fill="none" stroke="rgba(252,211,77,0.45)" stroke-width="1.3" stroke-dasharray="5 5" />
    <g transform="translate(${px}, ${py - 44})" filter="url(#glow-sm)">
      <polygon points="0,-64 56,-12 0,42 -56,-12" fill="rgba(196,181,253,0.18)" stroke="#e9d5ff" stroke-width="2" />
      <polygon points="0,-64 56,-12 0,-4" fill="rgba(125,178,255,0.42)" stroke="#bae6fd" stroke-width="1.2" />
      <polygon points="0,-64 -56,-12 0,-4" fill="rgba(196,181,253,0.36)" stroke="#e9d5ff" stroke-width="1.2" />
      <polygon points="0,-4 56,-12 0,42" fill="rgba(110,231,183,0.30)" stroke="#6ee7b7" stroke-width="1.2" />
      <polygon points="0,-4 -56,-12 0,42" fill="rgba(139,92,246,0.38)" stroke="#c4b5fd" stroke-width="1.2" />
      <line x1="-56" y1="-12" x2="56" y2="-12" stroke="#ffffff" stroke-opacity="0.55" stroke-width="1.2" />
      <circle cx="0" cy="-12" r="7" fill="#ffffff" fill-opacity="0.85" filter="url(#glow-sm)" />
    </g>
    <g transform="translate(${px}, 292)">
      <rect x="-152" y="-15" width="304" height="30" rx="10" fill="rgba(12,16,25,0.96)" stroke="#c4b5fd" stroke-opacity="0.55" />
      <text x="0" y="4" text-anchor="middle" fill="#f8fafc" font-family="BrandMono" font-size="11.5" font-weight="700">Memory Vault <tspan fill="#c4b5fd">· .agent-hq/memory/</tspan></text>
    </g>

    <!-- Right: Dual Refraction Beams -> RRF Fusion Lens -> Growth Mastery Stars -->
    <g>
      <!-- Pinned Top Gold Beam -->
      <path d="M ${px + 64} 124 C 950 86, 1080 78, 1208 118" fill="none" stroke="#fcd34d" stroke-width="2.2" marker-end="url(#arr-amber)" />
      <!-- BM25 Structured Keyword Beam -->
      <path d="M ${px + 66} 148 C 960 148, 1080 148, 1204 148" fill="none" stroke="#7db2ff" stroke-width="2.4" stroke-dasharray="7 4" marker-end="url(#arr-sapphire)" />
      <!-- Ollama Semantic Sine Wave -->
      <path d="M ${px + 64} 174 C 910 218, 990 198, 1060 220 C 1120 238, 1170 200, 1208 178" fill="none" stroke="#c4b5fd" stroke-width="2.4" marker-end="url(#arr-amethyst)" />

      <rect x="920" y="72" width="144" height="24" rx="8" fill="rgba(12,16,25,0.95)" stroke="#fcd34d" stroke-opacity="0.45" />
      <text x="992" y="88" text-anchor="middle" fill="#fde68a" font-family="BrandMono" font-size="10.8" font-weight="600">Pinned First ★</text>

      <rect x="920" y="135" width="144" height="24" rx="8" fill="rgba(12,16,25,0.95)" stroke="#7db2ff" stroke-opacity="0.45" />
      <text x="992" y="151" text-anchor="middle" fill="#bae6fd" font-family="BrandMono" font-size="10.8" font-weight="600">BM25 Keyword</text>

      <rect x="902" y="214" width="180" height="24" rx="8" fill="rgba(12,16,25,0.95)" stroke="#c4b5fd" stroke-opacity="0.45" />
      <text x="992" y="230" text-anchor="middle" fill="#ddd6fe" font-family="BrandMono" font-size="10.8" font-weight="600">Ollama Semantic Cosine</text>

      <!-- RRF Fusion Diamond -->
      <g transform="translate(1248, 148)" filter="url(#glow-sm)">
        <polygon points="0,-34 34,0 0,34 -34,0" fill="rgba(16,185,129,0.22)" stroke="#6ee7b7" stroke-width="2" />
        <text x="0" y="-2" text-anchor="middle" fill="#6ee7b7" font-family="BrandMono" font-size="11.5" font-weight="700">RRF</text>
        <text x="0" y="13" text-anchor="middle" fill="#a7f3d0" font-family="BrandMono" font-size="9.5">k=60</text>
      </g>

      <!-- Ascending 5-Level Growth Mastery Constellation -->
      <path d="M 1284 148 L 1326 148" fill="none" stroke="#6ee7b7" stroke-width="2.2" marker-end="url(#arr-emerald)" />
      <g transform="translate(1332, 64)">
        <rect x="0" y="0" width="164" height="176" rx="12" fill="rgba(15, 22, 36, 0.90)" stroke="rgba(110, 231, 183, 0.34)" />
        <text x="82" y="24" text-anchor="middle" fill="#6ee7b7" font-family="BrandMono" font-size="11" font-weight="700">GROWTH MASTERY</text>
        <polyline points="24,144 52,122 80,100 108,76 138,50" fill="none" stroke="#6ee7b7" stroke-width="2.2" />
        <circle cx="24" cy="144" r="4.5" fill="#94a3b8" />
        <circle cx="52" cy="122" r="4.5" fill="#7db2ff" />
        <circle cx="80" cy="100" r="5" fill="#c4b5fd" />
        <circle cx="108" cy="76" r="5.5" fill="#fcd34d" />
        <circle cx="138" cy="50" r="7" fill="#6ee7b7" filter="url(#glow-sm)" />
        <text x="20" y="162" fill="#94a3b8" font-family="BrandMono" font-size="9.5">Newcomer</text>
        <text x="144" y="40" text-anchor="end" fill="#a7f3d0" font-family="BrandMono" font-size="10.5" font-weight="700">Expert ★</text>
      </g>
    </g>
  `;

  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8" />
<style>
  ${BASE_CSS(fontsCss, 1600, 1060)}
  .art-stage {
    position: relative;
    height: 318px;
    flex-shrink: 0;
    margin-top: 8px;
  }
  .arch-wrap {
    position: relative;
    flex: 1;
    margin-top: 10px;
  }
  .conn-svg {
    position: absolute;
    inset: 0;
    width: 1528px;
    height: 572px;
    pointer-events: none;
    z-index: 3;
  }
  .cols {
    display: grid;
    grid-template-columns: 452px 490px 494px;
    justify-content: space-between;
    height: 562px;
    position: relative;
    z-index: 2;
  }
  .col {
    padding: 20px 22px;
    display: flex;
    flex-direction: column;
    gap: 11px;
  }
  .col-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding-bottom: 10px;
    border-bottom: 1px solid rgba(148, 163, 184, 0.14);
  }
  .col-tag {
    font-family: 'BrandMono', monospace;
    font-size: 11px;
    font-weight: 700;
    letter-spacing: 0.12em;
    color: #8695ad;
    text-transform: uppercase;
  }
  .col-title {
    font-size: 18px;
    font-weight: 700;
    color: #f8fafc;
    margin-top: 2px;
  }
  .item-card {
    background: rgba(20, 25, 37, 0.90);
    border: 1px solid rgba(148, 163, 184, 0.16);
    border-radius: 11px;
    padding: 12px 14px;
  }
  .item-card h3 {
    font-size: 13.8px;
    font-weight: 700;
    color: #f1f5f9;
    margin-bottom: 4px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .item-card p {
    font-size: 12.5px;
    line-height: 1.42;
    color: #9eaabf;
  }
  .two-mini {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 10px;
  }
  code {
    font-family: 'BrandMono', monospace;
    font-size: 11.3px;
    color: #cbd5e1;
    background: rgba(148, 163, 184, 0.12);
    padding: 1px 5px;
    border-radius: 4px;
  }
</style>
</head>
<body>
  <div class="canvas">
    <header class="header">
      <div class="brand-left">
        <svg class="logo-badge" viewBox="0 0 128 128" fill="none">${LOGO_SVG}</svg>
        <div>
          <div class="eyebrow">PROJECT MEMORY &amp; GROWTH · HYBRID RECALL ENGINE</div>
          <h1>Hybrid Project Memory Architecture (.agent-hq/memory/)</h1>
        </div>
      </div>
      <div class="header-pill">100% Local JSON · Optional Ollama Embeddings · Write-Protected</div>
    </header>

    <div class="art-stage">
      <svg width="1528" height="318" viewBox="0 0 1528 318" overflow="visible">
        ${SHARED_DEFS}
        ${topSvg}
      </svg>
    </div>

    <div class="arch-wrap">
      <svg class="conn-svg" viewBox="0 0 1528 572">
        ${SHARED_DEFS}
        <!-- Col 1 -> Col 2 -->
        <path d="M 452 275 C 472 275, 480 275, 498 275" fill="none" stroke="rgba(196,181,253,0.28)" stroke-width="6" />
        <path d="M 452 275 C 472 275, 480 275, 498 275" fill="none" stroke="#c4b5fd" stroke-width="2.2" marker-end="url(#arr-amethyst)" />
        <!-- Col 2 -> Col 3 -->
        <path d="M 988 275 C 1008 275, 1016 275, 1034 275" fill="none" stroke="rgba(110,231,183,0.28)" stroke-width="6" />
        <path d="M 988 275 C 1008 275, 1016 275, 1034 275" fill="none" stroke="#6ee7b7" stroke-width="2.2" marker-end="url(#arr-emerald)" />
      </svg>

      <div class="cols" data-check-overlap="true">
        <!-- COL 1: WRITE PATH -->
        <section class="card col" data-text-card="true">
          <div class="col-head">
            <div>
              <div class="col-tag">01 · Write Path</div>
              <div class="col-title">4 Learning Sources</div>
            </div>
            <span class="pill pill-amber">Capture</span>
          </div>
          <div class="item-card">
            <h3><span>1. Direct Human Teaching</span><span class="pill pill-amber">/remember</span></h3>
            <p>Team-wide <code>/remember Rule</code>, agent-scoped <code>/remember @Agent Rule</code>, or Teach form inside Agent Memory.</p>
          </div>
          <div class="item-card">
            <h3><span>2. N+1 Mentor Revisions</span><span class="pill pill-amethyst">Mentor</span></h3>
            <p>Senior review guidance requested for junior specialists is automatically distilled into scoped project rules.</p>
          </div>
          <div class="item-card">
            <h3><span>3. Sentinel QA &amp; Verify Failures</span><span class="pill pill-emerald">Evidence</span></h3>
            <p>Spec mismatches and test regressions feed concrete guardrail lessons so mistakes are not repeated.</p>
          </div>
          <div class="item-card">
            <h3><span>4. Post-Run Sovereign Reflection</span><span class="pill pill-sapphire">≤ 6 Lessons</span></h3>
            <p>Respects learning mode (<strong>Every run</strong>, <strong>Only from feedback</strong>, or <strong>Off</strong>) at mission close.</p>
          </div>
        </section>

        <!-- COL 2: DEDUP & LOCAL VAULT -->
        <section class="card col" data-text-card="true">
          <div class="col-head">
            <div>
              <div class="col-tag">02 · Deduplicate &amp; Store</div>
              <div class="col-title">Jaccard Filter &amp; Local Vault</div>
            </div>
            <span class="pill pill-amethyst">.agent-hq/memory/</span>
          </div>
          <div class="item-card" style="border-color: rgba(196, 181, 253, 0.36); background: rgba(34, 24, 58, 0.45);">
            <h3><span>Similarity Check · Jaccard ≥ 0.6</span><span class="pill pill-amethyst">No Bloat</span></h3>
            <p>Matches reinforce existing lessons (increment counter + timestamp) instead of duplicating noise.</p>
          </div>
          <div class="two-mini">
            <div class="item-card" style="padding:10px 12px; border-color: rgba(110,231,183,0.3);">
              <div style="font-size:12.5px; font-weight:700; color:#6ee7b7; margin-bottom:3px;">Match → Reinforce</div>
              <p style="font-size:11.6px;"><code>reinforced + 1</code> &amp; promotes lesson weight smoothly.</p>
            </div>
            <div class="item-card" style="padding:10px 12px; border-color: rgba(125,178,255,0.3);">
              <div style="font-size:12.5px; font-weight:700; color:#a6cbff; margin-bottom:3px;">Novel → Insert</div>
              <p style="font-size:11.6px;">Sanitized entry, max <code>2,000</code>, protected from agent writes.</p>
            </div>
          </div>
          <div class="item-card">
            <h3><span>lessons.json · Git-Friendly Source</span><span class="pill pill-sapphire">Committed</span></h3>
            <p>Plain JSON inside the repo (or clean-installed via Modular Packs with full provenance tracking).</p>
          </div>
          <div class="item-card">
            <h3><span>embeddings.json · Vector Cache</span><span class="pill pill-slate">.gitignore</span></h3>
            <p>Optional local vector index generated in batches of <code>32</code>; excluded from Git commits automatically.</p>
          </div>
        </section>

        <!-- COL 3: HYBRID RECALL & GROWTH -->
        <section class="card col" data-text-card="true">
          <div class="col-head">
            <div>
              <div class="col-tag">03 · Read Path</div>
              <div class="col-title">Hybrid Recall &amp; Growth</div>
            </div>
            <span class="pill pill-emerald">RRF + Mastery</span>
          </div>
          <div class="item-card">
            <h3><span>1. Pinned Lessons First</span><span class="pill pill-amber">Priority</span></h3>
            <p>Team and per-agent pinned rules always inject at the top of Sovereign and worker prompts.</p>
          </div>
          <div class="two-mini">
            <div class="item-card" style="padding:10px 12px;">
              <div style="font-size:12.5px; font-weight:700; color:#bae6fd; margin-bottom:3px;">2. BM25 Keyword</div>
              <p style="font-size:11.6px;">Always-on stemmed lexical matching across lessons.</p>
            </div>
            <div class="item-card" style="padding:10px 12px;">
              <div style="font-size:12.5px; font-weight:700; color:#ddd6fe; margin-bottom:3px;">3. Ollama Semantic</div>
              <p style="font-size:11.6px;"><code>nomic-embed-text</code> cosine + <code>standsOut</code> filter.</p>
            </div>
          </div>
          <div class="item-card" style="border-color: rgba(110, 231, 183, 0.42); background: rgba(12, 46, 36, 0.44);">
            <h3><span>Reciprocal Rank Fusion (RRF, k=60)</span><span class="pill pill-emerald">Prompt Budget</span></h3>
            <p>Blends keyword + semantic rankings within a strict prompt budget and increments usage counters.</p>
          </div>
          <div class="item-card">
            <h3><span>Insights → Growth Mastery</span><span class="pill pill-emerald">Newcomer → Expert</span></h3>
            <p>Tracks XP across 8 weeks from lessons, reinforcements, prompt uses, pins, completed tasks &amp; focus tags.</p>
          </div>
        </section>
      </div>
    </div>
  </div>
</body>
</html>`;
}

async function auditLayout(page, name, width, height) {
  const report = await page.evaluate(({ w, h }) => {
    const issues = [];
    if (document.documentElement.scrollWidth > w) {
      issues.push(`Horizontal overflow: scrollWidth=${document.documentElement.scrollWidth} > ${w}`);
    }
    if (document.documentElement.scrollHeight > h) {
      issues.push(`Vertical overflow: scrollHeight=${document.documentElement.scrollHeight} > ${h}`);
    }
    const textCards = [...document.querySelectorAll('[data-text-card="true"]')];
    for (const el of textCards) {
      if (el.scrollHeight > el.clientHeight + 2) {
        issues.push(`Text card clipped vertically (${el.innerText.slice(0, 40)}...): scrollH=${el.scrollHeight}, clientH=${el.clientHeight}`);
      }
      if (el.scrollWidth > el.clientWidth + 2) {
        issues.push(`Text card clipped horizontally (${el.innerText.slice(0, 40)}...): scrollW=${el.scrollWidth}, clientW=${el.clientWidth}`);
      }
    }
    const groups = [...document.querySelectorAll('[data-check-overlap="true"]')];
    for (const group of groups) {
      const boxes = [...group.children].map((child) => ({
        text: child.innerText.slice(0, 30),
        rect: child.getBoundingClientRect(),
      }));
      for (let i = 0; i < boxes.length; i += 1) {
        for (let j = i + 1; j < boxes.length; j += 1) {
          const a = boxes[i].rect;
          const b = boxes[j].rect;
          const overlapX = Math.min(a.right, b.right) - Math.max(a.left, b.left);
          const overlapY = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
          if (overlapX > 1 && overlapY > 1) {
            issues.push(`Sibling overlap between "${boxes[i].text}" and "${boxes[j].text}"`);
          }
        }
      }
    }
    return issues;
  }, { w: width, h: height });

  if (report.length > 0) {
    throw new Error(`Layout audit failed for ${name}:\n  - ${report.join('\n  - ')}`);
  }
}

function resolveExecutablePath() {
  if (process.env.PLAYWRIGHT_CHROME_PATH && fs.existsSync(process.env.PLAYWRIGHT_CHROME_PATH)) {
    return process.env.PLAYWRIGHT_CHROME_PATH;
  }
  const defaultExec = chromium.executablePath();
  if (defaultExec && fs.existsSync(defaultExec)) return defaultExec;
  const cacheDir = process.env.PLAYWRIGHT_BROWSERS_PATH || path.join(process.env.HOME || '', '.cache', 'ms-playwright');
  if (fs.existsSync(cacheDir)) {
    const entries = fs.readdirSync(cacheDir).filter((d) => d.startsWith('chromium')).sort().reverse();
    for (const dir of entries) {
      for (const rel of ['chrome-headless-shell-linux64/chrome-headless-shell', 'chrome-linux/chrome']) {
        const candidate = path.join(cacheDir, dir, rel);
        if (fs.existsSync(candidate)) return candidate;
      }
    }
  }
  for (const sysBin of ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser']) {
    if (fs.existsSync(sysBin)) return sysBin;
  }
  return undefined;
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const fontsCss = loadFontsCss();

  const specs = [
    { file: 'concept-command-center.png', width: 1600, height: 920, html: renderConceptHtml(fontsCss) },
    { file: 'how-a-run-works.png', width: 1600, height: 920, html: renderRunPipelineHtml(fontsCss) },
    { file: 'persistent-task-manager.png', width: 1600, height: 1040, html: renderTaskManagerHtml(fontsCss) },
    { file: 'agent-memory.png', width: 1600, height: 1060, html: renderMemoryHtml(fontsCss) },
  ];

  const executablePath = resolveExecutablePath();
  const browser = await chromium.launch({
    executablePath,
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
  });
  try {
    for (const spec of specs) {
      const context = await browser.newContext({
        viewport: { width: spec.width, height: spec.height },
        deviceScaleFactor: 1.5,
      });
      const page = await context.newPage();
      await page.setContent(spec.html, { waitUntil: 'load' });
      await page.evaluate(() => document.fonts.ready);
      await auditLayout(page, spec.file, spec.width, spec.height);
      const outPath = path.join(OUT_DIR, spec.file);
      await page.screenshot({ path: outPath, type: 'png' });
      const sizeKb = (fs.statSync(outPath).size / 1024).toFixed(1);
      console.log(`Rendered ${spec.file} (${spec.width * 1.5}x${spec.height * 1.5}, ${sizeKb} KB)`);
      await context.close();
    }
  } finally {
    await browser.close();
  }
}

await main();
