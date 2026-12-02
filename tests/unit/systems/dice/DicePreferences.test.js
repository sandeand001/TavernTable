import {
  rollDiceExpression,
  rollDice,
  setDiceDomPorts,
} from '../../../../src/systems/dice/dice.js';
import { validateAuthoritativeRoll } from '../../../../src/systems/dice/AuthoritativeRollProtocol.js';
import {
  persistDice3DPreference,
  readDice3DPreference,
  resolveDice3D,
} from '../../../../src/config/DicePreferences.js';
import DiceSettings from '../../../../src/ui/dice/DiceSettings.js';

afterEach(() => {
  setDiceDomPorts();
  document.body.replaceChildren();
  delete window.sidebarController;
  delete window.gameManager;
  jest.restoreAllMocks();
  jest.useRealTimers();
});

test.each([
  ['normal', [1, 16], 20],
  ['advantage', [4, 18], 21],
  ['disadvantage', [4, 18], 7],
])(
  'explicit digital %s keeps dice math and bypasses every physical entry point',
  async (mode, values, total) => {
    const physicalRoll = jest.fn(() => {
      throw new Error('Digital rolls must not load a die');
    });
    let index = 0;
    const result = await rollDiceExpression(
      { expression: mode === 'normal' ? '2d20+3' : 'd20+3', mode },
      {
        physical: false,
        physicalAllDice: true,
        physicalAllD20: true,
        physicalRoll,
        random: () => (values[index++] - 0.5) / 20,
      }
    );
    expect(result).toMatchObject({ values, total, physical: false, dice3D: false });
    expect(physicalRoll).not.toHaveBeenCalled();
  }
);

test('preference and master changes during a physical pool affect only later requests', async () => {
  let enabled = true;
  const campaign = { diceMode: 'choice' };
  let settle;
  setDiceDomPorts({ getDice3D: () => resolveDice3D(campaign, enabled) });
  const physicalRoll = jest
    .fn()
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          settle = resolve;
        })
    )
    .mockResolvedValueOnce({ success: true, value: 18 });
  const random = jest.fn(() => 0);
  const pending = rollDiceExpression(
    { expression: 'd20+3', mode: 'advantage' },
    { physicalRoll, random }
  );
  enabled = false;
  campaign.diceMode = 'off';
  settle({ success: true, value: 4 });
  expect(await pending).toMatchObject({ physical: true, values: [4, 18], total: 21 });
  expect(physicalRoll).toHaveBeenCalledTimes(2);
  expect(random).not.toHaveBeenCalled();
  expect(await rollDiceExpression({ expression: 'd20' }, { physicalRoll, random })).toMatchObject({
    physical: false,
    values: [1],
  });
});

test('physical cancellation never becomes digital and releases the next roll', async () => {
  const random = jest.fn(() => 0.5);
  const cancelled = await rollDiceExpression(
    { expression: 'd20', mode: 'advantage' },
    {
      physical: true,
      physicalRoll: async () => ({ reason: 'cancelled' }),
      random,
    }
  );
  expect(cancelled).toMatchObject({ cancelled: true });
  expect(cancelled).not.toHaveProperty('total');
  expect(random).not.toHaveBeenCalled();
  expect(await rollDiceExpression({ expression: 'd6' }, { physical: false, random })).toMatchObject(
    {
      values: [4],
    }
  );
});

test('the tray honors off for colored dice and the DM gold die without losing results', async () => {
  jest.useFakeTimers();
  document.body.innerHTML = '<input data-dice-count value="2"><output data-dice-result></output>';
  setDiceDomPorts({ getDice3D: () => false });
  jest.spyOn(globalThis, 'requestAnimationFrame').mockImplementation((callback) => {
    callback(0);
    return 0;
  });
  jest.spyOn(Math, 'random').mockReturnValue(0.5);
  window.sidebarController = { switchTab: jest.fn() };
  expect(rollDice(6)).toBe(true);
  await Promise.resolve();
  expect(document.querySelector('output').textContent).toContain('[4, 4] = 8');
  jest.runOnlyPendingTimers();
  expect(rollDice(20, { goldD20: true, forceCount: 1 })).toBe(true);
  await Promise.resolve();
  expect(document.querySelector('output').textContent).toContain('d20 → 11');
  jest.runOnlyPendingTimers();
});

test('campaign overrides preserve each participant choice and the compact widget saves the master', async () => {
  const participantId = 'dice-settings-unit';
  persistDice3DPreference(false, participantId);
  persistDice3DPreference(true, 'another-participant');
  const onMode = jest.fn(async (diceMode) => ({ diceMode }));
  const settings = new DiceSettings({ participantId, campaign: {}, onMode });
  document.body.append(settings.root);
  settings.mode.value = 'on';
  settings.mode.dispatchEvent(new Event('change'));
  await Promise.resolve();
  expect(onMode).toHaveBeenCalledWith('on');
  expect(resolveDice3D(settings.campaign, readDice3DPreference(participantId))).toBe(true);
  expect(settings.preference.checked).toBe(false);
  expect(settings.status.textContent).toBe('Campaign: 3D on');
  settings.update({ diceMode: 'choice' });
  expect(resolveDice3D(settings.campaign, readDice3DPreference(participantId))).toBe(false);
  expect(readDice3DPreference('another-participant')).toBe(true);
  settings.destroy();
});

test('digital authority validates the complete math and cannot hide a missing physical d20', () => {
  const roll = {
    mapId: 'map-main',
    expression: 'd20+3',
    label: 'Digital check',
    mode: 'advantage',
    values: [4, 18],
    total: 21,
    physical: false,
    dice3D: false,
    physics: [],
    text: 'Digital check: [4, 18] = 21',
  };
  expect(validateAuthoritativeRoll(roll)).toBe(roll);
  expect(() => validateAuthoritativeRoll({ ...roll, total: 7 })).toThrow();
  expect(() => validateAuthoritativeRoll({ ...roll, values: [4, 21] })).toThrow();
  expect(() => validateAuthoritativeRoll({ ...roll, dice3D: undefined })).toThrow();
  expect(() => validateAuthoritativeRoll({ ...roll, physical: true })).toThrow();
  expect(() => validateAuthoritativeRoll({ ...roll, physics: [{}] })).toThrow();
});
