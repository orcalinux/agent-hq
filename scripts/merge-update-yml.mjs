import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

function unquoteScalar(raw) {
  const trimmed = raw.trim();
  if (
    (trimmed.startsWith("'") && trimmed.endsWith("'") && trimmed.length >= 2) ||
    (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2)
  ) {
    if (trimmed.startsWith("'")) {
      return trimmed.slice(1, -1).replace(/''/g, "'");
    }
    try {
      return JSON.parse(trimmed);
    } catch {
      return trimmed.slice(1, -1);
    }
  }
  if (trimmed === 'true') return true;
  if (trimmed === 'false') return false;
  if (/^-?\d+$/.test(trimmed)) return Number(trimmed);
  return trimmed;
}

function formatScalar(value, forceQuote = false) {
  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  const str = String(value);
  const needsQuote =
    forceQuote ||
    str === '' ||
    str === 'true' ||
    str === 'false' ||
    str === 'null' ||
    /^-?\d+(\.\d+)?$/.test(str) ||
    /[:#\[\]{}&*!|>'\"%@`\n\r]/.test(str) ||
    str.trim() !== str;
  if (!needsQuote) return str;
  return `'${str.replace(/'/g, "''")}'`;
}

export function parseUpdateYml(text) {
  const manifest = {};
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  let inFiles = false;
  let currentFile = null;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (!line.trim() || line.trim().startsWith('#')) continue;

    if (!line.startsWith(' ')) {
      currentFile = null;
      const sep = line.indexOf(':');
      if (sep === -1) continue;
      const key = line.slice(0, sep).trim();
      const rest = line.slice(sep + 1).trim();
      if (key === 'files') {
        manifest.files = [];
        inFiles = true;
      } else {
        inFiles = false;
        if (rest === '|-' || rest === '|') {
          const block = [];
          while (i + 1 < lines.length && (lines[i + 1].startsWith('  ') || lines[i + 1].trim() === '')) {
            i += 1;
            block.push(lines[i].startsWith('  ') ? lines[i].slice(2) : '');
          }
          manifest[key] = block.join('\n').replace(/\n+$/, '');
        } else {
          manifest[key] = unquoteScalar(rest);
        }
      }
      continue;
    }

    if (inFiles) {
      const listMatch = line.match(/^\s*-\s+([^:]+):\s*(.*)$/);
      if (listMatch) {
        currentFile = { [listMatch[1].trim()]: unquoteScalar(listMatch[2]) };
        manifest.files.push(currentFile);
        continue;
      }
      const propMatch = line.match(/^\s+([^:]+):\s*(.*)$/);
      if (propMatch && currentFile) {
        currentFile[propMatch[1].trim()] = unquoteScalar(propMatch[2]);
      }
    }
  }

  if (!Array.isArray(manifest.files)) {
    manifest.files = [];
  }
  return manifest;
}

export function serializeUpdateYml(manifest) {
  const lines = [];
  if (manifest.version !== undefined) {
    lines.push(`version: ${formatScalar(String(manifest.version), false)}`);
  }
  if (Array.isArray(manifest.files)) {
    lines.push('files:');
    for (const file of manifest.files) {
      const entries = Object.entries(file);
      if (entries.length === 0) continue;
      const [firstKey, firstVal] = entries[0];
      lines.push(`  - ${firstKey}: ${formatScalar(firstVal)}`);
      for (const [key, val] of entries.slice(1)) {
        lines.push(`    ${key}: ${formatScalar(val)}`);
      }
    }
  }

  const orderedTailKeys = ['path', 'sha512', 'sha2', 'releaseDate'];
  const emitted = new Set(['version', 'files', ...orderedTailKeys]);
  for (const key of orderedTailKeys) {
    if (manifest[key] === undefined) continue;
    lines.push(`${key}: ${formatScalar(manifest[key], key === 'releaseDate')}`);
  }
  for (const [key, val] of Object.entries(manifest)) {
    if (emitted.has(key) || val === undefined) continue;
    if (typeof val === 'string' && val.includes('\n')) {
      lines.push(`${key}: |-`);
      for (const bodyLine of val.split('\n')) {
        lines.push(`  ${bodyLine}`);
      }
    } else {
      lines.push(`${key}: ${formatScalar(val)}`);
    }
  }

  return `${lines.join('\n')}\n`;
}

export function mergeUpdateYmls(texts) {
  const parsed = texts.map((text) => parseUpdateYml(text));
  if (parsed.length === 0) {
    throw new Error('mergeUpdateYmls requires at least one manifest');
  }

  const versions = new Set(parsed.map((item) => String(item.version ?? '')));
  if (versions.size !== 1 || versions.has('')) {
    throw new Error(`Cannot merge update manifests with mismatched versions: ${[...versions].join(', ')}`);
  }

  // Prefer the x64 entry first so backward-compatible `path`/`sha512` default to x64 when present.
  const ordered = [...parsed].sort((a, b) => {
    const aIsX64 = typeof a.path === 'string' && a.path.includes('x64') ? 0 : 1;
    const bIsX64 = typeof b.path === 'string' && b.path.includes('x64') ? 0 : 1;
    return aIsX64 - bIsX64;
  });

  const primary = ordered[0];
  const seenUrls = new Set();
  const mergedFiles = [];
  for (const item of ordered) {
    for (const file of item.files ?? []) {
      if (!file?.url || seenUrls.has(file.url)) continue;
      seenUrls.add(file.url);
      mergedFiles.push({ ...file });
    }
  }

  const merged = { ...primary, files: mergedFiles };
  if (mergedFiles[0]?.url && !merged.path) {
    merged.path = mergedFiles[0].url;
  }
  if (mergedFiles[0]?.sha512 && !merged.sha512) {
    merged.sha512 = mergedFiles[0].sha512;
  }
  return serializeUpdateYml(merged);
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isMain) {
  const [, , outputPath, ...inputPaths] = process.argv;
  if (!outputPath || inputPaths.length === 0) {
    console.error('Usage: node scripts/merge-update-yml.mjs <output.yml> <input1.yml> [input2.yml ...]');
    process.exit(1);
  }
  const texts = inputPaths.map((filePath) => fs.readFileSync(filePath, 'utf8'));
  const merged = mergeUpdateYmls(texts);
  fs.mkdirSync(path.dirname(path.resolve(outputPath)), { recursive: true });
  fs.writeFileSync(outputPath, merged, 'utf8');
  console.log(`Merged ${inputPaths.length} update manifest(s) into ${outputPath}`);
}
