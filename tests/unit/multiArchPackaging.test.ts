import fs from 'node:fs';
import os from 'node:os';
import { createRequire } from 'node:module';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  afterPack,
  archNameFromEnum,
  expectedPrebuildRelativePath,
  parseBinaryArch,
  parseElfMachine,
  readLockedNodePtyEntry,
} from '../../scripts/electron-builder-hooks.mjs';
import { mergeUpdateYmls, parseUpdateYml, serializeUpdateYml } from '../../scripts/merge-update-yml.mjs';
import { expectedLinuxArchMeta } from '../../scripts/verify-linux-package.mjs';

const require = createRequire(import.meta.url);
const { findFile, parseUpdateInfo, resolveFiles } = require('electron-updater/out/providers/Provider.js');

const WIN_X64_YML = `version: 0.33.0
files:
  - url: Agent-HQ-0.33.0-win-x64.exe
    sha512: aaaX64Hash==
    size: 111222333
path: Agent-HQ-0.33.0-win-x64.exe
sha512: aaaX64Hash==
releaseDate: '2026-12-13T18:00:00.000Z'
`;

const WIN_ARM64_YML = `version: 0.33.0
files:
  - url: Agent-HQ-0.33.0-win-arm64.exe
    sha512: bbbArm64Hash==
    size: 109888777
path: Agent-HQ-0.33.0-win-arm64.exe
sha512: bbbArm64Hash==
releaseDate: '2026-12-13T18:01:00.000Z'
`;

function makeElfHeader(machine: number, bigEndian = false): Buffer {
  const buf = Buffer.alloc(64);
  buf[0] = 0x7f;
  buf[1] = 0x45; // E
  buf[2] = 0x4c; // L
  buf[3] = 0x46; // F
  buf[5] = bigEndian ? 2 : 1;
  if (bigEndian) buf.writeUInt16BE(machine, 18);
  else buf.writeUInt16LE(machine, 18);
  return buf;
}

function makeMachOHeader(cpuType: number): Buffer {
  const buf = Buffer.alloc(64);
  buf.writeUInt32LE(0xfeedfacf, 0);
  buf.writeUInt32LE(cpuType >>> 0, 4);
  return buf;
}

function makePeHeader(machine: number): Buffer {
  const buf = Buffer.alloc(128);
  buf[0] = 0x4d; // M
  buf[1] = 0x5a; // Z
  const peOffset = 0x40;
  buf.writeUInt32LE(peOffset, 0x3c);
  buf.write('PE\0\0', peOffset, 'ascii');
  buf.writeUInt16LE(machine, peOffset + 4);
  return buf;
}

describe('multi-arch update manifest merging and updater selection', () => {
  it('round-trips parsed update manifests and merges x64 + arm64 in either order', () => {
    const parsedX64 = parseUpdateYml(WIN_X64_YML);
    expect(parsedX64.version).toBe('0.33.0');
    expect(parsedX64.files).toEqual([
      { url: 'Agent-HQ-0.33.0-win-x64.exe', sha512: 'aaaX64Hash==', size: 111222333 },
    ]);
    expect(parseUpdateYml(serializeUpdateYml(parsedX64)).files).toEqual(parsedX64.files);

    const mergedForward = parseUpdateYml(mergeUpdateYmls([WIN_X64_YML, WIN_ARM64_YML]));
    const mergedReverse = parseUpdateYml(mergeUpdateYmls([WIN_ARM64_YML, WIN_X64_YML]));
    expect(mergedForward.path).toBe('Agent-HQ-0.33.0-win-x64.exe');
    expect(mergedReverse.path).toBe('Agent-HQ-0.33.0-win-x64.exe');
    expect(mergedReverse.files.map((f: { url: string }) => f.url)).toEqual([
      'Agent-HQ-0.33.0-win-x64.exe',
      'Agent-HQ-0.33.0-win-arm64.exe',
    ]);

    const mergedDedup = parseUpdateYml(mergeUpdateYmls([WIN_X64_YML, WIN_X64_YML, WIN_ARM64_YML]));
    expect(mergedDedup.files).toHaveLength(2);
  });

  it('rejects merging manifests with mismatched versions', () => {
    const otherVersion = WIN_ARM64_YML.replace('0.33.0', '0.34.0');
    expect(() => mergeUpdateYmls([WIN_X64_YML, otherVersion])).toThrow(/mismatched versions/i);
  });

  it('lets electron-updater Provider findFile pick x64 vs arm64 from merged latest.yml', () => {
    const mergedText = mergeUpdateYmls([WIN_X64_YML, WIN_ARM64_YML]);
    const url = new URL('https://github.com/orcalinux/agent-hq/releases/download/v0.33.0/latest.yml');
    const info = parseUpdateInfo(mergedText, 'latest.yml', url);
    const resolved = resolveFiles(info, url);

    const originalDescriptor = Object.getOwnPropertyDescriptor(process, 'arch')!;
    try {
      Object.defineProperty(process, 'arch', { value: 'arm64', configurable: true });
      const armChoice = findFile(resolved, 'exe');
      expect(armChoice.info.url).toBe('Agent-HQ-0.33.0-win-arm64.exe');

      Object.defineProperty(process, 'arch', { value: 'x64', configurable: true });
      const x64Choice = findFile(resolved, 'exe');
      expect(x64Choice.info.url).toBe('Agent-HQ-0.33.0-win-x64.exe');
    } finally {
      Object.defineProperty(process, 'arch', originalDescriptor);
    }
  });
});

