import { MAX_STEP_HEIGHT_FEET } from '../config/TokenMovementConfig.js';
import {
  creatureOccupancyRadius,
  facingAngleFromDirection,
} from '../entities/creatures/TokenMovement.js';
import {
  boundsIntersectSolid,
  cellIntersectsSolid,
  sweptBodyCell,
  clipCell,
  createConvexCell,
} from '../terrain/ConvexGeometry.js';
import { volumeCell } from '../terrain/TerrainVolumeShape.js';
import { movementCellBlocker } from '../terrain/PlaceableCollision.js';
import { CAVERN_SIDES } from '../terrain/generation/CavernInteriors.js';
import {
  ConnectionUnavailableError,
  logicalDoorwayAlignment,
  logicalPassageInwardDirection,
} from './CampaignConnectionGeometry.js';
import { localWorldToCampaign } from './CampaignCoordinates.js';
import { localMapSupport } from './PhysicalMapQueries.js';
import { planMappedWindow } from './CampaignMappedWindow.js';
import { alderMappedDoorView } from './HearthfoldAlderFittings.js';
import { minsterEntrance } from '../config/assets/HearthfoldCastleMaps.js';
import { buildingExteriorDoorLocalPoint, buildingLocalToFeet } from '../terrain/BuildingModel.js';
import { getHearthfoldVillageSupport } from '../config/assets/HearthfoldVillageAssets.js';
import {
  interiorStairTravelCost,
  stairPointToUpper,
  stairPointToLower,
  stairBoundsToUpper,
} from './InteriorStairGeometry.js';
import { createPhysicalMovementPlan } from '../entities/creatures/physicalMovementPath.js';
import { clearFloorSegment } from '../terrain/SurfaceNavigation.js';
import {
  movementOccupants,
  navigationGeometry,
} from '../entities/creatures/movement/surfaceGeometry.js';
import {
  interiorWallCell,
  interiorWallGridLocation,
  validInteriorWallCoordinate,
} from './InteriorAreaShape.js';

const EPS = 1e-6;
const point = (value) => value && ['x', 'y', 'z'].every((axis) => Number.isFinite(value[axis]));
const distance = (a, b) => Math.max(...['x', 'y', 'z'].map((axis) => Math.abs(a[axis] - b[axis])));
const unavailable = (message) => {
  throw new ConnectionUnavailableError(message);
};

export function logicalVerticalDistanceFeet(first, second) {
  if (!Number.isFinite(first) || !Number.isFinite(second))
    throw new Error('The floor connection elevation is invalid');
  const distanceFeet = Math.max(5, Math.ceil(Math.abs(second - first) / 5 - EPS) * 5);
  if (!Number.isSafeInteger(distanceFeet))
    throw new Error('The floor connection distance is invalid');
  return distanceFeet;
}

export function logicalVerticalDirection(first, second) {
  if (!Number.isFinite(first) || !Number.isFinite(second))
    throw new Error('The floor connection elevation is invalid');
  if (Math.abs(second - first) <= EPS) return undefined;
  return second > first ? 'up' : 'down';
}

export function logicalPassageEndpoint(
  map,
  sideOrEnd,
  getTerrainHeight = null,
  elevationUnit = map?.terrain?.worldElevationUnit
) {
  const { side, offsetFeet, wallFeet, xFeet, zFeet, heightFeet } =
    typeof sideOrEnd === 'string' ? { side: sideOrEnd } : sideOrEnd || {};
  if (!map?.grid) throw new Error('A connection requires a valid map');
  const { cols, rows, tileWorldSize } = map.grid;
  if (sideOrEnd?.landingFeet) return footEndpoint(sideOrEnd.landingFeet, tileWorldSize);
  if (sideOrEnd?.apertureId) {
    const { approachFeet } = alderMappedDoorView(map, sideOrEnd, false);
    return footEndpoint(approachFeet, tileWorldSize);
  }
  const vertical = side === undefined;
  const raised = vertical && heightFeet !== undefined;
  if (
    vertical &&
    (!(raised ? Number.isFinite(xFeet) : Number.isSafeInteger(xFeet)) ||
      !(raised ? Number.isFinite(zFeet) : Number.isSafeInteger(zFeet)) ||
      xFeet < 0 ||
      zFeet < 0 ||
      (!raised && (xFeet % 5 !== 0 || zFeet % 5 !== 0)) ||
      xFeet >= cols * 5 ||
      zFeet >= rows * 5)
  )
    throw new Error('The floor connection position is invalid');
  if (!vertical && !CAVERN_SIDES.includes(side))
    throw new Error('A cavern entrance requires a valid map and side');
  const length = ['north', 'south'].includes(side) ? cols : rows;
  if (
    offsetFeet !== undefined &&
    (!Number.isSafeInteger(offsetFeet) ||
      offsetFeet < 0 ||
      offsetFeet % 5 ||
      offsetFeet >= length * 5)
  )
    throw new Error('The cavern entrance position is invalid');
  const index = offsetFeet === undefined ? null : offsetFeet / 5;
  const wallArea = { widthFeet: cols * 5, depthFeet: rows * 5 };
  const wallEnd = { side, offsetFeet, wallFeet };
  if (
    wallFeet !== undefined &&
    (vertical || offsetFeet === undefined || !validInteriorWallCoordinate(wallArea, wallEnd))
  )
    throw new Error('The cavern entrance wall position is invalid');
  const wallCell = wallFeet === undefined ? null : interiorWallCell(wallArea, wallEnd);
  const [gridX, gridY] = vertical
    ? [Math.floor((xFeet + 2.5) / 5), Math.floor((zFeet + 2.5) / 5)]
    : {
        north: [index ?? Math.floor(cols / 2), wallCell?.z ?? 0],
        east: [wallCell?.x ?? cols - 1, index ?? Math.floor(rows / 2)],
        south: [index ?? Math.floor(cols / 2), wallCell?.z ?? rows - 1],
        west: [wallCell?.x ?? 0, index ?? Math.floor(rows / 2)],
      }[side];
  const height = getTerrainHeight
    ? getTerrainHeight(gridX, gridY)
    : map.terrain.heights[gridY][gridX];
  if (!Number.isFinite(height) || !Number.isFinite(elevationUnit) || elevationUnit < 0)
    throw new Error('The cavern entrance height is invalid');
  if (heightFeet !== undefined && !Number.isFinite(heightFeet))
    throw new Error('The passage entrance elevation is invalid');
  return {
    gridX,
    gridY,
    world: {
      x: vertical ? ((xFeet + 2.5) * tileWorldSize) / 5 : (gridX + 0.5) * tileWorldSize,
      y: heightFeet === undefined ? height * elevationUnit : (heightFeet * tileWorldSize) / 5,
      z: vertical ? ((zFeet + 2.5) * tileWorldSize) / 5 : (gridY + 0.5) * tileWorldSize,
    },
  };
}

