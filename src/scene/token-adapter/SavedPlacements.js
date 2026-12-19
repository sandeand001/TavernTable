import {
  getTokenMovementSettings,
  getTokenBodyDimensions,
  getTokenTravelMode,
  setTokenTravelMode,
  facingAngleFromDirection,
} from '../../entities/creatures/TokenMovement.js';
import { TOKEN_WORLD_LOCK_PROP } from '../../config/token-adapter/MannequinConfig.js';
import { validGripReference } from '../../campaigns/CampaignSurfaceClimb.js';
import { sameBunk, validBunk } from '../../entities/creatures/BunkOccupancy.js';
import { physicalTrajectory } from '../../entities/creatures/movement/physicalSurfaceMovement.js';
import { movementMetricFor } from '../../entities/creatures/movement/movementRules.js';
import { createMediumMovementContext } from '../../entities/creatures/movement/physicalMediumMovement.js';

const clone = (value) => JSON.parse(JSON.stringify(value));
const invalidPlacement = (message) =>
  Object.assign(new Error(message), { code: 'invalid-saved-placement' });
const VECTOR_KEYS = [
  'low',
  'high',
  'foot',
  'ledge',
  'mantleStart',
  'recover',
  'stageStart',
  'stageTarget',
];
const NUMBER_KEYS = [
  'wallDuration',
  'wallHeight',
  'mantleDuration',
  'recoverDuration',
  'cursorY',
  'startY',
  'targetY',
  'entryCost',
  'costPerWorldUnit',
  'direction',
  'loopDirection',
  'loopClock',
  'loopOriginY',
  'stageTime',
];

export class SceneNotReadyError extends Error {}

export function campaignLandingForSupport(
  world,
  token,
  support,
  { includeCurrentMap = false } = {}
) {
  if (!world || !support || (!includeCurrentMap && support.mapId === token.mapId)) return null;
  const map = world.getMap(support.mapId),
    source = world.getMap(token.mapId);
  return {
    mapId: support.mapId,
    ...(support.shaftColumns ? { shaftColumns: support.shaftColumns } : {}),
    placement: {
      gridX: Math.floor(support.world.x / map.grid.tileWorldSize),
      gridY: Math.floor(support.world.z / map.grid.tileWorldSize),
      facingAngle: token.facingAngle + ((map.quarterTurns - source.quarterTurns) * Math.PI) / 2,
      pose: { kind: 'ground', world: support.world, surfaceId: support.surfaceId },
    },
  };
}

export function validateSavedPlacement(placement) {
  const pose = placement?.pose;
  const finiteVector = (vector) =>
    vector && ['x', 'y', 'z'].every((axis) => Number.isFinite(vector[axis]));
  if (
    !finiteVector(pose?.world) ||
    !Number.isFinite(placement.facingAngle) ||
    !['ground', 'wall', 'flight', 'ledge', 'grip', 'swim', 'burrow'].includes(pose.kind)
  )
    throw invalidPlacement('The saved creature placement is invalid');
  if (pose.kind === 'grip' && !validGripReference(pose.grip))
    throw invalidPlacement('The saved physical wall grip is invalid');
  if (pose.bunk !== undefined && (pose.kind !== 'ground' || !validBunk(pose.bunk)))
    throw invalidPlacement('The saved upper/lower bunk assignment is invalid');
  if (
    pose.kind === 'ledge' &&
    (typeof pose.openingId !== 'string' ||
      !/^[a-zA-Z0-9][a-zA-Z0-9:._-]{0,299}$/.test(pose.openingId))
  )
    throw invalidPlacement('The saved opening ledge reference is invalid');
  if (pose.kind === 'wall') {
    const saved = pose.wall;
    if (
      !saved ||
      VECTOR_KEYS.slice(0, 6).some((key) => !finiteVector(saved[key])) ||
      VECTOR_KEYS.some((key) => saved[key] && !finiteVector(saved[key])) ||
      NUMBER_KEYS.some((key) => !Number.isFinite(saved[key])) ||
      saved.wallDuration <= 0 ||
      saved.wallHeight <= 0 ||
      saved.loopClock < 0 ||
      saved.holding !== true ||
      saved.stage !== 'surface' ||
      saved.destination !== 'hold' ||
      !['climbWall', 'climbWallDown'].includes(saved.loopClip) ||
      !['climbWall', 'climbWallDown', 'ledgeHang'].includes(saved.clip)
    ) {
      throw invalidPlacement('The saved stable wall/ledge placement is invalid');
    }
  }
}

export function samePlacement(left, right) {
  const a = left?.pose?.world || left?.world;
  const b = right?.pose?.world || right?.world;
  const firstBunk = left?.pose?.bunk ?? left?.bunk;
  const secondBunk = right?.pose?.bunk ?? right?.bunk;
  return Boolean(
    a &&
    b &&
    left.mapId === right.mapId &&
    left.gridX === right.gridX &&
    left.gridY === right.gridY &&
    (!left.pose || !right.pose || left.pose.kind === right.pose.kind) &&
    ((!firstBunk && !secondBunk) || sameBunk(firstBunk, secondBunk)) &&
    ['x', 'y', 'z'].every((axis) => Math.abs(a[axis] - b[axis]) < 1e-6)
  );
}

export function sceneActorPlacement(scene, actor) {
  return {
    mapId: scene.version === 3 ? actor.mapId : 'map-main',
    gridX: actor.gridX,
    gridY: actor.gridY,
    facingAngle: actor.facingAngle,
    pose: actor.pose,
  };
}

export function combatTargetMatchesScene(scene, visual) {
  if (visual.missiles?.some(({ tokenId }) => !scene.creatures.some(({ id }) => id === tokenId)))
    return false;
  if (
    visual.spellImpact?.cues.some((cue) => {
      const actor = scene.creatures.find(({ id }) => id === cue.targetId);
      if (!actor) return true;
      const target = sceneActorPlacement(scene, actor);
      return (
        target.mapId !== cue.mapId ||
        target.pose.kind !== 'ground' ||
        Math.abs(cue.facingAngle - target.facingAngle) >= 1e-6 ||
        ['x', 'y', 'z'].some((axis) => Math.abs(cue.origin[axis] - target.pose.world[axis]) >= 1e-6)
      );
    })
  )
    return false;
  const targetId = visual.resolution?.targetId;
  if (!targetId) return true;
  const target = scene.creatures.find((actor) => actor.id === targetId);
  if (!target) return false;
  const contact = visual.contact ?? visual.defence;
  if (!contact) return true;
  const placement = sceneActorPlacement(scene, target);
  return (
    contact.targetId === target.id &&
    contact.mapId === placement.mapId &&
    placement.pose.kind === 'ground' &&
    Math.abs(contact.facingAngle - placement.facingAngle) < 1e-6 &&
    ['x', 'y', 'z'].every(
      (axis) => Math.abs(contact.origin[axis] - placement.pose.world[axis]) < 1e-6
    )
  );
}

