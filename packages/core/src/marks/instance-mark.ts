import type { GpuBuffer, GpuDevice, GpuPipeline, GpuUniforms, PipelineDescriptor, RenderPass } from '@rsc-gl/gpu';
import { EASING_ID, ease, localProgress, type TransitionOptions } from '../animation/easing';
import { morphSource, type MorphSlot, type MorphSource, type MorphStart } from './morph-source';
import { hlMatch, NO_HIGHLIGHT, nodesToString, type HighlightState, type SvgNode } from '../svg/nodes';
import { num } from '../svg/svg';
import { canPrepareGpu, isVectorDevice } from '../engine/vector';
import { composeView, IDENTITY_VIEW, type ViewTransform } from './shader-lib';

/** A single instance handed to a mark. `value` holds plain numeric attributes. */
export interface MarkItem<T> {
  /** Stable identity used to match items across updates (enter / update / exit). */
  key: string;
  seriesIndex: number;
  dataIndex: number;
  value: T;
  /** State an entering item animates from. Defaults to `value` (no motion). */
  enter?: T;
  /** State an exiting item animates to. Defaults to the current state with alpha 0. */
  exit?: T;
  /**
   * Position (0..1) in the stagger order. Defaults to the item's index.
   * Items that must move together (e.g. segments of one stack) share a value.
   */
  delay?: number;
}

export interface FrameState {
  /** Current time from performance.now(). */
  now: number;
  /** CSS pixel size of the surface. */
  width: number;
  height: number;
  dpr: number;
  /** (series, index, fadeAlpha, active) */
  highlight: [number, number, number, number];
  /** A one-off frame for an export (drawn at the end of running transitions): marks must not change their own state. */
  exporting?: boolean;
  /**
   * Zoom / pan view transform for marks positioned in data space (scale x, scale y, translate x, translate y,
   * in CSS px): the GPU moves the marks while a gesture runs, before the next layout. Identity when absent.
   */
  view?: ViewTransform;
}

/** The view transform a mark draws with: the frame's, after the mark's own `baseView` (if any). */
export function frameView(frame: FrameState, base: ViewTransform | null): ViewTransform {
  const v = frame.view ?? IDENTITY_VIEW;
  return base ? composeView(v, base) : v;
}

export interface AttributeSpec<T> {
  /** Number of 4-byte slots one instance occupies in the GPU buffer. */
  floatsPerInstance: number;
  /** Writes `from`, `to`, key, delay into `f32`/`u32` (views on the same buffer) at `offset`. */
  write(f32: Float32Array, u32: Uint32Array, offset: number, from: T, to: T, item: MarkItem<T>, delay: number): void;
  /** CPU interpolation, used to resume an interrupted transition from the on-screen state. */
  lerp(a: T, b: T, t: number): T;
  /** Returns a copy of `v` faded out (used as the default exit state). */
  faded(v: T): T;
  /**
   * Start state after loading: the item as the loader drew it, and optionally a state its path bends
   * through (see `morph-source.ts`). `context` comes from `morphContext` (e.g. the extent of each bar column).
   */
  fromRing?(v: T, source: MorphSource, seriesIndex: number, slot: MorphSlot, context: unknown): MorphStart<T>;
  /** Per-update context for `fromRing`, computed once over all items. */
  morphContext?(items: MarkItem<T>[], source: MorphSource): unknown;
  /** Center of an item (hand-off order of loaders that sweep across the plot). */
  center?(v: T): { x: number; y: number };
}

/** Above this many items a hand-off moves in straight lines (interpolated on the GPU) instead of curves. */
const MAX_CURVED = 5000;

interface LiveItem<T> {
  item: MarkItem<T>;
  from: T;
  to: T;
  /** Control state of a curved (quadratic) path from `from` to `to`. */
  via?: T;
  delay: number;
  exiting: boolean;
  /** Last vector node of a settled item, reused while nothing that shapes it changes. */
  svg?: { grow: number; fade: number; opacity: number; node: SvgNode | null };
}

/**
 * Generic instanced mark with keyed enter/update/exit transitions.
 *
 * Each instance stores both its start and end state on the GPU and the vertex
 * shader interpolates them using a single `anim.x` uniform, so a running
 * transition costs one uniform write per frame and no buffer uploads.
 */
