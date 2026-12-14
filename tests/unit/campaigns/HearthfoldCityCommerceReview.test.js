import { TerrainEngine } from '../../../src/terrain/TerrainEngine.js';
import CampaignWorld from '../../../src/campaigns/CampaignWorld.js';
import { encodeScene, decodeScene } from '../../../src/campaigns/CampaignScene.js';
import {
  prepareHearthfoldCityCommerceLayout,
  prepareHearthfoldCityCraftsLayout,
  prepareHearthfoldCityHospitalityLayout,
  prepareHearthfoldCityCivicLayout,
  prepareHearthfoldCityServicesLayout,
  prepareHearthfoldCityDefencesLayout,
  hearthfoldCityCommercePlacements,
  upgradeHearthfoldCityGatehouse,
  updateHearthfoldCityGatehouseEntryMaterials,
  updateHearthfoldCityGatehouseTowerMaterials,
  updateHearthfoldCityGatehouseRoofSupport,
  upgradeHearthfoldCityGatehouseOutdoorRoof,
} from '../../../src/campaigns/HearthfoldCityCommerceReview.js';
import { HEARTHFOLD_CITY_COMMERCE } from '../../../src/config/assets/HearthfoldCityCommerceAssets.js';
import { getBiomeSceneryAsset } from '../../../src/config/assets/BiomeSceneryAssets.js';
import { getConstructionAppearance } from '../../../src/config/biome/ConstructionPalettes.js';
import {
  logicalPassageMapEndpoint,
  logicalStairLowerEntry,
} from '../../../src/campaigns/CampaignLogicalPassageTravel.js';
import { boundsIntersectSolid } from '../../../src/terrain/ConvexGeometry.js';
import {
  hearthfoldAuthoredPlacement,
  hearthfoldTimberFloorPlacements,
} from '../../../src/terrain/generation/HearthfoldPlacements.js';
import { ConnectionUnavailableError } from '../../../src/campaigns/CampaignConnectionGeometry.js';
import { fixture } from '../../helpers/buildingDesignFixtures.js';
import { sceneState } from '../../helpers/sceneState.js';
import { createInteriorExteriorWalls } from '../../../src/campaigns/InteriorExteriorWalls.js';
import { Box3, Matrix4, Quaternion, Vector3 } from 'three';
import { validInteriorAreaShape } from '../../../src/campaigns/InteriorAreaShape.js';
import {
  mappedWindowView,
  logicalBuildingDoorView,
} from '../../../src/campaigns/CampaignLogicalPassages.js';
import { hearthfoldGateControls } from '../../../src/campaigns/HearthfoldGatehouse.js';
import { nearbyDoors } from '../../../src/campaigns/CampaignDoors.js';
import { playerRenderAssets } from '../../../src/campaigns/PlayerPresentation.js';
import { validatePlayerAssets } from '../../../src/campaigns/PlayerPublicProtocol.js';
import { playerDoorState, executePlayerCommand } from '../../../src/campaigns/ServerGameplay.js';
import { localMapSupport } from '../../../src/campaigns/PhysicalMapQueries.js';
import { HEARTHFOLD_CITY_CIVIC } from '../../../src/config/assets/HearthfoldCityCivicAssets.js';
import { HEARTHFOLD_CHAPEL_KIT } from '../../../src/config/assets/HearthfoldAssets.js';
import { HEARTHFOLD_CITY_DEFENCES } from '../../../src/config/assets/HearthfoldCityDefenceAssets.js';
import { buildingLocalToFeet } from '../../../src/terrain/BuildingModel.js';
import { buildSurfaceRange, getSurfaceRoute } from '../../../src/terrain/SurfaceNavigation.js';
import { planSurfaceClimbApproach } from '../../../src/campaigns/CampaignSurfaceApproach.js';
import { navigationGeometry } from '../../../src/entities/creatures/movement/surfaceGeometry.js';
import {
  planPhysicalSurfaceMovement,
  createPhysicalSurfaceReachability,
} from '../../../src/entities/creatures/movement/physicalSurfaceMovement.js';
import { facingAngleFromDirection } from '../../../src/entities/creatures/TokenMovement.js';
import { MAX_STEP_HEIGHT_FEET } from '../../../src/config/TokenMovementConfig.js';
import { volumeCell } from '../../../src/terrain/TerrainVolumeShape.js';
import { planSurfaceClimb, wallClimbStarts } from '../../../src/campaigns/CampaignSurfaceClimb.js';
import { fallingDice } from '../../../src/rules/falling.js';
import { logicalPassageSight } from '../../../src/campaigns/LogicalPassageSight.js';
import { stairPointToUpper } from '../../../src/campaigns/InteriorStairGeometry.js';
import { gatehouseRoofPoint } from '../../../src/terrain/HearthfoldGatehouseRoof.js';

let scene, context;
beforeAll(() => {
  const input = fixture();
  context = input.context;
  input.scene.terrain.geometry = new TerrainEngine(25, 25).geometry.save();
  scene = prepareHearthfoldCityCommerceLayout(input.scene, context);
});

test('the approved craft batch preserves its shaped floors and the exact native smithy footprint through save/reopen', () => {
  const input = fixture();
  input.scene.terrain.geometry = new TerrainEngine(25, 25).geometry.save();
  const craft = prepareHearthfoldCityCraftsLayout(input.scene, input.context);
  const native = craft.maps.find(
    (map) => map.building?.structureId === 'playable-commerce-citySmithy'
  );
  expect(native.building.lengthFeet).toBeCloseTo(100 / 3, 8);
  expect(native.building.widthFeet).toBeCloseTo(80 / 3, 8);
  expect(
    craft.interiorLayouts.some((layout) =>
      layout.areas.some((area) => area.areaId.startsWith('citySmithy'))
    )
  ).toBe(false);
  expect(craft.maps).toHaveLength(7);
  const bakery = craft.interiorLayouts
    .flatMap((layout) => layout.plan.areas)
    .find((area) => area.id === 'cityBakery-room-0');
  expect(bakery.shape.parts).toContainEqual({
    kind: 'rectangle',
    xFeet: 12.5,
    zFeet: 0,
    widthFeet: 20,
    depthFeet: 20,
  });
  expect(validInteriorAreaShape({ ...bakery, widthFeet: 45, depthFeet: 45 })).toBe(true);
  expect(
    validInteriorAreaShape({
      ...bakery,
      widthFeet: 45,
      depthFeet: 45,
      shape: {
        parts: bakery.shape.parts.map((part, index) => (index ? { ...part, xFeet: '12.5' } : part)),
      },
    })
  ).toBe(false);
  const reopened = decodeScene(encodeScene(craft, input.context), input.context);
  expect(reopened.interiorLayouts).toEqual(craft.interiorLayouts);
  expect(reopened.maps.find((map) => map.id === native.id).building).toEqual(native.building);
});

test('both mirrored craft stairs remain supported in both directions with the smaller upper office', () => {
  const input = fixture();
  input.scene.terrain.geometry = new TerrainEngine(25, 25).geometry.save();
  const craft = prepareHearthfoldCityCraftsLayout(input.scene, input.context);
  const world = CampaignWorld.fromScene(craft, input.context);
  const stairs = craft.logicalPassages.filter((passage) => passage.kind === 'stairs');
  expect(stairs).toHaveLength(2);
  for (const passage of stairs) {
    const flight = world.getPlannedStairLayout(passage.id);
    expect(flight.lowerPath.at(-2).z).toBeGreaterThan(flight.lowerPath[1].z);
    for (const end of passage.ends) {
      const map = world.getMap(end.mapId);
      let entry = logicalPassageMapEndpoint(world, passage, map, end);
      if (map.id === flight.lowerMapId) entry = logicalStairLowerEntry(map, flight, entry.world.y);
      expect(world.planLogicalPassage(passage.id, map.id, entry.world).targetMapId).toBe(
        passage.ends.find((other) => other.mapId !== map.id).mapId
      );
    }
  }
});

test('the approved hospitality batch preserves all nine floors and independently controlled guest-room doors on reopen', () => {
  const input = fixture();
  input.scene.terrain.geometry = new TerrainEngine(25, 25).geometry.save();
  const hospitality = prepareHearthfoldCityHospitalityLayout(input.scene, input.context);
  expect(hospitality.maps).toHaveLength(10);
  expect(hospitality.interiorLayouts.map((layout) => layout.areas.length)).toEqual([2, 2, 3, 2]);
  const doors = hospitality.connections.filter((connection) =>
    /^Guest room \d+$/.test(connection.name)
  );
  expect(doors).toHaveLength(10);
  expect(new Set(doors.map((door) => door.feature.volumeIds[0])).size).toBe(10);
  expect(doors.every((door) => door.ends[0].mapId === door.ends[1].mapId)).toBe(true);
  const world = CampaignWorld.fromScene(hospitality, input.context);
  world.setDoorState(doors[0].id, { open: true });
  const reopened = decodeScene(encodeScene(world.save(), input.context), input.context);
  expect(reopened.interiorLayouts).toEqual(hospitality.interiorLayouts);
  expect(reopened.connections.find((door) => door.id === doors[0].id).open).toBe(true);
  expect(reopened.connections.find((door) => door.id === doors[1].id).open).toBe(false);
});

test('all five hospitality flights use supported routes with separate up and down columns on the inn middle floor', () => {
  const input = fixture();
  input.scene.terrain.geometry = new TerrainEngine(25, 25).geometry.save();
  const hospitality = prepareHearthfoldCityHospitalityLayout(input.scene, input.context);
  const world = CampaignWorld.fromScene(hospitality, input.context);
  const stairs = hospitality.logicalPassages.filter((passage) => passage.kind === 'stairs');
  expect(stairs).toHaveLength(5);
  for (const passage of stairs) {
    const flight = world.getPlannedStairLayout(passage.id);
    for (const end of passage.ends) {
      const map = world.getMap(end.mapId);
      let entry = logicalPassageMapEndpoint(world, passage, map, end);
      if (map.id === flight.lowerMapId) entry = logicalStairLowerEntry(map, flight, entry.world.y);
      expect(world.planLogicalPassage(passage.id, map.id, entry.world).targetMapId).toBe(
        passage.ends.find((other) => other.mapId !== map.id).mapId
      );
    }
  }
  const middle = hospitality.interiorLayouts.find((layout) =>
    layout.areas.some((area) => area.areaId === 'cityInn-room-1')
  );
  const ends = middle.plan.connections.flatMap((connection) =>
    connection.ends.filter((end) => end.areaId === 'cityInn-room-1')
  );
  expect(ends).toHaveLength(2);
  expect(ends[0].xFeet).not.toBe(ends[1].xFeet);
  const dock = hospitality.logicalPassages.find(
    (passage) => passage.building?.entryId === 'upper-loading'
  );
  world.setDoorState(dock.id, { open: true });
  for (const end of dock.ends) {
    const map = world.getMap(end.mapId);
    const entry = logicalPassageMapEndpoint(world, dock, map, end);
    expect(world.planLogicalPassage(dock.id, map.id, entry.world).targetMapId).toBe(
      dock.ends.find((other) => other.mapId !== map.id).mapId
    );
  }
  const window = hospitality.logicalPassages.find(
    (passage) =>
      passage.version === 6 &&
      passage.building.structureId === 'playable-commerce-cityWarehouse' &&
      mappedWindowView(world, passage, passage.ends[1].mapId).centerFeet % 5 === 0
  );
  const map = world.getMap(window.ends[1].mapId);
  const view = mappedWindowView(world, window, map.id);
  const unit = map.grid.tileWorldSize / 5;
  expect(() =>
    world.planLogicalPassage(
      window.id,
      map.id,
      {
        x: view.approachFeet.x * unit,
        y: 0,
        z: view.approachFeet.z * unit,
      },
      { creatureSize: view.maxCreatureSize }
    )
  ).not.toThrow();
});

function civicFixture() {
  const input = fixture();
  input.scene.terrain.geometry = new TerrainEngine(25, 25).geometry.save();
  return { ...input, scene: prepareHearthfoldCityCivicLayout(input.scene, input.context) };
}

function servicesFixture() {
  const input = fixture();
  input.scene.terrain.geometry = new TerrainEngine(25, 25).geometry.save();
  return { ...input, scene: prepareHearthfoldCityServicesLayout(input.scene, input.context) };
}

function defencesFixture() {
  const input = fixture();
  input.scene.terrain.geometry = new TerrainEngine(25, 25).geometry.save();
  return { ...input, scene: prepareHearthfoldCityDefencesLayout(input.scene, input.context) };
}

function physicalGatehouseFixture() {
  const { scene, context } = defencesFixture();
  const world = CampaignWorld.fromScene(scene, context);
  world.setWalkingMetric('physical');
  const mapId = scene.view.mapId;
  const accesses = world
    .getOutdoorWalkAccesses(mapId)
    .filter(({ kind }) => kind === 'gate-parapet');
  const native = world
    .getMapGeometry(mapId)
    .save()
    .volumes.filter(
      (volume) =>
        volume.operation === 'add' && volume.structureId === 'playable-commerce-cityGatehouse'
    );
  const rear = Math.max(...native.map((volume) => volume.bounds.max.z));
  const actor = {
    id: 'physical-gate-climber',
    mapId,
    creatureSize: 'medium',
    facingAngle: 0,
    world: { x: accesses[0].pointFeet.x / 5, y: 0, z: (rear + 0.6) / 5 },
  };
  actor.gridX = Math.floor(actor.world.x);
  actor.gridY = Math.floor(actor.world.z);
  const map = world.getMap(mapId);
  const spatial = {
    tileWorldSize: map.grid.tileWorldSize,
    worldToGrid: (x, z) => ({
      gridX: Math.floor(x / map.grid.tileWorldSize),
      gridY: Math.floor(z / map.grid.tileWorldSize),
    }),
  };
  const geometry = navigationGeometry({
    campaignWorld: world,
    campaignMapId: mapId,
    terrainEngine: { geometry: world.getMapGeometry(mapId) },
    spatial,
  });
  return { world, mapId, accesses, actor, spatial, geometry };
}

function furnishedGatehouseFixture() {
  const input = defencesFixture();
  const layout = input.scene.interiorLayouts.find(
    (layout) => layout.plan.areas[0].id === 'cityGatehouse-room-0'
  );
  const top = input.scene.maps.find(
    (map) => map.id === layout.areas.find((area) => area.areaId === 'cityGatehouse-room-3').mapId
  );
  top.terrain.placeables.push(
    ...hearthfoldCityCommercePlacements('cityGatehouse', 3, top)
      .filter((placement) => placement.modelKey === 'hearthfold-defences-windlass-capstan-01')
      .map((placement) => ({ ...placement, type: 'path' }))
  );
  return input;
}

