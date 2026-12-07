export type ThreeWayMergeResult =
  | { clean: true; merged: string }
  | { clean: false; conflicts: number; preview: string };

interface SplitText {
  lines: string[];
  eofNewline: boolean;
}

const MAX_DIFF_EDIT_DISTANCE = 3000;

function detectEol(base: string, ours: string, theirs: string): '\r\n' | '\n' {
  for (const text of [base, ours, theirs]) {
    const idx = text.indexOf('\n');
    if (idx !== -1) return idx > 0 && text[idx - 1] === '\r' ? '\r\n' : '\n';
  }
  return '\n';
}

function normalizeEol(text: string): string {
  return text.includes('\r\n') ? text.replace(/\r\n/g, '\n') : text;
}

function restoreEol(text: string, eol: '\r\n' | '\n'): string {
  return eol === '\r\n' ? text.replace(/\n/g, '\r\n') : text;
}

function splitLines(text: string): SplitText {
  if (text.length === 0) return { lines: [], eofNewline: false };
  const eofNewline = text.endsWith('\n');
  const body = eofNewline ? text.slice(0, -1) : text;
  return { lines: body.split('\n'), eofNewline };
}

function joinLines(lines: string[], eofNewline: boolean, eol: '\r\n' | '\n'): string {
  if (lines.length === 0) return '';
  return lines.join(eol) + (eofNewline ? eol : '');
}

