import type { EasingName } from '../animation/easing';
import type { MarkItem } from '../marks/instance-mark';
import { morphSource, scatter01 } from '../marks/morph-source';
import type { RectAttrs } from '../marks/rect-mark';
import { resolveColor, rgbaToCss, withAlpha, type RGBA } from '../theme/colors';
import type { BaseSeriesOptions, ColorInput, Datum } from '../types';
import { listText, percentText, plural, summarizeEach, valueText } from '../a11y/describe';
import { currentMessages } from '../i18n/messages';
import { formatSeriesValue } from './format-value';
import { GeomRenderer, type GeomHit, type GeomLabel, type GeomOutput } from './geom-renderer';
import { toNumber } from './normalize';
import type { LayoutContext, LegendEntry, Rect, ResolvedSeries, SeriesDefinition, SeriesPoint } from './types';

/**
 * How the cells are arranged. Switching between them moves every cell to its new place.
 * - `grid`: one shared waffle.
 * - `multiples`: a waffle per category.
 * - `bars`: a column (or with `orientation: 'horizontal'` a row) of cells per category.
 * - `arc`: concentric rows of a half circle, a parliament chart (`arcAngle` and `innerRadius` change its shape).
 * - `circle`: a round waffle, filled like a pie (`arcFill: 'wedge'`) or like a glass from the bottom (`'rows'`).
 * - `clusters`: a compact block of cells per category, so the blocks compare by size.
 */
export type WaffleLayout = 'grid' | 'multiples' | 'bars' | 'arc' | 'circle' | 'clusters';

/**
 * Entrance of the cells. `cascade` fills them in order, `random` pops them in a scattered order, `radial` grows
 * out from the center, `diagonal` sweeps from the top-left corner, `rain` drops them in from above, `spiral` winds
 * outwards, `category` fills one category after another, `fade` fades them in place and `none` shows them at once.
 */
export type WaffleEnter = 'cascade' | 'random' | 'radial' | 'diagonal' | 'rain' | 'spiral' | 'category' | 'fade' | 'none';

export type WaffleOrigin = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';

export interface WaffleSeriesOptions extends BaseSeriesOptions {
  type: 'waffle';
  /** Rows: `{ label, value }` (see `dimension` / `metric`), or plain numbers. */
  data?: ReadonlyArray<number | null | Datum>;
  /** Grid rows. Default 10. */
  rows?: number;
  /** Grid columns. Default 10. */
  columns?: number;
  /**
   * Value of the whole grid. Default: the sum of the visible values. Set it to show progress toward a goal
   * (cells past the values stay empty).
   */
  total?: number;
  /**
   * Value of one cell (a unit chart): the grid grows to fit, keeping `columns` (row fill) or `rows` (column
   * fill). Takes precedence over `total`; shares are then of the sum of the values.
   */
  unit?: number;
  /** Cell arrangement, see {@link WaffleLayout}. Default 'grid'. */
  layout?: WaffleLayout;
  /** Cells fill along rows (default) or down columns (`grid` and `multiples`). */
  fillDirection?: 'row' | 'column';
  /** Corner the first cell sits in (`grid` and `multiples`; on `arc` and `circle` a 'right' origin starts on the right). Default 'top-left'. */
  origin?: WaffleOrigin;
  /** Every other row (or column) runs backwards, so categories stay in one connected run (`grid` and `multiples`). */
  snake?: boolean;
  /** Category order: as given (default), or largest / smallest first. */
  sort?: 'none' | 'desc' | 'asc';
  /** Gap between cells in px. Default: about 12% of a cell, 0.5 to 4 px. */
  gap?: number;
  /** Cell shape. Default 'rounded' ('circle' on the `arc` layout). */
  cellShape?: 'square' | 'rounded' | 'circle';
  /** Corner radius (px) for square and rounded cells. */
  cellRadius?: number;
  /** Fractional values fill part of a cell instead of being rounded to whole cells (not on `arc` and `circle`, which round). */
  partialCells?: boolean;
  /** Whole-cell rounding. 'largest-remainder' (default) keeps the cell total equal to the rounded value total. */
  rounding?: 'largest-remainder' | 'round' | 'floor' | 'ceil';
  /** Draw cells not taken by any category (`grid`, `multiples`, `arc` and `circle`). Default true. */
  showEmpty?: boolean;
  /** Color of empty cells. Default a light neutral. */
  emptyColor?: ColorInput;
  /** Square cells centered in the plot (default), or cells stretched to fill it (`grid`, `multiples` and `bars`). */
  aspect?: 'square' | 'fill';
  /** Category labels on the `multiples`, `bars` and `clusters` layouts. Default true. */
  showLabels?: boolean;
  /** Value shown next to those labels. Default 'percent'. */
  valueLabel?: 'percent' | 'value' | 'both' | 'cells' | false;
  /** Value appended to each legend entry. Default 'percent'. */
  legendValue?: 'percent' | 'value' | false;
  /** Thickness in cells of each bar in the `bars` layout. Default 2. */
  barWidth?: number;
  /** Direction of the `bars` layout: columns standing up (default) or rows reading left to right, with the labels in front. */
  orientation?: 'vertical' | 'horizontal';
  /** Sweep of the `arc` layout in degrees: 180 is a half circle (default), 360 a full ring. 30 to 360. */
  arcAngle?: number;
  /** Hole of the `arc` layout as a fraction of its radius. Default 0.4 (0 to 0.95). */
  innerRadius?: number;
  /** Rows of the `arc` layout. Default: the count that makes the cells largest. */
  arcRows?: number;
  /**
   * Fill order of the `arc` and `circle` layouts. 'wedge' (default) sweeps around, so each category takes a slice;
   * 'rows' fills the arc one row after another from the inside, and the circle from the bottom up like a glass.
   * `origin` ending in 'right' starts on the right (counter-clockwise on the circle).
   */
  arcFill?: 'wedge' | 'rows';
  /** Large text in the middle of the `arc` layout, e.g. the total. */
  centerLabel?: string;
  /** Small text under `centerLabel`, e.g. 'seats'. */
  centerCaption?: string;
  /** How the cells enter. Default 'cascade'. Timing comes from `animation` (`stagger` defaults to 0.6). */
  enterAnimation?: WaffleEnter;
  /**
   * How a data change moves the cells (it sweeps through them in fill order, whatever `enterAnimation` is).
   * 'flow' (default): each category keeps its cells, which travel to their new places. 'recolor': cells stay put
   * and change color. Switching between the two takes effect at once, without animating.
   */
  updateAnimation?: 'flow' | 'recolor';
  /** Per-series transition (duration, easing, stagger) overriding the chart's. `false` disables it. */
  animation?: boolean | { duration?: number; easing?: EasingName; stagger?: number };
}

/** Most cells a waffle draws: larger grids shrink, and unit charts stop growing (values past it get no cells). */
const MAX_CELLS = 20000;

const hiddenOf = (p: SeriesPoint) => !!p.datum?.__hidden;

/** Categories in drawing order (`sort`), hidden ones included. */
function ordered(o: WaffleSeriesOptions, points: readonly SeriesPoint[]): readonly SeriesPoint[] {
  if (o.sort === 'desc') return [...points].sort((a, b) => (b.y ?? 0) - (a.y ?? 0));
  if (o.sort === 'asc') return [...points].sort((a, b) => (a.y ?? 0) - (b.y ?? 0));
  return points;
}

