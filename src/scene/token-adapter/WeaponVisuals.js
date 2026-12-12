import { getTokenCharacterRecord } from '../../entities/creatures/TokenMovement.js';
import { COMBAT_STANCES } from '../../config/HumanoidActionCatalog.js';
import { fitWeaponGrip, weaponHandleSection, fitWeaponHandleGeometry } from './WeaponGripFit.js';
import {
  equippedWeaponVisual,
  combatStanceForCharacter,
  isWeaponVisual,
  WEAPON_VISUALS,
} from '../../config/WeaponVisualCatalog.js';

function disposeWeapon(weapon) {
  if (!weapon) return;
  weapon.removeFromParent();
  weapon.traverse((node) => {
    node.geometry?.dispose();
    const materials = Array.isArray(node.material) ? node.material : [node.material];
    for (const material of materials) material?.dispose();
  });
}

async function _prepareWeaponGrip(token, three) {
  const data = this._tokenAnimationData.get(token);
  if (data.weaponGrip) return;
  const descriptor = COMBAT_STANCES.melee;
  const clip = await this._resolveAnimationClip(descriptor, null, data.clipOptions);
  if (this._tokenAnimationData.get(token) !== data) return;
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
}

function _applyWeaponGrip(token) {
  const state = this._weaponVisuals?.get(token);
  if (!state?.weapon || state.mesh !== token.__threeMesh) return;
  // Restore before every mixer evaluation: constant tracks may otherwise skip
  // writing their cached pose after an external finger override.
  for (const pose of this._tokenAnimationData.get(token)?.weaponGrip || []) {
    pose.source.copy(pose.bone.quaternion);
    pose.bone.quaternion.copy(pose.grip);
    pose.applied = true;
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
  if (previous) disposeWeapon(previous.weapon);
  const state = { mesh, style, weapon: null, pending: Promise.resolve(false) };
  this._weaponVisuals.set(token, state);
  if (!style) return false;
  state.pending = (async () => {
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
    const section = weaponHandleSection(template, definition.grip, three);
    // Fit only the handle; scaling the entire model can erase the blade or axe head.
    const girth = socket.radius / (section.radius * weapon.scale.y);
    model.traverse((node) => {
      if (!node.isMesh) return;
      node.geometry = node.geometry.clone();
      node.material = Array.isArray(node.material)
        ? node.material.map((material) => material.clone())
        : node.material.clone();
      for (const material of Array.isArray(node.material) ? node.material : [node.material]) {
        if (material.isMeshStandardMaterial)
          material.metalness = Math.min(material.metalness, 0.35);
      }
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
  disposeWeapon(state.weapon);
}

export function installWeaponVisualMethods(prototype) {
  prototype._prepareWeaponGrip = _prepareWeaponGrip;
  prototype._restoreWeaponGrip = _restoreWeaponGrip;
  prototype._applyWeaponGrip = _applyWeaponGrip;
  prototype._loadWeaponTemplate = _loadWeaponTemplate;
  prototype.refreshTokenWeapon = refreshTokenWeapon;
  prototype.releaseTokenWeapon = releaseTokenWeapon;
}
