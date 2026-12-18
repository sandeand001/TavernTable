import { FEET_PER_GRID_SQUARE, MAX_STEP_HEIGHT_FEET } from '../../../config/TokenMovementConfig.js';
import {
  creatureBodyDimensions,
  creatureOccupancyRadius,
  getTokenBodyDimensions,
  getTokenSpaceSize,
} from '../TokenMovement.js';
import { SURFACE_BODY_RADIUS_FEET } from '../../../terrain/SurfaceNavigation.js';
import { FootprintIndex } from '../../../terrain/FootprintIndex.js';
import { boundsIntersectSolid, sweptBodyIntersectsSolid } from '../../../terrain/ConvexGeometry.js';
import { sameBunkBed } from '../BunkOccupancy.js';
import { blocksCreatureMovement } from '../../../terrain/PlaceableCollision.js';
import { createMovementTerrainResolver } from './movementTerrain.js';
import {
  createMovementMediaContext,
  waterRequiresSwimming,
} from '../../../terrain/MovementMedia.js';

export function prepareSurfacePoint(cell, spatial) {
  const unit = spatial.tileWorldSize / FEET_PER_GRID_SQUARE;
  cell.world = {
    x: (cell.xFeet ?? (cell.gridX + 0.5) * 5) * unit,
    y: cell.heightFeet * unit,
    z: (cell.zFeet ?? (cell.gridY + 0.5) * 5) * unit,
  };
  cell.height = spatial.elevationUnit > 0 ? cell.world.y / spatial.elevationUnit : 0;
}

export function unmeasuredMovementCells(map, livePlaceables = null) {
  const measured = new Set(
    map?.terrain.coverBounds?.length
      ? (map.terrain.sceneryVisibility?.models ?? []).map(({ modelKey }) => modelKey)
      : []
  );
  const blocked = new Set();
  if (livePlaceables) {
    for (const [key, entries] of livePlaceables)
      if (entries.some((entry) => blocksCreatureMovement(entry) && !measured.has(entry.modelKey)))
        blocked.add(key);
  } else {
    for (const entry of map?.terrain.placeables ?? [])
      if (blocksCreatureMovement(entry) && !measured.has(entry.modelKey))
        blocked.add(`${entry.gridX},${entry.gridY}`);
  }
  return [...blocked].map((key) => {
    const [gridX, gridY] = key.split(',').map(Number);
    return { gridX, gridY };
  });
}

export function movementOccupants(gm, token, positionOf, bunk = null) {
  const scale = 5 / gm.spatial.tileWorldSize;
  return (gm.placedTokens ?? [])
    .filter(
      (other) =>
        other !== token &&
        !(sameBunkBed(other.bunk, bunk) && other.bunk.level !== bunk.level) &&
        (!gm.campaignWorld || gm.campaignWorld.sharesLocation(other.mapId, gm.campaignMapId))
    )
    .map((other) => {
      const position = positionOf(other);
      const remote = gm.campaignWorld && other.mapId !== gm.campaignMapId;
      const body = getTokenBodyDimensions(other);
      return {
        gridX: remote ? Math.floor(position.x / gm.spatial.tileWorldSize) : other.gridX,
        gridY: remote ? Math.floor(position.z / gm.spatial.tileWorldSize) : other.gridY,
        xFeet: position.x * scale,
        zFeet: position.z * scale,
        heightFeet: position.y * scale + body.bottomOffsetFeet,
        creatureSize: other.creatureSize ?? 'medium',
        spaceSize: getTokenSpaceSize(other),
        bodyHeightFeet: body.height,
        bodyWidthFeet: body.width,
      };
    });
}

