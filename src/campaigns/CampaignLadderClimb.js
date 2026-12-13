import {
  campaignToMapFeet,
  localWorldToCampaign,
  mapFeetToCampaign,
} from './CampaignCoordinates.js';
import {
  ConnectionUnavailableError,
  windowCreatureDimensions,
} from './CampaignConnectionGeometry.js';
import { createPhysicalMovementPlan } from '../entities/creatures/physicalMovementPath.js';
import { facingAngleFromDirection } from '../entities/creatures/TokenMovement.js';
import { clearFloorSegment } from '../terrain/SurfaceNavigation.js';
import { volumeCell } from '../terrain/TerrainVolumeShape.js';

const EPS = 1e-7;
const axes = ['x', 'y', 'z'];
const distance = (a, b) => Math.hypot(...axes.map((axis) => b[axis] - a[axis]));
const identifier = (value) =>
  typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9:._-]{0,299}$/.test(value);
const unavailable = (message, details = {}) => {
  throw Object.assign(new ConnectionUnavailableError(message), details);
};
const compact = (points) =>
  points.filter((point, index) => !index || distance(point, points[index - 1]) > EPS);
const onColumn = (point, frame) =>
  Math.hypot(point.x - frame.bottom.x, point.z - frame.bottom.z) <= EPS;
const segmentMode = (a, b, frame) => {
  if (Math.abs(b.y - a.y) > EPS && onColumn(a, frame) && onColumn(b, frame))
    return Math.max(a.y, b.y) > frame.mountY + EPS ? 'mount' : 'climb';
  if (
    Math.abs(a.y - frame.top.y) <= EPS &&
    Math.abs(b.y - frame.top.y) <= EPS &&
    (!clearUpperLanding(frame, a) || !clearUpperLanding(frame, b))
  )
    return 'mount';
  return 'walk';
};
function routeSegments(points, frame) {
  return points.slice(1).flatMap((to, index) => {
    const from = points[index];
    const segment = { kind: 'line', from, to, stopState: { kind: 'ground' } };
    if (segmentMode(from, to, frame) !== 'walk' && Math.abs(to.y - from.y) > EPS) return [segment];
    const upper = Math.abs(to.y - frame.top.y) <= EPS;
    const map = upper ? frame.upperMap : frame.lowerMap;
    const geometry = upper ? frame.upperGeometry : frame.lowerGeometry;
    const terrain =
      map.id === frame.movementTerrainMapId
        ? (frame.movementTerrain ?? geometry.movementTerrain)
        : geometry.movementTerrain;
    if (!terrain?.active) return [segment];
    return terrain
      .split({
        ...segment,
        from: campaignToMapFeet(map, from),
        to: campaignToMapFeet(map, to),
      })
      .map((part) => ({
        ...part,
        from: mapFeetToCampaign(map, part.from),
        to: mapFeetToCampaign(map, part.to),
      }));
  });
}

const routeCost = (points, frame) =>
  routeSegments(points, frame).reduce(
    (total, segment) => total + distance(segment.from, segment.to) * (segment.costMultiplier ?? 1),
    0
  );

export function validLadderGripReference(grip) {
  return identifier(grip?.connectionId) && [0, 1].includes(grip.targetEnd);
}

function ladderFrame(maps, connection, geometryForMap) {
  if (!connection || connection.kind !== 'ladder' || connection.enabled === false) return null;
  const owner = maps.find(({ id }) => id === connection.feature.mapId);
  const ends = connection.ends.map((end) => {
    const map = maps.find(({ id }) => id === end.mapId);
    return map && mapFeetToCampaign(map, end.positionFeet);
  });
  if (!owner || ends.some((end) => !end)) return null;
  const route = compact([ends[0], ...connection.pathFeet, ends[1]]);
  const vertical = route
    .slice(1)
    .map((to, index) => ({ from: route[index], to }))
    .filter(({ from, to }) => Math.abs(to.y - from.y) > EPS);
  if (
    vertical.length !== 1 ||
    Math.hypot(vertical[0].to.x - vertical[0].from.x, vertical[0].to.z - vertical[0].from.z) > EPS
  )
    return null;
  const { from, to } = vertical[0];
  const lowerEnd = ends[0].y < ends[1].y ? 0 : 1;
  const bottom = from.y < to.y ? from : to;
  const top = from.y < to.y ? to : from;
  if (distance(bottom, ends[lowerEnd]) > EPS) return null;
  const geometry = geometryForMap(owner.id);
  if (!geometry) return null;
  const rails = connection.feature.volumeIds
    .map((id) => geometry.getVolume(id))
    .filter(
      (volume) =>
        volume?.operation === 'add' &&
        volume.bounds.max.y - volume.bounds.min.y >= top.y - bottom.y - EPS
    );
  if (!rails.length) return null;
  const upperMap = maps.find(({ id }) => id === connection.ends[1 - lowerEnd].mapId);
  const lowerMap = maps.find(({ id }) => id === connection.ends[lowerEnd].mapId);
  const upperGeometry = geometryForMap(upperMap.id);
  const lowerGeometry = geometryForMap(lowerMap.id);
  if (!upperGeometry || !lowerGeometry) return null;
  return {
    owner,
    geometry,
    rails,
    lowerEnd,
    bottom,
    top,
    upperMap,
    upperGeometry,
    lowerMap,
    lowerGeometry,
  };
}

