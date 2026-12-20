import fs from 'node:fs';

import path from 'node:path';

import { createHash } from 'node:crypto';

import {
  ASSET_SOURCE_CATALOG,
  getSourcePack,
  normalizeSourcePack,
} from '../../../src/config/assets/AssetSourceCatalog.js';

import { PURE_POLY_ASSETS } from '../../../src/config/assets/PurePolyAssets.js';

import { HEARTHFOLD_SCENERY_ASSETS } from '../../../src/config/assets/HearthfoldAssets.js';
import { HEARTHFOLD_WEAPON_ASSETS } from '../../../src/config/assets/HearthfoldWeaponAssets.js';

import { CHARACTER_DEFINITIONS } from '../../../src/config/CharacterCatalog.js';
import { normalizeAssetSource } from '../../../src/config/assets/AssetCatalog.js';

import ModelAssetCache from '../../../src/core/ModelAssetCache.js';

test('every registered representative model is attributed to its source pack and format', () => {
  const cache = new ModelAssetCache();
  const representatives = Object.keys(cache._registry)
    .map((key) => ({ key, descriptor: cache._loadRegistryEntry(key) }))
    .filter(({ descriptor }) => descriptor.path.startsWith('assets/terrain/representatives/'));
  expect(representatives.length).toBeGreaterThan(0);
  for (const { key, descriptor } of representatives) {
    const source = ASSET_SOURCE_CATALOG.find((pack) => pack.runtimeAssets.includes(key));
    expect(source).toBeDefined();
    expect(source.formats).toContain(descriptor.format.toLowerCase());
  }
});

test('CC0 cave derivatives match their recorded fingerprints', () => {
  const directory = path.resolve('assets', 'terrain', 'representatives', 'cave-cc0');
  const manifest = JSON.parse(fs.readFileSync(path.join(directory, 'ASSET_MANIFEST.json'), 'utf8'));
  expect(manifest.files.map(({ path: file }) => file).sort()).toEqual([
    'mine-frame.glb',
    'stalagmite-cluster.glb',
    'stone-column.glb',
  ]);
  for (const recorded of manifest.files) {
    const bytes = fs.readFileSync(path.join(directory, recorded.path));
    expect(bytes.length).toBe(recorded.bytes);
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(recorded.sha256);
  }
});

test('fungal runtime assets match the reviewed source fingerprints', () => {
  const directory = path.resolve('assets', 'terrain', 'representatives', 'fungal');
  const source = path.resolve('assets', 'terrain', 'plants', 'forest');
  const manifest = JSON.parse(fs.readFileSync(path.join(directory, 'ASSET_MANIFEST.json'), 'utf8'));
  for (const entry of manifest.files) {
    const bytes = fs.readFileSync(path.join(directory, entry.path));
    const original = fs.readFileSync(path.join(source, ...entry.source.split('/')));
    expect(bytes.length).toBe(entry.bytes);
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(entry.sha256);
    expect(bytes).toEqual(original);
  }
});

