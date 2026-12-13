import CampaignWorld from '../../../src/campaigns/CampaignWorld.js';
import { validateScene } from '../../../src/campaigns/CampaignScene.js';
import { CharacterLibrary } from '../../../src/entities/characters/CharacterLibrary.js';
import { createOpeningsTravelScene } from '../../../src/campaigns/examples/ConnectedOpeningsExample.js';
import {
  openingSurfaceGrip,
  planSurfaceClimb,
  isSurfaceGripValid,
  platformClimbWalls,
  wallClimbStarts,
} from '../../../src/campaigns/CampaignSurfaceClimb.js';
import { TerrainEngine } from '../../../src/terrain/TerrainEngine.js';
import { sceneState } from '../../helpers/sceneState.js';

function fixture() {
  localStorage.clear();
  const library = new CharacterLibrary({ ruleset: '2014', catalog: [], storage: localStorage });
  const characters = ['Flyer', 'Climber', 'Observer'].map((name) =>
    library.get(library.create(name))
  );
  const world = CampaignWorld.fromScene(
    createOpeningsTravelScene({ ruleset: '2014', characters }),
    { ruleset: '2014', library }
  );
  const position = { x: 10.8, y: 3.4, z: 6.5 };
  const grip = openingSurfaceGrip(world, 'map-main', position, 'high-window');
  return { world, position, grip, library };
}

test.each([
  [42, 0.3],
  [2456572080, 0.3],
  [2456572080, 0.27],
])(
  'a generated Hearthfold cave tier has a physical wall-climb route (seed %i, scale %s)',
  (seed, elevationUnit) => {
    const library = new CharacterLibrary({ ruleset: '2014', catalog: [], storage: localStorage });
    const engine = new TerrainEngine(25, 25);
    engine.configureGeometryScale(elevationUnit * 5);
    engine.generateBiomeElevation('cavern', { seed, assetPack: 'hearthfold' });
    const scene = sceneState();
    scene.version = 2;
    scene.creatures = [];
    scene.grid = { cols: 25, rows: 25, tileWorldSize: 1 };
    Object.assign(scene.terrain, {
      heights: engine.save().heights,
      biome: 'cavern',
      cavern: engine.cavern,
      geometry: engine.geometry.save(),
      worldElevationUnit: elevationUnit,
    });
    const world = CampaignWorld.fromScene(scene, { ruleset: '2014', library });
    if (seed === 2456572080 && elevationUnit === 0.27) {
      const source = world.getMap('map-main');
      world.addLocation({
        id: 'other-location',
        name: 'Separate location',
        map: {
          id: 'other-map',
          name: 'Other area',
          originFeet: { x: 0, y: 0, z: 0 },
          quarterTurns: 0,
          base: 'ground',
          grid: { ...source.grid },
          terrain: {
            heights: Array.from({ length: 25 }, () => Array(25).fill(0)),
            biome: null,
            seed: 42,
            elevationScale: 8,
            worldElevationUnit: elevationUnit,
            treeDensity: 0,
            richShading: {},
            placeables: [],
            geometry: {
              version: 1,
              volumes: [
                {
                  id: 'other-rock',
                  layerId: 'ground',
                  operation: 'add',
                  bounds: { min: { x: 0, y: 0, z: 0 }, max: { x: 5, y: 5, z: 5 } },
                },
              ],
            },
          },
        },
      });
    }
    const platform = engine.geometry
      .save()
      .volumes.find(({ id }) => id === 'generated-hearthfold-cave-terrace-platform');
    const { min, max } = platform.bounds;
    const x = seed === 2456572080 ? 10.5 : (min.x + 2.5) / 5;
    const start = { x, y: -8 * elevationUnit, z: (min.z - 2.5) / 5 };
    const target = {
      mapId: 'map-main',
      kind: 'floor',
      point: { x, y: max.y / 5, z: (min.z + 2.5) / 5 },
      normal: { x: 0, y: 1, z: 0 },
    };
    const wall = platformClimbWalls(world, 'map-main', target).find(
      ({ normal, point }) => normal.z === -1 && Math.abs(point.y - target.point.y) < 1e-6
    );
    expect(wall).toBeDefined();
    const starts = wallClimbStarts(world, 'map-main', start, wall);
    expect(starts.length).toBeGreaterThan(0);
    const climb = planSurfaceClimb(world, 'map-main', starts[0].world, starts[0].grip, target, {
      allowanceFeet: 100,
    });
    expect(climb.targetWorld.y).toBeCloseTo(target.point.y);
    expect(climb.points.at(-1).pose.kind).toBe('ground');
    for (const point of climb.points)
      if (point.pose.kind === 'grip' && !point.transient)
        expect(world.isSurfaceGripValid('map-main', point.world, point.pose.grip)).toBe(true);
    if (seed === 2456572080 && elevationUnit === 0.27) {
      const point = climb.points.find((entry) => entry.pose.kind === 'grip' && !entry.transient);
      const saved = world.save();
      const actor = sceneState().creatures[0];
      actor.mapId = 'map-main';
      actor.gridX = Math.floor(point.world.x);
      actor.gridY = Math.floor(point.world.z);
      actor.pose = point.pose;
      saved.creatures = [actor];
      expect(() => validateScene(saved, { ruleset: '2014', library })).not.toThrow();
      world.addMap({
        ...world.getMap('other-map'),
        id: 'same-location-obstacle',
        locationId: world.getLocationId('map-main'),
      });
      expect(world.isSurfaceGripValid('map-main', point.world, point.pose.grip)).toBe(false);
    }
  }
);