function footEndpoint(point, tileWorldSize) {
  const unit = tileWorldSize / 5;
  return {
    gridX: Math.floor(point.x / 5),
    gridY: Math.floor(point.z / 5),
    world: { x: point.x * unit, y: point.y * unit, z: point.z * unit },
  };
}

export function logicalPassageElevationFeet(map, end, getTerrainHeight = null, elevationUnit) {
  const { world } = logicalPassageEndpoint(map, end, getTerrainHeight, elevationUnit);
  return localWorldToCampaign(map, world).y;
}

export function logicalPassageMapEndpoint(
  world,
  passage,
  map,
  end,
  getTerrainHeight = null,
  elevationUnit
) {
  if (passage.door?.approachFeet)
    return footEndpoint(passage.door.approachFeet, map.grid.tileWorldSize);
  const endpoint = logicalPassageEndpoint(map, end, getTerrainHeight, elevationUnit);
  if (passage.version !== 5 || map.id !== passage.building.ownerMapId) return endpoint;
  const spec = world
    .getMap(map.id)
    .terrain.geometry?.structures?.find(({ id }) => id === passage.building.structureId);
  if (!spec) throw new Error('The building doorway has no owning structure');
  if (!getHearthfoldVillageSupport(spec)?.sourceDoorPositions) return endpoint;
  const point = buildingLocalToFeet(
    spec,
    buildingExteriorDoorLocalPoint(spec, passage.building.entryId, 2.5)
  );
  return footEndpoint(point, map.grid.tileWorldSize);
}

export function logicalPassageWallPlane(map, end) {
  if (map.grid.exteriorWalls === true) return interiorWallGridLocation(map.grid, end).wallFeet;
  return (
    end.wallFeet ??
    (['north', 'west'].includes(end.side)
      ? 0
      : (['north', 'south'].includes(end.side) ? map.grid.rows : map.grid.cols) * 5)
  );
}

export function logicalStairLowerEntry(map, flight, floorWorld) {
  const entry = flight?.lowerPath?.[0];
  if (!map?.grid || !point(entry) || !Number.isFinite(floorWorld))
    throw new Error('A staircase requires a valid lower landing');
  const scale = map.grid.tileWorldSize / 5;
  return {
    gridX: Math.floor(entry.x / 5),
    gridY: Math.floor(entry.z / 5),
    world: { x: entry.x * scale, y: floorWorld, z: entry.z * scale },
  };
}

export function isLogicalStairSupport(flight, support) {
  return !!(
    flight &&
    support &&
    ((support.layerId === 'stairs' &&
      support.id.startsWith(
        `${flight.castleFlight ?? `${flight.lowerAreaId}:stairs:${flight.connectionId}`}:`
      )) ||
      (flight.stairProfile === 'hearthfold-straight' &&
        support.id === `${flight.connectionId}-stair-landing`))
  );
}

export function logicalStairTopEntry(map, localWorld, topFeet, floorWorld) {
  if (!point(localWorld) || !point(topFeet) || !Number.isFinite(floorWorld))
    throw new Error('A stairway top requires valid local positions');
  const unit = map.grid.tileWorldSize / 5;
  const world = { x: topFeet.x * unit, y: topFeet.y * unit, z: topFeet.z * unit };
  if (
    localWorld.y <= floorWorld + MAX_STEP_HEIGHT_FEET * unit ||
    distance(localWorld, world) > 5 * unit + EPS
  )
    return null;
  return {
    gridX: Math.floor(world.x / map.grid.tileWorldSize),
    gridY: Math.floor(world.z / map.grid.tileWorldSize),
    world,
  };
}

function occupantBounds(world, mapId, occupants) {
  return occupants
    .filter((actor) => world.sharesLocation(actor.mapId, mapId))
    .map((actor) => {
      const position = world.toCampaignPosition(actor.mapId, actor.world);
      const radius = creatureOccupancyRadius(actor.creatureSize ?? 'medium');
      return {
        min: { x: position.x - radius, y: position.y + EPS, z: position.z - radius },
        max: { x: position.x + radius, y: position.y + 5 - EPS, z: position.z + radius },
      };
    });
}

function bodyBetween(a, b) {
  return {
    min: {
      x: Math.min(a.x, b.x) - 0.5,
      y: Math.max(a.y, b.y) + EPS,
      z: Math.min(a.z, b.z) - 0.5,
    },
    max: {
      x: Math.max(a.x, b.x) + 0.5,
      y: Math.max(a.y, b.y) + 5 - EPS,
      z: Math.max(a.z, b.z) + 0.5,
    },
  };
}

