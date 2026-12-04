import type { GpuDevice } from '@rsc-gl/gpu';
import type { Formatter } from '../format/format';
import type { MarkItem } from '../marks/instance-mark';
import { strip, type MeshItem } from '../marks/mesh-mark';
import type { PointAttrs } from '../marks/point-mark';
import type { RectAttrs } from '../marks/rect-mark';
import type { DomainValue } from '../scales/scales';
import { resolveColor, rgbaToCss, withAlpha, type RGBA } from '../theme/colors';
import type { BaseSeriesOptions, ColorInput, Datum } from '../types';
import { changeText, listSome, plural, seriesSummary, summarizeEach, valueText, xText } from '../a11y/describe';
import { currentMessages } from '../i18n/messages';
import { rowsOf, simpleAxisItems } from './cartesian-extra';
import { strokeTriangles } from './contour';
import { GeomRenderer, type GeomHit, type GeomLabel, type GeomOutput } from './geom-renderer';
import { normalizeGroups, toDomainValue, toNumber, toResolvedSeries, uniqueValues } from './normalize';
import type { LayoutContext, LegendEntry, ResolvedSeries, SeriesDefinition, SeriesPoint } from './types';
import { densityAt, densityRequirements, densitySeries, describeDistribution, distributionText, summarizeDistributions, type DensityStats, type KdeKernel } from './violin';

/*
 * Small chart types built from the same marks as the others: lollipop, dumbbell, slope and ridgeline.
 * (The bar, scatter and line series have no options for stems, paired dots or end labels, so each is
 * its own compact series rather than a combination of existing ones.)
 */

const rect = (x: number, y: number, width: number, height: number, color: RGBA): RectAttrs => ({ x, y, width, height, color, radius: 0, corners: 0 });

/** Spreads label positions (sorted by `ys`) at least `gap` apart inside [lo, hi], keeping them near their targets. */
export function spreadLabels(ys: readonly number[], gap: number, lo = -Infinity, hi = Infinity): number[] {
  const order = ys.map((y, i) => ({ y, i })).sort((a, b) => a.y - b.y);
  const out = order.map((o) => o.y);
  for (let k = 1; k < out.length; k++) out[k] = Math.max(out[k], out[k - 1] + gap);
  // Pull the run back inside the bottom edge, then the top.
  if (out.length && out[out.length - 1] > hi) {
    out[out.length - 1] = hi;
    for (let k = out.length - 2; k >= 0; k--) out[k] = Math.min(out[k], out[k + 1] - gap);
  }
  if (out.length && out[0] < lo) {
    out[0] = lo;
    for (let k = 1; k < out.length; k++) out[k] = Math.max(out[k], out[k - 1] + gap);
  }
  const res = new Array<number>(ys.length);
  order.forEach((o, k) => (res[o.i] = out[k]));
  return res;
}

/* ================================================================ lollipop */

/** Lollipop chart: a thin stem from the baseline to a dot at each value (a lighter bar chart). */
export interface LollipopSeriesOptions extends BaseSeriesOptions {
  type: 'lollipop';
  /** 'horizontal' lays the stems along the x axis. */
  layout?: 'vertical' | 'horizontal';
  /** Dot diameter in px. Default 11. */
  dotSize?: number;
  /** Stem width in px. Default 2. */
  stemWidth?: number;
  /** Value the stems start from. Default 0. */
  baseline?: number;
  /** Writes each value past its dot. */
  showValues?: boolean;
}

