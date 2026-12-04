import type { GpuDevice } from '@rsc-gl/gpu';
import { ticks } from 'd3-array';
import type { Formatter } from '../format/format';
import { strip, type MeshItem } from '../marks/mesh-mark';
import { resolveColor, withAlpha } from '../theme/colors';
import type { BaseSeriesOptions, ColorInput, Datum } from '../types';
import { plural, summarizeEach } from '../a11y/describe';
import { currentMessages } from '../i18n/messages';
import { GeomRenderer, type GeomHit, type GeomOutput } from './geom-renderer';
import { extentOf, gradientLegendEntry, sequentialRamp, xyValues, type SequentialColorOptions } from './hexbin';
import { toNumber, toResolvedSeries } from './normalize';
import type { HitResult, LayoutContext, ResolvedSeries, SeriesDefinition, SeriesPoint } from './types';

/* ------------------------------------------------------------------ stroke geometry (shared) */

/**
 * Triangles of a polyline `width` px wide with mitered joins (no overlapping segments, so translucent
 * lines have no darker joints). `pts` is flat xy pairs; `closed` joins the last point to the first.
 * Always (n - 1) × 6 vertices (n × 6 when closed), so a polyline morphs into another of the same length.
 */
export function strokeTriangles(pts: ArrayLike<number>, width: number, closed = false): Float32Array {
  const n = pts.length / 2;
  if (n < 2) return new Float32Array(0);
  const hw = width / 2;
  const m = closed ? n + 1 : n;
  const P = (i: number) => {
    const k = closed ? ((i % n) + n) % n : Math.min(n - 1, Math.max(0, i));
    return [pts[k * 2], pts[k * 2 + 1]];
  };
  // Unit normal of segment i → i + 1 (the previous one for zero-length segments).
  const normals: [number, number][] = [];
  let last: [number, number] = [0, -1];
  for (let i = 0; i < m - 1; i++) {
    const [ax, ay] = P(i);
    const [bx, by] = P(i + 1);
    const dx = bx - ax;
    const dy = by - ay;
    const len = Math.hypot(dx, dy);
    if (len > 1e-9) last = [-dy / len, dx / len];
    normals.push(last);
  }
  const left = new Float32Array(m * 2);
  const right = new Float32Array(m * 2);
  for (let i = 0; i < m; i++) {
    const prev = i > 0 ? normals[i - 1] : closed ? normals[normals.length - 1] : normals[0];
    const next = i < m - 1 ? normals[i] : closed ? normals[0] : normals[normals.length - 1];
    let nx = prev[0] + next[0];
    let ny = prev[1] + next[1];
    const nl = Math.hypot(nx, ny);
    let scale = hw;
    if (nl < 1e-6) {
      // A full reversal: use the segment's own normal.
      nx = next[0];
      ny = next[1];
    } else {
      nx /= nl;
      ny /= nl;
      // Miter length, limited so sharp turns do not spike.
      const cos = nx * next[0] + ny * next[1];
      scale = hw / Math.max(0.5, cos);
    }
    const [x, y] = P(i);
    left[i * 2] = x + nx * scale;
    left[i * 2 + 1] = y + ny * scale;
    right[i * 2] = x - nx * scale;
    right[i * 2 + 1] = y - ny * scale;
  }
  return strip(left, right);
}

/** Concatenates triangle arrays into one. */
export function concatTriangles(parts: ArrayLike<number>[]): Float32Array {
  let n = 0;
  for (const p of parts) n += p.length;
  const out = new Float32Array(n);
  let o = 0;
  for (const p of parts) {
    out.set(p as ArrayLike<number>, o);
    o += p.length;
  }
  return out;
}

/* ------------------------------------------------------------------ marching squares */

/** A contour line in grid coordinates (column, row; row 0 at the first row of values). */
export interface IsoLine {
  /** Flat xy pairs. */
  points: number[];
  /** True when the line is a ring (it ends where it starts). */
  closed: boolean;
}

