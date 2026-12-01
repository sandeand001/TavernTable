import CampaignWorld from '../../../src/campaigns/CampaignWorld.js';
import { prepareDungeonInteriorScene } from '../../../src/campaigns/InteriorDungeonAssembly.js';
import { prepareDungeonInteriorEdit } from '../../../src/campaigns/InteriorDungeonEditing.js';
import { CharacterLibrary } from '../../../src/entities/characters/CharacterLibrary.js';
import { sceneState } from '../../helpers/sceneState.js';
import { createInteriorAreaTerrain } from '../../../src/campaigns/InteriorAreaTerrain.js';

function fixture() {
  const library = new CharacterLibrary({ ruleset: '2014', catalog: [], storage: localStorage });
  const context = { ruleset: '2014', library };
  const original = sceneState();
  original.creatures = [];
  original.terrain.heights = original.terrain.heights.map((row) => row.map(() => 0));
  const source = CampaignWorld.fromScene(original, context).save();
  const plan = {
    version: 1,
    floors: [{ id: 'floor', elevationFeet: 0 }],
    areas: [
      { id: 'a', floorId: 'floor', xFeet: 0, zFeet: 0, widthFeet: 5, depthFeet: 10 },
      { id: 'b', floorId: 'floor', xFeet: 15, zFeet: 0, widthFeet: 10, depthFeet: 10 },
    ],
    connections: [
      {
        id: 'door',
        kind: 'door',
        ends: [
          { areaId: 'a', side: 'east', offsetFeet: 0 },
          { areaId: 'b', side: 'west', offsetFeet: 0 },
        ],
      },
    ],
  };
  const result = prepareDungeonInteriorScene(source, context, plan, { mapId: 'map-main', seed: 1 });
  return { ...result, context, plan, layoutId: result.scene.interiorLayouts[0].id };
}

test('moving an occupied room changes only its diagram position', () => {
  const f = fixture();
  f.scene.creatures.push({
    ...sceneState().creatures[0],
    mapId: 'map-main',
    gridX: 0,
    gridY: 0,
    pose: { kind: 'ground', world: { x: 0.5, y: 0, z: 0.5 } },
  });
  const before = JSON.parse(JSON.stringify(f.scene));
  const next = JSON.parse(JSON.stringify(f.plan));
  next.areas[0].xFeet = 5;
  const result = prepareDungeonInteriorEdit(f.scene, f.context, f.layoutId, next);
  expect(result.interiorLayouts[0].plan).toEqual(next);
  expect(result.maps).toEqual(before.maps);
  expect(result.creatures).toEqual(before.creatures);
  expect(f.scene).toEqual(before);
});

test('changing a room shape regenerates its walls only when the room is safely empty', () => {
  const f = fixture();
  const next = JSON.parse(JSON.stringify(f.plan));
  next.areas[0].shape = {
    parts: [{ kind: 'rectangle', xFeet: 0, zFeet: 0, widthFeet: 5, depthFeet: 10 }],
  };
  const before = JSON.parse(JSON.stringify(f.scene));
  const edited = prepareDungeonInteriorEdit(f.scene, f.context, f.layoutId, next);
  expect(edited.maps[0].grid.interiorMask).toEqual(before.maps[0].grid.interiorMask);
  expect(CampaignWorld.fromScene(edited, f.context).save().interiorLayouts[0].plan).toEqual(next);
  expect(f.scene).toEqual(before);

  const occupied = JSON.parse(JSON.stringify(before));
  occupied.creatures.push({
    ...sceneState().creatures[0],
    mapId: 'map-main',
    gridX: 0,
    gridY: 0,
    pose: { kind: 'ground', world: { x: 0.5, y: 0, z: 0.5 } },
  });
  const original = JSON.parse(JSON.stringify(occupied));
  expect(() => prepareDungeonInteriorEdit(occupied, f.context, f.layoutId, next)).toThrow(
    /creature/i
  );
  expect(occupied).toEqual(original);
});

test.each([8, 9, 10, 11, 12, 13])(
  'upgrading a version-%s shaped cavern preserves its layout and safeguards',
  (version) => {
    const f = fixture();
    const original = sceneState();
    original.creatures = [];
    original.terrain.heights = original.terrain.heights.map((row) => row.map(() => 0));
    const source = CampaignWorld.fromScene(original, f.context).save();
    const plan = {
      version: 1,
      floors: [{ id: 'floor', elevationFeet: 0 }],
      areas: [
        {
          id: 'shaped',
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
        },
        { id: 'other', floorId: 'floor', xFeet: 75, zFeet: 0, widthFeet: 20, depthFeet: 20 },
      ],
      connections: [
        {
          id: 'passage',
          kind: 'passage',
          ends: [
            { areaId: 'shaped', side: 'east', offsetFeet: 5 },
            { areaId: 'other', side: 'west', offsetFeet: 5 },
          ],
        },
      ],
    };
    const prepared = prepareDungeonInteriorScene(source, f.context, plan, {
      mapId: 'map-main',
      biomeKey: 'cavern',
      seed: 42,
    });
    const layout = prepared.scene.interiorLayouts[0];
    const shaped = prepared.scene.maps.find(({ id }) => id === 'map-main');
    const legacy = createInteriorAreaTerrain(plan, 'shaped', {
      biomeKey: 'cavern',
      seed: shaped.terrain.seed,
      recipeVersion: version,
      feetPerLevel: (shaped.terrain.worldElevationUnit * 5) / shaped.grid.tileWorldSize,
      connectorFixtureVersion: layout.connectorFixtureVersion,
    });
    Object.assign(shaped.terrain, legacy);
    delete shaped.grid.interiorMask;
    delete shaped.grid.exteriorWalls;
    const before = JSON.parse(JSON.stringify(prepared.scene));
    const unchanged = prepareDungeonInteriorEdit(before, f.context, layout.id, plan);
    expect(unchanged.maps[0].terrain.cavern.version).toBe(version);
    const upgraded = prepareDungeonInteriorEdit(before, f.context, layout.id, plan, {
      upgradeShapedCaverns: true,
    });
    expect(upgraded.maps[0].terrain.cavern.version).toBe(14);
    expect(new Set(upgraded.maps[0].terrain.heights.flat()).size).toBeGreaterThan(1);
    expect(upgraded.maps[1]).toEqual(before.maps[1]);
    expect(upgraded.logicalPassages).toEqual(before.logicalPassages);
    expect(upgraded.interiorLayouts[0].plan).toEqual(plan);
    expect(before).toEqual(prepared.scene);
    expect(() => CampaignWorld.fromScene(upgraded, f.context)).not.toThrow();

    const authored = JSON.parse(JSON.stringify(before));
    authored.maps[0].terrain.heights[2][2] += 1;
    expect(() =>
      prepareDungeonInteriorEdit(authored, f.context, layout.id, plan, {
        upgradeShapedCaverns: true,
      })
    ).toThrow(/authored content/i);
    const occupied = JSON.parse(JSON.stringify(before));
    occupied.creatures.push({
      ...sceneState().creatures[0],
      mapId: 'map-main',
      gridX: 0,
      gridY: 0,
      pose: { kind: 'ground', world: { x: 0.5, y: -2.4, z: 0.5 } },
    });
    expect(() =>
      prepareDungeonInteriorEdit(occupied, f.context, layout.id, plan, {
        upgradeShapedCaverns: true,
      })
    ).toThrow(/creature/i);
  }
);