class LollipopRenderer extends GeomRenderer {
  protected build(series: ResolvedSeries<LollipopSeriesOptions>[], ctx: LayoutContext): GeomOutput {
    const rects: MarkItem<RectAttrs>[] = [];
    const points: MarkItem<PointAttrs>[] = [];
    const hits: GeomHit[] = [];
    const labels: GeomLabel[] = [];
    const n = series.length;
    series.forEach((s, si) => {
      const o = s.options;
      const hz = o.layout === 'horizontal';
      const cat = hz ? ctx.yAxis(s.yAxisId) : ctx.xAxis(s.xAxisId);
      const val = hz ? ctx.xAxis(s.xAxisId) : ctx.yAxis(s.yAxisId);
      if (!cat || !val) return;
      const band = (cat.scale.bandwidth() || cat.scale.step()) / n;
      const size = o.dotSize ?? 11;
      const sw = o.stemWidth ?? 2;
      const base = val.scale.map(o.baseline ?? 0);
      for (const p of s.points) {
        if (p.y === null || !Number.isFinite(p.y)) continue;
        const c = cat.scale.map(p.x) + (cat.scale.type === 'band' ? si * band + band / 2 : (si - (n - 1) / 2) * band);
        const v = val.scale.map(p.y);
        if (!Number.isFinite(c) || !Number.isFinite(v)) continue;
        const color = p.color ?? s.color;
        const key = `${s.id}|${p.key}`;
        const stem = hz ? rect(Math.min(base, v), c - sw / 2, Math.abs(v - base), sw, color) : rect(c - sw / 2, Math.min(base, v), sw, Math.abs(v - base), color);
        rects.push({ key: `${key}|stem`, seriesIndex: s.index, dataIndex: p.index, value: stem, enter: hz ? { ...stem, x: base, width: 0 } : { ...stem, y: base, height: 0 } });
        const [x, y] = hz ? [v, c] : [c, v];
        const dot: PointAttrs = { x, y, size, color, strokeColor: color, shape: 0 };
        points.push({ key: `${key}|dot`, seriesIndex: s.index, dataIndex: p.index, value: dot, enter: hz ? { ...dot, x: base } : { ...dot, y: base } });
        hits.push({ kind: 'rect', key: `${key}|stem`, series: s, dataIndex: p.index, anchor: { x, y } });
        hits.push({ kind: 'circle', key: `${key}|dot`, series: s, dataIndex: p.index, anchor: { x, y }, cx: x, cy: y, r: size / 2 + 3 });
        if (o.showValues) {
          const up = p.y >= (o.baseline ?? 0);
          const text = valueText(s, p.y, ctx.formatter, p.index);
          const plot = ctx.plot;
          if (hz) {
            // Past the dot, or beside it when that would leave the plot.
            const out = up ? x + size / 2 + 5 + 30 < plot.x + plot.width : x - size / 2 - 5 - 30 > plot.x;
            labels.push(out ? { text, x: x + (up ? 1 : -1) * (size / 2 + 5), y, align: up ? 'left' : 'right' } : { text, x, y: y - size / 2 - 8 });
          } else {
            const out = up ? y - size / 2 - 14 > plot.y : y + size / 2 + 14 < plot.y + plot.height;
            labels.push(out ? { text, x, y: y + (up ? -1 : 1) * (size / 2 + 9) } : { text, x: x + size / 2 + 4, y, align: 'left' });
          }
        }
      }
    });
    return { rects, points, hits, labels, rectStyle: { hoverGrow: 0 }, axisItems: (_i, value) => simpleAxisItems(series, value, ctx) };
  }
}

export const lollipopSeries: SeriesDefinition<LollipopSeriesOptions> = {
  type: 'lollipop',
  coordinates: 'cartesian',
  normalize(o, ctx) {
    const groups = normalizeGroups(o, ctx, { dimension: 'category', metric: 'value', categoryAxis: o.layout === 'horizontal' ? 'y' : 'x' }, o.id ?? `lollipop-${ctx.nextIndex()}`);
    return toResolvedSeries(o, groups, ctx, 'circle');
  },
  requirements(series) {
    const hz = series.some((s) => s.options.layout === 'horizontal');
    const cats: DomainValue[] = [];
    const vals: number[] = [];
    for (const s of series) {
      vals.push(s.options.baseline ?? 0);
      for (const p of s.points) {
        cats.push(p.x);
        if (p.y !== null && Number.isFinite(p.y)) vals.push(p.y);
      }
    }
    const cat = { values: uniqueValues(cats), preferredType: 'band' as const, requiresBand: true };
    const val = { values: vals, preferredType: 'linear' as const, includeZero: true };
    return hz ? { x: val, y: cat } : { x: cat, y: val };
  },
  formatValue: (s, p, f) => `${s.options.layout === 'horizontal' ? `${String(p.x)}: ` : ''}${valueText(s, p.y, f, p.index)}`,
  describeItem: (s, p, f, ctx) => `${s.label}, ${xText(s, p.x, ctx)}: ${valueText(s, p.y, f, p.index)}`,
  summarize: (series, f, ctx) => currentMessages().kindSummary('lollipop', summarizeEach(series, (s) => seriesSummary(s, f, ctx, { trend: false }))),
  createRenderer: (d: GpuDevice) => new LollipopRenderer(d),
};

/* ================================================================ dumbbell */

