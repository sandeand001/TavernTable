// @ts-check

import {
  buildSurfaceRange,
  clearFloorSegment,
  getSurfaceRoute,
  SURFACE_BODY_RADIUS_FEET,
} from '../../../terrain/SurfaceNavigation.js';
import { createPhysicalMovementPlan } from '../physicalMovementPath.js';
import { PhysicalRouteUnavailableError } from './physicalSurfaceMovement.js';

/** @typedef {ReturnType<typeof import('./surfaceGeometry.js').navigationGeometry>} FlightGeometry */
/** @typedef {import('../physicalMovementPath.js').PhysicalPoint} PhysicalPoint */

/** @param {FlightGeometry} geometry */
function flightPlaneGeometry(geometry, heightFeet) {
  if (!Number.isFinite(heightFeet)) throw new Error('Flight requires a finite elevation');
  return {
    get widthFeet() {
      return geometry.widthFeet;
    },
    get depthFeet() {
      return geometry.depthFeet;
    },
    hasCurves: false,
    get movementTerrain() {
      return geometry.movementTerrain;
    },
    isCurvedSupport: () => false,
    outlineHeightFeet(x, z) {
      return geometry.projectFlightHeight(x, z, heightFeet);
    },
    getPartition: (bounds) => geometry.getPartition(bounds),
    mayOccupy: (point, height) => geometry.mayOccupy(point, height),
    getNavigationPoints: () =>
      (geometry.getNavigationPoints?.(heightFeet) ?? []).map((point) => ({
        ...point,
        y: heightFeet,
      })),
    findSupport(x, z, { belowFeet = Infinity } = {}) {
      if (
        x < 0 ||
        z < 0 ||
        x >= geometry.widthFeet ||
        z >= geometry.depthFeet ||
        belowFeet < heightFeet - 1e-6
      )
        return null;
      const supported = geometry.hasFlightSupport(x, z, heightFeet);
      if (!supported && !geometry.allowPrivateFlightSupport) return null;
      return { id: 'flight', heightFeet, layerId: 'ground' };
    },
    isSpaceClear: (bounds) => geometry.isSpaceClear(bounds),
    isGroundSpaceClear: (bounds) => geometry.isSpaceClear(bounds),
    isSweptSpaceClear: (start, end, radius, bottom, top) =>
      geometry.isSweptSpaceClear(start, end, radius, bottom, top),
  };
}

/** @param {FlightGeometry} geometry */
export function createPhysicalFlightRange(
  geometry,
  start,
  allowanceFeet,
  {
    goal = null,
    bodyHeightFeet = 5,
    bodyRadiusFeet = SURFACE_BODY_RADIUS_FEET,
    costMultiplier = 1,
  } = {}
) {
  return {
    ...buildSurfaceRange({
      geometry: flightPlaneGeometry(geometry, start.y),
      start: {
        gridX: Math.floor(start.x / 5),
        gridY: Math.floor(start.z / 5),
        xFeet: start.x,
        zFeet: start.z,
        heightFeet: start.y,
      },
      speedFeet: allowanceFeet,
      bodyHeightFeet,
      bodyRadiusFeet,
      costMultiplier,
      distanceMetric: 'physical',
      goal,
    }),
    travelMode: 'fly',
  };
}

/** @param {FlightGeometry} geometry */
function clearFlightSegment(geometry, start, end, height, radius) {
  const floor = Math.min(start.y, end.y);
  if (!geometry.isSweptSpaceClear(start, end, radius, floor, Math.max(start.y, end.y) + height))
    return false;
  return clearFloorSegment(
    {
      geometry: flightPlaneGeometry(geometry, floor),
      bodyHeightFeet: height,
      bodyRadiusFeet: radius,
    },
    { ...start, y: floor },
    { ...end, y: floor }
  );
}

/**
 * @param {{ geometry: FlightGeometry, start: PhysicalPoint, goal: PhysicalPoint, allowanceFeet: number, mapId: string, bodyHeightFeet?: number, bodyRadiusFeet?: number, costMultiplier?: number }} options
 */
