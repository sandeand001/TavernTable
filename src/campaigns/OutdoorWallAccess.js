import { getHearthfoldVillageSupport } from '../config/assets/HearthfoldVillageAssets.js';
import {
  isHearthfoldCityWall,
  hearthfoldWallRunLayouts,
  hearthfoldCityWallNavigationPoints,
} from '../terrain/HearthfoldCityWalls.js';
import { buildSurfaceRange, getSurfaceRoute } from '../terrain/SurfaceNavigation.js';
import { cellIntersectsSolid, sweptBodyCell } from '../terrain/ConvexGeometry.js';
import { volumeCell } from '../terrain/TerrainVolumeShape.js';
import { buildingLocalToFeet } from '../terrain/BuildingModel.js';
import { gatehouseRoofCrownPoints } from '../terrain/HearthfoldGatehouseRoof.js';
import {
  planPhysicalSurfaceMovement,
  physicalSurfaceRoute,
  PhysicalRouteUnavailableError,
} from '../entities/creatures/movement/physicalSurfaceMovement.js';
import {
  windowCreatureDimensions,
  ConnectionUnavailableError,
} from './CampaignConnectionGeometry.js';
import { planSurfaceClimb, openingSurfaceGrip } from './CampaignSurfaceClimb.js';
import { planSurfaceClimbApproach } from './CampaignSurfaceApproach.js';
import {
  navigationGeometry,
  prepareSurfacePoint,
} from '../entities/creatures/movement/surfaceGeometry.js';
import {
  getTokenConditions,
  facingAngleFromDirection,
} from '../entities/creatures/TokenMovement.js';

import { FEET_PER_GRID_SQUARE, MAX_STEP_HEIGHT_FEET } from '../config/TokenMovementConfig.js';

const EPS = 1e-5;
const unavailable = (message) => {
  throw new ConnectionUnavailableError(message);
};

function gateParapetLanding(geometry, spec, volumeName) {
  const floor = geometry.getVolume(`${spec.id}-native-${volumeName}`);
  const wall = geometry.getVolume(
    `${spec.id}-native-${volumeName.replace('patrol-floor', 'front-wall')}`
  );
  if (!floor || !wall) throw new Error('The gatehouse requires its native parapet floor and wall');
  const origin = buildingLocalToFeet(spec, { x: 0, y: 0, z: 0 });
  const ahead = buildingLocalToFeet(spec, { x: 0, y: 0, z: 1 });
  const direction = { x: ahead.x - origin.x, z: ahead.z - origin.z };
  const dot = (point) => point.x * direction.x + point.z * direction.z;
  const inner = Math.min(...volumeCell(wall).faces.flatMap((face) => face.vertices.map(dot)));
  const centre = {
    x: (floor.bounds.min.x + floor.bounds.max.x) / 2,
    y: floor.bounds.max.y,
    z: (floor.bounds.min.z + floor.bounds.max.z) / 2,
  };
  const offset = inner - dot(centre) - FEET_PER_GRID_SQUARE / 2 - EPS * 2;
  return {
    floor,
    pointFeet: {
      ...centre,
      x: centre.x + direction.x * offset,
      z: centre.z + direction.z * offset,
    },
  };
}