test('updated Hearthfold archives index base assets without replacing retained runtime sources', () => {
  const manifest = JSON.parse(
    fs.readFileSync(
      path.resolve('assets', 'terrain', 'source-packs', 'hearthfold', 'SOURCE-PACK-MANIFEST.json'),
      'utf8'
    )
  );
  const lines = fs
    .readFileSync(path.resolve('docs', 'ASSET-INVENTORY.csv'), 'utf8')
    .trimEnd()
    .split(/\r?\n/)
    .slice(1);
  const replacementIds = [
    'hearthfold-mines-caves-ruins',
    'hearthfold-loot-items',
    'hearthfold-weapons-shields',
    'hearthfold-armor-wearables',
    'hearthfold-dungeon',
  ];
  expect(
    manifest.packs.filter(({ retrievedAt }) => retrievedAt === '2026-12-16').map(({ id }) => id)
  ).toEqual(replacementIds);
  expect(new Set(manifest.packs.map(({ id }) => id)).size).toBe(manifest.packs.length);
  for (const record of manifest.packs) {
    const pack = getSourcePack(record.id);
    expect(pack).toMatchObject({
      modelFiles: record.modelFiles,
      distinctAssets: record.distinctAssets,
      reviewState: 'source-only',
      productionApproved: false,
    });
    expect([...pack.formats].sort()).toEqual(record.formats);
    expect(pack.retainedSourceAssets ?? []).toEqual(record.retainedSourceAssets);
    if (replacementIds.includes(record.id)) {
      expect(record).toMatchObject({
        version: '2.0',
        licenseUnchangedFromV1: true,
        addedSourceAssets: [],
        retainedSourceAssets: [],
      });
      expect(record.archive).toBe(record.previousArchive.archive.replace('_v1.0.zip', '_v2.0.zip'));
    }
    const retained = new Set(record.retainedSourceAssets);
    const names = lines
      .filter((line) => line.startsWith(`${pack.id},`))
      .map((line) => line.split(',', 2)[1])
      .filter((name) => !retained.has(name))
      .map((name) => `${name}.glb`);
    expect(names).toHaveLength(record.distinctAssets);
    expect(new Set(names).size).toBe(names.length);
    expect(
      createHash('sha256')
        .update(names.sort().join('\n') + '\n')
        .digest('hex')
    ).toBe(record.assetIndexSha256);
    for (const source of retained)
      expect(
        HEARTHFOLD_SCENERY_ASSETS.some(
          (asset) => asset.sourcePack === pack.id && asset.source === source
        )
      ).toBe(true);
  }
  const willow = HEARTHFOLD_SCENERY_ASSETS.find(({ id }) => id === 'hearthfold-willow-01');
  expect(getSourcePack(willow.sourcePack).retainedSourceAssets).toContain(willow.source);
  expect(willow.source).not.toBe('HF_Nat_Tree_Chestnut_01');
});

test('an incomplete source catalog entry cannot be admitted', () => {
  const [pack] = ASSET_SOURCE_CATALOG;
  expect(() => normalizeSourcePack({ ...pack, noticeFile: '' })).toThrow(/invalid/i);
  expect(() => normalizeSourcePack({ ...pack, sourceURL: 'file:///local' })).toThrow(/invalid/i);
  expect(() => normalizeSourcePack({ ...pack, modelFiles: 0 })).toThrow(/invalid/i);
  expect(() => normalizeSourcePack({ ...pack, distinctAssets: 0 })).toThrow(/invalid/i);
  expect(() => normalizeSourcePack({ ...pack, inventoryGranularity: 'unknown' })).toThrow(
    /invalid/i
  );
  expect(() => normalizeSourcePack({ ...pack, retainedSourceAssets: 'legacy' })).toThrow(
    /invalid/i
  );
  expect(() => normalizeSourcePack({ ...pack, retainedSourceAssets: [''] })).toThrow(/invalid/i);
  expect(() =>
    normalizeSourcePack({ ...pack, retainedSourceAssets: ['legacy', 'legacy'] })
  ).toThrow(/invalid/i);
  expect(() =>
    normalizeSourcePack({ ...pack, use: [{ variants: [], role: 'bad', consumer: '' }] })
  ).toThrow(/invalid/i);
});

test('existing version-one source records remain valid without an audited asset count', () => {
  const existing = { ...ASSET_SOURCE_CATALOG[0] };
  delete existing.distinctAssets;
  expect(normalizeSourcePack(existing)).toEqual(existing);
});

test('selected Pure Poly models are encrypted and match their source and integrity records', () => {
  const noticeDirectory = path.resolve(
    'assets',
    'terrain',
    'source-packs',
    'biome-caves',
    'pure-poly-mining-cave-blacksmith'
  );
  const manifest = JSON.parse(fs.readFileSync(path.join(noticeDirectory, 'ENCRYPTED-MODELS.json')));
  const cache = new ModelAssetCache();
  expect(manifest.sourcePack).toBe('pure-poly-mining-cave-blacksmith');
  expect(manifest.files).toHaveLength(PURE_POLY_ASSETS.length);
  for (const asset of PURE_POLY_ASSETS) {
    const entry = manifest.files.find(({ assetId }) => assetId === asset.id);
    expect(entry).toMatchObject({ source: `${asset.source}.fbx`, path: asset.path });
    const descriptor = cache._loadRegistryEntry(asset.id);
    expect(descriptor).toMatchObject({
      path: asset.path,
      format: 'GLB',
      protectedKeyId: manifest.keyId,
    });

    const bytes = fs.readFileSync(path.resolve(...asset.path.split('/')));
    expect(bytes.subarray(0, 4).toString('ascii')).toBe('TTA1');
    expect(bytes.length).toBe(entry.bytes);
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(entry.sha256);
  }
});

