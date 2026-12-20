import { getTokenCharacterRecord } from '../../entities/creatures/TokenMovement.js';
import { weaponLoadout } from '../../entities/characters/combat/WeaponCarry.js';
import { GameErrors } from '../../utils/error/ErrorHandler.js';
import {
  COMBAT_STANCES,
  getManualAction,
  HEAVY_BLADE_ACTIONS,
} from '../../config/HumanoidActionCatalog.js';
import { fitWeaponGrip, weaponHandleSection, fitWeaponHandleGeometry } from './WeaponGripFit.js';
import { bindAuthoredBow, makeBow, releaseCombatProp } from './CombatProps.js';
import { makeCompendiumWeapon } from './CompendiumWeaponModels.js';
import { handGripFrame, setWorldRotation } from './LimbPose.js';
import {
  advanceWeaponCarry,
  captureWeaponMount,
  prepareWeaponCarryMotion,
  seatCarriedWeapon,
  stowedMount,
  usesBackCarryMotion,
} from './WeaponCarryMotion.js';
import {
  combatStanceForCharacter,
  HEAVY_BLADE_VISUALS,
  isWeaponVisual,
  stowedWeaponMount,
  WEAPON_APPEARANCES,
  WEAPON_VISUALS,
} from '../../config/WeaponVisualCatalog.js';

async function prepareWeaponGrip(adapter, token, hand, three) {
  const data = adapter._tokenAnimationData.get(token);
  const side = hand.name;
  const left = side === 'mixamorigLeftHand';
  if (data.nativeCreature) {
    const grip = data.weaponGrips?.get(side);
    if (!grip) throw new Error(`The native rig has no fitted grip for ${side}`);
    return grip;
  }
  if (left && !hand.getObjectByName(`${side}Index1`)) return null;
  data.weaponGrips ??= new Map();
  if (data.weaponGrips.has(side)) return data.weaponGrips.get(side);
  const bowShot = getManualAction('combat-ranged-bow');
  const source = left ? bowShot.animation : COMBAT_STANCES.melee;
  const time = left ? bowShot.strike.releaseTime : 0;
  const clip = await adapter._resolveAnimationClip(source, null, data.clipOptions);
  if (adapter._tokenAnimationData.get(token) !== data)
    throw new Error('The character rig changed while preparing the equipped grip');
  if (!clip) throw new Error('The equipped weapon grip pose is unavailable');
  const fingers = new RegExp(`^(${side}(?:Thumb|Index|Middle|Ring|Pinky)[123])\\.quaternion$`);
  const pose = [];
  for (const track of clip.tracks) {
    const match = fingers.exec(track.name);
    if (!match) continue;
    const bone = hand.getObjectByName(match[1]);
    if (!bone?.isBone) continue;
    pose.push({
      bone,
      grip: new three.Quaternion().fromArray(track.createInterpolant().evaluate(time)),
      source: new three.Quaternion(),
      applied: false,
    });
  }
  if (!pose.length) throw new Error('This character rig has no compatible weapon-grip fingers');
  // Fit the left-hand socket on the neutral rig, not against a torso the resting hand may cross.
  const fitRoot = left ? data.templateRoot : token.__threeMesh;
  const fitHand = left ? fitRoot.getObjectByName(side) : hand;
  const fitPose = left
    ? pose.map(({ bone, grip }) => ({ bone: fitHand.getObjectByName(bone.name), grip }))
    : pose;
  const grip = {
    pose,
    socket: fitWeaponGrip(fitRoot, fitHand, fitPose, data.templateRoot, three),
  };
  data.weaponGrips.set(side, grip);
  return grip;
}

function _restoreWeaponGrip(token) {
  const state = this._weaponVisuals?.get(token);
  for (const pose of state?.grip?.pose || []) {
    if (!pose.applied) continue;
    pose.bone.quaternion.copy(pose.source);
    pose.applied = false;
  }
  const { weapon, bowWrist } = state ?? {};
  if (bowWrist?.applied) {
    (state.handMount?.parent ?? weapon.parent).quaternion.copy(bowWrist.source);
    bowWrist.applied = false;
  }
  if (weapon?.userData.gripRotation && state.drawn !== false && !state.blend)
    weapon.quaternion.fromArray(weapon.userData.gripRotation);
}

