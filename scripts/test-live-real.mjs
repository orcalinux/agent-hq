#!/usr/bin/env node
/**
 * Real end-to-end live provider QA suite for Agent HQ.
 * ZERO mocked `/api/*` responses — exercises real Magpie, Ollama, Claude CLI,
 * Codex CLI, Chromium Playwright UI, Smart Auto-Learning + Auto-Specialist,
 * Hybrid Semantic Recall (nomic-embed-text), Multi-Agent Coding Mission +
 * Git Worktree Verification + QA Review + Reflection, Detached Background Runs,
 * and MCP Stdio JSON-RPC 2.0.
 *
 * SAFETY: Runs in completely isolated os.tmpdir() directories for
 * AGENT_HQ_CONFIG_DIR, AGENT_HQ_USER_DATA, and a fresh temp git workspace.
 */

import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const SERVER_ENTRY = path.join(REPO_ROOT, 'dist-electron', 'server.cjs');

const MAGPIE_URL = process.env.AGENT_HQ_LIVE_MAGPIE || 'http://127.0.0.1:3425';
const OLLAMA_URL = process.env.AGENT_HQ_LIVE_OLLAMA || 'http://127.0.0.1:11434';
const LOCAL_CHROME =
  '/home/mahmoud/.cache/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-linux64/chrome-headless-shell';
const CHROME_EXECUTABLE =
  process.env.PLAYWRIGHT_CHROME_PATH || (fs.existsSync(LOCAL_CHROME) ? LOCAL_CHROME : undefined);

const ROLES = [
  'Orchestrator (Sovereign)',
  'Architect (Aegis)',
  'Frontend (Pulse)',
  'Backend (Titan)',
  'QA and security (Sentinel)',
  'Junior agents (Nova, Byte)',
];

function log(section, msg, extra) {
  const ts = new Date().toISOString().slice(11, 19);
  if (extra !== undefined) {
    console.log(`[${ts}] [${section}] ${msg}`, typeof extra === 'string' ? extra : JSON.stringify(extra));
  } else {
    console.log(`[${ts}] [${section}] ${msg}`);
  }
}

function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function createIsolatedWorkspace() {
  const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-hq-live-real-'));
  const configDir = path.join(baseDir, 'config');
  const userDataDir = path.join(baseDir, 'user-data');
  const workspaceDir = path.join(baseDir, 'repo');

  fs.mkdirSync(configDir, { recursive: true });
  fs.mkdirSync(userDataDir, { recursive: true });
  fs.mkdirSync(path.join(workspaceDir, 'src'), { recursive: true });
  fs.mkdirSync(path.join(workspaceDir, 'test'), { recursive: true });

  fs.writeFileSync(
    path.join(workspaceDir, 'package.json'),
    JSON.stringify(
      {
        name: 'agent-hq-live-fixture',
        version: '1.0.0',
        type: 'module',
        scripts: {
          test: 'node --test',
        },
      },
      null,
      2,
    ) + '\n',
  );

  fs.writeFileSync(
    path.join(workspaceDir, 'src', 'math.ts'),
    'export function add(a: number, b: number): number {\n  return a + b;\n}\n',
  );

  fs.writeFileSync(
    path.join(workspaceDir, 'test', 'math.test.js'),
    [
      "import test from 'node:test';",
      "import assert from 'node:assert/strict';",
      "import { add } from '../src/math.ts';",
      '',
      "test('add returns sum of two numbers', () => {",
      '  assert.equal(add(2, 3), 5);',
      '});',
      '',
    ].join('\n'),
  );

  execFileSync('git', ['init', '-q'], { cwd: workspaceDir });
  execFileSync('git', ['config', 'user.name', 'Agent HQ Live Test'], { cwd: workspaceDir });
  execFileSync('git', ['config', 'user.email', 'live-test@agent-hq.local'], { cwd: workspaceDir });
  execFileSync('git', ['add', '.'], { cwd: workspaceDir });
  execFileSync('git', ['commit', '-q', '-m', 'chore: initial fixture'], { cwd: workspaceDir });

  // Verify fixture baseline test passes before Agent HQ touches it.
  execFileSync('npm', ['test'], { cwd: workspaceDir, stdio: 'pipe' });

  return { baseDir, configDir, userDataDir, workspaceDir };
}