test('Hearthfold scenery and equipment are registered and match their encrypted provenance', () => {
  const manifest = JSON.parse(
    fs.readFileSync(
      path.resolve('assets', 'terrain', 'source-packs', 'hearthfold', 'ENCRYPTED-MODELS.json')
    )
  );
  const cache = new ModelAssetCache();
  const assets = [
    ...HEARTHFOLD_SCENERY_ASSETS.filter(({ protectedAssetId }) => !protectedAssetId),
    ...HEARTHFOLD_WEAPON_ASSETS,
  ];
  expect(assets.length).toBeGreaterThan(0);
  for (const asset of assets) {
    const entry = manifest.files.find(({ assetId }) => assetId === asset.id);
    expect(entry).toMatchObject({
      source: `${asset.source}.glb`,
      sourcePack: asset.sourcePack,
      path: asset.path,
    });
    expect(cache._loadRegistryEntry(asset.id)).toMatchObject({
      path: asset.path,
      format: 'GLB',
      protectedKeyId: manifest.keyId,
    });
    const bytes = fs.readFileSync(path.resolve(...asset.path.split('/')));
    expect(bytes.subarray(0, 4).toString('ascii')).toBe('TTA1');
    expect(bytes.length).toBe(entry.bytes);
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(entry.sha256);
  }
});

test('protected character appearances match their encrypted provenance records', () => {
  const manifest = JSON.parse(
    fs.readFileSync(
      path.resolve(
        'assets',
        'animated-sprites',
        'source-packs',
        'characters',
        'ENCRYPTED-CHARACTERS.json'
      )
    )
  );
  const characters = CHARACTER_DEFINITIONS.filter(
    ({ model }) => model.protectedKeyId === manifest.keyId
  );
  expect(characters).toHaveLength(manifest.files.length);
  for (const { id, model } of characters) {
    const record = manifest.files.find(({ assetId }) => assetId === id);
    expect(record.path).toBe(model.path);
    const bytes = fs.readFileSync(path.resolve(...model.path.split('/')));
    expect(bytes.subarray(0, 4).toString('ascii')).toBe('TTA1');
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(record.encryptedSha256);
  }
});

test('all animated pilot appearances match their recorded protected models', () => {
  const record = JSON.parse(
    fs.readFileSync(
      path.resolve(
        'assets',
        'animated-sprites',
        'source-packs',
        'characters',
        'HEARTHFOLD-PILOT.json'
      )
    )
  );
  const source = normalizeAssetSource(record);
  const native = CHARACTER_DEFINITIONS.filter(({ model }) => model.rig === 'native-creature');
  expect(native).toHaveLength(79);
  const originals = record.files.map(({ source }) =>
    path.basename(source).replace('_Anim.glb', '.glb')
  );
  expect(new Set(originals).size).toBe(79);
  const fits = require('../../../tools/animations/hearthfold-roster-fits.json');
  for (const [name, fit] of Object.entries(fits)) {
    const index = originals.indexOf(`HF_Chr_${name}_01.glb`);
    expect(record.files[index]?.sourceSha256).toBe(fit.hash);
  }
  expect(native.map(({ id }) => id)).toEqual(source.assets);
  expect(record.files.map(({ assetId }) => assetId)).toEqual(source.assets);
  for (const { id, model } of native) {
    const bytes = fs.readFileSync(path.resolve(model.path));
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(
      record.files.find((f) => f.assetId === id).encryptedSha256
    );
  }
});
