import { createSettlementLayout } from '../../../src/terrain/generation/SettlementLayouts.js';
import { TerrainEngine } from '../../../src/terrain/TerrainEngine.js';
import { structureBounds } from '../../../src/terrain/ConstructionBlueprints.js';
import {
  buildingDimensions,
  buildingLevels,
  buildingLocalToFeet,
} from '../../../src/terrain/BuildingModel.js';
import { wallStairLayout } from '../../../src/terrain/WallStairs.js';
import { getBiomeStructureBudget } from '../../../src/config/biome/SettlementProfiles.js';
import { reconcileBuildingScene } from '../../../src/campaigns/BuildingAssembly.js';
import CampaignWorld from '../../../src/campaigns/CampaignWorld.js';
import { CharacterLibrary } from '../../../src/entities/characters/CharacterLibrary.js';
import { sceneState } from '../../helpers/sceneState.js';
import { openTraversalDoors } from '../../helpers/openTraversalDoors.js';
import { buildSurfaceRange, getSurfaceRoute } from '../../../src/terrain/SurfaceNavigation.js';

const layout = (seed) =>
  createSettlementLayout({ biomeKey: 'castle', seed, width: 250, depth: 250 });
const signature = (result) =>
  JSON.stringify(
    result.structures.map((spec) => ({
      kind: spec.kind,
      x: spec.xFeet,
      z: spec.zFeet,
      angle: spec.angleRadians,
      length: spec.lengthFeet,
      width: spec.widthFeet,
      diameter: spec.diameterFeet,
      height: spec.heightFeet,
      base: spec.baseFeet,
      roof: spec.building?.roof,
      stairs: spec.wallStairs,
      wallHeight: spec.openingHeightFeet,
    }))
  );

test.each([
  [25, 42],
  [40, 1],
])(
  'compact castle %i-square seed %i keeps its main keep above the connected wing rooflines',
  (size, seed) => {
    const engine = new TerrainEngine(size, size);
    engine.generateBiomeElevation('castle', { seed });
    const structures = engine.geometry.getStructures(),
      keep = structures.find((spec) => spec.name.endsWith('High Keep')),
      wings = structures.filter((spec) => /Keep West Wing|Keep East Hall/.test(spec.name));
    expect(wings).toHaveLength(2);
    for (const wing of wings) expect(structureBounds(wing).max.y).toBeLessThan(keep.heightFeet);
  }
);

test.each([1, 7, 42])(
  'compact castle seed %i keeps its front bastions smaller and lower than the principal keep',
  (seed) => {
    const engine = new TerrainEngine(25, 25);
    engine.generateBiomeElevation('castle', { seed });
    const structures = engine.geometry.getStructures(),
      keep = structures.find((spec) => spec.name.endsWith('High Keep')),
      bastions = structures.filter((spec) => spec.kind === 'turret'),
      curtainHeight = Math.max(
        ...structures.filter((spec) => spec.kind === 'wall').map((spec) => spec.heightFeet)
      );
    expect(bastions).toHaveLength(2);
    for (const bastion of bastions) {
      expect((Math.PI * bastion.diameterFeet ** 2) / 4).toBeLessThan(
        keep.lengthFeet * keep.widthFeet
      );
      expect(bastion.heightFeet).toBeLessThan(keep.heightFeet);
      expect(bastion.heightFeet).toBeGreaterThan(curtainHeight);
    }
  }
);

