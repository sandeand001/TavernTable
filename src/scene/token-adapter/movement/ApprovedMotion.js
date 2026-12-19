import { validateSavedPlacement, samePlacement } from '../SavedPlacements.js';
import { validatePlayerVisual } from '../../../campaigns/PlayerPublicProtocol.js';
import {
  FLIGHT_PACE_MULTIPLIER,
  FEET_PER_GRID_SQUARE,
} from '../../../config/TokenMovementConfig.js';
import { FALL_GRAVITY_FEET_PER_SECOND_SQUARED } from '../../../config/token-adapter/MannequinConfig.js';
import {
  facingAngleFromDirection,
  setTokenTravelMode,
} from '../../../entities/creatures/TokenMovement.js';
import { GameErrors } from '../../../utils/error/ErrorHandler.js';
import { navigationGeometry } from '../../../entities/creatures/movement/surfaceGeometry.js';
import {
  createWalkingSegment,
  sampleWalkingSegment,
  createApprovedWalkingSegment,
} from '../../../entities/creatures/movement/walkingPath.js';
import { createPhysicalMovementPlan } from '../../../entities/creatures/physicalMovementPath.js';
import { ladderVisualContact } from '../../../campaigns/CampaignLadderClimb.js';

const copy = (value) => JSON.parse(JSON.stringify(value));
const CONTINUATION_GRACE_SECONDS = 0.5;
const LIVE_CONTINUATION_TIMEOUT_SECONDS = 10;
const LIVE_GROUND_PLAYOUT_MARGIN_SECONDS = 0.2;
const MAX_PRESENTATION_FINGERPRINTS = 512;

function rememberProvisionalRoute(adapter, token, motion) {
  if (motion.completed !== false && motion.checkpointRevision === undefined) return;
  adapter._provisionalMovementRoutes ??= new WeakMap();
  const previous = adapter._provisionalMovementRoutes.get(token);
  const points = samePlacement(previous?.points.at(-1), motion.from)
    ? previous.points
    : [motion.from];
  adapter._provisionalMovementRoutes.set(token, {
    points: [...points, ...motion.route].slice(-MAX_PRESENTATION_FINGERPRINTS),
    expiresAt: performance.now() + LIVE_CONTINUATION_TIMEOUT_SECONDS * 1000,
    checkpointRevision: motion.checkpointRevision,
  });
}

function isLaggedMovementCheckpoint(token, canonical, sceneRevision) {
  const route = this._provisionalMovementRoutes?.get(token);
  if (!route) return false;
  const index = route.points.findLastIndex((point) => samePlacement(point, canonical));
  if (
    index < 0 ||
    index === route.points.length - 1 ||
    route.expiresAt <= performance.now() ||
    (route.checkpointRevision !== undefined && sceneRevision >= route.checkpointRevision)
  ) {
    this._provisionalMovementRoutes.delete(token);
    return false;
  }
  route.points = route.points.slice(index);
  return true;
}

function presentationFingerprint(motion) {
  if (typeof motion?.commandId !== 'string') return null;
  return JSON.stringify({
    commandId: motion.commandId,
    tokenId: motion.tokenId ?? null,
    from: motion.from,
    route: motion.route,
  });
}

function rememberPresentation(adapter, token, motion) {
  const fingerprint = presentationFingerprint(motion);
  if (!fingerprint) return { fingerprint: null, duplicate: false };
  adapter._approvedMovementFingerprints ??= new WeakMap();
  let fingerprints = adapter._approvedMovementFingerprints.get(token);
  if (!fingerprints) {
    fingerprints = new Set();
    adapter._approvedMovementFingerprints.set(token, fingerprints);
  }
  if (fingerprints.has(fingerprint)) return { fingerprint, duplicate: true };
  if (fingerprints.size >= MAX_PRESENTATION_FINGERPRINTS)
    fingerprints.delete(fingerprints.values().next().value);
  fingerprints.add(fingerprint);
  return { fingerprint, duplicate: false };
}

function forgetPresentation(adapter, token, fingerprint) {
  if (fingerprint) adapter._approvedMovementFingerprints?.get(token)?.delete(fingerprint);
}

function mapPoint(adapter, point, fromMapId, toMapId) {
  const world = adapter.gameManager.campaignWorld;
  return !world || fromMapId === toMapId
    ? { ...point }
    : world.toMapPosition(toMapId, world.toCampaignPosition(fromMapId, point));
}

