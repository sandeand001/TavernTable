import {
  addBlankLocationMap,
  ensureCampaignLocations,
  mapLocationId,
} from './CampaignLocations.js';
import { CAVERN_SIDES, oppositeCavernSide } from '../terrain/generation/CavernInteriors.js';
import { INTERIOR_VERTICAL_CONNECTION_KINDS } from './InteriorLayoutPlan.js';
import {
  interiorWallGridLocation,
  interiorWallSlotSuffix,
  validInteriorWallCoordinate,
} from './InteriorAreaShape.js';
import {
  buildingDimensions,
  buildingExteriorDoor,
  buildingExteriorDoorLocalPoint,
  buildingFeetToLocal,
  buildingLevelHeight,
  buildingLevelElevation,
  buildingLevels,
  buildingLocalToFeet,
} from '../terrain/BuildingModel.js';
import { TARGET_CREATURE_SIZES } from '../config/targeting/SpellProfiles.js';
import { hearthfoldBuildingWindowFacades } from '../terrain/generation/HearthfoldCottage.js';
import {
  HEARTHFOLD_CHAPEL_KIT,
  HEARTHFOLD_CHAPEL_WINDOW_ARCH,
  HEARTHFOLD_INTERIOR_WINDOW,
} from '../config/assets/HearthfoldAssets.js';
import { getHearthfoldVillageSupport } from '../config/assets/HearthfoldVillageAssets.js';
import { getBiomeSceneryAsset } from '../config/assets/BiomeSceneryAssets.js';
import { campaignToMapFeet } from './CampaignCoordinates.js';
import { connectionFeatureBounds, connectionOpeningAxis } from './CampaignConnectionGeometry.js';
import { alderMappedDoorView } from './HearthfoldAlderFittings.js';
import {
  castleSolidPrefix,
  isBaileyStairRoom,
  isCastleExterior,
  validMinsterEntrance,
  validSpireEntrance,
} from '../config/assets/HearthfoldCastleMaps.js';
import { HEARTHFOLD_HALL_DOOR_PROFILE } from './HearthfoldHallDoor.js';
import { validCastleStair } from './HearthfoldMappedStair.js';

const identifier = (value) =>
  typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9:._-]{0,299}$/.test(value);
const record = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const only = (value, keys) =>
  record(value) && Object.keys(value).every((key) => keys.includes(key));
const copy = (value) => JSON.parse(JSON.stringify(value));
const near = (a, b) => Math.abs(a - b) <= 1e-5;

function windowFrameView(map, end, view) {
  if (view.exterior) return view;
  const along = ['north', 'south'].includes(end.side) ? 'x' : 'z';
  const normal = along === 'x' ? 'z' : 'x';
  const angle = { north: 0, east: -Math.PI / 2, south: Math.PI, west: Math.PI / 2 }[end.side];
  const factor = (p) => p.persistedScale.x / ((map.grid.tileWorldSize * 4) / 3);
  const base = (p) =>
    (((p.heightOffset ?? 0) +
      map.terrain.heights[p.gridY][p.gridX] * map.terrain.worldElevationUnit) *
      5) /
    map.grid.tileWorldSize;
  const frame = (p) => getBiomeSceneryAsset(p.modelKey).windowFrameBoundsFeet;
  const coordinate = (p, axis) =>
    ((axis === 'x' ? p.gridX + (p.gridOffsetX ?? 0) : p.gridY + (p.gridOffsetY ?? 0)) + 0.5) * 5;
  const centerY = (p) => base(p) + (factor(p) * (frame(p).min.y + frame(p).max.y)) / 2;
  const candidates = map.terrain.placeables.filter(
    (p) =>
      getBiomeSceneryAsset(p.modelKey)?.windowFrameBoundsFeet &&
      (along === 'x' ? p.gridX : p.gridY) === end.offsetFeet / 5 &&
      near(Math.sin(p.angleRadians - angle), 0) &&
      Math.cos(p.angleRadians - angle) > 0 &&
      base(p) + factor(p) * frame(p).min.y < view.sillFeet + view.heightFeet &&
      base(p) + factor(p) * frame(p).max.y > view.sillFeet
  );
  const middle = view.sillFeet + view.heightFeet / 2;
  const pane = candidates.sort((a, b) => {
    const firstWall = Math.abs(coordinate(a, normal) - view.faceFeet);
    const secondWall = Math.abs(coordinate(b, normal) - view.faceFeet);
    return near(firstWall, secondWall)
      ? Math.abs(centerY(a) - middle) - Math.abs(centerY(b) - middle)
      : firstWall - secondWall;
  })[0];
  if (!pane) return view;
  const bounds = frame(pane),
    scale = factor(pane);
  const origin = {
    x: coordinate(pane, 'x'),
    y: base(pane),
    z: coordinate(pane, 'z'),
  };
  const c = Math.cos(pane.angleRadians),
    s = Math.sin(pane.angleRadians);
  const corners = [bounds.min.x, bounds.max.x].flatMap((x) =>
    [bounds.min.y, bounds.max.y].flatMap((y) =>
      [bounds.min.z, bounds.max.z].map((z) => ({
        x: origin.x + scale * (x * c + z * s),
        y: origin.y + scale * y,
        z: origin.z + scale * (-x * s + z * c),
      }))
    )
  );
  const asset = getBiomeSceneryAsset(pane.modelKey);
  return {
    ...view,
    ...(asset.geometrySource === HEARTHFOLD_INTERIOR_WINDOW && asset.meshOffsetY !== undefined
      ? { insideFaceFeet: origin[normal] - (['north', 'west'].includes(end.side) ? 0.025 : -0.025) }
      : {}),
    frameBoundsFeet: {
      min: Object.fromEntries(
        ['x', 'y', 'z'].map((axis) => [axis, Math.min(...corners.map((p) => p[axis]))])
      ),
      max: Object.fromEntries(
        ['x', 'y', 'z'].map((axis) => [axis, Math.max(...corners.map((p) => p[axis]))])
      ),
    },
  };
}

