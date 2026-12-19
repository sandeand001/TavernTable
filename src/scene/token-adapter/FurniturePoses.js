import { HUMANOID_ANIMATIONS } from '../../config/HumanoidActionCatalog.js';
import { getTokenConditions } from '../../entities/creatures/TokenMovement.js';
import { GameErrors } from '../../utils/error/ErrorHandler.js';
import { sameBunk } from '../../entities/creatures/BunkOccupancy.js';
import { rotateClipHeading } from './HumanoidRig.js';
import { movementMetricFor } from '../../entities/creatures/movement/movementRules.js';

// ── Arrival Detection ────────────────────────────────────────────

function positionKey(adapter, token) {
  const world = adapter.getTokenViewPosition(token);
  return `${adapter.gameManager.campaignMapId}:${world.x}:${world.y}:${world.z}`;
}

function unavailable(adapter, token) {
  const gm = adapter.gameManager;
  return (
    gm.campaignViewBusy ||
    gm.campaignMapTransition ||
    gm.campaignMapFailure ||
    token.flightActive ||
    getTokenConditions(token).includes('prone') ||
    (adapter.isMovementInProgress(token) && !adapter._pendingLocomotionMoves.has(token)) ||
    adapter.isWallAttached(token) ||
    adapter._approvedMovements?.has(token) ||
    (adapter._approvedMovementRequests?.has(token) &&
      !adapter._getManualAnimationState(token)?.furniturePlacement) ||
    adapter._restoringApprovedMovements?.has(token)
  );
}

function sameTarget(first, second) {
  return (
    second &&
    first.id === second.id &&
    first.mesh === second.mesh &&
    first.heading === second.heading &&
    ['floor', 'point'].every((key) =>
      ['x', 'y', 'z'].every((axis) => first[key][axis] === second[key][axis])
    )
  );
}

