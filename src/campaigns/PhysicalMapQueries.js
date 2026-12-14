import {
  campaignFeetBounds,
  campaignToLocalWorld,
  mapFeetToCampaign,
} from './CampaignCoordinates.js';
import { clipCell, pointInsideSolid, segmentIntersectsSolid } from '../terrain/ConvexGeometry.js';

const finitePoint = (point) =>
  point && ['x', 'y', 'z'].every((axis) => Number.isFinite(point[axis]));
const exteriorObstacleCache = new WeakMap();
const interiorOwnsExcavation = (interior, owner, surfaceId) =>
  !!interior?.building &&
  interior.building.ownerMapId === owner?.id &&
  surfaceId === `${interior.building.structureId}-excavation:floor`;

export function mapSolidToCampaign(map, cell) {
  const bounds = campaignFeetBounds(map, cell.bounds);
  if (
    cell.planes.every(({ normal }) =>
      ['x', 'y', 'z'].some((axis) => Math.abs(normal[axis]) > 1 - 1e-10)
    )
  )
    return {
      ...bounds,
      ...(cell.layerId ? { layerId: cell.layerId } : {}),
    };
  const origin = mapFeetToCampaign(map, { x: 0, y: 0, z: 0 });
  return {
    ...bounds,
    ...(cell.layerId ? { layerId: cell.layerId } : {}),
    planes: cell.planes.map(({ normal, distance }) => {
      const endpoint = mapFeetToCampaign(map, normal);
      const rotated = {
        x: endpoint.x - origin.x,
        y: endpoint.y - origin.y,
        z: endpoint.z - origin.z,
      };
      return {
        normal: rotated,
        distance: distance + rotated.x * origin.x + rotated.y * origin.y + rotated.z * origin.z,
      };
    }),
  };
}

export function mapGeometryObstacles(map, geometry, cache, exterior = null) {
  const outsideInterior = (x, z) =>
    map.grid.interiorMask?.[Math.floor(z / 5)]?.[Math.floor(x / 5)] === false;
  const hiddenExterior = (id, x, z) =>
    (id === 'terrain' ||
      (typeof id === 'string' &&
        (id.startsWith('planned-cavern:wall:') || id.endsWith(':outside:block')))) &&
    outsideInterior(x, z);
  if (exterior?.kind === 'grid') {
    const source = mapGeometryObstacles(map, geometry, cache);
    let walls = exteriorObstacleCache.get(exterior);
    if (!walls) {
      const owner = {
        ...map,
        originFeet: {
          ...map.originFeet,
          x: map.originFeet.x - exterior.paddingFeet,
          z: map.originFeet.z - exterior.paddingFeet,
        },
      };
      walls = exterior.cells.map((cell) => mapSolidToCampaign(owner, cell));
      exteriorObstacleCache.set(exterior, walls);
    }
    return [...source, ...walls];
  }
  if (exterior) {
    let cached = cache.get(map.id);
    if (
      cached?.geometry !== geometry ||
      cached.revision !== geometry.revision ||
      cached.exterior !== exterior
    ) {
      const obstacles = [];
      const wallId = `${exterior.areaId}:shape:wall`;
      for (const cell of geometry.getCollisionCells()) {
        if (cell.id !== wallId) {
          obstacles.push(mapSolidToCampaign(map, cell));
          continue;
        }
        for (const planes of exterior.footprintPlanes) {
          let clipped = cell;
          for (const plane of planes) {
            clipped = clipCell(clipped, plane);
            if (!clipped) break;
          }
          if (clipped) obstacles.push(mapSolidToCampaign(map, clipped));
        }
      }
      const owner = {
        ...map,
        originFeet: {
          ...map.originFeet,
          x: map.originFeet.x - exterior.paddingFeet,
          z: map.originFeet.z - exterior.paddingFeet,
        },
      };
      for (const cell of exterior.geometry.getCollisionCells())
        if (cell.materialRole === 'rock') obstacles.push(mapSolidToCampaign(owner, cell));
      cached = { geometry, revision: geometry.revision, exterior, obstacles };
      cache.set(map.id, cached);
    }
    return cached.obstacles;
  }
  if (geometry.hasCurves) {
    const cells = geometry.getCollisionCells();
    let cached = cache.get(map.id);
    if (cached?.geometry !== geometry || cached.cells !== cells) {
      const obstacles = cells.map((cell) => ({
        ...mapSolidToCampaign(map, cell),
        ...(map.grid.plannedInterior && cell.id?.endsWith(':shape:wall')
          ? { interiorBoundary: true }
          : {}),
        ...(hiddenExterior(
          cell.id,
          (cell.bounds.min.x + cell.bounds.max.x) / 2,
          (cell.bounds.min.z + cell.bounds.max.z) / 2
        )
          ? { outsideInteriorFootprint: true }
          : {}),
      }));
      cached = { geometry, cells, obstacles };
      cache.set(map.id, cached);
    }
    return cached.obstacles;
  }
  const result = [];
  const axes = geometry.getPartition();
  for (let x = 1; x < axes.x.length; x++)
    for (let z = 1; z < axes.z.length; z++) {
      const cx = (axes.x[x - 1] + axes.x[x]) / 2;
      const cz = (axes.z[z - 1] + axes.z[z]) / 2;
      for (const span of geometry.getSolidSpansAt(cx, cz))
        result.push({
          ...campaignFeetBounds(map, {
            min: {
              x: axes.x[x - 1],
              y: Math.max(-1000000, span.bottom),
              z: axes.z[z - 1],
            },
            max: { x: axes.x[x], y: span.top, z: axes.z[z] },
          }),
          ...(span.layerId ? { layerId: span.layerId } : {}),
          ...(span.bottom === -Infinity ? { unboundedBelow: true } : {}),
          ...(hiddenExterior(span.id, cx, cz) ? { outsideInteriorFootprint: true } : {}),
        });
    }
  return result;
}

