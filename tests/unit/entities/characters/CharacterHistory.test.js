import { CharacterLibrary } from '../../../../src/entities/characters/CharacterLibrary.js';
import CombatSession from '../../../../src/entities/characters/CombatSession.js';
import snapshot from '../../../../assets/data/srd2014.json';

let library;
let session;
let hero;
let other;

beforeEach(() => {
  localStorage.clear();
  library = new CharacterLibrary({
    ruleset: '2014',
    storage: globalThis.localStorage,
    catalog: snapshot.entries,
    classes: snapshot.classes,
  });
  hero = { id: 'hero', characterSheetId: library.create('Hero') };
  other = { id: 'other', characterSheetId: library.create('Other') };
  session = new CombatSession({ library });
});

test('all history retains every use for the selected character while this-turn history follows the manual turn', () => {
  const action = library.actions.upsert(hero.characterSheetId, { name: 'Signal', cost: 'free' });
  session.startTurn(hero);
  for (let index = 0; index < 12; index++) session.useAction(hero, `custom:${action}`);
  expect(session.history(hero, 'all')).toHaveLength(12);
  expect(session.history(hero, 'turn')).toHaveLength(12);
  session.endTurn();
  session.startTurn(other);
  session.useAction(other, 'dash');
  expect(session.history(hero, 'turn')).toEqual([]);
  expect(session.history(hero, 'all')).toHaveLength(12);
  expect(session.history(other, 'all')).toHaveLength(1);
  session.endCombat();
  expect(session.history(hero, 'all')).toHaveLength(12);
  expect(session.history(hero, 'turn')).toEqual([]);
});

test('a roll is attributed to the character and turn where it began without spending an action', () => {
  const originalId = hero.characterSheetId;
  session.startTurn(hero);
  const scope = session.captureRoll(hero);
  session.endTurn();
  session.startTurn(other);
  hero.characterSheetId = other.characterSheetId;
  const roll = { label: 'Hero: Stealth', expression: '1d20', rollText: 'Stealth = 14' };
  session.recordRoll(scope, roll);
  expect(session.history(hero, 'all')).toEqual([]);
  hero.characterSheetId = originalId;
  expect(session.history(hero, 'all')).toEqual([
    expect.objectContaining({ type: 'roll', label: 'Hero: Stealth', turn: 1 }),
  ]);
  expect(session.history(hero, 'turn')).toEqual([]);
  expect(session.status(hero)).toMatchObject({ actions: 1, bonusActions: 1, reactions: 1 });
  expect(() => session.recordRoll(scope, roll)).toThrow('roll context');
});

test('Undo marks the use without removing its roll history or treating a free roll as a paid use', () => {
  session.startTurn(hero);
  const use = session.useAction(hero, 'dash');
  session.recordRoll(session.captureRoll(hero), {
    label: 'Wisdom save',
    expression: '1d20',
    rollText: 'Wisdom = 12',
  });
  session.undoLastUse(hero);
  expect(session.status(hero)).toMatchObject({ actions: 1, movement: { total: 30 } });
  expect(session.history(hero)).toHaveLength(2);
  expect(session.historyEntry(hero, use.sequence).undone).toBe(true);
  expect(session.history(hero)[0].rollText).toBe('Wisdom = 12');
});

test('committed blade variants survive save/reopen and continue without an immediate repeat', () => {
  const weapon = library.add(hero.characterSheetId, 'item:longsword', { equip: true });
  session.setWeaponDrawn(hero, true);
  const before = library.get(hero.characterSheetId);
  const first = session.useAction(hero, `attack:${weapon}`);
  const second = session.useAction(hero, `attack:${weapon}`);
  expect(first.visual.actionId).toMatch(/^combat-blade-/);
  expect(second.visual.actionId).not.toBe(first.visual.actionId);
  const saved = session.snapshot();
  const reopened = new CombatSession({ library });
  reopened.restore(saved, [hero, other]);
  expect(reopened.historyEntry(hero, second.sequence).visual).toEqual(second.visual);
  const third = reopened.useAction(hero, `attack:${weapon}`);
  expect(third.visual.actionId).not.toBe(second.visual.actionId);
  expect(library.get(hero.characterSheetId)).toEqual(before);
  const corrupted = JSON.parse(JSON.stringify(saved));
  corrupted.histories[0].entries[0].visual.animationKey = 'actionCastQuick';
  expect(() => new CombatSession({ library }).restore(corrupted, [hero, other])).toThrow(/visual/i);
});

test('invalid roll summaries fail before costs and valid history summaries are independent snapshots', () => {
  library.edit(hero.characterSheetId, { classId: 'fighter', level: 5 });
  session.startTurn(hero);
  const invalid = session.prepareAction(hero, 'ability:second-wind');
  expect(() =>
    session.commitAction(invalid, 'Healing', {
      label: 'Second Wind healing',
      total: NaN,
      breakdown: 'Invalid',
    })
  ).toThrow('invalid');
  expect(session.pending).toBeNull();
  expect(session.status(hero).bonusActions).toBe(1);
  expect(
    library.rest.status(hero.characterSheetId).resources.find((row) => row.id === 'second-wind')
      .remaining
  ).toBe(1);
  const summary = { label: 'Second Wind healing', total: 8, breakdown: '1d10 [3] + 5 = 8' };
  const use = session.commitAction(
    session.prepareAction(hero, 'ability:second-wind'),
    'Healing = 8',
    summary
  );
  summary.total = 99;
  const copy = session.historyEntry(hero, use.sequence);
  copy.rollResult.total = 100;
  expect(session.historyEntry(hero, use.sequence).rollResult.total).toBe(8);
  expect(session.status(hero).bonusActions).toBe(0);
});

test('a history follow-up is linked to a valid part of its original use without spending costs again', () => {
  const used = session.useAction(hero, 'attack:unarmed');
  const request = used.followups[0];
  const roll = {
    label: request.label,
    expression: request.expression,
    rollText: 'Unarmed strike damage = 1',
    parentSequence: used.sequence,
    parentPart: 0,
  };
  expect(() => session.recordRoll(session.captureRoll(hero), { ...roll, parentPart: 99 })).toThrow(
    'follow-up'
  );
  expect(() =>
    session.recordRoll(session.captureRoll(hero), { ...roll, parentSequence: undefined })
  ).toThrow('invalid fields');
  session.recordRoll(session.captureRoll(hero), roll);
  expect(session.history(hero)).toEqual([
    expect.objectContaining({ type: 'roll', parentSequence: used.sequence, parentPart: 0 }),
    expect.objectContaining({ type: 'use', sequence: used.sequence }),
  ]);
  expect(session.status(hero)).toMatchObject({ actions: 1, bonusActions: 1, reactions: 1 });
  const saved = session.snapshot();
  const restored = new CombatSession({ library });
  restored.restore(saved, [hero, other]);
  expect(restored.history(hero)[0]).toMatchObject({
    parentSequence: used.sequence,
    parentPart: 0,
  });
  saved.histories[0].entries[0].parentPart = 99;
  expect(() => restored.restore(saved, [hero, other])).toThrow();
});
