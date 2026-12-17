import { deserialize, serialize } from 'node:v8';
import { Object3D } from 'three';
import { TerrainGeometry } from '../../../../../src/terrain/TerrainGeometry.js';
import PublicPlayerLocation from '../../../../../src/campaigns/PublicPlayerLocation.js';
import {
  planPhysicalSurfaceMovement,
  createPhysicalSurfaceReachability,
  physicalSurfaceRoute,
} from '../../../../../src/entities/creatures/movement/physicalSurfaceMovement.js';
import { createPhysicalMovementArea } from '../../../../../src/entities/creatures/movement/physicalMovementArea.js';
import { buildSurfaceRange } from '../../../../../src/terrain/SurfaceNavigation.js';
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
import { facingAngleFromDirection } from '../../../../../src/entities/creatures/TokenMovement.js';
import {
  createWalkingSegment,
  sampleWalkingSegment,
  createApprovedWalkingSegment,
} from '../../../../../src/entities/creatures/movement/walkingPath.js';

function geometry(widthFeet = 120, depthFeet = 120) {
  return new TerrainGeometry({ widthFeet, depthFeet, getTerrainHeightFeet: () => 0 });
}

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
