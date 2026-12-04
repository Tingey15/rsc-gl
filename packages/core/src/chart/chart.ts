import type { GpuDevice, GpuSurface } from '@rsc-gl/gpu';
import { EASING_ID, ease, prefersReducedMotion, resolveTransition, type TransitionOptions } from '../animation/easing';
import { drawAxes, layoutCartesian, axisCategories, axisViewTransform, hitAxisLabel, rezoomAxis, type AxisLabelBox, type AxisLayout, type AxisTick, type CartesianLayout } from '../components/axes';
import { axisAnnotationBoxes, type AxisAnnotationBox } from '../components/axis-extras';
import { onImageLoad } from '../components/images';
import { appendToSeries, appendValues } from '../data/append';
import { exportRows, serializeRows, type DataExportFormat, type TextExportFormat } from '../data/export';
import { XLSX_MIME, toXlsx } from '../data/xlsx';
import { LegendView, legendBelow } from '../components/legend';
import { injectStyles } from '../components/styles';
import { TooltipView } from '../components/tooltip';
import { RenderEngine, type Renderable, type RenderEngineOptions } from '../engine/render-engine';
import { isVectorDevice, type VectorRenderer, type VectorScene } from '../engine/vector';
import type { SvgNode } from '../svg/nodes';
import { getFormatter, type Formatter } from '../format/format';
import type { FrameState, MarkItem } from '../marks/instance-mark';
import { applyView, invertView, type ViewTransform } from '../marks/shader-lib';
import { RectMark, type RectAttrs } from '../marks/rect-mark';
import { isOrdinal, type DomainValue } from '../scales/scales';
import { formatSeriesValue } from '../series/format-value';
import { plainX } from '../a11y/describe';
import type {
  DescribeContext,
  HitResult,
  LayoutContext,
  LegendEntry,
  NormalizeContext,
  Rect,
  ResolvedAxis,
  ResolvedSeries,
  SeriesDefinition,
  SeriesPoint,
  SeriesRenderer,
} from '../series/types';
import { resolveColor, resolvePalette, rgbaToCss, withAlpha } from '../theme/colors';
import { getTheme, requestedColorScheme, watchColorScheme, type ChartTheme } from '../theme/theme';
import { legendPatterns, withPatterns } from '../marks/pattern';
import type { ColorScheme } from '../theme/colors';
import { resolveMessages, withMessages, type ChartMessages } from '../i18n/messages';
import { categoryRange, continuousAccepts, getSyncGroup, nearestCategory, sameSyncValue, syncKind, syncNumber, type LinkedSelection, type SyncGroup, type SyncHover, type SyncZoom } from './sync';
import { withMorphSource, type MorphSource } from '../marks/morph-source';
import { layoutBox } from './layout-box';
import { loaderFrame, type LoaderFrame, type LoaderSeries } from './loaders';
import type { ChartPlugin, PlotPoint } from './plugin';
import { ClickGuard, watchPixelRatio } from './input';
import { SvgContext } from '../svg/svg-context';
import { xml } from '../svg/svg';
import type { SvgToPdfOptions } from '../export/pdf';
import type {
  ChartOptions,
  HighlightScopeOptions,
  ItemIdentifier,
  LegendOptions,
  TitleOptions,
  TooltipContext,
  TooltipItem,
  TooltipOptions,
} from '../types';

export interface ChartConfig {
  /** Series types this chart understands. Only these are bundled. */
  series: SeriesDefinition<any>[];
  engine: RenderEngineOptions | RenderEngine;
  /** Optional features (zoom, marquee, reference lines, annotations, ...). */
  plugins?: ChartPlugin[];
}

export type ChartEvent = 'tooltip' | 'highlight' | 'ready' | 'render' | 'backend' | 'zoom' | 'marquee' | 'layout' | 'axisAnnotation' | 'select' | 'hydrated';
type Listener = (payload: any) => void;

interface HighlightState {
  seriesIndex: number;
  dataIndex: number;
  source: 'pointer' | 'keyboard' | 'legend' | 'controlled' | 'sync';
}

const FADE_MS = 180;

/** What the chart reads from a marquee state to share it with linked charts. */
type MarqueeStateLike = { active: boolean; selection: Pick<LinkedSelection, 'x' | 'y' | 'items'> | null };

/** Data tables are built ahead of time up to this many points (larger ones on demand). */
const TABLE_AUTO_POINTS = 20_000;
/** Rows shown in the data table. */
const TABLE_MAX_ROWS = 500;
/** A hidden data table is rebuilt this long (ms) after the last data update... */
const TABLE_DEBOUNCE = 2000;
/** ...but no later than this (ms) after the first one, so a steady stream still refreshes it now and then. */
const TABLE_MAX_WAIT = 10_000;
/** Tables up to this many rows are part of the chart's `aria-describedby`. */
const TABLE_DESCRIBE_ROWS = 30;
/** Series up to this size skip items without an on-screen anchor during keyboard navigation. */
const NAV_CHECK_MAX = 20_000;

/** Datum of a point, when it has one. */
const datumOf = (s: ResolvedSeries, dataIndex: number) => pointOf(s, dataIndex)?.datum;

/** True when any of `keys` is truthy on the datum. */
const excluded = (keys: string[] | undefined, datum: Record<string, unknown> | undefined) => !!keys?.length && !!datum && keys.some((k) => !!datum[k]);

/**
 * A GPU-rendered chart bound to a DOM container. Framework agnostic: React
 * (or any host) only calls `setOptions`, `destroy`, and listens to events.
 */
/** Interleaved typed-array positions of a fast-path series, if it has them. */
const positionsOf = (s: ResolvedSeries): ArrayLike<number> | undefined => (s.options as { positions?: ArrayLike<number> }).positions;

/** Number of data points, including typed-array series (which keep no point objects). */
function pointCount(s: ResolvedSeries): number {
  const pos = positionsOf(s);
  return pos ? pos.length >> 1 : s.points.length;
}

/**
 * The point with data index `dataIndex`. Checks the matching array slot first
 * (the usual case) before scanning, and builds the point on demand for
 * typed-array series.
 */
function pointOf(s: ResolvedSeries, dataIndex: number): SeriesPoint | undefined {
  const direct = s.points[dataIndex];
  if (direct && direct.index === dataIndex) return direct;
  const pos = positionsOf(s);
  if (pos) return dataIndex >= 0 && dataIndex * 2 + 1 < pos.length ? { key: `${s.id}::${dataIndex}`, index: dataIndex, x: pos[dataIndex * 2], y: pos[dataIndex * 2 + 1] } : undefined;
  return s.points.find((p) => p.index === dataIndex);
}

/** The point at position `i` in drawing order (keyboard navigation). */
const pointAt = (s: ResolvedSeries, i: number): SeriesPoint | undefined => (positionsOf(s) ? pointOf(s, i) : s.points[i]);

/** Longest a zoom gesture is shown by view transform before a full layout catches up (ms). */
const VIEW_MAX_MS = 250;
/** Quiet time after the last zoom change before the full layout runs (ms). */
const SETTLE_MS = 150;

/** Performance marks (`rgl:frame`, `rgl:zoom`, `rgl:pointer`) are recorded when `globalThis.__rglPerf` is true. */
const perfOn = () => (globalThis as { __rglPerf?: unknown }).__rglPerf === true;
function perfMeasure(name: string, start: number): void {
  try {
    performance.measure(name, { start, end: performance.now() });
  } catch {
    /* no User Timing */
  }
}

/** What a hover draws: the highlighted item and the axis highlight. */
function hoverKey(hl: { seriesIndex: number; dataIndex: number; source: string } | null, ah: { axis: { id: string }; index: number } | null): string {
  return `${hl ? `${hl.seriesIndex}|${hl.dataIndex}|${hl.source}` : ''}#${ah ? `${ah.axis.id}|${ah.index}` : ''}`;
}

export class Chart implements Renderable {
  readonly root: HTMLElement;
  readonly plotEl: HTMLElement;
  readonly tooltipEl: HTMLElement;
  private readonly titleEl: HTMLElement;
  private gpuCanvas: HTMLCanvasElement;
  /** Draws the frame on vector devices (D3), in place of the GPU surface. */
  private vector: VectorRenderer | null = null;
  private readonly overlay: HTMLCanvasElement;
  private readonly liveRegion: HTMLElement;
  private readonly stateEl: HTMLElement;
  private readonly legend: LegendView;
  private readonly tooltip = new TooltipView();
  private readonly engine: RenderEngine;
  private readonly defs = new Map<string, SeriesDefinition>();
  private readonly renderers = new Map<string, SeriesRenderer>();
  private static readonly byElement = new WeakMap<Element, Chart>();

  /** Returns the chart rendered into `el` (or any element inside it); for devtools and tests. */
  static fromElement(el: Element | null): Chart | undefined {
    for (let e = el; e; e = e.parentElement) {
      const c = Chart.byElement.get(e);
      if (c) return c;
      const inner = e.querySelector?.(':scope > .rgl-root');
      if (inner && Chart.byElement.has(inner)) return Chart.byElement.get(inner);
    }
    return undefined;
  }
  private readonly listeners = new Map<ChartEvent, Set<Listener>>();
  private readonly resizeObserver: ResizeObserver;
  private readonly offImages: () => void;
  private annotationHover: AxisAnnotationBox | null = null;

  private device: GpuDevice | null = null;
  private surface: GpuSurface | null = null;
  private options: ChartOptions;
  private theme: ChartTheme = getTheme('light');
  private formatter: Formatter = getFormatter();
  private series: ResolvedSeries[] = [];
  private cartesian: CartesianLayout | null = null;
  private ctx: LayoutContext | null = null;
  private width = 0;
  private height = 0;
  private dpr = 1;
  private firstRender = true;
  /** Loading spinner drawn on the overlay: when it started, and when it began fading after loading ended. */
  private spinner: { start: number; endedAt?: number } | null = null;
  /** Series the loader is drawn for (types and colors). */
  private loaderSeries: LoaderSeries[] = [];
  /** The loader → chart hand-off in progress: series labels wait until the marks arrive. */
  private handoff: { start: number; duration: number } | null = null;
  private destroyed = false;
  private hiddenInternal = new Set<string>();
  private hidden = new Set<string>();
  private legendEntries: LegendEntry[] = [];

  private grid: RectMark | null = null;
  private axisHighlight: RectMark | null = null;
  /** Active plugins (see `addPlugin`). */
  readonly plugins: ChartPlugin[];

  private hl: HighlightState | null = null;
  private fadeFrom = 0;
  private fadeTo = 0;
  private fadeStart = 0;
  private pointer: { x: number; y: number } | null = null;
  private axisHover: { axis: ResolvedAxis; index: number; value: DomainValue } | null = null;
  private focusIndex: { series: number; point: number } | null = null;
  private zoom = new Map<string, [number, number]>();
  /**
   * Zoom windows changed since the last frame: `setZoom` only records them, and the next frame applies them
   * all at once (one layout or view update, one `onZoomChange`). `laid`: a layout already used them.
   */
  private zoomPending: { animate: boolean; laid: boolean } | null = null;
  /** Zoom windows the last full layout used. */
  private laidZoom = new Map<string, [number, number]>();
  /**
   * A zoom / pan shown without a layout: the axes are rebuilt for the new windows and the marks, still laid out
   * for `laidCtx`, move on the GPU by `transform` (laid-out pixels to screen pixels). `since`: when the
   * transformed frames began (a full layout follows at least every {@link VIEW_MAX_MS}).
   */
  private view: { transform: ViewTransform; laidCart: CartesianLayout; laidCtx: LayoutContext; since: number } | null = null;
  private settleTimer: ReturnType<typeof setTimeout> | null = null;
  /** Bumped when series data may have changed (options, appended rows, plugins): misses the normalize cache. */
  private dataVersion = 0;
  /** Bumped when normalize actually ran (new resolved series). */
  private seriesVersion = 0;
  /** Normalized series of the last layout and what they were built from: zoom-only layouts reuse them. */
  private normCache: { key: unknown[]; all: ResolvedSeries[]; byType: Map<string, ResolvedSeries[]> } | null = null;
  /** Unzoomed domains of every axis (`x:id` / `y:id`) for one set of series and size. */
  private domainCache: { key: string; domains: Map<string, [number, number]> } | null = null;
  /** Margin of the last layout (the unzoomed domains are computed with it). */
  private layoutMargin: ChartOptions['margin'] = undefined;
  /** The plot element's screen box, cached between pointer events (cleared on resize, scroll and pointer enter). */
  private plotBox: ReturnType<typeof layoutBox> | null = null;
  /** Annotation boxes of a cartesian layout, computed on the first hover after a layout. */
  private annotationBoxes = new WeakMap<CartesianLayout, AxisAnnotationBox[]>();
  /** On screen per IntersectionObserver ('unknown' until it reports, or without one). */
  private visibility: 'unknown' | 'visible' | 'hidden' = 'unknown';
  private everVisible = false;
  /** An entrance played while the chart was not yet seen: it plays again once the chart comes into view. */
  private entranceOwed = false;
  /** A frame was drawn (off-screen charts still draw their first frame, so the canvas and `render` are current). */
  private drawn = false;
  private io: IntersectionObserver | null = null;
  private unwatchBox: () => void = () => {};
  /** In-flight transition, so resizes can continue it instead of cancelling it. */
  /** Tick label transitions: each tick slides from its old to its new position. */
  private tickAnim: { start: number; t: TransitionOptions; axes: Map<string, { tick: AxisTick; from: number; to: number; a0: number; a1: number }[]> } | null = null;
  private activeTransition: TransitionOptions = { duration: 0, easing: 'linear', stagger: 0 };
  /** Options that affect HTML chrome (title, legend layout, theme); data updates leave it alone. */
  private chromeKey = '';
  private chromeDirty = true;
  /** Width of the whole chart (plot plus legend and title), for the responsive legend. */
  private rootWidth = 0;
  /** A left or right legend currently moved below the plot because the chart is narrow. */
  private legendNarrow = false;
  /** Text widths by font, reused across layouts (category axes can have thousands of labels). */
  private textWidths = new Map<string, number>();
  private textFont = '';
  private transitionEnd = 0;

  /* Accessibility layer: generated summary, data table, shortcut help, sonification. */
  private static a11yIds = 0;
  private readonly summaryEl: HTMLElement;
  private readonly tableEl: HTMLElement;
  private readonly helpEl: HTMLElement;
  private readonly tableButton: HTMLButtonElement;
  private tableVisible = false;
  private helpVisible = false;
  private a11yTimer: ReturnType<typeof setTimeout> | null = null;
  /** Debounced rebuild of the data table while it is neither shown nor focused (streaming charts). */
  private tableTimer: ReturnType<typeof setTimeout> | null = null;
  /** When the pending debounced table rebuild was first asked for (it runs at the latest TABLE_MAX_WAIT later). */
  private tableAskedAt = 0;
  private a11yText = '';
  /** Keyboard-reachable point positions per series id (null: every position), rebuilt after each layout. */
  private navCache = new Map<string, number[] | null>();
  private sound: { ctx: AudioContext; stop(): void } | null = null;
  /** Top-right strip shared by the chart's controls (zoom ranges, toolbar, data table button), wrapping when narrow. */
  private readonly controlsEl: HTMLElement;
  /** The container's text direction is right-to-left (chrome mirrors; axes stay data-oriented). */
  private rtl = false;
  /** Tells clicks from the end of drags. */
  private readonly clickGuard = new ClickGuard();
  /** Stops the device-pixel-ratio watcher. */
  private stopDprWatch: () => void = () => {};
  /** The wheel listener, attached only while some plugin handles the wheel. */
  private wheelListener: ((e: WheelEvent) => void) | null = null;
  /** Stops following the system color scheme (`colorScheme: 'auto'`). */
  private stopSchemeWatch: (() => void) | null = null;

  /* Linked charts (`syncId`). */
  /** The group this chart shares hover, zoom and brushes with. */
  private group: SyncGroup | null = null;
  /** A linked chart's hover shown here: the crosshair position (plot pixels) and the value it stands for. */
  private linked: { x: number | null; y: number | null; value: DomainValue | undefined } | null = null;
  /** What this chart last told its group it hovers (so a pointer move within one item is not repeated). */
  private sharedHoverKey = '';
  /** The zoom window this chart last shared or took from its group. */
  private sharedZoomKey = '';
  /** A zoom taken from the group is waiting for the next flush: that flush does not echo it back. */
  private zoomFromGroup = false;
  /** Set while the group drops this chart's brush, so the marquee's clear is not reported back. */
  private droppingSelection = false;

  constructor(container: HTMLElement, options: ChartOptions, config: ChartConfig) {
    injectStyles(container, options.nonce);
    this.options = options;
    for (const d of config.series) this.defs.set(d.type, d);
    this.plugins = config.plugins ?? [];
    this.engine = config.engine instanceof RenderEngine ? config.engine : RenderEngine.get(config.engine);
    this.hiddenInternal = new Set(options.defaultHiddenSeries ?? []);

    this.root = document.createElement('div');
    this.root.className = 'rgl-root';
    this.root.setAttribute('role', 'graphics-document');
    this.root.setAttribute('aria-roledescription', 'visualization');
    this.root.tabIndex = options.keyboardNavigation === false ? -1 : 0;
    this.titleEl = document.createElement('div');
    this.titleEl.className = 'rgl-title';
    this.plotEl = document.createElement('div');
    this.plotEl.className = 'rgl-plot';
    this.gpuCanvas = document.createElement('canvas');
    this.gpuCanvas.setAttribute('aria-hidden', 'true');
    this.overlay = document.createElement('canvas');
    this.overlay.className = 'rgl-overlay';
    this.overlay.setAttribute('aria-hidden', 'true');
    this.stateEl = document.createElement('div');
    this.stateEl.className = 'rgl-state';
    this.liveRegion = document.createElement('div');
    this.liveRegion.className = 'rgl-sr';
    this.liveRegion.setAttribute('aria-live', 'polite');
    const uid = `rgl-a11y-${++Chart.a11yIds}`;
    this.summaryEl = document.createElement('div');
    this.summaryEl.className = 'rgl-sr';
    this.summaryEl.id = `${uid}-summary`;
    this.tableEl = document.createElement('div');
    this.tableEl.className = 'rgl-sr';
    this.tableEl.id = `${uid}-table`;
    this.tableEl.setAttribute('role', 'group');
    this.tableEl.setAttribute('aria-label', resolveMessages(options.messages).tableCaption(undefined));
    this.helpEl = document.createElement('div');
    this.helpEl.className = 'rgl-panel';
    this.helpEl.id = `${uid}-help`;
    this.helpEl.hidden = true;
    this.helpEl.setAttribute('role', 'note');
    this.tableButton = document.createElement('button');
    this.tableButton.type = 'button';
    this.tableButton.className = 'rgl-table-button';
    this.tableButton.textContent = resolveMessages(options.messages).showTable;
    this.tableButton.setAttribute('aria-controls', this.tableEl.id);
    this.tableButton.setAttribute('aria-expanded', 'false');
    this.tableButton.hidden = true;
    this.tableButton.addEventListener('click', () => this.toggleDataTable());
    this.controlsEl = document.createElement('div');
    this.controlsEl.className = 'rgl-controls';
    this.controlsEl.append(this.tableButton);
    // Panels and controls scroll and take clicks without hovering, zooming or clicking the marks below.
    for (const el of [this.tableEl, this.helpEl, this.controlsEl])
      for (const ev of ['pointermove', 'pointerdown', 'pointerup', 'click', 'wheel', 'dblclick'] as const) el.addEventListener(ev, (e) => e.stopPropagation());
    this.root.setAttribute('aria-describedby', this.summaryEl.id);
    this.tooltipEl = this.tooltip.el;
    this.plotEl.append(this.gpuCanvas, this.overlay, this.tooltip.el, this.stateEl, this.liveRegion, this.summaryEl, this.tableEl, this.helpEl, this.controlsEl);
    this.legend = new LegendView({
      onToggle: (e) => this.toggleEntry(e.id),
      onHover: (e) => {
        this.options.onLegendHover?.(e ? e.id : null);
        if (this.legendOptions().highlight === false) return;
        if (!e) {
          if (this.hl?.source === 'legend') this.setHighlight(null);
          return;
        }
        this.setHighlight({ seriesIndex: e.seriesIndex, dataIndex: e.dataIndex ?? -1, source: 'legend' });
      },
    });
    this.root.append(this.titleEl, this.plotEl, this.legend.el);
    container.appendChild(this.root);
    Chart.byElement.set(this.root, this);
    this.updateDirection();

    this.bindEvents();
    this.joinGroup();
    for (const p of this.plugins) p.attach?.(this);
    this.syncWheelListener();
    this.syncTouchAction();
    // A window moved to another screen (or browser zoom on a fixed-size chart) changes the pixel ratio, not the size.
    this.stopDprWatch = watchPixelRatio(container.ownerDocument.defaultView as Window & typeof globalThis, () => this.handleResize());
    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(this.plotEl);
    this.resizeObserver.observe(this.root);
    this.watchPlotBox();
    this.observeVisibility();
    this.engine.add(this);
    this.offImages = onImageLoad(() => this.engine.invalidate(this));

    this.applyChrome();
    this.engine
      .getDevice()
      .then((device) => {
        if (this.destroyed) return;
        this.attachDevice(device);
        this.emit('backend', device.type);
        this.emit('ready', this);
      })
      .catch((e) => {
        this.stateEl.textContent = this.messages.rendererUnavailable((e as Error).message);
      });
  }