export function receiptVisualPresentation(commandId, receipt, scene) {
  if (receipt.visualDeferred) return null;
  const response = receipt.kind === 'action.use' ? receipt.attackResponse : null;
  const visual =
    response?.visual ??
    (receipt.kind === 'emote'
      ? { actionId: receipt.actionId, animationKey: receipt.animationKey }
      : receipt.kind === 'action.use'
        ? receipt.visual
        : null);
  if (!visual || visual.resolution?.result === 'pending') return null;
  const tokenId = response?.tokenId ?? receipt.tokenId;
  const actor = scene.creatures.find(({ id }) => id === tokenId);
  if (!actor) throw new Error('The visual presentation has no committed creature');
  return {
    commandId: visual.spellImpact?.castId ?? commandId,
    tokenId,
    kind: 'emote',
    ...visual,
    ...(receipt.from ? { from: receipt.from } : {}),
    placement: sceneActorPlacement(scene, actor),
  };
}

export function receiptPresentations(commandId, receipt, scene) {
  const entries = [...(receipt.attackVisuals ?? [])];
  if (receipt.spellVisual) entries.push(receipt.spellVisual);
  if (receipt.motion)
    entries.push({
      commandId,
      tokenId: receipt.tokenId,
      kind: receipt.kind,
      motion: receipt.motion,
      ...(receipt.costFeet === undefined ? {} : { costFeet: receipt.costFeet }),
      ...(receipt.budget === undefined ? {} : { budget: receipt.budget }),
    });
  const visual = receiptVisualPresentation(commandId, receipt, scene);
  if (visual) entries.push(visual);
  const rolls =
    receipt.kind === 'spell.save'
      ? []
      : receipt.rolls?.length
        ? receipt.rolls
        : receipt.roll
          ? [receipt.roll]
          : [];
  if (rolls.length)
    entries.push({ commandId, tokenId: receipt.tokenId, kind: 'dice', rolls: clone(rolls) });
  return entries;
}

export function coalesceMovementPresentations(presentations) {
  const unique = new Map(
    presentations.map((entry) => [
      `${entry.sceneRevision}:${entry.tokenId}:${entry.commandId}:${entry.kind}`,
      entry,
    ])
  );
  const actors = new Map();
  const visuals = [];
  for (const entry of [...unique.values()].sort((a, b) => a.sceneRevision - b.sceneRevision)) {
    if (entry.kind === 'emote' || entry.kind === 'dice') {
      visuals.push(entry);
      continue;
    }
    const previous = actors.get(entry.tokenId);
    if (
      previous &&
      previous.motion.kind === entry.motion.kind &&
      previous.motion.route.length + entry.motion.route.length <= 10000 &&
      samePlacement(previous.motion.route.at(-1), entry.motion.from)
    ) {
      const combined = {
        ...entry,
        motion: {
          ...entry.motion,
          from: previous.motion.from,
          route: [...previous.motion.route, ...entry.motion.route],
        },
      };
      if (previous.costFeet !== undefined && entry.costFeet !== undefined)
        combined.costFeet = previous.costFeet + entry.costFeet;
      else delete combined.costFeet;
      actors.set(entry.tokenId, combined);
    } else actors.set(entry.tokenId, entry);
  }
  return [...actors.values(), ...visuals].sort((a, b) => a.sceneRevision - b.sceneRevision);
}

function currentPlacement(adapter, token) {
  const state = adapter._movementStates.get(token);
  const motion = state?.wallMotion;
  const world = adapter._resolveTokenWorldPosition(token);
  if (!world || ![world.x, world.y, world.z].every(Number.isFinite)) {
    throw new Error('Creature position is not available for saving');
  }
  const placement = {
    gridX: token.gridX,
    gridY: token.gridY,
    facingAngle: token.facingAngle ?? 0,
    pose: {
      kind: getTokenTravelMode(token) === 'fly' ? 'flight' : getTokenTravelMode(token),
      world: { ...world },
    },
  };
  if (token.bunk && !token.flightActive) placement.pose.bunk = clone(token.bunk);
  if (
    !motion?.holding &&
    (adapter.gameManager.campaignWorld || adapter.gameManager.terrainEngine?.geometry.hasVolumes)
  ) {
    const gm = adapter.gameManager;
    const tileWorldSize =
      gm.campaignWorld && token.mapId !== gm.campaignMapId
        ? gm.campaignWorld.getMap(token.mapId).grid.tileWorldSize
        : gm.spatial.tileWorldSize;
    if (!Number.isFinite(tileWorldSize) || tileWorldSize <= 0)
      throw new Error('Creature placement requires a valid physical grid scale');
    placement.gridX = Math.floor(world.x / tileWorldSize);
    placement.gridY = Math.floor(world.z / tileWorldSize);
  }
  if (token.surfaceHold) {
    placement.pose = { kind: 'grip', world: { ...world }, grip: clone(token.surfaceHold) };
    return placement;
  }
  if (token.openingHold) {
    placement.pose = {
      kind: 'ledge',
      world: { ...world },
      openingId: token.openingHold.openingId,
    };
    return placement;
  }
  const gm = adapter.gameManager;
  const sourceMap =
    gm.campaignWorld && token.mapId !== gm.campaignMapId
      ? gm.campaignWorld.getMap(token.mapId)
      : null;
  const geometry = sourceMap
    ? gm.campaignWorld.getMapGeometry(sourceMap.id)
    : gm.terrainEngine?.geometry;
  if (getTokenTravelMode(token) === 'ground' && !motion?.holding && geometry?.hasVolumes) {
    const scale = 5 / (sourceMap?.grid.tileWorldSize ?? gm.spatial.tileWorldSize);
    const support = gm.campaignWorld
      ? gm.campaignWorld.findLocalSupport(token.mapId, world, {
          ...(sourceMap ? {} : { geometry }),
          clearanceFeet: getTokenBodyDimensions(token).height,
        })
      : geometry.findSupport(world.x * scale, world.z * scale, {
          belowFeet: world.y * scale + 1e-5,
          clearanceFeet: getTokenBodyDimensions(token).height,
        });
    if (!support || Math.abs(support.heightFeet - world.y * scale) > 1e-4) {
      throw new SceneNotReadyError('Waiting for the creature to reach a supported floor');
    }
    placement.pose.surfaceId = support.id;
  }
  if (motion?.holding) {
    const wall = {
      face: { id: motion.face.id, low: { ...motion.face.low }, high: { ...motion.face.high } },
      loopClip: motion.loopClip,
      clip: motion.clip,
      holding: true,
      destination: 'hold',
      stage: 'surface',
    };
    for (const key of VECTOR_KEYS) if (motion[key]) wall[key] = { ...motion[key] };
    for (const key of NUMBER_KEYS) wall[key] = motion[key];
    placement.pose = { kind: 'wall', world: { ...world }, wall };
  }
  return placement;
}

