import {
  campaignToMapFeet,
  localWorldToCampaign,
  mapFeetToCampaign,
} from './CampaignCoordinates.js';
import {
  ConnectionUnavailableError,
  windowCreatureDimensions,
} from './CampaignConnectionGeometry.js';
import { openingFrame } from './CampaignOpeningClimb.js';
import {
  boundsIntersectSolid,
  sweptBodyCell,
  cellIntersectsSolid,
} from '../terrain/ConvexGeometry.js';
import { volumeCell } from '../terrain/TerrainVolumeShape.js';
import { isFloorSurface } from '../terrain/SurfaceNavigation.js';
import { mapLocationId } from './CampaignLocations.js';
import { ladderGripMatches, validLadderGripReference } from './CampaignLadderClimb.js';
import {
  creatureOccupancyRadius,
  climbingMovementLineCost,
} from '../entities/creatures/TokenMovement.js';
import { MAX_STEP_HEIGHT_FEET } from '../config/TokenMovementConfig.js';

const EPSILON = 1e-5;
const axes = ['x', 'y', 'z'];
const length = (a, b) => Math.max(...axes.map((axis) => Math.abs(a[axis] - b[axis])));
const unavailable = (message, code = 'unavailable') => {
  const error = new ConnectionUnavailableError(message);
  error.code = code;
  throw error;
};
const lerp = (a, b, ratio) =>
  Object.fromEntries(axes.map((axis) => [axis, a[axis] + (b[axis] - a[axis]) * ratio]));
const readMap = (world, id) => world.getMapSnapshot?.(id) ?? world.getMap(id);
const mapsOf = (world, mapId) => world.listLocationMaps(mapId).map(({ id }) => readMap(world, id));
const dot = (a, b) => a.x * b.x + a.z * b.z;
const horizontalNormal = (value) => {
  const magnitude = Math.hypot(value.x, value.z);
  if (!Number.isFinite(magnitude) || magnitude < EPSILON)
    unavailable('Choose a physical wall with a horizontal normal');
  const clean = (number) => (Math.abs(number) < EPSILON ? 0 : number);
  return { x: clean(value.x / magnitude), y: 0, z: clean(value.z / magnitude) };
};
const tangentOf = (normal) => ({ x: -normal.z, y: 0, z: normal.x });
const acrossTo = (start, target, attachment) => {
  const tangent = tangentOf(attachment.normal);
  const delta = dot(target, tangent) - dot(start, tangent);
  return { x: start.x + tangent.x * delta, y: target.y, z: start.z + tangent.z * delta };
};

export function validGripReference(grip) {
  return (
    grip &&
    typeof grip.mapId === 'string' &&
    Number.isFinite(grip.offsetFeet) &&
    grip.offsetFeet >= 0.125 &&
    grip.offsetFeet <= 2 * Math.SQRT2 &&
    axes.every(
      (axis) => Number.isFinite(grip.pointFeet?.[axis]) && Number.isFinite(grip.normal?.[axis])
    ) &&
    grip.normal.y === 0 &&
    Math.abs(Math.hypot(grip.normal.x, grip.normal.z) - 1) < EPSILON &&
    (grip.connectionId === undefined
      ? grip.targetEnd === undefined
      : validLadderGripReference(grip))
  );
}

function frame(maps, grip, creatureSize) {
  const owner = maps.find((map) => map.id === grip.mapId);
  if (!owner || !validGripReference(grip)) return null;
  const contact = mapFeetToCampaign(owner, grip.pointFeet);
  const outward = mapFeetToCampaign(owner, {
    x: grip.pointFeet.x + grip.normal.x,
    y: grip.pointFeet.y,
    z: grip.pointFeet.z + grip.normal.z,
  });
  const normal = horizontalNormal({
    x: outward.x - contact.x,
    y: 0,
    z: outward.z - contact.z,
  });
  return {
    owner,
    contact,
    normal,
    offsetFeet: grip.offsetFeet,
    creatureSize,
  };
}

export function isSurfaceGripValid(maps, creature, geometryForMap, connections = []) {
  const dimensions = windowCreatureDimensions(creature.creatureSize);
  const radius = dimensions.width / 2;
  const grip = creature.pose?.grip;
  if (
    grip?.connectionId !== undefined &&
    !ladderGripMatches(maps, creature, connections, geometryForMap)
  )
    return false;
  const map = maps.find((entry) => entry.id === creature.mapId);
  if (!map) return false;
  const locationId = mapLocationId(map);
  const localMaps = maps.filter((entry) => mapLocationId(entry) === locationId);
  const attachment = frame(localMaps, grip, creature.creatureSize);
  if (!attachment) return false;
  const { owner, contact, normal } = attachment;
  const feet = localWorldToCampaign(map, creature.pose.world);
  if (
    grip.offsetFeet < radius - EPSILON ||
    Math.abs(feet.y + dimensions.height - contact.y) > EPSILON ||
    Math.abs(feet.x - contact.x - normal.x * grip.offsetFeet) > EPSILON ||
    Math.abs(feet.z - contact.z - normal.z * grip.offsetFeet) > EPSILON
  )
    return false;
  const point = campaignToMapFeet(owner, {
    x: contact.x - normal.x * EPSILON,
    y: contact.y - EPSILON,
    z: contact.z - normal.z * EPSILON,
  });
  const geometry = geometryForMap(owner.id);
  if (
    !geometry ||
    point.x < 0 ||
    point.z < 0 ||
    point.x >= geometry.widthFeet ||
    point.z >= geometry.depthFeet ||
    !geometry
      .getSolidSpansAt(point.x, point.z)
      .some((span) => span.bottom <= point.y && span.top >= point.y)
  )
    return false;
  for (const candidate of localMaps) {
    const physical = geometryForMap(candidate.id);
    if (!physical) continue;
    const a = campaignToMapFeet(candidate, {
      x: feet.x - radius + EPSILON,
      y: feet.y + EPSILON,
      z: feet.z - radius + EPSILON,
    });
    const b = campaignToMapFeet(candidate, {
      x: feet.x + radius - EPSILON,
      y: feet.y + dimensions.height - EPSILON,
      z: feet.z + radius - EPSILON,
    });
    const bounds = {
      min: { x: Math.max(0, Math.min(a.x, b.x)), y: a.y, z: Math.max(0, Math.min(a.z, b.z)) },
      max: {
        x: Math.min(physical.widthFeet, Math.max(a.x, b.x)),
        y: b.y,
        z: Math.min(physical.depthFeet, Math.max(a.z, b.z)),
      },
    };
    if (
      bounds.min.x < bounds.max.x &&
      bounds.min.z < bounds.max.z &&
      !physical.isSpaceClear(bounds)
    )
      return false;
  }
  return true;
}

