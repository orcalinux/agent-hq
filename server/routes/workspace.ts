import { execFile, spawn } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { getWorkspaceRoot, loadConfig, updateConfig } from '../config';
import { executableEnv, projectCommand, resolveSpawnTarget } from '../execution';
import {
  discoverSystemFonts,
  EMBEDDED_FONTS,
  type FontInstallScope,
  installNerdFont,
  listInstalledFonts,
  NERD_FONT_CATALOG,
  readInstalledFontFile,
  removeNerdFont,
  systemFontsInstallTargetLabel,
} from '../fonts';
import { cloneRepository, repoDetails } from '../gitInfo';
import { installCommandFor } from '../installers';
import { buildOpenApiSpec } from '../openapi';
import { findOnPath } from '../providers';
import { ALLOWED_COMMANDS, executionTimeoutMs, parseAllowedCommand, resolveInside } from '../security';
import { stageTaskWorkspace, verifyTaskWorkspace } from '../taskWorkspaces';
import { buildTerminalLaunch } from '../terminal';
import { deleteFile, gitStatus, readFile, scanTree, writeFile } from '../workspace';
import { expandHome, HttpError, readJson, rememberWorkspace, type RouteHandler, safeIsDir, send } from './http';

const PROJECT_MARKERS = ['.git', 'package.json', 'pyproject.toml', 'Cargo.toml', 'go.mod', 'pom.xml', 'build.gradle', 'requirements.txt', 'composer.json', 'Gemfile', 'CMakeLists.txt', 'Makefile'];

function resolveLinuxTerminalLaunch(command: string, args: string[], cwd: string): { command: string; args: string[] } {
  if (process.platform !== 'linux') return { command, args };
  const noNewPrivs = (() => {
    try { return /^NoNewPrivs:\s*1$/m.test(fs.readFileSync('/proc/self/status', 'utf8')); } catch { return false; }
  })();
  const rt = process.env.XDG_RUNTIME_DIR;
  const systemdRun = noNewPrivs && rt && (fs.existsSync(path.join(rt, 'systemd', 'private')) || fs.existsSync(path.join(rt, 'bus')))
    ? findOnPath('systemd-run')
    : null;
  const safeCwd = /[\0\r\n]/.test(cwd) ? null : cwd;
  if (!systemdRun || !safeCwd) return { command, args };
  const envArgs = ['DISPLAY', 'WAYLAND_DISPLAY', 'XAUTHORITY', 'XDG_RUNTIME_DIR', 'DBUS_SESSION_BUS_ADDRESS', 'XDG_SESSION_ID', 'XDG_CURRENT_DESKTOP', 'XDG_SESSION_TYPE', 'DESKTOP_SESSION', 'COLORTERM', 'LANG']
    .flatMap((key) => (process.env[key] && !/[\0\r\n]/.test(process.env[key]!) ? [`--setenv=${key}=${process.env[key]}`] : []));
  return {
    command: systemdRun,
    args: ['--user', '--collect', '--quiet', `--working-directory=${safeCwd}`, ...envArgs, '--', findOnPath(command) ?? command, ...args],
  };
}

const health: RouteHandler = async (_req, res) => {
  send(res, 200, { ok: true, workspace: getWorkspaceRoot(), time: Date.now() });
};

const openapi: RouteHandler = async (_req, res) => {
  send(res, 200, buildOpenApiSpec());
};

const getWorkersSettings: RouteHandler = async (_req, res) => {
  send(res, 200, { isolation: loadConfig().workerIsolation ?? 'worktree' });
};

const updateWorkersSettings: RouteHandler = async (req, res) => {
  const body = await readJson(req);
  if (body.isolation !== 'worktree' && body.isolation !== 'proposals') throw new HttpError(400, 'Choose worktree or proposals.');
  const isolation = body.isolation;
  updateConfig((config) => { config.workerIsolation = isolation; });
  send(res, 200, { isolation });
};

const stageWorker: RouteHandler = async (req, res) => {
  const body = await readJson(req);
  if (typeof body.runId !== 'string' || typeof body.taskId !== 'string' || typeof body.attempt !== 'number'
    || !Array.isArray(body.files) || !body.files.every((file) => file && typeof file === 'object' && !Array.isArray(file) && typeof file.path === 'string' && typeof file.content === 'string')) {
    throw new HttpError(400, 'A run, task, attempt and file contents are required.');
  }
  try {
    send(res, 200, await stageTaskWorkspace(getWorkspaceRoot(), body.runId, body.taskId, body.attempt, body.files));
  } catch (err) {
    const msg = (err as Error).message;
    if (/Git metadata|inside their worktree|outside the project/i.test(msg)) throw new HttpError(403, msg);
    if (/already has a preserved worktree/i.test(msg)) throw new HttpError(409, msg);
    if (/exceeds the 32 MB/i.test(msg)) throw new HttpError(413, msg);
    throw new HttpError(400, msg);
  }
};

