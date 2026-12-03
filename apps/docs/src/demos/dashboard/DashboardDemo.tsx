import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  BarChart,
  CandlestickChart,
  FunnelChart,
  Gauge,
  HeatmapChart,
  HistogramChart,
  LineChart,
  MapChart,
  PieChart,
  RadarChart,
  SankeyChart,
  ScatterChart,
  SparkLineChart,
  TreemapChart,
  WaffleChart,
} from '@rsc-gl/react';
import { Bar3DChart } from '@rsc-gl/3d/react';
import { useDemoScheme } from '../util';
import { buildDashboard, countries, formatKpi, RANGES, REGION_COLORS, REGIONS, type RangeId, type Region } from './data';
import { ExportMenu } from './ExportMenu';
import { DASHBOARD_CSS } from './styles';

const H = 220;
const BASKET_BINS = Array.from({ length: 16 }, (_, i) => i * 20);
/** About `n` evenly spaced category labels, so narrow cards stay readable. */
const every = <T,>(labels: T[], n: number) => labels.filter((_, i) => i % Math.ceil(labels.length / n) === 0);

/** A chart card: the box, title and subtitle are marked for the dashboard export. */
function Card({ title, sub, span, children }: { title: string; sub?: string; span?: 2; children: ReactNode }) {
  return (
    <section className="dash-card" data-span={span} data-export="box">
      <header>
        <h3 data-export="text">{title}</h3>
        {sub && <p data-export="text">{sub}</p>}
      </header>
      {children}
    </section>
  );
}

