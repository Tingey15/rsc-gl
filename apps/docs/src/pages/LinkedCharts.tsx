import { Demo, H2, Page, PropsTable } from '../components/docs';
import { CodeBlock } from '../components/highlight';
import LinkedChartsDemo from '../demos/linked/LinkedChartsDemo';
import LinkedChartsSrc from '../demos/linked/LinkedChartsDemo.tsx?raw';

export function LinkedChartsPage() {
  return (
    <Page
      title="Linked charts"
      lede="Charts that share a syncId (or sit in one <ChartGroup>) move together: hovering one shows the crosshair and tooltip at the same x value in the others, zooming one zooms them all, and a brush drawn in one shows in every chart."
    >
      <Demo title="LinkedChartsDemo.tsx" code={LinkedChartsSrc}>
        <LinkedChartsDemo />
      </Demo>
      <H2>How values are matched</H2>
      <p>
        Cartesian charts match hover and zoom by the value on their x (category) axis: dates match dates whether the axis is a time axis or
        a band of dates, numbers match numbers and category names match by name. A chart whose x axis cannot show the value (a pie next to
        a time series, say) falls back to the hovered item: the same id, label or category. Charts without a match simply show nothing.
      </p>
      <p>
        Only the chart under the pointer (or with keyboard focus) speaks to screen readers and keeps the focus; the others follow visually.
        Highlight callbacks such as <code>onHighlightChange</code> fire only in the chart the reader is using.
      </p>
      <H2>Without React</H2>
      <CodeBlock
        code={`import { Chart, getSyncGroup } from '@rsc-gl/core';

const a = new Chart(el1, { syncId: 'sales', xAxis: [{ scaleType: 'time', data: days, zoom: true }], series: [...] });
const b = new Chart(el2, { syncId: 'sales', xAxis: [{ scaleType: 'band', data: days }], series: [...] });

const group = getSyncGroup('sales');
const stop = group.onSelectionChange((selections) => console.log(selections));
group.clearSelection();   // clears every brush (each chart's marquee too)
a.clearMarquee();         // clears one chart's brush`}
      />
      <H2>API</H2>
      <PropsTable
        rows={[
          { name: 'syncId', type: 'string', description: 'Charts with the same id are linked. A <ChartGroup> fills it in for the charts inside it; a chart’s own syncId wins.' },
          { name: 'syncHover', type: 'boolean', default: 'true', description: 'Share and follow hover: crosshair, tooltip and highlight.' },
          { name: 'syncZoom', type: 'boolean', default: 'true', description: 'Share and follow zoom windows (charts with a compatible x axis).' },
          { name: 'syncSelection', type: 'boolean', default: 'true', description: 'Share brush (marquee) selections and show the others’ brushes.' },
          { name: '<ChartGroup selectionMode>', type: "'single' | 'multiple'", default: "'single'", description: "'single': one brush in the group at a time. 'multiple': every chart keeps its own (crossfilter-style)." },
          { name: '<ChartGroup onSelectionChange>', type: '(selections) => void', description: 'Every brush in the group, whenever one is drawn, moved or cleared.' },
          { name: 'useChartGroup()', type: '{ syncId, group(), clearSelection() }', description: 'The surrounding group, from any component inside it.' },
          { name: 'chart.clearMarquee()', type: 'boolean', description: 'Clears the chart’s marquee selection (true when there was one).' },
        ]}
      />
    </Page>
  );
}
