import {
  ALL_BIOMES,
  CAVERN_BIOME_KEYS,
  PLANNED_INTERIOR_BIOMES,
} from '../../../src/config/biome/BiomeConstants.js';
import {
  BIOME_GENERATION_FAMILIES,
  getBiomeGenerationFamily,
  getBiomeGenerationVariant,
  normalizeBiomeGenerationChoices,
} from '../../../src/config/biome/BiomeGenerationFamilies.js';
import { HEARTHFOLD_GENERATION_BIOMES } from '../../../src/config/assets/HearthfoldAssets.js';
import {
  getBiomeAssetPolicy,
  isAssetAllowedInBiome,
} from '../../../src/config/assets/BiomeAssetMatrix.js';
import { TerrainEngine } from '../../../src/terrain/TerrainEngine.js';
import { generateBiomeElevationField } from '../../../src/terrain/generation/BiomeElevationGenerator.js';

const temporarilyHidden = [
  ['frozenLake', 'frozen'],
  ['mangrove', 'wetland'],
  ['eldritchRift', 'underground'],
  ['volcanic', 'volcanic'],
  ['lavaFields', 'volcanic'],
];

test('thirteen biome families contain every selectable biome exactly once', () => {
  expect(BIOME_GENERATION_FAMILIES).toHaveLength(13);
  const configured = BIOME_GENERATION_FAMILIES.flatMap((entry) =>
    entry.variants.map((variant) => variant.key)
  );
  const hidden = new Set(temporarilyHidden.map(([key]) => key));
  expect(configured).toHaveLength(48);
  expect(new Set(configured).size).toBe(configured.length);
  expect(configured.sort()).toEqual(
    ALL_BIOMES.map(({ key }) => key)
      .filter((key) => !hidden.has(key))
      .sort()
  );
});

test('every selectable biome exposes the Hearthfold preview, without enabling hidden variants', () => {
  const selectable = BIOME_GENERATION_FAMILIES.flatMap((entry) =>
    entry.variants.map(({ key }) => key)
  );
  expect([...HEARTHFOLD_GENERATION_BIOMES].sort()).toEqual(selectable.sort());
});

test.each(
  BIOME_GENERATION_FAMILIES.flatMap((entry) => entry.variants.map(({ key }) => key)).filter(
    (key) => !PLANNED_INTERIOR_BIOMES.includes(key)
  )
)('%s can plan Hearthfold scenery with landmarks enabled', (biomeKey) => {
  const engine = new TerrainEngine(25, 25);
  const options = normalizeBiomeGenerationChoices(biomeKey, {
    variant: biomeKey,
    assetPack: 'hearthfold',
  });
  delete options.canvasScale;
  const first = engine.planBiomeGeneration(biomeKey, { ...options, seed: 42, structures: true });
  const repeat = engine.planBiomeGeneration(biomeKey, { ...options, seed: 42, structures: true });
  expect(first).toEqual(repeat);
  expect(first.geometry.volumes).toBeDefined();
  for (const { placeableId } of first.placements)
    expect(isAssetAllowedInBiome(placeableId, biomeKey)).toBe(true);
});

test.each(temporarilyHidden)(
  '%s is unavailable in generation choices while existing saves remain supported',
  (biomeKey, family) => {
    expect(ALL_BIOMES.some(({ key }) => key === biomeKey)).toBe(true);
    expect(getBiomeGenerationVariant(biomeKey)).toBeNull();
    expect(() => normalizeBiomeGenerationChoices(family, { variant: biomeKey })).toThrow(
      /valid terrain variant/i
    );
    expect(getBiomeAssetPolicy(biomeKey).familyKey).toBe(family);
    const engine = new TerrainEngine(10, 10);
    const saved = engine.save();
    saved.biomeKey = biomeKey;
    saved.heights[1][1] = -2;
    saved.generationRecipe = { version: 1, biomeKey, values: { relief: 1 } };
    engine.load(saved);
    expect(engine.save()).toEqual(saved);
  }
);

test.each(['glacier', 'bloodMarsh', 'obsidianPlain', 'astralPlateau'])(
  '%s remains selectable for recoloring',
  (biomeKey) => {
    expect(getBiomeGenerationVariant(biomeKey)).not.toBeNull();
  }
);

