import CampaignWorld from '../../../src/campaigns/CampaignWorld.js';
import { DEFAULT_LOCATION_ID } from '../../../src/campaigns/CampaignLocations.js';
import { encodeScene, decodeScene } from '../../../src/campaigns/CampaignScene.js';
import { playerCreatureVisibility } from '../../../src/campaigns/CreatureVisibility.js';
import { CharacterLibrary } from '../../../src/entities/characters/CharacterLibrary.js';
import { sceneState } from '../../helpers/sceneState.js';
import classic from '../../../assets/data/resources/srd-2014-5.1-seed.1.json';
import { targetingBoard } from '../../../src/coordinators/TargetingBoard.js';
import TargetingController from '../../../src/ui/characters/TargetingController.js';
import { nearbyDoors } from '../../../src/campaigns/CampaignDoors.js';
import { playerRenderAssets } from '../../../src/campaigns/PlayerPresentation.js';
import { validatePlayerAssets } from '../../../src/campaigns/PlayerPublicProtocol.js';
import { createDungeonAreaWalls } from '../../../src/campaigns/InteriorDungeonWalls.js';

let context;
beforeEach(() => {
  localStorage.clear();
  context = {
    ruleset: '2014',
    library: new CharacterLibrary({
      ruleset: '2014',
      storage: localStorage,
      catalog: classic.entries,
      classes: classic.classes,
    }),
  };
});

function worlds() {
  const world = CampaignWorld.fromScene(sceneState(), context);
  const map = world.getMap('map-main');
  map.terrain.heights = map.terrain.heights.map((row) => row.map(() => 0));
  world.addLocation({
    id: 'remote-location',
    name: 'Separate dungeon',
    map: { ...map, id: 'remote-map', name: 'Dungeon entrance' },
  });
  return world;
}

test('legacy connected maps remain one physical location without changing their serialized checkpoints', () => {
  const world = CampaignWorld.fromScene(sceneState(), context);
  const before = world.save();
  expect(world.getLocationId('map-main')).toBe(DEFAULT_LOCATION_ID);
  expect(world.listLocations()).toEqual([{ id: DEFAULT_LOCATION_ID, name: 'Main location' }]);
  expect(world.save()).toEqual(before);
  expect(world.save()).not.toHaveProperty('locations');
});

test('independent locations may overlap raw coordinates but keep their own obstruction and support geometry', () => {
  const world = worlds();
  const next = world.save();
  next.maps.find((map) => map.id === 'remote-map').terrain.heights = Array.from({ length: 5 }, () =>
    Array(5).fill(20)
  );
  world.acceptCheckpoint(next);
  expect(world.sharesLocation('map-main', 'remote-map')).toBe(false);
  expect(world.listLocationMaps('map-main').map((map) => map.id)).toEqual(['map-main']);
  expect(world.getObstacles({ mapId: 'map-main' }).some((solid) => solid.max.y >= 20)).toBe(false);
  expect(world.getObstacles({ mapId: 'remote-map' }).some((solid) => solid.max.y >= 20)).toBe(true);
  const above = { x: 7.5, y: 100, z: 7.5 };
  expect(world.findSupportBelow(above, { mapId: 'map-main' }).mapId).toBe('map-main');
  expect(world.findSupportBelow(above, { mapId: 'remote-map' }).mapId).toBe('remote-map');
  expect(
    world.hasLineOfSight(
      { x: 7.5, y: 0, z: 7.5 },
      { x: 8, y: 0, z: 8 },
      { mapId: 'map-main', targetMapId: 'remote-map', obstacles: [] }
    )
  ).toBe(false);
  expect(() => world.hasLineOfSight({ x: 1, y: 0, z: 1 }, { x: 2, y: 0, z: 2 })).toThrow('map');
});

