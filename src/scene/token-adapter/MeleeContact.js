import { getManualAction } from '../../config/HumanoidActionCatalog.js';
import { copyCombatContact } from '../../entities/characters/combat/ActionVisuals.js';
import { getTokenConditions } from '../../entities/creatures/TokenMovement.js';
import { boundsIntersectSolid } from '../../terrain/ConvexGeometry.js';

const samePoint = (a, b) =>
  a && b && ['x', 'y', 'z'].every((axis) => Math.abs(a[axis] - b[axis]) < 1e-6);
const normalizedAngle = (angle) => Math.atan2(Math.sin(angle), Math.cos(angle));
const smooth = (value) => {
  const t = Math.min(1, Math.max(0, value));
  return t * t * (3 - 2 * t);
};

// -- Geometry --
function bladeVertices(weapon, three) {
  const model = weapon.children[0];
  const toModel = model.matrixWorld.clone().invert();
  const points = [];
  model.traverse((mesh) => {
    if (!mesh.isMesh) return;
    const positions = mesh.geometry.getAttribute('position');
    const basis = toModel.clone().multiply(mesh.matrixWorld);
    for (let index = 0; index < positions.count; index++) {
      const local = new three.Vector3().fromBufferAttribute(positions, index);
      points.push({ mesh, local, model: local.clone().applyMatrix4(basis) });
    }
  });
  if (!points.length) throw new Error('The equipped weapon has no strike geometry');
  const bounds = new three.Box3().setFromPoints(points.map((point) => point.model));
  const axe = ['axe', 'handaxe'].includes(weapon.userData.weaponVisual);
  // Use the authored cutting region, not the grip or sword guard.
  const cutting = points.filter((point) =>
    axe
      ? point.model.x <= bounds.min.x + (bounds.max.x - bounds.min.x) * 0.05
      : point.model.y >= bounds.min.y + (bounds.max.y - bounds.min.y) * 0.45
  );
  return [...new Map(cutting.map((point) => [point.model.toArray().join(','), point])).values()];
}

function strikingVertices(root, contact, three, tile) {
  if (!contact.limb) return bladeVertices(root.getObjectByName('EquippedWeapon'), three);
  const prefix =
    contact.limb === 'left-hand'
      ? 'LeftHand'
      : contact.limb === 'right-hand'
        ? 'RightHand'
        : 'RightFoot';
  const points = [];
  root.traverse((mesh) => {
    if (!mesh.isSkinnedMesh || !mesh.visible) return;
    const bones = new Set(
      mesh.skeleton.bones.flatMap((bone, index) =>
        bone.name.startsWith(`mixamorig${prefix}`) ||
        (contact.limb === 'right-foot' && bone.name.startsWith('mixamorigRightToeBase'))
          ? [index]
          : []
      )
    );
    const indices = mesh.geometry.getAttribute('skinIndex');
    const weights = mesh.geometry.getAttribute('skinWeight');
    for (let index = 0; index < indices.count; index++) {
      let influence = 0;
      for (let slot = 0; slot < 4; slot++)
        if (bones.has(indices.getComponent(index, slot)))
          influence += weights.getComponent(index, slot);
      if (influence < 0.5) continue;
      const local = mesh.getVertexPosition(index, new three.Vector3());
      const world = local.clone().applyMatrix4(mesh.matrixWorld);
      points.push({ mesh, local, reach: Math.hypot(world.x, world.z) });
    }
  });
  if (!points.length) throw new Error('The unarmed strike has no posed skin surface');
  const reach = Math.max(...points.map((point) => point.reach));
  // Keep the leading skin surface without raycasting every dense finger/boot vertex.
  return points
    .filter((point) => point.reach >= reach - tile * 0.025)
    .sort((a, b) => b.reach - a.reach)
    .slice(0, 24);
}

function bodySize(mesh, three) {
  const at = (name) => {
    const bone = mesh.getObjectByName(`mixamorig${name}`);
    if (!bone?.isBone) throw new Error(`Melee alignment needs the ${name} bone`);
    return bone.getWorldPosition(new three.Vector3());
  };
  const radius = at('LeftArm').distanceTo(at('RightArm')) * 0.5;
  const hips = at('Hips');
  const neck = at('Neck');
  const head = at('Head');
  return {
    radius,
    center: at('Spine2'),
    minimumY: Math.min(hips.y - radius, at('LeftLeg').y, at('RightLeg').y),
    maximumY: neck.y + radius,
    top: head.y + head.distanceTo(neck),
  };
}

