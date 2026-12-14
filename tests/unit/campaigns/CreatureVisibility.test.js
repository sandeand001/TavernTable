import CampaignWorld from '../../../src/campaigns/CampaignWorld.js';
import { playerCreatureVisibility } from '../../../src/campaigns/CreatureVisibility.js';
import { CharacterLibrary } from '../../../src/entities/characters/CharacterLibrary.js';
import { TerrainGeometry } from '../../../src/terrain/TerrainGeometry.js';
import { sceneState } from '../../helpers/sceneState.js';
import { prepareDungeonInteriorScene } from '../../../src/campaigns/InteriorDungeonAssembly.js';
import { logicalPassageSight } from '../../../src/campaigns/LogicalPassageSight.js';
import {
  buildLogicalPassageTerrainView,
  isLogicalPassageOpeningVisible,
} from '../../../src/scene/terrain/PlayerTerrainView.js';
import * as three from 'three';

function fixture() {
  localStorage.clear();
  const library = new CharacterLibrary({ ruleset: '2014', catalog: [], storage: localStorage });
  const hero = library.create('Hero');
  const second = library.create('Second hero');
  const base = sceneState({ characterId: hero, name: 'Hero' });
  base.terrain.heights = Array.from({ length: 5 }, () => Array(5).fill(0));
  const world = CampaignWorld.fromScene(base, { ruleset: '2014', library });
  const map = world.getMap('map-main');
  const creature = (id, x, characterId = null, mapId = 'map-main') => ({
    ...base.creatures[0],
    id,
    mapId,
    characterId,
    nameMode: characterId ? 'character' : 'custom',
    movement: { mode: 'walk', type: 'default', ...(characterId ? {} : { speed: 30 }) },
    gridX: x,
    pose: { kind: 'ground', world: { x: x + 0.5, y: 0, z: 1.5 } },
  });
  const creatures = [creature('hero', 0, hero), creature('near', 1), creature('hidden', 4)];
  const options = {
    world,
    creatures,
    ownedIds: [hero, second],
    publishedIds: ['map-main'],
  };
  return { ...options, options, map, library, second, creature };
}

test('burrowing shows only the active owned marker and never reveals another underground creature', () => {
  const { options } = fixture();
  const hero = options.creatures[0];
  options.creatures[1].pose = { kind: 'burrow', world: { x: 1.5, y: -0.34, z: 1.5 } };
  expect(playerCreatureVisibility(options).visible.map(({ id }) => id)).not.toContain('near');
  hero.pose = { kind: 'burrow', world: { x: 0.5, y: -0.34, z: 1.5 } };
  const sight = playerCreatureVisibility(options);
  expect(sight.visible.map(({ id }) => id)).toEqual(['hero']);
  expect([...sight.visibleMapIds]).toEqual(['map-main']);
});

test('squeezing sight stays below the measured low ceiling rather than using standing eyes', () => {
  const { options, world, library } = fixture();
  const geometry = new TerrainGeometry({
    widthFeet: 25,
    depthFeet: 25,
    getTerrainHeightFeet: () => 0,
  });
  geometry.addSolid({
    id: 'low-ceiling',
    bounds: { min: { x: 0, y: 3.3, z: 0 }, max: { x: 25, y: 4.3, z: 25 } },
  });
  const checkpoint = world.save();
  checkpoint.creatures = [];
  checkpoint.maps[0].terrain.geometry = geometry.save();
  world.acceptCheckpoint(checkpoint);
  for (const creature of options.creatures) creature.movement.squeezing = true;
  expect(playerCreatureVisibility({ ...options, library }).visible.map(({ id }) => id)).toContain(
    'near'
  );
});

test('only the active assigned creature supplies sight, not the combined party or camera', () => {
  const { options, world, map, second, creature } = fixture();
  const geometry = new TerrainGeometry({
    widthFeet: 25,
    depthFeet: 25,
    getTerrainHeightFeet: () => 0,
  });

  geometry.addSolid({
    id: 'opaque-wall',
    bounds: { min: { x: 12, y: 0, z: 0 }, max: { x: 13, y: 15, z: 25 } },
  });
  const saved = world.save();
  saved.maps[0].terrain.geometry = geometry.save();
  world.acceptCheckpoint(saved);
  options.creatures.push(creature('second', 3, second));
  expect(playerCreatureVisibility(options).visible.map(({ id }) => id)).toEqual(['hero', 'near']);
  expect(
    playerCreatureVisibility({ ...options, observerTokenId: 'second' }).visible.map(({ id }) => id)
  ).toEqual(['hidden', 'second']);
  expect(world.getMap(map.id).terrain.geometry).toEqual(geometry.save());
});