export function nativeWindowPassage(world, connection, end) {
  const map = world.getMapSnapshot(end.mapId);
  const owner = world.getMapSnapshot(connection.feature.mapId);
  const bounds = connectionFeatureBounds(world, connection)[0];
  const first = campaignToMapFeet(map, bounds.min);
  const second = campaignToMapFeet(map, bounds.max);
  const low = Object.fromEntries(
    ['x', 'y', 'z'].map((axis) => [axis, Math.min(first[axis], second[axis])])
  );
  const high = Object.fromEntries(
    ['x', 'y', 'z'].map((axis) => [axis, Math.max(first[axis], second[axis])])
  );
  const physicalAxis = connectionOpeningAxis(owner, connection, bounds);
  const origin = campaignToMapFeet(map, { x: 0, y: 0, z: 0 });
  const forward = campaignToMapFeet(map, {
    x: physicalAxis === 'x' ? 1 : 0,
    y: 0,
    z: physicalAxis === 'z' ? 1 : 0,
  });
  const normal = Math.abs(forward.x - origin.x) > Math.abs(forward.z - origin.z) ? 'x' : 'z';
  const along = normal === 'x' ? 'z' : 'x';
  const centerNormalFeet = (low[normal] + high[normal]) / 2;
  const sign = Math.sign(end.positionFeet[normal] - centerNormalFeet);
  if (!sign) throw new Error('The native window has no visible approach side');
  const side = normal === 'x' ? (sign < 0 ? 'east' : 'west') : sign < 0 ? 'south' : 'north';
  const faceFeet = sign < 0 ? low[normal] : high[normal];
  const offsetFeet = Math.floor((low[along] + high[along]) / 2 / 5) * 5;
  return {
    id: connection.id,
    mapId: map.id,
    kind: 'window',
    side,
    offsetFeet,
    wallFeet: faceFeet,
    heightFeet: end.positionFeet.y,
    window: windowFrameView(
      map,
      { side, offsetFeet },
      {
        exterior: map.id === connection.outsideMapId,
        sillFeet: low.y,
        heightFeet: high.y - low.y,
        widthFeet: high[along] - low[along],
        centerFeet: (low[along] + high[along]) / 2,
        faceFeet,
        centerNormalFeet,
        approachFeet: { x: end.positionFeet.x, z: end.positionFeet.z },
        ...(map.id === connection.outsideMapId ? {} : { insideFaceFeet: faceFeet }),
      }
    ),
  };
}

export function logicalBuildingDoorView(world, passage, mapId) {
  const local = passage.ends?.find((end) => end.mapId === mapId);
  if (local?.apertureId) {
    const { pointFeet, approachFeet, widthFeet, heightFeet } = alderMappedDoorView(
      world.getMapSnapshot(mapId),
      local,
      passage.open
    );
    return { center: pointFeet, approachFeet, widthFeet, heightFeet, native: true };
  }
  if (passage.version !== 5) return null;
  const spec = world
    .getMap(passage.building.ownerMapId)
    .terrain.geometry?.structures?.find(({ id }) => id === passage.building.structureId);
  const profile = getHearthfoldVillageSupport(spec);
  if (!profile?.sourceShell && !profile?.sourceModules) return null;
  const entry = buildingExteriorDoor(spec, passage.building.entryId);
  const end = passage.ends.find((end) => end.mapId === mapId);
  if (!end) throw new Error('The building doorway does not belong to this map');
  const horizontal = ['north', 'south'].includes(end.side);
  const wallPoint = buildingExteriorDoorLocalPoint(spec, entry.id);
  const doorPoint =
    profile.sourceDoorPosition && entry.id === 'main'
      ? {
          ...wallPoint,
          x: ((profile.sourceDoorPosition.x - profile.origin.x) * 10) / 3,
          z: ((profile.sourceDoorPosition.z - profile.origin.z) * 10) / 3,
        }
      : wallPoint;
  const center =
    mapId === passage.building.ownerMapId
      ? buildingLocalToFeet(spec, doorPoint)
      : {
          x: horizontal ? end.offsetFeet + 2.5 : end.wallFeet,
          y: end.heightFeet,
          z: horizontal ? end.wallFeet : end.offsetFeet + 2.5,
        };
  let outlineFeet;
  const sourceOutline =
    profile.sourceDoorOutlines?.[entry.id] ??
    (entry.id === 'main' ? profile.sourceDoorOutline : undefined);
  if (sourceOutline) {
    const points = sourceOutline;
    const minX = Math.min(...points.map((p) => p[0])),
      maxX = Math.max(...points.map((p) => p[0]));
    const minY = Math.min(...points.map((p) => p[1])),
      maxY = Math.max(...points.map((p) => p[1]));
    outlineFeet = points.map(([x, y]) => [
      ((x - (minX + maxX) / 2) * entry.widthFeet) / (maxX - minX),
      ((y - minY) * entry.heightFeet) / (maxY - minY),
    ]);
  }
  return {
    widthFeet: entry.widthFeet,
    heightFeet: entry.heightFeet,
    center,
    ...(passage.kind === 'outside' ? { openPassage: true } : {}),
    ...(passage.kind === 'door' && profile.portcullis?.entryId === entry.id
      ? { mechanism: 'portcullis' }
      : {}),
    ...(outlineFeet ? { outlineFeet } : {}),
  };
}

