import fs from 'fs';
import path from 'path';
import { TextDecoder, TextEncoder } from 'util';
import { webcrypto } from 'crypto';
import * as three from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { Token3DAdapter } from '../../src/scene/Token3DAdapter.js';
import { TOKEN_3D_MODELS } from '../../src/config/token-adapter/MannequinConfig.js';
import { HUMANOID_CHARACTER_DEFINITIONS } from '../../src/config/CharacterCatalog.js';
import { decryptProtectedAsset } from '../../src/core/ProtectedAsset.js';
import { loadProtectedAssetKeys } from '../../tools/cloud/protected-assets.js';

const projectRoot = path.resolve(__dirname, '..', '..');
const models = new Map();
const clips = new Map();
const sources = new Map();

export const testedHumanoidTypes = HUMANOID_CHARACTER_DEFINITIONS.filter(
  ({ model }) => !model.protectedKeyId || process.env.TAVERNTABLE_PROTECTED_ASSET_KEYS_FILE
).map(({ id }) => id);

export function installHumanoidAssetFiles() {
  const subtle = Object.getOwnPropertyDescriptor(globalThis.crypto, 'subtle');
  Object.defineProperty(globalThis.crypto, 'subtle', {
    value: webcrypto.subtle,
    configurable: true,
  });
  const decoder = globalThis.TextDecoder;
  const encoder = globalThis.TextEncoder;
  const createObjectURL = window.URL.createObjectURL;
  const revokeObjectURL = window.URL.revokeObjectURL;
  globalThis.TextDecoder = TextDecoder;
  globalThis.TextEncoder = TextEncoder;
  let imageId = 0;
  window.URL.createObjectURL = () => `blob:humanoid-fixture-${imageId++}`;
  window.URL.revokeObjectURL = () => {};
  const textures = jest
    .spyOn(three.TextureLoader.prototype, 'load')
    .mockImplementation((_url, onLoad) => {
      const texture = new three.Texture();
      queueMicrotask(() => onLoad?.(texture));
      return texture;
    });
  const files = jest
    .spyOn(three.FileLoader.prototype, 'load')
    .mockImplementation(function (url, onLoad, onProgress, onError) {
      let bytes;
      try {
        bytes = fs.readFileSync(
          path.resolve(projectRoot, ...decodeURIComponent(url).split(/[\\/]/))
        );
      } catch (error) {
        queueMicrotask(() => onError(error));
        return;
      }
      const data =
        this.responseType === 'arraybuffer'
          ? Uint8Array.from(bytes).buffer
          : bytes.toString('utf8');
      queueMicrotask(() => onLoad(data));
    });
  return () => {
    files.mockRestore();
    textures.mockRestore();
    if (subtle) Object.defineProperty(globalThis.crypto, 'subtle', subtle);
    else delete globalThis.crypto.subtle;
    if (decoder === undefined) delete globalThis.TextDecoder;
    else globalThis.TextDecoder = decoder;
    if (encoder === undefined) delete globalThis.TextEncoder;
    else globalThis.TextEncoder = encoder;
    if (createObjectURL === undefined) delete window.URL.createObjectURL;
    else window.URL.createObjectURL = createObjectURL;
    if (revokeObjectURL === undefined) delete window.URL.revokeObjectURL;
    else window.URL.revokeObjectURL = revokeObjectURL;
    models.clear();
    clips.clear();
    sources.clear();
  };
}

