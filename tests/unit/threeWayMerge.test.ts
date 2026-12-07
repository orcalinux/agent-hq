import { describe, expect, it } from 'vitest';
import { mergeManyThreeWay, mergeThreeWay } from '../../src/engine/threeWayMerge';

describe('mergeThreeWay', () => {
  it('handles trivial identity and single-sided changes', () => {
    const base = 'a\nb\nc\n';
    expect(mergeThreeWay(base, base, base)).toEqual({ clean: true, merged: base });
    expect(mergeThreeWay(base, 'A\nb\nc\n', base)).toEqual({ clean: true, merged: 'A\nb\nc\n' });
    expect(mergeThreeWay(base, base, 'a\nb\nC\n')).toEqual({ clean: true, merged: 'a\nb\nC\n' });
  });

  it('merges non-overlapping edits in different regions cleanly', () => {
    const base = [
      'export function alpha() {',
      '  return 1;',
      '}',
      '',
      'export function middle() {',
      '  return 2;',
      '}',
      '',
      'export function omega() {',
      '  return 3;',
      '}',
      '',
    ].join('\n');

    const ours = base.replace('return 1;', 'return 10;');
    const theirs = base.replace('return 3;', 'return 30;');

    const res = mergeThreeWay(base, ours, theirs);
    expect(res).toEqual({
      clean: true,
      merged: base.replace('return 1;', 'return 10;').replace('return 3;', 'return 30;'),
    });
  });

  it('merges insertions at top and bottom of a single-line base file cleanly', () => {
    const base = 'middle\n';
    const ours = 'header\nmiddle\n';
    const theirs = 'middle\nfooter\n';

    expect(mergeThreeWay(base, ours, theirs)).toEqual({
      clean: true,
      merged: 'header\nmiddle\nfooter\n',
    });
  });

  it('deduplicates identical concurrent edits cleanly', () => {
    const base = 'line1\nline2\nline3\nline4\nline5\n';
    const same = 'line1\nSHARED\nline3\nline4\nline5\n';
    expect(mergeThreeWay(base, same, same)).toEqual({ clean: true, merged: same });

    // Identical change in one region + independent non-overlapping changes in others
    const ours = 'TOP\nline2\nSHARED\nline4\nline5\n';
    const theirs = 'line1\nline2\nSHARED\nline4\nBOTTOM\n';
    expect(mergeThreeWay(base, ours, theirs)).toEqual({
      clean: true,
      merged: 'TOP\nline2\nSHARED\nline4\nBOTTOM\n',
    });
  });

  it('reports overlapping conflicting edits without silent data loss', () => {
    const base = 'const x = 1;\nconst y = 2;\nconst z = 3;\n';
    const ours = 'const x = 1;\nconst y = 20;\nconst z = 3;\n';
    const theirs = 'const x = 1;\nconst y = 99;\nconst z = 3;\n';

    const res = mergeThreeWay(base, ours, theirs);
    expect(res.clean).toBe(false);
    if (!res.clean) {
      expect(res.conflicts).toBe(1);
      expect(res.preview).toContain('<<<<<<< ours');
      expect(res.preview).toContain('const y = 20;');
      expect(res.preview).toContain('=======');
      expect(res.preview).toContain('const y = 99;');
      expect(res.preview).toContain('>>>>>>> theirs');
      expect(res.preview).toContain('const x = 1;');
      expect(res.preview).toContain('const z = 3;');
    }
  });

  it('counts multiple independent conflict regions accurately while keeping clean edits in preview', () => {
    const base = 'a\nb\nc\nd\ne\nf\ng\n';
    const ours = 'A_OURS\nb\nC_OURS\nd\ne\nF_OURS\ng\n';
    const theirs = 'A_THEIRS\nb\nc\nd\nE_THEIRS\nF_THEIRS\ng\n';

    const res = mergeThreeWay(base, ours, theirs);
    expect(res.clean).toBe(false);
    if (!res.clean) {
      expect(res.conflicts).toBe(2);
      expect(res.preview).toContain('C_OURS');
      expect(res.preview).toContain('A_OURS');
      expect(res.preview).toContain('A_THEIRS');
    }
  });

  it('treats divergent adjacent-line edits and same-spot insertions as conflicts', () => {
    const adjacent = mergeThreeWay('a\nb\n', 'A\nb\n', 'a\nB\n');
    expect(adjacent.clean).toBe(false);
    if (!adjacent.clean) expect(adjacent.conflicts).toBe(1);

    const sameInsert = mergeThreeWay('a\nb\n', 'a\nX\nb\n', 'a\nY\nb\n');
    expect(sameInsert.clean).toBe(false);
    if (!sameInsert.clean) expect(sameInsert.conflicts).toBe(1);
  });

  it('preserves CRLF vs LF line endings cleanly, including mixed LLM line endings', () => {
    const baseCrlf = 'one\r\ntwo\r\nthree\r\n';
    const oursCrlf = 'ONE\r\ntwo\r\nthree\r\n';
    const theirsCrlf = 'one\r\ntwo\r\nTHREE\r\n';
    const resCrlf = mergeThreeWay(baseCrlf, oursCrlf, theirsCrlf);
    expect(resCrlf).toEqual({ clean: true, merged: 'ONE\r\ntwo\r\nTHREE\r\n' });

    // Theirs normalized to LF, base is CRLF -> clean merge preserving base CRLF
    const theirsLf = 'one\ntwo\nTHREE\n';
    const resMixed = mergeThreeWay(baseCrlf, oursCrlf, theirsLf);
    expect(resMixed).toEqual({ clean: true, merged: 'ONE\r\ntwo\r\nTHREE\r\n' });

    // LF base stays LF
    const baseLf = 'one\ntwo\nthree\n';
    const resLf = mergeThreeWay(baseLf, 'ONE\ntwo\nthree\n', 'one\ntwo\nTHREE\n');
    expect(resLf).toEqual({ clean: true, merged: 'ONE\ntwo\nTHREE\n' });
  });

  it('preserves trailing newline semantics cleanly', () => {
    // No trailing newline preserved
    expect(mergeThreeWay('a\nb\nc', 'A\nb\nc', 'a\nb\nC')).toEqual({
      clean: true,
      merged: 'A\nb\nC',
    });

    // Trailing newline preserved
    expect(mergeThreeWay('a\nb\nc\n', 'A\nb\nc\n', 'a\nb\nC\n')).toEqual({
      clean: true,
      merged: 'A\nb\nC\n',
    });

    // One side adds trailing newline while the other edits line 1
    expect(mergeThreeWay('a\nb\nc', 'A\nb\nc', 'a\nb\nc\n')).toEqual({
      clean: true,
      merged: 'A\nb\nc\n',
    });

    // One side removes trailing newline while the other edits line 1
    expect(mergeThreeWay('a\nb\nc\n', 'A\nb\nc\n', 'a\nb\nc')).toEqual({
      clean: true,
      merged: 'A\nb\nc',
    });
  });

  it('handles empty/new files and deletions accurately', () => {
    // Identical new files deduplicate cleanly
    expect(mergeThreeWay('', 'export const x = 1;\n', 'export const x = 1;\n')).toEqual({
      clean: true,
      merged: 'export const x = 1;\n',
    });

    // Divergent new files conflict cleanly
    const divergentNew = mergeThreeWay('', 'export const x = 1;\n', 'export const x = 2;\n');
    expect(divergentNew.clean).toBe(false);
    if (!divergentNew.clean) expect(divergentNew.conflicts).toBe(1);

    // One side deletes file, other untouched -> deletion wins
    expect(mergeThreeWay('a\nb\n', '', 'a\nb\n')).toEqual({ clean: true, merged: '' });

    // One side deletes file, other modifies -> conflict
    const deleteVsEdit = mergeThreeWay('a\nb\nc\n', '', 'a\nB\nc\n');
    expect(deleteVsEdit.clean).toBe(false);

    // Non-overlapping line deletions on different regions merge cleanly
    expect(mergeThreeWay('a\nb\nc\nd\n', 'b\nc\nd\n', 'a\nb\nc\n')).toEqual({
      clean: true,
      merged: 'b\nc\n',
    });

    // Delete a line in middle while other side appends at end
    expect(mergeThreeWay('a\nb\nc\n', 'a\nc\n', 'a\nb\nc\nd\n')).toEqual({
      clean: true,
      merged: 'a\nc\nd\n',
    });

    // Delete vs edit of the same line conflicts
    const lineDelVsEdit = mergeThreeWay('a\nb\nc\n', 'a\nc\n', 'a\nB\nc\n');
    expect(lineDelVsEdit.clean).toBe(false);
  });
});

