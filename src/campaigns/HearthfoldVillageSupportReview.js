import CampaignWorld from './CampaignWorld.js';
import { validateScene } from './CampaignScene.js';
import { reconcileBuildingScene } from './BuildingAssembly.js';
import { addBlankLocationMap, ensureCampaignLocations } from './CampaignLocations.js';
import { prepareDungeonInteriorScene } from './InteriorDungeonAssembly.js';
import { hearthfoldBuildingInteriorSpec } from './HearthfoldBuildingView.js';
import {
  blankPilot,
  nativePilotModelCache,
  stagePilotFurniture,
  addHearthfoldWindows,
} from './HearthfoldCottagePilot.js';
import { createStructure, structureVolumes } from '../terrain/ConstructionBlueprints.js';
import {
  buildingLocalToFeet,
  buildingEntryDoor,
  buildingWallPoint,
} from '../terrain/BuildingModel.js';
import { mapFeetToCampaign, campaignToMapFeet } from './CampaignCoordinates.js';
import {
  createHearthfoldVillageSupport,
  hearthfoldStorehouseFloor,
  hearthfoldVillageInteriorFurniture,
  hearthfoldVillageYardFurniture,
  hearthfoldVillageInteriorWindows,
} from '../terrain/generation/HearthfoldVillageSupport.js';
import { hearthfoldAuthoredPlacement } from '../terrain/generation/HearthfoldPlacements.js';
import { HEARTHFOLD_CHAPEL_KIT } from '../config/assets/HearthfoldAssets.js';
import { HEARTHFOLD_VILLAGE_SUPPORT } from '../config/assets/HearthfoldVillageAssets.js';
import {
  buildConstructionAssets,
  releaseConstructionAssets,
} from '../scene/terrain/ConstructionAssets.js';
import { interiorAreaContains } from './InteriorAreaShape.js';
import { createShapedInteriorAreaWalls } from './InteriorDungeonWalls.js';
import { clipCell, createBoxCell } from '../terrain/ConvexGeometry.js';

const feet = (metres) => (metres * 10) / 3;
const clone = (value) => JSON.parse(JSON.stringify(value));
const POSITIONS = Object.freeze({
  storehouse: [45, 40],
  shrine: [112.5, 40],
  covered: [172.5, 42.5],
  wayside: [40, 115],
  watch: [105, 115],
  lookout: [165, 115],
  checkpoint: [110, 185],
});
const ROOMS = Object.freeze({
  storehouse: {
    cols: 12,
    rows: 9,
    entryOffsetFeet: 30,
    biome: 'town',
    shape: {
      parts: [
        { kind: 'rectangle', xFeet: 0, zFeet: 0, widthFeet: 60, depthFeet: 20 },
        { kind: 'rectangle', xFeet: 20, zFeet: 20, widthFeet: 20, depthFeet: 25 },
      ],
    },
  },
  shrine: {
    cols: 7,
    rows: 8,
    entryOffsetFeet: 10,
    biome: 'castle',
    shape: {
      parts: [
        { kind: 'rectangle', xFeet: 0, zFeet: 0, widthFeet: 20, depthFeet: 40 },
        { kind: 'circle', xFeet: 5, zFeet: 5, widthFeet: 30, depthFeet: 30 },
      ],
    },
  },
  watch: { cols: 4, rows: 4, entryOffsetFeet: 10, biome: 'castle' },
});

function apsidalInteriorGeometry(plan, area, biome, seed) {
  const saved = createShapedInteriorAreaWalls(plan, area.id, {
    biomeKey: biome,
    seed,
    wallHeightFeet: HEARTHFOLD_VILLAGE_SUPPORT.shrine.heightFeet,
  });
  const circle = area.shape.parts.find(({ kind }) => kind === 'circle');
  const radius = circle.widthFeet / 2;
  const x = circle.xFeet + radius;
  const z = circle.zFeet + radius;
  const domain = createBoxCell({
    min: { x, y: -1000, z: 0 },
    max: { x: area.widthFeet, y: 30, z: area.depthFeet },
  });
  for (let index = 0; index <= 16; index++) {
    const angle = -Math.PI / 2 + (index * Math.PI) / 16;
    const nx = Math.cos(angle);
    const nz = Math.sin(angle);
    const outside = clipCell(domain, {
      normal: { x: -nx, y: 0, z: -nz },
      distance: -(nx * x + nz * z + radius * Math.cos(Math.PI / 32)),
    });
    if (!outside) continue;
    const face = outside.faces.find(({ plane }) => plane.normal.y < -0.9);
    if (!face) throw new Error('The rounded sanctuary needs a closed exterior footprint');
    saved.volumes.push({
      id: `${area.id}:shape:exterior:${index}`,
      operation: 'subtract',
      layerId: 'ground',
      source: 'generated',
      bounds: outside.bounds,
      shape: { kind: 'prism', points: face.vertices.map(({ x, z }) => ({ x, z })) },
    });
  }
  return saved;
}

