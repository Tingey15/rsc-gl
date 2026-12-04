import type { GpuDevice } from '@rsc-gl/gpu';
import type { Formatter, NumberFormat } from '../format/format';
import type { MarkItem } from '../marks/instance-mark';
import type { RectAttrs } from '../marks/rect-mark';
import { resolveColor, withAlpha } from '../theme/colors';
import type { BaseSeriesOptions, ColorInput, Datum, TooltipItem } from '../types';
import { GeomRenderer, type GeomHit, type GeomLine, type GeomOutput } from './geom-renderer';
import { toResolvedSeries, type NormalizedGroup } from './normalize';
import type { LayoutContext, ResolvedSeries, SeriesDefinition, SeriesPoint } from './types';
import { currentMessages } from '../i18n/messages';

/* ---------------------------------------------------------------- options */

export type HistogramBinMethod = 'sturges' | 'scott' | 'freedman-diaconis' | 'sqrt';
export type HistogramNormalize = 'count' | 'percent' | 'density';

export interface HistogramDensityCurveOptions {
  /** Kernel bandwidth in data units. Default: Silverman's rule of thumb. */
  bandwidth?: number;
  /** Line color. Default: the text color for one series, the series color for groups. */
  color?: ColorInput;
  /** Line width in px. Default 2. */
  width?: number;
  /** Number of points the curve is evaluated at. Default 96. */
  points?: number;
}

export interface HistogramSeriesOptions extends Omit<BaseSeriesOptions, 'type' | 'data'> {
  type: 'histogram';
  /**
   * Raw values: a number array or a typed array (e.g. `Float64Array`), or rows whose
   * `metric` field (default `value`) holds the value. `dataKey` reads the chart dataset.
   */
  data?: ReadonlyArray<number | null | Datum> | ArrayLike<number>;
  /** Bin count, or explicit bin edges (thresholds). Default: from `binMethod`. */
  bins?: number | ReadonlyArray<number>;
  /** Rule that picks the bin count when `bins` is not a number. Default 'sturges'. */
  binMethod?: HistogramBinMethod;
  /** Value range to bin; values outside are ignored. Default: the data extent. */
  domain?: [number, number];
  /** Round bin edges to nice numbers (the count is then approximate). Default true unless `domain` is set. */
  nice?: boolean;
  /** Gap between neighbouring bins in px. Default 1. */
  binGap?: number;
  /** Bar height: raw counts, the share of all values, or a probability density. Default 'count'. */
  normalize?: HistogramNormalize;
  /** Each bin adds up every bin to its left. */
  cumulative?: boolean;
  /** Groups (`groupBy`) drawn over each other (at 60% opacity) or stacked. Default 'overlay'. */
  layout?: 'overlay' | 'stacked';
  /** Overlays a kernel density estimate, scaled to the bar units. */
  densityCurve?: boolean | HistogramDensityCurveOptions;
  /** Radius of the top corners in px. Default 0. */
  borderRadius?: number;
  /** Number format for bin edges in tooltips. */
  binFormat?: NumberFormat;
}

/** Datum attached to every bin (tooltips, click handlers, custom renderers). */
export interface HistogramDatum extends Datum {
  x0: number;
  x1: number;
  count: number;
  cumulativeCount: number;
  /** Share of the total (of the group, or of all groups when stacked). */
  share: number;
  cumulativeShare: number;
  density: number;
  /** Bar height in the chosen `normalize` units. */
  value: number;
  group: string | null;
}

type HOpts = HistogramSeriesOptions & BaseSeriesOptions;

/* ---------------------------------------------------------------- binning */

export interface HistogramGroupBins {
  /** Group key (`groupBy` value), or null without grouping. */
  key: string | null;
  values: ArrayLike<number>;
  counts: Float64Array;
  /** Values that fell inside the binned range. */
  total: number;
}

export interface HistogramBins {
  /** Bin edges, one more than the bin count. Empty when there are no values. */
  edges: Float64Array;
  groups: HistogramGroupBins[];
}

