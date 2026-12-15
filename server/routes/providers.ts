import { checkAgentUpdates } from '../agentUpdates';
import { observeCliModels } from '../cliModelIdentity';
import { getWorkspaceRoot, loadConfig, type ProviderId, updateConfig } from '../config';
import { INSTALL_GUIDES, installCommandFor } from '../installers';
import { GROUP_ROUTINGS, MANAGED_GROUPS, magpieQuotas, removeGroups, syncGroups, type GroupRouting, type ManagedGroup } from '../magpieControl';
import { endpointFromHost, probeProviderConnectivity, providerFetch } from '../network';
import {
  chat,
  type ChatMessage,
  DETECTED_CLIS,
  detectCli,
  discoverModels,
  envKeyFor,
  magpieEndpoint,
  PROVIDERS,
  verifyConnection,
} from '../providers';
import {
  buildConnection,
  ensureModels,
  HttpError,
  isProviderId,
  modelCache,
  publicConnection,
  readJson,
  resolveModelRef,
  type RouteHandler,
  send,
  startSseStream,
} from './http';

const ALLOWED_CHAT_IMAGE_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);
const MAX_IMAGES_PER_MESSAGE = 6;
const MAX_IMAGES_PER_CHAT = 12;
const MAX_IMAGE_BASE64_CHARS = 7 * 1024 * 1024;
const BASE64_RE = /^[A-Za-z0-9+/=\r\n]+$/;

function sanitizeChatMessages(rawMessages: unknown): ChatMessage[] {
  const messages = Array.isArray(rawMessages) ? (rawMessages as ChatMessage[]) : [];
  if (!messages.length) throw new HttpError(400, 'No messages.');
  let totalImages = 0;
  const sanitizedMessages: ChatMessage[] = [];
  for (const m of messages) {
    if (!m || typeof m !== 'object' || Array.isArray(m) || (m.role !== 'user' && m.role !== 'assistant') || typeof m.content !== 'string') {
      throw new HttpError(400, 'Invalid message.');
    }
    let cleanImages: ChatMessage['images'];
    if (m.images !== undefined) {
      if (!Array.isArray(m.images) || m.images.length > MAX_IMAGES_PER_MESSAGE) {
        throw new HttpError(400, 'Invalid image attachment.');
      }
      totalImages += m.images.length;
      if (totalImages > MAX_IMAGES_PER_CHAT) {
        throw new HttpError(400, 'Invalid image attachment.');
      }
      cleanImages = m.images.map((img) => {
        if (!img || typeof img !== 'object' || Array.isArray(img)) throw new HttpError(400, 'Invalid image attachment.');
        const mimeType = typeof img.mimeType === 'string' ? img.mimeType : '';
        const rawData = typeof img.data === 'string' ? img.data.replace(/\s+/g, '') : '';
        if (!ALLOWED_CHAT_IMAGE_MIMES.has(mimeType) || !rawData || rawData.length > MAX_IMAGE_BASE64_CHARS || !BASE64_RE.test(rawData)) {
          throw new HttpError(400, 'Invalid image attachment.');
        }
        const cleanName = typeof img.name === 'string' ? img.name.slice(0, 120) : undefined;
        return {
          mimeType: mimeType as NonNullable<ChatMessage['images']>[number]['mimeType'],
          data: rawData,
          ...(cleanName ? { name: cleanName } : {}),
        };
      });
    }
    sanitizedMessages.push({
      role: m.role,
      content: m.content,
      ...(cleanImages?.length ? { images: cleanImages } : {}),
    });
  }
  return sanitizedMessages;
}

const networkProbe: RouteHandler = async (req, res) => {
  const body = await readJson(req);
  let providerId: ProviderId | undefined;
  if (body.providerId !== undefined && body.providerId !== null && body.providerId !== '') {
    if (!isProviderId(body.providerId)) throw new HttpError(400, 'Unknown providerId.');
    providerId = body.providerId;
  }
  const result = await probeProviderConnectivity({
    providerId,
    connections: loadConfig().connections,
    magpieUrl: magpieEndpoint(),
    ollamaUrl: endpointFromHost(process.env.OLLAMA_HOST, 'http://127.0.0.1:11434'),
  });
  send(res, 200, { ok: true, ...result });
};

const listConnections: RouteHandler = async (_req, res) => {
  const providers = await Promise.all(
    PROVIDERS.map(async (p) => ({
      id: p.id,
      name: p.name,
      methods: p.methods,
      envVars: p.envVars,
      envKeyPresent: Boolean(envKeyFor(p.id)),
      cliBinary: p.cliBinary,
      defaultEndpoint: p.id === 'magpie' ? magpieEndpoint() : p.defaultEndpoint,
      docsUrl: p.docsUrl,
      notes: p.notes,
      connection: publicConnection(p.id),
      models: await ensureModels(p.id),
    })),
  );
  send(res, 200, { ok: true, providers });
};

