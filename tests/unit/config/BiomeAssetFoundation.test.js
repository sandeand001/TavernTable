import { ALL_BIOMES, CAVERN_BIOME_KEYS } from '../../../src/config/biome/BiomeConstants.js';
import { BIOME_GENERATION_FAMILIES } from '../../../src/config/biome/BiomeGenerationFamilies.js';
import { TerrainEngine } from '../../../src/terrain/TerrainEngine.js';
import { TERRAIN_PLACEABLES } from '../../../src/config/terrain/TerrainPlaceables.js';
import {
  ASSET_CATALOG_VERSION,
  LEGACY_ASSET_CATALOG,
  normalizeAssetDefinition,
  normalizeAssetSource,
} from '../../../src/config/assets/AssetCatalog.js';
import {
  assetCatalogCoverage,
  generatedAssetSuitabilityViolations,
  getBiomeAssetPolicy,
  isAssetAllowedInBiome,
} from '../../../src/config/assets/BiomeAssetMatrix.js';
import { PURE_POLY_ASSETS } from '../../../src/config/assets/PurePolyAssets.js';
import {
  HEARTHFOLD_CAVE_TILES,
  HEARTHFOLD_SCENERY_ASSETS,
} from '../../../src/config/assets/HearthfoldAssets.js';

test('the versioned catalog covers every concrete registered terrain asset', () => {
  const concrete = Object.entries(TERRAIN_PLACEABLES).filter(
    ([, definition]) => definition.modelKey || definition.representativeModelKey
  );
  expect(LEGACY_ASSET_CATALOG).toHaveLength(concrete.length);
  expect(new Set(LEGACY_ASSET_CATALOG.map(({ id }) => id)).size).toBe(concrete.length);
  for (const asset of LEGACY_ASSET_CATALOG)
    expect(normalizeAssetDefinition(asset).version).toBe(ASSET_CATALOG_VERSION);
});

test('every biome has an explicit family suitability policy', () => {
  for (const { key } of ALL_BIOMES) {
    const policy = getBiomeAssetPolicy(key);
    expect(policy.biomeKey).toBe(key);
    expect(policy.familyKey).toBeTruthy();
    expect(policy.allowedCategories.length).toBeGreaterThan(0);
  }
});

test('accepted profile weights have no biome suitability violations', () => {
  const violations = generatedAssetSuitabilityViolations();
  expect(violations).toEqual([]);
  expect(assetCatalogCoverage()).toMatchObject({
    catalogedAssets: LEGACY_ASSET_CATALOG.length,
    reviewedAssets:
      9 + PURE_POLY_ASSETS.length + HEARTHFOLD_SCENERY_ASSETS.length + HEARTHFOLD_CAVE_TILES.length,
    unreviewedLegacyAssets:
      LEGACY_ASSET_CATALOG.length -
      9 -
      PURE_POLY_ASSETS.length -
      HEARTHFOLD_SCENERY_ASSETS.length -
      HEARTHFOLD_CAVE_TILES.length,
  });
});

test('Hearthfold scenery respects its registered biome restrictions', () => {
  for (const asset of HEARTHFOLD_SCENERY_ASSETS) {
    for (const biome of asset.generatedBiomes) {
      expect(isAssetAllowedInBiome(asset.id, biome)).toBe(true);
    }
    expect(isAssetAllowedInBiome(asset.id, 'dungeon')).toBe(asset.biomes.includes('dungeon'));
  }
});

test('all configured weighted assets resolve to renderable models', () => {
  const unavailable = assetCatalogCoverage().unavailableWeightedAssets;
  expect(unavailable).toEqual([]);
});

test('Hearthfold assets have the same biome restrictions by ID or definition', () => {
  const asset = LEGACY_ASSET_CATALOG.find(({ id }) => id === 'hearthfold-pine-01');
  expect(isAssetAllowedInBiome(asset, 'forestConifer')).toBe(
    isAssetAllowedInBiome(asset.id, 'forestConifer')
  );
  expect(isAssetAllowedInBiome(asset, 'cavern')).toBe(isAssetAllowedInBiome(asset.id, 'cavern'));
});

test('unknown assets and forged categories cannot bypass biome placement rules', () => {
  expect(isAssetAllowedInBiome('unregistered-candidate', 'cavern')).toBe(false);
  expect(isAssetAllowedInBiome({ id: 'unregistered-candidate', category: 'prop' }, 'town')).toBe(
    false
  );
  expect(isAssetAllowedInBiome({ id: 'hearthfold-pine-01', category: 'prop' }, 'cavern')).toBe(
    false
  );
  expect(
    isAssetAllowedInBiome({ id: 'hearthfold-pine-01', category: 'prop' }, 'forestConifer')
  ).toBe(true);
});

test.each(
  BIOME_GENERATION_FAMILIES.flatMap(({ variants }) => variants.map(({ key }) => key)).filter(
    (key) => !CAVERN_BIOME_KEYS.includes(key)
  )
)('%s plans registered, suitable assets across grid sizes and seeds', (biomeKey) => {
  const engine = new TerrainEngine(10, 10);
  const before = engine.save();
  for (const { cols, rows, seed } of [
    { cols: 16, rows: 13, seed: 1 },
    { cols: 25, rows: 25, seed: 42 },
  ]) {
    const options = { seed, structures: false, assetPack: 'hearthfold' };
    const target = { cols, rows, clear: true };
    const first = engine.planBiomeGeneration(biomeKey, options, target);
    const repeat = engine.planBiomeGeneration(biomeKey, options, target);
    expect(first.heights).toEqual(repeat.heights);
    expect(first.placements).toEqual(repeat.placements);
    for (const { placeableId } of first.placements) {
      expect(TERRAIN_PLACEABLES[placeableId]).toBeDefined();
      expect(isAssetAllowedInBiome(placeableId, biomeKey)).toBe(true);
    }
  }
  expect(engine.save()).toEqual(before);
});

test('invalid future asset definitions fail explicitly', () => {
  expect(() =>
    normalizeAssetDefinition({ version: 1, id: 'bad', modelKey: '', category: 'unknown' })
  ).toThrow(/invalid/i);
});

test('new reviewed assets and source packs require complete provenance', () => {
  const source = normalizeAssetSource({
    version: ASSET_CATALOG_VERSION,
    id: 'example-source-pack',
    name: 'Example Pack',
    creator: 'Example Creator',
    sourceURL: 'https://example.invalid/model-pack',
    license: 'CC BY 4.0',
    noticeFiles: ['assets/FRONTEND-NOTICES.txt'],
    assets: ['example-chest'],
  });
  expect(source.assets).toEqual(['example-chest']);
  expect(() =>
    normalizeAssetDefinition({
      version: ASSET_CATALOG_VERSION,
      id: 'example-chest',
      modelKey: 'example-chest-a',
      category: 'prop',
      runtimeType: 'structure',
      placement: {
        surface: 'floor',
        footprintFeet: { x: 2.5, z: 2.5 },
        spacingTiles: 0,
        rotation: 'free',
      },
      provenance: {
        status: 'reviewed',
        sourcePack: source.id,
        license: source.license,
      },
    })
  ).not.toThrow();
  expect(() => normalizeAssetSource({ ...source, sourceURL: 'file:///local-only' })).toThrow(
    /invalid/i
  );
  expect(() =>
    normalizeAssetDefinition({
      ...LEGACY_ASSET_CATALOG[0],
      provenance: { status: 'reviewed' },
    })
  ).toThrow(/invalid/i);
});
