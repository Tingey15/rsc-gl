import type { GpuUniforms, PipelineDescriptor } from '@rsc-gl/gpu';
import { UNIFORMS_TOKEN } from '@rsc-gl/gpu';
import { COMMON_UNIFORMS, GLSL_LIB, WGSL_LIB } from './shader-lib';
import { num } from '../svg/svg';
import { paintAttrs, type SvgNode } from '../svg/nodes';
import { InstanceMark, QUAD_LAYOUT, lerpColor, lerpN, packColor, type AttributeSpec, type FrameState } from './instance-mark';

/** One straight segment (a network link): end points and width in CSS px. */
export interface SegmentAttrs {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  /** Stroke width in CSS px. */
  width: number;
  color: [number, number, number, number];
}

// from(5) to(5) colorFrom colorTo key(2) delay = 15
const STRIDE = 15;

const attributes: AttributeSpec<SegmentAttrs> = {
  floatsPerInstance: STRIDE,
  write(f, u, o, a, b, item, delay) {
    f[o] = a.x0;
    f[o + 1] = a.y0;
    f[o + 2] = a.x1;
    f[o + 3] = a.y1;
    f[o + 4] = a.width;
    f[o + 5] = b.x0;
    f[o + 6] = b.y0;
    f[o + 7] = b.x1;
    f[o + 8] = b.y1;
    f[o + 9] = b.width;
    u[o + 10] = packColor(a.color);
    u[o + 11] = packColor(b.color);
    f[o + 12] = item.seriesIndex;
    f[o + 13] = item.dataIndex;
    f[o + 14] = delay;
  },
  lerp(a, b, t) {
    return { x0: lerpN(a.x0, b.x0, t), y0: lerpN(a.y0, b.y0, t), x1: lerpN(a.x1, b.x1, t), y1: lerpN(a.y1, b.y1, t), width: lerpN(a.width, b.width, t), color: lerpColor(a.color, b.color, t) };
  },
  faded(v) {
    return { ...v, color: [v.color[0], v.color[1], v.color[2], 0] };
  },
  center: (v) => ({ x: (v.x0 + v.x1) / 2, y: (v.y0 + v.y1) / 2 }),
};

const GLSL_VS = /* glsl */ `
${UNIFORMS_TOKEN}
${GLSL_LIB}
layout(location = 0) in vec2 a_quad;
layout(location = 1) in vec4 a_from;
layout(location = 2) in float a_fromW;
layout(location = 3) in vec4 a_to;
layout(location = 4) in float a_toW;
layout(location = 5) in vec4 a_colorFrom;
layout(location = 6) in vec4 a_colorTo;
layout(location = 7) in vec2 a_key;
layout(location = 8) in float a_delay;
out float v_dist;
out float v_half;
out vec4 v_color;
void main() {
  float t = localT(a_delay);
  vec4 s = mix(a_from, a_to, t);
  float w = mix(a_fromW, a_toW, t);
  vec4 c = mix(a_colorFrom, a_colorTo, t);
  vec2 p0 = viewPx(s.xy);
  vec2 p1 = viewPx(s.zw);
  vec2 d = p1 - p0;
  float len = length(d);
  vec2 dir = len > 0.0001 ? d / len : vec2(1.0, 0.0);
  vec2 n = vec2(-dir.y, dir.x);
  // Lines thinner than a device pixel are drawn one pixel wide and fainter.
  float shown = max(w, 1.0 / u.dpr);
  float ext = shown * 0.5 + 0.5 / u.dpr;
  float side = a_quad.y * 2.0 - 1.0;
  vec2 p = mix(p0, p1, a_quad.x) + n * side * ext;
  v_dist = side * ext;
  v_half = shown * 0.5;
  float fade = fadeFor(a_key) * u.opacity;
  v_color = vec4(c.rgb, c.a * fade * (w / shown));
  gl_Position = vec4(toClip(p), 0.0, 1.0);
}
`;

const GLSL_FS = /* glsl */ `
${UNIFORMS_TOKEN}
in float v_dist;
in float v_half;
in vec4 v_color;
out vec4 outColor;
void main() {
  float a = clamp((v_half - abs(v_dist)) * u.dpr + 0.5, 0.0, 1.0) * v_color.a;
  if (a <= 0.0) discard;
  outColor = vec4(v_color.rgb * a, a);
}
`;

