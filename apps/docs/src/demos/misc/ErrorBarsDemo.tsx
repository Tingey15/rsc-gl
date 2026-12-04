import { useState } from 'react';
import { BarChart, LineChart, ScatterChart } from '@rsc-gl/react';
import { useDemoScheme } from '../util';

/** Mean response time per region with a 95% confidence interval. */
const regions = [
  { region: 'North', mean: 182, ciLow: 164, ciHigh: 203 },
  { region: 'East', mean: 236, ciLow: 205, ciHigh: 262 },
  { region: 'South', mean: 154, ciLow: 146, ciHigh: 161 },
  { region: 'West', mean: 205, ciLow: 171, ciHigh: 248 },
];

/** Measurements with a standard error on both axes. */
const samples = Array.from({ length: 14 }, (_, i) => {
  const x = 1 + i * 0.7;
  return { x, y: 2 + x * 1.6 + Math.sin(i * 1.7) * 1.4, ex: 0.12 + (i % 3) * 0.06, ey: 0.5 + (i % 4) * 0.3 };
});

/** Weekly forecast: the band widens with the horizon. */
const weeks = Array.from({ length: 20 }, (_, i) => {
  const value = 40 + i * 1.8 + Math.sin(i / 2) * 6;
  const spread = 2 + i * 0.6;
  return { week: i + 1, value: Math.round(value * 10) / 10, low: Math.round((value - spread) * 10) / 10, high: Math.round((value + spread * 1.3) * 10) / 10 };
});

/** Error bars on bars, scatter points and lines: a ± error, `[low, high]` per item, or `{ low, high }` fields. */
export default function ErrorBarsDemo() {
  const scheme = useDemoScheme();
  const [style, setStyle] = useState<'bars' | 'band'>('band');
  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <BarChart
        height={260}
        colorScheme={scheme}
        title="Response time by region (95% CI)"
        xAxis={[{ scaleType: 'band' }]}
        yAxis={[{ label: 'ms' }]}
        series={[{ data: regions, dimension: 'region', metric: 'mean', label: 'Mean', errorY: { low: 'ciLow', high: 'ciHigh' } }]}
      />
      <ScatterChart
        height={260}
        colorScheme={scheme}
        title="Calibration (± standard error)"
        grid={{ horizontal: true, vertical: true }}
        series={[{ data: samples, label: 'Samples', errorX: 'ex', errorY: 'ey', markerSize: 7, errorBar: { capWidth: 6 } }]}
      />
      <div>
        <div style={{ display: 'flex', gap: 8, marginBottom: 8 }} role="group" aria-label="Interval style">
          {(['band', 'bars'] as const).map((s) => (
            <button key={s} className="btn" aria-pressed={style === s} onClick={() => setStyle(s)}>
              errorStyle: '{s}'
            </button>
          ))}
        </div>
        <LineChart
          height={260}
          colorScheme={scheme}
          title="Forecast with an 80% interval"
          xAxis={[{ scaleType: 'linear', label: 'Week' }]}
          series={[{ data: weeks, dimension: 'week', metric: 'value', label: 'Forecast', errorY: { low: 'low', high: 'high' }, errorStyle: style, showMark: style === 'bars' }]}
        />
      </div>
    </div>
  );
}
