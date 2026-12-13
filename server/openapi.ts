import fs from 'node:fs';
import path from 'node:path';

interface QueryParamSpec {
  name: string;
  required?: boolean;
  description: string;
  schema: Record<string, unknown>;
}

interface RouteSpec {
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  path: string;
  tag: string;
  summary: string;
  description?: string;
  query?: QueryParamSpec[];
  requestBody?: {
    required?: boolean;
    contentType?: string;
    properties: Record<string, Record<string, unknown>>;
    requiredProps?: string[];
  };
  responseContentType?: string;
  responseDescription?: string;
}

const COMMON_ERRORS: Record<string, { description: string }> = {
  '400': { description: 'Invalid request payload or parameters.' },
  '403': { description: 'Request rejected by loopback or path/security policy.' },
  '404': { description: 'Requested route or resource was not found.' },
  '409': { description: 'Conflicting runtime or workspace state.' },
  '413': { description: 'Payload exceeds maximum allowed size.' },
  '415': { description: 'Unsupported media type (JSON expected).' },
  '422': { description: 'Unprocessable workspace data file.' },
  '429': { description: 'Too many open sessions or rate limit exceeded.' },
  '501': { description: 'Capability unavailable on this host.' },
  '502': { description: 'Upstream model or embedding service error.' },
};

const JSON_OBJECT = { type: 'object', additionalProperties: true };

