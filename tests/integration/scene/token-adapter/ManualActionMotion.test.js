import { DEFAULT_CHARACTER_ID } from '../../../../src/config/CharacterCatalog.js';
import * as three from 'three';
import {
  getManualAction,
  MANUAL_ACTIONS,
  RADIAL_EMOTES,
} from '../../../../src/config/HumanoidActionCatalog.js';
import { CharacterLibrary } from '../../../../src/entities/characters/CharacterLibrary.js';
import CombatSession from '../../../../src/entities/characters/CombatSession.js';
import { playAttackVisuals } from '../../../../src/scene/token-adapter/AttackCombination.js';
import { weaponVisualForEntry } from '../../../../src/config/WeaponVisualCatalog.js';
import { HEARTHFOLD_WEAPON_ASSETS } from '../../../../src/config/assets/HearthfoldWeaponAssets.js';
import { linkTokenCharacter } from '../../../../src/entities/creatures/TokenMovement.js';
import snapshot from '../../../../assets/data/srd2014.json';
import {
  executePlayerCommand,
  playerCommandReceipt,
} from '../../../../src/campaigns/ServerGameplay.js';
import { sceneState } from '../../../helpers/sceneState.js';
import {
  createHumanoidFixture,
  finishHumanoid,
  handPositions,
  humanoidBounds,
  installHumanoidAssetFiles,
  stepHumanoid,
  testedHumanoidTypes,
} from '../../../helpers/humanoid-fixture.js';

let restoreFiles;
const fixtures = [];
beforeAll(() => {
  restoreFiles = installHumanoidAssetFiles();
});
afterEach(() => {
  for (const f of fixtures.splice(0)) f.adapter.disposeMovementRange();
});
afterAll(() => restoreFiles());
async function fixture(type, height) {
  const f = await createHumanoidFixture({ type, height });
  fixtures.push(f);
  return f;
}

function bindEquipment(f, library, id) {
  const combat = new CombatSession({ library });
  f.gm.characterServices = { library, combat };
  linkTokenCharacter(f.token, library, id);
  // These lifecycle tests exercise mounting independently of access to the purchased art.
  const model = new three.Group();
  model.add(new three.Mesh(new three.CylinderGeometry(0.035, 0.035, 1)));
  f.gm.modelAssetCache = {
    hasProtectedAssetKeyProvider: () => true,
    protectedAccessVersion: 1,
    getModelDescriptor: (asset) => HEARTHFOLD_WEAPON_ASSETS.find(({ id }) => id === asset),
    getModel: jest.fn(async () => model.clone(true)),
  };
  return combat;
}

async function finishLiveCarry(f, observe = () => {}) {
  for (let frame = 0; frame < 720 && f.adapter.weaponCarryPending(f.token); frame++) {
    f.adapter.syncTokenWeaponCarry(f.token);
    const transition = f.adapter._weaponVisuals.get(f.token)?.transition;
    if (transition && !transition.action) await new Promise((resolve) => setTimeout(resolve, 0));
    stepHumanoid(f, 1 / 120);
    if (transition) await observe(transition);
  }
  expect(f.adapter.weaponCarryPending(f.token)).toBe(false);
}

