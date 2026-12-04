import type { GpuDevice } from '@rsc-gl/gpu';
import type { Formatter } from '../format/format';
import { fan, type MeshItem } from '../marks/mesh-mark';
import { getInterpolator, parseCss, rgbaToCss, type RGBA } from '../theme/colors';
import type { BaseSeriesOptions, Datum } from '../types';
import { plural, summarizeEach } from '../a11y/describe';
import { currentMessages } from '../i18n/messages';
import { GeomRenderer, type GeomHit, type GeomOutput } from './geom-renderer';
import { toNumber, toResolvedSeries } from './normalize';
import type { HitResult, LayoutContext, LegendEntry, ResolvedSeries, SeriesDefinition, SeriesPoint } from './types';

/* ------------------------------------------------------------------ sequential color ramps (shared) */

/** Options of a continuous color ramp (hexbin, contour, calendar heatmap...). */
export interface SequentialColorOptions {
  /** Color ramp (any sequential palette name). Default 'viridis'. */
  colorScheme?: string;
  /** How values map to the ramp: 'log' and 'sqrt' bring out small values. Default 'linear'. */
  colorScale?: 'linear' | 'sqrt' | 'log';
  /** Fixed [min, max] for the color ramp. */
  colorDomain?: [number, number];
}

export interface SequentialRamp {
  color(v: number): RGBA;
  lo: number;
  hi: number;
  /** Value at position `t` (0..1) along the ramp. */
  at(t: number): number;
}

/** Maps values to a color ramp (linear, sqrt or log), as the 2D histogram does. */
export function sequentialRamp(o: SequentialColorOptions, values: ArrayLike<number>, fallback = 'viridis'): SequentialRamp {
  const interp = getInterpolator(o.colorScheme ?? fallback) ?? getInterpolator('viridis')!;
  let lo = Infinity;
  let hi = -Infinity;
  let minPos = Infinity;
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (!Number.isFinite(v)) continue;
    if (v < lo) lo = v;
    if (v > hi) hi = v;
    if (v > 0 && v < minPos) minPos = v;
  }
  [lo, hi] = o.colorDomain ?? [Number.isFinite(lo) ? Math.min(0, lo) : 0, Number.isFinite(hi) ? hi : 1];
  const kind = o.colorScale ?? 'linear';
  // Log is taken relative to the smallest non-zero value, so values far below 1 spread out as much as counts do.
  const k = Number.isFinite(minPos) ? 1 / minPos : 1;
  const f = (v: number) => (kind === 'log' ? Math.log1p(Math.max(0, v) * k) : kind === 'sqrt' ? Math.sqrt(Math.max(0, v)) : v);
  const inv = (u: number) => (kind === 'log' ? Math.expm1(u) / k : kind === 'sqrt' ? u * u : u);
  const a = f(lo);
  const b = f(hi);
  const t = (v: number) => (b === a ? 0.5 : Math.min(1, Math.max(0, (f(v) - a) / (b - a))));
  const cache = new Map<number, RGBA>();
  return {
    color(v) {
      // 256 steps are indistinguishable from a continuous ramp and keep parsing cheap for many cells.
      const q = Math.round(t(v) * 255);
      let c = cache.get(q);
      if (!c) {
        c = parseCss(interp(q / 255));
        cache.set(q, c);
      }
      return c;
    },
    lo,
    hi,
    at: (u) => inv(a + (b - a) * u),
  };
}

/** A continuous legend entry (gradient swatch with min and max) for a ramp. */
export function gradientLegendEntry(s: ResolvedSeries, ramp: SequentialRamp, f: Formatter, fmt?: (v: number) => string): LegendEntry {
  const stops = Array.from({ length: 7 }, (_, i) => rgbaToCss(ramp.color(ramp.at(i / 6))));
  const text = fmt ?? ((v: number) => (v === 0 ? '0' : Math.abs(v) >= 1 ? f.number(Math.round(v * 100) / 100) : String(Number(v.toPrecision(2)))));
  return { id: s.id, label: s.label, color: stops[3], shape: 'gradient', gradient: stops, min: text(ramp.lo), max: text(ramp.hi), seriesIndex: s.index };
}

