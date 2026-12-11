import { openingHoldVisualClip } from '../../campaigns/CampaignOpeningClimb.js';
import { hearthfoldCaveGripVisualStandOff } from '../terrain/HearthfoldCaveWalls.js';
import { ladderVisualContact } from '../../campaigns/CampaignLadderClimb.js';

function gripHands(adapter, token) {
  const hands = new Map();
  adapter._rootBones.get(token)?.[0]?.bone.traverse((node) => {
    if (node.isBone && /(LeftHand|RightHand)$/.test(node.name) && !hands.has(node.name))
      hands.set(node.name, node);
  });
  if (hands.size !== 2) throw new Error('The physical hold requires a supported two-hand rig');
  return [...hands.values()];
}

function _alignLadderVisual(token, visual, gripHeight = null, weight = 1) {
  const gm = this.gameManager;
  const mesh = token.__threeMesh;
  const mapId = gm.campaignMapId;
  const point = gm.campaignWorld.toMapPosition(mapId, visual.pointFeet);
  const outward = gm.campaignWorld.toMapPosition(mapId, {
    ...visual.pointFeet,
    x: visual.pointFeet.x + visual.normal.x,
    z: visual.pointFeet.z + visual.normal.z,
  });
  const length = Math.hypot(outward.x - point.x, outward.z - point.z);
  if (!(length > 0) || !Number.isFinite(weight))
    throw new Error('The ladder visual requires a physical contact plane and blend');
  const normal = { x: (outward.x - point.x) / length, z: (outward.z - point.z) / length };
  const top = gm.campaignWorld.toMapPosition(mapId, {
    ...visual.pointFeet,
    y: visual.topFeet,
  }).y;
  const bottom = gm.campaignWorld.toMapPosition(mapId, {
    ...visual.pointFeet,
    y: visual.bottomFeet,
  }).y;
  delete mesh.userData.__ttOpeningGripOffset;
  delete mesh.userData.__ttSurfaceGripOffset;
  const origin = this.getTokenViewPosition(token);
  this._applyMeshWorldPosition(mesh, origin);
  mesh.updateMatrixWorld(true);
  const hands = gripHands(this, token).map((hand) =>
    hand.getWorldPosition(new gm.threeSceneManager.three.Vector3())
  );
  const mean = (axis) => hands.reduce((total, hand) => total + hand[axis], 0) / hands.length;
  const leadingHand = Math.min(...hands.map((hand) => hand.x * normal.x + hand.z * normal.z));
  const offset = point.x * normal.x + point.z * normal.z - leadingHand;
  let vertical = gripHeight === null ? 0 : gripHeight - mean('y');
  vertical = Math.min(vertical, top - Math.max(...hands.map((hand) => hand.y)));
  vertical = Math.max(vertical, bottom - Math.min(...hands.map((hand) => hand.y)));
  mesh.userData.__ttOpeningGripOffset = vertical * weight;
  mesh.userData.__ttSurfaceGripOffset = {
    x: normal.x * offset * weight,
    z: normal.z * offset * weight,
  };
  this._applyMeshWorldPosition(mesh, origin);
  mesh.updateMatrixWorld(true);
  this._updateSelectionIndicatorTransform(token);
}

function _alignLadderLandingVisual(token, landing, weight) {
  const gm = this.gameManager;
  const mesh = token.__threeMesh;
  const foot = this._rootBones
    .get(token)?.[0]
    ?.footBones.find((bone) => bone.name.endsWith(landing.footName));
  if (!foot || !Number.isFinite(weight))
    throw new Error('The ladder landing requires a supported foot and blend');
  mesh.updateMatrixWorld(true);
  const current = foot.getWorldPosition(new gm.threeSceneManager.three.Vector3());
  const anchor = gm.campaignWorld.toMapPosition(gm.campaignMapId, landing.anchorFeet);
  const previous = mesh.userData.__ttSurfaceGripOffset || { x: 0, z: 0 };
  mesh.userData.__ttSurfaceGripOffset = {
    x: previous.x + (anchor.x - current.x) * weight,
    z: previous.z + (anchor.z - current.z) * weight,
  };
  mesh.userData.__ttOpeningGripOffset =
    (mesh.userData.__ttOpeningGripOffset || 0) + (anchor.y - current.y) * weight;
  this._applyMeshWorldPosition(mesh, this.getTokenViewPosition(token));
  mesh.updateMatrixWorld(true);
  this._updateSelectionIndicatorTransform(token);
}

