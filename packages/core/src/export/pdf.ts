/**
 * Vector PDF export with no dependencies. {@link svgToPdf} turns the SVG the renderers and the
 * dashboard composer emit (see `compose.ts`) into a PDF file directly: shapes and paths stay
 * vectors, text stays text (in the standard Helvetica and Courier fonts), linear and radial
 * gradients become PDF shadings and opacity becomes transparency (ExtGState). It parses the SVG
 * with its own small XML reader, so it runs without a DOM (Node, workers, server-side).
 *
 * Supported: `svg` (nested, with viewBox and preserveAspectRatio), `g`, `a`, `use`, `rect` (rx/ry),
 * `circle`, `ellipse`, `line`, `polyline`, `polygon`, `path` (every command, arcs as cubics),
 * `text` / `tspan`, `image` (JPEG and PNG data URLs), `clipPath`, `linearGradient`,
 * `radialGradient`, presentation attributes and inline `style`. Anything else is skipped.
 */
import { exportSvg, pageBreaks, type ExportNode, type ExportSvgOptions } from './compose';

/* ------------------------------------------------------------------ options */

/** Options of {@link svgToPdf}. Lengths are in PDF points (1/72 inch) unless noted. */
export interface SvgToPdfOptions {
  /** Page width in points. Default: the SVG width × 0.75 (CSS px to pt) plus margins. */
  pageWidth?: number;
  /** Page height in points. With `pageWidth`, each page's content is scaled down to fit. Default: the page follows its content. */
  pageHeight?: number;
  /** Vertical slices of the SVG in CSS px, one per page (e.g. from `pageBreaks`). Default: one page showing everything. */
  pages?: { y: number; height: number }[];
  /** Margin on every side, in points. Default 0. */
  margin?: number;
  /** Document title (PDF metadata). Defaults to the SVG's `<title>`. */
  title?: string;
  /**
   * Flate-compress the streams. Only {@link svgToPdfCompressed} (and {@link exportPdf}) can compress, since
   * compression in the browser is asynchronous; {@link svgToPdf} always writes uncompressed streams. Default true.
   */
  compress?: boolean;
}

/* ------------------------------------------------------------------ XML */

/** An element of the parsed document. Text nodes are plain strings. */
export interface XmlElement {
  name: string;
  attrs: Record<string, string>;
  children: (XmlElement | string)[];
  /** Parsed inline `style` (lazily). */
  css?: Record<string, string>;
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

function decodeEntities(s: string): string {
  if (s.indexOf('&') < 0) return s;
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const cp = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : m;
    }
    return ENTITIES[e] ?? m;
  });
}

const isSpace = (c: number) => c === 32 || c === 9 || c === 10 || c === 13;
const localName = (n: string) => n.slice(n.indexOf(':') + 1);

/**
 * A small, tolerant XML reader (no DOM needed). Skips the prolog, comments and DOCTYPE, keeps CDATA as
 * text, decodes entities, closes unclosed elements at the end and ignores stray end tags.
 */
export function parseXml(src: string): XmlElement {
  const root: XmlElement = { name: '#root', attrs: {}, children: [] };
  const stack: XmlElement[] = [root];
  const n = src.length;
  const NAME = /[A-Za-z_][\w:.-]*/y;
  const ATTR = /[^\s=/>]+/y;
  const UNQUOTED = /[^\s>]+/y;
  const text = (s: string) => {
    if (s) stack[stack.length - 1].children.push(decodeEntities(s));
  };
  let i = 0;
  while (i < n) {
    const lt = src.indexOf('<', i);
    if (lt < 0) {
      text(src.slice(i));
      break;
    }
    if (lt > i) text(src.slice(i, lt));
    i = lt;
    if (src.startsWith('<!--', i)) {
      const e = src.indexOf('-->', i + 4);
      i = e < 0 ? n : e + 3;
      continue;
    }
    if (src.startsWith('<![CDATA[', i)) {
      const e = src.indexOf(']]>', i + 9);
      stack[stack.length - 1].children.push(src.slice(i + 9, e < 0 ? n : e));
      i = e < 0 ? n : e + 3;
      continue;
    }
    if (src[i + 1] === '?') {
      const e = src.indexOf('?>', i + 2);
      i = e < 0 ? n : e + 2;
      continue;
    }
    if (src[i + 1] === '!') {
      let j = i + 2;
      let depth = 0;
      for (; j < n; j++) {
        const c = src[j];
        if (c === '[') depth++;
        else if (c === ']') depth--;
        else if (c === '>' && depth <= 0) break;
      }
      i = j + 1;
      continue;
    }
    if (src[i + 1] === '/') {
      const e = src.indexOf('>', i + 2);
      const name = localName(src.slice(i + 2, e < 0 ? n : e).trim());
      i = e < 0 ? n : e + 1;
      for (let k = stack.length - 1; k > 0; k--)
        if (stack[k].name === name) {
          stack.length = k;
          break;
        }
      continue;
    }
    NAME.lastIndex = i + 1;
    const nm = NAME.exec(src);
    if (!nm) {
      text('<');
      i++;
      continue;
    }
    const el: XmlElement = { name: localName(nm[0]), attrs: {}, children: [] };
    let j = i + 1 + nm[0].length;
    let selfClose = false;
    for (;;) {
      while (j < n && isSpace(src.charCodeAt(j))) j++;
      if (j >= n) break;
      const c = src[j];
      if (c === '>') {
        j++;
        break;
      }
      if (c === '/') {
        j++;
        if (src[j] === '>') {
          selfClose = true;
          j++;
          break;
        }
        continue;
      }
      ATTR.lastIndex = j;
      const am = ATTR.exec(src);
      if (!am) {
        j++;
        continue;
      }
      j += am[0].length;
      while (j < n && isSpace(src.charCodeAt(j))) j++;
      let value = '';
      if (src[j] === '=') {
        j++;
        while (j < n && isSpace(src.charCodeAt(j))) j++;
        const q = src[j];
        if (q === '"' || q === "'") {
          const e = src.indexOf(q, j + 1);
          value = src.slice(j + 1, e < 0 ? n : e);
          j = e < 0 ? n : e + 1;
        } else {
          UNQUOTED.lastIndex = j;
          value = UNQUOTED.exec(src)?.[0] ?? '';
          j += value.length;
        }
      }
      el.attrs[am[0]] = decodeEntities(value);
    }
    i = j;
    stack[stack.length - 1].children.push(el);
    if (!selfClose) stack.push(el);
  }
  return root;
}

const isEl = (c: XmlElement | string): c is XmlElement => typeof c !== 'string';

/** A property from the inline style (which wins) or the presentation attribute. */
function prop(el: XmlElement, name: string): string | undefined {
  if (el.css === undefined) {
    el.css = {};
    const st = el.attrs.style;
    if (st)
      for (const decl of st.split(';')) {
        const k = decl.indexOf(':');
        if (k > 0) el.css[decl.slice(0, k).trim().toLowerCase()] = decl.slice(k + 1).replace(/!important/i, '').trim();
      }
  }
  const v = el.css[name] ?? el.attrs[name];
  return v === undefined || v === 'inherit' ? undefined : v.trim();
}

/* ------------------------------------------------------------------ numbers, lengths, colors */

type Matrix = [number, number, number, number, number, number];
const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

/** `a × b`: applies `b` first, then `a`. */
const mul = (a: Matrix, b: Matrix): Matrix => [
  a[0] * b[0] + a[2] * b[1],
  a[1] * b[0] + a[3] * b[1],
  a[0] * b[2] + a[2] * b[3],
  a[1] * b[2] + a[3] * b[3],
  a[0] * b[4] + a[2] * b[5] + a[4],
  a[1] * b[4] + a[3] * b[5] + a[5],
];
const isIdentity = (m: Matrix) => m[0] === 1 && m[1] === 0 && m[2] === 0 && m[3] === 1 && m[4] === 0 && m[5] === 0;
const apply = (m: Matrix, x: number, y: number): [number, number] => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
/** The inverse of `m`, or null when it is singular. */
function invert(m: Matrix): Matrix | null {
  const det = m[0] * m[3] - m[1] * m[2];
  if (!det || !Number.isFinite(det)) return null;
  return [m[3] / det, -m[1] / det, -m[2] / det, m[0] / det, (m[2] * m[5] - m[3] * m[4]) / det, (m[1] * m[4] - m[0] * m[5]) / det];
}

/** A number for the PDF: finite, no exponent, at most `digits` decimals. */
function f(v: number, digits = 3): string {
  if (!Number.isFinite(v)) return '0';
  let s = Math.max(-1e7, Math.min(1e7, v)).toFixed(digits);
  if (s.includes('.')) s = s.replace(/0+$/, '').replace(/\.$/, '');
  return s === '-0' ? '0' : s;
}
const fm = (m: Matrix) => `${f(m[0], 6)} ${f(m[1], 6)} ${f(m[2], 6)} ${f(m[3], 6)} ${f(m[4])} ${f(m[5])}`;

const NUMBER = /[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g;
const numbers = (s: string | undefined) => (s ? (s.match(NUMBER) ?? []).map(Number) : []);

/** A length in CSS px; `%` is relative to `ref`. */
function length(v: string | undefined, ref = 0, fontSize = 16): number | undefined {
  if (v === undefined) return undefined;
  const m = /^\s*([-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)\s*(px|pt|pc|in|cm|mm|em|ex|rem|%)?/i.exec(v);
  if (!m) return undefined;
  const x = parseFloat(m[1]);
  switch ((m[2] ?? '').toLowerCase()) {
    case 'pt':
      return (x * 4) / 3;
    case 'pc':
      return x * 16;
    case 'in':
      return x * 96;
    case 'cm':
      return (x * 96) / 2.54;
    case 'mm':
      return (x * 96) / 25.4;
    case 'em':
      return x * fontSize;
    case 'rem':
      return x * 16;
    case 'ex':
      return (x * fontSize) / 2;
    case '%':
      return (x * ref) / 100;
    default:
      return x;
  }
}
/** The first length of a list attribute (`x="1 2 3"`). */
const first = (v: string | undefined, ref = 0, fs = 16) => (v === undefined ? undefined : length(v.trim().split(/[\s,]+/)[0], ref, fs));
const fraction = (v: string | undefined, dflt: number) => {
  if (v === undefined) return dflt;
  const x = parseFloat(v);
  if (!Number.isFinite(x)) return dflt;
  return Math.max(0, Math.min(1, v.trim().endsWith('%') ? x / 100 : x));
};

type RGB = [number, number, number];
interface Color {
  rgb: RGB;
  a: number;
}

const NAMED: Record<string, string> = {
  black: '000000',
  white: 'ffffff',
  red: 'ff0000',
  green: '008000',
  blue: '0000ff',
  gray: '808080',
  grey: '808080',
  silver: 'c0c0c0',
  lightgray: 'd3d3d3',
  lightgrey: 'd3d3d3',
  darkgray: 'a9a9a9',
  darkgrey: 'a9a9a9',
  dimgray: '696969',
  whitesmoke: 'f5f5f5',
  maroon: '800000',
  purple: '800080',
  fuchsia: 'ff00ff',
  magenta: 'ff00ff',
  lime: '00ff00',
  olive: '808000',
  yellow: 'ffff00',
  navy: '000080',
  teal: '008080',
  aqua: '00ffff',
  cyan: '00ffff',
  orange: 'ffa500',
  pink: 'ffc0cb',
  brown: 'a52a2a',
  gold: 'ffd700',
  steelblue: '4682b4',
  tomato: 'ff6347',
  crimson: 'dc143c',
  indigo: '4b0082',
  violet: 'ee82ee',
  coral: 'ff7f50',
  salmon: 'fa8072',
  darkblue: '00008b',
  darkred: '8b0000',
  darkgreen: '006400',
  lightblue: 'add8e6',
  lightgreen: '90ee90',
};

function hslToRgb(h: number, s: number, l: number): RGB {
  const k = (n: number) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const c = (n: number) => l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1));
  return [c(0), c(8), c(4)];
}

