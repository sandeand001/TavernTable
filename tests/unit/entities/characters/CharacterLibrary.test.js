import { CharacterLibrary } from '../../../../src/entities/characters/CharacterLibrary.js';
import snapshot from '../../../../assets/data/srd2014.json';

const catalog = [
  {
    id: 'item:shield',
    kind: 'item',
    name: 'Shield',
    equipmentType: 'shield',
    armor: { base: 2 },
    automation: 'equipment',
  },
  {
    id: 'item:chain-mail',
    kind: 'item',
    name: 'Chain Mail',
    equipmentType: 'armor',
    armor: { base: 16, dexterity: false },
    automation: 'equipment',
  },
  {
    id: 'item:leather',
    kind: 'item',
    name: 'Leather',
    equipmentType: 'armor',
    armor: { base: 11, dexterity: true },
    automation: 'equipment',
  },
  {
    id: 'magic:ring-of-protection',
    kind: 'item',
    name: 'Ring of Protection',
    equipmentType: 'magic',
    requiresAttunement: true,
    effects: { ac: 1, saves: 1 },
    automation: 'effects',
  },
];

beforeEach(() => localStorage.clear());

test('NPC copies receive independent numbered sheets with the current character and resource state', () => {
  const options = {
    ruleset: '2014',
    catalog: snapshot.entries,
    classes: snapshot.classes,
    storage: localStorage,
  };
  const library = new CharacterLibrary(options);
  const source = library.create('Guard', { characterKind: 'npc', tokenAppearance: 'knight' });
  library.edit(source, {
    classId: 'wizard',
    level: 5,
    hp: { current: 4, temp: 3 },
    conditions: ['prone'],
    slotsUsed: [1, 0, 0, 0, 0, 0, 0, 0, 0],
    swimSpeed: 20,
    climbSpeed: 10,
    burrowSpeed: 5,
  });
  const spell = library.add(source, 'spell:mage-hand');
  library.layouts.savePage(source, 'combat', {
    sectionOrder: ['favorites'],
    cardOrder: {},
    favorites: [`spell:${spell}`],
  });
  library.rest.setResourceRemaining(source, 'arcane-recovery', 0);
  const ability = library.actions.upsert(source, {
    name: 'Copy ability',
    cost: 'action',
    maximum: 3,
    reset: 'manual',
  });
  library.actions.setRemaining(source, ability, 1);
  const copied = library.copyNpc(source);
  expect(copied).not.toBe(source);
  expect(library.get(source).name).toBe('Guard 1');
  expect(library.get(copied)).toMatchObject({
    name: 'Guard 2',
    hp: { current: 4, temp: 3 },
    conditions: ['prone'],
    slotsUsed: [1, 0, 0, 0, 0, 0, 0, 0, 0],
    swimSpeed: 20,
    climbSpeed: 10,
    burrowSpeed: 5,
  });
  expect(
    library.rest.status(copied).resources.find((entry) => entry.id === 'arcane-recovery').remaining
  ).toBe(0);
  expect(library.actions.list(copied).find((entry) => entry.id === ability).remaining).toBe(1);
  expect(library.layouts.snapshot(copied).pages).toEqual(library.layouts.snapshot(source).pages);
  library.adjustHitPoints(copied, 'damage', 4);
  expect(library.get(source).hp).toEqual({ max: 10, current: 4, temp: 3 });
  expect(library.get(copied).hp.current).toBe(3);
  const reopened = new CharacterLibrary(options);
  const third = reopened.copyNpc(copied);
  expect(reopened.get(third).name).toBe('Guard 3');
  reopened.delete(third);
  expect(reopened.get(reopened.copyNpc(source)).name).toBe('Guard 4');
  reopened.delete(source);
  expect(reopened.get(reopened.copyNpc(copied)).name).toBe('Guard 5');
});

