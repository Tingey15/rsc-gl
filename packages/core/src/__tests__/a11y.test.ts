import { describe, expect, it } from 'vitest';
import { correlation, correlationText, listText, percentText, seriesSummary, shareSummary, trendText } from '../a11y/describe';
import { getFormatter } from '../format/format';
import { barSeries } from '../series/bar';
import { boxplotSeries, candlestickSeries, heatmapSeries, rangeBarSeries, waterfallSeries } from '../series/cartesian-extra';
import { histogramSeries } from '../series/histogram';
import { areaSeries, lineSeries } from '../series/line';
import { mapSeries } from '../series/map';
import { morphSeries } from '../series/morph';
import { pieSeries } from '../series/pie';
import { chordSeries, radarSeries, radialBarSeries, sunburstSeries } from '../series/polar';
import { radialLineSeries } from '../series/radial-line';
import { scatterSeries } from '../series/scatter';
import { bulletSeries, funnelSeries, sankeySeries, treemapSeries, vennSeries } from '../series/standalone';
import { waffleSeries } from '../series/waffle';
import type { DescribeContext, NormalizeContext, ResolvedSeries, SeriesDefinition } from '../series/types';

const f = getFormatter('en-US');

function resolve<O>(def: SeriesDefinition<any>, options: O, axis?: { x?: unknown[]; y?: unknown[] }): ResolvedSeries[] {
  let color = 0;
  let index = 0;
  const ctx: NormalizeContext = {
    axisData: (dir) => (dir === 'x' ? axis?.x : axis?.y) as never,
    nextColor: () => ['#3b6fe0', '#e8743b', '#19a979', '#945ecf'][color++ % 4],
    scheme: 'light',
    nextIndex: () => index++,
    isHidden: () => false,
  };
  const list = def.normalize(options as never, ctx);
  def.process?.(list as never);
  return list;
}

const say = (def: SeriesDefinition<any>, s: ResolvedSeries, i: number, ctx?: DescribeContext) => def.describeItem!(s as never, s.points[i], f, ctx);

describe('describe helpers', () => {
  it('formats shares, lists and trends', () => {
    expect(percentText(5200, 8900, f)).toBe('58%');
    expect(percentText(5, 100, f)).toBe('5%');
    expect(percentText(55, 1000, f)).toBe('5.5%');
    expect(percentText(1, 0, f)).toBe('0%');
    expect(listText(['A'])).toBe('A');
    expect(listText(['A', 'B'])).toBe('A and B');
    expect(listText(['A', 'B', 'C'])).toBe('A, B and C');
    expect(trendText([1, 2, 3, 4, 5])).toBe('trending up');
    expect(trendText([5, 4, 3, 2, 1])).toBe('trending down');
    expect(trendText([3, 1, 3, 1, 3])).toBe('roughly flat');
  });

  it('measures correlation', () => {
    expect(correlation([1, 2, 3, 4], [2, 4, 6, 8])).toBeCloseTo(1);
    expect(correlation([1, 2, 3, 4], [8, 6, 4, 2])).toBeCloseTo(-1);
    expect(correlationText(0.9, f)).toBe('strong positive correlation (r = 0.90)');
    expect(correlationText(NaN, f)).toBe('no correlation');
  });
});

