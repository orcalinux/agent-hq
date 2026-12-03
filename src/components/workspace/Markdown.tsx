import { Fragment, memo, type ReactNode } from 'react';

const FENCE = /\u0060{3}/;

function matchProjectFile(token: string, projectFiles?: Set<string>): string | null {
  if (!projectFiles?.size) return null;
  const normalized = token.replace(/\\/g, '/').replace(/^\.\//, '');
  if (projectFiles.has(normalized)) return normalized;
  const stripped = normalized
    .replace(/#L\d+(?:-L?\d+)?$/i, '')
    .replace(/:\d+(?::\d+)?$/, '');
  return projectFiles.has(stripped) ? stripped : null;
}

function inline(text: string, projectFiles?: Set<string>, onOpenFile?: (path: string) => void): ReactNode[] {
  const parts = text.split(/(\u0060[^\u0060]+\u0060|\*\*[^*]+\*\*)/g);
  return parts.map((part, i) => {
    if (part.startsWith('\u0060') && part.endsWith('\u0060') && part.length > 1) {
      const inner = part.slice(1, -1);
      const matched = matchProjectFile(inner, projectFiles);
      if (matched && onOpenFile) {
        return (
          <button
            key={i}
            type="button"
            onClick={() => onOpenFile(matched)}
            title={`Open ${matched}`}
            className="rounded border border-accent/25 bg-accent-soft/60 px-1 py-px font-mono text-[0.9em] text-accent transition-colors hover:bg-accent-soft hover:underline"
          >
            {inner}
          </button>
        );
      }
      return <code key={i}>{inner}</code>;
    }
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return <strong key={i}>{inline(part.slice(2, -2), projectFiles, onOpenFile)}</strong>;
    }
    return <Fragment key={i}>{part}</Fragment>;
  });
}

/** Small, safe markdown renderer for chat: fenced code, headings, lists, inline code and bold. No raw HTML. */
export const Markdown = memo(function Markdown({
  text,
  projectFiles,
  onOpenFile,
}: {
  text: string;
  projectFiles?: Set<string>;
  onOpenFile?: (path: string) => void;
}) {
  const blocks: ReactNode[] = [];
  const segments = text.split(FENCE);
  segments.forEach((segment, i) => {
    if (i % 2 === 1) {
      const newline = segment.indexOf('\n');
      const info = newline >= 0 ? segment.slice(0, newline).trim() : '';
      const code = newline >= 0 ? segment.slice(newline + 1) : segment;
      blocks.push(
        <pre key={`c${i}`} title={info || undefined}>
          <code>{code.replace(/\n$/, '')}</code>
        </pre>
      );
      return;
    }
    const paragraphs = segment.split(/\n{2,}/);
    paragraphs.forEach((para, j) => {
      const lines = para.split('\n').filter((l) => l.trim() !== '');
      if (lines.length === 0) return;
      const key = `p${i}-${j}`;
      if (lines.every((l) => /^\s*[-*]\s+/.test(l))) {
        blocks.push(<ul key={key}>{lines.map((l, k) => <li key={k}>{inline(l.replace(/^\s*[-*]\s+/, ''), projectFiles, onOpenFile)}</li>)}</ul>);
      } else if (lines.every((l) => /^\s*\d+[.)]\s+/.test(l))) {
        blocks.push(<ol key={key}>{lines.map((l, k) => <li key={k}>{inline(l.replace(/^\s*\d+[.)]\s+/, ''), projectFiles, onOpenFile)}</li>)}</ol>);
      } else if (/^#{1,3}\s/.test(lines[0])) {
        blocks.push(<h3 key={key}>{inline(lines[0].replace(/^#{1,3}\s+/, ''), projectFiles, onOpenFile)}</h3>);
        if (lines.length > 1) blocks.push(<p key={`${key}b`}>{inline(lines.slice(1).join(' '), projectFiles, onOpenFile)}</p>);
      } else {
        blocks.push(<p key={key}>{inline(lines.join('\n'), projectFiles, onOpenFile)}</p>);
      }
    });
  });
  return <div className="prose-chat break-words">{blocks}</div>;
});
