import ModelAssetCache from '../../../src/core/ModelAssetCache.js';
import fs from 'node:fs';
import path from 'node:path';
import * as three from 'three';
import { LoadingManager } from 'three';
import {
  CHARACTER_DEFINITIONS,
  hasCharacterAppearanceProvider,
  CHARACTER_CATEGORIES,
} from '../../../src/config/CharacterCatalog.js';

test('character appearances use only confirmed packs; late availability cannot restore revoked art', async () => {
  const cache = new ModelAssetCache(),
    provider = jest.fn();
  cache.setProtectedAssetKeyProvider(provider);
  const choices = () =>
    CHARACTER_DEFINITIONS.filter((x) => hasCharacterAppearanceProvider(x.id, cache));
  for (const [packs, count] of [
    [[], 6],
    [['hearthfold-v1'], 85],
    [['quaternius-character-v1'], 12],
    [['hearthfold-v1', 'quaternius-character-v1'], 91],
  ]) {
    await cache.refreshCharacterModelPacks(async () => ({ version: 1, packs }));
    expect(choices()).toHaveLength(count);
  }
  expect(CHARACTER_CATEGORIES.map((c) => choices().filter((x) => x.category === c).length)).toEqual(
    [18, 14, 33, 10, 16]
  );
  expect(provider).not.toHaveBeenCalled();
  await expect(
    cache.refreshCharacterModelPacks(async () => ({ version: 1, packs: ['unknown'] }))
  ).rejects.toThrow('invalid');
  expect(cache.characterPackError).toContain('Could not check');
  expect(choices()).toHaveLength(6);
  let resolve;
  const pending = cache.refreshCharacterModelPacks(
    () =>
      new Promise((r) => {
        resolve = r;
      })
  );
  cache.setProtectedAssetKeyProvider(null);
  resolve({ version: 1, packs: ['hearthfold-v1'] });
  await pending;
  expect(choices()).toHaveLength(6);
});

test('a rejected in-flight model load is retired so the next request retries', async () => {
  const cache = new ModelAssetCache();
  cache._three = {};
  cache._registry.retry = { path: 'retry.obj', format: 'OBJ' };
  let reject;
  const pending = new Promise((_resolve, fail) => {
    reject = fail;
  });
  const root = { clone: jest.fn(() => ({ id: 'retry-copy' })) };
  cache._loadOBJ = jest.fn().mockReturnValueOnce(pending).mockResolvedValueOnce(root);

  const first = cache.getModel('retry');
  const concurrent = cache.getModel('retry');
  expect(cache._loadOBJ).toHaveBeenCalledTimes(1);
  const failure = new Error('transient load failure');
  reject(failure);
  expect((await Promise.allSettled([first, concurrent])).map(({ status }) => status)).toEqual([
    'rejected',
    'rejected',
  ]);
  expect(cache._loading.has('retry')).toBe(false);

  await expect(cache.getModel('retry')).resolves.toEqual({ id: 'retry-copy' });
  expect(cache._loadOBJ).toHaveBeenCalledTimes(2);
  expect(root.clone).toHaveBeenCalledWith(true);
});

test('all callers get the same missing-model result when a shared load has no model', async () => {
  const cache = new ModelAssetCache();
  cache._three = {};
  cache._registry.missing = { path: 'missing.glb', format: 'GLB' };
  cache._loadGLTF = jest.fn().mockResolvedValue(null);
  await expect(
    Promise.all([cache.getModel('missing'), cache.getModel('missing')])
  ).resolves.toEqual([null, null]);
  expect(cache._loadGLTF).toHaveBeenCalledTimes(1);
});

test('representative source-pack models are registered with existing runtime formats and files', () => {
  const cache = new ModelAssetCache();
  const expected = {
    'source-medieval-wall-door': [
      'GLTF',
      'assets/terrain/representatives/village/Wall_Plaster_Door_Flat.gltf',
    ],
    'source-dungeon-wall': ['FBX', 'assets/terrain/representatives/dungeon/Wall_Modular.fbx'],
    'source-cave-entrance': ['GLB', 'assets/terrain/representatives/cave-cc0/mine-frame.glb'],
    'source-cave-stalagmite': [
      'GLB',
      'assets/terrain/representatives/cave-cc0/stalagmite-cluster.glb',
    ],
    'source-cave-column': ['GLB', 'assets/terrain/representatives/cave-cc0/stone-column.glb'],
    'source-iron-chest': ['FBX', 'assets/terrain/representatives/chest-cc0/dungeon-chest.fbx'],
    'mushroom-glow': [
      'FBX',
      'assets/terrain/representatives/fungal/Purple_Mushrooms_Cluster_3.fbx',
    ],
    'mushroom-giant-cap': ['FBX', 'assets/terrain/representatives/fungal/Fly_Agaric_Big.fbx'],
  };
  for (const [key, [format, file]] of Object.entries(expected)) {
    const descriptor = cache._loadRegistryEntry(key);
    expect(descriptor).toMatchObject({ format, path: file });
    expect(fs.existsSync(path.resolve(file))).toBe(true);
  }
  expect(cache._loadRegistryEntry('source-iron-chest')).toMatchObject({
    opaqueMaterials: true,
    inferTextures: false,
    centerAndGround: { alignXZ: true, alignY: true },
  });
});

