import { streamChat, type ChatImagePayload } from '@/api/client';
import { canonicalizeAgentModels, resolveAgentModel } from '@/store/useAgentStore';
import { pricingFor, useConnectionsStore } from '@/store/useConnectionsStore';
import {
  calculateTokenCostUSD,
  providerOfRef,
  type AgentProfile,
  type ChatImageAttachment,
  type ChatUsage,
} from '@/types';
import { usageCounts } from '@/utils/usage';
import { EXHAUSTED_COOLDOWN_MS, isModelExhausted, isProviderExhausted, isQuotaError, pickFallbackModel, quotaResetAt, quotaScopeKey } from '../failover';
import { fallbackForTier } from '../modelRouting';
import { truncate } from '../orchestratorParsing';
import { abortableSleep, isNetworkOutageError, isTransientError, normalizeMaxRetries, retryDelayMs } from '../retry';
import {
  agentsState,
  currentMission,
  enforceLimits,
  getRunController,
  getRunGuard,
  isAbort,
  runTotals,
} from './state';

/**
 * Agent HQ talks to models as plain text. Gateways and CLIs that wrap an agent (Magpie with a Claude Code or
 * Codex account, the Claude CLI) may still offer the model their own tools; a model that tries one leaks the
 * tool call into the answer as markup. Every request says so up front.
 */
export const TEXT_ONLY_NOTICE =
  'Environment: you are answering inside Agent HQ as plain text. You have no tools here: do not call tools, run commands, browse, or write tool-call markup such as <invoke> or <function_calls>. Everything you need (project files, task context) is included in this conversation; if something is missing, say what you would need.';

export interface CallResult {
  text: string;
  usage?: ChatUsage;
  latencyMs: number;
  model: string;
}

export function toChatImages(attachments?: ChatImageAttachment[]): ChatImagePayload[] | undefined {
  const valid = (attachments ?? []).filter((img) => Boolean(img.data));
  return valid.length ? valid.map((img) => ({ mimeType: img.mimeType, data: img.data, name: img.name })) : undefined;
}

