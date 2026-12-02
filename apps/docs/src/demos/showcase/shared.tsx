import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { RenderEngine } from '@rsc-gl/core';

/** Narrow screens and touch-first devices get smaller workloads. */
export const isPhone = () => typeof matchMedia !== 'undefined' && matchMedia('(max-width: 640px), (pointer: coarse)').matches;

/**
 * True while the element is at least partly on screen. Heavy demos pause when it turns false.
 * Starts false (the observer reports the first state at once), so nothing heavy starts off screen.
 */
export function useInView(ref: RefObject<Element | null>): boolean {
  const [visible, setVisible] = useState(() => typeof IntersectionObserver === 'undefined');
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(([e]) => setVisible(e.isIntersecting), { rootMargin: '0px' });
    io.observe(el);
    return () => io.disconnect();
  }, [ref]);
  return visible;
}

export interface FrameStats {
  /** Main-thread frames per second (requestAnimationFrame). */
  fps: number;
  /** 95th percentile frame interval in ms. */
  p95: number;
}

/** Samples requestAnimationFrame intervals while `active`, reporting twice a second. */
export function useFrameStats(active: boolean): FrameStats | null {
  const [stats, setStats] = useState<FrameStats | null>(null);
  useEffect(() => {
    if (!active) return;
    let raf = 0;
    let last = 0;
    let windowStart = 0;
    let gaps: number[] = [];
    const tick = (now: number) => {
      if (last) gaps.push(now - last);
      last = now;
      if (!windowStart) windowStart = now;
      if (now - windowStart >= 500 && gaps.length) {
        const sorted = [...gaps].sort((a, b) => a - b);
        setStats({ fps: (gaps.length * 1000) / (now - windowStart), p95: sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] });
        gaps = [];
        windowStart = now;
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [active]);
  return stats;
}

/** GPU devices the engine has created on this page, and the backend in use. */
export function gpuDevices(): { count: number; backend: string } {
  const live = RenderEngine.all().filter((e) => e.gpu && e.size > 0);
  return { count: live.length, backend: live[0]?.backend === 'webgpu' ? 'WebGPU' : live[0]?.backend === 'webgl2' ? 'WebGL2' : '–' };
}

/** `gpuDevices()`, refreshed once a second. */
export function useGpuDevices() {
  const [d, setD] = useState(gpuDevices);
  useEffect(() => {
    const id = setInterval(
      () =>
        setD((old) => {
          const n = gpuDevices();
          return n.count === old.count && n.backend === old.backend ? old : n;
        }),
      1000,
    );
    return () => clearInterval(id);
  }, []);
  return d;
}

/** Median of the last values pushed (rolling window). */
export class Rolling {
  private values: number[] = [];
  constructor(private readonly size = 20) {}
  push(v: number): void {
    this.values.push(v);
    if (this.values.length > this.size) this.values.shift();
  }
  get median(): number {
    if (!this.values.length) return NaN;
    const s = [...this.values].sort((a, b) => a - b);
    return s[Math.floor(s.length / 2)];
  }
  clear(): void {
    this.values = [];
  }
}

export const ms = (v: number | null | undefined, digits = 1) => (v == null || !Number.isFinite(v) ? '–' : `${v.toFixed(digits)} ms`);
export const int = (v: number | null | undefined) => (v == null || !Number.isFinite(v) ? '–' : Math.round(v).toLocaleString('en-US'));

/** A row of measured values. */
export function Readouts({ items }: { items: { label: string; value: ReactNode; title?: string }[] }) {
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(132px, 1fr))', gap: 8, margin: '10px 0' }}>
      {items.map((it) => (
        <div
          key={it.label}
          title={it.title}
          style={{ border: '1px solid var(--border)', borderRadius: 8, padding: '6px 10px', background: 'var(--bg-soft)', minWidth: 0 }}
        >
          <div style={{ fontSize: 11, color: 'var(--muted)', fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
            {it.label}
          </div>
          <div
            style={{ fontSize: 15, fontWeight: 700, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}
          >
            {it.value}
          </div>
        </div>
      ))}
    </div>
  );
}

/** Buttons and status text above a demo. */
export function Toolbar({ children }: { children: ReactNode }) {
  return <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 8 }}>{children}</div>;
}

export function Note({ children }: { children: ReactNode }) {
  return <span style={{ fontSize: 12.5, color: 'var(--muted)' }}>{children}</span>;
}
