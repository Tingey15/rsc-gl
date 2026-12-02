// The same legacy chart components, this time with the UI framework peer dependency bundled.
// The legacy build is a UMD bundle that requires the framework's whole entry point, so it cannot be tree-shaken.
import { Axis, Bar, Chart, ChartTooltip } from '@adobe/react-spectrum-charts';
export default [Axis, Bar, Chart, ChartTooltip];
