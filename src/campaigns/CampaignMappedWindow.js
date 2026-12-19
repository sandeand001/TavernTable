import { planConnection } from './CampaignConnections.js';
import { mappedWindowConnection, mappedWindowView } from './CampaignLogicalPassages.js';
import { openingSurfaceGrip } from './CampaignSurfaceClimb.js';
import { TerrainGeometry } from '../terrain/TerrainGeometry.js';
import { mapGeometryObstacles } from './PhysicalMapQueries.js';

function rotate(point, turns) {
  switch (turns) {
    case 0:
      return { x: point.x, y: point.y, z: point.z };
    case 1:
      return { x: -point.z, y: point.y, z: point.x };
    case 2:
      return { x: -point.x, y: point.y, z: -point.z };
    case 3:
      return { x: point.z, y: point.y, z: -point.x };
    default:
      throw new Error('The mapped window has an invalid orientation');
  }
}

function mappedWindowWorld(world, passage, options) {
  const outsideId = passage.ends[0].mapId;
  const insideId = passage.ends[1].mapId;
  // A single flight queries the facade many times. All queries share the
  // same checkpoint; none needs an editable copy of the town.
  const outside = world.getMapSnapshot(outsideId);
  const inside = world.getMapSnapshot(insideId);
  const sourceGeometry =
    options.mapId === outsideId && options.geometry
      ? options.geometry
      : world.getMapGeometry(outsideId);
  const castleRoom = passage.building.castleRoom === true;
  const prefix = passage.building.structureId;
  const representations = new Set([
    `${prefix}-native-representation-block`,
    `${prefix}-native-chapel-representation`,
    `${prefix}-native-tavern-representation-main`,
    `${prefix}-native-tavern-representation-wing`,
  ]);
  let exteriorGeometry = sourceGeometry;
  if (!castleRoom) {
    const snapshot = sourceGeometry.save();
    exteriorGeometry = new TerrainGeometry({
      widthFeet: outside.grid.cols * 5,
      depthFeet: outside.grid.rows * 5,
      getTerrainHeightFeet: (x, z) =>
        (outside.terrain.heights[Math.floor(z / 5)][Math.floor(x / 5)] *
          outside.terrain.worldElevationUnit *
          5) /
        outside.grid.tileWorldSize,
    });
    // The exterior stand-in fills a different location, not the mapped interior.
    exteriorGeometry.load({
      ...snapshot,
      volumes: snapshot.volumes.filter((volume) => !representations.has(volume.id)),
    });
  }
  const local = (map, point) => {
    const unit = map.grid.tileWorldSize / 5;
    return { x: point.x * unit, y: point.y * unit, z: point.z * unit };
  };
  const interiorAnchor = world.toCampaignPosition(insideId, local(inside, passage.window.interior));
  const facadeAnchor = world.toCampaignPosition(outsideId, local(outside, passage.window.facade));
  const turns = passage.window.quarterTurns;
  const transform = (point, inverse = false) => {
    const from = inverse ? facadeAnchor : interiorAnchor;
    const to = inverse ? interiorAnchor : facadeAnchor;
    const delta = rotate(
      { x: point.x - from.x, y: point.y - from.y, z: point.z - from.z },
      inverse ? (4 - turns) % 4 : turns
    );
    return { x: to.x + delta.x, y: to.y + delta.y, z: to.z + delta.z };
  };
  const bounds = (value) => {
    const corners = [value.min.x, value.max.x].flatMap((x) =>
      [value.min.y, value.max.y].flatMap((y) =>
        [value.min.z, value.max.z].map((z) => transform({ x, y, z }))
      )
    );
    return {
      min: Object.fromEntries(
        ['x', 'y', 'z'].map((axis) => [axis, Math.min(...corners.map((p) => p[axis]))])
      ),
      max: Object.fromEntries(
        ['x', 'y', 'z'].map((axis) => [axis, Math.max(...corners.map((p) => p[axis]))])
      ),
    };
  };
  const translate = transform({ x: 0, y: 0, z: 0 });
  const solid = (value) => ({
    ...value,
    ...bounds(value),
    ...(value.planes
      ? {
          planes: value.planes.map(({ normal, distance }) => {
            const rotated = rotate(normal, turns);
            return {
              normal: rotated,
              distance:
                distance +
                rotated.x * translate.x +
                rotated.y * translate.y +
                rotated.z * translate.z,
            };
          }),
        }
      : {}),
  });
  const proxy = Object.create(world);
  proxy.getMap = (id) => world.getMapSnapshot(id);
  const insideObstacles = new Map();
  proxy.toCampaignPosition = (mapId, point) =>
    mapId === insideId
      ? transform(world.toCampaignPosition(mapId, point))
      : world.toCampaignPosition(mapId, point);
  proxy.toMapPosition = (mapId, point) =>
    mapId === insideId
      ? world.toMapPosition(mapId, transform(point, true))
      : world.toMapPosition(mapId, point);
  proxy.toCampaignBounds = (mapId, value) =>
    mapId === insideId
      ? bounds(world.toCampaignBounds(mapId, value))
      : world.toCampaignBounds(mapId, value);
  proxy.sharesLocation = (a, b) =>
    [outsideId, insideId].includes(a) && [outsideId, insideId].includes(b)
      ? true
      : world.sharesLocation(a, b);
  proxy.getObstacles = (options = {}) => {
    const live = (id) => ({
      mapId: id,
      ...(options.mapId === id && options.geometry ? { geometry: options.geometry } : {}),
      ...(options.mapId === id && options.coverBounds ? { coverBounds: options.coverBounds } : {}),
    });
    const active = live(insideId);
    // Other enlarged castle rooms do not occupy space outside this casement.
    const roomSolids = castleRoom
      ? [
          ...mapGeometryObstacles(
            inside,
            active.geometry ?? world.getMapGeometry(insideId),
            insideObstacles
          ),
          ...(active.coverBounds ?? inside.terrain.coverBounds ?? []).map((cover) =>
            world.toCampaignBounds(insideId, cover)
          ),
        ]
      : world.getObstacles(active);
    return [
      ...world.getObstacles({ ...live(outsideId), geometry: exteriorGeometry }),
      ...roomSolids
        // The real facade already supplies the mapped window's boundary collision.
        .filter((entry) => !entry.outsideInteriorFootprint && !entry.interiorBoundary)
        .map(solid),
    ];
  };
  proxy.findSupportBelow = (point, options = {}) =>
    world.findSupportBelow(point, {
      mapId: outsideId,
      ...(options.mapId === outsideId && options.geometry ? { geometry: options.geometry } : {}),
    });
  proxy.openingSurfaceGrip = (mapId, point, id, options) =>
    openingSurfaceGrip(proxy, mapId, point, id, options);
  return proxy;
}

