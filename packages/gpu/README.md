# @rsc-gl/gpu

A thin, WebGPU-shaped hardware abstraction used by the RSC-GL charting engine: devices, buffers, textures,
pipelines, render passes and (on WebGPU) compute, with a WebGPU backend and a WebGL2 backend behind one
contract. Most apps use it only to pick backends for [`@rsc-gl/core`](https://www.npmjs.com/package/@rsc-gl/core)
or [`@rsc-gl/react`](https://www.npmjs.com/package/@rsc-gl/react).

## Install

```bash
npm install @rsc-gl/gpu
```

## Example

```ts
import { createDevice } from '@rsc-gl/gpu';
import { webgpuBackend } from '@rsc-gl/gpu/webgpu';
import { webgl2Backend } from '@rsc-gl/gpu/webgl2';

// WebGPU when the browser has it, WebGL2 otherwise.
const device = await createDevice({ backends: [webgpuBackend, webgl2Backend] });
console.log(device.type); // 'webgpu' or 'webgl2'
```

Each backend is a separate entry point, so an app that only targets WebGL2 never bundles the WebGPU code.

## Documentation

https://tingey15.github.io/rsc-gl/

## License

Apache-2.0
