import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { TerrainEngine } from '../../../src/terrain/TerrainEngine.js';

import { createStructure, structureVolumes } from '../../../src/terrain/ConstructionBlueprints.js';

import { volumeCell } from '../../../src/terrain/TerrainVolumeShape.js';

import {
  boundsIntersectSolid,
  pointInsideSolid,
  clipCell,
} from '../../../src/terrain/ConvexGeometry.js';

import { buildSurfaceRange, getSurfaceRoute } from '../../../src/terrain/SurfaceNavigation.js';

import { navigationGeometry } from '../../../src/entities/creatures/movement/surfaceGeometry.js';

import {
  captureBuildingContext,
  reconcileBuildingScene,
} from '../../../src/campaigns/BuildingAssembly.js';

import CampaignWorld from '../../../src/campaigns/CampaignWorld.js';

import { encodeScene, decodeScene } from '../../../src/campaigns/CampaignScene.js';

import {
  buildingExteriorDoors,
  buildingLevels,
  buildingWallApertures,
} from '../../../src/terrain/BuildingModel.js';

import { mapFeetToCampaign } from '../../../src/campaigns/CampaignCoordinates.js';

import { ConnectionUnavailableError } from '../../../src/campaigns/CampaignConnectionGeometry.js';

import {
  getConnectionTravelOption,
  getConnectionTraversalActions,
} from '../../../src/campaigns/CampaignTravel.js';

import { visiblePlayerMapIds } from '../../../src/campaigns/CreatureVisibility.js';

import { playerRenderAssets } from '../../../src/campaigns/PlayerPresentation.js';

import { validatePlayerAssets } from '../../../src/campaigns/PlayerPublicProtocol.js';

import { doorLeafCells } from '../../../src/campaigns/CampaignDoors.js';

import {
  addBlankLocationMap,
  ensureCampaignLocations,
} from '../../../src/campaigns/CampaignLocations.js';

import {
  logicalPassageEndpoint,
  logicalStairLowerEntry,
} from '../../../src/campaigns/CampaignLogicalPassageTravel.js';

import { logicalPassageSight } from '../../../src/campaigns/LogicalPassageSight.js';

import { validateConstructionEdit } from '../../../src/campaigns/CampaignConstruction.js';

import { removePlannedInterior } from '../../../src/campaigns/CampaignBiomePlan.js';

import { prepareDungeonInteriorEdit } from '../../../src/campaigns/InteriorDungeonEditing.js';

import { CONSTRUCTION_MATERIALS } from '../../../src/config/biome/ConstructionPalettes.js';

import {
  getBuildingFloorAppearance,
  getMapTerrainAppearance,
} from '../../../src/scene/terrain/TerrainMaterialFactory.js';

import PublicPlayerLocation from '../../../src/campaigns/PublicPlayerLocation.js';

import {
  createHearthfoldCarpenter,
  createHearthfoldBarn,
  createHearthfoldChapel,
  createHearthfoldCottage,
  createHearthfoldInn,
  createHearthfoldMerchantResidence,
  createHearthfoldSmithy,
  createHearthfoldTavern,
  createHearthfoldTownhouse,
  createHearthfoldWeaver,
  hearthfoldBuildingModules,
  hearthfoldBuildingWindowModules,
  hearthfoldOpenBuildingWindowFeatures,
} from '../../../src/terrain/generation/HearthfoldCottage.js';

import {
  HEARTHFOLD_CHAPEL_KIT,
  HEARTHFOLD_CHAPEL_VERSION,
  HEARTHFOLD_COTTAGE_KIT,
  HEARTHFOLD_DECOR_KIT,
  HEARTHFOLD_HERBALIST_KIT,
  HEARTHFOLD_INN_KIT,
  HEARTHFOLD_LOG_HOME_KIT,
  HEARTHFOLD_SMITHY_KIT,
  HEARTHFOLD_SMITHY_VERSION,
  HEARTHFOLD_TOWNHOUSE_KIT,
  HEARTHFOLD_TAVERN_KIT,
  HEARTHFOLD_VILLAGE_SHOP_KIT,
} from '../../../src/config/assets/HearthfoldAssets.js';

import {
  prepareHearthfoldCottagePilot,
  prepareHearthfoldPlayableCottage,
  prepareHearthfoldPlayableBakery,
  prepareHearthfoldPlayableCooper,
  prepareHearthfoldPlayableHealer,
  prepareHearthfoldPlayableHerbalist,
  prepareHearthfoldPlayableTailor,
  prepareHearthfoldAllBuildingsOverview,
  prepareHearthfoldPlayableChapel,
  prepareHearthfoldPlayableChapelLayout,
  prepareHearthfoldPlayableInn,
  prepareHearthfoldPlayableInnLayout,
  prepareHearthfoldPlayableLogHome,
  prepareHearthfoldPlayableMerchant,
  prepareHearthfoldPlayableShop,
  prepareHearthfoldPlayableTavern,
  prepareHearthfoldPlayableTavernLayout,
  prepareHearthfoldPlayableTownhouse,
  prepareHearthfoldPlayableWeaver,
} from '../../../src/campaigns/HearthfoldCottagePilot.js';

import {
  hearthfoldBuildingFurniture,
  hearthfoldPlayableTavernPlacements,
} from '../../../src/terrain/generation/HearthfoldCottage.js';

import * as three from 'three';

import { fixture } from '../../helpers/buildingDesignFixtures.js';
import { prepareHearthfoldVillageHomesLayout } from '../../../src/campaigns/HearthfoldVillageHomesReview.js';

test('circular interior floor cuts are disjoint instead of repeatedly subtracting the same corners', () => {
  const { scene, context } = fixture();
  scene.terrain.geometry = new TerrainEngine(25, 25).geometry.save();
  const review = prepareHearthfoldVillageHomesLayout(scene, context);
  const map = review.maps.find((m) => m.name === 'Windmill: Grain feed and access');
  const cells = map.terrain.geometry.volumes
    .filter((v) => v.id.includes(':shape:exterior:'))
    .map((volume) => volumeCell(volume));
  let overlap = false;
  for (let i = 0; i < cells.length && !overlap; i++)
    for (let j = i + 1; j < cells.length; j++) {
      let cut = cells[i];
      for (const plane of cells[j].planes) {
        cut = clipCell(cut, plane);
        if (!cut) break;
      }
      if (
        cut &&
        cut.bounds.max.x - cut.bounds.min.x > 1e-4 &&
        cut.bounds.max.z - cut.bounds.min.z > 1e-4
      )
        overlap = true;
    }
  expect(overlap).toBe(false);
});

test('new village homes and mills keep supported floor connections and survive reopening without replacing the input', () => {
  const { scene, context } = fixture();
  scene.terrain.geometry = new TerrainEngine(25, 25).geometry.save();
  const original = JSON.parse(JSON.stringify(scene));
  const review = prepareHearthfoldVillageHomesLayout(scene, context);
  expect(scene).toEqual(original);
  const world = CampaignWorld.fromScene(review, context);
  const stairs = review.logicalPassages.filter(({ kind }) => kind === 'stairs');
  expect(stairs).toHaveLength(4);
  for (const passage of stairs) {
    const flight = world.getPlannedStairLayout(passage.id);
    const lower = world.getMap(flight.lowerMapId);
    const upper = world.getMap(passage.ends.find(({ mapId }) => mapId !== lower.id).mapId);
    const start = logicalStairLowerEntry(lower, flight, 0).world;
    const plan = world.planLogicalPassage(passage.id, lower.id, start);
    expect(plan.costFeet).toBeGreaterThan(10);
    expect(plan.targetMapId).toBe(upper.id);
    const upperEnd = passage.ends.find(({ mapId }) => mapId === upper.id);
    const higher = logicalPassageEndpoint(upper, upperEnd).world;
    expect(world.planLogicalPassage(passage.id, upper.id, higher).targetMapId).toBe(lower.id);
  }
  const doors = review.logicalPassages.filter(({ version }) => version === 5);
  expect(doors).toHaveLength(7);
  for (const passage of doors) {
    world.setDoorState(passage.id, { open: true });
    for (const end of passage.ends) {
      const map = world.getMap(end.mapId);
      const endpoint = logicalPassageEndpoint(map, end).world;
      const campaignPoint = world.toCampaignPosition(map.id, endpoint);
      const support = world.findSupportBelow(
        { ...campaignPoint, y: campaignPoint.y + 1e-5 },
        { mapId: map.id }
      );
      expect(support).toBeTruthy();
      const start = {
        ...endpoint,
        y: ((support.positionFeet.y - map.originFeet.y) * map.grid.tileWorldSize) / 5,
      };
      const target = passage.ends.find(({ mapId }) => mapId !== map.id);
      let plan;
      try {
        plan = world.planLogicalPassage(passage.id, map.id, start);
      } catch (error) {
        error.message = `${passage.id} from ${map.name}: ${error.message}`;
        throw error;
      }
      expect(plan.targetMapId).toBe(target.mapId);
    }
  }
  const missingEntrance = JSON.parse(JSON.stringify(review));
  missingEntrance.logicalPassages = missingEntrance.logicalPassages.filter(
    ({ building }) => building?.entryId !== 'side'
  );
  expect(() => decodeScene(encodeScene(missingEntrance, context), context)).toThrow(
    /separate building doorway/
  );
  const misboundEntrance = JSON.parse(JSON.stringify(review));
  misboundEntrance.logicalPassages.find(
    ({ building }) => building?.entryId === 'side'
  ).building.entryId = 'rear';
  expect(() => encodeScene(misboundEntrance, context)).toThrow();
  world.setDoorState(doors.find(({ building }) => building.entryId === 'loading').id, {
    open: false,
  });
  const savedDoors = decodeScene(
    encodeScene(world.save(), context),
    context
  ).logicalPassages.filter(({ version }) => version === 5);
  expect(savedDoors.filter(({ open }) => open)).toHaveLength(6);
  expect(savedDoors.find(({ building }) => building.entryId === 'loading').open).toBe(false);
  const overlappingWindows = JSON.parse(JSON.stringify(review));
  const windows = overlappingWindows.logicalPassages.filter(
    (passage) =>
      passage.version === 6 &&
      passage.building.structureId === 'playable-familyCottage' &&
      passage.building.floor === 0 &&
      passage.ends[1].side === 'south'
  );
  windows[1].ends[1].offsetFeet = windows[0].ends[1].offsetFeet;
  windows[1].window.interior.x = windows[0].window.interior.x;
  expect(() => encodeScene(overlappingWindows, context)).toThrow();
  const roofWindow = review.logicalPassages.find(
    (passage) =>
      passage.version === 6 &&
      passage.building.structureId === 'playable-familyCottage' &&
      passage.building.floor === 1 &&
      passage.ends[1].side === 'west'
  );
  const room = world.getMap(roofWindow.ends[1].mapId);
  const outward = world.planLogicalPassage(
    roofWindow.id,
    room.id,
    logicalPassageEndpoint(room, roofWindow.ends[1]).world,
    { creatureSize: 'small' }
  );
  expect(outward.targetMapId).toBe(roofWindow.ends[0].mapId);
  expect(['ledge', 'grip']).toContain(outward.targetPose.kind);
  const { mapId: loftId } = review.interiorLayouts
    .flatMap(({ areas }) => areas)
    .find(({ areaId }) => areaId === 'watermill-room-1');
  const loftAssets = playerRenderAssets(world, loftId);
  expect(validatePlayerAssets(loftAssets)).toBe(loftAssets);
  const truncatedLoft = JSON.parse(JSON.stringify(loftAssets));
  truncatedLoft.maps.find(({ id }) => id === loftId).terrain.exteriorWallHeightFeet = Math.floor(
    Math.max(
      ...truncatedLoft.logicalPassages
        .filter(({ kind }) => kind === 'window')
        .map(({ window }) => window.sillFeet + window.heightFeet)
    )
  );
  expect(() => validatePlayerAssets(truncatedLoft)).toThrow();
  const publicLoft = new PublicPlayerLocation(loftAssets);
  expect(
    Math.max(...publicLoft.getExteriorInteriorWalls(loftId).cells.map(({ bounds }) => bounds.max.y))
  ).toBe(
    Math.max(...world.getExteriorInteriorWalls(loftId).cells.map(({ bounds }) => bounds.max.y))
  );
  const overlappingPublicWindows = JSON.parse(JSON.stringify(loftAssets));
  const south = overlappingPublicWindows.logicalPassages.filter(
    ({ side, kind }) => kind === 'window' && side === 'south'
  );
  south[1].window.sillFeet = south[0].window.sillFeet + 0.5;
  expect(() => validatePlayerAssets(overlappingPublicWindows)).toThrow(/overlap/);
  const ownerId = review.view.mapId;
  const exteriorAssets = playerRenderAssets(world, ownerId);
  expect(validatePlayerAssets(exteriorAssets)).toBe(exteriorAssets);
  const publicExterior = new PublicPlayerLocation(exteriorAssets);
  const loading = publicExterior
    .getLogicalPassages(ownerId)
    .find(({ id }) => id === doors.find(({ building }) => building.entryId === 'loading').id);
  const longhouse = world
    .getMap(ownerId)
    .terrain.geometry.structures.find(({ id }) => id === 'playable-longhouse');
  expect(loading.door.widthFeet).toBe(
    buildingExteriorDoors(longhouse).find(({ id }) => id === 'loading').widthFeet
  );
  const loadingPassage = doors.find(({ building }) => building.entryId === 'loading');
  const insideId = loadingPassage.ends[1].mapId;
  const insideAssets = playerRenderAssets(world, insideId);
  const insideDoor = insideAssets.logicalPassages.find((p) => p.id === loadingPassage.id);
  expect(insideDoor.door?.widthFeet).toBe(loading.door.widthFeet);
  expect(insideDoor.door?.heightFeet).toBe(loading.door.heightFeet);
  const millWindow = review.logicalPassages.find(
    (p) => p.id === 'playable-windmill:window:0:north:0'
  );
  const millInside = world.getMap(millWindow.ends[1].mapId);
  expect(
    world
      .getMapGeometry(millInside.id)
      .getSolidSpansAt(17.5, 0.5)
      .some((span) => span.bottom <= 0 && span.top >= millWindow.window.sillFeet)
  ).toBe(true);
  expect(
    world.planLogicalPassage(
      millWindow.id,
      millInside.id,
      { x: 3.5, y: 0, z: 0.5 },
      { creatureSize: millWindow.window.maxCreatureSize }
    ).targetMapId
  ).toBe(ownerId);
  expect(decodeScene(encodeScene(review, context), context)).toEqual(review);
});

test('a thirty-foot building owns three physically aligned connected floor grids at zero, ten and twenty feet', () => {
  const { scene, context } = fixture();
  const assembled = reconcileBuildingScene(scene, context);
  const floors = assembled.maps.filter((map) => map.building);
  expect(floors).toHaveLength(3);
  expect(floors.map((map) => map.originFeet.y)).toEqual([0, 10, 20]);
  const world = CampaignWorld.fromScene(assembled, context);
  expect(world.findSupportBelow({ x: 70, y: 15, z: 67.5 }).positionFeet.y).toBe(10);
  expect(world.findSupportBelow({ x: 70, y: 25, z: 67.5 }).positionFeet.y).toBe(20);
  const stairs = world.getConnections().filter((connection) => connection.kind === 'stairs');
  expect(stairs).toHaveLength(2);
  for (const connection of stairs) {
    const end = connection.ends[0];
    const map = world.getMap(end.mapId);
    const p = end.positionFeet;
    const plan = world.planConnection(connection.id, end.mapId, {
      x: (p.x * map.grid.tileWorldSize) / 5,
      y: (p.y * map.grid.tileWorldSize) / 5,
      z: (p.z * map.grid.tileWorldSize) / 5,
    });
    expect(plan.costFeet).toBeGreaterThan(10);
    expect(plan.targetMapId).toBe(connection.ends[1].mapId);
  }
  const windows = world.getConnections().filter((connection) => connection.kind === 'window');
  expect(windows.length).toBeGreaterThanOrEqual(9);
  expect(new Set(windows.map((connection) => connection.ends[1].mapId)).size).toBe(3);
  expect(decodeScene(encodeScene(assembled, context), context)).toEqual(assembled);
});

test('a separate-interior inn keeps its exterior without creating footprint-matched floors', () => {
  const { scene, context } = fixture();
  scene.terrain.geometry = new TerrainEngine(25, 25).geometry.save();
  const assembled = prepareHearthfoldPlayableInnLayout(scene, context);
  expect(assembled.maps.some((map) => map.building?.structureId === 'playable-inn')).toBe(false);
  expect(assembled.maps[0].terrain.geometry.structures[0].building.interiorMode).toBe('separate');
  expect(
    assembled.connections.filter(({ ends }) => ends.some(({ mapId }) => mapId === 'map-main'))
  ).toEqual([]);
  const unlinked = JSON.parse(JSON.stringify(assembled));
  unlinked.logicalPassages = unlinked.logicalPassages.filter(({ version }) => version !== 5);
  expect(() => CampaignWorld.fromScene(unlinked, context)).toThrow(/separate building doorway/i);
  expect(decodeScene(encodeScene(assembled, context), context)).toEqual(assembled);
});

