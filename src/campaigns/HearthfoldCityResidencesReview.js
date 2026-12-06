import CampaignWorld from './CampaignWorld.js';
import { validateScene } from './CampaignScene.js';
import { reconcileBuildingScene } from './BuildingAssembly.js';
import { addBlankLocationMap, ensureCampaignLocations } from './CampaignLocations.js';
import { prepareDungeonInteriorScene } from './InteriorDungeonAssembly.js';
import { interiorStairLayout } from './InteriorStairGeometry.js';
import {
  blankPilot,
  nativePilotModelCache,
  stagePilotFurniture,
  connectHearthfoldInteriorDoor,
  hearthfoldInteriorPartition,
  addHearthfoldTimber,
  guardHearthfoldStairs,
  colorHearthfoldStairs,
  addHearthfoldWindows,
} from './HearthfoldCottagePilot.js';
import { createStructure, structureVolumes } from '../terrain/ConstructionBlueprints.js';
import { buildingExteriorDoors } from '../terrain/BuildingModel.js';
import { HEARTHFOLD_CITY_RESIDENCES } from '../config/assets/HearthfoldCityAssets.js';
import { HEARTHFOLD_INTERIORS_KIT as N } from '../config/assets/HearthfoldInteriorsAssets.js';
import {
  createHearthfoldVillageSupport,
  hearthfoldVillageInteriorWindows,
} from '../terrain/generation/HearthfoldVillageSupport.js';
import {
  hearthfoldAuthoredPlacement,
  hearthfoldTimberFloorPlacements,
} from '../terrain/generation/HearthfoldPlacements.js';
import {
  HEARTHFOLD_INTERIOR_WINDOWS,
  HEARTHFOLD_COTTAGE_KIT as C,
  HEARTHFOLD_TOWNHOUSE_KIT as T,
  HEARTHFOLD_VILLAGE_SHOP_KIT as S,
  HEARTHFOLD_INN_KIT as I,
  HEARTHFOLD_LOG_HOME_KIT as L,
  HEARTHFOLD_DECOR_KIT as D,
} from '../config/assets/HearthfoldAssets.js';
import {
  applyHearthfoldShelfFinishes,
  applyHearthfoldBeddingPalettes,
} from '../terrain/generation/HearthfoldCottage.js';
import { getConstructionPalette } from '../config/biome/ConstructionPalettes.js';
import {
  buildConstructionAssets,
  releaseConstructionAssets,
} from '../scene/terrain/ConstructionAssets.js';

const DESIGNS = Object.freeze({
  rowHouse: { x: 45, z: 45, floors: ['Household room', 'Family bedrooms'], stairs: [5] },
  tenement: {
    x: 135,
    z: 45,
    floors: ['Shared kitchen and two rented rooms', 'Three rented rooms', 'Three rented rooms'],
    stairs: [20, 30],
  },
  apartments: {
    x: 45,
    z: 140,
    floors: ['Two private flats', 'Two private flats', 'Two private flats'],
    stairs: [30, 35],
  },
  merchantHouse: {
    x: 140,
    z: 140,
    floors: ['Reception, service wings and courtyard', 'Family and guest chambers'],
    stairs: [25],
  },
});

