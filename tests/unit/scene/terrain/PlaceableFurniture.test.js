import * as three from 'three';
import { PlaceableMeshPool } from '../../../../src/scene/terrain/PlaceableMeshPool.js';
import { PickingService } from '../../../../src/scene/picking/PickingService.js';
import { Token3DAdapter } from '../../../../src/scene/Token3DAdapter.js';
import { blocksCreatureMovement } from '../../../../src/terrain/PlaceableCollision.js';

function fixture() {
  const scene = new three.Scene();
  const camera = new three.OrthographicCamera(-2, 2, 2, -2, 0.01, 20);
  camera.position.set(3.2, 6, 4.8);
  camera.up.set(0, 0, -1);
  camera.lookAt(3.2, 0, 4.8);
  camera.updateMatrixWorld(true);
  const gm = {
    cols: 10,
    rows: 10,
    is3DModeActive: () => true,
    getTerrainHeight: () => 0,
    threeSceneManager: {
      three,
      scene,
      camera,
      canvas: {
        width: 200,
        height: 200,
        getBoundingClientRect: () => ({ left: 0, top: 0, width: 200, height: 200 }),
      },
    },
    spatial: {
      tileWorldSize: 1,
      worldToGrid: (x, z) => ({ gridX: Math.floor(x), gridY: Math.floor(z) }),
    },
  };
  const pool = new PlaceableMeshPool({ gameManager: gm });
  pool._three = three;
  gm.placeableMeshPool = pool;
  const mesh = new three.InstancedMesh(
    new three.BoxGeometry(0.25, 0.02, 0.25).translate(0, 0.22811, 0),
    new three.MeshBasicMaterial(),
    1
  );
  const matrix = new three.Matrix4().compose(
    new three.Vector3(3.2, 2, 4.8),
    new three.Quaternion().setFromAxisAngle(new three.Vector3(0, 1, 0), Math.PI / 2),
    new three.Vector3(2, 2, 2)
  );
  mesh.setMatrixAt(0, matrix);
  scene.add(mesh);
  pool._groups.set('chair', { instancedMesh: mesh });
  pool._metadata.set(
    'chair',
    new Map([[0, { source: { type: 'structure', modelKey: 'hearthfold-cottage-chair' } }]])
  );
  return { gm, pool, mesh, scene };
}

test('furniture contact targets retain instance translation, rotation, scale and floor elevation', () => {
  const { pool, mesh } = fixture();
  const [target] = pool.furnitureTargets();
  expect(target.floor.x).toBeCloseTo(3.2, 6);
  expect(target.floor.y).toBe(2);
  expect(target.floor.z).toBeCloseTo(4.8, 6);
  expect(target.point.x).toBeCloseTo(3.2);
  expect(target.point.y).toBeCloseTo(2.47622, 5);
  expect(target.point.z).toBeCloseTo(4.8);
  expect(target.heading).toBeCloseTo(Math.PI / 2);
  expect(target.mesh).toBe(mesh);
  pool._metadata.get('chair').delete(0);
  pool._revision++;
  expect(pool.furnitureTargets()).toEqual([]);
});

test('clicking the actual seat selects its floor cell, not ground projected behind the model', () => {
  const { gm } = fixture();
  const picking = new PickingService({ gameManager: gm });
  const result = picking.pickGroundSync(100, 100);
  expect(result).toMatchObject({
    grid: { gx: 3, gy: 4 },
    world: { y: 2 },
    token: null,
  });
  expect(result.world.x).toBeCloseTo(3.2, 6);
  expect(result.world.z).toBeCloseTo(4.8, 6);
});

test.each([
  ['hearthfold-crafts-stool-log-smith-01', 0.225],
  ['hearthfold-crafts-stool-noble-cushion-01', 0.23972069],
])(
  'the authored %s seat is pickable and enterable at its measured contact height',
  (modelKey, surfaceY) => {
    const { gm, pool, mesh } = fixture();
    pool._metadata.get('chair').get(0).source.modelKey = modelKey;
    mesh.geometry.dispose();
    mesh.geometry = new three.BoxGeometry(0.25, 0.02, 0.25).translate(0, surfaceY - 0.01, 0);
    const picked = new PickingService({ gameManager: gm }).pickGroundSync(100, 100);
    expect(picked.furnitureId).toBe('chair:0');
    expect(pool.furnitureTargets()[0].point.y).toBeCloseTo(2 + surfaceY * 2, 6);
    expect(blocksCreatureMovement({ type: 'structure', modelKey })).toBe(false);
    mesh.geometry.dispose();
    mesh.material.dispose();
  }
);

test('one bunk instance exposes two separately transformed mattress targets', () => {
  const { pool } = fixture();
  pool._metadata.get('chair').get(0).source.modelKey = 'hearthfold-inn-bunk-bed';
  pool._revision++;
  const [lower, upper] = pool.furnitureTargets();
  expect(lower.bunk.level).toBe('lower');
  expect(upper.bunk.level).toBe('upper');
  expect(upper.bedId).toBe(lower.bedId);
  expect(upper.id).not.toBe(lower.id);
  expect(upper.point.y - lower.point.y).toBeGreaterThan(0.8);
  expect(upper.bunk.world).toEqual(lower.bunk.world);
});

