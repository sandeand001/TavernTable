import { FEET_PER_GRID_SQUARE, MAX_STEP_HEIGHT_FEET } from '../config/TokenMovementConfig.js';
import { pushMinCost, popMinCost } from '../utils/minCostQueue.js';

export const WALKABLE_ROOF_NORMAL_Y =
  FEET_PER_GRID_SQUARE / Math.hypot(FEET_PER_GRID_SQUARE, MAX_STEP_HEIGHT_FEET);
export const WALKABLE_RAMP_NORMAL_Y = 2 / Math.sqrt(5);
export const SURFACE_BODY_RADIUS_FEET = 0.5;
export function isFloorSurface(surface) {
  return (
    surface?.normal?.y > 0.9 ||
    (surface?.kind === 'floor' &&
      (surface.normal?.y >= WALKABLE_ROOF_NORMAL_Y - 1e-6 ||
        (surface.walkableRamp === true && surface.normal?.y >= WALKABLE_RAMP_NORMAL_Y - 1e-6)))
  );
}

const OFFSETS = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
  [1, 1],
  [-1, 1],
  [1, -1],
  [-1, -1],
];
const keyFor = (x, y, surface) => `${x},${y}@${surface.id}:${surface.heightFeet}`;

export function surfaceMovementMultiplier(range) {
  const multiplier = range.costMultiplier ?? (range.prone ? 2 : 1);
  if (!Number.isFinite(multiplier) || multiplier <= 0)
    throw new Error('Surface movement needs a finite positive cost multiplier');
  return multiplier;
}

export function surfaceMovementCost(
  range,
  from,
  to,
  distanceFeet = movementDistance(from, to, range.distanceMetric)
) {
  const multiplier = surfaceMovementMultiplier(range);
  const terrain = range.geometry.movementTerrain;
  if (terrain?.active && range.distanceMetric === 'grid')
    return distanceFeet * (multiplier + (terrain.isDifficult(to) ? 1 : 0));
  return terrain?.active
    ? terrain.lineCost(from, to, distanceFeet, multiplier)
    : distanceFeet * multiplier;
}