async function _prepareHeavyEdge(token, key, definition = null) {
  const state = this._weaponVisuals?.get(token);
  const action =
    definition ?? HEAVY_BLADE_ACTIONS.find(({ animation }) => key.startsWith(animation.key));
  if (!state?.weapon || !action?.strike.weapons?.includes(state.style)) return;
  const { weapon, three } = state;
  if (weapon.userData.edgeRoll?.[key]) return;
  const data = this._tokenAnimationData.get(token);
  const model = await this._cloneTemplate(data.templateRoot);
  if (this._weaponVisuals.get(token) !== state || this._tokenAnimationData.get(token) !== data)
    throw new Error('The equipped weapon changed while preparing its cutting edge');
  const hand = model?.getObjectByName('mixamorigRightHand');
  if (!hand?.isBone) throw new Error('The heavy cut has no hand rig for measuring the edge');
  const root = new three.Group();
  root.scale.copy(state.mesh.getWorldScale(new three.Vector3()));
  root.add(model);
  const sample = weapon.clone(true);
  sample.quaternion.fromArray(weapon.userData.gripRotation);
  hand.add(sample);
  const roots = this._rootBones.get(token).map(({ bone, basePosition }) => ({
    bone: model.getObjectByName(bone.name),
    basePosition,
  }));
  const roll = prepareEdgeTrack(
    root,
    sample,
    roots,
    data.actions[key].getClip(),
    action,
    key,
    three
  );
  weapon.userData.edgeRoll ??= {};
  weapon.userData.edgeRoll[key] = roll;
}

function eased(value) {
  const t = Math.max(0, Math.min(1, value));
  return t * t * (3 - 2 * t);
}

function prepareEdgeTrack(root, weapon, roots, clip, action, key, three) {
  const impact = action.strike.impactTime;
  const first = impact - 0.1;
  const blocked = key.includes('Blocked');
  const last = blocked ? impact : (action.strike.recoveryStart ?? clip.duration);
  const steeringEnd = Math.min(last, impact + 0.15);
  const frames = Math.ceil((steeringEnd - first) * 90);
  const step = (steeringEnd - first) / frames;
  const mixer = new three.AnimationMixer(root);
  const pose = mixer.clipAction(clip).setLoop(three.LoopOnce, 1);
  pose.clampWhenFinished = true;
  const samples = [];
  for (let frame = -2; frame <= frames + 2; frame++) {
    const time = Math.min(blocked ? impact : clip.duration, first + frame * step);
    pose.reset().play();
    mixer.setTime(time);
    for (const { bone, basePosition } of roots) {
      bone.position.x = basePosition.x;
      bone.position.z = basePosition.z;
    }
    weapon.updateWorldMatrix(true, true);
    samples.push({
      tip: weapon.localToWorld(new three.Vector3(0, weapon.userData.bladeSpan, 0)),
      shaft: new three.Vector3(0, 1, 0).transformDirection(weapon.matrixWorld),
      edge: new three.Vector3(-1, 0, 0).transformDirection(weapon.children[0].matrixWorld),
    });
  }
  mixer.uncacheRoot(root);
  // Clock the cutting edge around the handle without changing the source hand or blade path.
  const period = weapon.userData.weaponVisual === 'greatsword' ? Math.PI : 2 * Math.PI;
  let prior;
  const angles = samples.slice(2, -2).map(({ shaft, edge }, frame) => {
    const travel = samples[frame + 4].tip.clone().sub(samples[frame].tip).projectOnPlane(shaft);
    if (travel.lengthSq() < 1e-8) return prior ?? 0;
    const roll = Math.atan2(travel.dot(shaft.clone().cross(edge)), travel.dot(edge));
    const previous = prior ?? 0;
    const delta = roll - previous - period * Math.round((roll - previous) / period);
    const turn = step * 20;
    prior = previous + (prior === undefined ? delta : Math.max(-turn, Math.min(turn, delta)));
    return prior;
  });
  return {
    first,
    last,
    step,
    impact,
    blocked,
    angles: angles.map(
      (angle, index) =>
        ((angles[index - 1] ?? angle) + 2 * angle + (angles[index + 1] ?? angle)) / 4
    ),
  };
}