const WGSL = /* wgsl */ `
${UNIFORMS_TOKEN}
${WGSL_LIB}
struct VsOut {
  @builtin(position) position: vec4f,
  @location(0) dist: f32,
  @location(1) halfW: f32,
  @location(2) color: vec4f,
};
@vertex
fn vs_main(
  @location(0) quad: vec2f,
  @location(1) pFrom: vec4f,
  @location(2) wFrom: f32,
  @location(3) pTo: vec4f,
  @location(4) wTo: f32,
  @location(5) colorFrom: vec4f,
  @location(6) colorTo: vec4f,
  @location(7) key: vec2f,
  @location(8) delay: f32,
) -> VsOut {
  var o: VsOut;
  let t = localT(delay);
  let s = mix(pFrom, pTo, t);
  let w = mix(wFrom, wTo, t);
  let c = mix(colorFrom, colorTo, t);
  let p0 = viewPx(s.xy);
  let p1 = viewPx(s.zw);
  let d = p1 - p0;
  let len = length(d);
  let dir = select(vec2f(1.0, 0.0), d / max(len, 0.0001), len > 0.0001);
  let n = vec2f(-dir.y, dir.x);
  let shown = max(w, 1.0 / u.dpr);
  let ext = shown * 0.5 + 0.5 / u.dpr;
  let side = quad.y * 2.0 - 1.0;
  let p = mix(p0, p1, quad.x) + n * side * ext;
  o.dist = side * ext;
  o.halfW = shown * 0.5;
  let fade = fadeFor(key) * u.opacity;
  o.color = vec4f(c.rgb, c.a * fade * (w / shown));
  o.position = vec4f(toClip(p), 0.0, 1.0);
  return o;
}
@fragment
fn fs_main(vin: VsOut) -> @location(0) vec4f {
  let a = clamp((vin.halfW - abs(vin.dist)) * u.dpr + 0.5, 0.0, 1.0) * vin.color.a;
  if (a <= 0.0) { discard; }
  return vec4f(vin.color.rgb * a, a);
}
`;

const LAYOUT = { fields: [...COMMON_UNIFORMS] };

/**
 * Instanced straight segments with anti-aliased edges (network links). One quad per segment, so tens of
 * thousands of links draw in a single call; positions can be streamed every frame with `updateDirect`.
 */
export class SegmentMark extends InstanceMark<SegmentAttrs> {
  protected attributes = attributes;

  protected pipelineDescriptor(): PipelineDescriptor {
    return {
      label: 'segment-mark',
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
            { name: 'a_from', location: 1, format: 'float32x4', offset: 0 },
            { name: 'a_fromW', location: 2, format: 'float32', offset: 16 },
            { name: 'a_to', location: 3, format: 'float32x4', offset: 20 },
            { name: 'a_toW', location: 4, format: 'float32', offset: 36 },
            { name: 'a_colorFrom', location: 5, format: 'unorm8x4', offset: 40 },
            { name: 'a_colorTo', location: 6, format: 'unorm8x4', offset: 44 },
            { name: 'a_key', location: 7, format: 'float32x2', offset: 48 },
            { name: 'a_delay', location: 8, format: 'float32', offset: 56 },
          ],
        },
      ],
    };
  }

  protected setUniforms(_u: GpuUniforms, _frame: FrameState): void {}

  protected override svgShape(s: SegmentAttrs): Omit<SvgNode, 'key'> | null {
    if (s.width <= 0 || s.color[3] <= 0.002) return null;
    return { tag: 'path', attrs: { d: `M${num(s.x0)},${num(s.y0)}L${num(s.x1)},${num(s.y1)}`, fill: 'none', ...paintAttrs('stroke', s.color, this.opacity), 'stroke-width': num(s.width) } };
  }
}

/** Writes one segment instance directly (for {@link InstanceMark.updateDirect}): the same state at both ends unless `fromColor` differs. */
export function writeSegmentInstance(f: Float32Array, u: Uint32Array, o: number, x0: number, y0: number, x1: number, y1: number, width: number, color: number, seriesIndex: number, dataIndex: number, fromColor = color): void {
  f[o] = x0;
  f[o + 1] = y0;
  f[o + 2] = x1;
  f[o + 3] = y1;
  f[o + 4] = width;
  f[o + 5] = x0;
  f[o + 6] = y0;
  f[o + 7] = x1;
  f[o + 8] = y1;
  f[o + 9] = width;
  u[o + 10] = fromColor;
  u[o + 11] = color;
  f[o + 12] = seriesIndex;
  f[o + 13] = dataIndex;
  f[o + 14] = 0;
}
