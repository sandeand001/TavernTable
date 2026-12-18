import { getManualAction } from '../../config/HumanoidActionCatalog.js';
import { stowedWeaponMount } from '../../config/WeaponVisualCatalog.js';
import { cloneHumanoidRig } from './HumanoidRig.js';
import { chestFrame, combatArmRig } from './LimbPose.js';

const TRANSFER_BLEND = 0.12;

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

export function stowedMount({ mesh, handMount, style, three }) {
  const rig = combatArmRig(mesh);
  const { center, side, up, front, halfWidth } = chestFrame(rig, three);
  const hip = stowedWeaponMount(style) === 'hip';
  const parent = hip ? mesh.getObjectByName('mixamorigHips') : rig.chest;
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
    scale: handMount.parent
      .getWorldScale(new three.Vector3())
      .multiply(handMount.scale)
      .divide(parent.getWorldScale(new three.Vector3())),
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

export async function prepareWeaponCarryMotion(adapter, token, state, drawn) {
  if (state.style === 'dagger') return null;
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
