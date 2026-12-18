import CampaignWorld from '../../../src/campaigns/CampaignWorld.js';
import { decodeScene, encodeScene } from '../../../src/campaigns/CampaignScene.js';
import { CharacterLibrary } from '../../../src/entities/characters/CharacterLibrary.js';
import { TerrainGeometry } from '../../../src/terrain/TerrainGeometry.js';
import { sceneState } from '../../helpers/sceneState.js';
import { visiblePlayerMapIds } from '../../../src/campaigns/CreatureVisibility.js';
import { nearbyDoors } from '../../../src/campaigns/CampaignDoors.js';
import { playerRenderAssets } from '../../../src/campaigns/PlayerPresentation.js';
import { validatePlayerAssets } from '../../../src/campaigns/PlayerPublicProtocol.js';
import { windowCreatureDimensions } from '../../../src/campaigns/CampaignConnectionGeometry.js';
import { createCellarLadderScene } from '../../helpers/cellarLadderScene.js';
import { logicalPassageLandingOccupied } from '../../../src/campaigns/CampaignLogicalPassageTravel.js';
import { createDifficultTerrainContext } from '../../../src/terrain/DifficultTerrain.js';

function fixture() {
  localStorage.clear();
  const library = new CharacterLibrary({ ruleset: '2014', catalog: [], storage: localStorage });
  const scene = sceneState();
  scene.terrain.heights = scene.terrain.heights.map((row) => row.map(() => 0));
  scene.creatures[0].gridX = 0;
  scene.creatures[0].gridY = 2;
  scene.creatures[0].pose.world = { x: 0.5, y: 0, z: 2.5 };
  const geometry = new TerrainGeometry({
    widthFeet: 25,
    depthFeet: 25,
    getTerrainHeightFeet: () => 0,
  });
  geometry.addSolid({
    id: 'wall',
    bounds: { min: { x: 5, y: 0, z: 5 }, max: { x: 6, y: 10, z: 20 } },
  });
  geometry.carve({
    id: 'doorway',
    bounds: { min: { x: 4.5, y: 0, z: 10 }, max: { x: 6.5, y: 7, z: 15 } },
  });
  scene.version = 2;
  scene.terrain.geometry = geometry.save();
  const context = { ruleset: '2014', library };
  const world = CampaignWorld.fromScene(scene, context);
  world.addMap({
    id: 'inside',
    name: 'Inn interior',
    originFeet: { x: 5, y: 0, z: 5 },
    quarterTurns: 0,
    base: 'floor',
    grid: scene.grid,
    terrain: { ...sceneState().terrain, heights: scene.terrain.heights },
  });
  const door = {
    id: 'inn-door',
    name: 'Inn doorway',
    kind: 'door',
    open: true,
    feature: { mapId: 'map-main', volumeIds: ['doorway'] },
    ends: [
      { mapId: 'map-main', positionFeet: { x: 2.5, y: 0, z: 12.5 } },
      { mapId: 'inside', positionFeet: { x: 2.5, y: 0, z: 7.5 } },
    ],
    pathFeet: [],
  };
  return { world, door, context };
}

function ladderFixture() {
  localStorage.clear();
  const library = new CharacterLibrary({ ruleset: '2014', catalog: [], storage: localStorage });
  const context = { ruleset: '2014', library };
  const world = CampaignWorld.fromScene(createCellarLadderScene(), context);
  const ladder = world.getConnections().find(({ kind }) => kind === 'ladder');
  const start = world.getCreature('token-1').pose.world;
  return { world, ladder, start, context };
}

test('cellar ladder authoring puts the upper landing beyond the ladder, not across the opening', () => {
  const { world, ladder } = ladderFixture();
  const geometry = world.getMapGeometry(ladder.feature.mapId);
  const opening = geometry.getVolume(ladder.feature.volumeIds[0]).bounds;
  const end = ladder.ends[1];
  const map = world.getMap(end.mapId);
  const landing = world.toCampaignPosition(
    end.mapId,
    Object.fromEntries(
      ['x', 'y', 'z'].map((axis) => [axis, (end.positionFeet[axis] * map.grid.tileWorldSize) / 5])
    )
  );
  expect(landing.x).toBeGreaterThan(opening.max.x);
});

