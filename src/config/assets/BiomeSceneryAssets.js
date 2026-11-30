import {
  PURE_POLY_ASSETS,
  PURE_POLY_GENERATION_BIOMES,
  getPurePolyAsset,
  isCaveFormationModel,
} from './PurePolyAssets.js';
import {
  HEARTHFOLD_CAVE_TILES,
  HEARTHFOLD_GENERATION_BIOMES,
  HEARTHFOLD_KEY_ID,
  HEARTHFOLD_SCENERY_ASSETS,
  getHearthfoldAsset,
} from './HearthfoldAssets.js';

export const PROTECTED_SCENERY_PACKS = Object.freeze({
  'pure-poly': Object.freeze({
    keyId: 'pure-poly-v1',
    assets: PURE_POLY_ASSETS,
    generationBiomes: PURE_POLY_GENERATION_BIOMES,
  }),
  hearthfold: Object.freeze({
    keyId: HEARTHFOLD_KEY_ID,
    assets: Object.freeze([...HEARTHFOLD_SCENERY_ASSETS, ...HEARTHFOLD_CAVE_TILES]),
    generationBiomes: HEARTHFOLD_GENERATION_BIOMES,
  }),
});

export const PROTECTED_SCENERY_MODELS = Object.freeze([
  ...PURE_POLY_ASSETS.map((asset) => ({ ...asset, protectedKeyId: 'pure-poly-v1' })),
  ...PROTECTED_SCENERY_PACKS.hearthfold.assets.map((asset) => ({
    ...asset,
    protectedKeyId: HEARTHFOLD_KEY_ID,
  })),
]);

export function getBiomeSceneryAsset(id) {
  return getPurePolyAsset(id) || getHearthfoldAsset(id);
}

export function isBiomeSceneryFormation(id) {
  return (
    isCaveFormationModel(id) || ['formation', 'crystal'].includes(getHearthfoldAsset(id)?.kind)
  );
}

export function supportsBiomeSceneryPack(pack, biomeKey) {
  if (pack === 'standard') return true;
  return (
    typeof pack === 'string' &&
    Object.hasOwn(PROTECTED_SCENERY_PACKS, pack) &&
    PROTECTED_SCENERY_PACKS[pack].generationBiomes.includes(biomeKey)
  );
}