function validMappedWindowGeometry(passage, owner, inside, spec, aperture, niche) {
  const { window } = passage;
  const [outside, room] = passage.ends;
  const sides = ['north', 'east', 'south', 'west'];
  const roomSide =
    (sides.indexOf(room.side) +
      inside.quarterTurns +
      window.quarterTurns -
      owner.quarterTurns +
      4) %
    4;
  if (sides[roomSide] !== oppositeCavernSide(outside.side)) return false;
  const horizontal = ['north', 'south'].includes(outside.side);
  const along = horizontal ? 'x' : 'z';
  const normal = horizontal ? 'z' : 'x';
  const sign = ['south', 'east'].includes(outside.side) ? 1 : -1;
  const roomHorizontal = ['north', 'south'].includes(room.side);
  const roomAlong = roomHorizontal ? 'x' : 'z';
  const roomNormal = roomHorizontal ? 'z' : 'x';
  const roomSign = ['south', 'east'].includes(room.side) ? 1 : -1;
  const validBox = (volume, layerId = 'ground') =>
    volume &&
    volume.layerId === layerId &&
    volume.operation === 'subtract' &&
    !volume.shape &&
    !volume.throughTerrain &&
    ['x', 'y', 'z'].every(
      (axis) =>
        Number.isFinite(volume.bounds?.min?.[axis]) &&
        Number.isFinite(volume.bounds?.max?.[axis]) &&
        volume.bounds.min[axis] < volume.bounds.max[axis]
    );
  if (
    passage.building.apertureId === passage.building.nicheId ||
    !validBox(aperture) ||
    !validBox(niche)
  )
    return false;
  const opening = aperture.bounds;
  const recess = niche.bounds;
  const outer = sign > 0 ? opening.min[normal] : opening.max[normal];
  const inner = sign > 0 ? opening.max[normal] : opening.min[normal];
  const recessOuter = sign > 0 ? recess.min[normal] : recess.max[normal];
  const recessInner = sign > 0 ? recess.max[normal] : recess.min[normal];
  const center = (opening.min[along] + opening.max[along]) / 2;
  const elevation = spec.baseFeet + buildingLevelElevation(spec, passage.building.floor);
  const wallPoint = { [along]: center, [normal]: outside.wallFeet, y: elevation };
  const localWall = buildingFeetToLocal(spec, wallPoint);
  const dimensions = buildingDimensions(spec);
  if (Math.abs(spec.angleRadians) > 1e-6) return false;
  const matchesFacade = hearthfoldBuildingWindowFacades(spec, passage.building.floor).find(
    (part) =>
      oppositeCavernSide(part.side) === outside.side &&
      near(part.wall[normal], outside.wallFeet) &&
      near(part.wall[along], center) &&
      near(part.widthFeet, opening.max[along] - opening.min[along]) &&
      near(part.sillFeet, window.sillFeet) &&
      near(part.heightFeet, window.heightFeet) &&
      part.maxCreatureSize === window.maxCreatureSize
  );
  if (
    matchesFacade?.roofOpening &&
    ![aperture, niche].every((volume) => {
      const roof = owner.terrain.geometry.volumes.find((entry) => entry.id === `${volume.id}:roof`);
      return (
        validBox(roof, 'roof') &&
        ['min', 'max'].every((edge) =>
          ['x', 'y', 'z'].every((axis) => near(roof.bounds[edge][axis], volume.bounds[edge][axis]))
        )
      );
    })
  )
    return false;
  if (
    !matchesFacade ||
    !inside.grid.exteriorWalls ||
    !near(
      matchesFacade.insideWallFeet ?? interiorWallGridLocation(inside.grid, room).wallFeet,
      room.wallFeet
    ) ||
    !near(outside.heightFeet, spec.baseFeet) ||
    !near(window.exterior.y, outside.heightFeet) ||
    !near(window.interior.y, room.heightFeet) ||
    (matchesFacade.insideAlong !== undefined
      ? !near(window.interior[roomAlong], matchesFacade.insideAlong) ||
        room.offsetFeet !== Math.floor(window.interior[roomAlong] / 5) * 5 ||
        window.interior[roomAlong] - (opening.max[along] - opening.min[along]) / 2 < -1e-5 ||
        window.interior[roomAlong] + (opening.max[along] - opening.min[along]) / 2 >
          (roomHorizontal ? inside.grid.cols : inside.grid.rows) * 5 + 1e-5
      : window.interior[roomAlong] <
          room.offsetFeet + (opening.max[along] - opening.min[along]) / 2 - 1e-5 ||
        window.interior[roomAlong] >
          room.offsetFeet + 5 - (opening.max[along] - opening.min[along]) / 2 + 1e-5) ||
    !near(window.interior[roomNormal], room.wallFeet - roomSign * 2.5) ||
    !near(opening.min.y, elevation + window.sillFeet) ||
    !near(opening.max.y, elevation + window.sillFeet + window.heightFeet) ||
    !near(recess.min.y, elevation) ||
    !near(recess.max.y, opening.max.y) ||
    !near(recess.min[along], opening.min[along]) ||
    !near(recess.max[along], opening.max[along]) ||
    !near(recessOuter, inner) ||
    !near(window.facade[along], center) ||
    center < outside.offsetFeet - 1e-5 ||
    center > outside.offsetFeet + 5 + 1e-5 ||
    sign * (outside.wallFeet - outer) < -1e-5 ||
    sign * (outside.wallFeet - outer) > 2 ||
    sign * (inner - outside.wallFeet) < -1e-5 ||
    sign * (inner - outside.wallFeet) > 6 ||
    sign * (recessInner - recessOuter) > 10 ||
    sign * (window.exterior[normal] - outer) > 1e-5 ||
    sign * (window.exterior[normal] - outer) < -5 - 1e-5 ||
    Math.abs(window.exterior[along] - center) > 5 + 1e-5 ||
    sign * (window.facade[normal] - recessOuter) < -1e-5 ||
    sign * (window.facade[normal] - recessInner) > 1e-5 ||
    Math.abs(localWall.x) > dimensions.length / 2 + 3 ||
    Math.abs(localWall.z) > dimensions.width / 2 + 3
  )
    return false;
  return true;
}

export function portalPassageId(id, index) {
  return `${id}:portal:${index}`;
}

export function portalPassageEntries(passage) {
  if (passage.kind !== 'portal') return [];
  return [0, ...(passage.bidirectional ? [1] : [])].map((index) => ({
    ...passage,
    id: portalPassageId(passage.id, index),
    ends: index === 0 ? passage.ends : [passage.ends[1], passage.ends[0]],
  }));
}

export function mappedWindowConnection(passage) {
  if (passage?.version !== 6 || passage.kind !== 'window')
    throw new Error('A mapped window requires its versioned passage');
  return {
    id: passage.id,
    name: 'Window',
    kind: 'window',
    outsideMapId: passage.ends[0].mapId,
    feature: { mapId: passage.building.ownerMapId, volumeIds: [passage.building.apertureId] },
    ends: [
      { mapId: passage.ends[0].mapId, positionFeet: { ...passage.window.exterior } },
      { mapId: passage.ends[1].mapId, positionFeet: { ...passage.window.interior } },
    ],
    mappedWindow: {
      facade: { ...passage.window.facade },
      ...(passage.window.maxCreatureSize
        ? { maxCreatureSize: passage.window.maxCreatureSize }
        : {}),
    },
    pathFeet: [],
  };
}

