import { AnimationMixer, LoopOnce, Quaternion, Ray, Vector3 } from 'three';
import { CharacterLibrary } from '../../../../src/entities/characters/CharacterLibrary.js';
import { linkTokenCharacter } from '../../../../src/entities/creatures/TokenMovement.js';
import { TOKEN_3D_MODELS } from '../../../../src/config/token-adapter/MannequinConfig.js';
import { WEAPON_VISUALS } from '../../../../src/config/WeaponVisualCatalog.js';
import snapshot from '../../../../assets/data/srd2014.json';
import { getManualAction } from '../../../../src/config/HumanoidActionCatalog.js';
import {
  createHumanoidFixture,
  installHumanoidAssetFiles,
  stepHumanoid,
  humanoidBounds,
  testedHumanoidTypes,
} from '../../../helpers/humanoid-fixture.js';

let restoreFiles;
const fixtures = [];
beforeAll(() => {
  restoreFiles = installHumanoidAssetFiles();
});
afterEach(() => {
  for (const fixture of fixtures.splice(0)) fixture.adapter.disposeMovementRange();
});
afterAll(() => restoreFiles());

async function fixture(type = 'knight') {
  const f = await createHumanoidFixture({
    type,
    height: 0,
    animationKeys: ['idle', 'combatBladeRegularA', 'hover', 'fly'],
  });
  fixtures.push(f);
  const library = new CharacterLibrary({
    ruleset: '2014',
    catalog: snapshot.entries,
    classes: snapshot.classes,
    storage: localStorage,
  });
  const id = library.create('Guard tester');
  const sword = library.add(id, 'item:longsword', { equip: true });
  f.gm.characterServices = { library, combat: { active: false } };
  linkTokenCharacter(f.token, library, id);
  f.token.publicWeaponVisual = 'sword';
  await f.adapter.refreshTokenWeapon(f.token);
  return { ...f, library, id, sword };
}

function torso(mesh) {
  const at = (part) => mesh.getObjectByName(`mixamorig${part}`).getWorldPosition(new Vector3());
  const chest = at('Spine2');
  const left = at('LeftArm').sub(at('RightArm'));
  const halfWidth = left.length() / 2;
  left.normalize();
  const up = chest.clone().sub(at('Spine')).projectOnPlane(left).normalize();
  const front = left.clone().cross(up);
  const relative = (position) => {
    const offset = position.clone().sub(chest);
    return { x: offset.dot(left), y: offset.dot(up), z: offset.dot(front) };
  };
  return { at, front, halfWidth, relative };
}

function torsoSurfaces(
  skins,
  torsoBone = /^mixamorig(?:Hips|Spine[12]?|Neck|(?:Left|Right)Shoulder)$/
) {
  return skins.map((mesh) => {
    const bones = mesh.skeleton.bones.map((bone) => torsoBone.test(bone.name));
    const indices = mesh.geometry.getAttribute('skinIndex');
    const weights = mesh.geometry.getAttribute('skinWeight');
    const attached = Array.from({ length: indices.count }, (_, index) => {
      let total = 0;
      for (let slot = 0; slot < 4; slot++)
        if (bones[indices.getComponent(index, slot)]) total += weights.getComponent(index, slot);
      return total >= 0.6;
    });
    const elements = mesh.geometry.index;
    const at = (index) => elements?.getX(index) ?? index;
    const triangles = [];
    for (let index = 0; index < (elements?.count ?? indices.count); index += 3) {
      const triangle = [at(index), at(index + 1), at(index + 2)];
      if (triangle.every((vertex) => attached[vertex])) triangles.push(triangle);
    }
    return { mesh, triangles };
  });
}

function crossesTorso(surfaces, from, to) {
  const delta = to.clone().sub(from);
  const length = delta.length();
  const ray = new Ray(from, delta.divideScalar(length));
  const hit = new Vector3();
  return surfaces.some(({ mesh, triangles }) => {
    const positions = new Map();
    const point = (index) => {
      if (!positions.has(index))
        positions.set(
          index,
          mesh.getVertexPosition(index, new Vector3()).applyMatrix4(mesh.matrixWorld)
        );
      return positions.get(index);
    };
    return triangles.some(
      ([a, b, c]) =>
        ray.intersectTriangle(point(a), point(b), point(c), false, hit) &&
        ray.origin.distanceTo(hit) < length
    );
  });
}

