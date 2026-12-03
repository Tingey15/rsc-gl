import { useState, type ReactNode } from 'react';
import {
  AreaChart,
  BarChart,
  BoxplotChart,
  CandlestickChart,
  FunnelChart,
  HeatmapChart,
  HistogramChart,
  LineChart,
  PieChart,
  RadarChart,
  RadialBarChart,
  SankeyChart,
  ScatterChart,
  SunburstChart,
  TreemapChart,
  WaffleChart,
  WaterfallChart,
  type EasingName,
} from '@rsc-gl/react';
import { rng } from '../data';
import { useDemoScheme } from '../util';

const EASINGS: EasingName[] = ['cubicInOut', 'cubicOut', 'backOut', 'elasticOut', 'quadOut', 'linear'];

type Animation = { duration: number; easing: EasingName; stagger: number };
interface Props {
  seed: number;
  /** Number of categories / items (each chart uses what makes sense for it). */
  n: number;
  scheme: 'light' | 'dark';
  animation: Animation;
}

const H = 320;
const labels = (n: number) => Array.from({ length: n }, (_, i) => `C${i + 1}`);
const values = (r: () => number, n: number, lo = 10, span = 90) => Array.from({ length: n }, () => Math.round(lo + r() * span));
const names = ['North', 'South', 'East', 'West', 'Central', 'Coast', 'Hills', 'Lakes', 'Plains', 'Valley', 'Delta', 'Ridge', 'Bay', 'Cape', 'Dunes', 'Forest'];