test('a saved opposite-side marker cannot send a physical dismount across the hatch', () => {
  const { world, ladder, start, context } = ladderFixture();
  const scene = world.save();
  const saved = scene.connections.find(({ id }) => id === ladder.id);
  saved.ends[1].positionFeet.x = 7.5;
  const reopened = CampaignWorld.fromScene(scene, context);
  const plan = reopened.planConnection(ladder.id, ladder.ends[0].mapId, start, {
    allowanceFeet: 30,
  });
  const endpoint = reopened.toCampaignPosition(plan.targetMapId, plan.targetWorld);
  const opening = reopened
    .getMapGeometry(ladder.feature.mapId)
    .getVolume(ladder.feature.volumeIds[0]).bounds;
  expect(endpoint.x).toBeGreaterThan(opening.max.x);
  const { width, height } = windowCreatureDimensions();
  for (const x of [-width / 2, width / 2])
    for (const z of [-width / 2, width / 2]) {
      const local = reopened.toMapPosition(plan.targetMapId, {
        ...endpoint,
        x: endpoint.x + x,
        z: endpoint.z + z,
      });
      const support = reopened.findLocalSupport(plan.targetMapId, local, { clearanceFeet: height });
      expect(support?.heightWorld).toBeCloseTo(local.y, 7);
    }
  for (const point of plan.routeFeet)
    if (Math.abs(point.y - ladder.pathFeet[0].y) < 1e-6)
      expect(point.x).toBeGreaterThanOrEqual(ladder.pathFeet[0].x);
});

test('a physical cellar ladder saves an affordable grip and continues without replaying the climb', () => {
  const { world, ladder, start, context } = ladderFixture();
  const sourceMapId = ladder.ends[0].mapId;
  const full = world.planConnection(ladder.id, sourceMapId, start);
  const partial = world.planConnection(ladder.id, sourceMapId, start, { allowanceFeet: 3.25 });
  expect(partial).toMatchObject({
    partial: true,
    costFeet: 3.25,
    targetMapId: sourceMapId,
    targetPose: { kind: 'grip', grip: { connectionId: ladder.id, targetEnd: 1 } },
  });
  expect((partial.targetWorld.y - start.y) * 5).toBeCloseTo(3.25, 8);
  const scene = world.save();
  const actor = scene.creatures[0];
  const map = world.getMap(sourceMapId);
  Object.assign(actor, {
    mapId: sourceMapId,
    gridX: Math.floor(partial.targetWorld.x / map.grid.tileWorldSize),
    gridY: Math.floor(partial.targetWorld.z / map.grid.tileWorldSize),
    facingAngle: partial.targetFacingAngle,
    pose: partial.targetPose,
  });
  const reopened = CampaignWorld.fromScene(
    decodeScene(encodeScene(scene, context), context),
    context
  );
  const saved = reopened.getCreature(actor.id);
  expect(saved.pose).toEqual(partial.targetPose);
  const continued = reopened.planConnection(ladder.id, saved.mapId, saved.pose.world, {
    surfaceGrip: saved.pose.grip,
    allowanceFeet: 30,
  });
  expect(continued.partial).toBe(false);
  expect(continued.targetMapId).toBe(ladder.ends[1].mapId);
  expect(continued.costFeet + partial.costFeet).toBeCloseTo(full.costFeet, 8);
  const origin = reopened.toCampaignPosition(saved.mapId, saved.pose.world);
  expect(continued.routeFeet.every((point) => point.y >= origin.y - 1e-8)).toBe(true);
});

test('a physical ladder measures fractional approaches and can return from a saved hold', () => {
  const { world, ladder, start } = ladderFixture();
  const sourceMapId = ladder.ends[0].mapId;
  const approach = { ...start, x: start.x - 0.05 };
  const partial = world.planConnection(ladder.id, sourceMapId, approach, {
    allowanceFeet: 3.25,
  });
  expect(partial.costFeet).toBeCloseTo(3.25, 8);
  expect((partial.targetWorld.y - start.y) * 5).toBeCloseTo(3, 8);
  const down = world.planConnection(ladder.id, sourceMapId, partial.targetWorld, {
    surfaceGrip: partial.targetPose.grip,
    action: 'down',
    allowanceFeet: 30,
  });
  expect(down).toMatchObject({
    partial: false,
    targetMapId: sourceMapId,
    targetPose: { kind: 'ground' },
  });
  expect(down.targetWorld).toEqual(start);
  expect(down.costFeet).toBeCloseTo(3, 8);
});

