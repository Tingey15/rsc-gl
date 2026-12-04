// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Chart } from '../chart/chart';
import { scatterSeries } from '../series/scatter';
import type { ChartOptions } from '../types';
import { engineFor, fakeGpuDevice, installDom, tick } from './p4a-harness';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

async function setup() {
  const frames = installDom();
  const { device } = fakeGpuDevice();
  const n = 30_000;
  const pos = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    pos[i * 2] = i;
    pos[i * 2 + 1] = (i * 37) % 1000;
  }
  const container = document.createElement('div');
  document.body.appendChild(container);
  const engine = engineFor(device);
  const chart = new Chart(container, { animation: false, series: [{ type: 'scatter', id: 's', positions: pos }] } as unknown as ChartOptions, { series: [scatterSeries], engine });
  await tick();
  frames.run();
  return { chart, frames, engine };
}

const move = (el: HTMLElement, x: number, y: number) => el.dispatchEvent(new MouseEvent('pointermove', { clientX: x, clientY: y, bubbles: true }));

describe('hover', () => {
  it('does not ask for a frame, re-measure or rewrite the tooltip while the hovered item stays the same', async () => {
    const { chart, engine } = await setup();
    const xa = chart.cartesianLayout!.xAxes[0];
    const ya = chart.cartesianLayout!.yAxes[0];
    const x = xa.scale.map(15_000);
    const y = ya.scale.map((15_000 * 37) % 1000);
    const invalidate = vi.spyOn(engine, 'invalidate');
    move(chart.plotEl, x, y);
    expect(chart.highlightedSeriesIndex).toBe(0);
    expect(invalidate).toHaveBeenCalled();
    expect(chart.tooltipEl.hasAttribute('data-open')).toBe(true);
    const content = chart.tooltipEl.firstChild;
    const box = vi.mocked(HTMLElement.prototype.getBoundingClientRect);
    box.mockClear();
    const offsetWidth = vi.fn(() => 600);
    Object.defineProperty(chart.tooltipEl, 'offsetWidth', { configurable: true, get: offsetWidth });
    invalidate.mockClear();
    for (let i = 0; i < 10; i++) move(chart.plotEl, x + (i % 2) * 0.25, y);
    expect(invalidate).not.toHaveBeenCalled();
    expect(box).not.toHaveBeenCalled();
    expect(offsetWidth).not.toHaveBeenCalled();
    expect(chart.tooltipEl.firstChild).toBe(content);
    // Leaving the item: a frame for the highlight change.
    move(chart.plotEl, 1, 1);
    expect(invalidate).toHaveBeenCalled();
    chart.destroy();
  });

  it('measures the plot box again after a scroll', async () => {
    const { chart } = await setup();
    const box = vi.mocked(HTMLElement.prototype.getBoundingClientRect);
    move(chart.plotEl, 100, 100);
    box.mockClear();
    move(chart.plotEl, 101, 100);
    expect(box).not.toHaveBeenCalled();
    document.dispatchEvent(new Event('scroll'));
    move(chart.plotEl, 102, 100);
    expect(box).toHaveBeenCalled();
    chart.destroy();
  });
});