test('copying a player character is rejected without creating another saved sheet', () => {
  const library = new CharacterLibrary({ ruleset: '2014', catalog, storage: localStorage });
  const id = library.create('Player');
  expect(() => library.copyNpc(id)).toThrow(/NPC/);
  expect(library.list()).toHaveLength(1);
});

test('single-character imports start independent copy families and reject invalid numbering metadata', () => {
  const library = new CharacterLibrary({ ruleset: '2014', catalog, storage: localStorage });
  const original = library.create('Guard', { characterKind: 'npc', tokenAppearance: 'knight' });
  const copy = library.copyNpc(original);
  const backup = JSON.parse(library.export(copy));
  const imported = library.import(JSON.stringify(backup));
  expect(library.get(imported).name).toBe('Guard 2');
  expect(library.get(imported).duplicateGroup).toBeUndefined();
  backup.character.duplicateGroup.number = '2';
  expect(() => library.import(JSON.stringify(backup))).toThrow('Invalid NPC copy numbering');
});

test('failed copy writes restore both the original name and all partially written copy records', () => {
  const library = new CharacterLibrary({ ruleset: '2014', catalog, storage: localStorage });
  const id = library.create('Guard', { characterKind: 'npc', tokenAppearance: 'knight' });
  const before = library.get(id);
  const length = localStorage.length;
  const setItem = Storage.prototype.setItem;
  let writes = 0;
  const failure = jest
    .spyOn(Storage.prototype, 'setItem')
    .mockImplementation(function (key, value) {
      if (++writes === 5) throw new Error('Quota full');
      return setItem.call(this, key, value);
    });
  try {
    expect(() => library.copyNpc(id)).toThrow(/previous data was restored/);
    expect(library.get(id)).toEqual(before);
    expect(localStorage.length).toBe(length);
  } finally {
    failure.mockRestore();
  }
  expect(library.get(library.copyNpc(id)).name).toBe('Guard 2');
});

test('campaign roster metadata survives reopening and character backup import', () => {
  const options = { ruleset: '2014', catalog, storage: localStorage };
  const library = new CharacterLibrary(options);
  const id = library.create('Gate guard', {
    characterKind: 'npc',
    tokenAppearance: 'knight',
    disposition: 'friendly',
  });
  const reopened = new CharacterLibrary(options);
  expect(reopened.get(id)).toMatchObject({
    characterKind: 'npc',
    tokenAppearance: 'knight',
    disposition: 'friendly',
  });
  const importedId = reopened.import(reopened.export(id));
  expect(reopened.get(importedId)).toMatchObject({
    name: 'Gate guard',
    characterKind: 'npc',
    tokenAppearance: 'knight',
    disposition: 'friendly',
  });
});

test('campaign roster metadata rejects unsupported appearances and character groups', () => {
  const library = new CharacterLibrary({ ruleset: '2014', catalog, storage: localStorage });
  expect(() => library.create('Invalid', { tokenAppearance: 'missing-model' })).toThrow();
  expect(() => library.create('Invalid', { characterKind: 'monster' })).toThrow();
  expect(() =>
    library.create('Invalid', { characterKind: 'npc', disposition: 'unknown' })
  ).toThrow();
  expect(library.list()).toHaveLength(0);
});

/* eslint-disable camelcase -- NPC fixture preserves the provider schema. */
const npcEntry = {
  id: 'monster:test-guard',
  kind: 'monster',
  ruleset: '2014',
  name: 'Test Guard',
  description: ['A test guard.', 'Test action: a manual attack.'],
  automation: 'reference',
  statBlock: {
    fields: {
      name: 'Test Guard',
      armor_class: 17,
      hit_points: 38,
      walk: 25,
      fly: 10,
      hover: false,
      alignment: 'neutral',
      challenge_rating: '5.000',
      proficiency_bonus: null,
      initiative_bonus: 5,
      ability_score_strength: 16,
      ability_score_dexterity: 14,
      ability_score_constitution: 13,
      ability_score_intelligence: 10,
      ability_score_wisdom: 12,
      ability_score_charisma: 8,
      saving_throw_dexterity: 5,
      skill_bonus_perception: 4,
      skill_bonus_stealth: 5,
    },
    children: [{ collection: 'CreatureAction', fields: { name: 'Test action' }, children: [] }],
  },
};