test('logical doorway sight reveals only a visible adjoining creature through an open doorway', () => {
  const { world: initial, library, creature } = fixture();
  const empty = initial.save();
  empty.creatures = [];
  const plan = {
    version: 1,
    floors: [{ id: 'floor', elevationFeet: 0 }],
    areas: [
      { id: 'a', floorId: 'floor', xFeet: 0, zFeet: 0, widthFeet: 20, depthFeet: 20 },
      { id: 'b', floorId: 'floor', xFeet: 35, zFeet: 0, widthFeet: 20, depthFeet: 20 },
    ],
    connections: [
      {
        id: 'door',
        kind: 'door',
        ends: [
          { areaId: 'a', side: 'east', offsetFeet: 5 },
          { areaId: 'b', side: 'west', offsetFeet: 5 },
        ],
      },
    ],
  };
  const prepared = prepareDungeonInteriorScene(empty, { ruleset: '2014', library }, plan, {
    mapId: 'map-main',
    seed: 1,
  });
  const world = CampaignWorld.fromScene(prepared.scene, { ruleset: '2014', library });
  const targetId = prepared.areas[1].mapId;
  const observer = creature('hero', 2);
  const visible = creature('visible', 1, null, targetId);
  const hidden = {
    ...creature('hidden', 2, null, targetId),
    gridY: 3,
    pose: { kind: 'ground', world: { x: 2.5, y: 0, z: 3.5 } },
  };
  expect(logicalPassageSight(world, observer, [visible, hidden])).toEqual([]);
  world.setDoorState(prepared.connections[0].passageId, { open: true });
  const views = logicalPassageSight(world, observer, [visible, hidden]);
  expect(views).toHaveLength(1);
  expect(views[0].creatures.map(({ id }) => id)).toEqual(['visible']);
  const geometry = buildLogicalPassageTerrainView({ world, observer, sight: views[0], three });
  try {
    const positions = geometry.getAttribute('position');
    expect(positions.count).toBeGreaterThan(0);
    const eye = world.toCampaignPosition(observer.mapId, observer.pose.world);
    eye.y += 4;
    for (let index = 0; index < positions.count; index++) {
      const point = world.toCampaignPosition(observer.mapId, {
        x: positions.getX(index),
        y: positions.getY(index),
        z: positions.getZ(index),
      });
      const ratio = (views[0].opening.plane - eye.x) / (point.x - eye.x);
      const across = eye.z + (point.z - eye.z) * ratio;
      const height = eye.y + (point.y - eye.y) * ratio;
      expect(across).toBeGreaterThanOrEqual(views[0].opening.minAlong - 0.01);
      expect(across).toBeLessThanOrEqual(views[0].opening.maxAlong + 0.01);
      expect(height).toBeGreaterThanOrEqual(views[0].opening.floor - 0.01);
      expect(height).toBeLessThanOrEqual(views[0].opening.floor + 8.01);
    }
  } finally {
    geometry.dispose();
  }
  const blocked = world.save();
  const map = blocked.maps.find(({ id }) => id === targetId);
  map.terrain.sightBounds = [{ min: { x: 0.8, y: 0, z: 0 }, max: { x: 1.1, y: 2, z: 4 } }];
  world.acceptCheckpoint(blocked);
  const obscured = logicalPassageSight(world, observer, [visible, hidden])[0];
  expect(obscured.creatures).toEqual([]);
  const clipped = buildLogicalPassageTerrainView({ world, observer, sight: obscured, three });
  try {
    const positions = clipped.getAttribute('position');
    for (let index = 0; index < positions.count; index++)
      expect(positions.getX(index)).toBeLessThanOrEqual(5.11);
  } finally {
    clipped.dispose();
  }
});

test.each(
  ['rope', 'trap-door'].flatMap((kind) => ['down', 'up'].map((direction) => [kind, direction]))
)(
  'a physical %s reveals only geometry and creatures visible through its opening when looking %s',
  (kind, direction) => {
    const { world: initial, library, creature } = fixture();
    const empty = initial.save();
    empty.creatures = [];
    const plan = {
      version: 1,
      floors: [
        { id: 'lower', elevationFeet: 0 },
        { id: 'upper', elevationFeet: 10 },
      ],
      areas: [
        { id: 'a', floorId: 'lower', xFeet: 0, zFeet: 0, widthFeet: 15, depthFeet: 15 },
        { id: 'b', floorId: 'upper', xFeet: 0, zFeet: 0, widthFeet: 15, depthFeet: 15 },
      ],
      connections: [
        {
          id: 'shaft',
          kind,
          ends: ['a', 'b'].map((areaId) => ({ areaId, xFeet: 5, zFeet: 5 })),
        },
      ],
    };
    const prepared = prepareDungeonInteriorScene(empty, { ruleset: '2014', library }, plan, {
      mapId: 'map-main',
      seed: 1,
    });
    expect(prepared.scene.interiorLayouts[0].connectorFixtureVersion).toBe(4);
    const lowerId = prepared.areas[0].mapId;
    const upperId = prepared.areas[1].mapId;
    const lower = prepared.scene.maps.find(({ id }) => id === lowerId);
    lower.originFeet.x += 50;
    lower.originFeet.z += 30;
    const upper = prepared.scene.maps.find(({ id }) => id === upperId);
    const hole = upper.terrain.geometry.volumes.find(({ throughTerrain }) => throughTerrain);
    const x = (hole.bounds.min.x + hole.bounds.max.x) / 10;
    const z = (hole.bounds.min.z + hole.bounds.max.z) / 10;
    const above = {
      ...creature('above', 1, null, upperId),
      pose: { kind: 'ground', world: { x: 1.5, y: 0, z: 1.5 } },
    };
    const below = {
      ...creature('below', 1, null, lowerId),
      pose: { kind: 'ground', world: { x, y: 0, z } },
    };
    const observer = direction === 'down' ? above : below;
    const visible = direction === 'down' ? below : above;
    const hidden = {
      ...visible,
      id: 'hidden-beyond-shaft',
      gridX: 0,
      gridY: 0,
      pose: { kind: 'ground', world: { x: 0.5, y: 0, z: 0.5 } },
    };
    const world = CampaignWorld.fromScene(prepared.scene, { ruleset: '2014', library });
    if (kind === 'trap-door') {
      expect(logicalPassageSight(world, observer, [visible, hidden])).toEqual([]);
      world.setDoorState(prepared.connections[0].passageId, { open: true });
    }
    const [sight] = logicalPassageSight(world, observer, [visible, hidden]);
    expect(sight).toBeDefined();
    expect(sight.opening.axis).toBe('y');
    expect(sight.creatures.map(({ id }) => id)).toEqual([visible.id]);
    expect(isLogicalPassageOpeningVisible({ world, observer, sight, three })).toBe(true);
    const geometry = buildLogicalPassageTerrainView({ world, observer, sight, three });
    try {
      const positions = geometry.getAttribute('position');
      if (direction === 'down') expect(positions.count).toBeGreaterThan(0);
      const eye = world.toCampaignPosition(observer.mapId, observer.pose.world);
      eye.y += 4;
      for (let index = 0; index < positions.count; index++) {
        const point = world.toCampaignPosition(observer.mapId, {
          x: positions.getX(index),
          y: positions.getY(index),
          z: positions.getZ(index),
        });
        const ratio = (sight.opening.plane - eye.y) / (point.y - eye.y);
        const acrossX = eye.x + (point.x - eye.x) * ratio;
        const acrossZ = eye.z + (point.z - eye.z) * ratio;
        expect(acrossX).toBeGreaterThanOrEqual(sight.opening.minX - 0.01);
        expect(acrossX).toBeLessThanOrEqual(sight.opening.maxX + 0.01);
        expect(acrossZ).toBeGreaterThanOrEqual(sight.opening.minZ - 0.01);
        expect(acrossZ).toBeLessThanOrEqual(sight.opening.maxZ + 0.01);
      }
    } finally {
      geometry.dispose();
    }
    if (direction === 'down') {
      const inside = {
        ...above,
        pose: { kind: 'flight', world: { x, y: -1, z } },
      };
      const [insideSight] = logicalPassageSight(world, inside, [below, hidden]);
      expect(insideSight).toBeDefined();
      expect(insideSight.creatures.map(({ id }) => id)).toEqual([below.id]);
      expect(
        isLogicalPassageOpeningVisible({ world, observer: inside, sight: insideSight, three })
      ).toBe(true);
      const insideGeometry = buildLogicalPassageTerrainView({
        world,
        observer: inside,
        sight: insideSight,
        three,
      });
      try {
        const positions = insideGeometry.getAttribute('position');
        expect(positions.count).toBeGreaterThan(0);
        for (let index = 0; index < positions.count; index++) {
          const point = world.toCampaignPosition(upperId, {
            x: positions.getX(index),
            y: positions.getY(index),
            z: positions.getZ(index),
          });
          expect(point.x).toBeGreaterThanOrEqual(insideSight.opening.minX - 0.01);
          expect(point.x).toBeLessThanOrEqual(insideSight.opening.maxX + 0.01);
          expect(point.z).toBeGreaterThanOrEqual(insideSight.opening.minZ - 0.01);
          expect(point.z).toBeLessThanOrEqual(insideSight.opening.maxZ + 0.01);
        }
      } finally {
        insideGeometry.dispose();
      }
      const outside = {
        ...inside,
        pose: { kind: 'flight', world: { x: 0.5, y: -1, z: 0.5 } },
      };
      expect(logicalPassageSight(world, outside, [below])).toEqual([]);
    } else {
      const inside = {
        ...below,
        pose: { kind: 'flight', world: { x, y: 1.5, z } },
      };
      const [insideSight] = logicalPassageSight(world, inside, [above]);
      expect(insideSight).toBeDefined();
      expect(insideSight.creatures.map(({ id }) => id)).toEqual([above.id]);
      expect(
        isLogicalPassageOpeningVisible({ world, observer: inside, sight: insideSight, three })
      ).toBe(true);
      const outside = {
        ...inside,
        pose: { kind: 'flight', world: { x: 0.5, y: 1.5, z: 0.5 } },
      };
      expect(logicalPassageSight(world, outside, [above])).toEqual([]);
    }
    const [currentSight] = logicalPassageSight(world, observer, [visible]);
    const sealed = world.save();
    const sealedUpper = sealed.maps.find(({ id }) => id === upperId);
    sealedUpper.terrain.geometry.volumes = sealedUpper.terrain.geometry.volumes.filter(
      ({ throughTerrain }) => !throughTerrain
    );
    world.acceptCheckpoint(sealed);
    expect(logicalPassageSight(world, observer, [visible])).toEqual([]);
    expect(() =>
      logicalPassageSight(world, observer, [visible], { fromSight: currentSight })
    ).toThrow(/interior changed/i);
  }
);