export interface BinOptions {
  bins?: number | ReadonlyArray<number>;
  binMethod?: HistogramBinMethod;
  domain?: [number, number];
  nice?: boolean;
}

const MAX_BINS = 5000;
const SAMPLE = 65536;

/** Finite min / max / count / sum / sum of squares over several arrays (one tight loop each). */
function stats(arrays: ArrayLike<number>[]) {
  let lo = Infinity;
  let hi = -Infinity;
  let n = 0;
  let sum = 0;
  let sq = 0;
  for (const a of arrays) {
    for (let i = 0, len = a.length; i < len; i++) {
      const v = a[i];
      if (v - v !== 0) continue; // NaN and ±Infinity
      if (v < lo) lo = v;
      if (v > hi) hi = v;
      n++;
      sum += v;
      sq += v * v;
    }
  }
  const mean = n ? sum / n : 0;
  const sd = n > 1 ? Math.sqrt(Math.max(0, (sq - n * mean * mean) / (n - 1))) : 0;
  return { lo, hi, n, sd };
}

/** Interquartile range from an evenly strided sample (exact below 64K values). */
function iqrOf(arrays: ArrayLike<number>[], n: number): number {
  const stride = Math.max(1, Math.ceil(n / SAMPLE));
  const out = new Float64Array(Math.min(n, SAMPLE + arrays.length));
  let m = 0;
  let k = 0;
  for (const a of arrays) {
    for (let i = 0, len = a.length; i < len; i++) {
      const v = a[i];
      if (v - v !== 0) continue;
      if (k++ % stride === 0 && m < out.length) out[m++] = v;
    }
  }
  const s = out.subarray(0, m).sort();
  const q = (p: number) => {
    const pos = (m - 1) * p;
    const i = Math.floor(pos);
    return m ? s[i] + (s[Math.min(m - 1, i + 1)] - s[i]) * (pos - i) : 0;
  };
  return q(0.75) - q(0.25);
}

/** Bin count suggested by a rule. */
export function binCount(method: HistogramBinMethod, n: number, lo: number, hi: number, sd: number, iqr: () => number): number {
  if (n <= 1 || !(hi > lo)) return 1;
  let k: number;
  if (method === 'sqrt') k = Math.ceil(Math.sqrt(n));
  else if (method === 'scott') k = sd > 0 ? Math.ceil((hi - lo) / (3.49 * sd * Math.cbrt(1 / n))) : 1;
  else if (method === 'freedman-diaconis') {
    const r = iqr();
    k = r > 0 ? Math.ceil((hi - lo) / (2 * r * Math.cbrt(1 / n))) : Math.ceil(Math.log2(n)) + 1;
  } else k = Math.ceil(Math.log2(n)) + 1;
  return Math.max(1, Math.min(1000, k));
}

/** Nice, evenly spaced edges covering [lo, hi] with about `count` bins. */
export function niceEdges(lo: number, hi: number, count: number): Float64Array {
  const raw = (hi - lo) / Math.max(1, count);
  const power = Math.floor(Math.log10(raw));
  const err = raw / 10 ** power;
  const f = err >= Math.sqrt(50) ? 10 : err >= Math.sqrt(10) ? 5 : err >= Math.sqrt(2) ? 2 : 1;
  // Integer arithmetic on the step keeps edges like 0.1, 0.2, 0.3 exact.
  const inv = power < 0 ? 10 ** -power / f : 0;
  const step = power < 0 ? 0 : f * 10 ** power;
  const scaledLo = inv ? lo * inv : lo / step;
  const scaledHi = inv ? hi * inv : hi / step;
  const i0 = Math.floor(scaledLo + 1e-9 * Math.max(1, Math.abs(scaledLo)));
  let i1 = Math.ceil(scaledHi - 1e-9 * Math.max(1, Math.abs(scaledHi)));
  if (i1 <= i0) i1 = i0 + 1;
  const out = new Float64Array(Math.min(MAX_BINS, i1 - i0) + 1);
  for (let i = 0; i < out.length; i++) out[i] = inv ? (i0 + i) / inv : (i0 + i) * step;
  return out;
}