export function mappedWindowView(world, passage, mapId) {
  const end = passage.ends.find((entry) => entry.mapId === mapId);
  if (!end || passage.version !== 6 || passage.kind !== 'window')
    throw new Error('The mapped window is not on this map');
  const exterior = mapId === passage.building.ownerMapId;
  const opening = world
    .getMapGeometry(passage.building.ownerMapId)
    .getVolume(passage.building.apertureId);
  if (!opening) throw new Error('The mapped window no longer has its physical opening');
  const sourceAxis = ['north', 'south'].includes(passage.ends[0].side) ? 'x' : 'z';
  const normal = sourceAxis === 'x' ? 'z' : 'x';
  const localAxis = ['north', 'south'].includes(end.side) ? 'x' : 'z';
  const anchor = exterior ? passage.window.exterior : passage.window.interior;
  const sourceSide = passage.ends[0].side;
  const outsideFace = ['south', 'east'].includes(sourceSide)
    ? opening.bounds.min[normal]
    : opening.bounds.max[normal];
  const view = {
    exterior,
    sillFeet: exterior ? opening.bounds.min.y : passage.window.sillFeet,
    heightFeet: passage.window.heightFeet,
    widthFeet: opening.bounds.max[sourceAxis] - opening.bounds.min[sourceAxis],
    centerFeet: exterior
      ? (opening.bounds.min[sourceAxis] + opening.bounds.max[sourceAxis]) / 2
      : anchor[localAxis],
    faceFeet: exterior ? outsideFace : end.wallFeet,
    centerNormalFeet: exterior
      ? (opening.bounds.min[normal] + opening.bounds.max[normal]) / 2
      : end.wallFeet,
    approachFeet: { x: anchor.x, z: anchor.z },
    ...(!exterior
      ? {
          insideFaceFeet: end.wallFeet + (['north', 'west'].includes(end.side) ? 0.5 : -0.5),
        }
      : {}),
    ...(passage.window.maxCreatureSize ? { maxCreatureSize: passage.window.maxCreatureSize } : {}),
  };
  if (exterior) return view;
  if (passage.building.castleRoom) {
    const niche = world.getMapGeometry(mapId).getVolume(passage.building.nicheId);
    if (!niche) throw new Error('The mapped castle window lost its room-side opening');
    return { ...view, frameBoundsFeet: niche.bounds };
  }
  const map = world.getMap(mapId);
  const angle = { north: 0, east: -Math.PI / 2, south: Math.PI, west: Math.PI / 2 }[end.side];
  const pane = map.terrain.placeables.find(
    (placement) =>
      placement.modelKey === HEARTHFOLD_CHAPEL_KIT.interiorWindow &&
      (localAxis === 'x' ? placement.gridX : placement.gridY) === end.offsetFeet / 5 &&
      near(Math.sin(placement.angleRadians - angle), 0) &&
      Math.cos(placement.angleRadians - angle) > 0
  );
  if (!pane) return windowFrameView(map, end, view);
  const scale = (pane.persistedScale?.x * 5) / map.grid.tileWorldSize;
  const base =
    (((pane.heightOffset ?? 0) +
      map.terrain.heights[pane.gridY][pane.gridX] * map.terrain.worldElevationUnit) *
      5) /
    map.grid.tileWorldSize;
  if (!Number.isFinite(scale) || scale <= 0 || !Number.isFinite(base))
    throw new Error('A chapel window requires its measured scale and elevation');
  return windowFrameView(map, end, {
    ...view,
    openingOutlineFeet: [
      [view.centerFeet - 0.325 * scale, view.sillFeet],
      ...HEARTHFOLD_CHAPEL_WINDOW_ARCH.map(([x, y]) => [
        view.centerFeet + x * scale,
        base + y * scale,
      ]),
      [view.centerFeet + 0.325 * scale, view.sillFeet],
    ],
  });
}

