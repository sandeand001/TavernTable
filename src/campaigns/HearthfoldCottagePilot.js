import CampaignWorld from './CampaignWorld.js';
import { reconcileBuildingScene } from './BuildingAssembly.js';
import { validateScene } from './CampaignScene.js';
import { hearthfoldBuildingInteriorSpec } from './HearthfoldBuildingView.js';
import { addBlankLocationMap, ensureCampaignLocations } from './CampaignLocations.js';
import { prepareDungeonInteriorScene } from './InteriorDungeonAssembly.js';
import { interiorStairLayout } from './InteriorStairGeometry.js';
import { createInteriorExteriorWalls } from './InteriorExteriorWalls.js';
import { createStructure, structureVolumes } from '../terrain/ConstructionBlueprints.js';
import {
  buildingEntryDoor,
  buildingExteriorDoor,
  buildingExteriorDoorLocalPoint,
  buildingLevelElevation,
  buildingLevels,
  buildingLocalToFeet,
  buildingWallPoint,
  HEARTHFOLD_SMITHY_FLOOR_RISE_FEET,
} from '../terrain/BuildingModel.js';
import {
  HEARTHFOLD_CHAPEL_KIT,
  HEARTHFOLD_CHAPEL_VERSION,
  HEARTHFOLD_INN_FACADE_WINDOWS,
  HEARTHFOLD_INTERIOR_WINDOW,
  HEARTHFOLD_INTERIOR_WINDOWS,
  HEARTHFOLD_SMITHY_VERSION,
} from '../config/assets/HearthfoldAssets.js';
import {
  HEARTHFOLD_VILLAGE_SUPPORT,
  getHearthfoldVillageSupport,
} from '../config/assets/HearthfoldVillageAssets.js';
import { mappedWindowView } from './CampaignLogicalPassages.js';
import { mapFeetToCampaign, campaignToMapFeet } from './CampaignCoordinates.js';
import {
  getConstructionAppearance,
  getConstructionPalette,
} from '../config/biome/ConstructionPalettes.js';
import { darkenColor, lightenColor } from '../utils/color/ColorUtils.js';
import {
  createHearthfoldBakery,
  createHearthfoldBarn,
  createHearthfoldCarpenter,
  createHearthfoldChapel,
  createHearthfoldCottage,
  createHearthfoldCooper,
  createHearthfoldHerbalist,
  createHearthfoldHealer,
  createHearthfoldInn,
  createHearthfoldLogHome,
  createHearthfoldMerchantResidence,
  createHearthfoldSmithy,
  createHearthfoldTailor,
  createHearthfoldTavern,
  createHearthfoldTownhouse,
  createHearthfoldVillageShop,
  createHearthfoldWeaver,
  createHearthfoldFarmhouse,
  createHearthfoldStable,
  createHearthfoldGranary,
  hearthfoldBuildingFurniture,
  hearthfoldBuildingWindowFacades,
  hearthfoldBuildingYardFurniture,
  hearthfoldOpenBuildingWindowFeatures,
  hearthfoldPlayableChapelPlacements,
  hearthfoldPlayableCompactPlacements,
  hearthfoldPlayableInnPlacements,
  hearthfoldPlayableResidencePlacements,
  hearthfoldPlayableShopPlacements,
  hearthfoldPlayableTavernPlacements,
  HEARTHFOLD_BUILDING_FLOOR_RISE_FEET,
  HEARTHFOLD_CHAPEL_FLOOR_RISE_FEET,
} from '../terrain/generation/HearthfoldCottage.js';
import { prepareBiomePlacements } from '../scene/terrain/PrepareBiomePlacements.js';
import {
  buildConstructionAssets,
  releaseConstructionAssets,
} from '../scene/terrain/ConstructionAssets.js';

export function blankPilot(input, context, { ownerMapId } = {}, { cols, rows, subject }) {
  const scene = CampaignWorld.fromScene(input, context).save();
  const id = ownerMapId ?? scene.view.mapId;
  const owner = scene.maps.find((map) => map.id === id);
  if (
    !owner ||
    owner.base !== 'ground' ||
    owner.grid.plannedInterior ||
    owner.terrain.cavern ||
    owner.grid.cols < cols ||
    owner.grid.rows < rows ||
    owner.terrain.heights.some((row) => row.some((height) => height !== 0)) ||
    owner.terrain.placeables.length ||
    owner.terrain.geometry?.volumes.length ||
    owner.terrain.geometry?.structures?.length ||
    scene.creatures.some((creature) => creature.mapId === id) ||
    scene.maps.some((map) => map.building?.ownerMapId === id) ||
    (scene.connections || []).some(
      (connection) =>
        connection.feature.mapId === id || connection.ends.some((end) => end.mapId === id)
    ) ||
    (scene.logicalPassages || []).some((passage) => passage.ends.some((end) => end.mapId === id))
  )
    throw new Error(
      `The ${subject} requires a separate blank, level map of at least ${cols} by ${rows} squares`
    );
  return { scene, owner, id };
}

export function connectHearthfoldInteriorDoor(
  scene,
  ownerMapId,
  interiorMapId,
  building,
  offsetFeet,
  wallFeet,
  { entryId, side = 'south', kind = 'door' } = {}
) {
  if (!['door', 'outside'].includes(kind))
    throw new Error('Choose a mapped door or open building entrance');
  const entry = buildingExteriorDoor(building, entryId);
  const point = buildingLocalToFeet(building, buildingExteriorDoorLocalPoint(building, entry.id));
  const sides = ['north', 'east', 'south', 'west'];
  const quarter = ((Math.round(building.angleRadians / (Math.PI / 2)) % 4) + 4) % 4;
  const exteriorSide = sides[(sides.indexOf(entry.side) + 2 + quarter) % 4];
  const along = ['north', 'south'].includes(exteriorSide) ? 'x' : 'z';
  const normal = along === 'x' ? 'z' : 'x';
  scene.logicalPassages.push({
    version: 5,
    id: entryId ? `${building.id}-${entryId}-door` : `${building.id}-door`,
    kind,
    ...(kind === 'door' ? { open: false, locked: false } : {}),
    building: { ownerMapId, structureId: building.id, ...(entryId ? { entryId } : {}) },
    ends: [
      {
        mapId: ownerMapId,
        side: exteriorSide,
        offsetFeet: Math.floor(point[along] / 5) * 5,
        wallFeet: point[normal],
        heightFeet: point.y,
      },
      { mapId: interiorMapId, side, offsetFeet, wallFeet, heightFeet: 0 },
    ],
  });
}

export function bindHearthfoldOutsideEntrance(scene, layout, outsideId, ownerId, passage) {
  const outside = scene.maps.find(({ id }) => id === outsideId);
  const connection = layout.connections[0];
  if (
    !outside ||
    !connection ||
    !layout.outsideMaps.includes(outsideId) ||
    !scene.maps.some(({ id }) => id === ownerId) ||
    !passage.ends.some(({ mapId }) => mapId === ownerId)
  )
    throw new Error('A native interior entrance needs its generated outside map and real owner');
  scene.maps = scene.maps.filter(({ id }) => id !== outsideId);
  scene.locations = scene.locations.filter(({ id }) => id !== outside.locationId);
  scene.logicalPassages = scene.logicalPassages.filter(
    (entry) => entry.id !== connection.passageId && entry !== passage
  );
  connection.passageId = passage.id;
  layout.outsideMaps = [ownerId];
  scene.logicalPassages.push(passage);
}

export function connectHearthfoldNativeDoor(
  scene,
  owner,
  inside,
  spec,
  entry,
  { sameMap = false, kind = 'door', name = entry.id } = {}
) {
  const local = buildingExteriorDoorLocalPoint(spec, entry.id);
  const wall = buildingLocalToFeet(spec, local);
  const direction = {
    north: { x: 0, z: -1 },
    east: { x: 1, z: 0 },
    south: { x: 0, z: 1 },
    west: { x: -1, z: 0 },
  }[entry.side];
  const interior = {
    x: inside.building.offsetX + spec.lengthFeet / 2 + local.x,
    y: 0,
    z: inside.building.offsetZ + spec.widthFeet / 2 + local.z,
  };
  const apertures = owner.terrain.geometry.volumes.filter(
    (volume) =>
      volume.operation === 'subtract' &&
      volume.bounds.min.y >= -0.01 &&
      ['x', 'y', 'z'].every(
        (axis) =>
          wall[axis] >= volume.bounds.min[axis] - 1e-5 &&
          wall[axis] <= volume.bounds.max[axis] + 1e-5
      )
  );
  if (apertures.length !== 1)
    throw new Error(
      `Native doorway ${spec.id}/${entry.id} requires one physical aperture; found ${apertures.length}`
    );
  const featureMap = sameMap ? inside : owner;
  let aperture = apertures[0];
  if (sameMap) {
    const transform = (point) => campaignToMapFeet(inside, mapFeetToCampaign(owner, point));
    const corners = [aperture.bounds.min.x, aperture.bounds.max.x].flatMap((x) =>
      [aperture.bounds.min.z, aperture.bounds.max.z].flatMap((z) =>
        [aperture.bounds.min.y, aperture.bounds.max.y].map((y) => transform({ x, y, z }))
      )
    );
    aperture = {
      ...aperture,
      id: `${spec.id}-native-${entry.id}-aperture`,
      bounds: Object.fromEntries(
        ['min', 'max'].map((edge) => [
          edge,
          Object.fromEntries(
            ['x', 'y', 'z'].map((axis) => [
              axis,
              Math[edge](...corners.map((point) => point[axis])),
            ])
          ),
        ])
      ),
      ...(aperture.shape
        ? {
            shape: {
              ...aperture.shape,
              vertices: aperture.shape.vertices.map(transform),
            },
          }
        : {}),
    };
    delete aperture.structureId;
    inside.terrain.geometry.volumes.push(aperture);
  }
  const outer = sameMap
    ? { ...interior, x: interior.x + direction.x * 2.5, z: interior.z + direction.z * 2.5 }
    : buildingLocalToFeet(spec, {
        ...local,
        x: local.x + direction.x * 2.5,
        z: local.z + direction.z * 2.5,
      });
  scene.connections.push({
    id: `${spec.id}-native-${entry.id}`,
    name,
    kind,
    ...(kind === 'door' ? { open: false, locked: false } : {}),
    feature: { mapId: featureMap.id, volumeIds: [aperture.id] },
    ends: [
      { mapId: featureMap.id, positionFeet: outer },
      {
        mapId: inside.id,
        positionFeet: {
          ...interior,
          x: interior.x - direction.x * 2.5,
          z: interior.z - direction.z * 2.5,
        },
      },
    ],
    pathFeet: [],
  });
}

function assemblePilot(scene, owner, id, context, structures, name) {
  const xFeet = (Math.floor(owner.grid.cols / 2) + 0.5) * 5;
  const zFeet = (Math.floor(owner.grid.rows / 2) + 0.5) * 5;
  owner.name = name;
  owner.terrain.biome = 'town';
  owner.terrain.treeDensity = 0;
  owner.terrain.geometry = {
    version: 3,
    structures,
    volumes: structures.flatMap(structureVolumes),
  };
  scene.view.mapId = id;
  scene.view.focusTokenId = null;
  scene.view.camera.target = {
    x: (xFeet * owner.grid.tileWorldSize) / 5,
    y: (HEARTHFOLD_BUILDING_FLOOR_RISE_FEET * owner.grid.tileWorldSize) / 5,
    z: (zFeet * owner.grid.tileWorldSize) / 5,
  };
  return reconcileBuildingScene(scene, context, { ownerMapId: id });
}

function alignShowcaseEntrance(input) {
  const spec = createStructure(input);
  if (spec.building.entranceStyle === 'level') {
    const entry = buildingEntryDoor(spec);
    const point = buildingLocalToFeet(spec, buildingWallPoint(spec, entry.side, entry.u));
    return createStructure({ ...spec, zFeet: spec.zFeet + Math.round(point.z / 5) * 5 - point.z });
  }
  const suffix = spec.appearance?.kit === HEARTHFOLD_SMITHY_VERSION ? 'floor-surface' : 'porch';
  const edge = structureVolumes(spec).find(({ id }) => id === `${spec.id}-${suffix}`);
  if (!edge) throw new Error('Each showcased building requires a physical entrance landing');
  // Keep the outside edge on a grid line so neighboring cell centers clear the landing.
  const zFeet = spec.zFeet + Math.round(edge.bounds.max.z / 5) * 5 - edge.bounds.max.z;
  return createStructure({ ...spec, zFeet });
}

export function hearthfoldInteriorPartition(
  id,
  x,
  z,
  length,
  angleRadians = 0,
  opening = false,
  appearance = getConstructionAppearance('town')
) {
  return createStructure({
    id,
    kind: 'wall',
    source: 'generated',
    xFeet: x,
    zFeet: z,
    baseFeet: 0,
    heightFeet: 10,
    lengthFeet: length,
    widthFeet: 1,
    angleRadians,
    appearance,
    ...(opening ? { opening: true, openingWidthFeet: 5, openingHeightFeet: 8 } : {}),
  });
}

