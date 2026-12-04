import type { GpuBuffer, GpuDevice, GpuPipeline, GpuUniforms, PipelineDescriptor, RenderPass } from '@rsc-gl/gpu';
import { UNIFORMS_TOKEN } from '@rsc-gl/gpu';
import { EASING_ID, ease, localProgress, type TransitionOptions } from '../animation/easing';
import type { FrameState } from './instance-mark';
import { morphSource, scatter01, type MorphPathPlan } from './morph-source';
import { nextId, num, polyline } from '../svg/svg';
import { nodesToString, paintAttrs, type SvgGradient, type SvgNode } from '../svg/nodes';
import { canPrepareGpu } from '../engine/vector';
import { IDENTITY_VIEW } from './shader-lib';
import { PATTERN_GLSL, PATTERN_WGSL, patternPaint, patternUniforms, type MarkPattern, type SvgPattern } from './pattern';

/** A vertex of a path-like mark (line / area). */
export interface PathPoint {
  key: string;
  x: number;
  y: number;
  /** Baseline for areas (ignored by lines). */
  y0?: number;
  /** false creates a gap. */
  defined?: boolean;
  /** Use the alternate dash pattern from this point to the next (e.g. forecast segments). */
  alternate?: boolean;
}

interface Pos {
  x: number;
  y: number;
  y0: number;
}

/**
 * Typed-array vertices of a path, in CSS px (see {@link LineMark.updateColumns}). A vertex whose x or y is
 * not finite (NaN) is a break marker: the path stops there and starts again at the next finite vertex.
 */
export interface PathColumns {
  x: Float32Array | Float64Array;
  y: Float32Array | Float64Array;
  /** Baselines for areas (default: 0 for every vertex). */
  y0?: Float32Array | Float64Array;
  /** Vertices to read (default: `min(x.length, y.length)`). */
  count?: number;
  /** Non-zero: use the alternate dash pattern from this vertex to the next (lines). */
  alternate?: Uint8Array;
}

const isFiniteNum = (v: number) => v - v === 0;

/**
 * Keyed point-sequence transitions shared by lines and areas. New points
 * appear on the previous path (interpolated by x) so inserting data morphs
 * the shape instead of popping.
 */
/** Longest path that leaves the loader with per-vertex timing and curves (see `PathState.morph`). */
const MAX_MORPH_VERTICES = 5000;

class PathState {
  points: PathPoint[] = [];
  /** Typed-array vertices, used instead of `points` (see `LineMark.updateColumns`). */
  cols: PathColumns | null = null;
  /** Start state of a transition, one per vertex; null when the path does not move (it is drawn at its targets). */
  from: Pos[] | null = null;
  start = 0;
  transition: TransitionOptions = { duration: 0, easing: 'linear', stagger: 0 };
  /**
   * After loading: how the path travels out of the loader. Every vertex starts where the loader drew
   * it, on its own schedule (head first, or scattered), optionally bending through `via`, while the
   * ink deepens from `alpha0`.
   */
  morph: MorphPathPlan | null = null;
  private colPoints: PathPoint[] | null = null;

  /** Number of vertices. */
  get count(): number {
    const c = this.cols;
    return c ? Math.min(c.count ?? Infinity, c.x.length, c.y.length) : this.points.length;
  }

  /** The vertices as point objects (typed-array input is converted on first use). */
  pointList(): PathPoint[] {
    const c = this.cols;
    if (!c) return this.points;
    if (this.colPoints) return this.colPoints;
    const n = this.count;
    const out: PathPoint[] = new Array(n);
    for (let i = 0; i < n; i++) {
      const x = c.x[i];
      const y = c.y[i];
      out[i] = { key: String(i), x, y, y0: c.y0 ? c.y0[i] : 0, defined: isFiniteNum(x) && isFiniteNum(y), alternate: !!c.alternate?.[i] };
    }
    return (this.colPoints = out);
  }

  /** True when vertex `i` is drawn (not a gap). */
  defined(i: number): boolean {
    const c = this.cols;
    return c ? isFiniteNum(c.x[i]) && isFiniteNum(c.y[i]) : this.points[i].defined !== false;
  }

  /** True when vertex `i` starts a segment in the alternate dash pattern. */
  alternate(i: number): boolean {
    const c = this.cols;
    return c ? !!c.alternate?.[i] : !!this.points[i].alternate;
  }

  /** Progress of vertex `i` (0..1, eased). */
  vertexProgress(now: number, i: number): number {
    const raw = this.rawProgress(now);
    const m = this.morph;
    if (!m) return ease(raw, EASING_ID[this.transition.easing]);
    const n = Math.max(1, this.points.length - 1);
    const delay = m.order === 'scatter' ? scatter01(i, n) : i / n;
    return ease(localProgress(raw, delay, m.stagger), EASING_ID[m.easing]);
  }

  /** True while a post-loading glide runs (positions are then computed per vertex on the CPU). */
  snaking(now: number): boolean {
    return !!this.morph && this.isAnimating(now);
  }

  /** Opacity multiplier during the glide: the ink deepens over the first half. */
  morphAlpha(now: number): number {
    if (!this.morph || !this.isAnimating(now)) return 1;
    const t = Math.min(1, this.rawProgress(now) / 0.5);
    const a0 = this.morph.alpha0;
    return a0 + (1 - a0) * t * t * (3 - 2 * t);
  }

  progress(now: number): number {
    const d = this.transition.duration;
    if (d <= 0) return 1;
    return ease(Math.min(1, Math.max(0, (now - this.start) / d)), EASING_ID[this.transition.easing]);
  }

