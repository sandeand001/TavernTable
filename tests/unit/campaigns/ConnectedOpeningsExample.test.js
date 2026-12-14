import CampaignWorld from '../../../src/campaigns/CampaignWorld.js';
import { CharacterLibrary } from '../../../src/entities/characters/CharacterLibrary.js';
import { createOpeningsTravelScene } from '../../../src/campaigns/examples/ConnectedOpeningsExample.js';
import { connectionFlightEntry } from '../../../src/campaigns/CampaignConnections.js';
import {
  executePlayerCommand,
  playerGameplayState,
} from '../../../src/campaigns/ServerGameplay.js';

function fixtureWithLibrary() {
  localStorage.clear();
  const library = new CharacterLibrary({ ruleset: '2014', catalog: [], storage: localStorage });
  const characters = ['Sky Scout', 'Window Climber', 'Ground Observer'].map((name) =>
    library.get(library.create(name))
  );
  return {
    library,
    world: CampaignWorld.fromScene(createOpeningsTravelScene({ ruleset: '2014', characters }), {
      ruleset: '2014',
      library,
    }),
  };
}

function fixture() {
  return fixtureWithLibrary().world;
}

test('a climbable opening must reference one actual carved aperture rather than unrelated solids', () => {
  const world = fixture();
  const saved = world.save();
  saved.connections
    .find((connection) => connection.id === 'high-window')
    .feature.volumeIds.push('roof');
  expect(() => world.acceptCheckpoint(saved)).toThrow(/connections/i);
});

test('a normal top-floor window crossing costs five feet in either direction without charging the mantle arc', () => {
  const world = fixture();
  const outward = world.planConnection('high-window', 'high-floor', { x: 0.5, y: 0, z: 2.5 });
  expect(outward.costFeet).toBe(5);
  const inward = world.planConnection('high-window', 'map-main', outward.targetWorld, {
    openingHold: 'high-window',
  });
  expect(inward.costFeet).toBe(5);
  expect(outward.openingCrossing.direction).toBe('out');
  expect(inward.openingCrossing.direction).toBe('in');
});

test("window traversal preserves a Small blocker's five-foot space independently of its body size", () => {
  const world = fixture();
  const start = { x: 0.5, y: 0, z: 2.5 };
  const outward = world.planConnection('high-window', 'high-floor', start, {
    creatureSize: 'small',
  });
  const position = world.toCampaignPosition(outward.targetMapId, outward.targetWorld);
  expect(() =>
    world.planConnection('high-window', 'high-floor', start, {
      creatureSize: 'small',
      occupants: [
        {
          mapId: outward.targetMapId,
          world: world.toMapPosition(outward.targetMapId, { ...position, z: position.z + 2 }),
          creatureSize: 'small',
          flightActive: true,
        },
      ],
    })
  ).toThrow(/blocked/i);
});

test('a short creature pays for climbing up to a higher window before exiting', () => {
  const { world, library } = fixtureWithLibrary();
  const scene = world.save();
  const opening = scene.maps[0].terrain.geometry.volumes.find(({ id }) => id === 'high-window');
  opening.bounds.min.y = 24;
  opening.bounds.max.y = 26.8;
  const raised = CampaignWorld.fromScene(scene, { ruleset: '2014', library });
  const plan = raised.planConnection(
    'high-window',
    'high-floor',
    { x: 0.5, y: 0, z: 2.5 },
    {
      creatureSize: 'small',
    }
  );
  expect(plan.targetMapId).toBe('map-main');
  expect(plan.costFeet).toBe(10);
  expect(plan.routeFeet.some(({ y }) => y > 20 && y < opening.bounds.min.y)).toBe(true);
});

test('a hold at the sill need not move to the window centre before entering', () => {
  const world = fixture();
  const plan = world.planConnection(
    'high-window',
    'map-main',
    { x: 10.8, y: 3.4, z: 5.9 },
    {
      openingHold: 'high-window',
    }
  );
  expect(plan.targetMapId).toBe('high-floor');
  expect(plan.costFeet).toBe(5);
});