function checkpointCost(adapter, token, placement) {
  const job = adapter._movementRoutes.get(token);
  if (!job) return { job: null, spent: 0 };
  if (job.segmentCharged) return { job, spent: job.spent };
  if (adapter._movementStates.get(token)?.phase === 'fall-resolve') {
    return { job, spent: adapter._getFallMovementCost(job) };
  }
  if (placement.pose.kind === 'wall') return { job, spent: job.spent + (job.segmentCost || 0) };
  const start = job.segmentStartWorld;
  const cell = job.current;
  if (!start || !cell || cell.kind === 'wall') return { job, spent: job.spent };
  const target =
    cell.world ||
    adapter.gameManager.spatial.gridToWorld(cell.gridX + 0.5, cell.gridY + 0.5, cell.height);
  const distance = Math.hypot(target.x - start.x, target.y - start.y, target.z - start.z);
  const world = placement.pose.world;
  const travelled = Math.hypot(world.x - start.x, world.y - start.y, world.z - start.z);
  const ratio = distance > 1e-8 ? Math.min(1, travelled / distance) : 1;
  return { job, spent: job.spent + (job.segmentCost || 0) * ratio };
}

function recordStablePlacement(token) {
  if (token?.presentationOnly === true) return false;
  if (this._movementRoutes.get(token)?.mediumTransition) return false;
  const state = this._movementStates.get(token);
  if (
    this._isManualMotionInProgress(token) ||
    (state?.wallMotion && !state.wallMotion.holding) ||
    (state &&
      !['idle', 'walk', 'start', 'stop', 'climb-hold', 'medium'].includes(state.phase) &&
      !(state.phase === 'fall-resolve' && state.stepFinalized))
  )
    return false;
  const placement = currentPlacement(this, token);
  this._savedPlacements ||= new Map();
  const previous = this._savedPlacements.get(token);
  const checkpoint = {
    mapId: token.mapId ?? this.gameManager.campaignMapId ?? 'map-main',
    placement,
    ...checkpointCost(this, token, placement),
  };
  const presentationControlled =
    this._approvedMovements?.has(token) || this._restoringApprovedMovements?.has(token) === true;
  this._savedPlacements.set(token, checkpoint);
  if (!presentationControlled) {
    if (!this._getManualAnimationState(token)?.coverPlacement)
      recordSharedPlacement(this, token, previous, checkpoint);
    recordSharedActorPatch(this, token, previous, checkpoint);
    if (
      !previous ||
      JSON.stringify(previous.placement) !== JSON.stringify(placement) ||
      previous.spent !== checkpoint.spent
    )
      this.gameManager.sceneAutosave?.changed('movement checkpoint');
  }
  return true;
}

function recordSharedActorPatch(adapter, token, previous, checkpoint) {
  const autosave = adapter.gameManager.sceneAutosave;
  const library = autosave?.library;
  const store = library?.store;
  if (
    !previous ||
    !autosave?.ready ||
    (store?.storageInfo?.kind !== 'host' &&
      store?.wantsSharedPresentations?.(library.campaign.id) !== true)
  )
    return;
  if (
    previous.mapId === checkpoint.mapId &&
    JSON.stringify(previous.placement) === JSON.stringify(checkpoint.placement)
  )
    return;
  adapter._sharedActorPatches ??= new Map();
  const pending = adapter._sharedActorPatches.get(token);
  const placement = { mapId: checkpoint.mapId, ...clone(checkpoint.placement) };
  if (pending) pending.placement = placement;
  else
    adapter._sharedActorPatches.set(token, {
      tokenId: token.id,
      from: { mapId: previous.mapId ?? checkpoint.mapId, ...clone(previous.placement) },
      placement,
    });
}

function getSharedActorPatches(scene) {
  const result = [];
  for (const [token, patch] of this._sharedActorPatches || []) {
    const actor = scene.creatures.find(({ id }) => id === token.id);
    if (!actor || !samePlacement(patch.placement, sceneActorPlacement(scene, actor))) {
      this._sharedActorPatches.delete(token);
      continue;
    }
    result.push(clone({ ...patch, tokenId: actor.id }));
  }
  return result;
}

function recordSharedPlacement(adapter, token, previous, checkpoint) {
  const autosave = adapter.gameManager.sceneAutosave;
  const library = autosave?.library;
  const store = library?.store;
  if (
    store?.storageInfo?.kind !== 'host' &&
    store?.wantsSharedPresentations?.(library.campaign.id) !== true
  ) {
    adapter._sharedMovementPresentations?.delete(token);
    adapter._sharedVisualPresentations?.delete(token);
    return;
  }
  if (
    !previous ||
    !autosave?.ready ||
    adapter.gameManager.campaignViewBusy ||
    adapter._approvedMovements?.has(token)
  )
    return;
  const from = {
    mapId: previous.mapId ?? checkpoint.mapId,
    ...clone(previous.placement),
  };
  const next = { mapId: checkpoint.mapId, ...clone(checkpoint.placement) };
  if (samePlacement(from, next)) return;
  adapter._sharedMovementPresentations ??= new Map();
  let pending = adapter._sharedMovementPresentations.get(token);
  let newPresentationId;
  if (!pending) {
    newPresentationId =
      adapter._liveMovementJourneys?.get(token)?.commandId || globalThis.crypto.randomUUID();
    pending = {
      commandId: newPresentationId,
      tokenId: token.id,
      kind: 'move',
      motion: { kind: 'walk', completed: true, from, route: [] },
    };
    adapter._sharedMovementPresentations.set(token, pending);
  }
  pending.motion.route.push(next);
  if (from.pose.kind === 'flight' || next.pose.kind === 'flight') pending.motion.kind = 'fly';
  if (
    from.mapId !== next.mapId ||
    [from.pose.kind, next.pose.kind].some((kind) => ['wall', 'ledge', 'grip'].includes(kind))
  )
    pending.motion.kind = 'traverse';
  if (adapter._movementStates.get(token)?.phase === 'fall-resolve') pending.motion.kind = 'fall';
  publishStableSharedMovement(adapter, token, from, next, pending.motion.kind, newPresentationId);
}

