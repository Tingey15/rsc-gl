// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RenderEngine } from '@rsc-gl/core';
import type { GpuDevice } from '@rsc-gl/gpu';
import { Chart3D, type Chart3DOptions, type Item3D } from '../chart3d';

/** An engine whose device never arrives (input handling needs none), or arrives on demand. */
function fakeEngine() {
  const engine = Object.create(RenderEngine.prototype) as RenderEngine;
  Object.assign(engine, {
    add: () => {},
    remove: () => {},
    invalidate: () => {},
    getDevice: () => new Promise<GpuDevice>(() => {}),
  });
  return engine;
}

function fakeDevice(type: 'webgl2' | 'webgpu') {
  const surface = { resize() {}, destroy() {}, beginFrame: () => ({ setViewport() {}, setScissor() {}, draw() {}, end() {} }) };
  return { type, limits: { maxTextureSize: 8192 }, createSurface: vi.fn(() => surface) } as unknown as GpuDevice;
}

const BAR: Chart3DOptions = { type: 'bar', x: ['a', 'b'], z: ['r'], values: [[1, 2]] };

let host: HTMLElement;
let charts: Chart3D[] = [];
function make(options: Partial<Chart3DOptions> = {}): Chart3D {
  const c = new Chart3D(host, { ...BAR, ...options } as Chart3DOptions, fakeEngine());
  charts.push(c);
  return c;
}

function pointer(type: string, id: number, x: number, y: number, extra: Record<string, unknown> = {}): Event {
  const e = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y });
  Object.defineProperty(e, 'pointerId', { value: id });
  Object.defineProperty(e, 'pointerType', { value: extra.pointerType ?? 'touch' });
  return e;
}

const wheel = (init: WheelEventInit) => new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: 100, ...init });

beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  // The glyph atlas wants a 2D context; jsdom has none.
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => new Proxy({}, { get: () => () => ({}), set: () => true }) as never);
  host = document.createElement('div');
  document.body.append(host);
});