export function openingSurfaceGrip(world, mapId, position, openingId, options = {}) {
  const dimensions = windowCreatureDimensions(options.creatureSize);
  const connection =
    world.getConnections().find((entry) => entry.id === openingId) ||
    world.getOpeningConnection?.(mapId, openingId, options);
  if (!connection) throw new Error('The held opening no longer exists');
  const opening = openingFrame(world, connection, options);
  const feet = world.toCampaignPosition(mapId, position);
  const normal = {
    x: opening.thin === 'x' ? opening.sign : 0,
    y: 0,
    z: opening.thin === 'z' ? opening.sign : 0,
  };
  const owners = [
    connection.feature.mapId,
    ...connection.ends
      .filter((end) => end.mapId !== connection.outsideMapId)
      .map((end) => end.mapId),
  ];
  for (const ownerId of new Set(owners))
    for (let offsetFeet = dimensions.width / 2; offsetFeet <= 2 * Math.SQRT2; offsetFeet += 0.25) {
      const grip = gripAt(world, mapId, feet, {
        owner: readMap(world, ownerId),
        normal,
        offsetFeet,
        creatureSize: options.creatureSize,
      });
      if (
        isSurfaceGripValid(
          mapsOf(world, mapId),
          {
            mapId,
            creatureSize: options.creatureSize,
            pose: { kind: 'grip', world: position, grip },
          },
          (id) => geometryFor(world, options, id)
        )
      )
        return grip;
    }
  unavailable('The opening no longer has a reachable physical grip');
}

export function gripAt(world, mapId, feet, attachment) {
  const owner = attachment.owner;
  const dimensions = windowCreatureDimensions(attachment.creatureSize);
  const offsetFeet = attachment.offsetFeet ?? dimensions.width / 2;
  const contact = {
    x: feet.x - attachment.normal.x * offsetFeet,
    y: feet.y + dimensions.height,
    z: feet.z - attachment.normal.z * offsetFeet,
  };
  const local = campaignToMapFeet(owner, contact);
  const outward = campaignToMapFeet(owner, {
    ...contact,
    x: contact.x + attachment.normal.x,
    z: contact.z + attachment.normal.z,
  });
  return {
    mapId: owner.id,
    pointFeet: local,
    offsetFeet,
    normal: horizontalNormal({ x: outward.x - local.x, y: 0, z: outward.z - local.z }),
  };
}

function geometryFor(world, options, id) {
  return id === options.mapId && options.geometry ? options.geometry : world.getMapGeometry(id);
}

function poseAt(world, mapId, feet, attachment) {
  return {
    kind: 'grip',
    world: world.toMapPosition(mapId, feet),
    grip: gripAt(world, mapId, feet, attachment),
  };
}

function validAt(world, mapId, feet, attachment, options) {
  return isSurfaceGripValid(
    mapsOf(world, mapId),
    {
      mapId,
      creatureSize: options.creatureSize,
      pose: poseAt(world, mapId, feet, attachment),
    },
    (id) => geometryFor(world, options, id)
  );
}

function columnIntervals(world, attachment, feet, options) {
  const { height } = windowCreatureDimensions(options.creatureSize);
  const local = campaignToMapFeet(attachment.owner, {
    ...feet,
    x: feet.x - attachment.normal.x * (attachment.offsetFeet + EPSILON),
    z: feet.z - attachment.normal.z * (attachment.offsetFeet + EPSILON),
  });
  const geometry = geometryFor(world, options, attachment.owner.id);
  return geometry.getSolidSpansAt(local.x, local.z).map((span) => ({
    low: span.bottom + attachment.owner.originFeet.y - height + EPSILON * 2,
    high: span.top + attachment.owner.originFeet.y - height,
  }));
}

function wallColumns(world, attachment, point, options) {
  const tangent = tangentOf(attachment.normal);
  const radius = windowCreatureDimensions(options.creatureSize).width / 2;
  const candidates = [dot(point, tangent)];
  const partition = geometryFor(world, options, attachment.owner.id).getPartition();
  for (const axis of ['x', 'z'])
    for (const value of partition[axis]) {
      const local = campaignToMapFeet(attachment.owner, point);
      local[axis] = value;
      const campaign = mapFeetToCampaign(attachment.owner, local);
      for (const offset of [-radius, radius]) candidates.push(dot(campaign, tangent) + offset);
    }
  return [...new Set(candidates)];
}

function* longerGripOffsets(offsetFeet) {
  const limit = Math.min(offsetFeet + MAX_STEP_HEIGHT_FEET, 2 * Math.SQRT2);
  for (let next = offsetFeet + 0.125; next <= limit; next += 0.125) yield next;
}