/** Pulls x / y out of rows or arrays as typed arrays (no per-value objects). */
export function xyValues(
  o: { x?: ArrayLike<number>; y?: ArrayLike<number>; xField?: string; yField?: string; dimension?: string; metric?: string },
  rows: ReadonlyArray<Datum>,
): { xs: ArrayLike<number>; ys: ArrayLike<number> } {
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

/** Finite [min, max] of values, widened by half a unit when they are all equal; null when there are none. */
export function extentOf(values: ArrayLike<number>): [number, number] | null {
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  if (!(lo <= hi)) return null;
  return lo === hi ? [lo - 0.5, hi + 0.5] : [lo, hi];
}

/* ------------------------------------------------------------------ hexagonal binning */

/**
 * Hexagonal binning: x / y points counted into a grid of hexagons on linear axes, each colored by
 * how many points (or how much of a value) fall in it. Like a 2D histogram, with cells whose
 * neighbors are all the same distance away.
 */
export interface HexbinSeriesOptions extends Omit<BaseSeriesOptions, 'type' | 'data'>, SequentialColorOptions {
  type: 'hexbin';
  /** Rows with `xField` / `yField` (default `x` / `y`). Use `x` / `y` arrays for large data. */
  data?: ReadonlyArray<Datum>;
  /** Raw x values (any array or typed array); used with `y` instead of `data`. */
  x?: ArrayLike<number>;
  /** Raw y values, the same length as `x`. */
  y?: ArrayLike<number>;
  xField?: string;
  yField?: string;
  /** Hexagons across the x extent. Default 20. */
  bins?: number;
  /**
   * Rows of hexagons across the y extent. Default `bins × 0.77`, which draws regular hexagons on a
   * plot about 3:2 wide.
   */
  binsY?: number;
  /** Explicit hexagon size in data units: [column spacing on x, row spacing on y]. Overrides `bins`. */
  radius?: [number, number];
  domainX?: [number, number];
  domainY?: [number, number];
  /** What a hexagon's color shows: the number of points (default), or the sum or mean of `valueField`. */
  aggregate?: 'count' | 'sum' | 'mean';
  /** Row field (with `data`) summed or averaged by `aggregate`. */
  valueField?: string;
  /** Raw values for `aggregate` (with `x` / `y` arrays). */
  values?: ArrayLike<number>;
  /** Hexagons with fewer points are not drawn. Default 1. */
  minCount?: number;
  /** Gap between hexagons in px. Default 1. */
  gap?: number;
  /** Scales each hexagon's area with its value (largest = full size) as well as coloring it. */
  sizeByValue?: boolean;
}

/** Datum attached to every hexagon. */
export interface HexbinDatum extends Datum {
  /** Center in data units. */
  cx: number;
  cy: number;
  col: number;
  row: number;
  count: number;
  /** Count, sum or mean, as chosen by `aggregate`. */
  value: number;
}

export interface HexGrid {
  x0: number;
  y0: number;
  /** Column spacing (x) and row spacing (y) in data units. */
  dx: number;
  dy: number;
}

type HexOpts = HexbinSeriesOptions & BaseSeriesOptions;
type HexSeries = ResolvedSeries<HexOpts> & { hexGrid?: HexGrid; hexDomain?: [[number, number], [number, number]]; hexIndex?: Map<string, SeriesPoint> };

/** Ratio of row spacing to column spacing of regular (pointy-top) hexagons. */
const ROW_RATIO = Math.sqrt(3) / 2;

/**
 * The hexagon (column, row) containing (x, y). Odd rows are shifted half a column right. Distances
 * are compared in the space where the hexagons are regular, so a point always lands in the hexagon
 * drawn around it.
 */
export function hexCell(x: number, y: number, g: HexGrid): [number, number] {
  const px = (x - g.x0) / g.dx;
  const py = (y - g.y0) / g.dy;
  const pj = Math.round(py);
  const pi = Math.round(px - (pj & 1) / 2);
  const pj2 = pj + (py >= pj ? 1 : -1);
  const pi2 = Math.round(px - (pj2 & 1) / 2);
  const d1 = (px - pi - (pj & 1) / 2) ** 2 + ((py - pj) * ROW_RATIO) ** 2;
  const d2 = (px - pi2 - (pj2 & 1) / 2) ** 2 + ((py - pj2) * ROW_RATIO) ** 2;
  return d2 < d1 ? [pi2, pj2] : [pi, pj];
}

/** Center of hexagon (col, row) in data units. */
export const hexCenter = (col: number, row: number, g: HexGrid): [number, number] => [g.x0 + (col + (row & 1) / 2) * g.dx, g.y0 + row * g.dy];

/** The six corners of a hexagon in data units (flat xy pairs, counter-clockwise from the top). */
export function hexCorners(cx: number, cy: number, g: HexGrid): number[] {
  const hx = g.dx / 2;
  const hy = g.dy / 3;
  return [cx, cy + 2 * hy, cx - hx, cy + hy, cx - hx, cy - hy, cx, cy - 2 * hy, cx + hx, cy - hy, cx + hx, cy + hy];
}

export interface HexBin {
  col: number;
  row: number;
  cx: number;
  cy: number;
  count: number;
  sum: number;
}

/** Bins x / y pairs into hexagons. One pass, one object per non-empty hexagon. */
export function hexbin(xs: ArrayLike<number>, ys: ArrayLike<number>, o: Omit<HexbinSeriesOptions, 'type'> = {}, weights?: ArrayLike<number>): { grid: HexGrid; bins: HexBin[]; domain: [[number, number], [number, number]] } {
  const ex = o.domainX ?? extentOf(xs) ?? [0, 1];
  const ey = o.domainY ?? extentOf(ys) ?? [0, 1];
  const bins = Math.max(1, Math.round(o.bins ?? 20));
  const binsY = Math.max(1, Math.round(o.binsY ?? bins * 0.77));
  const dx = o.radius?.[0] && o.radius[0] > 0 ? o.radius[0] : (ex[1] - ex[0]) / bins || 1;
  const dy = o.radius?.[1] && o.radius[1] > 0 ? o.radius[1] : (ey[1] - ey[0]) / binsY || 1;
  const grid: HexGrid = { x0: ex[0], y0: ey[0], dx, dy };
  const map = new Map<number, HexBin>();
  const n = Math.min(xs.length, ys.length);
  for (let i = 0; i < n; i++) {
    const x = xs[i];
    const y = ys[i];
    if (!(x >= ex[0] && x <= ex[1] && y >= ey[0] && y <= ey[1])) continue;
    const [c, r] = hexCell(x, y, grid);
    // Columns and rows stay well inside ±2^15 for any sensible bin count, so one number keys a cell.
    const k = (r + 32768) * 65536 + (c + 32768);
    let b = map.get(k);
    if (!b) {
      const [cx, cy] = hexCenter(c, r, grid);
      b = { col: c, row: r, cx, cy, count: 0, sum: 0 };
      map.set(k, b);
    }
    b.count++;
    if (weights) {
      const w = weights[i];
      if (Number.isFinite(w)) b.sum += w;
    }
  }
  // Bottom row first, left to right: keyboard order and the entrance sweep read like text from below.
  const list = [...map.values()].sort((a, b) => a.row - b.row || a.col - b.col);
  return { grid, bins: list, domain: [ex, ey] };
}

const countText = (n: number, f: Formatter) => plural(n, 'point', f);

function hexValueText(s: HexSeries, d: HexbinDatum, f: Formatter): string {
  const agg = s.options.aggregate ?? 'count';
  if (agg === 'count') return countText(d.count, f);
  const v = f.number(d.value, s.options.numberFormat ?? ',.4~r');
  return `${agg} ${v} (${countText(d.count, f)})`;
}

class HexbinRenderer extends GeomRenderer {
  private lookups: { s: HexSeries; ctx: LayoutContext }[] = [];

  protected build(series: HexSeries[], ctx: LayoutContext): GeomOutput {
    const meshes: MeshItem[] = [];
    const hits: GeomHit[] = [];
    this.lookups = [];
    for (const s of series) {
      const xa = ctx.xAxis(s.xAxisId);
      const ya = ctx.yAxis(s.yAxisId);
      const g = s.hexGrid;
      if (!xa || !ya || !g) continue;
      this.lookups.push({ s, ctx });
      const o = s.options;
      const ramp = sequentialRamp(o, Float64Array.from(s.points, (p) => p.y ?? 0));
      const maxV = Math.max(1e-12, ...s.points.map((p) => Math.abs(p.y ?? 0)));
      const gap = o.gap ?? 1;
      s.points.forEach((p) => {
        const d = p.datum as HexbinDatum;
        const corners = hexCorners(d.cx, d.cy, g);
        const cx = xa.scale.map(d.cx);
        const cy = ya.scale.map(d.cy);
        const ring: number[] = [];
        // Radius of the hexagon in px (center to top corner), to turn the gap into a scale factor.
        const rPx = Math.max(1, Math.abs(ya.scale.map(d.cy + (2 * g.dy) / 3) - cy));
        let k = Math.max(0.05, 1 - gap / (2 * rPx));
        if (o.sizeByValue) k *= Math.sqrt(Math.min(1, Math.abs(p.y ?? 0) / maxV));
        for (let c = 0; c < 12; c += 2) {
          const x = xa.scale.map(corners[c]);
          const y = ya.scale.map(corners[c + 1]);
          ring.push(cx + (x - cx) * k, cy + (y - cy) * k);
        }
        if (!ring.every(Number.isFinite)) return;
        const key = `${s.id}|${p.key}`;
        meshes.push({ key, seriesIndex: s.index, dataIndex: p.index, triangles: fan(ring), color: ramp.color(p.y ?? 0) });
        hits.push({ kind: 'mesh', key, series: s, dataIndex: p.index, anchor: { x: cx, y: cy - rPx * k } });
      });
    }
    return { meshes, hits };
  }

  /** Inverts the pointer to a hexagon directly (constant time, however many hexagons there are). */
  override hitTest(x: number, y: number, ctx: LayoutContext, now: number): HitResult | null {
    for (let i = this.lookups.length - 1; i >= 0; i--) {
      const { s } = this.lookups[i];
      if (s.options.excludeFromInteraction) continue;
      const xa = ctx.xAxis(s.xAxisId);
      const ya = ctx.yAxis(s.yAxisId);
      const g = s.hexGrid;
      if (!xa || !ya || !g || !s.hexIndex) continue;
      const p = ctx.plot;
      if (x < p.x || x > p.x + p.width || y < p.y || y > p.y + p.height) continue;
      const xv = Number(xa.scale.invert(x));
      const yv = Number(ya.scale.invert(y));
      if (!Number.isFinite(xv) || !Number.isFinite(yv)) continue;
      const [c, r] = hexCell(xv, yv, g);
      const pt = s.hexIndex.get(`h${c}_${r}`);
      if (!pt) continue;
      const d = pt.datum as HexbinDatum;
      return { series: s, dataIndex: pt.index, anchor: { x: xa.scale.map(d.cx), y: ya.scale.map(d.cy) }, distance: 0 };
    }
    return super.hitTest(x, y, ctx, now);
  }
}

export const hexbinSeries: SeriesDefinition<HexOpts> = {
  type: 'hexbin',
  coordinates: 'cartesian',
  normalize(o, ctx) {
    const rows = (Array.isArray(o.data) ? o.data : (ctx.data ?? [])) as ReadonlyArray<Datum>;
    const { xs, ys } = xyValues(o, rows);
    const agg = o.aggregate ?? 'count';
    let weights: ArrayLike<number> | undefined;
    if (agg !== 'count') {
      if (o.values) weights = o.values;
      else if (o.valueField) weights = Float64Array.from(rows, (r) => toNumber(r[o.valueField!]) ?? NaN);
    }
    const { grid, bins, domain } = hexbin(xs, ys, o, weights);
    const min = o.minCount ?? 1;
    const points: SeriesPoint[] = [];
    for (const b of bins) {
      if (b.count < min) continue;
      const value = agg === 'count' ? b.count : agg === 'sum' ? b.sum : b.sum / b.count;
      const datum: HexbinDatum = { cx: b.cx, cy: b.cy, col: b.col, row: b.row, count: b.count, value };
      // x is a readable label rather than a number: the tooltip names both coordinates in its value, with no x header.
      const near = (v: number) => String(Number(v.toPrecision(4)));
      points.push({ key: `h${b.col}_${b.row}`, index: points.length, x: `x ${near(b.cx)}, y ${near(b.cy)}`, y: value, datum });
    }
    const id = o.id ?? `hexbin-${ctx.nextIndex()}`;
    const series = toResolvedSeries(o, [{ id, label: o.label ?? (agg === 'count' ? 'Count' : agg === 'sum' ? 'Sum' : 'Mean'), points }], ctx, 'gradient') as HexSeries[];
    // Tooltip swatches show each hexagon's own color.
    const ramp = sequentialRamp(o, Float64Array.from(points, (p) => p.y ?? 0));
    for (const p of points) p.color = ramp.color(p.y ?? 0);
    for (const s of series) {
      s.hexGrid = grid;
      s.hexDomain = domain;
      s.hexIndex = new Map(points.map((p) => [p.key, p]));
    }
    return series;
  },
  requirements(series) {
    const xs: number[] = [];
    const ys: number[] = [];
    for (const s of series as HexSeries[]) {
      const g = s.hexGrid;
      if (!g || !s.hexDomain) continue;
      // The outer hexagons reach half a column and two thirds of a row past the data.
      xs.push(s.hexDomain[0][0] - g.dx / 2, s.hexDomain[0][1] + g.dx / 2);
      ys.push(s.hexDomain[1][0] - (2 * g.dy) / 3, s.hexDomain[1][1] + (2 * g.dy) / 3);
    }
    return { x: { values: xs, preferredType: 'linear' }, y: { values: ys, preferredType: 'linear' } };
  },
  legendEntries: (series, f) => series.map((s) => gradientLegendEntry(s, sequentialRamp(s.options, Float64Array.from(s.points, (p) => p.y ?? 0)), f)),
  formatValue(s, p, f) {
    const d = p.datum as HexbinDatum;
    const n = (v: number) => f.number(v, ',.3~r');
    return `around x ${n(d.cx)}, y ${n(d.cy)}: ${hexValueText(s as HexSeries, d, f)}`;
  },
  describeItem(s, p, f) {
    const d = p.datum as HexbinDatum | undefined;
    if (!d) return s.label;
    const n = (v: number) => f.number(v, ',.3~r');
    return currentMessages().hexItem({ x: n(d.cx), y: n(d.cy), value: hexValueText(s as HexSeries, d, f) });
  },
  spatialNavigation: true,
  summarize: (series, f) =>
    summarizeEach(series, (s) => {
      const ds = s.points.map((p) => p.datum as HexbinDatum);
      if (!ds.length) return currentMessages().seriesNone(s.label, 'points');
      const total = ds.reduce((a, d) => a + d.count, 0);
      const top = ds.reduce((a, d) => (d.value > a.value ? d : a), ds[0]);
      const n = (v: number) => f.number(v, ',.3~r');
      return currentMessages().hexSummary({ points: f.number(total), hexagons: plural(ds.length, 'hexagon'), x: n(top.cx), y: n(top.cy), value: hexValueText(s as HexSeries, top, f) });
    }),
  createRenderer: (d: GpuDevice) => new HexbinRenderer(d),
};