test.each([
  ['saltFlats', 'desert'],
  ['packIce', 'frozen'],
  ['geyserBasin', 'highlands'],
  ['coralReef', 'water'],
  ['petrifiedForest', 'forest'],
  ['bambooThicket', 'forest'],
])(
  '%s is unavailable for new generation but remains readable in saved maps',
  (biomeKey, family) => {
    expect(ALL_BIOMES).toHaveLength(53);
    expect(ALL_BIOMES.some(({ key }) => key === biomeKey)).toBe(false);
    expect(getBiomeGenerationFamily(biomeKey)).toBeNull();
    expect(() => normalizeBiomeGenerationChoices(biomeKey, { variant: biomeKey })).toThrow(
      /valid biome family/i
    );
    const engine = new TerrainEngine(10, 10);
    expect(() => engine.planBiomeGeneration(biomeKey, { seed: 42 })).toThrow(/supported biome/i);
    expect(() => generateBiomeElevationField(biomeKey, 10, 10, { seed: 42 })).toThrow(
      /supported biome/i
    );
    const saved = engine.save();
    saved.biomeKey = biomeKey;
    saved.heights[1][1] = 2;
    if (biomeKey === 'saltFlats')
      saved.generationRecipe = {
        version: 1,
        biomeKey,
        values: { relief: 1, saltFlatReliefVersion: 1 },
      };
    engine.load(saved);
    expect(engine.save()).toEqual(saved);
    expect(getBiomeAssetPolicy(biomeKey).familyKey).toBe(family);
    if (biomeKey === 'saltFlats') {
      const invalid = JSON.parse(JSON.stringify(saved));
      invalid.generationRecipe.values.saltFlatReliefVersion = 2;
      expect(() => engine.load(invalid)).toThrow(/generation recipe/i);
      expect(engine.save()).toEqual(saved);
    }
  }
);

test('saved legacy biome keys resolve to their family and normalize valid choices', () => {
  expect(getBiomeGenerationFamily('crystalSpires').key).toBe('underground');
  expect(
    normalizeBiomeGenerationChoices('castle', {
      variant: 'ruinedCastle',
      footprint: 'expansive',
      layout: 'citadel',
      outskirts: 'none',
      density: 'sparse',
    })
  ).toEqual({
    biomeKey: 'ruinedCastle',
    canvasScale: 1.4,
    layoutFamily: 'citadel',
    outerWards: false,
    densityMultiplier: 0.55,
  });
});

test('Dungeon is an Underground variant, but does not use natural-cavern entrance options', () => {
  expect(getBiomeGenerationFamily('dungeon').key).toBe('underground');
  expect(CAVERN_BIOME_KEYS).not.toContain('dungeon');
  expect(normalizeBiomeGenerationChoices('underground', { variant: 'dungeon' })).toEqual({
    biomeKey: 'dungeon',
    dungeonRoomCount: 6,
  });
});

test('current Hearthfold scenery and density persist in the generation recipe', () => {
  const generation = normalizeBiomeGenerationChoices('desert', {
    variant: 'desertHot',
    assetPack: 'hearthfold',
    density: 'dense',
  });
  expect(generation).toMatchObject({
    biomeKey: 'desertHot',
    assetPack: 'hearthfold',
    densityMultiplier: 1.65,
  });
  const engine = new TerrainEngine(25, 25);
  expect(engine.generateBiomeElevation('desertHot', { ...generation, seed: 42 })).toBe(true);
  const saved = engine.save();
  const restored = new TerrainEngine(25, 25);
  restored.load(saved);
  expect(restored.generationRecipe.values.assetPack).toBe('hearthfold');
});

test.each(['forestTemperate', 'forestConifer'])(
  'Hearthfold scenery for %s is generated and retained in its recipe',
  (biomeKey) => {
    const engine = new TerrainEngine(25, 25);
    const plan = engine.planBiomeGeneration(biomeKey, {
      seed: 42,
      assetPack: 'hearthfold',
      structures: false,
    });
    expect(plan.placements.length).toBeGreaterThan(0);
    expect(plan.placements.every(({ modelKey }) => modelKey?.startsWith('hearthfold-'))).toBe(true);
    expect(engine.generateBiomeElevation(biomeKey, { seed: 42, assetPack: 'hearthfold' })).toBe(
      true
    );
    const restored = new TerrainEngine(25, 25);
    restored.load(engine.save());
    expect(restored.generationRecipe.values.assetPack).toBe('hearthfold');
  }
);

test.each(['unknown', 'constructor', 'toString', '__proto__'])(
  'an invalid scenery source %s is rejected explicitly',
  (assetPack) => {
    const engine = new TerrainEngine(25, 25);
    expect(() => engine.planBiomeGeneration('forestTemperate', { seed: 42, assetPack })).toThrow(
      /unavailable/i
    );
  }
);

test('current Hearthfold Conifer Forest generates its distinct conifer scenery', () => {
  for (const seed of [7, 42]) {
    const engine = new TerrainEngine(25, 25);
    const options = { seed, structures: false };
    const hearthfold = engine.planBiomeGeneration('forestConifer', {
      ...options,
      assetPack: 'hearthfold',
    });
    expect(hearthfold.placements.every(({ modelKey }) => modelKey?.startsWith('hearthfold-'))).toBe(
      true
    );
    expect(hearthfold.placements.some(({ modelKey }) => /^hearthfold-pine-/.test(modelKey))).toBe(
      true
    );
    expect(hearthfold.placements.some(({ modelKey }) => /^hearthfold-spruce-/.test(modelKey))).toBe(
      true
    );
    expect(
      hearthfold.placements.some(({ modelKey }) =>
        /^hearthfold-(oak|birch|maple|willow)-/.test(modelKey)
      )
    ).toBe(false);
    expect(
      engine.planBiomeGeneration('forestConifer', { ...options, assetPack: 'hearthfold' })
    ).toEqual(hearthfold);
  }
});