/**
 * Contour lines of a grid (`values` row-major, `nx` columns by `ny` rows) at `threshold`, by marching
 * squares: each cell's corners at or above the threshold pick the edges the line crosses, with the
 * crossing points interpolated linearly along the edges. The two ambiguous (saddle) cases are resolved
 * by the cell's center value (the mean of its corners): when the center is at or above the threshold
 * the high corners are joined through the cell, otherwise they are cut off separately. Segments are
 * stitched into polylines; lines touching the grid's border stay open.
 */
export function isolines(values: ArrayLike<number>, nx: number, ny: number, threshold: number): IsoLine[] {
  const v = (i: number, j: number) => values[j * nx + i];
  const H = (i: number, j: number) => (j * nx + i) * 2;
  const V = (i: number, j: number) => (j * nx + i) * 2 + 1;
  const segs: number[] = [];
  const pos = new Map<number, [number, number]>();
  const cross = (id: number): void => {
    if (pos.has(id)) return;
    const cell = id >> 1;
    const i = cell % nx;
    const j = (cell - i) / nx;
    const a = v(i, j);
    if (id & 1) {
      const b = v(i, j + 1);
      pos.set(id, [i, j + (threshold - a) / (b - a)]);
    } else {
      const b = v(i + 1, j);
      pos.set(id, [i + (threshold - a) / (b - a), j]);
    }
  };
  const seg = (a: number, b: number) => {
    cross(a);
    cross(b);
    segs.push(a, b);
  };
  for (let j = 0; j < ny - 1; j++)
    for (let i = 0; i < nx - 1; i++) {
      const bl = v(i, j);
      const br = v(i + 1, j);
      const tr = v(i + 1, j + 1);
      const tl = v(i, j + 1);
      if (!(Number.isFinite(bl) && Number.isFinite(br) && Number.isFinite(tr) && Number.isFinite(tl))) continue;
      const code = (tl >= threshold ? 8 : 0) | (tr >= threshold ? 4 : 0) | (br >= threshold ? 2 : 0) | (bl >= threshold ? 1 : 0);
      if (code === 0 || code === 15) continue;
      const B = H(i, j);
      const T = H(i, j + 1);
      const L = V(i, j);
      const R = V(i + 1, j);
      const center = (bl + br + tr + tl) / 4 >= threshold;
      switch (code) {
        case 1:
        case 14:
          seg(L, B);
          break;
        case 2:
        case 13:
          seg(B, R);
          break;
        case 3:
        case 12:
          seg(L, R);
          break;
        case 4:
        case 11:
          seg(R, T);
          break;
        case 6:
        case 9:
          seg(B, T);
          break;
        case 7:
        case 8:
          seg(L, T);
          break;
        case 5:
          // bl and tr high.
          if (center) {
            seg(B, R);
            seg(L, T);
          } else {
            seg(L, B);
            seg(R, T);
          }
          break;
        case 10:
          // br and tl high.
          if (center) {
            seg(L, B);
            seg(R, T);
          } else {
            seg(B, R);
            seg(L, T);
          }
          break;
      }
    }
  return stitch(segs, pos);
}

/** Joins segments (pairs of edge ids) that share an edge into polylines. */
function stitch(segs: number[], pos: Map<number, [number, number]>): IsoLine[] {
  const count = segs.length / 2;
  const byEdge = new Map<number, number[]>();
  for (let s = 0; s < count; s++)
    for (const e of [segs[s * 2], segs[s * 2 + 1]]) {
      const l = byEdge.get(e);
      if (l) l.push(s);
      else byEdge.set(e, [s]);
    }
  const used = new Uint8Array(count);
  const out: IsoLine[] = [];
  const walk = (start: number, from: number): IsoLine => {
    const edges = [from];
    let s = start;
    let at = from;
    for (;;) {
      used[s] = 1;
      const next = segs[s * 2] === at ? segs[s * 2 + 1] : segs[s * 2];
      edges.push(next);
      at = next;
      const cand = byEdge.get(at)!.find((k) => !used[k]);
      if (cand === undefined) break;
      s = cand;
    }
    const closed = edges.length > 2 && edges[0] === edges[edges.length - 1];
    if (closed) edges.pop();
    const points: number[] = [];
    for (const e of edges) points.push(...pos.get(e)!);
    return { points, closed };
  };
  // Open lines start at a border edge (one segment), so each is walked from one end to the other.
  for (const [e, list] of byEdge) if (list.length === 1 && !used[list[0]]) out.push(walk(list[0], e));
  for (let s = 0; s < count; s++) if (!used[s]) out.push(walk(s, segs[s * 2]));
  return out;
}

