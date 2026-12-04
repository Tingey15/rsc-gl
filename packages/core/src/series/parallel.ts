import type { GpuDevice } from '@rsc-gl/gpu';
import { scaleLinear } from 'd3-scale';
import type { Formatter, NumberFormat } from '../format/format';
import type { MeshItem } from '../marks/mesh-mark';
import { withAlpha } from '../theme/colors';
import type { BaseSeriesOptions, Datum } from '../types';
import { correlation, correlationText, listText, plural } from '../a11y/describe';
import { currentMessages } from '../i18n/messages';
import { strokeTriangles, concatTriangles } from './contour';
import { GeomRenderer, type GeomHit, type GeomOutput } from './geom-renderer';
import { gradientLegendEntry, sequentialRamp, type SequentialColorOptions } from './hexbin';
import { toNumber, toResolvedSeries, type NormalizedGroup } from './normalize';
import type { HitResult, LayoutContext, LegendEntry, ResolvedSeries, SeriesDefinition, SeriesPoint } from './types';

/** One axis of a parallel coordinates chart. */
export interface ParallelDimension {
  /** Row field. */
  field: string;
  /** Axis title. Default: the field. */
  label?: string;
  /** 'linear' for numbers, 'point' for categories (evenly spaced). Default: from the values. */
  type?: 'linear' | 'point';
  /** Fixed ends of a linear axis. */
  min?: number;
  max?: number;
  /** Puts the largest value at the bottom. */
  reverse?: boolean;
  /** Category order of a point axis (default: order of appearance). */
  categories?: string[];
  /** Tick label format of a linear axis. */
  numberFormat?: NumberFormat;
}

/**
 * Parallel coordinates: one vertical axis per dimension, each with its own scale, and every row
 * drawn as a line through its values on each axis. Shows how many variables relate at once.
 */
export interface ParallelSeriesOptions extends BaseSeriesOptions, SequentialColorOptions {
  type: 'parallel';
  data?: ReadonlyArray<Datum>;
  /** The axes, left to right: field names or {@link ParallelDimension}s. Default: every field of the first row except `colorBy` and `labelField`. */
  dimensions?: ReadonlyArray<string | ParallelDimension>;
  /**
   * Field that colors the lines: numbers along `colorScheme` (with a gradient legend), text as one
   * series per category (with a legend entry each, which hides and shows them).
   */
  colorBy?: string;
  /** Field naming each row in tooltips. */
  labelField?: string;
  /** Line width in px. Default 1.5. */
  lineWidth?: number;
  /** Line opacity. Default 0.55. */
  lineOpacity?: number;
  /** Straight segments (default) or smooth curves between axes. */
  curve?: 'linear' | 'smooth';
  /** Round linear axes to nice numbers. Default true. */
  nice?: boolean;
}

/** A resolved axis: positions run 0 (bottom) to 1 (top). */
export interface ParallelScale {
  field: string;
  label: string;
  type: 'linear' | 'point';
  /** [min, max] of a linear axis, or the categories of a point axis. */
  domain: [number, number] | string[];
  /** Position (0 bottom, 1 top) of a value, or null for a missing / unknown one. */
  position(v: unknown): number | null;
  ticks: { value: number | string; t: number }[];
  numberFormat?: NumberFormat;
}

const dimOf = (d: string | ParallelDimension): ParallelDimension => (typeof d === 'string' ? { field: d } : d);

/** Builds one scale per dimension from the rows. */
export function parallelScales(rows: ReadonlyArray<Datum>, dims: ReadonlyArray<string | ParallelDimension>, nice = true): ParallelScale[] {
  return dims.map((raw) => {
    const d = dimOf(raw);
    const values = rows.map((r) => r[d.field]).filter((v) => v !== null && v !== undefined && v !== '');
    const numeric = d.type ? d.type === 'linear' : values.length > 0 && values.every((v) => typeof v === 'number' || v instanceof Date);
    const label = d.label ?? d.field;
    if (!numeric) {
      const cats = d.categories ? [...d.categories] : [...new Set(values.map(String))];
      if (d.reverse) cats.reverse();
      const n = cats.length || 1;
      const index = new Map(cats.map((c, i) => [c, i]));
      const t = (i: number) => (i + 0.5) / n;
      return {
        field: d.field,
        label,
        type: 'point' as const,
        domain: cats,
        position: (v: unknown) => {
          const i = index.get(String(v));
          return i === undefined ? null : t(i);
        },
        ticks: cats.map((c, i) => ({ value: c, t: t(i) })),
      };
    }
    let lo = Infinity;
    let hi = -Infinity;
    for (const v of values) {
      const n = toNumber(v);
      if (n === null) continue;
      if (n < lo) lo = n;
      if (n > hi) hi = n;
    }
    if (!(lo <= hi)) [lo, hi] = [0, 1];
    if (lo === hi) [lo, hi] = [lo - 1, hi + 1];
    const sc = scaleLinear().domain([d.min ?? lo, d.max ?? hi]);
    if (nice && d.min === undefined && d.max === undefined) sc.nice(5);
    const [a, b] = sc.domain() as [number, number];
    const pos = (n: number) => {
      const t = b === a ? 0.5 : (n - a) / (b - a);
      return d.reverse ? 1 - t : t;
    };
    return {
      field: d.field,
      label,
      type: 'linear' as const,
      domain: [a, b] as [number, number],
      position: (v: unknown) => {
        const n = toNumber(v);
        return n === null ? null : pos(n);
      },
      ticks: (sc.ticks(5) as number[]).map((v) => ({ value: v, t: pos(v) })),
      numberFormat: d.numberFormat,
    };
  });
}

