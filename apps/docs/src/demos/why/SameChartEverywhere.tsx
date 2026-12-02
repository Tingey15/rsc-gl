import { useState } from 'react';
import { BarChart, ChartsEngineProvider, DEFAULT_BACKENDS } from '@rsc-gl/react';
import { d3CanvasBackend, d3SvgBackend } from '@rsc-gl/core/d3';
import { revenue } from '../data';
import { useDemoScheme } from '../util';

// One provider per panel pins its chart to a renderer, whatever the page uses.
const PANELS = [
  { title: 'WebGPU / WebGL2', backends: DEFAULT_BACKENDS },
  { title: 'D3 SVG', backends: [d3SvgBackend] },
  { title: 'D3 Canvas', backends: [d3CanvasBackend] },
];
const NAMES: Record<string, string> = { webgpu: 'WebGPU', webgl2: 'WebGL2', 'd3-svg': 'D3 SVG', 'd3-canvas': 'D3 Canvas' };

/** The chart: the same element in every panel. Only the provider around it differs. */
function Revenue({ onBackend }: { onBackend: (backend: string) => void }) {
  const scheme = useDemoScheme();
  return (
    <BarChart
      height={240}
      colorScheme={scheme}
      title="Revenue"
      xAxis={[{ data: revenue.months }]}
      series={[
        { data: revenue.product, label: 'Product' },
        { data: revenue.services, label: 'Services' },
      ]}
      onBackend={onBackend}
    />
  );
}

function Panel({ title, backends }: (typeof PANELS)[number]) {
  const [used, setUsed] = useState<string | null>(null);
  return (
    <div style={{ minWidth: 0 }}>
      <p style={{ margin: '0 0 6px', display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
        <b>{title}</b>
        <span style={{ fontSize: 12, color: 'var(--muted)' }}>{used ? `drawn with ${NAMES[used] ?? used}` : '…'}</span>
      </p>
      <ChartsEngineProvider backends={backends}>
        <Revenue onBackend={setUsed} />
      </ChartsEngineProvider>
    </div>
  );
}

export default function SameChartEverywhere() {
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 260px), 1fr))', gap: 16 }}>
      {PANELS.map((p) => (
        <Panel key={p.title} {...p} />
      ))}
    </div>
  );
}
