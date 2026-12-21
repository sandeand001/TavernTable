import { CharacterLibrary } from '../../../../src/entities/characters/CharacterLibrary.js';
import CombatSession from '../../../../src/entities/characters/CombatSession.js';
import snapshot from '../../../../assets/data/srd2014.json';
import npcPack from '../../../../assets/data/resources/srd-2014-5.1-seed.2.json';
import revisedNpcPack from '../../../../assets/data/resources/srd-2024-5.2.1-seed.2.json';

let library;
let session;
let token;

beforeEach(() => {
  localStorage.clear();
  library = new CharacterLibrary({
    ruleset: '2014',
    storage: globalThis.localStorage,
    catalog: snapshot.entries,
    classes: snapshot.classes,
  });
  token = { id: 'hero', characterSheetId: library.create('Nora') };
  session = new CombatSession({ library });
});

test('only the exact drawn item can attack; a weapon carry change does not spend the turn', () => {
  const first = library.add(token.characterSheetId, 'item:longsword', { equip: true });
  const second = library.add(token.characterSheetId, 'item:dagger', { equip: true });
  const actions = () => session.availableActions(token).map(({ id }) => id);
  expect(actions()).not.toContain(`attack:${first}`);
  expect(actions()).toContain('attack:unarmed');
  expect(() => session.prepareAction(token, `attack:${first}`)).toThrow('Draw Longsword');
  session.setWeaponDrawn(token, true);
  expect(actions()).toContain(`attack:${first}`);
  expect(actions()).not.toContain(`attack:${second}`);
  expect(() => session.prepareAction(token, `attack:${second}`)).toThrow('Stow the drawn weapon');
  session.startTurn(token);
  const before = session.status(token);
  session.setWeaponDrawn(token, false);
  expect(actions()).not.toContain(`opportunity:${first}`);
  expect(session.status(token)).toEqual(before);
  session.endTurn();
  session.startTurn(token);
  expect(actions()).not.toContain(`attack:${first}`);
  session.setWeaponDrawn(token, true);
  session.endCombat();
  expect(actions()).not.toContain(`attack:${first}`);
});

test('the mounted bow is usable when drawn and restores its saved readiness', () => {
  const itemId = library.add(token.characterSheetId, 'item:shortbow', { equip: true });
  const available = () => session.availableActions(token).map(({ id }) => id);
  expect(available()).not.toContain(`attack:${itemId}`);
  session.restore(
    {
      ...session.snapshot(),
      weaponCarry: {
        combatants: [],
        drawn: [{ tokenId: token.id, characterId: token.characterSheetId, itemId }],
      },
    },
    [token]
  );
  expect(session.snapshot().weaponCarry.drawn).toHaveLength(1);
  expect(session.weaponCarryAvailability(token, true)).toMatchObject({
    allowed: false,
    code: 'already-drawn',
  });
  expect(available()).toContain(`attack:${itemId}`);
});

test('drawing a different equipped item survives restore without changing the saved default', () => {
  const id = token.characterSheetId;
  const bow = library.add(id, 'item:shortbow', { equip: true });
  const dagger = library.add(id, 'item:dagger', { equip: true });
  library.edit(id, { visualWeaponId: bow });
  session.setWeaponDrawn(token, true, dagger);
  const restored = new CombatSession({ library });
  restored.restore(session.snapshot(), [token]);
  expect(restored.weaponCarry(token)).toMatchObject({ itemId: dagger, drawn: true });
  expect(() => restored.setWeaponDrawn(token, true, bow)).toThrow('already drawn');
  expect(restored.availableActions(token).map(({ id }) => id)).toContain(`attack:${dagger}`);
  expect(() => restored.prepareAction(token, `attack:${bow}`)).toThrow('Stow the drawn weapon');
  restored.setWeaponDrawn(token, false);
  expect(restored.weaponCarry(token)).toMatchObject({ itemId: bow, drawn: false });
  expect(library.get(id).visualWeaponId).toBe(bow);
});

test('non-weapons, unequipped and foreign items cannot displace the equipped rapier', () => {
  const id = token.characterSheetId;
  const rapier = library.add(id, 'item:rapier', { equip: true });
  const dagger = library.add(id, 'item:dagger', { equip: true });
  const shield = library.add(id, 'item:shield', { equip: true });
  const spare = library.add(id, 'item:longsword');
  const foreign = library.add(library.create('Other'), 'item:dagger', { equip: true });
  library.edit(id, { visualWeaponId: rapier });
  for (const invalid of [shield, spare, foreign]) {
    expect(() => session.setWeaponDrawn(token, true, invalid)).toThrow('currently equipped weapon');
    expect(session.weaponCarry(token).drawn).toBe(false);
  }
  session.setWeaponDrawn(token, true, dagger);
  const saved = session.snapshot();
  library.equip(id, dagger, false);
  session.restore(saved, [token]);
  library.equip(id, dagger, true);
  expect(session.weaponCarry(token)).toMatchObject({ itemId: rapier, drawn: false });
  expect(library.get(id).visualWeaponId).toBe(rapier);
});

test('initiative setup does not draw; the first turn and later enrollment draw only members', () => {
  const second = { id: 'second', characterSheetId: library.create('Second combatant') };
  const spectator = { id: 'spectator', characterSheetId: library.create('Spectator') };
  for (const actor of [token, second, spectator])
    library.add(actor.characterSheetId, 'item:longsword', { equip: true });
  session = new CombatSession({ library, getTokens: () => [token, second, spectator] });
  session.active = true;
  session.tracker = { phase: 'initiative', entries: [{ token }] };
  session._publish();
  expect(session.weaponCarry(token).drawn).toBe(false);
  session.tracker = { ...session.tracker, phase: 'turns' };
  session.startTurn(token);
  expect(session.weaponCarry(token).drawn).toBe(true);
  expect(session.weaponCarry(second).drawn).toBe(false);
  session.tracker = { ...session.tracker, entries: [{ token }, { token: second }] };
  session._publish();
  expect(session.weaponCarry(second).drawn).toBe(true);
  expect(session.weaponCarry(spectator).drawn).toBe(false);
  expect(() => session.setWeaponDrawn(second, false)).toThrow("this creature's turn");
  session.tracker = { ...session.tracker, entries: [{ token }] };
  session._publish();
  expect(session.weaponCarry(second).drawn).toBe(false);
});