function makeBuilding(kind) {
  const [xFeet, zFeet] = POSITIONS[kind];
  const spec = createStructure(
    createHearthfoldVillageSupport(kind, { id: `hearthfold-source-${kind}`, xFeet, zFeet })
  );
  if (HEARTHFOLD_VILLAGE_SUPPORT[kind].mode !== 'separate') return spec;
  const entry = buildingEntryDoor(spec);
  const point = buildingLocalToFeet(spec, buildingWallPoint(spec, entry.side, entry.u));
  return createStructure({
    ...spec,
    xFeet: spec.xFeet + Math.floor(point.x / 5) * 5 + 2.5 - point.x,
    zFeet: spec.zFeet + Math.round(point.z / 5) * 5 - point.z,
  });
}

function addExterior(scene, ownerId, spec) {
  const owner = scene.maps.find(({ id }) => id === ownerId);
  owner.terrain.geometry.structures.push(spec);
  owner.terrain.geometry.volumes.push(...structureVolumes(spec));
}

function addGroundInterior(input, context, ownerId, kind) {
  const definition = ROOMS[kind];
  const source = input.maps.find(({ id }) => id === ownerId);
  const view = clone(input.view);
  const interiorId = addBlankLocationMap(
    input,
    source,
    `${HEARTHFOLD_VILLAGE_SUPPORT[kind].name} Interior`,
    {
      grid: {
        ...source.grid,
        cols: Math.max(5, definition.cols),
        rows: Math.max(5, definition.rows),
      },
    }
  );
  input.view.mapId = interiorId;
  const area = {
    id: `village-${kind}`,
    name: `${HEARTHFOLD_VILLAGE_SUPPORT[kind].name} Interior`,
    floorId: 'ground',
    xFeet: 0,
    zFeet: 0,
    widthFeet: definition.cols * 5,
    depthFeet: definition.rows * 5,
    ...(definition.shape ? { shape: definition.shape } : {}),
  };
  const prepared = prepareDungeonInteriorScene(
    input,
    context,
    {
      version: 1,
      floors: [{ id: 'ground', elevationFeet: 0 }],
      areas: [area],
      connections: [
        {
          id: `${kind}-entry`,
          kind: 'outside',
          ends: [
            {
              areaId: area.id,
              side: 'south',
              offsetFeet: definition.entryOffsetFeet,
              wallFeet: area.depthFeet,
            },
          ],
        },
      ],
    },
    { mapId: interiorId, seed: source.terrain.seed, biomeKey: definition.biome }
  );
  const scene = prepared.scene;
  const layout = scene.interiorLayouts.at(-1);
  if (kind === 'shrine') {
    const room = scene.maps.find(({ id }) => id === interiorId);
    room.base = 'floor';
    room.terrain.geometry = apsidalInteriorGeometry(
      layout.plan,
      area,
      definition.biome,
      room.terrain.seed
    );
  }
  const outsideId = prepared.outsideMaps[0];
  const outside = scene.maps.find(({ id }) => id === outsideId);
  scene.maps = scene.maps.filter(({ id }) => id !== outsideId);
  scene.locations = scene.locations.filter(({ id }) => id !== outside.locationId);
  const former = layout.connections[0].passageId;
  scene.logicalPassages = scene.logicalPassages.filter(({ id }) => id !== former);
  const spec = makeBuilding(kind);
  const entry = buildingEntryDoor(spec);
  const point = buildingLocalToFeet(spec, buildingWallPoint(spec, entry.side, entry.u));
  const passageId = `${spec.id}:entry`;
  layout.connections[0].passageId = passageId;
  layout.outsideMaps = [ownerId];
  layout.scenery = { densityMultiplier: 0, assetPack: 'hearthfold' };
  scene.logicalPassages.push({
    version: 5,
    id: passageId,
    kind: 'door',
    open: true,
    locked: false,
    building: { ownerMapId: ownerId, structureId: spec.id },
    ends: [
      {
        mapId: ownerId,
        side: 'north',
        offsetFeet: Math.floor(point.x / 5) * 5,
        wallFeet: point.z,
        heightFeet: spec.baseFeet,
      },
      {
        mapId: interiorId,
        side: 'south',
        offsetFeet: definition.entryOffsetFeet,
        wallFeet: area.depthFeet,
        heightFeet: 0,
      },
    ],
  });
  addExterior(scene, ownerId, spec);
  scene.view = view;
  return reconcileBuildingScene(scene, context, { ownerMapId: ownerId });
}

