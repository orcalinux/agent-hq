import fs from 'fs';
import path from 'path';
import type { IncomingMessage } from 'http';

export function isLoopbackRequest(req: IncomingMessage): boolean {
  const addr = req.socket.remoteAddress || '';
  const loopback =
    addr === '127.0.0.1' ||
    addr === '::1' ||
    addr === '::ffff:127.0.0.1' ||
    addr.startsWith('127.');
  if (!loopback) return false;
  const isLocalHost = (value: string) => {
    const trimmed = value.trim();
    if (trimmed === '::1') return true;
    const host = trimmed.startsWith('[')
      ? trimmed.replace(/^\[([^\]]+)\](:\d+)?$/, '$1')
      : trimmed.replace(/:\d+$/, '');
    return host === 'localhost' || host === '127.0.0.1' || host === '::1';
  };
  if (req.headers.host && !isLocalHost(req.headers.host)) return false;
  const origin = req.headers.origin;
  if (origin) {
    try {
      if (!isLocalHost(new URL(origin).host)) return false;
    } catch {
      return false;
    }
  }
  return true;
}

/** Resolves a user-supplied relative path inside root; returns null when it escapes the root. */
export function resolveInside(root: string, relativePath: string): string | null {
  if (!relativePath || relativePath.includes('\0')) return null;
  const resolved = path.resolve(root, relativePath);
  const rel = path.relative(root, resolved);
  if (rel === '' || rel.startsWith('..') || path.isAbsolute(rel)) return null;
  return realPathStaysInside(root, resolved) ? resolved : null;
}