/** Dumbbell chart: two values per category (before / after, min / max) as dots joined by a rule. */
export interface DumbbellSeriesOptions extends BaseSeriesOptions {
  type: 'dumbbell';
  /** Rows of `{ category, start, end }` (see `dimension`, `startField`, `endField`). */
  data?: ReadonlyArray<Datum>;
  /** Field of the first value. Default 'start'. */
  startField?: string;
  /** Field of the second value. Default 'end'. */
  endField?: string;
  /** Legend name of the first value. Default: `startField`. */
  startLabel?: string;
  /** Legend name of the second value. Default: `endField`. */
  endLabel?: string;
  startColor?: ColorInput;
  endColor?: ColorInput;
  /** Categories down a vertical axis ('horizontal', default) or across a horizontal one. */
  layout?: 'horizontal' | 'vertical';
  /** Dot diameter in px. Default 12. */
  dotSize?: number;
  /** Width of the joining rule in px. Default 3. */
  ruleWidth?: number;
  /** Category order: as given (default), or by the second value. */
  sort?: 'none' | 'ascending' | 'descending';
  /** Writes both values beside their dots. */
  showValues?: boolean;
}

interface DumbbellDatum extends Datum {
  category: DomainValue;
  start: number | null;
  end: number | null;
}
type DSeries = ResolvedSeries<DumbbellSeriesOptions> & { ends?: { startColor: RGBA; endColor: RGBA; startHidden: boolean; endHidden: boolean } };

class DumbbellRenderer extends GeomRenderer {
  protected build(series: DSeries[], ctx: LayoutContext): GeomOutput {
    const rects: MarkItem<RectAttrs>[] = [];
    const points: MarkItem<PointAttrs>[] = [];
    const hits: GeomHit[] = [];
    const labels: GeomLabel[] = [];
    const n = series.length;
    const rule = withAlpha(resolveColor(ctx.theme.mutedTextColor, ctx.scheme), 0.45);
    series.forEach((s, si) => {
      const o = s.options;
      const hz = o.layout !== 'vertical';
      const cat = hz ? ctx.yAxis(s.yAxisId) : ctx.xAxis(s.xAxisId);
      const val = hz ? ctx.xAxis(s.xAxisId) : ctx.yAxis(s.yAxisId);
      const e = s.ends;
      if (!cat || !val || !e) return;
      const band = (cat.scale.bandwidth() || cat.scale.step()) / n;
      const size = o.dotSize ?? 12;
      const rw = o.ruleWidth ?? 3;
      for (const p of s.points) {
        const d = p.datum as DumbbellDatum;
        const c = cat.scale.map(p.x) + (cat.scale.type === 'band' ? si * band + band / 2 : (si - (n - 1) / 2) * band);
        if (!Number.isFinite(c)) continue;
        const a = d.start !== null && !e.startHidden ? val.scale.map(d.start) : null;
        const b = d.end !== null && !e.endHidden ? val.scale.map(d.end) : null;
        const key = `${s.id}|${p.key}`;
        const at = (v: number): [number, number] => (hz ? [v, c] : [c, v]);
        if (a !== null && b !== null) {
          const r = hz ? rect(Math.min(a, b), c - rw / 2, Math.abs(b - a), rw, rule) : rect(c - rw / 2, Math.min(a, b), rw, Math.abs(b - a), rule);
          rects.push({ key: `${key}|rule`, seriesIndex: s.index, dataIndex: p.index, value: r, enter: hz ? { ...r, x: a, width: 0 } : { ...r, y: a, height: 0 } });
          hits.push({ kind: 'rect', key: `${key}|rule`, series: s, dataIndex: p.index, anchor: { x: at((a + b) / 2)[0], y: at((a + b) / 2)[1] } });
        }
        const dot = (v: number | null, raw: number | null, color: RGBA, which: string, from: number | null) => {
          if (v === null || raw === null) return;
          const [x, y] = at(v);
          const value: PointAttrs = { x, y, size, color, strokeColor: color, shape: 0 };
          const [fx, fy] = at(from ?? v);
          points.push({ key: `${key}|${which}`, seriesIndex: s.index, dataIndex: p.index, value, enter: { ...value, x: fx, y: fy } });
          hits.push({ kind: 'circle', key: `${key}|${which}`, series: s, dataIndex: p.index, anchor: { x, y }, cx: x, cy: y, r: size / 2 + 3 });
          if (o.showValues) {
            const other = which === 'start' ? b : a;
            const before = other !== null && other > v;
            const text = valueText(s, raw, ctx.formatter, p.index);
            const off = size / 2 + 5;
            labels.push(hz ? { text, x: x + (before ? -off : off), y, align: before ? 'right' : 'left', font: '500 11px' } : { text, x, y: y + (before ? off + 4 : -off - 4), font: '500 11px' });
          }
        };
        // The second dot slides out of the first: the change reads as motion.
        dot(a, d.start, e.startColor, 'start', null);
        dot(b, d.end, e.endColor, 'end', a);
      }
    });
    return { rects, points, hits, labels, rectStyle: { hoverGrow: 0 } };
  }
}