test('saved free-play readiness restores and an unequipped item no longer restores as drawn', () => {
  const dagger = library.add(token.characterSheetId, 'item:dagger', { equip: true });
  session.setWeaponDrawn(token, true);
  const saved = session.snapshot();
  const recreated = { ...token };
  const restored = new CombatSession({ library });
  restored.restore(saved, [recreated]);
  expect(restored.weaponCarry(recreated)).toMatchObject({ itemId: dagger, drawn: true });
  library.equip(token.characterSheetId, dagger, false);
  expect(restored.snapshot().weaponCarry).toBeUndefined();
  library.equip(token.characterSheetId, dagger, true);
  restored.restore({ ...saved, weaponCarry: undefined }, [recreated]);
  expect(restored.weaponCarry(recreated).drawn).toBe(false);
});

function npcCombat(name) {
  const entry = npcPack.entries.find(
    (candidate) => candidate.kind === 'monster' && candidate.name === name
  );
  const library = new CharacterLibrary({
    ruleset: '2014',
    storage: localStorage,
    catalog: [
      ...snapshot.entries,
      ...npcPack.entries.filter((candidate) => candidate.kind === 'monster'),
    ],
    classes: snapshot.classes,
  });
  const id = library.create(`Saved ${name}`, { characterKind: 'npc' });
  library.add(id, entry.id, { replaceNpc: true });
  const token = { id: 'npc-statblock-token', characterSheetId: id };
  const session = new CombatSession({ library });
  session.startTurn(token);
  return { library, token, session };
}

test('applying a Goblin statblock exposes its printed attacks and damage without equipping invented items', () => {
  const { library, token, session } = npcCombat('Goblin');
  expect(session.availableActions(token)).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        label: 'Scimitar',
        roll: expect.objectContaining({ expression: '1d20+4', attack: true }),
        followups: expect.arrayContaining([expect.objectContaining({ expression: '1d6+2' })]),
      }),
      expect.objectContaining({
        label: 'Shortbow',
        roll: expect.objectContaining({ expression: '1d20+4', attack: true }),
      }),
    ])
  );
  expect(library.get(token.characterSheetId).equipment).toEqual([]);
});

test('applying a Veteran statblock exposes Multiattack rather than granting extra full actions', () => {
  const { token, session } = npcCombat('Veteran');
  expect(session.availableActions(token)).toEqual(
    expect.arrayContaining([expect.objectContaining({ label: 'Multiattack', cost: 'action' })])
  );
  expect(session.status(token).actions).toBe(1);
});

test('a conditional Veteran Multiattack records exactly its chosen sequence and spends one action', () => {
  const { token, session } = npcCombat('Veteran');
  const action = session.availableActions(token).find((entry) => entry.label === 'Multiattack');
  expect(
    action.activationOptions.map((option) => option.followups.filter((roll) => roll.attack).length)
  ).toEqual([2, 3]);
  const used = session.useAction(token, action.id, { variant: 'conditional' });
  expect(used.followups.filter((roll) => roll.attack)).toHaveLength(3);
  expect(session.status(token)).toMatchObject({ actions: 0, attacksRemaining: 0 });
  expect(session.availableActions(token).some((entry) => entry.label === 'Longsword')).toBe(false);
  session.undoLastUse(token);
  expect(session.status(token).actions).toBe(1);
});

test('a breath use cannot recharge until a later own turn, and each explicit check has one attempt', () => {
  const { library, token, session } = npcCombat('Adult Red Dragon');
  const id = token.characterSheetId;
  const breath = session.availableActions(token).find((entry) => entry.label === 'Fire Breath');
  session.useAction(token, breath.id);
  expect(session.availableActions(token).some((entry) => entry.npcRecharge)).toBe(false);
  session.endTurn();
  session.startTurn(token);
  const recharge = session.availableActions(token).find((entry) => entry.npcRecharge);
  const failed = session.prepareAction(token, recharge.id);
  session.commitAction(failed, 'Recharge: 2', {
    label: 'Recharge',
    total: 2,
    breakdown: '1d6 [2] = 2',
  });
  expect(
    library.rest.status(id).resources.find((entry) => entry.id === breath.resourceId).remaining
  ).toBe(0);
  expect(session.availableActions(token).some((entry) => entry.npcRecharge)).toBe(false);
  session.endTurn();
  session.startTurn(token);
  const ready = session.prepareAction(token, recharge.id);
  session.commitAction(ready, 'Recharge: 5', {
    label: 'Recharge',
    total: 5,
    breakdown: '1d6 [5] = 5',
  });
  expect(
    library.rest.status(id).resources.find((entry) => entry.id === breath.resourceId).remaining
  ).toBe(1);
  expect(session.status(token).actions).toBe(1);
  session.undoLastUse(token);
  expect(
    library.rest.status(id).resources.find((entry) => entry.id === breath.resourceId).remaining
  ).toBe(0);
});

test('legendary costs share a pool, stay spent on other turns and refresh only on the NPC own turn', () => {
  const { library, token, session } = npcCombat('Adult Red Dragon');
  const pool = () =>
    library.rest
      .status(token.characterSheetId)
      .resources.find((entry) => entry.name === 'Legendary actions');
  expect(session.availableActions(token).some((entry) => entry.offTurnOnly)).toBe(false);
  session.endTurn();
  const other = { id: 'other-actor', characterSheetId: library.create('Other actor') };
  session.startTurn(other);
  const tail = session.availableActions(token).find((entry) => entry.label === 'Tail Attack');
  const wing = session.availableActions(token).find((entry) => entry.label === 'Wing Attack');
  session.useAction(token, tail.id);
  session.useAction(token, wing.id);
  expect(pool().remaining).toBe(0);
  expect(session.availableActions(token).some((entry) => entry.offTurnOnly)).toBe(false);
  session.endTurn();
  session.startTurn(other);
  expect(pool().remaining).toBe(0);
  session.endTurn();
  session.startTurn(token);
  expect(pool().remaining).toBe(3);
});