function uniformEdges(lo: number, hi: number, count: number): Float64Array {
  const out = new Float64Array(count + 1);
  for (let i = 0; i <= count; i++) out[i] = i === count ? hi : lo + ((hi - lo) * i) / count;
  return out;
}

/** Bin edges for one or more value arrays (groups share edges). */
export function computeEdges(arrays: ArrayLike<number>[], o: BinOptions = {}): { edges: Float64Array; range: [number, number] } {
  const st = stats(arrays);
  const thresholds = Array.isArray(o.bins) ? [...(o.bins as number[])].filter(Number.isFinite).sort((a, b) => a - b) : null;
  let lo = o.domain?.[0] ?? st.lo;
  let hi = o.domain?.[1] ?? st.hi;
  if (thresholds?.length && !o.domain) {
    lo = Math.min(lo, thresholds[0]);
    hi = Math.max(hi, thresholds[thresholds.length - 1]);
  }
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) return { edges: new Float64Array(0), range: [0, 0] };
  if (hi < lo) [lo, hi] = [hi, lo];
  if (thresholds) {
    const inner = thresholds.filter((t) => t > lo && t < hi);
    const edges = Float64Array.from(hi > lo ? [lo, ...inner, hi] : [lo - 0.5, lo + 0.5]);
    return { edges, range: [edges[0], edges[edges.length - 1]] };
  }
  const count = Math.max(
    1,
    Math.min(
      MAX_BINS,
      typeof o.bins === 'number' && o.bins > 0 ? Math.round(o.bins) : binCount(o.binMethod ?? 'sturges', st.n, lo, hi, st.sd, () => iqrOf(arrays, st.n)),
    ),
  );
  const range: [number, number] = [lo, hi];
  if (hi === lo) {
    lo -= 0.5;
    hi += 0.5;
  }
  const nice = o.nice ?? !o.domain;
  return { edges: nice ? niceEdges(lo, hi, count) : uniformEdges(lo, hi, count), range: o.domain ? range : [Math.min(range[0], lo), Math.max(range[1], hi)] };
}

/**
 * Counts values into bins. Uniform edges use one multiply per value; uneven
 * edges a binary search. No per-value allocation, so 1M values take a few ms.
 */
export function countBins(
  values: ArrayLike<number>,
  edges: Float64Array,
  range: [number, number] = [edges[0], edges[edges.length - 1]],
  uniform = isUniform(edges),
): { counts: Float64Array; total: number } {
  const nb = edges.length - 1;
  const counts = new Float64Array(Math.max(0, nb));
  if (nb < 1) return { counts, total: 0 };
  const lo = range[0];
  const hi = range[1];
  const e0 = edges[0];
  const scale = nb / (edges[nb] - e0);
  let total = 0;
  for (let i = 0, len = values.length; i < len; i++) {
    const v = values[i];
    if (!(v >= lo && v <= hi)) continue; // also skips NaN
    let k: number;
    if (uniform) {
      k = Math.floor((v - e0) * scale);
      if (k >= nb) k = nb - 1;
      else if (k < 0) k = 0;
      // Floating point: settle values that sit exactly on an edge.
      if (k < nb - 1 && v >= edges[k + 1]) k++;
      else if (k > 0 && v < edges[k]) k--;
    } else {
      let a = 0;
      let b = nb;
      while (a < b) {
        const m = (a + b) >>> 1;
        if (edges[m + 1] <= v) a = m + 1;
        else b = m;
      }
      k = a >= nb ? nb - 1 : a;
    }
    counts[k]++;
    total++;
  }
  return { counts, total };
}

function isUniform(edges: Float64Array): boolean {
  const nb = edges.length - 1;
  if (nb < 2) return true;
  const w = (edges[nb] - edges[0]) / nb;
  for (let i = 1; i < nb; i++) if (Math.abs(edges[i] - edges[0] - w * i) > Math.abs(w) * 1e-6) return false;
  return true;
}