  rawProgress(now: number): number {
    const d = this.transition.duration;
    return d <= 0 ? 1 : Math.min(1, Math.max(0, (now - this.start) / d));
  }

  current(now: number): Pos[] {
    const from = this.from;
    const c = this.cols;
    if (c || !from) {
      // Nothing moves: the targets themselves.
      const n = this.count;
      const out: Pos[] = new Array(n);
      if (c) for (let i = 0; i < n; i++) out[i] = { x: c.x[i], y: c.y[i], y0: c.y0 ? c.y0[i] : 0 };
      else for (let i = 0; i < n; i++) out[i] = { x: this.points[i].x, y: this.points[i].y, y0: this.points[i].y0 ?? 0 };
      return out;
    }
    const m = this.morph && this.isAnimating(now) ? this.morph : null;
    const shared = m ? 0 : this.progress(now);
    const via = m?.via;
    return this.points.map((p, i) => {
      const t = m ? this.vertexProgress(now, i) : shared;
      const f = from[i];
      const y0 = p.y0 ?? 0;
      const v = via?.[i];
      if (!v) return { x: f.x + (p.x - f.x) * t, y: f.y + (p.y - f.y) * t, y0: f.y0 + (y0 - f.y0) * t };
      // Quadratic curve from the loader through `via` to the data.
      const a = 1 - t;
      const b = 2 * a * t;
      const cc = t * t;
      return { x: a * a * f.x + b * v.x + cc * p.x, y: a * a * f.y + b * v.y + cc * p.y, y0: a * a * f.y0 + b * v.y0 + cc * y0 };
    });
  }

  isAnimating(now: number): boolean {
    return this.transition.duration > 0 && now - this.start < this.transition.duration;
  }

  update(points: PathPoint[], transition: TransitionOptions, now: number, enter?: (p: PathPoint) => Pos, morphSeries?: number): void {
    // Loading → chart morph: the path starts where the loader drew its series (a ghost curve, a
    // spinner arc, a comet's trail, a wave) and travels into the data. Marks were hidden while
    // loading, so previous geometry is not on screen.
    const ring = transition.duration > 0 && morphSeries !== undefined ? morphSource() : null;
    const prevCount = this.count;
    this.morph = null;
    if (ring) {
      const plan = ring.path(
        morphSeries!,
        points.map((p) => ({ x: p.x, y: p.y, y0: p.y0 ?? p.y })),
      );
      this.from = plan.from;
      // Long paths keep the loader's start but travel straight, interpolated on the GPU: per-vertex
      // timing and curves are computed on the CPU every frame, which is too slow for them.
      this.morph = points.length <= MAX_MORPH_VERTICES ? plan : null;
    } else if (transition.duration <= 0 || (prevCount === 0 && !enter)) {
      // Fast path: nothing to animate (no transition, or nothing to come from). The path is drawn at its
      // targets, so no keyed lookup, sorted copy or start states are built.
      this.from = null;
    } else this.from = this.startStates(points, now, enter);
    this.points = points;
    this.cols = null;
    this.colPoints = null;
    this.transition = transition;
    this.start = now;
  }

  /** Typed-array vertices; they are drawn where they are (no keyed transition). */
  updateColumns(cols: PathColumns, transition: TransitionOptions, now: number): void {
    this.cols = cols;
    this.colPoints = null;
    this.points = [];
    this.from = null;
    this.morph = null;
    this.transition = transition;
    this.start = now;
  }

  /** Start states of a keyed transition: a vertex's on-screen position, else the previous path at its x, else `enter`. */
  private startStates(points: PathPoint[], now: number, enter?: (p: PathPoint) => Pos): Pos[] {
    const prev = this.current(now);
    const byKey = new Map<string, Pos>();
    if (!this.cols) this.points.forEach((p, i) => byKey.set(p.key, prev[i]));
    const sorted = prev.filter((_, i) => this.defined(i)).sort((a, b) => a.x - b.x);
    const along = (x: number): Pos | null => {
      if (sorted.length === 0) return null;
      if (x <= sorted[0].x) return { ...sorted[0], x };
      if (x >= sorted[sorted.length - 1].x) return { ...sorted[sorted.length - 1], x };
      let lo = 0;
      let hi = sorted.length - 1;
      while (hi - lo > 1) {
        const mid = (lo + hi) >> 1;
        if (sorted[mid].x <= x) lo = mid;
        else hi = mid;
      }
      const a = sorted[lo];
      const b = sorted[hi];
      const t = b.x === a.x ? 0 : (x - a.x) / (b.x - a.x);
      return { x, y: a.y + (b.y - a.y) * t, y0: a.y0 + (b.y0 - a.y0) * t };
    };
    return points.map((p) => byKey.get(p.key) ?? along(p.x) ?? enter?.(p) ?? { x: p.x, y: p.y, y0: p.y0 ?? 0 });
  }
}

export interface LineStyle {
  color: [number, number, number, number];
  width: number;
  /** Dash pattern [dash, gap, dash, gap] in px. Empty / zeros = solid. */
  dash: number[];
  /** Pattern used for points flagged `alternate`. */
  alternateDash: number[];
  opacity: number;
}

