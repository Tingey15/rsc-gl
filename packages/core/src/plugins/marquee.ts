import type { GpuDevice, RenderPass } from '@rsc-gl/gpu';
import type { Chart } from '../chart/chart';
import type { ChartPlugin, PlotPoint } from '../chart/plugin';
import { fitText } from '../components/fit-text';
import { injectCss } from '../components/styles';
import { messagesOf } from '../i18n/messages';
import type { LayoutContext, ResolvedAxis as AxisLayout, ResolvedSeries, SeriesPoint } from '../series/types';
import type { FrameState } from '../marks/instance-mark';
import { RectMark } from '../marks/rect-mark';
import { formatSeriesValue } from '../series/format-value';
import { isOrdinal, type DomainValue } from '../scales/scales';
import { readableTextOn, resolveColor, rgbaToCss, withAlpha } from '../theme/colors';
import type { ColorInput, Datum } from '../types';

export interface MarqueeSelection {
  /** Selected x range (numbers for continuous axes, categories for ordinal axes). */
  x: [DomainValue, DomainValue];
  /** Selected y range ('y' and 'xy' modes, or a category range on ordinal y axes). */
  y?: [DomainValue, DomainValue];
  /** Items inside the selection. */
  items: { seriesId: string; dataIndex: number; datum?: Datum; x?: DomainValue; y?: number | null }[];
}

/** Live marquee state: pixel positions (plot coordinates) and the selection they cover. */
export interface MarqueeState {
  start: PlotPoint;
  current: PlotPoint;
  /** True while dragging; false for a selection kept after release. */
  active: boolean;
  selection: MarqueeSelection | null;
  /** Change across the selection, per series (when `compare` is on). */
  comparison?: MarqueeComparison | null;
}

/** Change of one series across a marquee selection. */
export interface MarqueeSeriesChange {
  seriesId: string;
  label: string;
  /** CSS color of the series. */
  color: string;
  /** The compared points: first and last in the selection ('ends'), or lowest and highest ('extremes'). */
  from: { x: DomainValue; y: number; dataIndex: number };
  to: { x: DomainValue; y: number; dataIndex: number };
  /** `to.y - from.y`. */
  change: number;
  /** Change relative to `from.y` (0.05 = 5%); null when `from.y` is 0. */
  percent: number | null;
  direction: 'up' | 'down' | 'flat';
  /** Whether the change is good news (an increase, or a decrease with `invert`). Null when flat. */
  favorable: boolean | null;
  /** Statistics over every point in the selection. */
  min: number;
  max: number;
  mean: number;
  count: number;
  /** Formatted pieces, as the badge shows them. */
  text: { from: string; to: string; change: string; percent: string; fromX: string; toX: string; min: string; max: string; mean: string };
}

/** What a marquee selection changed: one entry per compared series, and a sentence for screen readers. */
export interface MarqueeComparison {
  /** Selected x range (as in the selection). */
  x: [DomainValue, DomainValue];
  /** First and last selected point across the compared series, formatted (the badge header). */
  span: { from: string; to: string };
  series: MarqueeSeriesChange[];
  /** "Jan 5 to Feb 3. Market value up 7.7 (+6.85%), from 112.4 to 120.1." */
  text: string;
}

export interface MarqueeCompareOptions {
  /** Ids of the series to compare. Default: every visible series with at least two points in the selection. */
  series?: string[];
  /**
   * Compare the first and last point in the selection (default), or its lowest and highest point, in time order
   * (on ties, the first lowest and the first highest).
   */
  between?: 'ends' | 'extremes';
  /** Rows in the badge (more series are still reported by `onCompare`; rows that don't fit the plot's height are summarized). Default 4. */
  maxSeries?: number;
  /** Colors for good news, bad news and no change. Default: a green and a red with readable contrast in light and dark themes. */
  upColor?: ColorInput;
  downColor?: ColorInput;
  flatColor?: ColorInput;
  /** A decrease is good news (costs, latency): swaps the up and down colors. `true` for every series, or the ids of the series it applies to. Default false. */
  invert?: boolean | string[];
  /** Show the % change. Default true. */
  percent?: boolean;
  /** Add the lowest, highest and average value over the selection. Default false. */
  stats?: boolean;
  /** Mark the compared points and join them with a dashed line. Default true. */
  markers?: boolean;
  /** Where the badge sits in the plot. Default 'top'. */
  position?: 'top' | 'bottom';
  /** Formats values and changes (default: the series' tooltip format). */
  format?: (value: number, seriesId: string) => string;
  /** Announce the result to screen readers when a drag ends. Default true. */
  announce?: boolean;
}