/* eslint-enable camelcase */

test('NPC statblocks populate supported stats and retain their complete source across backups', () => {
  const library = new CharacterLibrary({
    ruleset: '2014',
    catalog: [...catalog, npcEntry],
    storage: localStorage,
  });
  const id = library.create('My guard', { characterKind: 'npc', tokenAppearance: 'knight' });
  library.add(id, npcEntry.id, { replaceNpc: true });
  expect(library.get(id)).toMatchObject({
    name: 'My guard',
    tokenAppearance: 'knight',
    abilities: { strength: 16, dexterity: 14 },
    hp: { max: 38, current: 38, temp: 0 },
    speed: 25,
    fallTraits: { flySpeed: 10 },
    npcStatBlock: npcEntry,
  });
  expect(library.stats(id)).toMatchObject({
    armorClass: 17,
    initiative: 5,
    proficiencyBonus: 3,
    saves: { dexterity: 5 },
    skills: { perception: 4, stealth: 5 },
  });
  const copied = library.import(library.export(id));
  expect(library.get(copied).npcStatBlock).toEqual(npcEntry);
  expect(library.stats(copied).armorClass).toBe(17);
});

test('NPC statblocks require an NPC and explicit replacement approval without changing rejected records', () => {
  const library = new CharacterLibrary({
    ruleset: '2014',
    catalog: [...catalog, npcEntry],
    storage: localStorage,
  });
  const pc = library.create('Player');
  const npc = library.create('Guard', { characterKind: 'npc', tokenAppearance: 'knight' });
  const before = library.get(npc);
  expect(() => library.add(pc, npcEntry.id, { replaceNpc: true })).toThrow(/NPC/);
  expect(() => library.add(npc, npcEntry.id)).toThrow(/confirm/i);
  expect(library.get(npc)).toEqual(before);
});

test.each(['2014', '2024'])(
  '%s manual movement speeds persist through reopening and backups while zero modes disappear',
  (ruleset) => {
    const options = { ruleset, catalog, storage: localStorage };
    const library = new CharacterLibrary(options);
    const id = library.create('Explorer');
    library.edit(id, { swimSpeed: 30, climbSpeed: 20, burrowSpeed: 10 });
    const reopened = new CharacterLibrary(options);
    const imported = reopened.import(reopened.export(id));
    for (const characterId of [id, imported])
      expect(reopened.stats(characterId).movementSpeeds).toEqual({
        walk: 30,
        swim: 30,
        climb: 20,
        burrow: 10,
      });
    reopened.edit(id, { swimSpeed: 0, climbSpeed: 0, burrowSpeed: 0 });
    expect(reopened.stats(id).movementSpeeds).toEqual({ walk: 30 });
  }
);

test('NPC movement speeds remain editable and explicit zero survives a current backup', () => {
  const source = JSON.parse(JSON.stringify(npcEntry));
  Object.assign(source.statBlock.fields, { swim: 30, climb: 20, burrow: 10 });
  const library = new CharacterLibrary({
    ruleset: '2014',
    catalog: [...catalog, source],
    storage: localStorage,
  });
  const id = library.create('Explorer', { characterKind: 'npc' });
  library.add(id, source.id, { replaceNpc: true });
  expect(library.get(id)).toMatchObject({ swimSpeed: 30, climbSpeed: 20, burrowSpeed: 10 });
  library.edit(id, { swimSpeed: 0, climbSpeed: 0, burrowSpeed: 0 });
  const imported = library.import(library.export(id));
  expect(library.get(imported)).toMatchObject({ swimSpeed: 0, climbSpeed: 0, burrowSpeed: 0 });
  expect(library.stats(imported).movementSpeeds).toEqual({ walk: 25, fly: 10 });
  expect(library.get(imported).npcStatBlock).toEqual(source);
});