function upperFloorAt(frame, point, radius = 0) {
  if (Math.abs(point.y - frame.top.y) > 1e-5) return false;
  const local = campaignToMapFeet(frame.upperMap, point);
  const offsets =
    radius === 0
      ? [[0, 0]]
      : [-radius, radius].flatMap((x) => [-radius, radius].map((z) => [x, z]));
  return offsets.every(([x, z]) => {
    if (
      local.x + x < 0 ||
      local.z + z < 0 ||
      local.x + x >= frame.upperGeometry.widthFeet ||
      local.z + z >= frame.upperGeometry.depthFeet
    )
      return false;
    const support = frame.upperGeometry.findSupport(local.x + x, local.z + z, {
      belowFeet: local.y + EPS,
      clearanceFeet: frame.dimensions.height,
    });
    return !!support && Math.abs(support.heightFeet - local.y) <= 1e-5;
  });
}

function clearUpperLanding(frame, point) {
  const radius = frame.dimensions.width / 2;
  if (!upperFloorAt(frame, point, radius)) return false;
  const local = campaignToMapFeet(frame.upperMap, point);
  return frame.upperGeometry.isSpaceClear({
    min: { x: local.x - radius, y: local.y + EPS, z: local.z - radius },
    max: {
      x: local.x + radius,
      y: local.y + frame.dimensions.height - EPS,
      z: local.z + radius,
    },
  });
}

function ladderSideLanding(frame, visual) {
  // Saved exit markers may be opposite the rails; derive the supported rim from geometry.
  const pointAt = (offset) => ({
    x: frame.top.x - visual.normal.x * offset,
    y: frame.top.y,
    z: frame.top.z - visual.normal.z * offset,
  });
  let low = 0;
  let high = 5;
  if (!clearUpperLanding(frame, pointAt(high)))
    unavailable('The ladder side has no clear supported upper landing');
  for (let attempt = 0; attempt < 36; attempt++) {
    const middle = (low + high) / 2;
    if (clearUpperLanding(frame, pointAt(middle))) high = middle;
    else low = middle;
  }
  return pointAt(high);
}

function visualContact(frame) {
  const centre = Object.fromEntries(
    ['x', 'z'].map((axis) => [
      axis,
      frame.rails.reduce(
        (total, rail) => total + (rail.bounds.min[axis] + rail.bounds.max[axis]) / 2,
        0
      ) / frame.rails.length,
    ])
  );
  const column = campaignToMapFeet(frame.owner, frame.bottom);
  const length = Math.hypot(column.x - centre.x, column.z - centre.z);
  if (length <= EPS) unavailable('The ladder needs an unambiguous physical climbing face');
  const normal = { x: (column.x - centre.x) / length, y: 0, z: (column.z - centre.z) / length };
  const front = Math.max(
    ...frame.rails.flatMap((rail) =>
      volumeCell(rail).faces.flatMap((face) =>
        face.vertices.map((point) => point.x * normal.x + point.z * normal.z)
      )
    )
  );
  const offset = front - centre.x * normal.x - centre.z * normal.z;
  const local = {
    x: centre.x + normal.x * offset,
    y: 0,
    z: centre.z + normal.z * offset,
  };
  const pointFeet = mapFeetToCampaign(frame.owner, local);
  const outward = mapFeetToCampaign(frame.owner, {
    ...local,
    x: local.x + normal.x,
    z: local.z + normal.z,
  });
  return {
    pointFeet,
    normal: { x: outward.x - pointFeet.x, y: 0, z: outward.z - pointFeet.z },
    topFeet: frame.owner.originFeet.y + Math.max(...frame.rails.map((rail) => rail.bounds.max.y)),
    bottomFeet:
      frame.owner.originFeet.y + Math.min(...frame.rails.map((rail) => rail.bounds.min.y)),
  };
}

