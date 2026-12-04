import type { SvgNode } from '../svg/nodes';
import type { GpuDevice, RenderPass } from '@rsc-gl/gpu';
import { EASING_ID, ease, type TransitionOptions } from '../animation/easing';
import type { FrameState, MarkItem } from '../marks/instance-mark';
import { AreaMark, LineMark, type PathColumns, type PathPoint } from '../marks/path-mark';
import { patternFill } from '../marks/pattern';
import { PointMark, symbolShapeId, type PointAttrs } from '../marks/point-mark';
import { isOrdinal, type DomainValue } from '../scales/scales';
import { resolveColor, withAlpha, type RGBA } from '../theme/colors';
import { resolveLineType, resolveLineWidth, resolveSymbolSize } from '../theme/theme';
import type { AreaSeriesOptions, LineColumns, LineSeriesOptions, TooltipItem } from '../types';
import type { Formatter } from '../format/format';
import { resolveCurve, sampleCurve, yAt } from './curve';
import { bucketMinMax, columnStarts, lowerBound, sampleDefinedRuns, type SamplingMethod } from '../data/sampling';
import { GPU_BUCKET_EMPTY, GPU_BUCKET_GAP, gpuBucketMinMax } from '../data/offload';
import { formatSeriesValue } from './format-value';
import { normalizeGroups, stackLayers, stackSeries, toNumber, toResolvedSeries, uniqueValues, type NormalizedGroup } from './normalize';
import { RectMark, type RectAttrs } from '../marks/rect-mark';
import { describeError, errorStyle, formatWithError, pushErrorBar, stackedBounds } from './error-bars';
import type { DescribeContext, HitResult, LayoutContext, NormalizeContext, ResolvedAxis, ResolvedSeries, SeriesDefinition, SeriesPoint, SeriesRenderer } from './types';
import { minOf, maxOf } from '../data/extent';
import { changeText, seriesSummary, summarizeEach, trendText, valueText, xText } from '../a11y/describe';
import { currentMessages } from '../i18n/messages';
import { indexBy } from './lookup';

type PathSeries = ResolvedSeries<LineSeriesOptions | AreaSeriesOptions>;
/** Union of line + area options for code paths shared by both. */
type AnyPathOptions = Omit<LineSeriesOptions, 'type'> & Omit<AreaSeriesOptions, 'type'> & { type: string };
/** Typed-array columns of a resolved series. */
export type Columns = NonNullable<ResolvedSeries['columns']>;

/** Typed-array lines longer than this draw through the marks' typed-array path (no keyed transitions). */
const FAST_COLUMNS_MIN = 5000;

interface PxPoint {
  x: number;
  y: number;
  y0: number;
  index: number;
  defined: boolean;
  value: number | null;
}

/** What redrawing a series' path from new sampled points needs (GPU decimation results arrive later). */
interface PaintContext {
  ctx: LayoutContext;
  xa: ResolvedAxis;
  ya: ResolvedAxis;
  baseY: number;
  isArea: boolean;
  showLine: boolean;
  color: RGBA;
}

interface SeriesGeom {
  series: PathSeries;
  line: LineMark | null;
  area: AreaMark | null;
  /** Source points in px, sorted by x (for hit testing). */
  px: PxPoint[];
  /** Hidden via the legend: collapsing onto the baseline, then no longer drawn. */
  exiting: boolean;
  ranges: { band: AreaMark; lo: LineMark; hi: LineMark; hover: boolean }[];
  /** `errorStyle: 'band'`: the interval around the line. */
  errorBand: AreaMark | null;
  paint: PaintContext | null;
  /** Column series: the last sampled indices (`-1 - i` marks a gap) and the y column they index. */
  colIdx: number[] | null;
  colY: ArrayLike<number> | null;
}

/** Visible range and pixel-column buckets of one x column for the current layout. */
export interface XPlan {
  i0: number;
  i1: number;
  /** Bucket starts from `columnStarts` (outside-left, one per pixel column, outside-right). */
  starts: Uint32Array;
  columns: number;
}

/** A column series waiting for its GPU min-max. */
interface GpuMember {
  geom: SeriesGeom;
  cols: Columns;
}

/** Visible points per pixel column above which 'auto' sampling moves to the GPU (WebGPU compute). */
const GPU_POINTS_PER_COLUMN = 8;
/** And the least visible points (per series group) worth a dispatch. */
const GPU_MIN_POINTS = 1 << 16;

const finite = (v: number) => v - v === 0;

/** Path keys of column points (`c{index}~0`), cached so million-point redraws make no strings. */
const COLUMN_KEYS: string[] = [];
const columnKey = (i: number, sub: number) => (sub === 0 && i < 1 << 20 ? (COLUMN_KEYS[i] ??= `c${i}~0`) : `c${i}~${sub}`);