test('city defences preserve the approved same-height tower rooms and source levels without inventing wall interiors', () => {
  const { scene: defences, context } = defencesFixture();
  const gate = defences.interiorLayouts.find(
    (layout) => layout.plan.areas[0].id === 'cityGatehouse-room-0'
  );
  expect(gate.plan.floors.map((floor) => floor.elevationFeet)).toEqual([0, 40 / 3, 80 / 3]);
  expect(gate.plan.areas).toHaveLength(4);
  expect(gate.plan.areas[1].floorId).toBe(gate.plan.areas[2].floorId);
  expect(
    gate.plan.areas.slice(1, 3).map((area) => [area.xFeet, area.widthFeet, area.depthFeet])
  ).toEqual([
    [0, 25, 30],
    [40, 25, 30],
  ]);
  expect(defences.maps).toHaveLength(7);
  const owner = defences.maps.find((map) => map.id === defences.view.mapId);
  const walls = owner.terrain.geometry.structures.filter((spec) => spec.kind === 'wall');
  expect(walls).toHaveLength(9);
  expect(walls.filter((spec) => spec.wallStairs)).toHaveLength(1);
  expect(defences.maps.some((map) => map.building?.structureId.startsWith('city-wall-'))).toBe(
    false
  );
  const world = CampaignWorld.fromScene(defences, context);
  for (const index of [1, 2]) {
    const tower = world.getMap(
      gate.areas.find((area) => area.areaId === `cityGatehouse-room-${index}`).mapId
    );
    const finish = getConstructionAppearance('town', tower.terrain.constructionVariant);
    expect(finish.floorMaterial).toBe('stone');
    expect(finish.wallMaterial).toBe('stone');
  }
  const entryMap = world.getMap(
    gate.areas.find((area) => area.areaId === 'cityGatehouse-room-0').mapId
  );
  const entryAppearance = getConstructionAppearance('town', entryMap.terrain.constructionVariant);
  expect(entryAppearance.floorMaterial).toBe('stone');
  expect(entryAppearance.wallMaterial).toBe('stone');
  expect(
    entryMap.terrain.geometry.structures
      .filter((wall) => wall.id.startsWith('cityGatehouse-0-'))
      .every((wall) => wall.appearance.wallMaterial === 'stone')
  ).toBe(true);
  const entrances = defences.logicalPassages.filter(
    (passage) =>
      passage.version === 5 && passage.building.structureId === 'playable-commerce-cityGatehouse'
  );
  expect(entrances).toHaveLength(4);
  const roadEntrances = entrances.filter(
    (passage) => !passage.building.entryId || passage.building.entryId === 'rear'
  );
  for (const entryId of ['west-wallwalk', 'east-wallwalk']) {
    const passage = entrances.find((passage) => passage.building.entryId === entryId);
    const destination = world.getMap(passage.ends[1].mapId);
    expect(destination.originFeet.y).toBeCloseTo(40 / 3);
    expect(destination.name).toMatch(entryId === 'west-wallwalk' ? /West tower/ : /East tower/);
    expect(passage.ends[0].heightFeet).toBeCloseTo(4.196 / 0.3);
  }
  for (const passage of roadEntrances) {
    expect(passage.kind).toBe(passage.building.entryId === 'rear' ? 'outside' : 'door');
    expect(passage.open).toBe(passage.building.entryId === 'rear' ? undefined : true);
    for (const end of passage.ends) {
      const map = world.getMap(end.mapId),
        entry = logicalPassageMapEndpoint(world, passage, map, end);
      const support = localMapSupport(map, world.getMapGeometry(map.id), entry.world, {
        clearanceFeet: 5,
      });
      expect(support).toBeTruthy();
      expect(
        world.planLogicalPassage(passage.id, map.id, { ...entry.world, y: support.heightWorld })
          .targetMapId
      ).toBe(passage.ends.find((other) => other.mapId !== map.id).mapId);
    }
  }
  const upper = gate.areas.find((area) => area.areaId === 'cityGatehouse-room-3');
  expect(world.getExteriorInteriorWalls(upper.mapId).wallHeightFeet).toBeCloseTo(10 / 3);
  const upperProps = hearthfoldCityCommercePlacements(
    'cityGatehouse',
    3,
    world.getMap(upper.mapId)
  );
  expect(
    upperProps.some(
      (placement) =>
        getBiomeSceneryAsset(placement.modelKey)?.source === 'HF_Cas_Windlass_Capstan_01'
    )
  ).toBe(true);
  expect(upperProps.filter((part) => part.modelKey === 'hearthfold-cottage-floor')).toHaveLength(9);
  const reopened = decodeScene(encodeScene(defences, context), context);
  expect(reopened.interiorLayouts).toEqual(defences.interiorLayouts);
  expect(reopened.maps.find((map) => map.id === owner.id).terrain.geometry).toEqual(
    owner.terrain.geometry
  );
});

test('the gate capstan controls a saved physical portcullis from its actual operating floor', () => {
  const { scene: copy, context } = defencesFixture();
  const layout = copy.interiorLayouts.find(
    (layout) => layout.plan.areas[0].id === 'cityGatehouse-room-0'
  );
  const top = copy.maps.find(
    (map) => map.id === layout.areas.find((area) => area.areaId === 'cityGatehouse-room-3').mapId
  );
  top.terrain.placeables.push({
    ...hearthfoldCityCommercePlacements('cityGatehouse', 3, top).find(
      (placement) => placement.modelKey === 'hearthfold-defences-windlass-capstan-01'
    ),
    type: 'path',
  });
  const world = CampaignWorld.fromScene(copy, context);
  const door = copy.logicalPassages.find(
    (passage) =>
      passage.version === 5 &&
      passage.building.structureId === 'playable-commerce-cityGatehouse' &&
      !passage.building.entryId
  );
  const [control] = hearthfoldGateControls(world, top.id);
  expect(control).toBeDefined();
  expect(control.door.id).toBe(door.id);
  const point = {
    x: (control.control.bounds.max.x + 0.5) / 5,
    y: 0,
    z: (control.control.bounds.min.z + control.control.bounds.max.z) / 10,
  };
  expect(
    nearbyDoors(world, { mapId: top.id, world: point }).some((entry) => entry.id === door.id)
  ).toBe(true);
  expect(
    nearbyDoors(world, { mapId: top.id, world: { ...point, x: point.x + 10 } }).some(
      (entry) => entry.id === door.id
    )
  ).toBe(false);
  const view = logicalBuildingDoorView(world, door, door.ends[0].mapId);
  const z = view.center.z + 0.25 / 0.3;
  const body = {
    min: { x: view.center.x - 0.5, y: view.center.y + 0.001, z: z - 0.5 },
    max: { x: view.center.x + 0.5, y: view.center.y + 5, z: z + 0.5 },
  };
  const blocked = () =>
    world
      .getObstacles({ mapId: door.ends[0].mapId })
      .some((solid) => boundsIntersectSolid(body, solid));
  expect(blocked()).toBe(false);
  world.setDoorState(door.id, { open: false });
  expect(blocked()).toBe(true);
  for (const end of door.ends) {
    const assets = playerRenderAssets(world, end.mapId);
    expect(validatePlayerAssets(assets)).toBe(assets);
    const panel = assets.doorPanels.find((panel) => panel.id === door.id);
    expect(panel.cells.length).toBeGreaterThan(1);
    expect(panel.render).toBe(end.mapId !== door.building.ownerMapId);
  }
  const restored = decodeScene(encodeScene(world.save(), context), context);
  expect(restored.logicalPassages.find((passage) => passage.id === door.id).open).toBe(false);
  world.setDoorState(door.id, { open: true });
  expect(blocked()).toBe(false);
});

test('lowering the portcullis over a creature leaves displacement and damage to the DM', () => {
  const { scene: copy, context } = defencesFixture();
  const door = copy.logicalPassages.find(
    (passage) =>
      passage.version === 5 &&
      passage.building.structureId === 'playable-commerce-cityGatehouse' &&
      !passage.building.entryId
  );
  const source = CampaignWorld.fromScene(copy, context);
  const view = logicalBuildingDoorView(source, door, door.ends[0].mapId);
  const world = { x: view.center.x / 5, y: 0, z: (view.center.z + 0.25 / 0.3) / 5 };
  const actor = {
    ...sceneState().creatures[0],
    mapId: door.ends[0].mapId,
    gridX: Math.floor(world.x),
    gridY: Math.floor(world.z),
    pose: { kind: 'ground', world },
  };
  copy.creatures.push(actor);
  const campaign = CampaignWorld.fromScene(copy, context);
  const before = campaign.save().creatures;
  expect(campaign.setDoorState(door.id, { open: false }).open).toBe(false);
  expect(campaign.save().creatures).toEqual(before);
  expect(decodeScene(encodeScene(campaign.save(), context), context).creatures).toEqual(before);
});

test('a player must reach the real capstan instead of opening the portcullis by hand at the road', async () => {
  const { scene: copy, context } = defencesFixture();
  const layout = copy.interiorLayouts.find(
    (layout) => layout.plan.areas[0].id === 'cityGatehouse-room-0'
  );
  const top = copy.maps.find(
    (map) => map.id === layout.areas.find((area) => area.areaId === 'cityGatehouse-room-3').mapId
  );
  top.terrain.placeables.push({
    ...hearthfoldCityCommercePlacements('cityGatehouse', 3, top).find(
      (placement) => placement.modelKey === 'hearthfold-defences-windlass-capstan-01'
    ),
    type: 'path',
  });
  const world = CampaignWorld.fromScene(copy, context),
    [control] = hearthfoldGateControls(world, top.id);
  const characterId = await context.library.create('Gate operator');
  const position = {
    x: (control.control.bounds.max.x + 0.5) / 5,
    y: 0,
    z: (control.control.bounds.min.z + control.control.bounds.max.z) / 10,
  };
  const actor = {
    ...sceneState({ characterId, name: 'Gate operator' }).creatures[0],
    mapId: top.id,
    gridX: Math.floor(position.x),
    gridY: Math.floor(position.z),
    pose: { kind: 'ground', world: position },
  };
  copy.creatures.push(actor);
  const command = { observerTokenId: actor.id, doorId: control.door.id, open: false };
  expect(playerDoorState(copy, context.library, [characterId], command).door.open).toBe(false);
  const view = logicalBuildingDoorView(world, control.door, control.door.ends[0].mapId);
  const road = { x: view.center.x / 5, y: 0, z: (view.center.z + 0.25 / 0.3 + 2.5) / 5 };
  actor.mapId = control.door.ends[0].mapId;
  actor.gridX = Math.floor(road.x);
  actor.gridY = Math.floor(road.z);
  actor.pose = { kind: 'ground', world: road };
  expect(() => playerDoorState(copy, context.library, [characterId], command)).toThrow(
    /within 5 feet/i
  );
});

test('upgrading a handed-off gatehouse preserves its actor, camera, map identities and unrelated buildings', () => {
  const { scene: copy, context } = defencesFixture();
  const main = copy.logicalPassages.find(
    (passage) =>
      passage.version === 5 &&
      passage.building.structureId === 'playable-commerce-cityGatehouse' &&
      !passage.building.entryId
  );
  main.kind = 'outside';
  delete main.open;
  delete main.locked;
  copy.logicalPassages = copy.logicalPassages.filter(
    (passage) => !['west-wallwalk', 'east-wallwalk'].includes(passage.building?.entryId)
  );
  const owner = copy.maps.find((map) => map.id === main.building.ownerMapId);
  owner.terrain.geometry.volumes = owner.terrain.geometry.volumes.filter(
    (volume) =>
      !volume.id.endsWith('wallwalk-door') &&
      !(volume.id.includes('-native-tower-') && volume.id.endsWith('-patrol-floor'))
  );
  copy.creatures.push({ ...sceneState().creatures[0], mapId: owner.id });
  const layout = copy.interiorLayouts.find((layout) =>
    layout.areas.some((area) => area.mapId === main.ends[1].mapId)
  );
  const top = copy.maps.find(
    (map) => map.id === layout.areas.find((area) => area.areaId === 'cityGatehouse-room-3').mapId
  );
  const oldFloors = hearthfoldTimberFloorPlacements(top),
    floorKeys = new Set(oldFloors.map((floor) => floor.modelKey));
  top.name = 'Gate operation and parapet patrol representation';
  top.terrain.constructionVariant = 0;
  top.terrain.placeables = [
    ...top.terrain.placeables.filter((placement) => !floorKeys.has(placement.modelKey)),
    ...oldFloors,
  ];
  const before = JSON.parse(JSON.stringify(copy));
  const updated = upgradeHearthfoldCityGatehouse(copy, context, main.building);
  expect(copy).toEqual(before);
  expect(updated.creatures).toEqual(before.creatures);
  expect(updated.view).toEqual(before.view);
  expect(updated.maps.map((map) => [map.id, map.grid])).toEqual(
    before.maps.map((map) => [map.id, map.grid])
  );
  expect(updated.maps.find((map) => map.id === owner.id).terrain.geometry.structures).toEqual(
    owner.terrain.geometry.structures
  );
  expect(updated.logicalPassages.find((passage) => passage.id === main.id)).toMatchObject({
    kind: 'door',
    open: true,
    locked: false,
  });
  expect(updated.logicalPassages).toHaveLength(before.logicalPassages.length + 2);
  expect(
    updated.maps
      .find(({ id }) => id === owner.id)
      .terrain.geometry.volumes.filter(
        ({ id }) => id.includes('-native-tower-') && id.endsWith('-patrol-floor')
      )
  ).toHaveLength(2);
  const upper = updated.maps.find((map) => map.id === top.id);
  const upperFloors = upper.terrain.placeables.filter((placement) =>
    floorKeys.has(placement.modelKey)
  );
  expect(upperFloors).toHaveLength(9);
  expect(
    upper.terrain.placeables.filter((placement) => !floorKeys.has(placement.modelKey))
  ).toEqual(top.terrain.placeables.filter((placement) => !floorKeys.has(placement.modelKey)));
  expect(upper.name).toBe('Outdoor parapet and gate machinery house');
  expect(upgradeHearthfoldCityGatehouse(updated, context, main.building)).toEqual(updated);
});

test.each([1, 2])(
  'repairing %s missing curved roof decks preserves saved play and later hatch cuts',
  (missingCount) => {
    const { scene: copy, context } = defencesFixture();
    const binding = { ownerMapId: 'map-main', structureId: 'playable-commerce-cityGatehouse' };
    const owner = copy.maps.find(({ id }) => id === binding.ownerMapId);
    const volumes = owner.terrain.geometry.volumes;
    const caps = volumes.filter(
      ({ id }) =>
        id.startsWith(`${binding.structureId}-native-tower-`) && id.endsWith('-patrol-floor')
    );
    expect(caps).toHaveLength(2);
    const missing = new Set(caps.slice(0, missingCount).map(({ id }) => id));
    owner.terrain.geometry.volumes = volumes.filter(({ id }) => !missing.has(id));
    const { min, max } = caps[0].bounds;
    const hole = { x: (min.x + max.x) / 2, z: (min.z + max.z) / 2 };
    owner.terrain.geometry.volumes.push({
      id: 'saved-tower-roof-hatch',
      operation: 'subtract',
      layerId: 'floor',
      bounds: {
        min: { x: hole.x - 1, y: min.y - 1, z: hole.z - 1 },
        max: { x: hole.x + 1, y: max.y + 1, z: hole.z + 1 },
      },
    });
    copy.creatures.push({ ...sceneState().creatures[0], mapId: owner.id });
    copy.logicalPassages.find(
      ({ version, building }) =>
        version === 5 && building.structureId === binding.structureId && !building.entryId
    ).open = false;
    const before = JSON.parse(JSON.stringify(copy));
    const updated = updateHearthfoldCityGatehouseRoofSupport(copy, context, binding);
    expect(copy).toEqual(before);
    const restored = updated.maps.find(({ id }) => id === owner.id).terrain.geometry.volumes;
    expect(restored.filter(({ id }) => caps.some((cap) => cap.id === id))).toHaveLength(2);
    for (const cap of caps) expect(restored.find(({ id }) => id === cap.id)).toEqual(cap);
    const unchanged = JSON.parse(JSON.stringify(updated));
    const unchangedOwner = unchanged.maps.find(({ id }) => id === owner.id);
    unchangedOwner.terrain.geometry.volumes = unchangedOwner.terrain.geometry.volumes.filter(
      ({ id }) => !missing.has(id)
    );
    expect(unchanged).toEqual(before);
    const world = CampaignWorld.fromScene(updated, context);
    const support = world.getMapGeometry(owner.id).findSupport(hole.x, hole.z, {
      belowFeet: max.y + MAX_STEP_HEIGHT_FEET,
      clearanceFeet: 5,
    });
    expect(support.heightFeet).toBeLessThan(min.y - 5);
    expect(updateHearthfoldCityGatehouseRoofSupport(updated, context, binding)).toEqual(updated);
  }
);

