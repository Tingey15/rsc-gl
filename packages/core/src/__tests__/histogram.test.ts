import { describe, expect, it } from 'vitest';
import { getFormatter } from '../format/format';
import {
  binCount,
  binValues,
  countBins,
  formatHistogramValue,
  histogramBins,
  histogramSeries,
  kernelDensity,
  niceEdges,
  type HistogramDatum,
  type HistogramSeriesOptions,
} from '../series/histogram';
import type { NormalizeContext, ResolvedSeries } from '../series/types';
import { renderToSVGString } from '../svg/ssr';
import type { ChartOptions } from '../types';

const nctx = (data?: Record<string, unknown>[]): NormalizeContext => {
  let i = 0;
  return { data, axisData: () => undefined, nextColor: () => '#3b6fe0', scheme: 'light', nextIndex: () => i++, isHidden: () => false };
};

const run = (o: Omit<HistogramSeriesOptions, 'type'>, data?: Record<string, unknown>[]) => {
  const series = histogramSeries.normalize({ type: 'histogram', ...o } as never, nctx(data));
  histogramSeries.process!(series);
  return series;
};

const d = (s: ResolvedSeries, i: number) => s.points[i].datum as HistogramDatum;

describe('histogram binning', () => {
  it('builds nice edges that cover the data', () => {
    expect([...niceEdges(3, 97, 10)]).toEqual([0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100]);
    expect([...niceEdges(0.03, 0.97, 5)]).toEqual([0, 0.2, 0.4, 0.6, 0.8, 1]);
    expect([...niceEdges(0, 1, 10)]).toEqual([0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1]);
  });

  it('counts values, including the maximum, and skips gaps', () => {
    const { edges, counts, total } = binValues([0, 1, 9, 10, 10, 15, 19.99, 20, NaN], { bins: 2, domain: [0, 20] });
    expect([...edges]).toEqual([0, 10, 20]);
    expect([...counts]).toEqual([3, 5]);
    expect(total).toBe(8);
  });

  it('puts values on an edge into the bin that starts there', () => {
    const { counts } = binValues([0.1, 0.2, 0.3, 0.7], { bins: 10, domain: [0, 1] });
    expect(counts[1]).toBe(1);
    expect(counts[2]).toBe(1);
    expect(counts[3]).toBe(1);
    expect(counts[7]).toBe(1);
  });

  it('accepts explicit thresholds (uneven bins)', () => {
    const { edges, counts } = binValues([1, 2, 5, 6, 50, 99], { bins: [0, 5, 10, 100] });
    expect([...edges]).toEqual([0, 5, 10, 100]);
    expect([...counts]).toEqual([2, 2, 2]);
  });

  it('picks bin counts with the standard rules', () => {
    expect(binCount('sturges', 1000, 0, 1, 0.3, () => 0.5)).toBe(11);
    expect(binCount('sqrt', 100, 0, 1, 0.3, () => 0.5)).toBe(10);
    expect(binCount('scott', 1000, 0, 10, 1, () => 1)).toBe(Math.ceil(10 / (3.49 * 0.1)));
    expect(binCount('freedman-diaconis', 1000, 0, 10, 1, () => 1)).toBe(50);
  });

  it('bins 1M values quickly', () => {
    const values = new Float64Array(1_000_000);
    for (let i = 0; i < values.length; i++) values[i] = (i * 7919) % 1000;
    const t = performance.now();
    const { counts, total } = binValues(values, { bins: 100, domain: [0, 1000] });
    expect(performance.now() - t).toBeLessThan(500);
    expect(total).toBe(1_000_000);
    expect(counts.every((c) => c === 10_000)).toBe(true);
  });

  it('refreshes the cache when a typed array changes in place', () => {
    const values = new Float64Array([1, 2, 3, 4]);
    const o = { data: values, bins: 2, domain: [0, 4] as [number, number] };
    expect([...histogramBins(o).groups[0].counts]).toEqual([1, 3]);
    values[0] = 3;
    expect([...histogramBins(o).groups[0].counts]).toEqual([0, 4]);
    expect(countBins(values, new Float64Array([0, 2, 4])).total).toBe(4);
  });
});

