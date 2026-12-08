import type { AIModelId, AIProviderId, ProviderState } from '@/types';
import { providerOfRef } from '@/types';

export const EXHAUSTED_COOLDOWN_MS = 30 * 60 * 1000;

export const DEFAULT_FAILOVER_ORDER: AIProviderId[] = [
  'anthropic',
  'openai',
  'google',
  'deepseek',
  'openrouter',
  'magpie',
  'ollama',
];

const KNOWN_PROVIDERS = new Set<string>(DEFAULT_FAILOVER_ORDER);

export function normalizeFailoverOrder(input: unknown): AIProviderId[] {
  const raw = Array.isArray(input) ? input : [];
  const seen = new Set<AIProviderId>();
  const out: AIProviderId[] = [];
  for (const item of raw) {
    if (typeof item === 'string' && KNOWN_PROVIDERS.has(item) && !seen.has(item as AIProviderId)) {
      const id = item as AIProviderId;
      seen.add(id);
      out.push(id);
    }
  }
  for (const id of DEFAULT_FAILOVER_ORDER) {
    if (!seen.has(id)) out.push(id);
  }
  return out;
}

const QUOTA_PATTERNS = [
  /\b402\b/,
  /\b429\b/,
  /rate.?limit/i,
  /quota/i,
  /insufficient[_ ]?(funds|credit|quota|balance)/i,
  /payment required/i,
  /credit balance/i,
  /billing/i,
  /usage limit/i,
  /limit reached/i,
  /(?:hit|reached) your .{0,40}limit/i,
  /usage_limit_reached/i,
  /out of (credits|usage)/i,
  /exceeded your (current )?(quota|limit)/i,
  /resource.?exhausted/i,
  /overloaded/i,
];

/** True when an error message looks like exhausted credit, quota or rate limit rather than a bug. */
export function isQuotaError(message: string): boolean {
  return QUOTA_PATTERNS.some((re) => re.test(message));
}

export function quotaResetAt(message: string, now = Date.now()): number | null {
  const relative = message.match(/(?:resets?|retry|try again)\s+(?:after|in)\s+((?:\d+(?:\.\d+)?\s*(?:days?|d|hours?|hrs?|h|minutes?|mins?|m|seconds?|secs?|s)(?![a-z])\s*)+)/i);
  if (relative) {
    let duration = 0;
    for (const part of relative[1].matchAll(/(\d+(?:\.\d+)?)\s*(d(?:ays?)?|h(?:ours?|rs?)?|m(?:inutes?|ins?)?|s(?:econds?|ecs?)?)(?![a-z])/gi)) {
      duration += Number(part[1]) * ({ d: 86_400_000, h: 3_600_000, m: 60_000, s: 1000 }[part[2][0].toLowerCase()] ?? 0);
    }
    if (duration > 0) return now + duration;
  }
  const absolute = message.match(/(?:resets?|try again)\s+(?:at\s+)?(\d{1,2})(?::(\d{2})\s*(am|pm)?|\s*(am|pm))\b(?:\s*\(([^)]+)\))?/i);
  if (!absolute) return null;
  let hour = Number(absolute[1]);
  const minute = Number(absolute[2] ?? 0);
  const ampm = absolute[3] ?? absolute[4];
  const zone = absolute[5];
  if (minute > 59 || (ampm ? hour < 1 || hour > 12 : hour > 23)) return null;
  if (ampm) hour = hour % 12 + (ampm.toLowerCase() === 'pm' ? 12 : 0);
  try {
    const formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: zone ?? Intl.DateTimeFormat().resolvedOptions().timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
    });
    const localTime = (timestamp: number) => {
      const parts = Object.fromEntries(formatter.formatToParts(timestamp).map((part) => [part.type, part.value]));
      return Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour), Number(parts.minute), Number(parts.second));
    };
    const date = new Date(localTime(now));
    for (let day = 0; day < 2; day++) {
      const target = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() + day, hour, minute);
      let candidate = target;
      for (let pass = 0; pass < 3; pass++) candidate += target - localTime(candidate);
      if (candidate > now) return candidate;
    }
  } catch {
    return null;
  }
  return null;
}

export type ExhaustedMap = Record<string, number>;

/** Quota bucket for a model ref: Magpie sub-vendors (`magpie:codex`, `magpie:claude`, …) fail independently of siblings. */
export function quotaScopeKey(ref: AIModelId): string | null {
  if (typeof ref === 'string' && ref.startsWith('magpie:')) {
    const id = ref.slice('magpie:'.length);
    const slash = id.indexOf('/');
    if (slash > 0) {
      const vendor = id.slice(0, slash);
      if (vendor && vendor !== 'group') return `magpie:${vendor}`;
    }
  }
  return providerOfRef(ref);
}

export function isProviderExhausted(exhausted: ExhaustedMap, providerId: string | null, now = Date.now()): boolean {
  return Boolean(providerId && exhausted[providerId] && exhausted[providerId] > now);
}

export function isModelExhausted(exhausted: ExhaustedMap, ref: AIModelId, now = Date.now()): boolean {
  return isProviderExhausted(exhausted, providerOfRef(ref), now)
    || isProviderExhausted(exhausted, quotaScopeKey(ref), now);
}

/**
 * Pick a replacement model: when one upstream vendor inside Magpie hits quota (`magpie:codex/*`),
 * first check healthy non-group peers from other vendors on Magpie before falling back across providers.
 */
export function pickFallbackModel(
  providers: ProviderState[],
  exhausted: ExhaustedMap,
  failedRef: AIModelId,
  now = Date.now(),
  preferredOrder?: readonly AIProviderId[],
): AIModelId | null {
  const failedProvider = providerOfRef(failedRef);
  const failedScope = quotaScopeKey(failedRef);
  if (failedProvider === 'magpie' && failedScope && failedScope !== 'magpie' && !isProviderExhausted(exhausted, 'magpie', now)) {
    const magpie = providers.find((p) => p.id === 'magpie' && p.connection);
    const intraPeer = magpie?.models.find(
      (model) => model.selectable !== false
        && !model.id.startsWith('group/agenthq-')
        && quotaScopeKey(model.ref) !== failedScope
        && !isModelExhausted(exhausted, model.ref, now),
    );
    if (intraPeer) return intraPeer.ref;
  }
  const rankMap = preferredOrder?.length
    ? new Map(normalizeFailoverOrder(preferredOrder).map((id, idx) => [id, idx]))
    : null;
  const candidates = providers
    .filter((p) => p.connection && p.id !== failedProvider && !isProviderExhausted(exhausted, p.id, now)
      && p.models.some((model) => model.selectable !== false && !isModelExhausted(exhausted, model.ref, now)))
    .sort((a, b) => (
      rankMap
        ? (rankMap.get(a.id) ?? 999) - (rankMap.get(b.id) ?? 999)
        : Number(a.id === 'ollama') - Number(b.id === 'ollama')
    ));
  return candidates[0]?.models.find((model) => model.selectable !== false && !isModelExhausted(exhausted, model.ref, now))?.ref ?? null;
}