test('stone-entry correction changes only road-level finishes and keeps the gate state and upper house', () => {
  const { scene: copy, context } = defencesFixture();
  const door = copy.logicalPassages.find(
    (passage) =>
      passage.version === 5 &&
      passage.building.structureId === 'playable-commerce-cityGatehouse' &&
      !passage.building.entryId
  );
  const ground = copy.maps.find((map) => map.id === door.ends[1].mapId);
  ground.terrain.constructionVariant = 0;
  const oldFloors = hearthfoldTimberFloorPlacements(ground),
    floorKeys = new Set(oldFloors.map((floor) => floor.modelKey));
  ground.terrain.placeables.push(...oldFloors);
  door.open = false;
  const before = JSON.parse(JSON.stringify(copy));
  const updated = updateHearthfoldCityGatehouseEntryMaterials(copy, context, door.building);
  expect(copy).toEqual(before);
  for (const field of ['creatures', 'view', 'combat', 'connections', 'logicalPassages'])
    expect(updated[field]).toEqual(before[field]);
  for (const map of before.maps)
    if (map.id !== ground.id)
      expect(updated.maps.find((entry) => entry.id === map.id)).toEqual(map);
  const entry = updated.maps.find((map) => map.id === ground.id);
  expect(entry.terrain.placeables).toEqual(
    ground.terrain.placeables.filter((placement) => !floorKeys.has(placement.modelKey))
  );
  expect(entry.terrain.geometry.volumes.map((volume) => [volume.id, volume.bounds])).toEqual(
    ground.terrain.geometry.volumes.map((volume) => [volume.id, volume.bounds])
  );
  expect(getConstructionAppearance('town', entry.terrain.constructionVariant).floorMaterial).toBe(
    'stone'
  );
  expect(updateHearthfoldCityGatehouseEntryMaterials(updated, context, door.building)).toEqual(
    updated
  );
});

test('stone tower-room correction changes both middle finishes without touching saved play or the wooden machinery house', () => {
  const { scene: copy, context } = defencesFixture();
  const layout = copy.interiorLayouts.find(
    (layout) => layout.plan.areas[0].id === 'cityGatehouse-room-0'
  );
  const towers = [1, 2].map((index) =>
    copy.maps.find(
      (map) =>
        map.id === layout.areas.find((area) => area.areaId === `cityGatehouse-room-${index}`).mapId
    )
  );
  const floorKeys = new Set();
  for (const map of towers) {
    map.terrain.constructionVariant = 0;
    if (!map.terrain.geometry.structures?.length) delete map.terrain.geometry.structures;
    const skins = hearthfoldTimberFloorPlacements(map);
    for (const part of skins) floorKeys.add(part.modelKey);
    map.terrain.placeables.push(...skins);
  }
  const before = JSON.parse(JSON.stringify(copy));
  const binding = { ownerMapId: 'map-main', structureId: 'playable-commerce-cityGatehouse' };
  const updated = updateHearthfoldCityGatehouseTowerMaterials(copy, context, binding);
  expect(copy).toEqual(before);
  for (const field of [
    'creatures',
    'view',
    'combat',
    'connections',
    'logicalPassages',
    'interiorLayouts',
  ])
    expect(updated[field]).toEqual(before[field]);
  for (const map of before.maps) {
    const after = updated.maps.find((other) => other.id === map.id);
    if (!towers.some((tower) => tower.id === map.id)) {
      expect(after).toEqual(map);
      continue;
    }
    expect(getConstructionAppearance('town', after.terrain.constructionVariant).floorMaterial).toBe(
      'stone'
    );
    expect(after.terrain.placeables).toEqual(
      map.terrain.placeables.filter((part) => !floorKeys.has(part.modelKey))
    );
    expect(after.grid).toEqual(map.grid);
    expect(after.terrain.geometry.volumes.map((volume) => [volume.id, volume.bounds])).toEqual(
      map.terrain.geometry.volumes.map((volume) => [volume.id, volume.bounds])
    );
  }
  expect(updateHearthfoldCityGatehouseTowerMaterials(updated, context, binding)).toEqual(updated);
});

test('the explicit outdoor-roof upgrade supplies two stair hatches and three control-room doors without losing the legacy saved rooms', () => {
  const { scene: copy, context } = furnishedGatehouseFixture();
  const before = JSON.parse(JSON.stringify(copy));
  const binding = { ownerMapId: 'map-main', structureId: 'playable-commerce-cityGatehouse' };
  const updated = upgradeHearthfoldCityGatehouseOutdoorRoof(copy, context, binding);
  expect(copy).toEqual(before);
  for (const field of ['creatures', 'combat', 'tokenCounters'])
    expect(updated[field]).toEqual(before[field]);
  expect(updated.maps.map((map) => map.id)).toEqual(before.maps.map((map) => map.id));
  const owner = updated.maps.find((map) => map.id === 'map-main');
  const spec = owner.terrain.geometry.structures.find((spec) => spec.id === binding.structureId);
  expect(spec.building.nativeRoofAccess).toBe(1);
  const world = CampaignWorld.fromScene(updated, context);
  const hatches = world
    .getInteriorHatches()
    .filter((hatch) => hatch.id.startsWith(`${binding.structureId}:roof-hatch:`));
  expect(hatches).toHaveLength(2);
  for (const hatch of hatches) {
    expect(hatch.mapId).toBe(owner.id);
    expect(hatch.open).toBe(false);
    const flight = world.getPlannedStairLayout(hatch.id);
    expect(flight.upperMapId).toBe(owner.id);
    expect(flight.lowerMapId).toBe(hatch.lowerMapId);
  }
  const doors = world
    .getConnections(owner.id)
    .filter((door) => door.id.startsWith(`${binding.structureId}:control-room:`));
  expect(doors).toHaveLength(3);
  expect(
    doors.every((door) => door.kind === 'door' && door.ends.every((end) => end.mapId === owner.id))
  ).toBe(true);
  expect(
    owner.terrain.placeables.filter(
      (part) => part.modelKey === 'hearthfold-defences-windlass-capstan-01'
    )
  ).toHaveLength(1);
  expect(
    world
      .getOutdoorWalkAccesses(owner.id)
      .filter((access) => access.kind === 'gate-parapet')
      .every((access) => !access.detail)
  ).toBe(true);
  expect(upgradeHearthfoldCityGatehouseOutdoorRoof(updated, context, binding)).toEqual(updated);
});

test('the outdoor-roof upgrade refuses to strand an actor in the retained reference map', async () => {
  const { scene: copy, context } = furnishedGatehouseFixture();
  const layout = copy.interiorLayouts.find(
    (layout) => layout.plan.areas[0].id === 'cityGatehouse-room-0'
  );
  const topId = layout.areas.find((area) => area.areaId === 'cityGatehouse-room-3').mapId;
  const characterId = await context.library.create('Gate roof occupant');
  copy.creatures.push({
    ...sceneState({ characterId, name: 'Gate roof occupant' }).creatures[0],
    mapId: topId,
    gridX: 3,
    gridY: 3,
    pose: { kind: 'ground', world: { x: 3.5, y: 0, z: 3.5 } },
  });
  const before = JSON.parse(JSON.stringify(copy));
  expect(() =>
    upgradeHearthfoldCityGatehouseOutdoorRoof(copy, context, {
      ownerMapId: 'map-main',
      structureId: 'playable-commerce-cityGatehouse',
    })
  ).toThrow(/move creatures off the legacy enlarged gatehouse roof/i);
  expect(copy).toEqual(before);
});

test('native roof hatches support the closed lid and lead down onto their own actual upper stair tread when opened', () => {
  const { scene: copy, context } = furnishedGatehouseFixture();
  const updated = upgradeHearthfoldCityGatehouseOutdoorRoof(copy, context, {
    ownerMapId: 'map-main',
    structureId: 'playable-commerce-cityGatehouse',
  });
  const world = CampaignWorld.fromScene(updated, context),
    owner = world.getMap('map-main');
  for (const hatch of world.getInteriorHatches()) {
    const flight = world.getPlannedStairLayout(hatch.id);
    const top = flight.upperPath.at(-2);
    const local = { x: top.x / 5, y: (hatch.bounds.max.y + 0.001) / 5, z: top.z / 5 };
    expect(world.findLocalSupport(owner.id, local, { clearanceFeet: 5 }).id).toBe(
      `hatch:${hatch.id}`
    );
    const navigation = navigationGeometry({
      campaignWorld: world,
      campaignMapId: owner.id,
      spatial: { tileWorldSize: owner.grid.tileWorldSize },
      terrainEngine: { geometry: world.getMapGeometry(owner.id) },
    });
    expect(
      navigation.findSupport(top.x, top.z, {
        belowFeet: hatch.bounds.max.y + 0.001,
        clearanceFeet: 5,
      })?.id
    ).toBe(`hatch:${hatch.id}`);
    world.setDoorState(hatch.id, { open: true });
    expect(world.findLocalSupport(owner.id, local, { surfaceId: `hatch:${hatch.id}` })).toBeNull();
    const support = world.findSupportBelow(world.toCampaignPosition(owner.id, local), {
      mapId: owner.id,
    });
    expect(support.mapId).toBe(hatch.lowerMapId);
    expect(support.positionFeet.y).toBeGreaterThan(25);
    expect(support.positionFeet.y).toBeLessThan(hatch.bounds.max.y);
    const lower = world.getMap(hatch.lowerMapId);
    expect(support.world.x * 5).toBeCloseTo(flight.lowerPath.at(-2).x, 6);
    expect(support.world.z * 5).toBeCloseTo(flight.lowerPath.at(-2).z, 6);
    const beneath = { x: local.x, y: 0, z: local.z };
    expect(
      nearbyDoors(world, { mapId: owner.id, world: beneath }).some((door) => door.id === hatch.id)
    ).toBe(false);
    expect(lower.id).not.toBe(owner.id);
  }
});

test('native hatch support queries do not serialize complete stair flights', () => {
  const { scene: copy, context } = furnishedGatehouseFixture();
  const updated = upgradeHearthfoldCityGatehouseOutdoorRoof(copy, context, {
    ownerMapId: 'map-main',
    structureId: 'playable-commerce-cityGatehouse',
  });
  const world = CampaignWorld.fromScene(updated, context),
    owner = world.getMap('map-main');
  const serializeFlights = jest.fn();
  const roofs = world._gatehouseRoofAccess().map((roof) => ({
    ...roof,
    hatches: roof.hatches.map((hatch) => ({
      ...hatch,
      flight: {
        ...hatch.flight,
        toJSON: () => {
          serializeFlights();
          return hatch.flight;
        },
      },
    })),
  }));
  jest.spyOn(world, '_gatehouseRoofAccess').mockReturnValue(roofs);
  for (const hatch of roofs.flatMap((roof) => roof.hatches)) {
    const top = hatch.flight.upperPath.at(-2);
    const local = { x: top.x / 5, y: (hatch.bounds.max.y + 0.001) / 5, z: top.z / 5 };
    expect(world.findLocalSupport(owner.id, local, { clearanceFeet: 5 }).id).toBe(
      `hatch:${hatch.id}`
    );
    const support = world.findSupportBelow(world.toCampaignPosition(owner.id, local), {
      mapId: owner.id,
    });
    expect(support.mapId).toBe(owner.id);
    expect(support.positionFeet.y).toBeCloseTo(hatch.bounds.max.y, 6);
  }
  expect(world.getObstacles({ mapId: owner.id }).length).toBeGreaterThan(0);
  expect(serializeFlights).not.toHaveBeenCalled();
});

test('outdoor access discovery does not construct unrelated interior geometry', () => {
  const { scene: copy, context } = furnishedGatehouseFixture();
  const updated = upgradeHearthfoldCityGatehouseOutdoorRoof(copy, context, {
    ownerMapId: 'map-main',
    structureId: 'playable-commerce-cityGatehouse',
  });
  const unrelated = updated.maps.find(
    (map) =>
      map.id !== 'map-main' && map.building?.structureId !== 'playable-commerce-cityGatehouse'
  );
  expect(unrelated).toBeDefined();
  const world = CampaignWorld.fromScene(updated, context);
  const geometry = jest.spyOn(world, 'getMapGeometry');
  expect(
    world
      .getOutdoorWalkAccesses('map-main')
      .some((access) => access.id.endsWith(':crown:west:coping'))
  ).toBe(true);
  expect(geometry).not.toHaveBeenCalledWith(unrelated.id);
});

test('repairing a saved outdoor gatehouse adds missing parapets and entry actions without resetting door state', () => {
  const { scene: copy, context } = furnishedGatehouseFixture();
  const binding = { ownerMapId: 'map-main', structureId: 'playable-commerce-cityGatehouse' };
  const old = upgradeHearthfoldCityGatehouseOutdoorRoof(copy, context, binding);
  const owner = old.maps.find((map) => map.id === binding.ownerMapId);
  owner.terrain.geometry.volumes = owner.terrain.geometry.volumes.filter(
    (volume) =>
      !volume.id.includes('-native-roof-turret-') &&
      !volume.id.includes('-native-roof-outer-') &&
      !volume.id.endsWith('-parapet-opening')
  );
  const doors = old.connections.filter((connection) =>
    connection.id.startsWith(`${binding.structureId}:control-room:`)
  );
  for (const door of doors) delete door.walkThrough;
  doors[0].locked = true;
  const before = JSON.parse(JSON.stringify(old));
  const repaired = upgradeHearthfoldCityGatehouseOutdoorRoof(old, context, binding);
  expect(old).toEqual(before);
  for (const key of ['creatures', 'view', 'combat', 'tokenCounters', 'logicalPassages'])
    expect(repaired[key]).toEqual(before[key]);
  expect(repaired.maps.find((map) => map.id === owner.id).terrain.placeables).toEqual(
    owner.terrain.placeables
  );
  for (const door of doors) {
    const updated = repaired.connections.find((connection) => connection.id === door.id);
    expect(updated).toMatchObject({ walkThrough: true, open: door.open, locked: door.locked });
  }
  expect(
    repaired.maps
      .find((map) => map.id === owner.id)
      .terrain.geometry.volumes.some((volume) => volume.id.includes('-native-roof-turret-'))
  ).toBe(true);
});