test('a short physical ladder approach stops on supported ground before attaching', () => {
  const { world, ladder, start } = ladderFixture();
  const from = { ...start, x: start.x - 0.05 };
  const partial = world.planConnection(ladder.id, ladder.ends[0].mapId, from, {
    allowanceFeet: 0.1,
  });
  expect(partial).toMatchObject({
    partial: true,
    targetMapId: ladder.ends[0].mapId,
    targetPose: { kind: 'ground' },
  });
  expect(partial.costFeet).toBeCloseTo(0.1, 8);
  expect(partial.targetWorld.x).toBeCloseTo(from.x + 0.02, 8);
  expect(partial.targetWorld.y).toBe(start.y);
});

test('an exactly funded ladder approach reaches supported ground without attaching', () => {
  const { world, ladder, start } = ladderFixture();
  const from = { ...start, x: start.x - 0.05 };
  const plan = world.planConnection(ladder.id, ladder.ends[0].mapId, from, {
    allowanceFeet: 0.25,
  });
  expect(plan.partial).toBe(true);
  expect(plan.costFeet).toBeCloseTo(0.25, 8);
  expect(plan.targetWorld).toEqual(start);
  expect(plan.targetPose.kind).toBe('ground');
});

test('rough ground prices and clips the ladder approach without extending its penalty up the rails', () => {
  const { world, ladder, start } = ladderFixture();
  const mapId = ladder.ends[0].mapId;
  const map = world.getMap(mapId);
  const from = { ...start, x: start.x - 0.05 };
  const movementTerrain = createDifficultTerrainContext({
    widthFeet: map.grid.cols * 5,
    depthFeet: map.grid.rows * 5,
    cells: [
      {
        gridX: Math.floor(from.x / map.grid.tileWorldSize),
        gridY: Math.floor(from.z / map.grid.tileWorldSize),
      },
    ],
  });
  const approach = world.planConnection(ladder.id, mapId, from, {
    allowanceFeet: 0.375,
    movementTerrain,
  });
  expect(approach.costFeet).toBeCloseTo(0.375, 8);
  expect(approach.targetPose.kind).toBe('ground');
  expect(approach.targetWorld.x).toBeCloseTo(from.x + 0.0375, 8);
  const climb = world.planConnection(ladder.id, mapId, from, {
    allowanceFeet: 3.25,
    movementTerrain,
  });
  expect(climb.costFeet).toBeCloseTo(3.25, 8);
  expect(climb.targetPose.kind).toBe('grip');
  expect((climb.targetWorld.y - start.y) * 5).toBeCloseTo(2.75, 8);
});

test('an exactly funded downward ladder mount stops at its valid grip without requiring more travel', () => {
  const { world, ladder, start } = ladderFixture();
  const up = world.planConnection(ladder.id, ladder.ends[0].mapId, start);
  const down = world.planConnection(ladder.id, up.targetMapId, up.targetWorld);
  const firstClimb = down.ladderModes.indexOf('climb');
  expect(firstClimb).toBeGreaterThan(0);
  const prefix = down.routeFeet.slice(0, firstClimb + 1);
  const allowanceFeet = prefix
    .slice(1)
    .reduce(
      (cost, point, index) =>
        cost +
        Math.hypot(point.x - prefix[index].x, point.y - prefix[index].y, point.z - prefix[index].z),
      0
    );
  const plan = world.planConnection(ladder.id, up.targetMapId, up.targetWorld, {
    action: 'down',
    allowanceFeet,
  });
  expect(plan.partial).toBe(true);
  expect(plan.costFeet).toBeCloseTo(allowanceFeet, 8);
  const endpoint = world.toCampaignPosition(plan.targetMapId, plan.targetWorld);
  expect(
    Math.hypot(
      endpoint.x - prefix.at(-1).x,
      endpoint.y - prefix.at(-1).y,
      endpoint.z - prefix.at(-1).z
    )
  ).toBeLessThan(1e-8);
  expect(plan.targetPose.kind).toBe('grip');
  expect(world.isSurfaceGripValid(plan.targetMapId, plan.targetWorld, plan.targetPose.grip)).toBe(
    true
  );
});

