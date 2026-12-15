import type { Facing, Rect, Seat } from './officePlan';

export const BUBBLE_MAX_W = 164;
export const BUBBLE_MIN_W = 76;
export const BUBBLE_GAP = 10;
export const PLAN_PAD = 12;
export const MAX_EXPANDED_BUBBLES = 12;

export interface BubbleCandidate {
  id: string;
  selected?: boolean;
  busy?: boolean;
  timestamp?: number;
  order?: number;
}

/**
 * Limits concurrent expanded speech bubbles to `maxExpanded` (default 12), prioritizing
 * selected agents, actively working agents, and most recent speakers.
 */
export function partitionSpeakingBubbles<T extends BubbleCandidate>(
  candidates: T[],
  maxExpanded = MAX_EXPANDED_BUBBLES,
): { expanded: T[]; overflow: T[] } {
  const cap = Math.max(0, maxExpanded);
  if (candidates.length <= cap) {
    return { expanded: [...candidates], overflow: [] };
  }
  const ranked = [...candidates].sort(
    (a, b) =>
      Number(Boolean(b.selected)) - Number(Boolean(a.selected))
      || Number(Boolean(b.busy)) - Number(Boolean(a.busy))
      || (b.timestamp ?? 0) - (a.timestamp ?? 0)
      || (a.order ?? 0) - (b.order ?? 0)
      || a.id.localeCompare(b.id),
  );
  return {
    expanded: ranked.slice(0, cap),
    overflow: ranked.slice(cap),
  };
}

export type OfficeRect = Rect;

export interface BubbleInput {
  id: string;
  x: number;
  y: number;
  facing: Facing;
  w: number;
  h: number;
  roomRect?: OfficeRect;
  priority?: boolean;
}

export interface PlacedBubble {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  anchorX: number;
  anchorY: number;
  displaced: boolean;
}

export interface LeaderLine {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  visible: boolean;
}

function clamp(n: number, min: number, max: number): number {
  return max <= min ? min : Math.min(max, Math.max(min, n));
}

function rectsOverlap(a: OfficeRect, b: OfficeRect, gap = 0): boolean {
  return a.x < b.x + b.w + gap && a.x + a.w + gap > b.x && a.y < b.y + b.h + gap && a.y + a.h + gap > b.y;
}

/** Conservative initial dimension estimate before real DOM offsetWidth/offsetHeight is measured. */
export function estimateBubbleSize(text: string, fontScale = 1): { w: number; h: number } {
  const len = text.trim().length;
  const w = Math.round(Math.min(BUBBLE_MAX_W, Math.max(BUBBLE_MIN_W, len * 6.6 * fontScale + 26)));
  const charsPerLine = Math.max(10, Math.floor((w - 22) / (6.4 * fontScale)));
  const lines = len > charsPerLine ? 2 : 1;
  const h = Math.round(lines * 15 * fontScale + 22);
  return { w, h };
}

/** Computes horizontal truncation caps for agent name pills so same-row neighbors never collide. */
export function computePillMaxWidths(seats: Map<string, Seat>): Map<string, number> {
  const entries = [...seats.entries()];
  const out = new Map<string, number>();
  for (const [id, seat] of entries) {
    let minDx = Infinity;
    for (const [otherId, otherSeat] of entries) {
      if (otherId === id) continue;
      if (Math.abs(otherSeat.slot.y - seat.slot.y) < 36) {
        minDx = Math.min(minDx, Math.abs(otherSeat.slot.x - seat.slot.x));
      }
    }
    const maxW = Number.isFinite(minDx) ? Math.min(112, Math.max(66, Math.floor(minDx - 10))) : 112;
    out.set(id, maxW);
  }
  return out;
}

