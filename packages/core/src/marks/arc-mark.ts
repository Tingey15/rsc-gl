import type { GpuUniforms, PipelineDescriptor } from '@rsc-gl/gpu';
import { UNIFORMS_TOKEN } from '@rsc-gl/gpu';
import { COMMON_UNIFORMS, GLSL_LIB, WGSL_LIB } from './shader-lib';
import { PATTERN_GLSL, PATTERN_WGSL, patternPaint, writePattern, type MarkPattern } from './pattern';
import { arc as d3Arc } from 'd3-shape';
import { pathRound } from 'd3-path';
import { paintAttrs, type SvgNode } from '../svg/nodes';
import { InstanceMark, QUAD_LAYOUT, lerpColor, lerpN, packColor, type AttributeSpec, type FrameState } from './instance-mark';

/**
 * Annular sector (pie / donut / gauge / radial bar). Angles are in radians,
 * 0 at 12 o'clock, increasing clockwise.
 */
export interface ArcAttrs {
  cx: number;
  cy: number;
  innerRadius: number;
  outerRadius: number;
  startAngle: number;
  endAngle: number;
  color: [number, number, number, number];
  /** Pattern drawn over the fill (see `marks/pattern.ts`); it does not animate. */
  pattern?: MarkPattern | null;
}

// from(6) to(6) colorFrom colorTo key(2) delay pattern(2) patternColor = 20
const STRIDE = 20;

const attributes: AttributeSpec<ArcAttrs> = {
  floatsPerInstance: STRIDE,
  write(f, u, o, a, b, item, delay) {
    f[o] = a.cx;
    f[o + 1] = a.cy;
    f[o + 2] = a.innerRadius;
    f[o + 3] = a.outerRadius;
    f[o + 4] = a.startAngle;
    f[o + 5] = a.endAngle;
    f[o + 6] = b.cx;
    f[o + 7] = b.cy;
    f[o + 8] = b.innerRadius;
    f[o + 9] = b.outerRadius;
    f[o + 10] = b.startAngle;
    f[o + 11] = b.endAngle;
    u[o + 12] = packColor(a.color);
    u[o + 13] = packColor(b.color);
    f[o + 14] = item.seriesIndex;
    f[o + 15] = item.dataIndex;
    f[o + 16] = delay;
    writePattern(f, u, o + 17, b.pattern);
  },
  lerp(a, b, t) {
    return {
      cx: lerpN(a.cx, b.cx, t),
      cy: lerpN(a.cy, b.cy, t),
      innerRadius: lerpN(a.innerRadius, b.innerRadius, t),
      outerRadius: lerpN(a.outerRadius, b.outerRadius, t),
      startAngle: lerpN(a.startAngle, b.startAngle, t),
      endAngle: lerpN(a.endAngle, b.endAngle, t),
      color: lerpColor(a.color, b.color, t),
      pattern: b.pattern,
    };
  },
  faded(v) {
    const mid = (v.startAngle + v.endAngle) / 2;
    return { ...v, startAngle: mid, endAngle: mid, color: [v.color[0], v.color[1], v.color[2], 0] };
  },
  center: (v) => {
    const mid = (v.startAngle + v.endAngle) / 2;
    const r = (v.innerRadius + v.outerRadius) / 2;
    return { x: v.cx + Math.sin(mid) * r, y: v.cy - Math.cos(mid) * r };
  },
  fromRing(v, s, seriesIndex, slot) {
    const color = s.color(seriesIndex, slot);
    const start = s.arc(v, seriesIndex, slot);
    return { from: { ...start.from, color }, via: start.via && { ...start.via, color: lerpColor(color, v.color, 0.5) } };
  },
};

