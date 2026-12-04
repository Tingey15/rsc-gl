import { useState } from 'react';
import { SlopeChart } from '@rsc-gl/react';
import { useDemoScheme } from '../util';

// Share of commuters by mode, before and after a city's transit expansion.
const data = [
  { mode: 'Car', before: 54, after: 41 },
  { mode: 'Bus', before: 14, after: 17 },
  { mode: 'Rail', before: 11, after: 19 },
  { mode: 'Bike', before: 6, after: 10 },
  { mode: 'Walk', before: 9, after: 9 },
  { mode: 'Remote', before: 6, after: 4 },
];

export default function SlopeDemo() {
  const scheme = useDemoScheme();
  const [direction, setDirection] = useState(true);
  return (
    <div>
      <div style={{ display: 'flex', gap: 8, marginBottom: 10 }}>
        <button className="btn" aria-pressed={direction} data-primary={direction} onClick={() => setDirection((v) => !v)}>
          color by direction
        </button>
      </div>
      <SlopeChart
        height={360}
        colorScheme={scheme}
        series={[{ data, labelField: 'mode', startField: 'before', endField: 'after', startLabel: '2019', endLabel: '2025', colorBy: direction ? 'direction' : 'row', valueFormatter: (v) => (v === null ? '' : `${v}%`) }]}
      />
    </div>
  );
}
