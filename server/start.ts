import fs from 'fs';
import path from 'path';
import { spawnSync } from 'child_process';
import { startStandaloneServer } from './standalone';
import { getWorkspaceRoot } from './config';
import { startMcpStdioServer } from './mcp';
import { formatHeadlessRunText, runHeadlessMission } from './headlessRun';
import { findManPageFile, formatCliHelp, parseCliArgs } from '../electron/cli';

function readAppVersion(): string {
  for (const candidate of [path.resolve(__dirname, '..', 'package.json'), path.resolve(__dirname, 'package.json')]) {
    try {
      const pkg = JSON.parse(fs.readFileSync(candidate, 'utf8')) as { version?: string };
      if (pkg.version) return pkg.version;
    } catch {
      /* keep looking */
    }
  }
  return '0.0.0';
}

const cli = parseCliArgs(process.argv, { isDefaultApp: true });
const version = readAppVersion();

if (cli.error) {
  console.error(`agent-hq: ${cli.error}`);
  process.exit(2);
}

if (cli.action === 'help') {
  process.stdout.write(formatCliHelp(version));
  process.exit(0);
}

if (cli.action === 'version') {
  process.stdout.write(`agent-hq ${version}\n`);
  process.exit(0);
}

if (cli.action === 'man') {
  const file = findManPageFile(cli.manTopic ?? '1', [
    path.resolve(__dirname, 'man'),
    path.resolve(__dirname, '..', 'docs', 'man'),
  ]);
  if (!file) {
    console.error(`agent-hq: manual page for topic "${cli.manTopic ?? '1'}" was not found.`);
    process.exit(1);
  }
  if (process.stdout.isTTY && process.platform !== 'win32') {
    const paged = spawnSync('man', ['-l', file], { stdio: 'inherit' });
    if (paged.status === 0) process.exit(0);
  }
  const rendered = process.platform !== 'win32'
    ? spawnSync('groff', ['-man', '-Tutf8', file], { encoding: 'utf8' })
    : { status: 1, stdout: '' };
  process.stdout.write(rendered.status === 0 && rendered.stdout ? rendered.stdout : fs.readFileSync(file, 'utf8'));
  process.exit(0);
}

if (cli.workspace) process.env.AGENT_HQ_WORKSPACE = cli.workspace;

if (cli.action === 'mcp') {
  startMcpStdioServer({ version, workspace: cli.workspace })
    .then(() => process.exit(0))
    .catch((err) => {
      console.error(`agent-hq mcp error: ${(err as Error).message}`);
      process.exit(1);
    });
} else if (cli.action === 'run') {
  runHeadlessMission({
    prompt: cli.prompt ?? '',
    mode: cli.mode,
    model: cli.model,
    workspace: cli.workspace,
    verify: cli.verify,
    apply: cli.apply,
    worktree: cli.worktree,
    goalId: cli.goal,
    continueGoal: cli.continueGoal,
    onProgress: cli.json ? undefined : (line) => console.error(line),
  })
    .then((result) => {
      if (cli.json) process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
      else process.stdout.write(formatHeadlessRunText(result));
      process.exit(result.ok ? 0 : 1);
    })
    .catch((err) => {
      if (cli.json) process.stdout.write(`${JSON.stringify({ ok: false, error: (err as Error).message })}\n`);
      else console.error(`agent-hq run failed: ${(err as Error).message}`);
      process.exit(1);
    });
} else {
  const port = cli.port ?? (Number(process.env.PORT) || 5173);
  const host = cli.lan || process.argv.includes('--lan') ? '0.0.0.0' : '127.0.0.1';

  startStandaloneServer({ staticDir: path.resolve(__dirname, '..', 'dist'), host, ports: [port] })
    .then((server) => {
      const displayUrl = `http://${host === '0.0.0.0' ? '127.0.0.1' : host}:${server.port}`;
      if (cli.json) {
        console.log(JSON.stringify({ ok: true, url: displayUrl, host, port: server.port, workspace: getWorkspaceRoot(), version }));
      } else {
        console.log(`Agent HQ is running at ${displayUrl}`);
      }
      let closing = false;
      const close = () => {
        if (closing) return;
        closing = true;
        void server.close().finally(() => { process.exitCode = 0; });
      };
      process.once('SIGTERM', close);
      process.once('SIGINT', close);
    })
    .catch((err) => {
      console.error(`Agent HQ could not start: ${(err as Error).message}`);
      process.exit(1);
    });
}
