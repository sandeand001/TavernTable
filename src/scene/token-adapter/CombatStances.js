import { COMBAT_STANCES } from '../../config/HumanoidActionCatalog.js';
import { combatStanceForCharacter } from '../../config/WeaponVisualCatalog.js';
import {
  getTokenCharacterRecord,
  getTokenConditions,
} from '../../entities/creatures/TokenMovement.js';
import { GameErrors } from '../../utils/error/ErrorHandler.js';

const stanceKeys = new Set(Object.values(COMBAT_STANCES).map(({ key }) => key));

function desiredStance(adapter, token, data) {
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

function syncCombatStances() {
  const pending = [];
  for (const [token, data] of this._tokenAnimationData) {
    const profile = desiredStance(this, token, data);
    if (profile !== null && !Object.hasOwn(COMBAT_STANCES, profile))
      throw new Error('The creature combat stance is invalid');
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
    _isCombatStanceKey: (key) => stanceKeys.has(key),
    syncCombatStances,
  });
}