export function validateLogicalPassages(passages, maps, connections = []) {
  if (passages === undefined) return;
  const invalid = () => {
    throw new Error('The saved campaign has invalid logical map passages');
  };
  if (!Array.isArray(passages) || passages.length > 2000) invalid();
  const byId = new Map(maps.map((map) => [map.id, map]));
  const ids = new Set((connections || []).map((connection) => connection.id));
  const wholeSides = new Set();
  const usedSlots = new Map();
  const usedSides = new Set();
  const addSlot = (side, offset, range = null) => {
    if (!usedSlots.has(side)) usedSlots.set(side, new Map());
    const offsets = usedSlots.get(side);
    if (!offsets.has(offset)) offsets.set(offset, []);
    offsets.get(offset).push(range);
  };
  for (const connection of connections || []) {
    if (!connection.cavern) continue;
    for (const end of connection.ends) {
      const side =
        connection.cavern.parentMapId === end.mapId
          ? connection.cavern.side
          : oppositeCavernSide(connection.cavern.side);
      const axis = ['north', 'south'].includes(side) ? 'x' : 'z';
      const key = `${end.mapId}:${side}`;
      usedSides.add(key);
      addSlot(key, Math.floor(end.positionFeet[axis] / 5) * 5);
    }
  }
  for (const passage of passages) {
    const vertical = passage?.version === 3;
    const castleStair =
      vertical && passage?.kind === 'trap-door' && passage.castleStair !== undefined;
    const portal = passage?.version === 4;
    const buildingDoor = passage?.version === 5;
    const buildingWindow = passage?.version === 6;
    const positioned = passage?.version === 2 || buildingDoor || buildingWindow;
    const door = ['door', 'trap-door'].includes(passage?.kind);
    if (
      !only(
        passage,
        portal
          ? ['version', 'id', 'kind', 'ends', 'bidirectional']
          : buildingWindow
            ? ['version', 'id', 'kind', 'ends', 'building', 'window']
            : door
              ? [
                  'version',
                  'id',
                  'kind',
                  'ends',
                  'open',
                  'locked',
                  ...(buildingDoor ? ['building'] : []),
                  ...(castleStair ? ['castleStair'] : []),
                  ...(passage.version === 2 ? ['doorProfile'] : []),
                ]
              : ['version', 'id', 'kind', 'ends', ...(buildingDoor ? ['building'] : [])]
      ) ||
      ![1, 2, 3, 4, 5, 6].includes(passage.version) ||
      !identifier(passage.id) ||
      ids.has(passage.id) ||
      !(portal
        ? passage.kind === 'portal' && typeof passage.bidirectional === 'boolean'
        : vertical
          ? INTERIOR_VERTICAL_CONNECTION_KINDS.includes(passage.kind)
          : buildingWindow
            ? passage.kind === 'window'
            : ['chamber', 'outside', 'door'].includes(passage.kind)) ||
      (portal &&
        [0, 1].some((index) => {
          const alias = portalPassageId(passage.id, index);
          return !identifier(alias) || ids.has(alias);
        })) ||
      (door &&
        ((passage.kind === 'door' ? !positioned : passage.version !== 3) ||
          typeof passage.open !== 'boolean' ||
          typeof passage.locked !== 'boolean' ||
          (passage.open && passage.locked))) ||
      !Array.isArray(passage.ends) ||
      passage.ends.length !== 2 ||
      passage.ends.some((end) => {
        if (!byId.has(end?.mapId)) return true;
        const map = byId.get(end.mapId);
        if (vertical || portal)
          return (
            !only(end, [
              'mapId',
              'xFeet',
              'zFeet',
              ...(castleStair ? ['landingFeet'] : vertical ? ['heightFeet'] : []),
            ]) ||
            !(vertical && end.heightFeet !== undefined
              ? Number.isFinite(end.xFeet)
              : Number.isSafeInteger(end.xFeet)) ||
            !(vertical && end.heightFeet !== undefined
              ? Number.isFinite(end.zFeet)
              : Number.isSafeInteger(end.zFeet)) ||
            (end.heightFeet !== undefined &&
              (!vertical ||
                !Number.isFinite(end.heightFeet) ||
                Math.abs(end.heightFeet) > 1000000)) ||
            end.xFeet < 0 ||
            end.zFeet < 0 ||
            ((end.heightFeet === undefined || !vertical) &&
              (end.xFeet % 5 !== 0 || end.zFeet % 5 !== 0)) ||
            end.xFeet >= map.grid.cols * 5 ||
            end.zFeet >= map.grid.rows * 5
          );
        return (
          !only(
            end,
            passage.version === 1
              ? ['mapId', 'side']
              : [
                  'mapId',
                  'side',
                  'offsetFeet',
                  'wallFeet',
                  ...(buildingDoor || buildingWindow || end.apertureId !== undefined
                    ? ['heightFeet']
                    : []),
                  ...(passage.version === 2 && passage.kind === 'door' ? ['apertureId'] : []),
                ]
          ) ||
          !CAVERN_SIDES.includes(end.side) ||
          ((buildingDoor || buildingWindow || end.apertureId !== undefined) &&
            (!Number.isFinite(end.heightFeet) || Math.abs(end.heightFeet) > 1000000)) ||
          !validInteriorWallCoordinate(
            { widthFeet: map.grid.cols * 5, depthFeet: map.grid.rows * 5 },
            end
          ) ||
          (positioned &&
            (!Number.isSafeInteger(end.offsetFeet) ||
              end.offsetFeet < 0 ||
              end.offsetFeet % 5 !== 0 ||
              end.offsetFeet >=
                5 * (['north', 'south'].includes(end.side) ? map.grid.cols : map.grid.rows)))
        );
      }) ||
      (portal
        ? passage.ends[0].mapId === passage.ends[1].mapId &&
          passage.ends[0].xFeet === passage.ends[1].xFeet &&
          passage.ends[0].zFeet === passage.ends[1].zFeet
        : passage.ends[0].mapId === passage.ends[1].mapId ||
          mapLocationId(byId.get(passage.ends[0].mapId)) ===
            mapLocationId(byId.get(passage.ends[1].mapId))) ||
      (passage.version === 2 &&
        oppositeCavernSide(passage.ends[0].side) !== passage.ends[1].side) ||
      (passage.doorProfile !== undefined &&
        (passage.doorProfile !== HEARTHFOLD_HALL_DOOR_PROFILE ||
          passage.version !== 2 ||
          passage.kind !== 'door' ||
          !(
            /:(alder|bailey):hall$/.test(passage.ends[1].mapId) ||
            validMinsterEntrance(passage.ends[0], passage.ends[1], true) ||
            validSpireEntrance(passage.ends[0], passage.ends[1], true)
          ) ||
          !passage.ends.every(({ apertureId }) => apertureId))) ||
      (castleStair && !validCastleStair(passage, byId)) ||
      (vertical &&
        byId.get(passage.ends[0].mapId).originFeet.y ===
          byId.get(passage.ends[1].mapId).originFeet.y)
    )
      invalid();
    if (passage.ends.some(({ apertureId }) => apertureId !== undefined)) {
      const [outside, room] = passage.ends;
      const landing = isBaileyStairRoom(outside.mapId) && byId.get(outside.mapId).castleRoom;
      const bailey = outside.mapId.endsWith(':bailey-exterior') || landing;
      const spire = outside.mapId.endsWith(':spire-exterior') || room.mapId.includes(':spire:');
      const minster =
        outside.mapId.endsWith(':minster-exterior') || room.mapId.includes(':minster:');
      const grand = passage.doorProfile === HEARTHFOLD_HALL_DOOR_PROFILE;
      if (
        (!isCastleExterior(outside.mapId) && !landing) ||
        !byId.get(room.mapId).castleRoom ||
        (bailey && !room.mapId.includes(':bailey:')) ||
        (landing && passage.doorProfile !== undefined) ||
        (minster
          ? !validMinsterEntrance(outside, room, grand)
          : spire
            ? !validSpireEntrance(outside, room, grand)
            : !(
                (outside.side === 'south' && room.side === 'north') ||
                (outside.side === 'west' && room.side === 'east') ||
                (bailey && outside.side === 'east' && room.side === 'west') ||
                (landing && outside.side === 'north' && room.side === 'south')
              )) ||
        !identifier(outside.apertureId) ||
        !outside.apertureId.startsWith(
          landing ? `${outside.mapId}:threshold:` : castleSolidPrefix(outside.mapId)
        ) ||
        room.apertureId !== passage.id
      )
        invalid();
      for (const end of passage.ends) {
        const map = byId.get(end.mapId);
        const aperture = map.terrain.geometry?.volumes.find(({ id }) => id === end.apertureId);
        if (
          !identifier(end.apertureId) ||
          aperture?.operation !== 'subtract' ||
          (aperture.shape &&
            aperture.shape.kind !== 'polyhedron' &&
            !(minster && room.mapId.endsWith(':minster:hub') && aperture.shape.kind === 'prism'))
        )
          invalid();
        const { approachFeet, pointFeet, widthFeet, heightFeet } = alderMappedDoorView(
          map,
          end,
          false
        );
        const normal = ['north', 'south'].includes(end.side) ? 'z' : 'x';
        const along = normal === 'z' ? 'x' : 'z';
        if (
          !Number.isFinite(pointFeet[normal]) ||
          end.wallFeet < aperture.bounds.min[normal] ||
          end.wallFeet > aperture.bounds.max[normal] ||
          (minster && !near(end.wallFeet, pointFeet[normal])) ||
          pointFeet[along] < end.offsetFeet - 1e-5 ||
          pointFeet[along] > end.offsetFeet + 5 + 1e-5 ||
          widthFeet < 2.5 ||
          widthFeet > 20 ||
          heightFeet < 5 ||
          heightFeet > 20 ||
          approachFeet.x < 0 ||
          approachFeet.x >= map.grid.cols * 5 ||
          approachFeet.z < 0 ||
          approachFeet.z >= map.grid.rows * 5
        )
          invalid();
      }
    }
    let doorwayHeight = 0;
    if (buildingDoor) {
      const owner = byId.get(passage.building?.ownerMapId);
      const spec = owner?.terrain.geometry?.structures?.find(
        (entry) => entry.id === passage.building?.structureId
      );
      if (
        !['door', 'outside'].includes(passage.kind) ||
        !only(passage.building, ['ownerMapId', 'structureId', 'entryId']) ||
        !identifier(passage.building.ownerMapId) ||
        !identifier(passage.building.structureId) ||
        (passage.building.entryId !== undefined && !identifier(passage.building.entryId)) ||
        spec?.building?.interiorMode !== 'separate' ||
        passage.ends[0].mapId !== owner.id
      )
        invalid();
      const entry = buildingExteriorDoor(spec, passage.building.entryId);
      doorwayHeight = entry.heightFeet;
      const point = buildingLocalToFeet(spec, buildingExteriorDoorLocalPoint(spec, entry.id));
      const quarter = ((Math.round(spec.angleRadians / (Math.PI / 2)) % 4) + 4) % 4;
      const sides = ['north', 'east', 'south', 'west'];
      const side = sides[(sides.indexOf(entry.side) + 2 + quarter) % 4];
      const horizontal = ['north', 'south'].includes(side);
      const normal = horizontal ? point.z : point.x;
      const along = horizontal ? point.x : point.z;
      const source = passage.ends[0];
      const porch = owner.terrain.geometry.volumes.find(
        (volume) =>
          volume.id === (entry.id === 'main' ? `${spec.id}-porch` : `${spec.id}-porch:${entry.id}`)
      );
      const levelEntrance = spec.building.entranceStyle === 'level' && entry.floor === 0;
      const profile = getHearthfoldVillageSupport(spec);
      const authored = !!profile?.sourceDoorPositions;
      const wallWalkEntrance = profile?.wallWalkEntrances?.includes(entry.id);
      const outside = buildingLocalToFeet(
        spec,
        buildingExteriorDoorLocalPoint(spec, entry.id, 2.5)
      );
      const height = owner.terrain.heights[Math.floor(outside.z / 5)]?.[Math.floor(outside.x / 5)];
      const ground = (height * owner.terrain.worldElevationUnit * 5) / owner.grid.tileWorldSize;
      if (
        source.side !== side ||
        !Number.isFinite(source.wallFeet) ||
        (levelEntrance
          ? porch || !Number.isFinite(ground) || Math.abs(ground - spec.baseFeet) > 1e-5
          : !wallWalkEntrance && !porch) ||
        Math.abs(source.wallFeet - normal) > 1e-5 ||
        (authored
          ? source.offsetFeet !== Math.floor(along / 5) * 5
          : Math.abs(source.offsetFeet + 2.5 - along) > entry.widthFeet / 2 - 0.5 + 1e-5) ||
        Math.abs(source.heightFeet - point.y) > 1e-5
      )
        invalid();
    }
    if (buildingWindow) {
      const owner = byId.get(passage.building?.ownerMapId);
      const castleRoom = passage.building?.castleRoom === true;
      const inside = byId.get(passage.ends[1].mapId);
      const spec = owner?.terrain.geometry?.structures?.find(
        (entry) => entry.id === passage.building?.structureId
      );
      const aperture = owner?.terrain.geometry?.volumes?.find(
        (volume) => volume.id === passage.building?.apertureId
      );
      const niche = (castleRoom ? inside : owner)?.terrain.geometry?.volumes?.find(
        (volume) => volume.id === passage.building?.nicheId
      );
      const validPoint = (value, map) =>
        only(value, ['x', 'y', 'z']) &&
        ['x', 'y', 'z'].every((axis) => Number.isFinite(value[axis])) &&
        value.x >= 0 &&
        value.z >= 0 &&
        value.x < map.grid.cols * 5 &&
        value.z < map.grid.rows * 5;
      if (
        !only(passage.building, [
          'ownerMapId',
          'structureId',
          'floor',
          'apertureId',
          'nicheId',
          'castleRoom',
        ]) ||
        !identifier(passage.building.ownerMapId) ||
        !identifier(passage.building.structureId) ||
        !identifier(passage.building.apertureId) ||
        !identifier(passage.building.nicheId) ||
        (!castleRoom &&
          (spec?.building?.interiorMode !== 'separate' ||
            !buildingLevels(spec).some((level) => level.id === passage.building.floor))) ||
        passage.ends[0].mapId !== owner.id ||
        aperture?.operation !== 'subtract' ||
        niche?.operation !== 'subtract' ||
        !only(passage.window, [
          'exterior',
          'interior',
          'facade',
          'quarterTurns',
          'sillFeet',
          'heightFeet',
          'maxCreatureSize',
        ]) ||
        !validPoint(passage.window.exterior, owner) ||
        !validPoint(passage.window.interior, inside) ||
        !validPoint(passage.window.facade, owner) ||
        !Number.isInteger(passage.window.quarterTurns) ||
        passage.window.quarterTurns < 0 ||
        passage.window.quarterTurns > 3 ||
        !Number.isFinite(passage.window.sillFeet) ||
        !Number.isFinite(passage.window.heightFeet) ||
        (passage.window.maxCreatureSize !== undefined &&
          !TARGET_CREATURE_SIZES.includes(passage.window.maxCreatureSize)) ||
        passage.window.sillFeet < 0 ||
        passage.window.heightFeet <= 0
      )
        invalid();
      if (castleRoom) {
        const { structureId, apertureId, floor } = passage.building;
        const { sillFeet, heightFeet, facade, quarterTurns, maxCreatureSize } = passage.window;
        if (
          !inside.castleRoom ||
          floor !== 0 ||
          quarterTurns !== 0 ||
          !['medium', 'small'].includes(maxCreatureSize) ||
          !structureId.startsWith(castleSolidPrefix(owner.id)) ||
          apertureId !== `${structureId}:opening:0` ||
          !owner.terrain.geometry.volumes.some(
            ({ id, operation }) => id === structureId && operation === 'add'
          ) ||
          !niche.id.startsWith(`${inside.id}:`) ||
          !niche.id.endsWith(':casement-opening') ||
          !near(sillFeet, niche.bounds.min.y) ||
          sillFeet + heightFeet > niche.bounds.max.y + 1e-5 ||
          !near(facade.y + sillFeet, aperture.bounds.min.y) ||
          !near(facade.y + sillFeet + heightFeet, aperture.bounds.max.y)
        )
          invalid();
      } else if (
        passage.window.sillFeet + passage.window.heightFeet >
          (getHearthfoldVillageSupport(spec)?.interiorWallHeightFeet?.[passage.building.floor] ??
            buildingLevelHeight(spec, passage.building.floor)) ||
        Math.abs(
          passage.window.facade.y -
            spec.baseFeet -
            buildingLevelElevation(spec, passage.building.floor)
        ) > 1e-5 ||
        !validMappedWindowGeometry(passage, owner, inside, spec, aperture, niche)
      )
        invalid();
    }
    ids.add(passage.id);
    if (portal) for (const index of [0, 1]) ids.add(portalPassageId(passage.id, index));
    if (vertical || portal) continue;
    for (const end of passage.ends) {
      const key = `${end.mapId}:${end.side}`;
      if (wholeSides.has(key)) invalid();
      if (passage.version === 1) {
        if (usedSides.has(key)) invalid();
        wholeSides.add(key);
      } else {
        const map = byId.get(end.mapId);
        const slot =
          key +
          interiorWallSlotSuffix(
            { widthFeet: map.grid.cols * 5, depthFeet: map.grid.rows * 5 },
            end
          ) +
          (buildingWindow && end.mapId === passage.building.ownerMapId
            ? `:window:${passage.building.floor}`
            : '');
        const bottom = buildingWindow
          ? (end.mapId === passage.building.ownerMapId ? passage.window.facade.y : end.heightFeet) +
            passage.window.sillFeet
          : buildingDoor
            ? end.heightFeet
            : null;
        // A high casement can share the Hall Gate's axis, but not its vertical span.
        const opening =
          end.apertureId &&
          map.terrain.geometry.volumes.find(({ id }) => id === end.apertureId).bounds;
        const range = buildingWindow
          ? { min: bottom, max: bottom + passage.window.heightFeet }
          : buildingDoor
            ? { min: bottom, max: bottom + doorwayHeight }
            : opening
              ? { min: opening.min.y, max: opening.max.y }
              : null;
        if (
          usedSlots
            .get(slot)
            ?.get(end.offsetFeet)
            ?.some(
              (other) =>
                !range || !other || (range.min < other.max - 1e-5 && range.max > other.min + 1e-5)
            )
        )
          invalid();
        usedSides.add(key);
        addSlot(slot, end.offsetFeet, range);
      }
    }
  }
}