/** Parses a CSS color (hex, rgb[a], hsl[a], color(srgb), basic names, transparent). */
export function parseColor(input: string): Color | null {
  const s = input.trim().toLowerCase();
  if (s === 'transparent') return { rgb: [0, 0, 0], a: 0 };
  const named = NAMED[s];
  if (named) return parseColor(`#${named}`);
  if (s[0] === '#') {
    let h = s.slice(1);
    if (!/^[0-9a-f]+$/.test(h)) return null;
    if (h.length === 3 || h.length === 4) h = [...h].map((c) => c + c).join('');
    if (h.length !== 6 && h.length !== 8) return null;
    const v = (i: number) => parseInt(h.slice(i, i + 2), 16) / 255;
    return { rgb: [v(0), v(2), v(4)], a: h.length === 8 ? v(6) : 1 };
  }
  const m = /^(rgba?|hsla?|color)\(\s*(.*?)\s*\)$/.exec(s);
  if (!m) return null;
  let body = m[2];
  let space = 'srgb';
  if (m[1] === 'color') {
    const sp = /^([\w-]+)\s+(.*)$/.exec(body);
    if (!sp) return null;
    space = sp[1];
    body = sp[2];
  }
  const parts = body.split(/[\s,/]+/).filter(Boolean);
  if (parts.length < 3) return null;
  const alpha = parts[3] === undefined ? 1 : fraction(parts[3], 1);
  const val = (p: string, scale: number) => (p.endsWith('%') ? parseFloat(p) / 100 : parseFloat(p) / scale);
  let rgb: RGB;
  if (m[1].startsWith('rgb')) rgb = [val(parts[0], 255), val(parts[1], 255), val(parts[2], 255)];
  else if (m[1].startsWith('hsl')) rgb = hslToRgb(((parseFloat(parts[0]) % 360) + 360) % 360, val(parts[1], 100), val(parts[2], 100));
  else if (space === 'srgb' || space === 'display-p3') rgb = [val(parts[0], 1), val(parts[1], 1), val(parts[2], 1)];
  else return null;
  if (!rgb.every(Number.isFinite)) return null;
  return { rgb: rgb.map((v) => Math.max(0, Math.min(1, v))) as RGB, a: alpha };
}

type Paint = { kind: 'none' } | { kind: 'color'; color: Color } | { kind: 'url'; id: string; fallback: Paint };
const NONE: Paint = { kind: 'none' };
const BLACK: Color = { rgb: [0, 0, 0], a: 1 };

function parsePaint(v: string, current: Color): Paint {
  const s = v.trim();
  if (!s || s === 'none') return NONE;
  const u = /^url\(\s*['"]?#([^'")\s]+)['"]?\s*\)\s*(.*)$/.exec(s);
  if (u) return { kind: 'url', id: u[1], fallback: u[2] ? parsePaint(u[2], current) : NONE };
  if (s.toLowerCase() === 'currentcolor') return { kind: 'color', color: current };
  const c = parseColor(s);
  return c ? { kind: 'color', color: c } : NONE;
}

const fc = (c: RGB) => `${f(c[0])} ${f(c[1])} ${f(c[2])}`;

/* ------------------------------------------------------------------ transforms */

/** Parses an SVG `transform` list into a matrix `[a b c d e f]`. Unknown parts are ignored. */
export function parseSvgTransform(s: string | undefined): Matrix {
  let m: Matrix = IDENTITY;
  if (!s) return m;
  const re = /(matrix|translate|scale|rotate|skewX|skewY)\s*\(([^)]*)\)/g;
  for (let t = re.exec(s); t; t = re.exec(s)) {
    const a = numbers(t[2]);
    let k: Matrix | null = null;
    switch (t[1]) {
      case 'matrix':
        if (a.length >= 6) k = [a[0], a[1], a[2], a[3], a[4], a[5]];
        break;
      case 'translate':
        if (a.length) k = [1, 0, 0, 1, a[0], a[1] ?? 0];
        break;
      case 'scale':
        if (a.length) k = [a[0], 0, 0, a[1] ?? a[0], 0, 0];
        break;
      case 'rotate': {
        if (!a.length) break;
        const r = (a[0] * Math.PI) / 180;
        const c = Math.cos(r);
        const sn = Math.sin(r);
        k = [c, sn, -sn, c, 0, 0];
        if (a.length >= 3) k = mul(mul([1, 0, 0, 1, a[1], a[2]], k), [1, 0, 0, 1, -a[1], -a[2]]);
        break;
      }
      case 'skewX':
        if (a.length) k = [1, 0, Math.tan((a[0] * Math.PI) / 180), 1, 0, 0];
        break;
      case 'skewY':
        if (a.length) k = [1, Math.tan((a[0] * Math.PI) / 180), 0, 1, 0, 0];
        break;
    }
    if (k && k.every(Number.isFinite)) m = mul(m, k);
  }
  return m;
}

/* ------------------------------------------------------------------ paths */

/** A path segment in absolute coordinates: move, line, cubic, close, or an axis-aligned rectangle. */
export type PathSegment =
  | { t: 'M'; x: number; y: number }
  | { t: 'L'; x: number; y: number }
  | { t: 'C'; x1: number; y1: number; x2: number; y2: number; x: number; y: number }
  | { t: 'Z' }
  | { t: 'R'; x: number; y: number; w: number; h: number };

/** Appends the cubic Béziers of an SVG elliptical arc (endpoint parameterization) to `out`. */
function arcToCubics(x1: number, y1: number, rxIn: number, ryIn: number, angle: number, large: number, sweep: number, x2: number, y2: number, out: PathSegment[]): void {
  if (x1 === x2 && y1 === y2) return;
  let rx = Math.abs(rxIn);
  let ry = Math.abs(ryIn);
  if (rx === 0 || ry === 0) {
    out.push({ t: 'L', x: x2, y: y2 });
    return;
  }
  const phi = (angle * Math.PI) / 180;
  const cos = Math.cos(phi);
  const sin = Math.sin(phi);
  const dx = (x1 - x2) / 2;
  const dy = (y1 - y2) / 2;
  const xp = cos * dx + sin * dy;
  const yp = -sin * dx + cos * dy;
  const lambda = (xp * xp) / (rx * rx) + (yp * yp) / (ry * ry);
  if (lambda > 1) {
    rx *= Math.sqrt(lambda);
    ry *= Math.sqrt(lambda);
  }
  const num = rx * rx * ry * ry - rx * rx * yp * yp - ry * ry * xp * xp;
  const den = rx * rx * yp * yp + ry * ry * xp * xp;
  let coef = den === 0 ? 0 : Math.sqrt(Math.max(0, num / den));
  if (large === sweep) coef = -coef;
  const cxp = (coef * rx * yp) / ry;
  const cyp = (-coef * ry * xp) / rx;
  const cx = cos * cxp - sin * cyp + (x1 + x2) / 2;
  const cy = sin * cxp + cos * cyp + (y1 + y2) / 2;
  const ang = (ux: number, uy: number, vx: number, vy: number) => Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
  const ux = (xp - cxp) / rx;
  const uy = (yp - cyp) / ry;
  const t1 = ang(1, 0, ux, uy);
  let dt = ang(ux, uy, (-xp - cxp) / rx, (-yp - cyp) / ry);
  if (!sweep && dt > 0) dt -= 2 * Math.PI;
  else if (sweep && dt < 0) dt += 2 * Math.PI;
  const segs = Math.max(1, Math.ceil(Math.abs(dt) / (Math.PI / 2) - 1e-9));
  const step = dt / segs;
  const k = (4 / 3) * Math.tan(step / 4);
  const pt = (px: number, py: number): [number, number] => [cos * rx * px - sin * ry * py + cx, sin * rx * px + cos * ry * py + cy];
  let t = t1;
  for (let i = 0; i < segs; i++) {
    const c1 = Math.cos(t);
    const s1 = Math.sin(t);
    const c2 = Math.cos(t + step);
    const s2 = Math.sin(t + step);
    const [ax, ay] = pt(c1 - k * s1, s1 + k * c1);
    const [bx, by] = pt(c2 + k * s2, s2 - k * c2);
    const [ex, ey] = i === segs - 1 ? [x2, y2] : pt(c2, s2);
    out.push({ t: 'C', x1: ax, y1: ay, x2: bx, y2: by, x: ex, y: ey });
    t += step;
  }
}

/**
 * Parses SVG path data into absolute move / line / cubic / close segments: relative commands are
 * resolved, H/V become lines, S/Q/T become cubics and arcs are split into cubics of at most 90°.
 * Parsing stops at the first error (as browsers render up to it); a path not starting with M is empty.
 */