function furniturePlan(adapter, token, motion) {
  const endpoint = motion.route.at(-1);
  if (endpoint.pose.kind !== 'ground' || (motion.kind && motion.kind !== 'walk')) return null;
  const mapId = adapter.gameManager.campaignMapId;
  const point = mapPoint(adapter, endpoint.pose.world, endpoint.mapId, mapId);
  const bunk = endpoint.pose.bunk
    ? {
        ...endpoint.pose.bunk,
        world: mapPoint(adapter, endpoint.pose.bunk.world, endpoint.mapId, mapId),
      }
    : null;
  const target = adapter._findDestinationFurniture(
    token,
    {
      surface: { point, normal: { x: 0, y: 1, z: 0 } },
      ...(bunk ? { bunk } : {}),
    },
    { exact: true }
  );
  if (!target) return null;
  return (async () => {
    const metrics = await adapter._prepareFurniturePose(token, target.kind);
    await adapter._prepareFurnitureTransitions(token, target.kind, metrics, target);
    const previous = motion.route.at(-2) ?? motion.from;
    const approach = adapter._furnitureApproach(
      token,
      target,
      mapPoint(adapter, previous.pose.world, previous.mapId, mapId)
    );
    return {
      ...approach,
      world: { ...endpoint.pose.world },
      nativeWorld: mapPoint(adapter, approach.startWorld, mapId, endpoint.mapId),
    };
  })();
}

