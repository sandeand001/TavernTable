import * as three from 'three';
import { installGridOverlayMethods } from '../../../../src/scene/grid/GridOverlay.js';
import { TerrainEngine } from '../../../../src/terrain/TerrainEngine.js';
import { createShapedInteriorAreaWalls } from '../../../../src/campaigns/InteriorDungeonWalls.js';
import { interiorAreaContains } from '../../../../src/campaigns/InteriorAreaShape.js';
import { createInteriorAreaTerrain } from '../../../../src/campaigns/InteriorAreaTerrain.js';

test('cavern grid fills and lines stay on low floors rather than the tall rock ridges', () => {
  const engine = new TerrainEngine(25, 25);
  engine.generateBiomeElevation('cavern', { seed: 42 });
  const prototype = {};
  installGridOverlayMethods(prototype);
  const manager = Object.assign(Object.create(prototype), {
    three,
    scene: new three.Scene(),
    gameManager: { terrainEngine: engine },
    showBootstrapGrid: true,
    _gridOverlayBaseStyle: {
      fillColor: 0x777777,
      fillAlpha: 0.32,
      borderColor: 0xaaaaaa,
      borderAlpha: 0.5,
    },
    _getBoardMetrics: () => ({ cols: 25, rows: 25, tileSize: 1 }),
    _computeTileHeights: () => ({
      heights: engine
        .save()
        .heights.flat()
        .map((height) => height * 0.5),
      elevationUnit: 0.5,
    }),
  });
  manager._rebuildGridOverlay();
  const fill = manager.scene.getObjectByName('GridBaseFill');
  expect(fill.count).toBeGreaterThan(200);
  expect(fill.count).toBeLessThan(625);
  const lines = manager.scene.getObjectByName('GridLineFrame').geometry.getAttribute('position');
  let outsideCorner = false;
  for (let i = 0; i < lines.count; i++)
    if (lines.getX(i) === 0 && lines.getZ(i) === 0) outsideCorner = true;
  expect(outsideCorner).toBe(false);
  for (const mesh of manager._gridOverlayGroup.children) {
    mesh.geometry.dispose();
    mesh.material.dispose();
  }
});

test('the cave grid follows raised platforms and previously saved ramps', () => {
  const engine = new TerrainEngine(25, 25);
  engine.configureGeometryScale(1.5);
  engine.generateBiomeElevation('cavern', { seed: 42, assetPack: 'hearthfold' });
  const prototype = {};
  installGridOverlayMethods(prototype);
  const manager = Object.assign(Object.create(prototype), {
    three,
    scene: new three.Scene(),
    gameManager: { terrainEngine: engine },
    showBootstrapGrid: true,
    _gridOverlayBaseStyle: {
      fillColor: 0x777777,
      fillAlpha: 0.32,
      borderColor: 0xaaaaaa,
      borderAlpha: 0.5,
    },
    _getBoardMetrics: () => ({ cols: 25, rows: 25, tileSize: 1 }),
    _computeTileHeights: () => ({
      heights: engine
        .save()
        .heights.flat()
        .map((height) => height * 0.3),
      elevationUnit: 0.3,
    }),
  });
  manager._rebuildGridOverlay();
  const lines = manager.scene.getObjectByName('GridLineFrame').geometry.getAttribute('position');
  const segments = [];
  for (let index = 0; index < lines.count; index += 2)
    segments.push([lines.getY(index), lines.getY(index + 1)]);
  expect(segments.some(([a, b]) => Math.abs(a + 2.355) < 1e-4 && Math.abs(b + 2.355) < 1e-4)).toBe(
    true
  );
  expect(segments.some(([a, b]) => Math.abs(a + 0.355) < 1e-4 && Math.abs(b + 0.355) < 1e-4)).toBe(
    true
  );
  engine.activate();
  manager._rebuildGridOverlay(null, { force: true });
  const editingLines = manager.scene
    .getObjectByName('GridLineFrame')
    .geometry.getAttribute('position');
  expect(
    Array.from({ length: editingLines.count }, (_, index) => editingLines.getY(index)).some(
      (height) => Math.abs(height + 2.355) < 1e-4
    )
  ).toBe(true);
  engine.geometry.addSolid({
    id: 'generated-hearthfold-cave-terrace-ramp',
    layerId: 'stairs',
    source: 'generated',
    bounds: { min: { x: 50, y: -12.5, z: 50 }, max: { x: 60, y: -2, z: 90 } },
    shape: {
      kind: 'polyhedron',
      vertices: [
        { x: 50, y: -12.5, z: 50 },
        { x: 50, y: -2.5, z: 90 },
        { x: 60, y: -2.5, z: 90 },
        { x: 60, y: -12.5, z: 50 },
        { x: 50, y: -12, z: 50 },
        { x: 50, y: -2, z: 90 },
        { x: 60, y: -2, z: 90 },
        { x: 60, y: -12, z: 50 },
      ],
      faces: [
        [0, 3, 2, 1],
        [4, 5, 6, 7],
        [0, 1, 5, 4],
        [1, 2, 6, 5],
        [2, 3, 7, 6],
        [3, 0, 4, 7],
      ],
    },
  });
  manager._rebuildGridOverlay(null, { force: true });
  const legacyLines = manager.scene
    .getObjectByName('GridLineFrame')
    .geometry.getAttribute('position');
  let sloped = false;
  for (let index = 0; index < legacyLines.count; index += 2)
    if (Math.abs(legacyLines.getY(index) - legacyLines.getY(index + 1)) > 0.2) sloped = true;
  expect(sloped).toBe(true);
  for (const mesh of manager._gridOverlayGroup.children) {
    mesh.geometry.dispose();
    mesh.material.dispose();
  }
});

