import { lightenColor, darkenColor } from '../../../../src/utils/color/ColorUtils.js';

describe('ColorUtils.lighten/darken', () => {
  test('lighten blends toward white bounded by factor', () => {
    expect(lightenColor(0x000000, 1)).toBe(0xffffff);
    expect(lightenColor(0x123456, 0)).toBe(0x123456);
  });
  test('darken scales toward black bounded by factor', () => {
    expect(darkenColor(0xffffff, 1)).toBe(0x000000);
    expect(darkenColor(0x123456, 0)).toBe(0x123456);
  });
});
