import {
  facingAngleFromDirection,
  getTokenConditions,
  getTokenMovementSettings,
  getTokenBodyDimensions,
  groundMovementCostMultiplier,
  movementTerrainPolicy,
} from '../../../entities/creatures/TokenMovement.js';
import {
  buildSurfaceRange,
  getSurfaceRoute,
  isFloorSurface,
  SURFACE_BODY_RADIUS_FEET,
} from '../../../terrain/SurfaceNavigation.js';
import { FEET_PER_GRID_SQUARE, MAX_STEP_HEIGHT_FEET } from '../../../config/TokenMovementConfig.js';
import { campaignLandingForSupport } from '../SavedPlacements.js';
import {
  movementOccupants,
  navigationGeometry,
  prepareSurfacePoint,
} from '../../../entities/creatures/movement/surfaceGeometry.js';
import {
  createWalkingSegment,
  sampleWalkingSegment,
  createApprovedWalkingSegment,
} from '../../../entities/creatures/movement/walkingPath.js';
import { movementMetricFor } from '../../../entities/creatures/movement/movementRules.js';
import {
  planPhysicalSurfaceMovement,
  physicalSurfaceRoute,
  PhysicalRouteUnavailableError,
} from '../../../entities/creatures/movement/physicalSurfaceMovement.js';
import {
  furnitureAtFloor,
  furnitureTraversal,
} from '../../../entities/creatures/FurnitureNavigation.js';
import { ConnectionUnavailableError } from '../../../campaigns/CampaignConnectionGeometry.js';
import { requiresCrownDescent } from '../../../campaigns/OutdoorWallAccess.js';

function getTokenSurfaceRange(
  token,
  allowance = null,
  roundingOffsetFeet = 0,
  bunk = null,
  { arrivingFurniture = null, departingFurniture = null } = {}
) {
  const gm = this.gameManager;
  const publicAllowance = gm.playerInput?.movementAllowance(token);
  if (gm.playerInput && publicAllowance === null && allowance !== 0) return null;
  const world = this._resolveTokenWorldPosition(token);
  const feetPerWorld = 5 / gm.spatial.tileWorldSize;
  gm.terrainEngine.configureGeometryScale(gm.spatial.elevationUnit * feetPerWorld);
  const combat = gm.characterServices?.combat;
  const settings = getTokenMovementSettings(token);
  const distanceMetric = movementMetricFor(gm, token);
  const ruleset = gm.characterServices?.library?.ruleset ?? '2014';
  const dimensions = getTokenBodyDimensions(token, null, {
    size: distanceMetric === 'physical' ? (token.creatureSize ?? 'medium') : 'medium',
  });
  const policy = movementTerrainPolicy(token, { ruleset });
  const available = gm.playerInput
    ? (publicAllowance ?? 0)
    : combat?.active
      ? combat.movementAllowance(token)
      : combat && token.characterSheetId
        ? combat.freeMovementAllowance(token)
        : settings.speed;
  if (roundingOffsetFeet > 0) {
    if (available === 0 && settings.speed === 0) return null;
    if (combat && token.characterSheetId) {
      const character = combat.movementCharacter(token, combat.library.get(token.characterSheetId));
      if (combat.library.rules.movementImpaired(character)) return null;
    }
  }
  const occupied = movementOccupants(gm, token, (other) => this.getTokenViewPosition(other), bunk);
  const furniture = gm.placeableMeshPool?.furnitureTargets?.() ?? [];
  const range = buildSurfaceRange({
    geometry: navigationGeometry(gm, departingFurniture ?? furnitureAtFloor(furniture, world), {
      arrivingFurniture,
      bodyHeightFeet: dimensions.height,
      bodyRadiusFeet: dimensions.width / 2,
      movementPolicy: policy,
      avoidDeepWater: distanceMetric === 'physical',
      ...(distanceMetric === 'physical'
        ? {
            occupied,
            origin: {
              x: world.x * feetPerWorld,
              y: world.y * feetPerWorld,
              z: world.z * feetPerWorld,
            },
          }
        : {}),
    }),
    start: {
      gridX: token.gridX,
      gridY: token.gridY,
      heightFeet: world.y * feetPerWorld,
      xFeet: world.x * feetPerWorld,
      zFeet: world.z * feetPerWorld,
    },
    speedFeet: Math.min(available, allowance ?? Infinity),
    roundingOffsetFeet: distanceMetric === 'physical' ? 0 : roundingOffsetFeet,
    distanceMetric,
    bodyHeightFeet: dimensions.height,
    bodyRadiusFeet: dimensions.width / 2,
    goal:
      distanceMetric === 'physical' && arrivingFurniture
        ? Object.fromEntries(
            ['x', 'y', 'z'].map((axis) => [axis, arrivingFurniture.floor[axis] * feetPerWorld])
          )
        : null,
    prone: getTokenConditions(token).includes('prone'),
    costMultiplier: groundMovementCostMultiplier(token, ruleset),
    canTraverse: furnitureTraversal(furniture, {
      distanceMetric,
      start: { gridX: token.gridX, gridY: token.gridY, world },
      tileWorldSize: gm.spatial.tileWorldSize,
      bunk,
    }),
    isOccupied: (x, y, height, bodyHeight) =>
      distanceMetric !== 'physical' &&
      occupied.some(
        (other) =>
          other.gridX === x &&
          other.gridY === y &&
          height < other.heightFeet + bodyHeight - 1e-7 &&
          height + bodyHeight > other.heightFeet + 1e-7
      ),
  });
  for (const cell of range.tiles.values()) {
    prepareSurfacePoint(cell, gm.spatial);
  }
  range.mode = settings.mode;
  range.squeezing = settings.squeezing === true;
  range.movementPolicy = policy;
  range.visibleLayers = gm.terrainEngine.visibleLayers;
  return range;
}

