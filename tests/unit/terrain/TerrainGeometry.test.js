import { TerrainGeometry } from '../../../src/terrain/TerrainGeometry.js';
import { TerrainEngine } from '../../../src/terrain/TerrainEngine.js';
import { pointInsideSolid } from '../../../src/terrain/ConvexGeometry.js';
import { FootprintIndex } from '../../../src/terrain/FootprintIndex.js';

test('a delayed exterior query cannot fill a checkpoint with heights from the next map', () => {
  const checkpoint = new TerrainGeometry({
    widthFeet: 10,
    depthFeet: 5,
    getTerrainHeightFeet: () => 0,
  });
  checkpoint.addSolid({
    id: 'tower',
    bounds: { min: { x: 1, y: 0, z: 1 }, max: { x: 4, y: 8, z: 4 } },
    shape: { kind: 'cylinder', axis: 'y' },
  });
  const engine = new TerrainEngine(2, 1);
  engine.load({ heights: [[0, 0]], geometry: checkpoint.save() });
  const exterior = engine.geometry;
  exterior.shareSolidCells(checkpoint);
  engine.load({ heights: [[2, 2]] });
  const cells = exterior.getSolidCells();
  expect(cells).toBe(checkpoint.getSolidCells());
  expect(cells.find(({ bounds }) => bounds.min.x === 5).bounds.max.y).toBe(0);
  expect(engine.geometry.getSolidCells()[0].bounds.max.y).toBeGreaterThan(0);
});

test('local support partitions exclude distant boundaries and update after terrain edits', () => {
  const geometry = new TerrainGeometry({
    widthFeet: 100,
    depthFeet: 100,
    getTerrainHeightFeet: () => 0,
  });
  geometry.addSolid({
    id: 'local-wall',
    bounds: { min: { x: 12.3, y: 0, z: 12.3 }, max: { x: 16.7, y: 5, z: 16.7 } },
  });
  geometry.addSolid({
    id: 'distant-wall',
    bounds: { min: { x: 12.8, y: 0, z: 80 }, max: { x: 17.2, y: 5, z: 90 } },
  });
  const bounds = { min: { x: 10, y: 0, z: 10 }, max: { x: 20, y: 5, z: 20 } };
  const full = geometry.getPartition();
  expect(geometry.getPartition(bounds)).toEqual({
    x: [10, 12.3, 15, 16.7, 20],
    z: [10, 12.3, 15, 16.7, 20],
  });
  expect(geometry.getPartition()).toEqual(full);
  const clear = { min: { x: 10.1, y: 0, z: 10.1 }, max: { x: 11, y: 5, z: 11 } };
  expect(geometry.isSpaceClear(clear)).toBe(true);
  geometry.addSolid({
    id: 'new-wall',
    bounds: { min: { x: 10.2, y: 0, z: 10.2 }, max: { x: 10.4, y: 5, z: 10.4 } },
  });
  expect(geometry.getPartition(bounds).x).toContain(10.2);
  expect(geometry.isSpaceClear(clear)).toBe(false);
});

test('cold curved clearance checks keep cuts exact without constructing the whole board', () => {
  const geometry = new TerrainGeometry({
    widthFeet: 100,
    depthFeet: 100,
    getTerrainHeightFeet: () => 0,
  });
  geometry.addSolid({
    id: 'diamond-wall',
    bounds: { min: { x: 20, y: 0, z: 20 }, max: { x: 40, y: 10, z: 40 } },
    shape: {
      kind: 'prism',
      points: [
        { x: 30, z: 20 },
        { x: 40, z: 30 },
        { x: 30, z: 40 },
        { x: 20, z: 30 },
      ],
    },
  });
  geometry.carve({
    id: 'door',
    bounds: { min: { x: 29, y: 0, z: 29 }, max: { x: 31, y: 7, z: 41 } },
  });
  const queries = [
    { min: { x: 29.25, y: 0.25, z: 29.25 }, max: { x: 30.75, y: 6.75, z: 30.75 } },
    { min: { x: 25, y: 1, z: 29 }, max: { x: 26, y: 6, z: 30 } },
    { min: { x: 20.1, y: 1, z: 20.1 }, max: { x: 21, y: 6, z: 21 } },
  ];
  const fullBoard = jest.spyOn(geometry, 'getSolidCells');
  const buildCells = jest.spyOn(geometry, '_buildSolidCells');
  const bulkCandidates = jest.spyOn(FootprintIndex.prototype, 'inBounds');
  expect(queries.map((bounds) => geometry.isSpaceClear(bounds))).toEqual([true, false, true]);
  expect(bulkCandidates).not.toHaveBeenCalled();
  bulkCandidates.mockRestore();
  expect(fullBoard).not.toHaveBeenCalled();
  expect(buildCells).toHaveBeenCalledTimes(1);
  geometry.getSolidCells();
  expect(queries.map((bounds) => geometry.isSpaceClear(bounds))).toEqual([true, false, true]);
  expect(buildCells).toHaveBeenCalledTimes(2);
  geometry.addSolid({
    id: 'new-corner-post',
    bounds: { min: { x: 20.2, y: 1, z: 20.2 }, max: { x: 20.8, y: 6, z: 20.8 } },
  });
  expect(geometry.isSpaceClear(queries[2])).toBe(false);
  expect(buildCells).toHaveBeenCalledTimes(3);
});

