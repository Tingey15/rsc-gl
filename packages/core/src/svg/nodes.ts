import type { PathClip } from '../marks/path-mark';
import { patternMarkup, type SvgPattern } from '../marks/pattern';
import { num, xml } from './svg';

/** A linear gradient a node fills with (`fill="url(#id)"`). */
export interface SvgGradient {
  id: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  stops: { offset: number; color: string; opacity: number }[];
}

/**
 * One vector element a mark draws. Marks describe their on-screen state as a
 * list of nodes; the vector export serializes them to a string and the D3
 * renderer joins them (by `key`) to live SVG elements.
 */
export interface SvgNode {
  /** Stable identity within the chart (data-join key). */
  key: string;
  tag: 'path' | 'circle';
  attrs: Record<string, string | number>;
  /** Fill gradient referenced from `attrs.fill`. */
  gradient?: SvgGradient;
  /** Fill pattern referenced from `attrs.fill` (see `marks/pattern.ts`). */
  pattern?: SvgPattern;
  /** Clip rectangle (lines and areas revealing during their entrance). */
  clip?: PathClip;
}

/** Highlight state, same layout as the GPU uniform: (series, index, fadeAlpha, active). */
export type HighlightState = readonly [number, number, number, number];

export const NO_HIGHLIGHT: HighlightState = [-1, -1, 1, 0];

/** Mirrors the shaders' `hlMatch`: 1 when (series, index) is the highlighted item. */
export function hlMatch(hl: HighlightState, seriesIndex: number, dataIndex: number): boolean {
  if (hl[3] < 0.5) return false;
  return Math.abs(seriesIndex - hl[0]) < 0.5 && (hl[1] < 0 || Math.abs(dataIndex - hl[1]) < 0.5);
}

/** Mirrors the shaders' `fadeFor`: opacity multiplier of an item under the current highlight. */
export function hlFade(hl: HighlightState, seriesIndex: number, dataIndex: number): number {
  if (hl[3] < 0.5) return 1;
  return hlMatch(hl, seriesIndex, dataIndex) ? 1 : hl[2];
}

/** `fill` / `stroke` attributes for an RGBA color (straight alpha). */
export function paintAttrs(attr: 'fill' | 'stroke', c: readonly number[], alpha = 1): Record<string, string | number> {
  const a = (c[3] ?? 1) * alpha;
  const out: Record<string, string | number> = { [attr]: `rgb(${Math.round(c[0] * 255)},${Math.round(c[1] * 255)},${Math.round(c[2] * 255)})` };
  if (a < 1) out[`${attr}-opacity`] = num(a);
  return out;
}

/** True when a clip rectangle actually limits anything (unclipped marks carry ±1e9 bounds). */
export const isClipped = (c: PathClip | undefined): c is PathClip => !!c && (c.x0 > -1e8 || c.x1 < 1e8 || c.y0 > -1e8 || c.y1 < 1e8);

/** Finite rectangle of a clip (unbounded sides become very large). */
export function clipRect(c: PathClip): { x: number; y: number; width: number; height: number } {
  const x0 = Math.max(c.x0, -1e6);
  const y0 = Math.max(c.y0, -1e6);
  return { x: x0, y: y0, width: Math.max(0, Math.min(c.x1, 1e6) - x0), height: Math.max(0, Math.min(c.y1, 1e6) - y0) };
}

function gradientString(g: SvgGradient): string {
  const stops = g.stops.map((s) => `<stop offset="${s.offset}" stop-color="${s.color}" stop-opacity="${num(s.opacity)}"/>`).join('');
  return `<linearGradient id="${g.id}" gradientUnits="userSpaceOnUse" x1="${num(g.x1)}" y1="${num(g.y1)}" x2="${num(g.x2)}" y2="${num(g.y2)}">${stops}</linearGradient>`;
}

let clipCounter = 0;

/** Serializes nodes to SVG markup (vector export). */
export function nodesToString(nodes: SvgNode[]): string {
  let out = '';
  // Pattern ids follow their content: each one is defined once per string.
  let patterns: Set<string> | null = null;
  for (const node of nodes) {
    let attrs = '';
    for (const k in node.attrs) attrs += ` ${k}="${xml(String(node.attrs[k]))}"`;
    let el = `<${node.tag}${attrs}/>`;
    if (isClipped(node.clip)) {
      const id = `rgl-pc${++clipCounter}`;
      const r = clipRect(node.clip);
      el = `<defs><clipPath id="${id}"><rect x="${num(r.x)}" y="${num(r.y)}" width="${num(r.width)}" height="${num(r.height)}"/></clipPath></defs><g clip-path="url(#${id})">${el}</g>`;
    }
    if (node.gradient) out += `<defs>${gradientString(node.gradient)}</defs>`;
    if (node.pattern && !(patterns ??= new Set()).has(node.pattern.id)) {
      patterns.add(node.pattern.id);
      out += `<defs>${patternMarkup(node.pattern)}</defs>`;
    }
    out += el;
  }
  return out;
}

