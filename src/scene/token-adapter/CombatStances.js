import * as three from 'three';
import { COMBAT_STANCES } from '../../config/HumanoidActionCatalog.js';
import { combatStanceForCharacter } from '../../config/WeaponVisualCatalog.js';
import {
  getTokenCharacterRecord,
  getTokenConditions,
} from '../../entities/creatures/TokenMovement.js';
import { GameErrors } from '../../utils/error/ErrorHandler.js';
import { makeShield, releaseCombatProp, seatShieldOnHand } from './CombatProps.js';
import { chestFrame, combatArmRig } from './LimbPose.js';

const stanceKeys = new Set(Object.values(COMBAT_STANCES).map(({ key }) => key));

function desiredStance(adapter, token, data) {
  if (data.nativeCreature) return null;
  if (
    token.flightActive ||
    token.openingHold ||
    token.surfaceHold ||
    getTokenConditions(token).some((condition) =>
      ['prone', 'unconscious', 'petrified', 'paralyzed'].includes(condition)
    )
  )
    return null;
  if (Object.hasOwn(token, 'publicCombatStance')) return token.publicCombatStance;
  if (!adapter.gameManager.characterServices?.combat?.active) return null;
  if (adapter._weaponVisuals?.get(token)?.drawn === false)
    return combatStanceForCharacter(
      getTokenCharacterRecord(token),
      adapter.gameManager.characterServices?.library,
      { weaponDrawn: false }
    );
  if (!Object.hasOwn(data, 'combatStanceProfile'))
    data.combatStanceProfile = combatStanceForCharacter(
      getTokenCharacterRecord(token),
      adapter.gameManager.characterServices?.library
    );
  return data.combatStanceProfile;
}

function _combatIdleKey(token) {
  const data = this._tokenAnimationData.get(token);
  if (!data) return null;
  const profile = desiredStance(this, token, data);
  const definition = COMBAT_STANCES[profile];
  return definition && data.actions[definition.key] ? definition.key : null;
}

function updateShield(adapter, token, profile) {
  const mesh = token.__threeMesh;
  if (!mesh) return;
  const attached = mesh.getObjectByName('EquippedShield');
  if (profile !== 'shield') {
    releaseCombatProp(attached);
    return;
  }
  if (attached) return;
  const rig = combatArmRig(mesh);
  const hand = rig.left[2];
  const size = adapter.gameManager.spatial.tileWorldSize * adapter._getTokenSizeMultiplier(token);
  const scale = hand.getWorldScale(new three.Vector3()).y;
  if (!(scale > 0)) throw new Error('Invalid shield grip scale');
  const shield = makeShield(size);
  shield.scale.setScalar(1 / scale);
  hand.add(shield);
  seatShieldOnHand(shield, chestFrame(rig, three).front);
}

function _applyShieldGrip(token) {
  const plan = this._combatContacts?.get(token);
  if (plan?.target === token && plan.frozen) return;
  const mesh = token.__threeMesh;
  const shield = mesh?.getObjectByName('EquippedShield');
  if (shield) seatShieldOnHand(shield, chestFrame(combatArmRig(mesh), three).front);
}

function syncCombatStances() {
  const pending = [];
  for (const [token, data] of this._tokenAnimationData) {
    this.syncTokenWeaponCarry(token);
    const profile = desiredStance(this, token, data);
    if (profile !== null && !Object.hasOwn(COMBAT_STANCES, profile))
      throw new Error('The creature combat stance is invalid');
    updateShield(this, token, profile);
    const definition = COMBAT_STANCES[profile];
    if (data.combatStanceRequest !== profile) {
      data.combatStanceRequest = profile;
      if (definition && !data.actions[definition.key]) {
        data.pendingCombatStance = this._ensureTokenAnimation(token, definition)
          .then(() => {
            if (
              this._tokenAnimationData.get(token) === data &&
              desiredStance(this, token, data) === profile
            )
              this.syncCombatStances();
          })
          .catch((error) => {
            if (
              this._tokenAnimationData.get(token) === data &&
              desiredStance(this, token, data) === profile
            )
              GameErrors.rendering(error, {
                component: 'Token3DAdapter',
                operation: 'loadCombatStance',
                tokenId: token.id,
              });
          });
      }
    }
    if (data.pendingCombatStance) pending.push(data.pendingCombatStance);
    if (token.flightActive || token.openingHold || token.surfaceHold) continue;
    const key = this._combatIdleKey(token) || 'idle';
    if (
      data.current !== key &&
      (data.current === 'idle' || stanceKeys.has(data.current)) &&
      !data.spellRecoil &&
      !this._getManualAnimationState(token) &&
      !this.isMovementInProgress(token)
    ) {
      if (definition && !data.actions[definition.key]) continue;
      this._setAnimation(token, 'idle', { fadeIn: 0.28, fadeOut: 0.28 });
    }
  }
  return Promise.all(pending);
}

export function installCombatStanceMethods(prototype) {
  Object.assign(prototype, {
    _combatIdleKey,
    _applyShieldGrip,
    _isCombatStanceKey: (key) => stanceKeys.has(key),
    syncCombatStances,
  });
}
