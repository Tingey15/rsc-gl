import type { GpuDevice, GpuRenderTarget, GpuSurface } from '@rsc-gl/gpu';
import {
  RenderEngine,
  GlyphAtlas,
  createScale,
  ease,
  EASING_ID,
  getFormatter,
  getInterpolator,
  getTheme,
  watchColorScheme,
  injectStyles,
  applyDataStyles,
  packColor,
  prefersReducedMotion,
  parseCss,
  resolveColor,
  resolvePalette,
  rgbaToCss,
  type ChartScale,
  type ChartTheme,
  type EasingName,
  type MarkItem,
  type Renderable,
  type RenderEngineOptions,
  type TransitionOptions,
  D3_UNSUPPORTED_TITLE,
  isVectorDevice,
  unsupportedNotice,
  dataTableLabel,
} from '@rsc-gl/core';
import { lookAt, multiply, perspective, project, type Mat4, type Vec3 } from './math';
import { BoxMark, Lines3D, SpriteMark, SurfaceMark, TextMark3D, type BoxAttrs, type Frame3D, type Label3D, type SpriteAttrs } from './marks3d';
import { MeshMark3D } from './mesh3d';
import { PickIds } from './pick-ids';
import { boxesToMeshes, contourSegments, type BarShape } from './shapes3d';
import type { ExtraChart3DOptions, Parts3D } from './layouts3d';
import { minOf, maxOf } from '@rsc-gl/core';
import { appendAll } from '@rsc-gl/core';

// The newer chart types (globe, map, treemap, ...) live in a separate chunk loaded on first use.
type ExtraModule = typeof import('./layouts3d');
let extraModule: ExtraModule | null = null;
let extraLoading: Promise<ExtraModule> | null = null;

let sharedAtlas: GlyphAtlas | null = null;
const atlas = () => (sharedAtlas ??= new GlyphAtlas());

/* ---------------------------------------------------------------- options */

export interface Axis3DOptions {
  label?: string;
  min?: number;
  max?: number;
  format?: (v: number | string) => string;
}

export interface CameraOptions {
  /** Degrees around the vertical axis. */
  azimuth?: number;
  /** Degrees above the floor. */
  elevation?: number;
  distance?: number;
  autoRotate?: boolean;
  /** Degrees per second. */
  autoRotateSpeed?: number;
  /** Vertical field of view in degrees. Default 38. A small fov (with the default distance) approaches an orthographic view. */
  fov?: number;
  /** Extrusion of the depth axis: 0 flattens the scene onto a plane, 1 is full depth. Default 1. */
  depth?: number;
  /** The world axis `depth` scales: 'z' for front-on views (default), 'y' for top-down views (maps, surfaces). */
  depthAxis?: 'z' | 'y';
  /**
   * 0..1 blend towards a flat, 2D-matching look: unlit colors, no grid or labels,
   * and the plot box stretched over `frame2d`. Default 0.
   */
  flat?: number;
  /**
   * Rectangle (CSS px, relative to the chart) the plot box covers when `flat` is 1, seen
   * front-on ('z') or from above ('y'). See `flatPose` / `match2D`.
   */
  frame2d?: Rect2D;
  /** Tween camera changes (angles, distance, fov, depth, flat) instead of jumping. Reduced motion jumps. */
  transition?: boolean | { duration?: number; easing?: EasingName };
}

/** A screen rectangle in CSS pixels. */
export interface Rect2D {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface BaseOptions3D {
  /** 'auto' follows the system setting (prefers-color-scheme) and switches live. */
  colorScheme?: 'light' | 'dark' | 'auto';
  colors?: string | string[];
  xAxis?: Axis3DOptions;
  yAxis?: Axis3DOptions;
  zAxis?: Axis3DOptions;
  camera?: CameraOptions;
  animation?: boolean | Partial<TransitionOptions>;
  locale?: string;
  /**
   * 'sdf' draws axis labels as depth-tested SDF text in the scene (occluded by
   * data); 'overlay' draws them on a 2D canvas on top.
   */
  textMode?: 'sdf' | 'overlay';
  /** 'gpu' picks the front-most item with an id render pass; 'cpu' uses screen-space distance. */
  picking?: 'gpu' | 'cpu';
  /** Called with item details on click (or Enter on the keyboard-focused item). */
  onItemClick?: (item: Item3D) => void;
  valueFormatter?: (v: number) => string;
  /** Accessible name; generated from the chart type when omitted. */
  description?: string;
  /** Arrow keys move between items (Shift + arrows rotate the camera). Default true. */
  keyboardNavigation?: boolean;
  /** Rewrites the sentence announced for a keyboard-focused item. */
  describeItem?: (item: Item3D, text: string) => string;
  /** Shows a "Data table" button (the T key does the same). */
  dataTableButton?: boolean;
  /** Lets the S key play the focused series as tones. */
  sonification?: boolean;
  /**
   * Mouse wheel zoom. 'focus' (default, also `true`): the plain wheel zooms once the chart has focus
   * (clicked or tabbed to); Ctrl / ⌘ + wheel (and trackpad pinch) always zooms. Over an unfocused chart
   * the page scrolls and a short hint explains the modifier. 'always': every wheel over the chart zooms.
   * `false`: the wheel never zooms (keyboard + / − and pinch still do).
   */
  wheelZoom?: boolean | 'always' | 'focus';
}

export interface Bar3DOptions extends BaseOptions3D {
  type: 'bar';
  /** Categories along x. */
  x: string[];
  /** Categories along z (one row of bars per entry). */
  z: string[];
  /** values[zIndex][xIndex] */
  values: number[][];
  /** Color by row (z), column (x) or a sequential scale on the value. */
  colorBy?: 'z' | 'x' | 'value';
  sequentialScheme?: string;
  /** Footprint fraction of each cell (0..1). */
  barSize?: number;
  /** Footprint fraction along z, when it should differ from `barSize` (e.g. a single row). Default `barSize`. */
  barDepth?: number;
  /** Bar geometry. Default 'box'. */
  shape?: BarShape;
}

export interface Scatter3DPoint {
  x: number;
  y: number;
  z: number;
  size?: number;
  label?: string;
}

export interface Scatter3DOptions extends BaseOptions3D {
  type: 'scatter';
  series: { id?: string; label: string; color?: string; data: Scatter3DPoint[]; size?: number }[];
}

export interface Surface3DOptions extends BaseOptions3D {
  type: 'surface';
  xs: number[];
  zs: number[];
  /** values[zIndex][xIndex] or a function of (x, z). */
  values: number[][] | ((x: number, z: number) => number);
  sequentialScheme?: string;
  wireframe?: boolean;
  /** Iso-lines: a count of evenly spaced levels or explicit values. */
  contours?: number | number[];
  /** Also project the iso-lines onto the floor. */
  floorContours?: boolean;
}

/** The newer chart types share the base options (camera, colors, formatters). */
export type Extra3DOptions = ExtraChart3DOptions & BaseOptions3D;

export type Chart3DOptions = Bar3DOptions | Scatter3DOptions | Surface3DOptions | Extra3DOptions;

export interface Item3D {
  seriesIndex: number;
  dataIndex: number;
  label: string;
  rows: { label: string; value: string; color?: string }[];
  color: string;
  anchor: { x: number; y: number };
  /** Data index used for highlighting (-1 highlights the whole series). */
  hlIndex?: number;
}

/* ---------------------------------------------------------------- world layout */

const SIZE_X = 2;
const SIZE_Z = 2;
const SIZE_Y = 1.25;

const DEFAULT_FOV = (38 * Math.PI) / 180;
const DEFAULT_DIST = 3.7;
/** User zoom limits as a frame (distance × tan(fov / 2)), so they hold at any fov. */
const MIN_FRAME = 2.2 * Math.tan(DEFAULT_FOV / 2);
const MAX_FRAME = 12 * Math.tan(DEFAULT_FOV / 2);
/** Depth never collapses fully, so faces keep their front-to-back order in a flat pose. */
const MIN_DEPTH = 1e-3;

/** Animated camera state; `frame` is distance × tan(fov / 2), kept while the fov changes (a dolly zoom). */
interface Pose {
  az: number;
  el: number;
  fov: number;
  frame: number;
  depth: number;
  flat: number;
}

const lerpN = (a: number, b: number, t: number) => a + (b - a) * t;

const toPacked = (css: string, scheme: 'light' | 'dark', alpha = 1) => {
  const c = resolveColor(css, scheme);
  return packColor([c[0], c[1], c[2], c[3] * alpha]);
};

/** Shown (and exported) by 3D charts on the D3 renderers. */
const UNSUPPORTED_DETAIL = '3D charts need WebGPU or WebGL2.';

/**
 * A 3D chart bound to a DOM container. Shares the page-wide GPU device with
 * 2D charts through the render engine.
 */
export class Chart3D implements Renderable {
  readonly root: HTMLElement;
  /** Replaced by a fresh element when the backend type changes (a canvas keeps its first context type). */
  private canvas: HTMLCanvasElement;
  private readonly overlay: HTMLCanvasElement;
  private readonly tooltip: HTMLElement;
  private readonly engine: RenderEngine;
  private device: GpuDevice | null = null;
  private surface: GpuSurface | null = null;
  private options: Chart3DOptions;
  private theme: ChartTheme;
  private stopSchemeWatch: (() => void) | null = null;
  private width = 0;
  private height = 0;
  private dpr = 1;
  private first = true;
  private destroyed = false;
  private readonly ro: ResizeObserver;

  // Camera state (radians), with velocity for damping.
  private az = 0;
  private el = 0;
  private dist = 3.7;
  private vAz = 0;
  private vEl = 0;
  /** Pointers (mouse, pen, touch) held down on the chart, at their last position (client px). */
  private readonly pointers = new Map<number, { x: number; y: number }>();
  /** Two-pointer gesture state at the last move: finger distance and midpoint (client px). */
  private pinch: { d: number; mx: number; my: number } | null = null;
  /** Where the gesture started and how far (px) the first pointer has travelled since: a click after a drag is ignored. */
  private downAt: { x: number; y: number } | null = null;
  private travel = 0;
  private suppressClick = false;
  private lastMoveT = 0;
  /** Two-finger pan: the orbit target moved along the camera's right / up vectors (world units). */
  private panX = 0;
  private panY = 0;
  private lastTick = 0;
  private viewProj: Mat4 = new Float32Array(16);
  // Projection and the flat (2D-matching) blend; tweened together with the angles.
  private fov = DEFAULT_FOV;
  private depth = 1;
  private flat = 0;
  private depthAxis: 'z' | 'y' = 'z';
  private frame2d: Rect2D | null = null;
  /** True while `toCanvas` renders a frame for export. */
  private exporting = false;
  /**
   * A camera transition. `axis` is the depth axis to switch to when it ends (a flat chart keeps
   * squashing along its own axis while it opens). `userAngles` is set when the user orbits during
   * it: the transition then leaves the angles to the user. `zoom` is a user zoom during it, kept as
   * a ratio of the tweened frame (a fixed distance would be wrong once the fov changes). `e` is the
   * eased progress of the last frame.
   */
  private camTween: {
    from: Pose;
    to: Pose;
    start: number;
    duration: number;
    easing: number;
    axis?: 'z' | 'y';
    userAngles?: boolean;
    zoom?: number;
    e?: number;
  } | null = null;
  private laidOut = false;
  private drawn = false;
  /** The GPU device could not be created; `ready()` settles instead of waiting. */
  private deviceFailed = false;
  /** On a D3 renderer: the chart shows (and exports) a notice instead of drawing. */
  private unsupported = false;
  private readyWaiters: (() => void)[] = [];
  /** Keyboard navigation groups, cached per layout. */
  private groupCache: { lists: number[][]; group: Int32Array; pos: Int32Array } | null = null;
  /** Last tooltip content and placement, so an unchanged tooltip touches no DOM. */
  private tipHtml = '';
  private tipW = 0;
  private tipH = 0;
  private tipTransform = '';

