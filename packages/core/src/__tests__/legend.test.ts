import { describe, expect, it } from 'vitest';
import { LEGEND_BREAKPOINT, legendBelow } from '../components/legend';

describe('responsive legend', () => {
  it('moves a side legend below a narrow chart', () => {
    expect(LEGEND_BREAKPOINT).toBe(480);
    expect(legendBelow({ position: 'right' }, 360)).toBe(true);
    expect(legendBelow({ position: 'left' }, 479)).toBe(true);
    expect(legendBelow({ position: 'right' }, 480)).toBe(false);
    expect(legendBelow({ position: 'right' }, 900)).toBe(false);
  });

  it('leaves top, bottom and default legends alone', () => {
    expect(legendBelow({ position: 'bottom' }, 300)).toBe(false);
    expect(legendBelow({ position: 'top' }, 300)).toBe(false);
    expect(legendBelow({}, 300)).toBe(false);
    expect(legendBelow(true, 300)).toBe(false);
    expect(legendBelow(false, 300)).toBe(false);
    expect(legendBelow(undefined, 300)).toBe(false);
  });

  it('follows the responsive option', () => {
    expect(legendBelow({ position: 'right', responsive: false }, 300)).toBe(false);
    expect(legendBelow({ position: 'right', responsive: true }, 300)).toBe(true);
    expect(legendBelow({ position: 'right', responsive: 700 }, 600)).toBe(true);
    expect(legendBelow({ position: 'right', responsive: 700 }, 720)).toBe(false);
    expect(legendBelow({ position: 'right', responsive: 0 }, 300)).toBe(false);
  });

  it('ignores a chart that has not been measured yet', () => {
    expect(legendBelow({ position: 'right' }, 0)).toBe(false);
  });
});
