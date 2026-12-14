import { openingSurfaceGrip, planSurfaceClimb } from '../../../campaigns/CampaignSurfaceClimb.js';
import { planSurfaceClimbApproach } from '../../../campaigns/CampaignSurfaceApproach.js';
import { isFloorSurface } from '../../../terrain/SurfaceNavigation.js';
import { wallHeightAtClock, wallClockAtHeight } from './WallMovement.js';
import {
  ConnectionUnavailableError,
  windowCreatureDimensions,
} from '../../../campaigns/CampaignConnectionGeometry.js';
import {
  getTokenConditions,
  getTokenMovementSettings,
  facingAngleFromDirection,
  groundMovementCostMultiplier,
  squeezingMovementTax,
  movementTerrainPolicy,
  getTokenBodyDimensions,
} from '../../../entities/creatures/TokenMovement.js';
import { movementMetricFor } from '../../../entities/creatures/movement/movementRules.js';
import { supportedLandingFoot } from './TraversalMotion.js';
import {
  createApprovedWalkingSegment,
  sampleWalkingSegment,
} from '../../../entities/creatures/movement/walkingPath.js';
import { MAX_STEP_HEIGHT_FEET } from '../../../config/TokenMovementConfig.js';
import { fallingDice } from '../../../rules/falling.js';
import { createMovementTerrainResolver } from '../../../entities/creatures/movement/movementTerrain.js';
import {
  createMovementMediaContext,
  waterRequiresSwimming,
} from '../../../terrain/MovementMedia.js';

const clone = (value) => JSON.parse(JSON.stringify(value));

function surfaceClimbGrip(token) {
  if (token.surfaceHold) return clone(token.surfaceHold);
  if (!token.openingHold) return null;
  const gm = this.gameManager;
  return openingSurfaceGrip(
    gm.campaignWorld,
    token.mapId,
    token.world,
    token.openingHold.openingId,
    {
      mapId: gm.campaignMapId,
      geometry: gm.terrainEngine.geometry,
      creatureSize: token.creatureSize || 'medium',
    }
  );
}

