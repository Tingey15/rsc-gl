import { hlMatch, NO_HIGHLIGHT, nodesToString, type HighlightState, type SvgNode } from '../svg/nodes';
import { num, symbolPath } from '../svg/svg';
import { EASING_ID, ease, localProgress, type TransitionOptions } from '../animation/easing';
import type { GpuDevice, RenderPass } from '@rsc-gl/gpu';
import { packColor, type FrameState, type MarkItem } from '../marks/instance-mark';
import { PointMark, symbolShapeId, writePointInstance, type PointAttrs } from '../marks/point-mark';
import type { ViewTransform } from '../marks/shader-lib';
import { isVectorDevice } from '../engine/vector';
import { isTimeScale, type ChartScale } from '../scales/scales';
import { getInterpolator, parseCss, resolveColor, withAlpha, type RGBA } from '../theme/colors';
import { resolveSymbolSize } from '../theme/theme';
import type { ScatterSeriesOptions, TooltipItem } from '../types';
import { normalizeGroups, toNumber, toResolvedSeries } from './normalize';
import type { HitResult, LayoutContext, Rect, ResolvedSeries, SeriesDefinition, SeriesRenderer } from './types';
import { correlation, correlationText, plural, summarizeEach, valueText } from '../a11y/describe';
import { currentMessages } from '../i18n/messages';
import { RectMark, type RectAttrs } from '../marks/rect-mark';
import { describeError, errorBounds, errorSentence, errorStyle, formatWithError, pushErrorBar, withErrorText, type ErrorBounds } from './error-bars';

type ScatterSeries = ResolvedSeries<ScatterSeriesOptions>;

/** Above this many points per chart the keyed-transition path is skipped. */
export const SCATTER_DIRECT_THRESHOLD = 25_000;

/**
 * Uniform grid spatial index over the typed position arrays (counting sort into cells). Built on the
 * first hover after a layout; O(1) average nearest-neighbor queries. Positions may be in another pixel
 * space than the screen (a scatter keeping its buffer across zooms): queries then pass the scale from
 * index space to screen pixels, and distances come back in screen pixels.
 */
export class GridIndex {
  private cellStart = new Int32Array(0);
  private items = new Int32Array(0);
  private cols = 1;
  private rows = 1;
  constructor(
    private xs: Float32Array,
    private ys: Float32Array,
    count: number,
    private x0: number,
    private y0: number,
    width: number,
    height: number,
    private cellW = 16,
    private cellH = cellW,
  ) {
    this.cols = Math.max(1, Math.min(4096, Math.ceil(width / cellW) + 1));
    this.rows = Math.max(1, Math.min(4096, Math.ceil(height / cellH) + 1));
    const cells = this.cols * this.rows;
    const cellOf = new Int32Array(count);
    const counts = new Int32Array(cells + 1);
    for (let i = 0; i < count; i++) {
      const c = this.cellIndex(xs[i], ys[i]);
      cellOf[i] = c;
      if (c >= 0) counts[c + 1]++;
    }
    for (let c = 0; c < cells; c++) counts[c + 1] += counts[c];
    this.cellStart = counts.slice();
    const cursor = counts;
    this.items = new Int32Array(counts[cells]);
    for (let i = 0; i < count; i++) {
      const c = cellOf[i];
      if (c >= 0) this.items[cursor[c]++] = i;
    }
  }

  private cellIndex(x: number, y: number): number {
    const cx = Math.floor((x - this.x0) / this.cellW);
    const cy = Math.floor((y - this.y0) / this.cellH);
    if (cx < 0 || cy < 0 || cx >= this.cols || cy >= this.rows || !Number.isFinite(cx + cy)) return -1;
    return cy * this.cols + cx;
  }

  /** Nearest indexed point to (x, y) within `radius` screen px; `sx` / `sy` scale index space to screen px. */
  nearest(x: number, y: number, radius: number, sx = 1, sy = 1): { i: number; d: number } | null {
    const ax = Math.abs(sx) || 1;
    const ay = Math.abs(sy) || 1;
    const rx = Math.ceil(radius / ax / this.cellW);
    const ry = Math.ceil(radius / ay / this.cellH);
    const cx = Math.floor((x - this.x0) / this.cellW);
    const cy = Math.floor((y - this.y0) / this.cellH);
    let best = -1;
    let bestD = radius * radius;
    for (let gy = Math.max(0, cy - ry); gy <= Math.min(this.rows - 1, cy + ry); gy++) {
      for (let gx = Math.max(0, cx - rx); gx <= Math.min(this.cols - 1, cx + rx); gx++) {
        const c = gy * this.cols + gx;
        for (let k = this.cellStart[c]; k < this.cellStart[c + 1]; k++) {
          const i = this.items[k];
          const dx = (this.xs[i] - x) * ax;
          const dy = (this.ys[i] - y) * ay;
          const d = dx * dx + dy * dy;
          // Later points draw on top, so prefer them on ties.
          if (d <= bestD) {
            bestD = d;
            best = i;
          }
        }
      }
    }
    return best < 0 ? null : { i: best, d: Math.sqrt(bestD) };
  }
}

