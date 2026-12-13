// Verifies built Linux .deb and .rpm archives include expected man pages, desktop file, binary, and arch-specific node-pty prebuild.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const REQUIRED_PATHS = [
  '/usr/share/man/man1/agent-hq.1.gz',
  '/usr/share/man/man5/agent-hq-config.5.gz',
  '/usr/share/man/man7/agent-hq-api.7.gz',
  '/usr/share/applications/agent-hq.desktop',
  '/opt/Agent HQ/agent-hq',
];

export function expectedLinuxArchMeta(filename) {
  const base = path.basename(filename);
  if (/-linux-amd64\.deb$/i.test(base)) {
    return { format: 'deb', pkgArch: 'amd64', nodeArch: 'x64' };
  }
  if (/-linux-arm64\.deb$/i.test(base)) {
    return { format: 'deb', pkgArch: 'arm64', nodeArch: 'arm64' };
  }
  if (/-linux-x86_64\.rpm$/i.test(base)) {
    return { format: 'rpm', pkgArch: 'x86_64', nodeArch: 'x64' };
  }
  if (/-linux-aarch64\.rpm$/i.test(base)) {
    return { format: 'rpm', pkgArch: 'aarch64', nodeArch: 'arm64' };
  }
  throw new Error(`Unrecognized Linux package architecture filename: ${base}`);
}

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

function readDebArch(file) {
  return execFileSync('dpkg-deb', ['-f', file, 'Architecture'], { encoding: 'utf8' }).trim();
}

function listRpmEntries(file) {
  const out = execFileSync('rpm', ['-qlp', file], { encoding: 'utf8' });
  return out.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
}

function readRpmArch(file) {
  return execFileSync('rpm', ['-qp', '--qf', '%{ARCH}', file], { encoding: 'utf8' }).trim();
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

const isMain = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isMain) {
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
    let meta;
    try {
      meta = expectedLinuxArchMeta(file);
    } catch (err) {
      console.error(`FAIL ${path.basename(file)}: ${err.message}`);
      failed = true;
      continue;
    }

    const entries = meta.format === 'deb' ? listDebEntries(file) : listRpmEntries(file);
    const actualArch = meta.format === 'deb' ? readDebArch(file) : readRpmArch(file);
    if (actualArch !== meta.pkgArch) {
      console.error(`FAIL ${path.basename(file)}: package arch metadata is ${actualArch}, expected ${meta.pkgArch}`);
      failed = true;
      continue;
    }

    const otherArch = meta.nodeArch === 'arm64' ? 'x64' : 'arm64';
    const expectedPtyPath = `/opt/Agent HQ/resources/app.asar.unpacked/node_modules/@lydell/node-pty-linux-${meta.nodeArch}/prebuilds/linux-${meta.nodeArch}/pty.node`;
    const normalized = new Set(entries.map((e) => (e.startsWith('/') ? e : `/${e}`)));

    const requiredForFile = [...REQUIRED_PATHS, expectedPtyPath];
    const missing = requiredForFile.filter((reqPath) => !normalized.has(reqPath));
    const foreignPty = [...normalized].filter((entry) => entry.includes(`node-pty-linux-${otherArch}`));

    if (missing.length > 0 || foreignPty.length > 0) {
      if (missing.length > 0) {
        console.error(`FAIL ${path.basename(file)}: missing entries:\n  - ${missing.join('\n  - ')}`);
      }
      if (foreignPty.length > 0) {
        console.error(`FAIL ${path.basename(file)}: found foreign-arch node-pty files:\n  - ${foreignPty.join('\n  - ')}`);
      }
      failed = true;
    } else {
      console.log(`PASS ${path.basename(file)} (${meta.pkgArch}): verified ${requiredForFile.length} required files`);
    }
  }

  if (failed) process.exit(1);
}
