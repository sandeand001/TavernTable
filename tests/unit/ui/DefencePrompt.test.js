import DefencePrompt from '../../../src/ui/characters/DefencePrompt.js';

let request;
let prompt;
let respond;
let errors;

beforeEach(() => {
  request = {
    sequence: 'strike-1',
    tokenId: 'target',
    characterId: 'target-character',
    name: 'Target owner character',
    options: [
      {
        actionId: 'defence:strike-1:pass',
        decision: 'pass',
        label: 'Pass',
        slotLevel: null,
        slots: [],
      },
      {
        actionId: 'defence:strike-1:shield',
        decision: 'shield',
        label: 'Shield',
        slotLevel: 1,
        slots: [
          { level: 1, remaining: 2 },
          { level: 2, remaining: 1 },
        ],
      },
    ],
  };
  respond = jest.fn().mockResolvedValue(undefined);
  errors = jest.fn();
  prompt = new DefencePrompt({ getRequest: () => request, respond, onError: errors }).attach();
});

afterEach(() => {
  prompt.dispose();
  document.body.replaceChildren();
});

test('a pending owned defence automatically opens an attention-catching dialog without a character sheet', () => {
  const dialog = document.querySelector('[role="alertdialog"]');
  expect(dialog.textContent).toContain('Target owner character');
  expect(dialog.querySelector('[data-reaction="shield"]')).not.toBeNull();
  expect(document.activeElement).toBe(dialog.querySelector('[data-cancel]'));
  prompt.refresh();
  expect(document.querySelectorAll('[role="alertdialog"]')).toHaveLength(1);
});

test('dismissing or reopening does not spend the reaction or treat dismissal as Pass', async () => {
  document.querySelector('[data-cancel]').click();
  await Promise.resolve();
  expect(respond).not.toHaveBeenCalled();
  expect(document.querySelector('[role="alertdialog"]')).toBeNull();
  expect(prompt.notice.hidden).toBe(false);
  prompt.refresh();
  expect(document.querySelector('[role="alertdialog"]')).toBeNull();
  prompt.notice.click();
  expect(document.querySelector('[role="alertdialog"]')).not.toBeNull();
  request = null;
  prompt.refresh();
  await Promise.resolve();
  expect(prompt.notice.hidden).toBe(true);
  expect(document.querySelector('[role="alertdialog"]')).toBeNull();
});

test('a selected slot is confirmed once and another owner resolving closes stale prompts', async () => {
  let finish;
  respond.mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      })
  );
  const slot = document.querySelector('[aria-label="Shield spell slot"]');
  slot.value = '2';
  document.querySelector('[data-reaction="shield"]').click();
  await Promise.resolve();
  expect(respond).toHaveBeenCalledTimes(1);
  expect(respond).toHaveBeenCalledWith(request, expect.objectContaining({ decision: 'shield' }), {
    slotLevel: 2,
  });
  request = null;
  prompt.refresh();
  finish();
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(document.querySelector('[role="alertdialog"]')).toBeNull();
  expect(prompt.notice.hidden).toBe(true);
});
