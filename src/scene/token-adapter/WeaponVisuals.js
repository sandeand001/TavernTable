import { getTokenCharacterRecord } from '../../entities/creatures/TokenMovement.js';
import { GameErrors } from '../../utils/error/ErrorHandler.js';
import {
  COMBAT_STANCES,
  getManualAction,
  HEAVY_BLADE_ACTIONS,
} from '../../config/HumanoidActionCatalog.js';
import { fitWeaponGrip, weaponHandleSection, fitWeaponHandleGeometry } from './WeaponGripFit.js';
import { makeBow, releaseCombatProp } from './CombatProps.js';
import { handGripFrame, setWorldRotation } from './LimbPose.js';
import {
  advanceWeaponCarry,
  captureWeaponMount,
  prepareWeaponCarryMotion,
  seatCarriedWeapon,
  stowedMount,
} from './WeaponCarryMotion.js';
import {
  equippedWeaponVisual,
  combatStanceForCharacter,
  HEAVY_BLADE_VISUALS,
  isWeaponVisual,
  stowedWeaponMount,
  WEAPON_VISUALS,
} from '../../config/WeaponVisualCatalog.js';

async function prepareWeaponGrip(adapter, token, hand, three) {
  const data = adapter._tokenAnimationData.get(token);
  const side = hand.name;
  const left = side === 'mixamorigLeftHand';
  if (left && !hand.getObjectByName(`${side}Index1`)) return null;
  data.weaponGrips ??= new Map();
  if (data.weaponGrips.has(side)) return data.weaponGrips.get(side);
  const bowShot = getManualAction('combat-ranged-bow');
  const source = left ? bowShot.animation : COMBAT_STANCES.melee;
  const time = left ? bowShot.strike.releaseTime : 0;
  const clip = await adapter._resolveAnimationClip(source, null, data.clipOptions);
  if (adapter._tokenAnimationData.get(token) !== data)
    throw new Error('The character rig changed while preparing the equipped grip');
  if (!clip) throw new Error('The equipped weapon grip pose is unavailable');
  const fingers = new RegExp(`^(${side}(?:Thumb|Index|Middle|Ring|Pinky)[123])\\.quaternion$`);
  const pose = [];
  for (const track of clip.tracks) {
    const match = fingers.exec(track.name);
    if (!match) continue;
    const bone = hand.getObjectByName(match[1]);
    if (!bone?.isBone) continue;
    pose.push({
      bone,
      grip: new three.Quaternion().fromArray(track.createInterpolant().evaluate(time)),
      source: new three.Quaternion(),
      applied: false,
    });
  }
  if (!pose.length) throw new Error('This character rig has no compatible weapon-grip fingers');
  // Fit the left-hand socket on the neutral rig, not against a torso the resting hand may cross.
  const fitRoot = left ? data.templateRoot : token.__threeMesh;
  const fitHand = left ? fitRoot.getObjectByName(side) : hand;
  const fitPose = left
    ? pose.map(({ bone, grip }) => ({ bone: fitHand.getObjectByName(bone.name), grip }))
    : pose;
  const grip = {
    pose,
    socket: fitWeaponGrip(fitRoot, fitHand, fitPose, data.templateRoot, three),
  };
  data.weaponGrips.set(side, grip);
  return grip;
}

function _restoreWeaponGrip(token) {
  const state = this._weaponVisuals?.get(token);
  for (const pose of state?.grip?.pose || []) {
    if (!pose.applied) continue;
    pose.bone.quaternion.copy(pose.source);
    pose.applied = false;
  }
  const { weapon, bowWrist } = state ?? {};
  if (bowWrist?.applied) {
    (state.handMount?.parent ?? weapon.parent).quaternion.copy(bowWrist.source);
    bowWrist.applied = false;
  }
  if (weapon?.userData.gripRotation && state.drawn !== false && !state.blend)
    weapon.quaternion.fromArray(weapon.userData.gripRotation);
}