test('an unconnected physical hole never lands a creature on an overlapping unrelated map', () => {
  const world = worlds();
  const scene = world.save();
  const geometry = world.getMapGeometry('map-main').cloneQuery();
  geometry.carve({
    id: 'shaft',
    throughTerrain: true,
    bounds: { min: { x: 1, y: -10, z: 1 }, max: { x: 3, y: 1, z: 3 } },
  });
  scene.maps.find(({ id }) => id === 'map-main').terrain.geometry = geometry.save();
  const reopened = decodeScene(encodeScene(scene, context), context);
  const restored = CampaignWorld.fromScene(reopened, context);
  expect(restored.findSupportBelow({ x: 2, y: 5, z: 2 }, { mapId: 'map-main' })).toBeNull();
  expect(restored.findSupportBelow({ x: 4, y: 5, z: 4 }, { mapId: 'map-main' }).mapId).toBe(
    'map-main'
  );
});

test('ordinary connected areas added after location creation inherit the viewed location', () => {
  const world = worlds();
  const map = world.getMap('map-main');
  delete map.locationId;
  world.addMap({ ...map, id: 'connected-area', name: 'Connected area' });
  expect(world.getLocationId('connected-area')).toBe(DEFAULT_LOCATION_ID);
  expect(world.listLocationMaps('map-main').map((entry) => entry.id)).toEqual([
    'map-main',
    'connected-area',
  ]);
});

test('spatial spell visuals remain in their originating location even when their caster is absent', () => {
  const world = worlds();
  const controller = Object.create(TargetingController.prototype);
  controller.gameManager = { campaignWorld: world, campaignMapId: 'map-main', placedTokens: [] };
  controller.session = {
    effects: [
      { id: 'local-area', locationId: DEFAULT_LOCATION_ID },
      { id: 'remote-area', locationId: 'remote-location' },
      { id: 'remote-point', kind: 'point', locationId: 'remote-location' },
      { id: 'recipient-ring', kind: 'targets' },
    ],
  };
  expect(controller.visibleEffects().map((effect) => effect.id)).toEqual([
    'local-area',
    'recipient-ring',
  ]);
  controller.gameManager.campaignMapId = 'remote-map';
  expect(controller.visibleEffects().map((effect) => effect.id)).toEqual([
    'remote-area',
    'remote-point',
    'recipient-ring',
  ]);
});

test('sight and projection never reveal creatures in an overlapping unrelated location', () => {
  const world = worlds();
  const scene = world.save();
  scene.creatures.push({
    ...scene.creatures[0],
    id: 'token-2',
    name: 'Remote creature',
    mapId: 'remote-map',
    instanceNumber: 2,
  });
  scene.tokenCounters.nextId = 2;
  scene.tokenCounters.types[0][1] = 2;
  world.acceptCheckpoint(scene);
  expect(world.visibleProjections('token-1', 'map-main')).toEqual([]);
  expect(() => world.projectCreature('token-2', 'map-main')).toThrow('location');
  expect(() => world.transferCreature('token-1', 'remote-map')).toThrow('location');
  const visible = playerCreatureVisibility({
    world,
    creatures: scene.creatures,
    ownedIds: [null],
    publishedIds: ['map-main', 'remote-map'],
    observerTokenId: 'token-1',
  });
  expect(visible.visible.map((token) => token.id)).toEqual(['token-1']);
  const gm = {
    campaignWorld: world,
    campaignMapId: 'map-main',
    spatial: { tileWorldSize: 1 },
    placedTokens: scene.creatures.map((token) => ({ ...token, world: token.pose.world })),
  };
  expect(targetingBoard(gm).tokens.map((token) => token.id)).toEqual(['token-1']);
});

test('locations and internal-map membership round-trip and reject invalid references or physical links between worlds', () => {
  const world = worlds();
  const saved = world.save();
  expect(decodeScene(encodeScene(saved, context), context)).toEqual(saved);
  const unknown = JSON.parse(JSON.stringify(saved));
  unknown.maps[0].locationId = 'missing';
  expect(() => encodeScene(unknown, context)).toThrow('location');
  const duplicate = JSON.parse(JSON.stringify(saved));
  duplicate.locations.push(duplicate.locations[0]);
  expect(() => encodeScene(duplicate, context)).toThrow('location');
  const cross = JSON.parse(JSON.stringify(saved));
  cross.connections = [
    {
      id: 'invalid-link',
      kind: 'doorway',
      ends: [
        { mapId: 'map-main', positionFeet: { x: 7.5, y: 0, z: 7.5 } },
        { mapId: 'remote-map', positionFeet: { x: 7.5, y: 0, z: 7.5 } },
      ],
    },
  ];
  expect(() => encodeScene(cross, context)).toThrow();
});