test('climbing the last foot to the sill is charged separately from the five-foot crossing', () => {
  const world = fixture();
  const plan = world.planConnection(
    'high-window',
    'map-main',
    { x: 10.8, y: 3.2, z: 6.5 },
    {
      openingHold: 'high-window',
      allowanceFeet: 10,
    }
  );
  expect(plan.targetMapId).toBe('high-floor');
  expect(plan.costFeet).toBe(10);
});

test('an unsupported bare wall opening uses the same safe exterior hold as a window', () => {
  const world = fixture();
  const plan = world.planConnection('high-wall-opening', 'high-floor', { x: 7.5, y: 0, z: 5.5 });
  expect(plan.targetMapId).toBe('map-main');
  expect(plan.targetPose.kind).toBe('ledge');
  expect(plan.targetWorld.x).toBeCloseTo(19.2);
  expect(plan.targetWorld.y).toBe(3);
  expect(plan.costFeet).toBe(5);
});

test('flight into the balcony doorway clears the real platform instead of landing under the lintel', () => {
  const world = fixture();
  const connection = world.getConnections().find((entry) => entry.id === 'balcony-door');
  const entry = connectionFlightEntry(world, connection, 'map-main', { x: 8.5, y: 1, z: 10.5 });
  expect(entry.y).toBeCloseTo(2.4);
  const plan = world.planConnection('balcony-door', 'map-main', entry, { travelMode: 'fly' });
  expect(plan.targetMapId).toBe('upper-floor');
  expect(plan.targetWorld.y).toBeCloseTo(0.4);
  expect(plan.targetPose.kind).toBe('flight');
});

test('a high exterior climb can make paid progress into safe holds across multiple turns', () => {
  const world = fixture();
  const first = world.planConnection(
    'high-window',
    'map-main',
    { x: 10.5, y: 0, z: 5.4 },
    {
      allowanceFeet: 30,
    }
  );
  expect(first.targetPose.kind).toBe('ledge');
  expect(first.targetWorld.y).toBeCloseTo(2.85);
  expect(first.costFeet).toBe(30);
  expect(first.actionLabel).toBe('Climb toward window');
  const second = world.planConnection('high-window', 'map-main', first.targetWorld, {
    openingHold: 'high-window',
    allowanceFeet: 20,
  });
  expect(second.targetPose.kind).toBe('ledge');
  expect(second.targetWorld.y).toBeCloseTo(3.4);
  expect(second.targetWorld.z).toBe(6.5);
  expect(second.costFeet).toBe(20);
  const third = world.planConnection('high-window', 'map-main', second.targetWorld, {
    openingHold: 'high-window',
    allowanceFeet: 30,
  });
  expect(third.targetMapId).toBe('high-floor');
  expect(third.targetPose.kind).toBe('ground');
  expect(third.costFeet).toBe(5);
});

test('a ground-level window can be climbed into and back out onto supported ground', () => {
  const world = fixture();
  const inward = world.planConnection(
    'ground-window',
    'map-main',
    { x: 10.5, y: 0, z: 6.5 },
    {
      allowanceFeet: 30,
    }
  );
  expect(inward.targetMapId).toBe('ground-floor');
  expect(inward.targetPose.kind).toBe('ground');
  expect(inward.costFeet).toBe(5);
  const outward = world.planConnection('ground-window', 'ground-floor', inward.targetWorld);
  expect(outward.targetMapId).toBe('map-main');
  expect(outward.targetPose.kind).toBe('ground');
  expect(outward.costFeet).toBe(5);
});

test('a normal window admits Medium creatures but not Large creatures', () => {
  const world = fixture();
  const position = { x: 10.5, y: 0, z: 6.5 };
  expect(
    world.planConnection('ground-window', 'map-main', position, { creatureSize: 'medium' })
      .targetMapId
  ).toBe('ground-floor');
  expect(() =>
    world.planConnection('ground-window', 'map-main', position, { creatureSize: 'large' })
  ).toThrow(/too small/i);
});

test('a small window admits Small creatures but not Medium creatures', () => {
  const world = fixture();
  const scene = world.save();
  const opening = scene.maps[0].terrain.geometry.volumes.find(({ id }) => id === 'ground-window');
  opening.bounds.max.y = opening.bounds.min.y + 2.5;
  world.acceptCheckpoint(scene);
  const position = { x: 10.5, y: 0, z: 6.5 };
  expect(() =>
    world.planConnection('ground-window', 'map-main', position, { creatureSize: 'medium' })
  ).toThrow(/too small/i);
  expect(
    world.planConnection('ground-window', 'map-main', position, { creatureSize: 'small' })
      .targetMapId
  ).toBe('ground-floor');
});