afterEach(() => {
  for (const c of charts) c.destroy();
  charts = [];
  host.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('3D wheel zoom (focus or Ctrl / ⌘)', () => {
  it('lets the page scroll over an unfocused chart and shows the Ctrl hint', () => {
    const c = make();
    const d = c.cameraState.distance;
    const e = wheel({});
    c.root.dispatchEvent(e);
    expect(e.defaultPrevented).toBe(false);
    expect(c.cameraState.distance).toBe(d);
    const hint = c.root.querySelector<HTMLElement>('.rgl-wheel-hint');
    expect(hint?.textContent).toBe('Hold Ctrl (⌘ on Mac) and scroll to zoom');
    expect(hint?.style.opacity).toBe('1');
  });

  it('hides the hint again after a moment', () => {
    vi.useFakeTimers();
    const c = make();
    c.root.dispatchEvent(wheel({}));
    vi.advanceTimersByTime(2000);
    expect(c.root.querySelector<HTMLElement>('.rgl-wheel-hint')?.style.opacity).toBe('0');
  });

  it('zooms with Ctrl or ⌘ held', () => {
    const c = make();
    const d = c.cameraState.distance;
    const e = wheel({ ctrlKey: true, deltaY: -100 });
    c.root.dispatchEvent(e);
    expect(e.defaultPrevented).toBe(true);
    expect(c.cameraState.distance).toBeLessThan(d);
    const m = wheel({ metaKey: true, deltaY: 100 });
    c.root.dispatchEvent(m);
    expect(m.defaultPrevented).toBe(true);
  });

  it('zooms with the plain wheel once the chart has focus', () => {
    const c = make();
    c.root.focus();
    const d = c.cameraState.distance;
    const e = wheel({ deltaY: -100 });
    c.root.dispatchEvent(e);
    expect(e.defaultPrevented).toBe(true);
    expect(c.cameraState.distance).toBeLessThan(d);
  });

  it('does not block the page when the zoom is already at its limit', () => {
    const c = make();
    c.root.focus();
    for (let i = 0; i < 40; i++) c.root.dispatchEvent(wheel({ deltaY: 500 }));
    const e = wheel({ deltaY: 500 });
    c.root.dispatchEvent(e);
    expect(e.defaultPrevented).toBe(false);
  });

  it("'always' zooms an unfocused chart; false never zooms", () => {
    const a = make({ wheelZoom: 'always' });
    const d = a.cameraState.distance;
    const e = wheel({ deltaY: -100 });
    a.root.dispatchEvent(e);
    expect(e.defaultPrevented).toBe(true);
    expect(a.cameraState.distance).toBeLessThan(d);
    const off = make({ wheelZoom: false });
    const d2 = off.cameraState.distance;
    const f = wheel({ ctrlKey: true, deltaY: -100 });
    off.root.dispatchEvent(f);
    expect(f.defaultPrevented).toBe(false);
    expect(off.cameraState.distance).toBe(d2);
  });
});

describe('3D touch', () => {
  it('orbits with one finger, pinch-zooms with two, and continues with the remaining finger without a jump', () => {
    const c = make();
    const el = c.root;
    const az0 = c.cameraState.azimuth;
    el.dispatchEvent(pointer('pointerdown', 1, 100, 100));
    el.dispatchEvent(pointer('pointermove', 1, 110, 100));
    const az1 = c.cameraState.azimuth;
    expect(az1).toBeCloseTo(az0 - ((10 * 0.008) * 180) / Math.PI, 6);

    // Second finger: pinch outwards zooms in, the azimuth stays.
    el.dispatchEvent(pointer('pointerdown', 2, 210, 100));
    const d0 = c.cameraState.distance;
    el.dispatchEvent(pointer('pointermove', 2, 230, 100));
    expect(c.cameraState.distance).toBeLessThan(d0);
    expect(c.cameraState.azimuth).toBeCloseTo(az1, 6);
    // Pinching in zooms back out.
    const d1 = c.cameraState.distance;
    el.dispatchEvent(pointer('pointermove', 2, 200, 100));
    expect(c.cameraState.distance).toBeGreaterThan(d1);

    // Lift the first finger: the second keeps orbiting from where it is (no jump from the first finger's position).
    el.dispatchEvent(pointer('pointerup', 1, 110, 100));
    const az2 = c.cameraState.azimuth;
    el.dispatchEvent(pointer('pointermove', 2, 205, 100));
    expect(c.cameraState.azimuth).toBeCloseTo(az2 - ((5 * 0.008) * 180) / Math.PI, 6);
  });

  it('pointercancel and lost capture end the gesture', () => {
    const c = make();
    const el = c.root;
    el.dispatchEvent(pointer('pointerdown', 7, 100, 100));
    el.dispatchEvent(pointer('pointercancel', 7, 100, 100));
    const az = c.cameraState.azimuth;
    el.dispatchEvent(pointer('pointermove', 7, 160, 100));
    expect(c.cameraState.azimuth).toBe(az);

    el.dispatchEvent(pointer('pointerdown', 8, 100, 100));
    el.dispatchEvent(pointer('lostpointercapture', 8, 100, 100));
    el.dispatchEvent(pointer('pointermove', 8, 160, 100));
    expect(c.cameraState.azimuth).toBe(az);
  });
});

describe('3D click after orbit', () => {
  const item: Item3D = { seriesIndex: 0, dataIndex: 0, label: 'a', rows: [], color: '#000', anchor: { x: 0, y: 0 } };

  it('ignores the click that ends a drag of more than 4 px', () => {
    const onItemClick = vi.fn();
    const c = make({ picking: 'cpu', onItemClick });
    (c as unknown as { hit: () => Item3D }).hit = () => item;
    const el = c.root;
    el.dispatchEvent(pointer('pointerdown', 1, 100, 100, { pointerType: 'mouse' }));
    el.dispatchEvent(pointer('pointermove', 1, 130, 100, { pointerType: 'mouse' }));
    el.dispatchEvent(pointer('pointerup', 1, 130, 100, { pointerType: 'mouse' }));
    el.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 130, clientY: 100 }));
    expect(onItemClick).not.toHaveBeenCalled();

    // A plain click (a small wobble included) still clicks.
    el.dispatchEvent(pointer('pointerdown', 1, 100, 100, { pointerType: 'mouse' }));
    el.dispatchEvent(pointer('pointermove', 1, 102, 101, { pointerType: 'mouse' }));
    el.dispatchEvent(pointer('pointerup', 1, 102, 101, { pointerType: 'mouse' }));
    el.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 102, clientY: 101 }));
    expect(onItemClick).toHaveBeenCalledTimes(1);
  });

  it('ignores the click after a two-finger gesture', () => {
    const onItemClick = vi.fn();
    const c = make({ picking: 'cpu', onItemClick });
    (c as unknown as { hit: () => Item3D }).hit = () => item;
    const el = c.root;
    el.dispatchEvent(pointer('pointerdown', 1, 100, 100));
    el.dispatchEvent(pointer('pointerdown', 2, 120, 100));
    el.dispatchEvent(pointer('pointerup', 2, 120, 100));
    el.dispatchEvent(pointer('pointerup', 1, 100, 100));
    el.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 100, clientY: 100 }));
    expect(onItemClick).not.toHaveBeenCalled();
  });
});

