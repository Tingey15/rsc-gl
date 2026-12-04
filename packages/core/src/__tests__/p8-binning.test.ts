import { describe, expect, it, vi } from 'vitest';
import type { ComputeDescriptor, GpuDevice } from '@rsc-gl/gpu';
import {
  BIN2D_WGSL,
  BIN_WORKER_SRC,
  binIndexer,
  binPoints2D,
  binPoints2DSync,
  gridEdges,
  usesGpuBinning,
  type BinGrid2D,
  type BinPoints2D,
} from '../data/gpu-binning';
import { binValues2D, histogram2dSeries } from '../series/histogram2d';
import { heatmapSeries } from '../series/cartesian-extra';

const F = Math.fround;
/** WGSL `round`: halfway cases to even. */
const roundEven = (v: number) => {
  const r = Math.round(v);
  return r - v === 0.5 && r % 2 !== 0 ? r - 1 : r;
};

/**
 * A device whose `compute` runs BIN2D_WGSL's logic in JavaScript with 32-bit float arithmetic (every
 * operation rounded with Math.fround). `jitter` adds a relative error to the float math, as a GPU
 * that is not correctly rounded would.
 */
function fakeDevice(jitter = 0) {
  let seed = 7;
  const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
  const j = (v: number) => (jitter ? F(v * (1 + rand() * jitter)) : v);
  const calls: ComputeDescriptor[] = [];
  const compute = vi.fn(async (desc: ComputeDescriptor): Promise<ArrayBuffer[]> => {
    calls.push(desc);
    expect(desc.wgsl).toBe(BIN2D_WGSL);
    const [dataB, binsB, ambB, parB] = desc.buffers;
    const src = dataB.data as Uint32Array;
    const words = new Uint32Array(src.buffer, src.byteOffset, src.length);
    const floats = new Float32Array(src.buffer, src.byteOffset, src.length);
    const pu = parB.data as Uint32Array;
    const pf = new Float32Array(pu.buffer, pu.byteOffset, 16);
    const [x0, sx, xLo, xHi, y0, sy, yLo, yHi] = pf;
    const [nx, ny, count, cap, stride, xOff, yOff] = pu.slice(8, 15);
    const base = pf[15];
    const bins = new Uint32Array(Math.max(4, binsB.byteLength! / 4));
    const amb = new Uint32Array(Math.max(4, ambB.byteLength! / 4));
    const cell = (k: number, o: number, s: number, lo: number, hi: number, n: number) => {
      if ((words[k] & 0x7f800000) === 0x7f800000) return -1;
      const v = floats[k];
      if (v < lo || v > hi) return -1;
      const f = j(F(j(F(v - o)) * s));
      const m = F(base + F(F(F(F(Math.abs(v) + Math.abs(o)) * s) + Math.abs(f)) * F(3.6e-7)));
      const r = roundEven(f);
      if (Math.abs(F(f - r)) <= m) return r < 0 || r > n ? -1 : -2;
      const c = Math.floor(f);
      return c < 0 || c >= n ? -1 : c;
    };
    for (let i = 0; i < count; i++) {
      const a = cell(i * stride + xOff, x0, sx, xLo, xHi, nx);
      if (a === -1) continue;
      const b = cell(i * stride + yOff, y0, sy, yLo, yHi, ny);
      if (b === -1) continue;
      if (a === -2 || b === -2) {
        const k = amb[0]++;
        if (k < cap) amb[k + 1] = i;
        continue;
      }
      bins[b * nx + a]++;
    }
    return [bins.buffer, amb.buffer];
  });
  return { device: { compute } as unknown as GpuDevice, calls, compute };
}

const rng = (seed: number) => () => ((seed = (seed * 48271) % 2147483647) / 2147483647);

function cloud(n: number, seed = 3, scale = 10): { x: Float64Array; y: Float64Array } {
  const r = rng(seed);
  const x = new Float64Array(n);
  const y = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    x[i] = (r() - 0.5) * scale * 2.2;
    y[i] = (r() * r() - 0.3) * scale * 2.2;
  }
  return { x, y };
}

