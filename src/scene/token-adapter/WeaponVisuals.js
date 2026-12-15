import { getTokenCharacterRecord } from '../../entities/creatures/TokenMovement.js';
import { COMBAT_STANCES, HEAVY_BLADE_ACTIONS } from '../../config/HumanoidActionCatalog.js';
import { fitWeaponGrip, weaponHandleSection, fitWeaponHandleGeometry } from './WeaponGripFit.js';
import { makeBow, releaseCombatProp } from './CombatProps.js';
import {
  equippedWeaponVisual,
  combatStanceForCharacter,
  HEAVY_BLADE_VISUALS,
  isWeaponVisual,
  WEAPON_VISUALS,
} from '../../config/WeaponVisualCatalog.js';

async function _prepareWeaponGrip(token, three) {
  const data = this._tokenAnimationData.get(token);
  if (data.weaponGrip) return;
  const clip = await this._resolveAnimationClip(COMBAT_STANCES.melee, null, data.clipOptions);
  if (this._tokenAnimationData.get(token) !== data) return;
  if (!clip) throw new Error('The one-handed weapon grip is unavailable');
  const pose = [];
  for (const track of clip.tracks) {
    const match = /^(mixamorigRightHand(?:Thumb|Index|Middle|Ring|Pinky)[123])\.quaternion$/.exec(
      track.name
    );
    if (!match) continue;
    const bone = token.__threeMesh.getObjectByName(match[1]);
    if (!bone?.isBone) continue;
    pose.push({
      bone,
      grip: new three.Quaternion().fromArray(track.createInterpolant().evaluate(0)),
      source: new three.Quaternion(),
      applied: false,
    });
  }
  if (!pose.length) throw new Error('This character rig has no compatible weapon-grip fingers');
  data.weaponGripSocket = fitWeaponGrip(token.__threeMesh, pose, data.templateRoot, three);
  data.weaponGrip = pose;
}

function _restoreWeaponGrip(token) {
  for (const pose of this._tokenAnimationData.get(token)?.weaponGrip || []) {
    if (!pose.applied) continue;
    pose.bone.quaternion.copy(pose.source);
    pose.applied = false;
  }
  const weapon = this._weaponVisuals?.get(token)?.weapon;
  if (weapon?.userData.gripRotation) weapon.quaternion.fromArray(weapon.userData.gripRotation);
}

async function _prepareHeavyEdge(token, key) {
  const state = this._weaponVisuals?.get(token);
  const action = HEAVY_BLADE_ACTIONS.find(({ animation }) => key.startsWith(animation.key));
  if (!action || !state?.weapon || !action.strike.weapons.includes(state.style)) return;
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
  const last = blocked ? impact : action.strike.recoveryStart;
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
  const gather = eased((phase - last) / Math.min(0.25, duration - last));
  weapon.rotateY(angle * eased(phase / first) * (1 - gather));
}

function _applyWeaponGrip(token) {
  const state = this._weaponVisuals?.get(token);
  if (!state?.weapon || state.mesh !== token.__threeMesh) return;
  if (state.style === 'bow') {
    const { three, weapon } = state;
    const facing = token.facingAngle ?? 0;
    const front = new three.Vector3(Math.cos(facing), 0, Math.sin(facing));
    const up = new three.Vector3(0, 1, 0);
    const world = new three.Quaternion().setFromRotationMatrix(
      new three.Matrix4().makeBasis(up.clone().cross(front), up, front)
    );
    weapon.quaternion.copy(
      weapon.parent.getWorldQuaternion(new three.Quaternion()).invert().multiply(world)
    );
    return;
  }
  // Restore before every mixer evaluation: constant tracks may otherwise skip
  // writing their cached pose after an external finger override.
  const data = this._tokenAnimationData.get(token);
  for (const pose of data?.weaponGrip || []) {
    pose.source.copy(pose.bone.quaternion);
    pose.bone.quaternion.copy(pose.grip);
    pose.applied = true;
  }
  const key = data?.current;
  if (state.weapon.userData.edgeRoll?.[key])
    applyBladeEdge(state.weapon, key, data.actions[key].time, data.clips[key]);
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

async function refreshTokenWeapon(token, character = null) {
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
  const style = Object.hasOwn(token, 'publicWeaponVisual')
    ? token.publicWeaponVisual
    : equippedWeaponVisual(
        getTokenCharacterRecord(token, character),
        this.gameManager.characterServices?.library?.catalog
      );
  if (style !== null && !isWeaponVisual(style))
    throw new Error('The equipped weapon appearance is invalid');
  this._weaponVisuals ||= new WeakMap();
  const previous = this._weaponVisuals.get(token);
  if (previous?.mesh === mesh && previous.style === style) return previous.pending;
  this._restoreWeaponGrip(token);
  if (previous) releaseCombatProp(previous.weapon);
  const state = { mesh, style, weapon: null, pending: Promise.resolve(false) };
  this._weaponVisuals.set(token, state);
  if (!style) return false;
  state.pending = (async () => {
    if (style === 'bow') {
      const hand = mesh.getObjectByName('mixamorigLeftHand');
      if (!hand?.isBone) throw new Error('This character cannot hold the bow');
      const three = await this._getThree();
      if (this._weaponVisuals.get(token) !== state || token.__threeMesh !== mesh) return false;
      const size = this.gameManager.spatial.tileWorldSize * this._getTokenSizeMultiplier(token);
      const bow = makeBow(size);
      const scale = hand.getWorldScale(new three.Vector3()).y;
      if (!(scale > 0)) throw new Error('Invalid bow grip scale');
      bow.scale.setScalar(1 / scale);
      bow.userData.weaponVisual = 'bow';
      hand.add(bow);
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
    await this._prepareWeaponGrip(token, three);
    if (this._weaponVisuals.get(token) !== state || token.__threeMesh !== mesh) return false;
    const hand = mesh.getObjectByName('mixamorigRightHand');
    if (!hand?.isBone) throw new Error('This character rig cannot attach an equipped weapon');
    mesh.updateMatrixWorld(true);
    const socket = data.weaponGripSocket;
    const handScale = hand.getWorldScale(new three.Vector3()).y;
    const bounds = new three.Box3().setFromObject(template);
    const height = bounds.max.y - bounds.min.y;
    if (!(handScale > 0) || !(height > 0)) throw new Error('Invalid equipped weapon dimensions');
    const weapon = new three.Group();
    weapon.name = 'EquippedWeapon';
    weapon.userData.__ttTokenDecoration = true;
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
    state.weapon = weapon;
    this._applyWeaponGrip(token);
    return true;
  })();
  try {
    return await state.pending;
  } catch (error) {
    if (this._weaponVisuals.get(token) === state) this._weaponVisuals.delete(token);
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
  prototype._prepareWeaponGrip = _prepareWeaponGrip;
  prototype._prepareHeavyEdge = _prepareHeavyEdge;
  prototype._restoreWeaponGrip = _restoreWeaponGrip;
  prototype._applyWeaponGrip = _applyWeaponGrip;
  prototype._loadWeaponTemplate = _loadWeaponTemplate;
  prototype.refreshTokenWeapon = refreshTokenWeapon;
  prototype.releaseTokenWeapon = releaseTokenWeapon;
}