test('a short descending allowance stops on supported ground before the ladder opening', () => {
  const { world, ladder } = ladderFixture();
  const sourceMapId = ladder.ends[1].mapId;
  const map = world.getMap(sourceMapId);
  const start = Object.fromEntries(
    ['x', 'y', 'z'].map((axis) => [
      axis,
      (ladder.ends[1].positionFeet[axis] * map.grid.tileWorldSize) / 5,
    ])
  );
  const before = world.save();
  const approach = world.planConnection(ladder.id, sourceMapId, start, { allowanceFeet: 3.25 });
  expect(approach.partial).toBe(true);
  expect(approach.targetPose.kind).toBe('ground');
  expect(approach.costFeet).toBeLessThanOrEqual(3.25);
  expect(world.findLocalSupport(sourceMapId, approach.targetWorld).heightWorld).toBeCloseTo(
    approach.targetWorld.y,
    8
  );
  expect(world.save()).toEqual(before);
});

test('normal movement prices the whole physical ladder including its supported upper mount', () => {
  const { world, ladder, start } = ladderFixture();
  const plan = world.planConnection(ladder.id, ladder.ends[0].mapId, start);
  const distanceFeet = plan.routeFeet
    .slice(1)
    .reduce(
      (total, point, index) =>
        total +
        Math.hypot(
          point.x - plan.routeFeet[index].x,
          point.y - plan.routeFeet[index].y,
          point.z - plan.routeFeet[index].z
        ),
      0
    );
  expect(plan.costFeet).toBeCloseTo(distanceFeet, 8);
});

test('cellar descent does not treat an exterior excavation pose as the upper entrance', () => {
  const { world, ladder } = ladderFixture();
  const mapId = ladder.ends[1].mapId;
  const position = world.toMapPosition(mapId, {
    ...ladder.pathFeet[0],
    y: world.toCampaignPosition(ladder.ends[0].mapId, world.getCreature('token-1').pose.world).y,
  });
  expect(() => world.planConnection(ladder.id, mapId, position, { allowanceFeet: 30 })).toThrow(
    /supported upper landing/i
  );
});

test('cellar descent never labels unsupported shaft travel as walking', () => {
  const { world, ladder } = ladderFixture();
  const mapId = ladder.ends[1].mapId;
  const map = world.getMap(mapId);
  const start = Object.fromEntries(
    ['x', 'y', 'z'].map((axis) => [
      axis,
      (ladder.ends[1].positionFeet[axis] * map.grid.tileWorldSize) / 5,
    ])
  );
  const plan = world.planConnection(ladder.id, mapId, start, { allowanceFeet: 30 });
  const unsupported = [];
  for (let index = 1; index < plan.routeFeet.length; index++) {
    if (plan.climbSegments[index - 1]) continue;
    const from = plan.routeFeet[index - 1];
    const to = plan.routeFeet[index];
    for (let sample = 0; sample <= 10; sample++) {
      const point = Object.fromEntries(
        ['x', 'y', 'z'].map((axis) => [axis, from[axis] + ((to[axis] - from[axis]) * sample) / 10])
      );
      const local = world.toMapPosition(mapId, point);
      const support = world.findLocalSupport(mapId, local, { clearanceFeet: 5 });
      if (!support || Math.abs(support.heightWorld - local.y) > 1e-5) unsupported.push(point);
    }
  }
  expect(unsupported).toEqual([]);
});