test('a saved wall grip is physical and independent of a window reference', () => {
  const { world, position, grip } = fixture();
  const creature = { mapId: 'map-main', pose: { kind: 'grip', world: position, grip } };
  expect(isSurfaceGripValid(world.save().maps, creature, (id) => world.getMapGeometry(id))).toBe(
    true
  );
  creature.pose.grip.pointFeet.y += 1;
  expect(isSurfaceGripValid(world.save().maps, creature, (id) => world.getMapGeometry(id))).toBe(
    false
  );
});

test('a physical grip survives removal of the window connection while its supporting wall remains', () => {
  const { world, position, grip } = fixture();
  const saved = world.save();
  const actor = saved.creatures[0];
  actor.mapId = 'map-main';
  actor.gridX = 10;
  actor.gridY = 6;
  actor.pose = { kind: 'grip', world: position, grip };
  saved.connections = saved.connections.filter((connection) => connection.id !== 'high-window');
  world.acceptCheckpoint(saved);
  expect(world.getCreature(actor.id).pose.kind).toBe('grip');
});

test('physical grips preserve map scale and rotation instead of treating render units as feet', () => {
  const { world } = fixture();
  const saved = world.save();
  const outside = saved.maps.find((map) => map.id === 'map-main');
  outside.grid.tileWorldSize = 2;
  outside.quarterTurns = 1;
  for (const actor of saved.creatures.filter((entry) => entry.mapId === outside.id))
    for (const axis of ['x', 'y', 'z']) actor.pose.world[axis] *= 2;
  world.acceptCheckpoint(saved);
  const position = { x: 21.6, y: 6.8, z: 13 };
  const grip = openingSurfaceGrip(world, outside.id, position, 'high-window');
  expect(grip.normal).toEqual({ x: -1, y: 0, z: 0 });
  expect(
    isSurfaceGripValid(
      world.save().maps,
      {
        mapId: outside.id,
        pose: { kind: 'grip', world: position, grip },
      },
      (id) => world.getMapGeometry(id)
    )
  ).toBe(true);
});

test('a wall click moves to a paid physical hold without requiring a window action', () => {
  const { world, position, grip } = fixture();
  const plan = planSurfaceClimb(
    world,
    'map-main',
    position,
    grip,
    {
      point: { x: 10.9, y: 3.8, z: 6.5 },
      normal: { x: -1, y: 0, z: 0 },
    },
    { allowanceFeet: 30 }
  );
  expect(plan.targetWorld.y).toBeCloseTo(2.8);
  expect(plan.costFeet).toBe(10);
  expect(plan.points.at(-1).pose.kind).toBe('grip');
  expect(plan.gapFalls).toEqual([]);
});

