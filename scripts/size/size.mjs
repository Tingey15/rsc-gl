/**
 * Bundle-size report: bundles typical app entry points (react externalized,
 * minified) and prints the initial download vs code loaded on demand.
 * Run with `npm run size`; `node modules.mjs <entry>` lists the largest modules.
 *
 * `node size.mjs --json <path>` also writes a JSON report (used by the docs:
 * `npm run size:docs` → apps/docs/src/generated/sizes.json).
 * `node size.mjs <id> <id>` measures only the listed entries.
 */
import { rolldown } from 'rolldown';
import { gzipSync } from 'node:zlib';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';

const REACT = [/^react($|\/)/, /^react-dom($|\/)/];
/** The legacy library's UI framework peer dependency and the packages it re-exports. */
const UI_FRAMEWORK = [/^@adobe\/react-spectrum($|\/)/, /^@react-spectrum\//, /^@react-aria\//, /^@react-stately\//, /^@spectrum-icons\//, /^@internationalized\//, /^react-aria/, /^react-stately/];

/**
 * group: which library the entry belongs to. includes / excludes describe what
 * the measured bundle contains, so the docs can say it honestly.
 */
const ENTRIES = [
  { id: 'bar', group: 'rsc-gl', label: 'RSC-GL BarChart', description: 'import { BarChart } from @rsc-gl/react', includes: 'Bar chart with both GPU backends, axes, tooltip, legend, keyboard and screen-reader support, animation, SVG export', excludes: 'React (external)' },
  { id: 'line', group: 'rsc-gl', label: 'RSC-GL LineChart', description: 'import { LineChart } from @rsc-gl/react', includes: 'Line and area geometry, curves, sampling, plus everything the bar chart includes', excludes: 'React (external)' },
  { id: 'four', group: 'rsc-gl', label: 'RSC-GL four charts', description: 'Bar, Line, Pie and Scatter charts', includes: 'Four chart types sharing one engine', excludes: 'React (external)' },
  { id: 'all', group: 'rsc-gl', label: 'RSC-GL everything', description: "import * from '@rsc-gl/react'", includes: 'Every 2D chart, plugin and component', excludes: 'React (external); 3D package' },
  { id: 'core-webgl2', group: 'rsc-gl', label: 'Core + WebGL2', description: 'Framework-agnostic Chart + bar series, WebGL2 backend only', includes: 'Core engine, bar series, WebGL2 backend', excludes: 'React bindings, WebGPU backend' },
  { id: 'core-webgpu', group: 'rsc-gl', label: 'Core + WebGPU', description: 'Framework-agnostic Chart + bar series, WebGPU backend only', includes: 'Core engine, bar series, WebGPU backend', excludes: 'React bindings, WebGL2 backend' },
  { id: 'bar-d3', group: 'rsc-d3', label: 'RSC-D3 BarChart', description: 'import { BarChart, ChartsEngineProvider } from @rsc-gl/react, with only the D3 SVG and D3 Canvas renderers registered', includes: 'The same bar chart and features as RSC-GL BarChart, drawn by D3 (SVG or Canvas)', excludes: 'React (external)' },
  { id: 'core-d3', group: 'rsc-d3', label: 'RSC-D3 core', description: 'Framework-agnostic Chart + bar series, D3 SVG and D3 Canvas renderers only', includes: 'Core engine, bar series, both D3 renderers (d3-selection)', excludes: 'React bindings, GPU backends' },
  { id: 'bar3d', group: 'rsc-gl', label: 'RSC-GL 3D bars', description: 'import { Bar3DChart } from @rsc-gl/3d/react', includes: '3D engine, bars, camera, picking; other 3D types load on demand', excludes: 'React (external)' },
  { id: 'globe3d', group: 'rsc-gl', label: 'RSC-GL 3D globe', description: 'import { Globe3DChart } from @rsc-gl/3d/react', includes: '3D engine; the globe loads on demand', excludes: 'React (external)' },
  { id: 'd3-bar', group: 'd3', label: 'D3 (bar chart modules)', description: 'd3-selection, d3-scale, d3-axis, d3-transition', includes: 'Selections, scales, axes and transitions: the building blocks of a hand-written bar chart', excludes: 'The chart itself: drawing, tooltip, legend, hit-testing, accessibility and export are code you write' },
  { id: 'd3-full', group: 'd3', label: 'D3 (whole library)', description: "import * as d3 from 'd3'", includes: 'Every D3 module', excludes: 'The chart itself: drawing, tooltip, legend, hit-testing, accessibility and export are code you write' },
  {
    id: 'legacy',
    group: 'legacy',
    label: 'Legacy library',
    description: 'Chart, Bar, Axis and ChartTooltip from the legacy library',
    includes: 'Every legacy chart type (its build is a prebuilt UMD bundle, so it cannot be tree-shaken), spec builder, themes, and its renderer (vega, vega-lite)',
    excludes: 'React (external); its UI framework peer dependency (left external here, measured in the next entry)',
    external: UI_FRAMEWORK,
  },
  {
    id: 'legacy-ui',
    group: 'legacy',
    label: 'Legacy library + UI framework',
    description: 'The same import with its UI framework peer dependency bundled',
    includes: 'Everything in the previous entry plus the UI framework, whose whole entry point the legacy build requires (no tree-shaking)',
    excludes: 'React (external); the UI framework stylesheets, measured separately as cssGzipKB. An app that already uses the UI framework pays this part once',
  },
];

const args = process.argv.slice(2);
const jsonAt = args.indexOf('--json');
const jsonPath = jsonAt >= 0 ? args[jsonAt + 1] : null;
if (jsonAt >= 0 && (!jsonPath || jsonPath.startsWith('--'))) {
  console.error('usage: node size.mjs [entry ...] --json <path>');
  process.exit(1);
}
const only = args.filter((a, i) => !a.startsWith('--') && (jsonAt < 0 || i !== jsonAt + 1));
const selected = only.length ? ENTRIES.filter((e) => only.includes(e.id)) : ENTRIES;

const kb = (n) => Math.round((n / 1024) * 10) / 10;
const out = {};
const results = [];
for (const e of selected) {
  // Stylesheets imported from JS (the legacy UI framework does this) are collected and measured separately.
  const css = new Map();
  const cssPlugin = {
    name: 'collect-css',
    load(id) {
      if (!id.endsWith('.css')) return null;
      css.set(id, readFileSync(id, 'utf8').replace(/\/\*# sourceMappingURL=.*?\*\//g, ''));
      return { code: '', moduleType: 'js' };
    },
  };
  const b = await rolldown({
    input: `./${e.id}.js`,
    external: [...REACT, ...(e.external ?? [])],
    resolve: { conditionNames: ['@rsc-gl/source', 'import', 'module', 'default'] },
    plugins: [cssPlugin],
    logLevel: 'silent',
  });
  const { output } = await b.generate({ format: 'esm', minify: true });
  const chunks = output.filter((o) => o.type === 'chunk');
  const byName = new Map(chunks.map((c) => [c.fileName, c]));
  // Initial = the entry plus every chunk it imports statically; the rest loads on demand.
  const initial = new Set();
  const walk = (c) => {
    if (initial.has(c.fileName)) return;
    initial.add(c.fileName);
    for (const i of c.imports) if (byName.has(i)) walk(byName.get(i));
  };
  walk(chunks.find((c) => c.isEntry));
  const join = (list) => list.map((c) => c.code).join('\n');
  const entry = join(chunks.filter((c) => initial.has(c.fileName)));
  const lazy = join(chunks.filter((c) => !initial.has(c.fileName)));
  const r = { initialMin: kb(entry.length), initialGzip: kb(gzipSync(entry).length), onDemandGzip: lazy ? kb(gzipSync(lazy).length) : 0 };
  out[e.id] = { initialMin: r.initialMin.toFixed(1), initialGzip: r.initialGzip.toFixed(1), onDemandGzip: r.onDemandGzip ? r.onDemandGzip.toFixed(1) : '0' };
  const cssText = [...css.keys()]
    .sort()
    .map((k) => css.get(k))
    .join('\n');
  if (cssText) out[e.id].cssGzip = kb(gzipSync(cssText).length).toFixed(1);
  results.push({
    id: e.id,
    group: e.group,
    label: e.label,
    description: e.description,
    minKB: r.initialMin,
    gzipKB: r.initialGzip,
    onDemandGzipKB: r.onDemandGzip,
    ...(cssText ? { cssGzipKB: kb(gzipSync(cssText).length) } : {}),
    includes: e.includes,
    excludes: e.excludes,
  });
}
console.log(JSON.stringify(out));

if (jsonPath) {
  const require = createRequire(import.meta.url);
  // Some packages hide package.json behind their exports map: walk up from the resolved entry instead.
  const pkgVersion = (pkg) => {
    let dir;
    try {
      dir = dirname(require.resolve(pkg));
    } catch {
      return null; // not installed: the report still gets written
    }
    for (let i = 0; i < 6; i++, dir = dirname(dir)) {
      try {
        const p = JSON.parse(readFileSync(resolve(dir, 'package.json'), 'utf8'));
        if (p.name === pkg) return p.version;
      } catch {
        /* keep walking */
      }
    }
    return null;
  };
  const target = resolve(process.cwd(), jsonPath);
  // Measuring only some entries updates those in the existing report and keeps the rest.
  let entries = results;
  if (only.length) {
    try {
      const prev = JSON.parse(readFileSync(target, 'utf8')).entries ?? [];
      const fresh = new Map(results.map((r) => [r.id, r]));
      entries = [...prev.map((r) => fresh.get(r.id) ?? r), ...results.filter((r) => !prev.some((p) => p.id === r.id))];
    } catch {
      /* no report yet: write just these */
    }
  }
  const report = {
    measuredAt: new Date().toISOString(),
    method: 'rolldown, ESM, minified; React and react-dom external; gzip via node:zlib (default level). Initial = entry plus statically imported chunks.',
    versions: { rolldown: pkgVersion('rolldown'), d3: pkgVersion('d3'), legacy: pkgVersion('@adobe/react-spectrum-charts'), vega: pkgVersion('vega') },
    entries,
  };
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, JSON.stringify(report, null, 2) + '\n');
  console.log(`wrote ${target}`);
}
