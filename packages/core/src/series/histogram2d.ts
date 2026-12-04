import type { GpuDevice } from '@rsc-gl/gpu';
import type { MarkItem } from '../marks/instance-mark';
import type { RectAttrs } from '../marks/rect-mark';
import type { Formatter, NumberFormat } from '../format/format';
import { contrastText, getInterpolator, parseCss, rgbaToCss, type RGBA } from '../theme/colors';
import type { BaseSeriesOptions, Datum } from '../types';
import { plural, summarizeEach } from '../a11y/describe';
import { currentMessages } from '../i18n/messages';
import { GeomRenderer, type GeomHit, type GeomLabel, type GeomOutput } from './geom-renderer';
import { computeEdges, type HistogramBinMethod } from './histogram';
import { binForLayout, binPoints2DSync, type BinningHost, type BinningMode } from '../data/gpu-binning';
import { toNumber, toResolvedSeries } from './normalize';
import type { LayoutContext, LegendEntry, NormalizeContext, ResolvedSeries, SeriesDefinition, SeriesPoint } from './types';

/**
 * 2D histogram: two numeric variables binned into a grid of cells, each colored
 * by how many values fall in it (a heatmap on continuous axes). Shows where
 * pairs of values concentrate, which a scatter plot hides once points overlap.
 */
export interface Histogram2DSeriesOptions extends Omit<BaseSeriesOptions, 'type' | 'data'> {
  type: 'histogram2d';
  /** Rows with `xField` / `yField` (default `x` / `y`). Use `x` / `y` arrays for large data. */
  data?: ReadonlyArray<Datum>;
  /** Raw x values (any array or typed array); used with `y` instead of `data`. */
  x?: ArrayLike<number>;
  /** Raw y values, the same length as `x`. */
  y?: ArrayLike<number>;
  xField?: string;
  yField?: string;
  /** Bins on both axes: a count or explicit edges. Default: from `binMethod`. */
  bins?: number | ReadonlyArray<number>;
  /** Bins on the x axis (overrides `bins`). */
  binsX?: number | ReadonlyArray<number>;
  /** Bins on the y axis (overrides `bins`). */
  binsY?: number | ReadonlyArray<number>;
  /** Rule that picks each axis' bin count. Default 'sturges'. */
  binMethod?: HistogramBinMethod;
  domainX?: [number, number];
  domainY?: [number, number];
  /** Round bin edges to nice numbers. Default true unless a domain is set. */
  nice?: boolean;
  /** Cell value: raw counts, the share of all values, or a density (share per unit area). Default 'count'. */
  normalize?: 'count' | 'percent' | 'density';
  /** Color ramp (any sequential palette name). Default 'viridis'. */
  colorScheme?: string;
  /** How counts map to the ramp: 'log' and 'sqrt' bring out sparse regions. Default 'linear'. */
  colorScale?: 'linear' | 'sqrt' | 'log';
  /** Fixed [min, max] for the color ramp. */
  colorDomain?: [number, number];
  /** Draws cells with no values (in the lowest color). Default false. */
  showEmpty?: boolean;
  /** Gap between cells in px. Default 1. */
  cellGap?: number;
  /** Writes each cell's value on it (when it fits). */
  showValues?: boolean;
  /** Number format for bin edges in tooltips. */
  binFormat?: NumberFormat;
  /**
   * Where values are counted: 'cpu', 'gpu' (WebGPU compute), or 'auto' (the GPU from `gpuThreshold`
   * values when the chart's device can compute). Counts are identical either way. The GPU result arrives
   * a moment after the layout and is cached by the identity of `x` / `y` (or `data`): pass new arrays
   * when the values change. Default 'auto'.
   */
  binning?: BinningMode;
  /** Values from which 'auto' bins on the GPU. Default 250,000. */
  gpuThreshold?: number;
}

/** Datum attached to every cell. */
export interface Histogram2DDatum extends Datum {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
  count: number;
  share: number;
  density: number;
  /** Cell value in the chosen `normalize` units. */
  value: number;
}

type H2Opts = Histogram2DSeriesOptions & BaseSeriesOptions;
type H2Series = ResolvedSeries<H2Opts>;

/**
 * Cache identity and device for layout-time binning: the x / y arrays, or the rows and field names.
 * The chart's normalize context may carry its device and a relayout hook (`BinningHost`).
 * @internal
 */
