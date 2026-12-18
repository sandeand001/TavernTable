import { CharacterLibrary } from '../../../../../src/entities/characters/CharacterLibrary.js';
import { resolveMeleeAttack } from '../../../../../src/entities/characters/combat/AttackResolution.js';
import snapshot from '../../../../../assets/data/srd2014.json';

let library;
let actor;
let target;

beforeEach(() => {
  localStorage.clear();
  library = new CharacterLibrary({
    ruleset: '2014',
    catalog: snapshot.entries,
    classes: snapshot.classes,
    storage: localStorage,
  });
  actor = {
    id: 'attacker',
    characterSheetId: library.create('Attacker'),
    world: { x: 1.5, y: 0, z: 1.5 },
    facingAngle: 0,
  };
  target = {
    id: 'target',
    characterSheetId: library.create('Target'),
    world: { x: 2.5, y: 0, z: 1.5 },
    facingAngle: Math.PI,
  };
  library.add(actor.characterSheetId, 'item:longsword', { equip: true });
  library.edit(target.characterSheetId, { acBonus: -10 });
});

function attack(naturalD20, total) {
  return {
    roll: { attack: true },
    targetingSelection: {
      manual: false,
      mode: 'melee',
      targets: [{ tokenId: target.id, count: 1, name: 'Target' }],
    },
    targetRolls: [
      {
        tokenId: target.id,
        summary: {
          label: 'Attack',
          total,
          breakdown: 'A display string, not an outcome source',
          ...(naturalD20 === undefined ? {} : { naturalD20 }),
        },
      },
    ],
  };
}

test('AC-zero targets receive a pinned contact snapshot without changing HP or resources', () => {
  const before = library.get(target.characterSheetId);
  const result = resolveMeleeAttack({ action: attack(2, 7), library, actor, target });
  expect(result.resolution).toEqual({ targetId: 'target', result: 'hit' });
  expect(result.contact).toEqual({
    targetId: 'target',
    result: 'hit',
    origin: { x: 2.5, y: 0, z: 1.5 },
    mapId: 'map-main',
    facingAngle: Math.PI,
    weapon: 'sword',
  });
  target.world.x = 9;
  expect(result.contact.origin.x).toBe(2.5);
  expect(library.get(target.characterSheetId)).toEqual(before);
  expect(JSON.stringify(result)).not.toMatch(/armorClass|spell|hp|equipment/);
});

test('a Dexterity-range miss commits an arc-matched dodge without inventing a hit or spending resources', () => {
  const defender = library.get(target.characterSheetId);
  library.edit(defender.id, {
    acBonus: 0,
    abilities: { ...defender.abilities, dexterity: 20 },
  });
  const action = {
    ...attack(9, 14),
    visual: { actionId: 'combat-blade-cycle-a', animationKey: 'combatBladeCycleStep' },
  };
  const before = library.get(defender.id);
  const result = resolveMeleeAttack({ action, library, actor, target });
  expect(result.resolution).toEqual({ targetId: target.id, result: 'miss' });
  expect(result.contact).toBeUndefined();
  expect(result.defence).toEqual({
    targetId: target.id,
    result: 'miss',
    origin: { ...target.world },
    mapId: 'map-main',
    facingAngle: Math.PI,
    weapon: 'sword',
    actionId: 'combat-evasion',
    profile: 'upper',
  });
  expect(resolveMeleeAttack({ action, library, actor, target })).toEqual(result);
  expect(library.get(defender.id)).toEqual(before);
  expect(JSON.stringify(result)).not.toMatch(/armorClass|abilities|hp|equipment/);
});

test('a thrown handaxe uses the selected weapon and only a Dexterity miss gets a dodge', () => {
  const handaxe = library.add(actor.characterSheetId, 'item:handaxe', { equip: true });
  const defender = library.get(target.characterSheetId);
  library.edit(defender.id, { acBonus: 0, abilities: { ...defender.abilities, dexterity: 20 } });
  const resolve = (natural) => {
    const action = attack(natural, 14);
    action.targetingSelection.mode = 'thrown';
    action.itemId = handaxe;
    action.visual = { actionId: 'combat-ranged-throw', animationKey: 'combatOverhandThrow' };
    return resolveMeleeAttack({ action, library, actor, target }).defence;
  };
  expect(resolve(9)).toMatchObject({
    projectile: 'thrown',
    projectileWeapon: 'handaxe',
    profile: 'upper',
  });
  expect(resolve(1)).toMatchObject({ projectileWeapon: 'handaxe', profile: 'whiff' });
});

