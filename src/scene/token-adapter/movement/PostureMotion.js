import {
  getTokenMovementSettings,
  getTokenPosture,
  setTokenMovementSettings,
} from '../../../entities/creatures/TokenMovement.js';
import { postureChangeAvailability } from '../../../entities/creatures/movement/postureClearance.js';

async function ensurePostureAnimations(token) {
  const data = this._tokenAnimationData.get(token);
  if (!data) throw new Error('Wait for the creature animations to finish loading');
  if (data.actions.squeezeIdle && data.actions.squeezeWalk) return;
  if (data.postureAnimationPromise) return data.postureAnimationPromise;
  data.postureAnimationPromise = (async () => {
    for (const key of ['squeezeIdle', 'squeezeWalk']) {
      const descriptor = data.animationsConfig[key];
      if (!descriptor) throw new Error(`The ${key} posture animation is not configured`);
      await this._ensureTokenAnimation(token, { ...descriptor, key });
    }
  })().finally(() => {
    delete data.postureAnimationPromise;
  });
  return data.postureAnimationPromise;
}

function getSqueezingAvailability(token, enabled) {
  const gm = this.gameManager;
  if (typeof enabled !== 'boolean') throw new Error('Choose whether squeezing is enabled');
  if (!gm.placedTokens.includes(token))
    return { allowed: false, reason: 'Place this creature before changing posture' };
  if (gm.campaignWorld && token.mapId !== gm.campaignMapId)
    return { allowed: false, reason: 'Focus this creature on its own map before changing posture' };
  if (
    gm.campaignViewBusy ||
    gm.campaignMapFailure ||
    gm.characterServices?.library?.isSaving ||
    gm.placedTokens.some((actor) => this.isMovementInProgress(actor)) ||
    this.isWallAttached(token) ||
    gm.characterServices?.combat?.isActionBusy(token)
  )
    return {
      allowed: false,
      reason: 'Finish movement, climbing or saving before changing posture',
    };
  return postureChangeAvailability(gm, token, { squeezing: enabled });
}

async function setSqueezing(token, enabled) {
  const gm = this.gameManager;
  const availability = getSqueezingAvailability.call(this, token, enabled);
  if (!availability.allowed) throw new Error(availability.reason);
  if (gm.playerInput) return gm.playerInput.setMovementSettings(token, { squeezing: enabled });
  if (enabled && gm.is3DModeActive?.()) await ensurePostureAnimations.call(this, token);
  const latest = getSqueezingAvailability.call(this, token, enabled);
  if (!latest.allowed) throw new Error(latest.reason);
  setTokenMovementSettings(token, { squeezing: enabled });
  syncPostureState.call(this, token);
  this.refreshMovementRange();
  gm.sceneAutosave?.changed('creature squeezing');
  await gm.sceneAutosave?.flush();
  return { squeezing: enabled };
}

function syncPostureState(token) {
  if (!this._tokenAnimationData.has(token) || this.isMovementInProgress(token)) return;
  if (getTokenPosture(token) !== 'squeeze') {
    this.syncProneState(token);
    return;
  }
  const data = this._tokenAnimationData.get(token);
  if (!data.actions.squeezeIdle)
    throw new Error('Wait for the native squeezing pose to finish loading');
  this._setAnimation(token, 'squeezeIdle', { force: true, fadeIn: 0.2, fadeOut: 0.2 });
  this._neutralizeRootMotion(token);
  this._movementRangeDirty = true;
}

export function installPostureMotionMethods(prototype) {
  prototype._ensurePostureAnimations = ensurePostureAnimations;
  prototype.getSqueezingAvailability = getSqueezingAvailability;
  prototype.setSqueezing = setSqueezing;
  prototype.syncPostureState = syncPostureState;
  prototype.getStandingClearance = function (token) {
    return postureChangeAvailability(this.gameManager, token, {
      standing: true,
      squeezing: getTokenMovementSettings(token).squeezing === true,
    });
  };
}
