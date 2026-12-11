import {
  getSurfaceRoute,
  isFloorSurface,
  clearFloorSegment,
} from '../terrain/SurfaceNavigation.js';
import { planSurfaceClimb, wallClimbStarts, platformClimbWalls } from './CampaignSurfaceClimb.js';
import { ConnectionUnavailableError } from './CampaignConnectionGeometry.js';
import { prepareSurfacePoint } from '../entities/creatures/movement/surfaceGeometry.js';

export function planSurfaceClimbApproach(world, token, surface, { range, spatial, ...query }) {
  const allowance = query.allowanceFeet;
  if (allowance <= 0) {
    const error = new ConnectionUnavailableError('No climbing movement remains');
    error.code = 'insufficient-movement';
    throw error;
  }
  const walls = isFloorSurface(surface)
    ? platformClimbWalls(world, token.mapId, surface, query)
    : [surface];
  const starts = [];
  for (const wall of walls) {
    try {
      starts.push(...wallClimbStarts(world, token.mapId, token.world, wall, query));
    } catch (error) {
      if (!(error instanceof ConnectionUnavailableError)) throw error;
    }
    if (isFloorSurface(surface)) {
      const scale = 5 / spatial.tileWorldSize;
      for (const entry of starts)
        entry.distance =
          scale *
          (Math.max(
            Math.abs(entry.world.x - token.world.x),
            Math.abs(entry.world.z - token.world.z)
          ) +
            2 *
              Math.max(
                Math.abs(surface.point.x - entry.world.x),
                Math.abs(surface.point.z - entry.world.z)
              ) +
            2 * Math.abs(surface.point.y - entry.world.y));
    }
  }
  starts.sort((a, b) => a.distance - b.distance);
  const physical = range.distanceMetric === 'physical';
  const scale = 5 / spatial.tileWorldSize;
  for (const entry of starts) {
    const grid = spatial.worldToGrid(entry.world.x, entry.world.z);
    const entryFeet = {
      x: entry.world.x * scale,
      y: entry.world.y * scale,
      z: entry.world.z * scale,
    };
    const route = getSurfaceRoute(range, grid.gridX, grid.gridY, {
      heightFeet: entryFeet.y,
      ...(physical ? { nearFeet: entryFeet } : {}),
    });
    if (!route) continue;
    for (const point of route) prepareSurfacePoint(point, spatial);
    const last = route.at(-1)?.world || token.world;
    const alignment =
      Math.hypot(
        last.x - entry.world.x,
        physical ? last.y - entry.world.y : 0,
        last.z - entry.world.z
      ) * scale;
    if (
      physical &&
      alignment > 1e-7 &&
      !clearFloorSegment(
        range,
        { x: last.x * scale, y: last.y * scale, z: last.z * scale },
        entryFeet
      )
    )
      continue;
    const measuredApproach = (route.at(-1)?.cost ?? 0) + alignment;
    const approachCost = physical ? measuredApproach : Math.ceil(measuredApproach / 5 - 1e-6) * 5;
    if (approachCost >= allowance) continue;
    let plan;
    try {
      plan = planSurfaceClimb(
        world,
        token.mapId,
        entry.world,
        entry.grip,
        isFloorSurface(surface) ? surface : entry.destination,
        {
          ...query,
          allowanceFeet: allowance - approachCost,
        }
      );
    } catch (error) {
      if (error instanceof ConnectionUnavailableError) continue;
      throw error;
    }
    const points = route.map((cell) => ({
      ...cell,
      mapId: token.mapId,
      kind: 'approach',
      pose: { kind: 'ground', world: cell.world, surfaceId: cell.surfaceId },
    }));
    const attachment = {
      world: entry.world,
      mapId: token.mapId,
      cost: approachCost,
      kind: 'approach',
      pose: { kind: 'grip', world: entry.world, grip: entry.grip },
    };
    // An exact approach already reaches the attachment; a second walking point has no direction.
    if (physical && points.length && alignment <= 1e-7)
      points[points.length - 1] = { ...points.at(-1), ...attachment };
    else if (!physical || approachCost > 1e-7) points.push(attachment);
    for (const point of plan.points) points.push({ ...point, cost: approachCost + point.cost });
    return { ...plan, points, costFeet: approachCost + plan.costFeet };
  }
  throw new ConnectionUnavailableError(
    'No supported approach and clear wall route is reachable with this movement'
  );
}