test('logical cavern passages join independent maps without merging physical locations', () => {
  const world = worlds();
  const passage = {
    version: 1,
    id: 'passage-1',
    kind: 'chamber',
    ends: [
      { mapId: 'map-main', side: 'east' },
      { mapId: 'remote-map', side: 'west' },
    ],
  };
  const revision = world.mapRevision;
  world.addLogicalPassage(passage);
  expect(world.getLogicalPassages('map-main')).toEqual([passage]);
  expect(world.getLogicalPassages('remote-map')).toEqual([passage]);
  expect(world.getConnections()).toEqual([]);
  expect(world.sharesLocation('map-main', 'remote-map')).toBe(false);
  expect(world.mapRevision).toBe(revision + 1);
  const saved = world.save();
  expect(decodeScene(encodeScene(saved, context), context)).toEqual(saved);
});

test('logical passages reject missing maps, reused entrances and same-location links atomically', () => {
  const world = worlds();
  const passage = {
    version: 1,
    id: 'passage-1',
    kind: 'chamber',
    ends: [
      { mapId: 'map-main', side: 'east' },
      { mapId: 'remote-map', side: 'west' },
    ],
  };
  world.addLogicalPassage(passage);
  const before = world.save();
  expect(() =>
    world.addLogicalPassage({
      ...passage,
      id: 'passage-2',
      ends: [
        { mapId: 'map-main', side: 'north' },
        { mapId: 'missing', side: 'south' },
      ],
    })
  ).toThrow(/passage/i);
  expect(() =>
    world.addLogicalPassage({
      ...passage,
      id: 'passage-2',
      ends: [
        { mapId: 'map-main', side: 'east' },
        { mapId: 'remote-map', side: 'north' },
      ],
    })
  ).toThrow(/passage/i);
  const local = world.getMap('map-main');
  world.addMap({ ...local, id: 'another-local', name: 'Another local area' });
  const withLocalMap = world.save();
  expect(() =>
    world.addLogicalPassage({
      ...passage,
      id: 'passage-2',
      ends: [
        { mapId: 'map-main', side: 'north' },
        { mapId: 'another-local', side: 'south' },
      ],
    })
  ).toThrow(/passage|location/i);
  expect(world.save()).toEqual(withLocalMap);
  expect(before.logicalPassages).toEqual([passage]);
});

test('a logical passage plans paid travel between independent entrance cells', () => {
  const world = worlds();
  const scene = world.save();
  for (const map of scene.maps)
    map.terrain.heights = map.terrain.heights.map((row) => row.map(() => 0));
  world.acceptCheckpoint(scene);
  world.addLogicalPassage({
    version: 1,
    id: 'passage-1',
    kind: 'chamber',
    ends: [
      { mapId: 'map-main', side: 'east' },
      { mapId: 'remote-map', side: 'west' },
    ],
  });
  const before = world.save();
  expect(world.planLogicalPassage('passage-1', 'map-main', { x: 4.5, y: 0, z: 2.5 })).toMatchObject(
    {
      targetMapId: 'remote-map',
      targetWorld: { x: 0.5, y: 0, z: 2.5 },
      costFeet: 5,
    }
  );
  expect(
    world.planLogicalPassage('passage-1', 'remote-map', { x: 0.5, y: 0, z: 2.5 })
  ).toMatchObject({
    targetMapId: 'map-main',
    targetWorld: { x: 4.5, y: 0, z: 2.5 },
    costFeet: 5,
  });
  expect(world.planLogicalPassage('passage-1', 'map-main', { x: 3.5, y: 0, z: 2.5 }).costFeet).toBe(
    10
  );
  expect(() => world.planLogicalPassage('passage-1', 'map-main', { x: 2.5, y: 0, z: 2.5 })).toThrow(
    /within 5 feet/i
  );
  expect(world.save()).toEqual(before);
});

