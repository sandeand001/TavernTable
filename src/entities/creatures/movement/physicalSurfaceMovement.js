// @ts-check

import { FEET_PER_GRID_SQUARE, MAX_STEP_HEIGHT_FEET } from '../../../config/TokenMovementConfig.js';
import {
  buildSurfaceRange,
  getSurfaceRoute,
  getSurfaceRouteToNode,
  clearFloorSegment,
  shapeSurfaceRoute,
  SURFACE_BODY_RADIUS_FEET,
  surfaceMovementCost,
  surfaceMovementMultiplier,
} from '../../../terrain/SurfaceNavigation.js';
import { createPhysicalMovementPlan } from '../physicalMovementPath.js';
import { createWalkingCurveGeometry } from './walkingCurve.js';

export class PhysicalRouteUnavailableError extends Error {}

export function planPhysicalSurfaceMovement({
  geometry,
  start,
  goal,
  allowanceFeet,
  mapId,
  bodyHeightFeet = 5,
  bodyRadiusFeet = SURFACE_BODY_RADIUS_FEET,
  prone = false,
  costMultiplier = prone ? 2 : 1,
  isOccupied = () => false,
  canTraverse = () => true,
  incomingDirection = null,
  surfaceRange = null,
}) {
  if (!Number.isFinite(allowanceFeet) || allowanceFeet < 0)
    throw new Error('Physical movement requires a finite non-negative allowance');
  if (!Number.isFinite(costMultiplier) || costMultiplier <= 0)
    throw new Error('Physical movement requires a finite positive cost multiplier');
  if (typeof mapId !== 'string' || !mapId)
    throw new Error('Physical movement requires the owning map');
  if (
    !start ||
    !goal ||
    ![start, goal].every((point) => ['x', 'y', 'z'].every((axis) => Number.isFinite(point[axis])))
  )
    throw new Error('Physical movement requires finite start and destination points');
  if (Math.hypot(goal.x - start.x, goal.y - start.y, goal.z - start.z) < 1e-8)
    throw new Error('Choose a different physical movement destination');
  const search = {
    geometry,
    start: {
      gridX: Math.floor(start.x / FEET_PER_GRID_SQUARE),
      gridY: Math.floor(start.z / FEET_PER_GRID_SQUARE),
      xFeet: start.x,
      zFeet: start.z,
      heightFeet: start.y,
    },
    distanceMetric: 'physical',
    bodyHeightFeet,
    bodyRadiusFeet,
    prone,
    costMultiplier,
    isOccupied,
    canTraverse,
  };
  if (
    surfaceRange &&
    (surfaceRange.distanceMetric !== 'physical' ||
      surfaceRange.geometry !== geometry ||
      surfaceRange.speed !== allowanceFeet ||
      surfaceRange.prone !== prone ||
      surfaceMovementMultiplier(surfaceRange) !== costMultiplier ||
      surfaceRange.bodyHeightFeet !== bodyHeightFeet ||
      (surfaceRange.bodyRadiusFeet ?? SURFACE_BODY_RADIUS_FEET) !== bodyRadiusFeet ||
      surfaceRange.isOccupied !== isOccupied ||
      surfaceRange.canTraverse !== canTraverse ||
      surfaceRange.movementTerrain !== geometry.movementTerrain ||
      Math.hypot(
        surfacePoint(surfaceRange.start).x - start.x,
        surfacePoint(surfaceRange.start).y - start.y,
        surfacePoint(surfaceRange.start).z - start.z
      ) > 1e-7)
  )
    throw new Error('Physical movement requires a fresh matching navigation context');
  const initial = surfaceRange ?? buildSurfaceRange({ ...search, speedFeet: 0 });
  const direct = directSurfacePlan(initial, goal, {
    mapId,
    allowanceFeet,
    incomingDirection,
  });
  if (direct) return direct;
  const reachable = surfaceRange ?? buildSurfaceRange({ ...search, speedFeet: allowanceFeet });
  const withinRange = createPhysicalSurfaceReachability(reachable, {
    mapId,
    incomingDirection,
  }).planTo(goal);
  if (withinRange) return withinRange;
  // A distant click chooses its route before clipping to the original allowance.
  const range = buildSurfaceRange({ ...search, goal, speedFeet: Number.MAX_SAFE_INTEGER });
  const route = getSurfaceRoute(
    range,
    Math.floor(goal.x / FEET_PER_GRID_SQUARE),
    Math.floor(goal.z / FEET_PER_GRID_SQUARE),
    { nearFeet: goal, heightFeet: goal.y }
  );
  if (!route?.length)
    throw new PhysicalRouteUnavailableError(
      'No clear supported physical route reaches that destination'
    );
  return planSurfaceRoute(range, route, { mapId, allowanceFeet, incomingDirection });
}