export async function callAgent(
  agent: AgentProfile,
  args: {
    system: string;
    messages: Array<{ role: 'user' | 'assistant'; content: string; images?: ChatImagePayload[] }>;
    signal: AbortSignal;
    onDelta?: (full: string) => void;
    note: string;
    countInRun?: boolean;
    modelOverride?: string;
    toolNotice?: string;
  },
): Promise<CallResult> {
  const { roleDefaults } = agentsState();
  let model = args.modelOverride || resolveAgentModel(agent, roleDefaults);
  if (!model) {
    throw new Error(`${agent.name} has no model. Assign one in Agents or set a ${agent.role} default in Connections & Models.`);
  }
  const conns = useConnectionsStore.getState;
  const reroute = (reason: string): boolean => {
    const order = agentsState().failoverOrder;
    const isUnavailableModel = (ref: string) => isModelExhausted(conns().exhausted, ref);
    const fallback = fallbackForTier(conns().providers, model, (id) => isProviderExhausted(conns().exhausted, id), order, isUnavailableModel)
      ?? pickFallbackModel(conns().providers, conns().exhausted, model, Date.now(), order);
    if (!fallback) return false;
    agentsState().logActivity({
      kind: 'info',
      level: 'warn',
      agentId: agent.id,
      text: `${reason} — ${agent.name} switched from ${model} to ${fallback}`,
      model: fallback,
    });
    model = fallback;
    return true;
  };
  const guard = args.countInRun ? getRunGuard() : null;
  const pauseForQuota = (provider: string, resetAt: number, resetKnown: boolean): never => {
    const until = new Date(resetAt).toLocaleString();
    const message = `${provider} usage limit reached. ${resetKnown ? `Resets ${until}` : `Reset time was not supplied; try again after ${until}`}. Finished work is kept. Resume after the limit resets or connect another provider.`;
    if (guard) {
      guard.providerLimit ??= { provider, resetAt, resetKnown };
      getRunController()?.abort();
      throw Object.assign(new Error(message), { name: 'AbortError' });
    }
    throw new Error(message);
  };
  const pauseForNetwork = (provider: string, lastError: string): never => {
    const message = `Connection lost while reaching ${provider}: ${lastError}`;
    if (guard) {
      guard.networkOutage ??= {
        provider,
        lastError: truncate(lastError, 240),
        since: Date.now(),
        checks: 0,
      };
      getRunController()?.abort();
      throw Object.assign(new Error(message), { name: 'AbortError' });
    }
    throw Object.assign(new Error(lastError), { networkOutage: true, provider });
  };
  if (guard) {
    enforceLimits(guard, agent.id);
    guard.callsByAgent[agent.id] = (guard.callsByAgent[agent.id] ?? 0) + 1;
  }
  if (isModelExhausted(conns().exhausted, model)) {
    const scope = quotaScopeKey(model) ?? providerOfRef(model)!;
    if (!reroute(`${scope} is out of credit or rate limited`)) {
      const providerId = providerOfRef(model)!;
      const exhausted = conns().exhausted;
      const blockingKey = isProviderExhausted(exhausted, providerId) ? providerId : scope;
      const previousLimit = currentMission()?.providerLimit;
      pauseForQuota(blockingKey, exhausted[blockingKey], previousLimit?.provider === blockingKey && previousLimit.resetKnown);
    }
  }
  let result: Awaited<ReturnType<typeof streamChat>>;
  let transientRetries = 0;
  for (;;) {
    if (args.signal.aborted) throw Object.assign(new Error('Aborted'), { name: 'AbortError' });
    let full = '';
    try {
      result = await streamChat({
        model,
        system: `${args.system}\n\n${args.toolNotice ? 'Environment: reply as plain text. You have no built-in provider tools, shell or browser. Use only the host-mediated requests described below.' + args.toolNotice : TEXT_ONLY_NOTICE}`,
        messages: args.messages,
        signal: args.signal,
        onDelta: (t) => {
          full += t;
          args.onDelta?.(full);
        },
      });
      if (result.models?.length) {
        const providerId = providerOfRef(model);
        useConnectionsStore.setState((state) => ({
          providers: state.providers.map((provider) => (provider.id === providerId ? { ...provider, models: result.models! } : provider)),
        }));
        canonicalizeAgentModels(result.models);
      }
      break;
    } catch (err) {
      const message = (err as Error).message ?? '';
      if (isAbort(err)) throw err;
      if (!isQuotaError(message)) {
        const offlineNow = typeof navigator !== 'undefined' && navigator.onLine === false;
        const networkFailure = isNetworkOutageError(message) || offlineNow;
        if (offlineNow && guard) {
          pauseForNetwork(providerOfRef(model) ?? model, message || 'Browser reported offline state.');
        }
        const maxRetries = normalizeMaxRetries(agentsState().maxTransientRetries);
        if (!isTransientError(message) || transientRetries >= maxRetries) {
          if (networkFailure) {
            pauseForNetwork(providerOfRef(model) ?? model, message);
          }
          throw err;
        }
        transientRetries += 1;
        const delay = retryDelayMs(transientRetries);
        agentsState().logActivity({
          kind: 'info',
          level: 'warn',
          agentId: agent.id,
          text: `${providerOfRef(model)} had a temporary error (${truncate(message, 100)}). Retrying in ${Math.round(delay / 100) / 10}s (${transientRetries} of ${maxRetries}).`,
          model,
        });
        await abortableSleep(delay, args.signal);
        continue;
      }
      const failedProvider = providerOfRef(model);
      const failedScope = quotaScopeKey(model) ?? failedProvider;
      const parsedReset = quotaResetAt(message);
      const resetAt = parsedReset ?? Date.now() + EXHAUSTED_COOLDOWN_MS;
      if (failedScope) conns().markExhausted(failedScope, resetAt);
      if (!reroute(`${failedScope} reported: ${truncate(message, 120)}`)) pauseForQuota(failedScope ?? model, resetAt, parsedReset !== null);
    }
  }
  const { providers, userPricing } = useConnectionsStore.getState();
  const usage = result.usage;
  const served = result.servedModel ?? model;
  const pricing = pricingFor(providers, userPricing, served);
  const cost = usage
    ? calculateTokenCostUSD(pricing, usage.inputTokens ?? 0, usage.outputTokens ?? 0, usage)
    : null;
  agentsState().recordAgentCall(agent.id, { model: served, usage, costUSD: usage ? cost : null, referenceCost: pricing?.source === 'account', note: args.note });
  if (args.countInRun) {
    const { prompt, completion, total } = usageCounts(usage);
    runTotals.promptTokens += prompt;
    runTotals.completionTokens += completion;
    runTotals.otherTokens += total - prompt - completion;
    if (cost === null || !usage) runTotals.unpricedTokens += total;
    else runTotals.costUSD += cost;
    if (guard && usage) {
      guard.tokensByAgent[agent.id] = (guard.tokensByAgent[agent.id] ?? 0) + total;
      if (cost !== null) guard.costByAgent[agent.id] = (guard.costByAgent[agent.id] ?? 0) + cost;
    }
  }
  if (guard) enforceLimits(guard, agent.id, { skipCalls: true });
  return { ...result, model: served };
}
