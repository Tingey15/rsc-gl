import { vi } from 'vitest';
import type { BackendType, GpuBackend, GpuDevice } from '@rsc-gl/gpu';
import { RenderEngine } from '../engine/render-engine';

/**
 * Test harness for whole charts in jsdom: a fake GPU device that records uploads and draws, a stub
 * Canvas2D context, fixed element sizes and a manual requestAnimationFrame queue.
 */

export interface DrawRecord {
  label: string;
  uniforms: Record<string, number[]>;
  instances: number;
}

export function fakeGpuDevice() {
  const stats = { bufferWrites: 0, bytesWritten: 0, draws: [] as DrawRecord[], frames: 0 };
  const pass = {
    setViewport() {},
    setScissor() {},
    draw(call: { pipeline: { descriptor: { label?: string } }; uniforms: { values: Record<string, number[]> }; instanceCount?: number; vertexCount?: number }) {
      stats.draws.push({ label: call.pipeline.descriptor.label ?? '', uniforms: { ...call.uniforms.values }, instances: call.instanceCount ?? call.vertexCount ?? 0 });
    },
    end() {},
  };
  const device = {
    type: 'webgl2',
    lost: false,
    limits: { maxTextureSize: 8192, maxInstances: 1 << 24 },
    createSurface: () => ({
      resize() {},
      beginFrame: () => {
        stats.frames++;
        return pass;
      },
      destroy() {},
    }),
    createPipeline: (descriptor: unknown) => ({ descriptor, destroy() {} }),
    createUniforms: () => {
      const values: Record<string, number[]> = {};
      const u = {
        values,
        set(name: string, v: number | ArrayLike<number>) {
          values[name] = typeof v === 'number' ? [v] : Array.from(v);
          return u;
        },
        flush() {},
        destroy() {},
      };
      return u;
    },
    createBuffer: () => ({
      write(d: ArrayBufferView) {
        stats.bufferWrites++;
        stats.bytesWritten += d.byteLength ?? 0;
      },
      destroy() {},
    }),
    onLost: () => () => {},
    destroy() {},
  };
  return { device: device as unknown as GpuDevice, stats };
}

let seq = 0;
/** An engine of its own (engines are cached per configuration) whose device is `device`. */
export function engineFor(device: GpuDevice): RenderEngine {
  const backend: GpuBackend = { type: 'webgl2', isSupported: () => true, createDevice: async () => device };
  return RenderEngine.get({ backends: [backend], prefer: `p4a-${seq++}` as BackendType });
}

/** A Canvas2D stand-in: every method is a no-op, `measureText` is 6 px per character. */
function context2d(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const state: Record<string | symbol, unknown> = {
    canvas,
    globalAlpha: 1,
    lineWidth: 1,
    font: '10px sans-serif',
    fillStyle: '#000',
    strokeStyle: '#000',
    textAlign: 'start',
    textBaseline: 'alphabetic',
    measureText: (t: string) => ({ width: String(t).length * 6, actualBoundingBoxAscent: 8, actualBoundingBoxDescent: 2 }),
    createLinearGradient: () => ({ addColorStop() {} }),
    createRadialGradient: () => ({ addColorStop() {} }),
    createPattern: () => null,
    getImageData: (_x: number, _y: number, w: number, h: number) => ({ data: new Uint8ClampedArray(Math.max(1, w * h * 4)), width: w, height: h }),
    getTransform: () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }),
    getLineDash: () => [],
    isPointInPath: () => false,
  };
  return new Proxy(state, {
    get(t, p) {
      if (p in t) return t[p];
      return () => {};
    },
    set(t, p, v) {
      t[p] = v;
      return true;
    },
  }) as unknown as CanvasRenderingContext2D;
}

export interface Frames {
  /** Runs the animation frame callbacks queued so far (one browser frame). */
  run(): void;
  /** Number of callbacks waiting. */
  readonly pending: number;
}

/**
 * Installs the stubs: element sizes (`width` x `height`), the 2D context, ResizeObserver and a manual
 * requestAnimationFrame. Returns the frame driver; `vi.restoreAllMocks()` / `vi.unstubAllGlobals()` undo it.
 */
export function installDom(width = 600, height = 400): Frames {
  const rect = { left: 0, top: 0, right: width, bottom: height, width, height, x: 0, y: 0, toJSON() {} } as DOMRect;
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(rect);
  Object.defineProperty(HTMLElement.prototype, 'offsetWidth', { configurable: true, get: () => width });
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { configurable: true, get: () => height });
  const contexts = new WeakMap<HTMLCanvasElement, CanvasRenderingContext2D>();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
    let g = contexts.get(this);
    if (!g) contexts.set(this, (g = context2d(this)));
    return g as never;
  });
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  let queue: FrameRequestCallback[] = [];
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    queue.push(cb);
    return queue.length;
  });
  vi.stubGlobal('cancelAnimationFrame', () => {});
  return {
    run() {
      const now = performance.now();
      const list = queue;
      queue = [];
      for (const cb of list) cb(now);
    },
    get pending() {
      return queue.length;
    },
  };
}

/** Waits for promise callbacks (the device promise) to settle. */
export const tick = async (n = 5) => {
  for (let i = 0; i < n; i++) await new Promise((r) => setTimeout(r, 0));
};
