import { TerrainGeometry } from '../../../terrain/TerrainGeometry.js';
import { createMovementMediaContext } from '../../../terrain/MovementMedia.js';
import { createPhysicalMovementPlan } from '../physicalMovementPath.js';
import { buildSurfaceRange } from '../../../terrain/SurfaceNavigation.js';
import {
  getTokenBodyDimensions,
  getTokenConditions,
  groundMovementCostMultiplier,
  squeezingMovementTax,
  movementTerrainPolicy,
} from '../TokenMovement.js';
import {
  movementOccupants,
  navigationGeometry,
  unmeasuredMovementCells,
} from './surfaceGeometry.js';
import { PhysicalRouteUnavailableError } from './physicalSurfaceMovement.js';

const epsilon = 1e-7;
const axes = ['x', 'y', 'z'];
const distance = (a, b) => Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
const mix = (a, b, fraction) =>
  Object.fromEntries(axes.map((axis) => [axis, a[axis] + (b[axis] - a[axis]) * fraction]));
const unavailable = (message) => {
  throw new PhysicalRouteUnavailableError(message);
};

export function mediumToken(token, mode) {
  if (!['ground', 'swim', 'burrow'].includes(mode))
    throw new Error('Choose Ground, Swim or Burrow');
  return {
    ...token,
    flightActive: false,
    swimActive: mode === 'swim',
    burrowActive: mode === 'burrow',
    surfaceHold: null,
    openingHold: null,
  };
}

export function createMediumMovementContext(
  gm,
  token,
  mode,
  {
    ruleset = gm.characterServices?.library?.ruleset ?? '2014',
    occupied = null,
    movementPolicy = null,
  } = {}
) {
  const scale = 5 / gm.spatial.tileWorldSize;
  const saved = gm.terrainEngine.save?.();
  const map = gm.campaignWorld?.getMapSnapshot(token.mapId) ?? {
    grid: { cols: gm.cols, rows: gm.rows, tileWorldSize: gm.spatial.tileWorldSize },
    terrain: {
      ...saved,
      biome: saved?.biomeKey ?? null,
      worldElevationUnit: gm.spatial.elevationUnit,
    },
  };
  const original = gm.terrainEngine.geometry;
  if (!original) throw new Error('Movement media require native terrain geometry');
  const candidate = mediumToken(token, mode);
  const body = getTokenBodyDimensions(candidate);
  const groundBody = getTokenBodyDimensions(mediumToken(token, 'ground'));
  const media = createMovementMediaContext(map, original);
  const occupants =
    occupied ??
    movementOccupants(gm, token, (other) =>
      gm.campaignWorld
        ? gm.campaignWorld.toMapPosition(
            token.mapId,
            gm.campaignWorld.toCampaignPosition(other.mapId, other.world)
          )
        : other.world
    );
  let terrain = original;
  if (mode === 'burrow') {
    terrain = new TerrainGeometry({
      widthFeet: original.widthFeet,
      depthFeet: original.depthFeet,
      includeTerrain: false,
      getTerrainHeightFeet: (x, z) =>
        map.terrain.heights[Math.floor(z / 5)][Math.floor(x / 5)] *
        map.terrain.worldElevationUnit *
        scale,
    });
    terrain.load(original.save());
  }
  const geometry = navigationGeometry({ ...gm, terrainEngine: { geometry: terrain } }, null, {
    bodyHeightFeet: body.height,
    bodyRadiusFeet: body.width / 2,
    occupied: occupants,
    blockedCells: unmeasuredMovementCells(map, gm.terrainManager?.placeables),
    movementPolicy: movementPolicy ?? movementTerrainPolicy(token, { ruleset, travelMode: mode }),
  });
  const groundGeometry = navigationGeometry(gm, null, {
    bodyHeightFeet: groundBody.height,
    bodyRadiusFeet: groundBody.width / 2,
    occupied: occupants,
    movementPolicy: movementPolicy
      ? { ...movementPolicy, includeFloorPaint: true }
      : movementTerrainPolicy(token, { ruleset }),
  });
  const box = (point, dimensions = body) => ({
    min: {
      x: point.x - dimensions.width / 2 + epsilon,
      y: point.y + epsilon,
      z: point.z - dimensions.width / 2 + epsilon,
    },
    max: {
      x: point.x + dimensions.width / 2 - epsilon,
      y: point.y + dimensions.height - epsilon,
      z: point.z + dimensions.width / 2 - epsilon,
    },
  });
  const clear = (point) =>
    media.containsBody(point, mode, body.height, body.width / 2) &&
    geometry.isSpaceClear(box(point)) &&
    geometry.isOccupiedSpaceClear(point);
  const clearSegment = (start, end) =>
    media.containsSweptBody(start, end, mode, body.height, body.width / 2) &&
    geometry.isSweptSpaceClear(
      start,
      end,
      body.width / 2,
      Math.min(start.y, end.y),
      Math.max(start.y, end.y) + body.height
    );
  const supported = (point) => {
    const support = groundGeometry.findSupport(point.x, point.z, {
      belowFeet: point.y + epsilon,
      clearanceFeet: groundBody.height,
    });
    if (
      !support ||
      Math.abs(support.heightFeet - point.y) > 1e-5 ||
      !groundGeometry.isSpaceClear(box(point, groundBody)) ||
      !groundGeometry.isOccupiedSpaceClear(point, groundBody.height)
    )
      return false;
    const surface = media.surfaceHeight(point, 'swim', groundBody.height, groundBody.width / 2);
    return surface === null || surface - point.y < groundBody.height / 2 - epsilon;
  };
  const groundHeight = (point) =>
    map.terrain.heights[Math.floor(point.z / 5)]?.[Math.floor(point.x / 5)] *
    map.terrain.worldElevationUnit *
    scale;
  return {
    gm,
    token,
    mode,
    ruleset,
    scale,
    mapId: token.mapId ?? gm.campaignMapId ?? 'map-main',
    map,
    body,
    groundBody,
    media,
    geometry,
    groundGeometry,
    box,
    clear,
    clearSegment,
    supported,
    groundHeight,
  };
}