/** Bins one array of values: `{ edges, counts, total }`. */
export function binValues(values: ArrayLike<number>, o: BinOptions = {}): { edges: Float64Array; counts: Float64Array; total: number } {
  const { edges, range } = computeEdges([values], o);
  return { edges, ...countBins(values, edges, range) };
}

/* ---------------------------------------------------------------- sources + cache */

interface Source {
  groups: { key: string | null; values: ArrayLike<number> }[];
}

/** Typed arrays, and plain arrays whose leading entries are numbers or gaps. */
function isNumeric(d: unknown): d is ArrayLike<number> {
  if (ArrayBuffer.isView(d)) return true;
  if (!Array.isArray(d)) return false;
  for (let i = 0; i < Math.min(d.length, 16); i++) if (d[i] !== null && d[i] !== undefined && typeof d[i] !== 'number') return false;
  return true;
}

/** Arrays up to this length are hashed in full; longer ones are sampled. */
const FULL_HASH_MAX = 10_000;

const hashBits = new Float64Array(1);
const hashWords = new Uint32Array(hashBits.buffer);

/** FNV-1a style mix of one value (numbers by their bits, anything else by its text). */
function mix(h: number, v: unknown): number {
  if (typeof v === 'number') {
    hashBits[0] = v;
    h = Math.imul(h ^ hashWords[0], 0x01000193);
    return Math.imul(h ^ hashWords[1], 0x01000193);
  }
  const t = v === undefined ? '\u0000u' : v === null ? '\u0000n' : String(v);
  for (let i = 0; i < t.length; i++) h = Math.imul(h ^ t.charCodeAt(i), 0x01000193);
  return Math.imul(h ^ 0xff, 0x01000193);
}

/**
 * Change detector for the cache (which is already keyed by the data array's reference): the length plus a
 * hash of every value when there are at most 10,000, else a strided sample of about 25 values. A large
 * array edited in place may keep its stamp: pass a new array (or a new typed array) after changing one.
 */
function stampOf(arr: ArrayLike<unknown>, fields: string[]): string {
  const n = arr.length;
  const step = n <= FULL_HASH_MAX ? 1 : Math.max(1, Math.floor(n / 24));
  let h = 0x811c9dc5;
  const at = (i: number) => {
    const v = arr[i];
    if (v && typeof v === 'object') for (const f of fields) h = mix(h, (v as Datum)[f]);
    else h = mix(h, v);
  };
  for (let i = 0; i < n; i += step) at(i);
  if (n) at(n - 1);
  return `${n},${step},${h >>> 0}`;
}

type DataCtx = { data?: ReadonlyArray<Datum>; dataset?: ReadonlyArray<Datum> };

/** The array the values come from: numeric data, own rows, the dataset (`dataKey`) or the chart rows. */
function ownerOf(o: HOpts, ctx: DataCtx): { owner: ArrayLike<unknown> | undefined; numeric: boolean } {
  const raw = o.data as unknown;
  if (raw && isNumeric(raw) && (raw.length > 0 || ArrayBuffer.isView(raw) || !o.metric)) return { owner: raw, numeric: true };
  const rows = Array.isArray(raw) && raw.length ? (raw as Datum[]) : o.dataKey && ctx.dataset ? ctx.dataset : ctx.data;
  return { owner: rows, numeric: false };
}