test('a narrow window in a thick wall admits a Tiny creature but not a Small one', () => {
  const world = fixture();
  const scene = world.save();
  const opening = scene.maps[0].terrain.geometry.volumes.find(({ id }) => id === 'ground-window');
  opening.bounds.max.y = opening.bounds.min.y + 1.25;
  opening.bounds.min.z = 31.875;
  opening.bounds.max.z = 33.125;
  world.acceptCheckpoint(scene);
  const position = { x: 10.5, y: 0, z: 6.5 };
  expect(() =>
    world.planConnection('ground-window', 'map-main', position, { creatureSize: 'small' })
  ).toThrow(/too small/i);
  expect(
    world.planConnection('ground-window', 'map-main', position, { creatureSize: 'tiny' })
      .targetMapId
  ).toBe('ground-floor');
});

test('a Large creature can use a large window with sufficient clearance', () => {
  const world = fixture();
  const scene = world.save();
  const opening = scene.maps[0].terrain.geometry.volumes.find(({ id }) => id === 'ground-window');
  opening.bounds.max.y = opening.bounds.min.y + 10;
  scene.maps.find(({ id }) => id === 'upper-floor').originFeet.y = 20;
  world.acceptCheckpoint(scene);
  const inward = world.planConnection(
    'ground-window',
    'map-main',
    { x: 10.5, y: 0, z: 6.5 },
    {
      creatureSize: 'large',
    }
  );
  expect(inward.targetMapId).toBe('ground-floor');
  expect(inward.targetPose.kind).toBe('ground');
});

test('a Small flying creature can use a small window at its actual elevation', () => {
  const world = fixture();
  const scene = world.save();
  const opening = scene.maps[0].terrain.geometry.volumes.find(({ id }) => id === 'ground-window');
  opening.bounds.max.y = opening.bounds.min.y + 2.5;
  world.acceptCheckpoint(scene);
  const inward = world.planConnection(
    'ground-window',
    'map-main',
    { x: 10.5, y: 0.4, z: 6.5 },
    {
      creatureSize: 'small',
      travelMode: 'fly',
    }
  );
  expect(inward.targetMapId).toBe('ground-floor');
  expect(inward.targetPose.kind).toBe('flight');
  expect(inward.targetWorld.y).toBeCloseTo(0.4);
});

test('a Small creature can leave and reenter an upper small window using a saved hold', () => {
  const world = fixture();
  const scene = world.save();
  const opening = scene.maps[0].terrain.geometry.volumes.find(({ id }) => id === 'high-window');
  opening.bounds.max.y = opening.bounds.min.y + 2.5;
  world.acceptCheckpoint(scene);
  const outward = world.planConnection(
    'high-window',
    'high-floor',
    { x: 0.5, y: 0, z: 2.5 },
    {
      creatureSize: 'small',
    }
  );
  expect(outward.targetMapId).toBe('map-main');
  expect(outward.targetPose.kind).toBe('ledge');
  const saved = world.save();
  const actor = saved.creatures[1];
  actor.creatureSize = 'small';
  actor.mapId = outward.targetMapId;
  actor.gridX = Math.floor(outward.targetWorld.x);
  actor.gridY = Math.floor(outward.targetWorld.z);
  actor.pose = outward.targetPose;
  world.acceptCheckpoint(saved);
  const inward = world.planConnection('high-window', 'map-main', outward.targetWorld, {
    creatureSize: 'small',
    openingHold: 'high-window',
  });
  expect(inward.targetMapId).toBe('high-floor');
  expect(inward.targetPose.kind).toBe('ground');
});

