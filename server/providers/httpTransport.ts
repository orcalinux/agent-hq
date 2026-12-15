import { providerFetch } from '../network';

/** Formats a provider HTTP error status and optional JSON/text body into a user-facing message. */
export function describeHttpError(status: number, body: unknown): string {
  const msg =
    (body as { error?: { message?: string } })?.error?.message ||
    (body as { error?: string })?.error ||
    (body as { message?: string })?.message ||
    (typeof body === 'string' ? body.slice(0, 200) : '');
  const prefix =
    status === 401 || status === 403
      ? 'Authentication failed'
      : status === 402
        ? 'Insufficient balance or payment required'
        : status === 404
          ? 'Not found'
          : status === 429
            ? 'Rate limited or out of quota'
            : `HTTP ${status}`;
  return msg ? `${prefix}: ${typeof msg === 'string' ? msg : JSON.stringify(msg)}` : prefix;
}

/** Issues a JSON HTTP request with timeout handling and normalized provider errors. */
export async function httpJson(url: string, init: RequestInit & { timeoutMs?: number } = {}): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), init.timeoutMs ?? 10_000);
  try {
    const res = await providerFetch(url, { ...init, signal: init.signal ?? controller.signal });
    const text = await res.text();
    let body: unknown = undefined;
    try {
      body = text ? JSON.parse(text) : undefined;
    } catch {
      body = text;
    }
    if (!res.ok) throw new Error(describeHttpError(res.status, body));
    return body;
  } catch (err) {
    if ((err as Error).name === 'AbortError') throw new Error(`Request to ${new URL(url).host} timed out.`);
    if ((err as Error).message?.startsWith('fetch failed')) throw new Error(`Could not reach ${new URL(url).host}.`);
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

/** Reads UTF-8 newline-delimited chunks from a fetch response stream and cancels cleanly on exit. */
export async function* readLines(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let idx: number;
      while ((idx = buffer.indexOf('\n')) >= 0) {
        yield buffer.slice(0, idx).replace(/\r$/, '');
        buffer = buffer.slice(idx + 1);
      }
    }
    if (buffer.trim()) yield buffer;
  } finally {
    try {
      await reader.cancel();
    } catch {
      /* ignore cancel errors on closing streams */
    }
    try {
      reader.releaseLock();
    } catch {
      /* ignore */
    }
  }
}

/** Yields `data:` payloads from a Server-Sent Events stream. */
export async function* readSseData(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  for await (const line of readLines(body)) {
    if (line.startsWith('data:')) yield line.slice(5).trim();
  }
}

/** Sends a streaming JSON POST request and returns the response body stream. */
export async function streamingPost(
  url: string,
  headers: Record<string, string>,
  payload: unknown,
  signal: AbortSignal,
  onResponse?: (res: Response) => void,
): Promise<ReadableStream<Uint8Array>> {
  let res: Response;
  try {
    res = await providerFetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(payload),
      signal,
    });
  } catch (err) {
    if ((err as Error).name === 'AbortError') throw err;
    throw new Error(`Could not reach ${new URL(url).host}.`);
  }
  if (!res.ok || !res.body) {
    const text = await res.text().catch(() => '');
    let body: unknown = text;
    try {
      body = JSON.parse(text);
    } catch {
      // keep text
    }
    throw new Error(describeHttpError(res.status, body));
  }
  onResponse?.(res);
  return res.body;
}