test.each(['draw', 'stow'])(
  'choosing a non-default back weapon plays its live %s',
  async (operation) => {
    const f = await fixture('knight', 0);
    const library = new CharacterLibrary({
      ruleset: '2014',
      catalog: snapshot.entries,
      classes: snapshot.classes,
      storage: localStorage,
    });
    const id = library.create('Carry choice');
    library.add(id, 'item:dagger', { equip: true });
    const sword = library.add(id, 'item:longsword', { equip: true });
    const combat = bindEquipment(f, library, id);
    const draw = operation === 'draw';
    if (!draw) combat.setWeaponDrawn(f.token, true, sword);
    await f.adapter.refreshTokenWeapon(f.token, null, { settle: true });
    const slots = f.adapter._weaponSlots.get(f.token);
    const back = slots.get('back');
    const hip = slots.get('hip').weapon;
    const start = draw ? 'mixamorigSpine2' : 'mixamorigRightHand';
    const end = draw ? 'mixamorigRightHand' : 'mixamorigSpine2';
    expect(back.weapon.parent.name).toBe(start);
    combat.setWeaponDrawn(f.token, draw, draw ? sword : undefined);
    await f.adapter.refreshTokenWeapon(f.token);
    f.adapter.syncTokenWeaponCarry(f.token);
    expect(back.weapon.parent.name).toBe(start);
    let playingFrames = 0;
    let handedOff = false;
    await finishLiveCarry(f, async (transition) => {
      if (transition.action?.isRunning()) {
        expect(f.data.current).toBe(draw ? 'combatReadyWeaponCarry' : 'combatStowWeaponCarry');
        playingFrames++;
        if (!handedOff && back.weapon.parent.name === end) {
          handedOff = true;
          // A live snapshot arriving after the transfer must not truncate the remaining clip.
          await f.adapter.refreshTokenWeapon(f.token);
          expect(back.transition).toBe(transition);
        }
      }
      expect(hip.parent.name).toBe('mixamorigHips');
    });
    expect(playingFrames).toBeGreaterThan(1);
    expect(handedOff).toBe(true);
    expect(back.weapon.parent.name).toBe(end);
    expect(f.mesh.getObjectByName('EquippedWeapon')).toBe(draw ? back.weapon : hip);
    expect(library.get(id).visualWeaponId).toBe('');
    combat.setWeaponDrawn(f.token, !draw, draw ? undefined : sword);
    await f.adapter.refreshTokenWeapon(f.token, null, { settle: true });
    expect(back.weapon.parent.name).toBe(start);
    expect(back.transition).toBeNull();
  }
);

test('all combat practice clips are playable once and do not move the actor', async () => {
  const f = await createHumanoidFixture({ type: 'knight', height: 0, animationKeys: ['idle'] });
  fixtures.push(f);
  const anchor = { ...f.token.world };
  const position = f.mesh.position.clone();
  const clips = MANUAL_ACTIONS.filter(
    ({ group }) => group === 'combat-practice' || group === 'combat-poses'
  );
  expect(clips.length).toBeGreaterThan(20);
  for (const clip of clips) {
    await f.adapter.playTokenAction(f.token, clip.id);
    expect(f.data.current).toBe(clip.animation.key);
    let horizontalTravel = 0;
    for (let frame = 0; frame < Math.ceil((f.data.clips[clip.animation.key] + 0.6) * 30); frame++) {
      stepHumanoid(f, 1 / 30);
      horizontalTravel = Math.max(
        horizontalTravel,
        Math.hypot(f.mesh.position.x - position.x, f.mesh.position.z - position.z)
      );
    }
    expect(f.data.current).toBe('idle');
    expect(f.token.world).toEqual(anchor);
    expect(horizontalTravel).toBeLessThan(0.001);
  }
}, 120000);