test('NPC daily abilities recover on a long rest and recharge abilities also recover on a short rest', () => {
  const { library, token, session } = npcCombat('Adult Red Dragon');
  const breath = session.availableActions(token).find((entry) => entry.label === 'Fire Breath');
  const resistance = session
    .availableActions(token)
    .find((entry) => entry.label.startsWith('Legendary Resistance'));
  session.useAction(token, breath.id);
  session.useAction(token, resistance.id);
  session.endTurn();
  session.endCombat();
  library.rest.shortRest(token.characterSheetId);
  let resources = library.rest.status(token.characterSheetId).resources;
  expect(resources.find((entry) => entry.id === breath.resourceId).remaining).toBe(1);
  expect(resources.find((entry) => entry.id === resistance.resourceId).remaining).toBe(2);
  library.longRest(token.characterSheetId);
  resources = library.rest.status(token.characterSheetId).resources;
  expect(resources.find((entry) => entry.id === resistance.resourceId).remaining).toBe(3);
});

test('applying a dragon statblock exposes its limited-use combat resources', () => {
  const { library, token } = npcCombat('Adult Red Dragon');
  expect(library.rest.status(token.characterSheetId).resources).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        name: expect.stringMatching(/Fire Breath/),
        maximum: 1,
        remaining: 1,
      }),
    ])
  );
});

test.each([
  ['2014', npcPack, [4, 3, 3, 3, 1], 3],
  ['2024', revisedNpcPack, [], 2],
])(
  'the %s Mage populates declared spells, casting stats and the right pool without inventing a class',
  (ruleset, pack, slots, uses) => {
    const library = new CharacterLibrary({
      ruleset,
      catalog: pack.entries,
      classes: pack.classes,
      storage: localStorage,
    });
    const id = library.create('Imported mage', { characterKind: 'npc' });
    const source = pack.entries.find((entry) => entry.kind === 'monster' && entry.name === 'Mage');
    library.add(id, source.id, { replaceNpc: true });
    const character = library.get(id);
    expect(character.classId).toBe('');
    expect(library.stats(id)).toMatchObject({ castingAbility: 'intelligence', spellSaveDC: 14 });
    expect(
      library
        .stats(id)
        .spellSlots.filter((slot) => slot.max > 0)
        .map((slot) => slot.max)
    ).toEqual(slots);
    const fireball = character.spells.find(
      (spell) => library.catalog.get(spell.entryId).name === 'Fireball'
    );
    expect(fireball).toBeDefined();
    const token = { id: 'mage-token', characterSheetId: id };
    const combat = new CombatSession({ library });
    for (let index = 0; index < uses; index++) {
      combat.startTurn(token);
      const action = combat.availableActions(token).find((entry) => entry.label === 'Fireball');
      expect(action.usesSlot).toBe(ruleset === '2014');
      combat.useAction(token, action.id);
      combat.endTurn();
    }
    combat.startTurn(token);
    const remaining = combat.availableActions(token).find((entry) => entry.label === 'Fireball');
    expect(ruleset === '2014' ? remaining?.slotLevel > 3 : remaining === undefined).toBe(true);
    expect(library.get(id).slotsUsed[2]).toBe(ruleset === '2014' ? 3 : 0);
    const copy = library.copyNpc(id);
    expect(library.rest.status(copy).resources).toEqual(library.rest.status(id).resources);
    const imported = library.import(library.export(copy));
    expect(library.get(imported).spells).toEqual(library.get(id).spells);
    expect(library.rest.status(imported).resources).toEqual(library.rest.status(id).resources);
    if (ruleset === '2014') {
      const bolt = character.spells.find(
        (spell) => library.catalog.get(spell.entryId).name === 'Fire Bolt'
      );
      expect(library.spell(id, bolt.id).damage[0].notation).toBe('2d10');
    }
  }
);

test('reapplying an NPC block is idempotent and replacing it removes only statblock-granted spells', () => {
  const { library, token } = npcCombat('Mage');
  const source = npcPack.entries.find((entry) => entry.kind === 'monster' && entry.name === 'Mage');
  const before = library.get(token.characterSheetId).spells;
  library.add(token.characterSheetId, source.id, { replaceNpc: true });
  expect(library.get(token.characterSheetId).spells).toEqual(before);
  const manual = library.add(token.characterSheetId, 'spell:cure-wounds');
  const goblin = npcPack.entries.find(
    (entry) => entry.kind === 'monster' && entry.name === 'Goblin'
  );
  library.add(token.characterSheetId, goblin.id, { replaceNpc: true });
  expect(library.get(token.characterSheetId).spells.map((spell) => spell.id)).toEqual([manual]);
});

test('NPC cantrip targeting uses its declared caster level rather than the placeholder character level', () => {
  const source = JSON.parse(
    JSON.stringify(
      npcPack.entries.find((entry) => entry.kind === 'monster' && entry.name === 'Mage')
    )
  );
  source.statBlock.children.find((entry) => entry.fields.name === 'Spellcasting').fields.desc =
    'The mage is a 9th-level spellcaster. Its spellcasting ability is Intelligence (spell save DC 14, +6 to hit with spell attacks).\nCantrips (at will): eldritch blast';
  const library = new CharacterLibrary({
    ruleset: '2014',
    catalog: [...snapshot.entries, source],
    storage: localStorage,
  });
  const id = library.create('NPC caster', { characterKind: 'npc' });
  library.add(id, source.id, { replaceNpc: true });
  const combat = new CombatSession({ library });
  const action = combat
    .availableActions({ id: 'npc-caster', characterSheetId: id })
    .find((entry) => entry.label === 'Eldritch Blast');
  expect(action.targeting.maxTargets).toBe(2);
  expect(library.get(id).level).toBe(1);
});

test('a spell listed under an NPC Spellcasting action keeps the statblock activation cost', () => {
  const source = JSON.parse(
    JSON.stringify(
      revisedNpcPack.entries.find((entry) => entry.kind === 'monster' && entry.name === 'Mage')
    )
  );
  source.statBlock.children.find((entry) => entry.fields.name === 'Spellcasting').fields.desc =
    'The mage casts a spell using Intelligence as the spellcasting ability (spell save DC 14).\nAt Will: Misty Step';
  const library = new CharacterLibrary({
    ruleset: '2024',
    catalog: [...revisedNpcPack.entries.filter((entry) => entry.kind === 'spell'), source],
    storage: localStorage,
  });
  const id = library.create('NPC spell action', { characterKind: 'npc' });
  library.add(id, source.id, { replaceNpc: true });
  const action = new CombatSession({ library })
    .availableActions({ id: 'npc-spell-action', characterSheetId: id })
    .find((entry) => entry.kind === 'spell' && entry.label === 'Misty Step');
  expect(action.cost).toBe('action');
  expect(action.usesSlot).toBe(false);
});

