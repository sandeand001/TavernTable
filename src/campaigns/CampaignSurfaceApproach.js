import {
  getSurfaceRoute,
  isFloorSurface,
  clearFloorSegment,
  surfaceMovementCost,
} from '../terrain/SurfaceNavigation.js';
import {
  planSurfaceClimb,
  wallClimbStarts,
  platformClimbWalls,
  gripAt,
  groundMantleStart,
  planGroundMantle,
} from './CampaignSurfaceClimb.js';
import {
  ConnectionUnavailableError,
  windowCreatureDimensions,
} from './CampaignConnectionGeometry.js';
import { prepareSurfacePoint } from '../entities/creatures/movement/surfaceGeometry.js';
import {
  planPhysicalSurfaceMovement,
  physicalSurfaceRoute,
  PhysicalRouteUnavailableError,
} from '../entities/creatures/movement/physicalSurfaceMovement.js';
import { MAX_STEP_HEIGHT_FEET } from '../config/TokenMovementConfig.js';
import { climbingMovementLineCost } from '../entities/creatures/TokenMovement.js';

export function planSurfaceClimbApproach(world, token, surface, { range, spatial, ...query }) {
  const allowance = query.allowanceFeet;
  if (allowance <= 0) {
    const error = new ConnectionUnavailableError('No climbing movement remains');
    error.code = 'insufficient-movement';
    throw error;
  }
  if (
    range.distanceMetric === 'physical' &&
    isFloorSurface(surface) &&
    ((token.world.y - surface.point.y) * 5) / spatial.tileWorldSize > MAX_STEP_HEIGHT_FEET
  )
    return planSurfaceDescentApproach(world, token, surface, { range, spatial, ...query });
  if (
    range.distanceMetric === 'physical' &&
    ((surface.kind === 'wall' && surface.gripOffsetFeet === undefined) ||
      (isFloorSurface(surface) &&
        ((surface.point.y - token.world.y) * 5) / spatial.tileWorldSize > MAX_STEP_HEIGHT_FEET))
  ) {
    const short = shortSurfaceApproach(world, token, surface, { range, spatial, ...query });
    if (short) return short;
  }
  const walls = isFloorSurface(surface)
    ? platformClimbWalls(world, token.mapId, surface, {
        ...query,
        includeRecessedFaces: range.distanceMetric === 'physical',
      })
    : [surface];
  const starts = [];
  const rise = ((surface.point.y - token.world.y) * 5) / spatial.tileWorldSize;
  const lowMantle =
    isFloorSurface(surface) &&
    rise > 0 &&
    rise <= windowCreatureDimensions(query.creatureSize).height;
  for (const wall of walls) {
    if (isFloorSurface(surface)) {
      const mantle = groundMantleStart(world, token.mapId, token.world, wall, surface, query);
      if (mantle) starts.push(mantle);
    }
    try {
      if (!lowMantle) starts.push(...wallClimbStarts(world, token.mapId, token.world, wall, query));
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
    // A climb approach cannot turn a separate roof drop into a walking leg.
    if (
      physical &&
      route.some(
        (point, index) =>
          Math.abs(
            point.heightFeet - (index ? route[index - 1].heightFeet : token.world.y * scale)
          ) >
          MAX_STEP_HEIGHT_FEET + 1e-7
      )
    )
      continue;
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
    const alignmentCost = physical
      ? surfaceMovementCost(
          range,
          {
            x: last.x * scale,
            y: last.y * scale,
            z: last.z * scale,
          },
          entryFeet,
          alignment
        )
      : alignment;
    const measuredApproach = (route.at(-1)?.cost ?? 0) + alignmentCost;
    const approachCost = physical ? measuredApproach : Math.ceil(measuredApproach / 5 - 1e-6) * 5;
    if (approachCost >= allowance) continue;
    let plan;
    try {
      plan = (entry.mantle ? planGroundMantle : planSurfaceClimb)(
        world,
        token.mapId,
        entry.world,
        entry.grip,
        isFloorSurface(surface) ? surface : entry.destination,
        {
          ...query,
          allowanceFeet: allowance - approachCost,
          climbAllowanceFeet: Math.max(0, (query.climbAllowanceFeet ?? 0) - approachCost),
          groundAllowanceFeet: Math.max(0, (query.groundAllowanceFeet ?? allowance) - approachCost),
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
      pose: entry.mantle
        ? { kind: 'ground', world: entry.world }
        : { kind: 'grip', world: entry.world, grip: entry.grip },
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

function physicalApproach(token, target, range, spatial, allowanceFeet) {
  const scale = 5 / spatial.tileWorldSize;
  if (Math.hypot(...['x', 'y', 'z'].map((axis) => target[axis] - token.world[axis])) < 1e-8)
    return { points: [], costFeet: 0, complete: true };
  const plan = planPhysicalSurfaceMovement({
    geometry: range.geometry,
    start: Object.fromEntries(['x', 'y', 'z'].map((axis) => [axis, token.world[axis] * scale])),
    goal: Object.fromEntries(['x', 'y', 'z'].map((axis) => [axis, target[axis] * scale])),
    allowanceFeet: Math.min(allowanceFeet, range.speed),
    mapId: token.mapId,
    bodyHeightFeet: range.bodyHeightFeet,
    bodyRadiusFeet: range.bodyRadiusFeet,
    prone: range.prone,
    isOccupied: range.isOccupied,
    canTraverse: range.canTraverse,
    incomingDirection: { x: Math.cos(token.facingAngle), z: -Math.sin(token.facingAngle) },
  });
  const points = physicalSurfaceRoute(plan);
  for (const point of points) {
    prepareSurfacePoint(point, spatial);
    point.kind = 'approach';
    point.mapId = token.mapId;
    point.pose = { kind: 'ground', world: { ...point.world }, surfaceId: point.surfaceId };
  }
  return { points, costFeet: plan.costFeet, complete: plan.status === 'complete' };
}

function planSurfaceDescentApproach(world, token, surface, { range, spatial, ...query }) {
  const scale = 5 / spatial.tileWorldSize;
  const dimensions = windowCreatureDimensions(query.creatureSize);
  if (!query.fallFromEdge) {
    const short = shortSurfaceApproach(world, token, surface, { range, spatial, ...query });
    if (short) return short;
  }
  const high = { kind: 'floor', point: token.world, normal: { x: 0, y: 1, z: 0 } };
  const walls = platformClimbWalls(world, token.mapId, high, {
    ...query,
    includeRecessedFaces: !query.fallFromEdge,
  }).filter(
    (wall) => wall.mapId === token.mapId && Math.abs(wall.point.y - token.world.y) * scale < 1e-5
  );
  if (query.fallFromEdge)
    return planSurfaceFallApproach(world, token, surface, walls, { range, spatial, ...query });
  for (const wall of walls) {
    let starts;
    try {
      starts = wallClimbStarts(world, token.mapId, surface.point, wall, {
        ...query,
        allowanceFeet: Infinity,
      });
    } catch (error) {
      if (!(error instanceof ConnectionUnavailableError)) throw error;
      continue;
    }
    for (const entry of starts) {
      try {
        // Descend beside the validated ground entry; lateral travel belongs on the floor.
        const landing = {
          kind: 'floor',
          point: world.toMapPosition(
            query.mapId || token.mapId,
            world.toCampaignPosition(token.mapId, entry.world)
          ),
          normal: { x: 0, y: 1, z: 0 },
        };
        const offset = entry.grip.offsetFeet / scale;
        const topWall = {
          ...wall,
          point: {
            x: entry.world.x - wall.normal.x * offset,
            y: token.world.y,
            z: entry.world.z - wall.normal.z * offset,
          },
        };
        const rising = planSurfaceClimb(world, token.mapId, entry.world, entry.grip, topWall, {
          ...query,
          allowanceFeet: Infinity,
          climbAllowanceFeet: 0,
        });
        const upper = rising.points.at(-1);
        // Keep the recovery root at the outside edge so its planted toe stays on the coping.
        const crest = {
          x: upper.world.x - (wall.normal.x * (entry.grip.offsetFeet + 1e-4)) / scale,
          y: token.world.y,
          z: upper.world.z - (wall.normal.z * (entry.grip.offsetFeet + 1e-4)) / scale,
        };
        const crestSupport = world.findLocalSupport(
          token.mapId,
          { ...crest, y: token.world.y + MAX_STEP_HEIGHT_FEET / scale },
          { ...query, clearanceFeet: dimensions.height }
        );
        if (
          !crestSupport ||
          Math.abs(crestSupport.heightWorld - token.world.y) * scale > MAX_STEP_HEIGHT_FEET + 1e-7
        )
          continue;
        crest.y = crestSupport.heightWorld;
        const mounting = planSurfaceClimb(
          world,
          token.mapId,
          upper.world,
          upper.pose.grip,
          {
            kind: 'floor',
            point: crest,
            normal: { x: 0, y: 1, z: 0 },
          },
          { ...query, allowanceFeet: Infinity, climbAllowanceFeet: 0 }
        );
        const downward = planSurfaceClimb(
          world,
          token.mapId,
          upper.world,
          upper.pose.grip,
          landing,
          { ...query, allowanceFeet: Infinity, climbAllowanceFeet: 0 }
        );
        if (downward.gapFalls.length) {
          continue;
        }
        const approach = physicalApproach(
          token,
          mounting.targetWorld,
          range,
          spatial,
          query.groundAllowanceFeet ?? query.allowanceFeet
        );
        const points = [...approach.points];
        let spent = approach.costFeet;
        const result = () => ({
          points,
          costFeet: spent,
          grip: upper.pose.grip,
          gapFalls: [],
          targetWorld: points.at(-1).world,
        });
        const mount = [{ ...upper, cost: 0 }, ...mounting.points];
        const costs = [];
        let mountingSpent = spent;
        for (let index = mount.length - 1; index > 0; index--) {
          const from = mount[index],
            to = mount[index - 1];
          const cost =
            from.kind === 'climb' || from.kind === 'mantle'
              ? climbingMovementLineCost(
                  Object.fromEntries(
                    ['x', 'y', 'z'].map((axis) => [axis, from.world[axis] * scale])
                  ),
                  Object.fromEntries(['x', 'y', 'z'].map((axis) => [axis, to.world[axis] * scale])),
                  query.climbAllowanceFeet ?? 0,
                  mountingSpent,
                  {
                    movementTerrain: query.climbMovementTerrain,
                    extraCost: query.climbExtraCost ?? 0,
                  }
                )
              : from.cost - to.cost;
          costs.push(cost);
          mountingSpent += cost;
        }
        if (!approach.complete || mountingSpent > query.allowanceFeet + 1e-7) {
          if (points.length) return result();
          continue;
        }
        for (let index = mount.length - 1; index > 0; index--) {
          const from = mount[index],
            to = mount[index - 1];
          spent += costs[mount.length - 1 - index];
          points.push({
            ...to,
            cost: spent,
            kind: from.kind === 'ground' ? 'recover' : from.kind,
            reverse: ['ground', 'mantle'].includes(from.kind),
            transient: from.kind === 'ground',
            ...(from.gripHeight !== undefined ? { gripHeight: from.gripHeight } : {}),
            ...(from.kind === 'ground' ? { landingWorld: { ...from.world } } : {}),
          });
        }
        const remaining = Math.max(0, query.allowanceFeet - spent);
        if (remaining > 1e-7) {
          const descent = planSurfaceClimb(
            world,
            token.mapId,
            upper.world,
            upper.pose.grip,
            landing,
            {
              ...query,
              allowanceFeet: remaining,
              climbAllowanceFeet: Math.max(0, (query.climbAllowanceFeet ?? 0) - spent),
              groundAllowanceFeet: Math.max(
                0,
                (query.groundAllowanceFeet ?? query.allowanceFeet) - spent
              ),
            }
          );
          for (const point of descent.points) points.push({ ...point, cost: spent + point.cost });
          spent += descent.costFeet;
        }
        return result();
      } catch (error) {
        if (
          !(error instanceof ConnectionUnavailableError) &&
          !(error instanceof PhysicalRouteUnavailableError)
        )
          throw error;
      }
    }
  }
  throw new ConnectionUnavailableError(
    'No supported wall route allows a controlled descent to that floor'
  );
}

function clickedMantleFace(world, token, surface, query, scale, height) {
  const viewedId = query.mapId ?? token.mapId;
  if (viewedId !== token.mapId || (surface.mapId && surface.mapId !== token.mapId)) return null;
  const point = surface.point;
  const length = Math.hypot(surface.normal.x, surface.normal.z);
  if (!Number.isFinite(length) || length < 1e-5 || Math.abs(surface.normal.y) >= 0.45) return null;
  const normal = { x: surface.normal.x / length, y: 0, z: surface.normal.z / length };
  const geometry = query.geometry ?? world.getMapGeometry(token.mapId);
  const x = point.x * scale - normal.x * 1e-4;
  const z = point.z * scale - normal.z * 1e-4;
  if (x < 0 || z < 0 || x >= geometry.widthFeet || z >= geometry.depthFeet) return null;
  const y = point.y * scale;
  const span = geometry
    .getSolidSpansAt(x, z)
    .find((solid) => solid.id !== 'terrain' && solid.bottom < y && solid.top >= y - 1e-5);
  if (!span) return null;
  const rise = span.top - token.world.y * scale;
  if (rise <= MAX_STEP_HEIGHT_FEET || rise > height + 1e-5) return null;
  return { ...surface, mapId: token.mapId, point: { ...point, y: span.top / scale }, normal };
}

function shortSurfaceApproach(world, token, surface, { range, spatial, ...query }) {
  const scale = 5 / spatial.tileWorldSize;
  const dimensions = windowCreatureDimensions(query.creatureSize);
  const wall = isFloorSurface(surface)
    ? null
    : clickedMantleFace(world, token, surface, query, scale, dimensions.height);
  if (!wall && !isFloorSurface(surface)) return null;
  const target = wall?.point ?? surface.point;
  const ascending = target.y > token.world.y;
  const high = ascending ? target : token.world;
  const riseToGoal = Math.abs(target.y - token.world.y) * scale;
  if (riseToGoal > dimensions.height + 1e-5) return null;
  const walls = wall
    ? [wall]
    : platformClimbWalls(
        world,
        token.mapId,
        { kind: 'floor', point: high, normal: { x: 0, y: 1, z: 0 } },
        query
      ).filter(
        ({ mapId, point }) => mapId === token.mapId && Math.abs(point.y - high.y) * scale < 1e-5
      );
  const feet = (point) => ({ x: point.x * scale, y: point.y * scale, z: point.z * scale });
  for (const wall of walls) {
    const offset = (dimensions.width / 2) * (Math.abs(wall.normal.x) + Math.abs(wall.normal.z));
    const crest = {
      x: wall.point.x - (wall.normal.x * (offset + 1e-4)) / scale,
      y: high.y,
      z: wall.point.z - (wall.normal.z * (offset + 1e-4)) / scale,
    };
    const lip = {
      x: wall.point.x + (wall.normal.x * (offset + 1e-4)) / scale,
      y: high.y,
      z: wall.point.z + (wall.normal.z * (offset + 1e-4)) / scale,
    };
    const upper = world.findSupportBelow(
      world.toCampaignPosition(token.mapId, { ...crest, y: crest.y + 1e-5 / scale }),
      query
    );
    const lower = world.findSupportBelow(
      world.toCampaignPosition(token.mapId, {
        ...lip,
        y: lip.y - 1e-5,
      }),
      query
    );
    if (!upper || !lower || upper.mapId !== token.mapId || lower.mapId !== token.mapId) continue;
    const low = world.toMapPosition(token.mapId, lower.positionFeet);
    const height = world.toMapPosition(token.mapId, upper.positionFeet).y;
    const rise = (height - low.y) * scale;
    if (
      rise <= MAX_STEP_HEIGHT_FEET ||
      rise > dimensions.height + 1e-5 ||
      Math.abs(height - high.y) * scale > 1e-5
    )
      continue;
    crest.y = lip.y = height;
    if (
      !range.geometry.isSpaceClear({
        min: {
          x: lip.x * scale - dimensions.width / 2,
          y: low.y * scale + 1e-6,
          z: lip.z * scale - dimensions.width / 2,
        },
        max: {
          x: lip.x * scale + dimensions.width / 2,
          y: height * scale + dimensions.height - 1e-6,
          z: lip.z * scale + dimensions.width / 2,
        },
      }) ||
      !range.geometry.isSweptSpaceClear(
        feet(lip),
        feet(crest),
        dimensions.width / 2,
        height * scale + 1e-6,
        height * scale + dimensions.height - 1e-6
      )
    )
      continue;
    try {
      const approach = physicalApproach(
        token,
        ascending ? low : crest,
        range,
        spatial,
        query.groundAllowanceFeet ?? query.allowanceFeet
      );
      const contact = world.toCampaignPosition(token.mapId, { ...wall.point, y: height });
      const outward = world.toCampaignPosition(token.mapId, {
        ...wall.point,
        x: wall.point.x + wall.normal.x / scale,
        y: height,
        z: wall.point.z + wall.normal.z / scale,
      });
      const normal = { x: outward.x - contact.x, y: 0, z: outward.z - contact.z };
      const grip = gripAt(
        world,
        token.mapId,
        {
          x: contact.x + normal.x * offset,
          y: contact.y - dimensions.height,
          z: contact.z + normal.z * offset,
        },
        {
          owner: world.getMapSnapshot(token.mapId),
          normal,
          offsetFeet: offset,
          creatureSize: query.creatureSize,
        }
      );
      const points = [...approach.points];
      let spent = approach.costFeet;
      const result = () => ({
        points,
        costFeet: spent,
        grip,
        gapFalls: [],
        targetWorld: points.at(-1).world,
      });
      const across = surfaceMovementCost(range, feet(lip), feet(crest));
      const riseCost = climbingMovementLineCost(
        feet(ascending ? low : lip),
        feet(ascending ? lip : low),
        query.climbAllowanceFeet ?? 0,
        spent + (ascending ? 0 : across),
        {
          movementTerrain: query.climbMovementTerrain,
          extraCost: query.climbExtraCost ?? 0,
          distanceFeet: rise,
        }
      );
      // Short mounts cannot stop in a hanging pose; reserve both authored legs between floor stops.
      if (!approach.complete || spent + riseCost + across > query.allowanceFeet + 1e-7) {
        if (points.length) return result();
        continue;
      }
      const held = { kind: 'grip', world: { ...lip }, grip };
      if (ascending) {
        spent += riseCost;
        points.push({
          kind: 'mantle',
          animationKey: 'climbShort',
          mountRiseFeet: rise,
          world: lip,
          mapId: token.mapId,
          pose: held,
          transient: true,
          gripHeight: height,
          cost: spent,
        });
        spent += across;
        points.push({
          kind: 'ground',
          world: crest,
          mapId: token.mapId,
          cost: spent,
          pose: { kind: 'ground', world: { ...crest }, surfaceId: upper.surfaceId },
        });
      } else {
        spent += across;
        points.push({
          kind: 'recover',
          reverse: true,
          world: lip,
          mapId: token.mapId,
          pose: held,
          transient: true,
          landingWorld: crest,
          cost: spent,
        });
        spent += riseCost;
        points.push({
          kind: 'mantle',
          reverse: true,
          animationKey: 'climbShort',
          mountRiseFeet: rise,
          world: low,
          mapId: token.mapId,
          gripHeight: height,
          cost: spent,
          pose: { kind: 'ground', world: { ...low }, surfaceId: lower.surfaceId },
        });
      }
      return result();
    } catch (error) {
      if (
        !(error instanceof PhysicalRouteUnavailableError) &&
        !(error instanceof ConnectionUnavailableError)
      )
        throw error;
    }
  }
  return null;
}

function planSurfaceFallApproach(world, token, surface, walls, { range, spatial, ...query }) {
  const scale = 5 / spatial.tileWorldSize;
  const dimensions = windowCreatureDimensions(query.creatureSize);
  const radius = dimensions.width / 2;
  const feet = (point) => ({ x: point.x * scale, y: point.y * scale, z: point.z * scale });
  const candidates = walls
    .map((wall) => {
      const offset = radius * (Math.abs(wall.normal.x) + Math.abs(wall.normal.z));
      const crest = {
        x: wall.point.x - (wall.normal.x * (offset + 1e-4)) / scale,
        y: token.world.y,
        z: wall.point.z - (wall.normal.z * (offset + 1e-4)) / scale,
      };
      const air = {
        x: wall.point.x + (wall.normal.x * (offset + 1e-4)) / scale,
        y: token.world.y,
        z: wall.point.z + (wall.normal.z * (offset + 1e-4)) / scale,
      };
      return {
        wall,
        crest,
        air,
        score:
          Math.hypot(crest.x - token.world.x, crest.z - token.world.z) +
          Math.hypot(air.x - surface.point.x, air.z - surface.point.z),
      };
    })
    .sort((a, b) => a.score - b.score);
  for (const { wall, crest, air } of candidates) {
    if (
      (surface.point.x - wall.point.x) * wall.normal.x +
        (surface.point.z - wall.point.z) * wall.normal.z <=
      1e-6
    )
      continue;
    const support = world.findSupportBelow(
      world.toCampaignPosition(token.mapId, { ...air, y: air.y - 1e-5 }),
      query
    );
    if (!support || support.mapId !== token.mapId) continue;
    const landing = world.toMapPosition(token.mapId, support.positionFeet);
    if ((token.world.y - landing.y) * scale <= MAX_STEP_HEIGHT_FEET) continue;
    const x = air.x * scale,
      z = air.z * scale;
    if (
      !range.geometry.isSpaceClear({
        min: { x: x - radius, y: landing.y * scale + 1e-6, z: z - radius },
        max: { x: x + radius, y: token.world.y * scale + dimensions.height - 1e-6, z: z + radius },
      }) ||
      !range.geometry.isSweptSpaceClear(
        feet(crest),
        feet(air),
        radius,
        air.y * scale + 1e-6,
        air.y * scale + dimensions.height - 1e-6
      )
    )
      continue;
    try {
      const approach = physicalApproach(token, crest, range, spatial, query.allowanceFeet);
      const exitCost =
        surfaceMovementCost(range, feet(crest), feet(wall.point)) +
        Math.hypot(air.x - wall.point.x, air.z - wall.point.z) * scale;
      const costFeet = approach.costFeet + exitCost;
      if (!approach.complete || costFeet > query.allowanceFeet + 1e-7) continue;
      const points = [
        ...approach.points,
        {
          kind: 'approach',
          transient: true,
          world: air,
          mapId: token.mapId,
          cost: costFeet,
          pose: { kind: 'ground', world: air, surfaceId: 'terrain' },
        },
        {
          kind: 'drop',
          world: { ...landing },
          mapId: token.mapId,
          cost: costFeet,
          fallFeet: (air.y - landing.y) * scale,
          pose: { kind: 'ground', world: { ...landing }, surfaceId: support.surfaceId },
        },
      ];
      return {
        points,
        costFeet,
        grip: null,
        targetWorld: landing,
        gapFalls: [],
        fallFromEdge: true,
      };
    } catch (error) {
      if (!(error instanceof PhysicalRouteUnavailableError)) throw error;
    }
  }
  throw new ConnectionUnavailableError(
    'No supported edge and clear landing allow that running fall'
  );
}