test('a ranged spell release carries the damage type from its resource data', () => {
  const action = {
    ...attack(12, 17),
    spellEntryId: 'spell:guiding-bolt',
    visual: { actionId: 'action-cast-quick', animationKey: 'actionCastQuick' },
  };
  expect(resolveMeleeAttack({ action, library, actor, target }).contact).toMatchObject({
    projectile: 'bolt',
    damageType: 'radiant',
  });
});

test('changing the equipped sword before final resolution cannot turn a light cut into axe contact', () => {
  const attacker = library.get(actor.characterSheetId);
  library.equip(attacker.id, attacker.equipment[0].id, false);
  library.add(attacker.id, 'item:battleaxe', { equip: true });
  const action = {
    ...attack(12, 17),
    visual: { actionId: 'combat-blade-light-a', animationKey: 'combatBladeLightA' },
  };
  expect(resolveMeleeAttack({ action, library, actor, target })).toEqual({
    resolution: { targetId: target.id, result: 'hit' },
  });
});

test.each(['armor', 'shield', 'magic', 'adjustment'])(
  'an %s-only AC contribution does not masquerade as an agile dodge',
  (source) => {
    library.edit(target.characterSheetId, { acBonus: source === 'adjustment' ? 5 : 0 });
    if (source === 'armor')
      library.add(target.characterSheetId, 'item:chain-mail', { equip: true });
    if (source === 'shield') library.add(target.characterSheetId, 'item:shield', { equip: true });
    const effects =
      source === 'magic'
        ? [
            {
              kind: 'targets',
              defence: 'shield',
              characterId: target.characterSheetId,
              targetTokenIds: [target.id],
            },
          ]
        : [];
    const result = resolveMeleeAttack({
      action: {
        ...attack(6, 11),
        visual: { actionId: 'combat-blade-cycle-a', animationKey: 'combatBladeCycleStep' },
      },
      library,
      actor,
      target,
      effects,
    });
    expect(result.resolution.result).toBe('miss');
    expect(result.defence.profile).toBe(
      source === 'shield' ? 'shield' : source === 'magic' ? 'ward' : 'whiff'
    );
  }
);

test('Shield does not turn an AC-zero training target into an agile dodger', () => {
  const result = resolveMeleeAttack({
    action: {
      ...attack(2, 2),
      visual: { actionId: 'combat-blade-cycle-a', animationKey: 'combatBladeCycleStep' },
    },
    library,
    actor,
    target,
    effects: [
      {
        kind: 'targets',
        defence: 'shield',
        characterId: target.characterSheetId,
        targetTokenIds: [target.id],
      },
    ],
  });
  expect(result.resolution).toEqual({ targetId: target.id, result: 'miss' });
  expect(result.defence.profile).toBe('ward');
});

test.each(['prone', 'incapacitated', 'grappled', 'immobile'])(
  'a %s defender cannot receive a cosmetic sidestep',
  (condition) => {
    const defender = library.get(target.characterSheetId);
    library.edit(defender.id, {
      acBonus: 0,
      abilities: { ...defender.abilities, dexterity: 20 },
      ...(condition === 'immobile' ? { speed: 0 } : { conditions: [condition] }),
    });
    const result = resolveMeleeAttack({
      action: {
        ...attack(9, 14),
        visual: { actionId: 'combat-blade-cycle-a', animationKey: 'combatBladeCycleStep' },
      },
      library,
      actor,
      target,
    });
    expect(result.resolution).toEqual({ targetId: target.id, result: 'miss' });
    if (condition === 'prone') expect(result.defence).toBeUndefined();
    else expect(result.defence.profile).toBe('whiff');
  }
);

