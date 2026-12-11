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

const EPS = 1e-7;
const axes = ['x', 'y', 'z'];
const distance = (a, b) => Math.hypot(...axes.map((axis) => b[axis] - a[axis]));
const identifier = (value) =>
  typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9:._-]{0,299}$/.test(value);
const unavailable = (message) => {
  throw new ConnectionUnavailableError(message);
};
const compact = (points) =>
  points.filter((point, index) => !index || distance(point, points[index - 1]) > EPS);
const onColumn = (point, frame) =>
  Math.hypot(point.x - frame.bottom.x, point.z - frame.bottom.z) <= EPS;
const climbingSegment = (a, b, frame) =>
  Math.abs(b.y - a.y) > EPS && onColumn(a, frame) && onColumn(b, frame);
const routeCost = (points, frame) =>
  points
    .slice(1)
    .reduce(
      (total, point, index) =>
        total +
        distance(points[index], point) * (climbingSegment(points[index], point, frame) ? 2 : 1),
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
    .map((to, index) => ({ from: route[index], to, index }))
    .filter(({ from, to }) => Math.abs(to.y - from.y) > EPS);
  if (
    vertical.length !== 1 ||
    Math.hypot(vertical[0].to.x - vertical[0].from.x, vertical[0].to.z - vertical[0].from.z) > EPS
  )
    return null;
  const { from, to, index } = vertical[0];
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
  return { owner, geometry, rails, route, index, lowerEnd, bottom, top };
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
  const ordered = targetEnd === 1 ? frame.route : [...frame.route].reverse();
  const entry = ordered[0];
  if (!held && distance(start, entry) > 5 + EPS)
    unavailable('Move within 5 feet of this ladder entrance first');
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
      unavailable('The ladder approach no longer has clear supported floor');
  }
  const suffix =
    targetEnd === 1
      ? frame.route.slice(frame.index + 1)
      : frame.route.slice(0, frame.index + 1).reverse();
  let routeFeet = compact(held ? [start, ...suffix] : [start, ...ordered]);
  const allowance = options.allowanceFeet ?? Number.MAX_SAFE_INTEGER;
  if (!Number.isFinite(allowance) || allowance < 0)
    throw new Error('Ladder travel requires a finite, non-negative movement allowance');
  if (allowance <= EPS)
    unavailable('No affordable supported ladder grip or landing fits this movement');
  const partial = routeCost(routeFeet, frame) > allowance;
  let grip = null;
  const approachOnly = partial && !held && distance(start, entry) > allowance;
  if (approachOnly) {
    const movement = createPhysicalMovementPlan({
      segments: [
        {
          kind: 'line',
          from: start,
          to: entry,
          stopState: { kind: 'ground', mapId },
        },
      ],
      allowanceFeet: allowance,
      startState: { kind: 'ground', mapId },
    });
    routeFeet = [movement.origin, movement.endpoint];
  } else if (partial) {
    const ascending = targetEnd !== frame.lowerEnd;
    const candidates = gripCandidates(frame, options.creatureSize);
    const columnEntry = ascending ? frame.bottom : frame.top;
    const prefix = held ? [start] : compact([start, ...ordered.slice(0, ascending ? 1 : -1)]);
    const prefixCost = routeCost(prefix, frame);
    const origin = held ? start : columnEntry;
    const remaining = Math.max(0, allowance - prefixCost);
    const goal = origin.y + (ascending ? 1 : -1) * (remaining / 2);
    const stops = candidates
      .map((candidate) => ({
        ...candidate,
        y: ascending ? Math.min(goal, candidate.max) : Math.max(goal, candidate.min),
      }))
      .filter(
        (candidate) =>
          candidate.y >= candidate.min &&
          candidate.y <= candidate.max &&
          (ascending ? candidate.y > origin.y + EPS : candidate.y < origin.y - EPS)
      )
      .sort((a, b) => (ascending ? b.y - a.y : a.y - b.y));
    const stop = prefixCost <= allowance ? stops[0] : null;
    if (!stop) unavailable('No affordable supported ladder grip or landing fits this movement');
    const movement = createPhysicalMovementPlan({
      segments: [
        {
          kind: 'line',
          from: origin,
          to: { ...origin, y: stop.y },
          costMultiplier: 2,
          stopState: { kind: 'grip', mapId, traversalId: connection.id },
        },
      ],
      allowanceFeet: remaining,
      startState: { kind: held ? 'grip' : 'ground', mapId },
    });
    const endpoint = movement.endpoint;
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
  const targetMapId = partial ? mapId : connection.ends[targetEnd].mapId;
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
    partial,
    targetMapId,
    targetWorld,
    targetPose,
    presentationWorld: world.toMapPosition(mapId, endpoint),
    targetFacingAngle: facingOnMap(targetMapId),
    presentationFacingAngle: facingOnMap(mapId),
    routeFeet,
    climbSegments: routeFeet
      .slice(1)
      .map((point, index) => climbingSegment(routeFeet[index], point, frame)),
    costFeet: routeCost(routeFeet, frame),
    travelMode: 'ground',
  };
}