test.each([
  { allowanceFeet: 5, expectedY: 2.8 },
  { allowanceFeet: 3.5, expectedY: 2.95 },
])(
  'a declared Climb allowance uses its exact distance before normal climbing fallback ($allowanceFeet ft)',
  ({ allowanceFeet, expectedY }) => {
    const { world, position, grip } = fixture();
    world.setWalkingMetric('physical');
    const plan = planSurfaceClimb(
      world,
      'map-main',
      position,
      grip,
      {
        point: { x: 10.9, y: 3.8, z: 6.5 },
        normal: { x: -1, y: 0, z: 0 },
      },
      { allowanceFeet, groundAllowanceFeet: allowanceFeet, climbAllowanceFeet: 1 }
    );
    expect(plan.costFeet).toBeCloseTo(allowanceFeet, 8);
    expect(plan.targetWorld.y).toBeCloseTo(expectedY, 8);
    expect(plan.points.at(-1).pose.kind).toBe('grip');
    expect(
      world.isSurfaceGripValid('map-main', plan.targetWorld, plan.points.at(-1).pose.grip)
    ).toBe(true);
  }
);

test("a wall descent cannot enter a Small flyer's five-foot occupied space", () => {
  const { world, position, grip } = fixture();
  expect(() =>
    planSurfaceClimb(
      world,
      'map-main',
      position,
      grip,
      {
        point: { x: 10.9, y: 3.8, z: 6.5 },
        normal: { x: -1, y: 0, z: 0 },
      },
      {
        allowanceFeet: 30,
        occupants: [
          {
            mapId: 'map-main',
            world: { x: 10.8, y: 2.5, z: 6.9 },
            creatureSize: 'small',
            flightActive: true,
          },
        ],
      }
    )
  ).toThrow(/creature|route|movement/i);
});

test('vertical descent identifies real window gaps and the first valid wall catch below each gap', () => {
  const { world, position, grip } = fixture();
  const plan = planSurfaceClimb(
    world,
    'map-main',
    position,
    grip,
    {
      point: { x: 10.8, y: 0, z: 6.5 },
      normal: { x: 0, y: 1, z: 0 },
    },
    { allowanceFeet: 30 }
  );
  expect(plan.gapFalls).toHaveLength(1);
  expect(plan.gapFalls[0]).toBeCloseTo(5, 3);
  expect(plan.points.find((point) => point.kind === 'catch').world.y).toBeCloseTo(1.4);
  expect(plan.points.at(-1).pose.kind).toBe('ground');
  expect(plan.targetWorld.y).toBe(0);
  expect(plan.costFeet).toBe(20);
});

test('a damaging opening gap has an explicitly selected solid-wall route around it', () => {
  const { world } = fixture();
  const saved = world.save();
  saved.maps
    .find(({ id }) => id === 'map-main')
    .terrain.geometry.volumes.find(({ id }) => id === 'high-window').bounds.min.y -= 5;
  saved.movementRules = { version: 1, walking: 'physical' };
  world.acceptCheckpoint(saved);
  const position = { x: 10.8, y: 5, z: 6.5 };
  const grip = openingSurfaceGrip(world, 'map-main', position, 'high-window');
  const target = { point: { x: 10.8, y: 0, z: 6.5 }, normal: { x: 0, y: 1, z: 0 } };
  const direct = planSurfaceClimb(world, 'map-main', position, grip, target, {
    allowanceFeet: 100,
  });
  expect(direct.gapFalls.some((feet) => feet >= 10)).toBe(true);
  const around = planSurfaceClimb(world, 'map-main', position, grip, target, {
    allowanceFeet: 100,
    avoidGapDrops: true,
  });
  expect(around.gapFalls).toEqual([]);
  expect(around.targetWorld.y).toBe(0);
  expect(around.points.some((point) => Math.abs(point.world.z - position.z) > 0.1)).toBe(true);
  expect(around.costFeet).toBeGreaterThan(direct.costFeet);
  for (const point of around.points)
    if (point.pose.kind === 'grip' && !point.transient)
      expect(world.isSurfaceGripValid('map-main', point.world, point.pose.grip)).toBe(true);
});

test('a partial climb stops on the wall at its allowance rather than teleporting to the end', () => {
  const { world, position, grip } = fixture();
  const plan = planSurfaceClimb(
    world,
    'map-main',
    position,
    grip,
    {
      point: { x: 10.9, y: 3.8, z: 6.5 },
      normal: { x: -1, y: 0, z: 0 },
    },
    { allowanceFeet: 5 }
  );
  expect(plan.costFeet).toBe(5);
  expect(plan.targetWorld.y).toBeCloseTo(2.9);
  expect(plan.points.at(-1).pose.kind).toBe('grip');
});

