import { deserialize, serialize } from 'node:v8';
import { Object3D } from 'three';
import { TerrainGeometry } from '../../../../../src/terrain/TerrainGeometry.js';
import PublicPlayerLocation from '../../../../../src/campaigns/PublicPlayerLocation.js';
import {
  planPhysicalSurfaceMovement,
  createPhysicalSurfaceReachability,
  PhysicalRouteUnavailableError,
  physicalSurfaceRoute,
} from '../../../../../src/entities/creatures/movement/physicalSurfaceMovement.js';
import { createPhysicalMovementArea } from '../../../../../src/entities/creatures/movement/physicalMovementArea.js';
import {
  buildSurfaceRange,
  clearFloorSegment,
} from '../../../../../src/terrain/SurfaceNavigation.js';
import {
  createPhysicalAreaContext,
  physicalAreaSnapshot,
} from '../../../../../src/entities/creatures/movement/physicalAreaContext.js';
import { TerrainEngine } from '../../../../../src/terrain/TerrainEngine.js';
import { navigationGeometry } from '../../../../../src/entities/creatures/movement/surfaceGeometry.js';
import {
  createPhysicalMovementPlan,
  samplePhysicalMovement,
} from '../../../../../src/entities/creatures/physicalMovementPath.js';
import {
  facingAngleFromDirection,
  getTokenBodyDimensions,
  groundMovementCostMultiplier,
} from '../../../../../src/entities/creatures/TokenMovement.js';
import CampaignWorld from '../../../../../src/campaigns/CampaignWorld.js';
import { prepareHearthfoldCityResidencesLayout } from '../../../../../src/campaigns/HearthfoldCityResidencesReview.js';
import { sceneState } from '../../../../helpers/sceneState.js';
import {
  createWalkingSegment,
  sampleWalkingSegment,
  createApprovedWalkingSegment,
} from '../../../../../src/entities/creatures/movement/walkingPath.js';

function geometry(widthFeet = 120, depthFeet = 120) {
  return new TerrainGeometry({ widthFeet, depthFeet, getTerrainHeightFeet: () => 0 });
}

test.each([
  { creatureSize: 'medium', conditions: ['prone'], squeezing: false, ceilingFeet: 2 },
  { creatureSize: 'large', conditions: [], squeezing: true, ceilingFeet: 6.5 },
])(
  '$creatureSize posture clears the measured low route without changing size or movement prices',
  ({ creatureSize, conditions, squeezing, ceilingFeet }) => {
    const terrain = geometry();
    terrain.addSolid({
      id: 'low-roof',
      bounds: {
        min: { x: 10, y: ceilingFeet, z: 0 },
        max: { x: 120, y: ceilingFeet + 1, z: 120 },
      },
    });
    const token = {
      type: 'mannequin',
      creatureSize,
      conditions,
      movementSettings: { mode: 'walk', type: 'default', squeezing },
    };
    const from = { x: 7.5, y: 0, z: 12.5 },
      goal = { x: 12.5, y: 0, z: 12.5 };
    const normal = getTokenBodyDimensions({
      ...token,
      conditions: [],
      movementSettings: { ...token.movementSettings, squeezing: false },
    });
    expect(() =>
      planPhysicalSurfaceMovement({
        geometry: terrain,
        start: from,
        goal,
        allowanceFeet: 10,
        mapId: 'map-main',
        bodyHeightFeet: normal.height,
        bodyRadiusFeet: normal.width / 2,
      })
    ).toThrow('clear supported');
    const body = getTokenBodyDimensions(token);
    const plan = planPhysicalSurfaceMovement({
      geometry: terrain,
      start: from,
      goal,
      allowanceFeet: 10,
      mapId: 'map-main',
      bodyHeightFeet: body.height,
      bodyRadiusFeet: body.width / 2,
      prone: conditions.includes('prone'),
      costMultiplier: groundMovementCostMultiplier(token, '2014'),
    });
    expect(plan.status).toBe('complete');
    expect(plan.endpoint).toEqual(goal);
    expect(plan.costFeet).toBeCloseTo(10, 8);
    expect(token.creatureSize).toBe(creatureSize);
  }
);

function physicalRange(terrain, start, speedFeet = 30, prone = false) {
  return buildSurfaceRange({
    geometry: terrain,
    start: {
      gridX: Math.floor(start.x / 5),
      gridY: Math.floor(start.z / 5),
      xFeet: start.x,
      zFeet: start.z,
      heightFeet: start.y,
    },
    speedFeet,
    prone,
    distanceMetric: 'physical',
  });
}

function outlineFor(range) {
  const builder = createPhysicalMovementArea(range, { mapId: 'map-main' });
  let result;
  do {
    result = builder.next();
  } while (!result.done);
  return result.value;
}

function expectClosedOutline(outline) {
  const degrees = new Map();
  for (let index = 0; index < outline.length; index += 3) {
    const key = outline
      .slice(index, index + 3)
      .map((value) => value.toFixed(8))
      .join(':');
    degrees.set(key, (degrees.get(key) ?? 0) + 1);
  }
  expect([...degrees].filter(([, degree]) => degree !== 2).slice(0, 12)).toEqual([]);
}

function insideOutline(outline, x, z) {
  let inside = false;
  for (let index = 0; index < outline.length; index += 6) {
    const ax = outline[index];
    const az = outline[index + 2];
    const bx = outline[index + 3];
    const bz = outline[index + 5];
    if (az > z !== bz > z && x < ((bx - ax) * (z - az)) / (bz - az) + ax) inside = !inside;
  }
  return inside;
}

test.each([
  { x: 0.9, y: 0, z: 60 },
  { x: 119.1, y: 0, z: 60 },
  { x: 60, y: 0, z: 0.9 },
  { x: 60, y: 0, z: 119.1 },
])('physical walking cannot put its body beyond the map at %p', (goal) => {
  expect(() =>
    planPhysicalSurfaceMovement({
      geometry: geometry(),
      start: { x: 60, y: 0, z: 60 },
      goal,
      allowanceFeet: 100,
      mapId: 'map-main',
      bodyHeightFeet: 10,
      bodyRadiusFeet: 1,
    })
  ).toThrow(PhysicalRouteUnavailableError);
});

