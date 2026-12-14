import {
  normalizeMovementMedia,
  createMovementMediaContext,
} from '../../../src/terrain/MovementMedia.js';
import { TerrainGeometry } from '../../../src/terrain/TerrainGeometry.js';
import { TerrainEngine } from '../../../src/terrain/TerrainEngine.js';
import { navigationGeometry } from '../../../src/entities/creatures/movement/surfaceGeometry.js';

const region = (id, kind, min, max) => ({ id, kind, bounds: { min, max } });
const geometry = (includeTerrain = true) =>
  new TerrainGeometry({
    widthFeet: 25,
    depthFeet: 25,
    getTerrainHeightFeet: () => 0,
    includeTerrain,
  });
const map = (movementMedia, biome = null, height = 0) => ({
  grid: { cols: 5, rows: 5, tileWorldSize: 1 },
  terrain: {
    movementMedia,
    biome,
    worldElevationUnit: 0.3,
    heights: Array.from({ length: 5 }, () => Array(5).fill(height)),
  },
});

test('only hydrological biome water or explicitly authored regions grant swimming media', () => {
  const point = { x: 7.5, y: -2.5, z: 7.5 };
  expect(
    createMovementMediaContext(map(undefined, 'ocean', -4), geometry()).containsBody(
      point,
      'swim',
      5,
      0.5
    )
  ).toBe(true);
  expect(
    createMovementMediaContext(map(undefined, 'grassland', -4), geometry()).containsBody(
      point,
      'swim',
      5,
      0.5
    )
  ).toBe(false);
  const authored = {
    version: 1,
    regions: [region('pool', 'water', { x: 5, y: 0, z: 5 }, { x: 10, y: 10, z: 10 })],
  };
  expect(
    createMovementMediaContext(map(authored), geometry()).containsBody(
      { ...point, y: 7.5 },
      'swim',
      5,
      0.5
    )
  ).toBe(true);
});

test('physical ground and air cannot bypass swimming while legacy geometry remains unchanged', () => {
  const engine = new TerrainEngine(5, 5);
  engine.setMovementMedia({
    version: 1,
    regions: [region('pool', 'water', { x: 5, y: 0, z: 5 }, { x: 10, y: 10, z: 10 })],
  });
  const gm = {
    cols: 5,
    rows: 5,
    spatial: { tileWorldSize: 1, elevationUnit: 0.3 },
    terrainEngine: engine,
  };
  const ground = navigationGeometry(gm, null, { avoidDeepWater: true });
  expect(ground.findSupport(7.5, 7.5, { belowFeet: 0.01, clearanceFeet: 5 })).toBeNull();
  expect(ground.mayOccupy({ x: 7.5, y: 0, z: 7.5 })).toBe(false);
  expect(
    navigationGeometry(gm).findSupport(7.5, 7.5, { belowFeet: 0.01, clearanceFeet: 5 })
  ).not.toBeNull();
  const air = navigationGeometry(gm, null, { avoidWater: true });
  expect(air.isSpaceClear({ min: { x: 7, y: 5, z: 7 }, max: { x: 8, y: 10, z: 8 } })).toBe(false);
  expect(air.isSpaceClear({ min: { x: 7, y: 10, z: 7 }, max: { x: 8, y: 15, z: 8 } })).toBe(true);
});

test('adjacent water regions cover a complete body but shallow water and map edges do not', () => {
  const medium = {
    version: 1,
    regions: [
      region('left', 'water', { x: 0, y: -10, z: 0 }, { x: 5, y: 0, z: 10 }),
      region('right', 'water', { x: 5, y: -10, z: 0 }, { x: 10, y: 0, z: 10 }),
    ],
  };
  const context = createMovementMediaContext(map(medium), geometry());
  expect(context.containsBody({ x: 5, y: -2.5, z: 5 }, 'swim', 5, 1)).toBe(true);
  expect(context.containsBody({ x: 0, y: -2.5, z: 5 }, 'swim', 5, 1)).toBe(false);
  expect(context.containsBody({ x: 5, y: -1, z: 5 }, 'swim', 5, 1)).toBe(false);
});

test('diggable media require actual filled earth, not an excavated air pocket', () => {
  const medium = {
    version: 1,
    regions: [region('earth', 'diggable', { x: 0, y: -10, z: 0 }, { x: 25, y: 0, z: 25 })],
  };
  const ground = geometry();
  const point = { x: 7.5, y: -4, z: 7.5 };
  expect(
    createMovementMediaContext(map(medium), ground).containsBody(point, 'burrow', 2, 0.5)
  ).toBe(true);
  ground.load({
    version: 1,
    volumes: [
      {
        id: 'void',
        operation: 'subtract',
        bounds: { min: { x: 5, y: -5, z: 5 }, max: { x: 10, y: -1, z: 10 } },
      },
    ],
  });
  expect(
    createMovementMediaContext(map(medium), ground).containsBody(point, 'burrow', 2, 0.5)
  ).toBe(false);
});

test('ignoring native earth still preserves authored hard walls and rock', () => {
  const hard = geometry(false);
  const bounds = { min: { x: 7, y: -4, z: 7 }, max: { x: 8, y: -2, z: 8 } };
  expect(hard.isSpaceClear(bounds)).toBe(true);
  hard.load({ version: 1, volumes: [{ id: 'rock', operation: 'add', bounds }] });
  expect(hard.isSpaceClear(bounds)).toBe(false);
  expect(hard.getSolidSpansAt(7.5, 7.5).map(({ id }) => id)).toEqual(['rock']);
});

test('media authoring roundtrips through terrain saves and rejects invalid edits atomically', () => {
  const engine = new TerrainEngine(5, 5);
  const medium = {
    version: 1,
    regions: [region('earth', 'diggable', { x: 0, y: -10, z: 0 }, { x: 10, y: 0, z: 10 })],
  };
  engine.setMovementMedia(medium);
  const saved = engine.save();
  const reopened = new TerrainEngine(5, 5);
  reopened.load(saved);
  expect(reopened.movementMedia).toEqual(medium);
  expect(() =>
    engine.setMovementMedia({ version: 1, regions: [...medium.regions, medium.regions[0]] })
  ).toThrow(/unique/);
  expect(engine.save()).toEqual(saved);
  expect(() => engine.resize(1, 1)).toThrow(/bounds/);
  expect(engine.save()).toEqual(saved);
  expect(() =>
    normalizeMovementMedia(
      {
        version: 1,
        regions: [region('outside', 'water', { x: -1, y: 0, z: 0 }, { x: 5, y: 5, z: 5 })],
      },
      { widthFeet: 25, depthFeet: 25 }
    )
  ).toThrow(/bounds/);
});
