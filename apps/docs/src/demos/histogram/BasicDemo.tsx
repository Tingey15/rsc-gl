import { useState } from 'react';
import { HistogramChart, type HistogramBinMethod } from '@rsc-gl/react';
import { rng } from '../data';
import { useDemoScheme } from '../util';

// 5,000 API response times (ms): a skewed, log-normal distribution.
const r = rng(11);
const normal = () => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());
const latency = Array.from({ length: 5000 }, () => Math.exp(4.6 + 0.45 * normal()));

const METHODS: HistogramBinMethod[] = ['sturges', 'scott', 'freedman-diaconis', 'sqrt'];

export default function BasicDemo() {
  const scheme = useDemoScheme();
  const [binMethod, setBinMethod] = useState<HistogramBinMethod>('freedman-diaconis');
  return (
    <div>
      <div role="group" aria-label="Bin rule" style={{ display: 'flex', gap: 8, marginBottom: 10, flexWrap: 'wrap' }}>
        {METHODS.map((m) => (
          <button key={m} className="btn" data-primary={binMethod === m} aria-pressed={binMethod === m} onClick={() => setBinMethod(m)}>
            {m}
          </button>
        ))}
      </div>
      <HistogramChart
        height={320}
        colorScheme={scheme}
        xAxis={[{ label: 'Response time (ms)' }]}
        yAxis={[{ label: 'Requests' }]}
        series={[{ data: latency, binMethod, label: 'Requests' }]}
      />
    </div>
  );
}