test('a separate cottage window connects the interior and exterior in both directions', async () => {
  const { scene, context } = fixture();
  scene.terrain.geometry = new TerrainEngine(25, 25).geometry.save();
  const model = new three.Group();
  model.scale.setScalar(0.1);
  model.add(new three.Mesh(new three.BoxGeometry(1, 1, 1), new three.MeshBasicMaterial()));
  const gameManager = {
    modelAssetCache: { getModel: async () => model.clone(true) },
    spatial: { tileWorldSize: 1, elevationUnit: 0.3, gridToWorld: (x, z) => ({ x, y: 0, z }) },
    threeSceneManager: { three },
  };
  const prepared = await prepareHearthfoldPlayableCottage(scene, context, gameManager, {
    levelEntrances: true,
    accessibleWindows: true,
  });
  const world = CampaignWorld.fromScene(prepared, context);
  const windows = world.getLogicalPassages('map-main').filter(({ kind }) => kind === 'window');
  const exterior = world.getMap('map-main');
  const spec = exterior.terrain.geometry.structures[0];
  expect(windows).toHaveLength(
    hearthfoldBuildingModules(spec).filter(
      ({ modelKey }) => modelKey === HEARTHFOLD_COTTAGE_KIT.windowWall
    ).length
  );
  expect(windows.length).toBeGreaterThan(0);
  for (const window of windows) {
    const inside = window.ends.find(({ mapId }) => mapId !== 'map-main');
    const map = world.getMap(inside.mapId);
    const horizontal = ['north', 'south'].includes(inside.side);
    const along = horizontal ? 'x' : 'z';
    const normal = horizontal ? 'z' : 'x';
    const panes = map.terrain.placeables
      .filter(({ modelKey }) => modelKey === HEARTHFOLD_TAVERN_KIT.interiorWindow)
      .map((pane) => ({
        x: 5 * (pane.gridX + 0.5 + pane.gridOffsetX),
        z: 5 * (pane.gridY + 0.5 + pane.gridOffsetY),
      }));
    expect(panes.filter((pane) => Math.abs(pane[normal] - inside.wallFeet) < 2)).toContainEqual(
      expect.objectContaining({ [along]: expect.closeTo(window.window.interior[along], 2) })
    );
    const entry = logicalPassageEndpoint(map, inside);
    expect(() =>
      world.planLogicalPassage(window.id, inside.mapId, entry.world, {
        creatureSize: 'large',
      })
    ).toThrow(/too small/i);
    const outward = world.planLogicalPassage(window.id, inside.mapId, entry.world, {
      creatureSize: 'medium',
    });
    expect(outward.targetMapId).toBe('map-main');
    const inward = world.planLogicalPassage(window.id, 'map-main', outward.targetWorld, {
      creatureSize: 'medium',
    });
    expect(inward.targetMapId).toBe(inside.mapId);
    const publicWorld = new PublicPlayerLocation(playerRenderAssets(world, 'map-main'));
    const actor = {
      id: 'window-visitor',
      mapId: 'map-main',
      world: outward.targetWorld,
      creatureSize: 'medium',
      movementSettings: { mode: 'walk', type: 'default' },
      conditions: [],
    };
    const gm = {
      campaignWorld: publicWorld,
      campaignMapId: 'map-main',
      placedTokens: [actor],
      characterServices: { combat: {}, library: {} },
      terrainEngine: {
        geometry: publicWorld.getMapGeometry('map-main'),
        getHeightAt: (x, z) => exterior.terrain.heights[z][x],
      },
      spatial: { elevationUnit: exterior.terrain.worldElevationUnit },
      token3DAdapter: { isMovementInProgress: () => false, isWallAttached: () => false },
      playerInput: {
        commands: { pending: false, availability: () => ({ allowed: true }) },
        movementBudget: () => ({ remainingFeet: 30 }),
      },
    };
    expect(getConnectionTravelOption(gm, actor, window.id)).toMatchObject({
      allowed: true,
      costFeet: inward.costFeet,
      actionLabel: inward.actionLabel,
    });
    actor.conditions = ['prone'];
    expect(getConnectionTravelOption(gm, actor, window.id)).toMatchObject({
      allowed: false,
      reason: expect.stringMatching(/stand up/i),
    });
    for (const mapId of ['map-main', inside.mapId]) {
      const assets = playerRenderAssets(world, mapId);
      expect(validatePlayerAssets(assets)).toBe(assets);
      const visible = assets.logicalPassages.find(({ id }) => id === window.id);
      expect(visible).toMatchObject({ mapId, kind: 'window' });
      expect(visible.ends).toBeUndefined();
    }
    expect(
      visiblePlayerMapIds(world, { mapId: 'map-main', world: outward.targetWorld }).has(
        inside.mapId
      )
    ).toBe(false);
  }
  expect(decodeScene(encodeScene(prepared, context), context)).toEqual(prepared);
  for (const corrupt of [
    ({ passage }) => {
      passage.window.quarterTurns = 1;
    },
    ({ passage }) => {
      passage.window.interior.x += 5;
    },
    ({ passage }) => {
      passage.window.facade.z += 5;
    },
    ({ passage }) => {
      passage.window.exterior.x += 10;
    },
    ({ passage }) => {
      passage.window.maxCreatureSize = 'colossal';
    },
    ({ passage }) => {
      passage.building.nicheId = passage.building.apertureId;
    },
    ({ aperture }) => {
      aperture.bounds.min.y += 1;
    },
    ({ niche }) => {
      niche.bounds.min.x += 1;
      niche.bounds.max.x += 1;
    },
    ({ passage, aperture, niche }) => {
      passage.window.exterior.x += 1;
      passage.window.facade.x += 1;
      for (const volume of [aperture, niche]) {
        volume.bounds.min.x += 1;
        volume.bounds.max.x += 1;
      }
    },
  ]) {
    const invalid = JSON.parse(JSON.stringify(prepared));
    const passage = invalid.logicalPassages.find(({ id }) => id === windows[0].id);
    const volumes = invalid.maps.find(({ id }) => id === 'map-main').terrain.geometry.volumes;
    corrupt({
      passage,
      aperture: volumes.find(({ id }) => id === passage.building.apertureId),
      niche: volumes.find(({ id }) => id === passage.building.nicheId),
    });
    expect(() => CampaignWorld.fromScene(invalid, context)).toThrow(
      /invalid logical map passages/i
    );
  }
});

test('a separate upper window preserves the exterior height and a climbable hold', async () => {
  const { scene, context } = fixture();
  scene.terrain.geometry = new TerrainEngine(25, 25).geometry.save();
  const model = new three.Group();
  model.scale.setScalar(0.1);
  model.add(new three.Mesh(new three.BoxGeometry(1, 1, 1), new three.MeshBasicMaterial()));
  const gameManager = {
    modelAssetCache: { getModel: async () => model.clone(true) },
    spatial: { tileWorldSize: 1, elevationUnit: 0.3, gridToWorld: (x, z) => ({ x, y: 0, z }) },
    threeSceneManager: { three },
  };
  const prepared = await prepareHearthfoldPlayableTownhouse(scene, context, gameManager, {
    levelEntrances: true,
    accessibleWindows: true,
  });
  const world = CampaignWorld.fromScene(prepared, context);
  const window = world
    .getLogicalPassages('map-main')
    .find((passage) => passage.kind === 'window' && passage.building.floor === 1);
  expect(window).toBeDefined();
  const inside = window.ends[1];
  const entry = logicalPassageEndpoint(world.getMap(inside.mapId), inside);
  const outward = world.planLogicalPassage(window.id, inside.mapId, entry.world, {
    creatureSize: 'medium',
  });
  expect(outward.targetMapId).toBe('map-main');
  expect(outward.targetPose.kind).toBe('ledge');
  expect(outward.targetWorld.y * 5).toBeCloseTo(7.5);
  expect(
    world.isOpeningHoldValid('map-main', outward.targetWorld, window.id, {
      creatureSize: 'medium',
    })
  ).toBe(true);
  const drop = world.planLogicalPassage(window.id, 'map-main', outward.targetWorld, {
    creatureSize: 'medium',
    openingHold: window.id,
    action: 'drop',
  });
  expect(drop.fall.distanceFeet).toBeCloseTo(7.5);
  const inward = world.planLogicalPassage(window.id, 'map-main', outward.targetWorld, {
    creatureSize: 'medium',
    openingHold: window.id,
  });
  expect(inward.targetMapId).toBe(inside.mapId);
  expect(inward.targetPose.kind).toBe('ground');
  const exteriorEntry = Object.fromEntries(
    Object.entries(window.window.exterior).map(([axis, value]) => [axis, value / 5])
  );
  const partial = world.planLogicalPassage(window.id, 'map-main', exteriorEntry, {
    creatureSize: 'medium',
    allowanceFeet: 5,
  });
  expect(partial.targetMapId).toBe('map-main');
  expect(['ledge', 'grip']).toContain(partial.targetPose.kind);
  expect(partial.costFeet).toBe(5);
  const assets = playerRenderAssets(world, 'map-main');
  const publicWorld = new PublicPlayerLocation(assets);
  const exterior = world.getMap('map-main');
  expect(
    publicWorld.isOpeningHoldValid('map-main', outward.targetWorld, window.id, {
      creatureSize: 'medium',
    })
  ).toBe(true);
  expect(publicWorld.getOpeningConnection('map-main', window.id).ends).toEqual([
    expect.objectContaining({ mapId: 'map-main' }),
    expect.objectContaining({ mapId: 'map-main' }),
  ]);
  const actor = {
    id: 'window-visitor',
    mapId: 'map-main',
    world: exteriorEntry,
    creatureSize: 'medium',
    movementSettings: { mode: 'walk', type: 'default' },
    conditions: [],
  };
  for (const remainingFeet of [5, 30, 35]) {
    const gm = {
      campaignWorld: publicWorld,
      campaignMapId: 'map-main',
      placedTokens: [actor],
      characterServices: { combat: {}, library: {} },
      terrainEngine: {
        geometry: publicWorld.getMapGeometry('map-main'),
        getHeightAt: (x, z) => exterior.terrain.heights[z][x],
      },
      spatial: { elevationUnit: exterior.terrain.worldElevationUnit },
      token3DAdapter: { isMovementInProgress: () => false, isWallAttached: () => false },
      playerInput: {
        commands: { pending: false, availability: () => ({ allowed: true }) },
        movementBudget: () => ({ remainingFeet }),
      },
    };
    const option = getConnectionTravelOption(gm, actor, window.id);
    const actual = world.planLogicalPassage(window.id, 'map-main', exteriorEntry, {
      creatureSize: 'medium',
      allowanceFeet: remainingFeet,
    });
    expect(option).toMatchObject({
      allowed: true,
      costFeet: actual.costFeet,
      actionLabel: actual.actionLabel,
    });
  }
  actor.world = outward.targetWorld;
  actor.openingHold = { openingId: window.id };
  const heldGm = {
    campaignWorld: publicWorld,
    campaignMapId: 'map-main',
    placedTokens: [actor],
    characterServices: { combat: {}, library: {} },
    terrainEngine: {
      geometry: publicWorld.getMapGeometry('map-main'),
      getHeightAt: (x, z) => exterior.terrain.heights[z][x],
    },
    spatial: { elevationUnit: exterior.terrain.worldElevationUnit },
    token3DAdapter: { isMovementInProgress: () => false, isWallAttached: () => true },
    playerInput: {
      commands: { pending: false, availability: () => ({ allowed: true }) },
      movementBudget: () => ({ remainingFeet: 5 }),
    },
  };
  expect(getConnectionTravelOption(heldGm, actor, window.id)).toMatchObject({
    allowed: true,
    costFeet: inward.costFeet,
    actionLabel: inward.actionLabel,
  });
  heldGm.playerInput.movementBudget = () => ({ remainingFeet: 30 });
  const descent = world.planLogicalPassage(window.id, 'map-main', outward.targetWorld, {
    creatureSize: 'medium',
    openingHold: window.id,
    action: 'down',
    allowanceFeet: 30,
  });
  expect(getConnectionTraversalActions(heldGm, actor, window.id)).toContainEqual(
    expect.objectContaining({
      action: 'down',
      allowed: true,
      costFeet: descent.costFeet,
      actionLabel: 'Climb down',
    })
  );
  expect(getConnectionTraversalActions(heldGm, actor, window.id)).toContainEqual(
    expect.objectContaining({
      action: 'drop',
      allowed: true,
      costFeet: 0,
      fallDistanceFeet: drop.fall.distanceFeet,
    })
  );
  delete actor.openingHold;
  heldGm.token3DAdapter.isWallAttached = () => false;
  const visible = assets.logicalPassages.find(({ id }) => id === window.id);
  const normal = ['north', 'south'].includes(visible.side) ? 'z' : 'x';
  const along = normal === 'x' ? 'z' : 'x';
  const sign = Math.sign(visible.window.approachFeet[normal] - visible.window.faceFeet);
  let compared = 0;
  for (const offset of [-1, 0, 1]) {
    const position = {
      ...exteriorEntry,
      [normal]: (visible.window.faceFeet + sign * 0.5) / 5,
      [along]: (visible.window.approachFeet[along] + offset) / 5,
    };
    for (const remainingFeet of [5, 10, 20, 30, 40]) {
      let actual;
      try {
        actual = world.planLogicalPassage(window.id, 'map-main', position, {
          creatureSize: 'medium',
          allowanceFeet: remainingFeet,
        });
      } catch (error) {
        if (!(error instanceof ConnectionUnavailableError)) throw error;
        continue;
      }
      actor.world = position;
      heldGm.playerInput.movementBudget = () => ({ remainingFeet });
      expect(getConnectionTravelOption(heldGm, actor, window.id)).toMatchObject({
        allowed: true,
        costFeet: actual.costFeet,
        actionLabel: actual.actionLabel,
      });
      compared++;
    }
  }
  expect(compared).toBeGreaterThanOrEqual(5);
  let heldComparisons = 0;
  heldGm.token3DAdapter.isWallAttached = () => true;
  for (const initialAllowance of [5, 10, 15, 20, 25]) {
    const progress = world.planLogicalPassage(window.id, 'map-main', exteriorEntry, {
      creatureSize: 'medium',
      allowanceFeet: initialAllowance,
    });
    if (!['ledge', 'grip'].includes(progress.targetPose.kind)) continue;
    actor.world = progress.targetWorld;
    actor.openingHold = progress.targetPose.kind === 'ledge' ? { openingId: window.id } : undefined;
    actor.surfaceHold = progress.targetPose.kind === 'grip' ? progress.targetPose.grip : undefined;
    for (const remainingFeet of [5, 10, 20, 30]) {
      let actual;
      try {
        actual = world.planLogicalPassage(window.id, 'map-main', actor.world, {
          creatureSize: 'medium',
          ...(actor.openingHold ? { openingHold: window.id } : {}),
          ...(actor.surfaceHold ? { surfaceGrip: actor.surfaceHold } : {}),
          allowanceFeet: remainingFeet,
        });
      } catch (error) {
        if (!(error instanceof ConnectionUnavailableError)) throw error;
        continue;
      }
      heldGm.playerInput.movementBudget = () => ({ remainingFeet });
      expect(getConnectionTravelOption(heldGm, actor, window.id)).toMatchObject({
        allowed: true,
        costFeet: actual.costFeet,
        actionLabel: actual.actionLabel,
      });
      heldComparisons++;
    }
  }
  expect(heldComparisons).toBeGreaterThanOrEqual(5);
  expect(decodeScene(encodeScene(prepared, context), context)).toEqual(
    JSON.parse(JSON.stringify(prepared))
  );
});

