import type { GpuDevice } from '@rsc-gl/gpu';
import type { Formatter } from '../format/format';
import type { MarkItem } from '../marks/instance-mark';
import type { RectAttrs } from '../marks/rect-mark';
import { resolveColor } from '../theme/colors';
import type { BaseSeriesOptions, ColorInput, Datum } from '../types';
import { plural, summarizeEach, valueText } from '../a11y/describe';
import { currentMessages } from '../i18n/messages';
import { GeomRenderer, type GeomHit, type GeomLabel, type GeomOutput } from './geom-renderer';
import { gradientLegendEntry, sequentialRamp, type SequentialColorOptions } from './hexbin';
import { toNumber, toResolvedSeries } from './normalize';
import type { LayoutContext, ResolvedSeries, SeriesDefinition, SeriesPoint } from './types';

/**
 * Calendar heatmap: one cell per day, laid out in week columns and weekday rows, a block per year,
 * each cell colored by the day's value.
 */
export interface CalendarSeriesOptions extends BaseSeriesOptions, SequentialColorOptions {
  type: 'calendar';
  /** Rows of `{ date, value }` (see `dimension` / `metric`). Dates: Date objects, epoch ms or ISO strings. */
  data?: ReadonlyArray<Datum>;
  /**
   * Read dates in UTC instead of local time. Date-only strings ('2025-03-09') always name that calendar
   * day, in either mode. Default false.
   */
  utc?: boolean;
  /** First day of each week column: 0 Sunday (default) … 6 Saturday. */
  weekStart?: number;
  /** How several rows on one day combine. Default 'sum'. */
  aggregate?: 'sum' | 'mean' | 'min' | 'max' | 'count' | 'last';
  /** Years to show (default: every year with data). */
  years?: number[];
  /** Gap between cells in px. Default 2. */
  cellGap?: number;
  /** Corner radius of the cells in px. Default 2. */
  cellRadius?: number;
  /** Draw days without data (in `emptyColor`). Default true. */
  showEmpty?: boolean;
  /** Color of days without data. Default a light neutral. */
  emptyColor?: ColorInput;
  /** Month names above the weeks. Default true. */
  showMonthLabels?: boolean;
  /** Weekday names beside the rows (every other day). Default true. */
  showWeekdayLabels?: boolean;
  /** Year labels. Default true. */
  showYearLabels?: boolean;
}

/** A calendar day (month 0-11). */
export interface CalendarDay {
  y: number;
  m: number;
  d: number;
}

/** Datum attached to each day. */
export interface CalendarDatum extends Datum {
  /** 'YYYY-MM-DD'. */
  day: string;
  year: number;
  month: number;
  date: number;
  /** Combined value of the day's rows. */
  value: number;
  /** Rows on that day. */
  rows: number;
  week: number;
  weekday: number;
}

const DAY_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * The calendar day of a date value. Date-only ISO strings are taken as written; other values are read
 * in local time, or in UTC with `utc`. Uses calendar fields, never millisecond arithmetic, so daylight
 * saving changes cannot shift a day.
 */
export function calendarDay(v: unknown, utc = false): CalendarDay | null {
  if (typeof v === 'string') {
    const m = DAY_ONLY.exec(v.trim());
    if (m) return { y: Number(m[1]), m: Number(m[2]) - 1, d: Number(m[3]) };
  }
  const t = v instanceof Date ? v.getTime() : typeof v === 'number' ? v : typeof v === 'string' ? Date.parse(v) : NaN;
  if (!Number.isFinite(t)) return null;
  const dt = new Date(t);
  return utc ? { y: dt.getUTCFullYear(), m: dt.getUTCMonth(), d: dt.getUTCDate() } : { y: dt.getFullYear(), m: dt.getMonth(), d: dt.getDate() };
}

const MS_DAY = 86400000;

