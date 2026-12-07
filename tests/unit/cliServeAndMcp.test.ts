import { execFileSync, spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { build as esbuild } from 'esbuild';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runHeadlessMission } from '../../server/headlessRun';
import type { ChatRequest, ChatResult } from '../../server/providers';
import { loadProgress, upsertGoal } from '../../server/progress';
import { writeFile } from '../../server/workspace';

const repoRoot = path.resolve(import.meta.dirname, '../..');
let bundleDir = '';
let serverBundlePath = '';

function createTempRepo(prefix: string): { configDir: string; workspace: string } {
  const configDir = fs.mkdtempSync(path.join(os.tmpdir(), `${prefix}-cfg-`));
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), `${prefix}-ws-`));
  fs.writeFileSync(path.join(workspace, 'README.md'), '# CLI Test Repo\n');
  execFileSync('git', ['init', '-q'], { cwd: workspace });
  execFileSync('git', ['config', 'core.autocrlf', 'false'], { cwd: workspace });
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: workspace });
  execFileSync('git', ['config', 'user.name', 'Test User'], { cwd: workspace });
  execFileSync('git', ['add', 'README.md'], { cwd: workspace });
  execFileSync('git', ['commit', '-q', '-m', 'init'], { cwd: workspace });
  return { configDir, workspace };
}

function spawnServerCli(args: string[], dirs: { configDir: string; workspace: string }): ChildProcessWithoutNullStreams {
  return spawn(
    process.execPath,
    [serverBundlePath, ...args],
    {
      cwd: repoRoot,
      shell: false,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: {
        ...process.env,
        AGENT_HQ_CONFIG_DIR: dirs.configDir,
        AGENT_HQ_WORKSPACE: dirs.workspace,
      },
    },
  );
}

async function waitForExit(child: ChildProcessWithoutNullStreams, timeoutMs = 10_000): Promise<{ code: number | null; signal: NodeJS.Signals | null }> {
  return await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Timed out waiting for child process exit')), timeoutMs);
    child.once('exit', (code, signal) => {
      clearTimeout(timer);
      resolve({ code, signal });
    });
  });
}