test.each([
  ['log home', prepareHearthfoldPlayableLogHome],
  ['village shop', prepareHearthfoldPlayableShop],
  ['cooper', prepareHearthfoldPlayableCooper],
  ['herbalist', prepareHearthfoldPlayableHerbalist],
  ['tailor', prepareHearthfoldPlayableTailor],
  ['healer', prepareHearthfoldPlayableHealer],
  ['bakery', prepareHearthfoldPlayableBakery],
  ['L-shaped tavern', prepareHearthfoldPlayableTavern],
  ['chapel stained glass', prepareHearthfoldPlayableChapel],
])(
  'each %s window connects both sides of its expanded interior',
  async (name, prepare) => {
    const { scene, context } = fixture();
    scene.terrain.geometry = new TerrainEngine(25, 25).geometry.save();
    const model = new three.Group();
    model.scale.setScalar(0.1);
    model.add(new three.Mesh(new three.BoxGeometry(1, 1, 1), new three.MeshBasicMaterial()));
    const tall = new three.Group();
    tall.scale.setScalar(0.5);
    tall.add(
      new three.Mesh(
        new three.BoxGeometry(2, 12, 2).translate(0, 6, 0),
        new three.MeshBasicMaterial()
      )
    );
    const gameManager = {
      modelAssetCache: {
        getModel: async (key) =>
          (key === HEARTHFOLD_CHAPEL_KIT.gableSource ? tall : model).clone(true),
      },
      spatial: { tileWorldSize: 1, elevationUnit: 0.3, gridToWorld: (x, z) => ({ x, y: 0, z }) },
      threeSceneManager: { three },
    };
    const prepared = await prepare(scene, context, gameManager, {
      levelEntrances: true,
      accessibleWindows: true,
    });
    const world = CampaignWorld.fromScene(prepared, context);
    const spec = world.getMap('map-main').terrain.geometry.structures[0];
    const windows = world.getLogicalPassages('map-main').filter(({ kind }) => kind === 'window');
    expect(windows).toHaveLength(
      hearthfoldBuildingWindowModules(spec).length + (name === 'chapel stained glass' ? 4 : 0)
    );
    expect(windows.length).toBeGreaterThan(0);
    for (const window of windows) {
      const inside = window.ends[1];
      const map = world.getMap(inside.mapId);
      const entry = logicalPassageEndpoint(map, inside);
      const creatureSize = window.window.maxCreatureSize || 'medium';
      if (creatureSize === 'small') {
        expect(() =>
          world.planLogicalPassage(window.id, inside.mapId, entry.world, {
            creatureSize: 'medium',
          })
        ).toThrow(/too small/i);
        expect(
          world.planLogicalPassage(window.id, inside.mapId, entry.world, { creatureSize: 'tiny' })
            .targetMapId
        ).toBe('map-main');
        const shell = world.getExteriorInteriorWalls(inside.mapId);
        const wallPoint = {
          x: inside.wallFeet + (inside.side === 'east' ? 0.5 : -0.5) + shell.paddingFeet,
          y: window.window.sillFeet + 1,
          z: window.window.interior.z + shell.paddingFeet,
        };
        const hasWall = (point) =>
          shell.cells.some((cell) =>
            pointInsideSolid(point, { ...cell.bounds, planes: cell.planes })
          );
        expect(hasWall(wallPoint)).toBe(false);
        expect(hasWall({ ...wallPoint, z: wallPoint.z + 1.5 })).toBe(true);
        const airborne = {
          x: (window.window.interior.x * map.grid.tileWorldSize) / 5,
          y: (window.window.sillFeet * map.grid.tileWorldSize) / 5,
          z: (window.window.interior.z * map.grid.tileWorldSize) / 5,
        };
        expect(
          world.planLogicalPassage(window.id, inside.mapId, airborne, {
            creatureSize: 'small',
            travelMode: 'fly',
          })
        ).toMatchObject({ targetMapId: 'map-main', targetPose: { kind: 'flight' } });
      }
      let outward;
      try {
        outward = world.planLogicalPassage(window.id, inside.mapId, entry.world, { creatureSize });
      } catch (error) {
        throw new Error(`Window ${window.id} cannot be exited: ${error.message}`, { cause: error });
      }
      expect(outward.targetMapId).toBe('map-main');
      if (creatureSize === 'small') {
        expect(outward.costFeet).toBeGreaterThan(5);
        const assets = playerRenderAssets(world, inside.mapId);
        expect(validatePlayerAssets(assets)).toBe(assets);
        const publicWorld = new PublicPlayerLocation(assets);
        const actor = {
          id: 'small-window-visitor',
          mapId: inside.mapId,
          world: entry.world,
          creatureSize,
          movementSettings: { mode: 'walk', type: 'default' },
          conditions: [],
        };
        const gm = {
          campaignWorld: publicWorld,
          campaignMapId: inside.mapId,
          placedTokens: [actor],
          characterServices: { combat: {}, library: {} },
          terrainEngine: {
            geometry: publicWorld.getMapGeometry(inside.mapId),
            getHeightAt: (x, z) => map.terrain.heights[z][x],
          },
          spatial: { elevationUnit: map.terrain.worldElevationUnit },
          token3DAdapter: { isMovementInProgress: () => false, isWallAttached: () => false },
          playerInput: {
            commands: { pending: false, availability: () => ({ allowed: true }) },
            movementBudget: () => ({ remainingFeet: 30 }),
          },
        };
        expect(getConnectionTravelOption(gm, actor, window.id)).toMatchObject({
          allowed: true,
          costFeet: outward.costFeet,
          actionLabel: outward.actionLabel,
        });
        for (const size of ['small', 'tiny']) {
          actor.creatureSize = size;
          const actual = world.planLogicalPassage(window.id, inside.mapId, actor.world, {
            creatureSize: size,
          });
          expect(getConnectionTravelOption(gm, actor, window.id)).toMatchObject({
            allowed: true,
            costFeet: actual.costFeet,
            actionLabel: actual.actionLabel,
          });
        }
        actor.creatureSize = 'medium';
        expect(getConnectionTravelOption(gm, actor, window.id)).toMatchObject({
          allowed: false,
          reason: expect.stringMatching(/too small/i),
        });
      }
      if (name === 'chapel stained glass' && creatureSize === 'medium') {
        const offCentreInside = { ...entry.world, x: entry.world.x + map.grid.tileWorldSize / 2 };
        expect(
          world.planLogicalPassage(window.id, inside.mapId, offCentreInside, { creatureSize })
            .targetMapId
        ).toBe('map-main');
        const exterior = world.getMap('map-main');
        const offCentreOutside = {
          ...outward.targetWorld,
          x: outward.targetWorld.x + exterior.grid.tileWorldSize / 2,
        };
        expect(
          world.planLogicalPassage(window.id, 'map-main', offCentreOutside, { creatureSize })
            .targetMapId
        ).toBe(inside.mapId);
      }
      const inward = world.planLogicalPassage(window.id, 'map-main', outward.targetWorld, {
        creatureSize,
        ...(outward.targetPose.kind === 'ledge' ? { openingHold: window.id } : {}),
      });
      expect(inward.targetMapId).toBe(inside.mapId);
    }
  },
  30000
);

test.each([
  ['townhouse', prepareHearthfoldPlayableTownhouse],
  ['weaver', prepareHearthfoldPlayableWeaver],
  ['merchant', prepareHearthfoldPlayableMerchant],
  ['inn', prepareHearthfoldPlayableInn],
])(
  'each %s floor has bidirectional windows at the physical exterior height',
  async (name, prepare) => {
    const { scene, context } = fixture();
    scene.terrain.geometry = new TerrainEngine(25, 25).geometry.save();
    const model = new three.Group();
    model.scale.setScalar(0.1);
    model.add(new three.Mesh(new three.BoxGeometry(1, 1, 1), new three.MeshBasicMaterial()));
    const gameManager = {
      modelAssetCache: { getModel: async () => model.clone(true) },
      spatial: { tileWorldSize: 1, elevationUnit: 0.3, gridToWorld: (x, z) => ({ x, y: 0, z }) },
      threeSceneManager: { three },
    };
    const prepared = await prepare(scene, context, gameManager, {
      levelEntrances: true,
      accessibleWindows: true,
    });
    const world = CampaignWorld.fromScene(prepared, context);
    const spec = world.getMap('map-main').terrain.geometry.structures[0];
    const windows = world.getLogicalPassages('map-main').filter(({ kind }) => kind === 'window');
    expect(windows).toHaveLength(
      hearthfoldBuildingWindowModules(spec, 0).length +
        hearthfoldBuildingWindowModules(spec, 1).length
    );
    let supportedJettyChecked = false;
    for (const window of windows) {
      const inside = window.ends[1];
      const map = world.getMap(inside.mapId);
      const entry = logicalPassageEndpoint(map, inside);
      let outward = null;
      for (const [dx, dz] of [
        [0, 0],
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
        [1, 1],
        [-1, -1],
        [1, -1],
        [-1, 1],
      ]) {
        const x = entry.gridX + dx;
        const z = entry.gridY + dz;
        if (x < 0 || z < 0 || x >= map.grid.cols || z >= map.grid.rows) continue;
        try {
          outward = world.planLogicalPassage(window.id, inside.mapId, {
            ...entry.world,
            x: (x + 0.5) * map.grid.tileWorldSize,
            z: (z + 0.5) * map.grid.tileWorldSize,
          });
          break;
        } catch (error) {
          if (!(error instanceof ConnectionUnavailableError)) throw error;
        }
      }
      if (!outward) throw new Error(`Window ${window.id} has no clear approach`);
      expect(outward.targetMapId).toBe('map-main');
      if (window.building.floor) expect(outward.targetWorld.y * 5).toBeGreaterThanOrEqual(7.5);
      else expect(outward.targetPose.kind).toBe('ground');
      const inward = world.planLogicalPassage(window.id, 'map-main', outward.targetWorld, {
        ...(outward.targetPose.kind === 'ledge' ? { openingHold: window.id } : {}),
      });
      expect(inward.targetMapId).toBe(inside.mapId);
      if (
        ['merchant', 'inn'].includes(name) &&
        window.building.floor === 1 &&
        outward.targetPose.kind === 'ground'
      ) {
        const exterior = world.getMap('map-main');
        const publicWorld = new PublicPlayerLocation(playerRenderAssets(world, 'map-main'));
        const actor = {
          id: 'jetty-window-visitor',
          mapId: 'map-main',
          world: outward.targetWorld,
          creatureSize: 'medium',
          movementSettings: { mode: 'walk', type: 'default' },
          conditions: [],
        };
        const gm = {
          campaignWorld: publicWorld,
          campaignMapId: 'map-main',
          placedTokens: [actor],
          characterServices: { combat: {}, library: {} },
          terrainEngine: {
            geometry: publicWorld.getMapGeometry('map-main'),
            getHeightAt: (x, z) => exterior.terrain.heights[z][x],
          },
          spatial: { elevationUnit: exterior.terrain.worldElevationUnit },
          token3DAdapter: { isMovementInProgress: () => false, isWallAttached: () => false },
          playerInput: {
            commands: { pending: false, availability: () => ({ allowed: true }) },
            movementBudget: () => ({ remainingFeet: 30 }),
          },
        };
        expect(getConnectionTravelOption(gm, actor, window.id)).toMatchObject({
          allowed: true,
          costFeet: inward.costFeet,
          actionLabel: inward.actionLabel,
        });
        supportedJettyChecked = true;
      }
    }
    if (['merchant', 'inn'].includes(name)) expect(supportedJettyChecked).toBe(true);
  },
  30000
);

test('the separate tavern keeps its L-shaped exterior and links to a larger L-shaped interior', () => {
  const { scene, context } = fixture();
  scene.terrain.geometry = new TerrainEngine(25, 25).geometry.save();
  const before = JSON.parse(JSON.stringify(scene));
  const prepared = prepareHearthfoldPlayableTavernLayout(scene, context);
  expect(scene).toEqual(before);
  const world = CampaignWorld.fromScene(prepared, context);
  const outside = world.getMap('map-main');
  const tavern = outside.terrain.geometry.structures.find(({ id }) => id === 'playable-tavern');
  expect(tavern.lengthFeet).toBeCloseTo(80 / 3);
  expect(tavern.widthFeet).toBeCloseTo(80 / 3);
  expect(tavern.building.interiorMode).toBe('separate');
  expect(prepared.maps.some((map) => map.building?.structureId === tavern.id)).toBe(false);

  const inside = prepared.maps.find(({ name }) => name === 'Tavern common room');
  expect(inside.grid).toMatchObject({ cols: 12, rows: 9, exteriorWalls: true });
  expect(inside.grid.interiorMask.map((row) => row.filter(Boolean).length)).toEqual([
    12, 12, 12, 12, 4, 4, 4, 4, 4,
  ]);
  const body = (x, y, z) => ({
    min: { x: x - 0.4, y, z: z - 0.4 },
    max: { x: x + 0.4, y: y + 5, z: z + 0.4 },
  });
  const exteriorGeometry = world.getMapGeometry(outside.id);
  expect(
    exteriorGeometry.isSpaceClear(body(tavern.xFeet, tavern.baseFeet + 1, tavern.zFeet - 7))
  ).toBe(false);
  expect(
    exteriorGeometry.isSpaceClear(body(tavern.xFeet - 7, tavern.baseFeet + 1, tavern.zFeet + 7))
  ).toBe(false);
  expect(
    exteriorGeometry.isSpaceClear(body(tavern.xFeet + 7, tavern.baseFeet + 1, tavern.zFeet + 7))
  ).toBe(true);
  expect(world.getMapGeometry(inside.id).isSpaceClear(body(30, 0.1, 30))).toBe(false);

  const door = world.getLogicalPassages(outside.id).find(({ version }) => version === 5);
  const source = logicalPassageEndpoint(outside, door.ends[0]).world;
  const destination = logicalPassageEndpoint(inside, door.ends[1]).world;
  const porch = { ...source, y: 0.15 };
  expect(() => world.planLogicalPassage(door.id, outside.id, porch)).toThrow(/closed/i);
  world.setDoorState(door.id, { open: true });
  expect(world.planLogicalPassage(door.id, outside.id, porch).targetMapId).toBe(inside.id);
  expect(world.planLogicalPassage(door.id, inside.id, destination).targetMapId).toBe(outside.id);
  expect(
    logicalPassageSight(world, { mapId: outside.id, pose: { world: source } }, [
      { id: 'inside', mapId: inside.id, pose: { world: destination } },
    ])
  ).toEqual([]);
  const assets = playerRenderAssets(world, inside.id, { visibleMapIds: new Set([inside.id]) });
  expect(() => validatePlayerAssets(assets)).not.toThrow();
  const player = new PublicPlayerLocation(assets);
  expect(player.getMap(inside.id).grid.interiorMask).toEqual(inside.grid.interiorMask);
  for (const viewer of [world, player]) {
    const map = viewer.getMap(inside.id);
    const appearance = getMapTerrainAppearance(viewer, map);
    const floor = viewer.getMapGeometry(inside.id).getSolidSpansAt(25, 15)[0];
    expect(appearance.getStyle(25, 15, 0, floor)).toBe(CONSTRUCTION_MATERIALS.timber);
    expect(appearance.getColor(25, 15, 0, floor)).toBe(
      getBuildingFloorAppearance(viewer, inside.id).floorColor
    );
  }
  expect(decodeScene(encodeScene(world.save(), context), context)).toEqual(world.save());
  const layout = prepared.interiorLayouts.at(-1);
  const mismatched = JSON.parse(JSON.stringify(prepared));
  mismatched.interiorLayouts.at(-1).plan.connections[0].ends[0].offsetFeet = 5;
  expect(() => CampaignWorld.fromScene(mismatched, context)).toThrow(/invalid interior layout/i);
  const saved = JSON.parse(JSON.stringify(prepared));
  expect(() => prepareDungeonInteriorEdit(prepared, context, layout.id, layout.plan)).toThrow(
    /separate building doorway/i
  );
  expect(() => removePlannedInterior(prepared, layout, inside.id)).toThrow(
    /separate building doorway/i
  );
  expect(prepared).toEqual(saved);
  expect(scene).toEqual(before);
});