export function ladderVisualContact(world, connectionId, options = {}) {
  const connection = world.getConnections().find(({ id }) => id === connectionId);
  if (!connection) unavailable('The held ladder no longer exists');
  const maps = world
    .listLocationMaps(connection.feature.mapId)
    .map(({ id }) => world.getMapSnapshot(id));
  const frame = ladderFrame(maps, connection, (id) =>
    id === options.mapId && options.geometry ? options.geometry : world.getMapGeometry(id)
  );
  if (!frame) unavailable('The held ladder no longer has physical rails');
  return visualContact(frame);
}

function gripCandidates(frame, creatureSize) {
  const { height, width } = windowCreatureDimensions(creatureSize);
  const radius = width / 2;
  const root = campaignToMapFeet(frame.owner, frame.bottom);
  return frame.rails.flatMap((rail) => {
    const contact = {
      x: Math.max(rail.bounds.min.x + EPS, Math.min(rail.bounds.max.x - EPS, root.x)),
      z: Math.max(rail.bounds.min.z + EPS, Math.min(rail.bounds.max.z - EPS, root.z)),
    };
    const offsetFeet = Math.hypot(root.x - contact.x, root.z - contact.z);
    if (offsetFeet < radius - EPS || offsetFeet > 2 * Math.SQRT2) return [];
    const normal = {
      x: (root.x - contact.x) / offsetFeet,
      y: 0,
      z: (root.z - contact.z) / offsetFeet,
    };
    return frame.geometry.getSolidSpansAt(contact.x, contact.z).flatMap((span) => {
      const min = Math.max(
        frame.bottom.y,
        frame.owner.originFeet.y + Math.max(span.bottom, rail.bounds.min.y) - height + EPS
      );
      const max = Math.min(
        frame.top.y,
        frame.owner.originFeet.y + Math.min(span.top, rail.bounds.max.y) - height - EPS
      );
      return min <= max ? [{ contact, normal, offsetFeet, min, max }] : [];
    });
  });
}

export function ladderGripMatches(maps, creature, connections, geometryForMap) {
  const grip = creature.pose?.grip;
  if (!validLadderGripReference(grip)) return false;
  const map = maps.find(({ id }) => id === creature.mapId);
  const connection = connections.find(({ id }) => id === grip.connectionId);
  if (!map || !connection?.ends.some((end) => end.mapId === creature.mapId)) return false;
  const frame = ladderFrame(maps, connection, geometryForMap);
  if (!frame || grip.mapId !== frame.owner.id) return false;
  const root = localWorldToCampaign(map, creature.pose.world);
  return (
    Math.hypot(root.x - frame.bottom.x, root.z - frame.bottom.z) <= EPS &&
    gripCandidates(frame, creature.creatureSize).some(
      (candidate) =>
        root.y >= candidate.min - EPS &&
        root.y <= candidate.max + EPS &&
        Math.hypot(
          grip.pointFeet.x - candidate.contact.x,
          grip.pointFeet.z - candidate.contact.z
        ) <= EPS
    )
  );
}

