// dice3d.js — d20 roll orchestration (slim core).
// Model management, animation, and calibration extracted to sibling modules.

import {
  diceState,
  hasWindow,
  getSceneManager,
  toErrorPayload,
  DICE_LOG_CATEGORY,
  DEFAULT_SCALE,
  DEFAULT_REST_HEIGHT,
  getBoardMetrics,
} from './DiceState.js';
import {
  ensureThreeNamespace,
  ensureBlueprint,
  cloneDice,
  resetDiceMaterialColors,
  applyCriticalRollTint,
} from './DiceModelManager.js';
import { ensurePlayerDie } from './PlayerDiceModelManager.js';
import {
  getPlayerDiceDefinition,
  readPlayerDiceColor,
  PLAYER_DICE_MODEL_PATH,
} from '../../config/PlayerDiceCatalog.js';
import { diceGeometryKey } from './DiceGeometryKey.js';
import { scheduleRollAnimation } from './DiceAnimationScheduler.js';
import './FaceCalibrationUI.js';

import logger from '../../utils/logger/Logger.js';

// ── Core lifecycle ───────────────────────────────────────────────────────────
function _clearActiveDie() {
  if (!diceState.activeDieState) return;
  const state = diceState.activeDieState;
  diceState.activeDieState = null;
  const mesh = state.mesh;
  try {
    state.interactionCleanup?.();
  } catch (_) {
    /* ignore */
  }
  try {
    resetDiceMaterialColors(mesh);
  } catch (_) {
    /* ignore */
  }
  try {
    state.dispose?.();
  } catch (_) {
    if (mesh?.parent) {
      mesh.parent.remove(mesh);
    }
  }
}

// ── Scene helpers (only used within this file) ──────────────────────────────
function _resolvePrimaryCamera(manager) {
  return (
    manager?.camera ||
    manager?.activeCamera ||
    manager?.mainCamera ||
    manager?.gameManager?.threeSceneManager?.camera ||
    manager?.gameManager?.camera ||
    manager?.scene?.camera ||
    null
  );
}

function _resolvePrimaryDomElement(manager) {
  return (
    manager?.renderer?.domElement ||
    manager?.gameManager?.threeSceneManager?.canvas ||
    manager?.gameManager?.renderer?.domElement ||
    (hasWindow() ? window.document?.body : null) ||
    null
  );
}

function _attachDiceAccentLights(mesh, three, tileSize) {
  if (!three?.PointLight) return;
  const primary = new three.PointLight(0xfff1c0, 1.65, tileSize * 9, 2);
  primary.position.set(0, tileSize * 0.9, 0);
  primary.castShadow = false;
  mesh.add(primary);

  const rim = new three.PointLight(0xffb46a, 0.85, tileSize * 6, 2.5);
  rim.position.set(tileSize * 0.45, tileSize * 0.6, tileSize * 0.45);
  rim.castShadow = false;
  mesh.add(rim);
}