export function buildSurfaceRange({
  geometry,
  start,
  speedFeet,
  bodyHeightFeet = 5,
  bodyRadiusFeet = SURFACE_BODY_RADIUS_FEET,
  prone = false,
  costMultiplier = prone ? 2 : 1,
  isOccupied = () => false,
  roundingOffsetFeet = 0,
  canTraverse = () => true,
  distanceMetric = 'grid',
  goal = null,
}) {
  if (
    !geometry ||
    !Number.isInteger(start?.gridX) ||
    !Number.isInteger(start?.gridY) ||
    !Number.isFinite(start.heightFeet) ||
    !Number.isFinite(speedFeet) ||
    speedFeet < 0 ||
    !Number.isFinite(bodyHeightFeet) ||
    bodyHeightFeet <= 0 ||
    !Number.isFinite(bodyRadiusFeet) ||
    bodyRadiusFeet <= 0 ||
    !Number.isFinite(roundingOffsetFeet) ||
    roundingOffsetFeet < 0 ||
    typeof prone !== 'boolean' ||
    !Number.isFinite(costMultiplier) ||
    costMultiplier <= 0 ||
    typeof isOccupied !== 'function' ||
    typeof canTraverse !== 'function'
  ) {
    throw new Error('Surface navigation requires a valid start, allowance and body clearance');
  }
  if (
    !['grid', 'physical'].includes(distanceMetric) ||
    (distanceMetric === 'physical' && roundingOffsetFeet !== 0) ||
    (goal !== null &&
      (distanceMetric !== 'physical' ||
        !['x', 'y', 'z'].every((axis) => Number.isFinite(goal[axis]))))
  )
    throw new Error('Surface navigation requires a valid distance metric and physical goal');
  const cols = Math.floor(geometry.widthFeet / FEET_PER_GRID_SQUARE);
  const costContext = { geometry, prone, costMultiplier, distanceMetric };
  const rows = Math.floor(geometry.depthFeet / FEET_PER_GRID_SQUARE);
  const center = (value) => (value + 0.5) * FEET_PER_GRID_SQUARE;
  const startX = start.xFeet === undefined ? center(start.gridX) : start.xFeet;
  const startZ = start.zFeet === undefined ? center(start.gridY) : start.zFeet;
  if (
    !Number.isFinite(startX) ||
    !Number.isFinite(startZ) ||
    Math.floor(startX / FEET_PER_GRID_SQUARE) !== start.gridX ||
    Math.floor(startZ / FEET_PER_GRID_SQUARE) !== start.gridY
  )
    throw new Error('Surface navigation requires a physical start inside its grid cell');
  const initial = geometry.findSupport(startX, startZ, {
    belowFeet: start.heightFeet + 1e-6,
    clearanceFeet: bodyHeightFeet,
    surfaceId: start.surfaceId ?? null,
  });
  if (!initial || Math.abs(initial.heightFeet - start.heightFeet) > 1e-5) {
    throw new Error('The creature is not standing on a clear, supported map surface');
  }
  const cell = (x, y, support, cost, distance) => ({
    gridX: x,
    gridY: y,
    heightFeet: support.heightFeet,
    surfaceId: support.id,
    layerId: support.layerId,
    rawCost: cost,
    cost: surfaceCost(cost, roundingOffsetFeet, distanceMetric),
    distance,
  });
  const startKey = keyFor(start.gridX, start.gridY, initial);
  const first = cell(start.gridX, start.gridY, initial, 0, 0);
  if (startX !== center(start.gridX) || startZ !== center(start.gridY)) {
    first.xFeet = startX;
    first.zFeet = startZ;
  }
  let goalTarget = null;
  let goalKey = null;
  if (goal) {
    const gridX = Math.floor(goal.x / FEET_PER_GRID_SQUARE);
    const gridY = Math.floor(goal.z / FEET_PER_GRID_SQUARE);
    const support = geometry.findSupport(goal.x, goal.z, {
      belowFeet: goal.y + 1e-6,
      clearanceFeet: bodyHeightFeet,
    });
    if (
      gridX < 0 ||
      gridY < 0 ||
      gridX >= cols ||
      gridY >= rows ||
      !support ||
      Math.abs(support.heightFeet - goal.y) > 1e-5
    )
      throw new Error('The physical goal requires a clear supported map surface');
    goalTarget = {
      gridX,
      gridY,
      support,
      xFeet: goal.x,
      zFeet: goal.z,
      navKey: 'goal',
      clearance: true,
    };
    goalKey = `${keyFor(gridX, gridY, support)}#goal`;
  }
  const tiles = new Map([[startKey, first]]);
  const previous = new Map();
  const queue = [];
  let order = 0;
  const priority = (cost, point) =>
    cost +
    (goalTarget
      ? movementDistance(
          physicalPoint(point),
          { x: goalTarget.xFeet, y: goalTarget.support.heightFeet, z: goalTarget.zFeet },
          'physical'
        ) * costMultiplier
      : 0);
  pushMinCost(queue, {
    key: startKey,
    cost: priority(0, first),
    rawCost: 0,
    distance: 0,
    order: order++,
  });
  const stepCost = FEET_PER_GRID_SQUARE * costMultiplier;
  const paidOffset = surfaceCost(roundingOffsetFeet, 0);
  const rawBudget =
    distanceMetric === 'physical'
      ? speedFeet
      : Math.max(
          0,
          Math.floor((speedFeet + paidOffset + 1e-7) / FEET_PER_GRID_SQUARE) *
            FEET_PER_GRID_SQUARE -
            roundingOffsetFeet
        );
  const floorContext = { geometry, bodyHeightFeet, bodyRadiusFeet, isOccupied, canTraverse };
  const supports = new Map();
  const supportAt = (x, y, height) => {
    if (x < 0 || y < 0 || x >= cols || y >= rows) return null;
    const key = `${x},${y}:${height}`;
    if (!supports.has(key))
      supports.set(
        key,
        geometry.findSupport(center(x), center(y), {
          belowFeet: height + MAX_STEP_HEIGHT_FEET,
          clearanceFeet: bodyHeightFeet,
        })
      );
    return supports.get(key);
  };
  const navigation = new Map();
  const horizon = (rawBudget * FEET_PER_GRID_SQUARE) / stepCost + FEET_PER_GRID_SQUARE;
  if (rawBudget > 0)
    for (const [index, point] of [
      ...(geometry.getNavigationPoints?.() || []),
      ...(distanceMetric === 'physical' && geometry.movementTerrain?.active
        ? geometry.movementTerrain.boundaryPoints({
            heightFeet: start.heightFeet,
            minX: startX - horizon,
            maxX: startX + horizon,
            minZ: startZ - horizon,
            maxZ: startZ + horizon,
          })
        : []),
    ].entries()) {
      if (distanceMetric !== 'physical' && !point.clearance && rawBudget < stepCost) continue;
      const gridX = Math.floor(point.x / FEET_PER_GRID_SQUARE),
        gridY = Math.floor(point.z / FEET_PER_GRID_SQUARE);
      if (gridX < 0 || gridY < 0 || gridX >= cols || gridY >= rows) continue;
      if (Math.max(Math.abs(point.x - startX), Math.abs(point.z - startZ)) > horizon + 1e-7)
        continue;
      const support = geometry.findSupport(point.x, point.z, {
        belowFeet: point.y + MAX_STEP_HEIGHT_FEET,
        clearanceFeet: bodyHeightFeet,
      });
      if (!support || Math.abs(support.heightFeet - point.y) > MAX_STEP_HEIGHT_FEET + 1e-7)
        continue;
      const key = `${gridX},${gridY}`;
      if (!navigation.has(key)) navigation.set(key, []);
      const target = {
        gridX,
        gridY,
        support,
        xFeet: point.x,
        zFeet: point.z,
        navKey: `nav-${index}`,
        clearance: point.clearance === true,
        ...(point.distanceCost === true ? { distanceCost: true } : {}),
      };
      if (
        (target.clearance || target.distanceCost) &&
        Math.abs(point.x - startX) < 1e-7 &&
        Math.abs(point.z - startZ) < 1e-7 &&
        Math.abs(support.heightFeet - start.heightFeet) < 1e-7
      )
        Object.assign(first, { clearance: target.clearance, distanceCost: target.distanceCost });
      navigation.get(key).push(target);
    }
  while (queue.length) {
    const entry = popMinCost(queue);
    const current = tiles.get(entry.key);
    if (current.rawCost !== entry.rawCost || current.distance !== entry.distance) continue;
    if (entry.key === goalKey) break;
    const targets = OFFSETS.map(([dx, dy]) => {
      const x = current.gridX + dx,
        y = current.gridY + dy;
      return { gridX: x, gridY: y, support: supportAt(x, y, current.heightFeet) };
    });
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++)
        targets.push(...(navigation.get(`${current.gridX + dx},${current.gridY + dy}`) || []));
    if (goalTarget) {
      const from = physicalPoint(current);
      const to = { x: goalTarget.xFeet, y: goalTarget.support.heightFeet, z: goalTarget.zFeet };
      const flat =
        Math.abs(from.y - to.y) < 1e-7 &&
        !geometry.isCurvedSupport?.(current.surfaceId) &&
        !geometry.isCurvedSupport?.(goalTarget.support.id);
      if (
        (flat && clearFloorSegment(floorContext, from, to)) ||
        (!flat &&
          Math.max(Math.abs(from.x - to.x), Math.abs(from.z - to.z)) <=
            FEET_PER_GRID_SQUARE + 1e-7 &&
          Math.abs(from.y - to.y) <= MAX_STEP_HEIGHT_FEET + 1e-7)
      )
        targets.push({ ...goalTarget, directGoal: flat });
    }
    for (const target of targets) {
      const x = target.gridX,
        y = target.gridY,
        dx = x - current.gridX,
        dy = y - current.gridY;
      const support = target.support;
      if (!support || isOccupied(x, y, support.heightFeet, bodyHeightFeet)) continue;
      if (
        !target.directGoal &&
        !canTraverse(current, { ...target, heightFeet: support.heightFeet })
      )
        continue;
      const key = keyFor(x, y, support) + (target.navKey ? `#${target.navKey}` : '');
      const currentX = current.xFeet ?? center(current.gridX),
        currentZ = current.zFeet ?? center(current.gridY);
      const targetX = target.xFeet ?? center(x),
        targetZ = target.zFeet ?? center(y);
      const distance = Math.max(Math.abs(targetX - currentX), Math.abs(targetZ - currentZ));
      const curved =
        geometry.isCurvedSupport?.(current.surfaceId) || geometry.isCurvedSupport?.(support.id);
      const clearanceStep =
        (target.clearance || current.clearance) &&
        !curved &&
        current.layerId !== 'stairs' &&
        support.layerId !== 'stairs' &&
        Math.abs(current.heightFeet - support.heightFeet) < 1e-7;
      const stepDistance = Math.max(distance, Math.abs(current.heightFeet - support.heightFeet));
      const stepFeet =
        distanceMetric === 'physical'
          ? Math.hypot(
              targetX - currentX,
              support.heightFeet - current.heightFeet,
              targetZ - currentZ
            )
          : target.distanceCost || current.distanceCost
            ? stepDistance
            : clearanceStep
              ? distance
              : FEET_PER_GRID_SQUARE;
      let rawCost =
        current.rawCost +
        surfaceMovementCost(
          costContext,
          { x: currentX, y: current.heightFeet, z: currentZ },
          { x: targetX, y: support.heightFeet, z: targetZ },
          stepFeet
        );
      let walkDistance =
        current.distance +
        Math.hypot(targetX - currentX, targetZ - currentZ) / FEET_PER_GRID_SQUARE;
      const known = tiles.get(key);
      let predecessor = entry.key;
      const parentKey = distanceMetric === 'physical' ? previous.get(entry.key) : null;
      const parent = parentKey ? tiles.get(parentKey) : null;
      if (
        parent &&
        parent.layerId !== 'stairs' &&
        support.layerId !== 'stairs' &&
        Math.abs(parent.heightFeet - support.heightFeet) < 1e-7 &&
        !geometry.isCurvedSupport?.(parent.surfaceId) &&
        !geometry.isCurvedSupport?.(support.id)
      ) {
        const from = physicalPoint(parent);
        const to = { x: targetX, y: support.heightFeet, z: targetZ };
        const span = movementDistance(from, to, 'physical');
        if (span < 1e-7) continue;
        const shortcutCost = parent.rawCost + surfaceMovementCost(costContext, from, to, span);
        if (
          shortcutCost < rawCost - 1e-7 &&
          shortcutCost <= speedFeet + 1e-7 &&
          (!known || shortcutCost < known.rawCost - 1e-7) &&
          clearFloorSegment(floorContext, from, to)
        ) {
          rawCost = shortcutCost;
          walkDistance = parent.distance + Math.hypot(to.x - from.x, to.z - from.z) / 5;
          predecessor = parentKey;
        }
      }
      if (surfaceCost(rawCost, roundingOffsetFeet, distanceMetric) > speedFeet + 1e-7) continue;
      if (
        known &&
        !(
          rawCost < known.rawCost - 1e-7 ||
          (Math.abs(known.rawCost - rawCost) <= 1e-7 && walkDistance < known.distance - 1e-7)
        )
      )
        continue;
      // Regular grid steps keep their five-foot cost from fractional landings.
      if (
        !target.directGoal &&
        (target.navKey || current.navKey) &&
        (distance > FEET_PER_GRID_SQUARE + 1e-7 ||
          (target.navKey &&
            Math.abs(current.heightFeet - support.heightFeet) > MAX_STEP_HEIGHT_FEET + 1e-7) ||
          (distance < 1e-7 && Math.abs(current.heightFeet - support.heightFeet) < 1e-7))
      )
        continue;
      if (
        current.layerId === 'stairs' &&
        current.heightFeet - support.heightFeet > MAX_STEP_HEIGHT_FEET + 1e-7
      )
        continue;
      const followingStairs =
        distanceMetric === 'physical' &&
        !curved &&
        (current.layerId === 'stairs' || support.layerId === 'stairs');
      if (followingStairs) {
        const dxFeet = targetX - currentX;
        const dzFeet = targetZ - currentZ;
        const lengthSquared = dxFeet * dxFeet + dzFeet * dzFeet;
        const low = Math.min(current.heightFeet, support.heightFeet);
        const high = Math.max(current.heightFeet, support.heightFeet);
        const alongStairs = targets.some((point) => {
          if (
            !point.navKey ||
            point.support.layerId !== 'stairs' ||
            point.support.heightFeet >= high - 1e-7 ||
            point.support.heightFeet <= low + 1e-7 ||
            lengthSquared < 1e-7
          )
            return false;
          const x = point.xFeet - currentX;
          const z = point.zFeet - currentZ;
          const ratio = (x * dxFeet + z * dzFeet) / lengthSquared;
          return (
            ratio > 0.05 &&
            ratio < 0.95 &&
            Math.hypot(x - ratio * dxFeet, z - ratio * dzFeet) <= 0.5
          );
        });
        if (alongStairs) continue;
      }
      if (
        support.requiresTransfer &&
        current.heightFeet - support.heightFeet <= MAX_STEP_HEIGHT_FEET + 1e-7
      )
        continue;
      if (dx && dy && !target.navKey && !current.navKey) {
        const sideX = supportAt(x, current.gridY, current.heightFeet);
        const sideY = supportAt(current.gridX, y, current.heightFeet);
        if (
          !sideX ||
          !sideY ||
          Math.max(sideX.heightFeet, sideY.heightFeet, support.heightFeet, current.heightFeet) -
            Math.min(sideX.heightFeet, sideY.heightFeet, support.heightFeet, current.heightFeet) >
            MAX_STEP_HEIGHT_FEET + 1e-7 ||
          (isOccupied(x, current.gridY, sideX.heightFeet, bodyHeightFeet) &&
            isOccupied(current.gridX, y, sideY.heightFeet, bodyHeightFeet))
        )
          continue;
      }
      const standingHeight = Math.max(current.heightFeet, support.heightFeet);
      const radius = bodyRadiusFeet;
      const from = { x: currentX, y: standingHeight, z: currentZ };
      const to = { x: targetX, y: standingHeight, z: targetZ };
      const levelStride =
        distanceMetric === 'physical' &&
        !curved &&
        Math.abs(current.heightFeet - support.heightFeet) < 1e-7;
      // Even one level slab can have an opening between neighbouring footsteps.
      if (
        levelStride &&
        !target.directGoal &&
        !clearFloorSegment(
          followingStairs ? { ...floorContext, distanceMetric } : floorContext,
          from,
          to
        )
      )
        continue;
      const body = {
        min: {
          x: Math.min(currentX, targetX) - radius,
          y: standingHeight,
          z: Math.min(currentZ, targetZ) - radius,
        },
        max: {
          x: Math.max(currentX, targetX) + radius,
          y: standingHeight + bodyHeightFeet,
          z: Math.max(currentZ, targetZ) + radius,
        },
      };
      const clear =
        target.directGoal ||
        levelStride ||
        (curved
          ? geometry.isGroundSpaceClear(body, standingHeight + MAX_STEP_HEIGHT_FEET)
          : geometry.isSpaceClear(body));
      if (
        !clear &&
        !(
          (distanceMetric === 'physical' ||
            (!curved &&
              Math.abs(targetX - currentX) > 1e-7 &&
              Math.abs(targetZ - currentZ) > 1e-7)) &&
          geometry.isSweptSpaceClear?.(
            from,
            to,
            radius,
            standingHeight,
            standingHeight + bodyHeightFeet,
            curved ? standingHeight + MAX_STEP_HEIGHT_FEET : null
          )
        ) &&
        !(
          (current.layerId === 'stairs' || support.layerId === 'stairs') &&
          geometry.isSweptGroundSpaceClear?.(
            from,
            to,
            radius,
            standingHeight,
            standingHeight + bodyHeightFeet,
            standingHeight + MAX_STEP_HEIGHT_FEET
          )
        )
      )
        continue;
      if (curved && Math.abs(current.heightFeet - support.heightFeet) <= MAX_STEP_HEIGHT_FEET) {
        const samples = Math.ceil(Math.hypot(targetX - currentX, targetZ - currentZ) / 0.5);
        let continuous = true;
        for (let sample = 1; sample < samples; sample++) {
          const ratio = sample / samples;
          const underfoot = geometry.findSupport(
            currentX + (targetX - currentX) * ratio,
            currentZ + (targetZ - currentZ) * ratio,
            { belowFeet: standingHeight + MAX_STEP_HEIGHT_FEET, clearanceFeet: bodyHeightFeet }
          );
          if (
            !underfoot ||
            underfoot.heightFeet <
              Math.min(current.heightFeet, support.heightFeet) - MAX_STEP_HEIGHT_FEET
          ) {
            continuous = false;
            break;
          }
        }
        if (!continuous) continue;
      }
      const next = cell(x, y, support, rawCost, walkDistance);
      if (target.navKey)
        Object.assign(next, {
          xFeet: targetX,
          zFeet: targetZ,
          navKey: target.navKey,
          clearance: target.clearance,
          ...(target.distanceCost ? { distanceCost: true } : {}),
        });
      tiles.set(key, next);
      previous.set(key, predecessor);
      pushMinCost(queue, {
        key,
        cost: priority(rawCost, next),
        rawCost,
        distance: walkDistance,
        order: order++,
      });
    }
  }
  return {
    layered: true,
    geometry,
    start: first,
    startKey,
    tiles,
    previous,
    speed: speedFeet,
    prone,
    costMultiplier,
    bodyHeightFeet,
    bodyRadiusFeet,
    isOccupied,
    canTraverse,
    roundingOffsetFeet,
    distanceMetric,
    movementTerrain: geometry.movementTerrain,
    goalKey,
    walls: new Map(),
  };
}