export function hearthfoldCityInteriorPlan(kind) {
  const profile = HEARTHFOLD_CITY_RESIDENCES[kind];
  const design = DESIGNS[kind];
  if (!profile || !design) throw new Error('Choose an approved city residence');
  const floors = design.floors.map((name, floor) => ({
    id: `${kind}-level-${floor}`,
    name,
    elevationFeet: floor * 10,
  }));
  const areas = floors.map((floor, index) => ({
    id: `${kind}-room-${index}`,
    name: `${profile.name}: ${floor.name}`,
    floorId: floor.id,
    xFeet: 0,
    zFeet: kind === 'merchantHouse' && index === 1 ? 35 : 0,
    widthFeet: profile.interiors[index].cols * 5,
    depthFeet: profile.interiors[index].rows * 5,
    ...(kind === 'merchantHouse' && index === 0
      ? {
          shape: {
            parts: [
              { kind: 'rectangle', xFeet: 0, zFeet: 35, widthFeet: 60, depthFeet: 25 },
              { kind: 'rectangle', xFeet: 0, zFeet: 0, widthFeet: 20, depthFeet: 35 },
              { kind: 'rectangle', xFeet: 40, zFeet: 0, widthFeet: 20, depthFeet: 35 },
            ],
          },
        }
      : {}),
  }));
  return {
    version: 1,
    floors,
    areas,
    connections: floors.slice(1).map((_, index) => ({
      id: `${kind}-stairs-${index}`,
      kind: 'stairs',
      downDirection: 'south',
      stairProfile: 'hearthfold-straight',
      ends: [
        {
          areaId: areas[index].id,
          xFeet: design.stairs[index],
          zFeet: kind === 'merchantHouse' ? 35 : 0,
        },
        { areaId: areas[index + 1].id, xFeet: design.stairs[index], zFeet: 0 },
      ],
    })),
  };
}

function partition(scene, map, id, name, x, z, length, angle = 0, door = false) {
  const wall = hearthfoldInteriorPartition(id, x, z, length, angle, door);
  map.terrain.geometry.structures.push(wall);
  map.terrain.geometry.volumes.push(...structureVolumes(wall));
  if (!door) return;
  const horizontal = Math.abs(Math.sin(angle)) < 0.5;
  scene.connections.push({
    id: `${id}-door`,
    name,
    kind: 'door',
    open: false,
    locked: false,
    feature: { mapId: map.id, volumeIds: [`${id}-door`] },
    ends: [-1, 1].map((sign) => ({
      mapId: map.id,
      positionFeet: {
        x: x + (horizontal ? 0 : sign * 2.5),
        y: 0,
        z: z + (horizontal ? sign * 2.5 : 0),
      },
    })),
    pathFeet: [],
  });
}

function rooms(scene, map, kind, floor) {
  const prefix = `${kind}-${floor}`;
  const add = (suffix, name, x, z, length, angle = 0, door = false) =>
    partition(scene, map, `${prefix}-${suffix}`, name, x, z, length, angle, door);
  if (kind === 'rowHouse' && floor === 1) {
    add('parents-west', '', 12.5, 7.5, 15, Math.PI / 2);
    add('parents-entry', 'Parents bedroom', 18.75, 15, 12.5, 0, true);
    add('children-entry', 'Children bedroom', 12.5, 20, 25, 0, true);
  } else if (kind === 'tenement') {
    const end = floor ? 40 : 45;
    for (const [suffix, x, edge] of [
      ['west', 7.5, 15],
      ['east', 32.5, 25],
    ]) {
      const number = (floor ? 2 + (floor - 1) * 3 : 0) + (suffix === 'west' ? 1 : 2);
      add(`${suffix}-entry`, `Rented room ${number}`, x, 25, 15, 0, true);
      add(`${suffix}-hall`, '', edge, (25 + end) / 2, end - 25, Math.PI / 2);
      if (floor) add(`${suffix}-gallery`, '', x, end, 15);
    }
    if (floor) {
      add('rear-east', '', 17.5, 10, 20, Math.PI / 2);
      add('rear-entry', `Rented room ${2 + floor * 3}`, 8.75, 20, 17.5, 0, true);
    }
  } else if (kind === 'apartments') {
    for (const [suffix, wallX, centerX] of [
      ['west', 25, 12.5],
      ['east', 45, 57.5],
    ]) {
      const reverse = floor === 0 && suffix === 'east';
      add(`${suffix}-hall-solid`, '', wallX, reverse ? 25 : 10, 20, Math.PI / 2);
      add(
        `${suffix}-flat`,
        `Flat ${floor * 2 + (suffix === 'west' ? 1 : 2)}`,
        wallX,
        reverse ? 7.5 : 27.5,
        15,
        Math.PI / 2,
        true
      );
      add(`${suffix}-bedroom`, 'Private sleeping room', centerX, reverse ? 20 : 15, 25, 0, true);
    }
  } else if (kind === 'merchantHouse' && floor === 0) {
    add('reception', 'Reception', 20, 47.5, 25, Math.PI / 2, true);
    add('counting', 'Counting room and private office', 40, 47.5, 25, Math.PI / 2, true);
    add('kitchen', 'Kitchen and larder', 10, 35, 20, 0, true);
    add('dining', 'Family dining room', 50, 35, 20, 0, true);
    add('staff-south', '', 7.5, 15, 15);
    add('staff-entry', 'Staff bedroom', 15, 7.5, 15, Math.PI / 2, true);
  } else if (kind === 'merchantHouse') {
    add('parents-entry', 'Parents chamber', 20, 6.25, 12.5, Math.PI / 2, true);
    add('children-entry', 'Children chamber', 20, 18.75, 12.5, Math.PI / 2, true);
    add('family-divider', '', 10, 12.5, 20);
    add('guest-entry', 'Guest chamber', 40, 12.5, 25, Math.PI / 2, true);
  }
}

