import { useState } from 'react';
import { GLChart } from '@rsc-gl/react';
import { areaSeries, barSeries, pieSeries, type ChartOptions, type PatternInput } from '@rsc-gl/core';
import { months } from '../data';
import { useDemoScheme } from '../util';

type Mode = 'series' | 'auto' | 'none';

const QUARTERS = ['Q1', 'Q2', 'Q3', 'Q4'];

/** Each series (or slice) with its own pattern; `patterns: 'auto'` hands them out with the colors instead. */
const BAR_PATTERNS: PatternInput[] = ['none', 'stripes', { type: 'dots', scale: 1.2 }, { type: 'crosshatch', color: '#ffffff' }];
const SLICES = [
  { label: 'Search', value: 42, pattern: 'none' as const },
  { label: 'Direct', value: 26, pattern: 'stripes-reverse' as const },
  { label: 'Social', value: 18, pattern: 'zigzag' as const },
  { label: 'Email', value: 9, pattern: 'grid' as const },
  { label: 'Other', value: 5, pattern: { type: 'stripes', angle: 0, scale: 0.75 } as PatternInput },
];

export default function PatternsDemo() {
  const scheme = useDemoScheme();
  const [mode, setMode] = useState<Mode>('series');
  const own = mode === 'series';
  // 'auto': the chart picks the patterns; 'none': plain fills.
  const common: Partial<ChartOptions> = { colorScheme: scheme, legend: true, patterns: mode === 'auto' ? 'auto' : undefined };

  const bars: ChartOptions = {
    ...common,
    xAxis: [{ data: QUARTERS }],
    yAxis: [{}],
    series: ['North', 'South', 'East', 'West'].map((label, i) => ({
      type: 'bar' as const,
      label,
      data: QUARTERS.map((_, q) => 20 + ((i * 7 + q * 11) % 17) + q * 4),
      pattern: own ? BAR_PATTERNS[i] : undefined,
    })),
  };
  const pie: ChartOptions = {
    ...common,
    series: [{ type: 'pie' as const, innerRadius: '45%', data: SLICES.map((s) => (own ? s : { label: s.label, value: s.value })) }],
  };
  const area: ChartOptions = {
    ...common,
    xAxis: [{ data: months, scaleType: 'point' }],
    yAxis: [{}],
    series: ['Plan', 'Actual'].map((label, i) => ({
      type: 'area' as const,
      label,
      stack: 'total',
      data: months.map((_, m) => Math.round(30 + 12 * Math.sin(m / 2 + i) + m * (i + 1))),
      pattern: own ? (i ? 'dots' : 'stripes') : undefined,
    })),
  };

  return (
    <div>
      <div role="radiogroup" aria-label="Pattern mode" style={{ display: 'flex', gap: 8, marginBottom: 10, flexWrap: 'wrap' }}>
        {(
          [
            ['series', 'Per series / slice'],
            ['auto', "patterns: 'auto'"],
            ['none', 'No patterns'],
          ] as const
        ).map(([m, text]) => (
          <button key={m} type="button" className="btn" role="radio" aria-checked={mode === m} data-active={mode === m || undefined} onClick={() => setMode(m)}>
            {text}
          </button>
        ))}
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: 16 }}>
        <GLChart height={260} options={bars} seriesTypes={[barSeries]} />
        <GLChart height={260} options={pie} seriesTypes={[pieSeries]} />
        <GLChart height={260} options={area} seriesTypes={[areaSeries]} />
      </div>
    </div>
  );
}