test('the sword ready stance keeps both toes planted through its breathing loop', async () => {
  const f = await fixture();
  f.token.publicCombatStance = 'melee';
  await f.adapter.syncCombatStances();
  for (let frame = 0; frame < 30; frame++) stepHumanoid(f, 1 / 60);
  const joints = ['LeftToeBase', 'RightToeBase', 'Hips'].map((name) =>
    f.mesh.getObjectByName(`mixamorig${name}`)
  );
  const pose = () => joints.map((joint) => joint.getWorldPosition(new Vector3()));
  const start = pose();
  const origin = { ...f.token.world };
  const hips = [];
  const frames = Math.ceil(f.data.clips[f.data.current] * 120);
  for (let frame = 0; frame <= frames; frame++) {
    stepHumanoid(f, 1 / 120);
    const [left, right, hip] = pose();
    expect(left.distanceTo(start[0])).toBeLessThan(0.001);
    expect(right.distanceTo(start[1])).toBeLessThan(0.001);
    hips.push(hip.y);
  }
  expect(Math.max(...hips) - Math.min(...hips)).toBeGreaterThan(0.01);
  expect(f.token.world).toEqual(origin);
});

test.each([
  ['knight', 'sword', true],
  ['mutant', 'greataxe', true],
  ['mannequin', 'dagger', false],
])(
  '%s carries its %s without duplicating or moving the sprite',
  async (type, style, animated) => {
    const f = await fixture(type);
    const { adapter, token, mesh } = f;
    adapter.releaseTokenWeapon(token);
    token.publicWeaponVisual = style;
    token.publicWeaponDrawn = false;
    await adapter.refreshTokenWeapon(token);
    const carry = adapter._weaponVisuals.get(token);
    const prop = carry.weapon;
    expect(prop.parent.name).toBe(style === 'dagger' ? 'mixamorigHips' : 'mixamorigSpine2');
    const surfaces = torsoSurfaces(f.skins);
    prop.traverse((part) => {
      if (!part.isMesh) return;
      part.geometry.computeBoundingBox();
      const { min, max } = part.geometry.boundingBox;
      if (max.y === min.y) return;
      const x = (min.x + max.x) / 2;
      const z = (min.z + max.z) / 2;
      expect(
        crossesTorso(
          surfaces,
          part.localToWorld(new Vector3(x, min.y, z)),
          part.localToWorld(new Vector3(x, max.y, z))
        )
      ).toBe(false);
    });
    const origin = mesh.position.clone();
    for (const drawn of [true, false]) {
      token.publicWeaponDrawn = drawn;
      adapter.syncTokenWeaponCarry(token);
      const transition = carry.transition;
      let transferSeen = false;
      let last = prop.getWorldPosition(new Vector3());
      for (let frame = 0; frame < 360 && carry.transition; frame++) {
        if (!transition.action) await new Promise((resolve) => setTimeout(resolve, 0));
        const before = carry.drawn;
        stepHumanoid(f, 1 / 120);
        const current = prop.getWorldPosition(new Vector3());
        if (before !== carry.drawn && carry.transition) {
          expect(current.distanceTo(last)).toBeLessThan(0.06);
          transferSeen = true;
        }
        last = current;
        await Promise.resolve();
      }
      expect(!!transition?.action).toBe(animated);
      expect(transferSeen).toBe(animated);
      expect(carry.transition).toBeNull();
      expect(prop.parent.name).toBe(
        drawn ? 'mixamorigRightHand' : style === 'dagger' ? 'mixamorigHips' : 'mixamorigSpine2'
      );
      expect(mesh.getObjectsByProperty('name', 'EquippedWeapon')).toEqual([prop]);
      expect(mesh.position.distanceTo(origin)).toBeLessThan(1e-6);
    }
  },
  25_000
);