function addNativeLadder(scene, owner, kind) {
  const spec = owner.terrain.geometry.structures.find(
    ({ id }) => id === `hearthfold-source-${kind}`
  );
  const profile = HEARTHFOLD_VILLAGE_SUPPORT[kind];
  const upper = scene.maps.find(
    (map) =>
      map.building?.ownerMapId === owner.id &&
      map.building.structureId === spec.id &&
      map.building.floor === 1
  );
  if (!upper) throw new Error('The authored observation deck is missing');
  upper.name = `${profile.name} Observation Deck`;
  const sourcePoint = ([x, y, z]) =>
    buildingLocalToFeet(spec, {
      x: feet(x - profile.origin.x),
      y: feet(y - (profile.floorMetres ?? 0)),
      z: feet(z - profile.origin.z),
    });
  const route =
    kind === 'watch'
      ? [
          [-2.49, 0.1131, -0.4667],
          [-2.43, 0.175, -0.4667],
          [-1.57, profile.deckMetres, -0.4667],
          [-0.62, profile.deckMetres, -0.4667],
        ]
      : [
          [0, 0, -2.35],
          [0, profile.deckMetres, -2.2],
          [0, profile.deckMetres, -1.2],
        ];
  const path = route.map((point) => mapFeetToCampaign(owner, sourcePoint(point)));
  const ladderIds = owner.terrain.geometry.volumes
    .filter(({ id }) => new RegExp(`^${spec.id}-native-${kind}-ladder-[01]$`).test(id))
    .map(({ id }) => id);
  if (ladderIds.length !== 2)
    throw new Error('Both authored ladder rails require physical support');
  scene.connections.push({
    id: `${spec.id}:ladder`,
    name: `${profile.name} Exterior Ladder`,
    kind: 'ladder',
    feature: { mapId: owner.id, volumeIds: ladderIds },
    ends: [
      { mapId: owner.id, positionFeet: sourcePoint(route[0]) },
      { mapId: upper.id, positionFeet: campaignToMapFeet(upper, path.at(-1)) },
    ],
    pathFeet: path.slice(1, -1),
  });
}

function addCheckpointGate(scene, owner) {
  const spec = owner.terrain.geometry.structures.find(
    ({ id }) => id === 'hearthfold-source-checkpoint'
  );
  const end = (z) => buildingLocalToFeet(spec, { x: 0, y: 0, z });
  scene.connections.push({
    id: `${spec.id}:gate`,
    name: 'Checkpoint Road Gate',
    kind: 'door',
    open: true,
    locked: false,
    feature: { mapId: owner.id, volumeIds: [`${spec.id}-native-gate-opening`] },
    ends: [
      { mapId: owner.id, positionFeet: end(-2.5) },
      { mapId: owner.id, positionFeet: end(2.5) },
    ],
    pathFeet: [],
  });
}

export function prepareHearthfoldVillageSupportLayout(input, context, options = {}) {
  const initial = blankPilot(input, context, options, {
    cols: 17,
    rows: 13,
    subject: 'source-backed architecture review',
  });
  let scene = initial.scene;
  ensureCampaignLocations(scene);
  const originalView = clone(scene.view);
  const ownerId = initial.id;
  initial.owner.grid.cols = Math.max(40, initial.owner.grid.cols);
  initial.owner.grid.rows = Math.max(46, initial.owner.grid.rows);
  initial.owner.terrain.heights = Array.from({ length: initial.owner.grid.rows }, () =>
    Array(initial.owner.grid.cols).fill(0)
  );
  initial.owner.name = 'Seven Source-Backed Structures';
  initial.owner.terrain.biome = 'town';
  initial.owner.terrain.treeDensity = 0;
  initial.owner.terrain.structureGenerationEnabled = false;
  initial.owner.terrain.geometry = { version: 3, structures: [], volumes: [] };
  for (const kind of Object.keys(ROOMS)) scene = addGroundInterior(scene, context, ownerId, kind);
  for (const kind of ['covered', 'wayside', 'lookout', 'checkpoint'])
    addExterior(scene, ownerId, makeBuilding(kind));
  scene = reconcileBuildingScene(scene, context, { ownerMapId: ownerId });
  const owner = scene.maps.find(({ id }) => id === ownerId);
  addNativeLadder(scene, owner, 'watch');
  addNativeLadder(scene, owner, 'lookout');
  addCheckpointGate(scene, owner);
  const shrine = owner.terrain.geometry.structures.find(
    ({ id }) => id === 'hearthfold-source-shrine'
  );
  const shrineArea = scene.interiorLayouts
    .flatMap(({ areas }) => areas)
    .find(({ areaId }) => areaId === 'village-shrine');
  const shrineMap = scene.maps.find(({ id }) => id === shrineArea.mapId);
  shrineMap.terrain.placeables = hearthfoldVillageInteriorWindows(shrineMap, shrine);
  addHearthfoldWindows(scene, owner, shrineMap, 0, shrine);
  for (const [index, passage] of scene.logicalPassages
    .filter(({ version }) => version === 6)
    .entries()) {
    const end = passage.ends[1];
    const horizontal = ['north', 'south'].includes(end.side);
    const min = { x: 0, y: 0, z: 0 };
    const max = { x: shrineMap.grid.cols * 5, y: 30, z: shrineMap.grid.rows * 5 };
    const normal = horizontal ? 'z' : 'x';
    const along = horizontal ? 'x' : 'z';
    min[normal] = Math.max(0, end.wallFeet - 5);
    max[normal] = Math.min(max[normal], end.wallFeet + 5);
    min[along] = end.offsetFeet;
    max[along] = end.offsetFeet + 5;
    shrineMap.terrain.geometry.volumes.push({
      id: `village-shrine:window-bay:${index}`,
      operation: 'subtract',
      layerId: 'ground',
      source: 'generated',
      bounds: { min, max },
    });
  }
  scene.view = originalView;
  scene.view.mapId = ownerId;
  scene.view.focusTokenId = null;
  Object.assign(scene.view.camera, {
    yaw: Math.PI / 4,
    pitch: 0.85,
    zoom: 0.85,
    topDown: false,
    manualLock: true,
  });
  scene.view.camera.target = {
    x: (110 * owner.grid.tileWorldSize) / 5,
    y: 0,
    z: (105 * owner.grid.tileWorldSize) / 5,
  };
  return validateScene(scene, context);
}