test('a statblock self-only spell cannot inherit the unrestricted spell target allocation', () => {
  const { token, session } = npcCombat('Planetar');
  const action = session.availableActions(token).find((entry) => entry.label === 'Invisibility');
  expect(action.targeting).toMatchObject({
    kind: 'tokens',
    maxTargets: 1,
    requireCasterTarget: true,
  });
});

test('a saved combat session restores committed turn budgets and completed rolls without replaying pending work', () => {
  library.edit(token.characterSheetId, { level: 5 });
  session.startTurn(token);
  session.useAction(token, 'attack:unarmed');
  const scope = session.captureRoll(token);
  session.recordRoll(scope, { label: 'Check', expression: '1d20+2', rollText: 'Check: 12' });
  session.prepareAction(token, 'attack:unarmed');
  const saved = session.snapshot();
  const restoredToken = { id: token.id, characterSheetId: token.characterSheetId };
  const restored = new CombatSession({ library });
  restored.restore(saved, [restoredToken]);
  expect(restored.status(restoredToken)).toMatchObject({
    active: true,
    isTurn: true,
    actions: 0,
    attacksRemaining: 1,
    attacksAvailable: 1,
    canUndo: false,
  });
  expect(restored.pending).toBeNull();
  expect(restored.history(restoredToken)).toHaveLength(2);
  restored.useAction(restoredToken, 'attack:unarmed');
  expect(restored.status(restoredToken).attacksAvailable).toBe(0);
});

test('a small action checkpoints changed state without cloning unchanged effects', async () => {
  session.startTurn(token);
  const effect = Object.freeze({
    id: 'persistent-area',
    kind: 'point',
    origin: Object.freeze({ x: 2, y: 0, z: 3 }),
  });
  session.effects = [effect];
  let staged;
  library.withCombatSnapshot = (factory, operation) => {
    const result = operation();
    staged = factory(library);
    return Promise.resolve(result);
  };

  await session.useAction(token, 'dash');

  expect(staged.effects).not.toBe(session.effects);
  expect(staged.effects[0]).toBe(effect);
  expect(staged._state(token)).not.toBe(session._state(token));
  expect(session.effects).toEqual([effect]);
  expect(session.status(token).movement.total).toBe(60);
});

test('combat checkpoints share history records and copy only the entry changed by Undo', async () => {
  session.startTurn(token);
  await session.useAction(token, 'dash');
  session.endTurn();
  session.startTurn(token);
  const characterId = token.characterSheetId;
  const previous = session.histories.get(characterId)[0];
  let staged;
  library.withCombatSnapshot = (factory, operation) => {
    const result = operation();
    staged = factory(library);
    return Promise.resolve(result);
  };

  await session.useAction(token, 'dash');

  const current = session.histories.get(characterId)[0];
  expect(staged.histories.get(characterId)[1]).toBe(previous);
  expect(current).not.toBe(previous);
  let undoStaged;
  library.withCombatSnapshot = (factory, operation) => {
    const result = operation();
    undoStaged = factory(library);
    return Promise.resolve(result);
  };

  await session.undoLastUse(token);

  const undone = undoStaged.histories
    .get(characterId)
    .find((entry) => entry.sequence === current.sequence);
  expect(undone).not.toBe(current);
  expect(undone.undone).toBe(true);
  expect(current.undone).toBeUndefined();
});

test('manual combat shares one movement allowance across clicks and never resets it between moves', () => {
  expect(session.active).toBe(false);
  session.startTurn(token);
  const first = session.beginMovement(token, 10);
  expect(session.status(token).movement.remaining).toBe(20);
  session.finishMovement(first, 10);
  const second = session.beginMovement(token, 20);
  session.finishMovement(second, 20);
  expect(session.status(token).movement).toMatchObject({ spent: 30, remaining: 0, total: 30 });
  expect(() => session.beginMovement(token, 5)).toThrow('movement');
  session.endTurn();
  expect(session.status(token).isTurn).toBe(false);
  session.startTurn(token);
  expect(session.status(token).movement.remaining).toBe(30);
  session.endCombat();
  expect(session.active).toBe(false);
});

test.each([
  ['ground', 40, 'fly', 40, true, 80],
  ['fly', 40, 'ground', 40, false, 40],
  ['fly', 80, 'ground', 40, false, 80],
  ['fly', 20, 'ground', 20, true, 40],
])(
  '%s %i then %s %i respects the shared 40-walk/80-fly turn budget',
  (firstMode, firstDistance, nextMode, nextDistance, allowed, spent) => {
    library.edit(token.characterSheetId, { speed: 40, fallTraits: { flySpeed: 80 } });
    session.startTurn(token);
    const first = session.beginMovement(token, firstDistance, firstMode);
    session.finishMovement(first, firstDistance);
    if (allowed) {
      const next = session.beginMovement(token, nextDistance, nextMode);
      session.finishMovement(next, nextDistance);
    } else {
      expect(() => session.beginMovement(token, nextDistance, nextMode)).toThrow(
        'Not enough movement'
      );
    }
    expect(session.status(token, 'fly').movement).toMatchObject({
      total: 80,
      spent,
      remaining: 80 - spent,
    });
    expect(session.status(token, 'ground').movement.remaining).toBe(Math.max(0, 40 - spent));
    expect(session.status(token)).toMatchObject({ actions: 1, bonusActions: 1, reactions: 1 });
  }
);

test('walking, flying and Dash share spent movement while each speed keeps its own allowance', () => {
  library.edit(token.characterSheetId, { fallTraits: { flySpeed: 60 } });
  session.startTurn(token);
  const move = session.beginMovement(token, 10);
  session.finishMovement(move, 10);
  token.flightActive = true;
  expect(session.status(token).movement).toMatchObject({ base: 60, spent: 10, remaining: 50 });
  session.useAction(token, 'dash');
  expect(session.status(token).movement).toMatchObject({ total: 120, remaining: 110 });
  delete token.flightActive;
  expect(session.status(token).movement).toMatchObject({
    base: 30,
    total: 60,
    spent: 10,
    remaining: 50,
  });
  expect(library.get(token.characterSheetId).speed).toBe(30);
  const restored = new CombatSession({ library });
  restored.restore(session.snapshot(), [token]);
  token.flightActive = true;
  expect(restored.status(token).movement).toMatchObject({ total: 120, spent: 10, remaining: 110 });
});

