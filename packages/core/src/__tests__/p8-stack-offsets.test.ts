import { describe, expect, it } from 'vitest';
import { stack, stackOffsetExpand, stackOffsetSilhouette, stackOffsetWiggle } from 'd3-shape';
import type { GpuDevice } from '@rsc-gl/gpu';
import { buildScene } from '../chart/scene';
import { getFormatter } from '../format/format';
import { areaSeries, lineSeries } from '../series/line';
import { stackLayers } from '../series/normalize';
import type { LayoutContext, ResolvedSeries, SeriesDefinition, SeriesPoint } from '../series/types';
import { renderToSVGString } from '../svg/ssr';
import { getTheme } from '../theme/theme';
import type { ChartOptions } from '../types';

const f = getFormatter('en-US');
const theme = getTheme('light');

/** Layers of `values[i][j]` (layer i at x = j) as resolved series. */
function layers(values: number[][]): ResolvedSeries[] {
  return values.map((row, i) => ({
    id: `s${i}`,
    type: 'area',
    label: `S${i}`,
    index: i,
    color: [0, 0, 0, 1],
    colorCss: '#000',
    options: { type: 'area' },
    points: row.map((y, j): SeriesPoint => ({ key: `${i}:${j}`, index: j, x: j, y })),
    hidden: false,
    xAxisId: 'x',
    yAxisId: 'y',
    stack: 'a',
    legendShape: 'area',
  }));
}

const VALUES = [
  [3, 5, 2, 8, 4],
  [1, 2, 6, 3, 2],
  [4, 1, 3, 2, 7],
];

/** d3-shape's stack with an offset, as [layer][x] = [y0, y1]. */
function d3Stack(values: number[][], offset: typeof stackOffsetWiggle): [number, number][][] {
  const rows = values[0].map((_, j) => Object.fromEntries(values.map((r, i) => [`k${i}`, r[j]])));
  return stack<Record<string, number>>()
    .keys(values.map((_, i) => `k${i}`))
    .offset(offset)(rows)
    .map((layer) => layer.map((p) => [p[0], p[1]] as [number, number]));
}

describe('stack offsets', () => {
  it('silhouette centres each x on zero and matches d3', () => {
    const s = layers(VALUES);
    stackLayers(s, 'silhouette');
    const ref = d3Stack(VALUES, stackOffsetSilhouette);
    s.forEach((layer, i) => layer.points.forEach((p, j) => expect([p.y0, p.y1]).toEqual(ref[i][j])));
    for (let j = 0; j < 5; j++) expect(s[0].points[j].y0! + s[2].points[j].y1!).toBeCloseTo(0, 12);
  });

  it('expand sums every x to 1 and matches d3', () => {
    const s = layers(VALUES);
    stackLayers(s, 'expand');
    const ref = d3Stack(VALUES, stackOffsetExpand);
    s.forEach((layer, i) => layer.points.forEach((p, j) => {
      expect(p.y0).toBeCloseTo(ref[i][j][0], 12);
      expect(p.y1).toBeCloseTo(ref[i][j][1], 12);
    }));
    for (let j = 0; j < 5; j++) expect(s[2].points[j].y1).toBeCloseTo(1, 12);
  });

  it('wiggle matches d3 up to a constant shift that centres the stream', () => {
    const s = layers(VALUES);
    stackLayers(s, 'wiggle');
    const ref = d3Stack(VALUES, stackOffsetWiggle);
    const shift = s[0].points[0].y0! - ref[0][0][0];
    s.forEach((layer, i) => layer.points.forEach((p, j) => {
      expect(p.y0! - shift).toBeCloseTo(ref[i][j][0], 10);
      expect(p.y1! - shift).toBeCloseTo(ref[i][j][1], 10);
    }));
    // Centred: the stream's middle averages zero.
    let mid = 0;
    for (let j = 0; j < 5; j++) mid += (s[0].points[j].y0! + s[2].points[j].y1!) / 2;
    expect(mid / 5).toBeCloseTo(0, 10);
  });

  it('keeps raw values and aligns layers by x (missing and negative values count as zero)', () => {
    const s = layers([
      [2, -1, 3],
      [1, 1, 1],
    ]);
    // The second layer misses x = 0 and lists x out of order.
    s[1].points = [
      { key: 'b2', index: 0, x: 2, y: 1 },
      { key: 'b1', index: 1, x: 1, y: null },
    ];
    stackLayers(s, 'silhouette');
    expect(s[0].points.map((p) => p.y)).toEqual([2, -1, 3]);
    // x = 1: both layers count 0.
    expect([s[0].points[1].y0, s[0].points[1].y1]).toEqual([0, 0]);
    // x = 2: 3 + 1 centred: -2 .. 1 .. 2.
    expect([s[0].points[2].y0, s[0].points[2].y1, s[1].points[0].y0, s[1].points[0].y1]).toEqual([-2, 1, 1, 2]);
  });
});