export function applyBladeEdge(weapon, key, time, duration) {
  const base = weapon?.userData.gripRotation;
  if (!base) return;
  weapon.quaternion.fromArray(base);
  const track = weapon.userData.edgeRoll?.[key];
  if (!track) return;
  const { first, last, step, impact, blocked, angles } = track;
  const phase =
    blocked && time > impact ? (impact * (duration - time)) / (duration - impact) : time;
  const frame = Math.max(0, Math.min(angles.length - 1, (phase - first) / step));
  const index = Math.floor(frame);
  const angle =
    angles[index] + ((angles[index + 1] ?? angles[index]) - angles[index]) * (frame - index);
  const recovery = Math.min(0.25, duration - last);
  const gather = recovery > 0 ? eased((phase - last) / recovery) : 0;
  weapon.rotateY(angle * eased(phase / first) * (1 - gather));
}

function _applyBowFacing(token) {
  const state = this._weaponVisuals?.get(token);
  if (
    !state?.weapon ||
    state.style !== 'bow' ||
    state.mesh !== token.__threeMesh ||
    state.drawn === false ||
    state.transition
  )
    return;
  const { three, weapon, mesh, bowHips, bowShoulder, bowWrist, grip } = state;
  const wrist = weapon.parent;
  const up = new three.Vector3(0, 1, 0);
  mesh.updateWorldMatrix(true, false);
  const front = new three.Vector3(1, 0, 0)
    .applyAxisAngle(up, -(mesh.userData.__ttBaseYaw ?? 0))
    .transformDirection(mesh.matrixWorld)
    .setY(0)
    .normalize();
  const point = new three.Vector3();
  const hip = bowHips.getWorldPosition(point).y;
  const shoulder = bowShoulder.getWorldPosition(point).y;
  const hand = wrist.getWorldPosition(point).y;
  const raise = eased((hand - hip) / Math.max(shoulder - hip, 1e-6));
  const world = new three.Quaternion()
    .setFromRotationMatrix(new three.Matrix4().makeBasis(up.clone().cross(front), up, front))
    .multiply(
      new three.Quaternion().setFromAxisAngle(new three.Vector3(1, 0, 0), (1 - raise) * 1.25)
    );
  if (bowWrist) {
    if (bowWrist.applied) wrist.quaternion.copy(bowWrist.source);
    else bowWrist.source.copy(wrist.quaternion);
    bowWrist.applied = true;
    const authored = wrist.getWorldQuaternion(new three.Quaternion());
    const socketAxis = grip.socket.axis.clone().applyQuaternion(authored);
    const handleAxis = up.applyQuaternion(world);
    const align = new three.Quaternion().setFromUnitVectors(socketAxis, handleAxis);
    setWorldRotation(wrist, authored.premultiply(align), three);
  }
  weapon.quaternion.copy(wrist.getWorldQuaternion(new three.Quaternion()).invert().multiply(world));
}

function _applyWeaponGrip(token) {
  const state = this._weaponVisuals?.get(token);
  if (!state?.weapon || state.mesh !== token.__threeMesh) return;
  advanceWeaponCarry(state);
  if (state.drawn === false) return;
  // Restore before every mixer evaluation: constant tracks may otherwise skip
  // writing their cached pose after an external finger override.
  for (const pose of state.grip?.pose || []) {
    pose.source.copy(pose.bone.quaternion);
    pose.bone.quaternion.copy(pose.grip);
    pose.applied = true;
  }
  if (state.style === 'bow') {
    this._applyBowFacing(token);
    return;
  }
  const data = this._tokenAnimationData.get(token);
  const key = data?.current;
  if (state.weapon.userData.edgeRoll?.[key])
    applyBladeEdge(state.weapon, key, data.actions[key].time, data.clips[key]);
}