test.each(testedHumanoidTypes)(
  '%s seats the stowed dagger against the right rear of the belt',
  async (type) => {
    const { adapter, token, mesh, skins } = await fixture(type);
    token.publicWeaponVisual = 'dagger';
    token.publicWeaponDrawn = false;
    await adapter.refreshTokenWeapon(token);
    const weapon = mesh.getObjectByName('EquippedWeapon');
    mesh.updateMatrixWorld(true);
    const at = (name) => mesh.getObjectByName(`mixamorig${name}`).getWorldPosition(new Vector3());
    const hips = at('Hips');
    const right = at('RightUpLeg').sub(at('LeftUpLeg'));
    const hipWidth = right.length();
    right.normalize();
    const up = at('Spine').sub(hips).projectOnPlane(right);
    const waistHeight = up.length();
    up.normalize();
    const back = right.clone().cross(up);
    const { handleEnd, grip } = WEAPON_VISUALS.dagger;
    const guard = weapon.localToWorld(new Vector3(0, handleEnd - grip, 0));
    const offset = guard.clone().sub(hips);
    const height = offset.dot(up) / waistHeight;
    expect(height).toBeGreaterThan(0.15);
    expect(height).toBeLessThan(1.05);
    const radial = offset.projectOnPlane(up).normalize();
    expect(radial.dot(right)).toBeGreaterThan(0.55);
    expect(radial.dot(back)).toBeGreaterThan(0.35);
    expect(
      crossesTorso(
        torsoSurfaces(skins, /^mixamorig(?:Hips|Spine[12]?|(?:Left|Right)UpLeg)$/),
        guard.clone().addScaledVector(radial, hipWidth * 0.1),
        guard.clone().addScaledVector(radial, -hipWidth * 0.32)
      )
    ).toBe(true);
    const tipDirection = new Vector3(0, 1, 0).transformDirection(weapon.matrixWorld);
    expect(tipDirection.dot(up)).toBeLessThan(-0.88);
    expect(tipDirection.dot(back)).toBeGreaterThan(0.12);
    const bladeNormal = new Vector3(0, 0, 1).transformDirection(weapon.children[0].matrixWorld);
    expect(Math.abs(bladeNormal.dot(radial))).toBeGreaterThan(0.82);
  }
);

test('a queued blade presentation holds the hand mount until the sequence releases it', async () => {
  const { adapter, token, mesh } = await fixture('knight');
  token.publicWeaponVisual = 'sword';
  token.publicWeaponDrawn = true;
  await adapter.refreshTokenWeapon(token);
  const release = adapter.holdWeaponDrawn([token.id]);
  token.publicWeaponDrawn = false;
  adapter.syncTokenWeaponCarry(token);
  expect(mesh.getObjectByName('EquippedWeapon').parent.name).toBe('mixamorigRightHand');
  expect(adapter.weaponCarryPending(token)).toBe(false);
  release();
  expect(adapter.weaponCarryPending(token)).toBe(true);
});

test.each(['mannequin', 'mutant'])(
  '%s guards with the face of the shield forward and the hand behind its grip',
  async (type) => {
    const f = await fixture(type);
    f.token.publicCombatStance = 'shield';
    await f.adapter.syncCombatStances();
    const shield = f.mesh.getObjectByName('EquippedShield');
    const surfaces = torsoSurfaces(f.skins);
    for (let frame = 0; frame < 60; frame++) {
      stepHumanoid(f, 1 / 30);
      if (frame < 10) continue;
      const { at, front } = torso(f.mesh);
      const normal = new Vector3(0, 0, 1).applyQuaternion(
        shield.getWorldQuaternion(new Quaternion())
      );
      const wrist = at('LeftHand');
      expect(crossesTorso(surfaces, at('LeftForeArm'), wrist)).toBe(false);
      expect(normal.dot(front)).toBeGreaterThan(0.8);
      expect(shield.getWorldPosition(new Vector3()).sub(wrist).dot(normal)).toBeGreaterThan(0.045);
      expect(
        shield.getObjectByName('ShieldHandle').getWorldPosition(new Vector3()).distanceTo(wrist)
      ).toBeLessThan(0.075);
    }
    f.token.publicCombatStance = 'melee';
    await f.adapter.syncCombatStances();
    expect(f.mesh.getObjectByName('EquippedShield')).toBeUndefined();
  }
);

