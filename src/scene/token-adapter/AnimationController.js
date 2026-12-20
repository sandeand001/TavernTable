/**
 * AnimationController.js
 *
 * Animation methods extracted from Token3DAdapter.  Each function is written
 * with `this` semantics so it can be installed on a class prototype via
 * `installAnimationMethods()`.
 *
 * Responsibilities:
 *   - Loading, caching, and retargeting animation clips
 *   - Building per-token movement profiles from clip metadata
 *   - Driving the AnimationMixer (play / fade / stop)
 *   - Manual (user-triggered) animation state, revert timers, and height offsets
 */

import {
  DEFAULT_MOVEMENT_PROFILE,
  CLIMB_WALL_ENTRY_TILE_HALF_RATIO,
  PRONE_ANIMATION_KEYS,
  PRONE_IMPACT_BLEND_SECONDS,
  PRONE_TRANSITION_BLEND_SECONDS,
} from '../../config/token-adapter/MannequinConfig.js';
import { GameErrors } from '../../utils/error/ErrorHandler.js';
import {
  COMBAT_STANCES,
  getManualAction,
  HUMANOID_MOTION_FILE,
  HUMANOID_MOTION_PATHS,
  HEAVY_BLADE_ACTIONS,
} from '../../config/HumanoidActionCatalog.js';
import { prepareHeavyAttackBody } from './HeavyAttackBody.js';
import { chainStrike, sliceAttackClip, standaloneMissAlternatives } from './AttackCombination.js';
import { captureBonePose, restoreBonePose } from './StationaryEvasion.js';
import { decodeHumanoidMotionPack } from './HumanoidMotionPack.js';
import {
  HUMANOID_HIPS,
  cloneHumanoidRig,
  normalizeQuaterniusRig,
  retargetHumanoidClip,
  rotateClipHeading,
} from './HumanoidRig.js';
import { getTokenConditions, getTokenPosture } from '../../entities/creatures/TokenMovement.js';
import { preparePlantedStance } from './PlantedAttackStep.js';
import { usesCarriedWeaponVisual } from './WeaponCarryMotion.js';
import { prepareMagicMissiles } from './MagicMissiles.js';
import { prepareSpellPlayback } from './SpellImpactPlayback.js';
import { nativeCreatureClip } from './NativeCreatureClip.js';
import { prepareLocomotionHands } from './LocomotionHands.js';
import { measureIndicatorFootprint } from './CreatureIndicatorFootprint.js';

const EAGER_ANIMATION_BATCH_SIZE = 4;
const GROUND_LOCOMOTION_KEYS = new Set([
  'walk',
  'walkBackward',
  'run',
  'runBackward',
  'sprint',
  'drunkWalk',
  'drunkWalkBackward',
  'drunkRunForward',
  'drunkRunBackward',
  'crawl',
  'crawlBackward',
]);
const GROUND_TRANSITION_KEYS = new Set([
  ...GROUND_LOCOMOTION_KEYS,
  'idle',
  'runStop',
  ...Object.values(COMBAT_STANCES).map(({ key }) => key),
]);

// ── Animation Setup & Clip Resolution ────────────────────────────

async function _setupAnimationSet(tokenEntry, container, config, templateBundle) {
  const three = await this._getThree();
  if (!three) throw new Error('Character animation requires Three.js');
  const adapter = this;
  class TokenAnimationMixer extends three.AnimationMixer {
    update(delta) {
      const step = adapter._combatContacts?.get(tokenEntry);
      if (step?.attacker === tokenEntry && step.restoreAttackStep) {
        step.restoreAttackStep();
        step.restoreAttackStep = null;
      }
      adapter._restoreWeaponGrip(tokenEntry);
      hands?.restore();
      const manual = adapter._manualAnimationStates.get(tokenEntry);
      const preparation = manual?.preparation;
      const result = super.update(delta);
      if (manual?.missiles && adapter._manualAnimationStates.get(tokenEntry) === manual)
        manual.missiles.step(manual.missileAction.time);
      if (preparation && adapter._manualAnimationStates.get(tokenEntry) === manual) {
        preparation.elapsed += Math.max(0, delta * this.timeScale);
        preparation.pose?.(container, preparation.elapsed / preparation.duration);
        if (preparation.elapsed >= preparation.duration - 1e-6) {
          preparation.action.paused = false;
          manual.preparation = null;
        }
      }
      const data = adapter._tokenAnimationData.get(tokenEntry);
      if (!manual && !step && !tokenEntry.openingHold && !tokenEntry.surfaceHold) hands?.apply();
      adapter._applyWeaponGrip(tokenEntry);
      const recovery = data?.pendingHitRecovery;
      if (recovery && recovery.action.getEffectiveWeight() <= 1e-6) {
        data.pendingHitRecovery = null;
        recovery.complete(true);
      }
      adapter._applyShieldGrip(tokenEntry);
      return result;
    }
  }
  const mixer = new TokenAnimationMixer(container);
  const animationsConfig = config.animations || {};
  const actions = {};
  const clips = {};
  const loaded = {};
  const targetCacheKey = String(tokenEntry.type || tokenEntry.creature?.type || 'default');
  const clipOptions = {
    targetRig: templateBundle?.rig,
    targetCacheKey,
    retarget: config.retargetAnimations === true,
  };
  const eager = Object.entries(animationsConfig).filter(([, descriptor]) => !descriptor.lazy);
  for (let index = 0; index < eager.length; index += EAGER_ANIMATION_BATCH_SIZE) {
    const batch = await Promise.all(
      eager.slice(index, index + EAGER_ANIMATION_BATCH_SIZE).map(async ([key, descriptor]) => {
        const clip =
          config.rig === 'native-creature'
            ? nativeCreatureClip(templateBundle.animations, descriptor)
            : await this._resolveAnimationClip(descriptor, null, clipOptions);
        if (!clip) throw new Error(`Configured character animation is unavailable: ${key}`);
        return [key, clip];
      })
    );
    for (const [key, clip] of batch) loaded[key] = clip;
  }
  if (!animationsConfig.idle) {
    const fallback = this._selectPrimaryClip(templateBundle?.animations);
    if (fallback) loaded.idle = this._cloneClip(fallback);
  }
  container.userData.__ttIndicatorFootprint = templateBundle.indicatorFootprint ??=
    measureIndicatorFootprint(
      templateBundle.template,
      loaded.idle,
      templateBundle.tileWorldSize,
      this._rootBones.get(tokenEntry)
    );
  this._updateSelectionIndicatorTransform(tokenEntry);
  const rawTraversalClimb = loaded.climb;
  const preparedClimbs = this._prepareClimbRootMotion(tokenEntry, loaded);
  for (const key of ['climb', 'climbWall', 'climbWallDown', 'climbRecover', 'ledgeHang']) {
    if (preparedClimbs[key]) loaded[key] = preparedClimbs[key];
  }
  for (const [key, clip] of Object.entries(loaded)) {
    const action = mixer.clipAction(clip);
    this._configureAction(action, animationsConfig[key], three, {
      loop: key === 'ledgeHang' ? 'once' : 'repeat',
    });
    if (key === 'ledgeHang') action.clampWhenFinished = true;
    actions[key] = action;
    clips[key] = clip.duration;
  }
  const hands = prepareLocomotionHands(container, actions);
  const landingContactTimes = {};
  for (const key of ['fall', 'hardLanding', 'fallToRoll', 'proneLanding', 'prone']) {
    const contactTime = animationsConfig[key]?.contactTime;
    if (contactTime == null) continue;
    if (!Number.isFinite(contactTime) || contactTime < 0 || contactTime > clips[key]) {
      throw new Error(`Invalid ground-contact time for ${key}`);
    }
    landingContactTimes[key] = contactTime;
  }
  const animationData = {
    nativeCreature: config.rig === 'native-creature',
    weaponGrips: hands?.weaponGrips,
    mixer,
    actions,
    clips,
    profile: this._buildMovementProfile(config.movementProfile, actions, clips),
    rootMotion: preparedClimbs.rootMotion,
    landingContactTimes,
    clipOptions,
    animationsConfig,
    templateRoot: templateBundle?.template,
    tileWorldSize: templateBundle?.tileWorldSize,
    current: null,
  };
  animationData.traversal = this._prepareTraversalData(
    tokenEntry,
    animationData,
    rawTraversalClimb,
    three
  );
  this._prepareProneGrounding(tokenEntry, container, animationData, three);
  this._alignLedgeHangGrip(tokenEntry, container, animationData, three);
  this._animationMixers.set(tokenEntry, mixer);
  this._tokenAnimationData.set(tokenEntry, animationData);
  this._movementRangeDirty = true;
  if (actions.idle) this._setAnimation(tokenEntry, 'idle', { immediate: true });
  this._resumeMovementAnimations(tokenEntry);
}

