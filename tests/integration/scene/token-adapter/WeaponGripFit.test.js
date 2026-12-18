import * as three from 'three';
import {
  createHumanoidFixture,
  installHumanoidAssetFiles,
  stepHumanoid,
} from '../../../helpers/humanoid-fixture.js';

let restoreFiles;
const fixtures = [];
beforeAll(() => {
  restoreFiles = installHumanoidAssetFiles();
});
afterEach(() => {
  for (const f of fixtures.splice(0)) f.adapter.disposeMovementRange();
});
afterAll(() => restoreFiles());

function skinSurfaces(root) {
  root.updateMatrixWorld(true);
  const surfaces = [];
  root.traverse((mesh) => {
    if (!mesh.isSkinnedMesh || !mesh.visible) return;
    const geometry = mesh.geometry;
    const points = Array.from({ length: geometry.getAttribute('position').count }, (_, index) =>
      mesh.getVertexPosition(index, new three.Vector3()).applyMatrix4(mesh.matrixWorld)
    );
    const triangles = [];
    const at = (index) => points[geometry.index?.getX(index) ?? index];
    for (let index = 0; index < (geometry.index?.count ?? points.length); index += 3)
      triangles.push(new three.Triangle(at(index), at(index + 1), at(index + 2)));
    surfaces.push(triangles);
  });
  return surfaces;
}

function intersections(surface, origin, direction) {
  const ray = new three.Ray(origin, direction);
  const hit = new three.Vector3();
  const distances = [];
  for (const triangle of surface)
    if (ray.intersectTriangle(triangle.a, triangle.b, triangle.c, false, hit)) {
      const distance = hit.distanceTo(origin);
      if (distance > 1e-6) distances.push(distance);
    }
  distances.sort((a, b) => a - b);
  return distances.filter((distance, index) => !index || distance - distances[index - 1] > 1e-5);
}

function insideSkin(surfaces, point) {
  return surfaces.some((surface) => {
    let winding = 0;
    for (const triangle of surface) {
      const a = triangle.a.clone().sub(point);
      const b = triangle.b.clone().sub(point);
      const c = triangle.c.clone().sub(point);
      const product = a.length() * b.length() * c.length();
      const denominator =
        product + a.dot(b) * c.length() + b.dot(c) * a.length() + c.dot(a) * b.length();
      winding += Math.atan2(a.dot(b.clone().cross(c)), denominator) / (2 * Math.PI);
    }
    return Math.abs(winding) > 0.5;
  });
}

function handleSection(weapon, center, axis) {
  const points = [];
  weapon.traverse((mesh) => {
    if (!mesh.isMesh) return;
    const geometry = mesh.geometry;
    const attribute = geometry.getAttribute('position');
    const at = (index) =>
      new three.Vector3()
        .fromBufferAttribute(attribute, geometry.index?.getX(index) ?? index)
        .applyMatrix4(mesh.matrixWorld);
    for (let index = 0; index < (geometry.index?.count ?? attribute.count); index += 3) {
      const triangle = [at(index), at(index + 1), at(index + 2)];
      for (let edge = 0; edge < 3; edge++) {
        const a = triangle[edge];
        const b = triangle[(edge + 1) % 3];
        const da = a.clone().sub(center).dot(axis);
        const db = b.clone().sub(center).dot(axis);
        if (da * db > 0 || Math.abs(da - db) < 1e-8) continue;
        points.push(a.clone().lerp(b, da / (da - db)));
      }
    }
  });
  return [
    ...new Map(
      points.map((point) => [
        point
          .toArray()
          .map((v) => v.toFixed(6))
          .join(','),
        point,
      ])
    ).values(),
  ];
}

