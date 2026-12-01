import { getTokenCharacterRecord } from '../../entities/creatures/TokenMovement.js';
import {
  equippedWeaponVisual,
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
    const hand = mesh.getObjectByName('mixamorigRightHand');
    const index = mesh.getObjectByName('mixamorigRightHandIndex1');
    const pinky =
      mesh.getObjectByName('mixamorigRightHandPinky1') ||
      mesh.getObjectByName('mixamorigRightHandRing1');
    if (!hand?.isBone || !index?.isBone || !pinky?.isBone)
      throw new Error('This character rig cannot attach an equipped weapon');
    mesh.updateMatrixWorld(true);
    const handPosition = hand.getWorldPosition(new three.Vector3());
    const indexPosition = index.getWorldPosition(new three.Vector3());
    const pinkyPosition = pinky.getWorldPosition(new three.Vector3());
    const grip = indexPosition.clone().add(pinkyPosition).multiplyScalar(0.5);
    grip.lerp(handPosition, 0.45);
    const localIndex = hand.worldToLocal(indexPosition);
    const localPinky = hand.worldToLocal(pinkyPosition);
    const axis = localIndex.sub(localPinky);
    if (axis.lengthSq() < 1e-10) throw new Error('This character hand has no valid grip axis');
    axis.normalize();
    const localGrip = hand.worldToLocal(grip);
    const bladeWidth = localGrip.clone().addScaledVector(axis, -localGrip.dot(axis));
    if (bladeWidth.lengthSq() < 1e-10) throw new Error('This character hand has no valid palm');
    bladeWidth.normalize();
    const bladeNormal = bladeWidth.clone().cross(axis).normalize();
    const handScale = hand.getWorldScale(new three.Vector3()).y;
    const bounds = new three.Box3().setFromObject(template);
    const height = bounds.max.y - bounds.min.y;
    if (!(handScale > 0) || !(height > 0)) throw new Error('Invalid equipped weapon dimensions');
    const weapon = new three.Group();
    weapon.name = 'EquippedWeapon';
    weapon.userData.weaponVisual = style;
    weapon.position.copy(localGrip);
    weapon.quaternion.setFromRotationMatrix(
      new three.Matrix4().makeBasis(bladeWidth, axis, bladeNormal)
    );
    const tile = this.gameManager.spatial.tileWorldSize;
    weapon.scale.setScalar(
      (definition.length * tile * this._getTokenSizeMultiplier(token)) / (height * handScale)
    );
    const model = template.clone(true);
    model.position.y -= definition.grip;
    model.rotation.y = definition.rotationY ?? 0;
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
    weapon.add(model);
    hand.add(weapon);
    state.weapon = weapon;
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
  const state = this._weaponVisuals?.get(token);
  if (!state) return;
  this._weaponVisuals.delete(token);
  disposeWeapon(state.weapon);
}

export function installWeaponVisualMethods(prototype) {
  prototype._loadWeaponTemplate = _loadWeaponTemplate;
  prototype.refreshTokenWeapon = refreshTokenWeapon;
  prototype.releaseTokenWeapon = releaseTokenWeapon;
}
