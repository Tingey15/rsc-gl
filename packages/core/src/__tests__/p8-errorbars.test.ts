import { describe, expect, it } from 'vitest';
import type { GpuDevice } from '@rsc-gl/gpu';
import { buildScene } from '../chart/scene';
import { getFormatter } from '../format/format';
import type { MarkItem } from '../marks/instance-mark';
import type { RectAttrs } from '../marks/rect-mark';
import { barSeries } from '../series/bar';
import { errorBounds, errorExportCells, errorExportColumns, errorStyle, pushErrorBar, withErrorText } from '../series/error-bars';
import { lineSeries } from '../series/line';
import { scatterSeries } from '../series/scatter';
import type { LayoutContext, SeriesDefinition, SeriesRenderer } from '../series/types';
import type { FrameState } from '../marks/instance-mark';
import { renderToSVGString } from '../svg/ssr';
import { getTheme } from '../theme/theme';
import type { ChartOptions, SeriesOptions } from '../types';

const f = getFormatter('en-US');
const theme = getTheme('light');

const rows = [
  { cat: 'A', value: 10, err: 2, lo: 7, hi: 12 },
  { cat: 'B', value: 20, err: 3, lo: 15, hi: 26 },
  { cat: 'C', value: 15, err: 1, lo: 14, hi: 18 },
];

function chart(options: ChartOptions, defs: SeriesDefinition<any>[]) {
  const sc = buildScene({ options, defs: new Map(defs.map((d) => [d.type, d])), width: 600, height: 360, theme, formatter: f, measure: (t) => t.length * 6, hidden: new Set(options.hiddenSeries ?? []) });
  const cart = sc.cartesian!;
  const ctx: LayoutContext = {
    now: 0,
    transition: { duration: 0, easing: 'linear', stagger: 0 },
    firstRender: false,
    enterAnimation: false,
    headless: true,
    theme,
    scheme: 'light',
    formatter: f,
    plot: sc.plot,
    width: 600,
    height: 360,
    dpr: 1,
    xAxis: (id) => cart.xAxes.find((a) => a.id === (id ?? 'x')) ?? cart.xAxes[0],
    yAxis: (id) => cart.yAxes.find((a) => a.id === (id ?? 'y')) ?? cart.yAxes[0],
  };
  const renderers = new Map<string, SeriesRenderer>();
  for (const [type, list] of sc.byType) {
    const r = defs.find((d) => d.type === type)!.createRenderer({} as GpuDevice);
    r.layout(list, ctx);
    renderers.set(type, r);
  }
  return { sc, ctx, renderers };
}

const frame: FrameState = { now: 1e9, width: 600, height: 360, dpr: 1, highlight: [0, 0, 1, 0], exporting: true };

describe('error bounds', () => {
  it('reads every input shape', () => {
    expect(errorBounds(2, 10, 0)).toEqual([8, 12]);
    expect(errorBounds(-2, 10, 0)).toEqual([8, 12]);
    expect(errorBounds('err', 10, 0, { err: 3 })).toEqual([7, 13]);
    expect(errorBounds([1, [4, 9], null], 5, 0)).toEqual([4, 6]);
    expect(errorBounds([1, [9, 4], null], 5, 1)).toEqual([4, 9]);
    expect(errorBounds([1, [4, 9], null], 5, 2)).toBeNull();
    expect(errorBounds([1], 5, 7)).toBeNull();
    expect(errorBounds({ low: 'lo', high: 'hi' }, 10, 0, { lo: 7, hi: 12 })).toEqual([7, 12]);
    // A missing bound falls back to the value (one-sided interval).
    expect(errorBounds({ low: 'lo', high: 'hi' }, 10, 0, { hi: 12 })).toEqual([10, 12]);
    expect(errorBounds({ low: 'lo', high: 'hi' }, 10, 0, {})).toBeNull();
    // No value: a ± error has nothing to centre on.
    expect(errorBounds(2, null, 0)).toBeNull();
    expect(errorBounds(undefined, 10, 0)).toBeNull();
  });

  it('formats symmetric errors as ± and bounds as a range', () => {
    const n = (v: number) => f.number(v);
    expect(withErrorText('10', 10, [8, 12], n)).toBe('10 ± 2');
    expect(withErrorText('10', 10, [7, 12], n)).toBe('10 (7 – 12)');
    expect(withErrorText('10', 10, null, n)).toBe('10');
  });

  it('builds a whisker and two caps of the style widths', () => {
    const items: MarkItem<RectAttrs>[] = [];
    const st = errorStyle({ capWidth: 10, lineWidth: 2, color: '#ff0000', opacity: 0.5 }, '#000', 'light');
    pushErrorBar(items, 'k', 0, 0, true, 100, 50, 150, 100, st, false);
    expect(items.map((i) => i.key)).toEqual(['k|s', 'k|a', 'k|b']);
    const [stem, a, b] = items.map((i) => i.value);
    expect(stem).toMatchObject({ x: 99, y: 49, width: 2, height: 102 });
    expect(a).toMatchObject({ x: 95, y: 49, width: 10, height: 2 });
    expect(b).toMatchObject({ x: 95, y: 149, width: 10, height: 2 });
    expect(stem.color[3]).toBeCloseTo(0.5, 6);
    // Horizontal: the whisker runs along x.
    const h: MarkItem<RectAttrs>[] = [];
    pushErrorBar(h, 'h', 0, 0, false, 40, 10, 30, 20, { ...st, cap: 0 }, false);
    expect(h).toHaveLength(1);
    expect(h[0].value).toMatchObject({ x: 9, y: 39, width: 22, height: 2 });
  });
});