/* ------------------------------------------------------------------ filled bands */

type Vtx = [number, number, number];

/** Sutherland–Hodgman clip of a convex polygon (x, y, value) to `value >= t` (keepAbove) or `value < t`. */
function clip(poly: Vtx[], t: number, keepAbove: boolean): Vtx[] {
  const inside = (p: Vtx) => (keepAbove ? p[2] >= t : p[2] < t);
  const out: Vtx[] = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const ia = inside(a);
    const ib = inside(b);
    if (ia) out.push(a);
    if (ia !== ib) {
      const k = (t - a[2]) / (b[2] - a[2]);
      out.push([a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, t]);
    }
  }
  return out;
}

function band(poly: Vtx[], lo: number, hi: number, out: number[]): void {
  let p = clip(poly, lo, true);
  if (Number.isFinite(hi) && p.length >= 3) p = clip(p, hi, false);
  if (p.length < 3) return;
  for (let k = 1; k < p.length - 1; k++) out.push(p[0][0], p[0][1], p[k][0], p[k][1], p[k + 1][0], p[k + 1][1]);
}

const saddle = (bl: number, br: number, tr: number, tl: number, t: number) => {
  const c = (tl >= t ? 8 : 0) | (tr >= t ? 4 : 0) | (br >= t ? 2 : 0) | (bl >= t ? 1 : 0);
  return c === 5 || c === 10;
};

/**
 * Triangles (grid coordinates) covering the region where `lo <= value < hi` (`hi` may be Infinity).
 * Cells inside the band are two triangles; cells crossed by a boundary are clipped along the same
 * straight chords marching squares draws, and saddle cells are split into four triangles around their
 * center (the mean of the corners), the same rule the lines use.
 */
export function isobandTriangles(values: ArrayLike<number>, nx: number, ny: number, lo: number, hi: number): Float32Array {
  const out: number[] = [];
  for (let j = 0; j < ny - 1; j++)
    for (let i = 0; i < nx - 1; i++) {
      const bl = values[j * nx + i];
      const br = values[j * nx + i + 1];
      const tr = values[(j + 1) * nx + i + 1];
      const tl = values[(j + 1) * nx + i];
      if (!(Number.isFinite(bl) && Number.isFinite(br) && Number.isFinite(tr) && Number.isFinite(tl))) continue;
      const mn = Math.min(bl, br, tr, tl);
      const mx = Math.max(bl, br, tr, tl);
      if (mx < lo || mn >= hi) continue;
      if (mn >= lo && mx < hi) {
        out.push(i, j, i + 1, j, i + 1, j + 1, i, j, i + 1, j + 1, i, j + 1);
        continue;
      }
      const quad: Vtx[] = [
        [i, j, bl],
        [i + 1, j, br],
        [i + 1, j + 1, tr],
        [i, j + 1, tl],
      ];
      if (saddle(bl, br, tr, tl, lo) || (Number.isFinite(hi) && saddle(bl, br, tr, tl, hi))) {
        const c: Vtx = [i + 0.5, j + 0.5, (bl + br + tr + tl) / 4];
        for (let k = 0; k < 4; k++) band([quad[k], quad[(k + 1) % 4], c], lo, hi, out);
      } else band(quad, lo, hi, out);
    }
  return Float32Array.from(out);
}

/* ------------------------------------------------------------------ density */