test('GLTF/GLB descriptors use the scene root and keep later variants retryable', async () => {
  const cache = new ModelAssetCache();
  cache._three = { LoadingManager };
  cache._registry.sample = { path: 'sample.glb', format: 'GLB' };
  cache._postProcess = jest.fn();
  cache._centerAndGround = jest.fn();
  cache._pruneFBXArtifacts = jest.fn();
  const copy = { id: 'sample-copy' };
  const root = { clone: jest.fn(() => copy) };
  class Loader {
    load(_url, success) {
      success({ scene: root });
    }
  }
  cache._ensureGLTFLoaderCtor = jest.fn().mockResolvedValue(Loader);
  await expect(cache.getModel('sample')).resolves.toEqual(copy);
  expect(cache._postProcess).toHaveBeenCalledWith(
    cache._three,
    root,
    'sample',
    'sample.glb',
    'GLB',
    expect.objectContaining({ format: 'GLB' })
  );
  expect(cache._centerAndGround).toHaveBeenCalledWith(cache._three, root);
  expect(cache._pruneFBXArtifacts).not.toHaveBeenCalled();
});

test.each([false, true])(
  'authored GLB motion survives model caching without sharing instance poses (protected: %s)',
  async (protectedModel) => {
    const cache = new ModelAssetCache();
    cache._three = three;
    cache._postProcess = jest.fn();
    cache._centerAndGround = jest.fn();
    cache._registry.mill = {
      path: 'mill.glb',
      format: 'GLB',
      ...(protectedModel ? { protectedKeyId: 'fixture-key' } : {}),
    };
    const scene = new three.Group();
    const wheel = new three.Object3D();
    wheel.name = 'MillWheel';
    scene.add(wheel);
    const clip = new three.AnimationClip('Loop', 1, [
      new three.QuaternionKeyframeTrack('MillWheel.quaternion', [0, 1], [0, 0, 0, 1, 0, 0, 1, 0]),
    ]);
    const gltf = { scene, animations: [clip] };
    cache.loadProtectedGltf = jest.fn().mockResolvedValue(gltf);
    cache._ensureGLTFLoaderCtor = jest.fn().mockResolvedValue(
      class {
        load(_url, done) {
          done(gltf);
        }
      }
    );
    const first = await cache.getModel('mill');
    const second = await cache.getModel('mill');
    expect(first.animations).toHaveLength(1);
    const mixer = new three.AnimationMixer(first);
    mixer.clipAction(first.animations[0]).play();
    mixer.setTime(0.5);
    expect(first.getObjectByName('MillWheel').quaternion.z).toBeGreaterThan(0.5);
    expect(second.getObjectByName('MillWheel').quaternion.z).toBe(0);
    expect(scene.getObjectByName('MillWheel').quaternion.z).toBe(0);
    mixer.stopAllAction();
    mixer.uncacheRoot(first);
  }
);

test('Hearthfold modular floors retain their authored pivot and two-square footprint', () => {
  const cache = new ModelAssetCache();
  const model = new three.Group();
  const mesh = new three.Mesh(new three.BoxGeometry(4, 0.3, 4), new three.MeshStandardMaterial());
  mesh.position.set(1, 0.15, 0);
  model.add(mesh);
  const descriptor = cache.getModelDescriptor('hearthfold-cave-floor-a');
  cache.prepareLoadedModel(three, model, 'hearthfold-cave-floor-a', descriptor);
  const bounds = new three.Box3().setFromObject(model);
  expect(bounds.max.x - bounds.min.x).toBeCloseTo(2);
  expect(bounds.max.z - bounds.min.z).toBeCloseTo(2);
  expect(bounds.min.x).toBeCloseTo(-0.5);
});

test('Hearthfold cave wall modules are positioned outside the playable boundary', () => {
  const cache = new ModelAssetCache();
  const model = new three.Group();
  const mesh = new three.Mesh(new three.BoxGeometry(4, 4, 2), new three.MeshStandardMaterial());
  mesh.position.y = 2;
  model.add(mesh);
  const descriptor = cache.getModelDescriptor('hearthfold-cave-wall-a');
  cache.prepareLoadedModel(three, model, 'hearthfold-cave-wall-a', descriptor);
  const bounds = new three.Box3().setFromObject(model);
  expect(bounds.max.x - bounds.min.x).toBeCloseTo(2);
  expect(bounds.max.z).toBeLessThan(0);
});
