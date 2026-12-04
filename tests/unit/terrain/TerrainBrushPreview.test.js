import { TerrainBrushController } from '../../../src/terrain/brush/TerrainBrushController.js';

describe('Terrain brush preview footprint', () => {
  test('getFootprintCells returns a centered square of size brushSize', () => {
    const mockStore = { rows: 8, cols: 10, get: () => 0 };
    const brush = new TerrainBrushController(mockStore);
    brush.brushSize = 3;
    const cells = brush.getFootprintCells(5, 3);
    expect(cells.map(({ x, y }) => `${x},${y}`).sort()).toEqual([
      '4,2',
      '4,3',
      '4,4',
      '5,2',
      '5,3',
      '5,4',
      '6,2',
      '6,3',
      '6,4',
    ]);
  });

  test('getFootprintCells clamps to bounds', () => {
    const mockStore = { rows: 3, cols: 4, get: () => 0 };
    const brush = new TerrainBrushController(mockStore);
    brush.brushSize = 3;
    const cells = brush.getFootprintCells(0, 0);
    expect(cells.map(({ x, y }) => `${x},${y}`).sort()).toEqual(['0,0', '0,1', '1,0', '1,1']);
    expect(
      brush
        .getFootprintCells(3, 2)
        .map(({ x, y }) => `${x},${y}`)
        .sort()
    ).toEqual(['2,1', '2,2', '3,1', '3,2']);
  });
});