/** Day of the year (0-based), weekday (0 Sunday) and cell of a day: `row` (0-6 from `weekStart`) and week column `col`. */
export function calendarCell(day: CalendarDay, weekStart = 0): { dayOfYear: number; weekday: number; row: number; col: number } {
  const ws = ((Math.round(weekStart) % 7) + 7) % 7;
  // Date.UTC of calendar fields: whole days apart whatever the local time zone does.
  const t = Date.UTC(day.y, day.m, day.d);
  const jan1 = Date.UTC(day.y, 0, 1);
  const dayOfYear = Math.round((t - jan1) / MS_DAY);
  const weekday = new Date(t).getUTCDay();
  const lead = (new Date(jan1).getUTCDay() - ws + 7) % 7;
  return { dayOfYear, weekday, row: (weekday - ws + 7) % 7, col: Math.floor((dayOfYear + lead) / 7) };
}

/** Days in a year (365 or 366). */
export const daysInYear = (y: number) => Math.round((Date.UTC(y + 1, 0, 1) - Date.UTC(y, 0, 1)) / MS_DAY);

/** Week columns a year needs (53 or 54). */
export const weeksInYear = (y: number, weekStart = 0) => calendarCell({ y, m: 11, d: 31 }, weekStart).col + 1;

const pad = (n: number) => String(n).padStart(2, '0');
export const dayKey = (d: CalendarDay) => `${d.y}-${pad(d.m + 1)}-${pad(d.d)}`;

type CalSeries = ResolvedSeries<CalendarSeriesOptions> & { calYears?: number[] };

const dayDate = (d: CalendarDatum) => new Date(d.year, d.month, d.date);
const dayText = (d: CalendarDatum, f: Formatter) => f.time(dayDate(d), '%a, %b %-d, %Y');
const longDayText = (d: CalendarDatum, f: Formatter) => f.time(dayDate(d), '%A, %B %-d, %Y');

