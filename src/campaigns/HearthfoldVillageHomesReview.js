import CampaignWorld from './CampaignWorld.js';
import { validateScene } from './CampaignScene.js';
import { reconcileBuildingScene } from './BuildingAssembly.js';
import { addBlankLocationMap, ensureCampaignLocations } from './CampaignLocations.js';
import { prepareDungeonInteriorScene } from './InteriorDungeonAssembly.js';
import { interiorStairLayout } from './InteriorStairGeometry.js';
import { createShapedInteriorAreaWalls } from './InteriorDungeonWalls.js';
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
import {
  buildingEntryDoor,
  buildingExteriorDoors,
  buildingLocalToFeet,
  buildingWallPoint,
} from '../terrain/BuildingModel.js';
import {
  createHearthfoldVillageSupport,
  hearthfoldVillageInteriorWindows,
} from '../terrain/generation/HearthfoldVillageSupport.js';
import {
  hearthfoldAuthoredPlacement,
  hearthfoldTimberFloorPlacements,
} from '../terrain/generation/HearthfoldPlacements.js';
import {
  HEARTHFOLD_COTTAGE_KIT as C,
  HEARTHFOLD_TOWNHOUSE_KIT as T,
  HEARTHFOLD_VILLAGE_SHOP_KIT as S,
  HEARTHFOLD_INN_KIT as I,
  HEARTHFOLD_DECOR_KIT as D,
  HEARTHFOLD_LOG_HOME_KIT as L,
  HEARTHFOLD_MERCHANT_KIT as M,
} from '../config/assets/HearthfoldAssets.js';
import {
  HEARTHFOLD_VILLAGE_SUPPORT,
  HEARTHFOLD_VILLAGE_KIT as K,
} from '../config/assets/HearthfoldVillageAssets.js';
import {
  applyHearthfoldShelfFinishes,
  applyHearthfoldBeddingPalettes,
} from '../terrain/generation/HearthfoldCottage.js';
import { getConstructionPalette } from '../config/biome/ConstructionPalettes.js';
import {
  buildConstructionAssets,
  releaseConstructionAssets,
} from '../scene/terrain/ConstructionAssets.js';
import { clipCell, createBoxCell, subtractCell } from '../terrain/ConvexGeometry.js';

const clone = (value) => JSON.parse(JSON.stringify(value));
const DESIGNS = Object.freeze({
  familyCottage: { cols: 8, rows: 6, x: 45, z: 45, floors: ['Household room', 'Sleeping loft'] },
  longhouse: { cols: 12, rows: 6, x: 130, z: 45, floors: ['Communal hall'] },
  windmill: {
    cols: 6,
    rows: 6,
    x: 45,
    z: 125,
    floors: ['Receipt and packing', 'Milling floor', 'Grain feed and access'],
  },
  watermill: { cols: 7, rows: 7, x: 130, z: 125, floors: ['Milling and packing', 'Grain loft'] },
});

function exteriorBuilding(kind) {
  const design = DESIGNS[kind];
  const original = createStructure(
    createHearthfoldVillageSupport(kind, {
      id: `playable-${kind}`,
      xFeet: design.x,
      zFeet: design.z,
    })
  );
  const door = buildingEntryDoor(original);
  const point = buildingLocalToFeet(original, buildingWallPoint(original, door.side, door.u));
  const positioned = {
    ...original,
    xFeet: original.xFeet + Math.floor(point.x / 5) * 5 + 2.5 - point.x,
    zFeet: original.zFeet + Math.round(point.z / 5) * 5 - point.z,
  };
  const shifts = [
    0,
    ...Array.from({ length: 10 }, (_, index) => (index + 1) / 4).flatMap((value) => [
      value,
      -value,
    ]),
  ];
  for (const axis of ['x', 'z']) {
    const doors = buildingExteriorDoors(positioned).filter(
      (entry) => (['north', 'south'].includes(entry.side) ? 'x' : 'z') === axis
    );
    const shift = shifts.find((offset) =>
      doors.every((entry) => {
        const at =
          buildingLocalToFeet(positioned, buildingWallPoint(positioned, entry.side, entry.u))[
            axis
          ] + offset;
        return Math.abs(Math.floor(at / 5) * 5 + 2.5 - at) <= entry.widthFeet / 2 - 0.51;
      })
    );
    if (shift === undefined) throw new Error('All native entrances need a usable grid approach');
    positioned[`${axis}Feet`] += shift;
  }
  return createStructure(positioned);
}

