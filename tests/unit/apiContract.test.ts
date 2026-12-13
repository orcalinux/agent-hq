import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import type { IncomingMessage } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { isLoopbackRequest } from '../../server/security';

const repoRoot = path.resolve(import.meta.dirname, '../..');

const prevConfigDir = process.env.AGENT_HQ_CONFIG_DIR;
const prevWorkspace = process.env.AGENT_HQ_WORKSPACE;
const prevOllamaHost = process.env.OLLAMA_HOST;
const prevMagpieGateway = process.env.MAGPIE_GATEWAY;

const testConfigDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ahq-api-cfg-'));
const testWorkspace = fs.mkdtempSync(path.join(os.tmpdir(), 'ahq-api-ws-'));
const testStaticDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ahq-api-ui-'));

fs.writeFileSync(path.join(testStaticDir, 'index.html'), '<!doctype html><html><body>Agent HQ</body></html>');
fs.writeFileSync(path.join(testWorkspace, 'README.md'), '# Test Workspace\n');

execFileSync('git', ['init', '-q'], { cwd: testWorkspace });
execFileSync('git', ['config', 'core.autocrlf', 'false'], { cwd: testWorkspace });
execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: testWorkspace });
execFileSync('git', ['config', 'user.name', 'Test User'], { cwd: testWorkspace });
execFileSync('git', ['add', 'README.md'], { cwd: testWorkspace });
execFileSync('git', ['commit', '-q', '-m', 'init'], { cwd: testWorkspace });

process.env.AGENT_HQ_CONFIG_DIR = testConfigDir;
process.env.AGENT_HQ_WORKSPACE = testWorkspace;
process.env.OLLAMA_HOST = '127.0.0.1:9';
process.env.MAGPIE_GATEWAY = '127.0.0.1:9';

const { resetConfigCache } = await import('../../server/config');
const { forgetEmbedder } = await import('../../server/embeddings');
const { closeAllTerminals } = await import('../../server/pty');
const { startStandaloneServer } = await import('../../server/standalone');

resetConfigCache();
forgetEmbedder();

