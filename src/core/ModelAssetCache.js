// ── Imports & Logging Helpers ───────────────────────────────────
import logger, { LOG_CATEGORY } from '../utils/logger/Logger.js';
import { loadProtectedAsset } from './ProtectedAsset.js';
import { readCharacterPackAvailability } from '../config/CharacterAppearancePacks.js';
import { PROTECTED_SCENERY_MODELS } from '../config/assets/BiomeSceneryAssets.js';
import { HEARTHFOLD_WEAPON_ASSETS } from '../config/assets/HearthfoldWeaponAssets.js';

import {
  postProcessModel as _postProcess,
  computeTargetHeight as _computeTargetHeight,
  autoScaleModel as _autoScaleModel,
  getModelSupportBounds,
} from './ModelPostProcessing.js';

const MODEL_LOG_CATEGORY = LOG_CATEGORY.CACHE;
const isVerboseFlagEnabled = () =>
  typeof window !== 'undefined' && !!window.DEBUG_MODEL_CACHE_VERBOSE;
const canLogModelDebug = () => logger.isDebugEnabled() && isVerboseFlagEnabled();
const logModelDebug = (message, data = {}) => {
  if (canLogModelDebug()) {
    logger.debug(message, data, MODEL_LOG_CATEGORY);
  }
};
const toErrorPayload = (error) =>
  error
    ? {
        message: error.message,
        stack: error.stack,
        name: error.name,
      }
    : undefined;

// ── Constants & Tropical Entry Builder ──────────────────────────
const DEFAULT_TEXTURE_BASE = 'assets/terrain/3d Assets/Textures';
const TROPICAL_FBX_SOURCE = 'assets/terrain/3d Assets/Tropical/source/MZRa_Pack_M02P.fbx';
const TROPICAL_TEXTURE_BASE = 'assets/terrain/3d Assets/Tropical/textures';

const clampAlphaTest = (value) => Math.min(0.45, Math.max(0.01, value ?? 0.05));

const makeTropicalEntry = (node, textures = {}, options = {}) => {
  const entry = {
    path: TROPICAL_FBX_SOURCE,
    format: 'fbx',
    node,
    textures,
    textureBase: options.textureBase || TROPICAL_TEXTURE_BASE,
  };
  const resourceBase = options.resourcePath || entry.textureBase;
  if (resourceBase) entry.resourcePath = resourceBase;
  if (options.centerAndGround === undefined) {
    entry.centerAndGround = { alignXZ: true, alignY: true };
  } else if (options.centerAndGround) {
    entry.centerAndGround = options.centerAndGround;
  }
  if (options.prune) entry.prune = options.prune;
  if (options.foliageAlphaTest !== undefined) entry.foliageAlphaTest = options.foliageAlphaTest;
  const foliageHints = [];
  if (textures?.baseColor) foliageHints.push(textures.baseColor);
  if (textures?.opacity) foliageHints.push(textures.opacity);
  if (Array.isArray(options.foliageTextureHints)) foliageHints.push(...options.foliageTextureHints);
  if (foliageHints.length) {
    const unique = [];
    const seen = new Set();
    foliageHints.forEach((hint) => {
      const key = String(hint || '').trim();
      if (!key || seen.has(key.toLowerCase())) return;
      seen.add(key.toLowerCase());
      unique.push(key);
    });
    if (unique.length) entry.foliageTextureHints = unique;
  }
  return entry;
};

