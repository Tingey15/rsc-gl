import { useEffect, useMemo, useRef, useState } from 'react';
import { HistogramChart, histogramBins } from '@rsc-gl/react';
import { useInView } from '../showcase/shared';
import { useDemoScheme } from '../util';

const N = 1_000_000;
const HEIGHT = 320;

/** 1M values from a mixture of three normal distributions, in one typed array. */
function makeValues(): Float64Array {
  let s = 99;
  const r = () => ((s = (s * 1664525 + 1013904223) >>> 0) + 0.5) / 4294967296;
  const out = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    const g = Math.sqrt(-2 * Math.log(r())) * Math.cos(2 * Math.PI * r());
    const u = r();
    out[i] = u < 0.5 ? 35 + 8 * g : u < 0.8 ? 62 + 5 * g : 80 + 3 * g;
  }
  return out;
}

export default function MillionValuesDemo() {
  const scheme = useDemoScheme();
  const box = useRef<HTMLDivElement>(null);
  const inView = useInView(box);
  // The values are generated the first time the demo scrolls into view, not on page open.
  const [values, setValues] = useState<Float64Array | null>(null);
  useEffect(() => {
    if (!inView || values) return;
    const id = setTimeout(() => setValues(makeValues()));
    return () => clearTimeout(id);
  }, [inView, values]);
  const [bins, setBins] = useState(40);
  const series = values && { data: values, bins, domain: [0, 100] as [number, number], label: 'Values' };
  // Bin here first to time it; the chart then reuses the cached result.
  const ms = useMemo(() => {
    if (!series) return null;
    const t = performance.now();
    histogramBins(series);
    return performance.now() - t;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [values, bins]);
  return (
    <div ref={box}>
      <div style={{ display: 'flex', gap: 14, marginBottom: 10, flexWrap: 'wrap', alignItems: 'center', fontSize: 13 }}>
        <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          Bins {bins}
          <input type="range" min={5} max={200} step={1} value={bins} onChange={(e) => setBins(Number(e.target.value))} aria-label="Bin count" />
        </label>
        <span style={{ color: 'var(--muted)', fontVariantNumeric: 'tabular-nums' }}>
          {ms === null ? `Generating ${N.toLocaleString()} values…` : `${N.toLocaleString()} values binned in ${ms.toFixed(1)} ms`}
        </span>
      </div>
      {series ? <HistogramChart height={HEIGHT} colorScheme={scheme} series={[series]} /> : <div style={{ height: HEIGHT }} />}
    </div>
  );
}