test('adding, moving, changing direction and removing a portal preserves other passages', () => {
  const f = fixture();
  const next = JSON.parse(JSON.stringify(f.plan));
  next.connections.push({
    id: 'portal',
    kind: 'portal',
    oneWay: false,
    ends: [
      { areaId: 'b', xFeet: 0, zFeet: 5 },
      { areaId: 'b', xFeet: 5, zFeet: 5 },
    ],
  });
  const added = prepareDungeonInteriorEdit(f.scene, f.context, f.layoutId, next);
  const mapping = added.interiorLayouts[0].connections.find(
    ({ connectionId }) => connectionId === 'portal'
  );
  expect(mapping).toBeDefined();
  expect(
    added.interiorLayouts[0].connections.find(({ connectionId }) => connectionId === 'door')
      .passageId
  ).toBe(f.connections[0].passageId);
  const changed = JSON.parse(JSON.stringify(next));
  changed.connections[1].oneWay = true;
  changed.connections[1].ends[1].zFeet = 0;
  const edited = prepareDungeonInteriorEdit(added, f.context, f.layoutId, changed);
  const passage = edited.logicalPassages.find(({ id }) => id === mapping.passageId);
  expect(passage).toMatchObject({ bidirectional: false, ends: [{}, { zFeet: 0 }] });
  expect(
    edited.interiorLayouts[0].connections.find(({ connectionId }) => connectionId === 'portal')
      .passageId
  ).toBe(mapping.passageId);
  const removedPlan = JSON.parse(JSON.stringify(changed));
  removedPlan.connections.pop();
  const removed = prepareDungeonInteriorEdit(edited, f.context, f.layoutId, removedPlan);
  expect(removed.logicalPassages.some(({ id }) => id === mapping.passageId)).toBe(false);
  expect(removed.interiorLayouts[0].connections).toEqual(f.scene.interiorLayouts[0].connections);
});

test('editing or removing an outside portal retains its existing outside map', () => {
  const f = fixture();
  const plan = JSON.parse(JSON.stringify(f.plan));
  plan.connections.push({
    id: 'outside-portal',
    kind: 'portal',
    oneWay: true,
    ends: [
      { areaId: 'b', xFeet: 5, zFeet: 5 },
      { outside: true, gridSize: { cols: 5, rows: 5 }, xFeet: 10, zFeet: 15 },
    ],
  });
  const created = prepareDungeonInteriorEdit(f.scene, f.context, f.layoutId, plan);
  const outsideId = created.interiorLayouts[0].outsideMaps[0];
  const outsideBefore = JSON.parse(JSON.stringify(created.maps.find(({ id }) => id === outsideId)));
  const reversedPlan = JSON.parse(JSON.stringify(plan));
  reversedPlan.connections[1].ends.reverse();
  const reversed = prepareDungeonInteriorEdit(created, f.context, f.layoutId, reversedPlan);
  expect(reversed.interiorLayouts[0].outsideMaps).toEqual([outsideId]);
  expect(
    CampaignWorld.fromScene(reversed, f.context)
      .getLogicalPassages(outsideId)
      .some(({ kind }) => kind === 'portal')
  ).toBe(true);
  const changedPlan = JSON.parse(JSON.stringify(reversedPlan));
  changedPlan.connections[1].oneWay = false;
  const changed = prepareDungeonInteriorEdit(reversed, f.context, f.layoutId, changedPlan);
  expect(changed.interiorLayouts[0].outsideMaps).toEqual([outsideId]);
  expect(changed.maps.find(({ id }) => id === outsideId)).toEqual(outsideBefore);
  expect(
    CampaignWorld.fromScene(changed, f.context)
      .getLogicalPassages(outsideId)
      .some(({ kind }) => kind === 'portal')
  ).toBe(true);
  changedPlan.connections.pop();
  const removed = prepareDungeonInteriorEdit(changed, f.context, f.layoutId, changedPlan);
  expect(removed.interiorLayouts[0].outsideMaps).toEqual([]);
  expect(removed.maps.find(({ id }) => id === outsideId)).toEqual(outsideBefore);
});

test('changing only a floor planning size preserves occupied rooms and survives reopening', () => {
  const f = fixture();
  f.scene.creatures.push({
    ...sceneState().creatures[0],
    mapId: 'map-main',
    gridX: 0,
    gridY: 0,
    pose: { kind: 'ground', world: { x: 0.5, y: 0, z: 0.5 } },
  });
  const next = JSON.parse(JSON.stringify(f.plan));
  next.floors[0].gridSize = { cols: 10, rows: 8 };
  const edited = prepareDungeonInteriorEdit(f.scene, f.context, f.layoutId, next);
  expect(edited.maps).toEqual(f.scene.maps);
  expect(edited.creatures).toEqual(f.scene.creatures);
  expect(CampaignWorld.fromScene(edited, f.context).save().interiorLayouts[0].plan).toEqual(next);
});

test('a room can be reclassified as a hallway without changing its map or occupants', () => {
  const f = fixture();
  f.scene.creatures.push({
    ...sceneState().creatures[0],
    mapId: f.areas[1].mapId,
  });
  const before = JSON.parse(JSON.stringify(f.scene));
  const next = JSON.parse(JSON.stringify(f.plan));
  next.areas[1].kind = 'corridor';
  const result = prepareDungeonInteriorEdit(f.scene, f.context, f.layoutId, next);
  expect(result.interiorLayouts[0].plan.areas[1].kind).toBe('corridor');
  expect(result.maps).toEqual(before.maps);
  expect(result.creatures).toEqual(before.creatures);
});

test('changing one empty room biome preserves the other room and its passage identity', () => {
  const f = fixture();
  const next = JSON.parse(JSON.stringify(f.plan));
  next.areas[1].biomeKey = 'cavern';
  const before = JSON.parse(JSON.stringify(f.scene));
  const edited = prepareDungeonInteriorEdit(f.scene, f.context, f.layoutId, next);
  expect(f.scene).toEqual(before);
  expect(edited.maps.find(({ id }) => id === f.areas[0].mapId)).toEqual(before.maps[0]);
  expect(edited.maps.find(({ id }) => id === f.areas[1].mapId).terrain.biome).toBe('cavern');
  expect(edited.interiorLayouts[0].connections).toEqual(before.interiorLayouts[0].connections);
  expect(CampaignWorld.fromScene(edited, f.context).save().interiorLayouts[0].plan).toEqual(next);

  const occupied = JSON.parse(JSON.stringify(before));
  occupied.creatures.push({
    ...sceneState().creatures[0],
    mapId: f.areas[1].mapId,
    gridX: 0,
    gridY: 0,
    pose: { kind: 'ground', world: { x: 0.5, y: 0, z: 0.5 } },
  });
  const original = JSON.parse(JSON.stringify(occupied));
  expect(() => prepareDungeonInteriorEdit(occupied, f.context, f.layoutId, next)).toThrow(
    /creature|occupied/i
  );
  expect(occupied).toEqual(original);
});