function _alignLedgeHangGrip(tokenEntry, container, data, three) {
  const action = data.actions.ledgeHang;
  const rootInfo = data.rootMotion?.rootInfo;
  if (!action || !rootInfo) return;
  const hands = this._findFirstSkinnedMesh(container)?.skeleton?.bones.filter((bone) =>
    /(LeftHand|RightHand)$/.test(bone.name)
  );
  const track = action
    .getClip()
    .tracks.find((entry) => entry.name === `${rootInfo.bone.name}.position`);
  if (hands?.length !== 2 || !track)
    throw new Error('Ledge hanging requires two hand bones and a root position track');
  action.setEffectiveWeight(1).play();
  action.paused = true;
  try {
    data.mixer.update(0);
    container.updateWorldMatrix(true, false);
    container.updateMatrixWorld(true);
    const grip = hands[0]
      .getWorldPosition(new three.Vector3())
      .add(hands[1].getWorldPosition(new three.Vector3()))
      .multiplyScalar(0.5);
    const world = this._resolveTokenWorldPosition(tokenEntry);
    const spatial = this.gameManager.spatial;
    const standOff = spatial.tileWorldSize * (1 - CLIMB_WALL_ENTRY_TILE_HALF_RATIO) * 0.5;
    const forward = this._getDirectionalVectorFromYaw(this._getMovementYaw(tokenEntry), 1);
    const target = new three.Vector3(
      world.x + forward.x * standOff,
      world.y + this._resolveClimbMantleHeight(data, spatial.elevationUnit),
      world.z + forward.z * standOff
    );
    const parent = rootInfo.bone.parent;
    const offset = parent.worldToLocal(target).sub(parent.worldToLocal(grip));
    for (let i = 0; i < track.values.length; i += 3) {
      track.values[i] += offset.x;
      track.values[i + 1] += offset.y;
      track.values[i + 2] += offset.z;
    }
  } finally {
    action.stop();
  }
}

async function _resolveAnimationClip(descriptor, fallbackClip, options = {}) {
  if (!descriptor) {
    return this._cloneClip(fallbackClip);
  }

  const mergedOptions =
    descriptor && typeof descriptor === 'object'
      ? {
          ...options,
          preserveRootMotion: descriptor.preserveRootMotion === true,
          retarget: descriptor.retarget ?? options.retarget,
          clipName: descriptor.clipName,
          format: descriptor.format,
          rig: descriptor.rig,
        }
      : options;

  if (typeof descriptor === 'string') {
    const clip = await this._loadAnimationClip(descriptor, mergedOptions);
    return clip || this._cloneClip(fallbackClip);
  }

  if (descriptor?.path) {
    const clip =
      (await this._loadAnimationClip(descriptor.path, mergedOptions)) ||
      this._cloneClip(fallbackClip);
    if (descriptor.headingOffset !== undefined) {
      const root = mergedOptions.targetRig?.skeleton.getBoneByName(HUMANOID_HIPS);
      if (!root || !Number.isFinite(descriptor.headingOffset))
        throw new Error('Animation heading correction requires a humanoid root and finite angle');
      rotateClipHeading(clip, root.name, descriptor.headingOffset, await this._getThree());
    }
    return clip;
  }

  return this._cloneClip(fallbackClip);
}

// ── Clip Loading & Caching ────────────────────────────────────────

async function _loadAnimationClip(path, options = {}) {
  if (!path) return null;
  const cacheKey = this._buildAnimationCacheKey(
    path,
    options.targetCacheKey,
    options.retarget,
    options.clipName
  );
  if (this._animationClipCache.has(cacheKey)) {
    const cached = await this._animationClipCache.get(cacheKey);
    return cached.clone();
  }
  const loading = (async () => {
    const source = await this._loadAnimationSource(path, options);
    const clip = options.clipName
      ? source.clips.find((candidate) => candidate.name === options.clipName)
      : this._selectPrimaryClip(source.clips);
    if (!clip)
      throw new Error(`Animation clip not found in ${path}: ${options.clipName || 'primary'}`);
    return options.retarget === true
      ? this._retargetAnimationClip(clip, source.rig, options.targetRig)
      : clip;
  })();
  this._animationClipCache.set(cacheKey, loading);
  try {
    const clip = await loading;
    this._animationClipCache.set(cacheKey, clip);
    return clip.clone();
  } catch (error) {
    this._animationClipCache.delete(cacheKey);
    throw error;
  }
}

function _readHumanoidMotionPack(three) {
  return new three.FileLoader().setResponseType('arraybuffer').loadAsync(HUMANOID_MOTION_FILE);
}

async function _loadAnimationSource(path, options = {}) {
  const format = options.format || 'FBX';
  const packed = format === 'FBX' && !options.rig && HUMANOID_MOTION_PATHS.has(path);
  const cacheKey = packed
    ? HUMANOID_MOTION_FILE
    : `${path.toLowerCase()}::${format}::${options.rig || ''}`;
  const load = async () => {
    const three = await this._getThree();
    if (!three) throw new Error('Character animation loading requires Three.js');
    if (packed) {
      const bytes = await this._readHumanoidMotionPack(three);
      return decodeHumanoidMotionPack(bytes, three);
    }
    const variants = this._buildPathVariants(path);
    if (options.format === 'GLB') {
      const GLTFLoaderCtor = await this._getGLTFLoaderCtor();
      if (!GLTFLoaderCtor) throw new Error('GLB animation loading is unavailable');
      let failure;
      for (const url of variants) {
        try {
          const gltf = await new GLTFLoaderCtor().loadAsync(url);
          const root = gltf.scene || gltf.scenes?.[0];
          if (!root || !gltf.animations?.length)
            throw new Error('The animation library has no scene or clips');
          if (options.rig !== 'quaternius')
            throw new Error('The GLB animation library has an unsupported rig');
          normalizeQuaterniusRig(root, { bakeRoot: false, animations: gltf.animations });
          return { clips: gltf.animations, rig: cloneHumanoidRig(root, three) };
        } catch (error) {
          failure = error;
        }
      }
      throw new Error(`Unable to load configured GLB animation: ${path}`, { cause: failure });
    }
    const FBXLoaderCtor = await this._getFBXLoaderCtor();
    if (!FBXLoaderCtor) throw new Error('FBX animation loading is unavailable');
    for (const url of variants) {
      const object = await this._loadFBX(new FBXLoaderCtor(), url);
      if (this._selectPrimaryClip(object?.animations)) {
        return { clips: object.animations, rig: cloneHumanoidRig(object, three) };
      }
    }
    throw new Error(`Unable to load configured FBX animation: ${path}`);
  };
  // Share one in-flight decode across clips and appearances, but never cache a failure.
  const cache = this._animationSourceCache;
  if (!cache.has(cacheKey)) {
    const pending = load().catch((error) => {
      if (cache.get(cacheKey) === pending) cache.delete(cacheKey);
      if (packed)
        throw new Error(`Unable to load humanoid motion pack: ${error.message}`, { cause: error });
      throw error;
    });
    cache.set(cacheKey, pending);
  }
  const result = await cache.get(cacheKey);
  return packed ? result.get(path) : result;
}

function _buildAnimationCacheKey(path, targetKey, retarget, clipName) {
  const base = path?.toLowerCase?.() || String(path || '');
  return `${base}::${clipName || 'primary'}::${targetKey || 'source'}::${retarget === true ? 'retarget' : 'reference'}`;
}

// ── Retargeting ───────────────────────────────────────────────────

async function _retargetAnimationClip(clip, sourceRoot, targetRoot) {
  const [three, skeletonUtils] = await Promise.all([this._getThree(), this._getSkeletonUtils()]);
  return retargetHumanoidClip(clip, sourceRoot, targetRoot, three, skeletonUtils);
}

// ── Clip Utilities ───────────────────────────────────────────────

function _cloneClip(clip) {
  if (!clip) return null;
  try {
    return clip.clone();
  } catch (_) {
    return clip;
  }
}

function _scoreAnimationClip(clip) {
  if (!clip) return -Infinity;
  const trackCount = Array.isArray(clip.tracks) ? clip.tracks.length : 0;
  const duration = Number.isFinite(clip.duration) ? clip.duration : 0;
  if (trackCount <= 0 || duration <= 1e-4) {
    return duration > 0 ? duration : -Infinity;
  }
  return trackCount * duration;
}

function _selectPrimaryClip(clips) {
  if (!Array.isArray(clips) || !clips.length) return null;
  let best = null;
  let bestScore = -Infinity;
  for (const clip of clips) {
    if (!clip) continue;
    const score = this._scoreAnimationClip(clip);
    if (score > bestScore) {
      best = clip;
      bestScore = score;
    }
  }
  return best || clips[0] || null;
}