const signed = (s: ResolvedSeries, v: number, f: Formatter) => `${v > 0 ? '+' : v < 0 ? '−' : '±'}${valueText(s, Math.abs(v), f)}`;

export const dumbbellSeries: SeriesDefinition<DumbbellSeriesOptions> = {
  type: 'dumbbell',
  coordinates: 'cartesian',
  normalize(o, ctx) {
    const rows = rowsOf(o, ctx);
    const dim = o.dimension ?? 'category';
    const sf = o.startField ?? 'start';
    const ef = o.endField ?? 'end';
    let points: SeriesPoint[] = rows.map((r, i) => {
      const x = toDomainValue(r[dim]);
      const start = toNumber(r[sf]);
      const end = toNumber(r[ef]);
      const datum: DumbbellDatum = { ...r, category: x, start, end };
      return { key: String(x), index: i, x, y: end, datum };
    });
    if (o.sort === 'ascending' || o.sort === 'descending') {
      const k = o.sort === 'ascending' ? 1 : -1;
      points = [...points].sort((a, b) => k * ((a.y ?? -Infinity) - (b.y ?? -Infinity)));
    }
    const id = o.id ?? `dumbbell-${ctx.nextIndex()}`;
    const [s] = toResolvedSeries(o, [{ id, label: o.label ?? 'Change', points }], ctx, 'circle') as DSeries[];
    const startColor = resolveColor(o.startColor ?? ctx.nextColor(), ctx.scheme);
    const endColor = resolveColor(o.endColor ?? (o.color && !o.startColor ? o.color : ctx.nextColor()), ctx.scheme);
    s.ends = { startColor, endColor, startHidden: ctx.isHidden(`${id}:start`), endHidden: ctx.isHidden(`${id}:end`) };
    return [s];
  },
  requirements(series) {
    const hz = series.some((s) => s.options.layout !== 'vertical');
    const cats: DomainValue[] = [];
    const vals: number[] = [];
    for (const s of series)
      for (const p of s.points) {
        cats.push(p.x);
        const d = p.datum as DumbbellDatum;
        if (d.start !== null) vals.push(d.start);
        if (d.end !== null) vals.push(d.end);
      }
    // Room past the outermost dots for their value labels.
    if (vals.length) {
      const lo = Math.min(...vals);
      const hi = Math.max(...vals);
      const pad = (hi - lo || Math.abs(hi) || 1) * 0.08;
      vals.push(lo - pad, hi + pad);
    }
    // Category order follows the points (sorted or not); the first one sits at the top of a vertical axis.
    const cat = { values: uniqueValues(cats), preferredType: 'band' as const, requiresBand: true };
    const val = { values: vals, preferredType: 'linear' as const };
    return hz ? { x: val, y: cat } : { x: cat, y: val };
  },
  legendEntries(series): LegendEntry[] {
    return (series as DSeries[]).flatMap((s) => {
      const e = s.ends!;
      return [
        { id: `${s.id}:start`, label: s.options.startLabel ?? s.options.startField ?? 'Start', color: rgbaToCss(e.startColor), shape: 'circle' as const, seriesIndex: s.index },
        { id: `${s.id}:end`, label: s.options.endLabel ?? s.options.endField ?? 'End', color: rgbaToCss(e.endColor), shape: 'circle' as const, seriesIndex: s.index },
      ];
    });
  },
  formatValue(s, p, f) {
    const d = p.datum as DumbbellDatum;
    const o = s.options;
    const a = `${o.startLabel ?? o.startField ?? 'start'} ${valueText(s, d.start, f, p.index)}`;
    const b = `${o.endLabel ?? o.endField ?? 'end'} ${valueText(s, d.end, f, p.index)}`;
    const ch = d.start !== null && d.end !== null ? ` (${signed(s, d.end - d.start, f)})` : '';
    return `${o.layout !== 'vertical' ? `${String(p.x)}: ` : ''}${a} → ${b}${ch}`;
  },
  describeItem(s, p, f, ctx) {
    const d = p.datum as DumbbellDatum;
    const o = s.options;
    const m = currentMessages();
    return m.dumbbellItem({
      x: xText(s, p.x, ctx),
      start: o.startLabel ?? o.startField ?? m.dumbbellStart,
      startValue: valueText(s, d.start, f),
      end: o.endLabel ?? o.endField ?? m.dumbbellEnd,
      endValue: valueText(s, d.end, f),
      change: d.start !== null && d.end !== null ? changeText(s, d.start, d.end, f) : undefined,
    });
  },
  summarize: (series, f, ctx) =>
    summarizeEach(series, (s) => {
      const ds = s.points.map((p) => ({ p, d: p.datum as DumbbellDatum })).filter((e) => e.d.start !== null && e.d.end !== null);
      const m = currentMessages();
      if (!ds.length) return m.seriesNone(s.label, 'pairs');
      const ups = ds.filter((e) => e.d.end! > e.d.start!).length;
      const big = ds.reduce((a, e) => (Math.abs(e.d.end! - e.d.start!) > Math.abs(a.d.end! - a.d.start!) ? e : a));
      const o = s.options;
      return m.dumbbellSummary({
        start: o.startLabel ?? o.startField ?? m.dumbbellStart,
        end: o.endLabel ?? o.endField ?? m.dumbbellEnd,
        categories: plural(ds.length, 'category', undefined, 'categories'),
        increased: ups,
        notIncreased: ds.length - ups,
        largest: xText(s, big.p.x, ctx),
        change: signed(s, big.d.end! - big.d.start!, f),
      });
    }),
  createRenderer: (d: GpuDevice) => new DumbbellRenderer(d),
};

