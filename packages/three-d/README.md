# @rsc-gl/3d

3D charts for the RSC-GL charting engine: bars (box, cylinder, cone, pyramid, stacked), scatter, surfaces
with contours, pies, ribbons, globes, networks, vector fields, histograms, funnels, treemaps, prism maps and
trajectories, with an orbit camera, lighting, labels and GPU picking. 3D charts need WebGPU or WebGL2.

The main entry is framework agnostic. React components are at `@rsc-gl/3d/react`; they need
`@rsc-gl/react` and `react`, which are optional peer dependencies.

## Install

```bash
npm install @rsc-gl/3d
# for the React components
npm install @rsc-gl/react react react-dom
```

## Example

```tsx
import { Bar3DChart } from '@rsc-gl/3d/react';

export function Sales() {
  return (
    <Bar3DChart
      height={420}
      x={['Q1', 'Q2', 'Q3', 'Q4']}
      z={['North', 'South']}
      values={[
        [12, 18, 15, 22],
        [9, 14, 19, 17],
      ]}
    />
  );
}
```

Without React, `new Chart3D(element, { type: 'bar', x, z, values }, engineOptions)` draws the same chart.

## Documentation

https://tingey15.github.io/rsc-gl/

## License

Apache-2.0