function surfacePoint(cell) {
  return {
    x: cell.xFeet ?? (cell.gridX + 0.5) * FEET_PER_GRID_SQUARE,
    y: cell.heightFeet,
    z: cell.zFeet ?? (cell.gridY + 0.5) * FEET_PER_GRID_SQUARE,
  };
}

function destinationCell(range, goal) {
  const radius = range.bodyRadiusFeet ?? SURFACE_BODY_RADIUS_FEET;
  const support = range.geometry.findSupport(goal.x, goal.z, {
    belowFeet: goal.y + 1e-6,
    clearanceFeet: range.bodyHeightFeet,
  });
  const gridX = Math.floor(goal.x / FEET_PER_GRID_SQUARE);
  const gridY = Math.floor(goal.z / FEET_PER_GRID_SQUARE);
  if (
    !support ||
    goal.x < radius ||
    goal.z < radius ||
    goal.x > range.geometry.widthFeet - radius ||
    goal.z > range.geometry.depthFeet - radius ||
    support.requiresTransfer ||
    Math.abs(support.heightFeet - goal.y) > 1e-5 ||
    range.isOccupied(gridX, gridY, goal.y, range.bodyHeightFeet)
  )
    return null;
  return {
    gridX,
    gridY,
    xFeet: goal.x,
    zFeet: goal.z,
    heightFeet: support.heightFeet,
    surfaceId: support.id,
    layerId: support.layerId,
    clearance: true,
  };
}

function clearSurfaceConnector(range, from, target) {
  const start = surfacePoint(from);
  const goal = surfacePoint(target);
  if (
    range.geometry.isCurvedSupport?.(from.surfaceId) ||
    range.geometry.isCurvedSupport?.(target.surfaceId)
  )
    return false;
  if (Math.abs(start.y - goal.y) < 1e-7) return clearFloorSegment(range, start, goal);
  if (
    Math.abs(start.y - goal.y) > MAX_STEP_HEIGHT_FEET + 1e-7 ||
    Math.max(Math.abs(start.x - goal.x), Math.abs(start.z - goal.z)) > FEET_PER_GRID_SQUARE ||
    !range.canTraverse(from, target)
  )
    return false;
  const height = Math.max(start.y, goal.y);
  const radius = range.bodyRadiusFeet ?? SURFACE_BODY_RADIUS_FEET;
  return range.geometry.isSpaceClear({
    min: {
      x: Math.min(start.x, goal.x) - radius,
      y: height,
      z: Math.min(start.z, goal.z) - radius,
    },
    max: {
      x: Math.max(start.x, goal.x) + radius,
      y: height + range.bodyHeightFeet,
      z: Math.max(start.z, goal.z) + radius,
    },
  });
}

function directSurfacePlan(range, goal, options) {
  const target = destinationCell(range, goal);
  if (!target || !clearSurfaceConnector(range, range.start, target)) return null;
  const start = surfacePoint(range.start);
  const span = Math.hypot(goal.x - start.x, goal.y - start.y, goal.z - start.z);
  if (span < 1e-8) return null;
  target.rawCost = surfaceMovementCost(range, start, goal, span);
  if (
    range.geometry.movementTerrain?.active &&
    target.rawCost > span * surfaceMovementMultiplier(range) + 1e-7
  )
    return null;
  target.cost = target.rawCost;
  target.distance = Math.hypot(goal.x - start.x, goal.z - start.z) / FEET_PER_GRID_SQUARE;
  return planSurfaceRoute(range, shapeSurfaceRoute(range, [target]), options);
}

