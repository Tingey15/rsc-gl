import { describe, expect, it } from 'vitest';
import type { Chart } from '../chart/chart';
import { getFormatter } from '../format/format';
import { marqueePlugin, type MarqueeSelection } from '../plugins/marquee';
import { createScale } from '../scales/scales';
import type { ResolvedSeries } from '../series/types';

/** A chart stub: a 100x100 plot at (0, 0), x and y both 0..100 (y up). */
function fakeChart(list: ResolvedSeries[]): Chart {
  const xs = createScale({ type: 'linear', domain: [0, 100], range: [0, 100], domainLimit: 'strict' });
  const ys = createScale({ type: 'linear', domain: [0, 100], range: [100, 0], domainLimit: 'strict' });
  const xAxis = { id: 'x', scaleType: 'linear', scale: xs, options: {} };
  const yAxis = { id: 'y', scaleType: 'linear', scale: ys, options: {} };
  return {
    layoutContext: { plot: { x: 0, y: 0, width: 100, height: 100 }, formatter: getFormatter('en-US'), xAxis: () => xAxis, yAxis: () => yAxis },
    resolvedSeries: list,
    plugins: [],
    highlight() {},
    invalidate() {},
    emit() {},
    announce() {},
  } as unknown as Chart;
}

const scatter = (id: string, positions: Float64Array): ResolvedSeries => ({
  id,
  type: 'scatter',
  label: id,
  index: 0,
  color: [0, 0, 0, 1],
  colorCss: '#000',
  options: { type: 'scatter', positions } as never,
  points: [],
  hidden: false,
  xAxisId: 'x',
  yAxisId: 'y',
  legendShape: 'circle',
});

describe('marquee over typed-array scatter', () => {
  it('selects points stored in positions', () => {
    // (10,10) (50,50) (60,40) (90,90): the drag covers x 40..70, y 30..60.
    const s = scatter('S', new Float64Array([10, 10, 50, 50, 60, 40, 90, 90]));
    let sel: MarqueeSelection | null = null;
    const plugin = marqueePlugin({ action: 'select', onMarqueeEnd: (v) => (sel = v) });
    plugin.attach!(fakeChart([s]));
    const e = { button: 0, shiftKey: false } as PointerEvent;
    // Pixels: x 40..70, y (top-down) 40..70.
    expect(plugin.onPointerDown!(e, { x: 40, y: 40 })).toBe(true);
    plugin.onPointerMove!(e, { x: 70, y: 70 });
    plugin.onPointerUp!(e, { x: 70, y: 70 });
    expect(sel).not.toBeNull();
    expect(sel!.items).toEqual([
      { seriesId: 'S', dataIndex: 1, x: 50, y: 50 },
      { seriesId: 'S', dataIndex: 2, x: 60, y: 40 },
    ]);
  });
});