function desiredLoadout(adapter, token, character) {
  let loadout = token.publicWeaponLoadout;
  if (!Array.isArray(loadout) && Object.hasOwn(token, 'publicWeaponVisual')) {
    const style = token.publicWeaponVisual;
    if (style === null) return [];
    if (!isWeaponVisual(style)) throw new Error('The equipped weapon appearance is invalid');
    const appearance = !Object.hasOwn(WEAPON_VISUALS, style)
      ? Object.keys(WEAPON_APPEARANCES).find((key) => WEAPON_APPEARANCES[key].style === style)
      : undefined;
    return [
      {
        slot: stowedWeaponMount(style),
        style,
        appearance,
        active: true,
        drawn: token.publicWeaponDrawn !== false,
      },
    ];
  }
  if (!Array.isArray(loadout)) {
    const services = adapter.gameManager.characterServices;
    const record = getTokenCharacterRecord(token, character);
    const active = record && services?.combat?.weaponCarry?.(token, record);
    loadout = weaponLoadout(record, services?.library?.catalog, {
      drawnItemId: active?.drawn ? active.itemId : null,
    });
  }
  // A combat-ending snapshot can restore the default before the last attack has played.
  const held = adapter._weaponCarryHolds?.has(token.id) && adapter._weaponVisuals?.get(token);
  const pinned =
    held && loadout.find((row) => row.slot === held.slot && row.appearance === held.appearance);
  return pinned && !pinned.active
    ? loadout.map((row) => ({ ...row, active: row === pinned, drawn: row === pinned }))
    : loadout;
}

function installMounts(state, drawn, dagger) {
  if (!stowedWeaponMount(state.style)) return;
  state.handMount = captureWeaponMount(state.weapon);
  state.stowedMount = stowedMount(state, dagger);
  const roll = WEAPON_APPEARANCES[state.appearance]?.stowRoll;
  if (roll)
    state.stowedMount.quaternion.multiply(
      new state.three.Quaternion().setFromAxisAngle(new state.three.Vector3(0, 0, 1), roll)
    );
  seatCarriedWeapon(state, drawn);
}

function notifyCarry(adapter, token) {
  if (typeof window !== 'undefined')
    window.dispatchEvent(
      new CustomEvent('taverntable:weaponCarryChanged', {
        detail: { gameManager: adapter.gameManager, token },
      })
    );
}

function weaponDrawnForPresentation(adapter, token) {
  if (adapter._weaponCarryHolds?.get(token.id)) return true;
  const state = adapter._weaponVisuals?.get(token);
  if (Array.isArray(token.publicWeaponLoadout))
    return token.publicWeaponLoadout.some(
      (row) => row.active && row.drawn && row.appearance === state?.appearance
    );
  if (Object.hasOwn(token, 'publicWeaponVisual'))
    return token.publicWeaponDrawn !== false && token.publicWeaponVisual === state?.style;
  const record = getTokenCharacterRecord(token);
  const carry =
    record && adapter.gameManager.characterServices?.combat?.weaponCarry?.(token, record);
  return carry?.drawn === true && carry.style === state?.style;
}

function setPresentedWeapon(adapter, token, active) {
  const previous = adapter._weaponVisuals.get(token);
  if (previous === active) return;
  if (previous?.weapon) previous.weapon.name = `CarriedWeapon:${previous.slot}`;
  if (active) {
    adapter._weaponVisuals.set(token, active);
    if (active.weapon) active.weapon.name = 'EquippedWeapon';
  } else adapter._weaponVisuals.delete(token);
}

function finishCarry(adapter, token, state, drawn) {
  adapter._restoreWeaponGrip(token);
  seatCarriedWeapon(state, drawn);
  if (!drawn && !state.wantedActive) {
    const slots = adapter._weaponSlots.get(token);
    setPresentedWeapon(
      adapter,
      token,
      [...slots.values()].find((slot) => slot.wantedActive)
    );
  }
  adapter._applyWeaponGrip(token);
  notifyCarry(adapter, token);
}

function canAnimateCarry(adapter, token) {
  return (
    token.__threeMesh?.visible !== false &&
    !adapter._getManualAnimationState(token) &&
    !adapter._combatContacts?.has(token) &&
    adapter.getManualActionAvailability(token, 'action-draw-preview', { approved: true }).allowed
  );
}

