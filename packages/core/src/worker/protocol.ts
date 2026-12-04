import type { ChartOptions } from '../types';

/** Messages from the page to a chart worker. */
export type ToWorker =
  | { type: 'init'; canvas: OffscreenCanvas; width: number; height: number; dpr: number; options: ChartOptions; prefer?: 'webgpu' | 'webgl2' }
  | { type: 'options'; options: ChartOptions; animate?: boolean }
  | { type: 'resize'; width: number; height: number; dpr: number }
  | { type: 'pointer'; x: number; y: number }
  | { type: 'leave' }
  | { type: 'append'; seriesIndex: number; values: unknown[]; maxPoints?: number; x?: unknown[] }
  | { type: 'dispose' };

export interface WorkerTooltip {
  x: number;
  y: number;
  header?: string;
  label: string;
  value: string;
  color: string;
}

/** Messages from a chart worker to the page. */
export type FromWorker =
  | { type: 'ready'; backend: string }
  | { type: 'error'; message: string }
  | { type: 'tooltip'; tip: WorkerTooltip | null }
  | { type: 'frame'; fps: number; frameMs: number };

/** Drops functions (not transferable) and keeps typed arrays / dates as is. */
export function cloneable<T>(value: T): T {
  const seen = new WeakMap<object, unknown>();
  const walk = (v: unknown): unknown => {
    if (typeof v === 'function') return undefined;
    if (v === null || typeof v !== 'object') return v;
    if (v instanceof Date || ArrayBuffer.isView(v) || v instanceof ArrayBuffer) return v;
    if (seen.has(v)) return seen.get(v);
    if (Array.isArray(v)) {
      const out: unknown[] = [];
      seen.set(v, out);
      for (const x of v) out.push(walk(x));
      return out;
    }
    const out: Record<string, unknown> = {};
    seen.set(v, out);
    for (const [k, x] of Object.entries(v)) {
      const w = walk(x);
      if (w !== undefined) out[k] = w;
    }
    return out;
  };
  return walk(value) as T;
}

/**
 * The array buffers behind typed arrays in `value`, for `postMessage`'s transfer list:
 * moved to the worker instead of copied. Shared and empty (or already detached) buffers
 * are left out; a buffer behind several views is listed once.
 */
export function transferables(value: unknown): ArrayBuffer[] {
  const out = new Set<ArrayBuffer>();
  const seen = new WeakSet<object>();
  const walk = (v: unknown): void => {
    if (v === null || typeof v !== 'object' || seen.has(v)) return;
    seen.add(v);
    if (ArrayBuffer.isView(v)) {
      const b = v.buffer;
      if (b instanceof ArrayBuffer && b.byteLength > 0) out.add(b);
      return;
    }
    if (v instanceof ArrayBuffer || v instanceof Date) return;
    for (const x of Array.isArray(v) ? v : Object.values(v)) walk(x);
  };
  walk(value);
  return [...out];
}
