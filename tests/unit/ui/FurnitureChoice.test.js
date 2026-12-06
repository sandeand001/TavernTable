import { chooseFurnitureBunk } from '../../../src/ui/characters/FurnitureChoice.js';

function fixture() {
  const token = { id: 'sleeper' };
  const gameManager = {
    campaignMapId: 'room',
    placedTokens: [token],
    token3DAdapter: { getSelectedToken: () => token },
  };
  return { token, gameManager };
}

afterEach(() => {
  window.dispatchEvent(new Event('pagehide'));
  document.body.replaceChildren();
});

test('both free bunks offer explicit upper, lower and cancel choices', async () => {
  const context = fixture();
  const selected = chooseFurnitureBunk({ ...context, levels: ['lower', 'upper'] });
  const dialog = document.querySelector('[data-furniture-bunk-choice]');
  expect(dialog.getAttribute('aria-modal')).toBe('true');
  expect(dialog.querySelector('[data-bunk="lower"]')).not.toBeNull();
  dialog.querySelector('[data-bunk="upper"]').click();
  await expect(selected).resolves.toBe('upper');
  expect(document.querySelector('[data-furniture-bunk-choice]')).toBeNull();
});

test('the only free bunk is used without prompting and a full bed is rejected', async () => {
  const context = fixture();
  await expect(chooseFurnitureBunk({ ...context, levels: ['upper'] })).resolves.toBe('upper');
  expect(document.querySelector('[data-furniture-bunk-choice]')).toBeNull();
  expect(() => chooseFurnitureBunk({ ...context, levels: [] })).toThrow(/both bunks are occupied/i);
});

test('Escape or changing maps cancels the destination instead of choosing a bunk', async () => {
  const context = fixture();
  const first = chooseFurnitureBunk({ ...context, levels: ['lower', 'upper'] });
  document
    .querySelector('[data-furniture-bunk-choice]')
    .dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  await expect(first).resolves.toBeNull();
  const second = chooseFurnitureBunk({ ...context, levels: ['lower', 'upper'] });
  context.gameManager.campaignMapId = 'different-room';
  window.dispatchEvent(new CustomEvent('taverntable:campaignViewStateChanged'));
  await expect(second).resolves.toBeNull();
});
