// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { Chart, dataTableLabel } from '../chart/chart';
import { d3SvgBackend } from '../d3';
import { DEFAULT_MESSAGES, resolveMessages, type ChartMessages } from '../i18n/messages';
import { wheelHintText } from '../chart/input';
import { toolbarPlugin } from '../plugins/toolbar';
import { zoomPlugin } from '../plugins/zoom';
import { drilldownPlugin } from '../plugins/drilldown';
import { barSeries } from '../series/bar';
import { lineSeries } from '../series/line';
import { treemapSeries } from '../series/standalone';
import type { ChartPlugin } from '../chart/plugin';
import type { ChartOptions } from '../types';

beforeAll(() => {
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  HTMLCanvasElement.prototype.getContext = function () {
    return new Proxy({ font: '' } as Record<string | symbol, unknown>, {
      get: (t, k) => (k in t ? t[k] : k === 'measureText' ? (s: string) => ({ width: s.length * 6 }) : k === 'getLineDash' ? () => [] : () => ({ addColorStop() {} })),
      set: (t, k, v) => ((t[k] = v), true),
    });
  } as never;
  HTMLElement.prototype.getBoundingClientRect = function () {
    return { left: 0, top: 0, right: 500, bottom: 300, width: 500, height: 300, x: 0, y: 0, toJSON() {} } as DOMRect;
  };
});

const charts: Chart[] = [];
afterEach(() => {
  for (const c of charts.splice(0)) c.destroy();
  document.body.innerHTML = '';
});

async function mount(options: Partial<ChartOptions>, plugins: ChartPlugin[] = []): Promise<Chart> {
  const el = document.createElement('div');
  document.body.appendChild(el);
  const c = new Chart(el, { animation: false, series: [], ...options } as ChartOptions, { series: [barSeries, lineSeries, treemapSeries], engine: { backends: [d3SvgBackend] }, plugins });
  charts.push(c);
  await new Promise<void>((r) => c.on('ready', () => r()));
  return c;
}

/** German UI text, as an application would pass it. */
const de: Partial<ChartMessages> = {
  noData: 'Keine Daten',
  roleDescription: 'Diagramm',
  showTable: 'Datentabelle',
  hideTable: 'Tabelle ausblenden',
  tableShown: 'Datentabelle eingeblendet.',
  tableCaption: (title) => (title ? `${title}: Daten` : 'Diagrammdaten'),
  tableLabel: (label) => `Daten: ${label}`,
  typeName: (t) => ({ bar: 'Balken', line: 'Linien' })[t] ?? t,
  chartLabel: ({ title, types, count }) => `${title ? `${title}. ` : ''}${types.join('- und ')}diagramm mit ${count} Reihen.`,
  keyboardHint: 'Mit den Pfeiltasten durch die Werte gehen.',
  lowest: (v) => `Minimum ${v}`,
  highest: (v) => `Maximum ${v}`,
  values: (count, n) => `${count} ${n === 1 ? 'Wert' : 'Werte'}`,
  itemAnnouncement: ({ item, position, count }) => `${item}. ${position} von ${count}.`,
  toolbar: 'Diagrammaktionen',
  downloadPng: 'PNG herunterladen',
  wheelHint: (key) => `${key} gedrückt halten und scrollen zum Zoomen`,
  zoomRanges: 'Zeiträume',
  drillPath: 'Pfad',
  drillRoot: 'Alle',
};

const sales = { title: 'Umsatz', xAxis: [{ scaleType: 'band' as const, data: ['Q1', 'Q2', 'Q3'] }], series: [{ type: 'bar' as const, id: 'n', label: 'Nord', data: [3, 9, 5] }, { type: 'line' as const, id: 's', label: 'Süd', data: [4, 2, 6] }] };