function validateBudget(budget) {
  if (
    !budget ||
    !['allowanceFeet', 'groundAllowanceFeet', 'specialAllowanceFeet'].every(
      (key) => Number.isFinite(budget[key]) && budget[key] >= 0
    )
  )
    throw new Error('Movement media require validated shared movement allowances');
}

function pricedSegments(context, raw, budget, alreadySpent = 0) {
  let spent = alreadySpent;
  const priced = [];
  for (const input of raw) {
    const ground = input.sourceMode === 'ground';
    const base = ground
      ? groundMovementCostMultiplier(context.token, context.ruleset)
      : 1 + squeezingMovementTax(context.token, context.ruleset);
    const terrain = ground
      ? context.groundGeometry.movementTerrain
      : context.geometry.movementTerrain;
    const segment = { ...input, costMultiplier: base };
    for (const part of terrain?.active ? terrain.split(segment) : [segment]) {
      const length = distance(part.from, part.to);
      if (length < 1e-9) continue;
      if (ground || context.mode === 'burrow') {
        priced.push(part);
        spent += length * part.costMultiplier;
        continue;
      }
      const dedicated = Math.min(
        length,
        Math.max(0, budget.specialAllowanceFeet - spent) / part.costMultiplier
      );
      if (dedicated > 1e-10) {
        priced.push({ ...part, to: mix(part.from, part.to, dedicated / length) });
        spent += dedicated * part.costMultiplier;
      }
      if (length - dedicated > 1e-10) {
        priced.push({
          ...part,
          from: mix(part.from, part.to, dedicated / length),
          costMultiplier: part.costMultiplier + 1,
        });
        spent += (length - dedicated) * (part.costMultiplier + 1);
      }
    }
  }
  return priced;
}

function pathSegment(context, from, to, sourceMode = context.mode) {
  return {
    kind: 'line',
    from: { ...from },
    to: { ...to },
    sourceMode,
    stopState: { kind: sourceMode, mapId: context.mapId },
  };
}

