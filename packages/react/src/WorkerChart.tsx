import { useEffect, useRef, type CSSProperties } from 'react';
import { D3_UNSUPPORTED_TITLE, injectStyles, isD3Backend, WorkerChart as EngineWorkerChart, type ChartOptions } from '@rsc-gl/core';
import { useEngineOptions } from './context';
import { optionsEqual } from './equal';
import type { ChartSize } from './GLChart';

export interface WorkerChartProps {
  /**
   * Creates the worker (called once per mount), e.g. `() => new Worker(new URL('./chart.worker.ts', import.meta.url), { type: 'module' })`.
   * Read at mount only: changing it later has no effect (remount with a `key` to switch workers).
   */
  worker: () => Worker;
  /**
   * Structured-cloneable options (functions are dropped). Compared structurally on each render, so a
   * fresh but equal object is not posted to the worker again (large arrays compare by reference).
   */
  options: ChartOptions;
  width?: ChartSize;
  height?: ChartSize;
  /**
   * Transfer typed arrays in the options to the worker instead of copying them (faster for large data).
   * Transferred arrays are emptied on the page, so pass fresh arrays with each options change. Read at mount only.
   */
  transferArrays?: boolean;
  /** Preferred GPU backend. Read at mount only, like `worker`. */
  prefer?: 'webgpu' | 'webgl2';
  className?: string;
  style?: CSSProperties;
  onReady?: (backend: string) => void;
  onFrameStats?: (stats: { fps: number; frameMs: number }) => void;
  /** Receives the host to stream data (`appendData`) from the page. */
  onChart?: (chart: EngineWorkerChart) => void;
}

const toCss = (v: ChartSize | undefined, fallback: string) => (v === undefined || v === 'auto' ? fallback : typeof v === 'number' ? `${v}px` : v);

/** A chart rendered entirely inside a Web Worker (OffscreenCanvas + GPU). */
export function WorkerChart(props: WorkerChartProps) {
  const host = useRef<HTMLDivElement>(null);
  const chart = useRef<EngineWorkerChart | null>(null);
  const latest = useRef(props);
  latest.current = props;
  /** Options the worker chart has (it is created with the latest ones; later ones go over only when they differ). */
  const applied = useRef(props.options);
  // Worker rendering draws on an OffscreenCanvas with a GPU; the D3 renderers need the page's DOM.
  const preferred = useEngineOptions().prefer;
  const d3 = isD3Backend(preferred);
  useEffect(() => {
    if (d3) injectStyles(document);
  }, [d3]);

  useEffect(() => {
    if (!host.current || d3) return;
    const worker = latest.current.worker();
    const c = new EngineWorkerChart(host.current, worker, latest.current.options, {
      prefer: latest.current.prefer,
      transferArrays: latest.current.transferArrays,
      onReady: (b) => latest.current.onReady?.(b),
      onFrameStats: (s) => latest.current.onFrameStats?.(s),
    });
    chart.current = c;
    applied.current = latest.current.options;
    latest.current.onChart?.(c);
    return () => {
      c.destroy();
      worker.terminate();
      chart.current = null;
    };
  }, [d3]);

  useEffect(() => {
    if (optionsEqual(applied.current, props.options)) return;
    applied.current = props.options;
    chart.current?.setOptions(props.options);
  }, [props.options]);

  const style: CSSProperties = { position: 'relative', width: toCss(props.width, '100%'), height: toCss(props.height, '300px'), ...props.style };
  if (d3)
    return (
      <div className={props.className} style={style}>
        <div className="rgl-unsupported" role="note">
          <strong>{D3_UNSUPPORTED_TITLE}</strong>
          <span>Worker rendering draws with WebGPU or WebGL2 on an OffscreenCanvas.</span>
        </div>
      </div>
    );
  return <div ref={host} className={props.className} style={style} />;
}
