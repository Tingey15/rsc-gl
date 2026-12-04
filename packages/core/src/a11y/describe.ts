import type { Formatter } from '../format/format';
import type { DomainValue } from '../scales/scales';
import { formatSeriesValue } from '../series/format-value';
import type { DescribeContext, ResolvedSeries, SeriesPoint } from '../series/types';
import { currentMessages } from '../i18n/messages';

/**
 * Building blocks for screen reader sentences: item announcements
 * (`SeriesDefinition.describeItem`) and chart summaries (`summarize`).
 */

/** A value formatted the way the series' tooltip shows it ("no value" for gaps). */
export function valueText(s: ResolvedSeries, v: number | null | undefined, f: Formatter, dataIndex?: number): string {
  if (v === null || v === undefined || Number.isNaN(v)) return currentMessages().noValue;
  return formatSeriesValue(s, v, f, 'tooltip', dataIndex) || f.number(v);
}

/** Plain text for an x value without axis context. */
export function plainX(x: DomainValue): string {
  if (x instanceof Date) return x.toLocaleDateString();
  return String(x);
}

/** An x value as the series' axis formats it in tooltips, falling back to plain text. */
export function xText(s: ResolvedSeries, x: DomainValue, ctx?: DescribeContext): string {
  return ctx ? ctx.formatX(s, x) : plainX(x);
}

/** A share as a whole percentage ("58%"), with one decimal below 10%. */
export function percentText(part: number, total: number, f: Formatter): string {
  if (!total || !Number.isFinite(part / total)) return '0%';
  const share = part / total;
  return f.number(share, Math.abs(share) < 0.1 && share !== 0 ? '.1~%' : '.0%');
}

/** "A", "A and B", "A, B and C". */
export function listText(items: string[]): string {
  return currentMessages().list(items);
}

/** A list of at most `max` names, "and more" when it was cut. */
export function listSome(items: string[], max: number): string {
  const text = listText(items.slice(0, max));
  return items.length > max ? currentMessages().andMore(text) : text;
}

/** "1 point", "3 points". */
export function plural(n: number, word: string, f?: Formatter, many?: string): string {
  return currentMessages().plural(f ? f.number(n) : String(n), n, word, many);
}

/** The points of a series that are drawn (not hidden, with a value). */
export function shownPoints(s: ResolvedSeries): SeriesPoint[] {
  return s.points.filter((p) => !p.datum?.__hidden && p.y !== null && p.y !== undefined && Number.isFinite(p.y));
}

