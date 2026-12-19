import { getManualAction } from '../../config/HumanoidActionCatalog.js';
import { stowedWeaponMount } from '../../config/WeaponVisualCatalog.js';
import { cloneHumanoidRig } from './HumanoidRig.js';
import { chestFrame, combatArmRig } from './LimbPose.js';

const TRANSFER_BLEND = 0.12;
const daggerBelts = new WeakMap();
const WAIST_BONE = /^mixamorig(?:Hips|Spine[12]?|(?:Left|Right)UpLeg)$/;

export function usesCarriedWeaponVisual({ actionId, contact, defence, resolution }) {
  const pin = contact ?? defence ?? resolution;
  if (pin?.weapon) return !!stowedWeaponMount(pin.weapon);
  if (actionId === 'combat-ranged-throw')
    return ['dagger', 'handaxe'].includes(pin?.projectileWeapon);
  return getManualAction(actionId)?.strike?.weapons?.some(stowedWeaponMount) ?? false;
}

export function captureWeaponMount(weapon) {
  return {
    parent: weapon.parent,
    position: weapon.position.clone(),
    quaternion: weapon.quaternion.clone(),
    scale: weapon.scale.clone(),
  };
}

function hitsWaist({ face, object }) {
  const { skinIndex, skinWeight } = object.geometry.attributes;
  let weight = 0;
  for (const vertex of [face.a, face.b, face.c]) {
    for (let i = 0; i < skinWeight.itemSize; i++) {
      const influence = skinWeight.getComponent(vertex, i);
      if (
        influence &&
        WAIST_BONE.test(object.skeleton.bones[skinIndex.getComponent(vertex, i)]?.name)
      )
        weight += influence;
    }
  }
  return weight >= 1.5;
}

function daggerBeltSocket({ template, above, below }, scale, three) {
  above *= scale.y;
  below *= scale.y;
  const cached = daggerBelts.get(template);
  if (cached?.above === above && cached.below === below) return cached;
  template.updateMatrixWorld(true);
  const pelvis = template.getObjectByName('mixamorigHips');
  const local = (part) =>
    pelvis.worldToLocal(
      template.getObjectByName(`mixamorig${part}`).getWorldPosition(new three.Vector3())
    );
  const spine = local('Spine');
  const right = local('RightUpLeg').sub(local('LeftUpLeg'));
  const width = right.length();
  if (!(width > 0) || !(spine.lengthSq() > 0))
    throw new Error('The dagger belt needs distinct hip and waist joints');
  right.normalize();
  const up = spine.clone().projectOnPlane(right).normalize();
  const back = right.clone().cross(up);
  const outward = right.clone().addScaledVector(back, 0.75).normalize();
  const trailing = back.clone().projectOnPlane(outward).normalize();
  const axis = up.negate().addScaledVector(trailing, 0.42).normalize();
  const skins = [];
  template.traverseVisible((part) => {
    if (part.isSkinnedMesh) skins.push(part);
  });
  // Fit the whole stowed silhouette to the neutral waist: a single ray can
  // land in a recessed seam above a protruding hip plate.
  const raycaster = new three.Raycaster();
  const surfaceReach = (sample) => {
    const eye = pelvis.localToWorld(sample.clone().addScaledVector(outward, width * 4));
    const direction = pelvis.localToWorld(sample.clone()).sub(eye);
    raycaster.far = direction.length();
    raycaster.set(eye, direction.normalize());
    const hit = raycaster.intersectObjects(skins, false).find(hitsWaist);
    return hit ? pelvis.worldToLocal(hit.point).sub(sample).dot(outward) : -Infinity;
  };
  // Seat the guard on the belt or sash, not in a gap between clothing panels.
  const belt = [0.5, 0.8, 0.2]
    .map((height) => spine.clone().multiplyScalar(height))
    .map((point) => ({ point, reach: surfaceReach(point) }))
    .sort((a, b) => b.reach - a.reach)[0];
  if (!Number.isFinite(belt.reach))
    throw new Error('The dagger could not find a waist surface on this character rig');
  const profile = [{ along: 0, reach: belt.reach }];
  for (let i = 0; i <= 14; i++) {
    const along = -above + ((above + below) * i) / 14;
    const reach = surfaceReach(belt.point.clone().addScaledVector(axis, along));
    if (Number.isFinite(reach)) profile.push({ along, reach });
  }
  // Follow the slope of the outfit without letting one projecting plate push
  // the entire blade away from the belt.
  const requiredReach = (lean) =>
    Math.max(...profile.map(({ along, reach }) => reach - along * lean));
  let clearance = requiredReach(0);
  let lean = 0;
  for (const slope of [-0.09, 0.09, -0.18, 0.18, -0.27, 0.27]) {
    const reach = requiredReach(slope);
    if (reach < clearance) {
      lean = slope;
      clearance = reach;
    }
  }
  axis.addScaledVector(outward, lean).normalize();
  const normal = outward.clone().projectOnPlane(axis).normalize();
  const socket = {
    above,
    below,
    point: belt.point.addScaledVector(outward, clearance),
    axis,
    normal,
    rotation: new three.Quaternion().setFromRotationMatrix(
      new three.Matrix4().makeBasis(axis.clone().cross(normal), axis, normal)
    ),
  };
  daggerBelts.set(template, socket);
  return socket;
}