export interface MarqueeOptions {
  /** Default true when options are given. */
  enabled?: boolean;
  /** What a finished drag does: zoom into it (default), keep it as a selection, or nothing. */
  action?: 'zoom' | 'select' | 'none';
  /** 'x' selects a horizontal range, 'y' a vertical one, 'xy' a rectangle. Default: 'xy' for scatter, 'y' for horizontal bars, else 'x'. */
  mode?: 'x' | 'y' | 'xy';
  /** Require Shift while dragging. Default 'none' (Shift+drag then pans a zoomed chart). */
  modifier?: 'none' | 'shift';
  /** Keep the selection after release ('select' action). Default true. */
  persist?: boolean;
  /** Draw the selection rectangle and its edge labels. Default true. A `compare` badge still shows when this is false. */
  overlay?: boolean;
  /** Value badges at the selection edges. Default true, or false when `compare` is on. */
  labels?: boolean;
  /** Hide tooltips while dragging. Default true. */
  preventTooltip?: boolean;
  /** Clear hover highlight while dragging. Default true. */
  preventHighlight?: boolean;
  /** Smallest drag (px) that counts as a selection. Default 6. */
  minSize?: number;
  /** A "Reset zoom" chip while zoomed by the marquee. Default true. */
  resetButton?: boolean;
  /**
   * Called on every change (start, move, release, clear). With this callback (or a `marquee` chart
   * listener, or `compare`) the selection is computed on every move; without, only on release.
   */
  onMarquee?: (state: MarqueeState | null) => void;
  /** Called when a drag finishes, with the selection (null when cleared). */
  onMarqueeEnd?: (selection: MarqueeSelection | null) => void;
  /**
   * Ready-made comparison: a badge with the values at both ends of the selection, the change and the % change
   * (green up, red down), markers on the compared points, and a screen-reader announcement. Edge badges
   * (`labels`) default to off when it is on.
   */
  compare?: boolean | MarqueeCompareOptions;
  /** Called with the comparison whenever it changes (null when cleared). Requires `compare`. */
  onCompare?: (comparison: MarqueeComparison | null) => void;
}

export interface MarqueePluginOptions extends MarqueeOptions {
  /** @deprecated use `action: 'zoom'`. */
  zoomOnRelease?: boolean;
  /** Reads options that may change after the plugin is created (hosts that re-render, e.g. React). */
  current?: () => MarqueeOptions | undefined;
}

/**
 * Maps a series' points to plot pixels (category center on band axes; the top of a stacked segment). Axes are
 * looked up once per series; null when the series has no axes.
 */
function projector(ctx: LayoutContext, s: ResolvedSeries): ((p: SeriesPoint) => { x: number; y: number } | null) | null {
  const sx = ctx.xAxis(s.xAxisId);
  const sy = ctx.yAxis(s.yAxisId);
  if (!sx || !sy) return null;
  const horizontal = (s.options as { layout?: string }).layout === 'horizontal';
  const cat = horizontal ? sy : sx;
  const val = horizontal ? sx : sy;
  const half = cat.scale.bandwidth() / 2;
  return (p) => {
    if (p.y === null || p.y === undefined) return null;
    const c = cat.scale.map(p.x) + half;
    const v = val.scale.map(p.y1 ?? p.y);
    const out = horizontal ? { x: v, y: c } : { x: c, y: v };
    return Number.isFinite(out.x) && Number.isFinite(out.y) ? out : null;
  };
}

/**
 * The change across a selection for each series: values at its ends (or its extremes), the difference, the
 * % change and simple statistics. Used by the marquee's `compare` badge; call it yourself for custom overlays.
 */
