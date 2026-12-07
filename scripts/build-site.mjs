#!/usr/bin/env node
// Builds the static site into site-dist/: concatenates layered CSS, hashes ES modules, stamps version, and copies app screenshots.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const out = path.join(root, 'site-dist');
const version = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;

const sha12 = (data) => createHash('sha256').update(data).digest('hex').slice(0, 12);

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(path.join(out, 'assets'), { recursive: true });
fs.mkdirSync(path.join(out, 'scripts'), { recursive: true });

// 1. Concatenate layered CSS modules in cascade order
const styleFiles = ['tokens.css', 'base.css', 'components.css', 'sections.css', 'responsive.css'];
const combinedCss = styleFiles
  .map((file) => `/* --- ${file} --- */\n${fs.readFileSync(path.join(root, 'site', 'styles', file), 'utf8')}`)
  .join('\n\n');
const cssHash = sha12(combinedCss);
fs.writeFileSync(path.join(out, 'style.css'), combinedCss);

// 2. Hash modular ES scripts in dependency order so relative imports get cache-busted
const scriptFiles = ['theme.js', 'navigation.js', 'tour.js', 'workbench.js', 'motion.js', 'releases.js', 'main.js'];
const scriptSources = Object.fromEntries(
  scriptFiles.map((file) => [file, fs.readFileSync(path.join(root, 'site', 'scripts', file), 'utf8')]),
);
const scriptHashes = {};
for (let pass = 0; pass < 2; pass += 1) {
  for (const file of scriptFiles) {
    const rewritten = scriptSources[file].replace(/(['"])\.\/([a-z0-9-]+\.js)(?:\?v=[a-f0-9]+)?\1/gi, (_m, q, dep) => {
      const h = scriptHashes[dep];
      return h ? `${q}./${dep}?v=${h}${q}` : `${q}./${dep}${q}`;
    });
    scriptSources[file] = rewritten;
    scriptHashes[file] = sha12(rewritten);
  }
}
for (const file of scriptFiles) {
  fs.writeFileSync(path.join(out, 'scripts', file), scriptSources[file]);
}

// 3. Rewrite HTML entrypoint references and stamp version
let html = fs.readFileSync(path.join(root, 'site', 'index.html'), 'utf8').replaceAll('{{VERSION}}', version);
html = html.replace('href="style.css"', `href="style.css?v=${cssHash}"`);
html = html.replace('src="scripts/main.js"', `src="scripts/main.js?v=${scriptHashes['main.js']}"`);
fs.writeFileSync(path.join(out, 'index.html'), html);

// 4. Copy real application screenshots and branding assets
const screenshots = [
  'desktop',
  'workspace',
  'workspace-light',
  'agents',
  'tasks',
  'office',
  'office-day',
  'growth',
  'reports',
  'connections',
];
for (const name of screenshots) {
  fs.copyFileSync(path.join(root, 'docs', 'screenshots', `${name}.png`), path.join(out, 'assets', `${name}.png`));
}
fs.copyFileSync(path.join(root, 'docs', 'social-preview.png'), path.join(out, 'assets', 'social-preview.png'));
fs.copyFileSync(path.join(root, 'build', 'icons', '128x128.png'), path.join(out, 'assets', 'icon.png'));

console.log(`site-dist built for v${version} (${screenshots.length} screenshots, css:${cssHash})`);