function physicalGroundPlan(range, goal, mapId, facingAngle) {
  return planPhysicalSurfaceMovement({
    geometry: range.geometry,
    start: {
      x: range.start.xFeet ?? (range.start.gridX + 0.5) * 5,
      y: range.start.heightFeet,
      z: range.start.zFeet ?? (range.start.gridY + 0.5) * 5,
    },
    goal,
    allowanceFeet: range.speed,
    mapId,
    bodyHeightFeet: range.bodyHeightFeet,
    bodyRadiusFeet: range.bodyRadiusFeet,
    prone: range.prone,
    costMultiplier: range.costMultiplier,
    isOccupied: range.isOccupied,
    canTraverse: range.canTraverse,
    incomingDirection: { x: Math.cos(facingAngle), z: -Math.sin(facingAngle) },
    surfaceRange: range,
  });
}

const leavesWalkingSurface = (plan) =>
  plan.segments.some((segment) => segment.from.y - segment.to.y > MAX_STEP_HEIGHT_FEET + 1e-7);

function needsSurfaceDescentChoice(token, surface) {
  const gm = this.gameManager;
  const scale = FEET_PER_GRID_SQUARE / gm.spatial.tileWorldSize;
  if (
    !surface?.point ||
    !isFloorSurface(surface) ||
    token.flightActive ||
    token.swimActive ||
    token.burrowActive ||
    token.surfaceHold ||
    token.openingHold ||
    token.mapId !== gm.campaignMapId ||
    (surface.mapId && surface.mapId !== token.mapId) ||
    movementMetricFor(gm, token) !== 'physical' ||
    (token.world.y - surface.point.y) * scale <= MAX_STEP_HEIGHT_FEET + 1e-7
  )
    return false;
  if (requiresCrownDescent(gm.campaignWorld, token, surface, gm.spatial.tileWorldSize)) return true;
  const range = this.getTokenSurfaceRange(token);
  if (!range?.speed) return false;
  const { x, y, z } = surface.point;
  try {
    return leavesWalkingSurface(
      physicalGroundPlan(
        range,
        { x: x * scale, y: y * scale, z: z * scale },
        token.mapId,
        token.facingAngle
      )
    );
  } catch (error) {
    if (!(error instanceof PhysicalRouteUnavailableError)) throw error;
    return true;
  }
}

const descentChoiceRequired = () =>
  new ConnectionUnavailableError('Choose Climb down or Fall before leaving this edge');