export function wallClimbStarts(world, mapId, startWorld, surface, options = {}) {
  const dimensions = windowCreatureDimensions(options.creatureSize);
  const radius = dimensions.width / 2;
  const viewed = options.mapId || mapId;
  const owner = readMap(world, surface.mapId || viewed);
  const hit = world.toCampaignPosition(viewed, surface.point);
  const normalPoint = world.toCampaignPosition(viewed, {
    x: surface.point.x + surface.normal.x,
    y: surface.point.y,
    z: surface.point.z + surface.normal.z,
  });
  const normal = horizontalNormal({
    x: normalPoint.x - hit.x,
    y: 0,
    z: normalPoint.z - hit.z,
  });
  const tangent = tangentOf(normal);
  const bodyOffset = radius * (Math.abs(normal.x) + Math.abs(normal.z));
  const offsetFeet = surface.gripOffsetFeet ?? bodyOffset;
  if (!Number.isFinite(offsetFeet) || offsetFeet < radius || offsetFeet > 2 * Math.SQRT2)
    throw new Error('The requested wall grip has an invalid reach');
  const attachment = { owner, normal, offsetFeet, creatureSize: options.creatureSize };
  const target = {
    x: hit.x + normal.x * offsetFeet,
    y: hit.y - dimensions.height,
    z: hit.z + normal.z * offsetFeet,
  };
  const intervals = columnIntervals(world, attachment, target, options);
  const interval = intervals.find(
    (span) => target.y >= span.low - EPSILON && target.y <= span.high + EPSILON
  );
  if (!interval) unavailable('The clicked wall has no reachable hand grip');
  target.y = Math.min(target.y, interval.high);
  let clear = validAt(world, mapId, target, attachment, options);
  if (surface.recessedFace) {
    // Keep the body clear of a projecting coping while the hands stay on the
    // same supported wall below it.
    for (const offset of longerGripOffsets(offsetFeet)) {
      if (clear) break;
      attachment.offsetFeet = offset;
      target.x = hit.x + normal.x * offset;
      target.z = hit.z + normal.z * offset;
      clear = validAt(world, mapId, target, attachment, options);
    }
  }
  if (!clear) unavailable('The clicked wall has no clear climbing hold');
  const start = world.toCampaignPosition(mapId, startWorld);
  const candidates = wallColumns(world, attachment, target, options);
  const starts = [];
  for (const lateral of candidates) {
    const position = acrossTo(
      target,
      {
        x: tangent.x * lateral,
        y: start.y + EPSILON,
        z: tangent.z * lateral,
      },
      attachment
    );
    if (length(start, position) > (options.allowanceFeet ?? Infinity) + EPSILON) continue;
    const support = world.findSupportBelow(position, options);
    if (!support || support.mapId !== mapId) continue;
    position.y = support.positionFeet.y;
    if (!validAt(world, mapId, position, attachment, options)) continue;
    starts.push({
      world: world.toMapPosition(mapId, position),
      grip: gripAt(world, mapId, position, attachment),
      destination: {
        ...surface,
        point: world.toMapPosition(viewed, { ...target, y: target.y + dimensions.height }),
      },
      distance: length(start, position) + length(position, target) * 2,
    });
  }
  return starts.sort((a, b) => a.distance - b.distance);
}

export function platformClimbWalls(world, mapId, surface, options = {}) {
  const { height } = windowCreatureDimensions(options.creatureSize);
  const viewed = options.mapId || mapId;
  const target = world.toCampaignPosition(viewed, surface.point);
  const candidates = [];
  const reach = (options.allowanceFeet ?? Infinity) + height + 2 * Math.SQRT2;
  for (const owner of mapsOf(world, mapId)) {
    const localTarget = campaignToMapFeet(owner, target);
    const geometry = geometryFor(world, options, owner.id);
    const volumes = [...geometry.save().volumes];
    // Derive candidates from real heightfield spans; final holds still validate against the geometry.
    if (
      localTarget.x >= 0 &&
      localTarget.z >= 0 &&
      localTarget.x < geometry.widthFeet &&
      localTarget.z < geometry.depthFeet &&
      geometry
        .getSolidSpansAt(localTarget.x, localTarget.z)
        .some((span) => span.id === 'terrain' && Math.abs(span.top - localTarget.y) < EPSILON)
    ) {
      const cuts = geometry.getPartition();
      for (let z = 1; z < cuts.z.length; z++)
        for (let x = 1; x < cuts.x.length; x++) {
          const x0 = cuts.x[x - 1],
            x1 = cuts.x[x],
            z0 = cuts.z[z - 1],
            z1 = cuts.z[z];
          if (
            Math.max(
              x0 - localTarget.x,
              localTarget.x - x1,
              z0 - localTarget.z,
              localTarget.z - z1
            ) > reach
          )
            continue;
          const span = geometry
            .getSolidSpansAt((x0 + x1) / 2, (z0 + z1) / 2)
            .find(
              (entry) => entry.id === 'terrain' && Math.abs(entry.top - localTarget.y) < EPSILON
            );
          if (span)
            volumes.push({
              operation: 'add',
              terrainColumn: true,
              bounds: { min: { x: x0, y: span.bottom, z: z0 }, max: { x: x1, y: span.top, z: z1 } },
            });
        }
    }
    for (const volume of volumes) {
      const recessedFace = volume.bounds.max.y < localTarget.y - EPSILON;
      if (
        volume.operation !== 'add' ||
        volume.bounds.min.y > localTarget.y + EPSILON ||
        (recessedFace &&
          (!options.includeRecessedFaces || volume.bounds.max.y < localTarget.y - height + EPSILON))
      )
        continue;
      if (
        Math.max(
          volume.bounds.min.x - localTarget.x,
          localTarget.x - volume.bounds.max.x,
          volume.bounds.min.z - localTarget.z,
          localTarget.z - volume.bounds.max.z
        ) > reach
      )
        continue;
      if (['prism', 'polyhedron'].includes(volume.shape?.kind)) {
        const cell = volumeCell(volume);
        for (const face of cell?.faces || []) {
          if (Math.abs(face.plane.normal.y) > EPSILON) continue;
          const normal = face.plane.normal;
          const tangent = tangentOf(normal);
          const low = Math.min(...face.vertices.map((p) => dot(p, tangent))) + EPSILON;
          const high = Math.max(...face.vertices.map((p) => dot(p, tangent))) - EPSILON;
          const along = Math.max(low, Math.min(high, dot(localTarget, tangent)));
          for (const lift of recessedFace ? [-height] : [-height, 0, height]) {
            const contact = {
              x: normal.x * face.plane.distance + tangent.x * along,
              y: localTarget.y + lift + height,
              z: normal.z * face.plane.distance + tangent.z * along,
            };
            const physical = mapFeetToCampaign(owner, contact);
            const outward = mapFeetToCampaign(owner, {
              ...contact,
              x: contact.x + normal.x,
              z: contact.z + normal.z,
            });
            const point = world.toMapPosition(viewed, physical);
            const normalPoint = world.toMapPosition(viewed, outward);
            candidates.push({
              mapId: owner.id,
              kind: 'wall',
              point,
              normal: horizontalNormal({
                x: normalPoint.x - point.x,
                y: 0,
                z: normalPoint.z - point.z,
              }),
              ...(recessedFace ? { recessedFace: true } : {}),
              distance: length(physical, target),
            });
          }
        }
        continue;
      }
      for (const thin of ['x', 'z'])
        for (const sign of [-1, 1]) {
          const wide = thin === 'x' ? 'z' : 'x';
          const contact = {
            ...localTarget,
            y: localTarget.y - height,
            [thin]: sign < 0 ? volume.bounds.min[thin] : volume.bounds.max[thin],
            [wide]: Math.max(
              volume.bounds.min[wide] + EPSILON,
              Math.min(volume.bounds.max[wide] - EPSILON, localTarget[wide])
            ),
          };
          if (volume.terrainColumn) {
            const outside = { ...contact, [thin]: contact[thin] + sign * 1e-4 };
            if (
              outside.x >= 0 &&
              outside.z >= 0 &&
              outside.x < geometry.widthFeet &&
              outside.z < geometry.depthFeet &&
              geometry
                .getSolidSpansAt(outside.x, outside.z)
                .some(
                  (span) =>
                    span.bottom < localTarget.y - EPSILON && span.top >= localTarget.y - EPSILON
                )
            )
              continue;
          }
          for (const lift of recessedFace ? [-height] : [-height, 0, height]) {
            contact.y = localTarget.y + lift + height;
            const physical = mapFeetToCampaign(owner, contact);
            const outward = mapFeetToCampaign(owner, { ...contact, [thin]: contact[thin] + sign });
            const point = world.toMapPosition(viewed, physical);
            const normalPoint = world.toMapPosition(viewed, outward);
            const scale = 5 / readMap(world, viewed).grid.tileWorldSize;
            candidates.push({
              mapId: owner.id,
              kind: 'wall',
              point,
              normal: {
                x: Math.round((normalPoint.x - point.x) * scale),
                y: 0,
                z: Math.round((normalPoint.z - point.z) * scale),
              },
              ...(recessedFace ? { recessedFace: true } : {}),
              distance: length(physical, target),
            });
          }
        }
    }
  }
  return candidates.sort(
    (a, b) => Number(!!a.recessedFace) - Number(!!b.recessedFace) || a.distance - b.distance
  );
}