/** A grid of values: `values[j * width + i]`, row 0 at `y0`, column 0 at `x0`; nodes span x0..x1 and y0..y1. */
export interface ContourGrid {
  values: ArrayLike<number>;
  /** Columns (nodes along x). */
  width: number;
  /** Rows (nodes along y). */
  height: number;
  x0?: number;
  x1?: number;
  y0?: number;
  y1?: number;
}

/** Silverman's rule-of-thumb bandwidth for a sample. */
export function silverman(values: ArrayLike<number>): number {
  const v: number[] = [];
  for (let i = 0; i < values.length; i++) if (Number.isFinite(values[i])) v.push(values[i]);
  const n = v.length;
  if (n < 2) return 1;
  v.sort((a, b) => a - b);
  const mean = v.reduce((a, b) => a + b, 0) / n;
  const sd = Math.sqrt(v.reduce((a, b) => a + (b - mean) ** 2, 0) / (n - 1));
  const q = (p: number) => {
    const pos = (n - 1) * p;
    const lo = Math.floor(pos);
    return v[lo] + (v[Math.min(n - 1, lo + 1)] - v[lo]) * (pos - lo);
  };
  const iqr = q(0.75) - q(0.25);
  const spread = Math.min(sd, iqr / 1.34) || sd || Math.abs(mean) * 0.1 || 1;
  return 0.9 * spread * n ** -0.2;
}

function gaussianKernel(sigma: number): Float64Array {
  const r = Math.max(1, Math.ceil(sigma * 3));
  const k = new Float64Array(r * 2 + 1);
  let sum = 0;
  for (let i = -r; i <= r; i++) {
    const w = sigma > 1e-9 ? Math.exp(-0.5 * (i / sigma) ** 2) : i === 0 ? 1 : 0;
    k[i + r] = w;
    sum += w;
  }
  for (let i = 0; i < k.length; i++) k[i] /= sum;
  return k;
}

/**
 * 2D kernel density of x / y points on a grid: points are spread onto the four nearest grid nodes
 * (linear binning), then blurred with a separable Gaussian. Values are a probability density (per unit
 * of x times y), so they integrate to 1 over the plane (or to the total weight with `weights`).
 */