/* ================================================================ slope */

/** Slope chart: each row a line between two columns (before / after), labelled at both ends. */
export interface SlopeSeriesOptions extends BaseSeriesOptions {
  type: 'slope';
  /** Rows of `{ label, start, end }` (see `labelField`, `startField`, `endField`). */
  data?: ReadonlyArray<Datum>;
  /** Field naming each row. Default 'label'. */
  labelField?: string;
  /** Default 'start'. */
  startField?: string;
  /** Default 'end'. */
  endField?: string;
  /** Name of the left column (the x axis category). Default 'Before'. */
  startLabel?: string;
  /** Name of the right column. Default 'After'. */
  endLabel?: string;
  /** Line colors: one palette color per row (default), or by direction (`upColor` / `downColor`). */
  colorBy?: 'row' | 'direction';
  upColor?: ColorInput;
  downColor?: ColorInput;
  /** Line width in px. Default 2. */
  lineWidth?: number;
  /** Dot diameter in px. Default 8. */
  dotSize?: number;
  /** "Label value" at both ends. Default true. */
  showLabels?: boolean;
}

interface SlopeDatum extends Datum {
  label: string;
  start: number | null;
  end: number | null;
}

class SlopeRenderer extends GeomRenderer {
  protected build(series: ResolvedSeries<SlopeSeriesOptions>[], ctx: LayoutContext): GeomOutput {
    const meshes: MeshItem[] = [];
    const points: MarkItem<PointAttrs>[] = [];
    const hits: GeomHit[] = [];
    const labels: GeomLabel[] = [];
    const fs = ctx.theme.fontSize;
    for (const s of series) {
      const o = s.options;
      const xa = ctx.xAxis(s.xAxisId);
      const ya = ctx.yAxis(s.yAxisId);
      if (!xa || !ya) continue;
      const startCat = o.startLabel ?? 'Before';
      const endCat = o.endLabel ?? 'After';
      const off = (xa.scale.bandwidth() || 0) / 2;
      const x0 = xa.scale.map(startCat) + off;
      const x1 = xa.scale.map(endCat) + off;
      if (!Number.isFinite(x0) || !Number.isFinite(x1)) continue;
      const size = o.dotSize ?? 8;
      const lw = o.lineWidth ?? 2;
      const rows = s.points.map((p) => ({ p, d: p.datum as SlopeDatum })).filter((r) => r.d.start !== null && r.d.end !== null);
      const left = spreadLabels(rows.map((r) => ya.scale.map(r.d.start!)), fs + 3, ctx.plot.y + fs / 2, ctx.plot.y + ctx.plot.height - fs / 2);
      const right = spreadLabels(rows.map((r) => ya.scale.map(r.d.end!)), fs + 3, ctx.plot.y + fs / 2, ctx.plot.y + ctx.plot.height - fs / 2);
      rows.forEach(({ p, d }, k) => {
        const y0 = ya.scale.map(d.start!);
        const y1 = ya.scale.map(d.end!);
        const color = p.color ?? s.color;
        const key = `${s.id}|${p.key}`;
        // Entrance: the line starts level at its first value and tilts into place.
        meshes.push({ key, seriesIndex: s.index, dataIndex: p.index, triangles: strokeTriangles([x0, y0, x1, y1], lw), color, enter: strokeTriangles([x0, y0, x1, y0], lw) });
        for (const [which, x, y, ey] of [
          ['a', x0, y0, y0],
          ['b', x1, y1, y0],
        ] as const) {
          const value: PointAttrs = { x, y, size, color, strokeColor: color, shape: 0 };
          points.push({ key: `${key}|${which}`, seriesIndex: s.index, dataIndex: p.index, value, enter: { ...value, y: ey } });
          hits.push({ kind: 'circle', key: `${key}|${which}`, series: s, dataIndex: p.index, anchor: { x, y }, cx: x, cy: y, r: size / 2 + 3 });
        }
        hits.push({ kind: 'mesh', key, series: s, dataIndex: p.index, anchor: { x: (x0 + x1) / 2, y: (y0 + y1) / 2 } });
        if (o.showLabels !== false) {
          const f = ctx.formatter;
          const room = Math.max(30, x0 - ctx.plot.x - size);
          labels.push({ text: `${d.label} ${valueText(s, d.start, f, p.index)}`, x: x0 - size / 2 - 6, y: left[k], align: 'right', color: rgbaToCss(color), maxWidth: room, overflow: 'ellipsis', font: '500 11px' });
          labels.push({ text: `${valueText(s, d.end, f, p.index)} ${d.label}`, x: x1 + size / 2 + 6, y: right[k], align: 'left', color: rgbaToCss(color), maxWidth: Math.max(30, ctx.plot.x + ctx.plot.width - x1 - size), overflow: 'ellipsis', font: '500 11px' });
        }
      });
    }
    return { meshes, points, hits, labels };
  }
}

