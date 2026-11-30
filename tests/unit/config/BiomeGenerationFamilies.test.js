import { ALL_BIOMES, CAVERN_BIOME_KEYS } from '../../../src/config/biome/BiomeConstants.js';
import {
  BIOME_GENERATION_FAMILIES,
  getBiomeGenerationFamily,
  getBiomeGenerationVariant,
  normalizeBiomeGenerationChoices,
} from '../../../src/config/biome/BiomeGenerationFamilies.js';
import { getBiomeSceneryAsset } from '../../../src/config/assets/BiomeSceneryAssets.js';
import { HEARTHFOLD_GENERATION_BIOMES } from '../../../src/config/assets/HearthfoldAssets.js';
import {
  getBiomeAssetPolicy,
  isAssetAllowedInBiome,
} from '../../../src/config/assets/BiomeAssetMatrix.js';
import { TerrainEngine } from '../../../src/terrain/TerrainEngine.js';
import { generateBiomeElevationField } from '../../../src/terrain/generation/BiomeElevationGenerator.js';
import { TerrainGeometry } from '../../../src/terrain/TerrainGeometry.js';
import { buildSurfaceRange, getSurfaceRoute } from '../../../src/terrain/SurfaceNavigation.js';
import { expandHearthfoldWallStoreys } from '../../../src/terrain/flora/BiomePopulation.js';
import {
  cavernRecipeEntrances,
  cavernRecipeRoutes,
} from '../../../src/terrain/generation/CavernInteriors.js';
import {
  hearthfoldCaveWallCoverage,
  isHearthfoldCaveWallTile,
} from '../../../src/scene/terrain/HearthfoldCaveWalls.js';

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

test.each(BIOME_GENERATION_FAMILIES.flatMap((entry) => entry.variants.map(({ key }) => key)))(
  '%s can plan Hearthfold scenery with landmarks enabled',
  (biomeKey) => {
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
  }
);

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

test('Hearthfold fortress cladding leaves gates and wall stairs on their physical geometry', () => {
  const engine = new TerrainEngine(50, 50);
  const plan = engine.planBiomeGeneration('castle', {
    seed: 42,
    structures: true,
    assetPack: 'hearthfold',
  });
  const walls = plan.geometry.structures.filter(({ kind }) => kind === 'wall');
  expect(
    walls.some(
      ({ appearance, opening, wallStairs, ruined }) =>
        !opening &&
        !wallStairs &&
        !ruined &&
        appearance?.facadeModelKey === 'hearthfold-mod-wall-stone'
    )
  ).toBe(true);
  expect(
    walls
      .filter(({ opening, wallStairs, ruined }) => opening || wallStairs || ruined)
      .every(({ appearance }) => appearance?.facadeModelKey !== 'hearthfold-mod-wall-stone')
  ).toBe(true);
});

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

test('protected scenery is an explicit, saved biome choice with validated density', () => {
  const generation = normalizeBiomeGenerationChoices('desert', {
    variant: 'desertHot',
    assetPack: 'pure-poly',
    density: 'dense',
  });
  expect(generation).toMatchObject({
    biomeKey: 'desertHot',
    assetPack: 'pure-poly',
    densityMultiplier: 1.65,
  });
  const engine = new TerrainEngine(25, 25);
  expect(engine.generateBiomeElevation('desertHot', { ...generation, seed: 42 })).toBe(true);
  const saved = engine.save();
  const restored = new TerrainEngine(25, 25);
  restored.load(saved);
  expect(restored.generationRecipe.values.assetPack).toBe('pure-poly');
  expect(() => engine.planBiomeGeneration('dungeon', { seed: 42, assetPack: 'pure-poly' })).toThrow(
    /unavailable/i
  );
});

