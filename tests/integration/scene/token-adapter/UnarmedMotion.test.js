import { Quaternion, Vector3 } from 'three';
import { getManualAction } from '../../../../src/config/HumanoidActionCatalog.js';
import {
  createHumanoidFixture,
  installHumanoidAssetFiles,
  stepHumanoid,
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

test.each([
  ['left', 'LeftHand'],
  ['right', 'RightHand'],
  ['kick', 'RightFoot'],
])('%s impact marker is at the actual forward extension', async (limb, boneName) => {
  const f = await createHumanoidFixture({ type: 'knight', height: 0, animationKeys: ['idle'] });
  fixtures.push(f);
  const definition = getManualAction(`combat-unarmed-${limb}`);
  await f.adapter._ensureTokenAnimation(f.token, definition.animation);
  f.data.mixer.stopAllAction();
  const action = f.data.actions[definition.animation.key];
  action.reset().setEffectiveWeight(1).play();
  action.paused = true;
  const sample = (time) => {
    action.time = time;
    f.data.mixer.update(0);
    f.adapter._neutralizeRootMotion(f.token);
    f.mesh.updateMatrixWorld(true);
    const point = f.mesh.getObjectByName(`mixamorig${boneName}`).getWorldPosition(new Vector3());
    const origin = f.mesh.getWorldPosition(new Vector3());
    return Math.hypot(point.x - origin.x, point.z - origin.z);
  };
  let maximum = 0;
  let peakTime = 0;
  for (let frame = 0; frame <= 180; frame++) {
    const time = (f.data.clips[definition.animation.key] * frame) / 180;
    const reach = sample(time);
    if (reach > maximum) {
      maximum = reach;
      peakTime = time;
    }
  }
  const declared = sample(definition.strike.impactTime);
  expect(declared).toBeGreaterThan(maximum * 0.96);
  expect(Math.abs(definition.strike.impactTime - peakTime)).toBeLessThan(1 / 30 + 0.01);
});

test.each(['knight', 'mutant', 'female-archer'])(
  '%s uses the named free striking hand and a real leg extension for the full-hands fallback',
  async (type) => {
    const f = await createHumanoidFixture({ type, height: 0, animationKeys: ['idle'] });
    fixtures.push(f);
    f.token.publicCombatStance = 'melee';
    await f.adapter.syncCombatStances();
    const bone = (name) => f.mesh.getObjectByName(`mixamorig${name}`);
    const reference = bone('Spine2');
    const names = ['LeftHand', 'RightHand', 'LeftFoot', 'RightFoot'];
    const sample = () => {
      const origin = reference.getWorldPosition(new Vector3());
      const inverse = reference.getWorldQuaternion(new Quaternion()).invert();
      return names.map((name) =>
        bone(name).getWorldPosition(new Vector3()).sub(origin).applyQuaternion(inverse)
      );
    };
    for (const limb of ['left', 'right', 'kick']) {
      f.token.publicWeaponVisual = limb === 'right' ? null : 'sword';
      await f.adapter.refreshTokenWeapon(f.token);
      const definition = getManualAction(`combat-unarmed-${limb}`);
      await f.adapter._ensureTokenAnimation(f.token, definition.animation);
      f.data.mixer.stopAllAction();
      f.adapter._setAnimation(f.token, definition.animation.key, { force: true, immediate: true });
      const action = f.data.actions[definition.animation.key];
      action.paused = true;
      action.time = 0;
      f.data.mixer.update(0);
      f.mesh.updateMatrixWorld(true);
      const start = sample();
      const travel = [0, 0, 0, 0];
      for (let frame = 1; frame <= 60; frame++) {
        action.time = (f.data.clips[definition.animation.key] * frame) / 60;
        f.data.mixer.update(0);
        f.adapter._neutralizeRootMotion(f.token);
        f.mesh.updateMatrixWorld(true);
        sample().forEach((point, index) => {
          travel[index] = Math.max(travel[index], point.distanceTo(start[index]));
        });
      }
      if (limb === 'kick') {
        expect(Math.max(...travel.slice(2))).toBeGreaterThan(0.35);
        expect(Math.max(...travel.slice(2))).toBeGreaterThan(Math.max(...travel.slice(0, 2)));
      } else {
        const striking = limb === 'left' ? 0 : 1;
        expect(travel[striking]).toBeGreaterThan(0.15);
        expect(travel[striking]).toBeGreaterThan(travel[1 - striking] * 1.4);
      }
      if (limb !== 'right') expect(f.mesh.getObjectByName('EquippedWeapon')?.visible).toBe(true);
      f.adapter._setAnimation(f.token, 'combatMeleeIdle', { force: true, immediate: true });
      for (let frame = 0; frame < 60; frame++) stepHumanoid(f);
      f.mesh.updateMatrixWorld(true);
      const weaponHand = sample()[1];
      let occupiedHandTravel = 0;
      await f.adapter.playTokenAction(f.token, definition.id, { approved: true });
      const duration =
        f.data.clips[definition.animation.key] + definition.playback.prepareDuration + 0.6;
      for (let frame = 0; frame < Math.ceil(duration * 120); frame++) {
        stepHumanoid(f);
        f.mesh.updateMatrixWorld(true);
        occupiedHandTravel = Math.max(occupiedHandTravel, sample()[1].distanceTo(weaponHand));
      }
      if (limb !== 'right') expect(occupiedHandTravel).toBeLessThan(0.1);
      expect(f.data.current).toBe('combatMeleeIdle');
    }
  }
);