function requestSurfaceMovement(token, destination, range) {
  const gm = this.gameManager;
  const picked = destination.surface;
  let gridX = destination.gridX,
    gridY = destination.gridY;
  if (picked) {
    if (
      !picked.point ||
      !picked.normal ||
      !isFloorSurface(picked) ||
      ![picked.point.x, picked.point.y, picked.point.z].every(Number.isFinite)
    ) {
      throw new Error('Choose a walkable floor or stair top on the layered map');
    }
    const mapped = gm.spatial.worldToGrid(picked.point.x, picked.point.z);
    gridX = mapped.gridX;
    gridY = mapped.gridY;
  }
  const physical =
    range.distanceMetric === 'physical' &&
    !destination.bunk &&
    !destination.furnitureId &&
    !this._findDestinationFurniture(token, destination);
  let route;
  if (destination.stepOff) {
    const plan = gm.campaignWorld.planOutdoorWalkAccess(destination.stepOff.accessId, token, {
      geometry: gm.terrainEngine.geometry,
      stepOffSide: destination.stepOff.side,
      allowanceFeet: range.speed,
      distanceMetric: range.distanceMetric,
      occupants: gm.placedTokens.filter((other) => other !== token),
    });
    route = plan.route;
  } else if (physical) {
    if (requiresCrownDescent(gm.campaignWorld, token, picked, gm.spatial.tileWorldSize))
      throw descentChoiceRequired();
    if (range.speed <= 0) throw new Error('No movement remains this turn');
    const x = picked ? (picked.point.x * 5) / gm.spatial.tileWorldSize : (gridX + 0.5) * 5;
    const z = picked ? (picked.point.z * 5) / gm.spatial.tileWorldSize : (gridY + 0.5) * 5;
    const support = picked
      ? null
      : range.geometry.findSupport(x, z, {
          belowFeet: range.start.heightFeet + MAX_STEP_HEIGHT_FEET,
          clearanceFeet: range.bodyHeightFeet,
        });
    const y = picked ? (picked.point.y * 5) / gm.spatial.tileWorldSize : support?.heightFeet;
    if (!Number.isFinite(y)) throw new Error('The destination has no supported walking surface');
    let plan;
    try {
      plan = physicalGroundPlan(
        range,
        { x, y, z },
        token.mapId ?? gm.campaignMapId ?? 'map-main',
        token.facingAngle
      );
    } catch (error) {
      if (
        error instanceof PhysicalRouteUnavailableError &&
        gm.campaignWorld &&
        Math.abs(y - range.start.heightFeet) > 1e-6
      ) {
        if (range.start.heightFeet - y > MAX_STEP_HEIGHT_FEET + 1e-7) throw descentChoiceRequired();
        return this._requestSurfaceClimb(token, destination);
      }
      throw error;
    }
    if (plan.status === 'blocked') throw new Error('No affordable supported walking stop remains');
    if (gm.campaignWorld && leavesWalkingSurface(plan)) throw descentChoiceRequired();
    route = physicalSurfaceRoute(plan);
  } else
    route = getSurfaceRoute(
      range,
      gridX,
      gridY,
      picked
        ? {
            surfaceId: range.geometry.isCurvedSupport?.(picked.surfaceId) ? picked.surfaceId : null,
            heightFeet: range.geometry.isCurvedSupport?.(picked.surfaceId)
              ? null
              : (picked.point.y * 5) / gm.spatial.tileWorldSize,
            nearFeet: Object.fromEntries(
              ['x', 'y', 'z'].map((axis) => [
                axis,
                (picked.point[axis] * 5) / gm.spatial.tileWorldSize,
              ])
            ),
          }
        : {}
    );
  if (!route) {
    if (gm.campaignWorld && picked?.point.y > token.world.y + 1e-6)
      return this._requestSurfaceClimb(token, destination);
    throw new Error('That floor is outside the reachable supported movement range');
  }
  this._reserveBunkDestination(token, destination.bunk);
  const furnitureTransfer = !route.length && this._isFurnitureTransfer(token, destination);
  if (!route.length && !furnitureTransfer) {
    this._commitFurnitureArrival(token, { bunkDestination: destination.bunk });
    this.recordStablePlacement?.(token);
    return { goal: null, cost: 0, distance: 0, speedMode: range.mode };
  }
  for (const cell of route) prepareSurfacePoint(cell, gm.spatial);
  if (furnitureTransfer)
    route.push({
      ...range.start,
      world: { ...this._resolveTokenWorldPosition(token) },
      cost: 0,
    });
  const data = this._tokenAnimationData.get(token);
  if (!token.__threeMesh || !data?.actions.walk || !data?.profile) {
    throw new Error('Wait for the creature movement animations to finish loading');
  }
  let previousHeight = range.start.heightFeet;
  for (const cell of route) {
    if (
      previousHeight - cell.heightFeet > MAX_STEP_HEIGHT_FEET + 1e-7 &&
      ((!data.actions.fall && !data.actions.fallLoop) ||
        typeof gm.characterServices?.falling?.begin !== 'function')
    ) {
      throw new Error('Wait for falling animations and rules before stepping off a ledge');
    }
    previousHeight = cell.heightFeet;
  }
  this.recordStablePlacement(token);
  const combat = gm.characterServices?.combat;
  const cost = route.at(-1).cost;
  const job = {
    token,
    layered: true,
    physical,
    stepOff: destination.stepOff ?? null,
    points: route,
    index: 0,
    current: null,
    settings: { ...getTokenMovementSettings(token), speed: range.speed },
    range,
    spent: 0,
    rawSpent: 0,
    plannedCost: cost,
    combat,
    bunkDestination: destination.bunk,
    combatMove: null,
  };
  this._attachFurnitureApproach(token, destination, job);
  job.combatMove = combat?.active ? combat.beginMovement(token, cost) : null;
  this._movementRoutes.set(token, job);
  const begin = () => {
    this._releaseManualAnimationForMovement(token);
    const state = this._ensureMovementState(token);
    this._clearPathState(state);
    state.forwardKeys.clear();
    state.backwardKeys.clear();
    this._lockTokenWorldAuthority(state);
    this._beginSurfaceSegment(state, job);
    this._movementRangeDirty = true;
    return { goal: route.at(-1), cost, distance: cost, speedMode: job.settings.mode };
  };
  return this._getManualAnimationState(token)?.furniturePlacement
    ? this._leaveFurnitureForMovement(token, job, begin)
    : begin();
}

