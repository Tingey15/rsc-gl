import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BarChart, type MarqueeState } from '@rsc-gl/react';
import { rng } from '../data';
import { useDemoScheme } from '../util';
import { Note, Readouts, Rolling, Toolbar, int, isPhone, ms, useFrameStats, useInView } from './shared';

/* ------------------------------------------------------------------ data: one Uint8Array of bin indices per column */

const DIMS = [
  { title: 'Pickup hour', labels: Array.from({ length: 24 }, (_, i) => String(i)) },
  { title: 'Day of week', labels: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] },
  { title: 'Distance (km)', labels: Array.from({ length: 25 }, (_, i) => (i === 24 ? '24+' : String(i))) },
  { title: 'Duration (min)', labels: Array.from({ length: 30 }, (_, i) => (i === 29 ? '58+' : String(i * 2))) },
  { title: 'Fare ($)', labels: Array.from({ length: 30 }, (_, i) => (i === 29 ? '72.5+' : String(i * 2.5))) },
];
const D = DIMS.length;

/** Synthetic taxi trips: commute peaks on weekdays, distance drives duration and fare. */
function generate(n: number): Uint8Array[] {
  const r = rng(2024);
  const normal = () => Math.sqrt(-2 * Math.log(r() || 1e-9)) * Math.cos(2 * Math.PI * r());
  const cols = DIMS.map(() => new Uint8Array(n));
  const [hour, day, dist, dur, fare] = cols;
  for (let i = 0; i < n; i++) {
    const d = r() < 0.76 ? Math.floor(r() * 5) : 5 + Math.floor(r() * 2);
    const weekend = d >= 5;
    const m = r();
    let h = weekend
      ? m < 0.75
        ? 14 + normal() * 3.5
        : 23.5 + normal() * 1.5
      : m < 0.36
        ? 8.3 + normal() * 1.1
        : m < 0.72
          ? 17.6 + normal() * 1.4
          : 6 + r() * 17;
    h = ((h % 24) + 24) % 24;
    const km = Math.exp(1.05 + normal() * 0.62);
    const rush = !weekend && ((h >= 7 && h < 10) || (h >= 16 && h < 19));
    const kmh = Math.max(6, (rush ? 15 : 27) + normal() * 5);
    const min = (km / kmh) * 60 + 2 + Math.abs(normal()) * 2;
    const usd = 3 + km * 1.7 + min * 0.35 + normal() * 1.5;
    hour[i] = h;
    day[i] = d;
    dist[i] = Math.min(24, km);
    dur[i] = Math.min(29, min / 2);
    fare[i] = Math.min(29, Math.max(0, usd / 2.5));
  }
  return cols;
}

/**
 * Crossfilter in one pass: a row that passes every filter counts as selected in
 * all charts; a row that fails exactly one filter still counts as context in
 * that one chart (each chart ignores its own brush).
 */
function aggregate(cols: Uint8Array[], lo: Int32Array, hi: Int32Array, sel: Uint32Array[], ctx: Uint32Array[]): number {
  for (const a of sel) a.fill(0);
  for (const a of ctx) a.fill(0);
  const [c0, c1, c2, c3, c4] = cols;
  const [s0, s1, s2, s3, s4] = sel;
  const [x0, x1, x2, x3, x4] = ctx;
  const l0 = lo[0],
    l1 = lo[1],
    l2 = lo[2],
    l3 = lo[3],
    l4 = lo[4];
  const h0 = hi[0],
    h1 = hi[1],
    h2 = hi[2],
    h3 = hi[3],
    h4 = hi[4];
  let selected = 0;
  for (let i = 0, n = c0.length; i < n; i++) {
    const b0 = c0[i],
      b1 = c1[i],
      b2 = c2[i],
      b3 = c3[i],
      b4 = c4[i];
    const f0 = b0 < l0 || b0 > h0 ? 1 : 0;
    const f1 = b1 < l1 || b1 > h1 ? 1 : 0;
    const f2 = b2 < l2 || b2 > h2 ? 1 : 0;
    const f3 = b3 < l3 || b3 > h3 ? 1 : 0;
    const f4 = b4 < l4 || b4 > h4 ? 1 : 0;
    const fails = f0 + f1 + f2 + f3 + f4;
    if (fails === 0) {
      selected++;
      (s0[b0]++, s1[b1]++, s2[b2]++, s3[b3]++, s4[b4]++);
      (x0[b0]++, x1[b1]++, x2[b2]++, x3[b3]++, x4[b4]++);
    } else if (fails === 1) {
      if (f0) x0[b0]++;
      else if (f1) x1[b1]++;
      else if (f2) x2[b2]++;
      else if (f3) x3[b3]++;
      else x4[b4]++;
    }
  }
  return selected;
}