export function groundMantleStart(world, mapId, startWorld, wall, destination, options = {}) {
  const dimensions = windowCreatureDimensions(options.creatureSize);
  const start = world.toCampaignPosition(mapId, startWorld);
  const target = world.toCampaignPosition(mapId, destination.point);
  if (target.y <= start.y + EPSILON || target.y - start.y > dimensions.height + EPSILON)
    return null;
  if (wall.mapId !== mapId || Math.abs(wall.point.y - destination.point.y) > EPSILON) return null;
  const contact = world.toCampaignPosition(mapId, wall.point);
  if (Math.hypot(contact.x - target.x, contact.z - target.z) > dimensions.height) return null;
  const outward = world.toCampaignPosition(mapId, {
    ...wall.point,
    x: wall.point.x + wall.normal.x,
    z: wall.point.z + wall.normal.z,
  });
  const normal = horizontalNormal({ x: outward.x - contact.x, y: 0, z: outward.z - contact.z });
  if (dot(start, normal) <= dot(contact, normal) + EPSILON) return null;
  const bodyOffset =
    (dimensions.width / 2) * (Math.abs(normal.x) + Math.abs(normal.z)) + EPSILON * 2;
  const map = readMap(world, mapId),
    geometry = geometryFor(world, options, mapId);
  const localTarget = campaignToMapFeet(map, target);
  for (let margin = 0; bodyOffset + margin <= 2 * Math.SQRT2; margin += 0.125) {
    const offsetFeet = bodyOffset + margin;
    const position = {
      x: contact.x + normal.x * offsetFeet,
      y: start.y + EPSILON,
      z: contact.z + normal.z * offsetFeet,
    };
    const local = campaignToMapFeet(map, position);
    const support = geometry.findSupport(local.x, local.z, {
      belowFeet: local.y + MAX_STEP_HEIGHT_FEET,
      clearanceFeet: dimensions.height,
    });
    if (
      !support ||
      Math.abs(support.heightFeet + map.originFeet.y - start.y) > MAX_STEP_HEIGHT_FEET + EPSILON
    )
      continue;
    const raised = { x: local.x, y: localTarget.y, z: local.z };
    if (
      !geometry.isSpaceClear({
        min: {
          x: local.x - dimensions.width / 2,
          y: support.heightFeet + EPSILON,
          z: local.z - dimensions.width / 2,
        },
        max: {
          x: local.x + dimensions.width / 2,
          y: localTarget.y + dimensions.height - EPSILON,
          z: local.z + dimensions.width / 2,
        },
      }) ||
      !geometry.isSweptSpaceClear(
        raised,
        localTarget,
        dimensions.width / 2,
        localTarget.y + EPSILON,
        localTarget.y + dimensions.height - EPSILON
      )
    )
      continue;
    position.y = support.heightFeet + map.originFeet.y;
    if (
      !geometry.isSpaceClear({
        min: {
          x: local.x - dimensions.width / 2,
          y: support.heightFeet + EPSILON,
          z: local.z - dimensions.width / 2,
        },
        max: {
          x: local.x + dimensions.width / 2,
          y: support.heightFeet + dimensions.height - EPSILON,
          z: local.z + dimensions.width / 2,
        },
      })
    )
      continue;
    return {
      world: world.toMapPosition(mapId, position),
      mantle: true,
      grip: {
        mapId,
        pointFeet: campaignToMapFeet(map, contact),
        offsetFeet,
        normal: horizontalNormal(wall.normal),
      },
      distance: length(start, position),
    };
  }
  return null;
}