test('ordinary walking cannot pass through either visible turret parapet', () => {
  const { scene: copy, context } = furnishedGatehouseFixture();
  const scene = upgradeHearthfoldCityGatehouseOutdoorRoof(copy, context, {
    ownerMapId: 'map-main',
    structureId: 'playable-commerce-cityGatehouse',
  });
  const world = CampaignWorld.fromScene(scene, context),
    map = world.getMap('map-main');
  const spec = map.terrain.geometry.structures.find(
    (spec) => spec.id === 'playable-commerce-cityGatehouse'
  );
  const geometry = world.getMapGeometry(map.id);
  for (const sign of [-1, 1]) {
    const from = gatehouseRoofPoint(spec, { x: sign * 3.8, y: 8.1, z: 2 });
    const to = gatehouseRoofPoint(spec, { x: sign * 3.8, y: 8.1, z: 0.3 });
    for (const point of [from, to])
      expect(
        geometry.isSpaceClear({
          min: { x: point.x - 0.5, y: point.y + 0.00001, z: point.z - 0.5 },
          max: { x: point.x + 0.5, y: point.y + 4.99999, z: point.z + 0.5 },
        })
      ).toBe(true);
    expect(geometry.isSweptGroundSpaceClear(from, to, 0.5, from.y, from.y + 5, from.y + 1)).toBe(
      false
    );
  }
});

test.each([-1, 1])(
  'a full-size creature can climb onto the actual turret parapet crown (%s)',
  (sign) => {
    const { scene: copy, context } = furnishedGatehouseFixture();
    const scene = upgradeHearthfoldCityGatehouseOutdoorRoof(copy, context, {
      ownerMapId: 'map-main',
      structureId: 'playable-commerce-cityGatehouse',
    });
    const world = CampaignWorld.fromScene(scene, context),
      map = world.getMap('map-main');
    const spec = map.terrain.geometry.structures.find(
      (spec) => spec.id === 'playable-commerce-cityGatehouse'
    );
    const angle = sign === 1 ? Math.PI / 6 : (5 * Math.PI) / 6;
    const point = (radius, y) =>
      gatehouseRoofPoint(spec, {
        x: sign * 4.6 + radius * Math.cos(angle),
        y,
        z: 3.3 + radius * Math.sin(angle),
      });
    const from = point(1.3, 8.1),
      to = point(2.45, 9.212);
    const geometry = world.getMapGeometry(map.id);
    expect(
      geometry.isSpaceClear({
        min: { x: to.x - 0.5, y: to.y + 0.00001, z: to.z - 0.5 },
        max: { x: to.x + 0.5, y: to.y + 4.99999, z: to.z + 0.5 },
      })
    ).toBe(true);
    const range = buildSurfaceRange({
      geometry,
      start: {
        gridX: Math.floor(from.x / 5),
        gridY: Math.floor(from.z / 5),
        xFeet: from.x,
        zFeet: from.z,
        heightFeet: from.y,
      },
      speedFeet: 60,
      bodyHeightFeet: 5,
      distanceMetric: 'physical',
    });
    const plan = planSurfaceClimbApproach(
      world,
      {
        mapId: map.id,
        world: { x: from.x / 5, y: from.y / 5, z: from.z / 5 },
        creatureSize: 'medium',
        facingAngle: facingAngleFromDirection(to.x - from.x, to.z - from.z),
      },
      {
        kind: 'floor',
        mapId: map.id,
        point: { x: to.x / 5, y: to.y / 5, z: to.z / 5 },
        normal: { x: 0, y: 1, z: 0 },
      },
      {
        mapId: map.id,
        geometry,
        allowanceFeet: 60,
        creatureSize: 'medium',
        range,
        spatial: {
          tileWorldSize: 1,
          worldToGrid: (x, z) => ({ gridX: Math.floor(x), gridY: Math.floor(z) }),
        },
      }
    );
    expect(plan.points.at(-1).pose.kind).toBe('ground');
    expect(plan.targetWorld.y).toBeCloseTo(to.y / 5, 6);
    for (const step of plan.points)
      if (!step.transient && step.pose.kind === 'grip')
        expect(
          world.isSurfaceGripValid(map.id, step.world, step.pose.grip, {
            mapId: map.id,
            geometry,
            creatureSize: 'medium',
          })
        ).toBe(true);
  }
);

test('a saved exterior hold can reach the projecting connecting parapet without crossing stone', () => {
  const { scene, context } = furnishedGatehouseFixture();
  const mapId = 'map-main';
  const world = CampaignWorld.fromScene(
    upgradeHearthfoldCityGatehouseOutdoorRoof(scene, context, {
      ownerMapId: mapId,
      structureId: 'playable-commerce-cityGatehouse',
    }),
    context
  );
  world.setWalkingMetric('physical');
  const geometry = world.getMapGeometry(mapId);
  const spec = geometry.getStructures().find(({ id }) => id === 'playable-commerce-cityGatehouse');
  const point = (y, z) => world.toMapPosition(mapId, gatehouseRoofPoint(spec, { x: 2.91, y, z }));
  const ground = point(0, -3.25);
  const wall = { kind: 'wall', mapId, point: point(5, -1.974), normal: { x: 0, y: 0, z: 1 } };
  const crown = { kind: 'floor', point: point(9.2, -1.75), normal: { x: 0, y: 1, z: 0 } };
  const options = {
    mapId,
    geometry,
    creatureSize: 'medium',
    allowanceFeet: 60,
    climbAllowanceFeet: 60,
  };
  const entry = wallClimbStarts(world, mapId, ground, wall, options)[0];
  const lower = planSurfaceClimb(world, mapId, entry.world, entry.grip, wall, options).points.at(
    -1
  );
  expect(lower.pose.kind).toBe('grip');
  const plan = planSurfaceClimb(world, mapId, lower.world, lower.pose.grip, crown, options);
  const upper = plan.points.at(-1);
  expect(upper.pose).toMatchObject({
    kind: 'ground',
    surfaceId: 'playable-commerce-cityGatehouse-native-roof-outer-parapet-front',
  });
  expect(upper.world.y).toBeCloseTo(crown.point.y, 10);
  expect(plan.gapFalls).toEqual([]);
  expect(plan.costFeet).toBeGreaterThan((upper.world.y - lower.world.y) * 5);
  for (const step of plan.points.filter(
    ({ transient, pose }) => !transient && pose.kind === 'grip'
  ))
    expect(world.isSurfaceGripValid(mapId, step.world, step.pose.grip, options)).toBe(true);

  const partial = planSurfaceClimb(world, mapId, lower.world, lower.pose.grip, crown, {
    ...options,
    allowanceFeet: 0.2,
    climbAllowanceFeet: 0.2,
  });
  const checkpoint = partial.points.at(-1);
  expect(checkpoint.pose.kind).toBe('grip');
  expect(checkpoint.pose.grip.offsetFeet - lower.pose.grip.offsetFeet).toBeCloseTo(0.2, 7);
  expect(world.isSurfaceGripValid(mapId, checkpoint.world, checkpoint.pose.grip, options)).toBe(
    true
  );
  expect(partial.costFeet).toBeCloseTo(0.2, 7);

  const spatial = {
    tileWorldSize: 1,
    worldToGrid: (x, z) => ({ gridX: Math.floor(x), gridY: Math.floor(z) }),
  };
  const range = buildSurfaceRange({
    geometry: navigationGeometry({
      campaignWorld: world,
      campaignMapId: mapId,
      terrainEngine: { geometry },
      spatial,
    }),
    start: {
      ...spatial.worldToGrid(ground.x, ground.z),
      xFeet: ground.x * 5,
      zFeet: ground.z * 5,
      heightFeet: ground.y * 5,
    },
    speedFeet: 50,
    distanceMetric: 'physical',
  });
  const direct = planSurfaceClimbApproach(
    world,
    { mapId, world: ground, facingAngle: Math.PI / 2 },
    crown,
    { ...options, groundAllowanceFeet: 50, range, spatial }
  );
  expect(direct.points.at(-1).pose).toMatchObject({
    kind: 'ground',
    surfaceId: upper.pose.surfaceId,
  });
  expect(direct.targetWorld.y).toBeCloseTo(crown.point.y, 10);
});

test('the native outer crown has a paid, supported climb down for both the owner and player', async () => {
  const { scene, context } = furnishedGatehouseFixture();
  const mapId = 'map-main';
  const world = CampaignWorld.fromScene(
    upgradeHearthfoldCityGatehouseOutdoorRoof(scene, context, {
      ownerMapId: mapId,
      structureId: 'playable-commerce-cityGatehouse',
    }),
    context
  );
  world.setWalkingMetric('physical');
  const access = world
    .getOutdoorWalkAccesses(mapId)
    .find(({ id }) => id.endsWith(':crown:west:coping'));
  const start = access.pointFeet;
  const edge = access.stepOffFeet.outside;
  const length = Math.hypot(edge.x - start.x, edge.z - start.z);
  const target = world.toMapPosition(mapId, {
    x: edge.x + (10 * (edge.x - start.x)) / length,
    y: 0,
    z: edge.z + (10 * (edge.z - start.z)) / length,
  });
  const spatial = {
    tileWorldSize: 1,
    worldToGrid: (x, z) => ({ gridX: Math.floor(x), gridY: Math.floor(z) }),
  };
  const token = {
    mapId,
    world: world.toMapPosition(mapId, start),
    creatureSize: 'medium',
    facingAngle: facingAngleFromDirection(edge.x - start.x, edge.z - start.z),
  };
  const geometry = world.getMapGeometry(mapId);
  const range = buildSurfaceRange({
    geometry: navigationGeometry({
      campaignWorld: world,
      campaignMapId: mapId,
      terrainEngine: { geometry },
      spatial,
    }),
    start: {
      ...spatial.worldToGrid(token.world.x, token.world.z),
      xFeet: start.x,
      zFeet: start.z,
      heightFeet: start.y,
    },
    bodyRadiusFeet: 0.5,
    bodyHeightFeet: 5,
    speedFeet: 30,
    distanceMetric: 'physical',
  });
  const plan = planSurfaceClimbApproach(
    world,
    token,
    { kind: 'floor', point: target, normal: { x: 0, y: 1, z: 0 } },
    {
      mapId,
      geometry,
      range,
      spatial,
      creatureSize: 'medium',
      allowanceFeet: 60,
      groundAllowanceFeet: 30,
      climbAllowanceFeet: 60,
    }
  );
  expect(plan.targetWorld.y).toBe(0);
  expect(plan.points.some(({ kind }) => kind === 'climb')).toBe(true);
  expect(plan.points.every(({ fallFeet }) => !fallFeet)).toBe(true);
  expect(plan.costFeet).toBeGreaterThan(start.y);
  expect(plan.costFeet).toBeLessThan(60);

  const characterId = await context.library.create('Gatehouse crown descent');
  await context.library.edit(characterId, { speed: 50, climbSpeed: 60 });
  const actor = sceneState({ characterId, name: 'Gatehouse crown descent' }).creatures[0];
  const saved = world.save();
  saved.creatures.push({
    ...actor,
    mapId,
    ...spatial.worldToGrid(token.world.x, token.world.z),
    facingAngle: token.facingAngle,
    pose: { kind: 'ground', world: token.world, surfaceId: access.surfaceId },
  });
  const result = await executePlayerCommand(saved, context.library, {
    kind: 'surface.climb',
    tokenId: actor.id,
    commandId: 'native-crown-descent',
    payload: { surface: { kind: 'floor', point: target, normal: { x: 0, y: 1, z: 0 } } },
  });
  expect(result.scene.creatures[0].pose).toMatchObject({ kind: 'ground', world: { y: 0 } });
  expect(result.receipt.motion.route.some(({ pose }) => pose.kind === 'grip')).toBe(true);
  expect(result.receipt.costFeet).toBeCloseTo(plan.costFeet, 7);
});

test.each(['inside', 'outside'])(
  'a turret crown provides an explicit %s step-off and a real lower landing',
  (side) => {
    const { scene: copy, context } = furnishedGatehouseFixture();
    const scene = upgradeHearthfoldCityGatehouseOutdoorRoof(copy, context, {
      ownerMapId: 'map-main',
      structureId: 'playable-commerce-cityGatehouse',
    });
    const world = CampaignWorld.fromScene(scene, context);
    world.setWalkingMetric('physical');
    const access = world
      .getOutdoorWalkAccesses('map-main')
      .find((access) => access.id.endsWith(':crown:west:coping'));
    expect(access).toBeDefined();
    const actor = {
      id: 'crown-climber',
      mapId: 'map-main',
      creatureSize: 'medium',
      world: { x: access.pointFeet.x / 5, y: access.pointFeet.y / 5, z: access.pointFeet.z / 5 },
    };
    const plan = world.planOutdoorWalkAccess(access.id, actor, {
      stepOffSide: side,
      allowanceFeet: 60,
    });
    expect(plan.outdoorAccess.operation).toBe('step-off');
    expect(plan.targetMapId).toBe('map-main');
    expect(plan.fallDistanceFeet).toBeGreaterThan(1);
    const exit = access.stepOffFeet[side];
    expect(plan.costFeet).toBeCloseTo(
      Math.hypot(exit.x - access.pointFeet.x, exit.z - access.pointFeet.z),
      8
    );
    expect(plan.targetWorld.y).toBeLessThan(actor.world.y);
    if (side === 'inside') expect(plan.targetWorld.y * 5).toBeGreaterThanOrEqual(26.95);
    else expect(plan.targetWorld.y).toBe(0);
  }
);

