/**
 * Dummy analytics data for the dashboard demo. Every value is a deterministic
 * function of (range, regions, tick), so the filters re-aggregate every chart and
 * the "Live" toggle streams new periods in by advancing `tick`.
 */
import { geoCentroid } from 'd3';
import { feature } from 'topojson-client';
import world from 'world-atlas/countries-110m.json';

export const REGIONS = ['North America', 'EMEA', 'Asia Pacific', 'Latin America'] as const;
export type Region = (typeof REGIONS)[number];
export const REGION_COLORS: Record<Region, string> = { 'North America': '#3b6fe0', EMEA: '#22a884', 'Asia Pacific': '#d9a400', 'Latin America': '#c2408f' };
const REGION_WEIGHT: Record<Region, number> = { 'North America': 1, EMEA: 0.78, 'Asia Pacific': 0.64, 'Latin America': 0.27 };
/** Hours (UTC) at which each region's traffic peaks. */
const REGION_PEAK_UTC: Record<Region, number> = { 'North America': 19, EMEA: 12, 'Asia Pacific': 4, 'Latin America': 17 };

export type RangeId = '7d' | '30d' | '90d' | '12m';
export const RANGES: { id: RangeId; label: string; long: string; points: number; unit: 'day' | 'week' | 'month' }[] = [
  { id: '7d', label: '7D', long: 'Last 7 days', points: 7, unit: 'day' },
  { id: '30d', label: '30D', long: 'Last 30 days', points: 30, unit: 'day' },
  { id: '90d', label: '90D', long: 'Last 13 weeks', points: 13, unit: 'week' },
  { id: '12m', label: '12M', long: 'Last 12 months', points: 12, unit: 'month' },
];
const DAYS_PER: Record<'day' | 'week' | 'month', number> = { day: 1, week: 7, month: 30.4 };

/** Smooth-ish deterministic noise in [-1, 1] for (seed, integer t). */
function noise(seed: number, t: number): number {
  const h = (n: number) => {
    let x = Math.imul(n ^ (seed * 0x9e3779b1), 0x85ebca6b);
    x ^= x >>> 13;
    x = Math.imul(x, 0xc2b2ae35);
    x ^= x >>> 16;
    return ((x >>> 0) / 4294967296) * 2 - 1;
  };
  return h(t) * 0.6 + h(t - 1) * 0.2 + h(t + 1) * 0.2;
}

const seedOf = (s: string) => [...s].reduce((a, c) => (a * 31 + c.charCodeAt(0)) | 0, 7);

// "Today" for the demo; live mode moves it forward one period per tick.
const TODAY = Date.UTC(2026, 10, 30);
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function periodLabel(unit: 'day' | 'week' | 'month', offset: number): string {
  if (unit === 'month') {
    const m = (((10 + offset) % 12) + 12) % 12;
    return MONTHS[m];
  }
  const d = new Date(TODAY + offset * DAYS_PER[unit] * 864e5);
  return `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}`;
}

/** Revenue ($) of one region in one period at absolute period index t. */
function regionRevenue(r: Region, unit: 'day' | 'week' | 'month', t: number): number {
  const days = DAYS_PER[unit];
  const daily = 41_000 * REGION_WEIGHT[r];
  const trend = Math.exp(0.0009 * t * days);
  const season = 1 + 0.09 * Math.sin((t * days) / 9 + seedOf(r) * 0.01) + (unit === 'day' ? 0.1 * Math.cos((2 * Math.PI * t) / 7) : 0);
  return daily * days * trend * season * (1 + 0.08 * noise(seedOf(r) + days, t));
}

export interface Filters {
  range: RangeId;
  regions: Region[];
  tick: number;
}

