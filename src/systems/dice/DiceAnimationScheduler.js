import logger from '../../utils/logger/Logger.js';
import { fitDiceScale } from './DiceBoard.js';
import { readDiceBoard, visibleDiceRegion } from './DiceBoardView.js';
import { collectCollisionObstacles } from './DicePhysics.js';
import {
  diceState,
  DICE_LOG_CATEGORY,
  toErrorPayload,
  getD20ColliderData,
  getPlayerDiceColliderData,
  resolveUpFacingFace,
  resolvePlayerDiceFace,
} from './DiceState.js';

function notify(callback, payload, stage) {
  if (typeof callback !== 'function') return;
  try {
    callback(payload);
  } catch (error) {
    logger.warn(
      'D20 animation callback failed',
      { stage, error: toErrorPayload(error) },
      DICE_LOG_CATEGORY
    );
  }
}

export async function scheduleRollAnimation(manager, mesh, options = {}) {
  if (options.forceFaceIndex != null) {
    throw new Error('Physical dice rolls cannot force a result; use face calibration instead');
  }
  const three = diceState.threeNamespace;
  const { createDieSimulation, createDiceTrace } = await import('./D20Dynamics.js');
  const playerDefinition = options.playerDiceDefinition || null;
  const geometry = playerDefinition
    ? getPlayerDiceColliderData(mesh, playerDefinition, three)
    : getD20ColliderData(mesh, three);
  const board = readDiceBoard(manager);
  const floorRegion = visibleDiceRegion(manager, board);
  if (!floorRegion) throw new Error('Pan to a visible part of the grid before rolling');
  const radius = geometry.radius * fitDiceScale(mesh.scale.x, geometry.radius, floorRegion);
  const region = visibleDiceRegion(manager, board, radius * 2.5);
  if (!region) throw new Error('There is not enough visible grid to roll at this camera angle');
  const scale = fitDiceScale(mesh.scale.x, geometry.radius, region);
  mesh.scale.setScalar(scale);
  const simulation = createDieSimulation({
    ...board,
    region,
    geometry,
    scale,
    obstacles: collectCollisionObstacles(manager.gameManager, board.metrics),
    random: options.random,
  });
  mesh.position.copy(simulation.body.position);
  mesh.quaternion.copy(simulation.body.quaternion);
  const renderQuaternion = new three.Quaternion();
  const trace = options.capture ? createDiceTrace(simulation, scale, region.polygon) : null;
  trace?.capture();

  let finished = false;
  let lastTimestamp = null;
  let removeCallback = null;
  let rafHandle = null;

  const stopScheduling = () => {
    if (removeCallback) {
      removeCallback();
      removeCallback = null;
    }
    if (rafHandle != null && typeof window !== 'undefined') {
      window.cancelAnimationFrame(rafHandle);
      rafHandle = null;
    }
  };

  const step = (timestamp) => {
    if (finished) return;
    try {
      if (!Number.isFinite(timestamp)) throw new Error('Invalid d20 animation timestamp');
      const delta = lastTimestamp == null ? 0 : Math.max((timestamp - lastTimestamp) / 1000, 0);
      lastTimestamp = timestamp;
      const done = simulation.advance(delta);
      trace?.capture();
      const body = simulation.body;
      if (done) {
        mesh.position.copy(body.position);
        mesh.quaternion.copy(body.quaternion);
        mesh.updateMatrixWorld(true);
        if (simulation.cocked) {
          finished = true;
          stopScheduling();
          notify(options.onCocked, { mesh, physics: trace?.result(null) }, 'cocked');
          return;
        }
        const faceInfo = playerDefinition
          ? resolvePlayerDiceFace(mesh, playerDefinition, three)
          : resolveUpFacingFace(mesh, three);
        const maximum = playerDefinition?.sides || 20;
        if (!Number.isInteger(faceInfo?.value) || faceInfo.value < 1 || faceInfo.value > maximum) {
          throw new Error(`Unable to read the settled d${maximum} face`);
        }
        finished = true;
        stopScheduling();
        notify(options.onSettle, { mesh, faceInfo, physics: trace?.result(faceInfo) }, 'settle');
      } else {
        mesh.position.copy(body.previousPosition).lerp(body.position, simulation.alpha);
        mesh.quaternion
          .copy(body.previousQuaternion)
          .slerp(renderQuaternion.copy(body.quaternion), simulation.alpha);
      }
    } catch (error) {
      finished = true;
      stopScheduling();
      logger.error(
        'Physical dice roll failed',
        { error: toErrorPayload(error) },
        DICE_LOG_CATEGORY
      );
      notify(options.onError, error, 'error');
    }
  };

  if (typeof manager?.addAnimationCallback === 'function') {
    removeCallback = manager.addAnimationCallback(step);
    if (
      typeof removeCallback !== 'function' &&
      typeof manager.removeAnimationCallback === 'function'
    ) {
      removeCallback = () => manager.removeAnimationCallback(step);
    }
  } else if (typeof window !== 'undefined') {
    const loop = (timestamp) => {
      step(timestamp);
      if (!finished) rafHandle = window.requestAnimationFrame(loop);
    };
    rafHandle = window.requestAnimationFrame(loop);
  } else {
    throw new Error('No animation scheduler is available for the d20');
  }

  const stopAnimation = () => {
    if (finished) return;
    finished = true;
    stopScheduling();
    notify(options.onCancel, { mesh }, 'cancel');
  };
  return {
    stopAnimation,
    dispose: () => {
      stopAnimation();
      mesh.parent?.remove(mesh);
      const materials = new Set();
      mesh.traverse((child) => {
        if (!child.isMesh) return;
        for (const material of Array.isArray(child.material) ? child.material : [child.material]) {
          if (material) materials.add(material);
        }
      });
      for (const material of materials) material.dispose();
    },
  };
}
