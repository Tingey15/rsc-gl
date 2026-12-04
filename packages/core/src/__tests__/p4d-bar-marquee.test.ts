import { describe, expect, it } from 'vitest';
import type { Chart } from '../chart/chart';
import { buildScene } from '../chart/scene';
import { getFormatter } from '../format/format';
import { marqueePlugin, type MarqueeState } from '../plugins/marquee';
import { createScale } from '../scales/scales';
import { barSeries } from '../series/bar';
import type { GpuDevice } from '@rsc-gl/gpu';
import type { LayoutContext, ResolvedSeries } from '../series/types';
import { getTheme } from '../theme/theme';
import type { ChartOptions } from '../types';

describe('bar category index map', () => {
  it('lays out many categories in linear time and finds axis tooltip items by map', () => {
    const n = 40_000;
    const cats = Array.from({ length: n }, (_, i) => `c${i}`);
    const options = {
      xAxis: [{ scaleType: 'band', data: cats }],
      yAxis: [{}],
      series: [
        { type: 'bar', id: 'a', data: cats.map((_, i) => i % 50) },
        { type: 'bar', id: 'b', data: cats.map((_, i) => (i * 7) % 30) },
      ],
    } as unknown as ChartOptions;
    const theme = getTheme('light');
    const formatter = getFormatter('en-US');
    const scene = buildScene({ options, defs: new Map([['bar', barSeries]]), width: 800, height: 300, theme, formatter, measure: (t) => t.length * 7, hidden: new Set() });
    const cart = scene.cartesian!;
    const ctx = {
      now: 0,
      transition: { duration: 300, easing: 'linear', stagger: 0.5 },
      firstRender: false,
      enterAnimation: false,
      headless: true,
      theme,
      scheme: theme.scheme,
      formatter,
      plot: scene.plot,
      width: 800,
      height: 300,
      dpr: 1,
      xAxis: () => cart.xAxes[0],
      yAxis: () => cart.yAxes[0],
    } as LayoutContext;
    const r = barSeries.createRenderer({} as GpuDevice);
    const t = performance.now();
    r.layout(scene.all, ctx);
    // indexOf per bar made this quadratic (80k bars x 40k categories: tens of seconds).
    expect(performance.now() - t).toBeLessThan(3_000);
    const t2 = performance.now();
    let found = 0;
    for (let i = n - 200; i < n; i++) found += r.itemsAtIndex!(i, `c${i}`, ctx).length;
    expect(performance.now() - t2).toBeLessThan(200);
    expect(found).toBe(400);
    const items = r.itemsAtIndex!(0, 'c39999', ctx);
    expect(items.map((it) => [it.seriesId, it.dataIndex, it.value])).toEqual([
      ['a', 39_999, 39_999 % 50],
      ['b', 39_999, (39_999 * 7) % 30],
    ]);
  });
});

describe('marquee selection work', () => {
  function fakeChart(list: ResolvedSeries[], counter: { reads: number }, listeners = 0): Chart {
    const xs = createScale({ type: 'linear', domain: [0, 100], range: [0, 100], domainLimit: 'strict' });
    const ys = createScale({ type: 'linear', domain: [0, 100], range: [100, 0], domainLimit: 'strict' });
    const xAxis = { id: 'x', scaleType: 'linear', scale: xs, options: {}, format: String };
    const yAxis = { id: 'y', scaleType: 'linear', scale: ys, options: {}, format: String };
    return {
      layoutContext: { plot: { x: 0, y: 0, width: 100, height: 100 }, formatter: getFormatter('en-US'), xAxis: () => xAxis, yAxis: () => yAxis },
      get resolvedSeries() {
        counter.reads++;
        return list;
      },
      hasListeners: (event: string) => event === 'marquee' && listeners > 0,
      plugins: [],
      highlight() {},
      invalidate() {},
      emit() {},
      announce() {},
    } as unknown as Chart;
  }
  const line: ResolvedSeries = {
    id: 'L',
    type: 'line',
    label: 'L',
    index: 0,
    color: [0, 0, 0, 1],
    colorCss: '#000',
    options: { type: 'line' } as never,
    points: Array.from({ length: 101 }, (_, i) => ({ key: String(i), index: i, x: i, y: i })),
    hidden: false,
    xAxisId: 'x',
    yAxisId: 'y',
    legendShape: 'line',
  };
  const drag = (plugin: ReturnType<typeof marqueePlugin>) => {
    const e = { button: 0, shiftKey: false } as PointerEvent;
    plugin.onPointerDown!(e, { x: 10, y: 50 });
    for (let x = 12; x <= 60; x += 2) plugin.onPointerMove!(e, { x, y: 50 });
    plugin.onPointerUp!(e, { x: 60, y: 50 });
  };

  it('computes the selection once, on release, when nothing listens to the drag', () => {
    const counter = { reads: 0 };
    let ended: unknown = null;
    const plugin = marqueePlugin({ action: 'select', onMarqueeEnd: (s) => (ended = s) });
    plugin.attach!(fakeChart([line], counter));
    counter.reads = 0;
    drag(plugin);
    // modeOf reads the series list too; a selection pass reads it once more. 25 moves without a
    // listener: no selection pass during the drag.
    const selections = counter.reads;
    expect(selections).toBeLessThan(25);
    expect((ended as { items: unknown[] }).items.length).toBe(51);
  });

  it('computes it live when an onMarquee listener (or a chart listener) exists', () => {
    const states: (MarqueeState | null)[] = [];
    const counter = { reads: 0 };
    const plugin = marqueePlugin({ action: 'select', onMarquee: (s) => states.push(s) });
    plugin.attach!(fakeChart([line], counter));
    drag(plugin);
    expect(states.length).toBe(26);
    expect(states[5]?.selection?.items.length).toBeGreaterThan(0);
    const viaChart = { reads: 0 };
    const p2 = marqueePlugin({ action: 'select' });
    p2.attach!(fakeChart([line], viaChart, 1));
    drag(p2);
    expect(viaChart.reads).toBeGreaterThan(25);
  });
});
