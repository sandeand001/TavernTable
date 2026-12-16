import {
  ensureAuthoritativeBlueprint,
  cloneDice,
  applyCriticalRollTint,
} from './DiceModelManager.js';
import {
  ensureAuthoritativePlayerDiceBlueprint,
  clonePlayerDie,
} from './PlayerDiceModelManager.js';
import {
  getD20ColliderData,
  getPlayerDiceColliderData,
  resolveUpFacingFace,
  resolvePlayerDiceFace,
} from './DiceState.js';
import {
  diceBoardPolygon,
  diceGroundAt,
  diceRegion,
  fitDicePosition,
  fitDiceScale,
} from './DiceBoard.js';
import { diceModelFitsView, readDiceBoard, visibleDiceRegion } from './DiceBoardView.js';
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
    const manager = gm.threeSceneManager;
    const three = manager.three;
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
    const sourceGrid = { ...sourceMap.grid, tileSize: sourceMap.grid.tileWorldSize };
    const sourceBoard = diceBoardPolygon(sourceGrid);
    const board = readDiceBoard(manager);
    const sourceGround = sourceMap.terrain.heights.map((row) =>
      row.map((height) => height * sourceMap.terrain.worldElevationUnit)
    );
    const toView = (position) =>
      roll.mapId === viewMap.id
        ? position
        : world.toMapPosition(viewMap.id, world.toCampaignPosition(roll.mapId, position));
    const dice = [];
    for (let index = 0; index < roll.physics.length; index += 1) {
      const descriptor = roll.physics[index];
      const mesh =
        descriptor.type === 'physical-die'
          ? await clonePlayerDie(roots[index].root, descriptor.sides, descriptor.color)
          : cloneDice(roots[index]);
      mesh.scale.setScalar(descriptor.scale * scale);
      group.add(mesh);
      const playerDefinition =
        descriptor.type === 'physical-die' ? getPlayerDiceDefinition(descriptor.sides) : null;
      const geometry = playerDefinition
        ? getPlayerDiceColliderData(mesh, playerDefinition, three)
        : getD20ColliderData(mesh, three);
      const radius = geometry.radius * descriptor.scale;
      const sourceRegion = diceRegion(
        (descriptor.polygon ?? sourceBoard).map(({ x, z }) => toView({ x, y: 0, z }))
      );
      if (!sourceRegion) throw new Error('The roll has an invalid source grid');
      const floorAt = ({ x, z }) => diceGroundAt(sourceGround, sourceGrid, x, z);
      const lift =
        Math.max(...descriptor.frames.map(({ position }) => position.y - floorAt(position))) *
          scale +
        radius * scale;
      const region = visibleDiceRegion(manager, board, lift);
      const keepPath =
        region &&
        descriptor.frames.every(({ position, quaternion }) => {
          const point = toView(position);
          if (
            point.x < 0 ||
            point.z < 0 ||
            point.x > board.metrics.cols * board.metrics.tileSize ||
            point.z > board.metrics.rows * board.metrics.tileSize
          )
            return false;
          mesh.position.copy(point);
          mesh.quaternion
            .set(quaternion.x, quaternion.y, quaternion.z, quaternion.w)
            .premultiply(yaw);
          return diceModelFitsView(manager, mesh, geometry);
        });
      if (region && !keepPath)
        mesh.scale.setScalar(fitDiceScale(mesh.scale.x, geometry.radius, region));
      dice.push({
        mesh,
        descriptor,
        index: 0,
        geometry,
        playerDefinition,
        radius,
        sourceRegion,
        region,
        keepPath,
        floorAt,
      });
    }
    if (this.destroyed || generation !== this.generation) {
      group.traverse((node) => {
        if (!node.isMesh) return;
        for (const material of Array.isArray(node.material) ? node.material : [node.material])
          material?.dispose();
      });
      return { completed: false, reason: 'presentation-replaced' };
    }
    manager.scene.add(group);
    this.group = group;
    this.seen.add(commandId);
    if (this.seen.size > 512) this.seen.delete(this.seen.values().next().value);
    let resolve;
    let reject;
    const done = new Promise((accepted, failed) => {
      resolve = accepted;
      reject = failed;
    });
    this.job = { dice, elapsed: 0, roll, yaw, toView, board, scale, resolve, reject };
    try {
      this.advance(0);
    } catch (error) {
      this._finish(error);
      this._clearActive();
      return done;
    }
    let lastTime = performance.now();
    this.frame = () => {
      const now = performance.now();
      try {
        this.advance(Math.max(0, (now - lastTime) / 1000));
      } catch (error) {
        this._finish(error);
        this._clearActive();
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
        from === to || to.relaunch
          ? 0
          : (job.elapsed - from.timeSeconds) / (to.timeSeconds - from.timeSeconds);
      const position = new three.Vector3(from.position.x, from.position.y, from.position.z).lerp(
        new three.Vector3(to.position.x, to.position.y, to.position.z),
        fraction
      );
      const projected = job.toView(position);
      die.mesh.visible = die.region !== null;
      die.mesh.quaternion
        .set(from.quaternion.x, from.quaternion.y, from.quaternion.z, from.quaternion.w)
        .slerp(
          new three.Quaternion(to.quaternion.x, to.quaternion.y, to.quaternion.z, to.quaternion.w),
          fraction
        )
        .premultiply(job.yaw);
      if (die.region && !die.keepPath) {
        const viewRadius = die.geometry.radius * die.mesh.scale.x;
        const { x, z } = fitDicePosition(
          projected,
          die.sourceRegion,
          die.region,
          die.radius * job.scale,
          viewRadius
        );
        const relativeY = Math.max(0, position.y - die.floorAt(position));
        const corner = new three.Vector3();
        let support = 0;
        for (const vertex of die.geometry.vertices)
          support = Math.max(support, -corner.copy(vertex).applyQuaternion(die.mesh.quaternion).y);
        const height = Math.max(
          support * die.mesh.scale.x,
          (relativeY * die.mesh.scale.x) / die.descriptor.scale
        );
        die.mesh.position.set(
          x,
          diceGroundAt(job.board.groundHeights, job.board.metrics, x, z) + height,
          z
        );
      } else die.mesh.position.set(projected.x, projected.y, projected.z);
      die.mesh.updateMatrixWorld(true);
      if (die.index !== frames.length - 1) settled = false;
      else if (!die.descriptor.cocked) {
        const face = die.playerDefinition
          ? resolvePlayerDiceFace(die.mesh, die.playerDefinition, three)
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