function expectHandleHeld(mesh, side) {
  const surfaces = skinSurfaces(mesh);
  const weapon = mesh.getObjectByName('EquippedWeapon');
  const center = weapon.getWorldPosition(new three.Vector3());
  const hand = mesh.getObjectByName(`mixamorig${side}Hand`);
  const index = hand.getObjectByName(`${hand.name}Index1`);
  const outer = hand.getObjectByName(`${hand.name}Pinky1`);
  const palm = index
    .getWorldPosition(new three.Vector3())
    .add(outer.getWorldPosition(new three.Vector3()))
    .multiplyScalar(0.5)
    .lerp(hand.getWorldPosition(new three.Vector3()), 0.45);
  expect(insideSkin(surfaces, palm)).toBe(true);
  expect(insideSkin(surfaces, center)).toBe(false);
  const axis = new three.Vector3(0, 1, 0).transformDirection(weapon.matrixWorld).normalize();
  const u = new three.Vector3(1, 0, 0).transformDirection(weapon.matrixWorld).normalize();
  const v = axis.clone().cross(u).normalize();
  const palmWidth = index
    .getWorldPosition(new three.Vector3())
    .distanceTo(outer.getWorldPosition(new three.Vector3()));
  const fittedRadius = Math.max(
    ...handleSection(weapon, center, axis).map((point) => point.distanceTo(center))
  );
  expect(fittedRadius).toBeGreaterThan(palmWidth * 0.065);
  const nearest = new three.Vector3();
  for (const offset of [-0.25, 0, 0.25]) {
    const slice = center.clone().addScaledVector(axis, palmWidth * offset);
    expect(insideSkin(surfaces, slice)).toBe(false);
    const section = handleSection(weapon, slice, axis);
    expect(section.length).toBeGreaterThan(0);
    for (const point of section) {
      if (!insideSkin(surfaces, point)) continue;
      const penetration = Math.min(
        ...surfaces.flatMap((triangles) =>
          triangles.map((triangle) =>
            triangle.closestPointToPoint(point, nearest).distanceTo(point)
          )
        )
      );
      expect(penetration).toBeLessThan(0.002);
    }
  }
  let enclosed = 0;
  for (let index = 0; index < 8; index++) {
    const angle = (index * Math.PI) / 4;
    const direction = u.clone().multiplyScalar(Math.cos(angle)).addScaledVector(v, Math.sin(angle));
    const distances = surfaces.flatMap((surface) => intersections(surface, center, direction));
    if (Math.min(...distances) < palmWidth) enclosed++;
  }
  expect(enclosed).toBeGreaterThanOrEqual(6);
  const contacts = new Set();
  for (const offset of [-0.25, 0, 0.25]) {
    const point = center.clone().addScaledVector(axis, palmWidth * offset);
    const radius = Math.max(
      ...handleSection(weapon, point, axis).map((vertex) => vertex.distanceTo(point))
    );
    for (let index = 0; index < 8; index++) {
      const angle = (index * Math.PI) / 4;
      const direction = u
        .clone()
        .multiplyScalar(Math.cos(angle))
        .addScaledVector(v, Math.sin(angle));
      const distance = Math.min(
        ...surfaces.flatMap((surface) => intersections(surface, point, direction))
      );
      if (distance <= radius + 0.003) contacts.add(index);
    }
  }
  expect(
    [...contacts].some((a) =>
      [...contacts].some((b) => {
        const separation = Math.abs(a - b);
        return separation >= 2 && separation <= 6;
      })
    )
  ).toBe(true);
}

test.each([
  ['knight', 'sword'],
  ['mutant', 'axe'],
  ['female-archer', 'dagger'],
  ['female-archer', 'greatsword'],
  ['mannequin', 'sword'],
  ['armored-knight', 'axe'],
  ['monk', 'dagger'],
])('%s %s handle sits in the closed grasp, outside the actual palm volume', async (type, style) => {
  const f = await createHumanoidFixture({ type, height: 0, animationKeys: ['idle'] });
  fixtures.push(f);
  f.token.publicWeaponVisual = style;
  await f.adapter.refreshTokenWeapon(f.token);
  expectHandleHeld(f.mesh, 'Right');
});

test.each(['guard', 'draw'])(
  'the bow handle is enclosed by the archer left hand during %s without passing through the palm',
  async (phase) => {
    const f = await createHumanoidFixture({
      type: 'female-archer',
      height: 0,
      animationKeys: ['idle'],
    });
    fixtures.push(f);
    f.token.publicWeaponVisual = 'bow';
    f.token.publicCombatStance = 'ranged';
    await f.adapter.refreshTokenWeapon(f.token);
    await f.adapter.syncCombatStances();
    for (let frame = 0; frame < 30; frame++) stepHumanoid(f, 1 / 60);
    if (phase === 'draw') {
      await f.adapter.playTokenAction(f.token, 'combat-ranged-bow');
      const shot = f.data.actions.combatBowShot;
      for (let frame = 0; frame < 180 && shot.time < 2.67; frame++) stepHumanoid(f, 1 / 60);
      expect(shot.time).toBeGreaterThanOrEqual(2.67);
    }
    expectHandleHeld(f.mesh, 'Left');
  }
);

test.each(['female-archer', 'mutant'])(
  '%s holds a greatsword closer to the crossguard than the pommel without clipping the guard',
  async (type) => {
    const f = await createHumanoidFixture({ type, height: 0, animationKeys: ['idle'] });
    fixtures.push(f);
    f.token.publicWeaponVisual = 'greatsword';
    f.token.publicCombatStance = 'heavy';
    await f.adapter.refreshTokenWeapon(f.token);
    await f.adapter.syncCombatStances();
    for (let frame = 0; frame < 20; frame++) stepHumanoid(f, 1 / 30);

    const weapon = f.mesh.getObjectByName('EquippedWeapon');
    const vertices = [];
    const inverse = weapon.matrixWorld.clone().invert();
    weapon.traverse((part) => {
      if (!part.isMesh) return;
      const positions = part.geometry.getAttribute('position');
      const transform = inverse.clone().multiply(part.matrixWorld);
      for (let i = 0; i < positions.count; i++) {
        vertices.push(
          new three.Vector3().fromBufferAttribute(positions, i).applyMatrix4(transform)
        );
      }
    });
    const bounds = new three.Box3().setFromPoints(vertices);
    const wing = (bounds.max.x - bounds.min.x) * 0.35;
    const guard = Math.min(...vertices.filter(({ x }) => Math.abs(x) > wing).map(({ y }) => y));
    const jointHeight = (part) =>
      weapon.worldToLocal(
        f.mesh.getObjectByName(`mixamorig${part}`).getWorldPosition(new three.Vector3())
      ).y;

    expect(guard).toBeLessThan(-bounds.min.y);
    expect(jointHeight('RightHandIndex1')).toBeLessThan(guard);
  }
);