test('new rooms inherit their floor biome without regenerating explicitly overridden rooms', () => {
  const f = fixture();
  const next = JSON.parse(JSON.stringify(f.plan));
  next.floors[0].biomeKey = 'cavern';
  for (const area of next.areas) area.biomeKey = 'dungeon';
  next.areas.push({
    id: 'c',
    floorId: 'floor',
    xFeet: 30,
    zFeet: 0,
    widthFeet: 10,
    depthFeet: 10,
  });
  next.connections.push({
    id: 'second-door',
    kind: 'door',
    ends: [
      { areaId: 'b', side: 'east', offsetFeet: 0 },
      { areaId: 'c', side: 'west', offsetFeet: 0 },
    ],
  });
  const edited = prepareDungeonInteriorEdit(f.scene, f.context, f.layoutId, next);
  expect(edited.maps.find(({ id }) => id === f.areas[0].mapId)).toEqual(f.scene.maps[0]);
  const layout = edited.interiorLayouts[0];
  const newMapId = layout.areas.find(({ areaId }) => areaId === 'c').mapId;
  expect(edited.maps.find(({ id }) => id === newMapId).terrain.biome).toBe('cavern');
  expect(CampaignWorld.fromScene(edited, f.context).getLogicalPassages(newMapId)).toHaveLength(1);
});

test('editing a legacy mixed-biome layout preserves unaffected rooms', () => {
  const f = fixture();
  const legacy = JSON.parse(JSON.stringify(f.scene));
  delete legacy.interiorLayouts[0].defaultBiome;
  const cave = legacy.maps.find(({ id }) => id === f.areas[1].mapId);
  const generated = createInteriorAreaTerrain(f.plan, 'b', {
    biomeKey: 'cavern',
    seed: cave.terrain.seed,
    feetPerLevel: (cave.terrain.worldElevationUnit * 5) / cave.grid.tileWorldSize,
    connectorFixtureVersion: legacy.interiorLayouts[0].connectorFixtureVersion,
  });
  cave.terrain.biome = 'cavern';
  cave.terrain.heights = generated.heights;
  cave.terrain.geometry = generated.geometry;
  cave.terrain.cavern = generated.cavern;
  const before = JSON.parse(JSON.stringify(legacy));
  const next = JSON.parse(JSON.stringify(f.plan));
  next.areas[0].biomeKey = 'town';
  const edited = prepareDungeonInteriorEdit(legacy, f.context, f.layoutId, next);
  expect(edited.maps.find(({ id }) => id === cave.id)).toEqual(cave);
  expect(edited.interiorLayouts[0].plan.areas.find(({ id }) => id === 'b').biomeKey).toBe('cavern');
  expect(legacy).toEqual(before);
  next.areas[1].biomeKey = null;
  const reset = prepareDungeonInteriorEdit(legacy, f.context, f.layoutId, next);
  expect(reset.maps.find(({ id }) => id === cave.id).terrain.biome).toBe('dungeon');
  expect(reset.interiorLayouts[0].plan.areas.find(({ id }) => id === 'b').biomeKey).toBeNull();
});

test('adding a differently themed floor retains unrelated rooms and supports floor travel', () => {
  const f = fixture();
  const next = JSON.parse(JSON.stringify(f.plan));
  next.floors.push({ id: 'upper', elevationFeet: 10, biomeKey: 'cavern' });
  next.areas.push({
    id: 'upper-room',
    floorId: 'upper',
    xFeet: 0,
    zFeet: 0,
    widthFeet: 5,
    depthFeet: 10,
  });
  next.connections.push({
    id: 'ladder',
    kind: 'ladder',
    ends: ['a', 'upper-room'].map((areaId) => ({ areaId, xFeet: 0, zFeet: 5 })),
  });
  const edited = prepareDungeonInteriorEdit(f.scene, f.context, f.layoutId, next);
  expect(edited.maps.find(({ id }) => id === f.areas[1].mapId)).toEqual(f.scene.maps[1]);
  const layout = edited.interiorLayouts[0];
  const upperId = layout.areas.find(({ areaId }) => areaId === 'upper-room').mapId;
  expect(edited.maps.find(({ id }) => id === upperId).terrain.biome).toBe('cavern');
  const ladderId = layout.connections.find(
    ({ connectionId }) => connectionId === 'ladder'
  ).passageId;
  const world = CampaignWorld.fromScene(edited, f.context);
  expect(world.planLogicalPassage(ladderId, 'map-main', { x: 0.5, y: 0, z: 1.5 }).targetMapId).toBe(
    upperId
  );
});

test('resizing an empty unedited room rebuilds its walls and retains usable doors', () => {
  const f = fixture();
  const next = JSON.parse(JSON.stringify(f.plan));
  next.areas[1].widthFeet = 15;
  const result = prepareDungeonInteriorEdit(f.scene, f.context, f.layoutId, next);
  const mapId = f.areas[1].mapId;
  expect(result.maps.find(({ id }) => id === mapId).grid).toMatchObject({ cols: 3, rows: 2 });
  const world = CampaignWorld.fromScene(result, f.context);
  const door = world.getLogicalPassages('map-main')[0];
  world.setDoorState(door.id, { open: true });
  expect(world.planLogicalPassage(door.id, 'map-main', { x: 0.5, y: 0, z: 0.5 }).targetMapId).toBe(
    mapId
  );
  expect(result.interiorLayouts[0].plan).toEqual(next);
});

test('resizing and relinking an unedited planned cavern preserves natural entrances', () => {
  const f = fixture();
  const original = sceneState();
  original.creatures = [];
  original.terrain.heights = original.terrain.heights.map((row) => row.map(() => 0));
  const empty = CampaignWorld.fromScene(original, f.context).save();
  const plan = JSON.parse(JSON.stringify(f.plan));
  plan.connections[0].kind = 'passage';
  const generated = prepareDungeonInteriorScene(empty, f.context, plan, {
    mapId: 'map-main',
    seed: 1,
    biomeKey: 'cavern',
  });
  const mapId = generated.areas[1].mapId;
  const next = JSON.parse(JSON.stringify(plan));
  next.areas[1].widthFeet = 15;
  next.connections.push({
    id: 'second-passage',
    kind: 'passage',
    ends: [
      { areaId: 'a', side: 'east', offsetFeet: 5 },
      { areaId: 'b', side: 'west', offsetFeet: 5 },
    ],
  });
  const edited = prepareDungeonInteriorEdit(
    generated.scene,
    f.context,
    generated.scene.interiorLayouts[0].id,
    next
  );
  const room = edited.maps.find(({ id }) => id === mapId);
  expect(room.grid).toMatchObject({ cols: 3, rows: 2 });
  expect(room.terrain.cavern).toMatchObject({
    version: 14,
    openings: [
      { side: 'west', offsetFeet: 0 },
      { side: 'west', offsetFeet: 5 },
    ],
  });
  expect(room.terrain.placeables).toEqual([]);
});

test('resizing a viewed cavern recenters its camera on the regenerated floor', () => {
  const f = fixture();
  const original = sceneState();
  original.creatures = [];
  original.terrain.heights = original.terrain.heights.map((row) => row.map(() => 0));
  const empty = CampaignWorld.fromScene(original, f.context).save();
  const plan = JSON.parse(JSON.stringify(f.plan));
  plan.connections[0].kind = 'passage';
  const generated = prepareDungeonInteriorScene(empty, f.context, plan, {
    mapId: 'map-main',
    seed: 1,
    biomeKey: 'cavern',
  });
  const mapId = generated.areas[1].mapId;
  generated.scene.view.mapId = mapId;
  generated.scene.view.camera.target = { x: 1.5, y: -2.4, z: 0.5 };
  const next = JSON.parse(JSON.stringify(plan));
  next.areas[1].widthFeet = 5;
  const edited = prepareDungeonInteriorEdit(
    generated.scene,
    f.context,
    generated.scene.interiorLayouts[0].id,
    next
  );
  expect(edited.view.camera.target).toEqual({ x: 0.5, y: -2.4, z: 1 });
});

