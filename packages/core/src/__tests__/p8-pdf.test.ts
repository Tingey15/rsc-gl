import { deflateSync, inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { parseSvgPath, parseSvgTransform, parseXml, svgToPdf, svgToPdfCompressed } from '../export/pdf';
import { barSeries } from '../series/bar';
import { areaSeries, lineSeries } from '../series/line';
import { renderToSVGString } from '../svg/ssr';

const latin1 = (b: Uint8Array) => {
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return s;
};
const svg = (inner: string, w = 200, h = 100) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${inner}</svg>`;
const pdf = (inner: string, options?: Parameters<typeof svgToPdf>[1]) => latin1(svgToPdf(svg(inner), options));

/** Checks the header, the xref table (every offset points at "<n> 0 obj") and startxref. Returns the object count. */
function checkStructure(s: string): number {
  expect(s.startsWith('%PDF-1.4\n')).toBe(true);
  expect(s.trimEnd().endsWith('%%EOF')).toBe(true);
  const start = Number(/startxref\s+(\d+)\s+%%EOF\s*$/.exec(s)![1]);
  expect(s.slice(start, start + 4)).toBe('xref');
  const head = /^xref\n0 (\d+)\n/.exec(s.slice(start))!;
  const count = Number(head[1]);
  let p = start + head[0].length;
  for (let i = 0; i < count; i++) {
    const entry = s.slice(p, p + 20);
    expect(entry).toMatch(/^\d{10} \d{5} [nf] \n$/);
    if (i > 0) {
      const offset = Number(entry.slice(0, 10));
      expect(s.slice(offset, offset + `${i} 0 obj`.length)).toBe(`${i} 0 obj`);
    }
    p += 20;
  }
  expect(s.slice(p)).toMatch(new RegExp(`^trailer\\n<< /Size ${count} /Root 1 0 R`));
  // Stream lengths match their data.
  for (const m of s.matchAll(/\/Length (\d+)[^]*?>>\nstream\n/g)) {
    const len = Number(m[1]);
    const at = m.index! + m[0].length;
    expect(s.slice(at + len, at + len + 10)).toBe('\nendstream');
  }
  return count;
}

describe('XML tokenizer', () => {
  it('parses attributes, entities, CDATA and tolerates junk', () => {
    const root = parseXml(`<?xml version="1.0"?><!DOCTYPE svg [ <!ENTITY x "y"> ]><!-- c --><svg a='1' b="&lt;&#65;&#x42;&amp;"><g><text>x &gt; y<![CDATA[<raw>]]></text></g><rect/></foo></svg>`);
    const s = root.children[0] as ReturnType<typeof parseXml>;
    expect(s.name).toBe('svg');
    expect(s.attrs).toEqual({ a: '1', b: '<AB&' });
    const text = ((s.children[0] as typeof s).children[0] as typeof s).children;
    expect(text).toEqual(['x > y', '<raw>']);
    expect((s.children[1] as typeof s).name).toBe('rect');
  });
});

describe('path parsing', () => {
  it('handles relative commands, H/V, implicit lineto and Z', () => {
    expect(parseSvgPath('m10 10 5 0 v5 h-5 z l1 1')).toEqual([
      { t: 'M', x: 10, y: 10 },
      { t: 'L', x: 15, y: 10 },
      { t: 'L', x: 15, y: 15 },
      { t: 'L', x: 10, y: 15 },
      { t: 'Z' },
      { t: 'M', x: 10, y: 10 },
      { t: 'L', x: 11, y: 11 },
    ]);
  });

  it('converts S, Q and T to cubics', () => {
    const segs = parseSvgPath('M0,0C0,10 10,10 10,0S20,-10 20,0Q25,10 30,0T40,0');
    expect(segs.map((s) => s.t).join('')).toBe('MCCCC');
    expect(segs[2]).toEqual({ t: 'C', x1: 10, y1: -10, x2: 20, y2: -10, x: 20, y: 0 });
    // Q (25,10) from (20,0) to (30,0): controls at 2/3 of the way to the quadratic control.
    const q = segs[3] as { x1: number; y1: number; x2: number; y2: number };
    expect(q.x1).toBeCloseTo(23.333, 2);
    expect(q.y1).toBeCloseTo(6.667, 2);
    expect(q.x2).toBeCloseTo(26.667, 2);
    // T reflects the previous quadratic control: (35,-10).
    const t = segs[4] as { y1: number; x: number };
    expect(t.y1).toBeCloseTo(-6.667, 2);
    expect(t.x).toBe(40);
  });

  it('converts arcs to cubics through the right points (compact flags too)', () => {
    const segs = parseSvgPath('M0,0A10,10 0 0 1 20,0');
    expect(segs.length).toBe(3);
    const a = segs[1] as { x: number; y: number };
    const b = segs[2] as { x: number; y: number };
    expect(a.x).toBeCloseTo(10, 6);
    expect(a.y).toBeCloseTo(-10, 6);
    expect(b).toMatchObject({ x: 20, y: 0 });
    // Sweep 0 goes the other way; relative arc with flags packed as "01".
    const c = parseSvgPath('M0,0a10,10 0 00 20,0');
    expect((c[1] as { y: number }).y).toBeCloseTo(10, 6);
    const full = parseSvgPath('M5,0a5,5 0 1 0 -10,0a5,5 0 1 0 10,0Z');
    expect(full.filter((s) => s.t === 'C').length).toBe(4);
    expect(full.at(-2)).toMatchObject({ x: 5, y: 0 });
  });

  it('stops at a parse error and never yields NaN', () => {
    const segs = parseSvgPath('M1,1L2,2L3,x L4,4');
    expect(segs).toEqual([
      { t: 'M', x: 1, y: 1 },
      { t: 'L', x: 2, y: 2 },
    ]);
    expect(parseSvgPath('L1,1')).toEqual([]);
  });
});

describe('transforms', () => {
  it('parses and composes transform lists', () => {
    expect(parseSvgTransform('translate(10,20) scale(2)')).toEqual([2, 0, 0, 2, 10, 20]);
    const r = parseSvgTransform('rotate(90 10 10)');
    // (20,10) rotates about (10,10) to (10,20).
    expect(r[0] * 20 + r[2] * 10 + r[4]).toBeCloseTo(10, 9);
    expect(r[1] * 20 + r[3] * 10 + r[5]).toBeCloseTo(20, 9);
    expect(parseSvgTransform('matrix(1 2 3 4 5 6)')).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it('emits nested cm operators in order, the page flip first', () => {
    const s = pdf('<g transform="translate(10,20)"><g transform="scale(2)"><rect x="1" y="1" width="2" height="3" fill="#ff0000"/></g></g>');
    const a = s.indexOf('0.75 0 0 -0.75 0 75 cm');
    const b = s.indexOf('1 0 0 1 10 20 cm');
    const c = s.indexOf('2 0 0 2 0 0 cm');
    const d = s.indexOf('1 1 2 3 re');
    expect(a).toBeGreaterThan(0);
    expect(b).toBeGreaterThan(a);
    expect(c).toBeGreaterThan(b);
    expect(d).toBeGreaterThan(c);
    expect(s).toContain('1 0 0 rg');
  });

  it('maps a nested svg viewBox and clips when overflow is hidden', () => {
    const s = pdf('<svg x="10" y="10" width="100" height="50" viewBox="0 0 50 25"><rect width="50" height="25"/></svg>');
    expect(s).toContain('10 10 100 50 re W n');
    expect(s).toContain('2 0 0 2 10 10 cm');
    const v = pdf('<svg x="10" y="10" width="100" height="50" viewBox="0 0 50 25" overflow="visible"><rect width="50" height="25"/></svg>');
    expect(v).not.toContain('10 10 100 50 re W n');
  });
});

describe('painting', () => {
  it('puts fill and stroke opacity in an ExtGState', () => {
    const s = pdf('<g opacity="0.5"><rect width="10" height="10" fill="rgba(0,0,255,0.5)" stroke="red" stroke-opacity="0.8"/></g>');
    expect(s).toMatch(/\/Type \/ExtGState \/ca 0\.25 \/CA 0\.4/);
    expect(s).toMatch(/\/GS1 gs/);
    expect(s).toContain('0 0 1 rg');
    expect(s).toContain('1 0 0 RG');
    expect(s).toContain('\nB\n');
  });

  it('writes stroke width, dashes, caps and joins', () => {
    const s = pdf('<path d="M0,0L10,10" fill="none" stroke="#000" stroke-width="2.5" stroke-dasharray="4 2" stroke-linecap="round" stroke-linejoin="bevel"/>');
    expect(s).toContain('2.5 w 1 J 2 j');
    expect(s).toContain('[4 2] 0 d');
    expect(s).toContain('0 0 m\n10 10 l\nS');
  });

  it('clips with a clipPath and turns a linear gradient into a shading', () => {
    const s = pdf(
      '<defs><clipPath id="c"><rect x="0" y="0" width="50" height="50"/></clipPath><linearGradient id="g" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2="100"><stop offset="0" stop-color="red"/><stop offset="50%" stop-color="#00ff00"/><stop offset="1" stop-color="blue" stop-opacity="0.2"/></linearGradient></defs><g clip-path="url(#c)"><rect width="100" height="100" fill="url(#g)"/></g>',
    );
    expect(s).toContain('0 0 50 50 re\nW n');
    expect(s).toContain('/ShadingType 2');
    expect(s).toContain('/FunctionType 3');
    expect(s).toMatch(/\/Sh1 sh/);
    // Varying stop opacity becomes a luminosity soft mask.
    expect(s).toContain('/SMask << /S /Luminosity');
  });

  it('skips unknown elements without throwing', () => {
    expect(() => pdf('<foo><bar/></foo><mask/><filter/><rect width="5" height="5"/><circle r="x"/><path d="garbage"/>')).not.toThrow();
    expect(() => svgToPdf('not svg at all')).not.toThrow();
    expect(() => svgToPdf('<svg><g><rect width="1"')).not.toThrow();
  });
});

describe('text', () => {
  it('escapes ( ) and backslash and maps non-WinAnsi characters to ?', () => {
    const s = pdf('<text x="5" y="10" font-size="10">a (b) \\ c €—✓</text>');
    expect(s).toContain('(a \\(b\\) \\\\ c \\200\\227?) Tj');
    expect(s).toContain('/BaseFont /Helvetica /Encoding /WinAnsiEncoding');
  });

  it('anchors with Helvetica widths and picks the bold font', () => {
    const s = pdf('<text x="100" y="20" font-size="10" text-anchor="end" font-weight="bold">AB</text><text x="100" y="40" font-size="10" text-anchor="middle">AB</text>');
    // Helvetica-Bold A and B are 722 wide each: 14.44 at 10 px.
    expect(s).toContain('1 0 0 -1 85.56 20 Tm');
    // Helvetica A and B are 667: 13.34, centred.
    expect(s).toContain('1 0 0 -1 93.33 40 Tm');
    expect(s).toContain('/BaseFont /Helvetica-Bold');
  });

  it('shifts dominant-baseline central and hanging, and follows tspans', () => {
    const s = pdf('<text x="0" y="10" font-size="10" dominant-baseline="central">A<tspan font-weight="700">B</tspan></text><text x="0" y="50" font-size="10" dominant-baseline="hanging">C</text>');
    expect(s).toContain('1 0 0 -1 0 13.5 Tm');
    // B follows A (6.67 wide) in the bold font.
    expect(s).toContain('1 0 0 -1 6.67 13.5 Tm');
    expect(s).toContain('1 0 0 -1 0 57.5 Tm');
  });

  it('rotates text with its transform', () => {
    const s = pdf('<text x="15" y="50" transform="rotate(-90 15 50)">Y</text>');
    expect(s).toMatch(/0 -1 1 0 -35 65 cm/);
  });
});

describe('pages', () => {
  it('writes one page per slice, each showing its part', () => {
    const doc = svg('<rect width="200" height="300" fill="#eee"/>', 200, 300);
    const s = latin1(svgToPdf(doc, { pages: [{ y: 0, height: 100 }, { y: 100, height: 120 }, { y: 220, height: 80 }], title: 'Report (Q1)' }));
    checkStructure(s);
    expect(s).toContain('/Count 3');
    expect(s.match(/\/Type \/Page /g)!.length).toBe(3);
    // Second page: 120 px tall at 0.75 pt/px, showing y 100..220.
    expect(s).toContain('/MediaBox [0 0 150 90]');
    expect(s).toContain('0.75 0 0 -0.75 0 165 cm 0 100 200 120 re W n');
    expect(s).toContain('/Title (Report \\(Q1\\))');
    expect(s).toContain('/Fm1 Do');
  });

  it('fits slices on a fixed page with margins', () => {
    const doc = svg('<rect width="400" height="400"/>', 400, 400);
    const s = latin1(svgToPdf(doc, { pageWidth: 200, pageHeight: 300, margin: 10 }));
    checkStructure(s);
    expect(s).toContain('/MediaBox [0 0 200 300]');
    // Scale 180/400 = 0.45, centred vertically-free: x margin 10, top at 290.
    expect(s).toContain('0.45 0 0 -0.45 10 290 cm');
  });
});

describe('images', () => {
  const b64 = (b: Uint8Array) => Buffer.from(b).toString('base64');
  const png = (w: number, h: number, ctype: number, rows: number[][]) => {
    const chunk = (type: string, data: Uint8Array) => {
      const out = Buffer.alloc(12 + data.length);
      out.writeUInt32BE(data.length, 0);
      out.write(type, 4, 'latin1');
      Buffer.from(data).copy(out, 8);
      return out; // CRC left zero: readers here do not check it
    };
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(w, 0);
    ihdr.writeUInt32BE(h, 4);
    ihdr[8] = 8;
    ihdr[9] = ctype;
    const raw = Buffer.from(rows.flatMap((r) => [0, ...r]));
    return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', new Uint8Array())]);
  };

  it('embeds JPEG directly', () => {
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 17, 8, 0, 16, 0, 32, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1, 0xff, 0xd9]);
    const s = pdf(`<image x="0" y="0" width="64" height="32" preserveAspectRatio="none" href="data:image/jpeg;base64,${b64(jpeg)}"/>`);
    checkStructure(s);
    expect(s).toContain('/Subtype /Image /Width 32 /Height 16 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode');
    expect(s).toContain('64 0 0 -32 0 32 cm /Im1 Do');
  });

  it('embeds an RGB PNG with a PNG predictor and draws a placeholder for RGBA in sync mode', () => {
    const rgb = png(2, 1, 2, [[255, 0, 0, 0, 0, 255]]);
    const s = pdf(`<image width="20" height="10" href="data:image/png;base64,${b64(rgb)}"/>`);
    expect(s).toContain('/DecodeParms << /Predictor 15 /Colors 3 /BitsPerComponent 8 /Columns 2 >>');
    const rgba = png(1, 1, 6, [[255, 0, 0, 128]]);
    const p = pdf(`<image width="20" height="10" href="data:image/png;base64,${b64(rgba)}"/>`);
    expect(p).not.toContain('/Subtype /Image');
    expect(p).toContain('0.9 0.9 0.9 rg');
  });

  it('decodes RGBA PNG with an alpha soft mask and compresses streams in async mode', async () => {
    const rgba = png(2, 2, 6, [
      [255, 0, 0, 128, 0, 255, 0, 255],
      [0, 0, 255, 0, 9, 9, 9, 255],
    ]);
    const bytes = await svgToPdfCompressed(svg(`<image width="20" height="10" href="data:image/png;base64,${b64(rgba)}"/><text y="50">Hi</text>`));
    const s = latin1(bytes);
    checkStructure(s);
    expect(s).toContain('/SMask');
    expect(s).toContain('/Filter /FlateDecode');
    // The page content inflates back to drawing operators.
    const m = /<< \/Length (\d+) \/Filter \/FlateDecode >>\nstream\n/.exec(s)!;
    const at = m.index + m[0].length;
    const content = inflateSync(Buffer.from(bytes.subarray(at, at + Number(m[1])))).toString('latin1');
    expect(content).toMatch(/\(Hi\) Tj|Do/);
  });
});

describe('server-rendered charts', () => {
  it('converts a line chart and a bar chart without NaN', () => {
    const line = renderToSVGString(
      {
        title: { text: 'Visits', subtitle: 'per month' },
        legend: true,
        xAxis: [{ scaleType: 'point', data: ['a', 'b', 'c'] }],
        yAxis: [{ label: 'Count' } as never],
        series: [{ type: 'line', id: 'A', label: 'A', data: [3, 5, 4] } as never, { type: 'area', id: 'B', label: 'B', data: [1, 2, 3] } as never],
      },
      { series: [lineSeries, areaSeries], width: 600, height: 300 },
    );
    const bar = renderToSVGString(
      {
        title: 'Bars',
        legend: true,
        series: [{ type: 'bar', data: [{ category: 'a', value: -1 }, { category: 'b', value: 2 }], dimension: 'category', metric: 'value' } as never],
        xAxis: [{}],
        yAxis: [{}],
      },
      { series: [barSeries], width: 400, height: 300 },
    );
    for (const doc of [line, bar]) {
      const s = latin1(svgToPdf(doc));
      checkStructure(s);
      expect(s).not.toMatch(/NaN|Infinity|undefined/);
      expect(s).toContain('/Count 1');
      expect(s).toContain('Tj');
      expect(s).toMatch(/ c\n/); // rounded bar corners and arcs as cubics
    }
    const ls = latin1(svgToPdf(line));
    expect(ls).toContain('(Visits) Tj');
    expect(ls).toContain('(Count) Tj');
    expect(ls).toContain('/BaseFont /Helvetica-Bold');
  });
});