test.each(['2014', '2024'])(
  '%s explicit movement modifiers persist without changing base speeds or granting missing abilities',
  (ruleset) => {
    const options = { ruleset, catalog, storage: localStorage };
    const library = new CharacterLibrary(options);
    const id = library.create('Modified explorer');
    const movementModifiers = {
      speedBonusFeet: 10,
      speedMultiplier: 0.5,
      ignoreNonmagicalDifficultTerrain: true,
    };
    library.edit(id, {
      speed: 35,
      swimSpeed: 30,
      climbSpeed: 20,
      burrowSpeed: 10,
      movementModifiers,
    });
    const reopened = new CharacterLibrary(options);
    const imported = reopened.import(reopened.export(id));
    for (const characterId of [id, imported]) {
      expect(reopened.get(characterId)).toMatchObject({
        speed: 35,
        swimSpeed: 30,
        climbSpeed: 20,
        burrowSpeed: 10,
        movementModifiers,
      });
      expect(reopened.stats(characterId).movementSpeeds).toEqual({
        walk: 22,
        swim: 20,
        climb: 15,
        burrow: 10,
      });
    }
    const before = reopened.get(id);
    expect(() => reopened.edit(id, { movementModifiers: { speedMultiplier: -1 } })).toThrow(
      /movement|multiplier/i
    );
    expect(reopened.get(id)).toEqual(before);
    reopened.edit(id, { movementModifiers: { speedMultiplier: 0 } });
    expect(reopened.stats(id).movementSpeeds).toEqual({});
  }
);

test.each([
  ['swimSpeed', -1],
  ['climbSpeed', 1.5],
  ['burrowSpeed', 1001],
  ['swimSpeed', null],
])('invalid manual %s speed %s leaves the saved character unchanged', (key, value) => {
  const library = new CharacterLibrary({ ruleset: '2014', catalog, storage: localStorage });
  const id = library.create('Unchanged explorer');
  const before = library.get(id);
  expect(() => library.edit(id, { [key]: value })).toThrow(/whole number/);
  expect(library.get(id)).toEqual(before);
});

test.each(['swim', 'climb', 'burrow'])(
  'NPC statblocks reject an invalid %s speed atomically',
  (mode) => {
    const source = JSON.parse(JSON.stringify(npcEntry));
    source.statBlock.fields[mode] = -1;
    const library = new CharacterLibrary({
      ruleset: '2014',
      catalog: [...catalog, source],
      storage: localStorage,
    });
    const id = library.create('Unchanged NPC', { characterKind: 'npc' });
    const before = library.get(id);
    expect(() => library.add(id, source.id, { replaceNpc: true })).toThrow(/NPC speed/);
    expect(library.get(id)).toEqual(before);
  }
);

test('a failed NPC import restores both the previous character and its companion records', () => {
  const library = new CharacterLibrary({
    ruleset: '2014',
    catalog: [...catalog, npcEntry],
    storage: localStorage,
  });
  const id = library.create('Unchanged NPC', { characterKind: 'npc' });
  const rows = () =>
    Object.fromEntries(
      Array.from({ length: localStorage.length }, (_, index) => {
        const key = localStorage.key(index);
        return [key, localStorage.getItem(key)];
      })
    );
  const before = rows();
  const setItem = Storage.prototype.setItem;
  let failed = false;
  const writes = jest.spyOn(Storage.prototype, 'setItem').mockImplementation(function (key, value) {
    if (!failed && key === `taverntable.character-rest.v1.${id}`) {
      failed = true;
      throw new Error('NPC resource write failed');
    }
    return setItem.call(this, key, value);
  });
  try {
    expect(() => library.add(id, npcEntry.id, { replaceNpc: true })).toThrow(
      /previous data was restored/
    );
    expect(rows()).toEqual(before);
  } finally {
    writes.mockRestore();
  }
});

