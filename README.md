# RSC-GL Charts

GPU-native charting for the web: a WebGPU + WebGL2 engine written in TypeScript, with React bindings,
3D charts, GPU-interpolated animations, and an interactive documentation site. Every 2D chart can also
render through D3 (as SVG elements or on a 2D canvas) on machines without a GPU.

> Status: pre-release (0.x). The packages are not on npm yet; the docs site (`npm run dev`) covers every chart
> type, feature and API. Changes are tracked with changesets (`.changeset/`).

## Packages

| Package | What it is |
| --- | --- |
| `@rsc-gl/gpu` | Thin WebGPU-shaped hardware abstraction (pipelines with a shared cache, buffers, textures, render targets, compute on WebGPU). Backends are separate entry points: `@rsc-gl/gpu/webgpu`, `@rsc-gl/gpu/webgl2`. |
| `@rsc-gl/core` | Framework-agnostic engine (D3 SVG and D3 Canvas renderers at `@rsc-gl/core/d3`): scheduler + shared device with loss recovery, layout, scales (time zones, broken axes), GPU marks (rect, point, arc, line, area, mesh) with pattern fills, series registry, plugins, legend, tooltip, linked charts, keyboard navigation, sampling, streaming, PNG / SVG / PDF export, headless SSR, formatting, themes and a message catalog. |
| `@rsc-gl/react` | React bindings with two API layers: a composable children API (`<Chart><Bar/><Axis/><Legend/></Chart>`) and props-driven charts (`BarChart`, `LineChart`, `HeatmapChart`, `SankeyChart`, `MapChart`, …), plus `<ChartGroup>` for linked charts. |
| `@rsc-gl/3d` | 14 kinds of 3D chart: bars (box / cylinder / cone / pyramid, stacked), scatter, surfaces with contours, pies, ribbons, globes, networks, vector fields, histograms, funnels, treemaps, prism maps and trajectories, with orbit camera, touch, lighting, SDF labels and GPU picking. React bindings at `@rsc-gl/3d/react`. |
| `apps/docs` | Documentation and demo site (Vite + React): live demos with code, copy and replay, playground knobs, generated API reference, a five-way renderer switch (Auto, WebGPU, WebGL2, D3 SVG, D3 Canvas) and a rendering self-test page (`/dev/self-test`). |

## Chart types

Bar (vertical, horizontal, stacked, grouped, with error bars), line and area (stacked, streamgraph offsets, confidence
bands, typed-array columns), scatter/bubble (millions of points), pie/donut, sparkline, gauge, big number,
combo/dual axis, histogram, 2D histogram, heatmap (with GPU binning of raw points), hexbin, contour/density, violin,
ridgeline, boxplot, candlestick, range bar, Gantt, waterfall, waffle, funnel/pyramid, treemap and sunburst (with
drilldown), Sankey, chord, Venn, bullet, radar, radial bars, radial lines, calendar heatmap, parallel coordinates,
marimekko, lollipop, dumbbell, slope, force-directed graph, geographic maps, chart-type morphing, small multiples, and
14 kinds of 3D chart. Candlesticks stream in real time (`streamData`).

Interaction and annotation plugins: zoom & pan (Ctrl / ⌘ + wheel or wheel once focused, pinch, drag, keyboard,
slider with preview, range buttons), marquee selection, crosshair, linked charts (`syncId` / `<ChartGroup>`: shared
hover, zoom and brush), toolbar (downloads, print, full screen), reference lines and areas, trendlines, metric
ranges, direct labels, point callouts, scatter paths and labels, axis annotations, thumbnails and grouped axes.

Composition: hooks (`useXScale`, `useYScale`, `useDrawingArea`, …), `ChartsSvgLayer`, slots for tooltip / legend /
overlays, an action bar for selected marks, and CSV / TSV / JSON / .xlsx data export.

## Quick start (development)

```bash
npm install
npm run dev              # docs site on http://localhost:5199
npm test                 # unit tests (vitest)
npm run typecheck        # tsc -b across packages + docs
npm run lint             # oxlint
npm run test:e2e         # browser tests (Playwright, Chromium)
npm run check:packages   # build, pack, publint + attw, and a Node import smoke test
npm run gen:api          # regenerate the docs API reference from the TypeScript sources
npm run size             # bundle-size report (initial vs on-demand, gzip); npm run readme:sizes updates this file
npm run build            # API docs + all packages + docs site
```

Server-side rendering of a chart to an SVG string (or a PDF with `svgToPdf`):

```ts
import { renderToSVGString, barSeries } from '@rsc-gl/core';

const svg = renderToSVGString(
  { xAxis: [{ data: ['A', 'B', 'C'] }], series: [{ type: 'bar', data: [3, 5, 2] }] },
  { series: [barSeries], width: 480, height: 280 },
);
```

