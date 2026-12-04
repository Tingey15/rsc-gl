import { describe, expect, it } from 'vitest';
import type { GpuDevice } from '@rsc-gl/gpu';
import type { FrameState } from '../marks/instance-mark';
import { AreaMark, LineMark, type PathPoint } from '../marks/path-mark';

const instant = { duration: 0, easing: 'linear' as const, stagger: 0 };
const slow = { duration: 100, easing: 'linear' as const, stagger: 0 };
const frame = (now: number): FrameState => ({ now, width: 800, height: 400, dpr: 1, highlight: [-1, -1, 1, 0] });
const pass = { draw() {} } as never;

/** A device that keeps the last buffer upload of each mark. */
function captureDevice() {
  const uploads: Float32Array[] = [];
  const device = {
    type: 'webgl2',
    lost: false,
    createPipeline: (descriptor: unknown) => ({ descriptor, destroy() {} }),
    createUniforms: () => ({ set() {}, destroy() {} }),
    createBuffer: () => ({ write: (d: Float32Array) => uploads.push(d.slice()), destroy() {} }),
  } as unknown as GpuDevice;
  return { device, uploads };
}

/** A wavy line with a gap (NaN) and an alternate-dash stretch, as points and as Float32 columns. */
function data(n: number, phase = 0) {
  const x = new Float32Array(n);
  const y = new Float32Array(n);
  const y0 = new Float32Array(n);
  const alternate = new Uint8Array(n);
  const points: PathPoint[] = [];
  for (let i = 0; i < n; i++) {
    x[i] = i * 3.3;
    y[i] = i % 37 === 20 ? Number.NaN : 100 + Math.sin(i / 7 + phase) * 60;
    y0[i] = 300;
    alternate[i] = i > n * 0.8 ? 1 : 0;
    points.push({ key: `k${i}`, x: x[i], y: y[i], y0: y0[i], defined: !Number.isNaN(y[i]), alternate: !!alternate[i] });
  }
  return { cols: { x, y, y0, alternate }, points };
}

describe('LineMark / AreaMark fast path', () => {
  it('without a transition draws exactly what the keyed path draws once settled', () => {
    for (const Mark of [LineMark, AreaMark]) {
      const a = data(200, 0);
      const b = data(240, 1);
      // Fast path: duration 0 (no keyed lookup, no start states).
      const fast = new Mark({} as GpuDevice);
      fast.update(a.points, instant, 0);
      fast.update(b.points, instant, 10);
      // Keyed path: the same update with a transition, read after it has finished.
      const keyed = new Mark({} as GpuDevice);
      keyed.update(a.points, slow, 0);
      keyed.update(b.points, slow, 10);
      expect(fast.toSvg(1000)).toBe(keyed.toSvg(1000));
      expect(fast.current(1000)).toEqual(keyed.current(1000));
      expect(fast.isAnimating(10)).toBe(false);
    }
  });

  it('a transition after a fast update starts from the fast-path state', () => {
    const a = data(50, 0).points;
    const b = data(50, 2).points;
    const m = new LineMark({} as GpuDevice);
    m.update(a, instant, 0);
    m.update(b, slow, 0);
    const mid = m.current(50);
    expect(mid[3].y).toBeCloseTo((a[3].y + b[3].y) / 2, 6);
    // Uploads carry the start state for the shader to interpolate.
    const { device, uploads } = captureDevice();
    const g = new LineMark(device);
    g.update(a, instant, 0);
    g.update(b, slow, 0);
    g.draw(pass, frame(50));
    const f = uploads.at(-1)!;
    expect([f[6 * 4], f[6 * 4 + 1]]).toEqual([Math.fround(b[3].x), Math.fround(b[3].y)]);
    expect([f[6 * 4 + 2], f[6 * 4 + 3]]).toEqual([Math.fround(a[3].x), Math.fround(a[3].y)]);
  });

  it('typed-array input gives the same vector output and GPU upload as point objects', () => {
    const { cols, points } = data(300);
    for (const Mark of [LineMark, AreaMark]) {
      const { device, uploads } = captureDevice();
      const objects = new Mark(device);
      objects.update(points, instant, 0);
      const typed = new Mark(device);
      typed.updateColumns(cols, instant, 0);
      expect(typed.toSvg(0)).toBe(objects.toSvg(0));
      objects.draw(pass, frame(0));
      typed.draw(pass, frame(0));
      const [u1, u2] = uploads.slice(-2);
      expect(Array.from(u2)).toEqual(Array.from(u1));
      // Points are made on demand only.
      expect(typed.points.length).toBe(300);
      expect(typed.points[20].defined).toBe(false);
    }
  });

  it('typed input honours count and leaves gaps where x or y is NaN', () => {
    const x = Float32Array.from([0, 10, 20, Number.NaN, 40, 50, 60]);
    const y = Float32Array.from([5, 6, 7, 8, 9, Number.NaN, 11]);
    const m = new LineMark({} as GpuDevice);
    m.updateColumns({ x, y, count: 5 }, instant, 0);
    const svg = m.toSvg(0);
    expect(svg.match(/<path /g)!.length).toBe(1); // 0..2; then a gap; then a lone point (no segment)
    expect(svg).toContain('d="M0,5L10,6L20,7"');
    // Back to point objects: keyed updates work again.
    m.update([{ key: 'a', x: 0, y: 0 }, { key: 'b', x: 5, y: 5 }], instant, 1);
    expect(m.toSvg(1)).toContain('d="M0,0L5,5"');
  });

  it('relayout of 1.78M points (178 lines x 10k) skips the keyed work', () => {
    const LINES = 178;
    const N = 10_000;
    const { device } = captureDevice();
    const marks = Array.from({ length: LINES }, () => new LineMark(device));
    const build = (phase: number) =>
      marks.map((_, l) => {
        const pts: PathPoint[] = new Array(N);
        for (let i = 0; i < N; i++) pts[i] = { key: `c${i}~0`, x: i * 0.08, y: 100 + Math.sin(i / 50 + l + phase) * 50 };
        return pts;
      });
    const first = build(0);
    marks.forEach((m, l) => m.update(first[l], instant, 0));
    const next = build(1);
    const t0 = performance.now();
    marks.forEach((m, l) => m.update(next[l], instant, 1));
    const updateMs = performance.now() - t0;
    // Was ~300 ms (keyed map, sorted copy and start states per line); now constant work per line.
    expect(updateMs).toBeLessThan(60);

    const cols = marks.map((_, l) => {
      const x = new Float32Array(N);
      const y = new Float32Array(N);
      for (let i = 0; i < N; i++) {
        x[i] = i * 0.08;
        y[i] = 100 + Math.sin(i / 50 + l) * 50;
      }
      return { x, y };
    });
    const t1 = performance.now();
    marks.forEach((m, l) => m.updateColumns(cols[l], instant, 2));
    for (const m of marks) m.draw(pass, frame(2));
    const typedMs = performance.now() - t1;
    expect(typedMs).toBeLessThan(1500);
  });
});
