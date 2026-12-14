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
