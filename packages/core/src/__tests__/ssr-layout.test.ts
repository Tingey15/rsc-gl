import { describe, expect, it } from 'vitest';
import { lineSeries } from '../series/line';
import { renderToSVGString } from '../svg/ssr';
import { estimateTextWidth } from '../svg/text-metrics';
import type { ChartOptions } from '../types';

const base: ChartOptions = {
  xAxis: [{ scaleType: 'point', data: ['a', 'b', 'c'] }],
  series: [{ type: 'line', id: 'Alpha', label: 'Alpha', data: [3, 5, 4] } as never, { type: 'line', id: 'Beta', label: 'Beta', data: [2, 4, 3] } as never],
};
const render = (o: Partial<ChartOptions>, width = 600) => renderToSVGString({ ...base, ...o }, { series: [lineSeries], width, height: 300 });
/** The translate of the plot group (the first <g transform>). */
const plotOffset = (svg: string) => {
  const m = /<g transform="translate\(([\d.]+),([\d.]+)\)">/.exec(svg)!;
  return [Number(m[1]), Number(m[2])];
};

describe('server-rendered layout matches the browser grid', () => {
  it('estimates text widths in a sensible range', () => {
    const w = estimateTextWidth('Revenue 2024', 12);
    expect(w).toBeGreaterThan(55);
    expect(w).toBeLessThan(80);
    expect(estimateTextWidth('iiii', 12)).toBeLessThan(estimateTextWidth('MMMM', 12));
    expect(estimateTextWidth('A', 12, true)).toBeGreaterThan(estimateTextWidth('A', 12));
  });

  it('a subtitle pushes the plot further down than a title alone', () => {
    const [, y1] = plotOffset(render({ title: 'Sales' }));
    const [, y2] = plotOffset(render({ title: { text: 'Sales', subtitle: 'By month' } }));
    expect(y1).toBeGreaterThan(20);
    expect(y2).toBeGreaterThan(y1 + 10);
    expect(render({ title: { text: 'Sales', subtitle: 'By month' } })).toContain('>By month</text>');
  });

  it('title alignment sets the anchor', () => {
    expect(render({ title: { text: 'T', align: 'middle' } })).toMatch(/x="300" y="[\d.]+" text-anchor="middle"/);
    expect(render({ title: { text: 'T', align: 'end' } })).toMatch(/x="592" y="[\d.]+" text-anchor="end"/);
  });

  it('a right legend narrows the plot and sits beside it', () => {
    const svg = render({ legend: { position: 'right' } });
    const legend = /<g transform="translate\(([\d.]+),([\d.]+)\)">(?:(?!<g transform).)*>Alpha</s.exec(svg);
    expect(legend).not.toBeNull();
    expect(Number(legend![1])).toBeGreaterThan(450);
    expect(plotOffset(svg)).toEqual([0, 0]);
  });

  it('a left legend shifts the plot right; a narrow chart moves it below', () => {
    expect(plotOffset(render({ legend: { position: 'left' } }))[0]).toBeGreaterThan(40);
    expect(plotOffset(render({ legend: { position: 'left' } }, 360))[0]).toBe(0);
  });

  it('a top legend sits between the title and the plot', () => {
    const [, plain] = plotOffset(render({ title: 'T' }));
    const [, top] = plotOffset(render({ title: 'T', legend: { position: 'top' } }));
    expect(top).toBeGreaterThan(plain + 15);
  });

  it('uses legend label overrides, a legend title and dims hidden series', () => {
    const svg = render({ legend: { title: 'Series', labels: { Alpha: 'First' } }, hiddenSeries: ['Beta'] });
    expect(svg).toContain('>First</text>');
    expect(svg).toContain('>Series</text>');
    expect(svg).toMatch(/<g data-hidden="true"><g opacity="0.38">.*?<\/g><text[^>]*text-decoration="line-through">Beta</s);
  });

  it('line series get a line swatch', () => {
    expect(render({ legend: true })).toMatch(/<line x1="[\d.]+" y1="[\d.]+" x2="[\d.]+" y2="[\d.]+" stroke="[^"]+" stroke-width="2.5"/);
  });
});