/** Least-squares slope of the values over their positions, relative to the value range per full span. */
function relativeTrend(values: number[]): number {
  const n = values.length;
  if (n < 3) return n === 2 ? Math.sign(values[1] - values[0]) : 0;
  let sx = 0;
  let sy = 0;
  let sxx = 0;
  let sxy = 0;
  for (let i = 0; i < n; i++) {
    sx += i;
    sy += values[i];
    sxx += i * i;
    sxy += i * values[i];
  }
  const slope = (n * sxy - sx * sy) / (n * sxx - sx * sx || 1);
  let lo = Infinity;
  let hi = -Infinity;
  for (const v of values) {
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  return hi > lo ? (slope * (n - 1)) / (hi - lo) : 0;
}

/** "trending up", "trending down" or "roughly flat". */
export function trendText(values: number[]): string {
  const t = relativeTrend(values);
  const m = currentMessages();
  return t > 0.25 ? m.trendingUp : t < -0.25 ? m.trendingDown : m.roughlyFlat;
}

/** Change between two values as a sentence fragment: "up 12 (8%)". */
export function changeText(s: ResolvedSeries, from: number, to: number, f: Formatter): string {
  const d = to - from;
  const m = currentMessages();
  if (d === 0) return m.unchanged;
  const pct = from !== 0 ? f.number(Math.abs(d / from), Math.abs(d / from) < 0.1 ? '.1~%' : '.0%') : undefined;
  return m.change(d > 0 ? 'up' : 'down', valueText(s, Math.abs(d), f), pct);
}

/**
 * Min, max and trend of a series over its x values:
 * "Visits: from 40 (Jan) to 98 (Dec), low 38 (Feb), high 98 (Dec), trending up."
 */
export function seriesSummary(s: ResolvedSeries, f: Formatter, ctx?: DescribeContext, options: { trend?: boolean } = {}): string {
  const pts = shownPoints(s);
  const m = currentMessages();
  if (!pts.length) return m.seriesNoValues(s.label);
  let lo = pts[0];
  let hi = pts[0];
  for (const p of pts) {
    if ((p.y as number) < (lo.y as number)) lo = p;
    if ((p.y as number) > (hi.y as number)) hi = p;
  }
  const at = (p: SeriesPoint) => `${valueText(s, p.y, f, p.index)} (${xText(s, p.x, ctx)})`;
  const parts = [`${s.label}: ${m.values(f.number(pts.length), pts.length)}`, m.lowest(at(lo)), m.highest(at(hi))];
  if (options.trend !== false && pts.length > 1) {
    const first = pts[0];
    const last = pts[pts.length - 1];
    parts.push(
      `${trendText(pts.map((p) => p.y as number))}, ${changeText(s, first.y as number, last.y as number, f)} ${m.fromTo(xText(s, first.x, ctx), xText(s, last.x, ctx))}`,
    );
  }
  return `${parts.join(', ')}.`;
}

/** Up to `max` series summaries, then a count of the rest. */
export function summarizeEach<S extends ResolvedSeries<any>>(series: S[], one: (s: S) => string, max = 4): string {
  const out = series.slice(0, max).map(one);
  if (series.length > max) out.push(currentMessages().moreSeriesSummary(series.length - max));
  return out.join(' ');
}

/**
 * Total and largest share of a part-of-whole series:
 * "Total 8,900 across 5 slices. Largest: Chrome, 58% (5,200)."
 */
export function shareSummary(s: ResolvedSeries, f: Formatter, noun: string, nameOf: (p: SeriesPoint) => string = (p) => p.label ?? plainX(p.x)): string {
  const pts = shownPoints(s);
  const m = currentMessages();
  if (!pts.length) return m.shareNone(noun);
  const total = pts.reduce((a, p) => a + Math.max(0, p.y as number), 0);
  const sorted = [...pts].sort((a, b) => (b.y as number) - (a.y as number));
  const top = sorted[0];
  const small = sorted[sorted.length - 1];
  const three = sorted.length > 2;
  return m.shareSummary({
    total: valueText(s, total, f),
    count: f.number(pts.length),
    n: pts.length,
    noun,
    largest: nameOf(top),
    largestShare: percentText(top.y as number, total, f),
    largestValue: valueText(s, top.y, f, top.index),
    smallest: three ? nameOf(small) : undefined,
    smallestShare: three ? percentText(small.y as number, total, f) : undefined,
  });
}

/** Pearson correlation of paired values (NaN with fewer than 3 pairs or no spread). */
export function correlation(xs: number[], ys: number[]): number {
  const n = Math.min(xs.length, ys.length);
  if (n < 3) return NaN;
  let mx = 0;
  let my = 0;
  for (let i = 0; i < n; i++) {
    mx += xs[i] / n;
    my += ys[i] / n;
  }
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  for (let i = 0; i < n; i++) {
    const dx = xs[i] - mx;
    const dy = ys[i] - my;
    sxy += dx * dy;
    sxx += dx * dx;
    syy += dy * dy;
  }
  return sxx > 0 && syy > 0 ? sxy / Math.sqrt(sxx * syy) : NaN;
}

/** "strong positive correlation (r = 0.84)". */
export function correlationText(r: number, f: Formatter): string {
  const m = currentMessages();
  if (!Number.isFinite(r)) return m.correlation({ strength: 'none', sign: '', r: '' });
  const a = Math.abs(r);
  const strength = a > 0.7 ? 'strong' : a > 0.4 ? 'moderate' : a > 0.2 ? 'weak' : 'none';
  return m.correlation({ strength, sign: a > 0.2 ? (r > 0 ? 'positive' : 'negative') : '', r: f.number(r, '.2f') });
}

/**
 * The generic announcement used when a series type has no `describeItem`:
 * "{series}, {category}, {value}".
 */
export function genericItemText(s: ResolvedSeries, p: SeriesPoint, f: Formatter, ctx?: DescribeContext, formatted?: string): string {
  const parts = [s.label];
  if (p.label && p.label !== s.label) parts.push(p.label);
  else if (p.x !== undefined && p.x !== null && p.x !== '') parts.push(xText(s, p.x, ctx));
  parts.push(formatted ?? valueText(s, p.y, f, p.index));
  return parts.filter(Boolean).join(', ');
}

/* ---------------------------------------------------------------- hierarchies (sunburst, treemap) */

/** Total of the top-level (depth 1) nodes of a hierarchy series. */
const hierarchyTotal = (s: ResolvedSeries) =>
  s.points.filter((p) => !p.key.includes(' / ') && !p.datum?.__hidden).reduce((a, p) => a + Math.max(0, p.y ?? 0), 0);

/** "Tech / Cloud: 42, 12% of total, 35% of Tech" (groups add their child count). */
export function hierarchyItemText(s: ResolvedSeries, p: SeriesPoint, f: Formatter): string {
  const path = String(p.key);
  const total = hierarchyTotal(s);
  const parts = path.split(' / ');
  const parentKey = parts.slice(0, -1).join(' / ');
  const parent = parentKey ? s.points.find((q) => q.key === parentKey) : undefined;
  const children = s.points.filter((q) => q.key.startsWith(`${path} / `) && !q.key.slice(path.length + 3).includes(' / ')).length;
  const withParent = !!(parent && parent.y);
  return currentMessages().hierarchyItem({
    path,
    value: valueText(s, p.y, f, p.index),
    share: percentText(p.y ?? 0, total, f),
    parent: withParent ? parts[parts.length - 2] : undefined,
    parentShare: withParent ? percentText(p.y ?? 0, parent!.y!, f) : undefined,
    children,
  });
}

/** Total, top-level groups and the largest one. */
export function hierarchySummary(s: ResolvedSeries, f: Formatter): string {
  const top = s.points.filter((p) => !p.key.includes(' / ') && !p.datum?.__hidden);
  // Items that are some other item's parent (one pass, so large hierarchies stay fast).
  const parents = new Set<string>();
  for (const q of s.points) {
    const cut = q.key.lastIndexOf(' / ');
    if (cut >= 0) parents.add(q.key.slice(0, cut));
  }
  const leaves = s.points.filter((p) => !parents.has(p.key));
  const m = currentMessages();
  if (!top.length) return m.hierarchyEmpty;
  const total = hierarchyTotal(s);
  const big = top.reduce((a, p) => ((p.y ?? 0) > (a.y ?? 0) ? p : a));
  return m.hierarchySummary({ total: valueText(s, total, f), groups: top.length, items: leaves.length, largest: big.label ?? big.key, largestShare: percentText(big.y ?? 0, total, f) });
}