/** A whole number of rows or columns, or `fallback` for missing, non-finite and non-positive values. */
const side = (v: number | undefined, fallback: number) => (v !== undefined && Number.isFinite(v) && v >= 1 ? Math.min(MAX_CELLS, Math.round(v)) : fallback);

/**
 * Whole cells per value. `unit` is the value of one cell. With 'largest-remainder' the counts add up to the
 * rounded total of the exact shares, giving the leftover cells to the largest fractions. Counts are trimmed from
 * the end to fit `cap` cells.
 */
export function waffleCounts(values: readonly number[], unit: number, rounding: WaffleSeriesOptions['rounding'] = 'largest-remainder', cap = Infinity): number[] {
  const exact = values.map((v) => (unit > 0 ? Math.max(0, v) / unit : 0));
  const eps = 1e-9;
  let counts: number[];
  if (rounding === 'round') counts = exact.map((e) => Math.round(e));
  else if (rounding === 'floor') counts = exact.map((e) => Math.floor(e + eps));
  else if (rounding === 'ceil') counts = exact.map((e) => Math.ceil(e - eps));
  else {
    counts = exact.map((e) => Math.floor(e + eps));
    let left = Math.round(exact.reduce((a, e) => a + e, 0)) - counts.reduce((a, c) => a + c, 0);
    const order = exact.map((_, i) => i).sort((a, b) => exact[b] - counts[b] - (exact[a] - counts[a]) || a - b);
    for (let k = 0; left > 0 && k < order.length; k++, left--) counts[order[k]]++;
  }
  let over = counts.reduce((a, c) => a + c, 0) - cap;
  for (let i = counts.length - 1; over > 0 && i >= 0; i--) {
    const d = Math.min(over, counts[i]);
    counts[i] -= d;
    over -= d;
  }
  return counts;
}

export interface WaffleAllocation {
  rows: number;
  columns: number;
  /** Cells in the grid: rows × columns, or for the `arc`, `circle` and `clusters` layouts with `unit` exactly the cells the values need. */
  cells: number;
  /** Value of one cell. */
  unit: number;
  /** Value the whole grid stands for. */
  total: number;
  /** Visible points in drawing order. */
  points: SeriesPoint[];
  /** Whole cells per visible point. */
  counts: number[];
  /** Exact (fractional) cells per visible point. */
  exact: number[];
}

/** Allocations by points array (a new one on every data change), reused while the options object is the same. */
const allocations = new WeakMap<readonly SeriesPoint[], { o: WaffleSeriesOptions; al: WaffleAllocation }>();

/** Grid size, cell value and cells per category for a waffle series (independent of the plot size). */
export function waffleAllocation(o: WaffleSeriesOptions, all: readonly SeriesPoint[]): WaffleAllocation {
  const hit = allocations.get(all);
  if (hit && hit.o === o) return hit.al;
  const al = allocate(o, all);
  allocations.set(all, { o, al });
  return al;
}

function allocate(o: WaffleSeriesOptions, all: readonly SeriesPoint[]): WaffleAllocation {
  const points = ordered(o, all).filter((p) => !hiddenOf(p));
  const values = points.map((p) => Math.max(0, p.y ?? 0));
  const sum = values.reduce((a, v) => a + v, 0);
  const byRow = (o.fillDirection ?? 'row') === 'row';
  let rows = side(o.rows, 10);
  let columns = side(o.columns, 10);
  // Multiples draw the whole grid once per category: the cell budget is shared between the panels.
  const multiples = o.layout === 'multiples';
  const budget = multiples ? Math.max(1, Math.floor(MAX_CELLS / Math.max(1, points.length))) : MAX_CELLS;
  let unit: number;
  let total: number;
  let cells = 0;
  if (o.unit && o.unit > 0 && Number.isFinite(o.unit)) {
    unit = o.unit;
    const need = Math.min(budget, Math.max(1, Math.ceil(sum / unit - 1e-9)));
    // The fixed side keeps its size (unless that makes the grid too large); the other grows to fit.
    if (byRow) {
      rows = Math.ceil(need / columns);
      if (rows * columns > budget) columns = Math.max(1, Math.floor(budget / rows));
    } else {
      columns = Math.ceil(need / rows);
      if (rows * columns > budget) rows = Math.max(1, Math.floor(budget / columns));
    }
    // Arcs, circles and clusters have no corners to fill: exactly the cells needed (one seat per unit).
    if (o.layout === 'arc' || o.layout === 'circle' || o.layout === 'clusters') cells = need;
    // Shares are of the values, not of the grid's spare room.
    total = sum;
  } else {
    while (rows * columns > budget) {
      if (rows >= columns) rows--;
      else columns--;
    }
    total = o.total && o.total > 0 && Number.isFinite(o.total) ? o.total : sum;
    unit = total > 0 ? total / (rows * columns) : 1;
  }
  cells ||= rows * columns;
  // A multiples panel holds one category, so each is capped on its own; the other layouts share one set of cells,
  // and values past the end get none (partial cells included).
  let room = cells;
  const exact = values.map((v) => {
    const e = Math.min(multiples ? cells : room, v / unit);
    room -= e;
    return e;
  });
  const counts = multiples ? waffleCounts(values, unit, o.rounding).map((c) => Math.min(c, cells)) : waffleCounts(values, unit, o.rounding, cells);
  return { rows, columns, cells, unit, total, points, counts, exact };
}

/** Grid position of the `i`-th cell in fill order, and whether this run goes backwards (partial cells fill from the other side). */
function gridPos(i: number, R: number, C: number, o: WaffleSeriesOptions): { r: number; c: number; flip: boolean } {
  const byRow = (o.fillDirection ?? 'row') === 'row';
  const origin = o.origin ?? 'top-left';
  const bottom = origin.startsWith('bottom');
  const right = origin.endsWith('right');
  let r: number;
  let c: number;
  let flip: boolean;
  if (byRow) {
    r = Math.floor(i / C);
    c = i % C;
    const back = !!o.snake && r % 2 === 1;
    if (back) c = C - 1 - c;
    flip = back !== right;
  } else {
    c = Math.floor(i / R);
    r = i % R;
    const back = !!o.snake && c % 2 === 1;
    if (back) r = R - 1 - r;
    flip = back !== bottom;
  }
  if (bottom) r = R - 1 - r;
  if (right) c = C - 1 - c;
  return { r, c, flip };
}

interface Frame {
  x: number;
  y: number;
  cw: number;
  ch: number;
  gap: number;
}

/** Cell size and origin of an R × C grid fitted into `area`. */
function fitGrid(area: Rect, R: number, C: number, o: WaffleSeriesOptions): Frame {
  const pitch = Math.max(0, Math.min(area.width / C, area.height / R));
  const gap = o.gap ?? (pitch < 4 ? 0 : Math.min(4, Math.max(0.5, pitch * 0.12)));
  let cw = Math.max(0.5, (area.width - gap * (C - 1)) / C);
  let ch = Math.max(0.5, (area.height - gap * (R - 1)) / R);
  if ((o.aspect ?? 'square') === 'square') cw = ch = Math.min(cw, ch);
  const w = cw * C + gap * (C - 1);
  const h = ch * R + gap * (R - 1);
  return { x: area.x + (area.width - w) / 2, y: area.y + (area.height - h) / 2, cw, ch, gap };
}

