import { describe, expect, it } from 'vitest';
import { exportRows, serializeRows } from '../data/export';
import { toXlsx } from '../data/xlsx';
import type { LayoutContext, ResolvedSeries, SeriesPoint } from '../series/types';

const series = (id: string, type: string, points: Partial<SeriesPoint>[], options: Record<string, unknown> = {}): ResolvedSeries => ({
  id,
  type,
  label: id,
  index: 0,
  color: [0, 0, 0, 1],
  colorCss: '#000',
  options: { type, ...options } as never,
  points: points.map((p, i) => ({ key: String(i), index: i, x: i, y: 0, ...p })) as SeriesPoint[],
  hidden: false,
  xAxisId: 'x',
  yAxisId: 'y',
  legendShape: 'circle',
});

const ctxWith = (scaleType: string): LayoutContext => {
  const axis = { id: 'x', scaleType, options: {} };
  return { xAxis: () => axis, yAxis: () => ({ ...axis, id: 'y', scaleType: 'linear' }) } as unknown as LayoutContext;
};

describe('CSV / TSV formula injection', () => {
  const csv = (v: unknown, opts?: { escapeFormulas?: boolean }) => serializeRows(['a'], [[v]], 'csv', opts).slice('a\n'.length);

  it('prefixes string cells that a spreadsheet would run as formulas', () => {
    expect(csv('=1+1')).toBe("'=1+1");
    expect(csv('@SUM(A1)')).toBe("'@SUM(A1)");
    expect(csv('+x')).toBe("'+x");
    expect(csv('-x')).toBe("'-x");
    expect(csv('\tx')).toBe("'\tx");
    expect(csv('=HYPERLINK("http://x")')).toBe(`"'=HYPERLINK(""http://x"")"`);
  });

  it('leaves numbers and numeric-looking strings alone', () => {
    expect(csv(-5)).toBe('-5');
    expect(csv(-1.5e-7)).toBe('-1.5e-7');
    expect(csv('-5')).toBe('-5');
    expect(csv('+3.25')).toBe('+3.25');
    expect(csv('plain')).toBe('plain');
  });

  it('quotes carriage returns, newlines and quotes', () => {
    expect(csv('a\r\nb')).toBe('"a\r\nb"');
    expect(csv('a\rb')).toBe('"a\rb"');
    expect(csv('say "hi"')).toBe('"say ""hi"""');
    expect(csv('\rx')).toBe(`"'\rx"`);
  });

  it('escapes in TSV (a leading tab is also quoted) and can be turned off', () => {
    expect(serializeRows(['a'], [['\t=x']], 'tsv').split('\n')[1]).toBe(`"'\t=x"`);
    expect(csv('=1+1', { escapeFormulas: false })).toBe('=1+1');
    expect(serializeRows(['=h'], [], 'csv')).toBe("'=h");
  });
});

describe('data export gaps', () => {
  it('exports typed-array scatter series from positions', () => {
    const s = series('S', 'scatter', [], { positions: new Float64Array([1, 2, 3, 4, 5, 6]) });
    s.points = [];
    const { columns, rows } = exportRows([s], ctxWith('linear'));
    expect(columns).toEqual(['Series', 'Label', 'Value']);
    expect(rows).toEqual([
      ['S', 1, 2],
      ['S', 3, 4],
      ['S', 5, 6],
    ]);
  });

  it('writes an empty cell for a non-finite x on a time axis', () => {
    const s = series('L', 'line', [
      { x: Date.UTC(2024, 0, 1), y: 1 },
      { x: NaN, y: 2 },
      { x: new Date(NaN), y: 3 },
    ]);
    const { rows } = exportRows([s], ctxWith('time'));
    expect(rows[0]).toEqual(['2024-01-01T00:00:00.000Z', 1]);
    expect(rows.slice(1).map((r) => r[0])).toEqual(['', '']);
    expect(rows.map((r) => r[1])).toEqual([1, 2, 3]);
  });

  it('keeps every point when a wide series repeats an x value', () => {
    const a = series('A', 'line', [
      { x: 'Mon', y: 1 },
      { x: 'Mon', y: 2 },
      { x: 'Tue', y: 3 },
    ]);
    const b = series('B', 'line', [
      { x: 'Mon', y: 10 },
      { x: 'Tue', y: 30 },
    ]);
    const { columns, rows } = exportRows([a, b], ctxWith('band'));
    expect(columns).toEqual(['Category', 'A', 'B']);
    expect(rows).toEqual([
      ['Mon', 1, 10],
      ['Mon', 2, null],
      ['Tue', 3, 30],
    ]);
  });
});

/** Reads an entry of a stored (uncompressed) zip. */
function entry(zip: Uint8Array, name: string): string {
  const v = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  let p = 0;
  while (v.getUint32(p, true) === 0x04034b50) {
    const size = v.getUint32(p + 18, true);
    const nameLen = v.getUint16(p + 26, true);
    const extra = v.getUint16(p + 28, true);
    const n = new TextDecoder().decode(zip.subarray(p + 30, p + 30 + nameLen));
    const start = p + 30 + nameLen + extra;
    if (n === name) return new TextDecoder().decode(zip.subarray(start, start + size));
    p = start + size;
  }
  throw new Error(`no ${name}`);
}

describe('xlsx text', () => {
  it('strips characters XML 1.0 does not allow', () => {
    const bad = 'a\x00b\x08c\x0Bd\x0Ce\x0Ef\x1Fg￾h￿i\uD800j\uDC00k';
    const sheet = entry(toXlsx(['h'], [[bad], ['ok \u{1F600}\ttab\nnl']]), 'xl/worksheets/sheet1.xml');
    expect(sheet).toContain('<t>abcdefghijk</t>');
    // Valid surrogate pairs, tab and newline survive.
    expect(sheet).toContain('ok \u{1F600}\ttab\nnl');
    // eslint-disable-next-line no-control-regex
    expect(/[\x00-\x08\x0B\x0C\x0E-\x1F￾￿]/.test(sheet)).toBe(false);
  });

  it('preserves leading and trailing whitespace', () => {
    const sheet = entry(toXlsx(['h'], [['  padded'], ['end '], ['mid dle']]), 'xl/worksheets/sheet1.xml');
    expect(sheet).toContain('<t xml:space="preserve">  padded</t>');
    expect(sheet).toContain('<t xml:space="preserve">end </t>');
    expect(sheet).toContain('<t>mid dle</t>');
  });

  it('strips illegal characters from the sheet name', () => {
    const wb = entry(toXlsx(['h'], [], 'Bad\x01Name'), 'xl/workbook.xml');
    expect(wb).toContain('name="BadName"');
  });
});