async function startRealServer({ configDir, userDataDir, workspaceDir }) {
  assert.ok(
    fs.existsSync(SERVER_ENTRY),
    `Built server missing at ${SERVER_ENTRY}. Run "npm run build && npm run build:electron" first.`,
  );

  const env = {
    ...process.env,
    AGENT_HQ_CONFIG_DIR: configDir,
    AGENT_HQ_USER_DATA: userDataDir,
  };

  const child = spawn(
    process.execPath,
    [SERVER_ENTRY, '--serve', '--port', '0', '--workspace', workspaceDir, '--json'],
    { env, stdio: ['ignore', 'pipe', 'pipe'] },
  );

  let stderrBuf = '';
  child.stderr.on('data', (chunk) => {
    stderrBuf += chunk.toString();
  });

  const info = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`Server failed to emit startup JSON within 20s. stderr:\n${stderrBuf}`));
    }, 20_000);

    const rl = readline.createInterface({ input: child.stdout });
    rl.on('line', (line) => {
      const trimmed = line.trim();
      if (!trimmed.startsWith('{')) return;
      try {
        const parsed = JSON.parse(trimmed);
        if (parsed.ok && parsed.url) {
          clearTimeout(timer);
          rl.close();
          resolve(parsed);
        }
      } catch {
        // ignore non-JSON log lines
      }
    });

    child.once('exit', (code, sig) => {
      clearTimeout(timer);
      rl.close();
      reject(new Error(`Server exited early (code=${code}, signal=${sig}). stderr:\n${stderrBuf}`));
    });
  });

  return { child, info, getStderr: () => stderrBuf };
}

async function stopChild(child) {
  if (!child || child.exitCode !== null || child.killed) return;
  child.kill('SIGTERM');
  await new Promise((resolve) => {
    const t = setTimeout(() => {
      if (child.exitCode === null) child.kill('SIGKILL');
      resolve();
    }, 5000);
    child.once('exit', () => {
      clearTimeout(t);
      resolve();
    });
  });
}

async function apiJson(baseUrl, pathname, opts = {}) {
  const res = await fetch(`${baseUrl}${pathname}`, {
    method: opts.method || (opts.body ? 'POST' : 'GET'),
    headers: {
      ...(opts.body ? { 'content-type': 'application/json' } : {}),
      ...(opts.headers || {}),
    },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
    signal: opts.signal,
  });
  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error(`${opts.method || 'GET'} ${pathname} returned non-JSON (${res.status}): ${text.slice(0, 300)}`);
  }
  return { status: res.status, json };
}

async function streamChatSse(baseUrl, payload, timeoutMs = 90_000) {
  const res = await fetch(`${baseUrl}/api/chat`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(timeoutMs),
  });
  assert.equal(res.status, 200, `/api/chat returned HTTP ${res.status}`);
  const raw = await res.text();
  const events = [];
  let text = '';
  let doneEvent = null;
  let errorEvent = null;

  for (const chunk of raw.split('\n\n')) {
    const dataLine = chunk
      .split('\n')
      .find((l) => l.startsWith('data: '));
    if (!dataLine) continue;
    const ev = JSON.parse(dataLine.slice(6));
    events.push(ev);
    if (ev.type === 'delta' && typeof ev.text === 'string') text += ev.text;
    if (ev.type === 'done') doneEvent = ev;
    if (ev.type === 'error') errorEvent = ev;
  }

  return { events, text: text.trim(), doneEvent, errorEvent };
}