test('editing a saved version-eight planned cavern retains its original recipe', () => {
  const f = fixture();
  const original = sceneState();
  original.creatures = [];
  original.terrain.heights = original.terrain.heights.map((row) => row.map(() => 0));
  const empty = CampaignWorld.fromScene(original, f.context).save();
  const plan = JSON.parse(JSON.stringify(f.plan));
  plan.connections[0].kind = 'passage';
  const generated = prepareDungeonInteriorScene(empty, f.context, plan, {
    mapId: 'map-main',
    seed: 1,
    biomeKey: 'cavern',
  });
  for (const { areaId, mapId } of generated.areas) {
    const map = generated.scene.maps.find(({ id }) => id === mapId);
    const old = createInteriorAreaTerrain(plan, areaId, {
      biomeKey: 'cavern',
      seed: map.terrain.seed,
      recipeVersion: 8,
      feetPerLevel: (map.terrain.worldElevationUnit * 5) / map.grid.tileWorldSize,
    });
    map.terrain.heights = old.heights;
    map.terrain.cavern = old.cavern;
    delete map.terrain.geometry;
  }
  const next = JSON.parse(JSON.stringify(plan));
  next.areas[1].widthFeet = 15;
  const edited = prepareDungeonInteriorEdit(
    generated.scene,
    f.context,
    generated.scene.interiorLayouts[0].id,
    next
  );
  const room = edited.maps.find(({ id }) => id === generated.areas[1].mapId);
  expect(room.terrain.cavern.version).toBe(8);
  expect(room.terrain.geometry.volumes).toEqual([]);
});

test('regenerates untouched cavern scenery for an edit but refuses modified scenery', () => {
  const f = fixture();
  const original = sceneState();
  original.creatures = [];
  original.terrain.heights = original.terrain.heights.map((row) => row.map(() => 0));
  const empty = CampaignWorld.fromScene(original, f.context).save();
  const plan = JSON.parse(JSON.stringify(f.plan));
  plan.connections[0].kind = 'passage';
  const generated = prepareDungeonInteriorScene(empty, f.context, plan, {
    mapId: 'map-main',
    seed: 1,
    biomeKey: 'cavern',
  });
  const layout = generated.scene.interiorLayouts[0];
  layout.scenery = { densityMultiplier: 1, assetPack: 'hearthfold' };
  const area = layout.areas[1];
  const map = generated.scene.maps.find(({ id }) => id === area.mapId);
  map.terrain.placeables = [
    {
      type: 'plant',
      generatedBiome: true,
      biomeKey: 'cavern',
      biomeSeed: map.terrain.seed,
      modelKey: 'mushroom-common',
      placeableId: 'mushroom-common',
      gridX: 1,
      gridY: 1,
      persistedScale: { x: 1, y: 1, z: 1 },
    },
  ];
  map.terrain.placeables.push({ ...map.terrain.placeables[0], gridX: 0 });
  area.scenery = {
    placeables: JSON.parse(JSON.stringify(map.terrain.placeables)),
    sightBounds: [],
    coverBounds: [],
  };
  map.terrain.placeables.reverse();
  const next = JSON.parse(JSON.stringify(plan));
  next.areas[1].widthFeet = 15;
  const edited = prepareDungeonInteriorEdit(generated.scene, f.context, layout.id, next);
  expect(edited.maps.find(({ id }) => id === area.mapId).terrain.placeables).toEqual([]);
  expect(edited.interiorLayouts[0].areas[1]).not.toHaveProperty('scenery');
  map.terrain.placeables[0].heightOffset = 1;
  expect(() => prepareDungeonInteriorEdit(generated.scene, f.context, layout.id, next)).toThrow(
    /authored|modified/i
  );
});

test('adds and removes wall connections while preserving retained door state', () => {
  const f = fixture();
  const world = CampaignWorld.fromScene(f.scene, f.context);
  const existingDoor = f.connections[0].passageId;
  world.setDoorState(existingDoor, { locked: true });
  const next = JSON.parse(JSON.stringify(f.plan));
  next.connections.push({
    id: 'second-doorway',
    kind: 'passage',
    ends: [
      { areaId: 'a', side: 'east', offsetFeet: 5 },
      { areaId: 'b', side: 'west', offsetFeet: 5 },
    ],
  });
  const added = prepareDungeonInteriorEdit(world.save(), f.context, f.layoutId, next);
  expect(added.logicalPassages).toHaveLength(2);
  expect(added.logicalPassages.find(({ id }) => id === existingDoor)).toMatchObject({
    kind: 'door',
    open: false,
    locked: true,
  });
  const newLink = added.interiorLayouts[0].connections.find(
    ({ connectionId }) => connectionId === 'second-doorway'
  ).passageId;
  const after = CampaignWorld.fromScene(added, f.context);
  expect(after.planLogicalPassage(newLink, 'map-main', { x: 0.5, y: 0, z: 1.5 }).targetMapId).toBe(
    f.areas[1].mapId
  );
  next.connections = next.connections.filter(({ id }) => id !== 'door');
  const removed = prepareDungeonInteriorEdit(added, f.context, f.layoutId, next);
  expect(removed.logicalPassages.map(({ id }) => id)).toEqual([newLink]);
  expect(removed.interiorLayouts[0].plan).toEqual(next);
});

test('outside entrances can be added, moved and removed without deleting their destination', () => {
  const f = fixture();
  const plan = JSON.parse(JSON.stringify(f.plan));
  plan.connections.push({
    id: 'outside',
    kind: 'outside',
    ends: [{ areaId: 'a', side: 'west', offsetFeet: 0 }],
  });
  const added = prepareDungeonInteriorEdit(f.scene, f.context, f.layoutId, plan);
  const outsideId = added.interiorLayouts[0].outsideMaps[0];
  const passageId = added.interiorLayouts[0].connections.find(
    ({ connectionId }) => connectionId === 'outside'
  ).passageId;
  expect(added.maps.find(({ id }) => id === outsideId).terrain.biome).toBeNull();
  plan.connections.find(({ id }) => id === 'outside').ends[0].side = 'north';
  const moved = prepareDungeonInteriorEdit(added, f.context, f.layoutId, plan);
  expect(moved.logicalPassages.find(({ id }) => id === passageId).ends).toMatchObject([
    { mapId: 'map-main', side: 'north' },
    { mapId: outsideId, side: 'south' },
  ]);
  const occupied = JSON.parse(JSON.stringify(moved));
  occupied.creatures.push({ ...sceneState().creatures[0], mapId: outsideId });
  plan.connections = plan.connections.filter(({ id }) => id !== 'outside');
  expect(() => prepareDungeonInteriorEdit(occupied, f.context, f.layoutId, plan)).toThrow(
    /creature|occupied/i
  );
  const authored = JSON.parse(JSON.stringify(moved));
  authored.maps.find(({ id }) => id === outsideId).terrain.heights[0][0] = 1;
  const destination = JSON.parse(JSON.stringify(authored.maps.find(({ id }) => id === outsideId)));
  const removed = prepareDungeonInteriorEdit(authored, f.context, f.layoutId, plan);
  expect(removed.maps.find(({ id }) => id === outsideId)).toEqual(destination);
  expect(removed.interiorLayouts[0].outsideMaps).toEqual([]);
  expect(removed.logicalPassages.some(({ id }) => id === passageId)).toBe(false);
});