const cellAt = (f: Frame, r: number, c: number) => ({ x: f.x + c * (f.cw + f.gap), y: f.y + r * (f.ch + f.gap), w: f.cw, h: f.ch });

const arcSweep = (o: WaffleSeriesOptions) => (Math.min(360, Math.max(30, o.arcAngle ?? 180)) * Math.PI) / 180;
const arcInner = (o: WaffleSeriesOptions) => Math.min(0.95, Math.max(0, o.innerRadius ?? 0.4));

/** Rows of an arc of `n` cells: the given count, or the one that makes the cells largest (independent of the plot size). */
export function waffleArcRows(n: number, o: WaffleSeriesOptions): number {
  if (o.arcRows) return Math.max(1, Math.min(n, Math.round(o.arcRows)));
  const sweep = arcSweep(o);
  const inner = arcInner(o);
  let best = 1;
  let score = -1;
  for (let R = 1; R <= Math.min(n, 400); R++) {
    // Row spacing, and the spacing along the rows when the cells are shared by arc length.
    const radial = (1 - inner) / R;
    const along = (sweep * R * (1 + inner)) / (2 * n);
    const s = Math.min(radial, along);
    if (s > score) {
      score = s;
      best = R;
    } else if (along > radial) break;
  }
  return best;
}

/**
 * Cell centers of an arc of `n` cells in fill order, for a radius of 1 (y up), and the spacing between neighbors.
 * Each row gets cells in proportion to its length; 'wedge' order sorts them by angle across the rows.
 */
/** Seat layouts by shape options and cell count: they depend on neither the data nor the plot size, so resizes reuse them. */
const seatCache = new Map<string, unknown>();
function cachedSeats<T>(kind: string, n: number, o: WaffleSeriesOptions, make: () => T): T {
  const key = `${kind}|${n}|${o.arcAngle}|${o.innerRadius}|${o.arcRows}|${o.arcFill}|${o.origin}`;
  let hit = seatCache.get(key) as T | undefined;
  if (hit === undefined) {
    if (seatCache.size > 32) seatCache.clear();
    seatCache.set(key, (hit = make()));
  }
  return hit;
}

function arcSeats(n: number, o: WaffleSeriesOptions): { seats: { x: number; y: number }[]; pitch: number; rows: number } {
  return cachedSeats('arc', n, o, () => makeArcSeats(n, o));
}

function circleSeats(n: number, o: WaffleSeriesOptions): { x: number; y: number }[] {
  return cachedSeats('circle', n, o, () => makeCircleSeats(n, o));
}

function makeArcSeats(n: number, o: WaffleSeriesOptions): { seats: { x: number; y: number }[]; pitch: number; rows: number } {
  const R = waffleArcRows(n, o);
  const sweep = arcSweep(o);
  const inner = arcInner(o);
  const full = sweep >= Math.PI * 2 - 1e-6;
  const dr = (1 - inner) / R;
  const radii = Array.from({ length: R }, (_, i) => inner + (i + 0.5) * dr);
  const perRow = waffleCounts(radii, radii.reduce((a, r) => a + r, 0) / n);
  const start = Math.PI / 2 + sweep / 2;
  let pitch = dr;
  const all: { x: number; y: number; row: number; ang: number }[] = [];
  radii.forEach((r, row) => {
    const m = perRow[row];
    if (!m) return;
    const step = full ? sweep / m : m > 1 ? sweep / (m - 1) : 0;
    if (m > 1) pitch = Math.min(pitch, 2 * r * Math.sin(step / 2));
    for (let j = 0; j < m; j++) {
      const ang = m === 1 && !full ? Math.PI / 2 : start - j * step;
      all.push({ x: r * Math.cos(ang), y: r * Math.sin(ang), row, ang });
    }
  });
  const fromRight = (o.origin ?? 'top-left').endsWith('right');
  const byAngle = (a: { ang: number }, b: { ang: number }) => (fromRight ? a.ang - b.ang : b.ang - a.ang);
  if ((o.arcFill ?? 'wedge') === 'rows') all.sort((a, b) => a.row - b.row || byAngle(a, b));
  else all.sort((a, b) => (Math.abs(a.ang - b.ang) > 1e-9 ? byAngle(a, b) : a.row - b.row));
  return { seats: all, pitch, rows: R };
}

/**
 * Cell centers of a round waffle of `n` cells in fill order (spacing 1, y up): the `n` lattice cells nearest the
 * center. 'wedge' goes clockwise from 12 o'clock like a pie; 'rows' fills from the bottom up.
 */
function makeCircleSeats(n: number, o: WaffleSeriesOptions): { x: number; y: number }[] {
  // An even lattice centers the circle between cells, which avoids lone cells sticking out at the poles.
  const g0 = Math.ceil(Math.sqrt((4 * n) / Math.PI)) + 2;
  const g = g0 % 2 ? g0 + 1 : g0;
  const all: { x: number; y: number; d: number; ang: number }[] = [];
  for (let r = 0; r < g; r++)
    for (let c = 0; c < g; c++) {
      const x = c - (g - 1) / 2;
      const y = (g - 1) / 2 - r;
      all.push({ x, y, d: x * x + y * y, ang: (Math.atan2(x, y) + Math.PI * 2 + 1e-9) % (Math.PI * 2) });
    }
  all.sort((a, b) => a.d - b.d || a.ang - b.ang);
  let seats = all.slice(0, n);
  // The outermost ring is often only partly used: spread its cells evenly around so the circle stays round.
  const edge = seats[seats.length - 1]?.d;
  if (edge !== undefined) {
    const inside = seats.filter((s) => s.d < edge - 1e-9);
    const ring = all.filter((s) => Math.abs(s.d - edge) < 1e-9);
    let k = n - inside.length;
    if (k > 0 && k < ring.length) {
      // Mirror-image groups (same |x| and |y|): whole groups first, then an evenly spaced part of one, so the shape stays symmetric.
      const groups = new Map<string, typeof ring>();
      for (const s of ring) {
        const id = `${Math.min(Math.abs(s.x), Math.abs(s.y))},${Math.max(Math.abs(s.x), Math.abs(s.y))}`;
        groups.set(id, [...(groups.get(id) ?? []), s]);
      }
      const pick: typeof ring = [];
      const rest: (typeof ring)[] = [];
      for (const grp of [...groups.values()].sort((a, b) => b.length - a.length)) {
        if (grp.length <= k) {
          pick.push(...grp);
          k -= grp.length;
        } else rest.push(grp);
      }
      const grp = rest[0];
      if (k > 0 && grp) for (let i = 0; i < k; i++) pick.push(grp[Math.floor(((i + 0.5) * grp.length) / k)]);
      seats = [...inside, ...pick];
    }
  }
  const fromRight = (o.origin ?? 'top-left').endsWith('right');
  if ((o.arcFill ?? 'wedge') === 'rows') seats.sort((a, b) => a.y - b.y || (fromRight ? b.x - a.x : a.x - b.x));
  else {
    const turn = (s: { ang: number }) => (fromRight ? (Math.PI * 2 - s.ang) % (Math.PI * 2) : s.ang);
    seats.sort((a, b) => turn(a) - turn(b) || a.d - b.d);
  }
  return seats;
}

