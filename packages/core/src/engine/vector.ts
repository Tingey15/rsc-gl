import type { GpuDevice } from '@rsc-gl/gpu';
import type { SvgNode } from '../svg/nodes';

/** One frame of a 2D chart as vector nodes, in paint order. */
export interface VectorScene {
  /** CSS pixel size of the plot element. */
  width: number;
  height: number;
  dpr: number;
  /** Grid and plugin layers behind the series. */
  back: SvgNode[];
  /** Axis highlight, series and plugin plot layers. */
  plot: SvgNode[];
  /** Clip rectangle of the `plot` layer (null: unclipped). */
  plotClip: { x: number; y: number; width: number; height: number } | null;
  /** Plugin layers in front of everything. */
  front: SvgNode[];
}

/**
 * Draws vector scenes into the page. Supplied by vector (non-GPU) devices such
 * as the D3 backends in `@rsc-gl/core/d3`.
 */
export interface VectorRenderer {
  /** Element that takes the GPU canvas' place in the plot. */
  readonly element: HTMLElement | SVGElement;
  render(scene: VectorScene): void;
  /**
   * Optional: draws the text layer (axes, tick and data labels, annotations) as
   * markup in the renderer itself instead of on the shared Canvas2D overlay.
   * Called every on-screen frame with SVG markup recorded by `SvgContext`.
   */
  renderText?(markup: string): void;
  /** Paints the last rendered scene into a 2D context at (x, y, width, height) (PNG export). */
  drawTo(g: CanvasRenderingContext2D, x: number, y: number, width: number, height: number): Promise<void>;
  destroy(): void;
}

/** A device that renders through a {@link VectorRenderer} instead of GPU pipelines. */
export interface VectorDevice extends GpuDevice {
  readonly vector: true;
  createVectorRenderer(): VectorRenderer;
}

/** True for the backend types of the D3 renderers (`d3-svg`, `d3-canvas`). */
export const isD3Backend = (type: string | null | undefined): type is 'd3-svg' | 'd3-canvas' => type === 'd3-svg' || type === 'd3-canvas';

export function isVectorDevice(device: GpuDevice | null | undefined): device is VectorDevice {
  return !!device && (device as Partial<VectorDevice>).vector === true;
}

/**
 * True when marks may create GPU resources on `device` ahead of their first draw: a live
 * GPU device (not a vector device, not lost). Marks request their pipelines during layout
 * this way, so the driver can compile several programs in parallel before the first frame.
 */
export function canPrepareGpu(device: GpuDevice | null | undefined): device is GpuDevice {
  return !!device && !isVectorDevice(device) && !device.lost && typeof device.createPipeline === 'function';
}