test('positioned passages allow multiple openings on one wall and travel through the selected slots', () => {
  const world = worlds();
  const first = {
    version: 2,
    id: 'positioned-1',
    kind: 'chamber',
    ends: [
      { mapId: 'map-main', side: 'east', offsetFeet: 0 },
      { mapId: 'remote-map', side: 'west', offsetFeet: 15 },
    ],
  };
  const second = {
    ...first,
    id: 'positioned-2',
    ends: [
      { mapId: 'map-main', side: 'east', offsetFeet: 15 },
      { mapId: 'remote-map', side: 'west', offsetFeet: 0 },
    ],
  };
  world.addLogicalPassage(first);
  world.addLogicalPassage(second);
  const scene = world.save();
  expect(decodeScene(encodeScene(scene, context), context)).toEqual(scene);
  expect(
    world.planLogicalPassage('positioned-1', 'map-main', { x: 4.5, y: 0, z: 0.5 })
  ).toMatchObject({ targetWorld: { x: 0.5, y: 0, z: 3.5 }, costFeet: 5 });
  expect(
    world.planLogicalPassage('positioned-2', 'map-main', { x: 4.5, y: 0, z: 3.5 })
  ).toMatchObject({ targetWorld: { x: 0.5, y: 0, z: 0.5 }, costFeet: 5 });
  expect(() =>
    world.addLogicalPassage({
      ...first,
      id: 'duplicate-slot',
      ends: [first.ends[0], { ...first.ends[1], offsetFeet: 10 }],
    })
  ).toThrow(/passage/i);
  expect(() =>
    world.addLogicalPassage({
      ...first,
      id: 'invalid-offset',
      ends: [{ ...first.ends[0], offsetFeet: 25 }, first.ends[1]],
    })
  ).toThrow(/passage/i);
  expect(() =>
    world.addLogicalPassage({
      ...first,
      id: 'wrong-direction',
      ends: [
        { ...first.ends[0], offsetFeet: 5 },
        { ...first.ends[1], side: 'north' },
      ],
    })
  ).toThrow(/passage/i);
  expect(world.save()).toEqual(scene);
});

test('a planned five-foot room round-trips and supports player travel without shrinking other maps', () => {
  const world = worlds();
  const scene = world.save();
  const room = scene.maps.find(({ id }) => id === 'remote-map');
  room.grid = { ...room.grid, cols: 1, rows: 1, plannedInterior: true };
  room.terrain.heights = [[0]];
  room.terrain.placeables = [];
  room.terrain.sightBounds = [];
  delete room.terrain.geometry;
  const unmarked = JSON.parse(JSON.stringify(scene));
  delete unmarked.maps.find(({ id }) => id === 'remote-map').grid.plannedInterior;
  expect(() => world.acceptCheckpoint(unmarked)).toThrow(/grid/i);
  unmarked.maps.find(({ id }) => id === 'remote-map').grid.plannedInterior = 'true';
  expect(() => world.acceptCheckpoint(unmarked)).toThrow(/grid/i);
  const tinyCavern = JSON.parse(JSON.stringify(scene));
  tinyCavern.maps.find(({ id }) => id === 'remote-map').terrain.cavern = {
    version: 7,
    kind: 'chamber',
    seed: 1,
    exits: ['west'],
  };
  expect(() => world.acceptCheckpoint(tinyCavern)).toThrow(/cavern/i);
  world.acceptCheckpoint(scene);
  world.addLogicalPassage({
    version: 2,
    id: 'tiny-room-door',
    kind: 'chamber',
    ends: [
      { mapId: 'map-main', side: 'east', offsetFeet: 0 },
      { mapId: 'remote-map', side: 'west', offsetFeet: 0 },
    ],
  });
  const saved = world.save();
  expect(decodeScene(encodeScene(saved, context), context)).toEqual(saved);
  expect(
    world.planLogicalPassage('tiny-room-door', 'map-main', { x: 4.5, y: 0, z: 0.5 })
  ).toMatchObject({ targetMapId: 'remote-map', targetWorld: { x: 0.5, y: 0, z: 0.5 } });
  expect(world.getMap('map-main').grid.cols).toBe(5);
  expect(() => validatePlayerAssets(playerRenderAssets(world, 'remote-map'))).not.toThrow();
});