function getSurfaceClimbOption(
  token,
  surface,
  { allowance = null, fallFromEdge = false, avoidGapDrops = false } = {}
) {
  const gm = this.gameManager;
  const session = gm.characterServices.combat;
  const player = gm.playerInput;
  try {
    if (!gm.placedTokens.includes(token) || token.mapId !== gm.campaignMapId)
      throw new ConnectionUnavailableError('Focus the creature on its own map before climbing');
    if (
      gm.campaignViewBusy ||
      gm.campaignMapFailure ||
      session?.isActionBusy(token) ||
      gm.characterServices.library.isSaving
    )
      throw new ConnectionUnavailableError('Finish the current action or save before climbing');
    if (session?.active && session.activeToken !== token)
      throw new ConnectionUnavailableError('Only the creature taking its turn can climb');
    const permission = player?.commands.availability(
      fallFromEdge ? 'move' : 'surface.climb',
      token.id
    );
    if (permission && !permission.allowed)
      throw new ConnectionUnavailableError(permission.reason || 'This traversal is not available');
    if (token.swimActive || token.burrowActive)
      throw new ConnectionUnavailableError('Leave the movement medium before climbing');
    if (getTokenConditions(token).includes('prone') && !fallFromEdge)
      throw new ConnectionUnavailableError('Stand up before climbing');
    const water = createMovementMediaContext(
      gm.campaignWorld.getMapSnapshot(token.mapId),
      gm.terrainEngine.geometry
    );
    const scale = 5 / gm.spatial.tileWorldSize,
      body = getTokenBodyDimensions(token);
    const feet = (point) => ({ x: point.x * scale, y: point.y * scale, z: point.z * scale });
    if (
      !fallFromEdge &&
      (waterRequiresSwimming(water, feet(token.world), body.height) ||
        (isFloorSurface(surface) && waterRequiresSwimming(water, feet(surface.point), body.height)))
    )
      throw new ConnectionUnavailableError('Switch to Swim before entering deep water');
    const character =
      token.characterSheetId && gm.characterServices.library.get(token.characterSheetId);
    if (character && gm.characterServices.library.rules.movementImpaired(character))
      throw new ConnectionUnavailableError('This creature cannot climb');
    let budget = player
      ? player.climbingMovementBudget(token)
      : character
        ? session.climbingMovementBudget(token)
        : {
            allowanceFeet: getTokenMovementSettings(token).speed,
            groundAllowanceFeet: getTokenMovementSettings(token).speed,
            climbAllowanceFeet: 0,
          };
    const moving = this._movementRoutes.get(token);
    if (moving?.physicalClimb) {
      if (!moving.climbingBudget)
        throw new Error('The active climbing route lost its movement allowances');
      budget = {
        allowanceFeet: Math.max(0, moving.climbingBudget.allowanceFeet - moving.current.cost),
        groundAllowanceFeet: Math.max(
          0,
          moving.climbingBudget.groundAllowanceFeet - moving.current.cost
        ),
        climbAllowanceFeet: Math.max(
          0,
          moving.climbingBudget.climbAllowanceFeet - moving.current.cost
        ),
      };
    }
    if (fallFromEdge)
      budget = {
        ...budget,
        allowanceFeet: budget.groundAllowanceFeet,
        climbAllowanceFeet: 0,
      };
    const grip = surfaceClimbGrip.call(this, token);
    const allowed = Math.min(budget.allowanceFeet, allowance ?? Infinity);
    budget = {
      allowanceFeet: allowed,
      groundAllowanceFeet: Math.min(budget.groundAllowanceFeet, allowed),
      climbAllowanceFeet: Math.min(budget.climbAllowanceFeet, allowed),
    };
    const query = {
      mapId: gm.campaignMapId,
      geometry: gm.terrainEngine.geometry,
      allowanceFeet: allowed,
      groundAllowanceFeet: budget.groundAllowanceFeet,
      climbAllowanceFeet: budget.climbAllowanceFeet,
      distanceMetric: movementMetricFor(gm, token),
      occupants: gm.placedTokens.filter((actor) => actor !== token),
      creatureSize: token.creatureSize || 'medium',
      fallFromEdge,
      avoidGapDrops,
      movementTerrain: createMovementTerrainResolver(
        gm,
        movementTerrainPolicy(token, { ruleset: gm.characterServices.library.ruleset })
      )(),
      climbMovementTerrain: createMovementTerrainResolver(
        gm,
        movementTerrainPolicy(token, {
          ruleset: gm.characterServices.library.ruleset,
          travelMode: 'climb',
        })
      )(),
      groundCostMultiplier: groundMovementCostMultiplier(
        token,
        gm.characterServices.library.ruleset
      ),
      climbExtraCost: squeezingMovementTax(token, gm.characterServices.library.ruleset),
    };
    const plan = grip
      ? planSurfaceClimb(gm.campaignWorld, token.mapId, token.world, grip, surface, query)
      : planSurfaceClimbApproach(gm.campaignWorld, token, surface, {
          ...query,
          spatial: gm.spatial,
          range: allowed > 0 ? this.getTokenSurfaceRange(token, budget.groundAllowanceFeet) : null,
        });
    return {
      allowed: true,
      plan,
      costFeet: plan.costFeet,
      climbingBudget: budget,
      actionLabel: isFloorSurface(surface)
        ? surface.point.y > token.world.y
          ? 'Climb onto surface'
          : 'Climb down'
        : 'Climb to point',
    };
  } catch (error) {
    if (!(error instanceof ConnectionUnavailableError)) throw error;
    return {
      allowed: false,
      reason: error.message,
      actionLabel: 'Climb',
      insufficientMovement: error.code === 'insufficient-movement',
    };
  }
}