// ── Action Configuration ──────────────────────────────────────────

function _configureAction(action, descriptor, three, defaults = {}) {
  if (!action || !three) return;
  const loopMode = (descriptor?.loop || defaults.loop || 'repeat').toLowerCase();
  switch (loopMode) {
    case 'once':
      action.setLoop(three.LoopOnce, 0);
      break;
    case 'pingpong':
      action.setLoop(three.LoopPingPong, Infinity);
      break;
    default:
      action.setLoop(three.LoopRepeat, Infinity);
      break;
  }
  if (descriptor?.clampWhenFinished) {
    action.clampWhenFinished = true;
  }
  action.enabled = true;
  action.setEffectiveWeight?.(0);
  action.paused = false;
  action.reset();
  action.stop();
}

// ── Movement Profile ─────────────────────────────────────────────

function _buildMovementProfile(movementOverrides = {}, actions = {}, clips = {}) {
  const tileWorldSize = this.gameManager?.spatial?.tileWorldSize || 1;
  const profile = {
    ...DEFAULT_MOVEMENT_PROFILE,
    ...(movementOverrides || {}),
  };

  profile.startClipDuration = 0;
  profile.walkClipDuration = this._extractClipDuration(actions.walk) || clips.walk || 0;
  profile.walkBackwardClipDuration =
    this._extractClipDuration(actions.walkBackward) || clips.walkBackward || 0;
  profile.stopClipDuration = 0;
  profile.idleClipDuration = this._extractClipDuration(actions.idle) || clips.idle || 0;
  profile.runClipDuration = this._extractClipDuration(actions.run) || clips.run || 0;
  profile.runBackwardClipDuration =
    this._extractClipDuration(actions.runBackward) || clips.runBackward || 0;
  profile.runStopClipDuration = this._extractClipDuration(actions.runStop) || clips.runStop || 0;
  profile.drunkWalkClipDuration =
    this._extractClipDuration(actions.drunkWalk) || clips.drunkWalk || 0;
  profile.drunkWalkBackwardClipDuration =
    this._extractClipDuration(actions.drunkWalkBackward) || clips.drunkWalkBackward || 0;
  profile.drunkRunForwardClipDuration =
    this._extractClipDuration(actions.drunkRunForward) || clips.drunkRunForward || 0;
  profile.drunkRunBackwardClipDuration =
    this._extractClipDuration(actions.drunkRunBackward) || clips.drunkRunBackward || 0;
  profile.fallClipDuration = this._extractClipDuration(actions.fall) || clips.fall || 0;
  profile.climbClipDuration = this._extractClipDuration(actions.climb) || clips.climb || 0;
  profile.climbWallClipDuration =
    this._extractClipDuration(actions.climbWall) || clips.climbWall || profile.climbClipDuration;
  profile.climbWallDownClipDuration =
    this._extractClipDuration(actions.climbWallDown) || clips.climbWallDown || 0;
  profile.hardLandingClipDuration =
    this._extractClipDuration(actions.hardLanding) || clips.hardLanding || 0;
  profile.fallToRollClipDuration =
    this._extractClipDuration(actions.fallToRoll) || clips.fallToRoll || 0;
  profile.fallLoopClipDuration =
    this._extractClipDuration(actions.fallLoop) || clips.fallLoop || profile.fallClipDuration || 0;
  profile.proneLandingClipDuration =
    this._extractClipDuration(actions.proneLanding) || clips.proneLanding || 0;

  if (!Number.isFinite(profile.walkSpeed) || profile.walkSpeed <= 0) {
    const duration = Math.max(profile.walkClipDuration || 0, 1e-3);
    profile.walkSpeed = tileWorldSize / duration;
  }

  if (profile.startClipDuration > 0) {
    const lead = Math.min(
      Math.max(profile.startToWalkBlendLead ?? 0.25, 0.05),
      profile.startClipDuration
    );
    const defaultDelay = Math.max(profile.startClipDuration - lead - 0.05, 0);
    const maxDelay = Math.max(0, profile.startClipDuration - 0.02);
    const configuredDelay = Number.isFinite(profile.startMoveDelay)
      ? Math.max(profile.startMoveDelay, 0)
      : defaultDelay;
    profile.startMoveDelay = Math.min(configuredDelay, maxDelay);
    profile.startToWalkBlendLead = lead;
  } else {
    profile.startMoveDelay = 0;
    profile.startToWalkBlendLead = 0;
  }

  profile.stopTravelPortion = Math.min(Math.max(profile.stopTravelPortion ?? 0.55, 0), 1);
  profile.stopBlendLead = Math.max(
    Math.min(profile.stopBlendLead ?? 0.12, profile.stopClipDuration),
    0
  );
  profile.stopMovementDuration = profile.stopClipDuration * profile.stopTravelPortion;

  const runMultiplier = Number.isFinite(profile.runSpeedMultiplier)
    ? Math.max(profile.runSpeedMultiplier, 0.1)
    : 1.6;
  const drunkWalkMultiplier = Number.isFinite(profile.drunkWalkSpeedMultiplier)
    ? Math.max(profile.drunkWalkSpeedMultiplier, 0.1)
    : 0.65;
  const drunkRunMultiplier = Number.isFinite(profile.drunkRunSpeedMultiplier)
    ? Math.max(profile.drunkRunSpeedMultiplier, 0.1)
    : runMultiplier;

  if (!Number.isFinite(profile.runSpeed) || profile.runSpeed <= 0) {
    const runDuration = Math.max(profile.runClipDuration || profile.walkClipDuration || 0, 0);
    if (runDuration > 1e-3) {
      profile.runSpeed = tileWorldSize / runDuration;
    } else {
      profile.runSpeed = Math.max(profile.walkSpeed * runMultiplier, profile.walkSpeed);
    }
  }

  if (!Number.isFinite(profile.drunkWalkSpeed) || profile.drunkWalkSpeed <= 0) {
    const drunkWalkDuration = Math.max(
      profile.drunkWalkClipDuration || profile.walkClipDuration || 0,
      0
    );
    if (drunkWalkDuration > 1e-3) {
      profile.drunkWalkSpeed = tileWorldSize / drunkWalkDuration;
    } else {
      profile.drunkWalkSpeed = Math.max(profile.walkSpeed * drunkWalkMultiplier, 0.1);
    }
  }

  if (profile.drunkWalkSpeed > profile.walkSpeed) {
    profile.drunkWalkSpeed = Math.max(profile.walkSpeed * drunkWalkMultiplier, 0.1);
  }

  if (!Number.isFinite(profile.drunkRunSpeed) || profile.drunkRunSpeed <= 0) {
    const drunkRunDuration = Math.max(
      profile.drunkRunForwardClipDuration ||
        profile.drunkRunBackwardClipDuration ||
        profile.runClipDuration ||
        profile.walkClipDuration ||
        0,
      0
    );
    const base = Math.max(profile.drunkWalkSpeed, 0.1);
    const fallback = Math.max(base * drunkRunMultiplier, base);
    const runBaseline = Math.max(profile.runSpeed || fallback, fallback);
    const speedFloor = Math.max(runBaseline * 0.95, fallback);
    if (drunkRunDuration > 1e-3) {
      const durationSpeed = tileWorldSize / drunkRunDuration;
      profile.drunkRunSpeed = Math.max(durationSpeed, speedFloor);
    } else {
      profile.drunkRunSpeed = speedFloor;
    }
  }

  return profile;
}

function _extractClipDuration(action) {
  if (!action) return 0;
  try {
    if (typeof action.getClip === 'function') {
      const clip = action.getClip();
      if (clip && Number.isFinite(clip.duration)) return clip.duration;
    }
    if (action._clip && Number.isFinite(action._clip.duration)) {
      return action._clip.duration;
    }
  } catch (_) {
    /* ignore */
  }
  return 0;
}

// ── Playback ─────────────────────────────────────────────────────

function _setAnimationTimeScale(tokenEntry, key, timeScale = 1) {
  const data = this._tokenAnimationData.get(tokenEntry);
  const action = data?.actions?.[key];
  if (!action) return;
  data.baseTimeScales ||= {};
  data.baseTimeScales[key] = timeScale;
  const size = GROUND_LOCOMOTION_KEYS.has(key) ? this._getTokenSizeMultiplier(tokenEntry) : 1;
  action.setEffectiveTimeScale?.(timeScale / size);
}

function _refreshLocomotionTimeScales(tokenEntry) {
  const data = this._tokenAnimationData.get(tokenEntry);
  if (!data) return;
  for (const key of Object.keys(data.actions)) {
    if (GROUND_LOCOMOTION_KEYS.has(key))
      this._setAnimationTimeScale(tokenEntry, key, data.baseTimeScales?.[key] ?? 1);
  }
}

