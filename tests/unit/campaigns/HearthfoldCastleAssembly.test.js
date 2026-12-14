import fs from 'node:fs/promises';
import path from 'node:path';
import { webcrypto } from 'node:crypto';
import { TextDecoder } from 'node:util';
import { Box3, Matrix4, Quaternion, Vector3 } from 'three';
import CampaignWorld from '../../../src/campaigns/CampaignWorld.js';
import { decodeScene, encodeScene } from '../../../src/campaigns/CampaignScene.js';
import {
  campaignToMapFeet,
  mapFeetToLocalWorld,
} from '../../../src/campaigns/CampaignCoordinates.js';
import { prepareHearthfoldCastleLayout } from '../../../src/campaigns/HearthfoldCastleAssembly.js';
import { loadRevisedAlderCourt } from '../../../src/campaigns/HearthfoldCastleSources.js';
import { playerRenderAssets } from '../../../src/campaigns/PlayerPresentation.js';
import { validatePlayerAssets } from '../../../src/campaigns/PlayerPublicProtocol.js';
import { TerrainEngine } from '../../../src/terrain/TerrainEngine.js';
import { pointInsideSolid } from '../../../src/terrain/ConvexGeometry.js';
import { doorLeafCells, physicalDoorCells } from '../../../src/campaigns/CampaignDoors.js';
import { hearthfoldHallDoorView } from '../../../src/campaigns/HearthfoldHallDoor.js';
import { fixture } from '../../helpers/buildingDesignFixtures.js';

const root = path.resolve(__dirname, '..', '..', '..');
let source;
beforeAll(async () => {
  globalThis.TextDecoder ??= TextDecoder;
  source = await loadRevisedAlderCourt({
    crypto: webcrypto,
    fetchResource: async (url) => {
      const bytes = await fs.readFile(path.join(root, ...url.split('/')));
      return { ok: true, arrayBuffer: async () => Uint8Array.from(bytes).buffer };
    },
  });
});

function assemble() {
  const { scene, context } = fixture();
  scene.terrain.geometry = new TerrainEngine(25, 25).geometry.save();
  const result = prepareHearthfoldCastleLayout(scene, context, source);
  return { scene: result, context };
}

function placeablesOn(world, map, name) {
  const key = source.models.find(({ source }) => source === name).modelKey;
  return world.getMapSnapshot(map.id).terrain.placeables.filter(({ modelKey }) => modelKey === key);
}

test('Alder 02 has the enlarged, tall hall with native banquet groups, no upper room over it and no archive shortcut', () => {
  const { scene, context } = assemble();
  expect(scene.maps).toHaveLength(21);
  const world = CampaignWorld.fromScene(scene, context);
  const hall = scene.maps.find(({ name }) => name === 'Great Hall');
  const sample = world.toMapPosition(hall.id, { x: 9 / 0.3, y: 1 / 0.3, z: 24 / 0.3 });
  expect(world.findLocalSupport(hall.id, sample)).not.toBeNull();
  const across = world.toMapPosition(hall.id, { x: 17 / 0.3, y: 1 / 0.3, z: 24 / 0.3 });
  expect(world.findLocalSupport(hall.id, across)).not.toBeNull();
  const above = world.findSupportBelow({ x: 9 / 0.3, y: 8 / 0.3, z: 24 / 0.3 }, { mapId: hall.id });
  expect(above.positionFeet.y).toBeCloseTo(0);
  expect(
    world
      .getMapGeometry(hall.id)
      .getSolidSpansAt(sample.x * 5, sample.z * 5)
      .at(-1).top
  ).toBeCloseTo(12 / 0.3);
  expect(placeablesOn(world, hall, 'HF_Cas_Table_Feast_Long_01')).toHaveLength(8);
  expect(placeablesOn(world, hall, 'HF_Cas_Chandelier_Iron_Ring_01')).toHaveLength(4);
  const [throne] = placeablesOn(world, hall, 'HF_Cas_Throne_Royal_01');
  expect(Math.cos(throne.angleRadians)).toBeCloseTo(-1);
  expect(
    world
      .getConnections(hall.id)
      .map(
        ({ ends }) => world.getMapSnapshot(ends.find(({ mapId }) => mapId !== hall.id).mapId).name
      )
      .sort()
  ).toEqual(['Receiving & waiting', 'Serving pantry']);
});