function validatePhysicalStairRoute(
  world,
  flight,
  mapId,
  options,
  occupants,
  fromTop = false,
  approved = null
) {
  const lowerMap = world.getMapSnapshot(flight.lowerMapId);
  const upperMap = world.getMapSnapshot(flight.upperMapId);
  const geometry =
    mapId === flight.lowerMapId && options.geometry
      ? options.geometry
      : world.getMapGeometry(flight.lowerMapId);
  const floorLevel =
    mapId === flight.lowerMapId && options.getTerrainHeight
      ? options.getTerrainHeight(flight.lower.xFeet / 5, flight.lower.zFeet / 5)
      : lowerMap.terrain.heights[flight.lower.zFeet / 5][flight.lower.xFeet / 5];
  const elevationUnit =
    mapId === flight.lowerMapId && options.elevationUnit !== undefined
      ? options.elevationUnit
      : lowerMap.terrain.worldElevationUnit;
  const floor = (floorLevel * elevationUnit * 5) / lowerMap.grid.tileWorldSize;
  const upperLevel =
    flight.upper.heightFeet !== undefined
      ? (flight.upper.heightFeet * upperMap.grid.tileWorldSize) /
        (5 * upperMap.terrain.worldElevationUnit)
      : mapId === flight.upperMapId && options.getTerrainHeight
        ? options.getTerrainHeight(flight.upper.xFeet / 5, flight.upper.zFeet / 5)
        : upperMap.terrain.heights[flight.upper.zFeet / 5][flight.upper.xFeet / 5];
  const upperUnit =
    mapId === flight.upperMapId && options.elevationUnit !== undefined
      ? options.elevationUnit
      : upperMap.terrain.worldElevationUnit;
  const upperFloor =
    flight.upper.landingFeet?.y ?? (upperLevel * upperUnit * 5) / upperMap.grid.tileWorldSize;
  const upperGeometry =
    mapId === flight.upperMapId && options.geometry
      ? options.geometry
      : world.getMapGeometry(flight.upperMapId);
  const opening = upperGeometry.getVolume(
    flight.openingId ??
      flight.upperOpening?.id ??
      `${flight.upperAreaId}:stairs:opening:${flight.connectionId}`
  );
  if (
    !(opening && (opening.throughTerrain || flight.upper.heightFeet !== undefined)) ||
    opening.bounds.max.y < upperFloor - EPS ||
    ['x', 'z'].some(
      (axis) =>
        Math.abs(opening.bounds.min[axis] - flight.upperOpening.min[axis]) > EPS ||
        Math.abs(opening.bounds.max[axis] - flight.upperOpening.max[axis]) > EPS
    )
  )
    unavailable('The staircase no longer has its upper-floor opening');
  const rise = upperMap.originFeet.y + upperFloor - lowerMap.originFeet.y - floor;
  if (Math.abs(rise - flight.lowerPath.at(-1).y) > EPS)
    unavailable('The staircase floor heights changed; rebuild the connection');
  const lowerUnit = lowerMap.grid.tileWorldSize / 5;
  const upperScale = upperMap.grid.tileWorldSize / 5;
  const toWorld = (scale, bounds) => ({
    min: Object.fromEntries(
      Object.entries(bounds.min).map(([axis, value]) => [axis, value * scale])
    ),
    max: Object.fromEntries(
      Object.entries(bounds.max).map(([axis, value]) => [axis, value * scale])
    ),
  });
  const lowerOccupants = occupantBounds(world, flight.lowerMapId, occupants);
  const upperOccupants = occupantBounds(world, flight.upperMapId, occupants);
  if (
    options.sourcePlaceables !== undefined &&
    options.sourcePlaceables !== null &&
    !(options.sourcePlaceables instanceof Map)
  )
    throw new Error('Stairway clearance requires valid live scenery');
  const blockingCells = (map) => {
    const blocksCell = movementCellBlocker(map.terrain);
    return map.id === mapId && options.sourcePlaceables instanceof Map
      ? new Set(
          [...options.sourcePlaceables]
            .filter(([, entries]) => entries.some(blocksCell))
            .map(([key]) => key)
        )
      : new Set(
          map.terrain.placeables.filter(blocksCell).map((entry) => `${entry.gridX},${entry.gridY}`)
        );
  };
  const lowerBlocked = blockingCells(lowerMap);
  const upperBlocked = blockingCells(upperMap);
  const hasBlockedCell = (bounds, blocked) => {
    const lowX = Math.floor(bounds.min.x / 5);
    const highX = Math.floor((bounds.max.x - EPS) / 5);
    const lowZ = Math.floor(bounds.min.z / 5);
    const highZ = Math.floor((bounds.max.z - EPS) / 5);
    for (let z = lowZ; z <= highZ; z++)
      for (let x = lowX; x <= highX; x++) if (blocked.has(`${x},${z}`)) return true;
    return false;
  };
  const obstacles = world.getObstacles({
    mapId: flight.lowerMapId,
    excludeMapId: flight.lowerMapId,
  });
  const upperObstacles = world.getObstacles({
    mapId: flight.upperMapId,
    geometry: upperGeometry,
    ...(flight.stairProfile === 'hearthfold-compact-spiral'
      ? { excludeMapId: flight.lowerMapId }
      : {}),
    ...(mapId === flight.upperMapId && options.coverBounds !== undefined
      ? { coverBounds: options.coverBounds }
      : {}),
  });
  const cover =
    mapId === flight.lowerMapId && options.coverBounds !== null && options.coverBounds !== undefined
      ? options.coverBounds
      : lowerMap.terrain.coverBounds || [];
  for (const bounds of cover) obstacles.push(world.toCampaignBounds(flight.lowerMapId, bounds));
  const points =
    approved?.points ?? (fromTop ? [flight.lowerPath.at(-2)] : flight.lowerPath.slice(0, -1));
  for (let index = 0; index < points.length; index++) {
    const point = points[index];
    const previous = points[Math.max(0, index - 1)];
    const height = floor + point.y;
    const support = geometry.findSupport(point.x, point.z, {
      belowFeet: height + 1e-5,
      clearanceFeet: 5,
    });
    if (!support || Math.abs(support.heightFeet - height) > 1e-4)
      unavailable('The staircase no longer has a supported route');
    const standing = floor + Math.max(previous.y, point.y);
    const compact = flight.stairProfile === 'hearthfold-compact-spiral';
    const steppedClearance = compact
      ? geometry.getSweptGroundClearance(
          { ...previous, y: standing },
          { ...point, y: standing },
          0.5,
          standing,
          standing + 5,
          standing + MAX_STEP_HEIGHT_FEET
        )
      : null;
    const bodyFloor = steppedClearance?.bottom ?? standing;
    const body = {
      min: {
        x: Math.min(previous.x, point.x) - 0.5,
        y: bodyFloor + EPS,
        z: Math.min(previous.z, point.z) - 0.5,
      },
      max: {
        x: Math.max(previous.x, point.x) + 0.5,
        y: bodyFloor + 5 - EPS,
        z: Math.max(previous.z, point.z) + 0.5,
      },
    };
    const curved = geometry.isCurvedSupport(support.id);
    // Match walking clearance where the foot radius straddles a tread edge.
    const groundClearance = curved || (!!approved && Math.abs(previous.y - point.y) < EPS);
    const clear = compact
      ? steppedClearance !== null
      : groundClearance
        ? geometry.isGroundSpaceClear(body, standing + MAX_STEP_HEIGHT_FEET)
        : geometry.isSpaceClear(body);
    if (
      !clear &&
      !(
        !curved &&
        geometry.isSweptSpaceClear(
          { ...previous, y: standing },
          { ...point, y: standing },
          0.5,
          standing,
          standing + 5
        )
      )
    )
      unavailable('A wall or low ceiling blocks this staircase');
    const lowerBody = world.toCampaignBounds(flight.lowerMapId, toWorld(lowerUnit, body));
    if (
      obstacles.some((solid) => boundsIntersectSolid(lowerBody, solid, 1e-6)) ||
      lowerOccupants.some((bounds) => boundsIntersectSolid(lowerBody, bounds, 0))
    )
      unavailable('A creature or obstacle blocks this staircase');
    const upperFootprint = stairBoundsToUpper(flight, body);
    const upperLocalBody = {
      min: {
        x: upperFootprint.min.x,
        y: body.min.y + lowerMap.originFeet.y - upperMap.originFeet.y,
        z: upperFootprint.min.z,
      },
      max: {
        x: upperFootprint.max.x,
        y: body.max.y + lowerMap.originFeet.y - upperMap.originFeet.y,
        z: upperFootprint.max.z,
      },
    };
    const upperBody = world.toCampaignBounds(
      flight.upperMapId,
      toWorld(upperScale, upperLocalBody)
    );
    if (upperOccupants.some((bounds) => boundsIntersectSolid(upperBody, bounds, 0)))
      unavailable('A creature blocks this staircase');
    const openingBody = {
      min: {
        x: Math.max(upperLocalBody.min.x, opening.bounds.min.x + EPS),
        y: upperLocalBody.min.y,
        z: Math.max(upperLocalBody.min.z, opening.bounds.min.z + EPS),
      },
      max: {
        x: Math.min(upperLocalBody.max.x, opening.bounds.max.x - EPS),
        y: upperLocalBody.max.y,
        z: Math.min(upperLocalBody.max.z, opening.bounds.max.z - EPS),
      },
    };
    if (openingBody.min.x < openingBody.max.x && openingBody.min.z < openingBody.max.z) {
      const campaignBody = world.toCampaignBounds(
        flight.upperMapId,
        toWorld(upperScale, openingBody)
      );
      let shapedBody = null;
      if (opening.shape?.kind === 'prism') {
        const toUpper = (point) => ({
          ...stairPointToUpper(flight, point),
          y: upperLocalBody.min.y,
        });
        let clipped = sweptBodyCell(
          toUpper(previous),
          toUpper(point),
          0.5,
          upperLocalBody.min.y,
          upperLocalBody.max.y
        );
        const shaft = volumeCell({
          ...opening,
          bounds: {
            min: { ...opening.bounds.min, y: upperLocalBody.min.y },
            max: { ...opening.bounds.max, y: upperLocalBody.max.y },
          },
        });
        for (const plane of shaft.planes) {
          if (Math.abs(plane.normal.y) > EPS) continue;
          clipped = clipCell(clipped, plane);
          if (!clipped) break;
        }
        if (clipped)
          shapedBody = createConvexCell(
            clipped.faces.map((face) =>
              face.vertices.map((point) =>
                world.toCampaignPosition(flight.upperMapId, {
                  x: point.x * upperScale,
                  y: point.y * upperScale,
                  z: point.z * upperScale,
                })
              )
            )
          );
      }
      const obstructed = opening.shape
        ? shapedBody && upperObstacles.some((solid) => cellIntersectsSolid(shapedBody, solid))
        : upperObstacles.some((solid) => boundsIntersectSolid(campaignBody, solid, 1e-6));
      if (obstructed) unavailable('An obstacle blocks the upper staircase opening');
      if (openingBody.max.y > upperFloor + EPS && hasBlockedCell(openingBody, upperBlocked))
        unavailable('Scenery blocks the upper staircase opening');
    }
    if (hasBlockedCell(body, lowerBlocked)) unavailable('Scenery blocks this staircase');
  }
  if (approved && !approved.crossesLanding) return;
  const last = approved?.bridge?.from ?? flight.lowerPath.at(-2);
  const end = approved?.bridge?.to ?? flight.lowerPath.at(-1);
  const standing = floor + Math.max(last.y, end.y);
  const finalBody = {
    min: {
      x: Math.min(last.x, end.x) - 0.5,
      y: standing + EPS,
      z: Math.min(last.z, end.z) - 0.5,
    },
    max: {
      x: Math.max(last.x, end.x) + 0.5,
      y: standing + 5 - EPS,
      z: Math.max(last.z, end.z) + 0.5,
    },
  };
  const lowerFinal = world.toCampaignBounds(flight.lowerMapId, toWorld(lowerUnit, finalBody));
  const upperFinalFootprint = stairBoundsToUpper(flight, finalBody);
  const upperFinalLocal = {
    min: {
      x: upperFinalFootprint.min.x,
      y: finalBody.min.y + lowerMap.originFeet.y - upperMap.originFeet.y,
      z: upperFinalFootprint.min.z,
    },
    max: {
      x: upperFinalFootprint.max.x,
      y: finalBody.max.y + lowerMap.originFeet.y - upperMap.originFeet.y,
      z: upperFinalFootprint.max.z,
    },
  };
  const upperFinal = world.toCampaignBounds(
    flight.upperMapId,
    toWorld(upperScale, upperFinalLocal)
  );
  if (
    !geometry.isSpaceClear(finalBody) ||
    obstacles.some((solid) => boundsIntersectSolid(lowerFinal, solid, 1e-6)) ||
    upperObstacles.some((solid) => boundsIntersectSolid(upperFinal, solid, 1e-6)) ||
    lowerOccupants.some((bounds) => boundsIntersectSolid(lowerFinal, bounds, 0)) ||
    upperOccupants.some((bounds) => boundsIntersectSolid(upperFinal, bounds, 0)) ||
    hasBlockedCell(finalBody, lowerBlocked) ||
    hasBlockedCell(upperFinalLocal, upperBlocked)
  )
    unavailable('A creature or obstacle blocks the upper staircase landing');
}