test('named emotes load on demand, animate the equipped rig in place, and yield to another action or movement', async () => {
  const files = three.FileLoader.prototype.load;
  const start = files.mock.calls.length;
  const f = await fixture('knight', 0);
  const { adapter, token, mesh, data } = f;
  adapter._animationClipCache = new Map();
  adapter._animationSourceCache = new Map();
  const library = new CharacterLibrary({
    ruleset: '2014',
    catalog: snapshot.entries,
    classes: snapshot.classes,
    storage: localStorage,
  });
  const id = library.create('Emote performer', { conditions: ['blinded'] });
  const sword = library.add(id, 'item:longsword', { equip: true });
  const combat = bindEquipment(f, library, id);
  combat.setWeaponDrawn(token, true, sword);
  await adapter.refreshTokenWeapon(token, null, { settle: true });
  const hand = mesh.getObjectByName('mixamorigRightHand');
  const weapon = mesh.getObjectByName('EquippedWeapon');
  expect(weapon.parent).toBe(hand);
  const sheet = library.get(id);
  const world = { ...token.world };
  const position = mesh.position.clone();
  const placement = [token.gridX, token.gridY, token.facingAngle];
  const emotes = RADIAL_EMOTES.filter(({ animation }) => animation.format === 'GLB');
  const paths = [...new Set(emotes.map(({ animation }) => animation.path))];
  const downloads = () =>
    files.mock.calls
      .slice(start)
      .map(([url]) => url)
      .filter((url) => paths.includes(url));
  expect(downloads()).toHaveLength(0);
  for (const {
    id: command,
    animation: { key, clipName },
  } of emotes) {
    expect(adapter.hasAnimation(token, key)).toBe(false);
    await adapter.playTokenAction(token, command);
    expect(data.current).toBe(key);
    const action = data.actions[key];
    expect(action.getClip().name).toBe(clipName);
    const before = handPositions(f);
    let travel = 0;
    // Let a one-shot recover and a loop run past its end. Interrupt the other takes mid-motion.
    const seconds = ['Drink', 'Idle_TalkingPhone_Loop'].includes(clipName)
      ? action.getClip().duration + 0.4
      : 0.6;
    for (let frame = 0; frame < Math.ceil(seconds * 30); frame++) {
      stepHumanoid(f, 1 / 30);
      travel = Math.max(travel, ...handPositions(f).map((p, i) => p.distanceTo(before[i])));
      expect(mesh.position.distanceTo(position)).toBeLessThan(0.001);
    }
    if (
      ['Celebration', 'Drink', 'Sitting_Nodding_Loop', 'Idle_TalkingPhone_Loop'].includes(clipName)
    )
      expect(travel).toBeGreaterThan(0.01);
    expect(data.current).toBe(clipName === 'Drink' ? 'idle' : key);
    expect(token.world).toEqual(world);
    expect([token.gridX, token.gridY, token.facingAngle]).toEqual(placement);
    expect(mesh.getObjectByName('EquippedWeapon')).toBe(weapon);
    expect(weapon.parent).toBe(hand);
    expect(library.get(id)).toEqual(sheet);
  }
  expect(downloads()).toEqual(paths);
  expect(adapter.requestMoveToGrid(token, 4, 4)?.cost).toBe(5);
  finishHumanoid(f);
  expect(token.world).toEqual({ x: 4.5, y: 0, z: 4.5 });
  expect(data.current).toBe('idle');
  expect(adapter._getManualAnimationState(token)).toBeNull();
  expect(weapon.parent).toBe(hand);
  expect(library.get(id)).toEqual(sheet);
}, 120000);

test.each(
  testedHumanoidTypes.flatMap((type) =>
    ['item:handaxe', 'item:battleaxe', 'item:greataxe'].map((entryId) => [type, entryId])
  )
)('%s %s cutting edge faces away from the wielding palm', async (type, entryId) => {
  const f = await fixture(type, 0);
  const library = new CharacterLibrary({
    ruleset: '2014',
    catalog: snapshot.entries,
    classes: snapshot.classes,
    storage: localStorage,
  });
  f.token.publicWeaponVisual = weaponVisualForEntry(library.catalog.get(entryId));
  await f.adapter.refreshTokenWeapon(f.token);
  f.mesh.updateMatrixWorld(true);
  const weapon = f.mesh.getObjectByName('EquippedWeapon');
  const model = weapon.children[0];
  const mesh = model.getObjectByProperty('isMesh', true);
  const positions = mesh.geometry.getAttribute('position');
  const meshToModel = model.matrixWorld.clone().invert().multiply(mesh.matrixWorld);
  let edge = new three.Vector3(Infinity, 0, 0);
  for (let index = 0; index < positions.count; index++) {
    const point = new three.Vector3()
      .fromBufferAttribute(positions, index)
      .applyMatrix4(meshToModel);
    if (point.x < edge.x) edge = point;
  }
  const blade = edge
    .clone()
    .applyMatrix4(model.matrixWorld)
    .sub(new three.Vector3(0, edge.y, edge.z).applyMatrix4(model.matrixWorld));
  const hand = weapon.parent;
  const index = f.mesh.getObjectByName('mixamorigRightHandIndex1');
  const outer =
    f.mesh.getObjectByName('mixamorigRightHandPinky1') ||
    f.mesh.getObjectByName('mixamorigRightHandRing1');
  const fingers = index
    .getWorldPosition(new three.Vector3())
    .add(outer.getWorldPosition(new three.Vector3()))
    .multiplyScalar(0.5)
    .sub(hand.getWorldPosition(new three.Vector3()));
  expect(blade.dot(fingers)).toBeGreaterThan(0);
});