test('cellar descent owns a partial below-floor hold in the lower room, not the surface view', () => {
  const { world, ladder } = ladderFixture();
  const mapId = ladder.ends[1].mapId;
  const map = world.getMap(mapId);
  const start = Object.fromEntries(
    ['x', 'y', 'z'].map((axis) => [
      axis,
      (ladder.ends[1].positionFeet[axis] * map.grid.tileWorldSize) / 5,
    ])
  );
  const full = world.planConnection(ladder.id, mapId, start);
  const plan = world.planConnection(ladder.id, mapId, start, {
    allowanceFeet: full.costFeet - 2,
  });
  expect(plan.partial).toBe(true);
  expect(plan.targetPose.kind).toBe('grip');
  expect(plan.targetMapId).toBe(ladder.ends[0].mapId);
  expect(world.isSurfaceGripValid(plan.targetMapId, plan.targetWorld, plan.targetPose.grip)).toBe(
    true
  );
});

test('cellar descent through the hatch resolves the actual interior floor rather than its excavation proxy', () => {
  const { world, ladder } = ladderFixture();
  const top = ladder.pathFeet[0];
  const landing = world.findSupportBelow(
    { ...top, y: top.y + 1 },
    {
      mapId: ladder.ends[1].mapId,
    }
  );
  expect(landing.mapId).toBe(ladder.ends[0].mapId);
});

test('an unfinished ladder climb stops at real rails until the complete upper landing is affordable', () => {
  const { world, ladder, start } = ladderFixture();
  const mapId = ladder.ends[0].mapId;
  const full = world.planConnection(ladder.id, mapId, start);
  const allowanceFeet = full.costFeet - 2;
  const partial = world.planConnection(ladder.id, mapId, start, { allowanceFeet });
  expect(partial.partial).toBe(true);
  expect(partial.costFeet).toBeLessThan(allowanceFeet);
  expect(world.isSurfaceGripValid(mapId, partial.targetWorld, partial.targetPose.grip)).toBe(true);
  expect(() =>
    world.planConnection(ladder.id, mapId, partial.targetWorld, {
      surfaceGrip: partial.targetPose.grip,
      allowanceFeet: 1,
    })
  ).toThrow(/affordable.*(grip|hold)|movement.*(grip|hold)/i);
  const landed = world.planConnection(ladder.id, mapId, partial.targetWorld, {
    surfaceGrip: partial.targetPose.grip,
    allowanceFeet: full.costFeet - partial.costFeet,
  });
  expect(landed.partial).toBe(false);
  expect(landed.targetPose.kind).toBe('ground');
  expect(landed.costFeet + partial.costFeet).toBeCloseTo(full.costFeet, 8);
});

test.each(['missing', 'disabled'])(
  'a saved ladder hold rejects a %s connection even if solid rails remain',
  (change) => {
    const { world, ladder, start, context } = ladderFixture();
    const partial = world.planConnection(ladder.id, ladder.ends[0].mapId, start, {
      allowanceFeet: 3.25,
    });
    const scene = world.save();
    const actor = scene.creatures[0];
    actor.pose = JSON.parse(JSON.stringify(partial.targetPose));
    if (change === 'missing') actor.pose.grip.connectionId = 'removed-ladder';
    else scene.connections.find(({ id }) => id === ladder.id).enabled = false;
    expect(() => encodeScene(scene, context)).toThrow(/grip|attachment/i);
  }
);

test('grid ladders retain normal movement rounding and changing profile cannot abandon a hold', () => {
  const { world, ladder, start, context } = ladderFixture();
  const legacyScene = world.save();
  delete legacyScene.movementRules;
  const legacy = CampaignWorld.fromScene(legacyScene, context);
  const plan = legacy.planConnection(ladder.id, ladder.ends[0].mapId, {
    ...start,
    x: start.x - 0.05,
  });
  const distanceFeet = plan.routeFeet
    .slice(1)
    .reduce(
      (total, point, index) =>
        total +
        Math.hypot(
          point.x - plan.routeFeet[index].x,
          point.y - plan.routeFeet[index].y,
          point.z - plan.routeFeet[index].z
        ),
      0
    );
  expect(plan.costFeet).toBe(Math.ceil(distanceFeet / 5 - 1e-7) * 5);
  const partial = world.planConnection(ladder.id, ladder.ends[0].mapId, start, {
    allowanceFeet: 3.25,
  });
  const held = world.save();
  held.creatures[0].pose = partial.targetPose;
  world.acceptCheckpoint(held);
  expect(() => world.setWalkingMetric('grid')).toThrow(/finish.*ladder hold/i);
  expect(world.getMovementRules().walking).toBe('physical');
});

