import * as d3 from 'd3';
// Adds selection.transition(); bundlers can drop this side effect from the `d3` namespace import.
import 'd3-transition';

export interface Datum {
  month: string;
  value: number;
}

/** An interactive bar chart in D3: axes, gridlines, hover highlight, tooltip, keyboard focus, resize. */
export function d3BarChart(el: HTMLElement, data: Datum[], { height = 260, color = '#4f6bed' } = {}) {
  const margin = { top: 12, right: 12, bottom: 28, left: 44 };
  el.style.position = 'relative';

  const svg = d3.select(el).append('svg').attr('height', height).style('display', 'block').style('overflow', 'visible');
  // A group (not an image), so the focusable bars inside keep their own names.
  svg.attr('role', 'group').attr('aria-label', `Bar chart of ${data.length} months`);
  const g = svg.append('g').attr('transform', `translate(${margin.left},${margin.top})`);
  const grid = g.append('g').attr('color', 'currentColor').attr('opacity', 0.15);
  const xAxis = g.append('g').attr('color', 'currentColor');
  const yAxis = g.append('g').attr('color', 'currentColor');
  const bars = g.append('g');

  const tip = d3
    .select(el)
    .append('div')
    .attr('role', 'status')
    .style('position', 'absolute')
    .style('pointer-events', 'none')
    .style('padding', '4px 8px')
    .style('border-radius', '6px')
    .style('font-size', '12px')
    .style('background', 'var(--bg-elev)')
    .style('border', '1px solid var(--border)')
    .style('box-shadow', '0 2px 8px rgba(0,0,0,.15)')
    .style('opacity', 0);

  const x = d3.scaleBand<string>().padding(0.2);
  const y = d3.scaleLinear().nice();

  function showTip(event: { clientX: number; clientY: number }, d: Datum) {
    const box = el.getBoundingClientRect();
    tip
      .style('opacity', 1)
      .html(`<b>${d.month}</b>: ${d3.format(',')(d.value)}`)
      .style('left', `${Math.min(event.clientX - box.left + 12, box.width - 120)}px`)
      .style('top', `${event.clientY - box.top - 36}px`);
  }

  function highlight(active: Datum | null) {
    bars
      .selectAll<SVGRectElement, Datum>('rect')
      .transition('highlight')
      .duration(150)
      .attr('opacity', (d) => (active && d !== active ? 0.35 : 1));
  }

  function render() {
    const width = el.clientWidth;
    const w = width - margin.left - margin.right;
    const h = height - margin.top - margin.bottom;
    svg.attr('width', width);

    x.domain(data.map((d) => d.month)).range([0, w]);
    y.domain([0, d3.max(data, (d) => d.value) ?? 0])
      .range([h, 0])
      .nice();

    xAxis.attr('transform', `translate(0,${h})`).call(d3.axisBottom(x).tickSizeOuter(0));
    yAxis.call(d3.axisLeft(y).ticks(5, 's'));
    grid
      .call(
        d3
          .axisLeft(y)
          .ticks(5)
          .tickSize(-w)
          .tickFormat(() => ''),
      )
      .call((s) => s.select('.domain').remove());

    bars
      .selectAll<SVGRectElement, Datum>('rect')
      .data(data, (d) => d.month)
      .join(
        (enter) =>
          enter
            .append('rect')
            .attr('fill', color)
            .attr('rx', 3)
            .attr('tabindex', 0)
            .attr('role', 'img')
            .attr('aria-label', (d) => `${d.month}: ${d.value}`)
            .attr('y', h)
            .attr('height', 0)
            .on('pointermove', (event: PointerEvent, d) => {
              showTip(event, d);
              highlight(d);
            })
            .on('pointerleave', () => {
              tip.style('opacity', 0);
              highlight(null);
            })
            .on('focus', (event: FocusEvent, d) => {
              const r = (event.target as Element).getBoundingClientRect();
              showTip({ clientX: r.x + r.width / 2, clientY: r.y }, d);
              highlight(d);
            })
            .on('blur', () => {
              tip.style('opacity', 0);
              highlight(null);
            }),
        (update) => update,
        (exit) => exit.remove(),
      )
      .attr('x', (d) => x(d.month)!)
      .attr('width', x.bandwidth())
      .transition()
      .duration(500)
      .attr('y', (d) => y(d.value))
      .attr('height', (d) => h - y(d.value));
  }

  render();
  const observer = new ResizeObserver(() => render());
  observer.observe(el);
  return () => {
    observer.disconnect();
    el.innerHTML = '';
  };
}