// ── Model Asset Cache ───────────────────────────────────────────
class ModelAssetCache {
  constructor() {
    this._three = null;
    this._cache = new Map();
    this._loading = new Map();
    this._textureLoader = null;
    this._textureCache = null;
    this._textureReadiness = new WeakMap();
    this._modelReadiness = new WeakMap();
    this._fbxLoaderCtorPromise = null;
    this._gltfLoaderCtorPromise = null;
    this._protectedAssetKeyProvider = null;
    this._protectedAccessVersion = 0;
    this._characterPacks = new Set();
    this.characterPackError = null;
    const base = 'assets/terrain/3d Assets/OBJ';
    this._registry = {
      'common-broadleaf-1': [`${base}/CommonTree_1.obj`],
      'common-broadleaf-2': [`${base}/CommonTree_2.obj`],
      'common-broadleaf-3': [`${base}/CommonTree_3.obj`],
      'common-broadleaf-4': [`${base}/CommonTree_4.obj`],
      'common-broadleaf-5': [`${base}/CommonTree_5.obj`],
      'pine-conifer-1': [`${base}/Pine_1.obj`],
      'pine-conifer-2': [`${base}/Pine_2.obj`],
      'pine-conifer-3': [`${base}/Pine_3.obj`],
      'pine-conifer-4': [`${base}/Pine_4.obj`],
      'pine-conifer-5': [`${base}/Pine_5.obj`],
      'twisted-bare-1': [`${base}/TwistedTree_1.obj`],
      'twisted-bare-2': [`${base}/TwistedTree_2.obj`],
      'twisted-bare-3': [`${base}/TwistedTree_3.obj`],
      'twisted-bare-4': [`${base}/TwistedTree_4.obj`],
      'twisted-bare-5': [`${base}/TwistedTree_5.obj`],
      'ground-cover-clover-1': [`${base}/Clover_1.obj`],
      'ground-cover-clover-2': [`${base}/Clover_2.obj`],
      'ground-cover-fern-1': [`${base}/Fern_1.obj`],
      'rock-medium-1': [`${base}/Rock_Medium_1.obj`],
      'rock-medium-2': [`${base}/Rock_Medium_2.obj`],
      'rock-medium-3': [`${base}/Rock_Medium_3.obj`],
      // legacy compatibility aliases
      'tree-oak-1': [`${base}/CommonTree_1.obj`],
      'tree-oak-2': [`${base}/CommonTree_2.obj`],
      'tree-oak-3': [`${base}/CommonTree_3.obj`],
      'tree-birch-1': [`${base}/CommonTree_4.obj`],
      'tree-birch-2': [`${base}/CommonTree_5.obj`],
      'tree-birch-3': [`${base}/TwistedTree_1.obj`],
      'tree-bare-deciduous-a': [`${base}/TwistedTree_1.obj`],
      'tree-pine-1': [`${base}/Pine_1.obj`],
      'tree-pine-2': [`${base}/Pine_2.obj`],
      'tree-pine-3': [`${base}/Pine_3.obj`],
      'tree-fir-1': [`${base}/Pine_4.obj`],
      'tree-fir-2': [`${base}/Pine_5.obj`],
      'tree-fir-3': [`${base}/TwistedTree_2.obj`],
      'fern-1': [`${base}/Clover_1.obj`],
      'fern-2': [`${base}/Clover_2.obj`],
      'fern-3': [`${base}/Fern_1.obj`],
      'rock-1': [`${base}/Rock_Medium_1.obj`],
      'rock-2': [`${base}/Rock_Medium_2.obj`],
      'rock-3': [`${base}/Rock_Medium_3.obj`],
      // expanded families
      'birch-1': [`${base}/Birch_1.obj`],
      'birch-2': [`${base}/Birch_2.obj`],
      'birch-3': [`${base}/Birch_3.obj`],
      'birch-4': [`${base}/Birch_4.obj`],
      'birch-5': [`${base}/Birch_5.obj`],
      'cherry-1': [`${base}/CherryBlossom_1.obj`],
      'cherry-2': [`${base}/CherryBlossom_2.obj`],
      'cherry-3': [`${base}/CherryBlossom_3.obj`],
      'cherry-4': [`${base}/CherryBlossom_4.obj`],
      'cherry-5': [`${base}/CherryBlossom_5.obj`],
      'giant-pine-1': [`${base}/GiantPine_1.obj`],
      'giant-pine-2': [`${base}/GiantPine_2.obj`],
      'giant-pine-3': [`${base}/GiantPine_3.obj`],
      'giant-pine-4': [`${base}/GiantPine_4.obj`],
      'giant-pine-5': [`${base}/GiantPine_5.obj`],
      'dead-tree-1': [`${base}/DeadTree_1.obj`],
      'dead-tree-2': [`${base}/DeadTree_2.obj`],
      'dead-tree-3': [`${base}/DeadTree_3.obj`],
      'dead-tree-4': [`${base}/DeadTree_4.obj`],
      'dead-tree-5': [`${base}/DeadTree_5.obj`],
      'ground-cover-fern-2': [`${base}/Fern_2.obj`],
      'tall-thick-1': [`${base}/TallThick_1.obj`],
      'tall-thick-2': [`${base}/TallThick_2.obj`],
      'tall-thick-3': [`${base}/TallThick_3.obj`],
      'tall-thick-4': [`${base}/TallThick_4.obj`],
      'tall-thick-5': [`${base}/TallThick_5.obj`],
      'bush-common': [`${base}/Bush_Common.obj`],
      'bush-common-flowers': [`${base}/Bush_Common_Flowers.obj`],
      'bush-large': [`${base}/Bush_Large.obj`],
      'bush-large-flowers': [`${base}/Bush_Large_Flowers.obj`],
      'bush-long-1': [`${base}/Bush_Long_1.obj`],
      'bush-long-2': [`${base}/Bush_Long_2.obj`],
      'flower-1-group': [`${base}/Flower_1_Group.obj`],
      'flower-1-single': [`${base}/Flower_1_Single.obj`],
      'flower-2-group': [`${base}/Flower_2_Group.obj`],
      'flower-2-single': [`${base}/Flower_2_Single.obj`],
      'flower-3-group': [`${base}/Flower_3_Group.obj`],
      'flower-3-single': [`${base}/Flower_3_Single.obj`],
      'flower-4-group': [`${base}/Flower_4_Group.obj`],
      'flower-4-single': [`${base}/Flower_4_Single.obj`],
      'flower-6': [`${base}/Flower_6.obj`],
      'flower-6-2': [`${base}/Flower_6_2.obj`],
      'flower-7-group': [`${base}/Flower_7_Group.obj`],
      'flower-7-single': [`${base}/Flower_7_Single.obj`],
      'mushroom-common': [`${base}/Mushroom_Common.obj`],
      'mushroom-redcap': [`${base}/Mushroom_RedCap.obj`],
      'mushroom-oyster': [`${base}/Mushroom_Oyster.obj`],
      'mushroom-laetiporus': [`${base}/Mushroom_Laetiporus.obj`],
      'mushroom-glow': {
        path: 'assets/terrain/representatives/fungal/Purple_Mushrooms_Cluster_3.fbx',
        format: 'FBX',
        resourcePath: 'assets/terrain/representatives/fungal',
        textureBase: 'assets/terrain/representatives/fungal',
        textures: { baseColor: 'Forest_Pack_BaseColor.png' },
        centerAndGround: { alignXZ: true, alignY: true },
        inferTextures: false,
        inferFoliage: false,
        opaqueMaterials: true,
      },
      'mushroom-giant-cap': {
        path: 'assets/terrain/representatives/fungal/Fly_Agaric_Big.fbx',
        format: 'FBX',
        resourcePath: 'assets/terrain/representatives/fungal',
        textureBase: 'assets/terrain/representatives/fungal',
        textures: { baseColor: 'Forest_Pack_BaseColor.png' },
        centerAndGround: { alignXZ: true, alignY: true },
        inferTextures: false,
        inferFoliage: false,
        opaqueMaterials: true,
      },
      'grass-common-short': [`${base}/Grass_Common_Short.obj`],
      'grass-common-tall': [`${base}/Grass_Common_Tall.obj`],
      'grass-wide-short': [`${base}/Grass_Wide_Short.obj`],
      'grass-wide-tall': [`${base}/Grass_Wide_Tall.obj`],
      'grass-wispy-short': [`${base}/Grass_Wispy_Short.obj`],
      'grass-wispy-tall': [`${base}/Grass_Wispy_Tall.obj`],
      'grass-wheat': [`${base}/Grass_Wheat.obj`],
      'rock-medium-4': [`${base}/Rock_Medium_4.obj`],
      'rock-big-1': [`${base}/Rock_Big_1.obj`],
      'rock-big-2': [`${base}/Rock_Big_2.obj`],
      'pebble-round-1': [`${base}/Pebble_Round_1.obj`],
      'pebble-round-2': [`${base}/Pebble_Round_2.obj`],
      'pebble-round-3': [`${base}/Pebble_Round_3.obj`],
      'pebble-round-4': [`${base}/Pebble_Round_4.obj`],
      'pebble-round-5': [`${base}/Pebble_Round_5.obj`],
      'pebble-square-1': [`${base}/Pebble_Square_1.obj`],
      'pebble-square-2': [`${base}/Pebble_Square_2.obj`],
      'pebble-square-3': [`${base}/Pebble_Square_3.obj`],
      'pebble-square-4': [`${base}/Pebble_Square_4.obj`],
      'pebble-square-5': [`${base}/Pebble_Square_5.obj`],
      'pebble-square-6': [`${base}/Pebble_Square_6.obj`],
    };
    Object.assign(this._registry, {
      'source-medieval-wall-door': {
        path: 'assets/terrain/representatives/village/Wall_Plaster_Door_Flat.gltf',
        format: 'GLTF',
        resourcePath: 'assets/terrain/representatives/village',
      },
      'source-medieval-wall-straight': {
        path: 'assets/terrain/representatives/village/Wall_Plaster_Straight.gltf',
        format: 'GLTF',
        resourcePath: 'assets/terrain/representatives/village',
      },
      'source-medieval-wall-window-wide': {
        path: 'assets/terrain/representatives/village/Wall_Plaster_Window_Wide_Flat.gltf',
        format: 'GLTF',
        resourcePath: 'assets/terrain/representatives/village',
      },
      'source-medieval-wall-window-thin': {
        path: 'assets/terrain/representatives/village/Wall_Plaster_Window_Thin_Round.gltf',
        format: 'GLTF',
        resourcePath: 'assets/terrain/representatives/village',
      },
      'source-medieval-roof': {
        path: 'assets/terrain/representatives/village/Roof_RoundTiles_6x8.gltf',
        format: 'GLTF',
        resourcePath: 'assets/terrain/representatives/village',
      },
      'source-medieval-balcony': {
        path: 'assets/terrain/representatives/village/Balcony_Simple_Straight.gltf',
        format: 'GLTF',
        resourcePath: 'assets/terrain/representatives/village',
      },
      'source-medieval-roof-front': {
        path: 'assets/terrain/representatives/village/Roof_Front_Brick6.gltf',
        format: 'GLTF',
        resourcePath: 'assets/terrain/representatives/village',
      },
      'source-dungeon-wall': {
        path: 'assets/terrain/representatives/dungeon/Wall_Modular.fbx',
        format: 'FBX',
        resourcePath: 'assets/terrain/representatives/dungeon',
        centerAndGround: { alignXZ: true, alignY: true },
        // The source exports solid masonry with zero opacity.
        opaqueMaterials: true,
      },
      'source-dungeon-torch': {
        path: 'assets/terrain/representatives/dungeon/Torch.fbx',
        format: 'FBX',
        resourcePath: 'assets/terrain/representatives/dungeon',
        centerAndGround: { alignXZ: true, alignY: true },
        opaqueMaterials: true,
      },
      'source-cave-entrance': {
        path: 'assets/terrain/representatives/cave-cc0/mine-frame.glb',
        format: 'GLB',
        resourcePath: 'assets/terrain/representatives/cave-cc0',
      },
      'source-cave-stalagmite': {
        path: 'assets/terrain/representatives/cave-cc0/stalagmite-cluster.glb',
        format: 'GLB',
        resourcePath: 'assets/terrain/representatives/cave-cc0',
        inferTextures: false,
        inferFoliage: false,
      },
      'source-cave-column': {
        path: 'assets/terrain/representatives/cave-cc0/stone-column.glb',
        format: 'GLB',
        resourcePath: 'assets/terrain/representatives/cave-cc0',
        inferTextures: false,
        inferFoliage: false,
      },
      'source-iron-chest': {
        path: 'assets/terrain/representatives/chest-cc0/dungeon-chest.fbx',
        format: 'FBX',
        resourcePath: 'assets/terrain/representatives/chest-cc0',
        centerAndGround: { alignXZ: true, alignY: true },
        inferTextures: false,
        inferFoliage: false,
        opaqueMaterials: true,
      },
      'tropical-palm-a': makeTropicalEntry(
        'SM_MZRa_Palm_B081',
        {
          baseColor: 'T_MZRa_Palm_B08a_BC.png',
        },
        {
          foliageAlphaTest: 0.05,
        }
      ),
      'tropical-palm-b': makeTropicalEntry(
        'SM_MZRa_Palm_B082',
        {
          baseColor: 'T_MZRa_Palm_B08b_BC.png',
          normal: 'T_MZRa_Palm_B08b_N.png',
          roughness: 'T_MZRa_Palm_B08b_R.png',
        },
        {
          foliageAlphaTest: 0.05,
        }
      ),
      'tropical-banana-a': makeTropicalEntry(
        'SM_MZRa_Banana_B091',
        {
          baseColor: 'T_MZRa_Banana_B09a_BC.png',
          normal: 'T_MZRa_Banana_B09_N.png',
        },
        {
          foliageAlphaTest: 0.32,
        }
      ),
      'tropical-banana-b': makeTropicalEntry(
        'SM_MZRa_Banana_B092',
        {
          baseColor: 'T_MZRa_Banana_B09_BC.png',
          normal: 'T_MZRa_Banana_B09_N.png',
        },
        {
          foliageAlphaTest: 0.32,
        }
      ),
      'tropical-monstera-a': makeTropicalEntry(
        'tree006SM_MZRa_Monstera_B071',
        {
          baseColor: 'MI_MZRa_Monstera_B07a1_BC.png',
        },
        {
          foliageAlphaTest: 0.05,
        }
      ),
      'tropical-monstera-b': makeTropicalEntry(
        'tree007SM_MZRa_Monstera_B072',
        {
          baseColor: 'T_MZRa_Monstera_B07b_BC.png',
          normal: 'T_MZRa_Monstera_B07b_N.png',
          roughness: 'T_MZRa_Monstera_B07b_R.png',
        },
        {
          foliageAlphaTest: 0.05,
        }
      ),
      'tropical-fern-a': makeTropicalEntry(
        'SM_MZRa_Fern_B051',
        {
          baseColor: 'T_MZRa_Fern_B051_BC.png',
          opacity: 'T_MZRa_Fern_B051_O.png',
        },
        {
          foliageAlphaTest: 0.06,
        }
      ),
      'tropical-fern-b': makeTropicalEntry(
        'SM_MZRa_Fern_B052',
        {
          baseColor: 'T_MZRa_Fern_B052_BC.png',
          opacity: 'T_MZRa_Fern_B052_O.png',
        },
        {
          foliageAlphaTest: 0.06,
        }
      ),
      'tropical-fern-c': makeTropicalEntry(
        'SM_MZRa_Fern_B053',
        {
          baseColor: 'T_MZRa_Fern_B053_BC.png',
          opacity: 'T_MZRa_Fern_B053_O.png',
        },
        {
          foliageAlphaTest: 0.06,
        }
      ),
    });
    this._legacyToCanonical = {
      'tree-oak-1': 'common-broadleaf-1',
      'tree-oak-2': 'common-broadleaf-2',
      'tree-oak-3': 'common-broadleaf-3',
      'tree-birch-1': 'common-broadleaf-4',
      'tree-birch-2': 'common-broadleaf-5',
      'tree-birch-3': 'twisted-bare-1',
      'tree-bare-deciduous-a': 'twisted-bare-1',
      'tree-pine-1': 'pine-conifer-1',
      'tree-pine-2': 'pine-conifer-2',
      'tree-pine-3': 'pine-conifer-3',
      'tree-fir-1': 'pine-conifer-4',
      'tree-fir-2': 'pine-conifer-5',
      'tree-fir-3': 'twisted-bare-2',
      'fern-1': 'ground-cover-clover-1',
      'fern-2': 'ground-cover-clover-2',
      'fern-3': 'ground-cover-fern-1',
      'rock-1': 'rock-medium-1',
      'rock-2': 'rock-medium-2',
      'rock-3': 'rock-medium-3',
    };
    Object.assign(this._legacyToCanonical, {
      'palm-single-a': 'tropical-palm-a',
      'palm-double-a': 'tropical-palm-b',
    });
    for (const asset of PROTECTED_SCENERY_MODELS) {
      this._registry[asset.id] = {
        path: asset.path,
        format: 'GLB',
        protectedKeyId: asset.protectedKeyId,
        ...(asset.protectedAssetId !== undefined
          ? { protectedAssetId: asset.protectedAssetId }
          : {}),
        inferTextures: false,
        inferFoliage: false,
        ...(asset.unitScale !== undefined ? { preservePivot: true } : {}),
      };
    }
    for (const descriptor of HEARTHFOLD_WEAPON_ASSETS) this._registry[descriptor.id] = descriptor;
  }