const GLSL_VS = /* glsl */ `
${UNIFORMS_TOKEN}
${GLSL_LIB}
layout(location = 0) in vec2 a_quad;
layout(location = 1) in vec3 a_fromA;
layout(location = 2) in vec3 a_fromB;
layout(location = 3) in vec3 a_toA;
layout(location = 4) in vec3 a_toB;
layout(location = 5) in vec4 a_colorFrom;
layout(location = 6) in vec4 a_colorTo;
layout(location = 7) in vec2 a_key;
layout(location = 8) in float a_delay;
layout(location = 9) in vec2 a_pattern;
layout(location = 10) in vec4 a_patColor;
out vec2 v_local;
out vec4 v_arc;
out vec4 v_color;
out vec2 v_px;
flat out vec4 v_pat;
flat out vec4 v_patColor;
flat out float v_fade;
${PATTERN_GLSL}
// Bounding box (relative to the center) of the sector between radii r0..r1 and angles
// a0..a1 (0 at 12 o'clock, clockwise): its four corners plus the outer arc's extremes at
// the cardinal angles it spans. Slices then shade only their own sector's box.
vec4 sectorBounds(float r0, float r1, float a0, float a1) {
  float span = a1 - a0;
  if (span >= 6.2829) return vec4(-r1, -r1, r1, r1);
  vec2 d0 = vec2(sin(a0), -cos(a0));
  vec2 d1 = vec2(sin(a1), -cos(a1));
  vec2 lo = min(min(d0 * r0, d0 * r1), min(d1 * r0, d1 * r1));
  vec2 hi = max(max(d0 * r0, d0 * r1), max(d1 * r0, d1 * r1));
  for (int k = 0; k < 4; k++) {
    float c = float(k) * 1.5707963;
    float d = c - a0;
    d -= 6.2831853 * floor(d / 6.2831853);
    if (d <= span) {
      vec2 q = vec2(sin(c), -cos(c)) * r1;
      lo = min(lo, q);
      hi = max(hi, q);
    }
  }
  return vec4(lo, hi);
}
void main() {
  float t = localT(a_delay);
  vec3 A = mix(a_fromA, a_toA, t); // cx, cy, inner
  vec3 B = mix(a_fromB, a_toB, t); // outer, start, end
  vec4 c = mix(a_colorFrom, a_colorTo, t);
  float m = hlMatch(a_key);
  float outer = B.x + m * u.hover.x;
  float r1 = max(outer, 0.0);
  vec4 box = sectorBounds(clamp(A.z, 0.0, r1), r1, B.y, B.z);
  // Antialiasing margin of the SDF edge.
  float margin = 2.0 / u.dpr;
  // The view transform moves the center; radii stay in pixels.
  vec2 center = viewPx(A.xy);
  vec2 p = center + mix(box.xy - margin, box.zw + margin, a_quad);
  v_local = p - center;
  v_arc = vec4(A.z, outer, B.y, B.z);
  v_fade = fadeFor(a_key) * u.opacity;
  v_color = vec4(c.rgb, c.a * v_fade);
  v_px = p;
  v_pat = decodePattern(a_pattern);
  v_patColor = a_patColor;
  gl_Position = vec4(toClip(p), 0.0, 1.0);
}
`;

const GLSL_FS = /* glsl */ `
${UNIFORMS_TOKEN}
in vec2 v_local;
in vec4 v_arc;
in vec4 v_color;
in vec2 v_px;
flat in vec4 v_pat;
flat in vec4 v_patColor;
flat in float v_fade;
out vec4 outColor;
const float PI = 3.14159265;
${PATTERN_GLSL}
void main() {
  float inner = v_arc.x;
  float outer = v_arc.y;
  float halfA = (v_arc.w - v_arc.z) * 0.5;
  if (halfA <= 0.0) discard;
  float midA = (v_arc.z + v_arc.w) * 0.5;
  float r = length(v_local);
  float a = atan(v_local.x, -v_local.y);
  float da = a - midA;
  da = da - 2.0 * PI * floor((da + PI) / (2.0 * PI));
  float dRad = max(r - outer, inner - r);
  float dAng = halfA >= PI - 0.0001 ? -1e5 : r * sin(clamp(abs(da) - halfA, -PI * 0.5, PI * 0.5)) + u.style.x * 0.5;
  float cr = min(u.style.y, (outer - inner) * 0.5);
  vec2 q = vec2(dRad, dAng) + cr;
  float d = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - cr;
  float cov = clamp(0.5 - d * u.dpr, 0.0, 1.0);
  // The pattern sits in screen pixels: it keeps its size while zooming.
  outColor = patternOver(vec4(v_color.rgb * v_color.a, v_color.a), v_px, v_pat, v_patColor, v_fade) * cov;
  if (outColor.a <= 0.0) discard;
}
`;