export const slopeSeries: SeriesDefinition<SlopeSeriesOptions> = {
  type: 'slope',
  coordinates: 'cartesian',
  normalize(o, ctx) {
    const rows = rowsOf(o, ctx);
    const lf = o.labelField ?? 'label';
    const sf = o.startField ?? 'start';
    const ef = o.endField ?? 'end';
    const up = o.colorBy === 'direction' ? resolveColor(o.upColor ?? '#2e9e5b', ctx.scheme) : null;
    const down = o.colorBy === 'direction' ? resolveColor(o.downColor ?? '#d64545', ctx.scheme) : null;
    const flat = resolveColor(ctx.scheme === 'dark' ? '#9a9aa3' : '#86868f', ctx.scheme);
    const id = o.id ?? `slope-${ctx.nextIndex()}`;
    const points: SeriesPoint[] = rows.map((r, i) => {
      const label = String(r[lf] ?? `Row ${i + 1}`);
      const start = toNumber(r[sf]);
      const end = toNumber(r[ef]);
      const datum: SlopeDatum = { ...r, label, start, end };
      const dir = start !== null && end !== null ? Math.sign(end - start) : 0;
      const color = up && down ? (dir > 0 ? up : dir < 0 ? down : flat) : o.color && rows.length === 1 ? resolveColor(o.color, ctx.scheme) : resolveColor(ctx.nextColor(), ctx.scheme);
      return { key: label, index: i, x: label, y: end, label, color, datum };
    });
    return toResolvedSeries(o, [{ id, label: o.label ?? 'Change', points }], ctx, 'line');
  },
  requirements(series) {
    const vals: number[] = [];
    let a = 'Before';
    let b = 'After';
    for (const s of series) {
      a = s.options.startLabel ?? a;
      b = s.options.endLabel ?? b;
      for (const p of s.points) {
        const d = p.datum as SlopeDatum;
        if (d.start !== null) vals.push(d.start);
        if (d.end !== null) vals.push(d.end);
      }
    }
    return { x: { values: [a, b], preferredType: 'point' }, y: { values: vals, preferredType: 'linear' } };
  },
  formatValue(s, p, f) {
    const d = p.datum as SlopeDatum;
    const ch = d.start !== null && d.end !== null ? ` (${signed(s, d.end - d.start, f)}${d.start ? `, ${f.number((d.end - d.start) / Math.abs(d.start), '+.0%')}` : ''})` : '';
    return `${valueText(s, d.start, f, p.index)} → ${valueText(s, d.end, f, p.index)}${ch}`;
  },
  describeItem(s, p, f) {
    const d = p.datum as SlopeDatum;
    const o = s.options;
    const m = currentMessages();
    return m.dumbbellItem({
      x: d.label,
      start: o.startLabel ?? m.slopeStart,
      startValue: valueText(s, d.start, f),
      end: o.endLabel ?? m.slopeEnd,
      endValue: valueText(s, d.end, f),
      change: d.start !== null && d.end !== null ? changeText(s, d.start, d.end, f) : undefined,
    });
  },
  summarize: (series, f) =>
    summarizeEach(series, (s) => {
      const ds = s.points.map((p) => p.datum as SlopeDatum).filter((d) => d.start !== null && d.end !== null);
      const m = currentMessages();
      if (!ds.length) return m.seriesNone(s.label, 'rows');
      const ups = ds.filter((d) => d.end! > d.start!);
      const downs = ds.filter((d) => d.end! < d.start!);
      const big = ds.reduce((a, d) => (Math.abs(d.end! - d.start!) > Math.abs(a.end! - a.start!) ? d : a));
      const o = s.options;
      return m.slopeSummary({
        start: o.startLabel ?? m.slopeStart,
        end: o.endLabel ?? m.slopeEnd,
        rows: plural(ds.length, 'row'),
        rose: ups.length,
        risers: ups.length ? listSome(ups.map((d) => d.label), 4) : undefined,
        fell: downs.length,
        largest: big.label,
        change: signed(s, big.end! - big.start!, f),
      });
    }),
  createRenderer: (d: GpuDevice) => new SlopeRenderer(d),
};

