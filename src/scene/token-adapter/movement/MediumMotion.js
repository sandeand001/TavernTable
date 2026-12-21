import {
  getTokenCharacterRecord,
  getTokenMovementSettings,
  getTokenTravelMode,
  setTokenTravelMode,
  facingAngleFromDirection,
} from '../../../entities/creatures/TokenMovement.js';
import { movementSpeeds } from '../../../rules/flight.js';
import { movementMetricFor } from '../../../entities/creatures/movement/movementRules.js';
import {
  createMediumMovementContext,
  planMediumTransition,
  planPhysicalMediumMovement,
  createPhysicalMediumRange,
} from '../../../entities/creatures/movement/physicalMediumMovement.js';
import { TOKEN_3D_MODELS } from '../../../config/token-adapter/MannequinConfig.js';
import { fitTokenIndicator } from '../CreatureIndicatorFootprint.js';

const epsilon = 1e-7;
const axes = ['x', 'y', 'z'];
const inFeet = (point, scale) =>
  Object.fromEntries(axes.map((axis) => [axis, point[axis] * scale]));
const inWorld = (point, scale) =>
  Object.fromEntries(axes.map((axis) => [axis, point[axis] / scale]));

function mediumBudget(token, mode) {
  const gm = this.gameManager,
    combat = gm.characterServices?.combat;
  if (combat && token.characterSheetId) return combat.specialMovementBudget(token, mode);
  const character = getTokenCharacterRecord(token) ?? {
    speed: getTokenMovementSettings(token).speed,
    swimSpeed: 0,
    burrowSpeed: 0,
  };
  const speeds = movementSpeeds(character);
  return {
    allowanceFeet: mode === 'swim' ? Math.max(speeds.ground, speeds.swim) : speeds.burrow,
    groundAllowanceFeet: speeds.ground,
    specialAllowanceFeet: speeds[mode],
  };
}

async function ensureMediumAnimations(token, mode) {
  if (!['swim', 'burrow'].includes(mode))
    throw new Error('Choose Swim or Burrow for animation loading');
  const data = this._tokenAnimationData.get(token);
  if (!data) throw new Error('Wait for the creature animations to finish loading');
  const keys = mode === 'swim' ? ['swimIdle', 'swim'] : ['proneLanding', 'prone', 'crawl'];
  for (const key of keys) {
    if (data.actions[key]) continue;
    const descriptor = data.animationsConfig[key] ?? TOKEN_3D_MODELS[token.type]?.animations[key];
    if (!descriptor) throw new Error(`The native ${key} animation is unavailable`);
    await this._ensureTokenAnimation(token, { ...descriptor, key });
  }
}

function assertMediumReady(token) {
  const gm = this.gameManager;
  if (!gm.placedTokens.includes(token))
    throw new Error('Place this creature before using movement media');
  if (gm.campaignWorld && token.mapId !== gm.campaignMapId)
    throw new Error('Focus this creature on its own map before changing medium');
  if (gm.campaignMapFailure || gm.campaignViewBusy || gm.sceneAutosave?.ready === false)
    throw new Error('Wait for the map and campaign to finish opening');
  if (this.isMovementInProgress(token) || this.isWallAttached(token) || token.bunk)
    throw new Error('Finish movement, leave furniture or release the wall before changing medium');
  if (movementMetricFor(gm) !== 'physical')
    throw new Error('Enable physical walking before using water or diggable earth');
}

function createMediumMarker(token, context) {
  const data = this._tokenAnimationData.get(token),
    mesh = token.__threeMesh;
  if (!data || !mesh) return;
  const underground = getTokenTravelMode(token) === 'burrow';
  if (underground && !data.mediumHiddenMeshes) {
    data.mediumHiddenMeshes = new Map();
    mesh.traverse((node) => {
      if (node.isMesh) {
        data.mediumHiddenMeshes.set(node, node.visible);
        node.visible = false;
      }
    });
  } else if (!underground && data.mediumHiddenMeshes) {
    for (const [node, visible] of data.mediumHiddenMeshes) node.visible = visible;
    delete data.mediumHiddenMeshes;
  }
  if (!underground) {
    if (data.mediumMarker) {
      data.mediumMarker.removeFromParent();
      data.mediumMarker.geometry.dispose();
      data.mediumMarker.material.dispose();
      delete data.mediumMarker;
    }
    return;
  }
  if (this.gameManager.playerInput && token.owned !== true) return;
  const three = this.gameManager.threeSceneManager.three;
  if (!data.mediumMarker) {
    const marker = new three.Mesh(
      new three.RingGeometry(0.15, 0.24, 24),
      new three.MeshBasicMaterial({
        color: 0xb98a52,
        side: three.DoubleSide,
        transparent: true,
        opacity: 0.9,
      })
    );
    marker.rotation.x = -Math.PI / 2;
    marker.userData.token = token;
    marker.name = 'BurrowMarker';
    mesh.add(marker);
    data.mediumMarker = marker;
  }
  const world = this.getTokenViewPosition(token);
  const ground = context.groundHeight(inFeet(world, context.scale)) / context.scale;
  if (!Number.isFinite(ground))
    throw new Error('The underground marker lost its native ground projection');
  data.mediumMarker.userData.surfaceY = ground + 0.012;
  this._positionBurrowMarker(token, world);
}