test('sixteen castle seeds vary real dimensions, heights, wall shapes and building counts without detached inner silo towers', () => {
  const seeds = Array.from({ length: 16 }, (_, index) => index + 1),
    layouts = seeds.map(layout);
  expect(new Set(layouts.map(signature)).size).toBeGreaterThanOrEqual(12);
  const keeps = layouts.map((result) =>
    result.structures.find((spec) => spec.name.endsWith('High Keep'))
  );
  expect(new Set(keeps.map((spec) => spec.lengthFeet)).size).toBeGreaterThanOrEqual(3);
  expect(new Set(keeps.map((spec) => spec.heightFeet)).size).toBeGreaterThanOrEqual(3);
  expect(
    new Set(
      layouts.map((result) =>
        result.joins
          .map(({ sourceIndex, targetIndex }) => `${sourceIndex}:${targetIndex}`)
          .join('|')
      )
    ).size
  ).toBeGreaterThanOrEqual(3);
  expect(new Set(layouts.map((result) => result.joins.length))).toEqual(new Set([3, 6, 7]));
  expect(
    new Set(
      layouts.map((result) => result.structures.filter((spec) => spec.kind === 'turret').length)
    ).size
  ).toBe(1);
  for (const result of layouts)
    expect(result.structures.filter((spec) => spec.kind === 'turret')).toHaveLength(4);
  expect(
    new Set(
      layouts.flatMap((result) =>
        result.structures
          .filter((spec) => spec.kind === 'turret')
          .map((spec) => `${spec.diameterFeet}:${spec.heightFeet}`)
      )
    ).size
  ).toBeGreaterThanOrEqual(3);
  expect(
    new Set(
      layouts.map((result) => result.structures.filter((spec) => spec.kind === 'building').length)
    ).size
  ).toBeGreaterThanOrEqual(3);
  expect(
    new Set(
      layouts.flatMap((result) =>
        result.structures.filter((spec) => spec.kind === 'wall').map((spec) => spec.heightFeet)
      )
    ).size
  ).toBeGreaterThanOrEqual(3);
  expect(
    layouts.every((result) =>
      result.structures
        .filter((spec) => spec.kind === 'wall')
        .every(
          (spec) =>
            Math.abs(
              spec.angleRadians / (Math.PI / 2) - Math.round(spec.angleRadians / (Math.PI / 2))
            ) <= 0.01
        )
    )
  ).toBe(true);
  for (const seed of seeds) expect(signature(layout(seed))).toBe(signature(layout(seed)));
});

test('castle scale uses large maps for a wider curtain and additional outer-ward buildings', () => {
  const standard = createSettlementLayout({
      biomeKey: 'castle',
      seed: 42,
      width: 250,
      depth: 250,
    }),
    large = createSettlementLayout({
      biomeKey: 'castle',
      seed: 42,
      width: 500,
      depth: 500,
    });
  const wallSpan = (result) =>
    Math.max(
      ...result.structures
        .filter((spec) => spec.name === 'North Curtain' || spec.name === 'Royal Gate')
        .map((spec) => spec.lengthFeet)
    );
  expect(wallSpan(large)).toBeGreaterThan(wallSpan(standard) + 50);
  expect(large.structures.filter((spec) => spec.name.startsWith('Outer Ward')).length).toBe(4);
  expect(large.structures.length).toBeGreaterThan(standard.structures.length);
});

test('reviewed castle options choose the attached topology and outer ward policy', () => {
  const citadel = createSettlementLayout({
    biomeKey: 'castle',
    seed: 42,
    width: 500,
    depth: 500,
    layoutFamily: 'citadel',
    outerWards: false,
  });
  expect(citadel.joins).toHaveLength(3);
  expect(citadel.structures.filter((spec) => spec.name.startsWith('Outer Ward'))).toHaveLength(0);
});