const WGSL = /* wgsl */ `
${UNIFORMS_TOKEN}
${WGSL_LIB}
struct VsOut {
  @builtin(position) position: vec4f,
  @location(0) localPos: vec2f,
  @location(1) arc: vec4f,
  @location(2) color: vec4f,
  @location(3) px: vec2f,
  @location(4) @interpolate(flat) pat: vec4f,
  @location(5) @interpolate(flat) patColor: vec4f,
  @location(6) @interpolate(flat) fade: f32,
};
${PATTERN_WGSL}
// Bounding box of the sector (see the GLSL version).
fn sectorBounds(r0: f32, r1: f32, a0: f32, a1: f32) -> vec4f {
  let span = a1 - a0;
  if (span >= 6.2829) { return vec4f(-r1, -r1, r1, r1); }
  let d0 = vec2f(sin(a0), -cos(a0));
  let d1 = vec2f(sin(a1), -cos(a1));
  var lo = min(min(d0 * r0, d0 * r1), min(d1 * r0, d1 * r1));
  var hi = max(max(d0 * r0, d0 * r1), max(d1 * r0, d1 * r1));
  for (var k = 0; k < 4; k++) {
    let c = f32(k) * 1.5707963;
    var d = c - a0;
    d -= 6.2831853 * floor(d / 6.2831853);
    if (d <= span) {
      let q = vec2f(sin(c), -cos(c)) * r1;
      lo = min(lo, q);
      hi = max(hi, q);
    }
  }
  return vec4f(lo, hi);
}
@vertex
fn vs_main(
  @location(0) quad: vec2f,
  @location(1) fromA: vec3f,
  @location(2) fromB: vec3f,
  @location(3) toA: vec3f,
  @location(4) toB: vec3f,
  @location(5) colorFrom: vec4f,
  @location(6) colorTo: vec4f,
  @location(7) key: vec2f,
  @location(8) delay: f32,
  @location(9) pattern: vec2f,
  @location(10) patColor: vec4f,
) -> VsOut {
  var o: VsOut;
  let t = localT(delay);
  let A = mix(fromA, toA, t);
  let B = mix(fromB, toB, t);
  let c = mix(colorFrom, colorTo, t);
  let m = hlMatch(key);
  let outer = B.x + m * u.hover.x;
  let r1 = max(outer, 0.0);
  let box = sectorBounds(clamp(A.z, 0.0, r1), r1, B.y, B.z);
  // Antialiasing margin of the SDF edge.
  let margin = 2.0 / u.dpr;
  let center = viewPx(A.xy);
  let p = center + mix(box.xy - margin, box.zw + margin, quad);
  o.localPos = p - center;
  o.arc = vec4f(A.z, outer, B.y, B.z);
  o.fade = fadeFor(key) * u.opacity;
  o.color = vec4f(c.rgb, c.a * o.fade);
  o.px = p;
  o.pat = decodePattern(pattern);
  o.patColor = patColor;
  o.position = vec4f(toClip(p), 0.0, 1.0);
  return o;
}
const PI: f32 = 3.14159265;
@fragment
fn fs_main(vin: VsOut) -> @location(0) vec4f {
  let inner = vin.arc.x;
  let outer = vin.arc.y;
  let halfA = (vin.arc.w - vin.arc.z) * 0.5;
  if (halfA <= 0.0) { discard; }
  let midA = (vin.arc.z + vin.arc.w) * 0.5;
  let r = length(vin.localPos);
  let a = atan2(vin.localPos.x, -vin.localPos.y);
  var da = a - midA;
  da = da - 2.0 * PI * floor((da + PI) / (2.0 * PI));
  let dRad = max(r - outer, inner - r);
  let dAng = select(r * sin(clamp(abs(da) - halfA, -PI * 0.5, PI * 0.5)) + u.style.x * 0.5, -1e5, halfA >= PI - 0.0001);
  let cr = min(u.style.y, (outer - inner) * 0.5);
  let q = vec2f(dRad, dAng) + cr;
  let d = length(max(q, vec2f(0.0))) + min(max(q.x, q.y), 0.0) - cr;
  let cov = clamp(0.5 - d * u.dpr, 0.0, 1.0);
  let outColor = patternOver(vec4f(vin.color.rgb * vin.color.a, vin.color.a), vin.px, vin.pat, vin.patColor, vin.fade) * cov;
  if (outColor.a <= 0.0) { discard; }
  return outColor;
}
`;

