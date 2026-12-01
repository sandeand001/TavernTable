// Post-processing pipeline for loaded 3D model assets.
// Extracted from ModelAssetCache.js (Phase 8).
// Handles texture application, foliage detection, alpha testing,
// shadow setup, height-based scaling, and per-asset tuning.

// ── Imports & Constants ─────────────────────────────────────────
import logger, { LOG_CATEGORY } from '../utils/logger/Logger.js';
import { getBiomeSceneryAsset } from '../config/assets/BiomeSceneryAssets.js';

const MODEL_LOG_CATEGORY = LOG_CATEGORY.CACHE;
const DEFAULT_TEXTURE_BASE = 'assets/terrain/3d Assets/Textures';

const KNOWN_ALPHA_TEXTURES = new Set(
  [
    'MI_MZRa_Monstera_B07a1_BC.png',
    'MI_MZRa_Monstera_B07a2_BC.png',
    'T_MZRa_Banana_B09a_BC.png',
    'T_MZRa_Fern_B051_BC.png',
    'T_MZRa_Fern_B052_BC.png',
    'T_MZRa_Fern_B053_BC.png',
    'T_MZRa_Palm_B08a_BC.png',
  ].map((name) => name.toLowerCase())
);

const BASE_COLOR_ALPHA_MATERIALS = new Set(['mi_mzra_monstera_b07a1', 'mi_mzra_monstera_b07a2']);

const clampAlphaTest = (value) => Math.min(0.45, Math.max(0.01, value ?? 0.05));

// ── Public API ──────────────────────────────────────────────────
/**
 * Apply texture mapping, foliage classification, alpha testing, shadow setup,
 * and auto-scaling to a loaded model.
 *
 * @param {ModelAssetCache} cache  The cache instance (for _textureLoader / _textureCache)
 * @param {object} three           Three.js namespace
 * @param {object} root            The root Object3D of the model
 * @param {string} key             Registry key
 * @param {string} path            Resolved file path
 * @param {string} kind            'obj' | 'fbx'
 * @param {object} descriptor      Registry entry (textures, foliageAlphaTest, etc.)
 */