Workspace packages resolve to their TypeScript sources through the `@rsc-gl/source` export condition
(configured in `tsconfig.base.json`, Vite and Vitest); published builds use `dist`, and the condition is
removed when a package is packed.

## Highlights

- **Four renderers.** WebGPU, WebGL2, D3 SVG and D3 Canvas. The D3 renderers (`d3SvgBackend`, `d3CanvasBackend` from
  `@rsc-gl/core/d3`) draw every 2D chart with the same animations, interaction, accessibility and exports (D3 SVG draws
  axes and labels as SVG text too); 3D charts and worker rendering need a GPU and say so ("D3 does not support this").
- **Both GPU APIs from day one.** Every mark ships GLSL ES 3.00 and WGSL implementations behind one contract.
  Uniform declarations are generated from a single layout so the two languages cannot drift.
- **No context limits.** One GPU device per page. WebGPU presents to many canvases; WebGL2 renders into one
  shared context and resolves each chart's region from a multisampled framebuffer, so dashboards with dozens of
  charts just work. Pipelines are shared: a 19-chart dashboard compiles one program per mark kind.
- **Recovers from GPU loss.** A lost device is recreated with backoff; after repeated losses the page falls back to
  another renderer, and each chart reports what happened.
- **GPU animation.** Instances keep `from`/`to` state on the GPU. Transitions cost one uniform write per
  frame. Keyed enter/update/exit, per-category staggering, easing parity between CPU and GPU, interruptible
  transitions, animated axes, and shape morphing between chart types.
- **Fast pan and zoom.** During a gesture the GPU applies a view transform instead of rebuilding marks; zoom
  changes are batched to one layout per frame, and hover only redraws when something changed. Panning a 2M-point
  scatter costs about 1 ms of main-thread work per frame (see [PERF.md](PERF.md) for budgets and how to measure).
- **Large data.** Typed-array fast paths for scatter and lines (`columns`, shared x), LTTB / min-max / M4
  sampling per defined run, automatic min-max decimation on a WebGPU compute shader, GPU 2D binning, a streaming
  ring buffer for `appendData`, and off-screen charts that stop drawing until they are visible.
- **Crisp at any DPR.** Signed-distance-field shapes for rounded bars, pie/donut slices, symbols, round-joined
  lines, and SDF glyph text in 3D. Charts re-render when the pixel ratio changes.
- **Vector output.** `getSvg()` and `renderToSVGString` produce real SVG elements for every mark and label;
  `toPDF()` and `exportPdf` write vector PDF pages directly (dashboards paginate without splitting a chart).
- **Tree-shakeable.** Series types are registry entries, components are side-effect free, and optional plugins and
  3D layouts load on demand. <!-- sizes:start -->A bar-chart app ships 121.8 KB gzip up front, a line chart 136.8 KB and every 2D chart 290.1 KB (`npm run size`; measured 2026-12-04). Adding both D3 renderers to the bar chart costs about 6 KB more (128.0 KB): `@rsc-gl/react` always bundles its default WebGPU and WebGL2 backends, while `@rsc-gl/core` ships only the renderers you register. A 3D bar chart starts at 87.0 KB.<!-- sizes:end -->
- **Off the main thread.** `startChartWorker` / `WorkerChart` render a whole chart in a Web Worker on an
  OffscreenCanvas; `renderToSVGString` + `hydrateChart` give server-rendered charts that take over without a flash
  or a layout shift.
- **Accessible.** HTML legend and tooltip, keyboard navigation with live announcements, generated descriptions,
  touch, forced-colors and reduced-motion support, contrast-checked theme colours, the colour-blind-safe
  `okabeIto` palette, pattern fills (`patterns: 'auto'`), RTL layouts and a message catalog for localizing UI text.
- **Secure by default.** No inline `style` attributes in generated HTML, a `nonce` option for style elements, and
  CSV formula escaping. See the Browser support & CSP guide in the docs.

## Known limits

- WebGPU is not covered by the browser tests: headless Chromium has no WebGPU adapter, so browser tests cover WebGL2 and the D3
  renderers, and WebGPU-only paths (compute decimation and binning) are covered by unit tests against fake devices.
- Performance numbers in PERF.md were measured headless on a software rasterizer; they bound main-thread work, not
  frame presentation on real GPUs.
- Pattern fills are not drawn on funnel charts; the worker chart's canvas legend draws plain swatches.
- Broken axes skip the GPU zoom preview (each zoom frame lays out fully).
- PDF text uses the built-in Helvetica (WinAnsi); characters outside it print as `?`.

## License

[Apache-2.0](LICENSE)