test.each(['inside', 'outside', 'cocked'])(
  'a grounded crown %s Step off preserves fall outcomes and rollback',
  async (side) => {
    const { scene: copy, context } = furnishedGatehouseFixture();
    const scene = upgradeHearthfoldCityGatehouseOutdoorRoof(copy, context, {
      ownerMapId: 'map-main',
      structureId: 'playable-commerce-cityGatehouse',
    });
    const world = CampaignWorld.fromScene(scene, context);
    world.setWalkingMetric('physical');
    const access = world
      .getOutdoorWalkAccesses('map-main')
      .find((access) => access.id.endsWith(':crown:west:coping'));
    const characterId = await context.library.create('Crown stepper');
    context.library.flush = jest.fn(async () => {});
    await context.library.edit(characterId, {
      hp: { max: 100, current: side === 'inside' ? 100 : 2 },
    });
    const actor = sceneState({ characterId, ruleset: '2014', name: 'Crown stepper' }).creatures[0];
    actor.id = 'crown-stepper';
    actor.mapId = 'map-main';
    actor.gridX = Math.floor(access.pointFeet.x / 5);
    actor.gridY = Math.floor(access.pointFeet.z / 5);
    actor.pose = {
      kind: 'ground',
      surfaceId: access.surfaceId,
      world: { x: access.pointFeet.x / 5, y: access.pointFeet.y / 5, z: access.pointFeet.z / 5 },
    };
    const saved = world.save();
    saved.creatures.push(actor);
    const expression = side === 'inside' ? '0' : '3d6';
    const dice = {
      roll: jest.fn(async () => ({
        total: side === 'inside' ? 0 : 12,
        expression,
        text: expression,
        ...(side === 'cocked' ? { rerollRequired: true, cancelled: true } : {}),
      })),
    };
    const originalCharacter = JSON.parse(JSON.stringify(context.library.get(characterId)));
    const result = await executePlayerCommand(
      saved,
      context.library,
      {
        kind: 'flight.drop',
        tokenId: actor.id,
        commandId: 'inside-crown-step-off',
        payload: {
          stepOff: { accessId: access.id, side: side === 'inside' ? 'inside' : 'outside' },
          useSlowFall: false,
        },
      },
      { dice }
    );
    if (side === 'cocked') {
      expect(result.scene).toEqual(saved);
      expect(context.library.get(characterId)).toEqual(originalCharacter);
      expect(result.receipt.rerollRequired).toBe(true);
      return;
    }
    const after = result.scene.creatures.find((token) => token.id === actor.id);
    expect(result.receipt).toMatchObject({ type: 'flight.drop', stepOff: true });
    expect(result.receipt.costFeet).toBeGreaterThan(0);
    const edge = result.receipt.route.at(-2).pose.world,
      landed = result.receipt.route.at(-1).pose.world;
    expect(edge.y).toBeCloseTo(actor.pose.world.y);
    expect(landed.x).toBeCloseTo(edge.x, 10);
    expect(landed.z).toBeCloseTo(edge.z, 10);
    expect(landed.y).toBeLessThan(edge.y);
    expect(after.mapId).toBe('map-main');
    expect(after.pose.kind).toBe('ground');
    if (side === 'inside') expect(after.pose.world.y * 5).toBeGreaterThanOrEqual(26.95);
    else expect(after.pose.world.y).toBe(0);
    expect(after.pose.world.y).toBeLessThan(actor.pose.world.y);
    expect(context.library.get(characterId).hp.current).toBe(side === 'inside' ? 100 : 0);
    expect(dice.roll).toHaveBeenCalledWith(
      expect.objectContaining({ expression }),
      expect.anything()
    );
  }
);

test('native machinery-room doors have real body-clear openings and keep the capstan on the outdoor map', () => {
  const { scene: copy, context } = furnishedGatehouseFixture();
  const updated = upgradeHearthfoldCityGatehouseOutdoorRoof(copy, context, {
    ownerMapId: 'map-main',
    structureId: 'playable-commerce-cityGatehouse',
  });
  const world = CampaignWorld.fromScene(updated, context),
    owner = world.getMap('map-main');
  const [control] = hearthfoldGateControls(world, owner.id);
  expect(control).toBeDefined();
  expect(control.control.bounds.min.y).toBeCloseTo(8.5 / 0.3, 6);
  for (const door of world
    .getConnections(owner.id)
    .filter((door) => door.id.includes(':control-room:'))) {
    const [openingId] = door.feature.volumeIds;
    const opening = world.getMapGeometry(owner.id).getVolume(openingId);
    const center = Object.fromEntries(
      ['x', 'y', 'z'].map((axis) => [
        axis,
        (opening.bounds.min[axis] + opening.bounds.max[axis]) / 2,
      ])
    );
    const body = {
      min: { x: center.x - 0.4, y: door.ends[0].positionFeet.y + 0.001, z: center.z - 0.4 },
      max: { x: center.x + 0.4, y: door.ends[0].positionFeet.y + 4.999, z: center.z + 0.4 },
    };
    const blocked = () =>
      world.getObstacles({ mapId: owner.id }).some((solid) => boundsIntersectSolid(body, solid));
    expect(blocked()).toBe(true);
    world.setDoorState(door.id, { open: true });
    expect(blocked()).toBe(false);
  }
  const assets = playerRenderAssets(world, owner.id);
  expect(() => validatePlayerAssets(assets)).not.toThrow();
  expect(
    assets.connections
      .filter((connection) => connection.id.includes(':control-room:'))
      .every((connection) => connection.walkThrough === true)
  ).toBe(true);
  const publicMap = assets.maps.find((map) => map.id === owner.id);
  expect(publicMap.terrain.roofCutaways).toHaveLength(1);
  expect(
    publicMap.terrain.placeables.some(
      (part) => part.modelKey === 'hearthfold-defences-gatehouse-access-roof'
    )
  ).toBe(false);
});

test.each(['east', 'west'])(
  'ordinary walking from the %s tower reaches the closed control-room door around open roof hatches',
  (side) => {
    const { scene: copy, context } = furnishedGatehouseFixture();
    const updated = upgradeHearthfoldCityGatehouseOutdoorRoof(copy, context, {
      ownerMapId: 'map-main',
      structureId: 'playable-commerce-cityGatehouse',
    });
    const world = CampaignWorld.fromScene(updated, context),
      map = world.getMap('map-main');
    for (const hatch of world.getInteriorHatches()) world.setDoorState(hatch.id, { open: true });
    const hatch = world.getInteriorHatches().find((hatch) => hatch.id.endsWith(`:${side}`));
    const x = hatch.upper.xFeet + 2.5,
      z = hatch.upper.zFeet + 2.5;
    const geometry = navigationGeometry(
      {
        campaignWorld: world,
        campaignMapId: map.id,
        spatial: { tileWorldSize: map.grid.tileWorldSize },
        terrainEngine: { geometry: world.getMapGeometry(map.id) },
      },
      null,
      { origin: { x, y: 27, z } }
    );
    const range = buildSurfaceRange({
      geometry,
      start: {
        gridX: Math.floor(x / 5),
        gridY: Math.floor(z / 5),
        xFeet: x,
        zFeet: z,
        heightFeet: 27,
      },
      speedFeet: 60,
      bodyHeightFeet: 5,
      prone: false,
    });
    const door = world
      .getConnections(map.id)
      .find((door) => door.id.endsWith(`:control-room:${side}`));
    const target = door.ends[1].positionFeet;
    expect(
      getSurfaceRoute(range, Math.floor(target.x / 5), Math.floor(target.z / 5), {
        heightFeet: target.y,
        nearFeet: target,
      })
    ).toBeTruthy();
    expect(
      getSurfaceRoute(range, 14, 41, {
        heightFeet: 8.085 / 0.3,
        nearFeet: { x: 72.5, y: 8.085 / 0.3, z: 207.5 },
      })
    ).toBeNull();
  }
);

test('native hatch sight uses the real tower stair and never the retired enlarged roof', () => {
  const { scene: copy, context } = furnishedGatehouseFixture();
  const updated = upgradeHearthfoldCityGatehouseOutdoorRoof(copy, context, {
    ownerMapId: 'map-main',
    structureId: 'playable-commerce-cityGatehouse',
  });
  const world = CampaignWorld.fromScene(updated, context);
  for (const hatch of world.getInteriorHatches()) {
    const flight = world.getPlannedStairLayout(hatch.id);
    const tread = flight.lowerPath.filter((point) => point.y <= 8.2 && point.y > 7).at(-1);
    const above = stairPointToUpper(flight, tread);
    const observer = {
      id: 'roof-observer',
      mapId: 'map-main',
      pose: {
        kind: 'flight',
        world: { x: above.x / 5, y: (hatch.bounds.max.y + 0.2) / 5, z: above.z / 5 },
      },
    };
    const target = {
      id: 'lower-stair-occupant',
      mapId: hatch.lowerMapId,
      pose: { kind: 'ground', world: { x: tread.x / 5, y: tread.y / 5, z: tread.z / 5 } },
    };
    expect(
      logicalPassageSight(world, observer, [target]).some(
        (view) => view.targetMapId === hatch.lowerMapId
      )
    ).toBe(false);
    world.setDoorState(hatch.id, { open: true });
    const sight = logicalPassageSight(world, observer, [target]);
    const tower = sight.find((view) => view.targetMapId === hatch.lowerMapId);
    expect(tower).toBeDefined();
    expect(tower.creatures.map((actor) => actor.id)).toContain(target.id);
    expect(
      sight.some(
        (view) =>
          view.targetMapId ===
          world
            .getInteriorLayouts()
            .find((layout) => layout.plan.areas[0].id === 'cityGatehouse-room-0')
            .areas.find((area) => area.areaId === 'cityGatehouse-room-3').mapId
      )
    ).toBe(false);
  }
});

test.each(['grid', 'physical'])(
  'both native roof stairs are traversable in both directions in %s movement',
  (metric) => {
    const { scene: copy, context } = furnishedGatehouseFixture();
    copy.movementRules = { version: 1, walking: metric };
    const updated = upgradeHearthfoldCityGatehouseOutdoorRoof(copy, context, {
      ownerMapId: 'map-main',
      structureId: 'playable-commerce-cityGatehouse',
    });
    const world = CampaignWorld.fromScene(updated, context);
    for (const hatch of world.getInteriorHatches()) {
      world.setDoorState(hatch.id, { open: true });
      const flight = world.getPlannedStairLayout(hatch.id);
      const lower = world.getMap(hatch.lowerMapId),
        upper = world.getMap(hatch.mapId);
      const entry = logicalStairLowerEntry(lower, flight, 0).world;
      const up = world.planLogicalPassage(hatch.id, lower.id, entry, { allowanceFeet: 1000 });
      expect(up.targetMapId).toBe(upper.id);
      expect(up.targetWorld.y * 5).toBeCloseTo(27, 6);
      expect(up.costFeet).toBeGreaterThan(5);
      const down = world.planLogicalPassage(hatch.id, upper.id, up.targetWorld, {
        allowanceFeet: 1000,
      });
      expect(down.targetMapId).toBe(lower.id);
      expect(down.costFeet).toBeGreaterThan(0);
      expect(down.targetWorld.y * 5).toBeGreaterThanOrEqual(0);
    }
  }
);

test('outdoor wall access keeps city walls on the exterior and maps only the reached gate parapet to its existing view', () => {
  const { scene: copy, context } = defencesFixture(),
    world = CampaignWorld.fromScene(copy, context);
  const owner = copy.maps.find((map) => map.id === copy.view.mapId);
  const accesses = world.getOutdoorWalkAccesses(owner.id);
  const walls = accesses.filter((access) => access.kind === 'wall-walk');
  expect(walls.length).toBeGreaterThan(0);
  expect(walls.every((access) => access.viewMapId === owner.id && !access.detail)).toBe(true);
  for (const access of walls) {
    const point = access.pointFeet;
    const support = world.getMapGeometry(owner.id).findSupport(point.x, point.z, {
      belowFeet: point.y + 1e-5,
      clearanceFeet: 5,
    });
    expect(support?.heightFeet).toBeCloseTo(point.y, 5);
  }
  const parapets = accesses.filter((access) => access.kind === 'gate-parapet');
  expect(parapets).toHaveLength(2);
  const published = playerRenderAssets(world, owner.id);
  expect(() => validatePlayerAssets(published)).not.toThrow();
  const outside = published.maps.find((map) => map.id === owner.id);
  expect(outside.terrain.portcullises).toHaveLength(1);
  expect(
    outside.terrain.placeables.some(
      (part) => part.modelKey === 'hearthfold-defences-portcullis-large-01'
    )
  ).toBe(false);
  expect(published.outdoorWalkAccesses).toHaveLength(accesses.length);
  expect(
    published.outdoorWalkAccesses.every(
      (access) => !('viewMapId' in access) && !('viewPointFeet' in access)
    )
  ).toBe(true);
  for (const access of parapets) {
    expect(access.pointFeet.y).toBeCloseTo(27);
    expect(world.getMap(access.viewMapId).originFeet.y).toBeCloseTo(80 / 3);
    const native = world
      .getMapGeometry(owner.id)
      .save()
      .volumes.filter(
        (volume) =>
          volume.operation === 'add' && volume.structureId === 'playable-commerce-cityGatehouse'
      );
    const rear = Math.max(...native.map((volume) => volume.bounds.max.z));
    const climber = {
      id: 'gate-climber',
      mapId: owner.id,
      creatureSize: 'medium',
      world: { x: access.pointFeet.x / 5, y: 0, z: (rear + 0.6) / 5 },
    };
    climber.gridX = Math.floor(climber.world.x);
    climber.gridY = Math.floor(climber.world.z);
    const full = world.planOutdoorWalkAccess(access.id, climber, {
      allowanceFeet: 120,
      creatureSize: 'medium',
    });
    expect(full.targetMapId).toBe(owner.id);
    expect(full.targetWorld.y * 5).toBeGreaterThanOrEqual(27);
    expect(full.targetWorld.y * 5).toBeLessThanOrEqual(28);
    expect(full.costFeet).toBeGreaterThanOrEqual(54);
    const start = full.outdoorAccess.points.find(
      (point) => point.kind === 'approach' && point.pose.kind === 'grip'
    );
    expect(start).toBeDefined();
    climber.world = { ...start.world };
    let reached = false;
    for (let stage = 0; stage < 6 && !reached; stage++) {
      climber.gridX = Math.floor(climber.world.x);
      climber.gridY = Math.floor(climber.world.z);
      const step = world.planOutdoorWalkAccess(access.id, climber, {
        allowanceFeet: 30,
        creatureSize: 'medium',
        surfaceGrip: climber.surfaceHold,
      });
      expect(step.targetMapId).toBe(owner.id);
      expect(step.costFeet).toBeLessThanOrEqual(30);
      climber.world = { ...step.targetWorld };
      if (step.targetPose.kind === 'grip') climber.surfaceHold = step.targetPose.grip;
      else delete climber.surfaceHold;
      reached =
        step.targetPose.kind === 'ground' &&
        climber.world.y * 5 >= 27 &&
        Math.abs(climber.world.y * 5 - access.pointFeet.y) <= 1 &&
        Math.max(
          Math.abs(climber.world.x * 5 - access.pointFeet.x),
          Math.abs(climber.world.z * 5 - access.pointFeet.z)
        ) <= 5;
    }
    expect(reached).toBe(true);
    const handoff = world.planOutdoorWalkAccess(access.id, climber, { allowanceFeet: 5 });
    expect(handoff.outdoorAccess.operation).toBe('enter');
    expect(handoff.targetMapId).toBe(access.viewMapId);
    const flyer = {
      ...climber,
      flightActive: true,
      world: { x: access.pointFeet.x / 5, y: 1, z: (rear + 2.6) / 5 },
    };
    const flown = world.planOutdoorWalkAccess(access.id, flyer, {
      allowanceFeet: 60,
      creatureSize: 'medium',
    });
    expect(flown.outdoorAccess.operation).toBe('fly');
    expect(flown.targetMapId).toBe(owner.id);
    expect(flown.targetWorld.y * 5).toBeCloseTo(27);
    expect(flown.targetPose.kind).toBe('ground');
    const point = Object.fromEntries(
      ['x', 'y', 'z'].map((axis) => [axis, access.pointFeet[axis] / 5])
    );
    const actor = {
      id: 'reached-roof',
      mapId: owner.id,
      gridX: Math.floor(point.x),
      gridY: Math.floor(point.z),
      world: point,
      creatureSize: 'medium',
    };
    const entered = world.planOutdoorWalkAccess(access.id, actor, { allowanceFeet: 5 });
    expect(entered.outdoorAccess.operation).toBe('enter');
    expect(entered.targetMapId).toBe(access.viewMapId);
    expect(entered.costFeet).toBe(5);
    const returned = world
      .getOutdoorWalkAccesses(access.viewMapId)
      .find((entry) => entry.id === `${access.id}:return`);
    const back = world.planOutdoorWalkAccess(
      returned.id,
      {
        ...actor,
        mapId: access.viewMapId,
        gridX: Math.floor(returned.pointFeet.x / 5),
        gridY: Math.floor(returned.pointFeet.z / 5),
        world: { x: returned.pointFeet.x / 5, y: 0, z: returned.pointFeet.z / 5 },
      },
      { allowanceFeet: 5 }
    );
    expect(back.targetMapId).toBe(owner.id);
    for (const axis of ['x', 'y', 'z']) expect(back.targetWorld[axis]).toBeCloseTo(point[axis], 6);
    actor.world = { x: 14, y: 0, z: 46 };
    actor.gridX = 14;
    actor.gridY = 46;
    expect(() => world.planOutdoorWalkAccess(access.id, actor, { allowanceFeet: 0 })).toThrow();
  }
  expect(
    world
      .getOutdoorWalkAccesses(parapets[0].viewMapId)
      .filter((access) => access.kind === 'parapet-return')
  ).toHaveLength(2);
  expect(world.save().maps).toEqual(copy.maps);
});

