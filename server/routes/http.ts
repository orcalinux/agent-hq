import fs from 'fs';
import type { IncomingMessage, ServerResponse } from 'http';
import os from 'os';
import path from 'path';
import {
  type ConnectionMethod,
  getWorkspaceRoot,
  loadConfig,
  maskSecret,
  type ProviderId,
  type StoredConnection,
  updateConfig,
} from '../config';
import { validateEndpoint } from '../network';
import {
  discoverModels,
  envKeyFor,
  magpieEndpoint,
  type ModelInfo,
  providerDescriptor,
  PROVIDERS,
} from '../providers';
import { TerminalError } from '../pty';

const MAX_BODY = 16 * 1024 * 1024;

export type RouteHandler = (req: IncomingMessage, res: ServerResponse, url: URL) => Promise<void>;

export interface SseStream {
  write: (ev: unknown) => void;
  controller: AbortController;
}

/** HTTP error carrying a status code for the API middleware error boundary. */
export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

/** Expands a leading `~` segment to the current user's home directory. */
export function expandHome(p: string): string {
  return p.replace(/^~(?=$|\/)/, os.homedir());
}

/** Returns true when `p` exists and refers to a directory. */
export function safeIsDir(p: string): boolean {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}

/** Persists a newly opened or created workspace directory in the recent workspace list. */
export function rememberWorkspace(target: string): void {
  updateConfig((cfg) => {
    cfg.workspaceRoot = target;
    cfg.recentWorkspaces = [target, ...(cfg.recentWorkspaces ?? []).filter((p) => p !== target)].slice(0, 8);
  });
}

/** Reads and parses a JSON object request body within the 16 MiB size cap. */
export function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    let size = 0;
    let aborted = false;
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => {
      if (aborted) return;
      size += c.length;
      if (size > MAX_BODY) {
        aborted = true;
        reject(new HttpError(413, 'Request body too large.'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      if (aborted) return;
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw) return resolve({});
      try {
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          reject(new HttpError(400, 'JSON body must be an object.'));
          return;
        }
        resolve(parsed as Record<string, unknown>);
      } catch {
        reject(new HttpError(400, 'Invalid JSON body.'));
      }
    });
    req.on('error', (err) => {
      if (!aborted) reject(err);
    });
  });
}

/** Writes a JSON response with `Cache-Control: no-store`. */
export function send(res: ServerResponse, status: number, body: unknown): void {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
}

/** Initializes an SSE response stream and wires client-close abort handling. */
export function startSseStream(res: ServerResponse, keepAlive = false): SseStream {
  res.statusCode = 200;
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  if (keepAlive) res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();
  const controller = new AbortController();
  res.on('close', () => {
    if (!res.writableEnded) controller.abort();
  });
  return {
    write: (ev: unknown) => res.write(`data: ${JSON.stringify(ev)}\n\n`),
    controller,
  };
}

/** Converts PTY `TerminalError` instances into `HttpError` instances for route handlers. */
export function asHttpError(err: unknown): Error {
  return err instanceof TerminalError ? new HttpError(err.status, err.message) : (err as Error);
}

/** Requires an `application/json` content type on terminal control endpoints before parsing JSON. */
export async function readTerminalJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  if (!String(req.headers['content-type'] ?? '').toLowerCase().startsWith('application/json')) {
    throw new HttpError(415, 'Terminal requests must be sent as JSON.');
  }
  return readJson(req);
}

/** In-memory cache of discovered API/endpoint models keyed by provider ID. */
export const modelCache = new Map<ProviderId, ModelInfo[]>();

/** Type guard verifying that a value matches a known provider ID. */
export function isProviderId(v: unknown): v is ProviderId {
  return typeof v === 'string' && PROVIDERS.some((p) => p.id === v);
}

/** Returns the sanitized connection summary safe to send to clients. */
export function publicConnection(id: ProviderId) {
  const conn = loadConfig().connections[id];
  if (!conn) return null;
  return {
    method: conn.method,
    connectedAt: conn.connectedAt,
    lastVerifiedAt: conn.lastVerifiedAt,
    lastError: conn.lastError,
    maskedKey: conn.method === 'api_key' ? maskSecret(conn.apiKey) : conn.method === 'env_key' ? maskSecret(envKeyFor(id)) : undefined,
    endpointUrl: conn.endpointUrl,
    cliBinary: conn.cliBinary,
  };
}

/** Validates request input and constructs a `StoredConnection` object for testing or saving. */
export function buildConnection(id: ProviderId, body: Record<string, unknown>): StoredConnection {
  const desc = providerDescriptor(id)!;
  const method = String(body.method || '') as ConnectionMethod;
  if (!desc.methods.includes(method)) throw new HttpError(400, `${desc.name} does not support "${method}" connections.`);
  const conn: StoredConnection = { providerId: id, method, connectedAt: new Date().toISOString() };
  if (method === 'api_key') {
    const key = typeof body.apiKey === 'string' ? body.apiKey.trim() : '';
    const existing = loadConfig().connections[id];
    if (key) conn.apiKey = key;
    else if (existing?.method === 'api_key' && existing.apiKey) conn.apiKey = existing.apiKey;
    else throw new HttpError(400, 'Enter an API key.');
  } else if (method === 'env_key') {
    if (!envKeyFor(id)) throw new HttpError(400, `None of ${desc.envVars.join(', ')} is set in the Agent HQ server environment.`);
  } else if (method === 'local_endpoint') {
    const url = String(body.endpointUrl || (id === 'magpie' ? magpieEndpoint() : desc.defaultEndpoint) || '').trim();
    try {
      conn.endpointUrl = validateEndpoint(url);
    } catch (err) {
      throw new HttpError(400, (err as Error).message);
    }
  } else if (method === 'cli') {
    conn.cliBinary = desc.cliBinary;
  }
  return conn;
}

/** Returns cached models for a provider or discovers them lazily when connected. */
export async function ensureModels(id: ProviderId): Promise<ModelInfo[]> {
  const conn = loadConfig().connections[id];
  if (!conn) return [];
  if (conn.method === 'cli') return discoverModels(conn, getWorkspaceRoot());
  const cached = modelCache.get(id);
  if (cached) return cached;
  try {
    const models = await discoverModels(conn);
    modelCache.set(id, models);
    return models;
  } catch {
    return [];
  }
}

/** Resolves a `providerId:modelId` reference against the currently configured connections. */
export function resolveModelRef(ref: string): { conn: StoredConnection; model: string } {
  const idx = ref.indexOf(':');
  const providerId = ref.slice(0, idx);
  const model = ref.slice(idx + 1);
  if (idx <= 0 || !isProviderId(providerId) || !model) throw new HttpError(400, `Invalid model reference "${ref}".`);
  const conn = loadConfig().connections[providerId];
  if (!conn) throw new HttpError(409, `${providerDescriptor(providerId)?.name} is not connected. Connect it in Connections & Models.`);
  if (model.startsWith('cli:') !== (conn.method === 'cli')) {
    throw new HttpError(409, `Model ${model} does not match the current ${providerId} connection method (${conn.method}). Pick a model again.`);
  }
  return { conn, model };
}