export function planPhysicalFlightMovement({
  geometry,
  start,
  goal,
  allowanceFeet,
  mapId,
  bodyHeightFeet = 5,
  bodyRadiusFeet = SURFACE_BODY_RADIUS_FEET,
  costMultiplier = 1,
}) {
  if (
    typeof mapId !== 'string' ||
    !mapId ||
    ![start, goal].every((point) =>
      ['x', 'y', 'z'].every((axis) => Number.isFinite(point?.[axis]))
    ) ||
    !Number.isFinite(allowanceFeet) ||
    allowanceFeet < 0 ||
    !Number.isFinite(bodyHeightFeet) ||
    bodyHeightFeet <= 0 ||
    !Number.isFinite(bodyRadiusFeet) ||
    bodyRadiusFeet <= 0 ||
    !Number.isFinite(costMultiplier) ||
    costMultiplier < 1
  )
    throw new Error('Physical flight requires finite points, allowance and an owning map');
  /** @type {import('../physicalMovementPath.js').PhysicalSegmentInput[]} */
  const segments = [];
  let from = { ...start };
  const append = (to) => {
    if (Math.hypot(to.x - from.x, to.y - from.y, to.z - from.z) < 1e-8) return;
    segments.push({
      kind: 'line',
      from,
      to: { ...to },
      costMultiplier,
      stopState: { kind: 'flight', mapId },
    });
    from = { ...to };
  };
  if (
    clearFlightSegment(geometry, start, goal, bodyHeightFeet, bodyRadiusFeet) &&
    (!geometry.movementTerrain?.active ||
      geometry.movementTerrain.lineCost(start, goal, undefined, costMultiplier) <=
        Math.hypot(goal.x - start.x, goal.y - start.y, goal.z - start.z) * costMultiplier + 1e-7)
  )
    append(goal);
  else {
    const height = Math.max(start.y, goal.y);
    if (height > start.y + 1e-8) {
      const raised = { ...start, y: height };
      if (!clearFlightSegment(geometry, from, raised, bodyHeightFeet, bodyRadiusFeet))
        throw new PhysicalRouteUnavailableError('There is no clear ascent for this flight');
      append(raised);
    }
    const horizontalGoal = { ...goal, y: height };
    if (Math.hypot(horizontalGoal.x - from.x, horizontalGoal.z - from.z) > 1e-8) {
      const range = createPhysicalFlightRange(geometry, from, Number.MAX_SAFE_INTEGER, {
        goal: horizontalGoal,
        bodyHeightFeet,
        bodyRadiusFeet,
        costMultiplier,
      });
      const route = getSurfaceRoute(range, Math.floor(goal.x / 5), Math.floor(goal.z / 5), {
        nearFeet: horizontalGoal,
        heightFeet: height,
      });
      if (!route?.length)
        throw new PhysicalRouteUnavailableError(
          'No clear physical flight route reaches that point'
        );
      for (const cell of route)
        append({
          x: cell.xFeet ?? (cell.gridX + 0.5) * 5,
          y: height,
          z: cell.zFeet ?? (cell.gridY + 0.5) * 5,
        });
    }
    if (goal.y < height - 1e-8) {
      if (!clearFlightSegment(geometry, from, goal, bodyHeightFeet, bodyRadiusFeet))
        throw new PhysicalRouteUnavailableError('There is no clear descent to that flight point');
      append(goal);
    }
  }
  if (!segments.length)
    throw new PhysicalRouteUnavailableError('Choose a different flight destination');
  return createPhysicalMovementPlan({
    segments: geometry.movementTerrain?.active
      ? segments.flatMap((segment) => geometry.movementTerrain.split(segment))
      : segments,
    allowanceFeet,
    startState: { kind: 'flight', mapId },
  });
}

export function physicalFlightRoute(plan, feetPerWorld) {
  if (!Number.isFinite(feetPerWorld) || feetPerWorld <= 0)
    throw new Error('Flight playback requires a valid map scale');
  const points = [];
  let cost = 0;
  for (const segment of plan.segments) {
    if (segment.kind !== 'line') throw new Error('Approved flight requires measured line segments');
    const count = Math.max(1, Math.ceil(segment.lengthFeet / 5));
    for (let index = 1; index <= count; index++) {
      const fraction = index / count;
      const point = Object.fromEntries(
        ['x', 'y', 'z'].map((axis) => [
          axis,
          segment.from[axis] + (segment.to[axis] - segment.from[axis]) * fraction,
        ])
      );
      points.push({
        gridX: Math.floor(point.x / 5),
        gridY: Math.floor(point.z / 5),
        world: { x: point.x / feetPerWorld, y: point.y / feetPerWorld, z: point.z / feetPerWorld },
        cost: cost + segment.lengthFeet * segment.costMultiplier * fraction,
      });
    }
    cost += segment.lengthFeet * segment.costMultiplier;
  }
  return points;
}