test('local collision candidates exclude disconnected floor and roof height bands', () => {
  const geometry = new TerrainGeometry({
    widthFeet: 100,
    depthFeet: 100,
    getTerrainHeightFeet: () => 0,
  });
  geometry.addSolid({
    id: 'post',
    bounds: { min: { x: 10, y: 1, z: 10 }, max: { x: 11, y: 3, z: 11 } },
  });
  geometry.addSolid({
    id: 'high-roof',
    bounds: { min: { x: 10, y: 20, z: 10 }, max: { x: 11, y: 21, z: 11 } },
  });
  geometry.addSolid({
    id: 'low-deck',
    bounds: { min: { x: 10, y: 0, z: 10 }, max: { x: 11, y: 1.5, z: 11 } },
  });
  const bounds = {
    min: { x: 10.1, y: 1.5000001, z: 10.1 },
    max: { x: 10.9, y: 5, z: 10.9 },
  };
  expect(geometry._solidCellsInBounds(bounds).map((cell) => cell.id)).toEqual(['post']);
  expect(
    geometry._solidCellsInBounds({
      min: { ...bounds.min, x: 12.1 },
      max: { ...bounds.max, x: 12.9 },
    })
  ).toEqual([]);
  expect(
    geometry._solidCellsInBounds({
      min: { ...bounds.min, y: 10 },
      max: { ...bounds.max, y: 15 },
    })
  ).toEqual([]);
});

test('collision geometry preserves the render union without splitting overlapping additions', () => {
  const geometry = new TerrainGeometry({
    widthFeet: 30,
    depthFeet: 30,
    getTerrainHeightFeet: () => 0,
  });
  geometry.addSolid({
    id: 'floor',
    bounds: { min: { x: 10, y: 0, z: 10 }, max: { x: 20, y: 1.5, z: 20 } },
  });
  geometry.addSolid({
    id: 'overlapping-floor',
    bounds: { min: { x: 12, y: 0.1, z: 12 }, max: { x: 18, y: 1, z: 18 } },
  });
  const cellsAt = (cells, point) =>
    cells.some((cell) => pointInsideSolid(point, { ...cell.bounds, planes: cell.planes }));
  const collision = geometry.getCollisionCells().filter((cell) => cell.id !== 'terrain');
  const rendered = geometry.getSolidCells().filter((cell) => cell.id !== 'terrain');
  expect(collision).toHaveLength(2);
  expect(rendered.length).toBeGreaterThan(collision.length);
  for (const point of [
    { x: 11, y: 1, z: 11 },
    { x: 15, y: 0.5, z: 15 },
  ])
    expect(cellsAt(collision, point)).toBe(cellsAt(rendered, point));
  geometry.carve({
    id: 'opening-through-both',
    bounds: { min: { x: 14, y: -1, z: 14 }, max: { x: 16, y: 2, z: 16 } },
  });
  const middle = { x: 15, y: 0.5, z: 15 };
  expect(cellsAt(geometry.getCollisionCells(), middle)).toBe(false);
  expect(cellsAt(geometry.getSolidCells(), middle)).toBe(false);
  geometry.addSolid({
    id: 'later-refill',
    bounds: { min: { x: 14, y: 0, z: 14 }, max: { x: 16, y: 1, z: 16 } },
  });
  expect(cellsAt(geometry.getCollisionCells(), middle)).toBe(true);
  expect(cellsAt(geometry.getSolidCells(), middle)).toBe(true);
});

