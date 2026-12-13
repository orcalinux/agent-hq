import type { ProviderId, StoredConnection } from './config';

const CLOUD_ORIGINS = new Set([
  'https://api.anthropic.com',
  'https://api.openai.com',
  'https://generativelanguage.googleapis.com',
  'https://api.deepseek.com',
  'https://openrouter.ai',
]);

export const PROVIDER_PROBE_ORIGINS: Record<'anthropic' | 'openai' | 'google' | 'deepseek' | 'openrouter', string> = {
  anthropic: 'https://api.anthropic.com',
  openai: 'https://api.openai.com',
  google: 'https://generativelanguage.googleapis.com',
  deepseek: 'https://api.deepseek.com',
  openrouter: 'https://openrouter.ai',
};

function httpUrl(value: string): URL {
  const url = new URL(value);
  if ((url.protocol !== 'http:' && url.protocol !== 'https:') || url.username || url.password || url.hash) {
    throw new Error('Use an http(s) endpoint without credentials or a fragment.');
  }
  return url;
}

function trustedOrigins(): Set<string> {
  return new Set((process.env.AGENT_HQ_ALLOWED_ENDPOINTS || '').split(',').filter((entry) => entry.trim()).map((entry) => {
    const url = httpUrl(entry.trim());
    if (url.pathname !== '/' || url.search) throw new Error('AGENT_HQ_ALLOWED_ENDPOINTS must contain origins only.');
    return url.origin;
  }));
}

function isLoopbackHost(hostname: string): boolean {
  return hostname === '127.0.0.1' || hostname === '[::1]' || hostname === 'localhost';
}

export function validateEndpoint(value: string): string {
  const url = httpUrl(value);
  if (url.search) throw new Error('Endpoint URLs must not contain a query string.');
  if (!isLoopbackHost(url.hostname) && !trustedOrigins().has(url.origin)) {
    throw new Error('Remote endpoints must be explicitly trusted in AGENT_HQ_ALLOWED_ENDPOINTS (comma-separated http(s) origins).');
  }
  return url.href.replace(/\/+$/, '');
}

export function endpointFromHost(value: string | undefined, fallback: string): string {
  const endpoint = value?.trim() || fallback;
  return validateEndpoint(/^https?:\/\//.test(endpoint) ? endpoint : `http://${endpoint}`);
}

export function checkedRequestUrl(value: string): URL {
  const url = httpUrl(value);
  if (!CLOUD_ORIGINS.has(url.origin) && !isLoopbackHost(url.hostname) && !trustedOrigins().has(url.origin)) {
    throw new Error('The request destination is not an approved provider endpoint.');
  }
  return url;
}

export async function providerFetch(value: string, init: RequestInit = {}): Promise<Response> {
  const url = checkedRequestUrl(value);
  return fetch(url, { ...init, redirect: 'error' });
}

export async function probeUrlReachable(
  value: string,
  timeoutMs = 4_000,
  fetchImpl: typeof fetch = fetch,
): Promise<{ ok: boolean; status?: number; error?: string; latencyMs: number }> {
  const url = checkedRequestUrl(value);
  const boundedTimeout =
    typeof timeoutMs === 'number' && Number.isFinite(timeoutMs) && timeoutMs >= 1_000 && timeoutMs <= 10_000
      ? Math.round(timeoutMs)
      : 4_000;
  const started = Date.now();
  try {
    const res = await fetchImpl(url, {
      method: 'HEAD',
      redirect: 'manual',
      signal: AbortSignal.timeout(boundedTimeout),
    });
    try {
      await res.body?.cancel?.();
    } catch {
      // Ignore response stream cancellation errors on probe.
    }
    return { ok: true, status: res.status, latencyMs: Date.now() - started };
  } catch (err) {
    return {
      ok: false,
      error: (err as Error)?.message || 'Network probe failed.',
      latencyMs: Date.now() - started,
    };
  }
}

export async function probeProviderConnectivity(opts: {
  providerId?: ProviderId;
  connections: Partial<Record<ProviderId, StoredConnection>>;
  magpieUrl?: string;
  ollamaUrl?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}): Promise<{ online: boolean; checked: string[]; latencyMs: number; error?: string }> {
  const started = Date.now();
  const checked: string[] = [];
  const timeoutMs = opts.timeoutMs ?? 4_000;
  const fetchImpl = opts.fetchImpl ?? fetch;

  const probe = async (target: string) => {
    checked.push(target);
    return probeUrlReachable(target, timeoutMs, fetchImpl);
  };

  if (opts.providerId === 'ollama') {
    const base = endpointFromHost(opts.connections.ollama?.endpointUrl || opts.ollamaUrl, 'http://127.0.0.1:11434');
    const res = await probe(`${base}/api/tags`);
    return {
      online: res.ok,
      checked,
      latencyMs: Date.now() - started,
      ...(res.ok ? {} : { error: res.error }),
    };
  }

  if (opts.providerId === 'magpie') {
    const base = endpointFromHost(opts.connections.magpie?.endpointUrl || opts.magpieUrl, 'http://127.0.0.1:3425');
    const gatewayRes = await probe(`${base}/v1/models`);
    if (!gatewayRes.ok) {
      return {
        online: false,
        checked,
        latencyMs: Date.now() - started,
        error: gatewayRes.error || 'Magpie gateway is unreachable.',
      };
    }
    let lastError: string | undefined;
    for (const origin of [PROVIDER_PROBE_ORIGINS.openai, PROVIDER_PROBE_ORIGINS.anthropic]) {
      const wanRes = await probe(origin);
      if (wanRes.ok) {
        return { online: true, checked, latencyMs: Date.now() - started };
      }
      lastError = wanRes.error;
    }
    return {
      online: false,
      checked,
      latencyMs: Date.now() - started,
      error: lastError || 'Internet connection is unreachable.',
    };
  }

  if (opts.providerId && opts.providerId in PROVIDER_PROBE_ORIGINS) {
    const origin = PROVIDER_PROBE_ORIGINS[opts.providerId as keyof typeof PROVIDER_PROBE_ORIGINS];
    const res = await probe(origin);
    return {
      online: res.ok,
      checked,
      latencyMs: Date.now() - started,
      ...(res.ok ? {} : { error: res.error }),
    };
  }

  const candidates: string[] = [];
  const pushUnique = (origin: string | undefined) => {
    if (origin && !candidates.includes(origin)) candidates.push(origin);
  };
  for (const id of Object.keys(opts.connections) as ProviderId[]) {
    if (opts.connections[id] && id in PROVIDER_PROBE_ORIGINS) {
      pushUnique(PROVIDER_PROBE_ORIGINS[id as keyof typeof PROVIDER_PROBE_ORIGINS]);
    }
  }
  pushUnique(PROVIDER_PROBE_ORIGINS.openai);
  pushUnique(PROVIDER_PROBE_ORIGINS.anthropic);

  let lastError: string | undefined;
  for (const origin of candidates) {
    const res = await probe(origin);
    if (res.ok) {
      return { online: true, checked, latencyMs: Date.now() - started };
    }
    lastError = res.error;
  }
  return {
    online: false,
    checked,
    latencyMs: Date.now() - started,
    error: lastError || 'All network probes failed.',
  };
}