test('the chosen draw weapon follows its slot replacement and survives reopening', () => {
  const options = {
    ruleset: '2014',
    catalog: snapshot.entries,
    classes: snapshot.classes,
    storage: localStorage,
  };
  const library = new CharacterLibrary(options);
  const id = library.create('Weapon selection');
  const sword = library.add(id, 'item:longsword', { equip: true });
  library.edit(id, { visualWeaponId: sword });
  const axe = library.add(id, 'item:battleaxe', { equip: true });
  const shield = library.add(id, 'item:shield', { equip: true });
  expect(new CharacterLibrary(options).get(id).visualWeaponId).toBe(axe);
  expect(library.get(id).equipment.find((item) => item.id === sword).equipped).toBe(false);
  expect(() => library.edit(id, { visualWeaponId: shield })).toThrow(/equipped weapon/i);
  library.equip(id, axe, false);
  expect(library.get(id).visualWeaponId).toBe('');
  library.equip(id, sword, true);
  library.edit(id, { visualWeaponId: sword });
  library.remove(id, sword);
  expect(library.get(id).visualWeaponId).toBe('');
});

test('importing overlapping legacy weapons keeps the selected occupant and never deletes gear', () => {
  const library = new CharacterLibrary({
    ruleset: '2014',
    catalog: snapshot.entries,
    classes: snapshot.classes,
    storage: localStorage,
  });
  const id = library.create('Old loadout');
  const sword = library.add(id, 'item:longsword');
  const axe = library.add(id, 'item:battleaxe');
  const dagger = library.add(id, 'item:dagger');
  const backup = JSON.parse(library.export(id));
  for (const item of backup.character.equipment) item.equipped = true;
  for (const chosen of [axe, '']) {
    backup.character.visualWeaponId = chosen;
    const restored = library.get(library.import(JSON.stringify(backup)));
    expect(restored.equipment).toHaveLength(3);
    expect(restored.equipment.filter((item) => item.equipped).map((item) => item.id)).toEqual([
      chosen || sword,
      dagger,
    ]);
  }
});

test('health adjustments absorb temporary HP, cap healing and never persist negative HP', () => {
  const library = new CharacterLibrary({
    ruleset: '2014',
    storage: globalThis.localStorage,
    catalog,
  });
  const id = library.create('Mira');
  library.edit(id, { hp: { max: 30, current: 20, temp: 5 } });
  library.adjustHitPoints(id, 'damage', 8);
  expect(library.get(id).hp).toEqual({ max: 30, current: 17, temp: 0 });
  library.adjustHitPoints(id, 'heal', 100);
  expect(library.get(id).hp).toEqual({ max: 30, current: 30, temp: 0 });
  library.adjustHitPoints(id, 'damage', 100);
  expect(
    new CharacterLibrary({ ruleset: '2014', storage: globalThis.localStorage, catalog }).get(id).hp
  ).toEqual({ max: 30, current: 0, temp: 0 });
});

test('a shield changes AC only while equipped and removing it restores the prior value', () => {
  const library = new CharacterLibrary({ ruleset: '2014', catalog, storage: localStorage });
  const id = library.create('Aster');
  library.edit(id, { abilities: { dexterity: 14 } });
  const shield = library.add(id, 'item:shield');
  expect(library.stats(id).armorClass).toBe(12);
  library.equip(id, shield, true);
  expect(library.stats(id).armorClass).toBe(14);
  library.equip(id, shield, false);
  expect(library.stats(id).armorClass).toBe(12);
});

test('armor replaces the unarmored formula and equipping new armor replaces the old suit', () => {
  const library = new CharacterLibrary({ ruleset: '2014', catalog, storage: localStorage });
  const id = library.create('Aster');
  library.edit(id, { abilities: { dexterity: 14 } });
  const chain = library.add(id, 'item:chain-mail');
  library.equip(id, chain, true);
  expect(library.stats(id).armorClass).toBe(16);
  const leather = library.add(id, 'item:leather');
  library.equip(id, leather, true);
  expect(library.stats(id).armorClass).toBe(13);
  expect(library.get(id).equipment.find((item) => item.id === chain).equipped).toBe(false);
});