export function planGroundMantle(world, mapId, startWorld, grip, destination, options = {}) {
  options = { mapId, ...options };
  const start = world.toCampaignPosition(mapId, startWorld);
  const target = world.toCampaignPosition(mapId, destination.point);
  const dimensions = windowCreatureDimensions(options.creatureSize);
  if (target.y <= start.y || target.y - start.y > dimensions.height + EPSILON)
    unavailable('This wall needs a full climbing route');
  const support = world.findSupportBelow({ ...target, y: target.y + EPSILON }, options);
  if (!support || support.mapId !== mapId || Math.abs(support.positionFeet.y - target.y) > EPSILON)
    unavailable('The wall crown has no supported landing');
  target.y = support.positionFeet.y;
  const raised = { ...start, y: target.y };
  const obstacles = world.getObstacles(options);
  assertBodyRoute(world, start, raised, options, obstacles);
  assertBodyRoute(world, raised, target, options, obstacles);
  const vertical = (target.y - start.y) * 2;
  const horizontal = Math.hypot(target.x - raised.x, target.z - raised.z);
  const metric = options.distanceMetric ?? world.getMovementRules?.().walking;
  if (!['grid', 'physical'].includes(metric))
    throw new Error('Climbing requires a valid movement metric');
  const physical = metric === 'physical';
  const costFeet = physical
    ? vertical + horizontal
    : Math.ceil((vertical + horizontal) / 5 - EPSILON) * 5;
  if (costFeet > options.allowanceFeet + EPSILON)
    unavailable('Not enough movement remains to mantle this wall', 'insufficient-movement');
  const raisedWorld = world.toMapPosition(mapId, raised),
    targetWorld = world.toMapPosition(mapId, target);
  return {
    grip,
    costFeet,
    targetWorld,
    gapFalls: [],
    points: [
      {
        mapId,
        world: raisedWorld,
        pose: { kind: 'ground', world: raisedWorld },
        kind: 'mantle',
        transient: true,
        gripHeight: targetWorld.y,
        cost: vertical,
      },
      {
        mapId,
        world: targetWorld,
        pose: { kind: 'ground', world: targetWorld, surfaceId: support.surfaceId },
        kind: 'ground',
        cost: costFeet,
      },
    ],
  };
}

function assertBodyRoute(world, start, end, options, obstacles) {
  const dimensions = windowCreatureDimensions(options.creatureSize);
  const radius = dimensions.width / 2;
  const body = {
    min: {
      x: Math.min(start.x, end.x) - radius + EPSILON,
      y: Math.min(start.y, end.y) + EPSILON,
      z: Math.min(start.z, end.z) - radius + EPSILON,
    },
    max: {
      x: Math.max(start.x, end.x) + radius - EPSILON,
      y: Math.max(start.y, end.y) + dimensions.height - EPSILON,
      z: Math.max(start.z, end.z) + radius - EPSILON,
    },
  };
  const diagonal = Math.abs(end.x - start.x) > EPSILON && Math.abs(end.z - start.z) > EPSILON;
  const swept = diagonal && sweptBodyCell(start, end, radius - EPSILON, body.min.y, body.max.y);
  if (
    obstacles.some((bounds) =>
      swept ? cellIntersectsSolid(swept, bounds) : boundsIntersectSolid(body, bounds, EPSILON)
    )
  )
    unavailable('A wall, floor or railing blocks the climbing route');
  for (const actor of options.occupants || []) {
    if (!world.sharesLocation(actor.mapId, options.mapId)) continue;
    const position = world.toCampaignPosition(actor.mapId, actor.world);
    const other = windowCreatureDimensions(actor.creatureSize);
    const otherRadius = creatureOccupancyRadius(actor.creatureSize ?? 'medium', {
      bodyWidthFeet: other.width,
      moverWidthFeet: dimensions.width,
    });
    if (
      position.x + otherRadius > body.min.x &&
      position.x - otherRadius < body.max.x &&
      position.z + otherRadius > body.min.z &&
      position.z - otherRadius < body.max.z &&
      position.y + other.height > body.min.y &&
      position.y < body.max.y
    )
      unavailable('Another creature blocks the climbing route');
  }
}

function verticalRoute(world, mapId, start, end, attachment, options) {
  const direction = Math.sign(end.y - start.y);
  if (!direction) return [];
  const intervals = columnIntervals(world, attachment, start, options);
  const route = [];
  let point = { ...start };
  for (
    let count = 0;
    count <= intervals.length + 1 && Math.abs(point.y - end.y) > EPSILON;
    count++
  ) {
    const span = intervals.find(
      ({ low, high }) => point.y >= low - EPSILON && point.y <= high + EPSILON
    );
    if (!span) unavailable('There is no physical wall grip along this route');
    const y = direction < 0 ? Math.max(end.y, span.low) : Math.min(end.y, span.high);
    if (Math.abs(y - point.y) > EPSILON) {
      point = { ...point, y };
      route.push({ point, kind: 'climb' });
    }
    if (Math.abs(point.y - end.y) <= EPSILON) break;
    if (direction > 0) unavailable('An upward opening gap needs another climbing route');
    if (options.avoidGapDrops) unavailable('This climbing route crosses an opening gap');
    const below = intervals
      .filter((entry) => entry.high < point.y - EPSILON)
      .sort((a, b) => b.high - a.high)[0];
    if (!below || below.high < end.y - EPSILON)
      unavailable('There is no reachable wall grip below this opening');
    point = { ...point, y: below.high };
    route.push({ point, kind: 'catch', fallFeet: y - point.y });
  }
  return route;
}