export function parseSvgPath(d: string | undefined): PathSegment[] {
  const out: PathSegment[] = [];
  if (!d) return out;
  const n = d.length;
  let i = 0;
  const NUM = /[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/y;
  const skip = () => {
    while (i < n) {
      const c = d.charCodeAt(i);
      if (isSpace(c) || c === 44) i++;
      else break;
    }
  };
  const num = (): number | null => {
    skip();
    NUM.lastIndex = i;
    const m = NUM.exec(d);
    if (!m) return null;
    i += m[0].length;
    const v = parseFloat(m[0]);
    return Number.isFinite(v) ? v : null;
  };
  const flag = (): number | null => {
    skip();
    const c = d[i];
    if (c !== '0' && c !== '1') return null;
    i++;
    return c === '1' ? 1 : 0;
  };
  let cx = 0;
  let cy = 0;
  let sx = 0;
  let sy = 0;
  let qx = 0; // last quadratic control
  let qy = 0;
  let kx = 0; // last cubic control
  let ky = 0;
  let prev = '';
  let cmd = '';
  let closed = false;
  const ensureStart = () => {
    if (closed) {
      out.push({ t: 'M', x: sx, y: sy });
      closed = false;
    }
  };
  for (;;) {
    skip();
    if (i >= n) break;
    const ch = d[i];
    if (/[A-Za-z]/.test(ch)) {
      cmd = ch;
      i++;
      if (!out.length && cmd !== 'M' && cmd !== 'm') break;
    } else if (!cmd || cmd === 'Z' || cmd === 'z') break;
    const rel = cmd === cmd.toLowerCase();
    const ox = rel ? cx : 0;
    const oy = rel ? cy : 0;
    const C = cmd.toUpperCase();
    if (C === 'Z') {
      if (out.length && out[out.length - 1].t !== 'Z') out.push({ t: 'Z' });
      cx = sx;
      cy = sy;
      closed = true;
      prev = 'Z';
      continue;
    }
    if (C === 'M') {
      const x = num();
      const y = num();
      if (x === null || y === null) break;
      cx = sx = x + ox;
      cy = sy = y + oy;
      out.push({ t: 'M', x: cx, y: cy });
      closed = false;
      cmd = rel ? 'l' : 'L';
      prev = 'M';
      continue;
    }
    if (C === 'L' || C === 'H' || C === 'V') {
      let x = cx;
      let y = cy;
      if (C === 'L') {
        const a = num();
        const b = num();
        if (a === null || b === null) break;
        x = a + ox;
        y = b + oy;
      } else {
        const a = num();
        if (a === null) break;
        if (C === 'H') x = a + ox;
        else y = a + oy;
      }
      ensureStart();
      out.push({ t: 'L', x, y });
      cx = x;
      cy = y;
      prev = 'L';
      continue;
    }
    if (C === 'C' || C === 'S') {
      let x1: number;
      let y1: number;
      if (C === 'C') {
        const a = num();
        const b = num();
        if (a === null || b === null) break;
        x1 = a + ox;
        y1 = b + oy;
      } else {
        x1 = prev === 'C' ? 2 * cx - kx : cx;
        y1 = prev === 'C' ? 2 * cy - ky : cy;
      }
      const v = [num(), num(), num(), num()];
      if (v.some((e) => e === null)) break;
      const x2 = v[0]! + ox;
      const y2 = v[1]! + oy;
      const x = v[2]! + ox;
      const y = v[3]! + oy;
      ensureStart();
      out.push({ t: 'C', x1, y1, x2, y2, x, y });
      kx = x2;
      ky = y2;
      cx = x;
      cy = y;
      prev = 'C';
      continue;
    }
    if (C === 'Q' || C === 'T') {
      let px: number;
      let py: number;
      if (C === 'Q') {
        const a = num();
        const b = num();
        if (a === null || b === null) break;
        px = a + ox;
        py = b + oy;
      } else {
        px = prev === 'Q' ? 2 * cx - qx : cx;
        py = prev === 'Q' ? 2 * cy - qy : cy;
      }
      const a = num();
      const b = num();
      if (a === null || b === null) break;
      const x = a + ox;
      const y = b + oy;
      ensureStart();
      out.push({ t: 'C', x1: cx + ((px - cx) * 2) / 3, y1: cy + ((py - cy) * 2) / 3, x2: x + ((px - x) * 2) / 3, y2: y + ((py - y) * 2) / 3, x, y });
      qx = px;
      qy = py;
      cx = x;
      cy = y;
      prev = 'Q';
      continue;
    }
    if (C === 'A') {
      const rx = num();
      const ry = num();
      const rot = num();
      const large = flag();
      const sweep = flag();
      const a = num();
      const b = num();
      if (rx === null || ry === null || rot === null || large === null || sweep === null || a === null || b === null) break;
      const x = a + ox;
      const y = b + oy;
      ensureStart();
      arcToCubics(cx, cy, rx, ry, rot, large, sweep, x, y, out);
      cx = x;
      cy = y;
      prev = 'A';
      continue;
    }
    break; // unknown command
  }
  return out;
}

const KAPPA = 0.5522847498307936;

function ellipseSegments(cx: number, cy: number, rx: number, ry: number): PathSegment[] {
  const kx = rx * KAPPA;
  const ky = ry * KAPPA;
  return [
    { t: 'M', x: cx + rx, y: cy },
    { t: 'C', x1: cx + rx, y1: cy + ky, x2: cx + kx, y2: cy + ry, x: cx, y: cy + ry },
    { t: 'C', x1: cx - kx, y1: cy + ry, x2: cx - rx, y2: cy + ky, x: cx - rx, y: cy },
    { t: 'C', x1: cx - rx, y1: cy - ky, x2: cx - kx, y2: cy - ry, x: cx, y: cy - ry },
    { t: 'C', x1: cx + kx, y1: cy - ry, x2: cx + rx, y2: cy - ky, x: cx + rx, y: cy },
    { t: 'Z' },
  ];
}

function roundRectSegments(x: number, y: number, w: number, h: number, rx: number, ry: number): PathSegment[] {
  const kx = rx * KAPPA;
  const ky = ry * KAPPA;
  const r = x + w;
  const b = y + h;
  return [
    { t: 'M', x: x + rx, y },
    { t: 'L', x: r - rx, y },
    { t: 'C', x1: r - rx + kx, y1: y, x2: r, y2: y + ry - ky, x: r, y: y + ry },
    { t: 'L', x: r, y: b - ry },
    { t: 'C', x1: r, y1: b - ry + ky, x2: r - rx + kx, y2: b, x: r - rx, y: b },
    { t: 'L', x: x + rx, y: b },
    { t: 'C', x1: x + rx - kx, y1: b, x2: x, y2: b - ry + ky, x, y: b - ry },
    { t: 'L', x, y: y + ry },
    { t: 'C', x1: x, y1: y + ry - ky, x2: x + rx - kx, y2: y, x: x + rx, y },
    { t: 'Z' },
  ];
}

/** PDF path operators for segments, optionally transformed by `m`. */
function pathOps(segs: PathSegment[], m?: Matrix): string {
  const out: string[] = [];
  const p = (x: number, y: number) => {
    if (!m) return `${f(x)} ${f(y)}`;
    const [a, b] = apply(m, x, y);
    return `${f(a)} ${f(b)}`;
  };
  for (const s of segs)
    switch (s.t) {
      case 'M':
        out.push(`${p(s.x, s.y)} m`);
        break;
      case 'L':
        out.push(`${p(s.x, s.y)} l`);
        break;
      case 'C':
        out.push(`${p(s.x1, s.y1)} ${p(s.x2, s.y2)} ${p(s.x, s.y)} c`);
        break;
      case 'Z':
        out.push('h');
        break;
      case 'R':
        if (!m) out.push(`${f(s.x)} ${f(s.y)} ${f(s.w)} ${f(s.h)} re`);
        else out.push(`${p(s.x, s.y)} m`, `${p(s.x + s.w, s.y)} l`, `${p(s.x + s.w, s.y + s.h)} l`, `${p(s.x, s.y + s.h)} l`, 'h');
        break;
    }
  return out.join('\n');
}

/** Bounding box of segments (control points included: conservative for curves). */
function segmentsBox(segs: PathSegment[]): { x: number; y: number; w: number; h: number } | null {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  const add = (x: number, y: number) => {
    x0 = Math.min(x0, x);
    y0 = Math.min(y0, y);
    x1 = Math.max(x1, x);
    y1 = Math.max(y1, y);
  };
  for (const s of segs) {
    if (s.t === 'Z') continue;
    if (s.t === 'R') {
      add(s.x, s.y);
      add(s.x + s.w, s.y + s.h);
    } else {
      add(s.x, s.y);
      if (s.t === 'C') {
        add(s.x1, s.y1);
        add(s.x2, s.y2);
      }
    }
  }
  return x0 <= x1 && y0 <= y1 ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null;
}

/* ------------------------------------------------------------------ fonts */

// Advance widths (1/1000 em) of the standard Helvetica and Helvetica-Bold fonts for WinAnsi codes 32..126.
const HELVETICA = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667,
  556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722,
  500, 500, 500, 334, 260, 334, 584,
];
const HELVETICA_BOLD = [
  278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 333, 333, 584, 584, 584, 611, 975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722,
  611, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556, 333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611, 611, 611, 389, 556, 333, 611, 556, 778,
  556, 556, 500, 389, 280, 389, 584,
];
// Codes 128..255: a width ("regular/bold" when they differ) or the ASCII letter an accented glyph shares its width with.
const HIGH =
  '556,278,222/278,556,333/500,1000,556,556,333,1000,S,333,1000,278,Z,278,278,222/278,222/278,333/500,333/500,350,556,1000,333,1000,s,333,944,278,z,Y,' +
  '278,333,556,556,556,556,260/280,556,333,737,370,556,584,333,737,333,400,584,333,333,333,556/611,537/556,278,333,333,365,556,834,834,834,611,' +
  'A,A,A,A,A,A,1000,C,E,E,E,E,278,278,278,278,722,N,O,O,O,O,O,584,778,U,U,U,U,Y,667,611,' +
  'a,a,a,a,a,a,889,c,e,e,e,e,278,278,278,278,556/611,n,o,o,o,o,o,584,611,u,u,u,u,y,556/611,y';

function widthTable(low: number[], bold: boolean): Uint16Array {
  const t = new Uint16Array(256).fill(278);
  for (let c = 32; c < 127; c++) t[c] = low[c - 32];
  HIGH.split(',').forEach((e, i) => {
    const code = 128 + i;
    if (/^\d/.test(e)) {
      const [r, b] = e.split('/');
      t[code] = Number(bold && b ? b : r);
    } else t[code] = low[e.charCodeAt(0) - 32];
  });
  return t;
}
const WIDTHS = { regular: widthTable(HELVETICA, false), bold: widthTable(HELVETICA_BOLD, true) };

// Unicode code points of the WinAnsi codes 128..159, plus a few stand-ins for common typographic characters.
const WIN_ANSI: Record<number, number> = {
  0x20ac: 128,
  0x201a: 130,
  0x0192: 131,
  0x201e: 132,
  0x2026: 133,
  0x2020: 134,
  0x2021: 135,
  0x02c6: 136,
  0x2030: 137,
  0x0160: 138,
  0x2039: 139,
  0x0152: 140,
  0x017d: 142,
  0x2018: 145,
  0x2019: 146,
  0x201c: 147,
  0x201d: 148,
  0x2022: 149,
  0x2013: 150,
  0x2014: 151,
  0x02dc: 152,
  0x2122: 153,
  0x0161: 154,
  0x203a: 155,
  0x0153: 156,
  0x017e: 158,
  0x0178: 159,
  // Minus sign and hyphens (number formatting uses U+2212), and the narrow spaces some locales group digits with.
  0x2212: 45,
  0x2010: 45,
  0x2011: 45,
  0x2002: 32,
  0x2003: 32,
  0x2007: 32,
  0x2009: 32,
  0x200a: 32,
  0x202f: 32,
};
const ZERO_WIDTH = new Set([0x200b, 0x200c, 0x200d, 0x2060, 0xfeff]);

/** Text as WinAnsi codes; characters outside it become '?'. */
function winAnsi(s: string): number[] {
  const out: number[] = [];
  for (const ch of s) {
    const cp = ch.codePointAt(0)!;
    if ((cp >= 32 && cp < 127) || (cp >= 160 && cp <= 255)) out.push(cp);
    else if (cp === 9 || cp === 10 || cp === 13) out.push(32);
    else if (ZERO_WIDTH.has(cp)) continue;
    else out.push(WIN_ANSI[cp] ?? 63);
  }
  return out;
}

/** A PDF literal string of byte codes: ( ) \ escaped, non-printable bytes as octal. */
function pdfString(codes: number[]): string {
  let s = '(';
  for (const c of codes) {
    if (c === 40 || c === 41 || c === 92) s += `\\${String.fromCharCode(c)}`;
    else if (c < 32 || c > 126) s += `\\${c.toString(8).padStart(3, '0')}`;
    else s += String.fromCharCode(c);
  }
  return `${s})`;
}

/** A PDF text string (document metadata): ASCII as a literal, anything else as UTF-16BE. */
function pdfTextString(s: string): string {
  if (/^[\x20-\x7e]*$/.test(s)) return pdfString([...s].map((c) => c.charCodeAt(0)));
  let hex = 'FEFF';
  for (let i = 0; i < s.length; i++) hex += s.charCodeAt(i).toString(16).padStart(4, '0').toUpperCase();
  return `<${hex}>`;
}

/* ------------------------------------------------------------------ images */

function base64Bytes(s: string): Uint8Array {
  const clean = s.replace(/[^A-Za-z0-9+/_-]/g, '');
  const out = new Uint8Array(Math.floor((clean.length * 3) / 4));
  const val = (c: number) => (c >= 65 && c <= 90 ? c - 65 : c >= 97 && c <= 122 ? c - 71 : c >= 48 && c <= 57 ? c + 4 : c === 43 || c === 45 ? 62 : 63);
  let o = 0;
  let acc = 0;
  let bits = 0;
  for (let i = 0; i < clean.length; i++) {
    acc = (acc << 6) | val(clean.charCodeAt(i));
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[o++] = (acc >> bits) & 255;
    }
  }
  return out.subarray(0, o);
}

function dataUrl(href: string): { mime: string; bytes: Uint8Array } | null {
  const m = /^data:([^;,]*)((?:;[^;,]*)*),([\s\S]*)$/.exec(href.trim());
  if (!m) return null;
  if (/;base64/i.test(m[2])) return { mime: m[1].toLowerCase(), bytes: base64Bytes(m[3]) };
  try {
    const s = decodeURIComponent(m[3]);
    return { mime: m[1].toLowerCase(), bytes: Uint8Array.from(s, (c) => c.charCodeAt(0) & 255) };
  } catch {
    return null;
  }
}

function jpegInfo(b: Uint8Array): { w: number; h: number; comps: number } | null {
  if (b[0] !== 0xff || b[1] !== 0xd8) return null;
  let i = 2;
  while (i + 9 < b.length) {
    if (b[i] !== 0xff) {
      i++;
      continue;
    }
    const m = b[i + 1];
    if (m === 0xff) {
      i++;
      continue;
    }
    if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) {
      i += 2;
      continue;
    }
    if ((m >= 0xc0 && m <= 0xc3) || (m >= 0xc5 && m <= 0xc7) || (m >= 0xc9 && m <= 0xcb) || (m >= 0xcd && m <= 0xcf))
      return { h: (b[i + 5] << 8) | b[i + 6], w: (b[i + 7] << 8) | b[i + 8], comps: b[i + 9] };
    i += 2 + ((b[i + 2] << 8) | b[i + 3]);
  }
  return null;
}

