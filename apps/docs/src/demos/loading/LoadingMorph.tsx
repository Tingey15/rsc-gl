import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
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
} from '@rsc-gl/react';
import { rng } from '../data';
import { useInView } from '../showcase/shared';
import { useDemoScheme } from '../util';

/** Simulates a fetch: `loading` for `ms`, then fresh data (a new seed each time). The first fetch waits for `active`. */
function useFakeFetch(ms: number, active: boolean) {
  const [state, setState] = useState({ loading: true, seed: 1 });
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const reload = useCallback(() => {
    clearTimeout(timer.current);
    setState((s) => ({ loading: true, seed: s.seed }));
    timer.current = setTimeout(() => setState((s) => ({ loading: false, seed: s.seed + 1 })), ms);
  }, [ms]);
  useEffect(() => {
    if (!active) return;
    reload();
    return () => clearTimeout(timer.current);
  }, [reload, active]);
  return { ...state, reload };
}

const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const H = 220;

type Anim = { duration: number } | undefined;
export type LoaderStyle = 'skeleton' | 'spinner' | 'orbit' | 'wave';
type CardProps = { loading: boolean; seed: number; scheme: 'light' | 'dark'; anim: Anim; ls: LoaderStyle };
type Card = {
  title: string;
  render: (p: CardProps) => ReactNode;
};

/** 3,000 values are rebuilt only when the seed changes, not on every render. */
function HistogramCard({ loading, seed, scheme, anim, ls }: CardProps) {
  const data = useMemo(() => {
    const r = rng(seed + 59);
    return Array.from({ length: 3000 }, () => 40 + (r() + r() + r() + r() - 2) * 25);
  }, [seed]);
  return (
    <HistogramChart height={H} loading={loading} loadingStyle={ls} animation={anim} colorScheme={scheme} series={[{ data, label: 'Latency', bins: 24 }]} />
  );
}