function _attachDieDismissOnClick(manager, mesh) {
  if (!hasWindow() || !mesh || !manager) return null;
  if (!diceState.threeNamespace?.Raycaster || !diceState.threeNamespace?.Vector2) return null;
  if (!_resolvePrimaryCamera(manager)) return null;
  const pointer = new diceState.threeNamespace.Vector2();
  const raycaster = new diceState.threeNamespace.Raycaster();
  const pointerTargets = [];
  const registerTarget = (target) => {
    if (!target || typeof target.addEventListener !== 'function') return;
    if (pointerTargets.includes(target)) return;
    pointerTargets.push(target);
  };
  const primaryTarget = _resolvePrimaryDomElement(manager) || window;
  registerTarget(primaryTarget);
  if (hasWindow()) {
    registerTarget(window);
    registerTarget(window.document);
  }
  if (!pointerTargets.length) return null;

  const pointerEvents = ['pointerdown'];
  if (!(hasWindow() && 'PointerEvent' in window)) {
    pointerEvents.push('mousedown', 'click');
  }

  const updatePointerFromEvent = (event) => {
    const clientX = event?.clientX ?? 0;
    const clientY = event?.clientY ?? 0;
    const rect =
      event?.currentTarget?.getBoundingClientRect?.() || primaryTarget?.getBoundingClientRect?.();
    if (rect && rect.width && rect.height) {
      pointer.set(
        ((clientX - rect.left) / rect.width) * 2 - 1,
        -((clientY - rect.top) / rect.height) * 2 + 1
      );
      return true;
    }
    if (hasWindow() && window.innerWidth && window.innerHeight) {
      pointer.set((clientX / window.innerWidth) * 2 - 1, -(clientY / window.innerHeight) * 2 + 1);
      return true;
    }
    return false;
  };

  const handler = (event) => {
    if (!diceState.activeDieState || diceState.activeDieState.mesh !== mesh) return;
    if (event?.button != null && event.button !== 0) return;
    if (!updatePointerFromEvent(event)) return;
    const camera = _resolvePrimaryCamera(manager);
    if (!camera) return;
    raycaster.setFromCamera(pointer, camera);
    const intersections = raycaster.intersectObject(mesh, true);
    if (!intersections?.length) return;
    _clearActiveDie();
  };

  pointerTargets.forEach((target) => {
    pointerEvents.forEach((type) => {
      try {
        target.addEventListener(type, handler, { passive: true });
      } catch (_) {
        target.addEventListener(type, handler);
      }
    });
  });

  return () => {
    pointerTargets.forEach((target) => {
      pointerEvents.forEach((type) => {
        try {
          target.removeEventListener(type, handler);
        } catch (_) {
          /* ignore */
        }
      });
    });
  };
}

// ── Public API ──────────────────────────────────────────────────────────────
export async function playD20RollOnGrid(options = {}) {
  if (!hasWindow()) return { success: false, value: null, reason: 'no-window' };
  const manager = getSceneManager();
  if (!manager || manager.degraded || !manager.scene) {
    return { success: false, value: null, reason: 'no-manager' };
  }

  let clone = null;
  let animationState = null;
  let clickDismissCleanup = null;
  try {
    _clearActiveDie();
    const three = await ensureThreeNamespace();
    const blueprint = await ensureBlueprint();
    const geometryKey = options.capture ? await diceGeometryKey('assets/Items/d20-gold.glb') : null;
    const physics = (payload) =>
      payload?.physics
        ? [{ version: 1, type: 'physical-d20', geometryKey, ...payload.physics }]
        : [];
    clone = cloneDice(blueprint);
    const metrics = getBoardMetrics(manager);
    const tileSize = metrics.tileSize || 1;
    const scale = tileSize * (options.scale ?? DEFAULT_SCALE);
    clone.scale.setScalar(scale);
    _attachDiceAccentLights(clone, three, tileSize);
    resetDiceMaterialColors(clone);
    const animationOptions = { ...options };
    const upstreamOnSettle =
      typeof animationOptions.onSettle === 'function' ? animationOptions.onSettle : null;
    if (typeof animationOptions.restHeight !== 'number') {
      animationOptions.restHeight = DEFAULT_REST_HEIGHT;
    }
    if (animationOptions.dismissOnClick !== false) {
      try {
        clickDismissCleanup = _attachDieDismissOnClick(manager, clone);
      } catch (_) {
        clickDismissCleanup = null;
      }
    }

    let settled = false;
    let settleResolver;
    const settlePromise = new Promise((resolve) => {
      settleResolver = resolve;
    });

    animationOptions.onSettle = (payload) => {
      if (settled) return;
      settled = true;
      const faceValue = Number.isInteger(payload?.faceInfo?.value) ? payload.faceInfo.value : null;
      applyCriticalRollTint(clone, faceValue);
      if (upstreamOnSettle) {
        try {
          upstreamOnSettle(payload);
        } catch (callbackError) {
          logger.warn(
            '[dice3d] upstream onSettle callback failed',
            { error: toErrorPayload(callbackError) },
            DICE_LOG_CATEGORY
          );
        }
      }
      settleResolver({
        success: true,
        value: faceValue,
        faceInfo: payload?.faceInfo || null,
        ...(options.capture ? { physics: physics(payload) } : {}),
      });
    };
    animationOptions.onCancel = () => {
      if (settled) return;
      settled = true;
      settleResolver({ success: false, value: null, reason: 'cancelled' });
    };
    animationOptions.onCocked = (payload) => {
      if (settled) return;
      settled = true;
      settleResolver({
        success: false,
        value: null,
        reason: 'cocked',
        ...(options.capture ? { physics: physics(payload) } : {}),
      });
    };
    animationOptions.onError = (error) => {
      if (settled) return;
      settled = true;
      settleResolver({ success: false, value: null, reason: 'physics-error', error });
    };

    animationState = await scheduleRollAnimation(manager, clone, metrics, animationOptions);
    manager.scene.add(clone);
    diceState.activeDieState = {
      mesh: clone,
      dispose: animationState.dispose,
      interactionCleanup: clickDismissCleanup,
    };

    const result = await settlePromise;
    if (!result.success && result.reason !== 'cocked' && diceState.activeDieState?.mesh === clone) {
      _clearActiveDie();
    }
    return result;
  } catch (error) {
    clickDismissCleanup?.();
    animationState?.dispose();
    if (!animationState && clone) {
      clone.traverse((child) => {
        if (child.isMesh) child.material?.dispose();
      });
    }
    logger.error(
      '[dice3d] Unable to play d20 animation',
      { error: toErrorPayload(error) },
      DICE_LOG_CATEGORY
    );
    return {
      success: false,
      value: null,
      reason: 'exception',
      error,
    };
  }
}