/** An axis scale as `a * f(v) + b` with f the identity (linear and time axes) or the logarithm (log axes). */
interface AxisMap {
  log: boolean;
  a: number;
  b: number;
}

/** The affine form of a scale, or null for scales without one (pow, sqrt, symlog, categories). */
export function affineOf(sc: ChartScale): AxisMap | null {
  const log = sc.type === 'log';
  if (!log && sc.type !== 'linear' && !isTimeScale(sc.type)) return null;
  // Broken axes are piecewise linear.
  if (sc.breaks?.length) return null;
  const d = sc.domain().map(Number);
  const r = sc.range();
  const f0 = log ? Math.log(d[0]) : d[0];
  const f1 = log ? Math.log(d[d.length - 1]) : d[d.length - 1];
  if (!Number.isFinite(f0) || !Number.isFinite(f1) || f0 === f1) return null;
  const a = (r[1] - r[0]) / (f1 - f0);
  return { log, a, b: r[0] - a * f0 };
}

/** Most points the vector (D3 and SVG export) renderers draw in typed-array mode. */
const MAX_VECTOR_POINTS = 20000;
/** A kept buffer is rebuilt once the zoom since it was written passes this factor (float precision). */
const MAX_REUSE_SCALE = 256;

/** Unpacks an RGBA8 color written by `packColor`. */
function unpack(c: number): { rgb: string; a: number } {
  return { rgb: `rgb(${c & 255},${(c >>> 8) & 255},${(c >>> 16) & 255})`, a: ((c >>> 24) & 255) / 255 };
}

/** Extent of interleaved positions, per series object (a new normalize makes new series objects). */
const extents = new WeakMap<object, [number, number, number, number]>();

/**
 * Calls `each` for every point of a scatter series that has an x or y interval (`errorX` / `errorY`).
 * Typed-array series read ± errors and per-item arrays (there are no rows for field names).
 */
function eachErrorPoint(s: ScatterSeries, each: (key: string, dataIndex: number, x: number, y: number, ex: ErrorBounds | null, ey: ErrorBounds | null) => void): void {
  const o = s.options;
  if (o.errorX === undefined && o.errorY === undefined) return;
  const pos = o.positions;
  if (pos) {
    for (let i = 0, k = 0; i + 1 < pos.length; i += 2, k++) {
      const x = pos[i];
      const y = pos[i + 1];
      const ex = o.errorX !== undefined ? errorBounds(o.errorX, x, k) : null;
      const ey = o.errorY !== undefined ? errorBounds(o.errorY, y, k) : null;
      if (ex || ey) each(`p${k}`, k, x, y, ex, ey);
    }
    return;
  }
  for (const p of s.points) {
    if (p.y === null) continue;
    const x = Number(p.x);
    const ex = o.errorX !== undefined ? errorBounds(o.errorX, x, p.index, p.datum) : null;
    const ey = o.errorY !== undefined ? errorBounds(o.errorY, p.y, p.index, p.datum) : null;
    if (ex || ey) each(p.key, p.index, x, p.y, ex, ey);
  }
}

/** Grows a typed array to at least `n` elements (contents are not kept). */
function cap<T extends Float32Array | Int32Array | Uint32Array>(a: T, n: number, make: (n: number) => T): T {
  return a.length >= n ? a : make(Math.ceil(n * 1.1));
}