function affordableConnector(range, from, target, incomingDirection, allowanceFeet, mapId) {
  const start = surfacePoint(from);
  const goal = surfacePoint(target);
  const span = Math.hypot(goal.x - start.x, goal.y - start.y, goal.z - start.z);
  const multiplier = surfaceMovementMultiplier(range);
  if (span * multiplier > allowanceFeet) return false;
  if (span < 1e-8 || Math.abs(goal.y - start.y) > 1e-7) return true;
  const steps =
    from.layerId !== 'stairs' && target.layerId !== 'stairs'
      ? Math.max(1, Math.ceil(span / FEET_PER_GRID_SQUARE - 1e-7))
      : 1;
  const first = {
    x: start.x + (goal.x - start.x) / steps,
    y: start.y,
    z: start.z + (goal.z - start.z) / steps,
  };
  const { curve } = createWalkingCurveGeometry(start, first, {
    geometry: range.geometry,
    feetPerWorld: 1,
    bodyHeightFeet: range.bodyHeightFeet,
    bodyRadiusFeet: range.bodyRadiusFeet,
    isOccupied: range.isOccupied,
    incomingDirection,
  });
  if (range.geometry.movementTerrain?.active) {
    /** @type {import('../physicalMovementPath.js').PhysicalStopState} */
    const state = { kind: 'ground', mapId, surfaceId: target.surfaceId };
    const firstSegment = {
      from: { ...start },
      to: { ...first },
      costMultiplier: multiplier,
      stopState: state,
    };
    /** @type {import('../physicalMovementPath.js').PhysicalSegmentInput[]} */
    const raw = [
      curve.kind === 'cubic'
        ? { ...firstSegment, kind: 'cubic', control1: curve.control1, control2: curve.control2 }
        : { ...firstSegment, kind: 'line' },
    ];
    if (steps > 1)
      raw.push({
        kind: 'line',
        from: { ...first },
        to: { ...goal },
        costMultiplier: multiplier,
        stopState: state,
      });
    const measured = createPhysicalMovementPlan({
      segments: raw.flatMap((segment) => range.geometry.movementTerrain.split(segment)),
      allowanceFeet: Number.MAX_SAFE_INTEGER,
      startState: state,
    });
    return measured.costFeet <= allowanceFeet + 1e-7;
  }
  if (curve.kind !== 'cubic') return true;
  const remaining = span * (1 - 1 / steps);
  const upper =
    spanLength(curve.from, curve.control1) +
    spanLength(curve.control1, curve.control2) +
    spanLength(curve.control2, curve.to) +
    remaining;
  if (upper * multiplier <= allowanceFeet) return true;
  /** @type {import('../physicalMovementPath.js').PhysicalStopState} */
  const state = { kind: 'ground', mapId, surfaceId: target.surfaceId };
  const measured = createPhysicalMovementPlan({
    segments: [
      {
        kind: 'cubic',
        from: { ...curve.from },
        control1: { ...curve.control1 },
        control2: { ...curve.control2 },
        to: { ...curve.to },
        costMultiplier: multiplier,
        stopState: state,
      },
    ],
    allowanceFeet: Number.MAX_SAFE_INTEGER,
    startState: state,
  });
  return measured.costFeet + remaining * multiplier <= allowanceFeet;
}

function planSurfaceRoute(range, route, { mapId, allowanceFeet, incomingDirection = null }) {
  const { geometry, bodyHeightFeet, bodyRadiusFeet, isOccupied } = range;
  const costMultiplier = surfaceMovementMultiplier(range);
  const start = surfacePoint(range.start);
  /** @type {import('../physicalMovementPath.js').PhysicalSegmentInput[]} */
  const segments = [];
  let from = { ...start };
  let incoming = incomingDirection;
  for (const cell of route) {
    const to = {
      x: cell.xFeet ?? (cell.gridX + 0.5) * FEET_PER_GRID_SQUARE,
      y: cell.heightFeet,
      z: cell.zFeet ?? (cell.gridY + 0.5) * FEET_PER_GRID_SQUARE,
    };
    /** @type {import('../physicalMovementPath.js').PhysicalStopState} */
    const stopState = { kind: 'ground', mapId, surfaceId: cell.surfaceId };
    if (Math.abs(to.y - from.y) > MAX_STEP_HEIGHT_FEET + 1e-7)
      throw new PhysicalRouteUnavailableError(
        'This physical walking route needs a separate climb or fall'
      );
    if (Math.abs(to.y - from.y) < 1e-7 && !geometry.isCurvedSupport?.(cell.surfaceId)) {
      const path = createWalkingCurveGeometry(from, to, {
        geometry,
        feetPerWorld: 1,
        bodyHeightFeet,
        bodyRadiusFeet,
        isOccupied,
        incomingDirection: incoming,
      });
      if (path.curve.kind === 'cubic')
        segments.push({
          kind: 'cubic',
          from: { ...from },
          control1: { ...path.curve.control1 },
          control2: { ...path.curve.control2 },
          to,
          costMultiplier,
          stopState,
        });
      else segments.push({ kind: 'line', from: { ...from }, to, costMultiplier, stopState });
      incoming = { x: path.direction.x, z: path.direction.z };
    } else {
      segments.push({
        kind: 'line',
        from: { ...from },
        to,
        costMultiplier,
        stopping: 'endpoint',
        stopState,
      });
      incoming = null;
    }
    from = to;
  }
  return createPhysicalMovementPlan({
    segments: geometry.movementTerrain?.active
      ? segments.flatMap((segment) => geometry.movementTerrain.split(segment))
      : segments,
    allowanceFeet,
    startState: { kind: 'ground', mapId, surfaceId: range.start.surfaceId },
    resolveClippedStop(point) {
      // The last stride can cross a seam after the creature runs out of movement.
      const stop = destinationCell(range, point);
      if (!stop)
        throw new PhysicalRouteUnavailableError('The walk has no supported stop at this distance');
      return { kind: 'ground', mapId, surfaceId: stop.surfaceId };
    },
  });
}