function roundMillInterior(plan, area, map) {
  map.base = 'floor';
  const saved = createShapedInteriorAreaWalls(plan, area.id, {
    biomeKey: 'town',
    seed: map.terrain.seed,
    wallHeightFeet: 10,
  });
  saved.version = Math.max(saved.version, map.terrain.geometry.version);
  for (const volume of saved.volumes)
    if (volume.operation === 'add') {
      volume.materialColor = 0xbdb9ad;
      volume.materialStyle = 'stone';
    }
  const circle = area.shape.parts[0];
  const bays = area.shape.parts
    .filter(({ kind }) => kind === 'rectangle')
    .map((bay) =>
      createBoxCell({
        min: { x: bay.xFeet, y: -1001, z: bay.zFeet },
        max: { x: bay.xFeet + bay.widthFeet, y: 31, z: bay.zFeet + bay.depthFeet },
      })
    );
  const radius = circle.widthFeet / 2;
  const center = { x: radius, z: radius };
  const domain = createBoxCell({
    min: { x: 0, y: -1000, z: 0 },
    max: { x: area.widthFeet, y: 30, z: area.depthFeet },
  });
  for (let index = 0; index < 32; index++) {
    const angle = (index * Math.PI) / 16;
    const x = Math.cos(angle);
    const z = Math.sin(angle);
    let outside = clipCell(domain, {
      normal: { x: -x, y: 0, z: -z },
      distance: -(x * center.x + z * center.z + radius * Math.cos(Math.PI / 32)),
    });
    if (!outside) continue;
    const half = Math.PI / 32;
    for (const normal of [
      { x: Math.sin(angle - half), y: 0, z: -Math.cos(angle - half) },
      { x: -Math.sin(angle + half), y: 0, z: Math.cos(angle + half) },
    ]) {
      outside = clipCell(outside, {
        normal,
        distance: normal.x * center.x + normal.z * center.z,
      });
      if (!outside) break;
    }
    if (!outside) continue;
    let pieces = [outside];
    for (const bay of bays) pieces = pieces.flatMap((piece) => subtractCell(piece, bay));
    for (const [part, cell] of pieces.entries()) {
      const face = cell.faces.find(({ plane }) => plane.normal.y < -0.9);
      if (!face) throw new Error('The circular mill needs a closed exterior floor boundary');
      saved.volumes.push({
        id: `${area.id}:shape:exterior:${index}:${part}`,
        operation: 'subtract',
        layerId: 'ground',
        source: 'generated',
        bounds: cell.bounds,
        shape: { kind: 'prism', points: face.vertices.map(({ x, z }) => ({ x, z })) },
      });
    }
  }
  saved.volumes.push(
    ...map.terrain.geometry.volumes.filter(({ id }) => !id.startsWith(`${area.id}:outside:`))
  );
  map.terrain.geometry = saved;
}

function addLoftRooms(scene, map) {
  const walls = [
    hearthfoldInteriorPartition('family-loft-west', 10, 10, 20, Math.PI / 2),
    hearthfoldInteriorPartition('family-loft-divider', 25, 10, 20, Math.PI / 2),
    hearthfoldInteriorPartition('family-loft-parents', 17.5, 20, 15, 0, true),
    hearthfoldInteriorPartition('family-loft-children', 32.5, 20, 15, 0, true),
  ];
  map.terrain.geometry.structures ??= [];
  map.terrain.geometry.structures.push(...walls);
  map.terrain.geometry.volumes.push(...walls.flatMap(structureVolumes));
  scene.connections ??= [];
  for (const [id, x] of [
    ['family-loft-parents', 17.5],
    ['family-loft-children', 32.5],
  ]) {
    scene.connections.push({
      id: `${id}-door`,
      name: id.endsWith('parents') ? 'Parents bedroom' : 'Children bedroom',
      kind: 'door',
      open: false,
      locked: false,
      feature: { mapId: map.id, volumeIds: [`${id}-door`] },
      ends: [
        { mapId: map.id, positionFeet: { x, y: 0, z: 17.5 } },
        { mapId: map.id, positionFeet: { x, y: 0, z: 22.5 } },
      ],
      pathFeet: [],
    });
  }
}