test('doors default to closed and block both sight and physical travel', () => {
  const { world, door } = fixture();
  delete door.open;
  world.addConnection(door);
  expect(world.hasLineOfSight({ x: 2.5, y: 0, z: 12.5 }, { x: 7.5, y: 0, z: 12.5 })).toBe(false);
  expect(() => world.planConnection('inn-door', 'map-main', { x: 0.5, y: 0, z: 2.5 })).toThrow(
    /closed/i
  );
});

test('opening, closing and locking a door updates physical sight and survives reopening', () => {
  const { world, door, context } = fixture();
  world.addConnection({ ...door, open: false });
  const sight = () => world.hasLineOfSight({ x: 2.5, y: 0, z: 12.5 }, { x: 7.5, y: 0, z: 12.5 });
  world.setDoorState(door.id, { open: true });
  expect(sight()).toBe(true);
  expect(world.planConnection(door.id, 'map-main', { x: 0.5, y: 0, z: 2.5 }).costFeet).toBe(5);
  world.setDoorState(door.id, { open: false, locked: true });
  expect(sight()).toBe(false);
  expect(() => world.setDoorState(door.id, { open: true })).toThrow(/locked/i);
  const reopened = CampaignWorld.fromScene(
    decodeScene(encodeScene(world.save(), context), context),
    context
  );
  expect(reopened.getConnections()[0]).toMatchObject({ open: false, locked: true });
  reopened.setDoorState(door.id, { locked: false });
  reopened.setDoorState(door.id, { open: true });
  expect(reopened.getConnections()[0]).toMatchObject({ open: true, locked: false });
});

test.each([undefined, true])(
  'a same-map door crosses from either side and preserves walkThrough=%s in saved and public state',
  (walkThrough) => {
    const { world, door, context } = fixture();
    const localDoor = {
      ...door,
      open: false,
      ...(walkThrough === undefined ? {} : { walkThrough }),
      ends: [
        { mapId: 'map-main', positionFeet: { x: 2.5, y: 0, z: 12.5 } },
        { mapId: 'map-main', positionFeet: { x: 7.5, y: 0, z: 12.5 } },
      ],
    };
    world.addConnection(localDoor);
    const left = { x: 0.5, y: 0, z: 2.5 };
    const right = { x: 1.5, y: 0, z: 2.5 };
    expect(world.hasLineOfSight({ x: 2.5, y: 0, z: 12.5 }, { x: 7.5, y: 0, z: 12.5 })).toBe(false);
    expect(() => world.planConnection(localDoor.id, 'map-main', left)).toThrow(/closed/i);
    world.setDoorState(localDoor.id, { open: true });
    expect(world.hasLineOfSight({ x: 2.5, y: 0, z: 12.5 }, { x: 7.5, y: 0, z: 12.5 })).toBe(true);
    expect(world.planConnection(localDoor.id, 'map-main', left)).toMatchObject({
      targetMapId: 'map-main',
      targetWorld: right,
    });
    expect(world.planConnection(localDoor.id, 'map-main', right)).toMatchObject({
      targetMapId: 'map-main',
      targetWorld: left,
    });
    const assets = playerRenderAssets(world, 'map-main', {
      visibleMapIds: new Set(['map-main']),
    });
    expect(assets.doorPanels[0].mapIds).toEqual(['map-main']);
    expect(assets.connections.find(({ id }) => id === localDoor.id).walkThrough).toBe(walkThrough);
    expect(() => validatePlayerAssets(assets)).not.toThrow();
    const reopened = CampaignWorld.fromScene(
      decodeScene(encodeScene(world.save(), context), context),
      context
    );
    expect(reopened.getConnections('map-main')[0]).toMatchObject({
      open: true,
      ends: localDoor.ends,
    });
    expect(reopened.getConnections('map-main')[0].walkThrough).toBe(walkThrough);
  }
);

