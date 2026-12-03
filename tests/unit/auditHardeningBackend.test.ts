import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { IncomingMessage } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { isLoopbackRequest, parseAllowedCommand, resolveInside } from '../../server/security';
import { indexLessons, searchLessons } from '../../server/memory';
import { clampSize } from '../../server/pty';
import { resetConfigCache, saveConfig, setSecretProtector } from '../../server/config';
import { executableEnv } from '../../server/execution';
import { parseCliArgs } from '../../electron/cli';
import { handleMcpRequest } from '../../server/mcp';

const tempDirs: string[] = [];
function makeTmpDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  setSecretProtector(null);
  delete process.env.AGENT_HQ_CONFIG_DIR;
  resetConfigCache();
  while (tempDirs.length) fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

describe('backend security, memory, pty, config, execution & MCP hardening', () => {
  it('accepts IPv6 ::1 loopback requests and rejects non-local hosts/origins', () => {
    const okReq = { socket: { remoteAddress: '::1' }, headers: { host: '[::1]:5173', origin: 'http://[::1]:5173' } } as unknown as IncomingMessage;
    const bareV6 = { socket: { remoteAddress: '::1' }, headers: { host: '::1', origin: 'http://[::1]:4000' } } as unknown as IncomingMessage;
    const evilOrigin = { socket: { remoteAddress: '::1' }, headers: { host: '127.0.0.1:5173', origin: 'https://evil.example' } } as unknown as IncomingMessage;
    expect(isLoopbackRequest(okReq)).toBe(true);
    expect(isLoopbackRequest(bareV6)).toBe(true);
    expect(isLoopbackRequest(evilOrigin)).toBe(false);
  });

  it('blocks dangling symlinks and symlink loops inside resolveInside while allowing real files', () => {
    const root = makeTmpDir('ahq-sec-');
    fs.writeFileSync(path.join(root, 'inside.txt'), 'ok');
    expect(resolveInside(root, 'inside.txt')).toBe(path.join(root, 'inside.txt'));

    // Dangling symlink pointing outside the workspace
    fs.symlinkSync('/etc/nonexistent-outside-target', path.join(root, 'dangling-out'));
    expect(resolveInside(root, 'dangling-out')).toBeNull();
    expect(resolveInside(root, 'dangling-out/sub/file.txt')).toBeNull();

    // Symlink loop
    fs.symlinkSync('loop-b', path.join(root, 'loop-a'));
    fs.symlinkSync('loop-a', path.join(root, 'loop-b'));
    expect(resolveInside(root, 'loop-a')).toBeNull();
  });

  it('restricts git branch to read-only flags and rejects mutations', () => {
    expect(parseAllowedCommand('git branch --list').ok).toBe(true);
    expect(parseAllowedCommand('git branch -a').ok).toBe(true);
    expect(parseAllowedCommand('git branch --show-current').ok).toBe(true);
    expect(parseAllowedCommand('git branch -D feature').ok).toBe(false);
    expect(parseAllowedCommand('git branch -m main master').ok).toBe(false);
    expect(parseAllowedCommand('git branch new-branch').ok).toBe(false);
  });

  it('preserves other agents embeddings when liveIds is passed to indexLessons/searchLessons', async () => {
    const root = makeTmpDir('ahq-mem-');
    const lessons = [
      { id: 'a-1', agentId: 'agent-frontend', kind: 'fact' as const, text: 'Button token in globals.css', source: 'user' as const, createdAt: 1, updatedAt: 1, uses: 0, reinforced: 0 },
      { id: 'b-1', agentId: 'agent-backend', kind: 'fact' as const, text: 'Server port runs on 5173', source: 'user' as const, createdAt: 1, updatedAt: 1, uses: 0, reinforced: 0 },
    ];
    let embedCalls = 0;
    const mockEmbed = {
      model: 'mock-embed',
      embed: async (texts: string[]) => {
        embedCalls += texts.length;
        return texts.map((t) => [t.includes('Button') ? 1 : 0, t.includes('Server') ? 1 : 0]);
      },
    };
    const liveIds = new Set(lessons.map((l) => l.id));
    await indexLessons(root, lessons, mockEmbed, liveIds);
    expect(embedCalls).toBe(2);

    // Search only agent-frontend lessons while supplying all liveIds so b-1 stays cached
    embedCalls = 0;
    const subsetHits = await searchLessons(root, [lessons[0]], 'Button token', mockEmbed, 5, liveIds);
    expect(subsetHits.mode).toBe('hybrid');
    expect(subsetHits.hits[0].lesson.id).toBe('a-1');

    // Re-running with all lessons should NOT re-embed b-1 (only query text embeds once)
    embedCalls = 0;
    await searchLessons(root, lessons, 'Server port', mockEmbed, 5, liveIds);
    expect(embedCalls).toBe(1);
  });

  it('clamps pty clampSize safely and ignores boolean, empty, or null values', () => {
    expect(clampSize(null, '')).toEqual({ cols: 80, rows: 24 });
    expect(clampSize(true, false)).toEqual({ cols: 80, rows: 24 });
    expect(clampSize(999, 1)).toEqual({ cols: 500, rows: 2 });
    expect(clampSize(5, 300)).toEqual({ cols: 10, rows: 200 });
    expect(clampSize('120', '35')).toEqual({ cols: 120, rows: 35 });
  });

  it('writes secret.key atomically with resetConfigCache leaving no temp files', () => {
    const dir = makeTmpDir('ahq-cfg-');
    process.env.AGENT_HQ_CONFIG_DIR = dir;
    resetConfigCache();
    saveConfig({
      connections: {
        anthropic: { providerId: 'anthropic', method: 'api_key', apiKey: 'sk-ant-test-secret-1234', connectedAt: '2026-12-03T00:00:00Z' },
      },
    });
    const files = fs.readdirSync(dir);
    expect(files.some((f) => f.includes('.tmp'))).toBe(false);
    expect(files).toContain('secret.key');
    expect(files).toContain('config.json');
    resetConfigCache();
  });

  it('adds ELECTRON_RUN_AS_NODE=1 only when packaged Electron binary spawns itself', () => {
    const baseEnv = { PATH: '/usr/bin' };
    expect(executableEnv('/opt/AgentHQ/agent-hq', baseEnv, '/opt/AgentHQ/agent-hq', true)).toEqual({
      PATH: '/usr/bin',
      ELECTRON_RUN_AS_NODE: '1',
    });
    expect(executableEnv('/usr/bin/node.exe', baseEnv, '/usr/bin/node.exe', true)).toBe(baseEnv);
    expect(executableEnv('/usr/bin/node', baseEnv, '/opt/AgentHQ/agent-hq', true)).toBe(baseEnv);
    expect(executableEnv('/usr/bin/python3', baseEnv, '/opt/AgentHQ/agent-hq', false)).toBe(baseEnv);
  });

  it('keeps explicit "." workspace arg in parseCliArgs when running packaged', () => {
    const cwd = makeTmpDir('ahq-cli-pkg-');
    const parsed = parseCliArgs(['agent-hq', '.'], { isPackaged: true, cwd });
    expect(parsed.workspace).toBe(cwd);
  });

  it('validates hardened MCP schemas and rejects non-object worker files', async () => {
    const root = makeTmpDir('ahq-mcp-');
    const listReply = (await handleMcpRequest({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, { workspace: root })) as {
      result: { tools: Array<{ name: string; inputSchema: { properties: Record<string, unknown> } }> };
    };
    const cpTool = listReply.result.tools.find((t) => t.name === 'agent_hq_progress_checkpoint');
    expect(cpTool?.inputSchema.properties.verification).toBeDefined();
    expect(cpTool?.inputSchema.properties.qaVerdict).toBeDefined();
    expect(cpTool?.inputSchema.properties.runId).toBeDefined();

    const runTool = listReply.result.tools.find((t) => t.name === 'agent_hq_run_prompt');
    expect(runTool?.inputSchema.properties.continueGoal).toBeDefined();

    const badStage = (await handleMcpRequest(
      {
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: { name: 'agent_hq_worker_stage', arguments: { taskId: 't1', files: ['not-an-object'] } },
      },
      { workspace: root },
    )) as { result: { isError: boolean; content: Array<{ text: string }> } };
    expect(badStage.result.isError).toBe(true);
    expect(badStage.result.content[0].text).toContain('files');
  });
});