const streamOptions = (offset: 'zero' | 'wiggle' | 'silhouette' | 'expand', type: 'area' | 'line' = 'area'): ChartOptions => ({
  animation: false,
  data: [0, 1, 2, 3, 4].flatMap((x) => VALUES.map((r, i) => ({ x, value: r[x], group: `G${i}` }))),
  series: [{ type, dimension: 'x', metric: 'value', groupBy: 'group', stack: 'a', stackOffset: offset, ...(type === 'line' ? { area: true } : {}) } as never],
});

function scene(options: ChartOptions, defs: SeriesDefinition<any>[]) {
  const sc = buildScene({ options, defs: new Map(defs.map((d) => [d.type, d])), width: 600, height: 360, theme, formatter: f, measure: (t) => t.length * 6, hidden: new Set() });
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
  return { sc, ctx };
}

describe('streamgraph charts', () => {
  it('stack the area series with the offset and widen the axis to the stream', () => {
    const { sc, ctx } = scene(streamOptions('silhouette'), [areaSeries]);
    const s = sc.byType.get('area')!;
    expect(s).toHaveLength(3);
    // Silhouette: the stack spans -total / 2 .. total / 2 at every x.
    expect(s[0].points[0].y0).toBe(-4);
    expect(s[2].points[0].y1).toBe(4);
    const d = ctx.yAxis()!.scale.domain().map(Number);
    expect(d[0]).toBeLessThanOrEqual(-6.5);
    expect(d[1]).toBeGreaterThanOrEqual(6.5);
  });

  it('line series with area take the offset too', () => {
    const { sc } = scene(streamOptions('expand', 'line'), [lineSeries]);
    const s = sc.byType.get('line')!;
    expect(s[2].points[3].y1).toBeCloseTo(1, 12);
  });

  it('tooltips show the raw value, not the stacked position', () => {
    const { sc, ctx } = scene(streamOptions('wiggle'), [areaSeries]);
    const r = areaSeries.createRenderer({} as GpuDevice);
    r.layout(sc.byType.get('area')!, ctx);
    const items = r.itemsAtIndex!(3, 3, ctx);
    expect(items.map((i) => i.value)).toEqual([8, 3, 2]);
    expect(items.map((i) => i.formattedValue)).toEqual(['8', '3', '2']);
    // Item tooltips (formatValue) and screen reader text read the raw value as well.
    const p = sc.byType.get('area')![0].points[3];
    expect(areaSeries.formatValue!(sc.byType.get('area')![0], p, f)).toBe('8');
    expect(areaSeries.describeItem!(sc.byType.get('area')![0], p, f)).toContain(': 8');
  });

  it('renders a streamgraph to SVG', () => {
    for (const offset of ['wiggle', 'silhouette', 'expand', 'zero'] as const) {
      const svg = renderToSVGString(streamOptions(offset), { series: [areaSeries], width: 600, height: 360 });
      expect(svg).not.toMatch(/NaN|undefined|Infinity/);
      // One closed area path per layer.
      expect((svg.match(/<path [^>]*Z"/g) ?? []).length).toBeGreaterThanOrEqual(3);
    }
  });

  it("'zero' (default) keeps the plain stack", () => {
    const { sc } = scene(streamOptions('zero'), [areaSeries]);
    const s = sc.byType.get('area')!;
    expect([s[0].points[0].y0, s[0].points[0].y1, s[2].points[0].y1]).toEqual([0, 3, 8]);
  });
});