test.each(['2014', '2024'])(
  'climbing speeds share walking, flight and Dash costs without lending movement to the ground (%s)',
  (ruleset) => {
    localStorage.clear();
    library = new CharacterLibrary({ ruleset, catalog: [], storage: localStorage });
    token = { id: 'climber', characterSheetId: library.create('Climber') };
    session = new CombatSession({ library });
    library.edit(token.characterSheetId, {
      speed: 30,
      climbSpeed: 60,
      fallTraits: { flySpeed: 40 },
    });
    session.startTurn(token);
    expect(session.climbingMovementBudget(token)).toEqual({
      allowanceFeet: 60,
      groundAllowanceFeet: 30,
      climbAllowanceFeet: 60,
    });
    const move = session.beginMovement(token, 40, 'climb');
    session.finishMovement(move, 40);
    token.surfaceHold = {};
    expect(session.status(token).movement.remaining).toBe(20);
    expect(session.status(token, 'ground').movement.remaining).toBe(0);
    expect(session.status(token, 'fly').movement.remaining).toBe(0);
    delete token.surfaceHold;
    expect(() => session.beginMovement(token, 1)).toThrow('Not enough movement');
    session.useAction(token, 'dash');
    expect(session.climbingMovementBudget(token)).toEqual({
      allowanceFeet: 80,
      groundAllowanceFeet: 20,
      climbAllowanceFeet: 80,
    });
    const restored = new CombatSession({ library });
    restored.restore(session.snapshot(), [token]);
    expect(restored.climbingMovementBudget(token)).toEqual(session.climbingMovementBudget(token));
    expect(library.get(token.characterSheetId).speed).toBe(30);
  }
);

test.each(['2014', '2024'])(
  '%s effective movement modifiers apply once to mixed speeds, Dash and standing',
  async (ruleset) => {
    localStorage.clear();
    library = new CharacterLibrary({ ruleset, catalog: [], storage: localStorage });
    token = { id: 'modified-mover', characterSheetId: library.create('Modified mover') };
    session = new CombatSession({ library });
    library.edit(token.characterSheetId, {
      speed: 35,
      climbSpeed: 20,
      swimSpeed: 30,
      burrowSpeed: 10,
      fallTraits: { flySpeed: 60 },
      movementModifiers: { speedBonusFeet: 10, speedMultiplier: 0.5 },
    });
    session.startTurn(token);
    const move = session.beginMovement(token, 10, 'swim');
    session.finishMovement(move, 10);
    expect(session.specialMovementBudget(token, 'swim')).toEqual({
      allowanceFeet: 12,
      groundAllowanceFeet: 12,
      specialAllowanceFeet: 10,
    });
    expect(session.climbingMovementBudget(token)).toEqual({
      allowanceFeet: 12,
      groundAllowanceFeet: 12,
      climbAllowanceFeet: 5,
    });
    expect(session.movementAllowance(token, 'fly')).toBe(25);
    session.useAction(token, 'dash');
    expect(session.specialMovementBudget(token, 'swim')).toEqual({
      allowanceFeet: 34,
      groundAllowanceFeet: 34,
      specialAllowanceFeet: 30,
    });
    expect(session.specialMovementBudget(token, 'burrow')).toEqual({
      allowanceFeet: 10,
      groundAllowanceFeet: 34,
      specialAllowanceFeet: 10,
    });
    library.edit(token.characterSheetId, { conditions: ['prone'] });
    expect(session.standingAvailability(token)).toMatchObject({
      allowed: true,
      cost: 11,
      maxSpeed: 22,
    });
    await session.standUp(token);
    expect(session.status(token).movement).toMatchObject({ spent: 21, remaining: 23 });
    expect(library.get(token.characterSheetId).speed).toBe(35);
  }
);

test('Extra Attack commits the action to attacks without spending bonus actions or reactions', () => {
  library.edit(token.characterSheetId, { classId: 'barbarian', level: 5 });
  const sword = library.add(token.characterSheetId, 'item:longsword');
  library.equip(token.characterSheetId, sword, true);
  session.startTurn(token);
  session.useAction(token, `attack:${sword}`);
  expect(session.status(token)).toMatchObject({
    actions: 0,
    attacksRemaining: 1,
    bonusActions: 1,
    reactions: 1,
  });
  expect(session.availableActions(token).map((action) => action.id)).toContain(`attack:${sword}`);
  expect(session.availableActions(token).map((action) => action.id)).not.toContain('dash');
  session.useAction(token, `attack:${sword}`);
  expect(session.status(token).attacksRemaining).toBe(0);
  expect(session.availableActions(token).map((action) => action.id)).not.toContain(
    `attack:${sword}`
  );
});

test('Dash spends the action and a manual movement correction does not change character speed', () => {
  session.startTurn(token);
  const move = session.beginMovement(token, 10);
  expect(() => session.endTurn()).toThrow('movement');
  session.finishMovement(move, 10);
  session.useAction(token, 'dash');
  expect(session.status(token)).toMatchObject({
    actions: 0,
    movement: { spent: 10, total: 60, remaining: 50 },
  });
  session.adjustMovement(token, 5);
  expect(session.status(token).movement.remaining).toBe(5);
  expect(library.get(token.characterSheetId).speed).toBe(30);
  expect(() => session.beginMovement(token, 10)).toThrow('movement');
});

test('2014 bonus-action casting spends its slot and permits only action cantrips as other spells that turn', () => {
  const id = token.characterSheetId;
  library.edit(id, { classId: 'wizard', level: 7, abilities: { intelligence: 16 } });
  const misty = library.add(id, 'spell:misty-step');
  const fireball = library.add(id, 'spell:fireball');
  const bolt = library.add(id, 'spell:fire-bolt');
  library.prepare(id, misty, true);
  library.prepare(id, fireball, true);
  session.startTurn(token);
  session.useAction(token, `spell:${misty}`);
  expect(session.status(token).bonusActions).toBe(0);
  expect(library.get(id).slotsUsed[1]).toBe(1);
  const available = session.availableActions(token).map((action) => action.id);
  expect(available).not.toContain(`spell:${fireball}`);
  expect(available).toContain(`spell:${bolt}`);
  session.useAction(token, `spell:${bolt}`);
  expect(session.status(token).actions).toBe(0);
});