test.each([false, true])(
  'flat polygon crowns allow walking while sloping polyhedra retain curved routing (%s)',
  (sloping) => {
    const terrain = geometry(60, 60),
      rise = sloping ? 2 : 0;
    terrain.addSolid({
      id: 'polygon-crown',
      bounds: { min: { x: 20, y: 2, z: 20 }, max: { x: 30, y: 5 + rise, z: 30 } },
      shape: {
        kind: 'polyhedron',
        vertices: [
          { x: 20, y: 2, z: 20 },
          { x: 30, y: 2, z: 20 },
          { x: 30, y: 2, z: 30 },
          { x: 20, y: 2, z: 30 },
          { x: 20, y: 5, z: 20 },
          { x: 30, y: 5 + rise, z: 20 },
          { x: 30, y: 5 + rise, z: 30 },
          { x: 20, y: 5, z: 30 },
        ],
        faces: [
          [3, 2, 1, 0],
          [4, 5, 6, 7],
          [0, 1, 5, 4],
          [1, 2, 6, 5],
          [2, 3, 7, 6],
          [3, 0, 4, 7],
        ],
      },
    });
    const start = { x: 22.5, y: 5 + rise * 0.25, z: 22.5 },
      end = { x: 27.5, y: 5 + rise * 0.75, z: 27.5 };
    expect(clearFloorSegment(physicalRange(terrain, start), start, end)).toBe(!sloping);
  }
);

test('approved microscopic cubic timing does not amplify heading roundoff into a long movement', () => {
  const stopState = { kind: 'ground', mapId: 'map-main', surfaceId: 'terrain' };
  const plan = createPhysicalMovementPlan({
    allowanceFeet: 1,
    startState: stopState,
    segments: [
      {
        kind: 'cubic',
        from: { x: 17.888897476522736, y: 0, z: 21.82857944622199 },
        control1: { x: 17.88889747661022, y: 0, z: 21.828579446163264 },
        control2: { x: 17.888897476697707, y: 0, z: 21.828579446104538 },
        to: { x: 17.888897476785193, y: 0, z: 21.82857944604581 },
        stopState,
      },
    ],
  });
  const walking = createApprovedWalkingSegment(plan.segments[0], {
    feetPerWorld: 5,
    speed: 1.4285714528998554,
  });
  expect(walking.duration).toBeLessThan(0.01);
  expect(walking.times.length).toBeLessThan(1000);
  const end = sampleWalkingSegment(walking, walking.duration);
  expect(end.world.x).toBe(plan.endpoint.x / 5);
  expect(end.world.z).toBe(plan.endpoint.z / 5);
  expect(end.distanceWorld).toBe(walking.length);
});

test.each([
  ['tiny', 1.25],
  ['medium', 2.5],
  ['large', 5],
])(
  'destinations stop at the other creature footprint without extra padding (%s)',
  (otherSize, separation) => {
    const terrain = navigationGeometry(
      { spatial: { tileWorldSize: 1 }, terrainEngine: { geometry: geometry() } },
      null,
      {
        occupied: [{ xFeet: 25.3, zFeet: 25.7, heightFeet: 0, creatureSize: otherSize }],
      }
    );
    const range = physicalRange(terrain, { x: 7.5, y: 0, z: 25.7 });
    const field = createPhysicalSurfaceReachability(range, { mapId: 'map-main' });
    const touching = { x: 25.3 - separation, y: 0, z: 25.7 };
    expect(field.contains(touching)).toBe(true);
    expect(field.contains({ ...touching, x: touching.x + 0.001 })).toBe(false);
  }
);

test('a physical route goes around the full shifted occupied space without cutting its corners', () => {
  const blocker = { xFeet: 25.3, zFeet: 25.7, heightFeet: 0, creatureSize: 'large' };
  const terrain = navigationGeometry(
    { spatial: { tileWorldSize: 1 }, terrainEngine: { geometry: geometry() } },
    null,
    { occupied: [blocker] }
  );
  const plan = planPhysicalSurfaceMovement({
    geometry: terrain,
    start: { x: 7.5, y: 0, z: 25.7 },
    goal: { x: 47.5, y: 0, z: 25.7 },
    allowanceFeet: 60,
    mapId: 'map-main',
    incomingDirection: { x: 1, z: 0 },
  });
  expect(plan.status).toBe('complete');
  expect(plan.costFeet).toBeGreaterThan(40);
  for (let distance = 0; distance <= plan.distanceFeet; distance += 0.1) {
    const point = samplePhysicalMovement(plan, distance).world;
    expect(
      Math.max(Math.abs(point.x - blocker.xFeet), Math.abs(point.z - blocker.zFeet))
    ).toBeGreaterThanOrEqual(5 - 1e-6);
  }
  const elevated = navigationGeometry(
    { spatial: { tileWorldSize: 1 }, terrainEngine: { geometry: geometry() } },
    null,
    { occupied: [{ ...blocker, heightFeet: 6 }] }
  );
  expect(
    planPhysicalSurfaceMovement({
      geometry: elevated,
      start: plan.origin,
      goal: plan.endpoint,
      allowanceFeet: 60,
      mapId: 'map-main',
    }).costFeet
  ).toBeCloseTo(40, 8);
});

test('a nearby foreign-map space blocks the board edge without extending its geometry partition', () => {
  const terrain = navigationGeometry(
    { spatial: { tileWorldSize: 1 }, terrainEngine: { geometry: geometry() } },
    null,
    {
      occupied: [{ xFeet: -1, zFeet: 10, heightFeet: 0, creatureSize: 'large' }],
    }
  );
  const field = createPhysicalSurfaceReachability(physicalRange(terrain, { x: 20, y: 0, z: 10 }), {
    mapId: 'map-main',
  });
  expect(field.contains({ x: 4, y: 0, z: 10 })).toBe(true);
  expect(field.contains({ x: 3.999, y: 0, z: 10 })).toBe(false);
  const partition = terrain.getPartition();
  expect(partition.x[0]).toBe(0);
  expect(partition.x.at(-1)).toBe(120);
});

