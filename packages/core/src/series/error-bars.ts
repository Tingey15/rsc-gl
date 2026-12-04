import type { Formatter } from '../format/format';
import type { MarkItem } from '../marks/instance-mark';
import type { RectAttrs } from '../marks/rect-mark';
import { resolveColor, withAlpha, type ColorScheme, type RGBA } from '../theme/colors';
import type { Datum, ErrorBarOptions, ErrorInput, ErrorSeriesOptions } from '../types';
import { formatSeriesValue } from './format-value';
import { toNumber } from './normalize';
import type { ResolvedSeries, SeriesPoint } from './types';
import { currentMessages } from '../i18n/messages';

/**
 * Error bars and intervals (`errorY` / `errorX`) shared by bar, line and scatter series: reading the
 * bounds of an item, the whisker and cap rectangles drawn by a `RectMark`, and the text that tooltips,
 * screen reader sentences and exports show.
 */

/** Lower and upper bound of an interval, in axis units (low <= high). */
export type ErrorBounds = [number, number];

const finite = (v: number | null | undefined): v is number => typeof v === 'number' && Number.isFinite(v);

/**
 * The interval of one item, or null when it has none. `value` is the item's raw value on that axis (a ±
 * error is added to and subtracted from it), `index` its position in the source data and `datum` its row.
 */
export function errorBounds(input: ErrorInput | undefined, value: number | null | undefined, index: number, datum?: Datum): ErrorBounds | null {
  if (input === undefined || input === null) return null;
  const symmetric = (e: number | null | undefined): ErrorBounds | null => (finite(e) && finite(value) ? [value - Math.abs(e), value + Math.abs(e)] : null);
  const range = (a: number | null | undefined, b: number | null | undefined): ErrorBounds | null => {
    const lo = finite(a) ? a : finite(value) ? value : null;
    const hi = finite(b) ? b : finite(value) ? value : null;
    if (lo === null || hi === null || (!finite(a) && !finite(b))) return null;
    return lo <= hi ? [lo, hi] : [hi, lo];
  };
  if (typeof input === 'number') return symmetric(input);
  if (typeof input === 'string') return symmetric(toNumber(datum?.[input]));
  if (Array.isArray(input)) {
    const e = (input as ReadonlyArray<number | readonly [number, number] | null | undefined>)[index];
    if (e === null || e === undefined) return null;
    if (typeof e === 'number') return symmetric(e);
    return Array.isArray(e) ? range(toNumber(e[0]), toNumber(e[1])) : null;
  }
  const o = input as { low: string; high: string };
  return range(toNumber(datum?.[o.low]), toNumber(datum?.[o.high]));
}

/** Whether the series has an `errorY` (or `errorX`) option. */
export const hasErrors = (o: ErrorSeriesOptions, axis: 'x' | 'y' = 'y'): boolean => (axis === 'y' ? o.errorY : o.errorX) !== undefined;

/**
 * The value interval of a point as drawn: stacked series move it with the segment (by `y1 - y`). Null
 * without one.
 */
export function stackedBounds(input: ErrorInput | undefined, p: SeriesPoint): ErrorBounds | null {
  if (input === undefined) return null;
  const b = errorBounds(input, p.y, p.index, p.datum);
  if (!b) return null;
  const shift = p.y1 !== undefined && p.y !== null ? p.y1 - p.y : 0;
  return shift ? [b[0] + shift, b[1] + shift] : b;
}

/** Horizontal bars draw their values along x: their value error is `errorX`. */
const valueAlongX = (s: ResolvedSeries) => s.type === 'bar' && (s.options as { layout?: string }).layout === 'horizontal';

/** The error option on a series' value (`errorY`; `errorX` for horizontal bars). */
export function valueErrorInput(s: ResolvedSeries): ErrorInput | undefined {
  const o = s.options as ErrorSeriesOptions;
  return valueAlongX(s) ? o.errorX : o.errorY;
}

/**
 * The raw (unstacked) intervals of a point: `y` on its value, `x` on a numeric x (scatter). What
 * tooltips, descriptions and exports show.
 */
export function pointErrors(s: ResolvedSeries, p: SeriesPoint): { x: ErrorBounds | null; y: ErrorBounds | null } {
  const o = s.options as ErrorSeriesOptions;
  const vi = valueErrorInput(s);
  const x = !valueAlongX(s) && s.type !== 'bar' && o.errorX !== undefined && typeof p.x === 'number' ? errorBounds(o.errorX, p.x, p.index, p.datum) : null;
  const y = vi !== undefined ? errorBounds(vi, p.y, p.index, p.datum) : null;
  return { x, y };
}

const isSymmetric = (value: number | null | undefined, b: ErrorBounds) => finite(value) && Math.abs(b[1] - value - (value - b[0])) <= 1e-9 * Math.max(1, Math.abs(value), b[1] - b[0]);

/**
 * A value with its interval: "12 ± 1.5" for a symmetric error, "12 (10 – 15)" for bounds. `format`
 * formats one number (defaults to the series' tooltip format).
 */
export function withErrorText(text: string, value: number | null | undefined, b: ErrorBounds | null, format: (v: number) => string): string {
  if (!b) return text;
  if (isSymmetric(value, b)) return `${text} ± ${format(b[1] - (value as number))}`;
  return `${text} (${format(b[0])} – ${format(b[1])})`;
}

/**
 * Tooltip text of a point's value with its interval (the plain value text when it has none). `input`: the
 * error on the value axis (default `errorY`).
 */