test.each([
  [43.33333333333333, 43.333333333333336],
  [4.999999999999999, 5],
])('adjoining deck edges at %s and %s share a supported stop despite roundoff', (end, start) => {
  const geometry = new TerrainGeometry({
    widthFeet: 60,
    depthFeet: 10,
    getTerrainHeightFeet: () => 0,
  });
  geometry.addSolid({
    id: 'first',
    bounds: { min: { x: 0, y: 0, z: 0 }, max: { x: end, y: 14, z: 10 } },
  });
  geometry.addSolid({
    id: 'second',
    bounds: { min: { x: start, y: 0, z: 0 }, max: { x: 50, y: 14, z: 10 } },
  });
  expect(geometry.findSupport(end, 5)).toMatchObject({ id: 'second', heightFeet: 14 });
  expect(geometry.findSupport(end - 1e-6, 5).id).toBe('first');
  expect(geometry.findSupport(50, 5).id).toBe('terrain');
});

test('a bridge preserves ground support below its independent upper walkable surface', () => {
  const geometry = new TerrainGeometry({
    widthFeet: 100,
    depthFeet: 100,
    getTerrainHeightFeet: () => 0,
  });

  geometry.addSolid({
    id: 'bridge-deck',
    layerId: 'bridge',
    bounds: {
      min: { x: 20, y: 15, z: 20 },
      max: { x: 40, y: 17, z: 30 },
    },
  });
  expect(geometry.getSurfacesAt(25, 25)).toEqual([
    { id: 'terrain', heightFeet: 0, ceilingFeet: 15, layerId: 'ground' },
    { id: 'bridge-deck', heightFeet: 17, ceilingFeet: null, layerId: 'bridge' },
  ]);
  expect(geometry.getSurfacesAt(10, 10)).toEqual([
    { id: 'terrain', heightFeet: 0, ceilingFeet: null, layerId: 'ground' },
  ]);
});

test('a bounded cave cut creates a floor and ceiling without removing the hill above it', () => {
  const geometry = new TerrainGeometry({
    widthFeet: 100,
    depthFeet: 100,
    getTerrainHeightFeet: () => 30,
  });
  geometry.carve({
    id: 'cave-chamber',
    layerId: 'cave',
    bounds: {
      min: { x: 20, y: 0, z: 20 },
      max: { x: 40, y: 10, z: 40 },
    },
  });
  expect(geometry.getSurfacesAt(25, 25)).toEqual([
    { id: 'cave-chamber:floor', heightFeet: 0, ceilingFeet: 10, layerId: 'cave' },
    { id: 'terrain', heightFeet: 30, ceilingFeet: null, layerId: 'ground' },
  ]);
  expect(geometry.getSurfacesAt(10, 10)).toEqual([
    { id: 'terrain', heightFeet: 30, ceilingFeet: null, layerId: 'ground' },
  ]);
});

test('a through-terrain shaft has no artificial bottom and survives save and reopen', () => {
  const options = { widthFeet: 10, depthFeet: 10, getTerrainHeightFeet: () => 0 };
  const geometry = new TerrainGeometry(options);
  geometry.carve({
    id: 'shaft',
    layerId: 'ground',
    throughTerrain: true,
    bounds: { min: { x: 1, y: -10, z: 1 }, max: { x: 3, y: 1, z: 3 } },
  });
  expect(geometry.findSupport(2, 2, { belowFeet: 0 })).toBeNull();
  expect(geometry.findSupport(4, 4, { belowFeet: 0 }).heightFeet).toBe(0);
  const cells = geometry.getSolidCells({ floorFeet: -2000000 });
  expect(
    cells.some((cell) =>
      pointInsideSolid({ x: 2, y: -1500000, z: 2 }, { ...cell.bounds, planes: cell.planes })
    )
  ).toBe(false);
  const saved = geometry.save();
  expect(saved.version).toBe(4);
  const reopened = new TerrainGeometry(options);
  reopened.load(saved);
  expect(reopened.findSupport(2, 2, { belowFeet: 0 })).toBeNull();
  expect(() => reopened.load({ ...saved, version: 1 })).toThrow(/version/i);
  expect(() =>
    reopened.addSolid({
      id: 'invalid-shaft',
      throughTerrain: true,
      bounds: { min: { x: 1, y: -10, z: 1 }, max: { x: 3, y: 1, z: 3 } },
    })
  ).toThrow(/rectangular cut/i);
});