function routeThroughMedium(context, start, goal, budget) {
  if (context.clearSegment(start, goal)) return [pathSegment(context, start, goal)];
  const region = {
    min: Object.fromEntries(
      axes.map((axis) => [axis, Math.min(start[axis], goal[axis]) - budget.allowanceFeet])
    ),
    max: Object.fromEntries(
      axes.map((axis) => [axis, Math.max(start[axis], goal[axis]) + budget.allowanceFeet])
    ),
  };
  region.min.x = Math.max(context.body.width / 2, region.min.x);
  region.min.z = Math.max(context.body.width / 2, region.min.z);
  region.max.x = Math.min(context.media.widthFeet - context.body.width / 2, region.max.x);
  region.max.z = Math.min(context.media.depthFeet - context.body.width / 2, region.max.z);
  const partition = context.geometry.getPartition(region);
  const coordinates = Object.fromEntries(
    axes.map((axis) => {
      const values = new Set([start[axis], goal[axis]]);
      const offset = axis === 'y' ? context.body.height : context.body.width / 2;
      for (const cut of partition[axis] ?? [])
        for (const value of [cut - offset - epsilon, cut + offset + epsilon])
          if (value >= region.min[axis] && value <= region.max[axis]) values.add(value);
      for (const medium of context.media.regions)
        for (const side of ['min', 'max']) {
          const cut = medium.bounds[side][axis];
          for (const value of [cut - offset - epsilon, cut + offset + epsilon, cut])
            if (value >= region.min[axis] && value <= region.max[axis]) values.add(value);
        }
      return [axis, [...values].sort((a, b) => a - b)];
    })
  );
  const keyOf = (point) => axes.map((axis) => coordinates[axis].indexOf(point[axis])).join(':');
  const startKey = keyOf(start),
    goalKey = keyOf(goal);
  const open = [{ key: startKey, point: start, cost: 0, score: distance(start, goal) }];
  const costs = new Map([[startKey, 0]]),
    previous = new Map(),
    points = new Map([[startKey, start]]);
  let visited = 0;
  while (open.length) {
    if (++visited > 20000)
      unavailable('The medium route is too complex; choose a nearer destination');
    open.sort((a, b) => b.score - a.score);
    const current = open.pop();
    if (current.cost > costs.get(current.key) + epsilon) continue;
    if (current.key === goalKey) {
      const path = [goal];
      let key = goalKey;
      while (key !== startKey) {
        key = previous.get(key);
        path.push(points.get(key));
      }
      path.reverse();
      return path.slice(1).map((point, index) => pathSegment(context, path[index], point));
    }
    const indices = current.key.split(':').map(Number);
    for (let axis = 0; axis < 3; axis++)
      for (const direction of [-1, 1]) {
        const nextIndices = [...indices];
        nextIndices[axis] += direction;
        if (nextIndices[axis] < 0 || nextIndices[axis] >= coordinates[axes[axis]].length) continue;
        const key = nextIndices.join(':');
        const point = Object.fromEntries(
          axes.map((name, index) => [name, coordinates[name][nextIndices[index]]])
        );
        if (!context.clear(point) || !context.clearSegment(current.point, point)) continue;
        const edge = pricedSegments(
          context,
          [pathSegment(context, current.point, point)],
          budget,
          current.cost
        );
        const cost =
          current.cost +
          edge.reduce(
            (total, part) => total + distance(part.from, part.to) * part.costMultiplier,
            0
          );
        if (cost >= (costs.get(key) ?? Infinity) - epsilon) continue;
        costs.set(key, cost);
        previous.set(key, current.key);
        points.set(key, point);
        open.push({ key, point, cost, score: cost + distance(point, goal) });
      }
  }
  unavailable('No safe route remains inside this movement medium');
}

export function planPhysicalMediumMovement({ context, start, goal, budget }) {
  validateBudget(budget);
  if (![start, goal].every((point) => axes.every((axis) => Number.isFinite(point?.[axis]))))
    throw new Error('Movement media require finite destinations');
  if (!context.clear(start) || !context.clear(goal))
    unavailable('Choose a clear point inside the same movement medium');
  if (distance(start, goal) < epsilon) unavailable('Choose a different medium destination');
  const raw = routeThroughMedium(context, start, goal, budget);
  const plan = createPhysicalMovementPlan({
    segments: pricedSegments(context, raw, budget),
    allowanceFeet: budget.allowanceFeet,
    startState: { kind: context.mode, mapId: context.mapId },
  });
  if (plan.status === 'blocked') unavailable('No movement remains for this medium');
  if (!context.clear(plan.endpoint))
    unavailable('The affordable stop has no valid movement medium');
  return plan;
}

