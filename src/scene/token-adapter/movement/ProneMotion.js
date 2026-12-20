import {
  getTokenConditions,
  getTokenPosture,
  getTokenTravelMode,
} from '../../../entities/creatures/TokenMovement.js';
import {
  PRONE_ANIMATION_KEYS,
  PRONE_TRANSITION_BLEND_SECONDS,
} from '../../../config/token-adapter/MannequinConfig.js';
import { clipBodyHeading, rotateClipHeading } from '../HumanoidRig.js';
import { FEET_PER_GRID_SQUARE } from '../../../config/TokenMovementConfig.js';
import { navigationGeometry } from '../../../entities/creatures/movement/surfaceGeometry.js';

const POSE_CLEARANCE_FEET = 1e-4;
const GROUNDED_POSE_KEYS = new Set([
  ...PRONE_ANIMATION_KEYS,
  'squeezeIdle',
  'squeezeWalk',
  'swim',
  'swimIdle',
]);

function fitProneBody(geometry, bounds, anchor, previous, covers, response) {
  // Fit the rendered body while keeping its unchanged game point inside the footprint.
  const limits = {
    x: [anchor.x - bounds.max.x, anchor.x - bounds.min.x],
    z: [anchor.z - bounds.max.z, anchor.z - bounds.min.z],
  };
  const clear = (offset) => {
    if (
      ['x', 'z'].some(
        (axis) =>
          offset[axis] < limits[axis][0] - POSE_CLEARANCE_FEET ||
          offset[axis] > limits[axis][1] + POSE_CLEARANCE_FEET
      )
    )
      return false;
    const moved = {
      min: { ...bounds.min, x: bounds.min.x + offset.x, z: bounds.min.z + offset.z },
      max: { ...bounds.max, x: bounds.max.x + offset.x, z: bounds.max.z + offset.z },
    };
    if (!geometry.isSpaceClear(moved)) return false;
    const support = geometry.findSupport(
      (moved.min.x + moved.max.x) / 2,
      (moved.min.z + moved.max.z) / 2,
      { belowFeet: anchor.y + 1e-6, clearanceFeet: 0 }
    );
    return support && Math.abs(support.heightFeet - anchor.y) < 1e-5;
  };
  const zero = { x: 0, z: 0 };
  const previousClear = previous && clear(previous);
  const settle = (target) => {
    if (!previousClear) return target;
    const offset = {
      x: previous.x + (target.x - previous.x) * response,
      z: previous.z + (target.z - previous.z) * response,
    };
    return clear(offset) ? offset : previous;
  };
  if (clear(zero)) return settle(zero);
  const refine = (offset) => {
    let low = 0,
      high = 1;
    const distance = Math.hypot(offset.x, offset.z);
    for (let index = 0; index < 18 && (high - low) * distance > 0.001; index++) {
      const middle = (low + high) / 2;
      if (clear({ x: offset.x * middle, z: offset.z * middle })) high = middle;
      else low = middle;
    }
    return { x: offset.x * high, z: offset.z * high };
  };
  if (previousClear) return settle(refine(previous));
  const region = {
    min: {
      x: anchor.x - (bounds.max.x - bounds.min.x),
      y: bounds.min.y,
      z: anchor.z - (bounds.max.z - bounds.min.z),
    },
    max: {
      x: anchor.x + (bounds.max.x - bounds.min.x),
      y: bounds.max.y,
      z: anchor.z + (bounds.max.z - bounds.min.z),
    },
  };
  const partition = geometry.getPartition(region);
  const cuts = { x: new Set(partition.x), z: new Set(partition.z) };
  for (const cover of covers)
    if (
      ['x', 'y', 'z'].every(
        (axis) => cover.min[axis] < region.max[axis] && cover.max[axis] > region.min[axis]
      )
    )
      for (const axis of ['x', 'z']) {
        cuts[axis].add(cover.min[axis]);
        cuts[axis].add(cover.max[axis]);
      }
  const offsets = (axis) => {
    const values = new Set([0, ...limits[axis]]);
    for (const cut of cuts[axis]) {
      values.add(cut - bounds.min[axis] + POSE_CLEARANCE_FEET);
      values.add(cut - bounds.max[axis] - POSE_CLEARANCE_FEET);
    }
    return [...values].filter((value) => value >= limits[axis][0] && value <= limits[axis][1]);
  };
  const candidates = offsets('x')
    .flatMap((x) => offsets('z').map((z) => ({ x, z })))
    .sort((a, b) => Math.hypot(a.x, a.z) - Math.hypot(b.x, b.z));
  const fitted = candidates.find(clear);
  if (!fitted)
    throw new Error('The prone body has no clear supported pose around its game position');
  return refine(fitted);
}