function clearOpeningHoldVisual(token) {
  if (token.__threeMesh) {
    delete token.__threeMesh.userData.__ttOpeningGripOffset;
    delete token.__threeMesh.userData.__ttSurfaceGripOffset;
  }
  const data = this._tokenAnimationData.get(token);
  if (data) {
    delete data.openingPoseKey;
    delete data.openingHoldClip;
    delete data.gripBlending;
    delete data.gripBlendFromGround;
    delete data.gripSceneryRevision;
  }
}

function _setSurfaceGripVisualOffset(token, grip, weight = 1) {
  const mesh = token.__threeMesh;
  if (!mesh) return;
  delete mesh.userData.__ttSurfaceGripOffset;
  const gm = this.gameManager;
  if (!grip?.pointFeet || token.mapId !== gm.campaignMapId || grip.mapId !== gm.campaignMapId)
    return;
  if (!Number.isFinite(weight) || !Number.isFinite(grip.offsetFeet))
    throw new Error('A climbing visual requires a valid grip distance and blend');
  const tileSize = gm.spatial.tileWorldSize;
  const standOff = hearthfoldCaveGripVisualStandOff(
    gm.placeableMeshPool,
    grip,
    token.world,
    tileSize
  );
  const distance =
    Math.max(0, standOff - (grip.offsetFeet * tileSize) / 5) * Math.max(0, Math.min(1, weight));
  if (distance > 0) {
    mesh.userData.__ttSurfaceGripOffset = {
      x: grip.normal.x * distance,
      z: grip.normal.z * distance,
    };
  }
}

function syncOpeningHoldVisual(token) {
  if (!token.openingHold || !token.__threeMesh) return false;
  const gm = this.gameManager;
  const data = this._tokenAnimationData.get(token);
  if (!data) throw new Error('The opening hold animations are not ready');
  const key = JSON.stringify([
    gm.campaignMapId,
    gm.spatial.tileWorldSize,
    token.mapId,
    token.world,
    token.openingHold.openingId,
    token.creatureSize || 'medium',
  ]);
  if (data.openingPoseKey === key) return true;
  const connection =
    gm.campaignWorld.getOpeningConnection?.(token.mapId, token.openingHold.openingId, {
      geometry: gm.terrainEngine.geometry,
    }) ||
    gm.campaignWorld.getConnections().find((entry) => entry.id === token.openingHold.openingId);
  const clip = openingHoldVisualClip(gm.campaignWorld, connection, token.mapId, token.world, {
    mapId: gm.campaignMapId,
    geometry: gm.terrainEngine.geometry,
    creatureSize: token.creatureSize || 'medium',
  });
  poseGrip.call(this, token, clip, 0);
  data.openingPoseKey = key;
  return true;
}

function syncSurfaceGripVisual(
  token,
  clip = null,
  time = null,
  gripHeight = null,
  fadeSeconds = 0
) {
  if (!token.surfaceHold || !token.__threeMesh) return false;
  const data = this._tokenAnimationData.get(token);
  const key = clip || data.openingHoldClip || 'climbWall';
  const sampleTime = time ?? data.actions[key]?.time ?? 0;
  const sceneryRevision = this.gameManager.placeableMeshPool?._revision ?? 0;
  const signature = JSON.stringify([
    this.gameManager.campaignMapId,
    token.mapId,
    token.world,
    key,
    sampleTime,
    gripHeight,
    data.gripBlending ? data.actions[key]?.getEffectiveWeight() : null,
    sceneryRevision,
  ]);
  if (data.openingPoseKey === signature) return true;
  poseGrip.call(this, token, key, sampleTime, gripHeight, fadeSeconds);
  data.openingPoseKey = signature;
  data.gripSceneryRevision = sceneryRevision;
  return true;
}