/** First index in `xs[lo, hi)` whose value is `> v`. */
function upperBound(xs: ArrayLike<number>, v: number, lo: number, hi: number): number {
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (xs[mid] <= v) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

const NO_TRANSITION: TransitionOptions = { duration: 0, easing: 'linear', stagger: 0 };

/** Error input a path series draws: row-based series only, not on shares (expand stacks). */
function drawnErrorY(s: PathSeries, expand: ReadonlySet<string>): LineSeriesOptions['errorY'] {
  const o = s.options as LineSeriesOptions;
  if (o.errorY === undefined || s.columns || (s.stack && expand.has(stackKey(s)))) return undefined;
  return o.errorY;
}

const stackKey = (s: ResolvedSeries) => `${s.stack}|${s.xAxisId}|${s.yAxisId}`;

/** Stack keys whose offset is 'expand' (their axis shows shares, not data units). */
function expandStacks(series: PathSeries[]): Set<string> {
  const firstOffset = new Map<string, string>();
  for (const s of series) {
    if (!s.stack || s.hidden) continue;
    const k = stackKey(s);
    const o = (s.options as AnyPathOptions).stackOffset;
    if (o && !firstOffset.has(k)) firstOffset.set(k, o);
  }
  return new Set([...firstOffset].filter(([, o]) => o === 'expand').map(([k]) => k));
}

class PathRenderer implements SeriesRenderer {
  private geoms = new Map<string, SeriesGeom>();
  private order: SeriesGeom[] = [];
  private marks: PointMark;
  private hover: PointMark;
  /** Error bar whiskers and caps (`errorStyle: 'bars'`). */
  private errors: RectMark;
  private revealStart = -1;
  private revealDuration = 0;
  private plot = { x: 0, y: 0, width: 0, height: 0 };
  /** Bumped every layout: GPU results of an older layout are dropped. */
  private gpuGen = 0;
  private gpuPending = 0;
  private gpuReady: { geom: SeriesGeom; idx: number[] }[] = [];
  private destroyed = false;

  constructor(private device: GpuDevice) {
    this.marks = new PointMark(device);
    this.hover = new PointMark(device);
    this.hover.strokeWidth = 2;
    this.hover.hoverGrow = 0;
    this.errors = new RectMark(device);
  }

  layout(all: ResolvedSeries[], ctx: LayoutContext): void {
    const series = all as PathSeries[];
    const seen = new Set<string>();
    const markItems: MarkItem<PointAttrs>[] = [];
    const errorItems: MarkItem<RectAttrs>[] = [];
    const expand = expandStacks(series);
    this.plot = ctx.plot;
    if (ctx.firstRender && ctx.enterAnimation && ctx.transition.duration > 0) {
      this.revealStart = ctx.now;
      this.revealDuration = ctx.transition.duration * 1.2;
    }
    this.order = [];
    const gen = ++this.gpuGen;
    this.gpuReady = [];
    // Column series sharing an x column share its plan (and a GPU dispatch).
    const plans = new Map<ArrayLike<number>, Map<number, XPlan | null>>();
    const gpuGroups = new Map<XPlan, GpuMember[]>();
    // Visible points per x plan over the series that could go to the GPU: a dispatch only pays off
    // for a lot of points.
    const gpuWork = new Map<XPlan, number>();
    const gpuPlan = (s: PathSeries, xa: ResolvedAxis): XPlan | null => {
      const o = s.options as LineSeriesOptions;
      if (!s.columns || s.stack || s.hidden || isOrdinal(xa.scaleType) || ctx.headless || !this.device.compute) return null;
      if ((o.sampling ?? 'auto') !== 'auto' || o.connectNulls) return null;
      const plan = this.planFor(plans, s.columns, xa, ctx);
      return plan && plan.i1 - plan.i0 > plan.columns * GPU_POINTS_PER_COLUMN ? plan : null;
    };
    for (const s of series) {
      const xa = ctx.xAxis(s.xAxisId);
      const plan = xa ? gpuPlan(s, xa) : null;
      if (plan) gpuWork.set(plan, (gpuWork.get(plan) ?? 0) + plan.i1 - plan.i0);
    }

    for (const s of series) {
      const xa = ctx.xAxis(s.xAxisId);
      const ya = ctx.yAxis(s.yAxisId);
      if (!xa || !ya) continue;
      // Hidden series that were never drawn have nothing to animate out.
      if (s.hidden && !this.geoms.has(s.id)) continue;
      seen.add(s.id);
      let geom = this.geoms.get(s.id);
      if (!geom) {
        geom = { series: s, line: null, area: null, px: [], exiting: false, ranges: [], errorBand: null, paint: null, colIdx: null, colY: null };
        this.geoms.set(s.id, geom);
      }
      geom.series = s;
      this.order.push(geom);
      const o = s.options as unknown as AnyPathOptions;
      const isArea = s.type === 'area' || !!(o as LineSeriesOptions).area || !!o.gradient;
      const showLine = s.type === 'line' || o.showLine !== false;
      const yDomain = ya.scale.domain().map(Number);
      const baselineValue =
        o.baseline === 'min' ? minOf(yDomain) : o.baseline === 'max' ? maxOf(yDomain) : typeof o.baseline === 'number' ? o.baseline : Math.min(Math.max(0, minOf(yDomain)), maxOf(yDomain));
      // A bottom with no pixel position (e.g. 0 on a log axis) sits at the low end of the axis.
      const lowEdge = ya.scale.range()[0];
      const bottomPx = (v: number) => (Number.isFinite(v) ? v : lowEdge);
      const baseY = bottomPx(ya.scale.map(baselineValue));
      const sampling = (o.sampling ?? 'auto') as SamplingMethod;
      const color = withAlpha(s.color, o.opacity ?? 1);
      geom.paint = { ctx, xa, ya, baseY, isArea, showLine, color };

      // Typed-array columns: sampled per pixel column straight from the arrays.
      const cols = s.columns && !s.stack && !isOrdinal(xa.scaleType) ? s.columns : null;
      const plan = cols ? this.planFor(plans, cols, xa, ctx) : null;
      let px: PxPoint[];
      let byIndex: Map<number, SeriesPoint> | null = null;
      if (cols && plan) {
        const gpu = gpuPlan(s, xa) === plan && (gpuWork.get(plan) ?? 0) >= GPU_MIN_POINTS;
        let idx: number[];
        if (gpu) {
          idx = this.preview(geom, cols, plan);
          let list = gpuGroups.get(plan);
          if (!list) gpuGroups.set(plan, (list = []));
          list.push({ geom, cols });
        } else idx = sampleColumn(cols, plan, sampling);
        if ((o as LineSeriesOptions).connectNulls) idx = idx.filter((r) => r >= 0);
        geom.colIdx = idx;
        geom.colY = cols.y;
        px = columnPx(idx, cols, geom.paint);
      } else {
        px = this.objectPx(s, xa, ya, baselineValue, bottomPx, baseY, sampling, ctx);
        byIndex = new Map(s.points.map((p) => [p.index, p]));
        geom.colIdx = null;
        geom.colY = null;
      }
      geom.exiting = s.hidden;
      if (s.hidden) {
        // Collapse onto the baseline; showing it again grows it back from there.
        for (const p of px) {
          p.y = baseY;
          p.y0 = baseY;
        }
      }
      geom.px = s.hidden ? [] : px;
      this.paintPath(geom, px, byIndex, ctx.transition, ctx.now);

      // Metric ranges (bands between two fields). Column series have no rows to read them from.
      const mr = s.hidden || !byIndex ? [] : ((o as LineSeriesOptions).metricRanges ?? []);
      const enter = this.enterFor(ctx);
      while (geom.ranges.length > mr.length) {
        const r = geom.ranges.pop()!;
        r.band.destroy();
        r.lo.destroy();
        r.hi.destroy();
      }
      while (geom.ranges.length < mr.length) geom.ranges.push({ band: new AreaMark(this.device), lo: new LineMark(this.device), hi: new LineMark(this.device), hover: false });
      mr.forEach((r, ri) => {
        const g = geom!.ranges[ri];
        g.hover = !!r.displayOnHover;
        const band: PathPoint[] = [];
        const los: PathPoint[] = [];
        const his: PathPoint[] = [];
        for (const p of px) {
          const d = byIndex?.get(p.index)?.datum;
          const a = toNumber(d?.[r.metricStart]);
          const b = toNumber(d?.[r.metricEnd]);
          const key = `mr${ri}|${p.index}`;
          const ma = p.defined && a !== null && b !== null ? ya.scale.map(a) : Number.NaN;
          const mb = p.defined && a !== null && b !== null ? ya.scale.map(b) : Number.NaN;
          const ok = Number.isFinite(ma) && Number.isFinite(mb);
          const ya0 = ok ? ma : 0;
          const yb = ok ? mb : 0;
          band.push({ key, x: p.x, y: yb, y0: ya0, defined: ok });
          los.push({ key, x: p.x, y: ya0, defined: ok });
          his.push({ key, x: p.x, y: yb, defined: ok });
        }
        const rc = r.color ? resolveColor(r.color, ctx.scheme) : s.color;
        g.band.style = { color: withAlpha(rc, r.rangeOpacity ?? 0.2), opacity: 1 };
        const ls = { color: withAlpha(rc, 0.9 * (r.lineOpacity ?? 1)), width: r.lineWidth ?? 1, dash: resolveLineType(r.lineType ?? 'dashed'), alternateDash: [], opacity: 1 };
        g.lo.style = ls;
        g.hi.style = { ...ls };
        g.band.update(band, ctx.transition, ctx.now, enter);
        g.lo.update(los, ctx.transition, ctx.now, enter);
        g.hi.update(his, ctx.transition, ctx.now, enter);
      });

      // Error bars or an error band (row-based series).
      const errInput = s.hidden || !byIndex ? undefined : drawnErrorY(s, expand);
      const band = errInput !== undefined && (o as LineSeriesOptions).errorStyle === 'band';
      if (errInput !== undefined && byIndex) {
        const eo = (o as LineSeriesOptions).errorBar;
        const st = band ? null : errorStyle(eo, s.color, ctx.scheme);
        const bandPts: PathPoint[] = [];
        for (const p of px) {
          const sp = byIndex.get(p.index);
          const b = p.defined && sp ? stackedBounds(errInput, sp) : null;
          const lo = b ? ya.scale.map(b[0]) : Number.NaN;
          const hi = b ? ya.scale.map(b[1]) : Number.NaN;
          if (band) {
            const ok = Number.isFinite(lo) && Number.isFinite(hi);
            bandPts.push({ key: `eb|${p.index}`, x: p.x, y: ok ? hi : 0, y0: ok ? lo : 0, defined: ok });
          } else if (b && st) pushErrorBar(errorItems, `${s.id}|${p.index}`, s.index, p.index, true, p.x, lo, hi, p.y, st, ctx.enterAnimation);
        }
        if (band) {
          geom.errorBand ??= new AreaMark(this.device);
          const c = eo?.color ? resolveColor(eo.color, ctx.scheme) : s.color;
          geom.errorBand.style = { color: withAlpha(c, (eo?.opacity ?? 0.2) * c[3]), opacity: 1 };
          geom.errorBand.update(bandPts, ctx.transition, ctx.now, this.enterFor(ctx));
        }
      }
      if (!band && geom.errorBand) {
        geom.errorBand.destroy();
        geom.errorBand = null;
      }

      // Point markers.
      const lo = o as LineSeriesOptions;
      if (lo.showMark && !s.hidden) {
        const size = resolveSymbolSize(lo.markSize, 8);
        const definedPts = px.filter((p) => p.defined);
        definedPts.forEach((p, i) => {
          const show =
            lo.showMark === true ||
            (lo.showMark === 'start' && i === 0) ||
            (lo.showMark === 'end' && i === definedPts.length - 1) ||
            (typeof lo.showMark === 'function' && lo.showMark({ index: p.index, value: p.value, datum: byIndex?.get(p.index)?.datum }));
          if (!show) return;
          const fill: RGBA = lo.hollowMarks ? resolveColor(ctx.theme.scheme === 'dark' ? '#1b1b1f' : '#ffffff') : color;
          const value: PointAttrs = { x: p.x, y: p.y, size, color: fill, strokeColor: color, shape: symbolShapeId(lo.markShape) };
          markItems.push({ key: `${s.id}|${p.index}`, seriesIndex: s.index, dataIndex: p.index, value, enter: { ...value, size: 0 } });
        });
      }
    }
    for (const [id, g] of this.geoms) {
      if (!seen.has(id)) {
        g.line?.destroy();
        g.area?.destroy();
        g.ranges.forEach((r) => [r.band, r.lo, r.hi].forEach((m) => m.destroy()));
        g.errorBand?.destroy();
        this.geoms.delete(id);
      }
    }
    this.marks.strokeWidth = markItems.length ? 1.5 : 0;
    this.marks.update(markItems, ctx.transition, ctx.now);
    this.errors.update(errorItems, ctx.transition, ctx.now);
    for (const [plan, members] of gpuGroups) this.dispatchGpu(plan, members, gen);
  }

  /** Screen positions of a row-based series, sampled (per defined run) when dense. */
  private objectPx(
    s: PathSeries,
    xa: ResolvedAxis,
    ya: ResolvedAxis,
    baselineValue: number,
    bottomPx: (v: number) => number,
    baseY: number,
    sampling: SamplingMethod,
    ctx: LayoutContext,
  ): PxPoint[] {
    const o = s.options as unknown as AnyPathOptions;
    const bandOffset = xa.scale.bandwidth() / 2;
    // Screen positions go into typed arrays; point objects are only made for the
    // points that are drawn (after sampling), so million-point series stay cheap.
    const pts = s.points;
    const n = pts.length;
    const sx = new Float64Array(n);
    const sy = new Float64Array(n);
    const sy0 = new Float64Array(n);
    const def = new Uint8Array(n);
    const stackedBottom = !!(s.stack || o.metricStart);
    let allDefined = true;
    let sorted = true;
    let prevX = -Infinity;
    for (let i = 0; i < n; i++) {
      const p = pts[i];
      const top = p.y1 ?? p.y;
      const x = xa.scale.map(p.x) + bandOffset;
      const y = top !== null && top !== undefined && Number.isFinite(x) ? ya.scale.map(top as number) : Number.NaN;
      // Values with no pixel position (missing, or 0 / negative on a log axis) are gaps.
      const ok = Number.isFinite(y);
      sx[i] = x;
      sy[i] = ok ? y : Number.NaN;
      sy0[i] = stackedBottom ? bottomPx(ya.scale.map(p.y0 ?? baselineValue)) : baseY;
      def[i] = ok ? 1 : 0;
      if (!ok) allDefined = false;
      if (Number.isFinite(x)) {
        if (x < prevX) sorted = false;
        prevX = x;
      }
    }
    // Visit order: by x for continuous axes (skipped when the data is already ordered).
    let order: ArrayLike<number> | null = null;
    if (!isOrdinal(xa.scaleType) && !sorted) {
      const idx = new Uint32Array(n);
      for (let i = 0; i < n; i++) idx[i] = i;
      order = idx.sort((i, j) => sx[i] - sx[j]);
    }
    if ((o as LineSeriesOptions).connectNulls && !allDefined) {
      const kept: number[] = [];
      for (let k = 0; k < n; k++) {
        const i = order ? order[k] : k;
        if (def[i]) kept.push(i);
      }
      order = kept;
    }
    const count = order ? order.length : n;
    const at = (k: number) => (order ? order[k] : k);
    // Downsample dense series to what the plot can show (keeps peaks with min-max). Lines with gaps
    // are sampled per defined run, so the gaps stay.
    let chosen: ArrayLike<number> | null = null;
    if (sampling !== 'none' && count > 64) {
      let xs = sx;
      let ys = sy;
      if (order) {
        xs = new Float64Array(count);
        ys = new Float64Array(count);
        for (let k = 0; k < count; k++) {
          xs[k] = sx[order[k]];
          ys[k] = sy[order[k]];
        }
      }
      chosen = sampleDefinedRuns(xs, ys, sampling, ctx.plot.width);
    }
    const make = (i: number): PxPoint => ({ x: sx[i], y: sy[i], y0: sy0[i], index: pts[i].index, defined: def[i] === 1, value: pts[i].y });
    let px: PxPoint[];
    if (chosen) {
      px = new Array(chosen.length);
      for (let k = 0; k < chosen.length; k++) px[k] = make(at(chosen[k]));
    } else {
      px = new Array(count);
      for (let k = 0; k < count; k++) px[k] = make(at(k));
    }
    return px;
  }

  /**
   * Visible index range and pixel-column buckets of an x column (shared by every series using it), or
   * null when the column is not ascending (those series take the row path).
   */
  private planFor(plans: Map<ArrayLike<number>, Map<number, XPlan | null>>, cols: Columns, xa: ResolvedAxis, ctx: LayoutContext): XPlan | null {
    const x = cols.x;
    const n = Math.min(x.length, cols.y.length);
    let byLen = plans.get(x);
    if (!byLen) plans.set(x, (byLen = new Map()));
    if (byLen.has(n)) return byLen.get(n)!;
    let plan: XPlan | null = null;
    let ascending = true;
    for (let i = 1; i < n; i++)
      if (!(x[i - 1] <= x[i])) {
        ascending = false;
        break;
      }
    if (ascending) {
      const dom = xa.scale.domain().map(Number);
      const d0 = Math.min(dom[0], dom[dom.length - 1]);
      const d1 = Math.max(dom[0], dom[dom.length - 1]);
      // Two points past each edge keep the segments (and curves) that cross the plot border.
      const i0 = Math.max(0, lowerBound(x, d0, 0, n) - 2);
      const i1 = Math.min(n, upperBound(x, d1, 0, n) + 2);
      const p = ctx.plot;
      const columns = Math.max(1, Math.ceil(p.width));
      const edges = new Float64Array(columns + 1);
      for (let c = 0; c <= columns; c++) edges[c] = Number(xa.scale.invert(p.x + (c * p.width) / columns));
      if (edges[0] > edges[columns]) edges.reverse();
      plan = { i0, i1, starts: columnStarts(x, edges, i0, i1), columns };
    }
    byLen.set(n, plan);
    return plan;
  }

  /**
   * While the GPU works: the previous sampling of the same column (still in the visible range), or
   * the first point of each pixel column. Replaced by the min-max as soon as it arrives.
   */
  private preview(geom: SeriesGeom, cols: Columns, plan: XPlan): number[] {
    const { i0, i1, starts } = plan;
    const out: number[] = [];
    if (geom.colY === cols.y && geom.colIdx) {
      for (const r of geom.colIdx) {
        const i = r < 0 ? -1 - r : r;
        if (i >= i0 && i < i1) out.push(r);
      }
    } else for (let b = 0; b + 1 < starts.length; b++) if (starts[b] < starts[b + 1]) out.push(starts[b]);
    const firstI = out.length ? (out[0] < 0 ? -1 - out[0] : out[0]) : -1;
    if (i1 > i0 && firstI !== i0) out.unshift(i0);
    const lastR = out[out.length - 1];
    if (i1 > i0 && (lastR < 0 ? -1 - lastR : lastR) !== i1 - 1) out.push(i1 - 1);
    // Gaps in the preview: non-finite values break the line.
    for (let k = 0; k < out.length; k++) if (out[k] >= 0 && !finite(cols.y[out[k]])) out[k] = -1 - out[k];
    return out;
  }

  /** One compute dispatch for the column series sharing `plan`; results are applied on the next frame. */
  private dispatchGpu(plan: XPlan, members: GpuMember[], gen: number): void {
    const { i0, i1 } = plan;
    const len = i1 - i0;
    const ys = new Float32Array(len * members.length);
    members.forEach((m, k) => {
      const y = m.cols.y;
      if (ArrayBuffer.isView(y)) ys.set((y as Float32Array | Float64Array).subarray(i0, i1), k * len);
      else for (let i = 0; i < len; i++) ys[k * len + i] = y[i0 + i];
    });
    const rel = new Uint32Array(plan.starts.length);
    for (let b = 0; b < rel.length; b++) rel[b] = plan.starts[b] - i0;
    const cpu = () => members.map((m) => sampleColumn(m.cols, plan, 'minmax'));
    this.gpuPending++;
    gpuBucketMinMax(this.device, ys, len, members.length, rel)
      .then((pairs) => {
        if (this.destroyed || gen !== this.gpuGen) return;
        const buckets = rel.length - 1;
        const fallback = pairs ? null : cpu();
        members.forEach((m, k) => {
          if (fallback) return this.gpuReady.push({ geom: m.geom, idx: fallback[k] });
          const idx: number[] = [];
          let gap = false;
          for (let b = 0; b < buckets && !gap; b++) {
            const a = pairs![(k * buckets + b) * 2];
            const z = pairs![(k * buckets + b) * 2 + 1];
            if (a === GPU_BUCKET_GAP) gap = true;
            else if (a !== GPU_BUCKET_EMPTY) {
              idx.push(a + i0);
              if (z !== a && z !== GPU_BUCKET_EMPTY) idx.push(z + i0);
            }
          }
          // Buckets with gaps break the line: those series are sampled on the CPU.
          this.gpuReady.push({ geom: m.geom, idx: gap ? sampleColumn(m.cols, plan, 'minmax') : idx });
        });
      })
      .catch(() => {
        if (this.destroyed || gen !== this.gpuGen) return;
        cpu().forEach((idx, k) => this.gpuReady.push({ geom: members[k].geom, idx }));
      })
      .finally(() => {
        this.gpuPending--;
      });
  }

  /** Applies GPU decimation results that arrived since the last frame. */
  private applyGpu(now: number): void {
    if (!this.gpuReady.length) return;
    const ready = this.gpuReady;
    this.gpuReady = [];
    for (const { geom, idx } of ready) {
      const s = geom.series;
      if (this.geoms.get(s.id) !== geom || !geom.paint || !s.columns || s.hidden) continue;
      geom.colIdx = idx;
      geom.colY = s.columns.y;
      const px = columnPx(idx, s.columns, geom.paint);
      geom.px = px;
      this.paintPath(geom, px, null, NO_TRANSITION, now);
    }
  }

  private enterFor(ctx: LayoutContext): ((p: PathPoint) => { x: number; y: number; y0: number }) | undefined {
    return ctx.firstRender ? undefined : (p: PathPoint) => ({ x: p.x, y: p.y0 ?? ctx.plot.y + ctx.plot.height, y0: p.y0 ?? ctx.plot.y + ctx.plot.height });
  }

  /** Builds the line / area paths of one series from its sampled points (per defined run, with curves). */
  private paintPath(geom: SeriesGeom, px: PxPoint[], byIndex: Map<number, SeriesPoint> | null, transition: TransitionOptions, now: number): void {
    const pc = geom.paint!;
    const { ctx, isArea, showLine, color } = pc;
    const s = geom.series;
    const o = s.options as unknown as AnyPathOptions;
    const curve = resolveCurve(o.curve);
    const linePts: PathPoint[] = [];
    const areaPts: PathPoint[] | null = isArea ? [] : null;
    const alternateField = (o as LineSeriesOptions).alternateField;
    const stackedBottom = !!(s.stack || o.metricStart);
    const columns = !byIndex;
    // Large typed-array lines with straight segments skip per-vertex objects: the marks take typed arrays
    // (NaN = gap) and draw them in place. Smaller ones keep keyed transitions.
    const fast = columns && curve === 'linear' && !alternateField && !stackedBottom && px.length > FAST_COLUMNS_MIN;
    let cols: PathColumns | null = null;
    if (fast) {
      const n = px.length;
      // Float64 keeps the vertices exactly where the keyed path puts them (SVG export matches to the digit).
      const x = new Float64Array(n);
      const y = new Float64Array(n);
      const y0 = areaPts ? new Float64Array(n) : undefined;
      let base = 0;
      for (let i = 0; i < n; i++) {
        const p = px[i];
        x[i] = p.x;
        if (!p.defined) {
          y[i] = NaN;
          if (y0) y0[i] = NaN;
          continue;
        }
        // An unstacked area keeps its run's first baseline, like the keyed path.
        if (i === 0 || !px[i - 1].defined) base = p.y0;
        y[i] = p.y;
        if (y0) y0[i] = base;
      }
      cols = { x, y, y0 };
      px = [];
    }
    let run: PxPoint[] = [];
    const flush = () => {
      if (run.length === 0) return;
      const top = curve === 'linear' ? null : sampleCurve(run, curve);
      let bottom: { x: number; y: number }[] | null = null;
      if (areaPts && stackedBottom) {
        const bottomSrc = run.map((p) => ({ x: p.x, y: p.y0 }));
        bottom = s.stack ? sampleCurve(bottomSrc, curve) : bottomSrc;
      }
      const n = top ? top.length : run.length;
      for (let k = 0; k < n; k++) {
        const t = top?.[k];
        const src = run[t ? t.src : k];
        const sub = t ? t.sub : 0;
        const x = t ? t.x : src.x;
        const y = t ? t.y : src.y;
        const sp = byIndex?.get(src.index);
        const key = columns ? columnKey(src.index, sub) : `${sp?.key ?? src.index}~${sub}`;
        const alt = alternateField ? !!sp?.datum?.[alternateField] : false;
        linePts.push({ key, x, y, alternate: alt });
        areaPts?.push({ key, x, y, y0: bottom ? yAt(bottom, x) : run[0].y0 });
      }
      run = [];
    };
    for (const p of px) {
      if (!p.defined) {
        flush();
        // Gap marker.
        linePts.push({ key: `gap-${p.index}`, x: p.x, y: 0, defined: false });
        areaPts?.push({ key: `gap-${p.index}`, x: p.x, y: 0, y0: 0, defined: false });
        continue;
      }
      run.push(p);
    }
    flush();

    const enter = this.enterFor(ctx);
    if (showLine) {
      geom.line ??= new LineMark(this.device);
      geom.line.morphSeries = s.index;
      geom.line.style = {
        color,
        width: resolveLineWidth(o.lineWidth, 2),
        dash: s.dash ?? resolveLineType((o as LineSeriesOptions).lineType),
        alternateDash: resolveLineType((o as LineSeriesOptions).alternateLineType ?? 'dotted'),
        opacity: 1,
      };
      if (cols) geom.line.updateColumns(cols, transition, now);
      else geom.line.update(linePts, transition, now, enter);
    } else if (geom.line) {
      geom.line.destroy();
      geom.line = null;
    }
    if (areaPts) {
      geom.area ??= new AreaMark(this.device);
      geom.area.morphSeries = s.index;
      const gradient = !!o.gradient;
      const areaColor = withAlpha(s.color, s.type === 'area' ? (o.opacity ?? 0.8) : gradient ? 0.45 : 0.3);
      geom.area.style = {
        color: areaColor,
        pattern: patternFill(s, ctx.theme, areaColor).pattern,
        color2: gradient ? withAlpha(s.color, 0) : undefined,
        gradientY: [ctx.plot.y, ctx.plot.y + ctx.plot.height],
        opacity: 1,
      };
      if (cols) geom.area.updateColumns(cols, transition, now);
      else geom.area.update(areaPts, transition, now, enter);
    } else if (geom.area) {
      geom.area.destroy();
      geom.area = null;
    }
  }

  private clipFor(now: number) {
    const p = this.plot;
    let x1 = p.x + p.width + 2;
    if (this.revealStart >= 0 && this.revealDuration > 0) {
      const t = ease(Math.min(1, (now - this.revealStart) / this.revealDuration), EASING_ID.cubicInOut);
      x1 = p.x - 2 + (p.width + 4) * t;
      if (t >= 1) this.revealStart = -1;
    }
    return { x0: p.x - 2, x1, y0: p.y - 20, y1: p.y + p.height + 20 };
  }

  /**
   * Walks what one frame draws, in paint order: hover-only and permanent range
   * bands, areas, lines, point markers, then the hover dot. Shared by the GPU
   * draw and the D3 renderers so both show the same layers with the same fades.
   */
  private eachLayer(frame: FrameState, ctx: LayoutContext, path: (mark: LineMark | AreaMark, fade: number) => void, markers: () => void, hoverDot: () => void, errors: (frame: FrameState) => void): void {
    this.applyGpu(frame.now);
    const clip = this.clipFor(frame.now);
    const [hs, hi, fadeA, active] = frame.highlight;
    for (const g of this.order) {
      const highlighted = active > 0.5 && Math.abs(g.series.index - hs) < 0.5;
      for (const r of g.ranges) {
        if (r.hover && !highlighted) continue;
        const f = active > 0.5 && !highlighted ? fadeA : 1;
        for (const m of [r.band, r.lo, r.hi]) {
          m.clip = clip;
          path(m, f);
        }
      }
      if (g.errorBand && !g.exiting) {
        g.errorBand.clip = clip;
        path(g.errorBand, active > 0.5 && !highlighted ? fadeA : 1);
      }
    }
    for (const layer of ['area', 'line'] as const) {
      for (const g of this.order) {
        const mark = g[layer];
        if (!mark) continue;
        const fade = this.exitFade(g, frame.now) * (active > 0.5 && Math.abs(g.series.index - hs) > 0.5 ? fadeA : 1);
        if (fade <= 0) continue;
        mark.clip = clip;
        path(mark, fade);
      }
    }
    // Error bars fade with their series (not per point: hovering a point keeps its series' bars).
    if (this.errors.count) errors({ ...frame, highlight: [hs, -1, fadeA, active] });
    markers();
    // Hover dot on the highlighted point (also between sampled points: keyboard focus can land there).
    if (active > 0.5 && hi >= 0) {
      const g = this.order.find((o) => o.series.index === hs);
      const p = g && !g.exiting ? this.anchorIn(g, hi) : null;
      if (g && p) {
        const bg = ctx.theme.scheme === 'dark' ? '#1b1b1f' : '#ffffff';
        this.hover.update(
          [{ key: 'hover', seriesIndex: -10, dataIndex: -10, value: { x: p.x, y: p.y, size: 10, color: g.series.color, strokeColor: resolveColor(bg), shape: 0 } }],
          { duration: 0, easing: 'linear', stagger: 0 },
          frame.now,
        );
        hoverDot();
      }
    }
  }

  draw(pass: RenderPass, frame: FrameState, ctx: LayoutContext): void {
    this.eachLayer(
      frame,
      ctx,
      (m, fade) => m.draw(pass, frame, fade),
      () => this.marks.draw(pass, frame),
      () => this.hover.draw(pass, { ...frame, highlight: [0, 0, 1, 0] }),
      (f) => this.errors.draw(pass, f),
    );
  }

  svgNodes(frame: FrameState, ctx: LayoutContext): SvgNode[] {
    const live = !frame.exporting;
    const out: SvgNode[] = [];
    this.eachLayer(
      frame,
      ctx,
      (m, fade) => out.push(...m.svgNodes(frame.now, fade, live)),
      () => out.push(...this.marks.svgNodes(frame.now, frame.highlight, live)),
      () => out.push(...this.hover.svgNodes(frame.now)),
      (f) => out.push(...this.errors.svgNodes(f.now, f.highlight, live)),
    );
    return out;
  }

  /** 1 for visible series; fades from 1 to 0 while a hidden series collapses. */
  private exitFade(g: SeriesGeom, now: number): number {
    if (!g.exiting) return 1;
    const mark = g.line ?? g.area;
    return mark ? 1 - mark.progress(now) : 0;
  }

  toSvg(now: number): string {
    this.applyGpu(now);
    const out: string[] = [];
    for (const g of this.order) {
      if (g.exiting) continue;
      for (const r of g.ranges) if (!r.hover) out.push(r.band.toSvg(now), r.lo.toSvg(now), r.hi.toSvg(now));
      if (g.errorBand) out.push(g.errorBand.toSvg(now));
    }
    for (const g of this.order) if (!g.exiting && g.area) out.push(g.area.toSvg(now));
    for (const g of this.order) if (!g.exiting && g.line) out.push(g.line.toSvg(now));
    out.push(this.errors.toSvg(now));
    out.push(this.marks.toSvg(now));
    return out.join('');
  }

  hitTest(x: number, y: number, _ctx: LayoutContext, _now: number): HitResult | null {
    let best: HitResult | null = null;
    for (const g of this.order) {
      if (g.series.options.excludeFromInteraction) continue;
      const pts = g.px;
      if (pts.length === 0) continue;
      // Binary search by x then check neighbors.
      let lo = 0;
      let hi = pts.length - 1;
      while (hi - lo > 1) {
        const mid = (lo + hi) >> 1;
        if (pts[mid].x <= x) lo = mid;
        else hi = mid;
      }
      for (const i of [lo - 1, lo, hi, hi + 1]) {
        const p = pts[i];
        if (!p || !p.defined) continue;
        const d = Math.hypot((p.x - x) * 1, (p.y - y) * 0.5);
        if (!best || d < best.distance) best = { series: g.series, dataIndex: p.index, anchor: { x: p.x, y: p.y }, distance: d };
      }
      // Inside an area fill counts as a direct hit on that series.
      if (g.area && best && best.series === g.series) best.distance *= 0.9;
    }
    return best;
  }

  itemsAtIndex(_index: number, axisValue: DomainValue, ctx: LayoutContext): TooltipItem[] {
    const out: TooltipItem[] = [];
    for (const g of this.order) {
      const s = g.series;
      if (s.options.excludeFromInteraction || s.hidden) continue;
      if (s.columns) {
        // Column series: a binary search over the ascending x column (no point objects).
        const { x, y } = s.columns;
        const v = Number(axisValue);
        const n = Math.min(x.length, y.length);
        const i = lowerBound(x, v, 0, n);
        if (i >= n || x[i] !== v) continue;
        const value = finite(y[i]) ? y[i] : null;
        out.push({ seriesId: s.id, seriesLabel: s.label, dataIndex: i, color: s.colorCss, value, formattedValue: formatSeriesValue(s, value, ctx.formatter, 'tooltip', i) });
        continue;
      }
      const p = s.points.find((pt) => String(pt.x) === String(axisValue));
      if (!p) continue;
      out.push({
        seriesId: s.id,
        seriesLabel: s.label,
        dataIndex: p.index,
        color: s.colorCss,
        value: p.y,
        formattedValue: formatWithError(s, p, ctx.formatter),
        datum: p.datum,
      });
    }
    return out;
  }

  /** Screen position of a data index: from the sampled points, else from the source data (points dropped by sampling). */
  private anchorIn(g: SeriesGeom, dataIndex: number): { x: number; y: number } | null {
    const p = indexBy(g.px, (pt) => (pt.defined ? String(pt.index) : null)).get(String(dataIndex));
    if (p) return { x: p.x, y: p.y };
    const pc = g.paint;
    const s = g.series;
    if (!pc || s.hidden || dataIndex < 0) return null;
    let xv: DomainValue | undefined;
    let yv: number | null | undefined;
    if (s.columns) {
      if (dataIndex >= Math.min(s.columns.x.length, s.columns.y.length)) return null;
      xv = s.columns.x[dataIndex];
      yv = s.columns.y[dataIndex];
    } else {
      const sp = s.points[dataIndex]?.index === dataIndex ? s.points[dataIndex] : s.points.find((q) => q.index === dataIndex);
      xv = sp?.x;
      yv = sp ? (sp.y1 ?? sp.y) : undefined;
    }
    if (xv === undefined || yv === null || yv === undefined) return null;
    const ax = pc.xa.scale.map(xv) + pc.xa.scale.bandwidth() / 2;
    const ay = pc.ya.scale.map(yv);
    return Number.isFinite(ax) && Number.isFinite(ay) ? { x: ax, y: ay } : null;
  }

  itemAnchor(seriesId: string, dataIndex: number) {
    const g = this.geoms.get(seriesId);
    return g ? this.anchorIn(g, dataIndex) : null;
  }

  isAnimating(now: number): boolean {
    // GPU decimation in flight or waiting to be applied: keep frames coming.
    if (this.gpuPending > 0 || this.gpuReady.length > 0) return true;
    if (this.revealStart >= 0) return true;
    if (this.marks.isAnimating(now) || this.errors.isAnimating(now)) return true;
    for (const g of this.order) if (g.line?.isAnimating(now) || g.area?.isAnimating(now) || g.errorBand?.isAnimating(now)) return true;
    return false;
  }

  setDevice(device: GpuDevice): void {
    this.device = device;
    this.marks.setDevice(device);
    this.hover.setDevice(device);
    this.errors.setDevice(device);
    for (const g of this.geoms.values()) {
      g.line?.setDevice(device);
      g.area?.setDevice(device);
      g.errorBand?.setDevice(device);
      g.ranges.forEach((r) => [r.band, r.lo, r.hi].forEach((m) => m.setDevice(device)));
    }
  }

  destroy(): void {
    this.destroyed = true;
    this.gpuReady = [];
    this.marks.destroy();
    this.hover.destroy();
    this.errors.destroy();
    for (const g of this.geoms.values()) {
      g.line?.destroy();
      g.area?.destroy();
      g.errorBand?.destroy();
    }
    this.geoms.clear();
  }
}

/**
 * Sampled indices of a column series over the visible range of `plan`: min-max (or M4) per pixel
 * column, LTTB per defined run, or every visible point. `-1 - i` marks a gap (non-finite value).
 * @internal Exported for tests.
 */
export function sampleColumn(cols: Columns, plan: XPlan, method: SamplingMethod): number[] {
  const { i0, i1, starts, columns } = plan;
  const y = cols.y;
  const count = i1 - i0;
  const m = method === 'auto' ? (count > columns * 2 ? 'minmax' : 'none') : method;
  if (m === 'minmax' || m === 'm4') return bucketMinMax(y, starts, m === 'm4');
  const all = (): number[] => {
    const out: number[] = [];
    let gap = false;
    for (let i = i0; i < i1; i++) {
      if (finite(y[i])) {
        out.push(i);
        gap = false;
      } else if (!gap) {
        out.push(-1 - i);
        gap = true;
      }
    }
    return out;
  };
  if (m !== 'lttb' || count < 4) return all();
  const xs = new Float64Array(count);
  const ys = new Float64Array(count);
  for (let k = 0; k < count; k++) {
    xs[k] = cols.x[i0 + k];
    ys[k] = finite(y[i0 + k]) ? y[i0 + k] : Number.NaN;
  }
  const chosen = sampleDefinedRuns(xs, ys, 'lttb', columns);
  if (!chosen) return all();
  return chosen.map((k) => (Number.isNaN(ys[k]) ? -1 - (i0 + k) : i0 + k));
}

/** Screen points of sampled column indices (gaps included), ascending in x for hit testing. */
function columnPx(idx: number[], cols: Columns, pc: PaintContext): PxPoint[] {
  const { x, y } = cols;
  const sx = pc.xa.scale;
  const sy = pc.ya.scale;
  const px: PxPoint[] = new Array(idx.length);
  for (let k = 0; k < idx.length; k++) {
    const r = idx[k];
    const i = r < 0 ? -1 - r : r;
    const v = y[i];
    const xp = sx.map(x[i]);
    const yp = r < 0 ? Number.NaN : sy.map(v);
    const defined = Number.isFinite(xp) && Number.isFinite(yp);
    px[k] = { x: xp, y: defined ? yp : Number.NaN, y0: pc.baseY, index: i, defined, value: finite(v) ? v : null };
  }
  // A reversed x axis maps ascending x to descending pixels.
  if (px.length > 1 && px[0].x > px[px.length - 1].x) px.reverse();
  return px;
}

const isColumn = (v: unknown): v is ArrayLike<number> => ArrayBuffer.isView(v) || Array.isArray(v);

/** The y columns of `columns` (one, or a list). */
function yColumns(c: LineColumns): ArrayLike<number>[] {
  const y = c.y as unknown[];
  return Array.isArray(y) && y.length > 0 && isColumn(y[0]) ? (y as ArrayLike<number>[]) : [c.y as ArrayLike<number>];
}

/**
 * Gives a column series a `points` array that is built on first element access. Its `length` is
 * answered without building, so code that only counts points (or never looks) makes no objects.
 */
function lazyPoints(s: ResolvedSeries, build: () => SeriesPoint[], length: number): void {
  let real: SeriesPoint[] | null = null;
  const get = () => (real ??= build());
  const proxy = new Proxy([] as SeriesPoint[], {
    get(_t, p) {
      if (p === 'length' && !real) return length;
      const r = get();
      const v = Reflect.get(r, p, r) as unknown;
      return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(r) : v;
    },
    set: (_t, p, v) => Reflect.set(get(), p, v),
    has: (_t, p) => Reflect.has(get(), p),
    ownKeys: () => Reflect.ownKeys(get()),
    getOwnPropertyDescriptor: (_t, p) => {
      const d = Reflect.getOwnPropertyDescriptor(get(), p);
      return d && p !== 'length' ? { ...d, configurable: true } : d;
    },
  });
  Object.defineProperty(s, 'points', {
    configurable: true,
    enumerable: true,
    get: () => real ?? proxy,
    set: (v: SeriesPoint[]) => {
      real = v;
    },
  });
}

/** Series of a `line` with typed-array `columns`: one per y column, no point objects until asked. */
function normalizeColumns(o: LineSeriesOptions, ctx: NormalizeContext): ResolvedSeries<LineSeriesOptions>[] {
  const c = o.columns!;
  const ys = yColumns(c);
  const baseId = o.id ?? `line-${ctx.nextIndex()}`;
  const many = ys.length > 1;
  const groups: NormalizedGroup[] = ys.map((_, i) => ({
    id: many ? (o.id ? String(i) : `${baseId}:${i}`) : baseId,
    label: many ? (c.labels?.[i] ?? `${o.label ?? baseId} ${i + 1}`) : (o.label ?? baseId),
    points: [],
  }));
  const series = toResolvedSeries(o, groups, ctx, o.area || o.gradient ? 'area' : 'line');
  series.forEach((s, k) => {
    const x = c.x;
    const y = ys[k];
    const n = Math.min(x.length, y.length);
    s.columns = { x, y };
    s.dash = resolveLineType(o.lineType);
    lazyPoints(
      s,
      () => {
        const pts: SeriesPoint[] = new Array(n);
        for (let i = 0; i < n; i++) pts[i] = { key: `${s.id}::${x[i]}`, index: i, x: x[i], y: finite(y[i]) ? y[i] : null };
        return pts;
      },
      n,
    );
  });
  return series;
}

/** The same sentence as `seriesSummary`, read straight from the columns. */
function columnSummary(s: ResolvedSeries, f: Formatter, ctx?: DescribeContext): string {
  const { x, y } = s.columns!;
  const n = Math.min(x.length, y.length);
  const values: number[] = [];
  let lo = -1;
  let hi = -1;
  let first = -1;
  let last = -1;
  for (let i = 0; i < n; i++) {
    const v = y[i];
    if (!finite(v)) continue;
    values.push(v);
    if (first < 0) first = i;
    last = i;
    if (lo < 0 || v < y[lo]) lo = i;
    if (hi < 0 || v > y[hi]) hi = i;
  }
  const m = currentMessages();
  if (!values.length) return m.seriesNoValues(s.label);
  const at = (i: number) => `${valueText(s, y[i], f, i)} (${xText(s, x[i], ctx)})`;
  const parts = [`${s.label}: ${m.values(f.number(values.length), values.length)}`, m.lowest(at(lo)), m.highest(at(hi))];
  if (values.length > 1) parts.push(`${trendText(values)}, ${changeText(s, y[first], y[last], f)} ${m.fromTo(xText(s, x[first], ctx), xText(s, x[last], ctx))}`);
  return `${parts.join(', ')}.`;
}

function pathRequirements(series: PathSeries[]) {
  const expand = expandStacks(series);
  const xs: DomainValue[] = [];
  const ys: number[] = [];
  let anyArea = false;
  let allNumeric = true;
  let anyString = false;
  // Column extents, once per shared x column.
  const xDone = new Set<ArrayLike<number>>();
  for (const s of series) {
    const o = s.options as LineSeriesOptions;
    if (s.type === 'area' || o.area) anyArea = true;
    if (s.columns && !s.stack) {
      const { x, y } = s.columns;
      const n = Math.min(x.length, y.length);
      if (!xDone.has(x) && n > 0) {
        xDone.add(x);
        let a = Infinity;
        let b = -Infinity;
        for (let i = 0; i < n; i++) {
          const v = x[i];
          if (v < a) a = v;
          if (v > b) b = v;
        }
        if (a <= b) xs.push(a, b);
      }
      if (s.hidden) continue;
      let a = Infinity;
      let b = -Infinity;
      for (let i = 0; i < n; i++) {
        const v = y[i];
        if (!finite(v)) continue;
        if (v < a) a = v;
        if (v > b) b = v;
      }
      if (a <= b) ys.push(a, b);
      continue;
    }
    const errInput = s.hidden ? undefined : drawnErrorY(s, expand);
    for (const p of s.points) {
      xs.push(p.x);
      if (typeof p.x === 'string') {
        anyString = true;
        allNumeric = false;
      }
      if (s.hidden) continue;
      // Intervals widen the axis so whiskers and bands fit.
      const eb = errInput !== undefined ? stackedBounds(errInput, p) : null;
      if (eb) ys.push(eb[0], eb[1]);
      if (p.y1 !== undefined) ys.push(p.y1);
      else if (p.y !== null) ys.push(p.y);
      if (p.y0 !== undefined && (s.stack || (s.options as AreaSeriesOptions).metricStart)) ys.push(p.y0);
      for (const r of (s.options as LineSeriesOptions).metricRanges ?? []) {
        if (r.scaleAxisToFit === false) continue;
        const a = toNumber(p.datum?.[r.metricStart]);
        const b = toNumber(p.datum?.[r.metricEnd]);
        if (a !== null) ys.push(a);
        if (b !== null) ys.push(b);
      }
    }
  }
  const isTime = series.some((s) => s.options.dimension === 'datetime');
  return {
    // Numeric x only needs an extent (category axes dedupe on their own), so skip the
    // per-value string dedupe that dominates million-point layouts.
    x: { values: allNumeric ? xs : uniqueValues(xs), preferredType: anyString ? ('point' as const) : isTime ? ('time' as const) : allNumeric ? ('linear' as const) : ('point' as const) },
    y: { values: ys, preferredType: 'linear' as const, includeZero: anyArea },
  };
}

function createPathDefinition<O extends LineSeriesOptions | AreaSeriesOptions>(type: 'line' | 'area'): SeriesDefinition<O> {
  return {
    type,
    coordinates: 'cartesian',
    normalize(o, ctx) {
      if (type === 'line' && (o as LineSeriesOptions).columns) return normalizeColumns(o as LineSeriesOptions, ctx) as unknown as ResolvedSeries<O>[];
      const groups = normalizeGroups(o, ctx, { dimension: 'datetime', metric: 'value' }, o.id ?? `${type}-${ctx.nextIndex()}`);
      const ao = o as AreaSeriesOptions;
      if (ao.metricStart && ao.metricEnd) {
        for (const g of groups) {
          for (const p of g.points) {
            const a = toNumber(p.datum?.[ao.metricStart]);
            const b = toNumber(p.datum?.[ao.metricEnd]);
            p.y0 = a ?? undefined;
            p.y1 = b ?? undefined;
            p.y = b;
          }
        }
      }
      const series = toResolvedSeries(o, groups, ctx, type === 'area' || (o as LineSeriesOptions).area ? 'area' : 'line');
      const lo = o as LineSeriesOptions;
      const typeValues: string[] = [];
      for (const s of series) {
        s.stack = ao.metricStart ? undefined : o.stack;
        if (type !== 'line') continue;
        if (lo.lineTypeField) {
          const v = String(s.points[0]?.datum?.[lo.lineTypeField] ?? '');
          let i = typeValues.indexOf(v);
          if (i < 0) i = typeValues.push(v) - 1;
          const scale = lo.lineTypes ?? ['solid', 'dashed', 'dotted', 'dotDash', 'longDash', 'twoDash'];
          s.dash = resolveLineType(scale[i % scale.length]);
        } else {
          s.dash = resolveLineType(lo.lineType);
        }
      }
      return series;
    },
    process(series) {
      // Stacks by stack id and axes; each takes the first `stackOffset` set among its series.
      const stacks = new Map<string, ResolvedSeries[]>();
      for (const s of series) {
        if (!s.stack) continue;
        const k = stackKey(s);
        let list = stacks.get(k);
        if (!list) stacks.set(k, (list = []));
        list.push(s as ResolvedSeries);
      }
      for (const group of stacks.values()) {
        const offset = group.map((s) => (s.options as AnyPathOptions).stackOffset).find((o) => o) ?? 'zero';
        if (offset === 'zero') stackSeries(group, 'none');
        else stackLayers(group, offset);
      }
    },
    requirements: (series) => pathRequirements(series as PathSeries[]),
    describeItem(s, p, f, ctx) {
      const at = `${s.label}, ${xText(s, p.x, ctx)}`;
      // Range areas (metricStart / metricEnd) read as a span.
      const m = currentMessages();
      if ((s.options as AreaSeriesOptions).metricStart && p.y0 !== undefined) return `${at}: ${m.range(valueText(s, p.y0, f), valueText(s, p.y1 ?? p.y, f, p.index))}`;
      const prev = s.points[p.index - 1];
      const change = prev && prev.index === p.index - 1 && prev.y !== null && p.y !== null ? `, ${m.changeFromPrevious(changeText(s, prev.y, p.y, f))}` : '';
      return `${at}: ${valueText(s, p.y, f, p.index)}${describeError(s, p, f)}${change}`;
    },
    formatValue: (s, p, f) => formatWithError(s, p, f),
    summarize: (series, f, ctx) => summarizeEach(series, (s) => (s.columns ? columnSummary(s, f, ctx) : seriesSummary(s, f, ctx))),
    createRenderer: (device) => new PathRenderer(device),
  };
}

export const lineSeries = createPathDefinition<LineSeriesOptions>('line');
export const areaSeries = createPathDefinition<AreaSeriesOptions>('area');