function beginSegment(adapter, job) {
  const target = job.route[job.index];
  const token = job.state.token;
  if (job.previousFurniturePhysical) {
    delete token.__threeMesh.userData.__ttFurnitureOffset;
    adapter._syncTokenAndMeshWorld(job.state, job.previousFurniturePhysical);
    delete job.previousFurniturePhysical;
  }
  const start = { ...token.world };
  const world = adapter.gameManager.campaignWorld;
  const targetWorld = job.furnitureApproaches?.get(job.index)?.nativeWorld ?? target.pose.world;
  // Separate locations have unrelated origins. Keep the actor at the threshold
  // until the waypoint switches maps instead of walking the offset between them.
  job.locationTransfer =
    target.mapId !== token.mapId && world?.sharesLocation(token.mapId, target.mapId) === false;
  const endpoint = job.locationTransfer
    ? start
    : mapPoint(adapter, targetWorld, target.mapId, token.mapId);
  const data = adapter._tokenAnimationData.get(token);
  const dx = endpoint.x - start.x;
  const dy = endpoint.y - start.y;
  const dz = endpoint.z - start.z;
  const direction =
    Math.hypot(dx, dz) > 1e-6 &&
    Math.cos(facingAngleFromDirection(dx, dz) - target.facingAngle) < -1e-6
      ? -1
      : 1;
  if (!job.stepOff) adapter._syncMovementVariant(job.state, direction, { force: true });
  job.falling = job.kind === 'fall' && dy < -1e-6;
  const flying = !job.falling && (job.sourceKind === 'flight' || target.pose.kind === 'flight');
  const climbing =
    !job.falling &&
    !flying &&
    (['wall', 'ledge', 'grip'].includes(job.sourceKind) ||
      ['wall', 'ledge', 'grip'].includes(target.pose.kind) ||
      (job.kind === 'traverse' && Math.abs(dy) > 1e-6));
  const grip =
    target.pose.kind === 'grip'
      ? target.pose.grip
      : job.sourcePose.kind === 'grip'
        ? job.sourcePose.grip
        : null;
  job.ladderVisual = grip?.connectionId
    ? ladderVisualContact(world, grip.connectionId, {
        mapId: adapter.gameManager.campaignMapId,
        geometry: adapter.gameManager.terrainEngine.geometry,
      })
    : null;
  const medium = ['swim', 'burrow'].includes(job.kind);
  const key = medium
    ? job.kind === 'swim'
      ? 'swim'
      : 'crawl'
    : job.falling
      ? 'fallLoop'
      : flying
        ? Math.hypot(dx, dz) > 1e-6
          ? 'fly'
          : 'hover'
        : climbing
          ? dy < 0
            ? 'climbWallDown'
            : 'climbWall'
          : job.stepOff
            ? 'walk'
            : job.state.loopActionKey;
  // The host may have committed Prone already, but the approach to a step-off is upright.
  const speed =
    medium || job.stepOff
      ? data.profile.walkSpeed / (target.pace ?? 1)
      : job.state.activeSpeed * (flying ? FLIGHT_PACE_MULTIPLIER : 1);
  if (!(speed > 0) || !Number.isFinite(speed) || !data?.actions[key])
    throw new Error('The approved movement animation is not available');
  const walking =
    job.kind === 'walk' &&
    job.sourceKind === 'ground' &&
    target.pose.kind === 'ground' &&
    target.mapId === token.mapId &&
    Math.abs(dy) < 1e-6 &&
    Math.hypot(dx, dz) > 1e-6 &&
    adapter.gameManager.terrainEngine &&
    (!world || token.mapId === adapter.gameManager.campaignMapId);
  job.walkingSegment = walking
    ? target.trajectory
      ? createApprovedWalkingSegment(
          createPhysicalMovementPlan({
            segments: [
              {
                kind: target.trajectory.kind,
                from: {
                  x: (start.x * 5) / adapter.gameManager.spatial.tileWorldSize,
                  y: (start.y * 5) / adapter.gameManager.spatial.tileWorldSize,
                  z: (start.z * 5) / adapter.gameManager.spatial.tileWorldSize,
                },
                to: {
                  x: (endpoint.x * 5) / adapter.gameManager.spatial.tileWorldSize,
                  y: (endpoint.y * 5) / adapter.gameManager.spatial.tileWorldSize,
                  z: (endpoint.z * 5) / adapter.gameManager.spatial.tileWorldSize,
                },
                ...(target.trajectory.kind === 'cubic'
                  ? Object.fromEntries(
                      ['control1', 'control2'].map((key) => {
                        const control = mapPoint(
                          adapter,
                          target.trajectory[key],
                          target.mapId,
                          token.mapId
                        );
                        return [
                          key,
                          {
                            x: (control.x * 5) / adapter.gameManager.spatial.tileWorldSize,
                            y: (control.y * 5) / adapter.gameManager.spatial.tileWorldSize,
                            z: (control.z * 5) / adapter.gameManager.spatial.tileWorldSize,
                          },
                        ];
                      })
                    )
                  : {}),
                stopState: { kind: 'ground', mapId: token.mapId },
              },
            ],
            allowanceFeet: Number.MAX_SAFE_INTEGER,
            startState: { kind: 'ground', mapId: token.mapId },
          }).segments[0],
          {
            feetPerWorld: 5 / adapter.gameManager.spatial.tileWorldSize,
            speed,
            incomingDirection: { x: Math.cos(token.facingAngle), z: -Math.sin(token.facingAngle) },
          }
        )
      : createWalkingSegment(start, endpoint, {
          geometry: (job.walkingGeometry ??= navigationGeometry(adapter.gameManager)),
          feetPerWorld: FEET_PER_GRID_SQUARE / adapter.gameManager.spatial.tileWorldSize,
          speed,
          incomingDirection: job.walkingDirection,
        })
    : null;
  job.walkingDirection = job.walkingSegment?.direction ?? null;
  job.walkingFacingOffset = direction < 0 ? Math.PI : 0;
  job.animationKey = key;
  const gravity =
    (FALL_GRAVITY_FEET_PER_SECOND_SQUARED * adapter.gameManager.spatial.tileWorldSize) /
    FEET_PER_GRID_SQUARE;
  const duration = Math.max(
    job.falling ? Math.sqrt((2 * Math.abs(dy)) / gravity) : Math.hypot(dx, dy, dz) / speed,
    1e-6
  );
  // Build a small timing reserve while already moving, without ever extrapolating past a waypoint.
  const pad =
    job.provisional &&
    job.index === 0 &&
    job.route.length === 1 &&
    job.kind === 'walk' &&
    job.sourceKind === 'ground' &&
    target.pose.kind === 'ground' &&
    target.mapId === token.mapId &&
    Math.abs(dy) < 1e-6
      ? Math.min(LIVE_GROUND_PLAYOUT_MARGIN_SECONDS, duration / 2)
      : 0;
  job.duration = (job.walkingSegment?.duration ?? duration) + pad;
  if (!Number.isFinite(job.duration)) throw new Error('The approved movement duration is invalid');
  const sample = job.walkingSegment ? sampleWalkingSegment(job.walkingSegment, 0) : null;
  const timeScale = sample
    ? sample.timeScale * (job.walkingSegment.duration / job.duration)
    : duration / job.duration;
  setTokenTravelMode(token, medium ? job.kind : flying || job.falling ? 'fly' : 'ground');
  if (medium) adapter._syncMediumVisual(token);
  if (data.current !== key)
    adapter._setAnimation(token, key, { force: true, fadeIn: 0.2, fadeOut: 0.2, timeScale });
  adapter._setAnimationTimeScale(token, key, timeScale);
  const groundFacing = sample
    ? sample.facingAngle + job.walkingFacingOffset
    : job.kind === 'walk' &&
        job.sourceKind === 'ground' &&
        target.pose.kind === 'ground' &&
        Math.hypot(dx, dz) > 1e-6
      ? facingAngleFromDirection(dx, dz) + (direction < 0 ? Math.PI : 0)
      : target.facingAngle;
  adapter._applyOrientationImmediate(token, groundFacing);
  job.start = start;
  job.target = { ...endpoint };
  job.elapsed = 0;
}