class ScatterRenderer implements SeriesRenderer {
  private mark: PointMark;
  /** Error bar whiskers and caps (`errorX` / `errorY`), drawn under the points. */
  private errors: RectMark;
  private index: GridIndex | null = null;
  /** Per instance: series (position in `series`), point index, size and packed fill color. */
  private owner: Int32Array = new Int32Array(0);
  private pointIdx: Int32Array = new Int32Array(0);
  private sizes: Float32Array = new Float32Array(0);
  private colors: Uint32Array = new Uint32Array(0);
  /** Per series: packed stroke color, symbol id and global series index. */
  private seriesStroke: number[] = [];
  private seriesShape: number[] = [];
  private seriesIndex: number[] = [];
  /** Instances written (arrays are reused and may be longer). */
  private count = 0;
  /** Typed-array entrance, replayed by the vector renderers. */
  private directAnim: { start: number; transition: TransitionOptions; enter: boolean; x0: number; w: number } | null = null;
  /** Settled vector nodes of typed-array mode, and copies faded per highlight alpha. */
  private vectorCache: { base: SvgNode[]; faded: Map<number, SvgNode[]> } | null = null;
  /** Point index of each cached node. */
  private vectorOrder: number[] = [];
  private series: ScatterSeries[] = [];
  private xs = new Float32Array(0);
  private ys = new Float32Array(0);
  private directMode = false;
  private plot: Rect = { x: 0, y: 0, width: 0, height: 0 };
  /** Instance position by `${series}|${point}`, built on the first keyboard / anchor lookup after a layout. */
  private anchors: Map<string, number> | null = null;
  /**
   * The GPU buffer's pixel space: the axis maps it was written with. A later layout that only zoomed (same
   * series, affine axes) keeps the buffer and sets `view` (buffer pixels to layout pixels) instead.
   */
  private built: { series: ScatterSeries[]; x: AxisMap; y: AxisMap; xAxis: string; yAxis: string } | null = null;
  private view: ViewTransform | null = null;

  constructor(private device: GpuDevice) {
    this.mark = new PointMark(device);
    this.errors = new RectMark(device);
  }

  /**
   * Lays out the error bars in the current layout's pixels. A zoom that keeps the point buffer lays them
   * out again (without transitions) rather than stretching them by the buffer's view, so whiskers and caps
   * keep their pixel widths.
   */
  private layoutErrors(series: ScatterSeries[], ctx: LayoutContext, transition: TransitionOptions, enter: boolean): void {
    const items: MarkItem<RectAttrs>[] = [];
    for (const s of series) {
      const o = s.options;
      if (o.errorX === undefined && o.errorY === undefined) continue;
      const xa = ctx.xAxis(s.xAxisId);
      const ya = ctx.yAxis(s.yAxisId);
      if (!xa || !ya) continue;
      const st = errorStyle(o.errorBar, s.color, ctx.scheme);
      eachErrorPoint(s, (key, di, x, y, ex, ey) => {
        const px = xa.scale.map(x);
        const py = ya.scale.map(y);
        if (!Number.isFinite(px) || !Number.isFinite(py)) return;
        if (ey) pushErrorBar(items, `${s.id}|${key}|y`, s.index, di, true, px, ya.scale.map(ey[0]), ya.scale.map(ey[1]), py, st, enter);
        if (ex) pushErrorBar(items, `${s.id}|${key}|x`, s.index, di, false, py, xa.scale.map(ex[0]), xa.scale.map(ex[1]), px, st, enter);
      });
    }
    this.errors.update(items, transition, ctx.now);
  }

  /** Screen (layout) position of instance `i`. */
  private px(i: number): number {
    const v = this.view;
    return v ? this.xs[i] * v[0] + v[2] : this.xs[i];
  }

  private py(i: number): number {
    const v = this.view;
    return v ? this.ys[i] * v[1] + v[3] : this.ys[i];
  }

  /** Keeps the GPU buffer when only the axes' windows changed since it was written; true when it did. */
  private reuse(series: ScatterSeries[], ctx: LayoutContext): boolean {
    const b = this.built;
    if (!b || !this.directMode || ctx.headless || ctx.enterAnimation || isVectorDevice(this.device)) return false;
    if (b.series.length !== series.length || series.some((s, i) => s !== b.series[i] || s.xAxisId !== b.xAxis || s.yAxisId !== b.yAxis)) return false;
    const xa = ctx.xAxis(b.xAxis);
    const ya = ctx.yAxis(b.yAxis);
    const x = xa && affineOf(xa.scale);
    const y = ya && affineOf(ya.scale);
    if (!x || !y || x.log !== b.x.log || y.log !== b.y.log) return false;
    const sx = x.a / b.x.a;
    const sy = y.a / b.y.a;
    const ok = (s: number) => Number.isFinite(s) && Math.abs(s) <= MAX_REUSE_SCALE && Math.abs(s) >= 1 / MAX_REUSE_SCALE;
    if (!ok(sx) || !ok(sy)) return false;
    const view: ViewTransform = [sx, sy, x.b - sx * b.x.b, y.b - sy * b.y.b];
    const identity = Math.abs(sx - 1) < 1e-12 && Math.abs(sy - 1) < 1e-12 && Math.abs(view[2]) < 1e-9 && Math.abs(view[3]) < 1e-9;
    this.view = identity ? null : view;
    this.mark.baseView = this.view;
    return true;
  }