  /* ------------------------------------------------------------------ public API */

  get backend(): string | null {
    return this.device?.type ?? null;
  }

  get fps(): number {
    return this.engine.fps;
  }

  on(event: ChartEvent, cb: Listener): () => void {
    if (!this.listeners.has(event)) this.listeners.set(event, new Set());
    this.listeners.get(event)!.add(cb);
    return () => this.listeners.get(event)?.delete(cb);
  }

  /** True when something listens for `event` (`on`). Plugins use it to skip work nobody reads. */
  hasListeners(event: ChartEvent): boolean {
    return (this.listeners.get(event)?.size ?? 0) > 0;
  }

  /** @internal Emits a chart event (used by plugins). */
  emit(event: ChartEvent, payload: unknown): void {
    this.listeners.get(event)?.forEach((cb) => cb(payload));
    if (event === 'marquee') this.shareSelection(payload as MarqueeStateLike | null);
  }

  /** The UI text in effect: the built-in messages with the `messages` option applied. */
  get messages(): ChartMessages {
    return resolveMessages(this.options.messages);
  }

  /** The color scheme in effect ('auto' resolved to the system's). */
  get colorScheme(): ColorScheme {
    return this.theme.scheme;
  }

  setOptions(options: ChartOptions): void {
    if (this.destroyed) return;
    const prev = this.options;
    this.options = options;
    if (options.syncId !== prev.syncId) this.joinGroup();
    this.applyChrome(false);
    const controlledChanged =
      (options.highlightedItem !== undefined && options.highlightedItem !== prev.highlightedItem) || (options.highlightedId !== undefined && options.highlightedId !== prev.highlightedId);
    // Data may have been changed in place: normalize again.
    this.dataVersion++;
    this.relayout(true);
    // After layout, so the series the highlight points at exist.
    if (controlledChanged) this.applyControlledHighlight();
  }

  /**
   * Replaces the options without re-running layout. Hosts use this when only
   * callbacks changed identity (e.g. inline handlers in a re-render).
   */
  updateOptionsQuietly(options: ChartOptions): void {
    const prev = this.options;
    this.options = options;
    if (options.syncId !== prev.syncId) this.joinGroup();
  }

  getOptions(): ChartOptions {
    return this.options;
  }

  /** Programmatic highlight (null clears). */
  highlight(item: ItemIdentifier | null): void {
    if (!item) return this.setHighlight(null);
    const s = this.series.find((x) => x.id === item.seriesId);
    if (s) this.setHighlight({ seriesIndex: s.index, dataIndex: item.dataIndex ?? -1, source: 'controlled' });
  }

  /** Hidden series / legend entry ids. */
  get hiddenSeries(): string[] {
    return [...this.hidden];
  }

  /** Toggles a series / legend entry (same as clicking its legend item). */
  toggleSeries(id: string): void {
    this.toggleEntry(id);
  }

  /** Highlights a series or legend entry by id (null clears). */
  highlightSeries(id: string | null): void {
    if (id === null) return this.setHighlight(null);
    const e = this.legendEntries.find((x) => x.id === id);
    if (e) this.setHighlight({ seriesIndex: e.seriesIndex, dataIndex: e.dataIndex ?? -1, source: 'legend' });
  }

  /**
   * Attaches a plugin after creation (e.g. one loaded on demand). Plugins with
   * a name already present are ignored.
   */
  addPlugin(plugin: ChartPlugin): void {
    if (this.destroyed || this.plugins.some((p) => p.name === plugin.name)) return;
    this.plugins.push(plugin);
    plugin.attach?.(this);
    if (this.device) plugin.setDevice?.(this.device);
    this.syncWheelListener();
    this.relayout(false);
    this.syncTouchAction();
  }

  /** Removes a plugin by name (destroying it) and re-runs layout. Returns false when no plugin has that name. */
  removePlugin(name: string): boolean {
    const i = this.plugins.findIndex((p) => p.name === name);
    if (this.destroyed || i < 0) return false;
    const [p] = this.plugins.splice(i, 1);
    p.destroy?.();
    this.syncWheelListener();
    this.relayout(false);
    this.syncTouchAction();
    return true;
  }

  /**
   * Registers series types after creation (e.g. a mark added to a React tree later).
   * Types already registered are kept; returns true when anything was added.
   */
  registerSeries(defs: readonly SeriesDefinition[]): boolean {
    let added = false;
    for (const d of defs) {
      if (this.defs.has(d.type)) continue;
      this.defs.set(d.type, d);
      added = true;
    }
    if (added && !this.destroyed) {
      this.dataVersion++;
      this.relayout(false);
    }
    return added;
  }

  /** Legend entries (all series, including hidden ones). */
  get legendItems(): LegendEntry[] {
    return this.legendEntries;
  }

  /**
   * The chart's data as rows: one row per x value with a column per series
   * when the series share an x axis, otherwise one row per point.
   */
  getDataRows(): { columns: string[]; rows: unknown[][] } {
    return exportRows(this.series, this.ctx, this.formatter);
  }

  /** Serializes the chart's data as CSV, TSV or JSON. */
  exportData(format: TextExportFormat = 'csv'): string {
    const { columns, rows } = this.getDataRows();
    return serializeRows(columns, rows, format);
  }

  /** The chart's data as an .xlsx workbook (bytes). */
  exportXlsx(): Uint8Array {
    const { columns, rows } = this.getDataRows();
    return toXlsx(columns, rows, this.titleText() ?? 'Chart');
  }

  /** Downloads the chart's data as CSV, TSV, JSON or an .xlsx spreadsheet. */
  downloadData(format: DataExportFormat = 'csv', fileName?: string): void {
    const blob =
      format === 'xlsx'
        ? new Blob([this.exportXlsx() as BlobPart], { type: XLSX_MIME })
        : new Blob([format === 'csv' ? '\ufeff' + this.exportData(format) : this.exportData(format)], { type: `${format === 'json' ? 'application/json' : format === 'tsv' ? 'text/tab-separated-values' : 'text/csv'};charset=utf-8` });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${fileName ?? this.titleText() ?? 'chart_data'}.${format}`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  /** Downloads a vector SVG of the chart. */
  downloadSvg(fileName?: string): void {
    const url = URL.createObjectURL(new Blob([this.toSVG()], { type: 'image/svg+xml' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `${fileName ?? this.titleText() ?? 'chart_export'}.svg`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  /** The chart as a vector PDF (one page the size of the chart unless `pageWidth` / `pageHeight` are given). */
  async toPDF(options: SvgToPdfOptions = {}): Promise<Uint8Array> {
    // The PDF writer loads on first use, so charts that never export PDF don't download it.
    const { svgToPdf } = await import('../export/pdf');
    return svgToPdf(this.toSVG(), { title: this.titleText() ?? undefined, ...options });
  }

  /** Downloads the chart as a vector PDF (streams compressed where the browser supports it). */
  async downloadPdf(fileName?: string, options: SvgToPdfOptions = {}): Promise<void> {
    const svg = this.toSVG();
    const { svgToPdfCompressed } = await import('../export/pdf');
    const bytes = await svgToPdfCompressed(svg, { title: this.titleText() ?? undefined, ...options });
    const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'application/pdf' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `${fileName ?? this.titleText() ?? 'chart_export'}.pdf`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  /** Prints the chart (vector) through a hidden frame. */
  print(): void {
    const svg = this.toSVG();
    const frame = document.createElement('iframe');
    frame.setAttribute('aria-hidden', 'true');
    Object.assign(frame.style, { position: 'fixed', width: '0', height: '0', border: '0', right: '0', bottom: '0' });
    document.body.appendChild(frame);
    const doc = frame.contentDocument!;
    doc.open();
    doc.write(`<!doctype html><html><head><title>${xml(this.titleText() ?? 'Chart')}</title><style>@page{margin:12mm}body{margin:0;display:flex;justify-content:center}svg{max-width:100%;height:auto}</style></head><body>${svg}</body></html>`);
    doc.close();
    const w = frame.contentWindow!;
    const done = () => setTimeout(() => frame.remove(), 500);
    w.addEventListener('afterprint', done);
    setTimeout(() => {
      w.focus();
      w.print();
      // Some browsers do not fire afterprint for frames.
      setTimeout(done, 60_000);
    }, 50);
  }

  private titleText(): string | undefined {
    const t = this.options.title;
    return typeof t === 'string' ? t : t?.text;
  }

  /** Composites the GPU canvas, overlay and chrome into an image (see `toCanvas` for `pixelRatio`). */
  async toDataURL(type: 'image/png' | 'image/jpeg' | 'image/webp' = 'image/png', quality = 0.92, options: { pixelRatio?: number; background?: boolean } = {}): Promise<string> {
    const canvas = await this.toCanvas(options);
    return canvas.toDataURL(type, quality);
  }

  async toBlob(type: 'image/png' | 'image/jpeg' | 'image/webp' = 'image/png', quality = 0.92, options: { pixelRatio?: number; background?: boolean } = {}): Promise<Blob> {
    const canvas = await this.toCanvas(options);
    return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('export failed'))), type, quality));
  }

  /**
   * Composites the GPU canvas, overlay and chrome into a canvas.
   * `pixelRatio` (default: the screen's) re-renders the GPU surface at that
   * ratio, so lines and text stay crisp in high-resolution exports; it is capped
   * by the device's texture size. `background: false` keeps it transparent.
   */
  async toCanvas(options: { pixelRatio?: number; background?: boolean } = {}): Promise<HTMLCanvasElement> {
    if (!this.surface && !this.vector) throw new Error('Chart is not rendered yet');
    // Exports show the laid-out chart, not a zoom gesture's transformed frame.
    this.settleZoom();
    // Layout pixels, also inside a CSS-transformed container.
    const rootRect = layoutBox(this.root);
    const plotRect = layoutBox(this.plotEl);
    const at = (r: DOMRect) => ({ x: (r.left - rootRect.left) / rootRect.sx, y: (r.top - rootRect.top) / rootRect.sy, height: r.height / rootRect.sy });
    const screenDpr = this.dpr;
    const maxSide = this.device?.limits.maxTextureSize ?? 4096;
    const want = options.pixelRatio && options.pixelRatio > 0 ? options.pixelRatio : screenDpr;
    const dpr = Math.max(0.25, Math.min(want, maxSide / Math.max(1, this.width, this.height)));
    const out = document.createElement('canvas');
    out.width = Math.round(rootRect.width * dpr);
    out.height = Math.round(rootRect.height * dpr);
    const g = out.getContext('2d')!;
    g.scale(dpr, dpr);
    if (options.background !== false) {
      g.fillStyle = this.options.backgroundColor && this.options.backgroundColor !== 'transparent' ? this.options.backgroundColor : this.theme.scheme === 'dark' ? '#1b1b1f' : '#ffffff';
      g.fillRect(0, 0, rootRect.width, rootRect.height);
    }
    const ox = (plotRect.left - rootRect.left) / rootRect.sx;
    const oy = (plotRect.top - rootRect.top) / rootRect.sy;
    // Render synchronously (at the export ratio) so the drawing buffer is valid for the copy.
    this.dpr = dpr;
    try {
      this.renderFrame(performance.now() + 1e6, true);
      if (this.vector) await this.vector.drawTo(g, ox, oy, plotRect.width, plotRect.height);
      else g.drawImage(this.gpuCanvas, ox, oy, plotRect.width, plotRect.height);
      g.drawImage(this.overlay, ox, oy, plotRect.width, plotRect.height);
    } finally {
      this.dpr = screenDpr;
      // Always redraw: the export frame drew the end state (and, on D3 SVG, canvas text) that the screen must not keep.
      this.engine.invalidate(this);
    }
    // Title and legend (simplified re-draw of the HTML chrome).
    g.fillStyle = this.theme.textColor;
    g.textBaseline = 'top';
    const tr = at(this.titleEl.getBoundingClientRect());
    if (this.titleEl.textContent) {
      g.font = `700 ${this.theme.titleFontSize}px ${this.theme.fontFamily}`;
      g.fillText(this.titleEl.querySelector('.rgl-title-main')?.textContent ?? '', tr.x + 8, tr.y + 2);
    }
    g.font = `${this.theme.fontSize}px ${this.theme.fontFamily}`;
    this.legend.el.querySelectorAll<HTMLElement>('.rgl-legend-item').forEach((node) => {
      const r = at(node.getBoundingClientRect());
      const e = this.legendEntries.find((x) => (this.legendOptions().labels?.[x.id] ?? x.label) === node.textContent);
      const off = node.hasAttribute('data-hidden');
      g.globalAlpha = off ? 0.38 : 1;
      g.fillStyle = e?.color ?? this.theme.textColor;
      g.beginPath();
      g.roundRect(r.x + 4, r.y + r.height / 2 - 6, 12, 12, 3);
      g.fill();
      g.globalAlpha = 1;
      g.fillStyle = off ? (this.theme.disabledTextColor ?? this.theme.mutedTextColor) : this.theme.textColor;
      g.textBaseline = 'middle';
      g.fillText(node.textContent ?? '', r.x + 22, r.y + r.height / 2);
    });
    g.globalAlpha = 1;
    return out;
  }

  /**
   * True vector export: marks, axes, labels, annotations, title and legend
   * as an SVG document (final animation state). `background: false` leaves out
   * the background rectangle (for composing several charts into one document).
   */
  toSVG(options: { background?: boolean } = {}): string {
    this.settleZoom();
    const ctx = this.ctx;
    if (!ctx) throw new Error('Chart is not rendered yet');
    const now = performance.now() + 1e6;
    // Layout pixels, also inside a CSS-transformed container.
    const rootRect = layoutBox(this.root);
    const plotRect = layoutBox(this.plotEl);
    const W = Math.round(rootRect.width);
    const H = Math.round(rootRect.height);
    const ox = (plotRect.left - rootRect.left) / rootRect.sx;
    const oy = (plotRect.top - rootRect.top) / rootRect.sy;
    const t = this.theme;
    const bg = this.options.backgroundColor && this.options.backgroundColor !== 'transparent' ? this.options.backgroundColor : t.scheme === 'dark' ? '#1b1b1f' : '#ffffff';
    const parts: string[] = options.background === false ? [] : [`<rect width="${W}" height="${H}" fill="${xml(bg)}"/>`];
    const title = this.titleEl.querySelector('.rgl-title-main')?.textContent;
    if (title) parts.push(`<text x="8" y="18" font-family="${xml(t.fontFamily)}" font-size="${t.titleFontSize}" font-weight="700" fill="${xml(t.textColor)}">${xml(title)}</text>`);
    const plot = ctx.plot;
    const body: string[] = [this.grid?.toSvg(now) ?? ''];
    for (const p of this.plugins) body.push(p.toSvg?.(now, 'back') ?? '');
    const series: string[] = [];
    for (const r of this.renderers.values()) series.push(r.toSvg?.(now) ?? '');
    const clipId = `rgl-clip-${Math.random().toString(36).slice(2, 8)}`;
    body.push(this.cartesian ? `<defs><clipPath id="${clipId}"><rect x="${plot.x - 8}" y="${plot.y - 8}" width="${plot.width + 16}" height="${plot.height + 16}"/></clipPath></defs><g clip-path="url(#${clipId})">${series.join('')}</g>` : series.join(''));
    for (const p of this.plugins) body.push(p.toSvg?.(now, 'front') ?? '');
    const text = new SvgContext(this.overlay.getContext('2d'));
    const g = text as unknown as CanvasRenderingContext2D;
    if (this.cartesian) drawAxes(g, this.cartesian, t);
    for (const r of this.renderers.values()) r.drawOverlay?.(g, ctx, now);
    for (const p of this.plugins) p.drawOverlay?.(g, ctx, now);
    parts.push(`<g transform="translate(${ox.toFixed(1)},${oy.toFixed(1)})">${body.join('')}${text}</g>`);
    // Legend entries as swatch + label at their on-screen positions.
    this.legend.el.querySelectorAll<HTMLElement>('.rgl-legend-item').forEach((node) => {
      const r = node.getBoundingClientRect();
      const label = node.querySelector('.rgl-legend-label')?.textContent ?? '';
      const e = this.legendEntries.find((x) => (this.legendOptions().labels?.[x.id] ?? x.label) === label);
      const x = (r.left - rootRect.left) / rootRect.sx + 4;
      const y = (r.top - rootRect.top + r.height / 2) / rootRect.sy;
      // Hidden entries: faded swatch, struck-through label in the disabled text color (3:1).
      const off = node.hasAttribute('data-hidden');
      const op = off ? ' opacity="0.38"' : '';
      const deco = off ? ' text-decoration="line-through"' : '';
      parts.push(`<g><rect x="${x.toFixed(1)}" y="${(y - 6).toFixed(1)}" width="12" height="12" rx="3" fill="${xml(e?.color ?? t.textColor)}"${op}/><text x="${(x + 18).toFixed(1)}" y="${y.toFixed(1)}" dominant-baseline="central" font-family="${xml(t.fontFamily)}" font-size="${t.fontSize}" fill="${xml(off ? (t.disabledTextColor ?? t.mutedTextColor) : t.textColor)}"${deco}>${xml(label)}</text></g>`);
    });
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${xml(this.root.getAttribute('aria-label') ?? '')}">${parts.join('')}</svg>`;
  }

  async copyToClipboard(): Promise<void> {
    const blob = await this.toBlob('image/png');
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
  }

  /** Downloads a PNG; `pixelRatio` (e.g. 3) gives a sharper, larger image than the screen's. */
  async download(fileName?: string, options: { pixelRatio?: number } = {}): Promise<void> {
    const url = await this.toDataURL('image/png', 0.92, options);
    const a = document.createElement('a');
    const title = typeof this.options.title === 'string' ? this.options.title : this.options.title?.text;
    a.download = `${fileName ?? title ?? 'chart_export'}.png`;
    a.href = url;
    a.click();
  }

  /**
   * Plays the entrance animation again with the current data and options: the marks are rebuilt from scratch, as on
   * the first render. Nothing else about the chart (options, zoom, hidden series, selection) changes.
   */
  replay(): void {
    if (this.destroyed || !this.device) return;
    for (const r of this.renderers.values()) r.destroy();
    this.renderers.clear();
    this.firstRender = true;
    this.relayout(true);
  }

  destroy(): void {
    this.destroyed = true;
    this.group?.leave(this);
    this.group = null;
    this.linked = null;
    this.stopSchemeWatch?.();
    this.stopSchemeWatch = null;
    if (this.a11yTimer) clearTimeout(this.a11yTimer);
    if (this.tableTimer) clearTimeout(this.tableTimer);
    this.stopDprWatch();
    if (this.wheelListener) this.plotEl.removeEventListener('wheel', this.wheelListener);
    this.sound?.stop();
    this.offImages();
    this.engine.remove(this);
    this.resizeObserver.disconnect();
    this.io?.disconnect();
    this.unwatchBox();
    if (this.settleTimer) clearTimeout(this.settleTimer);
    for (const r of this.renderers.values()) r.destroy();
    this.renderers.clear();
    this.grid?.destroy();
    this.axisHighlight?.destroy();
    for (const p of this.plugins) p.destroy?.();
    this.surface?.destroy();
    this.surface = null;
    this.vector?.destroy();
    // Drop the device so later calls (a stream handler outliving the chart) cannot allocate on it.
    this.device = null;
    this.root.remove();
  }

  /* ------------------------------------------------------------------ device */

  private attachDevice(device: GpuDevice): void {
    this.device = device;
    // The container may have moved into a shadow root (or another document) since the chart was created.
    injectStyles(this.root, this.options.nonce);
    this.updateDirection();
    if (isVectorDevice(device)) {
      // D3 renderers draw marks as SVG elements or on a 2D canvas; the overlay, tooltip and accessibility layers stay as they are.
      this.vector = device.createVectorRenderer();
      this.vector.element.setAttribute('aria-hidden', 'true');
      this.gpuCanvas.replaceWith(this.vector.element);
    } else this.surface = device.createSurface(this.gpuCanvas);
    // The renderer in use, for styling and tooling (`[data-renderer="d3-svg"]`).
    this.root.dataset.renderer = device.type;
    this.grid = new RectMark(device);
    this.axisHighlight = new RectMark(device);
    // First layout read: where a side legend goes depends on the chart's width, and the plot's size on that.
    this.rootWidth = layoutBox(this.root).width;
    if (this.updateLegendNarrow()) this.applyChrome(true);
    const r = layoutBox(this.plotEl);
    this.width = r.width;
    this.height = r.height;
    this.dpr = window.devicePixelRatio || 1;
    // The GPU spinner replaces the HTML one once a device exists.
    if (this.options.loading) this.applyChrome();
    this.relayout(true);
  }