function syncFurniturePoses() {
  const pool = this.gameManager.placeableMeshPool;
  if (!pool?.furnitureTargets) return;
  const pending = [];
  for (const token of this.gameManager.placedTokens) {
    const data = this._tokenAnimationData.get(token);
    if (!data || data.nativeCreature || !token.__threeMesh?.userData?.__tt3DToken) continue;
    if (
      this.gameManager.campaignWorld &&
      !this.gameManager.campaignWorld.sharesLocation(token.mapId, this.gameManager.campaignMapId)
    )
      continue;
    const manual = this._getManualAnimationState(token);
    if (
      manual?.furniturePlacement?.transition &&
      !this.gameManager.campaignViewBusy &&
      !this.gameManager.campaignMapFailure
    ) {
      const placement = manual.furniturePlacement;
      if (placement.revision !== pool._revision) {
        const current = pool
          .furnitureTargets()
          .find((entry) => sameTarget(placement.target, entry));
        if (!current) {
          this._clearManualAnimationState(token);
          delete token.bunk;
          this._setAnimation(token, 'idle', { force: true });
          this.recordStablePlacement?.(token);
        } else {
          placement.target = current;
          placement.revision = pool._revision;
        }
      }
      continue;
    }
    if (unavailable(this, token)) {
      if (manual?.furniturePlacement) this._clearManualAnimationState(token);
      data.pendingFurniturePose = null;
      data.furnitureSyncKey = null;
      data.furnitureSuppressedAt = null;
      continue;
    }
    if (data.loadingManualAction) continue;
    const location = positionKey(this, token);
    const key = `${location}:${pool._revision}:${token.bunk?.level ?? ''}`;
    if (data.furnitureSyncKey === key) {
      if (data.pendingFurniturePose) pending.push(data.pendingFurniturePose.promise);
      continue;
    }
    data.furnitureSyncKey = key;
    data.pendingFurniturePose = null;
    if (data.furnitureSuppressedAt === location || (manual && !manual.furniturePlacement)) continue;
    const world = this.getTokenViewPosition(token);
    const assignedBunk =
      token.bunk && this.gameManager.campaignWorld && token.mapId !== this.gameManager.campaignMapId
        ? {
            ...token.bunk,
            world: this.gameManager.campaignWorld.toMapPosition(
              this.gameManager.campaignMapId,
              this.gameManager.campaignWorld.toCampaignPosition(token.mapId, token.bunk.world)
            ),
          }
        : token.bunk;
    const tile = this.gameManager.spatial.tileWorldSize;
    const cell = this.gameManager.spatial.worldToGrid(world.x, world.z);
    const physical =
      (!this.gameManager.playerInput || token.owned === true) &&
      movementMetricFor(this.gameManager, token) === 'physical';
    const target = pool
      .furnitureTargets()
      .filter((entry) => {
        const grid = this.gameManager.spatial.worldToGrid(entry.floor.x, entry.floor.z);
        return (
          grid.gridX === cell.gridX &&
          grid.gridY === cell.gridY &&
          Math.abs(entry.floor.y - world.y) <= tile * 0.05 &&
          (!physical ||
            (Math.abs(entry.floor.x - world.x) <= 1e-4 &&
              Math.abs(entry.floor.z - world.z) <= 1e-4)) &&
          (!entry.bunk || (assignedBunk && sameBunk(assignedBunk, entry.bunk)))
        );
      })
      .sort(
        (a, b) =>
          Math.hypot(a.floor.x - world.x, a.floor.z - world.z) -
          Math.hypot(b.floor.x - world.x, b.floor.z - world.z)
      )[0];
    if (manual?.furniturePlacement) {
      if (sameTarget(manual.furniturePlacement.target, target)) {
        manual.furniturePlacement.target = target;
        continue;
      }
      this._clearManualAnimationState(token);
      this._setAnimation(token, 'idle', { force: true });
      data.furnitureSuppressedAt = null;
    }
    if (!target) {
      if (
        token.bunk &&
        (!this.gameManager.campaignWorld || token.mapId === this.gameManager.campaignMapId)
      ) {
        delete token.bunk;
        this.recordStablePlacement?.(token);
      }
      continue;
    }
    const request = { location, revision: pool._revision };
    data.pendingFurniturePose = request;
    request.promise = this._startFurniturePose(token, data, target, request).catch((error) => {
      if (data.pendingFurniturePose !== request && !request.started) return false;
      if (data.pendingFurniturePose === request) data.pendingFurniturePose = null;
      GameErrors.rendering(error, {
        component: 'FurniturePoses',
        operation: 'arrivalPose',
        tokenId: token.id,
      });
      return false;
    });
    pending.push(request.promise);
  }
  return Promise.all(pending);
}

async function _startFurniturePose(token, data, target, request) {
  const metrics = await this._prepareFurniturePose(token, target.kind);
  const restored = data.furnitureRestore === true || !data.furnitureArrival;
  if (!restored) await this._prepareFurnitureTransitions(token, target.kind, metrics, target);
  if (
    data.pendingFurniturePose !== request ||
    this._tokenAnimationData.get(token) !== data ||
    !this.gameManager.placedTokens.includes(token) ||
    this.gameManager.placeableMeshPool._revision !== request.revision ||
    unavailable(this, token) ||
    data.loadingManualAction ||
    positionKey(this, token) !== request.location
  )
    return false;
  request.started = true;
  data.pendingFurniturePose = null;
  if (
    !this.playTokenAnimation(token, restored ? metrics.key : 'idle', {
      force: true,
      fadeIn: 0.2,
      fadeOut: 0.2,
      allowRootMotion: true,
      inPlace: true,
      movementLockMs: Infinity,
      releaseOnMovement: true,
    })
  )
    throw new Error('The furniture arrival animation could not start');
  const manual = this._getManualAnimationState(token);
  manual.furniturePlacement = {
    target,
    metrics,
    approach: data.furnitureArrival,
    revision: request.revision,
  };
  data.furnitureSuppressedAt = null;
  this._beginFurnitureEntry(token, manual, { restored });
  data.furnitureArrival = null;
  data.furnitureRestore = false;
  return true;
}

