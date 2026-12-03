import { WaffleChart } from '@rsc-gl/react';
import { useDemoScheme } from '../util';

const card = { border: '1px solid var(--border)', borderRadius: 10, padding: 10, minWidth: 0 } as const;

/** Three common uses: a unit chart (one cell per 1,000 people), progress toward a goal, and exact shares with partial cells. */
export default function WaffleUnitsDemo() {
  const scheme = useDemoScheme();
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(260px, 100%), 1fr))', gap: 12 }}>
      <div style={card}>
        <WaffleChart
          height={264}
          title="Unit chart: 1 cell = 1,000 riders"
          colorScheme={scheme}
          legend={{ position: 'bottom' }}
          series={[
            {
              data: [
                { label: 'Bus', value: 41200 },
                { label: 'Rail', value: 28600 },
                { label: 'Ferry', value: 6300 },
              ],
              unit: 1000,
              columns: 12,
              cellShape: 'circle',
              legendValue: 'value',
              label: 'Riders',
            },
          ]}
        />
      </div>
      <div style={card}>
        <WaffleChart
          height={264}
          title="Progress toward a goal of 500"
          colorScheme={scheme}
          legend={{ position: 'bottom' }}
          series={[
            {
              data: [
                { label: 'Signed', value: 212 },
                { label: 'Pending', value: 96 },
              ],
              total: 500,
              fillDirection: 'column',
              origin: 'bottom-left',
              label: 'Volunteers',
            },
          ]}
        />
      </div>
      <div style={card}>
        <WaffleChart
          height={264}
          title="Exact shares with partial cells"
          colorScheme={scheme}
          legend={{ position: 'bottom' }}
          series={[
            {
              data: [
                { label: 'Renewable', value: 31.4 },
                { label: 'Nuclear', value: 17.6 },
                { label: 'Gas', value: 38.3 },
                { label: 'Coal', value: 12.7 },
              ],
              partialCells: true,
              cellShape: 'square',
              gap: 3,
              label: 'Power mix',
              valueFormatter: (v) => (v === null ? '' : `${v}%`),
            },
          ]}
        />
      </div>
    </div>
  );
}