export function buildDashboard({ range, regions, tick }: Filters) {
  const R = RANGES.find((x) => x.id === range)!;
  const { points: n, unit } = R;
  const sel = regions.length ? regions : [...REGIONS];
  const share = sel.reduce((a, r) => a + REGION_WEIGHT[r], 0) / REGIONS.reduce((a, r) => a + REGION_WEIGHT[r], 0);
  // Absolute period index of the window's first point.
  const t0 = tick - n + 1;
  const ts = Array.from({ length: n }, (_, i) => t0 + i);
  const labels = ts.map((t) => periodLabel(unit, t));
  const revBy = (r: Region, t: number) => regionRevenue(r, unit, t);
  const revenue = ts.map((t) => sel.reduce((a, r) => a + revBy(r, t), 0));
  const prevRevenue = ts.map((t) => sel.reduce((a, r) => a + revBy(r, t - n), 0));
  const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);
  const total = sum(revenue);
  const prevTotal = sum(prevRevenue);

  // Forecast: linear trend of the window, a quarter of its length ahead.
  const ahead = Math.max(3, Math.round(n / 4));
  const mean = total / n;
  const slope = revenue.reduce((a, v, i) => a + (i - (n - 1) / 2) * (v - mean), 0) / revenue.reduce((a, _, i) => a + (i - (n - 1) / 2) ** 2, 0);
  const fLabels = Array.from({ length: ahead }, (_, i) => periodLabel(unit, tick + i + 1));
  const forecastVals = fLabels.map((_, i) => Math.round(revenue[n - 1] + slope * (i + 1)));

  // KPIs.
  const aov = ts.map((t) => 86 + 9 * Math.sin(t / 5) + 4 * noise(11, t));
  const orders = revenue.map((v, i) => v / aov[i]);
  const conv = ts.map((t) => 3.1 + 0.35 * Math.sin(t / 4) + 0.25 * noise(12, t) + 0.15 * share);
  const users = ts.map((t, i) => (orders[i] / (conv[i] / 100)) * 0.42 * (1 + 0.04 * noise(13, t)));
  const prevOrders = sum(prevRevenue.map((v, i) => v / aov[i]));
  const kpis = [
    { id: 'revenue', label: 'Revenue', value: total, prev: prevTotal, format: 'currency' as const, data: revenue, color: '#3b6fe0' },
    { id: 'orders', label: 'Orders', value: sum(orders), prev: prevOrders, format: 'number' as const, data: orders, color: '#22a884' },
    {
      id: 'conversion',
      label: 'Conversion rate',
      value: sum(conv) / n,
      prev: (sum(conv) / n) * (1 - 0.04 * noise(14, tick)),
      format: 'percent' as const,
      data: conv,
      color: '#8a63d2',
    },
    {
      id: 'users',
      label: 'Active users',
      value: sum(users) / n,
      prev: (sum(users) / n) * (1 - 0.06 * noise(15, tick) - 0.03),
      format: 'number' as const,
      data: users,
      color: '#e0663b',
    },
  ];

  // Stacked revenue by region.
  const byRegion = sel.map((r) => ({ region: r, data: ts.map((t) => Math.round(revBy(r, t) / 1000)) }));

  // Channels.
  const channelMix: [string, number][] = [
    ['Organic search', 0.31],
    ['Paid search', 0.22],
    ['Email', 0.16],
    ['Social', 0.12],
    ['Referral', 0.1],
    ['Direct', 0.09],
  ];
  const channels = channelMix.map(([label, w], i) => ({
    id: label,
    label,
    value: Math.round((total * w * (1 + 0.12 * noise(20 + i, tick + sel.length))) / 1000),
  }));

  // Orders by device, as shares of 100 (one waffle cell per percent).
  const deviceMix: [string, number][] = [
    ['Phone', 0.5],
    ['Desktop', 0.3],
    ['Tablet', 0.12],
    ['Other', 0.08],
  ];
  const rawDevices = deviceMix.map(([, w], i) => w * (1 + 0.2 * noise(50 + i, tick + sel.length * 3)));
  const deviceTotal = sum(rawDevices);
  const devices = deviceMix.map(([label], i) => ({ label, value: Math.round((rawDevices[i] / deviceTotal) * 1000) / 10 }));

  // Funnel (visitors scale with the range and the selected regions).
  const visitors = sum(users) * 2.6;
  const steps: [string, number][] = [
    ['Visitors', 1],
    ['Product views', 0.58],
    ['Added to cart', 0.19],
    ['Checkout', 0.085],
    ['Purchased', 0.058],
  ];
  const funnel = steps.map(([label, f], i) => ({ label, value: Math.round(visitors * f * (1 + 0.05 * noise(30 + i, tick))) }));

  // Traffic heatmap: weekday × UTC hour; each region peaks at its own local evening.
  const wd = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const hours = Array.from({ length: 12 }, (_, i) => `${String(i * 2).padStart(2, '0')}h`);
  const heat = wd.flatMap((day, di) =>
    hours.map((hour, hi) => {
      const h = hi * 2;
      let v = 0;
      for (const r of sel) {
        const d = Math.min(Math.abs(h - REGION_PEAK_UTC[r]), 24 - Math.abs(h - REGION_PEAK_UTC[r]));
        v += REGION_WEIGHT[r] * (0.25 + Math.exp(-(d * d) / 18)) * (di >= 5 ? 0.7 : 1);
      }
      return { day, hour, sessions: Math.round(v * 420 * (1 + 0.1 * noise(40 + di, hi + tick))) };
    }),
  );

  // Accounts: deal size × win rate, bubble = seats.
  const accounts = sel.map((r) => ({
    region: r,
    data: Array.from({ length: 10 }, (_, i) => {
      const s = seedOf(r) + i * 17;
      const size = 20 + 160 * (0.5 + 0.5 * noise(s, 1)) * REGION_WEIGHT[r];
      return {
        id: `${r}-${i}`,
        x: Math.round(size),
        y: Math.round(18 + 55 * (0.5 + 0.5 * noise(s, 2 + (tick % 5)))),
        seats: Math.round(10 + 240 * (0.5 + 0.5 * noise(s, 3))),
      };
    }),
  }));

  // Order values (log-normal basket sizes): one raw value per order, binned by the histogram on the GPU.
  const orderCount = Math.min(40_000, Math.round(sum(orders)));
  const orderValues = new Float64Array(orderCount);
  for (let i = 0; i < orderCount; i++) {
    const j = i + tick * 997;
    const g = noise(50, j) + noise(51, j * 7 + 3) + noise(52, j * 13 + 5);
    orderValues[i] = Math.min(299, (70 + 12 * share) * Math.exp(0.42 * g));
  }

  // Average selling price candles.
  const candles = ts.map((t, i) => {
    const base = 80 + 6 * Math.sin(t / 6) + 3 * noise(60, t) + 4 * share;
    const open = base + 2.5 * noise(61, t);
    const close = base + 2.5 * noise(62, t);
    return {
      period: labels[i],
      open,
      close,
      high: Math.max(open, close) + 1 + 2 * Math.abs(noise(63, t)),
      low: Math.min(open, close) - 1 - 2 * Math.abs(noise(64, t)),
    };
  });

  // Revenue by category > product, with a regional mix.
  const cats: [string, [string, number][]][] = [
    [
      'Software',
      [
        ['Analytics', 34],
        ['Security', 26],
        ['Collaboration', 18],
      ],
    ],
    [
      'Hardware',
      [
        ['Laptops', 22],
        ['Monitors', 12],
        ['Accessories', 7],
      ],
    ],
    [
      'Services',
      [
        ['Consulting', 15],
        ['Support', 13],
        ['Training', 6],
      ],
    ],
    [
      'Cloud',
      [
        ['Compute', 24],
        ['Storage', 14],
      ],
    ],
  ];
  const tree = {
    name: 'Revenue',
    children: cats.map(([name, kids], ci) => ({
      name,
      children: kids.map(([k, w], ki) => ({
        name: k,
        value: Math.round(w * share * (total / 1e6) * (1 + 0.2 * noise(70 + ci * 5 + ki, sel.length + (tick >> 2)))) * 10,
      })),
    })),
  };

  // Sessions per country for the selected regions.
  const geo = countries.features.map((f) => ({ id: String(f.id), name: f.properties.name, region: regionOf(f) }));
  const mapRegions = geo
    .filter((c) => sel.includes(c.region))
    .map((c) => ({ id: c.id, name: c.name, value: Math.round(REGION_WEIGHT[c.region] * (20 + 80 * (0.5 + 0.5 * noise(seedOf(c.id), 1 + (tick >> 1))))) }));

  // Satisfaction drivers, this period vs the previous one.
  const drivers = ['Speed', 'Quality', 'Price', 'Support', 'Ease of use', 'Reliability'];
  const current = drivers.map((_, i) => Math.round(66 + 12 * noise(80 + i, Math.floor(tick / n)) + 8 * share + (i === 3 ? 6 : 0)));
  const radar = { drivers, current, previous: current.map((v, i) => Math.round(v - 3 - 9 * (0.5 + 0.5 * noise(86 + i, sel.length)))) };

  // Quota attainment for the period.
  const target = prevTotal * 1.08;
  const quota = Math.round((total / target) * 100);

  // Traffic flow.
  const k = visitors / 1000;
  const sankey = [
    { source: 'Search', target: 'Landing', value: 0.38 },
    { source: 'Social', target: 'Landing', value: 0.17 },
    { source: 'Email', target: 'Pricing', value: 0.12 },
    { source: 'Direct', target: 'Pricing', value: 0.1 },
    { source: 'Landing', target: 'Pricing', value: 0.3 },
    { source: 'Landing', target: 'Bounced', value: 0.25 },
    { source: 'Pricing', target: 'Trial', value: 0.33 },
    { source: 'Pricing', target: 'Bounced', value: 0.19 },
    { source: 'Trial', target: 'Paid', value: 0.19 },
    { source: 'Trial', target: 'Churned', value: 0.14 },
  ].map((l, i) => ({ ...l, value: Math.max(1, Math.round(l.value * k * (1 + 0.06 * noise(90 + i, tick)))) }));

  // Units by region × quarter (3D).
  const quarters = ['Q1', 'Q2', 'Q3', 'Q4'];
  const units = sel.map((r) =>
    quarters.map((_, q) => Math.round((40 * REGION_WEIGHT[r] * (1 + q * 0.12) * (1 + 0.15 * noise(seedOf(r) + q, tick >> 1)) * (DAYS_PER[unit] * n)) / 30)),
  );

  return {
    range: R,
    regions: sel,
    labels,
    revenue: {
      labels: [...labels, ...fLabels],
      actual: [...revenue.map(Math.round), ...fLabels.map(() => null)],
      forecast: [...labels.slice(0, -1).map(() => null), Math.round(revenue[n - 1]), ...forecastVals],
      today: labels[n - 1],
    },
    kpis,
    byRegion,
    channels,
    devices,
    funnel,
    heatmap: { days: wd, hours, data: heat },
    accounts,
    orderValues,
    candles,
    tree,
    mapRegions,
    radar,
    quota,
    sankey,
    units: { quarters, regions: sel, values: units },
  };
}