test('ray hits select the matching bunk mattress instead of always choosing the lower berth', () => {
  const { pool, mesh } = fixture();
  pool._metadata.get('chair').get(0).source.modelKey = 'hearthfold-inn-bunk-bed';
  pool._revision++;
  mesh.geometry.dispose();
  const mattresses = [0.25012, 0.66504].map((height) =>
    new three.BoxGeometry(0.5, 0.02, 0.9).translate(0, height - 0.01, 0).toNonIndexed()
  );
  mesh.geometry = new three.BufferGeometry();
  mesh.geometry.setAttribute(
    'position',
    new three.Float32BufferAttribute(
      mattresses.flatMap((geometry) => [...geometry.getAttribute('position').array]),
      3
    )
  );
  for (const target of pool.furnitureTargets()) {
    const ray = new three.Raycaster(
      new three.Vector3(target.point.x, target.point.y + 0.15, target.point.z),
      new three.Vector3(0, -1, 0)
    );
    expect(pool.pickFurnitureByRay(ray).target.id).toBe(target.id);
  }
  for (const geometry of mattresses) geometry.dispose();
  mesh.geometry.dispose();
  mesh.material.dispose();
});

test('the treatment cot is pickable and enterable at its measured canvas rather than its raised frame', () => {
  const { gm, pool, mesh } = fixture();
  pool._metadata.get('chair').get(0).source.modelKey = 'hearthfold-services-cot-camp-01';
  pool._revision++;
  mesh.geometry.dispose();
  mesh.geometry = new three.BoxGeometry(0.25, 0.02, 0.6).translate(0, 0.18566225, 0);
  const picked = new PickingService({ gameManager: gm }).pickGroundSync(100, 100);
  expect(picked.furnitureId).toBe('chair:0');
  const [target] = pool.furnitureTargets();
  expect(target.point.y).toBeCloseTo(2 + 0.19566225 * 2, 6);
  expect(
    blocksCreatureMovement({
      type: 'structure',
      modelKey: 'hearthfold-services-cot-camp-01',
    })
  ).toBe(false);
  mesh.geometry.dispose();
  mesh.material.dispose();
});

test('scenery and foreground creatures occlude furniture destinations', () => {
  const { gm, pool, scene } = fixture();
  const blocker = new three.InstancedMesh(
    new three.BoxGeometry(1, 0.2, 1),
    new three.MeshBasicMaterial(),
    1
  );
  blocker.setMatrixAt(0, new three.Matrix4().makeTranslation(3.2, 3, 4.8));
  scene.add(blocker);
  pool._groups.set('table', { instancedMesh: blocker });
  const ray = new three.Raycaster(new three.Vector3(3.2, 6, 4.8), new three.Vector3(0, -1, 0));
  expect(pool.pickFurnitureByRay(ray)).toBeNull();
  blocker.visible = false;
  const token = { id: 'foreground' };
  gm.token3DAdapter = {
    pickTokenByRay: () => ({ token, point: { x: 3.2, y: 4, z: 4.8 }, distance: 2 }),
  };
  expect(new PickingService({ gameManager: gm }).pickGroundSync(100, 100)?.token).toBe(token);
});

test('an upright selection collider does not hide a free bunk above a sleeping creature', () => {
  const { gm, pool, mesh, scene } = fixture();
  pool._metadata.get('chair').get(0).source.modelKey = 'hearthfold-inn-bunk-bed';
  pool._revision++;
  mesh.geometry.dispose();
  mesh.geometry = new three.BoxGeometry(0.5, 0.02, 0.9).translate(0, 0.66504, 0);
  const floor = new three.Mesh(new three.PlaneGeometry(10, 10), new three.MeshBasicMaterial());
  floor.name = 'TerrainMesh';
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(5, 2, 5);
  scene.add(floor);
  const sleeper = new three.Group();
  sleeper.add(new three.Mesh(new three.BoxGeometry(0.7, 0.2, 0.8), new three.MeshBasicMaterial()));
  const invisible = new three.Mesh(
    new three.CylinderGeometry(0.45, 0.45, 2.3),
    new three.MeshBasicMaterial({ transparent: true, opacity: 0 })
  );
  invisible.position.y = 0.9;
  sleeper.add(invisible);
  sleeper.position.set(3.2, 2.5, 4.8);
  scene.add(sleeper);
  scene.updateMatrixWorld(true);
  gm.placedTokens = [{ id: 'lower-sleeper', __threeMesh: sleeper }];
  gm.token3DAdapter = new Token3DAdapter(gm);
  const result = new PickingService({ gameManager: gm }).pickGroundSync(100, 100);
  expect(result.furnitureId).toBe('chair:0');
  expect(result.token).toBeNull();
});

test('chairs and beds are enterable without making tables or other structures passable', () => {
  expect(blocksCreatureMovement({ type: 'structure', modelKey: 'hearthfold-cottage-chair' })).toBe(
    false
  );
  expect(blocksCreatureMovement({ type: 'structure', modelKey: 'hearthfold-cottage-bed' })).toBe(
    false
  );
  expect(blocksCreatureMovement({ type: 'structure', modelKey: 'hearthfold-cottage-table' })).toBe(
    true
  );
});