test.each(['leaf', 'absent'])('a three-joint hand fits %s fingertip markers', async (tip) => {
  const f = await fixture('mannequin', 0);
  // Isolate the fit cache and reproduce the normalized GLB finger hierarchy.
  f.data.templateRoot = await f.adapter._cloneTemplate(f.data.templateRoot);
  for (const root of [f.data.templateRoot, f.mesh]) {
    for (const finger of ['Index', 'Middle', 'Ring', 'Pinky']) {
      const name = `mixamorigRightHand${finger}4`;
      const end = root.getObjectByName(name);
      // Remove the FBX bind copies as well as the driver.
      end.removeFromParent();
      if (tip === 'leaf') {
        const marker = new three.Object3D();
        marker.name = `${finger.toLowerCase()}_04_leaf_r`;
        marker.position.copy(end.position);
        root.getObjectByName(`mixamorigRightHand${finger}3`).add(marker);
      }
      expect(root.getObjectByName(name)).toBeUndefined();
    }
  }
  f.token.publicWeaponVisual = 'sword';
  await expect(f.adapter.refreshTokenWeapon(f.token)).resolves.toBe(true);
  const hand = f.mesh.getObjectByName('mixamorigRightHand');
  const visual = f.mesh.getObjectByName('EquippedWeapon');
  expect(visual.parent).toBe(hand);
  const index = hand.getObjectByName('mixamorigRightHandIndex1').position;
  const pinky = hand.getObjectByName('mixamorigRightHandPinky1').position;
  const span = index.distanceTo(pinky);
  expect(visual.position.distanceTo(index.clone().lerp(pinky, 0.5))).toBeLessThan(span);
  expect(f.data.weaponGrips.get(hand.name).socket.radius).toBeGreaterThan(span * 0.065);
});

test('switching weapons preserves proportional size on an enlarged creature', async () => {
  const f = await fixture('mannequin', 0);
  const library = new CharacterLibrary({
    ruleset: '2014',
    catalog: snapshot.entries,
    classes: snapshot.classes,
    storage: localStorage,
  });
  const id = library.create('Enlarged weapon bearer');
  const sword = library.add(id, 'item:longsword', { equip: true });
  const axe = library.add(id, 'item:battleaxe');
  bindEquipment(f, library, id);
  await f.adapter.refreshTokenWeapon(f.token);
  const size = () => {
    f.mesh.updateMatrixWorld(true);
    return new three.Box3()
      .setFromObject(f.mesh.getObjectByName('EquippedWeapon'))
      .getSize(new three.Vector3())
      .length();
  };
  const original = size();
  f.token.publicSizeMultiplier = 2;
  f.adapter._syncTokenSize(f.token);
  expect(size()).toBeCloseTo(original * 2, 4);
  library.equip(id, axe, true);
  await f.adapter.refreshTokenWeapon(f.token);
  library.equip(id, sword, true);
  await f.adapter.refreshTokenWeapon(f.token);
  expect(size()).toBeCloseTo(original * 2, 4);
});