/** One entry per chart type: how it draws with the shared controls (new data, item count, easing, stagger, duration). */
const CHARTS: Record<string, (p: Props) => ReactNode> = {
  Bars: ({ seed, n, scheme, animation }) => {
    const r = rng(seed);
    return (
      <BarChart
        height={H}
        colorScheme={scheme}
        animation={animation}
        xAxis={[{ data: labels(n) }]}
        series={[
          { data: values(r, n), label: 'Alpha' },
          { data: values(r, n, 10, 60), label: 'Beta' },
        ]}
      />
    );
  },
  'Stacked bars': ({ seed, n, scheme, animation }) => {
    const r = rng(seed);
    return (
      <BarChart
        height={H}
        colorScheme={scheme}
        animation={animation}
        xAxis={[{ data: labels(n) }]}
        series={['Laptops', 'Phones', 'Tablets'].map((label) => ({ data: values(r, n, 5, 40), label, stack: 'all' }))}
      />
    );
  },
  'Horizontal bars': ({ seed, n, scheme, animation }) => {
    const r = rng(seed);
    return (
      <BarChart
        height={H}
        colorScheme={scheme}
        animation={animation}
        layout="horizontal"
        yAxis={[{ data: names.slice(0, n) }]}
        series={[{ data: values(r, n), label: 'Sales' }]}
      />
    );
  },
  Lines: ({ seed, n, scheme, animation }) => {
    const r = rng(seed);
    const m = n * 3;
    return (
      <LineChart
        height={H}
        colorScheme={scheme}
        animation={animation}
        xAxis={[{ data: labels(m), scaleType: 'point' }]}
        series={['Visits', 'Sign-ups'].map((label, k) => ({ label, curve: 'monotoneX', showMark: m <= 24, data: values(r, m, 20 + k * 10, 60) }))}
      />
    );
  },
  'Stacked area': ({ seed, n, scheme, animation }) => {
    const r = rng(seed);
    const m = n * 2;
    return (
      <AreaChart
        height={H}
        colorScheme={scheme}
        animation={animation}
        xAxis={[{ data: labels(m), scaleType: 'point' }]}
        series={['Licensing', 'Services', 'Support'].map((label) => ({ label, stack: 'total', data: values(r, m, 10, 30) }))}
      />
    );
  },
  Scatter: ({ seed, n, scheme, animation }) => {
    const r = rng(seed);
    return (
      <ScatterChart
        height={H}
        colorScheme={scheme}
        animation={animation}
        series={['A', 'B'].map((label, k) => ({
          label,
          markerSize: 7,
          data: Array.from({ length: n * 10 }, (_, i) => ({ id: `${k}-${i}`, x: r() * 100, y: 20 + k * 20 + r() * 50 })),
        }))}
      />
    );
  },
  'Pie & donut': ({ seed, n, scheme, animation }) => {
    const r = rng(seed);
    return (
      <PieChart
        height={H}
        colorScheme={scheme}
        animation={animation}
        series={[
          {
            innerRadius: '55%',
            paddingAngle: 1,
            cornerRadius: 4,
            data: names.slice(0, Math.max(2, Math.min(8, n))).map((label, id) => ({ id, label, value: Math.round(5 + r() * 50) })),
          },
        ]}
      />
    );
  },
  Radar: ({ seed, n, scheme, animation }) => {
    const r = rng(seed);
    const metrics = ['Speed', 'Reliability', 'Comfort', 'Safety', 'Efficiency', 'Price', 'Range', 'Noise'].slice(0, Math.max(3, Math.min(8, n)));
    return (
      <RadarChart
        height={H}
        colorScheme={scheme}
        animation={animation}
        series={['Model A', 'Model B'].map((label) => ({ label, metrics, data: values(r, metrics.length, 40, 60) }))}
      />
    );
  },
  Heatmap: ({ seed, n, scheme, animation }) => {
    const r = rng(seed);
    const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
    const hours = labels(n).map((_, i) => `${Math.floor((i * 24) / n)}:00`);
    const data = days.flatMap((day) => hours.map((hour) => ({ day, hour, v: Math.round(r() * 100) })));
    return (
      <HeatmapChart
        height={H}
        colorScheme={scheme}
        animation={animation}
        xAxis={[{ data: hours }]}
        yAxis={[{ data: days }]}
        series={[{ data, xField: 'hour', yField: 'day', valueField: 'v', colorScheme: 'viridis' }]}
      />
    );
  },
  Treemap: ({ seed, n, scheme, animation }) => {
    const r = rng(seed);
    const groups = ['Tech', 'Health', 'Energy', 'Finance'];
    const root = {
      name: 'All',
      children: groups.map((g, gi) => ({
        name: g,
        children: Array.from({ length: Math.max(1, Math.round(n / 3)) }, (_, i) => ({ name: `${g} ${i + 1}`, value: Math.round(5 + r() * 40 + gi) })),
      })),
    };
    return <TreemapChart height={H} colorScheme={scheme} animation={animation} series={[{ root }]} />;
  },
  Sunburst: ({ seed, n, scheme, animation }) => {
    const r = rng(seed);
    const root = {
      name: 'All',
      children: ['Web', 'App', 'Email'].map((g) => ({
        name: g,
        children: Array.from({ length: Math.max(1, Math.round(n / 3)) }, (_, i) => ({ name: `${g} ${i + 1}`, value: Math.round(5 + r() * 40) })),
      })),
    };
    return <SunburstChart height={H} colorScheme={scheme} animation={animation} series={[{ root }]} />;
  },
  Waffle: ({ seed, n, scheme, animation }) => {
    const r = rng(seed);
    const data = names.slice(0, Math.max(2, Math.min(8, Math.round(n / 2)))).map((label) => ({ label, value: Math.round(5 + r() * 40) }));
    // A waffle staggers by default (0.6); its series timing passes the slider's value through, 0 included.
    return <WaffleChart height={H} colorScheme={scheme} animation={animation} series={[{ data, animation: { stagger: animation.stagger } }]} />;
  },
  Funnel: ({ seed, n, scheme, animation }) => {
    const r = rng(seed);
    let v = 10000;
    const data = ['Visited', 'Signed up', 'Activated', 'Subscribed', 'Renewed', 'Upgraded']
      .slice(0, Math.max(3, Math.min(6, n)))
      .map((label) => ({ label, value: (v = Math.round(v * (0.45 + r() * 0.4))) }));
    return <FunnelChart height={H} colorScheme={scheme} animation={animation} series={[{ data, sectionLabel: 'value' }]} />;
  },
  'Radial bars': ({ seed, n, scheme, animation }) => {
    const r = rng(seed);
    return (
      <RadialBarChart
        height={H}
        colorScheme={scheme}
        animation={animation}
        series={[
          {
            data: names.slice(0, Math.max(2, Math.min(8, n))).map((label) => ({ label, value: Math.round(20 + r() * 80) })),
            maxValue: 100,
            innerRadius: '25%',
          },
        ]}
      />
    );
  },
  Waterfall: ({ seed, n, scheme, animation }) => {
    const r = rng(seed);
    const steps = Array.from({ length: Math.max(2, n - 2) }, (_, i) => ({ step: `Item ${i + 1}`, value: Math.round((r() - 0.35) * 120) }));
    const data = [{ step: 'Start', value: 300 }, ...steps, { step: 'Total', total: true }];
    return (
      <WaterfallChart
        height={H}
        colorScheme={scheme}
        animation={animation}
        series={[{ data, dimension: 'step', metric: 'value', totalField: 'total', showValues: true }]}
      />
    );
  },
  Candlestick: ({ seed, n, scheme, animation }) => {
    const r = rng(seed);
    let price = 100;
    const data = Array.from({ length: n * 3 }, (_, i) => {
      const open = price;
      const close = open + (r() - 0.48) * 6;
      price = close;
      return { date: `D${i + 1}`, open, close, high: Math.max(open, close) + r() * 3, low: Math.min(open, close) - r() * 3 };
    });
    return <CandlestickChart height={H} colorScheme={scheme} animation={animation} series={[{ data, dimension: 'date', label: 'Price' }]} />;
  },
  Boxplot: ({ seed, n, scheme, animation }) => {
    const r = rng(seed);
    const groups = names.slice(0, Math.max(2, Math.min(8, n)));
    const data = groups.flatMap((group, gi) => Array.from({ length: 50 }, () => ({ group, ms: 100 + gi * 10 + (r() + r() + r() - 1.5) * (30 + r() * 20) })));
    return <BoxplotChart height={H} colorScheme={scheme} animation={animation} series={[{ data, dimension: 'group', metric: 'ms', label: 'Latency' }]} />;
  },
  Histogram: ({ seed, n, scheme, animation }) => {
    const r = rng(seed);
    // The item count sets the bin count: bars slide and resize to the new edges.
    const data = Array.from({ length: 2000 }, () => 50 + (r() + r() + r() + r() - 2) * (14 + (seed % 3) * 4));
    return <HistogramChart height={H} colorScheme={scheme} animation={animation} series={[{ data, bins: n * 2, domain: [0, 100], label: 'Values' }]} />;
  },
  Sankey: ({ seed, n, scheme, animation }) => {
    const r = rng(seed);
    const v = () => Math.round(50 + r() * 300);
    const sources = names.slice(0, Math.max(2, Math.min(5, Math.round(n / 2))));
    const links = [
      ...sources.map((s) => ({ source: s, target: 'Landing', value: v() })),
      { source: 'Landing', target: 'Trial', value: v() },
      { source: 'Landing', target: 'Bounced', value: v() },
      { source: 'Trial', target: 'Paid', value: v() },
    ];
    return <SankeyChart height={H} colorScheme={scheme} animation={animation} series={[{ links }]} />;
  },
};