export function navigationGeometry(
  gm,
  departingFurniture = null,
  {
    immutable = false,
    occupied = [],
    origin = null,
    blockedCells = [],
    arrivingFurniture = null,
    bodyHeightFeet = 5,
    bodyRadiusFeet = SURFACE_BODY_RADIUS_FEET,
    movementPolicy = null,
    avoidDeepWater = false,
    avoidWater = false,
  } = {}
) {
  const world = gm.campaignWorld;
  const state = (avoidDeepWater || avoidWater) && gm.terrainEngine.save?.();
  const map =
    (avoidDeepWater || avoidWater) &&
    (world?.getMapSnapshot(gm.campaignMapId) ??
      (state
        ? {
            grid: { cols: gm.cols, rows: gm.rows, tileWorldSize: gm.spatial.tileWorldSize },
            terrain: {
              ...state,
              biome: state.biomeKey,
              worldElevationUnit: gm.spatial.elevationUnit,
            },
          }
        : null));
  const media = map ? createMovementMediaContext(map, gm.terrainEngine.geometry) : null;
  const waterBlocked = (bounds) =>
    avoidWater &&
    media?.regions.some(
      ({ kind, bounds: water }) => kind === 'water' && boundsIntersectSolid(bounds, water, 1e-7)
    );
  const mapId = gm.campaignMapId;
  const movementTerrain = createMovementTerrainResolver(gm, movementPolicy);
  const unit = gm.spatial.tileWorldSize / 5;
  if (![bodyHeightFeet, bodyRadiusFeet].every((value) => Number.isFinite(value) && value > 0))
    throw new Error('Movement geometry requires finite, positive body dimensions');
  if (!Array.isArray(occupied)) throw new Error('Movement occupancy requires creature positions');
  const occupiedBounds = occupied.map((other) => {
    const dimensions = creatureBodyDimensions(other.creatureSize ?? 'medium');
    const height = other.bodyHeightFeet ?? dimensions.height;
    if (![other.xFeet, other.zFeet, other.heightFeet, height].every(Number.isFinite) || height <= 0)
      throw new Error('Movement occupancy requires finite positions and positive body heights');
    // Keep the blocker's footprint exact; sweeps already include the body radius.
    const radius = creatureOccupancyRadius(other.spaceSize ?? other.creatureSize ?? 'medium', {
      bodyWidthFeet: other.bodyWidthFeet ?? dimensions.width,
      moverWidthFeet: bodyRadiusFeet * 2,
    });
    return {
      min: {
        x: other.xFeet - radius,
        y: other.heightFeet,
        z: other.zFeet - radius,
      },
      max: {
        x: other.xFeet + radius,
        y: other.heightFeet + height,
        z: other.zFeet + radius,
      },
    };
  });
  const occupancy = new FootprintIndex(occupiedBounds);
  if (origin !== null && !['x', 'y', 'z'].every((axis) => Number.isFinite(origin[axis])))
    throw new Error('Movement occupancy requires a finite departure point');
  const radius = bodyRadiusFeet;
  const bodyAt = (point, height = bodyHeightFeet) => ({
    min: { x: point.x - radius, y: point.y + 1e-6, z: point.z - radius },
    max: { x: point.x + radius, y: point.y + height - 1e-6, z: point.z + radius },
  });
  const originBounds = origin && bodyAt(origin);
  // Preserve old placements, permitting only separating motion within an existing overlap.
  const departures = new Set(
    originBounds
      ? occupiedBounds.filter((bounds) => boundsIntersectSolid(originBounds, bounds, 1e-6))
      : []
  );
  const leavingOverlap = (bounds, start, end, radius) => {
    if (!departures.has(bounds)) return false;
    const inside = (point) =>
      point.x > bounds.min.x - radius + 1e-6 &&
      point.x < bounds.max.x + radius - 1e-6 &&
      point.z > bounds.min.z - radius + 1e-6 &&
      point.z < bounds.max.z + radius - 1e-6;
    return (
      inside(start) &&
      Math.hypot(end.x - start.x, end.z - start.z) > 1e-8 &&
      ['x', 'z'].every((axis) => {
        const offset = start[axis] - (bounds.min[axis] + bounds.max[axis]) / 2;
        return Math.abs(offset) < 1e-7 || (end[axis] - start[axis]) * Math.sign(offset) >= -1e-7;
      })
    );
  };
  const activeCover = () => {
    const bounds =
      world?.getMapSnapshot?.(mapId)?.terrain.coverBounds ??
      gm.placeableMeshPool?.targetingCoverBounds?.() ??
      [];
    const furnitureIndex = (furniture) => {
      const target = furniture?.bounds;
      return target
        ? bounds.findIndex((bound) =>
            ['min', 'max'].every((side) =>
              ['x', 'y', 'z'].every(
                (axis) => Math.abs(bound[side][axis] - target[side][axis]) < 1e-4
              )
            )
          )
        : -1;
    };
    const departureIndex = furnitureIndex(departingFurniture);
    const arrivalIndex = furnitureIndex(arrivingFurniture);
    return new FootprintIndex([
      ...bounds
        .filter((_bound, index) => index !== departureIndex && index !== arrivalIndex)
        .map(({ min, max }) => ({
          min: { x: min.x / unit, y: min.y / unit, z: min.z / unit },
          max: { x: max.x / unit, y: max.y / unit, z: max.z / unit },
        })),
      ...blockedCells.map(({ gridX, gridY }) => ({
        min: { x: gridX * 5, y: -1000000, z: gridY * 5 },
        max: { x: (gridX + 1) * 5, y: 1000000, z: (gridY + 1) * 5 },
      })),
    ]);
  };
  let cover = activeCover();
  let pool = gm.placeableMeshPool;
  let poolRevision = pool?._revision;
  let foreign = new FootprintIndex(world ? world.getObstacles({ mapId, excludeMapId: mapId }) : []);
  let worldRevision = world?.mapRevision;
  let activeGeometry = gm.terrainEngine.geometry;
  let activeRevision = activeGeometry.revision;
  const foreignGeometries = () =>
    world
      ? world
          .listLocationMaps(mapId)
          .filter(({ id }) => id !== mapId)
          .map(({ id }) => {
            const geometry = world.getMapGeometry(id);
            return { geometry, revision: geometry.revision };
          })
      : [];
  let sources = foreignGeometries();
  const supports = new Map();
  let supportQuery = null;
  const remember = (cache, key, value) => {
    if (cache.size >= 65536) cache.clear();
    cache.set(key, value);
    return value;
  };
  let partition = null;
  const refresh = () => {
    if (immutable) return;
    if (gm.campaignWorld !== world || gm.campaignMapId !== mapId)
      throw new Error('The active map changed before movement could finish');
    const geometry = gm.terrainEngine.geometry;
    if (
      geometry === activeGeometry &&
      geometry.revision === activeRevision &&
      world?.mapRevision === worldRevision &&
      gm.placeableMeshPool === pool &&
      gm.placeableMeshPool?._revision === poolRevision &&
      sources.every(({ geometry: source, revision }) => source.revision === revision)
    )
      return;
    foreign = new FootprintIndex(world ? world.getObstacles({ mapId, excludeMapId: mapId }) : []);
    cover = activeCover();
    pool = gm.placeableMeshPool;
    poolRevision = pool?._revision;
    worldRevision = world?.mapRevision;
    activeGeometry = geometry;
    activeRevision = geometry.revision;
    sources = foreignGeometries();
    supports.clear();
    partition = null;
  };
  const local = (point) => ({ x: point.x * unit, y: point.y * unit, z: point.z * unit });
  const obstaclesClear = (bounds, destination = null) => {
    if (cover.inBounds(bounds).some((obstacle) => boundsIntersectSolid(bounds, obstacle, 1e-6)))
      return false;
    if (
      occupiedBounds.length &&
      occupancy
        .inBounds(bounds)
        .some(
          (obstacle) =>
            boundsIntersectSolid(bounds, obstacle, 1e-6) &&
            !(
              destination &&
              origin &&
              departures.has(obstacle) &&
              (Math.hypot(
                destination.x - origin.x,
                destination.y - origin.y,
                destination.z - origin.z
              ) < 1e-8 ||
                leavingOverlap(obstacle, origin, destination, radius))
            )
        )
    )
      return false;
    if (!world) return true;
    const body = world.toCampaignBounds(mapId, { min: local(bounds.min), max: local(bounds.max) });
    return !foreign.inBounds(body).some((obstacle) => boundsIntersectSolid(body, obstacle, 1e-6));
  };
  const sweptObstaclesClear = (start, end, radius, bottom, top) => {
    const bounds = {
      min: {
        x: Math.min(start.x, end.x) - radius,
        y: bottom,
        z: Math.min(start.z, end.z) - radius,
      },
      max: { x: Math.max(start.x, end.x) + radius, y: top, z: Math.max(start.z, end.z) + radius },
    };
    if (waterBlocked(bounds)) return false;
    if (
      cover
        .inBounds(bounds)
        .some((obstacle) =>
          sweptBodyIntersectsSolid(start, end, radius, bottom + 1e-6, top - 1e-6, obstacle)
        )
    )
      return false;
    if (
      occupiedBounds.length &&
      occupancy
        .inBounds(bounds)
        .some(
          (obstacle) =>
            sweptBodyIntersectsSolid(start, end, radius, bottom + 1e-6, top - 1e-6, obstacle) &&
            !leavingOverlap(obstacle, start, end, radius)
        )
    )
      return false;
    if (!world) return true;
    const a = world.toCampaignPosition(mapId, local({ ...start, y: bottom }));
    const b = world.toCampaignPosition(mapId, local({ ...end, y: top }));
    const body = {
      min: { x: Math.min(a.x, b.x) - radius, y: a.y, z: Math.min(a.z, b.z) - radius },
      max: { x: Math.max(a.x, b.x) + radius, y: b.y, z: Math.max(a.z, b.z) + radius },
    };
    return !foreign
      .inBounds(body)
      .some((obstacle) => sweptBodyIntersectsSolid(a, b, radius, a.y + 1e-6, b.y - 1e-6, obstacle));
  };
  return {
    get movementTerrain() {
      refresh();
      return movementTerrain();
    },
    allowPrivateFlightSupport: !!gm.publicPlayerPresentation,
    hasFlightSupport(x, z, belowFeet) {
      refresh();
      const key = `flight:${x}:${z}:${belowFeet}`;
      if (supports.has(key)) return supports.get(key);
      const map = world?.getMapSnapshot?.(mapId);
      const localSupport =
        map?.grid.exteriorWalls === true &&
        !map.grid.interiorMask[Math.floor(z / 5)]?.[Math.floor(x / 5)]
          ? null
          : gm.terrainEngine.geometry.findSupport(x, z, {
              belowFeet: belowFeet + 1e-6,
            });
      const support =
        localSupport ||
        (world
          ? world.findSupportBelow(
              world.toCampaignPosition(mapId, local({ x, y: belowFeet + 1e-6, z })),
              { mapId, geometry: gm.terrainEngine.geometry }
            )
          : null);
      return remember(supports, key, !!support);
    },
    projectFlightHeight(x, z, belowFeet) {
      refresh();
      const key = `flight-projection:${x}:${z}:${belowFeet}`;
      if (supports.has(key)) return supports.get(key);
      const support = world
        ? world.findSupportBelow(
            world.toCampaignPosition(mapId, local({ x, y: belowFeet + 1e-6, z })),
            { mapId, geometry: gm.terrainEngine.geometry }
          )
        : gm.terrainEngine.geometry.findSupport(x, z, { belowFeet: belowFeet + 1e-6 });
      if (!support && !gm.publicPlayerPresentation)
        throw new Error('The flight outline lost its physical support below');
      const height = support
        ? world
          ? world.toMapPosition(mapId, support.positionFeet).y / unit
          : support.heightFeet
        : belowFeet;
      return remember(supports, key, height);
    },
    isOccupiedSpaceClear(point, height = bodyHeightFeet) {
      if (!occupiedBounds.length) return true;
      const bounds = bodyAt(point, height);
      return !occupancy
        .inBounds(bounds)
        .some((obstacle) => boundsIntersectSolid(bounds, obstacle, 1e-6));
    },
    mayOccupy(point, height = bodyHeightFeet) {
      refresh();
      if (avoidDeepWater && waterRequiresSwimming(media, point, height)) return false;
      const bounds = bodyAt(point, height);
      return (
        gm.terrainEngine.geometry.isGroundSpaceClear(bounds, point.y + MAX_STEP_HEIGHT_FEET) &&
        obstaclesClear(bounds, point)
      );
    },
    get widthFeet() {
      return gm.terrainEngine.geometry.widthFeet;
    },
    get depthFeet() {
      return gm.terrainEngine.geometry.depthFeet;
    },
    get hasCurves() {
      refresh();
      return gm.terrainEngine.geometry.hasCurves;
    },
    getSupportSearchBounds(heightFeet) {
      refresh();
      return gm.terrainEngine.geometry.getSupportSearchBounds?.(heightFeet) ?? null;
    },
    getPartition(bounds = null) {
      refresh();
      const base = bounds
        ? gm.terrainEngine.geometry.getPartition(bounds)
        : (partition ??= gm.terrainEngine.geometry.getPartition());
      if (!occupiedBounds.length) return base;
      const x = new Set(base.x);
      const z = new Set(base.z);
      const occupiedCorners = [];
      const region = bounds ?? {
        min: { x: 0, z: 0 },
        max: {
          x: gm.terrainEngine.geometry.widthFeet,
          z: gm.terrainEngine.geometry.depthFeet,
        },
      };
      for (const obstacle of occupancy.inBounds({
        min: { x: region.min.x - radius, z: region.min.z - radius },
        max: { x: region.max.x + radius, z: region.max.z + radius },
      })) {
        if (bounds && (obstacle.max.y <= bounds.min.y || obstacle.min.y >= bounds.max.y)) continue;
        for (const cut of [obstacle.min.x - radius, obstacle.max.x + radius])
          if (cut > region.min.x && cut < region.max.x) x.add(cut);
        for (const cut of [obstacle.min.z - radius, obstacle.max.z + radius])
          if (cut > region.min.z && cut < region.max.z) z.add(cut);
        for (const x of [obstacle.min.x - radius, obstacle.max.x + radius])
          for (const z of [obstacle.min.z - radius, obstacle.max.z + radius])
            if (
              x >= region.min.x - 1e-8 &&
              x <= region.max.x + 1e-8 &&
              z >= region.min.z - 1e-8 &&
              z <= region.max.z + 1e-8
            )
              occupiedCorners.push({ x, z });
      }
      return {
        ...base,
        x: [...x].sort((a, b) => a - b),
        z: [...z].sort((a, b) => a - b),
        occupiedCorners,
      };
    },
    isCurvedSupport(id) {
      refresh();
      return gm.terrainEngine.geometry.isCurvedSupport(id);
    },
    getNavigationPoints(heightFeet = null) {
      refresh();
      if (heightFeet !== null && !Number.isFinite(heightFeet))
        throw new Error('Navigation anchors require a finite flight elevation');
      const points = [
        ...gm.terrainEngine.geometry.getNavigationPoints(),
        ...(world?.getPlannedStairNavigationPoints?.(mapId) || []),
      ];
      const seen = new Set(points.map((point) => `${point.x}:${point.y}:${point.z}`));
      const geometry = gm.terrainEngine.geometry;
      const board = {
        min: { x: 0, z: 0 },
        max: { x: geometry.widthFeet, z: geometry.depthFeet },
      };
      for (const bounds of [...cover.inBounds(board), ...occupancy.inBounds(board)]) {
        const corners = [
          [bounds.min.x - radius, bounds.min.z - radius],
          [bounds.max.x + radius, bounds.min.z - radius],
          [bounds.max.x + radius, bounds.max.z + radius],
          [bounds.min.x - radius, bounds.max.z + radius],
        ];
        for (let edge = 0; edge < corners.length; edge++) {
          const a = corners[edge],
            b = corners[(edge + 1) % corners.length];
          const divisions = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 5));
          for (let i = 0; i < divisions; i++) {
            const x = a[0] + ((b[0] - a[0]) * i) / divisions;
            const z = a[1] + ((b[1] - a[1]) * i) / divisions;
            if (
              x < radius ||
              z < radius ||
              x > geometry.widthFeet - radius ||
              z > geometry.depthFeet - radius
            )
              continue;
            const support =
              heightFeet === null
                ? geometry.findSupport(x, z, {
                    belowFeet: bounds.min.y + MAX_STEP_HEIGHT_FEET,
                    clearanceFeet: 0,
                  })
                : { heightFeet };
            if (
              !support ||
              bounds.min.y >= support.heightFeet + bodyHeightFeet ||
              bounds.max.y <= support.heightFeet
            )
              continue;
            const key = `${x}:${support.heightFeet}:${z}`;
            if (
              seen.has(key) ||
              !obstaclesClear({
                min: { x: x - radius, y: support.heightFeet + 1e-6, z: z - radius },
                max: {
                  x: x + radius,
                  y: support.heightFeet + bodyHeightFeet - 1e-6,
                  z: z + radius,
                },
              })
            )
              continue;
            seen.add(key);
            points.push({ x, y: support.heightFeet, z, clearance: true });
          }
        }
      }
      return points;
    },
    isGroundSpaceClear(bounds, belowFeet) {
      refresh();
      return (
        gm.terrainEngine.geometry.isGroundSpaceClear(bounds, belowFeet) && obstaclesClear(bounds)
      );
    },
    findSupport(x, z, options) {
      refresh();
      const clearanceFeet = options.clearanceFeet ?? 0;
      const surfaceId = options.surfaceId ?? '';
      if (
        !supportQuery ||
        supportQuery.belowFeet !== options.belowFeet ||
        supportQuery.clearanceFeet !== clearanceFeet ||
        supportQuery.surfaceId !== surfaceId
      )
        supportQuery = {
          belowFeet: options.belowFeet,
          clearanceFeet,
          surfaceId,
          prefix: `support:${options.belowFeet}:${clearanceFeet}:${surfaceId}:`,
        };
      const key = `${supportQuery.prefix}${x}:${z}`;
      if (supports.has(key)) return supports.get(key);
      const map = world?.getMapSnapshot?.(mapId);
      if (
        map?.grid.exteriorWalls === true &&
        !map.grid.interiorMask[Math.floor(z / 5)]?.[Math.floor(x / 5)]
      )
        return null;
      let support = gm.terrainEngine.geometry.findSupport(x, z, options);
      const point =
        world && Number.isFinite(options.belowFeet)
          ? world.toCampaignPosition(mapId, {
              x: x * unit,
              y: options.belowFeet * unit,
              z: z * unit,
            })
          : null;
      const higherForeign =
        point &&
        (!support ||
          foreign
            .atPoint(point.x, point.z)
            .some(
              (obstacle) =>
                obstacle.min.x <= point.x + 1e-6 &&
                obstacle.max.x >= point.x - 1e-6 &&
                obstacle.min.z <= point.z + 1e-6 &&
                obstacle.max.z >= point.z - 1e-6 &&
                obstacle.min.y <= point.y + 1e-6 &&
                obstacle.max.y > point.y - options.belowFeet + support.heightFeet + 1e-6
            ));
      const physical =
        point && higherForeign
          ? world.findSupportBelow(point, { mapId, geometry: gm.terrainEngine.geometry })
          : null;
      if (physical && (!support || physical.mapId === mapId)) {
        const local = world.toMapPosition(mapId, physical.positionFeet);
        const heightFeet = local.y / unit;
        if (!support || heightFeet > support.heightFeet + 1e-6) {
          if (physical.mapId === mapId && physical.surfaceId?.startsWith('hatch:')) {
            // A closed hatch supports this map even when terrain also exists below the shaft.
            support = world.findLocalSupport(mapId, local, {
              surfaceId: physical.surfaceId,
              clearanceFeet: options.clearanceFeet ?? 0,
              geometry: gm.terrainEngine.geometry,
            });
          } else if (!support) {
            support = {
              id: physical.surfaceId || 'terrain',
              heightFeet,
              layerId: 'ground',
              requiresTransfer: physical.mapId !== mapId,
            };
          } else support = null;
        }
      }
      if (support && options.surfaceId != null && support.id !== options.surfaceId) support = null;
      if (
        support &&
        physical &&
        world.toMapPosition(mapId, physical.positionFeet).y / unit > support.heightFeet + 1e-6
      )
        support = null;
      if (
        support &&
        avoidDeepWater &&
        waterRequiresSwimming(media, { x, y: support.heightFeet, z }, bodyHeightFeet)
      )
        support = null;
      return remember(supports, key, support);
    },
    isSpaceClear(bounds) {
      refresh();
      return (
        !waterBlocked(bounds) &&
        gm.terrainEngine.geometry.isSpaceClear(bounds) &&
        obstaclesClear(bounds)
      );
    },
    isSweptGroundSpaceClear(start, end, radius, bottom, top, belowFeet) {
      refresh();
      const clearance = gm.terrainEngine.geometry.getSweptGroundClearance(
        start,
        end,
        radius,
        bottom,
        top,
        belowFeet
      );
      // The supporting step can raise required headroom, not the actor's feet above other obstacles.
      return clearance !== null && sweptObstaclesClear(start, end, radius, bottom, clearance.top);
    },
    isSweptSpaceClear(start, end, radius, bottom, top, belowFeet = null) {
      if (belowFeet !== null)
        return this.isSweptGroundSpaceClear(start, end, radius, bottom, top, belowFeet);
      refresh();
      return (
        gm.terrainEngine.geometry.isSweptSpaceClear(start, end, radius, bottom, top) &&
        sweptObstaclesClear(start, end, radius, bottom, top)
      );
    },
  };
}