function beginSurfaceSegment(state, job) {
  const point = job.points[job.index++];
  const start = this._resolveTokenWorldPosition(state.token);
  const data = this._tokenAnimationData.get(state.token);
  const run = job.settings.mode === 'run';
  const drunk = job.settings.type === 'drunk';
  const clip = job.range.prone
    ? 'crawl'
    : job.range.squeezing
      ? 'squeezeWalk'
      : drunk
        ? run
          ? 'drunkRunForward'
          : 'drunkWalk'
        : run
          ? 'run'
          : 'walk';
  if (!data.actions[clip])
    throw new Error(`The required ${clip} movement animation is unavailable`);
  const speed =
    job.range.prone || job.range.squeezing
      ? data.profile.walkSpeed
      : drunk
        ? run
          ? data.profile.drunkRunSpeed
          : data.profile.drunkWalkSpeed
        : run
          ? data.profile.runSpeed
          : data.profile.walkSpeed;
  if (!Number.isFinite(speed) || speed <= 0)
    throw new Error('The movement animation pace is invalid');
  job.current = point;
  job.segmentStartWorld = { ...start };
  job.segmentCost = point.cost - job.spent;
  job.segmentCharged = false;
  const dx = point.world.x - start.x,
    dz = point.world.z - start.z;
  const riseFeet =
    ((point.world.y - start.y) * FEET_PER_GRID_SQUARE) / this.gameManager.spatial.tileWorldSize;
  const stepLimit = MAX_STEP_HEIGHT_FEET + 1e-7;
  const followSurface =
    job.range.geometry.isCurvedSupport?.(point.surfaceId) ||
    job.range.geometry.isCurvedSupport?.(
      job.index === 1 ? job.range.start.surfaceId : job.points[job.index - 2].surfaceId
    );
  const walking =
    !followSurface && Math.abs(riseFeet) < 1e-6
      ? point.physicalSegment
        ? createApprovedWalkingSegment(point.physicalSegment, {
            feetPerWorld: FEET_PER_GRID_SQUARE / this.gameManager.spatial.tileWorldSize,
            speed: speed / (job.range.prone || job.range.squeezing ? 2 : 1),
            incomingDirection: {
              x: Math.cos(state.token.facingAngle),
              z: -Math.sin(state.token.facingAngle),
            },
          })
        : createWalkingSegment(start, point.world, {
            geometry: job.range.geometry,
            feetPerWorld: FEET_PER_GRID_SQUARE / this.gameManager.spatial.tileWorldSize,
            speed: speed / (job.range.prone || job.range.squeezing ? 2 : 1),
            bodyHeightFeet: job.range.bodyHeightFeet,
            bodyRadiusFeet: job.range.bodyRadiusFeet,
            isOccupied: job.range.isOccupied,
            incomingDirection: job.walkingDirection,
          })
      : null;
  job.walkingDirection = walking?.direction ?? null;
  const initial = walking ? sampleWalkingSegment(walking, 0) : null;
  state.token.facingAngle =
    initial?.facingAngle ??
    (Math.hypot(dx, dz) > 1e-8 ? facingAngleFromDirection(dx, dz) : state.token.facingAngle);
  this._applyOrientationImmediate(state.token, state.token.facingAngle);
  state.surfaceMotion = {
    start,
    target: point.world,
    elapsed: 0,
    duration:
      walking?.duration ??
      Math.max(
        (Math.hypot(dx, dz) / speed) * (job.range.prone || job.range.squeezing ? 2 : 1),
        0.16
      ),
    walking,
    animationKey: clip,
    followSurface,
    fall: riseFeet < -stepLimit,
    spentFeet: 0,
  };
  state.phase = 'surface';
  this._setAnimation(state.token, clip, { fadeIn: 0.2, fadeOut: 0.2 });
  if (initial) this._setAnimationTimeScale(state.token, clip, initial.timeScale);
  if (!state.surfaceMotion.followSurface && Math.abs(riseFeet) <= stepLimit)
    this.publishPlannedSharedMovement?.(state.token, point, { surfaceId: point.surfaceId });
}