test('a convex through-terrain opening preserves its bounding corners in physics and saved meshes', () => {
  const options = { widthFeet: 10, depthFeet: 10, getTerrainHeightFeet: () => 0 };
  const geometry = new TerrainGeometry(options);
  geometry.carve({
    id: 'shaped-shaft',
    throughTerrain: true,
    bounds: { min: { x: 1, y: -1, z: 1 }, max: { x: 3, y: 1, z: 3 } },
    shape: {
      kind: 'prism',
      points: [
        { x: 2, z: 1 },
        { x: 3, z: 2 },
        { x: 2, z: 3 },
        { x: 1, z: 2 },
      ],
    },
  });
  const saved = geometry.save();
  const reopened = new TerrainGeometry(options);
  reopened.load(saved);
  expect(reopened.findSupport(2, 2, { belowFeet: 0 })).toBeNull();
  expect(reopened.findSupport(1.1, 1.1, { belowFeet: 0 }).heightFeet).toBe(0);
  const cells = reopened.getSolidCells({ floorFeet: -2000 });
  const contains = (x, z) =>
    cells.some((cell) =>
      pointInsideSolid({ x, y: -1500, z }, { ...cell.bounds, planes: cell.planes })
    );
  expect(contains(2, 2)).toBe(false);
  expect(contains(1.1, 1.1)).toBe(true);
  expect(() =>
    reopened.carve({
      id: 'invalid-shaped-shaft',
      throughTerrain: true,
      bounds: { min: { x: 5, y: -1, z: 5 }, max: { x: 7, y: 1, z: 7 } },
      shape: { kind: 'ellipsoid' },
    })
  ).toThrow(/rectangular cut|convex prism/i);
});

test('a normal stair riser fits the swept body without discarding raised headroom', () => {
  const geometry = new TerrainGeometry({
    widthFeet: 10,
    depthFeet: 10,
    getTerrainHeightFeet: () => 0,
  });
  geometry.addSolid({
    id: 'lower-step',
    layerId: 'stairs',
    bounds: { min: { x: 1, y: 0, z: 1 }, max: { x: 3.3, y: 1, z: 3 } },
  });
  geometry.addSolid({
    id: 'next-step',
    layerId: 'stairs',
    bounds: { min: { x: 3.3, y: 0, z: 1 }, max: { x: 5, y: 1.5, z: 3 } },
  });
  const start = { x: 2, y: 1, z: 2 };
  const end = { x: 3, y: 1, z: 2 };
  expect(geometry.isSweptSpaceClear(start, end, 0.5, 1, 6)).toBe(false);
  expect(geometry.isSweptGroundSpaceClear(start, end, 0.5, 1, 6, 2.5)).toBe(true);
  geometry.addSolid({
    id: 'low-headroom',
    bounds: { min: { x: 1, y: 6.4, z: 1 }, max: { x: 5, y: 7, z: 3 } },
  });
  expect(geometry.isSweptGroundSpaceClear(start, end, 0.5, 1, 6, 2.5)).toBe(false);
});

test('a shaft stays open below the finite mesh range when curved terrain is present', () => {
  const geometry = new TerrainGeometry({
    widthFeet: 10,
    depthFeet: 10,
    getTerrainHeightFeet: () => 0,
  });
  geometry.addSolid({
    id: 'rock',
    bounds: { min: { x: 6, y: 0, z: 6 }, max: { x: 9, y: 6, z: 9 } },
    shape: { kind: 'ellipsoid' },
  });
  geometry.carve({
    id: 'shaft',
    throughTerrain: true,
    bounds: { min: { x: 1, y: -10, z: 1 }, max: { x: 3, y: 1, z: 3 } },
  });
  expect(
    geometry.isSpaceClear({
      min: { x: 1.5, y: -1500000, z: 1.5 },
      max: { x: 2.5, y: -1499999, z: 2.5 },
    })
  ).toBe(true);
});

