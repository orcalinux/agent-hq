// Renders crisp, pixel-aligned orthogonal architecture diagrams for README.md into docs/diagrams/*.png.
// Uses a DOM-measured orthogonal rounded-elbow bus engine (wireDiagram) and enforces strict layout + overlap audits.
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
  const rules = [];
  for (const w of [400, 500, 600, 700]) {
    rules.push(`@font-face{font-family:'BrandSans';font-style:normal;font-weight:${w};src:url('${fontDataUrl('ibm-plex-sans-arabic', `ibm-plex-sans-arabic-latin-${w}-normal.woff2`)}') format('woff2');}`);
    rules.push(`@font-face{font-family:'BrandMono';font-style:normal;font-weight:${w};src:url('${fontDataUrl('jetbrains-mono', `jetbrains-mono-latin-${w}-normal.woff2`)}') format('woff2');}`);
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

const COLORS = {
  sapphire: { stroke: '#7db2ff', glow: 'rgba(125, 178, 255, 0.22)', text: '#bae6fd', border: 'rgba(125, 178, 255, 0.45)' },
  emerald: { stroke: '#6ee7b7', glow: 'rgba(110, 231, 183, 0.22)', text: '#a7f3d0', border: 'rgba(110, 231, 183, 0.45)' },
  amethyst: { stroke: '#c4b5fd', glow: 'rgba(196, 181, 253, 0.22)', text: '#ddd6fe', border: 'rgba(196, 181, 253, 0.45)' },
  amber: { stroke: '#fcd34d', glow: 'rgba(252, 211, 77, 0.20)', text: '#fde68a', border: 'rgba(252, 211, 77, 0.45)' },
  rose: { stroke: '#fda4af', glow: 'rgba(253, 164, 175, 0.22)', text: '#fecdd3', border: 'rgba(253, 164, 175, 0.48)' },
  slate: { stroke: '#94a3b8', glow: 'rgba(148, 163, 184, 0.16)', text: '#cbd5e1', border: 'rgba(148, 163, 184, 0.36)' },
};

function baseCss(fontsCss, width, height) {
  return `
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
      padding: 24px 36px 24px;
      display: flex;
      flex-direction: column;
      background:
        radial-gradient(760px 360px at 18% 4%, rgba(125, 178, 255, 0.10), transparent 72%),
        radial-gradient(680px 340px at 84% 12%, rgba(196, 181, 253, 0.08), transparent 72%),
        radial-gradient(780px 380px at 52% 96%, rgba(110, 231, 183, 0.07), transparent 72%),
        radial-gradient(circle, rgba(148, 163, 184, 0.11) 1px, transparent 1px) 0 0 / 24px 24px,
        #080a0f;
    }
    .header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 20px;
      flex-shrink: 0;
      margin-bottom: 14px;
    }
    .brand-left { display: flex; align-items: center; gap: 14px; }
    .logo-badge {
      width: 44px;
      height: 44px;
      flex-shrink: 0;
      filter: drop-shadow(0 6px 16px rgba(91, 155, 255, 0.24));
    }
    .eyebrow {
      font-family: 'BrandMono', monospace;
      font-size: 10.5px;
      font-weight: 700;
      letter-spacing: 0.14em;
      text-transform: uppercase;
      color: #7db2ff;
      margin-bottom: 3px;
    }
    h1 {
      font-size: 22px;
      font-weight: 700;
      letter-spacing: -0.02em;
      line-height: 1.15;
      color: #f8fafc;
    }
    .header-pill {
      font-family: 'BrandMono', monospace;
      font-size: 11.5px;
      font-weight: 600;
      color: #cbd5e1;
      padding: 6px 14px;
      border-radius: 999px;
      background: rgba(15, 19, 28, 0.90);
      border: 1px solid rgba(148, 163, 184, 0.24);
      white-space: nowrap;
    }
    .diagram-area {
      position: relative;
      flex: 1;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
    }
    .connector-layer {
      position: absolute;
      inset: 0;
      width: 100%;
      height: 100%;
      pointer-events: none;
      z-index: 4;
      overflow: visible;
    }
    .card {
      position: relative;
      z-index: 2;
      background: rgba(15, 19, 28, 0.92);
      border: 1px solid rgba(148, 163, 184, 0.20);
      border-radius: 13px;
      box-shadow: 0 14px 34px -20px rgba(0, 0, 0, 0.78), inset 0 1px 0 rgba(255, 255, 255, 0.06);
    }
    .subcard {
      position: relative;
      z-index: 2;
      background: rgba(20, 26, 39, 0.94);
      border: 1px solid rgba(148, 163, 184, 0.18);
      border-radius: 10px;
      padding: 10px 12px;
    }
    .subcard h3 {
      font-size: 13px;
      font-weight: 700;
      color: #f1f5f9;
      margin-bottom: 4px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
    }
    .subcard p {
      font-size: 11.7px;
      line-height: 1.42;
      color: #9eaabf;
    }
    .mono { font-family: 'BrandMono', monospace; }
    .pill {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      font-family: 'BrandMono', monospace;
      font-size: 10.5px;
      font-weight: 600;
      padding: 2.5px 8px;
      border-radius: 999px;
      border: 1px solid transparent;
      white-space: nowrap;
      flex-shrink: 0;
    }
    .pill-sapphire { color: #a6cbff; background: rgba(125, 178, 255, 0.14); border-color: rgba(125, 178, 255, 0.34); }
    .pill-emerald { color: #6ee7b7; background: rgba(110, 231, 183, 0.14); border-color: rgba(110, 231, 183, 0.34); }
    .pill-amethyst { color: #ddd6fe; background: rgba(196, 181, 253, 0.14); border-color: rgba(196, 181, 253, 0.34); }
    .pill-amber { color: #fde68a; background: rgba(252, 211, 77, 0.13); border-color: rgba(252, 211, 77, 0.34); }
    .pill-rose { color: #fecdd3; background: rgba(253, 164, 175, 0.14); border-color: rgba(253, 164, 175, 0.36); }
    .pill-slate { color: #cbd5e1; background: rgba(148, 163, 184, 0.12); border-color: rgba(148, 163, 184, 0.26); }
    code {
      font-family: 'BrandMono', monospace;
      font-size: 10.8px;
      color: #e2e8f0;
      background: rgba(148, 163, 184, 0.13);
      padding: 1px 5px;
      border-radius: 4px;
    }
    .ico-box {
      width: 30px;
      height: 30px;
      border-radius: 8px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
    }
  `;
}

// Inline runtime script injected into each HTML document so connectors are measured dynamically after fonts settle.
const WIRE_RUNTIME_JS = `
  const PALETTE = ${JSON.stringify(COLORS)};
  function svgEl(tag, attrs = {}) {
    const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
    return el;
  }

  /** Convert an orthogonal polyline array of [x,y] points into an SVG path with crisp rounded elbows */
  function roundedOrthoPath(points, radius = 10) {
    // Deduplicate adjacent identical points
    const pts = [];
    for (const [px, py] of points) {
      const rx = Math.round(px);
      const ry = Math.round(py);
      if (pts.length === 0 || pts[pts.length - 1][0] !== rx || pts[pts.length - 1][1] !== ry) {
        pts.push([rx, ry]);
      }
    }
    if (pts.length < 2) return '';
    // Collapse collinear middle points
    const clean = [pts[0]];
    for (let i = 1; i < pts.length - 1; i += 1) {
      const [ax, ay] = clean[clean.length - 1];
      const [bx, by] = pts[i];
      const [cx, cy] = pts[i + 1];
      if ((ax === bx && bx === cx) || (ay === by && by === cy)) continue;
      clean.push([bx, by]);
    }
    clean.push(pts[pts.length - 1]);
    if (clean.length === 2) {
      return \`M \${clean[0][0]} \${clean[0][1]} L \${clean[1][0]} \${clean[1][1]}\`;
    }
    let d = \`M \${clean[0][0]} \${clean[0][1]}\`;
    for (let i = 1; i < clean.length - 1; i += 1) {
      const [ax, ay] = clean[i - 1];
      const [bx, by] = clean[i];
      const [cx, cy] = clean[i + 1];
      const len1 = Math.hypot(bx - ax, by - ay);
      const len2 = Math.hypot(cx - bx, cy - by);
      const r = Math.min(radius, Math.floor(len1 / 2), Math.floor(len2 / 2));
      if (r < 2) {
        d += \` L \${bx} \${by}\`;
        continue;
      }
      const p1x = Math.round(bx - Math.sign(bx - ax) * r);
      const p1y = Math.round(by - Math.sign(by - ay) * r);
      const p2x = Math.round(bx + Math.sign(cx - bx) * r);
      const p2y = Math.round(by + Math.sign(cy - by) * r);
      d += \` L \${p1x} \${p1y} Q \${bx} \${by} \${p2x} \${p2y}\`;
    }
    const last = clean[clean.length - 1];
    d += \` L \${last[0]} \${last[1]}\`;
    return d;
  }

  function portXY(rect, rootRect, side, offset = 0.5) {
    const l = rect.left - rootRect.left;
    const t = rect.top - rootRect.top;
    const w = rect.width;
    const h = rect.height;
    switch (side) {
      case 'top': return [l + w * offset, t];
      case 'bottom': return [l + w * offset, t + h];
      case 'left': return [l, t + h * offset];
      case 'right': return [l + w, t + h * offset];
      default: return [l + w / 2, t + h / 2];
    }
  }

  function pullBackTip([tx, ty], toSide, gap = 8) {
    switch (toSide) {
      case 'top': return [tx, ty - gap];
      case 'bottom': return [tx, ty + gap];
      case 'left': return [tx - gap, ty];
      case 'right': return [tx + gap, ty];
      default: return [tx, ty];
    }
  }

  window.__wiredEdges = [];

  window.wireDiagram = function(svgId, specs) {
    const svg = document.getElementById(svgId);
    const rootRect = svg.getBoundingClientRect();
    svg.setAttribute('viewBox', \`0 0 \${Math.round(rootRect.width)} \${Math.round(rootRect.height)}\`);

    // Ensure defs markers exist for each color
    let defs = svg.querySelector('defs');
    if (!defs) {
      defs = svgEl('defs');
      svg.appendChild(defs);
    }
    for (const [name, c] of Object.entries(PALETTE)) {
      if (!defs.querySelector(\`#mk-\${name}\`)) {
        const marker = svgEl('marker', {
          id: \`mk-\${name}\`,
          viewBox: '0 0 10 10',
          refX: '1.5',
          refY: '5',
          markerWidth: '6.2',
          markerHeight: '6.2',
          orient: 'auto',
          markerUnits: 'userSpaceOnUse',
        });
        marker.setAttribute('markerWidth', '9');
        marker.setAttribute('markerHeight', '9');
        marker.setAttribute('refX', '1');
        marker.setAttribute('refY', '5');
        marker.appendChild(svgEl('path', { d: 'M 1 1.5 L 8.5 5 L 1 8.5 z', fill: c.stroke }));
        defs.appendChild(marker);
      }
    }

    for (const spec of specs) {
      const fromEl = document.getElementById(spec.from);
      const toEl = document.getElementById(spec.to);
      if (!fromEl || !toEl) throw new Error(\`Missing endpoint node: \${spec.from} -> \${spec.to}\`);
      const fromRect = fromEl.getBoundingClientRect();
      const toRect = toEl.getBoundingClientRect();

      const start = portXY(fromRect, rootRect, spec.fromSide, spec.fromOffset ?? 0.5);
      const exactTarget = portXY(toRect, rootRect, spec.toSide, spec.toOffset ?? 0.5);
      const tipGap = spec.arrow === false ? 0 : 8;
      const end = pullBackTip(exactTarget, spec.toSide, tipGap);
      const c = PALETTE[spec.color || 'sapphire'];

      let pts;
      const sx = Math.round(start[0]);
      const sy = Math.round(start[1]);
      const ex = Math.round(end[0]);
      const ey = Math.round(end[1]);

      if (spec.route === 'straight') {
        if (spec.fromSide === 'left' || spec.fromSide === 'right') {
          pts = [[sx, sy], [ex, sy]];
        } else {
          pts = [[sx, sy], [sx, ey]];
        }
      } else if (spec.route === 'v-bus') {
        const busY = Math.round(spec.busY ?? (sy + (spec.toSide === 'top' ? Math.max(20, (ey - sy) / 2) : (ey - sy) / 2)));
        pts = [[sx, sy], [sx, busY], [ex, busY], [ex, ey]];
      } else if (spec.route === 'h-bus') {
        const busX = Math.round(spec.busX ?? (sx + (ex - sx) / 2));
        pts = [[sx, sy], [busX, sy], [busX, ey], [ex, ey]];
      } else if (spec.route === 'vh') {
        pts = [[sx, sy], [sx, ey], [ex, ey]];
      } else if (spec.route === 'hv') {
        pts = [[sx, sy], [ex, sy], [ex, ey]];
      } else if (spec.route === 'outer-bus') {
        const gX = Math.round(spec.gutterX);
        pts = [[sx, sy], [gX, sy], [gX, ey], [ex, ey]];
      } else {
        // Auto decide cleanly
        if ((spec.fromSide === 'left' || spec.fromSide === 'right') && Math.abs(sy - ey) <= 2) {
          pts = [[sx, sy], [ex, sy]];
        } else if ((spec.fromSide === 'top' || spec.fromSide === 'bottom') && Math.abs(sx - ex) <= 2) {
          pts = [[sx, sy], [sx, ey]];
        } else if (spec.fromSide === 'left' || spec.fromSide === 'right') {
          const midX = Math.round((sx + ex) / 2);
          pts = [[sx, sy], [midX, sy], [midX, ey], [ex, ey]];
        } else {
          const midY = Math.round((sy + ey) / 2);
          pts = [[sx, sy], [sx, midY], [ex, midY], [ex, ey]];
        }
      }

      const d = roundedOrthoPath(pts, spec.radius ?? 10);

      // Subtle glow underlay
      svg.appendChild(svgEl('path', {
        d,
        fill: 'none',
        stroke: c.glow,
        'stroke-width': 6,
        'stroke-linecap': 'round',
        'stroke-linejoin': 'round',
        'shape-rendering': 'geometricPrecision',
      }));

      const pathAttrs = {
        d,
        fill: 'none',
        stroke: c.stroke,
        'stroke-width': 2.2,
        'stroke-linecap': 'round',
        'stroke-linejoin': 'round',
        'shape-rendering': 'geometricPrecision',
      };
      if (spec.dashed) pathAttrs['stroke-dasharray'] = '6 5';
      if (spec.arrow !== false) pathAttrs['marker-end'] = \`url(#mk-\${spec.color || 'sapphire'})\`;
      svg.appendChild(svgEl('path', pathAttrs));

      // Crisp start anchor dot flush on source border
      if (spec.dot !== false) {
        svg.appendChild(svgEl('circle', {
          cx: sx,
          cy: sy,
          r: 3.5,
          fill: c.stroke,
          stroke: '#080a0f',
          'stroke-width': 1.2,
        }));
      }

      // Optional dynamic label badge centered along longest segment or explicit segmentIndex
      if (spec.label) {
        let bestIdx = spec.labelSeg ?? 0;
        if (spec.labelSeg === undefined) {
          let bestLen = -1;
          for (let i = 0; i < pts.length - 1; i += 1) {
            const segLen = Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]);
            if (segLen > bestLen) {
              bestLen = segLen;
              bestIdx = i;
            }
          }
        }
        const a = pts[bestIdx];
        const b = pts[bestIdx + 1];
        const lx = Math.round((a[0] + b[0]) / 2 + (spec.labelDx ?? 0));
        const ly = Math.round((a[1] + b[1]) / 2 + (spec.labelDy ?? 0));

        const g = svgEl('g', { 'data-pill-group': 'true', 'data-edge-label': spec.label });
        const rect = svgEl('rect', {
          x: lx - 40,
          y: ly - 11,
          width: 80,
          height: 22,
          rx: 11,
          fill: '#080b12',
          stroke: c.border,
          'stroke-width': 1.1,
        });
        const text = svgEl('text', {
          x: lx,
          y: ly + 3.5,
          'text-anchor': 'middle',
          fill: c.text,
          'font-family': 'BrandMono, monospace',
          'font-size': 10.5,
          'font-weight': 600,
        });
        text.textContent = spec.label;
        g.appendChild(rect);
        g.appendChild(text);
        svg.appendChild(g);
        const bbox = text.getBBox();
        const padX = 10;
        rect.setAttribute('width', String(Math.ceil(bbox.width + padX * 2)));
        rect.setAttribute('x', String(Math.round(lx - (bbox.width + padX * 2) / 2)));
      }

      window.__wiredEdges.push({
        id: \`\${spec.from}->\${spec.to}\`,
        fromId: spec.from,
        toId: spec.to,
        label: spec.label || null,
        start: [sx, sy],
        exactTarget: [Math.round(exactTarget[0]), Math.round(exactTarget[1])],
        fromRect: { left: fromRect.left - rootRect.left, right: fromRect.right - rootRect.left, top: fromRect.top - rootRect.top, bottom: fromRect.bottom - rootRect.top },
        toRect: { left: toRect.left - rootRect.left, right: toRect.right - rootRect.left, top: toRect.top - rootRect.top, bottom: toRect.bottom - rootRect.top },
        fromSide: spec.fromSide,
        toSide: spec.toSide,
      });
    }
  };
`;

function svgIcon(name, stroke) {
  switch (name) {
    case 'conductor':
      return `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="${stroke}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2 19 21 12 17 5 21 12 2"/></svg>`;
    case 'branch':
      return `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="${stroke}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="6" y1="3" x2="6" y2="15"/><circle cx="18" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M18 9a9 9 0 0 1-9 9"/></svg>`;
    case 'shield':
      return `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="${stroke}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="m9 12 2 2 4-4"/></svg>`;
    case 'vault':
      return `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="${stroke}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M3 5v14a9 3 0 0 0 18 0V5"/><path d="M3 12a9 3 0 0 0 18 0"/></svg>`;
    case 'memory':
      return `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="${stroke}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20V4m0 13C5 17 3 13 3 7c6 0 9 3 9 7m0-3c0-5 3-7 9-7 0 7-3 10-9 10"/></svg>`;
    case 'mentor':
      return `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="${stroke}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>`;
    case 'play':
      return `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="${stroke}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><polygon points="10 8 16 12 10 16 10 8"/></svg>`;
    case 'spark':
      return `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="${stroke}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M13 2 4 14h7l-1 8 9-12h-7l1-8z"/></svg>`;
    default:
      return `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="${stroke}" stroke-width="2"><circle cx="12" cy="12" r="8"/></svg>`;
  }
}

function renderConceptHtml(fontsCss) {
  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8" />
<style>
  ${baseCss(fontsCss, 1400, 840)}
  .tree-wrap {
    padding: 0 76px;
    display: flex;
    flex-direction: column;
    gap: 44px;
    margin-top: 4px;
  }
  .row-center {
    display: flex;
    justify-content: center;
  }
  .sov-card {
    width: 460px;
    padding: 14px 18px;
    border-color: rgba(125, 178, 255, 0.44);
    background: linear-gradient(135deg, rgba(22, 36, 66, 0.92), rgba(15, 19, 28, 0.94));
  }
  .card-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    margin-bottom: 6px;
  }
  .card-title-grp {
    display: flex;
    align-items: center;
    gap: 10px;
  }
  .node-title {
    font-size: 14.5px;
    font-weight: 700;
    color: #f8fafc;
  }
  .node-desc {
    font-size: 12px;
    line-height: 1.42;
    color: #9eaabf;
  }
  .specs-grid {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    gap: 20px;
  }
  .spec-node {
    padding: 13px 14px;
  }
  .vaults-row {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 120px;
    padding: 0 36px;
  }
  .vault-node {
    padding: 14px 16px;
  }
  .pillars-row {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    gap: 16px;
    margin-top: 18px;
  }
  .pillar {
    padding: 13px 15px;
    display: flex;
    flex-direction: column;
    gap: 5px;
  }
  .pillar-title {
    font-size: 14px;
    font-weight: 700;
    color: #f8fafc;
  }
  .pillar p {
    font-size: 12px;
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
          <div class="eyebrow">SYSTEM ARCHITECTURE · LOCAL MULTI-AGENT STUDIO</div>
          <h1>One Conductor. Parallel Specialists. Verified Local Delivery.</h1>
        </div>
      </div>
      <div class="header-pill">Modes: Ask · Auto-Apply · Full Access</div>
    </header>

    <div class="diagram-area">
      <svg id="cc-svg" class="connector-layer"></svg>

      <div class="tree-wrap">
        <!-- Row 1: Sovereign Conductor -->
        <div class="row-center" data-check-overlap="true">
          <div id="cc-sov" class="card sov-card" data-text-card="true">
            <div class="card-head">
              <div class="card-title-grp">
                <div class="ico-box" style="background:rgba(125,178,255,0.16); border:1px solid rgba(125,178,255,0.36);">${svgIcon('conductor', '#7db2ff')}</div>
                <span class="node-title">Sovereign Conductor</span>
              </div>
              <span class="pill pill-sapphire">Plan &amp; Route</span>
            </div>
            <p class="node-desc">Decomposes requests into dependency DAG waves, assigns complexity tiers across providers, and injects retrieved memory + progress.</p>
          </div>
        </div>

        <!-- Row 2: 4 Parallel Specialists -->
        <div class="specs-grid" data-check-overlap="true">
          <div id="cc-fe" class="card spec-node" data-text-card="true" style="border-color:rgba(125,178,255,0.34);">
            <div class="card-head">
              <div class="card-title-grp">
                <div class="ico-box" style="background:rgba(125,178,255,0.14);">${svgIcon('branch', '#7db2ff')}</div>
                <span class="node-title">Frontend Agent</span>
              </div>
              <span class="pill pill-sapphire">wt-1</span>
            </div>
            <p class="node-desc">Builds components and layouts inside an isolated Git worktree.</p>
          </div>

          <div id="cc-be" class="card spec-node" data-text-card="true" style="border-color:rgba(56,189,248,0.34);">
            <div class="card-head">
              <div class="card-title-grp">
                <div class="ico-box" style="background:rgba(56,189,248,0.14);">${svgIcon('branch', '#38bdf8')}</div>
                <span class="node-title">Backend Agent</span>
              </div>
              <span class="pill pill-sapphire">wt-2</span>
            </div>
            <p class="node-desc">Implements API routes and engine logic concurrently with failover.</p>
          </div>

          <div id="cc-jr" class="card spec-node" data-text-card="true" style="border-color:rgba(196,181,253,0.36);">
            <div class="card-head">
              <div class="card-title-grp">
                <div class="ico-box" style="background:rgba(196,181,253,0.14);">${svgIcon('mentor', '#c4b5fd')}</div>
                <span class="node-title">Junior + Mentor</span>
              </div>
              <span class="pill pill-amethyst">N+1</span>
            </div>
            <p class="node-desc">Senior N+1 reviewer checks junior output before integration.</p>
          </div>

          <div id="cc-qa" class="card spec-node" data-text-card="true" style="border-color:rgba(110,231,183,0.38);">
            <div class="card-head">
              <div class="card-title-grp">
                <div class="ico-box" style="background:rgba(110,231,183,0.14);">${svgIcon('shield', '#6ee7b7')}</div>
                <span class="node-title">Sentinel QA</span>
              </div>
              <span class="pill pill-emerald">Gate</span>
            </div>
            <p class="node-desc">Runs isolated verification checks (<code>exit 0</code>) and enforces spec rules.</p>
          </div>
        </div>

        <!-- Row 3: Dual Local Persistence Vaults -->
        <div class="vaults-row" data-check-overlap="true">
          <div id="cc-vault" class="card vault-node" data-text-card="true" style="border-color:rgba(252,211,77,0.38); background:linear-gradient(135deg, rgba(46,35,12,0.45), rgba(15,19,28,0.94));">
            <div class="card-head">
              <div class="card-title-grp">
                <div class="ico-box" style="background:rgba(252,211,77,0.14); border:1px solid rgba(252,211,77,0.34);">${svgIcon('vault', '#fcd34d')}</div>
                <span class="node-title">Persistent Progress Ledger</span>
              </div>
              <span class="pill pill-amber">.agent-hq/progress/</span>
            </div>
            <p class="node-desc">Atomic <code>goals.json</code> &amp; <code>PROGRESS.md</code> preserve verified checkpoints across restarts and CLI runs.</p>
          </div>

          <div id="cc-memory" class="card vault-node" data-text-card="true" style="border-color:rgba(196,181,253,0.38); background:linear-gradient(135deg, rgba(34,24,58,0.48), rgba(15,19,28,0.94));">
            <div class="card-head">
              <div class="card-title-grp">
                <div class="ico-box" style="background:rgba(196,181,253,0.14); border:1px solid rgba(196,181,253,0.34);">${svgIcon('memory', '#c4b5fd')}</div>
                <span class="node-title">Hybrid Project Memory</span>
              </div>
              <span class="pill pill-amethyst">.agent-hq/memory/</span>
            </div>
            <p class="node-desc">Stores deduplicated rules in <code>lessons.json</code> recalled via Pinned + BM25 + Ollama cosine RRF.</p>
          </div>
        </div>
      </div>

      <!-- Row 4: Summary Pillars -->
      <div class="pillars-row" data-check-overlap="true">
        <div class="card pillar" data-text-card="true">
          <div class="card-head" style="margin-bottom:2px;"><span class="pillar-title">01 · Sovereign Plan</span><span class="pill pill-sapphire">DAG</span></div>
          <p>Ranks connected providers on one fair scale and lets you edit tasks, models, or agents before running.</p>
        </div>
        <div class="card pillar" data-text-card="true">
          <div class="card-head" style="margin-bottom:2px;"><span class="pillar-title">02 · Isolated Worktrees</span><span class="pill pill-sapphire">Failover</span></div>
          <p>Parallel waves execute cleanly per branch with retries and automatic 402/429 provider failover.</p>
        </div>
        <div class="card pillar" data-text-card="true">
          <div class="card-head" style="margin-bottom:2px;"><span class="pillar-title">03 · Gated Verification</span><span class="pill pill-emerald">exit 0</span></div>
          <p>Only passing worktree checks or human sign-off promote checklist items to <code>verified</code>; AI never self-certifies.</p>
        </div>
        <div class="card pillar" data-text-card="true">
          <div class="card-head" style="margin-bottom:2px;"><span class="pillar-title">04 · Local Vaults</span><span class="pill pill-amber">Git-Ready</span></div>
          <p>Both Progress and Memory live as plain human-readable JSON inside your project repository with optional <code>.gitignore</code>.</p>
        </div>
      </div>
    </div>
  </div>
  <script>
    ${WIRE_RUNTIME_JS}
    function alignOffset(srcId, targetId, targetSide = 'top') {
      const s = document.getElementById(srcId).getBoundingClientRect();
      const t = document.getElementById(targetId).getBoundingClientRect();
      if (targetSide === 'top' || targetSide === 'bottom') {
        const cx = s.left + s.width / 2;
        return Math.min(0.88, Math.max(0.12, (cx - t.left) / t.width));
      }
      const cy = s.top + s.height / 2;
      return Math.min(0.88, Math.max(0.12, (cy - t.top) / t.height));
    }

    window.__wireAll = function() {
      const sov = document.getElementById('cc-sov').getBoundingClientRect();
      const fe = document.getElementById('cc-fe').getBoundingClientRect();
      const root = document.getElementById('cc-svg').getBoundingClientRect();
      const distBusY = Math.round(((sov.bottom - root.top) + (fe.top - root.top)) / 2);

      wireDiagram('cc-svg', [
        // Fan-out from Sovereign to 4 specialists on a crisp shared distribution bus
        { from: 'cc-sov', fromSide: 'bottom', fromOffset: 0.32, to: 'cc-fe', toSide: 'top', route: 'v-bus', busY: distBusY, color: 'sapphire' },
        { from: 'cc-sov', fromSide: 'bottom', fromOffset: 0.44, to: 'cc-be', toSide: 'top', route: 'v-bus', busY: distBusY, color: 'sapphire' },
        { from: 'cc-sov', fromSide: 'bottom', fromOffset: 0.56, to: 'cc-jr', toSide: 'top', route: 'v-bus', busY: distBusY, color: 'amethyst' },
        { from: 'cc-sov', fromSide: 'bottom', fromOffset: 0.68, to: 'cc-qa', toSide: 'top', route: 'v-bus', busY: distBusY, color: 'emerald' },

        // Specialists -> Vaults dead-straight vertical arrows aligned to target top sockets
        { from: 'cc-fe', fromSide: 'bottom', to: 'cc-vault', toSide: 'top', toOffset: alignOffset('cc-fe', 'cc-vault'), route: 'straight', color: 'amber', dashed: true },
        { from: 'cc-be', fromSide: 'bottom', to: 'cc-vault', toSide: 'top', toOffset: alignOffset('cc-be', 'cc-vault'), route: 'straight', color: 'sapphire', dashed: true },
        { from: 'cc-jr', fromSide: 'bottom', to: 'cc-memory', toSide: 'top', toOffset: alignOffset('cc-jr', 'cc-memory'), route: 'straight', color: 'amethyst', dashed: true },
        { from: 'cc-qa', fromSide: 'bottom', to: 'cc-memory', toSide: 'top', toOffset: alignOffset('cc-qa', 'cc-memory'), route: 'straight', color: 'emerald', dashed: true },

        // Clean Left & Right Outer Return Buses to Sovereign (top horizontal segment hosts crisp label pill!)
        { from: 'cc-vault', fromSide: 'left', to: 'cc-sov', toSide: 'left', route: 'outer-bus', gutterX: 34, color: 'amber', dashed: true, label: '/continue · Checkpoint', labelSeg: 2 },
        { from: 'cc-memory', fromSide: 'right', to: 'cc-sov', toSide: 'right', route: 'outer-bus', gutterX: Math.round(root.width - 34), color: 'amethyst', dashed: true, label: 'Hybrid Recall + /remember', labelSeg: 2 },
      ]);
    };
  </script>
</body>
</html>`;
}

function renderRunPipelineHtml(fontsCss) {
  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8" />
<style>
  ${baseCss(fontsCss, 1400, 880)}
  .rework-channel { height: 50px; flex-shrink: 0; }
  .stages {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    gap: 54px;
    align-items: stretch;
  }
  .stage {
    padding: 15px 15px 14px;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    gap: 20px;
  }
  .stage-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding-bottom: 8px;
    border-bottom: 1px solid rgba(148, 163, 184, 0.14);
  }
  .stage-num {
    font-family: 'BrandMono', monospace;
    font-size: 10px;
    font-weight: 700;
    letter-spacing: 0.1em;
    color: #8695ad;
    text-transform: uppercase;
  }
  .stage-title {
    font-size: 15.5px;
    font-weight: 700;
    color: #f8fafc;
    margin-top: 2px;
  }
  .stage-body {
    flex: 1;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    gap: 22px;
  }
  .swimlane {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 7px 9px;
    border-radius: 7px;
    background: rgba(14, 20, 34, 0.96);
    border: 1px solid rgba(125, 178, 255, 0.24);
    font-size: 11.5px;
    font-weight: 600;
    color: #e2e8f0;
  }
  .lane-stack { display: flex; flex-direction: column; gap: 6px; margin-top: 7px; }
  .shield-box {
    display: flex;
    align-items: center;
    gap: 11px;
    padding: 11px 12px;
    border-radius: 10px;
    background: linear-gradient(135deg, rgba(16, 185, 129, 0.16), rgba(15, 23, 42, 0.94));
    border: 1px solid rgba(110, 231, 183, 0.42);
  }
  .bottom-loop {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 72px;
    margin-top: 38px;
  }
  .rail-card {
    padding: 13px 18px;
    display: flex;
    align-items: center;
    gap: 14px;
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

    <div class="diagram-area">
      <svg id="run-svg" class="connector-layer"></svg>

      <div class="rework-channel"></div>

      <div class="stages" data-check-overlap="true">
        <!-- STAGE 1 -->
        <section id="st-1" class="card stage" data-text-card="true">
          <div class="stage-head">
            <div>
              <div class="stage-num">Stage 01</div>
              <div class="stage-title">Plan &amp; Context</div>
            </div>
            <span class="pill pill-sapphire">Sovereign</span>
          </div>
          <div class="stage-body">
            <div id="st1-in" class="subcard">
              <h3><span>Prompt + Attached Context</span><span class="pill pill-slate">Input</span></h3>
              <p>Ingests request, open files, recalled memory rules, and the latest verified progress checkpoint.</p>
            </div>
            <div id="st1-dag" class="subcard">
              <h3><span>DAG Task Breakdown</span><span class="pill pill-sapphire">Route</span></h3>
              <p>Splits work into dependency waves, assigns N+1 mentors, and routes each task by complexity.</p>
            </div>
            <div id="st1-gate" class="subcard" style="border-color:rgba(125,178,255,0.40); background:rgba(22,34,60,0.75);">
              <h3><span>Human Review &amp; Approve</span><span class="pill pill-sapphire">Gate</span></h3>
              <p>Edit tasks, agents, or models before running Wave 1 (skipped in Full Access mode).</p>
            </div>
          </div>
        </section>

        <!-- STAGE 2 -->
        <section id="st-2" class="card stage" data-text-card="true">
          <div class="stage-head">
            <div>
              <div class="stage-num">Stage 02</div>
              <div class="stage-title">Parallel Worktree Wave</div>
            </div>
            <span class="pill pill-amethyst">Isolated</span>
          </div>
          <div class="stage-body">
            <div id="st2-wt" class="subcard">
              <h3><span>Concurrent Git Worktrees</span><span class="pill pill-slate">1–8 / Free</span></h3>
              <p>Waves execute simultaneously in detached worktrees with zero cross-file overwrite:</p>
              <div class="lane-stack">
                <div class="swimlane"><span>wt-1 · Frontend Specialist</span><span class="pill pill-sapphire">Run</span></div>
                <div class="swimlane"><span>wt-2 · Backend Specialist</span><span class="pill pill-sapphire">Run</span></div>
                <div class="swimlane" style="border-color:rgba(196,181,253,0.34);"><span>wt-3 · Junior Agent</span><span class="pill pill-amethyst">N+1</span></div>
              </div>
            </div>
            <div id="st2-fail" class="subcard" style="border-color:rgba(252,211,77,0.38); background:rgba(50,36,12,0.36);">
              <h3><span>402 / 429 Quota Failover</span><span class="pill pill-amber">Resilient</span></h3>
              <p>Retries 5xx errors with jitter and cleanly switches providers along your custom priority order: <code>Anthropic → OpenAI → DeepSeek → Ollama</code>.</p>
            </div>
          </div>
        </section>

        <!-- STAGE 3 -->
        <section id="st-3" class="card stage" data-text-card="true">
          <div class="stage-head">
            <div>
              <div class="stage-num">Stage 03</div>
              <div class="stage-title">Verify &amp; Sentinel QA</div>
            </div>
            <span class="pill pill-emerald">Gated</span>
          </div>
          <div class="stage-body">
            <div id="st3-wt" class="subcard">
              <h3><span>Worktree Self-Verify</span><span class="pill pill-emerald">exit 0</span></h3>
              <p>Runs allow-listed build/test commands inside each worker tree (up to 1 bounded self-repair).</p>
            </div>
            <div id="st3-int" class="subcard">
              <h3><span>Integration Merge Check</span><span class="pill pill-slate">≤ 3 repairs</span></h3>
              <p>Merges candidate diffs in an integration tree and verifies the full suite before QA review.</p>
            </div>
            <div id="st3-qa" class="shield-box">
              <div class="ico-box" style="background:rgba(110,231,183,0.16); border:1px solid rgba(110,231,183,0.44); width:38px; height:38px;">${svgIcon('shield', '#6ee7b7')}</div>
              <div>
                <div style="font-size:13.5px; font-weight:700; color:#6ee7b7; margin-bottom:2px;">Sentinel QA Verdict</div>
                <div style="font-size:11.6px; line-height:1.38; color:#cbd5e1;">Checks hidden specs &amp; diff hygiene. Verified tasks stay untouched during rework.</div>
              </div>
            </div>
          </div>
        </section>

        <!-- STAGE 4 -->
        <section id="st-4" class="card stage" data-text-card="true">
          <div class="stage-head">
            <div>
              <div class="stage-num">Stage 04</div>
              <div class="stage-title">Permission Delivery</div>
            </div>
            <span class="pill pill-emerald">Safe Apply</span>
          </div>
          <div class="stage-body">
            <div id="st4-ask" class="subcard">
              <h3><span>Ask Every Time (Default)</span><span class="pill pill-slate">Manual</span></h3>
              <p>Inspect every line diff inside the <strong>Changes</strong> workbench tab and apply selected files manually.</p>
            </div>
            <div id="st4-auto" class="subcard" style="border-color:rgba(110,231,183,0.38); background:rgba(12,44,34,0.42);">
              <h3><span>Auto-Apply / Full Access</span><span class="pill pill-emerald">1-Click Undo</span></h3>
              <p>Writes QA-approved diffs inside project boundaries and flags any conflicting file proposals safely.</p>
            </div>
            <div id="st4-audit" class="subcard">
              <h3><span>Cost &amp; Journal Cleanup</span><span class="pill pill-slate">CSV / JSON</span></h3>
              <p>Logs per-agent cost attribution in Reports and clears the transient crash-recovery journal on exit.</p>
            </div>
          </div>
        </section>
      </div>

      <!-- Bottom Closed Feedback Loop -->
      <div class="bottom-loop" data-check-overlap="true">
        <div id="r-reflect" class="card rail-card" data-text-card="true" style="border-color:rgba(196,181,253,0.36); background:linear-gradient(135deg, rgba(34,24,58,0.42), rgba(15,19,28,0.94));">
          <div class="ico-box" style="background:rgba(196,181,253,0.16); border:1px solid rgba(196,181,253,0.38); width:40px; height:40px;">${svgIcon('memory', '#c4b5fd')}</div>
          <div>
            <div style="font-size:14px; font-weight:700; color:#f8fafc;">Post-Run Reflection Loop <span class="mono" style="color:#c4b5fd; font-size:11.5px;">→ .agent-hq/memory/lessons.json</span></div>
            <div style="font-size:12px; color:#9eaabf; margin-top:2px;">Distills up to 6 lessons from QA rejections &amp; mentor reviews (Jaccard ≥ 0.6) and updates Growth XP.</div>
          </div>
        </div>

        <div id="r-check" class="card rail-card" data-text-card="true" style="border-color:rgba(252,211,77,0.36); background:linear-gradient(135deg, rgba(46,35,12,0.38), rgba(15,19,28,0.94));">
          <div class="ico-box" style="background:rgba(252,211,77,0.16); border:1px solid rgba(252,211,77,0.38); width:40px; height:40px;">${svgIcon('vault', '#fcd34d')}</div>
          <div>
            <div style="font-size:14px; font-weight:700; color:#f8fafc;">Save Verified Checkpoint <span class="mono" style="color:#fcd34d; font-size:11.5px;">→ goals.json &amp; PROGRESS.md</span></div>
            <div style="font-size:12px; color:#9eaabf; margin-top:2px;">Records touched files, verification exit status &amp; next handoff note for seamless <code>/continue</code> resume.</div>
          </div>
        </div>
      </div>
    </div>
  </div>
  <script>
    ${WIRE_RUNTIME_JS}
    function alignOffset(srcId, targetId) {
      const s = document.getElementById(srcId).getBoundingClientRect();
      const t = document.getElementById(targetId).getBoundingClientRect();
      const cx = s.left + s.width / 2;
      return Math.min(0.88, Math.max(0.12, (cx - t.left) / t.width));
    }

    window.__wireAll = function() {
      const s3 = document.getElementById('st-3').getBoundingClientRect();
      const root = document.getElementById('run-svg').getBoundingClientRect();
      const reworkY = Math.round((s3.top - root.top) - 28);

      wireDiagram('run-svg', [
        // Stage-to-stage horizontal flow
        { from: 'st-1', fromSide: 'right', to: 'st-2', toSide: 'left', route: 'straight', color: 'sapphire' },
        { from: 'st-2', fromSide: 'right', to: 'st-3', toSide: 'left', route: 'straight', color: 'amethyst' },
        { from: 'st-3', fromSide: 'right', to: 'st-4', toSide: 'left', route: 'straight', color: 'emerald', label: 'PASS' },

        // Dedicated upper rework channel (orthogonal elbows)
        { from: 'st-3', fromSide: 'top', to: 'st-2', toSide: 'top', route: 'v-bus', busY: reworkY, color: 'rose', dashed: true, label: 'QA Rejected → Targeted Rework (flagged tasks only)', labelSeg: 1 },

        // Bottom closed loop (dead-straight vertical links)
        { from: 'st-4', fromSide: 'bottom', to: 'r-check', toSide: 'top', toOffset: alignOffset('st-4', 'r-check'), route: 'straight', color: 'emerald' },
        { from: 'r-check', fromSide: 'left', to: 'r-reflect', toSide: 'right', route: 'straight', color: 'amethyst', label: 'sync' },
        { from: 'r-reflect', fromSide: 'top', fromOffset: alignOffset('st-1', 'r-reflect'), to: 'st-1', toSide: 'bottom', route: 'straight', color: 'amber', dashed: true },

        // Crisp internal stage flows
        { from: 'st1-in', fromSide: 'bottom', to: 'st1-dag', toSide: 'top', route: 'straight', color: 'sapphire', dot: false },
        { from: 'st1-dag', fromSide: 'bottom', to: 'st1-gate', toSide: 'top', route: 'straight', color: 'sapphire', dot: false },
        { from: 'st2-wt', fromSide: 'bottom', to: 'st2-fail', toSide: 'top', route: 'straight', color: 'amber', dot: false },
        { from: 'st3-wt', fromSide: 'bottom', to: 'st3-int', toSide: 'top', route: 'straight', color: 'emerald', dot: false },
        { from: 'st3-int', fromSide: 'bottom', to: 'st3-qa', toSide: 'top', route: 'straight', color: 'emerald', dot: false },
      ]);
    };
  </script>
</body>
</html>`;
}

function renderTaskManagerHtml(fontsCss) {
  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8" />
<style>
  ${baseCss(fontsCss, 1400, 940)}
  .top-strip {
    display: grid;
    grid-template-columns: 280px 1fr 280px;
    gap: 32px;
    align-items: start;
    margin-bottom: 36px;
  }
  .strip-side {
    padding: 14px 16px;
  }
  .strip-mid {
    display: grid;
    grid-template-columns: 1fr 296px 1fr;
    gap: 18px;
    align-items: center;
  }
  .vault-hero {
    padding: 13px 16px;
    border-color: rgba(110, 231, 183, 0.48);
    background: linear-gradient(135deg, rgba(16, 62, 48, 0.45), rgba(15, 19, 28, 0.96));
    text-align: center;
  }
  .disruption {
    margin-top: 64px;
    padding: 8px 10px;
    border-radius: 9px;
    background: rgba(253, 164, 175, 0.08);
    border: 1px dashed rgba(253, 164, 175, 0.34);
    text-align: center;
    font-family: 'BrandMono', monospace;
    font-size: 10px;
    color: #fecdd3;
  }
  .cols {
    display: grid;
    grid-template-columns: 338px 380px 462px;
    gap: 74px;
    flex: 1;
    align-items: stretch;
  }
  .col {
    padding: 16px 18px;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    gap: 14px;
  }
  .col-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding-bottom: 8px;
    border-bottom: 1px solid rgba(148, 163, 184, 0.14);
  }
  .col-tag {
    font-family: 'BrandMono', monospace;
    font-size: 10px;
    font-weight: 700;
    letter-spacing: 0.1em;
    color: #8695ad;
    text-transform: uppercase;
  }
  .col-title {
    font-size: 16px;
    font-weight: 700;
    color: #f8fafc;
    margin-top: 2px;
  }
  .col-body {
    flex: 1;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    gap: 16px;
  }
  .states-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
  }
  .state-chip {
    flex: 1;
    text-align: center;
    padding: 7px 6px;
    border-radius: 8px;
    font-family: 'BrandMono', monospace;
    font-size: 11px;
    font-weight: 700;
    background: rgba(20, 26, 39, 0.96);
    border: 1px solid rgba(148, 163, 184, 0.24);
  }
  .two-mini {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 10px;
  }
  .gate-card {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 12px 13px;
    border-radius: 11px;
    background: linear-gradient(135deg, rgba(16, 185, 129, 0.16), rgba(15, 23, 42, 0.94));
    border: 1.4px solid rgba(110, 231, 183, 0.50);
  }
  .outcome-grid {
    display: grid;
    grid-template-columns: 1.55fr 1fr;
    gap: 14px;
    margin-top: 12px;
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
      <div class="header-pill">Survives Restarts · /clear · Provider Failover · CLI</div>
    </header>

    <div class="diagram-area">
      <svg id="tm-svg" class="connector-layer"></svg>

      <!-- Top Continuity Bridge -->
      <div class="top-strip" data-check-overlap="true">
        <div id="tm-s1" class="card strip-side" data-text-card="true" style="border-color:rgba(125,178,255,0.42);">
          <div class="card-head" style="display:flex; justify-content:space-between; align-items:center; margin-bottom:5px;">
            <span style="font-size:14px; font-weight:700; color:#f8fafc;">Session 1 · Wave A</span>
            <span class="pill pill-sapphire">Active</span>
          </div>
          <p style="font-size:11.8px; line-height:1.4; color:#9eaabf;">Agent finishes wave &amp; writes verified checkpoint before stopping.</p>
        </div>

        <div class="strip-mid">
          <div class="disruption">⚡ App Restart · /clear · Quota Pause</div>

          <div id="tm-vault" class="card vault-hero" data-text-card="true">
            <div style="display:flex; align-items:center; justify-content:center; gap:8px; margin-bottom:5px;">
              ${svgIcon('shield', '#6ee7b7')}
              <span style="font-size:14.5px; font-weight:700; color:#f8fafc;">Durable Progress Vault</span>
            </div>
            <div style="display:flex; justify-content:center; gap:6px; flex-wrap:wrap;">
              <span class="pill pill-sapphire">goals.json</span>
              <span class="pill pill-amber">PROGRESS.md</span>
            </div>
          </div>

          <div class="disruption" style="border-color:rgba(196,181,253,0.34); color:#ddd6fe; background:rgba(196,181,253,0.08);">⚡ Model Switch · CLI / MCP</div>
        </div>

        <div id="tm-s2" class="card strip-side" data-text-card="true" style="border-color:rgba(252,211,77,0.44);">
          <div class="card-head" style="display:flex; justify-content:space-between; align-items:center; margin-bottom:5px;">
            <span style="font-size:14px; font-weight:700; color:#f8fafc;">Next Session</span>
            <span class="pill pill-amber">/continue</span>
          </div>
          <p style="font-size:11.8px; line-height:1.4; color:#9eaabf;">Sovereign resumes straight from the exact verified frontier.</p>
        </div>
      </div>

      <!-- Bottom 3 Architecture Columns -->
      <div class="cols" data-check-overlap="true">
        <section id="tm-col1" class="card col" data-text-card="true">
          <div class="col-head">
            <div>
              <div class="col-tag">01 · Entry Points</div>
              <div class="col-title">Synced Interfaces</div>
            </div>
            <span class="pill pill-sapphire">3 Surfaces</span>
          </div>
          <div class="col-body">
            <div class="subcard">
              <h3><span>Tasks → Progress Board</span><span class="pill pill-sapphire">UI</span></h3>
              <p>Interactive goal checklist, locked decisions, acceptance criteria, sign-off controls, and checkpoints.</p>
            </div>
            <div class="subcard">
              <h3><span>Chat Slash Commands</span><span class="pill pill-amber">Chat</span></h3>
              <p><code>/progress</code> inspects milestones; <code>/checkpoint</code> saves state; <code>/continue</code> resumes from frontier.</p>
            </div>
            <div class="subcard">
              <h3><span>Headless CLI &amp; MCP Tools</span><span class="pill pill-amethyst">API</span></h3>
              <p><code>agent-hq run --continue</code> in CI scripts or <code>--mcp</code> tools sync the exact same disk ledger.</p>
            </div>
          </div>
        </section>

        <section id="tm-col2" class="card col" data-text-card="true">
          <div class="col-head">
            <div>
              <div class="col-tag">02 · Atomic Store</div>
              <div class="col-title">Local Progress Vault</div>
            </div>
            <span class="pill pill-amber">.agent-hq/progress/</span>
          </div>
          <div class="col-body">
            <div id="tm-goals" class="subcard" style="border-color:rgba(125,178,255,0.40); background:rgba(20,32,56,0.72);">
              <h3><span>goals.json · Canonical Ledger</span><span class="pill pill-sapphire">Atomic</span></h3>
              <p>Temp-file write + rename prevents corruption; stores goals, locked decisions, ≤<code>200</code> items &amp; ≤<code>100</code> checkpoints.</p>
            </div>
            <div id="tm-md" class="subcard" style="border-color:rgba(252,211,77,0.38); background:rgba(50,36,12,0.36);">
              <h3><span>PROGRESS.md · Live Mirror</span><span class="pill pill-amber">Markdown</span></h3>
              <p>Human-readable summary rendered on every atomic save for instant team and PR inspection.</p>
            </div>
            <div class="two-mini">
              <div class="subcard" style="padding:9px 10px;">
                <h3 style="font-size:12px; margin-bottom:3px;">Git Control</h3>
                <p style="font-size:11px;">Commit shared goals or enable <strong>Keep local (.gitignore)</strong>.</p>
              </div>
              <div class="subcard" style="padding:9px 10px;">
                <h3 style="font-size:12px; margin-bottom:3px;">run-journal.json</h3>
                <p style="font-size:11px;">Crash snapshot cleared immediately on run finish.</p>
              </div>
            </div>
          </div>
        </section>

        <section id="tm-col3" class="card col" data-text-card="true">
          <div class="col-head">
            <div>
              <div class="col-tag">03 · Integrity Gate</div>
              <div class="col-title">Verification &amp; State Flow</div>
            </div>
            <span class="pill pill-emerald">Strict Gate</span>
          </div>
          <div class="col-body">
            <div>
              <div class="states-row">
                <div id="tm-pend" class="state-chip" style="color:#cbd5e1;">pending</div>
                <div id="tm-prog" class="state-chip" style="color:#a6cbff; border-color:rgba(125,178,255,0.36);">in_progress</div>
                <div id="tm-comp" class="state-chip" style="color:#fde68a; border-color:rgba(252,211,77,0.36);">completed*</div>
              </div>
              <div style="font-size:11px; color:#fde68a; margin-top:7px;">
                *AI output stops at <code>completed</code> — cannot self-certify <code>verified</code>.
              </div>
            </div>

            <div id="tm-gate" class="gate-card">
              <div class="ico-box" style="background:rgba(110,231,183,0.18); border:1px solid rgba(110,231,183,0.44); width:36px; height:36px;">${svgIcon('shield', '#6ee7b7')}</div>
              <div>
                <div style="font-size:13.5px; font-weight:700; color:#6ee7b7;">Promotion Gate</div>
                <div style="font-size:11.8px; color:#cbd5e1; margin-top:2px;">Requires command <code>exit == 0</code> in worktree OR human manual sign-off.</div>
              </div>
            </div>

            <div class="outcome-grid">
              <div id="tm-ver" class="subcard" style="border-color:rgba(110,231,183,0.40); background:rgba(12,44,34,0.42);">
                <h3><span>verified ✓</span><span class="pill pill-emerald">Done</span></h3>
                <p>Appends Checkpoint: <code>touchedFiles</code>, <code>qaVerdict</code>, exit status &amp; <code>nextHandoff</code>.</p>
              </div>
              <div id="tm-blk" class="subcard" style="border-color:rgba(253,164,175,0.40); background:rgba(68,16,26,0.28);">
                <h3><span style="color:#fda4af;">blocked</span></h3>
                <p style="color:#fecdd3;">Check failed; kept unverified for Resume.</p>
              </div>
            </div>
          </div>
        </section>
      </div>
    </div>
  </div>
  <script>
    ${WIRE_RUNTIME_JS}
    function alignOffset(srcId, targetId) {
      const s = document.getElementById(srcId).getBoundingClientRect();
      const t = document.getElementById(targetId).getBoundingClientRect();
      const cx = s.left + s.width / 2;
      return Math.min(0.88, Math.max(0.12, (cx - t.left) / t.width));
    }

    window.__wireAll = function() {
      wireDiagram('tm-svg', [
        // Top unbroken Continuity Bridge spanning above both disruptions
        { from: 'tm-s1', fromSide: 'right', fromOffset: 0.42, to: 'tm-vault', toSide: 'left', toOffset: 0.42, route: 'straight', color: 'sapphire', label: 'saves checkpoint' },
        { from: 'tm-vault', fromSide: 'right', fromOffset: 0.42, to: 'tm-s2', toSide: 'left', toOffset: 0.42, route: 'straight', color: 'amber', label: 'restores context' },

        // Connect Top Vault directly down into Col 2
        { from: 'tm-vault', fromSide: 'bottom', to: 'tm-col2', toSide: 'top', route: 'straight', color: 'emerald' },

        // Bottom column flows
        { from: 'tm-col1', fromSide: 'right', to: 'tm-col2', toSide: 'left', route: 'straight', color: 'sapphire', label: 'sync' },
        { from: 'tm-col2', fromSide: 'right', to: 'tm-col3', toSide: 'left', route: 'straight', color: 'emerald', label: 'verify' },

        // Inside Col 2
        { from: 'tm-goals', fromSide: 'bottom', to: 'tm-md', toSide: 'top', route: 'straight', color: 'amber', label: 'auto-sync', dot: false },

        // Inside Col 3 (dead-straight vertical drop lines)
        { from: 'tm-pend', fromSide: 'right', to: 'tm-prog', toSide: 'left', route: 'straight', color: 'slate', dot: false },
        { from: 'tm-prog', fromSide: 'right', to: 'tm-comp', toSide: 'left', route: 'straight', color: 'sapphire', dot: false },
        { from: 'tm-comp', fromSide: 'bottom', to: 'tm-gate', toSide: 'top', toOffset: alignOffset('tm-comp', 'tm-gate'), route: 'straight', color: 'amber', dot: false },
        { from: 'tm-gate', fromSide: 'bottom', fromOffset: alignOffset('tm-ver', 'tm-gate'), to: 'tm-ver', toSide: 'top', route: 'straight', color: 'emerald', label: 'Pass', dot: false },
        { from: 'tm-gate', fromSide: 'bottom', fromOffset: alignOffset('tm-blk', 'tm-gate'), to: 'tm-blk', toSide: 'top', route: 'straight', color: 'rose', dashed: true, label: 'Fail', dot: false },
      ]);
    };
  </script>
</body>
</html>`;
}

function renderMemoryHtml(fontsCss) {
  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8" />
<style>
  ${baseCss(fontsCss, 1400, 940)}
  .top-flow {
    display: grid;
    grid-template-columns: 230px 236px 218px 136px 218px;
    justify-content: space-between;
    align-items: center;
    margin-bottom: 34px;
    padding: 0 6px;
  }
  .stack-col {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .chip-node {
    padding: 7px 11px;
    border-radius: 9px;
    background: rgba(20, 26, 39, 0.95);
    border: 1px solid rgba(148, 163, 184, 0.22);
    display: flex;
    align-items: center;
    gap: 8px;
    font-family: 'BrandMono', monospace;
    font-size: 11px;
    font-weight: 600;
    color: #e2e8f0;
  }
  .dot { width: 8px; height: 8px; border-radius: 999px; flex-shrink: 0; }
  .mid-vault {
    padding: 15px 16px;
    border-color: rgba(196, 181, 253, 0.48);
    background: linear-gradient(135deg, rgba(38, 26, 68, 0.56), rgba(15, 19, 28, 0.96));
    text-align: center;
  }
  .rrf-box {
    padding: 14px 12px;
    border-color: rgba(110, 231, 183, 0.48);
    background: linear-gradient(135deg, rgba(16, 62, 48, 0.46), rgba(15, 19, 28, 0.96));
    text-align: center;
  }
  .growth-box {
    padding: 14px 15px;
    border-color: rgba(110, 231, 183, 0.40);
    background: linear-gradient(135deg, rgba(14, 34, 38, 0.58), rgba(15, 19, 28, 0.96));
  }
  .cols {
    display: grid;
    grid-template-columns: 348px 418px 414px;
    gap: 74px;
    flex: 1;
    align-items: stretch;
  }
  .col {
    padding: 16px 18px;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    gap: 14px;
  }
  .col-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding-bottom: 8px;
    border-bottom: 1px solid rgba(148, 163, 184, 0.14);
  }
  .col-tag {
    font-family: 'BrandMono', monospace;
    font-size: 10px;
    font-weight: 700;
    letter-spacing: 0.1em;
    color: #8695ad;
    text-transform: uppercase;
  }
  .col-title {
    font-size: 16px;
    font-weight: 700;
    color: #f8fafc;
    margin-top: 2px;
  }
  .col-body {
    flex: 1;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    gap: 12px;
  }
  .two-mini {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 10px;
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
      <div class="header-pill">100% Local JSON · Optional Ollama Embeddings · Agent Write-Protected</div>
    </header>

    <div class="diagram-area">
      <svg id="mem-svg" class="connector-layer"></svg>

      <!-- Top Signal Flow Strip -->
      <div class="top-flow" data-check-overlap="true">
        <div class="stack-col">
          <div id="ms-1" class="chip-node" data-text-card="true" style="border-color:rgba(252,211,77,0.34);"><span class="dot" style="background:#fcd34d;"></span>/remember Direct Teach</div>
          <div id="ms-2" class="chip-node" data-text-card="true" style="border-color:rgba(196,181,253,0.34);"><span class="dot" style="background:#c4b5fd;"></span>N+1 Mentor Feedback</div>
          <div id="ms-3" class="chip-node" data-text-card="true" style="border-color:rgba(110,231,183,0.34);"><span class="dot" style="background:#6ee7b7;"></span>QA &amp; Verify Failures</div>
          <div id="ms-4" class="chip-node" data-text-card="true" style="border-color:rgba(125,178,255,0.34);"><span class="dot" style="background:#7db2ff;"></span>Post-Run Reflection</div>
        </div>

        <div id="ms-vault" class="card mid-vault" data-text-card="true">
          <div style="display:flex; justify-content:center; margin-bottom:6px;">
            <div class="ico-box" style="background:rgba(196,181,253,0.18); border:1px solid rgba(196,181,253,0.44); width:36px; height:36px;">${svgIcon('memory', '#ddd6fe')}</div>
          </div>
          <div style="font-size:14.5px; font-weight:700; color:#f8fafc;">Dedup &amp; Local Vault</div>
          <div style="font-size:11.5px; color:#ddd6fe; margin-top:3px;">Jaccard ≥ 0.6 · max <code>2,000</code></div>
          <div style="margin-top:7px;"><span class="pill pill-amethyst">.agent-hq/memory/</span></div>
        </div>

        <div class="stack-col">
          <div id="mr-1" class="chip-node" data-text-card="true" style="border-color:rgba(252,211,77,0.34);"><span class="dot" style="background:#fcd34d;"></span>Pinned First ★</div>
          <div id="mr-2" class="chip-node" data-text-card="true" style="border-color:rgba(125,178,255,0.34);"><span class="dot" style="background:#7db2ff;"></span>BM25 Keyword Match</div>
          <div id="mr-3" class="chip-node" data-text-card="true" style="border-color:rgba(196,181,253,0.34);"><span class="dot" style="background:#c4b5fd;"></span>Ollama Semantic Cosine</div>
        </div>

        <div id="ms-rrf" class="card rrf-box" data-text-card="true">
          <div style="font-family:'BrandMono', monospace; font-size:16px; font-weight:700; color:#6ee7b7;">RRF</div>
          <div style="font-family:'BrandMono', monospace; font-size:11px; color:#a7f3d0; margin-top:2px;">k = 60</div>
          <div style="font-size:10.5px; color:#9eaabf; margin-top:4px;">Rank Fusion + Token Cap</div>
        </div>

        <div id="ms-growth" class="card growth-box" data-text-card="true">
          <div style="display:flex; align-items:center; justify-content:space-between; margin-bottom:6px;">
            <span style="font-size:13.5px; font-weight:700; color:#6ee7b7;">Growth Mastery</span>
            <span class="pill pill-emerald">Expert ★</span>
          </div>
          <div style="font-family:'BrandMono', monospace; font-size:10.5px; color:#cbd5e1; line-height:1.55;">
            Newcomer → Learning → Practiced → Skilled → Expert
          </div>
          <div style="font-size:11px; color:#9eaabf; margin-top:4px;">Focus tags + 8-week XP chart</div>
        </div>
      </div>

      <!-- Bottom 3 Architecture Columns -->
      <div class="cols" data-check-overlap="true">
        <section id="mc-1" class="card col" data-text-card="true">
          <div class="col-head">
            <div>
              <div class="col-tag">01 · Write Path</div>
              <div class="col-title">4 Learning Sources</div>
            </div>
            <span class="pill pill-amber">Capture</span>
          </div>
          <div class="col-body">
            <div class="subcard">
              <h3><span>Direct Human Teaching</span><span class="pill pill-amber">/remember</span></h3>
              <p>Team-wide rules or per-agent <code>/remember @Agent Rule</code> plus the Agent Memory Teach form.</p>
            </div>
            <div class="subcard">
              <h3><span>N+1 Mentor Revisions</span><span class="pill pill-amethyst">Mentor</span></h3>
              <p>Senior guidance requested during junior review turns automatically writes scoped project lessons.</p>
            </div>
            <div class="subcard">
              <h3><span>Sentinel QA &amp; Reflections</span><span class="pill pill-sapphire">≤ 6 / run</span></h3>
              <p>Rejections, verify failures, and post-run reflections distill reusable rules by learning mode.</p>
            </div>
          </div>
        </section>

        <section id="mc-2" class="card col" data-text-card="true">
          <div class="col-head">
            <div>
              <div class="col-tag">02 · Deduplicate &amp; Vault</div>
              <div class="col-title">Jaccard Filter &amp; Disk Store</div>
            </div>
            <span class="pill pill-amethyst">.agent-hq/memory/</span>
          </div>
          <div class="col-body">
            <div id="m-jac" class="subcard" style="border-color:rgba(196,181,253,0.40); background:rgba(34,24,58,0.45);">
              <h3><span>Jaccard Similarity ≥ 0.6</span><span class="pill pill-amethyst">Filter</span></h3>
              <p>Prevents near-duplicate bloat: matches reinforce count; novel items insert safely.</p>
            </div>
            <div class="two-mini">
              <div id="m-reinf" class="subcard" style="padding:9px 10px; border-color:rgba(110,231,183,0.34);">
                <h3 style="font-size:12px; color:#6ee7b7; margin-bottom:2px;">Match → Reinforce</h3>
                <p style="font-size:11px;">Increments counter &amp; updates timestamp.</p>
              </div>
              <div id="m-ins" class="subcard" style="padding:9px 10px; border-color:rgba(125,178,255,0.34);">
                <h3 style="font-size:12px; color:#a6cbff; margin-bottom:2px;">Novel → Insert</h3>
                <p style="font-size:11px;">Sanitized entry; write-protected from agents.</p>
              </div>
            </div>
            <div id="m-json" class="subcard">
              <h3><span>lessons.json · Git-Friendly</span><span class="pill pill-sapphire">Atomic</span></h3>
              <p>Plain JSON rules + Modular Pack provenance alongside optional <code>.gitignore</code>d <code>embeddings.json</code> (batched 32).</p>
            </div>
          </div>
        </section>

        <section id="mc-3" class="card col" data-text-card="true">
          <div class="col-head">
            <div>
              <div class="col-tag">03 · Read Path</div>
              <div class="col-title">Hybrid Recall &amp; Prompting</div>
            </div>
            <span class="pill pill-emerald">RRF + Usage</span>
          </div>
          <div class="col-body">
            <div id="m-rec" class="subcard">
              <h3><span>Pinned + BM25 + Ollama Cosine</span><span class="pill pill-sapphire">3 Signals</span></h3>
              <p>Pinned lessons lead; BM25 stemmed keywords + <code>nomic-embed-text</code> cosine (with <code>standsOut</code> filter) score candidates.</p>
            </div>
            <div id="m-fus" class="subcard" style="border-color:rgba(110,231,183,0.42); background:rgba(12,44,34,0.44);">
              <h3><span>Reciprocal Rank Fusion + Budget</span><span class="pill pill-emerald">RRF (k=60)</span></h3>
              <p>Merges keyword and semantic rankings inside a strict prompt token budget and tracks lesson uses.</p>
            </div>
            <div id="m-grw" class="subcard">
              <h3><span>Insights → Growth Telemetry</span><span class="pill pill-emerald">XP Track</span></h3>
              <p>Aggregates lesson confirmations, prompt uses, pins, and tasks into focus tags and level progression.</p>
            </div>
          </div>
        </section>
      </div>
    </div>
  </div>
  <script>
    ${WIRE_RUNTIME_JS}
    window.__wireAll = function() {
      const srcRight = document.getElementById('ms-1').getBoundingClientRect().right;
      const vRect = document.getElementById('ms-vault').getBoundingClientRect();
      const rRect = document.getElementById('mr-1').getBoundingClientRect();
      const rrfRect = document.getElementById('ms-rrf').getBoundingClientRect();
      const root = document.getElementById('mem-svg').getBoundingClientRect();

      const busX1 = Math.round(((srcRight - root.left) + (vRect.left - root.left)) / 2);
      const busX2 = Math.round(((vRect.right - root.left) + (rRect.left - root.left)) / 2);
      const busX3 = Math.round(((rRect.right - root.left) + (rrfRect.left - root.left)) / 2);

      wireDiagram('mem-svg', [
        // Left 4 sources -> Vault collector bus
        { from: 'ms-1', fromSide: 'right', to: 'ms-vault', toSide: 'left', toOffset: 0.25, route: 'h-bus', busX: busX1, color: 'amber' },
        { from: 'ms-2', fromSide: 'right', to: 'ms-vault', toSide: 'left', toOffset: 0.42, route: 'h-bus', busX: busX1, color: 'amethyst' },
        { from: 'ms-3', fromSide: 'right', to: 'ms-vault', toSide: 'left', toOffset: 0.58, route: 'h-bus', busX: busX1, color: 'emerald' },
        { from: 'ms-4', fromSide: 'right', to: 'ms-vault', toSide: 'left', toOffset: 0.75, route: 'h-bus', busX: busX1, color: 'sapphire' },

        // Vault -> 3 Recall lanes splitter bus
        { from: 'ms-vault', fromSide: 'right', fromOffset: 0.30, to: 'mr-1', toSide: 'left', route: 'h-bus', busX: busX2, color: 'amber' },
        { from: 'ms-vault', fromSide: 'right', fromOffset: 0.50, to: 'mr-2', toSide: 'left', route: 'straight', color: 'sapphire' },
        { from: 'ms-vault', fromSide: 'right', fromOffset: 0.70, to: 'mr-3', toSide: 'left', route: 'h-bus', busX: busX2, color: 'amethyst' },

        // 3 Recall lanes -> RRF collector bus
        { from: 'mr-1', fromSide: 'right', to: 'ms-rrf', toSide: 'left', toOffset: 0.28, route: 'h-bus', busX: busX3, color: 'amber' },
        { from: 'mr-2', fromSide: 'right', to: 'ms-rrf', toSide: 'left', toOffset: 0.50, route: 'straight', color: 'sapphire' },
        { from: 'mr-3', fromSide: 'right', to: 'ms-rrf', toSide: 'left', toOffset: 0.72, route: 'h-bus', busX: busX3, color: 'amethyst' },

        // RRF -> Growth Mastery
        { from: 'ms-rrf', fromSide: 'right', to: 'ms-growth', toSide: 'left', route: 'straight', color: 'emerald' },

        // Link top Vault cleanly straight down into Col 2 (zero horizontal jog)
        { from: 'ms-vault', fromSide: 'bottom', fromOffset: 0.74, to: 'mc-2', toSide: 'top', route: 'straight', color: 'amethyst' },

        // Bottom 3 columns
        { from: 'mc-1', fromSide: 'right', to: 'mc-2', toSide: 'left', route: 'straight', color: 'amethyst', label: 'dedup' },
        { from: 'mc-2', fromSide: 'right', to: 'mc-3', toSide: 'left', route: 'straight', color: 'emerald', label: 'recall' },

        // Inside Col 2 & Col 3
        { from: 'm-jac', fromSide: 'bottom', fromOffset: 0.25, to: 'm-reinf', toSide: 'top', route: 'straight', color: 'emerald', dot: false },
        { from: 'm-jac', fromSide: 'bottom', fromOffset: 0.75, to: 'm-ins', toSide: 'top', route: 'straight', color: 'sapphire', dot: false },
        { from: 'm-reinf', fromSide: 'bottom', to: 'm-json', toSide: 'top', toOffset: 0.25, route: 'straight', color: 'emerald', dot: false },
        { from: 'm-ins', fromSide: 'bottom', to: 'm-json', toSide: 'top', toOffset: 0.75, route: 'straight', color: 'sapphire', dot: false },

        { from: 'm-rec', fromSide: 'bottom', to: 'm-fus', toSide: 'top', route: 'straight', color: 'emerald', dot: false },
        { from: 'm-fus', fromSide: 'bottom', to: 'm-grw', toSide: 'top', route: 'straight', color: 'emerald', dot: false },
      ]);
    };
  </script>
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
        issues.push(`Card clipped vertically ("${el.innerText.slice(0, 35)}..."): scrollH=${el.scrollHeight}, clientH=${el.clientHeight}`);
      }
      if (el.scrollWidth > el.clientWidth + 2) {
        issues.push(`Card clipped horizontally ("${el.innerText.slice(0, 35)}..."): scrollW=${el.scrollWidth}, clientW=${el.clientWidth}`);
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
          const ox = Math.min(a.right, b.right) - Math.max(a.left, b.left);
          const oy = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
          if (ox > 1 && oy > 1) {
            issues.push(`Sibling overlap between "${boxes[i].text}" and "${boxes[j].text}"`);
          }
        }
      }
    }
    // Programmatic SVG label-pill containment & edge-to-card clearance audit
    const pillGroups = [...document.querySelectorAll('[data-pill-group="true"]')];
    const cardEls = [...document.querySelectorAll('.card, .subcard, .chip-node, .disruption, .state-chip, .gate-card')].map((el) => ({
      el,
      id: el.id || el.innerText.slice(0, 24),
      rect: el.getBoundingClientRect(),
    }));
    const edgeByLabel = new Map((window.__wiredEdges || []).filter((e) => e.label).map((e) => [e.label, e]));
    for (const g of pillGroups) {
      const rEl = g.querySelector('rect');
      const tEl = g.querySelector('text');
      if (!rEl || !tEl) continue;
      const rr = rEl.getBoundingClientRect();
      const tr = tEl.getBoundingClientRect();
      if (tr.left < rr.left + 4 || tr.right > rr.right - 4) {
        issues.push(`SVG pill text padding tight/clipped: "${tEl.textContent}"`);
      }
      const edgeMeta = edgeByLabel.get(g.getAttribute('data-edge-label'));
      const fromEl = edgeMeta ? document.getElementById(edgeMeta.fromId) : null;
      const toEl = edgeMeta ? document.getElementById(edgeMeta.toId) : null;
      for (const c of cardEls) {
        // Skip outer column wrapper if it cleanly encloses both endpoints of this internal edge
        if (fromEl && toEl && c.el.contains(fromEl) && c.el.contains(toEl)) continue;
        const ox = Math.min(rr.right, c.rect.right) - Math.max(rr.left, c.rect.left);
        const oy = Math.min(rr.bottom, c.rect.bottom) - Math.max(rr.top, c.rect.top);
        if (ox > 2 && oy > 2) {
          issues.push(`SVG label pill "${tEl.textContent}" overlaps card "${c.id}"`);
        }
      }
    }
    // Verify wired endpoints land cleanly on card borders
    for (const edge of window.__wiredEdges || []) {
      const [sx, sy] = edge.start;
      const [tx, ty] = edge.exactTarget;
      const f = edge.fromRect;
      const t = edge.toRect;
      const startOnBorder = Math.abs(sx - f.left) <= 2 || Math.abs(sx - f.right) <= 2 || Math.abs(sy - f.top) <= 2 || Math.abs(sy - f.bottom) <= 2;
      const endOnBorder = Math.abs(tx - t.left) <= 2 || Math.abs(tx - t.right) <= 2 || Math.abs(ty - t.top) <= 2 || Math.abs(ty - t.bottom) <= 2;
      if (!startOnBorder) issues.push(`Edge ${edge.id} start not on border: (${sx},${sy})`);
      if (!endOnBorder) issues.push(`Edge ${edge.id} target not on border: (${tx},${ty})`);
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
    { file: 'concept-command-center.png', width: 1400, height: 840, html: renderConceptHtml(fontsCss) },
    { file: 'how-a-run-works.png', width: 1400, height: 880, html: renderRunPipelineHtml(fontsCss) },
    { file: 'persistent-task-manager.png', width: 1400, height: 940, html: renderTaskManagerHtml(fontsCss) },
    { file: 'agent-memory.png', width: 1400, height: 940, html: renderMemoryHtml(fontsCss) },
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
        deviceScaleFactor: 2,
      });
      const page = await context.newPage();
      await page.setContent(spec.html, { waitUntil: 'load' });
      await page.evaluate(async () => {
        await document.fonts.ready;
        window.__wireAll();
      });
      await auditLayout(page, spec.file, spec.width, spec.height);
      const outPath = path.join(OUT_DIR, spec.file);
      await page.screenshot({ path: outPath, type: 'png' });
      const sizeKb = (fs.statSync(outPath).size / 1024).toFixed(1);
      console.log(`Rendered ${spec.file} (${spec.width * 2}x${spec.height * 2}, ${sizeKb} KB)`);
      await context.close();
    }
  } finally {
    await browser.close();
  }
}

await main();