test('the tavern has fitted timber floors, varied furnishings and clear routes through both arms', async () => {
  const { scene, context } = fixture();
  scene.terrain.geometry = new TerrainEngine(25, 25).geometry.save();
  const model = new three.Group();
  model.scale.setScalar(0.5);
  model.add(new three.Mesh(new three.BoxGeometry(1, 1, 1), new three.MeshBasicMaterial()));
  const gameManager = {
    modelAssetCache: { getModel: async () => model.clone(true) },
    spatial: { tileWorldSize: 1, elevationUnit: 0.3, gridToWorld: (x, z) => ({ x, y: 0, z }) },
    threeSceneManager: { three },
  };
  const prepared = await prepareHearthfoldPlayableTavern(scene, context, gameManager);
  const inside = prepared.maps.find(({ name }) => name === 'Tavern common room');
  const pieces = inside.terrain.placeables;
  for (const key of [
    HEARTHFOLD_VILLAGE_SHOP_KIT.counter,
    HEARTHFOLD_TAVERN_KIT.stool,
    HEARTHFOLD_TAVERN_KIT.mugs,
    HEARTHFOLD_LOG_HOME_KIT.table,
    HEARTHFOLD_COTTAGE_KIT.chair,
    HEARTHFOLD_TOWNHOUSE_KIT.bench,
  ])
    expect(pieces.some(({ modelKey }) => modelKey === key)).toBe(true);
  const windows = pieces.filter(
    ({ modelKey }) => modelKey === HEARTHFOLD_TAVERN_KIT.interiorWindow
  );
  expect(windows).toHaveLength(4);

  const position = (item) => ({
    x: 5 * (item.gridX + 0.5 + item.gridOffsetX),
    z: 5 * (item.gridY + 0.5 + item.gridOffsetY),
  });
  for (const window of windows) {
    const { x, z } = position(window);
    const inward =
      z < 1
        ? { x: 0, z: 1 }
        : x > 59
          ? { x: -1, z: 0 }
          : x < 1
            ? { x: 1, z: 0 }
            : z > 19 && z < 20 && x > 20
              ? { x: 0, z: -1 }
              : null;
    expect(inward).not.toBeNull();
    expect(
      Math.sin(window.angleRadians) * inward.x + Math.cos(window.angleRadians) * inward.z
    ).toBeGreaterThan(0.99);
    expect(window.heightOffset).toBeGreaterThan(0);
  }
  const tables = pieces
    .filter(({ modelKey }) => modelKey === HEARTHFOLD_LOG_HOME_KIT.table)
    .map(position);
  for (const seat of pieces.filter(({ modelKey }) =>
    [HEARTHFOLD_COTTAGE_KIT.chair, HEARTHFOLD_TOWNHOUSE_KIT.bench].includes(modelKey)
  )) {
    const from = position(seat);
    const target = tables.reduce((closest, table) =>
      Math.hypot(table.x - from.x, table.z - from.z) <
      Math.hypot(closest.x - from.x, closest.z - from.z)
        ? table
        : closest
    );
    expect(
      Math.sin(seat.angleRadians) * (target.x - from.x) +
        Math.cos(seat.angleRadians) * (target.z - from.z)
    ).toBeGreaterThan(0);
  }

  const tileSize = 20 / 3 / ((inside.grid.tileWorldSize * 4) / 3);
  const floors = pieces
    .filter(({ modelKey }) => modelKey === HEARTHFOLD_COTTAGE_KIT.floor)
    .map((piece) => {
      expect(piece.persistedScale.y).toBeCloseTo(piece.persistedScale.x);
      expect(piece.persistedScale.z).toBeCloseTo(piece.persistedScale.x);
      const x = 5 * (piece.gridX + 0.5 + piece.gridOffsetX);
      const z = 5 * (piece.gridY + 0.5 + piece.gridOffsetY);
      const size = tileSize * piece.persistedScale.x;
      return { minX: x, maxX: x + size, minZ: z - size, maxZ: z };
    });
  let totalArea = 0;
  for (const [index, floor] of floors.entries()) {
    expect(floor.minX).toBeGreaterThanOrEqual(-1e-6);
    expect(floor.minZ).toBeGreaterThanOrEqual(-1e-6);
    expect(floor.maxX).toBeLessThanOrEqual(60 + 1e-6);
    expect(floor.maxZ).toBeLessThanOrEqual(45 + 1e-6);
    expect(floor.maxZ <= 20 + 1e-6 || floor.maxX <= 20 + 1e-6).toBe(true);
    totalArea += (floor.maxX - floor.minX) * (floor.maxZ - floor.minZ);
    for (const other of floors.slice(index + 1)) {
      const overlapX = Math.min(floor.maxX, other.maxX) - Math.max(floor.minX, other.minX);
      const overlapZ = Math.min(floor.maxZ, other.maxZ) - Math.max(floor.minZ, other.minZ);
      expect(overlapX <= 1e-6 || overlapZ <= 1e-6).toBe(true);
    }
  }
  expect(totalArea).toBeCloseTo(60 * 20 + 20 * 25);

  const world = CampaignWorld.fromScene(prepared, context);
  const door = world.getLogicalPassages(inside.id).find(({ version }) => version === 5);
  const entry = logicalPassageEndpoint(inside, door.ends[1]);
  const range = buildSurfaceRange({
    geometry: navigationGeometry({
      campaignWorld: world,
      campaignMapId: inside.id,
      spatial: { tileWorldSize: inside.grid.tileWorldSize },
      terrainEngine: { geometry: world.getMapGeometry(inside.id) },
    }),
    start: { gridX: entry.gridX, gridY: entry.gridY, heightFeet: 0 },
    speedFeet: 200,
    isOccupied: (x, z) => {
      const tile = inside.grid.tileWorldSize;
      const bounds = {
        min: { x: (x + 0.4) * tile, y: 0.01 * tile, z: (z + 0.4) * tile },
        max: { x: (x + 0.6) * tile, y: tile, z: (z + 0.6) * tile },
      };
      return inside.terrain.coverBounds.some((cover) => boundsIntersectSolid(bounds, cover, 0));
    },
  });
  for (const [x, z] of [
    [3, 7],
    [3, 5],
    [2, 3],
    [6, 3],
    [10, 3],
  ])
    expect(getSurfaceRoute(range, x, z, { heightFeet: 0 })).not.toBeNull();
  expect(getSurfaceRoute(range, 8, 6, { heightFeet: 0 })).toBeNull();
  expect(decodeScene(encodeScene(prepared, context), context)).toEqual(prepared);
});

test('the tavern shelf faces into the room instead of along the wall', () => {
  const { scene, context } = fixture();
  scene.terrain.geometry = new TerrainEngine(25, 25).geometry.save();
  const inside = prepareHearthfoldPlayableTavernLayout(scene, context).maps.find(
    ({ name }) => name === 'Tavern common room'
  );
  const shelf = hearthfoldPlayableTavernPlacements(inside).find(
    ({ modelKey }) => modelKey === HEARTHFOLD_VILLAGE_SHOP_KIT.shelves
  );
  const x = 5 * (shelf.gridX + 0.5 + shelf.gridOffsetX);
  const z = 5 * (shelf.gridY + 0.5 + shelf.gridOffsetY);
  const facingRoom =
    Math.sin(shelf.angleRadians) * (45 - x) + Math.cos(shelf.angleRadians) * (12 - z);
  expect(facingRoom).toBeGreaterThan(0);
  expect(x).toBeGreaterThan(58);
  expect(x).toBeLessThan(60);
});

test('a larger chapel keeps its exterior, stained-glass sides and clear congregational aisle', async () => {
  const { scene, context } = fixture();
  scene.terrain.geometry = new TerrainEngine(25, 25).geometry.save();
  const before = JSON.parse(JSON.stringify(scene));
  const model = new three.Group();
  model.scale.setScalar(0.1);
  model.add(new three.Mesh(new three.BoxGeometry(1, 1, 1), new three.MeshBasicMaterial()));
  const tall = new three.Group();
  tall.scale.setScalar(0.5);
  tall.add(
    new three.Mesh(
      new three.BoxGeometry(2, 12, 2).translate(0, 6, 0),
      new three.MeshBasicMaterial()
    )
  );
  const gameManager = {
    modelAssetCache: {
      getModel: async (key) =>
        (key === HEARTHFOLD_CHAPEL_KIT.gableSource ? tall : model).clone(true),
    },
    spatial: { tileWorldSize: 1, elevationUnit: 0.3, gridToWorld: (x, z) => ({ x, y: 0, z }) },
    threeSceneManager: { three },
  };
  const layout = prepareHearthfoldPlayableChapelLayout(scene, context);
  expect(scene).toEqual(before);
  const prepared = await prepareHearthfoldPlayableChapel(scene, context, gameManager);
  const inside = prepared.maps.find(({ name }) => name === 'Chapel nave');
  const world = CampaignWorld.fromScene(prepared, context);
  const exterior = prepared.maps[0];
  const chapel = exterior.terrain.geometry.structures.find(({ id }) => id === 'playable-chapel');
  expect(inside.grid.cols * inside.grid.rows * 25).toBeGreaterThan(
    chapel.lengthFeet * chapel.widthFeet * 2
  );
  expect(inside.grid.rows * 5).toBeGreaterThanOrEqual(35);
  expect(prepared.maps.some((map) => map.building?.structureId === chapel.id)).toBe(false);
  expect(exterior.terrain.geometry.structures[0].building.interiorMode).toBe('separate');
  const door = world.getLogicalPassages(inside.id).find(({ version }) => version === 5);
  expect(door.ends.map(({ mapId }) => mapId)).toEqual([exterior.id, inside.id]);
  expect(layout.logicalPassages.find(({ id }) => id === door.id)).toBeDefined();
  expect(getBuildingFloorAppearance(world, inside.id).floorMaterial).toBe('stone');
  const position = (item) => ({
    x: 5 * (item.gridX + 0.5 + item.gridOffsetX),
    z: 5 * (item.gridY + 0.5 + item.gridOffsetY),
  });
  const windows = inside.terrain.placeables.filter(
    ({ modelKey }) => modelKey === HEARTHFOLD_CHAPEL_KIT.interiorWindow
  );
  expect(windows).toHaveLength(2);
  expect(windows.some((window) => position(window).z < 2 && position(window).x < 20)).toBe(true);
  expect(windows.some((window) => position(window).z > 38 && position(window).x > 30)).toBe(true);
  const altar = inside.terrain.placeables.find(
    ({ modelKey }) => modelKey === HEARTHFOLD_CHAPEL_KIT.altar
  );
  const pews = inside.terrain.placeables.filter(
    ({ modelKey }) => modelKey === HEARTHFOLD_CHAPEL_KIT.pew
  );
  expect(pews).toHaveLength(12);
  for (const x of [17, 26, 35]) {
    for (const centerZ of [9, 31]) {
      const pair = pews.filter((pew) => {
        const point = position(pew);
        return Math.abs(point.x - x) < 1e-6 && Math.abs(point.z - centerZ) < 4;
      });
      expect(pair).toHaveLength(2);
      const locations = pair.map((pew) => position(pew).z).sort((a, b) => a - b);
      expect((locations[0] + locations[1]) / 2).toBeCloseTo(centerZ);
      expect(locations[1] - locations[0]).toBeGreaterThan(5);
      expect(locations[1] - locations[0]).toBeLessThan(6);
    }
  }
  for (const pew of pews) {
    const from = position(pew);
    const toward = position(altar);
    expect(
      Math.sin(pew.angleRadians) * (toward.x - from.x) +
        Math.cos(pew.angleRadians) * (toward.z - from.z)
    ).toBeGreaterThan(0);
  }
  const candles = inside.terrain.placeables.filter(
    ({ modelKey }) => modelKey === HEARTHFOLD_CHAPEL_KIT.candles
  );
  expect(candles).toHaveLength(2);
  for (const candle of candles) expect(Math.sin(candle.angleRadians) * -10).toBeGreaterThan(0);
  const entry = logicalPassageEndpoint(inside, door.ends[1]);
  const range = buildSurfaceRange({
    geometry: navigationGeometry({
      campaignWorld: world,
      campaignMapId: inside.id,
      spatial: { tileWorldSize: inside.grid.tileWorldSize },
      terrainEngine: { geometry: world.getMapGeometry(inside.id) },
    }),
    start: { gridX: entry.gridX, gridY: entry.gridY, heightFeet: 0 },
    speedFeet: 200,
  });
  for (const [x, z] of [
    [3, 4],
    [6, 4],
    [8, 4],
  ])
    expect(getSurfaceRoute(range, x, z, { heightFeet: 0 })).not.toBeNull();
  expect(decodeScene(encodeScene(prepared, context), context)).toEqual(prepared);
});

test('a larger village shop retains its storefront and has room to approach the counter', async () => {
  const { scene, context } = fixture();
  scene.terrain.geometry = new TerrainEngine(25, 25).geometry.save();
  const before = JSON.parse(JSON.stringify(scene));
  const model = new three.Group();
  model.scale.setScalar(0.5);
  model.add(new three.Mesh(new three.BoxGeometry(1, 1, 1), new three.MeshBasicMaterial()));
  const gameManager = {
    modelAssetCache: { getModel: async () => model.clone(true) },
    spatial: { tileWorldSize: 1, elevationUnit: 0.3, gridToWorld: (x, z) => ({ x, y: 0, z }) },
    threeSceneManager: { three },
  };
  const prepared = await prepareHearthfoldPlayableShop(scene, context, gameManager);
  expect(scene).toEqual(before);
  const inside = prepared.maps.find(({ name }) => name === 'Village shop');
  const world = CampaignWorld.fromScene(prepared, context);
  const exterior = prepared.maps[0];
  const shop = exterior.terrain.geometry.structures.find(({ id }) => id === 'playable-shop');
  expect(inside.grid.cols * inside.grid.rows * 25).toBeGreaterThan(
    shop.lengthFeet * shop.widthFeet * 2
  );
  expect(
    hearthfoldBuildingModules(shop).some(
      ({ modelKey }) => modelKey === HEARTHFOLD_VILLAGE_SHOP_KIT.shopfront
    )
  ).toBe(true);
  expect(prepared.maps.some((map) => map.building?.structureId === shop.id)).toBe(false);
  const door = world.getLogicalPassages(inside.id).find(({ version }) => version === 5);
  expect(door.ends.map(({ mapId }) => mapId)).toEqual([exterior.id, inside.id]);
  const position = (item) => ({
    x: 5 * (item.gridX + 0.5 + item.gridOffsetX),
    z: 5 * (item.gridY + 0.5 + item.gridOffsetY),
  });
  const shelf = inside.terrain.placeables.find(
    ({ modelKey }) => modelKey === HEARTHFOLD_VILLAGE_SHOP_KIT.shelves
  );
  expect(position(shelf).x).toBeGreaterThan(30);
  expect(Math.sin(shelf.angleRadians)).toBeLessThan(0);
  const windows = inside.terrain.placeables.filter(
    ({ modelKey }) => modelKey === HEARTHFOLD_TAVERN_KIT.interiorWindow
  );
  expect(windows.some((window) => position(window).z < 2)).toBe(true);
  expect(windows.some((window) => position(window).z > 23)).toBe(true);
  expect(windows.some((window) => position(window).x < 2)).toBe(true);
  expect(windows.some((window) => position(window).x > 33)).toBe(true);
  const facadeWindows = hearthfoldBuildingModules(shop).filter(({ modelKey }) =>
    [HEARTHFOLD_VILLAGE_SHOP_KIT.windowWall, HEARTHFOLD_VILLAGE_SHOP_KIT.shopfront].includes(
      modelKey
    )
  );
  for (const { side, positionFeet: anchor, angleRadians } of facadeWindows) {
    const center = {
      x: anchor.x + (10 / 3) * Math.cos(angleRadians),
      z: anchor.z - (10 / 3) * Math.sin(angleRadians),
    };
    const horizontal = side === 'north' || side === 'south';
    const projected = horizontal
      ? ((center.x + shop.lengthFeet / 2) / shop.lengthFeet) * inside.grid.cols * 5
      : ((center.z + shop.widthFeet / 2) / shop.widthFeet) * inside.grid.rows * 5;
    expect(
      windows.some((window) => {
        const { x, z } = position(window);
        const onSide =
          side === 'north' ? z < 2 : side === 'south' ? z > 23 : side === 'east' ? x > 33 : x < 2;
        return onSide && Math.abs((horizontal ? x : z) - projected) < 2.5 + 1e-6;
      })
    ).toBe(true);
  }
  const entry = logicalPassageEndpoint(inside, door.ends[1]);
  const range = buildSurfaceRange({
    geometry: navigationGeometry({
      campaignWorld: world,
      campaignMapId: inside.id,
      spatial: { tileWorldSize: inside.grid.tileWorldSize },
      terrainEngine: { geometry: world.getMapGeometry(inside.id) },
    }),
    start: { gridX: entry.gridX, gridY: entry.gridY, heightFeet: 0 },
    speedFeet: 100,
  });
  expect(getSurfaceRoute(range, 4, 2, { heightFeet: 0 })).not.toBeNull();
  expect(decodeScene(encodeScene(prepared, context), context)).toEqual(prepared);
});

