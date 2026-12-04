import { useMemo, useState } from 'react';
import { HexbinChart } from '@rsc-gl/react';
import { rng } from '../data';
import { useDemoScheme } from '../util';

// 30,000 taxi trips: distance (km) against fare, with a flat airport fare cluster.
const N = 30000;
const r = rng(8);
const normal = () => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());
const x = new Float64Array(N);
const y = new Float64Array(N);
for (let i = 0; i < N; i++) {
  const airport = r() < 0.08;
  const km = airport ? 18 + normal() * 2 : Math.exp(1.1 + 0.6 * normal());
  x[i] = Math.min(30, Math.max(0.3, km));
  y[i] = airport ? 52 + normal() * 1.5 : 3.5 + x[i] * 1.9 + normal() * (1 + x[i] * 0.2);
}

export default function HexbinDemo() {
  const scheme = useDemoScheme();
  const [bins, setBins] = useState(28);
  const [log, setLog] = useState(true);
  const series = useMemo(() => [{ x, y, bins, colorScale: log ? ('log' as const) : ('linear' as const), colorScheme: 'viridis', label: 'Trips' }], [bins, log]);
  return (
    <div>
      <div style={{ display: 'flex', gap: 12, marginBottom: 10, alignItems: 'center', flexWrap: 'wrap' }}>
        <label>
          Hexagons across{' '}
          <input type="range" min={10} max={60} value={bins} onChange={(e) => setBins(Number(e.target.value))} aria-label="Hexagons across the x axis" /> {bins}
        </label>
        <button className="btn" aria-pressed={log} data-primary={log} onClick={() => setLog((v) => !v)}>
          log color scale
        </button>
      </div>
      <HexbinChart height={360} colorScheme={scheme} xAxis={[{ label: 'Distance (km)' }]} yAxis={[{ label: 'Fare' }]} series={series} />
    </div>
  );
}