interface PngInfo {
  w: number;
  h: number;
  depth: number;
  ctype: number;
  interlace: number;
  palette?: Uint8Array;
  trns?: Uint8Array;
  idat: Uint8Array;
}

function pngInfo(b: Uint8Array): PngInfo | null {
  const sig = [137, 80, 78, 71, 13, 10, 26, 10];
  if (b.length < 33 || sig.some((v, i) => b[i] !== v)) return null;
  const u32 = (i: number) => ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;
  let info: PngInfo | null = null;
  const idat: Uint8Array[] = [];
  let i = 8;
  while (i + 8 <= b.length) {
    const len = u32(i);
    const type = String.fromCharCode(b[i + 4], b[i + 5], b[i + 6], b[i + 7]);
    const data = b.subarray(i + 8, Math.min(b.length, i + 8 + len));
    if (type === 'IHDR' && data.length >= 13)
      info = { w: u32(i + 8), h: u32(i + 12), depth: data[8], ctype: data[9], interlace: data[12], idat: new Uint8Array() };
    else if (type === 'PLTE' && info) info.palette = data;
    else if (type === 'tRNS' && info) info.trns = data;
    else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') break;
    i += 12 + len;
  }
  if (!info || !info.w || !info.h) return null;
  info.idat = concat(idat);
  return info;
}

const PNG_CHANNELS: Record<number, number> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };

/** PNG that PDF can take as is (its zlib data with PNG predictors): no alpha, no transparency key, not interlaced. */
const pngDirect = (p: PngInfo) => p.interlace === 0 && !p.trns && ((p.ctype === 0 && p.depth <= 8) || (p.ctype === 2 && p.depth === 8) || (p.ctype === 3 && p.depth <= 8 && !!p.palette));

/** Decoded pixels: RGB, and alpha when not fully opaque. */
interface DecodedImage {
  w: number;
  h: number;
  rgb: Uint8Array;
  alpha: Uint8Array | null;
}

/** Reverses the PNG row filters of inflated image data. */
function unfilterPng(data: Uint8Array, h: number, stride: number, bpp: number): Uint8Array | null {
  const out = new Uint8Array(stride * h);
  let p = 0;
  for (let y = 0; y < h; y++) {
    if (p + 1 + stride > data.length) return null;
    const ft = data[p++];
    const row = y * stride;
    const up = row - stride;
    for (let x = 0; x < stride; x++) {
      const raw = data[p++];
      const a = x >= bpp ? out[row + x - bpp] : 0;
      const b = y > 0 ? out[up + x] : 0;
      const c = x >= bpp && y > 0 ? out[up + x - bpp] : 0;
      let v: number;
      switch (ft) {
        case 0:
          v = raw;
          break;
        case 1:
          v = raw + a;
          break;
        case 2:
          v = raw + b;
          break;
        case 3:
          v = raw + ((a + b) >> 1);
          break;
        case 4: {
          const pa = Math.abs(b - c);
          const pb = Math.abs(a - c);
          const pc = Math.abs(a + b - 2 * c);
          v = raw + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c);
          break;
        }
        default:
          return null;
      }
      out[row + x] = v & 255;
    }
  }
  return out;
}

/** Turns inflated PNG data into RGB + alpha (any colour type, 1 to 16 bits; not interlaced). */
function decodePng(p: PngInfo, inflated: Uint8Array): DecodedImage | null {
  const ch = PNG_CHANNELS[p.ctype];
  if (!ch || p.interlace !== 0 || ![1, 2, 4, 8, 16].includes(p.depth)) return null;
  const bitsPerPixel = ch * p.depth;
  const stride = Math.ceil((p.w * bitsPerPixel) / 8);
  const px = unfilterPng(inflated, p.h, stride, Math.max(1, bitsPerPixel >> 3));
  if (!px) return null;
  const n = p.w * p.h;
  const rgb = new Uint8Array(n * 3);
  const alpha = new Uint8Array(n).fill(255);
  const maxv = (1 << Math.min(p.depth, 8)) - 1;
  const sample = (row: number, idx: number): number => {
    if (p.depth === 8) return px[row + idx];
    if (p.depth === 16) return px[row + idx * 2];
    const bit = idx * p.depth;
    return (px[row + (bit >> 3)] >> (8 - p.depth - (bit & 7))) & maxv;
  };
  const raw16 = (row: number, idx: number) => (p.depth === 16 ? (px[row + idx * 2] << 8) | px[row + idx * 2 + 1] : sample(row, idx));
  const key = p.trns && p.ctype !== 3 ? Array.from({ length: p.trns.length >> 1 }, (_, i) => (p.trns![i * 2] << 8) | p.trns![i * 2 + 1]) : null;
  const scale = (v: number) => (p.depth >= 8 ? v : Math.round((v * 255) / maxv));
  let opaque = true;
  for (let y = 0; y < p.h; y++) {
    const row = y * stride;
    for (let x = 0; x < p.w; x++) {
      const o = y * p.w + x;
      const base = x * ch;
      let r: number;
      let g: number;
      let b: number;
      let a = 255;
      if (p.ctype === 3) {
        const idx = sample(row, base);
        r = p.palette?.[idx * 3] ?? 0;
        g = p.palette?.[idx * 3 + 1] ?? 0;
        b = p.palette?.[idx * 3 + 2] ?? 0;
        if (p.trns && idx < p.trns.length) a = p.trns[idx];
      } else if (p.ctype === 0 || p.ctype === 4) {
        r = g = b = scale(sample(row, base));
        if (p.ctype === 4) a = sample(row, base + 1);
        else if (key && raw16(row, base) === key[0]) a = 0;
      } else {
        r = sample(row, base);
        g = sample(row, base + 1);
        b = sample(row, base + 2);
        if (p.ctype === 6) a = sample(row, base + 3);
        else if (key && key.length >= 3 && raw16(row, base) === key[0] && raw16(row, base + 1) === key[1] && raw16(row, base + 2) === key[2]) a = 0;
      }
      rgb[o * 3] = r;
      rgb[o * 3 + 1] = g;
      rgb[o * 3 + 2] = b;
      alpha[o] = a;
      if (a !== 255) opaque = false;
    }
  }
  return { w: p.w, h: p.h, rgb, alpha: opaque ? null : alpha };
}

/* ------------------------------------------------------------------ PDF objects */

type PdfObject = { body: string } | { dict: string; data: Uint8Array; filtered: boolean };

function concat(parts: Uint8Array[]): Uint8Array {
  let len = 0;
  for (const p of parts) len += p.length;
  const out = new Uint8Array(len);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

/** ASCII / Latin-1 string to bytes. */
function bytes(s: string): Uint8Array {
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i) & 255;
  return out;
}

class PdfFile {
  readonly objects: PdfObject[] = [];
  alloc(): number {
    this.objects.push({ body: 'null' });
    return this.objects.length;
  }
  set(id: number, obj: PdfObject): void {
    this.objects[id - 1] = obj;
  }
  add(obj: PdfObject): number {
    const id = this.alloc();
    this.set(id, obj);
    return id;
  }
  stream(dict: string, data: string | Uint8Array, filtered = false): number {
    return this.add({ dict, data: typeof data === 'string' ? bytes(data) : data, filtered });
  }

  /** Writes the file: header, objects, cross-reference table and trailer. Object 1 is the catalog. */
  serialize(info?: number): Uint8Array {
    const parts: Uint8Array[] = [];
    let offset = 0;
    const push = (b: Uint8Array) => {
      parts.push(b);
      offset += b.length;
    };
    push(bytes('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n'));
    const offsets: number[] = [];
    this.objects.forEach((o, i) => {
      offsets.push(offset);
      if ('body' in o) push(bytes(`${i + 1} 0 obj\n${o.body}\nendobj\n`));
      else {
        const dict = o.dict ? ` ${o.dict}` : '';
        push(bytes(`${i + 1} 0 obj\n<< /Length ${o.data.length}${dict} >>\nstream\n`));
        push(o.data);
        push(bytes('\nendstream\nendobj\n'));
      }
    });
    const xref = offset;
    let table = `xref\n0 ${this.objects.length + 1}\n0000000000 65535 f \n`;
    for (const o of offsets) table += `${String(o).padStart(10, '0')} 00000 n \n`;
    table += `trailer\n<< /Size ${this.objects.length + 1} /Root 1 0 R${info ? ` /Info ${info} 0 R` : ''} >>\nstartxref\n${xref}\n%%EOF\n`;
    push(bytes(table));
    return concat(parts);
  }
}

/* ------------------------------------------------------------------ style */

interface Style {
  fill: Paint;
  stroke: Paint;
  fillOpacity: number;
  strokeOpacity: number;
  /** Product of the `opacity` of this element and its ancestors (group opacity, applied per element). */
  opacity: number;
  strokeWidth: number;
  dash: number[];
  dashOffset: number;
  cap: number;
  join: number;
  miter: number;
  evenOdd: boolean;
  clipEvenOdd: boolean;
  fontSize: number;
  bold: boolean;
  italic: boolean;
  mono: boolean;
  anchor: 'start' | 'middle' | 'end';
  baseline: string;
  letterSpacing: number;
  visible: boolean;
  color: Color;
  preserve: boolean;
}

const BASE_STYLE: Style = {
  fill: { kind: 'color', color: BLACK },
  stroke: NONE,
  fillOpacity: 1,
  strokeOpacity: 1,
  opacity: 1,
  strokeWidth: 1,
  dash: [],
  dashOffset: 0,
  cap: 0,
  join: 0,
  miter: 4,
  evenOdd: false,
  clipEvenOdd: false,
  fontSize: 16,
  bold: false,
  italic: false,
  mono: false,
  anchor: 'start',
  baseline: 'auto',
  letterSpacing: 0,
  visible: true,
  color: BLACK,
  preserve: false,
};

function computeStyle(el: XmlElement, parent: Style, vp: { w: number; h: number }): Style {
  const s: Style = { ...parent };
  let v: string | undefined;
  if ((v = prop(el, 'color'))) s.color = parseColor(v) ?? s.color;
  if ((v = prop(el, 'fill')) !== undefined) s.fill = parsePaint(v, s.color);
  if ((v = prop(el, 'stroke')) !== undefined) s.stroke = parsePaint(v, s.color);
  if ((v = prop(el, 'fill-opacity')) !== undefined) s.fillOpacity = fraction(v, 1);
  if ((v = prop(el, 'stroke-opacity')) !== undefined) s.strokeOpacity = fraction(v, 1);
  if ((v = prop(el, 'opacity')) !== undefined) s.opacity = parent.opacity * fraction(v, 1);
  if ((v = prop(el, 'font-size')) !== undefined) {
    const named: Record<string, number> = { small: 13, medium: 16, large: 18, 'x-small': 10, 'x-large': 24, smaller: parent.fontSize / 1.2, larger: parent.fontSize * 1.2 };
    s.fontSize = named[v] ?? length(v, parent.fontSize, parent.fontSize) ?? s.fontSize;
  }
  if ((v = prop(el, 'stroke-width')) !== undefined) s.strokeWidth = Math.max(0, length(v, Math.hypot(vp.w, vp.h) / Math.SQRT2, s.fontSize) ?? s.strokeWidth);
  if ((v = prop(el, 'stroke-dasharray')) !== undefined) {
    const d = v === 'none' ? [] : v.split(/[\s,]+/).filter(Boolean).map((x) => length(x, 0, s.fontSize) ?? NaN);
    s.dash = d.some((x) => !(x >= 0)) || d.every((x) => x === 0) ? [] : d.length % 2 ? [...d, ...d] : d;
  }
  if ((v = prop(el, 'stroke-dashoffset')) !== undefined) s.dashOffset = length(v, 0, s.fontSize) ?? 0;
  if ((v = prop(el, 'stroke-linecap')) !== undefined) s.cap = v === 'round' ? 1 : v === 'square' ? 2 : 0;
  if ((v = prop(el, 'stroke-linejoin')) !== undefined) s.join = v === 'round' ? 1 : v === 'bevel' ? 2 : 0;
  if ((v = prop(el, 'stroke-miterlimit')) !== undefined) s.miter = Math.max(1, parseFloat(v) || 4);
  if ((v = prop(el, 'fill-rule')) !== undefined) s.evenOdd = v === 'evenodd';
  if ((v = prop(el, 'clip-rule')) !== undefined) s.clipEvenOdd = v === 'evenodd';
  if ((v = prop(el, 'font-weight')) !== undefined) s.bold = v === 'bold' || v === 'bolder' ? true : v === 'normal' || v === 'lighter' ? false : (parseFloat(v) || 400) >= 600;
  if ((v = prop(el, 'font-style')) !== undefined) s.italic = v === 'italic' || v.startsWith('oblique');
  if ((v = prop(el, 'font-family')) !== undefined) s.mono = /mono|courier|consolas|menlo/i.test(v);
  if ((v = prop(el, 'text-anchor')) !== undefined) s.anchor = v === 'middle' || v === 'end' ? v : 'start';
  if ((v = prop(el, 'dominant-baseline') ?? prop(el, 'alignment-baseline')) !== undefined) s.baseline = v;
  if ((v = prop(el, 'letter-spacing')) !== undefined) s.letterSpacing = v === 'normal' ? 0 : (length(v, 0, s.fontSize) ?? 0);
  if ((v = prop(el, 'visibility')) !== undefined) s.visible = v !== 'hidden' && v !== 'collapse';
  if ((v = el.attrs['xml:space']) !== undefined) s.preserve = v === 'preserve';
  return s;
}