test('a worn attunement item grants its bonus only after attunement and removes it when unattuned', () => {
  const library = new CharacterLibrary({ ruleset: '2014', catalog, storage: localStorage });
  const id = library.create('Aster');
  const ring = library.add(id, 'magic:ring-of-protection');
  library.equip(id, ring, true);
  expect(library.stats(id).armorClass).toBe(10);
  library.attune(id, ring, true);
  expect(library.stats(id).armorClass).toBe(11);
  library.attune(id, ring, false);
  expect(library.stats(id).armorClass).toBe(10);
});

test('editable core character data survives a new library instance', () => {
  const library = new CharacterLibrary({
    ruleset: '2014',
    catalog: snapshot.entries,
    classes: snapshot.classes,
    storage: localStorage,
  });

  const id = library.create('Aster');
  library.edit(id, {
    name: 'Mira',
    classId: 'wizard',
    level: 5,
    ancestry: 'Human',
    abilities: { intelligence: 16 },
    hp: { max: 32, current: 18, temp: 5 },
    notes: 'North gate expedition.',
  });
  const reopened = new CharacterLibrary({
    ruleset: '2014',
    catalog: snapshot.entries,
    classes: snapshot.classes,
    storage: localStorage,
  });
  expect(reopened.get(id)).toMatchObject({
    name: 'Mira',
    classId: 'wizard',
    level: 5,
    ancestry: 'Human',
    abilities: { intelligence: 16, strength: 10 },
    hp: { max: 32, current: 18, temp: 5 },
    notes: 'North gate expedition.',
  });
});

test('2014 derived modifiers, skills, saves and spell DC follow abilities and level', () => {
  const library = new CharacterLibrary({
    ruleset: '2014',
    catalog: snapshot.entries,
    classes: snapshot.classes,
    storage: localStorage,
  });
  const id = library.create('Mira');
  library.edit(id, {
    classId: 'wizard',
    level: 5,
    abilities: { dexterity: 14, intelligence: 16 },
    skills: { arcana: 1, perception: 2 },
    saveOverrides: { strength: true },
  });
  expect(library.stats(id)).toMatchObject({
    abilityModifiers: { dexterity: 2, intelligence: 3 },
    proficiencyBonus: 3,
    initiative: 2,
    skills: { arcana: 6, perception: 6 },
    saves: { intelligence: 6, wisdom: 3, strength: 3 },
    spellAttack: 6,
    spellSaveDC: 14,
  });
  library.edit(id, { level: 9 });
  expect(library.stats(id)).toMatchObject({
    proficiencyBonus: 4,
    skills: { arcana: 7 },
    spellAttack: 7,
    spellSaveDC: 15,
  });
});

test('derived stats can reuse a parsed character snapshot without rereading storage', () => {
  const storage = {
    get length() {
      return localStorage.length;
    },
    getItem: jest.fn((key) => localStorage.getItem(key)),
    setItem: (key, value) => localStorage.setItem(key, value),
    removeItem: (key) => localStorage.removeItem(key),
    key: (index) => localStorage.key(index),
  };
  const library = new CharacterLibrary({
    ruleset: '2014',
    catalog: snapshot.entries,
    classes: snapshot.classes,
    storage,
  });
  const id = library.create('Mira');
  library.edit(id, { classId: 'wizard', abilities: { intelligence: 16 } });
  const character = library.get(id);
  storage.getItem.mockClear();

  expect(library.stats(character)).toMatchObject({
    abilityModifiers: { intelligence: 3 },
    spellSaveDC: 13,
  });
  expect(storage.getItem).not.toHaveBeenCalled();
});

