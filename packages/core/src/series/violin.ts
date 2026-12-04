import type { GpuDevice } from '@rsc-gl/gpu';
import type { Formatter } from '../format/format';
import type { MarkItem } from '../marks/instance-mark';
import { strip, type MeshItem } from '../marks/mesh-mark';
import type { PointAttrs } from '../marks/point-mark';
import type { RectAttrs } from '../marks/rect-mark';
import type { DomainValue } from '../scales/scales';
import { resolveColor, withAlpha } from '../theme/colors';
import type { BaseSeriesOptions, Datum } from '../types';
import { listSome, plural, summarizeEach, xText } from '../a11y/describe';
import { currentMessages } from '../i18n/messages';
import { rowsOf } from './cartesian-extra';
import { silverman, strokeTriangles } from './contour';
import { GeomRenderer, type GeomHit, type GeomOutput } from './geom-renderer';
import { toDomainValue, toNumber, toResolvedSeries, uniqueValues, type NormalizedGroup } from './normalize';
import type { DescribeContext, LayoutContext, ResolvedSeries, SeriesDefinition, SeriesPoint } from './types';

/* ------------------------------------------------------------------ kernel density (shared) */

export type KdeKernel = 'gaussian' | 'epanechnikov';

/** Scott's rule-of-thumb bandwidth: 1.06 × standard deviation × n^-1/5. */
export function scott(values: ArrayLike<number>): number {
  const v = Array.from(values).filter(Number.isFinite);
  const n = v.length;
  if (n < 2) return 1;
  const mean = v.reduce((a, b) => a + b, 0) / n;
  const sd = Math.sqrt(v.reduce((a, b) => a + (b - mean) ** 2, 0) / (n - 1));
  return 1.06 * (sd || Math.abs(mean) * 0.1 || 1) * n ** -0.2;
}

export { silverman };

/** A bandwidth from a rule name or a number (non-positive numbers fall back to Silverman's rule). */
export function bandwidthOf(values: ArrayLike<number>, bw: number | 'silverman' | 'scott' | undefined): number {
  if (typeof bw === 'number' && bw > 0) return bw;
  return bw === 'scott' ? scott(values) : silverman(values);
}

/**
 * Kernel density estimate of `sorted` (ascending) at each of `at`: the mean of kernels of width
 * `bandwidth` centered on the values. Gaussian kernels are cut at 4 bandwidths (a relative error
 * under 0.04%), so only nearby values are visited.
 */
export function kernelDensity(sorted: ArrayLike<number>, bandwidth: number, at: ArrayLike<number>, kernel: KdeKernel = 'gaussian'): Float64Array {
  const n = sorted.length;
  const out = new Float64Array(at.length);
  if (!n || !(bandwidth > 0)) return out;
  const reach = kernel === 'gaussian' ? 4 * bandwidth : bandwidth;
  const norm = kernel === 'gaussian' ? 1 / (n * bandwidth * Math.sqrt(2 * Math.PI)) : 0.75 / (n * bandwidth);
  for (let k = 0; k < at.length; k++) {
    const x = at[k];
    // First value within reach (binary search).
    let lo = 0;
    let hi = n;
    while (lo < hi) {
      const m = (lo + hi) >>> 1;
      if (sorted[m] < x - reach) lo = m + 1;
      else hi = m;
    }
    let s = 0;
    for (let i = lo; i < n && sorted[i] <= x + reach; i++) {
      const u = (x - sorted[i]) / bandwidth;
      s += kernel === 'gaussian' ? Math.exp(-0.5 * u * u) : Math.max(0, 1 - u * u);
    }
    out[k] = s * norm;
  }
  return out;
}