export function connectedCavernMapIds(scene, mapId) {
  if (!scene.maps?.some((map) => map.id === mapId))
    throw new Error('The cavern map is no longer available');
  const pairs = [
    ...(scene.connections || []).filter((connection) => connection.cavern),
    ...(scene.logicalPassages || []).filter((passage) =>
      ['chamber', 'door', ...INTERIOR_VERTICAL_CONNECTION_KINDS].includes(passage.kind)
    ),
  ].map((connection) => connection.ends.map((end) => end.mapId));
  const visited = new Set([mapId]);
  const pending = [mapId];
  for (let index = 0; index < pending.length; index++)
    for (const [a, b] of pairs) {
      const other = a === pending[index] ? b : b === pending[index] ? a : null;
      if (other && !visited.has(other)) {
        visited.add(other);
        pending.push(other);
      }
    }
  return pending;
}

export function occupiedCavernSides(scene, mapId) {
  const sides = new Set();
  for (const connection of scene.connections || []) {
    if (!connection.cavern || !connection.ends.some((end) => end.mapId === mapId)) continue;
    sides.add(
      connection.cavern.parentMapId === mapId
        ? connection.cavern.side
        : oppositeCavernSide(connection.cavern.side)
    );
  }
  for (const passage of scene.logicalPassages || []) {
    const end = passage.ends.find((entry) => entry.mapId === mapId);
    if (end?.side) sides.add(end.side);
  }
  return sides;
}