function recordSharedVisual(
  token,
  {
    actionId,
    animationKey,
    cover,
    contact,
    defence,
    resolution,
    attackSeriesId,
    combo,
    missiles,
    spellImpact,
  }
) {
  const autosave = this.gameManager.sceneAutosave;
  const library = autosave?.library;
  const spell =
    spellImpact ||
    (contact ?? defence)?.projectile === 'bolt' ||
    (actionId === 'combat-cast-touch' && (contact || defence));
  if (
    !autosave?.ready ||
    (library?.store?.wantsSharedPresentations?.(library.campaign.id) !== true &&
      !(spell && library?.store?.storageInfo?.kind === 'host'))
  )
    return;
  const placement = this.getStablePlacement(token);
  const from = { mapId: token.mapId ?? 'map-main', ...clone(placement) };
  this._sharedVisualPresentations ??= new Map();
  this._sharedVisualPresentations.set(attackSeriesId ?? spellImpact?.castId ?? token, {
    commandId: attackSeriesId ?? spellImpact?.castId ?? globalThis.crypto.randomUUID(),
    tokenId: token.id,
    kind: 'emote',
    actionId,
    animationKey,
    ...(attackSeriesId ? { attackSeries: true } : {}),
    ...(combo ? { combo } : {}),
    ...(contact ? { contact: clone(contact) } : {}),
    ...(defence ? { defence: clone(defence) } : {}),
    ...(resolution ? { resolution: clone(resolution) } : {}),
    ...(missiles ? { missiles: clone(missiles) } : {}),
    ...(spellImpact ? { spellImpact: clone(spellImpact) } : {}),
    placement: cover
      ? {
          ...clone(from),
          facingAngle: cover.finalFacing,
          pose: { ...clone(from.pose), world: { ...cover.goal } },
        }
      : from,
    ...(cover ? { from } : {}),
  });
  while (this._sharedVisualPresentations.size > 256)
    this._sharedVisualPresentations.delete(this._sharedVisualPresentations.keys().next().value);
  autosave.changed('visual action');
}

function canPublishSharedMovement(adapter) {
  const autosave = adapter.gameManager.sceneAutosave;
  const store = autosave?.library.store;
  return !!(
    autosave?.ready &&
    !autosave.closed &&
    typeof store?.publishLivePresentations === 'function' &&
    (store?.storageInfo?.kind === 'host' ||
      store?.wantsSharedPresentations?.(autosave.library.campaign.id) === true)
  );
}

function liveMovementOrigin(adapter, token, placement) {
  const origin = clone(placement);
  const previous = adapter._sharedMovementPresentations
    ?.get(token)
    ?.motion.route.findLast((point) => samePlacement(point, origin));
  const pending = adapter._sharedActorPatches?.get(token)?.from;
  // An unsaved in-place turn must not replace the host's last known facing.
  const source = previous || (pending && samePlacement(pending, origin) ? pending : null);
  if (source) origin.facingAngle = source.facingAngle;
  return origin;
}

function publishPlannedSharedMovement(
  token,
  goal,
  { kind = 'ground', surfaceId = null, travelMode = kind === 'flight' ? 'fly' : 'walk' } = {}
) {
  if (
    !canPublishSharedMovement(this) ||
    !goal?.world ||
    ![goal.world.x, goal.world.y, goal.world.z].every(Number.isFinite)
  )
    return false;
  const saved = this._savedPlacements?.get(token);
  if (!saved?.placement) return false;
  this._liveMovementJourneys ??= new Map();
  let journey = this._liveMovementJourneys.get(token);
  const origin =
    journey?.endpoint ||
    liveMovementOrigin(this, token, {
      mapId: saved.mapId ?? token.mapId ?? this.gameManager.campaignMapId ?? 'map-main',
      ...clone(saved.placement),
    });
  // Keep live lookahead within the next safe redirection point.
  const job = this._movementRoutes.get(token);
  const publishedSurfaceId =
    job?.physical && !this.gameManager.terrainEngine.geometry.hasVolumes ? null : surfaceId;
  const checkpoint =
    kind === 'ground' && !job?.physical
      ? this._nextGroundMovementCheckpoint(token, origin.pose.world, { advance: true })
      : null;
  const furniture = job?.furnitureArrival;
  let target = checkpoint?.flat ? checkpoint : goal;
  const terminalFurniture =
    furniture &&
    Math.hypot(
      target.world.x - furniture.startWorld.x,
      target.world.y - furniture.startWorld.y,
      target.world.z - furniture.startWorld.z
    ) <= 1e-4;
  const approachWorld = terminalFurniture ? { ...target.world } : null;
  if (terminalFurniture) {
    const grid = this.gameManager.spatial.worldToGrid(furniture.world.x, furniture.world.z);
    target = { ...target, ...grid, world: furniture.world };
  }
  const destination = {
    mapId: target.mapId ?? token.mapId ?? this.gameManager.campaignMapId ?? 'map-main',
    gridX: target.gridX,
    gridY: target.gridY,
    facingAngle: origin.facingAngle,
    pose: {
      kind,
      world: { ...target.world },
      ...(publishedSurfaceId ? { surfaceId: publishedSurfaceId } : {}),
      ...(terminalFurniture && job.bunkDestination ? { bunk: clone(job.bunkDestination) } : {}),
    },
    ...(target.physicalSegment
      ? {
          trajectory: physicalTrajectory(
            target.physicalSegment,
            5 / this.gameManager.spatial.tileWorldSize
          ),
        }
      : {}),
  };
  const dx = destination.pose.world.x - origin.pose.world.x;
  const dz = destination.pose.world.z - origin.pose.world.z;
  const horizontal = Math.hypot(dx, dz) > 1e-6;
  if (
    !horizontal &&
    (travelMode !== 'fly' || Math.abs(destination.pose.world.y - origin.pose.world.y) <= 1e-6) &&
    !terminalFurniture &&
    !job?.furnitureDeparture
  )
    return false;
  const walkingStart = job?.segmentStartWorld;
  if (travelMode !== 'fly' || horizontal)
    destination.facingAngle =
      walkingStart && (terminalFurniture || job.furnitureDeparture)
        ? facingAngleFromDirection(goal.world.x - walkingStart.x, goal.world.z - walkingStart.z)
        : facingAngleFromDirection(dx, dz);
  if (target.physicalSegment?.kind === 'cubic') {
    const segment = target.physicalSegment;
    destination.facingAngle = facingAngleFromDirection(
      segment.to.x - segment.control2.x,
      segment.to.z - segment.control2.z
    );
  }
  if (
    terminalFurniture &&
    samePlacement(origin, destination) &&
    Math.abs(origin.facingAngle - destination.facingAngle) <= 1e-6
  )
    return false;
  const route = [];
  if (!journey && job?.furnitureDeparture) {
    const departure = job.furnitureDeparture;
    const grid = this.gameManager.spatial.worldToGrid(departure.world.x, departure.world.z);
    route.push({
      mapId: origin.mapId,
      ...grid,
      facingAngle: departure.facingAngle,
      pose: {
        kind: 'ground',
        world: { ...departure.world },
        ...(origin.pose.surfaceId ? { surfaceId: origin.pose.surfaceId } : {}),
      },
    });
  }
  if (approachWorld) {
    const grid = this.gameManager.spatial.worldToGrid(approachWorld.x, approachWorld.z);
    route.push({
      ...destination,
      ...grid,
      pose: {
        kind,
        world: approachWorld,
        ...(publishedSurfaceId ? { surfaceId: publishedSurfaceId } : {}),
      },
    });
  }
  route.push(destination);
  if (!journey) {
    journey = { commandId: globalThis.crypto.randomUUID(), endpoint: origin };
    this._liveMovementJourneys.set(token, journey);
  }
  const current = { mapId: saved.mapId, ...clone(saved.placement) };
  const turn =
    samePlacement(origin, current) && Math.abs(origin.facingAngle - current.facingAngle) > 1e-6
      ? [{ ...clone(origin), facingAngle: current.facingAngle }]
      : [];
  const presentation = {
    commandId: journey.commandId,
    tokenId: token.id,
    kind: 'move',
    motion: {
      kind: travelMode,
      completed: false,
      continuing: true,
      from: clone(origin),
      route: [...turn, ...clone(route)],
    },
  };
  journey.planned = true;
  journey.endpoint = clone(destination);
  delete journey.endpoint.trajectory;
  this.gameManager.sceneAutosave.publishLivePresentation(presentation);
  return true;
}