function advanceSurfaceMotion(state, delta) {
  let remaining = delta;
  while (remaining > 0 && state.phase === 'surface') {
    const motion = state.surfaceMotion;
    if (!motion) throw new Error('Surface movement has no active segment');
    const elapsed = Math.min(remaining, motion.duration - motion.elapsed);
    advanceSurfaceSegment.call(this, state, elapsed);
    remaining -= elapsed;
    if (state.surfaceMotion === motion) break;
  }
}

function advanceSurfaceSegment(state, delta) {
  const job = this._movementRoutes.get(state.token);
  const motion = state.surfaceMotion;
  if (!job?.layered || !motion) throw new Error('Surface movement has no approved route');
  const geometry = job.range.geometry;
  const point = job.current;
  const support = geometry.findSupport(
    point.xFeet ?? (point.gridX + 0.5) * 5,
    point.zFeet ?? (point.gridY + 0.5) * 5,
    {
      belowFeet: point.heightFeet + 1e-6,
      clearanceFeet: job.range.bodyHeightFeet,
      surfaceId: point.surfaceId,
    }
  );
  if (!support || Math.abs(support.heightFeet - point.heightFeet) > 1e-5) {
    throw new Error('The approved floor changed before the creature could arrive');
  }
  motion.elapsed += delta;
  const progress = Math.min(motion.elapsed / motion.duration, 1);
  const sample = motion.walking ? sampleWalkingSegment(motion.walking, motion.elapsed) : null;
  motion.spentFeet =
    job.segmentCost * (sample ? sample.distanceWorld / motion.walking.length : progress);
  const world = sample?.world ?? this._lerp3(motion.start, motion.target, progress);
  if (sample) {
    const scale = FEET_PER_GRID_SQUARE / this.gameManager.spatial.tileWorldSize;
    const previous = this._resolveTokenWorldPosition(state.token);
    const underfoot = geometry.findSupport(world.x * scale, world.z * scale, {
      belowFeet: world.y * scale + 1e-6,
      clearanceFeet: job.range.bodyHeightFeet,
    });
    if (
      !underfoot ||
      Math.abs(underfoot.heightFeet - world.y * scale) > 1e-5 ||
      !geometry.isSweptSpaceClear(
        { x: previous.x * scale, y: previous.y * scale, z: previous.z * scale },
        { x: world.x * scale, y: world.y * scale, z: world.z * scale },
        job.range.bodyRadiusFeet ?? SURFACE_BODY_RADIUS_FEET,
        world.y * scale,
        world.y * scale + job.range.bodyHeightFeet,
        job.range.distanceMetric === 'physical' ? world.y * scale + MAX_STEP_HEIGHT_FEET : null
      )
    )
      throw new Error('The walking route no longer has clear, supported floor space');
    state.token.facingAngle = sample.facingAngle;
    this._applyOrientationImmediate(state.token, sample.facingAngle);
    this._setAnimationTimeScale(state.token, motion.animationKey, sample.timeScale);
  }
  if (motion.fall) world.y = motion.start.y;
  else if (motion.followSurface) {
    const scale = 5 / this.gameManager.spatial.tileWorldSize;
    const underfoot = geometry.findSupport(world.x * scale, world.z * scale, {
      belowFeet: Math.max(motion.start.y, motion.target.y) * scale + MAX_STEP_HEIGHT_FEET,
      clearanceFeet: job.range.bodyHeightFeet,
    });
    if (!underfoot) throw new Error('The curved route no longer has clear floor support');
    world.y = underfoot.heightFeet / scale;
  }
  this._syncTokenAndMeshWorld(state, world);
  this._applyTokenGridFromWorld(state.token, world);
  if (progress < 1) return;
  state.surfaceMotion = null;
  if (motion.fall) {
    job.surfaceFalling = true;
    state.__fallResumeContext = null;
    state.lastRequestedGoal = null;
    state.climbContinuationGoal = null;
    const target = { ...motion.target };
    const drop = world.y - target.y;
    const gm = this.gameManager;
    const support = gm.campaignWorld?.findSupportBelow(
      gm.campaignWorld.toCampaignPosition(state.token.mapId, { ...target, y: world.y }),
      { mapId: gm.campaignMapId, geometry: gm.terrainEngine.geometry }
    );
    const campaignLanding = campaignLandingForSupport(gm.campaignWorld, state.token, support);
    const hatchLanding =
      !campaignLanding && support?.surfaceId?.startsWith('hatch:')
        ? campaignLandingForSupport(gm.campaignWorld, state.token, support, {
            includeCurrentMap: true,
          })
        : null;
    state.activeStep = {
      tokenEntry: state.token,
      mesh: state.mesh,
      startWorld: { ...world },
      targetWorld: target,
      startPosition: this._composeMeshPosition(world, state.mesh),
      targetPosition: this._composeMeshPosition(target, state.mesh),
      gridStartX: point.gridX,
      gridStartY: point.gridY,
      gridTargetX: point.gridX,
      gridTargetY: point.gridY,
      totalDistance: drop,
      traveled: 0,
      horizontalDistance: 0,
      horizontalTraveled: 0,
      heightDrop: drop,
      requiresFall: true,
      fallTriggered: false,
      fixedLanding: !!job.stepOff,
      fallTriggerProgress: 0,
      landingVariant: 'fall',
      ...(campaignLanding ? { campaignLanding } : {}),
      ...(hatchLanding ? { hatchLanding } : {}),
    };
    state.stepFinalized = false;
    state.phaseElapsed = 0;
    state.phase = 'walk';
    if (!this._maybeEnterFallPhase(state)) throw new Error('The ledge fall could not begin');
    return;
  }
  state.phase = 'idle';
  this._commitPlannedMovementCost(job);
  this.recordStablePlacement(state.token);
  if (this._applyMovementRedirect(state.token)) return;
  if (job.index < job.points.length) this._beginSurfaceSegment(state, job);
  else {
    this._finishPlannedMovement(state.token);
    this._unlockTokenWorldAuthority(state);
    this._setAnimation(state.token, 'idle', { fadeIn: 0.2, fadeOut: 0.2 });
  }
  this._movementRangeDirty = true;
}

