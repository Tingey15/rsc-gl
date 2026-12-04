# @rsc-gl/core

The framework-agnostic RSC-GL charting engine. Charts render with WebGPU or WebGL2, or through D3 as SVG
elements or on a 2D canvas when no GPU is available. It includes scales, layout, GPU marks, animation,
legends, tooltips, keyboard navigation and screen-reader descriptions, sampling for large data,
streaming, PNG / SVG / CSV / XLSX export and server-side rendering to an SVG string.

Using React? Install [`@rsc-gl/react`](https://www.npmjs.com/package/@rsc-gl/react) instead; it depends on this package.

## Install

```bash
npm install @rsc-gl/core
```

## Example

```ts
import { Chart, barSeries } from '@rsc-gl/core';
import { webgpuBackend } from '@rsc-gl/gpu/webgpu';
import { webgl2Backend } from '@rsc-gl/gpu/webgl2';

const chart = new Chart(
  document.getElementById('host')!,
  { xAxis: [{ data: ['A', 'B', 'C'] }], series: [{ type: 'bar', data: [3, 7, 5] }] },
  { series: [barSeries], engine: { backends: [webgpuBackend, webgl2Backend] } },
);

// Updates animate.
chart.setOptions({ ...chart.getOptions(), series: [{ type: 'bar', data: [6, 2, 8] }] });
```

On the server, `renderToSVGString(options, { series: [barSeries], width, height })` returns the same chart
as an SVG string, without a DOM or a GPU. The D3 renderers are at `@rsc-gl/core/d3`.

## Documentation

https://tingey15.github.io/rsc-gl/

## License

Apache-2.0
