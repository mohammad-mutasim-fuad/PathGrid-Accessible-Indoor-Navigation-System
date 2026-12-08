#!/usr/bin/env node
/**
 * Speed budget: fails when the production build grows past bundle-budget.json.
 *
 *   npm run build && npm run check:size
 *
 * Sizes are gzip-compressed (what visitors actually download). "Initial" is
 * what every visitor needs before the map can show (asset-manifest
 * entrypoints); every other chunk is loaded on demand and is checked on its own.
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const root = path.resolve(__dirname, '..');
const buildDir = path.join(root, 'build');
const budget = JSON.parse(fs.readFileSync(path.join(root, 'bundle-budget.json'), 'utf8'));

const manifestPath = path.join(buildDir, 'asset-manifest.json');
if (!fs.existsSync(manifestPath)) {
  console.error('No build found. Run `npm run build` first.');
  process.exit(1);
}
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

const gzipKb = (file) => zlib.gzipSync(fs.readFileSync(path.join(buildDir, file)), { level: 9 }).length / 1024;
const fmt = (kb) => `${kb.toFixed(1)} KB`;

const entry = new Set(manifest.entrypoints);
const initialJs = manifest.entrypoints.filter((f) => f.endsWith('.js'));
const initialCss = manifest.entrypoints.filter((f) => f.endsWith('.css'));
const chunks = Object.values(manifest.files)
  .map((url) => url.replace(/^\//, ''))
  .filter((f) => f.endsWith('.js') && !entry.has(f));

const rows = [];
const check = (label, kb, limit) => rows.push({ label, kb, limit, ok: kb <= limit });

check('initial JavaScript', initialJs.reduce((sum, f) => sum + gzipKb(f), 0), budget.initialJsKb);
check('initial CSS', initialCss.reduce((sum, f) => sum + gzipKb(f), 0), budget.initialCssKb);
chunks
  .map((f) => ({ f, kb: gzipKb(f) }))
  .sort((a, b) => b.kb - a.kb)
  .forEach(({ f, kb }) => check(`chunk ${path.basename(f)}`, kb, budget.chunkKb));

rows.forEach(({ label, kb, limit, ok }) => {
  console.log(`${ok ? 'ok  ' : 'OVER'}  ${label.padEnd(34)} ${fmt(kb).padStart(10)} / ${fmt(limit)}`);
});
const over = rows.filter((r) => !r.ok);
if (over.length > 0) {
  console.error(`\nSpeed budget exceeded (${over.length}). Make the code smaller or lazy-load it; raise bundle-budget.json only on purpose.`);
  process.exit(1);
}
console.log('\nSpeed budget: all within limits.');