const barOpts = (extra: Record<string, unknown>): ChartOptions => ({ animation: false, series: [{ type: 'bar', id: 'b', label: 'Sales', data: rows, dimension: 'cat', metric: 'value', ...extra } as SeriesOptions] });

describe('bar error bars', () => {
  it('draw whiskers over the bars and widen the value axis', () => {
    const { ctx, renderers } = chart(barOpts({ errorY: { low: 'lo', high: 'hi' } }), [barSeries]);
    const nodes = renderers.get('bar')!.svgNodes!(frame, ctx);
    // 3 bars + 3 x (whisker + 2 caps).
    expect(nodes).toHaveLength(12);
    const y = ctx.yAxis()!.scale;
    expect(Math.max(...y.domain().map(Number))).toBeGreaterThanOrEqual(26);
    // The whisker of B spans 15..26.
    const r = renderers.get('bar')!;
    expect(r.toSvg!(1e9)).not.toMatch(/NaN/);
    const svg = renderToSVGString(barOpts({ errorY: 'err' }), { series: [barSeries], width: 600, height: 360 });
    expect(svg).not.toMatch(/NaN|undefined|Infinity/);
    expect((svg.match(/<path d="M[^"]*"[^>]*fill="rgb\(43,43,46\)"/g) ?? []).length).toBe(9);
    // Hidden series draw none.
    const hidden = chart({ ...barOpts({ errorY: 2 }), hiddenSeries: ['b'] }, [barSeries]);
    expect(hidden.renderers.get('bar')!.svgNodes!(frame, hidden.ctx)).toHaveLength(0);
  });

  it('show the interval in tooltips, descriptions and export cells', () => {
    const { sc, ctx, renderers } = chart(barOpts({ errorY: 'err' }), [barSeries]);
    const s = sc.byType.get('bar')![0];
    const items = renderers.get('bar')!.itemsAtIndex!(1, 'B', ctx);
    expect(items[0].formattedValue).toBe('20 ± 3');
    expect(barSeries.formatValue!(s, s.points[1], f)).toBe('20 ± 3');
    expect(barSeries.describeItem!(s, s.points[1], f)).toContain('20, error ± 3');
    expect(errorExportColumns(s)).toEqual(['y']);
    expect(errorExportCells(s, s.points[1])).toEqual([17, 23]);
    const range = chart(barOpts({ errorY: { low: 'lo', high: 'hi' } }), [barSeries]);
    const rs = range.sc.byType.get('bar')![0];
    expect(barSeries.formatValue!(rs, rs.points[0], f)).toBe('10 (7 – 12)');
    expect(barSeries.describeItem!(rs, rs.points[0], f)).toContain('10, interval 7 to 12');
  });

  it('without errors keep the plain value text', () => {
    const { sc } = chart(barOpts({}), [barSeries]);
    const s = sc.byType.get('bar')![0];
    expect(barSeries.formatValue!(s, s.points[1], f)).toBe('20');
    expect(errorExportColumns(s)).toEqual([]);
  });

  it('move with stacked segments and use errorX on horizontal bars', () => {
    const stacked: ChartOptions = {
      animation: false,
      series: [
        { type: 'bar', id: 'a', data: [10, 20], stack: 's' },
        { type: 'bar', id: 'b', data: [5, 5], stack: 's', errorY: 1 },
      ],
      xAxis: [{ data: ['P', 'Q'] }],
    };
    const { ctx, renderers } = chart(stacked, [barSeries]);
    const y = ctx.yAxis()!.scale;
    const nodes = renderers.get('bar')!.svgNodes!(frame, ctx);
    // The stem of b at P spans 14..16 (its top is at 15), plus the 0.75 px half stroke.
    const stems = nodes.filter((n) => n.key.endsWith('|s'));
    expect(stems).toHaveLength(2);
    const yOf = (d: unknown) => Number(/^M[-\d.]+,([-\d.]+)/.exec(String(d))![1]);
    const bottomOf = (d: unknown) => Number(/V([-\d.]+)H/.exec(String(d))![1]);
    expect(yOf(stems[0].attrs.d)).toBeCloseTo(y.map(16) - 0.75, 1);
    expect(bottomOf(stems[0].attrs.d)).toBeCloseTo(y.map(14) + 0.75, 1);
    const horiz = chart({ animation: false, series: [{ type: 'bar', layout: 'horizontal', data: [10, 20], errorX: 2 } as SeriesOptions], yAxis: [{ data: ['P', 'Q'] }] }, [barSeries]);
    expect(horiz.renderers.get('bar')!.svgNodes!(frame, horiz.ctx)).toHaveLength(2 + 6);
    expect(Math.max(...horiz.ctx.xAxis()!.scale.domain().map(Number))).toBeGreaterThanOrEqual(22);
  });
});

describe('line error bars and bands', () => {
  const lineOpts = (extra: Record<string, unknown>): ChartOptions => ({
    animation: false,
    series: [{ type: 'line', id: 'l', label: 'Mean', data: rows.map((r, i) => ({ ...r, x: i })), dimension: 'x', metric: 'value', ...extra } as SeriesOptions],
  });

  it("draws whiskers at each point ('bars')", () => {
    const { ctx, renderers, sc } = chart(lineOpts({ errorY: 'err' }), [lineSeries]);
    const nodes = renderers.get('line')!.svgNodes!(frame, ctx);
    expect(nodes.filter((n) => /\|[sab]$/.test(n.key))).toHaveLength(9);
    const s = sc.byType.get('line')![0];
    expect(renderers.get('line')!.itemsAtIndex!(1, 1, ctx)[0].formattedValue).toBe('20 ± 3');
    expect(lineSeries.formatValue!(s, s.points[2], f)).toBe('15 ± 1');
    expect(lineSeries.describeItem!(s, s.points[2], f)).toContain('15, error ± 1');
    expect(Math.max(...ctx.yAxis()!.scale.domain().map(Number))).toBeGreaterThanOrEqual(23);
  });

  it("draws a shaded interval with errorStyle 'band'", () => {
    const { ctx, renderers } = chart(lineOpts({ errorY: { low: 'lo', high: 'hi' }, errorStyle: 'band' }), [lineSeries]);
    const svg = renderers.get('line')!.toSvg!(1e9);
    // One closed band path plus the line; no whiskers.
    expect((svg.match(/Z"/g) ?? []).length).toBe(1);
    expect(renderers.get('line')!.svgNodes!(frame, ctx).some((n) => n.key.endsWith('|s'))).toBe(false);
    const full = renderToSVGString(lineOpts({ errorY: { low: 'lo', high: 'hi' }, errorStyle: 'band' }), { series: [lineSeries], width: 600, height: 360 });
    expect(full).not.toMatch(/NaN|undefined|Infinity/);
  });
});

describe('scatter error bars', () => {
  const pts = [
    { x: 1, y: 2, ex: 0.5, ey: 1 },
    { x: 3, y: 5, ex: 0.2, ey: 0.5 },
  ];

  it('draw x and y whiskers under the points', () => {
    const { ctx, renderers, sc } = chart({ animation: false, series: [{ type: 'scatter', id: 'p', data: pts, errorX: 'ex', errorY: 'ey' } as SeriesOptions] }, [scatterSeries]);
    const nodes = renderers.get('scatter')!.svgNodes!(frame, ctx);
    // 2 points x (2 whiskers x 3 rects) first, then the 2 points.
    expect(nodes).toHaveLength(14);
    expect(nodes.slice(0, 12).every((n) => /\|[sab]$/.test(n.key))).toBe(true);
    const s = sc.byType.get('scatter')![0];
    expect(scatterSeries.formatValue!(s, s.points[0], f)).toBe('(1 ± 0.5, 2 ± 1)');
    expect(scatterSeries.describeItem!(s, s.points[0], f)).toContain('x error ± 0.5, y error ± 1');
    expect(errorExportColumns(s)).toEqual(['x', 'y']);
    expect(errorExportCells(s, s.points[0])).toEqual([0.5, 1.5, 1, 3]);
    expect(Math.min(...ctx.xAxis()!.scale.domain().map(Number))).toBeLessThanOrEqual(0.5);
  });

  it('typed-array positions take ± errors and per-item arrays', () => {
    const positions = new Float32Array([1, 2, 3, 5]);
    const { ctx, renderers } = chart({ animation: false, series: [{ type: 'scatter', positions, errorY: [1, [4, 7]] } as SeriesOptions] }, [scatterSeries]);
    const nodes = renderers.get('scatter')!.svgNodes!(frame, ctx);
    expect(nodes.filter((n) => /\|[sab]$/.test(n.key))).toHaveLength(6);
    expect(Math.max(...ctx.yAxis()!.scale.domain().map(Number))).toBeGreaterThanOrEqual(7);
    const svg = renderToSVGString({ animation: false, series: [{ type: 'scatter', positions, errorY: 1 } as SeriesOptions] }, { series: [scatterSeries], width: 400, height: 300 });
    expect(svg).not.toMatch(/NaN|undefined|Infinity/);
  });
});

describe('error bars while zooming', () => {
  it('a zoom that keeps the scatter buffer lays the whiskers out again at their pixel width', async () => {
    const { fakeGpuDevice } = await import('./p4a-harness');
    const { createScale } = await import('../scales/scales');
    const { device } = fakeGpuDevice();
    const axis = (direction: 'x' | 'y', d: [number, number], r: [number, number]) => ({
      id: direction,
      direction,
      options: {},
      scaleType: 'linear' as const,
      scale: createScale({ type: 'linear', domain: d, range: r, min: d[0], max: d[1], domainLimit: 'strict' }),
      position: direction === 'x' ? ('bottom' as const) : ('left' as const),
      format: () => '',
    });
    const positions = new Float32Array([2, 5, 6, 3]);
    const sc = buildScene({ options: { series: [{ type: 'scatter', positions, errorY: 1 } as SeriesOptions] }, defs: new Map([['scatter', scatterSeries as SeriesDefinition]]), width: 500, height: 400, theme, formatter: f, measure: (t) => t.length * 6, hidden: new Set() });
    const series = sc.byType.get('scatter')!;
    const ctxFor = (yd: [number, number]): LayoutContext => {
      const xa = axis('x', [0, 10], [0, 500]);
      const ya = axis('y', yd, [400, 0]);
      return { ...chart({ series: [] }, []).ctx, headless: false, plot: { x: 0, y: 0, width: 500, height: 400 }, xAxis: () => xa, yAxis: () => ya };
    };
    const r = scatterSeries.createRenderer(device);
    const first = ctxFor([0, 10]);
    r.layout(series, first);
    const stem = () => r.svgNodes!({ ...frame, highlight: [0, 0, 1, 0] }, first).find((n) => n.key.endsWith('p0|y|s'))!;
    const box = (d: unknown) => (/^M([-\d.]+),([-\d.]+)H([-\d.]+)V([-\d.]+)/.exec(String(d)) ?? []).slice(1).map(Number);
    let [x0, y0, x1, y1] = box(stem().attrs.d);
    expect(x1 - x0).toBeCloseTo(1.5, 6);
    expect(y0).toBeCloseTo(400 - 6 * 40 - 0.75, 6);
    expect(y1).toBeCloseTo(400 - 4 * 40 + 0.75, 6);
    // Zoom y to 2..8 (same series objects: the point buffer is kept with a view transform).
    r.layout(series, ctxFor([2, 8]));
    [x0, y0, x1, y1] = box(stem().attrs.d);
    expect(x1 - x0).toBeCloseTo(1.5, 6);
    expect(y0).toBeCloseTo(400 - ((6 - 2) / 6) * 400 - 0.75, 1);
    expect(y1).toBeCloseTo(400 - ((4 - 2) / 6) * 400 + 0.75, 1);
    // The points took the kept-buffer path (a view transform), not a rebuild.
    expect((r as unknown as { view: unknown }).view).not.toBeNull();
  });
});