test('legacy centered passages reserve their entire wall regardless of insertion order', () => {
  const legacy = {
    version: 1,
    id: 'legacy',
    kind: 'chamber',
    ends: [
      { mapId: 'map-main', side: 'east' },
      { mapId: 'remote-map', side: 'west' },
    ],
  };
  const positioned = {
    version: 2,
    id: 'positioned',
    kind: 'chamber',
    ends: legacy.ends.map((end) => ({ ...end, offsetFeet: 0 })),
  };
  for (const [first, second] of [
    [legacy, positioned],
    [positioned, legacy],
  ]) {
    const world = worlds();
    world.addLogicalPassage(first);
    const saved = world.save();
    expect(() => world.addLogicalPassage(second)).toThrow(/passage/i);
    expect(world.save()).toEqual(saved);
  }
});

test('a logical door blocks travel until opened and respects locks', () => {
  const world = worlds();
  world.addLogicalPassage({
    version: 2,
    id: 'logical-door',
    kind: 'door',
    open: false,
    locked: false,
    ends: [
      { mapId: 'map-main', side: 'east', offsetFeet: 0 },
      { mapId: 'remote-map', side: 'west', offsetFeet: 15 },
    ],
  });
  const atDoor = { mapId: 'map-main', world: { x: 4.5, y: 0, z: 0.5 } };
  expect(nearbyDoors(world, atDoor)).toEqual([
    expect.objectContaining({ id: 'logical-door', name: 'Door', open: false }),
  ]);
  expect(nearbyDoors(world, { ...atDoor, world: { x: 0.5, y: 0, z: 4.5 } })).toEqual([]);
  expect(() => world.planLogicalPassage('logical-door', atDoor.mapId, atDoor.world)).toThrow(
    /closed/i
  );
  world.setDoorState('logical-door', { open: true });
  expect(world.planLogicalPassage('logical-door', atDoor.mapId, atDoor.world)).toMatchObject({
    targetMapId: 'remote-map',
    targetWorld: { x: 0.5, y: 0, z: 3.5 },
  });
  world.setDoorState('logical-door', { open: false, locked: true });
  expect(() => world.setDoorState('logical-door', { open: true })).toThrow(/unlock/i);
  expect(decodeScene(encodeScene(world.save(), context), context)).toEqual(world.save());
});

test('five-foot Dungeon rooms have real walls and an open logical doorway supports travel', () => {
  const plan = {
    version: 1,
    floors: [{ id: 'floor', elevationFeet: 0 }],
    areas: [
      { id: 'first', floorId: 'floor', xFeet: 0, zFeet: 0, widthFeet: 5, depthFeet: 5 },
      { id: 'second', floorId: 'floor', xFeet: 10, zFeet: 0, widthFeet: 5, depthFeet: 5 },
    ],
    connections: [
      {
        id: 'door',
        kind: 'door',
        ends: [
          { areaId: 'first', side: 'east', offsetFeet: 0 },
          { areaId: 'second', side: 'west', offsetFeet: 0 },
        ],
      },
    ],
  };
  const world = worlds();
  const scene = world.save();
  for (const [mapId, areaId] of [
    ['map-main', 'first'],
    ['remote-map', 'second'],
  ]) {
    const map = scene.maps.find(({ id }) => id === mapId);
    map.grid = { ...map.grid, cols: 1, rows: 1, plannedInterior: true };
    map.terrain.heights = [[0]];
    map.terrain.geometry = createDungeonAreaWalls(plan, areaId);
  }
  Object.assign(scene.creatures[0], {
    gridX: 0,
    gridY: 0,
    pose: { kind: 'ground', world: { x: 0.5, y: 0, z: 0.5 } },
  });
  world.acceptCheckpoint(scene);
  world.addLogicalPassage({
    version: 2,
    id: 'door',
    kind: 'door',
    open: false,
    locked: false,
    ends: [
      { mapId: 'map-main', side: 'east', offsetFeet: 0 },
      { mapId: 'remote-map', side: 'west', offsetFeet: 0 },
    ],
  });
  expect(nearbyDoors(world, { mapId: 'map-main', world: { x: 0.5, y: 0, z: 0.5 } })).toHaveLength(
    1
  );
  world.setDoorState('door', { open: true });
  expect(world.planLogicalPassage('door', 'map-main', { x: 0.5, y: 0, z: 0.5 })).toMatchObject({
    targetMapId: 'remote-map',
    targetWorld: { x: 0.5, y: 0, z: 0.5 },
  });
  expect(world.planLogicalPassage('door', 'remote-map', { x: 0.5, y: 0, z: 0.5 })).toMatchObject({
    targetMapId: 'map-main',
    targetWorld: { x: 0.5, y: 0, z: 0.5 },
  });
});