/** Horizontal reveal (draw-in) + clip rectangle in CSS px. */
export interface PathClip {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

const POINT_FLOATS = 6; // x y fx fy dist flags

const LINE_GLSL_VS = /* glsl */ `
${UNIFORMS_TOKEN}
layout(location = 0) in vec2 a_quad;
layout(location = 1) in vec4 a_p0;
layout(location = 2) in vec2 a_m0;
layout(location = 3) in vec4 a_p1;
layout(location = 4) in vec2 a_m1;
layout(location = 5) in vec4 a_p2;
layout(location = 6) in vec2 a_m2;
layout(location = 7) in vec4 a_p3;
layout(location = 8) in vec2 a_m3;
out vec2 v_local;
out float v_len;
out float v_dist;
out vec4 v_clipA;
out vec4 v_clipB;
out vec2 v_px;
flat out float v_alt;
vec2 toClip(vec2 px) { return vec2(px.x / u.resolution.x * 2.0 - 1.0, 1.0 - px.y / u.resolution.y * 2.0); }
vec2 viewPx(vec2 px) { return px * u.view.xy + u.view.zw; }
float flagBit(float f, float b) { return mod(floor(f / b), 2.0); }
void main() {
  float t = u.anim.x;
  // Points go through the view transform first; the stroke is then built in screen pixels.
  vec2 P0 = viewPx(mix(a_p0.zw, a_p0.xy, t));
  vec2 A = viewPx(mix(a_p1.zw, a_p1.xy, t));
  vec2 B = viewPx(mix(a_p2.zw, a_p2.xy, t));
  vec2 P3 = viewPx(mix(a_p3.zw, a_p3.xy, t));
  float valid = flagBit(a_m1.y, 1.0) * flagBit(a_m2.y, 1.0);
  vec2 d = B - A;
  float len = length(d);
  vec2 dir = len > 0.0001 ? d / len : vec2(1.0, 0.0);
  vec2 nrm = vec2(-dir.y, dir.x);
  float hw = u.line.x * 0.5 + 1.0 / u.dpr;
  float along = mix(-hw, len + hw, a_quad.x);
  float across = mix(-hw, hw, a_quad.y);
  vec2 p = A + dir * along + nrm * across;
  v_local = vec2(along, across);
  v_len = len;
  v_dist = a_m1.x;
  v_px = p;
  v_alt = flagBit(a_m1.y, 2.0);
  // Join split planes: (point, normal); w = 1 when active.
  vec2 dPrev = A - P0;
  vec2 dNext = P3 - B;
  bool hasPrev = flagBit(a_m0.y, 1.0) > 0.5 && length(dPrev) > 0.0001;
  bool hasNext = flagBit(a_m3.y, 1.0) > 0.5 && length(dNext) > 0.0001;
  vec2 tA = hasPrev ? normalize(dPrev) + dir : vec2(0.0);
  vec2 tB = hasNext ? dir + normalize(dNext) : vec2(0.0);
  v_clipA = vec4(A, length(tA) > 0.001 ? normalize(tA) : vec2(0.0));
  v_clipB = vec4(B, length(tB) > 0.001 ? normalize(tB) : vec2(0.0));
  gl_Position = valid > 0.5 ? vec4(toClip(p), 0.0, 1.0) : vec4(2.0, 2.0, 2.0, 1.0);
}
`;

const LINE_GLSL_FS = /* glsl */ `
${UNIFORMS_TOKEN}
in vec2 v_local;
in float v_len;
in float v_dist;
in vec4 v_clipA;
in vec4 v_clipB;
in vec2 v_px;
flat in float v_alt;
out vec4 outColor;
float dashCoverage(float s, vec4 pat) {
  float total = pat.x + pat.y + pat.z + pat.w;
  if (total <= 0.0) return 1.0;
  float m = mod(s, total);
  float aa = 0.5 / u.dpr;
  float c1 = clamp(min(m, pat.x - m) / aa + 0.5, 0.0, 1.0);
  float m2 = m - pat.x - pat.y;
  float c2 = pat.z > 0.0 ? clamp(min(m2, pat.z - m2) / aa + 0.5, 0.0, 1.0) : 0.0;
  return max(c1, c2);
}
void main() {
  if (v_px.x < u.clip.x || v_px.x > u.clip.y || v_px.y < u.clip.z || v_px.y > u.clip.w) discard;
  if (dot(v_clipA.zw, v_clipA.zw) > 0.0 && dot(v_px - v_clipA.xy, v_clipA.zw) < 0.0) discard;
  if (dot(v_clipB.zw, v_clipB.zw) > 0.0 && dot(v_px - v_clipB.xy, v_clipB.zw) >= 0.0) discard;
  float ax = max(max(-v_local.x, v_local.x - v_len), 0.0);
  float d = length(vec2(ax, v_local.y)) - u.line.x * 0.5;
  float cov = clamp(0.5 - d * u.dpr, 0.0, 1.0);
  float s = v_dist + clamp(v_local.x, 0.0, v_len);
  cov *= dashCoverage(s, v_alt > 0.5 ? u.altDash : u.dash);
  float a = u.color.a * u.opacity * cov;
  outColor = vec4(u.color.rgb * a, a);
  if (outColor.a <= 0.0) discard;
}
`;

const LINE_WGSL = /* wgsl */ `
${UNIFORMS_TOKEN}
struct VsOut {
  @builtin(position) position: vec4f,
  @location(0) localPos: vec2f,
  @location(1) segLen: f32,
  @location(2) dist: f32,
  @location(3) clipA: vec4f,
  @location(4) clipB: vec4f,
  @location(5) px: vec2f,
  @location(6) @interpolate(flat) alt: f32,
};
fn toClip(px: vec2f) -> vec2f { return vec2f(px.x / u.resolution.x * 2.0 - 1.0, 1.0 - px.y / u.resolution.y * 2.0); }
fn viewPx(px: vec2f) -> vec2f { return px * u.view.xy + u.view.zw; }
fn flagBit(f: f32, b: f32) -> f32 { return floor(f / b) % 2.0; }
@vertex
fn vs_main(
  @location(0) quad: vec2f,
  @location(1) p0: vec4f, @location(2) m0: vec2f,
  @location(3) p1: vec4f, @location(4) m1: vec2f,
  @location(5) p2: vec4f, @location(6) m2: vec2f,
  @location(7) p3: vec4f, @location(8) m3: vec2f,
) -> VsOut {
  var o: VsOut;
  let t = u.anim.x;
  let P0 = viewPx(mix(p0.zw, p0.xy, t));
  let A = viewPx(mix(p1.zw, p1.xy, t));
  let B = viewPx(mix(p2.zw, p2.xy, t));
  let P3 = viewPx(mix(p3.zw, p3.xy, t));
  let valid = flagBit(m1.y, 1.0) * flagBit(m2.y, 1.0);
  let d = B - A;
  let len = length(d);
  let dir = select(vec2f(1.0, 0.0), d / max(len, 0.0001), len > 0.0001);
  let nrm = vec2f(-dir.y, dir.x);
  let hw = u.line.x * 0.5 + 1.0 / u.dpr;
  let along = mix(-hw, len + hw, quad.x);
  let across = mix(-hw, hw, quad.y);
  let p = A + dir * along + nrm * across;
  o.localPos = vec2f(along, across);
  o.segLen = len;
  o.dist = m1.x;
  o.px = p;
  o.alt = flagBit(m1.y, 2.0);
  let dPrev = A - P0;
  let dNext = P3 - B;
  let hasPrev = flagBit(m0.y, 1.0) > 0.5 && length(dPrev) > 0.0001;
  let hasNext = flagBit(m3.y, 1.0) > 0.5 && length(dNext) > 0.0001;
  let tA = select(vec2f(0.0), normalize(dPrev + vec2f(1e-9)) + dir, hasPrev);
  let tB = select(vec2f(0.0), dir + normalize(dNext + vec2f(1e-9)), hasNext);
  o.clipA = vec4f(A, select(vec2f(0.0), tA / max(length(tA), 1e-6), length(tA) > 0.001));
  o.clipB = vec4f(B, select(vec2f(0.0), tB / max(length(tB), 1e-6), length(tB) > 0.001));
  o.position = select(vec4f(2.0, 2.0, 2.0, 1.0), vec4f(toClip(p), 0.0, 1.0), valid > 0.5);
  return o;
}
fn dashCoverage(s: f32, pat: vec4f) -> f32 {
  let total = pat.x + pat.y + pat.z + pat.w;
  if (total <= 0.0) { return 1.0; }
  let m = s - total * floor(s / total);
  let aa = 0.5 / u.dpr;
  let c1 = clamp(min(m, pat.x - m) / aa + 0.5, 0.0, 1.0);
  let m2 = m - pat.x - pat.y;
  let c2 = select(0.0, clamp(min(m2, pat.z - m2) / aa + 0.5, 0.0, 1.0), pat.z > 0.0);
  return max(c1, c2);
}
@fragment
fn fs_main(vin: VsOut) -> @location(0) vec4f {
  if (vin.px.x < u.clip.x || vin.px.x > u.clip.y || vin.px.y < u.clip.z || vin.px.y > u.clip.w) { discard; }
  if (dot(vin.clipA.zw, vin.clipA.zw) > 0.0 && dot(vin.px - vin.clipA.xy, vin.clipA.zw) < 0.0) { discard; }
  if (dot(vin.clipB.zw, vin.clipB.zw) > 0.0 && dot(vin.px - vin.clipB.xy, vin.clipB.zw) >= 0.0) { discard; }
  let ax = max(max(-vin.localPos.x, vin.localPos.x - vin.segLen), 0.0);
  let d = length(vec2f(ax, vin.localPos.y)) - u.line.x * 0.5;
  var cov = clamp(0.5 - d * u.dpr, 0.0, 1.0);
  let s = vin.dist + clamp(vin.localPos.x, 0.0, vin.segLen);
  cov *= dashCoverage(s, select(u.dash, u.altDash, vin.alt > 0.5));
  let a = u.color.a * u.opacity * cov;
  if (a <= 0.0) { discard; }
  return vec4f(u.color.rgb * a, a);
}
`;

const LINE_LAYOUT = {
  fields: [
    { name: 'anim', type: 'vec4' as const },
    { name: 'resolution', type: 'vec2' as const },
    { name: 'dpr', type: 'f32' as const },
    { name: 'opacity', type: 'f32' as const },
    { name: 'color', type: 'vec4' as const },
    // x: width
    { name: 'line', type: 'vec4' as const },
    { name: 'dash', type: 'vec4' as const },
    { name: 'altDash', type: 'vec4' as const },
    // x0, x1, y0, y1
    { name: 'clip', type: 'vec4' as const },
    // zoom / pan view transform (see COMMON_UNIFORMS)
    { name: 'view', type: 'vec4' as const },
  ],
};

const toVec4 = (d: number[]): [number, number, number, number] => {
  if (!d || d.length === 0) return [0, 0, 0, 0];
  const v = d.length % 2 === 1 ? [...d, ...d] : d;
  return [v[0] ?? 0, v[1] ?? 0, v[2] ?? 0, v[3] ?? 0];
};

/** Shared plumbing for path marks. */
abstract class PathMarkBase {
  protected state = new PathState();
  protected pipeline: GpuPipeline | null = null;
  protected uniforms: GpuUniforms | null = null;
  protected buffer: GpuBuffer | null = null;
  protected dirty = true;
  protected cpu = new Float32Array(0);
  clip: PathClip = { x0: -1e9, x1: 1e9, y0: -1e9, y1: 1e9 };
  /** Series (`ResolvedSeries.index`) this path draws; lets it start on that series' spinner arc after loading. */
  morphSeries?: number;
  private static ids = 0;
  /** Prefix that keeps this mark's vector node keys apart from other marks'. */
  readonly markId = `p${++PathMarkBase.ids}`;