export type DashboardData = ReturnType<typeof buildDashboard>;

/* ------------------------------------------------------------------ geography */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const countries = feature(world as any, (world as any).objects.countries) as unknown as {
  type: 'FeatureCollection';
  features: { id: string; type: 'Feature'; properties: { name: string }; geometry: unknown }[];
};

const EMEA_EXCEPTIONS = new Set([
  'Russia',
  'Kazakhstan',
  'Turkey',
  'Iran',
  'Saudi Arabia',
  'Iraq',
  'Syria',
  'Yemen',
  'Oman',
  'United Arab Emirates',
  'Afghanistan',
]);

function regionOf(f: (typeof countries)['features'][number]): Region {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [lon, lat] = geoCentroid(f as any);
  if (EMEA_EXCEPTIONS.has(f.properties.name)) return 'EMEA';
  if (lon < -25) return lat > 24 ? 'North America' : 'Latin America';
  if (lon < 60) return 'EMEA';
  return 'Asia Pacific';
}

/* ------------------------------------------------------------------ formatting */

export function formatKpi(v: number, format: 'currency' | 'number' | 'percent'): string {
  if (format === 'percent') return `${v.toFixed(2)}%`;
  const abs = Math.abs(v);
  const s = abs >= 1e6 ? `${(v / 1e6).toFixed(2)}M` : abs >= 1e3 ? `${(v / 1e3).toFixed(1)}k` : Math.round(v).toLocaleString('en-US');
  return format === 'currency' ? `$${s}` : s;
}
