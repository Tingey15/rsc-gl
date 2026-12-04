# @rsc-gl/react

React bindings for the RSC-GL charting engine. Two APIs over the same engine:

- **Props-driven charts**: `BarChart`, `LineChart`, `ScatterChart`, `PieChart`, `HeatmapChart`,
  `SankeyChart`, `MapChart` and more.
- **Composable children**: `<Chart>` with `<Bar>`, `<Line>`, `<Axis>`, `<Legend>`, `<ChartTooltip>` and
  other spec components.

Charts use WebGPU when the browser has it and WebGL2 otherwise; `ChartsEngineProvider` adds the D3 SVG or
Canvas renderers as a fallback, or pins one renderer.

## Install

```bash
npm install @rsc-gl/react react react-dom
```

## Example

```tsx
import { BarChart } from '@rsc-gl/react';

export function Revenue() {
  return (
    <BarChart
      height={320}
      xAxis={[{ data: ['Q1', 'Q2', 'Q3', 'Q4'] }]}
      series={[
        { data: [42, 58, 61, 77], label: '2025' },
        { data: [51, 63, 70, 88], label: '2026' },
      ]}
    />
  );
}
```

Charts render a sized placeholder on the server (React server rendering) and draw on the client.

## Documentation

https://tingey15.github.io/rsc-gl/

## License

Apache-2.0