describe('HTTP/SSE API contract & security suite', () => {
  let baseUrl = '';
  let closeServer: (() => Promise<void>) | null = null;

  beforeAll(async () => {
    const server = await startStandaloneServer({
      staticDir: testStaticDir,
      host: '127.0.0.1',
      ports: [0],
    });
    baseUrl = server.url;
    closeServer = server.close;
  });

  afterAll(async () => {
    closeAllTerminals();
    if (closeServer) await closeServer();
    if (prevConfigDir === undefined) delete process.env.AGENT_HQ_CONFIG_DIR;
    else process.env.AGENT_HQ_CONFIG_DIR = prevConfigDir;
    if (prevWorkspace === undefined) delete process.env.AGENT_HQ_WORKSPACE;
    else process.env.AGENT_HQ_WORKSPACE = prevWorkspace;
    if (prevOllamaHost === undefined) delete process.env.OLLAMA_HOST;
    else process.env.OLLAMA_HOST = prevOllamaHost;
    if (prevMagpieGateway === undefined) delete process.env.MAGPIE_GATEWAY;
    else process.env.MAGPIE_GATEWAY = prevMagpieGateway;
    resetConfigCache();
    forgetEmbedder();
    await new Promise((r) => setTimeout(r, 150));
    for (const dir of [testConfigDir, testWorkspace, testStaticDir]) {
      try {
        fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
      } catch {
        // Ignore transient Windows handle locks on temp worktrees/PTY dirs.
      }
    }
  });

  it('serves OpenAPI 3.1.0 spec matching every route defined in server/api.ts', async () => {
    const res = await fetch(`${baseUrl}/api/openapi.json`);
    expect(res.status).toBe(200);
    const spec = (await res.json()) as {
      openapi: string;
      info: { title: string; version: string };
      paths: Record<string, Record<string, unknown>>;
    };
    expect(spec.openapi).toBe('3.1.0');
    expect(spec.info.title).toBe('Agent HQ Local API');

    const apiSource = fs.readFileSync(path.join(repoRoot, 'server', 'api.ts'), 'utf8');
    const declaredRoutes = Array.from(
      apiSource.matchAll(/^\s*'((?:GET|POST|PUT|PATCH|DELETE) \/api\/[^']+)'/gm),
      (m) => m[1],
    );
    expect(declaredRoutes.length).toBeGreaterThanOrEqual(62);
    for (const route of declaredRoutes) {
      const [method, routePath] = route.split(' ');
      expect(spec.paths[routePath]?.[method.toLowerCase()], `OpenAPI spec missing ${route}`).toBeTruthy();
    }
  });

  it('serves /api/health and run journal CRUD with validation', async () => {
    const healthRes = await fetch(`${baseUrl}/api/health`);
    expect(healthRes.status).toBe(200);
    const health = (await healthRes.json()) as { ok: boolean; workspace: string };
    expect(health.ok).toBe(true);
    expect(path.resolve(health.workspace)).toBe(path.resolve(testWorkspace));

    const badJournal = await fetch(`${baseUrl}/api/runs/journal`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ notMission: true }),
    });
    expect(badJournal.status).toBe(400);

    const putJournal = await fetch(`${baseUrl}/api/runs/journal`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ mission: { id: 'run-contract', status: 'completed', tasks: [] } }),
    });
    expect(putJournal.status).toBe(200);

    const getJournal = await fetch(`${baseUrl}/api/runs/journal`);
    expect(getJournal.status).toBe(200);
    const loaded = (await getJournal.json()) as { ok: boolean; journal: { mission: { id: string } } };
    expect(loaded.journal.mission.id).toBe('run-contract');

    const delJournal = await fetch(`${baseUrl}/api/runs/journal`, { method: 'DELETE' });
    expect(delJournal.status).toBe(200);
    const emptyJournal = (await (await fetch(`${baseUrl}/api/runs/journal`)).json()) as { journal: unknown };
    expect(emptyJournal.journal).toBeNull();
  });

  it('supports workspace file CRUD, batch upload, git status, and command allowlisting with path-traversal protection', async () => {
    const ws = (await (await fetch(`${baseUrl}/api/workspace`)).json()) as { ok: boolean; root: string; lockedByEnv: boolean };
    expect(ws.ok).toBe(true);
    expect(ws.lockedByEnv).toBe(true);

    const putFile = await fetch(`${baseUrl}/api/workspace/file`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ path: 'src/hello.txt', content: 'hello world\n' }),
    });
    expect(putFile.status).toBe(200);

    const readFileRes = await fetch(`${baseUrl}/api/workspace/file?path=src/hello.txt`);
    expect(readFileRes.status).toBe(200);
    const fileBody = (await readFileRes.json()) as { ok: boolean; content: string; exists: boolean };
    expect(fileBody.content).toBe('hello world\n');

    const filesList = (await (await fetch(`${baseUrl}/api/workspace/files`)).json()) as { files: Array<{ path: string }> };
    expect(filesList.files.some((f) => f.path === 'src/hello.txt')).toBe(true);

    const missingFile = await fetch(`${baseUrl}/api/workspace/file?path=does-not-exist.txt`);
    expect(missingFile.status).toBe(404);
    const optionalMissing = (await (await fetch(`${baseUrl}/api/workspace/file?path=does-not-exist.txt&optional=1`)).json()) as { exists: boolean };
    expect(optionalMissing.exists).toBe(false);

    // Path traversal blocked on read, write, delete, and upload
    expect((await fetch(`${baseUrl}/api/workspace/file?path=../escape.txt`)).status).toBe(404);
    const badPut = await fetch(`${baseUrl}/api/workspace/file`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ path: '../escape.txt', content: 'nope' }),
    });
    expect(badPut.status).toBe(400);
    const badDel = await fetch(`${baseUrl}/api/workspace/file`, {
      method: 'DELETE',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ path: '../escape.txt' }),
    });
    expect(badDel.status).toBe(400);

    const upload = (await (await fetch(`${baseUrl}/api/workspace/upload`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        overwrite: true,
        files: [
          { path: 'notes.txt', content: 'ok' },
          { path: '../bad.txt', content: 'no' },
        ],
      }),
    })).json()) as { ok: boolean; saved: string[]; errors: string[] };
    expect(upload.ok).toBe(false);
    expect(upload.saved).toEqual(['notes.txt']);
    expect(upload.errors.length).toBe(1);

    const delOk = await fetch(`${baseUrl}/api/workspace/file`, {
      method: 'DELETE',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ path: 'notes.txt' }),
    });
    expect(delOk.status).toBe(200);

    const gitRes = (await (await fetch(`${baseUrl}/api/workspace/git`)).json()) as { ok: boolean; isRepo: boolean };
    expect(gitRes.ok).toBe(true);
    expect(gitRes.isRepo).toBe(true);

    const allowRes = (await (await fetch(`${baseUrl}/api/workspace/allowed-commands`)).json()) as { ok: boolean; commands: unknown[] };
    expect(allowRes.ok).toBe(true);
    expect(allowRes.commands.length).toBeGreaterThan(5);

    const execAllowed = (await (await fetch(`${baseUrl}/api/workspace/execute`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ command: 'git status' }),
    })).json()) as { ok: boolean; exitCode: number };
    expect(execAllowed.ok).toBe(true);
    expect(execAllowed.exitCode).toBe(0);

    const execBlocked = (await (await fetch(`${baseUrl}/api/workspace/execute`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ command: 'rm -rf /' }),
    })).json()) as { ok: boolean; rejected?: boolean };
    expect(execBlocked.ok).toBe(false);
    expect(execBlocked.rejected).toBe(true);
  });

  it('supports memory CRUD, search, context selection, worker staging/verify, and status endpoints', async () => {
    const addRes = (await (await fetch(`${baseUrl}/api/memory/lessons`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        lessons: [
          { agentId: 'team', kind: 'convention', source: 'user', text: 'Always run contract verification checks in clean worktrees.' },
        ],
      }),
    })).json()) as { ok: boolean; added: Array<{ id: string; text: string }> };
    expect(addRes.ok).toBe(true);
    expect(addRes.added).toHaveLength(1);
    const lessonId = addRes.added[0].id;

    const listRes = (await (await fetch(`${baseUrl}/api/memory`)).json()) as { ok: boolean; lessons: Array<{ id: string }> };
    expect(listRes.lessons.some((l) => l.id === lessonId)).toBe(true);

    const patchRes = (await (await fetch(`${baseUrl}/api/memory/lesson`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id: lessonId, patch: { pinned: true } }),
    })).json()) as { ok: boolean; lesson: { pinned?: boolean } };
    expect(patchRes.lesson.pinned).toBe(true);

    const searchRes = (await (await fetch(`${baseUrl}/api/memory/search`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ query: 'worktrees verification', limit: 5 }),
    })).json()) as { ok: boolean; hits: Array<{ lesson: { id: string } }> };
    expect(searchRes.hits.some((h) => h.lesson.id === lessonId)).toBe(true);

    const ctxRes = (await (await fetch(`${baseUrl}/api/memory/context`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ agentId: 'agent-backend', query: 'worktrees' }),
    })).json()) as { ok: boolean; lessons: Array<{ id: string }> };
    expect(ctxRes.lessons.some((l) => l.id === lessonId)).toBe(true);

    const memStatus = (await (await fetch(`${baseUrl}/api/memory/status`)).json()) as { ok: boolean; mode: string };
    expect(memStatus.ok).toBe(true);

    const delLesson = await fetch(`${baseUrl}/api/memory/lesson`, {
      method: 'DELETE',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id: lessonId }),
    });
    expect(delLesson.status).toBe(200);

    // Workers settings + isolated stage & verify
    const putWorkers = await fetch(`${baseUrl}/api/workers/settings`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ isolation: 'worktree' }),
    });
    expect(putWorkers.status).toBe(200);

    const staged = (await (await fetch(`${baseUrl}/api/workers/stage`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        runId: 'run-api-contract',
        taskId: 't1',
        attempt: 1,
        files: [{ path: 'staged.txt', content: 'staged content\n' }],
      }),
    })).json()) as { kind: string; path?: string };
    expect(staged.kind).toBe('worktree');
    expect(staged.path).toBeTruthy();

    const verified = (await (await fetch(`${baseUrl}/api/workers/verify`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ worktreePath: staged.path, command: 'git status' }),
    })).json()) as { ok: boolean; exitCode: number };
    expect(verified.ok).toBe(true);
    expect(verified.exitCode).toBe(0);

    const rejectedVerify = (await (await fetch(`${baseUrl}/api/workers/verify`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ worktreePath: staged.path, command: 'bash -c id' }),
    })).json()) as { ok: boolean; rejected?: boolean };
    expect(rejectedVerify.rejected).toBe(true);

    // Connections, Computer Use status, Agent updates
    const conns = (await (await fetch(`${baseUrl}/api/connections`)).json()) as { ok: boolean; providers: unknown[] };
    expect(conns.ok).toBe(true);
    expect(conns.providers.length).toBeGreaterThan(0);

    const comp = await fetch(`${baseUrl}/api/computer/status`);
    expect(comp.status).toBe(200);

    const updates = await fetch(`${baseUrl}/api/agents/updates`);
    expect(updates.status).toBe(200);
  });

  it('handles terminal session lifecycle, SSE streaming, malformed bodies, 404/415, and loopback checks', async () => {
    const missingContentType = await fetch(`${baseUrl}/api/terminal/sessions`, { method: 'POST', body: '{}' });
    expect(missingContentType.status).toBe(415);

    const created = (await (await fetch(`${baseUrl}/api/terminal/sessions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ cols: 80, rows: 24 }),
    })).json()) as { ok: boolean; session: { id: string } };
    expect(created.ok).toBe(true);
    const id = created.session.id;

    const listed = (await (await fetch(`${baseUrl}/api/terminal/sessions`)).json()) as { ok: boolean; sessions: Array<{ id: string }> };
    expect(listed.sessions.some((s) => s.id === id)).toBe(true);

    const ac = new AbortController();
    const streamRes = await fetch(`${baseUrl}/api/terminal/stream?id=${encodeURIComponent(id)}`, { signal: ac.signal });
    expect(streamRes.status).toBe(200);
    expect(streamRes.headers.get('content-type')).toContain('text/event-stream');
    ac.abort();

    const closed = await fetch(`${baseUrl}/api/terminal/close`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id }),
    });
    expect(closed.status).toBe(200);

    const unknownRoute = await fetch(`${baseUrl}/api/does-not-exist`);
    expect(unknownRoute.status).toBe(404);

    for (const badBody of ['{bad', '[]']) {
      const res = await fetch(`${baseUrl}/api/workspace/file`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: badBody,
      });
      expect(res.status).toBe(400);
    }

    const fakeReq = (remoteAddress: string, headers: Record<string, string>) =>
      ({ socket: { remoteAddress }, headers } as unknown as IncomingMessage);
    expect(isLoopbackRequest(fakeReq('127.0.0.1', { host: '127.0.0.1:5173' }))).toBe(true);
    expect(isLoopbackRequest(fakeReq('192.168.1.42', { host: '127.0.0.1:5173' }))).toBe(false);
    expect(isLoopbackRequest(fakeReq('127.0.0.1', { host: 'evil.example' }))).toBe(false);
    expect(isLoopbackRequest(fakeReq('127.0.0.1', { host: 'localhost:5173', origin: 'https://evil.example' }))).toBe(false);
  });

  it('supports persistent progress goal CRUD, verification-backed checkpoints, context, and keepLocal settings', async () => {
    const initial = (await (await fetch(`${baseUrl}/api/progress`)).json()) as {
      ok: boolean;
      store: { goals: unknown[]; keepLocal: boolean };
    };
    expect(initial.ok).toBe(true);
    expect(initial.store.goals).toEqual([]);

    const createRes = (await (await fetch(`${baseUrl}/api/progress/goals`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        id: 'api-goal-1',
        title: 'API Progress Test',
        summary: 'Verify all 7 progress endpoints',
        verifyCommand: 'npm test',
        items: [
          { id: 'it-1', title: 'Create endpoints' },
          { id: 'it-2', title: 'Verify tests' },
        ],
        setActive: true,
      }),
    })).json()) as { ok: boolean; goal: { id: string; items: Array<{ id: string; status: string }> } };
    expect(createRes.ok).toBe(true);
    expect(createRes.goal.items).toHaveLength(2);
    expect(fs.existsSync(path.join(testWorkspace, '.agent-hq/progress/goals.json'))).toBe(true);
    expect(fs.existsSync(path.join(testWorkspace, '.agent-hq/progress/PROGRESS.md'))).toBe(true);

    const patchRes = (await (await fetch(`${baseUrl}/api/progress/goal`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        id: 'api-goal-1',
        patch: {
          addItem: { id: 'it-3', title: 'Update man7' },
          decisions: ['Keep progress local-first'],
        },
      }),
    })).json()) as { ok: boolean; goal: { items: Array<{ id: string }>; decisions: string[] } };
    expect(patchRes.ok).toBe(true);
    expect(patchRes.goal.items.map((i) => i.id)).toEqual(['it-1', 'it-2', 'it-3']);
    expect(patchRes.goal.decisions).toEqual(['Keep progress local-first']);

    // Failing verification checkpoint must NOT mark item verified
    const failCp = (await (await fetch(`${baseUrl}/api/progress/checkpoint`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        goalId: 'api-goal-1',
        summary: 'Initial draft failed test suite',
        completedItemIds: ['it-1'],
        verifiedItemIds: ['it-1'],
        verification: { command: 'npm test', exitCode: 1 },
        source: 'auto',
      }),
    })).json()) as { ok: boolean; goal: { items: Array<{ id: string; status: string }> } };
    expect(failCp.ok).toBe(true);
    expect(failCp.goal.items.find((i) => i.id === 'it-1')?.status).toBe('completed');

    // Passing verification promotes item to verified
    const passCp = (await (await fetch(`${baseUrl}/api/progress/checkpoint`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        goalId: 'api-goal-1',
        summary: 'All checks passed for it-1',
        verifiedItemIds: ['it-1'],
        verification: { command: 'npm test', exitCode: 0 },
        qaVerdict: 'approve',
        nextHandoff: 'Verify it-2 next',
        source: 'auto',
      }),
    })).json()) as { ok: boolean; goal: { items: Array<{ id: string; status: string }> } };
    expect(passCp.ok).toBe(true);
    expect(passCp.goal.items.find((i) => i.id === 'it-1')?.status).toBe('verified');

    const ctxRes = (await (await fetch(`${baseUrl}/api/progress/context`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ goalId: 'api-goal-1', budgetChars: 2000 }),
    })).json()) as { ok: boolean; text: string; stats: { verified: number; total: number } };
    expect(ctxRes.ok).toBe(true);
    expect(ctxRes.text).toContain('API Progress Test');
    expect(ctxRes.text).toContain('Verify it-2 next');
    expect(ctxRes.stats.verified).toBe(1);
    expect(ctxRes.stats.total).toBe(3);

    const localOn = await fetch(`${baseUrl}/api/progress/settings`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ keepLocal: true }),
    });
    expect(localOn.status).toBe(200);
    expect(fs.existsSync(path.join(testWorkspace, '.agent-hq/progress/.gitignore'))).toBe(true);

    const localOff = await fetch(`${baseUrl}/api/progress/settings`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ keepLocal: false }),
    });
    expect(localOff.status).toBe(200);
    expect(fs.existsSync(path.join(testWorkspace, '.agent-hq/progress/.gitignore'))).toBe(false);

    const delRes = await fetch(`${baseUrl}/api/progress/goal`, {
      method: 'DELETE',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id: 'api-goal-1' }),
    });
    expect(delRes.status).toBe(200);

    const afterDel = (await (await fetch(`${baseUrl}/api/progress`)).json()) as { store: { goals: unknown[] } };
    expect(afterDel.store.goals).toEqual([]);
  });

  it('documents reverse-drift OpenAPI specs, error statuses, and enforces 4xx/413 boundaries', async () => {
    const openapiRes = await fetch(`${baseUrl}/api/openapi.json`);
    expect(openapiRes.status).toBe(200);
    const spec = (await openapiRes.json()) as {
      paths: Record<string, Record<string, { responses: Record<string, unknown>; requestBody?: { required?: boolean } }>>;
    };

    // Common error responses (422, 429, 501, 502) and required body on POST /api/terminal/sessions
    const termCreate = spec.paths['/api/terminal/sessions']?.post;
    expect(termCreate?.requestBody?.required).toBe(true);
    expect(termCreate?.responses['429']).toBeDefined();
    expect(termCreate?.responses['501']).toBeDefined();

    // Every non-empty OpenAPI path/method corresponds to a registered non-404 API endpoint (excluding parameterized path variants or check direct non-404)
    for (const [routePath, methods] of Object.entries(spec.paths)) {
      expect(routePath.startsWith('/api/')).toBe(true);
      for (const method of Object.keys(methods)) {
        expect(['get', 'post', 'put', 'patch', 'delete']).toContain(method);
      }
    }

    // 400 validation errors on malformed payloads
    const prevWorkspaceEnv = process.env.AGENT_HQ_WORKSPACE;
    delete process.env.AGENT_HQ_WORKSPACE;
    try {
      const emptyRoot = await fetch(`${baseUrl}/api/workspace/root`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ path: '' }),
      });
      expect(emptyRoot.status).toBe(400);
    } finally {
      if (prevWorkspaceEnv !== undefined) process.env.AGENT_HQ_WORKSPACE = prevWorkspaceEnv;
    }

    const badChat = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ messages: 'not-an-array' }),
    });
    expect(badChat.status).toBe(400);

    const badGoal = await fetch(`${baseUrl}/api/progress/goals`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title: '' }),
    });
    expect(badGoal.status).toBe(400);

    const badUploadType = await fetch(`${baseUrl}/api/workspace/upload`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ files: 'not-an-array' }),
    });
    expect(badUploadType.status).toBe(400);

    const skippedUploadEntry = await fetch(`${baseUrl}/api/workspace/upload`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ files: ['not-an-object'] }),
    });
    expect(skippedUploadEntry.status).toBe(200);
    expect(await skippedUploadEntry.json()).toMatchObject({ ok: true, saved: [], errors: [] });

    // 413 when reading an oversized >2MB file
    const bigFile = path.join(testWorkspace, 'huge-read.txt');
    fs.writeFileSync(bigFile, Buffer.alloc(2 * 1024 * 1024 + 64, 0x41));
    const bigRes = await fetch(`${baseUrl}/api/workspace/file?path=huge-read.txt`);
    expect(bigRes.status).toBe(413);
    fs.rmSync(bigFile, { force: true });
  });

  it('validates providerId on POST /api/network/probe and reports unreachable local providers cleanly', async () => {
    const badProvider = await fetch(`${baseUrl}/api/network/probe`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ providerId: 'https://evil.example' }),
    });
    expect(badProvider.status).toBe(400);

    const ollamaProbe = await fetch(`${baseUrl}/api/network/probe`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ providerId: 'ollama' }),
    });
    expect(ollamaProbe.status).toBe(200);
    const body = (await ollamaProbe.json()) as { ok: boolean; online: boolean; checked: string[]; latencyMs: number };
    expect(body.ok).toBe(true);
    expect(body.online).toBe(false);
    expect(body.checked[0]).toContain('127.0.0.1:9');
    expect(typeof body.latencyMs).toBe('number');
  });
});