async function _prepareHeavyEdge(token, key, definition = null) {
  const state = this._weaponVisuals?.get(token);
  const action =
    definition ?? HEAVY_BLADE_ACTIONS.find(({ animation }) => key.startsWith(animation.key));
  if (!state?.weapon || !action?.strike.weapons?.includes(state.style)) return;
  const { weapon, three } = state;
  if (weapon.userData.edgeRoll?.[key]) return;
  const data = this._tokenAnimationData.get(token);
  const model = await this._cloneTemplate(data.templateRoot);
  if (this._weaponVisuals.get(token) !== state || this._tokenAnimationData.get(token) !== data)
    throw new Error('The equipped weapon changed while preparing its cutting edge');
  const hand = model?.getObjectByName('mixamorigRightHand');
  if (!hand?.isBone) throw new Error('The heavy cut has no hand rig for measuring the edge');
  const root = new three.Group();
  root.scale.copy(state.mesh.getWorldScale(new three.Vector3()));
  root.add(model);
  const sample = weapon.clone(true);
  sample.quaternion.fromArray(weapon.userData.gripRotation);
  hand.add(sample);
  const roots = this._rootBones.get(token).map(({ bone, basePosition }) => ({
    bone: model.getObjectByName(bone.name),
    basePosition,
  }));
  const roll = prepareEdgeTrack(
    root,
    sample,
    roots,
    data.actions[key].getClip(),
    action,
    key,
    three
  );
  weapon.userData.edgeRoll ??= {};
  weapon.userData.edgeRoll[key] = roll;
}

function eased(value) {
  const t = Math.max(0, Math.min(1, value));
  return t * t * (3 - 2 * t);
}

function prepareEdgeTrack(root, weapon, roots, clip, action, key, three) {
  const impact = action.strike.impactTime;
  const first = impact - 0.1;
  const blocked = key.includes('Blocked');
  const last = blocked ? impact : (action.strike.recoveryStart ?? clip.duration);
  const steeringEnd = Math.min(last, impact + 0.15);
  const frames = Math.ceil((steeringEnd - first) * 90);
  const step = (steeringEnd - first) / frames;
  const mixer = new three.AnimationMixer(root);
  const pose = mixer.clipAction(clip).setLoop(three.LoopOnce, 1);
  pose.clampWhenFinished = true;
  const samples = [];
  for (let frame = -2; frame <= frames + 2; frame++) {
    const time = Math.min(blocked ? impact : clip.duration, first + frame * step);
    pose.reset().play();
    mixer.setTime(time);
    for (const { bone, basePosition } of roots) {
      bone.position.x = basePosition.x;
      bone.position.z = basePosition.z;
    }
    weapon.updateWorldMatrix(true, true);
    samples.push({
      tip: weapon.localToWorld(new three.Vector3(0, weapon.userData.bladeSpan, 0)),
      shaft: new three.Vector3(0, 1, 0).transformDirection(weapon.matrixWorld),
      edge: new three.Vector3(-1, 0, 0).transformDirection(weapon.children[0].matrixWorld),
    });
  }
  mixer.uncacheRoot(root);
  // Clock the cutting edge around the handle without changing the source hand or blade path.
  const period = weapon.userData.weaponVisual === 'greatsword' ? Math.PI : 2 * Math.PI;
  let prior;
  const angles = samples.slice(2, -2).map(({ shaft, edge }, frame) => {
    const travel = samples[frame + 4].tip.clone().sub(samples[frame].tip).projectOnPlane(shaft);
    if (travel.lengthSq() < 1e-8) return prior ?? 0;
    const roll = Math.atan2(travel.dot(shaft.clone().cross(edge)), travel.dot(edge));
    const previous = prior ?? 0;
    const delta = roll - previous - period * Math.round((roll - previous) / period);
    const turn = step * 20;
    prior = previous + (prior === undefined ? delta : Math.max(-turn, Math.min(turn, delta)));
    return prior;
  });
  return {
    first,
    last,
    step,
    impact,
    blocked,
    angles: angles.map(
      (angle, index) =>
        ((angles[index - 1] ?? angle) + 2 * angle + (angles[index + 1] ?? angle)) / 4
    ),
  };
}

export function applyBladeEdge(weapon, key, time, duration) {
  const base = weapon?.userData.gripRotation;
  if (!base) return;
  weapon.quaternion.fromArray(base);
  const track = weapon.userData.edgeRoll?.[key];
  if (!track) return;
  const { first, last, step, impact, blocked, angles } = track;
  const phase =
    blocked && time > impact ? (impact * (duration - time)) / (duration - impact) : time;
  const frame = Math.max(0, Math.min(angles.length - 1, (phase - first) / step));
  const index = Math.floor(frame);
  const angle =
    angles[index] + ((angles[index + 1] ?? angles[index]) - angles[index]) * (frame - index);
  const recovery = Math.min(0.25, duration - last);
  const gather = recovery > 0 ? eased((phase - last) / recovery) : 0;
  weapon.rotateY(angle * eased(phase / first) * (1 - gather));
}