test.each([
  ['knight', 'greatsword', 'a'],
  ['mutant', 'greataxe', 'a'],
  ['mutant', 'greataxe', 'b'],
  ['mutant', 'greataxe', 'c'],
  ['female-archer', 'greatsword', 'c'],
  ['knight', 'axe', 'a'],
  ['knight', 'axe', 'b'],
])(
  'the %s %s cut %s moves continuously through the swing and return to guard',
  async (type, style, variant) => {
    const f = await fixture(type);
    f.token.publicWeaponVisual = style;
    f.token.publicCombatStance = style === 'axe' ? 'melee' : 'heavy';
    await f.adapter.refreshTokenWeapon(f.token);
    await f.adapter.syncCombatStances();
    for (let frame = 0; frame < 20; frame++) stepHumanoid(f, 1 / 60);
    const weapon = f.mesh.getObjectByName('EquippedWeapon');
    const pose = () => {
      const { at } = torso(f.mesh);
      return {
        blade: weapon.getWorldQuaternion(new Quaternion()),
        limbs: ['Left', 'Right'].flatMap((side) => {
          const elbow = at(`${side}ForeArm`);
          return [elbow.clone().sub(at(`${side}Arm`)), at(`${side}Hand`).sub(elbow)];
        }),
      };
    };
    let previous = pose();
    let bladeTurn = 0;
    let limbTurn = 0;
    let limbFrame = -1;
    await f.adapter.playTokenAction(f.token, `combat-blade-heavy-${variant}`);
    for (let frame = 0; frame < 380; frame++) {
      stepHumanoid(f, 1 / 120);
      const next = pose();
      bladeTurn = Math.max(bladeTurn, next.blade.angleTo(previous.blade));
      const turn = Math.max(
        ...next.limbs.map((limb, index) => limb.angleTo(previous.limbs[index]))
      );
      if (turn > limbTurn) {
        limbTurn = turn;
        limbFrame = frame;
      }
      previous = next;
    }
    const problems = [];
    const degrees = (radians) => Math.round((radians * 180) / Math.PI);
    if (degrees(bladeTurn) > 37) problems.push(['blade turn per frame', degrees(bladeTurn)]);
    if (degrees(limbTurn) > 31)
      problems.push(['limb turn per frame', degrees(limbTurn), limbFrame]);
    expect(problems).toEqual([]);
    expect(f.data.current).toBe(style === 'axe' ? 'combatMeleeIdle' : 'combatHeavyIdle');
  },
  30000
);

