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
  bindHearthfoldOutsideEntrance,
  addHearthfoldInteriorPartition,
  addHearthfoldTimber,
  guardHearthfoldStairs,
  colorHearthfoldStairs,
  addHearthfoldWindows,
} from './HearthfoldCottagePilot.js';
import { createStructure, structureVolumes } from '../terrain/ConstructionBlueprints.js';
import { buildingExteriorDoors, buildingLocalToFeet } from '../terrain/BuildingModel.js';
import { HEARTHFOLD_CITY_COMMERCE } from '../config/assets/HearthfoldCityCommerceAssets.js';
import {
  HEARTHFOLD_COMMERCE_FURNISHINGS,
  HEARTHFOLD_COMMERCE_YARD_FURNISHINGS,
} from './HearthfoldCityCommerceFurnishings.js';
import {
  createHearthfoldVillageSupport,
  hearthfoldVillageInteriorWindows,
} from '../terrain/generation/HearthfoldVillageSupport.js';
import {
  hearthfoldAuthoredPlacement,
  hearthfoldTimberFloorPlacements,
} from '../terrain/generation/HearthfoldPlacements.js';
import { HEARTHFOLD_INTERIOR_WINDOWS } from '../config/assets/HearthfoldAssets.js';
import { applyHearthfoldShelfFinishes } from '../terrain/generation/HearthfoldCottage.js';
import { getConstructionPalette } from '../config/biome/ConstructionPalettes.js';
import {
  buildConstructionAssets,
  releaseConstructionAssets,
} from '../scene/terrain/ConstructionAssets.js';

const DESIGNS = Object.freeze({
  marketHall: { x: 50, z: 55, floors: ['Trading hall and receiving'] },
  apothecary: {
    x: 145,
    z: 55,
    floors: ['Dispensing and compounding', 'Dry herbs, stock and records'],
    stairX: 25,
  },
  butcherShop: { x: 50, z: 145, floors: ['Sales, preparation and larder'] },
  cityTailor: {
    x: 145,
    z: 145,
    floors: ['Showroom, fitting and stock', 'Cutting, sewing and pattern work'],
    stairX: 5,
  },
});

export function hearthfoldCityCommerceInteriorPlan(kind) {
  const profile = HEARTHFOLD_CITY_COMMERCE[kind];
  const design = DESIGNS[kind];
  if (!profile || !design) throw new Error('Choose an approved city-commerce design');
  const floors = design.floors.map((name, index) => ({
    id: `${kind}-level-${index}`,
    name,
    elevationFeet: index * 10,
  }));
  const areas = floors.map((floor, index) => ({
    id: `${kind}-room-${index}`,
    name: `${profile.name}: ${floor.name}`,
    floorId: floor.id,
    xFeet: 0,
    zFeet: kind === 'apothecary' && index === 1 ? 20 : 0,
    widthFeet: profile.interiors[index].cols * 5,
    depthFeet: profile.interiors[index].rows * 5,
    ...(kind === 'apothecary' && index === 0
      ? {
          shape: {
            parts: [
              { kind: 'rectangle', xFeet: 0, zFeet: 20, widthFeet: 35, depthFeet: 25 },
              { kind: 'rectangle', xFeet: 10, zFeet: 0, widthFeet: 25, depthFeet: 20 },
            ],
          },
        }
      : {}),
  }));
  return {
    version: 1,
    floors,
    areas,
    connections:
      floors.length === 1
        ? [
            {
              id: `${kind}-entry`,
              kind: 'outside',
              ends: [
                {
                  areaId: areas[0].id,
                  side: 'south',
                  offsetFeet: kind === 'marketHall' ? 15 : 10,
                  wallFeet: areas[0].depthFeet,
                },
              ],
            },
          ]
        : floors.slice(1).map((_, index) => ({
            id: `${kind}-stairs-${index}`,
            kind: 'stairs',
            downDirection: 'south',
            stairProfile: 'hearthfold-straight',
            ends: [
              {
                areaId: areas[index].id,
                xFeet: design.stairX,
                zFeet: kind === 'apothecary' ? 20 : 0,
              },
              { areaId: areas[index + 1].id, xFeet: design.stairX, zFeet: 0 },
            ],
          })),
  };
}