function isWithin(root: string, target: string): boolean {
  const rel = path.relative(root, target);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

function resolveSegmentsInside(realRoot: string, base: string, target: string, depth: number): boolean {
  if (depth > 20) return false;
  const rel = path.relative(base, target);
  if (rel.startsWith('..') || path.isAbsolute(rel)) return false;
  if (rel === '') {
    try {
      return isWithin(realRoot, fs.realpathSync(base));
    } catch {
      return false;
    }
  }
  const parts = rel.split(path.sep).filter(Boolean);
  let current = base;
  for (let i = 0; i < parts.length; i += 1) {
    current = path.join(current, parts[i]);
    let stat: fs.Stats;
    try {
      stat = fs.lstatSync(current);
    } catch (err) {
      return (err as NodeJS.ErrnoException).code === 'ENOENT';
    }
    if (stat.isSymbolicLink()) {
      try {
        const realSegment = fs.realpathSync(current);
        if (!isWithin(realRoot, realSegment)) return false;
        current = realSegment;
      } catch {
        try {
          const realParent = fs.realpathSync(path.dirname(current));
          if (!isWithin(realRoot, realParent)) return false;
          const rawLink = fs.readlinkSync(current);
          const linkBase = path.resolve(realParent, rawLink);
          if (!isWithin(realRoot, linkBase)) return false;
          const remaining = parts.slice(i + 1);
          const nextTarget = remaining.length ? path.join(linkBase, ...remaining) : linkBase;
          return resolveSegmentsInside(realRoot, realRoot, nextTarget, depth + 1);
        } catch {
          return false;
        }
      }
    }
  }
  try {
    return isWithin(realRoot, fs.realpathSync(current));
  } catch {
    return false;
  }
}

/** Follows symlinks (including dangling ones) segment-by-segment so links cannot escape the workspace root. */
function realPathStaysInside(root: string, target: string): boolean {
  let realRoot: string;
  try {
    realRoot = fs.realpathSync(root);
  } catch {
    return false;
  }
  const rel = path.relative(path.resolve(root), path.resolve(target));
  if (rel.startsWith('..') || path.isAbsolute(rel)) return false;
  const canonicalTarget = rel ? path.join(realRoot, rel) : realRoot;
  return resolveSegmentsInside(realRoot, realRoot, canonicalTarget, 0);
}

export const ALLOWED_COMMANDS: Array<{ program: string; subcommands?: string[]; modules?: string[]; description: string }> = [
  { program: 'git', subcommands: ['status', 'log', 'diff', 'branch', 'show', 'rev-parse'], description: 'Read-only git inspection' },
  { program: 'ls', description: 'List files' },
  { program: 'pwd', description: 'Print working directory' },
  { program: 'echo', description: 'Echo text' },
  { program: 'node', subcommands: ['-v', '--version'], description: 'Node version' },
  { program: 'npm', subcommands: ['-v', '--version', 'test', 'run', 'ls'], description: 'npm scripts and info' },
  { program: 'npx', subcommands: ['tsc', 'vitest', 'eslint', 'prettier'], description: 'Project tooling (installed packages only)' },
  { program: 'python', subcommands: ['-m'], modules: ['pytest', 'unittest'], description: 'Python test runners (python -m pytest, python -m unittest)' },
  { program: 'python3', subcommands: ['-m'], modules: ['pytest', 'unittest'], description: 'Python test runners (python3 -m pytest, python3 -m unittest)' },
  { program: 'pytest', description: 'Python tests' },
  { program: 'cargo', subcommands: ['test', 'check'], description: 'Rust tests and checks' },
  { program: 'go', subcommands: ['test', 'vet', 'build'], description: 'Go tests and checks' },
];

const SHELL_META = /[;&|`$<>(){}\\\n\r*?!~\0]/;

/** Options that make otherwise read-only programs write files or run configured helpers. */
const BLOCKED_OPTIONS: Record<string, RegExp> = {
  git: /^(--output|--ext-diff|--textconv|--exec|--upload-pack|--receive-pack|-o($|=|\/|\.\.))/,
  go: /^--?(exec|vettool|o|coverprofile|cpuprofile|memprofile|blockprofile|mutexprofile|trace|outputdir|toolexec)($|=)/,
  cargo: /^--(target-dir|out-dir)($|=)/,
  pytest: /^--(basetemp|junitxml|junit-xml|result-log|resultlog|cache-dir)($|=)/,
};

function escapesWorkspace(value: string): boolean {
  if (!value) return false;
  if (value.startsWith('/') || value.startsWith('\\') || /^[a-zA-Z]:[\\/]/.test(value)) return true;
  return value.split(/[\\/]/).includes('..');
}

function argEscapesWorkspace(arg: string): boolean {
  if (escapesWorkspace(arg)) return true;
  if (arg.includes('=') && escapesWorkspace(arg.slice(arg.indexOf('=') + 1))) return true;
  if (/^-[^-]/.test(arg) && escapesWorkspace(arg.slice(2))) return true;
  return false;
}

export interface ParsedCommand {
  ok: boolean;
  program?: string;
  args?: string[];
  error?: string;
}

const GIT_BRANCH_READONLY_FLAGS = /^(-[arv]+|--all|--remotes|--verbose|--list|--show-current|--no-color|--no-column|--(color|column|format|sort|abbrev|contains|no-contains|merged|no-merged|points-at)(=.*)?)$/;
const GIT_BRANCH_VALUE_FLAGS = new Set(['--contains', '--no-contains', '--merged', '--no-merged', '--points-at', '--format', '--sort', '--abbrev', '--color', '--column']);

function invalidGitBranchOption(args: string[]): string | undefined {
  if (args[0] !== 'branch') return undefined;
  let allowPatterns = false;
  let expectValue = false;
  for (let i = 1; i < args.length; i += 1) {
    const arg = args[i];
    if (expectValue) {
      expectValue = false;
      continue;
    }
    if (arg === '--list' || arg === '-l') {
      allowPatterns = true;
      continue;
    }
    if (arg.startsWith('-')) {
      if (!GIT_BRANCH_READONLY_FLAGS.test(arg)) return arg;
      if (GIT_BRANCH_VALUE_FLAGS.has(arg)) expectValue = true;
      continue;
    }
    if (!allowPatterns) return arg;
  }
  return undefined;
}

/** Parses a terminal command line without a shell and checks it against the allowlist. */
export function parseAllowedCommand(commandLine: string): ParsedCommand {
  const trimmed = commandLine.trim();
  if (!trimmed) return { ok: false, error: 'Empty command.' };
  if (SHELL_META.test(trimmed)) {
    return {
      ok: false,
      error: 'Shell operators, globs, and substitutions are not allowed. Commands run without a shell.',
    };
  }
  const tokens: string[] = [];
  const re = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(trimmed))) tokens.push(m[1] ?? m[2] ?? m[3]);
  const [program, ...args] = tokens;
  const rule = ALLOWED_COMMANDS.find((r) => r.program === program);
  if (!rule) {
    return { ok: false, error: `"${program}" is not in the terminal allowlist.` };
  }
  if (rule.subcommands && !rule.subcommands.includes(args[0] ?? '')) {
    return {
      ok: false,
      error: `Only these "${program}" subcommands are allowed: ${rule.subcommands.join(', ')}.`,
    };
  }
  if (rule.modules && !rule.modules.includes(args[1] ?? '')) {
    return { ok: false, error: `Only these "${program} ${args[0]}" modules are allowed: ${rule.modules.join(', ')}.` };
  }
  const blocked = BLOCKED_OPTIONS[program] ?? (program === 'python' || program === 'python3' ? BLOCKED_OPTIONS[args[1]] : undefined);
  const badOption = blocked && args.find((a) => blocked.test(a));
  if (badOption) {
    return { ok: false, error: `The "${badOption}" option is not allowed in the terminal.` };
  }
  const badBranchArg = program === 'git' ? invalidGitBranchOption(args) : undefined;
  if (badBranchArg) {
    return { ok: false, error: `Only read-only "git branch" inspection flags are allowed ("${badBranchArg}" is not permitted).` };
  }
  if (args.some(argEscapesWorkspace)) {
    return { ok: false, error: 'Arguments must stay inside the workspace (no absolute or parent paths).' };
  }
  if (rule.program === 'npx') return { ok: true, program: rule.program, args: ['--no', '--', ...args] };
  return { ok: true, program: rule.program, args };
}

export function executionTimeoutMs(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 120_000;
  return Math.max(1000, Math.min(Math.trunc(value), 600_000));
}
