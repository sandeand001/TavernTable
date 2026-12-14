import { TerrainRebuilder } from '../../../../src/scene/terrain/TerrainRebuilder.js';
import { getMapTerrainAppearance } from '../../../../src/scene/terrain/TerrainMaterialFactory.js';
import { GRID_CONFIG } from '../../../../src/config/GameConstants.js';
import { TerrainMeshBuilder } from '../../../../src/scene/terrain/TerrainMeshBuilder.js';
import { TerrainVolumeMeshBuilder } from '../../../../src/scene/terrain/TerrainVolumeMeshBuilder.js';
import { TerrainGeometry } from '../../../../src/terrain/TerrainGeometry.js';
import {
  cavernRockColor,
  getCavernSurfaceColor,
} from '../../../../src/terrain/generation/CavernInteriors.js';
import * as three from 'three';

test.each([false, true])(
  'cavern walls retain their original heightfield color with curved geometry: %s',
  (curved) => {
    const heights = [[6, -8, 6]];
    const map = {
      id: 'room',
      grid: { cols: 3, rows: 1, tileWorldSize: 1, plannedInterior: true },
      terrain: { biome: 'cavern', cavern: { version: 14 }, worldElevationUnit: 0.3 },
    };
    const geometry = new TerrainGeometry({
      widthFeet: 15,
      depthFeet: 5,
      getTerrainHeightFeet: (x) => heights[0][Math.floor(x / 5)] * 1.5,
    });
    if (curved)
      geometry.addSolid({
        id: 'formation',
        layerId: 'ground',
        bounds: { min: { x: 12, y: 10, z: 1 }, max: { x: 14, y: 12, z: 4 } },
        shape: { kind: 'cylinder', axis: 'y', segments: 16 },
      });
    const naturalColor = (x, z, height) =>
      getCavernSurfaceColor(x * 5, z * 5, height, { materialColor: cavernRockColor('cavern') });
    const original = new TerrainMeshBuilder({ tileWorldSize: 1, elevationUnit: 0.3 }).build({
      cols: 3,
      rows: 1,
      getHeight: (x) => heights[0][x],
      getBiomeColor: naturalColor,
      getWallColor: naturalColor,
      three,
    });
    const withConnectors = new TerrainVolumeMeshBuilder().build({
      geometry,
      three,
      worldUnitsPerFoot: 0.2,
      ...getMapTerrainAppearance({ getMap: () => map }, map),
    });
    const wallColor = (mesh) => {
      const position = mesh.getAttribute('position');
      const normal = mesh.getAttribute('normal');
      const color = mesh.getAttribute('color');
      for (let index = 0; index < position.count; index++)
        if (Math.abs(position.getX(index) - 1) < 1e-6 && Math.abs(normal.getX(index)) > 0.9)
          return [color.getX(index), color.getY(index), color.getZ(index)];
      throw new Error('The cavern wall is missing');
    };
    const before = wallColor(original);
    const after = wallColor(withConnectors);
    for (let index = 0; index < 3; index++) expect(after[index]).toBeCloseTo(before[index], 5);
    original.dispose();
    withConnectors.dispose();
  }
);