/* ================================================================ ridgeline */

/** Ridgeline (joy plot): a density curve per category, stacked down the y axis and overlapping. */
export interface RidgelineSeriesOptions extends BaseSeriesOptions {
  type: 'ridgeline';
  /** Rows of `{ category, value }` (see `dimension` / `metric`), or one row per category with an array of values. */
  data?: ReadonlyArray<Datum>;
  /** Kernel bandwidth in value units, or a rule. Default 'silverman'. */
  bandwidth?: number | 'silverman' | 'scott';
  kernel?: KdeKernel;
  /** Points along each curve. Default 80. */
  samples?: number;
  /** How far curves run past the data, in bandwidths. Default 2. */
  cut?: number;
  /** Height of the tallest ridge in category steps (above 1 they overlap). Default 1.6. */
  overlap?: number;
  /** 'height' (default): every ridge reaches the same height; 'area': one density scale, so ridges compare by area. */
  scale?: 'height' | 'area';
  /** One palette color per ridge (default true), or the series color for all. */
  colorByCategory?: boolean;
  /** Opacity of the fills. Default 0.85. */
  fillOpacity?: number;
  /** A tick at each ridge's median. */
  showMedian?: boolean;
}

const statsOf = (p: SeriesPoint) => p.datum?.__stats as DensityStats | undefined;