test('Action Surge, Second Wind and off-turn reactions use their own actual pools', () => {
  const id = token.characterSheetId;
  library.edit(id, { classId: 'fighter', level: 5 });
  session.startTurn(token);
  session.useAction(token, 'dash');
  session.useAction(token, 'ability:action-surge');
  expect(session.status(token).actions).toBe(1);
  expect(
    library.rest.status(id).resources.find((resource) => resource.id === 'action-surge').remaining
  ).toBe(0);
  session.useAction(token, 'ability:second-wind');
  expect(session.status(token).bonusActions).toBe(0);
  expect(
    library.rest.status(id).resources.find((resource) => resource.id === 'second-wind').remaining
  ).toBe(0);
  session.endTurn();
  session.useAction(token, 'reaction:manual');
  expect(session.status(token).reactions).toBe(0);
  const other = { id: 'other', characterSheetId: library.create('Other') };
  session.startTurn(other);
  expect(session.status(token).reactions).toBe(0);
  session.endTurn();
  session.startTurn(token);
  expect(session.status(token).reactions).toBe(1);
});

test('undo refunds only the latest use and leaves movement and later HP changes intact', () => {
  const id = token.characterSheetId;
  library.edit(id, { classId: 'fighter', level: 5 });
  session.startTurn(token);
  const move = session.beginMovement(token, 10);
  session.finishMovement(move, 10);
  session.useAction(token, 'dash');
  session.useAction(token, 'ability:second-wind');
  library.edit(id, { hp: { current: 3 } });
  session.undoLastUse(token);
  expect(session.status(token)).toMatchObject({
    actions: 0,
    bonusActions: 1,
    movement: { spent: 10, total: 60, remaining: 50 },
  });
  expect(library.get(id).hp.current).toBe(3);
  expect(
    library.rest.status(id).resources.find((resource) => resource.id === 'second-wind').remaining
  ).toBe(1);
});

test('a saved attack override grants the configured count and changes during a roll cancel without spending', () => {
  const id = token.characterSheetId;
  library.actions.setAttackCount(id, 3);
  const restored = new CharacterLibrary({
    ruleset: '2014',
    storage: globalThis.localStorage,
    catalog: snapshot.entries,
    classes: snapshot.classes,
  });
  session = new CombatSession({ library: restored });
  session.startTurn(token);
  const ticket = session.prepareAction(token, 'attack:unarmed');
  restored.actions.setAttackCount(id, 2);
  expect(() => session.commitAction(ticket)).toThrow('changed');
  expect(session.pending).toBeNull();
  expect(session.status(token)).toMatchObject({ actions: 1, attacksRemaining: 0 });
  session.useAction(token, 'attack:unarmed');
  expect(session.status(token)).toMatchObject({ actions: 0, attacksRemaining: 1 });
  session.useAction(token, 'attack:unarmed');
  expect(session.availableActions(token).map((action) => action.id)).not.toContain(
    'attack:unarmed'
  );
  expect(() => restored.actions.setAttackCount(id, 0)).toThrow();
  expect(restored.actions.snapshot(id).attackCountOverride).toBe(2);
});

test('zero HP blocks ordinary combat actions and requested movement without spending their budgets', () => {
  const id = token.characterSheetId;
  session.startTurn(token);
  const ticket = session.prepareAction(token, 'attack:unarmed');
  library.edit(id, { hp: { current: 0 } });
  expect(() => session.commitAction(ticket)).toThrow('available');
  expect(session.pending).toBeNull();
  expect(session.availableActions(token)).toEqual([]);
  expect(session.movementAllowance(token)).toBe(0);
  expect(() => session.beginMovement(token, 0)).toThrow('0 HP');
  expect(session.status(token)).toMatchObject({ actions: 1, bonusActions: 1, reactions: 1 });
  library.edit(id, { hp: { current: 1 } });
  expect(session.movementAllowance(token)).toBe(30);
  expect(session.availableActions(token).map((action) => action.id)).toContain('attack:unarmed');
});

test('a failed persistent cost does not spend the in-memory action pool or leave a pending use', () => {
  const id = token.characterSheetId;
  library.edit(id, { classId: 'fighter', level: 5 });
  session.startTurn(token);
  const original = Storage.prototype.setItem;
  const write = jest.spyOn(Storage.prototype, 'setItem').mockImplementation(function (key, value) {
    if (key.startsWith('taverntable.character-rest.v1.')) throw new Error('Storage quota');
    return original.call(this, key, value);
  });
  try {
    expect(() => session.useAction(token, 'ability:second-wind')).toThrow(
      'previous data was restored'
    );
  } finally {
    write.mockRestore();
  }
  expect(session.pending).toBeNull();
  expect(session.status(token).bonusActions).toBe(1);
  expect(
    library.rest.status(id).resources.find((resource) => resource.id === 'second-wind').remaining
  ).toBe(1);
  session.useAction(token, 'ability:second-wind');
  expect(session.status(token).bonusActions).toBe(0);
});

test('Flurry spends one bonus action and Ki for exactly two follow-up strikes, not extra reactions', () => {
  const id = token.characterSheetId;
  library.edit(id, { classId: 'monk', level: 5 });
  session.startTurn(token);
  expect(session.availableActions(token).map((action) => action.id)).not.toContain(
    'ability:flurry'
  );
  session.useAction(token, 'attack:unarmed');
  session.useAction(token, 'attack:unarmed');
  session.useAction(token, 'ability:flurry');
  expect(session.status(token)).toMatchObject({
    bonusActions: 0,
    bonusAttacksRemaining: 2,
    reactions: 1,
  });
  expect(library.rest.status(id).resources.find((resource) => resource.id === 'ki').remaining).toBe(
    4
  );
  session.useAction(token, 'bonus:flurry-strike');
  session.useAction(token, 'bonus:flurry-strike');
  expect(session.availableActions(token).map((action) => action.id)).not.toContain(
    'bonus:flurry-strike'
  );
  expect(
    session.availableActions(token).filter((action) => action.id === 'opportunity:unarmed')
  ).toHaveLength(1);
  session.endTurn();
  const opportunity = session.useAction(token, 'opportunity:unarmed');
  expect(opportunity.followups[0].expression).toContain('1d6');
  expect(session.status(token)).toMatchObject({ reactions: 0, attacksRemaining: 0 });
});