interface ParallelShared {
  scales: ParallelScale[];
  /** Numeric color ramp values (one per row of each series), when `colorBy` is numeric. */
  numericColor: boolean;
}
type PSeries = ResolvedSeries<ParallelSeriesOptions> & { parallel?: ParallelShared };

/** Axis geometry for a plot: x of each axis, and the vertical span. */
function frame(plot: { x: number; y: number; width: number; height: number }, n: number) {
  const top = plot.y + 26;
  const bottom = plot.y + plot.height - 8;
  const x0 = plot.x + 44;
  const x1 = plot.x + plot.width - 16;
  const xs = Array.from({ length: n }, (_, i) => (n === 1 ? (x0 + x1) / 2 : x0 + ((x1 - x0) * i) / (n - 1)));
  return { xs, top, bottom, step: n > 1 ? (x1 - x0) / (n - 1) : x1 - x0 };
}

const rowName = (s: ResolvedSeries<ParallelSeriesOptions>, p: SeriesPoint) => p.label ?? currentMessages().rowName(String(p.index + 1));

function valueOf(sc: ParallelScale, v: unknown, f: Formatter): string {
  if (v === null || v === undefined || v === '') return '–';
  if (sc.type === 'point') return String(v);
  const n = toNumber(v);
  return n === null ? String(v) : f.number(n, sc.numberFormat ?? ',.4~r');
}

class ParallelRenderer extends GeomRenderer {
  private scales: ParallelScale[] = [];
  private paths: { s: PSeries; p: SeriesPoint; pts: number[] }[] = [];

  override layout(all: PSeries[], ctx: LayoutContext): void {
    // Axes come from every series (hidden ones too), so hiding a category keeps the axes still.
    this.scales = all.find((s) => s.parallel)?.parallel?.scales ?? [];
    super.layout(all, ctx);
  }

  protected build(series: PSeries[], ctx: LayoutContext): GeomOutput {
    const meshes: MeshItem[] = [];
    const hits: GeomHit[] = [];
    this.paths = [];
    const scales = this.scales;
    if (!scales.length) return { meshes, hits };
    const fr = frame(ctx.plot, scales.length);
    const span = fr.bottom - fr.top;
    for (const s of series) {
      const o = s.options;
      const lw = o.lineWidth ?? 1.5;
      const alpha = o.lineOpacity ?? 0.55;
      const ramp = s.parallel?.numericColor ? sequentialRamp(o, Float64Array.from(s.points, (p) => p.y ?? NaN)) : null;
      for (const p of s.points) {
        const row = p.datum ?? {};
        // Runs of defined values; a missing value breaks the line.
        const runs: number[][] = [];
        let cur: number[] = [];
        scales.forEach((sc, i) => {
          const t = sc.position(row[sc.field]);
          if (t === null) {
            if (cur.length) runs.push(cur);
            cur = [];
            return;
          }
          const x = fr.xs[i];
          const y = fr.bottom - t * span;
          if (cur.length && o.curve === 'smooth') {
            const px = cur[cur.length - 2];
            const py = cur[cur.length - 1];
            const h = (x - px) / 2;
            for (let k = 1; k < 8; k++) {
              const u = k / 8;
              const a = (1 - u) ** 3;
              const b = 3 * (1 - u) ** 2 * u;
              const c = 3 * (1 - u) * u * u;
              const d = u ** 3;
              cur.push(a * px + b * (px + h) + c * (x - h) + d * x, a * py + b * py + c * y + d * y);
            }
          }
          cur.push(x, y);
        });
        if (cur.length) runs.push(cur);
        const lines = runs.filter((r) => r.length >= 4);
        if (!lines.length) continue;
        const color = ramp && p.y !== null && Number.isFinite(p.y) ? ramp.color(p.y) : s.color;
        const tri = concatTriangles(lines.map((r) => strokeTriangles(r, lw)));
        // Entrance: lines fan out from the first axis.
        const enter = concatTriangles(lines.map((r) => strokeTriangles(r.map((v, i) => (i % 2 === 0 ? fr.xs[0] : v)), lw)));
        const key = `${s.id}|${p.key}`;
        meshes.push({ key, seriesIndex: s.index, dataIndex: p.index, triangles: tri, color: withAlpha(color, alpha * color[3]), enter });
        const first = lines[0];
        hits.push({ kind: 'anchor', key, series: s, dataIndex: p.index, anchor: { x: first[0], y: first[1] } });
        for (const r of lines) this.paths.push({ s, p, pts: r });
      }
    }
    return { meshes, hits };
  }

