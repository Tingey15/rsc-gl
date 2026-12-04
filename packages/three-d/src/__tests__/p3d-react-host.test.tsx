// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { options3DEqual } from '../react';
import { Chart3D, type Chart3DOptions } from '../chart3d';
import { RenderEngine } from '@rsc-gl/core';
import type { GpuDevice } from '@rsc-gl/gpu';

describe('Chart3DHost options comparison', () => {
  it('compares structure, not serialized text', () => {
    const a = { type: 'bar', x: ['a'], z: ['r'], values: [[1]], camera: { azimuth: 30 } };
    expect(options3DEqual(a, { ...a, camera: { azimuth: 30 } })).toBe(true);
    expect(options3DEqual(a, { ...a, camera: { azimuth: 31 } })).toBe(false);
    expect(options3DEqual(a, { ...a, values: [[2]] })).toBe(false);
  });

  it('compares typed arrays and large arrays by reference (no walk, no serialization)', () => {
    const big = Array.from({ length: 50_000 }, (_, i) => ({ x: i, y: i, z: i }));
    const typed = new Float32Array(10);
    const o = { type: 'scatter', series: [{ label: 's', data: big, extra: typed }] };
    expect(options3DEqual(o, { type: 'scatter', series: [{ label: 's', data: big, extra: typed }] })).toBe(true);
    expect(options3DEqual(o, { type: 'scatter', series: [{ label: 's', data: [...big], extra: typed }] })).toBe(false);
    expect(options3DEqual(o, { type: 'scatter', series: [{ label: 's', data: big, extra: new Float32Array(10) }] })).toBe(false);
  });

  it('ignores callback identity, compares surface values by identity and formatters by code', () => {
    const values = (x: number, z: number) => x + z;
    const base = { type: 'surface', xs: [0, 1], zs: [0, 1], values, onItemClick: () => 1, xAxis: { format: (v: number | string) => `${v}` } };
    expect(options3DEqual(base, { ...base, onItemClick: () => 2, xAxis: { format: (v: number | string) => `${v}` } })).toBe(true);
    expect(options3DEqual(base, { ...base, values: (x: number, z: number) => x + z })).toBe(false);
    expect(options3DEqual(base, { ...base, xAxis: { format: (v: number | string) => `${v}%` } })).toBe(false);
  });
});

describe('Chart3D.syncCallbacks', () => {
  beforeEach(() => {
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        disconnect() {}
      },
    );
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => new Proxy({}, { get: () => () => ({}), set: () => true }) as never);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('hands over nested callbacks such as axis formatters, and drops removed ones', () => {
    const engine = Object.create(RenderEngine.prototype) as RenderEngine;
    Object.assign(engine, { add() {}, remove() {}, invalidate() {}, getDevice: () => new Promise<GpuDevice>(() => {}) });
    const host = document.createElement('div');
    const first = { type: 'bar', x: ['a'], z: ['r'], values: [[1]], onItemClick: vi.fn(), xAxis: { label: 'X', format: () => 'old' } } as Chart3DOptions;
    const c = new Chart3D(host, first, engine);
    const fmt = () => 'new';
    c.syncCallbacks({ type: 'bar', x: ['a'], z: ['r'], values: [[1]], xAxis: { label: 'X', format: fmt } } as Chart3DOptions);
    const o = (c as unknown as { options: Chart3DOptions }).options;
    expect(o.xAxis?.format).toBe(fmt);
    expect(o.onItemClick).toBeUndefined();
    c.destroy();
  });
});