function gridManager({ cols, rows, heights, cavern = null }) {
  const prototype = {};
  installGridOverlayMethods(prototype);
  return Object.assign(Object.create(prototype), {
    three,
    scene: new three.Scene(),
    gameManager: {
      terrainEngine: cavern
        ? {
            cavern,
            isActive: false,
            getHeightAt: (x, y) => heights[y * cols + x],
          }
        : null,
    },
    showBootstrapGrid: true,
    _gridOverlayBaseStyle: {
      fillColor: 0x777777,
      fillAlpha: 0.32,
      borderColor: 0xaaaaaa,
      borderAlpha: 0.5,
    },
    _getBoardMetrics: () => ({ cols, rows, tileSize: 1 }),
    _computeTileHeights: () => ({ heights, elevationUnit: 0 }),
  });
}

test('public cavern render style keeps the grid off boundary rock', () => {
  const manager = gridManager({
    cols: 3,
    rows: 3,
    heights: [8, 8, 8, 8, -8, 8, 8, 8, 8],
    cavern: { version: 6 },
  });
  manager.gameManager.terrainEngine.cavern = null;
  manager.gameManager.campaignMapId = 'cavern';
  manager.gameManager.campaignWorld = {
    getMap: () => ({ terrain: { renderStyle: 'cavern' } }),
  };
  manager._rebuildGridOverlay();
  expect(manager.scene.getObjectByName('GridBaseFill').count).toBe(1);
});

test('a rasterized cavern grid stays inside the drawn L-shaped room', () => {
  const mask = [
    [true, true, true],
    [true, false, false],
    [true, false, false],
  ];
  const manager = gridManager({
    cols: 3,
    rows: 3,
    heights: Array(9).fill(-8),
    cavern: { version: 14, seed: 42 },
  });
  manager.gameManager.campaignMapId = 'cavern';
  manager.gameManager.campaignWorld = {
    getMap: () => ({
      grid: { plannedInterior: true, interiorMask: mask },
      terrain: { renderStyle: 'cavern' },
    }),
  };
  manager._rebuildGridOverlay();
  expect(manager.scene.getObjectByName('GridBaseFill').count).toBe(5);
  const lines = manager.scene.getObjectByName('GridLineFrame').geometry.getAttribute('position');
  for (let index = 0; index < lines.count; index += 2) {
    const x = (lines.getX(index) + lines.getX(index + 1)) / 2;
    const z = (lines.getZ(index) + lines.getZ(index + 1)) / 2;
    expect(x > 1 && z > 1).toBe(false);
  }
});

test('a flat grid emits each shared edge once', () => {
  const cols = 3,
    rows = 2,
    manager = gridManager({ cols, rows, heights: Array(cols * rows).fill(0) });
  manager._rebuildGridOverlay();
  const positions = manager.scene
    .getObjectByName('GridLineFrame')
    .geometry.getAttribute('position');
  const actualSegments = positions.count / 2;
  expect(actualSegments).toBe(2 * cols * rows + cols + rows);
});

test('unequal adjacent tile heights retain both physical edge levels', () => {
  const manager = gridManager({ cols: 2, rows: 1, heights: [0, 1] });
  manager._rebuildGridOverlay();
  const positions = manager.scene
    .getObjectByName('GridLineFrame')
    .geometry.getAttribute('position');
  const levels = [];
  for (let i = 0; i < positions.count; i += 2) {
    if (Math.abs(positions.getX(i) - 1) < 1e-8 && Math.abs(positions.getX(i + 1) - 1) < 1e-8)
      levels.push(positions.getY(i));
  }
  expect(levels).toHaveLength(2);
  expect(levels.sort((a, b) => a - b)).toEqual(
    expect.arrayContaining([expect.closeTo(0.004), expect.closeTo(1.004)])
  );
});