  // ── Registry Lookup ─────────────────────────────────────────────

  setThree(three) {
    this._three = three;
  }

  setTextureLoader(loader) {
    if (loader !== null && typeof loader?.load !== 'function')
      throw new Error('Model texture loading requires a texture loader');
    this._textureLoader = loader;
  }

  setProtectedAssetKeyProvider(provider) {
    if (provider !== null && typeof provider !== 'function')
      throw new Error('Protected model access requires an account-bound key provider');
    this._protectedAssetKeyProvider = provider;
    this._protectedAccessVersion++;
    this._characterPacks.clear();
    this.characterPackError = null;
    for (const [key, descriptor] of Object.entries(this._registry)) {
      if (descriptor?.protectedKeyId !== undefined) {
        this._cache.delete(key);
        this._loading.delete(key);
      }
    }
  }

  hasProtectedAssetKeyProvider() {
    return this._protectedAssetKeyProvider !== null;
  }

  hasCharacterModelPack(id) {
    return this.hasProtectedAssetKeyProvider() && this._characterPacks.has(id);
  }

  async refreshCharacterModelPacks(load) {
    const version = this.protectedAccessVersion;
    try {
      const available = readCharacterPackAvailability(await load());
      if (this.protectedAccessVersion !== version) return;
      this._characterPacks = available;
      this.characterPackError = null;
    } catch (error) {
      if (this.protectedAccessVersion !== version) return;
      this._characterPacks.clear();
      this.characterPackError = `Could not check protected character appearances: ${error.message}`;
      throw error;
    }
  }