function syncTokenWeaponCarry(token) {
  const state = this._weaponVisuals?.get(token);
  if (!state?.weapon || !state.stowedMount || state.mesh !== token.__threeMesh) return;
  const drawn = weaponDrawnForPresentation(this, token);
  if (state.transition || state.drawn === drawn) return;
  const manual = this._getManualAnimationState(token);
  if (
    (manual && !manual.furniturePlacement && !manual.coverPlacement) ||
    this._combatContacts?.has(token) ||
    this._tokenAnimationData.get(token)?.loadingManualAction
  )
    return;
  if (
    !usesBackCarryMotion(state) ||
    !canAnimateCarry(this, token) ||
    this._weaponCarryHolds?.has(token.id)
  ) {
    finishCarry(this, token, state, drawn);
    return;
  }
  const transition = { drawn, action: null, transfer: null };
  state.transition = transition;
  notifyCarry(this, token);
  transition.done = (async () => {
    try {
      const prepared = await prepareWeaponCarryMotion(this, token, state, drawn);
      if (this._weaponVisuals.get(token) !== state || state.transition !== transition) return;
      if (
        !prepared ||
        !canAnimateCarry(this, token) ||
        weaponDrawnForPresentation(this, token) !== drawn
      )
        return;
      transition.transfer = prepared.transfer;
      transition.action = prepared.action;
      await this._startPreparedTokenAction(token, prepared.command, prepared.key, {
        waitForFinish: true,
      });
    } catch (error) {
      if (this._weaponVisuals.get(token) !== state || state.transition !== transition) return;
      GameErrors.rendering(error, {
        component: 'Token3DAdapter',
        operation: 'weaponCarry',
        tokenId: token.id,
      });
    } finally {
      if (this._weaponVisuals.get(token) === state && state.transition === transition) {
        state.transition = null;
        finishCarry(this, token, state, weaponDrawnForPresentation(this, token));
      }
    }
  })();
}

function weaponCarryPending(token) {
  const state = this._weaponVisuals?.get(token);
  return !!(
    state?.weapon &&
    state.stowedMount &&
    (state.transition || state.drawn !== weaponDrawnForPresentation(this, token))
  );
}

function holdWeaponDrawn(ids) {
  this._weaponCarryHolds ??= new Map();
  const holds = this._weaponCarryHolds;
  const wanted = new Set(ids);
  for (const id of wanted) holds.set(id, (holds.get(id) ?? 0) + 1);
  return () => {
    for (const id of wanted) {
      const count = holds.get(id);
      if (count === 1) holds.delete(id);
      else if (count > 1) holds.set(id, count - 1);
    }
  };
}