test('a larger log home retains its facade and has a furnished, connected interior', async () => {
  const { scene, context } = fixture();
  scene.terrain.geometry = new TerrainEngine(25, 25).geometry.save();
  const before = JSON.parse(JSON.stringify(scene));
  const model = new three.Group();
  model.scale.setScalar(0.5);
  model.add(new three.Mesh(new three.BoxGeometry(1, 1, 1), new three.MeshBasicMaterial()));
  const gameManager = {
    modelAssetCache: { getModel: async () => model.clone(true) },
    spatial: { tileWorldSize: 1, elevationUnit: 0.3, gridToWorld: (x, z) => ({ x, y: 0, z }) },
    threeSceneManager: { three },
  };
  const prepared = await prepareHearthfoldPlayableLogHome(scene, context, gameManager);
  expect(scene).toEqual(before);
  const exterior = prepared.maps[0];
  const home = exterior.terrain.geometry.structures.find(({ id }) => id === 'playable-log-home');
  const inside = prepared.maps.find(({ name }) => name === 'Log home');
  expect(home.building.interiorMode).toBe('separate');
  expect(inside.grid.cols * inside.grid.rows * 25).toBeGreaterThan(
    home.lengthFeet * home.widthFeet * 2
  );
  expect(prepared.maps.some((map) => map.building?.structureId === home.id)).toBe(false);
  const world = CampaignWorld.fromScene(prepared, context);
  const door = world.getLogicalPassages(inside.id).find(({ version }) => version === 5);
  expect(door.ends.map(({ mapId }) => mapId)).toEqual([exterior.id, inside.id]);
  expect(inside.terrain.placeables.map(({ modelKey }) => modelKey)).toEqual(
    expect.arrayContaining([
      HEARTHFOLD_TOWNHOUSE_KIT.bed,
      HEARTHFOLD_LOG_HOME_KIT.stove,
      HEARTHFOLD_LOG_HOME_KIT.table,
      HEARTHFOLD_COTTAGE_KIT.chair,
    ])
  );
  const position = (item) => ({
    x: 5 * (item.gridX + 0.5 + item.gridOffsetX),
    z: 5 * (item.gridY + 0.5 + item.gridOffsetY),
  });
  const windows = inside.terrain.placeables.filter(
    ({ modelKey }) => modelKey === HEARTHFOLD_TAVERN_KIT.interiorWindow
  );
  const facadeWindows = hearthfoldBuildingModules(home).filter(
    ({ modelKey }) => modelKey === HEARTHFOLD_LOG_HOME_KIT.windowWall
  );
  expect(windows).toHaveLength(facadeWindows.length);
  for (const { side, positionFeet: anchor, angleRadians } of facadeWindows) {
    const center = {
      x: anchor.x + (10 / 3) * Math.cos(angleRadians),
      z: anchor.z - (10 / 3) * Math.sin(angleRadians),
    };
    const horizontal = side === 'north' || side === 'south';
    const projected = horizontal
      ? ((center.x + home.lengthFeet / 2) / home.lengthFeet) * inside.grid.cols * 5
      : ((center.z + home.widthFeet / 2) / home.widthFeet) * inside.grid.rows * 5;
    expect(
      windows.some((window) => {
        const { x, z } = position(window);
        const onSide =
          side === 'north'
            ? z < 2
            : side === 'south'
              ? z > inside.grid.rows * 5 - 2
              : side === 'east'
                ? x > inside.grid.cols * 5 - 2
                : x < 2;
        return onSide && Math.abs((horizontal ? x : z) - projected) < 2.5 + 1e-6;
      })
    ).toBe(true);
  }
  const table = position(
    inside.terrain.placeables.find(({ modelKey }) => modelKey === HEARTHFOLD_LOG_HOME_KIT.table)
  );
  const chair = inside.terrain.placeables.find(
    ({ modelKey }) => modelKey === HEARTHFOLD_COTTAGE_KIT.chair
  );
  const chairPosition = position(chair);
  expect(
    (table.x - chairPosition.x) * Math.sin(chair.angleRadians) +
      (table.z - chairPosition.z) * Math.cos(chair.angleRadians)
  ).toBeGreaterThan(0);
  expect(decodeScene(encodeScene(prepared, context), context)).toEqual(prepared);
});

test('the gated overview maps every registered façade window to its corresponding floor', async () => {
  const { scene, context } = fixture();
  scene.terrain.geometry = new TerrainEngine(25, 25).geometry.save();
  const model = new three.Group();
  model.scale.setScalar(0.1);
  model.add(new three.Mesh(new three.BoxGeometry(1, 1, 1), new three.MeshBasicMaterial()));
  // Staging requires a separate flame component with a tip on the palette's flame swatch.
  const candles = model.clone(true);
  const flame = new three.BoxGeometry(0.12, 0.16, 0.12).translate(0, 0.42, 0);
  const uv = flame.getAttribute('uv');
  for (let i = 0; i < 3; i++) uv.setXY(flame.index.getX(i), 0.19, 0.572);
  candles.children[0].geometry = mergeGeometries([
    new three.BoxGeometry(1, 0.8, 1).translate(0, -0.1, 0),
    flame,
  ]);
  candles.children[0].material = new three.MeshStandardMaterial({ map: new three.Texture() });
  const tall = new three.Group();
  tall.scale.setScalar(0.5);
  tall.add(
    new three.Mesh(
      new three.BoxGeometry(2, 12, 2).translate(0, 6, 0),
      new three.MeshBasicMaterial()
    )
  );
  const gameManager = {
    modelAssetCache: {
      getModel: async (key) => {
        if (key === HEARTHFOLD_DECOR_KIT.candles) return candles.clone(true);
        const large = [HEARTHFOLD_CHAPEL_KIT.gableSource, HEARTHFOLD_SMITHY_KIT.source].includes(
          key
        );
        return (large ? tall : model).clone(true);
      },
    },
    spatial: { tileWorldSize: 1, elevationUnit: 0.3, gridToWorld: (x, z) => ({ x, y: 0, z }) },
    threeSceneManager: { three },
  };
  const prepared = await prepareHearthfoldAllBuildingsOverview(scene, context, gameManager, {
    accessibleWindows: true,
  });
  const world = CampaignWorld.fromScene(prepared, context);
  const exterior = world.getMap(prepared.view.mapId);
  const windows = world.getLogicalPassages(exterior.id).filter(({ kind }) => kind === 'window');
  for (const spec of exterior.terrain.geometry.structures) {
    if (spec.building.interiorMode !== 'separate') {
      const expected = hearthfoldOpenBuildingWindowFeatures(spec).length;
      const actual = world
        .getConnections(exterior.id)
        .filter(({ kind, building }) => kind === 'window' && building?.structureId === spec.id);
      expect(actual).toHaveLength(expected);
      for (const connection of actual) {
        const inside = connection.ends.find(({ mapId }) => mapId !== exterior.id);
        const map = world.getMap(inside.mapId);
        const point = Object.fromEntries(
          Object.entries(inside.positionFeet).map(([axis, value]) => [
            axis,
            (value * map.grid.tileWorldSize) / 5,
          ])
        );
        const creatureSize = spec.appearance.kit === HEARTHFOLD_SMITHY_VERSION ? 'small' : 'medium';
        if (creatureSize === 'small') {
          expect(() =>
            world.planConnection(connection.id, map.id, point, { creatureSize: 'medium' })
          ).toThrow(/too small/i);
          expect(
            world.planConnection(connection.id, map.id, point, { creatureSize: 'tiny' }).targetMapId
          ).toBe(exterior.id);
        }
        const outward = world.planConnection(connection.id, map.id, point, { creatureSize });
        expect(outward.targetMapId).toBe(exterior.id);
        expect(
          world.planConnection(connection.id, exterior.id, outward.targetWorld, {
            creatureSize,
            ...(outward.targetPose.kind === 'ledge' ? { openingHold: connection.id } : {}),
          }).targetMapId
        ).toBe(map.id);
        if (spec.appearance.kit === HEARTHFOLD_SMITHY_VERSION) {
          const assets = playerRenderAssets(world, exterior.id);
          expect(validatePlayerAssets(assets)).toBe(assets);
          expect(assets.connections.some(({ id }) => id === connection.id)).toBe(false);
          expect(assets.logicalPassages).toContainEqual(
            expect.objectContaining({
              id: connection.id,
              mapId: exterior.id,
              kind: 'window',
              window: expect.objectContaining({ exterior: true }),
            })
          );
          expect(JSON.stringify(assets)).not.toContain(map.id);
          const outside = connection.ends.find(({ mapId }) => mapId === exterior.id);
          const outsideWorld = Object.fromEntries(
            Object.entries(outside.positionFeet).map(([axis, value]) => [
              axis,
              (value * exterior.grid.tileWorldSize) / 5,
            ])
          );
          const entering = world.planConnection(connection.id, exterior.id, outsideWorld, {
            creatureSize,
          });
          for (const [source, position, plan] of [
            [exterior, outsideWorld, entering],
            [map, point, outward],
          ]) {
            const projection = playerRenderAssets(world, source.id);
            expect(validatePlayerAssets(projection)).toBe(projection);
            const publicWorld = new PublicPlayerLocation(projection);
            const actor = {
              id: 'small-window-visitor',
              mapId: source.id,
              world: position,
              creatureSize,
              movementSettings: { mode: 'walk', type: 'default' },
              conditions: [],
            };
            const gm = {
              campaignWorld: publicWorld,
              campaignMapId: source.id,
              placedTokens: [actor],
              characterServices: { combat: {}, library: {} },
              terrainEngine: {
                geometry: publicWorld.getMapGeometry(source.id),
                getHeightAt: (x, z) => source.terrain.heights[z][x],
              },
              spatial: { elevationUnit: source.terrain.worldElevationUnit },
              token3DAdapter: { isMovementInProgress: () => false, isWallAttached: () => false },
              playerInput: {
                commands: { pending: false, availability: () => ({ allowed: true }) },
                movementBudget: () => ({ remainingFeet: 30 }),
              },
            };
            expect(getConnectionTravelOption(gm, actor, connection.id)).toMatchObject({
              allowed: true,
              costFeet: plan.costFeet,
              actionLabel: plan.actionLabel,
            });
          }
        }
      }
      continue;
    }
    const expected =
      buildingLevels(spec).reduce(
        (count, floor) => count + hearthfoldBuildingWindowModules(spec, floor.id).length,
        0
      ) + (spec.appearance.kit === HEARTHFOLD_CHAPEL_VERSION ? 4 : 0);
    const actual = windows.filter(({ building }) => building.structureId === spec.id);
    expect(actual).toHaveLength(expected);
    expect(actual.length).toBeGreaterThan(0);
  }
  expect(windows.some(({ id }) => id.includes('tavern:window:0:south'))).toBe(true);
  expect(windows.some(({ id }) => id.includes('inn:window:1:'))).toBe(true);
  expect(decodeScene(encodeScene(prepared, context), context)).toEqual(prepared);
});

test('a cottage has a modest furnished interior and a level, linked entrance', async () => {
  const { scene, context } = fixture();
  scene.terrain.geometry = new TerrainEngine(25, 25).geometry.save();
  const input = CampaignWorld.fromScene(scene, context).save();
  const model = new three.Group();
  model.scale.setScalar(0.1);
  model.add(new three.Mesh(new three.BoxGeometry(1, 1, 1), new three.MeshBasicMaterial()));
  const gameManager = {
    modelAssetCache: { getModel: async () => model.clone(true) },
    spatial: { tileWorldSize: 1, elevationUnit: 0.3, gridToWorld: (x, z) => ({ x, y: 0, z }) },
    threeSceneManager: { three },
  };
  const prepared = await prepareHearthfoldPlayableCottage(input, context, gameManager, {
    levelEntrances: true,
  });
  const world = CampaignWorld.fromScene(prepared, context);
  const exterior = world.getMap(prepared.view.mapId);
  const cottage = exterior.terrain.geometry.structures[0];
  const door = world.getLogicalPassages(exterior.id).find(({ version }) => version === 5);
  const inside = world.getMap(door.ends[1].mapId);
  expect([inside.grid.cols * 5, inside.grid.rows * 5]).toEqual([30, 25]);
  expect(inside.terrain.placeables.map(({ modelKey }) => modelKey)).toEqual(
    expect.arrayContaining([HEARTHFOLD_COTTAGE_KIT.bed, HEARTHFOLD_COTTAGE_KIT.hearth])
  );
  expect(cottage.building.entranceStyle).toBe('level');
  expect(cottage.baseFeet).toBe(0);
  expect(exterior.terrain.geometry.volumes.some(({ id }) => id === `${cottage.id}-porch`)).toBe(
    false
  );
  expect(decodeScene(encodeScene(prepared, context), context)).toEqual(prepared);
});

test('level Hearthfold entrances omit added steps without changing legacy or chapel steps', () => {
  for (const create of [createHearthfoldCottage, createHearthfoldTavern, createHearthfoldBarn]) {
    const original = create({ id: 'legacy', xFeet: 40, zFeet: 40, baseFeet: 1.5 });
    const level = createStructure({
      ...original,
      id: 'level',
      baseFeet: 0,
      building: { ...original.building, entranceStyle: 'level' },
    });
    expect(structureVolumes(level).some(({ id }) => id === 'level-porch')).toBe(false);
    expect(
      structureVolumes(createStructure(original)).some(({ id }) => id === 'legacy-porch')
    ).toBe(true);
  }
  const chapel = createStructure(
    createHearthfoldChapel({ id: 'chapel', xFeet: 40, zFeet: 40, baseFeet: 2 / 3 })
  );
  expect(structureVolumes(chapel).some(({ id }) => id === 'chapel-native-chapel-step-middle')).toBe(
    true
  );
});

test('upstairs wardrobes along south walls face into their rooms', () => {
  const map = {
    building: { floor: 1, offsetX: 0, offsetZ: 0 },
    grid: { cols: 10, rows: 10, tileWorldSize: 1 },
    terrain: {
      heights: Array.from({ length: 10 }, () => Array(10).fill(0)),
      worldElevationUnit: 0.3,
    },
  };
  for (const create of [
    createHearthfoldTownhouse,
    createHearthfoldWeaver,
    createHearthfoldMerchantResidence,
  ]) {
    const spec = create({ id: 'wardrobe-test', xFeet: 40, zFeet: 40, baseFeet: 1.5 });
    const wardrobe = hearthfoldBuildingFurniture(spec, map).find(
      ({ modelKey }) => modelKey === HEARTHFOLD_TOWNHOUSE_KIT.wardrobe
    );
    expect(wardrobe).toBeDefined();
    expect(Math.cos(wardrobe.angleRadians)).toBeLessThan(0);
  }
});

test('a building doorway connects an exterior to a larger opaque interior in both directions', () => {
  const { scene, context } = fixture();
  const engine = new TerrainEngine(25, 25);
  const inn = createHearthfoldInn({
    id: 'outside-inn',
    xFeet: 62.5,
    zFeet: 65 - 20 / 3 - 3,
    baseFeet: 1.5,
  });
  engine.placeStructure({ ...inn, building: { ...inn.building, interiorMode: 'separate' } });
  scene.terrain.geometry = new TerrainEngine(25, 25).geometry.save();
  const assembled = CampaignWorld.fromScene(scene, context).save();
  assembled.maps[0].terrain.geometry = engine.geometry.save();
  ensureCampaignLocations(assembled);
  const outside = assembled.maps[0];
  const insideId = addBlankLocationMap(assembled, outside, 'Inn common room', {
    grid: { ...outside.grid, cols: 12, rows: 8 },
  });
  const door = {
    version: 5,
    id: 'inn-entrance',
    kind: 'door',
    open: false,
    locked: false,
    building: { ownerMapId: outside.id, structureId: inn.id },
    ends: [
      { mapId: outside.id, side: 'north', offsetFeet: 50, wallFeet: 62, heightFeet: 1.5 },
      { mapId: insideId, side: 'east', offsetFeet: 30, wallFeet: 60, heightFeet: 0 },
    ],
  };
  assembled.logicalPassages = [door];
  const world = CampaignWorld.fromScene(assembled, context);
  expect(
    world.getMapGeometry(outside.id).isSpaceClear({
      min: { x: inn.xFeet - 0.5, y: inn.baseFeet + 0.1, z: inn.zFeet - 0.5 },
      max: { x: inn.xFeet + 0.5, y: inn.baseFeet + 5, z: inn.zFeet + 0.5 },
    })
  ).toBe(false);
  const source = logicalPassageEndpoint(world.getMap(outside.id), door.ends[0]).world;
  const destination = logicalPassageEndpoint(world.getMap(insideId), door.ends[1]).world;
  const porch = { ...source, y: 0.15 };
  expect(() => world.planLogicalPassage(door.id, outside.id, porch)).toThrow(/closed/i);
  world.setDoorState(door.id, { open: true });
  const outward = world.planLogicalPassage(door.id, outside.id, porch);
  expect(outward).toMatchObject({
    targetMapId: insideId,
    costFeet: 5,
  });
  expect(outward.doorwayTurn).toBeCloseTo(-Math.PI / 2);
  const returning = world.planLogicalPassage(door.id, insideId, destination);
  expect(returning).toMatchObject({
    targetMapId: outside.id,
    costFeet: 5,
    targetWorld: { ...source, y: 0.15 },
  });
  expect(returning.doorwayTurn).toBeUndefined();
  expect(returning.targetFacingAngle).toBeCloseTo(-Math.PI / 2);
  expect(returning.doorwayYaw).toBeCloseTo(Math.PI / 2);
  const flyingIn = world.planLogicalPassage(
    door.id,
    outside.id,
    { ...source, y: source.y + 0.2 },
    { travelMode: 'fly' }
  );
  expect(flyingIn.targetMapId).toBe(insideId);
  expect(flyingIn.targetWorld.y).toBeCloseTo(0.2);
  const flyingOut = world.planLogicalPassage(
    door.id,
    insideId,
    { ...destination, y: destination.y + 0.2 },
    { travelMode: 'fly' }
  );
  expect(flyingOut.targetMapId).toBe(outside.id);
  expect(flyingOut.targetWorld.y).toBeCloseTo(0.35);
  expect(() =>
    world.planLogicalPassage(door.id, outside.id, porch, {
      occupants: [{ mapId: insideId, world: destination }],
    })
  ).toThrow(/creature blocks/i);
  const moved = new TerrainEngine(25, 25);
  moved.placeStructure({
    ...inn,
    xFeet: inn.xFeet + 5,
    building: { ...inn.building, interiorMode: 'separate' },
  });
  expect(() =>
    validateConstructionEdit(
      {
        campaignWorld: world,
        campaignMapId: outside.id,
        terrainEngine: engine,
        spatial: { tileWorldSize: 1 },
        placedTokens: [],
      },
      moved.geometry
    )
  ).toThrow(/building with a separate interior/i);
  const invalid = world.save();
  invalid.logicalPassages[0].ends[0].wallFeet += 5;
  expect(() => CampaignWorld.fromScene(invalid, context)).toThrow(/invalid logical/i);
  expect(
    logicalPassageSight(world, { mapId: outside.id, pose: { world: source } }, [
      { id: 'inside', mapId: insideId, pose: { world: destination } },
    ])
  ).toEqual([]);
  expect(() =>
    validatePlayerAssets(
      playerRenderAssets(world, outside.id, { visibleMapIds: new Set([outside.id]) })
    )
  ).not.toThrow();
  expect(decodeScene(encodeScene(world.save(), context), context)).toEqual(world.save());
});