function rooms(scene, map, kind, floor) {
  const width = map.grid.cols * 5,
    depth = map.grid.rows * 5;
  const add = (id, name, x1, z1, x2, z2, door = false) => {
    const length = Math.hypot(x2 - x1, z2 - z1);
    if (length < 1e-6) return;
    addHearthfoldInteriorPartition(
      scene,
      map,
      `${kind}-${floor}-${id}`,
      name,
      width - (x1 + x2) / 2,
      depth - (z1 + z2) / 2,
      length,
      x1 === x2 ? Math.PI / 2 : 0,
      door
    );
  };
  const wall = (id, x1, z1, x2, z2, gap = null, name = '') => {
    if (!gap) return add(id, name, x1, z1, x2, z2);
    const length = Math.hypot(x2 - x1, z2 - z1);
    const point = (offset) => [
      x1 + ((x2 - x1) * offset) / length,
      z1 + ((z2 - z1) * offset) / length,
    ];
    const frameStart = name ? gap[0] - 1 : gap[0];
    const frameEnd = name ? gap[1] + 1 : gap[1];
    if (frameStart < 0 || frameEnd > length)
      throw new Error('The interior doorway needs its existing one-foot jambs');
    const a = point(frameStart),
      b = point(frameEnd);
    add(`${id}-first`, '', x1, z1, ...a);
    add(`${id}-last`, '', ...b, x2, z2);
    if (name) {
      if (gap[1] - gap[0] !== 5)
        throw new Error('An ordinary interior doorway requires its five-foot opening');
      add(id, name, ...a, ...b, true);
    }
  };
  if (kind === 'marketHall') {
    wall('receiving', 0, 57, 35, 57, [12.5, 22.5]);
  } else if (kind === 'apothecary' && floor === 0) {
    wall('compounding', 0, 26.5, 25, 26.5, [10, 15], 'Compounding room');
  } else if (kind === 'butcherShop') {
    wall('preparation', 0, 12.5, 40, 12.5, [25, 30], 'Preparation and yard access');
    wall('larder', 30, 12.5, 30, 25, [3, 8], 'Covered larder');
  } else if (kind === 'cityTailor' && floor === 0) {
    wall('stock', 0, 18, 34.5, 18, [27.5, 32.5], 'Cloth stock and workroom stair');
    wall('fitting-a', 18, 18, 18, 27, [2, 7], 'Fitting room 1');
    wall('fitting-b', 18, 27, 18, 35, [1, 6], 'Fitting room 2');
    wall('fitting-divider', 0, 27, 18, 27);
  }
  if (kind === 'butcherShop') {
    for (const [id, x, y, z, w, h, d] of [
      ['left', 1.26, 1.14, 3.2, 0.07, 2.28, 0.07],
      ['right', 3.54, 1.14, 3.2, 0.07, 2.28, 0.07],
      ['rail', 2.4, 2.28, 3.2, 2.35, 0.08, 0.08],
    ]) {
      const toFeet = (value) => (value * 10) / 3;
      addHearthfoldTimber(
        map,
        `${kind}-display-${id}`,
        { x: width - toFeet(x + w / 2), y: toFeet(y - h / 2), z: depth - toFeet(z + d / 2) },
        { x: width - toFeet(x - w / 2), y: toFeet(y + h / 2), z: depth - toFeet(z - d / 2) }
      );
    }
  }
}

function entrances(scene, ownerId, maps, spec, kind) {
  const definitions = {
    marketHall: { main: ['south', 15, 65], rear: ['north', 15, 0] },
    apothecary: { main: ['south', 15, 45], rear: ['north', 25, 0] },
    butcherShop: { main: ['south', 10, 25], rear: ['north', 10, 0] },
    cityTailor: { main: ['south', 25, 35], rear: ['north', 5, 0] },
  };
  const profile = HEARTHFOLD_CITY_COMMERCE[kind];
  for (const entry of buildingExteriorDoors(spec)) {
    let pose = definitions[kind][entry.id];
    if (!pose && kind === 'marketHall') {
      const point = profile.sourceDoorPositions[entry.id];
      const along = Math.max(0, Math.min(60, Math.floor((((point.z + 7) / 14) * 65) / 5) * 5));
      pose = [entry.side, along, entry.side === 'east' ? 35 : 0];
    }
    if (!pose)
      throw new Error('Every approved exterior opening needs a connected interior endpoint');
    connectHearthfoldInteriorDoor(scene, ownerId, maps[entry.floor].id, spec, pose[1], pose[2], {
      side: pose[0],
      ...(entry.id === 'main' ? {} : { entryId: entry.id }),
    });
    if (kind === 'marketHall') scene.logicalPassages.at(-1).open = true;
  }
}

function butcherYard(owner, spec) {
  for (const [id, x, z, length, angle] of [
    ['east', 40 / 3, -40 / 3, 40 / 3, Math.PI / 2],
    ['west', -40 / 3, -40 / 3, 40 / 3, Math.PI / 2],
    ['back-east', (40 / 3 + 2.5) / 2, -20, 40 / 3 - 2.5, 0],
    ['back-west', -(40 / 3 + 2.5) / 2, -20, 40 / 3 - 2.5, 0],
  ]) {
    const point = buildingLocalToFeet(spec, { x, y: 0, z });
    const horizontal = angle === 0;
    addHearthfoldTimber(
      owner,
      `${spec.id}-yard-${id}`,
      {
        x: point.x - (horizontal ? length : 1 / 3) / 2,
        y: 0,
        z: point.z - (horizontal ? 1 / 3 : length) / 2,
      },
      {
        x: point.x + (horizontal ? length : 1 / 3) / 2,
        y: 11 / 3,
        z: point.z + (horizontal ? 1 / 3 : length) / 2,
      }
    );
  }
}