test('a final attack keeps the chosen hip weapon in hand until playback finishes', async () => {
  const f = await fixture('knight', 0);
  const library = new CharacterLibrary({
    ruleset: '2014',
    catalog: snapshot.entries,
    classes: snapshot.classes,
    storage: localStorage,
  });
  const id = library.create('Two weapons');
  library.add(id, 'item:greatsword', { equip: true });
  const axe = library.add(id, 'item:handaxe', { equip: true });
  const combat = bindEquipment(f, library, id);
  combat.setWeaponDrawn(f.token, true, axe);
  combat.startTurn(f.token);
  await f.adapter.refreshTokenWeapon(f.token);
  await f.adapter.syncCombatStances();
  expect(f.data.current).toBe('combatMeleeIdle');
  const held = f.mesh.getObjectByName('EquippedWeapon');
  expect(held.userData.weaponAppearance).toBe('handaxe');
  await playAttackVisuals(
    f.gm,
    [
      {
        tokenId: f.token.id,
        commandId: 'final-cut',
        actionId: 'combat-blade-cycle-a',
        contact: {
          targetId: 'target',
          result: 'hit',
          weapon: 'handaxe',
          mapId: 'map-main',
          origin: { x: 2, y: 0, z: 1 },
          facingAngle: 0,
        },
      },
    ],
    async () => {
      combat.endCombat();
      await f.adapter.refreshTokenWeapon(f.token);
      expect(f.mesh.getObjectByName('EquippedWeapon')).toBe(held);
      expect(held.parent.name).toBe('mixamorigRightHand');
      return { completed: true };
    }
  );
  expect(held.parent.name).toBe('mixamorigHips');
  expect(f.mesh.getObjectByName('EquippedWeapon').userData.weaponAppearance).toBe('greatsword');
});

test('a late weapon model cannot replace a newer equipment choice or return after token removal', async () => {
  const f = await fixture('mannequin', 0);
  const library = new CharacterLibrary({
    ruleset: '2014',
    catalog: snapshot.entries,
    classes: snapshot.classes,
    storage: localStorage,
  });
  const id = library.create('Changing weapons');
  const sword = library.add(id, 'item:longsword', { equip: true });
  const axe = library.add(id, 'item:battleaxe');
  bindEquipment(f, library, id);
  const load = f.gm.modelAssetCache.getModel.getMockImplementation();
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  f.gm.modelAssetCache.getModel.mockImplementation(async (asset) => {
    if (asset === 'hearthfold-weapon-longsword') await gate;
    return load(asset);
  });
  const old = f.adapter.refreshTokenWeapon(f.token);
  library.equip(id, axe, true);
  await f.adapter.refreshTokenWeapon(f.token);
  release();
  expect(await old).toBe(false);
  expect(f.mesh.getObjectByName('EquippedWeapon')?.userData.weaponVisual).toBe('axe');
  library.equip(id, sword, true);
  const loading = f.adapter.refreshTokenWeapon(f.token);
  f.adapter.releaseTokenVisual(f.token);
  expect(await loading).toBe(false);
  expect(f.mesh.getObjectByName('EquippedWeapon')).toBeUndefined();
});

