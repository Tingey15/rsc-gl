#!/usr/bin/env node
// Smoke test for the built packages, run as a consumer would: plain Node ESM, no bundler and no
// "@rsc-gl/source" condition, so every import resolves to packages/*/dist.
//
//   1. Imports every entry in each package's "exports" map.
//   2. Renders a props chart and a composable chart with react-dom/server (SSR import test).
//   3. Renders a chart to an SVG string with the core engine (no DOM).
//
// Run after `npm run build:packages`:  node scripts/smoke-dist.mjs
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PACKAGES = ['gpu', 'core', 'react', 'three-d'];
let failures = 0;

function fail(what, err) {
  failures++;
  console.error(`FAIL ${what}: ${err instanceof Error ? err.message : err}`);
}

// 1. Every export entry imports.
for (const dir of PACKAGES) {
  const pkg = JSON.parse(readFileSync(join(root, 'packages', dir, 'package.json'), 'utf8'));
  for (const key of Object.keys(pkg.exports ?? { '.': {} })) {
    if (key.includes('*') || key.endsWith('.json')) continue;
    const spec = key === '.' ? pkg.name : `${pkg.name}/${key.slice(2)}`;
    try {
      const mod = await import(spec);
      const n = Object.keys(mod).length;
      if (!n) throw new Error('no exports');
      console.log(`ok   import ${spec} (${n} exports)`);
    } catch (err) {
      fail(`import ${spec}`, err);
    }
  }
}

const rows = [
  { category: 'A', value: 10, series: 'one' },
  { category: 'B', value: 20, series: 'one' },
  { category: 'A', value: 5, series: 'two' },
];

// 2. Server rendering with React.
try {
  const { createElement: h } = await import('react');
  const { renderToString } = await import('react-dom/server');
  const { BarChart, Chart, Bar, Legend } = await import('@rsc-gl/react');
  const props = renderToString(h(BarChart, { dataset: rows, series: [{ dataKey: 'value' }], xAxis: [{ dataKey: 'category' }], height: 200 }));
  if (!props.startsWith('<div')) throw new Error(`BarChart rendered ${props.slice(0, 80)}`);
  const composed = renderToString(h(Chart, { data: rows, height: 240 }, h(Bar, { color: 'series' }), h(Legend)));
  if (!composed.startsWith('<div')) throw new Error(`Chart rendered ${composed.slice(0, 80)}`);
  console.log('ok   react-dom/server renders BarChart and <Chart>');
} catch (err) {
  fail('react-dom/server render', err);
}

// 3. Engine SVG output without a DOM.
try {
  const { renderToSVGString, barSeries } = await import('@rsc-gl/core');
  const svg = renderToSVGString(
    { dataset: rows, series: [{ type: 'bar', dataKey: 'value' }], xAxis: [{ dataKey: 'category', scaleType: 'band' }] },
    { series: [barSeries], width: 400, height: 240 },
  );
  if (!svg.startsWith('<svg')) throw new Error(`got ${String(svg).slice(0, 80)}`);
  console.log(`ok   renderToSVGString (${svg.length} chars)`);
} catch (err) {
  fail('renderToSVGString', err);
}

if (failures) {
  console.error(`\n${failures} check(s) failed`);
  process.exit(1);
}
console.log('\nall dist checks passed');
