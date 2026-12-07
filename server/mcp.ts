import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { getWorkspaceRoot, loadConfig, maskSecret } from './config';
import { currentEmbedder } from './embeddings';
import { executableEnv, projectCommand, resolveSpawnTarget } from './execution';
import { repoDetails } from './gitInfo';
import { runHeadlessMission, type HeadlessRunMode } from './headlessRun';
import { addLessons, lessonsFor, loadLessons, memoryContext, searchLessons, type LessonInput } from './memory';
import { addCheckpoint, loadProgress, progressContext, upsertGoal, type UpsertGoalInput } from './progress';
import { discoverModels, envKeyFor, PROVIDERS } from './providers';
import { getServerRun, listServerRuns, startServerRun } from './runManager';
import { executionTimeoutMs, parseAllowedCommand } from './security';
import { stageTaskWorkspace, verifyTaskWorkspace } from './taskWorkspaces';
import { gitStatus, readFile, scanTree, writeFile } from './workspace';

export interface McpToolSpec {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export const MCP_TOOLS: McpToolSpec[] = [
  {
    name: 'agent_hq_workspace_info',
    description: 'Inspect the active Agent HQ workspace root and Git repository status.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'agent_hq_list_files',
    description: 'List files and directories inside the active workspace.',
    inputSchema: {
      type: 'object',
      properties: { maxDepth: { type: 'integer', minimum: 1, maximum: 16, description: 'Maximum directory depth (default: 8)' } },
    },
  },
  {
    name: 'agent_hq_read_file',
    description: 'Read a UTF-8 file inside the active workspace.',
    inputSchema: {
      type: 'object',
      required: ['path'],
      properties: { path: { type: 'string', description: 'Workspace-relative file path' } },
    },
  },
  {
    name: 'agent_hq_write_file',
    description: 'Write or update a file inside the active workspace.',
    inputSchema: {
      type: 'object',
      required: ['path', 'content'],
      properties: {
        path: { type: 'string', description: 'Workspace-relative file path' },
        content: { type: 'string', description: 'Complete file content' },
        overwrite: { type: 'boolean', description: 'Allow overwriting an existing file (default: true)' },
      },
    },
  },
  {
    name: 'agent_hq_execute',
    description: 'Run an allow-listed non-shell build, test, or inspection command in the active workspace.',
    inputSchema: {
      type: 'object',
      required: ['command'],
      properties: {
        command: { type: 'string', description: 'Allow-listed command (for example "git status" or "npm test")' },
        timeoutMs: { type: 'integer', description: 'Optional execution timeout in milliseconds' },
      },
    },
  },
  {
    name: 'agent_hq_memory_search',
    description: 'Search project memory lessons using BM25 + optional Ollama embeddings.',
    inputSchema: {
      type: 'object',
      required: ['query'],
      properties: {
        query: { type: 'string' },
        agentId: { type: 'string', description: 'Optional agent ID filter' },
        limit: { type: 'integer', minimum: 1, maximum: 50 },
      },
    },
  },
  {
    name: 'agent_hq_memory_add',
    description: 'Add or reinforce lessons in .agent-hq/memory/lessons.json.',
    inputSchema: {
      type: 'object',
      required: ['lessons'],
      properties: {
        lessons: {
          type: 'array',
          items: {
            type: 'object',
            required: ['agentId', 'text'],
            properties: {
              agentId: { type: 'string' },
              kind: { type: 'string', enum: ['convention', 'pitfall', 'decision', 'preference', 'fact'] },
              source: { type: 'string', enum: ['qa', 'mentor', 'verification', 'reflection', 'user'] },
              text: { type: 'string' },
              pinned: { type: 'boolean' },
              runId: { type: 'string' },
              taskId: { type: 'string' },
            },
          },
        },
      },
    },
  },
  {
    name: 'agent_hq_memory_context',
    description: 'Retrieve prompt-ready lessons for an agent within a character budget.',
    inputSchema: {
      type: 'object',
      required: ['agentId'],
      properties: {
        agentId: { type: 'string' },
        query: { type: 'string' },
        budgetChars: { type: 'integer', minimum: 400, maximum: 20000 },
      },
    },
  },
  {
    name: 'agent_hq_worker_stage',
    description: 'Stage candidate file writes inside an isolated detached Git worktree.',
    inputSchema: {
      type: 'object',
      required: ['runId', 'taskId', 'files'],
      properties: {
        runId: { type: 'string' },
        taskId: { type: 'string' },
        attempt: { type: 'integer', minimum: 1, description: 'Attempt number (default: 1)' },
        files: {
          type: 'array',
          items: {
            type: 'object',
            required: ['path', 'content'],
            properties: { path: { type: 'string' }, content: { type: 'string' } },
          },
        },
      },
    },
  },
  {
    name: 'agent_hq_worker_verify',
    description: 'Run an allow-listed verification command inside an isolated staged worker worktree.',
    inputSchema: {
      type: 'object',
      required: ['worktreePath', 'command'],
      properties: {
        worktreePath: { type: 'string' },
        command: { type: 'string' },
        timeoutMs: { type: 'integer' },
      },
    },
  },
  {
    name: 'agent_hq_list_models',
    description: 'List configured providers and discovered models (with secrets masked).',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'agent_hq_run_prompt',
    description: 'Run a headless ask, plan, or multi-task build prompt against a connected Agent HQ model.',
    inputSchema: {
      type: 'object',
      properties: {
        prompt: { type: 'string' },
        mode: { type: 'string', enum: ['ask', 'plan', 'build'] },
        model: { type: 'string', description: 'Model reference (<providerId>:<modelId>)' },
        verify: { type: 'string', description: 'Optional allow-listed verification command' },
        apply: { type: 'boolean', description: 'Write clean proposed files to workspace in build mode' },
        worktree: { type: 'boolean', description: 'Stage candidate changes in an isolated Git worktree' },
        goalId: { type: 'string', description: 'Optional persistent progress goal ID' },
        continueGoal: { type: 'boolean', description: 'Synthesize continuation prompt from active goal checkpoint' },
      },
    },
  },
  {
    name: 'agent_hq_start_background_run',
    description: 'Start a detached server-owned background run (ask, plan, or build) that persists under .agent-hq/runs/ and returns immediately with its run ID.',
    inputSchema: {
      type: 'object',
      properties: {
        prompt: { type: 'string' },
        mode: { type: 'string', enum: ['ask', 'plan', 'build'] },
        model: { type: 'string', description: 'Optional model reference (<providerId>:<modelId>)' },
        verify: { type: 'string', description: 'Optional allow-listed verification command' },
        apply: { type: 'boolean', description: 'Automatically apply clean proposed files when build succeeds' },
        worktree: { type: 'boolean', description: 'Stage candidate changes in an isolated Git worktree' },
        goalId: { type: 'string', description: 'Optional persistent progress goal ID' },
        continueGoal: { type: 'boolean', description: 'Synthesize continuation prompt from active goal checkpoint' },
        timeoutMs: { type: 'integer', minimum: 1000, maximum: 600000, description: 'Bounded run timeout in milliseconds (1000-600000)' },
      },
    },
  },
  {
    name: 'agent_hq_get_background_run',
    description: 'Inspect a background run (status, buffered events, and results) by ID, or list recent workspace background runs when id is omitted.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Background run ID (omit to list all runs in the workspace)' },
      },
    },
  },
  {
    name: 'agent_hq_progress_get',
    description: 'Read persistent workspace progress goals, items, checkpoints, and prompt context.',
    inputSchema: {
      type: 'object',
      properties: { goalId: { type: 'string', description: 'Optional goal ID (defaults to active goal)' } },
    },
  },
  {
    name: 'agent_hq_progress_upsert',
    description: 'Create or update a persistent workspace progress goal and checklist items.',
    inputSchema: {
      type: 'object',
      required: ['title'],
      properties: {
        id: { type: 'string' },
        title: { type: 'string' },
        summary: { type: 'string' },
        status: { type: 'string', enum: ['active', 'paused', 'completed', 'archived'] },
        verifyCommand: { type: 'string' },
        acceptanceCriteria: { type: 'array', items: { type: 'string' } },
        decisions: { type: 'array', items: { type: 'string' } },
        items: { type: 'array', items: { type: 'object' } },
        templatePackId: { type: 'string' },
        setActive: { type: 'boolean' },
      },
    },
  },
  {
    name: 'agent_hq_progress_checkpoint',
    description: 'Record a checkpoint and next handoff note on the active progress goal.',
    inputSchema: {
      type: 'object',
      required: ['summary'],
      properties: {
        goalId: { type: 'string' },
        summary: { type: 'string' },
        completedItemIds: { type: 'array', items: { type: 'string' } },
        verifiedItemIds: { type: 'array', items: { type: 'string' } },
        touchedFiles: { type: 'array', items: { type: 'string' } },
        verification: {
          type: 'object',
          properties: {
            command: { type: 'string' },
            exitCode: { type: 'integer' },
          },
        },
        qaVerdict: { type: 'string', enum: ['approve', 'reject'] },
        blockers: { type: 'array', items: { type: 'string' } },
        nextHandoff: { type: 'string' },
        runId: { type: 'string' },
      },
    },
  },
];