function planPhysicalStairPassage(
  world,
  passage,
  flight,
  mapId,
  localWorld,
  sourceEntry,
  targetEntry,
  options
) {
  const lower = world.getMapSnapshot(flight.lowerMapId);
  const upper = world.getMapSnapshot(flight.upperMapId);
  const source = mapId === lower.id ? lower : upper;
  const lowerEntry = mapId === lower.id ? sourceEntry : targetEntry;
  const upperEntry = mapId === upper.id ? sourceEntry : targetEntry;
  const floor = (lowerEntry.world.y * 5) / lower.grid.tileWorldSize;
  const path = flight.lowerPath.map((point) => ({ ...point, y: point.y + floor }));
  const end = path.at(-1);
  const local = (map, point) => {
    const unit = map.grid.tileWorldSize / 5;
    const transformed = map.id === lower.id ? point : stairPointToUpper(flight, point);
    return map.id === lower.id
      ? { x: point.x * unit, y: point.y * unit, z: point.z * unit }
      : Object.fromEntries(
          ['x', 'y', 'z'].map((axis) => [
            axis,
            axis === 'y' ? upperEntry.world.y + (point.y - end.y) * unit : transformed[axis] * unit,
          ])
        );
  };
  const canonical = (map, point) => {
    const scale = 5 / map.grid.tileWorldSize;
    const transformed =
      map.id === lower.id
        ? point
        : stairPointToLower(flight, { x: point.x * scale, z: point.z * scale });
    return map.id === lower.id
      ? { x: point.x * scale, y: point.y * scale, z: point.z * scale }
      : Object.fromEntries(
          ['x', 'y', 'z'].map((axis) => [
            axis,
            axis === 'y' ? end.y + (point.y - upperEntry.world.y) * scale : transformed[axis],
          ])
        );
  };
  const start = canonical(source, localWorld);
  const sourceGeometry = options.geometry ?? world.getMapGeometry(mapId);
  const standing = localMapSupport(source, sourceGeometry, localWorld, { clearanceFeet: 5 });
  if (!standing || Math.abs(standing.heightWorld - localWorld.y) > 1e-5)
    unavailable('Continue this staircase from a supported tread or landing');
  let index = mapId === lower.id ? 0 : path.length - 1;
  if (mapId === lower.id && isLogicalStairSupport(flight, standing)) {
    const candidates = path
      .slice(0, -1)
      .map((point, index) => ({ point, index }))
      .filter(({ point }) => Math.abs(point.y - start.y) < 1e-5)
      .sort(
        (a, b) =>
          Math.hypot(a.point.x - start.x, a.point.z - start.z) -
          Math.hypot(b.point.x - start.x, b.point.z - start.z)
      );
    if (!candidates.length) unavailable('The saved stair tread no longer belongs to this flight');
    index = candidates[0].index;
  } else if (
    Math.hypot(start.x - path[index].x, start.y - path[index].y, start.z - path[index].z) >
    5 + EPS
  ) {
    unavailable('Move within 5 feet of this staircase first');
  }
  const ascending = mapId === lower.id;
  const remaining = ascending
    ? path.slice(index + (index === 0 ? 0 : 1)).map((point, offset, points) => ({
        point,
        mapId: offset === points.length - 1 ? upper.id : lower.id,
      }))
    : flight.castleFlight
      ? path
          .slice()
          .reverse()
          .map((point, i) => ({ point, mapId: i ? lower.id : upper.id }))
      : [
          { point: path.at(-1), mapId: upper.id },
          { point: path.at(-2), mapId: lower.id },
        ];
  const segments = [];
  let from = start;
  let owner = mapId;
  for (const target of remaining) {
    if (
      Math.hypot(target.point.x - from.x, target.point.y - from.y, target.point.z - from.z) < 1e-8
    )
      continue;
    segments.push({
      kind: 'line',
      from,
      to: target.point,
      costMultiplier: options.prone ? 2 : 1,
      stopping:
        owner === target.mapId && Math.abs(from.y - target.point.y) < 1e-7
          ? 'continuous'
          : 'endpoint',
      stopState: { kind: 'ground', mapId: target.mapId },
    });
    from = target.point;
    owner = target.mapId;
  }
  if (!segments.length) {
    const relative = { ...start, y: start.y - floor };
    validatePhysicalStairRoute(world, flight, mapId, options, options.occupants ?? [], false, {
      points: [relative],
      crossesLanding: true,
      bridge: { from: relative, to: relative },
    });
    const targetWorld = local(upper, start);
    const support = localMapSupport(upper, world.getMapGeometry(upper.id), targetWorld, {
      clearanceFeet: 5,
    });
    if (!support || Math.abs(support.heightWorld - targetWorld.y) > 1e-5)
      unavailable('The staircase no longer has a supported upper landing');
    return {
      connectionId: passage.id,
      kind: 'logical-passage',
      partial: false,
      targetMapId: upper.id,
      targetWorld,
      targetPose: { kind: 'ground', world: targetWorld, surfaceId: support.id },
      routeFeet: [world.toCampaignPosition(mapId, localWorld)],
      facingDelta: 0,
      costFeet: 0,
      travelMode: 'ground',
    };
  }
  const movement = createPhysicalMovementPlan({
    segments,
    allowanceFeet: options.allowanceFeet ?? Number.MAX_SAFE_INTEGER,
    startState: { kind: 'ground', mapId },
  });
  if (movement.status === 'blocked')
    unavailable('No affordable supported stair stop remains with this movement');
  const contexts = new Map();
  const floorContext = (id, origin) => {
    if (contexts.has(id)) return contexts.get(id);
    const map = world.getMapSnapshot(id);
    const gm = {
      campaignWorld: world,
      campaignMapId: id,
      spatial: { tileWorldSize: map.grid.tileWorldSize },
      terrainEngine: {
        geometry: id === mapId ? sourceGeometry : world.getMapGeometry(id),
      },
      placedTokens: options.occupants ?? [],
    };
    const occupied = movementOccupants(gm, null, (actor) =>
      world.toMapPosition(id, world.toCampaignPosition(actor.mapId, actor.world))
    );
    const geometry = navigationGeometry(gm, null, { occupied, origin });
    const context = { geometry, bodyHeightFeet: 5, distanceMetric: 'physical' };
    contexts.set(id, context);
    return context;
  };
  const lowerPoints = mapId === lower.id ? [start] : [];
  let previousOwner = mapId;
  let crossesLanding = false;
  let bridge = null;
  for (const segment of movement.segments) {
    const id = segment.stopState.mapId;
    if (id === lower.id) lowerPoints.push(segment.to);
    if (id !== previousOwner) {
      crossesLanding = true;
      bridge = {
        from: { ...segment.from, y: segment.from.y - floor },
        to: { ...segment.to, y: segment.to.y - floor },
      };
    }
    if (id === previousOwner && Math.abs(segment.to.y - segment.from.y) < 1e-7) {
      const map = world.getMapSnapshot(id);
      const scale = 5 / map.grid.tileWorldSize;
      const actual = (point) => {
        const position = local(map, point);
        return { x: position.x * scale, y: position.y * scale, z: position.z * scale };
      };
      const first = actual(segment.from);
      if (!clearFloorSegment(floorContext(id, first), first, actual(segment.to)))
        unavailable('The staircase approach no longer has clear supported floor');
    }
    previousOwner = id;
  }
  validatePhysicalStairRoute(world, flight, mapId, options, options.occupants ?? [], false, {
    points: lowerPoints.map((point) => ({ ...point, y: point.y - floor })),
    crossesLanding,
    bridge,
  });
  const targetMapId = movement.stopState.mapId;
  const targetMap = world.getMapSnapshot(targetMapId);
  const targetWorld = local(targetMap, movement.endpoint);
  const targetGeometry = targetMapId === mapId ? sourceGeometry : world.getMapGeometry(targetMapId);
  const support = localMapSupport(targetMap, targetGeometry, targetWorld, { clearanceFeet: 5 });
  if (!support || Math.abs(support.heightWorld - targetWorld.y) > 1e-5)
    unavailable('The affordable stair endpoint no longer has a supported landing');
  const points = [movement.origin, ...movement.segments.map((segment) => segment.to)];
  const last = movement.segments.at(-1);
  const dx = last.to.x - last.from.x;
  const dz = last.to.z - last.from.z;
  return {
    connectionId: passage.id,
    kind: 'logical-passage',
    connectionMotion: 'stairs',
    physicalMovement: movement,
    stairEntry: !ascending,
    partial: movement.status !== 'complete',
    targetMapId,
    targetWorld,
    targetPose: { kind: 'ground', world: targetWorld, surfaceId: support.id },
    presentationWorld: local(ascending ? source : targetMap, movement.endpoint),
    routeFeet: points.map((point) => world.toCampaignPosition(mapId, local(source, point))),
    ...(Math.hypot(dx, dz) > 1e-8
      ? { targetFacingAngle: facingAngleFromDirection(dx, dz) }
      : { facingDelta: 0 }),
    costFeet: movement.costFeet,
    travelMode: 'ground',
  };
}