function _setAnimation(tokenEntry, key, options = {}) {
  if (key === 'idle') {
    const posture = getTokenPosture(tokenEntry);
    if (posture === 'prone') key = 'prone';
    else if (posture === 'squeeze') key = 'squeezeIdle';
    else if (posture === 'swim') key = 'swimIdle';
    else key = this._combatIdleKey?.(tokenEntry) || key;
  }
  const data = this._tokenAnimationData.get(tokenEntry);
  if (!data || !data.actions) return;
  if (!data.actions[key]) return;
  if (!options.force && data.current === key) return;

  const manualState = this._getManualAnimationState(tokenEntry);
  const manualActive = !!manualState;
  const isManualOverride = options.__manualOverride === true;
  const releaseManual = options.__releaseManual === true;

  if (manualActive && !isManualOverride && !releaseManual) {
    return;
  }

  if (releaseManual || !isManualOverride) {
    this._clearManualAnimationState(tokenEntry);
  }

  let fadeIn = options.immediate ? 0 : (options.fadeIn ?? 0.2);
  let fadeOut = options.immediate ? 0 : (options.fadeOut ?? 0.2);
  const proneTransition = PRONE_ANIMATION_KEYS.has(data.current) || PRONE_ANIMATION_KEYS.has(key);
  if (
    !options.immediate &&
    !isManualOverride &&
    data.current !== key &&
    data.actions[data.current] &&
    (proneTransition ||
      (GROUND_TRANSITION_KEYS.has(data.current) && GROUND_TRANSITION_KEYS.has(key)))
  ) {
    const minimum = proneTransition
      ? data.current === 'fallLoop'
        ? PRONE_IMPACT_BLEND_SECONDS
        : PRONE_TRANSITION_BLEND_SECONDS
      : 0;
    const duration = Math.max(fadeIn, fadeOut, minimum);
    fadeIn = duration;
    fadeOut = duration;
  }
  const timeScale =
    Number.isFinite(options.timeScale) && options.timeScale > 0 ? options.timeScale : 1;

  if (data.current && data.actions[data.current]) {
    const currentAction = data.actions[data.current];
    try {
      if (options.immediate || fadeOut <= 0) {
        currentAction.stop();
      } else {
        currentAction.fadeOut(fadeOut);
      }
    } catch (_) {
      /* ignore */
    }
  }

  const next = data.actions[key];
  try {
    this._setAnimationTimeScale(tokenEntry, key, timeScale);
    next.reset();
    if (options.immediate || fadeIn <= 0) {
      next.setEffectiveWeight?.(1);
      next.play();
    } else {
      next.setEffectiveWeight?.(1);
      next.fadeIn(fadeIn).play();
    }
    data.current = key;
  } catch (_) {
    /* ignore */
  }
}

function hasAnimation(tokenEntry, key) {
  if (!tokenEntry || !key) return false;
  const data = this._tokenAnimationData.get(tokenEntry);
  return !!data?.actions?.[key];
}

async function _ensureTokenAnimation(tokenEntry, descriptor, { beforeApply } = {}) {
  const data = this._tokenAnimationData.get(tokenEntry);
  if (!data) throw new Error('Creature animations are not ready yet');
  if (data.actions[descriptor.key]) return;
  if (data.nativeCreature)
    throw new Error(`This creature has no native ${descriptor.key} animation`);
  let clip = await this._resolveAnimationClip(descriptor, null, data.clipOptions);
  const three = await this._getThree();
  if (this._tokenAnimationData.get(tokenEntry) !== data || !tokenEntry.__threeMesh)
    throw new Error('The creature was removed while its animation was loading');
  if (!clip) throw new Error(`Creature animation is unavailable: ${descriptor.key}`);
  if (descriptor.holdAt !== undefined) {
    if (!['start', 'end'].includes(descriptor.holdAt))
      throw new Error(`Invalid held animation pose: ${descriptor.key}`);
    const time = descriptor.holdAt === 'start' ? 0 : clip.duration;
    clip = clip.clone();
    clip.tracks = clip.tracks.map((track) => {
      const sample = Array.from(track.createInterpolant().evaluate(time));
      const held = track.clone();
      held.times = new Float32Array([0, 1]);
      held.values = new Float32Array([...sample, ...sample]);
      return held;
    });
    clip.duration = 1;
  }
  if (descriptor.plantFeet) {
    const preview = new three.Group();
    tokenEntry.__threeMesh.getWorldScale(preview.scale);
    const model = await this._cloneTemplate(data.templateRoot);
    if (!model) throw new Error('The planted combat stance needs a humanoid rig');
    preview.add(model);
    clip = preparePlantedStance(clip, preview, this.gameManager.spatial.tileWorldSize, three);
  }
  const heavy = HEAVY_BLADE_ACTIONS.find(
    ({ animation }) => animation.key === (descriptor.chainSource ?? descriptor.key)
  );
  if (heavy) {
    const ready = await this._resolveAnimationClip(COMBAT_STANCES.heavy, null, data.clipOptions);
    const model = await this._cloneTemplate(data.templateRoot);
    if (!ready || !model) throw new Error('The heavy cut has no grounded body rig');
    clip = prepareHeavyAttackBody(clip, ready, model, three, heavy.strike.entryDuration);
  }
  if (descriptor.returnStep) clip = prepareReturnStep(clip, descriptor.returnStep, three);
  if (descriptor.comboCut) {
    const stance = COMBAT_STANCES[descriptor.comboStance ?? 'melee'];
    const ready = await this._resolveAnimationClip(stance, null, data.clipOptions);
    if (!ready) throw new Error('The authored combination needs its guard pose');
    clip = sliceAttackClip(
      clip,
      descriptor.comboCut,
      three,
      ready,
      stance.holdAt === 'end' ? ready.duration : 0
    );
    if (descriptor.comboStance === 'heavy') {
      const model = await this._cloneTemplate(data.templateRoot);
      if (!model) throw new Error('The heavy combination has no grounded body rig');
      clip = prepareHeavyAttackBody(clip, ready, model, three);
    }
  }
  if (descriptor.stepApproach) {
    const step = await this._resolveAnimationClip(descriptor.stepApproach, null, data.clipOptions);
    if (!step) throw new Error('The authored unarmed approach is unavailable');
    clip = prepareUnarmedStep(clip, step, descriptor.stepApproach, three);
  }
  if (descriptor.chainCut) clip = sliceAttackClip(clip, descriptor.chainCut, three);
  if (this._tokenAnimationData.get(tokenEntry) !== data || !tokenEntry.__threeMesh)
    throw new Error('The creature was removed while preparing its animation');
  beforeApply?.();
  const action = data.mixer.clipAction(clip);
  this._configureAction(action, descriptor, three);
  data.actions[descriptor.key] = action;
  data.clips[descriptor.key] = clip.duration;
}

function prepareReturnStep(clip, step, three) {
  if (!(step.from > 0 && step.start > step.from && step.start < clip.duration))
    throw new Error('The recovery-step timing is invalid');
  const result = clip.clone();
  const times = new Float32Array(
    Array.from({ length: Math.ceil(clip.duration * 30) + 1 }, (_, index) =>
      Math.min(index / 30, clip.duration)
    )
  );
  result.tracks = clip.tracks.map((track) => {
    // Keep upper-body recovery forward while the feet retrace the approach.
    if (!/^mixamorig(Hips|(?:Left|Right)(?:UpLeg|Leg|Foot|ToeBase))\./.test(track.name))
      return track.clone();
    const original = track.createInterpolant();
    const returning = track.createInterpolant();
    const values = [];
    for (const time of times) {
      const normal = Array.from(original.evaluate(time));
      if (time <= step.start) {
        values.push(...normal);
        continue;
      }
      const progress = Math.min(1, (time - step.start) / (clip.duration - step.start));
      const reverse = Array.from(returning.evaluate(step.from * (1 - progress)));
      const blend = Math.min(1, (time - step.start) / 0.1);
      if (track.ValueTypeName === 'quaternion')
        new three.Quaternion()
          .fromArray(normal)
          .slerp(new three.Quaternion().fromArray(reverse), blend)
          .toArray(values, values.length);
      else values.push(...normal.map((value, index) => value + (reverse[index] - value) * blend));
    }
    const prepared = track.clone();
    prepared.times = times;
    prepared.values = new Float32Array(values);
    return prepared;
  });
  return result;
}