const verifyWorker: RouteHandler = async (req, res) => {
  const body = await readJson(req);
  if (typeof body.worktreePath !== 'string' || typeof body.command !== 'string') {
    throw new HttpError(400, 'A worktree path and verification command are required.');
  }
  try {
    send(res, 200, await verifyTaskWorkspace(getWorkspaceRoot(), body.worktreePath, body.command, body.timeoutMs));
  } catch (err) {
    const msg = (err as Error).message;
    if (/isolated worker directory/i.test(msg)) throw new HttpError(403, msg);
    throw new HttpError(400, msg);
  }
};

const openTerminal: RouteHandler = async (req, res) => {
  const body = await readJson(req);
  const root = getWorkspaceRoot();
  let command: string | undefined;
  if (body.install !== undefined) {
    const id = String(body.install);
    command = installCommandFor(id, process.platform) ?? undefined;
    if (!command) throw new HttpError(400, 'There is no terminal install command for this tool on this system. Use its download page.');
  }
  const launch = buildTerminalLaunch({
    platform: process.platform as 'linux' | 'darwin' | 'win32',
    dir: root,
    shell: process.env.SHELL,
    command,
    preferred: process.env.TERMINAL,
    isAvailable: (bin) => Boolean(findOnPath(bin)),
  });
  if (!launch) throw new HttpError(501, 'No terminal emulator was found. Set the TERMINAL environment variable to yours.');
  const resolved = resolveLinuxTerminalLaunch(launch.command, launch.args, launch.cwd);
  const child = spawn(resolved.command, resolved.args, { cwd: launch.cwd, detached: true, stdio: 'ignore', shell: false });
  child.on('error', () => undefined);
  child.unref();
  send(res, 200, { ok: true, terminal: launch.command, cwd: root, command: command ?? null });
};

const getWorkspace: RouteHandler = async (_req, res) => {
  const cfg = loadConfig();
  send(res, 200, {
    ok: true,
    root: getWorkspaceRoot(),
    name: path.basename(getWorkspaceRoot()),
    lockedByEnv: Boolean(process.env.AGENT_HQ_WORKSPACE),
    recent: cfg.recentWorkspaces ?? [],
  });
};

function assertWorkspaceMutable(): void {
  if (process.env.AGENT_HQ_WORKSPACE) throw new HttpError(409, 'The workspace is fixed by the AGENT_HQ_WORKSPACE environment variable.');
}

const setWorkspaceRoot: RouteHandler = async (req, res) => {
  assertWorkspaceMutable();
  const body = await readJson(req);
  const rawPath = typeof body.path === 'string' ? body.path.trim() : '';
  if (!rawPath) throw new HttpError(400, 'Workspace path is required.');
  const target = path.resolve(expandHome(rawPath));
  if (!fs.existsSync(target) || !fs.statSync(target).isDirectory()) throw new HttpError(400, `Folder not found: ${target}`);
  rememberWorkspace(target);
  send(res, 200, { ok: true, root: target, name: path.basename(target) });
};

const browseFs: RouteHandler = async (_req, res, url) => {
  const requested = url.searchParams.get('path');
  const showHidden = url.searchParams.get('hidden') === '1';
  const dir = path.resolve(expandHome(requested || os.homedir()));
  let entries: fs.Dirent[];
  try {
    if (!fs.statSync(dir).isDirectory()) throw new Error('not a folder');
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    throw new HttpError(400, `Cannot open folder: ${dir}`);
  }
  const dirs = entries
    .filter((e) => (e.isDirectory() || (e.isSymbolicLink() && safeIsDir(path.join(dir, e.name)))) && (showHidden || !e.name.startsWith('.')) && e.name !== 'node_modules')
    .map((e) => {
      const full = path.join(dir, e.name);
      return { name: e.name, path: full, isProject: PROJECT_MARKERS.some((m) => fs.existsSync(path.join(full, m))) };
    })
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
  const parent = path.dirname(dir);
  send(res, 200, {
    ok: true,
    path: dir,
    parent: parent !== dir ? parent : null,
    home: os.homedir(),
    isProject: PROJECT_MARKERS.some((m) => fs.existsSync(path.join(dir, m))),
    dirs: dirs.slice(0, 500),
    truncated: dirs.length > 500,
  });
};