function sourceOf(o: HOpts, ctx: DataCtx): Source {
  const { owner, numeric } = ownerOf(o, ctx);
  if (numeric) {
    const raw = owner as ArrayLike<number>;
    // Plain arrays may hold nulls: copy once into a typed array (NaN for gaps).
    const values = ArrayBuffer.isView(raw) ? raw : Float64Array.from(raw as ArrayLike<number | null>, (v) => (typeof v === 'number' ? v : NaN));
    return { groups: [{ key: null, values }] };
  }
  const rows = (owner ?? []) as ReadonlyArray<Datum>;
  const field = o.dataKey ?? o.metric ?? 'value';
  const groupFields = o.groupBy ? (Array.isArray(o.groupBy) ? o.groupBy : [o.groupBy]) : [];
  const byGroup = new Map<string | null, number[]>();
  for (const r of rows) {
    const g = groupFields.length ? groupFields.map((f) => String(r[f] ?? '')).join(' | ') : null;
    let list = byGroup.get(g);
    if (!list) byGroup.set(g, (list = []));
    const v = r[field];
    list.push(typeof v === 'number' ? v : v === null || v === undefined || v === '' ? NaN : Number(v));
  }
  if (!byGroup.size) byGroup.set(null, []);
  return { groups: [...byGroup].map(([key, list]) => ({ key, values: Float64Array.from(list) })) };
}

interface CacheEntry {
  stamp: string;
  bins: HistogramBins;
  range: [number, number];
  kde: Map<string, Curve>;
}

const cache = new WeakMap<object, Map<string, CacheEntry>>();

function binsKey(o: HOpts): string {
  return JSON.stringify([o.bins ?? null, o.binMethod ?? null, o.domain ?? null, o.nice ?? null, o.dataKey ?? null, o.metric ?? null, o.groupBy ?? null]);
}

function entryOf(o: HOpts, ctx: DataCtx): CacheEntry {
  const { owner, numeric } = ownerOf(o, ctx);
  const key = binsKey(o);
  const fields = numeric ? [] : [o.dataKey ?? o.metric ?? 'value', ...(o.groupBy ? (Array.isArray(o.groupBy) ? o.groupBy : [o.groupBy]) : [])];
  const stamp = owner ? stampOf(owner, fields) : '';
  const perOwner = owner ? cache.get(owner) : undefined;
  const hit = perOwner?.get(key);
  if (hit && hit.stamp === stamp) return hit;
  const src = sourceOf(o, ctx);
  const arrays = src.groups.map((g) => g.values);
  const { edges, range } = computeEdges(arrays, o);
  const uniform = !Array.isArray(o.bins);
  const groups = src.groups.map((g) => ({ key: g.key, values: g.values, ...countBins(g.values, edges, range, uniform) }));
  const entry: CacheEntry = { stamp, bins: { edges, groups }, range, kde: new Map() };
  if (owner && owner.length) {
    const m = perOwner ?? new Map<string, CacheEntry>();
    if (m.size >= 8) m.delete(m.keys().next().value!);
    m.set(key, entry);
    cache.set(owner, m);
  }
  return entry;
}

/**
 * Bins the values of a histogram series (edges shared by every group). Results are
 * cached per data array and refreshed when its length or values change (every value is checked up to
 * 10,000; above that a sample is, so give a large array edited in place a new reference).
 */
export function histogramBins(o: Omit<HistogramSeriesOptions, 'type'> & { type?: string }, ctx: DataCtx = {}): HistogramBins {
  return entryOf(o as HOpts, ctx).bins;
}

/* ---------------------------------------------------------------- density curve */

interface Curve {
  xs: Float64Array;
  /** Probability density (integrates to 1 over the data). */
  density: Float64Array;
  /** Cumulative probability. */
  cdf: Float64Array;
}

const GRID = 512;