export function compareSelection(chart: Chart, selection: MarqueeSelection | null, options: MarqueeCompareOptions = {}): MarqueeComparison | null {
  const ctx = chart.layoutContext;
  if (!selection || !ctx) return null;
  const f = ctx.formatter;
  const bySeries = new Map<string, { s: ResolvedSeries; pts: SeriesPoint[] }>();
  const series = new Map(chart.resolvedSeries.map((s) => [s.id, s]));
  for (const it of selection.items) {
    if (options.series && !options.series.includes(it.seriesId)) continue;
    const s = series.get(it.seriesId);
    if (!s || s.hidden) continue;
    const p = pointAt(s, it.dataIndex);
    if (!p || p.y === null || !Number.isFinite(p.y)) continue;
    let e = bySeries.get(s.id);
    if (!e) bySeries.set(s.id, (e = { s, pts: [] }));
    e.pts.push(p);
  }
  const fmtX = (s: ResolvedSeries, x: DomainValue) => {
    const a = categoryAxis(ctx, s);
    return a ? a.format(x, 'tooltip') : String(x);
  };
  const out: MarqueeSeriesChange[] = [];
  /** Earliest and latest selected point over all compared series (the header's range). */
  let spanFrom: { order: number; text: string } | null = null;
  let spanTo: { order: number; text: string } | null = null;
  for (const { s, pts } of bySeries.values()) {
    if (pts.length < 2) continue;
    // Points in x order (category order on band axes: where the axis puts them, not the row order). Line, area
    // and bar points usually arrive sorted already.
    const axis = categoryAxis(ctx, s);
    const ordinal = isOrdinal(axis?.scaleType ?? 'linear');
    const orderOf = (p: SeriesPoint) => {
      if (!ordinal || !axis) return Number(p.x);
      const at = axis.scale.map(p.x);
      return Number.isFinite(at) ? at : p.index;
    };
    const before = (a: SeriesPoint, b: SeriesPoint) => orderOf(a) - orderOf(b) || a.index - b.index;
    let inOrder = true;
    for (let i = 1; i < pts.length && inOrder; i++) inOrder = before(pts[i - 1], pts[i]) <= 0;
    const sorted = inOrder ? pts : [...pts].sort(before);
    let a = sorted[0];
    let b = sorted[sorted.length - 1];
    const first = sorted[0];
    const last = sorted[sorted.length - 1];
    if (!spanFrom || orderOf(first) < spanFrom.order) spanFrom = { order: orderOf(first), text: fmtX(s, first.x) };
    if (!spanTo || orderOf(last) > spanTo.order) spanTo = { order: orderOf(last), text: fmtX(s, last.x) };
    let min = Infinity;
    let max = -Infinity;
    let sum = 0;
    for (const p of sorted) {
      const v = p.y as number;
      sum += v;
      if (v < min) min = v;
      if (v > max) max = v;
    }
    if (options.between === 'extremes') {
      const lo = sorted.find((p) => p.y === min)!;
      const hi = sorted.find((p) => p.y === max)!;
      // In time order: a fall is reported as a fall.
      [a, b] = sorted.indexOf(lo) <= sorted.indexOf(hi) ? [lo, hi] : [hi, lo];
    }
    const ya = a.y as number;
    const yb = b.y as number;
    const change = yb - ya;
    const percent = ya !== 0 ? change / Math.abs(ya) : null;
    const direction = Math.abs(change) < 1e-12 ? 'flat' : change > 0 ? 'up' : 'down';
    const inverted = Array.isArray(options.invert) ? options.invert.includes(s.id) : !!options.invert;
    const favorable = direction === 'flat' ? null : (direction === 'up') !== inverted;
    const fmt = (v: number, i?: number) => (options.format ? options.format(v, s.id) : formatSeriesValue(s, v, f, 'tooltip', i) || f.number(v));
    const pctText = percent === null ? '' : `${percent > 0 ? '+' : percent < 0 ? '−' : ''}${f.number(Math.abs(percent), Math.abs(percent) < 0.1 ? '.2%' : '.1%')}`;
    out.push({
      seriesId: s.id,
      label: s.label,
      color: s.colorCss,
      from: { x: a.x, y: ya, dataIndex: a.index },
      to: { x: b.x, y: yb, dataIndex: b.index },
      change,
      percent,
      direction,
      favorable,
      min,
      max,
      mean: sum / sorted.length,
      count: sorted.length,
      text: {
        from: fmt(ya, a.index),
        to: fmt(yb, b.index),
        change: `${change > 0 ? '+' : change < 0 ? '−' : ''}${fmt(Math.abs(change))}`,
        percent: pctText,
        fromX: fmtX(s, a.x),
        toX: fmtX(s, b.x),
        min: fmt(min),
        max: fmt(max),
        mean: fmt(sum / sorted.length),
      },
    });
  }
  if (!out.length || !spanFrom || !spanTo) return null;
  const extremes = options.between === 'extremes';
  const m = messagesOf(chart);
  const words = out.map((c) =>
    m.comparisonSeries({
      series: c.label,
      direction: c.direction,
      change: c.text.change.replace(/^[+−]/, ''),
      percent: c.text.percent,
      from: c.text.from,
      to: c.text.to,
      // Lowest and highest points fall on their own dates: name them.
      fromX: extremes ? c.text.fromX : undefined,
      toX: extremes ? c.text.toX : undefined,
    }),
  );
  const span = { from: spanFrom.text, to: spanTo.text };
  return { x: selection.x, span, series: out, text: m.comparison({ from: span.from, to: span.to, series: words }) };
}

/** Index-to-point lookup per series points array, built once (grouped data has row indexes, not array positions). */
const pointIndex = new WeakMap<SeriesPoint[], Map<number, SeriesPoint>>();

/** The point of a series with data index `i`: its array position when that matches, else a cached lookup. */
function pointAt(s: ResolvedSeries, i: number): SeriesPoint | undefined {
  const at = s.points[i];
  if (at?.index === i) return at;
  let m = pointIndex.get(s.points);
  if (!m) pointIndex.set(s.points, (m = new Map(s.points.map((q) => [q.index, q]))));
  return m.get(i);
}

/** The axis that positions a series' categories or x values (the y axis for horizontal bars). */
function categoryAxis(ctx: LayoutContext, s: ResolvedSeries): AxisLayout | undefined {
  return (s.options as { layout?: string }).layout === 'horizontal' ? ctx.yAxis(s.yAxisId) : ctx.xAxis(s.xAxisId);
}

/** Default good / bad colors: readable as 15px text on the badge (4.5:1) in both themes. */
const GOOD = { light: '#15803d', dark: '#4ade80' };
const BAD = { light: '#c62839', dark: '#f87171' };

const MARQUEE_CSS = `.rgl-marquee-reset{position:absolute;z-index:4;all:unset;position:absolute;cursor:pointer;font:600 11px var(--rgl-font);padding:3px 9px;border-radius:999px;background:var(--rgl-tooltip-bg);color:var(--rgl-text);border:1px solid var(--rgl-tooltip-border);box-shadow:0 2px 8px rgba(0,0,0,.12)}
.rgl-marquee-reset:hover{background:var(--rgl-hover)}.rgl-marquee-reset:focus-visible{outline:2px solid var(--rgl-focus)}
@media (forced-colors: active){.rgl-marquee-reset{border:1px solid ButtonText}}`;

/** Adds the reset chip's styles to the chart's document or shadow root (once per root). */
function injectMarqueeStyles(chart: Chart): void {
  injectCss(chart.root, 'marquee', MARQUEE_CSS, chart.getOptions().nonce);
}