function entrances(scene, ownerId, maps, spec, kind) {
  const profiles = {
    rowHouse: { main: ['south', 5, 35], rear: ['north', 15, 0] },
    tenement: {
      main: ['south', 15, 45],
      rear: ['north', 35, 0],
      'gallery-1': ['south', 30, 45],
      'gallery-2': ['south', 30, 45],
    },
    apartments: { main: ['south', 25, 35], rear: ['north', 60, 0] },
    merchantHouse: {
      main: ['south', 25, 60],
      court: ['north', 35, 35],
      'court-balcony': ['north', 35, 0],
      'service-west': ['north', 50, 0],
      'service-east': ['north', 15, 0],
    },
  };
  for (const entry of buildingExteriorDoors(spec)) {
    const pose = profiles[kind][entry.id];
    if (!pose) throw new Error('Every source residence entrance needs an interior counterpart');
    connectHearthfoldInteriorDoor(scene, ownerId, maps[entry.floor].id, spec, pose[1], pose[2], {
      side: pose[0],
      ...(entry.id === 'main' ? {} : { entryId: entry.id }),
    });
  }
}

export function prepareHearthfoldCityResidencesLayout(input, context, options = {}) {
  const initial = blankPilot(input, context, options, {
    cols: 17,
    rows: 17,
    subject: 'city residence review',
  });
  let scene = initial.scene;
  const ownerId = initial.id;
  ensureCampaignLocations(scene);
  const owner = initial.owner;
  owner.grid.cols = Math.max(40, owner.grid.cols);
  owner.grid.rows = Math.max(40, owner.grid.rows);
  owner.terrain.heights = Array.from({ length: owner.grid.rows }, () =>
    Array(owner.grid.cols).fill(0)
  );
  owner.name = 'City Residences';
  owner.terrain.biome = 'town';
  owner.terrain.treeDensity = 0;
  owner.terrain.structureGenerationEnabled = false;
  owner.terrain.geometry = { version: 3, structures: [], volumes: [] };
  owner.terrain.placeables = [];
  const view = JSON.parse(JSON.stringify(scene.view));
  for (const [kind, design] of Object.entries(DESIGNS)) {
    const exterior = scene.maps.find(({ id }) => id === ownerId);
    const profile = HEARTHFOLD_CITY_RESIDENCES[kind];
    const groundId = addBlankLocationMap(scene, exterior, profile.name, {
      grid: { ...exterior.grid, ...profile.interiors[0] },
    });
    scene.view.mapId = groundId;
    const plan = hearthfoldCityInteriorPlan(kind);
    const prepared = prepareDungeonInteriorScene(scene, context, plan, {
      mapId: groundId,
      seed: exterior.terrain.seed,
      biomeKey: 'town',
    });
    scene = prepared.scene;
    const layout = scene.interiorLayouts.at(-1);
    layout.scenery = { densityMultiplier: 0, assetPack: 'hearthfold' };
    const maps = plan.areas.map((area) =>
      scene.maps.find(
        (map) => map.id === layout.areas.find((entry) => entry.areaId === area.id).mapId
      )
    );
    for (const [floor, map] of maps.entries()) {
      map.terrain.constructionVariant = 0;
      map.terrain.geometry.version = Math.max(3, map.terrain.geometry.version);
      map.terrain.geometry.structures ??= [];
      scene.connections ??= [];
      rooms(scene, map, kind, floor);
    }
    for (const [floor, connection] of plan.connections.entries()) {
      colorHearthfoldStairs(
        maps[floor],
        plan.areas[floor].id,
        connection.id,
        getConstructionPalette('town').timber
      );
      guardHearthfoldStairs(
        maps[floor],
        maps[floor + 1],
        interiorStairLayout(plan, connection),
        (map, id, min, max, shape = null) => addHearthfoldTimber(map, id, min, max, { shape }),
        connection.id
      );
    }
    const spec = createStructure(
      createHearthfoldVillageSupport(kind, {
        id: `playable-city-${kind}`,
        xFeet: design.x,
        zFeet: design.z,
      })
    );
    const outside = scene.maps.find(({ id }) => id === ownerId);
    outside.terrain.geometry.structures.push(spec);
    outside.terrain.geometry.volumes.push(...structureVolumes(spec));
    entrances(scene, ownerId, maps, spec, kind);
    scene = reconcileBuildingScene(scene, context, { ownerMapId: ownerId });
    for (const [floor, map] of maps.entries()) {
      const inside = scene.maps.find(({ id }) => id === map.id);
      inside.terrain.placeables = hearthfoldVillageInteriorWindows(inside, spec, floor);
      addHearthfoldWindows(
        scene,
        scene.maps.find(({ id }) => id === ownerId),
        inside,
        floor,
        spec
      );
    }
  }
  scene.view = view;
  scene.view.mapId = ownerId;
  scene.view.focusTokenId = null;
  Object.assign(scene.view.camera, {
    target: {
      x: (90 * owner.grid.tileWorldSize) / 5,
      y: 0,
      z: (95 * owner.grid.tileWorldSize) / 5,
    },
    yaw: Math.PI / 4,
    pitch: 0.8,
    zoom: 0.8,
    topDown: false,
    manualLock: true,
  });
  return validateScene(scene, context);
}