test.each(['door then shaft', 'shaft then door'])(
  'a sightline can cross a %s without revealing areas outside either opening',
  (order) => {
    const { world: initial, library, creature } = fixture();
    const empty = initial.save();
    empty.creatures = [];
    const plan = {
      version: 1,
      floors: [
        { id: 'lower', elevationFeet: 0 },
        { id: 'upper', elevationFeet: 5 },
      ],
      areas: [
        { id: 'a', floorId: 'upper', xFeet: 0, zFeet: 0, widthFeet: 20, depthFeet: 20 },
        { id: 'b', floorId: 'upper', xFeet: 25, zFeet: 0, widthFeet: 5, depthFeet: 20 },
        { id: 'c', floorId: 'lower', xFeet: 25, zFeet: 0, widthFeet: 5, depthFeet: 20 },
      ],
      connections: [
        {
          id: 'door',
          kind: 'door',
          ends: [
            { areaId: 'a', side: 'east', offsetFeet: 5 },
            { areaId: 'b', side: 'west', offsetFeet: 5 },
          ],
        },
        {
          id: 'shaft',
          kind: 'ladder',
          ends: ['b', 'c'].map((areaId) => ({ areaId, xFeet: 0, zFeet: 5 })),
        },
        { id: 'outside', kind: 'outside', ends: [{ areaId: 'c', side: 'west', offsetFeet: 5 }] },
      ],
    };
    const context = { ruleset: '2014', library };
    const prepared = prepareDungeonInteriorScene(empty, context, plan, {
      mapId: 'map-main',
      seed: 1,
    });
    const [entryId, middleId, lowerId] = prepared.areas.map(({ mapId }) => mapId);
    const middle = prepared.scene.maps.find(({ id }) => id === middleId);
    const hole = middle.terrain.geometry.volumes.find(({ throughTerrain }) => throughTerrain);
    const z = (hole.bounds.min.z + hole.bounds.max.z) / 10;
    const x = (hole.bounds.max.x - 0.1) / 5;
    const doorActor = {
      ...creature('door-actor', 3, null, entryId),
      pose: { kind: 'ground', world: { x: 3.9, y: 0, z } },
    };
    const shaftActor = {
      ...creature('shaft-actor', 0, null, lowerId),
      pose: { kind: 'ground', world: { x, y: 0, z } },
    };
    const observer = order === 'door then shaft' ? doorActor : shaftActor;
    const target = order === 'door then shaft' ? shaftActor : doorActor;
    const world = CampaignWorld.fromScene(prepared.scene, context);
    const doorId = prepared.connections.find(
      ({ connectionId }) => connectionId === 'door'
    ).passageId;
    world.setDoorState(doorId, { open: true });
    const first = logicalPassageSight(world, observer, [target]).find(
      ({ targetMapId }) => targetMapId === middleId
    );
    expect(first).toBeDefined();
    const [second] = logicalPassageSight(world, observer, [target], { fromSight: first });
    expect(second).toBeDefined();
    expect(second.creatures.map(({ id }) => id)).toEqual([target.id]);
    expect(second.openings.map(({ axis }) => axis === 'y')).toEqual(
      order === 'door then shaft' ? [false, true] : [true, false]
    );
    expect(isLogicalPassageOpeningVisible({ world, observer, sight: second, three })).toBe(true);
    const geometry = buildLogicalPassageTerrainView({ world, observer, sight: second, three });
    try {
      const positions = geometry.getAttribute('position');
      const eye = world.toCampaignPosition(observer.mapId, observer.pose.world);
      eye.y += 4;
      for (let index = 0; index < positions.count; index++) {
        const point = world.toCampaignPosition(observer.mapId, {
          x: positions.getX(index),
          y: positions.getY(index),
          z: positions.getZ(index),
        });
        let previous = 0;
        for (const opening of second.openings) {
          const ratio =
            (opening.plane - eye[opening.axis]) / (point[opening.axis] - eye[opening.axis]);
          expect(ratio).toBeGreaterThanOrEqual(previous - 0.001);
          expect(ratio).toBeLessThanOrEqual(1.001);
          if (opening.axis === 'y') {
            const x = eye.x + (point.x - eye.x) * ratio;
            const z = eye.z + (point.z - eye.z) * ratio;
            expect(x).toBeGreaterThanOrEqual(opening.minX - 0.01);
            expect(x).toBeLessThanOrEqual(opening.maxX + 0.01);
            expect(z).toBeGreaterThanOrEqual(opening.minZ - 0.01);
            expect(z).toBeLessThanOrEqual(opening.maxZ + 0.01);
          }
          previous = ratio;
        }
      }
    } finally {
      geometry.dispose();
    }
    world.setDoorState(doorId, { open: false });
    if (order === 'door then shaft')
      expect(logicalPassageSight(world, observer, [target])).toEqual([]);
    else {
      const shaft = logicalPassageSight(world, observer, [target]).find(
        ({ targetMapId }) => targetMapId === middleId
      );
      expect(logicalPassageSight(world, observer, [target], { fromSight: shaft })).toEqual([]);
    }
  }
);