function bodySurfaces(root, three) {
  const surfaces = [];
  root.updateWorldMatrix(true, true);
  root.traverse((mesh) => {
    if (!mesh.isSkinnedMesh || !mesh.visible) return;
    const count = mesh.geometry.getAttribute('position').count;
    // Skin once, retaining exact posed surfaces for the many candidate rays.
    const values = new Float64Array(count * 3);
    const point = new three.Vector3();
    for (let index = 0; index < count; index++)
      mesh.getVertexPosition(index, point).toArray(values, index * 3);
    const geometry = new three.BufferGeometry();
    geometry.setAttribute('position', new three.BufferAttribute(values, 3));
    if (mesh.geometry.index) geometry.setIndex(mesh.geometry.index);
    for (const group of mesh.geometry.groups)
      geometry.addGroup(group.start, group.count, group.materialIndex);
    const surface = new three.Mesh(geometry, mesh.material);
    surface.matrixAutoUpdate = false;
    surface.matrix.copy(mesh.matrixWorld);
    surface.updateMatrixWorld(true);
    surfaces.push(surface);
  });
  return surfaces;
}

function lungeIsClear(adapter, plan, offset, radius, height, three) {
  const gm = adapter.gameManager;
  const tile = gm.spatial.tileWorldSize;
  const scale = 5 / tile;
  const start = plan.attackerWorld;
  const covers = gm.placeableMeshPool?.targetingCoverBounds() || [];
  const world = gm.campaignWorld;
  const geometry = gm.terrainEngine?.geometry;
  const obstacles = world
    ? world.getObstacles({
        mapId: gm.campaignMapId,
        geometry,
        coverBounds: covers,
      })
    : covers;
  for (let index = 0; index <= 8; index++) {
    const point = new three.Vector3(start.x, start.y, start.z).addScaledVector(offset, index / 8);
    const bounds = {
      min: { x: point.x - radius, y: point.y + tile * 0.002, z: point.z - radius },
      max: { x: point.x + radius, y: point.y + height, z: point.z + radius },
    };
    if (geometry) {
      const support = geometry.findSupport(point.x * scale, point.z * scale, {
        belowFeet: point.y * scale + 0.01,
        clearanceFeet: height * scale,
      });
      if (!support || Math.abs(support.heightFeet - point.y * scale) > 0.05) return false;
      const feet = {
        min: Object.fromEntries(['x', 'y', 'z'].map((axis) => [axis, bounds.min[axis] * scale])),
        max: Object.fromEntries(['x', 'y', 'z'].map((axis) => [axis, bounds.max[axis] * scale])),
      };
      if (!geometry.isGroundSpaceClear(feet, point.y * scale + 0.01)) return false;
    } else {
      const grid = gm.spatial.worldToGrid(point.x, point.z);
      if (
        grid.gridX < 0 ||
        grid.gridY < 0 ||
        grid.gridX >= gm.cols ||
        grid.gridY >= gm.rows ||
        Math.abs(gm.getTerrainHeight(grid.gridX, grid.gridY) * gm.spatial.elevationUnit - point.y) >
          tile * 0.01
      )
        return false;
    }
    const physical = world ? world.toCampaignBounds(gm.campaignMapId, bounds) : bounds;
    if (obstacles.some((obstacle) => boundsIntersectSolid(physical, obstacle, 1e-6))) return false;
    for (const token of gm.placedTokens) {
      if (token === plan.attacker || !token.__threeMesh) continue;
      if ((token.mapId ?? 'map-main') !== plan.contact.mapId) continue;
      token.__threeMesh.updateWorldMatrix(true, true);
      const position = token.__threeMesh.getWorldPosition(new three.Vector3());
      const bounds = new three.Box3().setFromObject(token.__threeMesh);
      const other = token.__threeMesh.userData?.__tt3DToken
        ? bodySize(token.__threeMesh, three)
        : {
            radius: Math.max(
              tile * 0.2,
              (bounds.max.x - bounds.min.x) / 2,
              (bounds.max.z - bounds.min.z) / 2
            ),
            top: bounds.max.y,
          };
      if (
        point.y < other.top &&
        point.y + height > position.y &&
        Math.hypot(point.x - position.x, point.z - position.z) < radius + other.radius
      )
        return false;
    }
  }
  return true;
}