function positionBurrowMarker(token, world) {
  const marker = this._tokenAnimationData.get(token)?.mediumMarker;
  if (!marker) return;
  const mesh = token.__threeMesh;
  const point = world ?? this.getTokenViewPosition(token);
  mesh.worldToLocal(marker.position.set(point.x, marker.userData.surfaceY, point.z));
  fitTokenIndicator(marker, mesh, this.gameManager.spatial.tileWorldSize, true);
}

function syncMediumState(token) {
  const mode = getTokenTravelMode(token),
    data = this._tokenAnimationData.get(token);
  if (!data || this.isMovementInProgress(token)) return;
  if (!['swim', 'burrow'].includes(mode)) {
    if (data.mediumHiddenMeshes || data.mediumMarker) createMediumMarker.call(this, token, null);
    this.syncProneState(token);
    return;
  }
  const key = mode === 'swim' ? 'swimIdle' : 'prone';
  if (!data.actions[key])
    throw new Error('Wait for the native movement-medium pose to finish loading');
  this._setAnimation(token, key, { force: true, fadeIn: 0.2, fadeOut: 0.2 });
  this._neutralizeRootMotion(token);
  createMediumMarker.call(this, token, createMediumMovementContext(this.gameManager, token, mode));
  this._movementRangeDirty = true;
}

function beginMediumSegment(state, job) {
  const segment = job.plan.segments[job.index];
  if (!segment) throw new Error('The movement medium has no approved next segment');
  const data = this._tokenAnimationData.get(state.token);
  const speed = data.profile.walkSpeed / segment.costMultiplier;
  if (!Number.isFinite(speed) || speed <= 0)
    throw new Error('The medium animation has no legal movement pace');
  const from = inWorld(segment.from, job.context.scale),
    to = inWorld(segment.to, job.context.scale);
  job.current = { world: to };
  job.segmentStartWorld = from;
  job.segmentCost = segment.lengthFeet * segment.costMultiplier;
  job.segmentCharged = false;
  state.mediumMotion = {
    from,
    to,
    elapsed: 0,
    duration: Math.max(segment.lengthFeet / job.context.scale / speed, 0.001),
  };
  state.phase = 'medium';
  const dx = to.x - from.x,
    dz = to.z - from.z;
  if (Math.hypot(dx, dz) > 1e-8) {
    state.token.facingAngle = facingAngleFromDirection(dx, dz);
    this._applyOrientationImmediate(state.token, state.token.facingAngle);
  }
  this._setAnimation(state.token, job.mode === 'swim' ? 'swim' : 'crawl', {
    fadeIn: 0.2,
    fadeOut: 0.2,
  });
}

function finishMediumMotion(state, job, interrupted = false) {
  if (interrupted) job.spent = job.plannedCost;
  state.mediumMotion = null;
  state.phase = 'idle';
  state.pathActive = false;
  job.mediumTransition = false;
  setTokenTravelMode(state.token, interrupted ? job.mode : job.finalMode);
  this._finishPlannedMovement(state.token, interrupted);
  this._unlockTokenWorldAuthority(state);
  syncMediumState.call(this, state.token);
  this.recordStablePlacement(state.token);
  this._movementRangeDirty = true;
}

function advanceMediumMotion(state, delta) {
  const job = this._movementRoutes.get(state.token),
    motion = state.mediumMotion;
  if (!job?.medium || !motion)
    throw new Error('The native medium movement lost its approved route');
  motion.elapsed += delta;
  const progress = Math.min(1, motion.elapsed / motion.duration);
  const point = this._lerp3(motion.from, motion.to, progress);
  const previous = this.getTokenViewPosition(state.token);
  if (
    !job.mediumTransition &&
    !job.context.clearSegment(inFeet(previous, job.context.scale), inFeet(point, job.context.scale))
  )
    throw new Error('The medium route no longer has legal space or material');
  job.plannedCost = job.spent + job.segmentCost * progress;
  this._syncTokenAndMeshWorld(state, point);
  this._applyTokenGridFromWorld(state.token, point);
  createMediumMarker.call(this, state.token, job.context);
  if (job.stopRequested && !job.mediumTransition) {
    finishMediumMotion.call(this, state, job, true);
    return;
  }
  if (progress < 1) return;
  job.spent += job.segmentCost;
  job.segmentCharged = true;
  if (!job.mediumTransition) this.recordStablePlacement(state.token);
  job.index++;
  if (job.index < job.plan.segments.length) beginMediumSegment.call(this, state, job);
  else finishMediumMotion.call(this, state, job);
}

