import { describe, expect, it } from 'vitest';
import type { BarSeriesOptions, LineSeriesOptions, AreaSeriesOptions, ScatterSeriesOptions } from '@rsc-gl/core';
import { __compile as compile } from '../children/Chart';
import { Area, Axis, Bar, Line, Scatter } from '../children/components';

const rows = [
  { category: 'A', datetime: Date.UTC(2024, 0, 1), x: 1, value: 3, err: 0.5, lo: 2, hi: 4 },
  { category: 'B', datetime: Date.UTC(2024, 0, 2), x: 2, value: 5, err: 1, lo: 4, hi: 6 },
];

describe('children API: error bars, stack offsets, axis breaks and chart options', () => {
  it('<Bar> passes errorY / errorX / errorBar', () => {
    const c = compile({ data: rows, children: <Bar errorY="err" errorX={[1, 2]} errorBar={{ capWidth: 4, opacity: 0.5 }} /> });
    const s = c.options.series[0] as BarSeriesOptions;
    expect(s.errorY).toBe('err');
    expect(s.errorX).toEqual([1, 2]);
    expect(s.errorBar).toEqual({ capWidth: 4, opacity: 0.5 });
  });

  it('<Line> passes error bars, errorStyle and stackOffset', () => {
    const c = compile({ data: rows, children: <Line errorY={{ low: 'lo', high: 'hi' }} errorStyle="band" errorBar={{ lineWidth: 2 }} stackOffset="expand" /> });
    const s = c.options.series[0] as LineSeriesOptions;
    expect(s.errorY).toEqual({ low: 'lo', high: 'hi' });
    expect(s.errorStyle).toBe('band');
    expect(s.errorBar).toEqual({ lineWidth: 2 });
    expect(s.stackOffset).toBe('expand');
  });

  it('<Area> passes stackOffset; <Scatter> passes error bars', () => {
    const area = compile({ data: rows, children: <Area stackOffset="silhouette" /> });
    expect((area.options.series[0] as AreaSeriesOptions).stackOffset).toBe('silhouette');
    const sc = compile({ data: rows, children: <Scatter dimension="x" errorY={0.5} errorX="err" errorBar={{ color: 'red' }} /> });
    const s = sc.options.series[0] as ScatterSeriesOptions;
    expect(s.errorY).toBe(0.5);
    expect(s.errorX).toBe('err');
    expect(s.errorBar).toEqual({ color: 'red' });
  });

  it('<Axis> passes breaks', () => {
    const breaks = [{ from: 10, to: 90, gap: 8 }];
    const c = compile({
      data: rows,
      children: (
        <>
          <Axis position="left" breaks={breaks} />
          <Bar />
        </>
      ),
    });
    expect(c.options.yAxis?.[0].breaks).toEqual(breaks);
  });

  it('<Chart> passes the linked-chart, message, patterns and animateWhenVisible options', () => {
    const c = compile({ data: rows, syncId: 'g', syncZoom: false, syncHover: true, syncSelection: false, animateWhenVisible: false, patterns: 'auto', messages: { noData: 'Nada' }, children: <Bar /> });
    expect(c.options).toMatchObject({ syncId: 'g', syncZoom: false, syncHover: true, syncSelection: false, animateWhenVisible: false, patterns: 'auto', messages: { noData: 'Nada' } });
  });
});