test('a legacy shaped cavern grid follows the carved physical floor', () => {
  const area = {
    id: 'room',
    floorId: 'floor',
    xFeet: 0,
    zFeet: 0,
    widthFeet: 60,
    depthFeet: 60,
    shape: {
      parts: [
        { kind: 'rectangle', xFeet: 0, zFeet: 0, widthFeet: 60, depthFeet: 30 },
        { kind: 'rectangle', xFeet: 0, zFeet: 30, widthFeet: 30, depthFeet: 30 },
      ],
    },
  };
  const plan = {
    version: 1,
    floors: [{ id: 'floor', elevationFeet: 0 }],
    areas: [area],
    connections: [
      { id: 'exit', kind: 'outside', ends: [{ areaId: 'room', side: 'north', offsetFeet: 10 }] },
    ],
  };
  const terrain = createInteriorAreaTerrain(plan, area.id, {
    biomeKey: 'cavern',
    seed: 42,
    recipeVersion: 10,
  });
  const engine = new TerrainEngine(12, 12);
  engine.configureGeometryScale(1.5);
  engine.load({
    heights: terrain.heights,
    geometry: terrain.geometry,
    cavern: terrain.cavern,
    biomeKey: 'cavern',
    biomeSeed: 42,
  });
  const manager = gridManager({
    cols: 12,
    rows: 12,
    heights: terrain.heights.flat().map((height) => height * 0.3),
    cavern: terrain.cavern,
  });
  manager.gameManager.terrainEngine = engine;
  manager.gameManager.campaignMapId = 'room';
  manager.gameManager.campaignWorld = {
    getMap: () => ({ grid: { plannedInterior: true }, terrain: { renderStyle: 'cavern' } }),
  };
  manager._rebuildGridOverlay();
  manager.scene.updateMatrixWorld(true);
  const raised = terrain.heights.flatMap((row, z) =>
    row.flatMap((height, x) =>
      height === -7 && interiorAreaContains(area, (x + 0.5) * 5, (z + 0.5) * 5) ? [{ x, z }] : []
    )
  )[0];
  expect(raised).toBeDefined();
  const fill = manager.scene.getObjectByName('GridBaseFill');
  const hit = new three.Raycaster(
    new three.Vector3(raised.x + 0.5, 10, raised.z + 0.5),
    new three.Vector3(0, -1, 0)
  ).intersectObject(fill, false)[0];
  const support = engine.geometry.findSupport((raised.x + 0.5) * 5, (raised.z + 0.5) * 5, {
    belowFeet: -10.5 + 1e-6,
    clearanceFeet: 5,
  });
  expect(hit.point.y).toBeCloseTo(support.heightFeet / 5 - 0.01);
});

test('grid fills and lines do not cover a physical floor opening', () => {
  const engine = new TerrainEngine(5, 5);
  engine.geometry.carve({
    id: 'stair-opening',
    layerId: 'ground',
    throughTerrain: true,
    bounds: { min: { x: 6, y: -1, z: 6 }, max: { x: 14, y: 0.1, z: 14 } },
  });
  const manager = gridManager({ cols: 5, rows: 5, heights: Array(25).fill(0) });
  manager.gameManager.terrainEngine = engine;
  manager._rebuildGridOverlay();
  manager.scene.updateMatrixWorld(true);
  const fill = manager.scene.getObjectByName('GridBaseFill');
  fill.computeBoundingSphere();
  const ray = (x, z) =>
    new three.Raycaster(new three.Vector3(x, 2, z), new three.Vector3(0, -1, 0)).intersectObject(
      fill,
      false
    );
  expect(ray(1.5, 1.5)).toHaveLength(0);
  expect(ray(1.05, 1.05).length).toBeGreaterThan(0);
  const positions = manager.scene
    .getObjectByName('GridLineFrame')
    .geometry.getAttribute('position');
  for (let index = 0; index < positions.count; index += 2) {
    const x = (positions.getX(index) + positions.getX(index + 1)) / 2;
    const z = (positions.getZ(index) + positions.getZ(index + 1)) / 2;
    expect(x > 1.2 + 1e-6 && x < 2.8 - 1e-6 && z > 1.2 + 1e-6 && z < 2.8 - 1e-6).toBe(false);
  }
});