/** Gaussian KDE evaluated on `m` points over [lo, hi], via a fine pre-binned grid (fast for 1M values). */
export function kernelDensity(values: ArrayLike<number>, lo: number, hi: number, m = 96, bandwidth?: number): Curve {
  const xs = new Float64Array(m);
  const density = new Float64Array(m);
  const cdf = new Float64Array(m);
  for (let j = 0; j < m; j++) xs[j] = lo + ((hi - lo) * j) / Math.max(1, m - 1);
  if (!(hi > lo)) return { xs, density, cdf };
  const grid = new Float64Array(GRID);
  const gw = (hi - lo) / GRID;
  let n = 0;
  let sum = 0;
  let sq = 0;
  for (let i = 0, len = values.length; i < len; i++) {
    const v = values[i];
    if (!(v >= lo && v <= hi)) continue;
    let k = Math.floor((v - lo) / gw);
    if (k >= GRID) k = GRID - 1;
    grid[k]++;
    n++;
    sum += v;
    sq += v * v;
  }
  if (!n) return { xs, density, cdf };
  const mean = sum / n;
  const sd = n > 1 ? Math.sqrt(Math.max(0, (sq - n * mean * mean) / (n - 1))) : 0;
  // IQR from the grid's cumulative counts.
  const quant = (p: number) => {
    const target = p * n;
    let acc = 0;
    for (let k = 0; k < GRID; k++) {
      if (acc + grid[k] >= target) return lo + (k + (grid[k] ? (target - acc) / grid[k] : 0)) * gw;
      acc += grid[k];
    }
    return hi;
  };
  const iqr = quant(0.75) - quant(0.25);
  const spread = Math.min(sd, iqr > 0 ? iqr / 1.34 : sd) || sd;
  let h = bandwidth ?? 0.9 * spread * n ** -0.2;
  if (!(h > 0)) h = (hi - lo) / 50;
  const norm = 1 / (n * h * Math.sqrt(2 * Math.PI));
  const reach = Math.ceil((4 * h) / gw);
  for (let j = 0; j < m; j++) {
    const x = xs[j];
    const c = Math.floor((x - lo) / gw);
    let d = 0;
    for (let k = Math.max(0, c - reach); k <= Math.min(GRID - 1, c + reach); k++) {
      if (!grid[k]) continue;
      const u = (x - (lo + (k + 0.5) * gw)) / h;
      d += grid[k] * Math.exp(-0.5 * u * u);
    }
    density[j] = d * norm;
    cdf[j] = j ? cdf[j - 1] + ((density[j] + density[j - 1]) / 2) * (xs[j] - xs[j - 1]) : 0;
  }
  return { xs, density, cdf };
}

/* ---------------------------------------------------------------- series */

type HistSeries = ResolvedSeries<HOpts> & { curve?: { xs: Float64Array; ys: Float64Array } };

const curveOptions = (o: HOpts): HistogramDensityCurveOptions | null => (o.densityCurve ? (typeof o.densityCurve === 'object' ? o.densityCurve : {}) : null);

/** Tooltip text: "20–30: 1,234 (12.3%)". */
export function formatHistogramValue(s: ResolvedSeries, p: SeriesPoint, f: Formatter): string {
  const o = s.options as HOpts;
  const d = p.datum as HistogramDatum | undefined;
  if (!d) return '';
  const edge = (v: number) => f.number(v, o.binFormat);
  const range = o.cumulative ? `≤ ${edge(d.x1)}` : `${edge(d.x0)}–${edge(d.x1)}`;
  const count = f.number(o.cumulative ? d.cumulativeCount : d.count);
  const pct = f.number(o.cumulative ? d.cumulativeShare : d.share, '.1%');
  if (o.valueFormatter) return `${range}: ${o.valueFormatter(p.y, { location: 'tooltip', dataIndex: p.index, seriesId: s.id })}`;
  const mode = o.normalize ?? 'count';
  if (mode === 'percent') return `${range}: ${pct} (${count})`;
  if (mode === 'density' && !o.cumulative) return `${range}: ${f.number(d.density, o.numberFormat ?? '.3~g')} (${count}, ${pct})`;
  return `${range}: ${count} (${pct})`;
}