function readVersionFallback(): string {
  for (const candidate of [path.resolve(__dirname, '..', 'package.json'), path.resolve(__dirname, 'package.json')]) {
    try {
      const pkg = JSON.parse(fs.readFileSync(candidate, 'utf8')) as { version?: string };
      if (pkg.version) return pkg.version;
    } catch {
      /* ignore */
    }
  }
  return '0.27.0';
}

function executeAllowedInWorkspace(root: string, command: string, timeoutMs?: unknown): Promise<{ ok: boolean; command: string; stdout: string; stderr: string; exitCode: number | null; durationMs: number }> {
  const parsed = parseAllowedCommand(command);
  if (!parsed.ok) {
    throw new Error(parsed.error || 'Command not allowed.');
  }
  const start = Date.now();
  const execution = projectCommand(parsed.program!, root, { ...process.env, FORCE_COLOR: '0', CI: '1' });
  const target = resolveSpawnTarget(execution.program, parsed.args!, execution.env);
  const spawnEnv = executableEnv(target.program, execution.env);
  const limit = 512 * 1024;
  const durationLimit = executionTimeoutMs(timeoutMs);
  return new Promise((resolve) => {
    const child = spawn(target.program, target.args, { cwd: root, env: spawnEnv, shell: false });
    let stdout = '';
    let stderr = '';
    let settled = false;
    const finish = (res: { ok: boolean; command: string; stdout: string; stderr: string; exitCode: number | null; durationMs: number }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(res);
    };
    const timer = setTimeout(() => child.kill('SIGTERM'), durationLimit);
    child.stdout.on('data', (d) => { stdout = (stdout + d).slice(-limit); });
    child.stderr.on('data', (d) => { stderr = (stderr + d).slice(-limit); });
    child.on('error', (err) => finish({ ok: false, command, stdout, stderr: err.message, exitCode: null, durationMs: Date.now() - start }));
    child.on('close', (code, signal) => finish({
      ok: code === 0,
      command,
      stdout,
      stderr: signal ? `${stderr}\n[terminated: ${signal}]` : stderr,
      exitCode: code,
      durationMs: Date.now() - start,
    }));
  });
}