function arraysEqual(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

/**
 * Computes a longest common subsequence of line index pairs `[aIdx, bIdx]` using
 * prefix/suffix trimming plus Myers' shortest-edit-script algorithm.
 */
function computeLcsMatches(a: string[], b: string[]): Array<[number, number]> {
  const n = a.length;
  const m = b.length;
  const matches: Array<[number, number]> = [];

  let p = 0;
  while (p < n && p < m && a[p] === b[p]) {
    matches.push([p, p]);
    p++;
  }

  let s = 0;
  while (s < n - p && s < m - p && a[n - 1 - s] === b[m - 1 - s]) {
    s++;
  }

  const N = n - p - s;
  const M = m - p - s;

  if (N > 0 && M > 0) {
    const maxD = Math.min(N + M, MAX_DIFF_EDIT_DISTANCE);
    const trace: Int32Array[] = [];
    let foundD = -1;

    let x0 = 0;
    let y0 = 0;
    while (x0 < N && y0 < M && a[p + x0] === b[p + y0]) {
      x0++;
      y0++;
    }
    trace.push(Int32Array.from([x0]));
    if (x0 === N && y0 === M) {
      foundD = 0;
    }

    for (let d = 1; d <= maxD && foundD < 0; d++) {
      const prev = trace[d - 1];
      const curr = new Int32Array(2 * d + 1);
      curr.fill(-1);
      for (let k = -d; k <= d; k += 2) {
        const downPrev = k < d ? prev[(k + 1) + (d - 1)] : -1;
        const canDown = downPrev >= 0 && downPrev - (k + 1) < M;
        const rightPrev = k > -d ? prev[(k - 1) + (d - 1)] : -1;
        const canRight = rightPrev >= 0 && rightPrev < N;
        if (!canDown && !canRight) continue;

        let x = canDown && (!canRight || downPrev >= rightPrev + 1) ? downPrev : rightPrev + 1;
        let y = x - k;
        while (x < N && y < M && a[p + x] === b[p + y]) {
          x++;
          y++;
        }
        curr[k + d] = x;
        if (x === N && y === M) {
          foundD = d;
          break;
        }
      }
      trace.push(curr);
    }

    if (foundD >= 0) {
      let x = N;
      let y = M;
      const midMatches: Array<[number, number]> = [];
      for (let step = foundD; step >= 1; step--) {
        const k = x - y;
        const prev = trace[step - 1];
        const downPrev = k < step ? prev[(k + 1) + (step - 1)] : -1;
        const canDown = downPrev >= 0 && downPrev - (k + 1) < M;
        const rightPrev = k > -step ? prev[(k - 1) + (step - 1)] : -1;
        const canRight = rightPrev >= 0 && rightPrev < N;

        let prevX: number;
        let prevY: number;
        let midX: number;
        let midY: number;
        if (canDown && (!canRight || downPrev >= rightPrev + 1)) {
          prevX = downPrev;
          prevY = downPrev - (k + 1);
          midX = prevX;
          midY = prevY + 1;
        } else {
          prevX = rightPrev;
          prevY = rightPrev - (k - 1);
          midX = prevX + 1;
          midY = prevY;
        }
        while (x > midX && y > midY) {
          x--;
          y--;
          midMatches.push([p + x, p + y]);
        }
        x = prevX;
        y = prevY;
      }
      while (x > 0 && y > 0) {
        x--;
        y--;
        midMatches.push([p + x, p + y]);
      }
      for (let i = midMatches.length - 1; i >= 0; i--) {
        matches.push(midMatches[i]);
      }
    }
  }

  for (let i = 0; i < s; i++) {
    matches.push([n - s + i, m - s + i]);
  }

  return matches;
}

/**
 * Deterministic zero-dependency line-level 3-way merge (diff3 semantics).
 * Non-overlapping edits merge cleanly, identical concurrent edits deduplicate,
 * and overlapping or abutting divergent edits report conflicts without silent loss.
 */
export function mergeThreeWay(base: string, ours: string, theirs: string): ThreeWayMergeResult {
  if (ours === theirs) return { clean: true, merged: ours };
  if (ours === base) return { clean: true, merged: theirs };
  if (theirs === base) return { clean: true, merged: ours };

  const eol = detectEol(base, ours, theirs);
  const baseNorm = normalizeEol(base);
  const oursNorm = normalizeEol(ours);
  const theirsNorm = normalizeEol(theirs);

  if (oursNorm === theirsNorm) return { clean: true, merged: restoreEol(oursNorm, eol) };
  if (oursNorm === baseNorm) return { clean: true, merged: restoreEol(theirsNorm, eol) };
  if (theirsNorm === baseNorm) return { clean: true, merged: restoreEol(oursNorm, eol) };

  const baseSplit = splitLines(baseNorm);
  const oursSplit = splitLines(oursNorm);
  const theirsSplit = splitLines(theirsNorm);

  const eofNewline =
    oursSplit.eofNewline === theirsSplit.eofNewline
      ? oursSplit.eofNewline
      : oursSplit.eofNewline === baseSplit.eofNewline
        ? theirsSplit.eofNewline
        : oursSplit.eofNewline;

  const baseLines = baseSplit.lines;
  const oursLines = oursSplit.lines;
  const theirsLines = theirsSplit.lines;

  const oursMap = new Map<number, number>(computeLcsMatches(baseLines, oursLines));
  const theirsMap = new Map<number, number>(computeLcsMatches(baseLines, theirsLines));

  const anchors: Array<[number, number, number]> = [];
  for (let bi = 0; bi < baseLines.length; bi++) {
    const oi = oursMap.get(bi);
    const ti = theirsMap.get(bi);
    if (oi !== undefined && ti !== undefined) {
      anchors.push([bi, oi, ti]);
    }
  }
  anchors.push([baseLines.length, oursLines.length, theirsLines.length]);

  const outLines: string[] = [];
  let conflicts = 0;
  let bPrev = -1;
  let oPrev = -1;
  let tPrev = -1;

  for (const [bNext, oNext, tNext] of anchors) {
    const baseSlice = baseLines.slice(bPrev + 1, bNext);
    const oursSlice = oursLines.slice(oPrev + 1, oNext);
    const theirsSlice = theirsLines.slice(tPrev + 1, tNext);

    if (oursSlice.length || theirsSlice.length || baseSlice.length) {
      if (arraysEqual(oursSlice, theirsSlice)) {
        outLines.push(...oursSlice);
      } else if (arraysEqual(oursSlice, baseSlice)) {
        outLines.push(...theirsSlice);
      } else if (arraysEqual(theirsSlice, baseSlice)) {
        outLines.push(...oursSlice);
      } else {
        let pre = 0;
        while (pre < oursSlice.length && pre < theirsSlice.length && oursSlice[pre] === theirsSlice[pre]) pre++;
        let suf = 0;
        while (
          suf < oursSlice.length - pre &&
          suf < theirsSlice.length - pre &&
          oursSlice[oursSlice.length - 1 - suf] === theirsSlice[theirsSlice.length - 1 - suf]
        ) {
          suf++;
        }
        if (pre > 0) outLines.push(...oursSlice.slice(0, pre));
        outLines.push('<<<<<<< ours');
        outLines.push(...oursSlice.slice(pre, oursSlice.length - suf));
        outLines.push('=======');
        outLines.push(...theirsSlice.slice(pre, theirsSlice.length - suf));
        outLines.push('>>>>>>> theirs');
        if (suf > 0) outLines.push(...oursSlice.slice(oursSlice.length - suf));
        conflicts++;
      }
    }

    if (bNext < baseLines.length) {
      outLines.push(baseLines[bNext]);
    }

    bPrev = bNext;
    oPrev = oNext;
    tPrev = tNext;
  }

  const text = joinLines(outLines, eofNewline, eol);
  if (conflicts > 0) {
    return { clean: false, conflicts, preview: text };
  }
  return { clean: true, merged: text };
}

/**
 * Sequentially 3-way merges any number of concurrent versions against a common base.
 */
export function mergeManyThreeWay(base: string, versions: string[]): ThreeWayMergeResult {
  if (versions.length === 0) return { clean: true, merged: base };
  if (versions.length === 1) return { clean: true, merged: versions[0] };
  let current = versions[0];
  for (let i = 1; i < versions.length; i++) {
    const next = mergeThreeWay(base, current, versions[i]);
    if (!next.clean) return next;
    current = next.merged;
  }
  return { clean: true, merged: current };
}