// ── Native Pose Measurements ─────────────────────────────────────

async function _prepareFurniturePose(token, kind) {
  const data = this._tokenAnimationData.get(token);
  const key = kind === 'sit' ? 'furnitureSitIdle' : 'prone';
  await this._ensureTokenAnimation(token, { key, ...HUMANOID_ANIMATIONS[key] });
  if (data.furnitureMetrics?.[kind]) return data.furnitureMetrics[kind];
  const three = await this._getThree();
  const clone = await this._cloneTemplate(data.templateRoot);
  if (!clone) throw new Error('Unable to measure the furniture pose');
  const mixer = new three.AnimationMixer(clone);
  const action = mixer.clipAction(data.actions[key].getClip());
  const skins = [];
  clone.traverse((node) => {
    if (node.isSkinnedMesh) skins.push(node);
  });
  const root = this._rootBones.get(token)?.[0];
  const hip = clone.getObjectByName(root?.bone.name);
  if (!hip || !skins.length) throw new Error('Furniture poses require a humanoid body and hips');
  try {
    action.play();
    mixer.setTime(0);
    hip.position.x = root.basePosition.x;
    hip.position.z = root.basePosition.z;
    clone.updateMatrixWorld(true);
    const at = (name) => {
      const bone = clone.getObjectByName(`mixamorig${name}`);
      if (!bone) throw new Error(`The furniture pose is missing ${name}`);
      return bone.getWorldPosition(new three.Vector3());
    };
    const toes = at('LeftToeBase').add(at('RightToeBase')).multiplyScalar(0.5);
    const feetForward = toes.clone().sub(at('LeftFoot').add(at('RightFoot')).multiplyScalar(0.5));
    const direction =
      kind === 'sleep'
        ? at('Head').sub(toes)
        : new three.Vector3(0, 1, 0).cross(at('RightUpLeg').sub(at('LeftUpLeg')));
    if (kind === 'sit' && direction.dot(feetForward) < 0) direction.negate();
    if (Math.hypot(direction.x, direction.z) < 1e-6)
      throw new Error('The furniture pose has no measurable body heading');
    let seatDrop = 0;
    if (kind === 'sit') {
      const hips = hip.getWorldPosition(new three.Vector3());
      const bounds = new three.Box3();
      for (const skin of skins) bounds.union(new three.Box3().setFromObject(skin, true));
      const ray = new three.Raycaster(
        new three.Vector3(hips.x, bounds.min.y - 1, hips.z),
        new three.Vector3(0, 1, 0)
      );
      const contact = ray.intersectObjects(skins, false)[0];
      if (!contact || contact.point.y > hips.y)
        throw new Error('The sitting pose has no measurable seat contact');
      seatDrop = hips.y - contact.point.y;
    }
    let poseKey = key;
    let heading = Math.atan2(direction.x, direction.z);
    if (kind === 'sleep') {
      const clip = data.actions.prone.getClip().clone();
      const angle = Math.PI - heading;
      rotateClipHeading(clip, root.bone.name, angle, three);
      const positions = clip.tracks.find((track) => track.name === `${root.bone.name}.position`);
      if (!positions) throw new Error('The sleeping pose has no root position track');
      const up = new three.Vector3(0, 1, 0);
      const origin = new three.Vector3(root.basePosition.x, 0, root.basePosition.z);
      const point = new three.Vector3();
      for (let frame = 0; frame < positions.times.length; frame++) {
        point
          .set(positions.values[frame * 3], 0, positions.values[frame * 3 + 2])
          .sub(origin)
          .applyAxisAngle(up, angle)
          .add(origin);
        positions.values[frame * 3] = point.x;
        positions.values[frame * 3 + 2] = point.z;
      }
      clip.name = 'Sleeping on furniture';
      const sleeping = data.mixer.clipAction(clip);
      this._configureAction(sleeping, { loop: 'repeat', clampWhenFinished: false }, three);
      data.actions.furnitureSleepIdle = sleeping;
      data.clips.furnitureSleepIdle = clip.duration;
      poseKey = 'furnitureSleepIdle';
      heading = Math.PI;
    }
    const metrics = { key: poseKey, heading, seatDrop };
    (data.furnitureMetrics ||= {})[kind] = metrics;
    return metrics;
  } finally {
    mixer.stopAllAction();
    mixer.uncacheRoot(clone);
  }
}