test('physical gatehouse climbing preserves a fractional wall approach and its affordable hold', () => {
  const {
    world,
    mapId,
    accesses: [access],
    actor,
  } = physicalGatehouseFixture();
  const full = world.planOutdoorWalkAccess(access.id, actor, { allowanceFeet: 120 });
  const entry = full.outdoorAccess.points.find(
    (point) => point.kind === 'approach' && point.pose.kind === 'grip'
  );
  expect(entry).toBeDefined();
  actor.world = {
    ...entry.world,
    x: entry.world.x + entry.pose.grip.normal.x * 0.05,
    z: entry.world.z + entry.pose.grip.normal.z * 0.05,
  };
  actor.facingAngle = facingAngleFromDirection(
    -entry.pose.grip.normal.x,
    -entry.pose.grip.normal.z
  );
  actor.gridX = Math.floor(actor.world.x);
  actor.gridY = Math.floor(actor.world.z);
  const partial = world.planOutdoorWalkAccess(access.id, actor, { allowanceFeet: 3.25 });
  expect(partial.costFeet).toBeCloseTo(3.25, 7);
  expect(partial.targetMapId).toBe(mapId);
  expect(partial.targetPose.kind).toBe('grip');
  expect((partial.targetWorld.y - entry.world.y) * 5).toBeCloseTo(1.5, 6);
  expect(world.isSurfaceGripValid(mapId, partial.targetWorld, partial.targetPose.grip)).toBe(true);
});

test('a curved native gatehouse tower supports a paid hold and its visible roof deck', () => {
  const { world, mapId, accesses, geometry: navigation, spatial } = physicalGatehouseFixture();
  const geometry = world.getMapGeometry(mapId);
  const tower = geometry
    .save()
    .volumes.filter(
      (volume) => volume.operation === 'add' && volume.id.includes('-native-tower--1-')
    );
  expect(tower.length).toBeGreaterThan(0);
  const center = Object.fromEntries(
    ['x', 'z'].map((axis) => [
      axis,
      (Math.min(...tower.map((volume) => volume.bounds.min[axis])) +
        Math.max(...tower.map((volume) => volume.bounds.max[axis]))) /
        2,
    ])
  );
  const volume = tower.find(({ id }) => id.endsWith('-5'));
  expect(volume).toBeDefined();
  const faces = volumeCell(volume).faces.filter(({ plane }) => Math.abs(plane.normal.y) < 1e-8);
  const candidate = faces
    .map((face) => {
      const point = {
        x: face.vertices.reduce((sum, point) => sum + point.x, 0) / face.vertices.length,
        y: 10,
        z: face.vertices.reduce((sum, point) => sum + point.z, 0) / face.vertices.length,
      };
      return {
        point,
        normal: face.plane.normal,
        outward:
          (point.x - center.x) * face.plane.normal.x + (point.z - center.z) * face.plane.normal.z,
      };
    })
    .sort((a, b) => b.outward - a.outward)[0];
  expect(Math.abs(candidate.normal.x)).toBeGreaterThan(0.1);
  expect(Math.abs(candidate.normal.z)).toBeGreaterThan(0.1);
  const offset = (Math.abs(candidate.normal.x) + Math.abs(candidate.normal.z)) / 2;
  const start = world.toMapPosition(mapId, {
    x: candidate.point.x + candidate.normal.x * (offset + 2),
    y: 0,
    z: candidate.point.z + candidate.normal.z * (offset + 2),
  });
  const surface = {
    kind: 'wall',
    mapId,
    point: world.toMapPosition(mapId, candidate.point),
    normal: candidate.normal,
  };
  const entries = wallClimbStarts(world, mapId, start, surface, {
    allowanceFeet: 30,
    creatureSize: 'medium',
  });
  expect(entries.length).toBeGreaterThan(0);
  const entry = entries[0];
  const climb = planSurfaceClimb(world, mapId, entry.world, entry.grip, entry.destination, {
    allowanceFeet: 3.25,
    creatureSize: 'medium',
  });
  expect(climb.costFeet).toBeCloseTo(3.25, 7);
  expect((climb.targetWorld.y - entry.world.y) * 5).toBeCloseTo(1.625, 7);
  const hold = climb.points.at(-1);
  expect(hold.pose.kind).toBe('grip');
  expect(world.isSurfaceGripValid(mapId, hold.world, hold.pose.grip)).toBe(true);
  const roof = [...accesses].sort(
    (a, b) =>
      Math.hypot(a.pointFeet.x - candidate.point.x, a.pointFeet.z - candidate.point.z) -
      Math.hypot(b.pointFeet.x - candidate.point.x, b.pointFeet.z - candidate.point.z)
  )[0];
  for (const inset of [1.5, 2.5, 3.5]) {
    const support = geometry.findSupport(
      candidate.point.x - candidate.normal.x * inset,
      candidate.point.z - candidate.normal.z * inset,
      { belowFeet: roof.pointFeet.y + MAX_STEP_HEIGHT_FEET, clearanceFeet: 5 }
    );
    expect(support?.heightFeet).toBeCloseTo(roof.pointFeet.y, 7);
  }
  const outside = geometry.findSupport(
    candidate.point.x + candidate.normal.x * 1.5,
    candidate.point.z + candidate.normal.z * 1.5,
    { belowFeet: roof.pointFeet.y + MAX_STEP_HEIGHT_FEET, clearanceFeet: 5 }
  );
  expect(outside.heightFeet).toBe(0);
  const deck = {
    x: candidate.point.x - candidate.normal.x * 2.5,
    y: roof.pointFeet.y,
    z: candidate.point.z - candidate.normal.z * 2.5,
  };
  const coping = {
    x: candidate.point.x - candidate.normal.x * 0.02,
    y: 0,
    z: candidate.point.z - candidate.normal.z * 0.02,
  };
  coping.y = geometry.findSupport(coping.x, coping.z, {
    belowFeet: roof.pointFeet.y + MAX_STEP_HEIGHT_FEET,
    clearanceFeet: 5,
  }).heightFeet;
  const range = buildSurfaceRange({
    geometry: navigation,
    start: {
      gridX: Math.floor(deck.x / 5),
      gridY: Math.floor(deck.z / 5),
      xFeet: deck.x,
      zFeet: deck.z,
      heightFeet: deck.y,
    },
    speedFeet: 10,
    distanceMetric: 'physical',
  });
  const field = createPhysicalSurfaceReachability(range, { mapId });
  expect(field.contains(coping)).toBe(true);
  const rooftop = {
    id: 'curved-tower-return',
    mapId,
    creatureSize: 'medium',
    world: Object.fromEntries(['x', 'y', 'z'].map((axis) => [axis, deck[axis] / 5])),
    gridX: Math.floor(deck.x / 5),
    gridY: Math.floor(deck.z / 5),
    facingAngle: facingAngleFromDirection(-candidate.normal.x, -candidate.normal.z),
  };
  const descentRange = buildSurfaceRange({
    geometry: navigation,
    start: {
      gridX: rooftop.gridX,
      gridY: rooftop.gridY,
      xFeet: deck.x,
      zFeet: deck.z,
      heightFeet: deck.y,
    },
    speedFeet: 120,
    distanceMetric: 'physical',
  });
  const descent = planSurfaceClimbApproach(
    world,
    rooftop,
    {
      kind: 'floor',
      point: start,
      normal: { x: 0, y: 1, z: 0 },
    },
    {
      range: descentRange,
      spatial,
      allowanceFeet: 120,
      creatureSize: 'medium',
    }
  );
  expect(descent.points.at(-1).pose.kind).toBe('ground');
  expect(descent.targetWorld.y).toBeCloseTo(start.y, 7);
  expect(descent.gapFalls).toEqual([]);
  expect(
    descent.points
      .filter(({ kind }) => kind === 'drop')
      .every(({ fallFeet }) => fallingDice(fallFeet) === 0)
  ).toBe(true);
});

test('physical gatehouse coping and roof-deck travel use the actual supported exterior', () => {
  const { world, mapId, accesses, actor, geometry } = physicalGatehouseFixture();
  const climbed = world.planOutdoorWalkAccess(accesses[0].id, actor, { allowanceFeet: 120 });
  expect(climbed.targetMapId).toBe(mapId);
  expect(climbed.targetPose.kind).toBe('ground');
  actor.world = { ...climbed.targetWorld };
  actor.gridX = Math.floor(actor.world.x);
  actor.gridY = Math.floor(actor.world.z);
  const arrival = planPhysicalSurfaceMovement({
    geometry,
    start: Object.fromEntries(['x', 'y', 'z'].map((axis) => [axis, actor.world[axis] * 5])),
    goal: accesses[0].pointFeet,
    mapId,
    allowanceFeet: 30,
  });
  expect(arrival.status).toBe('complete');
  actor.world = Object.fromEntries(
    ['x', 'y', 'z'].map((axis) => [axis, arrival.endpoint[axis] / 5])
  );
  actor.gridX = Math.floor(actor.world.x);
  actor.gridY = Math.floor(actor.world.z);
  const floor = world.getMapGeometry(mapId).getVolume(accesses[0].surfaceId);
  const goal = {
    x: (floor.bounds.min.x + floor.bounds.max.x) / 2,
    y: floor.bounds.max.y,
    z: (floor.bounds.min.z + floor.bounds.max.z) / 2,
  };
  const start = Object.fromEntries(['x', 'y', 'z'].map((axis) => [axis, actor.world[axis] * 5]));
  const walk = planPhysicalSurfaceMovement({
    geometry,
    start,
    goal,
    mapId,
    allowanceFeet: 30,
  });
  expect(walk.status).toBe('complete');
  expect(walk.endpoint).toEqual(goal);
  expect(walk.costFeet).toBeCloseTo(
    Math.hypot(...['x', 'y', 'z'].map((axis) => goal[axis] - start[axis])),
    7
  );
  const support = world.getMapGeometry(mapId).findSupport(goal.x, goal.z, {
    belowFeet: goal.y + 1e-6,
    clearanceFeet: 5,
  });
  expect(support.heightFeet).toBeCloseTo(goal.y, 7);
});

test('a physical gatehouse approach never labels a damaging roof drop as walking', () => {
  const { world, accesses, actor } = physicalGatehouseFixture();
  const climbed = world.planOutdoorWalkAccess(accesses[0].id, actor, { allowanceFeet: 120 });
  actor.world = { ...climbed.targetWorld };
  actor.gridX = Math.floor(actor.world.x);
  actor.gridY = Math.floor(actor.world.z);
  let plan;
  try {
    plan = world.planOutdoorWalkAccess(accesses[1].id, actor, { allowanceFeet: 120 });
  } catch (error) {
    if (!(error instanceof ConnectionUnavailableError)) throw error;
    expect(error.message).toMatch(/supported|route|movement/i);
    return;
  }
  let previous = actor.world;
  for (const point of plan.outdoorAccess.points) {
    if (point.kind === 'approach' && point.pose.kind === 'ground')
      expect(Math.abs(point.world.y - previous.y) * 5).toBeLessThanOrEqual(
        MAX_STEP_HEIGHT_FEET + 1e-7
      );
    previous = point.world;
  }
});

test('a physical floor destination plans a controlled descent from the actual gatehouse roof', () => {
  const { world, mapId, accesses, actor, spatial, geometry } = physicalGatehouseFixture();
  const destination = { ...actor.world };
  const climbed = world.planOutdoorWalkAccess(accesses[0].id, actor, { allowanceFeet: 120 });
  actor.world = { ...climbed.targetWorld };
  actor.gridX = Math.floor(actor.world.x);
  actor.gridY = Math.floor(actor.world.z);
  const map = world.getMap(mapId);
  const scale = 5 / map.grid.tileWorldSize;
  const range = buildSurfaceRange({
    geometry,
    start: {
      gridX: actor.gridX,
      gridY: actor.gridY,
      xFeet: actor.world.x * scale,
      zFeet: actor.world.z * scale,
      heightFeet: actor.world.y * scale,
    },
    speedFeet: 120,
    distanceMetric: 'physical',
  });
  const descent = planSurfaceClimbApproach(
    world,
    actor,
    {
      kind: 'floor',
      point: destination,
      normal: { x: 0, y: 1, z: 0 },
    },
    {
      range,
      spatial,
      allowanceFeet: 120,
      creatureSize: 'medium',
    }
  );
  expect(descent.points.at(-1).pose.kind).toBe('ground');
  expect(descent.targetWorld.y).toBeCloseTo(destination.y, 7);
  expect(descent.gapFalls ?? []).toEqual([]);
  expect(descent.fallFromEdge).not.toBe(true);
  const support = world.findLocalSupport(mapId, descent.targetWorld, { clearanceFeet: 5 });
  expect(support.heightWorld).toBeCloseTo(descent.targetWorld.y, 7);
});