const CARDS: Card[] = [
  {
    title: 'Line',
    render: ({ loading, seed, scheme, anim, ls }) => {
      const r = rng(seed);
      return (
        <LineChart
          height={H}
          loading={loading}
          loadingStyle={ls}
          animation={anim}
          colorScheme={scheme}
          xAxis={[{ data: months, scaleType: 'point' }]}
          series={[
            {
              data: months.map((_, i) => Math.round(40 + i * 4 + r() * 20)),
              label: 'Visits',
              curve: 'monotoneX',
            },
            {
              data: months.map((_, i) => Math.round(20 + i * 2 + r() * 15)),
              label: 'Sign-ups',
              curve: 'monotoneX',
            },
          ]}
        />
      );
    },
  },
  {
    title: 'Area',
    render: ({ loading, seed, scheme, anim, ls }) => {
      const r = rng(seed + 3);
      return (
        <AreaChart
          height={H}
          loading={loading}
          loadingStyle={ls}
          animation={anim}
          colorScheme={scheme}
          xAxis={[{ data: months, scaleType: 'point' }]}
          series={[
            {
              data: months.map(() => Math.round(20 + r() * 30)),
              label: 'Licensing',
              stack: 'total',
            },
            {
              data: months.map(() => Math.round(15 + r() * 25)),
              label: 'Services',
              stack: 'total',
            },
          ]}
        />
      );
    },
  },
  {
    title: 'Bars',
    render: ({ loading, seed, scheme, anim, ls }) => {
      const r = rng(seed + 5);
      return (
        <BarChart
          height={H}
          loading={loading}
          loadingStyle={ls}
          animation={anim}
          colorScheme={scheme}
          xAxis={[{ data: ['Q1', 'Q2', 'Q3', 'Q4', 'Q5', 'Q6'] }]}
          series={[
            {
              data: Array.from({ length: 6 }, () => Math.round(30 + r() * 70)),
              label: 'Revenue',
            },
          ]}
        />
      );
    },
  },
  {
    title: 'Stacked bars',
    render: ({ loading, seed, scheme, anim, ls }) => {
      const r = rng(seed + 7);
      const cats = ['North', 'South', 'East', 'West'];
      return (
        <BarChart
          height={H}
          loading={loading}
          loadingStyle={ls}
          animation={anim}
          colorScheme={scheme}
          xAxis={[{ data: cats }]}
          series={['Laptops', 'Phones', 'Tablets'].map((label) => ({
            data: cats.map(() => Math.round(10 + r() * 40)),
            label,
            stack: 'all',
          }))}
        />
      );
    },
  },
  {
    title: 'Scatter',
    render: ({ loading, seed, scheme, anim, ls }) => {
      const r = rng(seed + 11);
      return (
        <ScatterChart
          height={H}
          loading={loading}
          loadingStyle={ls}
          animation={anim}
          colorScheme={scheme}
          series={[
            {
              data: Array.from({ length: 80 }, (_, i) => ({
                x: r() * 100,
                y: r() * 60 + i * 0.4,
                id: i,
              })),
              label: 'Samples',
              markerSize: 6,
            },
          ]}
        />
      );
    },
  },
  {
    title: 'Donut',
    render: ({ loading, seed, scheme, anim, ls }) => {
      const r = rng(seed + 13);
      return (
        <PieChart
          height={H}
          loading={loading}
          loadingStyle={ls}
          animation={anim}
          colorScheme={scheme}
          series={[
            {
              innerRadius: '60%',
              data: ['Search', 'Social', 'Email', 'Direct'].map((label, id) => ({
                id,
                label,
                value: Math.round(10 + r() * 50),
              })),
            },
          ]}
        />
      );
    },
  },
  {
    title: 'Radar',
    render: ({ loading, seed, scheme, anim, ls }) => {
      const r = rng(seed + 17);
      const metrics = ['Speed', 'Reliability', 'Comfort', 'Safety', 'Efficiency', 'Price'];
      return (
        <RadarChart
          height={H}
          loading={loading}
          loadingStyle={ls}
          animation={anim}
          colorScheme={scheme}
          series={['Product A', 'Product B'].map((label) => ({
            label,
            metrics,
            data: metrics.map(() => Math.round(50 + r() * 50)),
          }))}
        />
      );
    },
  },
  {
    title: 'Heatmap',
    render: ({ loading, seed, scheme, anim, ls }) => {
      const r = rng(seed + 19);
      const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'];
      const hours = ['6:00', '9:00', '12:00', '15:00', '18:00', '21:00'];
      const data = days.flatMap((day) => hours.map((hour) => ({ day, hour, v: Math.round(r() * 100) })));
      return (
        <HeatmapChart
          height={H}
          loading={loading}
          loadingStyle={ls}
          animation={anim}
          colorScheme={scheme}
          xAxis={[{ data: hours }]}
          yAxis={[{ data: days }]}
          series={[
            {
              data,
              xField: 'hour',
              yField: 'day',
              valueField: 'v',
              colorScheme: 'magma',
            },
          ]}
        />
      );
    },
  },
  {
    title: 'Treemap',
    render: ({ loading, seed, scheme, anim, ls }) => {
      const r = rng(seed + 23);
      const leaf = (name: string) => ({
        name,
        value: Math.round(5 + r() * 40),
      });
      const root = {
        name: 'All',
        children: [
          { name: 'Tech', children: ['Chips', 'Cloud', 'Software'].map(leaf) },
          { name: 'Health', children: ['Pharma', 'Devices'].map(leaf) },
          { name: 'Energy', children: ['Solar', 'Grid'].map(leaf) },
        ],
      };
      return <TreemapChart height={H} loading={loading} loadingStyle={ls} animation={anim} colorScheme={scheme} hideLegend series={[{ root }]} />;
    },
  },
  {
    title: 'Sunburst',
    render: ({ loading, seed, scheme, anim, ls }) => {
      const r = rng(seed + 29);
      const leaf = (name: string) => ({
        name,
        value: Math.round(5 + r() * 40),
      });
      const root = {
        name: 'All',
        children: [{ name: 'Web', children: ['Search', 'Ads'].map(leaf) }, { name: 'App', children: ['iOS', 'Android'].map(leaf) }, leaf('Email')],
      };
      return <SunburstChart height={H} loading={loading} loadingStyle={ls} animation={anim} colorScheme={scheme} hideLegend series={[{ root }]} />;
    },
  },
  {
    title: 'Waffle',
    render: ({ loading, seed, scheme, anim, ls }) => {
      const r = rng(seed + 61);
      const data = ['Phone', 'Desktop', 'Tablet'].map((label, i) => ({ label, value: Math.round(15 + r() * (45 - i * 10)) }));
      return <WaffleChart height={H} loading={loading} loadingStyle={ls} animation={anim} colorScheme={scheme} hideLegend series={[{ data }]} />;
    },
  },
  {
    title: 'Sankey',
    render: ({ loading, seed, scheme, anim, ls }) => {
      const r = rng(seed + 31);
      const v = () => Math.round(50 + r() * 300);
      const links = [
        { source: 'Search', target: 'Landing', value: v() },
        { source: 'Social', target: 'Landing', value: v() },
        { source: 'Landing', target: 'Trial', value: v() },
        { source: 'Landing', target: 'Bounced', value: v() },
        { source: 'Trial', target: 'Paid', value: v() },
      ];
      return <SankeyChart height={H} loading={loading} loadingStyle={ls} animation={anim} colorScheme={scheme} series={[{ links }]} />;
    },
  },
  {
    title: 'Candlestick',
    render: ({ loading, seed, scheme, anim, ls }) => {
      const r = rng(seed + 37);
      let price = 100;
      const data = Array.from({ length: 24 }, (_, i) => {
        const open = price;
        const close = open + (r() - 0.48) * 6;
        price = close;
        return {
          date: `D${i + 1}`,
          open,
          close,
          high: Math.max(open, close) + r() * 3,
          low: Math.min(open, close) - r() * 3,
        };
      });
      return <CandlestickChart height={H} loading={loading} loadingStyle={ls} animation={anim} colorScheme={scheme} series={[{ data, dimension: 'date' }]} />;
    },
  },
  {
    title: 'Funnel',
    render: ({ loading, seed, scheme, anim, ls }) => {
      const r = rng(seed + 41);
      let v = 10000;
      const data = ['Visited', 'Signed up', 'Activated', 'Subscribed'].map((label) => ({ label, value: (v = Math.round(v * (0.4 + r() * 0.4))) }));
      return <FunnelChart height={H} loading={loading} loadingStyle={ls} animation={anim} colorScheme={scheme} hideLegend series={[{ data }]} />;
    },
  },
  {
    title: 'Radial bars',
    render: ({ loading, seed, scheme, anim, ls }) => {
      const r = rng(seed + 43);
      return (
        <RadialBarChart
          height={H}
          loading={loading}
          loadingStyle={ls}
          animation={anim}
          colorScheme={scheme}
          hideLegend
          series={[
            {
              data: ['Move', 'Exercise', 'Stand'].map((label) => ({
                label,
                value: Math.round(40 + r() * 60),
              })),
              maxValue: 100,
              innerRadius: '30%',
            },
          ]}
        />
      );
    },
  },
  {
    title: 'Waterfall',
    render: ({ loading, seed, scheme, anim, ls }) => {
      const r = rng(seed + 47);
      const data = [
        { step: 'Revenue', value: Math.round(300 + r() * 200) },
        { step: 'Costs', value: -Math.round(100 + r() * 100) },
        { step: 'Gross', total: true },
        { step: 'Opex', value: -Math.round(50 + r() * 80) },
        { step: 'Net', total: true },
      ];
      return (
        <WaterfallChart
          height={H}
          loading={loading}
          loadingStyle={ls}
          animation={anim}
          colorScheme={scheme}
          series={[{ data, dimension: 'step', metric: 'value', totalField: 'total' }]}
        />
      );
    },
  },
  {
    title: 'Histogram',
    render: (p) => <HistogramCard {...p} />,
  },
  {
    title: 'Boxplot',
    render: ({ loading, seed, scheme, anim, ls }) => {
      const r = rng(seed + 53);
      const data = ['A', 'B', 'C'].flatMap((group, gi) =>
        Array.from({ length: 60 }, () => ({
          group,
          ms: 100 + gi * 20 + (r() + r() + r() - 1.5) * 40,
        })),
      );
      return (
        <BoxplotChart
          height={H}
          loading={loading}
          loadingStyle={ls}
          animation={anim}
          colorScheme={scheme}
          series={[{ data, dimension: 'group', metric: 'ms' }]}
        />
      );
    },
  },
];

