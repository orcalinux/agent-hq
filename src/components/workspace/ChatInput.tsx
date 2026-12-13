import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ClipboardEvent, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { AtSign, BookOpen, CornerDownRight, Eye, Hash, Maximize2, Minimize2, Pencil } from 'lucide-react';
import { useAgentStore } from '@/store/useAgentStore';
import { listAvailableModels, useConnectionsStore } from '@/store/useConnectionsStore';
import { Kbd } from '@/components/ui/primitives';
import { applyCompletion, chatSuggestions, completionToken, type ChatSuggestion } from '@/utils/chatCompletion';
import { hasRichMarkdown, htmlToMarkdown, shouldConvertClipboardHtml } from '@/utils/clipboardMarkdown';
import { cn } from '@/utils/cn';
import { scrollItemIntoContainer } from '@/utils/scroll';
import { Markdown } from './Markdown';

interface ChatInputProps {
  value: string;
  onChange: (value: string) => void;
  onSend: () => void;
  placeholder: string;
  compact?: boolean;
  onPasteImages?: (files: File[]) => void;
  projectFiles?: Set<string>;
  onOpenFile?: (path: string) => void;
}

export function ChatInput({ value, onChange, onSend, placeholder, compact = false, onPasteImages, projectFiles, onOpenFile }: ChatInputProps) {
  const agents = useAgentStore((store) => store.agents);
  const mission = useAgentStore((store) => store.activeMission);
  const customCommands = useAgentStore((store) => store.customCommands);
  const providers = useConnectionsStore((store) => store.providers);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const optionListRef = useRef<HTMLDivElement>(null);
  const [cursor, setCursor] = useState(0);
  const [selectionEnd, setSelectionEnd] = useState(0);
  const lastSelection = useRef({ start: 0, end: 0 });
  const pendingCaret = useRef<{ text: string; cursor: number } | null>(null);
  const [focused, setFocused] = useState(false);
  const [composing, setComposing] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [previewMode, setPreviewMode] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [active, setActive] = useState(0);
  const richContent = useMemo(() => hasRichMarkdown(value), [value]);
  const [position, setPosition] = useState<{ left: number; bottom: number; width: number; maxHeight: number } | null>(null);
  const listId = useId();
  const hintId = useId();
  const token = useMemo(() => completionToken(value, cursor, selectionEnd), [value, cursor, selectionEnd]);
  const completionOptions = useMemo(() => ({
    tasks: (mission?.tasks ?? []).map((t) => ({ id: t.id, title: t.title, status: t.status })),
    models: listAvailableModels(providers),
    customCommands,
  }), [mission?.tasks, providers, customCommands]);
  const suggestions = useMemo(() => token ? chatSuggestions(token, Object.values(agents), completionOptions) : [], [token, agents, completionOptions]);
  const open = focused && !composing && !dismissed && Boolean(token);
  const selected = Math.min(active, Math.max(0, suggestions.length - 1));
  const optionId = (index: number) => `${listId}-${index}`;

  const syncSelection = useCallback(() => {
    const input = inputRef.current;
    if (!input || document.activeElement !== input) return;
    if (lastSelection.current.start === input.selectionStart && lastSelection.current.end === input.selectionEnd) return;
    lastSelection.current = { start: input.selectionStart, end: input.selectionEnd };
    setCursor(input.selectionStart);
    setSelectionEnd(input.selectionEnd);
    setDismissed(false);
  }, []);

  useEffect(() => {
    const input = inputRef.current;
    input?.addEventListener('select', syncSelection);
    document.addEventListener('selectionchange', syncSelection);
    return () => {
      input?.removeEventListener('select', syncSelection);
      document.removeEventListener('selectionchange', syncSelection);
    };
  }, [syncSelection]);

  useEffect(() => {
    setActive(0);
  }, [token?.query, token?.kind, token?.start]);

  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const bounds = inputRef.current?.getBoundingClientRect();
      if (!bounds) return;
      const width = Math.min(bounds.width, window.innerWidth - 16, 480);
      setPosition({
        left: Math.max(8, Math.min(bounds.left, window.innerWidth - width - 8)),
        bottom: Math.max(8, window.innerHeight - bounds.top + 6),
        width,
        maxHeight: Math.max(0, Math.min(300, bounds.top - 14)),
      });
    };
    place();
    const observer = new ResizeObserver(place);
    if (inputRef.current) observer.observe(inputRef.current);
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const item = optionListRef.current?.querySelector<HTMLElement>('[aria-selected="true"]');
    scrollItemIntoContainer(optionListRef.current, item);
  }, [open, selected, suggestions]);

  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      if (!menuRef.current?.contains(event.target as Node) && event.target !== inputRef.current) setDismissed(true);
    };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [open]);

  useLayoutEffect(() => {
    const input = inputRef.current;
    if (input && value === '') input.scrollTop = 0;
  }, [value]);

  useEffect(() => {
    if (!value) setPreviewMode(false);
  }, [value]);

  const insertPastedText = useCallback((inserted: string, forcePreview: boolean) => {
    const input = inputRef.current;
    if (input && !previewMode) {
      const start = input.selectionStart ?? value.length;
      const end = input.selectionEnd ?? start;
      const next = `${value.slice(0, start)}${inserted}${value.slice(end)}`;
      const nextCaret = start + inserted.length;
      lastSelection.current = { start: nextCaret, end: nextCaret };
      pendingCaret.current = { text: next, cursor: nextCaret };
      onChange(next);
      setCursor(nextCaret);
      setSelectionEnd(nextCaret);
      setDismissed(false);
    } else {
      pendingCaret.current = null;
      const next = value.trim() ? `${value.replace(/\s+$/, '')}\n\n${inserted}` : inserted;
      onChange(next);
    }
    if (forcePreview) setPreviewMode(true);
  }, [onChange, previewMode, value]);

  const handlePaste = useCallback((event: ClipboardEvent<HTMLElement>) => {
    const data = event.clipboardData;
    if (!data) return;

    const imageFiles: File[] = [];
    for (const item of Array.from(data.items ?? [])) {
      if (item.kind === 'file' && item.type.startsWith('image/')) {
        const f = item.getAsFile();
        if (f) imageFiles.push(f);
      }
    }
    if (!imageFiles.length && data.files?.length) {
      for (const f of Array.from(data.files)) {
        if (f.type.startsWith('image/')) imageFiles.push(f);
      }
    }

    const html = data.getData('text/html') ?? '';
    const plain = data.getData('text/plain') ?? '';

    if (imageFiles.length > 0) {
      onPasteImages?.(imageFiles);
      if (!plain.trim() && !html.trim()) {
        event.preventDefault();
        return;
      }
    }

    if (shouldConvertClipboardHtml(html, plain)) {
      const md = htmlToMarkdown(html);
      if (md.trim()) {
        event.preventDefault();
        insertPastedText(md, hasRichMarkdown(md));
        return;
      }
    }

    if (plain && (hasRichMarkdown(plain) || previewMode)) {
      event.preventDefault();
      insertPastedText(plain, true);
    }
  }, [insertPastedText, onPasteImages, previewMode]);

  const switchToEdit = useCallback(() => {
    setPreviewMode(false);
    requestAnimationFrame(() => inputRef.current?.focus());
  }, []);

  useLayoutEffect(() => {
    const pending = pendingCaret.current;
    const input = inputRef.current;
    if (!pending || !input || input.value !== pending.text) return;
    pendingCaret.current = null;
    if (document.activeElement !== input) input.focus();
    input.setSelectionRange(pending.cursor, pending.cursor);
    if (pending.cursor === pending.text.length) input.scrollTop = input.scrollHeight;
  });

  const choose = (suggestion: ChatSuggestion) => {
    if (!token) return;
    const result = applyCompletion(value, token, suggestion);
    setDismissed(!suggestion.hasArgs);
    lastSelection.current = { start: result.cursor, end: result.cursor };
    pendingCaret.current = { text: result.text, cursor: result.cursor };
    onChange(result.text);
    setCursor(result.cursor);
    setSelectionEnd(result.cursor);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing || composing || event.keyCode === 229) return;
    if (open) {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        setDismissed(true);
        return;
      }
      if (suggestions.length && !event.shiftKey && ['ArrowDown', 'ArrowUp', 'Tab', 'Enter'].includes(event.key)) {
        event.preventDefault();
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          setActive((selected + (event.key === 'ArrowDown' ? 1 : -1) + suggestions.length) % suggestions.length);
        } else {
          choose(suggestions[selected]);
        }
        return;
      }
    }
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      onSend();
    }
  };

  const showControls = richContent || previewMode || expanded;

  return (
    <>
      <div>
        {showControls ? (
          <div data-testid="composer-controls" className={cn('flex items-center justify-end gap-1.5', compact ? 'px-2 pt-1.5 pb-0.5' : 'px-2.5 pt-2 pb-0.5')}>
            {value.trim() ? (
              <button
                type="button"
                onClick={() => (previewMode ? switchToEdit() : setPreviewMode(true))}
                aria-label={previewMode ? 'Edit Markdown' : 'Preview formatted Markdown'}
                className="inline-flex h-6 items-center gap-1 rounded-full border border-line bg-surface-2/90 px-2.5 text-[11px] font-medium text-fg-muted transition-colors hover:border-line-strong hover:text-fg"
              >
                {previewMode ? <Pencil className="h-3 w-3" /> : <Eye className="h-3 w-3" />}
                <span>{previewMode ? 'Edit' : 'Preview'}</span>
              </button>
            ) : null}
            <button
              type="button"
              onClick={() => setExpanded((e) => !e)}
              aria-label={expanded ? 'Collapse composer' : 'Expand composer'}
              className="inline-flex h-6 w-6 items-center justify-center rounded-full border border-line bg-surface-2/90 text-fg-muted transition-colors hover:border-line-strong hover:text-fg"
            >
              {expanded ? <Minimize2 className="h-3 w-3" /> : <Maximize2 className="h-3 w-3" />}
            </button>
          </div>
        ) : null}
        <div
          data-testid="composer-scroll-inset"
          className={showControls ? (compact ? 'px-1.5 pt-0.5' : 'px-2 pt-0.5') : (compact ? 'px-1.5 pt-1.5' : 'px-2 pt-2')}
        >
          {previewMode && value.trim() ? (
            <div
              data-testid="composer-markdown-preview"
              tabIndex={0}
              onPaste={handlePaste}
              onDoubleClick={switchToEdit}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.shiftKey) {
                  event.preventDefault();
                  onSend();
                } else if (event.key === 'Escape') {
                  event.preventDefault();
                  switchToEdit();
                }
              }}
              aria-label="Formatted Markdown preview"
              className={cn(
                'ahq-scroll pb-1.5 ps-1 pe-1.5 pt-1 text-[13px] focus:outline-none',
                expanded ? 'max-h-[min(460px,55vh)] min-h-[4rem]' : compact ? 'max-h-[min(168px,26vh)] min-h-[2.75rem]' : 'max-h-[min(220px,32vh)] min-h-[3.25rem]',
              )}
            >
              <Markdown text={value} projectFiles={projectFiles} onOpenFile={onOpenFile} />
            </div>
          ) : (
            <div
              className={cn('ahq-chat-input-wrap', compact ? 'text-[13px] leading-[1.45]' : 'text-[13.5px] leading-[1.5]')}
              data-compact={compact ? 'true' : undefined}
              data-expanded={expanded ? 'true' : undefined}
              data-replicated-value={value}
            >
              <textarea
                ref={inputRef}
                id="orchestrator-input"
                value={value}
                onChange={(event) => {
                  onChange(event.target.value);
                  syncSelection();
                  setDismissed(false);
                }}
                onFocus={() => {
                  setFocused(true);
                  syncSelection();
                }}
                onBlur={() => setFocused(false)}
                onPaste={handlePaste}
                onCompositionStart={() => setComposing(true)}
                onCompositionEnd={() => setComposing(false)}
                onKeyDown={onKeyDown}
                rows={2}
                dir="auto"
                placeholder={placeholder}
                aria-label="Message Sovereign"
                aria-autocomplete="list"
                aria-controls={open ? listId : undefined}
                aria-activedescendant={open && suggestions.length ? optionId(selected) : undefined}
                aria-describedby={hintId}
                className="ahq-chat-textarea bg-transparent placeholder:text-fg-subtle focus:outline-none"
              />
            </div>
          )}
        </div>
      </div>
      <div id={hintId} className={cn(compact ? 'px-2.5 py-0.5' : 'px-3 pb-1 pt-0.5', 'text-[10.5px] text-fg-subtle')}>Type / for commands · @ for agents · # for tasks · Paste Markdown or images</div>
      <span role="status" className="sr-only">
        {open ? `${suggestions.length} ${token?.kind === 'agent' ? 'agents' : token?.kind === 'task' ? 'tasks' : token?.kind === 'argument' ? 'options' : 'commands'} found. Use up and down arrows to choose, Tab or Enter to insert, Escape to dismiss.` : ''}
      </span>
      {open && position ? createPortal(
        <div
          ref={menuRef}
          data-ahq-popover=""
          data-testid="chat-completions"
          data-open="true"
          data-direction="up"
          className="ahq-menu-surface fixed z-[80] flex min-h-0 flex-col overflow-hidden rounded-xl border border-line-strong bg-surface shadow-xl"
          style={position}
          onPointerDown={(event) => event.preventDefault()}
        >
          <div className="shrink-0 border-b border-line px-3 py-2 text-[11px] font-medium text-fg-subtle">
            {token?.kind === 'agent' ? 'Agents' : token?.kind === 'task' ? 'Tasks' : token?.kind === 'argument' ? `/${token.command} options` : 'Commands'}
          </div>
          <div ref={optionListRef} id={listId} role="listbox" aria-label={token?.kind === 'agent' ? 'Mention an agent' : token?.kind === 'task' ? 'Cite a task' : token?.kind === 'argument' ? 'Command options' : 'Chat commands'} className="min-h-0 overflow-y-auto p-1">
            {suggestions.length ? suggestions.map((suggestion, index) => {
              const Icon = token?.kind === 'agent' ? AtSign : token?.kind === 'task' ? Hash : token?.kind === 'argument' ? CornerDownRight : BookOpen;
              return (
                <div
                  key={suggestion.id}
                  id={optionId(index)}
                  role="option"
                  aria-selected={index === selected}
                  onPointerMove={() => setActive(index)}
                  onClick={() => choose(suggestion)}
                  className={cn('ahq-menu-item flex cursor-pointer items-center gap-2.5 rounded-lg px-2 py-2', index === selected ? 'bg-accent-soft text-accent' : 'text-fg')}
                >
                  <Icon aria-hidden className="h-4 w-4 shrink-0" />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[12.5px] font-medium">{suggestion.label}</div>
                    <div className="truncate text-[11px] text-fg-muted">{suggestion.detail}</div>
                  </div>
                </div>
              );
            }) : <p className="px-2 py-3 text-[12px] text-fg-muted">No matching {token?.kind === 'agent' ? 'agents' : token?.kind === 'task' ? 'tasks' : token?.kind === 'argument' ? 'options' : 'commands'}.</p>}
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-2 border-t border-line px-3 py-1.5 text-[10.5px] text-fg-subtle">
            <span><Kbd>↑↓</Kbd> choose</span><span><Kbd>Tab</Kbd> / <Kbd>↵</Kbd> insert</span><span><Kbd>Esc</Kbd> close</span>
          </div>
        </div>,
        document.body
      ) : null}
    </>
  );
}