export default function DashboardDemo() {
  const scheme = useDemoScheme();
  const [range, setRange] = useState<RangeId>('30d');
  const [regions, setRegions] = useState<Region[]>([...REGIONS]);
  const [live, setLive] = useState(false);
  const [busy, setBusy] = useState(false);
  const [tick, setTick] = useState(0);
  const root = useRef<HTMLDivElement>(null);

  // Live: a new period streams in every 1.5 s (paused while exporting).
  useEffect(() => {
    if (!live || busy) return;
    const id = setInterval(() => setTick((t) => t + 1), 1500);
    return () => clearInterval(id);
  }, [live, busy]);

  const d = useMemo(() => buildDashboard({ range, regions, tick }), [range, regions, tick]);
  const toggleRegion = (r: Region) =>
    setRegions((cur) => (cur.includes(r) ? (cur.length > 1 ? cur.filter((x) => x !== r) : cur) : REGIONS.filter((x) => x === r || cur.includes(x))));
  const regionText = regions.length === REGIONS.length ? 'All regions' : regions.join(', ');
  const common = { colorScheme: scheme, height: H } as const;

  return (
    <div className="dash" ref={root}>
      <style>{DASHBOARD_CSS}</style>
      <div className="dash-head">
        <div>
          <h2 className="dash-title" data-export="text">
            Sales overview
          </h2>
          <p className="dash-meta" data-export="text">
            {d.range.long} · {regionText}
            {live ? ' · Live' : ''}
          </p>
        </div>
        <div className="dash-tools" data-export="skip">
          <div className="seg" role="group" aria-label="Date range">
            {RANGES.map((r) => (
              <button key={r.id} aria-pressed={range === r.id} onClick={() => setRange(r.id)} title={r.long}>
                {r.label}
              </button>
            ))}
          </div>
          <button className="dash-live" aria-pressed={live} onClick={() => setLive((l) => !l)}>
            <span className="dash-dot" aria-hidden />
            Live
          </button>
          <ExportMenu target={root} fileName="sales-dashboard" title={`Sales overview, ${d.range.long.toLowerCase()}, ${regionText}`} onBusyChange={setBusy} />
        </div>
      </div>
      <div className="dash-regions" role="group" aria-label="Regions" data-export="skip">
        {REGIONS.map((r) => (
          <button key={r} className="dash-chip" aria-pressed={regions.includes(r)} onClick={() => toggleRegion(r)}>
            <span className="dash-swatch" style={{ background: REGION_COLORS[r] }} aria-hidden />
            {r}
          </button>
        ))}
      </div>

      <div className="dash-kpis">
        {d.kpis.map((k) => {
          const delta = ((k.value - k.prev) / k.prev) * 100;
          return (
            <div key={k.id} className="dash-kpi" data-export="box">
              <div className="dash-kpi-label" data-export="text">
                {k.label}
              </div>
              <div className="dash-kpi-value" data-export="text">
                {formatKpi(k.value, k.format)}
              </div>
              <div className="dash-kpi-delta" data-up={delta >= 0} data-export="text">
                {delta >= 0 ? '↑' : '↓'} {Math.abs(delta).toFixed(1)}% vs previous
              </div>
              <SparkLineChart data={k.data} color={k.color} area height={40} colorScheme={scheme} />
            </div>
          );
        })}
      </div>

      <div className="dash-grid">
        <Card title="Revenue" sub="Actual and linear-trend forecast, $" span={2}>
          <LineChart
            {...common}
            xAxis={[{ data: d.revenue.labels, scaleType: 'point', labels: every(d.revenue.labels, 7) }]}
            yAxis={[{ valueFormatter: (v) => (Number(v) ? `$${Math.round(Number(v) / 1000)}k` : '$0') }]}
            referenceLines={[{ x: d.revenue.today, label: 'Today', lineType: 'dashed', color: 'gray-500' }]}
            series={[
              { data: d.revenue.actual, label: 'Actual', color: '#3b6fe0', area: true, gradient: true, curve: 'monotoneX' },
              { data: d.revenue.forecast, label: 'Forecast', color: '#8a63d2', lineType: 'dotted', curve: 'monotoneX' },
            ]}
          />
        </Card>
        <Card title="Quota attainment" sub="Revenue vs target (prior period + 8%)">
          <Gauge
            label="Quota attainment"
            value={Math.min(150, d.quota)}
            valueMax={150}
            text={() => `${d.quota}%`}
            color={d.quota >= 100 ? '#22a884' : '#d9a400'}
            cornerRadius={8}
            colorScheme={scheme}
            height={H}
          />
        </Card>
        <Card title="Revenue by region" sub="Stacked, $k">
          <BarChart
            {...common}
            borderRadius={2}
            xAxis={[{ data: d.labels, labels: every(d.labels, 6) }]}
            series={d.byRegion.map((s) => ({ id: s.region, data: s.data, label: s.region, stack: 'total', color: REGION_COLORS[s.region] }))}
          />
        </Card>
        <Card title="Revenue by channel" sub="Share of revenue, $k">
          <PieChart
            {...common}
            hideLegend
            series={[
              {
                data: d.channels,
                innerRadius: '62%',
                paddingAngle: 1.5,
                cornerRadius: 4,
                centerLabel: formatKpi(d.kpis[0].value, 'currency'),
                centerSubLabel: 'Revenue',
              },
            ]}
          />
        </Card>
        <Card title="Conversion funnel" sub="Sessions to purchase">
          <FunnelChart {...common} hideLegend series={[{ data: d.funnel, sectionLabel: 'value' }]} />
        </Card>
        <Card title="Traffic by hour" sub="Sessions, weekday × UTC hour" span={2}>
          <HeatmapChart
            {...common}
            hideLegend
            xAxis={[{ data: d.heatmap.hours }]}
            yAxis={[{ data: d.heatmap.days }]}
            series={[{ data: d.heatmap.data, xField: 'hour', yField: 'day', valueField: 'sessions', colorScheme: 'viridis', label: 'Sessions' }]}
          />
        </Card>
        <Card title="Order value distribution" sub={`Orders per $20 basket-size bin (${d.orderValues.length.toLocaleString('en-US')} orders)`}>
          <HistogramChart {...common} series={[{ data: d.orderValues, bins: BASKET_BINS, label: 'Orders', color: '#8a63d2' }]} />
        </Card>
        <Card title="Accounts" sub="Deal size ($k) × win rate (%), bubble = seats">
          <ScatterChart
            {...common}
            hideLegend
            xAxis={[{ label: 'Deal size ($k)' }]}
            yAxis={[{ label: 'Win rate (%)' }]}
            series={d.accounts.map((a) => ({
              id: a.region,
              label: a.region,
              data: a.data,
              sizeField: 'seats',
              sizeRange: [5, 22],
              color: REGION_COLORS[a.region],
              opacity: 0.75,
            }))}
          />
        </Card>
        <Card title="Average selling price" sub="Open, high, low, close per period, $">
          <CandlestickChart
            {...common}
            xAxis={[{ categoryGapRatio: 0.3, labels: every(d.labels, 6) }]}
            series={[{ data: d.candles, dimension: 'period', label: 'ASP' }]}
          />
        </Card>
        <Card title="Orders by device" sub="Share of orders, each cell 1%">
          <WaffleChart
            {...common}
            legend={{ position: 'bottom' }}
            // Shares rounded to 0.1 can add up to 99.9 or 100.1: measure them against 100.
            series={[{ data: d.devices, label: 'Orders', total: 100, valueFormatter: (v) => (v === null ? '' : `${v}%`) }]}
          />
        </Card>
        <Card title="Sessions by country" sub="Index, selected regions" span={2}>
          <MapChart
            {...common}
            hideLegend
            series={[{ geoJson: countries, regions: d.mapRegions, projection: 'equalEarth', colorScheme: 'blues', label: 'Sessions' }]}
          />
        </Card>
        <Card title="Revenue by product" sub="Category and product, $k">
          <TreemapChart {...common} hideLegend series={[{ root: d.tree, label: 'Revenue' }]} />
        </Card>
        <Card title="Customer satisfaction" sub="Score by driver, this vs previous period">
          <RadarChart
            {...common}
            series={[
              { label: 'This period', metrics: d.radar.drivers, data: d.radar.current, color: '#3b6fe0' },
              { label: 'Previous', metrics: d.radar.drivers, data: d.radar.previous, color: '#9ea2ad' },
            ]}
          />
        </Card>
        <Card title="Traffic flow" sub="Source to outcome, thousands of sessions">
          <SankeyChart {...common} series={[{ links: d.sankey, label: 'Sessions' }]} />
        </Card>
        <Card title="Units by region (3D)" sub="Thousands of units per quarter; exports as raster">
          <div data-export="chart" data-export-label="Units by region (3D)">
            <Bar3DChart
              height={H}
              colorScheme={scheme}
              x={d.units.quarters}
              z={d.units.regions}
              values={d.units.values}
              colors={d.units.regions.map((r) => REGION_COLORS[r])}
              camera={{ azimuth: 38, elevation: 26 }}
            />
          </div>
        </Card>
      </div>
    </div>
  );
}