function advanceSharedMovementForecast(adapter, state) {
  const token = state.token;
  const journey = adapter._liveMovementJourneys?.get(token);
  const job = adapter._movementRoutes.get(token);
  if (!journey?.planned || !state.pathActive || !state.pathGoal?.world || job?.redirect) return;
  const world = token.world;
  const goal = state.pathGoal.world;
  const reachedFurniture = () =>
    job.furnitureArrival &&
    ['x', 'y', 'z'].every(
      (axis) =>
        Math.abs(journey.endpoint.pose.world[axis] - job.furnitureArrival.world[axis]) <= 1e-4
    );
  while (journey.planned && !reachedFurniture()) {
    const endpoint = journey.endpoint.pose.world;
    const dx = goal.x - endpoint.x;
    const dz = goal.z - endpoint.z;
    if (
      Math.hypot(dx, dz) <= 1e-6 ||
      (world.x - endpoint.x) * dx + (world.z - endpoint.z) * dz < -1e-8
    )
      return;
    if (!adapter.publishPlannedSharedMovement(token, state.pathGoal)) return;
  }
}

function publishStableSharedMovement(adapter, token, from, next, kind, newPresentationId) {
  if (!canPublishSharedMovement(adapter)) return false;
  adapter._liveMovementJourneys ??= new Map();
  let journey = adapter._liveMovementJourneys.get(token);
  if (journey && samePlacement(journey.endpoint, next)) {
    journey.planned = false;
    return false;
  }
  if (journey?.planned) return false;
  if (!journey) {
    journey = {
      // The pending save can still contain a previous, finished live journey.
      commandId: newPresentationId ?? globalThis.crypto.randomUUID(),
      endpoint: liveMovementOrigin(adapter, token, from),
    };
    adapter._liveMovementJourneys.set(token, journey);
  }
  const presentation = {
    commandId: journey.commandId,
    tokenId: token.id,
    kind: 'move',
    motion: {
      kind,
      completed: false,
      continuing: true,
      from: clone(journey.endpoint),
      route: [clone(next)],
    },
  };
  journey.endpoint = clone(next);
  adapter.gameManager.sceneAutosave.publishLivePresentation(presentation);
  return true;
}

function publishSharedMovementFinish(token) {
  if (!canPublishSharedMovement(this)) return false;
  const journey = this._liveMovementJourneys?.get(token);
  if (!journey) return false;
  this.gameManager.sceneAutosave.publishLivePresentation({
    commandId: globalThis.crypto.randomUUID(),
    tokenId: token.id,
    kind: 'move-finish',
    placement: clone(journey.endpoint),
  });
  this._liveMovementJourneys.delete(token);
  return true;
}

function getSharedPresentations(scene, { placements = null } = {}) {
  const result = [];
  const stagedTokens = new Set();
  for (const token of this.gameManager.placedTokens) {
    if (!placements?.has(token.id)) continue;
    const actor = scene.creatures.find(({ id }) => id === token.id);
    const saved = this._savedPlacements?.get(token);
    if (!actor || !saved) throw new Error('The staged movement has no safe actor checkpoint');
    stagedTokens.add(token);
    const pending = this._sharedMovementPresentations?.get(token);
    const from = {
      mapId: saved.mapId ?? token.mapId ?? 'map-main',
      ...clone(saved.placement),
    };
    const placement = clone(sceneActorPlacement(scene, actor));
    if (!pending && samePlacement(from, placement)) continue;
    const captured = pending
      ? clone(pending)
      : {
          commandId: this._liveMovementJourneys?.get(token)?.commandId || crypto.randomUUID(),
          tokenId: token.id,
          kind: 'move',
          motion: { kind: 'fall', completed: true, from, route: [] },
        };
    if (!samePlacement(captured.motion.route.at(-1) ?? captured.motion.from, placement))
      captured.motion.route.push(placement);
    const job = this._movementRoutes.get(token);
    captured.motion.continuing = Boolean(job && (job.index < job.points.length || job.redirect));
    result.push(captured);
  }
  for (const [token, pending] of this._sharedMovementPresentations || []) {
    if (stagedTokens.has(token)) continue;
    const actor = scene.creatures.find(({ id }) => id === token.id);
    if (!actor) {
      this._sharedMovementPresentations.delete(token);
      continue;
    }
    const placement = clone(sceneActorPlacement(scene, actor));
    const index = pending.motion.route.findLastIndex((point) => samePlacement(point, placement));
    if (index < 0) continue;
    const captured = clone(pending);
    captured.motion.route = captured.motion.route.slice(0, index + 1);
    captured.motion.route[index] = placement;
    captured.motion.continuing = this._movementRoutes?.has(token) === true;
    result.push(captured);
  }
  for (const [key, entry] of this._sharedVisualPresentations || []) {
    const actor = scene.creatures.find((actor) => actor.id === entry.tokenId);
    if (
      !actor ||
      !samePlacement(entry.placement, sceneActorPlacement(scene, actor)) ||
      !combatTargetMatchesScene(scene, entry)
    ) {
      this._sharedVisualPresentations.delete(key);
      continue;
    }
    result.push(clone(entry));
  }
  return result;
}