type Filter = [number, number] | null;

interface Result {
  inside: number[][];
  outside: number[][];
  selected: number;
}

/* ------------------------------------------------------------------ one brushable histogram */

function DimChart({
  dim,
  inside,
  outside,
  height,
  scheme,
  onBrush,
}: {
  dim: number;
  inside: number[];
  outside: number[];
  height: number;
  scheme: 'light' | 'dark';
  onBrush: (dim: number, f: Filter) => void;
}) {
  const onMarquee = useCallback(
    (s: MarqueeState | null) => {
      const x = s?.selection?.x;
      if (!x) return onBrush(dim, null);
      const labels = DIMS[dim].labels;
      const a = labels.indexOf(String(x[0]));
      const b = labels.indexOf(String(x[1]));
      onBrush(dim, a < 0 || b < 0 ? null : [Math.min(a, b), Math.max(a, b)]);
    },
    [dim, onBrush],
  );
  return (
    <div style={{ minWidth: 0 }}>
      <div style={{ fontSize: 13, fontWeight: 700, margin: '0 0 2px 4px' }}>{DIMS[dim].title}</div>
      <BarChart
        height={height}
        colorScheme={scheme}
        hideLegend
        skipAnimation
        margin={{ top: 6, right: 6, bottom: 4, left: 4 }}
        xAxis={[{ data: DIMS[dim].labels, scaleType: 'band', categoryGapRatio: 0.15 }]}
        yAxis={[{ numberFormat: 'shortNumber', maxTicks: 4 }]}
        marquee={{ action: 'select', mode: 'x', onMarquee }}
        series={[
          { id: 'in', label: 'Selected', data: inside, stack: 'rows', color: scheme === 'dark' ? '#7ea2ff' : '#3b6fe0' },
          { id: 'out', label: 'Outside this brush', data: outside, stack: 'rows', color: scheme === 'dark' ? '#3a3e4a' : '#d3d7e0' },
        ]}
      />
    </div>
  );
}

/* ------------------------------------------------------------------ demo */