describe('binary architecture inspection and package-lock prebuilds', () => {
  it('maps electron-builder arch enums and rejects invalid values', () => {
    expect(archNameFromEnum(1)).toBe('x64');
    expect(archNameFromEnum(3)).toBe('arm64');
    expect(archNameFromEnum('arm64')).toBe('arm64');
    expect(() => archNameFromEnum(99)).toThrow(/Unsupported/);
  });

  it('detects ELF, Mach-O, and PE binary architectures accurately', () => {
    expect(parseElfMachine(makeElfHeader(0x3e))).toBe('x64');
    expect(parseElfMachine(makeElfHeader(0xb7))).toBe('arm64');
    expect(parseElfMachine(makeElfHeader(0xb7, true))).toBe('arm64');
    expect(parseElfMachine(Buffer.from('not-an-elf-binary-at-all'))).toBeNull();
    expect(parseElfMachine(Buffer.alloc(10))).toBeNull();

    expect(parseBinaryArch(makeMachOHeader(0x0100000c))).toBe('arm64');
    expect(parseBinaryArch(makeMachOHeader(0x01000007))).toBe('x64');
    expect(parseBinaryArch(makePeHeader(0x8664))).toBe('x64');
    expect(parseBinaryArch(makePeHeader(0xaa64))).toBe('arm64');
  });

  it('resolves SHA-512 locked tarballs for all 6 platform/arch node-pty packages', () => {
    const lockPath = path.resolve(process.cwd(), 'package-lock.json');
    const targets: Array<[string, string]> = [
      ['linux', 'x64'],
      ['linux', 'arm64'],
      ['darwin', 'x64'],
      ['darwin', 'arm64'],
      ['win32', 'x64'],
      ['win32', 'arm64'],
    ];

    for (const [platform, arch] of targets) {
      const entry = readLockedNodePtyEntry(lockPath, platform, arch);
      expect(entry.packageName).toBe(`@lydell/node-pty-${platform}-${arch}`);
      expect(entry.resolved).toMatch(new RegExp(`^https://registry\\.npmjs\\.org/@lydell/node-pty-${platform}-${arch}/`));
      expect(entry.integrity).toMatch(/^sha512-/);
    }

    expect(() => readLockedNodePtyEntry(lockPath, 'freebsd', 'riscv64')).toThrow(/Missing resolved tarball metadata/);
  });

  it('resolves platform-specific node-pty prebuild paths and prunes/verifies Windows ARM64 unpacked dirs in afterPack', async () => {
    expect(expectedPrebuildRelativePath('linux', 'x64')).toBe(path.join('prebuilds', 'linux-x64', 'pty.node'));
    expect(expectedPrebuildRelativePath('linux', 'arm64')).toBe(path.join('prebuilds', 'linux-arm64', 'pty.node'));
    expect(expectedPrebuildRelativePath('darwin', 'arm64')).toBe(path.join('prebuilds', 'darwin-arm64', 'pty.node'));
    expect(expectedPrebuildRelativePath('darwin', 'x64')).toBe(path.join('prebuilds', 'darwin-x64', 'pty.node'));
    expect(expectedPrebuildRelativePath('win32', 'x64')).toBe(path.join('prebuilds', 'win32-x64', 'conpty.node'));
    expect(expectedPrebuildRelativePath('win32', 'arm64')).toBe(path.join('prebuilds', 'win32-arm64', 'conpty.node'));

    const tmpOut = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-hq-afterpack-'));
    try {
      const resourcesDir = path.join(tmpOut, 'resources');
      const lydellDir = path.join(resourcesDir, 'app.asar.unpacked', 'node_modules', '@lydell');
      const armPrebuildDir = path.join(lydellDir, 'node-pty-win32-arm64', 'prebuilds', 'win32-arm64');
      const x64PrebuildDir = path.join(lydellDir, 'node-pty-win32-x64', 'prebuilds', 'win32-x64');
      fs.mkdirSync(path.join(armPrebuildDir, 'conpty'), { recursive: true });
      fs.mkdirSync(x64PrebuildDir, { recursive: true });
      fs.mkdirSync(path.join(lydellDir, 'node-pty'), { recursive: true });

      fs.writeFileSync(path.join(armPrebuildDir, 'conpty.node'), makePeHeader(0xaa64));
      fs.writeFileSync(path.join(armPrebuildDir, 'conpty', 'conpty.dll'), makePeHeader(0xaa64));
      fs.writeFileSync(path.join(x64PrebuildDir, 'conpty.node'), makePeHeader(0x8664));

      const mockContext = {
        electronPlatformName: 'win32',
        arch: 3, // Arch.arm64
        appOutDir: tmpOut,
        packager: {
          executableName: 'Agent HQ',
          getResourcesDir: () => resourcesDir,
        },
      };

      await afterPack(mockContext);
      expect(fs.existsSync(path.join(lydellDir, 'node-pty-win32-x64'))).toBe(false);
      expect(fs.existsSync(path.join(lydellDir, 'node-pty'))).toBe(true);
      expect(fs.existsSync(path.join(armPrebuildDir, 'conpty.node'))).toBe(true);

      // Corrupt conpty.dll with x64 PE machine and confirm afterPack rejects the arch mismatch.
      fs.writeFileSync(path.join(armPrebuildDir, 'conpty', 'conpty.dll'), makePeHeader(0x8664));
      await expect(afterPack(mockContext)).rejects.toThrow(/conpty\.dll architecture mismatch/);
    } finally {
      fs.rmSync(tmpOut, { recursive: true, force: true });
    }
  });
});

describe('Linux package filename architecture mapping', () => {
  it('recognizes deb and rpm filenames for x64 and arm64 and rejects unknown names', () => {
    expect(expectedLinuxArchMeta('Agent-HQ-0.33.0-linux-amd64.deb')).toEqual({
      format: 'deb',
      pkgArch: 'amd64',
      nodeArch: 'x64',
    });
    expect(expectedLinuxArchMeta('Agent-HQ-0.33.0-linux-arm64.deb')).toEqual({
      format: 'deb',
      pkgArch: 'arm64',
      nodeArch: 'arm64',
    });
    expect(expectedLinuxArchMeta('Agent-HQ-0.33.0-linux-x86_64.rpm')).toEqual({
      format: 'rpm',
      pkgArch: 'x86_64',
      nodeArch: 'x64',
    });
    expect(expectedLinuxArchMeta('Agent-HQ-0.33.0-linux-aarch64.rpm')).toEqual({
      format: 'rpm',
      pkgArch: 'aarch64',
      nodeArch: 'arm64',
    });
    expect(() => expectedLinuxArchMeta('Agent-HQ-0.33.0-linux.tar.gz')).toThrow(/Unrecognized/);
  });
});
