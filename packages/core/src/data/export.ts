import type { Formatter } from '../format/format';
import type { LayoutContext, ResolvedSeries } from '../series/types';
import { isTimeScale } from '../scales/scales';
import { resolveTimeZone, zoneOffset } from '../scales/timezone';
import type { SerializeOptions } from '../types';
import { errorExportCells, errorExportColumns } from '../series/error-bars';

export type DataExportFormat = 'csv' | 'tsv' | 'json' | 'xlsx';
/** Formats returned as text by `serializeRows`. */
export type TextExportFormat = 'csv' | 'tsv' | 'json';

const WIDE_TYPES = new Set(['bar', 'line', 'area']);

const cell = (v: unknown): unknown => (v instanceof Date ? v.toISOString() : v);

/**
 * ISO text for a time-axis value; empty for values that are not a valid time.
 * With a `timeZone` (other than UTC) the text is that zone's clock time with
 * its offset (`2024-03-10T01:00:00.000-05:00`); otherwise it is UTC (`…Z`).
 */
export const timeCell = (v: unknown, timeZone?: string): string => {
  const t = v instanceof Date ? v.getTime() : (v as number);
  if (!Number.isFinite(t)) return '';
  if (!timeZone || timeZone === 'UTC') return new Date(t).toISOString();
  const off = zoneOffset(t, timeZone);
  const local = new Date(t + off).toISOString().slice(0, -1);
  const m = Math.round(Math.abs(off) / 6e4);
  return `${local}${off < 0 ? '-' : '+'}${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
};

const keyOf = (x: unknown): string => String(x instanceof Date ? x.getTime() : x);

/**
 * Tabulates resolved series. Series that share an x axis become one column
 * each (wide format); anything else is listed point by point (long format).
 * In wide format an x value that a series repeats gets one row per repeat.
 */
export function exportRows(series: ResolvedSeries[], ctx: LayoutContext | null, _formatter?: Formatter): { columns: string[]; rows: unknown[][] } {
  const visible = series.filter((s) => !s.hidden);
  if (visible.length === 0) return { columns: [], rows: [] };
  const wide = visible.every((s) => WIDE_TYPES.has(s.type)) && new Set(visible.map((s) => s.xAxisId ?? 'x')).size === 1;
  if (wide) {
    const xa = ctx?.xAxis(visible[0].xAxisId);
    const horizontal = visible.some((s) => (s.options as { layout?: string }).layout === 'horizontal');
    const dimAxis = horizontal ? ctx?.yAxis(visible[0].yAxisId) : xa;
    const rawLabel = dimAxis?.options.label;
    const dimLabel = Array.isArray(rawLabel) ? rawLabel.join(' ') : rawLabel;
    const time = !!dimAxis && isTimeScale(dimAxis.scaleType);
    // Times are written in the axis zone when the axis names one.
    const zone = time ? resolveTimeZone(dimAxis.options.timeZone) : undefined;
    const xCell = (k: unknown) => (time && (typeof k === 'number' || k instanceof Date) ? timeCell(k, zone) : cell(k));
    // Series with intervals (`errorY`, or `errorX` on horizontal bars) add a low and a high column after their own.
    const errAxes = visible.map((s) => errorExportColumns(s).filter((a) => a === 'y'));
    const colOf: number[] = [];
    let width = 1;
    for (let si = 0; si < visible.length; si++) {
      colOf.push(width);
      width += 1 + errAxes[si].length * 2;
    }
    // Rows per x value, in first-seen order; the n-th repeat of an x in a series fills the n-th row.
    const groups = new Map<string, unknown[][]>();
    visible.forEach((s, si) => {
      const used = new Map<string, number>();
      for (const p of s.points) {
        const k = keyOf(p.x);
        let list = groups.get(k);
        if (!list) groups.set(k, (list = []));
        const n = used.get(k) ?? 0;
        used.set(k, n + 1);
        let row = list[n];
        if (!row) list.push((row = [xCell(p.x), ...new Array(width - 1).fill(null)]));
        row[colOf[si]] = p.y;
        if (errAxes[si].length) errorExportCells(s, p, errAxes[si]).forEach((v, j) => (row[colOf[si] + 1 + j] = v));
      }
    });
    const rows = [...groups.values()].flat();
    const columns = [dimLabel ?? (time ? 'Date' : 'Category')];
    visible.forEach((s, si) => columns.push(s.label, ...(errAxes[si].length ? [`${s.label} low`, `${s.label} high`] : [])));
    return { columns, rows };
  }
  const rows: unknown[][] = [];
  // Intervals add 'Low' / 'High' (y) and 'X low' / 'X high' columns when any series has them.
  const axes = (['x', 'y'] as const).filter((a) => visible.some((s) => errorExportColumns(s).includes(a)));
  const errCells = (s: ResolvedSeries, p: ResolvedSeries['points'][number]) => (axes.length ? errorExportCells(s, p, [...axes]) : []);
  const errCols = axes.flatMap((a) => (a === 'y' ? ['Low', 'High'] : ['X low', 'X high']));
  for (const s of visible) {
    // Typed-array scatter series keep their points in interleaved [x0, y0, x1, y1, …] positions.
    const pos = (s.options as { positions?: Float32Array | Float64Array }).positions;
    if (pos) {
      for (let i = 0; i + 1 < pos.length; i += 2) rows.push([s.label, pos[i], pos[i + 1], ...(axes.length ? errorExportCells(s, { key: '', index: i >> 1, x: pos[i], y: pos[i + 1] }, [...axes]) : [])]);
      continue;
    }
    for (const p of s.points) rows.push([s.label, cell(p.label ?? p.x), p.y, ...errCells(s, p)]);
  }
  return { columns: ['Series', 'Label', 'Value', ...errCols], rows };
}

/** Text a spreadsheet would read as a formula (or a command) when it starts a cell. */
const FORMULA_START = /^[=+\-@\t\r]/;
/** A plain number written as text ("-5", "+1.5e3"): a spreadsheet reads it as that number, not a formula. */
const NUMERIC_TEXT = /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i;

const csvCell = (v: unknown, sep: string, escapeFormulas: boolean): string => {
  if (v === null || v === undefined) return '';
  let t = String(v);
  if (escapeFormulas && typeof v !== 'number' && typeof v !== 'bigint' && FORMULA_START.test(t) && !NUMERIC_TEXT.test(t)) t = `'${t}`;
  return t.includes(sep) || t.includes('"') || t.includes('\n') || t.includes('\r') ? `"${t.replace(/"/g, '""')}"` : t;
};

/** Serializes rows as CSV, TSV or JSON (use `toXlsx` for spreadsheets). */
export function serializeRows(columns: string[], rows: unknown[][], format: TextExportFormat, options: SerializeOptions = {}): string {
  if (format === 'json') return JSON.stringify(rows.map((r) => Object.fromEntries(columns.map((c, i) => [c, r[i] ?? null]))), null, 2);
  const sep = format === 'tsv' ? '\t' : ',';
  const escapeFormulas = options.escapeFormulas !== false;
  return [columns, ...rows].map((r) => r.map((v) => csvCell(v, sep, escapeFormulas)).join(sep)).join('\n');
}