export async function playPlayerDieRollOnGrid(options = {}) {
  if (!hasWindow()) return { success: false, value: null, reason: 'no-window' };
  const manager = getSceneManager();
  if (!manager || manager.degraded || !manager.scene) {
    return { success: false, value: null, reason: 'no-manager' };
  }

  const sides = Number(options.sides);
  const diceCount = Number.isInteger(options.diceCount) ? options.diceCount : 1;
  if (diceCount < 1 || diceCount > 10)
    return { success: false, value: null, reason: 'invalid-count' };
  const color = options.color || readPlayerDiceColor();
  let definition;
  try {
    definition = getPlayerDiceDefinition(sides);
  } catch (error) {
    return { success: false, value: null, reason: 'unsupported-die', error };
  }

  let mesh = null;
  const animationStates = [];
  let clickDismissCleanup = null;
  try {
    _clearActiveDie();
    const three = await ensureThreeNamespace();
    mesh = await ensurePlayerDie(sides, color);
    const geometryKey = options.capture ? await diceGeometryKey(PLAYER_DICE_MODEL_PATH) : null;
    const physics = (payload) =>
      payload?.physics
        ? [
            {
              version: 1,
              type: 'physical-die',
              sides,
              color,
              geometryKey,
              ...payload.physics,
            },
          ]
        : [];
    const metrics = getBoardMetrics(manager);
    const tileSize = metrics.tileSize || 1;
    const rollGroup = new three.Group();
    rollGroup.name = 'player-dice-roll';
    const individualScale = tileSize * (options.scale ?? (diceCount > 1 ? 0.68 : 0.82));
    mesh.scale.setScalar(individualScale);
    resetDiceMaterialColors(mesh);
    rollGroup.add(mesh);
    for (let index = 1; index < diceCount; index += 1) {
      const additional = await ensurePlayerDie(sides, color);
      additional.scale.setScalar(individualScale);
      resetDiceMaterialColors(additional);
      rollGroup.add(additional);
    }
    rollGroup.userData.diceSides = sides;
    rollGroup.userData.diceColor = color;
    const upstreamOnSettle = typeof options.onSettle === 'function' ? options.onSettle : null;
    if (options.dismissOnClick !== false) {
      try {
        clickDismissCleanup = _attachDieDismissOnClick(manager, rollGroup);
      } catch (_) {
        clickDismissCleanup = null;
      }
    }

    const rollPromises = [];
    for (const [index, die] of rollGroup.children.entries()) {
      let settled = false;
      let settleResolver;
      const settlePromise = new Promise((resolve) => {
        settleResolver = resolve;
      });
      const animationOptions = {
        ...options,
        playerDiceDefinition: definition,
        restHeight: options.restHeight ?? DEFAULT_REST_HEIGHT,
      };
      animationOptions.onSettle = (payload) => {
        if (settled) return;
        settled = true;
        const faceValue = Number.isInteger(payload?.faceInfo?.value)
          ? payload.faceInfo.value
          : null;
        if (sides === 20) applyCriticalRollTint(die, faceValue);
        if (upstreamOnSettle) {
          try {
            upstreamOnSettle(payload);
          } catch (callbackError) {
            logger.warn(
              '[dice3d] upstream onSettle callback failed',
              { error: toErrorPayload(callbackError) },
              DICE_LOG_CATEGORY
            );
          }
        }
        settleResolver({
          success: true,
          value: faceValue,
          faceInfo: payload?.faceInfo || null,
          ...(options.capture ? { physics: physics(payload) } : {}),
        });
      };
      animationOptions.onCancel = () => {
        if (settled) return;
        settled = true;
        settleResolver({ success: false, value: null, reason: 'cancelled' });
      };
      animationOptions.onCocked = (payload) => {
        if (settled) return;
        settled = true;
        settleResolver({
          success: false,
          value: null,
          reason: 'cocked',
          ...(options.capture ? { physics: physics(payload) } : {}),
        });
      };
      animationOptions.onError = (error) => {
        if (settled) return;
        settled = true;
        settleResolver({ success: false, value: null, reason: 'physics-error', error });
      };
      animationStates.push(await scheduleRollAnimation(manager, die, metrics, animationOptions));
      rollPromises[index] = settlePromise;
    }
    manager.scene.add(rollGroup);
    diceState.activeDieState = {
      mesh: rollGroup,
      dispose: () => {
        for (const state of animationStates) state.dispose();
        rollGroup.removeFromParent();
      },
      interactionCleanup: clickDismissCleanup,
    };
    const results = await Promise.all(rollPromises);
    const failed = results.find((result) => !result.success);
    if (failed) {
      if (failed.reason !== 'cocked' && diceState.activeDieState?.mesh === rollGroup)
        _clearActiveDie();
      const traces = results.flatMap((entry) => entry.physics || []);
      const cockedIndex = traces.findIndex((die) => die.cocked);
      return {
        ...failed,
        ...(options.capture
          ? { physics: cockedIndex < 0 ? traces : traces.slice(0, cockedIndex + 1) }
          : {}),
      };
    }
    const result = {
      success: true,
      values: results.map((entry) => entry.value),
      value: results.length === 1 ? results[0].value : null,
      faceInfo: results.length === 1 ? results[0].faceInfo : null,
      ...(options.capture ? { physics: results.flatMap((entry) => entry.physics || []) } : {}),
    };
    if (!result.success && diceState.activeDieState?.mesh === rollGroup) {
      _clearActiveDie();
    }
    return result;
  } catch (error) {
    clickDismissCleanup?.();
    for (const state of animationStates) state.dispose();
    if (!animationStates.length && mesh) mesh.material?.dispose();
    logger.error(
      '[dice3d] Unable to play player die animation',
      { sides, color, error: toErrorPayload(error) },
      DICE_LOG_CATEGORY
    );
    return { success: false, value: null, reason: 'exception', error };
  }
}

// ── Cleanup on page unload ──────────────────────────────────────────────────
if (hasWindow()) {
  window.addEventListener('beforeunload', () => {
    _clearActiveDie();
  });
}