  /** Nearest line within a few px of the pointer. */
  override hitTest(x: number, y: number): HitResult | null {
    let best: HitResult | null = null;
    let bestD = 6;
    for (const { s, p, pts } of this.paths) {
      if (s.options.excludeFromInteraction) continue;
      for (let i = 0; i + 3 < pts.length; i += 2) {
        const ax = pts[i];
        const ay = pts[i + 1];
        const bx = pts[i + 2];
        const by = pts[i + 3];
        if (x < Math.min(ax, bx) - bestD || x > Math.max(ax, bx) + bestD) continue;
        const dx = bx - ax;
        const dy = by - ay;
        const l2 = dx * dx + dy * dy;
        const t = l2 > 0 ? Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / l2)) : 0;
        const d = Math.hypot(x - (ax + dx * t), y - (ay + dy * t));
        if (d < bestD) {
          bestD = d;
          best = { series: s, dataIndex: p.index, anchor: { x, y: ay + dy * t }, distance: d };
        }
      }
    }
    return best;
  }

  override drawOverlay(g: CanvasRenderingContext2D, ctx: LayoutContext, now: number): void {
    const scales = this.scales;
    if (scales.length) {
      const th = ctx.theme;
      const fr = frame(ctx.plot, scales.length);
      g.save();
      g.lineWidth = 1;
      g.strokeStyle = th.axisColor;
      g.fillStyle = th.textColor;
      scales.forEach((sc, i) => {
        const x = Math.round(fr.xs[i]) + 0.5;
        g.beginPath();
        g.moveTo(x, fr.top);
        g.lineTo(x, fr.bottom);
        g.stroke();
        g.font = `${th.fontSize - 1}px ${th.fontFamily}`;
        g.textAlign = 'right';
        g.textBaseline = 'middle';
        // Fewer category labels when they would collide.
        const room = (fr.bottom - fr.top) / Math.max(1, sc.ticks.length);
        const every = room < th.fontSize ? Math.ceil(th.fontSize / Math.max(1, room)) : 1;
        sc.ticks.forEach((tk, k) => {
          const y = fr.bottom - tk.t * (fr.bottom - fr.top);
          g.beginPath();
          g.moveTo(x - 4, y);
          g.lineTo(x, y);
          g.stroke();
          if (k % every) return;
          const text = typeof tk.value === 'number' ? ctx.formatter.number(tk.value, sc.numberFormat) : tk.value;
          g.fillStyle = th.mutedTextColor;
          g.fillText(text, x - 6, y);
        });
        g.font = `600 ${th.fontSize}px ${th.fontFamily}`;
        g.fillStyle = th.textColor;
        g.textAlign = i === 0 && scales.length > 1 ? 'left' : i === scales.length - 1 && scales.length > 1 ? 'right' : 'center';
        g.textBaseline = 'middle';
        const tx = g.textAlign === 'left' ? x - 40 : g.textAlign === 'right' ? x + 12 : x;
        g.fillText(sc.label, tx, ctx.plot.y + 10);
      });
      g.restore();
    }
    super.drawOverlay(g, ctx, now);
  }
}