test.each([
  ['grassland', /grass|bush|oak|birch/],
  ['hills', /pine|oak|birch|boulder/],
  ['savanna', /grass|bush|oak|boulder/],
  ['steppe', /grass|dead|boulder/],
  ['tundra', /snow-fir|flat-rock|boulder/],
  ['mountain', /pine|spruce|cypress|boulder/],
  ['alpine', /snow-fir|flat-rock|boulder/],
  ['screeSlope', /flat-rock|boulder/],
  ['cedarHighlands', /cypress|pine|spruce|boulder/],
  ['swamp', /willow|dead|reeds|cattail|mushroom/],
  ['wetlands', /willow|dead|reeds|cattail|mushroom/],
  ['floodplain', /willow|oak|reeds|cattail/],
  ['bloodMarsh', /willow|dead|reeds|cattail|mushroom/],
  ['riverLake', /willow|oak|reeds|cattail/],
  ['deadForest', /dead/],
  ['orchard', /fruit/],
  ['mysticGrove', /ancient|blossom|mushroom|flower/],
  ['feywildBloom', /blossom|flower/],
  ['shadowfellForest', /dead|pine/],
  ['ashWastes', /dead|flat-rock|boulder/],
  ['wasteland', /dead|flat-rock|boulder/],
  ['desertHot', /dune-grass|flat-rock|thorn/],
  ['desertCold', /dead|flat-rock|thorn/],
  ['sandDunes', /dune-grass|flat-rock/],
  ['oasis', /palm|reeds|dune-grass/],
  ['thornscrub', /thorn|dead|flat-rock/],
  ['glacier', /flat-rock|boulder/],
  ['coast', /palm|beach-rock|dune-grass/],
  ['ocean', /seaweed/],
  ['obsidianPlain', /flat-rock|scorched/],
  ['astralPlateau', /crystal|obelisk|flat-rock/],
  ['arcaneLeyNexus', /crystal|obelisk/],
  ['graveyard', /gravestone|dead/],
  ['town', /oak|birch|bush|flower/],
  ['city', /oak|birch|bush/],
  ['castle', /oak|birch|grass/],
  ['cliffsideCastle', /pine|spruce|flat-rock/],
  ['mountainCastle', /pine|snow-fir|flat-rock/],
  ['ruinedTown', /dead|thorn|boulder/],
  ['ruinedUrban', /dead|thorn|scorched/],
  ['ruinedCastle', /dead|thorn|scorched/],
])('%s has biome-appropriate Hearthfold scenery', (biomeKey, signature) => {
  const engine = new TerrainEngine(25, 25);
  const preview = engine.planBiomeGeneration(biomeKey, {
    ...normalizeBiomeGenerationChoices(biomeKey, { variant: biomeKey, assetPack: 'hearthfold' }),
    seed: 42,
    structures: false,
  });
  expect(preview.placements.length).toBeGreaterThan(0);
  expect(preview.placements.every(({ modelKey }) => modelKey?.startsWith('hearthfold-'))).toBe(
    true
  );
  expect(preview.placements.some(({ modelKey }) => signature.test(modelKey))).toBe(true);
});

test.each([
  ['graveyard', /^hearthfold-gravestone-/],
  ['arcaneLeyNexus', /^hearthfold-rune-obelisk-/],
])('%s can generate its Hearthfold landmark props', (biomeKey, signature) => {
  const engine = new TerrainEngine(25, 25);
  const plan = engine.planBiomeGeneration(biomeKey, {
    ...normalizeBiomeGenerationChoices(biomeKey, { variant: biomeKey, assetPack: 'hearthfold' }),
    seed: 42,
    structures: false,
  });
  expect(
    plan.placements.some(({ modelKey, type }) => type === 'plant' && signature.test(modelKey))
  ).toBe(true);
});

test.each([
  ['grassland', { relief: -1 }, /saved terrain relief/i],
  ['crystalFields', { densityMultiplier: -1 }, /saved asset density/i],
])('invalid saved settings for %s fail explicitly', (biomeKey, values, message) => {
  expect(() =>
    normalizeBiomeGenerationChoices(
      biomeKey,
      { variant: biomeKey },
      { version: 1, biomeKey, values }
    )
  ).toThrow(message);
});

test('invalid or unrecognized family choices fail explicitly', () => {
  expect(() => normalizeBiomeGenerationChoices('not-a-family', {})).toThrow(/family/i);
  expect(() => normalizeBiomeGenerationChoices('forest', { variant: 'castle' })).toThrow(
    /variant/i
  );
});