test('an opening below the current floor does not remove its grid', () => {
  const engine = new TerrainEngine(5, 5);
  engine.geometry.carve({
    id: 'lower-opening',
    layerId: 'ground',
    throughTerrain: true,
    bounds: { min: { x: 6, y: -11, z: 6 }, max: { x: 14, y: -9.9, z: 14 } },
  });
  const manager = gridManager({ cols: 5, rows: 5, heights: Array(25).fill(0) });
  manager.gameManager.terrainEngine = engine;
  manager._rebuildGridOverlay();
  expect(manager.scene.getObjectByName('GridBaseFill').count).toBe(25);
});

test.each([
  {
    name: 'joined L',
    parts: [
      { kind: 'rectangle', xFeet: 0, zFeet: 0, widthFeet: 25, depthFeet: 10 },
      { kind: 'rectangle', xFeet: 0, zFeet: 10, widthFeet: 10, depthFeet: 15 },
    ],
    inside: [
      [1.5, 3.5],
      [3.5, 1.5],
    ],
    outside: [[3.5, 3.5]],
  },
  {
    name: 'circular',
    parts: [{ kind: 'circle', xFeet: 0, zFeet: 0, widthFeet: 25, depthFeet: 25 }],
    inside: [
      [2.5, 2.5],
      [0.1, 2.5],
    ],
    outside: [
      [0.1, 0.1],
      [0.1, 1.5],
    ],
  },
  {
    name: 'overlapping circular and rectangular',
    parts: [
      { kind: 'rectangle', xFeet: 0, zFeet: 0, widthFeet: 25, depthFeet: 15 },
      { kind: 'circle', xFeet: 0, zFeet: 0, widthFeet: 25, depthFeet: 25 },
    ],
    inside: [
      [0.1, 0.1],
      [2.5, 4.5],
    ],
    outside: [[0.1, 4.9]],
  },
  {
    name: 'ring',
    parts: [
      { kind: 'rectangle', xFeet: 0, zFeet: 0, widthFeet: 25, depthFeet: 5 },
      { kind: 'rectangle', xFeet: 20, zFeet: 5, widthFeet: 5, depthFeet: 15 },
      { kind: 'rectangle', xFeet: 0, zFeet: 20, widthFeet: 25, depthFeet: 5 },
      { kind: 'rectangle', xFeet: 0, zFeet: 5, widthFeet: 5, depthFeet: 15 },
    ],
    inside: [
      [2.5, 0.5],
      [0.5, 2.5],
    ],
    outside: [[2.5, 2.5]],
  },
])(
  'the $name room grid follows the actual footprint, including partial cells',
  ({ parts, inside, outside }) => {
    const area = {
      id: 'room',
      floorId: 'floor',
      xFeet: 0,
      zFeet: 0,
      widthFeet: 25,
      depthFeet: 25,
      shape: { parts },
    };
    const plan = {
      version: 1,
      floors: [{ id: 'floor', elevationFeet: 0 }],
      areas: [area],
      connections: [
        {
          id: 'outside',
          kind: 'outside',
          ends: [{ areaId: 'room', side: 'north', offsetFeet: 10 }],
        },
      ],
    };
    const engine = new TerrainEngine(5, 5);
    engine.geometry.load(createShapedInteriorAreaWalls(plan, 'room', { biomeKey: 'dungeon' }));
    const manager = gridManager({ cols: 5, rows: 5, heights: Array(25).fill(0) });
    manager.gameManager.terrainEngine = engine;
    manager.gameManager.campaignMapId = 'room-map';
    manager.gameManager.campaignWorld = {
      getMap: () => ({
        grid: { cols: 5, rows: 5, tileWorldSize: 1, plannedInterior: true },
        terrain: {},
      }),
    };
    manager._rebuildGridOverlay();
    manager.scene.updateMatrixWorld(true);
    const fill = manager.scene.getObjectByName('GridBaseFill');
    const filled = (x, z) =>
      new three.Raycaster(new three.Vector3(x, 5, z), new three.Vector3(0, -1, 0)).intersectObject(
        fill,
        false
      ).length > 0;
    for (const [x, z] of inside) expect(filled(x, z)).toBe(true);
    for (const [x, z] of outside) expect(filled(x, z)).toBe(false);
    const lines = manager.scene.getObjectByName('GridLineFrame').geometry.getAttribute('position');
    for (let index = 0; index < lines.count; index += 2)
      for (const fraction of [0.1, 0.5, 0.9]) {
        const x = lines.getX(index) * (1 - fraction) + lines.getX(index + 1) * fraction;
        const z = lines.getZ(index) * (1 - fraction) + lines.getZ(index + 1) * fraction;
        expect(interiorAreaContains(area, x * 5, z * 5)).toBe(true);
      }
  }
);