  constructor(protected device: GpuDevice) {}

  update(points: PathPoint[], transition: TransitionOptions, now: number, enter?: (p: PathPoint) => { x: number; y: number; y0: number }): void {
    this.state.update(points, transition, now, enter, this.morphSeries);
    this.dirty = true;
    // Request the (shared, cached) pipeline now: programs then compile while layout finishes.
    if (!this.pipeline && points.length > 1 && canPrepareGpu(this.device)) this.ensure();
  }

  /**
   * Fast input: vertices as typed arrays in CSS px, NaN marking breaks (see {@link PathColumns}). No point
   * objects are made; the path is drawn where it is, without a keyed transition (`transition` still sets
   * how long `isAnimating` reports). The arrays are read at draw time, so do not change them afterwards.
   */
  updateColumns(cols: PathColumns, transition: TransitionOptions = { duration: 0, easing: 'linear', stagger: 0 }, now = 0): void {
    this.state.updateColumns(cols, transition, now);
    this.dirty = true;
    if (!this.pipeline && this.state.count > 1 && canPrepareGpu(this.device)) this.ensure();
  }

  /** The vertices (typed-array input is converted to point objects on first access). */
  get points(): PathPoint[] {
    return this.state.pointList();
  }

  /** On-screen positions (accounts for running transitions). */
  current(now: number) {
    return this.state.current(now);
  }