test('authoritative player traversal preserves an upper-window hold for a Small creature', async () => {
  const { world, library } = fixtureWithLibrary();
  const scene = world.save();
  const opening = scene.maps[0].terrain.geometry.volumes.find(({ id }) => id === 'high-window');
  opening.bounds.max.y = opening.bounds.min.y + 2.5;
  const actor = scene.creatures[1];
  actor.creatureSize = 'small';
  actor.gridX = 0;
  actor.gridY = 2;
  actor.pose.world = { x: 0.5, y: 0, z: 2.5 };
  const command = {
    kind: 'traverse',
    tokenId: actor.id,
    payload: { connectionId: 'high-window' },
  };
  const outward = await executePlayerCommand(scene, library, command);
  expect(outward.scene.creatures[1].pose.kind).toBe('ledge');
  const inward = await executePlayerCommand(outward.scene, library, command);
  expect(inward.scene.creatures[1]).toMatchObject({
    mapId: 'high-floor',
    pose: { kind: 'ground' },
  });
});

test('letting go plans a zero-movement physical fall to the real surface below the window', () => {
  const world = fixture();
  const outward = world.planConnection('high-window', 'high-floor', { x: 0.5, y: 0, z: 2.5 });
  const drop = world.planConnection('high-window', 'map-main', outward.targetWorld, {
    openingHold: 'high-window',
    action: 'drop',
    allowanceFeet: 0,
  });
  expect(drop.actionLabel).toBe('Let go');
  expect(drop.costFeet).toBe(0);
  expect(drop.fall.distanceFeet).toBeCloseTo(17);
  expect(drop.targetMapId).toBe('map-main');
  expect(drop.targetWorld.x).toBeCloseTo(outward.targetWorld.x);
  expect(drop.targetWorld.y).toBe(0);
  expect(drop.targetWorld.z).toBe(outward.targetWorld.z);
});

test('a player may release a window hold and the host resolves the real fall', async () => {
  const { world, library } = fixtureWithLibrary();
  library.flush = jest.fn().mockResolvedValue();
  const plan = world.planConnection('high-window', 'high-floor', { x: 0.5, y: 0, z: 2.5 });
  const scene = world.save();
  const actor = scene.creatures[1];
  actor.mapId = plan.targetMapId;
  actor.gridX = Math.floor(plan.targetWorld.x);
  actor.gridY = Math.floor(plan.targetWorld.z);
  actor.pose = plan.targetPose;
  const capability = playerGameplayState(scene, library, [actor.characterId]).ownedTokens.find(
    ({ tokenId }) => tokenId === actor.id
  );
  expect(capability.availability.traverse.allowed).toBe(true);
  expect(capability.availability['flight.drop'].allowed).toBe(true);
  const dice = {
    roll: jest.fn().mockResolvedValue({ total: 4, physics: [], cancelled: false }),
  };
  const command = {
    kind: 'flight.drop',
    tokenId: actor.id,
    commandId: 'window-fall',
    payload: { useSlowFall: false },
  };
  dice.roll.mockResolvedValueOnce({
    rerollRequired: true,
    cancelled: true,
    physics: [{ cocked: true }],
  });
  const cancelled = await executePlayerCommand(scene, library, command, { dice });
  expect(cancelled.scene).toEqual(scene);
  expect(cancelled.receipt.rerollRequired).toBe(true);
  const result = await executePlayerCommand(scene, library, command, { dice });
  expect(result.scene.creatures[1]).toMatchObject({
    mapId: 'map-main',
    pose: { kind: 'ground' },
  });
  expect(result.receipt).toMatchObject({
    type: 'flight.drop',
    tokenId: actor.id,
    distanceFeet: expect.any(Number),
    result: { rawDamage: 4 },
  });
});

test('climbing down a high window uses the remaining budget and keeps a safe hold between turns', () => {
  const world = fixture();
  const outward = world.planConnection('high-window', 'high-floor', { x: 0.5, y: 0, z: 2.5 });
  const first = world.planConnection('high-window', 'map-main', outward.targetWorld, {
    openingHold: 'high-window',
    action: 'down',
    allowanceFeet: 30,
  });
  expect(first.targetMapId).toBe('map-main');
  expect(first.targetPose.kind).toBe('ledge');
  expect(first.targetWorld.y).toBeCloseTo(1.5);
  expect(first.targetWorld.z).toBeCloseTo(5.4);
  expect(first.costFeet).toBe(30);
  const second = world.planConnection('high-window', 'map-main', first.targetWorld, {
    openingHold: 'high-window',
    action: 'down',
    allowanceFeet: 30,
  });
  expect(second.targetPose.kind).toBe('ground');
  expect(second.targetWorld.y).toBe(0);
  expect(second.costFeet).toBe(20);
});