const grid: BinGrid2D = { x0: -10, x1: 10, y0: -10, y1: 10, nx: 64, ny: 48 };

async function parity(points: BinPoints2D, g: BinGrid2D | { xEdges: Float64Array; yEdges: Float64Array }, jitter = 0) {
  const { device, compute } = fakeDevice(jitter);
  const cpu = binPoints2DSync(points, g);
  const gpu = await binPoints2D(device, points, g, { mode: 'gpu' });
  expect(compute).toHaveBeenCalled();
  expect(gpu.nx).toBe(cpu.nx);
  expect(gpu.ny).toBe(cpu.ny);
  expect(Array.from(gpu.counts)).toEqual(Array.from(cpu.counts));
  expect(gpu.total).toBe(cpu.total);
  return { cpu, gpu };
}

describe('2D binning: CPU reference', () => {
  it('uses half-open bins with the top edge in the last bin, and skips the rest', () => {
    const r = binPoints2DSync({ x: [0, 0.999, 1, 2, 2.0000001, -0.0001, NaN, Infinity, 1], y: [0, 0, 0, 2, 0, 0, 0, 0, NaN] }, { x0: 0, x1: 2, y0: 0, y1: 2, nx: 2, ny: 2 });
    // (0,0) (0.999,0) → cell 0; (1,0) → cell 1; (2,2) → last cell; the rest are outside or not numbers.
    expect(Array.from(r.counts)).toEqual([2, 1, 0, 1]);
    expect(r.total).toBe(4);
    expect(r.backend).toBe('cpu');
  });

  it('matches the 2D histogram for the same edges', () => {
    const { x, y } = cloud(20000);
    const h = binValues2D(x, y, { bins: 17 });
    const r = binPoints2DSync({ x, y }, { xEdges: h.xEdges, yEdges: h.yEdges });
    expect(Array.from(r.counts)).toEqual(Array.from(h.counts));
  });

  it('reads interleaved positions the same as separate arrays', () => {
    const { x, y } = cloud(5000);
    const pos = new Float64Array(10000);
    for (let i = 0; i < 5000; i++) [pos[2 * i], pos[2 * i + 1]] = [x[i], y[i]];
    expect(Array.from(binPoints2DSync({ positions: pos }, grid).counts)).toEqual(Array.from(binPoints2DSync({ x, y }, grid).counts));
  });

  it('places values exactly on even and uneven edges', () => {
    const e = gridEdges(0, 1, 10);
    const ix = binIndexer(e);
    for (let k = 0; k < 10; k++) expect(ix(e[k])).toBe(k);
    expect(ix(1)).toBe(9);
    expect(ix(1 + 1e-12)).toBe(-1);
    const uneven = binIndexer([0, 1, 5, 6]);
    expect([0, 0.5, 1, 4.99, 5, 6, 6.1].map(uneven)).toEqual([0, 0, 1, 1, 2, 2, -1]);
  });
});

