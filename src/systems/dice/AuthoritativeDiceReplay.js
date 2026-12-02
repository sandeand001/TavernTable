import {
  ensureAuthoritativeBlueprint,
  cloneDice,
  applyCriticalRollTint,
} from './DiceModelManager.js';
import {
  ensureAuthoritativePlayerDiceBlueprint,
  clonePlayerDie,
} from './PlayerDiceModelManager.js';
import { resolveUpFacingFace, resolvePlayerDiceFace } from './DiceState.js';
import { getPlayerDiceDefinition } from '../../config/PlayerDiceCatalog.js';
import { GameErrors } from '../../utils/error/ErrorHandler.js';
import { validateAuthoritativeRoll } from './AuthoritativeRollProtocol.js';
export { validateAuthoritativeRoll } from './AuthoritativeRollProtocol.js';

export default class AuthoritativeDiceReplay {
  constructor({ gameManager }) {
    this.gameManager = gameManager;
    this.generation = 0;
    this.seen = new Set();
    this.queue = null;
  }

  preload(geometryKey, type = 'physical-d20') {
    return type === 'physical-die'
      ? ensureAuthoritativePlayerDiceBlueprint(geometryKey)
      : ensureAuthoritativeBlueprint(geometryKey);
  }

  async play(input, { commandId }) {
    validateAuthoritativeRoll(input);
    const roll = JSON.parse(JSON.stringify(input));
    const generation = this.generation;
    const play = () =>
      generation === this.generation
        ? this._play(roll, { commandId })
        : { completed: false, reason: 'presentation-replaced' };
    const pending = this.queue ? this.queue.then(play, play) : Promise.resolve(play());
    this.queue = pending;
    void pending
      .finally(() => {
        if (this.queue === pending) this.queue = null;
      })
      .catch(() => {});
    return pending;
  }

  async _play(roll, { commandId }) {
    if (this.seen.has(commandId)) return { completed: false, reason: 'duplicate' };
    if (this.destroyed) throw new Error('The physical dice presentation is closed');
    if (!roll.physics?.length) {
      this.seen.add(commandId);
      if (this.seen.size > 512) this.seen.delete(this.seen.values().next().value);
      return { completed: true };
    }
    this._clearActive();
    const generation = this.generation;
    const gm = this.gameManager;
    const world = gm.campaignWorld;
    const sourceMap = world.getMap(roll.mapId);
    const viewMap = world.getMap(gm.campaignMapId);
    if (!world.sharesLocation(roll.mapId, gm.campaignMapId))
      throw new Error('The physical dice roll is outside the authorized location');
    const three = gm.threeSceneManager.three;
    const roots = await Promise.all(
      roll.physics.map((die) =>
        die.type === 'physical-die'
          ? ensureAuthoritativePlayerDiceBlueprint(die.geometryKey)
          : ensureAuthoritativeBlueprint(die.geometryKey)
      )
    );
    if (this.destroyed || generation !== this.generation)
      return { completed: false, reason: 'presentation-replaced' };
    const group = new three.Group();
    group.name = 'authoritative-dice-roll';
    group.userData.commandId = commandId;
    const yaw = new three.Quaternion().setFromAxisAngle(
      new three.Vector3(0, 1, 0),
      ((viewMap.quarterTurns - sourceMap.quarterTurns) * Math.PI) / 2
    );
    const scale = viewMap.grid.tileWorldSize / sourceMap.grid.tileWorldSize;
    const dice = [];
    for (let index = 0; index < roll.physics.length; index += 1) {
      const descriptor = roll.physics[index];
      const mesh =
        descriptor.type === 'physical-die'
          ? await clonePlayerDie(roots[index].root, descriptor.sides, descriptor.color)
          : cloneDice(roots[index]);
      mesh.scale.setScalar(descriptor.scale * scale);
      group.add(mesh);
      dice.push({ mesh, descriptor, index: 0 });
    }
    if (this.destroyed || generation !== this.generation) {
      group.traverse((node) => {
        if (!node.isMesh) return;
        for (const material of Array.isArray(node.material) ? node.material : [node.material])
          material?.dispose();
      });
      return { completed: false, reason: 'presentation-replaced' };
    }
    this.group = group;
    gm.threeSceneManager.scene.add(group);
    this.seen.add(commandId);
    if (this.seen.size > 512) this.seen.delete(this.seen.values().next().value);
    let resolve;
    let reject;
    const done = new Promise((accepted, failed) => {
      resolve = accepted;
      reject = failed;
    });
    this.job = { dice, elapsed: 0, roll, yaw, resolve, reject };
    this.advance(0);
    let lastTime = performance.now();
    this.frame = () => {
      const now = performance.now();
      try {
        this.advance(Math.max(0, (now - lastTime) / 1000));
      } catch (error) {
        this._finish(error);
        GameErrors.rendering(error, { component: 'AuthoritativeDiceReplay', operation: 'frame' });
      }
      lastTime = now;
    };
    if (typeof gm.threeSceneManager.addAnimationCallback !== 'function') {
      this._finish(new Error('The native physical dice animation loop is unavailable'));
    } else gm.threeSceneManager.addAnimationCallback(this.frame);
    return done;
  }