// -- Persistent pose and voluntary recovery --
function syncProneState(token) {
  if (!this._tokenAnimationData.has(token) || this.isMovementInProgress(token)) return;
  if (['swim', 'burrow'].includes(getTokenTravelMode(token))) {
    this.syncMediumState(token);
    return;
  }
  if (getTokenPosture(token) === 'squeeze') {
    this.syncPostureState(token);
    return;
  }
  if (token.flightActive) {
    this._setAnimation(token, 'hover', { fadeIn: 0.25, fadeOut: 0.25 });
    this._movementRangeDirty = true;
    return;
  }
  if (this.isWallAttached(token)) return;
  const key = getTokenConditions(token).includes('prone')
    ? 'prone'
    : token.flightActive
      ? 'hover'
      : 'idle';
  this._setAnimation(token, key, { fadeIn: 0.2, fadeOut: 0.2 });
  this._neutralizeRootMotion(token);
  this._movementRangeDirty = true;
}

function playStandUp(token) {
  if (token.flightActive)
    throw new Error('Reach the ground before playing the getting-up animation');
  const data = this._tokenAnimationData.get(token);
  if (!data?.actions?.standUp) throw new Error('The getting-up animation is unavailable');
  if (getTokenConditions(token).includes('prone'))
    throw new Error('Commit standing movement before playing the getting-up animation');
  const state = this._ensureMovementState(token);
  this._clearPathState(state);
  state.forwardKeys.clear();
  state.backwardKeys.clear();
  state.phase = 'stand-up';
  state.phaseElapsed = 0;
  state.standDuration = data.actions.standUp.getClip().duration;
  this._lockTokenWorldAuthority(state);
  this._setAnimation(token, 'standUp', { force: true, fadeIn: 0.16, fadeOut: 0.16 });
  this._movementRangeDirty = true;
}

function _advanceStandUp(state, delta) {
  state.phaseElapsed += delta;
  const action = this._tokenAnimationData.get(state.token)?.actions.standUp;
  if (!action) throw new Error('The getting-up animation disappeared during recovery');
  if (action.time < state.standDuration - 1e-3 && state.phaseElapsed < state.standDuration + 0.1)
    return;
  this._unlockTokenWorldAuthority(state);
  this._resetMovementState(state, { clearStopFlags: true });
  this._movementRangeDirty = true;
}

// -- Ground contact for horizontal bodies --
function _prepareProneGrounding(token, container, data, three) {
  const root = this._rootBones.get(token)?.[0];
  for (const key of PRONE_ANIMATION_KEYS) {
    const previous = data.actions[key];
    if (!previous) continue;
    const clip = previous.getClip().clone();
    const position = clip.tracks.find((track) => track.name === `${root?.bone.name}.position`);
    if (!position || !root?.basePosition) {
      throw new Error(`Prone animation has no usable hip position track: ${key}`);
    }
    for (let frame = 0; frame < position.values.length; frame += 3) {
      position.values[frame] = root.basePosition.x;
      position.values[frame + 2] = root.basePosition.z;
    }
    const referenceKey = data.animationsConfig[key]?.matchEndHeading;
    if (referenceKey !== undefined) {
      const reference = data.actions[referenceKey]?.getClip();
      if (!reference) throw new Error(`Prone heading reference is unavailable: ${referenceKey}`);
      const referenceYaw = clipBodyHeading(
        data.templateRoot,
        reference,
        reference.duration,
        root.bone.name,
        three
      );
      const startYaw = clipBodyHeading(data.templateRoot, clip, 0, root.bone.name, three);
      rotateClipHeading(clip, root.bone.name, referenceYaw - startYaw, three);
    }
    previous.stop();
    data.mixer.uncacheClip(previous.getClip());
    const action = data.mixer.clipAction(clip);
    this._configureAction(action, data.animationsConfig[key], three);
    data.actions[key] = action;
  }
  const skins = [];
  container.traverse((node) => {
    if (node.isSkinnedMesh) skins.push(node);
  });
  data.proneGrounding = { skins, bounds: new three.Box3(), skinBounds: new three.Box3() };
}

