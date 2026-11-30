import {
  chooseDuplicateCharacterPlacement,
  duplicateWarningEnabled,
  setDuplicateWarningEnabled,
} from '../../../src/ui/characters/DuplicateCharacterPlacement.js';

const character = { id: 'guard', name: 'Guard', characterKind: 'npc' };
const options = { campaignId: 'campaign', character, copyName: 'Guard 2' };
const dialog = () => document.querySelector('[data-character-duplicate-confirmation]');
const warning = () => document.querySelector('[data-character-copy-warning]');
const settle = async () => {
  for (let step = 0; step < 5; step++) await Promise.resolve();
};

beforeEach(() => {
  localStorage.clear();
  document.body.innerHTML = '<button id="previous">Previous</button>';
  document.getElementById('previous').focus();
});
afterEach(() => {
  (warning() || dialog())?.querySelector('[data-cancel]').click();
  jest.restoreAllMocks();
  document.body.replaceChildren();
});

test('the initial choice has no warning checkbox and cancel restores focus', async () => {
  const pending = chooseDuplicateCharacterPlacement(options);
  expect(dialog().querySelector('input[type="checkbox"]')).toBeNull();
  dialog().querySelector('[data-cancel]').click();
  await expect(pending).resolves.toBe('cancel');
  expect(warning()).toBeNull();
  expect(document.activeElement.id).toBe('previous');
});

test('Move stays available even when copy warnings are suppressed', async () => {
  setDuplicateWarningEnabled('campaign', character, false);
  const pending = chooseDuplicateCharacterPlacement(options);
  expect(dialog()).not.toBeNull();
  dialog().querySelector('[data-move-existing]').click();
  await expect(pending).resolves.toBe('move');
  expect(warning()).toBeNull();
});

test('Place copy opens a second warning and canceling that warning does not approve a copy', async () => {
  const pending = chooseDuplicateCharacterPlacement(options);
  dialog().querySelector('form').requestSubmit();
  await settle();
  expect(dialog()).toBeNull();
  expect(warning().textContent).toContain('independent sheet');
  expect(warning().querySelector('[name="skipWarning"]')).not.toBeNull();
  warning().querySelector('[data-cancel]').click();
  await expect(pending).resolves.toBe('cancel');
  expect(duplicateWarningEnabled('campaign', character)).toBe(true);
});

test('confirmed opt-out skips only the second warning, for this character family and campaign', async () => {
  const pending = chooseDuplicateCharacterPlacement(options);
  dialog().querySelector('form').requestSubmit();
  await settle();
  warning().querySelector('[name="skipWarning"]').checked = true;
  warning().querySelector('form').requestSubmit();
  await expect(pending).resolves.toBe('copy');
  const copied = {
    ...character,
    id: 'copy',
    duplicateGroup: { id: 'guard', name: 'Guard', number: 2, nextNumber: 3 },
  };
  expect(duplicateWarningEnabled('campaign', copied)).toBe(false);
  expect(duplicateWarningEnabled('another-campaign', character)).toBe(true);
  expect(duplicateWarningEnabled('campaign', { ...character, id: 'another-npc' })).toBe(true);
  const again = chooseDuplicateCharacterPlacement(options);
  expect(dialog()).not.toBeNull();
  dialog().querySelector('form').requestSubmit();
  await expect(again).resolves.toBe('copy');
  expect(warning()).toBeNull();
});

test('failed preference writes remain visible in the second warning until corrected', async () => {
  const pending = chooseDuplicateCharacterPlacement(options);
  dialog().querySelector('form').requestSubmit();
  await settle();
  warning().querySelector('[name="skipWarning"]').checked = true;
  jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new Error('Storage unavailable');
  });
  warning().querySelector('form').requestSubmit();
  expect(warning().querySelector('[role="alert"]').textContent).toContain('Could not save');
  expect(warning().isConnected).toBe(true);
  warning().querySelector('[name="skipWarning"]').checked = false;
  warning().querySelector('form').requestSubmit();
  await expect(pending).resolves.toBe('copy');
  expect(duplicateWarningEnabled('campaign', character)).toBe(true);
});
