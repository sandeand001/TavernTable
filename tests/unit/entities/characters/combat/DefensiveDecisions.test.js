import { CharacterLibrary } from '../../../../../src/entities/characters/CharacterLibrary.js';
import CombatSession from '../../../../../src/entities/characters/CombatSession.js';
import snapshot from '../../../../../assets/data/srd2014.json';
import { defenceRequestFor } from '../../../../../src/entities/characters/combat/DefensiveDecisions.js';

let library;
let session;
let attacker;
let defender;
let sword;

beforeEach(() => {
  localStorage.clear();
  library = new CharacterLibrary({
    ruleset: '2014',
    catalog: snapshot.entries,
    classes: snapshot.classes,
    storage: localStorage,
  });
  attacker = {
    id: 'attacker',
    characterSheetId: library.create('Attacker'),
    world: { x: 1.5, y: 0, z: 1.5 },
  };
  defender = {
    id: 'defender',
    characterSheetId: library.create('Defender'),
    world: { x: 2.5, y: 0, z: 1.5 },
  };
  sword = library.add(attacker.characterSheetId, 'item:longsword', { equip: true });
  library.edit(defender.characterSheetId, { classId: 'wizard', level: 1 });
  const shield = library.add(defender.characterSheetId, 'spell:shield');
  library.prepare(defender.characterSheetId, shield, true);
  const tokens = [attacker, defender];
  session = new CombatSession({ library, hasToken: (token) => tokens.includes(token) });
  session.targeting = {
    beginQuery: () => {},
    availability: () => ({ allowed: true }),
    validate: (_, __, selection) => selection,
    getAttackTarget: (id) => tokens.find((token) => token.id === id),
    hasTokenId: (id) => tokens.some((token) => token.id === id),
  };
  session.startTurn(attacker);
});

function attack(total = 12, naturalD20 = 12, actionId = `attack:${sword}`) {
  const summary = { label: 'Longsword', total, naturalD20, breakdown: 'Structured attack roll' };
  return session.commitAction(
    session.prepareAction(attacker, actionId),
    '',
    summary,
    {
      manual: false,
      mode: 'melee',
      targets: [{ tokenId: defender.id, count: 1, name: 'Defender' }],
    },
    [
      {
        tokenId: defender.id,
        label: 'Longsword',
        expression: '1d20',
        text: 'Attack rolled',
        summary,
      },
    ]
  );
}

function decide(decision) {
  const action = session
    .availableActions(defender)
    .find((action) => action.defenceFor?.decision === decision);
  expect(action).toBeDefined();
  return session.useAction(defender, action.id);
}

test('a pending blade offers the defender React/Pass and prevents advancing the exchange', () => {
  const used = attack();
  expect(used.visual.resolution.result).toBe('pending');
  expect(session.availableActions(defender).map((action) => action.defenceFor?.decision)).toEqual(
    expect.arrayContaining(['pass', 'shield'])
  );
  expect(session.availableActions(attacker)).toEqual([]);
  expect(session.availableActions(defender).some((action) => action.roll?.attack)).toBe(false);
  expect(() => session.endTurn()).toThrow(/defen/i);
  expect(() => session.finishAttackAction(attacker)).toThrow(/defen/i);
});

test.each([
  [12, 'miss'],
  [22, 'hit'],
])('unarmed total %i waits for Shield and retains the committed %s outcome', (total, outcome) => {
  const used = attack(total, total - 5, 'attack:unarmed');
  expect(used.visual).toMatchObject({
    actionId: 'combat-unarmed-kick',
    resolution: { result: 'pending' },
  });
  const shielded = decide('shield');
  expect(shielded.attackResponse.visual).toMatchObject({
    actionId: used.visual.actionId,
    resolution: { result: outcome },
  });
  if (outcome === 'miss') expect(shielded.attackResponse.visual.contact).toBeUndefined();
  else {
    expect(shielded.attackResponse.visual.contact.limb).toBe('right-foot');
    expect(shielded.attackResponse.visual.contact).not.toHaveProperty('weapon');
  }
});

test('a private owner prompt contains only the target and its currently available decisions', () => {
  const used = attack();
  expect(defenceRequestFor(session, attacker)).toBeNull();
  const request = defenceRequestFor(session, defender);
  expect(request).toMatchObject({
    sequence: used.sequence,
    tokenId: defender.id,
    characterId: defender.characterSheetId,
    options: expect.arrayContaining([
      expect.objectContaining({ decision: 'shield', slots: [{ level: 1, remaining: 2 }] }),
      expect.objectContaining({ decision: 'pass', slots: [] }),
    ]),
  });
  expect(JSON.stringify(request)).not.toMatch(
    /attackTokenId|armorClass|targetRolls|equipment|notes/
  );
  const shield = request.options.find((option) => option.decision === 'shield');
  const response = session.respondToDefence(defender, shield.actionId);
  expect(response.attackResponse.visual.resolution.result).toBe('miss');
  expect(defenceRequestFor(session, defender)).toBeNull();
});

test('passing finalizes the original variant without spending defence resources or changing HP', () => {
  const before = library.get(defender.characterSheetId);
  const used = attack();
  const passed = decide('pass');
  expect(session.historyEntry(attacker, used.sequence).visual).toMatchObject({
    actionId: used.visual.actionId,
    animationKey: used.visual.animationKey,
    resolution: { targetId: defender.id, result: 'hit' },
    contact: { targetId: defender.id },
  });
  expect(passed.attackResponse).toMatchObject({
    tokenId: attacker.id,
    visual: { actionId: used.visual.actionId, resolution: { result: 'hit' } },
  });
  expect(library.get(defender.characterSheetId)).toEqual(before);
  expect(session.status(defender).reactions).toBe(1);
  expect(() => session.useAction(defender, passed.id)).toThrow();
  expect(session.history(attacker)).toHaveLength(1);
});