export function postProcessModel(cache, three, root, key, path, kind, descriptor) {
  try {
    const entry = descriptor || {};
    const textureBases = [];
    if (entry.textureBase) textureBases.push(entry.textureBase);
    if (!textureBases.includes(DEFAULT_TEXTURE_BASE)) textureBases.push(DEFAULT_TEXTURE_BASE);
    const uniqueBases = textureBases.filter((base, idx) => textureBases.indexOf(base) === idx);
    const ensureTexture = (file, opts = {}) => {
      if (!file) return null;
      if (!cache._textureLoader) cache._textureLoader = new three.TextureLoader();
      if (!cache._textureCache) cache._textureCache = new Map();
      const { colorSpace = 'srgb' } = opts;
      for (const base of uniqueBases) {
        const full = `${base}/${file}`;
        let tex = cache._textureCache.get(full);
        if (!tex) {
          try {
            let resolveTexture;
            const readiness = new Promise((resolve) => {
              resolveTexture = resolve;
            });
            tex = cache._textureLoader.load(
              full,
              () => {
                if (tex && 'colorSpace' in tex) {
                  if (colorSpace === 'srgb' && three.SRGBColorSpace) {
                    tex.colorSpace = three.SRGBColorSpace;
                  } else if (colorSpace === 'linear' && three.LinearSRGBColorSpace) {
                    tex.colorSpace = three.LinearSRGBColorSpace;
                  }
                  tex.needsUpdate = true;
                }
                resolveTexture();
              },
              undefined,
              (error) => {
                if (cache._textureCache.get(full) === tex) cache._textureCache.delete(full);
                resolveTexture(
                  new Error(`Texture "${file}" could not be loaded`, { cause: error })
                );
              }
            );
            if (tex && !tex.name) tex.name = file;
            if (tex) {
              cache._textureReadiness ||= new WeakMap();
              cache._textureReadiness.set(tex, readiness);
            }
            cache._textureCache.set(full, tex);
          } catch (_) {
            tex = null;
          }
        }
        if (tex) return tex;
      }
      return null;
    };
    const entryTextures = entry.textures || {};
    const entryTextureCache = new Map();
    const getEntryTexture = (purpose, opts) => {
      if (!entryTextures[purpose]) return null;
      if (!entryTextureCache.has(purpose)) {
        entryTextureCache.set(purpose, ensureTexture(entryTextures[purpose], opts));
      }
      return entryTextureCache.get(purpose);
    };
    const foliageAlpha =
      entry.foliageAlphaTest !== undefined ? clampAlphaTest(entry.foliageAlphaTest) : null;
    const foliageHintsLc = Array.isArray(entry.foliageTextureHints)
      ? entry.foliageTextureHints.map((hint) => String(hint || '').toLowerCase())
      : [];
    const matchesKnownAlphaTexture = (value) => {
      if (!value) return false;
      const lc = String(value || '').toLowerCase();
      const leaf = lc.split(/[\\/]/).pop() || lc;
      return KNOWN_ALPHA_TEXTURES.has(leaf);
    };
    root.traverse((child) => {
      if (!child.isMesh) return;
      const mats = Array.isArray(child.material) ? child.material : [child.material];
      mats.forEach((mat) => {
        if (!mat) return;
        try {
          if (entry.opaqueMaterials) {
            mat.opacity = 1;
            mat.transparent = false;
            mat.alphaMap = null;
            mat.alphaTest = 0;
            mat.depthWrite = true;
            mat.needsUpdate = true;
          }
          if (!mat.map) {
            const direct = getEntryTexture('baseColor', { colorSpace: 'srgb' });
            if (direct) {
              mat.map = direct;
              mat.needsUpdate = true;
            }
          }
          if (!mat.map && entry.inferTextures !== false) {
            const nameLc = (mat.name || '').toLowerCase();
            const pick = () => {
              if (/leaves_birch|birch_leaves/.test(nameLc)) return 'Leaves_Birch_C.png';
              if (/bark_birch/.test(nameLc)) return 'Bark_BirchTree.png';
              if (/leaves_twistedtree/.test(nameLc)) return 'Leaves_TwistedTree_C.png';
              if (/leaves_normaltree/.test(nameLc)) return 'Leaves_NormalTree_C.png';
              if (/leaves_giantpine/.test(nameLc)) return 'Leaves_GiantPine_C.png';
              if (/leaves_tallthick|tallthick_leaves/.test(nameLc)) return 'Leaves_TallThick_C.png';
              if (/cherry|sakura|blossom/.test(nameLc)) return 'Leaves_CherryBlossom_C.png';
              if (/(leaves_pine|leaf_pine)/.test(nameLc)) return 'Leaf_Pine_C.png';
              if (/leaves/.test(nameLc)) return 'Leaves.png';
              if (/bark_twistedtree/.test(nameLc)) return 'Bark_TwistedTree.png';
              if (/bark_deadtree/.test(nameLc)) return 'Bark_DeadTree.png';
              if (/bark_normaltree/.test(nameLc)) return 'Bark_NormalTree.png';
              if (/bark_pine/.test(nameLc)) return 'Bark_PineTree.png';
              if (/bark/.test(nameLc)) return 'Bark_NormalTree.png';
              if (/flower|petal/.test(nameLc)) return 'Flowers.png';
              if (/mushroom/.test(nameLc)) return 'Mushrooms.png';
              if (/grass/.test(nameLc)) return 'Grass.png';
              if (/rock|stone|path/.test(nameLc)) return 'Rocks_Diffuse.png';
              return null;
            };
            const file = pick();
            if (file) {
              const tex = ensureTexture(file, { colorSpace: 'srgb' });
              if (tex) {
                mat.map = tex;
                mat.needsUpdate = true;
              }
            }
          }
          if (mat.map) {
            try {
              const src = mat.map.image?.src || mat.map.source?.data?.src || '';
              if (/^[a-zA-Z]:[\\/]/.test(src)) {
                const file = src.split(/[/\\]/).pop();
                const tex = ensureTexture(file, { colorSpace: 'srgb' });
                if (tex) {
                  mat.map = tex;
                  mat.needsUpdate = true;
                }
              } else if ('colorSpace' in mat.map && three.SRGBColorSpace) {
                mat.map.colorSpace = three.SRGBColorSpace;
              }
            } catch (_) {
              /* ignore texture rewrite failures */
            }
          }
          const nodeLabel = `${child.name || ''}`.toLowerCase();
          const matLabelLc = `${mat.name || ''}`.toLowerCase();
          const mapNameLc = `${mat.map?.name || ''}`.toLowerCase();
          const mapSrcLc = (mat.map?.image?.src || mat.map?.source?.data?.src || '').toLowerCase();
          const mapFileLc = mapSrcLc.split(/[\\/]/).pop() || '';
          const mapNameFileLc = mapNameLc.split(/[\\/]/).pop() || '';
          const alphaSrcLc = (
            mat.alphaMap?.image?.src ||
            mat.alphaMap?.source?.data?.src ||
            ''
          ).toLowerCase();
          const alphaFileLc = alphaSrcLc.split(/[\\/]/).pop() || '';
          const combinedLabel = `${nodeLabel} ${matLabelLc} ${mapNameLc} ${mapSrcLc}`;
          const heurFoliage =
            /(leaf|leaves|foliage|canopy|crown|autumn|orange|yellow|red|frond|palm|banana|monstera|fern|flower|petal)/.test(
              combinedLabel
            );
          const heurTrunk = /(bark|trunk|branch|wood|stem|log)/.test(combinedLabel);
          const matchesHint =
            foliageHintsLc.length > 0 &&
            foliageHintsLc.some(
              (hint) =>
                hint &&
                (mapNameLc.includes(hint) ||
                  mapSrcLc.includes(hint) ||
                  mapFileLc.includes(hint) ||
                  mapNameFileLc.includes(hint) ||
                  alphaSrcLc.includes(hint) ||
                  alphaFileLc.includes(hint))
            );
          const hasKnownAlpha =
            matchesKnownAlphaTexture(mapNameLc) ||
            matchesKnownAlphaTexture(mapNameFileLc) ||
            matchesKnownAlphaTexture(mapSrcLc) ||
            matchesKnownAlphaTexture(mapFileLc) ||
            matchesKnownAlphaTexture(alphaSrcLc) ||
            matchesKnownAlphaTexture(alphaFileLc);
          const isFoliage =
            entry.inferFoliage !== false &&
            !heurTrunk &&
            (heurFoliage || matchesHint || hasKnownAlpha);
          if (!mat.userData) mat.userData = {};
          if (!isFoliage) {
            mat.userData.__foliageCandidate = false;
            const normalTex = getEntryTexture('normal', { colorSpace: 'linear' });
            if (normalTex && !mat.normalMap) {
              mat.normalMap = normalTex;
              mat.needsUpdate = true;
            }
            const roughnessTex = getEntryTexture('roughness', { colorSpace: 'linear' });
            if (roughnessTex && !mat.roughnessMap) {
              mat.roughnessMap = roughnessTex;
              mat.needsUpdate = true;
            }
            return;
          }
          mat.userData.__foliageCandidate = true;
          if (!mat.map) {
            try {
              const tex = ensureTexture('Leaves_NormalTree_C.png', { colorSpace: 'srgb' });
              if (tex) {
                mat.map = tex;
                mat.needsUpdate = true;
              }
            } catch (_) {
              /* ignore leaf fallback failure */
            }
          }
          const normalTex = getEntryTexture('normal', { colorSpace: 'linear' });
          if (normalTex && !mat.normalMap) {
            mat.normalMap = normalTex;
            mat.needsUpdate = true;
          }
          const roughnessTex = getEntryTexture('roughness', { colorSpace: 'linear' });
          if (roughnessTex && !mat.roughnessMap) {
            mat.roughnessMap = roughnessTex;
            mat.needsUpdate = true;
          }
          const opacityTex = getEntryTexture('opacity', { colorSpace: 'linear' });
          if (opacityTex) {
            mat.alphaMap = opacityTex;
            mat.needsUpdate = true;
          } else if (BASE_COLOR_ALPHA_MATERIALS.has(matLabelLc)) {
            mat.alphaMap = null;
            mat.needsUpdate = true;
          }
          mat.transparent = false;
          if (
            /cherry/.test(key) &&
            mat.map &&
            /leaves_(normal|twisted|tallthick|giantpine)/.test(mat.map.image?.src || '')
          ) {
            if (mat.color && mat.color.r === 1 && mat.color.g === 1 && mat.color.b === 1) {
              mat.color.setRGB(1.0, 0.78, 0.92);
            }
          }
          if (foliageAlpha !== null) {
            mat.alphaTest = clampAlphaTest(foliageAlpha);
          } else {
            if (typeof mat.alphaTest !== 'number' || mat.alphaTest < 0.02) mat.alphaTest = 0.05;
            if (mat.alphaTest > 0.4) mat.alphaTest = 0.4;
          }
          mat.opacity = 1;
          mat.depthWrite = true;
          if (typeof mat.depthTest === 'boolean') mat.depthTest = true;
          mat.side = three.DoubleSide;
          mat.userData.__foliageStrategy = 'cutout-lite';
          mat.needsUpdate = true;
        } catch (materialErr) {
          // ignore material processing error to keep model usable
        }
      });
      child.castShadow = true;
      child.receiveShadow = true;
    });
  } catch (traverseErr) {
    // ignore traversal issues (model still may be usable)
  }
  const asset = getBiomeSceneryAsset(key);
  if (asset?.unitScale !== undefined) {
    if (!Number.isFinite(asset.unitScale) || asset.unitScale <= 0)
      throw new Error('Model unit scale must be finite and positive');
    root.scale.multiplyScalar(asset.unitScale);
    if (asset.pivotOffsetZ !== undefined) {
      if (!Number.isFinite(asset.pivotOffsetZ))
        throw new Error('Model pivot offset must be finite');
      root.position.z += asset.pivotOffsetZ;
    }
    root.updateMatrixWorld(true);
  } else {
    autoScaleModel(three, root, computeTargetHeight(key));
  }
  try {
    if (!cache.__loggedKeys) cache.__loggedKeys = new Set();
    if (!cache.__loggedKeys.has(key)) {
      cache.__loggedKeys.add(key);
      const fileName = (path || '').split('/')?.pop() || path;
      if (logger.isInfoEnabled()) {
        logger.info(
          'Model asset cached',
          { key, resolvedFile: fileName, path, kind },
          MODEL_LOG_CATEGORY
        );
      }
    }
  } catch (logErr) {
    // ignore logging error
  }
}