  layout(all: ResolvedSeries[], ctx: LayoutContext): void {
    const series = (all as ScatterSeries[]).filter((s) => !s.hidden);
    this.plot = ctx.plot;
    this.index = null;
    this.anchors = null;
    this.vectorCache = null;
    if (this.reuse(series, ctx)) {
      this.series = series;
      if (this.errors.count) this.layoutErrors(series, ctx, { duration: 0, easing: 'linear', stagger: 0 }, false);
      return;
    }
    this.series = series;
    this.view = null;
    this.mark.baseView = null;
    this.built = null;
    let total = 0;
    for (const s of series) total += s.options.positions ? s.options.positions.length >> 1 : s.points.length;
    // Arrays are reused across layouts: a zoom of millions of points allocates nothing.
    this.xs = cap(this.xs, total, (n) => new Float32Array(n));
    this.ys = cap(this.ys, total, (n) => new Float32Array(n));
    this.owner = cap(this.owner, total, (n) => new Int32Array(n));
    this.pointIdx = cap(this.pointIdx, total, (n) => new Int32Array(n));
    this.sizes = cap(this.sizes, total, (n) => new Float32Array(n));
    this.colors = cap(this.colors, total, (n) => new Uint32Array(n));
    const { xs, ys, owner, pointIdx, sizes, colors } = this;
    const direct = total > SCATTER_DIRECT_THRESHOLD || series.some((s) => s.options.positions);
    this.directMode = direct;
    this.seriesStroke = [];
    this.seriesShape = [];
    this.seriesIndex = [];
    const items: MarkItem<PointAttrs>[] = [];
    let n = 0;
    let maps: { x: AxisMap; y: AxisMap; xAxis: string; yAxis: string } | null | undefined;
    series.forEach((s, si) => {
      const xa = ctx.xAxis(s.xAxisId);
      const ya = ctx.yAxis(s.yAxisId);
      const o = s.options;
      const stroke: RGBA = o.strokeColor ? resolveColor(o.strokeColor, ctx.scheme) : withAlpha(s.color, 1);
      const packedStroke = packColor(stroke);
      const shape = symbolShapeId(o.shape);
      this.seriesStroke[si] = packedStroke;
      this.seriesShape[si] = shape;
      this.seriesIndex[si] = s.index;
      if (!xa || !ya) return;
      const baseSize = resolveSymbolSize(o.markerSize, 8);
      const opacity = o.opacity ?? 0.85;
      const color = withAlpha(s.color, opacity);
      const packedColor = packColor(color);
      const xm = affineOf(xa.scale);
      const ym = affineOf(ya.scale);
      // The buffer can be kept across zooms when every series shares one pair of affine axes.
      if (maps === undefined) maps = xm && ym ? { x: xm, y: ym, xAxis: s.xAxisId, yAxis: s.yAxisId } : null;
      else if (maps && (maps.xAxis !== s.xAxisId || maps.yAxis !== s.yAxisId)) maps = null;

      if (o.positions) {
        // Typed-array fast path: positions go straight into the arrays (no point objects), mapped with the
        // axes' affine form when they have one.
        const pos = o.positions;
        const m = pos.length >> 1;
        if (xm && ym) {
          const { a: ax, b: bx, log: lx } = xm;
          const { a: ay, b: by, log: ly } = ym;
          for (let i = 0; i < m; i++) {
            const vx = pos[i * 2];
            const vy = pos[i * 2 + 1];
            const X = lx ? (vx > 0 ? ax * Math.log(vx) + bx : NaN) : ax * vx + bx;
            const Y = ly ? (vy > 0 ? ay * Math.log(vy) + by : NaN) : ay * vy + by;
            // Like data points: positions with no pixel position (e.g. 0 on a log axis) are not drawn.
            if (!Number.isFinite(X) || !Number.isFinite(Y)) continue;
            xs[n] = X;
            ys[n] = Y;
            owner[n] = si;
            pointIdx[n] = i;
            sizes[n] = baseSize;
            colors[n] = packedColor;
            n++;
          }
        } else {
          for (let i = 0; i < m; i++) {
            const X = xa.scale.map(pos[i * 2]);
            const Y = ya.scale.map(pos[i * 2 + 1]);
            if (!Number.isFinite(X) || !Number.isFinite(Y)) continue;
            xs[n] = X;
            ys[n] = Y;
            owner[n] = si;
            pointIdx[n] = i;
            sizes[n] = baseSize;
            colors[n] = packedColor;
            n++;
          }
        }
        return;
      }

      const interp = o.colorValueField || s.points.some((p) => p.colorValue !== undefined) ? getInterpolator(o.colorScheme ?? 'viridis') : undefined;
      let cmin = Infinity;
      let cmax = -Infinity;
      let smin = Infinity;
      let smax = -Infinity;
      for (const p of s.points) {
        if (p.colorValue !== undefined) {
          cmin = Math.min(cmin, p.colorValue);
          cmax = Math.max(cmax, p.colorValue);
        }
        if (p.size !== undefined) {
          smin = Math.min(smin, p.size);
          smax = Math.max(smax, p.size);
        }
      }
      const [r0, r1] = o.sizeRange ?? [6, 36];
      const sizeFor = (v: number | undefined) =>
        v === undefined || !Number.isFinite(smin) ? baseSize : smax === smin ? (r0 + r1) / 2 : r0 + (Math.sqrt((v - smin) / (smax - smin)) * (r1 - r0));
      for (const p of s.points) {
        if (p.y === null) continue;
        const px = xa.scale.map(p.x);
        const py = ya.scale.map(p.y);
        if (!Number.isFinite(px) || !Number.isFinite(py)) continue;
        const size = sizeFor(p.size);
        const c: RGBA = p.color
          ? withAlpha(p.color, opacity)
          : interp && p.colorValue !== undefined
            ? withAlpha(parseCss(interp(cmax === cmin ? 0.5 : (p.colorValue - cmin) / (cmax - cmin))), opacity)
            : color;
        xs[n] = px;
        ys[n] = py;
        owner[n] = si;
        pointIdx[n] = p.index;
        sizes[n] = size;
        colors[n] = c === color ? packedColor : packColor(c);
        if (!direct) {
          const value: PointAttrs = { x: px, y: py, size, color: c, strokeColor: stroke, shape };
          items.push({
            key: `${s.id}|${p.key}`,
            seriesIndex: s.index,
            dataIndex: p.index,
            value,
            enter: ctx.enterAnimation ? { ...value, size: 0 } : { ...value, color: [c[0], c[1], c[2], 0] },
          });
        }
        n++;
      }
    });
    this.mark.strokeWidth = series.some((s) => s.options.strokeWidth) ? (series[0].options.strokeWidth ?? 1) : 0;
    this.count = n;
    if (direct && ctx.headless) {
      // Vector rendering reads the arrays directly.
    } else if (direct) {
      // Entrance: points grow in on the GPU, sweeping left to right.
      const enter = ctx.enterAnimation;
      const x0 = ctx.plot.x;
      const w = Math.max(1, ctx.plot.width);
      const { seriesStroke, seriesShape, seriesIndex } = this;
      this.mark.updateDirect(
        n,
        (f, u, o, i) => {
          const si = owner[i];
          const size = sizes[i];
          writePointInstance(f, u, o, xs[i], ys[i], size, colors[i], seriesStroke[si], seriesIndex[si], pointIdx[i], seriesShape[si], enter ? 0 : size, enter ? Math.min(1, Math.max(0, (xs[i] - x0) / w)) : 0);
        },
        enter ? { ...ctx.transition, duration: ctx.transition.duration * 1.6, stagger: 0.6 } : { duration: 0, easing: 'linear', stagger: 0 },
        ctx.now,
      );
      if (maps) this.built = { series, ...maps };
    } else {
      this.mark.update(items, { ...ctx.transition, stagger: ctx.firstRender ? 0.4 : 0 }, ctx.now);
    }
    if (direct) {
      const enter = !ctx.headless && ctx.enterAnimation && ctx.transition.duration > 0;
      this.directAnim = { start: ctx.now, transition: { ...ctx.transition, duration: ctx.transition.duration * 1.6, stagger: 0.6 }, enter, x0: ctx.plot.x, w: Math.max(1, ctx.plot.width) };
    }
    this.layoutErrors(series, ctx, direct ? { duration: 0, easing: 'linear', stagger: 0 } : ctx.transition, ctx.enterAnimation && !direct);
  }