test('spell details reuse a parsed character and precomputed stats without rereading storage', () => {
  const storage = {
    get length() {
      return localStorage.length;
    },
    getItem: jest.fn((key) => localStorage.getItem(key)),
    setItem: (key, value) => localStorage.setItem(key, value),
    removeItem: (key) => localStorage.removeItem(key),
    key: (index) => localStorage.key(index),
  };
  const library = new CharacterLibrary({
    ruleset: '2014',
    catalog: snapshot.entries,
    classes: snapshot.classes,
    storage,
  });
  const id = library.create('Mira');
  library.edit(id, { classId: 'wizard', abilities: { intelligence: 16 } });
  const fireball = library.add(id, 'spell:fireball');
  const character = library.get(id);
  const stats = library.stats(character);
  storage.getItem.mockClear();

  expect(library.spell(character, fireball, 3, stats)).toMatchObject({
    saveDC: 13,
    damage: [{ notation: '8d6', type: 'Fire' }],
  });
  expect(storage.getItem).not.toHaveBeenCalled();
});

test('equipped magical weapons derive attacks and damage from ability, proficiency and enhancement', () => {
  const library = new CharacterLibrary({
    ruleset: '2014',
    catalog: snapshot.entries,
    classes: snapshot.classes,
    storage: localStorage,
  });
  const id = library.create('Aster');
  library.edit(id, { level: 5, abilities: { strength: 16, dexterity: 14 } });
  const weapon = library.add(id, 'enhanced:longsword:1');
  library.equip(id, weapon, true);
  expect(library.stats(id).attacks).toEqual([
    expect.objectContaining({
      name: 'Longsword +1',
      attackBonus: 7,
      damage: '1d8+4',
      proficient: true,
    }),
  ]);
  library.edit(id, { classId: 'wizard' });
  expect(library.stats(id).attacks[0]).toMatchObject({
    attackBonus: 4,
    damage: '1d8+4',
    proficient: false,
  });
});

test('adding and preparing a spell creates derived casting data and casting spends real slots', () => {
  const library = new CharacterLibrary({
    ruleset: '2014',
    catalog: snapshot.entries,
    classes: snapshot.classes,
    storage: localStorage,
  });
  const id = library.create('Mira');
  library.edit(id, { classId: 'wizard', level: 5, abilities: { intelligence: 16 } });
  const fireball = library.add(id, 'spell:fireball');
  expect(library.stats(id).spellSlots[2]).toMatchObject({
    level: 3,
    max: 2,
    used: 0,
    remaining: 2,
  });
  library.prepare(id, fireball, true);
  expect(library.spell(id, fireball, 3)).toMatchObject({
    saveDC: 14,
    saveAbility: 'dexterity',
    damage: [{ notation: '8d6', type: 'Fire' }],
  });
  library.cast(id, fireball, 3);
  expect(library.stats(id).spellSlots[2].remaining).toBe(1);
  library.cast(id, fireball, 3);
  expect(library.stats(id).spellSlots[2].remaining).toBe(0);
  expect(() => library.cast(id, fireball, 3)).toThrow(/slot/i);
  expect(library.stats(id).spellSlots[2].remaining).toBe(0);
});

test('a saved character can be backed up, deleted and restored without losing equipment state', () => {
  const library = new CharacterLibrary({ ruleset: '2014', catalog, storage: localStorage });
  const id = library.create('Aster');
  const shield = library.add(id, 'item:shield');
  library.equip(id, shield, true);
  const backup = library.export(id);
  expect(library.list()).toEqual([expect.objectContaining({ id, name: 'Aster' })]);
  library.delete(id);
  expect(library.list()).toEqual([]);
  const restored = library.import(backup);
  expect(restored).not.toBe(id);
  expect(library.get(restored).equipment).toHaveLength(1);
  expect(library.stats(restored).armorClass).toBe(12);
});

