import { Fragment, memo, type ReactNode } from 'react';
import { Checkbox } from '@/components/ui/primitives';
import { cn } from '@/utils/cn';

function matchProjectFile(token: string, projectFiles?: Set<string>): string | null {
  if (!projectFiles?.size) return null;
  const normalized = token.replace(/\\/g, '/').replace(/^\.\//, '');
  if (projectFiles.has(normalized)) return normalized;
  const stripped = normalized
    .replace(/#L\d+(?:-L?\d+)?$/i, '')
    .replace(/:\d+(?::\d+)?$/, '');
  return projectFiles.has(stripped) ? stripped : null;
}

function renderCodeSpan(inner: string, key: string, projectFiles?: Set<string>, onOpenFile?: (path: string) => void): ReactNode {
  const matched = matchProjectFile(inner, projectFiles);
  if (matched && onOpenFile) {
    return (
      <button
        key={key}
        type="button"
        onClick={() => onOpenFile(matched)}
        title={`Open ${matched}`}
        className="rounded border border-accent/25 bg-accent-soft/60 px-1 py-px font-mono text-[0.9em] text-accent transition-colors hover:bg-accent-soft hover:underline"
      >
        {inner}
      </button>
    );
  }
  return <code key={key}>{inner}</code>;
}

function inline(text: string, projectFiles?: Set<string>, onOpenFile?: (path: string) => void, depth = 0): ReactNode[] {
  if (!text) return [];
  if (depth > 8) return [text];
  const nodes: ReactNode[] = [];
  let cursor = 0;
  let idx = 0;

  while (cursor < text.length) {
    const rest = text.slice(cursor);
    const matches: Array<{ index: number; len: number; node: ReactNode }> = [];

    // 1. Inline code (`...` or ``...``)
    const codeMatch = /(`+)([\s\S]*?)\1/.exec(rest);
    if (codeMatch && codeMatch[2].length > 0 && !codeMatch[2].includes('\n')) {
      const inner = codeMatch[2].length >= 2 && codeMatch[2].startsWith(' ') && codeMatch[2].endsWith(' ')
        ? codeMatch[2].slice(1, -1)
        : codeMatch[2];
      matches.push({
        index: codeMatch.index,
        len: codeMatch[0].length,
        node: renderCodeSpan(inner, `c-${idx++}`, projectFiles, onOpenFile),
      });
    }

    // 2. Markdown link [label](https://... or mailto:...)
    const linkMatch = /\[([^\]\n]+)\]\(((?:https?:\/\/|mailto:)[^\s)]+)\)/.exec(rest);
    if (linkMatch) {
      matches.push({
        index: linkMatch.index,
        len: linkMatch[0].length,
        node: (
          <a key={`a-${idx++}`} href={linkMatch[2]} target="_blank" rel="noopener noreferrer">
            {inline(linkMatch[1], projectFiles, onOpenFile, depth + 1)}
          </a>
        ),
      });
    }

    // 3. Bold (**...** or __...__)
    const boldMatch = /(\*\*|__)([^\n]+?)\1/.exec(rest);
    if (boldMatch) {
      matches.push({
        index: boldMatch.index,
        len: boldMatch[0].length,
        node: <strong key={`b-${idx++}`}>{inline(boldMatch[2], projectFiles, onOpenFile, depth + 1)}</strong>,
      });
    }

    // 4. Strikethrough (~~...~~)
    const strikeMatch = /~~([^\n]+?)~~/.exec(rest);
    if (strikeMatch) {
      matches.push({
        index: strikeMatch.index,
        len: strikeMatch[0].length,
        node: <del key={`s-${idx++}`}>{inline(strikeMatch[1], projectFiles, onOpenFile, depth + 1)}</del>,
      });
    }

    // 5. Italic (*...* or standalone _..._)
    const emMatch = /(?<!\*)\*([^*\n]+?)\*(?!\*)/.exec(rest);
    if (emMatch) {
      matches.push({
        index: emMatch.index,
        len: emMatch[0].length,
        node: <em key={`e-${idx++}`}>{inline(emMatch[1], projectFiles, onOpenFile, depth + 1)}</em>,
      });
    }
    const underMatch = /(^|[^a-zA-Z0-9_])_([^_\n]+?)_(?![a-zA-Z0-9_])/.exec(rest);
    if (underMatch) {
      const start = underMatch.index + underMatch[1].length;
      const len = underMatch[0].length - underMatch[1].length;
      matches.push({
        index: start,
        len,
        node: <em key={`u-${idx++}`}>{inline(underMatch[2], projectFiles, onOpenFile, depth + 1)}</em>,
      });
    }

    if (!matches.length) {
      nodes.push(<Fragment key={`t-${idx++}`}>{rest}</Fragment>);
      break;
    }

    matches.sort((a, b) => a.index - b.index || b.len - a.len);
    const best = matches[0];
    if (best.index > 0) {
      nodes.push(<Fragment key={`t-${idx++}`}>{rest.slice(0, best.index)}</Fragment>);
    }
    nodes.push(best.node);
    cursor += best.index + best.len;
  }

  return nodes;
}

type TableAlign = 'left' | 'center' | 'right' | undefined;

const TABLE_SEP_RE = /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/;
const HR_RE = /^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/;
const HEADING_RE = /^(#{1,6})\s+(.*)$/;
const FENCE_RE = /^(\s*)(`{3,}|~{3,})(.*)$/;
const LIST_ITEM_RE = /^(\s*)(?:([-*+])|(\d+)[.)])\s+(.*)$/;
const TASK_RE = /^\[( |x|X)\]\s+(.*)$/;

function splitTableRow(row: string): string[] {
  let trimmed = row.trim();
  if (trimmed.startsWith('|')) trimmed = trimmed.slice(1);
  if (trimmed.endsWith('|') && !trimmed.endsWith('\\|')) trimmed = trimmed.slice(0, -1);

  const cells: string[] = [];
  let current = '';
  let backtickLen = 0;

  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i];
    if (ch === '\\' && trimmed[i + 1] === '|') {
      current += '|';
      i += 1;
      continue;
    }
    if (ch === '`') {
      let run = 1;
      while (trimmed[i + run] === '`') run++;
      if (backtickLen === 0) backtickLen = run;
      else if (run === backtickLen) backtickLen = 0;
      current += trimmed.slice(i, i + run);
      i += run - 1;
      continue;
    }
    if (ch === '|' && backtickLen === 0) {
      cells.push(current.trim());
      current = '';
      continue;
    }
    current += ch;
  }
  cells.push(current.trim());
  return cells;
}

function parseTableAlignments(sepLine: string): TableAlign[] | null {
  if (!sepLine.includes('-') || !TABLE_SEP_RE.test(sepLine)) return null;
  if (!sepLine.includes('|') && !/^\s*:?-{3,}:?\s*$/.test(sepLine)) return null;
  return splitTableRow(sepLine).map((cell) => {
    const left = cell.startsWith(':');
    const right = cell.endsWith(':');
    if (left && right) return 'center';
    if (right) return 'right';
    if (left) return 'left';
    return undefined;
  });
}

function isTableStart(lines: string[], idx: number): boolean {
  if (idx + 1 >= lines.length) return false;
  if (!lines[idx].includes('|')) return false;
  return parseTableAlignments(lines[idx + 1]) !== null;
}

interface ParsedListItem {
  indent: number;
  ordered: boolean;
  text: string;
  checked?: boolean;
  children: ParsedListNode[];
}

interface ParsedListNode {
  ordered: boolean;
  start?: number;
  items: ParsedListItem[];
}

function parseListBlock(lines: string[], start: number): { list: ParsedListNode; next: number } {
  const firstMatch = LIST_ITEM_RE.exec(lines[start])!;
  const rootOrdered = Boolean(firstMatch[3]);
  const rootIndent = firstMatch[1].length;
  const root: ParsedListNode = {
    ordered: rootOrdered,
    start: rootOrdered ? Number.parseInt(firstMatch[3], 10) : undefined,
    items: [],
  };
  const stack: Array<{ indent: number; list: ParsedListNode }> = [{ indent: rootIndent, list: root }];

  let i = start;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) break;
    const match = LIST_ITEM_RE.exec(line);
    if (!match) break;

    const indent = match[1].length;
    const ordered = Boolean(match[3]);
    let itemText = match[4];
    let checked: boolean | undefined;
    const taskMatch = TASK_RE.exec(itemText);
    if (taskMatch) {
      checked = taskMatch[1].toLowerCase() === 'x';
      itemText = taskMatch[2];
    }

    while (stack.length > 1 && indent < stack[stack.length - 1].indent) {
      stack.pop();
    }

    const top = stack[stack.length - 1];
    if (indent > top.indent && top.list.items.length > 0) {
      const parentItem = top.list.items[top.list.items.length - 1];
      const childList: ParsedListNode = {
        ordered,
        start: ordered ? Number.parseInt(match[3], 10) : undefined,
        items: [],
      };
      parentItem.children.push(childList);
      stack.push({ indent, list: childList });
    } else if (stack.length === 1 && ordered !== top.list.ordered && indent <= top.indent) {
      break;
    }

    const active = stack[stack.length - 1];
    active.list.items.push({ indent, ordered, text: itemText, checked, children: [] });
    i += 1;
  }

  return { list: root, next: i };
}