test.each([
  [50, 50, 1],
  [50, 50, 2],
  [50, 50, 3],
  [50, 50, 4],
  [50, 50, 7],
  [50, 50, 13],
  [50, 50, 42],
  [20, 20, 3],
  [30, 25, 4],
  [15, 12, 5],
  [80, 60, 6],
])(
  'castle %i by %i seed %i stays bounded and its doors and wall stairs have actual support',
  (cols, rows, seed) => {
    const engine = new TerrainEngine(cols, rows);
    engine.generateBiomeElevation('castle', { seed });
    const structures = engine.geometry.getStructures(),
      budget = getBiomeStructureBudget('castle');
    expect(structures.length).toBeGreaterThan(0);
    expect(structures.length).toBeLessThanOrEqual(budget.structures);
    expect(engine.geometry.save().volumes.length).toBeLessThanOrEqual(budget.volumes);
    expect(
      structures.reduce(
        (total, spec) => total + (spec.building ? buildingLevels(spec).length : 0),
        0
      )
    ).toBeLessThanOrEqual(budget.floorMaps);
    for (const spec of structures) {
      const bounds = structureBounds(spec);
      expect(bounds.min.x).toBeGreaterThanOrEqual(2.5 - 1e-6);
      expect(bounds.min.z).toBeGreaterThanOrEqual(2.5 - 1e-6);
      expect(bounds.max.x).toBeLessThanOrEqual(cols * 5 - 2.5 + 1e-6);
      expect(bounds.max.z).toBeLessThanOrEqual(rows * 5 - 2.5 + 1e-6);
      const points = spec.wallStairs
        ? wallStairLayout(spec).path
        : spec.building
          ? [{ x: 0, y: 0, z: buildingDimensions(spec).width / 2 + 2.5 }]
          : [];
      for (const local of points) {
        const point = buildingLocalToFeet(spec, local);
        const support = engine.geometry.findSupport(point.x, point.z, {
          belowFeet: point.y + 1e-5,
          clearanceFeet: 5,
        });
        expect({ name: spec.name, point, support: support?.heightFeet }).toMatchObject({
          support: expect.closeTo(point.y, 4),
        });
        expect(
          engine.geometry.isSpaceClear({
            min: { x: point.x - 0.49, y: point.y + 1e-5, z: point.z - 0.49 },
            max: { x: point.x + 0.49, y: point.y + 5 - 1e-5, z: point.z + 0.49 },
          })
        ).toBe(true);
      }
    }
  },
  60000
);

test('repeating a locked castle seed and reopening retain geometry, automatic windows and floor recipes exactly', () => {
  const engine = new TerrainEngine(50, 50);
  engine.generateBiomeElevation('castle', { seed: 7 });
  const before = engine.save();
  engine.generateBiomeElevation('castle', { seed: 7 });
  expect(engine.save()).toEqual(before);
  const reopened = new TerrainEngine(1, 1);
  reopened.load(before);
  expect(reopened.save()).toEqual(before);
});

function generatedWorld(biomeKey, size, seed, elevationUnit) {
  localStorage.clear();
  const engine = new TerrainEngine(size, size);
  engine.generateBiomeElevation(biomeKey, { seed });
  const library = new CharacterLibrary({ ruleset: '2014', catalog: [], storage: localStorage });
  const context = { ruleset: '2014', library };
  const scene = sceneState();
  scene.version = 2;
  scene.grid = { cols: size, rows: size, tileWorldSize: 1 };
  Object.assign(scene.terrain, {
    heights: engine.save().heights,
    geometry: engine.geometry.save(),
    biome: biomeKey,
    seed,
    worldElevationUnit: elevationUnit,
  });
  scene.creatures = [];
  const assembled = reconcileBuildingScene(scene, context);
  return { engine, world: openTraversalDoors(CampaignWorld.fromScene(assembled, context)) };
}

function planFromEnd(world, connection, end = connection.ends[0]) {
  const scale = world.getMap(end.mapId).grid.tileWorldSize / 5;
  return world.planConnection(connection.id, end.mapId, {
    x: end.positionFeet.x * scale,
    y: end.positionFeet.y * scale,
    z: end.positionFeet.z * scale,
  });
}

test.each([
  [50, 3, 0.3],
  [50, 4, 0.3],
  [50, 13, 0.3],
  [60, 42, 0.3],
  [50, 1, 0.5],
  [50, 7, 0.5],
  [60, 42, 0.5],
  [40, 123, 0.5],
  [25, 42, 0.5],
])(
  'Castle on %i squares with seed %i and elevation unit %s keeps every retained entrance, stair and join traversable',
  (size, seed, elevationUnit) => {
    const { engine, world } = generatedWorld('castle', size, seed, elevationUnit);
    expect(world.save().maps.length).toBeLessThanOrEqual(65);
    const connections = world
      .getConnections()
      .filter(
        (connection) =>
          connection.enabled !== false &&
          (connection.kind === 'opening' || ['entry', 'stairs'].includes(connection.building?.kind))
      );
    expect(connections.length).toBeGreaterThan(0);
    for (const connection of connections) {
      let plan;
      try {
        plan = planFromEnd(world, connection);
      } catch (error) {
        const spec = engine.geometry
          .getStructures()
          .find(({ id }) => id === connection.building?.structureId);
        error.message = `${spec?.name ?? connection.name} ${connection.kind}: ${error.message}`;
        throw error;
      }
      if (connection.kind !== 'opening')
        expect(plan.costFeet).toBe(connection.kind === 'stairs' ? 35 : 5);
      else expect(plan.costFeet).toBeGreaterThan(0);
      if (connection.name === 'Stairs to battlement deck') {
        const reverse = planFromEnd(world, connection, connection.ends[1]);
        expect(reverse.costFeet).toBeGreaterThan(0);
      }
    }
  },
  60000
);

