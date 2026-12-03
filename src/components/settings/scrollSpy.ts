export interface ScrollSectionMetric {
  id: string;
  /** Offset relative to the top of the scrollable content (in px). */
  top: number;
  height: number;
}

export interface ScrollSpyGeometry {
  scrollTop: number;
  clientHeight: number;
  scrollHeight: number;
  sections: ScrollSectionMetric[];
  topOffset?: number;
}

export interface ScrollSpyRange {
  maxScroll: number;
  topOffset: number;
  tailStart: number;
  tailSpan: number;
  startY: number;
  endY: number;
  needsTailInterpolation: boolean;
}

export function computeScrollSpyRange(geometry: Omit<ScrollSpyGeometry, 'scrollTop'>): ScrollSpyRange {
  const topOffset = geometry.topOffset ?? 48;
  const maxScroll = Math.max(0, geometry.scrollHeight - geometry.clientHeight);
  const lastTop = geometry.sections.length ? geometry.sections[geometry.sections.length - 1].top : 0;
  const needsTailInterpolation = maxScroll > 1 && lastTop > maxScroll + topOffset;

  if (needsTailInterpolation) {
    const tailSpan = Math.min(maxScroll, Math.max(240, geometry.clientHeight * 0.72));
    const tailStart = maxScroll - tailSpan;
    const startY = tailStart + topOffset;
    const endY = lastTop + 2;
    return { maxScroll, topOffset, tailStart, tailSpan, startY, endY, needsTailInterpolation };
  }

  const startY = maxScroll + topOffset;
  return {
    maxScroll,
    topOffset,
    tailStart: maxScroll,
    tailSpan: 0,
    startY,
    endY: startY,
    needsTailInterpolation,
  };
}

export function computeActiveSection(geometry: ScrollSpyGeometry): string | null {
  const { sections } = geometry;
  if (!sections.length) return null;

  const range = computeScrollSpyRange(geometry);
  if (range.maxScroll <= 1) return sections[0].id;

  let readingY: number;
  if (!range.needsTailInterpolation || geometry.scrollTop <= range.tailStart) {
    readingY = geometry.scrollTop + range.topOffset;
  } else {
    const t = Math.min(1, Math.max(0, (geometry.scrollTop - range.tailStart) / range.tailSpan));
    readingY = range.startY + t * (range.endY - range.startY);
  }

  let current = sections[0].id;
  for (const sec of sections) {
    if (sec.top <= readingY) {
      current = sec.id;
    }
  }
  return current;
}

export function computeScrollTargetForSection(
  id: string,
  geometry: Omit<ScrollSpyGeometry, 'scrollTop'>,
): number | null {
  const idx = geometry.sections.findIndex((s) => s.id === id);
  if (idx === -1) return null;

  const range = computeScrollSpyRange(geometry);
  const sec = geometry.sections[idx];

  if (!range.needsTailInterpolation || sec.top <= range.startY) {
    return Math.min(range.maxScroll, Math.max(0, Math.round(sec.top - 16)));
  }

  if (idx === geometry.sections.length - 1) {
    return Math.round(range.maxScroll);
  }

  const nextSec = geometry.sections[idx + 1];
  const desiredY = sec.top + Math.min(24, Math.max(2, (nextSec.top - sec.top) * 0.3));
  const denom = range.endY - range.startY;
  const t = denom > 0 ? Math.min(1, Math.max(0, (desiredY - range.startY) / denom)) : 1;
  return Math.min(range.maxScroll, Math.max(0, Math.round(range.tailStart + t * range.tailSpan)));
}
