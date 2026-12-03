import { feature } from 'topojson-client';
import world from 'world-atlas/countries-110m.json';
import {
  AreaChart,
  BarChart,
  BoxplotChart,
  BulletChart,
  CandlestickChart,
  ChordChart,
  FunnelChart,
  GanttChart,
  HeatmapChart,
  HistogramChart,
  LineChart,
  MapChart,
  MorphChart,
  PieChart,
  RadarChart,
  RadialBarChart,
  RadialLineChart,
  SankeyChart,
  ScatterChart,
  SunburstChart,
  TreemapChart,
  VennChart,
  WaffleChart,
  WaterfallChart,
} from '@rsc-gl/react';
import { rng } from '../data';
import { useDemoScheme } from '../util';
import { A11yCard, A11yGrid } from './A11yCard';

const H = 220;
const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug'];
const r = rng(7);

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const countries = feature(world as any, (world as any).objects.countries) as unknown as {
  type: 'FeatureCollection';
  features: { id: string; properties: { name: string } }[];
};
const regions = countries.features.slice(0, 60).map((f) => ({ id: String(f.id), name: f.properties.name, value: Math.round(r() * 100) }));
const latency = Array.from({ length: 600 }, () => Math.round(120 + (r() + r() + r() - 1.5) * 80));
// Data is made once, so re-renders (theme, backend) keep what the descriptions and transcripts describe.
const samples = Array.from({ length: 40 }, (_, i) => ({ x: i * 2 + r() * 10, y: 20 + i * 1.5 + r() * 15, id: i }));
const visits = ['Mon', 'Tue', 'Wed'].flatMap((day) => ['9:00', '12:00', '15:00', '18:00'].map((hour) => ({ day, hour, v: Math.round(r() * 100) })));
const groups = ['A', 'B', 'C'].flatMap((group, gi) => Array.from({ length: 50 }, () => ({ group, ms: 100 + gi * 20 + (r() + r() + r() - 1.5) * 40 })));
let price = 100;
const candles = Array.from({ length: 16 }, (_, i) => {
  const open = price;
  const close = open + (r() - 0.45) * 6;
  price = close;
  return { date: `Mar ${i + 1}`, open, close, high: Math.max(open, close) + r() * 3, low: Math.min(open, close) - r() * 3 };
});
const hierarchy = {
  name: 'All',
  children: [
    {
      name: 'Tech',
      children: [
        { name: 'Chips', value: 30 },
        { name: 'Cloud', value: 45 },
        { name: 'Software', value: 25 },
      ],
    },
    {
      name: 'Health',
      children: [
        { name: 'Pharma', value: 28 },
        { name: 'Devices', value: 12 },
      ],
    },
    { name: 'Energy', value: 35 },
  ],
};