export abstract class InstanceMark<T> {
  protected pipeline: GpuPipeline | null = null;
  private pickPipeline: GpuPipeline | null = null;
  private pickUniforms: GpuUniforms | null = null;
  protected uniforms: GpuUniforms | null = null;
  protected instanceBuffer: GpuBuffer | null = null;
  protected quadBuffer: GpuBuffer | null = null;
  private live: LiveItem<T>[] = [];
  private byKey = new Map<string, LiveItem<T>>();
  private start = 0;
  private transition: TransitionOptions = { duration: 0, easing: 'linear', stagger: 0 };
  private dirtyBuffer = true;
  private cpu = new ArrayBuffer(0);
  /** >= 0 when the mark was filled through {@link updateDirect} (no keyed transitions). */
  private directCount = -1;
  /** True while some item travels a curved path: states are then computed per frame on the CPU. */
  private curved = false;
  opacity = 1;
  /**
   * Transform from the pixel positions in the instance buffer to the current layout's pixels. Series that keep
   * their buffer across a zoom (the typed-array scatter) set it instead of re-uploading; null is identity.
   */
  baseView: ViewTransform | null = null;
  private static ids = 0;
  /** Prefix that keeps this mark's vector node keys apart from other marks'. */
  readonly markId = `m${++InstanceMark.ids}`;

  protected abstract attributes: AttributeSpec<T>;
  protected abstract pipelineDescriptor(): PipelineDescriptor;
  /** Writes mark-specific uniforms. */
  protected abstract setUniforms(uniforms: GpuUniforms, frame: FrameState): void;
  /** Vertices per instance (quad = 4 as triangle-strip). */
  protected vertexCount = 4;