  isAnimating(now: number): boolean {
    return this.state.isAnimating(now);
  }

  /** Eased transition progress, 0..1 (1 when idle). */
  progress(now: number): number {
    return this.state.progress(now);
  }

  protected abstract descriptor(): PipelineDescriptor;

  protected ensure(): void {
    if (this.pipeline) return;
    this.pipeline = this.device.createPipeline(this.descriptor());
    this.uniforms = this.device.createUniforms(this.pipeline.descriptor.uniforms);
    this.buffer = this.device.createBuffer({ usage: 'vertex', byteLength: 1024 });
    this.onCreate();
  }

  protected onCreate(): void {}

  releaseGpu(): void {
    this.pipeline?.destroy();
    this.uniforms?.destroy();
    this.buffer?.destroy();
    this.pipeline = null;
    this.uniforms = null;
    this.buffer = null;
    this.dirty = true;
  }

  setDevice(device: GpuDevice): void {
    this.releaseGpu();
    this.device = device;
  }

  destroy(): void {
    this.releaseGpu();
  }
}

/**
 * A polyline drawn as one instanced quad per segment. Each segment reads its neighbours
 * and is cut where it meets them (split planes), so every join is blended exactly once.
 *
 * Known limit, translucent lines: a segment knows only its two neighbours, so segments that are not adjacent and cross or overlap (a
 * line that doubles back on itself, dense noisy data drawn thinner than its jitter) are
 * blended once per segment. Where they overlap, a line with an opacity below 1 (or a
 * translucent color) looks darker than elsewhere, whereas an SVG or Canvas stroke covers
 * each pixel once. Opaque lines are unaffected. Workarounds: keep line colors opaque and
 * fade with a lighter color instead, or reduce the data first (sampling) so segments
 * rarely overlap.
 */
export class LineMark extends PathMarkBase {
  style: LineStyle = { color: [0, 0, 0, 1], width: 2, dash: [], alternateDash: [2, 3], opacity: 1 };

  /**
   * On-screen state as vector nodes: one path per run of defined points (split
   * where the dash style changes). `live` (the D3 renderer) also applies the
   * clip rectangle and the post-loading ink fade, as the shader does.
   */
  svgNodes(now: number, fade = 1, live = false): SvgNode[] {
    const st = this.state;
    const n = st.count;
    if (n < 2) return [];
    const cur = st.current(now);
    const alpha = this.style.opacity * fade * (live ? st.morphAlpha(now) : 1);
    const out: SvgNode[] = [];
    let run: { x: number; y: number }[] = [];
    let alt = false;
    const flush = () => {
      if (run.length > 1) {
        const dash = alt ? this.style.alternateDash : this.style.dash;
        const attrs: Record<string, string | number> = {
          d: polyline(run),
          fill: 'none',
          ...paintAttrs('stroke', this.style.color, alpha),
          'stroke-width': num(this.style.width),
          'stroke-linecap': 'round',
          'stroke-linejoin': 'round',
        };
        if (dash.length) attrs['stroke-dasharray'] = dash.join(' ');
        out.push({ key: `${this.markId}:${out.length}`, tag: 'path', attrs, clip: live ? this.clip : undefined });
      }
      run = [];
    };
    for (let i = 0; i < n; i++) {
      if (!st.defined(i)) {
        flush();
        continue;
      }
      const a = st.alternate(i);
      if (run.length && a !== alt) {
        run.push({ x: cur[i].x, y: cur[i].y });
        flush();
      }
      alt = a;
      run.push({ x: cur[i].x, y: cur[i].y });
    }
    flush();
    return out;
  }