export function planMappedWindow(world, passage, mapId, localWorld, options = {}) {
  const proxy = mappedWindowWorld(world, passage, options);
  const view = mappedWindowView(world, passage, passage.ends[1].mapId);
  const outline = view.openingOutlineFeet;
  const openingWidth = outline
    ? Math.max(...outline.map(([x]) => x)) - Math.min(...outline.map(([x]) => x))
    : view.widthFeet;
  const climbOptions =
    openingWidth < view.widthFeet - 1e-6 ? { ...options, centerMappedWindow: true } : options;
  const plan = planConnection(
    proxy,
    mappedWindowConnection(passage),
    mapId,
    localWorld,
    climbOptions
  );
  if (plan.targetMapId === mapId) return plan;
  const start = world.toCampaignPosition(mapId, localWorld);
  const end = world.toCampaignPosition(plan.targetMapId, plan.targetWorld);
  const visual = plan.openingCrossing
    ? {
        start: proxy.toMapPosition(plan.targetMapId, proxy.toCampaignPosition(mapId, localWorld)),
        route: plan.routeFeet.map((point) => proxy.toMapPosition(plan.targetMapId, point)),
        inner: proxy.toMapPosition(plan.targetMapId, plan.openingCrossing.innerFeet),
        sill: proxy.toMapPosition(plan.targetMapId, plan.openingCrossing.sillFeet),
        inside: proxy.toMapPosition(plan.targetMapId, plan.openingCrossing.insideFeet),
      }
    : null;
  return {
    ...plan,
    routeFeet: [start, end],
    ...(visual ? { mappedWindowVisual: visual } : {}),
  };
}