function requestSurfaceClimb(token, destination, options = {}) {
  const option = getSurfaceClimbOption.call(this, token, destination.surface, {
    ...options,
    fallFromEdge: destination.fallFromEdge === true,
    avoidGapDrops: destination.avoidGapDrops === true || options.avoidGapDrops === true,
  });
  if (!option.allowed) throw new Error(option.reason);
  const { plan, climbingBudget } = option;
  const dangerous =
    movementMetricFor(this.gameManager, token) !== 'physical'
      ? plan.gapFalls.length > 0
      : plan.gapFalls.some((feet) => fallingDice(feet) > 0);
  if (dangerous && !destination.confirmGapDrops)
    throw new Error('Confirm the opening-gap drops and wall catches before climbing');
  const data = this._tokenAnimationData.get(token);
  const required = plan.points.some(
    (point) => point.pose.kind === 'grip' || point.kind === 'mantle'
  )
    ? ['climbWall', 'climbWallDown', 'climb']
    : [];
  if (plan.points.some((point) => point.kind === 'mantle')) {
    if (!data?.traversal?.motions.recoverShort)
      throw new Error('The authored mantle recovery is not ready');
    required.push('recoverShort');
  }
  for (const point of plan.points) if (point.animationKey) required.push(point.animationKey);
  for (const clip of required)
    if (!data?.actions[clip]) throw new Error(`The ${clip} animation is not ready`);
  const gm = this.gameManager;
  const combat = gm.characterServices.combat;
  this.recordStablePlacement(token);
  const ticket = combat.active
    ? combat.beginMovement(token, plan.costFeet, plan.fallFromEdge ? 'ground' : 'climb')
    : null;
  const state = this._ensureMovementState(token);
  this._clearPathState(state);
  this._releaseManualAnimationForMovement(token);
  this.clearOpeningHoldVisual(token);
  const startedHeld = !!token.openingHold || !!token.surfaceHold;
  delete token.openingHold;
  if (startedHeld) token.surfaceHold = clone(plan.grip);
  this._lockTokenWorldAuthority(state);
  const speed = climbingBudget.allowanceFeet;
  const job = {
    token,
    physicalClimb: true,
    fallFromEdge: plan.fallFromEdge === true,
    distanceMetric: movementMetricFor(gm, token),
    grip: clone(plan.grip),
    points: plan.points,
    index: 0,
    current: null,
    spent: 0,
    plannedCost: plan.costFeet,
    climbingBudget,
    settings: { ...getTokenMovementSettings(token), speed },
    combat,
    combatMove: ticket,
    destination,
  };
  this._movementRoutes.set(token, job);
  beginSurfaceClimbPoint.call(this, state, job);
  this._movementRangeDirty = true;
  return {
    goal: plan.points.at(-1),
    cost: plan.costFeet,
    distance: plan.costFeet,
    speedMode: plan.fallFromEdge ? job.settings.mode : 'climb',
  };
}