  /** The hit index, in buffer pixels, over the visible plot (built on first use after a layout). */
  private hitIndex(): GridIndex {
    if (this.index) return this.index;
    const p = this.plot;
    const v = this.view;
    // The plot (with a margin) in buffer pixels.
    let x0 = p.x - 20;
    let x1 = p.x + p.width + 20;
    let y0 = p.y - 20;
    let y1 = p.y + p.height + 20;
    let cw = 16;
    let ch = 16;
    if (v) {
      [x0, x1] = [(x0 - v[2]) / v[0], (x1 - v[2]) / v[0]].sort((a, b) => a - b);
      [y0, y1] = [(y0 - v[3]) / v[1], (y1 - v[3]) / v[1]].sort((a, b) => a - b);
      cw = 16 / Math.abs(v[0]);
      ch = 16 / Math.abs(v[1]);
    }
    this.index = new GridIndex(this.xs, this.ys, this.count, x0, y0, x1 - x0, y1 - y0, cw, ch);
    return this.index;
  }

  draw(pass: RenderPass, frame: FrameState): void {
    if (this.errors.count) this.errors.draw(pass, frame);
    this.mark.draw(pass, frame);
  }

  svgNodes(frame: FrameState): SvgNode[] {
    const points = this.directMode ? this.directNodes(frame.now, frame.highlight, !!frame.exporting) : this.mark.svgNodes(frame.now, frame.highlight, !frame.exporting);
    return this.errors.count ? [...this.errors.svgNodes(frame.now, frame.highlight, !frame.exporting), ...points] : points;
  }