function canContinueApprovedMovement(token, motion) {
  const job = this._approvedMovements?.get(token);
  const endpoint = job?.route.at(-1);
  return Boolean(
    job &&
    motion?.from &&
    samePlacement(endpoint, motion.from) &&
    Number.isFinite(endpoint?.facingAngle) &&
    Number.isFinite(motion.from?.facingAngle) &&
    Math.abs(this._normalizeAngle(endpoint.facingAngle - motion.from.facingAngle)) < 1e-6
  );
}

function appendApprovedMovement(adapter, token, motion, furniture = null) {
  const active = adapter._approvedMovements?.get(token);
  if (!active || !adapter.canContinueApprovedMovement(token, motion))
    throw new Error('Finish the existing approved movement presentation first');
  const waiting = active.waitingForContinuation !== null;
  active.route.push(...copy(motion.route));
  active.furnitureArrival = furniture;
  if (furniture) {
    active.furnitureApproaches ??= new Map();
    active.furnitureApproaches.set(active.route.length - 1, furniture);
  }
  const data = adapter._tokenAnimationData.get(token);
  if (data) data.furnitureArrival = null;
  if (motion.kind) {
    active.kind = motion.kind;
    active.stepOff = motion.stepOff === true;
  }
  active.continuing = motion.continuing === true;
  active.holdUntilFinish ||= motion.holdUntilFinish === true;
  if (waiting && active.index < active.route.length) {
    active.waitingForContinuation = null;
    beginSegment(adapter, active);
  }
  rememberProvisionalRoute(adapter, token, motion);
  return active.done;
}

function reconcileApprovedMovement(token, placement) {
  const job = this._approvedMovements?.get(token);
  const endpoint = job?.route.at(-1);
  if (
    !job ||
    !Number.isFinite(placement?.facingAngle) ||
    !endpoint ||
    !samePlacement(endpoint, placement)
  )
    return false;
  endpoint.facingAngle = placement.facingAngle;
  return true;
}

function retainApprovedMovementCheckpoint(token, placement) {
  if (
    !this._approvedMovements?.has(token) &&
    !this._approvedMovementRequests?.has(token) &&
    !this._restoringApprovedMovements?.has(token)
  )
    return false;
  this._approvedMovementCheckpoints ??= new WeakMap();
  this._approvedMovementCheckpoints.set(token, copy(placement));
  return true;
}

function getApprovedMovementCheckpoint(token) {
  return this._approvedMovementCheckpoints?.get(token);
}

