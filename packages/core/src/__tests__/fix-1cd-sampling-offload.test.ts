import { afterEach, describe, expect, it, vi } from 'vitest';
import { lttb, m4, minmax } from '../data/sampling';

describe('minmax with gaps', () => {
  it('keeps the real min and max of a bucket that starts with NaN', () => {
    // 4 buckets over x 0..19 (5 points each); bucket 1 starts with NaN.
    const xs = Array.from({ length: 20 }, (_, i) => i);
    const ys = [0, 1, 2, 3, 4, NaN, 50, -50, 7, 8, 0, 1, 2, 3, 4, 0, 1, 2, 3, 4];
    const idx = minmax(xs, ys, 4);
    expect(idx).toContain(6);
    expect(idx).toContain(7);
    // M4 keeps the bucket's first point (the gap) as well as its real extremes.
    expect(m4(xs, ys, 4)).toEqual(expect.arrayContaining([5, 6, 7]));
  });

  it('handles a bucket that holds only NaN', () => {
    const xs = Array.from({ length: 20 }, (_, i) => i);
    const ys = xs.map((i) => (i >= 5 && i < 10 ? NaN : i));
    const idx = minmax(xs, ys, 4);
    expect(idx[0]).toBe(0);
    expect(idx[idx.length - 1]).toBe(19);
    expect(idx.every((i, k) => k === 0 || i > idx[k - 1])).toBe(true);
  });
});

describe('decimateInWorker', () => {
  const realWorker = globalThis.Worker;
  afterEach(() => {
    if (realWorker) globalThis.Worker = realWorker;
    else delete (globalThis as { Worker?: unknown }).Worker;
    vi.resetModules();
  });

  const data = () => {
    const n = 2000;
    const xs = new Float64Array(n).map((_, i) => i * 0.5);
    const ys = new Float64Array(n).map((_, i) => Math.sin(i / 17) * 10 + (i % 13));
    return { xs, ys };
  };

  it('runs the requested algorithm without Workers', async () => {
    delete (globalThis as { Worker?: unknown }).Worker;
    const { decimateInWorker } = await import('../data/offload');
    const { xs, ys } = data();
    expect([...(await decimateInWorker(xs, ys, 'lttb', 50))]).toEqual(lttb(xs, ys, 100));
    expect([...(await decimateInWorker(xs, ys, 'minmax', 50))]).toEqual(minmax(xs, ys, 50));
  });

  it('still settles when the Worker constructor throws', async () => {
    globalThis.Worker = class {
      constructor() {
        throw new Error('blocked by CSP');
      }
    } as unknown as typeof Worker;
    const { decimateInWorker } = await import('../data/offload');
    const { xs, ys } = data();
    expect([...(await decimateInWorker(xs, ys, 'minmax', 40))]).toEqual(minmax(xs, ys, 40));
    expect([...(await decimateInWorker(xs, ys, 'lttb', 40))]).toEqual(lttb(xs, ys, 80));
  });

  it('falls back on the main thread when the worker errors', async () => {
    globalThis.Worker = class {
      onerror: ((e: unknown) => void) | null = null;
      onmessage: unknown = null;
      onmessageerror: unknown = null;
      postMessage() {
        setTimeout(() => this.onerror?.({ message: 'script failed', preventDefault() {} }), 0);
      }
      terminate() {}
    } as unknown as typeof Worker;
    const { decimateInWorker } = await import('../data/offload');
    const { xs, ys } = data();
    const [a, b] = await Promise.all([decimateInWorker(xs, ys, 'minmax', 30), decimateInWorker(xs, ys, 'lttb', 30)]);
    expect([...a]).toEqual(minmax(xs, ys, 30));
    expect([...b]).toEqual(lttb(xs, ys, 60));
  });

  it('runs the same minmax in the worker as on the main thread', async () => {
    // Evaluates the worker source with a fake `self` and compares with sampling.ts.
    const { WORKER_SRC } = await import('../data/offload');
    const self: { onmessage?: (e: { data: unknown }) => void; postMessage: (m: { out: Uint32Array }) => void } = { postMessage: () => {} };
    new Function('self', WORKER_SRC)(self);
    // Uneven x spacing: buckets must follow x, not the index, and keep first and last.
    const n = 3000;
    const xs = new Float64Array(n).map((_, i) => (i < 2000 ? i * 0.01 : 20 + (i - 2000) * 1));
    const ys = new Float64Array(n).map((_, i) => ((i * 7919) % 101) - (i === 5 ? NaN : 0));
    let got: number[] = [];
    self.postMessage = (m) => (got = [...m.out]);
    self.onmessage!({ data: { id: 1, xs, ys, method: 'minmax', buckets: 64 } });
    expect(got).toEqual(minmax(xs, ys, 64));
    self.onmessage!({ data: { id: 2, xs, ys, method: 'lttb', buckets: 64 } });
    expect(got).toEqual(lttb(xs, ys, 128));
  });
});