function prepareUnarmedStep(clip, step, { end: duration, keepStrikeStance }, three) {
  if (!(duration > 0 && duration <= step.duration))
    throw new Error('The authored unarmed approach timing is invalid');
  const result = clip.clone();
  result.duration = clip.duration + 2 * duration;
  const frames = Math.ceil(result.duration * 60);
  const times = new Float32Array(
    Array.from({ length: frames + 1 }, (_, index) => (result.duration * index) / frames)
  );
  result.tracks = clip.tracks.map((track) => {
    const lower = /^mixamorig(Hips|(?:Left|Right)(?:UpLeg|Leg|Foot|ToeBase))\./.test(track.name);
    const source = track.createInterpolant();
    const stepTrack = lower ? step.tracks.find((candidate) => candidate.name === track.name) : null;
    if (lower && !stepTrack) throw new Error(`The unarmed approach is missing ${track.name}`);
    const walk = stepTrack?.createInterpolant();
    const initial = Array.from(source.evaluate(0));
    const planted = walk ? Array.from(walk.evaluate(duration)) : null;
    const values = [];
    for (const time of times) {
      const attackTime = Math.max(0, Math.min(clip.duration, time - duration));
      const normal = Array.from(source.evaluate(attackTime));
      if (!lower) {
        values.push(...normal);
      } else if (keepStrikeStance) {
        if (time >= duration && time <= duration + clip.duration) {
          values.push(...normal);
          continue;
        }
        const stepTime = Math.min(time, result.duration - time);
        const sample = Array.from(walk.evaluate(stepTime));
        const blend = three.MathUtils.smoothstep(stepTime, duration - 0.12, duration);
        if (track.ValueTypeName === 'quaternion')
          new three.Quaternion()
            .fromArray(sample)
            .slerp(new three.Quaternion().fromArray(normal), blend)
            .toArray(values, values.length);
        else
          values.push(
            ...sample.map((value, index) => three.MathUtils.lerp(value, normal[index], blend))
          );
      } else if (time <= duration) {
        values.push(...walk.evaluate(time));
      } else if (time >= duration + clip.duration) {
        values.push(...walk.evaluate(Math.max(0, result.duration - time)));
      } else if (track.ValueTypeName === 'quaternion') {
        // Apply the authored punch motion relative to the reached stepping stance.
        new three.Quaternion()
          .fromArray(planted)
          .multiply(new three.Quaternion().fromArray(initial).invert())
          .multiply(new three.Quaternion().fromArray(normal))
          .toArray(values, values.length);
      } else {
        values.push(
          ...normal.map((value, index) =>
            track.name.endsWith('.scale')
              ? (planted[index] * value) / initial[index]
              : planted[index] + value - initial[index]
          )
        );
      }
    }
    const prepared = track.clone();
    prepared.times = times;
    prepared.values = new Float32Array(values);
    return prepared;
  });
  return result;
}

function prepareHeldArms(tokenEntry, definition, data, key, guard) {
  if (definition.holdArms) {
    // Clip actions own retargeted clones; preserve occupied arms through the full blend.
    const clip = data.actions[key].getClip();
    for (const track of clip.tracks) {
      const match =
        /^(mixamorig(Left|Right)(?:Shoulder|Arm|ForeArm|Hand))\.(quaternion|position)$/.exec(
          track.name
        );
      if (!match || !definition.holdArms.includes(match[2])) continue;
      const bone = tokenEntry.__threeMesh.getObjectByName(match[1]);
      if (!bone) throw new Error(`The unarmed guard is missing ${match[1]}`);
      const pose =
        guard?.tracks
          .find(({ name }) => name === track.name)
          ?.createInterpolant()
          .evaluate(0) ?? bone[match[3]].toArray();
      if (track.getValueSize() !== pose.length)
        throw new Error('The unarmed guard track has an incompatible value shape');
      for (let offset = 0; offset < track.values.length; offset += pose.length)
        for (let index = 0; index < pose.length; index++)
          track.values[offset + index] = pose[index];
    }
  }
}

function _startPreparedTokenAction(
  tokenEntry,
  definition,
  key,
  {
    placement = null,
    contact = null,
    missiles = null,
    spellPlayback = null,
    waitForFinish = false,
  } = {}
) {
  const data = this._tokenAnimationData.get(tokenEntry);
  const playback = contact?.defence
    ? { ...definition.playback, prepareDuration: contact.prepareDuration }
    : definition.playback;
  const played = this.playTokenAnimation(tokenEntry, key, playback);
  if (!played || data.current !== key) throw new Error(`Unable to start action: ${definition.id}`);
  const manual = this._manualAnimationStates.get(tokenEntry);
  manual.waitForFinish = waitForFinish;
  manual.aimHeading = spellPlayback?.aimHeading ?? this._combatAimFacings?.get(tokenEntry);
  if (missiles) {
    manual.missiles = missiles;
    manual.missileAction = data.actions[key];
  }
  if (playback.prepareDuration) {
    // Finish the opening-pose blend before consuming authored strike frames.
    const action = data.actions[key];
    action.paused = true;
    manual.preparation = {
      action,
      duration: playback.prepareDuration,
      elapsed: 0,
      pose: contact?.poseOpening,
    };
  }
  manual.coverPlacement = placement;
  manual.combatPlacement = contact;
  manual.spellPlayback = spellPlayback;
  if (spellPlayback?.aimHeading !== undefined)
    this._applyOrientationImmediate(tokenEntry, tokenEntry.facingAngle ?? 0);
  if (contact) {
    contact.playing = true;
    if (!contact.contact.suppressReaction) {
      contact.targetData.mixer.timeScale = 0;
      contact.frozen = true;
    }
    this._startCombatDefence(contact);
  }
  this._movementRangeDirty = true;
  let completion;
  if (definition.revertTo || placement) {
    let settle;
    let completed = false;
    if (waitForFinish) completion = new Promise((resolve) => (settle = resolve));
    const action = data.actions[key];
    const finish = () => {
      if (this._getManualAnimationState(tokenEntry)?.key !== key) return;
      completed = true;
      if (contact?.combo?.keepReach) contact.keepComboPlacement = true;
      if (contact?.recoveryFacing) contact.keepRecoveryFacing = true;
      const heading = spellPlayback?.recoveryHeading;
      if (heading !== undefined) this._rememberCombatFacing(tokenEntry, heading);
      if (placement) {
        this._finishCoverPlacement(tokenEntry, placement);
        data.mixer.removeEventListener('finished', finished);
        return;
      }
      const waitForRecovery = waitForFinish && playback.waitForFadeOut;
      if (waitForRecovery) {
        this._cancelHitRecovery(tokenEntry);
        data.pendingHitRecovery = { action, complete: settle };
      }
      this._clearManualAnimationState(tokenEntry);
      if (!contact?.keepComboPlacement)
        this._setAnimation(tokenEntry, definition.revertTo, {
          fadeIn: definition.playback.fadeOut,
          fadeOut: definition.playback.fadeOut,
          __releaseManual: true,
        });
    };
    const finished = (event) => {
      if (event.action !== action) return;
      if (contact) contact.finishPlayback = finish;
      else if (spellPlayback) manual.finishSpell = finish;
      else finish();
    };
    data.mixer.addEventListener('finished', finished);
    manual.onRelease = () => {
      data.mixer.removeEventListener('finished', finished);
      try {
        missiles?.dispose();
        if (contact) this._releaseCombatContact(contact);
        else {
          spellPlayback?.dispose();
          if (manual.aimHeading !== undefined)
            this._applyOrientationImmediate(tokenEntry, tokenEntry.facingAngle ?? 0);
        }
      } finally {
        if (data.pendingHitRecovery?.action !== action) settle?.(completed);
      }
    };
  }
  return completion ?? true;
}