const detectConnections: RouteHandler = async (_req, res) => {
  const clis = await Promise.all(DETECTED_CLIS.map((b) => detectCli(b)));
  let ollama: { reachable: boolean; endpoint: string; models?: number; error?: string };
  const endpoint = endpointFromHost(process.env.OLLAMA_HOST, 'http://127.0.0.1:11434');
  try {
    const r = await providerFetch(`${endpoint}/api/tags`, { signal: AbortSignal.timeout(2500) });
    const data = (await r.json()) as { models?: unknown[] };
    ollama = { reachable: r.ok, endpoint, models: data.models?.length ?? 0 };
  } catch {
    ollama = { reachable: false, endpoint, error: 'Ollama is not running at this address.' };
  }
  const magpieBase = magpieEndpoint();
  let magpie: { reachable: boolean; endpoint: string; models?: number; error?: string };
  try {
    const r = await providerFetch(`${magpieBase}/v1/models`, {
      signal: AbortSignal.timeout(2500),
      headers: process.env.MAGPIE_API_KEY ? { authorization: `Bearer ${process.env.MAGPIE_API_KEY}` } : undefined,
    });
    const data = (await r.json()) as { data?: unknown[] };
    magpie = { reachable: r.ok, endpoint: magpieBase, models: data.data?.length ?? 0 };
  } catch {
    magpie = { reachable: false, endpoint: magpieBase, error: 'The Magpie gateway is not running at this address.' };
  }
  const installs = Object.fromEntries(
    Object.values(INSTALL_GUIDES).map((g) => [g.id, { name: g.name, command: installCommandFor(g.id, process.platform), url: g.url }]),
  );
  send(res, 200, { ok: true, clis, ollama, magpie, installs });
};

const agentUpdates: RouteHandler = async (_req, res) => {
  send(res, 200, await checkAgentUpdates());
};

const getMagpieQuotas: RouteHandler = async (_req, res) => {
  try {
    send(res, 200, { ok: true, quotas: await magpieQuotas() });
  } catch (err) {
    send(res, 200, { ok: false, quotas: [], error: (err as Error).name === 'TimeoutError' ? 'Magpie did not answer in time.' : 'The Magpie gateway is not running.' });
  }
};

const syncMagpieGroups: RouteHandler = async (req, res) => {
  const body = await readJson(req);
  const list = Array.isArray(body.groups) ? body.groups : [];
  const groups: ManagedGroup[] = list.flatMap((g) => {
    if (!g || typeof g !== 'object' || Array.isArray(g)) return [];
    const raw = g as Record<string, unknown>;
    const id = String(raw.id ?? '');
    const routing = String(raw.routing ?? 'usage') as GroupRouting;
    if (!(MANAGED_GROUPS as readonly string[]).includes(id) || !(GROUP_ROUTINGS as readonly string[]).includes(routing)) return [];
    const models = Array.isArray(raw.models) ? raw.models.map(String) : [];
    const weights = raw.weights && typeof raw.weights === 'object' ? Object.fromEntries(Object.entries(raw.weights as Record<string, unknown>).map(([k, v]) => [k, Number(v)])) : undefined;
    return [{ id, routing, models, ...(weights ? { weights } : {}) }];
  });
  if (!groups.length) throw new HttpError(400, 'No Agent HQ groups to sync.');
  try {
    send(res, 200, { ok: true, results: await syncGroups(groups) });
  } catch (err) {
    throw new HttpError(409, (err as Error).message);
  }
};

const removeMagpieGroups: RouteHandler = async (_req, res) => {
  try {
    await removeGroups([...MANAGED_GROUPS]);
    send(res, 200, { ok: true });
  } catch (err) {
    throw new HttpError(409, (err as Error).message);
  }
};

const testConnection: RouteHandler = async (req, res) => {
  const body = await readJson(req);
  if (!isProviderId(body.providerId)) throw new HttpError(400, 'Unknown provider.');
  const conn = buildConnection(body.providerId, body);
  try {
    const { models, detail } = await verifyConnection(conn, getWorkspaceRoot());
    send(res, 200, { ok: true, detail, models });
  } catch (err) {
    send(res, 200, { ok: false, error: (err as Error).message });
  }
};