function stillCurrent(adapter, plan) {
  const gm = adapter.gameManager;
  return (
    adapter._combatContacts?.get(plan.attacker) === plan &&
    adapter._combatContacts.get(plan.target) === plan &&
    gm.placedTokens.includes(plan.attacker) &&
    gm.placedTokens.includes(plan.target) &&
    plan.attacker.__threeMesh === plan.mesh &&
    plan.target.__threeMesh === plan.targetMesh &&
    samePoint(plan.attacker.world, plan.attackerWorld) &&
    samePoint(plan.target.world, plan.contact.origin) &&
    (plan.attacker.facingAngle ?? 0) === plan.attackerFacing &&
    (plan.target.facingAngle ?? 0) === plan.contact.facingAngle &&
    !plan.attacker.flightActive &&
    !plan.target.flightActive &&
    !gm.campaignMapFailure &&
    (gm.terrainEngine?.geometry ?? null) === plan.geometry &&
    (gm.terrainEngine?.geometry.revision ?? null) === plan.geometryRevision &&
    (gm.placeableMeshPool?._revision ?? null) === plan.sceneryRevision &&
    samePoint(plan.mesh.scale, plan.scale) &&
    (!plan.targetScale || samePoint(plan.targetMesh.scale, plan.targetScale)) &&
    (!plan.playing || plan.mesh.getObjectByName('EquippedWeapon') === plan.weapon) &&
    ![...getTokenConditions(plan.attacker), ...getTokenConditions(plan.target)].some((condition) =>
      ['prone', 'unconscious', 'petrified', 'paralyzed'].includes(condition)
    )
  );
}

// -- Preparation and ownership --
async function _waitForCombatContact(token, targetId) {
  const target = this.gameManager.placedTokens.find((entry) => entry.id === targetId);
  const pending = new Set([this._combatContacts?.get(token), this._combatContacts?.get(target)]);
  await Promise.all([...pending].filter(Boolean).map((plan) => plan.finished));
}

