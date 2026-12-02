// Verifies built Linux .deb and .rpm archives include expected man pages, desktop file, and binary.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const REQUIRED_PATHS = [
  '/usr/share/man/man1/agent-hq.1.gz',
  '/usr/share/man/man5/agent-hq-config.5.gz',
  '/usr/share/man/man7/agent-hq-api.7.gz',
  '/usr/share/applications/agent-hq.desktop',
  '/opt/Agent HQ/agent-hq',
];

function listDebEntries(file) {
  const out = execFileSync('dpkg-deb', ['-c', file], { encoding: 'utf8' });
  return out
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const m = /\s(\.\/.*)$/.exec(line);
      return m ? m[1].slice(1) : line;
    });
}

function listRpmEntries(file) {
  const out = execFileSync('rpm', ['-qlp', file], { encoding: 'utf8' });
  return out.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
}

function resolveTargets(args) {
  const files = [];
  for (const arg of args) {
    const resolved = path.resolve(arg);
    if (!fs.existsSync(resolved)) {
      throw new Error(`Package path does not exist: ${arg}`);
    }
    if (fs.statSync(resolved).isDirectory()) {
      for (const entry of fs.readdirSync(resolved)) {
        if (entry.endsWith('.deb') || entry.endsWith('.rpm')) files.push(path.join(resolved, entry));
      }
    } else {
      files.push(resolved);
    }
  }
  return files;
}

const args = process.argv.slice(2);
if (args.length === 0) {
  console.error('Usage: node scripts/verify-linux-package.mjs <file.deb|file.rpm|dir> ...');
  process.exit(2);
}

let files;
try {
  files = resolveTargets(args);
} catch (err) {
  console.error(err.message);
  process.exit(1);
}

if (files.length === 0) {
  console.error('No .deb or .rpm packages found to verify.');
  process.exit(1);
}

let failed = false;
for (const file of files) {
  let entries;
  if (file.endsWith('.deb')) entries = listDebEntries(file);
  else if (file.endsWith('.rpm')) entries = listRpmEntries(file);
  else {
    console.error(`Unsupported package format (expected .deb or .rpm): ${file}`);
    failed = true;
    continue;
  }

  const normalized = new Set(entries.map((e) => (e.startsWith('/') ? e : `/${e}`)));
  const missing = REQUIRED_PATHS.filter((reqPath) => !normalized.has(reqPath));
  if (missing.length > 0) {
    console.error(`FAIL ${path.basename(file)}: missing entries:\n  - ${missing.join('\n  - ')}`);
    failed = true;
  } else {
    console.log(`PASS ${path.basename(file)}: verified ${REQUIRED_PATHS.length} required files`);
  }
}

if (failed) process.exit(1);