test('aligned multi-floor shafts preserve ordered sight and terminate at the visited rooms', () => {
  const { world: initial, library, creature } = fixture();
  const empty = initial.save();
  empty.creatures = [];
  const plan = {
    version: 1,
    floors: [0, 10, 20].map((elevationFeet, index) => ({
      id: `floor-${index}`,
      elevationFeet,
    })),
    areas: [0, 1, 2].map((index) => ({
      id: `room-${index}`,
      floorId: `floor-${index}`,
      xFeet: 0,
      zFeet: 0,
      widthFeet: 15,
      depthFeet: 15,
    })),
    connections: [0, 1].map((index) => ({
      id: `shaft-${index}`,
      kind: 'rope',
      ends: [index, index + 1].map((number) => ({
        areaId: `room-${number}`,
        xFeet: 5,
        zFeet: 5,
      })),
    })),
  };
  const context = { ruleset: '2014', library };
  const prepared = prepareDungeonInteriorScene(empty, context, plan, {
    mapId: 'map-main',
    seed: 1,
  });
  const [lowerId, middleId, upperId] = prepared.areas.map(({ mapId }) => mapId);
  const upper = prepared.scene.maps.find(({ id }) => id === upperId);
  const hole = upper.terrain.geometry.volumes.find(({ throughTerrain }) => throughTerrain);
  const x = (hole.bounds.min.x + hole.bounds.max.x) / 10;
  const z = (hole.bounds.min.z + hole.bounds.max.z) / 10;
  const observer = {
    ...creature('observer', 1, null, upperId),
    pose: { kind: 'ground', world: { x: 1.5, y: 0, z: 1.5 } },
  };
  const target = {
    ...creature('target', 1, null, lowerId),
    pose: { kind: 'ground', world: { x, y: 0, z } },
  };
  const world = CampaignWorld.fromScene(prepared.scene, context);
  const [middle] = logicalPassageSight(world, observer, [target]);
  expect(middle.targetMapId).toBe(middleId);
  const [lower] = logicalPassageSight(world, observer, [target], { fromSight: middle });
  expect(lower.targetMapId).toBe(lowerId);
  expect(lower.creatures.map(({ id }) => id)).toEqual(['target']);
  expect(lower.openings.map(({ plane }) => plane)).toEqual([20, 10]);
  expect(logicalPassageSight(world, observer, [target], { fromSight: lower })).toEqual([]);
  const descending = {
    ...observer,
    pose: { kind: 'flight', world: { x, y: -3, z } },
  };
  const [insideMiddle] = logicalPassageSight(world, descending, [target]);
  const [insideLower] = logicalPassageSight(world, descending, [target], {
    fromSight: insideMiddle,
  });
  expect(insideLower.creatures.map(({ id }) => id)).toEqual(['target']);
  expect(
    isLogicalPassageOpeningVisible({ world, observer: descending, sight: insideMiddle, three })
  ).toBe(true);
  expect(
    isLogicalPassageOpeningVisible({ world, observer: descending, sight: insideLower, three })
  ).toBe(true);
  const highSide = hole.bounds.min.x > 7.5;
  const edgeFeet = highSide ? hole.bounds.min.x + 0.25 : hole.bounds.max.x - 0.25;
  const missed = {
    ...target,
    id: 'outside-near-opening',
    pose: { kind: 'ground', world: { x: edgeFeet / 5, y: 0, z } },
  };
  const [nearShaft] = logicalPassageSight(world, observer, [missed]);
  const [farShaft] = logicalPassageSight(world, observer, [missed], { fromSight: nearShaft });
  const point = farShaft.targetToVirtual(world.toCampaignPosition(lowerId, missed.pose.world));
  point.y += 4.5;
  expect(
    farShaft.clipPlanes.every(
      ({ normal, distance }) =>
        normal.x * point.x + normal.y * point.y + normal.z * point.z <= distance + 1e-6
    )
  ).toBe(false);
  expect(farShaft.creatures).toEqual([]);
  const beyondFeet = highSide ? hole.bounds.max.x + 0.5 : hole.bounds.min.x - 0.5;
  const behindRock = {
    ...target,
    id: 'outside-shaft',
    gridX: Math.floor(beyondFeet / 5),
    pose: { kind: 'ground', world: { x: beyondFeet / 5, y: 0, z } },
  };
  const [rockMiddle] = logicalPassageSight(world, observer, [behindRock]);
  const [rockLower] = logicalPassageSight(world, observer, [behindRock], { fromSight: rockMiddle });
  const behind = rockLower.targetToVirtual(
    world.toCampaignPosition(lowerId, behindRock.pose.world)
  );
  behind.y += 4.5;
  expect(
    rockLower.clipPlanes.every(
      ({ normal, distance }) =>
        normal.x * behind.x + normal.y * behind.y + normal.z * behind.z < distance - 1e-6
    )
  ).toBe(true);
  expect(rockLower.creatures).toEqual([]);
  const blocked = world.save();
  blocked.maps.find(({ id }) => id === middleId).terrain.sightBounds = [
    { min: { x: 1.5, y: 0.25, z: 1.5 }, max: { x: 1.8, y: 0.75, z: 1.8 } },
  ];
  world.acceptCheckpoint(blocked);
  const [blockedMiddle] = logicalPassageSight(world, observer, [target]);
  const [blockedLower] = logicalPassageSight(world, observer, [target], {
    fromSight: blockedMiddle,
  });
  expect(blockedLower.creatures).toEqual([]);
  const sealed = world.save();
  const sealedMiddle = sealed.maps.find(({ id }) => id === middleId);
  sealedMiddle.terrain.sightBounds = [];
  sealedMiddle.terrain.geometry.volumes = sealedMiddle.terrain.geometry.volumes.filter(
    ({ throughTerrain }) => !throughTerrain
  );
  world.acceptCheckpoint(sealed);
  const [insideSolid] = logicalPassageSight(world, descending, [target]);
  expect(insideSolid.creatures).toEqual([]);
  expect(
    isLogicalPassageOpeningVisible({ world, observer: descending, sight: insideSolid, three })
  ).toBe(false);
});

