import { CAVERN_BIOME_KEYS } from '../../../src/config/biome/BiomeConstants.js';
import { TerrainEngine } from '../../../src/terrain/TerrainEngine.js';
import { TERRAIN_CONFIG } from '../../../src/config/terrain/TerrainConstants.js';
import {
  createCavernInterior,
  naturalCavernRoutes,
  sculptCavernPassage,
} from '../../../src/terrain/generation/CavernInteriors.js';

test.each(CAVERN_BIOME_KEYS)(
  '%s keeps elevation-based cave floors and walls without procedural formations',
  (key) => {
    const engine = new TerrainEngine(25, 25);
    engine.configureGeometryScale(1.5);
    engine.generateBiomeElevation(key, { seed: 42 });
    expect(engine.cavern).toMatchObject({ version: 7, kind: 'main' });
    expect(engine.geometry.getStructures()).toEqual([]);
    expect(engine.geometry.save().volumes).toEqual([]);
    expect(engine.geometry.save().floorFootprints).toBeUndefined();
    const heights = engine.save().heights;
    expect(heights[12][12]).toBe(-8);
    expect(Math.min(...heights.flat())).toBeGreaterThanOrEqual(TERRAIN_CONFIG.MIN_HEIGHT);
    expect(Math.max(...heights.flat())).toBeLessThanOrEqual(TERRAIN_CONFIG.MAX_HEIGHT);
    const rim = [
      ...heights[0],
      ...heights[24],
      ...heights.map((row) => row[0]),
      ...heights.map((row) => row[24]),
    ];
    expect((Math.max(...rim) - heights[12][12]) * 1.5).toBeGreaterThanOrEqual(25);
    expect(heights.flat().filter((height) => height <= -5).length).toBeGreaterThan(250);
  }
);

test('elevation caverns remain deterministic, editable with the ordinary brush, undoable and persistent', () => {
  const engine = new TerrainEngine(25, 25);
  engine.configureGeometryScale(1.5);
  engine.generateBiomeElevation('cavern', { seed: 42 });
  const original = engine.save();
  engine.generateBiomeElevation('cavern', { seed: 42 });
  expect(engine.save()).toEqual(original);
  engine.setBrushSize(1);
  engine.setTool('raise');
  engine.beginBrushStroke(12, 12);
  engine.commitBrushStroke();
  expect(
    engine.geometry.findSupport(62.5, 62.5, { belowFeet: -10, clearanceFeet: 5 }).heightFeet
  ).toBe(-10.5);
  engine.undo();
  expect(engine.getHeightAt(12, 12)).toBe(-8);
  engine.setTool('lower');
  engine.beginBrushStroke(12, 12);
  engine.commitBrushStroke();
  expect(
    engine.geometry.findSupport(62.5, 62.5, { belowFeet: -12, clearanceFeet: 5 }).heightFeet
  ).toBe(-13.5);
  const saved = engine.save(),
    restored = new TerrainEngine(25, 25);
  restored.configureGeometryScale(1.5);
  restored.load(saved);
  expect(restored.save()).toEqual(saved);
});

test('disabling automatic side areas still sculpts an elevation-based cavern', () => {
  const engine = new TerrainEngine(25, 25);
  engine.generateBiomeElevation('cavern', { seed: 42, structures: false });
  expect(engine.cavern.exits).toEqual([]);
  expect(engine.getHeightAt(12, 12)).toBe(-8);
  expect(engine.geometry.getStructures()).toEqual([]);
  expect(engine.geometry.save().volumes).toEqual([]);
});

test('a reviewed cavern entrance count overrides the automatic exit profile', () => {
  const engine = new TerrainEngine(25, 25);
  engine.generateBiomeElevation('fungalGrove', {
    seed: 42,
    cavernExitCount: 4,
    cavernManualExits: ['north'],
  });
  expect(new Set(engine.cavern.exits)).toEqual(new Set(['north', 'east', 'south', 'west']));
});

test('underground biomes use distinct deterministic chamber and exit topologies', () => {
  const keys = CAVERN_BIOME_KEYS;
  const interiors = keys.map((biomeKey) =>
    createCavernInterior({ biomeKey, seed: 42, cols: 25, rows: 25 })
  );
  expect(new Set(interiors.map(({ cavern }) => cavern.exits.join(','))).size).toBeGreaterThan(2);
  expect(new Set(interiors.map(({ heights }) => JSON.stringify(heights))).size).toBe(keys.length);
  expect(interiors.some(({ cavern }) => cavern.exits.length === 3)).toBe(true);
  for (const [index, biomeKey] of keys.entries())
    expect(createCavernInterior({ biomeKey, seed: 42, cols: 25, rows: 25 })).toEqual(
      interiors[index]
    );
});

test('natural passages bend through solid rock and remain unchanged when carved again', () => {
  const heights = Array.from({ length: 25 }, () => Array(25).fill(8));
  const options = { seed: 42, recipeVersion: 7 };
  const once = sculptCavernPassage(heights, 'north', options);
  const [route] = naturalCavernRoutes({
    cols: 25,
    rows: 25,
    getHeight: (x, z) => once[z][x],
    exits: ['north'],
    seed: options.seed,
  });
  expect(route.cells.some(({ x }) => Math.abs(x - 12) > 1)).toBe(true);
  expect([4, 5, 6, 7, 8].some((z) => once[z][12] !== -8)).toBe(true);
  expect(sculptCavernPassage(once, 'north', options)).toEqual(once);
});

test('an unsupported planned recipe cannot replace current cavern terrain', () => {
  const engine = new TerrainEngine(5, 5);
  engine.generateBiomeElevation('cavern', { seed: 42, structures: false });
  const before = engine.save();
  expect(() =>
    engine.load({
      ...before,
      cavern: { version: 13, kind: 'chamber', seed: 42, exits: [], openings: [], landings: [] },
    })
  ).toThrow(/recipe/i);
  expect(engine.save()).toEqual(before);
});
