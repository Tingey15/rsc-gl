import type { GpuDevice, GpuSurface } from '@rsc-gl/gpu';
import { EASING_ID, ease, prefersReducedMotion, resolveTransition, type TransitionOptions } from '../animation/easing';
import { drawAxes, layoutCartesian, axisCategories, hitAxisLabel, type AxisLabelBox, type AxisLayout, type AxisTick, type CartesianLayout } from '../components/axes';
import { axisAnnotationBoxes, type AxisAnnotationBox } from '../components/axis-extras';
import { onImageLoad } from '../components/images';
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
import { getTheme, type ChartTheme } from '../theme/theme';
import { withMorphSource, type MorphSource } from '../marks/morph-source';
import { layoutBox } from './layout-box';
import { loaderFrame, type LoaderFrame, type LoaderSeries } from './loaders';
import type { ChartPlugin, PlotPoint } from './plugin';
import { SvgContext } from '../svg/svg-context';
import { xml } from '../svg/svg';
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
  source: 'pointer' | 'keyboard' | 'legend' | 'controlled';
}

const FADE_MS = 180;

/** Readable names of series types for generated descriptions. */
const TYPE_NAMES: Record<string, string> = { rangeBar: 'range bar', radialBar: 'radial bar', radialLine: 'radial line', morph: 'morphing', histogram2d: '2D histogram' };
/** Data tables are built ahead of time up to this many points (larger ones on demand). */
const TABLE_AUTO_POINTS = 20_000;
/** Rows shown in the data table. */
const TABLE_MAX_ROWS = 500;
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

export class Chart implements Renderable {
  readonly root: HTMLElement;
  readonly plotEl: HTMLElement;
  readonly tooltipEl: HTMLElement;
  private readonly titleEl: HTMLElement;
  private readonly gpuCanvas: HTMLCanvasElement;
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
  private a11yText = '';
  /** Keyboard-reachable point positions per series id (null: every position), rebuilt after each layout. */
  private navCache = new Map<string, number[] | null>();
  private sound: { ctx: AudioContext; stop(): void } | null = null;

