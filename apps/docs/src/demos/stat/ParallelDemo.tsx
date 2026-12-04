import { useState } from 'react';
import { ParallelCoordinatesChart } from '@rsc-gl/react';
import { rng } from '../data';
import { useDemoScheme } from '../util';

// 150 generated cars: economy, power, weight, acceleration and region.
const r = rng(31);
const regions = ['North America', 'Europe', 'Asia'];
const cars = Array.from({ length: 150 }, (_, i) => {
  const region = regions[i % 3];
  const cylinders = [4, 4, 6, 8][Math.floor(r() * (region === 'North America' ? 4 : 2.6))];
  const weight = 900 + cylinders * 160 + r() * 450;
  const power = 50 + cylinders * 16 + r() * 40;
  return {
    name: `Model ${i + 1}`,
    region,
    cylinders,
    power: Math.round(power),
    weight: Math.round(weight),
    economy: Math.round((48 - weight / 80 + r() * 6) * 10) / 10,
    acceleration: Math.round((22 - power / 14 + r() * 3) * 10) / 10,
  };
});

export default function ParallelDemo() {
  const scheme = useDemoScheme();
  const [byRegion, setByRegion] = useState(true);
  return (
    <div>
      <div style={{ display: 'flex', gap: 8, marginBottom: 10 }}>
        <button className="btn" aria-pressed={byRegion} data-primary={byRegion} onClick={() => setByRegion(true)}>
          color by region
        </button>
        <button className="btn" aria-pressed={!byRegion} data-primary={!byRegion} onClick={() => setByRegion(false)}>
          color by economy
        </button>
      </div>
      <ParallelCoordinatesChart
        height={380}
        colorScheme={scheme}
        series={[
          {
            data: cars,
            labelField: 'name',
            colorBy: byRegion ? 'region' : 'economy',
            colorScheme: 'viridis',
            dimensions: ['cylinders', { field: 'power', label: 'Power (hp)' }, { field: 'weight', label: 'Weight (kg)' }, { field: 'economy', label: 'Economy (mpg)' }, { field: 'acceleration', label: '0–100 (s)', reverse: true }, 'region'],
            curve: 'smooth',
          },
        ]}
      />
    </div>
  );
}