export function density2D(
  xs: ArrayLike<number>,
  ys: ArrayLike<number>,
  o: { gridSize?: number | [number, number]; bandwidth?: number | [number, number]; domainX?: [number, number]; domainY?: [number, number]; weights?: ArrayLike<number> } = {},
): Required<ContourGrid> & { values: Float64Array } {
  const fx: number[] = [];
  const fy: number[] = [];
  const fw: number[] = [];
  const n = Math.min(xs.length, ys.length);
  for (let i = 0; i < n; i++) {
    const w = o.weights ? o.weights[i] : 1;
    if (Number.isFinite(xs[i]) && Number.isFinite(ys[i]) && Number.isFinite(w)) {
      fx.push(xs[i]);
      fy.push(ys[i]);
      fw.push(w);
    }
  }
  const bw = Array.isArray(o.bandwidth) ? o.bandwidth : o.bandwidth !== undefined ? [o.bandwidth, o.bandwidth] : [silverman(fx), silverman(fy)];
  const bx = bw[0] > 0 ? bw[0] : 1;
  const by = bw[1] > 0 ? bw[1] : 1;
  const ex = extentOf(fx) ?? [0, 1];
  const ey = extentOf(fy) ?? [0, 1];
  // Three bandwidths of margin let the outer contours close.
  const [x0, x1] = o.domainX ?? [ex[0] - 3 * bx, ex[1] + 3 * bx];
  const [y0, y1] = o.domainY ?? [ey[0] - 3 * by, ey[1] + 3 * by];
  const gs = Array.isArray(o.gridSize) ? o.gridSize : [o.gridSize ?? 64, o.gridSize ?? 64];
  const nx = Math.max(3, Math.round(gs[0]));
  const ny = Math.max(3, Math.round(gs[1]));
  const dx = (x1 - x0) / (nx - 1) || 1;
  const dy = (y1 - y0) / (ny - 1) || 1;
  const grid = new Float64Array(nx * ny);
  let total = 0;
  for (let k = 0; k < fx.length; k++) {
    const u = (fx[k] - x0) / dx;
    const v = (fy[k] - y0) / dy;
    if (u < 0 || v < 0 || u > nx - 1 || v > ny - 1) continue;
    const i = Math.min(nx - 2, Math.floor(u));
    const j = Math.min(ny - 2, Math.floor(v));
    const a = u - i;
    const b = v - j;
    const w = fw[k];
    grid[j * nx + i] += (1 - a) * (1 - b) * w;
    grid[j * nx + i + 1] += a * (1 - b) * w;
    grid[(j + 1) * nx + i] += (1 - a) * b * w;
    grid[(j + 1) * nx + i + 1] += a * b * w;
    total += w;
  }
  const blur = (src: Float64Array, kern: Float64Array, alongX: boolean): Float64Array => {
    const out = new Float64Array(src.length);
    const r = (kern.length - 1) / 2;
    for (let j = 0; j < ny; j++)
      for (let i = 0; i < nx; i++) {
        let s = 0;
        for (let t = -r; t <= r; t++) {
          const ii = alongX ? i + t : i;
          const jj = alongX ? j : j + t;
          if (ii < 0 || jj < 0 || ii >= nx || jj >= ny) continue;
          s += src[jj * nx + ii] * kern[t + r];
        }
        out[j * nx + i] = s;
      }
    return out;
  };
  let values = blur(grid, gaussianKernel(bx / dx), true);
  values = blur(values, gaussianKernel(by / dy), false);
  const norm = o.weights ? 1 / (dx * dy) : total > 0 ? 1 / (total * dx * dy) : 0;
  for (let i = 0; i < values.length; i++) values[i] *= norm;
  return { values, width: nx, height: ny, x0, x1, y0, y1 };
}

/** Contour levels: explicit values (sorted) or about `count` nice values strictly above the minimum. */
export function contourThresholds(values: ArrayLike<number>, spec: number | ReadonlyArray<number> = 10): number[] {
  if (typeof spec !== 'number') return [...spec].filter(Number.isFinite).sort((a, b) => a - b);
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  if (!(hi > lo)) return [];
  return ticks(lo, hi, Math.max(1, spec)).filter((t) => t > lo && t <= hi);
}

/* ------------------------------------------------------------------ series */

/**
 * Contour plot / 2D density: filled bands and lines of equal value. Either estimates the density of
 * x / y points (a Gaussian kernel on a grid) or contours a grid of values you supply.
 */
export interface ContourSeriesOptions extends Omit<BaseSeriesOptions, 'type' | 'data'>, SequentialColorOptions {
  type: 'contour';
  /** Rows with `xField` / `yField` (default `x` / `y`). Use `x` / `y` arrays for large data. */
  data?: ReadonlyArray<Datum>;
  x?: ArrayLike<number>;
  y?: ArrayLike<number>;
  xField?: string;
  yField?: string;
  /** Row field weighting each point in the density. */
  weightField?: string;
  /** A grid of values to contour instead of estimating a density (row-major, row 0 at `y0`). */
  grid?: ContourGrid;
  /** Density grid nodes per axis. Default 64. */
  gridSize?: number | [number, number];
  /** Kernel bandwidth in data units, one for both axes or [x, y]. Default: Silverman's rule per axis. */
  bandwidth?: number | [number, number];
  /** About this many nice levels (default 10), or the exact levels. */
  thresholds?: number | ReadonlyArray<number>;
  /** Fill the bands between levels. Default true. */
  fill?: boolean;
  /** Draw a line on each level. Default true. */
  lines?: boolean;
  /** Line width in px. Default 1. */
  lineWidth?: number;
  /** Line color. Default: a translucent dark line over fills, the level's ramp color without fills. */
  lineColor?: ColorInput;
  /** Opacity of the filled bands. Default 0.9. */
  fillOpacity?: number;
  domainX?: [number, number];
  domainY?: [number, number];
}