class HistogramRenderer extends GeomRenderer {
  protected override autoPatterns = 'series' as const;
  protected build(series: HistSeries[], ctx: LayoutContext): GeomOutput {
    const rects: MarkItem<RectAttrs>[] = [];
    const hits: GeomHit[] = [];
    const lines: GeomLine[] = [];
    const overlaid = series.filter((s) => s.options.layout !== 'stacked').length;
    for (const s of series) {
      const xa = ctx.xAxis(s.xAxisId);
      const ya = ctx.yAxis(s.yAxisId);
      if (!xa || !ya) continue;
      const o = s.options;
      const gapPx = Math.max(0, o.binGap ?? 1);
      const radius = o.borderRadius ?? 0;
      const color = withAlpha(s.color, o.opacity ?? (o.layout !== 'stacked' && overlaid > 1 ? 0.6 : 1));
      for (const p of s.points) {
        const d = p.datum as HistogramDatum;
        const a = xa.scale.map(d.x0);
        const b = xa.scale.map(d.x1);
        const left = Math.min(a, b);
        const w = Math.abs(b - a);
        const gap = Math.min(gapPx, w / 3);
        const yTop = ya.scale.map(p.y1 ?? p.y ?? 0);
        const yBase = ya.scale.map(p.y0 ?? 0);
        const top = Math.min(yTop, yBase);
        const value: RectAttrs = {
          x: left + gap / 2,
          y: top,
          width: Math.max(0.5, w - gap),
          height: Math.abs(yBase - yTop),
          color: p.color ?? color,
          radius,
          corners: radius ? 3 : 0,
        };
        // Keys follow the bin index, so changing the bin count slides and resizes the bars.
        const key = `${s.id}|${p.key}`;
        rects.push({ key, seriesIndex: s.index, dataIndex: p.index, value, enter: { ...value, y: yBase, height: 0 } });
        hits.push({ kind: 'rect', key, series: s, dataIndex: p.index, anchor: { x: left + w / 2, y: top } });
      }
      const co = curveOptions(o);
      if (co && s.curve) {
        const c = co.color ? resolveColor(co.color, ctx.scheme) : series.length === 1 ? withAlpha(resolveColor(ctx.theme.textColor), 0.85) : s.color;
        const { xs, ys } = s.curve;
        const points = Array.from(xs, (x, j) => ({ key: `k${j}`, x: xa.scale.map(x), y: ya.scale.map(ys[j]) }));
        lines.push({ key: `${s.id}|density`, points, style: { color: c, width: co.width ?? 2, dash: [], alternateDash: [], opacity: 1 } });
      }
    }
    const axisItems = (_index: number, value: unknown): TooltipItem[] => {
      const out: TooltipItem[] = [];
      for (const s of series) {
        const p = s.points.find((pt) => String(pt.x) === String(value));
        if (p)
          out.push({
            seriesId: s.id,
            seriesLabel: s.label,
            dataIndex: p.index,
            color: s.colorCss,
            value: p.y,
            formattedValue: formatHistogramValue(s, p, ctx.formatter),
            datum: p.datum,
          });
      }
      return out;
    };
    return { rects, hits, lines, axisItems, rectStyle: { hoverGrow: 0 } };
  }
}