/** Columns and rows of a compact block of `n` cells (`clusters` layout). */
const clusterDims = (n: number) => {
  const w = Math.max(1, Math.ceil(Math.sqrt(Math.max(1, n))));
  return { w, h: Math.max(1, Math.ceil(n / w)) };
};

interface Cell {
  key: string;
  /** Category point, or null for an empty cell. */
  point: SeriesPoint | null;
  /** Category position among the visible ones (-1 for empty cells). */
  cat: number;
  /** Position in fill order (for the cascade). */
  order: number;
  x: number;
  y: number;
  w: number;
  h: number;
  color: RGBA;
}

function radiusOf(o: WaffleSeriesOptions, w: number, h: number): number {
  const s = Math.min(w, h);
  const shape = o.cellShape ?? (o.layout === 'arc' ? 'circle' : 'rounded');
  if (shape === 'circle') return s / 2;
  return Math.min(s / 2, o.cellRadius ?? (shape === 'rounded' ? s * 0.2 : 0));
}

class WaffleRenderer extends GeomRenderer {
  protected override autoPatterns = 'item' as const;
  /** `updateAnimation` of the last layout. */
  private updateMode?: string;

  /** The series' own timing (stagger, easing, duration) replaces the chart's, except during a loader hand-off. */
  override layout(all: ResolvedSeries[], ctx: LayoutContext): void {
    const o = all.find((s) => !s.hidden)?.options as WaffleSeriesOptions | undefined;
    let t = ctx.transition;
    // Flow and recolor key the cells differently: switching between them re-keys every cell where it stands.
    // That is not a data change, so it happens at once instead of as every cell leaving and entering again.
    const mode = o?.updateAnimation ?? 'flow';
    const modeChanged = this.updateMode !== undefined && this.updateMode !== mode;
    this.updateMode = mode;
    // A resize mid-animation finishes what is running (the chart's retarget): the series timing applies to new runs.
    if (o && t.duration > 0 && !morphSource() && !ctx.retarget) {
      // `enterAnimation: 'none'` shows the first frame at once; later updates still animate.
      if (o.animation === false || modeChanged || (o.enterAnimation === 'none' && ctx.firstRender)) t = { ...t, duration: 0 };
      else {
        const a = typeof o.animation === 'object' ? o.animation : {};
        t = { duration: a.duration ?? t.duration, easing: a.easing ?? t.easing, stagger: a.stagger ?? (t.stagger > 0 ? t.stagger : 0.6) };
      }
    }
    super.layout(all, t === ctx.transition ? ctx : { ...ctx, transition: t });
  }