  onDeviceChanged(device: GpuDevice): void {
    if (this.destroyed || this.vector) return; // vector devices are never lost
    const previous = this.device;
    this.surface?.destroy();
    this.surface = null;
    if (isVectorDevice(device)) {
      // The GPU backends kept failing and the engine moved to a D3 renderer: rebuild every mark for it.
      for (const r of this.renderers.values()) r.destroy();
      this.renderers.clear();
      this.grid?.destroy();
      this.axisHighlight?.destroy();
      for (const p of this.plugins) p.setDevice?.(device);
      this.attachDevice(device);
      this.emit('backend', device.type);
      return;
    }
    // A canvas keeps the context type it was first given (webgpu, or the 2D context WebGL2 blits into),
    // so a different backend needs a fresh canvas element.
    if (previous && previous.type !== device.type) {
      const canvas = document.createElement('canvas');
      canvas.setAttribute('aria-hidden', 'true');
      this.gpuCanvas.replaceWith(canvas);
      this.gpuCanvas = canvas;
    }
    this.device = device;
    this.stateEl.textContent = '';
    this.surface = device.createSurface(this.gpuCanvas);
    for (const r of this.renderers.values()) r.setDevice(device);
    this.grid?.setDevice(device);
    this.axisHighlight?.setDevice(device);
    for (const p of this.plugins) p.setDevice?.(device);
    if (previous?.type !== device.type) {
      this.root.dataset.renderer = device.type;
      this.emit('backend', device.type);
    }
    this.relayout(false);
  }

  /** The engine could not create a replacement device after a loss. */
  onDeviceFailed(error: Error): void {
    if (this.destroyed) return;
    this.stateEl.textContent = this.messages.rendererUnavailable(error.message);
  }

  /* ------------------------------------------------------------------ chrome */

  /** The legend options in effect: a left or right legend moves to the bottom while the chart is narrow. */
  private legendOptions(): LegendOptions {
    const l = this.options.legend;
    const o = typeof l === 'object' ? l : {};
    return this.legendNarrow && (o.position === 'left' || o.position === 'right') ? { ...o, position: 'bottom' } : o;
  }

  /** Recomputes whether a side legend should sit below the plot; true when that changed. */
  private updateLegendNarrow(): boolean {
    const narrow = legendBelow(this.options.legend, this.rootWidth);
    if (narrow === this.legendNarrow) return false;
    this.legendNarrow = narrow;
    return true;
  }

  private tooltipOptions(): TooltipOptions {
    const t = this.options.tooltip;
    return typeof t === 'object' ? t : {};
  }

  private applyChrome(force = true): void {
    const o = this.options;
    this.updateLegendNarrow();
    const key = JSON.stringify([o.colorScheme, o.theme, o.patterns, o.locale, o.backgroundColor, o.title, o.legend, o.loading, o.loadingText, this.legendNarrow]);
    // Text-only changes (messages) are cheap: applied on every update.
    this.applyText();
    if (!force && key === this.chromeKey) return;
    this.chromeKey = key;
    this.chromeDirty = true;
    this.watchScheme(requestedColorScheme(o.colorScheme, o.theme) === 'auto');
    this.theme = withPatterns(getTheme(o.colorScheme ?? 'light', o.theme), o.patterns);
    this.formatter = getFormatter(o.locale);
    const t = this.theme;
    const st = this.root.style;
    st.setProperty('--rgl-font', t.fontFamily);
    st.setProperty('--rgl-font-size', `${t.fontSize}px`);
    st.setProperty('--rgl-title-size', `${t.titleFontSize}px`);
    st.setProperty('--rgl-text', t.textColor);
    st.setProperty('--rgl-muted', t.mutedTextColor);
    st.setProperty('--rgl-disabled', t.disabledTextColor ?? t.mutedTextColor);
    st.setProperty('--rgl-focus', t.focusRing);
    st.setProperty('--rgl-hover', t.scheme === 'dark' ? 'rgba(255,255,255,.08)' : 'rgba(0,0,0,.05)');
    st.setProperty('--rgl-tooltip-bg', t.tooltipBackground);
    st.setProperty('--rgl-tooltip-text', t.tooltipText);
    st.setProperty('--rgl-tooltip-border', t.tooltipBorder);
    st.background = o.backgroundColor && o.backgroundColor !== 'transparent' ? o.backgroundColor : '';

    const title: TitleOptions | undefined = typeof o.title === 'string' ? { text: o.title } : o.title;
    this.titleEl.style.display = title ? '' : 'none';
    // Logical alignment: 'start' is the right edge in a right-to-left container.
    this.titleEl.style.textAlign = title?.align === 'middle' ? 'center' : title?.align === 'end' ? 'end' : 'start';
    this.titleEl.style.fontWeight = title?.fontWeight !== undefined ? String(title.fontWeight) : '';
    this.titleEl.innerHTML = title ? `<div class="rgl-title-main"></div>${title.subtitle ? '<div class="rgl-title-sub"></div>' : ''}` : '';
    if (title) {
      this.titleEl.querySelector('.rgl-title-main')!.textContent = title.text;
      if (title.subtitle) this.titleEl.querySelector('.rgl-title-sub')!.textContent = title.subtitle;
    }

    const showLegend = o.legend !== false && o.legend !== undefined;
    const lpos = this.legendOptions().position ?? 'bottom';
    this.legend.el.style.display = showLegend ? '' : 'none';
    if (!showLegend) {
      st.gridTemplateAreas = '"title" "plot"';
      st.gridTemplateRows = 'auto minmax(0, 1fr)';
      st.gridTemplateColumns = 'minmax(0, 1fr)';
    } else if (lpos === 'top' || lpos === 'bottom') {
      st.gridTemplateAreas = lpos === 'top' ? '"title" "legend" "plot"' : '"title" "plot" "legend"';
      st.gridTemplateRows = lpos === 'top' ? 'auto auto minmax(0, 1fr)' : 'auto minmax(0, 1fr) auto';
      st.gridTemplateColumns = 'minmax(0, 1fr)';
    } else {
      st.gridTemplateAreas = lpos === 'left' ? '"title title" "legend plot"' : '"title title" "plot legend"';
      st.gridTemplateRows = 'auto minmax(0, 1fr)';
      st.gridTemplateColumns = lpos === 'left' ? 'auto minmax(0, 1fr)' : 'minmax(0, 1fr) auto';
    }

    if (o.loading) {
      // With a GPU device the spinner is drawn on the overlay (so it can morph into the chart);
      // the HTML spinner covers the time before the device exists and the 'none' mode.
      const gpuSpinner = this.device && this.loadingMode() !== 'none';
      const text = xml(o.loadingText ?? this.messages.loading);
      this.stateEl.innerHTML = gpuSpinner ? `<span class="rgl-sr">${text}</span>` : `<div class="rgl-spinner"></div><div>${text}</div>`;
      this.stateEl.style.display = '';
    } else {
      this.stateEl.style.display = 'none';
    }
    this.root.setAttribute('aria-busy', String(!!o.loading));
    this.applyA11yChrome();
  }

  /** Text set on elements that only change with the `messages` option (role description, table button). */
  private applyText(): void {
    const m = this.messages;
    if (this.root.getAttribute('aria-roledescription') !== m.roleDescription) this.root.setAttribute('aria-roledescription', m.roleDescription);
    const label = this.tableVisible ? m.hideTable : m.showTable;
    if (this.tableButton.textContent !== label) this.tableButton.textContent = label;
  }

  /** Follows the system color scheme while the chart asks for 'auto' (one media query listener, removed on destroy). */
  private watchScheme(on: boolean): void {
    if (!on) {
      this.stopSchemeWatch?.();
      this.stopSchemeWatch = null;
      return;
    }
    if (this.stopSchemeWatch) return;
    this.stopSchemeWatch = watchColorScheme(() => {
      if (this.destroyed) return;
      // Chrome (CSS variables, theme) first, then series colors, which depend on the scheme.
      this.applyChrome(true);
      this.relayout(true);
    }, this.root.ownerDocument?.defaultView ?? undefined);
  }

  /** How the chart moves from its loading state to data. */
  private loadingMode(): 'morph' | 'fade' | 'none' {
    const m = this.options.loadingAnimation ?? 'morph';
    if (m === 'none') return 'none';
    // Without motion the marks just fade in.
    return m === 'morph' && !prefersReducedMotion() && this.options.animation !== false ? 'morph' : 'fade';
  }

  /**
   * Picks what the loader shows: the visible series' types and colors. Before any data has
   * arrived the series are known only from the options, in palette colors.
   */
  private chooseLoaderSeries(all: ResolvedSeries[]): void {
    const vis = all.filter((s) => !this.hidden.has(s.id));
    if (vis.length) {
      this.loaderSeries = vis.slice(0, 8).map((s) => ({ index: s.index, type: s.type, layout: (s.options as { layout?: string }).layout, css: s.colorCss, rgba: s.color }));
      return;
    }
    const pal = resolvePalette(this.options.colors, this.theme.scheme);
    this.loaderSeries = this.options.series.slice(0, 8).map((so, i) => ({ index: i, type: so.type, layout: (so as { layout?: string }).layout, css: pal[i % pal.length], rgba: resolveColor(pal[i % pal.length], this.theme.scheme) }));
  }

  /**
   * Colors the spinner, orbit and wave draw with: one per series; a lone line keeps its color; a
   * lone series of many items (bars, slices, cells) spins in the first palette colors.
   */
  private loaderLanes(): { lanes: { css: string; rgba: [number, number, number, number] }[]; laneOf: (si: number) => number } {
    const s = this.loaderSeries;
    if (s.length >= 2) {
      const at = new Map(s.map((x, i) => [x.index, i]));
      return { lanes: s.map((x) => ({ css: x.css, rgba: x.rgba })), laneOf: (si) => at.get(si) ?? 0 };
    }
    if (s.length === 1 && ['line', 'area', 'radialLine', 'radar'].includes(s[0].type)) return { lanes: [{ css: s[0].css, rgba: s[0].rgba }], laneOf: () => 0 };
    const pal = resolvePalette(this.options.colors, this.theme.scheme).slice(0, 4);
    return { lanes: pal.map((css) => ({ css, rgba: resolveColor(css, this.theme.scheme) })), laneOf: () => 0 };
  }

  /** True when the chart's bars run along x. */
  private horizontalBars(): boolean {
    return this.options.series.some((s) => s.type === 'bar' && (s as { layout?: string }).layout === 'horizontal');
  }

  /** The loader (see `loaders.ts`); frozen at the hand-off instant while it dissolves. */
  private loader(plot: Rect, now: number): LoaderFrame {
    const at = this.spinner?.endedAt ?? now;
    // With reduced motion the loader holds still (no turning, orbiting or shimmer).
    const t = prefersReducedMotion() ? 0 : at - (this.spinner?.start ?? at);
    const horizontal = this.horizontalBars();
    // Known categories: ghost bars stand in the real bar slots.
    const axis = horizontal ? this.cartesian?.yAxes[0] : this.cartesian?.xAxes[0];
    const bw = axis && isOrdinal(axis.scaleType) ? axis.scale.bandwidth() : 0;
    const bands = bw > 0 && axis!.scale.domain().length ? axis!.scale.domain().map((v) => ({ pos: axis!.scale.map(v as never) + bw / 2, size: bw })) : undefined;
    const { lanes, laneOf } = this.loaderLanes();
    return loaderFrame({
      style: this.options.loadingStyle ?? 'skeleton',
      plot,
      t,
      dark: this.theme.scheme === 'dark',
      series: this.loaderSeries,
      lanes,
      laneOf,
      horizontal,
      bands,
    });
  }

  /** The hand-off source: the loader now, anchored on the real value baseline. */
  private morphSourceAt(plot: Rect, now: number): MorphSource {
    const horizontal = this.horizontalBars();
    let base = horizontal ? plot.x : plot.y + plot.height;
    const axis = horizontal ? this.cartesian?.xAxes[0] : this.cartesian?.yAxes[0];
    if (axis && !isOrdinal(axis.scaleType)) {
      const z = axis.scale.map(0 as never);
      if (Number.isFinite(z)) base = horizontal ? Math.min(plot.x + plot.width, Math.max(plot.x, z)) : Math.min(plot.y + plot.height, Math.max(plot.y, z));
    }
    return this.loader(plot, now).source(base);
  }

  /** Draws the loader while loading; after the hand-off it dissolves while the marks leave it. */
  private drawSpinner(g: CanvasRenderingContext2D, now: number, exporting = false): boolean {
    const sp = this.spinner;
    const ctx = this.ctx;
    if (!sp || !ctx) return false;
    // The skeleton fades out under the settling marks; other loaders hand over at once, since the
    // marks start exactly where they were drawn.
    const out = (this.options.loadingStyle ?? 'skeleton') === 'skeleton' ? 260 : 120;
    const u = sp.endedAt === undefined ? 0 : Math.min(1, (now - sp.endedAt) / out);
    const fade = 1 - u * u * (3 - 2 * u);
    if (fade <= 0) {
      if (!exporting) this.spinner = null;
      return false;
    }
    this.loader(ctx.plot, now).draw(g, fade);
    // With reduced motion a running loader is a still image: no need to redraw every frame.
    return sp.endedAt !== undefined || !prefersReducedMotion();
  }

  /* ------------------------------------------------------------------ layout */

  /** Reads the container's text direction: tooltips, legend, table and controls mirror in right-to-left layouts. */
  private updateDirection(): void {
    const view = this.root.ownerDocument.defaultView;
    if (!view || !this.root.isConnected) return;
    this.rtl = view.getComputedStyle(this.root).direction === 'rtl';
    this.tooltip.rtl = this.rtl;
  }

  /** True when the container lays out right to left (`dir="rtl"` or CSS `direction: rtl`). */
  get isRtl(): boolean {
    return this.rtl;
  }

  private handleResize(): void {
    if (this.destroyed) return;
    this.plotBox = null;
    this.tooltip.invalidate();
    this.updateDirection();
    // A narrow chart moves a side legend below the plot. The chart's own width does not depend on where the
    // legend sits, so this cannot flip back and forth.
    this.rootWidth = layoutBox(this.root).width;
    if (this.updateLegendNarrow()) {
      // relayout moves the legend's entries and then measures the plot (the chrome changed).
      this.dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
      this.applyChrome(true);
      this.relayout(false);
      return;
    }
    const r = layoutBox(this.plotEl);
    const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
    const changed = r.width !== this.width || r.height !== this.height || dpr !== this.dpr;
    this.width = r.width;
    this.height = r.height;
    this.dpr = dpr;
    if (changed) this.relayout(false);
  }

  private transition(animate: boolean): TransitionOptions {
    const a = this.options.animation;
    const t = resolveTransition(typeof a === 'object' ? a : a);
    if (!animate || prefersReducedMotion() || a === false) return { ...t, duration: 0 };
    return t;
  }

  private relayout(animate: boolean, override?: TransitionOptions): void {
    if (this.destroyed) return;
    if (!this.device || this.width <= 0 || this.height <= 0) return;
    const o = this.options;
    const now = performance.now();
    const scheme = this.theme.scheme;
    const palette = resolvePalette(o.colors, scheme);
    let colorCursor = 0;
    let indexCursor = 0;
    this.hidden = new Set(o.hiddenSeries ?? this.hiddenInternal);
    // A full layout replaces any zoom preview.
    this.view = null;
    if (this.settleTimer) clearTimeout(this.settleTimer);
    this.settleTimer = null;
    this.laidZoom = new Map(this.zoom);
    if (this.zoomPending) this.zoomPending.laid = true;
    this.plotBox = null;
    // Normalizing reads every row: a layout for the same data, options and hidden set (a zoom, a resize) reuses it.
    const normKey: unknown[] = [this.dataVersion, o.series, o.data, o.dataset, o.xAxis, o.yAxis, o.idKey, o.colors, scheme, this.defs.size, [...this.hidden].join('\u0000')];
    const cached = this.normCache;
    let all: ResolvedSeries[];
    let byType: Map<string, ResolvedSeries[]>;
    if (cached && cached.key.length === normKey.length && cached.key.every((v, i) => v === normKey[i])) {
      all = cached.all;
      byType = cached.byType;
    } else {
    const nctx: NormalizeContext = {
      data: o.data,
      dataset: o.dataset,
      axisData: (dir, id) => {
        const list = dir === 'x' ? o.xAxis : o.yAxis;
        const axis = list?.find((a) => (a.id ?? (list.indexOf(a) === 0 ? dir : '')) === (id ?? dir)) ?? (id === undefined || id === dir ? list?.[0] : undefined);
        return axisCategories(axis, o.dataset);
      },
      nextColor: () => palette[colorCursor++ % palette.length],
      scheme,
      nextIndex: () => indexCursor++,
      isHidden: (id) => this.hidden.has(id),
      idKey: o.idKey,
      device: this.device,
      // Work finished later (GPU binning): normalize again and lay out.
      relayout: () => this.refresh(true),
    };

    all = [];
    o.series.forEach((so, markIndex) => {
      const def = this.defs.get(so.type);
      if (!def) {
        console.warn(`[rsc-gl] series type "${so.type}" is not registered for this chart`);
        return;
      }
      for (const s of def.normalize(so as never, nctx)) {
        s.hidden = this.hidden.has(s.id);
        s.markIndex = markIndex;
        all.push(s);
      }
    });
    // `nextIndex` also numbers default ids: series indexes are the order in the full list (0, 1, 2...).
    all.forEach((s, i) => (s.index = i));
    // Per-type processing (stacking) on visible series.
    byType = new Map<string, ResolvedSeries[]>();
    for (const s of all) {
      if (!byType.has(s.type)) byType.set(s.type, []);
      byType.get(s.type)!.push(s);
    }
    for (const [type, list] of byType) this.defs.get(type)?.process?.(list.filter((s) => !s.hidden) as never);
    this.normCache = { key: normKey, all, byType };
    this.seriesVersion++;
    }
    this.series = all;

    // Legend entries (all series, including hidden).
    this.legendEntries = [];
    for (const [type, list] of byType) {
      const def = this.defs.get(type)!;
      if (def.legendEntries) this.legendEntries.push(...def.legendEntries(list as never, this.formatter));
      else
        for (const s of list)
          this.legendEntries.push({ id: s.id, label: s.label, color: s.colorCss, shape: s.legendShape, dash: s.dash, seriesIndex: s.index });
    }
    // Marks of different types that split by the same key share series names (a bar and a line per
    // series): one legend entry each, as the legend toggles and highlights them together.
    const seenEntry = new Set<string>();
    this.legendEntries = this.legendEntries.filter((e) => !seenEntry.has(e.id) && !!seenEntry.add(e.id));
    // Patterned series (and slices) show their pattern in the legend swatch.
    legendPatterns(this.legendEntries, all, this.theme);

    // The legend (and title) take space from the plot. Fill them in first and
    // re-measure synchronously; otherwise the resulting resize would re-run
    // layout without animation and cut the entrance short.
    const legendChanged = this.legend.update(this.legendEntries, this.legendOptions(), this.hidden);
    // Reading layout forces a synchronous reflow: only do it when the chrome around the plot changed.
    if (legendChanged || this.chromeDirty || this.firstRender) {
      const pr = layoutBox(this.plotEl);
      if (pr.width > 0 && pr.height > 0) {
        this.width = pr.width;
        this.height = pr.height;
      }
      this.chromeDirty = false;
    }

    // Layout.
    const measure = this.textMeasure();
    const hasCartesian = all.some((s) => this.defs.get(s.type)?.coordinates === 'cartesian');
    let plot: Rect;
    const reserve = this.plugins.reduce((acc, p) => acc + (p.reserveBottom?.(this) ?? 0), 0);
    const reserveTop = this.plugins.reduce((acc, p) => acc + (p.reserveTop?.(this) ?? 0), 0);
    const reserveRight = this.plugins.reduce((acc, p) => acc + (p.reserveRight?.(this) ?? 0), 0);
    let margin = o.margin;
    if (reserve) margin = { ...margin, bottom: (margin?.bottom ?? 8) + reserve };
    if (reserveTop) margin = { ...margin, top: (margin?.top ?? 8) + reserveTop };
    if (reserveRight) margin = { ...margin, right: (margin?.right ?? 8) + reserveRight };
    this.layoutMargin = margin;
    if (hasCartesian) {
      this.cartesian = layoutCartesian({
        defs: this.defs,
        series: all,
        xAxis: o.xAxis,
        yAxis: o.yAxis,
        dataset: o.dataset,
        width: this.width,
        height: this.height,
        margin,
        formatter: this.formatter,
        theme: this.theme,
        measure,
        zoom: this.zoom,
      });
      plot = this.cartesian.plot;
    } else {
      this.cartesian = null;
      // With the space plugins reserve (a drilldown breadcrumb above a treemap).
      const m = { top: 8, right: 8, bottom: 8, left: 8, ...margin };
      plot = { x: m.left, y: m.top, width: Math.max(1, this.width - m.left - m.right), height: Math.max(1, this.height - m.top - m.bottom) };
    }
    const prevCart = this.prevCartesian;
    this.prevCartesian = this.cartesian;
    const cart = this.cartesian;
    const anim = typeof o.animation === 'object' ? o.animation : {};
    // Loading: marks step aside for the spinner; when it ends they enter from it.
    const mode = this.loadingMode();
    const hideMarks = !!o.loading && mode !== 'none';
    let morphFrom: MorphSource | null = null;
    let replayEntrance = false;
    if (hideMarks && !this.spinner) this.spinner = { start: now };
    else if (hideMarks && this.spinner?.endedAt !== undefined) this.spinner = { start: now };
    if (hideMarks) this.chooseLoaderSeries(all);
    else if (!o.loading && this.spinner && this.spinner.endedAt === undefined) {
      const hasData = all.some((s) => s.points.length > 0 || !!(s.options as { positions?: unknown }).positions);
      if (hasData) {
        // The real series (their colors, and whether they exist at all) are known now.
        this.chooseLoaderSeries(all);
        if (mode === 'morph') morphFrom = this.morphSourceAt(plot, now);
        else replayEntrance = true;
        this.spinner = { ...this.spinner, endedAt: now };
      } else this.spinner = null;
    }
    let transition = this.transition(animate || this.firstRender || replayEntrance || !!morphFrom);
    let retarget = false;
    if (override && !this.firstRender) {
      transition = prefersReducedMotion() || this.options.animation === false ? { ...override, duration: 0 } : override;
      this.activeTransition = transition;
      this.transitionEnd = now + transition.duration;
    } else if (!animate && !this.firstRender && now < this.transitionEnd) {
      // Resized mid-transition: retarget over the remaining time instead of snapping to the end.
      transition = { ...this.activeTransition, duration: this.transitionEnd - now, stagger: 0 };
      retarget = true;
    } else if (transition.duration > 0) {
      this.activeTransition = transition;
      // Entrances run a little longer (pie sweeps, line reveals).
      this.transitionEnd = now + transition.duration * (this.firstRender ? 1.3 : 1);
    }
    if (hideMarks && transition.duration > 0) {
      // Marks on screen step aside quickly for the loader, whatever the chart's own duration.
      transition = { ...transition, duration: Math.min(transition.duration, 300), stagger: 0 };
    }
    if (morphFrom && transition.duration > 0) {
      // The hand-off takes the loader's easing and stagger. Marks leaving a spinner, orbit or wave
      // travel further than ones settling out of the skeleton, so those get a little longer.
      const min = (this.options.loadingStyle ?? 'skeleton') === 'skeleton' ? 950 : 1300;
      transition = { ...transition, duration: Math.max(transition.duration, min), easing: morphFrom.easing, stagger: morphFrom.stagger };
      this.handoff = { start: now, duration: transition.duration };
      this.activeTransition = transition;
      this.transitionEnd = now + transition.duration;
    }
    const ctx: LayoutContext = {
      now,
      transition,
      firstRender: this.firstRender,
      enterAnimation: (this.firstRender || replayEntrance) && !morphFrom && anim.enter !== false && transition.duration > 0,
      retarget,
      theme: this.theme,
      scheme,
      formatter: this.formatter,
      plot,
      width: this.width,
      height: this.height,
      dpr: this.dpr,
      xAxis: (id) => cart?.xAxes.find((a) => a.id === (id ?? 'x')) ?? cart?.xAxes[0],
      yAxis: (id) => cart?.yAxes.find((a) => a.id === (id ?? 'y')) ?? cart?.yAxes[0],
    };
    this.ctx = ctx;
    // An entrance for a chart not yet seen: played again when it scrolls into view (`animateWhenVisible`).
    if (ctx.enterAnimation && !this.everVisible) this.entranceOwed = true;
    this.animateTicks(prevCart, cart, transition, now);

    // Renderers per type, in first-appearance order.
    for (const [type, list] of byType) {
      let r = this.renderers.get(type);
      if (!r) {
        r = this.defs.get(type)!.createRenderer(this.device);
        this.renderers.set(type, r);
      }
      // While loading, series lay out as hidden (their marks fade away); the morph pass starts new marks on the ring.
      const laid = hideMarks ? list.map((s) => ({ ...s, hidden: true })) : list;
      withMorphSource(morphFrom, () => r!.layout(laid, ctx));
    }
    for (const [type, r] of this.renderers) {
      if (!byType.has(type)) {
        r.destroy();
        this.renderers.delete(type);
      }
    }

    this.layoutGrid(ctx);
    for (const p of this.plugins) p.layout?.(this, ctx);
    // Zoomable axes are known now: plugins that drag tell the browser which touch gestures to leave alone.
    this.syncTouchAction();
    this.updateDescription();
    if (o.series.length === 0 || all.every((s) => s.points.length === 0 && !(s.options as { positions?: unknown }).positions)) {
      if (!o.loading) {
        this.stateEl.textContent = o.noDataText ?? this.messages.noData;
        this.stateEl.style.display = '';
      }
    } else if (!o.loading) this.stateEl.style.display = 'none';
    this.firstRender = false;
    // A controlled highlight that names a series which did not exist yet (first layout) applies now.
    if (!this.hl && (o.highlightedItem || (o.highlightedId !== undefined && o.highlightedId !== null))) this.applyControlledHighlight();
    this.engine.invalidate(this);
    this.emit('layout', ctx);
  }