function acknowledgeSharedPresentations(
  presentations = [],
  { scene = null, stagedTokenIds = [] } = {}
) {
  for (const [token, entry] of this._sharedVisualPresentations || [])
    if (presentations.some((captured) => captured.commandId === entry.commandId))
      this._sharedVisualPresentations.delete(token);
  for (const [token, pending] of this._sharedMovementPresentations || []) {
    const captured = presentations.find(({ commandId }) => commandId === pending.commandId);
    if (!captured) continue;
    pending.motion.route = pending.motion.route.slice(captured.motion.route.length);
    if (!pending.motion.route.length) this._sharedMovementPresentations.delete(token);
    else {
      pending.commandId = globalThis.crypto.randomUUID();
      pending.motion.from = clone(captured.motion.route.at(-1));
    }
  }
  for (const token of this.gameManager.placedTokens) {
    if (!stagedTokenIds.includes(token.id)) continue;
    const actor = scene?.creatures.find(({ id }) => id === token.id);
    const saved = this._savedPlacements?.get(token);
    if (!actor || !saved) throw new Error('The committed movement has no safe actor checkpoint');
    const { mapId, ...placement } = clone(sceneActorPlacement(scene, actor));
    this._savedPlacements.set(token, { ...saved, mapId, placement });
    this._liveMovementJourneys?.delete(token);
  }
}

function flightGround(adapter, token, world) {
  const gm = adapter.gameManager;
  if (gm.campaignWorld) {
    const support = gm.campaignWorld.findSupportBelow(
      gm.campaignWorld.toCampaignPosition(token.mapId, world),
      {
        mapId: token.mapId,
        ...(token.mapId === gm.campaignMapId ? { geometry: gm.terrainEngine.geometry } : {}),
      }
    );
    return support ? gm.campaignWorld.toMapPosition(token.mapId, support.positionFeet).y : null;
  }
  const geometry = gm.terrainEngine?.geometry;
  const scale = 5 / gm.spatial.tileWorldSize;
  if (geometry?.hasVolumes)
    return (
      geometry.findSupport(world.x * scale, world.z * scale, {
        belowFeet: world.y * scale,
      })?.heightFeet / scale
    );
  return gm.getTerrainHeight(token.gridX, token.gridY) * gm.spatial.elevationUnit;
}

function belowFlightSupport(adapter, token, worldY, ground) {
  const physical =
    !!adapter.gameManager.publicPlayerPresentation ||
    movementMetricFor(adapter.gameManager, token) === 'physical';
  return physical ? worldY < ground - 1e-7 : worldY <= ground + 1e-7;
}

function getStablePlacement(token) {
  this._savedPlacements ||= new Map();
  const gm = this.gameManager;
  if (gm.campaignWorld && token.mapId !== gm.campaignMapId) {
    const placement = this._savedPlacements.get(token)?.placement;
    if (!placement)
      throw new SceneNotReadyError('Waiting for the creature checkpoint on its own grid');
    if (placement.pose.kind === 'grip') {
      assertSurfaceGrip(this, token, placement);
    } else if (placement.pose.kind === 'ledge') {
      if (
        !gm.campaignWorld.isOpeningHoldValid(
          token.mapId,
          placement.pose.world,
          placement.pose.openingId,
          {
            mapId: gm.campaignMapId,
            geometry: gm.terrainEngine.geometry,
            creatureSize: token.creatureSize || 'medium',
          }
        )
      )
        throw new SceneNotReadyError('Waiting for a valid physical opening hold');
    } else if (placement.pose.kind === 'wall') {
      const map = gm.campaignWorld.getMap(token.mapId);
      if (
        [placement.pose.wall.face.low, placement.pose.wall.face.high].some(
          (cell) => Math.abs(map.terrain.heights[cell.gridY][cell.gridX] - cell.height) > 1e-6
        )
      )
        throw new SceneNotReadyError('Waiting for safe wall support on the creature grid');
    } else if (placement.pose.kind === 'flight') {
      const ground = flightGround(this, token, placement.pose.world);
      if (
        !(ground === null && gm.publicPlayerPresentation) &&
        (!Number.isFinite(ground) ||
          belowFlightSupport(this, token, placement.pose.world.y, ground))
      )
        throw new SceneNotReadyError('Waiting for clear air above physical campaign support');
    } else {
      const support = gm.campaignWorld.findLocalSupport(token.mapId, placement.pose.world, {
        surfaceId: placement.pose.surfaceId ?? null,
        clearanceFeet: getTokenBodyDimensions(token).height,
      });
      if (!support || Math.abs(support.heightWorld - placement.pose.world.y) > 1e-4)
        throw new SceneNotReadyError('Waiting for safe support on the creature grid');
    }
    return clone(placement);
  }
  if (!this.isMovementInProgress(token)) recordStablePlacement.call(this, token);
  const saved = this._savedPlacements.get(token);
  if (!saved)
    throw new SceneNotReadyError('Waiting for a completed creature movement step before saving');
  if (saved.placement.pose.kind === 'grip') {
    assertSurfaceGrip(this, token, saved.placement);
  } else if (saved.placement.pose.kind === 'ledge') {
    if (
      !gm.campaignWorld?.isOpeningHoldValid(
        token.mapId,
        saved.placement.pose.world,
        saved.placement.pose.openingId,
        {
          mapId: gm.campaignMapId,
          geometry: gm.terrainEngine.geometry,
          creatureSize: token.creatureSize || 'medium',
        }
      )
    )
      throw new SceneNotReadyError('Waiting for a valid physical opening hold');
  } else if (saved.placement.pose.kind === 'wall') {
    for (const cell of [saved.placement.pose.wall.face.low, saved.placement.pose.wall.face.high]) {
      if (
        Math.abs(this.gameManager.getTerrainHeight(cell.gridX, cell.gridY) - cell.height) > 1e-6
      ) {
        throw new SceneNotReadyError(
          'Waiting for the creature to reach safe support after terrain changed'
        );
      }
    }
  } else if (saved.placement.pose.kind === 'flight') {
    const placement = saved.placement;
    const ground = flightGround(this, token, placement.pose.world);
    // The host validates flight even when the supporting map is private to the player.
    if (ground === null && gm.publicPlayerPresentation) return clone(placement);
    if (!Number.isFinite(ground)) {
      throw new SceneNotReadyError('Waiting for clear air above a valid floor');
    }
    if (belowFlightSupport(this, token, placement.pose.world.y, ground)) {
      throw new SceneNotReadyError('Waiting for the flying creature to reach clear air or land');
    }
  } else {
    const placement = saved.placement;
    const scale = 5 / this.gameManager.spatial.tileWorldSize;
    const geometry = this.gameManager.terrainEngine?.geometry;
    const support = geometry?.hasVolumes
      ? gm.campaignWorld
        ? gm.campaignWorld.findLocalSupport(token.mapId, placement.pose.world, {
            geometry,
            surfaceId: placement.pose.surfaceId ?? null,
            clearanceFeet: getTokenBodyDimensions(token).height,
          })
        : geometry.findSupport(placement.pose.world.x * scale, placement.pose.world.z * scale, {
            belowFeet: placement.pose.world.y * scale + 1e-5,
            surfaceId: placement.pose.surfaceId ?? null,
            clearanceFeet: getTokenBodyDimensions(token).height,
          })
      : null;
    const height = geometry?.hasVolumes
      ? support?.heightFeet / scale
      : this.gameManager.getTerrainHeight(placement.gridX, placement.gridY) *
        this.gameManager.spatial.elevationUnit;
    if (!Number.isFinite(height)) {
      throw new SceneNotReadyError('Waiting for the creature to reach a supported floor');
    }
    if (Math.abs(height - placement.pose.world.y) > 1e-4) {
      throw new SceneNotReadyError(
        'Waiting for the creature to reach safe ground after terrain changed'
      );
    }
  }
  return clone(saved.placement);
}