function _applyBowFacing(token) {
  const state = this._weaponVisuals?.get(token);
  if (
    !state?.weapon ||
    state.style !== 'bow' ||
    state.mesh !== token.__threeMesh ||
    state.drawn === false ||
    state.transition
  )
    return;
  const { three, weapon, mesh, bowHips, bowShoulder, bowWrist, grip } = state;
  const wrist = weapon.parent;
  const up = new three.Vector3(0, 1, 0);
  mesh.updateWorldMatrix(true, false);
  const front = new three.Vector3(1, 0, 0)
    .applyAxisAngle(up, -(mesh.userData.__ttBaseYaw ?? 0))
    .transformDirection(mesh.matrixWorld)
    .setY(0)
    .normalize();
  const point = new three.Vector3();
  const hip = bowHips.getWorldPosition(point).y;
  const shoulder = bowShoulder.getWorldPosition(point).y;
  const hand = wrist.getWorldPosition(point).y;
  const raise = eased((hand - hip) / Math.max(shoulder - hip, 1e-6));
  const world = new three.Quaternion()
    .setFromRotationMatrix(new three.Matrix4().makeBasis(up.clone().cross(front), up, front))
    .multiply(
      new three.Quaternion().setFromAxisAngle(new three.Vector3(1, 0, 0), (1 - raise) * 1.25)
    );
  if (bowWrist) {
    if (bowWrist.applied) wrist.quaternion.copy(bowWrist.source);
    else bowWrist.source.copy(wrist.quaternion);
    bowWrist.applied = true;
    const authored = wrist.getWorldQuaternion(new three.Quaternion());
    const socketAxis = grip.socket.axis.clone().applyQuaternion(authored);
    const handleAxis = up.applyQuaternion(world);
    const align = new three.Quaternion().setFromUnitVectors(socketAxis, handleAxis);
    setWorldRotation(wrist, authored.premultiply(align), three);
  }
  weapon.quaternion.copy(wrist.getWorldQuaternion(new three.Quaternion()).invert().multiply(world));
}

function _applyWeaponGrip(token) {
  const state = this._weaponVisuals?.get(token);
  if (!state?.weapon || state.mesh !== token.__threeMesh) return;
  advanceWeaponCarry(state);
  if (state.drawn === false) return;
  // Restore before every mixer evaluation: constant tracks may otherwise skip
  // writing their cached pose after an external finger override.
  for (const pose of state.grip?.pose || []) {
    pose.source.copy(pose.bone.quaternion);
    pose.bone.quaternion.copy(pose.grip);
    pose.applied = true;
  }
  if (state.style === 'bow') {
    this._applyBowFacing(token);
    return;
  }
  const data = this._tokenAnimationData.get(token);
  const key = data?.current;
  if (state.weapon.userData.edgeRoll?.[key])
    applyBladeEdge(state.weapon, key, data.actions[key].time, data.clips[key]);
}

function desiredWeapon(adapter, token, character) {
  if (Object.hasOwn(token, 'publicWeaponVisual'))
    return { style: token.publicWeaponVisual, drawn: token.publicWeaponDrawn !== false };
  const services = adapter.gameManager.characterServices;
  const record = getTokenCharacterRecord(token, character);
  const weapon = record && services?.combat?.weaponCarry?.(token, record);
  return weapon
    ? { style: weapon.style, drawn: !stowedWeaponMount(weapon.style) || weapon.drawn }
    : { style: equippedWeaponVisual(record, services?.library?.catalog), drawn: true };
}

function installMounts(state, drawn) {
  if (!stowedWeaponMount(state.style)) return;
  state.handMount = captureWeaponMount(state.weapon);
  state.stowedMount = stowedMount(state);
  seatCarriedWeapon(state, drawn);
}

function notifyCarry(adapter, token) {
  if (typeof window !== 'undefined')
    window.dispatchEvent(
      new CustomEvent('taverntable:weaponCarryChanged', {
        detail: { gameManager: adapter.gameManager, token },
      })
    );
}

