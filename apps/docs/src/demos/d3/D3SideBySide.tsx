import { BarChart, ChartsEngineProvider, LineChart } from '@rsc-gl/react';
import { d3CanvasBackend, d3SvgBackend } from '@rsc-gl/core/d3';
import { revenue } from '../data';
import { useDemoScheme } from '../util';

// Each provider pins its charts to one renderer, whatever the page uses.
const SVG = [d3SvgBackend];
const CANVAS = [d3CanvasBackend];

export default function D3SideBySide() {
  const scheme = useDemoScheme();
  const bars = (
    <BarChart
      height={260}
      colorScheme={scheme}
      title="Bars"
      xAxis={[{ data: revenue.months }]}
      series={[
        { data: revenue.product, label: 'Product' },
        { data: revenue.services, label: 'Services' },
      ]}
    />
  );
  const lines = (
    <LineChart
      height={260}
      colorScheme={scheme}
      title="Lines"
      xAxis={[{ data: revenue.months, scaleType: 'point' }]}
      series={[
        { data: revenue.product, label: 'Product', showMark: true, area: true },
        { data: revenue.licensing, label: 'Licensing', showMark: true, lineType: 'dashed' },
      ]}
    />
  );
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: 16 }}>
      <div>
        <p style={{ margin: '0 0 6px', fontWeight: 600 }}>D3 SVG</p>
        <ChartsEngineProvider backends={SVG}>
          {bars}
          {lines}
        </ChartsEngineProvider>
      </div>
      <div>
        <p style={{ margin: '0 0 6px', fontWeight: 600 }}>D3 Canvas</p>
        <ChartsEngineProvider backends={CANVAS}>
          {bars}
          {lines}
        </ChartsEngineProvider>
      </div>
    </div>
  );
}