export function layoutHost(o: { x?: ArrayLike<number>; y?: ArrayLike<number>; xField?: string; yField?: string; dimension?: string; metric?: string }, rows: ReadonlyArray<Datum>, ctx: NormalizeContext): Bin2DLayoutHost {
  const h = ctx as NormalizeContext & BinningHost;
  const arrays = !!(o.x && o.y);
  return {
    device: h.device,
    relayout: h.relayout,
    owner: (arrays ? o.x : rows) as object,
    ident: arrays ? o.y : undefined,
    sig: arrays ? '' : `${o.xField ?? o.dimension ?? 'x'}|${o.yField ?? o.metric ?? 'y'}`,
  };
}

/** Pulls x / y out of the options as typed arrays (no per-value objects). */
function valuesOf(o: H2Opts, rows: ReadonlyArray<Datum>): { xs: ArrayLike<number>; ys: ArrayLike<number> } {
  if (o.x && o.y) return { xs: o.x, ys: o.y };
  const xf = o.xField ?? o.dimension ?? 'x';
  const yf = o.yField ?? o.metric ?? 'y';
  const xs = new Float64Array(rows.length);
  const ys = new Float64Array(rows.length);
  for (let i = 0; i < rows.length; i++) {
    xs[i] = toNumber(rows[i][xf]) ?? NaN;
    ys[i] = toNumber(rows[i][yf]) ?? NaN;
  }
  return { xs, ys };
}

export interface Histogram2DBins {
  xEdges: Float64Array;
  yEdges: Float64Array;
  /** Row-major counts: `counts[iy * nx + ix]`. */
  counts: Float64Array;
  total: number;
  /** Where the counts were computed. */
  backend?: 'gpu' | 'cpu';
  /** A GPU job is still running: these are the previous result (or empty). */
  pending?: boolean;
}

/** Options of `binValues2D`: the series options that pick the bins (others are ignored). */
export type Bin2DOptions = Omit<Histogram2DSeriesOptions, 'type'>;

/**
 * Layout-time binning on a chart's device (see `binForLayout`): `owner` / `ident` identify the data
 * for the cache, `sig` anything else that changes the values (field names).
 * @internal
 */
export interface Bin2DLayoutHost extends BinningHost {
  owner: object;
  ident?: unknown;
  sig?: string;
}

/**
 * Bins pairs of values into a grid. One pass, no allocation per value. With a layout host (series) the
 * counts may come from the GPU (`binning`); called directly, it always counts on the CPU.
 */
export function binValues2D(xs: ArrayLike<number>, ys: ArrayLike<number>, o: Bin2DOptions = {}, host?: Bin2DLayoutHost): Histogram2DBins {
  const ex = computeEdges([xs], { bins: o.binsX ?? o.bins, binMethod: o.binMethod, domain: o.domainX, nice: o.nice });
  const ey = computeEdges([ys], { bins: o.binsY ?? o.bins, binMethod: o.binMethod, domain: o.domainY, nice: o.nice });
  const edges = { xEdges: ex.edges, yEdges: ey.edges };
  const points = { x: xs, y: ys };
  if (!host) {
    const r = binPoints2DSync(points, edges);
    return { ...edges, counts: Float64Array.from(r.counts), total: r.total, backend: 'cpu' };
  }
  const sig = `${host.sig ?? ''}|${Math.min(xs.length, ys.length)}|${ex.edges.join(',')}|${ey.edges.join(',')}`;
  const r = binForLayout(host.owner, host.ident, sig, points, edges, { mode: o.binning, gpuThreshold: o.gpuThreshold }, host);
  if (!r) return { ...edges, counts: new Float64Array((ex.edges.length - 1) * (ey.edges.length - 1)), total: 0, backend: 'gpu', pending: true };
  return { ...r.edges, counts: Float64Array.from(r.counts), total: r.total, backend: r.backend, pending: r.stale };
}