async function playApprovedMovement(token, motion) {
  if (!this.gameManager.placedTokens.includes(token))
    throw new Error('The approved moving creature is not in this view');
  if (!motion?.from || !Array.isArray(motion.route) || !motion.route.length)
    throw new Error('Approved movement requires an explicit origin and route');
  for (const point of [motion.from, ...motion.route]) {
    validateSavedPlacement(point);
    if (
      typeof point.mapId !== 'string' ||
      !Number.isInteger(point.gridX) ||
      !Number.isInteger(point.gridY)
    )
      throw new Error('The approved movement presentation requires map-local waypoints');
    this.gameManager.campaignWorld?.getMap(point.mapId);
  }
  motion = copy(motion);
  const remembered = rememberPresentation(this, token, motion);
  if (remembered.duplicate) return { completed: false, reason: 'duplicate-presentation' };
  this._approvedMovements ??= new Map();
  this._approvedMovementRequests ??= new Map();
  const active = this._approvedMovements.get(token);
  if (active) {
    try {
      const preparing = furniturePlan(this, token, motion);
      const furniture = preparing ? await preparing : null;
      if (this._approvedMovements.get(token) !== active) {
        forgetPresentation(this, token, remembered.fingerprint);
        return this.playApprovedMovement(token, motion);
      }
      return appendApprovedMovement(this, token, motion, furniture);
    } catch (error) {
      forgetPresentation(this, token, remembered.fingerprint);
      throw error;
    }
  }
  const pendingRequest = this._approvedMovementRequests.get(token);
  if (pendingRequest) {
    let resolve;
    let reject;
    const completion = new Promise((accepted, failed) => {
      resolve = accepted;
      reject = failed;
    });
    const queued = { motion, resolve, reject, handled: false };
    pendingRequest.queue.push(queued);
    const ready = await pendingRequest.ready;
    if (!ready) {
      forgetPresentation(this, token, remembered.fingerprint);
      return { completed: false, reason: 'presentation-replaced' };
    }
    if (queued.handled) return completion;
    return this.playApprovedMovement(token, motion);
  }
  let ready;
  const request = {
    ready: new Promise((resolve) => {
      ready = resolve;
    }),
    queue: [],
  };
  request.readyResolve = ready;
  this._approvedMovementRequests.set(token, request);
  const replaced = () => this._approvedMovementRequests.get(token) !== request;
  const cancelled = { completed: false, reason: 'presentation-replaced' };
  try {
    await token.__threeMeshPromise;
    const currentFurniture = this._getManualAnimationState(token)?.furniturePlacement;
    const preparing = furniturePlan(this, token, motion);
    const furniture = preparing ? await preparing : null;
    let departure = null;
    const departureMapId = token.mapId;
    if (currentFurniture) {
      const metrics = await this._prepareFurniturePose(token, currentFurniture.target.kind);
      await this._prepareFurnitureTransitions(
        token,
        currentFurniture.target.kind,
        metrics,
        currentFurniture.target
      );
      if (replaced()) {
        forgetPresentation(this, token, remembered.fingerprint);
        return cancelled;
      }
      const completed = await this.leaveFurniture(token, {
        destination:
          motion.route.length === 1 && furniture
            ? furniture.startWorld
            : mapPoint(
                this,
                motion.route[0].pose.world,
                motion.route[0].mapId,
                this.gameManager.campaignMapId
              ),
      });
      if (completed) departure = this._resolveTokenWorldPosition(token);
      else {
        request.readyResolve(false);
        forgetPresentation(this, token, remembered.fingerprint);
        return cancelled;
      }
    }
    if (replaced()) {
      forgetPresentation(this, token, remembered.fingerprint);
      return cancelled;
    }
    if (!this.gameManager.placedTokens.includes(token))
      throw new Error('The approved moving creature was removed while its model loaded');
    const data = this._tokenAnimationData.get(token);
    if (!data?.actions.walk || !data.profile)
      throw new Error('Wait for the creature locomotion animations to finish loading');
    if ([motion.from, ...motion.route].some((point) => point.pose.kind === 'flight'))
      await this._ensureFlightAnimations(token);
    if (['swim', 'burrow'].includes(motion.kind))
      await this._ensureMediumAnimations(token, motion.kind);
    if (replaced()) {
      forgetPresentation(this, token, remembered.fingerprint);
      return cancelled;
    }
    if (
      !this.gameManager.placedTokens.includes(token) ||
      this._tokenAnimationData.get(token) !== data
    )
      throw new Error('The approved moving creature changed while its animations loaded');
    this._clearManualAnimationRevert(token);
    this._clearManualAnimationState(token);
    const state = this._ensureMovementState(token);
    state.phase = 'approved-walk';
    state.pathActive = true;
    state.pathSpeedMode = token.movementSettings?.mode;
    state.pathMovementType = token.movementSettings?.type;
    state.forwardKeys.clear();
    state.backwardKeys.clear();
    token.mapId = motion.from.mapId;
    token.gridX = motion.from.gridX;
    token.gridY = motion.from.gridY;
    this._syncTokenAndMeshWorld(
      state,
      departure
        ? mapPoint(this, departure, departureMapId, motion.from.mapId)
        : { ...motion.from.pose.world }
    );
    this._lockTokenWorldAuthority(state);
    let resolve;
    let reject;
    const done = new Promise((accepted, failed) => {
      resolve = accepted;
      reject = failed;
    });
    const job = {
      state,
      kind: motion.kind || 'walk',
      stepOff: motion.stepOff === true,
      sourceKind: motion.from.pose.kind,
      sourcePose: copy(motion.from.pose),
      route: copy(motion.route),
      index: 0,
      resolve,
      reject,
      done,
      provisional: motion.completed === false,
      continuing: motion.continuing === true,
      holdUntilFinish: motion.holdUntilFinish === true,
      waitingForContinuation: null,
      finishing: false,
      furnitureArrival: furniture,
      furnitureApproaches: furniture ? new Map([[motion.route.length - 1, furniture]]) : new Map(),
    };
    this._approvedMovements.set(token, job);
    try {
      beginSegment(this, job);
    } catch (error) {
      this._approvedMovements.delete(token);
      state.phase = 'idle';
      state.pathActive = false;
      this._unlockTokenWorldAuthority(state);
      request.readyResolve(false);
      throw error;
    }
    rememberProvisionalRoute(this, token, motion);
    request.job = job;
    for (const queued of request.queue) {
      try {
        const preparing = furniturePlan(this, token, queued.motion);
        const nextFurniture = preparing ? await preparing : null;
        if (this._approvedMovements.get(token) === job)
          queued.resolve(appendApprovedMovement(this, token, queued.motion, nextFurniture));
        else {
          forgetPresentation(this, token, presentationFingerprint(queued.motion));
          queued.resolve(this.playApprovedMovement(token, queued.motion));
        }
      } catch (error) {
        queued.reject(error);
        forgetPresentation(this, token, presentationFingerprint(queued.motion));
      }
      queued.handled = true;
    }
    request.readyResolve(true);
    return done;
  } catch (error) {
    forgetPresentation(this, token, remembered.fingerprint);
    if (!replaced()) this._approvedMovementCheckpoints?.delete(token);
    request.readyResolve(false);
    throw error;
  } finally {
    if (!replaced()) this._approvedMovementRequests.delete(token);
  }
}

