import { isQuotaError } from './failover';

/** Retries after the first attempt. Quota and rate-limit errors are never retried here; they reroute to another provider. */
export const MAX_TRANSIENT_RETRIES = 2;
export const RETRY_BASE_MS = 1000;
export const RETRY_MAX_MS = 20_000;

export interface RetryPolicy {
  maxRetries: number;
  baseDelayMs: number;
  maxDelayMs: number;
}

export const DEFAULT_RETRY_POLICY: RetryPolicy = {
  maxRetries: MAX_TRANSIENT_RETRIES,
  baseDelayMs: RETRY_BASE_MS,
  maxDelayMs: RETRY_MAX_MS,
};

export function normalizeMaxRetries(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return MAX_TRANSIENT_RETRIES;
  return Math.max(0, Math.min(5, Math.floor(value)));
}

export function normalizeRetryPolicy(input: unknown): RetryPolicy {
  if (!input || typeof input !== 'object') return { ...DEFAULT_RETRY_POLICY };
  const rec = input as Record<string, unknown>;
  const maxRetries = normalizeMaxRetries(rec.maxRetries);
  const baseRaw = typeof rec.baseDelayMs === 'number' && Number.isFinite(rec.baseDelayMs) ? rec.baseDelayMs : RETRY_BASE_MS;
  const maxRaw = typeof rec.maxDelayMs === 'number' && Number.isFinite(rec.maxDelayMs) ? rec.maxDelayMs : RETRY_MAX_MS;
  const baseDelayMs = Math.max(250, Math.min(10_000, Math.round(baseRaw)));
  const maxDelayMs = Math.max(baseDelayMs, 1000, Math.min(60_000, Math.round(maxRaw)));
  return { maxRetries, baseDelayMs, maxDelayMs };
}

const NETWORK_OUTAGE_PATTERNS = [
  /^Could not reach /i,
  /Cannot reach the Agent HQ server/i,
  /\b(ENOTFOUND|EAI_AGAIN|ENETUNREACH|EHOSTUNREACH|ECONNREFUSED|ECONNRESET|ETIMEDOUT|EPIPE|ERR_INTERNET_DISCONNECTED|ERR_NAME_NOT_RESOLVED|ERR_NETWORK_CHANGED|ERR_CONNECTION_RESET|ERR_CONNECTION_REFUSED|ERR_CONNECTION_TIMED_OUT|UND_ERR_CONNECT_TIMEOUT|UND_ERR_SOCKET)\b/i,
  /\b(fetch failed|failed to fetch|load failed|networkerror|network error|network connection|socket hang up|getaddrinfo|could not resolve host|temporary failure in name resolution|no such host|dial tcp|offline|internet disconnected|connection reset|connection refused|unable to connect|tls handshake timeout)\b/i,
  /\b(timed out|timeout|deadline exceeded)\b/i,
];

const TRANSIENT_PATTERNS = [
  /^HTTP (500|502|503|504)\b/,
  /temporarily unavailable/i,
  /\bterminated\b/i,
];

/** True when a failure indicates lost internet/DNS/socket reachability rather than a server 5xx or client error. */
export function isNetworkOutageError(message: string): boolean {
  if (!message || isQuotaError(message)) return false;
  return NETWORK_OUTAGE_PATTERNS.some((pattern) => pattern.test(message));
}

/** True for failures that usually go away on their own: server errors and dropped connections. */
export function isTransientError(message: string): boolean {
  if (isQuotaError(message)) return false;
  return isNetworkOutageError(message) || TRANSIENT_PATTERNS.some((pattern) => pattern.test(message));
}

export const NETWORK_PROBE_SCHEDULE_MS = [4_000, 6_000, 10_000, 15_000, 20_000, 30_000] as const;

/** Adaptive connectivity polling interval (starts at 4s, backs off cleanly to 30s). `attempt` starts at 1. */
export function networkProbeDelayMs(attempt: number): number {
  const index = Math.min(Math.max(0, Math.floor(attempt) - 1), NETWORK_PROBE_SCHEDULE_MS.length - 1);
  return NETWORK_PROBE_SCHEDULE_MS[index];
}

/** Exponential backoff with up to 25% jitter. `attempt` starts at 1 for the first retry. */
export function retryDelayMs(
  attempt: number,
  random: () => number = Math.random,
  policy?: Partial<RetryPolicy>,
): number {
  const baseMs = policy?.baseDelayMs !== undefined ? normalizeRetryPolicy({ ...DEFAULT_RETRY_POLICY, ...policy }).baseDelayMs : RETRY_BASE_MS;
  const maxMs = policy?.maxDelayMs !== undefined ? normalizeRetryPolicy({ ...DEFAULT_RETRY_POLICY, ...policy }).maxDelayMs : RETRY_MAX_MS;
  const base = Math.min(maxMs, baseMs * 2 ** Math.max(0, attempt - 1));
  return Math.round(base * (0.75 + random() * 0.5));
}

/** Resolves after `ms`, or rejects with an AbortError as soon as the signal aborts. */
export function abortableSleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const abort = () => {
      clearTimeout(timer);
      reject(Object.assign(new Error('Aborted'), { name: 'AbortError' }));
    };
    if (signal.aborted) return abort();
    timer = setTimeout(() => {
      signal.removeEventListener('abort', abort);
      resolve();
    }, ms);
    signal.addEventListener('abort', abort, { once: true });
  });
}