class CalendarRenderer extends GeomRenderer {
  protected build(series: CalSeries[], ctx: LayoutContext): GeomOutput {
    const rects: MarkItem<RectAttrs>[] = [];
    const hits: GeomHit[] = [];
    const labels: GeomLabel[] = [];
    // Several calendar series share the plot: stacked one under the other.
    const shown = series.filter((s) => (s.calYears?.length ?? 0) > 0);
    const totalYears = shown.reduce((a, s) => a + s.calYears!.length, 0);
    if (!totalYears) return { rects, hits, labels };
    const plot = ctx.plot;
    const anyMonth = shown.some((s) => s.options.showMonthLabels !== false);
    const anyWeekday = shown.some((s) => s.options.showWeekdayLabels !== false);
    const anyYear = shown.some((s) => s.options.showYearLabels !== false);
    const monthH = anyMonth || anyYear ? 18 : 0;
    const yearGap = 10;
    const left = anyWeekday ? 30 : anyYear && !anyMonth ? 40 : 0;
    const cols = Math.max(...shown.flatMap((s) => s.calYears!.map((y) => weeksInYear(y, s.options.weekStart))));
    const availH = plot.height - totalYears * monthH - (totalYears - 1) * yearGap;
    const cell = Math.max(2, Math.min((plot.width - left) / cols, availH / (totalYears * 7), 48));
    const gridW = cols * cell;
    const blockH = monthH + 7 * cell;
    const ox = plot.x + left + Math.max(0, (plot.width - left - gridW) / 2);
    const totalH = totalYears * blockH + (totalYears - 1) * yearGap;
    let oy = plot.y + Math.max(0, (plot.height - totalH) / 2);
    const muted = ctx.theme.mutedTextColor;
    const font = `500 ${Math.max(9, Math.min(12, cell * 0.8))}px`;
    let order = 0;
    const totalDays = shown.reduce((a, s) => a + s.calYears!.reduce((b, y) => b + daysInYear(y), 0), 0);
    for (const s of shown) {
      const o = s.options;
      const ws = o.weekStart ?? 0;
      const gap = Math.min(o.cellGap ?? 2, cell * 0.3);
      const radius = Math.min(o.cellRadius ?? 2, (cell - gap) / 2);
      const ramp = sequentialRamp(o, Float64Array.from(s.points, (p) => p.y ?? 0));
      const empty = resolveColor(o.emptyColor ?? (ctx.scheme === 'dark' ? 'rgba(255,255,255,0.07)' : 'rgba(0,0,0,0.06)'), ctx.scheme);
      const byDay = new Map(s.points.map((p) => [(p.datum as CalendarDatum).day, p]));
      for (const year of s.calYears!) {
        const top = oy + monthH;
        if (o.showYearLabels !== false) labels.push({ text: String(year), x: plot.x, y: oy + monthH / 2, align: 'left', font: '700 12px', color: ctx.theme.textColor });
        if (o.showMonthLabels !== false)
          for (let m = 0; m < 12; m++) {
            const c = calendarCell({ y: year, m, d: 1 }, ws).col;
            // The year label owns the first slot when there is no room to its left.
            if (m === 0 && o.showYearLabels !== false && left < 30) continue;
            labels.push({ text: ctx.formatter.time(new Date(year, m, 1), '%b'), x: ox + c * cell, y: oy + monthH / 2, align: 'left', font, color: muted, maxWidth: cell * 5 });
          }
        if (o.showWeekdayLabels !== false)
          for (let r = 0; r < 7; r++) {
            // Monday, Wednesday and Friday are labelled, whatever day the weeks start on.
            const wd = (r + ws) % 7;
            if (wd !== 1 && wd !== 3 && wd !== 5) continue;
            // Jan 4 2026 is a Sunday: add the weekday to get any day name.
            const name = ctx.formatter.time(new Date(2026, 0, 4 + wd), '%a');
            labels.push({ text: name, x: ox - 5, y: top + r * cell + cell / 2, align: 'right', font, color: muted });
          }
        const n = daysInYear(year);
        for (let k = 0; k < n; k++) {
          const dt = new Date(Date.UTC(year, 0, 1 + k));
          const day = { y: year, m: dt.getUTCMonth(), d: dt.getUTCDate() };
          const key = dayKey(day);
          const { row, col } = calendarCell(day, ws);
          const p = byDay.get(key);
          order++;
          if (!p && o.showEmpty === false) continue;
          const x = ox + col * cell + gap / 2;
          const y = top + row * cell + gap / 2;
          const w = Math.max(1, cell - gap);
          const color = p ? ramp.color(p.y ?? 0) : empty;
          const value: RectAttrs = { x, y, width: w, height: w, color, radius, corners: 15 };
          const rk = `${s.id}|${key}`;
          rects.push({ key: rk, seriesIndex: p ? s.index : -1, dataIndex: p ? p.index : -1, value, enter: { ...value, x: x + w / 2, y: y + w / 2, width: 0, height: 0 }, delay: order / totalDays });
          if (p) hits.push({ kind: 'rect', key: rk, series: s, dataIndex: p.index, anchor: { x: x + w / 2, y } });
        }
        oy += blockH + yearGap;
      }
    }
    return { rects, hits, labels, rectStyle: { hoverGrow: 0 } };
  }
}

