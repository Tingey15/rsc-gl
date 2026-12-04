import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GpuBackend, GpuDevice } from '@rsc-gl/gpu';
import { startChartWorker } from '../worker/runtime';
import { transferables, type FromWorker, type ToWorker } from '../worker/protocol';

/** A 2D context that accepts any drawing call. */
const anyContext = () =>
  new Proxy({} as Record<string, unknown>, {
    get: (t, k) => (k in t ? t[k as string] : k === 'measureText' ? () => ({ width: 10 }) : () => undefined),
    set: (t, k, v) => ((t[k as string] = v), true),
  });

class FakeOffscreenCanvas {
  constructor(
    public width: number,
    public height: number,
  ) {}
  getContext() {
    return anyContext();
  }
  transferToImageBitmap() {
    return { close() {} };
  }
}

function fakeDevice() {
  const state = { destroyed: 0, frames: 0, buffers: 0 };
  const device = {
    type: 'webgl2',
    lost: false,
    limits: { maxTextureSize: 4096, maxInstances: 1 << 24 },
    createBuffer() {
      state.buffers++;
      return { write() {}, destroy: () => void state.buffers-- };
    },
    createPipeline: (descriptor: unknown) => ({ id: 1, descriptor, destroy() {} }),
    createUniforms() {
      const u = { set: () => u, flush() {}, destroy() {} };
      return u;
    },
    createSurface: () => ({
      resize() {},
      beginFrame() {
        state.frames++;
        return { setViewport() {}, setScissor() {}, draw() {}, end() {} };
      },
      destroy() {},
    }),
    onLost: () => () => {},
    destroy: () => void state.destroyed++,
  };
  return { device: device as unknown as GpuDevice, state };
}

/** Runs `startChartWorker` against a fake worker scope; `deviceReady` resolves the backend's device. */
function worker() {
  const posted: FromWorker[] = [];
  const scope = globalThis as unknown as { onmessage: ((e: { data: ToWorker }) => void) | null; postMessage: (m: FromWorker) => void };
  scope.postMessage = (m) => void posted.push(m);
  let resolve!: (d: GpuDevice) => void;
  const fake = fakeDevice();
  const backend: GpuBackend = { type: 'webgl2', isSupported: () => true, createDevice: () => new Promise<GpuDevice>((r) => (resolve = r)) };
  const setup = vi.fn();
  startChartWorker({ series: [], backends: [backend], setup });
  const send = (m: ToWorker) => scope.onmessage!({ data: m });
  const init = () =>
    send({ type: 'init', canvas: new FakeOffscreenCanvas(100, 80) as unknown as OffscreenCanvas, width: 100, height: 80, dpr: 1, options: { series: [] } as never });
  return { posted, send, init, setup, fake, deviceReady: () => resolve(fake.device) };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('OffscreenCanvas', FakeOffscreenCanvas);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  delete (globalThis as { onmessage?: unknown }).onmessage;
  delete (globalThis as { postMessage?: unknown }).postMessage;
});

describe('worker runtime', () => {
  it('dispose before the device resolves destroys it and never starts', async () => {
    const w = worker();
    w.init();
    w.send({ type: 'dispose' });
    w.deviceReady();
    await vi.advanceTimersByTimeAsync(100);
    expect(w.fake.state.destroyed).toBe(1);
    expect(w.fake.state.frames).toBe(0);
    expect(w.setup).not.toHaveBeenCalled();
    expect(w.posted.some((m) => m.type === 'ready' || m.type === 'error')).toBe(false);
  });

  it('dispose cancels the frame loop and destroys the device', async () => {
    const w = worker();
    w.init();
    w.deviceReady();
    await vi.advanceTimersByTimeAsync(0);
    expect(w.posted.some((m) => m.type === 'ready')).toBe(true);
    expect(w.setup).toHaveBeenCalledTimes(1);
    // A frame is pending: dispose must cancel it.
    w.send({ type: 'resize', width: 120, height: 80, dpr: 1 });
    w.send({ type: 'dispose' });
    const frames = w.fake.state.frames;
    await vi.advanceTimersByTimeAsync(200);
    expect(w.fake.state.frames).toBe(frames);
    expect(w.fake.state.destroyed).toBe(1);
    expect(w.fake.state.buffers).toBe(0);
  });
});

describe('worker protocol', () => {
  it('lists typed-array buffers for transfer once each, skipping shared and empty ones', () => {
    const positions = new Float32Array(8);
    const shared = typeof SharedArrayBuffer !== 'undefined' ? new Float32Array(new SharedArrayBuffer(16)) : new Float32Array(0);
    const options = { series: [{ positions, again: new Uint8Array(positions.buffer) }, { data: [1, 2], other: new Float64Array(2), shared, empty: new Float32Array(0) }] };
    const list = transferables(options);
    expect(list).toHaveLength(2);
    expect(list).toContain(positions.buffer);
  });
});