test('real wall-walk access plans normal Medium climbing and clear flying without shrinking or teleporting', () => {
  const { scene: copy, context } = defencesFixture(),
    world = CampaignWorld.fromScene(copy, context);
  const owner = copy.maps.find((map) => map.id === copy.view.mapId);
  const spec = owner.terrain.geometry.structures.find((spec) => spec.id === 'city-wall-loop-0');
  const access = world
    .getOutdoorWalkAccesses(owner.id)
    .filter((access) => access.id.includes(`:${spec.id}:walk:`))[4];
  const start = { x: access.pointFeet.x / 5, y: 0, z: (spec.zFeet - 4.6) / 5 };
  const actor = {
    id: 'climber',
    mapId: owner.id,
    world: start,
    gridX: Math.floor(start.x),
    gridY: Math.floor(start.z),
    creatureSize: 'medium',
    movementSettings: { speed: 60, mode: 'walk', type: 'default' },
  };
  const climb = world.planOutdoorWalkAccess(access.id, actor, {
    allowanceFeet: 60,
    creatureSize: 'medium',
  });
  expect(climb.outdoorAccess.operation).toBe('climb');
  expect(climb.targetMapId).toBe(owner.id);
  expect(climb.targetWorld.y * 5).toBeCloseTo(14);
  expect(climb.costFeet).toBeGreaterThanOrEqual(28);
  const partial = world.planOutdoorWalkAccess(access.id, actor, {
    allowanceFeet: 30,
    creatureSize: 'medium',
  });
  expect(partial.targetPose.kind).toBe('grip');
  const held = {
    ...actor,
    world: { ...partial.targetWorld },
    surfaceHold: partial.targetPose.grip,
  };
  held.gridX = Math.floor(held.world.x);
  held.gridY = Math.floor(held.world.z);
  const continued = world.planOutdoorWalkAccess(access.id, held, {
    allowanceFeet: 30,
    creatureSize: 'medium',
    surfaceGrip: held.surfaceHold,
  });
  expect(continued.targetPose.kind).toBe('ground');
  expect(continued.targetWorld.y * 5).toBeCloseTo(14);
  actor.flightActive = true;
  actor.world = { ...actor.world, z: (spec.zFeet - 6.6) / 5 };
  actor.gridY = Math.floor(actor.world.z);
  const flight = world.planOutdoorWalkAccess(access.id, actor, {
    allowanceFeet: 30,
    creatureSize: 'medium',
  });
  expect(flight.outdoorAccess.operation).toBe('fly');
  expect(flight.targetWorld.y * 5).toBeCloseTo(14);
  expect(flight.costFeet).toBeGreaterThanOrEqual(14);
  expect(flight.costFeet).toBeLessThanOrEqual(30);
  expect(() =>
    world.planOutdoorWalkAccess(access.id, actor, { allowanceFeet: 5, creatureSize: 'medium' })
  ).toThrow();
});

test('all five compact city-defence spirals transfer in both directions at their full four-metre source rise', () => {
  const { scene: defences, context } = defencesFixture(),
    world = CampaignWorld.fromScene(defences, context);
  const stairs = defences.logicalPassages.filter((passage) => passage.kind === 'spiral-stairs');
  expect(stairs).toHaveLength(5);
  for (const passage of stairs) {
    const flight = world.getPlannedStairLayout(passage.id);
    expect(
      world.getMap(flight.upperMapId).originFeet.y - world.getMap(flight.lowerMapId).originFeet.y
    ).toBeCloseTo(40 / 3);
    for (const end of passage.ends) {
      const map = world.getMap(end.mapId);
      let entry = logicalPassageMapEndpoint(world, passage, map, end);
      if (map.id === flight.lowerMapId) entry = logicalStairLowerEntry(map, flight, entry.world.y);
      expect(world.planLogicalPassage(passage.id, map.id, entry.world).targetMapId).toBe(
        passage.ends.find((other) => other.mapId !== map.id).mapId
      );
    }
  }
});

test('all eight native stable stalls have clear body access through the original open leaves, not whole-bay colliders', () => {
  const { scene: defences, context } = defencesFixture(),
    world = CampaignWorld.fromScene(defences, context);
  const owner = world.getMap(defences.view.mapId),
    geometry = world.getMapGeometry(owner.id);
  const spec = owner.terrain.geometry.structures.find(
    (spec) => spec.id === 'playable-commerce-cityPublicStable'
  );
  const profile = HEARTHFOLD_CITY_DEFENCES.cityPublicStable;
  expect(
    profile.sourceModules.filter((part) => part.modelKey.includes('stall-front-half-door'))
  ).toHaveLength(8);
  const point = (x, z) =>
    buildingLocalToFeet(spec, { x: (9 - x) / 0.3, y: 0, z: (10.5 - z) / 0.3 });
  const start = point(9, 9);
  const range = buildSurfaceRange({
    geometry,
    start: { gridX: Math.floor(start.x / 5), gridY: Math.floor(start.z / 5), heightFeet: 0 },
    speedFeet: 100,
    bodyHeightFeet: 5,
    prone: false,
  });
  for (const z of [4.5, 7.5, 10.5, 13.5])
    for (const x of [3, 15]) {
      const target = point(x, z);
      expect(
        getSurfaceRoute(range, Math.floor(target.x / 5), Math.floor(target.z / 5), {
          heightFeet: 0,
        })
      ).toBeTruthy();
    }
  expect(defences.maps.some((map) => map.building?.structureId === spec.id)).toBe(false);
});

test('barracks chests pair with bunk feet instead of obstructing the between-bed access lanes', () => {
  const { scene: services } = servicesFixture();
  const area = services.interiorLayouts
    .flatMap((layout) => layout.areas)
    .find((area) => area.areaId === 'cityBarracks-room-1');
  const map = services.maps.find((map) => map.id === area.mapId);
  const placements = hearthfoldCityCommercePlacements('cityBarracks', 1, map);
  const beds = placements.filter(
    (placement) => getBiomeSceneryAsset(placement.modelKey)?.source === 'HF_Fur_Bed_Bunk_01'
  );
  const chests = placements.filter(
    (placement) => getBiomeSceneryAsset(placement.modelKey)?.source === 'HF_Cmp_Chest_Campaign_01'
  );
  const point = (placement) => ({
    x: (placement.gridX + 0.5 + placement.gridOffsetX) * 5,
    z: (placement.gridY + 0.5 + placement.gridOffsetY) * 5,
  });
  const middle = (map.grid.rows * 5) / 2;
  expect(beds.length).toBeGreaterThan(0);
  expect(chests).toHaveLength(beds.length);
  for (const bed of beds) {
    const at = point(bed);
    const matching = chests.filter((chest) => {
      const location = point(chest);
      return Math.abs(location.x - at.x) < 0.05 && (location.z - middle) * (at.z - middle) > 0;
    });
    expect(matching).toHaveLength(1);
    const chest = point(matching[0]);
    expect((chest.z - at.z) * (middle - at.z)).toBeGreaterThan(0);
    expect(Math.abs(chest.z - middle)).toBeGreaterThan(3.5);
    expect(Math.cos(matching[0].angleRadians) * (middle - chest.z)).toBeGreaterThan(0);
  }
});

test.each([
  'cityLibrary-room-0',
  'cityLibrary-room-1',
  'citySchool-room-0',
  'cityInfirmary-room-0',
  'cityBarracks-room-0',
  'cityBarracks-room-1',
])('%s renders its native window and doorway openings without overlap', (areaId) => {
  const { scene: services, context } = servicesFixture();
  const world = CampaignWorld.fromScene(services, context);
  const area = services.interiorLayouts
    .flatMap((layout) => layout.areas)
    .find((area) => area.areaId === areaId);
  expect(world.getExteriorInteriorWalls(area.mapId).cells.length).toBeGreaterThan(0);
});

test.each(['cityLibrary', 'cityBarracks'])(
  '%s windows sharing an along-wall slot retain their own recessed wall frames',
  (kind) => {
    const { scene: services, context } = servicesFixture();
    const world = CampaignWorld.fromScene(services, context);
    const windows = services.logicalPassages.filter(
      (passage) =>
        passage.version === 6 &&
        passage.building.structureId === `playable-commerce-${kind}` &&
        passage.building.floor === 0
    );
    const pair = windows
      .flatMap((first, index) =>
        windows
          .slice(index + 1)
          .filter(
            (second) =>
              first.ends[1].side === second.ends[1].side &&
              first.ends[1].offsetFeet === second.ends[1].offsetFeet &&
              first.ends[1].wallFeet !== second.ends[1].wallFeet
          )
          .map((second) => [first, second])
      )
      .at(0);
    expect(pair).toBeDefined();
    const [first, second] = pair;
    const axis = ['north', 'south'].includes(first.ends[1].side) ? 'z' : 'x';
    const firstView = mappedWindowView(world, first, first.ends[1].mapId);
    const secondView = mappedWindowView(world, second, second.ends[1].mapId);
    expect(secondView.frameBoundsFeet.min[axis] - firstView.frameBoundsFeet.min[axis]).toBeCloseTo(
      second.ends[1].wallFeet - first.ends[1].wallFeet,
      5
    );
  }
);

test('service buildings preserve all six shaped floors and only the approved upper ranges through reopen', () => {
  const { scene: services, context } = servicesFixture();
  expect(services.maps).toHaveLength(7);
  expect(services.interiorLayouts.map((layout) => layout.areas.length)).toEqual([2, 1, 1, 2]);
  const areas = services.interiorLayouts.flatMap((layout) => layout.plan.areas);
  expect(areas.find((area) => area.id === 'cityLibrary-room-1')).toMatchObject({
    xFeet: 0,
    zFeet: 0,
    widthFeet: 25,
    depthFeet: 65,
  });
  expect(areas.find((area) => area.id === 'cityBarracks-room-1')).toMatchObject({
    xFeet: 0,
    zFeet: 40,
    widthFeet: 65,
    depthFeet: 25,
  });
  for (const area of areas.filter((area) => area.id.endsWith('-0')))
    expect(validInteriorAreaShape(area)).toBe(true);
  const reopened = decodeScene(encodeScene(services, context), context);
  expect(reopened.interiorLayouts).toEqual(services.interiorLayouts);
  expect(reopened.logicalPassages).toEqual(services.logicalPassages);
});

test('both service stairs support normal travel between the public floor and the correctly offset upper range', () => {
  const { scene: services, context } = servicesFixture();
  const world = CampaignWorld.fromScene(services, context);
  const stairs = services.logicalPassages.filter((passage) => passage.kind === 'stairs');
  expect(stairs).toHaveLength(2);
  for (const passage of stairs) {
    const flight = world.getPlannedStairLayout(passage.id);
    for (const end of passage.ends) {
      const map = world.getMap(end.mapId);
      let entry = logicalPassageMapEndpoint(world, passage, map, end);
      if (map.id === flight.lowerMapId) entry = logicalStairLowerEntry(map, flight, entry.world.y);
      expect(world.planLogicalPassage(passage.id, map.id, entry.world).targetMapId).toBe(
        passage.ends.find((other) => other.mapId !== map.id).mapId
      );
    }
  }
});

test('all service entrances have supported approaches and preserve independent same-floor room doors', () => {
  const { scene: services, context } = servicesFixture();
  const world = CampaignWorld.fromScene(services, context);
  const entrances = services.logicalPassages.filter((passage) => passage.version === 5);
  expect(entrances).toHaveLength(9);
  for (const passage of entrances) {
    world.setDoorState(passage.id, { open: true });
    for (const end of passage.ends) {
      const map = world.getMap(end.mapId);
      const point = logicalPassageMapEndpoint(world, passage, map, end).world;
      const support = localMapSupport(map, world.getMapGeometry(map.id), point, {
        clearanceFeet: 5,
      });
      expect(support).not.toBeNull();
      expect(
        world.planLogicalPassage(passage.id, map.id, { ...point, y: support.heightWorld })
          .targetMapId
      ).toBe(passage.ends.find((other) => other.mapId !== map.id).mapId);
    }
  }
  const rooms = services.connections.filter(
    (connection) => connection.ends[0].mapId === connection.ends[1].mapId
  );
  expect(rooms).toHaveLength(6);
  world.setDoorState(rooms[0].id, { open: true });
  const reopened = decodeScene(encodeScene(world.save(), context), context);
  expect(reopened.connections.find((door) => door.id === rooms[0].id).open).toBe(true);
  expect(reopened.connections.find((door) => door.id === rooms[1].id).open).toBe(false);
});

test('city temple corners retain the chapel compact posts instead of the large mossy buttress geometry', () => {
  const profile = HEARTHFOLD_CITY_CIVIC.cityTemple;
  const corners = profile.sourceModules
    .map((module, index) => ({ module, index }))
    .filter(
      ({ module }) =>
        getBiomeSceneryAsset(module.modelKey).source === 'HF_Tmp_Chapel_Corner_Buttress_01'
    );
  expect(corners).toHaveLength(8);
  for (const { module, index } of corners) {
    expect(module.modelKey).toBe(HEARTHFOLD_CHAPEL_KIT.corner);
    const volume = profile.sourceVolumes.find((volume) => volume.name === `extra-${index}`);
    expect(volume).toBeDefined();
    expect(volume.max[0] - volume.min[0]).toBeLessThan(1.3);
    expect(volume.max[2] - volume.min[2]).toBeLessThan(1.3);
    expect(volume.max[1] - volume.min[1]).toBeCloseTo(5, 6);
  }
});

test('the civic batch reopens with its seven shaped floors, offset offices and controlled side-entry temple', () => {
  const { scene: civic, context } = civicFixture();
  expect(civic.maps).toHaveLength(8);
  expect(civic.interiorLayouts.map((layout) => layout.areas.length)).toEqual([2, 2, 2, 1]);
  const areas = civic.interiorLayouts.flatMap((layout) => layout.plan.areas);
  expect(areas.find((area) => area.id === 'guildhall-room-1')).toMatchObject({
    xFeet: 0,
    zFeet: 40,
    widthFeet: 65,
    depthFeet: 25,
  });
  expect(areas.find((area) => area.id === 'courthouse-room-1')).toMatchObject({
    xFeet: 0,
    zFeet: 25,
    widthFeet: 20,
    depthFeet: 30,
  });
  for (const area of areas.filter((area) => area.id.endsWith('-0')))
    expect(validInteriorAreaShape(area)).toBe(true);
  const temple = civic.logicalPassages.find(
    (passage) => passage.id === 'playable-commerce-cityTemple-door'
  );
  expect(temple.ends[1]).toMatchObject({ side: 'east', wallFeet: 50, offsetFeet: 75 });
  const sacristy = civic.connections.find((connection) => connection.name === 'Sacristy');
  expect(sacristy).toBeDefined();
  const world = CampaignWorld.fromScene(civic, context);
  world.setDoorState(temple.id, { open: true });
  for (const end of temple.ends) {
    const map = world.getMap(end.mapId);
    const point = logicalPassageMapEndpoint(world, temple, map, end).world;
    const support = localMapSupport(map, world.getMapGeometry(map.id), point, { clearanceFeet: 5 });
    expect(support).not.toBeNull();
    expect(
      world.planLogicalPassage(temple.id, map.id, { ...point, y: support.heightWorld }).targetMapId
    ).toBe(temple.ends.find((other) => other.mapId !== map.id).mapId);
  }
  world.setDoorState(temple.id, { open: false });
  world.setDoorState(sacristy.id, { open: true });
  const reopened = decodeScene(encodeScene(world.save(), context), context);
  expect(reopened.interiorLayouts).toEqual(civic.interiorLayouts);
  expect(reopened.logicalPassages).toEqual(civic.logicalPassages);
  expect(reopened.connections.find((connection) => connection.id === sacristy.id).open).toBe(true);
});