  get protectedAccessVersion() {
    return this._protectedAccessVersion;
  }

  async verifyProtectedAssetAccess(key) {
    key = this._resolveKey(key);
    const descriptor = this._loadRegistryEntry(key);
    const provider = this._protectedAssetKeyProvider;
    if (!descriptor || descriptor.format !== 'GLB' || !descriptor.protectedKeyId || !provider)
      throw new Error('Protected model account access is unavailable');
    const version = this._protectedAccessVersion;
    await loadProtectedAsset({
      path: descriptor.path,
      keyId: descriptor.protectedKeyId,
      assetId: descriptor.protectedAssetId ?? key,
      keyProvider: provider,
    });
    if (version !== this._protectedAccessVersion)
      throw new Error('Protected model account access changed while checking availability');
  }

  hasKey(key) {
    return !!this._registry[this._resolveKey(key)];
  }

  resolveModelKey(key) {
    if (typeof key !== 'string' || !key) throw new Error('Model identity is invalid');
    return this._resolveKey(key);
  }

  getModelDescriptor(key) {
    return this._loadRegistryEntry(this.resolveModelKey(key));
  }

  _resolveKey(key) {
    return this._legacyToCanonical[key] || key;
  }

  // ── Path Building & Registry Loading ────────────────────────────

  _buildPathVariants(basePath, format = 'OBJ') {
    if (!basePath) return [];
    const normalizedFormat = String(format || 'OBJ').toUpperCase();
    const encodableFormats = normalizedFormat === 'OBJ' || normalizedFormat === 'FBX';
    const variants = new Set();
    const push = (candidate) => {
      if (!candidate) return;
      variants.add(candidate);
      if (encodableFormats && candidate.includes('3d Assets'))
        variants.add(candidate.replace('3d Assets', '3d%20Assets'));
    };
    push(basePath);
    if (!basePath.startsWith('./')) push(`./${basePath}`);
    if (!basePath.startsWith('/')) push(`/${basePath}`);
    // re-run space encoding on newly added variants
    [...variants].forEach((candidate) => {
      if (encodableFormats && candidate.includes('3d Assets'))
        variants.add(candidate.replace('3d Assets', '3d%20Assets'));
    });
    return [...variants];
  }