test.each([
  ['combat-blade-heavy-a', 0.065],
  ['combat-blade-heavy-b', 0.05],
  ['combat-blade-heavy-c', 0.045],
])('%s keeps the authored direction of the greatsword follow-through', async (id, interval) => {
  const f = await fixture('female-archer');
  f.token.publicWeaponVisual = 'greatsword';
  f.token.publicCombatStance = 'heavy';
  await f.adapter.refreshTokenWeapon(f.token);
  await f.adapter.syncCombatStances();
  for (let frame = 0; frame < 20; frame++) stepHumanoid(f, 1 / 60);
  const command = getManualAction(id);
  const authored = await f.adapter._resolveAnimationClip(
    command.animation,
    null,
    f.data.clipOptions
  );
  const reference = await f.adapter._cloneTemplate(f.data.templateRoot);
  const held = f.mesh.getObjectByName('EquippedWeapon');
  const sourceWeapon = held.clone(true);
  reference.getObjectByName('mixamorigRightHand').add(sourceWeapon);
  const mixer = new AnimationMixer(reference);
  mixer.clipAction(authored).setLoop(LoopOnce, 1).play();
  const shaft = (mesh, weapon) => {
    mesh.updateMatrixWorld(true);
    const { at, relative } = torso(mesh);
    const direction = new Vector3(0, 1, 0).transformDirection(weapon.matrixWorld);
    const { x, y, z } = relative(at('Spine2').add(direction));
    return new Vector3(x, y, z).normalize();
  };
  await f.adapter.playTokenAction(f.token, id);
  const playing = f.data.actions[command.animation.key];
  const { impactTime, entryDuration } = command.strike;
  const frames = [impactTime, impactTime + interval].map((time) => {
    for (let frame = 0; playing.time < time - 1e-7 && frame < 260; frame++)
      stepHumanoid(f, 1 / 240);
    expect(playing.time).toBeGreaterThanOrEqual(time - 1e-7);
    mixer.setTime(playing.time - entryDuration);
    return { source: shaft(reference, sourceWeapon), fitted: shaft(f.mesh, held) };
  });
  const [atContact, after] = frames;
  const register = new Quaternion().setFromUnitVectors(atContact.source, atContact.fitted);
  const intended = after.source.applyQuaternion(register).projectOnPlane(atContact.fitted);
  const actual = after.fitted.projectOnPlane(atContact.fitted);
  expect(actual.length()).toBeGreaterThan(intended.length() * 0.35);
  expect(actual.normalize().dot(intended.normalize())).toBeGreaterThan(0.65);
});

test.each([
  ['female-archer', 'greatsword', 'c'],
  ['mutant', 'greataxe', 'b'],
  ['knight', 'axe', 'a'],
])('%s %s cut %s leads with the edge at impact', async (type, style, cut) => {
  const f = await fixture(type);
  f.token.publicWeaponVisual = style;
  f.token.publicCombatStance = style === 'axe' ? 'melee' : 'heavy';
  await f.adapter.refreshTokenWeapon(f.token);
  await f.adapter.syncCombatStances();
  for (let frame = 0; frame < 20; frame++) stepHumanoid(f, 1 / 60);
  const definition = getManualAction(`combat-blade-heavy-${cut}`);
  await f.adapter.playTokenAction(f.token, definition.id);
  const weapon = f.mesh.getObjectByName('EquippedWeapon');
  const action = f.data.actions[definition.animation.key];
  const poses = [];
  for (let frame = 0; frame < 250 && action.time <= definition.strike.impactTime + 0.06; frame++) {
    stepHumanoid(f, 1 / 240);
    poses.push({
      time: action.time,
      tip: weapon.localToWorld(new Vector3(0, weapon.userData.bladeSpan, 0)),
      shaft: new Vector3(0, 1, 0).transformDirection(weapon.matrixWorld),
      edge: new Vector3(-1, 0, 0).transformDirection(weapon.children[0].matrixWorld),
    });
  }
  const cuts = [-1 / 60, 0, 1 / 30].map((elapsed) => {
    const index = poses.findIndex(
      ({ time }) => time >= definition.strike.impactTime + elapsed - 1e-7
    );
    const { shaft, edge } = poses[index];
    const travel = poses[index + 4].tip.clone().sub(poses[index - 4].tip);
    const alignment = travel.projectOnPlane(shaft).normalize().dot(edge);
    return style === 'greatsword' ? Math.abs(alignment) : alignment;
  });
  expect(Math.min(...cuts)).toBeGreaterThan(0.58);
});

