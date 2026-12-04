import { describe, expect, it } from 'vitest';
import type { GpuDevice, RenderPass } from '@rsc-gl/gpu';
import type { Chart } from '../chart/chart';
import type { FrameState } from '../marks/instance-mark';
import { referenceLinesPlugin } from '../plugins/reference-lines';
import type { LayoutContext } from '../series/types';
import { getTheme } from '../theme/theme';

/** A device that only counts the buffers alive on it. */
function countingDevice() {
  const counts = { buffers: 0 };
  const device = {
    type: 'webgl2',
    lost: false,
    limits: { maxTextureSize: 4096, maxInstances: 1 << 24 },
    createBuffer() {
      counts.buffers++;
      let alive = true;
      return {
        write() {},
        destroy() {
          if (alive) counts.buffers--;
          alive = false;
        },
      };
    },
    createPipeline: (descriptor: unknown) => ({ id: 1, descriptor, destroy() {} }),
    createUniforms() {
      const u = { set: () => u, flush() {}, destroy() {} };
      return u;
    },
    onLost: () => () => {},
    destroy() {},
  };
  return { device: device as unknown as GpuDevice, counts };
}

const axis = { scale: { map: (v: number) => v, bandwidth: () => 0, step: () => 0 }, position: 'left' };
const ctx = {
  now: 0,
  transition: { duration: 0, easing: 'linear', stagger: 0 },
  scheme: 'light',
  plot: { x: 0, y: 0, width: 100, height: 100 },
  xAxis: () => axis,
  yAxis: () => axis,
} as unknown as LayoutContext;
const frame: FrameState = { now: 0, width: 100, height: 100, dpr: 1, highlight: [-1, -1, 1, 0] };
const pass: RenderPass = { setViewport() {}, setScissor() {}, draw() {}, end() {} };

describe('reference lines plugin', () => {
  it('releases the old device’s marks on a device change (no leak across losses)', () => {
    const options = {
      referenceLines: [{ y: 50 }, { x: 20, layer: 'back' as const }],
      referenceAreas: [{ y1: 10, y2: 30 }, { x1: 40, x2: 60, layer: 'front' as const }],
    };
    let current = countingDevice();
    const chart = { gpuDevice: current.device, getOptions: () => options, chartTheme: getTheme('light') } as unknown as Chart;
    const plugin = referenceLinesPlugin();
    plugin.attach!(chart);
    const render = () => {
      plugin.layout!(chart, ctx);
      plugin.drawBack!(pass, frame, ctx);
      plugin.drawFront!(pass, frame, ctx);
    };
    render();
    const perDevice = current.counts.buffers;
    expect(perDevice).toBeGreaterThan(0);
    for (let i = 0; i < 3; i++) {
      const old = current;
      current = countingDevice();
      (chart as { gpuDevice: GpuDevice }).gpuDevice = current.device;
      plugin.setDevice!(current.device);
      expect(old.counts.buffers).toBe(0);
      render();
      expect(current.counts.buffers).toBe(perDevice);
    }
    plugin.destroy!();
    expect(current.counts.buffers).toBe(0);
  });
});
