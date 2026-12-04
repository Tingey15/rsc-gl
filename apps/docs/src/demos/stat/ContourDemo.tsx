import { useState } from 'react';
import { ContourChart } from '@rsc-gl/react';
import { rng } from '../data';
import { useDemoScheme } from '../util';

// Eruption duration against waiting time for a geyser: two clusters.
const r = rng(3);
const normal = () => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());
const data = Array.from({ length: 1200 }, () => {
  const long = r() < 0.64;
  return long ? { duration: 4.3 + normal() * 0.4, wait: 80 + normal() * 6 } : { duration: 2 + normal() * 0.25, wait: 54 + normal() * 5.5 };
});

const MODES = { 'bands + lines': { fill: true, lines: true }, bands: { fill: true, lines: false }, lines: { fill: false, lines: true } } as const;

export default function ContourDemo() {
  const scheme = useDemoScheme();
  const [mode, setMode] = useState<keyof typeof MODES>('bands + lines');
  const [levels, setLevels] = useState(10);
  return (
    <div>
      <div style={{ display: 'flex', gap: 8, marginBottom: 10, alignItems: 'center', flexWrap: 'wrap' }}>
        {(Object.keys(MODES) as (keyof typeof MODES)[]).map((m) => (
          <button key={m} className="btn" data-primary={mode === m} aria-pressed={mode === m} onClick={() => setMode(m)}>
            {m}
          </button>
        ))}
        <label style={{ marginLeft: 8 }}>
          Levels <input type="range" min={3} max={20} value={levels} onChange={(e) => setLevels(Number(e.target.value))} aria-label="Number of levels" /> {levels}
        </label>
      </div>
      <ContourChart
        height={360}
        colorScheme={scheme}
        xAxis={[{ label: 'Eruption (min)' }]}
        yAxis={[{ label: 'Wait (min)' }]}
        series={[{ data, xField: 'duration', yField: 'wait', thresholds: levels, colorScheme: 'blues', ...MODES[mode] }]}
      />
    </div>
  );
}