/** Maps a cell value to the color ramp (linear, sqrt or log). */
function rampOf(o: H2Opts, values: number[]): { color: (v: number) => RGBA; lo: number; hi: number; at: (t: number) => number } {
  const interp = getInterpolator(o.colorScheme ?? 'viridis') ?? getInterpolator('viridis')!;
  let lo = Infinity;
  let hi = -Infinity;
  for (const v of values) {
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  [lo, hi] = o.colorDomain ?? [Number.isFinite(lo) ? Math.min(0, lo) : 0, Number.isFinite(hi) ? hi : 1];
  const kind = o.colorScale ?? 'linear';
  // Log is taken relative to the smallest non-zero value, so shares and densities (all far below 1)
  // spread out as much as counts do.
  let minPos = Infinity;
  for (const v of values) if (v > 0 && v < minPos) minPos = v;
  const k = Number.isFinite(minPos) ? 1 / minPos : 1;
  const f = (v: number) => (kind === 'log' ? Math.log1p(Math.max(0, v) * k) : kind === 'sqrt' ? Math.sqrt(Math.max(0, v)) : v);
  const inv = (u: number) => (kind === 'log' ? Math.expm1(u) / k : kind === 'sqrt' ? u * u : u);
  const a = f(lo);
  const b = f(hi);
  const t = (v: number) => (b === a ? 0.5 : Math.min(1, Math.max(0, (f(v) - a) / (b - a))));
  return { color: (v) => parseCss(interp(t(v))), lo, hi, at: (u) => inv(a + (b - a) * u) };
}

const edgeText = (s: H2Series, f: Formatter, a: number, b: number) => `${f.number(a, s.options.binFormat)}–${f.number(b, s.options.binFormat)}`;

function cellValueText(s: H2Series, d: Histogram2DDatum, f: Formatter): string {
  const mode = s.options.normalize ?? 'count';
  const main =
    mode === 'count' ? `${f.number(d.count)} ${d.count === 1 ? 'value' : 'values'}` : mode === 'percent' ? f.number(d.share, '.1%') : f.number(d.density);
  return mode === 'count' ? `${main} (${f.number(d.share, '.1%')})` : `${main} (${f.number(d.count)} ${d.count === 1 ? 'value' : 'values'})`;
}

class Histogram2DRenderer extends GeomRenderer {
  protected build(series: H2Series[], ctx: LayoutContext): GeomOutput {
    const rects: MarkItem<RectAttrs>[] = [];
    const hits: GeomHit[] = [];
    const labels: GeomLabel[] = [];
    for (const s of series) {
      if (s.hidden) continue;
      const xa = ctx.xAxis(s.xAxisId);
      const ya = ctx.yAxis(s.yAxisId);
      if (!xa || !ya) continue;
      const o = s.options;
      const gap = o.cellGap ?? 1;
      const ramp = rampOf(
        o,
        s.points.map((p) => p.y ?? 0),
      );
      for (const p of s.points) {
        const d = p.datum as Histogram2DDatum;
        const xA = xa.scale.map(d.x0);
        const xB = xa.scale.map(d.x1);
        const yA = ya.scale.map(d.y1);
        const yB = ya.scale.map(d.y0);
        const x = Math.min(xA, xB);
        const y = Math.min(yA, yB);
        const w = Math.max(1, Math.abs(xB - xA) - gap);
        const h = Math.max(1, Math.abs(yB - yA) - gap);
        const c = ramp.color(p.y ?? 0);
        const value: RectAttrs = { x: x + gap / 2, y: y + gap / 2, width: w, height: h, color: c, radius: 0, corners: 0 };
        const key = `${s.id}|${p.key}`;
        const cx = x + (w + gap) / 2;
        const cy = y + (h + gap) / 2;
        rects.push({ key, seriesIndex: s.index, dataIndex: p.index, value, enter: { ...value, x: cx, y: cy, width: 0, height: 0 } });
        hits.push({ kind: 'rect', key, series: s, dataIndex: p.index, anchor: { x: cx, y: cy } });
        if (o.showValues && w > 22 && h > 12)
          labels.push({ text: ctx.formatter.number(p.y ?? 0, 'shortNumber'), x: cx, y: cy, color: contrastText(c), maxWidth: w - 2, font: '500 10px' });
      }
    }
    return { rects, hits, labels, rectStyle: { hoverGrow: 0 } };
  }
}

export const histogram2dSeries: SeriesDefinition<H2Opts> = {
  type: 'histogram2d',
  coordinates: 'cartesian',
  normalize(o, ctx) {
    const rows = (Array.isArray(o.data) ? o.data : (ctx.data ?? [])) as ReadonlyArray<Datum>;
    const { xs, ys } = valuesOf(o, rows);
    const bins = binValues2D(xs, ys, o, layoutHost(o, rows, ctx));
    const nx = bins.xEdges.length - 1;
    const ny = bins.yEdges.length - 1;
    const mode = o.normalize ?? 'count';
    const total = bins.total || 1;
    const points: SeriesPoint[] = [];
    for (let iy = 0; iy < ny; iy++)
      for (let ix = 0; ix < nx; ix++) {
        const count = bins.counts[iy * nx + ix];
        if (!count && !o.showEmpty) continue;
        const x0 = bins.xEdges[ix];
        const x1 = bins.xEdges[ix + 1];
        const y0 = bins.yEdges[iy];
        const y1 = bins.yEdges[iy + 1];
        const share = count / total;
        const area = (x1 - x0) * (y1 - y0);
        const density = area > 0 ? share / area : 0;
        const value = mode === 'count' ? count : mode === 'percent' ? share : density;
        const datum: Histogram2DDatum = { x0, x1, y0, y1, count, share, density, value };
        // Cells are keyed by grid position, so changing bin counts animates between grids.
        points.push({ key: `c${ix}_${iy}`, index: points.length, x: (x0 + x1) / 2, y: value, label: String(Number(((y0 + y1) / 2).toPrecision(12))), datum });
      }
    const id = o.id ?? `histogram2d-${ctx.nextIndex()}`;
    const series = toResolvedSeries(o, [{ id, label: o.label ?? 'Count', points }], ctx, 'gradient') as H2Series[];
    for (const s of series) (s as H2Series & { edges?: [Float64Array, Float64Array] }).edges = [bins.xEdges, bins.yEdges];
    return series;
  },
  requirements(series) {
    const xs: number[] = [];
    const ys: number[] = [];
    for (const s of series as (H2Series & { edges?: [Float64Array, Float64Array] })[]) {
      const e = s.edges;
      if (!e || e[0].length < 2 || e[1].length < 2) continue;
      xs.push(e[0][0], e[0][e[0].length - 1]);
      ys.push(e[1][0], e[1][e[1].length - 1]);
    }
    return { x: { values: xs, preferredType: 'linear' }, y: { values: ys, preferredType: 'linear' } };
  },
  legendEntries(series) {
    return series.map((s): LegendEntry => {
      const ramp = rampOf(
        s.options,
        s.points.map((p) => p.y ?? 0),
      );
      const stops = Array.from({ length: 7 }, (_, i) => rgbaToCss(ramp.color(ramp.at(i / 6))));
      // Two significant digits below 1 (shares, densities), two decimals above.
      const fmt = (v: number) => (v === 0 ? '0' : Math.abs(v) >= 1 ? String(Math.round(v * 100) / 100) : String(Number(v.toPrecision(2))));
      return { id: s.id, label: s.label, color: stops[3], shape: 'gradient', gradient: stops, min: fmt(ramp.lo), max: fmt(ramp.hi), seriesIndex: s.index };
    });
  },
  formatValue(s, p, f) {
    const d = p.datum as Histogram2DDatum;
    return `x ${edgeText(s, f, d.x0, d.x1)}, y ${edgeText(s, f, d.y0, d.y1)}: ${cellValueText(s, d, f)}`;
  },
  describeItem(s, p, f) {
    const d = p.datum as Histogram2DDatum | undefined;
    if (!d) return s.label;
    const e = (v: number) => f.number(v, s.options.binFormat);
    const m = currentMessages();
    return m.histogram2dItem({ x: m.range(e(d.x0), e(d.x1)), y: m.range(e(d.y0), e(d.y1)), value: cellValueText(s, d, f) });
  },
  spatialNavigation: true,
  summarize: (series, f) =>
    summarizeEach(series, (s) => {
      const ds = s.points.map((p) => p.datum as Histogram2DDatum);
      const m = currentMessages();
      if (!ds.length) return m.seriesNoValues(s.label);
      const total = ds.reduce((a, d) => a + d.count, 0);
      const top = ds.reduce((a, d) => (d.count > a.count ? d : a), ds[0]);
      const e = (v: number) => f.number(v, s.options.binFormat);
      return m.histogram2dSummary({ pairs: f.number(total), cells: plural(ds.length, 'cell'), x: m.range(e(top.x0), e(top.x1)), y: m.range(e(top.y0), e(top.y1)), count: f.number(top.count) });
    }),
  createRenderer: (d: GpuDevice) => new Histogram2DRenderer(d),
};