/** Datum of each band. */
export interface ContourBandDatum extends Datum {
  /** Lower level (inclusive). */
  lo: number;
  /** Upper level (exclusive); Infinity for the top band. */
  hi: number;
  /** Share of the grid's area inside the band. */
  areaShare: number;
}

type ContourOpts = ContourSeriesOptions & BaseSeriesOptions;
interface ContourGeom {
  grid: Required<ContourGrid>;
  levels: number[];
  /** Band triangles in grid coordinates, one per level. */
  bands: Float32Array[];
  /** Lines in grid coordinates, one list per level. */
  lines: IsoLine[][];
}
type ContourSeries = ResolvedSeries<ContourOpts> & { contour?: ContourGeom };

function gridOf(o: ContourOpts, rows: ReadonlyArray<Datum>): Required<ContourGrid> {
  if (o.grid) {
    const g = o.grid;
    return { values: g.values, width: g.width, height: g.height, x0: g.x0 ?? 0, x1: g.x1 ?? g.width - 1, y0: g.y0 ?? 0, y1: g.y1 ?? g.height - 1 };
  }
  const { xs, ys } = xyValues(o, rows);
  const weights = o.weightField ? Float64Array.from(rows, (r) => toNumber(r[o.weightField!]) ?? NaN) : undefined;
  return density2D(xs, ys, { gridSize: o.gridSize, bandwidth: o.bandwidth, domainX: o.domainX, domainY: o.domainY, weights });
}

const levelText = (v: number, f: Formatter, s: ContourSeries) => f.number(v, s.options.numberFormat ?? ',.3~g');
const bandText = (d: ContourBandDatum, f: Formatter, s: ContourSeries) =>
  Number.isFinite(d.hi) ? `${levelText(d.lo, f, s)} to ${levelText(d.hi, f, s)}` : `${levelText(d.lo, f, s)} and above`;

class ContourRenderer extends GeomRenderer {
  private live: ContourSeries[] = [];

  protected build(series: ContourSeries[], ctx: LayoutContext): GeomOutput {
    const meshes: MeshItem[] = [];
    const hits: GeomHit[] = [];
    this.live = [];
    for (const s of series) {
      const xa = ctx.xAxis(s.xAxisId);
      const ya = ctx.yAxis(s.yAxisId);
      const c = s.contour;
      if (!xa || !ya || !c) continue;
      this.live.push(s);
      const o = s.options;
      const g = c.grid;
      const sx = (g.x1 - g.x0) / (g.width - 1);
      const sy = (g.y1 - g.y0) / (g.height - 1);
      // Grid coordinates to px (linear axes are affine, so two samples per axis are enough).
      const X0 = xa.scale.map(g.x0);
      const Xk = xa.scale.map(g.x0 + sx) - X0;
      const Y0 = ya.scale.map(g.y0);
      const Yk = ya.scale.map(g.y0 + sy) - Y0;
      const toPx = (src: ArrayLike<number>): Float32Array => {
        const out = new Float32Array(src.length);
        for (let i = 0; i < src.length; i += 2) {
          out[i] = X0 + src[i] * Xk;
          out[i + 1] = Y0 + src[i + 1] * Yk;
        }
        return out;
      };
      // Entrance: each level unfolds vertically from the middle of the grid, lowest level first.
      const midY = Y0 + ((g.height - 1) / 2) * Yk;
      const fold = (tri: Float32Array): Float32Array => {
        const e = new Float32Array(tri);
        for (let i = 1; i < e.length; i += 2) e[i] = midY + (e[i] - midY) * 0.02;
        return e;
      };
      const ramp = sequentialRamp(o, c.levels);
      const fillOn = o.fill !== false;
      const linesOn = o.lines !== false;
      const fillAlpha = o.fillOpacity ?? 0.9;
      const ink = o.lineColor ? resolveColor(o.lineColor, ctx.scheme) : fillOn ? withAlpha(resolveColor(ctx.theme.textColor, ctx.scheme), 0.35) : null;
      const lw = o.lineWidth ?? 1;
      s.points.forEach((p, k) => {
        const lvl = c.levels[k];
        const color = ramp.color(lvl);
        if (fillOn && c.bands[k].length) {
          const tri = toPx(c.bands[k]);
          const key = `${s.id}|b${k}`;
          meshes.push({ key, seriesIndex: s.index, dataIndex: p.index, triangles: tri, color: withAlpha(color, fillAlpha * color[3]), enter: fold(tri) });
          hits.push({ kind: 'mesh', key, series: s, dataIndex: p.index, anchor: anchorOf(tri) });
        }
        if (linesOn && c.lines[k].length) {
          const parts = c.lines[k].map((l) => strokeTriangles(toPx(l.points), lw, l.closed));
          const tri = concatTriangles(parts);
          if (!tri.length) return;
          const key = `${s.id}|l${k}`;
          meshes.push({ key, seriesIndex: s.index, dataIndex: p.index, triangles: tri, color: ink ?? color, enter: fold(tri) });
          if (!fillOn) hits.push({ kind: 'anchor', key, series: s, dataIndex: p.index, anchor: anchorOf(tri) });
        }
      });
    }
    return { meshes, hits };
  }