async function _prepareAttackBurst(
  token,
  entries,
  { families, authored, authoredTravel, sourceBeats, gather, lightTurnPair, stayFacing }
) {
  const pins = entries.map((entry) => entry.contact ?? entry.defence);
  const targets = new Map(
    pins.map(({ targetId }) => [
      targetId,
      this.gameManager.placedTokens.find(({ id }) => id === targetId),
    ])
  );
  await Promise.all([
    token.__threeMeshPromise,
    ...[...targets.values()].map((target) => target?.__threeMeshPromise),
  ]);
  await Promise.all([...targets.keys()].map((id) => this._waitForCombatContact(token, id)));
  const data = this._tokenAnimationData.get(token);
  if (!data || !token.__threeMesh)
    throw new Error('The attack burst needs both visible humanoid rigs');
  if (this._getManualAnimationState(token))
    throw new Error('The participants must finish their current visuals before linking strikes');
  const three = await this._getThree();
  const mesh = token.__threeMesh;
  mesh.updateWorldMatrix(true, true);
  const anchor = {
    position: mesh.position.clone(),
    world: mesh.getWorldPosition(new three.Vector3()),
    rotation: mesh.getWorldQuaternion(new three.Quaternion()),
    scale: mesh.getWorldScale(new three.Vector3()),
    yaw: mesh.rotation.y,
    facing:
      this._combatAimFacings?.get(token) ??
      this._getCombatRecoveryFacing(token)?.heading ??
      token.facingAngle ??
      0,
  };
  const defenders = new Map();
  for (const [targetId, target] of targets) {
    const targetData = this._tokenAnimationData.get(target);
    if (!targetData || !target?.__threeMesh)
      throw new Error('The attack burst needs both visible humanoid rigs');
    if (this._getManualAnimationState(target))
      throw new Error('The participants must finish their current visuals before linking strikes');
    const targetPose = captureBonePose(target.__threeMesh);
    const targetSample = new three.Group();
    const targetModel = await this._cloneTemplate(targetData.templateRoot);
    if (!targetModel) throw new Error('The defender does not have a collision preview');
    targetSample.add(targetModel);
    target.__threeMesh.updateWorldMatrix(true, true);
    target.__threeMesh.matrixWorld.decompose(
      targetSample.position,
      targetSample.quaternion,
      targetSample.scale
    );
    restoreBonePose(targetSample, targetPose);
    targetSample.updateMatrixWorld(true);
    defenders.set(targetId, {
      targetPose,
      targetSample,
      token: target,
      mesh: target.__threeMesh,
      world: { ...target.world },
      facing: target.facingAngle ?? 0,
      mapId: target.mapId,
      scale: target.__threeMesh.scale.clone(),
    });
  }
  const beats = [];
  const changingTargets = targets.size > 1;
  const [firstTarget, secondTarget] = defenders.keys();
  const [firstPin, nextPin] = [pins[0], pins.find((pin) => pin.targetId !== firstTarget)];
  const targetHeading = ({ origin }) =>
    Math.atan2(origin.z - anchor.world.z, origin.x - anchor.world.x);
  const bearingChange = nextPin ? Math.cos(targetHeading(firstPin) - targetHeading(nextPin)) : 1;
  const reviewedLightTurn =
    lightTurnPair ||
    (authored === 'light' &&
      pins[0].weapon === 'sword' &&
      entries.length === 3 &&
      pins[0].targetId === pins[1].targetId &&
      bearingChange < -0.85 &&
      sourceBeats.every((source, index) => source === index));
  let frame = anchor;
  for (const [index, entry] of entries.entries()) {
    const family = families[index];
    const requested = pins[index];
    const previous = pins[index - 1];
    const next = pins[index + 1];
    const turn = previous && previous.targetId !== requested.targetId;
    const returnToCenter = next && next.targetId !== requested.targetId;
    const sourceIndex = sourceBeats[index];
    const lightSwordTurn =
      turn && requested.weapon === 'sword' && (authored === 'light' || family === 'light');
    const compactTurn = turn && !reviewedLightTurn;
    const bridge =
      index > 0 &&
      authored &&
      Number.isInteger(sourceIndex) &&
      sourceIndex !== sourceBeats[index - 1] + 1;
    const compactRecovery = family === 'unarmed' && (authored === 'unarmed' || changingTargets);
    const gatherForDefence = next?.result === 'miss' && !returnToCenter;
    const original = getManualAction(entry.actionId);
    const availability = this.getManualActionAvailability(token, entry.actionId, {
      approved: true,
    });
    if (!availability.allowed) throw new Error(availability.reason);
    await this._ensureTokenAnimation(token, original.animation);
    const definition = chainStrike(original, data.clips[entry.animationKey], {
      family,
      index,
      size: entries.length,
      authored,
      sourceIndex,
      miss: !!entry.defence,
      turn,
      lightTurnPair,
      nextTurn: returnToCenter,
      gatherForDefence,
      compactRecovery,
      compactTurn,
      holdForTurn: returnToCenter && !reviewedLightTurn,
      gather,
      bridge,
    });
    const descriptor = definition.animation;
    await this._ensureTokenAnimation(
      token,
      descriptor.comboCut ? descriptor : { ...descriptor, chainSource: original.animation.key }
    );
    if (mesh.getObjectByName('EquippedWeapon') || mesh.getObjectByName('EquippedShield')) {
      const guard = data.actions[this._combatIdleKey(token) || 'idle']?.getClip();
      prepareHeldArms(token, definition, data, descriptor.key, guard);
    }
    if (family === 'heavy') await this._prepareHeavyEdge(token, descriptor.key, definition);
    const flow = {
      anchor,
      frame,
      authoredTravel:
        authoredTravel && descriptor.comboCut
          ? descriptor.comboCut.to - descriptor.comboCut.from
          : null,
      ...defenders.get(requested.targetId),
      otherDefender: changingTargets
        ? defenders.get(requested.targetId === firstTarget ? secondTarget : firstTarget)
        : null,
      turnFrom: turn,
      lightSwordTurn,
      carryAuthoredTurn:
        lightSwordTurn && authored === 'light' && sourceIndex === 2 && !compactTurn,
      bridge,
      returnToCenter,
      keepReach: index < entries.length - 1,
      stayFacing: !!stayFacing && index === entries.length - 1,
      family,
      authored: descriptor.comboCut ? authored : null,
      compactRecovery: !descriptor.comboCut && compactRecovery,
      gatherForDefence: gatherForDefence && (descriptor.comboCut ? gather : compactRecovery),
      ...(authored === 'unarmed'
        ? {
            emptyHands: true,
            committedDefinition: original,
          }
        : {}),
    };
    const adjustments =
      descriptor.comboCut && (authored !== 'regular' || sourceIndex === 1)
        ? [0, 0.75, -0.75, 1.5, -1.5].filter(
            (frames) => definition.strike.impactTime + frames / 30 > 1e-6
          )
        : [0];
    let contact;
    for (const [attempt, adjustment] of adjustments.entries()) {
      const marker = definition.strike.impactTime + adjustment / 30;
      const timed = adjustment
        ? {
            ...definition,
            strike: { ...definition.strike, impactTime: marker, alignmentEnd: marker },
          }
        : definition;
      try {
        contact = await this._prepareCombatContact(token, timed, descriptor.key, requested, flow);
        break;
      } catch (error) {
        if (error.code !== 'unreachable-melee-contact' || attempt === adjustments.length - 1)
          throw error;
      }
    }
    frame = contact.nextFrame;
    beats.push({ actionId: entry.actionId, definition, key: descriptor.key, contact });
  }
  return beats;
}

function _releaseAttackBurst(token, beats) {
  const current = this._combatContacts?.get(token);
  if (current && !beats.some(({ contact }) => contact === current)) return;
  if (current) {
    this._cancelCombatContact(token);
    return;
  }
  const activeKey = this._tokenAnimationData.get(token)?.current;
  const retained = beats.some(
    ({ key, contact }) => key === activeKey && contact.keepComboPlacement
  );
  if (
    retained &&
    token.__threeMesh &&
    !this.isMovementInProgress(token) &&
    !this._getManualAnimationState(token)
  ) {
    this._positionMesh(token.__threeMesh, token);
    this._applyOrientationImmediate(token, token.facingAngle ?? 0);
    this._setAnimation(token, 'idle', { __releaseManual: true });
  }
}

function prepareBlockedStrike(adapter, data, definition, key, three) {
  const marker = definition.strike.impactTime;
  const source = data.actions[key].getClip();
  const recoil = Math.max(0.28, marker * 0.65);
  const alternate = data.current === `${key}Blocked0` ? 1 : 0;
  const alias = `${key}Blocked${alternate}`;
  const prior = data.actions[alias];
  if (prior) {
    prior.stop();
    data.mixer.uncacheAction(prior.getClip());
  }
  const tracks = source.tracks.map((track) => {
    const incoming = [
      0,
      ...Array.from(track.times).filter((time) => time > 0 && time < marker - 1e-6),
    ];
    const returning = [...incoming].reverse();
    const sample = track.createInterpolant();
    const result = track.clone();
    const values = [...incoming, marker, ...returning].flatMap((time) =>
      Array.from(sample.evaluate(time))
    );
    result.times = new Float32Array([
      ...incoming,
      marker,
      ...returning.map((time) => marker + recoil * (1 - time / marker)),
    ]);
    result.values = new Float32Array(values);
    return result;
  });
  const stopped = new three.AnimationClip(alias, marker + recoil, tracks);
  const action = data.mixer.clipAction(stopped);
  adapter._configureAction(action, definition.animation, three);
  data.actions[alias] = action;
  data.clips[alias] = stopped.duration;
  return alias;
}