/** Builds bounding obstacles for all seated agent avatars and name pills. */
export function buildAgentObstacles(seats: Map<string, Seat>, pillMaxWidths: Map<string, number>): OfficeRect[] {
  const out: OfficeRect[] = [];
  for (const [id, seat] of seats.entries()) {
    const { x, y, facing } = seat.slot;
    out.push({ x: x - 17, y: y - 17, w: 34, h: 34 });
    const pillW = Math.min(86, pillMaxWidths.get(id) ?? 86);
    out.push({
      x: x - pillW / 2,
      y: facing === 'up' ? y + 19 : y - 37,
      w: pillW,
      h: 18,
    });
  }
  return out;
}

/**
 * Places speech bubbles across the floor plan without pairwise overlap while keeping each
 * bubble as close as possible to its owner and clear of avatars, name pills, and room labels.
 */
export function layoutOfficeBubbles(
  inputs: BubbleInput[],
  opts: {
    planW: number;
    planH: number;
    agentObstacles?: OfficeRect[];
    signObstacles?: OfficeRect[];
    gap?: number;
    pad?: number;
  },
): Map<string, PlacedBubble> {
  const result = new Map<string, PlacedBubble>();
  if (inputs.length === 0) return result;

  const gap = opts.gap ?? BUBBLE_GAP;
  const pad = opts.pad ?? PLAN_PAD;
  const agentObstacles = opts.agentObstacles ?? [];
  const signObstacles = opts.signObstacles ?? [];

  const ordered = [...inputs].sort(
    (a, b) =>
      Number(Boolean(b.priority)) - Number(Boolean(a.priority))
      || a.y - b.y
      || a.x - b.x
      || a.id.localeCompare(b.id),
  );

  // Precompute subtle horizontal spread bias when adjacent speakers share a horizontal band.
  const shiftBias = new Map<string, number>();
  for (const item of ordered) {
    let hasRight = false;
    let hasLeft = false;
    for (const other of ordered) {
      if (other.id === item.id) continue;
      if (Math.abs(other.y - item.y) < 90 && Math.abs(other.x - item.x) < BUBBLE_MAX_W + gap + 20) {
        if (other.x > item.x + 8) hasRight = true;
        else if (other.x < item.x - 8) hasLeft = true;
      }
    }
    shiftBias.set(item.id, hasRight && !hasLeft ? -32 : hasLeft && !hasRight ? 32 : 0);
  }

  const placedRects: OfficeRect[] = [];
  const dxOffsets = [0, -28, 28, -56, 56, -88, 88, -124, 124, -168, 168];

  for (const item of ordered) {
    const w = Math.max(1, item.w);
    const h = Math.max(1, item.h);
    const minX = pad;
    const maxX = Math.max(pad, opts.planW - pad - w);
    const minY = pad;
    const maxY = Math.max(pad, opts.planH - pad - h);

    const clampX = (v: number) => Math.round(clamp(v, minX, maxX));
    const clampY = (v: number) => Math.round(clamp(v, minY, maxY));

    const aboveY = clampY(item.y - (item.facing === 'up' ? 22 : 40) - h);
    const belowY = clampY(item.y + (item.facing === 'up' ? 42 : 22));
    const prefShift = item.priority ? 0 : (shiftBias.get(item.id) ?? 0);
    const targetCx = item.x + prefShift;
    const homeCy = aboveY + h / 2;

    const ys = new Set<number>([
      aboveY,
      belowY,
      clampY(aboveY - (h + gap)),
      clampY(aboveY - 2 * (h + gap)),
      clampY(belowY + (h + gap)),
      clampY(aboveY - 3 * (h + gap)),
      clampY(belowY + 2 * (h + gap)),
    ]);
    const xs = new Set<number>(dxOffsets.map((dx) => clampX(item.x - w / 2 + dx)));

    for (const p of placedRects) {
      ys.add(clampY(p.y - gap - h));
      ys.add(clampY(p.y + p.h + gap));
      ys.add(clampY(p.y));
      xs.add(clampX(p.x - gap - w));
      xs.add(clampX(p.x + p.w + gap));
      xs.add(clampX(p.x));
    }

    const baseScoreOf = (cx: number, cy: number): number => {
      const candCx = cx + w / 2;
      const candCy = cy + h / 2;
      let score = Math.hypot((candCx - targetCx) * 0.9, (candCy - homeCy) * 1.25);
      if (item.facing === 'up' && cy >= item.y) score += 14;
      if (item.roomRect) {
        const r = item.roomRect;
        if (cx < r.x || cy < r.y || cx + w > r.x + r.w || cy + h > r.y + r.h) {
          score += 18;
        }
      }
      return score;
    };

    const scoreCandidate = (cand: OfficeRect, baseScore: number): number => {
      let score = baseScore;
      for (const obs of agentObstacles) {
        if (rectsOverlap(cand, obs, 2)) score += 140;
      }
      for (const sign of signObstacles) {
        if (rectsOverlap(cand, sign, 2)) score += 28;
      }
      return score;
    };

    let best: OfficeRect | null = null;
    let bestScore = Infinity;

    for (const cy of ys) {
      for (const cx of xs) {
        const base = baseScoreOf(cx, cy);
        if (base >= bestScore) continue;
        const cand: OfficeRect = { x: cx, y: cy, w, h };
        if (placedRects.some((p) => rectsOverlap(cand, p, gap))) continue;
        const s = scoreCandidate(cand, base);
        if (s < bestScore) {
          best = cand;
          bestScore = s;
        }
      }
    }

    // Guaranteed grid sweep if local slots are exhausted in a crowded room.
    if (!best) {
      for (const requiredGap of [gap, 0]) {
        for (let cy = minY; cy <= maxY; cy += 16) {
          for (let cx = minX; cx <= maxX; cx += 16) {
            const base = baseScoreOf(cx, cy);
            if (base >= bestScore) continue;
            const cand: OfficeRect = { x: cx, y: cy, w, h };
            if (placedRects.some((p) => rectsOverlap(cand, p, requiredGap))) continue;
            const s = scoreCandidate(cand, base);
            if (s < bestScore) {
              best = cand;
              bestScore = s;
            }
          }
        }
        if (best) break;
      }
    }

    const finalRect: OfficeRect = best ?? { x: clampX(item.x - w / 2), y: aboveY, w, h };
    placedRects.push(finalRect);

    const displaced =
      Math.hypot(finalRect.x + w / 2 - item.x, finalRect.y + h / 2 - homeCy) > 40;

    result.set(item.id, {
      id: item.id,
      x: finalRect.x,
      y: finalRect.y,
      w,
      h,
      anchorX: item.x,
      anchorY: item.y,
      displaced,
    });
  }

  return result;
}

/** Computes a crisp leader connector from an agent avatar's rim to its speech bubble edge. */
export function computeLeaderLine(b: PlacedBubble): LeaderLine {
  let x2: number;
  let y2: number;

  if (b.y + b.h <= b.anchorY) {
    x2 = clamp(b.anchorX, b.x + 12, b.x + b.w - 12);
    y2 = b.y + b.h;
  } else if (b.y >= b.anchorY) {
    x2 = clamp(b.anchorX, b.x + 12, b.x + b.w - 12);
    y2 = b.y;
  } else {
    x2 = b.anchorX < b.x + b.w / 2 ? b.x : b.x + b.w;
    y2 = clamp(b.anchorY, b.y + 8, b.y + b.h - 8);
  }

  const dx = x2 - b.anchorX;
  const dy = y2 - b.anchorY;
  const dist = Math.hypot(dx, dy);
  if (dist <= 22) {
    return { x1: b.anchorX, y1: b.anchorY, x2, y2, visible: false };
  }

  const x1 = b.anchorX + (dx / dist) * 18;
  const y1 = b.anchorY + (dy / dist) * 18;
  const visible = Math.hypot(x2 - x1, y2 - y1) > 4;
  return { x1, y1, x2, y2, visible };
}