  protected build(series: ResolvedSeries<WaffleSeriesOptions>[], ctx: LayoutContext): GeomOutput {
    const rects: MarkItem<RectAttrs>[] = [];
    const hits: GeomHit[] = [];
    const anchors: GeomHit[] = [];
    const labels: GeomLabel[] = [];
    const pl = ctx.plot;
    const n = series.length;
    const muted = rgbaToCss(resolveColor('gray-600', ctx.scheme));
    series.forEach((s, si) => {
      const o = s.options;
      // Several series share the plot side by side.
      const area: Rect = { x: pl.x + (pl.width / n) * si + (si ? 8 : 0), y: pl.y, width: pl.width / n - (n > 1 ? 8 : 0), height: pl.height };
      const al = waffleAllocation(o, s.points);
      // No categories: nothing to draw (not a grid of empty cells under the "no data" message).
      if (!al.points.length) return;
      const layout = o.layout ?? 'grid';
      const empty = o.emptyColor ? resolveColor(o.emptyColor, ctx.scheme) : withAlpha(resolveColor('gray-200', ctx.scheme), ctx.scheme === 'dark' ? 0.55 : 0.8);
      const showEmpty = o.showEmpty !== false;
      const recolor = o.updateAnimation === 'recolor';
      const partial = !!o.partialCells;
      const cells: Cell[] = [];
      const showLabels = o.showLabels !== false;
      const valueOf = (p: SeriesPoint, k: number) => {
        const v = o.valueLabel ?? 'percent';
        if (v === false) return '';
        const pct = percentText(positive(p), al.total, ctx.formatter);
        const val = formatSeriesValue(s, p.y, ctx.formatter, 'label', p.index);
        return v === 'value' ? val : v === 'both' ? `${val} · ${pct}` : v === 'cells' ? cellsText(drawnCells(o, al, k), ctx.formatter) : pct;
      };
      const colorOf = (p: SeriesPoint) => p.color ?? s.color;
      // Cell keys. 'flow' keys follow the category ('c:'), so its cells travel; empty cells ('e:') can't clash
      // with any label. 'recolor' keys are places, so cells stay put while their colors change: the slot in fill
      // order on the shared grid, arc and circle, and the category's position plus the cell's number in layouts
      // that give each category its own panel, bar or block.
      const catKey = (p: SeriesPoint, j: number) => `${s.id}|c:${p.key}|${j}`;
      const slotKey = (order: number) => `${s.id}|slot|${order}`;
      const placeKey = (k: number, j: number) => `${s.id}|slot|${k}|${j}`;
      /** Cells drawn under the others (the empty rest of a partly filled cell). */
      const under: Cell[] = [];
      /** Cells of one category in a grid, whole or partial; `start` is its first cell (exact units). */
      const fillGrid = (f: Frame, R: number, C: number, p: SeriesPoint | null, k: number, start: number, count: number, keyBase: string, slotBase: string, orderBase: number) => {
        if (count <= 0) return;
        const end = start + count;
        for (let i = Math.floor(start + 1e-9); i < Math.ceil(end - 1e-9) && i < R * C; i++) {
          const g = gridPos(i, R, C, o);
          const box = cellAt(f, g.r, g.c);
          const a = Math.max(start, i) - i;
          const b = Math.min(end, i + 1) - i;
          let { x, y, w, h } = box;
          if (partial && (a > 1e-6 || b < 1 - 1e-6)) {
            const byRow = (o.fillDirection ?? 'row') === 'row';
            const lo = g.flip ? 1 - b : a;
            const hi = g.flip ? 1 - a : b;
            if (byRow) {
              x = box.x + box.w * lo;
              w = box.w * (hi - lo);
            } else {
              y = box.y + box.h * lo;
              h = box.h * (hi - lo);
            }
          }
          const j = i - Math.floor(start + 1e-9);
          // A piece starting part way into a cell shares it with the previous category's piece.
          const key = recolor ? `${slotBase}${i}${a > 1e-6 ? '|b' : ''}` : `${keyBase}|${j}`;
          cells.push({ key, point: p, cat: k, order: orderBase + i, x, y, w, h, color: p ? colorOf(p) : empty });
        }
      };
      const emptyRun = (f: Frame, R: number, C: number, from: number, keyBase: string, slotBase: string, orderBase: number) => {
        if (!showEmpty) return;
        for (let i = from; i < R * C; i++) {
          const g = gridPos(i, R, C, o);
          const box = cellAt(f, g.r, g.c);
          cells.push({ key: recolor ? `${slotBase}${i}` : `${keyBase}|${i}`, point: null, cat: -1, order: orderBase + i, ...box, color: empty });
        }
      };

      if (layout === 'multiples') {
        const K = Math.max(1, al.points.length);
        const titleH = showLabels ? 22 : 0;
        const pg = 16;
        let best = { kc: 1, size: -1 };
        for (let kc = 1; kc <= K; kc++) {
          const kr = Math.ceil(K / kc);
          const pw = (area.width - pg * (kc - 1)) / kc;
          const ph = (area.height - pg * (kr - 1)) / kr - titleH;
          const size = Math.min(pw / al.columns, ph / al.rows);
          if (size > best.size) best = { kc, size };
        }
        const kc = best.kc;
        const kr = Math.ceil(K / kc);
        const pw = (area.width - pg * (kc - 1)) / kc;
        const ph = (area.height - pg * (kr - 1)) / kr;
        al.points.forEach((p, k) => {
          const px = area.x + (k % kc) * (pw + pg);
          const py = area.y + Math.floor(k / kc) * (ph + pg);
          const f = fitGrid({ x: px, y: py + titleH, width: pw, height: ph - titleH }, al.rows, al.columns, o);
          const count = partial ? al.exact[k] : al.counts[k];
          fillGrid(f, al.rows, al.columns, p, k, 0, count, `${s.id}|c:${p.key}`, `${s.id}|slot|${k}|`, k * al.cells);
          if (showEmpty) {
            emptyRun(f, al.rows, al.columns, Math.ceil(count - 1e-9), `${s.id}|e:${p.key}`, `${s.id}|slot|${k}|`, k * al.cells);
            if (partial && count % 1 > 1e-6) {
              // The empty rest of the partly filled cell, drawn under the category's piece.
              const i = Math.floor(count);
              const g = gridPos(i, al.rows, al.columns, o);
              const box = cellAt(f, g.r, g.c);
              under.push({ key: `${s.id}|e:${p.key}|part`, point: null, cat: -1, order: k * al.cells + i, ...box, color: empty });
            }
          }
          const gridW = f.cw * al.columns + f.gap * (al.columns - 1);
          if (showLabels) {
            const v = valueOf(p, k);
            // The name gets what the value (about 7 px a character) leaves.
            const valueW = v ? v.length * 7 + 8 : 0;
            labels.push({ text: p.label ?? String(p.x), x: f.x, y: f.y - 11, align: 'left', font: '600 12px', maxWidth: Math.max(0, gridW - valueW), overflow: 'ellipsis' });
            if (v) labels.push({ text: v, x: f.x + gridW, y: f.y - 11, align: 'right', font: '700 12px', color: muted, maxWidth: gridW });
          }
          anchors.push({ kind: 'anchor', key: `${s.id}|a|${p.key}`, series: s, dataIndex: p.index, anchor: { x: f.x + gridW / 2, y: f.y } });
        });
      } else if (layout === 'bars' && o.orientation === 'horizontal') {
        const K = Math.max(1, al.points.length);
        const bw = Math.max(1, Math.round(o.barWidth ?? 2));
        const lengths = al.points.map((_, k) => Math.ceil((partial ? al.exact[k] : al.counts[k]) / bw - 1e-9));
        const longest = Math.max(1, ...lengths);
        const hasValue = showLabels && (o.valueLabel ?? 'percent') !== false;
        const longestName = Math.max(0, ...al.points.map((p) => (p.label ?? String(p.x)).length));
        const labelW = showLabels ? Math.min(area.width * 0.4, longestName * 7 + 14) : 0;
        // Room after the longest bar for the widest value (about 7 px a character).
        const valueW = hasValue ? Math.max(0, ...al.points.map((p, k) => valueOf(p, k).length)) * 7 + 12 : 0;
        const inner: Rect = { x: area.x + labelW, y: area.y, width: Math.max(1, area.width - labelW - valueW), height: area.height };
        const f = fitGrid(inner, K * bw + (K - 1), longest, o);
        // Bars start right after the labels.
        f.x = inner.x;
        al.points.forEach((p, k) => {
          const count = partial ? al.exact[k] : al.counts[k];
          const r0 = k * (bw + 1);
          for (let j = 0; j < Math.ceil(count - 1e-9); j++) {
            const col = Math.floor(j / bw);
            const r = r0 + (j % bw);
            const frac = partial ? Math.min(1, count - j) : 1;
            cells.push({
              key: recolor ? placeKey(k, j) : catKey(p, j),
              point: p,
              cat: k,
              order: k * al.cells + j,
              x: f.x + col * (f.cw + f.gap),
              y: f.y + r * (f.ch + f.gap),
              w: f.cw * frac,
              h: f.ch,
              color: colorOf(p),
            });
          }
          const top = f.y + r0 * (f.ch + f.gap);
          const cy = top + (bw * (f.ch + f.gap) - f.gap) / 2;
          const end = f.x + lengths[k] * (f.cw + f.gap) - f.gap;
          // Labels only when the rows are at least as tall as the text.
          if (showLabels && (bw + 1) * (f.ch + f.gap) >= 12) {
            labels.push({ text: p.label ?? String(p.x), x: f.x - 8, y: cy, align: 'right', font: '600 11px', maxWidth: labelW - 8, overflow: 'ellipsis' });
            const v = valueOf(p, k);
            if (v) labels.push({ text: v, x: Math.max(f.x, end) + 6, y: cy, align: 'left', font: '700 11px', color: muted, maxWidth: valueW + 40 });
          }
          anchors.push({ kind: 'anchor', key: `${s.id}|a|${p.key}`, series: s, dataIndex: p.index, anchor: { x: (f.x + Math.max(f.x, end)) / 2, y: top } });
        });
      } else if (layout === 'clusters') {
        const K = Math.max(1, al.points.length);
        const counts = al.points.map((_, k) => (partial ? al.exact[k] : al.counts[k]));
        const dims = counts.map((c) => clusterDims(Math.ceil(c - 1e-9)));
        const hasValue = showLabels && (o.valueLabel ?? 'percent') !== false;
        const labelH = showLabels ? 20 : 0;
        const valueH = hasValue ? 18 : 0;
        const between = 1.5; // cells between blocks
        const lineGap = 10;
        // Blocks wrap onto as many lines as makes the cells largest.
        let best = { pitch: -1, per: K };
        for (let L = 1; L <= K; L++) {
          const per = Math.ceil(K / L);
          let widest = 0;
          let tall = 0;
          for (let l = 0; l < L; l++) {
            const line = dims.slice(l * per, l * per + per);
            if (!line.length) continue;
            widest = Math.max(widest, line.reduce((a, d) => a + d.w, 0) + between * (line.length - 1));
            tall += Math.max(...line.map((d) => d.h));
          }
          const lines = Math.ceil(K / per);
          const pitch = Math.min(area.width / widest, (area.height - lines * (labelH + valueH) - (lines - 1) * lineGap) / Math.max(1, tall));
          if (pitch > best.pitch) best = { pitch, per };
        }
        const pitch = Math.max(0.5, best.pitch);
        const gap = o.gap ?? (pitch < 4 ? 0 : Math.min(4, Math.max(0.5, pitch * 0.12)));
        const size = Math.max(0.5, pitch - gap);
        const per = best.per;
        const lines = Math.ceil(K / per);
        const lineH = (l: number) => Math.max(...dims.slice(l * per, l * per + per).map((d) => d.h)) * pitch;
        let totalH = (lines - 1) * lineGap;
        for (let l = 0; l < lines; l++) totalH += lineH(l) + labelH + valueH;
        let y = area.y + Math.max(0, (area.height - totalH) / 2);
        for (let l = 0; l < lines; l++) {
          const idx = al.points.map((_, k) => k).slice(l * per, l * per + per);
          const lineW = (idx.reduce((a, k) => a + dims[k].w, 0) + between * (idx.length - 1)) * pitch;
          let x = area.x + (area.width - lineW) / 2;
          const floor = y + valueH + lineH(l);
          for (const k of idx) {
            const p = al.points[k];
            const { w, h } = dims[k];
            const count = counts[k];
            // Bottom-aligned blocks, filled row by row from the bottom left.
            for (let j = 0; j < Math.ceil(count - 1e-9); j++) {
              const frac = partial ? Math.min(1, count - j) : 1;
              cells.push({
                key: recolor ? placeKey(k, j) : catKey(p, j),
                point: p,
                cat: k,
                order: k * al.cells + j,
                x: x + (j % w) * pitch + gap / 2,
                y: floor - (Math.floor(j / w) + 1) * pitch + gap / 2,
                w: size * frac,
                h: size,
                color: colorOf(p),
              });
            }
            const cx = x + (w * pitch) / 2;
            const top = floor - h * pitch;
            if (showLabels) {
              const room = (w + between) * pitch - 4;
              labels.push({ text: p.label ?? String(p.x), x: cx, y: floor + 11, font: '600 11px', maxWidth: room, overflow: 'ellipsis' });
              const v = valueOf(p, k);
              if (v) labels.push({ text: v, x: cx, y: top - 8, font: '700 11px', color: muted, maxWidth: room });
            }
            anchors.push({ kind: 'anchor', key: `${s.id}|a|${p.key}`, series: s, dataIndex: p.index, anchor: { x: cx, y: top } });
            x += (w + between) * pitch;
          }
          y = floor + labelH + lineGap;
        }
      } else if (layout === 'bars') {
        const K = Math.max(1, al.points.length);
        const bw = Math.max(1, Math.round(o.barWidth ?? 2));
        const heights = al.points.map((_, k) => Math.ceil((partial ? al.exact[k] : al.counts[k]) / bw - 1e-9));
        const tallest = Math.max(1, ...heights);
        const labelH = showLabels ? 20 : 0;
        const valueH = showLabels && (o.valueLabel ?? 'percent') !== false ? 18 : 0;
        const colsTotal = K * bw + (K - 1);
        const inner: Rect = { x: area.x, y: area.y + valueH, width: area.width, height: Math.max(1, area.height - labelH - valueH) };
        const f = fitGrid(inner, tallest, colsTotal, o);
        // Columns stand on the bottom of the frame.
        const floor = f.y + tallest * (f.ch + f.gap) - f.gap;
        al.points.forEach((p, k) => {
          const count = partial ? al.exact[k] : al.counts[k];
          const c0 = k * (bw + 1);
          for (let j = 0; j < Math.ceil(count - 1e-9); j++) {
            const row = Math.floor(j / bw);
            const c = c0 + (j % bw);
            const frac = partial ? Math.min(1, count - j) : 1;
            const h = f.ch * frac;
            const x = f.x + c * (f.cw + f.gap);
            const y = floor - (row + 1) * f.ch - row * f.gap + (f.ch - h);
            cells.push({ key: recolor ? placeKey(k, j) : catKey(p, j), point: p, cat: k, order: k * al.cells + j, x, y, w: f.cw, h, color: colorOf(p) });
          }
          const cx = f.x + (c0 + bw / 2) * (f.cw + f.gap) - f.gap / 2;
          const top = floor - heights[k] * (f.ch + f.gap) + f.gap;
          if (showLabels) {
            // As wide as the space between neighboring columns' centers.
            const room = (bw + 1) * (f.cw + f.gap) - 4;
            labels.push({ text: p.label ?? String(p.x), x: cx, y: floor + 12, font: '600 11px', maxWidth: room, overflow: 'ellipsis' });
            const v = valueOf(p, k);
            if (v) labels.push({ text: v, x: cx, y: top - 9, font: '700 11px', color: muted, maxWidth: room });
          }
          anchors.push({ kind: 'anchor', key: `${s.id}|a|${p.key}`, series: s, dataIndex: p.index, anchor: { x: cx, y: top } });
        });
      } else if (layout === 'arc' || layout === 'circle') {
        const { seats, pitch } = layout === 'arc' ? arcSeats(al.cells, o) : { seats: circleSeats(al.cells, o), pitch: 1 };
        // Bounds of the cell centers (radius 1, y up), padded by half a cell, scaled to fit the area.
        let x0 = Infinity;
        let x1 = -Infinity;
        let y0 = Infinity;
        let y1 = -Infinity;
        for (const p of seats) {
          x0 = Math.min(x0, p.x);
          x1 = Math.max(x1, p.x);
          y0 = Math.min(y0, p.y);
          y1 = Math.max(y1, p.y);
        }
        const pad = pitch / 2;
        const bw = x1 - x0 + pitch;
        const bh = y1 - y0 + pitch;
        const scale = Math.max(0, Math.min(area.width / bw, area.height / bh));
        const ox = area.x + (area.width - bw * scale) / 2 - (x0 - pad) * scale;
        const oy = area.y + (area.height - bh * scale) / 2 + (y1 + pad) * scale;
        const px = pitch * scale;
        const gap = o.gap ?? (px < 4 ? 0 : Math.min(4, Math.max(0.5, px * 0.12)));
        const size = Math.max(0.5, px - gap);
        const at = (i: number) => ({ x: ox + seats[i].x * scale - size / 2, y: oy - seats[i].y * scale - size / 2, w: size, h: size });
        let start = 0;
        al.points.forEach((p, k) => {
          const count = Math.min(al.counts[k], al.cells - start);
          for (let j = 0; j < count; j++) {
            const i = start + j;
            cells.push({ key: recolor ? slotKey(i) : catKey(p, j), point: p, cat: k, order: i, ...at(i), color: colorOf(p) });
          }
          // Focus sits on the middle of the category's slice (where its slice would start when it rounds to no cells).
          if (al.cells > 0) {
            const mid = at(Math.min(al.cells - 1, start + Math.max(0, Math.floor((count - 1) / 2))));
            anchors.push({ kind: 'anchor', key: `${s.id}|a|${p.key}`, series: s, dataIndex: p.index, anchor: { x: mid.x + size / 2, y: mid.y } });
          }
          start += Math.max(0, count);
        });
        if (showEmpty) for (let i = start; i < al.cells; i++) cells.push({ key: recolor ? slotKey(i) : `${s.id}|e:|${i}`, point: null, cat: -1, order: i, ...at(i), color: empty });
        // Center text in the hole: on the baseline of a half circle or less, in the middle of wider arcs.
        const hole = arcInner(o) * scale;
        if (layout === 'arc' && (o.centerLabel || o.centerCaption)) {
          const sweep = arcSweep(o);
          const big = Math.round(Math.min(40, Math.max(14, hole * 0.42)));
          const halfOrLess = sweep <= Math.PI + 1e-6;
          // Below a half circle the center falls under the cells (or off the plot): sit on the plot's bottom instead.
          const base = Math.min(oy, area.y + area.height);
          const capY = halfOrLess ? base - 8 : oy + big * 0.55;
          const bigY = o.centerCaption ? (halfOrLess ? capY - 10 - big * 0.55 : oy - big * 0.15) : halfOrLess ? base - big * 0.6 : oy;
          // The hole narrows toward the center of a sweep under 180°: the text must fit between its sides.
          const top = (o.centerLabel ? bigY - big * 0.55 : capY - 8) - 2;
          const room = sweep < Math.PI - 1e-6 ? 2 * (oy - top) * Math.tan(sweep / 2) : Infinity;
          const maxWidth = Math.min(Math.max(hole * 1.9, 60), room);
          // Only when it fits under the innermost row.
          if (top >= oy - hole && maxWidth >= 24) {
            if (o.centerLabel) labels.push({ text: o.centerLabel, x: ox, y: bigY, font: `700 ${big}px`, maxWidth });
            if (o.centerCaption) labels.push({ text: o.centerCaption, x: ox, y: capY, font: '500 12px', color: muted, maxWidth, overflow: 'ellipsis' });
          }
        }
      } else {
        const f = fitGrid(area, al.rows, al.columns, o);
        let start = 0;
        al.points.forEach((p, k) => {
          const count = partial ? al.exact[k] : al.counts[k];
          const first = cells.length;
          fillGrid(f, al.rows, al.columns, p, k, start, count, `${s.id}|c:${p.key}`, `${s.id}|slot|`, 0);
          // Focus sits on the first cell (or where it would be, for a category that rounds to no cells).
          const g = gridPos(Math.min(al.rows * al.columns - 1, Math.floor(start + 1e-9)), al.rows, al.columns, o);
          const c = cells[first] ?? cellAt(f, g.r, g.c);
          anchors.push({ kind: 'anchor', key: `${s.id}|a|${p.key}`, series: s, dataIndex: p.index, anchor: { x: c.x + c.w / 2, y: c.y } });
          start += count;
        });
        if (partial && showEmpty && start % 1 > 1e-6) {
          // The empty rest of the last, partly filled cell.
          const i = Math.floor(start);
          const g = gridPos(i, al.rows, al.columns, o);
          const box = cellAt(f, g.r, g.c);
          under.push({ key: `${s.id}|e:|part`, point: null, cat: -1, order: i, ...box, color: empty });
        }
        emptyRun(f, al.rows, al.columns, Math.ceil(start - 1e-9), `${s.id}|e:`, `${s.id}|slot|`, 0);
      }
      if (under.length) cells.unshift(...under);

      // Entrance and update order.
      let bx0 = Infinity;
      let by0 = Infinity;
      let bx1 = -Infinity;
      let by1 = -Infinity;
      let maxOrder = 1;
      for (const c of cells) {
        bx0 = Math.min(bx0, c.x);
        by0 = Math.min(by0, c.y);
        bx1 = Math.max(bx1, c.x + c.w);
        by1 = Math.max(by1, c.y + c.h);
        maxOrder = Math.max(maxOrder, c.order);
      }
      const spanW = Math.max(1, bx1 - bx0);
      const spanH = Math.max(1, by1 - by0);
      const mx = (bx0 + bx1) / 2;
      const my = (by0 + by1) / 2;
      const maxR = Math.hypot(spanW, spanH) / 2 || 1;
      const K = Math.max(1, al.points.length);
      const style: WaffleEnter = o.enterAnimation ?? 'cascade';
      const delayOf = (c: Cell): number => {
        const cx = c.x + c.w / 2;
        const cy = c.y + c.h / 2;
        // The entrance style orders the entrance only; data changes sweep through the cells in fill order, so an
        // update never looks like the chart entering again.
        if (!ctx.enterAnimation) return c.order / maxOrder;
        switch (style) {
          case 'random':
            return scatter01(Math.round(cx), Math.round(cy));
          case 'radial':
            return Math.min(1, Math.hypot(cx - mx, cy - my) / maxR);
          case 'diagonal':
            return ((cx - bx0) / spanW + (cy - by0) / spanH) / 2;
          case 'rain':
            return Math.min(1, ((cx - bx0) / spanW) * 0.55 + scatter01(Math.round(cx), 7) * 0.25 + ((by1 - cy) / spanH) * 0.2);
          case 'spiral': {
            const ang = (Math.atan2(cx - mx, -(cy - my)) + Math.PI * 2) % (Math.PI * 2);
            const rings = 5;
            const ring = Math.min(rings - 1, Math.floor((Math.hypot(cx - mx, cy - my) / maxR) * rings));
            return (ring + ang / (Math.PI * 2)) / rings;
          }
          case 'category':
            return c.cat < 0 ? 1 : Math.min(1, (c.cat + (c.order % Math.max(1, al.cells)) / Math.max(1, al.cells) * 0.6) / K);
          default:
            return c.order / maxOrder;
        }
      };
      // No entrance (`animation.enter: false`): the first cells fade in where they are; cells new to an update pop in.
      const enterStyle = ctx.enterAnimation ? style : style === 'none' ? 'none' : ctx.firstRender ? 'fade' : 'cascade';
      for (const c of cells) {
        const radius = radiusOf(o, c.w, c.h);
        const value: RectAttrs = { x: c.x, y: c.y, width: c.w, height: c.h, color: c.color, radius, corners: 15 };
        const cx = c.x + c.w / 2;
        const cy = c.y + c.h / 2;
        const pop: RectAttrs = { ...value, x: cx, y: cy, width: 0, height: 0 };
        let enter: RectAttrs;
        if (enterStyle === 'none') enter = value;
        else if (enterStyle === 'fade') enter = { ...value, color: [c.color[0], c.color[1], c.color[2], 0] };
        else if (enterStyle === 'rain') enter = { ...value, y: area.y - c.h * 1.5 - scatter01(Math.round(cx), 3) * area.height * 0.25, color: [c.color[0], c.color[1], c.color[2], 0] };
        else enter = pop;
        const exit: RectAttrs = { ...pop, color: [c.color[0], c.color[1], c.color[2], 0] };
        rects.push({ key: c.key, seriesIndex: c.point ? s.index : -1, dataIndex: c.point ? c.point.index : -1, value, enter, exit, delay: delayOf(c) });
        if (c.point) hits.push({ kind: 'rect', key: c.key, series: s, dataIndex: c.point.index, anchor: { x: cx, y: c.y } });
      }
    });
    // Keyboard focus anchors first (each category's lookup finds its anchor), then the cells under the pointer.
    return { rects, hits: [...anchors, ...hits], labels, rectStyle: { hoverGrow: 0 } };
  }
}

