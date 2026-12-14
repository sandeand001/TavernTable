import { TerrainHeightUtils } from '../../../../src/utils/terrain/TerrainHeightUtils.js';
import { TERRAIN_CONFIG } from '../../../../src/config/terrain/TerrainConstants.js';

describe('TerrainHeightUtils', () => {
  test('createHeightArray builds correct dimensions and clamps default', () => {
    const arr = TerrainHeightUtils.createHeightArray(3, 4, 999);
    const high = TERRAIN_CONFIG.MAX_HEIGHT;
    expect(arr).toEqual([
      [high, high, high, high],
      [high, high, high, high],
      [high, high, high, high],
    ]);
    arr[0][0] = TERRAIN_CONFIG.MIN_HEIGHT;
    expect(arr[1][0]).toBe(high);
    expect(arr[2][0]).toBe(high);
    expect(TerrainHeightUtils.createHeightArray(1, 2, -999)).toEqual([
      [TERRAIN_CONFIG.MIN_HEIGHT, TERRAIN_CONFIG.MIN_HEIGHT],
    ]);
  });
});
