import type { ModelPricing } from '../src/types/model';

/**
 * Published list prices (USD per million tokens) for official first-party API models whose `/models`
 * endpoints do not report pricing. This is only a fallback: live provider pricing always wins, and a
 * model that is not recognised here stays unpriced (`undefined`) — a rate is never invented, and
 * never defaulted to $0, for custom, fine-tuned or unreleased models.
 *
 * Standard (non-batch, non-priority, non-peak-discount) rates. Cache-read / cache-write rates are
 * included where the vendor publishes them.
 */

type Rates = Omit<ModelPricing, 'source'>;
type Rule = [test: RegExp, rates: Rates];

const priced = (rates: Rates): ModelPricing => ({ source: 'provider', ...rates });

const exact = (...ids: string[]) => new RegExp(`^(?:${ids.map((id) => id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})$`);

// ------------------------------------------------------------------ Anthropic

const anthropic = (inputPerM: number, outputPerM: number): Rates => ({
  inputPerM,
  outputPerM,
  cacheReadPerM: Number((inputPerM * 0.1).toFixed(4)),
  cacheWritePerM: Number((inputPerM * 1.25).toFixed(4)),
  cacheWrite1hPerM: Number((inputPerM * 2).toFixed(4)),
});

function anthropicPricing(rawId: string): Rates | undefined {
  const id = rawId.replace(/-latest$/, '').replace(/-\d{8}$/, '');
  // claude-opus-4-5, claude-sonnet-4, claude-haiku-4-5  /  claude-3-5-sonnet, claude-3-haiku
  const next = id.match(/^claude-(opus|sonnet|haiku)-(\d+)(?:-(\d{1,2}))?$/);
  const old = id.match(/^claude-(\d+)(?:-(\d{1,2}))?-(opus|sonnet|haiku)$/);
  const family = next?.[1] ?? old?.[3];
  const major = next?.[2] ?? old?.[1];
  const minor = next?.[3] ?? old?.[2] ?? '0';
  if (!family || !major) return undefined;
  const version = Number(major) + Number(minor) / 10;
  if (family === 'opus') {
    if (version >= 4.5 && version < 5) return anthropic(5, 25);
    if (version === 3 || version === 4 || version === 4.1) return anthropic(15, 75);
  } else if (family === 'sonnet') {
    if ([3, 3.5, 3.7].includes(version) || (version >= 4 && version < 5)) return anthropic(3, 15);
  } else if (family === 'haiku') {
    if (version >= 4.5 && version < 5) return anthropic(1, 5);
    if (version === 3.5) return anthropic(0.8, 4);
    if (version === 3) return { ...anthropic(0.25, 1.25), cacheReadPerM: 0.03, cacheWritePerM: 0.3, cacheWrite1hPerM: 0.5 };
  }
  return undefined;
}

// ------------------------------------------------------------------ OpenAI

const OPENAI: Rule[] = [
  [exact('gpt-5', 'gpt-5-chat-latest', 'gpt-5-codex', 'gpt-5.1', 'gpt-5.1-chat-latest', 'gpt-5.1-codex'), { inputPerM: 1.25, outputPerM: 10, cacheReadPerM: 0.125 }],
  [exact('gpt-5-mini', 'gpt-5.1-codex-mini'), { inputPerM: 0.25, outputPerM: 2, cacheReadPerM: 0.025 }],
  [exact('gpt-5-nano'), { inputPerM: 0.05, outputPerM: 0.4, cacheReadPerM: 0.005 }],
  [exact('gpt-5-pro'), { inputPerM: 15, outputPerM: 120 }],
  [exact('gpt-5.2', 'gpt-5.2-chat-latest', 'gpt-5.2-codex'), { inputPerM: 1.75, outputPerM: 14, cacheReadPerM: 0.175 }],
  [exact('gpt-4.1'), { inputPerM: 2, outputPerM: 8, cacheReadPerM: 0.5 }],
  [exact('gpt-4.1-mini'), { inputPerM: 0.4, outputPerM: 1.6, cacheReadPerM: 0.1 }],
  [exact('gpt-4.1-nano'), { inputPerM: 0.1, outputPerM: 0.4, cacheReadPerM: 0.025 }],
  [exact('gpt-4o'), { inputPerM: 2.5, outputPerM: 10, cacheReadPerM: 1.25 }],
  [exact('chatgpt-4o-latest'), { inputPerM: 5, outputPerM: 15 }],
  [exact('gpt-4o-mini'), { inputPerM: 0.15, outputPerM: 0.6, cacheReadPerM: 0.075 }],
  [exact('gpt-4-turbo'), { inputPerM: 10, outputPerM: 30 }],
  [exact('gpt-4', 'gpt-4-0613'), { inputPerM: 30, outputPerM: 60 }],
  [exact('gpt-3.5-turbo', 'gpt-3.5-turbo-0125'), { inputPerM: 0.5, outputPerM: 1.5 }],
  [exact('o1'), { inputPerM: 15, outputPerM: 60, cacheReadPerM: 7.5 }],
  [exact('o1-mini', 'o3-mini'), { inputPerM: 1.1, outputPerM: 4.4, cacheReadPerM: 0.55 }],
  [exact('o1-pro'), { inputPerM: 150, outputPerM: 600 }],
  [exact('o3'), { inputPerM: 2, outputPerM: 8, cacheReadPerM: 0.5 }],
  [exact('o3-pro'), { inputPerM: 20, outputPerM: 80 }],
  [exact('o4-mini'), { inputPerM: 1.1, outputPerM: 4.4, cacheReadPerM: 0.275 }],
];