async function prepareAttackWeapon(token) {
  const state = this._weaponVisuals?.get(token);
  if (!state?.stowedMount) return;
  if (state.transition?.drawn) await state.transition.done;
  else if (state.transition) {
    state.transition = null;
    this._clearManualAnimationState(token);
  }
  if (this._weaponVisuals.get(token) !== state) return;
  if (!state.drawn || state.blend) {
    seatCarriedWeapon(state, true);
    this._applyWeaponGrip(token);
  }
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

async function loadMountedWeapon(adapter, token, state) {
  const { mesh, style, appearance, native } = state;
  const current = () =>
    adapter._weaponSlots.get(token)?.get(state.slot) === state && token.__threeMesh === mesh;
  const presented = () => adapter._weaponVisuals.get(token) === state;
  if (style === 'bow' && !appearance) {
    const hand = mesh.getObjectByName(native ? 'hand_l' : 'mixamorigLeftHand');
    const hips = mesh.getObjectByName(native ? 'pelvis' : 'mixamorigHips');
    const shoulder = mesh.getObjectByName(native ? 'upperarm_l' : 'mixamorigLeftArm');
    if (!hand?.isBone || !hips?.isBone || !shoulder?.isBone)
      throw new Error('This character cannot hold the bow');
    const three = await adapter._getThree();
    if (!current()) return false;
    const grip = await prepareWeaponGrip(adapter, token, hand, three);
    if (!current()) return false;
    const size = adapter.gameManager.spatial.tileWorldSize * adapter._getTokenSizeMultiplier(token);
    const scale = hand.getWorldScale(new three.Vector3()).y;
    if (!(scale > 0)) throw new Error('Invalid bow grip scale');
    const socket = grip?.socket;
    const bow = makeBow(
      size,
      socket && { radius: socket.radius * scale, span: socket.span * scale }
    );
    bow.scale.setScalar(1 / scale);
    bow.position.copy(socket?.position ?? handGripFrame(hand, three).position);
    bow.userData.weaponVisual = 'bow';
    hand.add(bow);
    state.grip = grip;
    if (grip) state.bowWrist = { source: new three.Quaternion(), applied: false };
    state.bowHips = hips;
    state.bowShoulder = shoulder;
    state.three = three;
    state.weapon = bow;
    adapter._applyWeaponGrip(token);
    return true;
  }
  const definition = appearance ? WEAPON_APPEARANCES[appearance] : WEAPON_VISUALS[style];
  const cache = adapter.gameManager.modelAssetCache;
  if (definition.asset && !cache?.hasProtectedAssetKeyProvider?.())
    throw new Error(`Cannot display ${appearance}: Hearthfold model access is unavailable`);
  const [three, source] = await Promise.all([
    adapter._getThree(),
    definition.asset
      ? cache.getModel(definition.asset)
      : definition.illustrated
        ? null
        : adapter._loadWeaponTemplate(definition.path),
  ]);
  if (!three) throw new Error('Weapon appearances require Three.js');
  if (!current()) return false;
  if (!source && !definition.illustrated)
    throw new Error(`The equipped weapon model is unavailable: ${appearance ?? style}`);
  const hand = mesh.getObjectByName(
    style === 'bow'
      ? native
        ? 'hand_l'
        : 'mixamorigLeftHand'
      : native
        ? 'hand_r'
        : 'mixamorigRightHand'
  );
  if (!hand?.isBone) throw new Error('This character rig cannot attach an equipped weapon');
  const gripPose = await prepareWeaponGrip(adapter, token, hand, three);
  if (!current()) return false;
  if (
    definition.asset &&
    (cache !== adapter.gameManager.modelAssetCache ||
      cache.protectedAccessVersion !== state.accessVersion)
  )
    throw new Error('Protected weapon access changed while fitting the model');
  mesh.updateMatrixWorld(true);
  const socket = gripPose?.socket;
  const handScale = hand.getWorldScale(new three.Vector3()).y;
  const template = definition.illustrated ? makeCompendiumWeapon(appearance) : source;
  const bounds = new three.Box3().setFromObject(template);
  const size = bounds.getSize(new three.Vector3());
  const height = appearance ? Math.max(size.x, size.y, size.z) : size.y;
  if (!(handScale > 0) || !(height > 0)) throw new Error('Invalid equipped weapon dimensions');
  const weapon = new three.Group();
  weapon.name = presented() ? 'EquippedWeapon' : `CarriedWeapon:${state.slot}`;
  weapon.userData.__ttTokenDecoration = true;
  weapon.userData.__ttTokenEquipment = true;
  weapon.userData.weaponVisual = style;
  if (appearance) weapon.userData.weaponAppearance = appearance;
  weapon.userData.carrySlot = state.slot;
  weapon.position.copy(socket?.position ?? handGripFrame(hand, three).position);
  if (socket)
    weapon.quaternion.setFromRotationMatrix(
      new three.Matrix4().makeBasis(socket.u, socket.axis, socket.normal)
    );
  const tile = adapter.gameManager.spatial.tileWorldSize;
  const rest = state.templateRoot;
  // Native art retains its physical proportions, from child-sized rigs to giants.
  const unit = native
    ? rest
        .getObjectByName('neck_01')
        .getWorldPosition(new three.Vector3())
        .distanceTo(rest.getObjectByName('pelvis').getWorldPosition(new three.Vector3())) *
      (1.524 / 0.62)
    : tile;
  weapon.scale.setScalar(
    (definition.length * unit * adapter._getTokenSizeMultiplier(token)) / (height * handScale)
  );
  const model = definition.illustrated ? template : template.clone(true);
  const mount = definition.asset ? cache.getModelDescriptor(definition.asset)?.equipment : null;
  if (definition.asset && (!(mount?.gripRadius > 0) || !(mount.handleEnd > 0)))
    throw new Error(`Missing grip measurements for ${appearance}`);
  const axis = mount && new three.Vector3().fromArray(mount.handleAxis);
  let grip = appearance ? 0 : definition.grip;
  const handleEnd = mount?.handleEnd ?? definition.handleEnd;
  if (style === 'greatsword') {
    const index = hand.getObjectByName(native ? 'index_01_r' : 'mixamorigRightHandIndex1');
    if (!index?.isBone) throw new Error('The greatsword grip needs the leading knuckle joint');
    const knuckleReach = hand
      .worldToLocal(index.getWorldPosition(new three.Vector3()))
      .sub(socket.position)
      .dot(socket.axis);
    grip = Math.min(grip, handleEnd - knuckleReach / weapon.scale.y);
  }
  const section = mount
    ? {
        center: new three.Vector3().fromArray(mount.grip).addScaledVector(axis, grip),
        radius: mount.gripRadius,
        axis,
      }
    : definition.illustrated
      ? {
          center: new three.Vector3(),
          radius: model.userData.gripRadius,
          axis: new three.Vector3(0, 1, 0),
        }
      : weaponHandleSection(template, grip, three);
  state.three = three;
  if (HEAVY_BLADE_VISUALS.includes(style) || style === 'axe') {
    weapon.userData.gripRotation = weapon.quaternion.toArray();
    weapon.userData.bladeSpan = bounds.max.y - section.center.y;
  }
  // Fit only the handle; scaling the entire model can erase the blade or axe head.
  const girth = socket ? socket.radius / (section.radius * weapon.scale.y) : 1;
  model.traverse((node) => {
    if (!node.isMesh) return;
    if (!definition.illustrated) {
      node.geometry = node.geometry.clone();
      node.material = Array.isArray(node.material)
        ? node.material.map((material) => material.clone())
        : node.material.clone();
    }
    for (const material of Array.isArray(node.material) ? node.material : [node.material])
      if (!appearance && material.isMeshStandardMaterial)
        material.metalness = Math.min(material.metalness, 0.35);
    node.castShadow = true;
    node.receiveShadow = true;
  });
  weapon.add(model);
  state.weapon = weapon;
  if (socket && girth !== 1) fitWeaponHandleGeometry(model, section, girth, handleEnd, three);
  if (mount) {
    model.quaternion.setFromUnitVectors(axis, new three.Vector3(0, 1, 0));
    if (mount.forward[0] === -1) model.rotateY(Math.PI);
  } else model.rotation.y = definition.rotationY ?? 0;
  model.position.copy(section.center).applyQuaternion(model.quaternion).negate();
  if (style === 'bow') bindAuthoredBow(weapon, model, mount.attachments);
  hand.add(weapon);
  state.grip = gripPose;
  if (style === 'bow') {
    state.bowHips = mesh.getObjectByName(native ? 'pelvis' : 'mixamorigHips');
    state.bowShoulder = mesh.getObjectByName(native ? 'upperarm_l' : 'mixamorigLeftArm');
    if (gripPose) state.bowWrist = { source: new three.Quaternion(), applied: false };
  }
  installMounts(
    state,
    presented() && state.wantedDrawn,
    style === 'dagger'
      ? {
          template: rest,
          guard: handleEnd - section.center.y,
          radius: section.radius,
          above: handleEnd - bounds.min.y,
          below: bounds.max.y - handleEnd,
        }
      : null
  );
  if (presented()) adapter._applyWeaponGrip(token);
  if (state.stowedMount) notifyCarry(adapter, token);
  return true;
}

function cancelTransfer(adapter, token, state) {
  const action = state.transition?.action;
  state.transition = null;
  if (action?.isRunning()) adapter._clearManualAnimationState(token);
}

async function refreshTokenWeapon(token, character = null, { settle = false } = {}) {
  const mesh = token?.__threeMesh;
  const data = this._tokenAnimationData.get(token);
  if (!mesh?.userData?.__tt3DToken || (data?.nativeCreature && !data.weaponGrips?.size))
    return false;
  if (!data?.nativeCreature)
    mesh.traverse((node) => {
      if (node.name === 'Puglin_Stick' || node.name === 'Imp_Mace') node.visible = false;
    });
  const desired = desiredLoadout(this, token, character);
  if (data)
    data.combatStanceProfile = Object.hasOwn(token, 'publicCombatStance')
      ? token.publicCombatStance
      : combatStanceForCharacter(
          getTokenCharacterRecord(token, character),
          this.gameManager.characterServices?.library,
          {
            weaponLoadout: desired,
            weaponDrawn: !desired.length || desired.some((row) => row.drawn),
          }
        );
  this._weaponVisuals ??= new WeakMap();
  this._weaponSlots ??= new WeakMap();
  const slots = this._weaponSlots.get(token) ?? new Map();
  this._weaponSlots.set(token, slots);
  const previous = this._weaponVisuals.get(token);
  const cache = this.gameManager.modelAssetCache;
  const version = cache?.protectedAccessVersion;
  for (const [slot, state] of slots) {
    const row = desired.find((entry) => entry.slot === slot);
    if (
      row &&
      mesh === state.mesh &&
      state.appearance === row.appearance &&
      state.style === (WEAPON_APPEARANCES[row.appearance]?.style ?? row.style) &&
      (!WEAPON_APPEARANCES[row.appearance]?.asset ||
        (state.cache === cache && state.accessVersion === version))
    )
      continue;
    if (state === previous) this._restoreWeaponGrip(token);
    cancelTransfer(this, token, state);
    slots.delete(slot);
    releaseCombatProp(state.weapon);
  }
  const pending = [];
  for (const row of desired) {
    let state = slots.get(row.slot);
    if (!state) {
      state = {
        mesh,
        native: !!data?.nativeCreature,
        templateRoot: data?.templateRoot,
        slot: row.slot,
        appearance: row.appearance,
        style: WEAPON_APPEARANCES[row.appearance]?.style ?? row.style,
        accessVersion: version,
        cache: WEAPON_APPEARANCES[row.appearance]?.asset ? cache : null,
        transition: null,
      };
      slots.set(row.slot, state);
    }
    state.wantedActive = row.active;
    state.wantedDrawn = row.drawn;
  }
  const chosen = [...slots.values()].find((state) => state.wantedActive);
  const retained = previous && slots.get(previous.slot) === previous;
  // The rules return to the default on Stow. Keep animating the outgoing prop
  // until its authored handoff and recovery finish.
  const stowing =
    !settle &&
    retained &&
    previous !== chosen &&
    !chosen?.wantedDrawn &&
    usesBackCarryMotion(previous) &&
    (previous.drawn || previous.transition?.drawn === false);
  const active = stowing ? previous : chosen;
  if (retained && previous !== active) {
    this._restoreWeaponGrip(token);
    cancelTransfer(this, token, previous);
    if (previous.weapon) seatCarriedWeapon(previous, false);
  }
  setPresentedWeapon(this, token, active);
  for (const state of slots.values()) {
    if (settle && state === active && state.stowedMount) {
      this._restoreWeaponGrip(token);
      cancelTransfer(this, token, state);
      seatCarriedWeapon(state, state.wantedDrawn || !!this._weaponCarryHolds?.get(token.id));
      this._applyWeaponGrip(token);
    }
    state.pending ??= loadMountedWeapon(this, token, state).catch((error) => {
      if (slots.get(state.slot) !== state) return false;
      slots.delete(state.slot);
      if (this._weaponVisuals.get(token) === state) this._weaponVisuals.delete(token);
      releaseCombatProp(state.weapon);
      throw error;
    });
    pending.push(state.pending);
  }
  if (!settle && (previous !== active || stowing)) this.syncTokenWeaponCarry(token);
  return (await Promise.all(pending)).some(Boolean);
}

function releaseTokenWeapon(token) {
  this._restoreWeaponGrip(token);
  const slots = this._weaponSlots?.get(token);
  this._weaponVisuals?.delete(token);
  this._weaponSlots?.delete(token);
  for (const state of slots?.values() ?? []) {
    cancelTransfer(this, token, state);
    releaseCombatProp(state.weapon);
  }
  slots?.clear();
}

export function installWeaponVisualMethods(prototype) {
  prototype._prepareHeavyEdge = _prepareHeavyEdge;
  prototype._restoreWeaponGrip = _restoreWeaponGrip;
  prototype._applyBowFacing = _applyBowFacing;
  prototype._applyWeaponGrip = _applyWeaponGrip;
  prototype._loadWeaponTemplate = _loadWeaponTemplate;
  prototype.refreshTokenWeapon = refreshTokenWeapon;
  prototype.syncTokenWeaponCarry = syncTokenWeaponCarry;
  prototype.weaponCarryPending = weaponCarryPending;
  prototype.holdWeaponDrawn = holdWeaponDrawn;
  prototype.prepareAttackWeapon = prepareAttackWeapon;
  prototype.releaseTokenWeapon = releaseTokenWeapon;
}