/** Cells and share of a category, for tooltips and screen readers. */
function share(s: ResolvedSeries<WaffleSeriesOptions>, p: SeriesPoint) {
  const al = waffleAllocation(s.options, s.points);
  const k = al.points.indexOf(p);
  return { al, cells: k >= 0 ? drawnCells(s.options, al, k) : 0 };
}

/** Cells drawn for the `k`-th category: exact with partial cells, except on the arc and circle, which round. */
function drawnCells(o: WaffleSeriesOptions, al: WaffleAllocation, k: number): number {
  return o.partialCells && o.layout !== 'arc' && o.layout !== 'circle' ? al.exact[k] : al.counts[k];
}

/** A category's value as it counts toward the whole: negatives get no cells and no share. */
const positive = (p: SeriesPoint) => Math.max(0, p.y ?? 0);

/** What one cell is worth: in the series' own format when it has one, else exact for whole numbers. */
function unitText(s: ResolvedSeries<WaffleSeriesOptions>, unit: number, f: Parameters<typeof valueText>[2]): string {
  if (s.options.valueFormatter || s.options.numberFormat) return valueText(s, unit, f);
  return f.number(unit, Number.isInteger(unit) ? ',d' : ',.3~r');
}

const cellsText = (n: number, f: { number(v: number, fmt?: string): string }) => (Number.isInteger(n) ? plural(n, 'cell') : currentMessages().plural(f.number(n, '.1~f'), n, 'cell'));