export function createPhysicalMediumRange(context, start, budget) {
  validateBudget(budget);
  const plane = {
    widthFeet: context.media.widthFeet,
    depthFeet: context.media.depthFeet,
    hasCurves: false,
    isCurvedSupport: () => false,
    movementTerrain: null,
    getPartition: (bounds) => context.geometry.getPartition(bounds),
    getNavigationPoints: () => context.geometry.getNavigationPoints?.(start.y) ?? [],
    outlineHeightFeet: (x, z) =>
      context.mode === 'burrow' ? context.groundHeight({ x, z }) : start.y,
    findSupport(x, z, { belowFeet = Infinity } = {}) {
      return belowFeet >= start.y - epsilon && context.clear({ x, y: start.y, z })
        ? { id: `medium:${context.mode}`, heightFeet: start.y, layerId: 'ground' }
        : null;
    },
    mayOccupy: (point) => context.clear(point),
    isSpaceClear: (bounds) => context.geometry.isSpaceClear(bounds),
    isGroundSpaceClear: (bounds) => context.geometry.isSpaceClear(bounds),
    isSweptSpaceClear: (from, to) => context.clearSegment(from, to),
  };
  const costMultiplier = 1 + squeezingMovementTax(context.token, context.ruleset);
  return {
    ...buildSurfaceRange({
      geometry: plane,
      start: {
        gridX: Math.floor(start.x / 5),
        gridY: Math.floor(start.z / 5),
        xFeet: start.x,
        zFeet: start.z,
        heightFeet: start.y,
      },
      speedFeet: budget.allowanceFeet,
      bodyHeightFeet: context.body.height,
      bodyRadiusFeet: context.body.width / 2,
      distanceMetric: 'physical',
      costMultiplier,
    }),
    travelMode: context.mode,
    mediumContext: context,
    mediumBudget: budget,
    movementPolicy: movementTerrainPolicy(context.token, {
      ruleset: context.ruleset,
      travelMode: context.mode,
    }),
  };
}

export function createPhysicalMediumReachability(range) {
  const context = range.mediumContext;
  const start = { x: range.start.xFeet, y: range.start.heightFeet, z: range.start.zFeet };
  const results = new Map();
  return {
    contains(point) {
      const key = `${point.x}:${point.y}:${point.z}`;
      if (results.has(key)) return results.get(key);
      let reached = false;
      if (distance(start, point) < epsilon) reached = context.clear(point);
      else if (context.clear(point)) {
        try {
          reached =
            planPhysicalMediumMovement({ context, start, goal: point, budget: range.mediumBudget })
              .status === 'complete';
        } catch (error) {
          if (!(error instanceof PhysicalRouteUnavailableError)) throw error;
        }
      }
      if (results.size >= 8192) results.delete(results.keys().next().value);
      results.set(key, reached);
      return reached;
    },
  };
}