async function streamRunSse(baseUrl, runId, timeoutMs = 120_000) {
  const res = await fetch(`${baseUrl}/api/runs/stream?id=${encodeURIComponent(runId)}`, {
    signal: AbortSignal.timeout(timeoutMs),
  });
  assert.equal(res.status, 200, `/api/runs/stream returned HTTP ${res.status}`);
  const raw = await res.text();
  const events = [];
  let doneRun = null;

  for (const block of raw.split('\n\n')) {
    if (!block.trim()) continue;
    let eventName = 'message';
    let dataStr = '';
    for (const line of block.split('\n')) {
      if (line.startsWith('event: ')) eventName = line.slice(7).trim();
      else if (line.startsWith('data: ')) dataStr += line.slice(6);
    }
    if (!dataStr) continue;
    const parsed = JSON.parse(dataStr);
    events.push({ event: eventName, data: parsed });
    if (eventName === 'done') doneRun = parsed;
  }

  return { events, doneRun };
}

function pickModel(models, preferredIds) {
  for (const id of preferredIds) {
    const exact = models.find((m) => m.id === id || m.ref === id);
    if (exact) return exact;
  }
  return models.find((m) => !/embed/i.test(m.id)) || models[0];
}

async function runMcpStdioTest({ configDir, userDataDir, workspaceDir }) {
  const child = spawn(process.execPath, [SERVER_ENTRY, 'mcp', '--workspace', workspaceDir], {
    env: {
      ...process.env,
      AGENT_HQ_CONFIG_DIR: configDir,
      AGENT_HQ_USER_DATA: userDataDir,
    },
    stdio: ['pipe', 'pipe', 'pipe'],
  });

  let stderrBuf = '';
  child.stderr.on('data', (d) => {
    stderrBuf += d.toString();
  });

  const pending = new Map();
  const rl = readline.createInterface({ input: child.stdout });
  rl.on('line', (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    try {
      const msg = JSON.parse(trimmed);
      if (msg.id !== undefined && pending.has(msg.id)) {
        const { resolve, timer } = pending.get(msg.id);
        clearTimeout(timer);
        pending.delete(msg.id);
        resolve(msg);
      }
    } catch {
      // ignore non-JSON lines
    }
  });

  const rpc = (id, method, params = {}) =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`MCP JSON-RPC "${method}" (id=${id}) timed out. stderr:\n${stderrBuf}`));
      }, 20_000);
      pending.set(id, { resolve, timer });
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    });

  try {
    const initRes = await rpc(1, 'initialize', {
      protocolVersion: '2024-11-05',
      capabilities: {},
      clientInfo: { name: 'agent-hq-live-test', version: '1.0.0' },
    });
    assert.ok(initRes.result?.protocolVersion, `MCP initialize missing protocolVersion: ${JSON.stringify(initRes)}`);
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);

    const listRes = await rpc(2, 'tools/list', {});
    const toolNames = (listRes.result?.tools || []).map((t) => t.name);
    assert.ok(toolNames.includes('agent_hq_workspace_info'), 'MCP tools/list missing agent_hq_workspace_info');
    assert.ok(toolNames.includes('agent_hq_memory_search'), 'MCP tools/list missing agent_hq_memory_search');

    const wsRes = await rpc(3, 'tools/call', { name: 'agent_hq_workspace_info', arguments: {} });
    const wsText = wsRes.result?.content?.[0]?.text || '';
    assert.ok(wsText.includes(workspaceDir), `agent_hq_workspace_info should reference workspaceDir: ${wsText}`);

    const memRes = await rpc(4, 'tools/call', {
      name: 'agent_hq_memory_search',
      arguments: { query: 'helm' },
    });
    const memText = memRes.result?.content?.[0]?.text || '';
    assert.ok(/helm/i.test(memText), `agent_hq_memory_search should find auto-learned helm rule: ${memText}`);

    child.stdin.end();
    const exitCode = await new Promise((resolve) => {
      const t = setTimeout(() => {
        child.kill('SIGTERM');
        resolve(-1);
      }, 5000);
      child.once('exit', (code) => {
        clearTimeout(t);
        resolve(code);
      });
    });
    assert.equal(exitCode, 0, `MCP stdio server exited with code ${exitCode}. stderr:\n${stderrBuf}`);

    return {
      protocolVersion: initRes.result.protocolVersion,
      toolCount: toolNames.length,
      workspaceInfoOk: true,
      memorySearchOk: true,
    };
  } finally {
    rl.close();
    await stopChild(child);
  }
}