async function finishMovement(adapter, token, job) {
  if (job.finishing || adapter._approvedMovements.get(token) !== job) return;
  job.finishing = true;
  adapter._approvedMovements.delete(token);
  const request = adapter._approvedMovementRequests?.get(token);
  if (request?.job === job) adapter._approvedMovementRequests.delete(token);
  job.state.phase = 'idle';
  job.state.pathActive = false;
  adapter._unlockTokenWorldAuthority(job.state);
  const placement = job.route.at(-1);
  const provisional = adapter._provisionalMovementRoutes?.get(token);
  if (provisional && samePlacement(provisional.points.at(-1), placement))
    provisional.expiresAt = performance.now() + LIVE_CONTINUATION_TIMEOUT_SECONDS * 1000;
  adapter._setAnimation(token, placement.pose.kind === 'flight' ? 'hover' : 'idle', {
    force: true,
    fadeIn: 0.2,
    fadeOut: 0.2,
  });
  adapter._restoringApprovedMovements ??= new WeakSet();
  adapter._restoringApprovedMovements.add(token);
  try {
    await adapter.restoreStablePlacement(token, placement, {
      animateFurniture: Boolean(job.furnitureArrival),
    });
  } finally {
    adapter._restoringApprovedMovements.delete(token);
    adapter._approvedMovementCheckpoints?.delete(token);
  }
  job.resolve({ completed: true });
}

function finishApprovedMovement(token, placement) {
  const job = this._approvedMovements?.get(token);
  if (!job || !samePlacement(job.route.at(-1), placement)) return false;
  job.continuing = false;
  job.holdUntilFinish = false;
  if (job.waitingForContinuation !== null) {
    job.waitingForContinuation = null;
    void finishMovement(this, token, job).catch((error) => {
      job.reject(error);
      GameErrors.rendering(error, {
        component: 'ApprovedMotion',
        operation: 'finish-live',
        tokenId: token.id,
      });
    });
  }
  return true;
}

