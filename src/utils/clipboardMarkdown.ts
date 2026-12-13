/**
 * Safe conversion of untrusted clipboard HTML (such as ChatGPT / Claude / docs selections)
 * into clean GitHub-Flavored Markdown.
 *
 * Parses HTML strictly inside an inert document (`Document.parseHTML` / `DOMParser`) and never
 * injects untrusted HTML into the live DOM. Includes a tiny pure-TS fallback tokenizer when run
 * in headless Node environments where `DOMParser` is unavailable.
 */

type HtmlNode =
  | { kind: 'text'; text: string }
  | { kind: 'el'; tag: string; attrs: Record<string, string>; children: HtmlNode[] };

const IGNORED_TAGS = new Set([
  'script',
  'style',
  'noscript',
  'svg',
  'iframe',
  'object',
  'embed',
  'template',
  'button',
  'select',
  'textarea',
  'head',
  'title',
  'meta',
  'link',
]);

const VOID_TAGS = new Set(['br', 'hr', 'img', 'input', 'meta', 'link', 'source', 'wbr']);

const SEMANTIC_HTML_RE = /<(?:table|thead|tbody|tr|th|td|h[1-6]|ul|ol|li|pre|code|strong|b|em|i|del|s|blockquote|a|hr)\b/i;

function decodeEntities(raw: string): string {
  return raw.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (full, entity: string) => {
    const low = entity.toLowerCase();
    if (low === 'amp') return '&';
    if (low === 'lt') return '<';
    if (low === 'gt') return '>';
    if (low === 'quot') return '"';
    if (low === 'apos' || low === '#39') return "'";
    if (low === 'nbsp') return ' ';
    if (low.startsWith('#x')) {
      const code = Number.parseInt(low.slice(2), 16);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : full;
    }
    if (low.startsWith('#')) {
      const code = Number.parseInt(low.slice(1), 10);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : full;
    }
    return full;
  });
}