function quantile(sorted: ArrayLike<number>, q: number): number {
  const n = sorted.length;
  if (!n) return NaN;
  const pos = (n - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.min(n - 1, lo + 1);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

/** Summary and density curve of one sample. */
export interface DensityStats {
  n: number;
  min: number;
  max: number;
  q1: number;
  median: number;
  q3: number;
  mean: number;
  /** Ends of the whiskers (1.5 IQR, clipped to the data). */
  lowerWhisker: number;
  upperWhisker: number;
  bandwidth: number;
  /** Sample positions of the curve (ascending) and the density at each. */
  at: Float64Array;
  density: Float64Array;
  /** Largest density on the curve. */
  peak: number;
}

/** Stats and a density curve of `samples` points spanning the data plus `cut` bandwidths on each side. */
export function densityStats(values: ArrayLike<number>, o: { bandwidth?: number | 'silverman' | 'scott'; kernel?: KdeKernel; samples?: number; cut?: number } = {}): DensityStats {
  const v = Float64Array.from(Array.from(values).filter(Number.isFinite)).sort();
  const n = v.length;
  const bw = bandwidthOf(v, o.bandwidth);
  const min = n ? v[0] : 0;
  const max = n ? v[n - 1] : 0;
  const cut = Math.max(0, o.cut ?? 2);
  const lo = min - cut * bw;
  const hi = max + cut * bw;
  const m = Math.max(8, Math.round(o.samples ?? 80));
  const at = new Float64Array(m);
  for (let i = 0; i < m; i++) at[i] = hi > lo ? lo + ((hi - lo) * i) / (m - 1) : lo;
  const density = kernelDensity(v, bw, at, o.kernel);
  let peak = 0;
  for (const d of density) if (d > peak) peak = d;
  const q1 = quantile(v, 0.25);
  const q3 = quantile(v, 0.75);
  const iqr = q3 - q1;
  let lw = max;
  let uw = min;
  for (const x of v) {
    if (x >= q1 - 1.5 * iqr && x < lw) lw = x;
    if (x <= q3 + 1.5 * iqr && x > uw) uw = x;
  }
  let sum = 0;
  for (const x of v) sum += x;
  return { n, min, max, q1, median: quantile(v, 0.5), q3, mean: n ? sum / n : NaN, lowerWhisker: lw, upperWhisker: uw, bandwidth: bw, at, density, peak };
}

/** Density at `x` on a curve (linear between samples, 0 outside). */
export function densityAt(st: DensityStats, x: number): number {
  const a = st.at;
  const n = a.length;
  if (!n || x < a[0] || x > a[n - 1]) return 0;
  const step = (a[n - 1] - a[0]) / (n - 1) || 1;
  const k = Math.min(n - 2, Math.max(0, Math.floor((x - a[0]) / step)));
  const t = (x - a[k]) / step;
  return st.density[k] * (1 - t) + st.density[k + 1] * t;
}

/* ------------------------------------------------------------------ violin series */

/**
 * Violin plot: the distribution of values per category drawn as a mirrored kernel density curve,
 * with an optional box (quartiles and whiskers) or quartile lines inside.
 */
export interface ViolinSeriesOptions extends BaseSeriesOptions {
  type: 'violin';
  /** Rows of `{ category, value }` (see `dimension` / `metric`), or one row per category with an array of values. */
  data?: ReadonlyArray<Datum>;
  /** Violins stand on a horizontal category axis ('vertical', default) or lie along a vertical one. */
  layout?: 'vertical' | 'horizontal';
  /** Kernel bandwidth in value units, or a rule. Default 'silverman'. */
  bandwidth?: number | 'silverman' | 'scott';
  /** Kernel shape. Default 'gaussian'. */
  kernel?: KdeKernel;
  /** Points along each curve. Default 80. */
  samples?: number;
  /** How far the curve runs past the smallest and largest value, in bandwidths. Default 2; 0 trims at the data. */
  cut?: number;
  /** Width of a violin as a share of its band. Default 0.9. */
  violinWidth?: number;
  /**
   * What sets each violin's width: 'width' (default) gives every violin the full width; 'area' keeps the
   * densities on one scale, so every violin has the same area; 'count' also scales them by their number of values.
   */
  scale?: 'width' | 'area' | 'count';
  /** Inside each violin: a box with whiskers (default), lines at the quartiles, or nothing. */
  inner?: 'box' | 'quartiles' | 'none';
  /** Mark the median (a dot in the box, a solid line between the quartile lines). Default true. */
  showMedian?: boolean;
  /** Draw both halves (default), or only the start (left / top) or end (right / bottom) half. */
  side?: 'both' | 'start' | 'end';
  /** Opacity of the fill. Default 0.55. */
  fillOpacity?: number;
}

type VOpts = ViolinSeriesOptions;
type VSeries = ResolvedSeries<VOpts>;

const statsOf = (p: SeriesPoint) => p.datum?.__stats as DensityStats | undefined;

/** Groups rows into series (`groupBy`) of categories, each holding its values. */
export function categorySamples(o: BaseSeriesOptions, rows: ReadonlyArray<Datum>, dimDefault = 'category', metricDefault = 'value'): { id: string; label: string; cats: Map<string, { x: DomainValue; values: number[] }> }[] {
  const dim = o.dimension ?? dimDefault;
  const metric = o.metric ?? metricDefault;
  const fields = o.groupBy ? (Array.isArray(o.groupBy) ? o.groupBy : [o.groupBy]) : [];
  const groups = new Map<string, { id: string; label: string; cats: Map<string, { x: DomainValue; values: number[] }> }>();
  for (const r of rows) {
    const g = fields.length ? fields.map((f) => String(r[f] ?? '')).join(' | ') : '';
    let group = groups.get(g);
    if (!group) {
      group = { id: g, label: g, cats: new Map() };
      groups.set(g, group);
    }
    const x = toDomainValue(r[dim]);
    const k = String(x);
    let c = group.cats.get(k);
    if (!c) {
      c = { x, values: [] };
      group.cats.set(k, c);
    }
    const raw = r[metric];
    if (Array.isArray(raw)) {
      for (const v of raw) {
        const n = toNumber(v);
        if (n !== null) c.values.push(n);
      }
    } else {
      const n = toNumber(raw);
      if (n !== null) c.values.push(n);
    }
  }
  return [...groups.values()];
}

class ViolinRenderer extends GeomRenderer {
  protected build(series: VSeries[], ctx: LayoutContext): GeomOutput {
    const meshes: MeshItem[] = [];
    const rects: MarkItem<RectAttrs>[] = [];
    const points: MarkItem<PointAttrs>[] = [];
    const hits: GeomHit[] = [];
    const n = series.length;
    // Shared density scale ('area' / 'count'): the largest peak over every visible violin.
    let peakAll = 0;
    let peakCount = 0;
    for (const s of series)
      for (const p of s.points) {
        const st = statsOf(p);
        if (!st) continue;
        peakAll = Math.max(peakAll, st.peak);
        peakCount = Math.max(peakCount, st.peak * st.n);
      }
    const ink = resolveColor(ctx.theme.textColor, ctx.scheme);
    series.forEach((s, si) => {
      const o = s.options;
      const horizontal = o.layout === 'horizontal';
      const cat = horizontal ? ctx.yAxis(s.yAxisId) : ctx.xAxis(s.xAxisId);
      const val = horizontal ? ctx.xAxis(s.xAxisId) : ctx.yAxis(s.yAxisId);
      if (!cat || !val) return;
      const band = (cat.scale.bandwidth() || cat.scale.step() || 40) / n;
      const half = (band * (o.violinWidth ?? 0.9)) / 2;
      const side = o.side ?? 'both';
      const mode = o.scale ?? 'width';
      // Point in px from (across offset, value).
      const at = (c: number, off: number, v: number): [number, number] => (horizontal ? [val.scale.map(v), c + off] : [c + off, val.scale.map(v)]);
      for (const p of s.points) {
        const st = statsOf(p);
        if (!st || !st.n) continue;
        const start = cat.scale.map(p.x);
        if (!Number.isFinite(start)) continue;
        const c = start + (cat.scale.type === 'band' ? si * band + band / 2 : (si - (n - 1) / 2) * band);
        const peak = mode === 'area' ? peakAll : mode === 'count' ? peakCount : st.peak;
        const k = (mode === 'count' ? st.n : 1) / (peak || 1);
        const lo: number[] = [];
        const hi: number[] = [];
        const mid: number[] = [];
        for (let i = 0; i < st.at.length; i++) {
          const w = half * st.density[i] * k;
          const a = at(c, side === 'end' ? 0 : -w, st.at[i]);
          const b = at(c, side === 'start' ? 0 : w, st.at[i]);
          lo.push(a[0], a[1]);
          hi.push(b[0], b[1]);
          const m = at(c, 0, st.at[i]);
          mid.push(m[0], m[1]);
        }
        const key = `${s.id}|${p.key}`;
        const fill = withAlpha(s.color, (o.fillOpacity ?? 0.55) * s.color[3]);
        const body = strip(lo, hi);
        // Entrance: the violin opens out from its center line.
        meshes.push({ key, seriesIndex: s.index, dataIndex: p.index, triangles: body, color: fill, enter: strip(mid, mid) });
        // Outline: down one side and back up the other.
        const ring: number[] = [...lo];
        for (let i = hi.length - 2; i >= 0; i -= 2) ring.push(hi[i], hi[i + 1]);
        const ringMid: number[] = [...mid];
        for (let i = mid.length - 2; i >= 0; i -= 2) ringMid.push(mid[i], mid[i + 1]);
        meshes.push({ key: `${key}|edge`, seriesIndex: s.index, dataIndex: p.index, triangles: strokeTriangles(ring, 1.25, true), color: s.color, enter: strokeTriangles(ringMid, 1.25, true) });
        const [ax, ay] = at(c, 0, st.max);
        hits.push({ kind: 'mesh', key, series: s, dataIndex: p.index, anchor: { x: ax, y: ay } });

        const inner = o.inner ?? 'box';
        const showMedian = o.showMedian !== false;
        const offOf = (w: number) => (side === 'start' ? -w / 2 : side === 'end' ? w / 2 : 0);
        const bar = (from: number, to: number, thick: number, off: number): RectAttrs => {
          const [x0, y0] = at(c, off - thick / 2, from);
          const [x1, y1] = at(c, off + thick / 2, to);
          return { x: Math.min(x0, x1), y: Math.min(y0, y1), width: Math.max(1, Math.abs(x1 - x0)), height: Math.max(1, Math.abs(y1 - y0)), color: withAlpha(ink, 0.8), radius: 0, corners: 0 };
        };
        const collapse = (r: RectAttrs): RectAttrs => {
          const [mx, my] = at(c, 0, st.median);
          return horizontal ? { ...r, x: mx, width: 0 } : { ...r, y: my, height: 0 };
        };
        if (inner === 'box') {
          const boxW = Math.max(3, Math.min(10, half * 0.16));
          const parts: [string, RectAttrs][] = [
            ['whisker', bar(st.lowerWhisker, st.upperWhisker, 1.25, offOf(boxW))],
            ['box', bar(st.q1, st.q3, boxW, offOf(boxW))],
          ];
          for (const [nm, r] of parts) rects.push({ key: `${key}|${nm}`, seriesIndex: s.index, dataIndex: p.index, value: r, enter: collapse(r) });
          if (showMedian) {
            const [mx, my] = at(c, offOf(boxW), st.median);
            const value: PointAttrs = { x: mx, y: my, size: Math.max(4, boxW * 0.75), color: [1, 1, 1, 1], strokeColor: withAlpha(ink, 0.8), shape: 0 };
            points.push({ key: `${key}|median`, seriesIndex: s.index, dataIndex: p.index, value, enter: { ...value, size: 0 } });
          }
        } else if (inner === 'quartiles') {
          const lines: [string, number, number][] = [
            ['q1', st.q1, 1],
            ['q3', st.q3, 1],
          ];
          if (showMedian) lines.push(['median', st.median, 2]);
          for (const [nm, v, thick] of lines) {
            const w = half * densityAt(st, v) * k;
            const from = side === 'end' ? 0 : -w;
            const to = side === 'start' ? 0 : w;
            const [x0, y0] = at(c, from, v);
            const [x1, y1] = at(c, to, v);
            const r: RectAttrs = horizontal
              ? { x: x0 - thick / 2, y: Math.min(y0, y1), width: thick, height: Math.max(1, Math.abs(y1 - y0)), color: withAlpha(ink, nm === 'median' ? 0.85 : 0.55), radius: 0, corners: 0 }
              : { x: Math.min(x0, x1), y: y0 - thick / 2, width: Math.max(1, Math.abs(x1 - x0)), height: thick, color: withAlpha(ink, nm === 'median' ? 0.85 : 0.55), radius: 0, corners: 0 };
            const [cx, cy] = at(c, 0, v);
            rects.push({ key: `${key}|${nm}`, seriesIndex: s.index, dataIndex: p.index, value: r, enter: horizontal ? { ...r, y: cy, height: 0 } : { ...r, x: cx, width: 0 } });
          }
        } else if (showMedian) {
          const [mx, my] = at(c, 0, st.median);
          const value: PointAttrs = { x: mx, y: my, size: 6, color: [1, 1, 1, 1], strokeColor: withAlpha(ink, 0.8), shape: 0 };
          points.push({ key: `${key}|median`, seriesIndex: s.index, dataIndex: p.index, value, enter: { ...value, size: 0 } });
        }
      }
    });
    return { meshes, rects, points, hits, rectStyle: { hoverGrow: 0 } };
  }
}

const num = (s: ResolvedSeries, f: Formatter) => (v: number) => f.number(v, s.options.numberFormat ?? ',.4~r');

/** "n 120 · median 4.2 · IQR 3.1–5.6 · range 0.8–9.9", shared by violins and ridgelines. */
export function distributionText(s: ResolvedSeries, st: DensityStats, f: Formatter): string {
  const n = num(s, f);
  return `n ${f.number(st.n)} · median ${n(st.median)} · IQR ${n(st.q1)}–${n(st.q3)} · range ${n(st.min)}–${n(st.max)}`;
}

/** Spoken summary of a sample's distribution. */
export function distributionSentence(s: ResolvedSeries, st: DensityStats, f: Formatter): string {
  const n = num(s, f);
  // Skew: where the median sits between the quartiles.
  const skew = st.q3 > st.q1 ? (st.median - st.q1) / (st.q3 - st.q1) : 0.5;
  return currentMessages().distribution({ values: plural(st.n, 'value', f), median: n(st.median), q1: n(st.q1), q3: n(st.q3), min: n(st.min), max: n(st.max), skew: skew < 0.35 ? 'high' : skew > 0.65 ? 'low' : undefined });
}

/** Normalizes rows into one series per group with a point (and density) per category. */
export function densitySeries<O extends BaseSeriesOptions & { bandwidth?: number | 'silverman' | 'scott'; kernel?: KdeKernel; samples?: number; cut?: number }>(
  o: O,
  ctx: Parameters<SeriesDefinition<O>['normalize']>[1],
  prefix: string,
): ResolvedSeries<O>[] {
  const groups = categorySamples(o, rowsOf(o, ctx));
  const base = o.id ?? `${prefix}-${ctx.nextIndex()}`;
  const ng: NormalizedGroup[] = groups.map((g) => ({
    id: g.id || base,
    label: g.label || o.label || o.metric || 'Value',
    points: [...g.cats.values()].map((c, i) => {
      const st = densityStats(c.values, o);
      return { key: String(c.x), index: i, x: c.x, y: st.n ? st.median : null, datum: { category: c.x, n: st.n, min: st.min, q1: st.q1, median: st.median, q3: st.q3, max: st.max, mean: st.mean, __stats: st } };
    }),
  }));
  return toResolvedSeries(o, ng, ctx, 'area');
}

/** Categories on one axis, the extent of every curve on the other. */
export function densityRequirements(series: ResolvedSeries[], horizontal: boolean) {
  const cats: DomainValue[] = [];
  const vals: number[] = [];
  for (const s of series)
    for (const p of s.points) {
      cats.push(p.x);
      const st = statsOf(p);
      if (st && st.n) vals.push(st.at[0], st.at[st.at.length - 1]);
    }
  const cat = { values: uniqueValues(cats), preferredType: 'band' as const, requiresBand: true };
  const val = { values: vals, preferredType: 'linear' as const };
  return horizontal ? { x: val, y: cat } : { x: cat, y: val };
}

/** Item sentence shared by violins and ridgelines. */
export function describeDistribution(s: ResolvedSeries, p: SeriesPoint, f: Formatter, ctx?: DescribeContext): string {
  const st = statsOf(p);
  const name = xText(s, p.x, ctx);
  if (!st || !st.n) return currentMessages().itemNoValues(name);
  return `${name}: ${distributionSentence(s, st, f)}`;
}

/** Chart summary shared by violins and ridgelines. */
export function summarizeDistributions(series: ResolvedSeries[], f: Formatter, ctx: DescribeContext | undefined, noun: string): string {
  return summarizeEach(series, (s) => {
    const pts = s.points.filter((p) => (statsOf(p)?.n ?? 0) > 0);
    const m = currentMessages();
    if (!pts.length) return m.seriesNoValues(s.label);
    const med = (p: SeriesPoint) => statsOf(p)!.median;
    const hi = pts.reduce((a, p) => (med(p) > med(a) ? p : a));
    const lo = pts.reduce((a, p) => (med(p) < med(a) ? p : a));
    const wide = pts.reduce((a, p) => (statsOf(p)!.q3 - statsOf(p)!.q1 > statsOf(a)!.q3 - statsOf(a)!.q1 ? p : a));
    const n = num(s, f);
    return m.distributionSummary({
      count: plural(pts.length, noun),
      series: s.label,
      names: listSome(pts.map((p) => xText(s, p.x, ctx)), 6),
      highest: n(med(hi)),
      highestAt: xText(s, hi.x, ctx),
      lowest: n(med(lo)),
      lowestAt: xText(s, lo.x, ctx),
      widest: xText(s, wide.x, ctx),
    });
  });
}

export const violinSeries: SeriesDefinition<VOpts> = {
  type: 'violin',
  coordinates: 'cartesian',
  normalize: (o, ctx) => densitySeries(o, ctx, 'violin'),
  requirements: (series) => densityRequirements(series, series.some((s) => s.options.layout === 'horizontal')),
  formatValue(s, p, f) {
    const st = statsOf(p);
    if (!st || !st.n) return 'no values';
    // Horizontal violins have no category header (the x axis holds the values): name it here.
    return `${s.options.layout === 'horizontal' ? `${String(p.x)}: ` : ''}${distributionText(s, st, f)}`;
  },
  describeItem: (s, p, f, ctx) => describeDistribution(s, p, f, ctx),
  summarize: (series, f, ctx) => currentMessages().kindSummary('violin', summarizeDistributions(series, f, ctx, 'distribution')),
  createRenderer: (d: GpuDevice) => new ViolinRenderer(d),
};