function _neutralizeProneRoot(token, roots) {
  const data = this._tokenAnimationData.get(token);
  const state = this._movementStates.get(token);
  const mesh = state?.mesh || token.__threeMesh;
  const active = GROUNDED_POSE_KEYS.has(data?.current);
  let supportWeight = active ? 1 : 0;
  if (!active && (data?.current === 'idle' || this._isCombatStanceKey?.(data?.current))) {
    for (const key of GROUNDED_POSE_KEYS) {
      const action = data.actions[key];
      if (action?.isScheduled?.()) supportWeight += action.getEffectiveWeight();
    }
    supportWeight = Math.min(1, Math.max(0, supportWeight));
  }
  const previousOffset = mesh?.userData?.__ttProneClearanceOffset;
  if (
    !(supportWeight > 0) &&
    mesh?.userData?.__ttProneGroundOffset === undefined &&
    !previousOffset
  )
    return false;
  const world = this.getTokenViewPosition(token);
  if (mesh?.userData?.__ttProneGroundOffset !== undefined || previousOffset) {
    this._applyMeshWorldPosition(mesh, world);
    delete mesh.userData.__ttProneGroundOffset;
    delete mesh.userData.__ttProneClearanceOffset;
  }
  if (
    !(supportWeight > 0) ||
    !mesh ||
    !data.proneGrounding?.skins.length ||
    (state?.phase === 'fall' && !state.stepFinalized)
  )
    return false;
  for (const { bone, basePosition } of roots) {
    bone.position.x = basePosition.x;
    bone.position.z = basePosition.z;
  }
  // Attached skins refresh their inverse bind matrices through updateMatrixWorld.
  mesh.updateMatrixWorld(true);
  const { skins, bounds, skinBounds } = data.proneGrounding;
  bounds.makeEmpty();
  for (const skin of skins) {
    skin.computeBoundingBox();
    skinBounds.copy(skin.boundingBox).applyMatrix4(skin.matrixWorld);
    bounds.union(skinBounds);
  }
  const minimum = bounds.min.y;
  if (!Number.isFinite(minimum)) throw new Error('The prone pose has no finite body bounds');
  // Feet alone are not the support points of a lying body.
  const offset = (world.y - minimum) * supportWeight;
  mesh.position.y += offset;
  mesh.userData.__ttProneGroundOffset = offset;
  const gm = this.gameManager;
  const scale = FEET_PER_GRID_SQUARE / gm.spatial.tileWorldSize;
  const fitTime = data.mixer.time,
    previousTime = data.proneGrounding.fitTime;
  data.proneGrounding.fitTime = fitTime;
  const response =
    previousTime === undefined || fitTime < previousTime
      ? 1
      : Math.min(Math.max(fitTime - previousTime, 0) / PRONE_TRANSITION_BLEND_SECONDS, 1);
  const surface = state?.surfaceMotion;
  const riser = surface && Math.abs(surface.start.y - surface.target.y) > 1e-6;
  // Doorway projections belong to another room, not the active map's collision geometry.
  if (
    !token.presentationOnly &&
    gm.terrainEngine?.geometry &&
    !riser &&
    getTokenTravelMode(token) === 'ground'
  ) {
    let context = data.proneGrounding.clearance;
    const coverBounds = () =>
      (
        gm.campaignWorld?.getMapSnapshot?.(gm.campaignMapId)?.terrain.coverBounds ??
        gm.placeableMeshPool?.targetingCoverBounds?.() ??
        []
      ).map(({ min, max }) => ({
        min: { x: min.x * scale, y: min.y * scale, z: min.z * scale },
        max: { x: max.x * scale, y: max.y * scale, z: max.z * scale },
      }));
    if (
      !context ||
      context.world !== gm.campaignWorld ||
      context.mapId !== gm.campaignMapId ||
      context.scale !== scale
    ) {
      context = data.proneGrounding.clearance = {
        world: gm.campaignWorld,
        mapId: gm.campaignMapId,
        scale,
        geometry: navigationGeometry(gm),
        covers: coverBounds(),
        revision: gm.campaignWorld?.mapRevision,
        pool: gm.placeableMeshPool,
        poolRevision: gm.placeableMeshPool?._revision,
      };
    } else if (
      context.revision !== gm.campaignWorld?.mapRevision ||
      context.pool !== gm.placeableMeshPool ||
      context.poolRevision !== gm.placeableMeshPool?._revision
    ) {
      context.covers = coverBounds();
      context.revision = gm.campaignWorld?.mapRevision;
      context.pool = gm.placeableMeshPool;
      context.poolRevision = gm.placeableMeshPool?._revision;
    }
    const fitted = fitProneBody(
      context.geometry,
      {
        min: {
          x: bounds.min.x * scale,
          y: Math.max((minimum + offset) * scale, world.y * scale + POSE_CLEARANCE_FEET),
          z: bounds.min.z * scale,
        },
        max: {
          x: bounds.max.x * scale,
          y: (bounds.max.y + offset) * scale,
          z: bounds.max.z * scale,
        },
      },
      { x: world.x * scale, y: world.y * scale, z: world.z * scale },
      previousOffset && { x: previousOffset.x * scale, z: previousOffset.z * scale },
      context.covers,
      response
    );
    if (Math.hypot(fitted.x, fitted.z) > POSE_CLEARANCE_FEET) {
      mesh.position.x += fitted.x / scale;
      mesh.position.z += fitted.z / scale;
      mesh.userData.__ttProneClearanceOffset = { x: fitted.x / scale, z: fitted.z / scale };
    }
  } else if (riser && previousOffset) {
    mesh.position.x += previousOffset.x;
    mesh.position.z += previousOffset.z;
    mesh.userData.__ttProneClearanceOffset = previousOffset;
  }
  mesh.updateMatrixWorld(true);
  if (data.mediumMarker) this._positionBurrowMarker(token, world);
  return true;
}

export function installProneMotionMethods(prototype) {
  prototype.syncProneState = syncProneState;
  prototype.playStandUp = playStandUp;
  prototype._advanceStandUp = _advanceStandUp;
  prototype._prepareProneGrounding = _prepareProneGrounding;
  prototype._neutralizeProneRoot = _neutralizeProneRoot;
}