export function logicalPassageLandingOccupied(world, support, occupants, minimumHeightFeet = null) {
  if (support.shaftColumns) {
    return support.shaftColumns.some((column) => {
      const bottom = Math.max(column.bottomFeet, minimumHeightFeet ?? column.bottomFeet);
      if (bottom > column.topFeet) return false;
      const body = {
        min: { x: column.x - 0.5, y: bottom + EPS, z: column.z - 0.5 },
        max: { x: column.x + 0.5, y: column.topFeet + 5 - EPS, z: column.z + 0.5 },
      };
      return occupantBounds(world, column.mapId, occupants).some((bounds) =>
        boundsIntersectSolid(body, bounds, 0)
      );
    });
  }
  const body = bodyBetween(support.positionFeet, support.positionFeet);
  return occupantBounds(world, support.mapId, occupants).some((bounds) =>
    boundsIntersectSolid(body, bounds, 0)
  );
}

export function requiresLogicalLandingClearance(support) {
  return !!(support?.sourcePositionFeet || support?.surfaceId?.startsWith('hatch:'));
}

function doorwayBody(world, map, end, entryWorld) {
  const door = minsterEntrance(map.id, end);
  if (door?.dx && door.dz) {
    const start = world.toCampaignPosition(map.id, entryWorld);
    const center = alderMappedDoorView(map, end, true).pointFeet;
    const unit = map.grid.tileWorldSize / 5;
    const edge = world.toCampaignPosition(map.id, {
      x: center.x * unit,
      y: entryWorld.y,
      z: center.z * unit,
    });
    const sweep = sweptBodyCell(start, edge, 0.5, start.y + EPS, start.y + 5 - EPS);
    return { ...sweep.bounds, sweep };
  }
  const feetPerWorld = 5 / map.grid.tileWorldSize;
  const center = Object.fromEntries(
    ['x', 'y', 'z'].map((axis) => [axis, entryWorld[axis] * feetPerWorld])
  );
  const horizontal = ['north', 'south'].includes(end.side);
  const normal = horizontal ? 'z' : 'x';
  const along = horizontal ? 'x' : 'z';
  const extent = (horizontal ? map.grid.rows : map.grid.cols) * 5;
  const plane = logicalPassageWallPlane(map, end);
  const min = { ...center };
  const max = { ...center };
  const outside = map.grid.exteriorWalls === true ? 1 : 0;
  min[normal] = Math.max(-outside, Math.min(center[normal], plane) - 0.5);
  max[normal] = Math.min(extent + outside, Math.max(center[normal], plane) + 0.5);
  min[along] = center[along] - 0.5;
  max[along] = center[along] + 0.5;
  min.y += EPS;
  max.y += 5 - EPS;
  return world.toCampaignBounds(map.id, {
    min: Object.fromEntries(['x', 'y', 'z'].map((axis) => [axis, min[axis] / feetPerWorld])),
    max: Object.fromEntries(['x', 'y', 'z'].map((axis) => [axis, max[axis] / feetPerWorld])),
  });
}