function MorphCard({
  card,
  scheme,
  tick,
  anim,
  ls,
  active,
}: {
  card: Card;
  scheme: 'light' | 'dark';
  tick: number;
  anim: Anim;
  ls: LoaderStyle;
  active: boolean;
}) {
  const { loading, seed, reload } = useFakeFetch(1800, active);
  // "Reload all" bumps `tick`; every card reloads with it.
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    reload();
  }, [tick, reload]);
  return (
    <div
      style={{
        border: '1px solid var(--border)',
        borderRadius: 10,
        padding: 10,
        minWidth: 0,
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          marginBottom: 4,
        }}
      >
        <b style={{ fontSize: 13 }}>{card.title}</b>
        {/* aria-disabled instead of disabled, so keyboard focus stays on the button while it loads. */}
        <button className="btn" onClick={loading ? undefined : reload} aria-disabled={loading}>
          {loading ? 'Loading…' : 'Reload'}
          <span className="sr-only"> {card.title}</span>
        </button>
      </div>
      {card.render({ loading, seed, scheme, anim, ls })}
    </div>
  );
}

const LABELS: Record<LoaderStyle, string> = {
  skeleton: 'Skeleton',
  spinner: 'Spinner',
  orbit: 'Orbit',
  wave: 'Wave',
};