  /** Vector export. */
  toSvg(now: number, fade = 1): string {
    return nodesToString(this.svgNodes(now, fade));
  }
  private quad: GpuBuffer | null = null;
  private segmentCount = 0;

  protected descriptor(): PipelineDescriptor {
    const stride = POINT_FLOATS * 4;
    // Four bindings of the same buffer, offset by one record each: instance i
    // reads (prev, A, B, next) = rows i..i+3. Attribute offsets stay within
    // the stride, as WebGPU requires.
    const slots = [0, 1, 2, 3].map((k) => ({
      name: `seg${k}`,
      stepMode: 'instance' as const,
      stride,
      attributes: [
        { name: `a_p${k}`, location: 1 + k * 2, format: 'float32x4' as const, offset: 0 },
        { name: `a_m${k}`, location: 2 + k * 2, format: 'float32x2' as const, offset: 16 },
      ],
    }));
    return {
      label: 'line-mark',
      shader: { glsl: { vertex: LINE_GLSL_VS, fragment: LINE_GLSL_FS }, wgsl: LINE_WGSL },
      uniforms: LINE_LAYOUT,
      topology: 'triangle-strip',
      buffers: [
        { name: 'quad', stepMode: 'vertex', stride: 8, attributes: [{ name: 'a_quad', location: 0, format: 'float32x2', offset: 0 }] },
        ...slots,
      ],
    };
  }

  protected override onCreate(): void {
    this.quad = this.device.createBuffer({ usage: 'vertex', data: new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]) });
  }

  override releaseGpu(): void {
    this.quad?.destroy();
    this.quad = null;
    super.releaseGpu();
  }

  private upload(at?: { x: number; y: number }[]): void {
    const st = this.state;
    const n = st.count;
    // [pad, p0..pn-1, pad, pad]: instance i reads (prev, A, B, next) = rows i..i+3.
    const rows = n + 3;
    if (this.cpu.length < rows * POINT_FLOATS) this.cpu = new Float32Array(Math.ceil(rows * 1.25) * POINT_FLOATS);
    const f = this.cpu;
    f.fill(0, 0, POINT_FLOATS);
    f.fill(0, (n + 1) * POINT_FLOATS, rows * POINT_FLOATS);
    let dist = 0;
    const c = st.cols;
    if (c && !at) {
      // Typed vertices: straight from the arrays (from = to; NaN breaks the line).
      const xs = c.x;
      const ys = c.y;
      const alt = c.alternate;
      let px = 0;
      let py = 0;
      let prevOk = false;
      for (let i = 0; i < n; i++) {
        const o = (i + 1) * POINT_FLOATS;
        const x = xs[i];
        const y = ys[i];
        const ok = x - x === 0 && y - y === 0;
        if (ok && prevOk) dist += Math.hypot(x - px, y - py);
        f[o] = x;
        f[o + 1] = y;
        f[o + 2] = x;
        f[o + 3] = y;
        f[o + 4] = dist;
        f[o + 5] = (ok ? 1 : 0) + (alt && alt[i] ? 2 : 0);
        px = x;
        py = y;
        prevOk = ok;
      }
    } else {
      const pts = st.points;
      // While snaking, every vertex has its own progress: upload the positions themselves (from = to).
      const from = at ?? st.from;
      for (let i = 0; i < n; i++) {
        const p = pts[i];
        const o = (i + 1) * POINT_FLOATS;
        const defined = p.defined !== false && Number.isFinite(p.x) && Number.isFinite(p.y);
        const tx = at ? at[i].x : p.x;
        const ty = at ? at[i].y : p.y;
        if (i > 0 && defined && pts[i - 1].defined !== false) dist += Math.hypot(tx - (at ? at[i - 1].x : pts[i - 1].x), ty - (at ? at[i - 1].y : pts[i - 1].y));
        f[o] = tx;
        f[o + 1] = ty;
        f[o + 2] = from ? from[i].x : tx;
        f[o + 3] = from ? from[i].y : ty;
        f[o + 4] = dist;
        f[o + 5] = (defined ? 1 : 0) + (p.alternate ? 2 : 0);
      }
    }
    this.segmentCount = Math.max(0, n - 1);
    this.buffer!.write(f.subarray(0, rows * POINT_FLOATS));
    this.dirty = false;
  }

  draw(pass: RenderPass, frame: FrameState, fade = 1): void {
    if (this.state.count < 2) return;
    this.ensure();
    const snaking = this.state.snaking(frame.now);
    if (snaking) {
      this.upload(this.state.current(frame.now));
      this.dirty = true; // back to the shader path once the snake has landed
    } else if (this.dirty) this.upload();
    const u = this.uniforms!;
    u.set('anim', [snaking ? 1 : this.state.progress(frame.now), 0, 0, 0]);
    u.set('resolution', [frame.width, frame.height]);
    u.set('dpr', frame.dpr);
    // After loading, the ink deepens from the skeleton tint while the path glides into place.
    u.set('opacity', this.style.opacity * fade * this.state.morphAlpha(frame.now));
    u.set('color', this.style.color);
    u.set('line', [this.style.width, 0, 0, 0]);
    u.set('dash', toVec4(this.style.dash));
    u.set('altDash', toVec4(this.style.alternateDash));
    // The clip rectangle is in screen pixels (the plot): it does not move with the view.
    u.set('clip', [this.clip.x0, this.clip.x1, this.clip.y0, this.clip.y1]);
    u.set('view', frame.view ?? IDENTITY_VIEW);
    pass.draw({
      pipeline: this.pipeline!,
      uniforms: u,
      vertexBuffers: { quad: this.quad!, seg0: this.buffer!, seg1: this.buffer!, seg2: this.buffer!, seg3: this.buffer! },
      vertexBufferOffsets: { seg1: POINT_FLOATS * 4, seg2: POINT_FLOATS * 8, seg3: POINT_FLOATS * 12 },
      vertexCount: 4,
      instanceCount: this.segmentCount,
    });
  }
}