test('changing a wall connection between a door and passage keeps its identity', () => {
  const f = fixture();
  const plan = JSON.parse(JSON.stringify(f.plan));
  const id = f.connections[0].passageId;
  plan.connections[0].kind = 'passage';
  const passage = prepareDungeonInteriorEdit(f.scene, f.context, f.layoutId, plan);
  expect(passage.logicalPassages[0]).toMatchObject({ id, kind: 'chamber' });
  expect(passage.logicalPassages[0]).not.toHaveProperty('open');
  plan.connections[0].kind = 'door';
  const door = prepareDungeonInteriorEdit(passage, f.context, f.layoutId, plan);
  expect(door.logicalPassages[0]).toMatchObject({ id, kind: 'door', open: false, locked: false });
});

test('changing a vertical connector preserves its identity and changes its travel cost', () => {
  const f = fixture();
  const plan = JSON.parse(JSON.stringify(f.plan));
  plan.floors.push({ id: 'upper', elevationFeet: 10 });
  plan.areas.push({
    id: 'upper-room',
    floorId: 'upper',
    xFeet: 0,
    zFeet: 0,
    widthFeet: 5,
    depthFeet: 5,
  });
  plan.connections.push({
    id: 'vertical',
    kind: 'rope',
    ends: [
      { areaId: 'a', xFeet: 0, zFeet: 0 },
      { areaId: 'upper-room', xFeet: 0, zFeet: 0 },
    ],
  });
  const original = sceneState();
  original.creatures = [];
  original.terrain.heights = original.terrain.heights.map((row) => row.map(() => 0));
  const empty = CampaignWorld.fromScene(original, f.context).save();
  const generated = prepareDungeonInteriorScene(empty, f.context, plan, {
    mapId: 'map-main',
    seed: 1,
  });
  expect(generated.scene.interiorLayouts[0].connectorFixtureVersion).toBe(4);
  const layoutId = generated.scene.interiorLayouts[0].id;
  const id = generated.connections.find(
    ({ connectionId }) => connectionId === 'vertical'
  ).passageId;
  plan.connections.find(({ id: connectionId }) => connectionId === 'vertical').kind = 'ladder';
  const edited = prepareDungeonInteriorEdit(generated.scene, f.context, layoutId, plan);
  expect(edited.logicalPassages.find(({ id: passageId }) => passageId === id)).toMatchObject({
    id,
    version: 3,
    kind: 'ladder',
  });
  const world = CampaignWorld.fromScene(edited, f.context);
  expect(world.planLogicalPassage(id, 'map-main', { x: 0.5, y: 0, z: 0.5 }).costFeet).toBe(20);
  expect(
    edited.maps
      .find(({ id: mapId }) => mapId === 'map-main')
      .terrain.geometry.volumes.some(({ id: volumeId }) => volumeId.includes(':shaft:ladder:'))
  ).toBe(true);
  plan.connections.find(({ id: connectionId }) => connectionId === 'vertical').kind = 'rope';
  const changed = prepareDungeonInteriorEdit(edited, f.context, layoutId, plan);
  const volumes = changed.maps.find(({ id: mapId }) => mapId === 'map-main').terrain.geometry
    .volumes;
  expect(volumes.some(({ id: volumeId }) => volumeId.includes(':shaft:ladder:'))).toBe(false);
  expect(volumes.some(({ id: volumeId }) => volumeId.includes(':shaft:rope:'))).toBe(true);
  expect(changed.logicalPassages.find(({ id: passageId }) => passageId === id).kind).toBe('rope');
  plan.connections.find(({ id: connectionId }) => connectionId === 'vertical').kind = 'trap-door';
  const hatch = prepareDungeonInteriorEdit(changed, f.context, layoutId, plan);
  const hatchWorld = CampaignWorld.fromScene(hatch, f.context);
  hatchWorld.setDoorState(id, { open: true });
  plan.areas.find(({ id: areaId }) => areaId === 'upper-room').widthFeet = 10;
  const resized = prepareDungeonInteriorEdit(hatchWorld.save(), f.context, layoutId, plan);
  expect(resized.logicalPassages.find(({ id: passageId }) => passageId === id)).toMatchObject({
    kind: 'trap-door',
    open: true,
  });
  const upperId = generated.areas.find(({ areaId }) => areaId === 'upper-room').mapId;
  expect(
    resized.maps
      .find(({ id: mapId }) => mapId === upperId)
      .terrain.geometry.volumes.some(({ throughTerrain }) => throughTerrain)
  ).toBe(true);
  const lockedWorld = CampaignWorld.fromScene(resized, f.context);
  lockedWorld.setDoorState(id, { open: false, locked: true });
  plan.areas.find(({ id: areaId }) => areaId === 'upper-room').widthFeet = 15;
  const locked = prepareDungeonInteriorEdit(lockedWorld.save(), f.context, layoutId, plan);
  expect(locked.logicalPassages.find(({ id: passageId }) => passageId === id)).toMatchObject({
    kind: 'trap-door',
    open: false,
    locked: true,
  });
  plan.connections.find(({ id: connectionId }) => connectionId === 'vertical').kind = 'ladder';
  const ladder = prepareDungeonInteriorEdit(locked, f.context, layoutId, plan);
  const ladderPassage = ladder.logicalPassages.find(({ id: passageId }) => passageId === id);
  expect(ladderPassage.kind).toBe('ladder');
  expect(ladderPassage).not.toHaveProperty('open');
  expect(ladderPassage).not.toHaveProperty('locked');
  expect(CampaignWorld.fromScene(ladder, f.context).getInteriorHatches()).toEqual([]);
});

test('editing a physical stairway rebuilds both floors without altering unsafe plans', () => {
  const f = fixture();
  const original = sceneState();
  original.creatures = [];
  original.terrain.heights = original.terrain.heights.map((row) => row.map(() => 0));
  const empty = CampaignWorld.fromScene(original, f.context).save();
  const plan = {
    version: 1,
    floors: [
      { id: 'lower', elevationFeet: 0 },
      { id: 'upper', elevationFeet: 10 },
    ],
    areas: [
      { id: 'a', floorId: 'lower', xFeet: 0, zFeet: 0, widthFeet: 30, depthFeet: 25 },
      { id: 'b', floorId: 'upper', xFeet: 100, zFeet: 0, widthFeet: 30, depthFeet: 25 },
    ],
    connections: [
      {
        id: 'flight',
        kind: 'stairs',
        ends: [
          { areaId: 'a', xFeet: 0, zFeet: 5 },
          { areaId: 'b', xFeet: 0, zFeet: 10 },
        ],
      },
    ],
  };
  const prepared = prepareDungeonInteriorScene(empty, f.context, plan, {
    mapId: 'map-main',
    seed: 1,
  });
  const layoutId = prepared.scene.interiorLayouts[0].id;
  const next = JSON.parse(JSON.stringify(plan));
  next.connections[0].kind = 'ramp';
  Object.assign(next.connections[0].ends[1], { xFeet: 25, zFeet: 5 });
  const invalid = JSON.parse(JSON.stringify(next));
  invalid.areas[0].widthFeet = 5;
  const unchanged = JSON.parse(JSON.stringify(prepared.scene));
  expect(() => prepareDungeonInteriorEdit(prepared.scene, f.context, layoutId, invalid)).toThrow(
    /room|enlarge/i
  );
  expect(prepared.scene).toEqual(unchanged);

  const occupied = JSON.parse(JSON.stringify(prepared.scene));
  occupied.creatures.push({
    ...sceneState().creatures[0],
    mapId: 'map-main',
    gridX: 0,
    gridY: 1,
    pose: { kind: 'ground', world: { x: 0.5, y: 0, z: 1.5 } },
  });
  expect(() => prepareDungeonInteriorEdit(occupied, f.context, layoutId, next)).toThrow(
    /creature|occupied/i
  );

  const edited = prepareDungeonInteriorEdit(prepared.scene, f.context, layoutId, next);
  const lower = edited.maps.find(({ id }) => id === 'map-main');
  const upper = edited.maps.find(({ id }) => id === prepared.areas[1].mapId);
  expect(lower.terrain.geometry.volumes.some(({ id }) => id.includes(':stairs:flight:ramp'))).toBe(
    true
  );
  expect(lower.terrain.geometry.volumes.some(({ id }) => id.includes(':stairs:flight:step-'))).toBe(
    false
  );
  expect(upper.terrain.geometry.volumes.some(({ id }) => id === 'b:stairs:opening:flight')).toBe(
    true
  );
  const world = CampaignWorld.fromScene(edited, f.context);
  const passage = world.getLogicalPassages('map-main')[0];
  expect(passage).toMatchObject({ id: prepared.connections[0].passageId, kind: 'ramp' });
  expect(
    world.planLogicalPassage(passage.id, 'map-main', { x: 0.5, y: 0, z: 1.5 }).targetMapId
  ).toBe(prepared.areas[1].mapId);
});