test('equipment quantities and removal update carried weight and reverse equipped modifiers', () => {
  const library = new CharacterLibrary({
    ruleset: '2014',
    catalog: snapshot.entries,
    classes: snapshot.classes,
    storage: localStorage,
  });
  const id = library.create('Aster');
  const shield = library.add(id, 'item:shield');
  library.equip(id, shield, true);
  library.setItem(id, shield, { quantity: 2 });
  expect(library.stats(id)).toMatchObject({ armorClass: 12, carriedWeight: 12 });
  library.remove(id, shield);
  expect(library.stats(id)).toMatchObject({ armorClass: 10, carriedWeight: 0 });
  expect(library.get(id).equipment).toHaveLength(0);
});

test('a long rest restores HP and spell slots while retaining prepared spell choices', () => {
  const library = new CharacterLibrary({
    ruleset: '2014',
    catalog: snapshot.entries,
    classes: snapshot.classes,
    storage: localStorage,
  });
  const id = library.create('Mira');
  library.edit(id, {
    classId: 'wizard',
    level: 5,
    abilities: { intelligence: 16 },
    hp: { max: 32, current: 5, temp: 4 },
  });
  const fly = library.add(id, 'spell:fly');
  library.prepare(id, fly, true);
  library.cast(id, fly, 3);
  expect(library.get(id).concentration).toBe(fly);
  library.longRest(id);
  expect(library.get(id)).toMatchObject({
    hp: { max: 32, current: 32, temp: 0 },
    slotsUsed: Array(9).fill(0),
    concentration: '',
    spells: [{ id: fly, entryId: 'spell:fly', prepared: true }],
  });
});

test('active ability items recalculate derived values without changing base scores or stacking duplicates', () => {
  const library = new CharacterLibrary({
    ruleset: '2014',
    catalog: snapshot.entries,
    classes: snapshot.classes,
    storage: localStorage,
  });
  const id = library.create('Aster');
  const gauntlets = library.add(id, 'magic:gauntlets-of-ogre-power');
  library.equip(id, gauntlets, true);
  library.attune(id, gauntlets, true);
  for (let index = 0; index < 2; index++) {
    const ring = library.add(id, 'magic:ring-of-protection');
    library.equip(id, ring, true);
    library.attune(id, ring, true);
  }
  expect(library.stats(id)).toMatchObject({
    abilityScores: { strength: 19 },
    abilityModifiers: { strength: 4 },
    armorClass: 11,
  });
  expect(library.get(id).abilities.strength).toBe(10);
  const cloak = library.add(id, 'magic:cloak-of-protection');
  expect(() => library.attune(id, cloak, true)).toThrow(/three/i);
  library.equip(id, gauntlets, false);
  expect(library.stats(id).abilityScores.strength).toBe(10);
});

test('invalid backups cannot overwrite or partially change existing characters', () => {
  const library = new CharacterLibrary({ ruleset: '2014', catalog, storage: localStorage });
  const id = library.create('Aster');
  const backup = library.export(id);
  const malformed = JSON.parse(backup);
  malformed.character.abilities.dexterity = 99;
  expect(() => library.import(JSON.stringify(malformed))).toThrow();
  expect(() => library.import('not json')).toThrow();
  malformed.version = 2;
  expect(() => library.import(JSON.stringify(malformed))).toThrow();
  expect(library.export(id)).toBe(backup);
  expect(library.list()).toHaveLength(1);
});

test('a storage write failure preserves the last saved character rather than losing it', () => {
  const library = new CharacterLibrary({ ruleset: '2014', catalog, storage: localStorage });
  const id = library.create('Aster');
  const original = library.export(id);
  const write = jest.spyOn(Storage.prototype, 'setItem').mockImplementationOnce(() => {
    throw new DOMException('Storage full', 'QuotaExceededError');
  });
  try {
    expect(() => library.edit(id, { name: 'Unsaved name' })).toThrow('Storage full');
    expect(library.export(id)).toBe(original);
  } finally {
    write.mockRestore();
  }
});
