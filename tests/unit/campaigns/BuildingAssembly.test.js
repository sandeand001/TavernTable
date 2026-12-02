import { TerrainEngine } from '../../../src/terrain/TerrainEngine.js';
import { createStructure, structureVolumes } from '../../../src/terrain/ConstructionBlueprints.js';
import { volumeCell } from '../../../src/terrain/TerrainVolumeShape.js';
import { boundsIntersectSolid, pointInsideSolid } from '../../../src/terrain/ConvexGeometry.js';
import { buildSurfaceRange, getSurfaceRoute } from '../../../src/terrain/SurfaceNavigation.js';
import { navigationGeometry } from '../../../src/scene/token-adapter/movement/SurfaceMotion.js';
import {
  captureBuildingContext,
  reconcileBuildingScene,
} from '../../../src/campaigns/BuildingAssembly.js';
import CampaignWorld from '../../../src/campaigns/CampaignWorld.js';
import { CharacterLibrary } from '../../../src/entities/characters/CharacterLibrary.js';
import { sceneState } from '../../helpers/sceneState.js';
import { encodeScene, decodeScene } from '../../../src/campaigns/CampaignScene.js';
import { buildingLevels, buildingWallApertures } from '../../../src/terrain/BuildingModel.js';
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
import { sameJsonMultiset } from '../../../src/utils/JsonValue.js';
import {
  getBuildingFloorAppearance,
  getMapTerrainAppearance,
} from '../../../src/scene/terrain/TerrainMaterialFactory.js';
import PublicPlayerLocation from '../../../src/ui/sessions/PublicPlayerLocation.js';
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
  HEARTHFOLD_BAKERY_KIT,
  HEARTHFOLD_CARPENTER_KIT,
  HEARTHFOLD_CHAPEL_KIT,
  HEARTHFOLD_CHAPEL_VERSION,
  HEARTHFOLD_COTTAGE_KIT,
  HEARTHFOLD_COOPER_KIT,
  HEARTHFOLD_DECOR_KIT,
  HEARTHFOLD_HERBALIST_KIT,
  HEARTHFOLD_HEALER_KIT,
  HEARTHFOLD_INN_KIT,
  HEARTHFOLD_INN_FACADE_WINDOWS,
  HEARTHFOLD_INTERIOR_WINDOWS,
  HEARTHFOLD_LOG_HOME_KIT,
  HEARTHFOLD_MERCHANT_KIT,
  HEARTHFOLD_BARN_KIT,
  HEARTHFOLD_SMITHY_KIT,
  HEARTHFOLD_SMITHY_VERSION,
  HEARTHFOLD_SHELF_FINISHES,
  HEARTHFOLD_CLOTH_PALETTES,
  HEARTHFOLD_TOWNHOUSE_KIT,
  HEARTHFOLD_TAILOR_KIT,
  HEARTHFOLD_TAVERN_KIT,
  HEARTHFOLD_VILLAGE_SHOP_KIT,
  HEARTHFOLD_WEAVER_KIT,
  HEARTHFOLD_WEAVER_VERSION,
} from '../../../src/config/assets/HearthfoldAssets.js';
import {
  prepareHearthfoldCottageLayout,
  prepareHearthfoldCottagePilot,
  prepareHearthfoldPlayableCottage,
  prepareHearthfoldPlayableBakery,
  prepareHearthfoldPlayableCooper,
  prepareHearthfoldPlayableHealer,
  prepareHearthfoldPlayableHerbalist,
  prepareHearthfoldPlayableTailor,
  prepareHearthfoldBuildingShowcaseLayout,
  prepareHearthfoldAllBuildingsOverview,
  prepareHearthfoldCompactInteriorShowcase,
  prepareHearthfoldSmithyShowcase,
  prepareHearthfoldTradeShowcase,
  prepareHearthfoldWorkshopShowcase,
  prepareHearthfoldVenueShowcase,
  prepareHearthfoldLandmarkShowcase,
  prepareHearthfoldPlayableChapel,
  prepareHearthfoldPlayableChapelLayout,
  prepareHearthfoldPlayableChapelUpdate,
  prepareHearthfoldPlayableInn,
  prepareHearthfoldPlayableInnLayout,
  prepareHearthfoldPlayableInnUpdate,
  prepareHearthfoldPlayableLogHome,
  prepareHearthfoldPlayableMerchant,
  prepareHearthfoldPlayableShop,
  prepareHearthfoldPlayableTavern,
  prepareHearthfoldPlayableTavernLayout,
  prepareHearthfoldPlayableTavernUpdate,
  prepareHearthfoldPlayableTownhouse,
  prepareHearthfoldPlayableWeaver,
  prepareHearthfoldPlayableFarmhouseLayout,
  prepareHearthfoldPlayableGranaryLayout,
  prepareHearthfoldStableShowcaseLayout,
  prepareHearthfoldPlayableFarmhouse,
  prepareHearthfoldPlayableGranary,
  prepareHearthfoldStableShowcase,
  prepareHearthfoldFarmBuildingsShowcase,
  prepareHearthfoldTownhouseShowcase,
} from '../../../src/campaigns/HearthfoldCottagePilot.js';
import {
  hearthfoldBuildingFurniture,
  hearthfoldCottageFurniture,
  hearthfoldPlayableTavernPlacements,
  applyHearthfoldShelfFinishes,
  applyHearthfoldTailorClothPalettes,
} from '../../../src/terrain/generation/HearthfoldCottage.js';
import { prepareBiomePlacements } from '../../../src/scene/terrain/PrepareBiomePlacements.js';
import { prepareHearthfoldVillageSupportLayout } from '../../../src/campaigns/HearthfoldVillageSupportReview.js';
import * as three from 'three';

function fixture(roof = 'gable', kind = 'building') {
  localStorage.clear();
  const library = new CharacterLibrary({ ruleset: '2014', catalog: [], storage: localStorage });
  const context = { ruleset: '2014', library };
  const engine = new TerrainEngine(25, 25);
  engine.placeStructure({
    id: 'house',
    kind,
    xFeet: 60,
    zFeet: 60,
    heightFeet: 30,
    lengthFeet: 30,
    widthFeet: 25,
    building: { roof },
  });
  const scene = sceneState();
  scene.version = 2;
  scene.grid = { cols: 25, rows: 25, tileWorldSize: 1 };
  scene.terrain.heights = engine.save().heights;
  scene.terrain.geometry = engine.geometry.save();
  scene.creatures = [];
  return { engine, scene, context };
}

