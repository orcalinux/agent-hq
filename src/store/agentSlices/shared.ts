import type { TerminalLogEntry } from '../../types';

export const LOG_LIMIT = 500;
export const ACTIVITY_LIMIT = 500;

/** Formats a Unix epoch timestamp (ms) into HH:MM:SS local clock notation. */
export function formatClock(ts: number): string {
  const d = new Date(ts);
  return [d.getHours(), d.getMinutes(), d.getSeconds()].map((n) => String(n).padStart(2, '0')).join(':');
}

/** Generates a compact unique identifier with the given prefix. */
export function uid(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

/** Appends a terminal log entry while enforcing the rolling `LOG_LIMIT` window. */
export function pushTerminalLog(
  entry: Omit<TerminalLogEntry, 'id' | 'timestamp' | 'formattedTime'>,
  logs: TerminalLogEntry[],
  now = Date.now(),
): TerminalLogEntry[] {
  return [...logs.slice(-(LOG_LIMIT - 1)), { ...entry, id: uid('log'), timestamp: now, formattedTime: formatClock(now) }];
}