const AREA_GLSL_VS = /* glsl */ `
${UNIFORMS_TOKEN}
layout(location = 0) in vec4 a_pos;
out vec2 v_px;
void main() {
  vec2 p = mix(a_pos.zw, a_pos.xy, u.anim.x) * u.view.xy + u.view.zw;
  v_px = p;
  gl_Position = vec4(p.x / u.resolution.x * 2.0 - 1.0, 1.0 - p.y / u.resolution.y * 2.0, 0.0, 1.0);
}
`;

const AREA_GLSL_FS = /* glsl */ `
${UNIFORMS_TOKEN}
in vec2 v_px;
out vec4 outColor;
${PATTERN_GLSL}
void main() {
  if (v_px.x < u.clip.x || v_px.x > u.clip.y || v_px.y < u.clip.z || v_px.y > u.clip.w) discard;
  float g = clamp((v_px.y - u.gradient.x) / max(u.gradient.y - u.gradient.x, 1.0), 0.0, 1.0);
  vec4 c = mix(u.color, u.color2, g);
  float a = c.a * u.opacity;
  // The pattern sits in screen pixels: it keeps its size while zooming.
  outColor = patternOver(vec4(c.rgb * a, a), v_px, u.pattern, u.patternColor, u.opacity);
}
`;

const AREA_WGSL = /* wgsl */ `
${UNIFORMS_TOKEN}
struct VsOut { @builtin(position) position: vec4f, @location(0) px: vec2f };
${PATTERN_WGSL}
@vertex
fn vs_main(@location(0) pos: vec4f) -> VsOut {
  var o: VsOut;
  let p = mix(pos.zw, pos.xy, u.anim.x) * u.view.xy + u.view.zw;
  o.px = p;
  o.position = vec4f(p.x / u.resolution.x * 2.0 - 1.0, 1.0 - p.y / u.resolution.y * 2.0, 0.0, 1.0);
  return o;
}
@fragment
fn fs_main(vin: VsOut) -> @location(0) vec4f {
  if (vin.px.x < u.clip.x || vin.px.x > u.clip.y || vin.px.y < u.clip.z || vin.px.y > u.clip.w) { discard; }
  let g = clamp((vin.px.y - u.gradient.x) / max(u.gradient.y - u.gradient.x, 1.0), 0.0, 1.0);
  let c = mix(u.color, u.color2, g);
  let a = c.a * u.opacity;
  return patternOver(vec4f(c.rgb * a, a), vin.px, u.pattern, u.patternColor, u.opacity);
}
`;

const AREA_LAYOUT = {
  fields: [
    { name: 'anim', type: 'vec4' as const },
    { name: 'resolution', type: 'vec2' as const },
    { name: 'dpr', type: 'f32' as const },
    { name: 'opacity', type: 'f32' as const },
    { name: 'color', type: 'vec4' as const },
    { name: 'color2', type: 'vec4' as const },
    // x: gradient start y (px), y: gradient end y (px)
    { name: 'gradient', type: 'vec4' as const },
    { name: 'clip', type: 'vec4' as const },
    // zoom / pan view transform (see COMMON_UNIFORMS)
    { name: 'view', type: 'vec4' as const },
    // (kind, tile px, rotation rad, weight px) and its color: see marks/pattern.ts
    { name: 'pattern', type: 'vec4' as const },
    { name: 'patternColor', type: 'vec4' as const },
  ],
};

export interface AreaStyle {
  color: [number, number, number, number];
  /** Bottom color for a vertical gradient. Defaults to `color`. */
  color2?: [number, number, number, number];
  gradientY?: [number, number];
  opacity: number;
  /** Pattern drawn over the fill (see `marks/pattern.ts`). A patterned area is filled with `color` alone (no gradient). */
  pattern?: MarkPattern | null;
}

export class AreaMark extends PathMarkBase {
  style: AreaStyle = { color: [0, 0, 0, 0.5], opacity: 1 };

  private gradientId = '';