export function planPhysicalLadder(world, connection, mapId, localWorld, options) {
  if (options.prone) unavailable('Stand up before climbing a ladder');
  const maps = world.listLocationMaps(mapId).map(({ id }) => world.getMapSnapshot(id));
  const frame = ladderFrame(maps, connection, (id) =>
    id === options.mapId && options.geometry ? options.geometry : world.getMapGeometry(id)
  );
  if (!frame) unavailable('This ladder needs a supported vertical route and physical rails');
  frame.dimensions = windowCreatureDimensions(options.creatureSize);
  frame.movementTerrain = options.movementTerrain;
  frame.movementTerrainMapId = options.mapId;
  const start = world.toCampaignPosition(mapId, localWorld);
  const sourceEnd = connection.ends.findIndex((end) => end.mapId === mapId);
  if (sourceEnd < 0) throw new Error('The ladder is not attached to this map');
  const held = options.surfaceGrip;
  if (
    held &&
    (held.connectionId !== connection.id ||
      !world.isSurfaceGripValid(mapId, localWorld, held, options))
  )
    unavailable('The saved ladder hold no longer has a physical attachment');
  const action = options.action ?? 'cross';
  if (!['cross', 'up', 'down'].includes(action)) unavailable('Use the ladder up or down controls');
  const targetEnd =
    action === 'up'
      ? 1 - frame.lowerEnd
      : action === 'down'
        ? frame.lowerEnd
        : held
          ? held.targetEnd
          : 1 - sourceEnd;
  if (!held && targetEnd === sourceEnd)
    unavailable('The creature is already on this ladder landing');
  const ascending = targetEnd !== frame.lowerEnd;
  const candidates = gripCandidates(frame, options.creatureSize);
  if (!candidates.length) unavailable('This ladder has no clear rail-backed mount or hold');
  frame.mountY = Math.max(...candidates.map((candidate) => candidate.max));
  const mount = { ...frame.top, y: frame.mountY };
  const visual = visualContact(frame);
  const upperLanding = ladderSideLanding(frame, visual);
  if (!held && !ascending) {
    if (!upperFloorAt(frame, start))
      unavailable('The ladder entrance requires a supported upper landing');
    if (!clearUpperLanding(frame, start) || distance(start, upperLanding) > 5 + EPS)
      unavailable('Walk around the opening to the ladder side first', {
        approach: { point: world.toMapPosition(mapId, upperLanding), normal: { x: 0, y: 1, z: 0 } },
      });
  }
  const canonical = compact([frame.bottom, mount, frame.top, upperLanding]);
  const ordered = ascending ? canonical : [...canonical].reverse();
  const entry = ascending ? frame.bottom : upperLanding;
  if (!held && ascending && distance(start, entry) > 5 + EPS)
    unavailable('Move within 5 feet of this ladder entrance first', {
      approach: { point: world.toMapPosition(mapId, entry), normal: { x: 0, y: 1, z: 0 } },
    });
  if (!held) {
    const map = maps.find(({ id }) => id === mapId);
    const geometry =
      mapId === options.mapId && options.geometry ? options.geometry : world.getMapGeometry(mapId);
    if (
      !clearFloorSegment(
        {
          geometry,
          bodyHeightFeet: windowCreatureDimensions(options.creatureSize).height,
          distanceMetric: 'physical',
        },
        campaignToMapFeet(map, start),
        campaignToMapFeet(map, entry)
      )
    )
      unavailable('The ladder approach requires a supported route around the opening', {
        approach: { point: world.toMapPosition(mapId, entry), normal: { x: 0, y: 1, z: 0 } },
      });
  }
  const suffix = ascending
    ? [mount, frame.top, upperLanding].filter((point) => point.y >= start.y - EPS)
    : [frame.bottom];
  let routeFeet = compact(held ? [start, ...suffix] : [start, ...ordered]);
  const allowance = options.allowanceFeet ?? Number.MAX_SAFE_INTEGER;
  if (!Number.isFinite(allowance) || allowance < 0)
    throw new Error('Ladder travel requires a finite, non-negative movement allowance');
  const groundAllowance = Math.min(options.groundAllowanceFeet ?? allowance, allowance);
  if (!Number.isFinite(groundAllowance) || groundAllowance < 0)
    throw new Error('The ladder approach requires a finite, non-negative walking allowance');
  if (allowance <= EPS)
    unavailable('No affordable supported ladder grip or landing fits this movement');
  let grip = null;
  const groundPrefix = held ? [start] : compact([start, ascending ? frame.bottom : upperLanding]);
  const groundCost = routeCost(groundPrefix, frame);
  const partial = routeCost(routeFeet, frame) > allowance || groundCost > groundAllowance;
  const mountPrefix =
    held || ascending ? groundPrefix : compact([...groundPrefix, frame.top, mount]);
  const prefixCost = routeCost(mountPrefix, frame);
  const approachOnly =
    partial &&
    !held &&
    (prefixCost > allowance + EPS ||
      groundCost > groundAllowance + EPS ||
      (ascending &&
        groundPrefix.length > 1 &&
        (prefixCost >= allowance - EPS || groundCost >= groundAllowance - EPS)));
  if (approachOnly) {
    if (groundPrefix.length < 2)
      unavailable('No affordable supported ladder grip or landing fits this movement');
    const movement = createPhysicalMovementPlan({
      segments: routeSegments(groundPrefix, frame),
      allowanceFeet: Math.min(allowance, groundAllowance),
      startState: { kind: 'ground', mapId },
    });
    if (movement.status === 'blocked')
      unavailable('No affordable supported walking approach reaches this ladder');
    routeFeet = [movement.origin, ...movement.segments.map((segment) => segment.to)];
  } else if (partial) {
    const prefix = mountPrefix;
    const origin = held ? start : ascending ? frame.bottom : mount;
    const fundedMount = !held && !ascending && prefix.length > 1;
    const remaining = Math.max(0, allowance - prefixCost);
    const goal = origin.y + (ascending ? 1 : -1) * remaining;
    const stops = candidates
      .map((candidate) => ({
        ...candidate,
        y: ascending ? Math.min(goal, candidate.max) : Math.max(goal, candidate.min),
      }))
      .filter(
        (candidate) =>
          candidate.y >= candidate.min &&
          candidate.y <= candidate.max &&
          (ascending
            ? candidate.y > origin.y + EPS
            : candidate.y < origin.y - EPS ||
              (fundedMount && Math.abs(candidate.y - origin.y) <= EPS))
      )
      .sort((a, b) => (ascending ? b.y - a.y : a.y - b.y));
    const stop = prefixCost <= allowance + EPS ? stops[0] : null;
    if (!stop) unavailable('No affordable supported ladder grip or landing fits this movement');
    const endpoint =
      Math.abs(stop.y - origin.y) <= EPS
        ? { ...origin }
        : createPhysicalMovementPlan({
            segments: [
              {
                kind: 'line',
                from: origin,
                to: { ...origin, y: stop.y },
                stopState: { kind: 'grip', mapId, traversalId: connection.id },
              },
            ],
            allowanceFeet: remaining,
            startState: { kind: held ? 'grip' : 'ground', mapId },
          }).endpoint;
    routeFeet = compact([...prefix, endpoint]);
    grip = {
      mapId: frame.owner.id,
      connectionId: connection.id,
      targetEnd,
      pointFeet: {
        ...stop.contact,
        y:
          endpoint.y -
          frame.owner.originFeet.y +
          windowCreatureDimensions(options.creatureSize).height,
      },
      normal: stop.normal,
      offsetFeet: stop.offsetFeet,
    };
  }
  const endpoint = routeFeet.at(-1);
  const targetMapId = grip
    ? connection.ends[frame.lowerEnd].mapId
    : partial
      ? mapId
      : connection.ends[targetEnd].mapId;
  const targetWorld = world.toMapPosition(targetMapId, endpoint);
  const targetPose = grip
    ? { kind: 'grip', world: targetWorld, grip }
    : { kind: 'ground', world: targetWorld };
  const railCentre = (axis) =>
    frame.rails.reduce(
      (total, rail) => total + (rail.bounds.min[axis] + rail.bounds.max[axis]) / 2,
      0
    ) / frame.rails.length;
  const railPoint = mapFeetToCampaign(frame.owner, {
    x: railCentre('x'),
    y: 0,
    z: railCentre('z'),
  });
  const facingOnMap = (id) => {
    const ahead = world.toMapPosition(id, railPoint);
    const column = world.toMapPosition(id, { ...frame.bottom, y: frame.owner.originFeet.y });
    return facingAngleFromDirection(ahead.x - column.x, ahead.z - column.z);
  };
  return {
    connectionId: connection.id,
    kind: 'ladder',
    connectionMotion: 'ladder',
    distanceMetric: 'physical',
    ...(approachOnly ? { actionLabel: 'Approach ladder' } : {}),
    partial,
    targetMapId,
    targetWorld,
    targetPose,
    presentationWorld: world.toMapPosition(mapId, endpoint),
    targetFacingAngle: facingOnMap(targetMapId),
    presentationFacingAngle: facingOnMap(mapId),
    ladderVisual: visual,
    routeFeet,
    ladderModes: routeFeet
      .slice(1)
      .map((point, index) => segmentMode(routeFeet[index], point, frame)),
    climbSegments: routeFeet
      .slice(1)
      .map((point, index) => segmentMode(routeFeet[index], point, frame) !== 'walk'),
    costFeet: routeCost(routeFeet, frame),
    travelMode: 'ground',
  };
}