/**
 * Drag to select a range or rectangle. By default the chart zooms into the
 * selection (continuous and category axes); double-click, Esc or the reset
 * chip return to the full view. With `action: 'select'` the selection stays
 * and reports the items it covers.
 */
/** The marquee plugin, with a method that drops its selection. */
export interface MarqueePlugin extends ChartPlugin {
  /** Clears the kept selection (and the chart's brush in its linked group); true when there was one. Same as `chart.clearMarquee()`. */
  clearMarquee(): boolean;
}

export function marqueePlugin(options: MarqueePluginOptions = {}): MarqueePlugin {
  let chart: Chart | null = null;
  let start: PlotPoint | null = null;
  let current: PlotPoint | null = null;
  let active = false;
  let mark: RectMark | null = null;
  let device: GpuDevice | null = null;
  let resetEl: HTMLButtonElement | null = null;
  /** Axes this marquee zoomed (so reset only undoes its own zoom). */
  const zoomed = new Set<string>();
  const action = options.action ?? 'zoom';
  const minSize = options.minSize ?? 6;
  /** Comparison of the current selection (recomputed when the selection or the data changes). */
  let comparison: MarqueeComparison | null = null;
  /**
   * Options that may change after creation. With a `current` reader its answer is the whole truth (no falling
   * back to the values at creation, so a prop that drops `compare` or `onCompare` really turns it off).
   */
  const live = (): MarqueeOptions => (options.current ? (options.current() ?? {}) : options);
  const compareOpts = (): MarqueeCompareOptions | null => {
    const c = live().compare;
    return c ? (c === true ? {} : c) : null;
  };
  const showLabels = () => live().labels ?? !compareOpts();
  /** What `onCompare` last received, so it is called only when the comparison really changes. */
  let reported = '';
  const signature = (c: MarqueeComparison | null) => (c ? `${c.text}|${c.series.map((s) => `${s.seriesId}:${s.favorable}`).join(',')}` : '');
  const reportCompare = (c: MarqueeComparison | null) => {
    const sig = signature(c);
    if (sig === reported) return;
    reported = sig;
    live().onCompare?.(c);
  };

  const modeOf = (): 'x' | 'y' | 'xy' => {
    if (options.mode) return options.mode;
    const series = chart?.resolvedSeries.filter((s) => !s.hidden) ?? [];
    if (series.length && series.every((s) => s.type === 'scatter')) return 'xy';
    if (series.some((s) => s.type === 'bar' && (s.options as { layout?: string }).layout === 'horizontal')) return 'y';
    return 'x';
  };

  const rect = () => {
    const ctx = chart?.layoutContext;
    if (!ctx || !start || !current) return null;
    const p = ctx.plot;
    const mode = modeOf();
    const cx = Math.max(p.x, Math.min(p.x + p.width, current.x));
    const cy = Math.max(p.y, Math.min(p.y + p.height, current.y));
    const x0 = mode === 'y' ? p.x : Math.min(start.x, cx);
    const x1 = mode === 'y' ? p.x + p.width : Math.max(start.x, cx);
    const y0 = mode === 'x' ? p.y : Math.min(start.y, cy);
    const y1 = mode === 'x' ? p.y + p.height : Math.max(start.y, cy);
    return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
  };

  const big = (r: { width: number; height: number }) => {
    const mode = modeOf();
    return (mode === 'y' || r.width >= minSize) && (mode === 'x' || r.height >= minSize);
  };

  /** Category / value range an axis covers between two pixels. */
  const rangeOn = (a: AxisLayout, p0: number, p1: number): [DomainValue, DomainValue] | null => {
    if (isOrdinal(a.scaleType)) {
      const dom = a.scale.domain();
      const half = a.scale.bandwidth() / 2;
      const inside = dom.filter((v) => {
        const c = a.scale.map(v) + half;
        return c >= Math.min(p0, p1) && c <= Math.max(p0, p1);
      });
      return inside.length ? [inside[0], inside[inside.length - 1]] : null;
    }
    const v0 = Number(a.scale.invert(p0));
    const v1 = Number(a.scale.invert(p1));
    return [Math.min(v0, v1), Math.max(v0, v1)];
  };

  const select = (): MarqueeSelection | null => {
    const r = rect();
    const ctx = chart?.layoutContext;
    if (!r || !ctx || !big(r)) return null;
    const xa = ctx.xAxis();
    const ya = ctx.yAxis();
    if (!xa || !ya) return null;
    const mode = modeOf();
    const items: MarqueeSelection['items'] = [];
    for (const s of chart!.resolvedSeries) {
      if (s.hidden) continue;
      const toPx = projector(ctx, s);
      if (!toPx) continue;
      // Typed-array scatter series keep their points in interleaved [x0, y0, x1, y1, …] positions (no
      // `points`): mapped as the scatter renderer maps them, straight through the series' axes.
      const pos = (s.options as { positions?: Float32Array | Float64Array }).positions;
      if (pos) {
        const sx = ctx.xAxis(s.xAxisId)!.scale;
        const sy = ctx.yAxis(s.yAxisId)!.scale;
        const x0 = r.x;
        const x1 = r.x + r.width;
        const y0 = r.y;
        const y1 = r.y + r.height;
        for (let i = 0; i + 1 < pos.length; i += 2) {
          const px = sx.map(pos[i]);
          if (!(px >= x0 && px <= x1)) continue;
          const py = sy.map(pos[i + 1]);
          if (py >= y0 && py <= y1) items.push({ seriesId: s.id, dataIndex: i >> 1, x: pos[i], y: pos[i + 1] });
        }
        continue;
      }
      for (const p of s.points) {
        const q = toPx(p);
        if (q && q.x >= r.x && q.x <= r.x + r.width && q.y >= r.y && q.y <= r.y + r.height) items.push({ seriesId: s.id, dataIndex: p.index, datum: p.datum, x: p.x, y: p.y });
      }
    }
    const xr = mode === 'y' ? (rangeOn(xa, ctx.plot.x, ctx.plot.x + ctx.plot.width) ?? [xa.scale.domain()[0], xa.scale.domain()[0]]) : rangeOn(xa, r.x, r.x + r.width);
    const yr = mode === 'x' ? undefined : (rangeOn(ya, r.y + r.height, r.y) ?? undefined);
    if (!xr) return null;
    return { x: xr, y: yr, items };
  };

  /** Current state; `known` reuses a selection and comparison computed by the caller. */
  const state = (known?: { selection: MarqueeSelection | null; comparison: MarqueeComparison | null }): MarqueeState | null => {
    if (!start || !current) {
      comparison = null;
      return null;
    }
    const selection = known ? known.selection : select();
    const co = compareOpts();
    comparison = known ? known.comparison : co && chart ? compareSelection(chart, selection, co) : null;
    return { start, current, active, selection, comparison };
  };
  /**
   * True when something follows the drag live: an `onMarquee` callback, `chart.on('marquee')` listeners,
   * or the compare badge (it shows the comparison while dragging).
   */
  const watched = (): boolean => {
    if (options.onMarquee || compareOpts()) return true;
    if (!chart) return false;
    // Linked charts show the brush while it is dragged.
    if (chart.syncGroup && chart.getOptions().syncSelection !== false) return true;
    // Stand-in hosts (tests, custom renderers) may not have listeners at all.
    return chart.hasListeners?.('marquee') ?? false;
  };
  /** Tells listeners. `final` is what `onCompare` gets when the selection is gone (the zoom action's last result). */
  const notify = (known?: Parameters<typeof state>[0], final?: MarqueeComparison | null) => {
    const s = state(known);
    options.onMarquee?.(s);
    reportCompare(s ? comparison : (final ?? null));
    chart?.emit('marquee', s);
  };

  const clear = () => {
    const had = !!start;
    start = null;
    current = null;
    active = false;
    if (had) {
      notify();
      chart?.invalidate();
    }
    return had;
  };

  /** Zooms the selected axes into the selection. */
  const zoomInto = (sel: MarqueeSelection) => {
    const c = chart!;
    const ctx = c.layoutContext!;
    const mode = modeOf();
    const apply = (a: AxisLayout | undefined, range: [DomainValue, DomainValue] | undefined) => {
      if (!a || !range) return;
      // Mark first: setZoom re-runs layout, which shows the reset chip for marked axes.
      zoomed.add(a.id);
      if (isOrdinal(a.scaleType)) {
        // Category axes zoom by index range into the full category list.
        const dom = a.scale.domain().map(String);
        const offset = Math.round(c.getZoom(a.id)?.[0] ?? 0);
        const i0 = dom.indexOf(String(range[0]));
        const i1 = dom.indexOf(String(range[1]));
        if (i0 < 0 || i1 < 0 || (i0 === 0 && i1 === dom.length - 1)) {
          if (!c.getZoom(a.id)) zoomed.delete(a.id);
          return;
        }
        c.setZoom(a.id, [offset + Math.min(i0, i1), offset + Math.max(i0, i1)], true);
      } else c.setZoom(a.id, [Number(range[0]), Number(range[1])], true);
    };
    if (mode !== 'y') apply(ctx.xAxis(), sel.x);
    if (mode !== 'x') apply(ctx.yAxis(), sel.y);
  };

  const resetZoom = () => {
    if (!zoomed.size || !chart) return false;
    for (const id of zoomed) chart.setZoom(id, null, true);
    zoomed.clear();
    // The comparison described the zoomed range, which is gone.
    reportCompare(null);
    return true;
  };

  const syncReset = () => {
    if (!chart || action !== 'zoom') return;
    const show = [...zoomed].some((id) => chart!.getZoom(id));
    if (!show) {
      resetEl?.remove();
      resetEl = null;
      // Zoom cleared elsewhere (a double-click handled by another plugin, the toolbar, setZoom(id, null)): the
      // comparison described the zoomed range, which is gone.
      if (zoomed.size) {
        zoomed.clear();
        reportCompare(null);
      }
      return;
    }
    if (options.resetButton === false) return;
    if (!resetEl) {
      injectMarqueeStyles(chart);
      resetEl = document.createElement('button');
      resetEl.type = 'button';
      resetEl.className = 'rgl-marquee-reset';
      resetEl.textContent = messagesOf(chart).resetZoom;
      for (const t of ['pointerdown', 'pointermove', 'dblclick'] as const) resetEl.addEventListener(t, (e) => e.stopPropagation());
      resetEl.addEventListener('click', (e) => {
        e.stopPropagation();
        resetZoom();
      });
      chart.plotEl.appendChild(resetEl);
    }
    const p = chart.layoutContext?.plot;
    if (resetEl.textContent !== messagesOf(chart).resetZoom) resetEl.textContent = messagesOf(chart).resetZoom;
    if (p) {
      resetEl.style.left = `${p.x + 8}px`;
      resetEl.style.top = `${p.y + 8}px`;
    }
  };

  /** The compare badge (values at both ends, change, % change) and markers on the compared points. */
  const drawComparison = (g: CanvasRenderingContext2D, co: MarqueeCompareOptions, cmp: MarqueeComparison) => {
    const c = chart!;
    const ctx = c.layoutContext;
    const r = rect();
    if (!ctx || !r) return;
    const theme = c.chartTheme;
    const scheme = theme.scheme;
    const msg = messagesOf(c);
    const css = (v: ColorInput | undefined, fallback: string) => rgbaToCss(resolveColor(v ?? fallback, scheme));
    const good = css(co.upColor, GOOD[scheme]);
    const bad = css(co.downColor, BAD[scheme]);
    const flat = co.flatColor ? css(co.flatColor, theme.mutedTextColor) : theme.mutedTextColor;
    const colorOf = (s: MarqueeSeriesChange) => (s.favorable === null ? flat : s.favorable ? good : bad);
    const p = ctx.plot;
    const fs = theme.fontSize;
    const font = (w: number, size: number) => `${w} ${size}px ${theme.fontFamily}`;
    // Badge text: a header with the x range, then per series the values, the change and optional stats.
    // Rows that would make the badge taller than the plot are summarized as "+N more".
    type Line = { parts: { text: string; color: string; font: string }[]; h: number };
    const pad = 10;
    const extremes = co.between === 'extremes';
    const rowLines = (row: MarqueeSeriesChange, many: boolean): Line[] => {
      const col = colorOf(row);
      const arrow = row.direction === 'up' ? '▲' : row.direction === 'down' ? '▼' : '■';
      const values: Line['parts'] = [];
      if (many) values.push({ text: '● ', color: row.color, font: font(700, fs) }, { text: `${row.label}  `, color: theme.tooltipText, font: font(600, fs) });
      values.push({ text: `${row.text.from} → ${row.text.to}`, color: theme.tooltipText, font: font(500, fs) });
      const out: Line[] = [{ parts: values, h: fs + 6 }];
      // Lowest and highest fall on each series' own dates.
      if (extremes) out.push({ parts: [{ text: `${row.text.fromX} → ${row.text.toX}`, color: theme.mutedTextColor, font: font(500, fs - 1) }], h: fs + 3 });
      const pct = co.percent !== false && row.text.percent ? `  (${row.text.percent})` : '';
      out.push({ parts: [{ text: `${arrow} ${row.direction === 'flat' ? msg.noChange : row.text.change}${pct}`, color: col, font: font(800, fs + 3) }], h: fs + 9 });
      if (co.stats) out.push({ parts: [{ text: msg.selectionStats({ low: row.text.min, high: row.text.max, mean: row.text.mean, count: ctx.formatter.number(row.count) }), color: theme.mutedTextColor, font: font(500, fs - 1) }], h: fs + 4 });
      return out;
    };
    const many = cmp.series.length > 1;
    const lines: Line[] = [{ parts: [{ text: `${cmp.span.from} → ${cmp.span.to}`, color: theme.mutedTextColor, font: font(600, fs - 1) }], h: fs + 4 }];
    const moreH = fs + 4;
    const room = p.height - 12 - pad * 1.4;
    const rows: MarqueeSeriesChange[] = [];
    let used = lines[0].h;
    for (const row of cmp.series.slice(0, Math.max(0, co.maxSeries ?? 4))) {
      const block = rowLines(row, many);
      const h = block.reduce((a, l) => a + l.h, 0);
      const last = rows.length + 1 === cmp.series.length;
      if (used + h + (last ? 0 : moreH) > room && rows.length) break;
      rows.push(row);
      lines.push(...block);
      used += h;
    }
    if (cmp.series.length > rows.length && rows.length) lines.push({ parts: [{ text: msg.moreSeries(ctx.formatter.number(cmp.series.length - rows.length)), color: theme.mutedTextColor, font: font(500, fs - 1) }], h: moreH });

    g.save();
    // Markers: the two compared points joined by a dashed line in the change's color.
    const marks: { x: number; y: number }[] = [];
    if (co.markers !== false && rows.length) {
      const series = new Map(c.resolvedSeries.map((s) => [s.id, s]));
      g.beginPath();
      g.rect(p.x, p.y, p.width, p.height);
      g.clip();
      for (const row of rows) {
        const s = series.get(row.seriesId);
        const toPx = s ? projector(ctx, s) : null;
        if (!s || !toPx) continue;
        const at = (i: number) => {
          const pt = pointAt(s, i);
          return pt ? toPx(pt) : null;
        };
        const a = at(row.from.dataIndex);
        const b = at(row.to.dataIndex);
        if (!a || !b) continue;
        marks.push(a, b);
        g.setLineDash([5, 4]);
        g.lineWidth = 1.5;
        g.strokeStyle = colorOf(row);
        g.beginPath();
        g.moveTo(a.x, a.y);
        g.lineTo(b.x, b.y);
        g.stroke();
        g.setLineDash([]);
        for (const q of [a, b]) {
          g.beginPath();
          g.arc(q.x, q.y, 4.5, 0, Math.PI * 2);
          g.fillStyle = row.color;
          g.fill();
          g.lineWidth = 2;
          g.strokeStyle = theme.scheme === 'dark' ? '#1d1d20' : '#ffffff';
          g.stroke();
        }
      }
      g.restore();
      g.save();
    }
    if (!rows.length) {
      g.restore();
      return;
    }
    let w = 0;
    for (const l of lines) {
      let lw = 0;
      for (const part of l.parts) {
        g.font = part.font;
        lw += g.measureText(part.text).width;
      }
      w = Math.max(w, lw);
    }
    const bw = Math.min(p.width - 8, w + pad * 2);
    const bh = lines.reduce((a, l) => a + l.h, 0) + pad * 1.4;
    const cx = r.x + r.width / 2;
    const bx = Math.max(p.x + 4, Math.min(p.x + p.width - bw - 4, cx - bw / 2));
    // The preferred side, unless the badge would cover more of the compared points there than on the other side.
    const topY = p.y + 6;
    const bottomY = Math.max(p.y + 6, p.y + p.height - bh - 6);
    const covered = (y: number) => marks.filter((m) => m.x >= bx - 6 && m.x <= bx + bw + 6 && m.y >= y - 6 && m.y <= y + bh + 6).length;
    const [first, second] = co.position === 'bottom' ? [bottomY, topY] : [topY, bottomY];
    const by = covered(first) > covered(second) ? second : first;
    const accent = rows.length === 1 ? colorOf(rows[0]) : theme.tooltipBorder;
    g.shadowColor = 'rgba(0,0,0,0.12)';
    g.shadowBlur = 8;
    g.shadowOffsetY = 2;
    g.fillStyle = theme.tooltipBackground;
    g.beginPath();
    g.roundRect(bx, by, bw, bh, 8);
    g.fill();
    g.shadowColor = 'transparent';
    g.lineWidth = 1.25;
    g.strokeStyle = accent;
    g.stroke();
    g.textBaseline = 'middle';
    g.textAlign = 'left';
    let y = by + pad * 0.7;
    for (const l of lines) {
      let x = bx + pad;
      for (const part of l.parts) {
        g.font = part.font;
        g.fillStyle = part.color;
        // Cut to the room left (the SVG renderer has no fillText maxWidth) and move on by what was drawn.
        const text = fitText(g, part.text, bx + bw - pad - x);
        if (!text) break;
        g.fillText(text, x, y + l.h / 2);
        x += g.measureText(text).width;
      }
      y += l.h;
    }
    g.restore();
  };

  return {
    name: 'marquee',
    dragModifier: options.modifier ?? 'none',
    attach(c) {
      chart = c;
    },
    // Horizontal-only selections leave vertical swipes to the page; others need every touch move.
    touchAction: () => (options.enabled === false || options.modifier === 'shift' ? undefined : modeOf() === 'x' ? 'pan-y' : 'none'),
    onPointerCancel() {
      // The browser took the touch (scrolling) or a second finger started a pinch: drop the drag, keep nothing.
      if (!active) return;
      active = false;
      if (clear()) options.onMarqueeEnd?.(null);
    },
    layout(c) {
      const d = c.gpuDevice;
      if (d && d !== device) {
        device = d;
        mark?.destroy();
        mark = new RectMark(d);
      }
      syncReset();
      // A kept selection follows data, visibility and option changes; listeners hear about it when the result changes.
      if (start && current && !active) {
        const co = compareOpts();
        const selection = co ? select() : null;
        const next = co ? compareSelection(c, selection, co) : null;
        // The selection is still kept when compare was just turned off: listeners get it, with no comparison.
        if (signature(next) !== signature(comparison)) notify({ selection: selection ?? select(), comparison: next });
        else comparison = next;
      }
    },
    onPointerDown(e, p) {
      if (options.enabled === false) return false;
      const needShift = options.modifier === 'shift';
      if (e.button !== 0 || (needShift ? !e.shiftKey : e.shiftKey && (chart?.plugins.some((x) => x.name === 'zoom') ?? false))) return false;
      const ctx = chart?.layoutContext;
      if (!ctx) return false;
      const pl = ctx.plot;
      if (p.x < pl.x || p.x > pl.x + pl.width || p.y < pl.y || p.y > pl.y + pl.height) return false;
      start = p;
      current = p;
      active = true;
      if (options.preventHighlight !== false) chart!.highlight(null);
      chart!.invalidate();
      return true;
    },
    onPointerMove(_e, p) {
      if (!active) return false;
      current = p;
      // The selection (every point tested against the rectangle) is computed live only for someone who
      // watches the drag: otherwise once, on release.
      if (watched()) notify();
      chart!.invalidate();
      return options.preventTooltip !== false;
    },
    onPointerUp() {
      if (!active) return false;
      active = false;
      const r = rect();
      if (!r || !big(r)) {
        // A click: clears a kept selection.
        clear();
        options.onMarqueeEnd?.(null);
        return true;
      }
      const sel = select();
      // A selection was dragged out: the click that ends it is not a click on the item under the pointer.
      chart?.suppressClick?.();
      options.onMarqueeEnd?.(sel);
      const co = compareOpts();
      const result = co && chart ? compareSelection(chart, sel, co) : null;
      if (result && co?.announce !== false) chart!.announce(result.text);
      const keep = action === 'select' && options.persist !== false && !!sel;
      if (!keep) {
        // Cleared before zooming, so the zoom's re-layout does not recompute a selection that is going away.
        start = null;
        current = null;
      }
      if (sel && action === 'zoom') zoomInto(sel);
      // The zoom action keeps reporting the last comparison through onCompare after its selection is gone.
      notify(keep ? { selection: sel, comparison: result } : undefined, action === 'zoom' ? result : null);
      chart!.invalidate();
      return true;
    },
    onDoubleClick() {
      const a = clear();
      if (a) options.onMarqueeEnd?.(null);
      const b = resetZoom();
      return a || b;
    },
    clearSelection() {
      if (active) return false;
      const had = clear();
      if (had) options.onMarqueeEnd?.(null);
      return had;
    },
    clearMarquee() {
      return chart ? chart.clearMarquee() : false;
    },
    onKeyDown(e) {
      if (e.key !== 'Escape') return false;
      if (clear()) {
        options.onMarqueeEnd?.(null);
        return true;
      }
      return resetZoom();
    },
    drawFront(pass: RenderPass, frame: FrameState) {
      if (!mark) return;
      const r = options.overlay === false ? null : rect();
      const accent = resolveColor(chart!.chartTheme.focusRing);
      mark.style = { strokeColor: withAlpha(accent, 0.9), strokeWidth: 1.5, hoverGrow: 0 };
      mark.update(r && r.width > 0 && r.height > 0 ? [{ key: 'marquee', seriesIndex: -1, dataIndex: -1, value: { ...r, color: withAlpha(accent, 0.14), radius: 3, corners: 15 } }] : [], { duration: 0, easing: 'linear', stagger: 0 }, frame.now);
      mark.draw(pass, frame);
    },
    svgNodes(frame, _ctx, layer) {
      if (!mark || layer !== 'front') return [];
      const r = options.overlay === false ? null : rect();
      const accent = resolveColor(chart!.chartTheme.focusRing);
      mark.style = { strokeColor: withAlpha(accent, 0.9), strokeWidth: 1.5, hoverGrow: 0 };
      mark.update(r && r.width > 0 && r.height > 0 ? [{ key: 'marquee', seriesIndex: -1, dataIndex: -1, value: { ...r, color: withAlpha(accent, 0.14), radius: 3, corners: 15 } }] : [], { duration: 0, easing: 'linear', stagger: 0 }, frame.now);
      return mark.svgNodes(frame.now);
    },
    drawOverlay(g) {
      const co = compareOpts();
      if (co && comparison) drawComparison(g, co, comparison);
      if (!showLabels() || options.overlay === false) return;
      const r = rect();
      const ctx = chart?.layoutContext;
      if (!r || !ctx || !big(r)) return;
      const theme = chart!.chartTheme;
      const accent = resolveColor(theme.focusRing);
      const mode = modeOf();
      const badge = (text: string, x: number, y: number, align: CanvasTextAlign) => {
        g.font = `600 ${theme.fontSize - 1}px ${theme.fontFamily}`;
        const w = g.measureText(text).width + 10;
        const h = theme.fontSize + 6;
        const bx = align === 'left' ? x : align === 'right' ? x - w : x - w / 2;
        g.fillStyle = rgbaToCss(accent);
        g.beginPath();
        g.roundRect(bx, y - h / 2, w, h, 4);
        g.fill();
        // Text that keeps 4.5:1 on the badge (white on the light theme's accent, near-black on the dark one's).
        g.fillStyle = readableTextOn(accent);
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        g.fillText(text, bx + w / 2, y + 0.5);
      };
      g.save();
      const xa = ctx.xAxis();
      const ya = ctx.yAxis();
      if (mode !== 'y' && xa) {
        const range = rangeOn(xa, r.x, r.x + r.width);
        if (range) {
          const y = ctx.plot.y + ctx.plot.height - 12;
          badge(xa.format(range[0], 'tooltip'), r.x + 2, y, 'left');
          if (range[1] !== range[0]) badge(xa.format(range[1], 'tooltip'), r.x + r.width - 2, mode === 'xy' ? y : y - 20, 'right');
        }
      }
      if (mode !== 'x' && ya) {
        const range = rangeOn(ya, r.y + r.height, r.y);
        if (range) {
          badge(ya.format(range[1], 'tooltip'), ctx.plot.x + 4, r.y + 10, 'left');
          if (range[1] !== range[0]) badge(ya.format(range[0], 'tooltip'), ctx.plot.x + 4, r.y + r.height - 10, 'left');
        }
      }
      g.restore();
    },
    setDevice(d) {
      device = d;
      mark?.destroy();
      mark = new RectMark(d);
    },
    destroy() {
      mark?.destroy();
      resetEl?.remove();
    },
  };
}