test('invalid logical door states and incomplete positioned openings are rejected', () => {
  const world = worlds();
  const door = {
    version: 2,
    id: 'door',
    kind: 'door',
    open: false,
    locked: false,
    ends: [
      { mapId: 'map-main', side: 'east', offsetFeet: 0 },
      { mapId: 'remote-map', side: 'west', offsetFeet: 0 },
    ],
  };
  const before = world.save();
  expect(() => world.addLogicalPassage({ ...door, open: true, locked: true })).toThrow(/passage/i);
  expect(() => world.addLogicalPassage({ ...door, open: 'false' })).toThrow(/passage/i);
  expect(() =>
    world.addLogicalPassage({
      ...door,
      ends: [{ mapId: 'map-main', side: 'east' }, door.ends[1]],
    })
  ).toThrow(/passage/i);
  expect(world.save()).toEqual(before);
});

test('a logical door cannot close onto a creature standing in its threshold', () => {
  const world = worlds();
  world.addLogicalPassage({
    version: 2,
    id: 'logical-door',
    kind: 'door',
    open: true,
    locked: false,
    ends: [
      { mapId: 'map-main', side: 'east', offsetFeet: 0 },
      { mapId: 'remote-map', side: 'west', offsetFeet: 0 },
    ],
  });
  const scene = world.save();
  Object.assign(scene.creatures[0], {
    gridX: 4,
    gridY: 0,
    pose: { kind: 'ground', world: { x: 4.88, y: 0, z: 0.5 } },
  });
  world.acceptCheckpoint(scene);
  expect(() => world.setDoorState('logical-door', { open: false })).toThrow(/doorway/i);
  expect(world.getLogicalPassages('map-main')[0].open).toBe(true);
  scene.maps.find(({ id }) => id === 'remote-map').quarterTurns = 1;
  Object.assign(scene.creatures[0], {
    mapId: 'remote-map',
    gridX: 0,
    gridY: 0,
    pose: { kind: 'ground', world: { x: 0.12, y: 0, z: 0.5 } },
  });
  world.acceptCheckpoint(scene);
  expect(() => world.setDoorState('logical-door', { open: false })).toThrow(/doorway/i);
});

test('a wall between a creature and a logical door prevents door interaction', () => {
  const world = worlds();
  world.addLogicalPassage({
    version: 2,
    id: 'hidden-door',
    kind: 'door',
    open: false,
    locked: false,
    ends: [
      { mapId: 'map-main', side: 'east', offsetFeet: 0 },
      { mapId: 'remote-map', side: 'west', offsetFeet: 0 },
    ],
  });
  const scene = world.save();
  scene.maps.find(({ id }) => id === 'map-main').terrain.geometry = {
    version: 1,
    volumes: [
      {
        id: 'door-obstruction',
        layerId: 'ground',
        operation: 'add',
        bounds: { min: { x: 23, y: 0, z: 0 }, max: { x: 24, y: 10, z: 5 } },
      },
    ],
  };
  world.acceptCheckpoint(scene);
  expect(nearbyDoors(world, { mapId: 'map-main', world: { x: 4.5, y: 0, z: 0.5 } })).toEqual([]);
  world.setDoorState('hidden-door', { open: true });
  expect(() =>
    world.planLogicalPassage('hidden-door', 'map-main', { x: 4.5, y: 0, z: 0.5 })
  ).toThrow(/wall|blocked/i);
});

