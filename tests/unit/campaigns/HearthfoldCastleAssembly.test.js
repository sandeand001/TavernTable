import fs from 'node:fs/promises';
import path from 'node:path';
import { webcrypto } from 'node:crypto';
import { TextDecoder } from 'node:util';
import * as three from 'three';
import { Box3, Vector3 } from 'three';
import CampaignWorld from '../../../src/campaigns/CampaignWorld.js';
import { decodeScene, encodeScene } from '../../../src/campaigns/CampaignScene.js';
import {
  campaignToMapFeet,
  mapFeetToCampaign,
  mapFeetToLocalWorld,
} from '../../../src/campaigns/CampaignCoordinates.js';
import {
  alderNativeRoomPlan,
  attachAlderTurretRooms,
  completeAlderNativeLayout,
  prepareHearthfoldCastleLayout,
  refitAlderNativeCirculation,
} from '../../../src/campaigns/HearthfoldCastleAssembly.js';
import {
  loadHearthfoldCastleSource,
  loadRevisedAlderCourt,
} from '../../../src/campaigns/HearthfoldCastleSources.js';
import {
  alderExteriorParts,
  alderTurretReferenceMap,
  attachAlderExterior,
  prepareAlderExteriorLayout,
} from '../../../src/campaigns/HearthfoldAlderExterior.js';
import { installAlderNativeFurnishings } from '../../../src/campaigns/HearthfoldAlderFurnishings.js';
import { logicalPassageEndpoint } from '../../../src/campaigns/CampaignLogicalPassageTravel.js';
import { playerRenderAssets } from '../../../src/campaigns/PlayerPresentation.js';
import { validatePlayerAssets } from '../../../src/campaigns/PlayerPublicProtocol.js';
import { TerrainEngine } from '../../../src/terrain/TerrainEngine.js';
import {
  cellIntersectsSolid,
  clipCell,
  createBoxCell,
  pointInsideSolid,
} from '../../../src/terrain/ConvexGeometry.js';
import { MAX_STEP_HEIGHT_FEET } from '../../../src/config/TokenMovementConfig.js';
import { planPhysicalSurfaceMovement } from '../../../src/entities/creatures/movement/PhysicalSurfaceMovement.js';
import { samplePhysicalMovement } from '../../../src/entities/creatures/physicalMovementPath.js';
import { navigationGeometry } from '../../../src/entities/creatures/movement/surfaceGeometry.js';
import {
  ALDER_GATE,
  ALDER_KEEP_DOORS,
  ALDER_TURRET_DOOR,
  alderGateCells,
  alderGateView,
  alderMappedDoorView,
  alderSingleDoorView,
  alderTurretDoorView,
} from '../../../src/campaigns/HearthfoldAlderFittings.js';
import { hearthfoldGateControls } from '../../../src/campaigns/HearthfoldGatehouse.js';
import { nearbyDoors } from '../../../src/campaigns/CampaignDoors.js';
import { getConnectionTravelOption } from '../../../src/campaigns/CampaignTravel.js';
import PublicPlayerLocation from '../../../src/campaigns/PublicPlayerLocation.js';
import { castleRoomBoundaryWalls } from '../../../src/scene/terrain/BoundaryWallCutaway.js';
import { TerrainVolumeMeshBuilder } from '../../../src/scene/terrain/TerrainVolumeMeshBuilder.js';
import { doorLeafCells, physicalDoorCells } from '../../../src/campaigns/CampaignDoors.js';
import { hearthfoldHallDoorView } from '../../../src/campaigns/HearthfoldHallDoor.js';
import { installAlderCellarHatch } from '../../../src/campaigns/HearthfoldCellarHatch.js';
import { alderCasementFlightPoint } from '../../../src/campaigns/HearthfoldAlderWindows.js';
import { HEARTHFOLD_CHAPEL_KIT } from '../../../src/config/assets/HearthfoldAssets.js';
import { fixture } from '../../helpers/buildingDesignFixtures.js';

const root = path.resolve(__dirname, '..', '..', '..');
let source;
let nativeExterior;
beforeAll(async () => {
  globalThis.TextDecoder ??= TextDecoder;
  const options = {
    crypto: webcrypto,
    fetchResource: async (url) => {
      const bytes = await fs.readFile(path.join(root, ...url.split('/')));
      return { ok: true, arrayBuffer: async () => Uint8Array.from(bytes).buffer };
    },
  };
  [source, nativeExterior] = await Promise.all([
    loadRevisedAlderCourt(options),
    loadHearthfoldCastleSource('court', options),
  ]);
});

