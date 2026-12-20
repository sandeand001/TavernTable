import * as three from 'three';
import { TOKEN_3D_MODELS } from '../../../../../src/config/token-adapter/MannequinConfig.js';
import {
  createHumanoidFixture,
  humanoidBounds,
  installHumanoidAssetFiles,
  stepHumanoid,
} from '../../../../helpers/humanoid-fixture.js';

let restoreFiles;
const fixtures = [];
beforeAll(() => {
  restoreFiles = installHumanoidAssetFiles();
});
afterEach(() => {
  for (const fixture of fixtures.splice(0)) fixture.adapter.disposeMovementRange();
});
afterAll(() => restoreFiles());

test.each(['mannequin', 'knight'])(
  '%s keeps both empty hands relaxed through ordinary gaits, but yields an occupied hand and gestures',
  async (type) => {
    const f = await createHumanoidFixture({
      type,
      animationKeys: ['idle', 'walk', 'run'],
      warmupFrames: 0,
    });
    fixtures.push(f);
    const at = (bone) => bone.getWorldPosition(new three.Vector3());
    const angle = (a, b) => three.MathUtils.radToDeg(a.angleTo(b));
    const side = (name) => {
      const hand = f.mesh.getObjectByName(`mixamorig${name}Hand`);
      const joint = (suffix) => hand.getObjectByName(hand.name + suffix);
      return {
        hand,
        elbow: f.mesh.getObjectByName(`mixamorig${name}ForeArm`),
        joints: ['Index', 'Middle', 'Ring', 'Pinky'].map((d) => [1, 2, 3].map((n) => joint(d + n))),
      };
    };
    const sides = [side('Left'), side('Right')];
    for (const gait of ['idle', 'walk', 'run']) {
      f.adapter._setAnimation(f.token, gait, { immediate: true, force: true });
      const action = f.data.actions[gait];
      action.paused = true;
      const rotations = new Map(sides.map(({ hand }) => [hand, []]));
      for (let frame = 0; frame < 16; frame++) {
        action.time = (action.getClip().duration * frame) / 16;
        f.data.mixer.update(0);
        f.mesh.updateMatrixWorld(true);
        for (const { hand, elbow, joints } of sides) {
          const wrist = at(hand),
            palm = joints
              .reduce((v, [base]) => v.add(at(base)), new three.Vector3())
              .divideScalar(joints.length)
              .sub(wrist);
          expect(angle(wrist.clone().sub(at(elbow)), palm)).toBeLessThan(17);
          rotations.get(hand).push(hand.quaternion.clone());
          const inside = palm
            .clone()
            .cross(at(joints[0][0]).sub(at(joints.at(-1)[0])))
            .multiplyScalar(hand.name.includes('Left') ? 1 : -1)
            .normalize();
          for (const [knuckle, middle, end] of joints) {
            const curl = angle(at(middle).sub(at(knuckle)), at(end).sub(at(middle)));
            expect(curl).toBeGreaterThan(gait === 'run' ? 35 : 17);
            expect(curl).toBeLessThan(gait === 'run' ? 70 : 47);
            expect(at(end).sub(at(middle)).normalize().dot(inside)).toBeGreaterThan(0.2);
          }
          for (const poses of rotations.values())
            expect(
              Math.max(
                ...poses.flatMap((a) => poses.map((b) => three.MathUtils.radToDeg(a.angleTo(b))))
              )
            ).toBeLessThan(32);
        }
      }
    }
    const authored = (action, bone) => {
      const track = action.getClip().tracks.find((t) => t.name === bone.name + '.quaternion');
      return new three.Quaternion().fromArray(track.createInterpolant().evaluate(action.time));
    };
    const right = sides[1],
      left = sides[0],
      item = new three.Group();
    item.userData.__ttTokenEquipment = true;
    right.hand.add(item);
    const run = f.data.actions.run;
    f.data.mixer.update(0);
    for (const bone of [right.hand, ...right.joints.flat()])
      expect(bone.quaternion.angleTo(authored(run, bone).normalize())).toBeLessThan(0.002);
    const free = left.joints[1][1],
      q = free.quaternion.clone();
    expect(q.angleTo(authored(run, free))).toBeGreaterThan(0.1);
    for (let i = 0; i < 20; i++) f.data.mixer.update(0);
    expect(q.angleTo(free.quaternion)).toBeLessThan(0.002);
    right.hand.remove(item);
    await f.adapter._ensureTokenAnimation(f.token, {
      ...TOKEN_3D_MODELS[type].animations.actionWave,
      key: 'actionWave',
    });
    f.adapter._setAnimation(f.token, 'actionWave', { immediate: true, force: true });
    const wave = f.data.actions.actionWave;
    wave.time = wave.getClip().duration * 0.5;
    f.data.mixer.update(0);
    for (const { hand, joints } of sides)
      for (const bone of [hand, ...joints.flat()])
        if (wave.getClip().tracks.some((t) => t.name === bone.name + '.quaternion'))
          expect(bone.quaternion.angleTo(authored(wave, bone).normalize())).toBeLessThan(0.002);
  }
);

test.each(['mannequin', 'quaternius-elf-female'])(
  '%s plays authored swimming and squeezing loops without moving the gameplay anchor',
  async (type) => {
    const fixture = await createHumanoidFixture({
      type,
      height: 0,
      animationKeys: ['idle'],
      warmupFrames: 0,
    });
    fixtures.push(fixture);
    const { adapter, token, data } = fixture;
    const origin = { ...token.world };
    const hand = fixture.skins[0].skeleton.getBoneByName('mixamorigLeftHand');
    for (const key of ['swim', 'swimIdle', 'squeezeWalk', 'squeezeIdle']) {
      await adapter._ensureTokenAnimation(token, {
        ...TOKEN_3D_MODELS[type].animations[key],
        key,
      });
      data.mixer.stopAllAction();
      adapter._setAnimation(token, key, { force: true, immediate: true });
      data.mixer.update(0);
      adapter._neutralizeRootMotion(token);
      fixture.mesh.updateMatrixWorld(true);
      const before = hand.getWorldPosition(new three.Vector3());
      for (let frame = 0; frame < 40; frame++) stepHumanoid(fixture, 1 / 60);
      const after = hand.getWorldPosition(new three.Vector3());
      expect(data.current).toBe(key);
      expect(data.actions[key].time).toBeGreaterThan(0);
      expect(data.actions[key].getEffectiveWeight()).toBeCloseTo(1, 5);
      expect(after.distanceTo(before)).toBeGreaterThan(1e-5);
      expect(token.world).toEqual(origin);
      const bounds = humanoidBounds(fixture);
      expect(
        [bounds.min.x, bounds.min.y, bounds.min.z, bounds.max.x, bounds.max.y, bounds.max.z].every(
          Number.isFinite
        )
      ).toBe(true);
      expect(bounds.getSize(new three.Vector3()).y).toBeGreaterThan(0);
    }
  },
  60000
);