test.each(['forestTemperate', 'forestConifer', 'cavern'])(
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

test('the Hearthfold forest retains the existing density while replacing its scenery', () => {
  const engine = new TerrainEngine(25, 25);
  const standard = engine.planBiomeGeneration('forestTemperate', {
    seed: 42,
    structures: false,
  });
  const hearthfold = engine.planBiomeGeneration('forestTemperate', {
    seed: 42,
    structures: false,
    assetPack: 'hearthfold',
  });
  expect(hearthfold.heights).toEqual(standard.heights);
  expect(hearthfold.placements).toHaveLength(standard.placements.length);
  expect(hearthfold.placements.every(({ modelKey }) => modelKey?.startsWith('hearthfold-'))).toBe(
    true
  );
});

test('Hearthfold Conifer Forest retains its terrain and density with distinct conifer scenery', () => {
  for (const seed of [7, 42]) {
    const engine = new TerrainEngine(25, 25);
    const options = { seed, structures: false };
    const standard = engine.planBiomeGeneration('forestConifer', options);
    const hearthfold = engine.planBiomeGeneration('forestConifer', {
      ...options,
      assetPack: 'hearthfold',
    });
    expect(hearthfold.heights).toEqual(standard.heights);
    expect(hearthfold.placements).toHaveLength(standard.placements.length);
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
  ['fungalGrove', /mushroom/],
  ['crystalFields', /crystal/],
  ['crystalSpires', /crystal/],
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
  const standard = engine.planBiomeGeneration(biomeKey, {
    ...normalizeBiomeGenerationChoices(biomeKey, { variant: biomeKey, assetPack: 'standard' }),
    seed: 42,
    structures: false,
  });
  const preview = engine.planBiomeGeneration(biomeKey, {
    ...normalizeBiomeGenerationChoices(biomeKey, { variant: biomeKey, assetPack: 'hearthfold' }),
    seed: 42,
    structures: false,
  });
  if (!CAVERN_BIOME_KEYS.includes(biomeKey)) expect(preview.heights).toEqual(standard.heights);
  expect(preview.placements.length).toBeGreaterThan(0);
  expect(preview.placements.every(({ modelKey }) => modelKey?.startsWith('hearthfold-'))).toBe(
    true
  );
  expect(preview.placements.some(({ modelKey }) => signature.test(modelKey))).toBe(true);
});

test('Hearthfold Dungeon wall modules preserve the original physical layout and openings', () => {
  const engine = new TerrainEngine(25, 25);
  const standard = engine.planBiomeGeneration('dungeon', { seed: 42, structures: true });
  const preview = engine.planBiomeGeneration('dungeon', {
    seed: 42,
    structures: true,
    assetPack: 'hearthfold',
  });
  expect(preview.heights).toEqual(standard.heights);
  expect(preview.geometry.volumes).toEqual(standard.geometry.volumes);
  const walls = preview.geometry.structures.filter(({ kind }) => kind === 'wall');
  expect(walls.length).toBeGreaterThan(0);
  expect(
    walls.every(({ appearance }) => appearance.facadeModelKey === 'hearthfold-dungeon-wall')
  ).toBe(true);
  expect(walls.some(({ opening }) => opening)).toBe(true);
  expect(preview.placements.some(({ modelKey }) => modelKey === 'hearthfold-dungeon-torch')).toBe(
    true
  );
  expect(preview.placements.some(({ modelKey }) => modelKey === 'source-dungeon-torch')).toBe(
    false
  );
  expect(
    preview.placements.some(({ modelKey }) => /^hearthfold-dungeon-floor/.test(modelKey))
  ).toBe(true);
  const floorCells = new Set();
  for (const { modelKey, gridX, gridY } of preview.placements) {
    if (!/^hearthfold-dungeon-floor/.test(modelKey)) continue;
    const full = modelKey === 'hearthfold-dungeon-floor';
    for (const [dx, dy] of full
      ? [
          [0, 0],
          [1, 0],
          [0, 1],
          [1, 1],
        ]
      : [[0, 0]])
      floorCells.add(`${gridX + dx}:${gridY + dy}`);
  }
  expect(floorCells.size).toBe(25 * 25);
});

test('Hearthfold Dungeon floor tiles preserve an authored terrain shaft', () => {
  const engine = new TerrainEngine(25, 25);
  const bounds = { min: { x: 21, y: -10, z: 21 }, max: { x: 24, y: 1, z: 24 } };
  engine.addVolume(
    { id: 'authored-shaft', source: 'manual', throughTerrain: true, bounds },
    'subtract'
  );
  const preview = engine.planBiomeGeneration('dungeon', {
    seed: 42,
    structures: false,
    assetPack: 'hearthfold',
  });
  expect(preview.geometry.volumes.some(({ id }) => id === 'authored-shaft')).toBe(true);
  const tiles = preview.placements.filter(({ modelKey }) =>
    modelKey?.startsWith('hearthfold-dungeon-floor')
  );
  expect(tiles.length).toBeGreaterThan(0);
  for (const tile of tiles) {
    const size = tile.modelKey === 'hearthfold-dungeon-floor' ? 10 : 5;
    expect(
      tile.gridX * 5 < bounds.max.x &&
        tile.gridX * 5 + size > bounds.min.x &&
        tile.gridY * 5 < bounds.max.z &&
        tile.gridY * 5 + size > bounds.min.z
    ).toBe(false);
  }
});

test.each([
  'town',
  'city',
  'castle',
  'cliffsideCastle',
  'mountainCastle',
  'ruinedTown',
  'ruinedUrban',
  'ruinedCastle',
])('%s Hearthfold buildings retain their physical geometry', (biomeKey) => {
  const engine = new TerrainEngine(25, 25);
  const options = { seed: 42, structures: true };
  const standard = engine.planBiomeGeneration(biomeKey, options);
  const preview = engine.planBiomeGeneration(biomeKey, { ...options, assetPack: 'hearthfold' });
  expect(preview.geometry.volumes).toEqual(standard.geometry.volumes);
  const buildings = preview.geometry.structures.filter(({ kind }) => kind === 'building');
  expect(buildings.length).toBeGreaterThan(0);
  expect(
    buildings.every(({ appearance }) => /^hearthfold-mod-wall-/.test(appearance.facadeModelKey))
  ).toBe(true);
});

test.each([
  ['fungalGrove', /mushroom/],
  ['crystalFields', /crystal/],
  ['crystalSpires', /crystal/],
])('%s retains its signature inside modular Hearthfold caves', (biomeKey, signature) => {
  const engine = new TerrainEngine(25, 25);
  const plan = engine.planBiomeGeneration(biomeKey, {
    ...normalizeBiomeGenerationChoices(biomeKey, { variant: biomeKey, assetPack: 'hearthfold' }),
    seed: 42,
    structures: true,
  });
  expect(plan.placements.some(({ modelKey }) => /^hearthfold-cave-floor-/.test(modelKey))).toBe(
    true
  );
  expect(plan.placements.some(({ modelKey }) => /^hearthfold-cave-wall-/.test(modelKey))).toBe(
    true
  );
  expect(plan.placements.some(({ modelKey }) => signature.test(modelKey))).toBe(true);
  expect(plan.placements.every((placement) => placement.biomeKey === biomeKey)).toBe(true);
  engine.generateBiomeElevation(biomeKey, { seed: 42, assetPack: 'hearthfold', structures: true });
  const restored = new TerrainEngine(1, 1);
  restored.load(engine.save());
  expect(restored.save()).toEqual(engine.save());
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

test('Hearthfold cavern floor tiles are deterministic, supported, and span two squares', () => {
  const engine = new TerrainEngine(25, 25);
  const options = { seed: 42, assetPack: 'hearthfold', structures: false };
  const first = engine.planBiomeGeneration('cavern', options);
  const second = engine.planBiomeGeneration('cavern', options);
  const tiles = first.placements.filter(({ modelKey }) =>
    /^hearthfold-cave-floor-[ab]$/.test(modelKey)
  );
  expect(tiles.length).toBeGreaterThan(1);
  expect(first.placements).toEqual(second.placements);
  for (const tile of tiles) {
    expect(tile.gridOffsetX).toBe(0.5);
    expect(tile.gridOffsetY).toBe(0.5);
    const height = first.heights[tile.gridY][tile.gridX];
    expect(height).toBeLessThanOrEqual(-5);
    expect(first.heights[tile.gridY][tile.gridX + 1]).toBe(height);
    expect(first.heights[tile.gridY + 1][tile.gridX]).toBe(height);
    expect(first.heights[tile.gridY + 1][tile.gridX + 1]).toBe(height);
  }
});

test.each([1, 42, 99, 4045510928])(
  'Hearthfold cavern floors leave most of the ground free of modelled stones (seed %i)',
  (seed) => {
    const plan = new TerrainEngine(25, 25).planBiomeGeneration('cavern', {
      seed,
      assetPack: 'hearthfold',
      structures: false,
    });
    const floors = plan.placements.filter(({ modelKey }) =>
      modelKey.startsWith('hearthfold-cave-floor-')
    );
    const area = (tile) => (/-[ns][ew]$/.test(tile.modelKey) ? 1 : 4);
    const total = floors.reduce((sum, tile) => sum + area(tile), 0);
    const clear = floors
      .filter(({ modelKey }) => modelKey.includes('-plain'))
      .reduce((sum, tile) => sum + area(tile), 0);
    expect(clear / total).toBeGreaterThanOrEqual(0.7);
    expect(clear).toBeLessThan(total);
  }
);

test('about half of suitable Hearthfold caves have a raised tier without an automatic ramp', () => {
  let tiers = 0;
  for (let seed = 0; seed < 80; seed++) {
    const plan = new TerrainEngine(25, 25).planBiomeGeneration('cavern', {
      seed,
      assetPack: 'hearthfold',
      structures: true,
    });
    expect(plan.placements.some(({ modelKey }) => modelKey === 'hearthfold-cave-floor-ramp')).toBe(
      false
    );
    expect(
      plan.geometry.volumes.some(({ id }) => id === 'generated-hearthfold-cave-terrace-ramp')
    ).toBe(false);
    if (plan.geometry.volumes.some(({ id }) => id === 'generated-hearthfold-cave-terrace-platform'))
      tiers++;
  }
  expect(tiers).toBeGreaterThanOrEqual(30);
  expect(tiers).toBeLessThanOrEqual(50);
});

test('raised cave tiers vary between freestanding areas and long wall-adjacent ledges', () => {
  let freestanding = 0;
  let wallLedges = 0;
  for (let seed = 0; seed < 80; seed++) {
    const plan = new TerrainEngine(25, 25).planBiomeGeneration('cavern', {
      seed,
      assetPack: 'hearthfold',
      structures: true,
    });
    const platform = plan.geometry.volumes.find(
      ({ id }) => id === 'generated-hearthfold-cave-terrace-platform'
    );
    if (!platform) continue;
    const { min, max } = platform.bounds;
    const left = min.x / 5;
    const right = max.x / 5;
    const top = min.z / 5;
    const bottom = max.z / 5;
    const north = Array.from({ length: right - left }, (_, i) => [left + i, top - 1]);
    const south = Array.from({ length: right - left }, (_, i) => [left + i, bottom]);
    const west = Array.from({ length: bottom - top }, (_, i) => [left - 1, top + i]);
    const east = Array.from({ length: bottom - top }, (_, i) => [right, top + i]);
    const sides = [north, south, west, east];
    const rock = ([x, z]) => (plan.heights[z]?.[x] ?? 10) > -5;
    if (sides.every((side) => side.every((cell) => !rock(cell)))) {
      expect(Math.abs((left + right) / 2 - 12.5)).toBeLessThan(8);
      expect(Math.abs((top + bottom) / 2 - 12.5)).toBeLessThan(8);
      freestanding++;
    }
    if (sides.some((side) => side.length >= 6 && side.every(rock))) wallLedges++;
  }
  expect(freestanding).toBeGreaterThan(5);
  expect(wallLedges).toBeGreaterThan(5);
});

test.each([0, 42, 99])(
  'Hearthfold cave walls vary in depth along the chamber rather than only at corners (seed %i)',
  (seed) => {
    const plan = new TerrainEngine(25, 25).planBiomeGeneration('cavern', {
      seed,
      assetPack: 'hearthfold',
      structures: true,
    });
    const rock = (x, z) => plan.heights[z][x] > -5;
    const insetSides = [
      Array.from({ length: 11 }, (_, i) => rock(i + 7, 1)),
      Array.from({ length: 11 }, (_, i) => rock(i + 7, 22)),
      Array.from({ length: 11 }, (_, i) => rock(1, i + 7)),
      Array.from({ length: 11 }, (_, i) => rock(22, i + 7)),
    ].filter((side) => side.some(Boolean) && side.some((value) => !value));
    expect(insetSides.length).toBeGreaterThanOrEqual(2);
  }
);

test.each([0, 42, 99])(
  'Hearthfold raised tiers have physical support and authored ledges (seed %i)',
  (seed) => {
    const engine = new TerrainEngine(25, 25);
    engine.configureGeometryScale(1.5);
    const plan = engine.planBiomeGeneration('cavern', {
      seed,
      assetPack: 'hearthfold',
      structures: true,
    });
    const platform = plan.geometry.volumes.find(
      ({ id }) => id === 'generated-hearthfold-cave-terrace-platform'
    );
    expect(platform).toBeDefined();
    expect(
      plan.placements.some(({ modelKey }) => modelKey.startsWith('hearthfold-cave-ledge-straight'))
    ).toBe(true);
    expect(
      plan.placements.some(({ modelKey }) => modelKey.startsWith('hearthfold-cave-ledge-corner'))
    ).toBe(true);

    const geometry = new TerrainGeometry({
      widthFeet: 125,
      depthFeet: 125,
      getTerrainHeightFeet: (x, z) => plan.heights[Math.floor(z / 5)][Math.floor(x / 5)] * 1.5,
    });
    geometry.load(plan.geometry);
    const x = (platform.bounds.min.x + platform.bounds.max.x) / 2;
    const z = (platform.bounds.min.z + platform.bounds.max.z) / 2;
    expect(geometry.findSupport(x, z)).toMatchObject({
      id: platform.id,
      heightFeet: -2,
    });
  }
);

test('raised cave ledges cover exposed platform edges without overlapping solid rock', () => {
  const plan = new TerrainEngine(25, 25).planBiomeGeneration('cavern', {
    seed: 42,
    assetPack: 'hearthfold',
    structures: true,
  });
  const platform = plan.geometry.volumes.find(({ id }) => id.endsWith('terrace-platform')).bounds;
  const ledges = plan.placements
    .filter(
      ({ modelKey, heightOffsetLevels }) =>
        modelKey.startsWith('hearthfold-cave-ledge-') && heightOffsetLevels !== undefined
    )
    .map((placement) => ({ ...placement, persistedScale: { x: 1, y: 1, z: 1 } }));
  const coverage = hearthfoldCaveWallCoverage(ledges, 1);
  const inside = (x, z, bounds) =>
    x >= bounds.min.x / 5 && x < bounds.max.x / 5 && z >= bounds.min.z / 5 && z < bounds.max.z / 5;
  for (let z = platform.min.z / 5; z < platform.max.z / 5; z++)
    for (let x = platform.min.x / 5; x < platform.max.x / 5; x++)
      for (const neighbor of [
        { x, z: z - 1, edge: `h:${x}:${z}` },
        { x, z: z + 1, edge: `h:${x}:${z + 1}` },
        { x: x - 1, z, edge: `v:${x}:${z}` },
        { x: x + 1, z, edge: `v:${x + 1}:${z}` },
      ]) {
        if (inside(neighbor.x, neighbor.z, platform)) continue;
        expect(coverage.has(neighbor.edge)).toBe(
          (plan.heights[neighbor.z]?.[neighbor.x] ?? 10) <= -5
        );
      }
});

test.each([0, 7, 42])(
  'four-entrance Hearthfold caves retain clear routes and a playable terrace (seed %i)',
  (seed) => {
    const engine = new TerrainEngine(25, 25);
    engine.configureGeometryScale(1.5);
    const plan = engine.planBiomeGeneration('cavern', {
      seed,
      assetPack: 'hearthfold',
      structures: true,
      cavernExitCount: 4,
    });
    expect(
      plan.geometry.volumes.some(({ id }) => id === 'generated-hearthfold-cave-terrace-platform')
    ).toBe(true);
    const geometry = new TerrainGeometry({
      widthFeet: 125,
      depthFeet: 125,
      getTerrainHeightFeet: (x, z) => plan.heights[Math.floor(z / 5)][Math.floor(x / 5)] * 1.5,
    });
    geometry.load(plan.geometry);
    const routes = cavernRecipeRoutes(plan.cavern, 25, 25, (x, z) => plan.heights[z][x]);
    for (const { cells } of routes)
      for (const { x, z } of cells) {
        const floor = geometry.findSupport(x * 5 + 2.5, z * 5 + 2.5, {
          belowFeet: -12,
          clearanceFeet: 5,
        });
        expect(floor?.heightFeet).toBeCloseTo(-12);
      }
  }
);

test.each([1, 42, 99])(
  'Hearthfold cavern floors cover every playable square without changing its elevation (seed %i)',
  (seed) => {
    const plan = new TerrainEngine(25, 25).planBiomeGeneration('cavern', {
      seed,
      assetPack: 'hearthfold',
      structures: false,
    });
    const coverage = new Map();
    for (const tile of plan.placements.filter(({ modelKey }) =>
      modelKey.startsWith('hearthfold-cave-floor-')
    )) {
      const cells = /-(?:nw|ne|sw|se)$/.test(tile.modelKey)
        ? [[tile.gridX, tile.gridY]]
        : [
            [tile.gridX, tile.gridY],
            [tile.gridX + 1, tile.gridY],
            [tile.gridX, tile.gridY + 1],
            [tile.gridX + 1, tile.gridY + 1],
          ];
      for (const [x, z] of cells) {
        const key = `${x}:${z}`;
        expect(coverage.has(key)).toBe(false);
        coverage.set(key, plan.heights[tile.gridY][tile.gridX]);
      }
    }
    for (let z = 0; z < plan.heights.length; z++)
      for (let x = 0; x < plan.heights[z].length; x++)
        if (plan.heights[z][x] <= -5) expect(coverage.get(`${x}:${z}`)).toBe(plan.heights[z][x]);
  }
);

test('playable cave terraces are limited to the Hearthfold preview', () => {
  const engine = new TerrainEngine(25, 25);
  const options = { seed: 42, structures: true };
  const standard = engine.planBiomeGeneration('cavern', options);
  const tiled = engine.planBiomeGeneration('cavern', { ...options, assetPack: 'hearthfold' });
  expect(standard.geometry.volumes.some(({ id }) => id.includes('hearthfold-cave-terrace'))).toBe(
    false
  );
  expect(tiled.geometry.volumes.some(({ id }) => id.includes('hearthfold-cave-terrace'))).toBe(
    true
  );
  expect(tiled.cavern).toMatchObject(standard.cavern);
  expect(tiled.cavern.entranceWidth).toBe(2);
});

test.each([1, 42, 99])(
  'Hearthfold cave boundaries favor intact kit modules over clipped fragments (seed %i)',
  (seed) => {
    const plan = new TerrainEngine(25, 25).planBiomeGeneration('cavern', {
      seed,
      assetPack: 'hearthfold',
      structures: true,
    });
    const walls = plan.placements.filter(
      ({ modelKey }) =>
        modelKey.startsWith('hearthfold-cave-wall-') && isHearthfoldCaveWallTile(modelKey)
    );
    const intact = walls.filter(
      ({ modelKey }) => modelKey.endsWith('-full') || modelKey.includes('-corner-')
    );
    expect(intact.length / walls.length).toBeGreaterThanOrEqual(0.7);
  }
);

test('cave wall tiers use authored ledges instead of distorting the source walls', () => {
  const plan = new TerrainEngine(25, 25).planBiomeGeneration('cavern', {
    seed: 42,
    assetPack: 'hearthfold',
    structures: true,
  });
  const walls = expandHearthfoldWallStoreys(plan.placements, {
    tileWorldSize: 1,
    elevationUnit: 0.3,
    getHeight: (x, z) => plan.heights[z][x],
  }).filter(({ wallBaseLevel }) => wallBaseLevel !== undefined);
  expect(walls.some(({ modelKey }) => modelKey === 'hearthfold-cave-ledge-straight-full')).toBe(
    true
  );
  expect(walls.some(({ modelKey }) => modelKey.includes('-recess-'))).toBe(false);
  expect(walls.some(({ modelKey }) => modelKey.includes('-relief-'))).toBe(false);
});

test('new cave wall courses keep adjacent authored modules on their shared seam', () => {
  const plan = new TerrainEngine(25, 25).planBiomeGeneration('cavern', {
    seed: 2456572080,
    assetPack: 'hearthfold',
    structures: true,
  });
  const walls = expandHearthfoldWallStoreys(plan.placements, {
    tileWorldSize: 1,
    elevationUnit: 0.3,
    getHeight: (x, z) => plan.heights[z][x],
  }).filter(({ wallBaseLevel }) => wallBaseLevel !== undefined);
  expect(walls.some(({ modelKey }) => modelKey.includes('opening'))).toBe(true);
  for (const { modelKey } of walls) {
    const asset = getBiomeSceneryAsset(modelKey);
    expect(asset.meshOffsetZ ?? asset.pivotOffsetZ ?? 0).toBe(0);
    if (asset.geometrySource) {
      const source = getBiomeSceneryAsset(asset.geometrySource);
      expect(source?.pivotOffsetZ ?? 0).toBe(0);
    }
  }
});

test('Hearthfold cavern uses varied wall tiles without filling its entrances', () => {
  const engine = new TerrainEngine(25, 25);
  const plan = engine.planBiomeGeneration('cavern', {
    seed: 42,
    assetPack: 'hearthfold',
    structures: true,
  });
  const walls = plan.placements.filter(({ modelKey }) =>
    /^hearthfold-cave-wall-[ab]-(full|left|right)$/.test(modelKey)
  );
  expect(walls.length).toBeGreaterThan(1);
  expect(new Set(walls.map(({ modelKey }) => modelKey.split('-')[3])).size).toBe(2);
  const entrances = new Set(
    cavernRecipeEntrances(plan.cavern, 25, 25).map(({ x, z }) => `${x}:${z}`)
  );
  expect(entrances.size).toBeGreaterThan(0);
  for (const wall of walls) {
    expect([1, 2]).toContain(wall.tileSpan);
    expect(wall.wallHeightLevels).toBeGreaterThan(0);
    expect(Number.isFinite(wall.angleRadians)).toBe(true);
  }
});

test('classic Hearthfold cave exits use the authored wall opening without sealing the routes', () => {
  const plan = new TerrainEngine(25, 25).planBiomeGeneration('cavern', {
    seed: 42,
    assetPack: 'hearthfold',
    structures: true,
  });
  const openings = plan.placements.filter(
    ({ modelKey }) => modelKey === 'hearthfold-cave-wall-opening-aligned'
  );
  expect(openings).toHaveLength(plan.cavern.exits.length);
  for (const opening of openings)
    expect(plan.heights[opening.gridY][opening.gridX]).toBeLessThanOrEqual(-5);
  const expanded = expandHearthfoldWallStoreys(plan.placements, {
    tileWorldSize: 1,
    elevationUnit: 0.3,
    getHeight: (x, z) => plan.heights[z][x],
  });
  for (const opening of openings) {
    const caps = expanded.filter(
      (tile) =>
        tile.modelKey === 'hearthfold-cave-wall-opening-aligned-cap' &&
        tile.gridX === opening.gridX &&
        tile.gridY === opening.gridY
    );
    expect(caps.length).toBeGreaterThan(0);
    expect(caps.every(({ heightOffset }) => heightOffset > 0)).toBe(true);
  }
});

test('authored cave openings align with a two-square passage and its adjoining wall modules', () => {
  const plan = new TerrainEngine(25, 25).planBiomeGeneration('cavern', {
    seed: 42,
    assetPack: 'hearthfold',
    structures: true,
    cavernExitCount: 4,
  });
  const openings = plan.placements.filter(
    ({ modelKey }) => modelKey === 'hearthfold-cave-wall-opening-aligned'
  );
  const coverage = hearthfoldCaveWallCoverage(
    plan.placements
      .filter(({ modelKey }) => isHearthfoldCaveWallTile(modelKey))
      .map((wall) => ({ ...wall, persistedScale: { x: 1, y: 1, z: 1 } })),
    1
  );
  const entrances = cavernRecipeEntrances(plan.cavern, 25, 25);
  for (const opening of openings) {
    const side = [
      [0, 'north'],
      [Math.PI / 2, 'west'],
      [-Math.PI / 2, 'east'],
      [Math.PI, 'south'],
    ].find(([angle]) => angle === opening.angleRadians)[1];
    const horizontal = side === 'north' || side === 'south';
    const edgeCells = entrances.filter(({ x, z }) =>
      side === 'north'
        ? z === 0
        : side === 'south'
          ? z === 24
          : side === 'west'
            ? x === 0
            : x === 24
    );
    expect(edgeCells).toHaveLength(2);
    const start = Math.min(...edgeCells.map((cell) => (horizontal ? cell.x : cell.z)));
    const center = horizontal
      ? opening.gridX + 0.5 + opening.gridOffsetX
      : opening.gridY + 0.5 + opening.gridOffsetY;
    const line = horizontal
      ? opening.gridY + 0.5 + opening.gridOffsetY
      : opening.gridX + 0.5 + opening.gridOffsetX;
    expect(center).toBe(start + 1);
    expect(line).toBe(side === 'north' || side === 'west' ? 1 : 23);
    expect(coverage.has(horizontal ? `h:${start - 1}:${line}` : `v:${line}:${start - 1}`)).toBe(
      true
    );
    expect(coverage.has(horizontal ? `h:${start + 2}:${line}` : `v:${line}:${start + 2}`)).toBe(
      true
    );
  }
});

test('authored cave entrances have physical jambs and a lintel while remaining traversable', () => {
  const engine = new TerrainEngine(25, 25);
  engine.configureGeometryScale(1.5);
  const plan = engine.planBiomeGeneration('cavern', {
    seed: 42,
    assetPack: 'hearthfold',
    structures: true,
    cavernExitCount: 4,
  });
  const geometry = new TerrainGeometry({
    widthFeet: 125,
    depthFeet: 125,
    getTerrainHeightFeet: (x, z) => plan.heights[Math.floor(z / 5)][Math.floor(x / 5)] * 1.5,
  });
  geometry.load(plan.geometry);
  const floor = -12;
  for (const [centerX, centerZ, jambX, jambZ] of [
    [65, 2.5, 60.5, 2.5],
    [65, 122.5, 60.5, 122.5],
    [2.5, 65, 2.5, 60.5],
    [122.5, 65, 122.5, 60.5],
  ]) {
    const body = (x, z, bottom, top) => ({
      min: { x: x - 0.25, y: bottom, z: z - 0.25 },
      max: { x: x + 0.25, y: top, z: z + 0.25 },
    });
    expect(geometry.isSpaceClear(body(centerX, centerZ, floor + 0.1, floor + 5))).toBe(true);
    expect(geometry.isSpaceClear(body(jambX, jambZ, floor + 0.1, floor + 5))).toBe(false);
    expect(geometry.isSpaceClear(body(centerX, centerZ, floor + 8, floor + 9))).toBe(false);
  }
  const range = buildSurfaceRange({
    geometry,
    start: { gridX: 12, gridY: 12, heightFeet: floor },
    speedFeet: 300,
  });
  for (const [x, z] of [
    [12, 0],
    [24, 12],
    [12, 24],
    [0, 12],
  ])
    expect(getSurfaceRoute(range, x, z, { heightFeet: floor })).not.toBeNull();
});

test.each([1, 42, 99])(
  'joined cave modules cover distinct physical wall edges (seed %i)',
  (seed) => {
    const plan = new TerrainEngine(25, 25).planBiomeGeneration('cavern', {
      seed,
      assetPack: 'hearthfold',
      structures: true,
    });
    const walls = plan.placements.filter(
      ({ modelKey }) =>
        modelKey.startsWith('hearthfold-cave-wall-') && isHearthfoldCaveWallTile(modelKey)
    );
    const seen = new Set();
    const inside = (x, z) => (plan.heights[z]?.[x] ?? 10) <= -5;
    for (const wall of walls) {
      const edges = hearthfoldCaveWallCoverage(
        [{ ...wall, persistedScale: { x: 1, y: 1, z: 1 } }],
        1
      );
      expect(edges.size).toBeGreaterThan(0);
      for (const edge of edges) {
        expect(seen.has(edge)).toBe(false);
        seen.add(edge);
        const [axis, x, z] = edge.split(':');
        const gx = Number(x);
        const gz = Number(z);
        expect(
          axis === 'h'
            ? inside(gx, gz - 1) !== inside(gx, gz)
            : inside(gx - 1, gz) !== inside(gx, gz)
        ).toBe(true);
      }
    }
  }
);

test.each([1, 42, 99, 1597056997])(
  'cave walls remain covered beside routes without closing entrance mouths (seed %i)',
  (seed) => {
    const plan = new TerrainEngine(25, 25).planBiomeGeneration('cavern', {
      seed,
      assetPack: 'hearthfold',
      structures: true,
    });
    const walls = plan.placements
      .filter(
        ({ modelKey }) =>
          modelKey.startsWith('hearthfold-cave-wall-') && isHearthfoldCaveWallTile(modelKey)
      )
      .map((wall) => ({ ...wall, persistedScale: { x: 1, y: 1, z: 1 } }));
    const coverage = hearthfoldCaveWallCoverage(walls, 1);
    const entrances = new Set(
      cavernRecipeEntrances(plan.cavern, 25, 25).map(({ x, z }) => `${x}:${z}`)
    );
    const inside = (x, z) => (plan.heights[z]?.[x] ?? 10) <= -5;
    for (let z = 0; z < 25; z++)
      for (let x = 0; x < 25; x++) {
        if (!inside(x, z)) continue;
        const sides = [
          { side: 'north', x: x, z: z - 1, key: `h:${x}:${z}` },
          { side: 'south', x: x, z: z + 1, key: `h:${x}:${z + 1}` },
          { side: 'west', x: x - 1, z: z, key: `v:${x}:${z}` },
          { side: 'east', x: x + 1, z: z, key: `v:${x + 1}:${z}` },
        ];
        for (const neighbor of sides) {
          if (inside(neighbor.x, neighbor.z)) continue;
          const outside = neighbor.x < 0 || neighbor.z < 0 || neighbor.x >= 25 || neighbor.z >= 25;
          const mouth =
            outside && entrances.has(`${x}:${z}`) && plan.cavern.exits.includes(neighbor.side);
          expect(coverage.has(neighbor.key)).toBe(!mouth);
        }
      }
  }
);

test('Hearthfold cavern corners turn toward the corresponding room or rock quadrant', () => {
  const plan = new TerrainEngine(25, 25).planBiomeGeneration('cavern', {
    seed: 42,
    assetPack: 'hearthfold',
    structures: true,
  });
  const corners = plan.placements.filter(({ modelKey }) =>
    /^hearthfold-cave-wall-corner-(inner|outer)$/.test(modelKey)
  );
  expect(corners.length).toBeGreaterThan(0);
  for (const corner of corners) {
    const vertexX = corner.gridX + 0.5 + corner.gridOffsetX;
    const vertexZ = corner.gridY + 0.5 + corner.gridOffsetY;
    expect(Number.isInteger(vertexX) && Number.isInteger(vertexZ)).toBe(true);
    const quadrants = [
      { dx: -1, dz: -1, x: vertexX - 1, z: vertexZ - 1 },
      { dx: 1, dz: -1, x: vertexX, z: vertexZ - 1 },
      { dx: -1, dz: 1, x: vertexX - 1, z: vertexZ },
      { dx: 1, dz: 1, x: vertexX, z: vertexZ },
    ];
    const open = quadrants.filter(({ x, z }) => (plan.heights[z]?.[x] ?? 10) <= -5);
    const inner = corner.modelKey.endsWith('-inner');
    expect(open).toHaveLength(inner ? 1 : 3);
    const expected = inner ? open[0] : quadrants.find((quadrant) => !open.includes(quadrant));
    const [x, z] = inner ? [-1, 1] : [1, -1];
    const turns = Math.round(corner.angleRadians / (Math.PI / 2)) % 4;
    const rotated = [
      [x, z],
      [z, -x],
      [-x, -z],
      [-z, x],
    ][turns];
    expect(rotated).toEqual([expected.dx, expected.dz]);
  }
});

test('the structural cave preview keeps scattered floor stones but defers large decorations', () => {
  const plan = new TerrainEngine(25, 25).planBiomeGeneration('cavern', {
    seed: 42,
    assetPack: 'hearthfold',
    structures: true,
  });
  expect(
    plan.placements.some(({ modelKey }) => /^hearthfold-cave-floor-[ab]$/.test(modelKey))
  ).toBe(true);
  const decorations = plan.placements.filter(({ modelKey }) =>
    /^hearthfold-(?:cave-column|boulder|mushroom)/.test(modelKey)
  );
  expect(decorations).toEqual([]);
});

test.each(['desertHot', 'crystalFields', 'ocean'])(
  '%s generates no density-controlled assets at either setting',
  (biomeKey) => {
    const engine = new TerrainEngine(25, 25);
    for (const seed of [1, 42]) {
      const sparse = engine.planBiomeGeneration(biomeKey, { seed, densityMultiplier: 0.55 });
      const dense = engine.planBiomeGeneration(biomeKey, { seed, densityMultiplier: 1.65 });
      expect(sparse.placements).toEqual([]);
      expect(dense.placements).toEqual(sparse.placements);
      expect(dense.heights).toEqual(sparse.heights);
    }
  }
);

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