test('Extra Attack and Flurry use their normal budget and play as one manual turn sequence', () => {
  library.edit(token.characterSheetId, { classId: 'monk', level: 5 });
  session.startTurn(token);
  const roll = (id) =>
    session.commitAction(
      session.prepareAction(token, id),
      'Natural 14',
      { label: 'Unarmed strike', total: 17, naturalD20: 14, breakdown: '1d20+3 [14] = 17' },
      { manual: false, mode: 'melee', targets: [{ tokenId: 'target', count: 1, name: 'Target' }] },
      [],
      { queueAttack: true }
    );
  const first = roll('attack:unarmed');
  const second = roll('attack:unarmed');
  session.useAction(token, 'ability:flurry');
  const flurryFirst = roll('bonus:flurry-strike');
  const flurrySecond = roll('bonus:flurry-strike');
  expect([first, second, flurryFirst, flurrySecond].every((entry) => entry.visualDeferred)).toBe(
    true
  );
  expect(session.status(token)).toMatchObject({
    queuedAttacks: 4,
    attacksRemaining: 0,
    bonusAttacksRemaining: 0,
  });
  expect(session.finishAttackSeries(token).map(({ sequence }) => sequence)).toEqual([
    first.sequence,
    second.sequence,
    flurryFirst.sequence,
    flurrySecond.sequence,
  ]);
  expect(session.attackDamage(token)).toEqual([]);
});

test('a no-action turn-limited feature refreshes on each creature turn, not each view or End Turn', () => {
  const custom = library.actions.upsert(token.characterSheetId, {
    name: 'Once per turn',
    cost: 'free',
    maximum: 1,
    reset: 'turn',
  });
  const actionId = `custom:${custom}`;
  session.startTurn(token);
  session.useAction(token, actionId);
  expect(session.status(token)).toMatchObject({ actions: 1, bonusActions: 1, reactions: 1 });
  expect(session.availableActions(token).map((action) => action.id)).not.toContain(actionId);
  session.endTurn();
  expect(session.availableActions(token).map((action) => action.id)).not.toContain(actionId);
  const other = { id: 'other', characterSheetId: library.create('Other') };
  session.startTurn(other);
  expect(session.availableActions(token).map((action) => action.id)).toContain(actionId);
  session.useAction(token, actionId);
  expect(session.status(other).actions).toBe(1);
  expect(library.actions.snapshot(token.characterSheetId).entries[0].used).toBe(0);
});

test('a custom feature linked to a class pool shares the real counter and targeted Undo', () => {
  const id = token.characterSheetId;
  library.edit(id, { classId: 'fighter', level: 5 });
  const custom = library.actions.upsert(id, {
    name: 'Alternate Wind',
    cost: 'free',
    resourceId: 'second-wind',
    resourceCost: 1,
  });
  session.startTurn(token);
  session.useAction(token, `custom:${custom}`);
  expect(session.status(token).bonusActions).toBe(1);
  expect(session.availableActions(token).map((action) => action.id)).not.toContain(
    'ability:second-wind'
  );
  expect(
    library.rest.status(id).resources.some((resource) => resource.id === `custom:${custom}`)
  ).toBe(false);
  session.undoLastUse(token);
  expect(
    library.rest.status(id).resources.find((resource) => resource.id === 'second-wind').remaining
  ).toBe(1);
  expect(session.availableActions(token).map((action) => action.id)).toContain(
    'ability:second-wind'
  );
});

test('Undo cannot refund already-used Dash movement or overwrite a later DM movement correction', () => {
  session.startTurn(token);
  session.useAction(token, 'dash');
  const movement = session.beginMovement(token, 40);
  session.finishMovement(movement, 40);
  expect(() => session.undoLastUse(token)).toThrow('movement has already been used');
  expect(session.status(token).movement.remaining).toBe(20);
  session.adjustMovement(token, 5);
  expect(session.status(token)).toMatchObject({
    canUndo: false,
    movement: { spent: 40, remaining: 5 },
  });
  expect(() => session.undoLastUse(token)).toThrow('No matching action');
});

test('combat cannot begin or change turns while a free-play route or forced scene movement is unfinished', () => {
  let moving = true;
  session = new CombatSession({ library, isSceneMoving: () => moving });
  expect(session.status(token).busy).toBe(false);
  expect(() => session.startTurn(token)).toThrow('movement');
  expect(session.active).toBe(false);
  moving = false;
  session.startTurn(token);
  moving = true;
  expect(() => session.endTurn()).toThrow('movement');
  expect(() => session.endCombat()).toThrow('movement');
  moving = false;
  session.endCombat();
  expect(session.active).toBe(false);
});

function initiativeRoll(total) {
  return {
    label: 'Initiative',
    expression: '1d20',
    rollText: `Initiative = ${total}`,
    rollResult: { label: 'Initiative', total, breakdown: `1d20 = ${total}` },
  };
}

test('a turn order waits for every initiative and orders tied creatures by initiative modifier', () => {
  const quick = { id: 'quick', characterSheetId: library.create('Quick') };
  const slow = { id: 'slow', characterSheetId: library.create('Slow') };
  library.edit(quick.characterSheetId, { initiativeBonus: 3 });
  session.startCombat([token, quick, slow]);
  expect(session.status(token)).toMatchObject({ active: true, isTurn: false });
  expect(() => session.startTurn(token)).toThrow('initiative');
  expect(() => session.nextTurn()).toThrow('initiative value');
  expect(session.recordInitiative(session.captureRoll(token), initiativeRoll(12))).toMatchObject({
    initiativeApplied: true,
  });
  expect(session.recordInitiative(session.captureRoll(token), initiativeRoll(19))).toMatchObject({
    initiativeApplied: false,
  });
  expect(session.history(token).map(({ rollText }) => rollText)).toEqual([
    'Initiative = 19',
    'Initiative = 12',
  ]);
  session.setInitiative(slow, 12);
  expect(session.beginTurns()).toBeNull();
  session.setInitiative(quick, 12);
  expect(
    session.turnOrderStatus().entries.map(({ token: entry, initiative }) => [entry.id, initiative])
  ).toEqual([
    ['quick', 12],
    ['hero', 12],
    ['slow', 12],
  ]);
  session.beginTurns();
  expect(session.activeToken).toBe(quick);
  expect(session.turnOrderStatus()).toMatchObject({ phase: 'turns', round: 1, next: token });
});

