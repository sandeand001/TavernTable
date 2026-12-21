const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { JSDOM } = require('jsdom');
const { Token3DAdapter } = require('../src/scene/Token3DAdapter.js');
const { HUMANOID_CHARACTER_DEFINITIONS } = require('../src/config/CharacterCatalog.js');
const { TOKEN_3D_MODELS } = require('../src/config/token-adapter/MannequinConfig.js');
const { getManualAction, HUMANOID_MOTION_FILE } = require('../src/config/HumanoidActionCatalog.js');
const { COVER_POSES } = require('../src/config/token-adapter/CoverMetrics.js');
const { decryptProtectedAsset } = require('../src/core/ProtectedAsset.js');
const { loadProtectedAssetKeys } = require('./cloud/protected-assets.js');

const PROTECTED_COVER_IMPLEMENTATION = [
  'src/config/CharacterCatalog.js',
  'src/config/HumanoidActionCatalog.js',
  'src/config/WeaponVisualCatalog.js',
  'src/config/token-adapter/MannequinConfig.js',
  'src/config/token-adapter/HumanoidMotionDigest.js',
  'src/scene/token-adapter/AnimationController.js',
  'src/scene/token-adapter/LocomotionHands.js',
  'src/scene/token-adapter/HumanoidMotionPack.js',
  'src/scene/token-adapter/HumanoidRig.js',
  HUMANOID_MOTION_FILE,
  'src/scene/token-adapter/ManualActionMotion.js',
  'src/scene/token-adapter/MeshFactory.js',
  'src/scene/token-adapter/WeaponVisuals.js',
  'src/scene/token-adapter/spatial/RootMotion.js',
  'tools/measure-cover-poses.js',
];

async function measureNativePoses(
  root,
  { implementation, previousPoses, measure, validate, requiredAnimations }
) {
  const three = await import('three');
  const { FBXLoader } = await import('three/examples/jsm/loaders/FBXLoader.js');
  const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js');
  const browser = new JSDOM('', { url: 'https://native-cover.invalid/' });
  const previous = {
    window: globalThis.window,
    document: globalThis.document,
    self: globalThis.self,
    textureLoad: three.TextureLoader.prototype.load,
  };
  const urls = [];
  browser.window.URL.createObjectURL = (blob) => {
    const url = URL.createObjectURL(blob);
    urls.push(url);
    return url;
  };
  globalThis.window = browser.window;
  globalThis.document = browser.window.document;
  globalThis.self = globalThis;
  three.TextureLoader.prototype.load = function (_url, onLoad) {
    const texture = new three.Texture();
    queueMicrotask(() => onLoad?.(texture));
    return texture;
  };
  const inputs = new Map();
  const sampledAnimations = new Set();
  const protectedModels = HUMANOID_CHARACTER_DEFINITIONS.filter(
    ({ model }) => model.protectedKeyId
  );
  class LocalFBXLoader extends FBXLoader {
    load(url, onLoad, _progress, onError) {
      const relative = decodeURIComponent(url).replace(/^[/\\]+/, '');
      const filename = path.resolve(root, ...relative.split(/[/\\]/));
      if (!filename.startsWith(root + path.sep)) {
        onError(new Error('Native cover inputs must remain inside the project'));
        return;
      }
      void fs
        .readFile(filename)
        .then((bytes) => {
          inputs.set(
            relative.replace(/\\/g, '/'),
            createHash('sha256').update(bytes).digest('hex')
          );
          const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
          onLoad(this.parse(buffer, path.dirname(filename) + path.sep));
        })
        .catch(onError);
    }
  }
  class LocalGLTFLoader extends GLTFLoader {
    load(url, onLoad, _progress, onError) {
      const relative = decodeURIComponent(url).replace(/^[/\\]+/, '');
      const filename = path.resolve(root, ...relative.split(/[/\\]/));
      if (!filename.startsWith(root + path.sep)) {
        onError(new Error('Native pose inputs must remain inside the project'));
        return;
      }
      void fs
        .readFile(filename)
        .then(async (bytes) => {
          inputs.set(
            relative.replace(/\\/g, '/'),
            createHash('sha256').update(bytes).digest('hex')
          );
          const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
          onLoad(await this.parseAsync(buffer, path.dirname(filename) + path.sep));
        })
        .catch(onError);
    }
  }
  class CoverAdapter extends Token3DAdapter {
    async _loadAnimationSource(source, options) {
      const loaded = await super._loadAnimationSource(source, options);
      if (loaded?.clips?.length) sampledAnimations.add(source);
      return loaded;
    }

    async _readHumanoidMotionPack() {
      const bytes = await fs.readFile(path.join(root, HUMANOID_MOTION_FILE));
      inputs.set(HUMANOID_MOTION_FILE, createHash('sha256').update(bytes).digest('hex'));
      return bytes;
    }

    _getFBXLoaderCtor() {
      return Promise.resolve(LocalFBXLoader);
    }
    _getGLTFLoaderCtor() {
      return Promise.resolve(LocalGLTFLoader);
    }
  }
  const metrics = {};
  const models = new Map();
  const clips = new Map();
  const sources = new Map();
  try {
    const protectedKeys = await loadProtectedAssetKeys(
      root,
      process.env.TAVERNTABLE_PROTECTED_ASSET_KEYS_FILE
    );
    for (const relative of protectedModels.length ? implementation : []) {
      const digest = createHash('sha256')
        .update(await fs.readFile(path.join(root, ...relative.split('/'))))
        .digest('hex');
      inputs.set(relative, digest);
      if (!protectedKeys && previousPoses.inputs[relative] !== digest)
        throw new Error(
          'Protected Cover inputs changed; configure the private keyring to remeasure'
        );
    }
    for (const { id, model: definition } of HUMANOID_CHARACTER_DEFINITIONS) {
      if (definition.protectedKeyId) {
        const digest = createHash('sha256')
          .update(await fs.readFile(path.join(root, ...definition.path.split('/'))))
          .digest('hex');
        inputs.set(definition.path, digest);
        if (!protectedKeys) {
          const previousPose = previousPoses.metrics[id];
          if (previousPoses.inputs[definition.path] !== digest || !validate(previousPose))
            throw new Error(`Protected Cover metrics require the private keyring: ${id}`);
          metrics[id] = { ...previousPose };
          continue;
        }
      }
      const token = {
        id: 'native-cover-' + id,
        type: id,
        gridX: 5,
        gridY: 4,
        facingAngle: 0,
        world: { x: 5.5, y: 0, z: 4.5 },
        movementSettings: { speed: 30, mode: 'walk', type: 'default' },
      };
      const scene = new three.Scene();
      const game = {
        cols: 12,
        rows: 8,
        placedTokens: [token],
        is3DModeActive: () => true,
        getTerrainHeight: (x) => (x >= 6 ? 4 : 0),
        threeSceneManager: { scene, three },
        spatial: {
          tileWorldSize: 1,
          elevationUnit: 0.3,
          gridToWorld: (x, y, height) => ({ x, y: height * 0.3, z: y }),
          worldToGrid: (x, z) => ({ gridX: Math.floor(x), gridY: Math.floor(z) }),
        },
      };
      if (definition.protectedKeyId) {
        const version = 1;
        game.modelAssetCache = {
          hasProtectedAssetKeyProvider: () => true,
          protectedAccessVersion: version,
          async loadProtectedGltf(assetId, descriptor) {
            const key = protectedKeys.get(descriptor.protectedKeyId);
            if (!key) throw new Error(`The protected Cover key is unavailable: ${assetId}`);
            const encrypted = new Uint8Array(
              await fs.readFile(path.join(root, ...descriptor.path.split('/')))
            );
            const bytes = await decryptProtectedAsset({
              encrypted,
              key,
              keyId: descriptor.protectedKeyId,
              assetId,
            });
            return new GLTFLoader().parseAsync(bytes, '');
          },
        };
      }
      const adapter = new CoverAdapter(game);
      game.token3DAdapter = adapter;
      adapter._modelCache = models;
      adapter._animationClipCache = clips;
      adapter._animationSourceCache = sources;
      try {
        const config = TOKEN_3D_MODELS[id];
        const model = await adapter._create3DToken(token, scene, {
          ...config,
          animations: { idle: config.animations.idle },
        });
        if (!model) throw new Error('Native cover model could not load: ' + id);
        const sampled = await measure({ adapter, token, model, config, three });
        if (!validate(sampled)) throw new Error('Native pose measurements are invalid: ' + id);
        metrics[id] = sampled;
      } finally {
        adapter.disposeMovementRange();
      }
    }
    for (const animation of requiredAnimations)
      if (!sampledAnimations.has(animation))
        throw new Error('The authored pose clip was not sampled: ' + animation);
    return { version: 1, inputs: Object.fromEntries([...inputs].sort()), metrics };
  } finally {
    for (const url of urls) URL.revokeObjectURL(url);
    browser.window.close();
    if (previous.window === undefined) delete globalThis.window;
    else globalThis.window = previous.window;
    if (previous.document === undefined) delete globalThis.document;
    else globalThis.document = previous.document;
    if (previous.self === undefined) delete globalThis.self;
    else globalThis.self = previous.self;
    three.TextureLoader.prototype.load = previous.textureLoad;
  }
}