const createWorkspace: RouteHandler = async (req, res) => {
  assertWorkspaceMutable();
  const body = await readJson(req);
  const name = String(body.name || '').trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9._ -]{0,79}$/.test(name) || name.includes('..')) {
    throw new HttpError(400, 'Use a project name made of letters, numbers, spaces, dots, dashes or underscores.');
  }
  const parent = path.resolve(expandHome(String(body.parent || os.homedir())));
  if (!safeIsDir(parent)) throw new HttpError(400, `Parent folder not found: ${parent}`);
  const target = path.join(parent, name);
  if (fs.existsSync(target)) throw new HttpError(409, `A file or folder named "${name}" already exists in ${parent}.`);
  fs.mkdirSync(target);
  let git = 'skipped';
  if (body.gitInit) {
    git = await new Promise<string>((resolve) =>
      execFile('git', ['init', '-q'], { cwd: target, timeout: 10_000 }, (err) => resolve(err ? `git init failed: ${err.message}` : 'initialized')),
    );
  }
  if (typeof body.description === 'string' && body.description.trim()) {
    fs.writeFileSync(path.join(target, 'README.md'), `# ${name}\n\n${body.description.trim()}\n`);
  }
  rememberWorkspace(target);
  send(res, 200, { ok: true, root: target, name, git });
};

const cloneWorkspace: RouteHandler = async (req, res) => {
  assertWorkspaceMutable();
  const body = await readJson(req);
  const parent = path.resolve(expandHome(String(body.parent || os.homedir())));
  const result = await cloneRepository(parent, String(body.url || ''), typeof body.name === 'string' ? body.name : undefined);
  if (!result.ok) throw new HttpError(result.status, result.error);
  rememberWorkspace(result.root);
  send(res, 200, { ok: true, root: result.root, name: result.name });
};

const listWorkspaceFiles: RouteHandler = async (_req, res) => {
  const root = getWorkspaceRoot();
  const { entries, truncated } = scanTree(root);
  send(res, 200, { ok: true, root, files: entries, truncated });
};

const readWorkspaceFile: RouteHandler = async (_req, res, url) => {
  const rel = url.searchParams.get('path') || '';
  if (url.searchParams.get('optional') === '1') {
    const full = resolveInside(getWorkspaceRoot(), rel);
    if (full && !fs.existsSync(full)) {
      send(res, 200, { ok: true, path: rel, exists: false, content: '', size: 0, binary: false });
      return;
    }
  }
  try {
    send(res, 200, { ok: true, path: rel, exists: true, ...readFile(getWorkspaceRoot(), rel) });
  } catch (err) {
    const msg = (err as Error).message;
    throw new HttpError(/too large/i.test(msg) ? 413 : 404, msg);
  }
};

const writeWorkspaceFile: RouteHandler = async (req, res) => {
  const body = await readJson(req);
  if (typeof body.path !== 'string' || typeof body.content !== 'string') throw new HttpError(400, 'path and content are required.');
  try {
    const out = writeFile(getWorkspaceRoot(), body.path, body.content, { overwrite: body.overwrite !== false });
    send(res, 200, { ok: true, path: body.path, ...out });
  } catch (err) {
    throw new HttpError(400, (err as Error).message);
  }
};

const deleteWorkspaceFile: RouteHandler = async (req, res) => {
  const body = await readJson(req);
  if (typeof body.path !== 'string') throw new HttpError(400, 'path is required.');
  try {
    deleteFile(getWorkspaceRoot(), body.path);
    send(res, 200, { ok: true, path: body.path });
  } catch (err) {
    throw new HttpError(400, (err as Error).message);
  }
};

const uploadWorkspaceFiles: RouteHandler = async (req, res) => {
  const body = await readJson(req);
  if (!Array.isArray(body.files)) throw new HttpError(400, 'files array is required.');
  const files = body.files as Array<{ path?: string; content?: string }>;
  const saved: string[] = [];
  const errors: string[] = [];
  for (const f of files) {
    if (!f || typeof f !== 'object' || Array.isArray(f) || typeof f.path !== 'string' || typeof f.content !== 'string') continue;
    try {
      writeFile(getWorkspaceRoot(), f.path, f.content, { overwrite: Boolean(body.overwrite) });
      saved.push(f.path);
    } catch (err) {
      errors.push(`${f.path}: ${(err as Error).message}`);
    }
  }
  send(res, 200, { ok: errors.length === 0, saved, errors });
};

const getWorkspaceGit: RouteHandler = async (_req, res) => {
  const root = getWorkspaceRoot();
  const [status, details] = await Promise.all([gitStatus(root), repoDetails(root)]);
  send(res, 200, { ok: true, ...status, details });
};

const getAllowedCommands: RouteHandler = async (_req, res) => {
  send(res, 200, { ok: true, commands: ALLOWED_COMMANDS });
};