describe('3D device pixel ratio', () => {
  it('re-arms a resolution query after every change and removes it on destroy', () => {
    const queries: { media: string; listeners: Set<() => void> }[] = [];
    vi.stubGlobal('matchMedia', (media: string) => {
      const q = { media, listeners: new Set<() => void>(), addEventListener: (_: string, f: () => void) => q.listeners.add(f), removeEventListener: (_: string, f: () => void) => q.listeners.delete(f) };
      queries.push(q);
      return q;
    });
    vi.stubGlobal('devicePixelRatio', 1);
    const c = make();
    const resize = vi.spyOn(c as unknown as { resize: () => void }, 'resize');
    expect(queries.at(-1)!.media).toBe('(resolution: 1dppx)');
    vi.stubGlobal('devicePixelRatio', 2);
    // A copy: the handler re-arms, removing itself from this set.
    for (const f of Array.from(queries.at(-1)!.listeners)) f();
    expect(resize).toHaveBeenCalledTimes(1);
    expect(queries[0].listeners.size).toBe(0);
    expect(queries.at(-1)!.media).toBe('(resolution: 2dppx)');
    expect(queries.at(-1)!.listeners.size).toBe(1);
    c.destroy();
    expect(queries.at(-1)!.listeners.size).toBe(0);
  });
});

describe('3D device changes', () => {
  it('shows a message when no GPU device can be created', () => {
    const c = make();
    c.onDeviceFailed(new Error('no adapter'));
    expect(c.root.querySelector('[role="status"].rgl-state3d')?.textContent).toBe('GPU rendering unavailable: no adapter');
    return c.ready();
  });

  it('swaps in a fresh canvas when the backend type changes', () => {
    const c = make();
    const before = c.root.querySelector('canvas')!;
    const gl = fakeDevice('webgl2');
    c.onDeviceChanged(gl);
    expect(c.root.querySelector('canvas')).toBe(before);
    expect(gl.createSurface).toHaveBeenCalledWith(before);
    const gpu = fakeDevice('webgpu');
    c.onDeviceChanged(gpu);
    const after = c.root.querySelector('canvas')!;
    expect(after).not.toBe(before);
    expect(before.isConnected).toBe(false);
    expect(gpu.createSurface).toHaveBeenCalledWith(after);
    expect(c.root.dataset.renderer).toBe('webgpu');
  });
});