class RidgelineRenderer extends GeomRenderer {
  protected build(series: ResolvedSeries<RidgelineSeriesOptions>[], ctx: LayoutContext): GeomOutput {
    const meshes: MeshItem[] = [];
    const rects: MarkItem<RectAttrs>[] = [];
    const hits: GeomHit[] = [];
    let peakAll = 0;
    for (const s of series) for (const p of s.points) peakAll = Math.max(peakAll, statsOf(p)?.peak ?? 0);
    const items: { base: number; push: () => void }[] = [];
    for (const s of series) {
      const o = s.options;
      const xa = ctx.xAxis(s.xAxisId);
      const ya = ctx.yAxis(s.yAxisId);
      if (!xa || !ya) continue;
      const step = ya.scale.step() || ya.scale.bandwidth() || 20;
      const maxH = step * (o.overlap ?? 1.6);
      for (const p of s.points) {
        const st = statsOf(p);
        if (!st || !st.n || p.datum?.__hidden) continue;
        const top = ya.scale.map(p.x);
        if (!Number.isFinite(top)) continue;
        // The baseline runs through the category's label.
        const base = top + (ya.scale.bandwidth() || 0) / 2;
        const k = maxH / ((o.scale === 'area' ? peakAll : st.peak) || 1);
        const curve: number[] = [];
        const floor: number[] = [];
        for (let i = 0; i < st.at.length; i++) {
          const x = xa.scale.map(st.at[i]);
          curve.push(x, base - st.density[i] * k);
          floor.push(x, base);
        }
        const color = p.color ?? s.color;
        const key = `${s.id}|${p.key}`;
        items.push({
          base,
          push: () => {
            meshes.push({ key, seriesIndex: s.index, dataIndex: p.index, triangles: strip(curve, floor), color: withAlpha(color, (o.fillOpacity ?? 0.85) * color[3]), enter: strip(floor, floor) });
            meshes.push({ key: `${key}|edge`, seriesIndex: s.index, dataIndex: p.index, triangles: strokeTriangles(curve, 1.5), color, enter: strokeTriangles(floor, 1.5) });
            hits.push({ kind: 'mesh', key, series: s, dataIndex: p.index, anchor: { x: xa.scale.map(st.median), y: base - maxH / 2 } });
            if (o.showMedian) {
              const mx = xa.scale.map(st.median);
              const h = Math.max(2, k * densityAt(st, st.median));
              const r = rect(mx - 0.75, base - h, 1.5, h, withAlpha(resolveColor(ctx.theme.textColor, ctx.scheme), 0.7));
              rects.push({ key: `${key}|median`, seriesIndex: s.index, dataIndex: p.index, value: r, enter: { ...r, y: base, height: 0 } });
            }
          },
        });
      }
    }
    // Ridges further up are drawn first, so each lower ridge overlaps the one behind it.
    items.sort((a, b) => a.base - b.base).forEach((it) => it.push());
    return { meshes, rects, hits, rectStyle: { hoverGrow: 0 } };
  }
}

export const ridgelineSeries: SeriesDefinition<RidgelineSeriesOptions> = {
  type: 'ridgeline',
  coordinates: 'cartesian',
  normalize(o, ctx) {
    const series = densitySeries(o, ctx, 'ridgeline');
    if (o.colorByCategory !== false && series.length === 1 && !o.color)
      for (const p of series[0].points) {
        const own = p.datum && o.colorField ? p.datum[o.colorField] : undefined;
        p.color = resolveColor(typeof own === 'string' ? own : ctx.nextColor(), ctx.scheme);
        // Each ridge has a legend entry that hides it (its row on the axis stays).
        if (p.datum) p.datum.__hidden = ctx.isHidden(`${series[0].id}:${p.key}`);
      }
    return series;
  },
  requirements(series) {
    const req = densityRequirements(series, true);
    // Empty rows above the first category leave room for the top ridge to rise past its own row.
    const extra = Math.max(0, Math.ceil(Math.max(...series.map((s) => s.options.overlap ?? 1.6)) - 0.6));
    return { ...req, y: { ...req.y, values: [...Array.from({ length: extra }, (_, i) => ' '.repeat(i)), ...req.y.values] } };
  },
  legendEntries: (series) =>
    series.flatMap((s) =>
      s.options.colorByCategory !== false && series.length === 1 && !s.options.color
        ? s.points.map((p): LegendEntry => ({ id: `${s.id}:${p.key}`, label: String(p.x), color: rgbaToCss(p.color ?? s.color), shape: 'area', seriesIndex: s.index, dataIndex: p.index }))
        : [{ id: s.id, label: s.label, color: s.colorCss, shape: 'area' as const, seriesIndex: s.index }],
    ),
  formatValue(s, p, f) {
    const st = statsOf(p);
    // Categories run down the y axis: the tooltip names the ridge itself.
    return `${String(p.x)}: ${st && st.n ? distributionText(s, st, f) : 'no values'}`;
  },
  describeItem: (s, p, f, ctx) => describeDistribution(s, p, f, ctx),
  summarize: (series, f, ctx) => currentMessages().kindSummary('ridgeline', summarizeDistributions(series, f, ctx, 'distribution')),
  createRenderer: (d: GpuDevice) => new RidgelineRenderer(d),
};