test('all civic stairs preserve supported travel into their smaller and offset upper rooms', () => {
  const { scene: civic, context } = civicFixture();
  const world = CampaignWorld.fromScene(civic, context);
  const stairs = civic.logicalPassages.filter((passage) => passage.kind === 'stairs');
  expect(stairs).toHaveLength(3);
  for (const passage of stairs) {
    const flight = world.getPlannedStairLayout(passage.id);
    for (const end of passage.ends) {
      const map = world.getMap(end.mapId);
      let entry = logicalPassageMapEndpoint(world, passage, map, end);
      if (map.id === flight.lowerMapId) entry = logicalStairLowerEntry(map, flight, entry.world.y);
      expect(world.planLogicalPassage(passage.id, map.id, entry.world).targetMapId).toBe(
        passage.ends.find((other) => other.mapId !== map.id).mapId
      );
    }
  }
});

test('the town hall retains high clerestory openings without giving its administrative wing double-height walls', () => {
  const { scene: civic, context } = civicFixture();
  const world = CampaignWorld.fromScene(civic, context);
  const layout = civic.interiorLayouts.find((layout) =>
    layout.areas.some((area) => area.areaId === 'townHall-room-0')
  );
  const ground = world.getMap(layout.areas.find((area) => area.areaId === 'townHall-room-0').mapId);
  const walls = world.getExteriorInteriorWalls(ground.id);
  const office = walls.cells.filter((cell) => cell.gridX < 5 && cell.gridZ < 7);
  const hall = walls.cells.filter((cell) => cell.gridX >= 5);
  expect(Math.max(...office.map((cell) => cell.bounds.max.y))).toBeCloseTo(10, 8);
  expect(Math.max(...hall.map((cell) => cell.bounds.max.y))).toBeCloseTo(20, 8);
  const high = civic.logicalPassages.filter(
    (passage) =>
      passage.version === 6 && passage.ends[1].mapId === ground.id && passage.window.sillFeet > 10
  );
  expect(high.length).toBeGreaterThan(0);
  for (const passage of high) {
    const view = mappedWindowView(world, passage, ground.id);
    expect(view.sillFeet).toBeGreaterThan(10);
    expect(view.sillFeet + view.heightFeet).toBeLessThan(20);
  }
  expect(() =>
    createInteriorExteriorWalls(
      ground,
      high.map((passage) => ({
        ...passage.ends[1],
        window: mappedWindowView(world, passage, ground.id),
      })),
      {
        wallHeightFeet: 20,
        wallHeightZones: [{ xFeet: 25, zFeet: 0, widthFeet: 35, depthFeet: 65, heightFeet: 10 }],
      }
    )
  ).toThrow(/zone must contain its window openings/);
  const reopened = decodeScene(encodeScene(civic, context), context);
  expect(reopened.logicalPassages).toEqual(civic.logicalPassages);
});

test('non-grid-aligned window representations retain the authored along-wall position', () => {
  const map = scene.maps.find((map) => map.name.startsWith('City Tailor:'));
  const placement = hearthfoldAuthoredPlacement(
    map,
    'hearthfold-city-interior-window',
    { x: 17.75, y: 3, z: 0 },
    0,
    'path'
  );
  expect((placement.gridX + 0.5 + placement.gridOffsetX) * 5).toBe(17.75);
});

test('half-cell bakehouse windows and native display glazing have real traversable climbing routes', () => {
  const input = fixture();
  input.scene.terrain.geometry = new TerrainEngine(25, 25).geometry.save();
  const craft = prepareHearthfoldCityCraftsLayout(input.scene, input.context);
  const world = CampaignWorld.fromScene(craft, input.context);
  const windows = craft.logicalPassages.filter(
    (passage) =>
      passage.kind === 'window' &&
      passage.building?.structureId === 'playable-commerce-cityBakery' &&
      passage.ends[1].wallFeet % 5 !== 0
  );
  expect(windows).toHaveLength(2);
  for (const passage of windows) {
    const map = world.getMap(passage.ends[1].mapId);
    const view = mappedWindowView(world, passage, map.id);
    const unit = map.grid.tileWorldSize / 5;
    expect(() =>
      world.planLogicalPassage(
        passage.id,
        map.id,
        {
          x: view.approachFeet.x * unit,
          y: 0,
          z: view.approachFeet.z * unit,
        },
        { creatureSize: view.maxCreatureSize }
      )
    ).not.toThrow();
  }
  const display = craft.connections.find(
    (connection) =>
      connection.kind === 'window' &&
      connection.building?.structureId === 'playable-commerce-citySmithy' &&
      connection.building.featureId === 'window-native-2'
  );
  expect(display).toBeDefined();
  for (const end of display.ends) {
    const map = world.getMap(end.mapId),
      unit = map.grid.tileWorldSize / 5;
    expect(() =>
      world.planConnection(
        display.id,
        map.id,
        {
          x: end.positionFeet.x * unit,
          y: 0,
          z: end.positionFeet.z * unit,
        },
        { creatureSize: 'small' }
      )
    ).not.toThrow();
  }
});

test('the approved commerce programmes persist as four distinct sites and six purposeful floors', () => {
  const owner = scene.maps.find(({ id }) => id === scene.view.mapId);
  expect(
    owner.terrain.geometry.structures
      .filter(({ kind }) => kind === 'building')
      .map(({ name }) => name)
  ).toEqual(['City Market Hall', 'City Apothecary', 'City Butcher Shop', 'City Tailor']);
  expect(scene.interiorLayouts.map(({ areas }) => areas.length)).toEqual([1, 2, 1, 2]);
  const ground = scene.maps.find(({ name }) => name.startsWith('City Apothecary: Dispensing'));
  expect(ground.grid.interiorMask.some((row) => row.some((cell) => !cell))).toBe(true);
  expect(scene.logicalPassages.filter(({ version }) => version === 5)).toHaveLength(20);
  const reopened = decodeScene(encodeScene(scene, context), context);
  expect(reopened.logicalPassages).toEqual(scene.logicalPassages);
  expect(reopened.interiorLayouts).toEqual(scene.interiorLayouts);
});

test('fitting rooms have independent doors and the market retains its unobstructed open receiving aisle', () => {
  const fitting = scene.connections.filter(({ name }) => /^Fitting room \d$/.test(name));
  expect(fitting.map(({ name }) => name).sort()).toEqual(['Fitting room 1', 'Fitting room 2']);
  expect(fitting.every(({ open, locked }) => !open && !locked)).toBe(true);
  expect(new Set(fitting.map(({ feature }) => feature.volumeIds[0])).size).toBe(2);
  const market = scene.maps.find(({ name }) => name.startsWith('City Market Hall:'));
  expect(scene.connections.some(({ feature }) => feature.mapId === market.id)).toBe(false);
  const walls = market.terrain.geometry.volumes.filter(({ operation }) => operation === 'add');
  const aisle = { min: { x: 12.5, y: 0.01, z: 6.5 }, max: { x: 22.5, y: 5, z: 9.5 } };
  expect(walls.some(({ bounds }) => boundsIntersectSolid(bounds, aisle, 1e-6))).toBe(false);
});

test.each([
  [
    'apothecary',
    0,
    'hearthfold-commerce-bottle-wall-shelf-tall-01',
    [-0.53016448, 0, -0.09760819],
    [0.53021485, 1.4, 0.12],
  ],
  [
    'apothecary',
    1,
    'hearthfold-commerce-bottle-wall-shelf-tall-01',
    [-0.53016448, 0, -0.09760819],
    [0.53021485, 1.4, 0.12],
  ],
  [
    'cityTailor',
    0,
    'hearthfold-commerce-mirror-wall-arched-01',
    [-0.14436612, 0.00051245, -0.02760938],
    [0.145675, 0.47257003, 0.04700962],
  ],
  [
    'cityTailor',
    1,
    'hearthfold-cottage-bookshelf',
    [-0.30095568, 0, -0.10499999],
    [0.284118, 0.99721378, 0.11750001],
  ],
])(
  '%s floor %i keeps the measured back of %s against its real wall',
  (kind, floor, modelKey, min, max) => {
    const area = scene.interiorLayouts
      .flatMap((layout) => layout.areas)
      .find((area) => area.areaId === `${kind}-room-${floor}`);
    const map = scene.maps.find((map) => map.id === area.mapId);
    const exterior = createInteriorExteriorWalls(map, [], { assetPack: 'hearthfold' });
    const walls = [
      ...map.terrain.geometry.volumes
        .filter((volume) => volume.operation === 'add')
        .map((volume) => volume.bounds),
      ...exterior.cells.map(({ bounds }) => ({
        min: {
          ...bounds.min,
          x: bounds.min.x - exterior.paddingFeet,
          z: bounds.min.z - exterior.paddingFeet,
        },
        max: {
          ...bounds.max,
          x: bounds.max.x - exterior.paddingFeet,
          z: bounds.max.z - exterior.paddingFeet,
        },
      })),
    ];
    const fixtures = hearthfoldCityCommercePlacements(kind, floor, map).filter(
      (p) => p.modelKey === modelKey
    );
    expect(fixtures.length).toBeGreaterThan(0);
    for (const placement of fixtures) {
      const point = new Vector3(
        (placement.gridX + 0.5 + placement.gridOffsetX) * 5,
        (placement.heightOffset * 5) / map.grid.tileWorldSize,
        (placement.gridY + 0.5 + placement.gridOffsetY) * 5
      );
      const bounds = new Box3(new Vector3(...min), new Vector3(...max)).applyMatrix4(
        new Matrix4().compose(
          point,
          new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), placement.angleRadians),
          new Vector3(20 / 3, 20 / 3, 20 / 3)
        )
      );
      const horizontal = Math.abs(Math.sin(placement.angleRadians)) < 1e-5;
      const normal = horizontal ? 'z' : 'x',
        along = horizontal ? 'x' : 'z';
      const inward = horizontal
        ? Math.cos(placement.angleRadians)
        : Math.sin(placement.angleRadians);
      const faces = walls
        .filter(
          (wall) =>
            wall.min.y <= bounds.min.y + 1 &&
            wall.max.y > bounds.min.y + 1 &&
            wall.max[normal] - wall.min[normal] <= 2 &&
            point[along] >= wall.min[along] &&
            point[along] <= wall.max[along]
        )
        .map((wall) => (inward > 0 ? wall.max[normal] : wall.min[normal]))
        .filter(
          (face) => Math.abs(face - point[normal]) < 4 && inward * (point[normal] - face) >= -0.05
        )
        .sort((a, b) => Math.abs(a - point[normal]) - Math.abs(b - point[normal]));
      expect(faces.length).toBeGreaterThan(0);
      const gap =
        Math.sign(inward) * ((inward > 0 ? bounds.min[normal] : bounds.max[normal]) - faces[0]);
      expect(gap).toBeGreaterThanOrEqual(-1e-5);
      expect(gap).toBeLessThanOrEqual(0.02);
    }
  }
);

test('both shared stair flights are supported in both directions and leave the internal partitions clear', () => {
  const world = CampaignWorld.fromScene(scene, context);
  const stairs = scene.logicalPassages.filter(({ kind }) => kind === 'stairs');
  expect(stairs).toHaveLength(2);
  for (const passage of stairs) {
    const flight = world.getPlannedStairLayout(passage.id);
    for (const end of passage.ends) {
      const map = world.getMap(end.mapId);
      let entry = logicalPassageMapEndpoint(world, passage, map, end);
      if (flight.lowerMapId === map.id) entry = logicalStairLowerEntry(map, flight, entry.world.y);
      expect(world.planLogicalPassage(passage.id, map.id, entry.world).targetMapId).toBe(
        passage.ends.find((other) => other.mapId !== map.id).mapId
      );
      const volumes = map.terrain.geometry.volumes;
      const stair = volumes.filter(
        ({ id, operation }) => operation === 'add' && id.includes('-stairs-')
      );
      const walls = volumes.filter(
        ({ id, operation }) =>
          operation === 'add' && (id.includes('-stock-') || id.includes('-compounding-'))
      );
      for (const tread of stair)
        for (const wall of walls)
          expect(boundsIntersectSolid(tread.bounds, wall.bounds, 1e-6)).toBe(false);
    }
  }
});

test.each([
  ['measured stock beside the landing', true, 9.5, false],
  ['measured stock inside the landing', true, 7.5, true],
  ['unmeasured stock in the landing cell', false, 9.5, true],
])('%s uses real bounds while retaining the unmeasured fallback', (_name, measured, x, blocked) => {
  const copy = JSON.parse(JSON.stringify(scene));
  const passage = copy.logicalPassages.find(
    (entry) =>
      entry.kind === 'stairs' &&
      entry.ends.some(({ mapId }) =>
        copy.maps.find(({ id }) => id === mapId).name.startsWith('City Tailor:')
      )
  );
  const upper = copy.maps.find(({ id }) => id === passage.ends[1].mapId);
  const modelKey = 'hearthfold-tailor-cloth-crate';
  const placement = hearthfoldAuthoredPlacement(
    upper,
    modelKey,
    { x, y: 0, z: 3.5 },
    0,
    'structure'
  );
  placement.persistedScale = { x: 1, y: 1, z: 1 };
  upper.terrain.placeables.push(placement);
  upper.terrain.coverBounds = [
    {
      min: { x: x / 5 - 0.1, y: 0, z: 0.5 },
      max: { x: x / 5 + 0.1, y: 0.6, z: 0.9 },
    },
  ];
  if (measured) {
    const bounds = {
      min: { x: -0.1, y: 0, z: -0.2 },
      max: { x: 0.1, y: 0.6, z: 0.2 },
    };
    upper.terrain.sceneryVisibility = {
      version: 2,
      models: [{ modelKey, bounds, sightBounds: bounds, supportMinY: 0 }],
      sightOwners: [],
    };
  }
  const world = CampaignWorld.fromScene(copy, context);
  const endpoint = logicalPassageMapEndpoint(
    world,
    passage,
    world.getMap(upper.id),
    passage.ends[1]
  );
  const travel = () => world.planLogicalPassage(passage.id, upper.id, endpoint.world);
  if (blocked) expect(travel).toThrow(ConnectionUnavailableError);
  else expect(travel).not.toThrow();
});

test('every proposed floor has registered native furnishings and the existing residents remain separate templates', () => {
  for (const [kind, profile] of Object.entries(HEARTHFOLD_CITY_COMMERCE)) {
    for (let floor = 0; floor < profile.storeys; floor++) {
      const area = scene.interiorLayouts
        .flatMap(({ areas }) => areas)
        .find(({ areaId }) => areaId === `${kind}-room-${floor}`);
      const map = scene.maps.find(({ id }) => id === area.mapId);
      const placements = hearthfoldCityCommercePlacements(kind, floor, map);
      const native = placements.filter(({ type }) => type === 'structure');
      expect(native.length).toBeGreaterThan(8);
      expect(placements.every(({ modelKey }) => getBiomeSceneryAsset(modelKey))).toBe(true);
      expect(
        placements.every(
          ({ gridX, gridY }) =>
            gridX >= 0 && gridX < map.grid.cols && gridY >= 0 && gridY < map.grid.rows
        )
      ).toBe(true);
    }
  }
  expect(() => hearthfoldCityCommercePlacements('apartments', 0, {})).toThrow('approved floor');
});