  /** Looks the value up under the pointer (bilinear on the grid) and returns the band it falls in. */
  override hitTest(x: number, y: number, ctx: LayoutContext, now: number): HitResult | null {
    for (let n = this.live.length - 1; n >= 0; n--) {
      const s = this.live[n];
      const c = s.contour;
      const xa = ctx.xAxis(s.xAxisId);
      const ya = ctx.yAxis(s.yAxisId);
      if (!c || !xa || !ya || s.options.excludeFromInteraction) continue;
      const g = c.grid;
      const u = ((Number(xa.scale.invert(x)) - g.x0) / (g.x1 - g.x0)) * (g.width - 1);
      const v = ((Number(ya.scale.invert(y)) - g.y0) / (g.y1 - g.y0)) * (g.height - 1);
      if (!(u >= 0 && v >= 0 && u <= g.width - 1 && v <= g.height - 1)) continue;
      const value = bilinear(g, u, v);
      let k = -1;
      for (let i = 0; i < c.levels.length; i++) if (value >= c.levels[i]) k = i;
      if (k < 0) continue;
      return { series: s, dataIndex: k, anchor: { x, y }, distance: 0 };
    }
    return super.hitTest(x, y, ctx, now);
  }
}

function anchorOf(tri: Float32Array): { x: number; y: number } {
  // The topmost vertex: a stable spot on the shape for keyboard focus.
  let bx = 0;
  let by = Infinity;
  for (let i = 0; i < tri.length; i += 2)
    if (tri[i + 1] < by) {
      by = tri[i + 1];
      bx = tri[i];
    }
  return { x: bx, y: Number.isFinite(by) ? by : 0 };
}

/** Grid value at fractional grid coordinates. */
export function bilinear(g: { values: ArrayLike<number>; width: number; height: number }, u: number, v: number): number {
  const i = Math.min(g.width - 2, Math.max(0, Math.floor(u)));
  const j = Math.min(g.height - 2, Math.max(0, Math.floor(v)));
  const a = u - i;
  const b = v - j;
  const at = (ii: number, jj: number) => g.values[jj * g.width + ii];
  return at(i, j) * (1 - a) * (1 - b) + at(i + 1, j) * a * (1 - b) + at(i, j + 1) * (1 - a) * b + at(i + 1, j + 1) * a * b;
}

function triangleArea(tri: Float32Array): number {
  let a = 0;
  for (let i = 0; i < tri.length; i += 6) a += Math.abs((tri[i + 2] - tri[i]) * (tri[i + 5] - tri[i + 1]) - (tri[i + 4] - tri[i]) * (tri[i + 3] - tri[i + 1])) / 2;
  return a;
}