/** Offset (em) from the alphabetic baseline to where `dominant-baseline` puts the y coordinate (approximate, Helvetica metrics). */
function baselineShift(b: string): number {
  switch (b) {
    case 'central':
    case 'mathematical':
      return 0.35;
    case 'middle':
      return 0.27;
    case 'hanging':
      return 0.75;
    case 'text-before-edge':
    case 'text-top':
    case 'before-edge':
      return 0.9;
    case 'text-after-edge':
    case 'text-bottom':
    case 'after-edge':
    case 'ideographic':
      return -0.21;
    default:
      return 0;
  }
}

/** The viewBox → viewport transform of `preserveAspectRatio`. */
function viewBoxMatrix(vb: number[] | null, w: number, h: number, par: string | undefined): Matrix {
  if (!vb || vb[2] <= 0 || vb[3] <= 0) return IDENTITY;
  let sx = w / vb[2];
  let sy = h / vb[3];
  const p = (par ?? 'xMidYMid meet').trim().split(/\s+/);
  const align = p[0] === 'defer' ? (p[1] ?? 'xMidYMid') : p[0];
  const slice = p.includes('slice');
  let tx = -vb[0] * sx;
  let ty = -vb[1] * sy;
  if (align !== 'none') {
    const s = slice ? Math.max(sx, sy) : Math.min(sx, sy);
    sx = sy = s;
    const ax = /xMid/.test(align) ? 0.5 : /xMax/.test(align) ? 1 : 0;
    const ay = /YMid/.test(align) ? 0.5 : /YMax/.test(align) ? 1 : 0;
    tx = -vb[0] * s + (w - vb[2] * s) * ax;
    ty = -vb[1] * s + (h - vb[3] * s) * ay;
  }
  return [sx, 0, 0, sy, tx, ty];
}

const parseViewBox = (v: string | undefined) => {
  const n = numbers(v);
  return n.length === 4 && n[2] > 0 && n[3] > 0 ? n : null;
};

/* ------------------------------------------------------------------ the converter */

interface Gradient {
  linear: boolean;
  bbox: boolean;
  transform: Matrix;
  coords: number[];
  stops: { o: number; rgb: RGB; a: number }[];
}

type Viewport = { w: number; h: number };

