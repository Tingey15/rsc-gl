import { useState } from 'react';
import { LollipopChart } from '@rsc-gl/react';
import { useDemoScheme } from '../util';

// Net promoter score per product (negative scores hang below the baseline).
const nps = [
  { product: 'Mail', score: 42 },
  { product: 'Calendar', score: 35 },
  { product: 'Drive', score: 51 },
  { product: 'Notes', score: 18 },
  { product: 'Chat', score: -6 },
  { product: 'Photos', score: 29 },
  { product: 'Tasks', score: 12 },
];

export default function LollipopDemo() {
  const scheme = useDemoScheme();
  const [horizontal, setHorizontal] = useState(false);
  return (
    <div>
      <div style={{ display: 'flex', gap: 8, marginBottom: 10 }}>
        <button className="btn" aria-pressed={horizontal} data-primary={horizontal} onClick={() => setHorizontal((v) => !v)}>
          horizontal
        </button>
      </div>
      <LollipopChart
        height={320}
        colorScheme={scheme}
        series={[{ data: nps, dimension: 'product', metric: 'score', showValues: true, label: 'NPS', layout: horizontal ? 'horizontal' : 'vertical' }]}
      />
    </div>
  );
}