export function getSurfaceRoute(
  range,
  gridX,
  gridY,
  { surfaceId = null, heightFeet = null, nearFeet = null } = {}
) {
  if (nearFeet && !['x', 'y', 'z'].every((axis) => Number.isFinite(nearFeet[axis])))
    throw new Error('A surface destination requires a valid point');
  const distanceToPoint = (cell) =>
    Math.hypot(
      (cell.xFeet ?? (cell.gridX + 0.5) * FEET_PER_GRID_SQUARE) - nearFeet.x,
      cell.heightFeet - nearFeet.y,
      (cell.zFeet ?? (cell.gridY + 0.5) * FEET_PER_GRID_SQUARE) - nearFeet.z
    );
  const candidates = [...range.tiles]
    .filter(
      ([, cell]) =>
        cell.gridX === gridX &&
        cell.gridY === gridY &&
        (surfaceId === null || cell.surfaceId === surfaceId) &&
        (heightFeet === null || Math.abs(cell.heightFeet - heightFeet) < 1e-5)
    )
    .sort(
      ([, a], [, b]) => (nearFeet ? distanceToPoint(a) - distanceToPoint(b) : 0) || a.cost - b.cost
    );
  let key = candidates[0]?.[0];
  let destination = null;
  const plannedGoal = range.goalKey ? range.tiles.get(range.goalKey) : null;
  const goalMatches =
    nearFeet &&
    plannedGoal &&
    distanceToPoint(plannedGoal) < 1e-7 &&
    (surfaceId === null || surfaceId === plannedGoal.surfaceId) &&
    (heightFeet === null || Math.abs(heightFeet - plannedGoal.heightFeet) < 1e-5);
  if (goalMatches) key = range.goalKey;
  if (nearFeet && !goalMatches) {
    const support = range.geometry.findSupport(nearFeet.x, nearFeet.z, {
      belowFeet: nearFeet.y + MAX_STEP_HEIGHT_FEET,
      clearanceFeet: range.bodyHeightFeet ?? 5,
      surfaceId,
    });
    if (
      support &&
      (surfaceId === null || support.id === surfaceId) &&
      Math.abs(support.heightFeet - nearFeet.y) < 1e-5 &&
      !range.geometry.isCurvedSupport?.(support.id)
    ) {
      if (range.isOccupied?.(gridX, gridY, support.heightFeet, range.bodyHeightFeet ?? 5))
        return null;
      const radius = range.bodyRadiusFeet ?? SURFACE_BODY_RADIUS_FEET;
      const clearApproach =
        range.distanceMetric === 'physical' ? clearFloorSegment : canTraverseFloorSegment;
      const precise = [...range.tiles]
        .flatMap(([entryKey, cell]) => {
          const x = cell.xFeet ?? (cell.gridX + 0.5) * FEET_PER_GRID_SQUARE;
          const z = cell.zFeet ?? (cell.gridY + 0.5) * FEET_PER_GRID_SQUARE;
          const distance = movementDistance(
            { x, y: cell.heightFeet, z },
            nearFeet,
            range.distanceMetric
          );
          if (
            distance > FEET_PER_GRID_SQUARE + 1e-7 ||
            Math.abs(cell.heightFeet - support.heightFeet) > 1e-5
          )
            return [];
          const rawCost =
            cell.rawCost +
            surfaceMovementCost(range, { x, y: cell.heightFeet, z }, nearFeet, distance);
          const cost = surfaceCost(rawCost, range.roundingOffsetFeet ?? 0, range.distanceMetric);
          if (cost > range.speed + 1e-7) return [];
          if (!clearApproach(range, { x, y: cell.heightFeet, z }, nearFeet)) return [];
          const samples = Math.max(1, Math.ceil(Math.hypot(x - nearFeet.x, z - nearFeet.z)));
          for (let i = 1; i < samples; i++)
            if (
              range.isOccupied?.(
                Math.floor((x + ((nearFeet.x - x) * i) / samples) / FEET_PER_GRID_SQUARE),
                Math.floor((z + ((nearFeet.z - z) * i) / samples) / FEET_PER_GRID_SQUARE),
                support.heightFeet,
                range.bodyHeightFeet ?? 5
              )
            )
              return [];
          const clear =
            distance < 1e-7
              ? range.geometry.isSpaceClear({
                  min: { x: x - radius, y: support.heightFeet, z: z - radius },
                  max: {
                    x: x + radius,
                    y: support.heightFeet + (range.bodyHeightFeet ?? 5),
                    z: z + radius,
                  },
                })
              : range.geometry.isSweptSpaceClear(
                  { x, y: cell.heightFeet, z },
                  nearFeet,
                  radius,
                  support.heightFeet,
                  support.heightFeet + (range.bodyHeightFeet ?? 5)
                );
          return clear
            ? [
                {
                  key: entryKey,
                  cell,
                  cost,
                  rawCost,
                  distance,
                  walkDistance:
                    cell.distance +
                    Math.hypot(x - nearFeet.x, z - nearFeet.z) / FEET_PER_GRID_SQUARE,
                },
              ]
            : [];
        })
        .sort((a, b) => a.rawCost - b.rawCost || a.walkDistance - b.walkDistance);
      if (!precise.length) return null;
      const best = precise[0];
      key = best.key;
      if (best.distance > 1e-7)
        destination = {
          gridX,
          gridY,
          heightFeet: support.heightFeet,
          surfaceId: support.id,
          layerId: support.layerId,
          xFeet: nearFeet.x,
          zFeet: nearFeet.z,
          cost: best.cost,
          rawCost: best.rawCost,
          distance: best.walkDistance,
          clearance: true,
        };
    }
  }
  if (!key) return null;
  const route = traceSurfaceRoute(range, key);
  if (destination) route.push(destination);
  return shapeSurfaceRoute(range, route);
}