function lateralRoute(world, mapId, start, end, attachment, options) {
  const lateral = acrossTo(start, { ...end, y: start.y }, attachment);
  const segments = [];
  if (length(start, lateral) > EPSILON) {
    const geometry = geometryFor(world, options, attachment.owner.id);
    const cuts = geometry.getPartition();
    const candidates = [0, 1];
    const count = Math.ceil(Math.hypot(lateral.x - start.x, lateral.z - start.z) / 0.5);
    for (let i = 1; i < count; i++) candidates.push(i / count);
    const source = campaignToMapFeet(attachment.owner, start);
    const target = campaignToMapFeet(attachment.owner, lateral);
    for (const axis of ['x', 'z']) {
      const delta = target[axis] - source[axis];
      if (Math.abs(delta) <= EPSILON) continue;
      for (const cut of cuts[axis]) {
        const ratio = (cut - source[axis]) / delta;
        if (ratio > 0 && ratio < 1) candidates.push(ratio);
      }
    }
    candidates.sort((a, b) => a - b);
    if (
      candidates.some(
        (ratio, index) =>
          index > 0 &&
          !validAt(
            world,
            mapId,
            lerp(start, lateral, (ratio + candidates[index - 1]) / 2),
            attachment,
            options
          )
      )
    )
      unavailable('Sideways travel through an opening needs another solid-wall route');
    segments.push({ point: lateral, kind: 'climb' });
  }
  return segments;
}

function attachedRoute(world, mapId, start, end, attachment, options) {
  const upright = { ...start, y: end.y };
  try {
    return [
      ...verticalRoute(world, mapId, start, upright, attachment, options),
      ...lateralRoute(world, mapId, upright, end, attachment, options),
    ];
  } catch (error) {
    if (!(error instanceof ConnectionUnavailableError)) throw error;
    const across = acrossTo(start, { ...end, y: start.y }, attachment);
    try {
      return [
        ...lateralRoute(world, mapId, start, across, attachment, options),
        ...verticalRoute(world, mapId, across, end, attachment, options),
      ];
    } catch (fallback) {
      if (!(fallback instanceof ConnectionUnavailableError) || !options.avoidGapDrops)
        throw fallback;
      const tangent = tangentOf(attachment.normal);
      const columns = [
        ...new Set([
          ...wallColumns(world, attachment, start, options),
          ...wallColumns(world, attachment, end, options),
        ]),
      ].sort(
        (a, b) =>
          Math.abs(a - dot(start, tangent)) +
          Math.abs(a - dot(end, tangent)) -
          Math.abs(b - dot(start, tangent)) -
          Math.abs(b - dot(end, tangent))
      );
      for (const column of columns) {
        const upper = acrossTo(
          start,
          { x: tangent.x * column, y: start.y, z: tangent.z * column },
          attachment
        );
        const lower = { ...upper, y: end.y };
        try {
          return [
            ...lateralRoute(world, mapId, start, upper, attachment, options),
            ...verticalRoute(world, mapId, upper, lower, attachment, options),
            ...lateralRoute(world, mapId, lower, end, attachment, options),
          ];
        } catch (detour) {
          if (!(detour instanceof ConnectionUnavailableError)) throw detour;
        }
      }
      throw fallback;
    }
  }
}

function raisedPlatformRoute(world, mapId, start, end, attachment, options, obstacles) {
  const { height: bodyHeight } = windowCreatureDimensions(options.creatureSize);
  const minimum = Math.max(start.y, end.y);
  const heights = [...new Set([minimum, ...obstacles.map((bounds) => bounds.max.y)])]
    .filter((height) => height >= minimum - EPSILON && height <= end.y + bodyHeight + EPSILON)
    .sort((a, b) => a - b);
  if (end.y > start.y + EPSILON) {
    for (const height of heights) {
      const lip = { ...end, y: height - bodyHeight };
      if (!validAt(world, mapId, lip, attachment, options)) continue;
      const crest = {
        ...end,
        y: height,
        x: end.x - attachment.normal.x * (attachment.offsetFeet + EPSILON * 2),
        z: end.z - attachment.normal.z * (attachment.offsetFeet + EPSILON * 2),
      };
      const support = world.findSupportBelow({ ...crest, y: height + EPSILON }, options);
      if (
        !support ||
        support.mapId !== mapId ||
        Math.abs(support.positionFeet.y - height) > EPSILON
      )
        continue;
      try {
        const route = attachedRoute(world, mapId, start, lip, attachment, options);
        route.push(
          { point: { ...end, y: height }, kind: 'mantle', support, gripHeight: height },
          { point: crest, kind: 'ground', support }
        );
        let previous = start;
        for (const segment of route) {
          assertBodyRoute(world, previous, segment.point, options, obstacles);
          previous = segment.point;
        }
        return route;
      } catch (error) {
        if (!(error instanceof ConnectionUnavailableError)) throw error;
      }
    }
  }
  const floor = world.findSupportBelow({ ...end, y: end.y + EPSILON }, options);
  if (!floor || floor.mapId !== mapId || Math.abs(floor.positionFeet.y - end.y) > EPSILON)
    unavailable('This platform has no supported landing beside the climbing wall');
  for (const height of heights) {
    const raised = { ...end, y: height };
    if (!validAt(world, mapId, raised, attachment, options)) continue;
    try {
      const route = attachedRoute(world, mapId, start, raised, attachment, options);
      route.push({ point: end, kind: 'drop', fallFeet: height - end.y, support: floor });
      let previous = start;
      for (const segment of route) {
        assertBodyRoute(world, previous, segment.point, options, obstacles);
        previous = segment.point;
      }
      return route;
    } catch (error) {
      if (!(error instanceof ConnectionUnavailableError)) throw error;
    }
  }
  unavailable('No supported wall route clears this platform and its railings');
}