test('a held climber can climb back through the same window without falling or losing elevation', () => {
  const world = fixture();
  const outward = world.planConnection('high-window', 'high-floor', { x: 0.5, y: 0, z: 2.5 });
  const inward = world.planConnection('high-window', 'map-main', outward.targetWorld, {
    openingHold: 'high-window',
    allowanceFeet: 30,
  });
  expect(inward.targetMapId).toBe('high-floor');
  expect(inward.targetWorld).toEqual({ x: 0.5, y: 0, z: 2.5 });
  expect(inward.targetPose.kind).toBe('ground');
  expect(inward.costFeet).toBe(5);
  expect(inward.actionLabel).toBe('Climb in');
});

test('a window hold is a saved physical attachment and cannot reference a missing opening', () => {
  const world = fixture();
  const plan = world.planConnection('high-window', 'high-floor', { x: 0.5, y: 0, z: 2.5 });
  const saved = world.save();
  const actor = saved.creatures[1];
  actor.mapId = plan.targetMapId;
  actor.gridX = Math.floor(plan.targetWorld.x);
  actor.gridY = Math.floor(plan.targetWorld.z);
  actor.pose = plan.targetPose;
  world.acceptCheckpoint(saved);
  expect(world.getCreature(actor.id).pose.kind).toBe('ledge');
  const invalid = world.save();
  invalid.creatures[1].pose.openingId = 'missing-window';
  expect(() => world.acceptCheckpoint(invalid)).toThrow(/ledge|opening/i);
});

test('climbing out of an unsupported high window ends in a paid exterior hold rather than a fall', () => {
  const world = fixture();
  const plan = world.planConnection(
    'high-window',
    'high-floor',
    { x: 0.5, y: 0, z: 2.5 },
    {
      travelMode: 'ground',
      allowanceFeet: 30,
    }
  );
  expect(plan.targetMapId).toBe('map-main');
  expect(plan.targetWorld.x).toBeCloseTo(10.8);
  expect(plan.targetWorld.y).toBeCloseTo(3.4);
  expect(plan.targetWorld.z).toBe(6.5);
  expect(plan.targetPose.kind).toBe('ledge');
  expect(plan.targetPose.openingId).toBe('high-window');
  expect(plan.costFeet).toBe(5);
  expect(plan.actionLabel).toBe('Climb out');
});

test('flight crosses a high window at its actual elevation in both directions', () => {
  const world = fixture();
  const inward = world.planConnection(
    'high-window',
    'map-main',
    { x: 10.5, y: 4.4, z: 6.5 },
    {
      travelMode: 'fly',
    }
  );
  expect(inward.targetMapId).toBe('high-floor');
  expect(inward.targetWorld.x).toBe(0.5);
  expect(inward.targetWorld.y).toBeCloseTo(0.4);
  expect(inward.targetWorld.z).toBe(2.5);
  expect(inward.costFeet).toBe(5);
  const outward = world.planConnection('high-window', 'high-floor', inward.targetWorld, {
    travelMode: 'fly',
  });
  expect(outward.targetMapId).toBe('map-main');
  expect(outward.targetWorld.x).toBe(10.5);
  expect(outward.targetWorld.y).toBeCloseTo(4.4);
  expect(outward.targetWorld.z).toBe(6.5);
  expect(outward.costFeet).toBe(5);
});

test('the opening proof provides real balcony support, three window heights and a wall arch', () => {
  const world = fixture();
  const balcony = world.findSupportBelow({ x: 52.5, y: 15, z: 52.5 }, { mapId: 'map-main' });
  expect(balcony.mapId).toBe('map-main');
  expect(balcony.positionFeet.y).toBe(10);
  expect(world.getMap('high-floor').originFeet.y).toBe(20);
  expect(world.getConnections().filter((connection) => connection.kind === 'window')).toHaveLength(
    4
  );
  const arch = world.planConnection('open-arch', 'map-main', { x: 15.5, y: 0, z: 3.5 });
  expect(arch.targetMapId).toBe('ground-floor');
  expect(arch.costFeet).toBe(5);
});