test('physical climbing spends fractional feet and resumes from a validated saved grip', () => {
  const { world, position, grip, library } = fixture();
  world.setWalkingMetric('physical');
  const destination = {
    point: { x: 10.9, y: 3.8, z: 6.5 },
    normal: { x: -1, y: 0, z: 0 },
  };
  const full = planSurfaceClimb(world, 'map-main', position, grip, destination, {
    allowanceFeet: 30,
  });
  expect(full.costFeet).toBeCloseTo(6, 8);
  const partial = planSurfaceClimb(world, 'map-main', position, grip, destination, {
    allowanceFeet: 3.25,
  });
  expect(partial.costFeet).toBeCloseTo(3.25, 8);
  expect(partial.targetWorld.y).toBeCloseTo(3.075, 8);
  const stop = partial.points.at(-1);
  expect(world.isSurfaceGripValid('map-main', stop.world, stop.pose.grip)).toBe(true);
  const saved = world.save();
  const actor = saved.creatures[0];
  actor.mapId = 'map-main';
  actor.gridX = Math.floor(stop.world.x);
  actor.gridY = Math.floor(stop.world.z);
  actor.pose = stop.pose;
  saved.view.mapId = actor.mapId;
  saved.view.focusTokenId = actor.id;
  expect(() => validateScene(saved, { ruleset: '2014', library })).not.toThrow();
  const reopened = CampaignWorld.fromScene(saved, { ruleset: '2014', library });
  const held = reopened.getCreature(actor.id);
  expect(held.pose).toEqual(stop.pose);
  const continuation = planSurfaceClimb(
    reopened,
    held.mapId,
    held.pose.world,
    held.pose.grip,
    destination,
    { allowanceFeet: 30 }
  );
  expect(continuation.costFeet).toBeCloseTo(2.75, 8);
  expect(partial.costFeet + continuation.costFeet).toBeCloseTo(full.costFeet, 8);
  expect(continuation.targetWorld).toEqual(full.targetWorld);
});

test('a physical mantle requires its complete landing cost without grid rounding', () => {
  const { world } = fixture();
  world.setWalkingMetric('physical');
  const position = { x: 10.8, y: 5, z: 5.4 };
  const grip = openingSurfaceGrip(world, 'map-main', position, 'high-window');
  const roof = {
    kind: 'floor',
    point: { x: 11.5, y: 6, z: 5.4 },
    normal: { x: 0, y: 1, z: 0 },
  };
  expect(() =>
    planSurfaceClimb(world, 'map-main', position, grip, roof, { allowanceFeet: 13.25 })
  ).toThrow(/movement|climb/i);
  const plan = planSurfaceClimb(world, 'map-main', position, grip, roof, {
    allowanceFeet: 13.5,
  });
  expect(plan.costFeet).toBeCloseTo(13.5, 8);
  expect(plan.points.at(-1).pose.kind).toBe('ground');
  expect(plan.targetWorld).toEqual(roof.point);
});

test('difficult ground prices the actual mantle landing and its atomic affordability, not the wall height', () => {
  const { world } = fixture();
  world.setWalkingMetric('physical');
  const position = { x: 10.8, y: 5, z: 5.4 };
  const grip = openingSurfaceGrip(world, 'map-main', position, 'high-window');
  const target = { point: { x: 11.5, y: 6, z: 5.4 }, normal: { x: 0, y: 1, z: 0 } };
  const geometry = world.getMapGeometry('map-main');
  geometry.setDifficultTerrain([{ gridX: 11, gridY: 5 }]);
  const marked = planSurfaceClimb(world, 'map-main', position, grip, target, {
    allowanceFeet: 100,
  });
  expect(marked.costFeet).toBeCloseTo(16, 7);
  expect(() =>
    planSurfaceClimb(world, 'map-main', position, grip, target, {
      allowanceFeet: 15,
    })
  ).toThrow(/movement/i);
  geometry.setDifficultTerrain([]);
  expect(
    planSurfaceClimb(world, 'map-main', position, grip, target, {
      allowanceFeet: 100,
    }).costFeet
  ).toBeCloseTo(13.5, 7);
});

test('a floor click cannot teleport a held creature through a wall onto a different map', () => {
  const { world, position, grip } = fixture();
  expect(() =>
    planSurfaceClimb(
      world,
      'map-main',
      position,
      grip,
      {
        point: { x: 11.5, y: 2, z: 6.5 },
        normal: { x: 0, y: 1, z: 0 },
      },
      { allowanceFeet: 30 }
    )
  ).toThrow(/opening|beside this wall/i);
});
