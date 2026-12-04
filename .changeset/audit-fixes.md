---
'@rsc-gl/gpu': minor
'@rsc-gl/core': minor
'@rsc-gl/react': minor
'@rsc-gl/3d': minor
---

Audit fixes and publishing readiness.

**Fixes**

- Rendering, animation, scales, time ticks, formatting, data export and the data pipeline: the
  correctness bugs found in the 2026-12-04 audit are fixed, each with a test. Trendlines on category axes
  start at index 1 for log and power fits and draw smooth curves between categories.
- GPU device loss is recovered with backoff and a retry cap; after three losses the chart switches
  renderer (falling back to D3), each chart recovers on its own, and a message is shown if it cannot.
  Losing a device no longer causes unhandled promise rejections.
- Calls on a chart after `destroy()` are no-ops.
- Decimation in a worker falls back to the main thread when the worker cannot start.

**Behaviour changes**

- Log axes ignore zero and negative values when sizing the domain: mixed `[0, 10, 1000]` now starts at 10.
- CSV and TSV export prefixes text cells that start with `=`, `+`, `-` or `@` with `'` so spreadsheets do
  not run them as formulas. `escapeFormulas: false` turns this off.
- Hour, minute and second ticks align to clock multiples, so a 5-hour step leaves a short gap at midnight.
- Wheel zoom (2D and 3D): a plain wheel over a chart scrolls the page unless the chart has focus (clicked or
  tabbed to); Ctrl / ⌘ + wheel or a trackpad pinch zooms, and a short hint says so. `zoom: { wheel: 'always' }`
  on an axis (2D) or `wheelZoom: 'always'` (3D) restores zoom on every wheel. Two-finger pinch zooms on touch.
- A click after a drag, pinch or cancelled touch no longer counts as an item click.
- Turning off toolbar, zoom, marquee or annotations in the options (or removing a plugin from the `plugins`
  prop) now removes that plugin from a live chart; `Chart.removePlugin(name)` is new.
- Hidden legend entries keep readable text (disabled colour with a strike-through); only the swatch fades.
- The toolbar and table button sit in one control strip and no longer overlap on narrow charts.
- Built-in HTML (legend, tooltip, toolbar) carries no inline `style` attributes; style elements accept a
  `nonce`, so a strict Content Security Policy works.

**Packaging**

- Published packages contain only `dist`, `README.md` and `LICENSE` (Apache-2.0); tests and sources are
  no longer shipped, and the workspace-only `@rsc-gl/source` export condition is removed on pack.
- Built files use explicit `.js` import specifiers, so the packages import in plain Node ESM and
  type-check under `moduleResolution: node16`.
- `@rsc-gl/react` exports `.`, `./equal` and `./lazy-plugins` explicitly instead of a `./*` wildcard.
- `@rsc-gl/3d` no longer depends on `@rsc-gl/react`: it and `react` are optional peer dependencies, needed
  only for `@rsc-gl/3d/react`.