export const calendarSeries: SeriesDefinition<CalendarSeriesOptions> = {
  type: 'calendar',
  coordinates: 'polar',
  normalize(o, ctx) {
    const rows = ((Array.isArray(o.data) ? o.data : ctx.data) ?? []) as ReadonlyArray<Datum>;
    const dim = o.dimension ?? 'date';
    const metric = o.metric ?? 'value';
    const agg = o.aggregate ?? 'sum';
    const days = new Map<string, { day: CalendarDay; sum: number; n: number; min: number; max: number; last: number; row: Datum }>();
    for (const r of rows) {
      const day = calendarDay(r[dim], o.utc);
      if (!day) continue;
      const v = toNumber(r[metric]);
      const k = dayKey(day);
      let e = days.get(k);
      if (!e) {
        e = { day, sum: 0, n: 0, min: Infinity, max: -Infinity, last: NaN, row: r };
        days.set(k, e);
      }
      if (v === null) {
        if (agg === 'count') e.n++;
        continue;
      }
      e.sum += v;
      e.n++;
      e.min = Math.min(e.min, v);
      e.max = Math.max(e.max, v);
      e.last = v;
    }
    const list = [...days.entries()].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
    const ws = o.weekStart ?? 0;
    const points: SeriesPoint[] = [];
    for (const [k, e] of list) {
      const value = agg === 'sum' ? e.sum : agg === 'mean' ? e.sum / (e.n || 1) : agg === 'min' ? e.min : agg === 'max' ? e.max : agg === 'count' ? e.n : e.last;
      if (!Number.isFinite(value)) continue;
      const c = calendarCell(e.day, ws);
      const datum: CalendarDatum = { ...e.row, day: k, year: e.day.y, month: e.day.m, date: e.day.d, value, rows: e.n, week: c.col, weekday: c.weekday };
      points.push({ key: k, index: points.length, x: k, y: value, label: k, datum });
    }
    const years = o.years?.length ? [...o.years].sort((a, b) => a - b) : [...new Set(points.map((p) => (p.datum as CalendarDatum).year))].sort((a, b) => a - b);
    const id = o.id ?? `calendar-${ctx.nextIndex()}`;
    const series = toResolvedSeries(o, [{ id, label: o.label ?? 'Value', points }], ctx, 'gradient') as CalSeries[];
    // Tooltip swatches show each day's own color.
    const ramp = sequentialRamp(o, Float64Array.from(points, (p) => p.y ?? 0));
    for (const p of points) p.color = ramp.color(p.y ?? 0);
    for (const s of series) s.calYears = years;
    return series;
  },
  legendEntries: (series, f) => series.map((s) => gradientLegendEntry(s, sequentialRamp(s.options, Float64Array.from(s.points, (p) => p.y ?? 0)), f)),
  formatValue(s, p, f) {
    const d = p.datum as CalendarDatum;
    return `${dayText(d, f)}: ${valueText(s, p.y, f, p.index)}`;
  },
  describeItem(s, p, f) {
    const d = p.datum as CalendarDatum | undefined;
    if (!d) return s.label;
    return `${longDayText(d, f)}: ${valueText(s, p.y, f, p.index)}`;
  },
  spatialNavigation: true,
  summarize: (series, f) =>
    summarizeEach(series as CalSeries[], (s) => {
      const ds = s.points.map((p) => p.datum as CalendarDatum);
      const years = s.calYears ?? [];
      const m = currentMessages();
      const span = years.length > 1 ? m.range(String(years[0]), String(years[years.length - 1])) : String(years[0] ?? '');
      if (!ds.length) return m.calendarEmpty(span);
      const top = ds.reduce((a, d) => (d.value > a.value ? d : a), ds[0]);
      const total = ds.reduce((a, d) => a + d.value, 0);
      // Month with the highest total.
      const months = new Map<string, { d: CalendarDatum; v: number }>();
      for (const d of ds) {
        const k = `${d.year}-${d.month}`;
        const e = months.get(k);
        if (e) e.v += d.value;
        else months.set(k, { d, v: d.value });
      }
      const best = [...months.values()].reduce((a, m) => (m.v > a.v ? m : a));
      return m.calendarSummary({
        series: s.label,
        span,
        days: plural(ds.length, 'day'),
        total: valueText(s, total, f),
        topDay: longDayText(top, f),
        topValue: valueText(s, top.value, f),
        topMonth: f.time(dayDate(best.d), '%B %Y'),
      });
    }),
  createRenderer: (d: GpuDevice) => new CalendarRenderer(d),
};