function beginSurfaceClimbPoint(state, job) {
  const point = job.points[job.index++];
  const start = { ...state.token.world };
  job.current = point;
  job.segmentStartWorld = start;
  job.segmentCost = point.cost - job.spent;
  job.segmentCharged = false;
  if (point.kind === 'catch' || point.kind === 'drop') {
    this._dropToSurfacePoint(state, point);
    return;
  }
  const data = this._tokenAnimationData.get(state.token);
  const gm = this.gameManager;
  if (
    !point.transient &&
    point.pose.kind === 'grip' &&
    !gm.campaignWorld.isSurfaceGripValid(state.token.mapId, point.world, point.pose.grip, {
      mapId: gm.campaignMapId,
      geometry: gm.terrainEngine.geometry,
      creatureSize: state.token.creatureSize || 'medium',
    })
  )
    throw new Error('The climbing route no longer has physical wall support');
  const vertical = point.world.y - start.y;
  const wallClip =
    vertical < -1e-8
      ? 'climbWallDown'
      : vertical > 1e-8
        ? 'climbWall'
        : job.climbCycle?.clip ||
          (data.current === 'climbWallDown' ? 'climbWallDown' : 'climbWall');
  const groundMotion =
    point.kind === 'approach' || point.kind === 'recover' || point.pose.kind === 'ground';
  const recovering =
    point.kind === 'recover' ||
    (point.kind === 'ground' && job.points[job.index - 2]?.kind === 'mantle');
  const groundClip = getTokenConditions(state.token).includes('prone')
    ? 'crawl'
    : getTokenMovementSettings(state.token).squeezing === true
      ? 'squeezeWalk'
      : job.settings.type === 'drunk'
        ? job.settings.mode === 'run'
          ? 'drunkRunForward'
          : 'drunkWalk'
        : job.settings.mode;
  const clip =
    point.animationKey ||
    (recovering
      ? 'recoverShort'
      : point.kind === 'mantle'
        ? 'climb'
        : groundMotion
          ? groundClip
          : wallClip);
  if (!data.actions[clip]) throw new Error(`The required ${clip} animation is not ready`);
  const root = data.rootMotion?.[clip === 'climbWallDown' ? 'wallDown' : 'wall'];
  const displacement =
    root && this._rootDisplacementToWorld(data.rootMotion.rootInfo, root.displacementLocal);
  const duration = this._extractClipDuration(data.actions[clip]);
  const short = clip === 'climbShort' ? data.traversal.motions.climbShort : null;
  const first = short?.samples.find(
    (sample) =>
      sample.handGap <=
      (point.mountRiseFeet * gm.spatial.tileWorldSize) / 5 + gm.spatial.tileWorldSize * 0.02
  );
  const begin = short ? Math.min(first?.time ?? 0, short.duration - 0.25) : 0;
  const clipFrom = point.reverse ? duration : begin;
  const clipTo = point.reverse ? begin : duration;
  const pace =
    groundMotion && point.kind !== 'mantle' && !recovering
      ? ['crawl', 'squeezeWalk'].includes(groundClip)
        ? data.profile.walkSpeed / 2
        : job.settings.type === 'drunk'
          ? job.settings.mode === 'run'
            ? data.profile.drunkRunSpeed
            : data.profile.drunkWalkSpeed
          : job.settings.mode === 'run'
            ? data.profile.runSpeed
            : data.profile.walkSpeed
      : clip === 'climb' || clip === 'climbShort' || recovering
        ? this.gameManager.spatial.tileWorldSize / duration
        : Math.abs(displacement?.y) / duration;
  if (!(pace > 0) || !Number.isFinite(pace))
    throw new Error('Physical climbing needs a valid authored animation pace');
  const grip = point.pose.grip || state.token.surfaceHold || job.grip;
  const world = this.gameManager.campaignWorld;
  let angle;
  if (groundMotion && point.kind !== 'mantle' && !recovering) {
    const dx = point.world.x - start.x,
      dz = point.world.z - start.z;
    angle = Math.hypot(dx, dz) > 1e-8 ? facingAngleFromDirection(dx, dz) : state.token.facingAngle;
  } else {
    const owner = world.getMap(grip.mapId);
    const normal = world.toMapPosition(
      state.token.mapId,
      world.toCampaignPosition(grip.mapId, {
        x: (grip.normal.x * owner.grid.tileWorldSize) / 5,
        y: 0,
        z: (grip.normal.z * owner.grid.tileWorldSize) / 5,
      })
    );
    const zero = world.toMapPosition(
      state.token.mapId,
      world.toCampaignPosition(grip.mapId, { x: 0, y: 0, z: 0 })
    );
    angle = facingAngleFromDirection(zero.x - normal.x, zero.z - normal.z);
  }
  state.token.facingAngle = angle;
  this._applyOrientationImmediate(state.token, angle);
  const walking =
    point.physicalSegment && (Math.abs(vertical) * 5) / gm.spatial.tileWorldSize < 1e-6
      ? createApprovedWalkingSegment(point.physicalSegment, {
          feetPerWorld: 5 / gm.spatial.tileWorldSize,
          speed: pace,
          incomingDirection: { x: Math.cos(angle), z: -Math.sin(angle) },
        })
      : null;
  if (point.kind === 'mantle' && !state.token.surfaceHold)
    state.token.surfaceHold = clone(point.pose.grip || job.grip);
  const contactBlendSeconds = recovering && !point.reverse ? Math.min(0.24, duration / 2) : 0;
  const recoveryOffset = contactBlendSeconds
    ? {
        horizontal: { ...state.mesh.userData.__ttSurfaceGripOffset },
        vertical: state.mesh.userData.__ttOpeningGripOffset ?? 0,
        heldRoot: state.surfaceClimb?.clip === 'climb' && !!state.token.surfaceHold,
      }
    : null;
  state.surfaceClimb = {
    start,
    target: point.world,
    elapsed: 0,
    duration:
      recovering || short
        ? Math.abs(clipTo - clipFrom)
        : (walking?.duration ??
          Math.max(
            Math.hypot(point.world.x - start.x, point.world.y - start.y, point.world.z - start.z) /
              pace,
            0.1
          )),
    clip,
    recovering,
    contactBlendSeconds,
    recoveryOffset,
    reverse: point.reverse === true,
    walking,
    landing: recovering
      ? supportedLandingFoot(
          this,
          state.token,
          point.mapId,
          point.landingWorld ?? point.world,
          angle,
          data.traversal.motions.recoverShort
        )
      : null,
    groundMotion: groundMotion && point.kind !== 'mantle',
    clipDuration: duration,
    clipFrom,
    clipTo,
    gripHeight: point.gripHeight ?? null,
    fromGrip: !!state.token.surfaceHold,
  };
  if (clip === 'climbWall' || clip === 'climbWallDown') {
    const clock =
      job.climbCycle?.clip === clip
        ? job.climbCycle.clock
        : data.current === clip
          ? data.actions[clip].time
          : 0;
    const cycle = {
      wall: root,
      wallDuration: duration,
      wallHeight: Math.abs(displacement.y),
      loopDirection: 1,
      loopOriginY: 0,
    };
    const startDistance = wallHeightAtClock(cycle, clock);
    const distance = Math.hypot(
      point.world.x - start.x,
      point.world.y - start.y,
      point.world.z - start.z
    );
    const endClock = wallClockAtHeight(cycle, startDistance + distance);
    state.surfaceClimb.cycle = { ...cycle, startClock: clock, clock, startDistance, distance };
    state.surfaceClimb.duration = endClock - clock;
  }
  state.phase = 'surface-climb';
  state.climbRecoverStartWorld = recovering ? { ...point.world } : null;
  if (state.surfaceClimb.groundMotion) {
    delete state.token.surfaceHold;
    this.clearOpeningHoldVisual(state.token);
    if (state.surfaceClimb.fromGrip && !recovering) {
      this._setSurfaceGripVisualOffset(state.token, grip);
      this._applyMeshWorldPosition(state.token.__threeMesh, start);
      this._updateSelectionIndicatorTransform(state.token);
    }
    this._setAnimation(state.token, clip, {
      force: true,
      fadeIn: contactBlendSeconds,
      fadeOut: contactBlendSeconds,
    });
    if (recovering) {
      data.actions[clip].paused = true;
      data.actions[clip].time = clipFrom;
      this._animationMixers.get(state.token)?.update(0);
      this._neutralizeRootMotion(state.token);
      alignSurfaceRecovery.call(this, state, state.surfaceClimb);
    }
  } else {
    const time = state.surfaceClimb.cycle ? state.surfaceClimb.cycle.clock % duration : clipFrom;
    this.syncSurfaceGripVisual(
      state.token,
      clip,
      time,
      state.surfaceClimb.gripHeight,
      short ? 0 : 0.18
    );
  }
}