function addMillMechanism(map, kind, floor) {
  const palette = getConstructionPalette('town');
  const center = kind === 'windmill' ? { x: 15, z: 15 } : { x: 17.5, z: 17.5 };
  const add = (name, min, max, role, shape) => {
    map.terrain.geometry.volumes.push({
      id: `${kind}-${floor}:machine:${name}`,
      operation: 'add',
      layerId: 'ground',
      source: 'generated',
      bounds: { min, max },
      ...(shape ? { shape } : {}),
      materialRole: role,
      materialColor: role === 'accent' ? 0xcbb878 : palette[role],
      materialStyle: role === 'timber' ? 'timber' : role === 'rock' ? 'stone' : 'none',
    });
  };
  const cylinder = (name, x, y, z, radius, depth, role, axis = 'y') => {
    const radii = { x: radius, y: radius, z: radius };
    radii[axis] = depth / 2;
    const min = { x: x - radii.x, y: y - radii.y, z: z - radii.z };
    const max = { x: x + radii.x, y: y + radii.y, z: z + radii.z };
    add(name, min, max, role, {
      kind: 'cylinder',
      axis,
      segments: 24,
      center: { x, y, z },
      radii,
    });
  };
  const beam = (name, x, y, z, width, height, depth) =>
    add(
      name,
      { x: x - width / 2, y, z: z - depth / 2 },
      { x: x + width / 2, y: y + height, z: z + depth / 2 },
      'timber'
    );
  const { x, z } = center;
  const grinding = kind === 'windmill' ? floor === 1 : floor === 0;
  cylinder('drive-shaft', x, 5, z, 0.3, 10, 'timber');
  if (grinding) {
    for (const dx of [-2.7, 2.7])
      for (const dz of [-2.7, 2.7]) beam(`bearing-${dx}-${dz}`, x + dx, 0, z + dz, 0.5, 3.8, 0.5);
    beam('bed-west', x - 2.7, 0.5, z, 0.6, 0.6, 6);
    beam('bed-east', x + 2.7, 0.5, z, 0.6, 0.6, 6);
    cylinder('bed-stone', x, 1.15, z, 2.8, 0.65, 'rock');
    cylinder('runner-stone', x, 1.85, z, 2.75, 0.6, 'rock');
    cylinder('wooden-drive-wheel', x, 4.4, z, 2.25, 0.45, 'timber');
    for (let index = 0; index < 16; index++) {
      const angle = (index * Math.PI) / 8;
      cylinder(
        `wheel-peg-${index}`,
        x + Math.cos(angle) * 2.1,
        4.9,
        z + Math.sin(angle) * 2.1,
        0.13,
        0.65,
        'timber'
      );
    }
    beam('hopper-support-west', x - 2.7, 3.6, z, 0.5, 0.45, 6);
    beam('hopper-support-east', x + 2.7, 3.6, z, 0.5, 0.45, 6);
    for (const [index, [dx, dz, w, d]] of [
      [-1.4, 0, 0.18, 2.8],
      [1.4, 0, 0.18, 2.8],
      [0, -1.4, 2.8, 0.18],
      [0, 1.4, 2.8, 0.18],
    ].entries())
      beam(`hopper-side-${index}`, x + dx, 3, z + dz, w, 1.2, d);
    cylinder('hopper-grain', x, 3.65, z, 1.23, 0.15, 'accent');
    if (kind === 'watermill') cylinder('waterwheel-axle', x / 2, 7.85, z, 0.28, x, 'timber', 'x');
  } else if (floor === 2 || kind === 'watermill') {
    for (const dx of [-2.2, 2.2]) beam(`feed-bin-${dx}`, x + dx, 0, z, 0.25, 3.6, 4.4);
    for (const dz of [-2.2, 2.2]) beam(`feed-bin-${dz}-end`, x, 0, z + dz, 4.4, 3.6, 0.25);
    cylinder('feed-grain', x, 3.1, z, 2, 0.2, 'accent');
  }
}

