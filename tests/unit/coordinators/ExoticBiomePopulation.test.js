import { TerrainEngine } from '../../../src/terrain/TerrainEngine.js';
import { normalizeBiomeGenerationChoices } from '../../../src/config/biome/BiomeGenerationFamilies.js';

test.each([
  ['desertHot', 25, [1, 42, 99]],
  ['sandDunes', 25, [1, 42, 99]],
  ['grassland', 25, [1, 42, 99]],
  ['screeSlope', 12, [2]],
])('%s current Hearthfold density increases planned scenery', (biomeKey, size, seeds) => {
  const engine = new TerrainEngine(size, size);
  for (const seed of seeds) {
    const generate = (density) =>
      engine.planBiomeGeneration(biomeKey, {
        ...normalizeBiomeGenerationChoices(biomeKey, {
          variant: biomeKey,
          assetPack: 'hearthfold',
          density,
          ...(biomeKey === 'screeSlope' ? { relief: 'gentle' } : {}),
        }),
        seed,
        structures: false,
      });
    const sparse = generate('sparse');
    const dense = generate('dense');
    expect(dense.placements.length).toBeGreaterThan(sparse.placements.length);
    expect(dense.placements.every(({ modelKey }) => modelKey.startsWith('hearthfold-'))).toBe(true);
    if (biomeKey === 'screeSlope')
      expect(dense.placements.some(({ gridX, gridY }) => dense.heights[gridY][gridX] < 0)).toBe(
        true
      );
  }
});