export function readStablePlacement(adapter, token) {
  return getStablePlacement.call(adapter, token);
}

function reframeStablePlacement(token, placement) {
  validateSavedPlacement(placement);
  if (placement.pose.bunk) token.bunk = clone(placement.pose.bunk);
  else delete token.bunk;
  if (placement.mapId === undefined) delete token.mapId;
  else token.mapId = placement.mapId;
  token.gridX = placement.gridX;
  token.gridY = placement.gridY;
  token.facingAngle = placement.facingAngle;
  token.world = { ...placement.pose.world };
  if (placement.pose.kind === 'grip') token.surfaceHold = clone(placement.pose.grip);
  if (placement.pose.kind === 'ledge') token.openingHold = { openingId: placement.pose.openingId };
  this._savedPlacements ||= new Map();
  this._savedPlacements.set(token, {
    mapId: token.mapId ?? this.gameManager.campaignMapId ?? 'map-main',
    placement: {
      gridX: placement.gridX,
      gridY: placement.gridY,
      facingAngle: placement.facingAngle,
      pose: clone(placement.pose),
    },
    job: null,
    spent: 0,
  });
}

function assertSurfaceGrip(adapter, token, placement) {
  const gm = adapter.gameManager;
  const world = gm.campaignWorld;
  if (
    !world ||
    !world.isSurfaceGripValid(token.mapId, placement.pose.world, placement.pose.grip, {
      mapId: gm.campaignMapId,
      geometry: gm.terrainEngine.geometry,
      creatureSize: token.creatureSize || 'medium',
    })
  )
    throw new SceneNotReadyError('The creature needs a valid physical wall grip before saving');
}