  /** On-screen state as vector nodes: one closed path per run of defined points (see `LineMark.svgNodes`). */
  svgNodes(now: number, fade = 1, live = false): SvgNode[] {
    const st = this.state;
    const n = st.count;
    if (n < 2) return [];
    const cur = st.current(now);
    const alpha = this.style.opacity * fade * (live ? st.morphAlpha(now) : 1);
    let fill = paintAttrs('fill', this.style.color, alpha);
    let gradient: SvgGradient | undefined;
    let pattern: SvgPattern | undefined;
    if (this.style.pattern) {
      const paint = patternPaint(this.style.pattern, this.style.color, alpha);
      fill = paint.attrs;
      pattern = paint.pattern;
    } else if (this.style.color2) {
      // Live renderers keep one gradient per area; each export gets a fresh id so documents that combine exports never clash.
      const id = live ? (this.gradientId ||= nextId('rgl-g')) : nextId('rgl-g');
      const [y0, y1] = this.style.gradientY ?? [0, 1];
      const stop = (c: readonly number[], offset: number) => ({ offset, color: `rgb(${Math.round(c[0] * 255)},${Math.round(c[1] * 255)},${Math.round(c[2] * 255)})`, opacity: (c[3] ?? 1) * alpha });
      gradient = { id, x1: 0, y1: y0, x2: 0, y2: y1, stops: [stop(this.style.color, 0), stop(this.style.color2, 1)] };
      fill = { fill: `url(#${id})` };
    }
    const out: SvgNode[] = [];
    let run: number[] = [];
    const flush = () => {
      if (run.length > 1) {
        const top = run.map((i) => ({ x: cur[i].x, y: cur[i].y }));
        const bottom = run.map((i) => ({ x: cur[i].x, y: cur[i].y0 })).reverse();
        // The gradient is defined once, with the first run.
        const node: SvgNode = { key: `${this.markId}:${out.length}`, tag: 'path', attrs: { d: `${polyline([...top, ...bottom])}Z`, ...fill }, gradient: out.length ? undefined : gradient, clip: live ? this.clip : undefined };
        if (pattern) node.pattern = pattern;
        out.push(node);
      }
      run = [];
    };
    for (let i = 0; i < n; i++) {
      if (st.defined(i)) run.push(i);
      else flush();
    }
    flush();
    return out;
  }

  toSvg(now: number, fade = 1): string {
    return nodesToString(this.svgNodes(now, fade));
  }
  private runs: Array<[number, number]> = [];

  protected descriptor(): PipelineDescriptor {
    return {
      label: 'area-mark',
      shader: { glsl: { vertex: AREA_GLSL_VS, fragment: AREA_GLSL_FS }, wgsl: AREA_WGSL },
      uniforms: AREA_LAYOUT,
      topology: 'triangle-strip',
      buffers: [{ name: 'vertex', stepMode: 'vertex', stride: 16, attributes: [{ name: 'a_pos', location: 0, format: 'float32x4', offset: 0 }] }],
    };
  }

  private upload(at?: { x: number; y: number; y0: number }[]): void {
    const st = this.state;
    const count = st.count;
    const pts = st.points;
    const c = at ? null : st.cols;
    // While snaking, upload per-vertex positions (from = to).
    const from = at ?? st.from;
    const n = count * 2;
    if (this.cpu.length < n * 4) this.cpu = new Float32Array(Math.ceil(n * 1.25) * 4);
    const f = this.cpu;
    this.runs = [];
    let runStart = -1;
    for (let i = 0; i < count; i++) {
      let x: number;
      let y: number;
      let y0: number;
      let ok: boolean;
      if (c) {
        x = c.x[i];
        y = c.y[i];
        y0 = c.y0 ? c.y0[i] : 0;
        ok = isFiniteNum(x) && isFiniteNum(y) && isFiniteNum(y0);
      } else {
        const p = pts[i];
        x = at ? at[i].x : p.x;
        y = at ? at[i].y : p.y;
        y0 = at ? at[i].y0 : (p.y0 ?? 0);
        ok = p.defined !== false && Number.isFinite(p.y) && Number.isFinite(p.y0 ?? 0);
      }
      const o = i * 8;
      f[o] = x;
      f[o + 1] = y;
      f[o + 2] = from ? from[i].x : x;
      f[o + 3] = from ? from[i].y : y;
      f[o + 4] = x;
      f[o + 5] = y0;
      f[o + 6] = from ? from[i].x : x;
      f[o + 7] = from ? from[i].y0 : y0;
      if (ok && runStart < 0) runStart = i;
      if ((!ok || i === count - 1) && runStart >= 0) {
        const end = ok ? i : i - 1;
        if (end > runStart) this.runs.push([runStart * 2, (end - runStart + 1) * 2]);
        runStart = -1;
      }
    }
    if (n > 0) this.buffer!.write(f.subarray(0, n * 4));
    this.dirty = false;
  }

  draw(pass: RenderPass, frame: FrameState, fade = 1): void {
    if (this.state.count < 2) return;
    this.ensure();
    const snaking = this.state.snaking(frame.now);
    if (snaking) {
      this.upload(this.state.current(frame.now));
      this.dirty = true;
    } else if (this.dirty) this.upload();
    const u = this.uniforms!;
    u.set('anim', [snaking ? 1 : this.state.progress(frame.now), 0, 0, 0]);
    u.set('resolution', [frame.width, frame.height]);
    u.set('dpr', frame.dpr);
    // After loading, the ink deepens from the skeleton tint while the path glides into place.
    u.set('opacity', this.style.opacity * fade * this.state.morphAlpha(frame.now));
    u.set('color', this.style.color);
    // A patterned area is filled with its color alone, as the vector export draws it.
    u.set('color2', (!this.style.pattern && this.style.color2) || this.style.color);
    const pu = patternUniforms(this.style.pattern);
    u.set('pattern', pu.pattern);
    u.set('patternColor', pu.color);
    const view = frame.view ?? IDENTITY_VIEW;
    // The gradient runs between data positions, so it moves with the view.
    u.set('gradient', [(this.style.gradientY?.[0] ?? 0) * view[1] + view[3], (this.style.gradientY?.[1] ?? 1) * view[1] + view[3], 0, 0]);
    u.set('clip', [this.clip.x0, this.clip.x1, this.clip.y0, this.clip.y1]);
    u.set('view', view);
    for (const [first, count] of this.runs) {
      pass.draw({ pipeline: this.pipeline!, uniforms: u, vertexBuffers: { vertex: this.buffer! }, vertexCount: count, firstVertex: first });
    }
  }
}