async function callMcpTool(name: string, args: Record<string, unknown>, root: string): Promise<unknown> {
  switch (name) {
    case 'agent_hq_workspace_info': {
      const [status, details] = await Promise.all([gitStatus(root), repoDetails(root)]);
      return { root, name: path.basename(root), ...status, details };
    }
    case 'agent_hq_list_files': {
      const depth = typeof args.maxDepth === 'number' && Number.isFinite(args.maxDepth) ? Math.min(Math.max(Math.floor(args.maxDepth), 1), 16) : 8;
      return { root, ...scanTree(root, depth) };
    }
    case 'agent_hq_read_file': {
      const rel = String(args.path ?? '');
      if (!rel) throw new Error('path is required.');
      return { path: rel, ...readFile(root, rel) };
    }
    case 'agent_hq_write_file': {
      const rel = String(args.path ?? '');
      if (!rel || typeof args.content !== 'string') throw new Error('path and content are required.');
      return { path: rel, ...writeFile(root, rel, args.content, { overwrite: args.overwrite !== false }) };
    }
    case 'agent_hq_execute': {
      const command = String(args.command ?? '');
      if (!command) throw new Error('command is required.');
      return await executeAllowedInWorkspace(root, command, args.timeoutMs);
    }
    case 'agent_hq_memory_search': {
      const query = String(args.query ?? '').slice(0, 4000);
      const agentId = typeof args.agentId === 'string' && args.agentId ? args.agentId : undefined;
      const limit = Math.min(Math.max(Number(args.limit) || 8, 1), 50);
      const all = loadLessons(root);
      const candidates = lessonsFor(all, agentId);
      const { embedder } = await currentEmbedder();
      return await searchLessons(root, candidates, query, embedder, limit, new Set(all.map((l) => l.id)));
    }
    case 'agent_hq_memory_add': {
      const rawLessons = Array.isArray(args.lessons) ? (args.lessons as LessonInput[]) : [];
      if (!rawLessons.length) throw new Error('lessons array must be non-empty.');
      return addLessons(root, rawLessons);
    }
    case 'agent_hq_memory_context': {
      const agentId = String(args.agentId ?? '');
      if (!agentId) throw new Error('agentId is required.');
      const { embedder } = await currentEmbedder();
      return await memoryContext(
        root,
        {
          agentId,
          query: String(args.query ?? '').slice(0, 8000),
          budgetChars: typeof args.budgetChars === 'number' ? args.budgetChars : undefined,
        },
        embedder,
      );
    }
    case 'agent_hq_worker_stage': {
      const runId = String(args.runId ?? '');
      const taskId = String(args.taskId ?? '');
      const attempt = typeof args.attempt === 'number' ? args.attempt : 1;
      if (!Array.isArray(args.files) || !args.files.every((f) => f && typeof f === 'object' && !Array.isArray(f) && typeof (f as { path?: unknown }).path === 'string' && typeof (f as { content?: unknown }).content === 'string')) {
        throw new Error('files must be an array of { path, content } objects.');
      }
      const files = (args.files as Array<{ path: string; content: string }>).map((f) => ({ path: f.path, content: f.content }));
      if (!runId || !taskId) throw new Error('runId, taskId, and files are required.');
      return await stageTaskWorkspace(root, runId, taskId, attempt, files);
    }
    case 'agent_hq_worker_verify': {
      const worktreePath = String(args.worktreePath ?? '');
      const command = String(args.command ?? '');
      if (!worktreePath || !command) throw new Error('worktreePath and command are required.');
      const res = await verifyTaskWorkspace(root, worktreePath, command, args.timeoutMs);
      if (res.rejected) throw new Error(res.stderr || 'Command not allowed.');
      return res;
    }
    case 'agent_hq_list_models': {
      const cfg = loadConfig();
      const providers = await Promise.all(
        PROVIDERS.map(async (p) => {
          const conn = cfg.connections[p.id];
          let models: unknown[] = [];
          if (conn) {
            try {
              models = await discoverModels(conn, conn.method === 'cli' ? root : '');
            } catch {
              models = [];
            }
          }
          return {
            id: p.id,
            name: p.name,
            connected: Boolean(conn),
            connection: conn
              ? {
                  method: conn.method,
                  connectedAt: conn.connectedAt,
                  endpointUrl: conn.endpointUrl,
                  cliBinary: conn.cliBinary,
                  maskedKey: conn.method === 'api_key' ? maskSecret(conn.apiKey) : conn.method === 'env_key' ? maskSecret(envKeyFor(p.id)) : undefined,
                }
              : null,
            models,
          };
        }),
      );
      return { providers };
    }
    case 'agent_hq_run_prompt': {
      const prompt = String(args.prompt ?? '').trim();
      const continueGoal = Boolean(args.continueGoal);
      if (!prompt && !continueGoal) throw new Error('prompt is required (or pass continueGoal: true).');
      const modeRaw = typeof args.mode === 'string' ? args.mode : 'ask';
      if (modeRaw !== 'ask' && modeRaw !== 'plan' && modeRaw !== 'build') {
        throw new Error('mode must be one of ask, plan, or build.');
      }
      return await runHeadlessMission({
        prompt,
        mode: modeRaw as HeadlessRunMode,
        model: typeof args.model === 'string' ? args.model : undefined,
        workspace: root,
        verify: typeof args.verify === 'string' ? args.verify : undefined,
        apply: Boolean(args.apply),
        worktree: Boolean(args.worktree),
        goalId: typeof args.goalId === 'string' ? args.goalId : undefined,
        continueGoal,
        source: 'mcp',
      });
    }
    case 'agent_hq_start_background_run':
    case 'start_background_run': {
      const run = startServerRun(root, {
        prompt: args.prompt,
        mode: args.mode,
        model: args.model,
        verify: args.verify,
        apply: args.apply,
        worktree: args.worktree,
        goalId: args.goalId,
        continueGoal: args.continueGoal,
        timeoutMs: args.timeoutMs,
        source: 'mcp',
      });
      return { ok: true, run };
    }
    case 'agent_hq_get_background_run':
    case 'get_background_run': {
      const hasId = args.id !== undefined || args.runId !== undefined;
      if (!hasId) {
        return { ok: true, runs: listServerRuns(root) };
      }
      const id = args.id !== undefined ? args.id : args.runId;
      return { ok: true, run: getServerRun(root, id) };
    }
    case 'agent_hq_progress_get': {
      const store = loadProgress(root);
      const goalId = typeof args.goalId === 'string' && args.goalId ? args.goalId : undefined;
      const ctx = progressContext(root, { goalId });
      return { store, activeContext: ctx };
    }
    case 'agent_hq_progress_upsert': {
      return upsertGoal(root, args as unknown as UpsertGoalInput);
    }
    case 'agent_hq_progress_checkpoint': {
      const rawVer = args.verification && typeof args.verification === 'object' && !Array.isArray(args.verification)
        ? (args.verification as { command?: unknown; exitCode?: unknown })
        : null;
      const verification = rawVer && typeof rawVer.command === 'string'
        ? {
            command: rawVer.command,
            exitCode: typeof rawVer.exitCode === 'number' && Number.isFinite(rawVer.exitCode) ? rawVer.exitCode : null,
          }
        : undefined;
      const qaVerdict = args.qaVerdict === 'approve' || args.qaVerdict === 'reject' ? args.qaVerdict : undefined;
      return addCheckpoint(root, {
        goalId: typeof args.goalId === 'string' ? args.goalId : undefined,
        summary: String(args.summary ?? ''),
        completedItemIds: Array.isArray(args.completedItemIds) ? args.completedItemIds.map(String) : undefined,
        verifiedItemIds: Array.isArray(args.verifiedItemIds) ? args.verifiedItemIds.map(String) : undefined,
        touchedFiles: Array.isArray(args.touchedFiles) ? args.touchedFiles.map(String) : undefined,
        verification,
        qaVerdict,
        blockers: Array.isArray(args.blockers) ? args.blockers.map(String) : undefined,
        nextHandoff: typeof args.nextHandoff === 'string' ? args.nextHandoff : undefined,
        runId: typeof args.runId === 'string' ? args.runId : undefined,
        source: 'mcp',
      });
    }
    default:
      throw new Error(`Unknown MCP tool: ${name}`);
  }
}