function alignSurfaceRecovery(state, motion) {
  const { recoveryOffset, contactBlendSeconds } = motion;
  let weight = 1;
  if (recoveryOffset) {
    const progress = Math.min(1, motion.elapsed / contactBlendSeconds);
    weight = progress * progress * (3 - 2 * progress);
    if (recoveryOffset.heldRoot) {
      for (const { bone, basePosition } of this._rootBones.get(state.token))
        bone.position.y = basePosition.y + (bone.position.y - basePosition.y) * weight;
    }
    // Blend from the last mantle, not from the correction applied on the previous frame.
    state.mesh.userData.__ttSurfaceGripOffset = {
      x: recoveryOffset.horizontal.x ?? 0,
      z: recoveryOffset.horizontal.z ?? 0,
    };
    state.mesh.userData.__ttOpeningGripOffset = recoveryOffset.vertical;
    this._applyMeshWorldPosition(state.mesh, this.getTokenViewPosition(state.token));
  }
  this._alignLandingFootVisual(state.token, motion.landing, weight);
}

function advanceSurfaceClimb(state, delta) {
  let remaining = Math.max(0, delta);
  for (let transitions = 0; remaining > 1e-8 && transitions < 12; transitions++) {
    const motion = state.surfaceClimb;
    const job = this._movementRoutes.get(state.token);
    if (!motion || !job?.physicalClimb)
      throw new Error('The active physical climb has no approved route');
    const used = Math.min(remaining, Math.max(0, motion.duration - motion.elapsed));
    motion.elapsed += used;
    let ratio = motion.duration > 0 ? Math.min(1, motion.elapsed / motion.duration) : 1;
    if (motion.cycle) {
      const cycle = motion.cycle;
      cycle.clock = cycle.startClock + motion.elapsed;
      ratio =
        cycle.distance > 1e-8
          ? Math.min(
              1,
              Math.max(
                0,
                (wallHeightAtClock(cycle, cycle.clock) - cycle.startDistance) / cycle.distance
              )
            )
          : 1;
      job.climbCycle = { clip: motion.clip, clock: cycle.clock };
    }
    const completed = motion.elapsed >= motion.duration - 1e-8;
    if (completed) ratio = 1;
    const sample = motion.walking ? sampleWalkingSegment(motion.walking, motion.elapsed) : null;
    const point = sample?.world ?? this._lerp3(motion.start, motion.target, ratio);
    if (sample) {
      state.token.facingAngle = sample.facingAngle;
      this._applyOrientationImmediate(state.token, sample.facingAngle);
      this._setAnimationTimeScale(state.token, motion.clip, sample.timeScale);
    }
    this._syncTokenAndMeshWorld(state, point);
    this._applyTokenGridFromWorld(state.token, point);
    if (motion.recovering) {
      const data = this._tokenAnimationData.get(state.token);
      data.actions[motion.clip].time = motion.clipFrom + (motion.clipTo - motion.clipFrom) * ratio;
      this._animationMixers.get(state.token)?.update(0);
      this._neutralizeRootMotion(state.token);
    }
    if (motion.recovering) alignSurfaceRecovery.call(this, state, motion);
    else if (motion.groundMotion && (job.current.pose.kind === 'grip' || motion.fromGrip)) {
      const weight =
        motion.fromGrip && job.current.pose.kind === 'grip'
          ? 1
          : job.current.pose.kind === 'grip'
            ? ratio
            : 1 - ratio;
      this._setSurfaceGripVisualOffset(state.token, job.current.pose.grip || job.grip, weight);
      this._applyMeshWorldPosition(state.mesh, point);
      this._updateSelectionIndicatorTransform(state.token);
    } else if (!motion.groundMotion) {
      this.syncSurfaceGripVisual(
        state.token,
        motion.clip,
        motion.cycle
          ? motion.cycle.clock % motion.clipDuration
          : motion.clip === 'climb' || motion.clip === 'climbShort'
            ? motion.clipFrom + (motion.clipTo - motion.clipFrom) * ratio
            : motion.elapsed % motion.clipDuration,
        motion.gripHeight
      );
    }
    remaining -= used;
    if (!completed) return;
    completeSurfaceClimbPoint.call(this, state);
    if (state.phase !== 'surface-climb') return;
  }
  if (remaining > 1e-8 && state.phase === 'surface-climb')
    throw new Error('Physical climbing could not settle its animation waypoints');
}