export function prepareHearthfoldVillageHomesLayout(input, context, options = {}) {
  const initial = blankPilot(input, context, options, {
    cols: 17,
    rows: 13,
    subject: 'village homes and mills review',
  });
  let scene = initial.scene;
  const ownerId = initial.id;
  ensureCampaignLocations(scene);
  initial.owner.grid.cols = Math.max(initial.owner.grid.cols, 38);
  initial.owner.grid.rows = Math.max(initial.owner.grid.rows, 36);
  initial.owner.terrain.heights = Array.from({ length: initial.owner.grid.rows }, () =>
    Array(initial.owner.grid.cols).fill(0)
  );
  initial.owner.name = 'Village Homes and Mills';
  initial.owner.terrain.biome = 'riverLake';
  initial.owner.terrain.treeDensity = 0;
  initial.owner.terrain.structureGenerationEnabled = false;
  initial.owner.terrain.geometry = { version: 3, structures: [], volumes: [] };
  const originalView = clone(scene.view);
  for (const [kind, design] of Object.entries(DESIGNS)) {
    const profile = HEARTHFOLD_VILLAGE_SUPPORT[kind];
    const owner = scene.maps.find(({ id }) => id === ownerId);
    const groundId = addBlankLocationMap(scene, owner, `${profile.name}: ${design.floors[0]}`, {
      grid: { ...owner.grid, cols: design.cols, rows: design.rows },
    });
    scene.view.mapId = groundId;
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
      zFeet: 0,
      widthFeet: design.cols * 5,
      depthFeet: design.rows * 5,
      ...(kind === 'windmill'
        ? {
            shape: {
              parts: [
                { kind: 'circle', xFeet: 0, zFeet: 0, widthFeet: 30, depthFeet: 30 },
                ...(index === 0
                  ? [{ kind: 'rectangle', xFeet: 15, zFeet: 25, widthFeet: 5, depthFeet: 5 }]
                  : []),
                ...profile.sourceWindows
                  .filter((window) => window.floor === index)
                  .map((window) => ({
                    kind: 'rectangle',
                    xFeet: window.side === 'west' ? 0 : window.side === 'east' ? 25 : 15,
                    zFeet: window.side === 'north' ? 0 : 15,
                    widthFeet: 5,
                    depthFeet: 5,
                  })),
              ],
            },
          }
        : {}),
    }));
    const connections = floors.slice(1).map((_, index) => {
      const xFeet = kind === 'windmill' ? (index ? 20 : 5) : 5;
      const zFeet = kind === 'windmill' ? 5 : 0;
      return {
        id: `${kind}-stairs-${index}`,
        kind: 'stairs',
        downDirection: 'south',
        stairProfile: 'hearthfold-straight',
        ends: [
          { areaId: areas[index].id, xFeet, zFeet },
          { areaId: areas[index + 1].id, xFeet, zFeet },
        ],
      };
    });
    const entrance = {
      id: `${kind}-entry`,
      kind: 'outside',
      ends: [{ areaId: areas[0].id, side: 'south', offsetFeet: 15, wallFeet: design.rows * 5 }],
    };
    const plan = { version: 1, floors, areas, connections: [...connections, entrance] };
    const prepared = prepareDungeonInteriorScene(scene, context, plan, {
      mapId: groundId,
      seed: owner.terrain.seed,
      biomeKey: 'town',
    });
    scene = prepared.scene;
    const layout = scene.interiorLayouts.at(-1);
    const generatedOutsideId = prepared.outsideMaps[0];
    const generatedOutside = scene.maps.find(({ id }) => id === generatedOutsideId);
    const entryRecord = layout.connections.find(({ connectionId }) => connectionId === entrance.id);
    if (!generatedOutside || !entryRecord)
      throw new Error('The village building needs its planned exterior entrance');
    scene.maps = scene.maps.filter(({ id }) => id !== generatedOutsideId);
    scene.locations = scene.locations.filter(({ id }) => id !== generatedOutside.locationId);
    scene.logicalPassages = scene.logicalPassages.filter(({ id }) => id !== entryRecord.passageId);
    layout.scenery = { densityMultiplier: 0, assetPack: 'hearthfold' };
    const maps = areas.map((area) =>
      scene.maps.find(
        (map) => map.id === layout.areas.find((entry) => entry.areaId === area.id).mapId
      )
    );
    for (const [index, map] of maps.entries()) {
      map.terrain.constructionVariant = kind === 'windmill' ? 5 : 0;
      if (kind === 'windmill') roundMillInterior(plan, areas[index], map);
      if (kind === 'familyCottage' && index === 1) addLoftRooms(scene, map);
      if (kind === 'windmill' || kind === 'watermill') addMillMechanism(map, kind, index);
    }
    for (const [index, connection] of connections.entries()) {
      const lower = maps[index];
      const upper = maps[index + 1];
      colorHearthfoldStairs(
        lower,
        areas[index].id,
        connection.id,
        getConstructionPalette('town').timber
      );
      const flight = interiorStairLayout(plan, connection);
      guardHearthfoldStairs(
        lower,
        upper,
        flight,
        (map, id, min, max, shape = null) => addHearthfoldTimber(map, id, min, max, { shape }),
        connection.id
      );
    }
    const building = exteriorBuilding(kind);
    const exterior = scene.maps.find(({ id }) => id === ownerId);
    exterior.terrain.geometry.structures.push(building);
    exterior.terrain.geometry.volumes.push(...structureVolumes(building));
    connectHearthfoldInteriorDoor(scene, ownerId, groundId, building, 15, design.rows * 5);
    if (kind === 'familyCottage')
      connectHearthfoldInteriorDoor(scene, ownerId, groundId, building, 10, design.cols * 5, {
        entryId: 'side',
        side: 'east',
      });
    if (kind === 'longhouse')
      connectHearthfoldInteriorDoor(scene, ownerId, groundId, building, 45, design.rows * 5, {
        entryId: 'loading',
      });
    if (kind === 'watermill')
      connectHearthfoldInteriorDoor(scene, ownerId, groundId, building, 15, 0, {
        entryId: 'rear',
        side: 'north',
      });
    entryRecord.passageId = `${building.id}-door`;
    layout.outsideMaps = [ownerId];
    scene = reconcileBuildingScene(scene, context, { ownerMapId: ownerId });
  }
  scene.view = originalView;
  scene.view.mapId = ownerId;
  scene.view.focusTokenId = null;
  Object.assign(scene.view.camera, {
    yaw: Math.PI / 4,
    pitch: 0.85,
    zoom: 0.8,
    topDown: false,
    manualLock: true,
  });
  const owner = scene.maps.find(({ id }) => id === ownerId);
  for (const [kind, design] of Object.entries(DESIGNS)) {
    const spec = owner.terrain.geometry.structures.find(({ id }) => id === `playable-${kind}`);
    const layout = scene.interiorLayouts.find(({ areas }) =>
      areas.some(({ areaId }) => areaId === `${kind}-room-0`)
    );
    for (let floor = 0; floor < design.floors.length; floor++) {
      const { mapId } = layout.areas.find(({ areaId }) => areaId === `${kind}-room-${floor}`);
      const map = scene.maps.find(({ id }) => id === mapId);
      map.terrain.placeables = hearthfoldVillageInteriorWindows(map, spec, floor);
      if (map.terrain.placeables.length) addHearthfoldWindows(scene, owner, map, floor, spec);
      if (kind === 'windmill')
        for (const passage of scene.logicalPassages.filter(
          (passage) => passage.version === 6 && passage.ends[1].mapId === mapId
        )) {
          const end = passage.ends[1];
          const horizontal = ['north', 'south'].includes(end.side);
          const normal = horizontal ? 'z' : 'x';
          const along = horizontal ? 'x' : 'z';
          const aperture = owner.terrain.geometry.volumes.find(
            ({ id }) => id === passage.building.apertureId
          ).bounds;
          const width = aperture.max[along] - aperture.min[along];
          const min = { x: 0, y: passage.window.sillFeet, z: 0 };
          const max = {
            x: map.grid.cols * 5,
            y: passage.window.sillFeet + passage.window.heightFeet,
            z: map.grid.rows * 5,
          };
          min[normal] = Math.max(0, end.wallFeet - 1);
          max[normal] = Math.min(max[normal], end.wallFeet + 1);
          min[along] = passage.window.interior[along] - width / 2;
          max[along] = passage.window.interior[along] + width / 2;
          map.terrain.geometry.volumes.push({
            id: `${passage.id}:interior-reveal`,
            operation: 'subtract',
            layerId: 'ground',
            source: 'generated',
            bounds: { min, max },
          });
        }
    }
  }
  scene.view.camera.target = {
    x: (90 * owner.grid.tileWorldSize) / 5,
    y: 0,
    z: (85 * owner.grid.tileWorldSize) / 5,
  };
  return validateScene(scene, context);
}