export function createPhysicalSurfaceReachability(range, { mapId, incomingDirection = null }) {
  if (range?.distanceMetric !== 'physical' || typeof mapId !== 'string' || !mapId)
    throw new Error('Physical reachability requires a physical navigation context and owning map');
  const origin = surfacePoint(range.start);
  const prefixes = new Map();
  const seeds = [...range.tiles].map(([key, cell]) => ({ key, cell, point: surfacePoint(cell) }));
  const options = { mapId, allowanceFeet: range.speed, incomingDirection };
  const prefixFor = ({ key }) => {
    if (prefixes.has(key)) return prefixes.get(key);
    const route = getSurfaceRouteToNode(range, key);
    if (!route?.length) {
      prefixes.set(key, null);
      return null;
    }
    let previousHeight = origin.y;
    for (const cell of route) {
      if (Math.abs(cell.heightFeet - previousHeight) > MAX_STEP_HEIGHT_FEET + 1e-7) {
        prefixes.set(key, null);
        return null;
      }
      previousHeight = cell.heightFeet;
    }
    const plan = planSurfaceRoute(range, route, options);
    const last = plan.segments.at(-1);
    const from = last?.kind === 'cubic' ? last.control2 : last?.from;
    const prefix =
      plan.status === 'complete'
        ? {
            plan,
            direction: { x: last.to.x - from.x, z: last.to.z - from.z },
          }
        : null;
    prefixes.set(key, prefix);
    return prefix;
  };
  const candidateSeeds = (goal) =>
    seeds
      .filter(({ key, point }) => {
        if (key === range.startKey) return false;
        const bound =
          (Math.hypot(point.x - origin.x, point.y - origin.y, point.z - origin.z) +
            Math.hypot(goal.x - point.x, goal.y - point.y, goal.z - point.z)) *
          surfaceMovementMultiplier(range);
        return bound <= range.speed + 1e-7;
      })
      .sort(
        (a, b) =>
          a.cell.rawCost +
          Math.hypot(goal.x - a.point.x, goal.y - a.point.y, goal.z - a.point.z) -
          (b.cell.rawCost + Math.hypot(goal.x - b.point.x, goal.y - b.point.y, goal.z - b.point.z))
      );
  const analyze = (goal) => {
    if (!goal || !['x', 'y', 'z'].every((axis) => Number.isFinite(goal[axis])))
      throw new Error('Physical reachability requires a finite supported destination');
    const target = destinationCell(range, goal);
    if (!target) return null;
    if (Math.hypot(goal.x - origin.x, goal.y - origin.y, goal.z - origin.z) < 1e-8)
      return { cost: 0, plan: null };
    const direct = directSurfacePlan(range, goal, options);
    if (direct) return { cost: direct.requestedCostFeet, plan: direct };
    let best = null;
    const candidates = candidateSeeds(goal);
    for (const seed of candidates) {
      const prefix = prefixFor(seed);
      if (!prefix) continue;
      const span = Math.hypot(goal.x - seed.point.x, goal.y - seed.point.y, goal.z - seed.point.z);
      const lowerBound = prefix.plan.costFeet + span * surfaceMovementMultiplier(range);
      if (
        lowerBound > range.speed + 1e-7 ||
        (best && lowerBound >= best.cost - 1e-7) ||
        !clearSurfaceConnector(range, seed.cell, target)
      )
        continue;
      if (span < 1e-8) {
        best = { cost: prefix.plan.costFeet, plan: prefix.plan };
        continue;
      }
      const suffixRange = { ...range, start: seed.cell };
      const suffixTarget = {
        ...target,
        rawCost: surfaceMovementCost(range, seed.point, goal, span),
        distance: Math.hypot(goal.x - seed.point.x, goal.z - seed.point.z) / FEET_PER_GRID_SQUARE,
      };
      const suffix = planSurfaceRoute(suffixRange, shapeSurfaceRoute(suffixRange, [suffixTarget]), {
        mapId,
        allowanceFeet: Math.max(0, range.speed - prefix.plan.costFeet),
        incomingDirection: prefix.direction,
      });
      const cost = prefix.plan.costFeet + suffix.requestedCostFeet;
      if (suffix.status !== 'complete' || (best && cost >= best.cost - 1e-7)) continue;
      best = { cost, prefix: prefix.plan, suffix };
    }
    return best;
  };
  return {
    contains(goal) {
      if (!goal || !['x', 'y', 'z'].every((axis) => Number.isFinite(goal[axis])))
        throw new Error('Physical reachability requires a finite supported destination');
      if (
        Math.hypot(goal.x - origin.x, goal.y - origin.y, goal.z - origin.z) *
          surfaceMovementMultiplier(range) >
        range.speed
      )
        return false;
      const target = destinationCell(range, goal);
      if (!target) return false;
      if (clearSurfaceConnector(range, range.start, target)) {
        const affordable = affordableConnector(
          range,
          range.start,
          target,
          incomingDirection,
          range.speed,
          mapId
        );
        if (affordable || !range.geometry.movementTerrain?.active) return affordable;
      }
      for (const seed of candidateSeeds(goal)) {
        const prefix = prefixFor(seed);
        if (
          !prefix ||
          prefix.plan.costFeet +
            Math.hypot(goal.x - seed.point.x, goal.y - seed.point.y, goal.z - seed.point.z) *
              surfaceMovementMultiplier(range) >
            range.speed ||
          !clearSurfaceConnector(range, seed.cell, target)
        )
          continue;
        if (
          affordableConnector(
            range,
            seed.cell,
            target,
            prefix.direction,
            range.speed - prefix.plan.costFeet,
            mapId
          )
        )
          return true;
      }
      return false;
    },
    costTo(goal) {
      return analyze(goal)?.cost ?? Infinity;
    },
    planTo(goal) {
      const result = analyze(goal);
      if (!result) return null;
      if (result.plan) return result.plan;
      if (!result.prefix) return null;
      return createPhysicalMovementPlan({
        segments: [...result.prefix.segments, ...result.suffix.segments],
        allowanceFeet: range.speed,
        startState: result.prefix.startState,
      });
    },
  };
}