test('the approved source architecture review has separate working interiors and physical native deck ladders', () => {
  const { scene, context } = fixture();
  const engine = new TerrainEngine(40, 46);
  scene.grid = { cols: 40, rows: 46, tileWorldSize: 1 };
  scene.terrain.heights = engine.save().heights;
  scene.terrain.geometry = engine.geometry.save();
  const before = JSON.parse(JSON.stringify(scene));
  const review = prepareHearthfoldVillageSupportLayout(scene, context);
  expect(scene).toEqual(before);
  const owner = review.maps.find(({ id }) => id === review.view.mapId);
  expect(owner.terrain.geometry.structures).toHaveLength(7);
  expect(review.maps).toHaveLength(6);
  expect(review.logicalPassages.filter(({ version }) => version === 5)).toHaveLength(3);
  const windows = review.logicalPassages.filter(({ version }) => version === 6);
  expect(windows).toHaveLength(7);
  expect(Math.max(...windows.map(({ window }) => window.sillFeet))).toBeCloseTo(19.4);
  const ladders = review.connections.filter(({ kind }) => kind === 'ladder');
  expect(ladders).toHaveLength(2);
  expect(review.connections.some(({ kind }) => kind === 'stairs')).toBe(false);
  const world = CampaignWorld.fromScene(review, context);
  const invalidNativeAssets = JSON.parse(JSON.stringify(playerRenderAssets(world, owner.id)));
  invalidNativeAssets.maps
    .find(({ id }) => id === owner.id)
    .terrain.nativeBuildingVolumeIds.push('missing-native-collision-volume');
  expect(() => validatePlayerAssets(invalidNativeAssets)).toThrow(/native building presentation/i);
  const outsideGeometry = world.getMapGeometry(owner.id);
  expect(
    outsideGeometry.findSupport(172.5, 52.5, {
      belowFeet: 1.5,
      clearanceFeet: 5,
    }).heightFeet
  ).toBeCloseTo((0.214 * 10) / 3);
  expect(
    getSurfaceRoute(
      buildSurfaceRange({
        geometry: outsideGeometry,
        start: { gridX: 34, gridY: 11, heightFeet: 0 },
        speedFeet: 30,
      }),
      34,
      9,
      { heightFeet: 2.2 }
    )
  ).toBeTruthy();
  const shrine = review.maps.find((map) => map.name === 'Apsidal Neighborhood Shrine Interior');
  expect(
    world.getMapGeometry(shrine.id).findSupport(34, 2, { belowFeet: 0.01, clearanceFeet: 5 })
  ).toBeNull();
  expect(
    world.getMapGeometry(shrine.id).findSupport(12.5, 20, { belowFeet: 0.01, clearanceFeet: 25 })
      .heightFeet
  ).toBe(0);
  for (const ladder of ladders) {
    const end = ladder.ends[0];
    const unit = owner.grid.tileWorldSize / 5;
    const travel = world.planConnection(
      ladder.id,
      end.mapId,
      Object.fromEntries(
        Object.entries(end.positionFeet).map(([axis, value]) => [axis, value * unit])
      )
    );
    expect(travel.targetMapId).toBe(ladder.ends[1].mapId);
    expect(travel.costFeet).toBeGreaterThan(20);
    const upperMap = world.getMap(ladder.ends[1].mapId);
    const roof = owner.terrain.geometry.volumes.find(
      (volume) => volume.structureId === upperMap.building.structureId && volume.layerId === 'roof'
    );
    const roofPoint = mapFeetToCampaign(owner, {
      x: (roof.bounds.min.x + roof.bounds.max.x) / 2,
      y: roof.bounds.min.y + 0.5,
      z: (roof.bounds.min.z + roof.bounds.max.z) / 2,
    });
    expect(
      world.getObstacles({ mapId: upperMap.id }).some((solid) => pointInsideSolid(roofPoint, solid))
    ).toBe(true);
    expect(() =>
      validatePlayerAssets(
        playerRenderAssets(world, ladder.ends[1].mapId, {
          visibleMapIds: new Set([owner.id, ladder.ends[1].mapId]),
        })
      )
    ).not.toThrow();
  }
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

test('the farm batch keeps private family rooms, a native stable and a genuinely raised granary', () => {
  const { scene, context } = fixture();
  scene.terrain.geometry = new TerrainEngine(25, 25).geometry.save();
  const before = JSON.parse(JSON.stringify(scene));
  const farmhouse = prepareHearthfoldPlayableFarmhouseLayout(scene, context, {
    levelEntrances: true,
  });
  expect(scene).toEqual(before);
  const familyMap = farmhouse.maps.find((map) => map.name === 'Farmhouse');
  expect([familyMap.grid.cols, familyMap.grid.rows]).toEqual([10, 7]);
  const rooms = farmhouse.connections.filter(
    (connection) => connection.feature.mapId === familyMap.id
  );
  expect(rooms.map(({ name }) => name).sort()).toEqual([
    'Bunk bedroom',
    'Family bedroom',
    'Pantry',
  ]);
  expect(rooms.every((connection) => !connection.open && !connection.locked)).toBe(true);
  for (const door of rooms) {
    const hole = familyMap.terrain.geometry.volumes.find((volume) =>
      door.feature.volumeIds.includes(volume.id)
    );
    expect(hole.operation).toBe('subtract');
    expect(hole.bounds.max.x - hole.bounds.min.x).toBe(5);
    expect(
      familyMap.terrain.geometry.volumes
        .filter((volume) => volume.id.includes('-trim-'))
        .some((volume) =>
          pointInsideSolid(
            { x: (hole.bounds.min.x + hole.bounds.max.x) / 2, y: 0.2, z: 15 },
            volume.bounds
          )
        )
    ).toBe(false);
  }
  const stable = prepareHearthfoldStableShowcaseLayout(scene, context, { accessibleWindows: true });
  const native = stable.maps.find((map) => map.building);
  expect(native.grid.plannedInterior).not.toBe(true);
  expect(native.building.lengthFeet).toBe(40);
  expect(
    native.terrain.geometry.volumes.filter((volume) => volume.id.includes('stall-divider'))
  ).toHaveLength(9);
  expect(stable.maps[0].terrain.geometry.structures[0].building.windows).toHaveLength(4);
  const granary = prepareHearthfoldPlayableGranaryLayout(scene, context, { levelEntrances: true });
  const store = granary.maps[0].terrain.geometry.structures[0];
  expect(store.baseFeet).toBe(1.5);
  expect(store.building.entranceStyle).toBeUndefined();
  expect(granary.maps.find((map) => map.name === 'Granary storage').grid.cols).toBe(8);
  expect(
    granary.maps[0].terrain.geometry.volumes.find((volume) => volume.id === `${store.id}-porch`)
      .bounds.max.y
  ).toBe(0.75);
});

test('farm furnishings keep family capacity, usable hearth facing and shared outside watering', async () => {
  const { scene, context } = fixture();
  scene.terrain.geometry = new TerrainEngine(25, 25).geometry.save();
  const model = new three.Mesh(new three.BoxGeometry(1, 1, 1), new three.MeshBasicMaterial());
  model.scale.setScalar(0.1);
  const gm = {
    modelAssetCache: { getModel: async () => model.clone(true) },
    spatial: { tileWorldSize: 1, elevationUnit: 0.3, gridToWorld: (x, z) => ({ x, y: 0, z }) },
    threeSceneManager: { three },
  };
  const farmhouse = await prepareHearthfoldPlayableFarmhouse(scene, context, gm, {
    levelEntrances: true,
    richDecor: true,
    accessibleWindows: true,
  });
  const home = farmhouse.maps.find((map) => map.name === 'Farmhouse');
  const count = (map, key) =>
    map.terrain.placeables.filter((placement) => placement.modelKey === key).length;
  expect(count(home, HEARTHFOLD_TOWNHOUSE_KIT.bed)).toBe(1);
  expect(count(home, HEARTHFOLD_INN_KIT.bunkBed)).toBe(2);
  expect(
    home.terrain.placeables.filter(
      (p) => p.modelKey === HEARTHFOLD_COTTAGE_KIT.chair && p.gridY >= 4 && p.gridX <= 5
    )
  ).toHaveLength(6);
  expect(count(home, HEARTHFOLD_VILLAGE_SHOP_KIT.shelves)).toBe(3);
  const hearth = home.terrain.placeables.find((p) => p.modelKey === HEARTHFOLD_COTTAGE_KIT.hearth);
  const hearthZ = (hearth.gridY + 0.5 + hearth.gridOffsetY) * 5;
  expect(Math.cos(hearth.angleRadians) * (home.grid.rows * 2.5 - hearthZ)).toBeGreaterThan(0);
  const homeYard = farmhouse.maps.find((map) => map.id === farmhouse.view.mapId);
  expect(count(homeYard, HEARTHFOLD_COTTAGE_KIT.table)).toBe(0);
  expect(count(homeYard, HEARTHFOLD_DECOR_KIT.bowls)).toBe(0);
  const house = homeYard.terrain.geometry.structures[0];
  for (const stock of homeYard.terrain.placeables) {
    const x = (stock.gridX + 0.5 + stock.gridOffsetX) * 5;
    expect(Math.abs(x - house.xFeet) - house.lengthFeet / 2).toBeLessThan(3);
  }
  const stable = await prepareHearthfoldStableShowcase(scene, context, gm, {
    richDecor: true,
    accessibleWindows: true,
  });
  const floor = stable.maps.find((map) => map.building);
  expect(count(floor, HEARTHFOLD_SMITHY_KIT.quench)).toBe(0);
  const stableYard = stable.maps.find((map) => map.id === stable.view.mapId);
  expect(count(stableYard, HEARTHFOLD_SMITHY_KIT.quench)).toBe(2);
  expect(count(floor, HEARTHFOLD_BARN_KIT.hay)).toBeGreaterThanOrEqual(4);
  expect(
    floor.terrain.placeables.filter(
      (p) => p.modelKey === HEARTHFOLD_BARN_KIT.hay && p.heightOffset > 0
    )
  ).toEqual([]);
  const granary = await prepareHearthfoldPlayableGranary(scene, context, gm, {
    richDecor: true,
    accessibleWindows: true,
  });
  const storage = granary.maps.find((map) => map.name === 'Granary storage');
  expect(count(storage, HEARTHFOLD_BAKERY_KIT.grain)).toBeGreaterThanOrEqual(12);
  expect(count(storage, HEARTHFOLD_VILLAGE_SHOP_KIT.crate)).toBeGreaterThanOrEqual(8);
  const sackDirections = new Set(
    storage.terrain.placeables
      .filter((p) => p.modelKey === HEARTHFOLD_BAKERY_KIT.grain && !p.heightOffset)
      .map((p) => ((Math.round(p.angleRadians / (Math.PI / 2)) % 4) + 4) % 4)
  );
  expect(sackDirections.size).toBeGreaterThanOrEqual(3);
  expect(farmhouse.creatures).toEqual([]);
  expect(stable.creatures).toEqual([]);
  expect(granary.creatures).toEqual([]);
  const before = JSON.parse(JSON.stringify(scene));
  const batch = await prepareHearthfoldFarmBuildingsShowcase(scene, context, gm, {
    accessibleWindows: true,
  });
  expect(scene).toEqual(before);
  expect(batch.maps).toHaveLength(4);
  const exterior = batch.maps.find((map) => map.id === batch.view.mapId);
  expect(exterior.terrain.geometry.structures.map((structure) => structure.name).sort()).toEqual([
    'Hearthfold Farmhouse',
    'Hearthfold Granary',
    'Hearthfold Stable',
  ]);
  expect(batch.logicalPassages.filter((passage) => passage.version === 5)).toHaveLength(2);
  expect(batch.logicalPassages.filter((passage) => passage.version === 6)).toHaveLength(8);
  expect(batch.maps.find((map) => map.building)?.building.structureId).toBe(
    'hearthfold-farm-showcase-stable'
  );
  const restored = decodeScene(encodeScene(batch, context), context);
  expect(restored.maps.flatMap((map) => map.terrain.placeables).length).toBe(
    batch.maps.flatMap((map) => map.terrain.placeables).length
  );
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

test('updating the saved tavern preserves the rest of the scene and existing furnishings', async () => {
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
  const saved = await prepareHearthfoldPlayableTavern(scene, context, gameManager);
  const inside = saved.maps.find(({ name }) => name === 'Tavern common room');
  saved.view.mapId = inside.id;
  inside.terrain.placeables = inside.terrain.placeables.filter(
    ({ modelKey }) => modelKey !== HEARTHFOLD_TAVERN_KIT.interiorWindow
  );
  inside.terrain.sceneryVisibility.models = inside.terrain.sceneryVisibility.models.filter(
    ({ modelKey }) => modelKey !== HEARTHFOLD_TAVERN_KIT.interiorWindow
  );
  const originalShelf = inside.terrain.placeables.find(
    ({ modelKey }) => modelKey === HEARTHFOLD_VILLAGE_SHOP_KIT.shelves
  );
  originalShelf.gridOffsetX = -0.1;
  originalShelf.angleRadians = 0;
  const additionalShelf = { ...originalShelf, gridX: 4, angleRadians: Math.PI };
  inside.terrain.placeables.push(additionalShelf);
  inside.terrain.placeables.find(
    ({ modelKey }) => modelKey === HEARTHFOLD_COTTAGE_KIT.chair
  ).angleRadians = Math.PI;
  const before = JSON.parse(JSON.stringify(saved));
  const updated = await prepareHearthfoldPlayableTavernUpdate(saved, context, gameManager);
  expect(saved).toEqual(before);
  expect(updated.view).toEqual(before.view);
  expect(updated.creatures).toEqual(before.creatures);
  expect(updated.logicalPassages).toEqual(before.logicalPassages);
  expect(updated.maps.filter(({ id }) => id !== inside.id)).toEqual(
    before.maps.filter(({ id }) => id !== inside.id)
  );
  const changed = updated.maps.find(({ id }) => id === inside.id);
  const ordinary = (map) =>
    map.terrain.placeables.filter(
      ({ modelKey }) =>
        ![HEARTHFOLD_TAVERN_KIT.interiorWindow, HEARTHFOLD_VILLAGE_SHOP_KIT.shelves].includes(
          modelKey
        )
    );
  expect(ordinary(changed)).toEqual(ordinary(inside));
  expect(
    changed.terrain.placeables.filter(
      ({ modelKey }) => modelKey === HEARTHFOLD_TAVERN_KIT.interiorWindow
    )
  ).toHaveLength(4);
  expect(
    changed.terrain.placeables.find(
      ({ modelKey, gridX }) => modelKey === HEARTHFOLD_VILLAGE_SHOP_KIT.shelves && gridX === 11
    ).angleRadians
  ).toBeCloseTo(-Math.PI / 2);
  expect(changed.terrain.placeables).toContainEqual(additionalShelf);
  expect(await prepareHearthfoldPlayableTavernUpdate(updated, context, gameManager)).toEqual(
    updated
  );
  expect(decodeScene(encodeScene(updated, context), context)).toEqual(updated);
  const legacy = JSON.parse(JSON.stringify(before));
  const legacyInside = legacy.maps.find(({ id }) => id === inside.id);
  for (const pane of legacyInside.terrain.placeables.filter(
    ({ modelKey }) => modelKey === HEARTHFOLD_TAVERN_KIT.interiorWindow
  )) {
    if (Math.abs(Math.sin(pane.angleRadians)) < 0.5)
      pane.gridOffsetY = Math.cos(pane.angleRadians) > 0 ? -0.38 : 0.38;
    else pane.gridOffsetX = Math.sin(pane.angleRadians) > 0 ? -0.38 : 0.38;
  }
  const legacyBefore = JSON.parse(JSON.stringify(legacy));
  const migrated = await prepareHearthfoldPlayableTavernUpdate(legacy, context, gameManager);
  expect(legacy).toEqual(legacyBefore);
  const migratedInside = migrated.maps.find(({ id }) => id === inside.id);
  expect(
    migratedInside.terrain.placeables.filter(
      ({ modelKey }) => modelKey === HEARTHFOLD_TAVERN_KIT.interiorWindow
    )
  ).toHaveLength(4);
  expect(ordinary(migratedInside)).toEqual(ordinary(legacyInside));
  const customized = JSON.parse(JSON.stringify(before));
  customized.maps
    .find(({ id }) => id === inside.id)
    .terrain.placeables.find(
      ({ modelKey, gridX }) => modelKey === HEARTHFOLD_VILLAGE_SHOP_KIT.shelves && gridX === 11
    ).angleRadians = Math.PI / 4;
  const unchanged = JSON.parse(JSON.stringify(customized));
  await expect(
    prepareHearthfoldPlayableTavernUpdate(customized, context, gameManager)
  ).rejects.toThrow(/shelf was changed/i);
  expect(customized).toEqual(unchanged);
});

test('updating a saved inn preserves its other scenery and refuses a customized shelf', async () => {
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
  const saved = await prepareHearthfoldPlayableInn(scene, context, gameManager);
  const ground = saved.maps.find(({ name }) => name === 'Inn common room');
  const upper = saved.maps.find(({ name }) => name === 'Inn guest floor');
  const exterior = saved.maps.find(({ id }) => id === 'map-main');
  const facade = exterior.terrain.geometry.structures.find(({ id }) => id === 'playable-inn');
  delete facade.building.facadeWindowLayout;
  const legacyFacadeWindows = hearthfoldBuildingModules(facade).filter(
    ({ modelKey, positionFeet }) =>
      modelKey === HEARTHFOLD_COTTAGE_KIT.windowWall && Math.abs(positionFeet.y - 10) < 1e-6
  ).length;
  saved.view.mapId = upper.id;
  for (const map of [ground, upper]) {
    map.terrain.placeables = map.terrain.placeables.filter(
      ({ modelKey }) => modelKey !== HEARTHFOLD_TAVERN_KIT.interiorWindow
    );
    map.terrain.sceneryVisibility.models = map.terrain.sceneryVisibility.models.filter(
      ({ modelKey }) => modelKey !== HEARTHFOLD_TAVERN_KIT.interiorWindow
    );
  }
  const shelf = ground.terrain.placeables.find(
    ({ modelKey }) => modelKey === HEARTHFOLD_VILLAGE_SHOP_KIT.shelves
  );
  shelf.gridOffsetX = -0.1;
  shelf.angleRadians = 0;
  const extraShelf = { ...shelf, gridX: 4, angleRadians: Math.PI };
  ground.terrain.placeables.push(extraShelf);
  upper.terrain.placeables.find(
    ({ modelKey }) => modelKey === HEARTHFOLD_COTTAGE_KIT.bed
  ).angleRadians = Math.PI / 2;
  const before = JSON.parse(JSON.stringify(saved));
  const updated = await prepareHearthfoldPlayableInnUpdate(saved, context, gameManager);
  expect(saved).toEqual(before);
  expect(updated.view).toEqual(before.view);
  expect(updated.creatures).toEqual(before.creatures);
  expect(updated.logicalPassages).toEqual(before.logicalPassages);
  expect(updated.connections).toEqual(before.connections);
  expect(updated.maps.filter(({ id }) => ![ground.id, upper.id, exterior.id].includes(id))).toEqual(
    before.maps.filter(({ id }) => ![ground.id, upper.id, exterior.id].includes(id))
  );
  const expectedExterior = JSON.parse(JSON.stringify(exterior));
  expectedExterior.terrain.geometry.structures.find(
    ({ id }) => id === 'playable-inn'
  ).building.facadeWindowLayout = HEARTHFOLD_INN_FACADE_WINDOWS;
  const updatedExterior = updated.maps.find(({ id }) => id === exterior.id);
  expect(updatedExterior).toEqual(expectedExterior);
  expect(
    hearthfoldBuildingModules(
      updatedExterior.terrain.geometry.structures.find(({ id }) => id === 'playable-inn')
    ).filter(
      ({ modelKey, positionFeet }) =>
        modelKey === HEARTHFOLD_COTTAGE_KIT.windowWall && Math.abs(positionFeet.y - 10) < 1e-6
    )
  ).toHaveLength(legacyFacadeWindows + 2);
  for (const original of [ground, upper]) {
    const changed = updated.maps.find(({ id }) => id === original.id);
    const ordinary = (map) =>
      map.terrain.placeables.filter(
        ({ modelKey, gridX }) =>
          modelKey !== HEARTHFOLD_TAVERN_KIT.interiorWindow &&
          !(modelKey === HEARTHFOLD_VILLAGE_SHOP_KIT.shelves && gridX === 11)
      );
    expect(sameJsonMultiset(ordinary(changed), ordinary(original))).toBe(true);
    expect(
      changed.terrain.placeables.filter(
        ({ modelKey }) => modelKey === HEARTHFOLD_TAVERN_KIT.interiorWindow
      ).length
    ).toBeGreaterThan(0);
  }
  const updatedGround = updated.maps.find(({ id }) => id === ground.id);
  expect(updatedGround.terrain.placeables).toContainEqual(extraShelf);
  expect(
    updatedGround.terrain.placeables.find(
      ({ modelKey, gridX }) => modelKey === HEARTHFOLD_VILLAGE_SHOP_KIT.shelves && gridX === 11
    ).angleRadians
  ).toBeCloseTo(-Math.PI / 2);
  expect(await prepareHearthfoldPlayableInnUpdate(updated, context, gameManager)).toEqual(updated);
  expect(decodeScene(encodeScene(updated, context), context)).toEqual(updated);
  const customized = JSON.parse(JSON.stringify(before));
  customized.maps
    .find(({ id }) => id === ground.id)
    .terrain.placeables.find(
      ({ modelKey, gridX }) => modelKey === HEARTHFOLD_VILLAGE_SHOP_KIT.shelves && gridX === 11
    ).angleRadians = Math.PI / 4;
  const unchanged = JSON.parse(JSON.stringify(customized));
  await expect(
    prepareHearthfoldPlayableInnUpdate(customized, context, gameManager)
  ).rejects.toThrow(/shelf was changed/i);
  expect(customized).toEqual(unchanged);
  const invalid = JSON.parse(JSON.stringify(updated));
  invalid.maps
    .find(({ id }) => id === exterior.id)
    .terrain.geometry.structures.find(
      ({ id }) => id === 'playable-inn'
    ).building.facadeWindowLayout = 'unsupported-layout';
  expect(() => CampaignWorld.fromScene(invalid, context)).toThrow(/building|construction/i);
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

test('updating the saved chapel preserves other content and rejects changed or occupied seating', async () => {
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
  const saved = await prepareHearthfoldPlayableChapel(scene, context, gameManager);
  const inside = saved.maps.find(({ name }) => name === 'Chapel nave');
  saved.view.mapId = inside.id;
  const template = inside.terrain.placeables.find(
    ({ modelKey }) => modelKey === HEARTHFOLD_CHAPEL_KIT.pew
  );
  const at = (item, x, z) => ({
    ...item,
    gridX: Math.floor(x / 5),
    gridY: Math.floor(z / 5),
    gridOffsetX: x / 5 - Math.floor(x / 5) - 0.5,
    gridOffsetY: z / 5 - Math.floor(z / 5) - 0.5,
  });
  inside.terrain.placeables = inside.terrain.placeables.filter(
    ({ modelKey }) => modelKey !== HEARTHFOLD_CHAPEL_KIT.pew
  );
  for (const z of [9, 31])
    for (const x of [17, 26, 35]) inside.terrain.placeables.push(at(template, x, z));
  const extraPew = at(template, 7.5, 22.5);
  inside.terrain.placeables.push(extraPew);
  for (const candle of inside.terrain.placeables.filter(
    ({ modelKey }) => modelKey === HEARTHFOLD_CHAPEL_KIT.candles
  ))
    candle.angleRadians = 0;
  const staged = await prepareBiomePlacements(
    gameManager,
    {
      biomeKey: 'town',
      seed: inside.terrain.seed,
      heights: inside.terrain.heights,
      placements: inside.terrain.placeables,
    },
    { captureVisibility: true }
  );
  inside.terrain.placeables = staged.placements;
  inside.terrain.sightBounds = staged.sightBounds;
  inside.terrain.coverBounds = staged.coverBounds;
  inside.terrain.sceneryVisibility = {
    version: 2,
    models: staged.visibilityModels,
    sightOwners: staged.visibilityOwners,
  };
  const before = JSON.parse(JSON.stringify(saved));
  const updated = await prepareHearthfoldPlayableChapelUpdate(saved, context, gameManager);
  expect(saved).toEqual(before);
  expect(updated.view).toEqual(before.view);
  expect(updated.creatures).toEqual(before.creatures);
  expect(updated.logicalPassages).toEqual(before.logicalPassages);
  expect(updated.maps.filter(({ id }) => id !== inside.id)).toEqual(
    before.maps.filter(({ id }) => id !== inside.id)
  );
  const changed = updated.maps.find(({ id }) => id === inside.id);
  expect(changed.terrain.placeables).toContainEqual(extraPew);
  expect(
    changed.terrain.placeables.filter(({ modelKey }) => modelKey === HEARTHFOLD_CHAPEL_KIT.pew)
  ).toHaveLength(13);
  expect(
    changed.terrain.placeables
      .filter(({ modelKey }) => modelKey === HEARTHFOLD_CHAPEL_KIT.candles)
      .every(({ angleRadians }) => Math.sin(angleRadians) < 0)
  ).toBe(true);
  expect(await prepareHearthfoldPlayableChapelUpdate(updated, context, gameManager)).toEqual(
    updated
  );
  expect(decodeScene(encodeScene(updated, context), context)).toEqual(updated);
  const customized = JSON.parse(JSON.stringify(before));
  customized.maps
    .find(({ id }) => id === inside.id)
    .terrain.placeables.find(
      ({ modelKey, gridX }) => modelKey === HEARTHFOLD_CHAPEL_KIT.pew && gridX === 3
    ).angleRadians = Math.PI / 4;
  const unchanged = JSON.parse(JSON.stringify(customized));
  await expect(
    prepareHearthfoldPlayableChapelUpdate(customized, context, gameManager)
  ).rejects.toThrow(/pew/i);
  expect(customized).toEqual(unchanged);
  const customizedCandle = JSON.parse(JSON.stringify(before));
  customizedCandle.maps
    .find(({ id }) => id === inside.id)
    .terrain.placeables.find(
      ({ modelKey }) => modelKey === HEARTHFOLD_CHAPEL_KIT.candles
    ).angleRadians = Math.PI / 4;
  await expect(
    prepareHearthfoldPlayableChapelUpdate(customizedCandle, context, gameManager)
  ).rejects.toThrow(/candles/i);
  const occupied = JSON.parse(JSON.stringify(before));
  const actor = sceneState().creatures[0];
  actor.mapId = inside.id;
  actor.gridX = 3;
  actor.gridY = 1;
  actor.pose.world = { x: 3.4, y: 0, z: 1.25 };
  occupied.creatures.push(actor);
  await expect(
    prepareHearthfoldPlayableChapelUpdate(occupied, context, gameManager)
  ).rejects.toThrow(/creature|occupied/i);
  const crowded = JSON.parse(JSON.stringify(before));
  const crowdedMap = crowded.maps.find(({ id }) => id === inside.id);
  const altar = crowdedMap.terrain.placeables.find(
    ({ modelKey }) => modelKey === HEARTHFOLD_CHAPEL_KIT.altar
  );
  crowdedMap.terrain.placeables.push(at(altar, 17, 6.25));
  await expect(
    prepareHearthfoldPlayableChapelUpdate(crowded, context, gameManager)
  ).rejects.toThrow(/overlap/i);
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

test('the compact-interior showcase preserves other maps and links three furnished buildings', async () => {
  const { scene, context } = fixture();
  scene.terrain.geometry = new TerrainEngine(25, 25).geometry.save();
  const input = CampaignWorld.fromScene(scene, context).save();
  ensureCampaignLocations(input);
  const untouchedId = addBlankLocationMap(input, input.maps[0], 'Existing location');
  const untouched = input.maps.find(({ id }) => id === untouchedId);
  untouched.terrain.heights[0][0] = 1;
  const before = JSON.parse(JSON.stringify(input));
  const model = new three.Group();
  model.scale.setScalar(0.5);
  model.add(new three.Mesh(new three.BoxGeometry(1, 1, 1), new three.MeshBasicMaterial()));
  const gameManager = {
    modelAssetCache: { getModel: async () => model.clone(true) },
    spatial: { tileWorldSize: 1, elevationUnit: 0.3, gridToWorld: (x, z) => ({ x, y: 0, z }) },
    threeSceneManager: { three },
  };
  const prepared = await prepareHearthfoldCompactInteriorShowcase(input, context, gameManager);
  expect(input).toEqual(before);
  expect(prepared.maps.find(({ id }) => id === untouchedId)).toEqual(
    before.maps.find(({ id }) => id === untouchedId)
  );
  const world = CampaignWorld.fromScene(prepared, context);
  const position = (item) => ({
    x: 5 * (item.gridX + 0.5 + item.gridOffsetX),
    z: 5 * (item.gridY + 0.5 + item.gridOffsetY),
  });
  for (const { id, name, windowWall, furnishings } of [
    {
      id: 'playable-log-home',
      name: 'Log home',
      windowWall: HEARTHFOLD_LOG_HOME_KIT.windowWall,
      furnishings: [HEARTHFOLD_TOWNHOUSE_KIT.bed, HEARTHFOLD_LOG_HOME_KIT.stove],
    },
    {
      id: 'playable-cooper',
      name: 'Cooper workshop',
      windowWall: HEARTHFOLD_LOG_HOME_KIT.windowWall,
      furnishings: [HEARTHFOLD_COOPER_KIT.bench, HEARTHFOLD_COOPER_KIT.horse],
    },
    {
      id: 'playable-herbalist',
      name: 'Herbalist',
      windowWall: HEARTHFOLD_HERBALIST_KIT.windowWall,
      furnishings: [HEARTHFOLD_HERBALIST_KIT.distiller, HEARTHFOLD_HERBALIST_KIT.dryingRack],
    },
  ]) {
    const exterior = prepared.maps.find((map) =>
      map.terrain.geometry?.structures?.some((structure) => structure.id === id)
    );
    const building = exterior.terrain.geometry.structures.find((structure) => structure.id === id);
    const inside = prepared.maps.find((map) => map.name === name);
    expect(inside.grid.cols * inside.grid.rows * 25).toBeGreaterThan(
      building.lengthFeet * building.widthFeet * 2
    );
    expect(inside.terrain.placeables.map(({ modelKey }) => modelKey)).toEqual(
      expect.arrayContaining(furnishings)
    );
    const windows = inside.terrain.placeables.filter(
      ({ modelKey }) => modelKey === HEARTHFOLD_TAVERN_KIT.interiorWindow
    );
    const facade = hearthfoldBuildingModules(building).filter(
      ({ modelKey }) => modelKey === windowWall
    );
    expect(windows).toHaveLength(facade.length);
    for (const { side, positionFeet: anchor, angleRadians } of facade) {
      const horizontal = side === 'north' || side === 'south';
      const local = horizontal
        ? anchor.x + (10 / 3) * Math.cos(angleRadians)
        : anchor.z - (10 / 3) * Math.sin(angleRadians);
      const exteriorLength = horizontal ? building.lengthFeet : building.widthFeet;
      const interiorLength = (horizontal ? inside.grid.cols : inside.grid.rows) * 5;
      const projected = ((local + exteriorLength / 2) / exteriorLength) * interiorLength;
      const expectedAngle = {
        north: 0,
        east: -Math.PI / 2,
        south: Math.PI,
        west: Math.PI / 2,
      }[side];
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
          return (
            onSide &&
            Math.abs((horizontal ? x : z) - projected) < 2.5 + 1e-6 &&
            Math.abs(window.angleRadians - expectedAngle) < 1e-6
          );
        })
      ).toBe(true);
    }
    const door = world.getLogicalPassages(inside.id).find(({ version }) => version === 5);
    expect(door.building).toEqual({ ownerMapId: exterior.id, structureId: building.id });
    world.setDoorState(door.id, { open: true });
    for (const [source, target] of [
      [exterior, inside],
      [inside, exterior],
    ]) {
      const end = door.ends.find(({ mapId }) => mapId === source.id);
      const endpoint = logicalPassageEndpoint(source, end).world;
      if (source.id === exterior.id)
        endpoint.y = (building.baseFeet * source.grid.tileWorldSize) / 10;
      expect(world.planLogicalPassage(door.id, source.id, endpoint).targetMapId).toBe(target.id);
    }
    const assets = playerRenderAssets(world, inside.id, { visibleMapIds: new Set([inside.id]) });
    expect(() => validatePlayerAssets(assets)).not.toThrow();
  }
  const herbalist = prepared.maps.find(({ name }) => name === 'Herbalist');
  const rack = herbalist.terrain.placeables.find(
    ({ modelKey }) => modelKey === HEARTHFOLD_HERBALIST_KIT.dryingRack
  );
  expect(rack.heightOffset).toBeGreaterThan(1.5);
  expect(decodeScene(encodeScene(prepared, context), context)).toEqual(prepared);
});

test('one creature-free overview links every Hearthfold exterior to its interior', async () => {
  const { scene, context } = fixture();
  scene.terrain.geometry = new TerrainEngine(25, 25).geometry.save();
  const input = CampaignWorld.fromScene(scene, context).save();
  ensureCampaignLocations(input);
  const untouchedId = addBlankLocationMap(input, input.maps[0], 'Existing location');
  input.maps.find(({ id }) => id === untouchedId).terrain.heights[0][0] = 1;
  const before = JSON.parse(JSON.stringify(input));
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
        ([HEARTHFOLD_CHAPEL_KIT.gableSource, HEARTHFOLD_SMITHY_KIT.source].includes(key)
          ? tall
          : model
        ).clone(true),
    },
    spatial: { tileWorldSize: 1, elevationUnit: 0.3, gridToWorld: (x, z) => ({ x, y: 0, z }) },
    threeSceneManager: { three },
  };
  const prepared = await prepareHearthfoldAllBuildingsOverview(input, context, gameManager);
  expect(input).toEqual(before);
  expect(prepared.maps.find(({ id }) => id === untouchedId)).toEqual(
    before.maps.find(({ id }) => id === untouchedId)
  );
  expect(prepared.creatures).toEqual([]);
  const world = CampaignWorld.fromScene(prepared, context);
  const exterior = world.getMap(prepared.view.mapId);
  const buildings = exterior.terrain.geometry.structures;
  expect(buildings.map(({ name }) => name).sort()).toEqual(
    [
      'Hearthfold Cottage',
      'Hearthfold Log Home',
      'Hearthfold Village Shop',
      'Hearthfold Townhouse',
      'Hearthfold Blacksmith',
      'Hearthfold Bakery',
      'Hearthfold Carpenter',
      'Hearthfold Cooper',
      'Hearthfold Weaver',
      'Hearthfold Tailor',
      'Hearthfold Herbalist',
      'Hearthfold Healer',
      'Hearthfold Inn',
      'Hearthfold L-shaped Tavern',
      'Hearthfold Merchant Residence',
      'Hearthfold Barn',
      'Hearthfold Chapel',
    ].sort()
  );
  const enlarged = new Map([
    ['Hearthfold Cottage', [6, 5]],
    ['Hearthfold Log Home', [6, 4]],
    ['Hearthfold Village Shop', [7, 5]],
    ['Hearthfold Townhouse', [9, 6]],
    ['Hearthfold Bakery', [9, 6]],
    ['Hearthfold Cooper', [7, 5]],
    ['Hearthfold Weaver', [9, 6]],
    ['Hearthfold Tailor', [8, 5]],
    ['Hearthfold Herbalist', [7, 5]],
    ['Hearthfold Healer', [7, 6]],
    ['Hearthfold Inn', [12, 8]],
    ['Hearthfold L-shaped Tavern', [12, 9]],
    ['Hearthfold Merchant Residence', [11, 7]],
    ['Hearthfold Chapel', [10, 8]],
  ]);
  const projectedWindows = new Map([
    ['Hearthfold Cottage', [[HEARTHFOLD_COTTAGE_KIT.windowWall]]],
    [
      'Hearthfold Townhouse',
      [[HEARTHFOLD_TOWNHOUSE_KIT.windowWall], [HEARTHFOLD_COTTAGE_KIT.windowWall]],
    ],
    [
      'Hearthfold Bakery',
      [[HEARTHFOLD_TOWNHOUSE_KIT.windowWall, HEARTHFOLD_VILLAGE_SHOP_KIT.shopfront]],
    ],
    [
      'Hearthfold Weaver',
      [
        [HEARTHFOLD_VILLAGE_SHOP_KIT.windowWall, HEARTHFOLD_VILLAGE_SHOP_KIT.shopfront],
        [HEARTHFOLD_COTTAGE_KIT.windowWall],
      ],
    ],
    [
      'Hearthfold Tailor',
      [[HEARTHFOLD_VILLAGE_SHOP_KIT.windowWall, HEARTHFOLD_VILLAGE_SHOP_KIT.shopfront]],
    ],
    ['Hearthfold Healer', [[HEARTHFOLD_VILLAGE_SHOP_KIT.windowWall]]],
    [
      'Hearthfold Merchant Residence',
      [
        [HEARTHFOLD_VILLAGE_SHOP_KIT.windowWall, HEARTHFOLD_VILLAGE_SHOP_KIT.shopfront],
        [HEARTHFOLD_COTTAGE_KIT.windowWall],
      ],
    ],
  ]);
  const expectProjectedWindows = (building, map, floor) => {
    const keys = projectedWindows.get(building.name)?.[floor];
    if (!keys) return;
    const facade = hearthfoldBuildingModules(building).filter(
      (part) => keys.includes(part.modelKey) && Math.abs(part.positionFeet.y - floor * 10) < 1e-6
    );
    const windows = map.terrain.placeables.filter(
      ({ modelKey }) => modelKey === HEARTHFOLD_TAVERN_KIT.interiorWindow
    );
    expect(windows).toHaveLength(facade.length);
    for (const { side, positionFeet: anchor, angleRadians } of facade) {
      const horizontal = ['north', 'south'].includes(side);
      const local = horizontal
        ? anchor.x + (10 / 3) * Math.cos(angleRadians)
        : anchor.z - (10 / 3) * Math.sin(angleRadians);
      const exteriorLength = horizontal ? building.lengthFeet : building.widthFeet;
      const interiorLength = (horizontal ? map.grid.cols : map.grid.rows) * 5;
      const projected = ((local + exteriorLength / 2) / exteriorLength) * interiorLength;
      const expectedAngle = {
        north: 0,
        east: -Math.PI / 2,
        south: Math.PI,
        west: Math.PI / 2,
      }[side];
      expect(
        windows.some((window) => {
          const x = 5 * (window.gridX + 0.5 + window.gridOffsetX);
          const z = 5 * (window.gridY + 0.5 + window.gridOffsetY);
          const onSide =
            side === 'north'
              ? z < 2
              : side === 'south'
                ? z > map.grid.rows * 5 - 2
                : side === 'east'
                  ? x > map.grid.cols * 5 - 2
                  : x < 2;
          return (
            onSide &&
            Math.abs((horizontal ? x : z) - projected) < 2.5 + 1e-6 &&
            Math.abs(window.angleRadians - expectedAngle) < 1e-6
          );
        })
      ).toBe(true);
    }
  };
  const expandedBuildings = buildings.filter(
    (building) => building.building.interiorMode === 'separate'
  );
  const originalBuildings = buildings.filter(
    (building) => building.building.interiorMode !== 'separate'
  );
  expect(expandedBuildings).toHaveLength(14);
  expect(originalBuildings).toHaveLength(3);
  const expandedEdge = Math.max(
    ...expandedBuildings.map((building) => building.zFeet + building.widthFeet / 2)
  );
  const originalEdge = Math.min(
    ...originalBuildings.map((building) => building.zFeet - building.widthFeet / 2)
  );
  expect(originalEdge - expandedEdge).toBeGreaterThanOrEqual(25);
  for (const [index, building] of buildings.entries()) {
    const porch = exterior.terrain.geometry.volumes.find(({ id }) => id === `${building.id}-porch`);
    if (building.name === 'Hearthfold Chapel') {
      expect(porch).toBeDefined();
      expect(
        exterior.terrain.geometry.volumes.some(
          ({ id }) => id === `${building.id}-native-chapel-step-middle`
        )
      ).toBe(true);
    } else {
      expect(porch).toBeUndefined();
      if (building.name !== 'Hearthfold Blacksmith') {
        expect(building.building.entranceStyle).toBe('level');
        expect(building.baseFeet).toBe(0);
      }
    }
    for (const other of buildings.slice(index + 1))
      expect(
        Math.abs(building.xFeet - other.xFeet) > (building.lengthFeet + other.lengthFeet) / 2 + 5 ||
          Math.abs(building.zFeet - other.zFeet) > (building.widthFeet + other.widthFeet) / 2 + 5
      ).toBe(true);
    if (enlarged.has(building.name)) {
      const door = world
        .getLogicalPassages(exterior.id)
        .find((passage) => passage.version === 5 && passage.building.structureId === building.id);
      expect(door).toBeDefined();
      expect(door.building.ownerMapId).toBe(exterior.id);
      const inside = world.getMap(door.ends[1].mapId);
      expect([inside.grid.cols, inside.grid.rows]).toEqual(enlarged.get(building.name));
      expect(inside.terrain.placeables.length).toBeGreaterThan(0);
      expectProjectedWindows(building, inside, 0);
      world.setDoorState(door.id, { open: true });
      for (const [source, target] of [
        [exterior, inside],
        [inside, exterior],
      ]) {
        const end = door.ends.find(({ mapId }) => mapId === source.id);
        const endpoint = logicalPassageEndpoint(source, end).world;
        if (source.id === exterior.id && building.name === 'Hearthfold Chapel')
          endpoint.y = (building.baseFeet * source.grid.tileWorldSize) / 10;
        expect(world.planLogicalPassage(door.id, source.id, endpoint).targetMapId).toBe(target.id);
      }
      if (
        ['Hearthfold Townhouse', 'Hearthfold Weaver', 'Hearthfold Merchant Residence'].includes(
          building.name
        )
      ) {
        const stairs = world.getLogicalPassages(inside.id).find(({ kind }) => kind === 'stairs');
        expect(stairs).toBeDefined();
        const upper = world.getMap(stairs.ends.find(({ mapId }) => mapId !== inside.id).mapId);
        expect([upper.grid.cols, upper.grid.rows]).toEqual(enlarged.get(building.name));
        expect(upper.terrain.placeables.length).toBeGreaterThan(0);
        expectProjectedWindows(building, upper, 1);
        const opening = world.getPlannedStairLayout(stairs.id).upperOpening;
        expect((opening.max.x - opening.min.x) * (opening.max.z - opening.min.z)).toBeCloseTo(25);
        expect(
          upper.terrain.geometry.volumes.some(({ id }) => id.includes('upper-stair-rail'))
        ).toBe(true);
      }
    } else {
      const entry = world
        .getConnections(exterior.id)
        .find(
          (connection) =>
            connection.building?.structureId === building.id && connection.building.kind === 'entry'
        );
      expect(entry).toBeDefined();
      if (building.name === 'Hearthfold Blacksmith')
        expect(hearthfoldBuildingModules(building).map(({ modelKey }) => modelKey)).toContain(
          HEARTHFOLD_SMITHY_KIT.base
        );
      else expect(world.getMap(entry.ends[1].mapId).terrain.placeables.length).toBeGreaterThan(0);
    }
  }
  const mapNamed = (name) => {
    const map = prepared.maps.find((entry) => entry.name === name);
    if (!map) throw new Error(`Missing ${name} in the overview`);
    return map;
  };
  const count = (name, modelKey) =>
    mapNamed(name).terrain.placeables.filter((entry) => entry.modelKey === modelKey).length;
  const shelves = (name) =>
    mapNamed(name).terrain.placeables.filter(
      (entry) => entry.modelKey === HEARTHFOLD_VILLAGE_SHOP_KIT.shelves
    );
  const finishes = HEARTHFOLD_SHELF_FINISHES;
  const herbalistFinishes = shelves('Herbalist').map(({ variantKey }) => variantKey);
  expect(herbalistFinishes.filter((key) => key === finishes.green.variantKey)).toHaveLength(4);
  expect(herbalistFinishes.filter((key) => key === finishes.wood.variantKey)).toHaveLength(1);
  for (const floor of ['Weaver ground floor', 'Weaver upper floor'])
    expect(new Set(shelves(floor).map(({ variantKey }) => variantKey))).toEqual(
      new Set(Object.values(finishes).map(({ variantKey }) => variantKey))
    );
  const weaverMap = mapNamed('Weaver ground floor');
  const savedWeaver = JSON.parse(JSON.stringify(weaverMap.terrain.placeables));
  const reordered = [...weaverMap.terrain.placeables].reverse();
  applyHearthfoldShelfFinishes(reordered, weaverMap, HEARTHFOLD_WEAVER_VERSION);
  expect(reordered.reverse()).toEqual(savedWeaver);
  const freshWeaver = JSON.parse(JSON.stringify(savedWeaver));
  for (const shelf of freshWeaver)
    if (shelf.modelKey === HEARTHFOLD_VILLAGE_SHOP_KIT.shelves) delete shelf.variantKey;
  const unchangedPoses = JSON.parse(JSON.stringify(freshWeaver));
  applyHearthfoldShelfFinishes(freshWeaver, weaverMap, HEARTHFOLD_WEAVER_VERSION);
  for (const [index, entry] of freshWeaver.entries()) {
    const placement = { ...entry };
    if (placement.modelKey === HEARTHFOLD_VILLAGE_SHOP_KIT.shelves) delete placement.variantKey;
    expect(placement).toEqual(unchangedPoses[index]);
  }
  for (const name of ['Village shop', 'Merchant ground floor']) {
    const stock = shelves(name);
    expect(new Set(stock.map(({ variantKey }) => variantKey))).toEqual(
      new Set([finishes.green.variantKey, finishes.wood.variantKey, finishes.blue.variantKey])
    );
    const xOf = (placement) => 5 * (placement.gridX + 0.5 + (placement.gridOffsetX ?? 0));
    const zones = [finishes.green, finishes.wood, finishes.blue].map((finish) =>
      stock.filter(({ variantKey }) => variantKey === finish.variantKey).map(xOf)
    );
    expect(Math.max(...zones[0])).toBeLessThan(Math.min(...zones[1]));
    expect(Math.max(...zones[1])).toBeLessThan(Math.min(...zones[2]));
  }
  for (const name of ['Tavern common room', 'Inn common room']) {
    const stock = shelves(name);
    expect(
      stock.filter(({ variantKey }) => variantKey === finishes.wood.variantKey).length
    ).toBeGreaterThanOrEqual(stock.length - 1);
  }
  const tailorStock = shelves('Tailor workshop');
  expect(
    tailorStock.filter(({ variantKey }) => variantKey === finishes.blue.variantKey).length
  ).toBeGreaterThan(tailorStock.length / 2);
  expect(tailorStock.some(({ variantKey }) => variantKey === finishes.wood.variantKey)).toBe(true);
  const tailorBolts = mapNamed('Tailor workshop').terrain.placeables.filter(
    ({ modelKey }) => modelKey === HEARTHFOLD_TAILOR_KIT.cloth
  );
  expect(new Set(tailorBolts.map(({ variantKey }) => variantKey))).toEqual(
    new Set(Object.values(HEARTHFOLD_CLOTH_PALETTES).map(({ variantKey }) => variantKey))
  );
  const savedBolts = JSON.parse(JSON.stringify(tailorBolts));
  const reversedBolts = [...tailorBolts].reverse();
  applyHearthfoldTailorClothPalettes(reversedBolts);
  expect(reversedBolts.reverse()).toEqual(savedBolts);
  const placementPoint = (placement) => ({
    x: 5 * (placement.gridX + 0.5 + (placement.gridOffsetX ?? 0)),
    z: 5 * (placement.gridY + 0.5 + (placement.gridOffsetY ?? 0)),
  });
  const wallBay = (placement, map) => {
    const { x, z } = placementPoint(placement);
    const nearest = [
      ['north', z, placement.gridX],
      ['east', map.grid.cols * 5 - x, placement.gridY],
      ['south', map.grid.rows * 5 - z, placement.gridX],
      ['west', x, placement.gridY],
    ].sort((a, b) => a[1] - b[1])[0];
    return nearest[1] <= 3 ? `${nearest[0]}:${nearest[2]}` : null;
  };
  const accessBays = (map) =>
    new Set([
      ...prepared.logicalPassages.flatMap(({ ends }) =>
        ends
          .filter((end) => end.mapId === map.id && end.side)
          .map((end) => `${end.side}:${Math.floor(end.offsetFeet / 5)}`)
      ),
      ...map.terrain.placeables
        .filter(({ modelKey }) => HEARTHFOLD_INTERIOR_WINDOWS.includes(modelKey))
        .map((placement) => wallBay(placement, map))
        .filter((bay) => bay !== null),
    ]);
  const merchant = mapNamed('Merchant ground floor');
  const stockKeys = new Set([
    HEARTHFOLD_VILLAGE_SHOP_KIT.shelves,
    HEARTHFOLD_VILLAGE_SHOP_KIT.crate,
    HEARTHFOLD_VILLAGE_SHOP_KIT.barrel,
    HEARTHFOLD_COOPER_KIT.barrels,
    HEARTHFOLD_MERCHANT_KIT.apples,
    HEARTHFOLD_DECOR_KIT.grapes,
    HEARTHFOLD_DECOR_KIT.pears,
    HEARTHFOLD_DECOR_KIT.spices,
  ]);
  const stockedBays = new Set(
    merchant.terrain.placeables
      .filter(({ modelKey }) => stockKeys.has(modelKey))
      .map((placement) => wallBay(placement, merchant))
      .filter((bay) => bay !== null)
  );
  const merchantAccess = accessBays(merchant);
  const merchantBays = [
    ...Array.from({ length: merchant.grid.cols }, (_, index) => [
      `north:${index}`,
      `south:${index}`,
    ]).flat(),
    ...Array.from({ length: merchant.grid.rows }, (_, index) => [
      `east:${index}`,
      `west:${index}`,
    ]).flat(),
  ].filter((bay) => !merchantAccess.has(bay));
  expect([...stockedBays].filter((bay) => merchantAccess.has(bay))).toEqual([]);
  expect(stockedBays.size).toBeGreaterThanOrEqual(Math.ceil((merchantBays.length * 2) / 3));
  expect(
    merchant.terrain.placeables.some(
      (placement) =>
        placement.modelKey === HEARTHFOLD_VILLAGE_SHOP_KIT.shelves &&
        wallBay(placement, merchant) === null
    )
  ).toBe(true);
  const herbalist = mapNamed('Herbalist');
  const dryingBays = herbalist.terrain.placeables
    .filter(({ modelKey }) => modelKey === HEARTHFOLD_HERBALIST_KIT.dryingRack)
    .map((placement) => wallBay(placement, herbalist));
  const herbalistAccess = accessBays(herbalist);
  expect(dryingBays.filter((bay) => herbalistAccess.has(bay))).toEqual([]);
  for (const side of ['north', 'east', 'south', 'west'])
    expect(new Set(dryingBays.filter((bay) => bay?.startsWith(`${side}:`))).size).toBeGreaterThan(
      1
    );
  expect(count('Healer', HEARTHFOLD_COTTAGE_KIT.bed)).toBeGreaterThanOrEqual(5);
  expect(count('Bakery', HEARTHFOLD_DECOR_KIT.flour)).toBeGreaterThanOrEqual(3);
  expect(count('Bakery', HEARTHFOLD_COTTAGE_KIT.table)).toBeGreaterThanOrEqual(2);
  expect(count('Chapel nave', HEARTHFOLD_CHAPEL_KIT.interiorWindow)).toBe(6);
  expect(count('Tavern common room', HEARTHFOLD_TOWNHOUSE_KIT.bench)).toBeGreaterThanOrEqual(4);
  expect(count('Tavern common room', HEARTHFOLD_LOG_HOME_KIT.table)).toBeGreaterThanOrEqual(5);
  const tavern = mapNamed('Tavern common room');
  const boothTables = tavern.terrain.placeables.filter(
    (placement) =>
      placement.modelKey === HEARTHFOLD_LOG_HOME_KIT.table && placementPoint(placement).x < 6
  );
  expect(boothTables.length).toBeGreaterThanOrEqual(5);
  expect(Math.min(...boothTables.map((table) => placementPoint(table).z))).toBeLessThan(5);
  expect(Math.max(...boothTables.map((table) => placementPoint(table).z))).toBeGreaterThan(35);
  for (const table of boothTables) {
    const point = placementPoint(table);
    const benches = tavern.terrain.placeables.filter((placement) => {
      const bench = placementPoint(placement);
      return (
        placement.modelKey === HEARTHFOLD_TOWNHOUSE_KIT.bench &&
        bench.x < 3 &&
        Math.abs(bench.z - point.z) < 4
      );
    });
    expect(benches).toHaveLength(2);
    expect(benches.some((bench) => placementPoint(bench).z < point.z)).toBe(true);
    expect(benches.some((bench) => placementPoint(bench).z > point.z)).toBe(true);
    for (const bench of benches)
      expect((point.z - placementPoint(bench).z) * Math.cos(bench.angleRadians)).toBeGreaterThan(0);
  }
  const inn = mapNamed('Inn common room');
  const innTables = inn.terrain.placeables.filter(
    ({ modelKey }) => modelKey === HEARTHFOLD_LOG_HOME_KIT.table
  );
  expect(innTables.length).toBeGreaterThanOrEqual(7);
  for (const table of innTables) {
    const point = placementPoint(table);
    const chairs = inn.terrain.placeables.filter((placement) => {
      const chair = placementPoint(placement);
      return (
        placement.modelKey === HEARTHFOLD_COTTAGE_KIT.chair &&
        Math.hypot(chair.x - point.x, chair.z - point.z) < 4.5
      );
    });
    expect(chairs).toHaveLength(4);
    for (const chair of chairs) {
      const pose = placementPoint(chair);
      expect(
        (point.x - pose.x) * Math.sin(chair.angleRadians) +
          (point.z - pose.z) * Math.cos(chair.angleRadians)
      ).toBeGreaterThan(0);
    }
  }
  const innStairs = world.getLogicalPassages(inn.id).find(({ kind }) => kind === 'stairs');
  if (!innStairs) throw new Error('The inn has no guest-floor staircase');
  const guests = world.getMap(innStairs.ends.find(({ mapId }) => mapId !== inn.id).mapId);
  expect(world.getConnections(guests.id).filter(({ kind }) => kind === 'door')).toHaveLength(4);
  expect(
    guests.terrain.placeables.some((placement) => {
      const point = placementPoint(placement);
      return placement.modelKey === HEARTHFOLD_DECOR_KIT.sofa && point.x < 20 && point.z > 25;
    })
  ).toBe(true);
  expect(
    guests.terrain.placeables.some(
      (placement) =>
        placement.modelKey === HEARTHFOLD_LOG_HOME_KIT.table && placementPoint(placement).x < 20
    )
  ).toBe(true);
  const supplies = new Set([
    HEARTHFOLD_VILLAGE_SHOP_KIT.shelves,
    HEARTHFOLD_TAILOR_KIT.cloth,
    HEARTHFOLD_WEAVER_KIT.yarn,
    HEARTHFOLD_INN_KIT.blanketChest,
  ]);
  for (const name of ['Weaver ground floor', 'Weaver upper floor']) {
    const stock = mapNamed(name).terrain.placeables.filter(({ modelKey }) =>
      supplies.has(modelKey)
    );
    expect(stock.length).toBeGreaterThanOrEqual(12);
    expect(stock.some((placement) => placementPoint(placement).x < 20)).toBe(true);
    expect(stock.some((placement) => placementPoint(placement).x > 25)).toBe(true);
    if (name === 'Weaver upper floor')
      expect(
        stock.some(
          (placement) =>
            placement.modelKey === HEARTHFOLD_VILLAGE_SHOP_KIT.shelves &&
            wallBay(placement, mapNamed(name)) === null
        )
      ).toBe(true);
  }
  expect(count('Tailor workshop', HEARTHFOLD_VILLAGE_SHOP_KIT.shelves)).toBeGreaterThanOrEqual(6);
  expect(count('Tailor workshop', HEARTHFOLD_TAILOR_KIT.cloth)).toBeGreaterThanOrEqual(4);
  const shears = mapNamed('Tailor workshop').terrain.placeables.find(
    ({ modelKey }) => modelKey === HEARTHFOLD_DECOR_KIT.shears
  );
  expect(shears).toBeDefined();
  expect(wallBay(shears, mapNamed('Tailor workshop'))).not.toBeNull();
  for (const name of ['Tavern common room', 'Inn common room'])
    expect(
      mapNamed(name).terrain.geometry.volumes.some(({ id }) => id.endsWith('-bar-counter'))
    ).toBe(true);
  expect(decodeScene(encodeScene(prepared, context), context)).toEqual(prepared);
});

test('the gated overview maps every registered façade window to its corresponding floor', async () => {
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
        ([HEARTHFOLD_CHAPEL_KIT.gableSource, HEARTHFOLD_SMITHY_KIT.source].includes(key)
          ? tall
          : model
        ).clone(true),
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
      { mapId: insideId, side: 'south', offsetFeet: 30, wallFeet: 40, heightFeet: 0 },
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
  expect(world.planLogicalPassage(door.id, outside.id, porch)).toMatchObject({
    targetMapId: insideId,
    costFeet: 5,
  });
  expect(world.planLogicalPassage(door.id, insideId, destination)).toMatchObject({
    targetMapId: outside.id,
    costFeet: 5,
    targetWorld: { ...source, y: 0.15 },
  });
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

test('the cottage pilot builds one connected home on a separate blank map', () => {
  const { scene, context } = fixture();
  scene.terrain.geometry = new TerrainEngine(25, 25).geometry.save();
  const before = JSON.parse(JSON.stringify(scene));
  const assembled = prepareHearthfoldCottageLayout(scene, context);
  expect(scene).toEqual(before);
  const world = CampaignWorld.fromScene(assembled, context);
  const exterior = world.getMap('map-main');
  const cottage = exterior.terrain.geometry.structures;
  expect(cottage).toHaveLength(1);
  expect(cottage[0].appearance.kit).toBe('hearthfold-cottage-v1');
  const floor = assembled.maps.find((map) => map.building?.structureId === cottage[0].id);
  const furniture = hearthfoldCottageFurniture(floor);
  expect(furniture).toHaveLength(6);
  expect(furniture.map(({ modelKey }) => modelKey)).toContain('hearthfold-cottage-woven-rug');
  expect(furniture.map(({ modelKey }) => modelKey)).not.toContain('hearthfold-cottage-rug');
  expect(furniture.every(({ gridX, gridY }) => gridX !== 2 || gridY !== 3)).toBe(true);
  const connection = world.getConnections().find(({ building }) => building?.kind === 'entry');
  const [closedDoor] = doorLeafCells(world, connection, { open: false });
  expect(closedDoor.doorNormal.y).toBeCloseTo(0);
  const opening = world.getMapGeometry('map-main').getVolume(`${cottage[0].id}-entry-door`);
  expect(closedDoor.bounds.max.z).toBeCloseTo(opening.bounds.max.z);
  const [openDoor] = doorLeafCells(world, connection, { open: true });
  expect(openDoor.bounds.max.z).toBeCloseTo(
    (closedDoor.bounds.min.z + closedDoor.bounds.max.z) / 2
  );
  const eye = { x: connection.ends[0].positionFeet.x, y: 5, z: cottage[0].zFeet + 15 };
  const insideEye = { ...eye, z: cottage[0].zFeet + 5 };
  expect(world.hasLineOfSight(eye, insideEye, { mapId: 'map-main' })).toBe(false);
  world.setDoorState(connection.id, { open: true });
  expect(world.hasLineOfSight(eye, insideEye, { mapId: 'map-main' })).toBe(true);
  const point = connection.ends[0].positionFeet;
  expect(point.y).toBe(0.75);
  const plan = world.planConnection(connection.id, 'map-main', {
    x: point.x / 5,
    y: 0,
    z: (point.z + 4) / 5,
  });
  expect(plan.targetMapId).toBe(floor.id);
  expect(plan.routeFeet).toHaveLength(3);
  [0, 0.75, 1.5].forEach((height, index) => {
    expect(plan.routeFeet[index].y).toBeCloseTo(height);
  });
  const inside = connection.ends[1].positionFeet;
  const returnPlan = world.planConnection(connection.id, floor.id, {
    x: inside.x / 5,
    y: 0,
    z: inside.z / 5,
  });
  expect(returnPlan.targetMapId).toBe('map-main');
  expect(returnPlan.targetWorld.y * 5).toBeCloseTo(0.75);
  expect(decodeScene(encodeScene(world.save(), context), context)).toEqual(world.save());
  const legacy = JSON.parse(JSON.stringify(assembled));
  const oldPorch = legacy.maps
    .find(({ id }) => id === 'map-main')
    .terrain.geometry.volumes.find(({ id }) => id === `${cottage[0].id}-porch`);
  oldPorch.bounds.min.y = 1;
  oldPorch.bounds.max.y = 1.5;
  const restored = reconcileBuildingScene(legacy, context);
  expect(
    restored.connections.find(({ building }) => building?.kind === 'entry').ends[0].positionFeet.y
  ).toBe(1.5);
  const occupied = JSON.parse(JSON.stringify(scene));
  occupied.terrain.heights[0][0] = 1;
  expect(() => prepareHearthfoldCottageLayout(occupied, context)).toThrow(/blank/i);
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

test('a separate showcase connects three distinct native buildings to their own interiors', () => {
  const { scene, context } = fixture();
  scene.terrain.geometry = new TerrainEngine(25, 25).geometry.save();
  const before = JSON.parse(JSON.stringify(scene));
  const assembled = prepareHearthfoldBuildingShowcaseLayout(scene, context);
  expect(scene).toEqual(before);
  const world = CampaignWorld.fromScene(assembled, context);
  const owner = world.getMap('map-main');
  const buildings = owner.terrain.geometry.structures;
  expect(buildings.map(({ appearance }) => appearance.kit)).toEqual([
    'hearthfold-log-home-v1',
    'hearthfold-cottage-v1',
    'hearthfold-village-shop-v1',
  ]);
  expect(
    new Set(buildings.map(({ lengthFeet, widthFeet }) => `${lengthFeet}:${widthFeet}`)).size
  ).toBe(3);
  const floors = assembled.maps.filter((map) => map.building?.ownerMapId === owner.id);
  expect(floors).toHaveLength(3);
  const doors = [
    'hearthfold-log-home-door-wall',
    'hearthfold-cottage-door-wall',
    'hearthfold-village-shop-door-wall',
  ];
  for (const building of buildings) {
    const floor = floors.find((map) => map.building.structureId === building.id);
    expect(hearthfoldBuildingFurniture(building, floor).length).toBeGreaterThan(0);
    const presentation = playerRenderAssets(world, floor.id, {
      visibleMapIds: new Set([floor.id]),
    });
    validatePlayerAssets(presentation);
    expect(presentation.maps).toHaveLength(1);
    const rendered = presentation.maps[0];
    expect(rendered.terrain.placeables.map(({ modelKey }) => modelKey)).toContain(
      doors[buildings.indexOf(building)]
    );
    expect(rendered).not.toHaveProperty('building');
    expect(rendered.floorContext.cottageShellId).toBeUndefined();
    const connected = playerRenderAssets(world, floor.id, {
      visibleMapIds: new Set([owner.id, floor.id]),
    });
    validatePlayerAssets(connected);
    expect(connected.maps.find(({ id }) => id === floor.id).floorContext.cottageShellId).toBe(
      `${building.id}-shell`
    );
    const door = world
      .getConnections()
      .find(
        ({ building: feature }) => feature?.structureId === building.id && feature.kind === 'entry'
      );
    world.setDoorState(door.id, { open: true });
    const point = door.ends[0].positionFeet;
    const plan = world.planConnection(door.id, owner.id, {
      x: point.x / 5,
      y: 0,
      z: (point.z + 4) / 5,
    });
    expect(plan.targetMapId).toBe(floor.id);
    expect(plan.routeFeet.map(({ y }) => Math.round(y * 100) / 100)).toEqual([0, 0.75, 1.5]);
    const adjacentCell = {
      x: Math.floor(point.x / 5) + 0.5,
      y: 0,
      z: Math.floor((building.zFeet + building.widthFeet / 2 + 5) / 5) + 0.5,
    };
    expect(world.planConnection(door.id, owner.id, adjacentCell).targetMapId).toBe(floor.id);
  }
  expect(decodeScene(encodeScene(world.save(), context), context)).toEqual(world.save());
});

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

test('the separate townhouse showcase stages furnishings on both connected floors', async () => {
  const { scene, context } = fixture();
  scene.terrain.geometry = new TerrainEngine(25, 25).geometry.save();
  const before = JSON.parse(JSON.stringify(scene));
  const model = new three.Group();
  model.scale.setScalar(0.5);
  model.add(new three.Mesh(new three.BoxGeometry(1, 1, 1), new three.MeshBasicMaterial()));
  const prepared = await prepareHearthfoldTownhouseShowcase(scene, context, {
    modelAssetCache: { getModel: async () => model.clone(true) },
    spatial: { tileWorldSize: 1, elevationUnit: 0.3, gridToWorld: (x, z) => ({ x, y: 0, z }) },
    threeSceneManager: { three },
  });
  expect(scene).toEqual(before);
  const owner = prepared.maps.find(({ id }) => id === 'map-main');
  expect(owner.terrain.geometry.structures).toHaveLength(4);
  const floors = prepared.maps.filter(
    (map) => map.building?.structureId === 'hearthfold-townhouse-showcase-townhouse'
  );
  expect(floors).toHaveLength(2);
  expect(floors[0].terrain.placeables.map(({ modelKey }) => modelKey)).toContain(
    HEARTHFOLD_TOWNHOUSE_KIT.bench
  );
  expect(floors[1].terrain.placeables.map(({ modelKey }) => modelKey)).toContain(
    HEARTHFOLD_TOWNHOUSE_KIT.bed
  );
  expect(floors.every((floor) => floor.terrain.coverBounds.length > 0)).toBe(true);
  expect(decodeScene(encodeScene(prepared, context), context)).toEqual(prepared);
  await expect(
    prepareHearthfoldTownhouseShowcase(scene, context, {
      modelAssetCache: {
        getModel: async (key) =>
          key === HEARTHFOLD_TOWNHOUSE_KIT.stairs ? null : model.clone(true),
      },
      spatial: { tileWorldSize: 1, elevationUnit: 0.3, gridToWorld: (x, z) => ({ x, y: 0, z }) },
      threeSceneManager: { three },
    })
  ).rejects.toThrow(/missing construction models.*straight-stairs/i);
  expect(scene).toEqual(before);
});

test('the separate blacksmith showcase stages the open workshop without replacing existing input', async () => {
  const { scene, context } = fixture();
  scene.terrain.geometry = new TerrainEngine(25, 25).geometry.save();
  const before = JSON.parse(JSON.stringify(scene));
  const model = new three.Group();
  model.scale.setScalar(0.5);
  model.add(
    new three.Mesh(new three.BoxGeometry(2, 8, 2).translate(0, 4, 0), new three.MeshBasicMaterial())
  );
  const gameManager = {
    modelAssetCache: { getModel: async () => model.clone(true) },
    spatial: { tileWorldSize: 1, elevationUnit: 0.3, gridToWorld: (x, z) => ({ x, y: 0, z }) },
    threeSceneManager: { three },
  };
  const prepared = await prepareHearthfoldSmithyShowcase(scene, context, gameManager);
  expect(scene).toEqual(before);
  const owner = prepared.maps.find(({ id }) => id === 'map-main');
  expect(owner.terrain.geometry.structures.map(({ appearance }) => appearance.kit)).toEqual([
    'hearthfold-cottage-v1',
    'hearthfold-smithy-v1',
  ]);
  expect(
    prepared.connections.filter(
      ({ building }) =>
        building?.structureId === 'hearthfold-smithy-showcase-smithy' && building.kind === 'entry'
    )
  ).toHaveLength(2);
  expect(decodeScene(encodeScene(prepared, context), context)).toEqual(prepared);
  await expect(
    prepareHearthfoldSmithyShowcase(scene, context, {
      ...gameManager,
      modelAssetCache: {
        getModel: async (key) =>
          key === 'hearthfold-smithy-quench-trough' ? null : model.clone(true),
      },
    })
  ).rejects.toThrow(/missing construction models.*quench/i);
  expect(scene).toEqual(before);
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

test('the trade showcase stages three separate furnished interiors and collision-aware yards', async () => {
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
  const prepared = await prepareHearthfoldTradeShowcase(scene, context, gameManager);
  expect(scene).toEqual(before);
  const owner = prepared.maps.find(({ id }) => id === 'map-main');
  expect(owner.terrain.geometry.structures.map(({ appearance }) => appearance.kit)).toEqual([
    'hearthfold-bakery-v1',
    'hearthfold-carpenter-v1',
    'hearthfold-cooper-v1',
  ]);
  expect(owner.terrain.placeables.map(({ modelKey }) => modelKey)).toEqual([
    HEARTHFOLD_BAKERY_KIT.sign,
    HEARTHFOLD_CARPENTER_KIT.lumber,
    HEARTHFOLD_COOPER_KIT.barrels,
  ]);
  expect(owner.terrain.coverBounds.length).toBeGreaterThan(0);
  for (const [kind, modelKey] of [
    ['bakery', HEARTHFOLD_BAKERY_KIT.oven],
    ['carpenter', HEARTHFOLD_CARPENTER_KIT.workbench],
    ['cooper', HEARTHFOLD_COOPER_KIT.bench],
  ]) {
    const floor = prepared.maps.find(
      (map) => map.building?.structureId === `hearthfold-trade-showcase-${kind}`
    );
    expect(floor.terrain.placeables.map((item) => item.modelKey)).toContain(modelKey);
    expect(floor.terrain.coverBounds.length).toBeGreaterThan(0);
    const entry = prepared.connections.find(
      ({ building }) =>
        building?.structureId === floor.building.structureId && building.kind === 'entry'
    );
    expect(entry.kind).toBe(kind === 'carpenter' ? 'opening' : 'door');
    const world = CampaignWorld.fromScene(prepared, context);
    if (entry.kind === 'door') world.setDoorState(entry.id, { open: true });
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
  }
  expect(decodeScene(encodeScene(prepared, context), context)).toEqual(prepared);
  await expect(
    prepareHearthfoldTradeShowcase(scene, context, {
      ...gameManager,
      modelAssetCache: {
        getModel: async (key) =>
          key === HEARTHFOLD_CARPENTER_KIT.lumber ? null : model.clone(true),
      },
    })
  ).rejects.toThrow(/hearthfold-carpenter-lumber-stack/i);
  expect(scene).toEqual(before);
});

test('the workshop showcase stages three distinct interiors and the weaver stair in both directions', async () => {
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
  const prepared = await prepareHearthfoldWorkshopShowcase(scene, context, gameManager);
  expect(scene).toEqual(before);
  const owner = prepared.maps.find(({ id }) => id === 'map-main');
  expect(owner.terrain.geometry.structures.map(({ appearance }) => appearance.kit)).toEqual([
    'hearthfold-weaver-v1',
    'hearthfold-tailor-v1',
    'hearthfold-herbalist-v1',
  ]);
  expect(owner.terrain.placeables.map(({ modelKey }) => modelKey)).toEqual([
    HEARTHFOLD_WEAVER_KIT.clothesline,
    HEARTHFOLD_TAILOR_KIT.cloth,
    HEARTHFOLD_HERBALIST_KIT.sign,
    HEARTHFOLD_HERBALIST_KIT.lavender,
    HEARTHFOLD_HERBALIST_KIT.lavender,
  ]);
  for (const [kind, level, modelKey] of [
    ['weaver', 0, HEARTHFOLD_WEAVER_KIT.loom],
    ['weaver', 1, HEARTHFOLD_WEAVER_KIT.wheel],
    ['tailor', 0, HEARTHFOLD_TAILOR_KIT.table],
    ['herbalist', 0, HEARTHFOLD_HERBALIST_KIT.distiller],
  ]) {
    const floor = prepared.maps.find(
      (map) =>
        map.building?.structureId === `hearthfold-workshop-showcase-${kind}` &&
        map.building.floor === level
    );
    expect(floor.terrain.placeables.map(({ modelKey: key }) => key)).toContain(modelKey);
    expect(floor.terrain.coverBounds.length).toBeGreaterThan(0);
  }
  const world = CampaignWorld.fromScene(prepared, context);
  const stair = world
    .getConnections()
    .find(
      ({ building }) =>
        building?.structureId === 'hearthfold-workshop-showcase-weaver' &&
        building.kind === 'stairs'
    );
  expect(stair.feature.volumeIds).toHaveLength(15);
  for (const [index, end] of stair.ends.entries()) {
    const map = world.getMap(end.mapId);
    const point = end.positionFeet;
    const plan = world.planConnection(stair.id, end.mapId, {
      x: (point.x * map.grid.tileWorldSize) / 5,
      y: (point.y * map.grid.tileWorldSize) / 5,
      z: (point.z * map.grid.tileWorldSize) / 5,
    });

    expect(plan.targetMapId).toBe(stair.ends[1 - index].mapId);
  }
  const upper = world.getMap(stair.ends[1].mapId);
  const publicView = playerRenderAssets(world, upper.id, { visibleMapIds: new Set([upper.id]) });
  validatePlayerAssets(publicView);
  expect(publicView.maps[0].terrain.placeables.map(({ modelKey }) => modelKey)).toContain(
    HEARTHFOLD_TOWNHOUSE_KIT.stairs
  );
  expect(publicView.maps[0].floorContext.cottageShellId).toBeUndefined();
  expect(decodeScene(encodeScene(prepared, context), context)).toEqual(prepared);
  await expect(
    prepareHearthfoldWorkshopShowcase(scene, context, {
      ...gameManager,
      modelAssetCache: {
        getModel: async (key) =>
          key === HEARTHFOLD_HERBALIST_KIT.distiller ? null : model.clone(true),
      },
    })
  ).rejects.toThrow(/hearthfold-herbalist-distiller/i);
  expect(scene).toEqual(before);
});

test('the venue showcase preserves a real inn overhang, two guest openings and an L-shaped tavern', async () => {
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
  const prepared = await prepareHearthfoldVenueShowcase(scene, context, gameManager);
  expect(scene).toEqual(before);
  const owner = prepared.maps.find(({ id }) => id === 'map-main');
  expect(owner.terrain.geometry.structures.map(({ appearance }) => appearance.kit)).toEqual([
    'hearthfold-healer-v1',
    'hearthfold-inn-v1',
    'hearthfold-l-tavern-v1',
  ]);
  const world = CampaignWorld.fromScene(prepared, context);
  const inn = prepared.maps.filter(
    (map) => map.building?.structureId === 'hearthfold-venue-showcase-inn'
  );
  expect(inn.map((map) => map.building.floor)).toEqual([0, 1]);
  const ground = inn[0],
    upper = inn[1];
  const groundGeometry = world.getMapGeometry(ground.id);
  const upperGeometry = world.getMapGeometry(upper.id);
  const support = (geometry, map, x, z) =>
    geometry.findSupport(x + map.building.offsetX, z + map.building.offsetZ, { belowFeet: 0.1 });
  expect(support(groundGeometry, ground, 6, 1)).toBeNull();
  expect(support(upperGeometry, upper, 6, 1).heightFeet).toBeCloseTo(0);
  const hasWall = (x, z) =>
    upperGeometry
      .getSolidCells()
      .some((cell) =>
        pointInsideSolid(
          { x: x + upper.building.offsetX, y: 5, z: z + upper.building.offsetZ },
          { ...cell.bounds, planes: cell.planes }
        )
      );
  for (const x of [40 / 3, 80 / 3]) {
    expect(hasWall(x, 5)).toBe(true);
    expect(hasWall(x, 13)).toBe(false);
  }
  const stairs = world
    .getConnections()
    .find(
      ({ building }) =>
        building?.structureId === 'hearthfold-venue-showcase-inn' && building.kind === 'stairs'
    );
  expect(stairs.feature.volumeIds).toHaveLength(15);
  for (const [index, end] of stairs.ends.entries()) {
    const map = world.getMap(end.mapId),
      point = end.positionFeet;
    expect(
      world.planConnection(stairs.id, end.mapId, {
        x: (point.x * map.grid.tileWorldSize) / 5,
        y: (point.y * map.grid.tileWorldSize) / 5,
        z: (point.z * map.grid.tileWorldSize) / 5,
      }).targetMapId
    ).toBe(stairs.ends[1 - index].mapId);
  }
  const tavern = prepared.maps.find(
    (map) => map.building?.structureId === 'hearthfold-venue-showcase-tavern'
  );
  const tavernGeometry = world.getMapGeometry(tavern.id);
  expect(support(tavernGeometry, tavern, 20, 20)).toBeNull();
  expect(support(tavernGeometry, tavern, 6, 20).heightFeet).toBeCloseTo(0);
  expect(tavern.terrain.placeables.map(({ modelKey }) => modelKey)).toContain(
    HEARTHFOLD_TAVERN_KIT.stool
  );
  const healer = prepared.maps.find(
    (map) => map.building?.structureId === 'hearthfold-venue-showcase-healer'
  );
  expect(healer.terrain.placeables.map(({ modelKey }) => modelKey)).toContain(
    HEARTHFOLD_HEALER_KIT.basin
  );
  expect(decodeScene(encodeScene(prepared, context), context)).toEqual(prepared);
});

test('the landmark showcase stages an overhanging shop, an open barn and a one-floor chapel', async () => {
  const { scene, context } = fixture();
  scene.terrain.geometry = new TerrainEngine(25, 25).geometry.save();
  const before = JSON.parse(JSON.stringify(scene));
  const model = new three.Group();
  model.scale.setScalar(0.5);
  model.add(new three.Mesh(new three.BoxGeometry(1, 1, 1), new three.MeshBasicMaterial()));
  const corner = new three.Group();
  corner.scale.setScalar(0.5);
  corner.add(new three.Mesh(new three.BoxGeometry(0.4, 1, 0.4), new three.MeshBasicMaterial()));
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
        (key === HEARTHFOLD_CHAPEL_KIT.gableSource
          ? tall
          : key === HEARTHFOLD_CHAPEL_KIT.corner
            ? corner
            : model
        ).clone(true),
    },
    spatial: { tileWorldSize: 1, elevationUnit: 0.3, gridToWorld: (x, z) => ({ x, y: 0, z }) },
    threeSceneManager: { three },
  };
  const prepared = await prepareHearthfoldLandmarkShowcase(scene, context, gameManager);
  expect(scene).toEqual(before);
  const owner = prepared.maps.find(({ id }) => id === 'map-main');
  expect(owner.terrain.geometry.structures.map(({ appearance }) => appearance.kit)).toEqual([
    'hearthfold-merchant-residence-v1',
    'hearthfold-barn-v1',
    'hearthfold-chapel-v1',
  ]);
  const world = CampaignWorld.fromScene(prepared, context);
  for (const [kind, expectedModel, entryKind] of [
    ['merchant', HEARTHFOLD_MERCHANT_KIT.apples, 'door'],
    ['barn', HEARTHFOLD_BARN_KIT.hay, 'opening'],
    ['chapel', HEARTHFOLD_CHAPEL_KIT.altar, 'door'],
  ]) {
    const structureId = `hearthfold-landmark-showcase-${kind}`;
    const floors = prepared.maps.filter((map) => map.building?.structureId === structureId);
    expect(floors).toHaveLength(kind === 'merchant' ? 2 : 1);
    expect(floors[0].terrain.placeables.map(({ modelKey }) => modelKey)).toContain(expectedModel);
    const entry = world
      .getConnections()
      .find(({ building }) => building?.structureId === structureId && building.kind === 'entry');
    expect(entry.kind).toBe(entryKind);
    if (entryKind === 'door') world.setDoorState(entry.id, { open: true });
    for (const [index, end] of entry.ends.entries()) {
      const map = world.getMap(end.mapId),
        point = end.positionFeet;
      const plan = world.planConnection(entry.id, end.mapId, {
        x: (point.x * map.grid.tileWorldSize) / 5,
        y: (point.y * map.grid.tileWorldSize) / 5,
        z: (point.z * map.grid.tileWorldSize) / 5,
      });
      expect(plan.targetMapId).toBe(entry.ends[1 - index].mapId);
    }
  }
  const stairs = world
    .getConnections()
    .find(
      ({ building }) =>
        building?.structureId === 'hearthfold-landmark-showcase-merchant' &&
        building.kind === 'stairs'
    );
  expect(stairs.feature.volumeIds).toHaveLength(15);
  for (const [index, end] of stairs.ends.entries()) {
    const map = world.getMap(end.mapId),
      point = end.positionFeet;
    expect(
      world.planConnection(stairs.id, end.mapId, {
        x: (point.x * map.grid.tileWorldSize) / 5,
        y: (point.y * map.grid.tileWorldSize) / 5,
        z: (point.z * map.grid.tileWorldSize) / 5,
      }).targetMapId
    ).toBe(stairs.ends[1 - index].mapId);
  }
  const chapel = prepared.maps.find(
    (map) => map.building?.structureId === 'hearthfold-landmark-showcase-chapel'
  );
  const publicView = playerRenderAssets(world, chapel.id, {
    visibleMapIds: new Set(['map-main', chapel.id]),
  });
  validatePlayerAssets(publicView);
  expect(
    publicView.maps
      .find(({ id }) => id === chapel.id)
      .terrain.placeables.map(({ modelKey }) => modelKey)
  ).toContain(HEARTHFOLD_CHAPEL_KIT.gableWall);
  expect(decodeScene(encodeScene(prepared, context), context)).toEqual(prepared);
});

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