  /** Per-vertex geometry bound to the 'quad' slot (override for 3D meshes). */
  protected geometry(): Float32Array {
    return new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]);
  }

  constructor(protected device: GpuDevice) {}

  get count(): number {
    return this.directCount >= 0 ? this.directCount : this.live.length;
  }

  /**
   * Fast path for very large datasets: writes instances straight into the GPU
   * buffer without creating per-item objects or keyed transitions. `write`
   * receives views and the float offset for instance `i`; it must write both
   * the from and to slots (typically with identical values).
   */
  updateDirect(
    count: number,
    write: (f32: Float32Array, u32: Uint32Array, offset: number, i: number) => void,
    transition: TransitionOptions = { duration: 0, easing: 'linear', stagger: 0 },
    now = 0,
  ): void {
    if (isVectorDevice(this.device)) {
      // D3 renderers: the series draws its typed arrays itself (see `svgNodes`); there is no GPU buffer to fill.
      this.live = [];
      this.byKey.clear();
      this.directCount = count;
      this.transition = transition;
      this.start = now;
      return;
    }
    this.ensureResources();
    const stride = this.attributes.floatsPerInstance;
    const bytes = count * stride * 4;
    if (this.cpu.byteLength < bytes) this.cpu = new ArrayBuffer(Math.ceil(bytes * 1.1));
    const f32 = new Float32Array(this.cpu, 0, count * stride);
    const u32 = new Uint32Array(this.cpu, 0, count * stride);
    for (let i = 0; i < count; i++) write(f32, u32, i * stride, i);
    if (bytes > 0) this.instanceBuffer!.write(f32);
    this.live = [];
    this.byKey.clear();
    this.directCount = count;
    this.dirtyBuffer = false;
    this.curved = false;
    // The writer stores both start and end states, so the GPU can still animate.
    this.transition = transition;
    this.start = now;
  }

  /** Items as currently targeted (excludes exiting items). */
  get items(): MarkItem<T>[] {
    return this.live.filter((l) => !l.exiting).map((l) => l.item);
  }

  /** Returns the current on-screen state of an item (for hit testing during animation). */
  currentState(key: string, now: number): T | undefined {
    const l = this.byKey.get(key);
    if (!l) return undefined;
    return this.stateAt(l, now);
  }

  /** On-screen state of a live item: straight interpolation, or a quadratic curve through `via`. */
  private stateAt(l: LiveItem<T>, now: number): T {
    const p = this.progress(now, l.delay);
    const lerp = this.attributes.lerp;
    if (!l.via) return lerp(l.from, l.to, p);
    return lerp(lerp(l.from, l.via, p), lerp(l.via, l.to, p), p);
  }

  private progress(now: number, delay: number): number {
    const d = this.transition.duration;
    if (d <= 0) return 1;
    const t = Math.min(1, Math.max(0, (now - this.start) / d));
    return ease(localProgress(t, delay, this.transition.stagger), EASING_ID[this.transition.easing]);
  }

  isAnimating(now: number): boolean {
    return this.transition.duration > 0 && now - this.start < this.transition.duration;
  }

  /** Current on-screen state of every item (vector export). */
  snapshot(now: number): { item: MarkItem<T>; state: T; exiting: boolean }[] {
    return this.live.map((l) => ({ item: l.item, state: this.stateAt(l, now), exiting: l.exiting }));
  }

  /** Vector shape of one item in state `s`; `grow` is the hover lift in px. Null skips the item. */
  protected svgShape(_s: T, _grow: number): Omit<SvgNode, 'key'> | null {
    return null;
  }

  /** Hover lift (px) of highlighted items, as the shader applies it. */
  protected hoverGrowPx(): number {
    return 0;
  }

  /**
   * Current on-screen state as vector nodes (one per item, keyed for data joins).
   * `hl` fades and lifts items the way the shaders do. `live` (the D3 renderer)
   * also drops items whose exit transition has finished, as a GPU draw would.
   */
  svgNodes(now: number, hl: HighlightState = NO_HIGHLIGHT, live = false): SvgNode[] {
    if (live) this.settle(now);
    const out: SvgNode[] = [];
    const lift = this.hoverGrowPx();
    for (const l of this.live) {
      const match = hlMatch(hl, l.item.seriesIndex, l.item.dataIndex);
      const grow = match ? lift : 0;
      const fade = hl[3] >= 0.5 && !match ? hl[2] : 1;
      const settled = this.progress(now, l.delay) >= 1;
      const c = l.svg;
      // Settled items keep their node (and so their element skips attribute writes) until the highlight or opacity changes it.
      if (settled && c && c.grow === grow && c.fade === fade && c.opacity === this.opacity) {
        if (c.node) out.push(c.node);
        continue;
      }
      const shape = this.svgShape(this.stateAt(l, now), grow);
      const node: SvgNode | null = shape ? { key: `${this.markId}:${l.item.key}`, ...shape } : null;
      if (node && fade < 1) node.attrs.opacity = num(fade);
      l.svg = settled ? { grow, fade, opacity: this.opacity, node } : undefined;
      if (node) out.push(node);
    }
    return out;
  }

  /** Vector export of the current state. */
  toSvg(now: number): string {
    return nodesToString(this.svgNodes(now));
  }

  /**
   * Sets the target items. Existing keys animate from their on-screen state,
   * new keys from `enter`, and removed keys to `exit`.
   */
  update(items: MarkItem<T>[], transition: TransitionOptions, now: number): void {
    this.directCount = -1;
    const next: LiveItem<T>[] = [];
    const nextByKey = new Map<string, LiveItem<T>>();
    const n = items.length;
    const ring = morphSource();
    const fromRing = ring && transition.duration > 0 ? this.attributes.fromRing : undefined;
    const morphCtx = fromRing && this.attributes.morphContext ? this.attributes.morphContext(items, ring!) : undefined;
    const slots = fromRing ? ring!.slots(items) : null;
    // Curved paths are computed on the CPU each frame; very large marks take the straight (GPU) path.
    const curve = n <= MAX_CURVED;
    for (let i = 0; i < n; i++) {
      const item = items[i];
      const prev = this.byKey.get(item.key);
      // After loading every item starts where the loader drew it (marks were hidden while loading).
      const start = fromRing ? fromRing(item.value, ring!, item.seriesIndex, slots![i], morphCtx) : null;
      const from = start ? start.from : prev ? this.stateAt(prev, now) : (item.enter ?? item.value);
      // The hand-off follows the loader's order (e.g. left to right, or clockwise on radial charts).
      const sweep = fromRing && this.attributes.center ? ring!.order(this.attributes.center(item.value)) : undefined;
      const l: LiveItem<T> = { item, from, to: item.value, via: curve ? start?.via : undefined, delay: sweep ?? item.delay ?? (n > 1 ? i / (n - 1) : 0), exiting: false };
      next.push(l);
      nextByKey.set(item.key, l);
    }
    if (transition.duration > 0) {
      for (const prev of this.live) {
        if (nextByKey.has(prev.item.key) || prev.exiting) continue;
        const cur = this.stateAt(prev, now);
        const l: LiveItem<T> = { item: prev.item, from: cur, to: prev.item.exit ?? this.attributes.faded(cur), delay: 0, exiting: true };
        next.push(l);
        nextByKey.set(prev.item.key, l);
      }
    }
    this.live = next;
    this.byKey = nextByKey;
    this.transition = transition;
    this.start = now;
    this.curved = transition.duration > 0 && next.some((l) => l.via);
    this.dirtyBuffer = true;
    // Request the (shared, cached) pipeline now: programs then compile while layout finishes.
    if (!this.pipeline && n > 0 && canPrepareGpu(this.device)) this.ensureResources();
  }

  private ensureResources(): void {
    if (this.pipeline) return;
    this.pipeline = this.device.createPipeline(this.pipelineDescriptor());
    this.uniforms = this.device.createUniforms(this.pipeline.descriptor.uniforms);
    this.quadBuffer = this.device.createBuffer({ usage: 'vertex', data: this.geometry() });
    this.instanceBuffer = this.device.createBuffer({ usage: 'vertex', byteLength: 1024 });
  }

  /** Uploads every item's start and end state; with `now`, uploads each item's current state instead (curved paths). */
  private upload(now?: number): void {
    const stride = this.attributes.floatsPerInstance;
    const bytes = this.live.length * stride * 4;
    if (this.cpu.byteLength < bytes) this.cpu = new ArrayBuffer(Math.ceil(bytes * 1.25));
    const f32 = new Float32Array(this.cpu, 0, this.live.length * stride);
    const u32 = new Uint32Array(this.cpu, 0, this.live.length * stride);
    for (let i = 0; i < this.live.length; i++) {
      const l = this.live[i];
      if (now === undefined) this.attributes.write(f32, u32, i * stride, l.from, l.to, l.item, l.delay);
      else {
        const s = this.stateAt(l, now);
        this.attributes.write(f32, u32, i * stride, s, s, l.item, l.delay);
      }
    }
    if (bytes > 0) this.instanceBuffer!.write(f32);
    this.dirtyBuffer = false;
  }

  /** Drops exited items once their transition has completed. */
  private settle(now: number): void {
    if (this.isAnimating(now)) return;
    if (this.curved) {
      // Curved hand-off finished: back to plain start/end states (the shader shows `to`).
      this.curved = false;
      for (const l of this.live) l.via = undefined;
      this.dirtyBuffer = true;
    }
    if (this.live.some((l) => l.exiting)) {
      this.live = this.live.filter((l) => !l.exiting);
      this.byKey = new Map(this.live.map((l) => [l.item.key, l]));
      this.dirtyBuffer = true;
    }
  }

  draw(pass: RenderPass, frame: FrameState): void {
    const direct = this.directCount >= 0;
    if (!direct && !frame.exporting) this.settle(frame.now);
    const instances = direct ? this.directCount : this.live.length;
    if (instances === 0) return;
    if (direct && !this.instanceBuffer) return; // lost device: host must re-fill
    this.ensureResources();
    if (!direct && this.curved) this.upload(frame.now);
    else if (!direct && this.dirtyBuffer) this.upload();
    const u = this.uniforms!;
    const t = this.animT(frame.now);
    u.set('hl', frame.highlight);
    u.set('anim', [t, EASING_ID[this.transition.easing], this.transition.stagger, 0]);
    u.set('resolution', [frame.width, frame.height]);
    u.set('dpr', frame.dpr);
    u.set('opacity', this.opacity);
    u.set('view', frameView(frame, this.baseView));
    this.setUniforms(u, frame);
    pass.draw({
      pipeline: this.pipeline!,
      uniforms: u,
      vertexBuffers: { quad: this.quadBuffer!, instance: this.instanceBuffer! },
      vertexCount: this.vertexCount,
      instanceCount: instances,
    });
  }

  /**
   * GPU picking pass: re-draws the same instances into an offscreen target
   * with `anim.w = 1`, which makes pick-aware shaders output encoded ids.
   * Call after `draw` in the same frame.
   */
  drawPick(pass: RenderPass, frame: FrameState): void {
    const instances = this.count;
    if (!instances || !this.pipeline || !this.instanceBuffer || !this.quadBuffer) return;
    if (!this.pickPipeline) {
      const desc = this.pipelineDescriptor();
      this.pickPipeline = this.device.createPipeline({ ...desc, label: `${desc.label ?? 'mark'}-pick`, blend: 'none', offscreen: true });
      this.pickUniforms = this.device.createUniforms(this.pickPipeline.descriptor.uniforms);
    }
    const u = this.pickUniforms!;
    const t = this.animT(frame.now);
    u.set('hl', [-1, -1, 1, 0]);
    u.set('anim', [t, EASING_ID[this.transition.easing], this.transition.stagger, 1]);
    u.set('resolution', [frame.width, frame.height]);
    u.set('dpr', frame.dpr);
    u.set('opacity', 1);
    u.set('view', frameView(frame, this.baseView));
    this.setUniforms(u, frame);
    pass.draw({ pipeline: this.pickPipeline, uniforms: u, vertexBuffers: { quad: this.quadBuffer, instance: this.instanceBuffer }, vertexCount: this.vertexCount, instanceCount: instances });
  }

  /** Shader transition progress. Curved paths upload current states, so the shader shows them as-is. */
  private animT(now: number): number {
    if (this.curved || this.transition.duration <= 0) return 1;
    return Math.min(1, Math.max(0, (now - this.start) / this.transition.duration));
  }

  /** Releases GPU resources. CPU state is kept so the mark can be redrawn on a new device. */
  releaseGpu(): void {
    this.pickPipeline?.destroy();
    this.pickUniforms?.destroy();
    this.pickPipeline = null;
    this.pickUniforms = null;
    if (this.directCount >= 0) this.directCount = 0;
    this.pipeline?.destroy();
    this.uniforms?.destroy();
    this.instanceBuffer?.destroy();
    this.quadBuffer?.destroy();
    this.pipeline = null;
    this.uniforms = null;
    this.instanceBuffer = null;
    this.quadBuffer = null;
    this.dirtyBuffer = true;
  }

  /** Re-targets the mark at a new device after context / device loss. */
  setDevice(device: GpuDevice): void {
    this.releaseGpu();
    this.device = device;
  }

  destroy(): void {
    this.releaseGpu();
    this.live = [];
    this.byKey.clear();
  }
}

/** Packs an [r,g,b,a] 0..1 color as unorm8x4 (little-endian RGBA). */
export function packColor(c: readonly number[]): number {
  const r = Math.round(Math.min(1, Math.max(0, c[0])) * 255);
  const g = Math.round(Math.min(1, Math.max(0, c[1])) * 255);
  const b = Math.round(Math.min(1, Math.max(0, c[2])) * 255);
  const a = Math.round(Math.min(1, Math.max(0, c[3] ?? 1)) * 255);
  return (r | (g << 8) | (b << 16) | (a << 24)) >>> 0;
}

export const lerpN = (a: number, b: number, t: number) => a + (b - a) * t;

export function lerpColor(a: readonly number[], b: readonly number[], t: number): [number, number, number, number] {
  return [lerpN(a[0], b[0], t), lerpN(a[1], b[1], t), lerpN(a[2], b[2], t), lerpN(a[3] ?? 1, b[3] ?? 1, t)];
}

/** Shared quad + instance buffer layout helpers. */
export const QUAD_LAYOUT = { name: 'quad', stepMode: 'vertex' as const, stride: 8, attributes: [{ name: 'a_quad', location: 0, format: 'float32x2' as const, offset: 0 }] };
