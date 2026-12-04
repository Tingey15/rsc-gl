// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Chart } from '../chart/chart';
import { barSeries } from '../series/bar';
import type { ChartOptions } from '../types';
import { engineFor, fakeGpuDevice, installDom, tick } from './p4a-harness';

/** IntersectionObserver stand-in: `report(visible)` calls every observer's callback. */
function mockObserver() {
  const callbacks: ((e: { isIntersecting: boolean }[]) => void)[] = [];
  const observed: Element[] = [];
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(cb: (e: { isIntersecting: boolean }[]) => void) {
        callbacks.push(cb);
      }
      observe(el: Element) {
        observed.push(el);
      }
      unobserve() {}
      disconnect() {}
    },
  );
  return { observed, report: (visible: boolean) => callbacks.forEach((cb) => cb([{ isIntersecting: visible }])) };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

async function setup(extra: Partial<ChartOptions> = {}) {
  const io = mockObserver();
  const frames = installDom();
  const { device, stats } = fakeGpuDevice();
  const container = document.createElement('div');
  document.body.appendChild(container);
  const options = { series: [{ type: 'bar', id: 'b', data: [{ x: 'a', y: 1 }, { x: 'b', y: 3 }] }], ...extra } as unknown as ChartOptions;
  const chart = new Chart(container, options, { series: [barSeries], engine: engineFor(device) });
  return { chart, frames, stats, io, options };
}

describe('off-screen charts', () => {
  it('skip frames while hidden and draw again when visible', async () => {
    const { chart, frames, stats, io } = await setup({ animation: false });
    expect(io.observed).toContain(chart.root);
    io.report(false);
    await tick();
    // The first frame still draws (canvas and the `render` event are current).
    frames.run();
    const drawn = stats.frames;
    expect(drawn).toBe(1);
    chart.invalidate();
    frames.run();
    chart.setOptions({ ...chart.getOptions(), series: [{ type: 'bar', id: 'b', data: [{ x: 'a', y: 2 }] }] } as never);
    frames.run();
    expect(stats.frames).toBe(drawn);
    // Exports still work off screen.
    expect(chart.toSVG()).toContain('<svg');
    io.report(true);
    frames.run();
    expect(stats.frames).toBe(drawn + 1);
    chart.destroy();
  });

  it('plays the entrance when first seen (animateWhenVisible), not while off screen', async () => {
    const { chart, frames, io } = await setup({ animation: { duration: 300 } } as never);
    const replay = vi.spyOn(chart, 'replay');
    io.report(false);
    await tick();
    frames.run();
    expect(replay).not.toHaveBeenCalled();
    io.report(true);
    expect(replay).toHaveBeenCalledTimes(1);
    // Later visibility changes do not replay it.
    io.report(false);
    io.report(true);
    expect(replay).toHaveBeenCalledTimes(1);
    chart.destroy();
  });

  it('does not replay for charts seen at once, or with animateWhenVisible: false', async () => {
    const a = await setup({ animation: { duration: 300 } } as never);
    const replayA = vi.spyOn(a.chart, 'replay');
    await tick();
    a.io.report(true);
    expect(replayA).not.toHaveBeenCalled();
    a.chart.destroy();
    vi.unstubAllGlobals();
    const b = await setup({ animation: { duration: 300 }, animateWhenVisible: false } as never);
    const replayB = vi.spyOn(b.chart, 'replay');
    b.io.report(false);
    await tick();
    b.io.report(true);
    expect(replayB).not.toHaveBeenCalled();
    b.chart.destroy();
  });
});