export async function createHumanoidFixture({
  type = 'mannequin',
  height = 24,
  high = false,
  elevationUnit = 0.3,
  animationKeys = null,
  warmupFrames = 40,
} = {}) {
  const scene = new three.Scene();
  const token = {
    id: `humanoid-${type}`,
    type,
    gridX: high ? 6 : 5,
    gridY: 4,
    facingAngle: 0,
    world: { x: high ? 6.5 : 5.5, y: high ? height * elevationUnit : 0, z: 4.5 },
    movementSettings: { speed: 200, mode: 'walk', type: 'default' },
  };
  const gm = {
    cols: 12,
    rows: 8,
    placedTokens: [token],
    is3DModeActive: () => true,
    getTerrainHeight: (x) => (x >= 6 ? height : 0),
    threeSceneManager: { scene, three },
    spatial: {
      tileWorldSize: 1,
      elevationUnit,
      gridToWorld: (x, y, level) => ({ x, y: level * elevationUnit, z: y }),
      worldToGrid: (x, z) => ({ gridX: Math.floor(x), gridY: Math.floor(z) }),
    },
  };
  const adapter = new Token3DAdapter(gm);
  adapter._modelCache = models;
  adapter._animationClipCache = clips;
  adapter._animationSourceCache = sources;
  gm.token3DAdapter = adapter;
  const config = TOKEN_3D_MODELS[type];
  if (config.protectedKeyId) {
    const keyring = process.env.TAVERNTABLE_PROTECTED_ASSET_KEYS_FILE;
    if (!keyring) throw new Error('Protected humanoid tests require a private asset keyring');
    const keys = await loadProtectedAssetKeys(projectRoot, keyring);
    gm.modelAssetCache = {
      hasProtectedAssetKeyProvider: () => true,
      protectedAccessVersion: 1,
      async loadProtectedGltf(id, descriptor) {
        const key = keys.get(descriptor.protectedKeyId);
        if (!key) throw new Error(`The protected humanoid test key is unavailable: ${id}`);
        const encrypted = Uint8Array.from(
          fs.readFileSync(path.resolve(projectRoot, descriptor.path))
        );
        const plaintext = await decryptProtectedAsset({
          encrypted,
          key,
          keyId: descriptor.protectedKeyId,
          assetId: id,
          crypto: webcrypto,
        });
        const bytes = Uint8Array.from(new Uint8Array(plaintext));
        return new GLTFLoader().parseAsync(bytes.buffer, '');
      },
    };
  }
  const animations = animationKeys
    ? Object.fromEntries(animationKeys.map((key) => [key, config.animations[key]]))
    : config.animations;
  const mesh = await adapter._create3DToken(token, scene, { ...config, animations });
  expect(mesh).toBeTruthy();
  const skins = [];
  mesh.traverse((node) => {
    if (node.isSkinnedMesh) skins.push(node);
  });
  const bones = skins[0].skeleton.bones.filter((node) => /(LeftHand|RightHand)$/.test(node.name));
  expect(bones).toHaveLength(2);
  const fixture = { adapter, token, gm, mesh, skins, bones };
  fixture.data = adapter._tokenAnimationData.get(token);
  for (let frame = 0; frame < warmupFrames; frame++) stepHumanoid(fixture);
  return fixture;
}

export function stepHumanoid({ adapter, token, mesh }, delta = 1 / 120) {
  for (const mixer of adapter._animationMixers.values()) mixer.update(delta);
  adapter._updateForwardMovements(delta);
  adapter._updatePlannedMovements();
  adapter._neutralizeRootMotion(token);
  mesh.updateMatrixWorld(true);
}

export function finishHumanoid(fixture, observe = () => {}) {
  for (
    let frame = 0;
    frame < 12000 && fixture.adapter.isMovementInProgress(fixture.token);
    frame++
  ) {
    stepHumanoid(fixture);
    observe();
  }
  expect(fixture.adapter.isMovementInProgress(fixture.token)).toBe(false);
  for (let frame = 0; frame < 40; frame++) stepHumanoid(fixture);
}

export function handPositions(fixture) {
  return fixture.bones.map((bone) => bone.getWorldPosition(new three.Vector3()));
}

export function humanoidBounds(fixture) {
  const bounds = new three.Box3();
  for (const skin of fixture.skins) {
    bounds.union(new three.Box3().setFromObject(skin, true));
  }
  return bounds;
}

export function humanoidBodyHeading({ mesh, skins }) {
  mesh.updateMatrixWorld(true);
  const skeleton = skins[0].skeleton;
  const at = (name) =>
    skeleton.getBoneByName(`mixamorig${name}`).getWorldPosition(new three.Vector3());
  const feet = at('LeftToeBase').add(at('RightToeBase')).multiplyScalar(0.5);
  const direction = at('Head').sub(feet);
  direction.y = 0;
  return direction.normalize();
}

export const wallSurface = (y) => ({
  point: { x: 6, y, z: 4.5 },
  normal: { x: -1, y: 0, z: 0 },
});