test('ordinary terrain edits, structure edits and resizing preserve a through-terrain shaft', () => {
  const engine = new TerrainEngine(10, 10);
  engine.addVolume(
    {
      id: 'shaft',
      throughTerrain: true,
      bounds: { min: { x: 1, y: -10, z: 1 }, max: { x: 3, y: 1, z: 3 } },
    },
    'subtract'
  );
  engine.addVolume({
    id: 'wall',
    bounds: { min: { x: 15, y: 0, z: 15 }, max: { x: 20, y: 5, z: 16 } },
  });
  engine.placeStructure({ id: 'dome', kind: 'dome', xFeet: 35, zFeet: 35, diameterFeet: 20 });
  engine.resizeStructure('dome', { heightFeet: 15 });
  engine.removeStructure('dome');
  engine.undo();
  expect(engine.geometry.getStructures().some(({ id }) => id === 'dome')).toBe(true);
  expect(engine.geometry.findSupport(2, 2, { belowFeet: 0 })).toBeNull();
  engine.redo();
  engine.resize(11, 10);
  expect(engine.geometry.findSupport(2, 2, { belowFeet: 0 })).toBeNull();
  const saved = engine.save();
  const reopened = new TerrainEngine(1, 1);
  reopened.load(saved);
  expect(reopened.geometry.findSupport(2, 2, { belowFeet: 0 })).toBeNull();
});

test.each(['dungeon', 'cavern', 'grassland'])(
  '%s generation retains an explicitly authored through-terrain cut',
  (biomeKey) => {
    const engine = new TerrainEngine(25, 25);
    engine.addVolume(
      {
        id: 'authored-shaft',
        source: 'manual',
        throughTerrain: true,
        bounds: { min: { x: 1, y: -10, z: 1 }, max: { x: 3, y: 1, z: 3 } },
      },
      'subtract'
    );
    engine.generateBiomeElevation(biomeKey, { seed: 42, structures: false });
    expect(engine.geometry.getVolume('authored-shaft')).toMatchObject({ throughTerrain: true });
    expect(engine.geometry.save().version).toBe(4);
  }
);

test('landing finds the next floor below, while clearance rejects a hidden overhead slab', () => {
  const geometry = new TerrainGeometry({
    widthFeet: 100,
    depthFeet: 100,
    getTerrainHeightFeet: () => 0,
  });
  geometry.addSolid({
    id: 'upper-floor',
    layerId: 'upper',
    bounds: { min: { x: 20, y: 9, z: 20 }, max: { x: 40, y: 10, z: 40 } },
  });
  expect(geometry.findSupport(25, 25, { belowFeet: 20, clearanceFeet: 5 })).toEqual({
    id: 'upper-floor',
    heightFeet: 10,
    ceilingFeet: null,
    layerId: 'upper',
  });
  expect(geometry.findSupport(25, 25, { belowFeet: 8, clearanceFeet: 5 })).toEqual({
    id: 'terrain',
    heightFeet: 0,
    ceilingFeet: 9,
    layerId: 'ground',
  });
  expect(
    geometry.isSpaceClear({
      min: { x: 22, y: 0, z: 22 },
      max: { x: 28, y: 5, z: 28 },
    })
  ).toBe(true);
  expect(
    geometry.isSpaceClear({
      min: { x: 22, y: 5, z: 22 },
      max: { x: 28, y: 11, z: 28 },
    })
  ).toBe(false);
  expect(
    geometry.isSpaceClear({
      min: { x: 22, y: 10, z: 22 },
      max: { x: 28, y: 15, z: 28 },
    })
  ).toBe(true);
});

test('the terrain owner persists and undoes geometry without turning a floor view into collision state', () => {
  const engine = new TerrainEngine(10, 10);
  const before = engine.save();
  engine.addVolume({
    id: 'upper-floor',
    layerId: 'upper',
    bounds: { min: { x: 10, y: 9, z: 10 }, max: { x: 30, y: 10, z: 30 } },
  });
  const saved = engine.save();
  expect(engine.geometry.getSurfacesAt(15, 15)).toHaveLength(2);
  engine.setVisibleLayers(['ground']);
  expect(engine.geometry.getSurfacesAt(15, 15)).toHaveLength(2);
  engine.undo();
  expect(engine.save()).toEqual(before);
  engine.redo();
  expect(engine.save()).toEqual(saved);
  const restored = new TerrainEngine(1, 1);
  restored.load(saved);
  expect(restored.geometry.getSurfacesAt(15, 15)).toEqual(engine.geometry.getSurfacesAt(15, 15));
  expect(restored.canUndo).toBe(false);
  expect(restored.visibleLayers).toBeNull();
});