describe('describeItem per chart type', () => {
  it('bar: series, category, value and change', () => {
    const [s] = resolve(barSeries, { type: 'bar', label: 'Revenue', data: [42, 58, 61] }, { x: ['Q1', 'Q2', 'Q3'] });
    expect(say(barSeries, s, 0)).toBe('Revenue, Q1: 42');
    expect(say(barSeries, s, 1)).toBe('Revenue, Q2: 58, up 16 (38%) from Q1');
  });

  it('line: value and change from the previous point; range areas read as spans', () => {
    const [s] = resolve(lineSeries, { type: 'line', label: 'Visits', data: [100, 90] }, { x: ['Jan', 'Feb'] });
    expect(say(lineSeries, s, 1)).toBe('Visits, Feb: 90, down 10 (10%) from previous');
    const [r] = resolve(areaSeries, { type: 'area', label: 'Band', data: [{ d: 'Mon', lo: 1, hi: 4 }], dimension: 'd', metricStart: 'lo', metricEnd: 'hi' });
    expect(say(areaSeries, r, 0)).toBe('Band, Mon: 1 to 4');
  });

  it('scatter: x, y and size', () => {
    const [s] = resolve(scatterSeries, { type: 'scatter', label: 'Cars', data: [{ x: 3, y: 120, w: 9, label: 'Coupe' }], sizeField: 'w' });
    expect(say(scatterSeries, s, 0)).toBe('Cars, Coupe: x 3, y 120, size 9');
  });

  it('pie: label, share, value of total', () => {
    const [s] = resolve(pieSeries, {
      type: 'pie',
      data: [
        { label: 'Chrome', value: 5200 },
        { label: 'Safari', value: 2400 },
        { label: 'Other', value: 1300 },
      ],
    });
    expect(say(pieSeries, s, 0)).toBe('Chrome, 58%, 5,200 of 8,900');
  });

  it('sankey: links read as flows, nodes list what goes in and out', () => {
    const [s] = resolve(sankeySeries, {
      type: 'sankey',
      links: [
        { source: 'A', target: 'B', value: 120 },
        { source: 'B', target: 'C', value: 80 },
      ],
    });
    const link = s.points.findIndex((p) => p.datum?.__kind === 'link');
    expect(say(sankeySeries, s, link)).toBe('From A to B, 120');
    expect(say(sankeySeries, s, 1)).toBe('B: 120 in from A; 80 out to C');
  });

  it('candlestick: open, high, low, close', () => {
    const [s] = resolve(candlestickSeries, { type: 'candlestick', data: [{ date: 'Mar 3', open: 10, high: 12, low: 9, close: 11 }] });
    expect(say(candlestickSeries, s, 0)).toBe('Mar 3: open 10, high 12, low 9, close 11, up');
  });

  it('boxplot: five-number summary', () => {
    const [s] = resolve(boxplotSeries, { type: 'boxplot', data: [{ category: 'A', min: 2, q1: 10, median: 14, q3: 18, max: 25 }] });
    expect(say(boxplotSeries, s, 0)).toBe('A: min 2, Q1 10, median 14, Q3 18, max 25');
  });

  it('heatmap: row, column and value', () => {
    const [s] = resolve(heatmapSeries, { type: 'heatmap', data: [{ x: 'Noon', y: 'Mon', value: 7 }] });
    expect(say(heatmapSeries, s, 0)).toBe('Mon, Noon: 7');
  });

  it('treemap and sunburst: path, value and shares', () => {
    const root = {
      name: 'All',
      children: [
        {
          name: 'Tech',
          children: [
            { name: 'Cloud', value: 30 },
            { name: 'Chips', value: 10 },
          ],
        },
        { name: 'Energy', value: 60 },
      ],
    };
    const [t] = resolve(treemapSeries, { type: 'treemap', root });
    const cloud = t.points.findIndex((p) => p.key === 'Tech / Cloud');
    expect(say(treemapSeries, t, cloud)).toBe('Tech / Cloud: 30, 30% of total, 75% of Tech');
    expect(say(treemapSeries, t, 0)).toBe('Tech: 40, 40% of total, group of 2 items');
    const [b] = resolve(sunburstSeries, { type: 'sunburst', root });
    expect(
      say(
        sunburstSeries,
        b,
        b.points.findIndex((p) => p.key === 'Energy'),
      ),
    ).toBe('Energy: 60, 60% of total');
  });

  it('chord: ribbons read from / to, groups their totals', () => {
    const [s] = resolve(chordSeries, {
      type: 'chord',
      names: ['A', 'B'],
      matrix: [
        [0, 5],
        [3, 0],
      ],
    });
    const ab = s.points.findIndex((p) => p.key === 'A->B');
    expect(say(chordSeries, s, ab)).toBe('From A to B, 5');
    expect(say(chordSeries, s, 0)).toBe('A: 5 out to 1 group, 3 in from 1 group');
  });

  it('venn: sets and intersections', () => {
    const [s] = resolve(vennSeries, {
      type: 'venn',
      sets: [
        { sets: ['A'], size: 20 },
        { sets: ['B'], size: 15 },
        { sets: ['A', 'B'], size: 12 },
      ],
    });
    expect(say(vennSeries, s, 0)).toBe('A: 20');
    expect(say(vennSeries, s, 2)).toBe('A and B: 12');
  });

  it('funnel: stage, value and conversion', () => {
    const [s] = resolve(funnelSeries, {
      type: 'funnel',
      data: [
        { label: 'Visited', value: 1000 },
        { label: 'Signed up', value: 400 },
        { label: 'Paid', value: 100 },
      ],
    });
    expect(say(funnelSeries, s, 0)).toBe('Visited, stage 1, 1,000');
    expect(say(funnelSeries, s, 2)).toBe('Paid, stage 3, 100, 10% of Visited, 25% of Signed up');
  });

  it('bullet: value against target', () => {
    const [s] = resolve(bulletSeries, {
      type: 'bullet',
      data: [
        { label: 'Revenue', value: 80, target: 100 },
        { label: 'Profit', value: 30, target: 25 },
      ],
    });
    expect(say(bulletSeries, s, 0)).toBe('Revenue: 80, below target 100 by 20 (80% of target)');
    expect(say(bulletSeries, s, 1)).toBe('Profit: 30, meets target 25 (5 above)');
  });

  it('radar, radial bars, radial lines', () => {
    const [r] = resolve(radarSeries, { type: 'radar', label: 'Car', metrics: ['Speed', 'Comfort', 'Price'], data: [80, 60, 40], max: 100 });
    expect(say(radarSeries, r, 0)).toBe('Car, Speed: 80 of 100');
    const [b] = resolve(radialBarSeries, { type: 'radialBar', data: [{ label: 'Move', value: 72 }], maxValue: 100 });
    expect(say(radialBarSeries, b, 0)).toBe('Move: 72 of 100 (72%)');
    const [l] = resolve(radialLineSeries, { type: 'radialLine', label: 'Wind', data: [{ angle: 'N', value: 4 }] });
    expect(say(radialLineSeries, l, 0)).toBe('Wind, N: 4');
  });

  it('waterfall: steps and totals', () => {
    const [s] = resolve(waterfallSeries, {
      type: 'waterfall',
      data: [
        { category: 'Revenue', value: 300 },
        { category: 'Costs', value: -100 },
        { category: 'Net', total: true },
      ],
      totalField: 'total',
    });
    expect(say(waterfallSeries, s, 1)).toBe('Costs: minus 100, running total 200');
    expect(say(waterfallSeries, s, 2)).toBe('Net: total 200');
  });

  it('range bars, maps and morphing items', () => {
    const [g] = resolve(rangeBarSeries, { type: 'rangeBar', data: [{ category: 'Design', start: 1, end: 5, label: 'Sketches' }] });
    expect(say(rangeBarSeries, g, 0)).toBe('Sketches (Design): 1 to 5');
    const [m] = resolve(mapSeries, {
      type: 'map',
      regions: [
        { id: 'FR', name: 'France', value: 10 },
        { id: 'DE', name: 'Germany', value: 20 },
        { id: 'XX', name: 'Nowhere' },
      ],
    });
    expect(say(mapSeries, m, 0)).toBe('France: 10, rank 2 of 2');
    expect(say(mapSeries, m, 2)).toBe('Nowhere: no data');
    const [o] = resolve(morphSeries, {
      type: 'morph',
      data: [
        { label: 'A', value: 30 },
        { label: 'B', value: 10 },
      ],
    });
    expect(say(morphSeries, o, 0)).toBe('A: 30, 75% of 40');
  });

  it('histogram: bin range, count and share', () => {
    const [h] = resolve(histogramSeries, { type: 'histogram', label: 'Latency', data: [1, 2, 2, 3, 3, 3, 4], bins: [0, 2, 4, 6] });
    const text = say(histogramSeries, h, 0);
    expect(text).toMatch(/^Latency, 0 to 2: 1 value/);
  });

  it('uses the axis formatter when the chart provides one', () => {
    const [s] = resolve(barSeries, { type: 'bar', label: 'Sales', data: [5] }, { x: [new Date(2026, 2, 3)] });
    expect(say(barSeries, s, 0, { formatX: () => 'Mar 3' })).toBe('Sales, Mar 3: 5');
  });
});

