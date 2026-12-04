// @vitest-environment node
import { renderToString } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BarChart } from '../props/charts';
import { Chart } from '../children/Chart';
import { Bar, Legend, Line } from '../children/components';

const rows = [
  { category: 'A', value: 10, series: 'Chrome' },
  { category: 'B', value: 20, series: 'Chrome' },
  { category: 'A', value: 5, series: 'Firefox' },
];

describe('server rendering', () => {
  afterEach(() => vi.restoreAllMocks());

  it('runs without a window or document', () => {
    expect(typeof window).toBe('undefined');
    expect(typeof document).toBe('undefined');
  });

  it('renders a props chart and a children chart to a host element, without warnings', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    const bar = renderToString(<BarChart dataset={rows} series={[{ dataKey: 'value' }]} xAxis={[{ dataKey: 'category' }]} height={200} />);
    expect(bar).toMatch(/^<div[^>]*height:200px/);
    const composed = renderToString(
      <Chart data={rows} height={240} title="Downloads">
        <Bar color="series" />
        <Line dimension="category" metric="value" />
        <Legend />
      </Chart>,
    );
    expect(composed).toMatch(/^<div[^>]*height:240px/);
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
  });

  it('shows the server SVG until the client takes over', () => {
    const html = renderToString(<BarChart dataset={rows} series={[{ dataKey: 'value' }]} xAxis={[{ dataKey: 'category' }]} serverSvg='<svg data-ssr="1"></svg>' />);
    expect(html).toContain('class="rgl-ssr"');
    expect(html).toContain('data-ssr="1"');
  });
});