export const contourSeries: SeriesDefinition<ContourOpts> = {
  type: 'contour',
  coordinates: 'cartesian',
  normalize(o, ctx) {
    const rows = (Array.isArray(o.data) ? o.data : (ctx.data ?? [])) as ReadonlyArray<Datum>;
    const grid = gridOf(o, rows);
    const levels = contourThresholds(grid.values, o.thresholds ?? 10);
    const bands = levels.map((lo, k) => isobandTriangles(grid.values, grid.width, grid.height, lo, levels[k + 1] ?? Infinity));
    const lines = o.lines === false ? levels.map(() => []) : levels.map((t) => isolines(grid.values, grid.width, grid.height, t));
    const cells = Math.max(1, (grid.width - 1) * (grid.height - 1));
    const points: SeriesPoint[] = levels.map((lo, k) => {
      const datum: ContourBandDatum = { lo, hi: levels[k + 1] ?? Infinity, areaShare: triangleArea(bands[k]) / cells };
      // The band's x is a label: the tooltip names the band in its value, not an x position.
      return { key: `level${k}`, index: k, x: `level ${k + 1}`, y: lo, datum };
    });
    const id = o.id ?? `contour-${ctx.nextIndex()}`;
    const series = toResolvedSeries(o, [{ id, label: o.label ?? (o.grid ? 'Value' : 'Density'), points }], ctx, 'gradient') as ContourSeries[];
    // Tooltip swatches show each band's own color.
    const ramp = sequentialRamp(o, levels);
    for (const p of points) p.color = ramp.color(p.y ?? 0);
    for (const s of series) s.contour = { grid, levels, bands, lines };
    return series;
  },
  requirements(series) {
    const xs: number[] = [];
    const ys: number[] = [];
    for (const s of series as ContourSeries[]) {
      const g = s.contour?.grid;
      if (!g) continue;
      xs.push(g.x0, g.x1);
      ys.push(g.y0, g.y1);
    }
    return { x: { values: xs, preferredType: 'linear' }, y: { values: ys, preferredType: 'linear' } };
  },
  legendEntries: (series, f) =>
    (series as ContourSeries[]).map((s) => gradientLegendEntry(s, sequentialRamp(s.options, s.contour?.levels ?? []), f, (v) => levelText(v, f, s))),
  formatValue(s, p, f) {
    const d = p.datum as ContourBandDatum;
    return bandText(d, f, s as ContourSeries);
  },
  describeItem(s, p, f) {
    const d = p.datum as ContourBandDatum | undefined;
    if (!d) return s.label;
    return currentMessages().contourItem({ level: String(p.index + 1), series: s.label, band: bandText(d, f, s as ContourSeries), share: f.number(d.areaShare, '.1~%') });
  },
  summarize: (series, f) =>
    summarizeEach(series as ContourSeries[], (s) => {
      const c = s.contour;
      if (!c || !c.levels.length) return currentMessages().seriesNone(s.label, 'contours');
      // Where the highest level sits (center of its first ring).
      const top = c.lines[c.lines.length - 1] ?? [];
      const g = c.grid;
      let peak: { x: string; y: string; areas?: string } | undefined;
      if (top.length) {
        const pts = top[0].points;
        let mx = 0;
        let my = 0;
        for (let i = 0; i < pts.length; i += 2) {
          mx += pts[i];
          my += pts[i + 1];
        }
        const k = pts.length / 2;
        const x = g.x0 + (mx / k / (g.width - 1)) * (g.x1 - g.x0);
        const y = g.y0 + (my / k / (g.height - 1)) * (g.y1 - g.y0);
        peak = { x: f.number(x, ',.3~r'), y: f.number(y, ',.3~r'), areas: top.length > 1 ? plural(top.length, 'separate area') : undefined };
      }
      return currentMessages().contourSummary({ series: s.label, levels: plural(c.levels.length, 'level'), from: levelText(c.levels[0], f, s), to: levelText(c.levels[c.levels.length - 1], f, s), peak });
    }),
  createRenderer: (d: GpuDevice) => new ContourRenderer(d),
};