export const waffleSeries: SeriesDefinition<WaffleSeriesOptions> = {
  type: 'waffle',
  coordinates: 'polar',
  normalize(o, ctx) {
    const raw = (o.data ?? ctx.data ?? []) as ReadonlyArray<number | null | Datum>;
    const labelField = o.dimension ?? 'label';
    const metric = o.metric ?? 'value';
    // Rows sharing a label are one category (their values add up), in order of first appearance.
    const byLabel = new Map<string, SeriesPoint>();
    raw.forEach((r, i) => {
      const row: Datum = typeof r === 'object' && r !== null ? (r as Datum) : { value: r };
      const label = String(row[labelField] ?? row.id ?? `Item ${i + 1}`);
      const value = typeof r === 'object' && r !== null ? toNumber(row[metric]) : toNumber(r);
      const same = byLabel.get(label);
      if (same) {
        if (value !== null) same.y = (same.y ?? 0) + value;
        return;
      }
      const own = o.colorField ? row[o.colorField] : row.color;
      byLabel.set(label, {
        key: label,
        index: byLabel.size,
        x: label,
        y: value,
        label,
        color: resolveColor(typeof own === 'string' ? own : ctx.nextColor(), ctx.scheme),
        datum: { ...row, __id: label, __hidden: ctx.isHidden(label) },
      } as SeriesPoint);
    });
    const points = [...byLabel.values()];
    const color = resolveColor(o.color ?? '#888', ctx.scheme);
    const index = ctx.nextIndex();
    return [
      {
        id: o.id ?? `waffle-${index}`,
        type: 'waffle',
        label: o.label ?? 'Waffle',
        index,
        color,
        colorCss: rgbaToCss(color),
        options: o,
        points,
        hidden: false,
        xAxisId: 'x',
        yAxisId: 'y',
        legendShape: 'rect',
      },
    ];
  },
  // ← / → follow the drawing order, which `sort` changes.
  navOrder: (s) => (s.options.sort === 'desc' || s.options.sort === 'asc' ? ordered(s.options, s.points).map((p) => s.points.indexOf(p)) : null),
  legendEntries(series, f): LegendEntry[] {
    return series.flatMap((s) => {
      const al = waffleAllocation(s.options, s.points);
      const mode = s.options.legendValue ?? 'percent';
      // Whole percents side by side read evenly (7%, not 7.4% next to 11%); only a share under 1% gets a decimal.
      const pct = (v: number) => {
        const share = al.total ? v / al.total : 0;
        return Number.isFinite(share) ? f.number(share, share > 0 && share < 0.01 ? '.1~%' : '.0%') : '0%';
      };
      // The legend follows the grid's order; a hidden category keeps its place, so the entry just clicked stays put.
      return ordered(s.options, s.points).map((p) => {
        const name = p.label ?? String(p.x);
        // Hidden categories keep their entry (to bring them back) without a share.
        const extra = mode === false || hiddenOf(p) ? '' : mode === 'value' ? ` ${formatSeriesValue(s, p.y, f, 'legend', p.index)}` : ` ${pct(positive(p))}`;
        return { id: String(p.datum?.__id ?? p.key), label: `${name}${extra}`, color: rgbaToCss(p.color ?? s.color), shape: 'rect' as const, seriesIndex: s.index, dataIndex: p.index };
      });
    });
  },
  formatValue(s, p, f) {
    const { al, cells } = share(s, p);
    const value = formatSeriesValue(s, p.y, f, 'tooltip', p.index);
    // Values that are percentages already need no share of the total.
    return value.endsWith('%') ? `${value} (${cellsText(cells, f)})` : `${value} (${percentText(positive(p), al.total, f)}, ${cellsText(cells, f)})`;
  },
  describeItem(s, p, f) {
    const { al, cells } = share(s, p);
    const m = currentMessages();
    const unit = al.unit === 1 ? '' : `, ${m.cellUnit(unitText(s, al.unit, f))}`;
    const value = valueText(s, p.y, f, p.index);
    // Values that are percentages already need no share of the total.
    const ofTotal = value.endsWith('%') ? '' : `, ${m.of(percentText(positive(p), al.total, f), valueText(s, al.total, f))}`;
    // Bars and clusters have no grid to be a part of: just the cells.
    const own = s.options.layout === 'bars' || s.options.layout === 'clusters';
    return `${p.label ?? String(p.x)}: ${value}${ofTotal}, ${own ? cellsText(cells, f) : m.of(cellsText(cells, f), String(al.cells))}${unit}`;
  },
  summarize: (series, f) =>
    summarizeEach(series, (s) => {
      const al = waffleAllocation(s.options, s.points);
      const m = currentMessages();
      if (!al.points.length) return m.waffleEmpty;
      const sorted = al.points.map((p, k) => ({ p, k })).sort((a, b) => (b.p.y ?? 0) - (a.p.y ?? 0));
      const top = sorted[0];
      const low = sorted[sorted.length - 1];
      const name = (p: SeriesPoint) => p.label ?? String(p.x);
      const filled = al.counts.reduce((a, c) => a + c, 0);
      const deg = Math.round((arcSweep(s.options) * 180) / Math.PI);
      const kind = s.options.layout ?? 'grid';
      const layout = m.waffleLayout({
        layout: kind === 'bars' ? (s.options.orientation === 'horizontal' ? 'rows' : 'columns') : kind === 'multiples' || kind === 'arc' || kind === 'circle' || kind === 'clusters' ? kind : 'grid',
        cells: String(al.cells),
        rows: String(al.rows),
        columns: String(al.columns),
        grids: kind === 'multiples' ? plural(al.points.length, 'grid') : undefined,
        arcRows: kind === 'arc' ? plural(waffleArcRows(al.cells, s.options), 'row') : undefined,
        degrees: deg,
      });
      const unit = unitText(s, al.unit, f);
      // Only the shared shapes (grid, arc, circle) leave cells empty.
      const shared = !['multiples', 'bars', 'clusters'].includes(s.options.layout ?? 'grid');
      const three = sorted.length > 2;
      return m.waffleSummary({
        layout,
        unit,
        names: listText(al.points.map(name)),
        total: valueText(s, al.total, f),
        largest: name(top.p),
        largestShare: percentText(positive(top.p), al.total, f),
        largestCells: cellsText(drawnCells(s.options, al, top.k), f),
        smallest: three ? name(low.p) : undefined,
        smallestShare: three ? percentText(positive(low.p), al.total, f) : undefined,
        empty: filled < al.cells && shared ? plural(al.cells - filled, 'cell') : undefined,
      });
    }),
  createRenderer: (d) => new WaffleRenderer(d),
};