test('a same-map door must straddle one real doorway without teleporting', () => {
  const { world, door } = fixture();
  const localDoor = {
    ...door,
    ends: [
      { mapId: 'map-main', positionFeet: { x: 2.5, y: 0, z: 12.5 } },
      { mapId: 'map-main', positionFeet: { x: 4, y: 0, z: 12.5 } },
    ],
  };
  expect(() => world.addConnection(localDoor)).toThrow(/invalid physical map connections/i);
  localDoor.ends[1].positionFeet.x = 7.5;
  localDoor.pathFeet = [{ x: 20, y: 0, z: 20 }];
  expect(() => world.addConnection(localDoor)).toThrow(/invalid physical map connections/i);
});

test('terrain surface sight targets the surface itself rather than imaginary creature heights', () => {
  const { world, door } = fixture();
  world.addConnection(door);
  const floorBehindWall = { x: 7.5, y: 0, z: 17.5 };
  expect(world.hasSurfaceLineOfSight({ x: 2.5, y: 0, z: 12.5 }, floorBehindWall)).toBe(false);
  expect(world.hasSurfaceLineOfSight({ x: 2.5, y: 0, z: 12.5 }, { x: 7.5, y: 0, z: 12.5 })).toBe(
    true
  );
});

test('unentered rooms are hidden until an open doorway provides sight, and closing hides them again', () => {
  const { world, door } = fixture();
  world.addConnection({ ...door, open: false });
  const observer = { mapId: 'map-main', world: { x: 0.5, y: 0, z: 2.5 } };
  expect(visiblePlayerMapIds(world, observer).has('inside')).toBe(false);
  world.setDoorState(door.id, { open: true });
  expect(visiblePlayerMapIds(world, observer).has('inside')).toBe(true);
  world.setDoorState(door.id, { open: false });
  expect(visiblePlayerMapIds(world, observer).has('inside')).toBe(false);
  expect(
    visiblePlayerMapIds(world, { mapId: 'inside', world: { x: 0.5, y: 0, z: 1.5 } }).has('inside')
  ).toBe(true);
});

test('door interaction requires an unobstructed reach of at most five physical feet', () => {
  const { world, door } = fixture();
  world.addConnection({ ...door, open: false });
  const observer = (x, z = 2.5) => ({ mapId: 'map-main', world: { x, y: 0, z } });
  expect(nearbyDoors(world, observer(0.1)).map(({ id }) => id)).toEqual([door.id]);
  expect(nearbyDoors(world, observer(0.07))).toEqual([]);
  expect(nearbyDoors(world, observer(0.5, 3.5))).toEqual([]);
});

test('a saved doorway plans five feet of real travel in both directions without moving a creature', () => {
  const { world, door, context } = fixture();
  const before = world.getCreature('token-1');
  world.addConnection(door);
  const outward = world.planConnection('inn-door', 'map-main', before.pose.world);
  expect(outward.targetMapId).toBe('inside');
  expect(outward.targetWorld).toEqual({ x: 0.5, y: 0, z: 1.5 });
  expect(outward.costFeet).toBe(5);
  const inward = world.planConnection('inn-door', 'inside', outward.targetWorld);
  expect(inward.targetMapId).toBe('map-main');
  expect(inward.targetWorld).toEqual(before.pose.world);
  expect(inward.costFeet).toBe(5);
  expect(world.getCreature('token-1')).toEqual(before);
  const reopened = CampaignWorld.fromScene(
    decodeScene(encodeScene(world.save(), context), context),
    context
  );
  expect(reopened.getConnections('inside')).toEqual([door]);
});

test('entering a rotated room turns with travel and exiting looks back along the outdoor bearing', () => {
  const { world, door, context } = fixture();
  const scene = world.save();
  Object.assign(
    scene.maps.find(({ id }) => id === 'inside'),
    {
      originFeet: { x: 30, y: 0, z: 5 },
      quarterTurns: 1,
    }
  );
  door.ends[1].positionFeet = { x: 7.5, y: 0, z: 22.5 };
  const rotated = CampaignWorld.fromScene(scene, context);
  rotated.addConnection(door);
  const outward = rotated.planConnection(door.id, 'map-main', { x: 0.5, y: 0, z: 2.5 });
  expect(outward.targetWorld).toEqual({ x: 1.5, y: 0, z: 4.5 });
  expect(outward.targetFacingAngle).toBeCloseTo(Math.PI / 2);
  expect(outward.doorwayTurn).toBeCloseTo(-Math.PI / 2);
  const returning = rotated.planConnection(door.id, 'inside', outward.targetWorld);
  expect(Math.cos(returning.targetFacingAngle)).toBeCloseTo(-1);
  expect(returning.doorwayTurn).toBeUndefined();
  expect(Math.cos(returning.doorwayYaw)).toBeCloseTo(-1);
});