async function main() {
  const startedAt = Date.now();
  const dirs = createIsolatedWorkspace();
  let server = null;
  let browser = null;

  try {
    log('SETUP', `Isolated temp dir: ${dirs.baseDir}`);

    // =========================================================================
    // 1. Real Server + Live Providers
    // =========================================================================
    server = await startRealServer(dirs);
    const baseUrl = server.info.url;
    log('STAGE 1', `Standalone server started at ${baseUrl} (v${server.info.version})`);

    const health = await apiJson(baseUrl, '/api/health');
    assert.equal(health.status, 200);
    assert.equal(health.json.ok, true);
    assert.equal(health.json.workspace, dirs.workspaceDir);
    log('STAGE 1', '/api/health OK');

    const detected = await apiJson(baseUrl, '/api/connections/detect');
    assert.equal(detected.json.ok, true);
    assert.equal(detected.json.magpie?.reachable, true, `Magpie not reachable: ${JSON.stringify(detected.json.magpie)}`);
    assert.equal(detected.json.ollama?.reachable, true, `Ollama not reachable: ${JSON.stringify(detected.json.ollama)}`);
    const claudeCli = detected.json.clis?.find((c) => c.binary === 'claude');
    const codexCli = detected.json.clis?.find((c) => c.binary === 'codex');
    assert.equal(claudeCli?.detected, true, 'Claude CLI not detected on PATH');
    assert.equal(codexCli?.detected, true, 'Codex CLI not detected on PATH');
    log('STAGE 1', 'Detected live providers', {
      magpieModels: detected.json.magpie.models,
      ollamaModels: detected.json.ollama.models,
      claude: claudeCli.version,
      codex: codexCli.version,
    });

    // Connect Magpie
    const magpieConn = await apiJson(baseUrl, '/api/connections/connect', {
      body: { providerId: 'magpie', method: 'local_endpoint', endpointUrl: MAGPIE_URL },
    });
    assert.equal(magpieConn.json.ok, true, `Magpie connect failed: ${magpieConn.json.error}`);
    assert.ok(magpieConn.json.models?.length > 0, 'Magpie discovered 0 models');
    const magpieFast = pickModel(magpieConn.json.models, [
      'claude/claude-haiku-5-5',
      'claude/claude-haiku-4-5',
      'deepseek/deepseek-flash',
      'group/daily-coding',
    ]);
    const magpieCoder = pickModel(magpieConn.json.models, [
      'claude/claude-sonnet-5-5',
      'claude/claude-sonnet-5',
      'claude/claude-haiku-5-5',
      'group/daily-coding',
    ]);
    log('STAGE 1', `Magpie connected (${magpieConn.json.models.length} models), fast=${magpieFast.ref}, coder=${magpieCoder.ref}`);

    // Connect Ollama
    const ollamaConn = await apiJson(baseUrl, '/api/connections/connect', {
      body: { providerId: 'ollama', method: 'local_endpoint', endpointUrl: OLLAMA_URL },
    });
    assert.equal(ollamaConn.json.ok, true, `Ollama connect failed: ${ollamaConn.json.error}`);
    assert.ok(ollamaConn.json.models?.length > 0, 'Ollama discovered 0 models');
    const ollamaFast = pickModel(ollamaConn.json.models, ['qwen2.5:1.5b', 'qwen3:4b', 'qwen2.5:7b']);
    log('STAGE 1', `Ollama connected (${ollamaConn.json.models.length} models), chat=${ollamaFast.ref}`);

    // Verify hybrid memory mode with live nomic-embed-text
    const memStatus = await apiJson(baseUrl, '/api/memory/status');
    assert.equal(memStatus.json.ok, true);
    assert.equal(memStatus.json.mode, 'hybrid', `Expected hybrid memory mode, got: ${JSON.stringify(memStatus.json)}`);
    assert.match(String(memStatus.json.embedding?.active || ''), /nomic-embed-text/i);
    log('STAGE 1', `Memory status: mode=${memStatus.json.mode}, active=${memStatus.json.embedding.active}`);

    // Connect Claude CLI + Codex CLI
    const claudeConn = await apiJson(baseUrl, '/api/connections/connect', {
      body: { providerId: 'anthropic', method: 'cli' },
    });
    assert.equal(claudeConn.json.ok, true, `Claude CLI connect failed: ${claudeConn.json.error}`);
    assert.ok(claudeConn.json.models?.length > 0, 'Claude CLI discovered 0 models');
    const claudeFast = pickModel(claudeConn.json.models, ['cli:haiku', 'cli:claude-haiku-5-5', 'cli:default']);
    log('STAGE 1', `Claude CLI connected (${claudeConn.json.models.length} models): ${claudeConn.json.detail}`);

    const codexConn = await apiJson(baseUrl, '/api/connections/connect', {
      body: { providerId: 'openai', method: 'cli' },
    });
    assert.equal(codexConn.json.ok, true, `Codex CLI connect failed: ${codexConn.json.error}`);
    assert.ok(codexConn.json.models?.length > 0, 'Codex CLI discovered 0 models');
    log('STAGE 1', `Codex CLI connected (${codexConn.json.models.length} models): ${codexConn.json.detail}`);

    // Real /api/chat SSE completions: Magpie, Ollama, Claude CLI
    const magpieChat = await streamChatSse(baseUrl, {
      model: magpieFast.ref,
      messages: [{ role: 'user', content: 'Reply with exactly: MAGPIE_LIVE_OK' }],
      maxTokens: 32,
    });
    assert.equal(magpieChat.errorEvent, null, `Magpie SSE error: ${JSON.stringify(magpieChat.errorEvent)}`);
    assert.ok(magpieChat.doneEvent, 'Magpie SSE missing done event');
    assert.ok(magpieChat.text.length > 0, 'Magpie SSE returned empty text');
    log('STAGE 1', `Magpie SSE OK (${magpieChat.doneEvent.latencyMs}ms): ${magpieChat.text.slice(0, 80)}`);

    const ollamaChat = await streamChatSse(baseUrl, {
      model: ollamaFast.ref,
      messages: [{ role: 'user', content: 'Reply with exactly: OLLAMA_LIVE_OK' }],
      maxTokens: 32,
    });
    assert.equal(ollamaChat.errorEvent, null, `Ollama SSE error: ${JSON.stringify(ollamaChat.errorEvent)}`);
    assert.ok(ollamaChat.doneEvent, 'Ollama SSE missing done event');
    assert.ok(ollamaChat.text.length > 0, 'Ollama SSE returned empty text');
    log('STAGE 1', `Ollama SSE OK (${ollamaChat.doneEvent.latencyMs}ms): ${ollamaChat.text.slice(0, 80)}`);

    const cliChat = await streamChatSse(baseUrl, {
      model: claudeFast.ref,
      messages: [{ role: 'user', content: 'Reply with exactly: CLI_LIVE_OK' }],
      maxTokens: 32,
    });
    assert.equal(cliChat.errorEvent, null, `Claude CLI SSE error: ${JSON.stringify(cliChat.errorEvent)}`);
    assert.ok(cliChat.doneEvent, 'Claude CLI SSE missing done event');
    assert.ok(cliChat.text.length > 0, 'Claude CLI SSE returned empty text');
    log('STAGE 1', `Claude CLI SSE OK (${cliChat.doneEvent.latencyMs}ms): ${cliChat.text.slice(0, 80)}`);

    // =========================================================================
    // 2. Real Smart Auto-Learning + Auto-Specialist + Hybrid Semantic Recall
    // =========================================================================
    browser = await chromium.launch({
      headless: true,
      executablePath: CHROME_EXECUTABLE,
      args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu'],
    });
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    const pageErrors = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.goto(baseUrl, { waitUntil: 'networkidle' });
    log('STAGE 2', 'Real Chromium loaded live Agent HQ UI (zero route mocks)');

    // Configure role defaults to live Magpie coder model via UI
    const nav = page.getByRole('navigation', { name: 'Primary' });
    await nav.getByRole('button', { name: 'Connections', exact: true }).click();
    await page.getByRole('tab', { name: 'Role defaults' }).click();
    const coderOptionRe = new RegExp(`^${escapeRegex(magpieCoder.name)}( \\(.*\\))?$`);
    for (const role of ROLES) {
      await page.getByRole('button', { name: `Default model for ${role}`, exact: true }).click();
      await page.getByRole('option', { name: coderOptionRe }).first().click();
    }
    log('STAGE 2', `Assigned all 6 role defaults to live model "${magpieCoder.name}"`);

    // Configure Verification command = "npm test" in Settings so Git worktree verification runs real tests
    await nav.getByRole('button', { name: 'Settings', exact: true }).click();
    const verifyInput = page.getByLabel('Verification command');
    await verifyInput.fill('npm test');
    await verifyInput.press('Enter');
    log('STAGE 2', 'Configured Verification command = "npm test"');

    // Switch to Workspace -> Ask mode and send durable Kubernetes/Helm rule WITHOUT /remember
    await nav.getByRole('button', { name: 'Workspace', exact: true }).click();
    await page.getByRole('tab', { name: 'Ask' }).click();

    const helmRulePrompt =
      'We always validate Helm charts with helm lint before deployment and use separate values files per environment.';
    await page.getByRole('textbox', { name: 'Message Sovereign' }).fill(helmRulePrompt);
    await page.getByRole('button', { name: 'Send' }).click();

    // Wait for auto-learned lesson to appear on disk AND Sovereign's reply to settle
    const lessonsFile = path.join(dirs.workspaceDir, '.agent-hq', 'memory', 'lessons.json');
    let lessonsOnDisk = [];
    for (let i = 0; i < 60; i += 1) {
      if (fs.existsSync(lessonsFile)) {
        try {
          const parsed = JSON.parse(fs.readFileSync(lessonsFile, 'utf8'));
          const arr = Array.isArray(parsed) ? parsed : Array.isArray(parsed.lessons) ? parsed.lessons : [];
          if (arr.some((l) => l.source === 'auto' && /helm/i.test(l.text || ''))) {
            lessonsOnDisk = arr;
            break;
          }
        } catch {
          // file mid-write
        }
      }
      await page.waitForTimeout(500);
    }

    const autoHelmLesson = lessonsOnDisk.find((l) => l.source === 'auto' && /helm/i.test(l.text || ''));
    assert.ok(
      autoHelmLesson,
      `Expected auto-learned Helm lesson in ${lessonsFile}, found: ${JSON.stringify(lessonsOnDisk)}`,
    );
    log('STAGE 2', 'Auto-learned lesson persisted on disk', {
      id: autoHelmLesson.id,
      agentId: autoHelmLesson.agentId,
      source: autoHelmLesson.source,
      text: autoHelmLesson.text,
    });

    // Wait briefly for Sovereign's Ask stream to finish cleanly
    await page.waitForFunction(
      () => !document.querySelector('button[aria-label="Stop response"]'),
      null,
      { timeout: 60_000 },
    ).catch(() => {});

    // Verify new Kubernetes/Helm/DevOps specialist was automatically created in roster without manual clicks
    const createdSpecialist = await page.evaluate(() => {
      const raw = window.localStorage.getItem('agent-hq.state');
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      const agents = Object.values(parsed?.state?.agents || {});
      return (
        agents.find(
          (a) =>
            !['agent-manager', 'agent-architect', 'agent-frontend', 'agent-backend', 'agent-qa', 'agent-intern-1', 'agent-intern-2'].includes(a.id) &&
            /helm|kubernetes|k8s|devops|platform|infra|cloud/i.test(
              `${a.name} ${a.title} ${a.specialty || ''} ${a.systemPrompt || ''}`,
            ),
        ) || null
      );
    });
    assert.ok(createdSpecialist, 'Expected an auto-created Kubernetes/Helm/DevOps specialist in the roster');
    log('STAGE 2', 'Auto-created specialist verified in roster', {
      id: createdSpecialist.id,
      name: createdSpecialist.name,
      title: createdSpecialist.title,
      specialty: createdSpecialist.specialty,
    });

    // Verify Hybrid Semantic Recall using paraphrased terms ("k8s deployment manifest checks") via live Ollama nomic-embed-text
    const recall = await apiJson(baseUrl, '/api/memory/context', {
      body: {
        agentId: autoHelmLesson.agentId === 'team' ? createdSpecialist.id : autoHelmLesson.agentId,
        query: 'k8s deployment manifest checks',
      },
    });
    assert.equal(recall.json.ok, true);
    assert.equal(recall.json.mode, 'hybrid', `Expected hybrid semantic recall, got: ${JSON.stringify(recall.json)}`);
    assert.ok(
      (recall.json.lessons || []).some((l) => /helm/i.test(l.text || '')),
      `Expected paraphrased semantic recall to return Helm lesson, got: ${JSON.stringify(recall.json.lessons)}`,
    );
    log('STAGE 2', `Hybrid semantic recall OK (mode=${recall.json.mode}, hits=${recall.json.lessons.length})`);

    // =========================================================================
    // 3. Real End-to-End Multi-Agent Coding Mission
    // =========================================================================
    await page.getByRole('tab', { name: 'Plan' }).click();
    await page.getByRole('button', { name: 'Team strategy', exact: true }).click();
    await page.getByRole('option', { name: 'Only use my existing agents' }).click();

    const codingPrompt =
      'Create a single task assigned to agent-backend: add an exported `clamp(n: number, min: number, max: number): number` function to `src/math.ts` (clamping `n` to `[min, max]`) and add unit tests for `clamp` in `test/math.test.js` using `node:test` and `node:assert/strict`. Ensure `npm test` passes.';
    await page.getByRole('textbox', { name: 'Message Sovereign' }).fill(codingPrompt);
    await page.getByRole('button', { name: 'Send' }).click();

    const planOrErr = page.getByText(/Proposed plan · \d+ tasks?|Could not read a plan/);
    await planOrErr.first().waitFor({ state: 'visible', timeout: 120_000 });
    assert.equal(await page.getByText(/Could not read a plan/).count(), 0, 'Sovereign returned an unparseable plan');
    log('STAGE 3', 'Real OrchestratorPlan produced by Sovereign');

    await page.getByRole('button', { name: 'Approve & run' }).click();
    log('STAGE 3', 'Clicked Approve & run — waiting for worker execution, Git worktree verification, and QA review...');

    const outcomeLocator = page.getByText(/Run completed and approved by QA|Run completed with unresolved QA concerns|Run failed/);
    await outcomeLocator.first().waitFor({ state: 'visible', timeout: 240_000 });
    const outcomeText = await outcomeLocator.first().innerText();
    log('STAGE 3', `Mission outcome: ${outcomeText}`);
    assert.ok(!/Run failed/.test(outcomeText), `Coding mission failed: ${outcomeText}`);

    // Apply proposed changes if still pending (not auto-applied)
    const mathSrcBeforeApply = fs.readFileSync(path.join(dirs.workspaceDir, 'src', 'math.ts'), 'utf8');
    if (!mathSrcBeforeApply.includes('clamp')) {
      const changesTab = page.getByRole('tab', { name: /Changes/i });
      if (await changesTab.isVisible().catch(() => false)) {
        await changesTab.click();
      }
      // Click every visible "Apply" button for pending proposals
      for (let attempt = 0; attempt < 10; attempt += 1) {
        const applyBtn = page.getByRole('button', { name: 'Apply', exact: true }).first();
        if (!(await applyBtn.isVisible().catch(() => false))) break;
        await applyBtn.click();
        await page.waitForTimeout(400);
      }
    }

    const mathSrc = fs.readFileSync(path.join(dirs.workspaceDir, 'src', 'math.ts'), 'utf8');
    const mathTest = fs.readFileSync(path.join(dirs.workspaceDir, 'test', 'math.test.js'), 'utf8');
    assert.ok(mathSrc.includes('clamp'), `Expected src/math.ts to contain clamp(), got:\n${mathSrc}`);
    assert.ok(mathTest.includes('clamp'), `Expected test/math.test.js to test clamp(), got:\n${mathTest}`);

    const testOutput = execFileSync('npm', ['test'], { cwd: dirs.workspaceDir, encoding: 'utf8' });
    log('STAGE 3', 'npm test inside temp workspace PASSED:\n' + testOutput.trim());

    // Wait briefly for post-run reflection to persist lessons
    let finalLessons = lessonsOnDisk;
    for (let i = 0; i < 20; i += 1) {
      if (fs.existsSync(lessonsFile)) {
        const parsed = JSON.parse(fs.readFileSync(lessonsFile, 'utf8'));
        const arr = Array.isArray(parsed) ? parsed : Array.isArray(parsed.lessons) ? parsed.lessons : [];
        if (arr.length > lessonsOnDisk.length) {
          finalLessons = arr;
          break;
        }
      }
      await page.waitForTimeout(500);
    }
    log('STAGE 3', `Memory lessons count after mission & reflection: ${finalLessons.length} (before mission: ${lessonsOnDisk.length})`);
    assert.equal(pageErrors.length, 0, `Uncaught page errors during live Chromium session: ${pageErrors.join('; ')}`);

    await browser.close();
    browser = null;

    // =========================================================================
    // 4. Real Detached Background Run & Real MCP Stdio
    // =========================================================================
    const bgStart = await apiJson(baseUrl, '/api/runs', {
      body: {
        prompt: 'List the exported functions in src/math.ts in one concise sentence.',
        mode: 'ask',
        model: magpieFast.ref,
        timeoutMs: 120_000,
      },
    });
    assert.equal(bgStart.status, 200);
    assert.equal(bgStart.json.ok, true);
    const runId = bgStart.json.run?.id;
    assert.ok(runId, `POST /api/runs missing run.id: ${JSON.stringify(bgStart.json)}`);
    log('STAGE 4', `Started background run ${runId} — streaming /api/runs/stream`);

    const bgStream = await streamRunSse(baseUrl, runId);
    assert.ok(bgStream.doneRun, `Background run SSE stream did not emit done event (events=${bgStream.events.length})`);
    assert.equal(bgStream.doneRun.status, 'completed', `Background run failed: ${JSON.stringify(bgStream.doneRun)}`);
    assert.equal(bgStream.doneRun.result?.ok, true);
    assert.ok((bgStream.doneRun.result?.answer || '').length > 0, 'Background run answer was empty');

    const runDiskFile = path.join(dirs.workspaceDir, '.agent-hq', 'runs', `${runId}.json`);
    assert.ok(fs.existsSync(runDiskFile), `Expected background run file on disk at ${runDiskFile}`);
    const runDiskJson = JSON.parse(fs.readFileSync(runDiskFile, 'utf8'));
    assert.equal(runDiskJson.status, 'completed');
    log('STAGE 4', `Background run completed & persisted at .agent-hq/runs/${runId}.json`, {
      events: bgStream.events.length,
      answerPreview: bgStream.doneRun.result.answer.slice(0, 100),
    });

    const mcpSummary = await runMcpStdioTest(dirs);
    log('STAGE 4', 'Real MCP stdio JSON-RPC 2.0 PASSED', mcpSummary);

    const elapsedSec = ((Date.now() - startedAt) / 1000).toFixed(1);
    console.log(`\nALL 4 LIVE E2E STAGES PASSED in ${elapsedSec}s (ZERO mocks, real Magpie + Ollama + Claude CLI + Codex CLI + Chromium + Worktree + Background Runs + MCP).`);
  } finally {
    if (browser) {
      await browser.close().catch(() => {});
    }
    if (server?.child) {
      await stopChild(server.child);
    }
    fs.rmSync(dirs.baseDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('\nLIVE E2E SUITE FAILED:\n', err);
  process.exit(1);
});