  toSvg(now: number): string {
    return this.errors.toSvg(now) + (this.directMode ? nodesToString(this.directNodes(now, NO_HIGHLIGHT, true)) : this.mark.toSvg(now));
  }

  /**
   * Typed-array mode as vector nodes: one node per point, thinned evenly to at
   * most {@link MAX_VECTOR_POINTS} (SVG and 2D canvas cannot keep millions
   * interactive). Points grow in with the same sweep as on the GPU. Settled
   * nodes are cached, so hovering only swaps between a plain and a faded copy.
   */
  private directNodes(now: number, hl: HighlightState, exporting: boolean): SvgNode[] {
    const a = this.directAnim;
    const animating = !exporting && !!a && a.enter && now - a.start < a.transition.duration;
    const fadeA = hl[3] >= 0.5 ? hl[2] : 1;
    if (!animating && this.vectorCache) {
      const base = this.vectorCache.base;
      if (hl[3] < 0.5) return base;
      let faded = base;
      if (fadeA < 1) {
        faded = this.vectorCache.faded.get(fadeA) ?? base.map((n) => ({ ...n, attrs: { ...n.attrs, opacity: num(fadeA) } }));
        this.vectorCache.faded.set(fadeA, faded);
      }
      const out = new Array<SvgNode>(base.length);
      const order = this.vectorOrder;
      const grow = this.mark.hoverGrow;
      for (let k = 0; k < base.length; k++) {
        const i = order[k];
        if (!hlMatch(hl, this.seriesIndex[this.owner[i]] ?? -1, this.pointIdx[i])) out[k] = faded[k];
        else {
          // The highlighted point lifts by the mark's hover growth, as in the shader.
          const n = base[k];
          const size = this.sizes[i] + grow * 2;
          out[k] = { ...n, attrs: n.tag === 'circle' ? { ...n.attrs, r: num(size / 2) } : { ...n.attrs, d: symbolPath(this.seriesShape[this.owner[i]], this.px(i), this.py(i), size) } };
        }
      }
      return out;
    }
    const step = Math.max(1, Math.ceil(this.count / MAX_VECTOR_POINTS));
    const out: SvgNode[] = [];
    const order: number[] = [];
    const sw = this.mark.strokeWidth;
    const t = animating && a ? Math.min(1, Math.max(0, (now - a.start) / a.transition.duration)) : 1;
    const progress = (i: number) => {
      if (!animating || !a) return 1;
      const delay = Math.min(1, Math.max(0, (this.px(i) - a.x0) / a.w));
      return ease(localProgress(t, delay, a.transition.stagger), EASING_ID[a.transition.easing]);
    };
    for (let i = 0; i < this.count; i += step) {
      const size = this.sizes[i] * progress(i);
      if (size <= 0.01) continue;
      const fill = unpack(this.colors[i]);
      // Each drawn point stands for `step` points: compound their opacity so dense, faint clouds keep their density.
      if (step > 1 && fill.a < 1) fill.a = 1 - Math.pow(1 - fill.a, step);
      const shape = this.seriesShape[this.owner[i]] ?? 0;
      const x = this.px(i);
      const y = this.py(i);
      const attrs: Record<string, string | number> = shape === 0 ? { cx: num(x), cy: num(y), r: num(size / 2), fill: fill.rgb } : { d: symbolPath(shape, x, y, size), fill: fill.rgb };
      if (fill.a < 1) attrs['fill-opacity'] = num(fill.a);
      if (sw > 0) {
        const st = unpack(this.seriesStroke[this.owner[i]] ?? 0);
        attrs.stroke = st.rgb;
        if (st.a < 1) attrs['stroke-opacity'] = num(st.a);
        attrs['stroke-width'] = sw;
      }
      out.push({ key: `d${i}`, tag: shape === 0 ? 'circle' : 'path', attrs });
      order.push(i);
    }
    this.vectorOrder = order;
    if (animating) {
      this.vectorCache = null;
      // Fade like the settled path does.
      if (fadeA < 1) for (let k = 0; k < out.length; k++) if (!hlMatch(hl, this.seriesIndex[this.owner[order[k]]] ?? -1, this.pointIdx[order[k]])) out[k].attrs.opacity = num(fadeA);
      return out;
    }
    this.vectorCache = { base: out, faded: new Map() };
    return this.directNodes(now, hl, exporting);
  }

