/* eslint-env jest */

import { TerrainEngine } from '../../../src/terrain/TerrainEngine.js';

import { pointInsideSolid } from '../../../src/terrain/ConvexGeometry.js';

import { buildSurfaceRange, getSurfaceRoute } from '../../../src/terrain/SurfaceNavigation.js';

import { reconcileBuildingScene } from '../../../src/campaigns/BuildingAssembly.js';

import CampaignWorld from '../../../src/campaigns/CampaignWorld.js';

import { encodeScene, decodeScene } from '../../../src/campaigns/CampaignScene.js';

import { mapFeetToCampaign } from '../../../src/campaigns/CampaignCoordinates.js';

import { playerRenderAssets } from '../../../src/campaigns/PlayerPresentation.js';

import { validatePlayerAssets } from '../../../src/campaigns/PlayerPublicProtocol.js';

import { doorLeafCells } from '../../../src/campaigns/CampaignDoors.js';

import {
  addBlankLocationMap,
  ensureCampaignLocations,
} from '../../../src/campaigns/CampaignLocations.js';

import { logicalPassageEndpoint } from '../../../src/campaigns/CampaignLogicalPassageTravel.js';

import { hearthfoldBuildingModules } from '../../../src/terrain/generation/HearthfoldCottage.js';

import {
  HEARTHFOLD_BAKERY_KIT,
  HEARTHFOLD_CARPENTER_KIT,
  HEARTHFOLD_CHAPEL_KIT,
  HEARTHFOLD_COTTAGE_KIT,
  HEARTHFOLD_COOPER_KIT,
  HEARTHFOLD_DECOR_KIT,
  HEARTHFOLD_HERBALIST_KIT,
  HEARTHFOLD_HEALER_KIT,
  HEARTHFOLD_INN_KIT,
  HEARTHFOLD_INTERIOR_WINDOWS,
  HEARTHFOLD_LOG_HOME_KIT,
  HEARTHFOLD_MERCHANT_KIT,
  HEARTHFOLD_BARN_KIT,
  HEARTHFOLD_SMITHY_KIT,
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
  prepareHearthfoldBuildingShowcaseLayout,
  prepareHearthfoldAllBuildingsOverview,
  prepareHearthfoldCompactInteriorShowcase,
  prepareHearthfoldSmithyShowcase,
  prepareHearthfoldTradeShowcase,
  prepareHearthfoldWorkshopShowcase,
  prepareHearthfoldVenueShowcase,
  prepareHearthfoldLandmarkShowcase,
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
  applyHearthfoldShelfFinishes,
  applyHearthfoldTailorClothPalettes,
} from '../../../src/terrain/generation/HearthfoldCottage.js';

import { prepareHearthfoldVillageSupportLayout } from '../../../src/campaigns/HearthfoldVillageSupportReview.js';

import * as three from 'three';

import { fixture } from '../../../tests/helpers/buildingDesignFixtures.js';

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