describe('mergeManyThreeWay', () => {
  it('handles zero, one, and many concurrent non-overlapping versions', () => {
    const base = 'l1\nl2\nl3\nl4\nl5\nl6\nl7\n';
    expect(mergeManyThreeWay(base, [])).toEqual({ clean: true, merged: base });
    expect(mergeManyThreeWay(base, ['L1\nl2\nl3\nl4\nl5\nl6\nl7\n'])).toEqual({
      clean: true,
      merged: 'L1\nl2\nl3\nl4\nl5\nl6\nl7\n',
    });

    const v1 = base.replace('l1', 'L1');
    const v2 = base.replace('l3', 'L3');
    const v3 = base.replace('l5', 'L5');
    const v4 = base.replace('l7', 'L7');

    expect(mergeManyThreeWay(base, [v1, v2, v3, v4])).toEqual({
      clean: true,
      merged: 'L1\nl2\nL3\nl4\nL5\nl6\nL7\n',
    });
  });

  it('deduplicates shared edits across 3+ versions and fails cleanly on overlapping conflicts', () => {
    const base = 'a\nb\nc\nd\ne\n';
    const v1 = 'A\nb\nC\nd\ne\n';
    const v2 = 'A\nb\nc\nd\nE\n';
    const v3 = 'a\nb\nC\nd\nE\n';
    expect(mergeManyThreeWay(base, [v1, v2, v3])).toEqual({
      clean: true,
      merged: 'A\nb\nC\nd\nE\n',
    });

    const conflicting = mergeManyThreeWay(base, [
      'A1\nb\nc\nd\ne\n',
      'a\nb\nC\nd\ne\n',
      'A2\nb\nc\nd\ne\n',
    ]);
    expect(conflicting.clean).toBe(false);
    if (!conflicting.clean) {
      expect(conflicting.conflicts).toBe(1);
      expect(conflicting.preview).toContain('A1');
      expect(conflicting.preview).toContain('A2');
    }
  });
});