const SKIP = new Set(['defs', 'clipPath', 'linearGradient', 'radialGradient', 'style', 'title', 'desc', 'metadata', 'symbol', 'marker', 'mask', 'pattern', 'filter', 'foreignObject', 'script', 'stop']);
const SHAPES = new Set(['rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'path']);

class Converter {
  readonly pdf = new PdfFile();
  private readonly ids = new Map<string, XmlElement>();
  private readonly fonts = new Map<string, { name: string; id: number }>();
  private readonly gstates = new Map<string, string>();
  private readonly gsRefs: string[] = [];
  private readonly shadings: string[] = [];
  private readonly xobjects: string[] = [];
  private readonly gradientShadings = new Map<string, { color: string; alpha: number | null }>();
  /** Pattern tiles drawn as form XObjects, by pattern id and opacity. */
  private readonly patternForms = new Map<string, string>();
  private readonly images = new Map<string, { name: string; w: number; h: number } | 'placeholder' | null>();
  private useDepth = 0;
  readonly resources: number;

  constructor(
    root: XmlElement,
    private readonly decoded: Map<string, DecodedImage>,
  ) {
    const walk = (el: XmlElement) => {
      const id = el.attrs.id;
      if (id && !this.ids.has(id)) this.ids.set(id, el);
      for (const c of el.children) if (isEl(c)) walk(c);
    };
    walk(root);
    // Object 1 is the catalog, 2 the page tree, 3 the shared resources (filled in at the end).
    this.pdf.alloc();
    this.pdf.alloc();
    this.resources = this.pdf.alloc();
  }

  /* -------- resources */

  private font(s: Style): string {
    const base = s.mono
      ? `Courier${s.bold ? (s.italic ? '-BoldOblique' : '-Bold') : s.italic ? '-Oblique' : ''}`
      : `Helvetica${s.bold ? (s.italic ? '-BoldOblique' : '-Bold') : s.italic ? '-Oblique' : ''}`;
    let font = this.fonts.get(base);
    if (!font) {
      const id = this.pdf.add({ body: `<< /Type /Font /Subtype /Type1 /BaseFont /${base} /Encoding /WinAnsiEncoding >>` });
      font = { name: `F${this.fonts.size + 1}`, id };
      this.fonts.set(base, font);
    }
    return font.name;
  }

  private gs(fillAlpha: number, strokeAlpha: number): string {
    if (fillAlpha >= 1 && strokeAlpha >= 1) return '';
    const key = `/ca ${f(fillAlpha)} /CA ${f(strokeAlpha)}`;
    let name = this.gstates.get(key);
    if (!name) {
      name = this.addGs(`<< /Type /ExtGState ${key} >>`);
      this.gstates.set(key, name);
    }
    return `/${name} gs`;
  }

  private addGs(body: string): string {
    const name = `GS${this.gsRefs.length + 1}`;
    this.gsRefs.push(`/${name} ${this.pdf.add({ body })} 0 R`);
    return name;
  }

  private shading(body: string): string {
    const name = `Sh${this.shadings.length + 1}`;
    this.shadings.push(`/${name} ${this.pdf.add({ body })} 0 R`);
    return name;
  }

  xobject(id: number, prefix: 'Im' | 'Fm'): string {
    const name = `${prefix}${this.xobjects.length + 1}`;
    this.xobjects.push(`/${name} ${id} 0 R`);
    return name;
  }

  /** Writes the shared resource dictionary (call after drawing). */
  finishResources(): void {
    const parts = ['/ProcSet [/PDF /Text /ImageB /ImageC /ImageI]'];
    if (this.fonts.size) parts.push(`/Font << ${[...this.fonts.values()].map((x) => `/${x.name} ${x.id} 0 R`).join(' ')} >>`);
    if (this.gsRefs.length) parts.push(`/ExtGState << ${this.gsRefs.join(' ')} >>`);
    if (this.shadings.length) parts.push(`/Shading << ${this.shadings.join(' ')} >>`);
    if (this.xobjects.length) parts.push(`/XObject << ${this.xobjects.join(' ')} >>`);
    this.pdf.set(this.resources, { body: `<< ${parts.join(' ')} >>` });
  }

  /* -------- gradients */

  private gradient(id: string, vp: Viewport): Gradient | null {
    const chain: XmlElement[] = [];
    for (let el = this.ids.get(id); el && chain.length < 8 && !chain.includes(el); ) {
      if (el.name !== 'linearGradient' && el.name !== 'radialGradient') break;
      chain.push(el);
      const href = el.attrs.href ?? el.attrs['xlink:href'];
      el = href?.startsWith('#') ? this.ids.get(href.slice(1)) : undefined;
    }
    if (!chain.length) return null;
    const get = (a: string) => chain.find((e) => e.attrs[a] !== undefined)?.attrs[a];
    const linear = chain[0].name === 'linearGradient';
    const bbox = get('gradientUnits') !== 'userSpaceOnUse';
    const coord = (a: string, dflt: string, ref: number) => {
      const v = get(a) ?? dflt;
      if (bbox) return v.trim().endsWith('%') ? parseFloat(v) / 100 : parseFloat(v);
      return length(v, ref) ?? 0;
    };
    const diag = Math.hypot(vp.w, vp.h) / Math.SQRT2;
    let coords: number[];
    if (linear) coords = [coord('x1', '0%', vp.w), coord('y1', '0%', vp.h), coord('x2', '100%', vp.w), coord('y2', '0%', vp.h)];
    else {
      const cx = coord('cx', '50%', vp.w);
      const cy = coord('cy', '50%', vp.h);
      coords = [get('fx') !== undefined ? coord('fx', '50%', vp.w) : cx, get('fy') !== undefined ? coord('fy', '50%', vp.h) : cy, coord('fr', '0%', diag), cx, cy, coord('r', '50%', diag)];
    }
    if (!coords.every(Number.isFinite)) return null;
    const holder = chain.find((e) => e.children.some((c) => isEl(c) && c.name === 'stop'));
    const stops: Gradient['stops'] = [];
    let last = 0;
    for (const c of holder?.children ?? []) {
      if (!isEl(c) || c.name !== 'stop') continue;
      const o = Math.max(last, fraction(c.attrs.offset, 0));
      last = o;
      const sc = prop(c, 'stop-color');
      const col = sc === undefined ? BLACK : sc.toLowerCase() === 'currentcolor' ? (parseColor(prop(c, 'color') ?? '') ?? BLACK) : (parseColor(sc) ?? BLACK);
      stops.push({ o, rgb: col.rgb, a: col.a * fraction(prop(c, 'stop-opacity'), 1) });
    }
    if (!stops.length) return null;
    return { linear, bbox, transform: parseSvgTransform(get('gradientTransform')), coords, stops };
  }

  private static average(g: Gradient): Color {
    const n = g.stops.length;
    const sum = (k: number) => g.stops.reduce((t, s) => t + s.rgb[k], 0) / n;
    return { rgb: [sum(0), sum(1), sum(2)], a: g.stops.reduce((t, s) => t + s.a, 0) / n };
  }

  /** An axial / radial shading through the stops' colors or opacities. */
  private shadingBody(g: Gradient, values: (s: Gradient['stops'][number]) => number[], space: string): string {
    const s = [...g.stops];
    if (s[0].o > 0) s.unshift({ ...s[0], o: 0 });
    if (s[s.length - 1].o < 1) s.push({ ...s[s.length - 1], o: 1 });
    if (s.length === 1) s.push({ ...s[0], o: 1 });
    const fn = (a: (typeof s)[number], b: (typeof s)[number]) => `<< /FunctionType 2 /Domain [0 1] /C0 [${values(a).map((v) => f(v)).join(' ')}] /C1 [${values(b).map((v) => f(v)).join(' ')}] /N 1 >>`;
    let func: string;
    if (s.length === 2) func = fn(s[0], s[1]);
    else {
      const fns: string[] = [];
      const bounds: number[] = [];
      for (let i = 0; i < s.length - 1; i++) fns.push(fn(s[i], s[i + 1]));
      for (let i = 1; i < s.length - 1; i++) bounds.push(Math.min(1, Math.max(s[i].o, (bounds[i - 2] ?? 0) + 1e-5)));
      func = `<< /FunctionType 3 /Domain [0 1] /Functions [${fns.join(' ')}] /Bounds [${bounds.map((v) => f(v, 5)).join(' ')}] /Encode [${fns.map(() => '0 1').join(' ')}] >>`;
    }
    const type = g.linear ? 2 : 3;
    return `<< /ShadingType ${type} /ColorSpace /${space} /Coords [${g.coords.map((v) => f(v, 5)).join(' ')}] /Function ${func} /Extend [true true] >>`;
  }

  /** Fills `segs` with a gradient: clip to the shape, then paint the shading (opacity through a soft mask). */
  private gradientFill(segs: PathSegment[], g: Gradient, id: string, alpha: number, evenOdd: boolean, out: string[]): void {
    const box = segmentsBox(segs);
    if (!box) return;
    let sh = this.gradientShadings.get(id);
    if (!sh) {
      const varying = g.stops.some((s) => s.a !== g.stops[0].a);
      sh = { color: this.shading(this.shadingBody(g, (s) => s.rgb, 'DeviceRGB')), alpha: null };
      if (varying) sh.alpha = this.pdf.add({ body: this.shadingBody(g, (s) => [s.a], 'DeviceGray') });
      this.gradientShadings.set(id, sh);
    }
    const unit: Matrix = g.bbox ? [box.w || 1, 0, 0, box.h || 1, box.x, box.y] : IDENTITY;
    const m = mul(unit, g.transform);
    const constAlpha = alpha * (sh.alpha ? 1 : g.stops[0].a);
    out.push('q', `${pathOps(segs)}\n${evenOdd ? 'W*' : 'W'} n`);
    if (sh.alpha) {
      const form = this.pdf.stream(
        `/Type /XObject /Subtype /Form /BBox [${f(box.x - 1)} ${f(box.y - 1)} ${f(box.x + box.w + 1)} ${f(box.y + box.h + 1)}] /Group << /S /Transparency /CS /DeviceGray >> /Resources << /Shading << /Sa ${sh.alpha} 0 R >> >>`,
        `${isIdentity(m) ? '' : `${fm(m)} cm `}/Sa sh`,
      );
      out.push(`/${this.addGs(`<< /Type /ExtGState /ca ${f(constAlpha)} /SMask << /S /Luminosity /G ${form} 0 R >> >>`)} gs`);
    } else {
      const g2 = this.gs(constAlpha, 1);
      if (g2) out.push(g2);
    }
    if (!isIdentity(m)) out.push(`${fm(m)} cm`);
    out.push(`/${sh.color} sh`, 'Q');
  }

  /* -------- patterns */

  /** The `<pattern>` element a paint refers to, if any. */
  private patternOf(p: Paint): XmlElement | null {
    if (p.kind !== 'url') return null;
    const el = this.ids.get(p.id);
    return el && el.name === 'pattern' ? el : null;
  }

  /**
   * Fills `segs` with a pattern: clip to the shape, then draw the tile (a form XObject, which clips to its
   * box) at every tile position covering the shape. `patternUnits` and `patternTransform` are honored;
   * `viewBox`, `patternContentUnits="objectBoundingBox"` and `href` inheritance are not.
   */
  private patternFill(segs: PathSegment[], el: XmlElement, alpha: number, evenOdd: boolean, vp: Viewport, out: string[]): boolean {
    const box = segmentsBox(segs);
    if (!box) return false;
    const a = el.attrs;
    let x: number;
    let y: number;
    let w: number;
    let h: number;
    if (a.patternUnits === 'userSpaceOnUse') {
      x = length(a.x, vp.w) ?? 0;
      y = length(a.y, vp.h) ?? 0;
      w = length(a.width, vp.w) ?? 0;
      h = length(a.height, vp.h) ?? 0;
    } else {
      x = box.x + fraction(a.x, 0) * box.w;
      y = box.y + fraction(a.y, 0) * box.h;
      w = fraction(a.width, 0) * box.w;
      h = fraction(a.height, 0) * box.h;
    }
    if (!(w > 0 && h > 0) || !Number.isFinite(x + y)) return false;
    const pt = parseSvgTransform(a.patternTransform);
    const inv = invert(pt);
    if (!inv) return false;
    // The shape's box in pattern space gives the tiles to draw.
    const corners = [apply(inv, box.x, box.y), apply(inv, box.x + box.w, box.y), apply(inv, box.x, box.y + box.h), apply(inv, box.x + box.w, box.y + box.h)];
    const i0 = Math.floor((Math.min(...corners.map((c) => c[0])) - x) / w);
    const i1 = Math.ceil((Math.max(...corners.map((c) => c[0])) - x) / w);
    const j0 = Math.floor((Math.min(...corners.map((c) => c[1])) - y) / h);
    const j1 = Math.ceil((Math.max(...corners.map((c) => c[1])) - y) / h);
    if (!Number.isFinite(i0 + i1 + j0 + j1) || (i1 - i0) * (j1 - j0) > 50_000) return false;
    const key = `${el.attrs.id}|${f(alpha)}|${f(w)}|${f(h)}`;
    let form = this.patternForms.get(key);
    if (!form) {
      const content: string[] = [];
      const style = computeStyle(el, { ...BASE_STYLE, opacity: alpha }, { w, h });
      for (const c of el.children) if (isEl(c)) this.render(c, style, { w, h }, content);
      form = this.xobject(this.pdf.stream(`/Type /XObject /Subtype /Form /BBox [0 0 ${f(w)} ${f(h)}] /Resources ${this.resources} 0 R`, content.filter(Boolean).join('\n')), 'Fm');
      this.patternForms.set(key, form);
    }
    out.push('q', `${pathOps(segs)}\n${evenOdd ? 'W*' : 'W'} n`);
    if (!isIdentity(pt)) out.push(`${fm(pt)} cm`);
    for (let j = j0; j < j1; j++) for (let i = i0; i < i1; i++) out.push(`q 1 0 0 1 ${f(x + i * w)} ${f(y + j * h)} cm /${form} Do Q`);
    out.push('Q');
    return true;
  }

  /** Paint → a color (gradients averaged), a gradient, or nothing. */
  private resolve(p: Paint, vp: Viewport, allowGradient: boolean): { color: Color } | { gradient: Gradient; id: string } | null {
    if (p.kind === 'none') return null;
    if (p.kind === 'color') return p.color.a > 0 ? { color: p.color } : null;
    const g = this.gradient(p.id, vp);
    if (!g) return p.fallback.kind === 'none' ? null : this.resolve(p.fallback, vp, allowGradient);
    if (allowGradient && g.stops.length > 1) return { gradient: g, id: p.id };
    return { color: Converter.average(g) };
  }

  /* -------- clipping */

  private clipOps(el: XmlElement, style: Style, vp: Viewport, bbox: () => ReturnType<typeof segmentsBox>): string | null {
    const ref = /url\(\s*['"]?#([^'")\s]+)/.exec(prop(el, 'clip-path') ?? '')?.[1];
    const cp = ref ? this.ids.get(ref) : undefined;
    if (!cp || cp.name !== 'clipPath') return null;
    let base = parseSvgTransform(cp.attrs.transform);
    if (cp.attrs.clipPathUnits === 'objectBoundingBox') {
      const b = bbox();
      if (!b) return null;
      base = mul([b.w, 0, 0, b.h, b.x, b.y], base);
    }
    const cpStyle = computeStyle(cp, style, vp);
    const paths: string[] = [];
    let evenOdd = false;
    for (const c of cp.children) {
      if (!isEl(c) || prop(c, 'display') === 'none') continue;
      let target = c;
      let m = mul(base, parseSvgTransform(c.attrs.transform));
      if (c.name === 'use') {
        const href = c.attrs.href ?? c.attrs['xlink:href'];
        const t = href?.startsWith('#') ? this.ids.get(href.slice(1)) : undefined;
        if (!t) continue;
        target = t;
        m = mul(mul(m, [1, 0, 0, 1, length(c.attrs.x, vp.w) ?? 0, length(c.attrs.y, vp.h) ?? 0]), parseSvgTransform(t.attrs.transform));
      }
      if (!SHAPES.has(target.name)) continue;
      const st = computeStyle(target, cpStyle, vp);
      const segs = this.shape(target, st, vp);
      if (!segs?.length) continue;
      evenOdd ||= st.clipEvenOdd;
      paths.push(pathOps(segs, isIdentity(m) ? undefined : m));
    }
    // An empty clip path hides the element.
    if (!paths.length) return '0 0 0 0 re W n';
    return `${paths.join('\n')}\n${evenOdd ? 'W*' : 'W'} n`;
  }

  /* -------- shapes */

  private shape(el: XmlElement, s: Style, vp: Viewport): PathSegment[] | null {
    const a = el.attrs;
    const L = (v: string | undefined, ref: number) => length(v, ref, s.fontSize);
    const diag = Math.hypot(vp.w, vp.h) / Math.SQRT2;
    switch (el.name) {
      case 'rect': {
        const x = L(a.x, vp.w) ?? 0;
        const y = L(a.y, vp.h) ?? 0;
        const w = L(a.width, vp.w) ?? 0;
        const h = L(a.height, vp.h) ?? 0;
        if (!(w > 0 && h > 0) || !Number.isFinite(x + y)) return null;
        let rx = L(a.rx, vp.w);
        let ry = L(a.ry, vp.h);
        if (rx === undefined || !(rx >= 0)) rx = ry !== undefined && ry >= 0 ? ry : 0;
        if (ry === undefined || !(ry >= 0)) ry = rx;
        rx = Math.min(rx, w / 2);
        ry = Math.min(ry, h / 2);
        return rx > 0 && ry > 0 ? roundRectSegments(x, y, w, h, rx, ry) : [{ t: 'R', x, y, w, h }];
      }
      case 'circle': {
        const r = L(a.r, diag) ?? 0;
        const cx = L(a.cx, vp.w) ?? 0;
        const cy = L(a.cy, vp.h) ?? 0;
        return r > 0 && Number.isFinite(cx + cy) ? ellipseSegments(cx, cy, r, r) : null;
      }
      case 'ellipse': {
        let rx = L(a.rx, vp.w);
        let ry = L(a.ry, vp.h);
        rx ??= ry;
        ry ??= rx;
        const cx = L(a.cx, vp.w) ?? 0;
        const cy = L(a.cy, vp.h) ?? 0;
        return rx !== undefined && ry !== undefined && rx > 0 && ry > 0 && Number.isFinite(cx + cy) ? ellipseSegments(cx, cy, rx, ry) : null;
      }
      case 'line': {
        const v = [L(a.x1, vp.w) ?? 0, L(a.y1, vp.h) ?? 0, L(a.x2, vp.w) ?? 0, L(a.y2, vp.h) ?? 0];
        if (!v.every(Number.isFinite)) return null;
        return [
          { t: 'M', x: v[0], y: v[1] },
          { t: 'L', x: v[2], y: v[3] },
        ];
      }
      case 'polyline':
      case 'polygon': {
        const p = numbers(a.points);
        if (p.length < 4) return null;
        const segs: PathSegment[] = [{ t: 'M', x: p[0], y: p[1] }];
        for (let i = 2; i + 1 < p.length; i += 2) segs.push({ t: 'L', x: p[i], y: p[i + 1] });
        if (el.name === 'polygon') segs.push({ t: 'Z' });
        return segs;
      }
      case 'path':
        return parseSvgPath(a.d);
    }
    return null;
  }

  private paintShape(el: XmlElement, segs: PathSegment[], s: Style, vp: Viewport, out: string[]): void {
    if (!s.visible || !segs.length) return;
    const pattern = el.name === 'line' ? null : this.patternOf(s.fill);
    const patterned = !!pattern && s.fillOpacity * s.opacity > 0 && this.patternFill(segs, pattern, s.fillOpacity * s.opacity, s.evenOdd, vp, out);
    const fill = el.name === 'line' || patterned ? null : this.resolve(s.fill, vp, true);
    const stroke = s.strokeWidth > 0 ? this.resolve(s.stroke, vp, false) : null;
    const path = pathOps(segs);
    if (!path) return;
    const fillAlpha = fill ? ('color' in fill ? fill.color.a : 1) * s.fillOpacity * s.opacity : 0;
    const strokeAlpha = stroke && 'color' in stroke ? stroke.color.a * s.strokeOpacity * s.opacity : 0;
    const strokeOn = strokeAlpha > 0 && !!stroke && 'color' in stroke;
    if (fill && 'gradient' in fill && fillAlpha > 0) this.gradientFill(segs, fill.gradient, fill.id, fillAlpha, s.evenOdd, out);
    const solidFill = fill && 'color' in fill && fillAlpha > 0 ? fill.color : null;
    if (!solidFill && !strokeOn) return;
    out.push('q');
    const g = this.gs(solidFill ? fillAlpha : 1, strokeOn ? strokeAlpha : 1);
    if (g) out.push(g);
    if (solidFill) out.push(`${fc(solidFill.rgb)} rg`);
    if (strokeOn && 'color' in stroke!) {
      out.push(`${fc(stroke.color.rgb)} RG`);
      out.push(`${f(s.strokeWidth)} w ${s.cap} J ${s.join} j${s.join === 0 ? ` ${f(s.miter)} M` : ''}${s.dash.length ? ` [${s.dash.map((d) => f(d)).join(' ')}] ${f(s.dashOffset)} d` : ''}`);
    }
    out.push(path);
    out.push(solidFill && strokeOn ? (s.evenOdd ? 'B*' : 'B') : solidFill ? (s.evenOdd ? 'f*' : 'f') : 'S');
    out.push('Q');
  }

  /* -------- text */

  private text(el: XmlElement, s: Style, vp: Viewport, out: string[]): void {
    type Run = { text: string; style: Style; dx: number; dy: number };
    type Chunk = { x: number; y: number; anchor: Style['anchor']; runs: Run[] };
    const L = (v: string | undefined, ref: number, st: Style) => first(v, ref, st.fontSize);
    const runs: Run[] = [];
    const chunks: Chunk[] = [];
    const start = (x: number | undefined, y: number | undefined, st: Style) => {
      chunks.push({ x: x ?? NaN, y: y ?? NaN, anchor: st.anchor, runs: [] });
    };
    start(L(el.attrs.x, vp.w, s) ?? 0, L(el.attrs.y, vp.h, s) ?? 0, s);
    let pendingDx = L(el.attrs.dx, vp.w, s) ?? 0;
    let pendingDy = L(el.attrs.dy, vp.h, s) ?? 0;
    const walk = (node: XmlElement, st: Style) => {
      for (const c of node.children) {
        if (typeof c === 'string') {
          const t = st.preserve ? c.replace(/[\r\n\t]/g, ' ') : c.replace(/\s+/g, ' ');
          if (!t) continue;
          const run = { text: t, style: st, dx: pendingDx, dy: pendingDy };
          pendingDx = pendingDy = 0;
          runs.push(run);
          chunks[chunks.length - 1].runs.push(run);
        } else if ((c.name === 'tspan' || c.name === 'a') && prop(c, 'display') !== 'none') {
          const cs = computeStyle(c, st, vp);
          const x = L(c.attrs.x, vp.w, cs);
          const y = L(c.attrs.y, vp.h, cs);
          if (x !== undefined || y !== undefined) start(x, y, cs);
          pendingDx += L(c.attrs.dx, vp.w, cs) ?? 0;
          pendingDy += L(c.attrs.dy, vp.h, cs) ?? 0;
          walk(c, cs);
        }
      }
    };
    walk(el, s);
    // Collapse white space across runs as the browser does (unless xml:space="preserve").
    let prevSpace = true;
    for (const r of runs) {
      if (r.style.preserve) {
        prevSpace = false;
        continue;
      }
      if (prevSpace && r.text.startsWith(' ')) r.text = r.text.slice(1);
      if (r.text) prevSpace = r.text.endsWith(' ');
    }
    for (let i = runs.length - 1; i >= 0; i--) {
      if (runs[i].style.preserve) break;
      runs[i].text = runs[i].text.replace(/ +$/, '');
      if (runs[i].text) break;
    }
    const encoded = (r: Run) => winAnsi(r.text);
    const width = (r: Run, codes: number[]) => {
      const table = r.style.bold ? WIDTHS.bold : WIDTHS.regular;
      let w = 0;
      for (const c of codes) w += r.style.mono ? 600 : table[c];
      return (w * r.style.fontSize) / 1000 + r.style.letterSpacing * codes.length;
    };
    let px = 0;
    let py = 0;
    for (const ch of chunks) {
      const items = ch.runs.map((r) => ({ r, codes: encoded(r) })).filter((it) => it.codes.length || it.r.dx || it.r.dy);
      const x0 = Number.isNaN(ch.x) ? px : ch.x;
      const y0 = Number.isNaN(ch.y) ? py : ch.y;
      const total = items.reduce((t, it) => t + it.r.dx + width(it.r, it.codes), 0);
      let x = x0 - (ch.anchor === 'middle' ? total / 2 : ch.anchor === 'end' ? total : 0);
      let y = y0;
      for (const { r, codes } of items) {
        x += r.dx;
        y += r.dy;
        const st = r.style;
        const w = width(r, codes);
        const paint = this.resolve(st.fill, vp, false);
        const alpha = paint && 'color' in paint ? paint.color.a * st.fillOpacity * st.opacity : 0;
        if (codes.length && st.visible && alpha > 0 && paint && 'color' in paint) {
          const font = this.font(st);
          const g = this.gs(alpha, 1);
          const by = y + baselineShift(st.baseline) * st.fontSize;
          const run = `BT /${font} ${f(st.fontSize)} Tf ${fc(paint.color.rgb)} rg${st.letterSpacing ? ` ${f(st.letterSpacing)} Tc` : ''} 1 0 0 -1 ${f(x)} ${f(by)} Tm ${pdfString(codes)} Tj ET`;
          out.push(g ? `q ${g} ${run} Q` : run);
        }
        x += w;
      }
      px = x;
      py = y;
    }
  }

  /* -------- images */

  private image(href: string): { name: string; w: number; h: number } | 'placeholder' | null {
    if (this.images.has(href)) return this.images.get(href)!;
    let res: { name: string; w: number; h: number } | 'placeholder' | null = null;
    const data = dataUrl(href);
    if (data) {
      res = 'placeholder';
      const pre = this.decoded.get(href);
      if (pre) {
        const smask = pre.alpha
          ? this.pdf.stream(`/Type /XObject /Subtype /Image /Width ${pre.w} /Height ${pre.h} /ColorSpace /DeviceGray /BitsPerComponent 8`, pre.alpha)
          : 0;
        const id = this.pdf.stream(`/Type /XObject /Subtype /Image /Width ${pre.w} /Height ${pre.h} /ColorSpace /DeviceRGB /BitsPerComponent 8${smask ? ` /SMask ${smask} 0 R` : ''}`, pre.rgb);
        res = { name: this.xobject(id, 'Im'), w: pre.w, h: pre.h };
      } else if (data.mime === 'image/jpeg' || data.mime === 'image/jpg') {
        const j = jpegInfo(data.bytes);
        if (j && j.w && j.h && (j.comps === 1 || j.comps === 3 || j.comps === 4)) {
          const cs = j.comps === 1 ? '/DeviceGray' : j.comps === 3 ? '/DeviceRGB' : '/DeviceCMYK /Decode [1 0 1 0 1 0 1 0]';
          const id = this.pdf.stream(`/Type /XObject /Subtype /Image /Width ${j.w} /Height ${j.h} /ColorSpace ${cs} /BitsPerComponent 8 /Filter /DCTDecode`, data.bytes, true);
          res = { name: this.xobject(id, 'Im'), w: j.w, h: j.h };
        }
      } else if (data.mime === 'image/png') {
        const p = pngInfo(data.bytes);
        if (p && pngDirect(p)) {
          const colors = p.ctype === 2 ? 3 : 1;
          let cs = colors === 3 ? '/DeviceRGB' : '/DeviceGray';
          if (p.ctype === 3 && p.palette) {
            let hex = '';
            for (const b of p.palette.subarray(0, Math.floor(p.palette.length / 3) * 3)) hex += b.toString(16).padStart(2, '0');
            cs = `[/Indexed /DeviceRGB ${Math.floor(p.palette.length / 3) - 1} <${hex}>]`;
          }
          const id = this.pdf.stream(
            `/Type /XObject /Subtype /Image /Width ${p.w} /Height ${p.h} /ColorSpace ${cs} /BitsPerComponent ${p.depth} /Filter /FlateDecode /DecodeParms << /Predictor 15 /Colors ${colors} /BitsPerComponent ${p.depth} /Columns ${p.w} >>`,
            p.idat,
            true,
          );
          res = { name: this.xobject(id, 'Im'), w: p.w, h: p.h };
        }
      }
    }
    this.images.set(href, res);
    return res;
  }

  private drawImage(el: XmlElement, s: Style, vp: Viewport, out: string[]): void {
    const a = el.attrs;
    const href = a.href ?? a['xlink:href'];
    const x = length(a.x, vp.w) ?? 0;
    const y = length(a.y, vp.h) ?? 0;
    const w = length(a.width, vp.w) ?? 0;
    const h = length(a.height, vp.h) ?? 0;
    if (!href || !(w > 0 && h > 0) || !s.visible || s.opacity <= 0) return;
    const img = this.image(href);
    if (!img) return;
    if (img === 'placeholder') {
      out.push('q', this.gs(s.opacity, s.opacity), '0.9 0.9 0.9 rg 0.7 0.7 0.7 RG 0.5 w', `${f(x)} ${f(y)} ${f(w)} ${f(h)} re`, 'B', `${f(x)} ${f(y)} m ${f(x + w)} ${f(y + h)} l ${f(x + w)} ${f(y)} m ${f(x)} ${f(y + h)} l S`, 'Q');
      return;
    }
    const m = viewBoxMatrix([0, 0, img.w, img.h], w, h, a.preserveAspectRatio);
    const dw = img.w * m[0];
    const dh = img.h * m[3];
    const dx = x + m[4];
    const dy = y + m[5];
    out.push('q');
    const g = this.gs(s.opacity, 1);
    if (g) out.push(g);
    if (dw > w + 0.01 || dh > h + 0.01) out.push(`${f(x)} ${f(y)} ${f(w)} ${f(h)} re W n`);
    out.push(`${f(dw)} 0 0 ${f(-dh)} ${f(dx)} ${f(dy + dh)} cm /${img.name} Do`, 'Q');
  }

  /* -------- elements */

  render(el: XmlElement, parent: Style, vp: Viewport, out: string[]): void {
    if (SKIP.has(el.name) || prop(el, 'display') === 'none') return;
    const s = computeStyle(el, parent, vp);
    const isShape = SHAPES.has(el.name);
    const segs = isShape ? this.shape(el, s, vp) : null;
    if (isShape && !segs?.length) return;
    const t = el.attrs.transform ? parseSvgTransform(el.attrs.transform) : null;
    const clip = prop(el, 'clip-path') ? this.clipOps(el, s, vp, () => (segs ? segmentsBox(segs) : null)) : null;
    const wrap = (t && !isIdentity(t)) || clip;
    if (wrap) {
      out.push('q');
      if (t && !isIdentity(t)) out.push(`${fm(t)} cm`);
      if (clip) out.push(clip);
    }
    switch (el.name) {
      case 'svg':
        this.nested(el, s, vp, out);
        break;
      case 'g':
      case 'a':
      case 'switch':
        for (const c of el.children) if (isEl(c)) this.render(c, s, vp, out);
        break;
      case 'text':
        this.text(el, s, vp, out);
        break;
      case 'image':
        this.drawImage(el, s, vp, out);
        break;
      case 'use': {
        const href = el.attrs.href ?? el.attrs['xlink:href'];
        const target = href?.startsWith('#') ? this.ids.get(href.slice(1)) : undefined;
        if (target && this.useDepth < 8) {
          this.useDepth++;
          out.push('q', `1 0 0 1 ${f(length(el.attrs.x, vp.w) ?? 0)} ${f(length(el.attrs.y, vp.h) ?? 0)} cm`);
          if (target.name === 'symbol') this.nested(target, s, vp, out, el);
          else this.render(target, s, vp, out);
          out.push('Q');
          this.useDepth--;
        }
        break;
      }
      default:
        if (segs) this.paintShape(el, segs, s, vp, out);
    }
    if (wrap) out.push('Q');
  }

  /** A nested `<svg>` (or a `<symbol>` instanced by `<use>`): new viewport, viewBox mapping, clipped unless overflow is visible. */
  private nested(el: XmlElement, s: Style, vp: Viewport, out: string[], use?: XmlElement): void {
    const a = el.attrs;
    const size = use ?? el;
    const x = use ? 0 : (length(a.x, vp.w) ?? 0);
    const y = use ? 0 : (length(a.y, vp.h) ?? 0);
    const w = length(size.attrs.width ?? a.width ?? '100%', vp.w) ?? vp.w;
    const h = length(size.attrs.height ?? a.height ?? '100%', vp.h) ?? vp.h;
    if (!(w > 0 && h > 0)) return;
    const vb = parseViewBox(a.viewBox);
    const overflow = prop(el, 'overflow');
    out.push('q');
    if (overflow !== 'visible' && overflow !== 'auto') out.push(`${f(x)} ${f(y)} ${f(w)} ${f(h)} re W n`);
    const m = mul([1, 0, 0, 1, x, y], viewBoxMatrix(vb, w, h, a.preserveAspectRatio));
    if (!isIdentity(m)) out.push(`${fm(m)} cm`);
    const inner = vb ? { w: vb[2], h: vb[3] } : { w, h };
    for (const c of el.children) if (isEl(c)) this.render(c, s, inner, out);
    out.push('Q');
  }

  /** The root `<svg>`'s content in its own CSS-px coordinates (y down). */
  drawRoot(svg: XmlElement, W: number, H: number): string {
    const out: string[] = [];
    const s = computeStyle(svg, BASE_STYLE, { w: W, h: H });
    const vb = parseViewBox(svg.attrs.viewBox);
    const m = viewBoxMatrix(vb, W, H, svg.attrs.preserveAspectRatio);
    const vp = vb ? { w: vb[2], h: vb[3] } : { w: W, h: H };
    if (!isIdentity(m)) out.push('q', `${fm(m)} cm`);
    for (const c of svg.children) if (isEl(c)) this.render(c, s, vp, out);
    if (!isIdentity(m)) out.push('Q');
    return out.filter(Boolean).join('\n');
  }
}

/* ------------------------------------------------------------------ public API */

function rootOf(tree: XmlElement): XmlElement | null {
  for (const c of tree.children) if (isEl(c)) return c.name === 'svg' ? c : rootOf(c);
  return null;
}

function buildPdf(tree: XmlElement, options: SvgToPdfOptions, decoded: Map<string, DecodedImage>): { file: PdfFile; info?: number } {
  const svg = rootOf(tree) ?? { name: 'svg', attrs: {}, children: [] };
  const vb = parseViewBox(svg.attrs.viewBox);
  const W = Math.max(1, length(svg.attrs.width, vb?.[2] ?? 300) ?? vb?.[2] ?? 300);
  const H = Math.max(1, length(svg.attrs.height, vb?.[3] ?? 150) ?? vb?.[3] ?? 150);
  const conv = new Converter(svg, decoded);
  const pdf = conv.pdf;
  const drawing = conv.drawRoot(svg, W, H);
  const slices = (options.pages ?? []).filter((p) => Number.isFinite(p.y) && p.height > 0);
  if (!slices.length) slices.push({ y: 0, height: H });
  // Several pages share the drawing as a form XObject instead of repeating it.
  const form = slices.length > 1 ? conv.xobject(pdf.stream(`/Type /XObject /Subtype /Form /BBox [0 0 ${f(W)} ${f(H)}] /Resources ${conv.resources} 0 R`, drawing), 'Fm') : null;
  const margin = Math.max(0, options.margin ?? 0);
  const kids: number[] = [];
  for (const slice of slices) {
    const sh = slice.height;
    let s: number;
    let pw: number;
    let ph: number;
    if (options.pageWidth && options.pageHeight) {
      pw = options.pageWidth;
      ph = options.pageHeight;
      s = Math.min((pw - 2 * margin) / W, (ph - 2 * margin) / sh);
    } else if (options.pageWidth) {
      pw = options.pageWidth;
      s = (pw - 2 * margin) / W;
      ph = sh * s + 2 * margin;
    } else if (options.pageHeight) {
      ph = options.pageHeight;
      s = Math.min(0.75, (ph - 2 * margin) / sh);
      pw = W * 0.75 + 2 * margin;
    } else {
      s = 0.75;
      pw = W * s + 2 * margin;
      ph = sh * s + 2 * margin;
    }
    s = Math.max(1e-6, s);
    const ox = margin + Math.max(0, (pw - 2 * margin - W * s) / 2);
    const top = ph - margin + slice.y * s;
    const head = `q ${f(s, 6)} 0 0 ${f(-s, 6)} ${f(ox)} ${f(top)} cm 0 ${f(slice.y)} ${f(W)} ${f(sh)} re W n`;
    const content = pdf.stream('', `${head}\n${form ? `/${form} Do` : drawing}\nQ\n`);
    kids.push(pdf.add({ body: `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${f(pw)} ${f(ph)}] /Resources ${conv.resources} 0 R /Contents ${content} 0 R >>` }));
  }
  conv.finishResources();
  pdf.set(1, { body: '<< /Type /Catalog /Pages 2 0 R >>' });
  pdf.set(2, { body: `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(' ')}] /Count ${kids.length} >>` });
  const titleEl = svg.children.find((c): c is XmlElement => isEl(c) && c.name === 'title');
  const title = options.title ?? titleEl?.children.filter((c) => typeof c === 'string').join('').trim();
  const info = title ? pdf.add({ body: `<< /Title ${pdfTextString(title)} >>` }) : undefined;
  return { file: pdf, info };
}

/**
 * Converts an SVG document to a PDF file (synchronous, uncompressed). Vectors stay vectors and text
 * stays selectable text in Helvetica (bold for `font-weight` ≥ 600; Courier for monospace families)
 * with WinAnsi encoding, so characters outside Western European Latin print as '?'. Anchored text is
 * placed with the Helvetica glyph widths, so it lines up even though the SVG's font is not embedded.
 * Pass `pages` (e.g. from `pageBreaks`) to split a tall document into several pages.
 *
 * Images: JPEG data URLs are embedded as they are, and PNG data URLs without transparency are embedded
 * through PDF's PNG predictors. PNGs with an alpha channel need decoding, which needs the browser's
 * asynchronous decompression: {@link svgToPdfCompressed} embeds them with their transparency, this
 * function draws a grey placeholder box in their place.
 *
 * Patterns are drawn tile by tile, clipped to the shape (`patternUnits` and `patternTransform` apply).
 *
 * Not supported (skipped): masks, filters, markers, CSS in `<style>` sheets, `textPath`,
 * per-glyph `rotate` and stroked text. Group `opacity` is applied to each element of the group
 * (overlaps inside a translucent group show through), gradient `spreadMethod` is always pad, and a
 * gradient on a stroke is drawn with its average color.
 */
export function svgToPdf(svg: string, options: SvgToPdfOptions = {}): Uint8Array {
  let tree: XmlElement;
  try {
    tree = parseXml(svg);
  } catch {
    tree = { name: '#root', attrs: {}, children: [] };
  }
  const { file, info } = buildPdf(tree, options, new Map());
  return file.serialize(info);
}

/** Runs bytes through a (de)compression stream. */
async function pipeThrough(data: Uint8Array, stream: { writable: WritableStream<BufferSource>; readable: ReadableStream<Uint8Array> }): Promise<Uint8Array> {
  const writer = stream.writable.getWriter();
  writer.write(data as Uint8Array<ArrayBuffer>).catch(() => {});
  writer.close().catch(() => {});
  const reader = stream.readable.getReader();
  const chunks: Uint8Array[] = [];
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
  }
  return concat(chunks);
}

/**
 * Like {@link svgToPdf}, but Flate-compresses the streams (much smaller files) and embeds PNG images
 * with an alpha channel, both through the platform's `CompressionStream` / `DecompressionStream`.
 * Where those are missing the result equals {@link svgToPdf}'s. `compress: false` keeps streams uncompressed.
 */
export async function svgToPdfCompressed(svg: string, options: SvgToPdfOptions = {}): Promise<Uint8Array> {
  let tree: XmlElement;
  try {
    tree = parseXml(svg);
  } catch {
    tree = { name: '#root', attrs: {}, children: [] };
  }
  const decoded = new Map<string, DecodedImage>();
  if (typeof DecompressionStream !== 'undefined') {
    const hrefs = new Set<string>();
    const walk = (el: XmlElement) => {
      if (el.name === 'image') {
        const h = el.attrs.href ?? el.attrs['xlink:href'];
        if (h && /^\s*data:image\/png/i.test(h)) hrefs.add(h);
      }
      for (const c of el.children) if (isEl(c)) walk(c);
    };
    walk(tree);
    for (const h of hrefs) {
      const data = dataUrl(h);
      const p = data && pngInfo(data.bytes);
      if (!p || pngDirect(p)) continue;
      try {
        const img = decodePng(p, await pipeThrough(p.idat, new DecompressionStream('deflate')));
        if (img) decoded.set(h, img);
      } catch {
        // Corrupt image data: drawn as a placeholder.
      }
    }
  }
  const { file, info } = buildPdf(tree, options, decoded);
  if (options.compress !== false && typeof CompressionStream !== 'undefined') {
    for (const o of file.objects) {
      if (!('data' in o) || o.filtered || o.data.length < 64) continue;
      try {
        const z = await pipeThrough(o.data, new CompressionStream('deflate'));
        if (z.length < o.data.length) {
          o.data = z;
          o.filtered = true;
          o.dict = `${o.dict}${o.dict ? ' ' : ''}/Filter /FlateDecode`.trim();
        }
      } catch {
        // Left uncompressed.
      }
    }
  }
  return file.serialize(info);
}

/** Options of {@link exportPdf}: those of `exportSvg`, plus the page setup. */
export interface ExportPdfOptions extends ExportSvgOptions, Omit<SvgToPdfOptions, 'pages' | 'title'> {
  /** Paper size. `'auto'` (default) makes pages the size of the content (or of `pageWidth` / `pageHeight`). */
  paper?: 'auto' | 'a4' | 'letter';
  /** Paper orientation. Default: landscape for wide documents, as `printSvg` chooses. */
  orientation?: 'portrait' | 'landscape';
  /**
   * Split the document into pages between charts, cards and lines of text (as `printSvg` does) when the
   * page height is fixed by `paper` or `pageHeight`. Default true.
   */
  paginate?: boolean;
}

export interface ExportPdfResult {
  blob: Blob;
  /** Number of pages written. */
  pages: number;
  /** Labels of the charts exported as vectors. */
  vector: string[];
  /** Labels of the charts that fell back to raster images. */
  raster: string[];
}

/** Paper sizes in points (portrait). */
const PAPER_PT = { a4: [595.28, 841.89], letter: [612, 792] } as const;

/**
 * Composes the nodes into an SVG (see `exportSvg`) and converts it to a vector PDF. With a paper size
 * the document is scaled to the paper width and split into pages without cutting through a chart.
 */
export async function exportPdf(nodes: ExportNode[], options: ExportPdfOptions): Promise<ExportPdfResult> {
  const res = await exportSvg(nodes, options);
  let pageWidth = options.pageWidth;
  let pageHeight = options.pageHeight;
  if (options.paper && options.paper !== 'auto') {
    const [a, b] = PAPER_PT[options.paper];
    const landscape = options.orientation ? options.orientation === 'landscape' : res.width > res.height * 0.9 || res.width >= 900;
    pageWidth ??= landscape ? b : a;
    pageHeight ??= landscape ? a : b;
  }
  const margin = options.margin ?? (pageWidth || pageHeight ? 28 : 0);
  let pages: { y: number; height: number }[] | undefined;
  if (pageHeight && options.paginate !== false) {
    const scale = pageWidth ? (pageWidth - 2 * margin) / res.width : 0.75;
    pages = pageBreaks(res.height, res.blocks, Math.max(1, (pageHeight - 2 * margin) / scale));
  }
  const bytes = await svgToPdfCompressed(res.svg, { pageWidth, pageHeight, margin, pages, title: options.title, compress: options.compress });
  return {
    blob: new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'application/pdf' }),
    pages: pages?.length ?? 1,
    vector: res.vector,
    raster: res.raster,
  };
}