test.each([
  ['female-archer', 'greatsword', 'combat-blade-heavy-c'],
  ['mutant', 'greataxe', 'combat-blade-heavy-a'],
  ['mutant', 'greataxe', 'combat-blade-heavy-b'],
])(
  '%s stays grounded during the %s %s wind-up, cut and recovery',
  async (type, style, command) => {
    const f = await fixture(type);
    f.token.publicWeaponVisual = style;
    f.token.publicCombatStance = 'heavy';
    await f.adapter.refreshTokenWeapon(f.token);
    await f.adapter.syncCombatStances();
    for (let frame = 0; frame < 24; frame++) stepHumanoid(f, 1 / 60);
    const { at } = torso(f.mesh);
    const floor = Math.min(at('LeftToeBase').y, at('RightToeBase').y);
    const readyHip = at('Hips').y;
    const readyHeight = at('Head').y - floor;
    const readyFeet = ['LeftToeBase', 'RightToeBase'].map(at);
    const shoulders = () => at('LeftArm').sub(at('RightArm')).setY(0).normalize();
    const readyHeading = shoulders();
    const measure = () => {
      const hips = at('Hips');
      const feet = ['LeftToeBase', 'RightToeBase'].map(at);
      return [
        readyHip - hips.y,
        Math.abs(Math.min(...feet.map(({ y }) => y)) - floor),
        shoulders().angleTo(readyHeading),
        Math.max(...readyFeet.map((toe, index) => feet[index].sub(toe).setY(0).length())),
      ];
    };
    const definition = getManualAction(command);
    await f.adapter.playTokenAction(f.token, command);
    const samples = [];
    for (let frame = 0; frame < 180; frame++) {
      stepHumanoid(f, 1 / 60);
      if (f.data.current !== definition.animation.key) break;
      samples.push(measure());
    }
    const [drop, floorDrift, turn, step] = [0, 1, 2, 3].map((index) =>
      Math.max(...samples.map((sample) => sample[index]))
    );
    expect(floorDrift).toBeLessThan(0.024);
    expect(drop).toBeGreaterThan(readyHeight * 0.035);
    expect(turn).toBeGreaterThan(Math.PI / 9);
    expect(step).toBeGreaterThan(0.12);
    expect(f.data.current).toBe('combatHeavyIdle');
  },
  30000
);

test.each([
  ['female-archer', 'greatsword', 'c'],
  ['mutant', 'greataxe', 'a'],
  ['knight', 'axe', 'b'],
])(
  '%s %s cut %s follows the authored body through the end of recovery',
  async (type, style, cut) => {
    const f = await fixture(type);
    f.token.publicWeaponVisual = style;
    f.token.publicCombatStance = style === 'axe' ? 'melee' : 'heavy';
    await f.adapter.refreshTokenWeapon(f.token);
    await f.adapter.syncCombatStances();
    for (let frame = 0; frame < 20; frame++) stepHumanoid(f, 1 / 60);
    const definition = getManualAction(`combat-blade-heavy-${cut}`);
    const source = await f.adapter._resolveAnimationClip(
      definition.animation,
      null,
      f.data.clipOptions
    );
    const body = [
      'Hips',
      'Spine',
      'Spine2',
      ...['Left', 'Right'].flatMap((side) =>
        ['UpLeg', 'Leg', 'Arm', 'ForeArm', 'Hand'].map((part) => side + part)
      ),
    ].map((part) => {
      const name = `mixamorig${part}`;
      const track = source.tracks.find(({ name: binding }) => binding === `${name}.quaternion`);
      return { bone: f.mesh.getObjectByName(name), rotation: track.createInterpolant() };
    });
    await f.adapter.playTokenAction(f.token, definition.id);
    const playing = f.data.actions[definition.animation.key];
    const { impactTime, entryDuration } = definition.strike;
    const end = entryDuration + source.duration;
    expect(playing.getClip().duration).toBeCloseTo(end, 5);
    const expected = new Quaternion();
    for (const time of [impactTime - 0.05, impactTime, impactTime + 0.09, end - 0.07]) {
      for (let frame = 0; playing.time < time - 1e-7 && frame < 600; frame++)
        stepHumanoid(f, 1 / 240);
      expect(playing.time).toBeGreaterThanOrEqual(time - 1e-7);
      for (const { bone, rotation } of body)
        expect(
          bone.quaternion.angleTo(
            expected.fromArray(rotation.evaluate(playing.time - entryDuration))
          )
        ).toBeLessThan(0.16);
    }
  }
);