async function _prepareCombatContact(token, definition, key, requested) {
  const contact = copyCombatContact(requested);
  const target = this.gameManager.placedTokens.find((entry) => entry.id === contact.targetId);
  if (
    !definition.strike ||
    !target ||
    target === token ||
    (token.mapId ?? 'map-main') !== contact.mapId ||
    (target.mapId ?? 'map-main') !== contact.mapId ||
    !samePoint(target.world, contact.origin) ||
    (target.facingAngle ?? 0) !== contact.facingAngle
  )
    throw new Error('The committed melee target no longer matches this placement');
  const tile = this.gameManager.spatial.tileWorldSize;
  if (
    Math.hypot(
      target.world.x - token.world.x,
      target.world.y - token.world.y,
      target.world.z - token.world.z
    ) >
    tile + 1e-6
  )
    throw new Error('The melee target is outside the supported five-foot presentation range');
  const data = this._tokenAnimationData.get(token);
  let finish;
  const plan = {
    attacker: token,
    target,
    contact,
    attackerWorld: { ...token.world },
    attackerFacing: token.facingAngle ?? 0,
    mesh: token.__threeMesh,
    weapon: token.__threeMesh.getObjectByName('EquippedWeapon'),
    targetMesh: target.__threeMesh,
    scale: token.__threeMesh.scale.clone(),
    targetScale: target.__threeMesh?.scale.clone() ?? null,
    geometry: this.gameManager.terrainEngine?.geometry ?? null,
    geometryRevision: this.gameManager.terrainEngine?.geometry.revision ?? null,
    sceneryRevision: this.gameManager.placeableMeshPool?._revision ?? null,
    impactTime: definition.strike.impactTime,
    alignmentStart: definition.strike.alignmentStart ?? 0,
    alignmentEnd: definition.strike.alignmentEnd ?? definition.strike.impactTime,
    recoveryStart: definition.strike.recoveryStart ?? definition.strike.impactTime + 0.05,
    reverseStep: definition.strike.reverseStep === true,
    duration: data.clips[key],
    key,
    playing: false,
    finished: new Promise((resolve) => {
      finish = resolve;
    }),
    finish: () => finish(),
  };
  this._combatContacts ??= new Map();
  this._combatContacts.set(token, plan);
  this._combatContacts.set(target, plan);
  let surfaces = [];
  try {
    await target.__threeMeshPromise;
    plan.targetMesh = target.__threeMesh;
    plan.targetScale ??= target.__threeMesh?.scale.clone() ?? null;
    const targetData = this._tokenAnimationData.get(target);
    if (!targetData || !stillCurrent(this, plan))
      throw new Error('The melee target changed while loading its appearance');
    const availability = this.getManualActionAvailability(target, 'action-hit', { approved: true });
    if (!availability.allowed) throw new Error(availability.reason);
    this.recordStablePlacement(token);
    this.recordStablePlacement(target);
    const reaction = getManualAction('action-hit');
    await this._ensureTokenAnimation(target, reaction.animation);
    const three = await this._getThree();
    const model = await this._cloneTemplate(data.templateRoot);
    if (!model || !stillCurrent(this, plan))
      throw new Error('The melee participants changed while loading their animation');
    const weapon = token.__threeMesh.getObjectByName('EquippedWeapon');
    if (contact.weapon && weapon?.userData.weaponVisual !== contact.weapon)
      throw new Error('The displayed weapon changed before melee contact');
    plan.weapon = weapon;
    const preview = new three.Group();
    const origin = new three.Vector3();
    const rotation = new three.Quaternion();
    const scale = new three.Vector3();
    token.__threeMesh.updateWorldMatrix(true, true);
    token.__threeMesh.matrixWorld.decompose(origin, rotation, scale);
    preview.quaternion.copy(rotation);
    preview.scale.copy(scale);
    preview.add(model);
    if (weapon) model.getObjectByName('mixamorigRightHand').add(weapon.clone(true));
    const mixer = new three.AnimationMixer(preview);
    const action = mixer.clipAction(data.actions[key].getClip()).setLoop(three.LoopOnce, 1);
    action.clampWhenFinished = true;
    action.play();
    mixer.setTime(plan.impactTime);
    for (const root of this._rootBones.get(token)) {
      const bone = model.getObjectByName(root.bone.name);
      bone.position.x = root.basePosition.x;
      bone.position.z = root.basePosition.z;
    }
    preview.updateMatrixWorld(true);
    const ownBody = bodySize(preview, three);
    const clearanceHeight = Math.max(
      ownBody.top,
      bodySize(token.__threeMesh, three).top - origin.y
    );
    const targetBody = bodySize(target.__threeMesh, three);
    const direction = targetBody.center.clone().sub(origin);
    direction.y = 0;
    if (direction.lengthSq() < 1e-8)
      throw new Error('Melee participants have no usable separation');
    direction.normalize();
    const side = new three.Vector3(-direction.z, 0, direction.x);
    surfaces = bodySurfaces(target.__threeMesh, three);
    if (!surfaces.length) throw new Error('The melee target has no body surface');
    const raycaster = new three.Raycaster();
    let best;
    for (const point of strikingVertices(preview, contact, three, tile)) {
      const position = point.local.clone().applyMatrix4(point.mesh.matrixWorld);
      const height = origin.y + position.y;
      if (height < targetBody.minimumY || height > targetBody.maximumY) continue;
      const reach = Math.hypot(position.x, position.z);
      if (!(reach > 0)) continue;
      for (const lateral of [0, -0.7, 0.7]) {
        const from = new three.Vector3(origin.x, height, origin.z);
        const aim = targetBody.center.clone().addScaledVector(side, targetBody.radius * lateral);
        aim.y = height;
        const toward = aim.sub(from).normalize();
        raycaster.set(from, toward);
        const surface = raycaster.intersectObjects(surfaces, false)[0];
        if (!surface) continue;
        const distance = surface.distance + tile * 0.002 - reach;
        if (Math.abs(distance) > tile * 0.6) continue;
        const offset = toward.clone().multiplyScalar(distance);
        const yaw = normalizedAngle(
          Math.atan2(position.z, position.x) - Math.atan2(toward.z, toward.x)
        );
        const score = Math.abs(distance) + Math.abs(yaw) * tile * 0.05;
        if (best && score >= best.score) continue;
        if (!lungeIsClear(this, plan, offset, ownBody.radius, clearanceHeight, three)) continue;
        best = { offset, yaw, score };
      }
    }
    mixer.stopAllAction();
    mixer.uncacheRoot(preview);
    if (!best) throw new Error('There is no clear supported lunge that reaches the target body');
    const end = origin.clone().add(best.offset);
    const parent = token.__threeMesh.parent;
    plan.offset = parent
      ? parent.worldToLocal(end).sub(parent.worldToLocal(origin.clone()))
      : best.offset;
    plan.position = token.__threeMesh.position.clone();
    plan.yaw = token.__threeMesh.rotation.y;
    plan.yawDelta = best.yaw;
    plan.targetData = targetData;
    plan.previousTimeScale = targetData.mixer.timeScale;
    if (!(plan.previousTimeScale > 0)) throw new Error('Target animation playback is paused');
    const raw = targetData.actions[reaction.animation.key].getClip();
    const reactionKey =
      targetData.current === 'combatHitReaction0' ? 'combatHitReaction1' : 'combatHitReaction0';
    if (!targetData.actions[reactionKey]) {
      const clipped = three.AnimationUtils.subclip(
        raw,
        reactionKey,
        3,
        Math.round(raw.duration * 30) + 1,
        30
      );
      const prepared = targetData.mixer.clipAction(clipped);
      this._configureAction(prepared, reaction.animation, three);
      targetData.actions[reactionKey] = prepared;
      targetData.clips[reactionKey] = clipped.duration;
    }
    plan.reaction = {
      ...reaction,
      animation: { ...reaction.animation, key: reactionKey },
      playback: { ...reaction.playback, fadeIn: 0.04, fadeOut: 0.16 },
    };
    return plan;
  } catch (error) {
    this._releaseCombatContact(plan);
    throw error;
  } finally {
    for (const surface of surfaces) surface.geometry.dispose();
  }
}