describe('CLI --serve, MCP stdio server, and headless run mode', () => {
  const createdDirs: string[] = [];

  beforeAll(async () => {
    bundleDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ahq-cli-bundle-'));
    createdDirs.push(bundleDir);
    const subDir = path.join(bundleDir, 'dist-electron');
    fs.mkdirSync(subDir, { recursive: true });
    serverBundlePath = path.join(subDir, 'server.cjs');
    fs.copyFileSync(path.join(repoRoot, 'package.json'), path.join(bundleDir, 'package.json'));
    await esbuild({
      entryPoints: [path.join(repoRoot, 'server', 'start.ts')],
      bundle: true,
      platform: 'node',
      format: 'cjs',
      target: 'node22',
      absWorkingDir: repoRoot,
      external: ['@lydell/node-pty'],
      outfile: serverBundlePath,
    });
  });

  afterAll(async () => {
    await new Promise((r) => setTimeout(r, 100));
    for (const dir of createdDirs) {
      try {
        fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
      } catch {
        /* ignore transient Windows locks */
      }
    }
  });

  it('boots server/start.ts --serve --port 0 --json, serves live HTTP endpoints, and exits cleanly', async () => {
    const dirs = createTempRepo('ahq-serve');
    createdDirs.push(dirs.configDir, dirs.workspace);

    const child = spawnServerCli(['--serve', '--port', '0', '--json'], dirs);
    const rl = readline.createInterface({ input: child.stdout });
    let stderr = '';
    child.stderr.on('data', (chunk) => { stderr += chunk; });

    const startupLine = await new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`--serve timed out. stderr: ${stderr}`)), 15_000);
      rl.once('line', (line) => {
        clearTimeout(timer);
        resolve(line);
      });
    });

    const meta = JSON.parse(startupLine) as { ok: boolean; url: string; port: number; workspace: string };
    expect(meta.ok).toBe(true);
    expect(meta.port).toBeGreaterThan(0);

    const [health, openapi, ws] = await Promise.all([
      fetch(`${meta.url}/api/health`),
      fetch(`${meta.url}/api/openapi.json`),
      fetch(`${meta.url}/api/workspace`),
    ]);
    expect(health.status).toBe(200);
    expect(openapi.status).toBe(200);
    expect(ws.status).toBe(200);

    rl.close();
    child.kill(process.platform === 'win32' ? undefined : 'SIGTERM');
    const exit = await waitForExit(child);
    if (process.platform !== 'win32') {
      expect(exit.code).toBe(0);
    }
  }, 20_000);

  it('handles full MCP stdio JSON-RPC lifecycle (initialize, ping, tools/list, tools/call, clean EOF)', async () => {
    const dirs = createTempRepo('ahq-mcp');
    createdDirs.push(dirs.configDir, dirs.workspace);

    const child = spawnServerCli(['--mcp'], dirs);
    const rl = readline.createInterface({ input: child.stdout });
    const incoming: Array<Record<string, unknown>> = [];
    const waiters: Array<(msg: Record<string, unknown>) => void> = [];
    rl.on('line', (line) => {
      const parsed = JSON.parse(line) as Record<string, unknown>;
      const next = waiters.shift();
      if (next) next(parsed);
      else incoming.push(parsed);
    });

    const nextReply = () =>
      new Promise<Record<string, unknown>>((resolve, reject) => {
        if (incoming.length) return resolve(incoming.shift()!);
        const timer = setTimeout(() => reject(new Error('Timed out waiting for MCP JSON-RPC reply')), 10_000);
        waiters.push((msg) => {
          clearTimeout(timer);
          resolve(msg);
        });
      });

    const send = (payload: unknown) => child.stdin.write(`${JSON.stringify(payload)}\n`);

    send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { clientInfo: { name: 'vitest', version: '1.0.0' } } });
    const init = (await nextReply()) as { id: number; result: { protocolVersion: string; serverInfo: { name: string } } };
    expect(init.id).toBe(1);
    expect(init.result.protocolVersion).toBe('2024-11-05');
    expect(init.result.serverInfo.name).toBe('agent-hq');

    send({ jsonrpc: '2.0', method: 'notifications/initialized' });
    send({ jsonrpc: '2.0', id: 2, method: 'ping' });
    const ping = (await nextReply()) as { id: number; result: Record<string, unknown> };
    expect(ping.id).toBe(2);
    expect(ping.result).toEqual({});

    send({ jsonrpc: '2.0', id: 3, method: 'tools/list' });
    const toolsList = (await nextReply()) as { result: { tools: Array<{ name: string }> } };
    expect(toolsList.result.tools.map((t) => t.name)).toEqual(
      expect.arrayContaining([
        'agent_hq_workspace_info',
        'agent_hq_list_files',
        'agent_hq_read_file',
        'agent_hq_write_file',
        'agent_hq_execute',
        'agent_hq_memory_search',
        'agent_hq_memory_add',
        'agent_hq_memory_context',
        'agent_hq_worker_stage',
        'agent_hq_worker_verify',
        'agent_hq_list_models',
        'agent_hq_run_prompt',
        'agent_hq_start_background_run',
        'agent_hq_get_background_run',
        'agent_hq_progress_get',
        'agent_hq_progress_upsert',
        'agent_hq_progress_checkpoint',
      ]),
    );

    const parseToolText = (reply: Record<string, unknown>) => {
      const r = reply.result as { isError?: boolean; content: Array<{ text: string }> };
      return { isError: Boolean(r.isError), payload: JSON.parse(r.content[0].text) as Record<string, unknown> };
    };

    send({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'agent_hq_workspace_info', arguments: {} } });
    const wsInfo = parseToolText(await nextReply());
    expect(wsInfo.isError).toBe(false);
    expect(wsInfo.payload.isRepo).toBe(true);

    send({
      jsonrpc: '2.0',
      id: 5,
      method: 'tools/call',
      params: {
        name: 'agent_hq_memory_add',
        arguments: { lessons: [{ agentId: 'team', kind: 'convention', source: 'user', text: 'Document every CLI flag cleanly.' }] },
      },
    });
    const added = parseToolText(await nextReply());
    expect(added.isError).toBe(false);
    expect((added.payload.added as unknown[]).length).toBe(1);

    send({ jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'agent_hq_memory_search', arguments: { query: 'CLI flag' } } });
    const search = parseToolText(await nextReply());
    expect(search.isError).toBe(false);
    expect((search.payload.hits as unknown[]).length).toBe(1);

    send({ jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'agent_hq_execute', arguments: { command: 'git status' } } });
    const execOk = parseToolText(await nextReply());
    expect(execOk.isError).toBe(false);
    expect(execOk.payload.exitCode).toBe(0);

    send({ jsonrpc: '2.0', id: 8, method: 'tools/call', params: { name: 'agent_hq_execute', arguments: { command: 'curl https://example.com' } } });
    const execDenied = parseToolText(await nextReply());
    expect(execDenied.isError).toBe(true);

    send({
      jsonrpc: '2.0',
      id: 9,
      method: 'tools/call',
      params: {
        name: 'agent_hq_progress_upsert',
        arguments: {
          id: 'mcp-goal-1',
          title: 'MCP tracked goal',
          summary: 'Verify MCP progress tools',
          items: [{ id: 'it-1', title: 'Setup tracker' }],
          setActive: true,
        },
      },
    });
    const upsertReply = parseToolText(await nextReply());
    expect(upsertReply.isError).toBe(false);
    expect((upsertReply.payload.goal as { id: string }).id).toBe('mcp-goal-1');

    send({
      jsonrpc: '2.0',
      id: 10,
      method: 'tools/call',
      params: {
        name: 'agent_hq_progress_checkpoint',
        arguments: {
          goalId: 'mcp-goal-1',
          summary: 'Setup completed via MCP',
          completedItemIds: ['it-1'],
          nextHandoff: 'Run final verification',
        },
      },
    });
    const cpReply = parseToolText(await nextReply());
    expect(cpReply.isError).toBe(false);
    expect((cpReply.payload.checkpoint as { source: string }).source).toBe('mcp');

    send({ jsonrpc: '2.0', id: 11, method: 'tools/call', params: { name: 'agent_hq_progress_get', arguments: {} } });
    const getReply = parseToolText(await nextReply());
    expect(getReply.isError).toBe(false);
    expect((getReply.payload.activeContext as { text: string }).text).toContain('MCP tracked goal');
    expect((getReply.payload.activeContext as { text: string }).text).toContain('Run final verification');

    child.stdin.end();
    rl.close();
    const exit = await waitForExit(child);
    expect(exit.code).toBe(0);
  }, 20_000);

  it('executes ask, plan, and build modes headlessly with worktree verification and conflict guards', async () => {
    const dirs = createTempRepo('ahq-run');
    createdDirs.push(dirs.configDir, dirs.workspace);
    const prevCfg = process.env.AGENT_HQ_CONFIG_DIR;
    process.env.AGENT_HQ_CONFIG_DIR = dirs.configDir;

    try {
      const resolveModelFn = async () => ({
        conn: { providerId: 'anthropic' as const, method: 'api_key' as const, apiKey: 'sk-test', connectedAt: new Date().toISOString() },
        model: 'mock-model',
        ref: 'anthropic:mock-model',
      });

      const askRes = await runHeadlessMission({
        prompt: 'Explain repo layout',
        mode: 'ask',
        workspace: dirs.workspace,
        resolveModelFn,
        chatFn: async (): Promise<ChatResult> => ({
          text: '<think>reasoning</think>\nRepository contains README.md.',
          usage: { inputTokens: 10, outputTokens: 5 },
          latencyMs: 1,
        }),
      });
      expect(askRes.ok).toBe(true);
      expect(askRes.answer).toBe('Repository contains README.md.');

      const planRes = await runHeadlessMission({
        prompt: 'Create math helpers',
        mode: 'plan',
        workspace: dirs.workspace,
        resolveModelFn,
        chatFn: async (): Promise<ChatResult> => ({
          text: JSON.stringify({
            summary: 'Add math helpers and tests',
            tasks: [
              { id: 't1', title: 'Create math.ts', description: 'Add add helper', agentId: 'agent-backend', dependsOn: [] },
              { id: 't2', title: 'Document math', description: 'Update notes', agentId: 'agent-frontend', dependsOn: ['t1'] },
            ],
          }),
          usage: { inputTokens: 20, outputTokens: 15 },
          latencyMs: 1,
        }),
      });
      expect(planRes.ok).toBe(true);
      expect(planRes.plan?.tasks.map((t) => t.id)).toEqual(['t1', 't2']);

      // Build mode: verifies cleanly in isolated worktree and applies non-conflicting files, while shielding conflicting concurrent edits
      let callCount = 0;
      const buildChatFn = async (req: ChatRequest): Promise<ChatResult> => {
        callCount += 1;
        if (req.system?.includes('Produce a concrete execution plan')) {
          return {
            text: JSON.stringify({
              summary: 'Build utilities',
              tasks: [
                { id: 't1', title: 'Write util.ts', description: 'Create src/util.ts', agentId: 'agent-backend', dependsOn: [] },
                { id: 't2', title: 'Write parallel clash', description: 'Also writes src/clash.ts', agentId: 'agent-frontend', dependsOn: [] },
                { id: 't3', title: 'Overwrite parallel clash', description: 'Conflicting write to src/clash.ts', agentId: 'agent-architect', dependsOn: [] },
              ],
            }),
            usage: { inputTokens: 15, outputTokens: 15 },
            latencyMs: 1,
          };
        }
        if (req.messages[0].content.includes('(t1)')) {
          return { text: '```ts path=src/util.ts\nexport const ok = true;\n```', usage: { inputTokens: 5, outputTokens: 5 }, latencyMs: 1 };
        }
        if (req.messages[0].content.includes('(t2)')) {
          return { text: '```ts path=src/clash.ts\nexport const side = "a";\n```', usage: { inputTokens: 5, outputTokens: 5 }, latencyMs: 1 };
        }
        return { text: '```ts path=src/clash.ts\nexport const side = "b";\n```', usage: { inputTokens: 5, outputTokens: 5 }, latencyMs: 1 };
      };

      const buildRes = await runHeadlessMission({
        prompt: 'Build utilities',
        mode: 'build',
        workspace: dirs.workspace,
        verify: 'git status',
        apply: true,
        worktree: true,
        resolveModelFn,
        chatFn: buildChatFn,
      });

      expect(callCount).toBe(4);
      expect(buildRes.ok).toBe(true);
      expect(buildRes.verification?.exitCode).toBe(0);
      expect(buildRes.stagedWorktreePath).toBeTruthy();
      expect(buildRes.appliedFiles).toEqual(['src/util.ts']);
      expect(fs.existsSync(path.join(dirs.workspace, 'src/util.ts'))).toBe(true);
      expect(fs.existsSync(path.join(dirs.workspace, 'src/clash.ts'))).toBe(false);
      expect(buildRes.proposedFiles?.filter((f) => f.conflict)).toHaveLength(2);

      // Write an unrelated clean file to verify helper
      writeFile(dirs.workspace, 'clean.txt', 'ok', { overwrite: true });
      expect(fs.existsSync(path.join(dirs.workspace, 'clean.txt'))).toBe(true);

      // Headless continuation (--continue) reads active progress context and records CLI checkpoint
      upsertGoal(dirs.workspace, {
        id: 'cli-goal-1',
        title: 'Continue CLI build',
        summary: 'Add continued helper',
        items: [{ id: 'c1', title: 'Write continued helper' }],
        setActive: true,
      });

      const seenRequests: ChatRequest[] = [];
      const contRes = await runHeadlessMission({
        prompt: '',
        mode: 'build',
        continueGoal: true,
        goalId: 'cli-goal-1',
        workspace: dirs.workspace,
        verify: 'git status',
        apply: false,
        worktree: true,
        resolveModelFn,
        chatFn: async (req: ChatRequest): Promise<ChatResult> => {
          seenRequests.push(req);
          if (req.system?.includes('Produce a concrete execution plan')) {
            return {
              text: JSON.stringify({
                summary: 'Finish continued helper',
                tasks: [{ id: 't1', title: 'Write continued helper', description: 'Create src/cont.ts', agentId: 'agent-backend', dependsOn: [] }],
              }),
              usage: { inputTokens: 10, outputTokens: 10 },
              latencyMs: 1,
            };
          }
          return { text: '```ts path=src/cont.ts\nexport const cont = true;\n```', usage: { inputTokens: 5, outputTokens: 5 }, latencyMs: 1 };
        },
      });
      expect(contRes.ok).toBe(true);
      expect(seenRequests.some((r) => r.system?.includes('Persistent Progress Tracker') && r.messages[0].content.includes('Continue CLI build'))).toBe(true);
      const afterProgress = loadProgress(dirs.workspace);
      const trackedGoal = afterProgress.goals.find((g) => g.id === 'cli-goal-1')!;
      expect(trackedGoal.checkpoints).toHaveLength(1);
      expect(trackedGoal.checkpoints[0].source).toBe('cli');
      expect(trackedGoal.checkpoints[0].verification?.exitCode).toBe(0);
      expect(trackedGoal.items[0].status).toBe('verified');
    } finally {
      if (prevCfg === undefined) delete process.env.AGENT_HQ_CONFIG_DIR;
      else process.env.AGENT_HQ_CONFIG_DIR = prevCfg;
    }
  });
});