export const parallelSeries: SeriesDefinition<ParallelSeriesOptions> = {
  type: 'parallel',
  coordinates: 'polar',
  normalize(o, ctx) {
    const rows = ((Array.isArray(o.data) ? o.data : ctx.data) ?? []) as ReadonlyArray<Datum>;
    const skip = new Set([o.colorBy, o.labelField].filter(Boolean) as string[]);
    const dims = o.dimensions ?? Object.keys(rows[0] ?? {}).filter((k) => !skip.has(k) && k !== 'id');
    const scales = parallelScales(rows, dims, o.nice !== false);
    const cb = o.colorBy;
    const numericColor = !!cb && rows.some((r) => typeof r[cb] === 'number') && rows.every((r) => r[cb] === null || r[cb] === undefined || typeof r[cb] === 'number');
    const point = (r: Datum, i: number): SeriesPoint => ({
      key: String(r.id ?? r.key ?? (o.labelField ? r[o.labelField] : undefined) ?? i),
      index: i,
      x: o.labelField ? String(r[o.labelField] ?? i) : i,
      y: numericColor ? toNumber(r[cb!]) : null,
      label: o.labelField ? String(r[o.labelField] ?? '') : undefined,
      datum: r,
    });
    const base = o.id ?? `parallel-${ctx.nextIndex()}`;
    let groups: NormalizedGroup[];
    if (cb && !numericColor) {
      const by = new Map<string, Datum[]>();
      for (const r of rows) {
        const k = String(r[cb] ?? '');
        const l = by.get(k);
        if (l) l.push(r);
        else by.set(k, [r]);
      }
      groups = [...by.entries()].map(([k, list]) => ({ id: k, label: k, points: dedupe(list.map(point)) }));
    } else groups = [{ id: base, label: o.label ?? 'Rows', points: dedupe(rows.map(point)) }];
    const series = toResolvedSeries(o, groups, ctx, 'line') as PSeries[];
    const shared: ParallelShared = { scales, numericColor };
    for (const s of series) s.parallel = shared;
    return series;
  },
  legendEntries(series, f): LegendEntry[] {
    return (series as PSeries[]).map((s) =>
      s.parallel?.numericColor
        ? { ...gradientLegendEntry(s, sequentialRamp(s.options, Float64Array.from(s.points, (p) => p.y ?? NaN)), f), label: s.options.label ?? s.options.colorBy ?? s.label }
        : { id: s.id, label: s.label, color: s.colorCss, shape: 'line' as const, seriesIndex: s.index },
    );
  },
  formatValue(s, p, f) {
    const scales = (s as PSeries).parallel?.scales ?? [];
    const row = p.datum ?? {};
    const name = p.label ? `${p.label}: ` : '';
    return name + scales.map((sc) => `${sc.label} ${valueOf(sc, row[sc.field], f)}`).join(' · ');
  },
  describeItem(s, p, f) {
    const scales = (s as PSeries).parallel?.scales ?? [];
    const row = p.datum ?? {};
    return `${rowName(s, p)}: ${scales.map((sc) => `${sc.label} ${valueOf(sc, row[sc.field], f)}`).join(', ')}`;
  },
  summarize: (series, f) => {
    const all = series as PSeries[];
    const scales = all[0]?.parallel?.scales ?? [];
    const rows = all.flatMap((s) => s.points.map((p) => p.datum ?? {}));
    // The strongest relation between neighboring numeric axes.
    let best: { a: string; b: string; r: number } | null = null;
    for (let i = 0; i + 1 < scales.length; i++) {
      const A = scales[i];
      const B = scales[i + 1];
      if (A.type !== 'linear' || B.type !== 'linear') continue;
      const xs: number[] = [];
      const ys: number[] = [];
      for (const r of rows) {
        const a = toNumber(r[A.field]);
        const b = toNumber(r[B.field]);
        if (a !== null && b !== null) {
          xs.push(a);
          ys.push(b);
        }
      }
      if (xs.length < 3) continue;
      const r = correlation(xs, ys);
      if (Number.isFinite(r) && (!best || Math.abs(r) > Math.abs(best.r))) best = { a: A.label, b: B.label, r };
    }
    return currentMessages().parallelSummary({
      rows: plural(rows.length, 'row'),
      groups: all.length > 1 ? { count: plural(all.length, 'group'), names: listText(all.slice(0, 6).map((s) => s.label)) } : undefined,
      axes: plural(scales.length, 'axis', undefined, 'axes'),
      axisNames: listText(scales.map((s) => s.label)),
      relation: best ? { a: best.a, b: best.b, correlation: correlationText(best.r, f) } : undefined,
    });
  },
  createRenderer: (d: GpuDevice) => new ParallelRenderer(d),
};

function dedupe(points: SeriesPoint[]): SeriesPoint[] {
  const seen = new Map<string, number>();
  points.forEach((p, i) => {
    p.index = i;
    const n = seen.get(p.key) ?? 0;
    if (n > 0) p.key = `${p.key}#${n}`;
    seen.set(p.key, n + 1);
  });
  return points;
}

