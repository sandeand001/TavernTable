import {
  logicalPassageElevationFeet,
  logicalPassageEndpoint,
  logicalPassageMapEndpoint,
  logicalPassageWallPlane,
} from './CampaignLogicalPassageTravel.js';
import { campaignToMapFeet, mapFeetToCampaign } from './CampaignCoordinates.js';
import { physicalSightObstacles } from './CreatureVisibility.js';
import { physicalSegmentSight } from './PhysicalMapQueries.js';
import { interiorStairLayout } from './InteriorStairGeometry.js';

const SIDES = {
  north: { axis: 'z', direction: -1 },
  east: { axis: 'x', direction: 1 },
  south: { axis: 'z', direction: 1 },
  west: { axis: 'x', direction: -1 },
};
const EPS = 1e-6;

function boundaryFeet(map, end, widthFeet = 5, campaignWorld = null, passage = null) {
  const endpoint =
    campaignWorld && passage
      ? logicalPassageMapEndpoint(campaignWorld, passage, map, end)
      : logicalPassageEndpoint(map, end);
  const { world } = endpoint;
  const point = {
    x: (world.x * 5) / map.grid.tileWorldSize,
    y: (world.y * 5) / map.grid.tileWorldSize,
    z: (world.z * 5) / map.grid.tileWorldSize,
  };
  const { axis } = SIDES[end.side];
  point[axis] = logicalPassageWallPlane(map, end);
  const along = axis === 'x' ? 'z' : 'x';
  point[along] += (widthFeet - 5) / 2;
  return point;
}

function transformSolid(solid, { origin, basis }) {
  const min = {};
  const max = {};
  for (const axis of ['x', 'y', 'z']) {
    min[axis] = origin[axis];
    max[axis] = origin[axis];
    for (const [index, input] of ['x', 'y', 'z'].entries()) {
      const factor = basis[index][axis];
      min[axis] += factor * (factor < 0 ? solid.max[input] : solid.min[input]);
      max[axis] += factor * (factor < 0 ? solid.min[input] : solid.max[input]);
    }
  }
  return {
    ...solid,
    min,
    max,
    ...(solid.planes
      ? {
          planes: solid.planes.map(({ normal, distance }) => {
            const rotated = Object.fromEntries(
              ['x', 'y', 'z'].map((axis) => [
                axis,
                basis[0][axis] * normal.x + basis[1][axis] * normal.y + basis[2][axis] * normal.z,
              ])
            );
            return {
              normal: rotated,
              distance:
                distance + rotated.x * origin.x + rotated.y * origin.y + rotated.z * origin.z,
            };
          }),
        }
      : {}),
  };
}

function mergeUnboundedSightObstacles(solids) {
  const result = [];
  const columns = new Map();
  for (const solid of solids) {
    if (!solid.unboundedBelow || solid.planes) {
      result.push(solid);
      continue;
    }
    const key = JSON.stringify([
      solid.min.x,
      solid.max.x,
      solid.min.z,
      solid.max.z,
      solid.layerId || null,
    ]);
    const index = columns.get(key);
    if (index === undefined) {
      columns.set(key, result.length);
      result.push(solid);
      continue;
    }
    const previous = result[index];
    if (solid.max.y < previous.min.y || previous.max.y < solid.min.y) {
      result.push(solid);
      continue;
    }
    if (solid.max.y > previous.max.y || solid.min.y < previous.min.y) {
      const higher = solid.max.y > previous.max.y ? solid : previous;
      result[index] = {
        ...higher,
        min: { ...higher.min, y: Math.min(previous.min.y, solid.min.y) },
        max: { ...higher.max, y: Math.max(previous.max.y, solid.max.y) },
      };
    }
  }
  return result;
}