test('a saved pending exchange can resume its decision without rerolling or choosing a new cut', () => {
  const used = attack();
  session.restore(session.snapshot(), [attacker, defender]);
  const response = decide('shield');
  expect(response.attackResponse.visual).toMatchObject({
    actionId: used.visual.actionId,
    animationKey: used.visual.animationKey,
    resolution: { result: 'miss' },
  });
  expect(session.history(attacker)).toHaveLength(1);
});

test('confirmed Shield spends one slot/reaction, changes the result and expires on the next own turn', () => {
  const used = attack();
  const slots = library.stats(defender.characterSheetId).spellSlots[0].remaining;
  const shielded = decide('shield');
  expect(shielded.attackResponse.visual.resolution.result).toBe('miss');
  expect(session.historyEntry(attacker, used.sequence).visual.contact).toBeUndefined();
  expect(library.stats(defender.characterSheetId).spellSlots[0].remaining).toBe(slots - 1);
  expect(session.status(defender).reactions).toBe(0);
  expect(session.effectiveArmorClass(defender)).toBe(15);
  expect(library.get(defender.characterSheetId).acBonus).toBe(0);
  const saved = session.snapshot();
  session.restore(saved, [attacker, defender]);
  expect(session.effectiveArmorClass(defender)).toBe(15);
  expect(session.historyEntry(attacker, used.sequence).visual.resolution.result).toBe('miss');
  session.endTurn();
  session.startTurn(defender);
  expect(session.effectiveArmorClass(defender)).toBe(10);
  expect(session.status(defender).reactions).toBe(1);
});

test.each([
  [15, 15, 'hit'],
  [100, 20, 'hit'],
])('Shield retains ties and natural-twenty hits (%i, natural %i)', (total, natural, expected) => {
  attack(total, natural);
  const response = decide('shield');
  expect(response.attackResponse.visual.resolution.result).toBe(expected);
  expect(session.effectiveArmorClass(defender)).toBe(15);
});

test('a confirmed higher slot pays that slot without increasing the Shield AC bonus', () => {
  library.edit(defender.characterSheetId, { level: 3 });
  attack();
  const slots = library.stats(defender.characterSheetId).spellSlots;
  const shield = session
    .availableActions(defender)
    .find((action) => action.defenceFor?.decision === 'shield');
  session.useAction(defender, shield.id, { slotLevel: 2 });
  const after = library.stats(defender.characterSheetId).spellSlots;
  expect(after[0].remaining).toBe(slots[0].remaining);
  expect(after[1].remaining).toBe(slots[1].remaining - 1);
  expect(session.effectiveArmorClass(defender)).toBe(15);
});

test('a natural-one miss needs no decision and never spends the defender reaction', () => {
  expect(attack(50, 1).visual.resolution.result).toBe('miss');
  expect(session.availableActions(defender).some((action) => action.defenceFor)).toBe(false);
  expect(session.status(defender).reactions).toBe(1);
});

test('a defender who becomes incapacitated can still pass without gaining an active defence', () => {
  attack();
  library.edit(defender.characterSheetId, { conditions: ['unconscious'] });
  expect(session.availableActions(defender).map((action) => action.defenceFor?.decision)).toEqual([
    'pass',
  ]);
  expect(decide('pass').attackResponse.visual).toMatchObject({
    resolution: { result: 'hit' },
  });
  expect(session.status(defender).reactions).toBe(1);
});

test('Shield does not stack and remains effective against later attacks in the same interval', () => {
  attack();
  decide('shield');
  session.adjustEconomy(defender, { reactions: 1 });
  const second = session
    .availableActions(defender)
    .find((action) => action.spellEntryId === 'spell:shield');
  session.useAction(defender, second.id);
  expect(session.effects.filter((effect) => effect.defence === 'shield')).toHaveLength(1);
  session.adjustEconomy(attacker, { actions: 1 });
  expect(attack(14, 14).visual.resolution.result).toBe('miss');
  expect(session.effectiveArmorClass(defender)).toBe(15);
});

test('failed defensive cost persistence cannot finalize the attack or install its AC effect', () => {
  const used = attack();
  const before = library.get(defender.characterSheetId);
  const consume = jest.spyOn(library.actions, 'consume').mockImplementation(() => {
    throw new Error('Defence save failed');
  });
  expect(() => decide('shield')).toThrow('Defence save failed');
  consume.mockRestore();
  expect(library.get(defender.characterSheetId)).toEqual(before);
  expect(session.historyEntry(attacker, used.sequence).visual.resolution.result).toBe('pending');
  expect(session.effectiveArmorClass(defender)).toBe(10);
  expect(session.status(defender).reactions).toBe(1);
});

test('saved defensive replies cannot replace the original finalized outcome', () => {
  attack();
  decide('pass');
  const saved = session.snapshot();
  const response = saved.histories
    .find((group) => group.characterId === defender.characterSheetId)
    .entries.find((entry) => entry.defenceFor);
  response.attackResponse.visual.resolution.result = 'miss';
  delete response.attackResponse.visual.contact;
  expect(() => session.restore(saved, [attacker, defender])).toThrow(/invalid/);
});

test.each(['attacker', 'defender'])(
  'removing the %s releases the decision without inventing a result',
  (removed) => {
    const used = attack();
    const before = library.get(defender.characterSheetId);
    session.forget(removed === 'attacker' ? attacker : defender);
    expect(session.hasPendingDefence()).toBe(false);
    expect(session.historyEntry(attacker, used.sequence)).toMatchObject({
      defenceCancelled: true,
      visual: { resolution: { result: 'pending' } },
    });
    expect(library.get(defender.characterSheetId)).toEqual(before);
  }
);
