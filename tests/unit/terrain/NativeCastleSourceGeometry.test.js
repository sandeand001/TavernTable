/** @jest-environment node */
import * as THREE from 'three';
import {
  captureNativeCastleGeometry,
  compactNativeCastleGeometry,
  restoreNativeCastleGeometry,
} from '../../../src/terrain/NativeCastleSourceGeometry.js';

test('source floor holes and their solid rims survive a rotated, elevated runtime geometry transfer', () => {
  const shape = new THREE.Shape([
    new THREE.Vector2(0, 0),
    new THREE.Vector2(8, 0),
    new THREE.Vector2(8, -8),
    new THREE.Vector2(0, -8),
  ]);
  const hole = new THREE.Path();
  hole.absarc(4, -4, 0.92, 0, Math.PI * 2, true);
  shape.holes.push(hole);
  const geometry = new THREE.ExtrudeGeometry(shape, { depth: 0.18, bevelEnabled: false });
  geometry.rotateX(-Math.PI / 2);
  const root = new THREE.Group();
  root.position.set(13, 18, -7);
  root.rotation.y = Math.PI / 2;
  const source = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color: 0x9e9c8b }));
  source.position.y = -0.18;
  root.add(source);

  const [snapshot] = captureNativeCastleGeometry(root);
  const restored = restoreNativeCastleGeometry(THREE, snapshot);
  restored.updateMatrixWorld(true);
  const center = root.localToWorld(new THREE.Vector3(4, 0, 4));
  const rim = root.localToWorld(new THREE.Vector3(5.2, 0, 4));
  const ray = new THREE.Raycaster(
    new THREE.Vector3(center.x, center.y + 0.1, center.z),
    new THREE.Vector3(0, -1, 0),
    0,
    0.4
  );
  expect(ray.intersectObject(restored, true)).toEqual([]);
  ray.ray.origin.set(rim.x, rim.y + 0.1, rim.z);
  expect(ray.intersectObject(restored, true).length).toBeGreaterThan(0);
  expect(
    new THREE.Box3()
      .setFromObject(restored)
      .min.distanceTo(new THREE.Box3().setFromObject(source).min)
  ).toBeLessThan(1e-5);
  expect(source.geometry).toBe(geometry);
  expect(root.children).toEqual([source]);
});

test('protected native originals remain references and are never copied into procedural source data', () => {
  const root = new THREE.Group();
  const original = new THREE.Group();
  original.userData.sourceAsset = 'HF_Cas_Body_Straight_01';
  original.add(new THREE.Mesh(new THREE.BoxGeometry(4, 4, 0.5)));
  root.add(original);
  root.add(new THREE.Mesh(new THREE.BoxGeometry(2, 0.18, 3)));
  const snapshots = captureNativeCastleGeometry(root);
  expect(snapshots).toHaveLength(1);
  expect(snapshots[0].geometryType).toBe('BoxGeometry');
  expect(snapshots[0].attributes.position.array.length).toBeGreaterThan(0);
});

test('invalid source indices fail explicitly before constructing a runtime mesh', () => {
  const root = new THREE.Group();
  root.add(new THREE.Mesh(new THREE.BoxGeometry(2, 0.18, 3)));
  const [snapshot] = captureNativeCastleGeometry(root);
  snapshot.index[0] = snapshot.attributes.position.array.length;
  expect(() => restoreNativeCastleGeometry(THREE, snapshot)).toThrow(/source geometry/i);
});

test('repeated source geometry is stored once without merging distinct world transforms', () => {
  const root = new THREE.Group();
  const geometry = new THREE.BoxGeometry(2, 0.18, 3);
  root.add(new THREE.Mesh(geometry));
  const second = new THREE.Mesh(geometry);
  second.position.set(17, 4, -12);
  root.add(second);
  const snapshots = captureNativeCastleGeometry(root);
  const compact = compactNativeCastleGeometry(snapshots);
  expect(compact.geometries).toHaveLength(1);
  expect(compact.instances).toHaveLength(2);
  expect(JSON.stringify(compact).length).toBeLessThan(JSON.stringify(snapshots).length);
  const restored = restoreNativeCastleGeometry(THREE, compact.instances[1], compact.geometries);
  expect(
    new THREE.Box3()
      .setFromObject(restored)
      .max.distanceTo(new THREE.Box3().setFromObject(second).max)
  ).toBeLessThan(1e-6);
  expect(() => restoreNativeCastleGeometry(THREE, compact.instances[0])).toThrow(
    /source geometry/i
  );
});