function furnishings(kind, floor, map) {
  const placements = kind === 'windmill' ? [] : hearthfoldTimberFloorPlacements(map);
  placements.push(...map.terrain.placeables);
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
  const stock = (x, z, variant) => {
    add(K.grainPile, x, z, variant ? Math.PI / 2 : 0);
    add(K.grainSack, x + 3.5, z + 0.7, Math.PI * 0.8);
    add(K.openGrain, x + 2.25, z + 4, Math.PI / 2);
  };
  if (kind === 'familyCottage' && floor === 0) {
    table(23, 18);
    add(C.hearth, 37.79, 26, -Math.PI / 2);
    add(D.sofa, 1.47, 24.5, Math.PI / 2);
    add(L.table, 6, 27.5);
    add(D.candles, 6, 27.5, 0, 2.55, 'path');
    add(S.shelves, 39.35, 5, -Math.PI / 2);
    add(S.shelves, 39.35, 18.5, -Math.PI / 2);
    add(C.bookshelf, 22.5, 0.75);
    add(C.table, 31.5, 7.5);
    add(D.bowls, 31.5, 7.5, 0, 2.75, 'path');
    add(T.wardrobe, 1.3, 4.5, Math.PI / 2);
    add(C.wovenRug, 7.5, 24.5, 0, 0, 'path');
  } else if (kind === 'familyCottage') {
    add(T.bed, 21, 3.78);
    add(I.nightstand, 17.05, 1.25);
    add(D.candles, 17.05, 1.25, 0, 2.08, 'path');
    add(I.bunkBed, 28, 15.91, Math.PI);
    add(I.bunkBed, 37.45, 3.59);
    add(I.blanketChest, 27.5, 1.2);
    add(T.wardrobe, 22.5, 18.7, Math.PI);
    add(C.bookshelf, 0.75, 25, Math.PI / 2);
    add(I.blanketChest, 37.5, 28.8, Math.PI);
    add(C.table, 22.5, 27);
    add(C.chair, 22.5, 24);
    add(D.candles, 22.5, 27, 0, 2.75, 'path');
    add(I.blanketChest, 12.5, 28.8, Math.PI);
    add(C.wovenRug, 18, 12.5, 0, 0, 'path');
    add(C.wovenRug, 32.5, 12.5, 0, 0, 'path');
  } else if (kind === 'longhouse') {
    for (const offset of [0, 45]) {
      add(I.bunkBed, offset + 3, 3.59);
      add(I.bunkBed, offset + 12.45, 3.59);
      add(I.blanketChest, offset + 3, 10);
      add(I.blanketChest, offset + 12.45, 10);
      if (offset) {
        add(I.bunkBed, 56.41, 25, -Math.PI / 2);
        add(I.blanketChest, 51.3, 25, -Math.PI / 2);
      } else {
        add(I.bunkBed, 3, 26.41, Math.PI);
        add(I.blanketChest, 3, 20, Math.PI);
      }
    }
    table(22.5, 10);
    table(37.5, 10);
    add(C.hearth, 30, 2.21);
    add(S.shelves, 35, 29.35, Math.PI);
    add(T.wardrobe, 58.7, 14, -Math.PI / 2);
    add(C.table, 35, 21.5);
    add(D.bowls, 35, 21.5, 0, 2.75, 'path');
    add(D.flour, 37.5, 27.5);
    add(C.wovenRug, 30, 16, 0, 0, 'path');
  } else {
    if (kind === 'windmill') {
      if (floor === 0) {
        stock(16, 6.25, false);
        add(C.table, 20, 24);
        add(M.scales, 20, 24, 0, 2.75, 'path');
        add(K.grainSack, 23, 17.5, Math.PI / 2);
        add(K.grainSack, 24, 21, Math.PI * 0.8);
      }
      if (floor === 1) {
        add(K.campaignChest, 8, 24);
        for (const [x, z] of [
          [11, 24],
          [14, 25],
          [17, 26.5],
        ])
          add(D.flour, x, z, x % 2 ? Math.PI / 2 : 0);
      }
      if (floor === 2) {
        stock(7.5, 15, false);
        add(K.grainSack, 12.5, 24);
        add(K.grainSack, 15.5, 25, Math.PI / 2);
        add(K.grainSack, 18, 4);
      }
    } else {
      stock(28, 4.5, false);
      stock(28, 30, false);
      stock(10, 30, false);
      add(C.table, 28, 18.5, Math.PI / 2);
      add(M.scales, 28, 18.5, Math.PI / 2, 2.75, 'path');
      add(K.campaignChest, 33.5, 25, -Math.PI / 2);
      if (floor === 0) add(D.flour, 22.5, 26.5);
      else stock(13.5, 24, false);
    }
  }
  return applyHearthfoldShelfFinishes(
    applyHearthfoldBeddingPalettes(placements),
    map,
    HEARTHFOLD_VILLAGE_SUPPORT[kind].version,
    floor
  );
}

export async function prepareHearthfoldVillageHomesReview(
  input,
  context,
  gameManager,
  options = {}
) {
  const scene = prepareHearthfoldVillageHomesLayout(input, context, options);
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
      await stagePilotFurniture(gameManager, cache, map, furnishings(kind, floor, map), { world });
    }
  }
  return validateScene(scene, context);
}
