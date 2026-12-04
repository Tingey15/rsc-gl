import { useEffect, useMemo, useRef, useState } from 'react';
import { ForceGraphChart, type ChartHandle, type ForceLayoutInfo, type ForceLink, type ForceNode } from '@rsc-gl/react';
import { rng } from '../data';
import { useDemoScheme } from '../util';

/** 5,000 nodes in 12 communities and 20,000 links (mostly inside a community). */
function build(n: number, m: number): { nodes: ForceNode[]; links: ForceLink[] } {
  const r = rng(9);
  const groups = 12;
  const nodes: ForceNode[] = Array.from({ length: n }, (_, i) => ({ id: i, group: `Community ${(i % groups) + 1}` }));
  const links: ForceLink[] = [];
  // A tree inside each community keeps it connected, then random links: 9 in 10 stay inside the community.
  for (let i = groups; i < n; i++) links.push({ source: i, target: (Math.floor((r() * i) / groups) * groups + (i % groups)) % i });
  while (links.length < m) {
    const a = Math.floor(r() * n);
    const b = r() < 0.9 ? (Math.floor(r() * (n / groups)) * groups + (a % groups)) % n : Math.floor(r() * n);
    if (a !== b) links.push({ source: a, target: b });
  }
  return { nodes, links };
}

/** The stress case: the layout runs a short warm-up, then cools live, one Barnes–Hut tick per frame. */
export default function ForceStressDemo() {
  const scheme = useDemoScheme();
  const ref = useRef<ChartHandle>(null);
  const [live, setLive] = useState(true);
  const [info, setInfo] = useState<ForceLayoutInfo | null>(null);
  const [fps, setFps] = useState(0);
  const graph = useMemo(() => build(5000, 20000), []);
  useEffect(() => {
    const t = setInterval(() => setFps(Math.round(ref.current?.chart?.fps ?? 0)), 500);
    return () => clearInterval(t);
  }, []);
  return (
    <div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 14, marginBottom: 10, alignItems: 'center', fontSize: 13 }}>
        <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          <input type="checkbox" checked={live} onChange={(e) => setLive(e.target.checked)} />
          Cool live (off: all 300 ticks before the first frame)
        </label>
        <span style={{ color: 'var(--muted)' }} data-testid="force-stress-info">
          {graph.nodes.length.toLocaleString()} nodes, {graph.links.length.toLocaleString()} links
          {info ? ` · layout ${Math.round(info.ms)} ms for ${info.ticks} ticks${info.barnesHut ? ' (Barnes–Hut)' : ''}` : ''}
          {fps ? ` · ${fps} fps` : ''}
        </span>
      </div>
      <ForceGraphChart
        ref={ref}
        colorScheme={scheme}
        height={520}
        hideLegend
        series={[
          {
            ...graph,
            label: 'Communities',
            animate: live,
            warmupTicks: 40,
            nodeSize: 3,
            linkOpacity: 0.18,
            showLabels: false,
            // Deferred: the chart is laying out when this runs.
            onLayout: (i) => queueMicrotask(() => setInfo(i)),
          },
        ]}
      />
    </div>
  );
}