export function formatWithError(s: ResolvedSeries, p: SeriesPoint, f: Formatter, input: ErrorInput | undefined = (s.options as ErrorSeriesOptions).errorY): string {
  const text = formatSeriesValue(s, p.y, f, 'tooltip', p.index);
  if (input === undefined || p.y === null) return text;
  return withErrorText(text, p.y, errorBounds(input, p.y, p.index, p.datum), (v) => formatSeriesValue(s, v, f, 'tooltip', p.index) || f.number(v));
}

/** Screen reader text for a point's value interval (see `errorSentence`). */
export function describeError(s: ResolvedSeries, p: SeriesPoint, f: Formatter, input: ErrorInput | undefined = (s.options as ErrorSeriesOptions).errorY, prefix = ''): string {
  if (input === undefined) return '';
  return errorSentence(p.y, errorBounds(input, p.y, p.index, p.datum), (v) => formatSeriesValue(s, v, f, 'tooltip', p.index) || f.number(v), prefix);
}

/** Screen reader text for an interval: ", error ± 1.5" or ", interval 10 to 15" ('' without one); `prefix` names the axis ("x "). */
export function errorSentence(value: number | null | undefined, b: ErrorBounds | null, format: (v: number) => string, prefix = ''): string {
  if (!b) return '';
  const m = currentMessages();
  const axis = prefix.trim() || undefined;
  return `, ${isSymmetric(value, b) ? m.errorPlusMinus(format(b[1] - (value as number)), axis) : m.errorInterval(format(b[0]), format(b[1]), axis)}`;
}

/** The error axes a series exports ('x' and / or 'y'); each adds a low and a high column. */
export function errorExportColumns(s: ResolvedSeries): ('x' | 'y')[] {
  const o = s.options as ErrorSeriesOptions;
  const out: ('x' | 'y')[] = [];
  if (o.errorX !== undefined && s.type !== 'bar') out.push('x');
  if (valueErrorInput(s) !== undefined) out.push('y');
  return out;
}

/**
 * Export cells of one point for `errorExportColumns(s)`: `[low, high]` per error axis (nulls without an
 * interval). Bounds are the raw ones (not moved by stacking).
 */
export function errorExportCells(s: ResolvedSeries, p: SeriesPoint, axes: ('x' | 'y')[] = errorExportColumns(s)): (number | null)[] {
  const e = pointErrors(s, p);
  const out: (number | null)[] = [];
  for (const a of axes) {
    const b = a === 'x' ? e.x : e.y;
    out.push(b ? b[0] : null, b ? b[1] : null);
  }
  return out;
}

/** Resolved look of a series' error bars. */
export interface ErrorStyle {
  color: RGBA;
  /** Whisker and cap stroke width (px). */
  width: number;
  /** Cap length (px); 0 for none. */
  cap: number;
}

/** The look of error bars from `errorBar`, with `fallback` as the default color and `cap` as the default cap. */
export function errorStyle(o: ErrorBarOptions | undefined, fallback: RGBA | string, scheme: ColorScheme, cap = 8): ErrorStyle {
  const base = o?.color ? resolveColor(o.color, scheme) : typeof fallback === 'string' ? resolveColor(fallback, scheme) : fallback;
  return {
    color: withAlpha(base, (o?.opacity ?? 0.9) * base[3]),
    width: Math.max(0.5, o?.lineWidth ?? 1.5),
    cap: Math.max(0, o?.capWidth ?? cap),
  };
}

/**
 * Adds the whisker and caps of one error bar to `items` (three rectangles keyed `{key}|s`, `{key}|a`, `{key}|b`).
 * `vertical`: the whisker runs along y. `across`: its center perpendicular to it (px); `a` / `b`: the pixel
 * positions of the bounds; `center`: where the bar grows from when it enters (the value's pixel).
 */
export function pushErrorBar(
  items: MarkItem<RectAttrs>[],
  key: string,
  seriesIndex: number,
  dataIndex: number,
  vertical: boolean,
  across: number,
  a: number,
  b: number,
  center: number,
  style: ErrorStyle,
  enterGrow: boolean,
  delay?: number,
): void {
  if (!Number.isFinite(across) || !Number.isFinite(a) || !Number.isFinite(b)) return;
  const w = style.width;
  const lo = Math.min(a, b);
  const len = Math.abs(b - a);
  const box = (along: number, alongLen: number, acrossLen: number): RectAttrs =>
    vertical
      ? { x: across - acrossLen / 2, y: along, width: acrossLen, height: alongLen, color: style.color, radius: 0, corners: 0 }
      : { x: along, y: across - acrossLen / 2, width: alongLen, height: acrossLen, color: style.color, radius: 0, corners: 0 };
  const c = Number.isFinite(center) ? center : (a + b) / 2;
  const fade = (v: RectAttrs): RectAttrs => ({ ...v, color: [v.color[0], v.color[1], v.color[2], 0] });
  const add = (suffix: string, value: RectAttrs, from: RectAttrs) =>
    items.push({ key: `${key}|${suffix}`, seriesIndex, dataIndex, value, enter: enterGrow ? from : fade(value), exit: fade(value), delay });
  // The whisker grows out of the value; the caps ride on its ends.
  add('s', box(lo - (w / 2), len + w, w), box(c, 0, w));
  if (style.cap > 0) {
    add('a', box(a - w / 2, w, style.cap), box(c - w / 2, w, style.cap));
    add('b', box(b - w / 2, w, style.cap), box(c - w / 2, w, style.cap));
  }
}