// ── Target Height Computation ───────────────────────────────────
/**
 * Determine canonical target height in scene units for a given registry key.
 * These values preserve natural relative proportions (tree > bush > flower > pebble).
 */
export function computeTargetHeight(key) {
  const purchased = getBiomeSceneryAsset(key);
  if (purchased?.targetHeight !== undefined) return purchased.targetHeight;
  if (purchased?.unitScale !== undefined)
    throw new Error('Authored modular models use their source-unit scale');
  if (key === 'source-medieval-wall-door') return 10;
  if (/^source-medieval-wall-(?:straight|window-wide|window-thin)$/.test(key)) return 10;
  if (key === 'source-medieval-roof') return 5;
  if (key === 'source-medieval-roof-front') return 5;
  if (key === 'source-medieval-balcony') return 4;
  if (key === 'source-dungeon-wall') return 10;
  if (key === 'source-dungeon-torch') return 0.9;
  if (key === 'source-cave-entrance') return 12;
  if (key === 'source-cave-stalagmite') return 2.2;
  if (key === 'source-cave-column') return 2.4;
  if (key === 'source-iron-chest') return 2.5;
  if (/^giant-pine-/.test(key)) return 9.5;
  if (/^tall-thick-/.test(key)) return 7.5;
  if (/^tropical-palm-/.test(key)) return 6.4;
  if (/^tropical-banana-/.test(key)) return 3.6;
  if (/^tropical-monstera-/.test(key)) return 2.4;
  if (/^tropical-fern-/.test(key)) return 1.1;
  if (/^(common-broadleaf-|pine-conifer-|birch-|cherry-|dead-tree-|twisted-bare-)/.test(key))
    return 6.2;
  if (/^rock-big-/.test(key)) return 4.2;
  if (/^rock-medium-/.test(key)) return 2.8;
  if (/^bush-long-/.test(key)) return 3.2;
  if (/^bush-large/.test(key)) return 2.8;
  if (/^bush-common/.test(key)) return 2.4;
  if (/^ground-cover-/.test(key)) return 1.05;
  if (/^grass-.*-tall$/.test(key)) return 1.0;
  if (/^grass-/.test(key)) return 0.7;
  if (/^flower-/.test(key)) return 0.9;
  if (key === 'mushroom-glow') return 0.6;
  if (key === 'mushroom-giant-cap') return 2.2;
  if (/^mushroom-laetiporus/.test(key)) return 0.9;
  if (/^mushroom-/.test(key)) return 0.75;
  if (/^pebble-/.test(key)) return 0.35;
  return 6;
}