test('the playable inn pilot has a larger common room, stairs and four rooms off a hallway', () => {
  const { scene, context } = fixture();
  scene.terrain.geometry = new TerrainEngine(25, 25).geometry.save();
  const before = JSON.parse(JSON.stringify(scene));
  const prepared = prepareHearthfoldPlayableInnLayout(scene, context);
  expect(scene).toEqual(before);
  const world = CampaignWorld.fromScene(prepared, context);
  const outside = world.getMap('map-main');
  const inn = outside.terrain.geometry.structures.find(({ id }) => id === 'playable-inn');
  expect(inn.lengthFeet).toBeCloseTo(40);
  expect(inn.widthFeet).toBeCloseTo(20);
  const ground = prepared.maps.find(({ name }) => name === 'Inn common room');
  const upper = prepared.maps.find(({ name }) => name === 'Inn guest floor');
  expect(ground.grid).toMatchObject({ cols: 12, rows: 8 });
  expect(upper.grid).toMatchObject({ cols: 12, rows: 8 });
  const geometry = world.getMapGeometry(upper.id);
  const blocked = (x, z) =>
    !geometry.isSpaceClear({
      min: { x: x - 0.25, y: 1, z: z - 0.25 },
      max: { x: x + 0.25, y: 6, z: z + 0.25 },
    });
  for (const x of [22.5, 37.5, 57.5]) expect(blocked(x, 15)).toBe(true);
  for (const x of [27.5, 47.5]) expect(blocked(x, 15)).toBe(false);
  for (const x of [22.5, 37.5, 42.5]) expect(blocked(x, 25)).toBe(true);
  for (const x of [32.5, 52.5]) expect(blocked(x, 25)).toBe(false);
  const stairs = world.getLogicalPassages(ground.id).find(({ kind }) => kind === 'stairs');
  expect(stairs.ends.map(({ mapId }) => mapId)).toEqual([ground.id, upper.id]);
  const entrance = world.getLogicalPassages(outside.id).find(({ version }) => version === 5);
  expect(entrance.ends[1].mapId).toBe(ground.id);
  expect(decodeScene(encodeScene(prepared, context), context)).toEqual(prepared);
});

test('each inn guest room has a working door on the same floor', () => {
  const { scene, context } = fixture();
  scene.terrain.geometry = new TerrainEngine(25, 25).geometry.save();
  const prepared = prepareHearthfoldPlayableInnLayout(scene, context);
  const world = CampaignWorld.fromScene(prepared, context);
  const upper = prepared.maps.find(({ name }) => name === 'Inn guest floor');
  const doors = world.getConnections(upper.id).filter(({ kind }) => kind === 'door');
  expect(doors).toHaveLength(4);
  for (const door of doors) {
    expect(door.open).toBe(false);
    const [first, second] = door.ends.map(({ positionFeet }) => ({
      x: (positionFeet.x * upper.grid.tileWorldSize) / 5,
      y: (positionFeet.y * upper.grid.tileWorldSize) / 5,
      z: (positionFeet.z * upper.grid.tileWorldSize) / 5,
    }));
    expect(() => world.planConnection(door.id, upper.id, first)).toThrow(/closed/i);
    world.setDoorState(door.id, { open: true });
    expect(world.planConnection(door.id, upper.id, first).targetWorld).toEqual(second);
    expect(world.planConnection(door.id, upper.id, second).targetWorld).toEqual(first);
    world.setDoorState(door.id, { open: false });
  }
  const assets = playerRenderAssets(world, upper.id, { visibleMapIds: new Set([upper.id]) });
  expect(assets.doorPanels).toHaveLength(4);
  expect(() => validatePlayerAssets(assets)).not.toThrow();
});

test('the inn keeps timber floors and plaster walls for host and player across biome seeds', () => {
  const { scene, context } = fixture();
  scene.terrain.geometry = new TerrainEngine(25, 25).geometry.save();
  const prepared = prepareHearthfoldPlayableInnLayout(scene, context);
  const floors = prepared.maps.filter(({ name }) =>
    ['Inn common room', 'Inn guest floor'].includes(name)
  );
  for (const map of floors) map.terrain.seed = 5;
  const world = CampaignWorld.fromScene(prepared, context);
  for (const map of floors) {
    expect(getBuildingFloorAppearance(world, map.id).floorMaterial).toBe('timber');
    expect(
      world
        .getExteriorInteriorWalls(map.id)
        .cells.every(({ materialStyle }) => materialStyle === 'plaster')
    ).toBe(true);
    const assets = playerRenderAssets(world, map.id, { visibleMapIds: new Set([map.id]) });
    expect(() => validatePlayerAssets(assets)).not.toThrow();
    const player = new PublicPlayerLocation(assets);
    expect(getBuildingFloorAppearance(player, map.id).floorMaterial).toBe('timber');
    expect(
      player
        .getExteriorInteriorWalls(map.id)
        .cells.every(({ materialStyle }) => materialStyle === 'plaster')
    ).toBe(true);
    const invalid = JSON.parse(JSON.stringify(assets));
    invalid.maps[0].terrain.constructionVariant = -1;
    expect(() => validatePlayerAssets(invalid)).toThrow(/terrain/i);
  }
});

test('the inn upper stair opening occupies one square and still supports travel', () => {
  const { scene, context } = fixture();
  scene.terrain.geometry = new TerrainEngine(25, 25).geometry.save();
  const prepared = prepareHearthfoldPlayableInnLayout(scene, context);
  const world = CampaignWorld.fromScene(prepared, context);
  const upper = prepared.maps.find(({ name }) => name === 'Inn guest floor');
  const stairs = world.getLogicalPassages(upper.id).find(({ kind }) => kind === 'stairs');
  const flight = world.getPlannedStairLayout(stairs.id);
  const upperEnd = stairs.ends.find(({ mapId }) => mapId === upper.id);
  const entry = logicalPassageEndpoint(upper, upperEnd);
  expect(
    (flight.upperOpening.max.x - flight.upperOpening.min.x) *
      (flight.upperOpening.max.z - flight.upperOpening.min.z)
  ).toBeCloseTo(25);
  expect(world.planLogicalPassage(stairs.id, upper.id, entry.world).targetMapId).not.toBe(upper.id);
});

test('ordinary movement from the top of the inn stairs cannot step off into a fall', () => {
  const { scene, context } = fixture();
  scene.terrain.geometry = new TerrainEngine(25, 25).geometry.save();
  const prepared = prepareHearthfoldPlayableInnLayout(scene, context);
  const world = CampaignWorld.fromScene(prepared, context);
  const ground = prepared.maps.find(({ name }) => name === 'Inn common room');
  const stairs = world.getLogicalPassages(ground.id).find(({ kind }) => kind === 'stairs');
  const flight = world.getPlannedStairLayout(stairs.id);
  const top = flight.lowerPath.at(-2);
  const geometry = world.getMapGeometry(ground.id);
  const navigation = navigationGeometry({
    campaignWorld: world,
    campaignMapId: ground.id,
    spatial: { tileWorldSize: ground.grid.tileWorldSize },
    terrainEngine: { geometry },
  });
  const range = buildSurfaceRange({
    geometry: navigation,
    start: {
      gridX: Math.floor(top.x / 5),
      gridY: Math.floor(top.z / 5),
      xFeet: top.x,
      zFeet: top.z,
      heightFeet: top.y,
    },
    speedFeet: 200,
  });
  const unsafeEdges = [...range.tiles].flatMap(([key, cell]) => {
    const previous = range.tiles.get(range.previous.get(key));
    return previous && previous.heightFeet - cell.heightFeet > 2.5
      ? [
          {
            from: [previous.gridX, previous.gridY, previous.heightFeet],
            to: [cell.gridX, cell.gridY, cell.heightFeet],
          },
        ]
      : [];
  });
  expect(unsafeEdges).toEqual([]);
  const bottom = flight.lowerPath[0];
  const descent = getSurfaceRoute(range, Math.floor(bottom.x / 5), Math.floor(bottom.z / 5), {
    heightFeet: 0,
  });
  expect(descent).not.toBeNull();
  let height = top.y;
  for (const step of descent) {
    expect(height - step.heightFeet).toBeLessThanOrEqual(2.5);
    height = step.heightFeet;
  }
  const approach = {
    x: (Math.floor(bottom.x / 5) + 1.5) * ground.grid.tileWorldSize,
    y: 0,
    z: (Math.floor(bottom.z / 5) + 0.5) * ground.grid.tileWorldSize,
  };
  expect(world.planLogicalPassage(stairs.id, ground.id, approach).targetMapId).not.toBe(ground.id);
  const blocked = world.save();
  blocked.maps
    .find(({ id }) => id === ground.id)
    .terrain.geometry.volumes.push({
      id: 'stair-approach-obstacle',
      layerId: 'ground',
      operation: 'add',
      bounds: {
        min: { x: 14.75, y: 2, z: 28.2 },
        max: { x: 15.25, y: 5, z: 28.9 },
      },
    });
  const obstructed = CampaignWorld.fromScene(blocked, context);
  expect(() => obstructed.planLogicalPassage(stairs.id, ground.id, approach)).toThrow(/blocks/i);
});

test('the playable inn stages tavern furnishings and four furnished, reachable guest rooms', async () => {
  const { scene, context } = fixture();
  scene.terrain.geometry = new TerrainEngine(25, 25).geometry.save();
  const model = new three.Group();
  model.scale.setScalar(0.5);
  model.add(new three.Mesh(new three.BoxGeometry(1, 1, 1), new three.MeshBasicMaterial()));
  const gameManager = {
    modelAssetCache: { getModel: async () => model.clone(true) },
    spatial: { tileWorldSize: 1, elevationUnit: 0.3, gridToWorld: (x, z) => ({ x, y: 0, z }) },
    threeSceneManager: { three },
  };
  const prepared = await prepareHearthfoldPlayableInn(scene, context, gameManager);
  const ground = prepared.maps.find(({ name }) => name === 'Inn common room');
  const upper = prepared.maps.find(({ name }) => name === 'Inn guest floor');
  expect(ground.terrain.placeables.map(({ modelKey }) => modelKey)).toContain(
    HEARTHFOLD_TAVERN_KIT.mugs
  );
  expect(ground.terrain.placeables.map(({ modelKey }) => modelKey)).toContain(
    HEARTHFOLD_TOWNHOUSE_KIT.stairs
  );
  const beds = upper.terrain.placeables.filter(({ modelKey }) =>
    [HEARTHFOLD_COTTAGE_KIT.bed, HEARTHFOLD_TOWNHOUSE_KIT.bed, HEARTHFOLD_INN_KIT.bunkBed].includes(
      modelKey
    )
  );
  expect(beds).toHaveLength(5);
  expect(new Set(beds.map(({ modelKey }) => modelKey)).size).toBe(3);
  for (const bed of beds) {
    const zFeet = 5 * (bed.gridY + 0.5 + bed.gridOffsetY);
    expect(zFeet <= 5 || zFeet >= 35).toBe(true);
  }
  const desk = upper.terrain.placeables.find(
    ({ modelKey }) => modelKey === HEARTHFOLD_TOWNHOUSE_KIT.desk
  );
  const chairs = upper.terrain.placeables.filter(
    ({ modelKey }) => modelKey === HEARTHFOLD_INN_KIT.paddedChair
  );
  expect(chairs).toHaveLength(2);
  const position = (item) => ({
    x: 5 * (item.gridX + 0.5 + item.gridOffsetX),
    z: 5 * (item.gridY + 0.5 + item.gridOffsetY),
  });
  const facing = (item, target) => {
    const from = position(item);
    return (
      Math.sin(item.angleRadians) * (target.x - from.x) +
      Math.cos(item.angleRadians) * (target.z - from.z)
    );
  };
  const shelf = ground.terrain.placeables.find(
    ({ modelKey }) => modelKey === HEARTHFOLD_VILLAGE_SHOP_KIT.shelves
  );
  expect(facing(shelf, { x: 30, z: 12 })).toBeGreaterThan(0);
  const windowsFor = (map) =>
    map.terrain.placeables.filter(
      ({ modelKey }) => modelKey === HEARTHFOLD_TAVERN_KIT.interiorWindow
    );
  const groundWindows = windowsFor(ground);
  const upperWindows = windowsFor(upper);
  expect(groundWindows.length).toBeGreaterThan(0);
  for (const [side, minX, maxX] of [
    ['north', 20, 35],
    ['north', 35, 60],
    ['south', 20, 40],
    ['south', 40, 60],
  ]) {
    expect(
      upperWindows.some((window) => {
        const { x, z } = position(window);
        return x > minX && x < maxX && (side === 'north' ? z < 2 : z > 38);
      })
    ).toBe(true);
  }
  const inn = prepared.maps[0].terrain.geometry.structures.find(({ id }) => id === 'playable-inn');
  const facadeWindows = hearthfoldBuildingModules(inn).filter(({ modelKey }) =>
    [HEARTHFOLD_HERBALIST_KIT.windowWall, HEARTHFOLD_COTTAGE_KIT.windowWall].includes(modelKey)
  );
  for (const [floor, map, windows] of [
    [0, ground, groundWindows],
    [1, upper, upperWindows],
  ]) {
    const exterior = facadeWindows.filter(
      ({ positionFeet }) => Math.abs(positionFeet.y - 10 * floor) < 1e-6
    );
    for (const part of exterior) {
      const { side, positionFeet: anchor, angleRadians } = part;
      const center = {
        x: anchor.x + (10 / 3) * Math.cos(angleRadians),
        z: anchor.z - (10 / 3) * Math.sin(angleRadians),
      };
      const along =
        side === 'north' || side === 'south'
          ? ((center.x + inn.lengthFeet / 2) / inn.lengthFeet) * map.grid.cols * 5
          : ((center.z + (floor ? inn.widthFeet : inn.widthFeet - 20 / 3) / 2) /
              (floor ? inn.widthFeet : inn.widthFeet - 20 / 3)) *
            map.grid.rows *
            5;
      expect(
        windows.some((window) => {
          const point = position(window);
          const onSide =
            side === 'north'
              ? point.z < 2
              : side === 'south'
                ? point.z > 38
                : side === 'east'
                  ? point.x > 58
                  : point.x < 2;
          return (
            onSide &&
            Math.abs((side === 'north' || side === 'south' ? point.x : point.z) - along) <
              2.5 + 1e-6
          );
        })
      ).toBe(true);
    }
  }
  const deskChair = chairs.find((chair) => position(chair).z < 20);
  const roomChair = chairs.find((chair) => position(chair).z > 20);
  expect(facing(desk, position(deskChair))).toBeGreaterThan(0);
  expect(facing(deskChair, position(desk))).toBeGreaterThan(0);
  expect(facing(roomChair, { x: 30, z: 32.5 })).toBeGreaterThan(0);
  expect(
    upper.terrain.placeables.filter(({ modelKey }) => modelKey === HEARTHFOLD_INN_KIT.doorFrame)
  ).toHaveLength(4);
  expect(
    upper.terrain.placeables.filter(({ modelKey }) => modelKey === HEARTHFOLD_COTTAGE_KIT.floor)
      .length
  ).toBeGreaterThan(40);
  const world = CampaignWorld.fromScene(prepared, context);
  for (const door of world.getConnections(upper.id)) world.setDoorState(door.id, { open: true });
  const stairs = world.getLogicalPassages(ground.id).find(({ kind }) => kind === 'stairs');
  const flight = world.getPlannedStairLayout(stairs.id);
  const lower = logicalStairLowerEntry(ground, flight, 0).world;
  const upperEnd = stairs.ends.find(({ mapId }) => mapId === upper.id);
  const higher = logicalPassageEndpoint(upper, upperEnd).world;
  expect(world.planLogicalPassage(stairs.id, ground.id, lower)).toMatchObject({
    targetMapId: upper.id,
    costFeet: 20,
  });
  expect(world.planLogicalPassage(stairs.id, upper.id, higher).targetMapId).toBe(ground.id);
  const range = buildSurfaceRange({
    geometry: navigationGeometry({
      campaignWorld: world,
      campaignMapId: upper.id,
      spatial: { tileWorldSize: upper.grid.tileWorldSize },
      terrainEngine: { geometry: world.getMapGeometry(upper.id) },
    }),
    start: {
      gridX: Math.floor(higher.x / upper.grid.tileWorldSize),
      gridY: Math.floor(higher.z / upper.grid.tileWorldSize),
      heightFeet: 0,
    },
    speedFeet: 200,
    isOccupied: (x, z) => {
      const tile = upper.grid.tileWorldSize;
      const bounds = {
        min: { x: (x + 0.4) * tile, y: 0.01 * tile, z: (z + 0.4) * tile },
        max: { x: (x + 0.6) * tile, y: tile, z: (z + 0.6) * tile },
      };
      return upper.terrain.coverBounds.some((cover) => boundsIntersectSolid(bounds, cover, 0));
    },
  });
  for (const [x, z] of [
    [5, 2],
    [9, 2],
    [6, 5],
    [10, 5],
  ])
    expect(getSurfaceRoute(range, x, z, { heightFeet: 0 })).not.toBeNull();
  const playerView = playerRenderAssets(world, upper.id, { visibleMapIds: new Set([upper.id]) });
  expect(upper.terrain.geometry.structures).toHaveLength(10);
  expect(
    upper.terrain.geometry.structures.every(
      ({ kind, appearance }) => kind === 'wall' && !appearance.facadeModelKey
    )
  ).toBe(true);
  expect(playerView.maps[0].terrain.geometry.structures).toBeUndefined();
  const stairView = playerView.logicalPassages.find(({ id }) => id === stairs.id);
  const relief = stairView.stairRelief;
  const bottom = Math.min(...relief.materials.map((_, index) => relief.positions[index * 3 + 1]));
  const raisedMaterials = relief.materials.filter(
    (_, index) => relief.positions[index * 3 + 1] > bottom + 1e-4
  );
  expect(new Set(raisedMaterials)).toContain(CONSTRUCTION_MATERIALS.timber);
  validatePlayerAssets(playerView);
  const forged = JSON.parse(JSON.stringify(playerView));
  forged.maps[0].terrain.geometry.structures = [
    { ...upper.terrain.geometry.structures[0], name: 'Private authoring metadata' },
  ];
  expect(() => validatePlayerAssets(forged)).toThrow(/public interior wall/i);
  expect(decodeScene(encodeScene(prepared, context), context)).toEqual(prepared);
});