describe.each(testedHumanoidTypes)('%s natural manual motion', (type) => {
  test('the selected equipped weapon follows the animated hand and is replaced when equipment changes', async () => {
    const f = await fixture(type, 0);
    const library = new CharacterLibrary({
      ruleset: '2014',
      catalog: snapshot.entries,
      classes: snapshot.classes,
      storage: localStorage,
    });
    const characterId = library.create('Weapon bearer');
    const sword = library.add(characterId, 'item:longsword', { equip: true });
    const axe = library.add(characterId, 'item:handaxe', { equip: true });
    const combat = bindEquipment(f, library, characterId);
    combat.setWeaponDrawn(f.token, true);
    await f.adapter.refreshTokenWeapon(f.token);
    let weapon = f.mesh.getObjectByName('EquippedWeapon');
    expect(weapon?.userData.weaponVisual).toBe('sword');
    expect(weapon.parent.name).toBe('mixamorigRightHand');
    expect(f.mesh.getObjectByName('CarriedWeapon:hip').parent.name).toBe('mixamorigHips');
    const before = weapon.getWorldPosition(new three.Vector3());
    await f.adapter.playTokenAction(f.token, 'action-sword-strike');
    for (let frame = 0; frame < 60; frame++) stepHumanoid(f);
    expect(weapon.getWorldPosition(new three.Vector3()).distanceTo(before)).toBeGreaterThan(0.05);
    library.edit(characterId, { visualWeaponId: axe });
    await f.adapter.refreshTokenWeapon(f.token);
    expect(f.mesh.getObjectByName('EquippedWeapon')).toBe(weapon);
    combat.setWeaponDrawn(f.token, false);
    await f.adapter.refreshTokenWeapon(f.token);
    await finishLiveCarry(f);
    weapon = f.mesh.getObjectByName('EquippedWeapon');
    expect(weapon?.userData.weaponVisual).toBe('handaxe');
    expect(weapon.parent.name).toBe('mixamorigHips');
    expect(f.mesh.getObjectByName('CarriedWeapon:back').parent.name).toBe('mixamorigSpine2');
    library.equip(characterId, axe, false);
    await f.adapter.refreshTokenWeapon(f.token);
    expect(f.mesh.getObjectByName('EquippedWeapon')?.userData.weaponVisual).toBe('sword');
    library.equip(characterId, sword, false);
    await f.adapter.refreshTokenWeapon(f.token);
    expect(f.mesh.getObjectByName('EquippedWeapon')).toBeUndefined();
    expect(f.mesh.getObjectByName('Puglin_Stick')?.visible).not.toBe(true);
    expect(f.mesh.getObjectByName('Imp_Mace')?.visible).not.toBe(true);
  });

  test('sword and quick-spell previews visibly animate in place and recover', async () => {
    const f = await fixture(type, 0);
    const world = { ...f.token.world };
    const clips = [];
    for (const [command, key] of [
      ['action-sword-strike', 'actionSwordStrike'],
      ['action-sword-heavy', 'actionSwordHeavy'],
      ['action-cast-quick', 'actionCastQuick'],
      ['action-ranged-attack', 'actionRangedAttack'],
    ]) {
      const before = handPositions(f);
      await f.adapter.playTokenAction(f.token, command);
      const action = f.data.actions[key];
      clips.push(action.getClip());
      let handTravel = 0;
      const frames = Math.ceil(action.getClip().duration * 120) + 35;
      for (let frame = 0; frame < frames; frame++) {
        stepHumanoid(f);
        const hands = handPositions(f);
        handTravel = Math.max(
          handTravel,
          ...hands.map((hand, index) => hand.distanceTo(before[index]))
        );
        expect(f.token.world).toEqual(world);
      }
      expect(handTravel).toBeGreaterThan(0.05);
      expect(f.data.current).toBe('idle');
    }
    expect(clips[0].duration).not.toBeCloseTo(clips[1].duration, 3);
  });

  test('Source blade cuts include authored recovery and preserve the actual rig placement', async () => {
    const f = await fixture(type, 0);
    const world = { ...f.token.world };
    const facing = f.token.facingAngle;
    for (const [command, key, duration] of [
      ['combat-blade-a', 'combatBladeRegularA', 1.4],
      ['combat-blade-b', 'combatBladeRegularB', 47 / 30],
      ['combat-blade-c', 'combatBladeRegularC', 2],
    ]) {
      const before = handPositions(f);
      await f.adapter.playTokenAction(f.token, command, { approved: true, animationKey: key });
      const clip = f.data.actions[key].getClip();
      expect(clip.duration).toBeCloseTo(duration, 5);
      expect(clip.tracks.every((track) => Array.from(track.values).every(Number.isFinite))).toBe(
        true
      );
      let handTravel = 0;
      const preparation = getManualAction(command).playback.prepareDuration || 0;
      for (let frame = 0; frame < Math.ceil((clip.duration + preparation) * 120) + 35; frame++) {
        stepHumanoid(f);
        handTravel = Math.max(
          handTravel,
          ...handPositions(f).map((hand, index) => hand.distanceTo(before[index]))
        );
        expect(f.token.world).toEqual(world);
        expect(f.token.facingAngle).toBe(facing);
      }
      expect(handTravel).toBeGreaterThan(0.05);
      expect(f.data.current).toBe('idle');
      expect(f.adapter._getManualAnimationState(f.token)).toBeNull();
    }
  });

  test('an approved Cover replays from its authorized origin instead of snapping to or moving past its committed stance', async () => {
    const f = await fixture(type, 24);
    const library = new CharacterLibrary({ ruleset: '2014', catalog: [], storage: localStorage });
    const characterId = library.create('Approved cover scout');
    const scene = sceneState({ characterId, name: 'Approved cover scout' });
    scene.grid = { cols: 12, rows: 8, tileWorldSize: 1 };
    scene.terrain.heights = Array.from({ length: 8 }, () =>
      Array.from({ length: 12 }, (_, x) => (x >= 6 ? 24 : 0))
    );
    const actor = scene.creatures[0];
    Object.assign(actor, {
      type,
      gridX: f.token.gridX,
      gridY: f.token.gridY,
      facingAngle: f.token.facingAngle,
      pose: { kind: 'ground', world: { ...f.token.world } },
    });
    scene.tokenCounters.types = [[type, 1]];
    const accepted = await executePlayerCommand(
      scene,
      library,
      {
        kind: 'emote',
        tokenId: actor.id,
        payload: { actionId: 'action-cover' },
      },
      { ownedIds: [characterId] }
    );
    const receipt = playerCommandReceipt(accepted, scene, library);
    expect(receipt.from?.pose.world).toEqual(actor.pose.world);
    const entry = {
      commandId: '00000000-0000-4000-8000-000000000601',
      tokenId: f.token.id,
      kind: 'emote',
      actionId: 'action-cover',
      animationKey: receipt.animationKey,
      from: receipt.from,
      placement: receipt.placement,
    };
    f.token.mapId = 'map-main';
    await f.adapter.restoreStablePlacement(f.token, receipt.placement);
    await f.adapter.playApprovedVisual(f.token, entry);
    expect(f.token.world).toEqual(receipt.from.pose.world);
    let interpolated = false;
    finishHumanoid(f, () => {
      if (
        f.token.world.x > receipt.from.pose.world.x &&
        f.token.world.x < receipt.placement.pose.world.x
      )
        interpolated = true;
    });
    expect(interpolated).toBe(true);
    for (const axis of ['x', 'y', 'z'])
      expect(f.token.world[axis]).toBeCloseTo(receipt.placement.pose.world[axis], 6);
    expect(f.token.facingAngle).toBeCloseTo(receipt.placement.facingAngle, 6);
    expect(f.data.current).toBe('actionCoverHold');
  });

  test('Dodge visibly travels outward and walks back without changing its logical position', async () => {
    const f = await fixture(type, 0);
    const world = { ...f.token.world };
    const root = f.adapter._rootBones.get(f.token)[0].bone;
    const before = root.matrixWorld.clone();
    await f.adapter.playTokenAction(f.token, 'action-dodge');
    let distance = 0;
    finishHumanoid(f, () => {
      f.mesh.updateMatrixWorld(true);
      distance = Math.max(
        distance,
        Math.hypot(
          root.matrixWorld.elements[12] - before.elements[12],
          root.matrixWorld.elements[14] - before.elements[14]
        )
      );
      expect(f.token.world).toEqual(world);
    });
    expect(distance).toBeGreaterThan(0.5);
    expect(f.data.current).toBe('idle');
    expect(f.token.world).toEqual(world);
    expect(
      Math.hypot(
        root.matrixWorld.elements[12] - before.elements[12],
        root.matrixWorld.elements[14] - before.elements[14]
      )
    ).toBeLessThan(0.02);
  });

  test('server-approved Cover matches the exact native final pose and preserves all rule costs', async () => {
    const f = await fixture(type, 24);
    const library = new CharacterLibrary({ ruleset: '2014', catalog: [], storage: localStorage });
    const characterId = library.create('Native cover scout');
    const scene = sceneState({ characterId, name: 'Native cover scout' });
    scene.grid = { cols: 12, rows: 8, tileWorldSize: 1 };
    scene.terrain.heights = Array.from({ length: 8 }, () =>
      Array.from({ length: 12 }, (_, x) => (x >= 6 ? 24 : 0))
    );
    const actor = scene.creatures[0];
    Object.assign(actor, {
      type,
      gridX: f.token.gridX,
      gridY: f.token.gridY,
      facingAngle: f.token.facingAngle,
      pose: { kind: 'ground', world: { ...f.token.world } },
    });
    scene.tokenCounters.types = [[type, 1]];
    const before = JSON.parse(JSON.stringify(library.get(characterId)));
    const accepted = await executePlayerCommand(
      scene,
      library,
      {
        kind: 'emote',
        tokenId: actor.id,
        payload: { actionId: 'action-cover' },
      },
      { ownedIds: [characterId] }
    );
    await f.adapter.playTokenAction(f.token, 'action-cover');
    finishHumanoid(f);
    const committed = accepted.scene.creatures.find((entry) => entry.id === actor.id);
    for (const axis of ['x', 'y', 'z'])
      expect(committed.pose.world[axis]).toBeCloseTo(f.token.world[axis], 6);
    expect(committed.facingAngle).toBeCloseTo(f.token.facingAngle, 6);
    expect(accepted.scene.combat).toEqual(scene.combat);
    expect(library.get(characterId)).toEqual(before);
  });

  test('Cover smoothly aligns the crouched body with a valid wall and preserves its cell', async () => {
    const f = await fixture(type, 24);
    await f.adapter.playTokenAction(f.token, 'action-cover');
    finishHumanoid(f);
    expect(f.data.current).toBe('actionCoverHold');
    expect([f.token.gridX, f.token.gridY]).toEqual([5, 4]);
    expect(f.token.world.y).toBe(0);
    const bounds = humanoidBounds(f);
    expect(bounds.max.x).toBeCloseTo(5.98, 2);
    expect(Math.abs(bounds.min.y)).toBeLessThan(0.03);
    expect(Math.abs(f.token.facingAngle)).toBeCloseTo(Math.PI);
    const held = { ...f.token.world };
    for (let frame = 0; frame < 60; frame++) stepHumanoid(f);
    expect(f.token.world).toEqual(held);
    f.adapter.releaseManualActionForFacing(f.token);
    for (let frame = 0; frame < 40; frame++) stepHumanoid(f);
    expect(f.data.current).toBe('idle');
    expect(f.token.world).toEqual(held);
  });
});

describe('shared manual-action lifecycle and eligibility contracts', () => {
  const type = DEFAULT_CHARACTER_ID;
  test('removing the supporting cover wall releases the held crouch', async () => {
    const f = await fixture(type, 24);
    await f.adapter.playTokenAction(f.token, 'action-cover');
    finishHumanoid(f);
    f.gm.getTerrainHeight = () => 0;
    for (let frame = 0; frame < 40; frame++) stepHumanoid(f);
    expect(f.data.current).toBe('idle');
    expect(f.adapter._getManualAnimationState(f.token)).toBeNull();
  });

  test('Cover rejects a scene with no adjacent wall', async () => {
    const f = await fixture(type, 0);
    expect(f.adapter.getManualActionAvailability(f.token, 'action-cover').allowed).toBe(false);
    await expect(f.adapter.playTokenAction(f.token, 'action-cover')).rejects.toThrow(
      /adjacent wall/
    );
    expect(f.data.current).toBe('idle');
  });
});