test('changing a stairway direction rebuilds its geometry without changing passage identity', () => {
  const f = fixture();
  const original = sceneState();
  original.creatures = [];
  original.terrain.heights = original.terrain.heights.map((row) => row.map(() => 0));
  const empty = CampaignWorld.fromScene(original, f.context).save();
  const plan = {
    version: 1,
    floors: [
      { id: 'lower', elevationFeet: 0 },
      { id: 'upper', elevationFeet: 10 },
    ],
    areas: [
      { id: 'a', floorId: 'lower', xFeet: 0, zFeet: 0, widthFeet: 60, depthFeet: 60 },
      { id: 'b', floorId: 'upper', xFeet: 0, zFeet: 0, widthFeet: 60, depthFeet: 60 },
    ],
    connections: [
      {
        id: 'flight',
        kind: 'stairs',
        downDirection: 'north',
        ends: ['a', 'b'].map((areaId) => ({ areaId, xFeet: 25, zFeet: 25 })),
      },
    ],
  };
  const generated = prepareDungeonInteriorScene(empty, f.context, plan, {
    mapId: 'map-main',
    seed: 1,
  });
  const originalScene = JSON.parse(JSON.stringify(generated.scene));
  const next = JSON.parse(JSON.stringify(plan));
  next.connections[0].downDirection = 'east';
  const edited = prepareDungeonInteriorEdit(
    generated.scene,
    f.context,
    generated.scene.interiorLayouts[0].id,
    next
  );
  expect(generated.scene).toEqual(originalScene);
  expect(edited.interiorLayouts[0].plan).toEqual(next);
  expect(edited.interiorLayouts[0].connections).toEqual(
    generated.scene.interiorLayouts[0].connections
  );
  expect(edited.maps[0].terrain.geometry).not.toEqual(generated.scene.maps[0].terrain.geometry);
  const world = CampaignWorld.fromScene(edited, f.context);
  const passageId = generated.connections[0].passageId;
  expect(
    world.planLogicalPassage(passageId, 'map-main', { x: 5.5, y: 0, z: 5.5 }).targetMapId
  ).toBe(generated.areas[1].mapId);
});

test('editing a version-three symbolic stair keeps its legacy recipe', () => {
  const f = fixture();
  const original = sceneState();
  original.creatures = [];
  original.terrain.heights = original.terrain.heights.map((row) => row.map(() => 0));
  const empty = CampaignWorld.fromScene(original, f.context).save();
  const plan = {
    version: 1,
    floors: [
      { id: 'lower', elevationFeet: 0 },
      { id: 'upper', elevationFeet: 10 },
    ],
    areas: ['lower', 'upper'].map((floorId) => ({
      id: floorId,
      floorId,
      xFeet: 0,
      zFeet: 0,
      widthFeet: 5,
      depthFeet: 5,
    })),
    connections: [
      {
        id: 'flight',
        kind: 'ladder',
        ends: ['lower', 'upper'].map((areaId) => ({ areaId, xFeet: 0, zFeet: 0 })),
      },
    ],
  };
  const prepared = prepareDungeonInteriorScene(empty, f.context, plan, {
    mapId: 'map-main',
    seed: 1,
  });
  const layout = prepared.scene.interiorLayouts[0];
  layout.connectorFixtureVersion = 3;
  layout.plan.connections[0].kind = 'stairs';
  prepared.scene.logicalPassages[0].kind = 'stairs';
  for (const { areaId, mapId } of layout.areas) {
    const map = prepared.scene.maps.find(({ id }) => id === mapId);
    map.terrain.geometry = createInteriorAreaTerrain(layout.plan, areaId, {
      biomeKey: 'dungeon',
      seed: map.terrain.seed,
      feetPerLevel: (map.terrain.worldElevationUnit * 5) / map.grid.tileWorldSize,
      connectorFixtureVersion: 3,
    }).geometry;
  }
  const next = JSON.parse(JSON.stringify(layout.plan));
  next.areas[1].widthFeet = 10;
  const edited = prepareDungeonInteriorEdit(prepared.scene, f.context, layout.id, next);
  expect(edited.interiorLayouts[0].connectorFixtureVersion).toBe(3);
  expect(edited.interiorLayouts[0].plan).toEqual(next);
  expect(
    edited.maps.every((map) =>
      map.terrain.geometry.volumes.every(({ id }) => !id.includes(':stairs:'))
    )
  ).toBe(true);
  const world = CampaignWorld.fromScene(edited, f.context);
  expect(
    world.planLogicalPassage(prepared.connections[0].passageId, 'map-main', {
      x: 0.5,
      y: 0,
      z: 0.5,
    }).targetMapId
  ).toBe(prepared.areas[1].mapId);
});

