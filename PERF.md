# Performance budgets

Interaction budgets for RSC-GL charts, how to measure them, and the latest numbers.

## Budgets (real hardware, discrete or integrated GPU, Chromium)

| Interaction | Budget (main thread) |
| --- | --- |
| Pan / wheel zoom of a 2M-point scatter, per frame | < 4 ms |
| `pointermove` over a 1M-point scatter, hovered item unchanged | < 1 ms |
| Off-screen charts | no frames, no animation |

## How the budgets are met

- **Zoom batching.** `setZoom` records the window and asks for a frame; the frame applies every change made
  since the last one at once (one layout or view update, one `onZoomChange` / `zoom` event). `getZoom` sees new
  windows at once; `flushZoom()` applies them immediately.
- **GPU view transform.** During a zoom or pan gesture the marks keep their layout: every 2D mark shader takes a
  `view` uniform (`vec4`: x scale, y scale, x offset, y offset in plot pixels) applied before the pixel-to-clip
  step, so the GPU moves the points while only the axes are rebuilt (`rezoomAxis`, no data scan). Sizes and
  stroke widths stay in pixels; the plot clips by scissor. A full layout runs 150 ms after the last change
  (`settleZoom()`, also called by the zoom plugin when a drag or pinch ends) and at least every 250 ms during a
  long gesture. The D3 renderers lay out every frame as before.
- **Caches.** Normalized series are reused while the data, options and hidden series are unchanged (a zoom or a
  resize does not normalize again); `setOptions`, `appendData`, `streamData`, `refresh` and `registerSeries`
  invalidate them. The unzoomed axis domains are cached per series set and size.
- **Typed-array scatter.** `positions` go straight from the input into the instance buffer through the axes'
  affine form (linear, time and log axes), with no per-point objects. A layout that only changed the axis windows
  keeps the GPU buffer and sets a view transform instead (rebuilt beyond 256x zoom for float precision). Hit
  testing uses a grid index over the typed arrays, built on the first hover after a layout; the data extent
  is computed once per series.
- **Hover.** The plot's screen box is cached (cleared on resize, scroll and pointer entry); the tooltip is rewritten
  and measured only when its content changes; a frame is requested only when the highlighted item or the axis
  highlight changed; axis label and annotation hit tests reuse measured widths and boxes.
- **Off-screen charts.** An IntersectionObserver stops frames for charts out of view (their first frame still
  draws, so the canvas, hydration and the `render` event work); exports render on demand. With
  `animateWhenVisible` (default true) a chart created off screen plays its entrance when first seen.

## Measuring

- **Docs benchmark page** (`/benchmark`): frame times and memory for the large scenarios on each renderer.
- **Playwright spec** `e2e/p4-perf.spec.ts`: opens `/charts/scatter?backend=webgl2`, pans the 2M-point
  scatter for 30 frames with one `setZoom` per frame, and times each frame's main-thread work (the `setZoom` call
  plus the chart's `renderFrame`); then 60 `pointermove`s over the 1M-point scatter with the hovered item
  unchanged. Run `npx playwright test e2e/p4-perf.spec.ts`; the numbers are printed (`[p4] ...`) and attached
  to the test. `P4_FRAMES=n` changes the number of pan frames.
- **Performance marks.** With `globalThis.__rglPerf = true` the chart records `performance.measure` entries
  `rgl:frame` (a frame), `rgl:zoom` (applying zoom changes) and `rgl:pointer` (a hover), visible in the
  browser's performance panel.

Headless Chromium draws WebGL2 with SwiftShader, a CPU rasterizer: its numbers are indicative only (the GPU work
runs on the CPU, and timers are coarse). The spec's thresholds are loose for that reason.

## Numbers

Measured on a Windows 11 desktop (several other test runs in parallel), headless Chromium (Playwright), WebGL2 on
SwiftShader, `/charts/scatter`.

| Measurement | Before | After |
| --- | --- | --- |
| Pan 2M-point scatter: chart main-thread work per frame (median / p90 / max) | ~266 ms (one full layout per `setZoom`) | 1.0 / 1.4 / 1.7 ms |
| Applying one frame's zoom changes (`rgl:zoom`, median) | - | 0.4 ms |
| `pointermove` 1M-point scatter, same item (median / p90 / max) | 1.1 / 1.9 / 2.3 ms | 0.9 / 1.2 / 1.5 ms |

The pan numbers leave out presenting the frame: on SwiftShader that waits for the CPU rasterizer to draw the
2M points (about 25 s per frame on this machine, 0.7 s for 100k points), which is GPU work on real hardware.
Because those frames are so slow, nearly every pan frame in this run took the "full layout" path (a preview older than
250 ms is replaced by a layout); that path is also about 1 ms now, since a zoom-only layout reuses the normalized
series, the cached data extent and the scatter's GPU buffer. The hover number includes the browser's event
dispatch; the chart's own share is well under it.