  advance(seconds) {
    if (!Number.isFinite(seconds) || seconds < 0)
      throw new Error('Physical dice replay time is invalid');
    const job = this.job;
    if (!job) return;
    job.elapsed += seconds;
    const gm = this.gameManager;
    const three = gm.threeSceneManager.three;
    let settled = true;
    for (const die of job.dice) {
      const frames = die.descriptor.frames;
      while (die.index < frames.length - 1 && frames[die.index + 1].timeSeconds <= job.elapsed)
        die.index++;
      const from = frames[die.index];
      const to = frames[Math.min(die.index + 1, frames.length - 1)];
      const fraction =
        from === to ? 0 : (job.elapsed - from.timeSeconds) / (to.timeSeconds - from.timeSeconds);
      const position = new three.Vector3(from.position.x, from.position.y, from.position.z).lerp(
        new three.Vector3(to.position.x, to.position.y, to.position.z),
        fraction
      );
      const projected =
        job.roll.mapId === gm.campaignMapId
          ? position
          : gm.campaignWorld.toMapPosition(
              gm.campaignMapId,
              gm.campaignWorld.toCampaignPosition(job.roll.mapId, position)
            );
      die.mesh.position.set(projected.x, projected.y, projected.z);
      die.mesh.quaternion
        .set(from.quaternion.x, from.quaternion.y, from.quaternion.z, from.quaternion.w)
        .slerp(
          new three.Quaternion(to.quaternion.x, to.quaternion.y, to.quaternion.z, to.quaternion.w),
          fraction
        )
        .premultiply(job.yaw);
      die.mesh.updateMatrixWorld(true);
      if (die.index !== frames.length - 1) settled = false;
      else if (!die.descriptor.cocked) {
        const face =
          die.descriptor.type === 'physical-die'
            ? resolvePlayerDiceFace(die.mesh, getPlayerDiceDefinition(die.descriptor.sides), three)
            : resolveUpFacingFace(die.mesh, three);
        if (face?.value !== die.descriptor.value || face.faceIndex !== die.descriptor.faceIndex)
          throw new Error('The visible physical die does not match the host-settled face');
        if (
          die.descriptor.type === 'physical-d20' ||
          (die.descriptor.type === 'physical-die' && die.descriptor.sides === 20)
        )
          applyCriticalRollTint(die.mesh, die.descriptor.value);
      }
    }
    if (settled) this._finish();
  }

  _finish(error = null, reason = null) {
    const job = this.job;
    this.job = null;
    if (this.frame) this.gameManager.threeSceneManager.removeAnimationCallback(this.frame);
    this.frame = null;
    if (!job) return;
    if (error) job.reject(error);
    else job.resolve(reason ? { completed: false, reason } : { completed: true });
  }

  cancel() {
    this.generation++;
    this._clearActive();
  }

  _clearActive() {
    this._finish(null, 'presentation-replaced');
    if (!this.group) return;
    this.group.removeFromParent();
    this.group.traverse((node) => {
      if (!node.isMesh) return;
      for (const material of Array.isArray(node.material) ? node.material : [node.material])
        material?.dispose();
    });
    this.group = null;
  }

  destroy() {
    this.destroyed = true;
    this.cancel();
  }
}
