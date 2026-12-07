import type { ChatUsage } from './providers';

const tokens = (value: unknown): number => typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.floor(value) : 0;

const MESSAGE_ITEMS = new Set(['agent_message', 'message', 'assistant_message']);
const DELTA_EVENTS = new Set(['response.output_text.delta', 'agent_message_delta', 'agent_message.delta', 'item.delta']);
const TEXT_PARTS = new Set(['output_text', 'text']);

/** Text from a plain string, a `{ text }` object, or a structured `[{ type: 'output_text' | 'text', text }]` array. */
function textOf(value: unknown): string {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) {
    return value
      .map((part) => {
        if (typeof part === 'string') return part;
        const p = part as { type?: unknown; text?: unknown } | null;
        return p && typeof p === 'object' && (p.type === undefined || TEXT_PARTS.has(p.type as string)) && typeof p.text === 'string' ? p.text : '';
      })
      .join('');
  }
  if (value && typeof value === 'object') return textOf((value as { text?: unknown }).text);
  return '';
}

function messageText(item: Record<string, unknown>): string {
  return textOf(item.text) || textOf(item.content);
}

export function parseCodexEvents(stdout: string): { text: string; usage?: ChatUsage; error?: string } {
  let text = '';
  let streamed = '';
  let finalFallback = '';
  let error: string | undefined;
  let reported = false;
  const usage: Required<Pick<ChatUsage, 'inputTokens' | 'outputTokens' | 'totalTokens' | 'cacheReadTokens'>> = {
    inputTokens: 0, outputTokens: 0, totalTokens: 0, cacheReadTokens: 0,
  };
  for (const line of stdout.split('\n')) {
    let event: Record<string, unknown>;
    try { event = JSON.parse(line) as Record<string, unknown>; } catch { continue; }
    if (!event || typeof event !== 'object') continue;
    const item = event.item && typeof event.item === 'object' ? (event.item as Record<string, unknown>) : undefined;
    if (event.type === 'item.completed' && item && MESSAGE_ITEMS.has(item.type as string)) {
      const completed = messageText(item);
      if (completed) {
        text = completed;
        streamed = '';
      }
    }
    // Streaming deltas are only a fallback for runs that never deliver a completed message item.
    const deltaEvent = DELTA_EVENTS.has(event.type as string) || (!!item && 'delta' in item && event.type !== 'item.completed');
    if (deltaEvent && (!item || item.type === undefined || MESSAGE_ITEMS.has(item.type as string))) {
      streamed += textOf(event.delta) || textOf(item?.delta) || (event.type === 'agent_message_delta' ? textOf(event.text) : '');
    }
    if (event.type === 'turn.failed' || event.type === 'error') {
      const detail = event.error as { message?: string } | undefined;
      if (typeof detail?.message === 'string') error = detail.message;
      else if (typeof event.message === 'string') error = event.message;
      else error = 'Codex turn failed.';
    }
    if (event.type === 'turn.completed') {
      finalFallback = textOf(event.final_message) || textOf(event.output_text) || textOf(event.last_agent_message) || finalFallback;
    }
    if (event.type !== 'turn.completed' || !event.usage || typeof event.usage !== 'object') continue;
    const counts = event.usage as Record<string, unknown>;
    if (typeof counts.input_tokens !== 'number' || typeof counts.output_tokens !== 'number') continue;
    reported = true;
    const input = tokens(counts.input_tokens);
    const cached = Math.min(input, tokens(counts.cached_input_tokens));
    const output = tokens(counts.output_tokens);
    usage.inputTokens += input - cached;
    usage.cacheReadTokens += cached;
    usage.outputTokens += output;
    usage.totalTokens += input + output;
  }
  return { text: text || finalFallback || (streamed.trim() ? streamed : ''), ...(reported ? { usage } : {}), ...(error ? { error } : {}) };
}