export function outdoorWallAccesses(world, mapId) {
  const map = world.getMapSnapshot ? world.getMapSnapshot(mapId) : world.getMap(mapId);
  const geometry = world.getMapGeometry(mapId),
    specs = geometry.getStructures();
  const layouts = hearthfoldWallRunLayouts(specs),
    accesses = [];
  for (const spec of specs) {
    if (isHearthfoldCityWall(spec)) {
      for (const [index, point] of hearthfoldCityWallNavigationPoints(
        spec,
        specs,
        layouts
      ).entries()) {
        const pointFeet = { x: point.x, y: point.y, z: point.z };
        const support = geometry.findSupport(point.x, point.z, { belowFeet: point.y + EPS });
        accesses.push({
          id: `outdoor-access:${spec.id}:walk:${index}`,
          name: 'Wall walk',
          kind: 'wall-walk',
          mapId,
          pointFeet,
          surfaceId: support?.id ?? null,
          viewMapId: mapId,
          viewPointFeet: pointFeet,
          detail: false,
        });
      }
    }
    if (getHearthfoldVillageSupport(spec)?.cityKind !== 'cityGatehouse') continue;
    for (const crown of gatehouseRoofCrownPoints(spec)) {
      const p = crown.pointFeet;
      const support = geometry.findSupport(p.x, p.z, { belowFeet: p.y + EPS, clearanceFeet: 5 });
      if (
        !support ||
        Math.abs(support.heightFeet - p.y) > EPS ||
        !geometry.isSpaceClear({
          min: { x: p.x - 0.5, y: p.y + EPS, z: p.z - 0.5 },
          max: { x: p.x + 0.5, y: p.y + 5 - EPS, z: p.z + 0.5 },
        })
      )
        continue;
      accesses.push({
        id: `outdoor-access:${spec.id}:crown:${crown.id}`,
        name: crown.kind === 'coping' ? 'Turret parapet crown' : 'Turret battlement',
        kind: 'gate-parapet',
        mapId,
        pointFeet: p,
        surfaceId: support.id,
        detail: false,
        viewMapId: mapId,
        viewPointFeet: p,
        stepOffFeet: crown.stepOffFeet,
      });
    }
    const door = world
      .getLogicalPassages()
      .find(
        (door) =>
          door.version === 5 &&
          door.building.ownerMapId === mapId &&
          door.building.structureId === spec.id &&
          (door.building.entryId ?? 'main') === 'main'
      );
    const layout =
      door &&
      world
        .getInteriorLayouts()
        .find((layout) => layout.areas.some((area) => area.mapId === door.ends[1].mapId));
    const top = layout?.areas.find((area) => area.areaId === 'cityGatehouse-room-3');
    if (!top) continue;
    const upper = world.getMap(top.mapId);
    for (const [side, volumeName, xFeet] of [
      ['west', 'east-patrol-floor', 7.5],
      ['east', 'west-patrol-floor', upper.grid.cols * 5 - 7.5],
    ]) {
      const { floor, pointFeet } = gateParapetLanding(geometry, spec, volumeName);
      const viewPointFeet = { x: xFeet, y: 0, z: 7.5 };
      accesses.push({
        id: `outdoor-access:${spec.id}:parapet:${side}`,
        name: 'Gatehouse parapet',
        kind: 'gate-parapet',
        mapId,
        pointFeet,
        surfaceId: floor.id,
        viewMapId: top.mapId,
        viewPointFeet,
        detail: spec.building.nativeRoofAccess !== 1,
      });
    }
  }
  for (const summary of world.listMaps()) {
    if (summary.id === mapId) continue;
    const owner = world.getMapSnapshot
      ? world.getMapSnapshot(summary.id)
      : world.getMap(summary.id);
    if (
      !(owner.terrain.geometry?.structures || []).some(
        (spec) => getHearthfoldVillageSupport(spec)?.cityKind === 'cityGatehouse'
      )
    )
      continue;
    for (const spec of world.getMapGeometry(owner.id).getStructures()) {
      if (getHearthfoldVillageSupport(spec)?.cityKind !== 'cityGatehouse') continue;
      const door = world
        .getLogicalPassages()
        .find(
          (door) =>
            door.version === 5 &&
            door.building.ownerMapId === owner.id &&
            door.building.structureId === spec.id &&
            (door.building.entryId ?? 'main') === 'main'
        );
      const layout =
        door &&
        world
          .getInteriorLayouts()
          .find((layout) => layout.areas.some((area) => area.mapId === door.ends[1].mapId));
      if (
        !layout?.areas.some(
          (area) => area.mapId === mapId && area.areaId === 'cityGatehouse-room-3'
        )
      )
        continue;
      const source = world.getMapGeometry(owner.id);
      for (const [side, volumeName, xFeet] of [
        ['west', 'east-patrol-floor', 7.5],
        ['east', 'west-patrol-floor', map.grid.cols * 5 - 7.5],
      ]) {
        const { pointFeet } = gateParapetLanding(source, spec, volumeName);
        accesses.push({
          id: `outdoor-access:${spec.id}:parapet:${side}:return`,
          name: 'Exterior parapet',
          kind: 'parapet-return',
          mapId,
          pointFeet: { x: xFeet, y: 0, z: 7.5 },
          surfaceId: null,
          viewMapId: owner.id,
          viewPointFeet: pointFeet,
          detail: true,
        });
      }
    }
  }
  return accesses;
}

