import { BarChart } from '@rsc-gl/react';
import { useDemoScheme } from '../util';

export function GlBarChart({ data }: { data: { month: string; value: number }[] }) {
  const scheme = useDemoScheme();
  return (
    <BarChart
      height={260}
      colorScheme={scheme}
      xAxis={[{ data: data.map((d) => d.month) }]}
      series={[{ data: data.map((d) => d.value), label: 'Value', color: '#4f6bed' }]}
    />
  );
}
