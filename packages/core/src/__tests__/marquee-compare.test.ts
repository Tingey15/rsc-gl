import { describe, expect, it } from 'vitest';
import type { Chart } from '../chart/chart';
import { getFormatter } from '../format/format';
import { compareSelection, type MarqueeSelection } from '../plugins/marquee';
import type { ResolvedSeries, SeriesPoint } from '../series/types';

const pts = (ys: number[]): SeriesPoint[] => ys.map((y, i) => ({ key: String(i), index: i, x: i, y }));

function series(id: string, ys: number[]): ResolvedSeries {
  return { id, type: 'line', label: id, index: 0, color: [0, 0, 0, 1], colorCss: '#000', options: { type: 'line' }, points: pts(ys), hidden: false, xAxisId: 'x', yAxisId: 'y', legendShape: 'line' };
}

function chart(list: ResolvedSeries[]): Chart {
  const axis = { id: 'x', scaleType: 'linear', format: (v: unknown) => `D${v}` };
  return {
    layoutContext: { formatter: getFormatter('en-US'), xAxis: () => axis, yAxis: () => ({ ...axis, id: 'y' }) },
    resolvedSeries: list,
  } as unknown as Chart;
}

const select = (list: ResolvedSeries[], from: number, to: number): MarqueeSelection => ({
  x: [from, to],
  items: list.flatMap((s) => s.points.filter((p) => (p.x as number) >= from && (p.x as number) <= to).map((p) => ({ seriesId: s.id, dataIndex: p.index, x: p.x, y: p.y }))),
});

describe('marquee compare', () => {
  const revenue = series('Revenue', [100, 90, 120, 80, 110]);
  const costs = series('Costs', [50, 50, 50, 50, 50]);

  it('compares the first and last point of every series', () => {
    const c = compareSelection(chart([revenue, costs]), select([revenue, costs], 1, 4))!;
    expect(c.series.map((s) => [s.seriesId, s.from.y, s.to.y, s.change, s.direction])).toEqual([
      ['Revenue', 90, 110, 20, 'up'],
      ['Costs', 50, 50, 0, 'flat'],
    ]);
    expect(c.series[0].percent).toBeCloseTo(20 / 90);
    expect(c.series[0].min).toBe(80);
    expect(c.series[0].max).toBe(120);
    expect(c.series[0].mean).toBe(100);
    expect(c.text).toBe('D1 to D4. Revenue up 20 (+22.2%), from 90 to 110. Costs unchanged, from 50 to 50.');
  });

  it('compares extremes in time order, and inverts good news', () => {
    const c = compareSelection(chart([revenue]), select([revenue], 0, 4), { between: 'extremes', invert: true })!;
    const r = c.series[0];
    // Highest (120 at x=2) comes before lowest (80 at x=3): a fall.
    expect([r.from.y, r.to.y, r.direction, r.favorable]).toEqual([120, 80, 'down', true]);
  });

  it('inverts only the listed series', () => {
    const rising = series('Costs', [50, 60]);
    const c = compareSelection(chart([series('Revenue', [1, 2]), rising]), select([series('Revenue', [1, 2]), rising], 0, 1), { invert: ['Costs'] })!;
    expect(c.series.map((s) => s.favorable)).toEqual([true, false]);
  });

  it('formats the stats and spans the header over every series', () => {
    const late = series('Late', [0, 0, 0, 5, 7]);
    const list = [series('Early', [1, 2, 3]), late];
    const sel = select(list, 0, 4);
    // Late's first selected points are dropped: it starts later than Early.
    sel.items = sel.items.filter((it) => it.seriesId !== 'Late' || it.dataIndex >= 3);
    const c = compareSelection(chart(list), sel)!;
    expect(c.span).toEqual({ from: 'D0', to: 'D4' });
    expect(c.text.startsWith('D0 to D4.')).toBe(true);
    expect(c.series[0].text).toMatchObject({ min: '1', max: '3', mean: '2' });
  });

  it('names each end in extremes mode', () => {
    const c = compareSelection(chart([revenue]), select([revenue], 0, 4), { between: 'extremes' })!;
    expect(c.text).toBe('D0 to D4. Revenue down 40 (−33.3%), from 120 on D2 to 80 on D3.');
  });

  it('leaves the percent out when the change starts from zero', () => {
    const c = compareSelection(chart([series('A', [0, 5])]), select([series('A', [0, 5])], 0, 1))!;
    expect(c.series[0].percent).toBeNull();
    expect(c.series[0].text.percent).toBe('');
    const neg = compareSelection(chart([series('B', [-10, -5])]), select([series('B', [-10, -5])], 0, 1))!;
    expect(neg.series[0].percent).toBeCloseTo(0.5);
  });

  it('skips series with fewer than two points, and empty selections', () => {
    expect(compareSelection(chart([revenue]), select([revenue], 2, 2))).toBeNull();
    expect(compareSelection(chart([revenue]), null)).toBeNull();
  });
});