test('a doorway cannot bridge unsupported space between its supported endpoints', () => {
  const { world, door } = fixture();
  world.addConnection(door);
  const scene = world.save();
  scene.maps[0].terrain.geometry.volumes.push({
    id: 'floor-gap',
    layerId: 'ground',
    operation: 'subtract',
    bounds: { min: { x: 4, y: -1, z: 10 }, max: { x: 6, y: 1, z: 15 } },
  });

  world.acceptCheckpoint(scene);
  expect(() => world.planConnection('inn-door', 'map-main', { x: 0.5, y: 0, z: 2.5 })).toThrow(
    /unsupported/i
  );
});

test.each([
  [0, true],
  [2, false],
])(
  'a destination creature at map-local height %s blocks only the same physical floor',
  (y, blocked) => {
    const { world, door } = fixture();
    world.addConnection(door);
    const plan = () =>
      world.planConnection(
        'inn-door',
        'map-main',
        { x: 0.5, y: 0, z: 2.5 },
        {
          occupants: [{ mapId: 'inside', world: { x: 0.5, y, z: 1.5 } }],
        }
      );
    if (blocked) expect(plan).toThrow(/another creature/i);
    else expect(plan().costFeet).toBe(5);
  }
);

test.each([
  ['large', 4, true],
  ['large', 5, false],
  ['tiny', 2, false],
  ['medium', 2.5, false],
])(
  'doorway travel respects a %s creature footprint at a %s-foot offset',
  (size, offset, blocked) => {
    const { world, door } = fixture();
    world.addConnection(door);
    const plan = () =>
      world.planConnection(
        door.id,
        'map-main',
        { x: 0.5, y: 0, z: 2.5 },
        {
          occupants: [
            {
              mapId: 'inside',
              world: { x: 0.5, y: 0, z: 1.5 + offset / 5 },
              creatureSize: size,
            },
          ],
        }
      );
    if (blocked) expect(plan).toThrow(/another creature/i);
    else expect(plan().costFeet).toBe(5);
  }
);

test.each([
  ['large', 4, true],
  ['tiny', 2, false],
])(
  'logical landings respect a %s creature footprint at a %s-foot offset',
  (size, offset, blocked) => {
    const { world } = fixture();
    const landing = { x: 0.5, y: 0, z: 1.5 };
    expect(
      logicalPassageLandingOccupied(
        world,
        { mapId: 'inside', positionFeet: world.toCampaignPosition('inside', landing) },
        [
          {
            mapId: 'inside',
            world: { ...landing, z: landing.z + offset / 5 },
            creatureSize: size,
          },
        ]
      )
    ).toBe(blocked);
  }
);

test('flight through a doorway preserves physical altitude and plans an airborne destination', () => {
  const { world, door } = fixture();
  world.addConnection(door);
  const plan = world.planConnection(
    'inn-door',
    'map-main',
    { x: 0.5, y: 0.4, z: 2.5 },
    {
      travelMode: 'fly',
    }
  );
  expect(plan.targetMapId).toBe('inside');
  expect(plan.targetWorld).toEqual({ x: 0.5, y: 0.4, z: 1.5 });
  expect(plan.targetPose).toEqual({ kind: 'flight', world: plan.targetWorld });
  expect(plan.costFeet).toBe(5);
  expect(plan.travelMode).toBe('fly');
});

test('a connection cannot refer to a missing opening or staircase geometry feature', () => {
  const { world, door } = fixture();
  expect(() =>
    world.addConnection({
      ...door,
      feature: { mapId: 'map-main', volumeIds: ['missing-opening'] },
    })
  ).toThrow(/connections/i);
});