describe('2D binning: GPU path matches the CPU exactly', () => {
  it('random points, separate arrays and interleaved 32-bit positions', async () => {
    const { x, y } = cloud(60000);
    await parity({ x, y }, grid);
    const pos = new Float32Array(120000);
    for (let i = 0; i < 60000; i++) [pos[2 * i], pos[2 * i + 1]] = [x[i], y[i]];
    const { gpu } = await parity({ positions: pos }, grid);
    expect(gpu.backend).toBe('gpu');
  });

  it('points on every edge, on the outer edges and one rounding step either side', async () => {
    const xs: number[] = [];
    const ys: number[] = [];
    const ex = gridEdges(grid.x0, grid.x1, grid.nx);
    const ey = gridEdges(grid.y0, grid.y1, grid.ny);
    const near = (v: number) => [v, v + Math.abs(v || 1) * 2.3e-16, v - Math.abs(v || 1) * 2.3e-16, F(v), v + 1e-7, v - 1e-7];
    const someX = ex.filter((_, k) => k % 4 === 0 || k === ex.length - 1);
    for (const a of someX) for (const vx of near(a)) for (const b of [ey[0], ey[7], ey[ey.length - 1], 0.123]) for (const vy of near(b)) (xs.push(vx), ys.push(vy));
    const { gpu, cpu } = await parity({ x: xs, y: ys }, grid);
    // Points on edges are handed back to the CPU and placed exactly; the counts are still the GPU's.
    expect(gpu.backend).toBe('gpu');
    expect(cpu.total).toBeGreaterThan(1000);
  });

  it('skips NaN and infinite values (and finite values beyond 32-bit range)', async () => {
    const { x, y } = cloud(9000);
    for (let i = 0; i < 9000; i += 7) x[i] = NaN;
    for (let i = 3; i < 9000; i += 11) y[i] = i % 2 ? Infinity : -Infinity;
    x[5] = 1e300;
    const { cpu } = await parity({ x, y }, grid);
    expect(cpu.total).toBeLessThan(9000 - 1286 - 818);
  });

  it('counts millions of points across dispatches (large counts)', async () => {
    const n = (1 << 22) + 150_000;
    const pos = new Float32Array(2 * n);
    const r = rng(11);
    for (let i = 0; i < n; i++) {
      // Most points in one cell: counts far past 16 bits, across two dispatches.
      const hot = i % 10 !== 0;
      pos[2 * i] = hot ? 1.1 + r() * 0.1 : (r() - 0.5) * 20;
      pos[2 * i + 1] = hot ? 2.2 + r() * 0.1 : (r() - 0.5) * 20;
    }
    const { device, compute } = fakeDevice();
    const g: BinGrid2D = { x0: -10, x1: 10, y0: -10, y1: 10, nx: 20, ny: 20 };
    const gpu = await binPoints2D(device, { positions: pos }, g, { mode: 'gpu' });
    expect(compute).toHaveBeenCalledTimes(2);
    const cpu = binPoints2DSync({ positions: pos }, g);
    expect(Array.from(gpu.counts)).toEqual(Array.from(cpu.counts));
    expect(Math.max(...gpu.counts)).toBeGreaterThan(3_000_000);
    expect(gpu.total).toBe(n);
  }, 60_000);

  it('stays exact on a GPU whose float math is a few units off', async () => {
    const { x, y } = cloud(40000, 5);
    await parity({ x, y }, grid, 2 ** -22);
  });

  it('stays exact far from zero (timestamps binned by the hour)', async () => {
    const t0 = Date.UTC(2026, 0, 1);
    const n = 30000;
    const r = rng(2);
    const x = Float64Array.from({ length: n }, (_, i) => t0 + Math.floor(r() * 72) * 3_600_000 + (i % 5 === 0 ? 0 : r() * 3_600_000));
    const y = Float64Array.from({ length: n }, () => r() * 100);
    await parity({ x, y }, { x0: t0, x1: t0 + 72 * 3_600_000, y0: 0, y1: 100, nx: 72, ny: 10 });
  });

  it('matches the histogram bins (nice edges)', async () => {
    const { x, y } = cloud(30000, 9);
    const h = binValues2D(x, y, { bins: 25 });
    await parity({ x, y }, { xEdges: h.xEdges, yEdges: h.yEdges });
  });

  it('falls back to the CPU when too many points sit on edges', async () => {
    const n = 50000;
    const x = Float64Array.from({ length: n }, (_, i) => i % 100);
    const y = Float64Array.from({ length: n }, (_, i) => (i * 7) % 100);
    const { device, compute } = fakeDevice();
    const g: BinGrid2D = { x0: 0, x1: 100, y0: 0, y1: 100, nx: 100, ny: 100 };
    const r = await binPoints2D(device, { x, y }, g, { mode: 'gpu' });
    expect(compute).toHaveBeenCalled();
    expect(r.backend).toBe('cpu');
    expect(Array.from(r.counts)).toEqual(Array.from(binPoints2DSync({ x, y }, g).counts));
  });

  it('falls back to the CPU when the dispatch fails', async () => {
    const device = { compute: vi.fn(async () => Promise.reject(new Error('device lost'))) } as unknown as GpuDevice;
    const { x, y } = cloud(1000);
    const r = await binPoints2D(device, { x, y }, grid, { mode: 'gpu' });
    expect(r.backend).toBe('cpu');
    expect(r.total).toBe(binPoints2DSync({ x, y }, grid).total);
  });
});