export function localMapSupport(
  map,
  geometry,
  world,
  { surfaceId = null, clearanceFeet = 0 } = {}
) {
  if (
    !finitePoint(world) ||
    !Number.isFinite(clearanceFeet) ||
    clearanceFeet < 0 ||
    (surfaceId !== null && typeof surfaceId !== 'string')
  )
    throw new Error('Map support requires a valid local position and clearance');
  const x = Math.floor(world.x / map.grid.tileWorldSize);
  const z = Math.floor(world.z / map.grid.tileWorldSize);
  if (x < 0 || z < 0 || x >= map.grid.cols || z >= map.grid.rows)
    throw new Error('The creature support query is outside its own grid');
  if (map.grid.exteriorWalls === true && !map.grid.interiorMask[z][x]) return null;
  const scale = 5 / map.grid.tileWorldSize;
  const support = geometry.findSupport(world.x * scale, world.z * scale, {
    belowFeet: world.y * scale + 1e-5,
    clearanceFeet,
    surfaceId,
  });
  return support ? { ...support, heightWorld: support.heightFeet / scale } : null;
}

export function supportBelowMaps(
  maps,
  getGeometry,
  point,
  { mapId = null, geometry: activeGeometry = null } = {}
) {
  if (!finitePoint(point)) throw new Error('Campaign support requires a valid physical position');
  if (activeGeometry && mapId === null)
    throw new Error('Live support geometry requires its owning map');
  let best = null;
  let bestMap = null;
  let priority = -1;
  for (const map of maps) {
    const local = campaignToLocalWorld(map, point);
    const scale = 5 / map.grid.tileWorldSize;
    const x = local.x * scale;
    const z = local.z * scale;
    if (x < 0 || z < 0 || x >= map.grid.cols * 5 || z >= map.grid.rows * 5) continue;
    if (
      map.grid.exteriorWalls === true &&
      !map.grid.interiorMask[Math.floor(z / 5)][Math.floor(x / 5)]
    )
      continue;
    const geometry = activeGeometry && map.id === mapId ? activeGeometry : getGeometry(map.id);
    const support = geometry.findSupport(x, z, { belowFeet: local.y * scale + 1e-6 });
    if (!support) continue;
    const height = map.originFeet.y + support.heightFeet;
    const rank = (map.id === mapId ? 2 : 0) + (map.base === 'floor' ? 1 : 0);
    const sameHeight = best && Math.abs(height - best.positionFeet.y) <= 1e-6;
    if (
      best &&
      (height < best.positionFeet.y - 1e-6 ||
        (sameHeight &&
          (interiorOwnsExcavation(bestMap, map, support.id) ||
            (!interiorOwnsExcavation(map, bestMap, best.surfaceId) && rank <= priority))))
    )
      continue;
    const positionFeet = { x: point.x, y: height, z: point.z };
    best = {
      mapId: map.id,
      surfaceId: support.id,
      layerId: support.layerId,
      positionFeet,
      world: campaignToLocalWorld(map, positionFeet),
    };
    priority = rank;
    bestMap = map;
  }
  return best;
}

export function physicalSegmentSight(start, end, obstacles) {
  const minY = Math.min(start.y, end.y);
  const maxY = Math.max(start.y, end.y);
  return !obstacles.some((solid) => {
    if (solid.max.y < minY || solid.min.y > maxY) return false;
    return pointInsideSolid(start, solid) || segmentIntersectsSolid(start, end, solid);
  });
}

export function physicalCreatureSight(
  observerFeet,
  targetFeet,
  obstacles,
  { observerEyeFeet = 4, targetHeightFeet = 5 } = {}
) {
  if (!finitePoint(observerFeet) || !finitePoint(targetFeet))
    throw new Error('Campaign sight requires valid physical creature positions');
  if (!Array.isArray(obstacles)) throw new Error('Campaign sight requires physical obstacles');
  if (![observerEyeFeet, targetHeightFeet].every((value) => Number.isFinite(value) && value > 0))
    throw new Error('Creature sight requires positive body and eye heights');
  const start = { ...observerFeet, y: observerFeet.y + observerEyeFeet };
  return [targetHeightFeet * 0.5, targetHeightFeet * 0.9].some((height) => {
    const end = { ...targetFeet, y: targetFeet.y + height };
    if (Math.hypot(end.x - start.x, end.y - start.y, end.z - start.z) < 1e-7) return true;
    return physicalSegmentSight(start, end, obstacles);
  });
}