describe('TerrainRebuilder biome color fallback', () => {
  const neutralColor = GRID_CONFIG.TILE_COLOR;

  const makeThreeStub = () => {
    class DummyLambertMaterial {
      constructor(opts = {}) {
        this.vertexColors = opts.vertexColors;
        this.isMaterial = true;
        this.isMeshLambertMaterial = true;
        this.dispose = jest.fn();
        this.side = null;
      }
    }

    class DummyStandardMaterial {
      constructor(opts = {}) {
        this.vertexColors = opts.vertexColors;
        this.isMaterial = true;
        this.isMeshStandardMaterial = true;
        this.dispose = jest.fn();
        this.side = null;
        this.roughness = opts.roughness;
        this.metalness = opts.metalness;
      }
    }

    class DummyBasicMaterial {
      constructor(opts = {}) {
        this.vertexColors = opts.vertexColors;
        this.isMaterial = true;
        this.isMeshBasicMaterial = true;
        this.dispose = jest.fn();
        this.side = null;
      }
    }

    class DummyMesh {
      constructor(geometry, material) {
        this.geometry = geometry;
        this.material = material;
        this.name = '';
        this.position = { set: jest.fn() };
        this.receiveShadow = false;
      }
    }

    return {
      BufferGeometry: class {},
      MeshLambertMaterial: DummyLambertMaterial,
      MeshStandardMaterial: DummyStandardMaterial,
      MeshBasicMaterial: DummyBasicMaterial,
      Mesh: DummyMesh,
      DoubleSide: 2,
    };
  };

  const makeGeometryStub = () => ({
    getAttribute: jest.fn().mockReturnValue(null),
    attributes: {},
    computeVertexNormals: jest.fn(),
  });

  const makeSceneStub = () => {
    const mesh = {
      geometry: { dispose: jest.fn() },
      material: {
        dispose: jest.fn(),
        isMeshBasicMaterial: true,
        isMeshStandardMaterial: false,
        isMeshLambertMaterial: false,
      },
      getObjectByName: jest.fn().mockReturnValue(null),
      position: { set: jest.fn() },
      receiveShadow: false,
    };
    return {
      getObjectByName: jest.fn().mockReturnValue(mesh),
      add: jest.fn(),
    };
  };

  it('uses neutral grid color when no biome override is present', () => {
    const capturedColors = [];
    const builder = {
      build: jest.fn(({ getBiomeColor }) => {
        capturedColors.push(getBiomeColor(0, 0, 0));
        return makeGeometryStub();
      }),
    };

    const gm = {
      cols: 1,
      rows: 1,
      getTerrainHeight: () => 0,
      isTerrainModeActive: () => false,
      threeSceneManager: {
        scene: makeSceneStub(),
        three: makeThreeStub(),
      },
    };

    const rebuilder = new TerrainRebuilder({ gameManager: gm, builder, debounceMs: 0 });
    rebuilder.rebuild({ three: gm.threeSceneManager.three });

    expect(capturedColors).toHaveLength(1);
    expect(capturedColors[0]).toBe(neutralColor);
  });

  it('uses readable rock colors for natural cavern walls', () => {
    let wallColor;
    const builder = {
      build: jest.fn(({ getWallColor }) => {
        wallColor = getWallColor(0, 0, -8);
        return makeGeometryStub();
      }),
    };
    const gm = {
      cols: 1,
      rows: 1,
      getTerrainHeight: () => -8,
      terrainEngine: {
        biomeKey: 'fungalGrove',
        cavern: { version: 7 },
        isActive: false,
        geometry: { hasVolumes: false, getStructures: () => [] },
      },
      threeSceneManager: { scene: makeSceneStub(), three: makeThreeStub() },
    };
    const rebuilder = new TerrainRebuilder({ gameManager: gm, builder, debounceMs: 0 });
    rebuilder.rebuild({ three: gm.threeSceneManager.three });
    expect((wallColor >> 16) & 255).toBeGreaterThan(40);
    expect((wallColor >> 8) & 255).toBeGreaterThan(40);
    expect(wallColor & 255).toBeGreaterThan(40);
  });

  it('varies generated cavern wall color without recoloring authored materials', () => {
    const map = {
      id: 'room',
      grid: { tileWorldSize: 1 },
      terrain: { biome: 'cavern', cavern: { version: 14 }, worldElevationUnit: 0.3 },
    };
    const appearance = getMapTerrainAppearance({ getMap: () => map }, map);
    const wall = {
      id: 'room:shape:wall',
      source: 'generated',
      materialRole: 'rock',
      materialColor: 0x716b60,
      materialStyle: 'rock',
    };
    expect(appearance.getColor(5, 5, -2, wall)).not.toBe(appearance.getColor(40, 5, -2, wall));
    expect(appearance.getColor(5, 5, -2, { ...wall, source: 'manual' })).toBe(wall.materialColor);
  });
});