  hitTest(x: number, y: number): HitResult | null {
    if (!this.count) return null;
    const v = this.view;
    const bx = v ? (x - v[2]) / v[0] : x;
    const by = v ? (y - v[3]) / v[1] : y;
    const hit = this.hitIndex().nearest(bx, by, 24, v ? v[0] : 1, v ? v[1] : 1);
    if (!hit) return null;
    const s = this.series[this.owner[hit.i]];
    if (!s || s.options.excludeFromInteraction) return null;
    const radius = this.sizes[hit.i] / 2 + 6;
    if (hit.d > radius) return null;
    return { series: s, dataIndex: this.pointIdx[hit.i], anchor: { x: this.px(hit.i), y: this.py(hit.i) }, distance: hit.d };
  }

  itemsAtIndex(): TooltipItem[] {
    return [];
  }

  itemAnchor(seriesId: string, dataIndex: number) {
    const si = this.series.findIndex((s) => s.id === seriesId);
    if (!this.anchors) {
      const m = new Map<string, number>();
      for (let i = this.count - 1; i >= 0; i--) m.set(`${this.owner[i]}|${this.pointIdx[i]}`, i);
      this.anchors = m;
    }
    const at = this.anchors.get(`${si}|${dataIndex}`);
    return at === undefined ? null : { x: this.px(at), y: this.py(at) };
  }

  isAnimating(now: number): boolean {
    return this.mark.isAnimating(now) || this.errors.isAnimating(now);
  }

  setDevice(device: GpuDevice): void {
    this.device = device;
    // The new device has no buffer to keep.
    this.built = null;
    this.view = null;
    this.mark.baseView = null;
    this.mark.setDevice(device);
    this.errors.setDevice(device);
  }

  destroy(): void {
    this.mark.destroy();
    this.errors.destroy();
  }
}