export function getSurfaceRouteToNode(range, key) {
  return shapeSurfaceRoute(range, traceSurfaceRoute(range, key));
}

function traceSurfaceRoute(range, key) {
  const route = [];
  while (key !== range.startKey) {
    const cell = range.tiles.get(key);
    if (!cell || route.length >= range.tiles.size)
      throw new Error('The surface route is inconsistent');
    route.push(cell);
    key = range.previous.get(key);
  }
  route.reverse();
  return route;
}

// -- Route shaping and movement-cost rounding --

function surfaceCost(rawCost, offset, distanceMetric = 'grid') {
  if (distanceMetric === 'physical') return rawCost;
  const round = (value) =>
    value > 0
      ? Math.ceil(Math.max(Number.EPSILON, value - 1e-7) / FEET_PER_GRID_SQUARE) *
        FEET_PER_GRID_SQUARE
      : 0;
  return Math.max(0, round(rawCost + offset) - round(offset));
}

function physicalPoint(cell) {
  return {
    x: cell.xFeet ?? (cell.gridX + 0.5) * FEET_PER_GRID_SQUARE,
    y: cell.heightFeet,
    z: cell.zFeet ?? (cell.gridY + 0.5) * FEET_PER_GRID_SQUARE,
  };
}

function movementDistance(from, to, distanceMetric = 'grid') {
  return distanceMetric === 'physical'
    ? Math.hypot(to.x - from.x, to.y - from.y, to.z - from.z)
    : Math.max(Math.abs(to.x - from.x), Math.abs(to.z - from.z));
}

