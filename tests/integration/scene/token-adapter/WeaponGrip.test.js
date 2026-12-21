import * as three from 'three';
import { WEAPON_APPEARANCES, WEAPON_VISUALS } from '../../../../src/config/WeaponVisualCatalog.js';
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
  for (const fixture of fixtures.splice(0)) fixture.adapter.disposeMovementRange();
});
afterAll(() => restoreFiles());

test('a right hand crossing the torso during first equip still fits the weapon', async () => {
  const f = await createHumanoidFixture({ animationKeys: ['idle'] });
  fixtures.push(f);
  // Force a fresh fit rather than reusing a socket from an earlier pose.
  f.data.templateRoot = await f.adapter._cloneTemplate(f.data.templateRoot);
  const hand = f.mesh.getObjectByName('mixamorigRightHand');
  const chest = f.mesh.getObjectByName('mixamorigSpine2').getWorldPosition(new three.Vector3());
  hand.position.copy(hand.parent.worldToLocal(chest.clone()));
  f.token.publicWeaponVisual = 'sword';
  await f.adapter.refreshTokenWeapon(f.token);
  expect(f.mesh.getObjectByName('EquippedWeapon').parent).toBe(hand);
  expect(hand.getWorldPosition(new three.Vector3()).distanceTo(chest)).toBeLessThan(1e-6);
});

test('illustrated compendium weapons render at their fitted size and move between real carry sockets without a protected pack', async () => {
  const f = await createHumanoidFixture({ animationKeys: ['idle'] });
  fixtures.push(f);
  for (const [appearance, definition] of Object.entries(WEAPON_APPEARANCES).filter(
    ([, d]) => d.illustrated
  )) {
    const row = { appearance, slot: definition.slot, active: true, drawn: true };
    f.token.publicWeaponLoadout = [row];
    await f.adapter.refreshTokenWeapon(f.token, null, { settle: true });
    const held = f.mesh.getObjectByName('EquippedWeapon');
    expect(held.parent.name).toBe('mixamorigRightHand');
    held.updateWorldMatrix(true, true);
    const inverse = held.matrixWorld.clone().invert();
    const bounds = new three.Box3();
    held.traverse((node) => {
      if (!node.isMesh) return;
      node.geometry.computeBoundingBox();
      bounds.union(
        node.geometry.boundingBox.clone().applyMatrix4(inverse.clone().multiply(node.matrixWorld))
      );
    });
    const size = bounds
      .getSize(new three.Vector3())
      .multiply(held.getWorldScale(new three.Vector3()));
    const length = Math.max(size.x, size.y, size.z);
    expect(length).toBeGreaterThan(definition.length * 0.95);
    expect(length).toBeLessThan(definition.length * 1.05);
    row.drawn = false;
    await f.adapter.refreshTokenWeapon(f.token, null, { settle: true });
    expect(held.parent.name).toBe(definition.slot === 'hip' ? 'mixamorigHips' : 'mixamorigSpine2');
  }
  f.token.publicWeaponLoadout = [];
  await f.adapter.refreshTokenWeapon(f.token);
  expect(f.mesh.getObjectByName('EquippedWeapon')).toBeUndefined();
}, 60000);

test('fitting the battleaxe handle preserves its visible axe head width', async () => {
  const f = await createHumanoidFixture({ type: 'mutant', height: 0, animationKeys: ['idle'] });
  fixtures.push(f);
  f.token.publicWeaponVisual = 'axe';
  await f.adapter.refreshTokenWeapon(f.token);
  f.mesh.updateMatrixWorld(true);
  const weapon = f.mesh.getObjectByName('EquippedWeapon');
  const template = await f.adapter._loadWeaponTemplate(WEAPON_VISUALS.axe.path);
  const source = new three.Box3().setFromObject(template);
  const inverse = weapon.matrixWorld.clone().invert();
  const points = [];
  weapon.traverse((mesh) => {
    if (!mesh.isMesh) return;
    const positions = mesh.geometry.getAttribute('position');
    const basis = inverse.clone().multiply(mesh.matrixWorld);
    for (let index = 0; index < positions.count; index++)
      points.push(new three.Vector3().fromBufferAttribute(positions, index).applyMatrix4(basis));
  });
  const fitted = new three.Box3().setFromPoints(points);
  expect(fitted.max.x - fitted.min.x).toBeGreaterThan((source.max.x - source.min.x) * 0.95);
});

function fingerReach(mesh, side) {
  mesh.updateMatrixWorld(true);
  const hand = mesh.getObjectByName(`mixamorig${side}Hand`).getWorldPosition(new three.Vector3());
  const indexBone = mesh.getObjectByName(`mixamorig${side}HandIndex1`);
  if (!indexBone) return null;
  const knuckle = indexBone.getWorldPosition(new three.Vector3());
  let distance = 0;
  let count = 0;
  mesh.traverse((skin) => {
    if (!skin.isSkinnedMesh) return;
    const bones = new Set(
      skin.skeleton.bones.flatMap((bone, index) =>
        new RegExp(`^mixamorig${side}Hand(Index|Middle|Ring|Pinky)`).test(bone.name) ? [index] : []
      )
    );
    const indices = skin.geometry.getAttribute('skinIndex');
    const weights = skin.geometry.getAttribute('skinWeight');
    for (let index = 0; index < indices.count; index++) {
      let influence = 0;
      for (let slot = 0; slot < 4; slot++)
        if (bones.has(indices.getComponent(index, slot)))
          influence += weights.getComponent(index, slot);
      if (influence < 0.5) continue;
      distance += skin
        .getVertexPosition(index, new three.Vector3())
        .applyMatrix4(skin.matrixWorld)
        .distanceTo(hand);
      count++;
    }
  });
  if (!count) throw new Error('The rendered hand has no skinned finger surface');
  return distance / count / hand.distanceTo(knuckle);
}

test.each([
  ['knight', 'sword'],
  ['mutant', 'axe'],
  ['female-archer', 'dagger'],
  ['female-archer', 'bow'],
  ['mannequin', 'sword'],
  ['armored-knight', 'axe'],
  ['monk', 'dagger'],
])(
  '%s grips its %s without clenching the empty hand and releases it on unequip',
  async (type, style) => {
    const f = await createHumanoidFixture({ type, height: 0, animationKeys: ['idle'] });
    fixtures.push(f);
    const [side, free] = style === 'bow' ? ['Left', 'Right'] : ['Right', 'Left'];
    const open = fingerReach(f.mesh, side);
    const offHand = fingerReach(f.mesh, free);
    expect(open).not.toBeNull();
    const world = { ...f.token.world };
    f.token.publicWeaponVisual = style;
    await f.adapter.refreshTokenWeapon(f.token);
    for (let frame = 0; frame < 30; frame++) stepHumanoid(f);
    expect(fingerReach(f.mesh, side)).toBeLessThan(open);
    if (offHand !== null) expect(fingerReach(f.mesh, free)).toBeCloseTo(offHand, 2);
    expect(f.token.world).toEqual(world);

    f.token.publicWeaponVisual = null;
    await f.adapter.refreshTokenWeapon(f.token);
    for (let frame = 0; frame < 30; frame++) stepHumanoid(f);
    expect(fingerReach(f.mesh, side)).toBeCloseTo(open, 2);
    expect(f.mesh.getObjectByName('EquippedWeapon')).toBeUndefined();
  }
);