function flightObstacles(world, actor, options) {
  const obstacles = [...world.getObstacles({ mapId: actor.mapId, geometry: options.geometry })];
  for (const other of options.occupants || []) {
    if (other.id === actor.id || !world.sharesLocation(actor.mapId, other.mapId)) continue;
    const at = world.toCampaignPosition(other.mapId, other.world);
    const body = windowCreatureDimensions(other.creatureSize || 'medium');
    obstacles.push({
      min: { x: at.x - body.width / 2, y: at.y + EPS, z: at.z - body.width / 2 },
      max: { x: at.x + body.width / 2, y: at.y + body.height - EPS, z: at.z + body.width / 2 },
    });
  }
  return obstacles;
}

function flightSegmentClear(start, end, dimensions, obstacles) {
  const swept = sweptBodyCell(
    start,
    end,
    dimensions.width / 2,
    Math.min(start.y, end.y) + EPS,
    Math.max(start.y, end.y) + dimensions.height - EPS
  );
  return !obstacles.some((solid) => cellIntersectsSolid(swept, solid));
}

function flightDimensions(actor, options) {
  const dimensions = windowCreatureDimensions(
    options.creatureSize || actor.creatureSize || 'medium'
  );
  return {
    width: Math.max(FEET_PER_GRID_SQUARE, dimensions.width),
    height: Math.max(FEET_PER_GRID_SQUARE, dimensions.height),
  };
}

export function assertOutdoorFlightSegment(world, actor, start, end, options = {}) {
  const dimensions = flightDimensions(actor, options);
  if (
    !flightSegmentClear(
      world.toCampaignPosition(actor.mapId, start),
      world.toCampaignPosition(actor.mapId, end),
      dimensions,
      flightObstacles(world, actor, options)
    )
  )
    unavailable('The flying approach to the outdoor walk is no longer clear');
}

function flightAccessPlan(world, actor, point, options) {
  const dimensions = flightDimensions(actor, options);
  const start = world.toCampaignPosition(actor.mapId, actor.world);
  const goal = world.toCampaignPosition(actor.mapId, point);
  const obstacles = flightObstacles(world, actor, options);
  const radius = dimensions.width / 2,
    allowance = options.allowanceFeet;
  const heights = new Set([Math.max(start.y, goal.y)]);
  for (const solid of obstacles) {
    if (
      solid.max.x < Math.min(start.x, goal.x) - radius ||
      solid.min.x > Math.max(start.x, goal.x) + radius ||
      solid.max.z < Math.min(start.z, goal.z) - radius ||
      solid.min.z > Math.max(start.z, goal.z) + radius ||
      !Number.isFinite(solid.max.y) ||
      solid.max.y < goal.y - EPS
    )
      continue;
    heights.add(solid.max.y + EPS * 2);
  }
  for (const height of [...heights].sort((a, b) => a - b)) {
    const candidates = [{ ...start, y: height }, { ...goal, y: height }, goal];
    let previous = start,
      cost = 0,
      clear = true;
    const points = [];
    for (const next of candidates) {
      const distance =
        Math.max(Math.abs(next.x - previous.x), Math.abs(next.z - previous.z)) +
        Math.abs(next.y - previous.y);
      if (distance < EPS) continue;
      if (!flightSegmentClear(previous, next, dimensions, obstacles)) {
        clear = false;
        break;
      }
      cost += distance;
      const at = world.toMapPosition(actor.mapId, next),
        map = world.getMap(actor.mapId);
      points.push({
        mapId: actor.mapId,
        world: at,
        cost,
        kind: 'fly',
        gridX: Math.floor(at.x / map.grid.tileWorldSize),
        gridY: Math.floor(at.z / map.grid.tileWorldSize),
        pose: { kind: 'flight', world: at },
      });
      previous = next;
    }
    if (clear && cost <= allowance + EPS && points.length)
      return { points, costFeet: cost, targetWorld: point };
  }
  unavailable(
    'No clear flight to this walk fits the remaining movement; approach a clear takeoff point'
  );
}