test.each([1, 2])('editing a version-%s shaft keeps its legacy trap-door recipe', (version) => {
  const f = fixture();
  const plan = JSON.parse(JSON.stringify(f.plan));
  plan.floors.push({ id: 'upper', elevationFeet: 10 });
  plan.areas.push({
    id: 'upper-room',
    floorId: 'upper',
    xFeet: 0,
    zFeet: 0,
    widthFeet: 5,
    depthFeet: 10,
  });
  plan.connections.push({
    id: 'shaft',
    kind: 'ladder',
    ends: ['a', 'upper-room'].map((areaId) => ({ areaId, xFeet: 0, zFeet: 0 })),
  });
  const original = sceneState();
  original.creatures = [];
  original.terrain.heights = original.terrain.heights.map((row) => row.map(() => 0));
  const generated = prepareDungeonInteriorScene(
    CampaignWorld.fromScene(original, f.context).save(),
    f.context,
    plan,
    { mapId: 'map-main', seed: 1 }
  );
  const layout = generated.scene.interiorLayouts[0];
  layout.connectorFixtureVersion = version;
  for (const { areaId, mapId } of layout.areas) {
    const map = generated.scene.maps.find(({ id }) => id === mapId);
    map.terrain.geometry = createInteriorAreaTerrain(plan, areaId, {
      biomeKey: 'dungeon',
      seed: map.terrain.seed,
      feetPerLevel: (map.terrain.worldElevationUnit * 5) / map.grid.tileWorldSize,
      connectorFixtureVersion: version,
    }).geometry;
  }
  plan.connections.find(({ id }) => id === 'shaft').kind = 'trap-door';
  const edited = prepareDungeonInteriorEdit(generated.scene, f.context, layout.id, plan);
  const upperId = generated.areas.find(({ areaId }) => areaId === 'upper-room').mapId;
  expect(edited.interiorLayouts[0].connectorFixtureVersion).toBe(version);
  expect(
    edited.maps
      .find(({ id }) => id === upperId)
      .terrain.geometry.volumes.some(({ throughTerrain }) => throughTerrain)
  ).toBe(false);
  const world = CampaignWorld.fromScene(edited, f.context);
  expect(world.getInteriorHatches()).toEqual([]);
  const passageId = generated.connections.find(
    ({ connectionId }) => connectionId === 'shaft'
  ).passageId;
  expect(world.setDoorState(passageId, { open: true }).open).toBe(true);
});

test.each(['ladder', 'rope'].flatMap((kind) => [2, 3].map((version) => [kind, version])))(
  'resizing one room keeps the %s fixture aligned on both floors (version %s)',
  (kind, version) => {
    const f = fixture();
    const original = sceneState();
    original.creatures = [];
    original.terrain.heights = original.terrain.heights.map((row) => row.map(() => 0));
    const plan = {
      version: 1,
      floors: [
        { id: 'lower', elevationFeet: 0 },
        { id: 'upper', elevationFeet: 10 },
      ],
      areas: [
        { id: 'lower', floorId: 'lower', xFeet: 0, zFeet: 0, widthFeet: 15, depthFeet: 15 },
        { id: 'upper', floorId: 'upper', xFeet: 0, zFeet: 0, widthFeet: 10, depthFeet: 15 },
      ],
      connections: [
        {
          id: 'shaft',
          kind,
          ends: ['lower', 'upper'].map((areaId) => ({ areaId, xFeet: 5, zFeet: 5 })),
        },
      ],
    };
    const generated = prepareDungeonInteriorScene(
      CampaignWorld.fromScene(original, f.context).save(),
      f.context,
      plan,
      { mapId: 'map-main', seed: 1 }
    );
    const layout = generated.scene.interiorLayouts[0];
    layout.connectorFixtureVersion = version;
    const upperId = generated.areas[1].mapId;
    const previous = generated.scene.maps
      .find(({ id }) => id === upperId)
      .terrain.geometry.volumes.find(({ throughTerrain }) => throughTerrain).bounds;
    const next = JSON.parse(JSON.stringify(plan));
    next.areas[1].widthFeet = 15;
    const edited = prepareDungeonInteriorEdit(generated.scene, f.context, layout.id, next);
    const opening = edited.maps
      .find(({ id }) => id === upperId)
      .terrain.geometry.volumes.find(({ throughTerrain }) => throughTerrain).bounds;
    const fixtures = edited.maps[0].terrain.geometry.volumes.filter(({ id }) =>
      id.includes(`:shaft:${kind}:`)
    );
    expect(opening).not.toEqual(previous);
    expect(fixtures.length).toBeGreaterThan(0);
    for (const { bounds } of fixtures) {
      expect(bounds.min.x).toBeGreaterThanOrEqual(opening.min.x);
      expect(bounds.max.x).toBeLessThanOrEqual(opening.max.x);
      expect(bounds.min.z).toBeGreaterThanOrEqual(opening.min.z);
      expect(bounds.max.z).toBeLessThanOrEqual(opening.max.z);
    }
    const occupied = JSON.parse(JSON.stringify(generated.scene));
    occupied.creatures.push({
      ...sceneState().creatures[0],
      mapId: generated.areas[0].mapId,
      gridX: 0,
      gridY: 0,
      pose: { kind: 'ground', world: { x: 0.5, y: 0, z: 0.5 } },
    });
    expect(() => prepareDungeonInteriorEdit(occupied, f.context, layout.id, next)).toThrow(
      /creature|occupied/i
    );
    const unchangedOpening = JSON.parse(JSON.stringify(plan));
    unchangedOpening.areas[1].depthFeet = 20;
    const safe = prepareDungeonInteriorEdit(occupied, f.context, layout.id, unchangedOpening);
    expect(safe.maps[0].terrain.geometry).toEqual(occupied.maps[0].terrain.geometry);
  }
);

test('resizing the lower room safely moves the connected upper hatch', () => {
  const f = fixture();
  const original = sceneState();
  original.creatures = [];
  original.terrain.heights = original.terrain.heights.map((row) => row.map(() => 0));
  const plan = {
    version: 1,
    floors: [
      { id: 'lower', elevationFeet: 0 },
      { id: 'upper', elevationFeet: 10 },
    ],
    areas: [
      { id: 'lower', floorId: 'lower', xFeet: 0, zFeet: 0, widthFeet: 10, depthFeet: 15 },
      { id: 'upper', floorId: 'upper', xFeet: 0, zFeet: 0, widthFeet: 15, depthFeet: 15 },
    ],
    connections: [
      {
        id: 'hatch',
        kind: 'trap-door',
        ends: ['lower', 'upper'].map((areaId) => ({ areaId, xFeet: 5, zFeet: 5 })),
      },
    ],
  };
  const generated = prepareDungeonInteriorScene(
    CampaignWorld.fromScene(original, f.context).save(),
    f.context,
    plan,
    { mapId: 'map-main', seed: 1 }
  );
  const layoutId = generated.scene.interiorLayouts[0].id;
  const passageId = generated.connections[0].passageId;
  const upperId = generated.areas[1].mapId;
  const before = CampaignWorld.fromScene(generated.scene, f.context).getInteriorHatches()[0].bounds;
  const next = JSON.parse(JSON.stringify(plan));
  next.areas[0].widthFeet = 15;
  const edited = prepareDungeonInteriorEdit(generated.scene, f.context, layoutId, next);
  const world = CampaignWorld.fromScene(edited, f.context);
  expect(world.getInteriorHatches()[0].bounds).not.toEqual(before);
  expect(world.getLogicalPassages().find(({ id }) => id === passageId)).toMatchObject({
    open: false,
    locked: false,
  });
  const occupied = JSON.parse(JSON.stringify(generated.scene));
  occupied.creatures.push({
    ...sceneState().creatures[0],
    mapId: upperId,
    gridX: 0,
    gridY: 0,
    pose: { kind: 'ground', world: { x: 0.5, y: 0, z: 0.5 } },
  });
  expect(() => prepareDungeonInteriorEdit(occupied, f.context, layoutId, next)).toThrow(
    /creature|occupied/i
  );
});