function assemble(options) {
  const { scene, context } = fixture();
  scene.terrain.geometry = new TerrainEngine(25, 25).geometry.save();
  const result = prepareHearthfoldCastleLayout(scene, context, source, options);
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

test('the hall matches the high arched windows and livery across both sides and around the throne', () => {
  const { scene, context } = assemble();
  const hall = scene.maps.find(({ name }) => name === 'Great Hall');
  const world = CampaignWorld.fromScene(scene, context);
  const { volumes } = hall.terrain.geometry;
  const arches = volumes.filter(({ id }) => /:hall:window:\d+:surround$/.test(id));
  const piers = volumes.filter(({ id }) => id.includes(':pier:'));
  expect(arches).toHaveLength(8);
  expect(volumes.some(({ id }) => /:livery:|:glazing$/.test(id))).toBe(false);
  const meters = (point) => {
    const { x, y, z } = mapFeetToCampaign(hall, point);
    return new Vector3(x, y, z).multiplyScalar(0.3);
  };
  const boxAt = ({ bounds: { min, max } }) => new Box3(meters(min), meters(max));
  const sizes = arches.map((item) => {
    const box = boxAt(item);
    for (const pier of piers) expect(box.intersectsBox(boxAt(pier))).toBe(false);
    const { x, y, z } = box.getSize(new Vector3());
    return [Math.max(x, z), y, box.min.y].map((n) => n.toFixed(5)).join(',');
  });
  expect(new Set(sizes).size).toBe(1);
  const centers = arches.map((item) => boxAt(item).getCenter(new Vector3()));
  const position = (entry) =>
    meters({
      x: (entry.gridX + entry.gridOffsetX + 0.5) * 5,
      y: (entry.heightOffset * 5) / hall.grid.tileWorldSize,
      z: (entry.gridY + entry.gridOffsetY + 0.5) * 5,
    });
  const heraldry = placeablesOn(world, hall, 'HF_Cas_Tapestry_Heraldic_01').map(position);
  const hunts = placeablesOn(world, hall, 'HF_Cas_Tapestry_Hunt_01').map(position);
  const sorted = (points, axis) =>
    points.map((point) => +point[axis].toFixed(5)).sort((a, b) => a - b);
  for (const side of [(p) => p.x < 1, (p) => p.x > 17]) {
    expect(sorted(centers.filter(side), 'z')).toEqual([19.5, 25.5, 31.5]);
    expect(sorted(heraldry.filter(side), 'z')).toEqual(sorted(centers.filter(side), 'z'));
    expect(sorted(hunts.filter(side), 'z')).toEqual([13.5, 36.75]);
  }
  const rear = (point) => point.z > 38;
  expect(sorted(centers.filter(rear), 'x')).toEqual([5, 13]);
  expect(sorted(heraldry.filter(rear), 'x')).toEqual([5, 13]);
  expect(new Set(sorted(heraldry, 'y')).size).toBe(1);

  const roses = hall.terrain.placeables.filter(
    ({ modelKey }) => modelKey === HEARTHFOLD_CHAPEL_KIT.roseWindow
  );
  expect(roses).toHaveLength(1);
  const center = position(roses[0]);
  const [throne] = placeablesOn(world, hall, 'HF_Cas_Throne_Royal_01');
  expect(center.x).toBeCloseTo(position(throne).x);
  expect(Math.cos(roses[0].angleRadians)).toBeCloseTo(-1);
  const walls = world.getMapGeometry(hall.id).getSolidCells();
  const stoneAt = (z) => {
    const point = campaignToMapFeet(hall, { x: center.x / 0.3, y: center.y / 0.3, z: z / 0.3 });
    return walls.some(({ bounds, planes }) => pointInsideSolid(point, { ...bounds, planes }));
  };
  expect(stoneAt(38.91)).toBe(false);
  expect(stoneAt(38.995)).toBe(true);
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

test('ordinary keep leaves meet both jambs just below the straight lintel', () => {
  const { scene, context } = assemble();
  const world = CampaignWorld.fromScene(scene, context);
  const doors = world
    .getConnections()
    .filter(({ doorProfile }) => Object.values(ALDER_KEEP_DOORS).includes(doorProfile));
  expect(doors.length).toBeGreaterThan(0);
  for (const door of doors) {
    const [leaf] = doorLeafCells(world, door, { open: false });
    const {
      bounds: { min, max },
    } = world.getMapGeometry(door.feature.mapId).getVolume(door.feature.volumeIds[0]);
    const along = max.x - min.x > max.z - min.z ? 'x' : 'z';
    const high = { x: (min.x + max.x) / 2, y: max.y - 0.12, z: (min.z + max.z) / 2 };
    for (const nearJamb of [min[along] + 0.12, max[along] - 0.12])
      expect(
        pointInsideSolid({ ...high, [along]: nearJamb }, { ...leaf.bounds, planes: leaf.planes })
      ).toBe(true);
  }
});

test('the cellar stair has a supported guard around its open upper well', () => {
  const { scene, context } = assemble();
  const world = CampaignWorld.fromScene(scene, context);
  const stair = world.getConnections().find(({ id }) => id.endsWith(':cellar-stair'));
  const upper = world.getMapGeometry(stair.ends[1].mapId);
  const posts = upper.save().volumes.filter(({ id }) => id.includes(':well-guard:post-'));
  expect(posts.length).toBeGreaterThan(2);
  for (const {
    bounds: { min, max },
  } of posts)
    expect(
      upper
        .getSolidSpansAt((min.x + max.x) / 2, (min.z + max.z) / 2)
        .some(({ bottom, top }) => bottom < -0.05 && top >= 0)
    ).toBe(true);
  expect(stair.feature.volumeIds.some((id) => id.includes(':lower-guard:rail-'))).toBe(true);
});

test('the iron cellar hatch seals and supports the well until opened and preserves the stair connection', () => {
  const { scene, context } = assemble({ hatchedCellar: true });
  const id = installAlderCellarHatch(scene);
  const world = CampaignWorld.fromScene(scene, context);
  const stair = world.getConnections().find(({ id }) => id.endsWith(':cellar-stair'));
  const hatch = world.getInteriorHatches().find((entry) => entry.id === id);
  const upper = world.getMapSnapshot(hatch.mapId);
  const lower = world.getMapSnapshot(stair.ends[0].mapId);
  const underLid = upper.originFeet.y + hatch.bounds.min.y;
  for (const id of stair.feature.volumeIds) {
    const part = world.getMapGeometry(lower.id).getVolume(id);
    expect(lower.originFeet.y + part.bounds.max.y).toBeLessThan(underLid);
  }
  const floor = world.getMapGeometry(upper.id).getSolidCells();
  for (const x of [hatch.bounds.min.x + 0.1, hatch.bounds.max.x - 0.1])
    for (const z of [hatch.bounds.min.z + 0.1, hatch.bounds.max.z - 0.1])
      expect(
        floor.some(({ bounds, planes }) =>
          pointInsideSolid({ x, y: hatch.bounds.max.y - 0.05, z }, { ...bounds, planes })
        )
      ).toBe(false);
  const point = mapFeetToLocalWorld(upper, {
    x: (hatch.bounds.min.x + hatch.bounds.max.x) / 2 + 1.5,
    y: hatch.bounds.max.y,
    z: (hatch.bounds.min.z + hatch.bounds.max.z) / 2,
  });
  expect(world.findLocalSupport(upper.id, point)?.id).toBe(`hatch:${id}`);
  const route = (instance, index) => {
    const end = stair.ends[index];
    return instance.planConnection(
      stair.id,
      end.mapId,
      mapFeetToLocalWorld(instance.getMapSnapshot(end.mapId), end.positionFeet)
    );
  };
  expect(() => route(world, 1)).toThrow(/closed opening/i);
  expect(
    playerRenderAssets(world, upper.id).doorPanels.find((door) => door.id === id).hatch.open
  ).toBe(false);
  world.setDoorState(id, { open: true });
  const reopened = CampaignWorld.fromScene(
    decodeScene(encodeScene(world.save(), context), context),
    context
  );
  expect(reopened.getInteriorHatches().find((entry) => entry.id === id).open).toBe(true);
  expect(route(reopened, 0).targetMapId).toBe(stair.ends[1].mapId);
  expect(route(reopened, 1).targetMapId).toBe(stair.ends[0].mapId);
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

test('the native courtyard preserves garrison support and opens the actual gate and distinct intake postern', () => {
  const { scene, context } = fixture();
  scene.terrain.geometry = new TerrainEngine(25, 25).geometry.save();
  const plan = prepareAlderExteriorLayout(scene, context, nativeExterior);
  const [outside] = plan.maps;
  const world = CampaignWorld.fromScene(plan, context);
  const geometry = world.getMapGeometry(outside.id);
  const clearanceAt = (x, z, maxFloorFeet = 0.65) => {
    const point = campaignToMapFeet(outside, { x: x / 0.3, y: 0, z: z / 0.3 });
    const floor = geometry.findSupport(point.x, point.z, {
      belowFeet: maxFloorFeet,
      clearanceFeet: 5,
    });
    if (!floor) return false;
    return geometry.isGroundSpaceClear(
      {
        min: { x: point.x - 0.5, y: floor.heightFeet + 1e-5, z: point.z - 0.5 },
        max: { x: point.x + 0.5, y: floor.heightFeet + 5, z: point.z + 0.5 },
      },
      floor.heightFeet + MAX_STEP_HEIGHT_FEET
    );
  };
  const gate = [-17, -16, -15, -14, -13];
  const postern = [13.5, 14.5, 15.5, 16, 16.5];
  expect(gate.map((z) => [z, clearanceAt(10, z, MAX_STEP_HEIGHT_FEET)])).toEqual(
    gate.map((z) => [z, true])
  );
  expect(postern.map((z) => [z, clearanceAt(-1.5, z)])).toEqual(postern.map((z) => [z, true]));
  expect(clearanceAt(15, -15)).toBe(false);
  const intake = alderExteriorParts(nativeExterior).find(
    ({ position: [x, y, z] }) => x === -2 && y === 0 && z === 16
  );
  expect(intake.name).toBe('HF_Cas_Body_Postern_01');
  expect(
    nativeExterior.recipe.exterior.find(
      ({ position: [x, y, z] }) => x === -2 && y === 0 && z === 16
    ).name
  ).toBe('HF_Cas_Body_Straight_01');
});

test('all six native turret base doors face the courtyard without moving the tower footprints', () => {
  const { scene, context } = fixture();
  scene.terrain.geometry = new TerrainEngine(25, 25).geometry.save();
  const [outside] = prepareAlderExteriorLayout(scene, context, nativeExterior).maps;
  const originals = new Map(
    nativeExterior.models.map(({ source, modelKey }) => [source, modelKey])
  );
  const stacks = new Map();
  const pieces = nativeExterior.recipe.exterior.filter(({ name }) =>
    /^HF_Cas_Tower_Round_Base_/.test(name)
  );
  const near = (a, b) => Math.abs(a - b) < 1e-6;
  for (const {
    name,
    position: [x, y, z],
  } of pieces) {
    const [placement] = outside.terrain.placeables.filter((entry) => {
      if (entry.modelKey !== originals.get(name)) return false;
      const position = mapFeetToCampaign(outside, {
        x: (entry.gridX + 0.5 + entry.gridOffsetX) * 5,
        y: (entry.heightOffset * 5) / outside.grid.tileWorldSize,
        z: (entry.gridY + 0.5 + entry.gridOffsetY) * 5,
      });
      return near(position.x * 0.3, x) && near(position.y * 0.3, y) && near(position.z * 0.3, z);
    });
    expect(placement).toBeDefined();
    const stack = `${x},${z}`;
    stacks.set(stack, placement.angleRadians);
  }
  const [ward] = nativeExterior.recipe.site.wards;
  const xs = ward.points.map(([x]) => x);
  const zs = ward.points.map(([, z]) => z);
  const blocked = [];
  for (const [center, angle] of stacks) {
    const [x, z] = center.split(',').map(Number);
    // Both sides of the native south-facing door mouth must clear the 1.2 m curtain half-depth.
    for (const offset of [-0.65, 0.65]) {
      const px = x + offset * Math.cos(angle) - 2.68 * Math.sin(angle);
      const pz = z - offset * Math.sin(angle) - 2.68 * Math.cos(angle);
      if (
        px <= Math.min(...xs) + 1.2 ||
        px >= Math.max(...xs) - 1.2 ||
        pz <= Math.min(...zs) + 1.2 ||
        pz >= Math.max(...zs) - 1.2
      )
        blocked.push(center);
    }
  }
  expect(stacks.size).toBe(6);
  expect(blocked).toEqual([]);
});

test('the entrance knights face arrivals without shifting their original plinths', () => {
  const { scene, context } = fixture();
  scene.terrain.geometry = new TerrainEngine(25, 25).geometry.save();
  const [outside] = prepareAlderExteriorLayout(scene, context, nativeExterior).maps;
  const statues = outside.terrain.placeables.filter(({ modelKey }) =>
    modelKey.includes('statue-knight')
  );
  const originals = nativeExterior.recipe.exterior.filter(
    ({ name }) => name === 'HF_Cas_Statue_Knight_01'
  );
  expect(statues).toHaveLength(2);
  for (const [index, statue] of statues.entries()) {
    const position = mapFeetToCampaign(outside, {
      x: (statue.gridX + 0.5 + statue.gridOffsetX) * 5,
      y: (statue.heightOffset * 5) / outside.grid.tileWorldSize,
      z: (statue.gridY + 0.5 + statue.gridOffsetY) * 5,
    });
    for (const [axis, coordinate] of ['x', 'y', 'z'].entries())
      expect(position[coordinate] * 0.3).toBeCloseTo(originals[index].position[axis], 6);
    expect(Math.sin(statue.angleRadians)).toBeCloseTo(0, 6);
    expect(Math.cos(statue.angleRadians)).toBeCloseTo(-1, 6);
  }
});

function nativeTurretWorld(options, rooms = source) {
  const { scene, context } = fixture();
  scene.terrain.geometry = new TerrainEngine(25, 25).geometry.save();
  const interiors = prepareHearthfoldCastleLayout(scene, context, rooms, options);
  const exterior = prepareAlderExteriorLayout(scene, context, nativeExterior);
  const plan = attachAlderExterior(interiors, exterior, nativeExterior, rooms, context);
  attachAlderTurretRooms(plan, nativeExterior, context);
  const world = CampaignWorld.fromScene(decodeScene(encodeScene(plan, context), context), context);
  return { world, outside: world.getMapSnapshot(plan.view.mapId), context };
}

function finishedAlder() {
  const rooms = alderNativeRoomPlan(source);
  const { world, outside, context } = nativeTurretWorld({ separateServiceLink: true }, rooms);
  const scene = world.save();
  const ownerId = outside.id.slice(0, -':alder-exterior'.length);
  const originalWindows = scene.logicalPassages.filter(({ kind }) => kind === 'window');
  refitAlderNativeCirculation(scene, context, rooms, nativeExterior, ownerId);
  completeAlderNativeLayout(scene, context, rooms, nativeExterior, ownerId);
  const fitted = CampaignWorld.fromScene(
    decodeScene(encodeScene(scene, context), context),
    context
  );
  return { scene, outside, ownerId, originalWindows, fitted };
}

test('Alder’s finished routes reach the household from the playable ward without changing any casement', () => {
  const { scene, outside, ownerId, originalWindows, fitted } = finishedAlder();
  expect(scene.logicalPassages.filter(({ kind }) => kind === 'window')).toEqual(originalWindows);
  const reached = new Set([outside.id]);
  const doorsAndStairs = [...scene.connections, ...scene.logicalPassages].filter(
    ({ kind }) => kind === 'door' || kind === 'stairs'
  );
  for (const id of reached) {
    for (const { ends } of doorsAndStairs)
      if (ends.some(({ mapId }) => mapId === id)) for (const end of ends) reached.add(end.mapId);
  }
  expect([...reached].sort()).toEqual(scene.maps.map(({ id }) => id).sort());
  expect(reached.has(ownerId)).toBe(false);
  expect(reached.has(`${ownerId}:alder:porch`)).toBe(false);
  expect(reached.has(`${ownerId}:alder:receiving`)).toBe(false);
  const grand = scene.logicalPassages.find(({ id }) => id === `${ownerId}:alder-door:0`);
  expect(grand.ends.map(({ mapId }) => mapId)).toEqual([outside.id, `${ownerId}:alder:hall`]);
  for (const end of grand.ends) {
    const map = fitted.getMapSnapshot(end.mapId);
    const assets = playerRenderAssets(fitted, map.id);
    expect(() => validatePlayerAssets(assets)).not.toThrow();
    const panel = assets.doorPanels.find(({ id }) => id === grand.id);
    expect(panel).toMatchObject({ mapIds: [map.id], hallDoor: { open: false } });
  }
  const household = scene.logicalPassages.find(({ id }) => id === `${ownerId}:alder-door:10`);
  expect(household.ends.map(({ mapId }) => mapId)).toEqual([
    outside.id,
    `${ownerId}:alder:east-entry`,
  ]);
  const ward = fitted.getMapSnapshot(outside.id);
  const reference = alderTurretReferenceMap(ward, nativeExterior);
  const toNative = (point) => campaignToMapFeet(reference, mapFeetToCampaign(ward, point));
  const columns = ward.terrain.placeables
    .filter(({ modelKey }) => modelKey === 'hearthfold-castles-cas-pillar-marble-01-611a2065')
    .map(({ gridX, gridY, gridOffsetX, gridOffsetY }) =>
      toNative({ x: (gridX + 0.5 + gridOffsetX) * 5, y: 0, z: (gridY + 0.5 + gridOffsetY) * 5 })
    );
  const wing = nativeExterior.design.exteriorFootprints.find(
    ({ id, purpose }) => id === 'hall' && purpose === 'private'
  );
  const side = Math.max(...wing.points.map(([x]) => x));
  const axis = side - 2;
  for (const x of [axis - 2, axis + 2]) {
    for (const z of [-4, 0, 4])
      expect(columns.some((p) => Math.hypot(p.x - x / 0.3, p.z - z / 0.3) < 1e-5)).toBe(true);
  }
  const entry = alderMappedDoorView(ward, household.ends[0], false);
  const leaf = toNative(entry.pointFeet);
  expect(leaf.x * 0.3).toBeCloseTo(axis);
  expect(toNative(entry.approachFeet).x).toBeCloseTo(leaf.x);
  expect(leaf.z * 0.3).toBeGreaterThan(6.6);
  expect(leaf.z * 0.3).toBeLessThan(8);
  const floor = fitted.getMapGeometry(ward.id);
  const nativePoint = (x, z) =>
    campaignToMapFeet(ward, mapFeetToCampaign(reference, { x: x / 0.3, y: 0, z: z / 0.3 }));
  const grade = (x, z) => {
    const p = nativePoint(x, z);
    return floor.findSupport(p.x, p.z, { belowFeet: 1, clearanceFeet: 5 }).heightFeet * 0.3;
  };
  for (const z of [-3, 0, 4.5, 6]) {
    for (const offset of [-1.3, 0, 1.3]) expect(grade(axis + offset, z)).toBeCloseTo(0.04, 5);
    for (const offset of [-1.6, 1.6]) expect(grade(axis + offset, z)).toBeCloseTo(0.015, 5);
    expect(grade(24, z)).toBeLessThanOrEqual(0.05 + 1e-5);
  }
  for (const z of [6.7, 6.9, leaf.z * 0.3 - 0.01])
    expect(grade(axis, z)).toBeCloseTo(entry.approachFeet.y * 0.3, 5);
  const mouth = nativePoint(axis, -3);
  const support = floor.findSupport(mouth.x, mouth.z, { belowFeet: 1, clearanceFeet: 5 });
  const geometry = navigationGeometry({
    campaignWorld: fitted,
    campaignMapId: ward.id,
    spatial: { tileWorldSize: ward.grid.tileWorldSize },
    terrainEngine: { geometry: floor },
  });
  const walk = planPhysicalSurfaceMovement({
    geometry,
    start: { ...mouth, y: support.heightFeet },
    goal: entry.approachFeet,
    allowanceFeet: 36,
    mapId: ward.id,
  });
  expect(walk.status).toBe('complete');
  for (const door of [grand, household]) {
    fitted.setDoorState(door.id, { open: true });
    for (const [index, end] of door.ends.entries()) {
      const map = fitted.getMapSnapshot(end.mapId);
      const origin = logicalPassageEndpoint(map, end).world;
      expect(fitted.planLogicalPassage(door.id, map.id, origin).targetMapId).toBe(
        door.ends[1 - index].mapId
      );
    }
  }
  const archive = scene.connections.find(({ id }) => id === `${ownerId}:alder-archive-door`);
  expect(archive).toMatchObject({
    doorProfile: ALDER_KEEP_DOORS.archive,
    open: false,
    locked: true,
  });
});

test('the household entrance fits below the original wing wall without a projecting lower corner', () => {
  const { fitted, outside } = finishedAlder();
  const ward = fitted.getMapSnapshot(outside.id);
  const reference = alderTurretReferenceMap(ward, nativeExterior);
  const geometry = fitted.getMapGeometry(ward.id);
  const at = (x, z) =>
    campaignToMapFeet(ward, mapFeetToCampaign(reference, { x: x / 0.3, y: 0, z: z / 0.3 }));
  const solidAt = (x, z, y) => {
    const p = at(x, z);
    return geometry
      .getSolidSpansAt(p.x, p.z)
      .some(({ bottom, top }) => bottom < y / 0.3 && top > y / 0.3);
  };
  for (const z of [8.5, 9.5, 10.5, 11.5, 13]) {
    for (const x of [20.9, 21.3, 21.9, 22.6]) {
      expect(solidAt(x, z, 5)).toBe(x < 21.2);
      expect(solidAt(x, z, 1)).toBe(solidAt(x, z, 5));
    }
  }
  const solar = fitted
    .getLogicalPassages(ward.id)
    .find(({ ends }) => ends.some(({ mapId }) => mapId.endsWith(':solar')));
  expect(solar.window.exterior.x).toBeLessThan(at(16, 0).x);
  expect(solar.window.maxCreatureSize).toBe('small');
});

test('the east gallery ends at the stair room, with the throne door on the right when entering', () => {
  const { ownerId, fitted } = finishedAlder();
  const gallery = fitted.getMapSnapshot(`${ownerId}:alder:east-gallery`);
  const stair = fitted.getMapSnapshot(`${ownerId}:alder:guarded-stair`);
  const threshold = (suffix) => fitted.getConnections().find(({ id }) => id.endsWith(suffix));
  const frontDoor = threshold(':alder-door:11');
  const endDoor = threshold(':alder-door:14');
  const privateDoor = threshold(':alder-household-door');
  const centre = (door) =>
    mapFeetToCampaign(
      fitted.getMapSnapshot(door.feature.mapId),
      alderSingleDoorView(fitted, door).pointFeet
    );
  const end = centre(endDoor);
  const floor = (map, name) =>
    fitted.getMapGeometry(map.id).getVolume(`${map.id}:${name}:floor`).bounds;
  const aisle = floor(gallery, 'east-gallery');
  const landing = floor(stair, 'guarded-stair');
  const back = mapFeetToCampaign(gallery, aisle.max);
  expect(end.x).toBeCloseTo(centre(frontDoor).x);
  expect(end.z).toBeCloseTo(back.z);
  expect(end.z).toBeCloseTo(mapFeetToCampaign(stair, landing.min).z);
  expect(back.x).toBeCloseTo(mapFeetToCampaign(stair, landing.max).x);
  expect(centre(privateDoor).x).toBeCloseTo(mapFeetToCampaign(stair, landing.min).x);
  const direction = (door, from) => {
    const [start, finish] = [true, false].map((source) => {
      const e = door.ends.find(({ mapId }) => (mapId === from.id) === source);
      return mapFeetToCampaign(fitted.getMapSnapshot(e.mapId), e.positionFeet);
    });
    return Math.atan2(finish.z - start.z, finish.x - start.x);
  };
  const approach = direction(endDoor, gallery);
  expect(approach).toBeCloseTo(Math.PI / 2);
  expect(Math.sin(direction(privateDoor, stair) - approach)).toBeCloseTo(1);
  fitted.setDoorState(endDoor.id, { open: true });
  assertCrossing(fitted, endDoor, endDoor.ends[0], endDoor.ends[1]);
  assertCrossing(fitted, endDoor, endDoor.ends[1], endDoor.ends[0]);
});

test('the throne bay opens directly into the guarded stair, not the antechamber', () => {
  const { ownerId, fitted } = finishedAlder();
  const internal = fitted
    .getConnections()
    .find(({ id }) => id === `${ownerId}:alder-household-door`);
  expect(internal).toMatchObject({
    locked: true,
    open: false,
    ends: [{ mapId: `${ownerId}:alder:hall` }, { mapId: `${ownerId}:alder:guarded-stair` }],
  });
  const [hallEnd, wingEnd] = internal.ends;
  const hall = fitted.getMapSnapshot(hallEnd.mapId);
  const [throne] = placeablesOn(fitted, hall, 'HF_Cas_Throne_Royal_01');
  const door = alderSingleDoorView(fitted, internal);
  const zFeet = (p) => (p.gridY + 0.5 + p.gridOffsetY) * 5;
  expect(Math.abs(zFeet(throne) - door.pointFeet.z)).toBeLessThan(2);
  const hangings = placeablesOn(fitted, hall, 'HF_Cas_Tapestry_Hunt_01').filter(
    (p) => Math.abs(zFeet(p) - door.pointFeet.z) < 0.01
  );
  expect(hangings).toHaveLength(2);
  for (const part of hangings)
    expect((part.heightOffset * 5) / hall.grid.tileWorldSize).toBeGreaterThan(door.heightFeet);
  const oldBay = campaignToMapFeet(hall, { x: 17.95 / 0.3, y: 4, z: 15.35 / 0.3 });
  expect(
    fitted
      .getMapGeometry(hall.id)
      .getSolidSpansAt(oldBay.x, oldBay.z)
      .some(({ bottom, top }) => bottom <= oldBay.y && oldBay.y <= top)
  ).toBe(true);
  expect(
    fitted.getMapGeometry(`${ownerId}:alder:east-entry`).getVolume(`${internal.id}:antechamber`)
  ).toBeFalsy();
  const wingGeometry = fitted.getMapGeometry(wingEnd.mapId);
  const opening = wingGeometry.getVolume(`${internal.id}:stair`).bounds;
  const stair = fitted.getMapSnapshot(wingEnd.mapId);
  const hallCentre = mapFeetToCampaign(hall, door.pointFeet);
  const stairCentre = mapFeetToCampaign(stair, {
    x: (opening.min.x + opening.max.x) / 2,
    y: opening.min.y,
    z: (opening.min.z + opening.max.z) / 2,
  });
  for (const axis of ['x', 'y', 'z']) expect(stairCentre[axis]).toBeCloseTo(hallCentre[axis]);
  const livery = wingGeometry.save().volumes.filter(({ id }) => id.includes(':livery:'));
  expect(livery.length).toBeGreaterThan(0);
  expect(
    livery.some(({ bounds }) =>
      ['x', 'y', 'z'].every(
        (axis) => bounds.min[axis] < opening.max[axis] && bounds.max[axis] > opening.min[axis]
      )
    )
  ).toBe(false);
  const start = mapFeetToLocalWorld(fitted.getMapSnapshot(hallEnd.mapId), hallEnd.positionFeet);
  expect(() => fitted.planConnection(internal.id, hallEnd.mapId, start)).toThrow(/closed|locked/i);
  fitted.setDoorState(internal.id, { open: true, locked: false });
  assertCrossing(fitted, internal, hallEnd, wingEnd);
  assertCrossing(fitted, internal, wingEnd, hallEnd);
});

test('all five household landing doors face alike and swing out of the corridor', () => {
  const { fitted, ownerId } = finishedAlder();
  const landing = `${ownerId}:alder:upper-gallery`;
  const doors = fitted.getConnections(landing).filter(({ kind }) => kind === 'door');
  expect(doors).toHaveLength(5);
  for (const door of doors) {
    const view = alderSingleDoorView(fitted, door);
    expect(Math.sin(view.angleRadians)).toBeCloseTo(-1);
    const [{ bounds }] = doorLeafCells(fitted, door, { open: true });
    expect(bounds.max.x - view.pointFeet.x).toBeLessThan(0.4);
    expect(bounds.min.x).toBeLessThan(view.pointFeet.x - 5);
    fitted.setDoorState(door.id, { open: true });
    const [a, b] = door.ends;
    assertCrossing(fitted, door, a, b);
    assertCrossing(fitted, door, b, a);
  }
});

test('the royal canopy and carpet face the principal bedchamber entrance at native scale', () => {
  const { fitted, ownerId, scene } = finishedAlder();
  installAlderNativeFurnishings(scene, ownerId);
  const room = scene.maps.find(({ id }) => id === `${ownerId}:alder:bedchamber`);
  const [door] = fitted.getConnections(room.id);
  const entry = door.ends.find(({ mapId }) => mapId === room.id).positionFeet;
  const { placeables } = room.terrain;
  expect(placeables.some(({ modelKey }) => modelKey === 'hearthfold-townhouse-double-bed')).toBe(
    false
  );
  for (const key of ['cas-bed-royal-canopy', 'cas-carpet-royal-runner']) {
    const parts = placeables.filter(({ modelKey }) => modelKey.includes(key));
    expect(parts).toHaveLength(1);
    const [part] = parts;
    expect(Math.sin(part.angleRadians)).toBeCloseTo(1);
    expect((part.gridY + 0.5 + part.gridOffsetY) * 5).toBeCloseTo(entry.z);
    for (const scale of Object.values(part.persistedScale))
      expect(scale).toBeCloseTo((4 * room.grid.tileWorldSize) / 3);
  }
});

test('Alder mounts the old floating gallery lights against masonry', () => {
  const { fitted: world, scene, ownerId } = finishedAlder();
  installAlderNativeFurnishings(scene, ownerId);
  const footing = (part) => ({
    x: (part.gridX + 0.5 + part.gridOffsetX) * 5,
    z: (part.gridY + 0.5 + part.gridOffsetY) * 5,
  });
  for (const [id, count] of [
    ['east-gallery', 3],
    ['upper-gallery', 5],
  ]) {
    const map = scene.maps.find(({ id: mapId }) => mapId === `${ownerId}:alder:${id}`);
    expect(map.terrain.placeables.some(({ modelKey }) => modelKey.includes('candelabra'))).toBe(
      false
    );
    const sconces = map.terrain.placeables.filter(
      ({ modelKey }) => modelKey === 'hearthfold-hospitality-sconce-wall-brass-01'
    );
    expect(sconces).toHaveLength(count);
    for (const light of sconces) {
      const { x, z } = footing(light);
      const y = (light.heightOffset * 5) / map.grid.tileWorldSize;
      const geometry = world.getMapGeometry(map.id);
      expect(Math.sin(light.angleRadians)).toBeCloseTo(-1);
      expect(
        geometry.getSolidSpansAt(x + 0.08, z).some(({ bottom, top }) => bottom < y && y < top)
      ).toBe(true);
      expect(
        geometry.getSolidSpansAt(x - 0.7, z).some(({ bottom, top }) => bottom < y && y < top)
      ).toBe(false);
    }
  }
  const { connections, logicalPassages } = world.save();
  expect(scene.connections).toEqual(connections);
  expect(scene.logicalPassages).toEqual(logicalPassages);
});

test('the pantry and kitchen connect through an enclosed serving hall', () => {
  const { world } = nativeTurretWorld({ separateServiceLink: true });
  const pantry = world.listMaps().find(({ name }) => name === 'Serving pantry');
  const kitchen = world.listMaps().find(({ name }) => name === 'Kitchen');
  const backDoor = world
    .getConnections(pantry.id)
    .find(({ name }) => name === 'Serving pantry door');
  const corridorId = backDoor.ends.find(({ mapId }) => mapId !== pantry.id).mapId;
  const corridor = world.getMapSnapshot(corridorId);
  expect(corridor.name).toBe('Serving hall');
  const kitchenDoor = world
    .getConnections(corridor.id)
    .find(({ ends }) => ends.some(({ mapId }) => mapId === kitchen.id));
  for (const door of [backDoor, kitchenDoor]) {
    world.setDoorState(door.id, { open: true });
    const [a, b] = door.ends;
    assertCrossing(world, door, a, b);
    assertCrossing(world, door, b, a);
  }
  const [start, goal] = [backDoor, kitchenDoor].map(
    ({ ends }) => ends.find(({ mapId }) => mapId === corridor.id).positionFeet
  );
  const geometry = navigationGeometry({
    campaignWorld: world,
    campaignMapId: corridor.id,
    spatial: { tileWorldSize: corridor.grid.tileWorldSize },
    terrainEngine: { geometry: world.getMapGeometry(corridor.id) },
  });
  expect(
    planPhysicalSurfaceMovement({ geometry, start, goal, allowanceFeet: 40, mapId: corridor.id })
      .status
  ).toBe('complete');
  const middle = { x: (start.x + goal.x) / 2, z: (start.z + goal.z) / 2 };
  const spans = world.getMapGeometry(corridor.id).getSolidSpansAt(middle.x, middle.z);
  expect(
    spans.some(({ id, top }) => id.endsWith(':covered-service:floor') && Math.abs(top) < 1e-6)
  ).toBe(true);
  expect(spans.some(({ bottom, layerId }) => layerId === 'roof' && bottom > 5)).toBe(true);

  const mesh = new TerrainVolumeMeshBuilder().build({
    geometry: world.getMapGeometry(corridor.id),
    three,
    worldUnitsPerFoot: 1,
    visibleLayers: ['ground', 'stairs', 'castle'],
  });
  try {
    const positions = mesh.getAttribute('position');
    let highest = -Infinity;
    for (let index = 0; index < positions.count; index++)
      highest = Math.max(highest, positions.getY(index));
    expect(highest).toBeCloseTo(2.92 / 0.3);
  } finally {
    mesh.dispose();
  }
});

test('all six stone turret roofs have a supporting iron hatch and a two-way stair beneath it', () => {
  const { world, outside } = nativeTurretWorld();
  expect(
    outside.terrain.placeables.some(({ modelKey }) => modelKey.includes('tower-floor-round'))
  ).toBe(false);
  const roofs = world.getInteriorHatches().filter(({ mapId }) => mapId === outside.id);
  expect(roofs).toHaveLength(6);
  for (const hatch of roofs) {
    const stair = world.getConnections(outside.id).find(({ id }) => `${id}:hatch` === hatch.id);
    expect(stair.kind).toBe('stairs');
    const [below, above] = stair.ends;
    expect(above.mapId).toBe(outside.id);
    const axes = ['x', 'z'];
    const offset = (axis) =>
      above.positionFeet[axis] - (hatch.bounds.min[axis] + hatch.bounds.max[axis]) / 2;
    const axis = axes.find(
      (entry) => Math.abs(offset(entry)) >= Math.abs(offset(entry === 'x' ? 'z' : 'x')) - 1e-6
    );
    expect(hatch.hingeSide).toBe(`${offset(axis) > 0 ? 'min' : 'max'}${axis.toUpperCase()}`);
    const lower = world.getMapSnapshot(below.mapId);
    const rail = lower.terrain.geometry.volumes.filter(({ id }) =>
      id.startsWith(`${stair.id}:lower-guard:`)
    );
    expect(rail.length).toBeGreaterThan(1);
    const lidUnderside = outside.originFeet.y + hatch.bounds.min.y;
    for (const part of rail)
      expect(lower.originFeet.y + part.bounds.max.y).toBeLessThan(lidUnderside);
    const point = mapFeetToLocalWorld(outside, {
      x: (hatch.bounds.min.x + hatch.bounds.max.x) / 2,
      y: hatch.bounds.max.y,
      z: (hatch.bounds.min.z + hatch.bounds.max.z) / 2,
    });
    expect(world.findLocalSupport(outside.id, point, { clearanceFeet: 5 })?.id).toBe(
      `hatch:${hatch.id}`
    );
    expect(() =>
      world.planConnection(stair.id, below.mapId, mapFeetToLocalWorld(lower, below.positionFeet))
    ).toThrow();
    world.setDoorState(hatch.id, { open: true });
    expect(
      world.findLocalSupport(outside.id, point, { surfaceId: `hatch:${hatch.id}` })
    ).toBeNull();
    assertCrossing(world, stair, below, above);
    assertCrossing(world, stair, above, below);
    world.setDoorState(hatch.id, { open: false });
  }
}, 60000);

test('the native main grate cannot be operated by hand from its road approach', () => {
  const { world, outside } = nativeTurretWorld();
  const [{ door, control }] = hearthfoldGateControls(world, outside.id);
  const controlsAt = (feet) =>
    nearbyDoors(world, { mapId: outside.id, world: mapFeetToLocalWorld(outside, feet) }).filter(
      ({ id }) => id === door.id
    );
  expect(controlsAt(door.ends[0].positionFeet)).toEqual([]);
  expect(
    controlsAt({
      x: (control.bounds.min.x + control.bounds.max.x) / 2 - 2,
      y: 0,
      z: control.bounds.max.z + 1,
    })
  ).toEqual([expect.objectContaining({ control: { ...control } })]);
  expect(world.setDoorState(door.id, { open: false })).toMatchObject({ open: false });
});

test('a sprite can walk up to and operate a closed turret hatch from the stair below', () => {
  const { world, outside } = nativeTurretWorld();
  const stair = world
    .getConnections(outside.id)
    .find(({ id }) => id.endsWith(':turret-front-west-roof'));
  const [approach] = stair.ends;
  const lower = world.getMapSnapshot(approach.mapId);
  const hatch = world.getInteriorHatches().find(({ id }) => id === `${stair.id}:hatch`);
  const reachable = stair.pathFeet.findLast(
    ({ y }) => y < outside.originFeet.y + hatch.bounds.min.y - 6
  );
  const goal = campaignToMapFeet(lower, reachable);
  const geometry = navigationGeometry({
    campaignWorld: world,
    campaignMapId: lower.id,
    spatial: { tileWorldSize: lower.grid.tileWorldSize },
    terrainEngine: { geometry: world.getMapGeometry(lower.id) },
  });
  const climb = planPhysicalSurfaceMovement({
    geometry,
    start: approach.positionFeet,
    goal,
    mapId: lower.id,
    allowanceFeet: 30,
  });
  expect(climb.status).toBe('complete');
  const spot = mapFeetToLocalWorld(lower, climb.endpoint);
  expect(nearbyDoors(world, { mapId: lower.id, world: spot }).map(({ id }) => id)).toContain(
    hatch.id
  );
  world.setDoorState(hatch.id, { open: true });
  expect(world.planConnection(stair.id, lower.id, spot).targetMapId).toBe(outside.id);
  const rider = { id: 'roof-visitor', type: 'knight', mapId: lower.id, world: spot };
  const controls = {
    campaignMapId: lower.id,
    placedTokens: [rider],
    characterServices: { combat: { active: false, moves: new Map() }, library: {} },
    token3DAdapter: { isMovementInProgress: () => false },
  };
  expect(
    getConnectionTravelOption(
      {
        ...controls,
        campaignWorld: world,
        terrainEngine: { geometry: world.getMapGeometry(lower.id) },
      },
      rider,
      stair.id
    ).allowed
  ).toBe(true);
  const publicWorld = new PublicPlayerLocation(playerRenderAssets(world, lower.id));
  expect(
    getConnectionTravelOption(
      {
        ...controls,
        campaignWorld: publicWorld,
        terrainEngine: { geometry: publicWorld.getMapGeometry(lower.id) },
        playerInput: { commands: { availability: () => ({ allowed: true }) } },
      },
      rider,
      stair.id
    )
  ).toMatchObject({ allowed: true, hostValidated: true });
}, 30000);

test('a sprite can walk around the open roof well and across it when the hatch shuts', () => {
  const { world, outside } = nativeTurretWorld();
  const stair = world
    .getConnections(outside.id)
    .find(({ id }) => id.endsWith(':turret-gate-west-roof'));
  const hatch = world.getInteriorHatches().find(({ id }) => id === `${stair.id}:hatch`);
  const center = {
    x: (hatch.bounds.min.x + hatch.bounds.max.x) / 2,
    y: hatch.bounds.max.y,
    z: (hatch.bounds.min.z + hatch.bounds.max.z) / 2,
  };
  const farSide = { ...center, z: center.z - 5.9 };
  const geometry = navigationGeometry({
    campaignWorld: world,
    campaignMapId: outside.id,
    spatial: { tileWorldSize: outside.grid.tileWorldSize },
    terrainEngine: { geometry: world.getMapGeometry(outside.id) },
  });
  const walk = (start, goal) =>
    planPhysicalSurfaceMovement({
      geometry,
      start,
      goal,
      mapId: outside.id,
      allowanceFeet: 30,
    }).status;
  world.setDoorState(hatch.id, { open: true });
  const patrol = planPhysicalSurfaceMovement({
    geometry,
    start: stair.ends[1].positionFeet,
    goal: farSide,
    mapId: outside.id,
    allowanceFeet: 30,
    incomingDirection: { x: 1, z: 0 },
  });
  expect(patrol.status).toBe('complete');
  let step = patrol.origin;
  for (let distance = 0.1; distance < patrol.distanceFeet; distance += 0.1) {
    const { world: next } = samplePhysicalMovement(patrol, distance);
    const support = geometry.findSupport(next.x, next.z, {
      belowFeet: next.y + 1e-6,
      clearanceFeet: 5,
    });
    const clear = geometry.isSweptSpaceClear(
      step,
      next,
      0.5,
      next.y,
      next.y + 5,
      next.y + MAX_STEP_HEIGHT_FEET
    );
    if (!support || Math.abs(support.heightFeet - next.y) > 1e-5 || !clear)
      throw new Error(`The approved roof walk loses support or clearance at ${next.x}, ${next.z}`);
    step = next;
  }
  world.setDoorState(hatch.id, { open: false });
  expect(walk(farSide, center)).toBe('complete');
}, 30000);

test('Alder has a lowerable gateway and fitted swinging turret leaves', () => {
  const { world, outside } = nativeTurretWorld();
  const doors = world.getConnections(outside.id).filter(({ kind }) => kind === 'door');
  const gate = doors.find(({ doorProfile }) => doorProfile === ALDER_GATE);
  expect(gate).toBeDefined();
  expect(doors.filter(({ doorProfile }) => doorProfile === ALDER_TURRET_DOOR)).toHaveLength(18);
  expect(hearthfoldGateControls(world, outside.id).map(({ door }) => door.id)).toContain(gate.id);
  expect(gate.open).toBe(true);
  const [approach] = gate.ends;
  const point = mapFeetToLocalWorld(outside, approach.positionFeet);
  expect(world.planConnection(gate.id, outside.id, point).targetMapId).toBe(outside.id);
  world.setDoorState(gate.id, { open: false });
  expect(() => world.planConnection(gate.id, outside.id, point)).toThrow(/closed/);
});

test('the main grate seats on the native sill, overlaps the arch crown and retracts below the deck', () => {
  const { world, outside } = nativeTurretWorld();
  const door = world
    .getConnections(outside.id)
    .find(({ doorProfile }) => doorProfile === ALDER_GATE);
  const fit = alderGateView(world, door);
  const road = world.getMapGeometry(outside.id).findSupport(fit.center.x, fit.center.z, {
    belowFeet: 1,
  });
  const closed = alderGateCells(world, door, { open: false });
  const raised = alderGateCells(world, door, { open: true });
  expect(road.heightFeet * 0.3).toBeCloseTo(0.2, 5);
  expect(Math.min(...closed.map(({ bounds }) => bounds.min.y))).toBeCloseTo(road.heightFeet, 5);
  expect(Math.max(...closed.map(({ bounds }) => bounds.max.y)) * 0.3).toBeGreaterThan(4.589);
  expect(Math.min(...raised.map(({ bounds }) => bounds.min.y)) - road.heightFeet).toBeGreaterThan(
    5
  );
  expect(Math.max(...raised.map(({ bounds }) => bounds.max.y)) * 0.3).toBeLessThan(6.2);
});

test('upper turret hinges are seated in the inner masonry instead of floating halfway down the opening', () => {
  const { world, outside } = nativeTurretWorld();
  const doors = world
    .getConnections(outside.id)
    .filter(({ doorProfile, id }) => doorProfile === ALDER_TURRET_DOOR && !id.endsWith(':ward'));
  expect(doors).toHaveLength(12);
  for (const door of doors) {
    const mounted = alderTurretDoorView(world, door);
    const outer = door.ends.find(({ mapId }) => mapId === outside.id).positionFeet;
    const recess = Math.hypot(mounted.pointFeet.x - outer.x, mounted.pointFeet.z - outer.z) * 0.3;
    expect(recess).toBeGreaterThan(1.05);
    expect(recess).toBeLessThan(1.2);
  }
});

test('opening the fitted gate landing door leaves both halves walkable and the circular walls cut away', () => {
  const { world } = nativeTurretWorld();
  const { id } = world.listMaps().find(({ name }) => name === 'Gate west turret - gate landing');
  const map = world.getMapSnapshot(id);
  const door = world
    .getConnections(id)
    .find(({ doorProfile }) => doorProfile === ALDER_TURRET_DOOR);
  const start = world
    .getConnections(id)
    .find(({ kind }) => kind === 'stairs')
    .ends.find(({ mapId }) => mapId === id).positionFeet;
  const physical = world.getMapGeometry(id);
  const cutaway = castleRoomBoundaryWalls({ geometry: physical, ...map.grid });
  expect(cutaway.floorSamples.some(Boolean)).toBe(true);
  world.setDoorState(door.id, { open: true });
  const geometry = navigationGeometry({
    campaignWorld: world,
    campaignMapId: id,
    spatial: { tileWorldSize: map.grid.tileWorldSize },
    terrainEngine: { geometry: physical },
  });
  const center = campaignToMapFeet(map, { x: 5.1 / 0.3, y: map.originFeet.y, z: -15 / 0.3 });
  for (const degrees of [0, 45, 135, 180, 225, 270, 315]) {
    const angle = (degrees * Math.PI) / 180;
    const goal = {
      x: center.x + 4.65 * Math.cos(angle),
      y: 0,
      z: center.z + 4.65 * Math.sin(angle),
    };
    expect(
      planPhysicalSurfaceMovement({ geometry, start, goal, allowanceFeet: 30, mapId: id }).status
    ).toBe('complete');
  }
  const approach = { x: center.x, y: 0, z: center.z - 4.65 };
  const exit = {
    x: center.x + 4.65 * Math.cos(Math.PI / 18),
    y: 0,
    z: center.z - 4.65 * Math.sin(Math.PI / 18),
  };
  const turn = planPhysicalSurfaceMovement({
    geometry,
    start: approach,
    goal: exit,
    allowanceFeet: 30,
    mapId: id,
    incomingDirection: { x: 1, z: 0 },
  });
  let previous = turn.origin;
  for (let distance = 0.15; distance <= turn.distanceFeet; distance += 0.15) {
    const { world } = samplePhysicalMovement(turn, distance);
    expect(geometry.isSweptSpaceClear(previous, world, 0.5, 0, 5, MAX_STEP_HEIGHT_FEET)).toBe(true);
    previous = world;
  }
}, 30000);

function assertCrossing(world, connection, end, reverse) {
  const map = world.getMapSnapshot(end.mapId);
  try {
    const move = world.planConnection(
      connection.id,
      map.id,
      mapFeetToLocalWorld(map, end.positionFeet)
    );
    expect(move.targetMapId).toBe(reverse.mapId);
    expect(move.routeFeet.length).toBeGreaterThan(1);
  } catch (error) {
    throw new Error(`${connection.name} from ${map.name}: ${error.message}`, { cause: error });
  }
}

test('Alder turret doors give two-way access from the ward, each curtain walk and the gate deck', () => {
  const { world, outside } = nativeTurretWorld();
  const doors = world
    .getConnections(outside.id)
    .filter(({ doorProfile }) => doorProfile === ALDER_TURRET_DOOR);
  const at = ({ ends }) => ends.find(({ mapId }) => mapId === outside.id).positionFeet.y;
  expect(doors.filter((door) => at(door) < 1)).toHaveLength(6);
  expect(doors.filter((door) => Math.abs(at(door) - 14) < 1e-6)).toHaveLength(10);
  expect(doors.filter((door) => Math.abs(at(door) - 6.2 / 0.3) < 1e-6)).toHaveLength(2);
  expect(
    outside.terrain.placeables.some(({ modelKey }) => modelKey.includes('stairs-wall-walk'))
  ).toBe(false);
  expect(
    outside.terrain.geometry.volumes.some(({ id }) =>
      /:alder-gate-access:|:alder-exterior-stair-approach:/.test(id)
    )
  ).toBe(false);
  const assets = playerRenderAssets(world, outside.id);
  expect(assets.maps.map(({ id }) => id)).toEqual([outside.id]);
  expect(() => validatePlayerAssets(assets)).not.toThrow();
  for (const solid of world.getObstacles({ mapId: outside.id })) {
    if (!solid.planes) continue;
    const shape = solid.planes.reduce(
      (cell, plane) => cell && clipCell(cell, plane),
      createBoxCell(solid)
    );
    if (!shape)
      throw new Error(
        `The invited view cannot reconstruct a turret-area sight solid: ${JSON.stringify(solid)}`
      );
  }
  for (const door of doors) {
    const [a, b] = door.ends;
    const openLeaf = doorLeafCells(world, door, { open: true })[0];
    const overlaps = world
      .getMapGeometry(outside.id)
      .getSolidCells()
      .filter(({ bounds, planes }) => cellIntersectsSolid(openLeaf, { ...bounds, planes }))
      .map(({ id }) => id);
    expect({ door: door.name, overlaps }).toEqual({ door: door.name, overlaps: [] });
    expect(() =>
      world.planConnection(door.id, a.mapId, mapFeetToLocalWorld(outside, a.positionFeet))
    ).toThrow(/closed/);
    world.setDoorState(door.id, { open: true });
    assertCrossing(world, door, a, b);
    assertCrossing(world, door, b, a);
    world.setDoorState(door.id, { open: false });
  }
}, 60000);

test('the turret stairs reach the adjoining doorways and all six exterior decks remain continuous', () => {
  const { world, outside } = nativeTurretWorld();
  const doors = world
    .getConnections(outside.id)
    .filter(({ doorProfile }) => doorProfile === ALDER_TURRET_DOOR);
  const stairs = world
    .getConnections()
    .filter(
      ({ kind, feature, ends }) =>
        kind === 'stairs' &&
        world.sharesLocation(feature.mapId, outside.id) &&
        !ends.some(({ mapId }) => mapId === outside.id)
    );
  expect(stairs).toHaveLength(8);
  const walk = (map, start, goal) => {
    const geometry = navigationGeometry({
      campaignWorld: world,
      campaignMapId: map.id,
      spatial: { tileWorldSize: map.grid.tileWorldSize },
      terrainEngine: { geometry: world.getMapGeometry(map.id) },
    });
    try {
      expect(
        planPhysicalSurfaceMovement({
          geometry,
          start,
          goal,
          allowanceFeet: 30,
          mapId: map.id,
        }).status
      ).toBe('complete');
    } catch (error) {
      throw new Error(
        `No walk in ${map.name} from ${JSON.stringify(start)} to ${JSON.stringify(goal)}: ${error.message}`,
        { cause: error }
      );
    }
  };
  for (const stair of stairs) {
    const [a, b] = stair.ends;
    assertCrossing(world, stair, a, b);
    assertCrossing(world, stair, b, a);
    for (const { mapId, positionFeet } of stair.ends) {
      const map = world.getMapSnapshot(mapId);
      for (const next of [...doors, ...stairs]) {
        if (next.id === stair.id) continue;
        const approach = next.ends.find((end) => end.mapId === mapId);
        if (approach) walk(map, positionFeet, approach.positionFeet);
      }
    }
  }
  const threshold = (site, exit) => {
    return doors
      .find(({ id }) => id.includes(`:turret-${site}-`) && id.endsWith(`:door:${exit}`))
      .ends.find(({ mapId }) => mapId === outside.id).positionFeet;
  };
  for (const [a, exitA, b, exitB] of [
    ['front-west', 'front', 'gate-west', 'front'],
    ['gate-east', 'front', 'front-east', 'front'],
    ['front-east', 'east', 'rear-east', 'east'],
    ['rear-east', 'rear', 'rear-west', 'rear'],
    ['rear-west', 'west', 'front-west', 'west'],
    ['gate-west', 'gate', 'gate-east', 'gate'],
  ]) {
    const from = threshold(a, exitA);
    const to = threshold(b, exitB);
    const count = Math.ceil(Math.hypot(to.x - from.x, to.z - from.z) / 22);
    let start = from;
    for (let index = 1; index <= count; index++) {
      const goal = {
        x: from.x + ((to.x - from.x) * index) / count,
        y: to.y,
        z: from.z + ((to.z - from.z) * index) / count,
      };
      walk(outside, start, goal);
      start = goal;
    }
  }
}, 60000);

test('real exterior doors reach the existing enlarged rooms without projecting their hidden maps', () => {
  const { scene, context } = fixture();
  scene.terrain.geometry = new TerrainEngine(25, 25).geometry.save();
  const interiors = prepareHearthfoldCastleLayout(scene, context, source);
  const exterior = prepareAlderExteriorLayout(scene, context, nativeExterior);
  const linked = attachAlderExterior(interiors, exterior, nativeExterior, source, context);
  const world = CampaignWorld.fromScene(
    decodeScene(encodeScene(linked, context), context),
    context
  );
  const outsideId = linked.view.mapId;
  const doors = world.getLogicalPassages(outsideId).filter(({ kind }) => kind === 'door');
  expect(doors).toHaveLength(4);
  const assets = playerRenderAssets(world, outsideId);
  expect(assets.maps.map(({ id }) => id)).toEqual([outsideId]);
  expect(() => validatePlayerAssets(assets)).not.toThrow();
  for (const { id } of doors) {
    const opening = assets.logicalPassages.find((passage) => passage.id === id);
    expect(opening.door?.widthFeet).toBeGreaterThan(2.5);
    expect(assets.doorPanels.find((panel) => panel.id === id)?.mapIds).toEqual([outsideId]);
  }
  for (const { id, ends } of doors) {
    expect(world.sharesLocation(ends[0].mapId, ends[1].mapId)).toBe(false);
    for (const end of ends) {
      const { world: stance } = logicalPassageEndpoint(world.getMapSnapshot(end.mapId), end);
      expect(
        nearbyDoors(world, { mapId: end.mapId, world: stance }).map((door) => door.id)
      ).toContain(id);
    }
    world.setDoorState(id, { open: true });
    for (const [index, end] of ends.entries()) {
      const map = world.getMapSnapshot(end.mapId);
      const { world: position } = logicalPassageEndpoint(map, end);
      try {
        expect(world.planLogicalPassage(id, end.mapId, position).targetMapId).toBe(
          ends[1 - index].mapId
        );
      } catch (error) {
        throw new Error(`${id} from ${map.name}: ${error.message}`, { cause: error });
      }
    }
  }
});

test('the opened dressing-room door clears the settle without moving either threshold', () => {
  const { scene, context } = assemble();
  const world = CampaignWorld.fromScene(scene, context);
  const map = scene.maps.find(({ name }) => name === 'Dressing & washing');
  const [door] = world.getConnections(map.id);
  const owner = world.getMapSnapshot(door.feature.mapId);
  const bench = source.models.find(({ source }) => source === 'HF_Fur_Bench_Settle_01');
  const part = source.parts.find(({ room, name }) => room === 'dressing' && name === bench.source);
  const [x, y, z] = part.position;
  const angle = 2 * Math.atan2(part.quaternion[1], part.quaternion[3]);
  const box = new Box3(new Vector3(...bench.min), new Vector3(...bench.max));
  const min = new Vector3(Infinity, Infinity, Infinity),
    max = new Vector3(-Infinity, -Infinity, -Infinity);
  for (const u of [box.min.x, box.max.x])
    for (const v of [box.min.z, box.max.z]) {
      const local = campaignToMapFeet(owner, {
        x: (x + u * Math.cos(angle) + v * Math.sin(angle)) / 0.3,
        y: y / 0.3,
        z: (z - u * Math.sin(angle) + v * Math.cos(angle)) / 0.3,
      });
      min.min(new Vector3(local.x, local.y + box.min.y / 0.3, local.z));
      max.max(new Vector3(local.x, local.y + box.max.y / 0.3, local.z));
    }
  const leaf = doorLeafCells(world, door, { open: true })[0];
  expect(cellIntersectsSolid(leaf, { min, max })).toBe(false);
});

test('the native Great Hall facade mirrors three evenly spaced bays and a matching rear pair', () => {
  const { scene, context } = fixture();
  scene.terrain.geometry = new TerrainEngine(25, 25).geometry.save();
  const plan = prepareAlderExteriorLayout(scene, context, nativeExterior);
  const [outside] = plan.maps;
  const parts = alderExteriorParts(nativeExterior);
  const bays = parts.flatMap(({ casement, position }, index) => {
    if (casement === undefined || casement >= 8) return [];
    const opening = outside.terrain.geometry.volumes.find(
      ({ id }) => id === `${outside.id}:alder-exterior-solid:${index}:opening:0`
    );
    const rim = outside.terrain.geometry.volumes.find(
      ({ id }) => id === `${outside.id}:alder-hall-surround:${index}`
    );
    expect(rim?.shape.kind).toBe('polyhedron');
    const { min, max } = opening.bounds;
    const along = position[2] === 26 ? 'x' : 'z';
    const center = mapFeetToCampaign(outside, {
      x: (min.x + max.x) / 2,
      y: min.y,
      z: (min.z + max.z) / 2,
    });
    return [
      {
        position,
        center: Number((center[along] * 0.3).toFixed(5)),
        sill: +(min.y * 0.3).toFixed(5),
        height: max.y - min.y,
        width: max[along] - min[along],
      },
    ];
  });
  const takeSide = (side) =>
    bays
      .filter(({ position: [x, , z] }) => x === side && z !== 26)
      .map(({ center, sill }) => [center, sill])
      .sort(([a], [b]) => a - b);
  const left = takeSide(0);
  const right = takeSide(12);
  expect(left).toHaveLength(3);
  expect(right).toEqual(left);
  expect(left[1][0] - left[0][0]).toBeCloseTo(left[2][0] - left[1][0]);
  const rear = bays.filter(({ position: [, , z] }) => z === 26);
  expect(rear).toHaveLength(2);
  expect(rear[0].center + rear[1].center).toBeCloseTo(12);
  expect(
    new Set(
      bays.map(({ sill, height, width }) => [sill, height.toFixed(5), width.toFixed(5)].join(':'))
    ).size
  ).toBe(1);
  const roses = outside.terrain.placeables.filter(
    ({ modelKey }) => modelKey === HEARTHFOLD_CHAPEL_KIT.roseWindow
  );
  expect(roses).toHaveLength(1);
  const [rose] = roses;
  expect(
    mapFeetToCampaign(outside, {
      x: (rose.gridX + rose.gridOffsetX + 0.5) * 5,
      y: (rose.heightOffset * 5) / outside.grid.tileWorldSize,
      z: (rose.gridY + rose.gridOffsetY + 0.5) * 5,
    }).x * 0.3
  ).toBeCloseTo(6);
});

test('selected Great Hall casements admit a Medium character while the stock arches remain Small', () => {
  const { scene, context } = fixture();
  scene.terrain.geometry = new TerrainEngine(25, 25).geometry.save();
  const composite = attachAlderExterior(
    prepareHearthfoldCastleLayout(scene, context, source),
    prepareAlderExteriorLayout(scene, context, nativeExterior),
    nativeExterior,
    source,
    context
  );
  const world = CampaignWorld.fromScene(composite, context);
  const outside = world.getMapSnapshot(composite.view.mapId);
  const windows = world.getLogicalPassages(outside.id).filter(({ kind }) => kind === 'window');
  const tall = windows.filter(({ window }) => window.maxCreatureSize === 'medium');
  expect(windows).toHaveLength(13);
  expect(tall).toHaveLength(2);
  const castThrough = (passage, index, creatureSize) => {
    const map = world.getMapSnapshot(passage.ends[index].mapId);
    const landing = alderCasementFlightPoint(passage, index);
    return world.planLogicalPassage(passage.id, map.id, mapFeetToLocalWorld(map, landing), {
      travelMode: 'fly',
      creatureSize,
    }).targetMapId;
  };
  const failures = [];
  for (const window of windows)
    for (const direction of [0, 1]) {
      try {
        expect(castThrough(window, direction, window.window.maxCreatureSize)).toBe(
          window.ends[1 - direction].mapId
        );
      } catch (error) {
        failures.push(`${window.id} direction ${direction}: ${error.message}`);
      }
    }
  expect(failures).toEqual([]);
  const stock = windows.find(({ window }) => window.maxCreatureSize === 'small');
  expect(() => castThrough(stock, 0, 'medium')).toThrow(/too small/i);
  expect(castThrough(stock, 0, 'small')).toBe(stock.ends[1].mapId);
  const assets = playerRenderAssets(world, outside.id);
  expect(assets.maps.map(({ id }) => id)).toEqual([outside.id]);
  expect(() => validatePlayerAssets(assets)).not.toThrow();
});