export function isOutdoorWalkReached(actor, access, tileWorldSize) {
  const unit = tileWorldSize / 5,
    point = access.pointFeet;
  return (
    !actor.surfaceHold &&
    !actor.openingHold &&
    (actor.flightActive
      ? actor.world.y / unit >= point.y - EPS && actor.world.y / unit <= point.y + 1
      : Math.abs(actor.world.y / unit - point.y) <= MAX_STEP_HEIGHT_FEET + EPS) &&
    Math.max(Math.abs(actor.world.x / unit - point.x), Math.abs(actor.world.z / unit - point.z)) <=
      5 + EPS
  );
}

export function requiresCrownDescent(world, actor, surface, tileWorldSize) {
  if (
    surface?.kind !== 'floor' ||
    (surface.mapId && surface.mapId !== actor.mapId) ||
    !Number.isFinite(surface.point?.y) ||
    (actor.world.y - surface.point.y) * (FEET_PER_GRID_SQUARE / tileWorldSize) <=
      MAX_STEP_HEIGHT_FEET + EPS
  )
    return false;
  const height = (actor.world.y * FEET_PER_GRID_SQUARE) / tileWorldSize;
  return (
    world
      ?.getOutdoorWalkAccesses?.(actor.mapId)
      .some(
        (access) =>
          access.stepOffFeet &&
          Math.abs(height - access.pointFeet.y) <= EPS &&
          isOutdoorWalkReached(actor, access, tileWorldSize)
      ) ?? false
  );
}