function completeSurfaceFall(token, job) {
  const state = this._movementStates.get(token);
  if (!job.surfaceFalling || (state && state.phase !== 'idle')) return;
  if (!this._hasReachedPlannedMovementGoal(token, job)) {
    throw new Error('The layered fall did not reach its approved landing surface');
  }
  job.surfaceFalling = false;
  this._commitPlannedMovementCost(job);
  this.recordStablePlacement(token);
  if (this._applyMovementRedirect(token)) return;
  if (job.index < job.points.length) {
    const nextState = state || this._ensureMovementState(token);
    this._lockTokenWorldAuthority(nextState);
    this._beginSurfaceSegment(nextState, job);
  } else this._finishPlannedMovement(token);
}

function stopSurfaceMovement(state) {
  const token = state.token;
  const saved = this._savedPlacements?.get(token)?.placement;
  if (!saved) throw new Error('The interrupted surface movement has no safe checkpoint');
  this._syncTokenAndMeshWorld(state, saved.pose.world);
  token.gridX = saved.gridX;
  token.gridY = saved.gridY;
  state.surfaceMotion = null;
  state.phase = 'idle';
  this._finishPlannedMovement(token);
  this._unlockTokenWorldAuthority(state);
  this._setAnimation(token, 'idle', { fadeIn: 0.2, fadeOut: 0.2 });
  this._movementRangeDirty = true;
}