export function hearthfoldCityResidencePlacements(kind, floor, map) {
  const profile = HEARTHFOLD_CITY_RESIDENCES[kind];
  if (
    !profile ||
    !Number.isInteger(floor) ||
    floor < 0 ||
    floor >= profile.storeys ||
    !Array.isArray(map?.terrain?.placeables)
  )
    throw new Error('City furnishings require a supported residence floor');
  const placements = [
    ...hearthfoldTimberFloorPlacements(map),
    ...map.terrain.placeables.filter((placement) =>
      HEARTHFOLD_INTERIOR_WINDOWS.includes(placement.modelKey)
    ),
  ];
  const add = (model, x, z, angle = 0, y = 0, type = 'structure') =>
    placements.push(hearthfoldAuthoredPlacement(map, model, { x, y, z }, angle, type));
  const table = (x, z) => {
    add(C.table, x, z);
    for (const dx of [-1.3, 1.3]) {
      add(C.chair, x + dx, z - 3);
      add(C.chair, x + dx, z + 3, Math.PI);
    }
    add(C.chair, x - 4, z, Math.PI / 2);
    add(C.chair, x + 4, z, -Math.PI / 2);
    add(D.bread, x - 0.6, z, 0, 2.75, 'path');
    add(D.bowls, x + 0.8, z, 0, 2.75, 'path');
  };
  const nightstand = (x, z) => {
    add(I.nightstand, x, z);
    add(D.candles, x, z, 0, 2.08, 'path');
  };
  const rug = (x, z) => add(C.wovenRug, x, z, 0, 0, 'path');
  const rentedRoom = (left, right, end, rear, alternate) => {
    const west = left === 0;
    const wall = west ? right - 0.5 : left + 0.5;
    const bed = alternate ? I.bunkBed : T.bed;
    const halfLength = alternate ? 3.59 : 3.78;
    const center = rear ? 10 : 31.5;
    add(bed, wall + (west ? -halfLength : halfLength), center, west ? -Math.PI / 2 : Math.PI / 2);
    nightstand(wall + (west ? -1.25 : 1.25), rear ? 5.5 : 27);
    add(T.wardrobe, west ? right - 3.5 : left + 3.5, end - 1.8, Math.PI);
    const deskX = west ? left + (rear ? 3 : 4.5) : right - 4.5;
    add(T.desk, deskX, end - 4, Math.PI);
    add(C.chair, deskX, end - 1.5, Math.PI);
    add(I.blanketChest, west ? left + 3 : right - 3, rear ? 1.2 : 27);
    rug((left + right) / 2, rear ? 14.5 : 36);
  };
  const flat = (left, reverse, east) => {
    if (reverse) {
      add(T.bed, left + 3.78, 27.5, Math.PI / 2);
      add(I.bunkBed, left + 21.41, 27.5, -Math.PI / 2);
      nightstand(left + 1.25, 32);
      add(I.blanketChest, left + 5.5, 21.8);
      add(T.wardrobe, left + 23.7, 23, -Math.PI / 2);
      table(left + 12.5, 12.5);
      add(N.parlourHearth, left + 4.7, 19.5, Math.PI);
      add(L.table, left + 21, 5.5);
      add(C.chair, left + 21, 2.3);
      add(C.chair, left + 23.75, 6.15, -Math.PI / 2);
      add(D.candles, left + 21, 5.5, 0, 2.55, 'path');
      add(C.table, left + 12.5, 3.5);
      add(D.bowls, left + 12.5, 3.5, 0, 2.75, 'path');
      add(N.larder, left + 1.965, 13, Math.PI / 2);
      add(N.washStand, left + 12.5, 26);
      rug(left + 12.5, 27.5);
    } else {
      add(T.bed, left + 3.78, 7.5, Math.PI / 2);
      add(I.bunkBed, left + 21.41, 7.5, -Math.PI / 2);
      nightstand(left + 1.25, 12);
      add(I.blanketChest, left + 12.5, 1.2);
      add(T.wardrobe, left + 21, 13.2, Math.PI);
      table(left + 12.5, 26);
      add(C.table, left + 12.5, 33);
      add(D.bowls, left + 12.5, 33, 0, 2.75, 'path');
      add(N.parlourHearth, east ? left + 4.7 : left + 20.3, 15.5);
      add(N.larder, east ? left + 1.965 : left + 23.035, 21.75, east ? Math.PI / 2 : -Math.PI / 2);
      add(D.sofa, east ? left + 23.53 : left + 1.47, 30, east ? -Math.PI / 2 : Math.PI / 2);
      add(L.table, east ? left + 19 : left + 6, 29);
      add(D.candles, east ? left + 19 : left + 6, 29, 0, 2.55, 'path');
      rug(left + 12.5, 7.5);
      add(N.washStand, left + 12.5, 10);
    }
    add(C.bookshelf, reverse ? left + 12.5 : left + 5, reverse ? 33.8 : 13.8, Math.PI);
    add(D.plant, left + 21.5, reverse ? 18.5 : 32, 0, 5.5, 'path');
  };
  if (kind === 'rowHouse' && floor === 0) {
    table(16, 22);
    add(N.cookingHearth, 25, 6.5, -Math.PI / 2);
    add(N.dresser, 23.3266, 15.5, -Math.PI / 2);
    add(N.larder, 23.5351, 23.5, -Math.PI / 2);
    add(C.table, 14.5, 11);
    add(D.bowls, 14.5, 11, 0, 2.75, 'path');
    add(D.flour, 13, 1.5);
    add(N.potRack, 14.5, 11, 0, 10, 'path');
    add(N.onions, 24.55, 19.5, -Math.PI / 2, 9.5, 'path');
    add(N.bootRack, 0.5354, 22, Math.PI / 2);
    add(D.sofa, 1.47, 30, Math.PI / 2);
    add(L.table, 6, 29);
    add(D.candles, 6, 29, 0, 2.55, 'path');
    add(T.wardrobe, 23.7, 30, -Math.PI / 2);
    add(C.bookshelf, 0.75, 12.5, Math.PI / 2);
    rug(16, 22);
  } else if (kind === 'rowHouse') {
    add(T.bed, 21.22, 7.5, -Math.PI / 2);
    nightstand(23.75, 3);
    add(T.wardrobe, 14.3, 9.5, Math.PI / 2);
    add(I.bunkBed, 3.59, 25.5, Math.PI / 2);
    add(I.bunkBed, 21.41, 25.5, -Math.PI / 2);
    add(T.wardrobe, 18, 21.8);
    add(I.blanketChest, 12.5, 33.8, Math.PI);
    add(C.table, 12.5, 28.5);
    add(C.chair, 12.5, 25.5);
    add(D.candles, 12.5, 28.5, 0, 2.75, 'path');
    add(C.bookshelf, 0.75, 15, Math.PI / 2);
    add(I.blanketChest, 2.5, 1.2);
    rug(18.5, 11.5);
    rug(12.5, 28.5);
  } else if (kind === 'tenement') {
    rentedRoom(0, 15, floor ? 40 : 45, false, floor % 2 === 0);
    rentedRoom(25, 40, floor ? 40 : 45, false, floor % 2 === 1);
    if (floor) {
      rentedRoom(0, 17.5, 20, true, floor === 2);
      add(S.shelves, 39.35, 5, -Math.PI / 2);
      add(S.shelves, 39.35, 18.5, -Math.PI / 2);
      add(I.blanketChest, 17.5, 43.8, Math.PI);
      add(C.bookshelf, 18.5, 39.25, Math.PI);
      rug(20, 33);
      add(N.bootRack, 16.0354, 32.5, Math.PI / 2);
      add(N.washLine, 27, 44.8, 0, 9.8, 'path');
    } else {
      table(6, 10);
      table(14, 15);
      add(N.cookingHearth, 14.5, 0);
      add(N.larder, 1.465, 5, Math.PI / 2);
      add(N.larder, 1.465, 20, Math.PI / 2);
      add(N.washStand, 33.5, 5);
      add(N.bootRack, 16.0354, 35, Math.PI / 2);
      add(S.shelves, 39.35, 5, -Math.PI / 2);
      add(T.wardrobe, 38.7, 18, -Math.PI / 2);
      add(I.blanketChest, 33, 12.5);
      add(D.flour, 3, 2.5);
      add(S.barrel, 3, 22);
      rug(20, 33);
    }
  } else if (kind === 'apartments') {
    flat(0, false, false);
    flat(45, floor === 0, true);
    add(C.bookshelf, 43.75, 17.5, -Math.PI / 2);
    add(N.bootRack, 43.9646, 23, -Math.PI / 2);
    add(I.blanketChest, 35, 33.8, Math.PI);
    rug(35, 27.5);
  } else if (floor === 0) {
    table(10, 47.5);
    add(N.nobleFireplace, 16, 35.5);
    add(N.tapestry, 0, 47.5, Math.PI / 2, 2, 'path');
    add(C.bookshelf, 0.75, 52.5, Math.PI / 2);
    add(S.shelves, 0.65, 37.5, Math.PI / 2);
    rug(10, 47.5);
    add(D.sofa, 38.03, 41, -Math.PI / 2);
    add(L.table, 32.75, 41);
    add(D.candles, 32.75, 41, 0, 2.55, 'path');
    add(C.bookshelf, 22.7, 35.75);
    add(N.nobleDesk, 52.5, 49.5);
    add(C.chair, 52.5, 46.5);
    add(C.chair, 52.5, 52.5, Math.PI);
    add(N.deskSet, 52.5, 49.5, 0, 2.61, 'path');
    add(N.scrollRack, 60, 47.5, -Math.PI / 2, 2.5, 'path');
    add(S.shelves, 59.35, 52.5, -Math.PI / 2);
    add(T.wardrobe, 44.5, 36.8);
    add(N.nobleChest, 58.8, 37.5, -Math.PI / 2);
    rug(52.5, 49.5);
    add(I.bunkBed, 2.7, 3.59);
    add(I.bunkBed, 8, 10.3, -Math.PI / 2);
    add(T.wardrobe, 1.3, 12, Math.PI / 2);
    add(I.blanketChest, 2.7, 8.1);
    add(N.cookingHearth, 0, 24, Math.PI / 2);
    add(N.larder, 7.5, 16.965);
    add(N.dresser, 18.3266, 27.5, -Math.PI / 2);
    add(C.table, 10, 26.5);
    add(C.chair, 10, 29.5, Math.PI);
    add(D.bowls, 10, 26.5, 0, 2.75, 'path');
    add(D.bread, 8.8, 26.5, 0, 2.75, 'path');
    add(D.flour, 15.5, 31.5);
    add(N.potRack, 10, 26.5, 0, 10, 'path');
    add(N.onions, 17.5, 17.5, 0, 9.5, 'path');
    add(N.bootRack, 21.0354, 55, Math.PI / 2);
    table(50, 10);
    table(50, 25);
    add(S.shelves, 59.35, 3.5, -Math.PI / 2);
    add(S.shelves, 40.65, 32.25, Math.PI / 2);
    add(D.bottles, 51, 10, 0, 2.75, 'path');
    rug(50, 17.5);
  } else {
    add(N.nobleBed, 12, 3.95);
    nightstand(6, 1.25);
    add(N.washStand, 4, 10);
    add(T.wardrobe, 1.3, 3.5, Math.PI / 2);
    add(I.bunkBed, 4, 16.09);
    add(I.bunkBed, 14, 16.09);
    add(I.blanketChest, 10, 23.8, Math.PI);
    add(N.nobleBed, 50, 3.95);
    nightstand(44, 1.25);
    add(N.washStand, 56.5, 11);
    add(T.wardrobe, 58.7, 16.5, -Math.PI / 2);
    add(N.nobleDesk, 50, 19.5, Math.PI);
    add(N.deskSet, 50, 19.5, Math.PI, 2.61, 'path');
    add(C.chair, 50, 16.5);
    add(N.nobleChest, 43.5, 24, Math.PI);
    add(N.tapestry, 40.5, 20.5, Math.PI / 2, 2, 'path');
    add(C.bookshelf, 22.7, 23.75, Math.PI);
    add(S.shelves, 39.35, 19, -Math.PI / 2);
    add(I.blanketChest, 32.5, 23.8, Math.PI);
    rug(10, 8);
    rug(10, 21);
    rug(50, 12.5);
    rug(32.5, 17.5);
  }
  return applyHearthfoldShelfFinishes(
    applyHearthfoldBeddingPalettes(placements),
    map,
    HEARTHFOLD_CITY_RESIDENCES[kind].version,
    floor
  );
}