// ── Auto-Scaling ────────────────────────────────────────────────
export function autoScaleModel(three, root, targetHeight = 6) {
  const box = new three.Box3().setFromObject(root, true);
  const height = box.max.y - box.min.y;
  if (
    !Number.isFinite(height) ||
    height <= 0 ||
    !Number.isFinite(targetHeight) ||
    targetHeight <= 0
  ) {
    throw new Error('Model height calibration requires finite positive source and target heights');
  }
  root.scale.multiplyScalar(targetHeight / height);
  root.updateMatrixWorld(true);
}

/** Measure the basal two percent, excluding foliage when choosing a plant's root anchor. */
export function getModelSupportBounds(three, root) {
  root.updateWorldMatrix(true, true);
  const box = new three.Box3().setFromObject(root, true);
  if (box.isEmpty() || !Number.isFinite(box.min.y) || !Number.isFinite(box.max.y)) {
    throw new Error('Cannot measure support for an empty or non-finite model');
  }
  const ceiling = box.min.y + (box.max.y - box.min.y) * 0.02 + 1e-7;
  const support = new three.Box3();
  const point = new three.Vector3();
  root.traverse((child) => {
    if (!child.isMesh) return;
    const positions = child.geometry?.attributes?.position;
    if (!positions) throw new Error('Static model mesh has no vertex positions');
    for (let i = 0; i < positions.count; i++) {
      point.fromBufferAttribute(positions, i).applyMatrix4(child.matrixWorld);
      if (point.y <= ceiling) support.expandByPoint(point);
    }
  });
  if (support.isEmpty()) throw new Error('Static model has no measurable ground support');
  return support;
}
