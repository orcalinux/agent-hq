import { describe, expect, it } from 'vitest';
import { collapseContext, computeLineDiff, diffStats, highlightLine, languageFromPath, parseUnifiedDiff, toSplitRows } from '@/utils/diffParser';

describe('diffParser', () => {
  it('computes line diffs and normalizes CRLF endings', () => {
    const lines = computeLineDiff('a\r\nb\r\nc\r\n', 'a\nb2\nc\nd\n');
    expect(diffStats(lines)).toEqual({ additions: 2, deletions: 1 });
    expect(lines.some((l) => l.type === 'del' && l.content === 'b')).toBe(true);
    expect(lines.some((l) => l.type === 'add' && l.content === 'b2')).toBe(true);
  });

  it('parses unified diffs across hunks and ignores file headers and no-newline markers', () => {
    const patch = [
      'diff --git a/src/a.ts b/src/a.ts',
      'index 1111111..2222222 100644',
      '--- a/src/a.ts',
      '+++ b/src/a.ts',
      '@@ -10,3 +10,3 @@ export function demo() {',
      ' const x = 1;',
      '-return x;',
      '+return x + 1;',
      '\\ No newline at end of file',
    ].join('\n');
    const parsed = parseUnifiedDiff(patch);
    expect(parsed.map((l) => [l.type, l.oldLineNumber, l.newLineNumber, l.content])).toEqual([
      ['hunk', null, null, '@@ -10,3 +10,3 @@ export function demo() {'],
      ['context', 10, 10, 'const x = 1;'],
      ['del', 11, null, 'return x;'],
      ['add', null, 11, 'return x + 1;'],
    ]);
  });

  it('treats plain snippets without @@ hunk headers as literal additions (preserving markdown lists)', () => {
    const snippet = '--- frontmatter\n- item one\n+ item two';
    const parsed = parseUnifiedDiff(snippet);
    expect(parsed.every((l) => l.type === 'add')).toBe(true);
    expect(parsed.map((l) => l.content)).toEqual(['--- frontmatter', '- item one', '+ item two']);
  });

  it('pairs consecutive deletions and additions into split rows and collapses unchanged context in O(N)', () => {
    const base = Array.from({ length: 30 }, (_, i) => `line ${i + 1}`).join('\n');
    const changed = base.replace('line 15', 'line 15a\nline 15b');
    const diff = computeLineDiff(base, changed);
    const collapsed = collapseContext(diff, 2);
    expect(collapsed[0]).toEqual({ type: 'collapsed', count: 12 });
    expect(collapsed.at(-1)).toEqual({ type: 'collapsed', count: 13 });

    const split = toSplitRows(diff.filter((d) => d.type === 'del' || d.type === 'add'));
    expect(split).toEqual([
      {
        left: { type: 'del', content: 'line 15', oldLineNumber: 15, newLineNumber: null },
        right: { type: 'add', content: 'line 15a', oldLineNumber: null, newLineNumber: 15 },
      },
      {
        left: null,
        right: { type: 'add', content: 'line 15b', oldLineNumber: null, newLineNumber: 16 },
      },
    ]);
  });

  it('highlights comments, keywords, types and strings per language', () => {
    const tsTokens = highlightLine('const count = 42; // comment', 'ts');
    expect(tsTokens.some((t) => t.className === 'tok-keyword' && t.text === 'const')).toBe(true);
    expect(tsTokens.some((t) => t.className === 'tok-number' && t.text === '42')).toBe(true);
    expect(tsTokens.some((t) => t.className === 'tok-comment' && t.text.includes('comment'))).toBe(true);

    const cssTokens = highlightLine('color: #fff;', 'css');
    expect(cssTokens.some((t) => t.className === 'tok-comment')).toBe(false);

    const pyTokens = highlightLine('x = 1 # note', 'python');
    expect(pyTokens.some((t) => t.className === 'tok-comment' && t.text === '# note')).toBe(true);

    expect(languageFromPath('src/app/Dockerfile')).toBe('dockerfile');
    expect(languageFromPath('src/main.tsx')).toBe('tsx');
  });
});