/**
 * Every chart type loads with the chosen loader; when its data arrives each mark starts where the
 * loader drew it and travels to its place. With several `styles`, a picker switches between them.
 */
export default function LoadingMorph({ styles = ['skeleton'] }: { styles?: LoaderStyle[] }) {
  const scheme = useDemoScheme();
  const [tick, setTick] = useState(0);
  const [slow, setSlow] = useState(false);
  const [ls, setLs] = useState<LoaderStyle>(styles[0]);
  const anim: Anim = slow ? { duration: 3200 } : undefined;
  // The fake requests start the first time the demo scrolls into view, so the hand-off is not missed off screen.
  const ref = useRef<HTMLDivElement>(null);
  const inView = useInView(ref);
  const [started, setStarted] = useState(false);
  useEffect(() => {
    if (inView) setStarted(true);
  }, [inView]);
  return (
    <div ref={ref}>
      <div
        style={{
          display: 'flex',
          gap: 12,
          marginBottom: 12,
          alignItems: 'center',
          flexWrap: 'wrap',
        }}
      >
        {styles.length > 1 && (
          <div className="seg" role="group" aria-label="Loader style">
            {styles.map((s) => (
              <button
                key={s}
                aria-pressed={ls === s}
                onClick={() => {
                  setLs(s);
                  setTick((t) => t + 1);
                }}
              >
                {LABELS[s]}
              </button>
            ))}
          </div>
        )}
        <button className="btn" data-primary="true" onClick={() => setTick((t) => t + 1)}>
          Reload all
        </button>
        <label
          style={{
            fontSize: 13,
            display: 'flex',
            alignItems: 'center',
            gap: 6,
          }}
        >
          <input type="checkbox" checked={slow} onChange={(e) => setSlow(e.target.checked)} /> Slow motion
        </label>
        <span style={{ fontSize: 13, color: 'var(--muted)' }}>Each card fakes a 1.8 s request. With reduced motion on, marks fade in instead.</span>
      </div>
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))',
          gap: 12,
        }}
      >
        {CARDS.map((c) => (
          <MorphCard key={c.title} card={c} scheme={scheme} tick={tick} anim={anim} ls={ls} active={started} />
        ))}
      </div>
    </div>
  );
}