test('a resting bow is lowered and turns with the visible targeting preview', async () => {
  const f = await fixture('female-archer');
  f.token.publicWeaponVisual = 'bow';
  f.token.publicCombatStance = 'ranged';
  await f.adapter.refreshTokenWeapon(f.token);
  await f.adapter.syncCombatStances();
  for (let frame = 0; frame < 30; frame++) stepHumanoid(f, 1 / 60);
  const bow = f.mesh.getObjectByName('EquippedWeapon');
  const { at } = torso(f.mesh);
  expect(at('LeftArm').y - bow.getWorldPosition(new Vector3()).y).toBeGreaterThan(0.09);
  const front = () => new Vector3(0, 0, 1).transformDirection(bow.matrixWorld).setY(0).normalize();
  const original = f.token.facingAngle;
  f.adapter.previewCombatFacing(f.token, null, { ...f.token.world, z: f.token.world.z + 2 });
  f.mesh.updateMatrixWorld(true);
  expect(front().z).toBeGreaterThan(0.95);
  f.adapter.previewCombatFacing(f.token, null, { ...f.token.world, x: f.token.world.x - 2 });
  f.mesh.updateMatrixWorld(true);
  expect(front().x).toBeLessThan(-0.95);
  await f.adapter.playTokenAction(f.token, 'combat-ranged-bow');
  f.adapter.previewCombatFacing(f.token);
  f.mesh.updateMatrixWorld(true);
  expect(front().x).toBeLessThan(-0.95);
  for (let frame = 0; frame < 300 && f.data.current === 'combatBowShot'; frame++)
    stepHumanoid(f, 1 / 60);
  expect(f.data.current).toBe('combatRangedIdle');
  expect(front().x).toBeGreaterThan(0.95);
  expect(f.token.facingAngle).toBe(original);
});

test('all map actors guard during combat, recover to guard after attacks and relax only when combat ends', async () => {
  const f = await fixture();
  const other = {
    id: 'other-guard',
    type: 'mannequin',
    world: { x: 8.5, y: 0, z: 4.5 },
    gridX: 8,
    gridY: 4,
    facingAngle: Math.PI,
  };
  const otherId = f.library.create('Unarmed guard');
  linkTokenCharacter(other, f.library, otherId);
  f.gm.placedTokens.push(other);
  await f.adapter._create3DToken(other, f.gm.threeSceneManager.scene, {
    ...TOKEN_3D_MODELS.mannequin,
    animations: { idle: TOKEN_3D_MODELS.mannequin.animations.idle },
  });
  const otherData = f.adapter._tokenAnimationData.get(other);
  const before = f.gm.placedTokens.map((token) => ({ ...token.world }));
  await f.adapter.syncCombatStances();
  expect(f.data.current).toBe('idle');
  expect(otherData.current).toBe('idle');

  f.gm.characterServices.combat.active = true;
  await f.adapter.syncCombatStances();
  expect(f.data.current).toBe('combatMeleeIdle');
  expect(otherData.current).toBe('combatUnarmedIdle');
  await f.adapter.playTokenAction(f.token, 'combat-blade-a');
  await f.adapter.syncCombatStances();
  expect(f.data.current).toBe('combatBladeRegularA');
  for (let frame = 0; frame < 100; frame++) stepHumanoid(f, 1 / 30);
  expect(f.data.current).toBe('combatMeleeIdle');
  expect(otherData.current).toBe('combatUnarmedIdle');
  expect(f.gm.placedTokens.map((token) => token.world)).toEqual(before);
  expect(f.adapter.isMovementInProgress(f.token)).toBe(false);
  expect(f.adapter._getManualAnimationState(f.token)).toBeNull();

  f.gm.characterServices.combat.active = false;
  await f.adapter.syncCombatStances();
  expect(f.data.current).toBe('idle');
  expect(otherData.current).toBe('idle');
});