const ROUTE_SPECS: RouteSpec[] = [
  // Health & Schema
  { method: 'GET', path: '/api/health', tag: 'Health', summary: 'Check server liveness and active workspace root' },
  {
    method: 'POST',
    path: '/api/network/probe',
    tag: 'Health',
    summary: 'Probe network connectivity to an approved AI provider or WAN origin',
    requestBody: {
      required: false,
      properties: {
        providerId: {
          type: 'string',
          enum: ['anthropic', 'openai', 'google', 'deepseek', 'openrouter', 'ollama', 'magpie'],
          description: 'Optional provider ID whose endpoint should be probed',
        },
      },
    },
  },
  { method: 'GET', path: '/api/openapi.json', tag: 'Health', summary: 'Retrieve OpenAPI 3.1.0 specification for all API endpoints' },

  // Background Runs
  { method: 'GET', path: '/api/runs', tag: 'Background Runs', summary: 'List server-owned background runs for the active workspace' },
  {
    method: 'POST',
    path: '/api/runs',
    tag: 'Background Runs',
    summary: 'Start a detached server-owned background run in the active workspace',
    requestBody: {
      required: true,
      properties: {
        prompt: { type: 'string', description: 'Mission prompt (optional when continueGoal is true)' },
        mode: { type: 'string', enum: ['ask', 'plan', 'build'] },
        model: { type: 'string', description: 'Optional model reference (<providerId>:<modelId>)' },
        verify: { type: 'string', description: 'Optional allow-listed verification command' },
        worktree: { type: 'boolean', description: 'Stage candidate changes in an isolated Git worktree' },
        apply: { type: 'boolean', description: 'Automatically apply clean proposed files when build succeeds' },
        goalId: { type: 'string', description: 'Optional persistent progress goal ID' },
        continueGoal: { type: 'boolean', description: 'Synthesize continuation prompt from active progress goal' },
        timeoutMs: { type: 'integer', minimum: 1000, maximum: 600000, description: 'Run timeout in milliseconds (1000-600000)' },
      },
    },
  },
  {
    method: 'GET',
    path: '/api/runs/detail',
    tag: 'Background Runs',
    summary: 'Fetch full state, buffered events, and results for a single background run',
    query: [{ name: 'id', required: true, description: 'Background run ID', schema: { type: 'string', pattern: '^[a-zA-Z0-9_-]{4,64}$' } }],
  },
  {
    method: 'GET',
    path: '/api/runs/stream',
    tag: 'Background Runs',
    summary: 'Stream buffered and live background run events via SSE',
    responseContentType: 'text/event-stream',
    responseDescription: 'SSE stream of snapshot, event, and done frames with 20s ping keepalive',
    query: [{ name: 'id', required: true, description: 'Background run ID', schema: { type: 'string', pattern: '^[a-zA-Z0-9_-]{4,64}$' } }],
  },
  {
    method: 'POST',
    path: '/api/runs/cancel',
    tag: 'Background Runs',
    summary: 'Cancel an active queued or running background run',
    requestBody: { required: true, requiredProps: ['id'], properties: { id: { type: 'string' } } },
  },
  {
    method: 'POST',
    path: '/api/runs/apply',
    tag: 'Background Runs',
    summary: 'Apply non-conflicting proposed files from a completed background run to the workspace',
    requestBody: { required: true, requiredProps: ['id'], properties: { id: { type: 'string' } } },
  },

  // Run Journal
  { method: 'GET', path: '/api/runs/journal', tag: 'Run Journal', summary: 'Load the persisted run journal for the active workspace' },
  {
    method: 'PUT',
    path: '/api/runs/journal',
    tag: 'Run Journal',
    summary: 'Save or update the active workspace run journal',
    requestBody: { required: true, requiredProps: ['mission'], properties: { mission: JSON_OBJECT } },
  },
  { method: 'DELETE', path: '/api/runs/journal', tag: 'Run Journal', summary: 'Delete the persisted run journal for the active workspace' },

  // Connections & Models
  { method: 'GET', path: '/api/connections', tag: 'Connections & Models', summary: 'List supported providers, masked credentials, and discovered models' },
  { method: 'GET', path: '/api/connections/detect', tag: 'Connections & Models', summary: 'Probe local CLIs, Ollama, Magpie gateway, and install guides' },
  {
    method: 'POST',
    path: '/api/connections/test',
    tag: 'Connections & Models',
    summary: 'Verify provider credentials or endpoint without persisting config',
    requestBody: {
      required: true,
      requiredProps: ['providerId', 'method'],
      properties: {
        providerId: { type: 'string' },
        method: { type: 'string', enum: ['api_key', 'env_key', 'local_endpoint', 'cli'] },
        apiKey: { type: 'string' },
        endpointUrl: { type: 'string' },
      },
    },
  },
  {
    method: 'POST',
    path: '/api/connections/connect',
    tag: 'Connections & Models',
    summary: 'Verify and store a provider connection',
    requestBody: {
      required: true,
      requiredProps: ['providerId', 'method'],
      properties: {
        providerId: { type: 'string' },
        method: { type: 'string', enum: ['api_key', 'env_key', 'local_endpoint', 'cli'] },
        apiKey: { type: 'string' },
        endpointUrl: { type: 'string' },
      },
    },
  },
  {
    method: 'POST',
    path: '/api/connections/disconnect',
    tag: 'Connections & Models',
    summary: 'Remove stored credentials for a provider',
    requestBody: { required: true, requiredProps: ['providerId'], properties: { providerId: { type: 'string' } } },
  },
  { method: 'POST', path: '/api/models/rescan', tag: 'Connections & Models', summary: 'Rescan available models across connected providers' },
  {
    method: 'POST',
    path: '/api/connections/refresh',
    tag: 'Connections & Models',
    summary: 'Refresh model list and status for a single connected provider',
    requestBody: { required: true, requiredProps: ['providerId'], properties: { providerId: { type: 'string' } } },
  },

  // Chat
  {
    method: 'POST',
    path: '/api/chat',
    tag: 'Chat',
    summary: 'Stream a model completion as Server-Sent Events (SSE)',
    responseContentType: 'text/event-stream',
    responseDescription: 'SSE stream of start, delta, done, and error events',
    requestBody: {
      required: true,
      requiredProps: ['model', 'messages'],
      properties: {
        model: { type: 'string', description: 'Model reference in <providerId>:<modelId> form' },
        system: { type: 'string' },
        maxTokens: { type: 'integer' },
        messages: {
          type: 'array',
          items: {
            type: 'object',
            required: ['role', 'content'],
            properties: {
              role: { type: 'string', enum: ['user', 'assistant'] },
              content: { type: 'string' },
              images: {
                type: 'array',
                description: 'Optional image attachments for multimodal vision models',
                items: {
                  type: 'object',
                  required: ['mimeType', 'data'],
                  properties: {
                    mimeType: { type: 'string', enum: ['image/png', 'image/jpeg', 'image/webp', 'image/gif'] },
                    data: { type: 'string', description: 'Base64-encoded image bytes without a data URL prefix' },
                    name: { type: 'string' },
                  },
                },
              },
            },
          },
        },
      },
    },
  },

  // Agents
  { method: 'GET', path: '/api/agents/updates', tag: 'Agents', summary: 'Check agent runtime and CLI update availability' },

  // Computer Use
  { method: 'GET', path: '/api/computer/status', tag: 'Computer Use', summary: 'Get desktop automation permission mode and driver availability' },
  {
    method: 'PUT',
    path: '/api/computer/access',
    tag: 'Computer Use',
    summary: 'Set desktop automation access level (off, read, or control)',
    requestBody: { required: true, requiredProps: ['access'], properties: { access: { type: 'string', enum: ['off', 'read', 'control'] } } },
  },
  { method: 'GET', path: '/api/computer/tools', tag: 'Computer Use', summary: 'List available desktop automation tools' },
  {
    method: 'POST',
    path: '/api/computer/call',
    tag: 'Computer Use',
    summary: 'Invoke a desktop automation tool',
    requestBody: { required: true, requiredProps: ['name'], properties: { name: { type: 'string' }, arguments: JSON_OBJECT } },
  },

  // Workers
  { method: 'GET', path: '/api/workers/settings', tag: 'Workers', summary: 'Read worker isolation setting (worktree or proposals)' },
  {
    method: 'PUT',
    path: '/api/workers/settings',
    tag: 'Workers',
    summary: 'Update worker isolation setting (worktree or proposals)',
    requestBody: { required: true, requiredProps: ['isolation'], properties: { isolation: { type: 'string', enum: ['worktree', 'proposals'] } } },
  },
  {
    method: 'POST',
    path: '/api/workers/stage',
    tag: 'Workers',
    summary: 'Stage proposed files in an isolated detached Git worktree',
    requestBody: {
      required: true,
      requiredProps: ['runId', 'taskId', 'attempt', 'files'],
      properties: {
        runId: { type: 'string' },
        taskId: { type: 'string' },
        attempt: { type: 'integer' },
        files: {
          type: 'array',
          items: { type: 'object', required: ['path', 'content'], properties: { path: { type: 'string' }, content: { type: 'string' } } },
        },
      },
    },
  },
  {
    method: 'POST',
    path: '/api/workers/verify',
    tag: 'Workers',
    summary: 'Execute an allow-listed verification command inside a staged worker worktree',
    requestBody: {
      required: true,
      requiredProps: ['worktreePath', 'command'],
      properties: {
        worktreePath: { type: 'string' },
        command: { type: 'string' },
        timeoutMs: { type: 'integer' },
      },
    },
  },

  // Magpie
  { method: 'GET', path: '/api/magpie/quotas', tag: 'Magpie', summary: 'Query quota and failover status from the local Magpie gateway' },
  {
    method: 'POST',
    path: '/api/magpie/groups',
    tag: 'Magpie',
    summary: 'Synchronize Agent HQ managed routing groups with Magpie',
    requestBody: { required: true, requiredProps: ['groups'], properties: { groups: { type: 'array', items: JSON_OBJECT } } },
  },
  { method: 'POST', path: '/api/magpie/groups/remove', tag: 'Magpie', summary: 'Remove Agent HQ managed routing groups from Magpie' },

  // Terminal
  { method: 'GET', path: '/api/terminal/sessions', tag: 'Terminal', summary: 'List open integrated PTY terminal sessions' },
  {
    method: 'POST',
    path: '/api/terminal/sessions',
    tag: 'Terminal',
    summary: 'Spawn a new PTY terminal session inside the active workspace',
    requestBody: { required: true, properties: { cols: { type: 'integer' }, rows: { type: 'integer' } } },
  },
  {
    method: 'GET',
    path: '/api/terminal/stream',
    tag: 'Terminal',
    summary: 'Attach to live PTY terminal output via SSE',
    responseContentType: 'text/event-stream',
    responseDescription: 'SSE stream of replay, data, exit, and closed events',
    query: [{ name: 'id', required: true, description: 'Terminal session ID', schema: { type: 'string' } }],
  },
  {
    method: 'POST',
    path: '/api/terminal/input',
    tag: 'Terminal',
    summary: 'Send UTF-8 input to an active PTY terminal session',
    requestBody: { required: true, requiredProps: ['id', 'data'], properties: { id: { type: 'string' }, data: { type: 'string' } } },
  },
  {
    method: 'POST',
    path: '/api/terminal/resize',
    tag: 'Terminal',
    summary: 'Resize a PTY terminal session',
    requestBody: { required: true, requiredProps: ['id', 'cols', 'rows'], properties: { id: { type: 'string' }, cols: { type: 'integer' }, rows: { type: 'integer' } } },
  },
  {
    method: 'POST',
    path: '/api/terminal/close',
    tag: 'Terminal',
    summary: 'Close a PTY terminal session',
    requestBody: { required: true, requiredProps: ['id'], properties: { id: { type: 'string' } } },
  },

  // Memory
  {
    method: 'GET',
    path: '/api/memory',
    tag: 'Memory',
    summary: 'List stored project memory lessons',
    query: [{ name: 'agentId', description: 'Optional agent ID filter (plus shared team lessons)', schema: { type: 'string' } }],
  },
  { method: 'GET', path: '/api/memory/status', tag: 'Memory', summary: 'Inspect keyword vs hybrid Ollama embedding status' },
  {
    method: 'POST',
    path: '/api/memory/lessons',
    tag: 'Memory',
    summary: 'Add or reinforce project memory lessons',
    requestBody: { required: true, requiredProps: ['lessons'], properties: { lessons: { type: 'array', items: JSON_OBJECT } } },
  },
  {
    method: 'PATCH',
    path: '/api/memory/lesson',
    tag: 'Memory',
    summary: 'Update an existing project memory lesson',
    requestBody: { required: true, requiredProps: ['id', 'patch'], properties: { id: { type: 'string' }, patch: JSON_OBJECT } },
  },
  {
    method: 'DELETE',
    path: '/api/memory/lesson',
    tag: 'Memory',
    summary: 'Delete a lesson from project memory',
    requestBody: { required: true, requiredProps: ['id'], properties: { id: { type: 'string' } } },
  },
  {
    method: 'POST',
    path: '/api/memory/search',
    tag: 'Memory',
    summary: 'Search lessons using BM25 + optional embedding similarity',
    requestBody: { required: true, requiredProps: ['query'], properties: { query: { type: 'string' }, agentId: { type: 'string' }, limit: { type: 'integer' } } },
  },
  {
    method: 'POST',
    path: '/api/memory/context',
    tag: 'Memory',
    summary: 'Select highest-value lessons for an agent within a character budget',
    requestBody: { required: true, requiredProps: ['agentId'], properties: { agentId: { type: 'string' }, query: { type: 'string' }, budgetChars: { type: 'integer' } } },
  },
  {
    method: 'POST',
    path: '/api/memory/embedding',
    tag: 'Memory',
    summary: 'Configure Ollama embedding model for hybrid memory search',
    requestBody: { required: true, properties: { model: { type: 'string' } } },
  },
  { method: 'POST', path: '/api/memory/reindex', tag: 'Memory', summary: 'Recompute lesson embeddings using the configured Ollama model' },
  {
    method: 'POST',
    path: '/api/memory/embedding/pull',
    tag: 'Memory',
    summary: 'Pull an Ollama embedding model with SSE progress updates',
    responseContentType: 'text/event-stream',
    requestBody: { required: true, requiredProps: ['model'], properties: { model: { type: 'string' } } },
  },

  // Workspace
  { method: 'GET', path: '/api/workspace', tag: 'Workspace', summary: 'Get active workspace root, name, env lock state, and recent list' },
  {
    method: 'POST',
    path: '/api/workspace/root',
    tag: 'Workspace',
    summary: 'Switch the active workspace directory (unless locked by AGENT_HQ_WORKSPACE)',
    requestBody: { required: true, requiredProps: ['path'], properties: { path: { type: 'string' } } },
  },
  {
    method: 'GET',
    path: '/api/fs/browse',
    tag: 'Workspace',
    summary: 'Browse directories on the local host for selecting a workspace',
    query: [
      { name: 'path', description: 'Starting directory (defaults to home directory)', schema: { type: 'string' } },
      { name: 'hidden', description: 'Pass 1 to include hidden dotfiles', schema: { type: 'string' } },
    ],
  },
  {
    method: 'POST',
    path: '/api/workspace/create',
    tag: 'Workspace',
    summary: 'Create a new workspace directory and optional Git repo / README',
    requestBody: {
      required: true,
      requiredProps: ['name'],
      properties: { name: { type: 'string' }, parent: { type: 'string' }, gitInit: { type: 'boolean' }, description: { type: 'string' } },
    },
  },
  {
    method: 'POST',
    path: '/api/workspace/clone',
    tag: 'Workspace',
    summary: 'Clone a repository into a local workspace directory',
    requestBody: {
      required: true,
      requiredProps: ['url'],
      properties: { url: { type: 'string' }, parent: { type: 'string' }, name: { type: 'string' } },
    },
  },
  { method: 'GET', path: '/api/workspace/files', tag: 'Workspace', summary: 'List tracked and workspace files recursively' },
  {
    method: 'GET',
    path: '/api/workspace/file',
    tag: 'Workspace',
    summary: 'Read a UTF-8 or binary-flagged file inside the active workspace',
    query: [
      { name: 'path', required: true, description: 'Workspace-relative file path', schema: { type: 'string' } },
      { name: 'optional', description: 'Pass 1 to return exists:false instead of 404 when missing', schema: { type: 'string' } },
    ],
  },
  {
    method: 'PUT',
    path: '/api/workspace/file',
    tag: 'Workspace',
    summary: 'Write or overwrite a file inside the active workspace',
    requestBody: {
      required: true,
      requiredProps: ['path', 'content'],
      properties: { path: { type: 'string' }, content: { type: 'string' }, overwrite: { type: 'boolean' } },
    },
  },
  {
    method: 'DELETE',
    path: '/api/workspace/file',
    tag: 'Workspace',
    summary: 'Delete a file inside the active workspace',
    requestBody: { required: true, requiredProps: ['path'], properties: { path: { type: 'string' } } },
  },
  {
    method: 'POST',
    path: '/api/workspace/upload',
    tag: 'Workspace',
    summary: 'Write multiple workspace files in a single batch',
    requestBody: {
      required: true,
      requiredProps: ['files'],
      properties: {
        overwrite: { type: 'boolean' },
        files: {
          type: 'array',
          items: { type: 'object', required: ['path', 'content'], properties: { path: { type: 'string' }, content: { type: 'string' } } },
        },
      },
    },
  },
  { method: 'GET', path: '/api/workspace/git', tag: 'Workspace', summary: 'Get Git branch, ahead/behind, and working-tree status' },
  { method: 'GET', path: '/api/workspace/allowed-commands', tag: 'Workspace', summary: 'List programs allow-listed for /api/workspace/execute' },
  {
    method: 'POST',
    path: '/api/workspace/execute',
    tag: 'Workspace',
    summary: 'Execute an allow-listed non-shell command inside the active workspace',
    requestBody: {
      required: true,
      requiredProps: ['command'],
      properties: { command: { type: 'string' }, timeoutMs: { type: 'integer' } },
    },
  },
  {
    method: 'POST',
    path: '/api/workspace/open-terminal',
    tag: 'Workspace',
    summary: 'Launch an external desktop terminal emulator in the active workspace',
    requestBody: { properties: { install: { type: 'string' } } },
  },

  // Progress Tracking
  { method: 'GET', path: '/api/progress', tag: 'Progress', summary: 'Load persistent workspace progress goals, items, and checkpoints' },
  {
    method: 'POST',
    path: '/api/progress/goals',
    tag: 'Progress',
    summary: 'Create or replace a persistent progress goal with checklist items',
    requestBody: {
      required: true,
      requiredProps: ['title'],
      properties: {
        id: { type: 'string' },
        title: { type: 'string' },
        summary: { type: 'string' },
        status: { type: 'string', enum: ['active', 'paused', 'completed', 'archived'] },
        verifyCommand: { type: 'string' },
        acceptanceCriteria: { type: 'array', items: { type: 'string' } },
        decisions: { type: 'array', items: { type: 'string' } },
        items: { type: 'array', items: JSON_OBJECT },
        templatePackId: { type: 'string' },
        setActive: { type: 'boolean' },
      },
    },
  },
  {
    method: 'PATCH',
    path: '/api/progress/goal',
    tag: 'Progress',
    summary: 'Update goal metadata, active selection, decisions, or checklist items',
    requestBody: { required: true, requiredProps: ['id', 'patch'], properties: { id: { type: 'string' }, patch: JSON_OBJECT } },
  },
  {
    method: 'DELETE',
    path: '/api/progress/goal',
    tag: 'Progress',
    summary: 'Delete a persistent progress goal',
    requestBody: { required: true, requiredProps: ['id'], properties: { id: { type: 'string' } } },
  },
  {
    method: 'POST',
    path: '/api/progress/checkpoint',
    tag: 'Progress',
    summary: 'Record an execution or verification checkpoint against a goal',
    requestBody: {
      required: true,
      requiredProps: ['summary'],
      properties: {
        goalId: { type: 'string' },
        summary: { type: 'string' },
        completedItemIds: { type: 'array', items: { type: 'string' } },
        verifiedItemIds: { type: 'array', items: { type: 'string' } },
        touchedFiles: { type: 'array', items: { type: 'string' } },
        verification: JSON_OBJECT,
        qaVerdict: { type: 'string', enum: ['approve', 'reject'] },
        blockers: { type: 'array', items: { type: 'string' } },
        nextHandoff: { type: 'string' },
        runId: { type: 'string' },
        source: { type: 'string', enum: ['auto', 'manual', 'cli', 'mcp'] },
      },
    },
  },
  {
    method: 'POST',
    path: '/api/progress/context',
    tag: 'Progress',
    summary: 'Build a compact prompt-handoff summary for the active progress goal',
    requestBody: { properties: { goalId: { type: 'string' }, budgetChars: { type: 'integer' } } },
  },
  {
    method: 'PUT',
    path: '/api/progress/settings',
    tag: 'Progress',
    summary: 'Toggle whether .agent-hq/progress is gitignored locally or shared in Git',
    requestBody: { required: true, requiredProps: ['keepLocal'], properties: { keepLocal: { type: 'boolean' } } },
  },

  // Typography & Fonts
  {
    method: 'GET',
    path: '/api/fonts',
    tag: 'Typography',
    summary: 'List embedded defaults, Nerd Font catalog, installed Nerd Fonts, and discovered system fonts',
    query: [{ name: 'refresh', description: 'Pass 1 to bypass the system font discovery cache', schema: { type: 'string' } }],
  },
  {
    method: 'POST',
    path: '/api/fonts/install',
    tag: 'Typography',
    summary: 'Download and install a curated Nerd Font pack for Agent HQ only or for the OS user session',
    requestBody: {
      required: true,
      requiredProps: ['id'],
      properties: {
        id: { type: 'string' },
        scope: { type: 'string', enum: ['app', 'system'] },
      },
    },
  },
  {
    method: 'DELETE',
    path: '/api/fonts',
    tag: 'Typography',
    summary: 'Remove a locally installed Nerd Font pack',
    query: [{ name: 'id', required: true, description: 'Nerd Font identifier', schema: { type: 'string' } }],
  },
  {
    method: 'GET',
    path: '/api/fonts/file',
    tag: 'Typography',
    summary: 'Serve an installed Nerd Font binary file',
    query: [
      { name: 'id', required: true, description: 'Nerd Font identifier', schema: { type: 'string' } },
      { name: 'file', required: true, description: 'Font file name', schema: { type: 'string' } },
    ],
    responseContentType: 'font/ttf',
    responseDescription: 'Binary TrueType, OpenType, or WOFF2 font asset',
  },
];