function sightBeam(eye, openings) {
  // Aperture edges and crossing order each constrain the far point to a half-space.
  const planes = [];
  let previous = null;
  const add = (normal, distance) => {
    const length = Math.hypot(normal.x, normal.y, normal.z);
    if (length <= EPS) return distance >= -EPS;
    planes.push({
      normal: { x: normal.x / length, y: normal.y / length, z: normal.z / length },
      distance: distance / length,
    });
    return true;
  };
  for (const opening of openings) {
    const { axis, direction, along } = opening;
    if (opening.inside) {
      if (
        axis !== 'y' ||
        ![-1, 1].includes(direction) ||
        (previous &&
          (previous.axis !== 'y' || previous.direction !== direction || previous.distance !== 0))
      )
        return null;
      if (!previous) add({ x: 0, y: -direction, z: 0 }, -direction * eye.y);
      previous = { axis, direction, distance: 0 };
      continue;
    }
    const distance = direction * (opening.plane - eye[axis]);
    if (distance <= EPS) return null;
    const beyond = { x: 0, y: 0, z: 0, [axis]: -direction };
    add(beyond, -direction * opening.plane);
    const dimensions =
      axis === 'y'
        ? [
            ['x', opening.minX, opening.maxX],
            ['z', opening.minZ, opening.maxZ],
          ]
        : [
            [along, opening.minAlong, opening.maxAlong],
            ['y', opening.floor, opening.floor + 8],
          ];
    for (const [dimension, low, high] of dimensions) {
      for (const [edge, sign] of [
        [low, -1],
        [high, 1],
      ]) {
        const normal = { x: 0, y: 0, z: 0 };
        normal[dimension] += sign * distance;
        normal[axis] += sign * (eye[dimension] - edge) * direction;
        add(normal, normal[dimension] * eye[dimension] + normal[axis] * eye[axis]);
      }
    }
    if (previous) {
      const normal = { x: 0, y: 0, z: 0 };
      normal[axis] += previous.distance * direction;
      normal[previous.axis] -= distance * previous.direction;
      if (!add(normal, normal.x * eye.x + normal.y * eye.y + normal.z * eye.z)) return null;
    }
    previous = { axis, direction, distance };
  }
  return planes;
}

function createSightQuery(world, rootMapId) {
  const passages = new Map();
  const allPassages = world.getLogicalPassages();
  for (const passage of allPassages) {
    if (
      passage.version !== 2 ||
      !['door', 'chamber', 'outside'].includes(passage.kind) ||
      (passage.kind === 'door' && passage.open !== true)
    )
      continue;
    for (const end of passage.ends) {
      if (!passages.has(end.mapId)) passages.set(end.mapId, []);
      passages.get(end.mapId).push(passage);
    }
  }
  const shafts = new Map();
  const passageById = new Map(allPassages.map((passage) => [passage.id, passage]));
  for (const layout of world.getInteriorLayouts()) {
    if (!layout.connectorFixtureVersion === 4) continue;
    const maps = new Map(layout.areas.map(({ areaId, mapId }) => [areaId, mapId]));
    const passageIds = new Map(
      layout.connections.map(({ connectionId, passageId }) => [connectionId, passageId])
    );
    const areas = new Map(layout.plan.areas.map((area) => [area.id, area]));
    const floors = new Map(layout.plan.floors.map((floor) => [floor.id, floor.elevationFeet]));
    for (const connection of layout.plan.connections) {
      const passage = passageById.get(passageIds.get(connection.id));
      const flight =
        layout.connectorFixtureVersion === 4 &&
        ['stairs', 'spiral-stairs', 'ramp'].includes(connection.kind)
          ? interiorStairLayout(layout.plan, connection)
          : null;
      if (
        !['ladder', 'rope'].includes(connection.kind) &&
        !flight &&
        !(layout.connectorFixtureVersion === 4 && connection.kind === 'trap-door')
      )
        continue;
      const [a, b] = connection.ends;
      const upper =
        floors.get(areas.get(a.areaId).floorId) > floors.get(areas.get(b.areaId).floorId) ? a : b;
      const upperId = maps.get(upper.areaId);
      const upperMap = world.getMapSnapshot(upperId);
      const upperEnd = passage.ends.find((end) => end.mapId === upperId);
      const lowerEnd = passage.ends.find((end) => end.mapId !== upperId);
      const upperFloor = logicalPassageElevationFeet(upperMap, upperEnd);
      const lowerFloor = logicalPassageElevationFeet(
        world.getMapSnapshot(lowerEnd.mapId),
        lowerEnd
      );
      const hole = world
        .getMapGeometry(upperId)
        .getVolume(`${upper.areaId}:${flight ? 'stairs' : 'shaft'}:opening:${connection.id}`);
      if (
        !hole?.throughTerrain ||
        upperFloor <= lowerFloor + EPS ||
        hole.bounds.max.y < upperFloor - upperMap.originFeet.y - EPS
      )
        continue;
      const shaft = { bounds: hole.bounds, upperEnd, upperFloor, flight };
      for (const first of passage.ends) {
        const second = passage.ends.find((end) => end.mapId !== first.mapId);
        if (!shafts.has(first.mapId)) shafts.set(first.mapId, []);
        shafts.get(first.mapId).push({ passage, first, second, shaft });
      }
    }
  }
  const root = world.getMapSnapshot(rootMapId);
  return {
    world,
    revision: world.mapRevision,
    rootTurns: root.quarterTurns,
    maps: new Map([[rootMapId, root]]),
    obstacles: new Map(),
    projectedObstacles: new Map(),
    openings: new Map(),
    passages,
    shafts,
  };
}

