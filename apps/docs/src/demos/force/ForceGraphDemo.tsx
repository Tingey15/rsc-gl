import { useMemo, useState } from 'react';
import { ForceGraphChart, type ForceLink, type ForceNode } from '@rsc-gl/react';
import { rng } from '../data';
import { useDemoScheme } from '../util';

const TEAMS = ['Platform', 'Web', 'Mobile', 'Data', 'Design', 'Infra', 'Research', 'Support'];
const FIRST = ['Ada', 'Ben', 'Cleo', 'Dev', 'Eli', 'Fay', 'Gus', 'Hana', 'Ivo', 'Jun', 'Kai', 'Lea', 'Mo', 'Nia', 'Oli', 'Pia', 'Quin', 'Rae', 'Sol', 'Tao'];

/** A fictional engineering organization: people in teams (value: reviews this quarter), linked when they work together. */
function build(seed: number): { nodes: ForceNode[]; links: ForceLink[] } {
  const r = rng(seed);
  const nodes: ForceNode[] = [];
  const links: ForceLink[] = [];
  TEAMS.forEach((team, t) => {
    const size = 30 + Math.floor(r() * 14);
    const first = nodes.length;
    for (let i = 0; i < size; i++) {
      const id = `${team}-${i}`;
      nodes.push({ id, label: `${FIRST[(i + t * 3) % FIRST.length]} ${team[0]}${i}`, group: team, value: Math.round(4 + r() ** 3 * 120) });
      // Preferential attachment inside the team: a few people collect most of the links.
      if (i > 0) links.push({ source: id, target: nodes[first + Math.floor(r() ** 2 * i)].id, value: 1 + Math.floor(r() * 4) });
      if (i > 3 && r() < 0.35) links.push({ source: id, target: nodes[first + Math.floor(r() * i)].id, value: 1 });
    }
  });
  // Cross-team collaborations.
  for (let k = 0; k < 30; k++) {
    const a = nodes[Math.floor(r() * nodes.length)];
    const b = nodes[Math.floor(r() * nodes.length)];
    if (a.group !== b.group) links.push({ source: a.id, target: b.id, value: 1 });
  }
  return { nodes, links };
}

/** A few hundred people in eight teams. Drag a node to pin it; double-click it to let go. */
export default function ForceGraphDemo() {
  const scheme = useDemoScheme();
  const [seed, setSeed] = useState(1);
  const [animate, setAnimate] = useState(true);
  const [linkDistance, setLinkDistance] = useState(30);
  const graph = useMemo(() => build(seed), [seed]);
  return (
    <div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 14, marginBottom: 10, alignItems: 'center', fontSize: 13 }}>
        <button className="btn" data-primary onClick={() => setSeed((s) => s + 1)}>
          New organization
        </button>
        <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          <input type="checkbox" checked={animate} onChange={(e) => setAnimate(e.target.checked)} />
          Animate the layout
        </label>
        <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          Link distance
          <input type="range" min={10} max={80} value={linkDistance} onChange={(e) => setLinkDistance(Number(e.target.value))} aria-label="Link distance" />
          {linkDistance}
        </label>
        <span style={{ color: 'var(--muted)' }}>
          {graph.nodes.length} people, {graph.links.length} links
        </span>
      </div>
      <ForceGraphChart
        colorScheme={scheme}
        height={460}
        title="Who works with whom"
        legend={{ position: 'right' }}
        series={[{ ...graph, label: 'Collaboration', animate, linkDistance, showLabels: 10, valueFormatter: (v) => `${v} reviews` }]}
      />
    </div>
  );
}