async function requestMediumAction(token, action, payload = {}) {
  assertMediumReady.call(this, token);
  const current = getTokenTravelMode(token);
  const mode = action === 'enter' ? payload.mode : current;
  if (!['swim', 'burrow'].includes(mode) || (action === 'enter' && current !== 'ground'))
    throw new Error('Leave flight, climbing or the current medium before entering another');
  await ensureMediumAnimations.call(this, token, mode);
  if (this.gameManager.playerInput)
    return this.gameManager.playerInput.requestMediumAction(token, action, payload);
  const context = createMediumMovementContext(this.gameManager, token, mode);
  const start = inFeet(this.getTokenViewPosition(token), context.scale);
  const budget = mediumBudget.call(this, token, mode);
  if (mode === 'burrow' && budget.specialAllowanceFeet <= 0)
    throw new Error('This creature has no remaining burrowing speed');
  let plan;
  if (action === 'enter' || action === 'exit')
    plan = planMediumTransition({ context, start, budget, exiting: action === 'exit' });
  else {
    let goal;
    if (action === 'move') goal = inFeet(payload.point, context.scale);
    else if (action === 'depth') {
      const top = context.media.surfaceHeight(
        start,
        mode,
        context.body.height,
        context.body.width / 2
      );
      if (top === null) throw new Error('The current movement medium has no valid surface');
      goal = {
        ...start,
        y:
          payload.surface === true
            ? top - (mode === 'swim' ? context.body.height / 2 : context.body.height) - epsilon
            : start.y + payload.feet,
      };
    } else throw new Error('Choose a supported movement-medium action');
    plan = planPhysicalMediumMovement({ context, start, goal, budget });
  }
  this.recordStablePlacement(token);
  const combat = this.gameManager.characterServices?.combat;
  const ticket =
    combat && token.characterSheetId && plan.costFeet > 0
      ? combat.beginConnectionMovement(token, plan.costFeet, mode)
      : null;
  const finalMode = action === 'exit' ? 'ground' : mode;
  setTokenTravelMode(token, mode);
  if (!plan.segments.length) {
    setTokenTravelMode(token, finalMode);
    syncMediumState.call(this, token);
    this.recordStablePlacement(token);
    this.gameManager.sceneAutosave?.changed('movement medium');
    await this.gameManager.sceneAutosave?.flush();
    return { cost: 0, mode: finalMode };
  }
  const job = {
    medium: true,
    mediumTransition: action === 'enter' || action === 'exit',
    mode,
    finalMode,
    context,
    plan,
    index: 0,
    spent: 0,
    plannedCost: 0,
    combat,
    combatMove: ticket,
    settings: { ...getTokenMovementSettings(token), speed: budget.allowanceFeet },
  };
  if (!job.mediumTransition) {
    job.physical = true;
    job.range = createPhysicalMediumRange(context, start, budget);
  }
  this._movementRoutes.set(token, job);
  const state = this._ensureMovementState(token);
  this._lockTokenWorldAuthority(state);
  beginMediumSegment.call(this, state, job);
  return { cost: plan.costFeet, mode: finalMode, goal: plan.endpoint };
}

export function installMediumMotionMethods(prototype) {
  prototype.getTokenMediumRange = function (token, allowance = Infinity) {
    const mode = getTokenTravelMode(token);
    if (this.gameManager.playerInput && mode === 'burrow') return null;
    const context = createMediumMovementContext(this.gameManager, token, mode);
    if (this.gameManager.playerInput && !context.media.regions.some(({ kind }) => kind === 'water'))
      return null;
    const publicBudget = this.gameManager.playerInput?.ownedToken(token).movement;
    const budget = publicBudget
      ? {
          allowanceFeet: publicBudget.remainingFeet,
          groundAllowanceFeet: publicBudget.groundAllowanceFeet,
          specialAllowanceFeet: publicBudget.specialAllowanceFeet,
        }
      : mediumBudget.call(this, token, mode);
    return createPhysicalMediumRange(
      context,
      inFeet(this.getTokenViewPosition(token), context.scale),
      {
        ...budget,
        allowanceFeet: Math.min(budget.allowanceFeet, allowance),
      }
    );
  };
  prototype._ensureMediumAnimations = ensureMediumAnimations;
  prototype._advanceMediumMotion = advanceMediumMotion;
  prototype._positionBurrowMarker = positionBurrowMarker;
  prototype.syncMediumState = syncMediumState;
  prototype._syncMediumVisual = function (token) {
    const mode = getTokenTravelMode(token);
    createMediumMarker.call(
      this,
      token,
      ['swim', 'burrow'].includes(mode)
        ? createMediumMovementContext(this.gameManager, token, mode)
        : null
    );
  };
  prototype.requestMediumAction = requestMediumAction;
  prototype.requestMoveInMedium = function (token, point) {
    return requestMediumAction.call(this, token, 'move', { point });
  };
  prototype.stopMediumMovement = function (token) {
    const job = this._movementRoutes.get(token);
    if (!job?.medium) throw new Error('This creature has no active medium movement');
    job.stopRequested = true;
    return { queued: job.mediumTransition };
  };
}