/** One card per 2D chart type: arrow through any of them and read what a screen reader hears. */
export default function A11yGallery() {
  const scheme = useDemoScheme();
  const common = { height: H, colorScheme: scheme };
  return (
    <A11yGrid>
      <A11yCard title="Bar">
        <BarChart
          {...common}
          title="Quarterly revenue"
          xAxis={[{ data: ['Q1', 'Q2', 'Q3', 'Q4'] }]}
          series={[
            { data: [42, 58, 61, 77], label: '2025' },
            { data: [51, 63, 70, 88], label: '2026' },
          ]}
        />
      </A11yCard>
      <A11yCard title="Line">
        <LineChart
          {...common}
          title="Site visits"
          xAxis={[{ data: months, scaleType: 'point' }]}
          series={[{ data: [40, 38, 52, 61, 58, 70, 84, 98], label: 'Visits' }]}
        />
      </A11yCard>
      <A11yCard title="Stacked area">
        <AreaChart
          {...common}
          xAxis={[{ data: months, scaleType: 'point' }]}
          series={[
            { data: [20, 24, 22, 30, 28, 34, 38, 41], label: 'Licensing', stack: 'total' },
            { data: [15, 18, 25, 22, 27, 26, 30, 33], label: 'Services', stack: 'total' },
          ]}
        />
      </A11yCard>
      <A11yCard title="Scatter">
        <ScatterChart {...common} series={[{ data: samples, label: 'Samples', markerSize: 6 }]} />
      </A11yCard>
      <A11yCard title="Pie">
        <PieChart
          {...common}
          title="Browser share"
          series={[
            {
              innerRadius: '55%',
              data: [
                { id: 'chrome', label: 'Chrome', value: 5200 },
                { id: 'safari', label: 'Safari', value: 2400 },
                { id: 'edge', label: 'Edge', value: 800 },
                { id: 'other', label: 'Other', value: 500 },
              ],
            },
          ]}
        />
      </A11yCard>
      <A11yCard title="Radar">
        <RadarChart
          {...common}
          series={['Model A', 'Model B'].map((label, k) => ({
            label,
            metrics: ['Speed', 'Comfort', 'Safety', 'Range', 'Price'],
            data: [70 + k * 10, 80 - k * 15, 90, 60 + k * 20, 75 - k * 5],
          }))}
        />
      </A11yCard>
      <A11yCard title="Sunburst">
        <SunburstChart {...common} hideLegend series={[{ root: hierarchy }]} />
      </A11yCard>
      <A11yCard title="Chord">
        <ChordChart
          {...common}
          hideLegend
          series={[
            {
              names: ['Europe', 'Americas', 'Asia', 'Africa'],
              matrix: [
                [0, 30, 45, 10],
                [25, 0, 40, 5],
                [50, 35, 0, 15],
                [12, 4, 18, 0],
              ],
            },
          ]}
        />
      </A11yCard>
      <A11yCard title="Radial bars">
        <RadialBarChart
          {...common}
          hideLegend
          series={[
            {
              data: [
                { label: 'Move', value: 72 },
                { label: 'Exercise', value: 45 },
                { label: 'Stand', value: 90 },
              ],
              maxValue: 100,
              innerRadius: '30%',
            },
          ]}
        />
      </A11yCard>
      <A11yCard title="Funnel">
        <FunnelChart
          {...common}
          hideLegend
          series={[
            {
              data: [
                { label: 'Visited', value: 10000 },
                { label: 'Signed up', value: 4200 },
                { label: 'Activated', value: 2100 },
                { label: 'Paid', value: 640 },
              ],
            },
          ]}
        />
      </A11yCard>
      <A11yCard title="Waffle">
        <WaffleChart
          {...common}
          title="Commute mode"
          legend={{ position: 'bottom' }}
          series={[
            {
              label: 'Commuters',
              data: [
                { label: 'Car', value: 46 },
                { label: 'Transit', value: 27 },
                { label: 'Bike', value: 12 },
                { label: 'Walk', value: 9 },
              ],
              total: 100,
            },
          ]}
        />
      </A11yCard>
      <A11yCard title="Treemap">
        <TreemapChart {...common} hideLegend series={[{ root: hierarchy }]} />
      </A11yCard>
      <A11yCard title="Sankey">
        <SankeyChart
          {...common}
          series={[
            {
              links: [
                { source: 'Search', target: 'Landing', value: 320 },
                { source: 'Social', target: 'Landing', value: 120 },
                { source: 'Landing', target: 'Trial', value: 260 },
                { source: 'Landing', target: 'Bounced', value: 180 },
                { source: 'Trial', target: 'Paid', value: 90 },
              ],
            },
          ]}
        />
      </A11yCard>
      <A11yCard title="Venn">
        <VennChart
          {...common}
          series={[
            {
              sets: [
                { sets: ['Design'], size: 120 },
                { sets: ['Code'], size: 180 },
                { sets: ['Design', 'Code'], size: 45 },
              ],
            },
          ]}
        />
      </A11yCard>
      <A11yCard title="Bullet">
        <BulletChart
          {...common}
          series={[
            {
              data: [
                { label: 'Revenue', value: 820, target: 900 },
                { label: 'Profit', value: 310, target: 250 },
                { label: 'Orders', value: 1450, target: 1400 },
              ],
            },
          ]}
        />
      </A11yCard>
      <A11yCard title="Heatmap">
        <HeatmapChart
          {...common}
          legend={{ position: 'bottom' }}
          xAxis={[{ data: ['9:00', '12:00', '15:00', '18:00'] }]}
          yAxis={[{ data: ['Mon', 'Tue', 'Wed'] }]}
          series={[{ data: visits, xField: 'hour', yField: 'day', valueField: 'v', label: 'Visits' }]}
        />
      </A11yCard>
      <A11yCard title="Candlestick">
        <CandlestickChart {...common} series={[{ data: candles, dimension: 'date', label: 'ACME' }]} />
      </A11yCard>
      <A11yCard title="Gantt (range bars)">
        <GanttChart
          {...common}
          series={[
            {
              data: [
                { task: 'Research', start: '2026-01-05', end: '2026-01-23', progress: 1 },
                { task: 'Design', start: '2026-01-19', end: '2026-02-13', progress: 0.8 },
                { task: 'Build', start: '2026-02-02', end: '2026-03-20', progress: 0.4 },
              ],
              dimension: 'task',
              start: 'start',
              end: 'end',
              progressField: 'progress',
            },
          ]}
        />
      </A11yCard>
      <A11yCard title="Waterfall">
        <WaterfallChart
          {...common}
          series={[
            {
              data: [
                { step: 'Revenue', value: 480 },
                { step: 'Costs', value: -190 },
                { step: 'Gross', total: true },
                { step: 'Opex', value: -120 },
                { step: 'Net', total: true },
              ],
              dimension: 'step',
              metric: 'value',
              totalField: 'total',
            },
          ]}
        />
      </A11yCard>
      <A11yCard title="Boxplot">
        <BoxplotChart {...common} series={[{ data: groups, dimension: 'group', metric: 'ms', label: 'Latency' }]} />
      </A11yCard>
      <A11yCard title="Histogram">
        <HistogramChart {...common} series={[{ data: latency, label: 'Requests' }]} />
      </A11yCard>
      <A11yCard title="Map">
        <MapChart {...common} series={[{ geoJson: countries, regions, label: 'Index' }]} />
      </A11yCard>
      <A11yCard title="Radial line">
        <RadialLineChart
          {...common}
          series={[{ data: months.map((m, i) => ({ angle: m, value: 10 + Math.sin(i / 1.3) * 6 + 6 })), label: 'Temperature', area: true }]}
        />
      </A11yCard>
      <A11yCard title="Morph">
        <MorphChart
          {...common}
          series={[
            {
              data: [
                { label: 'Search', value: 38 },
                { label: 'Social', value: 22 },
                { label: 'Email', value: 14 },
                { label: 'Direct', value: 26 },
              ],
              mode: 'donut',
            },
          ]}
        />
      </A11yCard>
    </A11yGrid>
  );
}