export default function Crossfilter() {
  const scheme = useDemoScheme();
  const phone = useMemo(isPhone, []);
  const rows = phone ? 250_000 : 1_000_000;
  const box = useRef<HTMLDivElement>(null);
  const inView = useInView(box);
  const cols = useRef<Uint8Array[] | null>(null);
  const filters = useRef<Filter[]>(DIMS.map(() => null));
  const bufs = useMemo(() => ({ sel: DIMS.map((d) => new Uint32Array(d.labels.length)), ctx: DIMS.map((d) => new Uint32Array(d.labels.length)) }), []);
  const [result, setResult] = useState<Result | null>(null);
  const [epoch, setEpoch] = useState(0);
  const [auto, setAuto] = useState(false);
  const [timing, setTiming] = useState<{ agg: number; react: number; draw: number; total: number; n: number } | null>(null);
  const [genMs, setGenMs] = useState<number | null>(null);
  const raf = useRef(0);
  const pendingTiming = useRef<{ t0: number; t1: number } | null>(null);
  const mountedCharts = useRef(false);
  const stats = useRef({ agg: new Rolling(), react: new Rolling(), draw: new Rolling(), total: new Rolling(), n: 0 });

  // Generate the rows the first time the demo scrolls into view.
  useEffect(() => {
    if (!inView || cols.current) return;
    const id = setTimeout(() => {
      const t = performance.now();
      cols.current = generate(rows);
      setGenMs(performance.now() - t);
      run();
    }, 30);
    return () => clearTimeout(id);
  }, [inView]);

  /** Re-aggregates all rows for the current filters (at most once per frame). */
  const run = () => {
    raf.current = 0;
    if (!cols.current) return;
    const lo = new Int32Array(D);
    const hi = new Int32Array(D).fill(255);
    filters.current.forEach((f, d) => {
      if (f) [lo[d], hi[d]] = f;
    });
    const t0 = performance.now();
    const selected = aggregate(cols.current, lo, hi, bufs.sel, bufs.ctx);
    const t1 = performance.now();
    // The first result mounts the charts; time only updates.
    if (mountedCharts.current) pendingTiming.current = { t0, t1 };
    mountedCharts.current = true;
    setResult((prev) => {
      const keep = (old: number[] | undefined, next: number[]) => (old && old.length === next.length && old.every((v, i) => v === next[i]) ? old : next);
      return {
        selected,
        inside: bufs.sel.map((a, d) => keep(prev?.inside[d], Array.from(a))),
        outside: bufs.ctx.map((a, d) =>
          keep(
            prev?.outside[d],
            Array.from(a, (v, i) => v - bufs.sel[d][i]),
          ),
        ),
      };
    });
  };
  const schedule = () => {
    if (!raf.current) raf.current = requestAnimationFrame(run);
  };
  useEffect(() => () => cancelAnimationFrame(raf.current), []);

  // After the five charts have committed (their effects ran setOptions), wait for the engine's frame.
  useEffect(() => {
    const p = pendingTiming.current;
    if (!p) return;
    pendingTiming.current = null;
    const t2 = performance.now();
    requestAnimationFrame((frameStart) => {
      const t3 = performance.now();
      const s = stats.current;
      s.agg.push(p.t1 - p.t0);
      s.react.push(t2 - p.t1);
      s.draw.push(Math.max(0, t3 - Math.max(frameStart, t2)));
      s.total.push(t3 - p.t0);
      s.n++;
      setTiming({ agg: s.agg.median, react: s.react.median, draw: s.draw.median, total: s.total.median, n: s.n });
    });
  }, [result]);

  const setFilter = (dim: number, f: Filter) => {
    const cur = filters.current[dim];
    if (cur === f || (cur && f && cur[0] === f[0] && cur[1] === f[1])) return;
    filters.current[dim] = f;
    schedule();
  };
  // A brush drawn by hand stops the auto-brush.
  const onBrush = useCallback((dim: number, f: Filter) => {
    if (f) setAuto(false);
    setFilter(dim, f);
  }, []);

  // Auto-brush: sweeps a 3-hour window across the day, re-aggregating on every step.
  useEffect(() => {
    if (!auto || !inView) return;
    let id = 0;
    let phase = 0;
    const step = () => {
      phase += 0.5;
      const k = Math.floor(phase) % 42;
      const start = k < 21 ? k : 42 - k;
      setFilter(0, [start, start + 3]);
      id = requestAnimationFrame(step);
    };
    id = requestAnimationFrame(step);
    return () => cancelAnimationFrame(id);
  }, [auto, inView]);

  const frames = useFrameStats(auto && inView);

  const clear = () => {
    setAuto(false);
    filters.current = DIMS.map(() => null);
    setEpoch((e) => e + 1);
    schedule();
  };
  const toggleAuto = () => {
    if (auto) {
      setAuto(false);
      filters.current[0] = null;
      setEpoch((e) => e + 1);
      schedule();
    } else {
      filters.current = DIMS.map(() => null);
      setEpoch((e) => e + 1);
      setAuto(true);
    }
  };

  const active = filters.current.filter(Boolean).length;
  return (
    <div ref={box}>
      <Toolbar>
        <button className="btn" data-primary={auto} onClick={toggleAuto} disabled={!result}>
          {auto ? 'Stop auto-brush' : 'Start auto-brush'}
        </button>
        <button className="btn" onClick={clear} disabled={!result}>
          Clear filters
        </button>
        <Note>
          {result
            ? `${int(result.selected)} of ${int(rows)} rows selected${active ? ` (${active} filter${active > 1 ? 's' : ''})` : ''}. Drag across any chart to brush it; click empty space to clear.`
            : `Generating ${int(rows)} rows…`}
        </Note>
      </Toolbar>
      <Readouts
        items={[
          { label: 'Rows', value: int(rows), title: phone ? 'Capped at 250,000 on phones' : undefined },
          { label: 'Aggregate (JS)', value: ms(timing?.agg), title: 'One pass over every row computing all five histograms (median of the last 20 updates)' },
          { label: 'React + layout', value: ms(timing?.react), title: 'setState until the five charts have applied their new data' },
          { label: 'GPU frame', value: ms(timing?.draw), title: 'CPU time to encode and submit the frame for the five charts' },
          {
            label: 'Brush → frame',
            value: ms(timing?.total),
            title: 'From the brush event to the end of the frame that shows it, including waiting for vsync',
          },
          { label: auto ? 'Page fps' : 'Updates', value: auto ? (frames ? `${frames.fps.toFixed(0)} fps` : '–') : int(timing?.n ?? 0) },
        ]}
      />
      {result && (
        <div key={epoch}>
          <DimChart dim={0} inside={result.inside[0]} outside={result.outside[0]} height={phone ? 170 : 200} scheme={scheme} onBrush={onBrush} />
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: '12px 16px', marginTop: 12 }}>
            {[1, 2, 3, 4].map((d) => (
              <DimChart key={d} dim={d} inside={result.inside[d]} outside={result.outside[d]} height={phone ? 140 : 160} scheme={scheme} onBrush={onBrush} />
            ))}
          </div>
        </div>
      )}
      {!result && <div style={{ height: phone ? 520 : 560 }} />}
      {genMs !== null && <Note>Rows generated in {ms(genMs, 0)} (once). Timings are medians of the last 20 updates.</Note>}
    </div>
  );
}