async function restoreStablePlacement(token, placement, { animateFurniture = false } = {}) {
  validateSavedPlacement(placement);
  const gm = this.gameManager;
  if (placement.pose.bunk) token.bunk = clone(placement.pose.bunk);
  else delete token.bunk;
  const furnitureData = this._tokenAnimationData.get(token);
  if (furnitureData) {
    furnitureData.furnitureRestore = !animateFurniture;
    furnitureData.furnitureSyncKey = null;
    if (token.bunk) furnitureData.furnitureSuppressedAt = null;
  }
  if (placement.pose.kind === 'grip') token.surfaceHold = clone(placement.pose.grip);
  else delete token.surfaceHold;
  if (gm.campaignWorld && token.mapId !== gm.campaignMapId) {
    const wasOpeningHold =
      !!token.openingHold || !!this._tokenAnimationData.get(token)?.openingHoldClip;
    this.clearOpeningHoldVisual(token);
    token.gridX = placement.gridX;
    token.gridY = placement.gridY;
    token.facingAngle = placement.facingAngle;
    token.world = { ...placement.pose.world };
    setTokenTravelMode(
      token,
      placement.pose.kind === 'flight'
        ? 'fly'
        : ['swim', 'burrow'].includes(placement.pose.kind)
          ? placement.pose.kind
          : 'ground'
    );
    if (placement.pose.kind === 'ledge')
      token.openingHold = { openingId: placement.pose.openingId };
    else delete token.openingHold;
    if (wasOpeningHold && placement.pose.kind === 'ground' && this.hasAnimation(token, 'idle')) {
      this._setAnimation(token, 'idle', { force: true, fadeIn: 0, fadeOut: 0 });
      this.syncProneState(token);
    }
    this._savedPlacements ||= new Map();
    this._savedPlacements.set(token, {
      mapId: token.mapId ?? gm.campaignMapId ?? 'map-main',
      placement: {
        gridX: placement.gridX,
        gridY: placement.gridY,
        facingAngle: placement.facingAngle,
        pose: clone(placement.pose),
      },
      job: null,
      spent: 0,
    });
    return;
  }
  await token.__threeMeshPromise;
  const world = placement?.pose?.world;
  if (!world || ![world.x, world.y, world.z, placement.facingAngle].every(Number.isFinite)) {
    throw new Error('The saved creature placement is invalid');
  }
  if (!token.__threeMesh) throw new Error('The saved creature model did not load');
  if (token.movementSettings?.squeezing === true) await this._ensurePostureAnimations(token);
  this.clearOpeningHoldVisual(token);
  this._movementRoutes.delete(token);
  this._movementStates.delete(token);
  delete token[TOKEN_WORLD_LOCK_PROP];
  const state = this._ensureMovementState(token);
  setTokenTravelMode(
    token,
    placement.pose.kind === 'flight'
      ? 'fly'
      : ['swim', 'burrow'].includes(placement.pose.kind)
        ? placement.pose.kind
        : 'ground'
  );
  if (placement.pose.kind === 'ledge') token.openingHold = { openingId: placement.pose.openingId };
  else delete token.openingHold;
  token.gridX = placement.gridX;
  token.gridY = placement.gridY;
  token.facingAngle = placement.facingAngle;
  this._syncTokenAndMeshWorld(state, { ...world });
  this._applyOrientationImmediate(token, placement.facingAngle);
  if (placement.pose.kind === 'grip') {
    assertSurfaceGrip(this, token, placement);
    state.phase = 'climb-hold';
    this._lockTokenWorldAuthority(state);
    this.syncSurfaceGripVisual(token);
  } else if (placement.pose.kind === 'ledge') {
    if (
      !gm.campaignWorld?.isOpeningHoldValid(token.mapId, world, placement.pose.openingId, {
        mapId: gm.campaignMapId,
        geometry: gm.terrainEngine.geometry,
        creatureSize: token.creatureSize || 'medium',
      })
    )
      throw new Error('The saved opening hold has no physical attachment');
    state.phase = 'climb-hold';
    this._lockTokenWorldAuthority(state);
    this.syncOpeningHoldVisual(token);
  } else if (placement.pose.kind === 'wall') {
    const saved = placement.pose.wall;
    if (
      !saved ||
      VECTOR_KEYS.some(
        (key) => saved[key] && !['x', 'y', 'z'].every((axis) => Number.isFinite(saved[key][axis]))
      ) ||
      NUMBER_KEYS.some((key) => !Number.isFinite(saved[key]))
    )
      throw new Error('Saved wall placement is invalid');
    const data = this._tokenAnimationData.get(token);
    if (!data?.actions?.[saved.clip])
      throw new Error('The saved wall/ledge animation is unavailable');
    state.wallMotion = {
      ...clone(saved),
      wall: data.rootMotion?.[saved.loopClip === 'climbWallDown' ? 'wallDown' : 'wall'],
    };
    state.phase = 'climb-hold';
    const settings = getTokenMovementSettings(token);
    state.pathSpeedMode = settings.mode;
    state.pathMovementType = settings.type;
    this._lockTokenWorldAuthority(state);
    this._setAnimation(token, saved.clip, { force: true, fadeIn: 0, fadeOut: 0 });
    const time =
      saved.clip === 'ledgeHang'
        ? 0
        : ((saved.loopClock % saved.wallDuration) + saved.wallDuration) % saved.wallDuration;
    this._seekWallClip(state, saved.clip, time);
    this._setSelectionIndicatorSuppressed(state, false);
  } else if (placement.pose.kind === 'flight') {
    state.phase = 'flight-loading';
    this._lockTokenWorldAuthority(state);
    await this._ensureFlightAnimations(token);
    state.phase = 'idle';
    this._setAnimation(token, 'hover', { force: true, fadeIn: 0, fadeOut: 0 });
  } else if (['swim', 'burrow'].includes(placement.pose.kind)) {
    const mode = placement.pose.kind;
    const context = createMediumMovementContext(gm, token, mode);
    if (
      !gm.publicPlayerPresentation &&
      !context.clear({
        x: world.x * context.scale,
        y: world.y * context.scale,
        z: world.z * context.scale,
      })
    )
      throw new Error('The saved movement medium no longer has clear legal body space');
    await this._ensureMediumAnimations(token, mode);
    state.phase = 'idle';
  } else if (placement.pose.kind === 'ground') {
    state.phase = 'idle';
    const data = this._tokenAnimationData.get(token);
    if (
      [
        'ledgeHang',
        'climb',
        'climbWall',
        'climbWallDown',
        'climbRecover',
        'climbShort',
        'recoverShort',
      ].includes(data?.current)
    )
      this._setAnimation(token, 'idle', { force: true, fadeIn: 0, fadeOut: 0 });
    data?.mixer.update(0);
  } else throw new Error('Unsupported saved creature pose');
  this._neutralizeRootMotion(token);
  this.syncProneState(token);
  this._syncMediumVisual(token);
  token.__threeMesh.updateMatrixWorld?.(true);
  this.recordStablePlacement(token);
  this._movementRangeDirty = true;
}

export function installSavedPlacementMethods(prototype) {
  prototype.reframeStablePlacement = reframeStablePlacement;
  prototype.recordStablePlacement = recordStablePlacement;
  prototype.getStablePlacement = getStablePlacement;
  prototype.restoreStablePlacement = restoreStablePlacement;
  prototype.getSharedPresentations = getSharedPresentations;
  prototype.hasSharedPresentations = function () {
    return !!(this._sharedMovementPresentations?.size || this._sharedVisualPresentations?.size);
  };
  prototype.getSharedActorPatches = getSharedActorPatches;
  prototype.hasSharedActorPatches = function () {
    return !!this._sharedActorPatches?.size;
  };
  prototype.clearSharedActorPatches = function () {
    this._sharedActorPatches?.clear();
  };
  prototype.recordSharedVisual = recordSharedVisual;
  prototype.publishPlannedSharedMovement = publishPlannedSharedMovement;
  prototype.publishSharedMovementFinish = publishSharedMovementFinish;
  prototype.acknowledgeSharedPresentations = acknowledgeSharedPresentations;
  prototype.clearSharedPresentations = function () {
    this._sharedMovementPresentations?.clear();
    this._sharedVisualPresentations?.clear();
    this._sharedActorPatches?.clear();
  };
  prototype.recordGroundCheckpoint = function (state) {
    if (state.groundTransition || state.wallMotion || state.traversal) return;
    advanceSharedMovementForecast(this, state);
    const saved = this._savedPlacements?.get(state.token)?.placement;
    const world = state.token.world;
    const previous = saved?.pose.world;
    if (
      !previous ||
      Math.hypot(world.x - previous.x, world.z - previous.z) >=
        this.gameManager.spatial.tileWorldSize - 1e-8
    )
      this.recordStablePlacement(state.token);
  };
  prototype.getCheckpointMovementCosts = function () {
    const costs = new Map();
    for (const [token, job] of this._movementRoutes) {
      const saved = this._savedPlacements?.get(token);
      costs.set(token.id, saved?.job === job ? saved.spent : 0);
    }
    return costs;
  };
}
