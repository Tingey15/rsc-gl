import type { GpuDevice, RenderPass } from '@rsc-gl/gpu';
import type { FrameState } from '../marks/instance-mark';
import type { SvgNode } from '../svg/nodes';
import type { LayoutContext } from '../series/types';
import type { Chart } from './chart';

export interface PlotPoint {
  x: number;
  y: number;
}

/**
 * Optional chart feature (zoom, marquee, reference lines, annotations, …).
 * Features are plain objects passed to the chart, so applications only bundle
 * the ones they use. Every hook is optional; event hooks return `true` to
 * consume the event (the chart then skips its default hover handling).
 */
export interface ChartPlugin {
  readonly name: string;
  /** Called once when the chart is created. */
  attach?(chart: Chart): void;
  /** After every layout, with the final scales and plot rectangle. */
  layout?(chart: Chart, ctx: LayoutContext): void;
  /** GPU pass behind the series (after the grid). */
  drawBack?(pass: RenderPass, frame: FrameState, ctx: LayoutContext): void;
  /** GPU pass in front of the series, clipped to the plot. */
  drawPlot?(pass: RenderPass, frame: FrameState, ctx: LayoutContext): void;
  /** GPU pass in front of everything, unclipped. */
  drawFront?(pass: RenderPass, frame: FrameState, ctx: LayoutContext): void;
  /** Canvas2D overlay (labels, handles). */
  drawOverlay?(g: CanvasRenderingContext2D, ctx: LayoutContext, now: number): void;
  isAnimating?(now: number): boolean;
  /** Vector export: SVG drawn behind ('back') or in front of the series. */
  toSvg?(now: number, layer: 'back' | 'front'): string;
  /**
   * D3 renderers: what `drawBack` / `drawPlot` / `drawFront` would draw this
   * frame, as keyed vector nodes. Plugins without it draw nothing on D3 except
   * their Canvas2D overlay.
   */
  svgNodes?(frame: FrameState, ctx: LayoutContext, layer: 'back' | 'plot' | 'front'): SvgNode[];
  onPointerDown?(e: PointerEvent, p: PlotPoint): boolean | void;
  onPointerMove?(e: PointerEvent, p: PlotPoint): boolean | void;
  onPointerUp?(e: PointerEvent, p: PlotPoint): boolean | void;
  /**
   * Wheel over the plot. Return true only when the wheel changed something: the chart then calls
   * `preventDefault()`; otherwise the page scrolls. The chart listens for wheel events only while some
   * plugin implements this hook.
   */
  onWheel?(e: WheelEvent, p: PlotPoint): boolean | void;
  /**
   * The pointer of a drag was cancelled (the browser took over the touch for scrolling, capture was lost)
   * or a second finger turned the drag into a pinch. Reset drag state without committing it.
   */
  onPointerCancel?(e: PointerEvent): void;
  /**
   * Two-pointer touch gesture: 'start' when the second finger goes down, 'move' as either moves, 'end'
   * when one lifts (the other is then ignored until it lifts too). Points are in plot pixels.
   * Return true from 'start' to own the gesture.
   */
  onPinch?(phase: 'start' | 'move' | 'end', points: [PlotPoint, PlotPoint]): boolean | void;
  /**
   * The CSS `touch-action` the plugin needs on the plot while active: 'none' when it drags in any
   * direction, 'pan-y' when it only drags horizontally (vertical swipes still scroll the page).
   */
  touchAction?(chart: Chart): 'none' | 'pan-y' | undefined;
  onDoubleClick?(e: MouseEvent, p: PlotPoint): boolean | void;
  onKeyDown?(e: KeyboardEvent): boolean | void;
  /** For drag plugins (marquee): the key needed to start a drag. Others yield plain drags to it. */
  readonly dragModifier?: 'none' | 'shift';
  /** Extra space (px) the plugin needs below the plot (e.g. a zoom slider). */
  reserveBottom?(chart: Chart): number;
  /** Extra space (px) the plugin needs above the plot. */
  reserveTop?(chart: Chart): number;
  /** Extra space (px) the plugin needs right of the plot. */
  reserveRight?(chart: Chart): number;
  setDevice?(device: GpuDevice): void;
  /** Plugins that keep a selection (the marquee) drop it; true when there was one. Called by `Chart.clearMarquee()`. */
  clearSelection?(): boolean;
  destroy?(): void;
}