export function planOutdoorWallAccess(world, actor, accessId, options = {}) {
  const access = world.getOutdoorWalkAccesses(actor.mapId).find((access) => access.id === accessId);
  if (!access) unavailable('This outdoor walk is no longer available on the creature map');
  const map = world.getMap(actor.mapId),
    unit = map.grid.tileWorldSize / 5;
  const geometry = options.geometry || world.getMapGeometry(actor.mapId);
  const point = Object.fromEntries(
    ['x', 'y', 'z'].map((axis) => [axis, access.pointFeet[axis] * unit])
  );
  const surface = {
    kind: 'floor',
    mapId: actor.mapId,
    surfaceId: access.surfaceId,
    point,
    normal: { x: 0, y: 1, z: 0 },
  };
  const allowance = options.allowanceFeet ?? 0;
  if (options.stepOffSide !== undefined)
    return planOutdoorWallStepOff(world, actor, access, options);
  if (allowance <= 0) unavailable('No movement remains to reach this outdoor walk');
  const arrived =
    !options.surfaceGrip &&
    !options.openingHold &&
    isOutdoorWalkReached(actor, access, map.grid.tileWorldSize);
  let operation,
    plan,
    targetMapId = actor.mapId,
    targetPose;
  if (access.detail && arrived) {
    if (!access.viewMapId) unavailable('The host must validate this parapet transfer');
    if (!actor.flightActive) {
      const standing = world.findLocalSupport(actor.mapId, actor.world, { clearanceFeet: 5 });
      if (!standing || Math.abs(standing.heightWorld - actor.world.y) > EPS)
        unavailable('Reach a supported exterior parapet landing before entering its detailed view');
    }

    targetMapId = access.viewMapId;
    const destination = world.getMap(targetMapId),
      destinationUnit = destination.grid.tileWorldSize / 5;
    const targetWorld = Object.fromEntries(
      ['x', 'y', 'z'].map((axis) => [axis, access.viewPointFeet[axis] * destinationUnit])
    );
    const support = world.findLocalSupport(targetMapId, targetWorld, { clearanceFeet: 5 });
    if (!support || Math.abs(support.heightWorld - targetWorld.y) > EPS)
      unavailable('The detailed parapet has no supported landing');
    const dimensions = windowCreatureDimensions(
      options.creatureSize || actor.creatureSize || 'medium'
    );
    const feet = world.toCampaignPosition(targetMapId, targetWorld),
      radius = dimensions.width / 2;
    const body = sweptBodyCell(feet, feet, radius, feet.y + EPS, feet.y + dimensions.height - EPS);
    if (
      world.getObstacles({ mapId: targetMapId }).some((solid) => cellIntersectsSolid(body, solid))
    )
      unavailable('The parapet landing does not have enough creature clearance');
    for (const other of options.occupants || []) {
      if (other.id === actor.id || !world.sharesLocation(targetMapId, other.mapId)) continue;
      const position = world.toCampaignPosition(other.mapId, other.world);
      const size = windowCreatureDimensions(other.creatureSize || 'medium');
      if (
        cellIntersectsSolid(body, {
          min: {
            x: position.x - size.width / 2,
            y: position.y + EPS,
            z: position.z - size.width / 2,
          },
          max: {
            x: position.x + size.width / 2,
            y: position.y + size.height - EPS,
            z: position.z + size.width / 2,
          },
        })
      )
        unavailable('The parapet landing is occupied');
    }
    if (allowance < 5 - EPS)
      unavailable('At least 5 feet of movement remains required for this transfer');
    operation = 'enter';
    plan = { costFeet: 5, targetWorld, points: [] };
    targetPose = { kind: actor.flightActive ? 'flight' : 'ground' };
  } else if (actor.flightActive) {
    operation = 'fly';
    plan = flightAccessPlan(world, actor, point, {
      ...options,
      geometry,
      allowanceFeet: allowance,
    });
    targetPose = { kind: 'ground', ...(access.surfaceId ? { surfaceId: access.surfaceId } : {}) };
  } else {
    const gm = {
      campaignWorld: world,
      campaignMapId: actor.mapId,
      spatial: {
        tileWorldSize: map.grid.tileWorldSize,
        worldToGrid: (x, z) => ({
          gridX: Math.floor(x / map.grid.tileWorldSize),
          gridY: Math.floor(z / map.grid.tileWorldSize),
        }),
      },
      terrainEngine: { geometry },
    };
    const query = {
      ...options,
      mapId: actor.mapId,
      geometry,
      allowanceFeet: allowance,
      creatureSize: actor.creatureSize || options.creatureSize || 'medium',
      distanceMetric: options.distanceMetric ?? world.getMovementRules?.().walking,
    };
    const dimensions = windowCreatureDimensions(query.creatureSize);
    const body =
      query.distanceMetric === 'physical'
        ? { bodyHeightFeet: dimensions.height, bodyRadiusFeet: dimensions.width / 2 }
        : {};
    const openingId = options.openingHold ?? actor.openingHold?.openingId;
    const grip =
      options.surfaceGrip ??
      actor.surfaceHold ??
      (openingId ? openingSurfaceGrip(world, actor.mapId, actor.world, openingId, query) : null);
    const range = grip
      ? null
      : buildSurfaceRange({
          geometry: navigationGeometry(gm, null, body),
          ...body,
          start: {
            gridX: actor.gridX,
            gridY: actor.gridY,
            xFeet: actor.world.x / unit,
            zFeet: actor.world.z / unit,
            heightFeet: actor.world.y / unit,
          },
          speedFeet: allowance,
          distanceMetric: query.distanceMetric,
          isOccupied: (x, z, height) =>
            (options.occupants || []).some((other) => {
              if (other.id === actor.id || !world.sharesLocation(actor.mapId, other.mapId))
                return false;
              const at = world.toMapPosition(
                actor.mapId,
                world.toCampaignPosition(other.mapId, other.world)
              );
              return (
                Math.floor(at.x / map.grid.tileWorldSize) === x &&
                Math.floor(at.z / map.grid.tileWorldSize) === z &&
                Math.abs(at.y / unit - height) < 5 - EPS
              );
            }),
        });
    const route = range
      ? getSurfaceRoute(
          range,
          Math.floor(point.x / map.grid.tileWorldSize),
          Math.floor(point.z / map.grid.tileWorldSize),
          { heightFeet: access.pointFeet.y, nearFeet: access.pointFeet }
        )
      : null;
    if (route) {
      route.forEach((cell) => prepareSurfacePoint(cell, gm.spatial));
      operation = 'walk';
      plan = {
        points: route,
        costFeet: route.at(-1)?.cost ?? 0,
        targetWorld: route.at(-1)?.world ?? actor.world,
      };
      targetPose = { kind: 'ground' };
    } else {
      if (getTokenConditions(actor).includes('prone')) unavailable('Stand up before climbing');
      plan = grip
        ? planSurfaceClimb(world, actor.mapId, actor.world, grip, surface, query)
        : planSurfaceClimbApproach(world, actor, surface, { ...query, spatial: gm.spatial, range });
      if (plan.gapFalls?.length)
        unavailable('This access needs a separate confirmed wall-gap climb');
      operation = 'climb';
      targetPose = { ...plan.points.at(-1).pose };
      delete targetPose.world;
    }
  }
  let targetFacingAngle = actor.facingAngle ?? 0,
    previous = actor.world;
  for (const next of plan.points) {
    if (Math.hypot(next.world.x - previous.x, next.world.z - previous.z) > EPS)
      targetFacingAngle = facingAngleFromDirection(
        next.world.x - previous.x,
        next.world.z - previous.z
      );
    previous = next.world;
  }
  return {
    connectionId: accessId,
    kind: 'outdoor-access',
    sourceMapId: actor.mapId,
    targetMapId,
    sourceWorld: { ...actor.world },
    targetWorld: plan.targetWorld,
    targetPose,
    costFeet: plan.costFeet,
    routeFeet:
      operation === 'enter'
        ? []
        : [
            world.toCampaignPosition(actor.mapId, actor.world),
            ...plan.points.map((point) => world.toCampaignPosition(actor.mapId, point.world)),
          ],
    targetFacingAngle,
    facingDelta: 0,
    outdoorAccess: { operation, surface, points: plan.points },
    travelMode: actor.flightActive ? 'fly' : 'ground',
  };
}