describe('chart summaries', () => {
  it('lines: lowest, highest and trend', () => {
    const [s] = resolve(lineSeries, { type: 'line', label: 'Visits', data: [40, 38, 60, 98] }, { x: ['Jan', 'Feb', 'Mar', 'Apr'] });
    expect(seriesSummary(s, f)).toBe('Visits: 4 values, lowest 38 (Feb), highest 98 (Apr), trending up, up 58 (145%) from Jan to Apr.');
    expect(lineSeries.summarize!([s as never], f)).toContain('trending up');
  });

  it('pies: total and largest share', () => {
    const [s] = resolve(pieSeries, {
      type: 'pie',
      data: [
        { label: 'Chrome', value: 5200 },
        { label: 'Safari', value: 2400 },
        { label: 'Other', value: 1300 },
      ],
    });
    expect(shareSummary(s, f, 'slice')).toBe('Total 8,900 across 3 slices. Largest: Chrome, 58% (5,200). Smallest: Other, 15%.');
  });

  it('scatter: extent and correlation', () => {
    const [s] = resolve(scatterSeries, {
      type: 'scatter',
      label: 'Pairs',
      data: [
        { x: 1, y: 2 },
        { x: 2, y: 4 },
        { x: 3, y: 6.5 },
      ],
    });
    expect(scatterSeries.summarize!([s as never], f)).toBe('Pairs: 3 points, x from 1 to 3, y from 2 to 6.5, strong positive correlation (r = 1.00).');
  });

  it('every 2D series type describes its items and summarizes itself', () => {
    const defs = [
      barSeries,
      lineSeries,
      areaSeries,
      scatterSeries,
      pieSeries,
      radarSeries,
      sunburstSeries,
      chordSeries,
      radialBarSeries,
      funnelSeries,
      treemapSeries,
      sankeySeries,
      vennSeries,
      bulletSeries,
      heatmapSeries,
      candlestickSeries,
      rangeBarSeries,
      waterfallSeries,
      boxplotSeries,
      mapSeries,
      radialLineSeries,
      morphSeries,
      histogramSeries,
      waffleSeries,
    ] as SeriesDefinition<any>[];
    for (const d of defs) {
      expect(typeof d.describeItem, d.type).toBe('function');
      expect(typeof d.summarize, d.type).toBe('function');
    }
  });
});
