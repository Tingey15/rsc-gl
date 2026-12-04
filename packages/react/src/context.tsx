import { createContext, useContext, useRef, type ReactNode } from 'react';
import type { BackendType, GpuBackend } from '@rsc-gl/gpu';
import { webgpuBackend } from '@rsc-gl/gpu/webgpu';
import { webgl2Backend } from '@rsc-gl/gpu/webgl2';
import type { Chart, RenderEngineOptions } from '@rsc-gl/core';

/**
 * Default backends: WebGPU first, WebGL2 fallback. They are always part of a `@rsc-gl/react` bundle (charts without a
 * provider use them), even when a provider passes other backends; use `@rsc-gl/core` directly to ship only one renderer.
 */
export const DEFAULT_BACKENDS: GpuBackend[] = [webgpuBackend, webgl2Backend];

const EngineContext = createContext<RenderEngineOptions>({ backends: DEFAULT_BACKENDS });

export interface ChartsEngineProviderProps {
  /** Backends in preference order, e.g. `[d3SvgBackend]` from `@rsc-gl/core/d3` to draw with D3 SVG only. */
  backends?: GpuBackend[];
  /** Force a backend (e.g. for comparisons). */
  prefer?: BackendType;
  antialias?: boolean;
  children?: ReactNode;
}

/**
 * Configures the shared render engine (GPU or D3) used by every chart below it.
 * The engine is identified by the backend types, `prefer` and `antialias`, so an
 * inline `backends={[d3SvgBackend]}` does not recreate the charts on every render.
 */
export function ChartsEngineProvider({ backends = DEFAULT_BACKENDS, prefer, antialias, children }: ChartsEngineProviderProps) {
  const key = `${backends.map((b) => b.type).join(',')}|${prefer ?? ''}|${antialias ?? ''}`;
  const cache = useRef<{ key: string; value: RenderEngineOptions } | null>(null);
  if (!cache.current || cache.current.key !== key) cache.current = { key, value: { backends, prefer, antialias } };
  return <EngineContext.Provider value={cache.current.value}>{children}</EngineContext.Provider>;
}

export const useEngineOptions = () => useContext(EngineContext);

/** Gives custom children access to the underlying engine chart instance. */
export const ChartInstanceContext = createContext<Chart | null>(null);
export const useChartInstance = () => useContext(ChartInstanceContext);