function renderListNode(
  list: ParsedListNode,
  key: string,
  projectFiles?: Set<string>,
  onOpenFile?: (path: string) => void,
): ReactNode {
  const children = list.items.map((item, idx) => (
    <li key={`${key}-${idx}`} className={item.checked !== undefined ? 'list-none -ms-4' : undefined}>
      {item.checked !== undefined ? (
        <label className="inline-flex items-start gap-1.5">
          <Checkbox checked={item.checked} readOnly tabIndex={-1} className="mt-0.5 h-3.5 w-3.5" />
          <span>{inline(item.text, projectFiles, onOpenFile)}</span>
        </label>
      ) : (
        inline(item.text, projectFiles, onOpenFile)
      )}
      {item.children.map((child, cIdx) => renderListNode(child, `${key}-${idx}-c${cIdx}`, projectFiles, onOpenFile))}
    </li>
  ));
  if (list.ordered) {
    return (
      <ol key={key} start={list.start && list.start !== 1 ? list.start : undefined}>
        {children}
      </ol>
    );
  }
  return <ul key={key}>{children}</ul>;
}

/**
 * Full, safe GitHub-Flavored Markdown renderer for chat and rich prompt previews:
 * fenced code, headings, GFM tables (aligned, keyboard-scrollable), blockquotes,
 * horizontal rules, nested & task lists, inline code, links, bold, italic and strike. No raw HTML.
 */