async function measureCoverPoses(root = path.resolve(__dirname, '..')) {
  const cover = getManualAction('action-cover');
  return measureNativePoses(root, {
    implementation: PROTECTED_COVER_IMPLEMENTATION,
    previousPoses: COVER_POSES,
    requiredAnimations: [cover.animation.path],
    validate: (sampled) =>
      sampled?.height > 0 &&
      sampled.back > 0 &&
      [sampled.height, sampled.back].every(Number.isFinite),
    measure: async ({ adapter, token }) => {
      await adapter.playTokenAction(token, 'action-cover');
      const sampled = adapter._tokenAnimationData.get(token).coverMetrics;
      return { height: sampled.height, back: sampled.back };
    },
  });
}

async function main() {
  const mode = process.argv[2];
  if (!['--check', '--write'].includes(mode))
    throw new Error('Use --check or --write for deterministic native cover measurements');
  const measured = await measureCoverPoses();
  const filename = path.resolve(
    __dirname,
    '..',
    'src',
    'config',
    'token-adapter',
    'CoverMetrics.js'
  );
  const prettier = require('prettier');
  const source = await prettier.format(
    '// Generated by node tools/measure-cover-poses.js --write.\n' +
      'export const COVER_POSES = ' +
      JSON.stringify(measured, null, 2) +
      ';\n',
    { ...(await prettier.resolveConfig(filename)), filepath: filename }
  );
  if (mode === '--write') await fs.writeFile(filename, source, 'utf8');
  else if ((await fs.readFile(filename, 'utf8')) !== source)
    throw new Error('Native cover inputs or poses changed; regenerate and validate model parity');
  console.log(
    JSON.stringify({
      mode,
      models: Object.keys(measured.metrics).length,
      inputs: Object.keys(measured.inputs).length,
      metrics: measured.metrics,
    })
  );
}

if (require.main === module)
  void main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });

module.exports = { measureCoverPoses, measureNativePoses };