// ── Visual Alignment & Release ───────────────────────────────────

function _advanceFurniturePose(token, manual) {
  const placement = manual.furniturePlacement;
  if (!placement) return;
  if (placement.transition) {
    this._advanceFurnitureTransition(token, manual);
    return;
  }
  const mesh = token.__threeMesh;
  const three = this.gameManager.threeSceneManager.three;
  const roots = this._rootBones.get(token);
  delete mesh.userData.__ttFurnitureOffset;
  this._applyMeshWorldPosition(mesh, this.getTokenViewPosition(token));
  mesh.updateMatrixWorld(true);
  let contact;
  if (placement.target.kind === 'sit') {
    contact = roots[0].bone.getWorldPosition(new three.Vector3());
    contact.y -= placement.metrics.seatDrop * mesh.getWorldScale(new three.Vector3()).y;
  } else if (placement.restContactOffset) {
    const offset = mesh
      .localToWorld(placement.restContactOffset.clone())
      .sub(new three.Vector3().setFromMatrixPosition(mesh.matrixWorld));
    contact = roots[0].bone.getWorldPosition(new three.Vector3()).add(offset);
  } else {
    const body = this._furnitureBodyBounds(token);
    contact = body.getCenter(new three.Vector3());
    contact.y = body.min.y;
    const data = this._tokenAnimationData.get(token);
    const action = data.actions[placement.metrics.key];
    const settled =
      action.getEffectiveWeight() >= 1 - 1e-6 &&
      !Object.values(data.actions).some(
        (other) => other !== action && other.isScheduled() && other.getEffectiveWeight() > 1e-6
      );
    if (settled) {
      const hip = roots[0].bone.getWorldPosition(new three.Vector3());
      placement.restContactOffset = mesh.worldToLocal(contact.clone()).sub(mesh.worldToLocal(hip));
    }
  }
  if (placement.target.kind === 'sleep' && placement.target.headPoint) {
    const head = mesh.getObjectByName('mixamorigHead').getWorldPosition(new three.Vector3());
    contact.x = head.x;
    contact.z = head.z;
  }
  mesh.userData.__ttFurnitureOffset = Object.fromEntries(
    ['x', 'y', 'z'].map((axis) => [
      axis,
      (axis !== 'y' && placement.target.headPoint
        ? placement.target.headPoint[axis]
        : placement.target.point[axis]) - contact[axis],
    ])
  );
  this._applyMeshWorldPosition(mesh, this.getTokenViewPosition(token));
  this._updateSelectionIndicatorTransform(token);
}

function _clearFurniturePose(token) {
  const mesh = token.__threeMesh;
  if (!mesh) return;
  const data = this._tokenAnimationData.get(token);
  const gm = this.gameManager;
  const visibleHere =
    !gm.campaignWorld || gm.campaignWorld.sharesLocation(token.mapId, gm.campaignMapId);
  if (data && visibleHere) data.furnitureSuppressedAt = positionKey(this, token);
  delete mesh.userData.__ttFurnitureOffset;
  delete mesh.userData.__ttFurnitureYaw;
  if (!visibleHere) return;
  this._applyMeshWorldPosition(mesh, this.getTokenViewPosition(token));
  this._applyOrientationImmediate(token, token.facingAngle ?? 0);
}

export function installFurniturePoseMethods(prototype) {
  Object.assign(prototype, {
    syncFurniturePoses,
    _startFurniturePose,
    _prepareFurniturePose,
    _advanceFurniturePose,
    _clearFurniturePose,
  });
}
