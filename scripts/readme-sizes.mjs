#!/usr/bin/env node
// Rewrites the bundle-size sentence in README.md from apps/docs/src/generated/sizes.json, so the README
// cannot drift from the measured numbers. The sentence sits between two markers (inline or on their own
// lines):  <!-- sizes:start --> … <!-- sizes:end -->
// Without the markers the script warns and changes nothing.
//
// Usage: node scripts/readme-sizes.mjs [--check]   (--check exits 1 when README.md is out of date)
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const readmePath = join(root, 'README.md');
const sizesPath = join(root, 'apps/docs/src/generated/sizes.json');
const START = '<!-- sizes:start -->';
const END = '<!-- sizes:end -->';
const check = process.argv.includes('--check');

const sizes = JSON.parse(readFileSync(sizesPath, 'utf8'));
const byId = new Map(sizes.entries.map((e) => [e.id, e]));
const kb = (id) => {
  const e = byId.get(id);
  if (!e) throw new Error(`sizes.json has no entry "${id}"`);
  return e.gzipKB;
};
const fmt = (n) => n.toFixed(1);

/** The generated sentence. Keep it free of the marker text. */
export function sizesSentence() {
  const bar = kb('bar');
  const barD3 = kb('bar-d3');
  return (
    `A bar-chart app ships ${fmt(bar)} KB gzip up front, a line chart ${fmt(kb('line'))} KB and every 2D chart ` +
    `${fmt(kb('all'))} KB (\`npm run size\`; measured ${sizes.measuredAt.slice(0, 10)}). ` +
    `Adding both D3 renderers to the bar chart costs about ${Math.round(barD3 - bar)} KB more (${fmt(barD3)} KB): ` +
    '`@rsc-gl/react` always bundles its default WebGPU and WebGL2 backends, while `@rsc-gl/core` ships only the ' +
    `renderers you register. A 3D bar chart starts at ${fmt(kb('bar3d'))} KB.`
  );
}

const readme = readFileSync(readmePath, 'utf8');
const start = readme.indexOf(START);
const end = readme.indexOf(END, start + START.length);
if (start < 0 || end < 0) {
  console.warn(`readme-sizes: README.md has no ${START} … ${END} markers; nothing changed.`);
  process.exit(0);
}
const next = `${readme.slice(0, start + START.length)}${sizesSentence()}${readme.slice(end)}`;
if (next === readme) {
  console.log('readme-sizes: README.md is up to date.');
} else if (check) {
  console.error('readme-sizes: README.md bundle sizes are out of date; run `npm run readme:sizes`.');
  process.exit(1);
} else {
  writeFileSync(readmePath, next);
  console.log('readme-sizes: updated the bundle-size sentence in README.md.');
}
