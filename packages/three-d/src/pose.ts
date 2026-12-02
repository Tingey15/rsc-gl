import type { Chart, ChartScale, DomainValue } from '@rsc-gl/core';
import type { CameraOptions, Rect2D } from './chart3d';

/** Field of view of the flat pose (degrees): narrow enough to read as orthographic. */
const FLAT_FOV = 2;

export interface FlatPoseOptions {
  /**
   * Which world axis the 2D view looks along: 'z' for a front-on view (bars, scatter,
   * lines: 2D x/y become 3D x/y) or 'y' for a top-down view (heatmaps, maps: 2D x/y become 3D x/z).
   */
  axis?: 'z' | 'y';
}

/**
 * Camera options for a flat, 2D-looking pose: front-on (or top-down), near-orthographic,
 * no depth, unlit, without grid or labels, and with the plot box stretched over `rect`.
 * Switch to a normal camera with `transition` set to animate into 3D.
 */
export function flatPose(rect: Rect2D, options: FlatPoseOptions = {}): CameraOptions {
  const axis = options.axis ?? 'z';
  return { azimuth: 0, elevation: axis === 'y' ? 90 : 0, fov: FLAT_FOV, depth: 0, depthAxis: axis, flat: 1, frame2d: rect };
}

export interface Match2DOptions extends FlatPoseOptions {
  /** Data values at the two ends of the 3D x axis. Default: the ends of the 2D x axis. */
  x?: [DomainValue, DomainValue];
  /** Data values at the two ends of the 3D y axis (z for top-down views). Default: the ends of the 2D y axis. */
  y?: [DomainValue, DomainValue];
  /**
   * Category axes: the 3D axis spans the outer edges of the first and last band ('edges',
   * as 3D bars do) or runs between their centres ('centers', as surfaces do). Default 'edges'.
   */
  band?: 'edges' | 'centers';
}

function ends(s: ChartScale, values: [DomainValue, DomainValue] | undefined, band: 'edges' | 'centers'): [number, number] {
  const dom = s.domain();
  const a = values?.[0] ?? dom[0];
  const b = values?.[1] ?? dom[dom.length - 1];
  if (s.type !== 'band' && s.type !== 'point') return [s.map(a), s.map(b)];
  const half = s.bandwidth() / 2;
  const pa = s.map(a) + half;
  const pb = s.map(b) + half;
  if (band === 'centers' || s.type === 'point') return [pa, pb];
  const out = (Math.abs(s.step()) / 2) * Math.sign(pb - pa || 1);
  return [pa - out, pb + out];
}

/**
 * The rectangle (CSS px, relative to `host`) that the 3D plot box must cover to line up with a
 * 2D chart: its first x and y axes, read at the given data values. Charts without axes (maps)
 * give their plot area. Null before the 2D chart has laid out.
 */
export function plotRectOf2D(chart: Chart, host: Element, options: Match2DOptions = {}): Rect2D | null {
  const origin = host.getBoundingClientRect();
  const plotBox = chart.plotEl.getBoundingClientRect();
  const dx = plotBox.left - origin.left;
  const dy = plotBox.top - origin.top;
  const cart = chart.cartesianLayout;
  if (!cart) {
    const p = chart.layoutContext?.plot;
    return p ? { x: p.x + dx, y: p.y + dy, width: p.width, height: p.height } : null;
  }
  const xs = cart.xAxes[0]?.scale;
  const ys = cart.yAxes[0]?.scale;
  if (!xs || !ys) return null;
  const band = options.band ?? 'edges';
  const [x0, x1] = ends(xs, options.x, band);
  const [y0, y1] = ends(ys, options.y, band);
  if (![x0, x1, y0, y1].every(Number.isFinite)) return null;
  return { x: Math.min(x0, x1) + dx, y: Math.min(y0, y1) + dy, width: Math.abs(x1 - x0), height: Math.abs(y1 - y0) };
}

/** `flatPose` lined up with a 2D chart (see `plotRectOf2D`): the start of a 2D → 3D morph. */
export function match2D(chart: Chart, host: Element, options: Match2DOptions = {}): CameraOptions | null {
  const rect = plotRectOf2D(chart, host, options);
  return rect ? flatPose(rect, options) : null;
}