export function cavernNetworkDefaults(scene, mapId) {
  const outside = (scene.logicalPassages || []).filter(
    (passage) => passage.kind === 'outside' && passage.ends[0].mapId === mapId
  );
  const destinations = new Set(
    outside.map((passage) => passage.ends.find((end) => end.mapId !== mapId).mapId)
  );
  return {
    totalChambers: connectedCavernMapIds(scene, mapId).length,
    outsideSides: outside.map((passage) => passage.ends.find((end) => end.mapId === mapId).side),
    outsideMode: outside.length > 1 && destinations.size === 1 ? 'shared' : 'separate',
  };
}

export function addLogicalCavernArea(
  input,
  { mapId, side, kind = 'chamber', outsideMapId = null, name = '' } = {}
) {
  if (
    input?.version !== 3 ||
    !Array.isArray(input.maps) ||
    !CAVERN_SIDES.includes(side) ||
    !['chamber', 'outside'].includes(kind) ||
    (outsideMapId !== null && (kind !== 'outside' || !identifier(outsideMapId))) ||
    typeof name !== 'string' ||
    name.trim().length > 100
  )
    throw new Error('Choose a valid cavern entrance and destination');
  const scene = copy(input);
  const source = scene.maps.find((map) => map.id === mapId);
  if (!source?.terrain.cavern || source.building || !source.terrain.cavern.exits.includes(side))
    throw new Error('Choose an existing main entrance on a natural cavern map');
  if (source.terrain.cavern.version >= 8)
    throw new Error('Edit this planned cavern using its interior layout');
  if (occupiedCavernSides(scene, mapId).has(side))
    throw new Error('This cavern entrance is already connected');
  if (
    outsideMapId !== null &&
    !(scene.logicalPassages || []).some(
      (passage) => passage.kind === 'outside' && passage.ends[1].mapId === outsideMapId
    )
  )
    throw new Error('Choose an existing outside destination');
  if (outsideMapId === null && (scene.maps.length >= 128 || (scene.locations?.length ?? 1) >= 128))
    throw new Error('The campaign has reached its map limit');
  ensureCampaignLocations(scene);
  const label =
    name.trim() ||
    (kind === 'chamber'
      ? `Cavern chamber ${connectedCavernMapIds(scene, mapId).length + 1}`
      : 'Outside area');
  const target = outsideMapId ?? addBlankLocationMap(scene, source, label);
  if (mapLocationId(source) === mapLocationId(scene.maps.find((map) => map.id === target)))
    throw new Error('A logical passage requires a separate destination location');
  const occupied = occupiedCavernSides(scene, target);
  const targetSide = [oppositeCavernSide(side), ...CAVERN_SIDES].find(
    (candidate) => !occupied.has(candidate)
  );
  if (!targetSide) throw new Error('The outside map has no available entrance');
  scene.logicalPassages ||= [];
  scene.logicalPassages.push({
    version: 1,
    id: `passage:${crypto.randomUUID()}`,
    kind,
    ends: [
      { mapId, side },
      { mapId: target, side: targetSide },
    ],
  });
  return scene;
}

