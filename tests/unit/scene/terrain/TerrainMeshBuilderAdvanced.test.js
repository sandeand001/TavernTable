import { TerrainMeshBuilder } from '../../../../src/scene/terrain/TerrainMeshBuilder.js';
import * as three from 'three';

// Ensures advanced (hard-edges + walls) path produces more vertices than legacy plane
// and uses BufferGeometry when three namespace supplies it.

describe('TerrainMeshBuilder advanced path', () => {
  test('advanced build yields BufferGeometry with wall quads', async () => {
    let three;
    try {
      three = await import('three');
    } catch {
      return; // skip if three unavailable
    }
    const cols = 3;
    const rows = 2;
    const heights = [0, 1, 0, 1, 2, 1];
    const getH = (x, y) => heights[y * cols + x];
    const builder = new TerrainMeshBuilder({
      tileWorldSize: 1,
      elevationUnit: 0.5,
      hardEdges: true,
      forceAdvanced: true,
    });

    const geo = builder.build({
      cols,
      rows,
      getHeight: getH,
      three,
      getBiomeColor: () => 0x446688,
      getWallColor: () => 0x111111,
    });
    expect(geo).toBeTruthy();
    expect(geo.isBufferGeometry).toBe(true);
    const pos = geo.getAttribute('position');
    expect(pos).toBeTruthy();
    // Legacy plane would have (cols+1)*(rows+1)=12 vertices; advanced should exceed that (tops + some walls)
    expect(pos.count).toBeGreaterThan(12);
  });

  test('a masked heightfield keeps only the room floor and its exposed rock face', () => {
    const heights = [
      [0, 6, 6],
      [0, 6, 6],
    ];
    const geometry = new TerrainMeshBuilder({ tileWorldSize: 1, elevationUnit: 1 }).build({
      cols: 3,
      rows: 2,
      getHeight: (x, z) => heights[z][x],
      getCellVisible: (x) => x === 0,
      three,
    });
    const material = new three.MeshBasicMaterial({ side: three.DoubleSide });
    const mesh = new three.Mesh(geometry, material);
    const hit = (origin, direction) =>
      new three.Raycaster(
        new three.Vector3(...origin),
        new three.Vector3(...direction)
      ).intersectObject(mesh).length;
    expect(hit([0.5, 10, 0.5], [0, -1, 0])).toBeGreaterThan(0);
    expect(hit([1.5, 10, 0.5], [0, -1, 0])).toBe(0);
    expect(hit([2.5, 10, 0.5], [0, -1, 0])).toBe(0);
    expect(hit([0.5, 3, 0.5], [1, 0, 0])).toBeGreaterThan(0);
    geometry.dispose();
    material.dispose();
  });
});