describe('2D binning: choosing the backend', () => {
  const { device } = fakeDevice();
  const webgl2 = {} as GpuDevice;
  it('auto uses the GPU from the threshold, only on devices that compute and grids floats can place', () => {
    expect(usesGpuBinning(device, 300_000, grid)).toBe(true);
    expect(usesGpuBinning(device, 1000, grid)).toBe(false);
    expect(usesGpuBinning(device, 1000, grid, { gpuThreshold: 500 })).toBe(true);
    expect(usesGpuBinning(device, 1000, grid, { mode: 'gpu' })).toBe(true);
    expect(usesGpuBinning(device, 300_000, grid, { mode: 'cpu' })).toBe(false);
    expect(usesGpuBinning(webgl2, 300_000, grid, { mode: 'gpu' })).toBe(false);
    expect(usesGpuBinning(null, 300_000, grid, { mode: 'gpu' })).toBe(false);
    // Uneven edges, and bins too narrow for their distance from zero.
    expect(usesGpuBinning(device, 10, { xEdges: Float64Array.of(0, 1, 5, 6), yEdges: gridEdges(0, 1, 4) }, { mode: 'gpu' })).toBe(false);
    expect(usesGpuBinning(device, 10, { x0: 1e9, x1: 1e9 + 1, y0: 0, y1: 1, nx: 100, ny: 1 }, { mode: 'gpu' })).toBe(false);
  });

  it('never dispatches in cpu mode or on devices without compute', async () => {
    const f = fakeDevice();
    const { x, y } = cloud(400_000);
    expect((await binPoints2D(f.device, { x, y }, grid, { mode: 'cpu' })).backend).toBe('cpu');
    expect((await binPoints2D(webgl2, { x, y }, grid)).backend).toBe('cpu');
    expect(f.compute).not.toHaveBeenCalled();
    expect((await binPoints2D(f.device, { x, y }, grid)).backend).toBe('gpu');
  });
});

describe('2D binning: worker', () => {
  it('runs the same loop in the worker as on the main thread', () => {
    const self: { onmessage?: (e: { data: unknown }) => void; postMessage: (m: { counts: Uint32Array; total: number }) => void } = { postMessage: () => {} };
    new Function('self', BIN_WORKER_SRC)(self);
    const { x, y } = cloud(20000, 4);
    x[3] = NaN;
    x[4] = 10;
    y[4] = -10;
    let got: { counts: Uint32Array; total: number } | null = null;
    self.postMessage = (m) => (got = m);
    const h = binValues2D(x, y, { bins: 13 });
    for (const [init, edges] of [
      [{ x, y }, { xEdges: h.xEdges, yEdges: h.yEdges }],
      [{ positions: Float64Array.from({ length: 40000 }, (_, i) => (i % 2 ? y[i >> 1] : x[i >> 1])) }, { xEdges: gridEdges(-10, 10, 64), yEdges: gridEdges(-10, 10, 48) }],
    ] as const) {
      self.onmessage!({ data: init });
      self.onmessage!({ data: { id: 1, ...edges } });
      const ref = binPoints2DSync({ x, y }, edges);
      expect(Array.from(got!.counts)).toEqual(Array.from(ref.counts));
      expect(got!.total).toBe(ref.total);
    }
  });
});