export const histogramSeries: SeriesDefinition<HOpts> = {
  type: 'histogram',
  coordinates: 'cartesian',
  normalize(o, ctx) {
    const entry = entryOf(o, ctx);
    const { edges, groups } = entry.bins;
    const nb = Math.max(0, edges.length - 1);
    const mode = o.normalize ?? 'count';
    const stacked = o.layout === 'stacked';
    const grand = groups.reduce((acc, g) => acc + g.total, 0);
    const baseId = o.id ?? `histogram-${ctx.nextIndex()}`;
    const out: NormalizedGroup[] = groups.map((g) => {
      const denom = (stacked ? grand : g.total) || 1;
      const points: SeriesPoint[] = [];
      let run = 0;
      for (let i = 0; i < nb; i++) {
        const c = g.counts[i];
        run += c;
        const x0 = edges[i];
        const x1 = edges[i + 1];
        const share = c / denom;
        const cumulativeShare = run / denom;
        const density = x1 > x0 ? share / (x1 - x0) : 0;
        const y = mode === 'count' ? (o.cumulative ? run : c) : mode === 'percent' || o.cumulative ? (o.cumulative ? cumulativeShare : share) : density;
        const datum: HistogramDatum = { x0, x1, count: c, cumulativeCount: run, share, cumulativeShare, density, value: y, group: g.key };
        points.push({ key: `bin${i}`, index: i, x: (x0 + x1) / 2, y, y0: 0, y1: y, datum });
      }
      return { id: g.key ?? baseId, label: g.key ?? o.label ?? o.dataKey ?? o.metric ?? 'Count', points };
    });
    const series = toResolvedSeries(o, out, ctx, 'rect') as HistSeries[];
    const co = curveOptions(o);
    if (co && nb > 0) {
      const lo = edges[0];
      const hi = edges[nb];
      const binW = (hi - lo) / nb;
      series.forEach((s, gi) => {
        const g = groups[gi];
        const ck = `${g.key}|${co.bandwidth ?? ''}|${co.points ?? ''}`;
        let curve = entry.kde.get(ck);
        if (!curve) entry.kde.set(ck, (curve = kernelDensity(g.values, lo, hi, Math.max(8, Math.min(1024, co.points ?? 96)), co.bandwidth)));
        const weight = g.total / ((stacked ? grand : g.total) || 1);
        const src = o.cumulative ? curve.cdf : curve.density;
        const k = mode === 'count' ? g.total * (o.cumulative ? 1 : binW) : o.cumulative ? weight : mode === 'percent' ? weight * binW : weight;
        s.curve = { xs: curve.xs, ys: src.map((v) => v * k) };
      });
    }
    return series;
  },
  process(series) {
    // Stacked groups accumulate per bin; overlaid groups start at zero.
    const acc = new Map<string, number>();
    for (const s of series) {
      const stacked = s.options.layout === 'stacked';
      for (const p of s.points) {
        const v = p.y ?? 0;
        if (!stacked) {
          p.y0 = 0;
          p.y1 = v;
          continue;
        }
        const k = `${s.xAxisId}|${s.yAxisId}|${(p.datum as HistogramDatum).x0}`;
        const base = acc.get(k) ?? 0;
        p.y0 = base;
        p.y1 = base + v;
        acc.set(k, base + v);
      }
    }
  },
  requirements(series) {
    const xs: number[] = [];
    const ys: number[] = [0];
    for (const s of series as HistSeries[]) {
      const first = s.points[0]?.datum as HistogramDatum | undefined;
      const last = s.points[s.points.length - 1]?.datum as HistogramDatum | undefined;
      if (first && last) xs.push(first.x0, last.x1);
      if (s.hidden) continue;
      for (const p of s.points) ys.push(p.y1 ?? p.y ?? 0);
      if (s.curve) for (const v of s.curve.ys) ys.push(v);
    }
    return { x: { values: xs, preferredType: 'linear' }, y: { values: ys, preferredType: 'linear', includeZero: true } };
  },
  formatValue: formatHistogramValue,
  describeItem(s, p, f) {
    const d = p.datum as HistogramDatum | undefined;
    if (!d) return s.label;
    const e = (v: number) => f.number(v, s.options.binFormat);
    const m = currentMessages();
    const range = s.options.cumulative ? m.upTo(e(d.x1)) : m.range(e(d.x0), e(d.x1));
    const count = s.options.cumulative ? d.cumulativeCount : d.count;
    return m.histogramItem({ series: s.label, range, values: m.values(f.number(count), count), share: f.number(s.options.cumulative ? d.cumulativeShare : d.share, '.1%') });
  },
  summarize(series, f) {
    return series
      .map((s) => {
        const ds = s.points.map((p) => p.datum as HistogramDatum);
        const m = currentMessages();
        if (!ds.length) return m.seriesNoValues(s.label);
        const total = ds.reduce((a, d) => a + d.count, 0);
        const top = ds.reduce((a, d) => (d.count > a.count ? d : a), ds[0]);
        const e = (v: number) => f.number(v, s.options.binFormat);
        return m.histogramSummary({
          series: s.label,
          values: f.number(total),
          bins: String(ds.length),
          from: e(ds[0].x0),
          to: e(ds[ds.length - 1].x1),
          largest: m.range(e(top.x0), e(top.x1)),
          largestCount: f.number(top.count),
        });
      })
      .join(' ');
  },
  createRenderer: (d: GpuDevice) => new HistogramRenderer(d),
};