export function installSurfaceMotionMethods(prototype) {
  prototype.getWallStepOffOption = function (token, accessId, side) {
    const gm = this.gameManager,
      combat = gm.characterServices.combat;
    try {
      if (
        !gm.placedTokens.includes(token) ||
        token.mapId !== gm.campaignMapId ||
        gm.campaignViewBusy ||
        gm.campaignMapFailure ||
        this.isMovementInProgress(token) ||
        combat?.isActionBusy(token) ||
        gm.characterServices.library.isSaving ||
        (combat?.active && combat.activeToken !== token) ||
        getTokenConditions(token).includes('prone')
      )
        throw new ConnectionUnavailableError(
          'Finish the current action and stand on this wall crown'
        );
      const allowance = gm.playerInput
        ? gm.playerInput.movementBudget(token).remainingFeet
        : token.characterSheetId
          ? combat.active
            ? combat.movementAllowance(token)
            : combat.freeMovementAllowance(token)
          : getTokenMovementSettings(token).speed;
      const plan = gm.campaignWorld.planOutdoorWalkAccess(accessId, token, {
        geometry: gm.terrainEngine.geometry,
        stepOffSide: side,
        allowanceFeet: allowance,
        distanceMetric: movementMetricFor(gm, token),
        occupants: gm.placedTokens.filter((other) => other !== token),
      });
      return { allowed: true, plan, costFeet: plan.costFeet };
    } catch (error) {
      if (!(error instanceof ConnectionUnavailableError)) throw error;
      return { allowed: false, reason: error.message };
    }
  };
  prototype.requestWallStepOff = function (token, accessId, side) {
    const option = this.getWallStepOffOption(token, accessId, side);
    if (!option.allowed) throw new Error(option.reason);
    const plan = option.plan;
    return this._requestPlannedMovement(token, {
      stepOff: { accessId, side },
      surface: {
        kind: 'floor',
        mapId: token.mapId,
        surfaceId: plan.landing.surfaceId,
        point: plan.targetWorld,
        normal: { x: 0, y: 1, z: 0 },
      },
    });
  };
  prototype.getTokenSurfaceRange = getTokenSurfaceRange;
  prototype.needsSurfaceDescentChoice = needsSurfaceDescentChoice;
  prototype._requestSurfaceMovement = requestSurfaceMovement;
  prototype._beginSurfaceSegment = beginSurfaceSegment;
  prototype._advanceSurfaceMotion = advanceSurfaceMotion;
  prototype._completeSurfaceFall = completeSurfaceFall;
  prototype._stopSurfaceMovement = stopSurfaceMovement;
}
