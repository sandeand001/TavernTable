import { CharacterLibrary } from '../../../../src/entities/characters/CharacterLibrary.js';
import { linkTokenCharacter } from '../../../../src/entities/creatures/TokenMovement.js';
import { TOKEN_3D_MODELS } from '../../../../src/config/token-adapter/MannequinConfig.js';
import snapshot from '../../../../assets/data/srd2014.json';
import {
  createHumanoidFixture,
  installHumanoidAssetFiles,
  stepHumanoid,
  humanoidBounds,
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

async function fixture() {
  const f = await createHumanoidFixture({
    type: 'knight',
    height: 0,
    animationKeys: ['idle', 'combatBladeRegularA', 'hover', 'fly'],
  });
  fixtures.push(f);
  const library = new CharacterLibrary({
    ruleset: '2014',
    catalog: snapshot.entries,
    classes: snapshot.classes,
    storage: localStorage,
  });
  const id = library.create('Guard tester');
  const sword = library.add(id, 'item:longsword', { equip: true });
  f.gm.characterServices = { library, combat: { active: false } };
  linkTokenCharacter(f.token, library, id);
  await f.adapter.refreshTokenWeapon(f.token);
  return { ...f, library, id, sword };
}

test('all map actors guard during combat, recover to guard after attacks and relax only when combat ends', async () => {
  const f = await fixture();
  const other = {
    id: 'other-guard',
    type: 'mannequin',
    world: { x: 8.5, y: 0, z: 4.5 },
    gridX: 8,
    gridY: 4,
    facingAngle: Math.PI,
  };
  const otherId = f.library.create('Unarmed guard');
  linkTokenCharacter(other, f.library, otherId);
  f.gm.placedTokens.push(other);
  await f.adapter._create3DToken(other, f.gm.threeSceneManager.scene, {
    ...TOKEN_3D_MODELS.mannequin,
    animations: { idle: TOKEN_3D_MODELS.mannequin.animations.idle },
  });
  const otherData = f.adapter._tokenAnimationData.get(other);
  const before = f.gm.placedTokens.map((token) => ({ ...token.world }));
  await f.adapter.syncCombatStances();
  expect(f.data.current).toBe('idle');
  expect(otherData.current).toBe('idle');

  f.gm.characterServices.combat.active = true;
  await f.adapter.syncCombatStances();
  expect(f.data.current).toBe('combatMeleeIdle');
  expect(otherData.current).toBe('combatUnarmedIdle');
  await f.adapter.playTokenAction(f.token, 'combat-blade-a');
  await f.adapter.syncCombatStances();
  expect(f.data.current).toBe('combatBladeRegularA');
  for (let frame = 0; frame < 100; frame++) stepHumanoid(f, 1 / 30);
  expect(f.data.current).toBe('combatMeleeIdle');
  expect(otherData.current).toBe('combatUnarmedIdle');
  expect(f.gm.placedTokens.map((token) => token.world)).toEqual(before);
  expect(f.adapter.isMovementInProgress(f.token)).toBe(false);
  expect(f.adapter._getManualAnimationState(f.token)).toBeNull();

  f.gm.characterServices.combat.active = false;
  await f.adapter.syncCombatStances();
  expect(f.data.current).toBe('idle');
  expect(otherData.current).toBe('idle');
});

test('a caster waits with lowered hands and casts only during the spell action', async () => {
  const f = await fixture();
  f.gm.characterServices.combat.active = true;
  await f.adapter.syncCombatStances();
  expect(f.data.current).toBe('combatMeleeIdle');
  f.library.equip(f.id, f.sword, false);
  f.library.edit(f.id, { classId: 'wizard' });
  await f.adapter.refreshTokenWeapon(f.token);
  await f.adapter.syncCombatStances();
  expect(f.data.current).toBe('combatMagicIdle');
  const chest = f.mesh.getObjectByName('mixamorigSpine2');
  let highestWrist = -Infinity;
  for (let frame = 0; frame < 90; frame++) {
    stepHumanoid(f, 1 / 30);
    const height = chest.getWorldPosition(f.mesh.position.clone()).y;
    for (const hand of f.bones)
      highestWrist = Math.max(
        highestWrist,
        hand.getWorldPosition(f.mesh.position.clone()).y - height
      );
  }
  expect(highestWrist).toBeLessThan(-0.06);
  await f.adapter.playTokenAction(f.token, 'action-cast-quick');
  await f.adapter.syncCombatStances();
  expect(f.data.current).toBe('actionCastQuick');
  for (let frame = 0; frame < 90; frame++) stepHumanoid(f, 1 / 30);
  expect(f.data.current).toBe('combatMagicIdle');
  expect(f.mesh.getObjectByName('EquippedWeapon')).toBeUndefined();
});

test('public stance intent applies to unowned actors without private sheets and respects flight/conditions', async () => {
  const f = await fixture();
  f.token.publicCombatStance = 'ranged';
  f.gm.characterServices = { combat: null };
  await f.adapter.syncCombatStances();
  expect(f.data.current).toBe('combatRangedIdle');
  f.token.flightActive = true;
  await f.adapter._ensureFlightAnimations(f.token);
  f.adapter._setAnimation(f.token, 'hover');
  await f.adapter.syncCombatStances();
  expect(f.data.current).toBe('hover');
  f.token.flightActive = false;
  f.token.publicCombatStance = null;
  f.adapter._setAnimation(f.token, 'idle');
  await f.adapter.syncCombatStances();
  expect(f.data.current).toBe('idle');
});

test.each([
  ['melee', 'combatMeleeIdle'],
  ['heavy', 'combatHeavyIdle'],
  ['unarmed', 'combatUnarmedIdle'],
  ['magic', 'combatMagicIdle'],
  ['ranged', 'combatRangedIdle'],
  ['shield', 'combatShieldIdle'],
])(
  '%s uses a grounded persistent authored guard without moving the token',
  async (profile, key) => {
    const f = await fixture();
    const world = { ...f.token.world };
    f.token.publicCombatStance = profile;
    if (['unarmed', 'magic', 'ranged'].includes(profile)) {
      f.token.publicWeaponVisual = null;
      await f.adapter.refreshTokenWeapon(f.token);
    }
    await f.adapter.syncCombatStances();
    for (let frame = 0; frame < 100; frame++) stepHumanoid(f, 1 / 30);
    expect(f.data.current).toBe(key);
    expect(f.token.world).toEqual(world);
    expect(Math.abs(humanoidBounds(f).min.y - world.y)).toBeLessThan(0.03);
    expect(f.adapter.isMovementInProgress(f.token)).toBe(false);
  }
);

test.each(['combat-end', 'removal'])('a late guard load cannot override %s', async (change) => {
  const f = await fixture();
  const ensure = f.adapter._ensureTokenAnimation.bind(f.adapter);
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const delayed = jest
    .spyOn(f.adapter, '_ensureTokenAnimation')
    .mockImplementation(async (token, descriptor) => {
      if (descriptor.key === 'combatMeleeIdle') await gate;
      return ensure(token, descriptor);
    });
  f.gm.characterServices.combat.active = true;
  const pending = f.adapter.syncCombatStances();
  if (change === 'combat-end') {
    f.gm.characterServices.combat.active = false;
    void f.adapter.syncCombatStances();
  } else f.adapter.releaseTokenVisual(f.token);
  release();
  await pending;
  delayed.mockRestore();
  if (change === 'combat-end') expect(f.data.current).toBe('idle');
  else expect(f.adapter._tokenAnimationData.has(f.token)).toBe(false);
});