  constructor(container: HTMLElement, options: ChartOptions, config: ChartConfig) {
    injectStyles(container.ownerDocument);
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
    this.tableEl.setAttribute('aria-label', 'Chart data');
    this.helpEl = document.createElement('div');
    this.helpEl.className = 'rgl-panel';
    this.helpEl.id = `${uid}-help`;
    this.helpEl.hidden = true;
    this.helpEl.setAttribute('role', 'note');
    this.tableButton = document.createElement('button');
    this.tableButton.type = 'button';
    this.tableButton.className = 'rgl-table-button';
    this.tableButton.textContent = 'Data table';
    this.tableButton.setAttribute('aria-controls', this.tableEl.id);
    this.tableButton.setAttribute('aria-expanded', 'false');
    this.tableButton.hidden = true;
    this.tableButton.addEventListener('click', () => this.toggleDataTable());
    // Panels scroll and take clicks without hovering, zooming or clicking the marks below.
    for (const el of [this.tableEl, this.helpEl, this.tableButton])
      for (const ev of ['pointermove', 'pointerdown', 'click', 'wheel', 'dblclick'] as const) el.addEventListener(ev, (e) => e.stopPropagation());
    this.root.setAttribute('aria-describedby', this.summaryEl.id);
    this.tooltipEl = this.tooltip.el;
    this.plotEl.append(this.gpuCanvas, this.overlay, this.tooltip.el, this.stateEl, this.liveRegion, this.summaryEl, this.tableEl, this.helpEl, this.tableButton);
    this.legend = new LegendView({
      onToggle: (e) => this.toggleEntry(e.id),
      onHover: (e) => {
        this.options.onLegendHover?.(e ? e.id : null);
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

    this.bindEvents();
    for (const p of this.plugins) p.attach?.(this);
    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(this.plotEl);
    this.resizeObserver.observe(this.root);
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
        this.stateEl.textContent = `GPU rendering unavailable: ${(e as Error).message}`;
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

  /** @internal Emits a chart event (used by plugins). */
  emit(event: ChartEvent, payload: unknown): void {
    this.listeners.get(event)?.forEach((cb) => cb(payload));
  }

  setOptions(options: ChartOptions): void {
    const prev = this.options;
    this.options = options;
    this.applyChrome(false);
    const controlledChanged =
      (options.highlightedItem !== undefined && options.highlightedItem !== prev.highlightedItem) || (options.highlightedId !== undefined && options.highlightedId !== prev.highlightedId);
    this.relayout(true);
    // After layout, so the series the highlight points at exist.
    if (controlledChanged) this.applyControlledHighlight();
  }

  /**
   * Replaces the options without re-running layout. Hosts use this when only
   * callbacks changed identity (e.g. inline handlers in a re-render).
   */
  updateOptionsQuietly(options: ChartOptions): void {
    this.options = options;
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
    this.relayout(false);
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
      g.globalAlpha = node.hasAttribute('data-hidden') ? 0.38 : 1;
      g.fillStyle = e?.color ?? this.theme.textColor;
      g.beginPath();
      g.roundRect(r.x + 4, r.y + r.height / 2 - 6, 12, 12, 3);
      g.fill();
      g.fillStyle = this.theme.textColor;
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
      const op = node.hasAttribute('data-hidden') ? ' opacity="0.38"' : '';
      parts.push(`<g${op}><rect x="${x.toFixed(1)}" y="${(y - 6).toFixed(1)}" width="12" height="12" rx="3" fill="${xml(e?.color ?? t.textColor)}"/><text x="${(x + 18).toFixed(1)}" y="${y.toFixed(1)}" dominant-baseline="central" font-family="${xml(t.fontFamily)}" font-size="${t.fontSize}" fill="${xml(t.textColor)}">${xml(label)}</text></g>`);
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
    if (this.a11yTimer) clearTimeout(this.a11yTimer);
    this.sound?.stop();
    this.offImages();
    this.engine.remove(this);
    this.resizeObserver.disconnect();
    for (const r of this.renderers.values()) r.destroy();
    this.renderers.clear();
    this.grid?.destroy();
    this.axisHighlight?.destroy();
    for (const p of this.plugins) p.destroy?.();
    this.surface?.destroy();
    this.vector?.destroy();
    this.root.remove();
  }

  /* ------------------------------------------------------------------ device */

  private attachDevice(device: GpuDevice): void {
    this.device = device;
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
    if (this.vector) return; // vector devices are never lost
    this.surface?.destroy();
    this.device = device;
    // WebGL surfaces keep a 2D context on the canvas; WebGPU needs a fresh canvas element.
    this.surface = device.createSurface(this.gpuCanvas);
    for (const r of this.renderers.values()) r.setDevice(device);
    this.grid?.setDevice(device);
    this.axisHighlight?.setDevice(device);
    for (const p of this.plugins) p.setDevice?.(device);
    this.relayout(false);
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
    const key = JSON.stringify([o.colorScheme, o.theme, o.locale, o.backgroundColor, o.title, o.legend, o.loading, o.loadingText, this.legendNarrow]);
    if (!force && key === this.chromeKey) return;
    this.chromeKey = key;
    this.chromeDirty = true;
    this.theme = getTheme(o.colorScheme ?? 'light', o.theme);
    this.formatter = getFormatter(o.locale);
    const t = this.theme;
    const st = this.root.style;
    st.setProperty('--rgl-font', t.fontFamily);
    st.setProperty('--rgl-font-size', `${t.fontSize}px`);
    st.setProperty('--rgl-title-size', `${t.titleFontSize}px`);
    st.setProperty('--rgl-text', t.textColor);
    st.setProperty('--rgl-muted', t.mutedTextColor);
    st.setProperty('--rgl-focus', t.focusRing);
    st.setProperty('--rgl-hover', t.scheme === 'dark' ? 'rgba(255,255,255,.08)' : 'rgba(0,0,0,.05)');
    st.setProperty('--rgl-tooltip-bg', t.tooltipBackground);
    st.setProperty('--rgl-tooltip-text', t.tooltipText);
    st.setProperty('--rgl-tooltip-border', t.tooltipBorder);
    st.background = o.backgroundColor && o.backgroundColor !== 'transparent' ? o.backgroundColor : '';

    const title: TitleOptions | undefined = typeof o.title === 'string' ? { text: o.title } : o.title;
    this.titleEl.style.display = title ? '' : 'none';
    this.titleEl.style.textAlign = title?.align === 'middle' ? 'center' : title?.align === 'end' ? 'right' : 'left';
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
      this.stateEl.innerHTML = gpuSpinner
        ? `<span class="rgl-sr">${xml(o.loadingText ?? 'Loading…')}</span>`
        : `<div class="rgl-spinner"></div><div>${xml(o.loadingText ?? 'Loading…')}</div>`;
      this.stateEl.style.display = '';
    } else {
      this.stateEl.style.display = 'none';
    }
    this.root.setAttribute('aria-busy', String(!!o.loading));
    this.applyA11yChrome();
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

  private handleResize(): void {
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
    if (!this.device || this.width <= 0 || this.height <= 0) return;
    const o = this.options;
    const now = performance.now();
    const scheme = this.theme.scheme;
    const palette = resolvePalette(o.colors, scheme);
    let colorCursor = 0;
    let indexCursor = 0;
    this.hidden = new Set(o.hiddenSeries ?? this.hiddenInternal);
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
    };

    const all: ResolvedSeries[] = [];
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
    // Per-type processing (stacking) on visible series.
    const byType = new Map<string, ResolvedSeries[]>();
    for (const s of all) {
      if (!byType.has(s.type)) byType.set(s.type, []);
      byType.get(s.type)!.push(s);
    }
    for (const [type, list] of byType) this.defs.get(type)?.process?.(list.filter((s) => !s.hidden) as never);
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
    const measureCtx = this.overlay.getContext('2d')!;
    const font = `${this.theme.fontSize}px ${this.theme.fontFamily}`;
    measureCtx.font = font;
    if (font !== this.textFont || this.textWidths.size > 50_000) {
      this.textWidths.clear();
      this.textFont = font;
    }
    const widths = this.textWidths;
    const measure = (t: string) => {
      let w = widths.get(t);
      if (w === undefined) {
        w = measureCtx.measureText(t).width;
        widths.set(t, w);
      }
      return w;
    };
    const hasCartesian = all.some((s) => this.defs.get(s.type)?.coordinates === 'cartesian');
    let plot: Rect;
    const reserve = this.plugins.reduce((acc, p) => acc + (p.reserveBottom?.(this) ?? 0), 0);
    const reserveTop = this.plugins.reduce((acc, p) => acc + (p.reserveTop?.(this) ?? 0), 0);
    const reserveRight = this.plugins.reduce((acc, p) => acc + (p.reserveRight?.(this) ?? 0), 0);
    let margin = o.margin;
    if (reserve) margin = { ...margin, bottom: (margin?.bottom ?? 8) + reserve };
    if (reserveTop) margin = { ...margin, top: (margin?.top ?? 8) + reserveTop };
    if (reserveRight) margin = { ...margin, right: (margin?.right ?? 8) + reserveRight };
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
      const m = { top: 8, right: 8, bottom: 8, left: 8, ...o.margin };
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
    this.updateDescription();
    if (o.series.length === 0 || all.every((s) => s.points.length === 0 && !(s.options as { positions?: unknown }).positions)) {
      if (!o.loading) {
        this.stateEl.textContent = o.noDataText ?? 'No data found';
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
      const tableLabel = dataTableLabel(label);
      if (this.tableEl.getAttribute('aria-label') !== tableLabel) this.tableEl.setAttribute('aria-label', tableLabel);
    };
    this.navCache.clear();
    this.applyA11yChrome();
    this.scheduleA11y();
    if (o.description) return set(o.description);
    const types = [...new Set(this.series.map((s) => TYPE_NAMES[s.type] ?? s.type))].join(' and ');
    const shown = this.series.filter((s) => !s.hidden);
    // Generated ids ("pie-0", "sankey") say nothing: leave them out.
    const generated = (s: ResolvedSeries) => s.label === s.type || (s.label.startsWith(`${s.type}-`) && /^\d+$/.test(s.label.slice(s.type.length + 1)));
    const named = shown.filter((s) => !generated(s)).map((s) => s.label);
    const title = typeof o.title === 'string' ? o.title : o.title?.text;
    const what = `${types} chart${named.length ? ` with ${shown.length} series: ${named.slice(0, 8).join(', ')}${named.length > 8 ? ' and more' : ''}` : shown.length > 1 ? ` with ${shown.length} series` : ''}.`;
    set(`${title ? `${title}. ` : ''}${what.charAt(0).toUpperCase()}${what.slice(1)}`);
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
      if (this.tableVisible || this.totalPoints() <= TABLE_AUTO_POINTS) this.buildTable();
      else this.tableEl.textContent = 'Large data set: press T to build the data table.';
    }, 250);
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
    for (const [type, list] of byType) {
      const def = this.defs.get(type);
      try {
        const text = def?.summarize?.(list as never, this.formatter, ctx);
        if (text) parts.push(text);
      } catch {
        /* a summary is a nicety: never break layout over it */
      }
    }
    if (this.options.keyboardNavigation !== false) parts.push('Use the arrow keys to explore items, T for a data table and ? for all keyboard shortcuts.');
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
    caption.textContent = `${title ? `${title}: data` : 'Chart data'}${data.rows.length > TABLE_MAX_ROWS ? ` (first ${this.formatter.number(TABLE_MAX_ROWS)} of ${this.formatter.number(data.rows.length)} rows)` : ''}`;
    table.append(caption);
    const head = table.createTHead().insertRow();
    for (const c of [...columns, ...(withDetails ? ['Details'] : [])]) {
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
    this.tableButton.textContent = show ? 'Hide table' : 'Data table';
    this.announce(show ? 'Data table shown. Press T again to hide it.' : 'Data table hidden.');
  }

  /** Keyboard shortcuts, as listed by the `?` key. */
  get keyboardShortcuts(): [string, string][] {
    return [
      ['← / →', 'Previous / next item'],
      ['↑ / ↓', 'Previous / next series'],
      ['Home / End', 'First / last item (with Ctrl: first / last series)'],
      ['Page Up / Page Down', 'Jump a tenth of the items'],
      ['Enter / Space', 'Activate the item'],
      ['Esc', 'Leave item navigation, close panels'],
      ['T', 'Show / hide the data table'],
      ...(this.options.sonification ? ([['S', 'Play the series as tones (again to stop)']] as [string, string][]) : []),
      ['?', 'Show / hide these shortcuts'],
    ];
  }

  private setHelp(show: boolean): void {
    this.helpVisible = show;
    this.helpEl.hidden = !show;
    if (!show) return;
    const doc = this.root.ownerDocument;
    const h = doc.createElement('div');
    h.className = 'rgl-panel-title';
    h.textContent = 'Keyboard shortcuts';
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
    try {
      text = def?.describeItem?.(s, pt, this.formatter, this.describeContext()) ?? '';
    } catch {
      text = '';
    }
    if (!text) {
      const tip = this.itemTooltip({ series: s, dataIndex: pt.index, anchor: { x: 0, y: 0 }, distance: 0 }, { x: 0, y: 0 });
      const it = tip.items[0];
      text = `${s.label}, ${tip.axisLabel ? `${tip.axisLabel}, ` : ''}${it?.label ? `${it.label}, ` : ''}${it?.formattedValue ?? ''}`;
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
      this.announce('Sound stopped.');
      return;
    }
    const AC = (globalThis as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext }).AudioContext ?? (globalThis as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return this.announce('Sound is not available in this browser.');
    const vals: number[] = [];
    const nav = this.navList(s);
    const n = nav ? nav.length : pointCount(s);
    const take = Math.min(n, 64);
    for (let k = 0; k < take; k++) {
      const pt = pointAt(s, nav ? nav[Math.floor((k * n) / take)] : Math.floor((k * n) / take));
      if (pt && pt.y !== null && Number.isFinite(pt.y)) vals.push(pt.y);
    }
    if (!vals.length) return this.announce('Nothing to play.');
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
    this.announce(`Playing ${s.label}: ${vals.length} tones, low pitch ${this.formatter.number(lo)}, high pitch ${this.formatter.number(hi)}. Press S to stop.`);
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
    if ((!this.surface && !this.vector) || !this.ctx || this.width <= 0) return false;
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
    return this.finishFrame(now, force);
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
    for (const r of this.renderers.values()) r.draw(pass, frame, ctx);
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
    } else for (const r of this.renderers.values()) r.drawOverlay?.(t, ctx, now);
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
    if (!this.focusIndex || this.hl?.source !== 'keyboard' || document.activeElement !== this.root) return;
    const s = this.visibleSeries()[this.focusIndex.series];
    const pt = s ? pointAt(s, this.focusIndex.point) : undefined;
    if (!s || !pt) return;
    const a = this.renderers.get(s.type)?.itemAnchor?.(s.id, pt.index, now);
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
    if (next?.source !== 'controlled') this.options.onHighlightChange?.(id);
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
    const r = layoutBox(this.plotEl);
    return { x: (clientX - r.left) / r.sx, y: (clientY - r.top) / r.sy };
  }

  private bindEvents(): void {
    const el = this.plotEl;
    type Hook = 'onPointerDown' | 'onPointerMove' | 'onPointerUp' | 'onWheel' | 'onDoubleClick';
    const dispatch = (hook: Hook, e: Event, p: PlotPoint) =>
      this.plugins.some((pl) => (pl[hook] as ((e: Event, p: PlotPoint) => boolean | void) | undefined)?.call(pl, e, p) === true);
    el.addEventListener('pointermove', (e) => {
      const p = this.localPoint(e);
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
      this.engine.invalidate(this);
    });
    el.addEventListener('click', (e) => {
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
    el.addEventListener('wheel', (e) => dispatch('onWheel', e, this.localPoint(e)) && e.preventDefault(), { passive: false });
    el.addEventListener('pointerdown', (e) => {
      if (dispatch('onPointerDown', e, this.localPoint(e))) {
        // Capture can fail for pointers that are already gone (or synthetic ones).
        try {
          el.setPointerCapture(e.pointerId);
        } catch {
          /* keep going without capture */
        }
      }
    });
    el.addEventListener('pointerup', (e) => {
      dispatch('onPointerUp', e, this.localPoint(e));
      try {
        if (el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId);
      } catch {
        /* already released */
      }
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
      }
    });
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

  /** Sets (or clears with null) the visible window of an axis. */
  setZoom(axisId: string, range: [number, number] | null, animate = false): void {
    if (range) this.zoom.set(axisId, range);
    else this.zoom.delete(axisId);
    this.relayout(animate);
    const state = [...this.zoom].map(([id, [start, end]]) => ({ axisId: id, start, end }));
    this.options.onZoomChange?.(state);
    this.emit('zoom', state);
  }

  /**
   * Streams data into a series: appends values (and optional x values / axis
   * categories), keeps at most `maxPoints`, and re-renders without animation.
   * Works with value arrays, row arrays and scatter `positions`.
   */
  appendData(target: { seriesId?: string; seriesIndex?: number }, values: unknown[], opts: { x?: unknown[]; maxPoints?: number; axisId?: string } = {}): void {
    const list = this.options.series;
    const i = target.seriesIndex ?? list.findIndex((s) => s.id === target.seriesId);
    const s = list[i] as { data?: unknown[]; positions?: Float32Array | Float64Array } | undefined;
    if (!s) return;
    const max = opts.maxPoints ?? Infinity;
    if (s.positions) {
      const next = new Float32Array(Math.min(s.positions.length + values.length, max * 2));
      const merged = [...s.positions, ...(values as number[])];
      next.set(merged.slice(Math.max(0, merged.length - next.length)));
      s.positions = next;
    } else {
      const merged = [...(s.data ?? []), ...values];
      s.data = merged.slice(Math.max(0, merged.length - max));
    }
    if (opts.x) {
      const axes = this.options.xAxis ?? [];
      const a = axes.find((ax) => (ax.id ?? 'x') === (opts.axisId ?? 'x')) ?? axes[0];
      if (a?.data) {
        const merged = [...a.data, ...(opts.x as never[])];
        a.data = merged.slice(Math.max(0, merged.length - max));
      }
    }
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
    const list = this.options.series;
    const i = target.seriesIndex ?? list.findIndex((s) => s.id === target.seriesId);
    const s = list[i] as { data?: unknown[] } | undefined;
    if (!s) return;
    let rows = [...(s.data ?? [])];
    if (update.replaceLast !== undefined && rows.length) rows[rows.length - 1] = update.replaceLast;
    if (update.append?.length) rows = rows.concat(update.append);
    const max = update.maxPoints ?? Infinity;
    if (rows.length > max) rows = rows.slice(rows.length - max);
    s.data = rows;
    const t: TransitionOptions = typeof animation === 'number' ? { duration: animation, easing: 'cubicOut', stagger: 0 } : { duration: 220, easing: 'cubicOut', stagger: 0, ...animation };
    this.relayout(t.duration > 0, t);
  }

  /** Public hit test in plot coordinates. */
  hitTestAt(x: number, y: number): HitResult | null {
    return this.hitTest(x, y);
  }

  /** Screen anchor of an item. */
  anchorOf(seriesId: string, dataIndex: number): { x: number; y: number } | null {
    const s = this.series.find((x) => x.id === seriesId);
    return (s && this.renderers.get(s.type)?.itemAnchor?.(s.id, dataIndex, performance.now())) || null;
  }

  /** Domain of an axis ignoring zoom. */
  fullDomain(axisId: string): [number, number] {
    const saved = this.zoom.get(axisId);
    this.zoom.delete(axisId);
    const layout = layoutCartesian({
      defs: this.defs,
      series: this.series,
      xAxis: this.options.xAxis,
      yAxis: this.options.yAxis,
      dataset: this.options.dataset,
      width: this.width,
      height: this.height,
      formatter: this.formatter,
      theme: this.theme,
      measure: (t) => t.length * 7,
    });
    if (saved) this.zoom.set(axisId, saved);
    const a = layout.xAxes.find((x) => x.id === axisId);
    return (a?.scale.domain().map(Number) as [number, number]) ?? [0, 1];
  }

  private hitTest(x: number, y: number): HitResult | null {
    if (!this.ctx) return null;
    const now = performance.now();
    let best: HitResult | null = null;
    for (const r of this.renderers.values()) {
      const hit = r.hitTest(x, y, this.ctx, now);
      if (hit && (!best || hit.distance < best.distance)) best = hit;
    }
    return best;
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
    const g = this.overlay.getContext('2d')!;
    g.font = `${this.theme.fontSize}px ${this.theme.fontFamily}`;
    const box = hitAxisLabel(this.cartesian, this.theme, x, y, (t) => g.measureText(t).width);
    const tips = o.axisLabelTooltips;
    if (box && !o.onAxisLabelClick && tips !== true && !(Array.isArray(tips) && tips.includes(box.axisId))) return null;
    return box;
  }

  /** Axis annotation under a plot-element point. */
  private annotationAt(x: number, y: number): AxisAnnotationBox | null {
    if (!this.cartesian) return null;
    const boxes = axisAnnotationBoxes(this.cartesian, this.theme);
    return boxes.find((b) => x >= b.x - 2 && x <= b.x + b.width + 2 && y >= b.y - 2 && y <= b.y + b.height + 2) ?? null;
  }

  private handlePointer(x: number, y: number): void {
    if (!this.ctx) return;
    const label = this.axisLabelAt(x, y);
    if (label || this.plotEl.title) {
      // Full label text on hover (native tooltip), pointer cursor for clickable labels.
      const tips = this.options.axisLabelTooltips;
      const showTip = label && (tips === true || (Array.isArray(tips) && tips.includes(label.axisId)));
      this.plotEl.title = showTip ? label.fullText : '';
      if (label) {
        this.plotEl.style.cursor = this.options.onAxisLabelClick ? 'pointer' : '';
        this.tooltip.hide();
        if (this.hl?.source === 'pointer') this.setHighlight(null);
        return;
      }
    }
    const ann = this.annotationAt(x, y);
    this.annotationHover = ann;
    this.plotEl.style.cursor = ann ? 'pointer' : '';
    if (ann) {
      const fmt = (v: unknown) => (v === undefined ? '' : (this.cartesian ? [...this.cartesian.xAxes, ...this.cartesian.yAxes].find((a) => a.id === ann.axisId)?.format(v as DomainValue, 'tooltip') : undefined) ?? String(v));
      const items: TooltipItem[] = ann.annotations.map((a, i) => ({
        seriesId: `annotation-${i}`,
        seriesLabel: a.label ?? 'Annotation',
        dataIndex: i,
        color: ann.color,
        value: null,
        formattedValue: a.description ?? (a.start !== undefined || a.end !== undefined ? `${fmt(a.start)} – ${fmt(a.end)}` : fmt(a.value)),
      }));
      const tip: TooltipContext = { trigger: 'item', axisLabel: ann.summary ? ann.label : undefined, items, x: ann.x + ann.width / 2, y: ann.direction === 'x' ? ann.y : ann.y + ann.height / 2 };
      this.tooltip.show(tip, { ...this.tooltipOptions(), placement: ann.direction === 'x' ? 'top' : 'right' }, { width: this.width, height: this.height });
      this.emit('tooltip', tip);
      if (this.hl?.source === 'pointer') this.setHighlight(null);
      return;
    }
    const plot = this.ctx.plot;
    const inside = x >= plot.x - 4 && x <= plot.x + plot.width + 4 && y >= plot.y - 4 && y <= plot.y + plot.height + 4;
    const trigger = this.tooltipTrigger();
    const rawHit = inside || !this.cartesian ? this.hitTest(x, y) : null;
    // Rows flagged by `excludeDataKeys` behave as if nothing were under the pointer.
    const hit = rawHit && excluded(rawHit.series.options.excludeDataKeys, datumOf(rawHit.series, rawHit.dataIndex)) ? null : rawHit;
    this.axisHover = null;

    if (this.cartesian && inside) {
      // Category under the pointer on the primary category axis.
      const horizontalBars = this.visibleSeries().some((s) => s.type === 'bar' && (s.options as { layout?: string }).layout === 'horizontal');
      const axis = horizontalBars ? this.cartesian.yAxes[0] : this.cartesian.xAxes[0];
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
    else if (this.hl?.source === 'pointer') this.setHighlight(null);
    this.plotEl.style.cursor = accept && hit && hit.distance < 30 ? (hit.series.options.cursor ?? '') : '';

    if (trigger === 'none') {
      this.tooltip.hide();
      this.engine.invalidate(this);
      return;
    }
    let tip: TooltipContext | null = null;
    const opts = this.tooltipOptions();
    if (trigger === 'axis' && this.axisHover) {
      const items: TooltipItem[] = [];
      for (const r of this.renderers.values()) items.push(...(r.itemsAtIndex?.(this.axisHover.index, this.axisHover.value, this.ctx) ?? []));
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
    this.engine.invalidate(this);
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
      if (this.helpVisible) this.announce(`Keyboard shortcuts. ${this.keyboardShortcuts.map(([k, a]) => `${spokenKeys(k)}: ${a.replace(/ \/ /g, ' or ')}.`).join(' ')}`);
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
        this.announce('Left item navigation.');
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
    const anchor = this.renderers.get(s.type)?.itemAnchor?.(s.id, pt.index, performance.now());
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
    const seriesNote = vis.length > 1 && (!prev || prev.series !== si) ? ` Series ${si + 1} of ${vis.length}.` : '';
    this.announce(`${this.describeItem(s, pt)}. ${rank + 1} of ${n}.${seriesNote}`);
  }
}

/** Key glyphs as words, for announcements. */
const spokenKeys = (k: string) =>
  k
    .replace('← / →', 'Left and right arrows')
    .replace('↑ / ↓', 'Up and down arrows')
    .replace('Esc', 'Escape')
    .replace('?', 'Question mark')
    .replace(' / ', ' or ');

/** A view of `g` whose drawing is multiplied by `alpha` (also when the drawer sets its own globalAlpha). */
/**
 * Accessible name of a chart's data-table group: "Data: " plus the chart's label, kept short.
 * (A group rather than a landmark region: pages with many charts would otherwise fill the landmark list.)
 */
export function dataTableLabel(chartLabel: string): string {
  const base = chartLabel.replace(/\.$/, '');
  return `Data: ${base.length > 80 ? `${base.slice(0, 79)}…` : base}`;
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