/**
 * Handles a single JSON-RPC 2.0 MCP message and returns a JSON-RPC response object,
 * or `null` for notifications that expect no reply.
 */
export async function handleMcpRequest(
  rawMessage: unknown,
  opts: { version?: string; workspace?: string } = {},
): Promise<Record<string, unknown> | null> {
  if (!rawMessage || typeof rawMessage !== 'object' || Array.isArray(rawMessage)) {
    return { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid Request' } };
  }
  const msg = rawMessage as { jsonrpc?: unknown; id?: unknown; method?: unknown; params?: unknown };
  const hasId = 'id' in msg && msg.id !== undefined;
  const id = hasId ? msg.id : null;
  if (typeof msg.method !== 'string') {
    return hasId ? { jsonrpc: '2.0', id, error: { code: -32600, message: 'Missing JSON-RPC method' } } : null;
  }

  const root = opts.workspace ? path.resolve(opts.workspace) : getWorkspaceRoot();
  const version = opts.version ?? readVersionFallback();

  if (msg.method === 'notifications/initialized' || !hasId) {
    return null;
  }

  if (msg.method === 'initialize') {
    return {
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: '2024-11-05',
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'agent-hq', version },
      },
    };
  }

  if (msg.method === 'ping') {
    return { jsonrpc: '2.0', id, result: {} };
  }

  if (msg.method === 'tools/list') {
    return { jsonrpc: '2.0', id, result: { tools: MCP_TOOLS } };
  }

  if (msg.method === 'tools/call') {
    const params = msg.params && typeof msg.params === 'object' ? (msg.params as Record<string, unknown>) : {};
    const toolName = String(params.name ?? '');
    const toolArgs = params.arguments && typeof params.arguments === 'object' ? (params.arguments as Record<string, unknown>) : {};
    if (!toolName) {
      return { jsonrpc: '2.0', id, error: { code: -32602, message: 'tools/call requires params.name' } };
    }
    try {
      const data = await callMcpTool(toolName, toolArgs, root);
      return {
        jsonrpc: '2.0',
        id,
        result: {
          content: [{ type: 'text', text: JSON.stringify(data) }],
          isError: false,
        },
      };
    } catch (err) {
      return {
        jsonrpc: '2.0',
        id,
        result: {
          content: [{ type: 'text', text: JSON.stringify({ ok: false, error: (err as Error).message }) }],
          isError: true,
        },
      };
    }
  }

  return { jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${msg.method}` } };
}

/**
 * Starts the newline-delimited JSON-RPC 2.0 MCP server over stdio until `stdin` closes.
 */
export async function startMcpStdioServer(opts: { version?: string; workspace?: string } = {}): Promise<void> {
  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  const writeLine = (payload: unknown) => {
    process.stdout.write(`${JSON.stringify(payload)}\n`);
  };

  let chain = Promise.resolve();
  await new Promise<void>((resolve) => {
    rl.on('line', (line) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      chain = chain
        .then(async () => {
          let parsed: unknown;
          try {
            parsed = JSON.parse(trimmed);
          } catch {
            writeLine({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
            return;
          }
          const reply = await handleMcpRequest(parsed, opts);
          if (reply !== null) writeLine(reply);
        })
        .catch((err) => {
          writeLine({ jsonrpc: '2.0', id: null, error: { code: -32603, message: (err as Error)?.message || 'Internal MCP error' } });
        });
    });
    rl.once('close', () => {
      void chain.finally(() => resolve());
    });
  });
}
