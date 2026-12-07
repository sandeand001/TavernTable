/* eslint-env jest */

import fs from 'node:fs';

import path from 'node:path';

import { createHash } from 'node:crypto';

import {
  ASSET_SOURCE_CATALOG,
  getSourcePack,
} from '../../../src/config/assets/AssetSourceCatalog.js';

import { ALL_BIOMES } from '../../../src/config/biome/BiomeConstants.js';

import { PURE_POLY_ASSETS } from '../../../src/config/assets/PurePolyAssets.js';

test('all downloaded terrain source packs are represented in the source catalog', () => {
  const downloaded = ASSET_SOURCE_CATALOG.filter(({ id }) => id !== 'assetquest-forest');
  expect(downloaded).toHaveLength(26);
  expect(new Set(ASSET_SOURCE_CATALOG.map(({ id }) => id)).size).toBe(ASSET_SOURCE_CATALOG.length);
  expect(downloaded.reduce((total, pack) => total + pack.modelFiles, 0)).toBe(7486);
  expect(
    downloaded.every(
      (pack) =>
        pack.noticeFile.startsWith('assets/terrain/source-packs/') &&
        pack.reviewState === 'source-only' &&
        pack.runtimeApproved === false &&
        pack.productionApproved === false
    )
  ).toBe(true);
});

test('the per-asset inventory accounts for every source-catalog pack', () => {
  const lines = fs
    .readFileSync(path.resolve('docs', 'ASSET-INVENTORY.csv'), 'utf8')
    .trimEnd()
    .split(/\r?\n/)
    .slice(1);
  const counts = new Map();
  for (const line of lines) {
    const packId = line.slice(0, line.indexOf(','));
    counts.set(packId, (counts.get(packId) ?? 0) + 1);
  }
  for (const pack of ASSET_SOURCE_CATALOG)
    expect(counts.get(pack.id)).toBe(
      pack.inventoryGranularity === 'file-variant' ? pack.modelFiles : pack.distinctAssets
    );
});

test('the purchased Pure Poly archive indexes every variant and identifies selected runtime models', () => {
  const pack = getSourcePack('pure-poly-mining-cave-blacksmith');
  expect(pack).toMatchObject({
    modelFiles: 2597,
    inventoryGranularity: 'file-variant',
    reviewState: 'source-only',
    runtimeApproved: false,
    productionApproved: false,
  });
  expect(pack.runtimeAssets).toEqual(PURE_POLY_ASSETS.map(({ id }) => id));
  const mappedVariants = new Set(pack.use.flatMap(({ variants }) => variants));
  expect(
    PURE_POLY_ASSETS.every((asset) =>
      asset.generatedBiomes.every((biome) => mappedVariants.has(biome))
    )
  ).toBe(true);
  const lines = fs
    .readFileSync(path.resolve('docs', 'ASSET-INVENTORY.csv'), 'utf8')
    .trimEnd()
    .split(/\r?\n/);
  const header = lines.shift().split(',');
  const entries = lines
    .filter((line) => line.startsWith(`${pack.id},`))
    .map((line) => {
      const values = line.split(',');
      expect(values).toHaveLength(header.length);
      return Object.fromEntries(header.map((name, index) => [name, values[index]]));
    });
  expect(entries).toHaveLength(pack.modelFiles);
  const names = entries.map((entry) => `${entry.asset}.fbx`);
  expect(new Set(names).size).toBe(pack.modelFiles);
  const notice = fs.readFileSync(path.resolve(pack.noticeFile), 'utf8');
  const fingerprint = /FBX filename index SHA-256: ([a-f0-9]{64})/.exec(notice);
  expect(fingerprint).not.toBeNull();
  expect(
    createHash('sha256')
      .update(names.sort().join('\n') + '\n')
      .digest('hex')
  ).toBe(fingerprint[1]);
  const biomeIds = new Set(ALL_BIOMES.map(({ key }) => key));
  const selected = new Map(PURE_POLY_ASSETS.map((asset) => [asset.source, asset]));
  for (const entry of entries) {
    const asset = selected.get(entry.asset);
    if (asset) {
      expect(entry.runtime_status).toBe(
        asset.generatedBiomes.length
          ? 'manual-placeable + generated-model (protected)'
          : 'manual-placeable (protected)'
      );
      expect(entry.runtime_keys).toBe(asset.id);
      expect(entry.runtime_allowed_biomes.split(' | ')).toEqual(asset.biomes);
      expect(
        asset.biomes.every((biome) => entry.candidate_biomes.split(' | ').includes(biome))
      ).toBe(true);
      expect(
        entry.current_generation_biomes ? entry.current_generation_biomes.split(' | ') : []
      ).toEqual(asset.generatedBiomes);
    } else {
      expect(entry.runtime_status).toBe('source-only');
      expect(entry.runtime_keys).toBe('');
      expect(entry.runtime_allowed_biomes).toBe('');
      expect(entry.current_generation_biomes).toBe('');
    }
    expect(entry.formats).toBe('fbx');
    expect(Number(entry.triangles)).toBeGreaterThan(0);
    expect(entry.source_size_xyz).toMatch(/^\d+(?:\.\d+)? x \d+(?:\.\d+)? x \d+(?:\.\d+)?$/);
    expect(entry.materials).toBeTruthy();
    expect(entry.candidate_biomes.split(' | ').every((biome) => biomeIds.has(biome))).toBe(true);
  }
  const byName = new Map(entries.map((entry) => [entry.asset, entry]));
  expect(byName.get('PP_Stalagmite_05').role).toBe('stalagmite cave formation');
  expect(byName.get('PP_Stalagmite_05').visually_sampled).toBe('yes');
  expect(byName.get('PP_Crystal_01_Blue').role).toMatch(/crystal/i);
  expect(byName.get('PP_Tree_Root_01').role).toBe('exposed tree root');
  expect(byName.get('PP_Tree_Root_01').candidate_biomes.split(' | ')).toContain('cavern');
  expect(byName.get('PP_Tree_Trunk_01').role).toBe('tree stump');
  expect(byName.get('PP_Pebbles_01').role).toBe('pebble cluster');
  expect(byName.get('PP_Torch_01').candidate_biomes.split(' | ')).not.toContain('cavern');
  expect(byName.get('PP_Torch_01').notes).toMatch(/inhabited/i);
});