test('the hall side bays keep the mounted decoration and high glazing clear of the piers', () => {
  const { scene } = assemble();
  const hall = scene.maps.find(({ name }) => name === 'Great Hall');
  const firstRoom = source.rooms.find(({ id }) => id === 'hall');
  const left = Math.min(...firstRoom.points.map(([x]) => x)) / 0.3;
  const right = Math.max(...firstRoom.points.map(([x]) => x)) / 0.3;
  const wallDressing = hall.terrain.geometry.volumes
    .filter(({ id }) => /:pier:|:glazing$|:livery:\d+$/.test(id))
    .map(({ id, bounds }) => ({ id, ...bounds }));
  const fittings = source.parts.filter(
    ({ room, name }) => room === 'hall' && name === 'HF_Cas_Tapestry_Hunt_01'
  );
  expect(fittings).toHaveLength(4);
  for (const { position, quaternion, name } of fittings) {
    const original = source.models.find(({ source: src }) => src === name);
    const box = new Box3(new Vector3(...original.min), new Vector3(...original.max)).applyMatrix4(
      new Matrix4().compose(
        new Vector3(...position),
        new Quaternion(...quaternion),
        new Vector3(1, 1, 1)
      )
    );
    const localFeet = (point) => campaignToMapFeet(hall, point.divideScalar(0.3));
    wallDressing.push({ id: name, min: localFeet(box.min), max: localFeet(box.max) });
  }
  const wallX = (x) => campaignToMapFeet(hall, { x, y: 0, z: 0 }).x;
  for (const side of [left, right].map(wallX)) {
    const bayItems = wallDressing.filter(
      ({ min, max }) => Math.abs((min.x + max.x) / 2 - side) < 2.5
    );
    expect(bayItems.some(({ id }) => id.endsWith(':glazing'))).toBe(true);
    const conflicts = bayItems.flatMap((first, index) =>
      bayItems
        .slice(index + 1)
        .filter((second) =>
          ['y', 'z'].every(
            (axis) => first.max[axis] >= second.min[axis] && second.max[axis] >= first.min[axis]
          )
        )
        .map((second) => [first.id, second.id])
    );
    expect(conflicts).toEqual([]);
  }
});

test('all reviewed doors and all three real stair flights cross between supported rooms in both directions', () => {
  const { scene, context } = assemble();
  const reopen = decodeScene(encodeScene(scene, context), context);
  const world = CampaignWorld.fromScene(reopen, context);
  expect(world.getConnections().filter(({ kind }) => kind === 'stairs')).toHaveLength(3);
  for (const connection of world.getConnections()) {
    if (connection.kind === 'door') world.setDoorState(connection.id, { open: true });
    for (const [index, end] of connection.ends.entries()) {
      const map = world.getMapSnapshot(end.mapId);
      try {
        expect(
          world.planConnection(connection.id, map.id, mapFeetToLocalWorld(map, end.positionFeet))
            .targetMapId
        ).toBe(connection.ends[1 - index].mapId);
      } catch (error) {
        throw new Error(`${connection.name} from ${map.name}: ${error.message}`, { cause: error });
      }
    }
    if (connection.kind === 'door') world.setDoorState(connection.id, { open: false });
  }
});

test('only the ceremonial entrance swings two leaves clear of the aisle while retaining the stone arch', () => {
  const { scene, context } = assemble();
  const world = CampaignWorld.fromScene(scene, context);
  const hall = scene.maps.find(({ name }) => name === 'Great Hall');
  const reception = scene.maps.find(({ name }) => name === 'Receiving & waiting');
  const routes = world.getConnections(hall.id);
  const door = routes.find(({ ends }) => ends.some(({ mapId }) => mapId === reception.id));
  const service = routes.find(({ id }) => id !== door.id);
  const view = hearthfoldHallDoorView(world, door);
  const at = (x, y, z) => ({
    x: view.pointFeet.x + x,
    y: view.pointFeet.y + y,
    z: view.pointFeet.z + z,
  });
  const occupied = (cells, point) =>
    cells.some(({ bounds, planes }) => pointInsideSolid(point, { ...bounds, planes }));
  const closed = doorLeafCells(world, door);
  expect(closed).toHaveLength(2);
  expect(occupied(closed, at(-view.widthFeet / 4, 3, 0))).toBe(true);
  expect(occupied(closed, at(view.widthFeet / 4, 3, 0))).toBe(true);
  expect(doorLeafCells(world, service)).toHaveLength(1);
  world.setDoorState(door.id, { open: true });
  const reopened = CampaignWorld.fromScene(
    decodeScene(encodeScene(world.save(), context), context),
    context
  );
  const savedDoor = reopened.getConnections(hall.id).find(({ id }) => id === door.id);
  const open = doorLeafCells(reopened, savedDoor);
  expect(open).toHaveLength(2);
  for (const side of [-1, 1]) {
    expect(occupied(open, at((side * view.widthFeet) / 2, 3, view.widthFeet / 4))).toBe(true);
    expect(occupied(open, at((side * view.widthFeet) / 4, 3, 0))).toBe(false);
  }
  const collision = physicalDoorCells(reopened, savedDoor);
  expect(occupied(collision, at(0, 5, 0))).toBe(false);
  expect(occupied(collision, at(view.widthFeet * 0.46, view.heightFeet * 0.95, 0))).toBe(true);
});