export const scatterSeries: SeriesDefinition<ScatterSeriesOptions> = {
  type: 'scatter',
  coordinates: 'cartesian',
  normalize(o, ctx) {
    if (o.positions) {
      return toResolvedSeries(o, [{ id: o.id ?? `scatter-${ctx.nextIndex()}`, label: o.label ?? 'Series', points: [] }], ctx, 'circle');
    }
    const groups = normalizeGroups(o, ctx, { dimension: 'x', metric: 'y' }, o.id ?? `scatter-${ctx.nextIndex()}`);
    for (const g of groups) {
      for (const p of g.points) {
        const d = p.datum;
        if (!d) continue;
        if (d.id !== undefined) p.key = `${g.id}::${String(d.id)}`;
        const size = o.sizeField ? toNumber(d[o.sizeField]) : null;
        if (size !== null) p.size = size;
        const cv = toNumber(o.colorValueField ? d[o.colorValueField] : d.colorValue);
        if (cv !== null) p.colorValue = cv;
      }
    }
    return toResolvedSeries(o, groups, ctx, 'circle');
  },
  requirements(series) {
    const xs: number[] = [];
    const ys: number[] = [];
    for (const s of series) {
      if (s.hidden) continue;
      const pos = s.options.positions;
      if (pos) {
        // Cached per series object: a zoom re-runs layout on the same (cached) series without rescanning millions of points.
        let e = extents.get(s);
        if (!e) {
          let x0 = Infinity;
          let x1 = -Infinity;
          let y0 = Infinity;
          let y1 = -Infinity;
          for (let i = 0; i + 1 < pos.length; i += 2) {
            const x = pos[i];
            const y = pos[i + 1];
            if (x < x0) x0 = x;
            if (x > x1) x1 = x;
            if (y < y0) y0 = y;
            if (y > y1) y1 = y;
          }
          // Intervals widen the extent so the whiskers fit.
          eachErrorPoint(s, (_k, _i, _x, _y, ex, ey) => {
            if (ex) (x0 = Math.min(x0, ex[0])), (x1 = Math.max(x1, ex[1]));
            if (ey) (y0 = Math.min(y0, ey[0])), (y1 = Math.max(y1, ey[1]));
          });
          e = [x0, x1, y0, y1];
          extents.set(s, e);
        }
        const [x0, x1, y0, y1] = e;
        xs.push(x0, x1);
        ys.push(y0, y1);
        continue;
      }
      for (const p of s.points) {
        if (p.y === null) continue;
        xs.push(Number(p.x));
        ys.push(p.y);
      }
      eachErrorPoint(s, (_k, _i, _x, _y, ex, ey) => {
        if (ex) xs.push(ex[0], ex[1]);
        if (ey) ys.push(ey[0], ey[1]);
      });
    }
    return { x: { values: xs, preferredType: 'linear' }, y: { values: ys, preferredType: 'linear' } };
  },
  formatValue(s, p, f) {
    const x = Number(p.x);
    const ex = s.options.errorX !== undefined ? errorBounds(s.options.errorX, x, p.index, p.datum) : null;
    return `(${withErrorText(f.number(x), x, ex, (v) => f.number(v))}, ${formatWithError(s, p, f)})`;
  },
  describeItem(s, p, f, ctx) {
    const d = p.datum;
    const name = typeof d?.label === 'string' ? d.label : typeof d?.name === 'string' ? d.name : undefined;
    const size = p.size !== undefined ? `, ${currentMessages().pointSize(f.number(p.size))}` : '';
    const x = Number(p.x);
    const ex = s.options.errorX !== undefined ? errorBounds(s.options.errorX, x, p.index, p.datum) : null;
    const xErr = errorSentence(x, ex, (v) => f.number(v), 'x ');
    const yErr = describeError(s, p, f, undefined, 'y ');
    return `${s.label}${name ? `, ${name}` : ''}: x ${ctx ? ctx.formatX(s, p.x) : f.number(Number(p.x))}, y ${valueText(s, p.y, f, p.index)}${size}${xErr}${yErr}`;
  },
  summarize: (series, f) =>
    summarizeEach(series, (s) => {
      const pos = s.options.positions;
      const xs: number[] = [];
      const ys: number[] = [];
      if (pos) for (let i = 0; i + 1 < pos.length && xs.length < 200_000; i += 2) xs.push(pos[i]), ys.push(pos[i + 1]);
      else for (const p of s.points) if (p.y !== null) xs.push(Number(p.x)), ys.push(p.y);
      if (!xs.length) return currentMessages().seriesNone(s.label, 'points');
      const n = pos ? pos.length >> 1 : xs.length;
      const ext = (v: number[]) => v.reduce((a, b) => [Math.min(a[0], b), Math.max(a[1], b)], [Infinity, -Infinity]);
      const [x0, x1] = ext(xs);
      const [y0, y1] = ext(ys);
      return currentMessages().scatterSummary({ series: s.label, points: plural(n, 'point', f), xFrom: f.number(x0), xTo: f.number(x1), yFrom: valueText(s, y0, f), yTo: valueText(s, y1, f), correlation: correlationText(correlation(xs, ys), f) });
    }),
  createRenderer: (device) => new ScatterRenderer(device),
};