test.each([
  ['straight', 'east', 'west', 5, 5, 1, 1.5, 1.5, 0],
  ['around a corner', 'north', 'south', 15, 0, 2, 3, 2.5, 0],
  ['through a rotated room', 'east', 'west', 5, 5, 1, 1.5, 1.5, 1],
  ['through a reversed room', 'east', 'west', 5, 5, 1, 1.5, 1.5, 2],
  ['through a quarter-turned room', 'east', 'west', 5, 5, 1, 1.5, 1.5, 3],
])(
  'a sight beam reaches a second adjoining room %s through both openings',
  (_label, side, opposite, offset, targetOffset, targetX, targetZ, sourceZ, middleTurns) => {
    const { world: initial, library, creature } = fixture();
    const empty = initial.save();
    empty.creatures = [];
    const plan = {
      version: 1,
      floors: [{ id: 'floor', elevationFeet: 0 }],
      areas: [
        { id: 'a', floorId: 'floor', xFeet: 0, zFeet: 0, widthFeet: 20, depthFeet: 20 },
        { id: 'b', floorId: 'floor', xFeet: 35, zFeet: 0, widthFeet: 20, depthFeet: 20 },
        { id: 'c', floorId: 'floor', xFeet: 70, zFeet: 0, widthFeet: 20, depthFeet: 20 },
      ],
      connections: [
        {
          id: 'first',
          kind: 'passage',
          ends: [
            { areaId: 'a', side: 'east', offsetFeet: 5 },
            { areaId: 'b', side: 'west', offsetFeet: 5 },
          ],
        },
        {
          id: 'second',
          kind: 'passage',
          ends: [
            { areaId: 'b', side, offsetFeet: offset },
            { areaId: 'c', side: opposite, offsetFeet: targetOffset },
          ],
        },
      ],
    };
    if (_label === 'straight')
      plan.connections.push({
        id: 'cycle',
        kind: 'passage',
        ends: [
          { areaId: 'c', side: 'south', offsetFeet: 5 },
          { areaId: 'a', side: 'north', offsetFeet: 5 },
        ],
      });
    const prepared = prepareDungeonInteriorScene(empty, { ruleset: '2014', library }, plan, {
      mapId: 'map-main',
      seed: 1,
    });
    if (middleTurns) {
      delete prepared.scene.interiorLayouts;
      prepared.scene.maps.find(({ id }) => id === prepared.areas[1].mapId).quarterTurns =
        middleTurns;
    }
    const world = CampaignWorld.fromScene(prepared.scene, { ruleset: '2014', library });
    const observer = {
      ...creature('hero', 2),
      gridY: Math.floor(sourceZ),
      pose: { kind: 'ground', world: { x: 2.5, y: 0, z: sourceZ } },
    };
    const target = {
      ...creature('target', targetX, null, prepared.areas[2].mapId),
      gridY: Math.floor(targetZ),
      pose: { kind: 'ground', world: { x: targetX + 0.5, y: 0, z: targetZ } },
    };
    const [first] = logicalPassageSight(world, observer, [target]);
    expect(isLogicalPassageOpeningVisible({ world, observer, sight: first, three })).toBe(true);
    const [second] = logicalPassageSight(world, observer, [target], { fromSight: first });
    expect(second).toBeDefined();
    expect(second.creatures.map(({ id }) => id)).toEqual(['target']);
    expect(isLogicalPassageOpeningVisible({ world, observer, sight: second, three })).toBe(true);
    expect(logicalPassageSight(world, observer, [target], { fromSight: second })).toEqual([]);
    const geometry = buildLogicalPassageTerrainView({ world, observer, sight: second, three });
    try {
      const positions = geometry.getAttribute('position');
      expect(positions.count).toBeGreaterThan(0);
      const eye = world.toCampaignPosition(observer.mapId, observer.pose.world);
      eye.y += 4;
      for (let index = 0; index < positions.count; index++) {
        const point = world.toCampaignPosition(observer.mapId, {
          x: positions.getX(index),
          y: positions.getY(index),
          z: positions.getZ(index),
        });
        let previous = 0;
        for (const opening of second.openings) {
          const ratio =
            (opening.plane - eye[opening.axis]) / (point[opening.axis] - eye[opening.axis]);
          const along = eye[opening.along] + (point[opening.along] - eye[opening.along]) * ratio;
          const height = eye.y + (point.y - eye.y) * ratio;
          expect(ratio).toBeGreaterThanOrEqual(previous - 0.001);
          expect(ratio).toBeLessThanOrEqual(1.001);
          expect(along).toBeGreaterThanOrEqual(opening.minAlong - 0.01);
          expect(along).toBeLessThanOrEqual(opening.maxAlong + 0.01);
          expect(height).toBeGreaterThanOrEqual(opening.floor - 0.01);
          expect(height).toBeLessThanOrEqual(opening.floor + 8.01);
          previous = ratio;
        }
      }
    } finally {
      geometry.dispose();
    }
    if (_label === 'straight') {
      const changed = world.save();
      changed.maps.find(({ id }) => id === prepared.areas[1].mapId).terrain.heights[0][0] = 1;
      world.acceptCheckpoint(changed);
      expect(() => logicalPassageSight(world, observer, [target], { fromSight: first })).toThrow(
        /interior changed/i
      );
    }
  }
);