  private boxes: BoxMark | null = null;
  private sprites: SpriteMark | null = null;
  private surfaceMark: SurfaceMark | null = null;
  private grid: Lines3D | null = null;
  private wire: Lines3D | null = null;
  private mesh: MeshMark3D | null = null;
  private frameMode: Parts3D['frame'] = 'box';
  private extraLabels: Label3D[] = [];
  private pickMode: 'gpu' | 'cpu' | undefined;

  private xScale: ChartScale | null = null;
  private zScale: ChartScale | null = null;
  private yScale: ChartScale | null = null;
  private items: { key: string; pos: Vec3; info: Omit<Item3D, 'anchor'> }[] = [];
  private hl: [number, number] | null = null;
  private fade = 0;
  private fadeTarget = 0;
  private lastGridSide = '';
  private text: TextMark3D | null = null;
  private pickTarget: GpuRenderTarget | null = null;
  /** A pick waiting for the next frame (one per frame at most); `click` picks fire `onItemClick`. */
  private pendingPick: { x: number; y: number; click?: boolean } | null = null;
  private pickBusy = false;
  private lastPick: Item3D | null = null;
  /** Where (px) and with which camera the last hover pick was made, so a click there can reuse it. */
  private lastPickAt: { x: number; y: number; viewProj: Mat4 } | null = null;
  /** Pick ids shared by the marks: (seriesIndex, dataIndex) ↔ the 24-bit id the pick pass writes. */
  private pickIds = new PickIds();
  /** Item position by (seriesIndex, dataIndex), built on the first pick after a layout. */
  private itemIndex: Map<number, number> | null = null;
  /** Ctrl + wheel hint (shown on a plain wheel over an unfocused chart). */
  private wheelHint: HTMLElement | null = null;
  private wheelHintTimer: ReturnType<typeof setTimeout> | null = null;
  private wheelHintShown = 0;
  /** Device pixel ratio watcher (re-armed after every change). */
  private dprQuery: MediaQueryList | null = null;
  private readonly onDprChange = () => {
    this.watchDpr();
    this.resize();
  };
  /** "No GPU" message, and the D3-renderer notice. */
  private stateEl: HTMLElement | null = null;
  private notice: HTMLElement | null = null;

  // Accessibility: live region, generated summary, data table, shortcut help, keyboard focus.
  private readonly liveRegion: HTMLElement;
  private readonly summaryEl: HTMLElement;
  private readonly tableEl: HTMLElement;
  private readonly helpEl: HTMLElement;
  private readonly tableButton: HTMLButtonElement;
  private tableVisible = false;
  private focusItem: number | null = null;
  /** Camera azimuth the view turns to so the focused item faces the viewer. */
  private azTarget: number | null = null;
  private a11yTimer: ReturnType<typeof setTimeout> | null = null;
  private sound: { ctx: AudioContext; stop(): void } | null = null;
  private static ids = 0;

  constructor(container: HTMLElement, options: Chart3DOptions, engine: RenderEngineOptions | RenderEngine) {
    this.options = options;
    this.theme = this.schemeTheme(options);
    this.engine = engine instanceof RenderEngine ? engine : RenderEngine.get(engine);
    this.root = document.createElement('div');
    Object.assign(this.root.style, { position: 'relative', width: '100%', height: '100%', touchAction: 'none', cursor: 'grab', outline: 'none' });
    this.root.tabIndex = options.keyboardNavigation === false ? -1 : 0;
    this.root.className = 'rgl-root3d';
    this.root.setAttribute('role', 'graphics-document');
    this.root.setAttribute('aria-roledescription', '3D visualization');
    injectStyles(container);
    const uid = `rgl3d-${++Chart3D.ids}`;
    const el = (cls: string, id?: string) => {
      const e = document.createElement('div');
      e.className = cls;
      if (id) e.id = `${uid}-${id}`;
      return e;
    };
    this.liveRegion = el('rgl-sr');
    this.liveRegion.setAttribute('aria-live', 'polite');
    this.summaryEl = el('rgl-sr', 'summary');
    this.tableEl = el('rgl-sr', 'table');
    this.tableEl.setAttribute('role', 'group');
    this.tableEl.setAttribute('aria-label', 'Chart data');
    this.helpEl = el('rgl-panel', 'help');
    this.helpEl.hidden = true;
    this.helpEl.setAttribute('role', 'note');
    this.tableButton = document.createElement('button');
    this.tableButton.type = 'button';
    this.tableButton.className = 'rgl-table-button';
    this.tableButton.textContent = 'Data table';
    this.tableButton.setAttribute('aria-controls', this.tableEl.id);
    this.tableButton.setAttribute('aria-expanded', 'false');
    this.tableButton.hidden = !options.dataTableButton;
    this.tableButton.addEventListener('click', () => this.toggleDataTable());
    this.tableButton.addEventListener('pointerdown', (e) => e.stopPropagation());
    // Panels scroll and take clicks without rotating or zooming the scene.
    for (const panel of [this.tableEl, this.helpEl]) for (const ev of ['pointerdown', 'wheel'] as const) panel.addEventListener(ev, (e) => e.stopPropagation());
    this.root.setAttribute('aria-describedby', this.summaryEl.id);
    this.canvas = document.createElement('canvas');
    this.overlay = document.createElement('canvas');
    for (const c of [this.canvas, this.overlay]) Object.assign(c.style, { position: 'absolute', inset: '0', width: '100%', height: '100%', display: 'block' });
    this.overlay.style.pointerEvents = 'none';
    this.tooltip = document.createElement('div');
    Object.assign(this.tooltip.style, {
      position: 'absolute',
      left: '0',
      top: '0',
      pointerEvents: 'none',
      padding: '8px 10px',
      borderRadius: '8px',
      font: '12px/1.4 Inter, system-ui, sans-serif',
      boxShadow: '0 6px 24px rgba(0,0,0,.18)',
      opacity: '0',
      transition: 'opacity .12s',
      zIndex: '5',
      whiteSpace: 'nowrap',
    });
    this.root.append(this.canvas, this.overlay, this.tooltip, this.liveRegion, this.summaryEl, this.tableEl, this.helpEl, this.tableButton);
    this.applyColors();
    Chart3D.byElement.set(this.root, this);
    container.appendChild(this.root);
    this.applyCamera(true);
    this.bind();
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(this.root);
    this.watchDpr();
    this.engine.add(this);
    this.engine
      .getDevice()
      .then((d) => {
        if (this.destroyed) return;
        this.device = d;
        this.root.dataset.renderer = d.type;
        // The D3 renderers draw 2D vector marks only: show a notice instead of a surface, but still lay the data
        // out (on the CPU, nothing is drawn) so the description, data table and keyboard announcements keep working.
        this.unsupported = isVectorDevice(d);
        if (this.unsupported) this.showUnsupported();
        else this.surface = d.createSurface(this.canvas);
        this.createMarks(d);
        this.resize();
        this.layout();
        if (this.unsupported) {
          this.deviceFailed = true;
          this.settleReady();
        }
      })
      .catch((e) => {
        // Nothing will ever draw: settle `ready()` rather than leave callers waiting.
        console.error('[rsc-gl] 3D chart setup failed', e);
        this.onDeviceFailed(e instanceof Error ? e : new Error(String(e)));
      });
  }

  private createMarks(d: GpuDevice): void {
    this.boxes = new BoxMark(d);
    this.sprites = new SpriteMark(d);
    this.surfaceMark = new SurfaceMark(d);
    this.grid = new Lines3D(d);
    this.wire = new Lines3D(d);
    this.mesh = new MeshMark3D(d);
    this.text = new TextMark3D(d, atlas());
  }

  /** D3 renderers draw 2D vector marks only: the chart shows a notice instead of a surface. */
  private showUnsupported(): void {
    if (!this.notice) {
      this.notice = unsupportedNotice(this.root, D3_UNSUPPORTED_TITLE, UNSUPPORTED_DETAIL);
      this.root.append(this.notice);
    }
    this.canvas.hidden = true;
    this.overlay.hidden = true;
  }