test('the open library and intake share a board and retain the expanded 60 and 24 case collections', () => {
  const { scene, context } = assemble();
  const world = CampaignWorld.fromScene(scene, context);
  const library = scene.maps.find(({ name }) => name === 'Round library and archive intake');
  const manuscripts = scene.maps.find(({ name }) => name === 'Restricted manuscripts');
  for (const [x, z] of [
    [-13.5, 28],
    [-1, 25],
  ])
    expect(
      world.findLocalSupport(
        library.id,
        world.toMapPosition(library.id, { x: x / 0.3, y: 0, z: z / 0.3 })
      )
    ).not.toBeNull();
  expect(placeablesOn(world, library, 'HF_Fur_Bookshelf_Full_01')).toHaveLength(60);
  expect(placeablesOn(world, manuscripts, 'HF_Fur_Bookshelf_Full_01')).toHaveLength(24);
  expect(world.getConnections(library.id).some(({ name }) => name === 'Great Hall door')).toBe(
    false
  );
});

test('the upper stair approach does not include the hidden lower archive', () => {
  const { scene, context } = assemble();
  const world = CampaignWorld.fromScene(scene, context);
  const manuscripts = scene.maps.find(({ name }) => name === 'Restricted manuscripts');
  const assets = playerRenderAssets(world, manuscripts.id);
  expect(assets.maps.map(({ id }) => id)).toEqual([manuscripts.id]);
  expect(assets.logicalPassages.find(({ stairProfile }) => stairProfile)?.mapId).toBe(
    manuscripts.id
  );
  expect(() => validatePlayerAssets(assets)).not.toThrow();
});

test('a closed hall door remains selectable without publishing the unseen Great Hall', () => {
  const { scene, context } = assemble();
  const world = CampaignWorld.fromScene(scene, context);
  const receiving = scene.maps.find(({ name }) => name === 'Receiving & waiting');
  const hall = scene.maps.find(({ name }) => name === 'Great Hall');
  const door = world
    .getConnections(receiving.id)
    .find(({ ends }) => ends.some(({ mapId }) => mapId === hall.id));
  const assets = playerRenderAssets(world, receiving.id);
  expect(assets.maps.map(({ id }) => id)).toEqual([receiving.id]);
  expect(assets.connections.some(({ id }) => id === door.id)).toBe(false);
  const approach = assets.logicalPassages.find(({ id }) => id === door.id);
  expect(approach).toMatchObject({ kind: 'door', open: false, mapId: receiving.id });
  expect(approach).not.toHaveProperty('ends');
  expect(approach.openingFeet.max.y).toBeCloseTo(2.85 / 0.3);
  const panel = assets.doorPanels.find(({ id }) => id === door.id);
  expect(panel.mapIds).toEqual([receiving.id]);
  expect(panel.hallDoor.open).toBe(false);
  expect(panel.hallDoor.widthFeet).toBeCloseTo(2.8 / 0.3);
  expect(() => validatePlayerAssets(assets)).not.toThrow();
  const malformed = JSON.parse(JSON.stringify(assets));
  malformed.doorPanels.find(({ id }) => id === door.id).hallDoor.destination = hall.id;
  expect(() => validatePlayerAssets(malformed)).toThrow(/door appearance/i);
});

test('an authored or occupied map is not replaced when preparing the revised castle', () => {
  const { scene, context } = fixture();
  scene.terrain.geometry = new TerrainEngine(25, 25).geometry.save();
  scene.terrain.heights[0][0] = 1;
  const before = JSON.stringify(scene);
  expect(() => prepareHearthfoldCastleLayout(scene, context, source)).toThrow(/blank/i);
  expect(JSON.stringify(scene)).toBe(before);
});