function spanLength(from, to) {
  return Math.hypot(to.x - from.x, to.y - from.y, to.z - from.z);
}

export function physicalSurfaceRoute(plan) {
  let cost = 0;
  let distance = 0;
  return plan.segments.map((segment) => {
    cost += segment.lengthFeet * segment.costMultiplier;
    distance += segment.lengthFeet;
    return {
      gridX: Math.floor(segment.to.x / FEET_PER_GRID_SQUARE),
      gridY: Math.floor(segment.to.z / FEET_PER_GRID_SQUARE),
      heightFeet: segment.to.y,
      xFeet: segment.to.x,
      zFeet: segment.to.z,
      surfaceId: segment.stopState.surfaceId ?? 'terrain',
      layerId: 'ground',
      cost,
      rawCost: cost,
      distance: distance / FEET_PER_GRID_SQUARE,
      physicalSegment: segment,
    };
  });
}

export function physicalTrajectory(segment, feetPerWorld) {
  if (!Number.isFinite(feetPerWorld) || feetPerWorld <= 0)
    throw new Error('Physical trajectory requires valid map units');
  const world = (point) => ({
    x: point.x / feetPerWorld,
    y: point.y / feetPerWorld,
    z: point.z / feetPerWorld,
  });
  return segment.kind === 'cubic'
    ? { kind: 'cubic', control1: world(segment.control1), control2: world(segment.control2) }
    : { kind: 'line' };
}