function completeSurfaceClimbPoint(state) {
  const token = state.token;
  const job = this._movementRoutes.get(token);
  if (!job?.physicalClimb) throw new Error('The completed climb has no movement reservation');
  const point = job.current;
  this._syncTokenAndMeshWorld(state, point.world);
  this._applyTokenGridFromWorld(token, point.world);
  if (point.transient) {
    beginSurfaceClimbPoint.call(this, state, job);
    return;
  }
  if (point.pose.kind === 'grip') {
    token.surfaceHold = clone(point.pose.grip);
    state.phase = 'climb-hold';
    if (job.index === job.points.length || job.redirect) this.syncSurfaceGripVisual(token);
  } else {
    delete token.surfaceHold;
    this.clearOpeningHoldVisual(token);
    state.phase = 'idle';
    this._unlockTokenWorldAuthority(state);
    this._setAnimation(token, 'idle', { force: true, fadeIn: 0.1, fadeOut: 0.1 });
    this.syncProneState(token);
  }
  state.surfaceClimb = null;
  state.climbRecoverStartWorld = null;
  if (job.redirect) {
    point.cost = Math.min(
      job.plannedCost,
      job.distanceMetric === 'physical' ? point.cost : Math.ceil(point.cost / 5 - 1e-6) * 5
    );
    job.segmentCost = point.cost - job.spent;
  }
  this._commitPlannedMovementCost(job);
  this.recordStablePlacement(token);
  const character =
    token.characterSheetId &&
    this.gameManager.characterServices.library.get(token.characterSheetId);
  if (
    token.surfaceHold &&
    character &&
    this.gameManager.characterServices.library.rules.movementImpaired(character)
  ) {
    this._finishPlannedMovement(token);
    this.releaseOpeningHold(token);
    return;
  }
  if (this._applyMovementRedirect(token)) return;
  if (job.index < job.points.length) {
    beginSurfaceClimbPoint.call(this, state, job);
    return;
  }
  const remaining = Math.max(0, job.climbingBudget.groundAllowanceFeet - job.spent);
  const target = job.destination.surface;
  const continueGround =
    remaining > 1e-7 &&
    !token.surfaceHold &&
    !(job.fallFromEdge && getTokenConditions(token).includes('prone')) &&
    (!character || !this.gameManager.characterServices.library.rules.movementImpaired(character)) &&
    isFloorSurface(target) &&
    (Math.abs(target.point.y - token.world.y) * 5) / this.gameManager.spatial.tileWorldSize <=
      MAX_STEP_HEIGHT_FEET + 1e-7 &&
    Math.hypot(target.point.x - token.world.x, target.point.z - token.world.z) > 1e-7;
  job.continuing = continueGround;
  this._finishPlannedMovement(token);
  if (continueGround)
    this._requestPlannedMovement(
      token,
      { surface: target },
      { allowance: remaining, closest: true }
    );
  this._movementRangeDirty = true;
}