  _loadRegistryEntry(key) {
    const raw = this._registry[key];
    if (!raw) return null;
    if (Array.isArray(raw)) {
      const path = raw[0];
      if (!path) return null;
      return {
        key,
        format: 'OBJ',
        path,
        variants: this._buildPathVariants(path, 'OBJ'),
        textures: null,
        textureBase: DEFAULT_TEXTURE_BASE,
      };
    }
    if (typeof raw !== 'object') return null;
    const entry = { ...raw };
    const format = String(entry.format || 'OBJ').toUpperCase();
    entry.format = format;
    entry.textureBase = entry.textureBase || DEFAULT_TEXTURE_BASE;
    if (entry.foliageAlphaTest !== undefined)
      entry.foliageAlphaTest = clampAlphaTest(entry.foliageAlphaTest);
    entry.variants = this._buildPathVariants(entry.path, format);
    return entry;
  }

  async _ensureThreeAndLoader() {
    if (this._three) return this._three;
    try {
      const threeNS = (await import('three')).default || (await import('three'));
      this._three = threeNS;
      return this._three;
    } catch {
      return null;
    }
  }

  // ── Public API ──────────────────────────────────────────────────

  async _clonePendingModel(key) {
    const version = this._protectedAccessVersion;
    const model = await this._loading.get(key);
    if (
      this._registry[key]?.protectedKeyId !== undefined &&
      version !== this._protectedAccessVersion
    )
      throw new Error('Protected model account access changed while loading');
    return model?.clone(true) ?? null;
  }