function canTraverseFloorSegment(range, start, end) {
  if (!range.canTraverse) return true;
  const span = Math.max(Math.abs(end.x - start.x), Math.abs(end.z - start.z));
  const steps = Math.ceil(span / FEET_PER_GRID_SQUARE - 1e-7);
  const point = (fraction) => {
    const x = start.x + (end.x - start.x) * fraction;
    const z = start.z + (end.z - start.z) * fraction;
    return {
      gridX: Math.floor(x / FEET_PER_GRID_SQUARE),
      gridY: Math.floor(z / FEET_PER_GRID_SQUARE),
      xFeet: x,
      zFeet: z,
      heightFeet: start.y + (end.y - start.y) * fraction,
    };
  };
  let previous = point(0);
  for (let step = 1; step <= steps; step++) {
    const next = point(step / steps);
    if (!range.canTraverse(previous, next)) return false;
    previous = next;
  }
  return true;
}

export function clearFloorSegment(range, start, end) {
  if (!canTraverseFloorSegment(range, start, end)) return false;
  const geometry = range.geometry;
  const height = range.bodyHeightFeet ?? 5;
  const radius = range.bodyRadiusFeet ?? SURFACE_BODY_RADIUS_FEET;
  const bounds = {
    min: { x: Math.min(start.x, end.x) - radius, y: start.y, z: Math.min(start.z, end.z) - radius },
    max: {
      x: Math.max(start.x, end.x) + radius,
      y: start.y + height,
      z: Math.max(start.z, end.z) + radius,
    },
  };
  if (
    !geometry.isSpaceClear(bounds) &&
    !geometry.isSweptSpaceClear?.(start, end, radius, start.y, start.y + height) &&
    !(
      range.distanceMetric === 'physical' &&
      geometry.isGroundSpaceClear?.(bounds, start.y + MAX_STEP_HEIGHT_FEET)
    )
  )
    return false;
  const partition = geometry.getPartition?.(bounds);
  const fractions = new Set([0, 1]);
  for (const axis of ['x', 'z']) {
    const direction = end[axis] - start[axis];
    if (Math.abs(direction) < 1e-7) continue;
    const min = Math.min(start[axis], end[axis]);
    const max = Math.max(start[axis], end[axis]);
    for (
      let cut = (Math.floor(min / FEET_PER_GRID_SQUARE) + 1) * FEET_PER_GRID_SQUARE;
      cut < max;
      cut += FEET_PER_GRID_SQUARE
    )
      fractions.add((cut - start[axis]) / direction);
    for (const cut of partition?.[axis] || [])
      if (cut > min && cut < max) fractions.add((cut - start[axis]) / direction);
  }
  const cuts = [...fractions].sort((a, b) => a - b);
  const samples = [...cuts, ...cuts.slice(1).map((cut, index) => (cut + cuts[index]) / 2)];
  // Grid/solid intervals prevent shortcuts through an occupied square or an unsupported gap.
  return samples.every((fraction) => {
    const x = start.x + (end.x - start.x) * fraction;
    const z = start.z + (end.z - start.z) * fraction;
    const support = geometry.findSupport(x, z, {
      belowFeet: start.y + 1e-6,
      clearanceFeet: height,
    });
    return (
      support &&
      !support.requiresTransfer &&
      Math.abs(support.heightFeet - start.y) < 1e-5 &&
      !geometry.isCurvedSupport?.(support.id) &&
      !range.isOccupied?.(
        Math.floor(x / FEET_PER_GRID_SQUARE),
        Math.floor(z / FEET_PER_GRID_SQUARE),
        start.y,
        height
      )
    );
  });
}