export function stowedMount({ mesh, handMount, slot, three }, dagger) {
  const rig = combatArmRig(mesh);
  const hip = slot === 'hip';
  const parent = hip ? mesh.getObjectByName('mixamorigHips') : rig.chest;
  const scale = handMount.parent
    .getWorldScale(new three.Vector3())
    .multiply(handMount.scale)
    .divide(parent.getWorldScale(new three.Vector3()));
  if (dagger) {
    const belt = daggerBeltSocket(dagger, scale, three);
    return {
      parent,
      scale,
      quaternion: belt.rotation,
      position: belt.point
        .clone()
        .addScaledVector(belt.normal, dagger.radius * scale.z)
        .addScaledVector(belt.axis, -dagger.guard * scale.y),
    };
  }
  const { center, side, up, front, halfWidth } = chestFrame(rig, three);
  const length = center.distanceTo(parent.getWorldPosition(new three.Vector3()));
  const handle = (hip ? parent.getWorldPosition(new three.Vector3()) : center.clone())
    .addScaledVector(side, halfWidth * (hip ? -1.08 : -0.62))
    .addScaledVector(up, hip ? -length * 0.14 : halfWidth * 1.18)
    .addScaledVector(front, -halfWidth * (hip ? 0.3 : 1.15));
  const axis = up
    .clone()
    .negate()
    .addScaledVector(side, hip ? 0.13 : 0.72)
    .normalize();
  const normal = front.clone().negate();
  const rotation = new three.Quaternion().setFromRotationMatrix(
    new three.Matrix4().makeBasis(axis.clone().cross(normal).normalize(), axis, normal)
  );
  return {
    parent,
    position: parent.worldToLocal(handle),
    quaternion: parent.getWorldQuaternion(new three.Quaternion()).invert().multiply(rotation),
    scale,
  };
}

function applyMount(weapon, mount) {
  weapon.position.copy(mount.position);
  weapon.quaternion.copy(mount.quaternion);
  weapon.scale.copy(mount.scale);
}

export function seatCarriedWeapon(state, drawn, blendTime = null) {
  const mount = drawn ? state.handMount : state.stowedMount;
  const weapon = state.weapon;
  if (!mount || !weapon) return;
  if (blendTime !== null) {
    weapon.updateWorldMatrix(true, false);
    const world = weapon.matrixWorld.clone();
    mount.parent.add(weapon);
    mount.parent.updateWorldMatrix(true, false);
    mount.parent.matrixWorld
      .clone()
      .invert()
      .multiply(world)
      .decompose(weapon.position, weapon.quaternion, weapon.scale);
    state.blend = { from: captureWeaponMount(weapon), to: mount, start: blendTime };
  } else {
    if (weapon.parent !== mount.parent) mount.parent.add(weapon);
    applyMount(weapon, mount);
    state.blend = null;
  }
  state.drawn = drawn;
}

export function advanceWeaponCarry(state) {
  const move = state.transition;
  if (!move?.action) return;
  const time = move.action.time;
  if (state.drawn !== move.drawn && time >= move.transfer) {
    seatCarriedWeapon(state, move.drawn, time);
  }
  if (!state.blend) return;
  const { from, to, start } = state.blend;
  const t = Math.max(0, Math.min(1, (time - start) / TRANSFER_BLEND));
  const alpha = t * t * (3 - 2 * t);
  state.weapon.position.lerpVectors(from.position, to.position, alpha);
  state.weapon.quaternion.slerpQuaternions(from.quaternion, to.quaternion, alpha);
  state.weapon.scale.lerpVectors(from.scale, to.scale, alpha);
  if (t === 1) state.blend = null;
}

function transferTime(clip, rig, handMount, backMount, three) {
  const hand = rig.skeleton.getBoneByName(handMount.parent.name);
  const back = rig.skeleton.getBoneByName(backMount.parent.name);
  const pose = new three.AnimationMixer(rig);
  const action = pose.clipAction(clip).setLoop(three.LoopOnce, 1);
  const arm = combatArmRig(rig);
  const width = chestFrame(arm, three).halfWidth * 2;
  let best = null;
  try {
    for (
      let frame = Math.ceil(clip.duration * 0.24 * 60);
      frame <= clip.duration * 0.72 * 60;
      frame++
    ) {
      const time = frame / 60;
      action.reset().play();
      pose.setTime(time);
      rig.updateMatrixWorld(true);
      const distance = hand
        .localToWorld(handMount.position.clone())
        .distanceTo(back.localToWorld(backMount.position.clone()));
      if (!best || distance < best.distance) best = { time, distance };
    }
  } finally {
    pose.uncacheRoot(rig);
  }
  return best && best.distance < width * 0.65 ? best.time : null;
}

export function usesBackCarryMotion(state) {
  return state?.slot === 'back' && state.style !== 'bow';
}

export async function prepareWeaponCarryMotion(adapter, token, state, drawn) {
  if (!usesBackCarryMotion(state)) return null;
  const command = getManualAction(drawn ? 'action-draw-preview' : 'action-sheathe-preview');
  const data = adapter._tokenAnimationData.get(token);
  if (!data?.clipOptions.targetRig) return null;
  const { three } = state;
  const key = `${command.animation.key}Carry`;
  if (!data.actions[key]) {
    const clip = await adapter._resolveAnimationClip(command.animation, null, data.clipOptions);
    if (!clip) throw new Error('The authored weapon carry clip is unavailable');
    if (adapter._tokenAnimationData.get(token) !== data || token.__threeMesh !== state.mesh)
      return null;
    const action = data.mixer.clipAction(clip);
    adapter._configureAction(action, command.animation, three);
    data.actions[key] = action;
    data.clips[key] = clip.duration;
  }
  const action = data.actions[key];
  state.transferTimes ??= new Map();
  if (!state.transferTimes.has(key)) {
    const sampler = cloneHumanoidRig(data.clipOptions.targetRig, three);
    state.transferTimes.set(
      key,
      transferTime(action.getClip(), sampler, state.handMount, state.stowedMount, three)
    );
  }
  const transfer = state.transferTimes.get(key);
  return transfer === null ? null : { command, key, action, transfer };
}