export function createLogicalCavernNetwork(
  input,
  { mapId, totalChambers, outsideSides = null, outsideMode = 'separate' } = {}
) {
  if (
    input?.version !== 3 ||
    !Array.isArray(input.maps) ||
    !Number.isInteger(totalChambers) ||
    totalChambers < 1 ||
    totalChambers > 128 ||
    !['shared', 'separate'].includes(outsideMode) ||
    (outsideSides !== null &&
      (!Array.isArray(outsideSides) ||
        new Set(outsideSides).size !== outsideSides.length ||
        outsideSides.some((side) => !CAVERN_SIDES.includes(side))))
  )
    throw new Error('Choose a valid chamber count and outside entrances');
  const scene = copy(input);
  const root = scene.maps.find((map) => map.id === mapId);
  if (!root?.terrain.cavern || root.building)
    throw new Error('Generate a natural cavern before creating its chamber network');
  if (root.terrain.cavern.version >= 8)
    throw new Error('Edit this planned cavern using its interior layout');
  const connected = connectedCavernMapIds(scene, mapId);
  if (totalChambers < connected.length)
    throw new Error(
      `This network already has ${connected.length} linked areas; preserve them or choose a larger chamber count`
    );
  const existingOutside = (scene.logicalPassages || []).filter(
    (passage) => passage.kind === 'outside' && passage.ends[0].mapId === mapId
  );
  const oldSides = existingOutside.map(
    (passage) => passage.ends.find((end) => end.mapId === mapId).side
  );
  const selectedOutside = outsideSides ?? oldSides;
  if (oldSides.some((side) => !selectedOutside.includes(side)))
    throw new Error('Existing outside entrances must be preserved before changing their selection');
  if (selectedOutside.some((side) => !root.terrain.cavern.exits.includes(side)))
    throw new Error('Choose outside entrances that exist on the generated cavern');
  const oldTargets = new Set(
    existingOutside.map((passage) => passage.ends.find((end) => end.mapId !== mapId).mapId)
  );
  if (
    (outsideMode === 'shared' && oldTargets.size > 1) ||
    (outsideMode === 'separate' && oldTargets.size < existingOutside.length)
  )
    throw new Error(
      'Existing outside destinations must be preserved before changing their grouping'
    );
  const newOutsideSides = selectedOutside.filter((side) => !oldSides.includes(side));
  const occupied = occupiedCavernSides(scene, mapId);
  if (newOutsideSides.some((side) => occupied.has(side)))
    throw new Error('An outside entrance is already connected to another area');
  const outsideMaps =
    outsideMode === 'shared'
      ? newOutsideSides.length && !oldTargets.size
        ? 1
        : 0
      : newOutsideSides.length;
  const newMaps = totalChambers - connected.length + outsideMaps;
  if (scene.maps.length + newMaps > 128 || (scene.locations?.length ?? 1) + newMaps > 128)
    throw new Error('The requested chambers and outside areas exceed the campaign map limit');
  if (!newMaps && !newOutsideSides.length) return scene;
  ensureCampaignLocations(scene);
  scene.logicalPassages ||= [];
  let sharedOutside = outsideMode === 'shared' ? [...oldTargets][0] : null;
  for (const side of newOutsideSides) {
    const target =
      outsideMode === 'shared'
        ? (sharedOutside ||= addBlankLocationMap(scene, root, 'Outside area'))
        : addBlankLocationMap(scene, root, 'Outside area');
    const targetSide = CAVERN_SIDES.find(
      (candidate) => !occupiedCavernSides(scene, target).has(candidate)
    );
    if (!targetSide) throw new Error('The shared outside map has no available entrance');
    scene.logicalPassages.push({
      version: 1,
      id: `passage:${crypto.randomUUID()}`,
      kind: 'outside',
      ends: [
        { mapId, side },
        { mapId: target, side: targetSide },
      ],
    });
  }
  while (connected.length < totalChambers) {
    let source = null;
    let side = null;
    for (const id of connected) {
      const map = scene.maps.find((entry) => entry.id === id);
      const candidates = map.terrain.cavern?.exits ?? CAVERN_SIDES;
      const occupiedSides = occupiedCavernSides(scene, id);
      const available = candidates.find((candidate) => !occupiedSides.has(candidate));
      if (!available) continue;
      source = id;
      side = available;
      break;
    }
    if (!source)
      throw new Error(
        'No unused cavern entrance remains; add an entrance before creating chambers'
      );
    const target = addBlankLocationMap(scene, root, `Cavern chamber ${connected.length + 1}`);
    scene.logicalPassages.push({
      version: 1,
      id: `passage:${crypto.randomUUID()}`,
      kind: 'chamber',
      ends: [
        { mapId: source, side },
        { mapId: target, side: oppositeCavernSide(side) },
      ],
    });
    connected.push(target);
  }
  return scene;
}