const executeWorkspaceCommand: RouteHandler = async (req, res) => {
  const body = await readJson(req);
  const command = String(body.command || '');
  const parsed = parseAllowedCommand(command);
  if (!parsed.ok) {
    send(res, 200, { ok: false, rejected: true, command, stdout: '', stderr: parsed.error, exitCode: null, durationMs: 0 });
    return;
  }
  const start = Date.now();
  const root = getWorkspaceRoot();
  const execution = projectCommand(parsed.program!, root, { ...process.env, FORCE_COLOR: '0', CI: '1' });
  const target = resolveSpawnTarget(execution.program, parsed.args!, execution.env);
  const spawnEnv = executableEnv(target.program, execution.env);
  const child = spawn(target.program, target.args, { cwd: root, env: spawnEnv, shell: false });
  let stdout = '';
  let stderr = '';
  const limit = 512 * 1024;
  child.stdout.on('data', (d) => (stdout = (stdout + d).slice(-limit)));
  child.stderr.on('data', (d) => (stderr = (stderr + d).slice(-limit)));
  const timeoutMs = executionTimeoutMs(body.timeoutMs);
  const timer = setTimeout(() => child.kill('SIGTERM'), timeoutMs);
  res.on('close', () => {
    if (!res.writableEnded) child.kill('SIGTERM');
  });
  child.on('error', (err) => {
    clearTimeout(timer);
    if (res.writableEnded || res.headersSent) return;
    send(res, 200, { ok: false, command, stdout, stderr: err.message, exitCode: null, durationMs: Date.now() - start });
  });
  child.on('close', (code, signal) => {
    clearTimeout(timer);
    if (res.writableEnded || res.headersSent) return;
    send(res, 200, {
      ok: code === 0,
      command,
      stdout,
      stderr: signal ? `${stderr}\n[terminated: ${signal}]` : stderr,
      exitCode: code,
      durationMs: Date.now() - start,
    });
  });
};

const listFonts: RouteHandler = async (_req, res, url) => {
  const refresh = url.searchParams.get('refresh') === '1';
  const [system, installed] = await Promise.all([
    discoverSystemFonts(refresh),
    Promise.resolve(listInstalledFonts()),
  ]);
  send(res, 200, {
    ok: true,
    embedded: EMBEDDED_FONTS,
    catalog: NERD_FONT_CATALOG.map(({ id, family, label, description, ligatures, approxSizeMb }) => ({
      id,
      family,
      label,
      description,
      ligatures,
      approxSizeMb,
    })),
    installed,
    system,
    systemInstallDir: systemFontsInstallTargetLabel(),
  });
};

const installFont: RouteHandler = async (req, res) => {
  const body = await readJson(req);
  const id = typeof body.id === 'string' ? body.id.trim() : '';
  if (!id) throw new HttpError(400, 'Font id is required.');
  const rawScope = body.scope;
  if (rawScope !== undefined && rawScope !== 'app' && rawScope !== 'system') {
    throw new HttpError(400, 'Font install scope must be "app" or "system".');
  }
  const scope: FontInstallScope = rawScope === 'system' ? 'system' : 'app';
  const font = await installNerdFont(id, { scope });
  send(res, 200, { ok: true, font });
};

const removeFont: RouteHandler = async (_req, res, url) => {
  const id = url.searchParams.get('id') || '';
  if (!id) throw new HttpError(400, 'Font id is required.');
  await removeNerdFont(id);
  send(res, 200, { ok: true, id });
};

const getFontFile: RouteHandler = async (_req, res, url) => {
  const id = url.searchParams.get('id') || '';
  const file = url.searchParams.get('file') || '';
  const { buffer, contentType } = readInstalledFontFile(id, file);
  res.statusCode = 200;
  res.setHeader('Content-Type', contentType);
  res.setHeader('Content-Length', String(buffer.length));
  res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.end(buffer);
};

/** Health, OpenAPI, workspace, filesystem, git, execution, worker, and font route handlers. */
export const workspaceHandlers = {
  health,
  openapi,
  getWorkersSettings,
  updateWorkersSettings,
  stageWorker,
  verifyWorker,
  openTerminal,
  getWorkspace,
  setWorkspaceRoot,
  browseFs,
  createWorkspace,
  cloneWorkspace,
  listWorkspaceFiles,
  readWorkspaceFile,
  writeWorkspaceFile,
  deleteWorkspaceFile,
  uploadWorkspaceFiles,
  getWorkspaceGit,
  getAllowedCommands,
  executeWorkspaceCommand,
  listFonts,
  installFont,
  removeFont,
  getFontFile,
} satisfies Record<string, RouteHandler>;