test.each([
  ['north', 'south', [1.5, 0.5], [1.5, 2.5]],
  ['east', 'west', [3.5, 1.5], [1.5, 1.5]],
  ['south', 'north', [1.5, 3.5], [1.5, 1.5]],
  ['west', 'east', [0.5, 1.5], [2.5, 1.5]],
])(
  'logical %s sight aligns and clips the opposite wall',
  (side, opposite, sourcePos, targetPos) => {
    const { world: initial, library, creature } = fixture();
    const empty = initial.save();
    empty.creatures = [];
    const plan = {
      version: 1,
      floors: [{ id: 'floor', elevationFeet: 0 }],
      areas: [
        { id: 'a', floorId: 'floor', xFeet: 10, zFeet: 10, widthFeet: 20, depthFeet: 20 },
        { id: 'b', floorId: 'floor', xFeet: 70, zFeet: 80, widthFeet: 20, depthFeet: 20 },
      ],
      connections: [
        {
          id: 'passage',
          kind: 'passage',
          ends: [
            { areaId: 'a', side, offsetFeet: 5 },
            { areaId: 'b', side: opposite, offsetFeet: 5 },
          ],
        },
      ],
    };
    const prepared = prepareDungeonInteriorScene(empty, { ruleset: '2014', library }, plan, {
      mapId: 'map-main',
      seed: 1,
    });
    const world = CampaignWorld.fromScene(prepared.scene, { ruleset: '2014', library });
    const observer = {
      ...creature('hero', 0),
      pose: { kind: 'ground', world: { x: sourcePos[0], y: 0, z: sourcePos[1] } },
    };
    const target = {
      ...creature('target', 0, null, prepared.areas[1].mapId),
      pose: { kind: 'ground', world: { x: targetPos[0], y: 0, z: targetPos[1] } },
    };
    const [sight] = logicalPassageSight(world, observer, [target]);
    expect(sight.creatures.map(({ id }) => id)).toEqual(['target']);
    const geometry = buildLogicalPassageTerrainView({ world, observer, sight, three });
    try {
      const positions = geometry.getAttribute('position');
      expect(positions.count).toBeGreaterThan(0);
      const eye = world.toCampaignPosition(observer.mapId, observer.pose.world);
      eye.y += 4;
      for (let index = 0; index < positions.count; index++) {
        const point = world.toCampaignPosition(observer.mapId, {
          x: positions.getX(index),
          y: positions.getY(index),
          z: positions.getZ(index),
        });
        const ratio =
          (sight.opening.plane - eye[sight.opening.axis]) /
          (point[sight.opening.axis] - eye[sight.opening.axis]);
        const along =
          eye[sight.opening.along] +
          (point[sight.opening.along] - eye[sight.opening.along]) * ratio;
        expect(along).toBeGreaterThanOrEqual(sight.opening.minAlong - 0.01);
        expect(along).toBeLessThanOrEqual(sight.opening.maxAlong + 0.01);
      }
    } finally {
      geometry.dispose();
    }
  }
);

test('only adjacent openings with the same destination alignment and height share a sight beam', () => {
  const { world: initial, library, creature } = fixture();
  const empty = initial.save();
  empty.creatures = [];
  const plan = {
    version: 1,
    floors: [{ id: 'floor', elevationFeet: 0 }],
    areas: [
      { id: 'a', floorId: 'floor', xFeet: 0, zFeet: 0, widthFeet: 20, depthFeet: 20 },
      { id: 'b', floorId: 'floor', xFeet: 35, zFeet: 0, widthFeet: 20, depthFeet: 20 },
    ],
    connections: [
      [0, 5],
      [5, 0],
      [10, 10],
      [15, 15],
    ].map(([first, second], index) => ({
      id: `passage-${index}`,
      kind: 'passage',
      ends: [
        { areaId: 'a', side: 'east', offsetFeet: first },
        { areaId: 'b', side: 'west', offsetFeet: second },
      ],
    })),
  };
  const prepared = prepareDungeonInteriorScene(empty, { ruleset: '2014', library }, plan, {
    mapId: 'map-main',
    seed: 1,
  });
  const world = CampaignWorld.fromScene(prepared.scene, { ruleset: '2014', library });
  const observer = creature('hero', 2);
  const views = logicalPassageSight(world, observer, []);
  expect(views).toHaveLength(3);
  expect(
    views.map(({ opening }) => opening.maxAlong - opening.minAlong).sort((a, b) => a - b)
  ).toEqual([5, 5, 10]);

  const changed = world.save();
  changed.maps[0].terrain.heights[3][3] = 1;
  world.acceptCheckpoint(changed);
  expect(logicalPassageSight(world, observer, [])).toHaveLength(4);
  changed.maps[0].terrain.heights[3][3] = 0;
  changed.maps.find(({ id }) => id === prepared.areas[1].mapId).terrain.heights[3][0] = 1;
  world.acceptCheckpoint(changed);
  expect(logicalPassageSight(world, observer, [])).toHaveLength(4);
});

