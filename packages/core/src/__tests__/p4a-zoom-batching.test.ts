// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Chart } from '../chart/chart';
import { scatterSeries } from '../series/scatter';
import { lineSeries } from '../series/line';
import type { ChartOptions } from '../types';
import { engineFor, fakeGpuDevice, installDom, tick } from './p4a-harness';

/** Interleaved positions on a diagonal: x = i, y = i % 100. */
function positions(n: number): Float32Array {
  const p = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    p[i * 2] = i;
    p[i * 2 + 1] = i % 100;
  }
  return p;
}

async function scatterChart(extra: Partial<ChartOptions> = {}, n = 30_000) {
  const frames = installDom();
  const { device, stats } = fakeGpuDevice();
  const container = document.createElement('div');
  document.body.appendChild(container);
  const options = {
    animation: false,
    series: [{ type: 'scatter', id: 's', positions: positions(n) }],
    xAxis: [{ zoom: true }],
    ...extra,
  } as unknown as ChartOptions;
  const chart = new Chart(container, options, { series: [scatterSeries, lineSeries], engine: engineFor(device) });
  await tick();
  frames.run();
  return { chart, frames, stats, options };
}

const priv = (c: Chart) => c as unknown as Record<string, unknown> & { view: unknown; relayout: (a: boolean) => void; previewZoom: () => boolean };

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

describe('zoom batching', () => {
  it('applies several setZoom calls of one frame as one layout and one onZoomChange', async () => {
    const onZoomChange = vi.fn();
    const { chart, frames } = await scatterChart({ onZoomChange });
    expect(chart.layoutContext).toBeTruthy();
    const relayout = vi.spyOn(priv(chart), 'relayout');
    const preview = vi.spyOn(priv(chart), 'previewZoom');
    for (let i = 0; i < 6; i++) chart.setZoom('x', [100 + i * 10, 5000 + i * 10]);
    // Recorded at once, applied on the next frame.
    expect(chart.getZoom('x')).toEqual([150, 5050]);
    expect(relayout).not.toHaveBeenCalled();
    expect(onZoomChange).not.toHaveBeenCalled();
    frames.run();
    expect(relayout.mock.calls.length + preview.mock.calls.length).toBe(1);
    expect(onZoomChange).toHaveBeenCalledTimes(1);
    expect(onZoomChange.mock.calls[0][0]).toEqual([{ axisId: 'x', start: 150, end: 5050 }]);
    chart.destroy();
  });

  it('animated zoom changes run one full layout; flushZoom applies them without waiting', async () => {
    const onZoomChange = vi.fn();
    const { chart } = await scatterChart({ onZoomChange });
    const relayout = vi.spyOn(priv(chart), 'relayout');
    chart.setZoom('x', [10, 20_000], true);
    chart.setZoom('x', [20, 20_000], true);
    chart.flushZoom();
    expect(relayout).toHaveBeenCalledTimes(1);
    expect(onZoomChange).toHaveBeenCalledTimes(1);
    expect(chart.cartesianLayout!.xAxes[0].scale.domain().map(Number)).toEqual([20, 20_000]);
    chart.destroy();
  });

  it('applies at once when there are no animation frames', async () => {
    const onZoomChange = vi.fn();
    const { chart } = await scatterChart({ onZoomChange });
    vi.stubGlobal('requestAnimationFrame', undefined);
    chart.setZoom('x', [100, 200]);
    expect(onZoomChange).toHaveBeenCalledTimes(1);
    chart.destroy();
  });
});

describe('normalize cache', () => {
  it('a zoom-only layout reuses the normalized series; new options normalize again', async () => {
    const { chart, options } = await scatterChart();
    const normalize = vi.spyOn(scatterSeries, 'normalize');
    const before = chart.resolvedSeries[0];
    chart.setZoom('x', [100, 9000], true);
    chart.flushZoom();
    expect(normalize).not.toHaveBeenCalled();
    expect(chart.resolvedSeries[0]).toBe(before);
    chart.setOptions({ ...options });
    expect(normalize).toHaveBeenCalledTimes(1);
    expect(chart.resolvedSeries[0]).not.toBe(before);
    // Hiding a series is a different input.
    chart.setOptions({ ...options, series: [...options.series, { type: 'scatter', id: 't', positions: positions(10) }] } as never);
    normalize.mockClear();
    chart.toggleSeries('t');
    expect(normalize).toHaveBeenCalledTimes(2);
    chart.destroy();
  });

  it('caches the unzoomed domains until the data changes', async () => {
    const { chart, options } = await scatterChart();
    const d0 = chart.fullDomain('x');
    chart.setZoom('x', [100, 200], true);
    chart.flushZoom();
    expect(chart.fullDomain('x')).toBe(d0);
    chart.setOptions({ ...options, series: [{ type: 'scatter', id: 's', positions: positions(60_000) }] } as never);
    expect(chart.fullDomain('x')[1]).toBeGreaterThan(d0[1]);
    chart.destroy();
  });
});

describe('GPU view transform during a gesture', () => {
  const pointView = (stats: ReturnType<typeof fakeGpuDevice>['stats']) => stats.draws.filter((d) => d.label === 'point-mark').at(-1)?.uniforms.view;

  it('moves the laid-out points with the view uniform, without re-uploading, then settles', async () => {
    const { chart, frames, stats } = await scatterChart();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    // The 30k points take ~1.4 MB; the grid and axis marks a few kB.
    const bytes = stats.bytesWritten;
    const relayout = vi.spyOn(priv(chart), 'relayout');
    const [d0, d1] = chart.cartesianLayout!.xAxes[0].scale.domain().map(Number);
    const span = (d1 - d0) / 2;
    chart.setZoom('x', [d0, d0 + span]);
    frames.run();
    expect(relayout).not.toHaveBeenCalled();
    expect(priv(chart).view).toBeTruthy();
    // The axes show the new window right away.
    expect(chart.cartesianLayout!.xAxes[0].scale.domain().map(Number)).toEqual([d0, d0 + span]);
    const v = pointView(stats)!;
    expect(v[0]).toBeCloseTo(2, 6);
    expect(v[1]).toBeCloseTo(1, 6);
    expect(stats.bytesWritten - bytes).toBeLessThan(100_000);
    // Hit testing maps the pointer back into the laid-out pixels: the point at x = d0 + span / 2 sits mid-plot.
    const plot = chart.layoutContext!.plot;
    const target = Math.round(d0 + span / 2);
    const xa = chart.cartesianLayout!.xAxes[0];
    const ya = chart.cartesianLayout!.yAxes[0];
    const hit = chart.hitTestAt(xa.scale.map(target), ya.scale.map(target % 100));
    expect(hit?.dataIndex).toBe(target);
    expect(hit!.anchor.x).toBeCloseTo(xa.scale.map(target), 3);
    expect(plot.width).toBeGreaterThan(0);
    // The gesture settles into one full layout; the scatter keeps its buffer (zoom only).
    vi.advanceTimersByTime(200);
    expect(relayout).toHaveBeenCalledTimes(1);
    expect(priv(chart).view).toBeNull();
    expect(stats.bytesWritten - bytes).toBeLessThan(100_000);
    frames.run();
    const settled = pointView(stats)!;
    expect(settled[0]).toBeCloseTo(2, 6);
    vi.useRealTimers();
    chart.destroy();
  });

  it('exports settle the preview first', async () => {
    const { chart, frames } = await scatterChart();
    chart.setZoom('x', [0, 10_000]);
    frames.run();
    expect(priv(chart).view).toBeTruthy();
    chart.toSVG();
    expect(priv(chart).view).toBeNull();
    chart.destroy();
  });
});