function requireDoorwaySupport(world, map, end, entryWorld, geometry) {
  const tile = map.grid.tileWorldSize;
  const margin = (EPS * tile) / 5;
  const edge = { ...entryWorld };
  const plane = logicalPassageWallPlane(map, end);
  if (end.side === 'north') edge.z = (plane * tile) / 5 + margin;
  if (end.side === 'south') edge.z = (plane * tile) / 5 - margin;
  if (end.side === 'west') edge.x = (plane * tile) / 5 + margin;
  if (end.side === 'east') edge.x = (plane * tile) / 5 - margin;
  const door = minsterEntrance(map.id, end);
  if (door?.dx && door.dz) {
    const center = alderMappedDoorView(map, end, true).pointFeet;
    const sign = map.castleRoom ? -1 : 1;
    edge.x = (center.x * tile) / 5 + sign * door.dx * margin;
    edge.z = (center.z * tile) / 5 + sign * door.dz * margin;
  }
  const start = world.toCampaignPosition(map.id, entryWorld);
  const finish = world.toCampaignPosition(map.id, edge);
  const samples = Math.max(1, Math.ceil(distance(start, finish) / 0.5));
  let height = start.y;
  for (let index = 0; index <= samples; index++) {
    const ratio = index / samples;
    const support = world.findSupportBelow(
      {
        x: start.x + (finish.x - start.x) * ratio,
        y: height + MAX_STEP_HEIGHT_FEET + EPS,
        z: start.z + (finish.z - start.z) * ratio,
      },
      { mapId: map.id, geometry }
    );
    if (!support || Math.abs(support.positionFeet.y - height) > MAX_STEP_HEIGHT_FEET + EPS)
      unavailable('The passage crosses unsupported ground near an entrance');
    height = support.positionFeet.y;
  }
}