test('planned natural passages reveal a clipped view using the actual cavern floor height', () => {
  const { world: initial, library, creature } = fixture();
  const empty = initial.save();
  empty.creatures = [];
  const plan = {
    version: 1,
    floors: [{ id: 'floor', elevationFeet: 0 }],
    areas: [
      { id: 'a', floorId: 'floor', xFeet: 0, zFeet: 0, widthFeet: 20, depthFeet: 20 },
      { id: 'b', floorId: 'floor', xFeet: 40, zFeet: 0, widthFeet: 20, depthFeet: 20 },
    ],
    connections: [
      {
        id: 'passage',
        kind: 'passage',
        ends: [
          { areaId: 'a', side: 'east', offsetFeet: 5 },
          { areaId: 'b', side: 'west', offsetFeet: 5 },
        ],
      },
    ],
  };
  const prepared = prepareDungeonInteriorScene(empty, { ruleset: '2014', library }, plan, {
    mapId: 'map-main',
    seed: 1,
    biomeKey: 'cavern',
  });
  const world = CampaignWorld.fromScene(prepared.scene, { ruleset: '2014', library });
  const floor =
    world.getMap('map-main').terrain.heights[1][3] *
    world.getMap('map-main').terrain.worldElevationUnit;
  const observer = {
    ...creature('hero', 3),
    pose: { kind: 'ground', world: { x: 3.5, y: floor, z: 1.5 } },
  };
  const target = {
    ...creature('target', 1, null, prepared.areas[1].mapId),
    pose: { kind: 'ground', world: { x: 1.5, y: floor, z: 1.5 } },
  };
  const [sight] = logicalPassageSight(world, observer, [target]);
  expect(sight.creatures.map(({ id }) => id)).toEqual(['target']);
  const geometry = buildLogicalPassageTerrainView({ world, observer, sight, three });
  try {
    expect(geometry.getAttribute('position').count).toBeGreaterThan(0);
  } finally {
    geometry.dispose();
  }
});

test.each([1, 2, 3])('outside map rotation %i preserves logical sight and blockers', (turns) => {
  const { world: initial, library, creature } = fixture();
  const empty = initial.save();
  empty.creatures = [];
  const plan = {
    version: 1,
    floors: [{ id: 'floor', elevationFeet: 0 }],
    areas: [{ id: 'a', floorId: 'floor', xFeet: 0, zFeet: 0, widthFeet: 20, depthFeet: 20 }],
    connections: [
      { id: 'exit', kind: 'outside', ends: [{ areaId: 'a', side: 'east', offsetFeet: 5 }] },
    ],
  };
  const prepared = prepareDungeonInteriorScene(empty, { ruleset: '2014', library }, plan, {
    mapId: 'map-main',
    seed: 1,
  });
  const targetId = prepared.outsideMaps[0];
  prepared.scene.maps.find(({ id }) => id === targetId).quarterTurns = turns;
  const world = CampaignWorld.fromScene(prepared.scene, { ruleset: '2014', library });
  const observer = {
    ...creature('hero', 3),
    pose: { kind: 'ground', world: { x: 3.5, y: 0, z: 1.5 } },
  };
  const target = creature('target', 1, null, targetId);
  const [sight] = logicalPassageSight(world, observer, [target]);
  expect(sight.creatures.map(({ id }) => id)).toEqual(['target']);
  const geometry = buildLogicalPassageTerrainView({ world, observer, sight, three });
  try {
    expect(geometry.getAttribute('position').count).toBeGreaterThan(0);
  } finally {
    geometry.dispose();
  }
  const blocked = world.save();
  blocked.maps.find(({ id }) => id === targetId).terrain.sightBounds = [
    { min: { x: 0.8, y: 0, z: 1.1 }, max: { x: 1.1, y: 2, z: 1.9 } },
  ];
  world.acceptCheckpoint(blocked);
  expect(logicalPassageSight(world, observer, [target])[0].creatures).toEqual([]);
  const curved = new TerrainGeometry({
    widthFeet: 25,
    depthFeet: 25,
    getTerrainHeightFeet: () => 0,
  });
  curved.addSolid({
    id: 'curved-obstruction',
    bounds: { min: { x: 4, y: 0, z: 5 }, max: { x: 6, y: 10, z: 10 } },
    shape: { kind: 'ellipsoid' },
  });
  const rounded = world.save();
  const map = rounded.maps.find(({ id }) => id === targetId);
  map.terrain.sightBounds = [];
  map.terrain.geometry = curved.save();
  world.acceptCheckpoint(rounded);
  expect(logicalPassageSight(world, observer, [target])[0].creatures).toEqual([]);
});

test.each([0, 1, 2, 3])(
  'an observer on an outside map rotated %i sees back through an open planned entrance',
  (turns) => {
    const { world: initial, library, creature } = fixture();
    const empty = initial.save();
    empty.creatures = [];
    const plan = {
      version: 1,
      floors: [{ id: 'floor', elevationFeet: 0 }],
      areas: [
        { id: 'a', floorId: 'floor', xFeet: 0, zFeet: 0, widthFeet: 20, depthFeet: 20 },
        { id: 'b', floorId: 'floor', xFeet: 35, zFeet: 0, widthFeet: 20, depthFeet: 20 },
      ],
      connections: [
        { id: 'exit', kind: 'outside', ends: [{ areaId: 'a', side: 'east', offsetFeet: 5 }] },
        {
          id: 'inner',
          kind: 'passage',
          ends: [
            { areaId: 'a', side: 'west', offsetFeet: 5 },
            { areaId: 'b', side: 'east', offsetFeet: 5 },
          ],
        },
      ],
    };
    const prepared = prepareDungeonInteriorScene(empty, { ruleset: '2014', library }, plan, {
      mapId: 'map-main',
      seed: 1,
    });
    const outsideId = prepared.outsideMaps[0];
    prepared.scene.maps.find(({ id }) => id === outsideId).quarterTurns = turns;
    const world = CampaignWorld.fromScene(prepared.scene, { ruleset: '2014', library });
    const observer = creature('hero', 1, null, outsideId);
    const target = creature('target', 2);
    const distant = creature('distant', 2, null, prepared.areas[1].mapId);
    const [sight] = logicalPassageSight(world, observer, [target, distant]);
    expect(sight).toBeDefined();
    expect(sight.creatures.map(({ id }) => id)).toEqual(['target']);
    expect(isLogicalPassageOpeningVisible({ world, observer, sight, three })).toBe(true);
    const [second] = logicalPassageSight(world, observer, [target, distant], { fromSight: sight });
    expect(second.creatures.map(({ id }) => id)).toEqual(['distant']);
    expect(isLogicalPassageOpeningVisible({ world, observer, sight: second, three })).toBe(true);
    const geometry = buildLogicalPassageTerrainView({ world, observer, sight: second, three });
    try {
      const positions = geometry.getAttribute('position');
      expect(positions.count).toBeGreaterThan(0);
      const eye = world.toCampaignPosition(observer.mapId, observer.pose.world);
      eye.y += 4;
      for (let index = 0; index < positions.count; index++) {
        const point = world.toCampaignPosition(observer.mapId, {
          x: positions.getX(index),
          y: positions.getY(index),
          z: positions.getZ(index),
        });
        for (const opening of second.openings) {
          const ratio =
            (opening.plane - eye[opening.axis]) / (point[opening.axis] - eye[opening.axis]);
          const along = eye[opening.along] + (point[opening.along] - eye[opening.along]) * ratio;
          expect(along).toBeGreaterThanOrEqual(opening.minAlong - 0.01);
          expect(along).toBeLessThanOrEqual(opening.maxAlong + 0.01);
        }
      }
    } finally {
      geometry.dispose();
    }
  }
);