  async getModel(key) {
    key = this._resolveKey(key);
    if (this._cache.has(key)) return this._cache.get(key).clone(true);
    if (this._loading.has(key)) return this._clonePendingModel(key);
    const descriptor = this.getModelDescriptor(key);
    if (!descriptor || !descriptor.path) return null;
    if (!this._three) {
      await this._ensureThreeAndLoader();
      if (this._cache.has(key)) return this._cache.get(key).clone(true);
      if (this._loading.has(key)) return this._clonePendingModel(key);
    }
    const protectedVersion = this._protectedAccessVersion;
    let promise;
    if (descriptor.protectedKeyId !== undefined) {
      promise = this._loadProtectedGLB(this._three, key, descriptor);
    } else if (descriptor.format === 'FBX') {
      promise = this._loadFBX(this._three, key, descriptor);
    } else if (['GLB', 'GLTF'].includes(descriptor.format)) {
      promise = this._loadGLTF(this._three, key, descriptor);
    } else {
      const primaryPath = descriptor.variants?.[0] || descriptor.path;
      promise = this._loadOBJ(this._three, key, primaryPath, descriptor);
    }

    this._loading.set(key, promise);
    let obj;
    try {
      obj = await promise;
    } finally {
      if (this._loading.get(key) === promise) this._loading.delete(key);
    }
    if (
      descriptor.protectedKeyId !== undefined &&
      protectedVersion !== this._protectedAccessVersion
    )
      throw new Error('Protected model account access changed while loading');
    if (obj) this._cache.set(key, obj);
    else {
      logger.warn(
        'Model asset failed to load',
        {
          key,
          path: descriptor.path,
        },
        MODEL_LOG_CATEGORY
      );
    }
    return obj ? obj.clone(true) : null;
  }

  async whenModelReady(key) {
    key = this._resolveKey(key);
    const root = this._cache.get(key);
    if (!root) throw new Error(`Model "${key}" is not available`);
    try {
      const modelError = await this._modelReadiness.get(root);
      if (modelError) throw modelError;
      const textures = new Set();
      root.traverse((node) => {
        for (const material of Array.isArray(node.material) ? node.material : [node.material]) {
          if (!material) continue;
          for (const value of Object.values(material)) if (value?.isTexture) textures.add(value);
        }
      });
      const failures = await Promise.all(
        [...textures].map((texture) => this._textureReadiness.get(texture))
      );
      const textureError = failures.find((error) => error);
      if (textureError) throw textureError;
      if ([...textures].some((texture) => !texture.image))
        throw new Error(`A required texture for model "${key}" could not be loaded`);
    } catch (error) {
      if (this._cache.get(key) === root) this._cache.delete(key);
      throw error;
    }
  }

  async _ensureGLTFLoaderCtor() {
    if (this._gltfLoaderCtorPromise) return this._gltfLoaderCtorPromise;
    this._gltfLoaderCtorPromise = (async () => {
      try {
        const mod = await import('three/examples/jsm/loaders/GLTFLoader.js');
        return mod.GLTFLoader || mod.default || null;
      } catch (error) {
        logger.error(
          'GLTF loader import failed',
          { error: toErrorPayload(error) },
          MODEL_LOG_CATEGORY
        );
        return null;
      }
    })();
    return this._gltfLoaderCtorPromise;
  }

  async loadProtectedGltf(key, descriptor) {
    if (descriptor?.format !== 'GLB' || !this._protectedAssetKeyProvider)
      throw new Error(
        'Protected models require GLB loading and current account access or local access'
      );
    if (
      descriptor.textures !== undefined &&
      descriptor.textures !== null &&
      (typeof descriptor.textures !== 'object' || Object.keys(descriptor.textures).length)
    )
      throw new Error('Protected models must embed textures without external overrides');
    const version = this._protectedAccessVersion;
    const loader = await this._ensureGLTFLoaderCtor();
    if (!loader) throw new Error('The protected GLB loader is unavailable');
    const bytes = await loadProtectedAsset({
      path: descriptor.path,
      keyId: descriptor.protectedKeyId,
      assetId: descriptor.protectedAssetId ?? key,
      keyProvider: this._protectedAssetKeyProvider,
    });
    if (version !== this._protectedAccessVersion)
      throw new Error('Protected model account access changed while loading');
    const gltf = await new loader().parseAsync(bytes, '');
    if (version !== this._protectedAccessVersion)
      throw new Error('Protected model account access changed while loading');
    return gltf;
  }

  async _loadProtectedGLB(three, key, descriptor) {
    if (!three) throw new Error('Protected models require Three.js');
    const gltf = await this.loadProtectedGltf(key, descriptor);
    let root = gltf.scene || gltf.scenes?.[0];
    if (!root) throw new Error('The protected GLB has no scene');
    if (descriptor.sourceFrame) {
      // An attachment is not scenery: keep the original metres, material and animation hierarchy.
      // Normalize below an identity root so cloning/reparenting never loses the socket transform.
      const basis = new three.Group();
      basis.quaternion.fromArray(descriptor.sourceFrame.quaternion);
      basis.position
        .fromArray(descriptor.sourceFrame.pivot)
        .applyQuaternion(basis.quaternion)
        .negate();
      basis.add(root);
      root = new three.Group().add(basis);
      root.updateMatrixWorld(true);
    }
    if (gltf.animations?.length) root.animations = gltf.animations;
    if (!descriptor.sourceFrame) this.prepareLoadedModel(three, root, key, descriptor);
    this._modelReadiness.set(root, Promise.resolve());
    return root;
  }