  /** Hover fade duration: none when animations are off. */
  private get fadeMs(): number {
    return this.options.animation === false ? 0 : FADE_MS;
  }

  private prevCartesian: CartesianLayout | null = null;

  /** Builds tick label transitions between the previous and new axis layouts. */
  private animateTicks(prev: CartesianLayout | null, next: CartesianLayout | null, t: TransitionOptions, now: number): void {
    if (!next || t.duration <= 0) {
      this.tickAnim = null;
      return;
    }
    if (!prev) {
      // First render: labels fade in with the marks.
      const axes = new Map([...next.xAxes, ...next.yAxes].map((a) => [`${a.direction}:${a.id}`, a.ticks.map((tick) => ({ tick, from: tick.pos, to: tick.pos, a0: 0, a1: 1 }))]));
      this.tickAnim = { start: now, t: { ...t, easing: 'cubicOut' }, axes };
      return;
    }
    const axes = new Map<string, { tick: AxisTick; from: number; to: number; a0: number; a1: number }[]>();
    const all = (c: CartesianLayout) => [...c.xAxes, ...c.yAxes];
    const key = (a: AxisLayout) => `${a.direction}:${a.id}`;
    const prevByKey = new Map(all(prev).map((a) => [key(a), a]));
    const posIn = (a: AxisLayout, v: AxisTick['value']) => {
      const p = a.scale.map(v) + a.scale.bandwidth() / 2;
      return Number.isFinite(p) ? p : null;
    };
    for (const a of all(next)) {
      const old = prevByKey.get(key(a));
      const list: { tick: AxisTick; from: number; to: number; a0: number; a1: number }[] = [];
      const oldLabels = new Map((old?.ticks ?? []).map((tk) => [String(tk.value), tk]));
      const newLabels = new Set(a.ticks.map((tk) => String(tk.value)));
      for (const tk of a.ticks) {
        const had = oldLabels.get(String(tk.value));
        const from = had ? had.pos : old ? (posIn(old, tk.value) ?? tk.pos) : tk.pos;
        list.push({ tick: tk, from, to: tk.pos, a0: had ? 1 : 0, a1: 1 });
      }
      for (const tk of old?.ticks ?? []) {
        if (newLabels.has(String(tk.value))) continue;
        list.push({ tick: tk, from: tk.pos, to: posIn(a, tk.value) ?? tk.pos, a0: 1, a1: 0 });
      }
      axes.set(key(a), list);
    }
    this.tickAnim = { start: now, t, axes };
  }

  /** Axis layout with tick positions / opacity interpolated for the current frame. */
  private displayAxes(now: number, exporting = false): CartesianLayout | null {
    const cart = this.cartesian;
    const ta = this.tickAnim;
    if (!cart || !ta) return cart;
    const raw = Math.min(1, (now - ta.start) / ta.t.duration);
    if (raw >= 1) {
      if (!exporting) this.tickAnim = null;
      return cart;
    }
    const e = ease(raw, EASING_ID[ta.t.easing]);
    const map = (a: AxisLayout): AxisLayout => {
      const list = ta.axes.get(`${a.direction}:${a.id}`);
      if (!list) return a;
      return { ...a, ticks: list.map((x) => ({ ...x.tick, pos: x.from + (x.to - x.from) * e, alpha: x.a0 + (x.a1 - x.a0) * e })) };
    };
    return { ...cart, xAxes: cart.xAxes.map(map), yAxes: cart.yAxes.map(map) };
  }

  private layoutGrid(ctx: LayoutContext): void {
    if (!this.grid) return;
    const items: MarkItem<RectAttrs>[] = [];
    const cart = this.cartesian;
    if (cart) {
      const g = this.options.grid;
      const anyHorizontalBars = this.series.some((s) => s.type === 'bar' && (s.options as { layout?: string }).layout === 'horizontal');
      const horizontal = g ? !!g.horizontal : !anyHorizontalBars;
      const vertical = g ? !!g.vertical : anyHorizontalBars;
      const color = resolveColor(this.theme.gridColor);
      const strong = withAlpha(resolveColor(this.theme.axisColor), 0.9);
      const p = cart.plot;
      const ya = cart.yAxes[0];
      const xa = cart.xAxes[0];
      if ((horizontal || ya?.options.grid) && ya) {
        for (const t of ya.ticks) {
          if (t.pos < p.y - 0.5 || t.pos > p.y + p.height + 0.5) continue;
          const isZero = !isOrdinal(ya.scaleType) && Number(t.value) === 0;
          const value: RectAttrs = { x: p.x, y: t.pos - 0.5, width: p.width, height: 1, color: isZero && ya.options.baseline !== false ? strong : color, radius: 0, corners: 0 };
          items.push({ key: `gy|${String(t.value)}`, seriesIndex: -1, dataIndex: -1, value, enter: { ...value, color: [color[0], color[1], color[2], 0] } });
        }
      }
      if ((vertical || xa?.options.grid) && xa) {
        for (const t of xa.ticks) {
          if (t.pos < p.x - 0.5 || t.pos > p.x + p.width + 0.5) continue;
          const isZero = !isOrdinal(xa.scaleType) && Number(t.value) === 0;
          const value: RectAttrs = { x: t.pos - 0.5, y: p.y, width: 1, height: p.height, color: isZero ? strong : color, radius: 0, corners: 0 };
          items.push({ key: `gx|${String(t.value)}`, seriesIndex: -1, dataIndex: -1, value, enter: { ...value, color: [color[0], color[1], color[2], 0] } });
        }
      }
    }
    this.grid.update(items, { ...ctx.transition, stagger: 0 }, ctx.now);
  }

  private updateDescription(): void {
    const o = this.options;
    const set = (label: string) => {
      if (this.root.getAttribute('aria-label') !== label) this.root.setAttribute('aria-label', label);
      // Name the data table after the chart, so several charts on a page are told apart.
      const tableLabel = this.messages.tableLabel(label);
      if (this.tableEl.getAttribute('aria-label') !== tableLabel) this.tableEl.setAttribute('aria-label', tableLabel);
    };
    this.navCache.clear();
    this.applyA11yChrome();
    this.scheduleA11y();
    if (o.description) return set(o.description);
    const m = this.messages;
    const types = [...new Set(this.series.map((s) => m.typeName(s.type)))];
    const shown = this.series.filter((s) => !s.hidden);
    // Generated ids ("pie-0", "sankey") say nothing: leave them out.
    const generated = (s: ResolvedSeries) => s.label === s.type || (s.label.startsWith(`${s.type}-`) && /^\d+$/.test(s.label.slice(s.type.length + 1)));
    const named = shown.filter((s) => !generated(s)).map((s) => s.label);
    const title = typeof o.title === 'string' ? o.title : o.title?.text;
    set(m.chartLabel({ title, types, count: shown.length, named: named.slice(0, 8), more: named.length > 8 }));
  }

  /* ------------------------------------------------------------------ accessibility */

  /** Keyboard shortcut attributes and the optional visible "Data table" button. */
  private applyA11yChrome(): void {
    const o = this.options;
    const keys = o.keyboardNavigation === false ? '' : `ArrowLeft ArrowRight ArrowUp ArrowDown Home End PageUp PageDown Enter Escape T ?${o.sonification ? ' S' : ''}`;
    if (keys) {
      if (this.root.getAttribute('aria-keyshortcuts') !== keys) this.root.setAttribute('aria-keyshortcuts', keys);
    } else this.root.removeAttribute('aria-keyshortcuts');
    this.tableButton.hidden = !o.dataTableButton;
  }

  /**
   * Rebuilds the generated summary and the data table shortly after layout
   * (throttled, so streaming charts don't rebuild them every frame).
   */
  private scheduleA11y(): void {
    if (this.a11yTimer || typeof setTimeout === 'undefined') return;
    this.a11yTimer = setTimeout(() => {
      this.a11yTimer = null;
      if (this.destroyed) return;
      this.updateSummary();
      // A table someone is looking at (shown, or read with focus inside it) follows the data closely; a hidden
      // one is rebuilt once updates pause, so streaming charts don't rebuild it four times a second.
      // The first table comes right away (it is part of the chart's description).
      if (this.tableVisible || this.tableHasFocus() || !this.tableReady) this.refreshTable();
      else this.scheduleHiddenTable();
    }, 250);
  }

  /** The data table was filled in at least once. */
  private tableReady = false;

  /** Builds the data table, or for a hidden table of a very large data set, says how to build it. */
  private refreshTable(): void {
    if (this.tableTimer) {
      clearTimeout(this.tableTimer);
      this.tableTimer = null;
    }
    this.tableReady = true;
    if (this.tableVisible || this.totalPoints() <= TABLE_AUTO_POINTS) this.buildTable();
    else this.tableEl.textContent = this.messages.tableTooLarge;
  }

  /** Debounced rebuild of the hidden (screen-reader) data table: TABLE_DEBOUNCE after the last update, at most TABLE_MAX_WAIT late. */
  private scheduleHiddenTable(): void {
    const now = Date.now();
    if (!this.tableTimer) this.tableAskedAt = now;
    else clearTimeout(this.tableTimer);
    const wait = Math.max(0, Math.min(TABLE_DEBOUNCE, this.tableAskedAt + TABLE_MAX_WAIT - now));
    this.tableTimer = setTimeout(() => {
      this.tableTimer = null;
      if (!this.destroyed) this.refreshTable();
    }, wait);
  }

  /** Focus is inside the data table (a screen reader user is reading it). */
  private tableHasFocus(): boolean {
    const active = this.activeElement();
    return !!active && this.tableEl.contains(active);
  }

  /** The focused element in the chart's document or shadow root. */
  private activeElement(): Element | null {
    const root = this.root.getRootNode() as Document | ShadowRoot;
    return (root as Document).activeElement ?? null;
  }

  /** True when keyboard focus is on the chart or inside it (it was clicked or tabbed to). Works inside shadow roots. */
  hasFocus(): boolean {
    const active = this.activeElement();
    return !!active && (active === this.root || this.root.contains(active));
  }

  private totalPoints(): number {
    return this.series.reduce((a, s) => a + (s.hidden ? 0 : pointCount(s)), 0);
  }

  /** Formats x values the way the item's category axis does (for `describeItem` / `summarize`). */
  private describeContext(): DescribeContext {
    return {
      formatX: (s, v) => {
        const def = this.defs.get(s.type);
        const horizontal = (s.options as { layout?: string }).layout === 'horizontal';
        const axis = def?.coordinates === 'cartesian' ? (horizontal ? this.ctx?.yAxis(s.yAxisId) : this.ctx?.xAxis(s.xAxisId)) : undefined;
        try {
          if (axis) return axis.format(v, 'tooltip');
        } catch {
          /* fall through to plain text */
        }
        return plainX(v);
      },
    };
  }

  /**
   * The generated description: what the chart shows plus a type-specific
   * summary (min, max and trend for lines, total and largest share for pies, ...).
   * Screen readers read it as the chart's description (`aria-describedby`).
   */
  describe(): string {
    const vis = this.series.filter((s) => !s.hidden);
    const label = this.root.getAttribute('aria-label') ?? '';
    const byType = new Map<string, ResolvedSeries[]>();
    for (const s of vis) {
      if (!byType.has(s.type)) byType.set(s.type, []);
      byType.get(s.type)!.push(s);
    }
    const parts: string[] = [];
    const ctx = this.describeContext();
    const m = this.messages;
    for (const [type, list] of byType) {
      const def = this.defs.get(type);
      try {
        const text = withMessages(m, () => def?.summarize?.(list as never, this.formatter, ctx));
        if (text) parts.push(text);
      } catch {
        /* a summary is a nicety: never break layout over it */
      }
    }
    if (this.options.keyboardNavigation !== false) parts.push(m.keyboardHint);
    return [label.endsWith('.') ? label : `${label}.`, ...parts].filter((t) => t && t !== '.').join(' ');
  }

  private updateSummary(): void {
    const text = this.describe();
    if (text !== this.a11yText) {
      this.a11yText = text;
      this.summaryEl.textContent = text;
    }
  }