function mantleRoute(world, mapId, start, end, target, support, attachment, options, obstacles) {
  const { height } = windowCreatureDimensions(options.creatureSize);
  const lip = { ...end, y: target.y - height };
  if (!validAt(world, mapId, lip, attachment, options))
    unavailable('This platform needs a reachable solid climbing face, not an unsupported overhang');
  const route = attachedRoute(world, mapId, start, lip, attachment, options);
  let landing = target;
  if (options.climbAllowanceFeet > 0) {
    landing = {
      ...end,
      y: target.y,
      x: end.x - attachment.normal.x * (attachment.offsetFeet + EPSILON * 2),
      z: end.z - attachment.normal.z * (attachment.offsetFeet + EPSILON * 2),
    };
    support = world.findSupportBelow({ ...landing, y: landing.y + EPSILON }, options);
    if (
      !support ||
      support.mapId !== mapId ||
      Math.abs(support.positionFeet.y - landing.y) > EPSILON
    )
      unavailable('The climbing recovery needs a supported landing beside the wall');
    landing.y = support.positionFeet.y;
  }
  route.push(
    { point: { ...lip, y: target.y }, kind: 'mantle', support },
    { point: landing, kind: 'ground', support }
  );
  let previous = start;
  for (const segment of route) {
    assertBodyRoute(world, previous, segment.point, options, obstacles);
    previous = segment.point;
  }
  return route;
}

function recessedMantleRoute(world, mapId, start, end, target, support, grip, options, obstacles) {
  const { height } = windowCreatureDimensions(options.creatureSize);
  const lip = target.y - height;
  if (
    !columnIntervals(world, grip, end, options).some(
      ({ low, high }) => lip >= low && lip <= high + EPSILON
    )
  )
    return null;
  for (const offsetFeet of longerGripOffsets(grip.offsetFeet)) {
    const change = offsetFeet - grip.offsetFeet;
    const shifted = (point) => ({
      ...point,
      x: point.x + grip.normal.x * change,
      z: point.z + grip.normal.z * change,
    });
    const outset = shifted(start);
    const attachment = { ...grip, offsetFeet };
    if (!validAt(world, mapId, outset, attachment, options)) continue;
    try {
      assertBodyRoute(world, start, outset, options, obstacles);
      const route = mantleRoute(
        world,
        mapId,
        outset,
        shifted(end),
        target,
        support,
        attachment,
        options,
        obstacles
      );
      return {
        attachment,
        route: [{ point: outset, kind: 'climb', gripOffsetFromFeet: grip.offsetFeet }, ...route],
      };
    } catch (error) {
      if (!(error instanceof ConnectionUnavailableError)) throw error;
    }
  }
  return null;
}