test('ending a turn starts the next combatant, wrapping rounds and skipping only downed NPCs', () => {
  const goblin = {
    id: 'goblin',
    characterSheetId: library.create('Goblin', { characterKind: 'npc' }),
  };
  const ally = { id: 'ally', characterSheetId: library.create('Ally') };
  session.startCombat([token, goblin, ally]);
  session.setInitiative(goblin, 18);
  session.setInitiative(token, 12);
  session.setInitiative(ally, 5);
  session.beginTurns();
  expect(session.activeToken).toBe(goblin);
  session.endTurn();
  expect(session.activeToken).toBe(token);
  library.edit(goblin.characterSheetId, { hp: { current: 0 } });
  library.edit(ally.characterSheetId, { hp: { current: 0 } });
  session.endTurn();
  expect(session.activeToken).toBe(ally);
  expect(session.turnOrderStatus().entries[0]).toMatchObject({ skipped: true, downed: true });
  session.endTurn();
  expect(session.activeToken).toBe(token);
  expect(session.turnOrderStatus().round).toBe(2);
});

test('a DM out-of-order turn moves the tracker while late joiners and removals keep the round', () => {
  const second = { id: 'second', characterSheetId: library.create('Second') };
  const third = { id: 'third', characterSheetId: library.create('Third') };
  const late = { id: 'late', characterSheetId: library.create('Late') };
  const stranger = { id: 'stranger', characterSheetId: library.create('Stranger') };
  session.startCombat([token, second, third]);
  session.setInitiative(token, 20);
  session.setInitiative(second, 15);
  session.setInitiative(third, 10);
  session.beginTurns();
  session.jumpToTurn(third);
  expect(session.activeToken).toBe(third);
  session.addCombatants([late]);
  session.endTurn();
  expect(session.activeToken).toBe(token);
  expect(session.turnOrderStatus().round).toBe(2);
  session.setInitiative(late, 17);
  expect(() => session.removeCombatant(token)).toThrow("End this creature's turn");
  session.endTurn();
  expect(session.activeToken).toBe(late);
  session.forget(late);
  session.nextTurn();
  expect(session.activeToken).toBe(second);
  session.jumpToTurn(stranger);
  expect(session.turnOrderStatus().entries.at(-1)).toMatchObject({
    token: stranger,
    initiative: null,
    current: true,
  });
  session.endTurn();
  expect(session.activeToken).toBe(third);
  expect(session.turnOrderStatus().round).toBe(2);
});

test('a turn that cannot start automatically leaves a notice and starts from Next once ready', () => {
  let blocked = null;
  session = new CombatSession({ library, isMoving: (candidate) => candidate === blocked });
  const other = { id: 'other', characterSheetId: library.create('Other') };
  session.startCombat([token, other]);
  session.setInitiative(token, 15);
  session.setInitiative(other, 5);
  session.beginTurns();
  blocked = other;
  expect(session.endTurn()).toEqual([]);
  expect(session.activeToken).toBeNull();
  expect(session.turnOrderStatus().notice).toMatch('Finish movement');
  blocked = null;
  session.nextTurn();
  expect(session.activeToken).toBe(other);
  expect(session.turnOrderStatus()).toMatchObject({ round: 1, notice: null });
});

test('auto-advance waits for a persisted NPC turn reset and saves its tracker position atomically', async () => {
  const {
    library: npcLibrary,
    token: dragon,
    session: dragonSession,
  } = npcCombat('Adult Red Dragon');
  dragonSession.endTurn();
  const hero = { id: 'hero', characterSheetId: npcLibrary.create('Nora') };
  dragonSession.startCombat([hero, dragon]);
  dragonSession.setInitiative(hero, 20);
  dragonSession.setInitiative(dragon, 10);
  dragonSession.beginTurns();
  const tail = dragonSession
    .availableActions(dragon)
    .find((entry) => entry.label === 'Tail Attack');
  dragonSession.useAction(dragon, tail.id);
  let staged;
  npcLibrary.withCombatSnapshot = (factory, operation) => {
    const result = operation();
    staged = factory(npcLibrary);
    return Promise.resolve(result);
  };

  const ending = dragonSession.endTurn();

  expect(dragonSession.activeToken).toBeNull();
  expect(staged.snapshot().tracker).toMatchObject({ round: 1, cursorTokenId: dragon.id });
  expect(staged.activeToken).toBe(dragon);
  await expect(ending).resolves.toEqual([]);
  expect(dragonSession.activeToken).toBe(dragon);
  expect(
    npcLibrary.rest
      .status(dragon.characterSheetId)
      .resources.find((entry) => entry.name === 'Legendary actions').remaining
  ).toBe(3);
});

test('turn order snapshots are optional, round-trip exactly and reject inconsistent order data', () => {
  expect(session.snapshot()).not.toHaveProperty('tracker');
  const other = { id: 'other', characterSheetId: library.create('Other') };
  session.startCombat([token, other]);
  session.setInitiative(other, 14);
  session.setInitiative(token, 9);
  session.beginTurns();
  const saved = session.snapshot();
  expect(saved.tracker).toEqual({
    phase: 'turns',
    round: 1,
    cursorTokenId: 'other',
    entries: [
      { tokenId: 'other', initiative: 14, modifier: 0 },
      { tokenId: 'hero', initiative: 9, modifier: 0 },
    ],
  });
  const tokens = [{ ...token }, { ...other }];
  const restored = new CombatSession({ library });
  restored.restore(saved, tokens);
  expect(restored.snapshot()).toEqual(saved);
  const invalid = (change) => {
    const data = JSON.parse(JSON.stringify(saved));
    change(data);
    return () => new CombatSession({ library }).restore(data, tokens);
  };
  expect(invalid((data) => data.tracker.entries.reverse())).toThrow('turn order');
  expect(invalid((data) => (data.tracker.entries[0].initiative = null))).toThrow('turn order');
  expect(invalid((data) => (data.tracker.cursorTokenId = 'missing'))).toThrow('turn order');
  expect(invalid((data) => (data.tracker.phase = 'initiative'))).toThrow('turn order');
  session.endCombat();
  expect(session.snapshot()).not.toHaveProperty('tracker');
});