  /** Builds the data table from `getDataRows()` (first rows only for very large data). */
  private buildTable(): void {
    const data = this.getDataRows();
    // One series in long form: its name in every row says nothing.
    const single = data.columns[0] === 'Series' && data.columns.length === 3 && this.series.filter((s) => !s.hidden).length === 1;
    const columns = single ? data.columns.slice(1) : data.columns;
    // Only the rows the table shows are copied (the caption reports the full count).
    const shown = data.rows.length > TABLE_MAX_ROWS ? data.rows.slice(0, TABLE_MAX_ROWS) : data.rows;
    const rows = single ? shown.map((r) => r.slice(1)) : shown;
    const vis = this.series.filter((s) => !s.hidden);
    const long = single || (columns[0] === 'Series' && columns.length === 3);
    // Long tables (one row per item) get the tooltip text as a "Details" column when it says more than the value.
    const details: string[] = [];
    if (long) {
      for (const s of vis) {
        const def = this.defs.get(s.type);
        for (const p of s.points) {
          if (details.length >= TABLE_MAX_ROWS) break;
          let d = '';
          try {
            d = def?.formatValue ? def.formatValue(s, p, this.formatter) : '';
          } catch {
            /* keep the cell empty */
          }
          details.push(d === formatSeriesValue(s, p.y, this.formatter, 'tooltip', p.index) ? '' : d);
        }
      }
    }
    const withDetails = details.some(Boolean);
    const dimAxis = this.ctx?.xAxis(vis[0]?.xAxisId);
    const cellText = (v: unknown, col: number): string => {
      if (v === null || v === undefined) return '';
      if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(v) && dimAxis) return dimAxis.format(new Date(v), 'tooltip');
      if (typeof v === 'number') {
        // The series' own format applies to its values only, not to the x / label column.
        const s = !long ? vis[col - 1] : single && col === columns.length - 1 ? vis[0] : undefined;
        return s ? formatSeriesValue(s, v, this.formatter, 'tooltip') : this.formatter.number(v);
      }
      return String(v);
    };
    const doc = this.root.ownerDocument;
    const table = doc.createElement('table');
    const caption = doc.createElement('caption');
    const title = this.titleText();
    const m = this.messages;
    caption.textContent = `${m.tableCaption(title)}${data.rows.length > TABLE_MAX_ROWS ? m.tableTruncated(this.formatter.number(TABLE_MAX_ROWS), this.formatter.number(data.rows.length)) : ''}`;
    table.append(caption);
    const head = table.createTHead().insertRow();
    for (const c of [...columns, ...(withDetails ? [m.tableDetails] : [])]) {
      const th = doc.createElement('th');
      th.scope = 'col';
      th.textContent = c;
      head.append(th);
    }
    const body = table.createTBody();
    rows.slice(0, TABLE_MAX_ROWS).forEach((r, ri) => {
      const tr = body.insertRow();
      r.forEach((v, ci) => {
        const cell = doc.createElement(ci === 0 ? 'th' : 'td');
        if (ci === 0) (cell as HTMLTableCellElement).scope = 'row';
        cell.textContent = cellText(v, ci);
        tr.append(cell);
      });
      if (withDetails) tr.insertCell().textContent = details[ri] ?? '';
    });
    this.tableEl.replaceChildren(table);
    // Small tables are part of the chart's description; big ones stay one T press away.
    const describedBy = data.rows.length <= TABLE_DESCRIBE_ROWS ? `${this.summaryEl.id} ${this.tableEl.id}` : this.summaryEl.id;
    if (this.root.getAttribute('aria-describedby') !== describedBy) this.root.setAttribute('aria-describedby', describedBy);
  }

  /** Whether the data table is shown on screen (it is always available to screen readers). */
  get dataTableVisible(): boolean {
    return this.tableVisible;
  }

  /** Shows or hides the data table on top of the plot (`T` key, or the "Data table" button). */
  toggleDataTable(show = !this.tableVisible): void {
    this.tableVisible = show;
    if (show) {
      this.buildTable();
      this.setHelp(false);
    }
    this.tableEl.className = show ? 'rgl-panel rgl-table' : 'rgl-sr';
    this.tableEl.tabIndex = show ? 0 : -1;
    this.tableButton.setAttribute('aria-expanded', String(show));
    const m = this.messages;
    this.tableButton.textContent = show ? m.hideTable : m.showTable;
    this.announce(show ? m.tableShown : m.tableHidden);
  }

  /** Keyboard shortcuts, as listed by the `?` key. */
  get keyboardShortcuts(): [string, string][] {
    return this.messages.shortcuts({ sonification: !!this.options.sonification });
  }

  private setHelp(show: boolean): void {
    this.helpVisible = show;
    this.helpEl.hidden = !show;
    if (!show) return;
    const doc = this.root.ownerDocument;
    const h = doc.createElement('div');
    h.className = 'rgl-panel-title';
    h.textContent = this.messages.shortcutsTitle;
    const dl = doc.createElement('dl');
    for (const [k, a] of this.keyboardShortcuts) {
      const dt = doc.createElement('dt');
      dt.textContent = k;
      const dd = doc.createElement('dd');
      dd.textContent = a;
      dl.append(dt, dd);
    }
    this.helpEl.replaceChildren(h, dl);
  }

  /** Announces text through the chart's live region (screen readers read it politely). */
  announce(text: string): void {
    // Re-announcing the same sentence needs a change in the region's text.
    this.liveRegion.textContent = this.liveRegion.textContent === text ? `${text} ` : text;
  }

  /** Sentence for a focused item: the series type's `describeItem`, the host's override, or the generic one. */
  describeItem(s: ResolvedSeries, pt: SeriesPoint): string {
    const def = this.defs.get(s.type);
    let text = '';
    const m = this.messages;
    try {
      text = withMessages(m, () => def?.describeItem?.(s, pt, this.formatter, this.describeContext())) ?? '';
    } catch {
      text = '';
    }
    if (!text) {
      const tip = this.itemTooltip({ series: s, dataIndex: pt.index, anchor: { x: 0, y: 0 }, distance: 0 }, { x: 0, y: 0 });
      const it = tip.items[0];
      text = m.itemText({ series: s.label, category: tip.axisLabel, label: it?.label, value: it?.formattedValue ?? '' });
    }
    const custom = this.options.describeItem;
    return custom ? custom({ seriesId: s.id, dataIndex: pt.index, datum: pt.datum, value: pt.y }, text) : text;
  }

  /** Positions keyboard focus can land on: drawn, not hidden, with an on-screen anchor. Null when every position is reachable. */
  private navList(s: ResolvedSeries): number[] | null {
    if (this.navCache.has(s.id)) return this.navCache.get(s.id)!;
    const n = pointCount(s);
    let list: number[] | null = null;
    // Huge series (typed arrays, millions of points) skip the check: every position is reachable.
    if (n <= NAV_CHECK_MAX) {
      const r = this.renderers.get(s.type);
      const now = performance.now();
      const ok: number[] = [];
      // The series' own visiting order (as drawn), else data order.
      const order = this.defs.get(s.type)?.navOrder?.(s as never) ?? null;
      for (let k = 0; k < (order ? order.length : n); k++) {
        const i = order ? order[k] : k;
        const pt = pointAt(s, i);
        if (!pt || pt.datum?.__hidden) continue;
        if (r?.itemAnchor && !r.itemAnchor(s.id, pt.index, now)) continue;
        ok.push(i);
      }
      list = ok.length === n && !order ? null : ok;
    }
    this.navCache.set(s.id, list);
    return list;
  }

  /** Position of the nearest reachable item above (dir -1) or below (dir 1) the one at `pos`, by on-screen anchors. */
  private spatialStep(s: ResolvedSeries, pos: number, dir: 1 | -1): number | null {
    const r = this.renderers.get(s.type);
    const n = pointCount(s);
    if (!r?.itemAnchor || n > NAV_CHECK_MAX) return null;
    const now = performance.now();
    const at = (i: number) => {
      const pt = pointAt(s, i);
      return pt ? r.itemAnchor!(s.id, pt.index, now) : null;
    };
    const a0 = at(pos);
    if (!a0) return null;
    let best: number | null = null;
    let bestScore = Infinity;
    for (const i of this.navList(s) ?? Array.from({ length: n }, (_, k) => k)) {
      const a = at(i);
      if (!a) continue;
      const dy = (a.y - a0.y) * dir;
      if (dy <= 1) continue;
      const score = dy + 3 * Math.abs(a.x - a0.x);
      if (score < bestScore) {
        bestScore = score;
        best = i;
      }
    }
    return best;
  }

  /** Plays a series as tones: pitch follows the value, left to right in stereo. */
  private sonify(s: ResolvedSeries): void {
    if (this.sound) {
      this.sound.stop();
      this.announce(this.messages.soundStopped);
      return;
    }
    const AC = (globalThis as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext }).AudioContext ?? (globalThis as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return this.announce(this.messages.soundUnavailable);
    const vals: number[] = [];
    const nav = this.navList(s);
    const n = nav ? nav.length : pointCount(s);
    const take = Math.min(n, 64);
    for (let k = 0; k < take; k++) {
      const pt = pointAt(s, nav ? nav[Math.floor((k * n) / take)] : Math.floor((k * n) / take));
      if (pt && pt.y !== null && Number.isFinite(pt.y)) vals.push(pt.y);
    }
    if (!vals.length) return this.announce(this.messages.nothingToPlay);
    const lo = Math.min(...vals);
    const hi = Math.max(...vals);
    const ctx = new AC();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    const pan = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
    osc.type = 'triangle';
    osc.connect(gain);
    (pan ? gain.connect(pan) : gain).connect(ctx.destination);
    const step = Math.max(0.09, Math.min(0.2, 6 / vals.length));
    const t0 = ctx.currentTime + 0.05;
    gain.gain.setValueAtTime(0.0001, t0);
    vals.forEach((v, i) => {
      const t = t0 + i * step;
      // Two octaves from 220 Hz: low values sound low.
      osc.frequency.setValueAtTime(220 * Math.pow(4, hi > lo ? (v - lo) / (hi - lo) : 0.5), t);
      pan?.pan.setValueAtTime(vals.length > 1 ? -0.8 + (1.6 * i) / (vals.length - 1) : 0, t);
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(0.12, t + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + step * 0.9);
    });
    const stop = () => {
      if (this.sound?.ctx !== ctx) return;
      this.sound = null;
      try {
        osc.stop();
      } catch {
        /* already stopped */
      }
      void ctx.close();
    };
    osc.onended = stop;
    osc.start(t0);
    osc.stop(t0 + vals.length * step + 0.05);
    this.sound = { ctx, stop };
    this.announce(this.messages.playing({ series: s.label, count: this.formatter.number(vals.length), low: this.formatter.number(lo), high: this.formatter.number(hi) }));
  }

  /* ------------------------------------------------------------------ rendering */

  private highlightUniform(now: number): [number, number, number, number] {
    const t = this.fadeStart > 0 && this.fadeMs > 0 ? Math.min(1, (now - this.fadeStart) / this.fadeMs) : 1;
    const f = this.fadeFrom + (this.fadeTo - this.fadeFrom) * ease(t, EASING_ID.cubicOut);
    const hl = this.hl;
    if (!hl && f <= 0.001) return [-1, -1, 1, 0];
    const scope = this.scopeFor(hl ? this.series.find((s) => s.index === hl.seriesIndex) : undefined);
    const fadeAlpha = scope.fade === 'none' ? 1 : 1 - f * (1 - this.theme.fadeOpacity);
    const idx = scope.highlight === 'series' || !hl ? -1 : hl.dataIndex;
    return [hl?.seriesIndex ?? this.lastHl.seriesIndex, hl ? idx : this.lastHl.dataIndex, fadeAlpha, 1];
  }

  private lastHl: { seriesIndex: number; dataIndex: number } = { seriesIndex: -1, dataIndex: -1 };

  renderFrame(now: number, force = false): boolean {
    const t0 = perfOn() ? performance.now() : 0;
    // Zoom changes made since the last frame: applied once, here.
    if (!force && this.zoomPending) this.flushZoom();
    if ((!this.surface && !this.vector) || !this.ctx || this.width <= 0) return false;
    // Off-screen: no redraws or animation frames (the first frame still draws). Coming into view draws again.
    if (!force && this.visibility === 'hidden' && this.drawn) return false;
    this.drawn = true;
    const ctx = this.ctx;
    const dpr = this.dpr;
    const pw = Math.round(this.width * dpr);
    const ph = Math.round(this.height * dpr);
    const highlight = this.highlightUniform(now);
    // `force` renders a one-off export frame: nothing below may tidy away running hand-offs.
    const frame: FrameState = { now, width: this.width, height: this.height, dpr, highlight, exporting: force };
    if (this.vector) this.renderVector(this.vector, frame, ctx);
    else this.renderGpu(this.surface!, frame, ctx, pw, ph);
    this.renderOverlay(frame, ctx, pw, ph, force);
    const again = this.finishFrame(now, force);
    if (t0) perfMeasure('rgl:frame', t0);
    return again;
  }

  private renderGpu(surface: GpuSurface, frame: FrameState, ctx: LayoutContext, pw: number, ph: number): void {
    const dpr = frame.dpr;
    surface.resize(pw, ph);
    const pass = surface.beginFrame({ clearColor: [0, 0, 0, 0] });
    pass.setViewport({ x: 0, y: 0, width: pw, height: ph });
    pass.setScissor(null);
    const noHl: FrameState = { ...frame, highlight: [-1, -1, 1, 0] };
    this.grid?.draw(pass, noHl);
    for (const p of this.plugins) p.drawBack?.(pass, noHl, ctx);
    if (this.cartesian) {
      const p = this.cartesian.plot;
      // Small slack so edge markers are not cut; exact clipping while zoomed.
      const m = this.zoom.size ? 0 : 8;
      pass.setScissor({ x: Math.floor((p.x - m) * dpr), y: Math.floor((p.y - m) * dpr), width: Math.ceil((p.width + 2 * m) * dpr), height: Math.ceil((p.height + 2 * m) * dpr) });
    }
    this.drawAxisHighlight(pass, noHl);
    // During a zoom preview the marks keep their layout and move by the view transform.
    const v = this.view;
    const markFrame: FrameState = v ? { ...frame, view: v.transform } : frame;
    const markCtx = v ? v.laidCtx : ctx;
    for (const r of this.renderers.values()) r.draw(pass, markFrame, markCtx);
    for (const p of this.plugins) p.drawPlot?.(pass, frame, ctx);
    pass.setScissor(null);
    for (const p of this.plugins) p.drawFront?.(pass, noHl, ctx);
    pass.end();
  }

  /** D3 renderers: the same layers as `renderGpu`, as keyed vector nodes. */
  private renderVector(vector: VectorRenderer, frame: FrameState, ctx: LayoutContext): void {
    const noHl: FrameState = { ...frame, highlight: [-1, -1, 1, 0] };
    const live = !frame.exporting;
    const back: SvgNode[] = this.grid ? this.grid.svgNodes(frame.now, undefined, live) : [];
    for (const p of this.plugins) if (p.svgNodes) back.push(...p.svgNodes(noHl, ctx, 'back'));
    this.updateAxisHighlight(frame.now);
    const plot: SvgNode[] = this.axisHighlight && this.cartesian ? this.axisHighlight.svgNodes(frame.now) : [];
    for (const [type, r] of this.renderers) {
      if (r.svgNodes) plot.push(...r.svgNodes(frame, ctx));
      else warnNoVector(type);
    }
    for (const p of this.plugins) if (p.svgNodes) plot.push(...p.svgNodes(frame, ctx, 'plot'));
    const front: SvgNode[] = [];
    for (const p of this.plugins) if (p.svgNodes) front.push(...p.svgNodes(noHl, ctx, 'front'));
    let plotClip: VectorScene['plotClip'] = null;
    if (this.cartesian) {
      const p = this.cartesian.plot;
      const m = this.zoom.size ? 0 : 8;
      plotClip = { x: p.x - m, y: p.y - m, width: p.width + 2 * m, height: p.height + 2 * m };
    }
    vector.render({ width: frame.width, height: frame.height, dpr: frame.dpr, back, plot, plotClip, front });
  }

  private renderOverlay(frame: FrameState, ctx: LayoutContext, pw: number, ph: number, force: boolean): void {
    const now = frame.now;
    const dpr = frame.dpr;
    const ov = this.overlay;
    if (ov.width !== pw || ov.height !== ph) {
      ov.width = pw;
      ov.height = ph;
    }
    const g = ov.getContext('2d')!;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, pw, ph);
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    // Text layer: axes, labels and plugin overlays. D3 SVG draws it as SVG text (on screen; exports keep canvas
    // text, since an SVG drawn as an image cannot use the page's web fonts); every other renderer uses the overlay.
    const svgText = !force && this.vector?.renderText ? new SvgContext(g) : null;
    const t = svgText ? (svgText as unknown as CanvasRenderingContext2D) : g;
    const axesNow = this.displayAxes(now, force);
    if (axesNow) drawAxes(t, axesNow, this.theme);
    // During the loading hand-off, labels fade in over the last part, as the marks arrive.
    const ho = this.handoff;
    const hoT = ho ? (now - ho.start) / ho.duration : 1;
    if (hoT >= 1 && !force) this.handoff = null;
    if (hoT < 1) {
      const a = Math.min(1, Math.max(0, (hoT - 0.6) / 0.4));
      if (a > 0) {
        const faded = fadedContext(t, a * a * (3 - 2 * a));
        for (const r of this.renderers.values()) r.drawOverlay?.(faded, ctx, now);
        t.globalAlpha = 1;
      }
    } else if (!this.view) for (const r of this.renderers.values()) r.drawOverlay?.(t, ctx, now);
    this.drawLinkedSelections(t);
    for (const p of this.plugins) p.drawOverlay?.(t, ctx, now);
    if (svgText) this.vector!.renderText!(String(svgText));
    this.drawFocusRing(g, now);
    this.spinning = this.drawSpinner(g, now, force) || hoT < 1;
  }

  /** Set by `renderOverlay`: the loading spinner or its hand-off is still running. */
  private spinning = false;

  private finishFrame(now: number, force: boolean): boolean {
    const spinning = this.spinning;

    let animating = false;
    for (const r of this.renderers.values()) animating ||= r.isAnimating(now);
    animating ||= !!this.grid?.isAnimating(now);
    for (const p of this.plugins) animating ||= !!p.isAnimating?.(now);
    animating ||= !!this.tickAnim;
    animating ||= this.fadeStart > 0 && now - this.fadeStart < this.fadeMs;
    animating ||= spinning;
    // An export frame (force) draws the end state without finishing the animations on screen.
    if (force) return false;
    if (!animating && this.fadeStart > 0) {
      this.fadeStart = 0;
      this.fadeFrom = this.fadeTo;
    }
    this.emit('render', now);
    return animating;
  }

  private drawAxisHighlight(pass: Parameters<RectMark['draw']>[0], frame: FrameState): void {
    if (!this.axisHighlight || !this.cartesian) return;
    this.updateAxisHighlight(frame.now);
    this.axisHighlight.draw(pass, frame);
  }

  /** Points the axis-highlight mark at the hovered category (band or line). */
  private updateAxisHighlight(now: number): void {
    if (!this.axisHighlight || !this.cartesian) return;
    const hov = this.axisHover;
    const items: MarkItem<RectAttrs>[] = [];
    const mode = this.options.axisHighlight?.x;
    if (hov && mode !== 'none') {
      const p = this.cartesian.plot;
      const a = hov.axis;
      const band = a.scale.bandwidth();
      const color = this.theme.scheme === 'dark' ? [1, 1, 1, 0.07] : [0, 0, 0, 0.05];
      const lineColor = withAlpha(resolveColor(this.theme.axisColor), 0.8);
      if (a.direction === 'x') {
        const x = a.scale.map(hov.value);
        if (band > 0 && mode !== 'line') items.push({ key: 'ah', seriesIndex: -1, dataIndex: -1, value: { x: x - a.scale.step() * 0.1, y: p.y, width: band + a.scale.step() * 0.2, height: p.height, color: color as never, radius: 0, corners: 0 } });
        else items.push({ key: 'ah', seriesIndex: -1, dataIndex: -1, value: { x: x + band / 2 - 0.5, y: p.y, width: 1, height: p.height, color: lineColor, radius: 0, corners: 0 } });
      } else {
        const y = a.scale.map(hov.value);
        items.push({ key: 'ah', seriesIndex: -1, dataIndex: -1, value: { x: p.x, y: y - a.scale.step() * 0.1, width: p.width, height: band + a.scale.step() * 0.2, color: color as never, radius: 0, corners: 0 } });
      }
    }
    this.axisHighlight.update(items, { duration: 0, easing: 'linear', stagger: 0 }, now);
  }

  private drawFocusRing(g: CanvasRenderingContext2D, now: number): void {
    if (!this.focusIndex || this.hl?.source !== 'keyboard' || this.activeElement() !== this.root) return;
    const s = this.visibleSeries()[this.focusIndex.series];
    const pt = s ? pointAt(s, this.focusIndex.point) : undefined;
    if (!s || !pt) return;
    const a = this.anchorAt(s, pt.index, now);
    if (!a) return;
    g.save();
    g.strokeStyle = this.theme.focusRing;
    g.lineWidth = 2;
    g.beginPath();
    g.arc(a.x, a.y, 9, 0, Math.PI * 2);
    g.stroke();
    g.restore();
  }

  /* ------------------------------------------------------------------ interaction */

  private scopeFor(s?: ResolvedSeries): Required<HighlightScopeOptions> {
    const own = s?.options.highlightScope ?? this.options.highlightScope ?? {};
    return { highlight: own.highlight ?? 'item', fade: own.fade ?? 'global' };
  }

  private setHighlight(next: HighlightState | null): void {
    const prev = this.hl;
    const same = prev && next && prev.seriesIndex === next.seriesIndex && prev.dataIndex === next.dataIndex;
    if (same) {
      this.hl = next;
      return;
    }
    if (!next && (this.options.highlightedItem || (this.options.highlightedId !== undefined && this.options.highlightedId !== null))) {
      // Fall back to the controlled highlight when the pointer leaves.
      this.hl = null;
      this.applyControlledHighlight();
      return;
    }
    const now = performance.now();
    const cur = this.currentFade(now);
    if (prev) this.lastHl = { seriesIndex: prev.seriesIndex, dataIndex: prev.dataIndex };
    this.hl = next;
    if (!!prev !== !!next) {
      this.fadeFrom = cur;
      this.fadeTo = next ? 1 : 0;
      this.fadeStart = now;
    }
    const s = next ? this.series.find((x) => x.index === next.seriesIndex) : null;
    this.legend.setFaded(next ? next.seriesIndex : null, next?.dataIndex);
    const id: ItemIdentifier | null = s ? { seriesId: s.id, dataIndex: next!.dataIndex >= 0 ? next!.dataIndex : undefined } : null;
    // Highlights shown for a linked chart's hover are not the user's doing here: no callback.
    if (next?.source !== 'controlled' && (next ?? prev)?.source !== 'sync') this.options.onHighlightChange?.(id);
    // Mark hover callbacks: pointer moves between items, or leaves the last one.
    if (next?.source === 'pointer' && s && id) this.options.onItemHover?.({ ...id, datum: id.dataIndex !== undefined ? datumOf(s, id.dataIndex) : undefined, markIndex: s.markIndex });
    else if (!next && prev?.source === 'pointer') this.options.onItemHover?.(null);
    this.emit('highlight', id);
    this.engine.invalidate(this);
  }

  private currentFade(now: number): number {
    if (this.fadeStart <= 0 || this.fadeMs <= 0) return this.fadeTo;
    const t = Math.min(1, (now - this.fadeStart) / this.fadeMs);
    return this.fadeFrom + (this.fadeTo - this.fadeFrom) * ease(t, EASING_ID.cubicOut);
  }

  private applyControlledHighlight(): void {
    const byId = this.options.highlightedId;
    if (this.options.highlightedItem === undefined && byId !== undefined) {
      if (byId === null) {
        if (this.hl?.source === 'controlled') this.setHighlight(null);
        return;
      }
      const key = this.options.idKey;
      for (const s of this.series) {
        const pt = s.points.find((p) => {
          const d = p.datum as Record<string, unknown> | undefined;
          return d && String(key ? d[key] : (d.id ?? d.key)) === String(byId);
        });
        if (pt) return this.setHighlight({ seriesIndex: s.index, dataIndex: pt.index, source: 'controlled' });
      }
      return;
    }
    const h = this.options.highlightedItem;
    if (h === undefined) return;
    if (h === null) {
      if (this.hl?.source === 'controlled') this.setHighlight(null);
      return;
    }
    const s = this.series.find((x) => x.id === h.seriesId);
    if (s) this.setHighlight({ seriesIndex: s.index, dataIndex: h.dataIndex ?? -1, source: 'controlled' });
  }

  private toggleEntry(id: string): void {
    this.options.onLegendClick?.(id);
    const lo = this.legendOptions();
    if (lo.toggleable === false) return;
    const next = new Set(this.hidden);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    // Never hide everything.
    if (next.size >= this.legendEntries.length) return;
    this.options.onHiddenSeriesChange?.([...next]);
    if (!this.options.hiddenSeries) {
      this.hiddenInternal = next;
      this.setHighlight(null);
      this.relayout(true);
    }
  }

  private visibleSeries(): ResolvedSeries[] {
    return this.series.filter((s) => !s.hidden && !s.options.excludeFromInteraction);
  }

  private localPoint(e: { clientX: number; clientY: number }) {
    return this.clientToPlot(e.clientX, e.clientY);
  }

  /** A screen point (e.g. a pointer event's clientX / clientY) in plot pixels, also inside CSS-transformed containers. */
  clientToPlot(clientX: number, clientY: number): { x: number; y: number } {
    // Reading the box forces layout: cached until a resize, scroll or new pointer entry moves it.
    const r = (this.plotBox ??= layoutBox(this.plotEl));
    return { x: (clientX - r.left) / r.sx, y: (clientY - r.top) / r.sy };
  }

  /** Calls a pointer hook on each plugin until one consumes the event. */
  private dispatch(hook: 'onPointerDown' | 'onPointerMove' | 'onPointerUp' | 'onWheel' | 'onDoubleClick', e: Event, p: PlotPoint): boolean {
    return this.plugins.some((pl) => (pl[hook] as ((e: Event, p: PlotPoint) => boolean | void) | undefined)?.call(pl, e, p) === true);
  }

  /** Attaches the (non-passive) wheel listener only while some plugin handles the wheel, so other charts never hold up page scrolling. */
  private syncWheelListener(): void {
    const want = this.plugins.some((p) => typeof p.onWheel === 'function');
    if (want && !this.wheelListener) {
      this.wheelListener = (e: WheelEvent) => {
        // Only a wheel that changed something stops the page from scrolling.
        if (this.dispatch('onWheel', e, this.localPoint(e))) e.preventDefault();
      };
      this.plotEl.addEventListener('wheel', this.wheelListener, { passive: false });
    } else if (!want && this.wheelListener) {
      this.plotEl.removeEventListener('wheel', this.wheelListener);
      this.wheelListener = null;
    }
  }

  /** `touch-action` on the plot: what the active drag plugins need ('none', or 'pan-y' for horizontal-only drags), else the browser default. */
  private syncTouchAction(): void {
    let want = '';
    for (const p of this.plugins) {
      const t = p.touchAction?.(this);
      if (t === 'none') {
        want = 'none';
        break;
      }
      if (t === 'pan-y') want = 'pan-y';
    }
    if (this.plotEl.style.touchAction !== want) this.plotEl.style.touchAction = want;
  }

  /**
   * Plugins call this when they turn a press into a drag (pan, marquee selection): the click that ends it
   * does not reach `onItemClick` / `onAxisClick`.
   */
  suppressClick(): void {
    this.clickGuard.consume();
  }

  /** The top-right strip that lays out the chart's controls (zoom range buttons, toolbar, data table button). Plugins append to it. */
  get controlStrip(): HTMLElement {
    return this.controlsEl;
  }

  private bindEvents(): void {
    const el = this.plotEl;
    const dispatch = (hook: 'onPointerDown' | 'onPointerMove' | 'onPointerUp' | 'onDoubleClick', e: Event, p: PlotPoint) => this.dispatch(hook, e, p);
    /** Pointers pressed on the plot (touch, pen and mouse), by id. */
    const pointers = new Map<number, { p: PlotPoint; type: string }>();
    /** A two-finger pinch owned by a plugin is running. */
    let pinching = false;
    /** After a multi-touch gesture, the remaining fingers are ignored until all have lifted. */
    let gestureLock = false;
    const capture = (id: number) => {
      // Capture can fail for pointers that are already gone (or synthetic ones).
      try {
        el.setPointerCapture(id);
      } catch {
        /* keep going without capture */
      }
    };
    const release = (id: number) => {
      try {
        if (el.hasPointerCapture(id)) el.releasePointerCapture(id);
      } catch {
        /* already released */
      }
    };
    const pair = (): [PlotPoint, PlotPoint] => {
      const [a, b] = [...pointers.values()];
      return [a.p, b.p];
    };
    const cancelDrags = (e: PointerEvent) => {
      for (const pl of this.plugins) pl.onPointerCancel?.(e);
      this.clickGuard.consume();
    };
    /** A pointer went away: lifted (`up`), or taken by the browser / capture lost (`cancel`). */
    const end = (e: PointerEvent, kind: 'up' | 'cancel') => {
      const had = pointers.delete(e.pointerId);
      if (pinching || gestureLock) {
        if (pinching && had) {
          const left = [...pointers.values()];
          const last = left[0]?.p ?? this.localPoint(e);
          this.plugins.some((pl) => pl.onPinch?.('end', [last, last]) === true);
          pinching = false;
        }
        if (!pointers.size) gestureLock = false;
        release(e.pointerId);
        return;
      }
      if (kind === 'cancel') {
        if (had) cancelDrags(e);
        return;
      }
      dispatch('onPointerUp', e, this.localPoint(e));
      this.clickGuard.up();
      release(e.pointerId);
    };

    el.addEventListener('pointermove', (e) => {
      const p = this.localPoint(e);
      const tracked = pointers.get(e.pointerId);
      if (tracked) {
        tracked.p = p;
        if (pointers.size === 1) this.clickGuard.move(e.clientX, e.clientY);
      }
      if (pinching) {
        if (tracked && pointers.size >= 2) this.plugins.some((pl) => pl.onPinch?.('move', pair()) === true);
        this.tooltip.hide();
        return;
      }
      if (gestureLock && tracked) return;
      if (dispatch('onPointerMove', e, p)) {
        this.tooltip.hide();
        return;
      }
      this.pointer = p;
      this.handlePointer(p.x, p.y);
    });
    el.addEventListener('pointerleave', () => {
      this.pointer = null;
      this.axisHover = null;
      this.tooltip.hide();
      this.emit('tooltip', null);
      if (this.hl?.source === 'pointer') this.setHighlight(null);
      this.shareHover(null);
      this.engine.invalidate(this);
    });
    el.addEventListener('click', (e) => {
      // The end of a drag (pan, marquee, pinch, or a press that moved) is not a click on what lies under it.
      if (this.clickGuard.takeClick()) return;
      const p = this.localPoint(e);
      const label = this.options.onAxisLabelClick ? this.axisLabelAt(p.x, p.y) : null;
      if (label) {
        this.options.onAxisLabelClick!(label.axisId, label.value as string | number, label.index);
        return;
      }
      const ann = this.annotationAt(p.x, p.y);
      if (ann) {
        for (const a of ann.annotations) this.options.onAxisAnnotationClick?.(a, ann.axisId);
        this.emit('axisAnnotation', { axisId: ann.axisId, annotations: ann.annotations });
        return;
      }
      const hit = this.hitTest(p.x, p.y);
      if (hit && hit.distance < 30) {
        const pt = pointOf(hit.series, hit.dataIndex);
        if (!excluded(hit.series.options.excludeDataKeys, pt?.datum)) this.options.onItemClick?.({ seriesId: hit.series.id, dataIndex: hit.dataIndex, datum: pt?.datum, value: pt?.y, markIndex: hit.series.markIndex }, e as PointerEvent);
      }
      if (this.axisHover && this.options.onAxisClick) this.options.onAxisClick({ axisValue: this.axisHover.value, dataIndex: this.axisHover.index }, e as PointerEvent);
    });
    el.addEventListener('contextmenu', (e) => {
      if (!this.options.onItemContextMenu) return;
      const p = this.localPoint(e);
      const hit = this.hitTest(p.x, p.y);
      if (hit) {
        e.preventDefault();
        const pt = pointOf(hit.series, hit.dataIndex);
        this.options.onItemContextMenu({ seriesId: hit.series.id, dataIndex: hit.dataIndex, datum: pt?.datum, markIndex: hit.series.markIndex }, e);
      }
    });
    el.addEventListener('pointerdown', (e) => {
      const p = this.localPoint(e);
      // A primary pointer (a mouse, the first finger) means no other pointer of its kind is down: drop stale
      // entries whose release never reached the plot.
      if (e.isPrimary || e.pointerType === 'mouse') for (const [id, x] of pointers) if (x.type === e.pointerType) pointers.delete(id);
      pointers.set(e.pointerId, { p, type: e.pointerType });
      if (pointers.size === 1) {
        gestureLock = false;
        this.clickGuard.down(e.clientX, e.clientY);
      }
      const touches = [...pointers.values()].filter((x) => x.type !== 'mouse').length;
      if (pointers.size === 2 && touches === 2 && !gestureLock) {
        // A second finger: the one-finger drag (pan, marquee) ends and a pinch may start.
        cancelDrags(e);
        gestureLock = true;
        pinching = this.plugins.some((pl) => pl.onPinch?.('start', pair()) === true);
        if (pinching) for (const id of pointers.keys()) capture(id);
        this.tooltip.hide();
        if (this.hl?.source === 'pointer') this.setHighlight(null);
        return;
      }
      if (pointers.size > 1 || gestureLock) return;
      if (dispatch('onPointerDown', e, p)) capture(e.pointerId);
    });
    el.addEventListener('pointerup', (e) => end(e, 'up'));
    el.addEventListener('pointercancel', (e) => end(e, 'cancel'));
    // Capture lost without a pointerup (the element moved, another capture took over): treat it as a cancel.
    el.addEventListener('lostpointercapture', (e) => {
      if (pointers.has(e.pointerId)) end(e, 'cancel');
    });
    el.addEventListener('dblclick', (e) => dispatch('onDoubleClick', e, this.localPoint(e)));

    // Keyboard navigation.
    this.root.addEventListener('keydown', (e) => {
      if (this.plugins.some((p) => p.onKeyDown?.(e) === true)) return;
      this.handleKey(e);
    });
    this.root.addEventListener('blur', () => {
      if (this.hl?.source === 'keyboard') {
        this.setHighlight(null);
        this.tooltip.hide();
        this.shareHover(null);
      }
    });
  }

  /* ------------------------------------------------------------------ linked charts */

  /** Joins the group named by `syncId`, leaving the one it was in. */
  private joinGroup(): void {
    const id = this.options.syncId;
    if (this.group?.id === id) return;
    if (this.group) {
      this.clearLinked();
      this.group.leave(this);
    }
    this.group = null;
    this.sharedHoverKey = '';
    this.sharedZoomKey = '';
    if (id && !this.destroyed) {
      this.group = getSyncGroup(id);
      this.group.join(this);
    }
  }

  /** The group of linked charts (`syncId`) this chart belongs to, or null. Holds the group's brush selections. */
  get syncGroup(): SyncGroup | null {
    return this.group;
  }

  /**
   * Where a linked chart's hover shows on this chart: the crosshair position in plot pixels (`x` for a vertical
   * line, `y` for a horizontal one on horizontal bars; null when an item is matched instead) and the value. Null
   * when nothing is linked.
   */
  get linkedHover(): { x: number | null; y: number | null; value: DomainValue | undefined } | null {
    return this.linked;
  }

  /**
   * Clears the marquee's selection (the kept brush of `action: 'select'`) and this chart's brush in its group.
   * True when there was a selection.
   */
  clearMarquee(): boolean {
    let had = false;
    for (const p of this.plugins) had = (p.clearSelection?.() ?? false) || had;
    if (this.group && !this.droppingSelection) this.group.select(this, null);
    if (had) this.engine.invalidate(this);
    return had;
  }

  /** True when bars run along x: hover, zoom and brushes then follow the y (category) axis. */
  private horizontalHover(vis = this.visibleSeries()): boolean {
    return vis.some((s) => s.type === 'bar' && (s.options as { layout?: string }).layout === 'horizontal');
  }

  /** The axis linked hover and brushes map to: the category axis (y for horizontal bars, else x). */
  private linkAxis(horizontal = this.horizontalHover()): AxisLayout | undefined {
    const cart = this.cartesian;
    return cart ? (horizontal ? cart.yAxes[0] : cart.xAxes[0]) : undefined;
  }

  /** How values of `axis` compare with linked charts (category axes given dates compare as times). */
  private kindOf(axis: ResolvedAxis, v: DomainValue | undefined): SyncHover['kind'] & string {
    let dates = false;
    if (isOrdinal(axis.scaleType)) {
      const o = axis.options;
      const first = o.data?.[0] ?? (o.dataKey ? this.options.dataset?.[0]?.[o.dataKey] : undefined);
      dates = first instanceof Date;
    }
    return syncKind(v, axis.scaleType, dates);
  }

  /** What hovering (or focusing) an item tells linked charts. */
  private hoverOf(s: ResolvedSeries, dataIndex: number): SyncHover {
    const pt = pointOf(s, dataIndex);
    const d = pt?.datum as Record<string, unknown> | undefined;
    const key = this.options.idKey;
    const idv = d ? (key ? d[key] : (d.id ?? d.key)) : undefined;
    const cartesian = this.defs.get(s.type)?.coordinates === 'cartesian';
    const out: SyncHover = {
      item: { seriesId: s.id, dataIndex, id: typeof idv === 'string' || typeof idv === 'number' ? idv : undefined, label: pt?.label ?? (pt && !cartesian ? String(pt.x) : undefined) },
    };
    const horizontal = (s.options as { layout?: string }).layout === 'horizontal';
    const axis = cartesian ? (horizontal ? this.ctx?.yAxis(s.yAxisId) : this.ctx?.xAxis(s.xAxisId)) : undefined;
    if (pt && axis) {
      out.x = pt.x;
      out.kind = this.kindOf(axis, pt.x);
    }
    return out;
  }

  /** Tells the group what this chart hovers (null: nothing). Repeats are dropped. */
  private shareHover(h: SyncHover | null): void {
    if (!this.group || this.options.syncHover === false) return;
    const x = h?.x instanceof Date ? h.x.getTime() : h?.x;
    const key = h ? `${h.kind ?? ''}|${String(x)}|${h.item ? `${h.item.seriesId}#${h.item.dataIndex}` : ''}` : '';
    if (key === this.sharedHoverKey) return;
    this.sharedHoverKey = key;
    this.group.hover(this, h);
  }

  /** @internal A linked chart's hover moved (null: it left). Shows the crosshair, tooltip and highlight here; never takes focus or announces. */
  receiveSyncHover(h: SyncHover | null): void {
    if (this.destroyed || this.options.syncHover === false) return;
    // The user's own pointer or keyboard focus here wins.
    if (this.pointer || this.hl?.source === 'keyboard') return;
    const before = hoverKey(this.hl, this.axisHover);
    const hadLinked = !!this.linked;
    let shown = false;
    if (h && this.ctx) {
      const byX = this.showLinkedX(h);
      shown = byX === 'shown' || (byX === 'incompatible' && this.showLinkedItem(h));
    }
    if (!shown) this.clearLinked();
    if (shown || hadLinked || hoverKey(this.hl, this.axisHover) !== before) this.engine.invalidate(this);
  }

  /** Drops a linked hover shown here. */
  private clearLinked(): void {
    if (!this.linked && this.hl?.source !== 'sync') return;
    this.linked = null;
    this.axisHover = null;
    if (this.hl?.source === 'sync') this.setHighlight(null);
    this.tooltip.hide();
    this.emit('tooltip', null);
  }

  /** Shows a linked hover by its x value: 'incompatible' when this chart cannot compare it (no axis, another kind of axis). */
  private showLinkedX(h: SyncHover): 'shown' | 'missed' | 'incompatible' {
    const ctx = this.ctx!;
    const vis = this.visibleSeries();
    const horizontal = this.horizontalHover(vis);
    const axis = this.linkAxis(horizontal);
    if (!axis || h.x === undefined) return 'incompatible';
    let value: DomainValue;
    let index: number;
    let nearest: { s: ResolvedSeries; pt: SeriesPoint } | null = null;
    if (isOrdinal(axis.scaleType)) {
      const kind = h.kind ?? 'category';
      const dom = axis.scale.domain();
      // Category names only match category names; dates and numbers match by value.
      if (kind !== 'category' && !dom.some((d) => Number.isFinite(syncNumber(d)))) return 'incompatible';
      if (kind === 'category' && dom.length && dom.every((d) => Number.isFinite(syncNumber(d)) && typeof d !== 'string')) return 'incompatible';
      index = dom.findIndex((d) => sameSyncValue(h.x!, kind, d));
      // A value between dates or numbers (a pointer on a continuous axis) shows the nearest category.
      if (index < 0 && kind !== 'category') index = nearestCategory(dom, syncNumber(h.x));
      if (index < 0) return 'missed';
      value = dom[index];
    } else {
      if (!continuousAccepts(axis.scaleType, h.kind)) return 'incompatible';
      const target = syncNumber(h.x);
      if (!Number.isFinite(target)) return 'missed';
      nearest = this.nearestByX(vis, axis, target, horizontal);
      if (!nearest) return 'missed';
      value = nearest.pt.x;
      index = nearest.pt.index;
    }
    const plot = ctx.plot;
    const pos = axis.scale.map(value) + axis.scale.bandwidth() / 2;
    const lo = horizontal ? plot.y : plot.x;
    const hi = lo + (horizontal ? plot.height : plot.width);
    if (!Number.isFinite(pos) || pos < lo - 0.5 || pos > hi + 0.5) return 'missed';
    this.axisHover = this.options.axisHighlight?.x === 'none' ? null : { axis, index, value };
    const now = performance.now();
    const items: TooltipItem[] = [];
    const itemCtx = this.view ? this.view.laidCtx : ctx;
    for (const r of this.renderers.values()) items.push(...(r.itemsAtIndex?.(index, value, itemCtx) ?? []));
    const byId = new Map(this.series.map((s) => [s.id, s]));
    for (let i = items.length - 1; i >= 0; i--) {
      const s = byId.get(items[i].seriesId);
      items[i].markIndex ??= s?.markIndex;
      if (!s || s.hidden || s.options.disableTooltip || excluded(s.options.excludeDataKeys, items[i].datum)) items.splice(i, 1);
    }
    let tip: TooltipContext | null = null;
    let active: string | undefined;
    if (items.length) {
      const first = byId.get(items[0].seriesId);
      const a = first ? this.anchorAt(first, items[0].dataIndex, now) : null;
      const at = horizontal ? { x: a?.x ?? plot.x + plot.width / 2, y: pos } : { x: pos, y: a?.y ?? plot.y + plot.height / 2 };
      tip = { trigger: 'axis', axisValue: value, axisLabel: axis.format(value, 'tooltip'), items, x: at.x, y: at.y };
      if (this.hl?.source === 'sync') this.setHighlight(null);
    } else if (nearest) {
      const a = this.anchorAt(nearest.s, nearest.pt.index, now);
      if (a && !nearest.s.options.disableTooltip) tip = this.itemTooltip({ series: nearest.s, dataIndex: nearest.pt.index, anchor: a, distance: 0 }, a);
      active = nearest.s.id;
      this.setHighlight({ seriesIndex: nearest.s.index, dataIndex: nearest.pt.index, source: 'sync' });
    }
    this.linked = horizontal ? { x: null, y: pos, value } : { x: pos, y: null, value };
    this.showLinkedTip(tip, active);
    return 'shown';
  }

  /** Shows a linked hover by item: the same row id, the same category / slice name, or the same series. */
  private showLinkedItem(h: SyncHover): boolean {
    const it = h.item;
    if (!it) return false;
    const vis = this.visibleSeries();
    const key = this.options.idKey;
    // A category name hovered on another chart's axis names a slice, cell or node here.
    const label = it.label ?? (h.kind === 'category' && h.x !== undefined ? String(h.x) : undefined);
    let found: { s: ResolvedSeries; pt: SeriesPoint } | null = null;
    for (const s of vis) {
      if (s.points.length > NAV_CHECK_MAX) continue;
      const pt = s.points.find((p) => {
        const d = p.datum as Record<string, unknown> | undefined;
        if (it.id !== undefined && d && String(key ? d[key] : (d.id ?? d.key)) === String(it.id)) return true;
        return label !== undefined && (p.label ?? String(p.x)) === label;
      });
      if (pt) {
        found = { s, pt };
        break;
      }
    }
    if (!found) {
      const s = vis.find((x) => x.id === it.seriesId);
      if (!s) return false;
      this.setHighlight({ seriesIndex: s.index, dataIndex: -1, source: 'sync' });
      this.linked = { x: null, y: null, value: undefined };
      this.showLinkedTip(null);
      return true;
    }
    const { s, pt } = found;
    this.setHighlight({ seriesIndex: s.index, dataIndex: pt.index, source: 'sync' });
    const a = this.anchorAt(s, pt.index, performance.now());
    this.linked = { x: null, y: null, value: pt.x };
    this.showLinkedTip(a && !s.options.disableTooltip ? this.itemTooltip({ series: s, dataIndex: pt.index, anchor: a, distance: 0 }, a) : null, s.id);
    return true;
  }

  private showLinkedTip(tip: TooltipContext | null, active?: string): void {
    const opts = this.tooltipOptions();
    if (tip && this.tooltipTrigger() !== 'none' && (!opts.filter || opts.filter(tip))) {
      this.tooltip.show(tip, opts, { width: this.width, height: this.height }, active);
      this.emit('tooltip', tip);
    } else {
      this.tooltip.hide();
      this.emit('tooltip', null);
    }
  }

  /** The point nearest `target` along the axis over the series on it (binary search on sorted series). */
  private nearestByX(list: ResolvedSeries[], axis: AxisLayout, target: number, horizontal: boolean): { s: ResolvedSeries; pt: SeriesPoint } | null {
    let best: { s: ResolvedSeries; pt: SeriesPoint } | null = null;
    let bestD = Infinity;
    for (const s of list) {
      const a = horizontal ? this.ctx?.yAxis(s.yAxisId) : this.ctx?.xAxis(s.xAxisId);
      if (a?.id !== axis.id) continue;
      const n = pointCount(s);
      if (!n) continue;
      const xAt = (i: number) => syncNumber(pointAt(s, i)?.x);
      const consider = (i: number) => {
        if (i < 0 || i >= n) return;
        const pt = pointAt(s, i);
        if (!pt || pt.y === null || pt.datum?.__hidden) return;
        const d = Math.abs(syncNumber(pt.x) - target);
        if (d < bestD) {
          bestD = d;
          best = { s, pt };
        }
      };
      if (n > 64 && xAt(0) <= xAt(n - 1)) {
        let lo = 0;
        let hi = n - 1;
        while (lo < hi) {
          const mid = (lo + hi) >> 1;
          if (xAt(mid) < target) lo = mid + 1;
          else hi = mid;
        }
        for (let i = lo - 2; i <= lo + 1; i++) consider(i);
      } else for (let i = 0; i < n; i++) consider(i);
    }
    return best;
  }

  /** The zoom window of `axis` as values for linked charts (null: not zoomed). */
  private zoomOf(axis: AxisLayout): SyncZoom | null {
    const w = this.zoom.get(axis.id);
    if (!w) return null;
    if (isOrdinal(axis.scaleType)) {
      const cats = axis.categories;
      if (!cats?.length) return null;
      const a = cats[Math.max(0, Math.round(Math.min(w[0], w[1])))];
      const b = cats[Math.min(cats.length - 1, Math.round(Math.max(w[0], w[1])))];
      return a === undefined || b === undefined ? null : { from: a, to: b, kind: this.kindOf(axis, a) };
    }
    return { from: w[0], to: w[1], kind: this.kindOf(axis, w[0]) };
  }

  /** Tells the group about a new zoom window of the x axis (not when the window came from the group). */
  private shareZoom(animate: boolean): void {
    const fromGroup = this.zoomFromGroup;
    this.zoomFromGroup = false;
    const axis = this.cartesian?.xAxes[0];
    if (!axis) return;
    const z = this.zoomOf(axis);
    const key = z ? `${z.kind}|${syncNumber(z.from) || String(z.from)}|${syncNumber(z.to) || String(z.to)}` : '';
    const before = this.sharedZoomKey;
    this.sharedZoomKey = key;
    if (fromGroup || !this.group || this.options.syncZoom === false || key === before) return;
    this.group.zoom(this, z, animate);
  }

  /** @internal A linked chart zoomed: shows the same window on a compatible x axis. */
  receiveSyncZoom(z: SyncZoom | null, animate: boolean): void {
    if (this.destroyed || this.options.syncZoom === false) return;
    const axis = this.cartesian?.xAxes[0];
    if (!axis) return;
    let next: [number, number] | null = null;
    if (z) {
      if (isOrdinal(axis.scaleType)) {
        const cats = axis.categories ?? axis.scale.domain();
        const r = categoryRange(cats, z.from, z.to, z.kind);
        if (!r) return;
        next = r[0] === 0 && r[1] === cats.length - 1 ? null : r;
      } else {
        if (!continuousAccepts(axis.scaleType, z.kind)) return;
        const a = syncNumber(z.from);
        const b = syncNumber(z.to);
        if (!Number.isFinite(a) || !Number.isFinite(b)) return;
        next = [Math.min(a, b), Math.max(a, b)];
      }
    } else if (!this.sharedZoomKey) return;
    const cur = this.zoom.get(axis.id) ?? null;
    if ((!cur && !next) || (cur && next && cur[0] === next[0] && cur[1] === next[1])) return;
    this.zoomFromGroup = true;
    this.setZoom(axis.id, next, animate);
  }

  /** Tells the group about this chart's brush (the marquee's state). */
  private shareSelection(state: MarqueeStateLike | null): void {
    if (!this.group || this.options.syncSelection === false || this.droppingSelection) return;
    const sel = state?.selection;
    const horizontal = this.horizontalHover();
    const axis = this.linkAxis(horizontal);
    const range = sel ? (horizontal ? sel.y : sel.x) : undefined;
    if (!sel || !axis || !range) return this.group.select(this, null);
    const selection: LinkedSelection = { x: range, y: horizontal ? undefined : sel.y, kind: this.kindOf(axis, range[0]), items: sel.items, active: !!state?.active };
    this.group.select(this, selection);
  }

  /** @internal A linked chart's brush changed: redraw the brushes shown here. */
  receiveSyncSelection(): void {
    if (!this.destroyed) this.engine.invalidate(this);
  }

  /** @internal The group drops this chart's brush (another chart drew one): clears the marquee quietly. */
  dropOwnSelection(): void {
    this.droppingSelection = true;
    try {
      this.clearMarquee();
    } finally {
      this.droppingSelection = false;
    }
  }

  /** Pixel span of a value range from another chart along `axis`, or null when it does not map onto it. */
  private spanOn(axis: AxisLayout, from: DomainValue, to: DomainValue, kind: LinkedSelection['kind']): [number, number] | null {
    if (isOrdinal(axis.scaleType)) {
      const dom = axis.scale.domain();
      const r = categoryRange(dom, from, to, kind);
      if (!r) return null;
      return [axis.scale.map(dom[r[0]]), axis.scale.map(dom[r[1]]) + axis.scale.bandwidth()];
    }
    if (!continuousAccepts(axis.scaleType, kind)) return null;
    const a = axis.scale.map(syncNumber(from));
    const b = axis.scale.map(syncNumber(to));
    if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
    return [Math.min(a, b), Math.max(a, b)];
  }

  /** The brushes of linked charts, as shaded ranges across the plot. */
  private drawLinkedSelections(g: CanvasRenderingContext2D): void {
    const group = this.group;
    const ctx = this.ctx;
    if (!group || !ctx || this.options.syncSelection === false || !this.cartesian) return;
    const entries = group.selections.filter((e) => e.chart !== this);
    if (!entries.length) return;
    const horizontal = this.horizontalHover();
    const axis = this.linkAxis(horizontal);
    if (!axis) return;
    const p = ctx.plot;
    const accent = resolveColor(this.theme.focusRing);
    const lo = horizontal ? p.y : p.x;
    const hi = lo + (horizontal ? p.height : p.width);
    for (const { selection } of entries) {
      const span = this.spanOn(axis, selection.x[0], selection.x[1], selection.kind);
      if (!span) continue;
      const a = Math.max(lo, span[0]);
      const b = Math.min(hi, span[1]);
      if (b < a) continue;
      g.save();
      g.fillStyle = rgbaToCss(withAlpha(accent, 0.12));
      if (horizontal) g.fillRect(p.x, a, p.width, b - a);
      else g.fillRect(a, p.y, b - a, p.height);
      g.strokeStyle = rgbaToCss(withAlpha(accent, 0.75));
      g.lineWidth = 1;
      g.beginPath();
      for (const v of [a, b]) {
        if (horizontal) {
          g.moveTo(p.x, Math.round(v) + 0.5);
          g.lineTo(p.x + p.width, Math.round(v) + 0.5);
        } else {
          g.moveTo(Math.round(v) + 0.5, p.y);
          g.lineTo(Math.round(v) + 0.5, p.y + p.height);
        }
      }
      g.stroke();
      g.restore();
    }
  }

  /* ------------------------------------------------------------------ plugin API */

  get layoutContext(): LayoutContext | null {
    return this.ctx;
  }

  get cartesianLayout(): CartesianLayout | null {
    return this.cartesian;
  }

  get resolvedSeries(): ResolvedSeries[] {
    return this.series;
  }

  /** Index (`ResolvedSeries.index`) of the highlighted series, or null. */
  get highlightedSeriesIndex(): number | null {
    return this.hl?.seriesIndex ?? null;
  }

  get gpuDevice(): GpuDevice | null {
    return this.device;
  }

  get chartTheme(): ChartTheme {
    return this.theme;
  }

  get chartFormatter(): Formatter {
    return this.formatter;
  }

  get size(): { width: number; height: number; dpr: number } {
    return { width: this.width, height: this.height, dpr: this.dpr };
  }

  /** Schedules a frame. */
  invalidate(): void {
    this.engine.invalidate(this);
  }

  /** Re-runs layout (e.g. after a plugin changed state). */
  refresh(animate = false): void {
    // Plugins call this after changing state the series may depend on: normalize again.
    this.dataVersion++;
    this.relayout(animate);
  }

  /** Continuous x axes that opted into zoom. */
  zoomableAxes(): ResolvedAxis[] {
    return (this.cartesian?.xAxes ?? []).filter((a) => a.options.zoom && !isOrdinal(a.scaleType));
  }

  /** Current zoom window of an axis, if zoomed. */
  getZoom(axisId: string): [number, number] | undefined {
    return this.zoom.get(axisId);
  }

  /**
   * Sets (or clears with null) the visible window of an axis. Changes made within one frame are applied
   * together on the next frame (one layout, one `onZoomChange`); `getZoom` reflects them at once and
   * `flushZoom` applies them immediately. During a gesture (no animation) the GPU moves the laid-out marks
   * and only the axes are rebuilt; the full layout follows when the gesture settles (`settleZoom`).
   */
  setZoom(axisId: string, range: [number, number] | null, animate = false): void {
    if (this.destroyed) return;
    if (range) this.zoom.set(axisId, [range[0], range[1]]);
    else this.zoom.delete(axisId);
    this.zoomPending = { animate: animate || !!this.zoomPending?.animate, laid: false };
    // Without frames to wait for (no layout yet, no animation frames, off screen) the change applies now.
    if (!this.ctx || typeof requestAnimationFrame !== 'function' || this.visibility === 'hidden') this.flushZoom();
    else this.engine.invalidate(this);
  }

  /** Applies zoom changes still waiting for the next frame now: one layout (or view update) and one `onZoomChange`. */
  flushZoom(): void {
    const p = this.zoomPending;
    if (!p || this.destroyed) return;
    this.zoomPending = null;
    const t0 = perfOn() ? performance.now() : 0;
    if (!p.laid && (p.animate || !this.previewZoom())) this.relayout(p.animate);
    if (t0) perfMeasure('rgl:zoom', t0);
    this.engine.invalidate(this);
    const state = [...this.zoom].map(([id, [start, end]]) => ({ axisId: id, start, end }));
    this.options.onZoomChange?.(state);
    this.emit('zoom', state);
    this.shareZoom(p.animate);
  }

  /**
   * Ends a zoom / pan gesture: applies waiting changes and replaces the transformed preview with a full
   * layout. Runs by itself shortly after the last change; plugins call it when a drag or pinch ends.
   */
  settleZoom(): void {
    if (this.destroyed) return;
    this.flushZoom();
    if (this.view) this.relayout(false);
  }

  /**
   * The zoom change as a preview: axes rebuilt for the new windows without reading the data, marks moved by
   * the GPU view transform. False when it needs a full layout instead (D3 renderers, a running transition,
   * axes of one direction that would need different transforms, or the preview has run for VIEW_MAX_MS).
   */
  private previewZoom(): boolean {
    if (!this.surface || this.vector || !this.device || this.options.loading || this.spinner) return false;
    const now = performance.now();
    const prev = this.view;
    if (prev && now - prev.since > VIEW_MAX_MS) return false;
    if (!prev && (!this.cartesian || !this.ctx || now < this.transitionEnd || this.tickAnim)) return false;
    const laidCart = prev ? prev.laidCart : this.cartesian!;
    const laidCtx = prev ? prev.laidCtx : this.ctx!;
    const env = { formatter: this.formatter, theme: this.theme, measure: this.textMeasure() };
    const same = (a?: [number, number], b?: [number, number]) => (!a && !b) || (!!a && !!b && a[0] === b[0] && a[1] === b[1]);
    const rebuild = (axes: AxisLayout[]): { axes: AxisLayout[]; t: [number, number] } | null => {
      let t: [number, number] = [1, 0];
      let set = false;
      const out: AxisLayout[] = [];
      for (const a of axes) {
        const win = this.zoom.get(a.id);
        if (same(win, this.laidZoom.get(a.id))) {
          out.push(a);
          if (set && (Math.abs(t[0] - 1) > 1e-9 || Math.abs(t[1]) > 1e-6)) return null;
          set = true;
          continue;
        }
        const full = win || isOrdinal(a.scaleType) ? null : this.fullDomainOf(a.direction, a.id);
        const next = rezoomAxis(a, win ?? null, full, env);
        const at = next && axisViewTransform(a, next);
        if (!next || !at) return null;
        // Every series moves by one transform per direction: axes that disagree need a layout.
        if (set && (Math.abs(at[0] - t[0]) > 1e-9 * Math.abs(t[0]) || Math.abs(at[1] - t[1]) > 1e-6)) return null;
        t = at;
        set = true;
        out.push(next);
      }
      return { axes: out, t };
    };
    const xs = rebuild(laidCart.xAxes);
    const ys = xs && rebuild(laidCart.yAxes);
    if (!xs || !ys) return false;
    const cart: CartesianLayout = { ...laidCart, xAxes: xs.axes, yAxes: ys.axes };
    const ctx: LayoutContext = {
      ...laidCtx,
      now,
      transition: { duration: 0, easing: 'linear', stagger: 0 },
      firstRender: false,
      enterAnimation: false,
      retarget: false,
      xAxis: (id) => xs.axes.find((a) => a.id === (id ?? 'x')) ?? xs.axes[0],
      yAxis: (id) => ys.axes.find((a) => a.id === (id ?? 'y')) ?? ys.axes[0],
    };
    this.view = { transform: [xs.t[0], ys.t[0], xs.t[1], ys.t[1]], laidCart, laidCtx, since: prev ? prev.since : now };
    this.cartesian = cart;
    this.prevCartesian = cart;
    this.ctx = ctx;
    this.tickAnim = null;
    this.layoutGrid(ctx);
    for (const p of this.plugins) p.layout?.(this, ctx);
    if (this.settleTimer) clearTimeout(this.settleTimer);
    this.settleTimer = setTimeout(() => {
      this.settleTimer = null;
      this.settleZoom();
    }, SETTLE_MS);
    this.emit('layout', ctx);
    return true;
  }

  /** Text width in the theme's font, cached across layouts. */
  private textMeasure(): (t: string) => number {
    const g = this.overlay.getContext('2d')!;
    const font = `${this.theme.fontSize}px ${this.theme.fontFamily}`;
    g.font = font;
    if (font !== this.textFont || this.textWidths.size > 50_000) {
      this.textWidths.clear();
      this.textFont = font;
    }
    const widths = this.textWidths;
    return (t: string) => {
      let w = widths.get(t);
      if (w === undefined) {
        w = g.measureText(t).width;
        widths.set(t, w);
      }
      return w;
    };
  }

  /** A renderer's anchor of an item, in screen pixels (through the zoom preview's transform). */
  private anchorAt(s: ResolvedSeries, dataIndex: number, now: number): { x: number; y: number } | null {
    const a = this.renderers.get(s.type)?.itemAnchor?.(s.id, dataIndex, now);
    if (!a) return null;
    return this.view ? applyView(this.view.transform, a.x, a.y) : a;
  }

  /** Keeps the cached plot box current: cleared when the page scrolls or resizes, or a pointer enters. */
  private watchPlotBox(): void {
    const doc = this.root.ownerDocument;
    const win = doc?.defaultView;
    const clear = () => {
      this.plotBox = null;
    };
    const opts = { capture: true, passive: true } as const;
    doc?.addEventListener('scroll', clear, opts);
    win?.addEventListener('resize', clear, { passive: true });
    this.plotEl.addEventListener('pointerenter', clear, opts);
    this.plotEl.addEventListener('pointerdown', clear, opts);
    this.unwatchBox = () => {
      doc?.removeEventListener('scroll', clear, opts);
      win?.removeEventListener('resize', clear);
    };
  }

  /** Off-screen charts skip frames; an entrance waits until the chart is first seen (`animateWhenVisible`). */
  private observeVisibility(): void {
    if (typeof IntersectionObserver === 'undefined') return;
    this.io = new IntersectionObserver((entries) => {
      const e = entries[entries.length - 1];
      if (e) this.setVisible(e.isIntersecting);
    });
    this.io.observe(this.root);
  }

  private setVisible(visible: boolean): void {
    if (this.destroyed) return;
    const was = this.visibility;
    this.visibility = visible ? 'visible' : 'hidden';
    this.plotBox = null;
    if (!visible) return;
    const first = !this.everVisible;
    this.everVisible = true;
    const owed = this.entranceOwed;
    this.entranceOwed = false;
    if (first && was === 'hidden' && owed && this.options.animateWhenVisible !== false && !this.options.loading && this.device) {
      this.replay();
      return;
    }
    if (was === 'hidden') {
      if (this.zoomPending) this.flushZoom();
      this.engine.invalidate(this);
    }
  }

  /**
   * Streams data into a series: appends values (and optional x values / axis
   * categories), keeps at most `maxPoints`, and re-renders without animation.
   * Works with value arrays, row arrays and scatter `positions` (interleaved x, y values; the
   * positions keep their array type, so a Float64Array stays Float64Array, and `maxPoints` counts points).
   * For a line with typed-array `columns`, `values` are the new y values (one array per column when
   * `y` is a list) and `opts.x` the new x values. Typed arrays stream through a ring buffer.
   */
  appendData(target: { seriesId?: string; seriesIndex?: number }, values: unknown[], opts: { x?: unknown[]; maxPoints?: number; axisId?: string } = {}): void {
    if (this.destroyed) return;
    const list = this.options.series;
    const i = target.seriesIndex ?? list.findIndex((s) => s.id === target.seriesId);
    const s = list[i] as Parameters<typeof appendToSeries>[0] | undefined;
    if (!s) return;
    const max = opts.maxPoints ?? Infinity;
    // Typed arrays (positions, line columns) stream through ring buffers: O(appended) per call.
    if (!appendToSeries(s, values, opts.x, max) && opts.x) {
      const axes = this.options.xAxis ?? [];
      const a = axes.find((ax) => (ax.id ?? 'x') === (opts.axisId ?? 'x')) ?? axes[0];
      if (a?.data) a.data = appendValues(a.data, opts.x as never[], max);
    }
    this.dataVersion++;
    this.relayout(false);
  }

  /**
   * Real-time updates for row-based series (candles, bars, lines): append
   * rows and / or replace the last row (a forming candle), keep a sliding
   * window, and animate briefly so prices move and the window slides smoothly
   * instead of jumping. Pass `animation: 0` to update instantly.
   */
  streamData(
    target: { seriesId?: string; seriesIndex?: number },
    update: { append?: unknown[]; replaceLast?: unknown; maxPoints?: number },
    animation: number | Partial<TransitionOptions> = 220,
  ): void {
    if (this.destroyed) return;
    const list = this.options.series;
    const i = target.seriesIndex ?? list.findIndex((s) => s.id === target.seriesId);
    const s = list[i] as { data?: unknown[] } | undefined;
    if (!s) return;
    // One copy: the new array replaces the last row (when asked) before the appended ones, then keeps the window.
    const base = s.data ?? [];
    const rows = base.concat(update.append ?? []);
    if (update.replaceLast !== undefined && base.length) rows[base.length - 1] = update.replaceLast;
    const max = update.maxPoints ?? Infinity;
    s.data = rows.length > max ? rows.slice(rows.length - max) : rows;
    const t: TransitionOptions = typeof animation === 'number' ? { duration: animation, easing: 'cubicOut', stagger: 0 } : { duration: 220, easing: 'cubicOut', stagger: 0, ...animation };
    this.dataVersion++;
    this.relayout(t.duration > 0, t);
  }

  /** Public hit test in plot coordinates. */
  hitTestAt(x: number, y: number): HitResult | null {
    return this.hitTest(x, y);
  }

  /** Screen anchor of an item. */
  anchorOf(seriesId: string, dataIndex: number): { x: number; y: number } | null {
    const s = this.series.find((x) => x.id === seriesId);
    return (s && this.anchorAt(s, dataIndex, performance.now())) || null;
  }

  /** Domain of an x axis ignoring zoom. */
  fullDomain(axisId: string): [number, number] {
    return this.fullDomainOf('x', axisId);
  }

  /** Unzoomed domain of an axis, cached until the series or the size change. */
  private fullDomainOf(direction: 'x' | 'y', axisId: string): [number, number] {
    const key = `${this.seriesVersion}|${this.width}x${this.height}`;
    if (this.domainCache?.key !== key) {
      const layout = layoutCartesian({
        defs: this.defs,
        series: this.series,
        xAxis: this.options.xAxis,
        yAxis: this.options.yAxis,
        dataset: this.options.dataset,
        width: this.width,
        height: this.height,
        margin: this.layoutMargin,
        formatter: this.formatter,
        theme: this.theme,
        measure: (t) => t.length * 7,
      });
      const domains = new Map<string, [number, number]>();
      for (const a of [...layout.xAxes, ...layout.yAxes]) domains.set(`${a.direction}:${a.id}`, a.scale.domain().map(Number) as [number, number]);
      this.domainCache = { key, domains };
    }
    return this.domainCache.domains.get(`${direction}:${axisId}`) ?? [0, 1];
  }

  private hitTest(x: number, y: number): HitResult | null {
    if (!this.ctx) return null;
    const now = performance.now();
    // During a zoom preview the marks are laid out for another window: test in their pixels, answer in screen pixels.
    const v = this.view;
    const at = v ? applyView(invertView(v.transform), x, y) : { x, y };
    const ctx = v ? v.laidCtx : this.ctx;
    let best: HitResult | null = null;
    for (const r of this.renderers.values()) {
      const hit = r.hitTest(at.x, at.y, ctx, now);
      if (hit && (!best || hit.distance < best.distance)) best = hit;
    }
    return best && v ? { ...best, anchor: applyView(v.transform, best.anchor.x, best.anchor.y) } : best;
  }

  private tooltipTrigger(): 'item' | 'axis' | 'none' {
    const t = this.tooltipOptions().trigger;
    if (this.options.tooltip === false) return 'none';
    if (t) return t;
    const types = new Set(this.visibleSeries().map((s) => s.type));
    return [...types].every((x) => x === 'line' || x === 'area') && types.size > 0 ? 'axis' : 'item';
  }

  /** Tick label under a plot-element point, when labels are interactive. */
  private axisLabelAt(x: number, y: number): AxisLabelBox | null {
    const o = this.options;
    if (!this.cartesian || (!o.onAxisLabelClick && !o.axisLabelTooltips)) return null;
    const box = hitAxisLabel(this.cartesian, this.theme, x, y, this.textMeasure());
    const tips = o.axisLabelTooltips;
    if (box && !o.onAxisLabelClick && tips !== true && !(Array.isArray(tips) && tips.includes(box.axisId))) return null;
    return box;
  }

  /** Axis annotation under a plot-element point. */
  private annotationAt(x: number, y: number): AxisAnnotationBox | null {
    if (!this.cartesian) return null;
    let boxes = this.annotationBoxes.get(this.cartesian);
    if (!boxes) this.annotationBoxes.set(this.cartesian, (boxes = axisAnnotationBoxes(this.cartesian, this.theme)));
    return boxes.find((b) => x >= b.x - 2 && x <= b.x + b.width + 2 && y >= b.y - 2 && y <= b.y + b.height + 2) ?? null;
  }

  private handlePointer(x: number, y: number): void {
    if (!this.ctx) return;
    const t0 = perfOn() ? performance.now() : 0;
    const before = hoverKey(this.hl, this.axisHover);
    this.hover(x, y);
    // A new frame only when what is drawn changed (highlight, axis highlight); the tooltip is HTML.
    if (hoverKey(this.hl, this.axisHover) !== before) this.engine.invalidate(this);
    if (t0) perfMeasure('rgl:pointer', t0);
  }

  private setCursor(cursor: string): void {
    if (this.plotEl.style.cursor !== cursor) this.plotEl.style.cursor = cursor;
  }

  private hover(x: number, y: number): void {
    if (!this.ctx) return;
    // The pointer is here now: a linked chart's hover shown here gives way.
    this.linked = null;
    const label = this.axisLabelAt(x, y);
    if (label || this.plotEl.title) {
      // Full label text on hover (native tooltip), pointer cursor for clickable labels.
      const tips = this.options.axisLabelTooltips;
      const showTip = label && (tips === true || (Array.isArray(tips) && tips.includes(label.axisId)));
      this.plotEl.title = showTip ? label.fullText : '';
      if (label) {
        this.setCursor(this.options.onAxisLabelClick ? 'pointer' : '');
        this.tooltip.hide();
        if (this.hl?.source === 'pointer' || this.hl?.source === 'sync') this.setHighlight(null);
        this.shareHover(null);
        return;
      }
    }
    const ann = this.annotationAt(x, y);
    this.annotationHover = ann;
    this.setCursor(ann ? 'pointer' : '');
    if (ann) {
      const fmt = (v: unknown) => (v === undefined ? '' : (this.cartesian ? [...this.cartesian.xAxes, ...this.cartesian.yAxes].find((a) => a.id === ann.axisId)?.format(v as DomainValue, 'tooltip') : undefined) ?? String(v));
      const items: TooltipItem[] = ann.annotations.map((a, i) => ({
        seriesId: `annotation-${i}`,
        seriesLabel: a.label ?? this.messages.annotation,
        dataIndex: i,
        color: ann.color,
        value: null,
        formattedValue: a.description ?? (a.start !== undefined || a.end !== undefined ? `${fmt(a.start)} – ${fmt(a.end)}` : fmt(a.value)),
      }));
      const tip: TooltipContext = { trigger: 'item', axisLabel: ann.summary ? ann.label : undefined, items, x: ann.x + ann.width / 2, y: ann.direction === 'x' ? ann.y : ann.y + ann.height / 2 };
      this.tooltip.show(tip, { ...this.tooltipOptions(), placement: ann.direction === 'x' ? 'top' : 'right' }, { width: this.width, height: this.height });
      this.emit('tooltip', tip);
      if (this.hl?.source === 'pointer' || this.hl?.source === 'sync') this.setHighlight(null);
      this.shareHover(null);
      return;
    }
    const plot = this.ctx.plot;
    const inside = x >= plot.x - 4 && x <= plot.x + plot.width + 4 && y >= plot.y - 4 && y <= plot.y + plot.height + 4;
    const trigger = this.tooltipTrigger();
    const rawHit = inside || !this.cartesian ? this.hitTest(x, y) : null;
    // Rows flagged by `excludeDataKeys` behave as if nothing were under the pointer.
    const hit = rawHit && excluded(rawHit.series.options.excludeDataKeys, datumOf(rawHit.series, rawHit.dataIndex)) ? null : rawHit;
    this.axisHover = null;
    /** What linked charts hear: the value under the pointer and the hovered item. */
    let shared: SyncHover | null = null;

    if (this.cartesian && inside) {
      // Category under the pointer on the primary category axis.
      const horizontalBars = this.visibleSeries().some((s) => s.type === 'bar' && (s.options as { layout?: string }).layout === 'horizontal');
      const axis = horizontalBars ? this.cartesian.yAxes[0] : this.cartesian.xAxes[0];
      if (axis && this.group) {
        const v = isOrdinal(axis.scaleType) ? axis.scale.domain()[axis.scale.invertIndex(horizontalBars ? y : x)] : axis.scale.invert(horizontalBars ? y : x);
        if (v !== undefined) shared = { x: v, kind: this.kindOf(axis, v) };
      }
      if (axis) {
        if (isOrdinal(axis.scaleType)) {
          const idx = axis.scale.invertIndex(horizontalBars ? y : x);
          if (idx >= 0) this.axisHover = { axis, index: idx, value: axis.scale.domain()[idx] };
        } else if (hit) {
          const pt = pointOf(hit.series, hit.dataIndex);
          if (pt) this.axisHover = { axis, index: hit.dataIndex, value: pt.x };
        }
      }
      if (trigger !== 'axis' && !this.options.axisHighlight?.x) this.axisHover = trigger === 'item' && this.visibleSeries().some((s) => s.type === 'bar') ? this.axisHover : null;
      if (this.options.axisHighlight?.x === 'none') this.axisHover = null;
    }

    const isLine = (s: ResolvedSeries) => s.type === 'line' || s.type === 'area';
    const accept = hit && (hit.distance === 0 || (isLine(hit.series) ? hit.distance < 80 : hit.distance < 30));
    if (accept && hit) this.setHighlight({ seriesIndex: hit.series.index, dataIndex: hit.dataIndex, source: 'pointer' });
    else if (this.hl?.source === 'pointer' || this.hl?.source === 'sync') this.setHighlight(null);
    this.setCursor(accept && hit && hit.distance < 30 ? (hit.series.options.cursor ?? '') : '');
    if (this.group) {
      const item = accept && hit ? this.hoverOf(hit.series, hit.dataIndex) : null;
      // The pointer's own x wins over the item's, so linked crosshairs move smoothly.
      this.shareHover(item || shared ? { ...item, ...shared } : null);
    }

    if (trigger === 'none') {
      this.tooltip.hide();
      return;
    }
    let tip: TooltipContext | null = null;
    const opts = this.tooltipOptions();
    if (trigger === 'axis' && this.axisHover) {
      const items: TooltipItem[] = [];
      const itemCtx = this.view ? this.view.laidCtx : this.ctx;
      for (const r of this.renderers.values()) items.push(...(r.itemsAtIndex?.(this.axisHover.index, this.axisHover.value, itemCtx) ?? []));
      const byId = new Map(this.series.map((s) => [s.id, s]));
      for (let i = items.length - 1; i >= 0; i--) {
        const s = byId.get(items[i].seriesId);
        items[i].markIndex ??= s?.markIndex;
        if (s?.options.disableTooltip || excluded(s?.options.excludeDataKeys, items[i].datum)) items.splice(i, 1);
      }
      if (items.length) {
        const anchor = opts.anchor === 'mark' && hit ? hit.anchor : { x, y };
        tip = { trigger: 'axis', axisValue: this.axisHover.value, axisLabel: this.axisHover.axis.format(this.axisHover.value, 'tooltip'), items, x: anchor.x, y: anchor.y };
      }
    } else if (accept && hit && !hit.series.options.disableTooltip) {
      tip = this.itemTooltip(hit, opts.anchor === 'mark' ? hit.anchor : { x, y });
    }
    if (tip && opts.filter && !opts.filter(tip)) tip = null;
    if (tip) {
      this.tooltip.show(tip, opts, { width: this.width, height: this.height }, hit?.series.id);
      this.emit('tooltip', tip);
    } else {
      this.tooltip.hide();
      this.emit('tooltip', null);
    }
  }

  private itemTooltip(hit: HitResult, at: { x: number; y: number }): TooltipContext {
    const s = hit.series;
    const pt = pointOf(s, hit.dataIndex);
    const def = this.defs.get(s.type);
    const value = pt?.y ?? null;
    let formatted: string;
    if (def?.formatValue && pt) formatted = def.formatValue(s, pt, this.formatter);
    else formatted = formatSeriesValue(s, value, this.formatter, 'tooltip', hit.dataIndex);
    const xa = this.ctx?.xAxis(s.xAxisId);
    const header = def?.coordinates === 'cartesian' && s.type !== 'scatter' && pt && xa ? xa.format(pt.x, 'tooltip') : undefined;
    return {
      trigger: 'item',
      axisLabel: header,
      axisValue: pt?.x,
      items: [
        {
          seriesId: s.id,
          markIndex: s.markIndex,
          seriesLabel: s.label,
          dataIndex: hit.dataIndex,
          color: pt?.color ? rgbaToCss(pt.color) : s.colorCss,
          value,
          formattedValue: formatted,
          datum: pt?.datum,
          // Category charts name the slice or cell group, not the series.
          label: s.type === 'pie' || s.type === 'waffle' ? pt?.label : undefined,
        },
      ],
      x: at.x,
      y: at.y,
    };
  }

  private handleKey(e: KeyboardEvent): void {
    if (this.options.keyboardNavigation === false || e.altKey) return;
    const key = e.key;
    const plain = !e.ctrlKey && !e.metaKey;
    // Panels and shortcuts work from anywhere inside the chart; item navigation only on the chart itself.
    const onRoot = e.target === this.root;
    // Typing in a field inside the chart (a plugin's input) is not a shortcut.
    const t = e.target as HTMLElement | null;
    if (!onRoot && t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
    const refocus = () => {
      if (!onRoot) this.root.focus();
    };
    if ((key === 't' || key === 'T') && plain) {
      e.preventDefault();
      this.toggleDataTable();
      if (!this.tableVisible) refocus();
      return;
    }
    if (key === '?') {
      e.preventDefault();
      this.setHelp(!this.helpVisible);
      if (this.helpVisible) this.announce(this.messages.shortcutsAnnouncement(this.keyboardShortcuts));
      return;
    }
    if (key === 'Escape' && (this.tableVisible || this.helpVisible)) {
      e.preventDefault();
      if (this.tableVisible) this.toggleDataTable(false);
      this.setHelp(false);
      refocus();
      return;
    }
    if (!onRoot) return;
    const vis = this.visibleSeries();
    if (!vis.length) return;
    const prev = this.focusIndex;
    if ((key === 's' || key === 'S') && plain && this.options.sonification) {
      e.preventDefault();
      this.sonify(vis[Math.min(prev?.series ?? 0, vis.length - 1)]);
      return;
    }
    const count = (i: number) => {
      const l = this.navList(vis[i]);
      return l ? l.length : pointCount(vis[i]);
    };
    const posAt = (i: number, rank: number) => this.navList(vis[i])?.[rank] ?? rank;
    /** Rank of a raw position among the reachable ones (the next reachable one when it is not). */
    const rankOf = (i: number, pos: number) => {
      const l = this.navList(vis[i]);
      if (!l) return pos;
      // A series' own order is not sorted by position: look the position up.
      if (this.defs.get(vis[i].type)?.navOrder) {
        const at = l.indexOf(pos);
        return at >= 0 ? at : 0;
      }
      let lo = 0;
      let hi = l.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (l[mid] < pos) lo = mid + 1;
        else hi = mid;
      }
      return lo;
    };
    /** Next series (in `dir`) with reachable items, starting after `from`. */
    const nextSeries = (from: number, dir: 1 | -1) => {
      for (let k = 1; k <= vis.length; k++) {
        const i = (((from + dir * k) % vis.length) + vis.length) % vis.length;
        if (count(i) > 0) return i;
      }
      return -1;
    };
    let si = prev ? Math.min(prev.series, vis.length - 1) : count(0) > 0 ? 0 : nextSeries(0, 1);
    if (si < 0) return;
    let rank = prev ? rankOf(si, prev.point) : -1;
    // The focused item may no longer be reachable (hidden or filtered since): `rank` is then the
    // next reachable item, so stepping right lands on it rather than skipping it.
    const nav = prev ? this.navList(vis[si]) : null;
    const lost = !!prev && !!nav && nav[rank] !== prev.point;
    const page = () => Math.max(1, Math.round(count(si) / 10));
    switch (key) {
      case 'ArrowRight':
        rank = Math.min(count(si) - 1, lost ? rank : rank + 1);
        break;
      case 'ArrowLeft':
        rank = Math.max(0, rank - 1);
        break;
      case 'ArrowDown':
      case 'ArrowUp': {
        // Grids (heatmaps) move to the item above / below; everything else to the next series.
        const moved = prev && this.defs.get(vis[si].type)?.spatialNavigation ? this.spatialStep(vis[si], prev.point, key === 'ArrowDown' ? 1 : -1) : null;
        if (moved !== null) {
          rank = rankOf(si, moved);
          break;
        }
        const next = nextSeries(si, key === 'ArrowDown' ? 1 : -1);
        if (next < 0) return;
        si = next;
        rank = Math.max(0, Math.min(count(si) - 1, rank));
        break;
      }
      case 'Home':
        if (e.ctrlKey || e.metaKey) si = count(0) > 0 ? 0 : nextSeries(0, 1);
        if (si < 0) return;
        rank = 0;
        break;
      case 'End':
        if (e.ctrlKey || e.metaKey) si = count(vis.length - 1) > 0 ? vis.length - 1 : nextSeries(vis.length - 1, -1);
        if (si < 0) return;
        rank = count(si) - 1;
        break;
      case 'PageDown':
        rank = Math.min(count(si) - 1, rank + page() - (lost ? 1 : 0));
        break;
      case 'PageUp':
        rank = Math.max(0, rank - page());
        break;
      case 'Escape':
        // Nothing focused: let Escape reach the page (e.g. to close a dialog the chart sits in).
        if (!prev) return;
        this.focusIndex = null;
        this.setHighlight(null);
        this.tooltip.hide();
        this.emit('tooltip', null);
        this.shareHover(null);
        this.announce(this.messages.leftNavigation);
        return;
      case 'Enter':
      case ' ': {
        if (!prev) return;
        const s = vis[si];
        const pt = pointAt(s, prev.point);
        if (pt) this.options.onItemClick?.({ seriesId: s.id, dataIndex: pt.index, datum: pt.datum, value: pt.y, markIndex: s.markIndex }, e as unknown as PointerEvent);
        e.preventDefault();
        return;
      }
      default:
        return;
    }
    e.preventDefault();
    if (si < 0) return;
    const n = count(si);
    if (n <= 0) return;
    rank = Math.max(0, Math.min(n - 1, rank));
    const f = { series: si, point: posAt(si, rank) };
    this.focusIndex = f;
    const s = vis[si];
    const pt = pointAt(s, f.point);
    if (!pt) return;
    this.setHighlight({ seriesIndex: s.index, dataIndex: pt.index, source: 'keyboard' });
    const anchor = this.anchorAt(s, pt.index, performance.now());
    if (anchor) {
      const tip = this.itemTooltip({ series: s, dataIndex: pt.index, anchor, distance: 0 }, anchor);
      const opts = this.tooltipOptions();
      if (!s.options.disableTooltip && (!opts.filter || opts.filter(tip))) {
        this.tooltip.show(tip, { ...opts, placement: 'top' }, { width: this.width, height: this.height });
        this.emit('tooltip', tip);
      } else {
        this.tooltip.hide();
        this.emit('tooltip', null);
      }
    } else {
      this.tooltip.hide();
      this.emit('tooltip', null);
    }
    const fmt = this.formatter;
    const seriesNote = vis.length > 1 && (!prev || prev.series !== si);
    this.announce(this.messages.itemAnnouncement({ item: this.describeItem(s, pt), position: fmt.number(rank + 1), count: fmt.number(n), series: seriesNote ? fmt.number(si + 1) : undefined, seriesCount: seriesNote ? fmt.number(vis.length) : undefined }));
    // Linked charts follow keyboard focus too (they show it; focus and announcements stay here).
    this.shareHover(this.hoverOf(s, pt.index));
  }
}

