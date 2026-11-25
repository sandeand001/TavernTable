import { TerrainRebuilder } from '../../../../src/scene/terrain/TerrainRebuilder.js';
import { getMapTerrainAppearance } from '../../../../src/scene/terrain/TerrainMaterialFactory.js';
import { GRID_CONFIG } from '../../../../src/config/GameConstants.js';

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
        cavern: { version: 6 },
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
      terrain: { biome: 'cavern', cavern: { version: 11 }, worldElevationUnit: 0.3 },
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
