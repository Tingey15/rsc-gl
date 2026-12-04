// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { Chart } from '../chart/chart';
import { buildScene } from '../chart/scene';
import { d3SvgBackend } from '../d3';
import { getFormatter } from '../format/format';
import { barSeries } from '../series/bar';
import { lineSeries } from '../series/line';
import { getTheme } from '../theme/theme';
import type { ChartOptions } from '../types';

beforeAll(() => {
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  HTMLCanvasElement.prototype.getContext = function () {
    return new Proxy({ font: '' } as Record<string | symbol, unknown>, {
      get: (t, k) => (k in t ? t[k] : k === 'measureText' ? (s: string) => ({ width: s.length * 6 }) : k === 'getLineDash' ? () => [] : () => ({ addColorStop() {} })),
      set: (t, k, v) => ((t[k] = v), true),
    });
  } as never;
  HTMLElement.prototype.getBoundingClientRect = function () {
    return { left: 0, top: 0, right: 400, bottom: 300, width: 400, height: 300, x: 0, y: 0, toJSON() {} } as DOMRect;
  };
});

const charts: Chart[] = [];
afterEach(() => {
  for (const c of charts.splice(0)) c.destroy();
  document.body.innerHTML = '';
});

/** Three bar series and a line, none with an id (default ids also draw from the series counter). */
const options: ChartOptions = {
  animation: false,
  xAxis: [{ scaleType: 'band', data: ['A', 'B'] }],
  series: [
    { type: 'bar', data: [1, 2] },
    { type: 'bar', data: [2, 3] },
    { type: 'bar', data: [3, 4] },
    { type: 'line', data: [1, 4] },
  ],
};

describe('series indexes', () => {
  it('are contiguous in the order of the series (chart)', async () => {
    const el = document.createElement('div');
    document.body.appendChild(el);
    const c = new Chart(el, options, { series: [barSeries, lineSeries], engine: { backends: [d3SvgBackend] } });
    charts.push(c);
    await new Promise<void>((r) => c.on('ready', () => r()));
    expect(c.resolvedSeries.map((s) => s.index)).toEqual([0, 1, 2, 3]);
    // Default ids stay unique.
    expect(new Set(c.resolvedSeries.map((s) => s.id)).size).toBe(4);
  });

  it('are contiguous in server and worker scenes', () => {
    const scene = buildScene({
      options,
      defs: new Map([
        ['bar', barSeries],
        ['line', lineSeries],
      ] as never),
      width: 400,
      height: 300,
      theme: getTheme('light'),
      formatter: getFormatter(),
      measure: (t) => t.length * 6,
      hidden: new Set(),
    });
    expect(scene.all.map((s) => s.index)).toEqual([0, 1, 2, 3]);
    expect(scene.legend.map((e) => e.seriesIndex)).toEqual([0, 1, 2, 3]);
  });
});