/**
 * Accessible name of a chart's data-table group: "Data: " plus the chart's label, kept short.
 * (A group rather than a landmark region: pages with many charts would otherwise fill the landmark list.)
 */
export function dataTableLabel(chartLabel: string, messages?: Partial<ChartMessages>): string {
  return resolveMessages(messages).tableLabel(chartLabel);
}

const warnedNoVector = new Set<string>();

/** Custom series types draw nothing on the D3 renderers until their renderer implements `svgNodes`; say so once per type. */
function warnNoVector(type: string): void {
  if (warnedNoVector.has(type)) return;
  warnedNoVector.add(type);
  console.warn(`[rsc-gl] series type "${type}" has no svgNodes(), so it is not drawn by the D3 renderers. Implement svgNodes() on its renderer, or use WebGPU / WebGL2.`);
}

function fadedContext(g: CanvasRenderingContext2D, alpha: number): CanvasRenderingContext2D {
  g.globalAlpha = alpha;
  const bound = new Map<PropertyKey, unknown>();
  return new Proxy(g, {
    get(t, p) {
      if (p === 'globalAlpha') return t.globalAlpha / alpha;
      const v = Reflect.get(t, p, t);
      if (typeof v !== 'function') return v;
      // Bind each method once per frame, not on every call.
      let f = bound.get(p);
      if (!f) bound.set(p, (f = (v as (...a: unknown[]) => unknown).bind(t)));
      return f;
    },
    set(t, p, v) {
      if (p === 'globalAlpha') t.globalAlpha = (v as number) * alpha;
      else Reflect.set(t, p, v, t);
      return true;
    },
  });
}
