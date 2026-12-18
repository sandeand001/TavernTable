const { test, expect } = require('@playwright/test');
const { launchHearthfoldHost, stopFixtureHost } = require('../helpers/localHostBrowserFixtures.js');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

test('shared motion matches every original browser take, rig and keyframe', async ({ page }) => {
  const data = await fs.mkdtemp(path.join(os.tmpdir(), 'taverntable-motion-'));
  const host = launchHearthfoldHost(data);
  try {
    await page.goto(await host.ready);
    const { packed, originals } = await page.evaluate(async () => {
      const three = await import('three');
      const { FBXLoader } = await import('three/examples/jsm/loaders/FBXLoader.js');
      const { HUMANOID_ANIMATIONS, HUMANOID_MOTION_FILE } =
        await import('/src/config/HumanoidActionCatalog.js');
      const { cloneHumanoidRig } = await import('/src/scene/token-adapter/HumanoidRig.js');
      const { decodeHumanoidMotionPack } =
        await import('/src/scene/token-adapter/HumanoidMotionPack.js');
      const loader = new FBXLoader();
      const files = new three.FileLoader().setResponseType('arraybuffer');
      const bytes = await files.loadAsync(HUMANOID_MOTION_FILE);
      const sources = await decodeHumanoidMotionPack(bytes, three);
      const eager = new Set(
        Object.values(HUMANOID_ANIMATIONS)
          .filter((entry) => !entry.lazy)
          .map((entry) => entry.path)
      );
      if (sources.size !== eager.size) throw new Error('Incorrect motion source count');
      const rest = (rig) => {
        const result = [];
        rig.traverse((node) =>
          result.push(node.name, !!node.isBone, node.children.length, ...node.matrixWorld.elements)
        );
        return result;
      };
      let originals = 0;
      for (const file of eager) {
        const raw = await files.loadAsync(file);
        originals += raw.byteLength;
        const model = loader.parse(raw, '');
        const { rig, clips } = sources.get(file);
        const compare = (a, b, name) => {
          if (a.length !== b.length || !a.every((value, i) => Object.is(value, b[i])))
            throw new Error(`${file}: changed ${name}`);
        };
        compare(rest(rig), rest(cloneHumanoidRig(model, three)), 'rest hierarchy');
        if (clips.length !== model.animations.length) throw new Error(`${file}: missing take`);
        for (const [index, clip] of clips.entries()) {
          const original = model.animations[index];
          const properties = (c) => [c.name, c.duration, c.blendMode, c.tracks.length];
          compare(properties(clip), properties(original), 'clip');
          for (const [i, track] of clip.tracks.entries()) {
            const reference = original.tracks[i];
            const binding = (t) => [t.name, t.ValueTypeName, t.getInterpolation()];
            compare(binding(track), binding(reference), 'track');
            compare(track.times, reference.times, track.name + ' times');
            compare(track.values, reference.values, track.name + ' values');
          }
        }
      }
      return { packed: bytes.byteLength, originals };
    });
    expect(packed).toBeLessThan(originals / 10);
  } finally {
    await stopFixtureHost(host.childProcess);
    await fs.rm(data, { recursive: true, force: true });
  }
});
