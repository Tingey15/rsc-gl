import { describe, expect, it } from 'vitest';
import { PALETTES } from '../theme/colors';

describe('okabeIto palette', () => {
  it('has the eight colour-vision-safe colours, with grey in place of black', () => {
    expect(PALETTES.okabeIto).toHaveLength(8);
    expect(PALETTES.okabeIto[0]).toBe('#e69f00');
    expect(PALETTES.okabeIto).not.toContain('#000000');
  });
});