/** Dated snapshots share the base model's price, except the one that was priced differently. */
function openaiPricing(rawId: string): Rates | undefined {
  if (rawId === 'gpt-4o-2024-05-13') return { inputPerM: 5, outputPerM: 15 };
  const id = rawId.replace(/-\d{4}-\d{2}-\d{2}$/, '');
  return OPENAI.find(([test]) => test.test(id))?.[1];
}

// ------------------------------------------------------------------ Google Gemini

const GEMINI: Rule[] = [
  [
    /^gemini-2\.5-pro$/,
    { inputPerM: 1.25, outputPerM: 10, cacheReadPerM: 0.125, longPrompt: { abovePromptTokens: 200_000, inputPerM: 2.5, outputPerM: 15, cacheReadPerM: 0.25 } },
  ],
  [/^gemini-2\.5-flash(?:-preview(?:-\d{2}-\d{4})?)?$/, { inputPerM: 0.3, outputPerM: 2.5, cacheReadPerM: 0.03 }],
  [/^gemini-2\.5-flash-lite(?:-preview(?:-\d{2}-\d{4})?)?$/, { inputPerM: 0.1, outputPerM: 0.4, cacheReadPerM: 0.01 }],
  [/^gemini-2\.0-flash$/, { inputPerM: 0.1, outputPerM: 0.4, cacheReadPerM: 0.025 }],
  [/^gemini-2\.0-flash-lite$/, { inputPerM: 0.075, outputPerM: 0.3 }],
  [
    /^gemini-3-pro-preview$/,
    { inputPerM: 2, outputPerM: 12, cacheReadPerM: 0.2, longPrompt: { abovePromptTokens: 200_000, inputPerM: 4, outputPerM: 18, cacheReadPerM: 0.4 } },
  ],
  [/^gemini-3-flash-preview$/, { inputPerM: 0.5, outputPerM: 3, cacheReadPerM: 0.05 }],
];

function geminiPricing(rawId: string): Rates | undefined {
  const id = rawId.replace(/^models\//, '').replace(/-00\d$/, '');
  return GEMINI.find(([test]) => test.test(id))?.[1];
}

// ------------------------------------------------------------------ DeepSeek

// deepseek-chat / deepseek-reasoner: DeepSeek-V3.2 list price. deepseek-v4-pro / deepseek-(v4-)flash: standard
// (peak-hour) rate; DeepSeek halves it off-peak, so this is the conservative upper bound.
const DEEPSEEK_SNAPSHOT = '(?:-(?:vision-exp|exp|preview)|-\\d{4}(?:-\\d{2}-\\d{2}|\\d{4})?)?';
const DEEPSEEK_V4_PRO = new RegExp(`^deepseek-v4(?:\\.\\d+)?-pro${DEEPSEEK_SNAPSHOT}$`);
const DEEPSEEK_V4_FLASH = new RegExp(`^deepseek-(?:v4(?:\\.\\d+)?-flash|flash)${DEEPSEEK_SNAPSHOT}$`);

function deepseekPricing(id: string): Rates | undefined {
  if (id === 'deepseek-chat' || id === 'deepseek-reasoner') return { inputPerM: 0.28, outputPerM: 0.42, cacheReadPerM: 0.028 };
  if (DEEPSEEK_V4_PRO.test(id)) return { inputPerM: 1.32, outputPerM: 3.96, cacheReadPerM: 0.044 };
  if (DEEPSEEK_V4_FLASH.test(id)) return { inputPerM: 0.3, outputPerM: 1.2, cacheReadPerM: 0.006 };
  return undefined;
}

// ------------------------------------------------------------------ Lookup

/**
 * Published API list price for an official model, or undefined when the model is not one we can
 * price with confidence (custom, fine-tuned, local, gateway-routed or newly released models).
 */
export function knownApiPricing(providerId: string, modelId: string): ModelPricing | undefined {
  if (typeof modelId !== 'string' || !modelId) return undefined;
  const id = modelId.trim().toLowerCase();
  let rates: Rates | undefined;
  switch (providerId) {
    case 'anthropic': rates = anthropicPricing(id); break;
    case 'openai': rates = openaiPricing(id); break;
    case 'google': rates = geminiPricing(id); break;
    case 'deepseek': rates = deepseekPricing(id); break;
    default: rates = undefined;
  }
  return rates ? priced(rates) : undefined;
}

/** Keeps live provider pricing when present; otherwise attaches the published fallback, if any. */
export function withKnownPricing<T extends { providerId: string; id: string; pricing?: ModelPricing }>(model: T): T {
  if (model.pricing) return model;
  const pricing = knownApiPricing(model.providerId, model.id);
  return pricing ? { ...model, pricing } : model;
}
