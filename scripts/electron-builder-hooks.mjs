import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ARCH_BY_ENUM = {
  0: 'ia32',
  1: 'x64',
  2: 'armv7l',
  3: 'arm64',
};

const ELF_MACHINES = {
  0x03: 'ia32',
  0x28: 'armv7l',
  0x3e: 'x64',
  0xb7: 'arm64',
};

const MACHO_CPUTYPES = {
  0x01000007: 'x64',
  0x0100000c: 'arm64',
};

const PE_MACHINES = {
  0x014c: 'ia32',
  0x8664: 'x64',
  0xaa64: 'arm64',
};

const stagedDirs = new Set();
let exitCleanupRegistered = false;

export function archNameFromEnum(arch) {
  if (typeof arch === 'string') return arch;
  if (typeof arch === 'number' && arch in ARCH_BY_ENUM) return ARCH_BY_ENUM[arch];
  throw new Error(`Unsupported electron-builder arch enum: ${String(arch)}`);
}

export function parseElfMachine(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 20) return null;
  if (buffer[0] !== 0x7f || buffer[1] !== 0x45 || buffer[2] !== 0x4c || buffer[3] !== 0x46) {
    return null;
  }
  const endianness = buffer[5];
  if (endianness !== 1 && endianness !== 2) return null;
  const machine = endianness === 1 ? buffer.readUInt16LE(18) : buffer.readUInt16BE(18);
  return ELF_MACHINES[machine] ?? `unknown(0x${machine.toString(16)})`;
}

export function parseBinaryArch(buffer) {
  const elfArch = parseElfMachine(buffer);
  if (elfArch) return elfArch;
  if (!Buffer.isBuffer(buffer) || buffer.length < 64) return null;

  const magicLE = buffer.readUInt32LE(0);
  if (magicLE === 0xfeedfacf || magicLE === 0xfeedface) {
    const cpuType = buffer.readUInt32LE(4);
    return MACHO_CPUTYPES[cpuType] ?? `unknown-macho(0x${cpuType.toString(16)})`;
  }
  if (magicLE === 0xbebafeca || buffer.readUInt32BE(0) === 0xcafebabe) {
    return 'universal';
  }

  if (buffer[0] === 0x4d && buffer[1] === 0x5a) {
    const peOffset = buffer.readUInt32LE(0x3c);
    if (peOffset + 6 <= buffer.length && buffer.toString('ascii', peOffset, peOffset + 4) === 'PE\0\0') {
      const machine = buffer.readUInt16LE(peOffset + 4);
      return PE_MACHINES[machine] ?? `unknown-pe(0x${machine.toString(16)})`;
    }
  }
  return null;
}

export function readLockedNodePtyEntry(lockPath, platform, arch) {
  const packageName = `@lydell/node-pty-${platform}-${arch}`;
  const lockKey = `node_modules/${packageName}`;
  const lock = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
  const entry = lock?.packages?.[lockKey];
  if (!entry || typeof entry.resolved !== 'string' || typeof entry.integrity !== 'string') {
    throw new Error(`Missing resolved tarball metadata for ${lockKey} in ${lockPath}`);
  }
  return {
    packageName,
    lockKey,
    resolved: entry.resolved,
    integrity: entry.integrity,
  };
}

function verifySha512Integrity(buffer, integrity) {
  if (!integrity.startsWith('sha512-')) {
    throw new Error(`Unsupported tarball integrity algorithm: ${integrity}`);
  }
  const expected = integrity.slice('sha512-'.length);
  const actual = crypto.createHash('sha512').update(buffer).digest('base64');
  const expectedBuf = Buffer.from(expected, 'utf8');
  const actualBuf = Buffer.from(actual, 'utf8');
  if (expectedBuf.length !== actualBuf.length || !crypto.timingSafeEqual(expectedBuf, actualBuf)) {
    throw new Error(`SHA-512 integrity mismatch (expected ${expected}, got ${actual})`);
  }
}

async function fetchTarball(resolved) {
  const response = await fetch(resolved);
  if (!response.ok) {
    throw new Error(`Failed to fetch ${resolved}: HTTP ${response.status} ${response.statusText}`);
  }
  return Buffer.from(await response.arrayBuffer());
}

export function expectedPrebuildRelativePath(platform, arch) {
  const binaryName = platform === 'win32' ? 'conpty.node' : 'pty.node';
  return path.join('prebuilds', `${platform}-${arch}`, binaryName);
}