describe('histogram series', () => {
  const values = [1, 2, 2, 3, 3, 3, 4, 4, 4, 4];

  it('produces one point per bin with stable keys', () => {
    const [s] = run({ data: values, bins: 4, domain: [0.5, 4.5] });
    expect(s.points.map((p) => p.key)).toEqual(['bin0', 'bin1', 'bin2', 'bin3']);
    expect(s.points.map((p) => p.y)).toEqual([1, 2, 3, 4]);
    expect(d(s, 0).x0).toBe(0.5);
    expect(d(s, 3).x1).toBe(4.5);
    expect(s.points[1].x).toBe(2);
  });

  it('normalizes to percent and density', () => {
    const [p] = run({ data: values, bins: 4, domain: [0.5, 4.5], normalize: 'percent' });
    expect(p.points.map((pt) => pt.y)).toEqual([0.1, 0.2, 0.3, 0.4]);
    const [den] = run({ data: values, bins: 2, domain: [0, 4], normalize: 'density' });
    // 1 of 10 values in [0, 2), a bin of width 2.
    expect(den.points[0].y).toBeCloseTo(0.05);
    const area = den.points.reduce((a, pt) => a + (pt.y ?? 0) * 2, 0);
    expect(area).toBeCloseTo(1);
  });

  it('accumulates bins when cumulative', () => {
    const [c] = run({ data: values, bins: 4, domain: [0.5, 4.5], cumulative: true });
    expect(c.points.map((pt) => pt.y)).toEqual([1, 3, 6, 10]);
    const [cp] = run({ data: values, bins: 4, domain: [0.5, 4.5], cumulative: true, normalize: 'percent' });
    expect(cp.points[3].y).toBeCloseTo(1);
  });

  it('splits rows by groupBy with shared edges, overlaid or stacked', () => {
    const rows = [...[1, 2, 3, 4].map((v) => ({ g: 'a', v })), ...[3, 4, 5, 6, 7, 8].map((v) => ({ g: 'b', v }))];
    const overlay = run({ metric: 'v', groupBy: 'g', bins: 2, domain: [0, 8] }, rows);
    expect(overlay.map((s) => s.id)).toEqual(['a', 'b']);
    expect(overlay[0].points.map((p) => p.y)).toEqual([3, 1]);
    expect(overlay[1].points.map((p) => p.y)).toEqual([1, 5]);
    expect(overlay[1].points[0].y0).toBe(0);

    const stacked = run({ metric: 'v', groupBy: 'g', bins: 2, domain: [0, 8], layout: 'stacked', normalize: 'percent' }, rows);
    // Stacked shares are of the grand total, so a full stack reaches 100%.
    expect(stacked[1].points[0].y0).toBeCloseTo(0.3);
    expect(stacked[1].points[0].y1).toBeCloseTo(0.4);
    expect(stacked[1].points[1].y1).toBeCloseTo(0.6);
    const req = histogramSeries.requirements!(stacked);
    expect(Math.max(...(req.y.values as number[]))).toBeCloseTo(0.6);
    expect(req.x.values).toContain(0);
    expect(req.x.values).toContain(8);
  });

  it('formats the tooltip as range: count (share)', () => {
    const big = Array.from({ length: 10_000 }, (_, i) => (i < 1234 ? 25 : 75));
    const [s] = run({ data: big, bins: [0, 10, 20, 30, 100] });
    const f = getFormatter('en-US');
    expect(formatHistogramValue(s, s.points[2], f)).toBe('20–30: 1,234 (12.3%)');
    const [c] = run({ data: big, bins: [0, 10, 20, 30, 100], cumulative: true });
    expect(formatHistogramValue(c, c.points[3], f)).toBe('≤ 100: 10,000 (100.0%)');
  });

  it('scales the density curve to the bar units', () => {
    const vals = new Float64Array(20_000);
    for (let i = 0; i < vals.length; i++) vals[i] = (i / vals.length) * 10;
    const curve = kernelDensity(vals, 0, 10, 50);
    // Uniform on [0, 10]: density about 0.1 away from the edges.
    expect(curve.density[25]).toBeCloseTo(0.1, 2);
    expect(curve.cdf[49]).toBeGreaterThan(0.9);
    const [s] = run({ data: vals, bins: 10, domain: [0, 10], densityCurve: true });
    const ys = (s as unknown as { curve: { ys: Float64Array } }).curve.ys;
    expect(ys[48]).toBeCloseTo(2000, -2);
  });

  it('renders one filled path per bin to SVG', () => {
    const options: ChartOptions = {
      series: [{ type: 'histogram', data: values, bins: 4, domain: [0.5, 4.5], color: '#123456' } as never],
      xAxis: [{}],
      yAxis: [{}],
    };
    const svg = renderToSVGString(options, { series: [histogramSeries], width: 400, height: 300 });
    expect((svg.match(/fill="rgb\(18,52,86\)"/g) ?? []).length).toBe(4);
  });
});
