import type { GpuDevice } from '@rsc-gl/gpu';
import type { Formatter } from '../format/format';
import type { MarkItem } from '../marks/instance-mark';
import type { RectAttrs } from '../marks/rect-mark';
import { contrastText } from '../theme/colors';
import type { BaseSeriesOptions, Datum } from '../types';
import { listSome, percentText, plural, valueText } from '../a11y/describe';
import { currentMessages } from '../i18n/messages';
import { rowsOf } from './cartesian-extra';
import { GeomRenderer, type GeomHit, type GeomLabel, type GeomOutput } from './geom-renderer';
import { toNumber, toResolvedSeries } from './normalize';
import type { LayoutContext, ResolvedSeries, SeriesDefinition, SeriesPoint } from './types';

/**
 * Marimekko (mosaic) chart: 100% stacked bars whose widths are proportional to each category's total,
 * so every rectangle's area is its share of the grand total.
 */
export interface MarimekkoSeriesOptions extends BaseSeriesOptions {
  type: 'marimekko';
  /** Long rows: `{ category, segment, value }` (see `dimension`, `segmentField`, `metric`). */
  data?: ReadonlyArray<Datum>;
  /** Field naming the stacked segment of each row. Default 'segment'. */
  segmentField?: string;
  /** Gap between columns in px. Default 2. */
  gap?: number;
  /** Column order: as given (default) or largest total first. */
  sort?: 'none' | 'desc';
  /** Text inside each rectangle that fits: its share of the column (default), its value, both, or nothing. */
  segmentLabel?: 'percent' | 'value' | 'both' | 'none';
  /** Category names and their share of the total under the columns. Default true. */
  showCategoryLabels?: boolean;
  /** Percent ticks on the left. Default true. */
  showAxis?: boolean;
  /** Corner radius of the rectangles in px. Default 0. */
  cornerRadius?: number;
}

interface MekkoShared {
  /** Every segment series (hidden ones too): column totals use the visible ones. */
  all: ResolvedSeries<MarimekkoSeriesOptions>[];
  categories: string[];
}
type MSeries = ResolvedSeries<MarimekkoSeriesOptions> & { mekko?: MekkoShared };

/** Column totals of the visible segments, the grand total and the drawing order of the columns. */
export function marimekkoTotals(shared: MekkoShared, sort: 'none' | 'desc' = 'none'): { totals: Map<string, number>; grand: number; order: string[] } {
  const totals = new Map<string, number>(shared.categories.map((c) => [c, 0]));
  for (const s of shared.all) {
    if (s.hidden) continue;
    for (const p of s.points) totals.set(String(p.x), (totals.get(String(p.x)) ?? 0) + Math.max(0, p.y ?? 0));
  }
  let grand = 0;
  for (const v of totals.values()) grand += v;
  const order = [...shared.categories];
  if (sort === 'desc') order.sort((a, b) => (totals.get(b) ?? 0) - (totals.get(a) ?? 0));
  return { totals, grand, order };
}

/** Rectangles of a marimekko in a unit square: x0/x1 from the column's share of the total, y0/y1 from the segment's share of its column. */
export function marimekkoLayout(shared: MekkoShared, sort: 'none' | 'desc' = 'none'): Map<string, { x0: number; x1: number; y0: number; y1: number }> {
  const { totals, grand, order } = marimekkoTotals(shared, sort);
  const out = new Map<string, { x0: number; x1: number; y0: number; y1: number }>();
  let x = 0;
  for (const c of order) {
    const t = totals.get(c) ?? 0;
    const w = grand > 0 ? t / grand : 0;
    let y = 0;
    for (const s of shared.all) {
      if (s.hidden) continue;
      const p = s.points.find((q) => String(q.x) === c);
      if (!p) continue;
      const h = t > 0 ? Math.max(0, p.y ?? 0) / t : 0;
      out.set(`${s.id}|${c}`, { x0: x, x1: x + w, y0: y, y1: y + h });
      y += h;
    }
    x += w;
  }
  return out;
}