export function planSurfaceClimb(world, mapId, startWorld, grip, destination, options = {}) {
  options = { mapId, ...options };
  const { height: bodyHeight } = windowCreatureDimensions(options.creatureSize);
  if (!world.sharesLocation(mapId, options.mapId))
    throw new Error('Climbing cannot cross independent locations');
  if (
    !destination?.point ||
    !destination.normal ||
    !axes.every(
      (axis) =>
        Number.isFinite(destination.point[axis]) && Number.isFinite(destination.normal[axis])
    )
  )
    throw new Error('Climbing requires a finite floor or wall intersection');
  if (!validGripReference(grip))
    throw new Error('Physical climbing requires a valid wall attachment');
  if (grip.connectionId !== undefined)
    unavailable('Use the ladder up or down controls before climbing another surface');
  let attachment = frame(mapsOf(world, mapId), grip, options.creatureSize);
  if (!attachment) throw new Error('The climbing wall no longer exists');
  const start = world.toCampaignPosition(mapId, startWorld);
  if (!validAt(world, mapId, start, attachment, options))
    unavailable('The creature no longer has a physical wall hold');
  const target = world.toCampaignPosition(options.mapId || mapId, destination.point);
  const supported = isFloorSurface(destination);
  if (!supported && Math.abs(destination.normal.y) >= 0.45)
    unavailable('Choose a wall handhold or a supported floor, not a ceiling');
  if (!supported) target.y -= bodyHeight;
  if (
    !supported &&
    Math.abs(dot(target, attachment.normal) - dot(attachment.contact, attachment.normal)) >
      attachment.offsetFeet + 0.1
  )
    unavailable('Choose a destination on the attached wall');
  let support = supported
    ? world.findSupportBelow({ ...target, y: target.y + EPSILON }, options)
    : null;
  if (supported && (!support || Math.abs(support.positionFeet.y - target.y) > EPSILON))
    unavailable('Choose a real supported destination');
  if (support) target.y = support.positionFeet.y;
  const end = acrossTo(start, target, attachment);
  if (supported && target.y < start.y + EPSILON) {
    support = world.findSupportBelow({ ...end, y: target.y + EPSILON }, options);
    if (!support || Math.abs(support.positionFeet.y - target.y) > EPSILON)
      unavailable(
        'The clicked floor is not beside this wall; choose an opening or another supported route'
      );
    target.y = end.y = support.positionFeet.y;
  }
  if (support && support.mapId !== mapId)
    unavailable('Use the physical opening to enter the floor on another map');
  const metric = options.distanceMetric ?? world.getMovementRules?.().walking;
  if (!['grid', 'physical'].includes(metric))
    throw new Error('Climbing requires a valid movement metric');
  const physical = metric === 'physical';
  const obstacles = world.getObstacles(options);
  let route;
  try {
    if (supported && target.y < start.y + EPSILON) {
      const beforeGround = { ...end, y: Math.min(start.y, target.y + EPSILON) };
      const intervals = columnIntervals(world, attachment, end, options);
      const last = intervals
        .filter((entry) => entry.high >= target.y && entry.low <= start.y)
        .sort((a, b) => a.low - b.low)[0];
      if (last) {
        beforeGround.y = Math.max(target.y, last.low);
        route = attachedRoute(world, mapId, start, beforeGround, attachment, options);
      } else route = [];
      const previous = route.at(-1)?.point || start;
      if (previous.y > target.y + EPSILON)
        route.push({
          point: { ...previous, y: target.y },
          kind: 'drop',
          fallFeet: previous.y - target.y,
          support,
        });
      else route.push({ point: { ...previous, y: target.y }, kind: 'ground', support });
      let before = start;
      for (const segment of route) {
        assertBodyRoute(world, before, segment.point, options, obstacles);
        before = segment.point;
      }
    } else if (supported) {
      route = mantleRoute(
        world,
        mapId,
        start,
        end,
        target,
        support,
        attachment,
        options,
        obstacles
      );
    } else {
      if (!validAt(world, mapId, end, attachment, options))
        unavailable('Choose a wall point with a solid grip and clear body space');
      route = attachedRoute(world, mapId, start, end, attachment, options);
    }
  } catch (error) {
    if (!supported || !(error instanceof ConnectionUnavailableError)) throw error;
    const adjusted =
      physical && target.y > start.y + EPSILON
        ? recessedMantleRoute(
            world,
            mapId,
            start,
            end,
            target,
            support,
            attachment,
            options,
            obstacles
          )
        : null;
    if (adjusted) ({ route, attachment } = adjusted);
    else route = raisedPlatformRoute(world, mapId, start, end, attachment, options, obstacles);
  }
  const allowance = options.allowanceFeet ?? Infinity;
  if ((allowance !== Infinity && !Number.isFinite(allowance)) || allowance < 0)
    throw new Error('Climbing requires a valid movement allowance');
  const distanceBetween = (a, b) =>
    physical ? Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z) : length(a, b);
  const movementTerrain =
    options.movementTerrain ?? geometryFor(world, options, mapId).movementTerrain;
  const owner = readMap(world, mapId);
  const multiplier = options.groundCostMultiplier ?? 1;
  const groundCost = (a, b) => {
    const distance = distanceBetween(a, b);
    if (!movementTerrain?.active) return distance * multiplier;
    const from = campaignToMapFeet(owner, a),
      to = campaignToMapFeet(owner, b);
    return physical
      ? movementTerrain.lineCost(from, to, distance, multiplier)
      : distance * (multiplier + (movementTerrain.isDifficult(to) ? 1 : 0));
  };
  const chargedCost = (cost) => (physical ? cost : Math.ceil(cost / 5 - EPSILON) * 5);
  const climbAllowance = options.climbAllowanceFeet ?? 0;
  const climbCost = (from, to, spent) =>
    climbingMovementLineCost(
      campaignToMapFeet(owner, from),
      campaignToMapFeet(owner, to),
      climbAllowance,
      spent,
      {
        movementTerrain: options.climbMovementTerrain ?? movementTerrain,
        extraCost: options.climbExtraCost ?? 0,
        distanceFeet: distanceBetween(from, to),
      }
    );
  let previous = start,
    spent = 0;
  const points = [];
  for (let routeIndex = 0; routeIndex < route.length; routeIndex++) {
    const segment = route[routeIndex];
    const distance = distanceBetween(previous, segment.point);
    const climbing = segment.kind === 'climb' || segment.kind === 'mantle';
    const cost = climbing
      ? climbCost(previous, segment.point, spent)
      : segment.kind === 'ground'
        ? groundCost(previous, segment.point)
        : 0;
    if (segment.kind === 'mantle') {
      const suffix = cost + groundCost(segment.point, route[routeIndex + 1].point);
      if (chargedCost(spent + suffix) > allowance) break;
    }
    if (cost > 0 && spent >= allowance - EPSILON) break;
    const remaining = Math.max(0, allowance - spent);
    let ratio = 1;
    const price = (point) =>
      climbing
        ? climbCost(previous, point, spent)
        : segment.kind === 'ground'
          ? groundCost(previous, point)
          : 0;
    if (cost > remaining) {
      let low = 0,
        high = 1;
      for (let index = 0; index < 64 && (high - low) * distance > 1e-9; index++) {
        const middle = (low + high) / 2;
        if (price(lerp(previous, segment.point, middle)) <= remaining) low = middle;
        else high = middle;
      }
      ratio = low;
    }
    const point = lerp(previous, segment.point, ratio);
    assertBodyRoute(world, previous, point, options, obstacles);
    const count = segment.kind === 'climb' ? Math.max(1, Math.ceil((distance * ratio) / 2.5)) : 1;
    for (let index = 1; index <= count; index++) {
      const feet = lerp(previous, point, index / count);
      const landed = ratio === 1 && index === count && ['ground', 'drop'].includes(segment.kind);
      const hold =
        segment.gripOffsetFromFeet === undefined
          ? attachment
          : {
              ...attachment,
              offsetFeet:
                segment.gripOffsetFromFeet +
                (attachment.offsetFeet - segment.gripOffsetFromFeet) * ratio * (index / count),
            };
      const pose = landed
        ? {
            kind: 'ground',
            world: world.toMapPosition(segment.support.mapId, feet),
            surfaceId: segment.support.surfaceId,
          }
        : poseAt(world, mapId, feet, hold);
      if (!landed && segment.kind !== 'mantle' && !validAt(world, mapId, feet, hold, options))
        unavailable('The route has no safe physical wall hold');
      points.push({
        world: world.toMapPosition(mapId, feet),
        pose,
        mapId: landed ? segment.support.mapId : mapId,
        kind: segment.kind,
        ...(segment.kind === 'mantle'
          ? {
              transient: true,
              gripHeight: world.toMapPosition(mapId, {
                ...target,
                y: segment.gripHeight ?? target.y,
              }).y,
            }
          : {}),
        ...(segment.fallFeet ? { fallFeet: segment.fallFeet } : {}),
        cost: spent + price(feet),
      });
    }
    spent += price(point);
    previous = point;
    if (ratio < 1) break;
  }
  if (!points.length) unavailable('No climbing movement remains', 'insufficient-movement');
  const costFeet = chargedCost(spent);
  if (costFeet > allowance + EPSILON)
    unavailable('Not enough movement remains for this climb', 'insufficient-movement');
  points.at(-1).cost = costFeet;
  return {
    points,
    costFeet,
    grip,
    targetWorld: points.at(-1).world,
    gapFalls: points.filter((point) => point.kind === 'catch').map((point) => point.fallFeet),
  };
}