const LAYOUT = {
  fields: [
    ...COMMON_UNIFORMS,
    // x: pad (px), y: corner radius (px)
    { name: 'style', type: 'vec4' as const },
    // x: hover grow (px)
    { name: 'hover', type: 'vec4' as const },
  ],
};

export class ArcMark extends InstanceMark<ArcAttrs> {
  protected attributes = attributes;
  padding = 1;
  cornerRadius = 0;
  hoverGrow = 6;

  protected pipelineDescriptor(): PipelineDescriptor {
    return {
      label: 'arc-mark',
      shader: { glsl: { vertex: GLSL_VS, fragment: GLSL_FS }, wgsl: WGSL },
      uniforms: LAYOUT,
      topology: 'triangle-strip',
      buffers: [
        QUAD_LAYOUT,
        {
          name: 'instance',
          stepMode: 'instance',
          stride: STRIDE * 4,
          attributes: [
            { name: 'a_fromA', location: 1, format: 'float32x3', offset: 0 },
            { name: 'a_fromB', location: 2, format: 'float32x3', offset: 12 },
            { name: 'a_toA', location: 3, format: 'float32x3', offset: 24 },
            { name: 'a_toB', location: 4, format: 'float32x3', offset: 36 },
            { name: 'a_colorFrom', location: 5, format: 'unorm8x4', offset: 48 },
            { name: 'a_colorTo', location: 6, format: 'unorm8x4', offset: 52 },
            { name: 'a_key', location: 7, format: 'float32x2', offset: 56 },
            { name: 'a_delay', location: 8, format: 'float32', offset: 64 },
            { name: 'a_pattern', location: 9, format: 'float32x2', offset: 68 },
            { name: 'a_patColor', location: 10, format: 'unorm8x4', offset: 76 },
          ],
        },
      ],
    };
  }

  protected override hoverGrowPx(): number {
    return this.hoverGrow;
  }

  protected override svgShape(a: ArcAttrs, grow: number): Omit<SvgNode, 'key'> | null {
    if (a.color[3] <= 0.002 || a.endAngle <= a.startAngle || a.outerRadius <= 0) return null;
    const d = arcD(a.cx, a.cy, a.innerRadius, a.outerRadius + grow, a.startAngle, a.endAngle, this.padding, this.cornerRadius);
    const paint = a.pattern ? patternPaint(a.pattern, a.color, this.opacity) : null;
    const attrs = { d, ...(paint ? paint.attrs : paintAttrs('fill', a.color, this.opacity)), 'fill-rule': 'evenodd' };
    return paint ? { tag: 'path', attrs, pattern: paint.pattern } : { tag: 'path', attrs };
  }

  protected setUniforms(u: GpuUniforms, _frame: FrameState): void {
    u.set('style', [this.padding, this.cornerRadius, 0, 0]);
    u.set('hover', [this.hoverGrow, 0, 0, 0]);
  }
}

interface ArcDatum {
  innerRadius: number;
  outerRadius: number;
  startAngle: number;
  endAngle: number;
  padAngle: number;
}

/** Pad radius for the d3 arc generator: a pad angle of `px / PAD_RADIUS` leaves a constant `px` gap with parallel edges, as the shader does. */
const PAD_RADIUS = 100;
const arcShape = d3Arc<ArcDatum>().padRadius(PAD_RADIUS);

/**
 * SVG path of an annular sector centered at (cx, cy), built with d3-shape's arc
 * generator so padding (a constant gap) and rounded corners match the GPU shape.
 * Angles: 0 at 12 o'clock, clockwise.
 */
export function arcD(cx: number, cy: number, inner: number, outer: number, a0: number, a1: number, padPx: number, corner: number): string {
  const p = pathRound(2);
  const offset = {
    moveTo: (x: number, y: number) => p.moveTo(x + cx, y + cy),
    lineTo: (x: number, y: number) => p.lineTo(x + cx, y + cy),
    arc: (x: number, y: number, r: number, s: number, e: number, ccw?: boolean) => p.arc(x + cx, y + cy, r, s, e, ccw),
    closePath: () => p.closePath(),
  };
  arcShape.cornerRadius(Math.max(0, corner)).context(offset as unknown as CanvasRenderingContext2D)({ innerRadius: Math.max(0, inner), outerRadius: outer, startAngle: a0, endAngle: a1, padAngle: Math.max(0, padPx) / PAD_RADIUS });
  return p.toString();
}