function advanceApprovedMovement(delta) {
  if (!Number.isFinite(delta) || delta < 0) throw new Error('Movement frame time is invalid');
  if (!delta || !this._approvedMovements?.size) return;
  for (const [token, job] of this._approvedMovements) {
    try {
      if (!this.gameManager.placedTokens.includes(token))
        throw new Error('The approved moving creature is no longer visible');
      if (job.waitingForContinuation !== null) {
        job.waitingForContinuation += delta;
        const timeout = job.continuing
          ? LIVE_CONTINUATION_TIMEOUT_SECONDS
          : CONTINUATION_GRACE_SECONDS;
        if (!job.holdUntilFinish && job.waitingForContinuation >= timeout)
          void finishMovement(this, token, job).catch((error) => {
            job.reject(error);
            GameErrors.rendering(error, {
              component: 'ApprovedMotion',
              operation: 'finish',
              tokenId: token.id,
            });
          });
        continue;
      }
      let remaining = delta;
      while (remaining > 0) {
        const elapsed = Math.min(remaining, job.duration - job.elapsed);
        job.elapsed += elapsed;
        remaining -= elapsed;
        const progress = Math.min(1, job.elapsed / job.duration);
        const sample = job.walkingSegment
          ? sampleWalkingSegment(job.walkingSegment, progress * job.walkingSegment.duration)
          : null;
        const position = sample?.world ?? this._lerp3(job.start, job.target, progress);
        if (sample) {
          this._applyOrientationImmediate(token, sample.facingAngle + job.walkingFacingOffset);
          this._setAnimationTimeScale(
            token,
            job.animationKey,
            sample.timeScale * (job.walkingSegment.duration / job.duration)
          );
        }
        if (job.falling) position.y = job.start.y + (job.target.y - job.start.y) * progress ** 2;
        this._syncTokenAndMeshWorld(job.state, position);
        this._applyTokenGridFromWorld(token, token.world);
        const target = job.route[job.index];
        const fromGrip = job.sourcePose.kind === 'grip' ? job.sourcePose.grip : null;
        const toGrip = target.pose.kind === 'grip' ? target.pose.grip : null;
        if (fromGrip || toGrip) {
          const weight = fromGrip && toGrip ? 1 : toGrip ? progress : 1 - progress;
          this._setSurfaceGripVisualOffset(token, toGrip || fromGrip, weight);
          this._applyMeshWorldPosition(job.state.mesh, position);
          this._updateSelectionIndicatorTransform(token);
        }
        if (job.ladderVisual) {
          this._neutralizeRootMotion(token);
          token.__threeMesh.updateMatrixWorld(true);
          this._alignLadderVisual(token, job.ladderVisual);
        }
        if (progress < 1) break;
        const furniture = job.furnitureApproaches?.get(job.index);
        if (furniture) {
          const actual = this.getTokenViewPosition(token);
          const canonical = mapPoint(
            this,
            target.pose.world,
            target.mapId,
            this.gameManager.campaignMapId
          );
          token.__threeMesh.userData.__ttFurnitureOffset = {
            x: actual.x - canonical.x,
            y: actual.y - canonical.y,
            z: actual.z - canonical.z,
          };
          const data = this._tokenAnimationData.get(token);
          if (job.index === job.route.length - 1) data.furnitureArrival = furniture;
          job.previousFurniturePhysical = mapPoint(this, position, token.mapId, target.mapId);
        }
        job.index++;
        token.mapId = target.mapId;
        token.gridX = target.gridX;
        token.gridY = target.gridY;
        token.facingAngle = target.facingAngle;
        setTokenTravelMode(
          token,
          target.pose.kind === 'flight'
            ? 'fly'
            : ['swim', 'burrow'].includes(target.pose.kind)
              ? target.pose.kind
              : 'ground'
        );
        this._syncMediumVisual(token);
        token.world = { ...target.pose.world };
        job.sourceKind = target.pose.kind;
        job.sourcePose = target.pose;
        if (job.locationTransfer) token.__threeMesh.visible = this.isTokenProjectionVisible(token);
        if (token.__threeMesh.visible) {
          this._positionMesh(token.__threeMesh, token);
          this._applyOrientationImmediate(token, target.facingAngle);
        }
        if (job.index === job.route.length) {
          if (job.continuing) {
            job.waitingForContinuation = 0;
            this._setAnimation(token, token.flightActive ? 'hover' : 'idle', {
              force: true,
              fadeIn: 0.12,
              fadeOut: 0.12,
            });
          } else {
            void finishMovement(this, token, job).catch((error) => {
              job.reject(error);
              GameErrors.rendering(error, {
                component: 'ApprovedMotion',
                operation: 'finish',
                tokenId: token.id,
              });
            });
          }
          break;
        }
        beginSegment(this, job);
      }
    } catch (error) {
      this.cancelApprovedMovement(token, error);
      GameErrors.rendering(error, {
        component: 'ApprovedMotion',
        operation: 'animate',
        tokenId: token.id,
      });
    }
  }
}