function openingsFor(query, source, mapFor) {
  if (query.openings.has(source.id)) return query.openings.get(source.id);
  // Only doors with the same virtual alignment and floor heights can form one aperture.
  const groups = new Map();
  for (const passage of query.passages.get(source.id) ?? []) {
    const first = passage.ends.find((end) => end.mapId === source.id);
    const second = passage.ends.find((end) => end.mapId !== source.id);
    const target = mapFor(second.mapId);
    const key = JSON.stringify([
      target.id,
      first.side,
      second.side,
      first.offsetFeet - second.offsetFeet,
      first.wallFeet,
      second.wallFeet,
      boundaryFeet(source, first).y,
      boundaryFeet(target, second).y,
    ]);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push({ passage, first, second });
  }
  const openings = [];
  for (const group of groups.values()) {
    group.sort((a, b) => a.first.offsetFeet - b.first.offsetFeet);
    let current = null;
    for (const entry of group) {
      if (
        current &&
        entry.first.offsetFeet === current.first.offsetFeet + current.widthFeet &&
        entry.second.offsetFeet === current.second.offsetFeet + current.widthFeet
      )
        current.widthFeet += 5;
      else {
        current = { ...entry, widthFeet: 5 };
        openings.push(current);
      }
    }
  }
  openings.push(...(query.shafts.get(source.id) ?? []));
  query.openings.set(source.id, openings);
  return openings;
}

