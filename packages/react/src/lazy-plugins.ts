import { annotationsPlugin, marqueePlugin, toolbarPlugin, zoomPlugin, type MarqueeOptions, type ChartOptions, type ChartPlugin, type ToolbarItem, type ToolbarOptions } from '@rsc-gl/core';

/**
 * Optional plugins, loaded with a dynamic import only when a chart's options
 * ask for them, so apps that never zoom or annotate do not ship that code.
 */
const latestOptions = new WeakMap<object, () => ChartOptions>();
const latestMarquee = (o: ChartOptions) => {
  const b = (latestOptions.get(o)?.() ?? o).marquee;
  return typeof b === 'object' ? b : undefined;
};

const latestToolbar = (o: ChartOptions): ToolbarOptions | undefined => {
  const t = (latestOptions.get(o)?.() ?? o).toolbar;
  return typeof t === 'object' ? t : undefined;
};

/** Lets marquee and toolbar callbacks read the chart's current options instead of the ones at creation. */
export function trackOptions(o: ChartOptions, get: () => ChartOptions): void {
  latestOptions.set(o, get);
}

/** Zoom plugin settings from the axes: the slider if any axis asks for it; wheel and pinch from the first zooming axis. */
export function zoomSettings(o: ChartOptions): { slider: boolean; wheel?: boolean | 'always' | 'focus'; pinch?: boolean } {
  const objs = (o.xAxis ?? []).map((a) => a.zoom).filter((z) => typeof z === 'object');
  return { slider: objs.some((z) => z.slider), wheel: objs[0]?.wheel, pinch: objs[0]?.pinch };
}

export function createLazyPlugins(o: ChartOptions, names: string[]): ChartPlugin[] {
  const out: ChartPlugin[] = [];
  for (const n of names) {
    if (n === 'zoom') {
      out.push(zoomPlugin(zoomSettings(o)));
    } else if (n === 'annotations') out.push(annotationsPlugin());
    else if (n === 'toolbar') {
      const t: ToolbarOptions = typeof o.toolbar === 'object' ? o.toolbar : {};
      // Custom actions call the latest handler with the same id (inline handlers change identity on re-render).
      const live = (item: ToolbarItem): ToolbarItem => ({
        ...item,
        onClick: (c) => {
          const cur = latestToolbar(o)?.items?.find((i): i is ToolbarItem => typeof i === 'object' && i.id === item.id);
          (cur ?? item).onClick(c);
        },
      });
      out.push(toolbarPlugin({ ...t, items: t.items?.map((i) => (typeof i === 'string' ? i : live(i))) }));
    }
    else if (n === 'marquee') {
      const opts: MarqueeOptions = typeof o.marquee === 'object' ? o.marquee : {};
      // Callbacks may change identity on re-render: always call the latest ones.
      out.push(
        marqueePlugin({
          ...opts,
          onMarquee: (s) => latestMarquee(o)?.onMarquee?.(s),
          onMarqueeEnd: (s) => latestMarquee(o)?.onMarqueeEnd?.(s),
          // Compare settings and `onCompare` are read live, so they can change after the chart is created.
          current: () => latestMarquee(o),
        }),
      );
    }
  }
  return out;
}