function verifyNativePrebuildDir(pkgDir, platform, arch, label) {
  const relPrebuild = expectedPrebuildRelativePath(platform, arch);
  const fullPrebuild = path.join(pkgDir, relPrebuild);
  if (!fs.existsSync(fullPrebuild)) {
    throw new Error(`${label} did not contain ${relPrebuild.replace(/\\/g, '/')}`);
  }
  const detectedArch = parseBinaryArch(fs.readFileSync(fullPrebuild));
  if (detectedArch !== arch && !(platform === 'darwin' && detectedArch === 'universal')) {
    throw new Error(`${label} native addon architecture mismatch: expected ${arch}, got ${detectedArch}`);
  }

  if (platform === 'win32') {
    const relConptyDll = path.join('prebuilds', `${platform}-${arch}`, 'conpty', 'conpty.dll');
    const fullConptyDll = path.join(pkgDir, relConptyDll);
    if (!fs.existsSync(fullConptyDll)) {
      throw new Error(`${label} did not contain ${relConptyDll.replace(/\\/g, '/')}`);
    }
    const dllArch = parseBinaryArch(fs.readFileSync(fullConptyDll));
    if (dllArch !== arch) {
      throw new Error(`${label} conpty.dll architecture mismatch: expected ${arch}, got ${dllArch}`);
    }
  }
}

async function stageNodePtyPackage(projectDir, platform, arch) {
  const targetDir = path.join(projectDir, 'node_modules', '@lydell', `node-pty-${platform}-${arch}`);
  const expectedNode = path.join(targetDir, expectedPrebuildRelativePath(platform, arch));
  if (fs.existsSync(expectedNode)) {
    return false;
  }

  const lockPath = path.join(projectDir, 'package-lock.json');
  const { packageName, resolved, integrity } = readLockedNodePtyEntry(lockPath, platform, arch);
  const tarballBuffer = await fetchTarball(resolved);
  verifySha512Integrity(tarballBuffer, integrity);

  const tempWorkDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-hq-pty-'));
  try {
    const tgzName = 'package.tgz';
    const extractDirName = 'extract';
    fs.writeFileSync(path.join(tempWorkDir, tgzName), tarballBuffer);
    fs.mkdirSync(path.join(tempWorkDir, extractDirName));

    const tarExecutable =
      process.platform === 'win32'
        ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe')
        : 'tar';
    execFileSync(tarExecutable, ['-xzf', tgzName, '-C', extractDirName], {
      cwd: tempWorkDir,
      stdio: 'pipe',
    });

    const extractedPkgDir = path.join(tempWorkDir, extractDirName, 'package');
    verifyNativePrebuildDir(extractedPkgDir, platform, arch, `Tarball for ${packageName}`);

    fs.rmSync(targetDir, { recursive: true, force: true });
    fs.mkdirSync(path.dirname(targetDir), { recursive: true });
    fs.cpSync(extractedPkgDir, targetDir, { recursive: true });
    stagedDirs.add(targetDir);
    if (!exitCleanupRegistered) {
      exitCleanupRegistered = true;
      process.once('exit', cleanupStagedDirs);
    }
    return true;
  } finally {
    fs.rmSync(tempWorkDir, { recursive: true, force: true });
  }
}

export function cleanupStagedDirs() {
  for (const dir of stagedDirs) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  stagedDirs.clear();
}

export async function beforePack(context) {
  const platform = context.electronPlatformName;
  const targetArch = archNameFromEnum(context.arch);
  const projectDir = context.packager.projectDir;

  const arches = new Set([targetArch]);
  if (platform === 'darwin') {
    // electron-builder --mac invokes NpmNodeModulesCollector once and caches it across arches,
    // so both darwin prebuild packages must exist in node_modules before the first arch packs.
    arches.add('arm64');
    arches.add('x64');
  } else {
    const targetMap = context.packager.packagerOptions?.targets?.get(context.packager.platform);
    if (targetMap) {
      for (const enumKey of targetMap.keys()) {
        arches.add(archNameFromEnum(enumKey));
      }
    }
  }

  for (const arch of arches) {
    await stageNodePtyPackage(projectDir, platform, arch);
  }
}

export async function afterPack(context) {
  const platform = context.electronPlatformName;
  const targetArch = archNameFromEnum(context.arch);
  const resourcesDir = context.packager.getResourcesDir(context.appOutDir);
  const lydellDir = path.join(resourcesDir, 'app.asar.unpacked', 'node_modules', '@lydell');

  if (!fs.existsSync(lydellDir)) {
    throw new Error(`Missing unpacked @lydell modules directory at ${lydellDir}`);
  }

  const expectedPkgDirName = `node-pty-${platform}-${targetArch}`;
  for (const entry of fs.readdirSync(lydellDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    if (entry.name.startsWith('node-pty-') && entry.name !== expectedPkgDirName) {
      fs.rmSync(path.join(lydellDir, entry.name), { recursive: true, force: true });
    }
  }

  const expectedPkgDir = path.join(lydellDir, expectedPkgDirName);
  verifyNativePrebuildDir(expectedPkgDir, platform, targetArch, `Bundled ${expectedPkgDirName}`);

  if (platform === 'linux') {
    const executablePath = path.join(context.appOutDir, context.packager.executableName);
    if (!fs.existsSync(executablePath)) {
      throw new Error(`Missing packaged Linux executable at ${executablePath}`);
    }
    const execArch = parseElfMachine(fs.readFileSync(executablePath));
    if (execArch !== targetArch) {
      throw new Error(`Packaged Linux executable ELF arch mismatch: expected ${targetArch}, got ${execArch}`);
    }
  }
}

export async function afterAllArtifactBuild() {
  cleanupStagedDirs();
  return [];
}