function weaponDrawnForPresentation(adapter, token) {
  return !!adapter._weaponCarryHolds?.get(token.id) || desiredWeapon(adapter, token).drawn;
}

function canAnimateCarry(adapter, token) {
  return (
    token.__threeMesh?.visible !== false &&
    !adapter._getManualAnimationState(token) &&
    !adapter._combatContacts?.has(token) &&
    adapter.getManualActionAvailability(token, 'action-draw-preview', { approved: true }).allowed
  );
}

function syncTokenWeaponCarry(token) {
  const state = this._weaponVisuals?.get(token);
  if (!state?.weapon || !state.stowedMount || state.mesh !== token.__threeMesh) return;
  const drawn = weaponDrawnForPresentation(this, token);
  if (state.transition || state.drawn === drawn) return;
  const manual = this._getManualAnimationState(token);
  if (
    (manual && !manual.furniturePlacement && !manual.coverPlacement) ||
    this._combatContacts?.has(token) ||
    this._tokenAnimationData.get(token)?.loadingManualAction
  )
    return;
  if (
    !canAnimateCarry(this, token) ||
    state.style === 'dagger' ||
    this._weaponCarryHolds?.has(token.id)
  ) {
    this._restoreWeaponGrip(token);
    seatCarriedWeapon(state, drawn);
    this._applyWeaponGrip(token);
    notifyCarry(this, token);
    return;
  }
  const transition = { drawn, action: null, transfer: null };
  state.transition = transition;
  notifyCarry(this, token);
  transition.done = (async () => {
    try {
      const prepared = await prepareWeaponCarryMotion(this, token, state, drawn);
      if (this._weaponVisuals.get(token) !== state || state.transition !== transition) return;
      if (
        !prepared ||
        !canAnimateCarry(this, token) ||
        weaponDrawnForPresentation(this, token) !== drawn
      )
        return;
      transition.transfer = prepared.transfer;
      transition.action = prepared.action;
      await this._startPreparedTokenAction(token, prepared.command, prepared.key, {
        waitForFinish: true,
      });
    } catch (error) {
      if (this._weaponVisuals.get(token) !== state || state.transition !== transition) return;
      GameErrors.rendering(error, {
        component: 'Token3DAdapter',
        operation: 'weaponCarry',
        tokenId: token.id,
      });
    } finally {
      if (this._weaponVisuals.get(token) === state && state.transition === transition) {
        state.transition = null;
        this._restoreWeaponGrip(token);
        seatCarriedWeapon(state, weaponDrawnForPresentation(this, token));
        this._applyWeaponGrip(token);
        notifyCarry(this, token);
      }
    }
  })();
}

function weaponCarryPending(token) {
  const state = this._weaponVisuals?.get(token);
  return !!(
    stowedWeaponMount(state?.style) &&
    (!state.weapon || state.transition || state.drawn !== weaponDrawnForPresentation(this, token))
  );
}

function holdWeaponDrawn(ids) {
  this._weaponCarryHolds ??= new Map();
  const holds = this._weaponCarryHolds;
  const wanted = new Set(ids);
  for (const id of wanted) holds.set(id, (holds.get(id) ?? 0) + 1);
  return () => {
    for (const id of wanted) {
      const count = holds.get(id);
      if (count === 1) holds.delete(id);
      else if (count > 1) holds.set(id, count - 1);
    }
  };
}

async function prepareAttackWeapon(token) {
  const state = this._weaponVisuals?.get(token);
  if (!state?.stowedMount) return;
  if (state.transition?.drawn) await state.transition.done;
  else if (state.transition) {
    state.transition = null;
    this._clearManualAnimationState(token);
  }
  if (this._weaponVisuals.get(token) !== state) return;
  if (!state.drawn || state.blend) {
    seatCarriedWeapon(state, true);
    this._applyWeaponGrip(token);
  }
}

async function _loadWeaponTemplate(path) {
  this._weaponTemplates ||= new Map();
  if (!this._weaponTemplates.has(path)) {
    const pending = (async () => {
      const Loader = await this._getGLTFLoaderCtor();
      const gltf = await new Loader().loadAsync(path);
      if (!gltf.scene) throw new Error(`The weapon model has no scene: ${path}`);
      return gltf.scene;
    })();
    this._weaponTemplates.set(path, pending);
    pending.catch(() => {
      if (this._weaponTemplates.get(path) === pending) this._weaponTemplates.delete(path);
    });
  }
  return this._weaponTemplates.get(path);
}