class MarimekkoRenderer extends GeomRenderer {
  protected build(series: MSeries[], ctx: LayoutContext): GeomOutput {
    const rects: MarkItem<RectAttrs>[] = [];
    const hits: GeomHit[] = [];
    const labels: GeomLabel[] = [];
    const shared = series[0]?.mekko;
    if (!shared) return { rects, hits, labels };
    const o = series[0].options;
    const { totals, grand, order } = marimekkoTotals(shared, o.sort);
    const plot = ctx.plot;
    const axis = o.showAxis !== false;
    const catLabels = o.showCategoryLabels !== false;
    const left = plot.x + (axis ? 40 : 0);
    const top = plot.y + 6;
    const bottom = plot.y + plot.height - (catLabels ? 36 : 0);
    const H = Math.max(1, bottom - top);
    const K = order.filter((c) => (totals.get(c) ?? 0) > 0).length;
    const gap = o.gap ?? 2;
    const W = Math.max(1, plot.x + plot.width - left - gap * Math.max(0, K - 1));
    const f = ctx.formatter;
    const muted = ctx.theme.mutedTextColor;
    if (axis)
      for (const t of [0, 0.25, 0.5, 0.75, 1])
        labels.push({ text: f.number(t, '.0%'), x: left - 6, y: bottom - t * H, align: 'right', color: muted, font: `${ctx.theme.fontSize - 1}px` });
    let x = left;
    let col = 0;
    for (const c of order) {
      const total = totals.get(c) ?? 0;
      if (total <= 0) continue;
      const w = (W * total) / (grand || 1);
      let y = bottom;
      for (const s of series) {
        const p = s.points.find((q) => String(q.x) === c);
        if (!p) continue;
        const v = Math.max(0, p.y ?? 0);
        const h = (H * v) / total;
        y -= h;
        if (h <= 0) continue;
        const value: RectAttrs = { x, y, width: Math.max(0.5, w), height: h, color: p.color ?? s.color, radius: Math.min(o.cornerRadius ?? 0, w / 2, h / 2), corners: 15 };
        const key = `${s.id}|${c}`;
        rects.push({ key, seriesIndex: s.index, dataIndex: p.index, value, enter: { ...value, y: bottom, height: 0 }, delay: K > 1 ? col / (K - 1) : 0 });
        hits.push({ kind: 'rect', key, series: s, dataIndex: p.index, anchor: { x: x + w / 2, y } });
        const mode = o.segmentLabel ?? 'percent';
        if (mode !== 'none' && w > 34 && h > 16) {
          const pct = f.number(v / total, '.0%');
          const val = valueText(s, v, f, p.index);
          const text = mode === 'percent' ? pct : mode === 'value' ? val : `${val} (${pct})`;
          labels.push({ text, x: x + w / 2, y: y + h / 2, color: contrastText(value.color), maxWidth: w - 6, font: '600 11px' });
        }
      }
      if (catLabels) {
        labels.push({ text: c, x: x + w / 2, y: bottom + 11, maxWidth: Math.max(8, w - 2), overflow: 'ellipsis', font: '600 11px' });
        labels.push({ text: f.number(total / (grand || 1), '.0%'), x: x + w / 2, y: bottom + 26, maxWidth: Math.max(8, w - 2), color: muted, font: '500 10px' });
      }
      x += w + gap;
      col++;
    }
    return { rects, hits, labels, rectStyle: { hoverGrow: 0 } };
  }
}

function shares(s: MSeries, p: SeriesPoint) {
  const sh = s.mekko;
  if (!sh) return { ofColumn: 0, ofTotal: 0, column: 0, grand: 0 };
  const { totals, grand } = marimekkoTotals(sh);
  const column = totals.get(String(p.x)) ?? 0;
  const v = Math.max(0, p.y ?? 0);
  return { ofColumn: column ? v / column : 0, ofTotal: grand ? v / grand : 0, column, grand };
}

const pctOf = (share: number, f: Formatter) => percentText(share, 1, f);

export const marimekkoSeries: SeriesDefinition<MarimekkoSeriesOptions> = {
  type: 'marimekko',
  coordinates: 'polar',
  normalize(o, ctx) {
    const rows = rowsOf(o, ctx);
    const dim = o.dimension ?? 'category';
    const segF = o.segmentField ?? 'segment';
    const metric = o.metric ?? 'value';
    const categories: string[] = [];
    const seenCat = new Set<string>();
    const groups = new Map<string, Map<string, { v: number; row: Datum }>>();
    for (const r of rows) {
      const c = String(r[dim] ?? '');
      const g = String(r[segF] ?? o.label ?? 'Value');
      if (!seenCat.has(c)) {
        seenCat.add(c);
        categories.push(c);
      }
      let m = groups.get(g);
      if (!m) {
        m = new Map();
        groups.set(g, m);
      }
      const v = toNumber(r[metric]) ?? 0;
      const e = m.get(c);
      if (e) e.v += v;
      else m.set(c, { v, row: r });
    }
    const ng = [...groups.entries()].map(([g, m]) => ({
      id: o.id ? `${o.id}:${g}` : g,
      label: g,
      points: [...m.entries()].map(([c, e], i): SeriesPoint => ({ key: c, index: i, x: c, y: e.v, label: c, datum: e.row })),
    }));
    const series = toResolvedSeries({ ...o, id: undefined, label: undefined }, ng, ctx, 'rect') as MSeries[];
    for (const s of series) s.options = o;
    const shared: MekkoShared = { all: series, categories };
    for (const s of series) s.mekko = shared;
    return series;
  },
  formatValue(s, p, f) {
    const sh = shares(s as MSeries, p);
    return `${String(p.x)}: ${valueText(s, p.y, f, p.index)} · ${pctOf(sh.ofColumn, f)} of ${String(p.x)} · ${pctOf(sh.ofTotal, f)} of the total`;
  },
  describeItem(s, p, f) {
    const sh = shares(s as MSeries, p);
    return currentMessages().mekkoItem({ series: s.label, column: String(p.x), value: valueText(s, p.y, f, p.index), ofColumn: pctOf(sh.ofColumn, f), ofTotal: pctOf(sh.ofTotal, f) });
  },
  summarize(series, f) {
    const sh = (series[0] as MSeries | undefined)?.mekko;
    if (!sh) return '';
    const { totals, grand } = marimekkoTotals(sh);
    const cats = [...totals.entries()].filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
    if (!cats.length) return currentMessages().mekkoEmpty;
    const visible = sh.all.filter((s) => !s.hidden);
    const segTotals = visible.map((s) => ({ s, v: s.points.reduce((a, p) => a + Math.max(0, p.y ?? 0), 0) })).sort((a, b) => b.v - a.v);
    const big = segTotals[0];
    return currentMessages().mekkoSummary({
      columns: plural(cats.length, 'column'),
      names: listSome(cats.map(([c]) => c), 6),
      segments: plural(visible.length, 'segment'),
      total: valueText(series[0], grand, f),
      widest: cats[0][0],
      widestShare: percentText(cats[0][1], grand, f),
      largest: big ? big.s.label : undefined,
      largestShare: big ? percentText(big.v, grand, f) : undefined,
    });
  },
  createRenderer: (d: GpuDevice) => new MarimekkoRenderer(d),
};
