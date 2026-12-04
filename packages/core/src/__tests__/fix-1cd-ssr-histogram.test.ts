import { describe, expect, it } from 'vitest';
import { barSeries } from '../series/bar';
import { histogramBins } from '../series/histogram';
import { renderToSVGString } from '../svg/ssr';
import type { ChartOptions } from '../types';

describe('SSR escapes theme and option values', () => {
  const payload = '"/><script>alert(1)</script>';
  const render = (theme: Record<string, unknown>, extra: Partial<ChartOptions> = {}) =>
    renderToSVGString(
      {
        title: 'T',
        legend: true,
        series: [{ type: 'bar', data: [{ category: 'a', value: -1 }, { category: 'b', value: 2 }], dimension: 'category', metric: 'value' } as never],
        xAxis: [{}],
        yAxis: [{}],
        theme: theme as never,
        ...extra,
      },
      { series: [barSeries], width: 400, height: 300 },
    );

  it('escapes the grid and axis colors', () => {
    const svg = render({ gridColor: payload, axisColor: payload });
    expect(svg).not.toContain('<script');
    expect(svg).toContain('&lt;script&gt;');
  });

  it('escapes font sizes and the background', () => {
    const svg = render({ titleFontSize: payload, fontSize: payload }, { backgroundColor: payload });
    expect(svg).not.toContain('<script');
  });
});

describe('histogram cache', () => {
  it('re-bins after an in-place edit the sampling would miss', () => {
    const data = Array.from({ length: 1000 }, (_, i) => (i % 10) + 0.5);
    const o = { data, bins: 10, domain: [0, 10] as [number, number] };
    const before = [...histogramBins(o).groups[0].counts];
    expect(before[5]).toBe(100);
    data[5] = 0.5; // was 5.5: moves one value from bin 5 to bin 0
    const after = [...histogramBins(o).groups[0].counts];
    expect(after[5]).toBe(99);
    expect(after[0]).toBe(101);
  });

  it('re-bins after an in-place edit of a row field', () => {
    const rows = Array.from({ length: 1000 }, (_, i) => ({ v: (i % 10) + 0.5 }));
    const o = { data: rows, metric: 'v', bins: 10, domain: [0, 10] as [number, number] };
    expect(histogramBins(o).groups[0].counts[9]).toBe(100);
    rows[7].v = 9.5; // was 7.5
    expect(histogramBins(o).groups[0].counts[9]).toBe(101);
  });

  it('keeps the cache hit when nothing changed', () => {
    const data = new Float64Array(5000).map((_, i) => i % 7);
    const o = { data, bins: 7, domain: [0, 7] as [number, number] };
    expect(histogramBins(o)).toBe(histogramBins(o));
  });
});