async function playTokenAction(tokenEntry, commandId, options = {}) {
  let definition = getManualAction(commandId);
  if (!definition) throw new Error(`Unknown manual action: ${commandId}`);
  if (
    (options.contact || options.defence || options.resolution || options.attackSeriesId) &&
    usesCarriedWeaponVisual({ ...options, actionId: commandId })
  )
    await this.prepareAttackWeapon(tokenEntry);
  if (this._getManualAnimationState(tokenEntry)?.furniturePlacement)
    throw new Error('Move the creature to stand up before playing a full-body action');
  const paired = options.contact ?? options.defence;
  const prepared = options.flow?.prepared;
  if (options.contact && options.defence)
    throw new Error('A melee visual cannot hit and dodge the same strike');
  if (paired && options.spellImpact)
    throw new Error('A spell impact cannot duplicate a paired strike');
  if (!prepared && paired) {
    await this._waitForCombatContact(tokenEntry, paired.targetId);
    this._clearManualAnimationState(tokenEntry);
  } else if (!prepared) this._cancelCombatContact(tokenEntry);
  const data = this._tokenAnimationData.get(tokenEntry);
  if (!data) throw new Error('Creature animations are not ready yet');
  if (data.loadingManualAction) throw new Error('Another creature action is still loading');
  const requireGrounded = () => {
    if (
      options.approved !== true &&
      this.gameManager.campaignWorld &&
      tokenEntry.mapId !== this.gameManager.campaignMapId
    )
      throw new Error('Focus this creature on its own map before playing an action');
    if (this.gameManager.campaignMapFailure) throw this.gameManager.campaignMapFailure;
    if (this.gameManager.campaignViewBusy)
      throw new Error('Wait for the map view to finish changing');
    if (
      this.isMovementInProgress(tokenEntry) ||
      this.isWallAttached(tokenEntry) ||
      this._movementRoutes.has(tokenEntry)
    ) {
      throw new Error("Finish this creature's movement or climb before playing a manual action");
    }
    if (this._tokenAnimationData.get(tokenEntry) !== data || !tokenEntry.__threeMesh) {
      throw new Error('The creature was removed while this action was loading');
    }
  };
  requireGrounded();
  const availability = this.getManualActionAvailability(tokenEntry, commandId, {
    approved: options.approved === true,
  });
  if (!availability.allowed) throw new Error(availability.reason);
  data.loadingManualAction = commandId;
  let contact = null;
  let spellPlayback = null;
  try {
    if (prepared) {
      const pin = prepared.contact.committedContact;
      if (
        prepared.actionId !== commandId ||
        prepared.contact.attacker !== tokenEntry ||
        pin.targetId !== paired?.targetId ||
        pin.result !== paired.result ||
        pin.profile !== paired.profile ||
        pin.limb !== paired.limb ||
        pin.weapon !== paired.weapon
      )
        throw new Error('The checked strike does not match the released attack');
      if (!this._activateCombatContact(prepared.contact)) return false;
      contact = prepared.contact;
      return await this._startPreparedTokenAction(tokenEntry, prepared.definition, prepared.key, {
        contact,
        waitForFinish: true,
      });
    }
    const choices = definition.choices?.filter((key) => data.actions[key]);
    if (
      options.animationKey !== undefined &&
      definition.animation?.key !== options.animationKey &&
      !choices?.includes(options.animationKey)
    )
      throw new Error('The approved visual variant does not belong to this action');
    const originalKey =
      options.animationKey ??
      (choices?.length
        ? choices[Math.floor(Math.random() * choices.length)]
        : definition.animation?.key);
    if (!originalKey) throw new Error(`Manual action has no available animation: ${commandId}`);
    const key = originalKey;
    let playbackKey = key;
    const descriptors = [definition.animation, definition.returnAnimation].filter(Boolean);
    for (const descriptor of descriptors) {
      const prepared =
        descriptor.key === key && descriptor.stepApproach && !paired
          ? { ...descriptor, key: `${key}InPlace`, stepApproach: undefined }
          : descriptor;
      if (descriptor.key === key) playbackKey = prepared.key;
      await this._ensureTokenAnimation(tokenEntry, prepared, { beforeApply: requireGrounded });
      requireGrounded();
    }
    const placement = await this._prepareManualActionMotion(tokenEntry, definition, playbackKey);
    requireGrounded();
    prepareHeldArms(tokenEntry, definition, data, playbackKey);
    if (options.approvedDestination) {
      const target = options.approvedDestination;
      if (
        !placement ||
        ['x', 'y', 'z'].some(
          (axis) => Math.abs(placement.goal[axis] - target.pose.world[axis]) > 1e-6
        ) ||
        Math.abs(this._normalizeAngle(placement.finalFacing - target.facingAngle)) > 1e-6
      )
        throw new Error('The approved Cover destination does not match the loaded native pose');
    }
    if (definition.revertTo && !data.actions[definition.revertTo]) {
      throw new Error(`Manual action recovery is unavailable: ${definition.revertTo}`);
    }
    if (
      definition.strike &&
      paired &&
      !paired.projectile &&
      ['shield', 'ward'].includes(paired.profile)
    ) {
      playbackKey = prepareBlockedStrike(
        this,
        data,
        definition,
        playbackKey,
        await this._getThree()
      );
      definition = {
        ...definition,
        strike: {
          ...definition.strike,
          recoveryStart: definition.strike.impactTime,
          reverseStep: true,
        },
      };
      requireGrounded();
    }
    if (HEAVY_BLADE_ACTIONS.some(({ id }) => id === commandId)) {
      await this._prepareHeavyEdge(tokenEntry, playbackKey);
      requireGrounded();
    }
    if (paired) {
      const stayFacing = options.flow?.stayFacing;
      try {
        contact = await this._prepareCombatContact(
          tokenEntry,
          definition,
          playbackKey,
          paired,
          null,
          stayFacing
        );
      } catch (error) {
        if (error.code !== 'unverified-stationary-evasion' || !options.flow?.queued) throw error;
        for (const alternateId of standaloneMissAlternatives(commandId, options.defence)) {
          const alternate = getManualAction(alternateId);
          const candidateKey = alternate.animation.key;
          await this._ensureTokenAnimation(tokenEntry, alternate.animation, {
            beforeApply: requireGrounded,
          });
          if (HEAVY_BLADE_ACTIONS.includes(alternate))
            await this._prepareHeavyEdge(tokenEntry, candidateKey);
          requireGrounded();
          const timed = {
            ...alternate,
            strike: { ...alternate.strike, evasion: definition.strike.evasion },
          };
          try {
            contact = await this._prepareCombatContact(
              tokenEntry,
              timed,
              candidateKey,
              paired,
              null,
              stayFacing
            );
            definition = timed;
            playbackKey = candidateKey;
            break;
          } catch (failure) {
            if (failure.code !== 'unverified-stationary-evasion') throw failure;
          }
        }
        if (!contact) throw error;
      }
      requireGrounded();
    }
    if (options.spellImpact) {
      spellPlayback = await prepareSpellPlayback(
        this,
        tokenEntry,
        definition,
        data.clips[playbackKey],
        options.spellImpact,
        !!options.missiles
      );
      requireGrounded();
    }
    const finished = this._startPreparedTokenAction(tokenEntry, definition, playbackKey, {
      placement,
      contact,
      missiles: options.missiles
        ? prepareMagicMissiles(this.gameManager, tokenEntry, definition, options.missiles)
        : null,
      spellPlayback,
      waitForFinish: options.waitForFinish === true,
    });
    if (options.approved !== true && options.skipSharedVisual !== true)
      this.recordSharedVisual(tokenEntry, {
        actionId: commandId,
        animationKey: originalKey,
        ...(contact
          ? {
              [contact.contact.result === 'miss' ? 'defence' : 'contact']: contact.committedContact,
            }
          : {}),
        ...(options.resolution ? { resolution: options.resolution } : {}),
        ...(options.missiles ? { missiles: options.missiles } : {}),
        ...(options.spellImpact ? { spellImpact: options.spellImpact } : {}),
        ...(placement ? { cover: placement } : {}),
        ...(options.attackSeriesId ? { attackSeriesId: options.attackSeriesId } : {}),
        ...(options.combo ? { combo: options.combo } : {}),
      });
    if (options.waitForFinish !== true) return true;
    const completed = await finished;
    if (completed && contact?.reactionFinished) return await contact.reactionFinished;
    return completed;
  } catch (error) {
    if (contact) this._cancelCombatContact(tokenEntry);
    spellPlayback?.dispose();
    throw error;
  } finally {
    data.loadingManualAction = null;
  }
}