/** Pick any chart type and experiment with its data transitions, entrance and easing. */
export default function AnimatedUpdates() {
  const scheme = useDemoScheme();
  const [type, setType] = useState('Bars');
  const [seed, setSeed] = useState(1);
  const [count, setCount] = useState(8);
  const [easing, setEasing] = useState<EasingName>('backOut');
  const [stagger, setStagger] = useState(0.4);
  const [duration, setDuration] = useState(900);
  const Render = CHARTS[type];
  return (
    <div>
      <div style={{ display: 'flex', gap: 8, marginBottom: 10, flexWrap: 'wrap', alignItems: 'center' }}>
        <label style={{ fontSize: 13, display: 'flex', alignItems: 'center', gap: 6 }}>
          Chart
          <select className="btn" value={type} onChange={(e) => setType(e.target.value)} aria-label="Chart type">
            {Object.keys(CHARTS).map((k) => (
              <option key={k}>{k}</option>
            ))}
          </select>
        </label>
        <button className="btn" data-primary onClick={() => setSeed((s) => s + 1)}>
          New data
        </button>
        <button className="btn" onClick={() => setCount((c) => Math.min(16, c + 2))}>
          Add items
        </button>
        <button className="btn" onClick={() => setCount((c) => Math.max(2, c - 2))}>
          Remove items
        </button>
      </div>
      <div style={{ display: 'flex', gap: 14, marginBottom: 10, flexWrap: 'wrap', alignItems: 'center', fontSize: 13 }}>
        <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          Easing
          <select className="btn" aria-label="Easing" value={easing} onChange={(e) => setEasing(e.target.value as EasingName)}>
            {EASINGS.map((e) => (
              <option key={e}>{e}</option>
            ))}
          </select>
        </label>
        <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          Stagger {stagger.toFixed(1)}
          <input type="range" min={0} max={0.9} step={0.1} value={stagger} onChange={(e) => setStagger(Number(e.target.value))} />
        </label>
        <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          Duration {duration} ms
          <input type="range" min={150} max={2500} step={50} value={duration} onChange={(e) => setDuration(Number(e.target.value))} />
        </label>
      </div>
      <Render key={type} seed={seed} n={count} scheme={scheme} animation={{ duration, easing, stagger }} />
    </div>
  );
}