export function addHearthfoldInteriorPartition(
  scene,
  map,
  id,
  name,
  x,
  z,
  length,
  angle = 0,
  door = false,
  appearance = getConstructionAppearance('town')
) {
  if (!Number.isFinite(length) || length <= 0 || !Number.isFinite(angle))
    throw new Error('A room partition requires a positive length and a finite angle');
  if (length < 5 && !door) {
    // Short wall returns are authored geometry, not standalone editor structures.
    const horizontal = Math.abs(Math.sin(angle)) < 1e-6;
    if (!horizontal && Math.abs(Math.cos(angle)) >= 1e-6)
      throw new Error('A short room partition must align with its wall');
    map.terrain.geometry.volumes.push({
      id,
      layerId: 'ground',
      operation: 'add',
      source: 'generated',
      bounds: {
        min: { x: x - (horizontal ? length : 1) / 2, y: 0, z: z - (horizontal ? 1 : length) / 2 },
        max: { x: x + (horizontal ? length : 1) / 2, y: 10, z: z + (horizontal ? 1 : length) / 2 },
      },
      materialRole: 'masonry',
      materialColor: appearance.wallColor,
      materialStyle: appearance.wallMaterial,
    });
    return;
  }
  const wall = hearthfoldInteriorPartition(id, x, z, length, angle, door, appearance);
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

export function addHearthfoldTimber(map, id, min, max, { shape = null, layerId = 'ground' } = {}) {
  map.terrain.geometry.volumes.push({
    id,
    layerId,
    operation: 'add',
    bounds: { min, max },
    ...(shape ? { shape } : {}),
    materialRole: 'timber',
    materialColor: getConstructionPalette('town').timber,
    materialStyle: 'timber',
    source: 'generated',
  });
}

export function guardHearthfoldStairs(ground, upper, flight, addTimber, prefix) {
  const top = flight.lowerPath.at(-2);
  const bottom = flight.lowerPath[1];
  const landing = flight.lowerPath.at(-1);
  if (
    ![0, 2].includes(flight.turns) ||
    Math.abs(top.x - bottom.x) > 1e-6 ||
    Math.abs(top.z - bottom.z) < 1e-6
  )
    throw new Error('The Hearthfold staircase no longer fits its landing');
  if (top.z > bottom.z) {
    const reflect = (point, map) => ({ ...point, z: map.grid.rows * 5 - point.z });
    return guardHearthfoldStairs(
      ground,
      upper,
      {
        ...flight,
        turns: 0,
        lowerPath: flight.lowerPath.map((point) => reflect(point, ground)),
        upperPath: flight.upperPath.map((point) => reflect(point, upper)),
      },
      (map, id, min, max, shape) => {
        const first = reflect(max, map),
          last = reflect(min, map);
        addTimber(
          map,
          id,
          { ...min, z: first.z },
          { ...max, z: last.z },
          shape
            ? {
                ...shape,
                vertices: shape.vertices.map((point) => reflect(point, map)),
                faces: shape.faces.map((face) => [...face].reverse()),
              }
            : null
        );
      },
      prefix
    );
  }
  const stairX = top.x;
  const railStart = Math.max(0.2, landing.z - 2.5);
  addTimber(
    ground,
    `${prefix}-stair-landing`,
    { x: stairX - 2.5, y: 9.75, z: landing.z - 2.5 },
    { x: stairX + 2.5, y: 10, z: top.z }
  );
  for (const [side, x] of [stairX - 2.2, stairX + 2.2].entries()) {
    const high = top.y + 2.5;
    const low = bottom.y + 2.5;
    const left = x - 0.15;
    const right = x + 0.15;
    const vertices = [
      { x: left, y: high, z: top.z },
      { x: right, y: high, z: top.z },
      { x: right, y: low, z: bottom.z },
      { x: left, y: low, z: bottom.z },
      { x: left, y: high + 0.3, z: top.z },
      { x: right, y: high + 0.3, z: top.z },
      { x: right, y: low + 0.3, z: bottom.z },
      { x: left, y: low + 0.3, z: bottom.z },
    ];
    addTimber(
      ground,
      `${prefix}-stair-handrail-${side}`,
      { x: left, y: low, z: top.z },
      { x: right, y: high + 0.3, z: bottom.z },
      {
        kind: 'polyhedron',
        vertices,
        faces: [
          [0, 3, 2, 1],
          [4, 5, 6, 7],
          [0, 1, 5, 4],
          [1, 2, 6, 5],
          [2, 3, 7, 6],
          [3, 0, 4, 7],
        ],
      }
    );
    for (const index of [0, 5, 10, 14]) {
      const step = flight.lowerPath[index + 1];
      addTimber(
        ground,
        `${prefix}-stair-baluster-${side}-${index}`,
        { x: left, y: step.y, z: step.z - 0.15 },
        { x: right, y: step.y + 2.8, z: step.z + 0.15 }
      );
    }
  }
  ground.terrain.geometry.version = Math.max(ground.terrain.geometry.version, 2);
  for (const [index, [x1, z1, x2, z2]] of [
    [stairX - 2.5, railStart, stairX - 2.5, top.z],
    [stairX + 2.5, railStart, stairX + 2.5, top.z],
    [stairX - 2.5, railStart, stairX + 2.5, railStart],
  ].entries())
    addTimber(
      ground,
      `${prefix}-stair-landing-rail-${index}`,
      { x: Math.min(x1, x2) - 0.15, y: 12.5, z: Math.min(z1, z2) - 0.15 },
      { x: Math.max(x1, x2) + 0.15, y: 12.8, z: Math.max(z1, z2) + 0.15 }
    );
  for (const [index, [x, z]] of [
    [stairX - 2.5, railStart],
    [stairX + 2.5, railStart],
    [stairX - 2.5, top.z],
    [stairX + 2.5, top.z],
  ].entries())
    addTimber(
      ground,
      `${prefix}-stair-landing-post-${index}`,
      { x: x - 0.2, y: index < 2 ? 0 : 10, z: z - 0.2 },
      { x: x + 0.2, y: 12.8, z: z + 0.2 }
    );
  const upperTop = flight.upperPath.at(-2);
  const upperX = upperTop.x;
  for (const [index, [x1, z1, x2, z2]] of [
    [upperX - 2.63, upperTop.z, upperX - 2.63, upperTop.z + 5],
    [upperX + 2.63, upperTop.z, upperX + 2.63, upperTop.z + 5],
    [upperX - 2.5, upperTop.z + 5.13, upperX + 2.5, upperTop.z + 5.13],
  ].entries())
    addTimber(
      upper,
      `${prefix}-upper-stair-rail-${index}`,
      { x: Math.min(x1, x2) - 0.12, y: 2.5, z: Math.min(z1, z2) - 0.12 },
      { x: Math.max(x1, x2) + 0.12, y: 2.8, z: Math.max(z1, z2) + 0.12 }
    );
  for (const [index, [x, z]] of [
    [upperX - 2.7, upperTop.z],
    [upperX + 2.7, upperTop.z],
    [upperX - 2.7, upperTop.z + 5.2],
    [upperX + 2.7, upperTop.z + 5.2],
  ].entries())
    addTimber(
      upper,
      `${prefix}-upper-stair-post-${index}`,
      { x: x - 0.18, y: 0, z: z - 0.18 },
      { x: x + 0.18, y: 2.8, z: z + 0.18 }
    );
}

export function colorHearthfoldStairs(ground, areaId, connectionId, timber) {
  for (const volume of ground.terrain.geometry.volumes)
    if (volume.id.startsWith(`${areaId}:stairs:${connectionId}:`) && volume.operation === 'add') {
      const trim = volume.id.includes(':trim:');
      volume.materialRole = 'timber';
      volume.materialColor = trim
        ? darkenColor(timber, 0.35)
        : /:step-\d+$/.test(volume.id)
          ? lightenColor(timber, 0.3)
          : timber;
      volume.materialStyle = trim ? 'none' : 'timber';
    }
}

function addHearthfoldBar(map, prefix) {
  const timber = getConstructionPalette('town').timber;
  for (const [id, min, max, color] of [
    [`${prefix}-bar-counter`, { x: 41, y: 0, z: 10.2 }, { x: 56, y: 3, z: 11.7 }, timber],
    [
      `${prefix}-bar-top`,
      { x: 40.8, y: 3, z: 10 },
      { x: 56.2, y: 3.25, z: 11.9 },
      darkenColor(timber, 0.18),
    ],
  ])
    map.terrain.geometry.volumes.push({
      id,
      layerId: 'ground',
      operation: 'add',
      bounds: { min, max },
      materialRole: 'timber',
      materialColor: color,
      materialStyle: 'timber',
      source: 'generated',
    });
  map.terrain.geometry.version = Math.max(map.terrain.geometry.version, 2);
}

export function prepareHearthfoldCottageLayout(input, context, options = {}) {
  const { scene, owner, id } = blankPilot(input, context, options, {
    cols: 7,
    rows: 7,
    subject: 'cottage pilot',
  });
  const xFeet = (Math.floor(owner.grid.cols / 2) + 0.5) * 5;
  const zFeet = (Math.floor(owner.grid.rows / 2) + 0.5) * 5;
  const cottage = createStructure(
    createHearthfoldCottage({
      id: 'hearthfold-cottage-pilot',
      xFeet,
      zFeet,
      baseFeet: HEARTHFOLD_BUILDING_FLOOR_RISE_FEET,
    })
  );
  return assemblePilot(scene, owner, id, context, [cottage], 'Cottage exterior');
}

export function prepareHearthfoldBuildingShowcaseLayout(input, context, options = {}) {
  const { scene, owner, id } = blankPilot(input, context, options, {
    cols: 25,
    rows: 7,
    subject: 'building showcase',
  });
  const xFeet = (Math.floor(owner.grid.cols / 2) + 0.5) * 5;
  const zFeet = (Math.floor(owner.grid.rows / 2) + 0.5) * 5;
  const baseFeet = HEARTHFOLD_BUILDING_FLOOR_RISE_FEET;
  const structures = [
    createHearthfoldLogHome({
      id: 'hearthfold-showcase-log-home',
      xFeet: xFeet - 37.5,
      zFeet,
      baseFeet,
    }),
    createHearthfoldCottage({ id: 'hearthfold-showcase-cottage', xFeet, zFeet, baseFeet }),
    createHearthfoldVillageShop({
      id: 'hearthfold-showcase-shop',
      xFeet: xFeet + 37.5,
      zFeet,
      baseFeet,
    }),
  ].map(alignShowcaseEntrance);
  return assemblePilot(scene, owner, id, context, structures, 'Hearthfold building showcase');
}

export function prepareHearthfoldTownhouseShowcaseLayout(input, context, options = {}) {
  const { scene, owner, id } = blankPilot(input, context, options, {
    cols: 25,
    rows: 17,
    subject: 'townhouse showcase',
  });
  const xFeet = (Math.floor(owner.grid.cols / 2) + 0.5) * 5;
  const zFeet = (Math.floor(owner.grid.rows / 2) + 0.5) * 5;
  const baseFeet = HEARTHFOLD_BUILDING_FLOOR_RISE_FEET;
  const structures = [
    createHearthfoldLogHome({
      id: 'hearthfold-townhouse-showcase-log-home',
      xFeet: xFeet - 37.5,
      zFeet: zFeet - 22.5,
      baseFeet,
    }),
    createHearthfoldCottage({
      id: 'hearthfold-townhouse-showcase-cottage',
      xFeet,
      zFeet: zFeet - 22.5,
      baseFeet,
    }),
    createHearthfoldVillageShop({
      id: 'hearthfold-townhouse-showcase-shop',
      xFeet: xFeet + 37.5,
      zFeet: zFeet - 22.5,
      baseFeet,
    }),
    createHearthfoldTownhouse({
      id: 'hearthfold-townhouse-showcase-townhouse',
      xFeet,
      zFeet: zFeet + 22.5,
      baseFeet,
    }),
  ].map(alignShowcaseEntrance);
  return assemblePilot(scene, owner, id, context, structures, 'Hearthfold townhouse showcase');
}

export function prepareHearthfoldSmithyShowcaseLayout(input, context, options = {}) {
  const { scene, owner, id } = blankPilot(input, context, options, {
    cols: 17,
    rows: 9,
    subject: 'blacksmith showcase',
  });
  const xFeet = (Math.floor(owner.grid.cols / 2) + 0.5) * 5;
  const zFeet = (Math.floor(owner.grid.rows / 2) + 0.5) * 5;
  const structures = [
    createHearthfoldCottage({
      id: 'hearthfold-smithy-showcase-cottage',
      xFeet: xFeet - 25,
      zFeet,
      baseFeet: HEARTHFOLD_BUILDING_FLOOR_RISE_FEET,
    }),
    createHearthfoldSmithy({
      id: 'hearthfold-smithy-showcase-smithy',
      xFeet: xFeet + 25,
      zFeet,
      baseFeet: HEARTHFOLD_SMITHY_FLOOR_RISE_FEET,
    }),
  ].map(alignShowcaseEntrance);
  return assemblePilot(scene, owner, id, context, structures, 'Hearthfold blacksmith showcase');
}

export function prepareHearthfoldTradeShowcaseLayout(input, context, options = {}) {
  const { scene, owner, id } = blankPilot(input, context, options, {
    cols: 25,
    rows: 11,
    subject: 'trade showcase',
  });
  const xFeet = (Math.floor(owner.grid.cols / 2) + 0.5) * 5;
  const zFeet = (Math.floor(owner.grid.rows / 2) + 0.5) * 5;
  const baseFeet = HEARTHFOLD_BUILDING_FLOOR_RISE_FEET;
  const structures = [
    createHearthfoldBakery({
      id: 'hearthfold-trade-showcase-bakery',
      xFeet: xFeet - 45,
      zFeet,
      baseFeet,
    }),
    createHearthfoldCarpenter({
      id: 'hearthfold-trade-showcase-carpenter',
      xFeet,
      zFeet,
      baseFeet,
    }),
    createHearthfoldCooper({
      id: 'hearthfold-trade-showcase-cooper',
      xFeet: xFeet + 45,
      zFeet,
      baseFeet,
    }),
  ].map(alignShowcaseEntrance);
  return assemblePilot(scene, owner, id, context, structures, 'Hearthfold village trades');
}

export function prepareHearthfoldWorkshopShowcaseLayout(input, context, options = {}) {
  const { scene, owner, id } = blankPilot(input, context, options, {
    cols: 25,
    rows: 11,
    subject: 'workshop showcase',
  });
  const xFeet = (Math.floor(owner.grid.cols / 2) + 0.5) * 5;
  const zFeet = (Math.floor(owner.grid.rows / 2) + 0.5) * 5;
  const baseFeet = HEARTHFOLD_BUILDING_FLOOR_RISE_FEET;
  const structures = [
    createHearthfoldWeaver({
      id: 'hearthfold-workshop-showcase-weaver',
      xFeet: xFeet - 45,
      zFeet,
      baseFeet,
    }),
    createHearthfoldTailor({
      id: 'hearthfold-workshop-showcase-tailor',
      xFeet,
      zFeet,
      baseFeet,
    }),
    createHearthfoldHerbalist({
      id: 'hearthfold-workshop-showcase-herbalist',
      xFeet: xFeet + 45,
      zFeet,
      baseFeet,
    }),
  ].map(alignShowcaseEntrance);
  return assemblePilot(scene, owner, id, context, structures, 'Hearthfold village workshops');
}

export function prepareHearthfoldVenueShowcaseLayout(input, context, options = {}) {
  const { scene, owner, id } = blankPilot(input, context, options, {
    cols: 25,
    rows: 13,
    subject: 'venue showcase',
  });
  const xFeet = (Math.floor(owner.grid.cols / 2) + 0.5) * 5;
  const zFeet = (Math.floor(owner.grid.rows / 2) + 0.5) * 5;
  const baseFeet = HEARTHFOLD_BUILDING_FLOOR_RISE_FEET;
  const structures = [
    createHearthfoldHealer({
      id: 'hearthfold-venue-showcase-healer',
      xFeet: xFeet - 50,
      zFeet,
      baseFeet,
    }),
    createHearthfoldInn({
      id: 'hearthfold-venue-showcase-inn',
      xFeet: xFeet - 10,
      zFeet,
      baseFeet,
    }),
    createHearthfoldTavern({
      id: 'hearthfold-venue-showcase-tavern',
      xFeet: xFeet + 35,
      zFeet,
      baseFeet,
    }),
  ].map(alignShowcaseEntrance);
  return assemblePilot(scene, owner, id, context, structures, 'Hearthfold village venues');
}

export function prepareHearthfoldPlayableTavernLayout(input, context, options = {}) {
  const { scene, owner, id } = blankPilot(input, context, options, {
    cols: 13,
    rows: 13,
    subject: 'playable tavern pilot',
  });
  const view = JSON.parse(JSON.stringify(scene.view));
  ensureCampaignLocations(scene);
  const interiorId = addBlankLocationMap(scene, owner, 'Tavern common room', {
    grid: { ...owner.grid, cols: 12, rows: 9 },
  });
  scene.view.mapId = interiorId;
  const plan = {
    version: 1,
    floors: [{ id: 'ground', name: 'Ground floor', elevationFeet: 0 }],
    areas: [
      {
        id: 'tavern',
        name: 'Tavern common room',
        floorId: 'ground',
        xFeet: 0,
        zFeet: 0,
        widthFeet: 60,
        depthFeet: 45,
        shape: {
          parts: [
            { kind: 'rectangle', xFeet: 0, zFeet: 0, widthFeet: 60, depthFeet: 20 },
            { kind: 'rectangle', xFeet: 0, zFeet: 20, widthFeet: 20, depthFeet: 25 },
          ],
        },
      },
    ],
    connections: [
      {
        id: 'tavern-entrance',
        kind: 'outside',
        ends: [{ areaId: 'tavern', side: 'south', offsetFeet: 10, wallFeet: 45 }],
      },
    ],
  };
  const prepared = prepareDungeonInteriorScene(scene, context, plan, {
    mapId: interiorId,
    seed: owner.terrain.seed,
    biomeKey: 'town',
  });
  const next = prepared.scene;
  const exterior = next.maps.find((map) => map.id === id);
  const inside = next.maps.find((map) => map.id === interiorId);
  const outsideId = prepared.outsideMaps[0];
  const outsideLocationId = next.maps.find((map) => map.id === outsideId).locationId;
  next.maps = next.maps.filter((map) => map.id !== outsideId);
  next.locations = next.locations.filter((location) => location.id !== outsideLocationId);
  inside.terrain.constructionVariant = 0;
  const maskBlock = inside.terrain.geometry.volumes.find(({ id }) => id === 'tavern:outside:block');
  if (!maskBlock) throw new Error('The playable tavern needs its shaped floor boundary');
  // The hidden mask block must not tint its carved floor as plaster.
  delete maskBlock.materialRole;
  delete maskBlock.materialColor;
  delete maskBlock.materialStyle;
  const xFeet = (Math.floor(exterior.grid.cols / 2) + 0.5) * 5;
  const zFeet = (Math.floor(exterior.grid.rows / 2) + 0.5) * 5;
  const original = createHearthfoldTavern({
    id: 'playable-tavern',
    xFeet,
    zFeet,
    baseFeet: options.levelEntrances ? 0 : HEARTHFOLD_BUILDING_FLOOR_RISE_FEET,
    levelEntrance: !!options.levelEntrances,
  });
  const tavern = alignShowcaseEntrance({
    ...original,
    building: { ...original.building, interiorMode: 'separate' },
  });
  exterior.name = 'Tavern exterior';
  exterior.terrain.biome = 'town';
  exterior.terrain.treeDensity = 0;
  exterior.terrain.geometry = {
    version: 3,
    structures: [tavern],
    volumes: structureVolumes(tavern),
  };
  const entry = buildingEntryDoor(tavern);
  const point = buildingLocalToFeet(tavern, buildingWallPoint(tavern, entry.side, entry.u));
  const layout = next.interiorLayouts.at(-1);
  const oldPassageId = layout.connections[0].passageId;
  next.logicalPassages = next.logicalPassages.filter((passage) => passage.id !== oldPassageId);
  layout.connections[0].passageId = 'playable-tavern-door';
  layout.outsideMaps = [id];
  next.logicalPassages.push({
    version: 5,
    id: 'playable-tavern-door',
    kind: 'door',
    open: false,
    locked: false,
    building: { ownerMapId: id, structureId: tavern.id },
    ends: [
      {
        mapId: id,
        side: 'north',
        offsetFeet: Math.floor(point.x / 5) * 5,
        wallFeet: point.z,
        heightFeet: tavern.baseFeet,
      },
      { mapId: interiorId, side: 'south', offsetFeet: 10, wallFeet: 45, heightFeet: 0 },
    ],
  });
  layout.scenery = { densityMultiplier: 0, assetPack: 'hearthfold' };
  next.view = view;
  next.view.mapId = id;
  next.view.focusTokenId = null;
  next.view.camera.target = {
    x: (xFeet * exterior.grid.tileWorldSize) / 5,
    y: (tavern.baseFeet * exterior.grid.tileWorldSize) / 5,
    z: (tavern.zFeet * exterior.grid.tileWorldSize) / 5,
  };
  return reconcileBuildingScene(next, context, { ownerMapId: id });
}

function prepareHearthfoldSingleFloorLayout(
  input,
  context,
  options,
  { kind, name, exteriorName, cols, rows, seed, variant, create, baseFeet, entryOffsetFeet = 10 }
) {
  const { scene, owner, id } = blankPilot(input, context, options, {
    cols: 13,
    rows: 13,
    subject: `playable ${kind} pilot`,
  });
  const view = JSON.parse(JSON.stringify(scene.view));
  ensureCampaignLocations(scene);
  const interiorId = addBlankLocationMap(scene, owner, name, {
    grid: { ...owner.grid, cols, rows: Math.max(rows, 5) },
  });
  scene.view.mapId = interiorId;
  const plan = {
    version: 1,
    floors: [{ id: 'ground', name: 'Ground floor', elevationFeet: 0 }],
    areas: [
      {
        id: kind,
        name,
        floorId: 'ground',
        xFeet: 0,
        zFeet: 0,
        widthFeet: cols * 5,
        depthFeet: rows * 5,
      },
    ],
    connections: [
      {
        id: `${kind}-entrance`,
        kind: 'outside',
        ends: [{ areaId: kind, side: 'south', offsetFeet: entryOffsetFeet, wallFeet: rows * 5 }],
      },
    ],
  };
  const prepared = prepareDungeonInteriorScene(scene, context, plan, {
    mapId: interiorId,
    seed: seed ?? owner.terrain.seed,
    biomeKey: 'town',
  });
  const next = prepared.scene;
  const exterior = next.maps.find((map) => map.id === id);
  const inside = next.maps.find((map) => map.id === interiorId);
  const outsideId = prepared.outsideMaps[0];
  const outsideLocationId = next.maps.find((map) => map.id === outsideId).locationId;
  next.maps = next.maps.filter((map) => map.id !== outsideId);
  next.locations = next.locations.filter((location) => location.id !== outsideLocationId);
  inside.terrain.constructionVariant = variant;
  const xFeet = (Math.floor(exterior.grid.cols / 2) + 0.5) * 5;
  const zFeet = (Math.floor(exterior.grid.rows / 2) + 0.5) * 5;
  const original = create({
    id: `playable-${kind}`,
    xFeet,
    zFeet,
    baseFeet: options.levelEntrances && kind !== 'chapel' ? 0 : baseFeet,
    levelEntrance: !!options.levelEntrances && kind !== 'chapel',
  });
  if (['shop', 'tailor', 'bakery', 'farmhouse', 'granary'].includes(kind)) {
    const door = buildingEntryDoor(original);
    const center = buildingLocalToFeet(original, buildingWallPoint(original, door.side, door.u));
    // The narrow doorway must contain the centre of its linked grid square.
    original.xFeet += Math.floor(center.x / 5) * 5 + 2.5 - center.x;
  }
  const building = alignShowcaseEntrance({
    ...original,
    building: { ...original.building, interiorMode: 'separate' },
  });
  exterior.name = exteriorName;
  exterior.terrain.biome = 'town';
  exterior.terrain.treeDensity = 0;
  exterior.terrain.geometry = {
    version: 3,
    structures: [building],
    volumes: structureVolumes(building),
  };
  const entry = buildingEntryDoor(building);
  const point = buildingLocalToFeet(building, buildingWallPoint(building, entry.side, entry.u));
  const layout = next.interiorLayouts.at(-1);
  const oldPassageId = layout.connections[0].passageId;
  next.logicalPassages = next.logicalPassages.filter((passage) => passage.id !== oldPassageId);
  layout.connections[0].passageId = `playable-${kind}-door`;
  layout.outsideMaps = [id];
  next.logicalPassages.push({
    version: 5,
    id: `playable-${kind}-door`,
    kind: 'door',
    open: false,
    locked: false,
    building: { ownerMapId: id, structureId: building.id },
    ends: [
      {
        mapId: id,
        side: 'north',
        offsetFeet: Math.floor(point.x / 5) * 5,
        wallFeet: point.z,
        heightFeet: building.baseFeet,
      },
      {
        mapId: interiorId,
        side: 'south',
        offsetFeet: entryOffsetFeet,
        wallFeet: rows * 5,
        heightFeet: 0,
      },
    ],
  });
  layout.scenery = { densityMultiplier: 0, assetPack: 'hearthfold' };
  next.view = view;
  next.view.mapId = id;
  next.view.focusTokenId = null;
  next.view.camera.target = {
    x: (building.xFeet * exterior.grid.tileWorldSize) / 5,
    y: (building.baseFeet * exterior.grid.tileWorldSize) / 5,
    z: (building.zFeet * exterior.grid.tileWorldSize) / 5,
  };
  return reconcileBuildingScene(next, context, { ownerMapId: id });
}

export function prepareHearthfoldPlayableChapelLayout(input, context, options = {}) {
  return prepareHearthfoldSingleFloorLayout(input, context, options, {
    kind: 'chapel',
    name: 'Chapel nave',
    exteriorName: 'Chapel exterior',
    cols: 10,
    rows: 8,
    seed: 5,
    variant: 5,
    create: createHearthfoldChapel,
    baseFeet: HEARTHFOLD_CHAPEL_FLOOR_RISE_FEET,
  });
}

export function prepareHearthfoldPlayableShopLayout(input, context, options = {}) {
  return prepareHearthfoldSingleFloorLayout(input, context, options, {
    kind: 'shop',
    name: 'Village shop',
    exteriorName: 'Shop exterior',
    cols: 7,
    rows: 5,
    variant: 0,
    create: createHearthfoldVillageShop,
    baseFeet: HEARTHFOLD_BUILDING_FLOOR_RISE_FEET,
  });
}

export function prepareHearthfoldPlayableCottageLayout(input, context, options = {}) {
  return prepareHearthfoldSingleFloorLayout(input, context, options, {
    kind: 'cottage',
    name: 'Cottage',
    exteriorName: 'Cottage exterior',
    cols: 6,
    rows: 5,
    variant: 0,
    create: createHearthfoldCottage,
    baseFeet: HEARTHFOLD_BUILDING_FLOOR_RISE_FEET,
    entryOffsetFeet: 15,
  });
}

export function prepareHearthfoldPlayableLogHomeLayout(input, context, options = {}) {
  return prepareHearthfoldSingleFloorLayout(input, context, options, {
    kind: 'log-home',
    name: 'Log home',
    exteriorName: 'Log home exterior',
    cols: 6,
    rows: 4,
    seed: 4,
    variant: 4,
    create: createHearthfoldLogHome,
    baseFeet: HEARTHFOLD_BUILDING_FLOOR_RISE_FEET,
    entryOffsetFeet: 15,
  });
}

export function prepareHearthfoldPlayableCooperLayout(input, context, options = {}) {
  return prepareHearthfoldSingleFloorLayout(input, context, options, {
    kind: 'cooper',
    name: 'Cooper workshop',
    exteriorName: 'Cooper exterior',
    cols: 7,
    rows: 5,
    seed: 4,
    variant: 4,
    create: createHearthfoldCooper,
    baseFeet: HEARTHFOLD_BUILDING_FLOOR_RISE_FEET,
    entryOffsetFeet: 15,
  });
}

export function prepareHearthfoldPlayableHerbalistLayout(input, context, options = {}) {
  return prepareHearthfoldSingleFloorLayout(input, context, options, {
    kind: 'herbalist',
    name: 'Herbalist',
    exteriorName: 'Herbalist exterior',
    cols: 7,
    rows: 5,
    variant: 0,
    create: createHearthfoldHerbalist,
    baseFeet: HEARTHFOLD_BUILDING_FLOOR_RISE_FEET,
    entryOffsetFeet: 15,
  });
}

export function prepareHearthfoldPlayableTailorLayout(input, context, options = {}) {
  return prepareHearthfoldSingleFloorLayout(input, context, options, {
    kind: 'tailor',
    name: 'Tailor workshop',
    exteriorName: 'Tailor exterior',
    cols: 8,
    rows: 5,
    variant: 0,
    create: createHearthfoldTailor,
    baseFeet: HEARTHFOLD_BUILDING_FLOOR_RISE_FEET,
    entryOffsetFeet: 15,
  });
}

export function prepareHearthfoldPlayableFarmhouseLayout(input, context, options = {}) {
  const scene = prepareHearthfoldSingleFloorLayout(input, context, options, {
    kind: 'farmhouse',
    name: 'Farmhouse',
    exteriorName: 'Farmhouse exterior',
    cols: 10,
    rows: 7,
    variant: 0,
    create: createHearthfoldFarmhouse,
    baseFeet: HEARTHFOLD_BUILDING_FLOOR_RISE_FEET,
    entryOffsetFeet: 15,
  });
  const mapId = scene.interiorLayouts.at(-1).areas[0].mapId;
  const inside = scene.maps.find((map) => map.id === mapId);
  const doors = [
    { id: 'farmhouse-family-room', x: 7.5, z: 15, length: 15, name: 'Family bedroom' },
    { id: 'farmhouse-bunk-room', x: 27.5, z: 15, length: 15, name: 'Bunk bedroom' },
    { id: 'farmhouse-pantry', x: 42.5, z: 15, length: 15, name: 'Pantry' },
  ];
  const walls = [
    ...doors.map(({ id, x, z, length }) => hearthfoldInteriorPartition(id, x, z, length, 0, true)),
    hearthfoldInteriorPartition('farmhouse-family-room-return', 17.5, 15, 5),
    hearthfoldInteriorPartition('farmhouse-bedroom-divider', 20, 7.5, 15, Math.PI / 2),
    hearthfoldInteriorPartition('farmhouse-pantry-divider', 35, 7.5, 15, Math.PI / 2),
  ];
  inside.terrain.geometry.structures ??= [];
  inside.terrain.geometry.structures.push(...walls);
  inside.terrain.geometry.version = Math.max(inside.terrain.geometry.version, 3);
  inside.terrain.geometry.volumes.push(...walls.flatMap(structureVolumes));
  for (const wall of walls) {
    const alongX = Math.abs(Math.sin(wall.angleRadians)) < 0.5;
    const center = alongX ? wall.xFeet : wall.zFeet;
    const start = center - wall.lengthFeet / 2;
    const end = center + wall.lengthFeet / 2;
    const segments = wall.opening
      ? [
          [start, center - 2.5],
          [center + 2.5, end],
        ]
      : [[start, end]];
    for (const [index, [low, high]] of segments.entries()) {
      if (high - low < 1e-6) continue;
      for (const [level, y] of [0.1, 9.5].entries())
        addHearthfoldTimber(
          inside,
          `${wall.id}-trim-${index}-${level}`,
          { x: alongX ? low : wall.xFeet - 0.62, y, z: alongX ? wall.zFeet - 0.62 : low },
          {
            x: alongX ? high : wall.xFeet + 0.62,
            y: y + 0.35,
            z: alongX ? wall.zFeet + 0.62 : high,
          }
        );
    }
  }
  scene.connections ??= [];
  for (const { id, x, z, name } of doors)
    scene.connections.push({
      id: `${id}-door`,
      name,
      kind: 'door',
      open: false,
      locked: false,
      feature: { mapId, volumeIds: [`${id}-door`] },
      ends: [
        { mapId, positionFeet: { x, y: 0, z: z + 2.5 } },
        { mapId, positionFeet: { x, y: 0, z: z - 2.5 } },
      ],
      pathFeet: [],
    });
  return validateScene(scene, context);
}

export function prepareHearthfoldPlayableGranaryLayout(input, context, options = {}) {
  return prepareHearthfoldSingleFloorLayout(
    input,
    context,
    { ...options, levelEntrances: false },
    {
      kind: 'granary',
      name: 'Granary storage',
      exteriorName: 'Granary exterior',
      cols: 8,
      rows: 5,
      seed: 4,
      variant: 4,
      create: createHearthfoldGranary,
      baseFeet: HEARTHFOLD_BUILDING_FLOOR_RISE_FEET,
      entryOffsetFeet: 15,
    }
  );
}

function addHearthfoldStableStalls(scene, ownerId, spec) {
  const floor = scene.maps.find(
    (map) =>
      map.building?.ownerMapId === ownerId &&
      map.building.structureId === spec.id &&
      map.building.floor === 0
  );
  if (!floor) throw new Error('The stable requires its native working floor');
  const { offsetX, offsetZ } = floor.building;
  const timber = (id, x0, z0, x1, z1, y, height) =>
    addHearthfoldTimber(
      floor,
      `${spec.id}-${id}`,
      { x: x0 + offsetX, y, z: z0 + offsetZ },
      { x: x1 + offsetX, y: y + height, z: z1 + offsetZ }
    );
  for (const x of [10, 20, 30]) {
    for (const z of [0.8, 10])
      timber(`stall-post-${x}-${z}`, x - 0.15, z - 0.15, x + 0.15, z + 0.15, 0, 4.5);
    for (const y of [0.8, 1.8, 2.8])
      timber(`stall-divider-${x}-${y}`, x - 0.12, 0.8, x + 0.12, 10, y, 0.3);
  }
  return floor;
}

export function prepareHearthfoldStableShowcaseLayout(input, context, options = {}) {
  const { scene, owner, id } = blankPilot(input, context, options, {
    cols: 17,
    rows: 11,
    subject: 'stable showcase',
  });
  let stable = alignShowcaseEntrance(
    createHearthfoldStable({
      id: 'hearthfold-stable-showcase',
      xFeet: (Math.floor(owner.grid.cols / 2) + 0.5) * 5,
      zFeet: (Math.floor(owner.grid.rows / 2) + 0.5) * 5,
      baseFeet: 0,
      levelEntrance: true,
    })
  );
  if (options.accessibleWindows)
    stable = createStructure({
      ...stable,
      building: {
        ...stable.building,
        nativeWindowLayout: 1,
        windows: hearthfoldOpenBuildingWindowFeatures(stable),
      },
    });
  const next = assemblePilot(scene, owner, id, context, [stable], 'Hearthfold stable');
  addHearthfoldStableStalls(next, id, stable);
  return validateScene(next, context);
}

export function prepareHearthfoldPlayableHealerLayout(input, context, options = {}) {
  return prepareHearthfoldSingleFloorLayout(input, context, options, {
    kind: 'healer',
    name: 'Healer',
    exteriorName: 'Healer exterior',
    cols: 7,
    rows: 6,
    variant: 0,
    create: createHearthfoldHealer,
    baseFeet: HEARTHFOLD_BUILDING_FLOOR_RISE_FEET,
    entryOffsetFeet: 15,
  });
}

export function prepareHearthfoldPlayableBakeryLayout(input, context, options = {}) {
  return prepareHearthfoldSingleFloorLayout(input, context, options, {
    kind: 'bakery',
    name: 'Bakery',
    exteriorName: 'Bakery exterior',
    cols: 9,
    rows: 6,
    variant: 0,
    create: createHearthfoldBakery,
    baseFeet: HEARTHFOLD_BUILDING_FLOOR_RISE_FEET,
    entryOffsetFeet: 15,
  });
}

function prepareHearthfoldResidenceLayout(
  input,
  context,
  options,
  { kind, name, cols, rows, create }
) {
  const { scene, owner, id } = blankPilot(input, context, options, {
    cols: 13,
    rows: 13,
    subject: `playable ${kind} pilot`,
  });
  const view = JSON.parse(JSON.stringify(scene.view));
  ensureCampaignLocations(scene);
  const groundId = addBlankLocationMap(scene, owner, `${name} ground floor`, {
    grid: { ...owner.grid, cols, rows },
  });
  scene.view.mapId = groundId;
  const groundArea = `${kind}-ground`;
  const upperArea = `${kind}-upper`;
  const plan = {
    version: 1,
    floors: [
      { id: 'ground', name: 'Ground floor', elevationFeet: 0 },
      { id: 'upper', name: 'Upper floor', elevationFeet: 10 },
    ],
    areas: [
      {
        id: groundArea,
        name: `${name} ground floor`,
        floorId: 'ground',
        xFeet: 0,
        zFeet: 0,
        widthFeet: cols * 5,
        depthFeet: rows * 5,
      },
      {
        id: upperArea,
        name: `${name} upper floor`,
        floorId: 'upper',
        xFeet: 0,
        zFeet: 0,
        widthFeet: cols * 5,
        depthFeet: rows * 5,
      },
    ],
    connections: [
      {
        id: `${kind}-stairs`,
        kind: 'stairs',
        downDirection: 'south',
        stairProfile: 'hearthfold-straight',
        ends: [
          { areaId: groundArea, xFeet: 10, zFeet: 0 },
          { areaId: upperArea, xFeet: 10, zFeet: 0 },
        ],
      },
    ],
  };
  const prepared = prepareDungeonInteriorScene(scene, context, plan, {
    mapId: groundId,
    seed: owner.terrain.seed,
    biomeKey: 'town',
  });
  const next = prepared.scene;
  const exterior = next.maps.find((map) => map.id === id);
  const ground = next.maps.find((map) => map.id === groundId);
  const upper = next.maps.find(
    (map) => map.id === prepared.areas.find(({ areaId }) => areaId === upperArea).mapId
  );
  ground.terrain.constructionVariant = 0;
  upper.terrain.constructionVariant = 0;
  const original = create({
    id: `playable-${kind}`,
    xFeet: (Math.floor(exterior.grid.cols / 2) + 0.5) * 5,
    zFeet: (Math.floor(exterior.grid.rows / 2) + 0.5) * 5,
    baseFeet: options.levelEntrances ? 0 : HEARTHFOLD_BUILDING_FLOOR_RISE_FEET,
    levelEntrance: !!options.levelEntrances,
  });
  const originalEntry = buildingEntryDoor(original);
  const center = buildingLocalToFeet(
    original,
    buildingWallPoint(original, originalEntry.side, originalEntry.u)
  );
  original.xFeet += Math.floor(center.x / 5) * 5 + 2.5 - center.x;
  const building = alignShowcaseEntrance({
    ...original,
    building: { ...original.building, interiorMode: 'separate' },
  });
  exterior.name = `${name} exterior`;
  exterior.terrain.biome = 'town';
  exterior.terrain.treeDensity = 0;
  exterior.terrain.geometry = {
    version: 3,
    structures: [building],
    volumes: structureVolumes(building),
  };
  const timber = getConstructionPalette('town').timber;
  colorHearthfoldStairs(ground, groundArea, `${kind}-stairs`, timber);
  const addTimber = (map, volumeId, min, max, shape = null) =>
    map.terrain.geometry.volumes.push({
      id: volumeId,
      layerId: 'stairs',
      operation: 'add',
      bounds: { min, max },
      ...(shape ? { shape } : {}),
      materialRole: 'timber',
      materialColor: timber,
      materialStyle: 'timber',
      source: 'generated',
    });
  guardHearthfoldStairs(
    ground,
    upper,
    interiorStairLayout(plan, plan.connections[0]),
    addTimber,
    kind
  );
  connectHearthfoldInteriorDoor(next, id, groundId, building, 15, rows * 5);
  next.interiorLayouts.at(-1).scenery = { densityMultiplier: 0, assetPack: 'hearthfold' };
  next.view = view;
  next.view.mapId = id;
  next.view.focusTokenId = null;
  next.view.camera.target = {
    x: (building.xFeet * exterior.grid.tileWorldSize) / 5,
    y: (building.baseFeet * exterior.grid.tileWorldSize) / 5,
    z: (building.zFeet * exterior.grid.tileWorldSize) / 5,
  };
  return reconcileBuildingScene(next, context, { ownerMapId: id });
}

async function prepareHearthfoldResidence(input, context, gameManager, options, definition) {
  const scene = prepareHearthfoldResidenceLayout(input, context, options, definition);
  const owner = scene.maps.find((map) => map.id === scene.view.mapId);
  const modelAssetCache = nativePilotModelCache(gameManager, owner);
  const world = CampaignWorld.fromScene(scene, context);
  const layout = scene.interiorLayouts.at(-1);
  const ground = scene.maps.find(
    (map) =>
      map.id === layout.areas.find(({ areaId }) => areaId === `${definition.kind}-ground`).mapId
  );
  const upper = scene.maps.find(
    (map) =>
      map.id === layout.areas.find(({ areaId }) => areaId === `${definition.kind}-upper`).mapId
  );
  const stairs = layout.connections.find(
    ({ connectionId }) => connectionId === `${definition.kind}-stairs`
  );
  const flight = world.getPlannedStairLayout(stairs.passageId);
  if (!flight) throw new Error('The playable residence needs its supported staircase');
  const construction = await buildConstructionAssets({
    specs: [
      ...owner.terrain.geometry.structures,
      ...world.getExteriorInteriorWalls(ground.id).specs,
      ...world.getExteriorInteriorWalls(upper.id).specs,
    ],
    three: gameManager.threeSceneManager.three,
    worldUnitsPerFoot: owner.grid.tileWorldSize / 5,
    modelAssetCache,
    strict: true,
  });
  releaseConstructionAssets(construction);
  const building = owner.terrain.geometry.structures[0];
  const yard = hearthfoldBuildingYardFurniture(building, owner);
  if (yard.length) await stagePilotFurniture(gameManager, modelAssetCache, owner, yard);
  await stagePilotFurniture(
    gameManager,
    modelAssetCache,
    ground,
    hearthfoldPlayableResidencePlacements(ground, building, 0, flight, options)
  );
  await stagePilotFurniture(
    gameManager,
    modelAssetCache,
    upper,
    hearthfoldPlayableResidencePlacements(upper, building, 1, flight, options)
  );
  if (options.accessibleWindows) {
    addHearthfoldWindows(scene, owner, ground, 0);
    addHearthfoldWindows(scene, owner, upper, 1);
  }
  return validateScene(scene, context);
}

export async function prepareHearthfoldPlayableTownhouse(
  input,
  context,
  gameManager,
  options = {}
) {
  return prepareHearthfoldResidence(input, context, gameManager, options, {
    kind: 'townhouse',
    name: 'Townhouse',
    cols: 9,
    rows: 6,
    create: createHearthfoldTownhouse,
  });
}

export async function prepareHearthfoldPlayableWeaver(input, context, gameManager, options = {}) {
  return prepareHearthfoldResidence(input, context, gameManager, options, {
    kind: 'weaver',
    name: 'Weaver',
    cols: 9,
    rows: 6,
    create: createHearthfoldWeaver,
  });
}

export async function prepareHearthfoldPlayableMerchant(input, context, gameManager, options = {}) {
  return prepareHearthfoldResidence(input, context, gameManager, options, {
    kind: 'merchant',
    name: 'Merchant',
    cols: 11,
    rows: 7,
    create: createHearthfoldMerchantResidence,
  });
}

export function prepareHearthfoldPlayableInnLayout(input, context, options = {}) {
  const { scene, owner, id } = blankPilot(input, context, options, {
    cols: 17,
    rows: 13,
    subject: 'playable inn pilot',
  });
  const view = JSON.parse(JSON.stringify(scene.view));
  ensureCampaignLocations(scene);
  const interiorId = addBlankLocationMap(scene, owner, 'Inn common room', {
    grid: { ...owner.grid, cols: 12, rows: 8 },
  });
  scene.view.mapId = interiorId;
  const plan = {
    version: 1,
    floors: [
      { id: 'ground', name: 'Ground floor', elevationFeet: 0 },
      { id: 'upper', name: 'Upper floor', elevationFeet: 10 },
    ],
    areas: [
      {
        id: 'common',
        name: 'Inn common room',
        floorId: 'ground',
        xFeet: 0,
        zFeet: 0,
        widthFeet: 60,
        depthFeet: 40,
      },
      {
        id: 'guests',
        name: 'Inn guest floor',
        floorId: 'upper',
        xFeet: 0,
        zFeet: 0,
        widthFeet: 60,
        depthFeet: 40,
      },
    ],
    connections: [
      {
        id: 'guest-stairs',
        kind: 'stairs',
        downDirection: 'south',
        stairProfile: 'hearthfold-straight',
        ends: [
          { areaId: 'common', xFeet: 10, zFeet: 10 },
          { areaId: 'guests', xFeet: 10, zFeet: 10 },
        ],
      },
    ],
  };
  const prepared = prepareDungeonInteriorScene(scene, context, plan, {
    mapId: interiorId,
    seed: owner.terrain.seed,
    biomeKey: 'town',
  });
  const next = prepared.scene;
  const exterior = next.maps.find((map) => map.id === id);
  const ground = next.maps.find((map) => map.id === interiorId);
  const upper = next.maps.find(
    (map) => map.id === prepared.areas.find(({ areaId }) => areaId === 'guests').mapId
  );
  ground.terrain.constructionVariant = 0;
  upper.terrain.constructionVariant = 0;
  const xFeet = (Math.floor(exterior.grid.cols / 2) + 0.5) * 5;
  const zFeet = (Math.floor(exterior.grid.rows / 2) + 0.5) * 5;
  const original = createHearthfoldInn({
    id: 'playable-inn',
    xFeet,
    zFeet,
    baseFeet: options.levelEntrances ? 0 : HEARTHFOLD_BUILDING_FLOOR_RISE_FEET,
    levelEntrance: !!options.levelEntrances,
  });
  const inn = alignShowcaseEntrance({
    ...original,
    building: {
      ...original.building,
      interiorMode: 'separate',
      facadeWindowLayout: HEARTHFOLD_INN_FACADE_WINDOWS,
    },
  });
  exterior.name = 'Inn exterior';
  exterior.terrain.biome = 'town';
  exterior.terrain.treeDensity = 0;
  exterior.terrain.geometry = {
    version: 3,
    structures: [inn],
    volumes: structureVolumes(inn),
  };
  const wall = hearthfoldInteriorPartition;
  const doors = [
    { id: 'inn-room-north-west', x: 27.5, z: 15, length: 15 },
    { id: 'inn-room-north-east', x: 47.5, z: 15, length: 25 },
    { id: 'inn-room-south-west', x: 32.5, z: 25, length: 15 },
    { id: 'inn-room-south-east', x: 52.5, z: 25, length: 15 },
  ];
  const walls = [
    ...doors.map(({ id, x, z, length }) => wall(id, x, z, length, 0, true)),
    wall('inn-south-wall-west', 22.5, 25, 5),
    wall('inn-south-wall-middle', 42.5, 25, 5),
    wall('inn-north-wall-west', 20, 7.5, 15, Math.PI / 2),
    wall('inn-north-wall-middle', 35, 7.5, 15, Math.PI / 2),
    wall('inn-south-wall-west-end', 20, 32.5, 15, Math.PI / 2),
    wall('inn-south-wall-middle-end', 40, 32.5, 15, Math.PI / 2),
  ];
  upper.terrain.geometry.structures = walls;
  upper.terrain.geometry.volumes.push(...walls.flatMap(structureVolumes));
  upper.terrain.geometry.version = Math.max(upper.terrain.geometry.version, 3);
  next.connections ??= [];
  for (const [index, { id: wallId, x, z }] of doors.entries()) {
    const hallway = z === 15 ? z + 2.5 : z - 2.5;
    const room = z === 15 ? z - 2.5 : z + 2.5;
    next.connections.push({
      id: `${wallId}-door`,
      name: `Guest room ${index + 1}`,
      kind: 'door',
      open: false,
      locked: false,
      feature: { mapId: upper.id, volumeIds: [`${wallId}-door`] },
      ends: [
        { mapId: upper.id, positionFeet: { x, y: 0, z: hallway } },
        { mapId: upper.id, positionFeet: { x, y: 0, z: room } },
      ],
      pathFeet: [],
    });
  }
  const timber = getConstructionPalette('town').timber;
  colorHearthfoldStairs(ground, 'common', 'guest-stairs', timber);
  const addTimber = (map, id, min, max, shape = null) =>
    addHearthfoldTimber(map, id, min, max, { shape, layerId: 'stairs' });
  const horizontalTrim = [
    [20, 25, 15],
    [30, 45, 15],
    [50, 60, 15],
    [20, 30, 25],
    [35, 50, 25],
    [55, 60, 25],
  ];
  for (const [index, [start, end, z]] of horizontalTrim.entries())
    for (const [level, y] of [0.1, 9.5].entries())
      addTimber(
        upper,
        `inn-wall-trim-horizontal-${index}-${level}`,
        { x: start, y, z: z - 0.62 },
        { x: end, y: y + 0.35, z: z + 0.62 }
      );
  const verticalTrim = [
    [20, 0, 15],
    [35, 0, 15],
    [20, 25, 40],
    [40, 25, 40],
  ];
  for (const [index, [x, start, end]] of verticalTrim.entries())
    for (const [level, y] of [0.1, 9.5].entries())
      addTimber(
        upper,
        `inn-wall-trim-vertical-${index}-${level}`,
        { x: x - 0.62, y, z: start },
        { x: x + 0.62, y: y + 0.35, z: end }
      );
  const flight = interiorStairLayout(plan, plan.connections[0]);
  guardHearthfoldStairs(ground, upper, flight, addTimber, 'inn');
  const entry = buildingEntryDoor(inn);
  const point = buildingLocalToFeet(inn, buildingWallPoint(inn, entry.side, entry.u));
  next.logicalPassages.push({
    version: 5,
    id: 'playable-inn-door',
    kind: 'door',
    open: false,
    locked: false,
    building: { ownerMapId: id, structureId: inn.id },
    ends: [
      {
        mapId: id,
        side: 'north',
        offsetFeet: Math.floor(point.x / 5) * 5,
        wallFeet: point.z,
        heightFeet: inn.baseFeet,
      },
      { mapId: interiorId, side: 'south', offsetFeet: 10, wallFeet: 40, heightFeet: 0 },
    ],
  });
  next.interiorLayouts.at(-1).scenery = {
    densityMultiplier: 0,
    assetPack: 'hearthfold',
  };
  next.view = view;
  next.view.mapId = id;
  next.view.focusTokenId = null;
  next.view.camera.target = {
    x: (xFeet * exterior.grid.tileWorldSize) / 5,
    y: (inn.baseFeet * exterior.grid.tileWorldSize) / 5,
    z: (inn.zFeet * exterior.grid.tileWorldSize) / 5,
  };
  return reconcileBuildingScene(next, context, { ownerMapId: id });
}

export function prepareHearthfoldLandmarkShowcaseLayout(input, context, options = {}) {
  const { scene, owner, id } = blankPilot(input, context, options, {
    cols: 25,
    rows: 15,
    subject: 'landmark showcase',
  });
  const xFeet = (Math.floor(owner.grid.cols / 2) + 0.5) * 5;
  const zFeet = (Math.floor(owner.grid.rows / 2) + 0.5) * 5;
  const baseFeet = HEARTHFOLD_BUILDING_FLOOR_RISE_FEET;
  const structures = [
    createHearthfoldMerchantResidence({
      id: 'hearthfold-landmark-showcase-merchant',
      xFeet: xFeet - 42.5,
      zFeet,
      baseFeet,
    }),
    createHearthfoldBarn({
      id: 'hearthfold-landmark-showcase-barn',
      xFeet: xFeet - 2.5,
      zFeet,
      baseFeet,
    }),
    createHearthfoldChapel({
      id: 'hearthfold-landmark-showcase-chapel',
      xFeet: xFeet + 39.5,
      zFeet,
      baseFeet: HEARTHFOLD_CHAPEL_FLOOR_RISE_FEET,
    }),
  ].map(alignShowcaseEntrance);
  return assemblePilot(scene, owner, id, context, structures, 'Hearthfold village landmarks');
}

export function nativePilotModelCache(gameManager, owner) {
  const cache = gameManager?.modelAssetCache;
  if (
    !cache?.getModel ||
    !gameManager?.threeSceneManager?.three ||
    !Number.isFinite(gameManager?.spatial?.tileWorldSize) ||
    Math.abs(gameManager.spatial.tileWorldSize - owner.grid.tileWorldSize) > 1e-8
  )
    throw new Error('The Hearthfold pilot needs an available model cache and matching map scale');
  return {
    async getModel(key) {
      const model = await cache.getModel(key);
      if (model) await cache.whenModelReady?.(key);
      return model;
    },
  };
}

function mountHearthfoldInteriorWindows(map, placements, { world = null } = {}) {
  const panes = placements.filter(({ modelKey }) => HEARTHFOLD_INTERIOR_WINDOWS.includes(modelKey));
  if (!panes.length) return false;
  let changed = false;
  const walls = world
    ? world
        .getMapGeometry(map.id)
        .getSolidCells()
        .map(({ bounds }) => bounds)
    : (map.terrain.geometry?.volumes ?? [])
        .filter(({ operation }) => operation === 'add')
        .map(({ bounds }) => bounds);
  if (map.grid.exteriorWalls === true) {
    const { cells, paddingFeet } =
      world?.getExteriorInteriorWalls(map.id) ??
      createInteriorExteriorWalls(map, [], { assetPack: 'hearthfold' });
    walls.push(
      ...cells.map(({ bounds }) => ({
        min: { x: bounds.min.x - paddingFeet, y: bounds.min.y, z: bounds.min.z - paddingFeet },
        max: { x: bounds.max.x - paddingFeet, y: bounds.max.y, z: bounds.max.z - paddingFeet },
      }))
    );
  }
  for (const pane of panes) {
    const point = {
      x: (pane.gridX + 0.5 + (pane.gridOffsetX ?? 0)) * 5,
      z: (pane.gridY + 0.5 + (pane.gridOffsetY ?? 0)) * 5,
      y:
        (((pane.heightOffset ?? 0) +
          map.terrain.heights[pane.gridY][pane.gridX] * map.terrain.worldElevationUnit) *
          5) /
        map.grid.tileWorldSize,
    };
    const horizontal = Math.abs(Math.sin(pane.angleRadians)) < 0.5;
    const normal = horizontal ? 'z' : 'x';
    const along = horizontal ? 'x' : 'z';
    const alongFeet = point[along];
    const inward = horizontal ? Math.cos(pane.angleRadians) : Math.sin(pane.angleRadians);
    if (!Number.isFinite(inward) || Math.abs(Math.abs(inward) - 1) > 1e-6)
      throw new Error('A Hearthfold interior window requires a wall-aligned rotation');
    let samples = [alongFeet];
    if (world) {
      const side = horizontal ? (inward > 0 ? 'north' : 'south') : inward > 0 ? 'west' : 'east';
      const passage = world
        .getLogicalPassages(map.id)
        .filter(
          (passage) =>
            passage.version === 6 &&
            passage.ends.some(
              (end) =>
                end.mapId === map.id &&
                end.side === side &&
                Math.floor(end.offsetFeet / 5) === Math.floor(alongFeet / 5)
            )
        )
        .sort(
          (a, b) => Math.abs(a.window.sillFeet - point.y) - Math.abs(b.window.sillFeet - point.y)
        )[0];
      if (!passage) throw new Error('A shaped Hearthfold window requires its mapped opening');
      const width = mappedWindowView(world, passage, map.id).widthFeet;
      samples = [alongFeet - width / 2 - 0.25, alongFeet + width / 2 + 0.25];
    }
    let wallFace = null;
    let common = null;
    for (const sample of samples) {
      const faces = walls
        .filter(
          (bounds) =>
            bounds.max.y > point.y + 1 &&
            bounds.min.y <= point.y + 1 &&
            bounds.max[normal] - bounds.min[normal] <= 2 &&
            sample >= bounds.min[along] - 1e-6 &&
            sample <= bounds.max[along] + 1e-6
        )
        .map((bounds) => (inward > 0 ? bounds.max[normal] : bounds.min[normal]))
        .filter((face) => Math.abs(face - point[normal]) < 2);
      common =
        common === null
          ? faces
          : common.filter((face) => faces.some((other) => Math.abs(face - other) < 1e-6));
    }
    for (const face of common ?? [])
      if (wallFace === null || inward * (face - wallFace) > 0) wallFace = face;
    if (wallFace === null)
      throw new Error('A Hearthfold interior window requires a physical room wall');
    const value = wallFace + Math.sign(inward) * 0.025;
    const count = horizontal ? map.grid.rows : map.grid.cols;
    if (!Number.isFinite(value) || value < 0 || value > count * 5)
      throw new Error('A Hearthfold interior window must fit on its room map');
    const index = Math.min(count - 1, Math.floor(value / 5));
    const next = {
      gridX: pane.gridX,
      gridY: pane.gridY,
      gridOffsetX: pane.gridOffsetX ?? 0,
      gridOffsetY: pane.gridOffsetY ?? 0,
      heightOffset: pane.heightOffset ?? 0,
    };
    if (horizontal) {
      next.gridY = index;
      next.gridOffsetY = value / 5 - index - 0.5;
    } else {
      next.gridX = index;
      next.gridOffsetX = value / 5 - index - 0.5;
    }
    next.heightOffset =
      (point.y * map.grid.tileWorldSize) / 5 -
      map.terrain.heights[next.gridY][next.gridX] * map.terrain.worldElevationUnit;
    if (
      next.gridX !== pane.gridX ||
      next.gridY !== pane.gridY ||
      Math.abs(next.gridOffsetX - (pane.gridOffsetX ?? 0)) > 1e-6 ||
      Math.abs(next.gridOffsetY - (pane.gridOffsetY ?? 0)) > 1e-6 ||
      Math.abs(next.heightOffset - (pane.heightOffset ?? 0)) > 1e-6
    ) {
      Object.assign(pane, next);
      changed = true;
    }
  }
  return changed;
}

export async function stagePilotFurniture(
  gameManager,
  modelAssetCache,
  map,
  placements,
  options = {}
) {
  mountHearthfoldInteriorWindows(map, placements, options);
  const scenery = await prepareBiomePlacements(
    gameManager,
    {
      biomeKey: 'town',
      seed: map.terrain.seed,
      heights: map.terrain.heights,
      placements,
    },
    { modelAssetCache, captureVisibility: true }
  );
  map.terrain.placeables = scenery.placements;
  map.terrain.sightBounds = scenery.sightBounds;
  map.terrain.coverBounds = scenery.coverBounds;
  map.terrain.sceneryVisibility = {
    version: 2,
    models: scenery.visibilityModels,
    sightOwners: scenery.visibilityOwners,
  };
}

export function addHearthfoldWindows(
  scene,
  owner,
  inside,
  floor = 0,
  spec = owner.terrain.geometry.structures[0],
  { areaIndex = null } = {}
) {
  const chapel =
    spec.appearance.kit === HEARTHFOLD_CHAPEL_VERSION ||
    getHearthfoldVillageSupport(spec) === HEARTHFOLD_VILLAGE_SUPPORT.shrine;
  const elevation = buildingLevelElevation(spec, floor);
  const sides = {
    north: { x: 0, z: -1, angle: 0, opposite: 'south' },
    east: { x: 1, z: 0, angle: -Math.PI / 2, opposite: 'west' },
    south: { x: 0, z: 1, angle: Math.PI, opposite: 'north' },
    west: { x: -1, z: 0, angle: Math.PI / 2, opposite: 'east' },
  };
  const parts = hearthfoldBuildingWindowFacades(spec, floor).filter(
    (part) => areaIndex === null || part.areaIndex === undefined || part.areaIndex === areaIndex
  );
  const paneKeys = new Set(
    parts.map(
      (part) =>
        part.interiorModelKey ??
        (chapel ? HEARTHFOLD_CHAPEL_KIT.interiorWindow : HEARTHFOLD_INTERIOR_WINDOW)
    )
  );
  const panes = inside.terrain.placeables.filter((entry) => paneKeys.has(entry.modelKey));
  if (!parts.length || parts.length !== panes.length)
    throw new Error('Every Hearthfold window needs its matching interior pane');
  const position = (pane, axis) =>
    5 * (axis === 'x' ? pane.gridX + 0.5 + pane.gridOffsetX : pane.gridY + 0.5 + pane.gridOffsetY);
  for (const [side, direction] of Object.entries(sides)) {
    const along = direction.x ? 'z' : 'x';
    const normal = direction.x ? 'x' : 'z';
    const exterior = parts
      .filter((part) => part.side === side)
      .sort((a, b) => a.wall[along] - b.wall[along] || a.sillFeet - b.sillFeet);
    const interior = panes
      .filter((pane) => Math.abs(pane.angleRadians - direction.angle) < 1e-6)
      .sort(
        (a, b) =>
          position(a, along) - position(b, along) || (a.heightOffset ?? 0) - (b.heightOffset ?? 0)
      );
    if (exterior.length !== interior.length)
      throw new Error(`The Hearthfold ${side} windows do not match their interior panes`);
    const remaining = new Set(interior);
    const paneHeight = (pane) =>
      ((inside.terrain.heights[pane.gridY][pane.gridX] * inside.terrain.worldElevationUnit +
        (pane.heightOffset ?? 0)) *
        5) /
      inside.grid.tileWorldSize;
    for (const [index, part] of exterior.entries()) {
      const pane =
        part.interiorModelKey && part.insideAlong !== undefined
          ? interior.find(
              (pane) =>
                remaining.has(pane) &&
                Math.abs(position(pane, along) - part.insideAlong) < 1e-5 &&
                (part.insideWallFeet === undefined ||
                  Math.abs(position(pane, normal) - part.insideWallFeet) < 1e-5) &&
                Math.abs(paneHeight(pane) - part.sillFeet) < 1e-5
            )
          : interior[index];
      if (!pane || !remaining.delete(pane))
        throw new Error(
          `The Hearthfold ${side} window requires its declared position and elevation`
        );
      const { wall, thickness } = part;
      const insideOffset = Math.floor(position(pane, along) / 5) * 5;
      const insideAlong = part.maxCreatureSize ? position(pane, along) : insideOffset + 2.5;
      const insideWall = part.insideWallFeet ?? Math.round(position(pane, normal) / 5) * 5;
      const interiorPoint = {
        x: normal === 'x' ? insideWall - direction.x * 2.5 : insideAlong,
        y: 0,
        z: normal === 'z' ? insideWall - direction.z * 2.5 : insideAlong,
      };
      const id = `${spec.id}:window:${floor}:${areaIndex === null ? '' : `${areaIndex}:`}${side}:${index}`;
      const apertureId = `${id}:aperture`;
      const nicheId = `${id}:niche`;
      const outside = {
        x: wall.x + direction.x * 2.5,
        y: spec.baseFeet,
        z: wall.z + direction.z * 2.5,
      };
      if (floor > 0) {
        const buildingCenter = along === 'x' ? spec.xFeet : spec.zFeet;
        outside[along] += wall[along] > buildingCenter ? -2.5 : 2.5;
      }
      const volume = (id, bottom, top, a, b) => {
        const min = { ...wall, y: spec.baseFeet + elevation + bottom };
        const max = { ...wall, y: spec.baseFeet + elevation + top };
        min[along] -= part.widthFeet / 2;
        max[along] += part.widthFeet / 2;
        min[normal] = Math.min(
          wall[normal] + direction[normal] * a,
          wall[normal] + direction[normal] * b
        );
        max[normal] = Math.max(
          wall[normal] + direction[normal] * a,
          wall[normal] + direction[normal] * b
        );
        return { id, layerId: 'ground', operation: 'subtract', bounds: { min, max } };
      };
      const cuts = [
        volume(
          apertureId,
          part.sillFeet,
          part.sillFeet + part.heightFeet,
          part.exteriorRevealFeet ?? 0.1,
          -thickness - 0.5
        ),
        volume(nicheId, 0, part.sillFeet + part.heightFeet, -thickness - 0.5, -thickness - 3.1),
      ];
      owner.terrain.geometry.volumes.push(...cuts);
      // Clear the half-cell mask outside the opening while retaining the one-foot sill.
      if (insideWall % 5 !== 0) {
        const min = {
          x: insideAlong - part.widthFeet / 2,
          y: part.sillFeet,
          z: insideAlong - part.widthFeet / 2,
        };
        const max = {
          x: insideAlong + part.widthFeet / 2,
          y: part.sillFeet + part.heightFeet,
          z: insideAlong + part.widthFeet / 2,
        };
        min[normal] = Math.min(
          insideWall - direction[normal] * 0.5,
          insideWall + direction[normal] * 5
        );
        max[normal] = Math.max(
          insideWall - direction[normal] * 0.5,
          insideWall + direction[normal] * 5
        );
        inside.terrain.geometry.volumes.push({
          id: `${id}:interior-aperture`,
          layerId: 'ground',
          operation: 'subtract',
          bounds: { min, max },
        });
        const nicheMin = { ...min, y: 0 },
          nicheMax = { ...max };
        nicheMin[normal] = Math.min(
          insideWall + direction[normal],
          insideWall + direction[normal] * 5
        );
        nicheMax[normal] = Math.max(
          insideWall + direction[normal],
          insideWall + direction[normal] * 5
        );
        inside.terrain.geometry.volumes.push({
          id: `${id}:interior-niche`,
          layerId: 'ground',
          operation: 'subtract',
          bounds: { min: nicheMin, max: nicheMax },
        });
      }
      if (part.roofOpening)
        owner.terrain.geometry.volumes.push(
          ...cuts.map((cut) => ({
            ...cut,
            id: `${cut.id}:roof`,
            layerId: 'roof',
            bounds: { min: { ...cut.bounds.min }, max: { ...cut.bounds.max } },
          }))
        );
      scene.logicalPassages.push({
        version: 6,
        id,
        kind: 'window',
        building: { ownerMapId: owner.id, structureId: spec.id, floor, apertureId, nicheId },
        ends: [
          {
            mapId: owner.id,
            side: direction.opposite,
            offsetFeet: Math.floor(wall[along] / 5) * 5,
            wallFeet: wall[normal],
            heightFeet: spec.baseFeet,
          },
          {
            mapId: inside.id,
            side,
            offsetFeet: insideOffset,
            wallFeet: insideWall,
            heightFeet: 0,
          },
        ],
        window: {
          exterior: outside,
          interior: interiorPoint,
          facade: {
            x: wall.x - direction.x * (thickness + 2.5),
            y: spec.baseFeet + elevation,
            z: wall.z - direction.z * (thickness + 2.5),
          },
          quarterTurns: 0,
          sillFeet: part.sillFeet,
          heightFeet: part.heightFeet,
          ...(part.maxCreatureSize ? { maxCreatureSize: part.maxCreatureSize } : {}),
        },
      });
    }
  }
}

async function prepareNativeBuildings(scene, context, gameManager, options = {}) {
  const owner = scene.maps.find((map) => map.id === scene.view.mapId);
  const structures = owner.terrain.geometry.structures;
  const floors = structures
    .filter((spec) => spec.building.interiorMode !== 'separate')
    .flatMap((spec) =>
      buildingLevels(spec, { includeDeck: false }).map((level) => ({
        spec,
        floor: scene.maps.find(
          (map) =>
            map.building?.ownerMapId === owner.id &&
            map.building.structureId === spec.id &&
            map.building.floor === level.id
        ),
      }))
    );
  if (floors.some(({ floor }) => !floor))
    throw new Error('Each Hearthfold building requires its connected floors');
  const modelAssetCache = nativePilotModelCache(gameManager, owner);
  const world = CampaignWorld.fromScene(scene, context);
  const interiors = floors.map(({ floor }) => hearthfoldBuildingInteriorSpec(world, floor));
  if (interiors.some((interior) => !interior))
    throw new Error('Each Hearthfold building requires its connected floors');
  const construction = await buildConstructionAssets({
    specs: [...structures, ...interiors],
    three: gameManager.threeSceneManager.three,
    worldUnitsPerFoot: owner.grid.tileWorldSize / 5,
    modelAssetCache,
    strict: true,
  });
  releaseConstructionAssets(construction);
  const yard = structures.flatMap((spec) => hearthfoldBuildingYardFurniture(spec, owner));
  if (yard.length) await stagePilotFurniture(gameManager, modelAssetCache, owner, yard);
  for (const { spec, floor } of floors)
    await stagePilotFurniture(
      gameManager,
      modelAssetCache,
      floor,
      hearthfoldBuildingFurniture(spec, floor, options)
    );
  return validateScene(scene, context);
}

async function prepareHearthfoldSingleFloor(
  input,
  context,
  gameManager,
  options,
  prepareLayout,
  areaId,
  preparePlacements
) {
  const scene = prepareLayout(input, context, options);
  const owner = scene.maps.find((map) => map.id === scene.view.mapId);
  const layout = scene.interiorLayouts.at(-1);
  const inside = scene.maps.find(
    (map) => map.id === layout.areas.find((area) => area.areaId === areaId).mapId
  );
  const modelAssetCache = nativePilotModelCache(gameManager, owner);
  const world = CampaignWorld.fromScene(scene, context);
  const construction = await buildConstructionAssets({
    specs: [
      ...owner.terrain.geometry.structures,
      ...world.getExteriorInteriorWalls(inside.id).specs,
    ],
    three: gameManager.threeSceneManager.three,
    worldUnitsPerFoot: owner.grid.tileWorldSize / 5,
    modelAssetCache,
    strict: true,
  });
  releaseConstructionAssets(construction);
  const yard = hearthfoldBuildingYardFurniture(owner.terrain.geometry.structures[0], owner);
  if (yard.length) await stagePilotFurniture(gameManager, modelAssetCache, owner, yard);
  await stagePilotFurniture(
    gameManager,
    modelAssetCache,
    inside,
    preparePlacements(inside, owner.terrain.geometry.structures[0], options)
  );
  if (options.accessibleWindows) addHearthfoldWindows(scene, owner, inside);
  return validateScene(scene, context);
}

export async function prepareHearthfoldPlayableChapel(input, context, gameManager, options = {}) {
  return prepareHearthfoldSingleFloor(
    input,
    context,
    gameManager,
    options,
    prepareHearthfoldPlayableChapelLayout,
    'chapel',
    hearthfoldPlayableChapelPlacements
  );
}

export async function prepareHearthfoldPlayableShop(input, context, gameManager, options = {}) {
  return prepareHearthfoldSingleFloor(
    input,
    context,
    gameManager,
    options,
    prepareHearthfoldPlayableShopLayout,
    'shop',
    hearthfoldPlayableShopPlacements
  );
}

export async function prepareHearthfoldPlayableCottage(input, context, gameManager, options = {}) {
  return prepareHearthfoldSingleFloor(
    input,
    context,
    gameManager,
    options,
    prepareHearthfoldPlayableCottageLayout,
    'cottage',
    hearthfoldPlayableCompactPlacements
  );
}

export async function prepareHearthfoldPlayableLogHome(input, context, gameManager, options = {}) {
  return prepareHearthfoldSingleFloor(
    input,
    context,
    gameManager,
    options,
    prepareHearthfoldPlayableLogHomeLayout,
    'log-home',
    hearthfoldPlayableCompactPlacements
  );
}

export async function prepareHearthfoldPlayableCooper(input, context, gameManager, options = {}) {
  return prepareHearthfoldSingleFloor(
    input,
    context,
    gameManager,
    options,
    prepareHearthfoldPlayableCooperLayout,
    'cooper',
    hearthfoldPlayableCompactPlacements
  );
}

export async function prepareHearthfoldPlayableHerbalist(
  input,
  context,
  gameManager,
  options = {}
) {
  return prepareHearthfoldSingleFloor(
    input,
    context,
    gameManager,
    options,
    prepareHearthfoldPlayableHerbalistLayout,
    'herbalist',
    hearthfoldPlayableCompactPlacements
  );
}

export async function prepareHearthfoldPlayableTailor(input, context, gameManager, options = {}) {
  return prepareHearthfoldSingleFloor(
    input,
    context,
    gameManager,
    options,
    prepareHearthfoldPlayableTailorLayout,
    'tailor',
    hearthfoldPlayableCompactPlacements
  );
}

export async function prepareHearthfoldPlayableFarmhouse(
  input,
  context,
  gameManager,
  options = {}
) {
  return prepareHearthfoldSingleFloor(
    input,
    context,
    gameManager,
    options,
    prepareHearthfoldPlayableFarmhouseLayout,
    'farmhouse',
    hearthfoldPlayableCompactPlacements
  );
}

export async function prepareHearthfoldPlayableGranary(input, context, gameManager, options = {}) {
  return prepareHearthfoldSingleFloor(
    input,
    context,
    gameManager,
    options,
    prepareHearthfoldPlayableGranaryLayout,
    'granary',
    hearthfoldPlayableCompactPlacements
  );
}

export async function prepareHearthfoldStableShowcase(input, context, gameManager, options = {}) {
  return prepareNativeBuildings(
    prepareHearthfoldStableShowcaseLayout(input, context, options),
    context,
    gameManager,
    options
  );
}

export async function prepareHearthfoldPlayableHealer(input, context, gameManager, options = {}) {
  return prepareHearthfoldSingleFloor(
    input,
    context,
    gameManager,
    options,
    prepareHearthfoldPlayableHealerLayout,
    'healer',
    hearthfoldPlayableCompactPlacements
  );
}

export async function prepareHearthfoldPlayableBakery(input, context, gameManager, options = {}) {
  return prepareHearthfoldSingleFloor(
    input,
    context,
    gameManager,
    options,
    prepareHearthfoldPlayableBakeryLayout,
    'bakery',
    hearthfoldPlayableCompactPlacements
  );
}

export async function prepareHearthfoldCompactInteriorShowcase(
  input,
  context,
  gameManager,
  options = {}
) {
  let scene = await prepareHearthfoldPlayableLogHome(input, context, gameManager, options);
  const initialView = JSON.parse(JSON.stringify(scene.view));
  const source = scene.maps.find((map) => map.id === initialView.mapId);
  for (const [name, prepare] of [
    ['Cooper exterior', prepareHearthfoldPlayableCooper],
    ['Herbalist exterior', prepareHearthfoldPlayableHerbalist],
  ]) {
    const ownerMapId = addBlankLocationMap(scene, source, name);
    scene.view.mapId = ownerMapId;
    scene = await prepare(scene, context, gameManager, { ownerMapId });
  }
  scene.view = initialView;
  return validateScene(scene, context);
}

async function addPreparedHearthfoldOverviewBuilding(
  next,
  context,
  gameManager,
  ownerId,
  overviewView,
  { kind, prepare, xFeet, zFeet, levelEntrances = true }
) {
  const exterior = next.maps.find((map) => map.id === ownerId);
  const temporaryId = addBlankLocationMap(next, exterior, `${kind} preparation`, {
    grid: { ...exterior.grid, cols: 25, rows: 25 },
  });
  next.view.mapId = temporaryId;
  next = await prepare(next, context, gameManager, {
    ownerMapId: temporaryId,
    levelEntrances,
    richDecor: true,
  });
  const temporary = next.maps.find((map) => map.id === temporaryId);
  const original = temporary.terrain.geometry.structures[0];
  if (!original || original.id !== `playable-${kind}`)
    throw new Error(`The ${kind} overview requires its original exterior`);
  const moved = { ...original, xFeet, zFeet };
  const entry = buildingEntryDoor(moved);
  const initialDoor = buildingLocalToFeet(moved, buildingWallPoint(moved, entry.side, entry.u));
  moved.xFeet += Math.floor(initialDoor.x / 5) * 5 + 2.5 - initialDoor.x;
  const building = alignShowcaseEntrance(moved);
  const point = buildingLocalToFeet(building, buildingWallPoint(building, entry.side, entry.u));
  const passage = next.logicalPassages.find(
    (item) =>
      item.version === 5 &&
      item.building.ownerMapId === temporaryId &&
      item.building.structureId === building.id
  );
  if (!passage) throw new Error(`The ${kind} overview requires its original doorway`);
  passage.building.ownerMapId = ownerId;
  Object.assign(passage.ends[0], {
    mapId: ownerId,
    offsetFeet: Math.floor(point.x / 5) * 5,
    wallFeet: point.z,
    heightFeet: building.baseFeet,
  });
  for (const layout of next.interiorLayouts || [])
    layout.outsideMaps = layout.outsideMaps.map((mapId) =>
      mapId === temporaryId ? ownerId : mapId
    );
  const target = next.maps.find((map) => map.id === ownerId);
  target.terrain.geometry.structures.push(building);
  target.terrain.geometry.volumes.push(...structureVolumes(building));
  next.maps = next.maps.filter((map) => map.id !== temporaryId);
  next.locations = next.locations.filter((location) => location.id !== temporary.locationId);
  next.view = JSON.parse(JSON.stringify(overviewView));
  return reconcileBuildingScene(next, context, { ownerMapId: ownerId });
}

function addHearthfoldOverviewWindows(prepared, ownerId) {
  const exterior = prepared.maps.find((map) => map.id === ownerId);
  for (const spec of exterior.terrain.geometry.structures) {
    if (spec.building.interiorMode !== 'separate') continue;
    const door = prepared.logicalPassages.find(
      (passage) =>
        passage.version === 5 &&
        passage.building.ownerMapId === ownerId &&
        passage.building.structureId === spec.id
    );
    if (!door) throw new Error(`The ${spec.name} overview has no linked interior`);
    const ground = prepared.maps.find((map) => map.id === door.ends[1].mapId);
    if (!ground) throw new Error(`The ${spec.name} overview has no ground-floor map`);
    const layout = prepared.interiorLayouts.find((entry) =>
      entry.areas.some((area) => area.mapId === ground.id)
    );
    if (!layout) throw new Error(`The ${spec.name} overview has no interior layout`);
    for (const { mapId } of layout.areas) {
      const inside = prepared.maps.find((map) => map.id === mapId);
      if (!inside) throw new Error(`The ${spec.name} overview has a missing interior floor`);
      const floor = buildingLevels(spec).find(
        (level) =>
          Math.abs(
            inside.originFeet.y - ground.originFeet.y - buildingLevelElevation(spec, level.id)
          ) < 1e-6
      );
      if (!floor) throw new Error(`The ${spec.name} interior floor has no matching exterior`);
      addHearthfoldWindows(prepared, exterior, inside, floor.id, spec);
    }
  }
}

export async function prepareHearthfoldAllBuildingsOverview(
  input,
  context,
  gameManager,
  options = {}
) {
  const { scene, owner, id } = blankPilot(input, context, options, {
    cols: 13,
    rows: 13,
    subject: 'all-buildings overview',
  });
  const cols = Math.max(owner.grid.cols, 51);
  const rows = Math.max(owner.grid.rows, 61);
  owner.grid = { ...owner.grid, cols, rows };
  owner.terrain.heights = Array.from({ length: rows }, () => Array(cols).fill(0));
  const centerX = (Math.floor(cols / 2) + 0.5) * 5;
  const centerZ = (Math.floor(rows / 2) + 0.5) * 5;
  const definitions = [
    { kind: 'cottage', prepare: prepareHearthfoldPlayableCottage },
    { kind: 'log-home', prepare: prepareHearthfoldPlayableLogHome },
    { kind: 'shop', prepare: prepareHearthfoldPlayableShop },
    { kind: 'townhouse', prepare: prepareHearthfoldPlayableTownhouse },
    { kind: 'smithy', create: createHearthfoldSmithy, baseFeet: HEARTHFOLD_SMITHY_FLOOR_RISE_FEET },
    { kind: 'bakery', prepare: prepareHearthfoldPlayableBakery },
    { kind: 'carpenter', create: createHearthfoldCarpenter },
    { kind: 'cooper', prepare: prepareHearthfoldPlayableCooper },
    { kind: 'weaver', prepare: prepareHearthfoldPlayableWeaver },
    { kind: 'tailor', prepare: prepareHearthfoldPlayableTailor },
    { kind: 'herbalist', prepare: prepareHearthfoldPlayableHerbalist },
    { kind: 'healer', prepare: prepareHearthfoldPlayableHealer },
    { kind: 'inn', prepare: prepareHearthfoldPlayableInn },
    { kind: 'tavern', prepare: prepareHearthfoldPlayableTavern },
    { kind: 'merchant', prepare: prepareHearthfoldPlayableMerchant },
    { kind: 'barn', create: createHearthfoldBarn },
    { kind: 'chapel', prepare: prepareHearthfoldPlayableChapel },
  ];
  const positionGroup = (group, columns, zOffset) =>
    group.map((entry, index) => {
      const row = Math.floor(index / columns);
      const rowSize = Math.min(columns, group.length - row * columns);
      return {
        ...entry,
        xFeet: centerX + ((index % columns) - (rowSize - 1) / 2) * 50,
        zFeet: centerZ + zOffset + row * 50,
      };
    });
  const entries = [
    ...positionGroup(
      definitions.filter((entry) => entry.prepare),
      4,
      -110
    ),
    ...positionGroup(
      definitions.filter((entry) => entry.create),
      3,
      100
    ),
  ];
  const structures = entries
    .filter(({ create }) => create)
    .map(({ kind, create, xFeet, zFeet, baseFeet }) => {
      const spec = alignShowcaseEntrance(
        create({
          id: `hearthfold-overview-${kind}`,
          xFeet,
          zFeet,
          baseFeet: kind === 'smithy' ? baseFeet : 0,
          levelEntrance: kind !== 'smithy',
        })
      );
      if (!options.accessibleWindows || !['carpenter', 'barn', 'smithy'].includes(kind))
        return spec;
      return createStructure({
        ...spec,
        building: {
          ...spec.building,
          nativeWindowLayout: 1,
          windows: hearthfoldOpenBuildingWindowFeatures(spec),
        },
      });
    });
  let next = assemblePilot(scene, owner, id, context, structures, 'Hearthfold buildings');
  ensureCampaignLocations(next);
  const overviewView = JSON.parse(JSON.stringify(next.view));
  overviewView.camera.topDown = false;
  overviewView.camera.pitch = 0.85;
  overviewView.camera.manualLock = true;
  overviewView.camera.zoom = 0.7;
  for (const entry of entries.filter((item) => item.prepare))
    next = await addPreparedHearthfoldOverviewBuilding(
      next,
      context,
      gameManager,
      id,
      overviewView,
      entry
    );
  const prepared = await prepareNativeBuildings(next, context, gameManager, { richDecor: true });
  if (options.accessibleWindows) addHearthfoldOverviewWindows(prepared, id);
  return validateScene(prepared, context);
}

export async function prepareHearthfoldFarmBuildingsShowcase(
  input,
  context,
  gameManager,
  options = {}
) {
  const { scene, owner, id } = blankPilot(input, context, options, {
    cols: 17,
    rows: 13,
    subject: 'farm buildings showcase',
  });
  owner.grid.cols = Math.max(owner.grid.cols, 33);
  owner.grid.rows = Math.max(owner.grid.rows, 21);
  owner.terrain.heights = Array.from({ length: owner.grid.rows }, () =>
    Array(owner.grid.cols).fill(0)
  );
  const xFeet = (Math.floor(owner.grid.cols / 2) + 0.5) * 5;
  const zFeet = (Math.floor(owner.grid.rows / 2) + 0.5) * 5;
  let stable = alignShowcaseEntrance(
    createHearthfoldStable({
      id: 'hearthfold-farm-showcase-stable',
      xFeet,
      zFeet,
      baseFeet: 0,
      levelEntrance: true,
    })
  );
  if (options.accessibleWindows)
    stable = createStructure({
      ...stable,
      building: {
        ...stable.building,
        nativeWindowLayout: 1,
        windows: hearthfoldOpenBuildingWindowFeatures(stable),
      },
    });
  let next = assemblePilot(scene, owner, id, context, [stable], 'Hearthfold farm buildings');
  addHearthfoldStableStalls(next, id, stable);
  ensureCampaignLocations(next);
  const view = JSON.parse(JSON.stringify(next.view));
  Object.assign(view.camera, {
    yaw: Math.PI / 4,
    pitch: 0.85,
    zoom: 0.85,
    topDown: false,
    manualLock: true,
  });
  for (const entry of [
    { kind: 'farmhouse', prepare: prepareHearthfoldPlayableFarmhouse, xFeet: xFeet - 50, zFeet },
    {
      kind: 'granary',
      prepare: prepareHearthfoldPlayableGranary,
      xFeet: xFeet + 50,
      zFeet,
      levelEntrances: false,
    },
  ])
    next = await addPreparedHearthfoldOverviewBuilding(next, context, gameManager, id, view, entry);
  const prepared = await prepareNativeBuildings(next, context, gameManager, { richDecor: true });
  if (options.accessibleWindows) addHearthfoldOverviewWindows(prepared, id);
  return validateScene(prepared, context);
}

export async function prepareHearthfoldPlayableTavern(input, context, gameManager, options = {}) {
  const scene = prepareHearthfoldPlayableTavernLayout(input, context, options);
  const owner = scene.maps.find((map) => map.id === scene.view.mapId);
  const layout = scene.interiorLayouts.at(-1);
  const inside = scene.maps.find(
    (map) => map.id === layout.areas.find(({ areaId }) => areaId === 'tavern').mapId
  );
  if (options.richDecor) addHearthfoldBar(inside, 'tavern');
  const modelAssetCache = nativePilotModelCache(gameManager, owner);
  const world = CampaignWorld.fromScene(scene, context);
  const construction = await buildConstructionAssets({
    specs: [
      ...owner.terrain.geometry.structures,
      ...world.getExteriorInteriorWalls(inside.id).specs,
    ],
    three: gameManager.threeSceneManager.three,
    worldUnitsPerFoot: owner.grid.tileWorldSize / 5,
    modelAssetCache,
    strict: true,
  });
  releaseConstructionAssets(construction);
  const yard = hearthfoldBuildingYardFurniture(owner.terrain.geometry.structures[0], owner);
  if (yard.length) await stagePilotFurniture(gameManager, modelAssetCache, owner, yard);
  await stagePilotFurniture(
    gameManager,
    modelAssetCache,
    inside,
    hearthfoldPlayableTavernPlacements(inside, options)
  );
  if (options.accessibleWindows) addHearthfoldWindows(scene, owner, inside);
  return validateScene(scene, context);
}

export async function prepareHearthfoldPlayableInn(input, context, gameManager, options = {}) {
  const scene = prepareHearthfoldPlayableInnLayout(input, context, options);
  const owner = scene.maps.find((map) => map.id === scene.view.mapId);
  const modelAssetCache = nativePilotModelCache(gameManager, owner);
  const layout = scene.interiorLayouts.at(-1);
  const ground = scene.maps.find(
    (map) => map.id === layout.areas.find(({ areaId }) => areaId === 'common').mapId
  );
  const upper = scene.maps.find(
    (map) => map.id === layout.areas.find(({ areaId }) => areaId === 'guests').mapId
  );
  if (options.richDecor) addHearthfoldBar(ground, 'inn');
  const world = CampaignWorld.fromScene(scene, context);
  const stairs = layout.connections.find(({ connectionId }) => connectionId === 'guest-stairs');
  const flight = world.getPlannedStairLayout(stairs.passageId);
  if (!flight) throw new Error('The playable inn needs its supported staircase');
  const specs = [
    ...owner.terrain.geometry.structures,
    ...(ground.terrain.geometry.structures || []),
    ...(upper.terrain.geometry.structures || []),
    ...world.getExteriorInteriorWalls(ground.id).specs,
    ...world.getExteriorInteriorWalls(upper.id).specs,
  ];
  const construction = await buildConstructionAssets({
    specs,
    three: gameManager.threeSceneManager.three,
    worldUnitsPerFoot: owner.grid.tileWorldSize / 5,
    modelAssetCache,
    strict: true,
  });
  releaseConstructionAssets(construction);
  await stagePilotFurniture(
    gameManager,
    modelAssetCache,
    ground,
    hearthfoldPlayableInnPlacements(ground, 0, flight, options)
  );
  await stagePilotFurniture(
    gameManager,
    modelAssetCache,
    upper,
    hearthfoldPlayableInnPlacements(upper, 1, flight, options)
  );
  if (options.accessibleWindows) {
    addHearthfoldWindows(scene, owner, ground, 0);
    addHearthfoldWindows(scene, owner, upper, 1);
  }
  return validateScene(scene, context);
}

export async function prepareHearthfoldCottagePilot(input, context, gameManager, options = {}) {
  return prepareNativeBuildings(
    prepareHearthfoldCottageLayout(input, context, options),
    context,
    gameManager
  );
}

export async function prepareHearthfoldBuildingShowcase(input, context, gameManager, options = {}) {
  return prepareNativeBuildings(
    prepareHearthfoldBuildingShowcaseLayout(input, context, options),
    context,
    gameManager
  );
}

export async function prepareHearthfoldTownhouseShowcase(
  input,
  context,
  gameManager,
  options = {}
) {
  return prepareNativeBuildings(
    prepareHearthfoldTownhouseShowcaseLayout(input, context, options),
    context,
    gameManager
  );
}

export async function prepareHearthfoldSmithyShowcase(input, context, gameManager, options = {}) {
  return prepareNativeBuildings(
    prepareHearthfoldSmithyShowcaseLayout(input, context, options),
    context,
    gameManager
  );
}

export async function prepareHearthfoldTradeShowcase(input, context, gameManager, options = {}) {
  return prepareNativeBuildings(
    prepareHearthfoldTradeShowcaseLayout(input, context, options),
    context,
    gameManager
  );
}

export async function prepareHearthfoldWorkshopShowcase(input, context, gameManager, options = {}) {
  return prepareNativeBuildings(
    prepareHearthfoldWorkshopShowcaseLayout(input, context, options),
    context,
    gameManager
  );
}

export async function prepareHearthfoldVenueShowcase(input, context, gameManager, options = {}) {
  return prepareNativeBuildings(
    prepareHearthfoldVenueShowcaseLayout(input, context, options),
    context,
    gameManager
  );
}

export async function prepareHearthfoldLandmarkShowcase(input, context, gameManager, options = {}) {
  return prepareNativeBuildings(
    prepareHearthfoldLandmarkShowcaseLayout(input, context, options),
    context,
    gameManager
  );
}