export const Markdown = memo(function Markdown({
  text,
  projectFiles,
  onOpenFile,
  className,
}: {
  text: string;
  projectFiles?: Set<string>;
  onOpenFile?: (path: string) => void;
  className?: string;
}) {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const blocks: ReactNode[] = [];
  let i = 0;
  let blockKey = 0;

  while (i < lines.length) {
    const line = lines[i];

    if (!line.trim()) {
      i += 1;
      continue;
    }

    // 1. Fenced code block (``` or ~~~)
    const fenceStart = FENCE_RE.exec(line);
    if (fenceStart) {
      const fenceChar = fenceStart[2][0];
      const fenceLen = fenceStart[2].length;
      const info = fenceStart[3].trim();
      const closeRe = new RegExp(`^\\s*${fenceChar}{${fenceLen},}\\s*$`);
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !closeRe.test(lines[i])) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1;
      blocks.push(
        <pre key={`b${blockKey++}`} title={info || undefined}>
          <code>{codeLines.join('\n').replace(/\n$/, '')}</code>
        </pre>,
      );
      continue;
    }

    // 2. ATX Heading (# - ######)
    const heading = HEADING_RE.exec(line);
    if (heading) {
      const level = Math.min(4, heading[1].length) as 1 | 2 | 3 | 4;
      const Tag = `h${level}` as 'h1' | 'h2' | 'h3' | 'h4';
      blocks.push(<Tag key={`b${blockKey++}`}>{inline(heading[2].trim(), projectFiles, onOpenFile)}</Tag>);
      i += 1;
      continue;
    }

    // 3. Horizontal rule
    if (HR_RE.test(line)) {
      blocks.push(<hr key={`b${blockKey++}`} />);
      i += 1;
      continue;
    }

    // 4. GFM Table
    if (isTableStart(lines, i)) {
      const headers = splitTableRow(lines[i]);
      const aligns = parseTableAlignments(lines[i + 1])!;
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length) {
        const rowLine = lines[i];
        if (!rowLine.trim() || !rowLine.includes('|') || FENCE_RE.test(rowLine) || HEADING_RE.test(rowLine)) break;
        rows.push(splitTableRow(rowLine));
        i += 1;
      }
      const colCount = Math.max(headers.length, aligns.length, ...rows.map((r) => r.length));
      blocks.push(
        <div
          key={`b${blockKey++}`}
          className="ahq-scroll-x my-2 rounded-lg border border-line bg-surface"
          tabIndex={0}
          role="region"
          aria-label="Markdown table"
        >
          <table>
            <thead>
              <tr>
                {Array.from({ length: colCount }, (_, col) => (
                  <th key={col} scope="col" style={aligns[col] ? { textAlign: aligns[col] } : undefined}>
                    {inline(headers[col] ?? '', projectFiles, onOpenFile)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((cells, rIdx) => (
                <tr key={rIdx}>
                  {Array.from({ length: colCount }, (_, col) => (
                    <td key={col} style={aligns[col] ? { textAlign: aligns[col] } : undefined}>
                      {inline(cells[col] ?? '', projectFiles, onOpenFile)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      continue;
    }

    // 5. Blockquote
    if (/^\s*>\s?/.test(line)) {
      const quoteLines: string[] = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
        quoteLines.push(lines[i].replace(/^\s*>\s?/, ''));
        i += 1;
      }
      blocks.push(
        <blockquote key={`b${blockKey++}`}>
          <p>
            {quoteLines.map((ql, idx) => (
              <Fragment key={idx}>
                {idx > 0 ? <br /> : null}
                {inline(ql, projectFiles, onOpenFile)}
              </Fragment>
            ))}
          </p>
        </blockquote>,
      );
      continue;
    }

    // 6. Ordered / Unordered / Task List
    if (LIST_ITEM_RE.test(line)) {
      const { list, next } = parseListBlock(lines, i);
      blocks.push(renderListNode(list, `b${blockKey++}`, projectFiles, onOpenFile));
      i = next;
      continue;
    }

    // 7. Paragraph (stops before any structural block on the next line)
    const paraLines: string[] = [];
    while (
      i < lines.length
      && lines[i].trim() !== ''
      && !FENCE_RE.test(lines[i])
      && !HEADING_RE.test(lines[i])
      && !HR_RE.test(lines[i])
      && !/^\s*>\s?/.test(lines[i])
      && !LIST_ITEM_RE.test(lines[i])
      && !isTableStart(lines, i)
    ) {
      paraLines.push(lines[i]);
      i += 1;
    }
    blocks.push(
      <p key={`b${blockKey++}`}>
        {paraLines.map((pl, idx) => (
          <Fragment key={idx}>
            {idx > 0 ? <br /> : null}
            {inline(pl, projectFiles, onOpenFile)}
          </Fragment>
        ))}
      </p>,
    );
  }

  return (
    <div dir="auto" className={cn('prose-chat break-words', className)}>
      {blocks}
    </div>
  );
});