test('legacy non-planned logical links do not gain an unrequested outside preview', () => {
  const { world, creature } = fixture();
  world.addLocation({
    id: 'legacy-location',
    name: 'Legacy area',
    map: { ...world.getMap('map-main'), id: 'legacy-map', name: 'Legacy area' },
  });
  world.addLogicalPassage({
    version: 2,
    id: 'legacy-passage',
    kind: 'chamber',
    ends: [
      { mapId: 'map-main', side: 'east', offsetFeet: 5 },
      { mapId: 'legacy-map', side: 'west', offsetFeet: 5 },
    ],
  });
  expect(logicalPassageSight(world, creature('hero', 2), [])).toEqual([]);
});

test('no assigned creature means no creature locations are disclosed', () => {
  const { options } = fixture();
  expect(playerCreatureVisibility({ ...options, ownedIds: [] })).toEqual({
    observer: null,
    observers: [],
    visible: [],
  });
});

test('an arbitrary enemy or unpublished-map observer cannot be selected', () => {
  const { options } = fixture();
  expect(() => playerCreatureVisibility({ ...options, observerTokenId: 'hidden' })).toThrow(
    'assigned creature'
  );
  expect(() =>
    playerCreatureVisibility({ ...options, publishedIds: [], observerTokenId: 'hero' })
  ).toThrow('assigned');
});

test('published-map browsing never changes the observer or reveals unpublished creatures', () => {
  const { options, world, map, creature } = fixture();
  world.addMap({
    ...map,
    id: 'private-map',
    name: 'Private map',
    originFeet: { x: 100, y: 0, z: 0 },
  });
  options.creatures.push(creature('private-token', 1, null, 'private-map'));
  const result = playerCreatureVisibility(options);
  expect(result.observer.id).toBe('hero');
  expect(result.visible.map(({ id }) => id)).not.toContain('private-token');
});

test('a solid upper floor blocks sight to its creature while an open sight line stays visible', () => {
  const { options, world, map, creature } = fixture();
  world.addMap({
    ...map,
    id: 'upper',
    name: 'Upper floor',
    base: 'floor',
    originFeet: { x: 0, y: 10, z: 0 },
  });
  options.publishedIds.push('upper');
  options.creatures.push(creature('upstairs', 0, null, 'upper'));
  expect(playerCreatureVisibility(options).visible.map(({ id }) => id)).toEqual([
    'hero',
    'near',
    'hidden',
  ]);
});

test('persisted opaque tree bounds obstruct physical vision at their real height', () => {
  const { options, world } = fixture();
  const saved = world.save();
  saved.maps[0].terrain.sightBounds = [
    {
      min: { x: 2.4, y: 0, z: 1.2 },
      max: { x: 2.6, y: 4, z: 1.8 },
    },
  ];
  world.acceptCheckpoint(saved);
  expect(playerCreatureVisibility(options).visible.map(({ id }) => id)).toEqual(['hero', 'near']);
  saved.maps[0].terrain.sightBounds[0].min.y = 2;
  world.acceptCheckpoint(saved);
  expect(playerCreatureVisibility(options).visible.map(({ id }) => id)).toContain('hidden');
});

test('a physical opening reveals its sight line without revealing creatures behind the wall beside it', () => {
  const { options, world } = fixture();
  const geometry = new TerrainGeometry({
    widthFeet: 25,
    depthFeet: 25,
    getTerrainHeightFeet: () => 0,
  });
  geometry.addSolid({
    id: 'wall',
    bounds: { min: { x: 12, y: 0, z: 0 }, max: { x: 13, y: 15, z: 25 } },
  });
  geometry.carve({
    id: 'window',
    bounds: { min: { x: 12, y: 2, z: 7 }, max: { x: 13, y: 6, z: 8 } },
  });
  const saved = world.save();
  saved.maps[0].terrain.geometry = geometry.save();
  world.acceptCheckpoint(saved);
  expect(playerCreatureVisibility(options).visible.map(({ id }) => id)).toContain('hidden');
  options.creatures.find(({ id }) => id === 'hidden').pose.world.z = 3.5;
  expect(playerCreatureVisibility(options).visible.map(({ id }) => id)).not.toContain('hidden');
});

test('uncaptured tree bounds fail explicitly instead of granting clear sight', () => {
  const { options, world } = fixture();
  const saved = world.save();
  saved.maps[0].terrain.placeables.push({
    type: 'plant',
    placeableId: 'tree-oak',
    gridX: 2,
    gridY: 1,
    persistedScale: { x: 1, y: 1, z: 1 },
  });
  world.acceptCheckpoint(saved);
  expect(() => playerCreatureVisibility(options)).toThrow('require captured physical sight bounds');
});

test('malformed physical sight bounds cannot be accepted as a campaign checkpoint', () => {
  const { world } = fixture();
  const saved = world.save();
  saved.maps[0].terrain.sightBounds = [
    {
      min: { x: 2, y: 0, z: 1 },
      max: { x: 1, y: 5, z: 2 },
    },
  ];
  expect(() => world.acceptCheckpoint(saved)).toThrow('physical sight bounds');
});