test('a positioned passage rejects an unsupported gap between the landing cell and its wall', () => {
  const world = worlds();
  const scene = world.save();
  const target = scene.maps.find(({ id }) => id === 'remote-map');
  target.base = 'floor';
  target.terrain.geometry = {
    version: 1,
    volumes: [
      {
        id: 'landing-gap',
        layerId: 'ground',
        operation: 'subtract',
        bounds: { min: { x: 0, y: -1, z: 0 }, max: { x: 2, y: 1, z: 5 } },
      },
    ],
  };
  world.acceptCheckpoint(scene);
  world.addLogicalPassage({
    version: 2,
    id: 'gap-passage',
    kind: 'chamber',
    ends: [
      { mapId: 'map-main', side: 'east', offsetFeet: 0 },
      { mapId: 'remote-map', side: 'west', offsetFeet: 0 },
    ],
  });
  expect(() =>
    world.planLogicalPassage('gap-passage', 'map-main', { x: 4.5, y: 0, z: 0.5 })
  ).toThrow(/unsupported|landing/i);
});

test.each([
  ['stairs', 10],
  ['spiral-stairs', 10],
  ['ladder', 20],
  ['rope', 20],
  ['ramp', 10],
  ['trap-door', 10],
])('%s connects floors in both directions with paid, supported travel', (kind, costFeet) => {
  const world = worlds();
  const scene = world.save();
  scene.maps.find(({ id }) => id === 'remote-map').originFeet.y = 10;
  for (const map of scene.maps)
    map.terrain.heights = map.terrain.heights.map((row) => row.map(() => 0));
  world.acceptCheckpoint(scene);
  world.addLogicalPassage({
    version: 3,
    id: 'vertical',
    kind,
    ...(kind === 'trap-door' ? { open: true, locked: false } : {}),
    ends: [
      { mapId: 'map-main', xFeet: 5, zFeet: 5 },
      { mapId: 'remote-map', xFeet: 15, zFeet: 10 },
    ],
  });
  expect(world.planLogicalPassage('vertical', 'map-main', { x: 1.5, y: 0, z: 1.5 })).toMatchObject({
    targetMapId: 'remote-map',
    targetWorld: { x: 3.5, y: 0, z: 2.5 },
    costFeet,
  });
  expect(
    world.planLogicalPassage('vertical', 'remote-map', { x: 3.5, y: 0, z: 2.5 })
  ).toMatchObject({
    targetMapId: 'map-main',
    targetWorld: { x: 1.5, y: 0, z: 1.5 },
    costFeet,
  });
  expect(decodeScene(encodeScene(world.save(), context), context)).toEqual(world.save());
});

test('vertical travel refuses occupied or obstructed landings without changing the saved scene', () => {
  const world = worlds();
  const scene = world.save();
  scene.maps.find(({ id }) => id === 'remote-map').originFeet.y = 10;
  world.acceptCheckpoint(scene);
  world.addLogicalPassage({
    version: 3,
    id: 'ladder',
    kind: 'ladder',
    ends: [
      { mapId: 'map-main', xFeet: 0, zFeet: 0 },
      { mapId: 'remote-map', xFeet: 0, zFeet: 0 },
    ],
  });
  const before = world.save();
  expect(() =>
    world.planLogicalPassage(
      'ladder',
      'map-main',
      { x: 0.5, y: 0, z: 0.5 },
      {
        occupants: [{ mapId: 'remote-map', world: { x: 0.5, y: 0, z: 0.5 } }],
      }
    )
  ).toThrow(/creature|occupied/i);
  expect(world.save()).toEqual(before);
});