export function planOutdoorWallStepOff(world, actor, access, options = {}) {
  const side = options.stepOffSide;
  if (!['inside', 'outside'].includes(side) || !access?.stepOffFeet?.[side])
    unavailable('Choose an inner or outer wall edge to step off');
  const map = world.getMap(actor.mapId),
    unit = map.grid.tileWorldSize / 5;
  if (
    actor.flightActive ||
    actor.openingHold ||
    actor.surfaceHold ||
    getTokenConditions(actor).includes('prone') ||
    !isOutdoorWalkReached(actor, access, map.grid.tileWorldSize) ||
    Math.abs(actor.world.y / unit - access.pointFeet.y) > EPS
  )
    unavailable('Stand on this wall crown before stepping off');
  const dimensions = windowCreatureDimensions(actor.creatureSize || 'medium');
  const start = { x: actor.world.x / unit, y: actor.world.y / unit, z: actor.world.z / unit };
  const geometry = options.geometry || world.getMapGeometry(actor.mapId);
  const occupied = (options.occupants || [])
    .filter((other) => other.id !== actor.id && world.sharesLocation(actor.mapId, other.mapId))
    .map((other) => {
      const p = world.toMapPosition(
        actor.mapId,
        world.toCampaignPosition(other.mapId, other.world)
      );
      return {
        xFeet: p.x / unit,
        zFeet: p.z / unit,
        heightFeet: p.y / unit,
        creatureSize: other.creatureSize || 'medium',
      };
    });
  const navigation = navigationGeometry(
    {
      campaignWorld: world,
      campaignMapId: actor.mapId,
      spatial: { tileWorldSize: map.grid.tileWorldSize },
      terrainEngine: { geometry },
    },
    null,
    {
      immutable: true,
      occupied,
      origin: start,
    }
  );
  const target = access.pointFeet,
    exit = access.stepOffFeet[side];
  const support = navigation.findSupport(start.x, start.z, {
    belowFeet: start.y + EPS,
    clearanceFeet: dimensions.height,
  });
  if (!support || Math.abs(support.heightFeet - start.y) > EPS)
    unavailable('The wall crown no longer supports this creature');
  const allowance = options.allowanceFeet ?? 0;
  let route = [],
    approachCost = 0;
  if (Math.hypot(target.x - start.x, target.y - start.y, target.z - start.z) > EPS) {
    try {
      const plan = planPhysicalSurfaceMovement({
        geometry: navigation,
        start,
        goal: target,
        allowanceFeet: allowance,
        mapId: actor.mapId,
        bodyHeightFeet: dimensions.height,
      });
      if (plan.status !== 'complete')
        unavailable('Not enough movement remains to reach this wall edge');
      route = physicalSurfaceRoute(plan);
      approachCost = plan.costFeet;
    } catch (error) {
      if (error instanceof PhysicalRouteUnavailableError)
        unavailable('No supported route reaches this wall edge');
      throw error;
    }
  }
  if (
    !navigation.isSweptSpaceClear(
      target,
      exit,
      dimensions.width / 2,
      target.y + EPS,
      target.y + dimensions.height - EPS
    )
  )
    unavailable('A wall or creature blocks this step off');
  const stepCost = Math.hypot(exit.x - target.x, exit.z - target.z);
  const rawCost = approachCost + stepCost;
  const costFeet = options.distanceMetric === 'grid' ? Math.ceil(rawCost / 5 - EPS) * 5 : rawCost;
  if (costFeet > allowance + EPS) unavailable('Not enough movement remains to step off this wall');
  const exitWorld = { x: exit.x * unit, y: exit.y * unit, z: exit.z * unit };
  const landing = world.findSupportBelow(world.toCampaignPosition(actor.mapId, exitWorld), {
    mapId: actor.mapId,
    geometry,
  });
  if (!landing || landing.mapId !== actor.mapId)
    unavailable('This edge has no clear landing on the outdoor map');
  const ground = {
    x: landing.world.x / unit,
    y: landing.world.y / unit,
    z: landing.world.z / unit,
  };
  const fallDistanceFeet = exit.y - ground.y;
  if (
    fallDistanceFeet <= MAX_STEP_HEIGHT_FEET ||
    !navigation.isSweptSpaceClear(
      exit,
      ground,
      dimensions.width / 2,
      ground.y + EPS,
      exit.y + dimensions.height - EPS
    )
  )
    unavailable('This wall edge has no clear falling column');
  route.forEach((cell) =>
    prepareSurfacePoint(cell, {
      tileWorldSize: map.grid.tileWorldSize,
      elevationUnit: map.terrain.worldElevationUnit,
    })
  );
  route.push({
    mapId: actor.mapId,
    gridX: Math.floor(ground.x / 5),
    gridY: Math.floor(ground.z / 5),
    xFeet: ground.x,
    zFeet: ground.z,
    heightFeet: ground.y,
    surfaceId: landing.surfaceId,
    world: { ...landing.world },
    cost: costFeet,
    rawCost,
  });
  return {
    connectionId: access.id,
    sourceMapId: actor.mapId,
    targetMapId: actor.mapId,
    sourceWorld: { ...actor.world },
    targetWorld: { ...landing.world },
    targetPose: { kind: 'ground', surfaceId: landing.surfaceId },
    targetFacingAngle: facingAngleFromDirection(exit.x - target.x, exit.z - target.z),
    costFeet,
    fallDistanceFeet,
    landing,
    exitWorld,
    stepOff: true,
    route,
    outdoorAccess: { operation: 'step-off', points: route },
  };
}