export function logicalPassageSight(
  world,
  observer,
  creatures,
  { sourceObstacles = null, fromSight = null } = {}
) {
  if (!world || !observer?.mapId || !observer.pose?.world || !Array.isArray(creatures))
    throw new Error('Logical passage sight requires an observer and creatures');
  const query = fromSight?.query ?? createSightQuery(world, observer.mapId);
  if (query.world !== world || query.revision !== world.mapRevision)
    throw new Error('The interior changed while calculating connected-room sight');
  const mapFor = (id) => {
    if (!query.maps.has(id)) query.maps.set(id, world.getMapSnapshot(id));
    return query.maps.get(id);
  };
  const obstaclesFor = (id) => {
    if (!query.obstacles.has(id)) query.obstacles.set(id, physicalSightObstacles(world, id));
    return query.obstacles.get(id);
  };
  const source = mapFor(fromSight?.targetMapId ?? observer.mapId);
  const visited = fromSight?.visitedMapIds ?? new Set([source.id]);
  let passages = openingsFor(query, source, mapFor);
  if (!fromSight && source.grid.plannedInterior !== true)
    passages = passages.filter(({ second }) => mapFor(second.mapId).grid.plannedInterior === true);
  if (!passages.length) return [];
  const origin = world.toCampaignPosition(observer.mapId, observer.pose.world);
  const eye = { ...origin, y: origin.y + 4 };
  const observerObstacles = fromSight?.obstacles ?? sourceObstacles ?? obstaclesFor(source.id);
  if (!Array.isArray(observerObstacles))
    throw new Error('Logical passage sight requires valid obstacles');
  const rotation = { originFeet: { x: 0, y: 0, z: 0 }, quarterTurns: query.rootTurns };
  const rotate = (point) => mapFeetToCampaign(rotation, point);
  return passages.flatMap(({ passage, first, second, widthFeet, shaft }) => {
    if (visited.has(second.mapId)) return [];
    const target = mapFor(second.mapId);
    const sourceToVirtual = (point) =>
      fromSight
        ? Object.fromEntries(
            Object.entries(rotate(point)).map(([axis, value]) => [
              axis,
              fromSight.virtualOrigin[axis] + value,
            ])
          )
        : mapFeetToCampaign(source, point);
    let virtualOrigin;
    let opening;
    if (shaft) {
      const sourceHeight = logicalPassageElevationFeet(source, first);
      const targetHeight = logicalPassageElevationFeet(target, second);
      const sourceFloor = sourceHeight - source.originFeet.y;
      const targetFloor = targetHeight - target.originFeet.y;
      const lowerExit = shaft.flight?.lowerPath.at(-1);
      const upperExit = shaft.flight?.upperPath.at(-1);
      const sourceExit =
        shaft.flight && first.mapId === shaft.upperEnd.mapId ? upperExit : lowerExit;
      const targetExit =
        shaft.flight && second.mapId === shaft.upperEnd.mapId ? upperExit : lowerExit;
      const sourceAnchor = sourceToVirtual({
        x: shaft.flight ? sourceExit.x : first.xFeet + 2.5,
        y: sourceFloor,
        z: shaft.flight ? sourceExit.z : first.zFeet + 2.5,
      });
      const targetAnchor = rotate({
        x: shaft.flight ? targetExit.x : second.xFeet + 2.5,
        y: targetFloor,
        z: shaft.flight ? targetExit.z : second.zFeet + 2.5,
      });
      virtualOrigin = {
        x: sourceAnchor.x - targetAnchor.x,
        y: sourceAnchor.y - targetAnchor.y + targetHeight - sourceHeight,
        z: sourceAnchor.z - targetAnchor.z,
      };
      const corners = [shaft.bounds.min.x, shaft.bounds.max.x].flatMap((x) =>
        [shaft.bounds.min.z, shaft.bounds.max.z].map((z) =>
          sourceToVirtual({
            x: shaft.flight
              ? x + (first.mapId === shaft.upperEnd.mapId ? 0 : lowerExit.x - upperExit.x)
              : first.xFeet + x - shaft.upperEnd.xFeet,
            y: sourceFloor,
            z: shaft.flight
              ? z + (first.mapId === shaft.upperEnd.mapId ? 0 : lowerExit.z - upperExit.z)
              : first.zFeet + z - shaft.upperEnd.zFeet,
          })
        )
      );
      opening = {
        axis: 'y',
        direction: targetHeight > sourceHeight ? 1 : -1,
        plane: sourceAnchor.y + shaft.upperFloor - sourceHeight,
        minX: Math.min(...corners.map((point) => point.x)),
        maxX: Math.max(...corners.map((point) => point.x)),
        minZ: Math.min(...corners.map((point) => point.z)),
        maxZ: Math.max(...corners.map((point) => point.z)),
      };
      if (
        (!fromSight ||
          fromSight.openings.every(
            (entry) => entry.inside === true && entry.direction === opening.direction
          )) &&
        opening.direction * (opening.plane - eye.y) <= EPS &&
        eye.x > opening.minX + EPS &&
        eye.x < opening.maxX - EPS &&
        eye.z > opening.minZ + EPS &&
        eye.z < opening.maxZ - EPS
      )
        opening.inside = true;
      if (passage.kind === 'trap-door' && !passage.open && !opening.inside) return [];
    } else {
      const sourceBoundary = sourceToVirtual(
        boundaryFeet(source, first, widthFeet, world, passage)
      );
      const rotatedBoundary = rotate(boundaryFeet(target, second, widthFeet, world, passage));
      virtualOrigin = Object.fromEntries(
        ['x', 'y', 'z'].map((axis) => [axis, sourceBoundary[axis] - rotatedBoundary[axis]])
      );
      const side = SIDES[first.side];
      const normal = rotate({ x: 0, y: 0, z: 0, [side.axis]: side.direction });
      const axis = normal.x ? 'x' : 'z';
      const direction = normal[axis];
      const wallDepth = Math.max(
        world.getExteriorInteriorWalls?.(source.id)?.passageDepthFeet ??
          world.getExteriorCavernWalls?.(source.id)?.paddingFeet ??
          0,
        world.getExteriorInteriorWalls?.(target.id)?.passageDepthFeet ??
          world.getExteriorCavernWalls?.(target.id)?.paddingFeet ??
          0
      );
      virtualOrigin[axis] += direction * wallDepth;
      const along = axis === 'x' ? 'z' : 'x';
      opening = {
        axis,
        direction,
        along,
        plane: sourceBoundary[axis],
        minAlong: sourceBoundary[along] - widthFeet / 2,
        maxAlong: sourceBoundary[along] + widthFeet / 2,
        floor: sourceBoundary.y,
      };
    }
    const rawTransform = (point) => {
      const rotated = rotate(campaignToMapFeet(target, point));
      return Object.fromEntries(
        ['x', 'y', 'z'].map((axis) => [axis, virtualOrigin[axis] + rotated[axis]])
      );
    };
    const transformOrigin = rawTransform({ x: 0, y: 0, z: 0 });
    const basis = ['x', 'y', 'z'].map((axis) => {
      const point = rawTransform({
        x: axis === 'x' ? 1 : 0,
        y: axis === 'y' ? 1 : 0,
        z: axis === 'z' ? 1 : 0,
      });
      return Object.fromEntries(
        ['x', 'y', 'z'].map((key) => [key, point[key] - transformOrigin[key]])
      );
    });
    const targetToVirtual = rawTransform;
    const openings = [...(fromSight?.openings ?? []), opening];
    const clipPlanes = sightBeam(eye, openings);
    if (!clipPlanes) return [];
    const projectionKey = JSON.stringify([target.id, virtualOrigin]);
    if (!query.projectedObstacles.has(projectionKey))
      query.projectedObstacles.set(
        projectionKey,
        obstaclesFor(target.id).map((solid) =>
          transformSolid(solid, { origin: transformOrigin, basis })
        )
      );
    // Keep door frames and full solids intact for self-occlusion and column merging.
    // Only shaft projections exclude blockers wholly beyond the other floor's opening.
    const boundary = opening.inside ? eye[opening.axis] : opening.plane;
    const obstacles = mergeUnboundedSightObstacles([
      ...observerObstacles,
      ...query.projectedObstacles.get(projectionKey).filter((solid) => {
        if (opening.axis !== 'y' || (opening.direction < 0 && solid.unboundedBelow)) return true;
        const bound = opening.direction > 0 ? solid.max[opening.axis] : solid.min[opening.axis];
        return opening.direction * (bound - boundary) > EPS;
      }),
    ]);
    const visible = creatures.filter((creature) => {
      if (creature.mapId !== target.id) return false;
      const position = targetToVirtual(world.toCampaignPosition(target.id, creature.pose.world));
      return [2.5, 4.5].some((height) => {
        const point = { ...position, y: position.y + height };
        return (
          clipPlanes.every(
            ({ normal, distance }) =>
              normal.x * point.x + normal.y * point.y + normal.z * point.z < distance - EPS
          ) && physicalSegmentSight(eye, point, obstacles)
        );
      });
    });
    return [
      {
        passageId: passage.id,
        targetMapId: target.id,
        virtualOrigin,
        targetToVirtual,
        opening,
        openings,
        clipPlanes,
        obstacles,
        creatures: visible,
        visitedMapIds: new Set([...visited, target.id]),
        query,
      },
    ];
  });
}
