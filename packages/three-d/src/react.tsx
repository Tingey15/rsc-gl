import { useEffect, useLayoutEffect, useRef, type CSSProperties } from 'react';
import { RenderEngine } from '@rsc-gl/core';
import { useEngineOptions } from '@rsc-gl/react';
import { Chart3D, type Bar3DOptions, type Chart3DOptions, type Extra3DOptions, type Scatter3DOptions, type Surface3DOptions } from './chart3d';

/** Formatters are read at layout (labels, tooltips, the summary): new code relayouts, a new closure of the same code is synced. */
const FORMAT_FNS = new Set(['valueFormatter', 'format']);
/** Arrays longer than this (and typed arrays) are compared by reference only, so big datasets cost nothing per render. */
const LARGE = 2000;

/**
 * Structural equality of 3D options, by reference where it matters: typed arrays and large arrays
 * (GeoJSON features, point clouds) by identity, data functions (surface `values`) by identity,
 * formatters by source text, callbacks always equal (they are synced without a relayout).
 */
export function options3DEqual(a: unknown, b: unknown, key = '', depth = 0): boolean {
  if (a === b) return true;
  if (typeof a === 'function' || typeof b === 'function') {
    if (typeof a !== 'function' || typeof b !== 'function') return false;
    if (key === 'values') return false;
    return FORMAT_FNS.has(key) ? String(a) === String(b) : true;
  }
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return Number.isNaN(a) && Number.isNaN(b);
  if (ArrayBuffer.isView(a) || ArrayBuffer.isView(b)) return false;
  if (a instanceof Date || b instanceof Date) return a instanceof Date && b instanceof Date && a.getTime() === b.getTime();
  if (depth > 12) return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length || a.length > LARGE) return false;
    for (let i = 0; i < a.length; i++) if (!options3DEqual(a[i], b[i], key, depth + 1)) return false;
    return true;
  }
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  for (const k of ka) {
    if (!Object.prototype.hasOwnProperty.call(b, k)) return false;
    if (!options3DEqual((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], k, depth + 1)) return false;
  }
  return true;
}

type Common = { width?: number | string; height?: number | string; className?: string; style?: CSSProperties };

function Chart3DHost({ options, width, height, className, style }: Common & { options: Chart3DOptions }) {
  const host = useRef<HTMLDivElement>(null);
  const chart = useRef<Chart3D | null>(null);
  const engineOpts = useEngineOptions();
  const latest = useRef(options);
  latest.current = options;
  /** The options the chart was last laid out with. */
  const applied = useRef<Chart3DOptions | null>(null);
  useLayoutEffect(() => {
    if (!host.current) return;
    const c = new Chart3D(host.current, latest.current, RenderEngine.get(engineOpts));
    chart.current = c;
    applied.current = latest.current;
    return () => {
      c.destroy();
      chart.current = null;
    };
  }, [engineOpts]);
  // Every render: a structural change relays out; otherwise only the callbacks (nested ones too) are handed over.
  useEffect(() => {
    const c = chart.current;
    if (!c || applied.current === options) return;
    if (applied.current && options3DEqual(applied.current, options)) c.syncCallbacks(options);
    else {
      c.setOptions(options);
      applied.current = options;
    }
  });
  return <div ref={host} className={className} style={{ position: 'relative', width: width ?? '100%', height: height ?? 420, ...style }} />;
}

export type Bar3DChartProps = Common & Omit<Bar3DOptions, 'type'>;
export type Scatter3DChartProps = Common & Omit<Scatter3DOptions, 'type'>;
export type Surface3DChartProps = Common & Omit<Surface3DOptions, 'type'>;

const split = <T extends Common>(p: T) => {
  const { width, height, className, style, ...rest } = p;
  return [{ width, height, className, style }, rest] as const;
};

/** Grid of 3D bars (rows along z, columns along x). Drag to orbit, scroll to zoom. */
export function Bar3DChart(props: Bar3DChartProps) {
  const [common, rest] = split(props);
  return <Chart3DHost {...common} options={{ type: 'bar', ...rest }} />;
}

/** 3D scatter plot with lit sphere sprites. */
export function Scatter3DChart(props: Scatter3DChartProps) {
  const [common, rest] = split(props);
  return <Chart3DHost {...common} options={{ type: 'scatter', ...rest }} />;
}

/** Height-field surface with a sequential color map; morphs between datasets. */
export function Surface3DChart(props: Surface3DChartProps) {
  const [common, rest] = split(props);
  return <Chart3DHost {...common} options={{ type: 'surface', ...rest }} />;
}

type ExtraProps<T extends Extra3DOptions['type']> = Common & Omit<Extract<Extra3DOptions, { type: T }>, 'type'>;

function extra<T extends Extra3DOptions['type']>(type: T, displayName: string) {
  const C = (props: ExtraProps<T>) => {
    const [common, rest] = split(props);
    return <Chart3DHost {...common} options={{ type, ...rest } as unknown as Chart3DOptions} />;
  };
  C.displayName = displayName;
  return C;
}

/** Stacked 3D bars (boxes, cylinders, cones or pyramids). */
export const StackedBar3DChart = /*#__PURE__*/ extra('stackedBar', 'StackedBar3DChart');
/** Extruded pie / donut; optional value-driven heights. */
export const Pie3DChart = /*#__PURE__*/ extra('pie', 'Pie3DChart');
/** Ribbons or ridgeline walls: one row per series. */
export const Ribbon3DChart = /*#__PURE__*/ extra('ribbon', 'Ribbon3DChart');
/** Globe with points or spikes, great-circle arcs and outlines. */
export const Globe3DChart = /*#__PURE__*/ extra('globe', 'Globe3DChart');
/** Force-directed 3D network graph. */
export const Network3DChart = /*#__PURE__*/ extra('network', 'Network3DChart');
/** 3D arrows colored by magnitude. */
export const VectorField3DChart = /*#__PURE__*/ extra('vectorField', 'VectorField3DChart');
/** 2D histogram as 3D columns (density of x/z points). */
export const Histogram3DChart = /*#__PURE__*/ extra('histogram', 'Histogram3DChart');
/** 3D funnel (cone or pyramid stages). */
export const Funnel3DChart = /*#__PURE__*/ extra('funnel', 'Funnel3DChart');
/** Treemap with extruded tiles. */
export const Treemap3DChart = /*#__PURE__*/ extra('treemap', 'Treemap3DChart');
/** Prism map: regions extruded by value. */
export const Map3DChart = /*#__PURE__*/ extra('map', 'Map3DChart');
/** Paths through 3D space as tubes or lines. */
export const Trajectory3DChart = /*#__PURE__*/ extra('trajectory', 'Trajectory3DChart');