function readPackageVersion(): string {
  for (const candidate of [path.resolve(__dirname, '..', 'package.json'), path.resolve(__dirname, 'package.json')]) {
    try {
      const parsed = JSON.parse(fs.readFileSync(candidate, 'utf8')) as { version?: string };
      if (parsed.version) return parsed.version;
    } catch {
      /* keep looking */
    }
  }
  return '0.27.0';
}

/**
 * Generates an OpenAPI 3.1.0 JSON schema document describing every HTTP and SSE route
 * exposed by the Agent HQ local server (`server/api.ts`).
 */
export function buildOpenApiSpec(version = readPackageVersion()): Record<string, unknown> {
  const paths: Record<string, Record<string, unknown>> = {};
  for (const route of ROUTE_SPECS) {
    const op: Record<string, unknown> = {
      tags: [route.tag],
      summary: route.summary,
      ...(route.description ? { description: route.description } : {}),
      operationId: `${route.method.toLowerCase()}_${route.path.replace(/^\/api\//, '').replace(/[^A-Za-z0-9]+/g, '_')}`,
      responses: {
        '200': {
          description: route.responseDescription ?? 'Successful response',
          content: {
            [route.responseContentType ?? 'application/json']: {
              schema: route.responseContentType === 'text/event-stream' ? { type: 'string' } : JSON_OBJECT,
            },
          },
        },
        ...COMMON_ERRORS,
      },
    };
    if (route.query?.length) {
      op.parameters = route.query.map((q) => ({
        name: q.name,
        in: 'query',
        required: Boolean(q.required),
        description: q.description,
        schema: q.schema,
      }));
    }
    if (route.requestBody) {
      op.requestBody = {
        required: Boolean(route.requestBody.required),
        content: {
          [route.requestBody.contentType ?? 'application/json']: {
            schema: {
              type: 'object',
              ...(route.requestBody.requiredProps ? { required: route.requestBody.requiredProps } : {}),
              properties: route.requestBody.properties,
            },
          },
        },
      };
    }
    paths[route.path] ??= {};
    paths[route.path][route.method.toLowerCase()] = op;
  }
  return {
    openapi: '3.1.0',
    info: {
      title: 'Agent HQ Local API',
      version,
      description: 'Loopback-only HTTP & SSE API exposed by the Agent HQ desktop app and standalone server.',
      license: { name: 'MIT' },
    },
    servers: [{ url: 'http://127.0.0.1:5173', description: 'Local Agent HQ runtime (loopback-only)' }],
    paths,
  };
}