export function planMediumTransition({ context, start, budget, exiting = false }) {
  validateBudget(budget);
  if (typeof exiting !== 'boolean')
    throw new Error('Choose whether to enter or exit the movement medium');
  if (!exiting && getTokenConditions(context.token).includes('prone'))
    unavailable('Stand up before entering another movement medium');
  const state = { kind: exiting ? 'ground' : context.mode, mapId: context.mapId };
  if (!exiting && context.clear(start))
    return {
      status: 'complete',
      origin: { ...start },
      endpoint: { ...start },
      startState: state,
      stopState: state,
      segments: [],
      distanceFeet: 0,
      costFeet: 0,
      allowanceFeet: budget.allowanceFeet,
      remainingFeet: budget.allowanceFeet,
    };
  const radius = context.body.width / 2;
  const choices = [];
  if (!exiting) {
    for (const region of context.media.regions.filter(
      ({ kind }) => kind === (context.mode === 'swim' ? 'water' : 'diggable')
    )) {
      const point = {
        x: Math.max(
          region.bounds.min.x + radius + epsilon,
          Math.min(region.bounds.max.x - radius - epsilon, start.x)
        ),
        z: Math.max(
          region.bounds.min.z + radius + epsilon,
          Math.min(region.bounds.max.z - radius - epsilon, start.z)
        ),
      };
      const top =
        context.mode === 'swim'
          ? region.bounds.max.y
          : Math.min(region.bounds.max.y, context.groundHeight(point));
      point.y =
        context.mode === 'swim'
          ? Math.max(region.bounds.min.y, Math.min(start.y, top - context.body.height / 2))
          : top - context.body.height - epsilon;
      if (context.mode === 'burrow' && Math.hypot(point.x - start.x, point.z - start.z) > epsilon)
        continue;
      if (Math.hypot(point.x - start.x, point.z - start.z) > 5 + epsilon || !context.clear(point))
        continue;
      if (context.mode === 'swim' && start.y > top + 1.5 + epsilon) continue;
      const across = { ...point, y: start.y };
      choices.push([
        pathSegment(context, start, across, 'ground'),
        pathSegment(context, across, point),
      ]);
    }
  } else {
    for (let dx = -1; dx <= 1; dx++)
      for (let dz = -1; dz <= 1; dz++) {
        const point = { x: start.x + dx * 5, z: start.z + dz * 5 };
        if (
          point.x < radius ||
          point.z < radius ||
          point.x > context.media.widthFeet - radius ||
          point.z > context.media.depthFeet - radius
        )
          continue;
        const support = context.groundGeometry.findSupport(point.x, point.z, {
          belowFeet: context.groundHeight(point) + 2.5,
          clearanceFeet: context.groundBody.height,
        });
        if (!support) continue;
        point.y = support.heightFeet;
        if (!context.supported(point)) continue;
        if (context.mode === 'burrow') {
          const below = { ...point, y: start.y };
          choices.push([pathSegment(context, start, below), pathSegment(context, below, point)]);
        } else {
          const above = { ...start, y: point.y };
          choices.push([
            pathSegment(context, start, above),
            pathSegment(context, above, point, 'ground'),
          ]);
        }
      }
  }
  let best = null;
  for (const raw of choices) {
    const nonzero = raw.filter((part) => distance(part.from, part.to) > epsilon);
    if (!nonzero.length) continue;
    if (
      nonzero.some(
        (part) =>
          !context.geometry.isSweptSpaceClear(
            part.from,
            part.to,
            Math.max(context.body.width, context.groundBody.width) / 2,
            Math.min(part.from.y, part.to.y),
            Math.max(part.from.y, part.to.y) +
              Math.max(context.body.height, context.groundBody.height)
          )
      )
    )
      continue;
    if (
      context.mode === 'burrow' &&
      nonzero.some((part) => {
        const top = Math.min(context.groundHeight(part.from), context.groundHeight(part.to));
        const bounds = {
          min: {
            x: Math.min(part.from.x, part.to.x) - radius,
            y: Math.min(part.from.y, part.to.y),
            z: Math.min(part.from.z, part.to.z) - radius,
          },
          max: {
            x: Math.max(part.from.x, part.to.x) + radius,
            y: Math.min(top - epsilon, Math.max(part.from.y, part.to.y) + context.body.height),
            z: Math.max(part.from.z, part.to.z) + radius,
          },
        };
        return bounds.max.y > bounds.min.y + epsilon && !context.media.containsEarthBounds(bounds);
      })
    )
      continue;
    const plan = createPhysicalMovementPlan({
      segments: pricedSegments(context, nonzero, budget).map((part) => ({
        ...part,
        stopping: 'endpoint',
        stopState: state,
      })),
      allowanceFeet: budget.allowanceFeet,
      startState: { kind: exiting ? context.mode : 'ground', mapId: context.mapId },
    });
    if (
      plan.status !== 'complete' ||
      (exiting ? !context.supported(plan.endpoint) : !context.clear(plan.endpoint))
    )
      continue;
    if (!best || plan.costFeet < best.costFeet) best = plan;
  }
  if (!best)
    unavailable(
      exiting
        ? 'No affordable supported bank or exit remains'
        : 'Approach a deep enough water edge or marked soft earth with movement remaining'
    );
  return best;
}
