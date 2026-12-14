import { rollForSheet } from '../../../src/ui/characters/playActions.js';

test.each([
  ['2014', 'dex', 'normal', 'disadvantage'],
  ['2014', 'dex', 'advantage', 'normal'],
  ['2014', 'str', 'normal', 'normal'],
  ['2024', 'dex', 'normal', 'normal'],
])(
  '%s squeezing applies the correct %s save mode with manual %s',
  async (ruleset, ability, manual, mode) => {
    const token = {
      movementSettings: { speed: 30, mode: 'walk', type: 'default', squeezing: true },
    };
    const roll = jest.fn().mockResolvedValue({ receipt: { roll: { text: 'Saved die result' } } });
    const context = {
      token,
      characterId: 'character-1',
      rollMode: manual,
      rollStatus: { textContent: '' },
      services: { library: { ruleset }, playerGameplay: { roll } },
    };
    await rollForSheet(context, {
      expression: '1d20+2',
      check: true,
      saveAbility: ability,
      label: 'Saving throw',
    });
    expect(roll).toHaveBeenCalledWith(token, expect.objectContaining({ mode }));
  }
);