test('a custom building entrance stays aligned with its physical opening and connected floor', () => {
  const { scene, context } = fixture();
  const engine = new TerrainEngine(25, 25);
  const entryDoor = { u: 31 / 60, widthFeet: 10 / 3, heightFeet: 7 };
  engine.placeStructure({
    id: 'cottage',
    kind: 'building',
    xFeet: 60,
    zFeet: 60,
    baseFeet: 1.5,
    heightFeet: 10,
    lengthFeet: 20,
    widthFeet: 20,
    building: { roof: 'gable', roofRiseFeet: 10, autoWindows: false, stairs: false, entryDoor },
  });
  scene.terrain.geometry = engine.geometry.save();
  const assembled = reconcileBuildingScene(scene, context);
  const world = CampaignWorld.fromScene(assembled, context);
  const spec = world.getMapGeometry('map-main').getStructures()[0];
  const aperture = buildingWallApertures(spec).find(
    ({ side, bottom }) => side === 'south' && bottom === 0
  );
  const opening = world.getMapGeometry('map-main').getVolume('cottage-entry-door');
  const center = spec.xFeet + (entryDoor.u - 0.5) * spec.lengthFeet;
  expect(aperture).toMatchObject({
    u: entryDoor.u,
    widthFeet: entryDoor.widthFeet,
    bottom: 0,
    top: entryDoor.heightFeet,
  });
  expect(opening.bounds.min.x).toBeCloseTo(center - entryDoor.widthFeet / 2);
  expect(opening.bounds.max.x).toBeCloseTo(center + entryDoor.widthFeet / 2);
  expect(opening.bounds.max.y).toBeCloseTo(spec.baseFeet + entryDoor.heightFeet);
  const connection = world.getConnections().find(({ building }) => building?.kind === 'entry');
  expect(connection.ends[0].positionFeet.x).toBeCloseTo(center);
  world.setDoorState(connection.id, { open: true });
  const point = connection.ends[0].positionFeet;
  expect(
    world.planConnection(connection.id, 'map-main', {
      x: point.x / 5,
      y: point.y / 5,
      z: point.z / 5,
    }).targetMapId
  ).toBe(connection.ends[1].mapId);
  expect(decodeScene(encodeScene(world.save(), context), context)).toEqual(world.save());
});

test('invalid custom building entrances are rejected', () => {
  const engine = new TerrainEngine(25, 25);
  const building = {
    id: 'cottage',
    kind: 'building',
    xFeet: 60,
    zFeet: 60,
    heightFeet: 10,
    lengthFeet: 20,
    widthFeet: 20,
  };
  for (const entryDoor of [
    { u: 0, widthFeet: 3, heightFeet: 7 },
    { u: 0.5, widthFeet: 0, heightFeet: 7 },
    { u: 0.5, widthFeet: 3, heightFeet: 10 },
    { u: 0.5, widthFeet: 3, heightFeet: 7, extra: true },
  ])
    expect(() => engine.placeStructure({ ...building, building: { entryDoor } })).toThrow(
      /entrance/i
    );
});

test('player cottage presentation exposes only visible map modules, not private building records', () => {
  const { scene, context } = fixture();
  const engine = new TerrainEngine(25, 25);
  engine.placeStructure(
    createHearthfoldCottage({ id: 'native', xFeet: 60, zFeet: 60, baseFeet: 1.5 })
  );
  scene.terrain.geometry = engine.geometry.save();
  const world = CampaignWorld.fromScene(reconcileBuildingScene(scene, context), context);
  const floor = world.listMaps().find((map) => world.getMap(map.id).building);
  const exterior = playerRenderAssets(world, 'map-main', { visibleMapIds: new Set(['map-main']) });
  validatePlayerAssets(exterior);
  expect(exterior.maps).toHaveLength(1);
  expect(
    exterior.maps[0].terrain.placeables.some(
      ({ modelKey }) => modelKey === HEARTHFOLD_COTTAGE_KIT.gable
    )
  ).toBe(true);
  expect(exterior.maps[0].terrain.geometry.structures).toBeUndefined();
  const inside = playerRenderAssets(world, floor.id, { visibleMapIds: new Set([floor.id]) });
  validatePlayerAssets(inside);
  expect(inside.maps).toHaveLength(1);
  const models = inside.maps[0].terrain.placeables.map(({ modelKey }) => modelKey);
  expect(models.filter((key) => key === HEARTHFOLD_COTTAGE_KIT.floor)).toHaveLength(9);
  expect(models).toContain(HEARTHFOLD_COTTAGE_KIT.doorWall);
  expect(models).not.toContain(HEARTHFOLD_COTTAGE_KIT.gable);
  expect(inside.maps[0]).not.toHaveProperty('building');
  expect(inside.maps[0].floorContext.cottageShellId).toBeUndefined();
  const connected = playerRenderAssets(world, floor.id, {
    visibleMapIds: new Set(['map-main', floor.id]),
  });
  validatePlayerAssets(connected);
  expect(connected.maps.find(({ id }) => id === floor.id).floorContext.cottageShellId).toBe(
    'native-shell'
  );
  const forged = JSON.parse(JSON.stringify(connected));
  forged.maps.find(({ id }) => id === floor.id).floorContext.cottageShellId = 'missing-shell';
  expect(() => validatePlayerAssets(forged)).toThrow(/invalid/i);
});

test.each([0, Math.PI / 2])(
  'the cottage door fits and hinges at orientation %s',
  (angleRadians) => {
    const { scene, context } = fixture();
    const engine = new TerrainEngine(25, 25);
    engine.placeStructure(
      createHearthfoldCottage({
        id: 'native',
        xFeet: 60,
        zFeet: 60,
        baseFeet: 1.5,
        angleRadians,
      })
    );
    scene.terrain.geometry = engine.geometry.save();
    const world = CampaignWorld.fromScene(reconcileBuildingScene(scene, context), context);
    const connection = world.getConnections().find(({ building }) => building?.kind === 'entry');
    const [closed] = doorLeafCells(world, connection, { open: false });
    const [open] = doorLeafCells(world, connection, { open: true });
    const opening = volumeCell(world.getMapGeometry('map-main').getVolume('native-entry-door'));
    const project = (cell) =>
      cell.faces.flatMap(({ vertices }) =>
        vertices.map((point) => point.x * closed.doorNormal.x + point.z * closed.doorNormal.z)
      );
    const closedPoints = project(closed);
    expect(Math.min(...closedPoints)).toBeCloseTo(Math.min(...project(opening)));
    expect(Math.min(...project(open))).toBeCloseTo(
      (Math.min(...closedPoints) + Math.max(...closedPoints)) / 2
    );
  }
);

test('the townhouse stair connects both furnished-floor elevations in either direction', () => {
  const { scene, context } = fixture();
  const engine = new TerrainEngine(25, 25);
  engine.placeStructure(
    createHearthfoldTownhouse({ id: 'townhouse', xFeet: 60, zFeet: 60, baseFeet: 1.5 })
  );
  scene.terrain.geometry = engine.geometry.save();
  const assembled = reconcileBuildingScene(scene, context);
  const world = CampaignWorld.fromScene(assembled, context);
  const floors = assembled.maps.filter((map) => map.building?.structureId === 'townhouse');
  expect(floors.map((map) => map.building.floor)).toEqual([0, 1]);
  const stairs = world.getConnections().find(({ building }) => building?.kind === 'stairs');
  expect(stairs.feature.volumeIds).toHaveLength(15);
  for (const [index, end] of stairs.ends.entries()) {
    const map = world.getMap(end.mapId);
    const point = end.positionFeet;
    const plan = world.planConnection(stairs.id, end.mapId, {
      x: (point.x * map.grid.tileWorldSize) / 5,
      y: (point.y * map.grid.tileWorldSize) / 5,
      z: (point.z * map.grid.tileWorldSize) / 5,
    });
    expect(plan.targetMapId).toBe(stairs.ends[1 - index].mapId);
    expect(plan.routeFeet.length).toBeGreaterThan(10);
  }
  const upper = floors.find((map) => map.building.floor === 1);
  expect(upper.terrain.geometry.volumes.some(({ id }) => id === `${upper.id}:auto:stairwell`)).toBe(
    true
  );
  const floorGeometry = world.getMapGeometry(upper.id);
  const support = (x, z) =>
    floorGeometry.findSupport(x + upper.building.offsetX, z + upper.building.offsetZ, {
      belowFeet: 0.1,
    });
  expect(support(23, 7)).toBeNull();
  expect(support(19, 7).heightFeet).toBeCloseTo(0);
  expect(support(23, 16).heightFeet).toBeCloseTo(0);
  expect(decodeScene(encodeScene(world.save(), context), context)).toEqual(world.save());
});

test('the townhouse upper floor publishes its native interior without exposing its hidden owner', () => {
  const { scene, context } = fixture();
  const engine = new TerrainEngine(25, 25);
  engine.placeStructure(
    createHearthfoldTownhouse({ id: 'townhouse', xFeet: 60, zFeet: 60, baseFeet: 1.5 })
  );
  scene.terrain.geometry = engine.geometry.save();
  const world = CampaignWorld.fromScene(reconcileBuildingScene(scene, context), context);
  const upper = world.listMaps().find(({ id }) => world.getMap(id).building?.floor === 1);
  const isolated = playerRenderAssets(world, upper.id, { visibleMapIds: new Set([upper.id]) });
  validatePlayerAssets(isolated);
  expect(isolated.maps).toHaveLength(1);
  const floor = isolated.maps[0];
  const models = floor.terrain.placeables.map(({ modelKey }) => modelKey);
  expect(models).toContain(HEARTHFOLD_TOWNHOUSE_KIT.stairs);
  expect(models.filter((key) => key === HEARTHFOLD_COTTAGE_KIT.floor)).toHaveLength(10);
  expect(models).toContain(HEARTHFOLD_COTTAGE_KIT.windowWall);
  expect(models).not.toContain(HEARTHFOLD_TOWNHOUSE_KIT.doorWall);
  expect(floor).not.toHaveProperty('building');
  expect(floor.floorContext.cottageShellId).toBeUndefined();
  const connected = playerRenderAssets(world, upper.id, {
    visibleMapIds: new Set(['map-main', upper.id]),
  });
  validatePlayerAssets(connected);
  expect(connected.maps.find(({ id }) => id === upper.id).floorContext.cottageShellId).toBe(
    'townhouse-shell'
  );
  expect(
    connected.maps
      .find(({ id }) => id === upper.id)
      .terrain.placeables.map(({ modelKey }) => modelKey)
  ).toContain(HEARTHFOLD_TOWNHOUSE_KIT.doorWall);
});

test.each([0, Math.PI / 2, Math.PI, -Math.PI / 2])(
  'the open smithy has two usable entrances and physical fixtures at rotation %s',
  (angleRadians) => {
    const { scene, context } = fixture();
    const engine = new TerrainEngine(25, 25);
    engine.placeStructure(
      createHearthfoldSmithy({ id: 'smithy', xFeet: 60, zFeet: 60, baseFeet: 8 / 15, angleRadians })
    );
    scene.terrain.geometry = engine.geometry.save();
    const assembled = reconcileBuildingScene(scene, context);
    const world = CampaignWorld.fromScene(assembled, context);
    const floor = assembled.maps.find((map) => map.building?.structureId === 'smithy');
    const entrances = world.getConnections().filter(({ building }) => building?.kind === 'entry');
    expect(entrances).toHaveLength(2);
    for (const entrance of entrances) {
      expect(entrance.kind).toBe('opening');
      for (const [index, end] of entrance.ends.entries()) {
        const map = world.getMap(end.mapId);
        const point = end.positionFeet;
        const plan = world.planConnection(entrance.id, end.mapId, {
          x: (point.x * map.grid.tileWorldSize) / 5,
          y: (point.y * map.grid.tileWorldSize) / 5,
          z: (point.z * map.grid.tileWorldSize) / 5,
        });
        expect(plan.targetMapId).toBe(entrance.ends[1 - index].mapId);
      }
      const outside = entrance.ends[0];
      const gridX = Math.floor(outside.positionFeet.x / 5);
      const gridY = Math.floor(outside.positionFeet.z / 5);
      const reachable = [];
      for (let x = gridX - 1; x <= gridX + 1; x++)
        for (let z = gridY - 1; z <= gridY + 1; z++) {
          try {
            const plan = world.planConnection(entrance.id, outside.mapId, {
              x: x + 0.5,
              y: 0,
              z: z + 0.5,
            });
            if (plan.targetMapId === floor.id) reachable.push([x, z]);
          } catch (error) {
            if (!(error instanceof ConnectionUnavailableError)) throw error;
          }
        }
      expect(reachable.length).toBeGreaterThan(0);
    }
    expect(
      floor.terrain.geometry.volumes.filter(({ id }) => id.includes(':auto:smithy-fixture-'))
    ).toHaveLength(7);
    expect(decodeScene(encodeScene(world.save(), context), context)).toEqual(world.save());
  }
);

test('the smithy publishes only the visible floor and its roofless workshop models', () => {
  const { scene, context } = fixture();
  const engine = new TerrainEngine(25, 25);
  engine.placeStructure(
    createHearthfoldSmithy({ id: 'smithy', xFeet: 60, zFeet: 60, baseFeet: 8 / 15 })
  );
  scene.terrain.geometry = engine.geometry.save();
  const world = CampaignWorld.fromScene(reconcileBuildingScene(scene, context), context);
  const floor = world
    .listMaps()
    .find(({ id }) => world.getMap(id).building?.structureId === 'smithy');
  const isolated = playerRenderAssets(world, floor.id, { visibleMapIds: new Set([floor.id]) });
  validatePlayerAssets(isolated);
  expect(isolated.maps).toHaveLength(1);
  const rendered = isolated.maps[0];
  const models = rendered.terrain.placeables.map(({ modelKey }) => modelKey);
  expect(models).toEqual(
    expect.arrayContaining([HEARTHFOLD_SMITHY_KIT.base, HEARTHFOLD_SMITHY_KIT.quench])
  );
  expect(models).not.toContain(HEARTHFOLD_SMITHY_KIT.roof);
  expect(rendered).not.toHaveProperty('building');
  expect(rendered.floorContext.cottageShellId).toBeUndefined();
  const connected = playerRenderAssets(world, floor.id, {
    visibleMapIds: new Set(['map-main', floor.id]),
  });
  validatePlayerAssets(connected);
  expect(connected.maps.find(({ id }) => id === floor.id).floorContext.cottageShellId).toBe(
    'smithy-shell'
  );
});