export function planLogicalPassage(world, passage, mapId, localWorld, options = {}) {
  if (passage.version === 6 && passage.kind === 'window')
    return planMappedWindow(world, passage, mapId, localWorld, options);
  if (!point(localWorld)) throw new Error('Cavern travel requires a valid creature position');
  if (['door', 'trap-door'].includes(passage.kind) && passage.open !== true)
    unavailable('The door is closed');
  if (options.action !== undefined && options.action !== 'cross')
    throw new Error('A cavern passage supports only crossing');
  const travelMode = options.travelMode ?? 'ground';
  if (!['ground', 'fly'].includes(travelMode))
    throw new Error('Cavern travel requires a ground or flying movement mode');
  const portal = passage.version === 4 && passage.kind === 'portal';
  const source = portal ? passage.ends[0] : passage.ends.find((end) => end.mapId === mapId);
  const target = portal ? passage.ends[1] : passage.ends.find((end) => end.mapId !== mapId);
  if (!source || source.mapId !== mapId || !target)
    throw new Error('The cavern passage is not on this map');
  const sourceMap = world.getMapSnapshot(mapId);
  const targetMap = world.getMapSnapshot(target.mapId);
  const doorway = passage.version === 2 || passage.version === 5;
  const fitted = passage.version === 5 || source.apertureId !== undefined;
  const entranceName = fitted ? 'building doorway' : 'cavern entrance';
  const passageName = fitted ? 'building doorway' : 'cavern passage';
  let sourceEntry = logicalPassageMapEndpoint(
    world,
    passage,
    sourceMap,
    source,
    options.getTerrainHeight,
    options.elevationUnit
  );
  let targetEntry = logicalPassageMapEndpoint(world, passage, targetMap, target);
  const vertical = passage.version === 3;
  const flight = vertical ? world.getPlannedStairLayout?.(passage.id) : null;
  if (flight?.lowerMapId === mapId)
    sourceEntry = logicalStairLowerEntry(sourceMap, flight, sourceEntry.world.y);
  if (flight?.lowerMapId === target.mapId)
    targetEntry = logicalStairLowerEntry(targetMap, flight, targetEntry.world.y);
  const flying = travelMode === 'fly';
  if (flight && !flying && world.getMovementRules().walking === 'physical')
    return planPhysicalStairPassage(
      world,
      passage,
      flight,
      mapId,
      localWorld,
      sourceEntry,
      targetEntry,
      options
    );
  let fromTop = false;
  if (flight && !flying && mapId === flight.lowerMapId) {
    const top = flight.lowerPath.at(-2);
    const topEntry = logicalStairTopEntry(
      sourceMap,
      localWorld,
      { ...top, y: top.y + (sourceEntry.world.y * 5) / sourceMap.grid.tileWorldSize },
      sourceEntry.world.y
    );
    if (topEntry) {
      sourceEntry = topEntry;
      fromTop = true;
    }
  }
  const sourceGeometry = options.geometry ?? world.getMapGeometry(mapId);
  const targetGeometry = world.getMapGeometry(target.mapId);
  const sourceSupport = localMapSupport(sourceMap, sourceGeometry, sourceEntry.world, {
    clearanceFeet: 5,
  });
  const targetSupport = localMapSupport(targetMap, targetGeometry, targetEntry.world, {
    clearanceFeet: 5,
  });
  const supported = (support, entry, map) => {
    if (!support) return false;
    const differenceFeet = ((entry.world.y - support.heightWorld) * 5) / map.grid.tileWorldSize;
    return passage.version === 5
      ? differenceFeet >= -EPS && differenceFeet <= MAX_STEP_HEIGHT_FEET + EPS
      : Math.abs(differenceFeet) <= EPS;
  };
  if (!supported(sourceSupport, sourceEntry, sourceMap))
    unavailable(`The ${entranceName} has no clear supported floor`);
  if (!supported(targetSupport, targetEntry, targetMap))
    unavailable('The destination passage has no clear supported landing');

  const sourceWorld = { ...sourceEntry.world };
  const targetWorld = { ...targetEntry.world };
  if (passage.version === 5) targetWorld.y = targetSupport.heightWorld;
  if (flying) {
    const heightFeet = (localWorld.y - sourceWorld.y) * (5 / sourceMap.grid.tileWorldSize);
    if (heightFeet < -EPS) unavailable('Fly above the entrance floor before crossing');
    sourceWorld.y = localWorld.y;
    targetWorld.y += (heightFeet * targetMap.grid.tileWorldSize) / 5;
  }
  const start = world.toCampaignPosition(mapId, localWorld);
  const entry = world.toCampaignPosition(mapId, sourceWorld);
  const exit = world.toCampaignPosition(target.mapId, targetWorld);
  const approach =
    passage.version === 5 && !flying
      ? Math.max(Math.abs(start.x - entry.x), Math.abs(start.z - entry.z))
      : distance(start, entry);
  if (approach > 5 + EPS) unavailable('Move within 5 feet of this entrance first');
  if (!flying && Math.abs(start.y - entry.y) > MAX_STEP_HEIGHT_FEET + EPS)
    unavailable(`The ${entranceName} requires a supported step`);
  if (!flying) {
    const samples = Math.max(1, Math.ceil(approach / 0.5));
    for (let index = 0; index <= samples; index++) {
      const ratio = index / samples;
      const support = world.findSupportBelow(
        {
          x: start.x + (entry.x - start.x) * ratio,
          y: Math.max(start.y, entry.y) + EPS,
          z: start.z + (entry.z - start.z) * ratio,
        },
        { mapId, geometry: sourceGeometry }
      );
      if (!support || support.positionFeet.y < Math.min(start.y, entry.y) - EPS)
        unavailable(`The ${entranceName} crosses unsupported ground`);
    }
  }
  const occupants = options.occupants || [];
  const sourceBodies = [
    bodyBetween(start, entry),
    ...(doorway ? [doorwayBody(world, sourceMap, source, sourceWorld)] : []),
  ];
  const destinationBodies = [
    bodyBetween(exit, exit),
    ...(doorway
      ? [
          doorwayBody(
            world,
            targetMap,
            target,
            passage.version === 5
              ? {
                  ...targetWorld,
                  y: targetWorld.y + targetEntry.world.y - targetSupport.heightWorld,
                }
              : targetWorld
          ),
        ]
      : []),
  ];
  const curvedTop = fromTop && sourceGeometry.isCurvedSupport(sourceSupport.id);
  const sourceObstacles = world.getObstacles({
    mapId,
    geometry: sourceGeometry,
    coverBounds: options.coverBounds ?? null,
    ...(curvedTop ? { excludeMapId: mapId } : {}),
  });
  if (curvedTop) {
    const scale = 5 / sourceMap.grid.tileWorldSize;
    const height = Math.max(localWorld.y, sourceWorld.y) * scale;
    const localBody = {
      min: {
        x: Math.min(localWorld.x, sourceWorld.x) * scale - 0.5,
        y: height + EPS,
        z: Math.min(localWorld.z, sourceWorld.z) * scale - 0.5,
      },
      max: {
        x: Math.max(localWorld.x, sourceWorld.x) * scale + 0.5,
        y: height + 5 - EPS,
        z: Math.max(localWorld.z, sourceWorld.z) * scale + 0.5,
      },
    };
    if (!sourceGeometry.isGroundSpaceClear(localBody, height + MAX_STEP_HEIGHT_FEET))
      unavailable('A wall or low ceiling blocks this staircase');
    const cover = options.coverBounds ?? sourceMap.terrain.coverBounds ?? [];
    for (const bounds of cover) sourceObstacles.push(world.toCampaignBounds(mapId, bounds));
  }
  const destinationObstacles = world.getObstacles({ mapId: target.mapId });
  const approachSweep =
    flight && Math.abs(start.x - entry.x) > EPS && Math.abs(start.z - entry.z) > EPS
      ? sweptBodyCell(
          start,
          entry,
          0.5,
          Math.max(start.y, entry.y) + EPS,
          Math.max(start.y, entry.y) + 5 - EPS
        )
      : null;
  const intersectsBodies = (bodies, solid, epsilon, sweep = null) =>
    bodies.some(
      (body, index) =>
        // The native facade supplies collision beyond the mapped room's floor mask.
        !(passage.version === 5 && index > 0 && solid.outsideInteriorFootprint) &&
        boundsIntersectSolid(body, solid, epsilon) &&
        (!body.sweep || cellIntersectsSolid(body.sweep, solid)) &&
        (index !== 0 || !sweep || cellIntersectsSolid(sweep, solid))
    );
  if (
    sourceObstacles.some((solid) => intersectsBodies(sourceBodies, solid, EPS, approachSweep)) ||
    destinationObstacles.some((solid) => intersectsBodies(destinationBodies, solid, EPS))
  )
    unavailable(`A wall or low ceiling blocks this ${passageName}`);
  if (
    occupantBounds(world, mapId, occupants).some((solid) =>
      intersectsBodies(sourceBodies, solid, 0, approachSweep)
    ) ||
    occupantBounds(world, target.mapId, occupants).some((bounds) =>
      intersectsBodies(destinationBodies, bounds, 0)
    )
  )
    unavailable(`Another creature blocks this ${passageName}`);
  if (!flying && doorway) {
    requireDoorwaySupport(world, sourceMap, source, sourceWorld, sourceGeometry);
    requireDoorwaySupport(world, targetMap, target, targetWorld, targetGeometry);
  }
  let alignment;
  if (vertical || portal) {
    alignment = { facingDelta: ((targetMap.quarterTurns - sourceMap.quarterTurns) * Math.PI) / 2 };
  } else if (passage.kind === 'door') {
    alignment = logicalDoorwayAlignment(passage, source, target, sourceMap, targetMap);
  } else {
    const { x, z } = logicalPassageInwardDirection(target.side);
    alignment = { targetFacingAngle: facingAngleFromDirection(x, z) };
  }
  if (flight) validatePhysicalStairRoute(world, flight, mapId, options, occupants, fromTop);
  const verticalCost = flight
    ? fromTop
      ? 5
      : interiorStairTravelCost(flight)
    : vertical
      ? logicalVerticalDistanceFeet(entry.y, exit.y)
      : 5;
  const approachCost = Math.max(0, Math.ceil(approach / 5 - EPS) * 5);
  if (
    passage.kind === 'ladder' &&
    !flying &&
    options.groundAllowanceFeet !== undefined &&
    approachCost > options.groundAllowanceFeet + EPS
  )
    unavailable('Not enough walking movement remains to approach this ladder');
  const costFeet =
    passage.kind === 'rope' ? 0 : (portal ? 0 : vertical ? verticalCost : 5) + approachCost;
  if (!Number.isSafeInteger(costFeet)) throw new Error('The connection movement cost is invalid');
  return {
    connectionId: passage.id,
    kind: 'logical-passage',
    targetMapId: target.mapId,
    targetWorld,
    targetPose: { kind: flying ? 'flight' : 'ground', world: targetWorld },
    ...alignment,
    costFeet,
    travelMode,
  };
}