function poseGrip(token, clip, time, gripHeight = null, fadeSeconds = 0) {
  const gm = this.gameManager;
  const data = this._tokenAnimationData.get(token);
  if (!data.actions[clip]) throw new Error(`The ${clip} holding animation is unavailable`);
  const mesh = token.__threeMesh;
  delete mesh.userData.__ttOpeningGripOffset;
  delete mesh.userData.__ttSurfaceGripOffset;
  const point = this.getTokenViewPosition(token);
  this._applyMeshWorldPosition(mesh, point);
  if (data.current !== clip) {
    data.gripBlending = fadeSeconds > 0;
    data.gripBlendFromGround =
      fadeSeconds > 0 &&
      !['climbWall', 'climbWallDown', 'ledgeHang', 'climb'].includes(data.current);
  }
  data.openingHoldClip = clip;
  this._setAnimation(token, clip, {
    force: data.current !== clip,
    fadeIn: fadeSeconds,
    fadeOut: fadeSeconds,
  });
  data.actions[clip].time = time;
  data.actions[clip].paused = true;
  data.mixer.update(0);
  this._neutralizeRootMotion(token);
  mesh.updateMatrixWorld(true);
  const hands = gripHands(this, token);
  const position = new gm.threeSceneManager.three.Vector3();
  const handY =
    hands.reduce((total, bone) => total + bone.getWorldPosition(position).y, 0) / hands.length;
  if (gripHeight === null && token.surfaceHold?.connectionId && gm.campaignWorld) {
    const grip = token.surfaceHold;
    const unit = gm.campaignWorld.getMap(grip.mapId).grid.tileWorldSize / 5;
    const local = Object.fromEntries(
      ['x', 'y', 'z'].map((axis) => [axis, grip.pointFeet[axis] * unit])
    );
    gripHeight = gm.campaignWorld.toMapPosition(
      token.mapId,
      gm.campaignWorld.toCampaignPosition(grip.mapId, local)
    ).y;
  }
  const weight = Math.max(0, Math.min(1, data.actions[clip].getEffectiveWeight()));
  mesh.userData.__ttOpeningGripOffset =
    ((gripHeight ?? point.y + gm.spatial.tileWorldSize) - handY) *
    (data.gripBlendFromGround ? weight : 1);
  if (weight >= 1) {
    delete data.gripBlending;
    delete data.gripBlendFromGround;
  }
  let standOffWeight = 1;
  if (clip === 'climb' && token.surfaceHold?.pointFeet) {
    const duration = this._extractClipDuration(data.actions[clip]);
    if (!(duration > 0)) throw new Error('A climbing visual requires a valid mantle duration');
    standOffWeight = 1 - Math.max(0, Math.min(1, time / duration));
  }
  this._setSurfaceGripVisualOffset(token, token.surfaceHold, standOffWeight);
  this._applyMeshWorldPosition(mesh, point);
  mesh.updateMatrixWorld(true);
  this._updateSelectionIndicatorTransform(token);
  if (token.surfaceHold?.connectionId) {
    const visual = ladderVisualContact(gm.campaignWorld, token.surfaceHold.connectionId, {
      mapId: gm.campaignMapId,
      geometry: gm.terrainEngine.geometry,
    });
    this._alignLadderVisual(token, visual, gripHeight);
  }
}

export function installOpeningHoldVisualMethods(prototype) {
  prototype.clearOpeningHoldVisual = clearOpeningHoldVisual;
  prototype._setSurfaceGripVisualOffset = _setSurfaceGripVisualOffset;
  prototype.syncOpeningHoldVisual = syncOpeningHoldVisual;
  prototype.syncSurfaceGripVisual = syncSurfaceGripVisual;
  prototype._alignLadderVisual = _alignLadderVisual;
  prototype._alignLadderLandingVisual = _alignLadderLandingVisual;
}
