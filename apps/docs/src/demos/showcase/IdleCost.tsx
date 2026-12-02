import { useEffect, useRef, useState } from 'react';
import { BarChart, LineChart, PieChart, type ChartHandle } from '@rsc-gl/react';
import { rng } from '../data';
import { useDemoScheme } from '../util';
import { Note, Toolbar, int, useInView } from './shared';

const randomValues = (seed: number, n = 12) => {
  const r = rng(seed);
  return Array.from({ length: n }, () => Math.round(20 + r() * 80));
};

/** Counts the frames three RSC-GL charts draw, next to a loop that redraws every frame. */
export default function IdleCost() {
  const scheme = useDemoScheme();
  const box = useRef<HTMLDivElement>(null);
  const inView = useInView(box);
  const refs = [useRef<ChartHandle>(null), useRef<ChartHandle>(null), useRef<ChartHandle>(null)];
  const glFrames = useRef(0);
  const loopFrames = useRef(0);
  const [seed, setSeed] = useState(1);
  const [loopOn, setLoopOn] = useState(true);
  const [shown, setShown] = useState({ gl: 0, glRate: 0, loop: 0, loopRate: 0 });
  const values = randomValues(seed);

  // Every frame an RSC-GL chart draws emits 'render'. Charts are recreated on a backend switch,
  // so follow whichever instances are current.
  const watched = useRef<{ chart: object; off: () => void }[]>([]);
  useEffect(() => {
    const charts = refs.map((r) => r.current?.chart);
    if (charts.length === watched.current.length && charts.every((c, i) => c === watched.current[i]?.chart)) return;
    watched.current.forEach((w) => w.off());
    watched.current = charts.flatMap((c) => (c ? [{ chart: c, off: c.on('render', () => glFrames.current++) }] : []));
  });
  useEffect(() => () => watched.current.forEach((w) => w.off()), []);

  // Refresh the counters twice a second.
  useEffect(() => {
    let lastGl = glFrames.current;
    let lastLoop = loopFrames.current;
    let last = performance.now();
    const id = setInterval(() => {
      const now = performance.now();
      const secs = (now - last) / 1000;
      setShown({
        gl: glFrames.current,
        glRate: (glFrames.current - lastGl) / secs,
        loop: loopFrames.current,
        loopRate: (loopFrames.current - lastLoop) / secs,
      });
      lastGl = glFrames.current;
      lastLoop = loopFrames.current;
      last = now;
    }, 500);
    return () => clearInterval(id);
  }, []);

  const reset = () => {
    glFrames.current = 0;
    loopFrames.current = 0;
  };

  const chartProps = { height: 150, colorScheme: scheme, hideLegend: true } as const;
  return (
    <div ref={box}>
      <Toolbar>
        <button className="btn" onClick={() => setSeed((s) => s + 1)}>
          New data (animates)
        </button>
        <button className="btn" data-primary={loopOn} onClick={() => setLoopOn((x) => !x)}>
          {loopOn ? 'Stop the loop' : 'Start the loop'}
        </button>
        <button className="btn" onClick={reset}>
          Reset counters
        </button>
      </Toolbar>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 14 }}>
        <section style={{ border: '1px solid var(--border)', borderRadius: 8, padding: 10, minWidth: 0 }}>
          <Counter label="RSC-GL: frames drawn by these 3 charts" total={shown.gl} rate={shown.glRate} />
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 6 }}>
            <LineChart
              ref={refs[0]}
              {...chartProps}
              margin={{ top: 6, right: 4, bottom: 4, left: 4 }}
              xAxis={[{ data: values.map((_, i) => i), scaleType: 'point', position: 'none' }]}
              yAxis={[{ position: 'none', min: 0, max: 100 }]}
              series={[{ data: values, area: true }]}
            />
            <BarChart
              ref={refs[1]}
              {...chartProps}
              margin={{ top: 6, right: 4, bottom: 4, left: 4 }}
              xAxis={[{ data: values.slice(0, 6).map((_, i) => i), position: 'none' }]}
              yAxis={[{ position: 'none', min: 0, max: 100 }]}
              series={[{ data: values.slice(0, 6) }]}
            />
            <PieChart ref={refs[2]} {...chartProps} series={[{ data: values.slice(0, 4).map((v, i) => ({ id: i, value: v })), innerRadius: '50%' }]} />
          </div>
          <Note>Hover a chart or press New data: frames are drawn while something changes, then the count stops.</Note>
        </section>
        <section style={{ border: '1px solid var(--border)', borderRadius: 8, padding: 10, minWidth: 0 }}>
          <Counter label="A loop that redraws every frame" total={shown.loop} rate={shown.loopRate} />
          <LoopCanvas running={loopOn && inView} values={values} frames={loopFrames} />
          <Note>Canvas 2D redrawn on every requestAnimationFrame, as render-loop engines do even when nothing changes. Pauses when scrolled away.</Note>
        </section>
      </div>
    </div>
  );
}

function Counter({ label, total, rate }: { label: string; total: number; rate: number }) {
  return (
    <div style={{ marginBottom: 8 }}>
      <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--muted)' }}>{label}</div>
      <div style={{ fontVariantNumeric: 'tabular-nums' }}>
        <b style={{ fontSize: 26 }}>{int(total)}</b> <span style={{ fontSize: 13, color: 'var(--muted)' }}>total · {int(rate)} / s now</span>
      </div>
    </div>
  );
}

function LoopCanvas({ running, values, frames }: { running: boolean; values: number[]; frames: React.MutableRefObject<number> }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const latest = useRef(values);
  latest.current = values;
  useEffect(() => {
    if (!running) return;
    let raf = 0;
    const draw = () => {
      const c = canvas.current;
      if (c) {
        const dpr = window.devicePixelRatio || 1;
        const w = c.clientWidth;
        const h = c.clientHeight;
        if (c.width !== Math.round(w * dpr)) c.width = Math.round(w * dpr);
        if (c.height !== Math.round(h * dpr)) c.height = Math.round(h * dpr);
        const g = c.getContext('2d')!;
        g.setTransform(dpr, 0, 0, dpr, 0, 0);
        g.clearRect(0, 0, w, h);
        const v = latest.current;
        g.beginPath();
        v.forEach((y, i) => {
          const px = 4 + (i / (v.length - 1)) * (w - 8);
          const py = h - 4 - (y / 100) * (h - 8);
          if (i) g.lineTo(px, py);
          else g.moveTo(px, py);
        });
        g.strokeStyle = getComputedStyle(c).color;
        g.lineWidth = 2;
        g.stroke();
        frames.current++;
      }
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [running]);
  return <canvas ref={canvas} style={{ width: '100%', height: 150, display: 'block', color: 'var(--accent)' }} />;
}