export function prepareHearthfoldCityCommerceLayout(input, context, options = {}) {
  const initial = blankPilot(input, context, options, {
    cols: 17,
    rows: 17,
    subject: 'city commerce review',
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
  owner.name = 'City Commerce';
  owner.terrain.biome = 'town';
  owner.terrain.treeDensity = 0;
  owner.terrain.structureGenerationEnabled = false;
  owner.terrain.geometry = { version: 3, structures: [], volumes: [] };
  owner.terrain.placeables = [];
  const view = JSON.parse(JSON.stringify(scene.view));
  for (const [kind, design] of Object.entries(DESIGNS)) {
    const exterior = scene.maps.find(({ id }) => id === ownerId);
    const profile = HEARTHFOLD_CITY_COMMERCE[kind];
    const groundId = addBlankLocationMap(scene, exterior, profile.name, {
      grid: { ...exterior.grid, ...profile.interiors[0] },
    });
    scene.view.mapId = groundId;
    const plan = hearthfoldCityCommerceInteriorPlan(kind);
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
    for (const [index, connection] of plan.connections
      .filter(({ kind }) => kind === 'stairs')
      .entries()) {
      colorHearthfoldStairs(
        maps[index],
        plan.areas[index].id,
        connection.id,
        getConstructionPalette('town').timber
      );
      guardHearthfoldStairs(
        maps[index],
        maps[index + 1],
        interiorStairLayout(plan, connection),
        (map, id, min, max, shape = null) => addHearthfoldTimber(map, id, min, max, { shape }),
        connection.id
      );
    }
    const spec = createStructure(
      createHearthfoldVillageSupport(kind, {
        id: `playable-commerce-${kind}`,
        xFeet: design.x,
        zFeet: design.z,
      })
    );
    const outside = scene.maps.find(({ id }) => id === ownerId);
    outside.terrain.geometry.structures.push(spec);
    outside.terrain.geometry.volumes.push(...structureVolumes(spec));
    if (kind === 'butcherShop') butcherYard(outside, spec);
    entrances(scene, ownerId, maps, spec, kind);
    if (prepared.outsideMaps.length) {
      const passage = scene.logicalPassages.find(
        (entry) =>
          entry.version === 5 && entry.building.structureId === spec.id && !entry.building.entryId
      );
      if (!passage)
        throw new Error('The prepared single-floor commerce site needs its native main entrance');
      bindHearthfoldOutsideEntrance(scene, layout, prepared.outsideMaps[0], ownerId, passage);
    }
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
      x: (95 * owner.grid.tileWorldSize) / 5,
      y: 0,
      z: (100 * owner.grid.tileWorldSize) / 5,
    },
    yaw: Math.PI / 4,
    pitch: 0.8,
    zoom: 0.8,
    topDown: false,
    manualLock: true,
  });
  return validateScene(scene, context);
}

export function hearthfoldCityCommercePlacements(kind, floor, map) {
  const profile = HEARTHFOLD_CITY_COMMERCE[kind];
  const recipe = HEARTHFOLD_COMMERCE_FURNISHINGS[kind]?.[floor];
  if (!profile || !Number.isInteger(floor) || !recipe || !Array.isArray(map?.terrain?.placeables))
    throw new Error('Commerce furnishings require an approved floor and map');
  const placements = [
    ...hearthfoldTimberFloorPlacements(map),
    ...map.terrain.placeables.filter(({ modelKey }) =>
      HEARTHFOLD_INTERIOR_WINDOWS.includes(modelKey)
    ),
    ...recipe.map(([model, x, z, angle, y, type]) =>
      hearthfoldAuthoredPlacement(map, model, { x, y, z }, angle, type)
    ),
  ];
  return applyHearthfoldShelfFinishes(placements, map, profile.version, floor);
}

export async function prepareHearthfoldCityCommerceReview(
  input,
  context,
  gameManager,
  options = {}
) {
  const scene = prepareHearthfoldCityCommerceLayout(input, context, options);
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
      const area = layout.areas.find(({ areaId }) => areaId === `${kind}-room-${floor}`);
      const map = scene.maps.find(({ id }) => id === area.mapId);
      await stagePilotFurniture(
        gameManager,
        cache,
        map,
        hearthfoldCityCommercePlacements(kind, floor, map),
        { world }
      );
    }
  }
  await stagePilotFurniture(
    gameManager,
    cache,
    owner,
    hearthfoldCityCommerceExteriorPlacements(owner),
    { world }
  );
  return validateScene(scene, context);
}

export function hearthfoldCityCommerceExteriorPlacements(owner) {
  return Object.entries(HEARTHFOLD_COMMERCE_YARD_FURNISHINGS).flatMap(([kind, recipe]) => {
    const spec = owner.terrain.geometry.structures.find(
      ({ id }) => id === `playable-commerce-${kind}`
    );
    if (!spec) throw new Error('Commerce exterior furnishings require all four approved sites');
    return recipe.map(([model, x, z, angle, y, type]) => {
      const point = buildingLocalToFeet(spec, { x, y, z });
      return hearthfoldAuthoredPlacement(owner, model, point, angle + spec.angleRadians, type);
    });
  });
}