test('pre-existing overlapping spaces can separate incrementally without moving deeper or through each other', () => {
  const start = { x: 24.8, y: 0, z: 25.7 };
  const terrain = navigationGeometry(
    { spatial: { tileWorldSize: 1 }, terrainEngine: { geometry: geometry() } },
    null,
    {
      occupied: [{ xFeet: 25.3, zFeet: 25.7, heightFeet: 0, creatureSize: 'medium' }],
      origin: start,
    }
  );
  const options = {
    geometry: terrain,
    start,
    goal: { x: 7.5, y: 0, z: 25.7 },
    mapId: 'map-main',
  };
  const firstStep = planPhysicalSurfaceMovement({ ...options, allowanceFeet: 1 });
  expect(firstStep.status).toBe('partial');
  expect(firstStep.costFeet).toBeCloseTo(1, 8);
  expect(firstStep.endpoint.x).toBeCloseTo(23.8, 8);
  expect(() =>
    planPhysicalSurfaceMovement({
      ...options,
      goal: { x: 25.05, y: 0, z: 25.7 },
      allowanceFeet: 2,
    })
  ).toThrow(/route/i);
  const separated = planPhysicalSurfaceMovement({ ...options, allowanceFeet: 4.25 });
  expect(separated.status).toBe('partial');
  expect(separated.costFeet).toBeCloseTo(4.25, 7);
  expect(separated.endpoint.x).toBeCloseTo(20.55, 7);
  const around = planPhysicalSurfaceMovement({
    ...options,
    goal: { x: 40, y: 0, z: 25.7 },
    allowanceFeet: 60,
  });
  expect(around.status).toBe('complete');
  expect(around.distanceFeet).toBeGreaterThan(40 - start.x + 1);
  for (let distance = 0.1; distance <= around.distanceFeet; distance += 0.1) {
    const point = samplePhysicalMovement(around, distance).world;
    expect(Math.hypot(point.x - 25.3, point.z - 25.7)).toBeGreaterThanOrEqual(0.5 - 1e-6);
  }
});

