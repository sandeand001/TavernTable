import { rollDiceExpression, setDiceDomPorts } from '../../../../src/systems/dice/dice.js';
import { validateAuthoritativeRoll } from '../../../../src/systems/dice/AuthoritativeRollProtocol.js';

afterEach(() => {
  setDiceDomPorts({});
  delete window.sidebarController;
});

test('a character check uses the settled physical d20 value and applies its modifier once', async () => {
  window.sidebarController = {};
  const physicalRoll = jest.fn(async () => ({ success: true, value: 13 }));
  const result = await rollDiceExpression(
    { expression: '1d20+7', label: 'Aster: Athletics' },
    {
      physicalRoll,
      random: () => {
        throw new Error('A physical roll must not be rerolled digitally');
      },
    }
  );
  expect(result).toMatchObject({ total: 20, values: [13], physical: true });
  expect(result.text).toContain('Aster: Athletics');
  expect(physicalRoll).toHaveBeenCalledTimes(1);
  expect(result.summary).toMatchObject({ total: 20, label: 'Aster: Athletics', naturalD20: 13 });
  expect(result.summary.breakdown).toContain('1d20');
});

test.each([
  ['advantage', 27],
  ['disadvantage', 9],
])('%s keeps the correct d20 instead of summing both', async (mode, total) => {
  const values = [0.05, 0.99];
  const result = await rollDiceExpression(
    { expression: '1d20+7', mode },
    { random: () => values.shift() }
  );
  expect(result).toMatchObject({ values: [2, 20], total, physical: false });
  expect(result.text).toContain(mode);
  expect(result.summary.naturalD20).toBe(mode === 'advantage' ? 20 : 2);
});

test('authoritative rolls reject a fabricated natural d20 even when the displayed total is valid', () => {
  const roll = {
    mapId: 'map-main',
    expression: '1d20+5',
    label: 'Attack',
    text: 'Attack = 25',
    mode: 'advantage',
    values: [1, 20],
    total: 25,
    dice3D: false,
    physical: false,
    physics: [],
    summary: { label: 'Attack', total: 25, breakdown: 'A display string', naturalD20: 1 },
  };
  expect(() => validateAuthoritativeRoll(roll)).toThrow(/invalid dice roll/);
  roll.summary.naturalD20 = 20;
  expect(validateAuthoritativeRoll(roll)).toBe(roll);
});

test('damage expressions roll every die and apply the constant modifier only once', async () => {
  const result = await rollDiceExpression(
    { expression: '2d6+3', label: 'Damage' },
    { random: () => 0.5 }
  );
  expect(result).toMatchObject({ values: [4, 4], total: 11 });
});

test('all eight Fireball dice are requested in one physical throw', async () => {
  const faces = [3, 5, 6, 1, 2, 4, 5, 2];
  const physicalRoll = jest.fn(async ({ diceCount }) => ({
    success: true,
    value: faces[0],
    values: faces.slice(0, diceCount),
  }));
  const result = await rollDiceExpression(
    { expression: '8d6', label: 'Fireball damage' },
    { physical: true, physicalRoll }
  );
  expect(physicalRoll).toHaveBeenCalledTimes(1);
  expect(physicalRoll).toHaveBeenCalledWith(expect.objectContaining({ sides: 6, diceCount: 8 }));
  expect(result).toMatchObject({ physical: true, values: faces, total: 28 });
});

test('mixed physical damage still throws together in expression order', async () => {
  const faces = [4, 5, 2];
  const physicalRoll = jest.fn(async () => ({ success: true, value: 1, values: faces }));
  const result = await rollDiceExpression(
    { expression: 'd8+2d6+3', label: 'Mixed damage' },
    { physical: true, physicalRoll }
  );
  expect(physicalRoll).toHaveBeenCalledTimes(1);
  expect(physicalRoll).toHaveBeenCalledWith(expect.objectContaining({ dice: [8, 6, 6] }));
  expect(result).toMatchObject({ physical: true, values: faces, total: 14 });
  expect(result.summary.breakdown).toContain('1d8 [4] + 2d6 [5, 2]');
});

test('a popout damage result leaves the general dice display unchanged', async () => {
  const resultElement = document.createElement('output');
  resultElement.textContent = 'Previous roll';
  setDiceDomPorts({ getDiceResultEl: () => resultElement });
  const physicalRoll = jest.fn(async () => {
    expect(resultElement.textContent).toBe('Previous roll');
    return { success: true, values: Array(8).fill(3) };
  });
  await expect(
    rollDiceExpression(
      { expression: '8d6', label: 'Fireball damage' },
      { physical: true, physicalRoll, showResult: false }
    )
  ).resolves.toMatchObject({ total: 24, physical: true });
  expect(physicalRoll).toHaveBeenCalledTimes(1);
  expect(resultElement.textContent).toBe('Previous roll');
});

test('a failed physical roll clears both the in-progress message and the roll lock', async () => {
  const resultElement = document.createElement('output');
  setDiceDomPorts({ getDiceResultEl: () => resultElement });
  await expect(
    rollDiceExpression(
      { expression: '1d20+2' },
      {
        physicalRoll: async () => {
          throw new Error('Physics unavailable');
        },
      }
    )
  ).rejects.toThrow('Physics unavailable');
  expect(resultElement.textContent).not.toContain('Rolling');
  await expect(
    rollDiceExpression({ expression: '1d6' }, { random: () => 0 })
  ).resolves.toMatchObject({ total: 1 });
});
