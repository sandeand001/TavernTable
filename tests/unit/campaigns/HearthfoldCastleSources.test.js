/** @jest-environment node */
import fs from 'node:fs/promises';
import path from 'node:path';
import { webcrypto } from 'node:crypto';
import * as THREE from 'three';
import {
  loadHearthfoldCastleSource,
  hearthfoldCastleSourceFloors,
} from '../../../src/campaigns/HearthfoldCastleSources.js';
import { HEARTHFOLD_CASTLE_CATALOGUE } from '../../../src/config/assets/HearthfoldCastleCatalogue.js';
import { getHearthfoldAsset } from '../../../src/config/assets/HearthfoldAssets.js';
import { restoreNativeCastleGeometry } from '../../../src/terrain/NativeCastleSourceGeometry.js';

const root = path.resolve(__dirname, '..', '..', '..');
const bundled = async (url) => {
  const bytes = await fs.readFile(path.join(root, ...url.split('/')));
  return {
    ok: true,
    status: 200,
    arrayBuffer: async () => Uint8Array.from(bytes).buffer,
  };
};
const load = (id, fetchResource = bundled) =>
  loadHearthfoldCastleSource(id, { fetchResource, crypto: webcrypto });

test.each(Object.keys(HEARTHFOLD_CASTLE_CATALOGUE))(
  '%s loads only hash-matched, registered originals from its immutable approved source packet',
  async (id) => {
    const source = await load(id);
    expect(source.id).toBe(id);
    expect(source.models.length).toBeGreaterThan(0);
    for (const model of source.models)
      expect(getHearthfoldAsset(model.modelKey)).toMatchObject({
        source: model.source,
        sourcePack: model.sourcePack,
      });
    expect(hearthfoldCastleSourceFloors(source).length).toBeGreaterThan(2);
  }
);

test('native Eyrie heights and curved chambers remain native rather than being snapped to a generic room grid', async () => {
  const source = await load('eyrie');
  const floors = hearthfoldCastleSourceFloors(source);
  const ground = floors.find((floor) => floor.kind === 'ground');
  expect([...new Set(ground.rooms.map((room) => room.elevation))].sort((a, b) => a - b)).toEqual([
    0, 6, 12, 18,
  ]);
  expect(floors.filter((floor) => floor.kind === 'upper').map((floor) => floor.elevation)).toEqual([
    10, 16, 22, 26, 30, 34,
  ]);
  const royal = floors.find((floor) => floor.kind === 'upper' && floor.elevation === 22);
  expect(royal.rooms.some((room) => room.programme === 'bedroom' && room.points.length > 4)).toBe(
    true
  );
  expect(royal.verticalLinks.every((link) => link.rise === 4)).toBe(true);
});

test('the actual approved Alder upper opening remains empty and its rim solid after runtime loading', async () => {
  const source = await load('court');
  const level = hearthfoldCastleSourceFloors(source).find(
    (floor) => floor.kind === 'upper' && floor.elevation === 4
  );
  const floors = level.architecture
    .filter((instance) => {
      const geometry = source.geometryLibrary[instance.geometryIndex];
      return geometry.geometryType === 'ExtrudeGeometry' && geometry.parameters.depth === 0.18;
    })
    .map((instance) => restoreNativeCastleGeometry(THREE, instance, source.geometryLibrary));
  floors.forEach((mesh) => mesh.updateMatrixWorld(true));
  const ray = new THREE.Raycaster(
    new THREE.Vector3(10.6, 4.08, 24.6),
    new THREE.Vector3(0, -1, 0),
    0,
    0.3
  );
  expect(ray.intersectObjects(floors, true)).toEqual([]);
  ray.ray.origin.x += 1.12;
  expect(ray.intersectObjects(floors, true).length).toBeGreaterThan(0);
});

test('changed source bytes are rejected instead of silently substituting a legacy castle', async () => {
  await expect(
    load('bridge', async (url) => {
      const response = await bundled(url);
      const bytes = new Uint8Array(await response.arrayBuffer());
      bytes[0] ^= 1;
      return { ...response, arrayBuffer: async () => bytes.buffer };
    })
  ).rejects.toThrow(/checksum/i);
});

test('unknown castle identifiers fail before requesting any resource', async () => {
  const fetchResource = jest.fn();
  await expect(load('old-keep', fetchResource)).rejects.toThrow(/approved castle/i);
  expect(fetchResource).not.toHaveBeenCalled();
});
