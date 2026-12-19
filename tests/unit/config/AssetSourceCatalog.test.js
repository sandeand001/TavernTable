import fs from 'node:fs';

import path from 'node:path';

import { createHash } from 'node:crypto';

import {
  ASSET_SOURCE_CATALOG,
  normalizeSourcePack,
} from '../../../src/config/assets/AssetSourceCatalog.js';

import { PURE_POLY_ASSETS } from '../../../src/config/assets/PurePolyAssets.js';

import { HEARTHFOLD_SCENERY_ASSETS } from '../../../src/config/assets/HearthfoldAssets.js';
import { HEARTHFOLD_WEAPON_ASSETS } from '../../../src/config/assets/HearthfoldWeaponAssets.js';

import { CHARACTER_DEFINITIONS } from '../../../src/config/CharacterCatalog.js';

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

test('an incomplete source catalog entry cannot be admitted', () => {
  const [pack] = ASSET_SOURCE_CATALOG;
  expect(() => normalizeSourcePack({ ...pack, noticeFile: '' })).toThrow(/invalid/i);
  expect(() => normalizeSourcePack({ ...pack, sourceURL: 'file:///local' })).toThrow(/invalid/i);
  expect(() => normalizeSourcePack({ ...pack, modelFiles: 0 })).toThrow(/invalid/i);
  expect(() => normalizeSourcePack({ ...pack, distinctAssets: 0 })).toThrow(/invalid/i);
  expect(() => normalizeSourcePack({ ...pack, inventoryGranularity: 'unknown' })).toThrow(
    /invalid/i
  );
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