async function playApprovedVisual(token, entry, flow) {
  validatePlayerVisual(entry);
  if (!this.gameManager.placedTokens.includes(token) || entry.tokenId !== token.id)
    throw new Error('The approved visual action does not match this current creature');
  const starting = this._playingSeriesVisuals?.get(entry.commandId);
  if (starting) {
    await starting;
    return { completed: false, reason: 'duplicate-presentation' };
  }
  this._playedVisuals ??= new Set();
  if (this._playedVisuals.has(entry.commandId))
    return { completed: false, reason: 'duplicate-presentation' };
  const current = { ...token, mapId: token.mapId ?? 'map-main' };
  if (
    !samePlacement(current, entry.placement) &&
    !(entry.from && samePlacement(current, entry.from))
  )
    throw new Error('The approved visual action does not match this current placement');
  this._playedVisuals.add(entry.commandId);
  while (this._playedVisuals.size > 256)
    this._playedVisuals.delete(this._playedVisuals.values().next().value);
  const playback = (async () => {
    try {
      await token.__threeMeshPromise;
      if (!this.gameManager.placedTokens.includes(token))
        return { completed: false, reason: 'presentation-replaced' };
      if (entry.from) {
        const state = this._ensureMovementState(token);
        this._syncTokenAndMeshWorld(state, { ...entry.from.pose.world });
        token.facingAngle = entry.from.facingAngle;
        this._applyOrientationImmediate(token, entry.from.facingAngle);
      }
      const completed = await this.playTokenAction(token, entry.actionId, {
        animationKey: entry.animationKey,
        approved: true,
        ...(entry.contact ? { contact: entry.contact } : {}),
        ...(entry.defence ? { defence: entry.defence } : {}),
        ...(entry.resolution ? { resolution: entry.resolution } : {}),
        ...(entry.missiles ? { missiles: entry.missiles } : {}),
        ...(entry.spellImpact ? { spellImpact: entry.spellImpact } : {}),
        ...(entry.from ? { approvedDestination: entry.placement } : {}),
        ...(entry.attackSeries ? { waitForFinish: true } : {}),
        ...(flow ? { flow } : {}),
      });
      if (completed === false) return { completed: false, reason: 'presentation-replaced' };
      return { completed: true };
    } catch (error) {
      this._playedVisuals.delete(entry.commandId);
      throw error;
    }
  })();
  if (!entry.attackSeries) return playback;
  // The host updates and command receipt may carry the same strike concurrently.
  this._playingSeriesVisuals ??= new Map();
  this._playingSeriesVisuals.set(entry.commandId, playback);
  try {
    return await playback;
  } finally {
    this._playingSeriesVisuals.delete(entry.commandId);
  }
}

function cancelApprovedMovement(token, error = null) {
  this._provisionalMovementRoutes?.delete(token);
  this._approvedMovementCheckpoints?.delete(token);
  const request = this._approvedMovementRequests?.get(token);
  if (request) {
    request.readyResolve(false);
    this._approvedMovementRequests.delete(token);
  }
  const job = this._approvedMovements?.get(token);
  if (!job) return;
  this._approvedMovements.delete(token);
  job.state.phase = 'idle';
  job.state.pathActive = false;
  this._unlockTokenWorldAuthority(job.state);
  if (token.__threeMesh?.userData?.__ttSurfaceGripOffset) {
    this._setSurfaceGripVisualOffset(token, token.surfaceHold);
    if (token.mapId === this.gameManager.campaignMapId) {
      this._applyMeshWorldPosition(token.__threeMesh, token.world);
      this._updateSelectionIndicatorTransform(token);
    }
  }
  if (error) job.reject(error);
  else job.resolve({ completed: false, reason: 'presentation-replaced' });
}

export function installApprovedMotionMethods(prototype) {
  prototype.isLaggedMovementCheckpoint = isLaggedMovementCheckpoint;
  prototype.canContinueApprovedMovement = canContinueApprovedMovement;
  prototype.reconcileApprovedMovement = reconcileApprovedMovement;
  prototype.retainApprovedMovementCheckpoint = retainApprovedMovementCheckpoint;
  prototype.getApprovedMovementCheckpoint = getApprovedMovementCheckpoint;
  prototype.playApprovedVisual = playApprovedVisual;
  prototype.playApprovedMovement = playApprovedMovement;
  prototype.advanceApprovedMovement = advanceApprovedMovement;
  prototype.finishApprovedMovement = finishApprovedMovement;
  prototype.cancelApprovedMovement = cancelApprovedMovement;
}
