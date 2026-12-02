import { useMemo, useState } from 'react';
import { Histogram2DChart } from '@rsc-gl/react';
import { rng } from '../data';
import { useDemoScheme } from '../util';

/** 20,000 (age, income) pairs from two clusters, binned into a grid colored by count. */
export default function TwoDimensionalDemo() {
  const scheme = useDemoScheme();
  const [bins, setBins] = useState(18);
  const [scale, setScale] = useState<'linear' | 'sqrt' | 'log'>('linear');
  const { ages, incomes } = useMemo(() => {
    const r = rng(4);
    const gauss = () => Math.sqrt(-2 * Math.log(r() || 1e-9)) * Math.cos(2 * Math.PI * r());
    const n = 20000;
    const ages = new Float64Array(n);
    const incomes = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const a = gauss();
      const b = gauss();
      ages[i] = i % 3 ? 40 + a * 9 : 70 + a * 6;
      incomes[i] = i % 3 ? 60 + (a * 0.6 + b * 0.8) * 8 : 30 + b * 6;
    }
    return { ages, incomes };
  }, []);
  return (
    <div>
      <div style={{ display: 'flex', gap: 8, marginBottom: 10, flexWrap: 'wrap', alignItems: 'center' }}>
        {[10, 18, 28, 48].map((b) => (
          <button key={b} className="btn" data-primary={bins === b} aria-pressed={bins === b} onClick={() => setBins(b)}>
            {b} × {b} bins
          </button>
        ))}
        <select className="btn" value={scale} onChange={(e) => setScale(e.target.value as typeof scale)} aria-label="Color scale">
          <option value="linear">Linear colors</option>
          <option value="sqrt">Square-root colors</option>
          <option value="log">Log colors</option>
        </select>
      </div>
      <Histogram2DChart
        height={380}
        colorScheme={scheme}
        xAxis={[{ label: 'Age' }]}
        yAxis={[{ label: 'Income (k)' }]}
        series={[{ x: ages, y: incomes, bins, colorScheme: 'viridis', colorScale: scale, label: 'Count' }]}
      />
    </div>
  );
}