  async _loadGLTF(three, key, descriptor) {
    if (!three || !descriptor?.path) return null;
    const GLTFLoaderCtor = await this._ensureGLTFLoaderCtor();
    if (!GLTFLoaderCtor) return null;
    const variants = descriptor.variants?.length
      ? descriptor.variants
      : this._buildPathVariants(descriptor.path, descriptor.format);
    for (const url of variants) {
      try {
        const manager = new three.LoadingManager();
        const failed = [];
        const readiness = new Promise((resolve) => {
          manager.onError = (resource) => failed.push(resource);
          manager.onLoad = () =>
            resolve(
              failed.length
                ? new Error(`A required texture or resource for model "${key}" failed to load`)
                : undefined
            );
        });
        const loader = new GLTFLoaderCtor(manager);
        const gltf = await new Promise((resolve, reject) => {
          loader.load(url, resolve, undefined, reject);
        });
        const root = gltf.scene || gltf.scenes?.[0];
        if (!root) return null;
        if (gltf.animations?.length) root.animations = gltf.animations;
        this.prepareLoadedModel(three, root, key, descriptor, url);
        this._modelReadiness.set(root, readiness);
        return root;
      } catch (error) {
        logModelDebug('GLTF variant failed to load', { key, url, error: toErrorPayload(error) });
      }
    }
    return null;
  }

  // ── OBJ Loading ────────────────────────────────────────────────

  async _loadOBJ(three, key, path, descriptor) {
    if (!three) return null;
    let OBJLoaderMod = null;
    try {
      OBJLoaderMod = await import('three/examples/jsm/loaders/OBJLoader.js');
    } catch (e) {
      try {
        OBJLoaderMod =
          await import('https://cdn.jsdelivr.net/npm/three@0.170.0/examples/jsm/loaders/OBJLoader.js');
        logModelDebug('OBJLoader CDN fallback used');
      } catch (e2) {
        logger.error(
          'OBJLoader import failed',
          {
            error: toErrorPayload(e),
            fallbackError: toErrorPayload(e2),
          },
          MODEL_LOG_CATEGORY
        );
        return null;
      }
    }
    const OBJLoader = OBJLoaderMod.OBJLoader || OBJLoaderMod.default;
    if (!OBJLoader) return null;
    const attempted = new Set();
    const variants =
      (descriptor && descriptor.variants && descriptor.variants.length
        ? descriptor.variants
        : this._buildPathVariants(path, 'OBJ')) || [];
    const tryLoad = (i) =>
      new Promise((resolve) => {
        if (i >= variants.length) return resolve(null);
        const url = variants[i];
        attempted.add(url);
        let loader;
        try {
          loader = new OBJLoader();
        } catch {
          return resolve(null);
        }
        let done = false;
        const finish = (o) => {
          if (done) return;
          done = true;
          resolve(o);
        };
        try {
          loader.load(
            url,
            (root) => {
              try {
                this.prepareLoadedModel(three, root, key, descriptor, url);
              } catch (postErr) {
                logger.error(
                  'OBJ model preparation failed',
                  { key, url, error: toErrorPayload(postErr) },
                  MODEL_LOG_CATEGORY
                );
                finish(null);
                return;
              }
              if (url !== path) {
                logModelDebug('OBJ fallback path succeeded', { key, url });
              }
              finish(root);
            },
            undefined,
            () => {
              logModelDebug('OBJ variant failed to load', { key, url });
              tryLoad(i + 1).then(finish);
            }
          );
        } catch (loadErr) {
          // loader invocation failed; attempt next variant
          tryLoad(i + 1).then(finish);
        }
      });
    const result = await tryLoad(0);
    if (!result) {
      logger.error(
        'All OBJ load variants failed',
        {
          key,
          variants: [...attempted],
        },
        MODEL_LOG_CATEGORY
      );
    }
    return result;
  }

  // ── FBX Loading ────────────────────────────────────────────────

  async _ensureFBXLoaderCtor() {
    if (this._fbxLoaderCtorPromise) return this._fbxLoaderCtorPromise;
    this._fbxLoaderCtorPromise = (async () => {
      try {
        const mod = await import('three/examples/jsm/loaders/FBXLoader.js');
        return mod.FBXLoader || mod.default || null;
      } catch (err) {
        try {
          const fallback =
            await import('https://cdn.jsdelivr.net/npm/three@0.170.0/examples/jsm/loaders/FBXLoader.js');
          if (logger.isInfoEnabled()) {
            logger.info('FBXLoader CDN fallback used', {}, MODEL_LOG_CATEGORY);
          }
          return fallback.FBXLoader || fallback.default || null;
        } catch (err2) {
          logger.error(
            'FBXLoader import failed',
            {
              error: toErrorPayload(err),
              fallbackError: toErrorPayload(err2),
            },
            MODEL_LOG_CATEGORY
          );
          return null;
        }
      }
    })();
    return this._fbxLoaderCtorPromise;
  }