function _releaseCombatContact(plan) {
  if (plan.released) return;
  plan.released = true;
  plan.playing = false;
  if (this._combatContacts?.get(plan.attacker) === plan) this._combatContacts.delete(plan.attacker);
  if (this._combatContacts?.get(plan.target) === plan) this._combatContacts.delete(plan.target);
  if (plan.frozen) plan.targetData.mixer.timeScale = plan.previousTimeScale;
  plan.frozen = false;
  try {
    if (plan.attacker.__threeMesh === plan.mesh) {
      this._positionMesh(plan.mesh, plan.attacker);
      this._applyOrientationImmediate(plan.attacker, plan.attacker.facingAngle ?? 0);
    }
    if (plan.target.__threeMesh === plan.targetMesh)
      this._applyOrientationImmediate(plan.target, plan.target.facingAngle ?? 0);
  } finally {
    plan.finish();
  }
}

function _cancelCombatContact(token) {
  const plan = this._combatContacts?.get(token);
  if (!plan) return;
  const manual = this._getManualAnimationState(plan.attacker);
  if (manual?.combatPlacement === plan) {
    this._clearManualAnimationState(plan.attacker);
    this._setAnimation(plan.attacker, 'idle', { force: true, __releaseManual: true });
  } else this._releaseCombatContact(plan);
}

function _advanceCombatContact(token, manual) {
  const plan = manual.combatPlacement;
  if (!plan?.playing) return;
  if (!stillCurrent(this, plan)) {
    this._cancelCombatContact(token);
    return;
  }
  const data = this._tokenAnimationData.get(token);
  const action = data.actions[plan.key];
  if (!plan.impacted && action.time >= plan.impactTime - 1e-6) {
    // Render the actual contact pose even when a frame steps over its marker.
    action.time = plan.impactTime;
    data.mixer.update(0);
    for (const { bone, basePosition } of this._rootBones.get(token)) {
      bone.position.x = basePosition.x;
      bone.position.z = basePosition.z;
    }
  }
  const time = action.time;
  const returnTime =
    plan.alignmentEnd *
    (1 - Math.min(1, (time - plan.recoveryStart) / (plan.duration - plan.recoveryStart)));
  const weight =
    time <= plan.impactTime
      ? smooth((time - plan.alignmentStart) / (plan.alignmentEnd - plan.alignmentStart))
      : time <= plan.recoveryStart
        ? 1
        : plan.reverseStep
          ? smooth((returnTime - plan.alignmentStart) / (plan.alignmentEnd - plan.alignmentStart))
          : 1 - smooth((time - plan.recoveryStart) / (plan.duration - plan.recoveryStart));
  plan.mesh.position.copy(plan.position).addScaledVector(plan.offset, weight);
  plan.mesh.rotation.y = plan.yaw + plan.yawDelta * weight;
  plan.mesh.updateMatrixWorld(true);
  if (!plan.impacted && time >= plan.impactTime - 1e-6) {
    plan.impacted = true;
    plan.targetData.mixer.timeScale = plan.previousTimeScale;
    plan.frozen = false;
    this._startPreparedTokenAction(plan.target, plan.reaction, plan.reaction.animation.key);
  }
}

export function installMeleeContactMethods(prototype) {
  Object.assign(prototype, {
    _waitForCombatContact,
    _prepareCombatContact,
    _releaseCombatContact,
    _cancelCombatContact,
    _advanceCombatContact,
  });
}