function playTokenAnimation(tokenEntry, animationKey, options = {}) {
  if (!tokenEntry || !animationKey) return false;
  if (this.gameManager.campaignViewBusy || this.gameManager.campaignMapFailure) {
    GameErrors.input(
      this.gameManager.campaignMapFailure || new Error('Wait for the map view to finish changing'),
      {
        component: 'Token3DAdapter',
        operation: 'playTokenAnimation',
        tokenId: tokenEntry.id,
      }
    );
    return false;
  }
  if (getTokenConditions(tokenEntry).includes('prone')) {
    GameErrors.input(new Error('Stand up from Prone before playing a visual action'), {
      component: 'Token3DAdapter',
      operation: 'playTokenAnimation',
      tokenId: tokenEntry.id,
    });
    return false;
  }
  const data = this._tokenAnimationData.get(tokenEntry);
  if (!data || !data.actions?.[animationKey]) {
    return false;
  }

  this._cancelHitRecovery(tokenEntry);
  const fadeOptions = {
    fadeIn: options.fadeIn,
    fadeOut: options.fadeOut,
    immediate: options.immediate,
    timeScale: options.timeScale,
    force: options.force !== false,
  };
  fadeOptions.__manualOverride = true;

  this._clearManualAnimationRevert(tokenEntry);
  const clipDurationMs = Math.max((data.clips?.[animationKey] || 0) * 1000, 0);
  const defaultLockMs = clipDurationMs > 0 ? clipDurationMs + 120 : 900;
  const movementLockMsRaw = options.movementLockMs;
  const movementLockMs =
    movementLockMsRaw === Infinity
      ? Infinity
      : movementLockMsRaw != null
        ? Math.max(movementLockMsRaw, 0)
        : defaultLockMs;
  let lockUntil = null;
  if (movementLockMs === Infinity) {
    lockUntil = Infinity;
  } else if (movementLockMs > 0) {
    lockUntil = Date.now() + movementLockMs;
  }

  this._clearManualAnimationState(tokenEntry);
  this._setAnimation(tokenEntry, animationKey, fadeOptions);
  this._setManualAnimationState(tokenEntry, {
    key: animationKey,
    allowRootMotion: !!options.allowRootMotion,
    inPlace: options.inPlace === true,
    blocksMovement: options.blocksMovement === true,
    lockUntil,
    releaseOnMovement: options.releaseOnMovement === true,
  });

  if (options.autoRevert) {
    const revertDelayMs = Number.isFinite(options.revertDelayMs)
      ? Math.max(options.revertDelayMs, 0)
      : clipDurationMs;
    const revertKey = options.revertAnimationKey || 'idle';
    const revertOptions = options.revertOptions || {};
    if (revertDelayMs > 0) {
      this._scheduleManualAnimationRevert(tokenEntry, revertDelayMs, revertKey, revertOptions);
    } else {
      this._clearManualAnimationState(tokenEntry);
      this._setAnimation(tokenEntry, revertKey, {
        ...revertOptions,
        __releaseManual: true,
      });
    }
  }

  return true;
}

// ── Manual Animation State ───────────────────────────────────────

function _clearManualAnimationRevert(tokenEntry) {
  if (!tokenEntry) return;
  const handle = this._manualAnimationRevertTimers.get(tokenEntry);
  if (handle) {
    clearTimeout(handle);
    this._manualAnimationRevertTimers.delete(tokenEntry);
  }
}

function _setManualAnimationState(tokenEntry, state) {
  if (!tokenEntry) return;
  if (state) {
    this._manualAnimationStates.set(tokenEntry, state);
  } else {
    this._manualAnimationStates.delete(tokenEntry);
  }
  this._applyManualHeightOffset(tokenEntry, state);
}

function _cancelHitRecovery(tokenEntry) {
  const data = this._tokenAnimationData.get(tokenEntry);
  const recovery = data?.pendingHitRecovery;
  if (!recovery) return;
  data.pendingHitRecovery = null;
  recovery.complete(false);
}

function _clearManualAnimationState(tokenEntry) {
  if (!tokenEntry) return;
  const data = this._tokenAnimationData.get(tokenEntry);
  if (data?.pendingFurniturePose) {
    data.pendingFurniturePose = null;
    data.furnitureSyncKey = null;
  }
  const state = this._manualAnimationStates.get(tokenEntry);
  this._manualAnimationStates.delete(tokenEntry);
  state?.onRelease?.();
  if (state?.furniturePlacement) this._clearFurniturePose(tokenEntry);
  this._movementRangeDirty = true;
  this._applyManualHeightOffset(tokenEntry, null);
}

function _applyManualHeightOffset(tokenEntry, manualState) {
  const mesh = tokenEntry?.__threeMesh;
  if (!mesh || !mesh.userData) return;
  const previous = Number.isFinite(mesh.userData.__ttManualVerticalOffset)
    ? mesh.userData.__ttManualVerticalOffset
    : 0;
  const gm = this.gameManager;
  const elevationUnitRaw = gm?.spatial?.elevationUnit;
  const elevationUnit = Number.isFinite(elevationUnitRaw) ? elevationUnitRaw : 1;
  let lift = 0;
  if (manualState?.key === 'dynamicPose') {
    lift = elevationUnit * 3;
  }
  if (previous === lift) return;
  mesh.userData.__ttManualVerticalOffset = lift;
  try {
    const updated = this._positionMesh(mesh, tokenEntry);
    if (!updated && mesh.position && Number.isFinite(previous) && Number.isFinite(lift)) {
      mesh.position.y += lift - previous;
    }
    this._updateSelectionIndicatorTransform(tokenEntry);
  } catch (error) {
    GameErrors.rendering(error, {
      component: 'Token3DAdapter',
      operation: 'adjustManualAnimationHeight',
      tokenId: tokenEntry.id,
    });
  }
}

function _getManualAnimationState(tokenEntry) {
  if (!tokenEntry) return null;
  const state = this._manualAnimationStates.get(tokenEntry);
  if (!state) return null;
  if (Number.isFinite(state.lockUntil) && state.lockUntil <= Date.now()) {
    this._clearManualAnimationState(tokenEntry);
    return null;
  }
  return state;
}

function _releaseManualAnimationForMovement(tokenEntry) {
  if (!tokenEntry) return;
  this._cancelCombatContact(tokenEntry);
  const state = this._getManualAnimationState(tokenEntry);
  if (!state) return;
  if (state.releaseOnMovement) {
    this._clearManualAnimationState(tokenEntry);
  }
}

function _scheduleManualAnimationRevert(tokenEntry, delayMs, revertKey, revertOptions = {}) {
  if (!tokenEntry || !(delayMs > 0)) return;
  const handle = setTimeout(() => {
    this._manualAnimationRevertTimers.delete(tokenEntry);
    try {
      this._clearManualAnimationState(tokenEntry);
      this._setAnimation(tokenEntry, revertKey, {
        ...revertOptions,
        __releaseManual: true,
      });
    } catch (_) {
      /* ignore */
    }
  }, delayMs);
  this._manualAnimationRevertTimers.set(tokenEntry, handle);
}

export function installAnimationMethods(prototype) {
  prototype._prepareAttackBurst = _prepareAttackBurst;
  prototype._releaseAttackBurst = _releaseAttackBurst;
  prototype._startPreparedTokenAction = _startPreparedTokenAction;
  prototype._setupAnimationSet = _setupAnimationSet;
  prototype._alignLedgeHangGrip = _alignLedgeHangGrip;
  prototype._resolveAnimationClip = _resolveAnimationClip;
  prototype._loadAnimationClip = _loadAnimationClip;
  prototype._loadAnimationSource = _loadAnimationSource;
  prototype._readHumanoidMotionPack = _readHumanoidMotionPack;
  prototype._buildAnimationCacheKey = _buildAnimationCacheKey;
  prototype._retargetAnimationClip = _retargetAnimationClip;
  prototype._cloneClip = _cloneClip;
  prototype._scoreAnimationClip = _scoreAnimationClip;
  prototype._selectPrimaryClip = _selectPrimaryClip;
  prototype._configureAction = _configureAction;
  prototype._buildMovementProfile = _buildMovementProfile;
  prototype._extractClipDuration = _extractClipDuration;
  prototype._setAnimationTimeScale = _setAnimationTimeScale;
  prototype._refreshLocomotionTimeScales = _refreshLocomotionTimeScales;
  prototype._setAnimation = _setAnimation;
  prototype.hasAnimation = hasAnimation;
  prototype._ensureTokenAnimation = _ensureTokenAnimation;
  prototype.playTokenAction = playTokenAction;
  prototype.playTokenAnimation = playTokenAnimation;
  prototype._clearManualAnimationRevert = _clearManualAnimationRevert;
  prototype._cancelHitRecovery = _cancelHitRecovery;
  prototype._setManualAnimationState = _setManualAnimationState;
  prototype._clearManualAnimationState = _clearManualAnimationState;
  prototype._applyManualHeightOffset = _applyManualHeightOffset;
  prototype._getManualAnimationState = _getManualAnimationState;
  prototype._releaseManualAnimationForMovement = _releaseManualAnimationForMovement;
  prototype._scheduleManualAnimationRevert = _scheduleManualAnimationRevert;
}