export async function prepareHearthfoldCityResidencesReview(
  input,
  context,
  gameManager,
  options = {}
) {
  const scene = prepareHearthfoldCityResidencesLayout(input, context, options);
  const owner = scene.maps.find(({ id }) => id === scene.view.mapId);
  const cache = nativePilotModelCache(gameManager, owner);
  const world = CampaignWorld.fromScene(scene, context);
  const specs = [
    ...owner.terrain.geometry.structures,
    ...scene.interiorLayouts.flatMap((layout) =>
      layout.areas.flatMap(({ mapId }) => world.getExteriorInteriorWalls(mapId).specs)
    ),
  ];
  const construction = await buildConstructionAssets({
    specs,
    three: gameManager.threeSceneManager.three,
    worldUnitsPerFoot: owner.grid.tileWorldSize / 5,
    modelAssetCache: cache,
    strict: true,
  });
  releaseConstructionAssets(construction);
  for (const [kind, design] of Object.entries(DESIGNS)) {
    const layout = scene.interiorLayouts.find((entry) =>
      entry.areas.some((area) => area.areaId === `${kind}-room-0`)
    );
    for (let floor = 0; floor < design.floors.length; floor++) {
      const area = layout.areas.find((entry) => entry.areaId === `${kind}-room-${floor}`);
      const map = scene.maps.find(({ id }) => id === area.mapId);
      await stagePilotFurniture(
        gameManager,
        cache,
        map,
        hearthfoldCityResidencePlacements(kind, floor, map),
        {
          world,
        }
      );
    }
  }
  return validateScene(scene, context);
}