function interiorFloors(kind, map) {
  const placements = [];
  const area = {
    widthFeet: map.grid.cols * 5,
    depthFeet: map.grid.rows * 5,
    ...(ROOMS[kind].shape ? { shape: ROOMS[kind].shape } : {}),
  };
  if (kind === 'storehouse') return hearthfoldStorehouseFloor(map, area);
  for (let z = 5; z < area.depthFeet; z += 10)
    for (let x = 5; x < area.widthFeet; x += 10) {
      if (
        ![
          [-5, -5],
          [5, -5],
          [-5, 5],
          [5, 5],
        ].every(([dx, dz]) => interiorAreaContains(area, x + dx, z + dz))
      )
        continue;
      const placement = hearthfoldAuthoredPlacement(
        map,
        HEARTHFOLD_CHAPEL_KIT.interiorFloor,
        { x, y: 0.01, z },
        0,
        'path'
      );
      for (const axis of ['x', 'y', 'z']) placement.persistedScale[axis] *= 0.75;
      placements.push(placement);
    }
  return placements;
}

export async function prepareHearthfoldVillageSupportReview(
  input,
  context,
  gameManager,
  options = {}
) {
  const scene = prepareHearthfoldVillageSupportLayout(input, context, options);
  const owner = scene.maps.find(({ id }) => id === scene.view.mapId);
  const cache = nativePilotModelCache(gameManager, owner);
  const world = CampaignWorld.fromScene(scene, context);
  const specifications = [
    ...owner.terrain.geometry.structures,
    ...scene.maps
      .filter((map) => map.building)
      .map((map) => hearthfoldBuildingInteriorSpec(world, map)),
    ...scene.interiorLayouts.flatMap(({ areas }) =>
      areas.flatMap(({ mapId }) => world.getExteriorInteriorWalls(mapId).specs)
    ),
  ];
  const construction = await buildConstructionAssets({
    specs: specifications,
    three: gameManager.threeSceneManager.three,
    worldUnitsPerFoot: owner.grid.tileWorldSize / 5,
    modelAssetCache: cache,
    strict: true,
  });
  releaseConstructionAssets(construction);
  await stagePilotFurniture(
    gameManager,
    cache,
    owner,
    owner.terrain.geometry.structures.flatMap((spec) => hearthfoldVillageYardFurniture(spec, owner))
  );
  for (const [kind] of Object.entries(ROOMS)) {
    const area = scene.interiorLayouts
      .flatMap(({ areas }) => areas)
      .find(({ areaId }) => areaId === `village-${kind}`);
    const map = scene.maps.find(({ id }) => id === area.mapId);
    await stagePilotFurniture(
      gameManager,
      cache,
      map,
      [
        ...interiorFloors(kind, map),
        ...hearthfoldVillageInteriorFurniture(kind, map),
        ...(kind === 'shrine' ? map.terrain.placeables : []),
      ],
      { world }
    );
  }
  return validateScene(scene, context);
}