test('a caster waits with lowered hands and casts only during the spell action', async () => {
  const f = await fixture();
  f.gm.characterServices.combat.active = true;
  await f.adapter.syncCombatStances();
  expect(f.data.current).toBe('combatMeleeIdle');
  f.library.equip(f.id, f.sword, false);
  f.token.publicWeaponVisual = null;
  f.library.edit(f.id, { classId: 'wizard' });
  await f.adapter.refreshTokenWeapon(f.token);
  await f.adapter.syncCombatStances();
  expect(f.data.current).toBe('combatMagicIdle');
  const chest = f.mesh.getObjectByName('mixamorigSpine2');
  let highestWrist = -Infinity;
  for (let frame = 0; frame < 90; frame++) {
    stepHumanoid(f, 1 / 30);
    const height = chest.getWorldPosition(f.mesh.position.clone()).y;
    for (const hand of f.bones)
      highestWrist = Math.max(
        highestWrist,
        hand.getWorldPosition(f.mesh.position.clone()).y - height
      );
  }
  expect(highestWrist).toBeLessThan(-0.06);
  await f.adapter.playTokenAction(f.token, 'action-cast-quick');
  await f.adapter.syncCombatStances();
  expect(f.data.current).toBe('actionCastQuick');
  for (let frame = 0; frame < 90; frame++) stepHumanoid(f, 1 / 30);
  expect(f.data.current).toBe('combatMagicIdle');
  expect(f.mesh.getObjectByName('EquippedWeapon')).toBeUndefined();
});

test('public stance intent applies to unowned actors without private sheets and respects flight/conditions', async () => {
  const f = await fixture();
  f.token.publicCombatStance = 'ranged';
  f.gm.characterServices = { combat: null };
  await f.adapter.syncCombatStances();
  expect(f.data.current).toBe('combatRangedIdle');
  f.token.flightActive = true;
  await f.adapter._ensureFlightAnimations(f.token);
  f.adapter._setAnimation(f.token, 'hover');
  await f.adapter.syncCombatStances();
  expect(f.data.current).toBe('hover');
  f.token.flightActive = false;
  f.token.publicCombatStance = null;
  f.adapter._setAnimation(f.token, 'idle');
  await f.adapter.syncCombatStances();
  expect(f.data.current).toBe('idle');
});

test.each([
  ['melee', 'combatMeleeIdle'],
  ['heavy', 'combatHeavyIdle'],
  ['unarmed', 'combatUnarmedIdle'],
  ['magic', 'combatMagicIdle'],
  ['ranged', 'combatRangedIdle'],
  ['shield', 'combatShieldIdle'],
])(
  '%s uses a grounded persistent authored guard without moving the token',
  async (profile, key) => {
    const f = await fixture();
    const world = { ...f.token.world };
    f.token.publicCombatStance = profile;
    if (['unarmed', 'magic', 'ranged'].includes(profile)) {
      f.token.publicWeaponVisual = null;
      await f.adapter.refreshTokenWeapon(f.token);
    }
    await f.adapter.syncCombatStances();
    for (let frame = 0; frame < 100; frame++) stepHumanoid(f, 1 / 30);
    expect(f.data.current).toBe(key);
    expect(f.token.world).toEqual(world);
    expect(Math.abs(humanoidBounds(f).min.y - world.y)).toBeLessThan(0.03);
    expect(f.adapter.isMovementInProgress(f.token)).toBe(false);
  }
);

test.each(['combat-end', 'removal'])('a late guard load cannot override %s', async (change) => {
  const f = await fixture();
  const ensure = f.adapter._ensureTokenAnimation.bind(f.adapter);
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const delayed = jest
    .spyOn(f.adapter, '_ensureTokenAnimation')
    .mockImplementation(async (token, descriptor) => {
      if (descriptor.key === 'combatMeleeIdle') await gate;
      return ensure(token, descriptor);
    });
  f.gm.characterServices.combat.active = true;
  const pending = f.adapter.syncCombatStances();
  if (change === 'combat-end') {
    f.gm.characterServices.combat.active = false;
    void f.adapter.syncCombatStances();
  } else f.adapter.releaseTokenVisual(f.token);
  release();
  await pending;
  delayed.mockRestore();
  if (change === 'combat-end') expect(f.data.current).toBe('idle');
  else expect(f.adapter._tokenAnimationData.has(f.token)).toBe(false);
});