function finishSurfaceCatch(state) {
  state.fallRules = null;
  state.fallLandingPending = false;
  state.fallTrajectory = null;
  state.activeStep = null;
  state.stepFinalized = true;
  completeSurfaceClimbPoint.call(this, state);
}

function stopSurfaceClimb(state) {
  const token = state.token;
  const saved = this._savedPlacements.get(token)?.placement;
  if (!saved) throw new Error('The interrupted physical climb has no safe checkpoint');
  state.surfaceClimb = null;
  state.climbRecoverStartWorld = null;
  this.clearOpeningHoldVisual(token);
  delete token.surfaceHold;
  delete token.openingHold;
  if (saved.pose.kind === 'grip') token.surfaceHold = clone(saved.pose.grip);
  if (saved.pose.kind === 'ledge') token.openingHold = { openingId: saved.pose.openingId };
  this._syncTokenAndMeshWorld(state, { ...saved.pose.world });
  token.gridX = saved.gridX;
  token.gridY = saved.gridY;
  token.facingAngle = saved.facingAngle;
  this._applyOrientationImmediate(token, saved.facingAngle);
  state.phase = token.surfaceHold || token.openingHold ? 'climb-hold' : 'idle';
  this._finishPlannedMovement(token);
  if (token.surfaceHold) this.syncSurfaceGripVisual(token);
  else if (token.openingHold) this.syncOpeningHoldVisual(token);
  else {
    this._unlockTokenWorldAuthority(state);
    this._setAnimation(token, 'idle', { force: true, fadeIn: 0, fadeOut: 0 });
  }
  this._movementRangeDirty = true;
}