test('a cottage cannot be saved where its chimney modules fall outside the map', () => {
  const { scene, context } = fixture();
  const engine = new TerrainEngine(25, 25);
  engine.placeStructure(
    createHearthfoldCottage({ id: 'edge-cottage', xFeet: 60, zFeet: 10, baseFeet: 1.5 })
  );
  scene.terrain.geometry = engine.geometry.save();
  expect(() => reconcileBuildingScene(scene, context)).toThrow(/cottage model must fit/i);
});

test('furnishings are staged with cover and survive the cottage scene round trip', async () => {
  const { scene, context } = fixture();
  scene.terrain.geometry = new TerrainEngine(25, 25).geometry.save();
  const model = new three.Group();
  model.scale.setScalar(0.5);
  model.add(new three.Mesh(new three.BoxGeometry(1, 1, 1), new three.MeshBasicMaterial()));
  const gameManager = {
    modelAssetCache: { getModel: async () => model.clone(true) },
    spatial: { tileWorldSize: 1, elevationUnit: 0.3, gridToWorld: (x, z) => ({ x, y: 0, z }) },
    threeSceneManager: { three },
  };
  const prepared = await prepareHearthfoldCottagePilot(scene, context, gameManager);
  const floor = prepared.maps.find((map) => map.building);
  expect(floor.terrain.placeables).toHaveLength(6);
  expect(floor.terrain.coverBounds).toHaveLength(5);
  expect(floor.terrain.sceneryVisibility.models).toHaveLength(6);
  expect(decodeScene(encodeScene(prepared, context), context)).toEqual(prepared);
  await expect(
    prepareHearthfoldCottagePilot(scene, context, {
      ...gameManager,
      modelAssetCache: { getModel: async () => null },
    })
  ).rejects.toThrow(/missing construction models/i);
});

test.each([0, Math.PI / 2, Math.PI, -Math.PI / 2])(
  'the wide carpenter entrance is an open, traversable connection at rotation %s',
  (angleRadians) => {
    const { scene, context } = fixture();
    const engine = new TerrainEngine(25, 25);
    engine.placeStructure(
      createHearthfoldCarpenter({
        id: 'carpenter',
        xFeet: 60,
        zFeet: 60,
        baseFeet: 1.5,
        angleRadians,
      })
    );
    scene.terrain.geometry = engine.geometry.save();
    const world = CampaignWorld.fromScene(reconcileBuildingScene(scene, context), context);
    const entry = world
      .getConnections()
      .find(({ building }) => building?.structureId === 'carpenter');
    expect(entry.kind).toBe('opening');
    for (const [index, end] of entry.ends.entries()) {
      const map = world.getMap(end.mapId);
      const point = end.positionFeet;
      const plan = world.planConnection(entry.id, end.mapId, {
        x: (point.x * map.grid.tileWorldSize) / 5,
        y: (point.y * map.grid.tileWorldSize) / 5,
        z: (point.z * map.grid.tileWorldSize) / 5,
      });
      expect(plan.targetMapId).toBe(entry.ends[1 - index].mapId);
    }
    expect(decodeScene(encodeScene(world.save(), context), context)).toEqual(world.save());
  }
);

test.each([0, 1, 2, 3])(
  'the merchant stairs and chapel entrance remain usable after %i quarter turns',
  (turn) => {
    for (const [create, baseFeet, kind] of [
      [createHearthfoldMerchantResidence, 1.5, 'stairs'],
      [createHearthfoldChapel, 2 / 3, 'entry'],
    ]) {
      const { scene, context } = fixture();
      const engine = new TerrainEngine(25, 25);
      engine.placeStructure(
        create({
          id: 'rotated-landmark',
          xFeet: 60,
          zFeet: 60,
          baseFeet,
          angleRadians: (turn * Math.PI) / 2,
        })
      );
      scene.terrain.geometry = engine.geometry.save();
      const assembled = reconcileBuildingScene(scene, context);
      const world = CampaignWorld.fromScene(assembled, context);
      const connection = world
        .getConnections()
        .find(
          ({ building }) => building?.structureId === 'rotated-landmark' && building.kind === kind
        );
      if (connection.kind === 'door') world.setDoorState(connection.id, { open: true });
      for (const [index, end] of connection.ends.entries()) {
        const map = world.getMap(end.mapId),
          point = end.positionFeet;
        const plan = world.planConnection(connection.id, end.mapId, {
          x: (point.x * map.grid.tileWorldSize) / 5,
          y: (point.y * map.grid.tileWorldSize) / 5,
          z: (point.z * map.grid.tileWorldSize) / 5,
        });
        expect(plan.targetMapId).toBe(connection.ends[1 - index].mapId);
      }
    }
  }
);

test.each(['flat', 'gable', 'hipped', 'conical', 'domed', 'none'])(
  '%s roofs are physical geometry above storeys, not an extra floor',
  (roof) => {
    const { scene, context } = fixture(roof);
    const assembled = reconcileBuildingScene(scene, context);
    const world = CampaignWorld.fromScene(assembled, context);
    expect(assembled.maps.filter((map) => map.building)).toHaveLength(3);
    const support = world.findSupportBelow(
      roof === 'none' ? { x: 70, y: 50, z: 67.5 } : { x: 60, y: 50, z: 60 }
    );
    expect(support.positionFeet.y).toBeCloseTo(roof === 'none' ? 20 : roof === 'flat' ? 30 : 35);
  }
);

test('wall-attached balconies add a real supported platform, railing and door to the selected upper floor', () => {
  const { engine, scene, context } = fixture();
  const spec = engine.geometry.getStructures()[0];
  engine.resizeStructure('house', {
    building: {
      ...spec.building,
      balconies: [
        { id: 'balcony-1', floor: 1, side: 'south', u: 0.5, widthFeet: 10, depthFeet: 5 },
      ],
    },
  });
  scene.terrain.geometry = engine.geometry.save();
  const assembled = reconcileBuildingScene(scene, context);
  const world = CampaignWorld.fromScene(assembled, context);
  const balcony = assembled.connections.find(
    (connection) => connection.building?.kind === 'balcony'
  );
  expect(balcony.kind).toBe('door');
  const outside = balcony.ends.find((end) => end.mapId === 'map-main');
  expect(
    world.findSupportBelow({ x: outside.positionFeet.x, y: 11, z: outside.positionFeet.z })
      .positionFeet.y
  ).toBe(10);
  const floor = assembled.maps.find((map) => map.id === balcony.ends[1].mapId);
  expect(floor.building.floor).toBe(1);
});

test('resizing preserves manual interior edits and floor identities instead of recreating an empty interior', () => {
  const { engine, scene, context } = fixture();
  const assembled = reconcileBuildingScene(scene, context);
  const floor = assembled.maps.find((map) => map.building?.floor === 1);
  floor.terrain.heights[4][4] = 1;
  engine.resizeStructure('house', { lengthFeet: 35 });
  assembled.maps[0].terrain.geometry = engine.geometry.save();
  const next = reconcileBuildingScene(assembled, context);
  const restored = next.maps.find((map) => map.id === floor.id);
  expect(restored).toBeDefined();
  expect(restored.terrain.heights.flat()).toContain(1);
  expect(next.maps.filter((map) => map.building)).toHaveLength(3);
});

test('rotating a building preserves offset scenery positions and orientations', () => {
  const { engine, scene, context } = fixture();
  const assembled = reconcileBuildingScene(scene, context);
  const floor = assembled.maps.find((map) => map.building?.floor === 1);
  const formation = {
    type: 'plant',
    modelKey: 'source-cave-stalagmite',
    gridX: 3,
    gridY: 2,
    gridOffsetX: 0.12,
    gridOffsetY: -0.17,
    angleRadians: Math.PI / 2,
    persistedScale: { x: 0.4, y: 1, z: 0.4 },
  };
  floor.terrain.placeables.push(formation);
  const position = (map, item) =>
    mapFeetToCampaign(map, {
      x: (item.gridX + 0.5 + item.gridOffsetX) * 5,
      y: 0,
      z: (item.gridY + 0.5 + item.gridOffsetY) * 5,
    });
  const before = position(floor, formation);
  const beforeAngle = formation.angleRadians + (floor.quarterTurns * Math.PI) / 2;
  engine.resizeStructure('house', { angleRadians: Math.PI / 2 });
  assembled.maps[0].terrain.geometry = engine.geometry.save();
  const next = reconcileBuildingScene(assembled, context);
  const rotated = next.maps.find((map) => map.id === floor.id);
  const saved = rotated.terrain.placeables[0];
  const after = position(rotated, saved);
  expect(after.x).toBeCloseTo(before.x);
  expect(after.z).toBeCloseTo(before.z);
  expect(saved.angleRadians + (rotated.quarterTurns * Math.PI) / 2).toBeCloseTo(beforeAngle);
});

test('building doors start closed and resizing preserves their open and locked states', () => {
  const { engine, scene, context } = fixture();
  const assembled = reconcileBuildingScene(scene, context);
  const world = CampaignWorld.fromScene(assembled, context);
  const door = world.getConnections().find((connection) => connection.kind === 'door');
  expect(door).toMatchObject({ open: false, locked: false });
  world.setDoorState(door.id, { locked: true });
  const saved = world.save();
  engine.resizeStructure('house', { lengthFeet: 35 });
  saved.maps[0].terrain.geometry = engine.geometry.save();
  const resized = reconcileBuildingScene(saved, context);
  expect(resized.connections.find((connection) => connection.id === door.id)).toMatchObject({
    open: false,
    locked: true,
  });
});

test('stretching reframes a saved interior camera even when the building has no creatures', () => {
  const { engine, scene, context } = fixture();
  const assembled = reconcileBuildingScene(scene, context),
    floor = assembled.maps.find((map) => map.building?.floor === 1);
  const camera = { ...assembled.view.camera, target: { x: 5.5, y: 1, z: 4.5 } };
  assembled.view.cameras = [{ mapId: floor.id, camera }];
  const before = CampaignWorld.fromScene(assembled, context).toCampaignPosition(
    floor.id,
    camera.target
  );
  engine.resizeStructure('house', { lengthFeet: 35 });
  assembled.maps[0].terrain.geometry = engine.geometry.save();
  const next = reconcileBuildingScene(assembled, context),
    saved = next.view.cameras.find((entry) => entry.mapId === floor.id);
  expect(
    CampaignWorld.fromScene(next, context).toCampaignPosition(floor.id, saved.camera.target)
  ).toEqual(before);
});

test('compound floor restoration also restores its saved camera without applying the frame shift twice', () => {
  const { engine, scene, context } = fixture();
  const assembled = reconcileBuildingScene(scene, context),
    floor = assembled.maps.find((map) => map.building?.floor === 2);
  const cameras = [
    { mapId: floor.id, camera: { ...assembled.view.camera, target: { x: 4, y: 1, z: 4 } } },
  ];
  assembled.view.cameras = cameras;
  const archive = captureBuildingContext(assembled, 'map-main');
  engine.resizeStructure('house', { heightFeet: 10 });
  assembled.maps[0].terrain.geometry = engine.geometry.save();
  const removed = reconcileBuildingScene(assembled, context);
  expect(removed.view.cameras).toEqual([]);
  engine.undo();
  removed.maps[0].terrain.geometry = engine.geometry.save();
  const restored = reconcileBuildingScene(removed, context, {
    ownerMapId: 'map-main',
    restoreContext: archive,
  });
  expect(restored.view.cameras).toEqual(cameras);
});

test.each(['building', 'turret'])(
  '%s windows use real upper-floor five-foot climb crossings',
  (kind) => {
    const { scene, context } = fixture(kind === 'turret' ? 'conical' : 'gable', kind);
    const assembled = reconcileBuildingScene(scene, context),
      world = CampaignWorld.fromScene(assembled, context);
    const window = assembled.connections.find(
      (connection) => connection.kind === 'window' && connection.building.floor === 2
    );
    const inside = window.ends[1],
      map = world.getMap(inside.mapId),
      scale = map.grid.tileWorldSize / 5;
    const out = world.planConnection(window.id, inside.mapId, {
      x: inside.positionFeet.x * scale,
      y: 0,
      z: inside.positionFeet.z * scale,
    });
    expect(out.costFeet).toBe(5);
    expect(['grip', 'ledge']).toContain(out.targetPose.kind);
    const back = world.planConnection(
      window.id,
      'map-main',
      out.targetWorld,
      out.targetPose.kind === 'grip'
        ? { surfaceGrip: out.targetPose.grip }
        : { openingHold: window.id }
    );
    expect(back.costFeet).toBe(5);
    expect(back.targetMapId).toBe(inside.mapId);
  }
);

test('a partially approached staircase can finish from its real tread without returning to the foot', () => {
  const { scene, context } = fixture();
  const assembled = reconcileBuildingScene(scene, context),
    world = CampaignWorld.fromScene(assembled, context);
  const stairs = assembled.connections.find((connection) => connection.kind === 'stairs');
  const map = world.getMap(stairs.ends[0].mapId),
    ref = map.building,
    unit = map.grid.tileWorldSize / 5;
  const plan = world.planConnection(stairs.id, map.id, {
    x: (ref.offsetX + 7.5) * unit,
    y: 2.5 * unit,
    z: (ref.offsetZ + 7.5) * unit,
  });
  expect(plan.costFeet).toBeLessThanOrEqual(30 + 1e-6);
  expect(plan.targetMapId).toBe(stairs.ends[1].mapId);
});

test.each(['town', 'city', 'castle', 'ruinedTown', 'ruinedUrban', 'ruinedCastle'])(
  '%s generation produces complete bounded assemblies with usable entrances and stairs',
  (biome) => {
    const { engine, scene, context } = fixture();
    engine.removeStructure('house');
    engine.generateBiomeElevation(biome, { seed: 42 });
    scene.terrain.heights = engine.save().heights;
    scene.terrain.geometry = engine.geometry.save();
    const assembled = reconcileBuildingScene(scene, context),
      world = CampaignWorld.fromScene(assembled, context);
    const buildings = engine.geometry.getStructures().filter((spec) => spec.building);
    expect(buildings.length).toBeGreaterThan(0);
    expect(assembled.maps.length).toBe(
      1 + buildings.reduce((count, spec) => count + buildingLevels(spec).length, 0)
    );

    expect(assembled.maps.length).toBeLessThanOrEqual(17);
    expect(assembled.connections.length).toBeLessThan(200);
    for (const map of assembled.maps.filter((entry) => entry.building)) {
      expect(map.grid.cols).toBeGreaterThanOrEqual(5);
      expect(map.grid.rows).toBeGreaterThanOrEqual(5);
      if (map.building.widthFeet === 15)
        expect(world.getMapGeometry(map.id).getSolidSpansAt(24, 24)).toEqual([]);
    }
    for (const connection of assembled.connections.filter((c) =>
      ['entry', 'stairs'].includes(c.building?.kind)
    )) {
      const end = connection.ends[0],
        map = world.getMap(end.mapId),
        scale = map.grid.tileWorldSize / 5;
      let plan;
      try {
        if (connection.kind === 'door') world.setDoorState(connection.id, { open: true });
        plan = world.planConnection(connection.id, end.mapId, {
          x: end.positionFeet.x * scale,
          y: end.positionFeet.y * scale,
          z: end.positionFeet.z * scale,
        });
      } catch (error) {
        error.message = `${connection.building.structureId} (${connection.building.kind}): ${error.message}`;
        throw error;
      }
      expect(plan.costFeet).toBe(connection.kind === 'stairs' ? 35 : 5);
    }
  }
);

test.each(['forestTemperate', 'desertHot', 'grassland'])(
  'intact and broken %s landmarks retain usable connected building entrances on their actual terrain',
  (biomeKey) => {
    const found = new Set();
    for (let seed = 1; seed <= 32 && found.size < 2; seed++) {
      const { engine, scene, context } = fixture();
      engine.removeStructure('house');
      engine.generateBiomeElevation(biomeKey, { seed });
      const buildings = engine.geometry.getStructures().filter((spec) => spec.building);
      if (!buildings.length) continue;
      scene.terrain.heights = engine.save().heights;
      scene.terrain.geometry = engine.geometry.save();
      const assembled = reconcileBuildingScene(scene, context),
        world = CampaignWorld.fromScene(assembled, context);
      for (const spec of buildings) {
        found.add(spec.ruined);
        const entry = world
          .getConnections()
          .find(
            (connection) =>
              connection.building?.structureId === spec.id && connection.building.kind === 'entry'
          );
        const end = entry.ends[0],
          map = world.getMap(end.mapId),
          scale = map.grid.tileWorldSize / 5;
        world.setDoorState(entry.id, { open: true });
        const plan = world.planConnection(entry.id, end.mapId, {
          x: end.positionFeet.x * scale,
          y: end.positionFeet.y * scale,
          z: end.positionFeet.z * scale,
        });
        expect(plan.costFeet).toBe(5);
      }
    }
    expect(found).toEqual(new Set([false, true]));
  }
);