describe('messages option', () => {
  it('merges a partial catalog over the English defaults (cached per object)', () => {
    const m = resolveMessages(de);
    expect(m.noData).toBe('Keine Daten');
    expect(m.loading).toBe(DEFAULT_MESSAGES.loading);
    expect(resolveMessages(de)).toBe(m);
    expect(resolveMessages(undefined)).toBe(DEFAULT_MESSAGES);
    expect(dataTableLabel('Sales.', de)).toBe('Daten: Sales.');
    expect(dataTableLabel('Sales.')).toBe('Data: Sales');
    expect(wheelHintText(false, de.wheelHint)).toBe('Ctrl gedrückt halten und scrollen zum Zoomen');
  });

  it('reaches the chart chrome: empty state, role description, table button, labels and description', async () => {
    const empty = await mount({ messages: de, series: [{ type: 'bar', data: [] }] });
    expect(empty.root.querySelector('.rgl-state')!.textContent).toBe('Keine Daten');
    expect(empty.root.getAttribute('aria-roledescription')).toBe('Diagramm');

    const c = await mount({ ...sales, messages: de, dataTableButton: true });
    const button = c.root.querySelector<HTMLButtonElement>('.rgl-table-button')!;
    expect(button.textContent).toBe('Datentabelle');
    expect(c.root.getAttribute('aria-label')).toBe('Umsatz. Balken- und Liniendiagramm mit 2 Reihen.');
    expect(c.root.querySelector('[role="group"]')!.getAttribute('aria-label')).toBe('Daten: Umsatz. Balken- und Liniendiagramm mit 2 Reihen.');
    const summary = c.describe();
    expect(summary).toContain('Mit den Pfeiltasten durch die Werte gehen.');
    // Series summaries are built from the catalog's fragments.
    expect(summary).toContain('Nord: 3 Werte, Minimum 3 (Q1), Maximum 9 (Q2)');

    c.toggleDataTable(true);
    expect(button.textContent).toBe('Tabelle ausblenden');
    expect(c.root.querySelector('[aria-live]')!.textContent).toBe('Datentabelle eingeblendet.');
    expect(c.root.querySelector('caption')!.textContent).toBe('Umsatz: Daten');
  });

  it('keyboard announcements use the catalog', async () => {
    const c = await mount({ ...sales, messages: de });
    c.root.focus();
    c.root.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    expect(c.root.querySelector('[aria-live]')!.textContent).toMatch(/\. 1 von 3\.$/);
  });

  it('changes apply on the next update', async () => {
    const c = await mount({ ...sales, dataTableButton: true });
    const button = c.root.querySelector<HTMLButtonElement>('.rgl-table-button')!;
    expect(button.textContent).toBe('Data table');
    c.setOptions({ ...c.getOptions(), messages: { showTable: 'Tabla de datos' } });
    expect(button.textContent).toBe('Tabla de datos');
    expect(c.messages.hideTable).toBe('Hide table');
  });

  it('reaches plugin chrome: toolbar, zoom ranges, wheel hint and drilldown breadcrumb', async () => {
    const zoomable = { ...sales, xAxis: [{ scaleType: 'linear' as const, data: [1, 2, 3], zoom: true }] };
    const c = await mount({ ...zoomable, messages: de }, [toolbarPlugin({ items: ['downloadPng', 'zoomIn'] }), zoomPlugin({ rangeButtons: [{ label: '1', span: 1 }] })]);
    const bar = c.root.querySelector('.rgl-toolbar')!;
    expect(bar.getAttribute('aria-label')).toBe('Diagrammaktionen');
    expect(bar.querySelector('button')!.getAttribute('aria-label')).toBe('PNG herunterladen');
    expect(bar.querySelectorAll('button')[1].getAttribute('aria-label')).toBe('Zoom in');
    expect(c.root.querySelector('.rgl-zoom-ranges')!.getAttribute('aria-label')).toBe('Zeiträume');
    // A plain wheel over the unfocused chart shows the hint.
    const p = c.layoutContext!.plot;
    c.plotEl.dispatchEvent(new WheelEvent('wheel', { deltaY: 40, clientX: p.x + 10, clientY: p.y + 10, bubbles: true, cancelable: true }));
    expect(c.root.querySelector('.rgl-wheel-hint')!.textContent).toMatch(/gedrückt halten und scrollen zum Zoomen$/);

    const tree = await mount({ messages: de, series: [{ type: 'treemap', root: { name: 'root', children: [{ name: 'A', value: 2, children: [{ name: 'a1', value: 2 }] }, { name: 'B', value: 1 }] } } as never] }, [drilldownPlugin()]);
    const nav = tree.root.querySelector('nav.rgl-drill')!;
    expect(nav.getAttribute('aria-label')).toBe('Pfad');
    expect(nav.querySelector('button')!.textContent).toBe('Alle');
  });
});