export function shapeSurfaceRoute(range, route) {
  // Keep priced grid-entry checkpoints instead of shortcutting across marked cells.
  if (range.distanceMetric === 'grid' && range.geometry.movementTerrain?.active) return route;
  if (!route.length || (range.distanceMetric !== 'physical' && range.geometry.hasCurves))
    return route;
  const result = [];
  let origin = range.start;
  let previousRawCost = 0;
  let rawCost = 0;
  let distance = 0;
  for (let index = 0; index < route.length;) {
    const start = physicalPoint(origin);
    let endIndex = index;
    let clearance = origin.clearance === true;
    for (let candidate = index; candidate < route.length; candidate++) {
      const point = route[candidate];
      if (
        origin.layerId === 'stairs' ||
        point.layerId === 'stairs' ||
        Math.abs(point.heightFeet - origin.heightFeet) > 1e-7 ||
        range.geometry.isCurvedSupport?.(point.surfaceId)
      )
        break;
      clearance ||= point.clearance === true;
      const end = physicalPoint(point);
      const directCost = surfaceMovementCost(range, start, end);
      const originalCost = point.rawCost - previousRawCost;
      if (range.geometry.movementTerrain?.active && directCost > originalCost + 1e-7) continue;
      if (
        range.distanceMetric !== 'physical' &&
        !clearance &&
        Math.abs(directCost - originalCost) > 1e-7
      )
        continue;
      if (clearFloorSegment(range, start, end)) endIndex = candidate;
    }
    const destination = route[endIndex];
    const end = physicalPoint(destination);
    const shapedClearance =
      origin.clearance || route.slice(index, endIndex + 1).some((point) => point.clearance);
    const span = movementDistance(start, end, range.distanceMetric);
    const canShape =
      origin.layerId !== 'stairs' &&
      destination.layerId !== 'stairs' &&
      !(
        range.distanceMetric === 'physical' &&
        (range.geometry.isCurvedSupport?.(origin.surfaceId) ||
          range.geometry.isCurvedSupport?.(destination.surfaceId))
      ) &&
      Math.abs(end.y - start.y) < 1e-7 &&
      (range.distanceMetric === 'physical' ||
        shapedClearance ||
        Math.abs(
          surfaceMovementCost(range, start, end, span) - (destination.rawCost - previousRawCost)
        ) < 1e-7) &&
      clearFloorSegment(range, start, end);
    const steps = canShape ? Math.max(1, Math.ceil(span / FEET_PER_GRID_SQUARE - 1e-7)) : 1;
    const segmentCost =
      canShape && (shapedClearance || range.distanceMetric === 'physical')
        ? surfaceMovementCost(range, start, end, span)
        : destination.rawCost - previousRawCost;
    const segmentDistance = Math.hypot(end.x - start.x, end.z - start.z) / FEET_PER_GRID_SQUARE;
    for (let step = 1; step <= steps; step++) {
      const fraction = step / steps;
      const x = start.x + (end.x - start.x) * fraction;
      const z = start.z + (end.z - start.z) * fraction;
      const support =
        step === steps
          ? null
          : range.geometry.findSupport(x, z, {
              belowFeet: start.y + 1e-6,
              clearanceFeet: range.bodyHeightFeet ?? 5,
            });
      if (step < steps && !support)
        throw new Error('A simplified walking checkpoint lost floor support');
      const point =
        step === steps
          ? { ...destination }
          : {
              gridX: Math.floor(x / FEET_PER_GRID_SQUARE),
              gridY: Math.floor(z / FEET_PER_GRID_SQUARE),
              heightFeet: support.heightFeet,
              surfaceId: support.id,
              layerId: support.layerId,
              xFeet: x,
              zFeet: z,
              clearance: shapedClearance === true,
            };
      point.rawCost =
        rawCost +
        (canShape && range.geometry.movementTerrain?.active
          ? surfaceMovementCost(range, start, { x, y: point.heightFeet, z }, span * fraction)
          : segmentCost * fraction);
      point.cost = surfaceCost(point.rawCost, range.roundingOffsetFeet ?? 0, range.distanceMetric);
      point.distance = distance + segmentDistance * fraction;
      result.push(point);
    }
    rawCost += segmentCost;
    distance += segmentDistance;
    previousRawCost = destination.rawCost;
    origin = destination;
    index = endIndex + 1;
  }
  return result;
}