function parseAttrs(raw: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const attrRe = /([a-zA-Z_:][a-zA-Z0-9_.:-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let match: RegExpExecArray | null;
  while ((match = attrRe.exec(raw)) !== null) {
    const name = match[1].toLowerCase();
    const val = match[2] ?? match[3] ?? match[4] ?? '';
    attrs[name] = decodeEntities(val);
  }
  return attrs;
}

function parseWithFallbackTokenizer(html: string): HtmlNode[] {
  const cleaned = html.replace(/<!--[\s\S]*?-->/g, '');
  const root: HtmlNode = { kind: 'el', tag: 'body', attrs: {}, children: [] };
  const stack: HtmlNode[] = [root];
  const tokenRe = /<(\/?)([a-zA-Z][a-zA-Z0-9-]*)([^>]*?)(\/?)>/g;
  let last = 0;
  let match: RegExpExecArray | null;
  while ((match = tokenRe.exec(cleaned)) !== null) {
    if (match.index > last) {
      const text = decodeEntities(cleaned.slice(last, match.index));
      if (text) (stack[stack.length - 1] as Extract<HtmlNode, { kind: 'el' }>).children.push({ kind: 'text', text });
    }
    last = tokenRe.lastIndex;
    const isClose = match[1] === '/';
    const tag = match[2].toLowerCase();
    const selfClose = match[4] === '/' || VOID_TAGS.has(tag);

    if (isClose) {
      for (let i = stack.length - 1; i > 0; i--) {
        if ((stack[i] as Extract<HtmlNode, { kind: 'el' }>).tag === tag) {
          stack.length = i;
          break;
        }
      }
      continue;
    }

    if (IGNORED_TAGS.has(tag)) {
      if (!selfClose) {
        const closeRe = new RegExp(`</${tag}\\s*>`, 'i');
        const tail = closeRe.exec(cleaned.slice(last));
        if (tail) {
          last += tail.index + tail[0].length;
          tokenRe.lastIndex = last;
        }
      }
      continue;
    }

    const node: Extract<HtmlNode, { kind: 'el' }> = {
      kind: 'el',
      tag,
      attrs: parseAttrs(match[3]),
      children: [],
    };
    (stack[stack.length - 1] as Extract<HtmlNode, { kind: 'el' }>).children.push(node);
    if (!selfClose) stack.push(node);
  }
  if (last < cleaned.length) {
    const text = decodeEntities(cleaned.slice(last));
    if (text) (stack[stack.length - 1] as Extract<HtmlNode, { kind: 'el' }>).children.push({ kind: 'text', text });
  }
  return root.children;
}

function domElementToHtmlNodes(parent: Element): HtmlNode[] {
  const out: HtmlNode[] = [];
  for (const child of Array.from(parent.childNodes)) {
    if (child.nodeType === 3) {
      const text = child.textContent ?? '';
      if (text) out.push({ kind: 'text', text });
      continue;
    }
    if (child.nodeType !== 1) continue;
    const el = child as Element;
    const tag = el.tagName.toLowerCase();
    if (IGNORED_TAGS.has(tag)) continue;
    const attrs: Record<string, string> = {};
    for (const attr of Array.from(el.attributes)) {
      attrs[attr.name.toLowerCase()] = attr.value;
    }
    out.push({
      kind: 'el',
      tag,
      attrs,
      children: VOID_TAGS.has(tag) ? [] : domElementToHtmlNodes(el),
    });
  }
  return out;
}

function parseInertHtml(html: string): HtmlNode[] {
  const parseHtmlFn = typeof Document !== 'undefined'
    ? (Document as unknown as { parseHTML?: (input: string) => Document }).parseHTML
    : undefined;
  if (typeof parseHtmlFn === 'function') {
    const doc = parseHtmlFn.call(Document, html);
    if (doc?.body) return domElementToHtmlNodes(doc.body);
  }
  if (typeof DOMParser !== 'undefined') {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    if (doc?.body) return domElementToHtmlNodes(doc.body);
  }
  return parseWithFallbackTokenizer(html);
}

function plainTextOf(nodes: HtmlNode[]): string {
  return nodes
    .map((n) => (n.kind === 'text' ? n.text : n.tag === 'br' ? '\n' : plainTextOf(n.children)))
    .join('');
}

function findFirstTag(nodes: HtmlNode[], tag: string): Extract<HtmlNode, { kind: 'el' }> | null {
  for (const n of nodes) {
    if (n.kind !== 'el') continue;
    if (n.tag === tag) return n;
    const hit = findFirstTag(n.children, tag);
    if (hit) return hit;
  }
  return null;
}

function safeUrl(href: string | undefined): string | null {
  if (!href) return null;
  const trimmed = href.trim();
  return /^(?:https?:\/\/|mailto:)/i.test(trimmed) ? trimmed : null;
}

function wrapInlineCode(text: string): string {
  const clean = text.replace(/\s*\n\s*/g, ' ').trim();
  if (!clean) return '';
  let maxTicks = 0;
  for (const match of clean.matchAll(/`+/g)) {
    if (match[0].length > maxTicks) maxTicks = match[0].length;
  }
  const fence = '`'.repeat(maxTicks + 1);
  const needsPad = clean.startsWith('`') || clean.endsWith('`');
  return needsPad ? `${fence} ${clean} ${fence}` : `${fence}${clean}${fence}`;
}

function convertInline(nodes: HtmlNode[], opts: { inCell?: boolean } = {}): string {
  const parts: string[] = [];
  for (const n of nodes) {
    if (n.kind === 'text') {
      const collapsed = opts.inCell
        ? n.text.replace(/\s+/g, ' ').replace(/\|/g, '\\|')
        : n.text.replace(/[ \t\r\n]+/g, ' ');
      parts.push(collapsed);
      continue;
    }
    const { tag, attrs, children } = n;
    if (tag === 'br') {
      parts.push(opts.inCell ? ' ' : '\n');
      continue;
    }
    if (tag === 'code') {
      const raw = plainTextOf(children);
      const codeText = opts.inCell ? raw.replace(/\|/g, '\\|') : raw;
      parts.push(wrapInlineCode(codeText));
      continue;
    }
    if (tag === 'strong' || tag === 'b') {
      const inner = convertInline(children, opts).trim();
      if (inner) parts.push(`**${inner}**`);
      continue;
    }
    if (tag === 'em' || tag === 'i') {
      const inner = convertInline(children, opts).trim();
      if (inner) parts.push(`*${inner}*`);
      continue;
    }
    if (tag === 'del' || tag === 's') {
      const inner = convertInline(children, opts).trim();
      if (inner) parts.push(`~~${inner}~~`);
      continue;
    }
    if (tag === 'a') {
      const inner = convertInline(children, opts).trim();
      const url = safeUrl(attrs.href);
      if (inner && url) parts.push(`[${inner}](${url})`);
      else parts.push(inner || url || '');
      continue;
    }
    if (tag === 'img') {
      const alt = (attrs.alt || '').trim();
      if (alt) parts.push(alt);
      continue;
    }
    if (tag === 'input' && attrs.type?.toLowerCase() === 'checkbox') {
      parts.push('checked' in attrs && attrs.checked !== 'false' ? '[x] ' : '[ ] ');
      continue;
    }
    if (opts.inCell && (tag === 'p' || tag === 'div')) {
      const inner = convertInline(children, opts).trim();
      if (inner) {
        if (parts.length && !parts[parts.length - 1].endsWith(' ')) parts.push(' ');
        parts.push(inner);
      }
      continue;
    }
    parts.push(convertInline(children, opts));
  }
  return parts.join('');
}

function collectTableRows(tableNode: Extract<HtmlNode, { kind: 'el' }>): Array<{ isHeader: boolean; cells: string[] }> {
  const rows: Array<{ isHeader: boolean; cells: string[] }> = [];
  const walkRows = (nodes: HtmlNode[], inThead: boolean) => {
    for (const n of nodes) {
      if (n.kind !== 'el') continue;
      if (n.tag === 'thead') walkRows(n.children, true);
      else if (n.tag === 'tbody' || n.tag === 'tfoot') walkRows(n.children, false);
      else if (n.tag === 'tr') {
        const cellNodes = n.children.filter((c): c is Extract<HtmlNode, { kind: 'el' }> => c.kind === 'el' && (c.tag === 'th' || c.tag === 'td'));
        if (!cellNodes.length) continue;
        const isHeader = inThead || cellNodes.every((c) => c.tag === 'th');
        const cells = cellNodes.map((c) => convertInline(c.children, { inCell: true }).trim());
        rows.push({ isHeader, cells });
      } else {
        walkRows(n.children, inThead);
      }
    }
  };
  walkRows(tableNode.children, false);
  return rows;
}

function convertTable(tableNode: Extract<HtmlNode, { kind: 'el' }>): string {
  const rows = collectTableRows(tableNode);
  if (!rows.length) return '';
  const colCount = Math.max(...rows.map((r) => r.cells.length));
  if (colCount === 0) return '';
  const pad = (cells: string[]) => Array.from({ length: colCount }, (_, i) => cells[i] ?? '').join(' | ');
  const header = rows[0].cells;
  const separator = Array.from({ length: colCount }, () => '---').join(' | ');
  const body = rows.slice(1).map((r) => `| ${pad(r.cells)} |`);
  return [`| ${pad(header)} |`, `| ${separator} |`, ...body].join('\n');
}

function extractLanguage(preNode: Extract<HtmlNode, { kind: 'el' }>, codeNode: Extract<HtmlNode, { kind: 'el' }> | null): string {
  const cls = `${codeNode?.attrs.class ?? ''} ${preNode.attrs.class ?? ''}`;
  const match = /(?:^|\s)(?:language|lang)-([a-z0-9_+-]+)/i.exec(cls);
  if (match) return match[1].toLowerCase();
  // ChatGPT puts a plain text header label (e.g., "typescript", "bash") inside <pre> before <code>.
  if (codeNode) {
    for (const child of preNode.children) {
      if (child === codeNode) break;
      if (child.kind === 'el' && !findFirstTag([child], 'code')) {
        const candidate = plainTextOf([child]).trim().toLowerCase();
        if (/^[a-z][a-z0-9_+-]{0,19}$/.test(candidate)) return candidate;
      }
    }
  }
  return '';
}

function convertPre(preNode: Extract<HtmlNode, { kind: 'el' }>): string {
  const codeNode = findFirstTag(preNode.children, 'code');
  const lang = extractLanguage(preNode, codeNode);
  const raw = (codeNode ? plainTextOf(codeNode.children) : plainTextOf(preNode.children)).replace(/\r\n/g, '\n').replace(/\n+$/, '');
  let maxTicks = 2;
  for (const m of raw.matchAll(/`{3,}/g)) {
    if (m[0].length > maxTicks) maxTicks = m[0].length;
  }
  const fence = '`'.repeat(maxTicks + 1);
  return `${fence}${lang}\n${raw}\n${fence}`;
}

function convertList(listNode: Extract<HtmlNode, { kind: 'el' }>, depth = 0): string {
  const ordered = listNode.tag === 'ol';
  const startNum = ordered ? Math.max(1, Number.parseInt(listNode.attrs.start || '1', 10) || 1) : 1;
  const items = listNode.children.filter((n): n is Extract<HtmlNode, { kind: 'el' }> => n.kind === 'el' && n.tag === 'li');
  const lines: string[] = [];
  const indent = '  '.repeat(depth);

  items.forEach((li, index) => {
    const inlineParts: HtmlNode[] = [];
    const nestedLists: Extract<HtmlNode, { kind: 'el' }>[] = [];
    for (const child of li.children) {
      if (child.kind === 'el' && (child.tag === 'ul' || child.tag === 'ol')) {
        nestedLists.push(child);
      } else {
        inlineParts.push(child);
      }
    }
    const marker = ordered ? `${startNum + index}. ` : '- ';
    const itemText = convertInline(inlineParts).trim().replace(/\n+/g, ' ');
    lines.push(`${indent}${marker}${itemText}`);
    for (const nested of nestedLists) {
      const sub = convertList(nested, depth + 1);
      if (sub) lines.push(sub);
    }
  });
  return lines.join('\n');
}

const BLOCK_TAGS = new Set([
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'p', 'div', 'section', 'article', 'main', 'header', 'footer', 'aside',
  'table', 'pre', 'ul', 'ol', 'blockquote', 'hr',
]);

function convertBlocks(nodes: HtmlNode[]): string {
  const blocks: string[] = [];
  let inlineBuffer: HtmlNode[] = [];

  const flushInline = () => {
    if (!inlineBuffer.length) return;
    const text = convertInline(inlineBuffer).trim();
    inlineBuffer = [];
    if (text) blocks.push(text);
  };

  for (const node of nodes) {
    if (node.kind === 'text') {
      inlineBuffer.push(node);
      continue;
    }
    const { tag, children } = node;
    if (!BLOCK_TAGS.has(tag)) {
      inlineBuffer.push(node);
      continue;
    }
    flushInline();
    if (/^h[1-6]$/.test(tag)) {
      const level = Number(tag[1]);
      const heading = convertInline(children).trim().replace(/\n+/g, ' ');
      if (heading) blocks.push(`${'#'.repeat(level)} ${heading}`);
    } else if (tag === 'table') {
      const tbl = convertTable(node);
      if (tbl) blocks.push(tbl);
    } else if (tag === 'pre') {
      blocks.push(convertPre(node));
    } else if (tag === 'ul' || tag === 'ol') {
      const list = convertList(node, 0);
      if (list) blocks.push(list);
    } else if (tag === 'blockquote') {
      const inner = convertBlocks(children);
      if (inner) {
        blocks.push(
          inner
            .split('\n')
            .map((line) => (line.trim() ? `> ${line}` : '>'))
            .join('\n'),
        );
      }
    } else if (tag === 'hr') {
      blocks.push('---');
    } else {
      const nested = convertBlocks(children);
      if (nested) blocks.push(nested);
    }
  }
  flushInline();
  return blocks.join('\n\n').replace(/\n{3,}/g, '\n\n').trim();
}

/** Converts pasted HTML into clean GitHub-Flavored Markdown. */
export function htmlToMarkdown(html: string): string {
  if (!html || !html.trim()) return '';
  const nodes = parseInertHtml(html);
  return convertBlocks(nodes);
}

/**
 * True when clipboard HTML has semantic Markdown structure worth converting instead of falling
 * back to `text/plain` (which flattens HTML tables into tabs and drops headings/inline code).
 */
export function shouldConvertClipboardHtml(html: string, plain: string): boolean {
  if (!html || !SEMANTIC_HTML_RE.test(html)) return false;
  const trimmedPlain = plain.trim();
  if (/^```/m.test(trimmedPlain)) return false;
  if (/^\s*\|.+\|\s*\n\s*\|?\s*:?-{3,}:?/m.test(trimmedPlain)) return false;
  return true;
}

/** True when a Markdown string contains structural or inline formatting worth previewing. */
export function hasRichMarkdown(text: string): boolean {
  if (!text) return false;
  if (/^\s*```/m.test(text)) return true;
  if (/^\s*#{1,6}\s+\S/m.test(text)) return true;
  if (/^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/m.test(text)) return true;
  if (/^\s*>\s+\S/m.test(text)) return true;
  const listMatches = text.match(/^\s*(?:[-*+]|\d+[.)])\s+\S/gm);
  if (listMatches && listMatches.length >= 2) return true;
  const inlineMatches = text.match(/(`[^`\n]+`|\*\*[^*\n]+\*\*|\[[^\]\n]+\]\(https?:\/\/[^)\s]+\))/g);
  return Boolean(inlineMatches && inlineMatches.length >= 2);
}