async function refreshTokenWeapon(token, character = null, { settle = false } = {}) {
  const mesh = token?.__threeMesh;
  if (!mesh?.userData?.__tt3DToken) return false;
  mesh.traverse((node) => {
    if (node.name === 'Puglin_Stick' || node.name === 'Imp_Mace') node.visible = false;
  });
  const data = this._tokenAnimationData.get(token);
  if (data)
    data.combatStanceProfile = Object.hasOwn(token, 'publicCombatStance')
      ? token.publicCombatStance
      : combatStanceForCharacter(
          getTokenCharacterRecord(token, character),
          this.gameManager.characterServices?.library
        );
  const { style, drawn } = desiredWeapon(this, token, character);
  if (style !== null && !isWeaponVisual(style))
    throw new Error('The equipped weapon appearance is invalid');
  this._weaponVisuals ||= new WeakMap();
  const previous = this._weaponVisuals.get(token);
  if (previous?.mesh === mesh && previous.style === style) {
    const ready = await previous.pending;
    if (settle && ready && previous.stowedMount && this._weaponVisuals.get(token) === previous) {
      if (previous.transition) {
        const action = previous.transition.action;
        previous.transition = null;
        if (action?.isRunning()) this._clearManualAnimationState(token);
      }
      this._restoreWeaponGrip(token);
      seatCarriedWeapon(previous, weaponDrawnForPresentation(this, token));
      this._applyWeaponGrip(token);
    }
    return ready;
  }
  this._restoreWeaponGrip(token);
  if (previous) releaseCombatProp(previous.weapon);
  const state = { mesh, style, weapon: null, transition: null, pending: Promise.resolve(false) };
  this._weaponVisuals.set(token, state);
  if (!style) return false;
  state.pending = (async () => {
    if (style === 'bow') {
      const hand = mesh.getObjectByName('mixamorigLeftHand');
      const hips = mesh.getObjectByName('mixamorigHips');
      const shoulder = mesh.getObjectByName('mixamorigLeftArm');
      if (!hand?.isBone || !hips?.isBone || !shoulder?.isBone)
        throw new Error('This character cannot hold the bow');
      const three = await this._getThree();
      if (this._weaponVisuals.get(token) !== state || token.__threeMesh !== mesh) return false;
      const grip = await prepareWeaponGrip(this, token, hand, three);
      if (this._weaponVisuals.get(token) !== state || token.__threeMesh !== mesh) return false;
      const size = this.gameManager.spatial.tileWorldSize * this._getTokenSizeMultiplier(token);
      const scale = hand.getWorldScale(new three.Vector3()).y;
      if (!(scale > 0)) throw new Error('Invalid bow grip scale');
      const socket = grip?.socket;
      const bow = makeBow(
        size,
        socket && { radius: socket.radius * scale, span: socket.span * scale }
      );
      bow.scale.setScalar(1 / scale);
      bow.position.copy(socket?.position ?? handGripFrame(hand, three).position);
      bow.userData.weaponVisual = 'bow';
      hand.add(bow);
      state.grip = grip;
      if (grip) state.bowWrist = { source: new three.Quaternion(), applied: false };
      state.bowHips = hips;
      state.bowShoulder = shoulder;
      state.three = three;
      state.weapon = bow;
      this._applyWeaponGrip(token);
      return true;
    }
    const definition = WEAPON_VISUALS[style];
    const [three, template] = await Promise.all([
      this._getThree(),
      this._loadWeaponTemplate(definition.path),
    ]);
    if (!three) throw new Error('Weapon appearances require Three.js');
    if (this._weaponVisuals.get(token) !== state || token.__threeMesh !== mesh) return false;
    const hand = mesh.getObjectByName('mixamorigRightHand');
    if (!hand?.isBone) throw new Error('This character rig cannot attach an equipped weapon');
    const gripPose = await prepareWeaponGrip(this, token, hand, three);
    if (this._weaponVisuals.get(token) !== state || token.__threeMesh !== mesh) return false;
    mesh.updateMatrixWorld(true);
    const { socket } = gripPose;
    const handScale = hand.getWorldScale(new three.Vector3()).y;
    const bounds = new three.Box3().setFromObject(template);
    const height = bounds.max.y - bounds.min.y;
    if (!(handScale > 0) || !(height > 0)) throw new Error('Invalid equipped weapon dimensions');
    const weapon = new three.Group();
    weapon.name = 'EquippedWeapon';
    weapon.userData.__ttTokenDecoration = true;
    weapon.userData.__ttTokenEquipment = true;
    weapon.userData.weaponVisual = style;
    weapon.position.copy(socket.position);
    weapon.quaternion.setFromRotationMatrix(
      new three.Matrix4().makeBasis(socket.u, socket.axis, socket.normal)
    );
    const tile = this.gameManager.spatial.tileWorldSize;
    weapon.scale.setScalar(
      (definition.length * tile * this._getTokenSizeMultiplier(token)) / (height * handScale)
    );
    const model = template.clone(true);
    let grip = definition.grip;
    if (style === 'greatsword') {
      const index = hand.getObjectByName('mixamorigRightHandIndex1');
      if (!index?.isBone) throw new Error('The greatsword grip needs the leading knuckle joint');
      const knuckleReach = hand
        .worldToLocal(index.getWorldPosition(new three.Vector3()))
        .sub(socket.position)
        .dot(socket.axis);
      grip = Math.min(grip, definition.handleEnd - knuckleReach / weapon.scale.y);
    }
    const section = weaponHandleSection(template, grip, three);
    state.three = three;
    if (HEAVY_BLADE_VISUALS.includes(style) || style === 'axe') {
      weapon.userData.gripRotation = weapon.quaternion.toArray();
      weapon.userData.bladeSpan = bounds.max.y - section.center.y;
    }
    // Fit only the handle; scaling the entire model can erase the blade or axe head.
    const girth = socket.radius / (section.radius * weapon.scale.y);
    model.traverse((node) => {
      if (!node.isMesh) return;
      node.geometry = node.geometry.clone();
      node.material = Array.isArray(node.material)
        ? node.material.map((material) => material.clone())
        : node.material.clone();
      for (const material of Array.isArray(node.material) ? node.material : [node.material])
        if (material.isMeshStandardMaterial)
          material.metalness = Math.min(material.metalness, 0.35);
      node.castShadow = true;
      node.receiveShadow = true;
    });
    fitWeaponHandleGeometry(model, section, girth, definition.handleEnd, three);
    model.rotation.y = definition.rotationY ?? 0;
    model.position
      .copy(section.center)
      .applyAxisAngle(new three.Vector3(0, 1, 0), model.rotation.y)
      .negate();
    weapon.add(model);
    hand.add(weapon);
    state.grip = gripPose;
    state.weapon = weapon;
    installMounts(state, drawn);
    this._applyWeaponGrip(token);
    if (state.stowedMount) notifyCarry(this, token);
    return true;
  })();
  try {
    return await state.pending;
  } catch (error) {
    if (this._weaponVisuals.get(token) === state) {
      this.releaseTokenWeapon(token);
      if (stowedWeaponMount(state.style)) notifyCarry(this, token);
    }
    throw error;
  }
}

function releaseTokenWeapon(token) {
  this._restoreWeaponGrip(token);
  const state = this._weaponVisuals?.get(token);
  if (!state) return;
  this._weaponVisuals.delete(token);
  releaseCombatProp(state.weapon);
}

export function installWeaponVisualMethods(prototype) {
  prototype._prepareHeavyEdge = _prepareHeavyEdge;
  prototype._restoreWeaponGrip = _restoreWeaponGrip;
  prototype._applyBowFacing = _applyBowFacing;
  prototype._applyWeaponGrip = _applyWeaponGrip;
  prototype._loadWeaponTemplate = _loadWeaponTemplate;
  prototype.refreshTokenWeapon = refreshTokenWeapon;
  prototype.syncTokenWeaponCarry = syncTokenWeaponCarry;
  prototype.weaponCarryPending = weaponCarryPending;
  prototype.holdWeaponDrawn = holdWeaponDrawn;
  prototype.prepareAttackWeapon = prepareAttackWeapon;
  prototype.releaseTokenWeapon = releaseTokenWeapon;
}