test.each([
  ['city', 25, 42],
  ['ruinedUrban', 25, 42],
  ['castle', 25, 42],
  ['ruinedCastle', 25, 42],
  ['castle', 20, 42],
  ['ruinedCastle', 20, 42],
  ['city', 45, 42],
  ['castle', 50, 42],
  ['ruinedCastle', 50, 42],
])(
  '%s on %i squares with seed %i retains the entry-to-stair route from its animated journey',
  (biomeKey, size, seed) => {
    const { world } = generatedWorld(biomeKey, size, seed, 0.3);
    const connections = world.getConnections();
    const entry = connections.find((connection) => connection.building?.kind === 'entry');
    expect(entry).toBeDefined();
    const entered = planFromEnd(world, entry);
    expect(entered.costFeet).toBe(5);
    const stairs = connections.find(
      (connection) =>
        connection.building?.structureId === entry.building.structureId &&
        connection.building.kind === 'stairs' &&
        connection.building.floor === 0
    );
    expect(stairs).toBeDefined();
    const foot = stairs.ends.find(({ mapId }) => mapId === entered.targetMapId);
    expect(foot).toBeDefined();
    const unit = world.getMap(entered.targetMapId).grid.tileWorldSize / 5;
    const start = {
      x: entered.targetWorld.x / unit,
      y: entered.targetWorld.y / unit,
      z: entered.targetWorld.z / unit,
    };
    const range = buildSurfaceRange({
      geometry: world.getMapGeometry(entered.targetMapId),
      start: {
        gridX: Math.floor(start.x / 5),
        gridY: Math.floor(start.z / 5),
        xFeet: start.x,
        zFeet: start.z,
        heightFeet: start.y,
      },
      speedFeet: 225,
    });
    const route = getSurfaceRoute(
      range,
      Math.floor(foot.positionFeet.x / 5),
      Math.floor(foot.positionFeet.z / 5),
      { heightFeet: foot.positionFeet.y, nearFeet: foot.positionFeet }
    );
    expect(route?.length).toBeGreaterThan(0);
    const ascent = planFromEnd(world, stairs, foot);
    expect(ascent.costFeet).toBeGreaterThanOrEqual(35);
    expect(route.at(-1).cost + ascent.costFeet).toBeLessThanOrEqual(225);
  },
  60000
);

test.each([
  ['cliffsideCastle', 60, 1],
  ['cliffsideCastle', 60, 42],
  ['mountainCastle', 60, 1],
  ['mountainCastle', 60, 42],
  ['cliffsideCastle', 50, 42],
  ['mountainCastle', 50, 42],
])(
  '%s on %i squares with seed %i retains its raised-terrain entry',
  (biomeKey, size, seed) => {
    const { engine, world } = generatedWorld(biomeKey, size, seed, 0.5);
    const spec = engine.geometry
      .getStructures()
      .find(
        (structure) =>
          structure.building &&
          (biomeKey !== 'mountainCastle' || structure.name === 'Stoneheart Great Hall')
      );
    expect(spec).toBeDefined();
    const entry = world
      .getConnections()
      .find(
        (connection) =>
          connection.building?.kind === 'entry' && connection.building.structureId === spec.id
      );
    expect(entry).toBeDefined();
    expect(planFromEnd(world, entry).costFeet).toBe(5);
  },
  60000
);