const nctx = (extra: object = {}) => {
  let i = 0;
  return { nextColor: () => '#3b6fe0', scheme: 'light' as const, nextIndex: () => i++, isHidden: () => false, axisData: () => undefined, ...extra };
};

describe('2D histogram and heatmap: binning option', () => {
  const { x, y } = cloud(3000, 8);
  const counts = (s: { points: { datum?: unknown }[] }) => s.points.map((p) => (p.datum as { count: number }).count);

  it('histogram2d bins on the GPU after layout, then lays out again with identical cells', async () => {
    const f = fakeDevice();
    const relayout = vi.fn();
    const opts = { type: 'histogram2d', x, y, bins: 20, binning: 'gpu' } as const;
    const cpu = histogram2dSeries.normalize({ ...opts, binning: 'cpu' } as never, nctx({ device: f.device, relayout }) as never)[0];
    expect(f.compute).not.toHaveBeenCalled();
    // First layout: the job starts; nothing to show yet.
    const first = histogram2dSeries.normalize(opts as never, nctx({ device: f.device, relayout }) as never)[0];
    expect(first.points.length).toBe(0);
    await vi.waitFor(() => expect(relayout).toHaveBeenCalledTimes(1));
    const second = histogram2dSeries.normalize(opts as never, nctx({ device: f.device, relayout }) as never)[0];
    expect(f.compute).toHaveBeenCalledTimes(1);
    expect(second.points.map((p) => p.key)).toEqual(cpu.points.map((p) => p.key));
    expect(counts(second)).toEqual(counts(cpu));
    // Cached: later layouts (resize, hover) do not dispatch again.
    histogram2dSeries.normalize(opts as never, nctx({ device: f.device, relayout }) as never);
    expect(f.compute).toHaveBeenCalledTimes(1);
    expect(relayout).toHaveBeenCalledTimes(1);
  });

  it('histogram2d stays on the CPU without a relayout hook or below the auto threshold', () => {
    const f = fakeDevice();
    histogram2dSeries.normalize({ type: 'histogram2d', x, y, bins: 20, binning: 'gpu' } as never, nctx({ device: f.device }) as never);
    histogram2dSeries.normalize({ type: 'histogram2d', x, y, bins: 20 } as never, nctx({ device: f.device, relayout: () => {} }) as never);
    expect(f.compute).not.toHaveBeenCalled();
  });

  it('heatmap counts raw points into band cells, highest y row first', () => {
    const [s] = heatmapSeries.normalize({ type: 'heatmap', x: [0.5, 0.5, 1.5, 1.9, 5], y: [0.5, 0.5, 1.5, 0.1, 5], bins: [0, 1, 2], domainX: [0, 2], domainY: [0, 2] } as never, nctx() as never);
    expect(s.points.map((p) => [p.x, p.label, p.y])).toEqual([
      ['0–1', '1–2', 0],
      ['1–2', '1–2', 1],
      ['0–1', '0–1', 2],
      ['1–2', '0–1', 1],
    ]);
  });

  it('heatmap bins rows when bins is set, on the GPU with the same counts', async () => {
    const rows = Array.from({ length: x.length }, (_, i) => ({ a: x[i], b: y[i] }));
    const f = fakeDevice();
    const relayout = vi.fn();
    const opts = { type: 'heatmap', data: rows, xField: 'a', yField: 'b', bins: 8, binning: 'gpu' };
    const cpu = heatmapSeries.normalize({ ...opts, binning: 'cpu' } as never, nctx() as never)[0];
    heatmapSeries.normalize(opts as never, nctx({ device: f.device, relayout }) as never);
    await vi.waitFor(() => expect(relayout).toHaveBeenCalled());
    const gpu = heatmapSeries.normalize(opts as never, nctx({ device: f.device, relayout }) as never)[0];
    expect(gpu.points.map((p) => [p.key, p.y])).toEqual(cpu.points.map((p) => [p.key, p.y]));
    expect(cpu.points.reduce((a, p) => a + (p.y ?? 0), 0)).toBe(x.length);
  });
});