  /** Watches for device pixel ratio changes (browser zoom, moving to another screen). */
  private watchDpr(): void {
    this.dprQuery?.removeEventListener('change', this.onDprChange);
    this.dprQuery = null;
    if (this.destroyed || typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    // A resolution query matches one ratio only, so it is re-armed for the new ratio after every change.
    this.dprQuery = window.matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`);
    this.dprQuery.addEventListener?.('change', this.onDprChange);
  }

  private settleReady(): void {
    for (const resolve of this.readyWaiters.splice(0)) resolve();
  }

  get backend(): string | null {
    return this.device?.type ?? null;
  }

  private static readonly byElement = new WeakMap<Element, Chart3D>();

  /** Returns the 3D chart rendered into `el` (its host, its root or any element inside it). */
  static fromElement(el: Element | null): Chart3D | undefined {
    for (let e = el; e; e = e.parentElement) {
      const c = Chart3D.byElement.get(e) ?? (e.firstElementChild ? Chart3D.byElement.get(e.firstElementChild) : undefined);
      if (c) return c;
    }
    return undefined;
  }

  /**
   * Raster export: re-renders the GPU surface at `pixelRatio` (default: the
   * screen's, capped by the device's texture size) and composites the labels.
   * `background: false` keeps it transparent.
   */
  async toCanvas(options: { pixelRatio?: number; background?: boolean } = {}): Promise<HTMLCanvasElement> {
    if (this.destroyed) throw new Error('Chart is destroyed');
    if (this.unsupported) return this.noticeCanvas(options);
    if (!this.surface || !this.device || this.width <= 0) throw new Error('Chart is not rendered yet');
    const screenDpr = this.dpr;
    const want = options.pixelRatio && options.pixelRatio > 0 ? options.pixelRatio : screenDpr;
    const dpr = Math.max(0.25, Math.min(want, this.device.limits.maxTextureSize / Math.max(1, this.width, this.height)));
    const out = document.createElement('canvas');
    out.width = Math.round(this.width * dpr);
    out.height = Math.round(this.height * dpr);
    const g = out.getContext('2d')!;
    if (options.background !== false) {
      g.fillStyle = this.theme.scheme === 'dark' ? '#1c1c21' : '#f7f7fa';
      g.fillRect(0, 0, out.width, out.height);
    }
    const lastTick = this.lastTick;
    this.dpr = dpr;
    this.exporting = true;
    try {
      // Same timestamp as the last frame; `exporting` also freezes camera motion and highlight fades.
      this.renderFrame(lastTick || performance.now());
      g.drawImage(this.canvas, 0, 0, out.width, out.height);
      g.drawImage(this.overlay, 0, 0, out.width, out.height);
    } finally {
      this.exporting = false;
      this.lastTick = lastTick;
      this.dpr = screenDpr;
      this.engine.invalidate(this);
    }
    return out;
  }

  /** Image exports on a D3 renderer: the same notice the chart shows, so exported dashboards say why the 3D card is empty. */
  private noticeCanvas(options: { pixelRatio?: number; background?: boolean }): HTMLCanvasElement {
    const r = this.root.getBoundingClientRect();
    const dpr = options.pixelRatio && options.pixelRatio > 0 ? options.pixelRatio : window.devicePixelRatio || 1;
    const out = document.createElement('canvas');
    out.width = Math.max(1, Math.round(r.width * dpr));
    out.height = Math.max(1, Math.round(r.height * dpr));
    const g = out.getContext('2d')!;
    g.scale(dpr, dpr);
    if (options.background !== false) {
      g.fillStyle = this.theme.scheme === 'dark' ? '#1c1c21' : '#f7f7fa';
      g.fillRect(0, 0, r.width, r.height);
    }
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillStyle = this.theme.textColor;
    g.font = `600 14px ${this.theme.fontFamily}`;
    g.fillText(D3_UNSUPPORTED_TITLE, r.width / 2, r.height / 2 - 10);
    g.globalAlpha = 0.7;
    g.font = `13px ${this.theme.fontFamily}`;
    g.fillText(UNSUPPORTED_DETAIL, r.width / 2, r.height / 2 + 10);
    return out;
  }

  /** PNG (or JPEG / WebP) of the chart; see `toCanvas` for the options. */
  async toBlob(type: 'image/png' | 'image/jpeg' | 'image/webp' = 'image/png', quality = 0.92, options: { pixelRatio?: number; background?: boolean } = {}): Promise<Blob> {
    const canvas = await this.toCanvas(options);
    return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('export failed'))), type, quality));
  }

  /**
   * Takes the latest callbacks (`onItemClick`, `describeItem`…) without a relayout. Hosts that skip
   * `setOptions` when only functions changed call this so handlers never go stale.
   */
  syncCallbacks(options: Chart3DOptions): void {
    if (!syncFunctions(this.options, options, 0)) return;
    // Axis formatters are read when the labels are built: rebuild them with the new closures.
    this.lastGridSide = '';
    this.engine.invalidate(this);
  }

  setOptions(options: Chart3DOptions): void {
    const prevCam = this.options.camera;
    this.options = options;
    this.theme = this.schemeTheme(options);
    this.applyColors();
    this.root.tabIndex = options.keyboardNavigation === false ? -1 : 0;
    this.tableButton.hidden = !options.dataTableButton;
    if (JSON.stringify(prevCam) !== JSON.stringify(options.camera)) this.applyCamera(false);
    this.layout();
  }

  /** The theme for `colorScheme`; 'auto' watches the system setting (until the option changes or `destroy`). */
  private schemeTheme(options: Chart3DOptions): ChartTheme {
    if (options.colorScheme === 'auto') {
      this.stopSchemeWatch ??= watchColorScheme(() => {
        if (this.destroyed) return;
        this.theme = getTheme('auto');
        this.applyColors();
        this.layout();
      });
    } else {
      this.stopSchemeWatch?.();
      this.stopSchemeWatch = null;
    }
    return getTheme(options.colorScheme ?? 'light');
  }

  destroy(): void {
    this.destroyed = true;
    this.stopSchemeWatch?.();
    this.stopSchemeWatch = null;
    this.settleReady();
    this.dprQuery?.removeEventListener('change', this.onDprChange);
    this.dprQuery = null;
    if (this.wheelHintTimer) clearTimeout(this.wheelHintTimer);
    if (this.a11yTimer) clearTimeout(this.a11yTimer);
    this.sound?.stop();
    this.engine.remove(this);
    this.ro.disconnect();
    this.boxes?.destroy();
    this.sprites?.destroy();
    this.surfaceMark?.destroy();
    this.grid?.destroy();
    this.wire?.destroy();
    this.mesh?.destroy();
    this.text?.destroy();
    this.pickTarget?.destroy();
    this.surface?.destroy();
    this.root.remove();
  }

  onDeviceChanged(device: GpuDevice): void {
    if (this.destroyed) return;
    const previous = this.device;
    try {
      this.surface?.destroy();
      this.pickTarget?.destroy();
    } catch {
      /* resources of a lost device */
    }
    this.surface = null;
    this.pickTarget = null;
    this.pickBusy = false;
    if (this.stateEl) this.stateEl.hidden = true;
    this.deviceFailed = false;
    this.device = device;
    this.root.dataset.renderer = device.type;
    this.unsupported = isVectorDevice(device);
    if (this.unsupported) {
      // The GPU backends kept failing and the engine moved to a D3 renderer.
      this.showUnsupported();
      this.deviceFailed = true;
      this.settleReady();
    } else {
      // A canvas keeps the context type it was first given (webgpu, or the 2D context WebGL2 blits into),
      // so a different backend needs a fresh canvas element.
      if (previous && previous.type !== device.type) {
        const canvas = document.createElement('canvas');
        canvas.style.cssText = this.canvas.style.cssText;
        this.canvas.replaceWith(canvas);
        this.canvas = canvas;
      }
      this.notice?.remove();
      this.notice = null;
      this.canvas.hidden = false;
      this.overlay.hidden = false;
      this.surface = device.createSurface(this.canvas);
    }
    // The first device never arrived (it failed): build the marks for this one.
    if (!this.boxes) this.createMarks(device);
    this.boxes?.setDevice(device);
    this.sprites?.setDevice(device);
    this.surfaceMark?.setDevice(device);
    this.grid?.setDevice(device);
    this.wire?.setDevice(device);
    this.mesh?.setDevice(device);
    this.text?.setDevice(device);
    this.layout();
  }

  /** The engine could not create a GPU device (or a replacement after a loss): say so in the chart. */
  onDeviceFailed(error: Error): void {
    if (this.destroyed) return;
    if (!this.stateEl) {
      const el = document.createElement('div');
      el.className = 'rgl-state3d';
      el.setAttribute('role', 'status');
      Object.assign(el.style, {
        position: 'absolute',
        inset: '0',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '16px',
        textAlign: 'center',
        font: '13px/1.4 Inter, system-ui, sans-serif',
        opacity: '0.75',
        pointerEvents: 'none',
        zIndex: '4',
      });
      this.stateEl = el;
      this.root.append(el);
    }
    this.stateEl.textContent = `GPU rendering unavailable: ${error.message}`;
    this.stateEl.hidden = false;
    this.deviceFailed = true;
    this.settleReady();
  }

  /** The camera as the user left it: azimuth and elevation in degrees, distance in world units, fov in degrees. */
  get cameraState(): { azimuth: number; elevation: number; distance: number; fov: number } {
    const deg = (r: number) => (r * 180) / Math.PI;
    return { azimuth: deg(this.az), elevation: deg(this.el), distance: this.dist, fov: deg(this.fov) };
  }

  private applyCamera(initial: boolean): void {
    const c = this.options.camera ?? {};
    const rad = (deg: number) => (deg * Math.PI) / 180;
    const cur = this.pose();
    const fov = c.fov !== undefined ? rad(Math.max(0.5, Math.min(120, c.fov))) : DEFAULT_FOV;
    // Angles and distance left out keep where the user orbited / zoomed to; the rest fall back to their defaults.
    const to: Pose = {
      az: initial || c.azimuth !== undefined ? rad(c.azimuth ?? 35) : this.az,
      el: initial || c.elevation !== undefined ? rad(c.elevation ?? 24) : this.el,
      fov,
      frame: c.distance !== undefined ? c.distance * Math.tan(fov / 2) : initial ? DEFAULT_DIST * Math.tan(DEFAULT_FOV / 2) : cur.frame,
      depth: Math.max(0, Math.min(1, c.depth ?? 1)),
      flat: Math.max(0, Math.min(1, c.flat ?? 0)),
    };
    const axis = c.depthAxis ?? 'z';
    // The flat frame stays while a flat chart opens; it is dropped once neither end is flat.
    if (c.frame2d) this.frame2d = c.frame2d;
    else if (to.flat === 0 && cur.flat === 0) this.frame2d = null;
    const tr = c.transition;
    const duration = initial || !tr || prefersReducedMotion() ? 0 : ((typeof tr === 'object' ? tr.duration : undefined) ?? 1000);
    if (duration > 0) {
      // The shortest way round to the target azimuth.
      const from = { ...cur, az: to.az + Math.atan2(Math.sin(cur.az - to.az), Math.cos(cur.az - to.az)) };
      // A chart that is still flat opens along the axis it is flat on; the new axis applies once it is whole.
      const defer = cur.depth < 0.999 && axis !== this.depthAxis;
      if (!defer) this.depthAxis = axis;
      this.camTween = {
        from,
        to,
        start: performance.now(),
        duration,
        easing: EASING_ID[(typeof tr === 'object' ? tr.easing : undefined) ?? 'cubicInOut'],
        axis: defer ? axis : undefined,
      };
      this.vAz = 0;
      this.vEl = 0;
    } else {
      this.depthAxis = axis;
      this.camTween = null;
      this.setPose(to);
    }
    this.engine.invalidate(this);
  }

  private pose(): Pose {
    return { az: this.az, el: this.el, fov: this.fov, frame: this.dist * Math.tan(this.fov / 2), depth: this.depth, flat: this.flat };
  }

  private setPose(p: Pose): void {
    this.az = p.az;
    this.el = p.el;
    this.fov = p.fov;
    this.dist = p.frame / Math.tan(p.fov / 2);
    this.depth = p.depth;
    this.flat = p.flat;
  }

  /**
   * Resolves once the chart has drawn its data (after the GPU device and any lazily loaded layout
   * are ready), or when it cannot draw (destroyed, no GPU device, zero-size container), so callers
   * never wait forever.
   */
  ready(): Promise<void> {
    const settled = this.drawn || this.destroyed || this.deviceFailed || (this.laidOut && this.width <= 0);
    return settled ? Promise.resolve() : new Promise((resolve) => this.readyWaiters.push(resolve));
  }

  /** True while a camera transition (`camera.transition`) is running. */
  get cameraAnimating(): boolean {
    return !!this.camTween;
  }

  /** Elevation after a user step: kept in range, but a pose outside it (a flat top or front view) does not snap. */
  private stepElevation(d: number): number {
    return Math.max(Math.min(0.05, this.el), Math.min(Math.max(1.45, this.el), this.el + d));
  }

  /** Zoom limits for the current fov (a narrow fov sits further away). */
  private zoomTo(dist: number): void {
    const t = Math.tan(this.fov / 2);
    this.dist = Math.max(MIN_FRAME, Math.min(MAX_FRAME, dist * t)) / t;
    const tw = this.camTween;
    if (tw) tw.zoom = (this.dist * t) / lerpN(tw.from.frame, tw.to.frame, tw.e ?? 0);
  }

  /** The user takes over orbiting from a running camera transition. */
  private takeAngles(): void {
    if (this.camTween) this.camTween.userAngles = true;
  }

  /** View-projection for the given angles at the current fov, distance and depth. */
  private cameraMatrix(az: number, el: number): Mat4 {
    const d = this.dist;
    // Up follows the orbit, so a straight-down view (elevation 90°) stays well defined.
    const up: Vec3 = [-Math.sin(el) * Math.sin(az), Math.cos(el), -Math.sin(el) * Math.cos(az)];
    // A two-finger pan moves the orbit target across the view.
    const px = this.panX;
    const py = this.panY;
    const target: Vec3 = [Math.cos(az) * px + up[0] * py, SIZE_Y * 0.38 + up[1] * py, -Math.sin(az) * px + up[2] * py];
    const eye: Vec3 = [target[0] + d * Math.cos(el) * Math.sin(az), target[1] + d * Math.sin(el), target[2] + d * Math.cos(el) * Math.cos(az)];
    // Near / far hug the scene, so far-away near-orthographic cameras keep their depth precision.
    const proj = perspective(this.fov, this.width / Math.max(1, this.height), Math.max(0.05, d - 6), Math.max(50, d + 10));
    const s = Math.max(MIN_DEPTH, this.depth);
    const scale = new Float32Array([1, 0, 0, 0, 0, this.depthAxis === 'y' ? s : 1, 0, 0, 0, 0, this.depthAxis === 'z' ? s : 1, 0, 0, 0, 0, 1]);
    return multiply(proj, multiply(lookAt(eye, target, up), scale));
  }

  /**
   * Screen-space affine (applied after projection) that stretches the plot box over `frame2d`
   * in the canonical flat view, blended in by `flat`. Exact for a flat scene seen front-on / from above.
   */
  private fitMatrix(): Mat4 | null {
    const r = this.frame2d;
    if (!r || this.flat <= 0 || this.width <= 0 || this.height <= 0) return null;
    const top = this.depthAxis === 'y';
    const canon = this.cameraMatrix(0, top ? Math.PI / 2 : 0);
    const X = SIZE_X / 2;
    const a = project(canon, top ? [-X, 0, -SIZE_Z / 2] : [-X, 0, 0], this.width, this.height);
    const b = project(canon, top ? [X, 0, SIZE_Z / 2] : [X, SIZE_Y, 0], this.width, this.height);
    if (!a || !b || Math.abs(b.x - a.x) < 1e-6 || Math.abs(b.y - a.y) < 1e-6) return null;
    const ay = top ? r.y : r.y + r.height;
    const by = top ? r.y + r.height : r.y;
    const sx = r.width / (b.x - a.x);
    const ox = r.x - sx * a.x;
    const sy = (by - ay) / (b.y - a.y);
    const oy = ay - sy * a.y;
    // Pixel affine → clip space: x' = SX·x + OX·w, y' = SY·y + OY·w.
    const f = this.flat;
    const SX = lerpN(1, sx, f);
    const SY = lerpN(1, sy, f);
    const OX = lerpN(0, sx - 1 + (2 * ox) / this.width, f);
    const OY = lerpN(0, 1 - sy - (2 * oy) / this.height, f);
    return new Float32Array([SX, 0, 0, 0, 0, SY, 0, 0, 0, 0, 1, 0, OX, OY, 0, 1]);
  }

  private resize(): void {
    const r = this.root.getBoundingClientRect();
    this.width = r.width;
    this.height = r.height;
    this.dpr = window.devicePixelRatio || 1;
    this.engine.invalidate(this);
  }

  private transition(): TransitionOptions {
    const a = this.options.animation;
    if (a === false || prefersReducedMotion()) return { duration: 0, easing: 'linear', stagger: 0 };
    return { duration: 900, easing: 'cubicInOut', stagger: 0.35, ...(typeof a === 'object' ? a : {}) };
  }

  /* ------------------------------------------------------------ data → marks */

  private layout(): void {
    if (!this.device) return;
    const o = this.options;
    const now = performance.now();
    const tr = this.transition();
    const scheme = this.theme.scheme;
    const palette = resolvePalette(o.colors, scheme);
    this.items = [];
    this.groupCache = null;
    const fmt = getFormatter(o.locale);
    const fv = (v: number) => (o.valueFormatter ? o.valueFormatter(v) : fmt.number(v));
    this.frameMode = 'box';
    this.extraLabels = [];
    this.pickMode = undefined;
    /** Everything the pick pass may draw, for the id table. */
    let pickable: { seriesIndex: number; dataIndex: number }[][] = [];

    if (o.type === 'bar') {
      const rows = o.values;
      let max = 0;
      let min = 0;
      for (const r of rows) for (const v of r) {
        max = Math.max(max, v);
        min = Math.min(min, v);
      }
      this.xScale = createScale({ type: 'band', domain: o.x, range: [-SIZE_X / 2, SIZE_X / 2], paddingInner: 0, paddingOuter: 0 });
      this.zScale = createScale({ type: 'band', domain: o.z, range: [-SIZE_Z / 2, SIZE_Z / 2], paddingInner: 0, paddingOuter: 0 });
      this.yScale = createScale({ type: 'linear', domain: [min, max], range: [0, SIZE_Y], min: o.yAxis?.min, max: o.yAxis?.max });
      const bw = this.xScale.bandwidth();
      const bd = this.zScale.bandwidth();
      const frac = o.barSize ?? 0.62;
      const seq = getInterpolator(o.sequentialScheme ?? 'viridis')!;
      const items: MarkItem<BoxAttrs>[] = [];
      o.z.forEach((zc, zi) => {
        o.x.forEach((xc, xi) => {
          const v = rows[zi]?.[xi] ?? 0;
          const css =
            o.colorBy === 'x' ? palette[xi % palette.length] : o.colorBy === 'value' ? seq(max === min ? 0.5 : 0.15 + 0.85 * ((v - min) / (max - min))) : palette[zi % palette.length];
          const c = resolveColor(css, scheme);
          const x = this.xScale!.map(xc) + bw / 2;
          const z = this.zScale!.map(zc) + bd / 2;
          const y0 = this.yScale!.map(Math.min(0, v));
          const h = Math.abs(this.yScale!.map(v) - this.yScale!.map(0));
          const value: BoxAttrs = { x, z, y0, height: h, width: bw * frac, depth: bd * (o.barDepth ?? frac), color: c };
          items.push({ key: `${zc}|${xc}`, seriesIndex: zi, dataIndex: xi, value, enter: { ...value, height: 0 } });
          this.items.push({
            key: `${zc}|${xc}`,
            pos: [x, y0 + h, z],
            info: { seriesIndex: zi, dataIndex: xi, label: `${xc} · ${zc}`, color: rgbaToCss(c), rows: [{ label: o.yAxis?.label ?? 'Value', value: fv(v) }] },
          });
        });
      });
      pickable = [items];
      const barTr = this.first ? tr : { ...tr, stagger: 0.15 };
      if ((o.shape ?? 'box') === 'box') {
        this.boxes!.update(items, barTr, now);
        this.mesh!.update([], barTr, now);
      } else {
        // Shaped bars stagger by their position in the grid.
        items.forEach((it, i) => (it.delay = i / Math.max(1, items.length - 1)));
        this.mesh!.update(boxesToMeshes(items, o.shape!), barTr, now);
        this.boxes!.update([], barTr, now);
      }
      this.sprites!.update([], tr, now);
      this.surfaceMark!.update(new Float32Array(0), new Float32Array(0), new Float32Array(0), new Uint32Array(0), 0, now, false);
    } else if (o.type === 'scatter') {
      const all = o.series.flatMap((s) => s.data);
      const ext = (k: 'x' | 'y' | 'z') => [minOf(all.map((p) => p[k])), maxOf(all.map((p) => p[k]))];
      this.xScale = createScale({ type: 'linear', domain: ext('x'), range: [-SIZE_X / 2, SIZE_X / 2], min: o.xAxis?.min, max: o.xAxis?.max });
      this.yScale = createScale({ type: 'linear', domain: ext('y'), range: [0, SIZE_Y], min: o.yAxis?.min, max: o.yAxis?.max });
      this.zScale = createScale({ type: 'linear', domain: ext('z'), range: [-SIZE_Z / 2, SIZE_Z / 2], min: o.zAxis?.min, max: o.zAxis?.max });
      const items: MarkItem<SpriteAttrs>[] = [];
      o.series.forEach((s, si) => {
        const c = resolveColor(s.color ?? palette[si % palette.length], scheme);
        s.data.forEach((p, i) => {
          const pos: Vec3 = [this.xScale!.map(p.x), this.yScale!.map(p.y), this.zScale!.map(p.z)];
          const value: SpriteAttrs = { x: pos[0], y: pos[1], z: pos[2], size: p.size ?? s.size ?? 10, color: c };
          items.push({ key: `${s.id ?? si}|${i}`, seriesIndex: si, dataIndex: i, value, enter: { ...value, size: 0, y: 0 } });
          this.items.push({
            key: `${si}|${i}`,
            pos,
            info: {
              seriesIndex: si,
              dataIndex: i,
              label: p.label ?? s.label,
              color: rgbaToCss(c),
              rows: [
                { label: o.xAxis?.label ?? 'x', value: fv(p.x) },
                { label: o.yAxis?.label ?? 'y', value: fv(p.y) },
                { label: o.zAxis?.label ?? 'z', value: fv(p.z) },
              ],
            },
          });
        });
      });
      pickable = [items];
      this.sprites!.update(items, tr, now);
      this.boxes!.update([], tr, now);
      this.mesh!.update([], tr, now);
      this.surfaceMark!.update(new Float32Array(0), new Float32Array(0), new Float32Array(0), new Uint32Array(0), 0, now, false);
    } else if (o.type === 'surface') {
      const { xs, zs } = o;
      const val = (xi: number, zi: number) => (typeof o.values === 'function' ? o.values(xs[xi], zs[zi]) : (o.values[zi]?.[xi] ?? 0));
      const grid = new Float64Array(xs.length * zs.length);
      let min = Infinity;
      let max = -Infinity;
      for (let j = 0; j < zs.length; j++)
        for (let i = 0; i < xs.length; i++) {
          const v = val(i, j);
          grid[j * xs.length + i] = v;
          min = Math.min(min, v);
          max = Math.max(max, v);
        }
      this.xScale = createScale({ type: 'linear', domain: [minOf(xs), maxOf(xs)], range: [-SIZE_X / 2, SIZE_X / 2], domainLimit: 'strict' });
      this.zScale = createScale({ type: 'linear', domain: [minOf(zs), maxOf(zs)], range: [-SIZE_Z / 2, SIZE_Z / 2], domainLimit: 'strict' });
      this.yScale = createScale({ type: 'linear', domain: [min, max], range: [0, SIZE_Y], min: o.yAxis?.min, max: o.yAxis?.max });
      const seq = getInterpolator(o.sequentialScheme ?? 'viridis')!;
      const wx = new Float32Array(xs.map((x) => this.xScale!.map(x)));
      const wz = new Float32Array(zs.map((z) => this.zScale!.map(z)));
      const heights = new Float32Array(grid.length);
      const colors = new Uint32Array(grid.length);
      for (let k = 0; k < grid.length; k++) {
        heights[k] = this.yScale.map(grid[k]);
        const c = parseCss(seq(max === min ? 0.5 : (grid[k] - min) / (max - min)));
        colors[k] = packColor(c);
      }
      this.surfaceMark!.update(wx, wz, heights, colors, tr.duration, now, this.first && tr.duration > 0);
      // Hover targets: every other vertex is plenty for picking.
      const step = Math.max(1, Math.floor(Math.max(xs.length, zs.length) / 40));
      for (let j = 0; j < zs.length; j += step)
        for (let i = 0; i < xs.length; i += step) {
          const k = j * xs.length + i;
          this.items.push({
            key: `${i}|${j}`,
            pos: [wx[i], heights[k], wz[j]],
            info: {
              seriesIndex: 0,
              dataIndex: k,
              label: 'Surface',
              color: rgbaToCss(parseCss(seq(max === min ? 0.5 : (grid[k] - min) / (max - min)))),
              rows: [
                { label: o.xAxis?.label ?? 'x', value: fv(xs[i]) },
                { label: o.zAxis?.label ?? 'z', value: fv(zs[j]) },
                { label: o.yAxis?.label ?? 'value', value: fv(grid[k]) },
              ],
            },
          });
        }
      const segs: number[] = [];
      const cols: number[] = [];
      if (o.contours) {
        const levels = Array.isArray(o.contours) ? o.contours : Array.from({ length: o.contours }, (_, i) => min + ((max - min) * (i + 1)) / (o.contours as number + 1));
        const cc = toPacked(scheme === 'dark' ? '#ffffff' : '#111111', scheme, 0.55);
        const iso = contourSegments(wx, wz, heights, grid, levels);
        for (let i = 0; i < iso.length; i += 6) cols.push(cc);
        appendAll(segs, iso);
        if (o.floorContours) {
          const fl = contourSegments(wx, wz, heights, grid, levels, 0, true);
          const fc = toPacked(seq(0.55), scheme, 0.9);
          for (let i = 0; i < fl.length; i += 6) cols.push(fc);
          appendAll(segs, fl);
        }
      }
      if (o.wireframe) {
        const wc = toPacked(scheme === 'dark' ? '#ffffff' : '#000000', scheme, 0.18);
        const lift = 0.002;
        for (let j = 0; j < zs.length; j += step)
          for (let i = 0; i < xs.length - 1; i++) {
            segs.push(wx[i], heights[j * xs.length + i] + lift, wz[j], wx[i + 1], heights[j * xs.length + i + 1] + lift, wz[j]);
            cols.push(wc);
          }
        for (let i = 0; i < xs.length; i += step)
          for (let j = 0; j < zs.length - 1; j++) {
            segs.push(wx[i], heights[j * xs.length + i] + lift, wz[j], wx[i], heights[(j + 1) * xs.length + i] + lift, wz[j + 1]);
            cols.push(wc);
          }
      }
      this.wire!.set(segs, cols);
      this.boxes!.update([], tr, now);
      this.sprites!.update([], tr, now);
      this.mesh!.update([], tr, now);
    } else {
      if (!extraModule) {
        // `ready()` waits for the new scene, not the one still on screen.
        this.laidOut = false;
        this.drawn = false;
        extraLoading ??= import('./layouts3d').then((m) => (extraModule = m));
        extraLoading.then(() => !this.destroyed && this.layout());
        return;
      }
      const parts = extraModule.layoutExtra(o, { scheme, palette, fv, center: [0, SIZE_Y * 0.38, 0] });
      pickable = [parts.boxes ?? [], parts.sprites ?? [], parts.meshes ?? []];
      this.xScale = parts.scales?.x ?? null;
      this.yScale = parts.scales?.y ?? null;
      this.zScale = parts.scales?.z ?? null;
      this.boxes!.update(parts.boxes ?? [], tr, now);
      this.sprites!.update(parts.sprites ?? [], tr, now);
      this.mesh!.update(parts.meshes ?? [], tr, now);
      this.surfaceMark!.update(new Float32Array(0), new Float32Array(0), new Float32Array(0), new Uint32Array(0), 0, now, false);
      this.wire!.set(parts.lines?.segs ?? [], parts.lines?.colors ?? []);
      this.items = parts.items;
      this.extraLabels = parts.labels ?? [];
      this.frameMode = parts.frame;
      this.pickMode = parts.picking;
    }
    // Marks upload lazily (at their next draw), so the table is in place before any id is written.
    this.pickIds = new PickIds(pickable.flat());
    for (const m of [this.boxes, this.sprites, this.mesh]) if (m) m.pickIds = this.pickIds;
    this.itemIndex = null;
    this.lastPick = null;
    this.lastPickAt = null;
    this.lastGridSide = '';
    this.first = false;
    this.laidOut = true;
    const label = o.description ?? `3D ${TYPE_NAMES_3D[o.type] ?? o.type} chart`;
    this.root.setAttribute('aria-label', label);
    this.tableEl.setAttribute('aria-label', dataTableLabel(label));
    if (this.focusItem !== null && this.focusItem >= this.items.length) this.focusItem = null;
    this.scheduleA11y();
    this.engine.invalidate(this);
  }

  /** Grid walls on the far sides of the box, rebuilt when the camera crosses a quadrant. */
  private buildGrid(): void {
    const sx = Math.sin(this.az) >= 0 ? 1 : -1;
    const sz = Math.cos(this.az) >= 0 ? 1 : -1;
    const key = `${sx}${sz}${this.theme.scheme}`;
    if (key === this.lastGridSide || !this.grid) return;
    this.lastGridSide = key;
    if (this.frameMode === 'none') {
      this.grid.set([], []);
      if (this.text && (this.options.textMode ?? 'sdf') === 'sdf') {
        const dark = this.theme.scheme === 'dark';
        this.text.color = dark ? [0.86, 0.87, 0.9, 1] : [0.2, 0.21, 0.25, 1];
        this.text.set(this.extraLabels);
      }
      return;
    }
    const scheme = this.theme.scheme;
    const gc = toPacked(scheme === 'dark' ? '#ffffff' : '#000000', scheme, 0.1);
    const ec = toPacked(scheme === 'dark' ? '#ffffff' : '#000000', scheme, 0.28);
    const segs: number[] = [];
    const cols: number[] = [];
    const X = SIZE_X / 2;
    const Z = SIZE_Z / 2;
    const backX = -sx * X;
    const backZ = -sz * Z;
    const add = (a: number[], c: number) => {
      segs.push(...a);
      cols.push(c);
    };
    const xt = this.ticks(this.xScale, 6);
    const zt = this.ticks(this.zScale, 6);
    const yt = this.ticks(this.yScale, 5);
    // Floor grid.
    for (const t of xt) add([t.pos, 0, -Z, t.pos, 0, Z], gc);
    for (const t of zt) add([-X, 0, t.pos, X, 0, t.pos], gc);
    // Back walls.
    for (const t of yt) {
      add([-X, t.pos, backZ, X, t.pos, backZ], gc);
      add([backX, t.pos, -Z, backX, t.pos, Z], gc);
    }
    for (const t of xt) add([t.pos, 0, backZ, t.pos, SIZE_Y, backZ], gc);
    for (const t of zt) add([backX, 0, t.pos, backX, SIZE_Y, t.pos], gc);
    // Frame edges.
    add([-X, 0, -Z, X, 0, -Z], ec);
    add([-X, 0, Z, X, 0, Z], ec);
    add([-X, 0, -Z, -X, 0, Z], ec);
    add([X, 0, -Z, X, 0, Z], ec);
    add([backX, 0, backZ, backX, SIZE_Y, backZ], ec);
    this.grid.set(segs, cols);
    if (this.text && (this.options.textMode ?? 'sdf') === 'sdf') this.text.set([...this.sdfLabels(sx, sz), ...this.extraLabels]);
  }

  private sdfLabels(sx: number, sz: number): Label3D[] {
    const o = this.options;
    const X = SIZE_X / 2;
    const Z = SIZE_Z / 2;
    const labels: Label3D[] = [];
    for (const t of this.ticks(this.xScale, 6)) labels.push({ text: t.label, pos: [t.pos, 0, sz * Z * 1.12] });
    for (const t of this.ticks(this.zScale, 6)) labels.push({ text: t.label, pos: [sx * X * 1.12, 0, t.pos] });
    for (const t of this.ticks(this.yScale, 5)) labels.push({ text: t.label, pos: [-sx * X, t.pos, sz * Z * 1.06], align: 'right', dx: -6 });
    if (o.xAxis?.label) labels.push({ text: o.xAxis.label, pos: [0, 0, sz * Z * 1.32], size: 13 });
    if (o.zAxis?.label) labels.push({ text: o.zAxis.label, pos: [sx * X * 1.36, 0, 0], size: 13 });
    if (o.yAxis?.label) labels.push({ text: o.yAxis.label, pos: [-sx * X, SIZE_Y * 1.1, sz * Z], size: 13 });
    const dark = this.theme.scheme === 'dark';
    this.text!.color = dark ? [0.72, 0.73, 0.78, 1] : [0.33, 0.34, 0.38, 1];
    return labels;
  }

  private ticks(scale: ChartScale | null, count: number): { pos: number; label: string }[] {
    if (!scale) return [];
    const o = this.options;
    const fmt = getFormatter(o.locale);
    const half = scale.bandwidth() / 2;
    const vals = scale.type === 'band' ? scale.domain() : scale.ticks(count);
    const axisFmt = scale === this.xScale ? o.xAxis?.format : scale === this.zScale ? o.zAxis?.format : o.yAxis?.format;
    return vals.map((v) => ({ pos: scale.map(v) + half, label: axisFmt ? axisFmt(v as number) : typeof v === 'number' ? (Math.abs(v) >= 10000 ? fmt.number(v, 'shortNumber') : fmt.number(v)) : String(v) }));
  }

  /* ------------------------------------------------------------ rendering */

  renderFrame(now: number): boolean {
    if (!this.surface || this.width <= 0) {
      // A zero-size chart has nothing to draw; don't leave `ready()` waiting on it.
      if (this.laidOut && this.surface) this.settleReady();
      return false;
    }
    const dt = this.lastTick ? Math.min(0.05, (now - this.lastTick) / 1000) : 0;
    this.lastTick = now;
    const cam = this.options.camera ?? {};
    let moving = false;
    // An export redraws the current state: no camera steps, tween or highlight fade.
    const live = !this.exporting;
    const held = this.pointers.size > 0;
    if (live && !held) {
      if (Math.abs(this.vAz) > 1e-4 || Math.abs(this.vEl) > 1e-4) {
        this.az += this.vAz;
        this.el = this.stepElevation(this.vEl);
        this.vAz *= 0.9;
        this.vEl *= 0.9;
        moving = true;
      }
      if (cam.autoRotate && this.focusItem === null) {
        this.az += (((cam.autoRotateSpeed ?? 12) * Math.PI) / 180) * dt;
        moving = true;
      }
      if (this.azTarget !== null) {
        const d = this.azTarget - this.az;
        this.az += Math.abs(d) < 0.002 ? d : d * Math.min(1, dt * 7 || 0.2);
        if (Math.abs(d) < 0.002) this.azTarget = null;
        moving = true;
      }
    }
    const tw = this.camTween;
    if (tw && live) {
      const t = Math.max(0, Math.min(1, (now - tw.start) / tw.duration));
      const e = ease(t, tw.easing);
      tw.e = e;
      const f = tw.from;
      const g = tw.to;
      const fov = lerpN(f.fov, g.fov, e);
      // Keep what the user has taken over (orbit angles, zoom relative to the tweened frame) while the rest finishes.
      let frame = lerpN(f.frame, g.frame, e);
      if (tw.zoom !== undefined) frame = Math.max(MIN_FRAME, Math.min(MAX_FRAME, frame * tw.zoom));
      this.setPose({
        az: tw.userAngles ? this.az : lerpN(f.az, g.az, e),
        el: tw.userAngles ? this.el : lerpN(f.el, g.el, e),
        fov,
        frame,
        depth: lerpN(f.depth, g.depth, e),
        flat: lerpN(f.flat, g.flat, e),
      });
      if (t >= 1) {
        if (tw.axis) this.depthAxis = tw.axis;
        this.camTween = null;
      }
      moving = true;
    }
    const vp = this.cameraMatrix(this.az, this.el);
    const fit = this.fitMatrix();
    this.viewProj = fit ? multiply(fit, vp) : vp;
    this.buildGrid();
    // Grid and labels fade out towards the flat (2D-matching) look.
    const chrome = (1 - this.flat) * (1 - this.flat);
    if (this.grid) this.grid.opacity = chrome;

    // Highlight fade.
    if (live) this.fade += (this.fadeTarget - this.fade) * Math.min(1, dt * 14 || 1);
    const fading = Math.abs(this.fadeTarget - this.fade) > 0.01;
    const bg = this.theme.scheme === 'dark' ? [0.11, 0.11, 0.13, 1] : [0.97, 0.97, 0.98, 1];
    const frame: Frame3D = {
      now,
      width: this.width,
      height: this.height,
      dpr: this.dpr,
      highlight: this.hl ? [this.hl[0], this.hl[1], 1 - this.fade * 0.7, 1] : [-1, -1, 1, 0],
      viewProj: this.viewProj,
      // Fully ambient (unlit, flat colors) in the 2D-matching pose.
      light: [0.45, 0.85, 0.35, 0.42 + 0.58 * this.flat],
      fadeColor: bg as [number, number, number, number],
    };
    const pw = Math.round(this.width * this.dpr);
    const ph = Math.round(this.height * this.dpr);
    this.surface.resize(pw, ph);
    const pass = this.surface.beginFrame({ clearColor: [0, 0, 0, 0] });
    pass.setViewport({ x: 0, y: 0, width: pw, height: ph });
    // Hidden grid lines would still write depth (and cut into a flattened scene).
    if (chrome > 0.01) this.grid?.draw(pass, frame);
    this.surfaceMark?.draw(pass, frame);
    this.mesh?.draw(pass, frame);
    this.wire?.draw(pass, frame);
    this.boxes?.draw(pass, frame);
    this.sprites?.draw(pass, frame);
    if ((this.options.textMode ?? 'sdf') === 'sdf' && this.text && chrome > 0.01) {
      const tc = this.text.color;
      this.text.color = [tc[0], tc[1], tc[2], chrome];
      this.text.draw(pass, frame);
    }
    pass.end();
    if (this.laidOut && !this.drawn) {
      this.drawn = true;
      this.settleReady();
    }
    this.drawLabels();
    // Exports show the chart only: no focus ring, and no pick pass at export resolution.
    if (!this.exporting) {
      this.drawFocus();
      this.runPick(frame);
    }

    return moving || fading || held || !!this.boxes?.isAnimating(now) || !!this.sprites?.isAnimating(now) || !!this.surfaceMark?.isAnimating(now) || !!this.mesh?.isAnimating(now);
  }

  /**
   * GPU picking: render ids offscreen and read the pixel under the pointer. At most one pick per frame
   * (the latest pointer position wins), none while a pick is in flight, and hover picks wait while the
   * user orbits or the view glides after a fling. The pass is scissored to the one pixel it reads.
   */
  private runPick(frame: Frame3D): void {
    const p = this.pendingPick;
    if (!p || this.pickBusy || !this.device || this.unsupported) return;
    if (!p.click && (this.pointers.size > 0 || Math.abs(this.vAz) > 1e-4 || Math.abs(this.vEl) > 1e-4)) return;
    this.pendingPick = null;
    const pw = Math.round(this.width * this.dpr);
    const ph = Math.round(this.height * this.dpr);
    const x = Math.min(pw - 1, Math.max(0, Math.floor(p.x * this.dpr)));
    const y = Math.min(ph - 1, Math.max(0, Math.floor(p.y * this.dpr)));
    this.pickTarget ??= this.device.createRenderTarget(pw, ph);
    this.pickTarget.resize(pw, ph);
    const pass = this.pickTarget.beginPass({ clearColor: [0, 0, 0, 0] });
    pass.setViewport({ x: 0, y: 0, width: pw, height: ph });
    pass.setScissor({ x, y, width: 1, height: 1 });
    this.boxes?.drawPick(pass, frame);
    this.sprites?.drawPick(pass, frame);
    this.mesh?.drawPick(pass, frame);
    pass.setScissor(null);
    pass.end();
    this.pickBusy = true;
    const ids = this.pickIds;
    const viewProj = this.viewProj;
    this.pickTarget
      .readPixel(x, y)
      .then((px) => {
        this.pickBusy = false;
        // A relayout since the pass renumbered the items: the id means nothing now.
        if (this.destroyed || ids !== this.pickIds) return;
        const ref = ids.decode(PickIds.fromPixel(px));
        let item: Item3D | null = null;
        const idx = ref ? this.itemAt(ref.seriesIndex, ref.dataIndex) : -1;
        if (idx >= 0) {
          const it = this.items[idx];
          const s = project(this.viewProj, it.pos, this.width, this.height);
          if (s) item = { ...it.info, anchor: { x: s.x, y: s.y } };
        }
        this.lastPick = item;
        this.lastPickAt = { x: p.x, y: p.y, viewProj };
        this.applyHover(item);
        if (p.click && item) this.options.onItemClick?.(item);
        if (this.pendingPick) this.engine.invalidate(this);
      })
      .catch(() => {
        this.pickBusy = false;
      });
  }

  /** Position in `items` of (seriesIndex, dataIndex), or -1. */
  private itemAt(seriesIndex: number, dataIndex: number): number {
    if (!this.itemIndex) {
      const index = new Map<number, number>();
      this.items.forEach((it, i) => {
        const k = it.info.seriesIndex * 4294967296 + it.info.dataIndex;
        if (!index.has(k)) index.set(k, i);
      });
      this.itemIndex = index;
    }
    return this.itemIndex.get(seriesIndex * 4294967296 + dataIndex) ?? -1;
  }

  private applyHover(item: Item3D | null): void {
    const next: [number, number] | null = item ? [item.seriesIndex, this.options.type === 'surface' ? -1 : (item.hlIndex ?? item.dataIndex)] : null;
    if (next?.[0] !== this.hl?.[0] || next?.[1] !== this.hl?.[1]) {
      this.hl = next;
      this.fadeTarget = next && this.options.type !== 'surface' ? 1 : 0;
      if (next) this.fade = Math.max(this.fade, 0.001);
    }
    this.showTooltip(item);
    this.engine.invalidate(this);
  }

  private drawLabels(): void {
    const o = this.options;
    const g = this.overlay.getContext('2d')!;
    const pw = Math.round(this.width * this.dpr);
    const ph = Math.round(this.height * this.dpr);
    if (this.overlay.width !== pw || this.overlay.height !== ph) {
      this.overlay.width = pw;
      this.overlay.height = ph;
    }
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, pw, ph);
    g.globalAlpha = 1;
    if ((o.textMode ?? 'sdf') === 'sdf') return;
    g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    // Labels fade out towards the flat (2D-matching) look.
    g.globalAlpha = (1 - this.flat) * (1 - this.flat);
    g.font = `11px ${this.theme.fontFamily}`;
    g.fillStyle = this.theme.mutedTextColor;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    const sx = Math.sin(this.az) >= 0 ? 1 : -1;
    const sz = Math.cos(this.az) >= 0 ? 1 : -1;
    const X = SIZE_X / 2;
    const Z = SIZE_Z / 2;
    const put = (p: Vec3, text: string, dx = 0, dy = 0) => {
      const s = project(this.viewProj, p, this.width, this.height);
      if (s) g.fillText(text, s.x + dx, s.y + dy);
    };
    // Front edges get the labels.
    for (const t of this.ticks(this.xScale, 6)) put([t.pos, 0, sz * Z * 1.12], t.label);
    for (const t of this.ticks(this.zScale, 6)) put([sx * X * 1.12, 0, t.pos], t.label);
    for (const t of this.ticks(this.yScale, 5)) put([-sx * X, t.pos, sz * Z * 1.06], t.label, sx > 0 ? -12 : 12);
    g.font = `600 12px ${this.theme.fontFamily}`;
    g.fillStyle = this.theme.textColor;
    if (o.xAxis?.label) put([0, 0, sz * Z * 1.32], o.xAxis.label);
    if (o.zAxis?.label) put([sx * X * 1.36, 0, 0], o.zAxis.label);
    if (o.yAxis?.label) put([-sx * X, SIZE_Y * 1.1, sz * Z], o.yAxis.label);
    g.globalAlpha = 1;
  }

  /* ------------------------------------------------------------ interaction */

  private hit(px: number, py: number): Item3D | null {
    let best: Item3D | null = null;
    let bestD = 28;
    let bestDepth = Infinity;
    for (const it of this.items) {
      const s = project(this.viewProj, it.pos, this.width, this.height);
      if (!s) continue;
      const d = Math.hypot(s.x - px, s.y - py);
      if (d < bestD - 2 || (Math.abs(d - bestD) <= 2 && s.depth < bestDepth)) {
        bestD = d;
        bestDepth = s.depth;
        best = { ...it.info, anchor: { x: s.x, y: s.y } };
      }
    }
    return best;
  }

  private showTooltip(item: Item3D | null): void {
    const t = this.tooltip;
    if (!item) {
      t.style.opacity = '0';
      return;
    }
    const th = this.theme;
    Object.assign(t.style, { background: th.tooltipBackground, color: th.tooltipText, border: `1px solid ${th.tooltipBorder}`, opacity: '1' });
    const html = `<div class="rgl3d-tip-head"><span class="rgl3d-tip-swatch" data-rgl-bg="${escapeHtml(item.color)}"></span>${escapeHtml(item.label)}</div>${item.rows
      .map((r) => `<div class="rgl3d-tip-row"><span>${escapeHtml(r.label)}</span><b>${escapeHtml(r.value)}</b></div>`)
      .join('')}`;
    // The focused item's tooltip is placed every frame: rewriting and measuring it each time forces a layout.
    if (html !== this.tipHtml || !this.tipW) {
      t.innerHTML = html;
      applyDataStyles(t);
      this.tipHtml = html;
      this.tipW = t.offsetWidth;
      this.tipH = t.offsetHeight;
    }
    const w = this.tipW;
    const h = this.tipH;
    let x = item.anchor.x + 14;
    let y = item.anchor.y - h / 2;
    if (x + w > this.width) x = item.anchor.x - w - 14;
    y = Math.max(4, Math.min(this.height - h - 4, y));
    const transform = `translate(${x}px, ${y}px)`;
    if (transform !== this.tipTransform) {
      t.style.transform = transform;
      this.tipTransform = transform;
    }
  }

  /** Finger distance and midpoint of the first two pointers. */
  private pinchState(): { d: number; mx: number; my: number } | null {
    const it = this.pointers.values();
    const a = it.next().value;
    const b = it.next().value;
    if (!a || !b) return null;
    return { d: Math.hypot(b.x - a.x, b.y - a.y), mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 };
  }

  /** Moves the orbit target with the fingers (screen px → world units at the target's depth). */
  private panBy(dx: number, dy: number): void {
    const k = (2 * this.dist * Math.tan(this.fov / 2)) / Math.max(1, this.height);
    const lim = SIZE_X;
    this.panX = Math.max(-lim, Math.min(lim, this.panX - dx * k));
    this.panY = Math.max(-lim, Math.min(lim, this.panY + dy * k));
  }

  private gpuPicking(): boolean {
    return this.options.type !== 'surface' && !!this.device && (this.pickMode ?? this.options.picking ?? 'gpu') === 'gpu';
  }

  /** True when focus is on the chart or inside it (shadow roots included). */
  private hasFocus(): boolean {
    const root = this.root.getRootNode() as Document | ShadowRoot;
    const active = root.activeElement ?? this.root.ownerDocument.activeElement;
    return !!active && this.root.contains(active);
  }

  private onWheel(e: WheelEvent): void {
    const mode = this.options.wheelZoom ?? 'focus';
    if (mode === false) return;
    // Ctrl / ⌘ + wheel is also what a trackpad pinch sends.
    const modifier = e.ctrlKey || e.metaKey;
    if (mode !== 'always' && !modifier && !this.hasFocus()) {
      // Let the page scroll; explain how to zoom.
      this.showWheelHint();
      return;
    }
    const before = this.dist;
    const px = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? Math.max(1, this.height) : 1);
    this.zoomTo(this.dist * Math.exp(px * 0.001));
    // Ctrl / ⌘ + wheel is always taken (the browser would zoom the page); a plain wheel at a zoom limit scrolls the page.
    if (this.dist === before && !modifier) return;
    e.preventDefault();
    this.hideWheelHint();
    this.engine.invalidate(this);
  }

  /** Small auto-hiding "Ctrl + scroll" hint; shown at most once per hover (and every few seconds). */
  private showWheelHint(): void {
    const now = performance.now();
    if (this.wheelHintShown && now - this.wheelHintShown < 4000) return;
    this.wheelHintShown = now;
    if (!this.wheelHint) {
      const h = document.createElement('div');
      h.className = 'rgl-wheel-hint';
      h.setAttribute('aria-hidden', 'true');
      Object.assign(h.style, {
        position: 'absolute',
        left: '50%',
        bottom: '12px',
        transform: 'translateX(-50%)',
        padding: '6px 10px',
        borderRadius: '6px',
        font: '12px/1.3 Inter, system-ui, sans-serif',
        background: 'var(--rgl-tooltip-bg)',
        color: 'var(--rgl-tooltip-text)',
        border: '1px solid var(--rgl-tooltip-border)',
        boxShadow: '0 4px 16px rgba(0,0,0,.16)',
        pointerEvents: 'none',
        whiteSpace: 'nowrap',
        zIndex: '6',
        opacity: '0',
        transition: 'opacity .15s',
      });
      h.textContent = 'Hold Ctrl (⌘ on Mac) and scroll to zoom';
      this.root.append(h);
      this.wheelHint = h;
    }
    this.wheelHint.hidden = false;
    this.wheelHint.style.opacity = '1';
    if (this.wheelHintTimer) clearTimeout(this.wheelHintTimer);
    this.wheelHintTimer = setTimeout(() => this.hideWheelHint(), 1600);
  }

  private hideWheelHint(): void {
    if (this.wheelHintTimer) clearTimeout(this.wheelHintTimer);
    this.wheelHintTimer = null;
    if (this.wheelHint) this.wheelHint.style.opacity = '0';
  }

  private bind(): void {
    const el = this.root;
    el.addEventListener('pointerdown', (e) => {
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      try {
        el.setPointerCapture(e.pointerId);
      } catch {
        /* synthetic or already released pointer */
      }
      if (this.pointers.size === 1) {
        // A new gesture: grabbing stops any glide.
        this.downAt = { x: e.clientX, y: e.clientY };
        this.travel = 0;
        this.suppressClick = false;
      } else {
        // Second finger: pinch / pan from here; the gesture is no longer a click.
        this.suppressClick = true;
        this.pinch = this.pinchState();
      }
      this.vAz = 0;
      this.vEl = 0;
      this.takeAngles();
      el.style.cursor = 'grabbing';
      // No hover picks while held (a click checks that its pick was made with the current camera).
      this.pendingPick = null;
      this.showTooltip(null);
      this.engine.invalidate(this);
    });
    el.addEventListener('pointermove', (e) => {
      const p = this.pointers.get(e.pointerId);
      if (p) {
        const dx = e.clientX - p.x;
        const dy = e.clientY - p.y;
        p.x = e.clientX;
        p.y = e.clientY;
        if (this.pointers.size === 1) {
          if (this.downAt) this.travel = Math.max(this.travel, Math.hypot(e.clientX - this.downAt.x, e.clientY - this.downAt.y));
          this.vAz = -dx * 0.008;
          this.vEl = dy * 0.006;
          this.az += this.vAz;
          this.el = this.stepElevation(this.vEl);
          this.lastMoveT = performance.now();
        } else {
          const next = this.pinchState();
          const prev = this.pinch;
          if (prev && next) {
            if (prev.d > 0 && next.d > 0) this.zoomTo((this.dist * prev.d) / next.d);
            this.panBy(next.mx - prev.mx, next.my - prev.my);
          }
          this.pinch = next;
        }
        this.engine.invalidate(this);
        return;
      }
      // Hover only while nothing is held.
      if (this.pointers.size) return;
      const r = el.getBoundingClientRect();
      const px = e.clientX - r.left;
      const py = e.clientY - r.top;
      if (this.gpuPicking()) {
        // Coalesced: the next frame picks at the latest position.
        this.pendingPick = { x: px, y: py };
        this.engine.invalidate(this);
        return;
      }
      this.applyHover(this.hit(px, py));
    });
    const end = (e: PointerEvent) => {
      if (!this.pointers.delete(e.pointerId)) return;
      if (e.type !== 'pointerup') {
        // Cancelled (the browser took the gesture over) or capture lost: no click, no glide.
        this.suppressClick = true;
        this.vAz = 0;
        this.vEl = 0;
      }
      if (this.travel > 4) this.suppressClick = true;
      if (this.pointers.size === 1) {
        // Back to one finger: it keeps orbiting from where it is (its last position is stored), without a jump or fling.
        this.pinch = null;
        this.vAz = 0;
        this.vEl = 0;
      } else if (this.pointers.size > 1) {
        this.pinch = this.pinchState();
      } else {
        this.pinch = null;
        this.downAt = null;
        // Held still before letting go: no glide.
        if (performance.now() - this.lastMoveT > 100) {
          this.vAz = 0;
          this.vEl = 0;
        }
        el.style.cursor = 'grab';
      }
      this.engine.invalidate(this);
    };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
    el.addEventListener('lostpointercapture', end);
    el.addEventListener('pointerleave', () => {
      this.wheelHintShown = 0;
      if (this.pointers.size) return;
      this.pendingPick = null;
      this.hl = null;
      this.fadeTarget = 0;
      this.showTooltip(null);
      this.engine.invalidate(this);
    });
    el.addEventListener('click', (e) => {
      // A click that ends an orbit or pinch (> 4 px) is not a click on an item.
      const dragged = this.suppressClick || this.travel > 4;
      this.suppressClick = false;
      this.travel = 0;
      if (dragged || !this.options.onItemClick) return;
      const r = el.getBoundingClientRect();
      const px = e.clientX - r.left;
      const py = e.clientY - r.top;
      if (!this.gpuPicking()) {
        const item = this.hit(px, py);
        if (item) this.options.onItemClick(item);
        return;
      }
      // The hover pick still describes this spot when it was made here with the same camera; otherwise pick afresh.
      const last = this.lastPickAt;
      if (last && Math.hypot(last.x - px, last.y - py) <= 1 && sameMatrix(last.viewProj, this.viewProj)) {
        if (this.lastPick) this.options.onItemClick(this.lastPick);
        return;
      }
      this.pendingPick = { x: px, y: py, click: true };
      this.engine.invalidate(this);
    });
    el.addEventListener('wheel', (e) => this.onWheel(e), { passive: false });
    el.addEventListener('keydown', (e) => this.handleKey(e));
    el.addEventListener('blur', () => {
      if (this.focusItem === null) return;
      this.focusItem = null;
      this.hl = null;
      this.fadeTarget = 0;
      this.showTooltip(null);
      this.engine.invalidate(this);
    });
  }

  /* ------------------------------------------------------------ accessibility */

  private applyColors(): void {
    const t = this.theme;
    const st = this.root.style;
    st.setProperty('--rgl-focus', t.focusRing);
    st.setProperty('--rgl-tooltip-bg', t.tooltipBackground);
    st.setProperty('--rgl-tooltip-text', t.tooltipText);
    st.setProperty('--rgl-tooltip-border', t.tooltipBorder);
    st.fontFamily = t.fontFamily;
    st.color = t.textColor;
    if (this.options.keyboardNavigation !== false) this.root.setAttribute('aria-keyshortcuts', `ArrowLeft ArrowRight ArrowUp ArrowDown Shift+ArrowLeft Shift+ArrowRight Shift+ArrowUp Shift+ArrowDown = - Home End PageUp PageDown Enter Escape T ?${this.options.sonification ? ' S' : ''}`);
    else this.root.removeAttribute('aria-keyshortcuts');
  }

  /**
   * Series (by `seriesIndex`, in drawing order) and the item positions in each, with each item's
   * group and position in it. Cached until the next layout (keys would otherwise scan every item).
   */
  private groups(): { lists: number[][]; group: Int32Array; pos: Int32Array } {
    if (this.groupCache) return this.groupCache;
    const by = new Map<number, number[]>();
    this.items.forEach((it, i) => {
      const k = it.info.seriesIndex;
      if (!by.has(k)) by.set(k, []);
      by.get(k)!.push(i);
    });
    const lists = [...by.values()];
    const group = new Int32Array(this.items.length);
    const pos = new Int32Array(this.items.length);
    lists.forEach((l, g) =>
      l.forEach((idx, r) => {
        group[idx] = g;
        pos[idx] = r;
      }),
    );
    return (this.groupCache = { lists, group, pos });
  }

  /** The sentence announced for an item: "{label}: {row} {value}, ...". */
  describeItem(item: Omit<Item3D, 'anchor'>): string {
    const text = `${item.label}: ${item.rows.map((r) => `${r.label} ${r.value}`).join(', ')}`;
    return this.options.describeItem ? this.options.describeItem({ ...item, anchor: { x: 0, y: 0 } }, text) : text;
  }

  /** Announces text through the live region. */
  announce(text: string): void {
    this.liveRegion.textContent = this.liveRegion.textContent === text ? `${text}\u00a0` : text;
  }

  /** The generated description (type, size, extremes). */
  describe(): string {
    const label = this.root.getAttribute('aria-label') ?? '';
    const parts = [label.endsWith('.') ? label : `${label}.`];
    try {
      parts.push(summary3d(this.options, this.items.length, getFormatter(this.options.locale)));
    } catch {
      /* summaries are best effort */
    }
    if (this.options.keyboardNavigation !== false) parts.push('Use the arrow keys to explore items, Shift and the arrow keys to rotate, T for a data table and ? for all keyboard shortcuts.');
    return parts.filter(Boolean).join(' ');
  }

  private scheduleA11y(): void {
    if (this.a11yTimer) return;
    this.a11yTimer = setTimeout(() => {
      this.a11yTimer = null;
      if (this.destroyed) return;
      this.summaryEl.textContent = this.describe();
      if (this.tableVisible || this.items.length <= 2000) this.buildTable();
      else this.tableEl.textContent = 'Large data set: press T to build the data table.';
    }, 250);
  }

  private buildTable(): void {
    const cols: string[] = [];
    for (const it of this.items) for (const r of it.info.rows) if (!cols.includes(r.label)) cols.push(r.label);
    const table = document.createElement('table');
    const max = 500;
    table.createCaption().textContent = `${this.root.getAttribute('aria-label') ?? 'Chart'}: data${this.items.length > max ? ` (first ${max} of ${this.items.length} items)` : ''}`;
    const head = table.createTHead().insertRow();
    for (const c of ['Item', ...cols]) {
      const th = document.createElement('th');
      th.scope = 'col';
      th.textContent = c;
      head.append(th);
    }
    const body = table.createTBody();
    for (const it of this.items.slice(0, max)) {
      const tr = body.insertRow();
      const th = document.createElement('th');
      th.scope = 'row';
      th.textContent = it.info.label;
      tr.append(th);
      for (const c of cols) tr.insertCell().textContent = it.info.rows.find((r) => r.label === c)?.value ?? '';
    }
    this.tableEl.replaceChildren(table);
    const describedBy = this.items.length <= 30 ? `${this.summaryEl.id} ${this.tableEl.id}` : this.summaryEl.id;
    this.root.setAttribute('aria-describedby', describedBy);
  }

  /** Whether the data table is shown on screen (it is always available to screen readers). */
  get dataTableVisible(): boolean {
    return this.tableVisible;
  }

  /** Shows or hides the data table over the chart (T key, or the "Data table" button). */
  toggleDataTable(show = !this.tableVisible): void {
    this.tableVisible = show;
    if (show) {
      this.buildTable();
      this.helpEl.hidden = true;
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
      ['Shift + arrows', 'Rotate the camera'],
      ['+ / −', 'Zoom in / out'],
      ['Home / End', 'First / last item'],
      ['Page Up / Page Down', 'Jump a tenth of the items'],
      ['Enter', 'Activate the item'],
      ['Esc', 'Leave item navigation, close panels'],
      ['T', 'Show / hide the data table'],
      ...(this.options.sonification ? ([['S', 'Play the series as tones (again to stop)']] as [string, string][]) : []),
      ['?', 'Show / hide these shortcuts'],
    ];
  }

  private toggleHelp(): void {
    const show = this.helpEl.hidden;
    this.helpEl.hidden = !show;
    if (!show) return;
    if (this.tableVisible) this.toggleDataTable(false);
    const h = document.createElement('div');
    h.className = 'rgl-panel-title';
    h.textContent = 'Keyboard shortcuts';
    const dl = document.createElement('dl');
    for (const [k, a] of this.keyboardShortcuts) {
      const dt = document.createElement('dt');
      dt.textContent = k;
      const dd = document.createElement('dd');
      dd.textContent = a;
      dl.append(dt, dd);
    }
    this.helpEl.replaceChildren(h, dl);
    this.announce(`Keyboard shortcuts. ${this.keyboardShortcuts.map(([k, a]) => `${k.replace('← / →', 'Left and right arrows').replace('↑ / ↓', 'Up and down arrows').replace('?', 'Question mark')}: ${a}.`).join(' ')}`);
  }

  private handleKey(e: KeyboardEvent): void {
    if (this.options.keyboardNavigation === false || e.altKey) return;
    const key = e.key;
    const onRoot = e.target === this.root;
    const plain = !e.ctrlKey && !e.metaKey;
    if ((key === 't' || key === 'T') && plain) {
      e.preventDefault();
      this.toggleDataTable();
      if (!this.tableVisible && !onRoot) this.root.focus();
      return;
    }
    if (key === '?') {
      e.preventDefault();
      this.toggleHelp();
      return;
    }
    if (key === 'Escape' && (this.tableVisible || !this.helpEl.hidden)) {
      e.preventDefault();
      if (this.tableVisible) this.toggleDataTable(false);
      this.helpEl.hidden = true;
      if (!onRoot) this.root.focus();
      return;
    }
    if (!onRoot) return;
    // Camera: Shift + arrows rotate, + / - zoom.
    const step = 0.08;
    const cam: Record<string, () => void> = {
      ArrowLeft: () => (this.vAz = step),
      ArrowRight: () => (this.vAz = -step),
      ArrowUp: () => (this.vEl = step * 0.6),
      ArrowDown: () => (this.vEl = -step * 0.6),
    };
    if (e.shiftKey && cam[key]) {
      e.preventDefault();
      this.azTarget = null;
      this.takeAngles();
      cam[key]();
      this.engine.invalidate(this);
      return;
    }
    if (key === '+' || key === '=' || key === '-') {
      e.preventDefault();
      this.zoomTo(this.dist * (key === '-' ? 1.1 : 0.9));
      this.engine.invalidate(this);
      return;
    }
    const grouping = this.groups();
    const groups = grouping.lists;
    if (!groups.length) return;
    const cur = this.focusItem;
    let g = cur === null ? 0 : grouping.group[cur];
    let r = cur === null ? -1 : grouping.pos[cur];
    const n = () => groups[g].length;
    switch (key) {
      case 'ArrowRight':
        r = Math.min(n() - 1, r + 1);
        break;
      case 'ArrowLeft':
        r = Math.max(0, r - 1);
        break;
      case 'ArrowDown':
      case 'ArrowUp':
        g = (g + (key === 'ArrowDown' ? 1 : groups.length - 1)) % groups.length;
        r = Math.max(0, Math.min(n() - 1, r));
        break;
      case 'Home':
        if (e.ctrlKey || e.metaKey) g = 0;
        r = 0;
        break;
      case 'End':
        if (e.ctrlKey || e.metaKey) g = groups.length - 1;
        r = n() - 1;
        break;
      case 'PageDown':
        r = Math.min(n() - 1, r + Math.max(1, Math.round(n() / 10)));
        break;
      case 'PageUp':
        r = Math.max(0, r - Math.max(1, Math.round(n() / 10)));
        break;
      case 'Escape':
        // Nothing focused: let Escape reach the page (e.g. to close a dialog the chart sits in).
        if (cur === null) return;
        e.preventDefault();
        this.focusItem = null;
        this.hl = null;
        this.fadeTarget = 0;
        this.showTooltip(null);
        this.announce('Left item navigation.');
        this.engine.invalidate(this);
        return;
      case 'Enter':
      case ' ': {
        if (cur === null) return;
        e.preventDefault();
        const it = this.items[cur];
        const s = project(this.viewProj, it.pos, this.width, this.height);
        this.options.onItemClick?.({ ...it.info, anchor: { x: s?.x ?? 0, y: s?.y ?? 0 } });
        return;
      }
      case 's':
      case 'S':
        if (!this.options.sonification || !plain) return;
        e.preventDefault();
        this.sonify(groups[g]);
        return;
      default:
        return;
    }
    e.preventDefault();
    r = Math.max(0, Math.min(n() - 1, r));
    const idx = groups[g][r];
    const prevGroup = cur === null ? -1 : grouping.group[cur];
    this.focusItem = idx;
    const it = this.items[idx];
    // Turn the camera so the item faces the viewer (not with reduced motion).
    if (!prefersReducedMotion() && this.options.animation !== false) {
      const radius = Math.hypot(it.pos[0], it.pos[2]);
      if (radius > 0.15) {
        const want = Math.atan2(it.pos[0], it.pos[2]);
        let d = want - this.az;
        d = Math.atan2(Math.sin(d), Math.cos(d));
        if (Math.abs(d) > 1.05) this.azTarget = this.az + d - Math.sign(d) * 0.7;
      }
    }
    const next: [number, number] = [it.info.seriesIndex, this.options.type === 'surface' ? -1 : (it.info.hlIndex ?? it.info.dataIndex)];
    this.hl = next;
    this.fadeTarget = this.options.type !== 'surface' ? 1 : 0;
    this.fade = Math.max(this.fade, 0.001);
    const seriesNote = groups.length > 1 && prevGroup !== g ? ` Series ${g + 1} of ${groups.length}.` : '';
    this.announce(`${this.describeItem(it.info)}. ${r + 1} of ${n()}.${seriesNote}`);
    this.engine.invalidate(this);
  }

  /** Focus ring and tooltip on the keyboard-focused item (projected every frame, the camera may move). */
  private drawFocus(): void {
    if (this.focusItem === null || (this.root.getRootNode() as Document | ShadowRoot).activeElement !== this.root) return;
    const it = this.items[this.focusItem];
    if (!it) return;
    const s = project(this.viewProj, it.pos, this.width, this.height);
    if (!s) return;
    const g = this.overlay.getContext('2d')!;
    g.save();
    g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    g.strokeStyle = this.theme.focusRing;
    g.lineWidth = 2;
    g.beginPath();
    g.arc(s.x, s.y, 9, 0, Math.PI * 2);
    g.stroke();
    g.restore();
    this.showTooltip({ ...it.info, anchor: { x: s.x, y: s.y } });
  }

  /** Plays the items of a series as tones (pitch from the first numeric row). */
  private sonify(list: number[]): void {
    if (this.sound) {
      this.sound.stop();
      this.announce('Sound stopped.');
      return;
    }
    const AC = (globalThis as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext }).AudioContext ?? (globalThis as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return this.announce('Sound is not available in this browser.');
    const num = (t: string) => Number(t.replace(/[^0-9.eE+-]/g, ''));
    const take = Math.min(list.length, 64);
    const vals: number[] = [];
    for (let k = 0; k < take; k++) {
      const it = this.items[list[Math.floor((k * list.length) / take)]];
      const row = it.info.rows.find((r) => /value|count|magnitude/i.test(r.label)) ?? it.info.rows[it.info.rows.length - 1];
      const v = row ? num(row.value) : NaN;
      if (Number.isFinite(v)) vals.push(v);
    }
    if (!vals.length) return this.announce('Nothing to play.');
    const lo = Math.min(...vals);
    const hi = Math.max(...vals);
    const ctx = new AC();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.connect(gain).connect(ctx.destination);
    const step = Math.max(0.09, Math.min(0.2, 6 / vals.length));
    const t0 = ctx.currentTime + 0.05;
    gain.gain.setValueAtTime(0.0001, t0);
    vals.forEach((v, i) => {
      const t = t0 + i * step;
      osc.frequency.setValueAtTime(220 * Math.pow(4, hi > lo ? (v - lo) / (hi - lo) : 0.5), t);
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
    this.announce(`Playing ${vals.length} tones. Press S to stop.`);
  }
}

const TYPE_NAMES_3D: Record<string, string> = { stackedBar: 'stacked bar', vectorField: 'vector field' };

/** One-paragraph summary of a 3D chart from its options. */
function summary3d(o: Chart3DOptions, count: number, f: ReturnType<typeof getFormatter>): string {
  const fv = (v: number) => (o.valueFormatter ? o.valueFormatter(v) : f.number(v));
  const extremes = (entries: { name: string; v: number }[]) => {
    if (!entries.length) return '';
    const hi = entries.reduce((a, e) => (e.v > a.v ? e : a));
    const lo = entries.reduce((a, e) => (e.v < a.v ? e : a));
    return ` Highest ${hi.name} (${fv(hi.v)}), lowest ${lo.name} (${fv(lo.v)}).`;
  };
  const share = (data: { label: string; value: number }[], noun: string) => {
    const total = data.reduce((a, d) => a + d.value, 0);
    const top = data.reduce((a, d) => (d.value > a.value ? d : a), data[0]);
    return top ? `${data.length} ${noun}s, total ${fv(total)}. Largest: ${top.label}, ${Math.round((top.value / (total || 1)) * 100)}%.` : '';
  };
  switch (o.type) {
    case 'bar':
      return `${o.z.length} rows (${o.z.join(', ')}) by ${o.x.length} columns.${extremes(o.z.flatMap((z, zi) => o.x.map((x, xi) => ({ name: `${x}, ${z}`, v: o.values[zi]?.[xi] ?? 0 }))))}`;
    case 'scatter':
      return `${o.series.length} series: ${o.series.map((s) => `${s.label} (${s.data.length} points)`).join(', ')}.`;
    case 'surface': {
      const vals: number[] = [];
      for (let j = 0; j < o.zs.length; j++) for (let i = 0; i < o.xs.length; i++) vals.push(typeof o.values === 'function' ? o.values(o.xs[i], o.zs[j]) : (o.values[j]?.[i] ?? 0));
      return `A surface over ${o.xs.length} by ${o.zs.length} grid points, values from ${fv(minOf(vals))} to ${fv(maxOf(vals))}.`;
    }
    case 'pie':
      return share(o.data, 'slice');
    case 'funnel':
      return `${o.data.length} stages from ${o.data[0]?.label} (${fv(o.data[0]?.value ?? 0)}) to ${o.data[o.data.length - 1]?.label} (${fv(o.data[o.data.length - 1]?.value ?? 0)}).`;
    case 'ribbon':
      return `${o.series.length} series over ${o.x.length} steps.${extremes(o.series.flatMap((s) => s.data.map((v, i) => ({ name: `${s.label} at ${o.x[i]}`, v }))))}`;
    case 'stackedBar':
      return `${o.stacks.length} stacked layers (${o.stacks.map((s) => s.label).join(', ')}) over ${o.z.length} rows and ${o.x.length} columns.`;
    default:
      return `${count} items.`;
  }
}

function sameMatrix(a: Mat4, b: Mat4): boolean {
  for (let i = 0; i < 16; i++) if (a[i] !== b[i]) return false;
  return true;
}

/**
 * Copies every function in `next` onto the same path in `target` (nested objects and arrays too, e.g.
 * `xAxis.format`), so handlers stay current without a relayout. Functions that `next` no longer has are
 * removed, so an old handler stops firing. Data (typed arrays, large arrays) is not walked.
 * Returns true when any function changed.
 */
function syncFunctions(target: unknown, next: unknown, depth: number): boolean {
  if (depth > 8 || !target || !next || typeof target !== 'object' || typeof next !== 'object') return false;
  if (ArrayBuffer.isView(target) || ArrayBuffer.isView(next)) return false;
  if (Array.isArray(target) !== Array.isArray(next)) return false;
  if (Array.isArray(target) && (target.length > 2000 || target.length !== (next as unknown[]).length)) return false;
  const t = target as Record<string, unknown>;
  const n = next as Record<string, unknown>;
  let changed = false;
  for (const k of new Set([...Object.keys(t), ...Object.keys(n)])) {
    if (typeof t[k] === 'function' || typeof n[k] === 'function') {
      if (t[k] !== n[k]) changed = true;
      t[k] = n[k];
    } else if (t[k] !== n[k] && syncFunctions(t[k], n[k], depth + 1)) changed = true;
  }
  return changed;
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
}
