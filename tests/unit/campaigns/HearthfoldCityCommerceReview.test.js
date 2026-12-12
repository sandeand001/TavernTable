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
import { playerDoorState } from '../../../src/campaigns/ServerGameplay.js';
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
