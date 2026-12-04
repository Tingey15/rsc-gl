import { useState } from 'react';
import { ViolinChart } from '@rsc-gl/react';
import { rng } from '../data';
import { useDemoScheme } from '../util';

// Delivery times (days) for four shipping options: one skewed, one bimodal.
const r = rng(21);
const normal = () => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());
const data = [
  ...Array.from({ length: 220 }, () => ({ option: 'Standard', days: 4 + Math.exp(0.9 + 0.35 * normal()) })),
  ...Array.from({ length: 180 }, () => ({ option: 'Express', days: 1.6 + Math.abs(normal()) * 0.7 })),
  ...Array.from({ length: 200 }, () => ({ option: 'Economy', days: r() < 0.55 ? 7 + normal() * 1.1 : 11 + normal() * 1.4 })),
  ...Array.from({ length: 140 }, () => ({ option: 'Pickup', days: 2.5 + normal() * 0.9 })),
];

const INNER = ['box', 'quartiles', 'none'] as const;

export default function ViolinDemo() {
  const scheme = useDemoScheme();
  const [inner, setInner] = useState<(typeof INNER)[number]>('box');
  const [horizontal, setHorizontal] = useState(false);
  return (
    <div>
      <div role="group" aria-label="Violin options" style={{ display: 'flex', gap: 8, marginBottom: 10, flexWrap: 'wrap' }}>
        {INNER.map((m) => (
          <button key={m} className="btn" data-primary={inner === m} aria-pressed={inner === m} onClick={() => setInner(m)}>
            {m}
          </button>
        ))}
        <button className="btn" aria-pressed={horizontal} data-primary={horizontal} onClick={() => setHorizontal((h) => !h)}>
          horizontal
        </button>
      </div>
      <ViolinChart
        height={340}
        colorScheme={scheme}
        yAxis={horizontal ? undefined : [{ label: 'Delivery time (days)' }]}
        xAxis={horizontal ? [{ label: 'Delivery time (days)' }] : undefined}
        series={[{ data, dimension: 'option', metric: 'days', label: 'Delivery time', inner, layout: horizontal ? 'horizontal' : 'vertical', numberFormat: '.1f' }]}
      />
    </div>
  );
}