const connectProvider: RouteHandler = async (req, res) => {
  const body = await readJson(req);
  if (!isProviderId(body.providerId)) throw new HttpError(400, 'Unknown provider.');
  const id = body.providerId;
  const conn = buildConnection(id, body);
  try {
    const { models, detail } = await verifyConnection(conn, getWorkspaceRoot());
    conn.lastVerifiedAt = new Date().toISOString();
    updateConfig((cfg) => {
      cfg.connections[id] = conn;
    });
    modelCache.set(id, models);
    send(res, 200, { ok: true, detail, connection: publicConnection(id), models });
  } catch (err) {
    send(res, 200, { ok: false, error: (err as Error).message });
  }
};

const disconnectProvider: RouteHandler = async (req, res) => {
  const body = await readJson(req);
  if (!isProviderId(body.providerId)) throw new HttpError(400, 'Unknown provider.');
  const id = body.providerId;
  updateConfig((cfg) => {
    delete cfg.connections[id];
  });
  modelCache.delete(id);
  send(res, 200, { ok: true });
};

/** Re-reads every connected provider's model list. No prompt is sent, so it costs nothing. */
const rescanModels: RouteHandler = async (_req, res) => {
  const connections = loadConfig().connections;
  const results = await Promise.all(
    PROVIDERS.filter((p) => connections[p.id]).map(async (p) => {
      const conn = connections[p.id]!;
      try {
        const models = await discoverModels(conn, conn.method === 'cli' ? getWorkspaceRoot() : '');
        if (conn.method !== 'cli') modelCache.set(p.id, models);
        return { providerId: p.id, ok: true, count: models.length };
      } catch (err) {
        return { providerId: p.id, ok: false, error: (err as Error).message };
      }
    }),
  );
  send(res, 200, { ok: true, results });
};

const refreshConnection: RouteHandler = async (req, res) => {
  const body = await readJson(req);
  if (!isProviderId(body.providerId)) throw new HttpError(400, 'Unknown provider.');
  const id = body.providerId;
  const conn = loadConfig().connections[id];
  if (!conn) throw new HttpError(404, 'Provider is not connected.');
  try {
    const { models } = conn.method === 'cli' && id === 'anthropic'
      ? await verifyConnection(conn, getWorkspaceRoot())
      : { models: await discoverModels(conn, getWorkspaceRoot()) };
    modelCache.set(id, models);
    updateConfig((cfg) => {
      const c = cfg.connections[id];
      if (c) {
        c.lastVerifiedAt = new Date().toISOString();
        delete c.lastError;
        if (conn.cliModelObservation) c.cliModelObservation = conn.cliModelObservation;
      }
    });
    send(res, 200, { ok: true, models, connection: publicConnection(id) });
  } catch (err) {
    const message = (err as Error).message;
    updateConfig((cfg) => {
      const c = cfg.connections[id];
      if (c) c.lastError = message;
    });
    send(res, 200, { ok: false, error: message, connection: publicConnection(id) });
  }
};

const chatStream: RouteHandler = async (req, res) => {
  const body = await readJson(req);
  const ref = String(body.model || '');
  const sanitizedMessages = sanitizeChatMessages(body.messages);
  const { conn, model } = resolveModelRef(ref);
  const cwd = getWorkspaceRoot();

  const { write, controller } = startSseStream(res, true);
  write({ type: 'start', model: ref, via: conn.method });
  try {
    const result = await chat({
      connection: conn,
      model,
      system: typeof body.system === 'string' ? body.system : undefined,
      messages: sanitizedMessages,
      maxTokens: typeof body.maxTokens === 'number' ? body.maxTokens : undefined,
      cwd,
      signal: controller.signal,
      onDelta: (text) => write({ type: 'delta', text }),
    });
    const current = loadConfig().connections[conn.providerId];
    if (result.resolvedModels?.length && current?.method === conn.method && current?.connectedAt === conn.connectedAt) {
      updateConfig((cfg) => {
        const stored = cfg.connections[conn.providerId];
        if (stored) observeCliModels(stored, cwd, model, result.resolvedModels!);
      });
    }
    const models = result.resolvedModels?.length ? await ensureModels(conn.providerId) : undefined;
    write({ type: 'done', usage: result.usage ?? null, latencyMs: result.latencyMs, models, ...(result.servedModel ? { servedModel: result.servedModel } : {}) });
  } catch (err) {
    if ((err as Error).name !== 'AbortError') write({ type: 'error', message: (err as Error).message });
  }
  res.end();
};

/** Provider connection, model discovery, network probe, Magpie, CLI update, and chat route handlers. */
export const providerHandlers = {
  networkProbe,
  listConnections,
  detectConnections,
  agentUpdates,
  getMagpieQuotas,
  syncMagpieGroups,
  removeMagpieGroups,
  testConnection,
  connectProvider,
  disconnectProvider,
  rescanModels,
  refreshConnection,
  chatStream,
} satisfies Record<string, RouteHandler>;