test('incremental separation retains support and body clearance on a sloped route', () => {
  const ramp = geometry();
  ramp.addSolid({
    id: 'ramp',
    layerId: 'stairs',
    bounds: { min: { x: 10, y: -0.5, z: 10 }, max: { x: 30, y: 5, z: 15 } },
    shape: {
      kind: 'polyhedron',
      vertices: [
        { x: 10, y: -0.5, z: 10 },
        { x: 30, y: 4.5, z: 10 },
        { x: 30, y: 4.5, z: 15 },
        { x: 10, y: -0.5, z: 15 },
        { x: 10, y: 0, z: 10 },
        { x: 30, y: 5, z: 10 },
        { x: 30, y: 5, z: 15 },
        { x: 10, y: 0, z: 15 },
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
  const start = { x: 17.5, y: 1.875, z: 12.5 };
  const terrain = navigationGeometry(
    { spatial: { tileWorldSize: 1 }, terrainEngine: { geometry: ramp } },
    null,
    {
      origin: start,
      occupied: [{ xFeet: 19, zFeet: 12.5, heightFeet: 2.25, creatureSize: 'medium' }],
    }
  );
  const plan = planPhysicalSurfaceMovement({
    geometry: terrain,
    start,
    goal: { x: 15, y: 1.25, z: 12.5 },
    allowanceFeet: 3,
    mapId: 'map-main',
  });
  expect(plan.status).toBe('complete');
  expect(plan.costFeet).toBeCloseTo(Math.hypot(2.5, 0.625), 8);
  expect(plan.endpoint).toMatchObject({ x: 15, z: 12.5 });
  expect(plan.endpoint.y).toBeCloseTo(1.25, 8);
});

test.each([
  ['ground', 'tiny', 0.3, true],
  ['ground', 'large', 1.9, false],
  ['fly', 'tiny', 0.3, true],
  ['fly', 'large', 1.9, false],
])(
  'the worker %s outline uses a %s body through a %s-foot gap',
  (travelMode, creatureSize, gap, allowed) => {
    const engine = new TerrainEngine(10, 5);
    for (const [minZ, maxZ] of [
      [0, 7.5 - gap / 2],
      [7.5 + gap / 2, 25],
    ])
      engine.addVolume({
        id: `body-gap-${minZ}`,
        bounds: { min: { x: 20, y: 0, z: minZ }, max: { x: 21, y: 25, z: maxZ } },
      });
    const context = createPhysicalAreaContext(
      physicalAreaSnapshot(
        {
          cols: 10,
          rows: 5,
          terrainEngine: engine,
          spatial: { tileWorldSize: 1, elevationUnit: 0.5 },
        },
        { mapId: 'map-main', world: { x: 1.5, y: 0, z: 1.5 } }
      )
    );
    const builder = context.outline({
      start: { x: 7.5, y: travelMode === 'fly' ? 5 : 0, z: 7.5 },
      allowanceFeet: 35,
      prone: false,
      occupied: [],
      incomingDirection: { x: 1, z: 0 },
      travelMode,
      creatureSize,
    });
    let result;
    do {
      result = builder.next();
    } while (!result.done);
    expectClosedOutline(result.value);
    expect(insideOutline(result.value, 32.5, 7.5)).toBe(allowed);
  }
);

test('worker body-size refresh preserves the blocker space rather than inflating it', () => {
  const engine = new TerrainEngine(10, 5);
  const context = createPhysicalAreaContext(
    physicalAreaSnapshot(
      {
        cols: 10,
        rows: 5,
        terrainEngine: engine,
        spatial: { tileWorldSize: 1, elevationUnit: 0.5 },
      },
      { mapId: 'map-main', world: { x: 4.5, y: 0, z: 1.5 } }
    )
  );
  const run = (creatureSize) => {
    const builder = context.outline({
      start: { x: 22.5, y: 0, z: 7.5 },
      allowanceFeet: 10,
      prone: false,
      occupied: [{ xFeet: 27.5, heightFeet: 0, zFeet: 7.5, creatureSize: 'medium' }],
      incomingDirection: { x: 1, z: 0 },
      creatureSize,
    });
    let result;
    do {
      result = builder.next();
    } while (!result.done);
    expectClosedOutline(result.value);
    return result.value;
  };
  run('tiny');
  const outline = run('large');
  expect(insideOutline(outline, 24.75, 7.5)).toBe(true);
  expect(insideOutline(outline, 25.25, 7.5)).toBe(false);
});

test('the worker perimeter excludes continuously positioned occupied spaces', () => {
  const engine = new TerrainEngine(20, 20);
  const context = createPhysicalAreaContext(
    physicalAreaSnapshot(
      {
        cols: 20,
        rows: 20,
        terrainEngine: engine,
        spatial: { tileWorldSize: 1, elevationUnit: 0.5 },
      },
      { mapId: 'map-main', world: { x: 10, y: 0, z: 10 } }
    )
  );
  const builder = context.outline({
    start: { x: 50, y: 0, z: 50 },
    allowanceFeet: 20,
    prone: false,
    occupied: [{ xFeet: 60.3, zFeet: 50.7, heightFeet: 0, creatureSize: 'medium' }],
    incomingDirection: { x: 1, z: 0 },
  });
  let result;
  do {
    result = builder.next();
  } while (!result.done);
  expectClosedOutline(result.value);
  const hole = [];
  for (let index = 0; index < result.value.length; index += 3) {
    const x = result.value[index];
    const z = result.value[index + 2];
    if (x >= 57.78 && x <= 62.82 && z >= 48.18 && z <= 53.22) hole.push({ x, z });
  }
  expect(hole.length).toBeGreaterThan(0);
  const xs = hole.map(({ x }) => x);
  const zs = hole.map(({ z }) => z);
  expect(Math.abs(Math.max(...xs) - Math.min(...xs) - 5)).toBeLessThanOrEqual(0.022);
  expect(Math.abs(Math.max(...zs) - Math.min(...zs) - 5)).toBeLessThanOrEqual(0.022);
  for (const dx of [-2.4, 2.4])
    for (const dz of [-2.4, 2.4])
      expect(insideOutline(result.value, 60.3 + dx, 50.7 + dz)).toBe(false);
  for (const dx of [-2.6, 2.6])
    for (const dz of [-2.6, 2.6])
      expect(insideOutline(result.value, 60.3 + dx, 50.7 + dz)).toBe(true);
});

test.each(['paint', 'spell'])(
  'the worker perimeter pays the same difficult-terrain price as walking (%s)',
  (source) => {
    const engine = new TerrainEngine(20, 20);
    const gm = {
      cols: 20,
      rows: 20,
      terrainEngine: engine,
      spatial: { tileWorldSize: 1, elevationUnit: 0.5 },
    };
    if (source === 'paint')
      engine.geometry.setDifficultTerrain(
        Array.from({ length: 400 }, (_, index) => ({
          gridX: index % 20,
          gridY: Math.floor(index / 20),
        }))
      );
    else
      gm.characterServices = {
        combat: {
          effects: [
            {
              id: 'rough-area',
              difficultTerrain: true,
              area: {
                shape: 'square',
                origin: { x: 10, y: 0, z: 10 },
                direction: { x: 1, y: 0, z: 0 },
                size: 20,
                width: 1,
                height: 1,
              },
            },
          ],
        },
      };
    const context = createPhysicalAreaContext(
      physicalAreaSnapshot(gm, { mapId: 'map-main', world: { x: 10, y: 0, z: 10 } })
    );
    const builder = context.outline({
      start: { x: 50, y: 0, z: 50 },
      allowanceFeet: 10,
      prone: false,
      occupied: [],
      incomingDirection: { x: 1, z: 0 },
    });
    let result;
    do {
      result = builder.next();
    } while (!result.done);
    expectClosedOutline(result.value);
    const xs = result.value.filter((_value, index) => index % 3 === 0);
    expect(Math.max(...xs)).toBeCloseTo(55, 2);
    expect(Math.min(...xs)).toBeCloseTo(45, 2);
  }
);

test('the public worker uses only authorized maps and preserves closed-door collision without a host save method', () => {
  const engine = new TerrainEngine(5, 5);
  const assets = {
    location: { id: 'site', name: 'Public site' },
    maps: [
      {
        id: 'main',
        name: 'Authorized area',
        locationId: 'site',
        originFeet: { x: 0, y: 0, z: 0 },
        quarterTurns: 0,
        base: 'ground',
        grid: { cols: 5, rows: 5, tileWorldSize: 1 },
        terrain: { ...engine.save(), worldElevationUnit: 0.5, placeables: [] },
      },
    ],
    connections: [],
    doorPanels: [
      {
        id: 'closed-door',
        mapIds: ['main'],
        cells: [{ min: { x: 10, y: 0, z: 0 }, max: { x: 11, y: 10, z: 25 } }],
      },
    ],
  };
  const before = JSON.stringify(assets);
  const snapshot = physicalAreaSnapshot(
    {
      cols: 5,
      rows: 5,
      campaignMapId: 'main',
      campaignWorld: new PublicPlayerLocation(assets),
      publicPlayerPresentation: { assets },
      placeableMeshPool: { furnitureTargets: () => [{ render: () => {} }] },
      terrainEngine: engine,
      spatial: { tileWorldSize: 1, elevationUnit: 0.5 },
    },
    { mapId: 'main', world: { x: 0.5, y: 0, z: 0.5 } }
  );
  expect(snapshot.scene).toBeNull();
  expect(snapshot.furniture).toEqual([]);
  expect(JSON.stringify(assets)).toBe(before);
  const context = createPhysicalAreaContext(JSON.parse(JSON.stringify(snapshot)));
  const builder = context.outline({
    start: { x: 2.5, y: 0, z: 2.5 },
    allowanceFeet: 20,
    prone: false,
    occupied: [],
    incomingDirection: null,
  });
  let result;
  do {
    result = builder.next();
  } while (!result.done);
  expect(result.value.length).toBeGreaterThan(18);
  expect(result.value.every(Number.isFinite)).toBe(true);
  expect(insideOutline(result.value, 8, 5)).toBe(true);
  expect(insideOutline(result.value, 12, 5)).toBe(false);
});

test('the worker geometry context recentres and shrinks its area as fractional movement is spent', () => {
  const engine = new TerrainEngine(30, 30);
  const context = createPhysicalAreaContext(
    physicalAreaSnapshot(
      {
        cols: 30,
        rows: 30,
        terrainEngine: engine,
        spatial: { tileWorldSize: 1, elevationUnit: 0.5 },
      },
      { mapId: 'map-main', world: { x: 10, y: 0, z: 10 } }
    )
  );
  for (const spent of [0, 7.25, 16.5, 30]) {
    const start = { x: 50 + spent, y: 0, z: 50 };
    const builder = context.outline({
      start,
      allowanceFeet: 30 - spent,
      prone: false,
      occupied: [],
      incomingDirection: { x: 1, z: 0 },
    });
    let result;
    do {
      result = builder.next();
    } while (!result.done);
    if (spent === 30) {
      expect(result.value).toEqual([]);
      continue;
    }
    expectClosedOutline(result.value);
    const xs = result.value.filter((_value, index) => index % 3 === 0);
    expect(Math.max(...xs)).toBeCloseTo(80, 2);
    expect(Math.min(...xs)).toBeCloseTo(start.x - (30 - spent), 2);
  }
});

test('the player worker respects an authorized door when computing the reachable area', () => {
  const engine = new TerrainEngine(20, 20);
  const location = { id: 'keep', name: 'Keep' };
  const map = {
    id: 'archive',
    name: 'Archive',
    locationId: location.id,
    originFeet: { x: 120, y: 30, z: 240 },
    quarterTurns: 0,
    base: 'ground',
    grid: { cols: 20, rows: 20, tileWorldSize: 1 },
    terrain: { ...engine.save(), worldElevationUnit: 0.5, placeables: [] },
  };
  const panel = {
    id: 'archive-door',
    mapIds: [map.id],
    cells: [{ min: { x: 171, y: 30, z: 280 }, max: { x: 171.3, y: 37, z: 300 } }],
  };
  const start = { x: 47.5, y: 0, z: 50.25 };
  for (const closed of [true, false]) {
    const world = new PublicPlayerLocation({
      location,
      maps: [map],
      connections: [],
      doorPanels: closed ? [panel] : [],
    });
    const snapshot = physicalAreaSnapshot(
      {
        campaignWorld: world,
        campaignMapId: map.id,
        publicPlayerPresentation: true,
        cols: 20,
        rows: 20,
        terrainEngine: engine,
        spatial: { tileWorldSize: 1, elevationUnit: 0.5 },
      },
      { mapId: map.id, world: { x: start.x / 5, y: 0, z: start.z / 5 } }
    );
    const builder = createPhysicalAreaContext(deserialize(serialize(snapshot))).outline({
      start,
      allowanceFeet: 8,
      prone: false,
      occupied: [],
      incomingDirection: { x: 1, z: 0 },
    });
    let result;
    do {
      result = builder.next();
    } while (!result.done);
    expect(insideOutline(result.value, start.x, start.z)).toBe(true);
    expect(insideOutline(result.value, 54, start.z)).toBe(!closed);
  }
});

test('a furnished view sends measured navigation data, not a renderer object, to the worker', () => {
  const floor = { x: 7.5, y: 0, z: 8.5 };
  const bounds = {
    min: { x: 7.36, y: 0, z: 8.33 },
    max: { x: 7.64, y: 0.62, z: 8.67 },
  };
  const snapshot = physicalAreaSnapshot(
    {
      cols: 20,
      rows: 20,
      spatial: { tileWorldSize: 1, elevationUnit: 0.5 },
      terrainEngine: new TerrainEngine(20, 20),
      placeableMeshPool: {
        furnitureTargets: () => [
          { kind: 'sit', floor, heading: Math.PI, bounds, mesh: new Object3D() },
        ],
      },
    },
    { mapId: 'map-main', world: floor }
  );
  const [seat] = deserialize(serialize(snapshot)).furniture;
  expect(seat).toMatchObject({ kind: 'sit', floor, heading: Math.PI, bounds });
  expect(seat).not.toHaveProperty('mesh');
});

test('worker clearance keeps reachable separating stops inside a pre-existing overlap', () => {
  const engine = new TerrainEngine(20, 20);
  const context = createPhysicalAreaContext(
    physicalAreaSnapshot(
      {
        cols: 20,
        rows: 20,
        terrainEngine: engine,
        spatial: { tileWorldSize: 1, elevationUnit: 0.5 },
      },
      { mapId: 'map-main', world: { x: 4.96, y: 0, z: 5.14 } }
    )
  );
  const builder = context.outline({
    start: { x: 24.8, y: 0, z: 25.7 },
    allowanceFeet: 1,
    prone: false,
    occupied: [{ xFeet: 25.3, zFeet: 25.7, heightFeet: 0, creatureSize: 'medium' }],
    incomingDirection: { x: -1, z: 0 },
  });
  let result;
  do {
    result = builder.next();
  } while (!result.done);
  expectClosedOutline(result.value);
  expect(insideOutline(result.value, 24.3, 25.7)).toBe(true);
  expect(insideOutline(result.value, 25.05, 25.7)).toBe(false);
});

describe('complete native indoor perimeters', () => {
  let snapshot;
  beforeAll(() => {
    const scene = sceneState();
    const terrain = new TerrainEngine(25, 25);
    scene.version = 2;
    scene.grid = { cols: 25, rows: 25, tileWorldSize: 1 };
    scene.terrain.heights = terrain.save().heights;
    scene.terrain.geometry = terrain.geometry.save();
    scene.creatures = [];
    const library = { list: () => [] };
    const saved = prepareHearthfoldCityResidencesLayout(scene, { ruleset: '2014', library });
    const layout = saved.interiorLayouts.find((entry) =>
      entry.areas.some((area) => area.areaId === 'tenement-room-1')
    );
    const mapId = layout.areas.find((area) => area.areaId === 'tenement-room-1').mapId;
    const world = CampaignWorld.fromScene(saved, { ruleset: '2014', library });
    world.setWalkingMetric('physical');
    const map = world.getMap(mapId);
    const engine = new TerrainEngine(map.grid.cols, map.grid.rows);
    engine.load(map.terrain);
    engine.configureGeometryScale((map.terrain.worldElevationUnit * 5) / map.grid.tileWorldSize);
    snapshot = physicalAreaSnapshot(
      {
        campaignWorld: world,
        campaignMapId: mapId,
        cols: map.grid.cols,
        rows: map.grid.rows,
        terrainEngine: engine,
        spatial: {
          tileWorldSize: map.grid.tileWorldSize,
          elevationUnit: map.terrain.worldElevationUnit,
        },
      },
      { mapId, world: { x: 4.5, y: 0, z: 0.5 } }
    );
  });

  test.each([0, 1])('fractional indoor pose %s has no missing boundary segments', (spent) => {
    const context = createPhysicalAreaContext(snapshot);
    const builder = context.outline({
      start: { x: 22.5, y: 0, z: 2.5 + spent },
      allowanceFeet: 30 - spent,
      prone: false,
      occupied: [],
      incomingDirection: { x: 0, z: 1 },
      travelMode: 'ground',
    });
    let result;
    do {
      result = builder.next();
    } while (!result.done);
    expect(result.value.length).toBeGreaterThan(0);
    expectClosedOutline(result.value);
  });
});

test.each([
  [false, 30],
  [true, 15],
])(
  'physical reachable-area contours use fractional positions and actual costs (prone=%s)',
  (prone, radius) => {
    const start = { x: 60.3, y: 0, z: 60.7 };
    const range = physicalRange(geometry(), start, 30, prone);
    const outline = outlineFor(range);
    expect(outline.length).toBeGreaterThan(0);
    expectClosedOutline(outline);
    const xs = [];
    const zs = [];
    for (let index = 0; index < outline.length; index += 3) {
      const x = outline[index];
      const z = outline[index + 2];
      const distance = Math.hypot(x - start.x, z - start.z);
      expect(distance).toBeLessThanOrEqual(radius + 1e-6);
      expect(distance).toBeGreaterThan(radius - 0.011);
      xs.push(x);
      zs.push(z);
    }
    expect(Math.max(...xs)).toBeCloseTo(start.x + radius, 2);
    expect(Math.min(...xs)).toBeCloseTo(start.x - radius, 2);
    expect(Math.max(...zs)).toBeCloseTo(start.z + radius, 2);
    expect(Math.min(...zs)).toBeCloseTo(start.z - radius, 2);
    const reachability = createPhysicalSurfaceReachability(range, { mapId: 'map-main' });
    for (const angle of [0, Math.PI / 8, Math.PI / 4, Math.PI / 2, Math.PI]) {
      const goal = {
        x: start.x + Math.cos(angle) * (radius - 1e-5),
        y: 0,
        z: start.z + Math.sin(angle) * (radius - 1e-5),
      };
      expect(reachability.costTo(goal)).toBeLessThanOrEqual(30);
      const plan = planPhysicalSurfaceMovement({
        geometry: range.geometry,
        start,
        goal,
        allowanceFeet: 30,
        prone,
        mapId: 'map-main',
      });
      expect(plan.status).toBe('complete');
    }
  }
);

test('physical reachable-area contours account for circumvention rather than a radial or grid blanket', () => {
  const terrain = geometry(40, 30);
  terrain.addSolid({
    id: 'table',
    bounds: { min: { x: 10, y: 0, z: 10 }, max: { x: 20, y: 5, z: 15 } },
  });
  const start = { x: 7.5, y: 0, z: 12.5 };
  const range = physicalRange(terrain, start);
  const reachability = createPhysicalSurfaceReachability(range, { mapId: 'map-main' });
  const goal = { x: 27.5, y: 0, z: 12.5 };
  const cost = reachability.costTo(goal);
  expect(cost).toBeGreaterThan(20);
  expect(cost).toBeLessThan(30);
  expect(reachability.costTo({ x: 15, y: 0, z: 12.5 })).toBe(Infinity);
  expect(reachability.costTo({ x: 36.5, y: 0, z: 12.5 })).toBe(Infinity);
  const plan = planPhysicalSurfaceMovement({
    geometry: terrain,
    start,
    goal,
    allowanceFeet: 30,
    mapId: 'map-main',
  });
  expect(plan.costFeet).toBeCloseTo(cost, 6);
  const outline = outlineFor(range);
  expect(outline.length).toBeGreaterThan(0);
  expectClosedOutline(outline);
  for (let index = 0; index < outline.length; index += 3) {
    const point = { x: outline[index], y: outline[index + 1], z: outline[index + 2] };
    expect(reachability.costTo(point)).toBeLessThanOrEqual(30 + 1e-6);
  }
  expect(outlineFor(physicalRange(terrain, start, 0))).toEqual([]);
});

test.each([
  [25, 35, 5.5, 25.1],
  [10, 50, 15, 15.1],
])(
  'a narrow elevated platform [%s, %s] closes beyond the final navigation seed',
  (minX, maxX, allowance, insideX) => {
    const terrain = geometry(60, 60);
    terrain.addSolid({
      id: 'narrow-roof',
      layerId: 'floor',
      bounds: { min: { x: minX, y: 0, z: 20 }, max: { x: maxX, y: 10, z: 21 } },
    });
    const outline = outlineFor(physicalRange(terrain, { x: 30, y: 10, z: 20.5 }, allowance));
    expect(outline.length).toBeGreaterThan(0);
    expectClosedOutline(outline);
    expect(insideOutline(outline, insideX, 20.5)).toBe(true);
    expect(insideOutline(outline, insideX - 0.2, 20.5)).toBe(false);
  }
);

test('the physical perimeter retains a small unsupported opening between coarse samples', () => {
  const terrain = geometry(60, 60);
  terrain.carve({
    id: 'small-opening',
    throughTerrain: true,
    bounds: {
      min: { x: 31.2, y: -10, z: 31.2 },
      max: { x: 31.8, y: 1, z: 31.8 },
    },
  });
  const range = physicalRange(terrain, { x: 25.5, y: 0, z: 25.5 }, 20);
  const outline = outlineFor(range);
  expectClosedOutline(outline);
  expect(
    outline.some(
      (value, index) =>
        index % 3 === 0 &&
        value > 30 &&
        value < 33 &&
        outline[index + 2] > 30 &&
        outline[index + 2] < 33
    )
  ).toBe(true);
  const field = createPhysicalSurfaceReachability(range, { mapId: 'map-main' });
  expect(field.contains({ x: 31.5, y: 0, z: 31.5 })).toBe(false);
});

function pavingJoint(gapFeet) {
  const terrain = geometry(15, 15);
  for (const [id, from, to] of [
    ['apron', 0, 5 - gapFeet / 2],
    ['lane', 5 + gapFeet / 2, 15],
  ])
    terrain.addSolid({
      id,
      bounds: { min: { x: from, y: -0.2, z: 0 }, max: { x: to, y: 0.04, z: 15 } },
    });
  return {
    geometry: terrain,
    mapId: 'yard',
    start: { x: 2.5, y: 0.04, z: 7.5 },
    goal: { x: 7.5, y: 0.04, z: 7.5 },
  };
}

test('a clipped walk stops on the actual paving, not the next slab beyond its allowance', () => {
  const route = pavingJoint(0);
  const plan = planPhysicalSurfaceMovement({ ...route, allowanceFeet: 2 });
  expect(plan.status).toBe('partial');
  expect(plan.endpoint.x).toBeCloseTo(4.5);
  expect(plan.costFeet).toBeCloseTo(2, 8);
  expect(plan.stopState).toEqual({ kind: 'ground', mapId: 'yard', surfaceId: 'apron' });
  expect(plan.segments.at(-1).stopState).toEqual(plan.stopState);
  const stop = physicalSurfaceRoute(plan).at(-1);
  expect(stop.surfaceId).toBe(plan.stopState.surfaceId);
  expect(
    route.geometry.findSupport(stop.xFeet, stop.zFeet, {
      surfaceId: stop.surfaceId,
      belowFeet: stop.heightFeet + 1e-6,
      clearanceFeet: 5,
    })
  ).toMatchObject({ heightFeet: plan.endpoint.y });
  const next = planPhysicalSurfaceMovement({ ...route, start: plan.endpoint, allowanceFeet: 3 });
  expect(next.status).toBe('complete');
  expect(next.stopState.surfaceId).toBe('lane');
});

test('a turn clipped before the joint still uses the departure slab in the reverse direction', () => {
  const { start, goal, ...yard } = pavingJoint(0);
  const plan = planPhysicalSurfaceMovement({
    ...yard,
    start: goal,
    goal: start,
    incomingDirection: { x: 0, z: 1 },
    allowanceFeet: 2,
  });
  expect(plan.segments.at(-1).kind).toBe('cubic');
  expect(plan.costFeet).toBeCloseTo(2, 7);
  expect(plan.endpoint.x).toBeGreaterThan(5);
  expect(plan.stopState.surfaceId).toBe('lane');
});

test('adjacent squares cannot form a level walking segment over a gap in the paving', () => {
  expect(() => planPhysicalSurfaceMovement({ ...pavingJoint(2), allowanceFeet: 30 })).toThrow(
    /no clear supported physical route/i
  );
});

test('a cut through one floor blocks both the reachable area and a precise walking destination', () => {
  const terrain = geometry(15, 15);
  terrain.carve({
    id: 'slot',
    throughTerrain: true,
    bounds: { min: { x: 4, y: -10, z: 0 }, max: { x: 6, y: 1, z: 15 } },
  });
  const start = { x: 7.5, y: 0, z: 7.5 };
  const goal = { x: 2.5, y: 0, z: 7.5 };
  const mapId = 'yard';
  const field = createPhysicalSurfaceReachability(physicalRange(terrain, start), { mapId });
  expect(field.contains(goal)).toBe(false);
  expect(() =>
    planPhysicalSurfaceMovement({ geometry: terrain, start, goal, allowanceFeet: 30, mapId })
  ).toThrow(/no clear supported physical route/i);
});

test('the physical planner clips a free-angle destination to the available routed distance', () => {
  const from = { x: 20.9, y: 0, z: 23.3 };
  const goal = { x: 50.9, y: 0, z: 36.41 };
  const plan = planPhysicalSurfaceMovement({
    geometry: geometry(),
    start: from,
    goal,
    allowanceFeet: 30,
    mapId: 'map-main',
  });
  expect(plan.status).toBe('partial');
  expect(plan.requestedDistanceFeet).toBeCloseTo(Math.hypot(30, 13.11), 6);
  expect(plan.costFeet).toBeLessThanOrEqual(30);
  expect(plan.costFeet).toBeGreaterThan(29.999);
  expect(Math.hypot(plan.endpoint.x - from.x, plan.endpoint.z - from.z)).toBeCloseTo(30, 6);
  expect((plan.endpoint.z - from.z) / (plan.endpoint.x - from.x)).toBeCloseTo(13.11 / 30, 8);
  expect(plan.stopState).toEqual({ kind: 'ground', mapId: 'map-main', surfaceId: 'terrain' });
});

test('obstacle routing keeps natural curves and charges their measured length', () => {
  const terrain = geometry(40, 30);
  terrain.addSolid({
    id: 'table',
    bounds: { min: { x: 10, y: 0, z: 10 }, max: { x: 20, y: 5, z: 15 } },
  });
  const plan = planPhysicalSurfaceMovement({
    geometry: terrain,
    start: { x: 7.5, y: 0, z: 12.5 },
    goal: { x: 27.5, y: 0, z: 12.5 },
    allowanceFeet: 100,
    mapId: 'map-main',
  });
  expect(plan.status).toBe('complete');
  expect(plan.segments.some((segment) => segment.kind === 'cubic')).toBe(true);
  expect(plan.distanceFeet).toBeGreaterThan(20);
  expect(plan.costFeet).toBe(plan.distanceFeet);
  let previous = { x: 7.5, y: 0, z: 12.5 };
  for (let distance = 0.1; distance < plan.distanceFeet; distance += 0.1) {
    const next = samplePhysicalMovement(plan, distance).world;
    expect(terrain.isSweptSpaceClear(previous, next, 0.5, 0, 5)).toBe(true);
    previous = next;
  }
  expect(terrain.isSweptSpaceClear(previous, plan.endpoint, 0.5, 0, 5)).toBe(true);
});

test('a stair route can stop on an affordable intermediate tread without waiting for the top', () => {
  const terrain = geometry(40, 10);
  for (let index = 1; index <= 5; index++)
    terrain.addSolid({
      id: `step-${index}`,
      layerId: 'stairs',
      bounds: {
        min: { x: index * 5, y: 0, z: 0 },
        max: { x: (index + 1) * 5, y: index * 0.5, z: 5 },
      },
    });
  const plan = planPhysicalSurfaceMovement({
    geometry: terrain,
    start: { x: 2.5, y: 0, z: 2.5 },
    goal: { x: 27.5, y: 2.5, z: 2.5 },
    allowanceFeet: 12,
    mapId: 'map-main',
  });
  expect(plan.status).toBe('partial');
  expect(plan.endpoint.y).toBeGreaterThan(0);
  expect(plan.endpoint.y).toBeLessThan(2.5);
  const support = terrain.findSupport(plan.endpoint.x, plan.endpoint.z, {
    belowFeet: plan.endpoint.y + 1e-6,
    clearanceFeet: 5,
  });
  expect(support.heightFeet).toBeCloseTo(plan.endpoint.y, 8);
  expect(plan.costFeet).toBeLessThanOrEqual(12);
});

test('prone physical movement applies its rule cost without a new allowance', () => {
  const plan = planPhysicalSurfaceMovement({
    geometry: geometry(),
    start: { x: 20.5, y: 0, z: 20.5 },
    goal: { x: 50.5, y: 0, z: 20.5 },
    allowanceFeet: 30,
    prone: true,
    mapId: 'map-main',
  });
  expect(plan.costFeet).toBe(30);
  expect(plan.distanceFeet).toBe(15);
  expect(plan.endpoint).toEqual({ x: 35.5, y: 0, z: 20.5 });
});

test('unsupported or occupied physical goals cannot bypass movement validation', () => {
  const terrain = geometry(40, 30);
  terrain.carve({
    id: 'hole',
    throughTerrain: true,
    bounds: { min: { x: 20, y: -10, z: 10 }, max: { x: 25, y: 1, z: 15 } },
  });
  const options = {
    geometry: terrain,
    start: { x: 7.5, y: 0, z: 12.5 },
    allowanceFeet: 30,
    mapId: 'map-main',
  };
  expect(() =>
    planPhysicalSurfaceMovement({ ...options, goal: { x: 22.5, y: 0, z: 12.5 } })
  ).toThrow(/supported|surface/i);
  expect(() =>
    planPhysicalSurfaceMovement({
      ...options,
      goal: { x: 32.5, y: 0, z: 12.5 },
      isOccupied: (x, z) => x === 6 && z === 2,
    })
  ).toThrow(/occupied|blocked|route/i);
});

test('a completed shared walking curve retains the exact approved endpoint facing', () => {
  const segment = createWalkingSegment(
    { x: 20, y: 0, z: 20 },
    { x: 30, y: 0, z: 20 },
    {
      geometry: geometry(),
      feetPerWorld: 1,
      speed: 2,
      incomingDirection: { x: 0, z: 1 },
    }
  );
  expect(sampleWalkingSegment(segment, segment.duration).facingAngle).toBe(
    facingAngleFromDirection(1, 0)
  );
});

test('walking playback follows the affordable physical path without choosing a new trajectory', () => {
  const state = { kind: 'ground', mapId: 'map-main', surfaceId: 'terrain' };
  const plan = createPhysicalMovementPlan({
    segments: [
      {
        kind: 'line',
        from: { x: 20.9, y: 0, z: 23.3 },
        to: { x: 50.9, y: 0, z: 53.3 },
        stopState: state,
      },
    ],
    allowanceFeet: 30,
    startState: state,
  });
  const playback = createApprovedWalkingSegment(plan.segments[0], {
    feetPerWorld: 5,
    speed: 2,
  });
  const half = samplePhysicalMovement(plan, plan.distanceFeet / 2).world;
  const sample = sampleWalkingSegment(playback, playback.duration / 2);
  expect(sample.world.x).toBeCloseTo(half.x / 5, 10);
  expect(sample.world.z).toBeCloseTo(half.z / 5, 10);
  expect(sampleWalkingSegment(playback, playback.duration).world).toEqual({
    x: plan.endpoint.x / 5,
    y: plan.endpoint.y / 5,
    z: plan.endpoint.z / 5,
  });
});