export function installSurfaceClimbMethods(prototype) {
  prototype.getSurfaceClimbGrip = surfaceClimbGrip;
  prototype.getSurfaceClimbOption = getSurfaceClimbOption;
  prototype._requestSurfaceClimb = requestSurfaceClimb;
  prototype._advanceSurfaceClimb = advanceSurfaceClimb;
  prototype._finishSurfaceCatch = finishSurfaceCatch;
  prototype._stopSurfaceClimb = stopSurfaceClimb;
  prototype.requestClimbToSurface = function (
    token,
    surface,
    { confirmGapDrops = false, avoidGapDrops = false, fallFromEdge = false } = {}
  ) {
    return this._requestPlannedMovement(token, {
      surface,
      confirmGapDrops,
      avoidGapDrops,
      fallFromEdge,
      surfaceClimb: true,
    });
  };
  prototype._openingClimbSurface = function (token, connectionId, targetPose) {
    const gm = this.gameManager,
      world = gm.campaignWorld;
    const grip =
      targetPose.grip ||
      world.openingSurfaceGrip(token.mapId, targetPose.world, connectionId, {
        mapId: gm.campaignMapId,
        geometry: gm.terrainEngine.geometry,
        creatureSize: token.creatureSize || 'medium',
      });
    const owner = world.getMap(grip.mapId),
      unit = owner.grid.tileWorldSize / 5;
    const contact = {
      x: grip.pointFeet.x * unit,
      y: grip.pointFeet.y * unit,
      z: grip.pointFeet.z * unit,
    };
    const point = world.toMapPosition(
      gm.campaignMapId,
      world.toCampaignPosition(owner.id, contact)
    );
    const outward = world.toMapPosition(
      gm.campaignMapId,
      world.toCampaignPosition(owner.id, {
        ...contact,
        x: contact.x + grip.normal.x * unit,
        z: contact.z + grip.normal.z * unit,
      })
    );
    const scale = 5 / gm.spatial.tileWorldSize;
    return {
      kind: 'wall',
      mapId: owner.id,
      gripOffsetFeet: grip.offsetFeet,
      point: {
        ...point,
        y:
          targetPose.world.y +
          (windowCreatureDimensions(token.creatureSize).height * gm.spatial.tileWorldSize) / 5,
      },
      normal: {
        x: Math.round((outward.x - point.x) * scale),
        y: 0,
        z: Math.round((outward.z - point.z) * scale),
      },
    };
  };
  prototype.getClimbTowardOpeningOption = function (token, connectionId, targetPose) {
    return this.getSurfaceClimbOption(
      token,
      this._openingClimbSurface(token, connectionId, targetPose)
    );
  };
  prototype.requestClimbTowardOpening = function (token, connectionId, targetPose) {
    return this.requestClimbToSurface(
      token,
      this._openingClimbSurface(token, connectionId, targetPose)
    );
  };
  prototype.getSurfaceDropOption = function (token) {
    const gm = this.gameManager,
      combat = gm.characterServices.combat;
    const moving = this._movementRoutes.get(token);
    const allowed =
      !!(token.openingHold || token.surfaceHold) &&
      token.mapId === gm.campaignMapId &&
      !gm.campaignViewBusy &&
      !gm.campaignMapFailure &&
      (!this.isMovementInProgress(token) || !!moving?.physicalClimb) &&
      !combat.isActionBusy(token) &&
      !gm.characterServices.library.isSaving &&
      (!combat.active || combat.activeToken === token);
    return {
      allowed,
      reason: allowed ? '' : 'Finish the current action and use this creature on its own turn',
    };
  };
  prototype.requestSurfaceDrop = function (token, surface) {
    const option = this.getSurfaceDropOption(token);
    if (!option.allowed) throw new Error(option.reason);
    if (this.isMovementInProgress(token))
      return this._queueMovementRedirect(token, {
        surface,
        dropHold: true,
        frameMapId: this.gameManager.campaignMapId,
      });
    const combat = this.gameManager.characterServices.combat;
    this.releaseOpeningHold(token);
    this._landingMovementRedirects ||= new Map();
    this._landingMovementRedirects.set(token, {
      destination: { surface, frameMapId: this.gameManager.campaignMapId },
      allowance: token.characterSheetId
        ? combat.active
          ? combat.movementAllowance(token)
          : combat.freeMovementAllowance(token)
        : null,
    });
  };
}
