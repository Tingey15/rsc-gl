import { useMemo, useState } from 'react';
import { WaffleChart } from '@rsc-gl/react';
import { rng } from '../data';
import { useDemoScheme } from '../util';

const CARD = { border: '1px solid var(--border)', borderRadius: 10, padding: 8, minWidth: 0 } as const;

/** Fictional data for the four charts; "New data" varies every value. */
function build(seed: number) {
  const r = rng(seed);
  const vary = (v: number) => Math.max(1, Math.round(v * (0.75 + r() * 0.5)));
  return {
    mix: [
      { label: 'Solar', value: vary(34) },
      { label: 'Wind', value: vary(27) },
      { label: 'Hydro', value: vary(21) },
      { label: 'Gas', value: vary(18) },
    ],
    level: Math.round(35 + r() * 55),
    adoptions: [
      { label: 'Dogs', value: vary(42) },
      { label: 'Cats', value: vary(35) },
      { label: 'Rabbits', value: vary(12) },
      { label: 'Birds', value: vary(7) },
    ],
    answers: [
      { label: 'Very satisfied', value: vary(24) },
      { label: 'Satisfied', value: vary(18) },
      { label: 'Neutral', value: vary(11) },
      { label: 'Dissatisfied', value: vary(7) },
    ],
  };
}

/**
 * Three more layouts in four charts: a round waffle filled like a pie, a round waffle filled like a glass, clusters
 * (one block of cells per category) and horizontal unit bars with the labels in front.
 */
export default function WaffleShapesDemo() {
  const scheme = useDemoScheme();
  const [seed, setSeed] = useState(1);
  const { mix, level, adoptions, answers } = useMemo(() => build(seed), [seed]);
  const common = { colorScheme: scheme, height: 260, animation: { duration: 900 } } as const;
  return (
    <div>
      <div style={{ display: 'flex', gap: 10, marginBottom: 10, alignItems: 'center', fontSize: 13 }}>
        <button className="btn" data-primary onClick={() => setSeed((s) => s + 1)}>
          New data
        </button>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(260px, 100%), 1fr))', gap: 12 }}>
        <div style={CARD}>
          <WaffleChart {...common} title="Energy mix (circle, slices)" legend={{ position: 'bottom' }} series={[{ data: mix, label: 'Share', layout: 'circle', unit: 1 }]} />
        </div>
        <div style={CARD}>
          <WaffleChart
            {...common}
            title={`Reservoir ${level}% full (circle, rows)`}
            hideLegend
            series={[{ data: [{ label: 'Water', value: level, color: '#2f86d6' }], total: 100, label: 'Level', layout: 'circle', arcFill: 'rows', cellShape: 'circle' }]}
          />
        </div>
        <div style={CARD}>
          <WaffleChart {...common} title="Adoptions this month (clusters)" hideLegend series={[{ data: adoptions, label: 'Adoptions', layout: 'clusters', unit: 1, valueLabel: 'value' }]} />
        </div>
        <div style={CARD}>
          <WaffleChart
            {...common}
            title="Survey answers (horizontal bars)"
            hideLegend
            series={[{ data: answers, label: 'Answers', layout: 'bars', orientation: 'horizontal', unit: 1, valueLabel: 'value' }]}
          />
        </div>
      </div>
    </div>
  );
}