test('a trap door must be opened and cannot close on an occupied hatch', () => {
  const world = worlds();
  const scene = world.save();
  scene.maps.find(({ id }) => id === 'remote-map').originFeet.y = 10;
  for (const map of scene.maps)
    map.terrain.heights = map.terrain.heights.map((row) => row.map(() => 0));
  world.acceptCheckpoint(scene);
  world.addLogicalPassage({
    version: 3,
    id: 'trap',
    kind: 'trap-door',
    open: false,
    locked: false,
    ends: [
      { mapId: 'map-main', xFeet: 5, zFeet: 5 },
      { mapId: 'remote-map', xFeet: 5, zFeet: 5 },
    ],
  });
  const actor = { mapId: 'map-main', world: { x: 1.5, y: 0, z: 1.5 } };
  expect(nearbyDoors(world, actor)).toEqual([
    expect.objectContaining({ id: 'trap', name: 'Trap door', open: false }),
  ]);
  expect(() => world.planLogicalPassage('trap', actor.mapId, actor.world)).toThrow(/closed/i);
  world.setDoorState('trap', { open: true });
  expect(() => world.setDoorState('trap', { open: false })).toThrow(/doorway|hatch/i);
  const moved = world.save();
  Object.assign(moved.creatures[0], {
    gridX: 0,
    gridY: 0,
    pose: { kind: 'ground', world: { x: 0.5, y: 0, z: 0.5 } },
  });
  world.acceptCheckpoint(moved);
  expect(world.setDoorState('trap', { open: false, locked: true })).toMatchObject({
    open: false,
    locked: true,
  });
});

test('a logical passage refuses an occupied or physically blocked landing', () => {
  const world = worlds();
  const scene = world.save();
  for (const map of scene.maps)
    map.terrain.heights = map.terrain.heights.map((row) => row.map(() => 0));
  world.acceptCheckpoint(scene);
  world.addLogicalPassage({
    version: 1,
    id: 'passage-1',
    kind: 'chamber',
    ends: [
      { mapId: 'map-main', side: 'east' },
      { mapId: 'remote-map', side: 'west' },
    ],
  });
  const from = { x: 4.5, y: 0, z: 2.5 };
  expect(() =>
    world.planLogicalPassage('passage-1', 'map-main', from, {
      occupants: [{ mapId: 'remote-map', world: { x: 0.5, y: 0, z: 2.5 } }],
    })
  ).toThrow(/creature|occupied/i);
  const blocked = world.save();
  blocked.maps.find((map) => map.id === 'remote-map').terrain.geometry = {
    version: 1,
    volumes: [
      {
        id: 'landing-wall',
        layerId: 'ground',
        operation: 'add',
        bounds: { min: { x: 0, y: 0, z: 10 }, max: { x: 5, y: 10, z: 15 } },
      },
    ],
  };
  world.acceptCheckpoint(blocked);
  expect(() => world.planLogicalPassage('passage-1', 'map-main', from)).toThrow(
    /blocked|clear|landing|support/i
  );
});

test('flying through a logical passage retains altitude relative to the destination floor', () => {
  const world = worlds();
  const scene = world.save();
  for (const map of scene.maps)
    map.terrain.heights = map.terrain.heights.map((row) => row.map(() => 0));
  scene.maps.find((map) => map.id === 'remote-map').terrain.heights[2][0] = 2;
  world.acceptCheckpoint(scene);
  world.addLogicalPassage({
    version: 1,
    id: 'passage-1',
    kind: 'chamber',
    ends: [
      { mapId: 'map-main', side: 'east' },
      { mapId: 'remote-map', side: 'west' },
    ],
  });
  const plan = world.planLogicalPassage(
    'passage-1',
    'map-main',
    { x: 4.5, y: 0.6, z: 2.5 },
    { travelMode: 'fly' }
  );
  expect(plan.targetWorld).toEqual({ x: 0.5, y: 1.2, z: 2.5 });
  expect(plan.targetPose.kind).toBe('flight');
  expect(plan.costFeet).toBe(5);
});
