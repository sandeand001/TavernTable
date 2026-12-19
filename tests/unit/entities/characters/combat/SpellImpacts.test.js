import { CharacterLibrary } from '../../../../../src/entities/characters/CharacterLibrary.js';
import CombatSession from '../../../../../src/entities/characters/CombatSession.js';
import {
  spellImpactDirection,
  spellSaveRequest,
  spellSaveRoll,
} from '../../../../../src/entities/characters/combat/SpellImpacts.js';
import { validateTargetSelection } from '../../../../../src/rules/targeting/assessment.js';
import classic from '../../../../../assets/data/resources/srd-2014-5.1-seed.3.json';
import revised from '../../../../../assets/data/resources/srd-2024-5.2.1-seed.3.json';

const summary = (total, naturalD20 = total) => ({
  total,
  naturalD20,
  label: 'Save',
  breakdown: String(total),
});
const roll = (total, naturalD20) => ({
  text: `Save: ${total}`,
  summary: summary(total, naturalD20),
});

describe.each([
  ['2014', classic],
  ['2024', revised],
])('%s spell impacts', (ruleset, data) => {
  let library, session, caster, west, east, center, immune, outside, tokens;
  const getTarget = (id) => tokens.find((entry) => entry.id === id);
  const board = () => ({
    tileSize: 1,
    inside: () => true,
    clearPath: () => true,
    clearPoint: () => true,
    clearArea: () => true,
    tokens: tokens.map((token) => ({
      ...token,
      name: token.id,
      conditions: [],
      abilities: {},
      creatureType: 'humanoid',
      creatureSize: 'medium',
    })),
  });
  const use = (type, selection, result = null) => {
    const entryId = `spell:${type}`;
    const owned =
      library.get(caster.characterSheetId).spells.find((entry) => entry.entryId === entryId)?.id ??
      library.add(caster.characterSheetId, entryId);
    library.prepare(caster.characterSheetId, owned, true);
    return session.commitAction(
      session.prepareAction(caster, `spell:${owned}`),
      '',
      result,
      selection
    );
  };
  beforeEach(() => {
    localStorage.clear();
    library = new CharacterLibrary({
      ruleset,
      catalog: data.entries,
      classes: data.classes,
      storage: localStorage,
    });
    const sprite = (id, x, z) => ({
      id,
      characterSheetId: library.create(id),
      world: { x, y: 0, z },
      mapId: 'map-main',
      facingAngle: 0,
    });
    caster = sprite('caster', 4.5, 0.5);
    west = sprite('west', 2.5, 5.5);
    center = sprite('center', 4.5, 5.5);
    east = sprite('east', 6.5, 5.5);
    immune = sprite('immune', 4.5, 6.5);
    outside = sprite('outside', 4.5, 10.5);
    tokens = [caster, west, east, center, immune, outside];
    library.edit(caster.characterSheetId, {
      classId: 'wizard',
      level: 5,
      abilities: { intelligence: 18 },
    });
    library.edit(east.characterSheetId, { abilities: { dexterity: 16 } });
    library.edit(immune.characterSheetId, { damageImmunityOverrides: { fire: true } });
    session = new CombatSession({ library, hasToken: (token) => tokens.includes(token) });
    session.targeting = {
      getAttackTarget: getTarget,
      beginQuery: () => {},
      availability: () => ({ allowed: true }),
      validate: (token, action, selection) =>
        validateTargetSelection(board(), token, action.targeting, selection),
    };
  });

  test('a Fireball waits for each nonimmune target and resumes with radial, light and in-place impacts', async () => {
    await session.startTurn(caster);
    const cast = await use('fireball', { origin: center.world });
    expect(cast.visualDeferred).toBe(true);
    expect(spellSaveRequest(session, immune)).toBeNull();
    expect(spellSaveRequest(session, outside)).toBeNull();
    expect(spellSaveRoll(session, east, cast.sequence)).toMatchObject({
      expression: '1d20+3',
      label: expect.stringContaining('DC 15'),
    });
    expect(() => session.endTurn()).toThrow('pending spell saving throws');
    const state = session.snapshot();
    session.restore(state, tokens);
    expect(session.pendingSpell.sequence).toBe(cast.sequence);

    await session.resolveSpellSave(west, cast.sequence, roll(14), getTarget);
    expect(() => session.resolveSpellSave(west, cast.sequence, roll(14), getTarget)).toThrow(
      'no longer pending'
    );
    // Saving throws compare totals to DC even when the kept die is a natural 1.
    await session.resolveSpellSave(east, cast.sequence, roll(15, 1), getTarget);
    const finished = await session.resolveSpellSave(center, cast.sequence, roll(10), getTarget);
    const impact = finished.use.visual.spellImpact;
    expect(impact.cues.map(({ targetId, outcome, beat }) => [targetId, outcome, beat])).toEqual([
      ['west', 'hit', 0],
      ['east', 'partial', 0],
      ['center', 'hit', 0],
    ]);
    expect(spellImpactDirection(impact, west.world)).toEqual({ x: -1, z: 0 });
    expect(spellImpactDirection(impact, east.world)).toEqual({ x: 1, z: 0 });
    expect(spellImpactDirection(impact, center.world)).toBeNull();
    expect(library.get(west.characterSheetId).hp.current).toBe(10);
    expect(library.get(caster.characterSheetId).slotsUsed[2]).toBe(1);
    expect(session.status(east).reactions).toBe(1);
    expect(session.history(east)[0]).toMatchObject({
      spellSaveFor: cast.sequence,
      rollText: expect.stringContaining('half damage'),
    });
    expect(session.pendingSpell).toBeNull();
    expect(() => session.restore(session.snapshot(), tokens)).not.toThrow();
    await session.endTurn();
  });

  test('a line uses its committed direction, even for an off-axis defender', () => {
    expect(
      spellImpactDirection(
        {
          kind: 'line',
          origin: { x: 0, y: 0, z: 0 },
          direction: { x: 1, y: 0, z: 0 },
        },
        { x: 5, y: 0, z: -0.5 }
      )
    ).toEqual({ x: 1, z: 0 });
  });

  test('an empty Fireball keeps its chosen aim without inventing target reactions or saves', async () => {
    const origin = { x: 11.5, y: 0, z: 6.5 };
    const cast = await use('fireball', { origin });
    expect(cast.visual.spellImpact).toMatchObject({ kind: 'burst', origin, cues: [] });
    expect(cast.visualDeferred).toBeUndefined();
    expect(session.pendingSpell).toBeNull();
  });

  test('undo before a save refunds the pending cast and rejects a late response', async () => {
    await session.startTurn(caster);
    const cast = await use('fireball', { origin: center.world });
    await session.undoLastUse(caster);
    expect(session.pendingSpell).toBeNull();
    expect(library.get(caster.characterSheetId).slotsUsed[2]).toBe(0);
    expect(() => session.resolveSpellSave(west, cast.sequence, roll(12), getTarget)).toThrow(
      'no longer pending'
    );
  });

  test('immunity suppresses the reaction, not the underlying hit', async () => {
    const cast = await use(
      'fire-bolt',
      { targets: [{ tokenId: immune.id, count: 1 }] },
      summary(20)
    );
    expect(cast.visual).toMatchObject({
      resolution: { result: 'hit' },
      contact: { suppressReaction: true },
    });
    library.edit(immune.characterSheetId, { damageImmunityOverrides: { fire: false } });
    expect(library.stats(immune.characterSheetId).damageImmunities).not.toContain('fire');
    expect(() =>
      library.edit(immune.characterSheetId, { damageImmunityOverrides: { fake: true } })
    ).toThrow(/valid damage type/);
  });

  test('a successful no-damage Dexterity save evades unless restrained', async () => {
    library.edit(caster.characterSheetId, { classId: 'cleric', abilities: { wisdom: 18 } });
    const select = { targets: [{ tokenId: west.id, count: 1 }] };
    const first = await use('sacred-flame', select);
    const dodge = await session.resolveSpellSave(west, first.sequence, roll(17), getTarget);
    expect(dodge.use.visual.spellImpact.cues).toEqual([
      expect.objectContaining({ targetId: west.id, outcome: 'evade' }),
    ]);
    library.edit(west.characterSheetId, { conditions: ['restrained'] });
    const second = await use('sacred-flame', select);
    const still = await session.resolveSpellSave(west, second.sequence, roll(17), getTarget);
    expect(still.use.visual.spellImpact.cues).toEqual([]);
  });

  test('Thunderwave still requests a save for its push when the damage is immune', async () => {
    west.world = { x: 5.5, y: 0, z: 0.5 };
    library.edit(west.characterSheetId, { damageImmunityOverrides: { thunder: true } });
    const cast = await use('thunderwave', { aim: west.world });
    expect(spellSaveRequest(session, west)).toMatchObject({
      ability: 'constitution',
      damageImmune: true,
    });
    const outcome = await session.resolveSpellSave(west, cast.sequence, roll(7), getTarget);
    expect(outcome.use.visual.spellImpact.cues).toEqual([]);
    expect(outcome.entry.rollText).toContain('Failed save; damage immune');
  });

  test('an NPC inherits statblock immunity and explicit overrides survive backup import', () => {
    const monster = data.entries.find(({ name }) => name === 'Fire Elemental');
    library.edit(outside.characterSheetId, { characterKind: 'npc' });
    library.add(outside.characterSheetId, monster.id, { replaceNpc: true });
    expect(library.stats(outside.characterSheetId).damageImmunities).toContain('fire');
    library.edit(outside.characterSheetId, {
      damageImmunityOverrides: { fire: false, cold: true },
    });
    const restored = library.import(library.export(outside.characterSheetId));
    expect(library.stats(restored).damageImmunities).toContain('cold');
    expect(library.stats(restored).damageImmunities).not.toContain('fire');
  });
});