test('legacy unaligned shafts remain editable while newly aligned layouts stay aligned', () => {
  const f = fixture();
  const original = sceneState();
  original.creatures = [];
  original.terrain.heights = original.terrain.heights.map((row) => row.map(() => 0));
  const empty = CampaignWorld.fromScene(original, f.context).save();
  const plan = JSON.parse(JSON.stringify(f.plan));
  plan.floors.push({ id: 'upper', elevationFeet: 10 });
  plan.areas.push({
    id: 'upper-room',
    floorId: 'upper',
    xFeet: 0,
    zFeet: 0,
    widthFeet: 5,
    depthFeet: 5,
  });
  plan.connections.push({
    id: 'ladder',
    kind: 'ladder',
    ends: [
      { areaId: 'a', xFeet: 0, zFeet: 0 },
      { areaId: 'upper-room', xFeet: 0, zFeet: 0 },
    ],
  });
  const generated = prepareDungeonInteriorScene(empty, f.context, plan, {
    mapId: 'map-main',
    seed: 1,
  });
  const layoutId = generated.scene.interiorLayouts[0].id;
  const shifted = JSON.parse(JSON.stringify(plan));
  shifted.areas.find(({ id }) => id === 'upper-room').xFeet = 20;
  expect(() => prepareDungeonInteriorEdit(generated.scene, f.context, layoutId, shifted)).toThrow(
    /align/i
  );
  const legacy = JSON.parse(JSON.stringify(generated.scene));
  delete legacy.interiorLayouts[0].shaftAlignmentVersion;
  delete legacy.interiorLayouts[0].connectorFixtureVersion;
  const legacyMap = legacy.maps.find(({ id }) => id === 'map-main');
  legacyMap.terrain.geometry.volumes = legacyMap.terrain.geometry.volumes.filter(
    ({ id }) => !id.includes(':shaft:')
  );
  legacy.interiorLayouts[0].plan = shifted;
  const next = JSON.parse(JSON.stringify(shifted));
  next.areas.find(({ id }) => id === 'b').zFeet = 5;
  const edited = prepareDungeonInteriorEdit(legacy, f.context, layoutId, next);
  expect(edited.interiorLayouts[0].plan).toEqual(next);
  expect(edited.maps).toEqual(legacy.maps);
});

test('adds and removes empty floors without disturbing retained rooms', () => {
  const f = fixture();
  const plan = JSON.parse(JSON.stringify(f.plan));
  plan.floors.push({ id: 'upper', elevationFeet: 10 });
  plan.areas.push({
    id: 'upper-room',
    floorId: 'upper',
    xFeet: 0,
    zFeet: 0,
    widthFeet: 5,
    depthFeet: 5,
  });
  plan.connections.push({
    id: 'stairs',
    kind: 'ladder',
    ends: [
      { areaId: 'a', xFeet: 0, zFeet: 0 },
      { areaId: 'upper-room', xFeet: 0, zFeet: 0 },
    ],
  });
  const added = prepareDungeonInteriorEdit(f.scene, f.context, f.layoutId, plan);
  const upperId = added.interiorLayouts[0].areas.find(
    ({ areaId }) => areaId === 'upper-room'
  ).mapId;
  expect(added.maps.find(({ id }) => id === upperId).originFeet.y).toBe(10);
  expect(added.logicalPassages.find(({ kind }) => kind === 'ladder').version).toBe(3);
  const removed = prepareDungeonInteriorEdit(added, f.context, f.layoutId, f.plan);
  expect(removed.maps.some(({ id }) => id === upperId)).toBe(false);
  expect(removed.interiorLayouts[0].plan).toEqual(f.plan);
  expect(removed.interiorLayouts[0].areas).toEqual(f.areas);
});

test('adds and removes empty generated rooms while retaining the remaining map identities', () => {
  const f = fixture();
  const plan = JSON.parse(JSON.stringify(f.plan));
  plan.areas.push({
    id: 'c',
    floorId: 'floor',
    xFeet: 30,
    zFeet: 0,
    widthFeet: 5,
    depthFeet: 10,
  });
  plan.connections.push({
    id: 'new-passage',
    kind: 'passage',
    ends: [
      { areaId: 'a', side: 'south', offsetFeet: 0 },
      { areaId: 'c', side: 'north', offsetFeet: 0 },
    ],
  });
  const added = prepareDungeonInteriorEdit(f.scene, f.context, f.layoutId, plan);
  const addedId = added.interiorLayouts[0].areas.find(({ areaId }) => areaId === 'c').mapId;
  expect(added.maps.find(({ id }) => id === addedId).grid).toMatchObject({
    cols: 1,
    rows: 2,
    plannedInterior: true,
  });
  expect(added.interiorLayouts[0].areas.find(({ areaId }) => areaId === 'b').mapId).toBe(
    f.areas[1].mapId
  );
  plan.areas = plan.areas.filter(({ id }) => id !== 'b');
  plan.connections = plan.connections.filter(({ id }) => id !== 'door');
  const removed = prepareDungeonInteriorEdit(added, f.context, f.layoutId, plan);
  expect(removed.maps.some(({ id }) => id === f.areas[1].mapId)).toBe(false);
  expect(removed.interiorLayouts[0].areas.map(({ areaId }) => areaId)).toEqual(['a', 'c']);
  expect(removed.interiorLayouts[0].areas.find(({ areaId }) => areaId === 'c').mapId).toBe(addedId);
});

test('cannot delete the viewed, occupied or authored room', () => {
  const f = fixture();
  const next = JSON.parse(JSON.stringify(f.plan));
  next.areas = next.areas.filter(({ id }) => id !== 'b');
  next.connections = [
    { id: 'outside', kind: 'outside', ends: [{ areaId: 'a', side: 'west', offsetFeet: 0 }] },
  ];
  const occupied = JSON.parse(JSON.stringify(f.scene));
  occupied.creatures.push({ ...sceneState().creatures[0], mapId: f.areas[1].mapId });
  expect(() => prepareDungeonInteriorEdit(occupied, f.context, f.layoutId, next)).toThrow(
    /creature|occupied/i
  );
  const authored = JSON.parse(JSON.stringify(f.scene));
  authored.maps.find(({ id }) => id === f.areas[1].mapId).terrain.heights[0][0] = 1;
  expect(() => prepareDungeonInteriorEdit(authored, f.context, f.layoutId, next)).toThrow(
    /authored|edited/i
  );
  const removingCurrent = JSON.parse(JSON.stringify(f.plan));
  removingCurrent.areas = removingCurrent.areas.filter(({ id }) => id !== 'a');
  removingCurrent.connections = [
    { id: 'outside', kind: 'outside', ends: [{ areaId: 'b', side: 'east', offsetFeet: 0 }] },
  ];
  expect(() => prepareDungeonInteriorEdit(f.scene, f.context, f.layoutId, removingCurrent)).toThrow(
    /viewed|open another/i
  );
});

test('refuses to resize or relink occupied or authored rooms', () => {
  const f = fixture();
  const next = JSON.parse(JSON.stringify(f.plan));
  next.areas[1].widthFeet = 15;
  const occupied = JSON.parse(JSON.stringify(f.scene));
  occupied.creatures.push({ ...sceneState().creatures[0], mapId: f.areas[1].mapId });
  expect(() => prepareDungeonInteriorEdit(occupied, f.context, f.layoutId, next)).toThrow(
    /creature|occupied/i
  );
  const authored = JSON.parse(JSON.stringify(f.scene));
  authored.maps.find(({ id }) => id === f.areas[1].mapId).terrain.heights[0][0] = 1;
  expect(() => prepareDungeonInteriorEdit(authored, f.context, f.layoutId, next)).toThrow(
    /authored|edited/i
  );
  const topology = JSON.parse(JSON.stringify(f.plan));
  topology.connections[0].kind = 'passage';
  expect(() => prepareDungeonInteriorEdit(occupied, f.context, f.layoutId, topology)).toThrow(
    /creature|occupied/i
  );
});