  async _loadFBX(three, key, descriptor) {
    if (!three || !descriptor?.path) return null;
    const FBXLoaderCtor = await this._ensureFBXLoaderCtor();
    if (!FBXLoaderCtor) return null;
    const variants =
      (descriptor.variants && descriptor.variants.length
        ? descriptor.variants
        : this._buildPathVariants(descriptor.path, 'FBX')) || [];
    const attempted = new Set();
    const tryLoad = (index) =>
      new Promise((resolve) => {
        if (index >= variants.length) return resolve(null);
        const url = variants[index];
        attempted.add(url);
        const manager = new three.LoadingManager();
        const readiness = new Promise((settled) => {
          manager.onLoad = settled;
        });
        let loader;
        try {
          loader = new FBXLoaderCtor(manager);
        } catch {
          return resolve(null);
        }
        try {
          const resource = descriptor.resourcePath || descriptor.textureBase;
          if (resource && loader.setResourcePath) {
            const normalized = resource.endsWith('/') ? resource : `${resource}/`;
            loader.setResourcePath(normalized);
          }
        } catch (_) {
          /* ignore resource path normalization issues */
        }
        let settled = false;
        const finish = (value) => {
          if (settled) return;
          settled = true;
          resolve(value);
        };
        try {
          loader.load(
            url,
            (root) => {
              let result;
              try {
                result = this.prepareLoadedModel(three, root, key, descriptor, url);
                this._modelReadiness.set(result, readiness);
              } catch (error) {
                logger.error(
                  'FBX model preparation failed',
                  { key, url, node: descriptor.node, error: toErrorPayload(error) },
                  MODEL_LOG_CATEGORY
                );
                finish(null);
                return;
              }
              if (url !== descriptor.path) {
                logModelDebug('FBX fallback path succeeded', { key, url });
              }
              finish(result);
            },
            undefined,
            () => {
              tryLoad(index + 1).then(finish);
            }
          );
        } catch (loadErr) {
          tryLoad(index + 1).then(finish);
        }
      });
    const result = await tryLoad(0);
    if (!result) {
      logger.error(
        'All FBX load variants failed',
        {
          key,
          variants: [...attempted],
        },
        MODEL_LOG_CATEGORY
      );
    }
    return result;
  }

  // ── FBX Node Selection & Pruning ──────────────────────────────

  _selectFBXNode(three, root, descriptor, key) {
    if (!root || !descriptor?.node) return root;
    const target = String(descriptor.node || '').toLowerCase();
    const matches = [];
    root.updateWorldMatrix(true, true);
    root.traverse((child) => {
      if (String(child.name || '').toLowerCase() === target) matches.push(child);
    });
    if (!matches.length) {
      throw new Error(`FBX node "${descriptor.node}" not found for ${key}`);
    }
    if (matches.length !== 1) {
      throw new Error(`FBX node "${descriptor.node}" is ambiguous for ${key}`);
    }
    const group = new three.Group();
    group.name = `FBX:${key}:${descriptor.node}`;
    const node = matches[0];
    const clone = node.clone(true);
    // Retain the source pack's parent transforms, including any nonuniform scale.
    clone.matrix.copy(node.matrixWorld);
    clone.matrixAutoUpdate = false;
    group.add(clone);
    return group;
  }

  _pruneFBXArtifacts(root, descriptor) {
    if (!root) return;
    const patterns = [];
    if (Array.isArray(descriptor?.prune)) {
      descriptor.prune.forEach((pat) => {
        if (!pat) return;
        if (pat instanceof RegExp) {
          patterns.push(pat);
        } else if (typeof pat === 'string') {
          const trimmed = pat.trim();
          if (!trimmed) return;
          const escaped = trimmed.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&');
          patterns.push(new RegExp(escaped, 'i'));
        }
      });
    }
    if (!patterns.length) {
      patterns.push(/\bbg\b/i, /background/i, /gradient/i, /plane/i, /circle/i);
    }
    const removals = [];
    root.traverse?.((child) => {
      if (!child || child === root) return;
      const name = String(child.name || '');
      if (!name) return;
      const lower = name.toLowerCase();
      if (patterns.some((re) => re.test(lower))) removals.push(child);
    });
    removals.forEach((node) => {
      try {
        node.parent?.remove(node);
      } catch (_) {
        /* ignore detach failure */
      }
    });
  }

  // ── Alignment & Post-Processing ───────────────────────────────

  prepareLoadedModel(three, root, key, descriptor, path = descriptor?.path) {
    if (
      !three ||
      !root ||
      !descriptor ||
      !['OBJ', 'FBX', 'GLTF', 'GLB'].includes(descriptor.format)
    )
      throw new Error('Model preparation requires a loaded, registered model');
    const fbx = descriptor.format === 'FBX';
    const result = fbx ? this._selectFBXNode(three, root, descriptor, key) : root;
    if (fbx) this._pruneFBXArtifacts(result, descriptor);
    this._postProcess(
      three,
      result,
      key,
      path,
      descriptor.format,
      descriptor.protectedKeyId
        ? { ...descriptor, inferTextures: false, inferFoliage: false }
        : descriptor
    );
    if (!fbx && ['GLTF', 'GLB'].includes(descriptor.format) && descriptor.prune)
      this._pruneFBXArtifacts(result, descriptor);
    if (!fbx && !descriptor.preservePivot) this._centerAndGround(three, result);
    else if (descriptor.centerAndGround)
      this._centerAndGround(three, result, descriptor.centerAndGround);
    return result;
  }

  _centerAndGround(three, root, options = {}) {
    const support = getModelSupportBounds(three, root);
    const center = support.getCenter(new three.Vector3());
    if (options.alignXZ !== false) {
      root.position.x -= center.x;
      root.position.z -= center.z;
    }
    if (options.alignY !== false) root.position.y -= support.min.y;
    root.updateMatrixWorld(true);
  }

  _postProcess(three, root, key, path, kind, descriptor) {
    return _postProcess(this, three, root, key, path, kind, descriptor);
  }

  _computeTargetHeight(key) {
    return _computeTargetHeight(key);
  }

  _autoScaleModel(three, root, targetHeight = 6) {
    return _autoScaleModel(three, root, targetHeight);
  }
}

export default ModelAssetCache;
