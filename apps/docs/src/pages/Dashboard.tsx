import DashboardDemo from '../demos/dashboard/DashboardDemo';
import DashboardSrc from '../demos/dashboard/DashboardDemo.tsx?raw';
import ExportMenuSrc from '../demos/dashboard/ExportMenu.tsx?raw';
import { CodeBlock } from '../components/highlight';
import { Callout, Demo, H2, Page } from '../components/docs';

const EXPORT_API = `import { collectExportNodes, exportSvg, exportPng, exportPdf, printSvg, downloadBlob } from '@rsc-gl/react';
import { Chart3D } from '@rsc-gl/3d';

// Every 2D chart inside the root, plus elements marked data-export="text" | "box" | "chart".
const nodes = collectExportNodes(root, { resolveChart: (el) => Chart3D.fromElement(el.querySelector('canvas')) });
const fonts = [{ family: ['Inter', 'Inter Variable'], url: interWoff2Url }];

// One vector SVG: each chart's toSVG() at its on-screen position, Inter embedded as base64.
const doc = await exportSvg(nodes, { root, fonts, onProgress });
downloadBlob(doc.svg, 'dashboard.svg'); // doc.vector / doc.raster list how each chart was drawn

// PNG: the same SVG rasterized at 4×, so lines and text stay sharp at 400% zoom.
const png = await exportPng(nodes, { root, fonts, scale: 4 });
downloadBlob(png.blob, 'dashboard@4x.png'); // png.width × png.height pixels

// PDF: vector A4 pages written directly (no dialog, also works in Node). Text uses Helvetica.
const pdf = await exportPdf(nodes, { root, title: 'Sales overview', paper: 'a4' });
downloadBlob(pdf.blob, 'dashboard.pdf'); // pdf.pages pages

// Print: vector pages through the browser's print dialog. Page breaks fall between
// charts, cards and lines of text, so no chart is cut in half.
printSvg(doc, 'Sales overview');

// Single charts: re-render the GPU surface at any pixel ratio.
const canvas = await chart.toCanvas({ pixelRatio: 4 });`;

export function DashboardPage() {
  return (
    <Page
      title="Demo dashboard"
      lede="Fifteen charts and four KPI tiles on one page, all drawn by one shared GPU device (or, with a D3 renderer, as SVG or on 2D canvases). The filters re-aggregate every chart with animated updates, Live streams a new period every 1.5 seconds, and Export produces a crisp vector SVG, a PNG at 2×, 3× or 4×, or vector PDF pages (written directly, or through the print dialog) that never split a chart."
    >
      <Demo title="DashboardDemo.tsx" replayable={false} code={DashboardSrc}>
        <DashboardDemo />
      </Demo>

      <H2>How the export stays crisp</H2>
      <p>
        A screenshot of a GPU canvas is only as sharp as the screen it was taken on. The export instead rebuilds the page as vectors: every 2D chart writes its
        marks, axes and labels with <code>toSVG()</code>, and the composer places each one at its on-screen position next to the titles, KPI figures and card
        outlines, which become SVG text and rectangles. The Inter font is fetched and embedded as a base64 <code>@font-face</code>, so the text looks the same
        on a machine without it.
      </p>
      <p>
        PNG export rasterizes that SVG at the chosen scale, so the browser draws the vectors at the output size instead of enlarging pixels. A chart without
        vector output (the 3D chart here) falls back to <code>toCanvas(&#123; pixelRatio &#125;)</code>, which re-renders its GPU surface at the requested ratio
        and embeds the result as an image.
      </p>
      <Callout>
        Very tall pages are capped by the browser's canvas limits (16,384 px per side). On a phone, where the dashboard is one long column, a 4× PNG may come
        out at a slightly lower scale; the status line says when that happens.
      </Callout>

      <H2>Export API</H2>
      <CodeBlock code={EXPORT_API} />

      <H2>Export menu source</H2>
      <CodeBlock code={ExportMenuSrc} />
    </Page>
  );
}