test('switching between equally sized shaped rooms refreshes the grid footprint', () => {
  const area = {
    id: 'room',
    floorId: 'floor',
    xFeet: 0,
    zFeet: 0,
    widthFeet: 25,
    depthFeet: 25,
    shape: {
      parts: [
        { kind: 'rectangle', xFeet: 0, zFeet: 0, widthFeet: 25, depthFeet: 10 },
        { kind: 'rectangle', xFeet: 0, zFeet: 10, widthFeet: 10, depthFeet: 15 },
      ],
    },
  };
  const plan = {
    version: 1,
    floors: [{ id: 'floor', elevationFeet: 0 }],
    areas: [area],
    connections: [
      { id: 'outside', kind: 'outside', ends: [{ areaId: 'room', side: 'north', offsetFeet: 10 }] },
    ],
  };
  const engine = new TerrainEngine(5, 5);
  const manager = gridManager({ cols: 5, rows: 5, heights: Array(25).fill(0) });
  manager.gameManager.terrainEngine = engine;
  manager.gameManager.campaignMapId = 'room-map';
  manager.gameManager.campaignWorld = {
    getMap: () => ({
      grid: { cols: 5, rows: 5, tileWorldSize: 1, plannedInterior: true },
      terrain: {},
    }),
  };
  const filled = () => {
    manager.scene.updateMatrixWorld(true);
    return (
      new three.Raycaster(
        new three.Vector3(3.5, 5, 3.5),
        new three.Vector3(0, -1, 0)
      ).intersectObject(manager.scene.getObjectByName('GridBaseFill')).length > 0
    );
  };
  engine.geometry.load(createShapedInteriorAreaWalls(plan, 'room', { biomeKey: 'dungeon' }));
  manager._rebuildGridOverlay();
  expect(filled()).toBe(false);
  area.shape.parts = [{ kind: 'circle', xFeet: 0, zFeet: 0, widthFeet: 25, depthFeet: 25 }];
  engine.geometry.load(createShapedInteriorAreaWalls(plan, 'room', { biomeKey: 'dungeon' }));
  manager._rebuildGridOverlay();
  expect(filled()).toBe(true);
});

test('a shaped room retains its physical floor opening in the clipped grid', () => {
  const area = {
    id: 'room',
    floorId: 'floor',
    xFeet: 0,
    zFeet: 0,
    widthFeet: 25,
    depthFeet: 25,
    shape: {
      parts: [
        { kind: 'rectangle', xFeet: 0, zFeet: 0, widthFeet: 25, depthFeet: 10 },
        { kind: 'rectangle', xFeet: 0, zFeet: 10, widthFeet: 10, depthFeet: 15 },
      ],
    },
  };
  const plan = {
    version: 1,
    floors: [{ id: 'floor', elevationFeet: 0 }],
    areas: [area],
    connections: [
      { id: 'outside', kind: 'outside', ends: [{ areaId: 'room', side: 'north', offsetFeet: 10 }] },
    ],
  };
  const engine = new TerrainEngine(5, 5);
  engine.geometry.load(createShapedInteriorAreaWalls(plan, 'room', { biomeKey: 'dungeon' }));
  engine.geometry.carve({
    id: 'shaft',
    layerId: 'ground',
    throughTerrain: true,
    bounds: { min: { x: 6, y: -1, z: 6 }, max: { x: 9, y: 0.1, z: 9 } },
  });
  const manager = gridManager({ cols: 5, rows: 5, heights: Array(25).fill(0) });
  manager.gameManager.terrainEngine = engine;
  manager.gameManager.campaignMapId = 'room-map';
  manager.gameManager.campaignWorld = {
    getMap: () => ({
      grid: { cols: 5, rows: 5, tileWorldSize: 1, plannedInterior: true },
      terrain: {},
    }),
  };
  manager._rebuildGridOverlay();
  manager.scene.updateMatrixWorld(true);
  const fill = manager.scene.getObjectByName('GridBaseFill');
  const hit = (x, z) =>
    new three.Raycaster(new three.Vector3(x, 5, z), new three.Vector3(0, -1, 0)).intersectObject(
      fill
    ).length;
  expect(hit(1.5, 1.5)).toBe(0);
  expect(hit(0.5, 1.5)).toBeGreaterThan(0);
  expect(hit(3.5, 3.5)).toBe(0);
});