test.each([
  ['left', 'left-hand'],
  ['right', 'right-hand'],
  ['kick', 'right-foot'],
])('a committed unarmed %s hit uses striking skin, never the equipped sword', (variant, limb) => {
  const action = {
    ...attack(17, 22),
    id: 'attack:unarmed',
    kind: 'weapon',
    visual: {
      actionId: `combat-unarmed-${variant}`,
      animationKey: `combatUnarmed${variant[0].toUpperCase()}${variant.slice(1)}`,
    },
  };
  const before = library.get(actor.characterSheetId);
  const result = resolveMeleeAttack({ action, library, actor, target });
  expect(result.resolution.result).toBe('hit');
  expect(result.contact).toMatchObject({ targetId: target.id, limb });
  expect(result.contact).not.toHaveProperty('weapon');
  expect(library.get(actor.characterSheetId)).toEqual(before);
});

test.each([
  [1, 99, 'miss'],
  [20, -20, 'hit'],
])(
  'natural %i preserves the normal attack exception despite total %i',
  (natural, total, expected) => {
    const result = resolveMeleeAttack({ action: attack(natural, total), library, actor, target });
    expect(result.resolution.result).toBe(expected);
    expect(!!result.contact).toBe(expected === 'hit');
  }
);

test('uses effective total AC including armor, shield and custom bonuses, with ties hitting', () => {
  library.edit(target.characterSheetId, { acBonus: 2 });
  library.add(target.characterSheetId, 'item:chain-mail', { equip: true });
  library.add(target.characterSheetId, 'item:shield', { equip: true });
  expect(library.stats(target.characterSheetId).armorClass).toBe(20);
  expect(
    resolveMeleeAttack({ action: attack(9, 19), library, actor, target }).resolution.result
  ).toBe('miss');
  expect(
    resolveMeleeAttack({ action: attack(10, 20), library, actor, target }).resolution.result
  ).toBe('hit');
});

test('does not parse legacy roll text to invent a kept d20', () => {
  const action = attack(undefined, 25);
  action.targetRolls[0].summary.breakdown = '1d20 [20] + 5 = 25';
  expect(resolveMeleeAttack({ action, library, actor, target })).toEqual({
    resolution: { targetId: 'target', result: 'pending' },
  });
});

test('waits for available defensive reactions instead of prematurely showing a hit', () => {
  library.edit(target.characterSheetId, { classId: 'wizard', level: 1 });
  const spell = library.add(target.characterSheetId, 'spell:shield');
  library.prepare(target.characterSheetId, spell, true);
  const action = attack(10, 15);
  expect(
    resolveMeleeAttack({ action, library, actor, target, reactionsRemaining: 1 }).resolution.result
  ).toBe('pending');
  expect(
    resolveMeleeAttack({ action, library, actor, target, reactionsRemaining: 0 }).resolution.result
  ).toBe('hit');
});

test('a declared readied reaction waits, but a generic reaction counter alone does not', () => {
  const action = attack(10, 15);
  expect(resolveMeleeAttack({ action, library, actor, target }).resolution.result).toBe('hit');
  expect(
    resolveMeleeAttack({ action, library, actor, target, readied: true }).resolution.result
  ).toBe('pending');
});

test('a spell-only reaction that cannot defend a weapon hit does not create a decision window', () => {
  library.edit(target.characterSheetId, { classId: 'wizard', level: 5 });
  const counterspell = library.add(target.characterSheetId, 'spell:counterspell');
  library.prepare(target.characterSheetId, counterspell, true);
  expect(
    resolveMeleeAttack({ action: attack(10, 15), library, actor, target }).resolution.result
  ).toBe('hit');
});

test('does not force standing or cross-map contact on an incompatible target', () => {
  library.edit(target.characterSheetId, { conditions: ['prone'] });
  expect(
    resolveMeleeAttack({ action: attack(10, 15), library, actor, target }).contact
  ).toBeUndefined();
  library.edit(target.characterSheetId, { conditions: [] });
  target.mapId = 'another-map';
  const result = resolveMeleeAttack({ action: attack(10, 15), library, actor, target });
  expect(result.resolution.result).toBe('hit');
  expect(result.contact).toBeUndefined();
});
