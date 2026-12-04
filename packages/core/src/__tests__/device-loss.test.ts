import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BackendType, GpuBackend, GpuDevice } from '@rsc-gl/gpu';
import { RenderEngine, type Renderable } from '../engine/render-engine';

/** A fake device whose loss the test triggers. */
function fakeDevice(type: BackendType) {
  const callbacks = new Set<(reason: string) => void>();
  const device = {
    type,
    lost: false,
    onLost(cb: (reason: string) => void) {
      callbacks.add(cb);
      return () => callbacks.delete(cb);
    },
    destroy() {},
    lose(reason = 'test loss') {
      device.lost = true;
      for (const cb of callbacks) cb(reason);
    },
  };
  return device;
}
type FakeDevice = ReturnType<typeof fakeDevice>;

function fakeBackend(type: BackendType, opts: { fail?: () => boolean } = {}) {
  const created: FakeDevice[] = [];
  const backend: GpuBackend = {
    type,
    isSupported: () => true,
    createDevice: async () => {
      if (opts.fail?.()) throw new Error(`${type} unavailable`);
      const d = fakeDevice(type);
      created.push(d);
      return d as unknown as GpuDevice;
    },
  };
  return { backend, created };
}

function member() {
  const devices: GpuDevice[] = [];
  const failures: Error[] = [];
  const m: Renderable = {
    renderFrame: () => false,
    onDeviceChanged: (d) => void devices.push(d),
    onDeviceFailed: (e) => void failures.push(e),
  };
  return { m, devices, failures };
}

let engineSeq = 0;
/** Engines are cached per configuration; a unique `prefer` value gives each test its own. */
function engine(backends: GpuBackend[]) {
  return RenderEngine.get({ backends, prefer: `t${engineSeq++}` as BackendType });
}

const flush = async (ms = 10_000) => {
  for (let i = 0; i < 20; i++) {
    await vi.advanceTimersByTimeAsync(ms / 20);
  }
};

describe('device loss recovery', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('recreates the device after a loss and hands it to every member', async () => {
    const gpu = fakeBackend('webgpu');
    const e = engine([gpu.backend]);
    const a = member();
    const b = member();
    e.add(a.m);
    e.add(b.m);
    await e.getDevice();
    gpu.created[0].lose();
    await flush();
    expect(gpu.created).toHaveLength(2);
    expect(a.devices).toEqual([gpu.created[1]]);
    expect(b.devices).toEqual([gpu.created[1]]);
  });

  it('switches to the next backend after repeated losses instead of looping', async () => {
    const gpu = fakeBackend('webgpu');
    const gl = fakeBackend('webgl2');
    const e = engine([gpu.backend, gl.backend]);
    const a = member();
    e.add(a.m);
    await e.getDevice();
    for (let i = 0; i < 3; i++) {
      gpu.created.at(-1)!.lose();
      await flush();
    }
    expect(gpu.created.length).toBe(3);
    expect(gl.created.length).toBe(1);
    expect(a.devices.at(-1)!.type).toBe('webgl2');
    // New charts on this engine also get the working backend.
    expect((await e.getDevice()).type).toBe('webgl2');
  });

  it('one member failing to move does not stop the others', async () => {
    const gpu = fakeBackend('webgpu');
    const e = engine([gpu.backend]);
    const bad: Renderable = {
      renderFrame: () => false,
      onDeviceChanged: () => {
        throw new Error('boom');
      },
    };
    const good = member();
    e.add(bad);
    e.add(good.m);
    await e.getDevice();
    gpu.created[0].lose();
    await flush();
    expect(good.devices).toHaveLength(1);
  });

  it('gives up after a few failed attempts and tells members', async () => {
    let failing = false;
    const gpu = fakeBackend('webgpu', { fail: () => failing });
    const e = engine([gpu.backend]);
    const a = member();
    e.add(a.m);
    await e.getDevice();
    failing = true;
    gpu.created[0].lose();
    await flush(30_000);
    expect(a.devices).toHaveLength(0);
    expect(a.failures).toHaveLength(1);
    expect(gpu.created).toHaveLength(1);
  });
});
