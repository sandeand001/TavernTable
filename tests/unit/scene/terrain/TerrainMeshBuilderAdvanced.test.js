import { TerrainMeshBuilder } from '../../../../src/scene/terrain/TerrainMeshBuilder.js';
import * as three from 'three';

// Ensures advanced (hard-edges + walls) path produces more vertices than legacy plane
// and uses BufferGeometry when three namespace supplies it.

describe('TerrainMeshBuilder advanced path', () => {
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
