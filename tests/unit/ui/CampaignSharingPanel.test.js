import CampaignSharingPanel from '../../../src/ui/campaigns/CampaignSharingPanel.js';
import { GameErrors } from '../../../src/utils/error/ErrorHandler.js';

const roster = (...names) => ({
  players: names.map((name, index) => ({
    id: `player-${index}`,
    name,
    revoked: false,
    characterIds: [],
  })),
  characters: [],
});

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

const settle = () => new Promise((done) => setTimeout(done, 0));
let panel;
let call;
let opener;
let board;

const field = () => panel.root.querySelector('[aria-label="Player name"]');
const close = () => panel.root.querySelector('[data-close-sharing]');
const link = () => panel.root.querySelector('[aria-label="Private player link"]');
const names = () =>
  Array.from(
    panel.root.querySelectorAll('[data-player-list] article h3'),
    (node) => node.textContent
  );
const inviteCalls = () => call.mock.calls.filter(([operation]) => operation === 'createInvite');

function submit(name) {
  field().value = name;
  panel.root
    .querySelector('[data-create-invite]')
    .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
}

beforeEach(() => {
  document.body.innerHTML = '<button>Players &amp; sharing</button><main>Campaign board</main>';
  opener = document.querySelector('button');
  board = document.querySelector('main');
  opener.focus();
  call = jest.fn(async (operation) => {
    if (operation === 'sessionInfo') return roster();
    if (operation === 'readCharacters') return { scene: null };
    throw new Error(`Unexpected operation: ${operation}`);
  });
  panel = new CampaignSharingPanel({
    workspace: { store: { sessionCall: call } },
    campaignId: 'fixture-campaign',
  });
});

afterEach(() => {
  panel.destroy();
  document.body.replaceChildren();
  jest.restoreAllMocks();
});

test('Close works during loading and an old read cannot replace the roster after reopening', async () => {
  const old = deferred();
  call.mockImplementationOnce(() => old.promise);
  const opening = panel.open();
  expect(board.inert).toBe(true);
  close().click();
  expect(panel.root.isConnected).toBe(false);
  expect(board.inert).toBeFalsy();
  expect(document.activeElement).toBe(opener);

  call.mockResolvedValueOnce(roster('Current player'));
  await panel.open();
  old.resolve(roster('Old player'));
  await opening;
  expect(names()).toEqual(['Current player']);
  panel.root.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  expect(panel.root.isConnected).toBe(false);
  expect(document.activeElement).toBe(opener);
});

test('closing during a write discards the draft and keeps another invitation from being sent on reopen', async () => {
  const waiting = deferred();
  await panel.open();
  call.mockImplementationOnce(() => waiting.promise);
  submit('New player');
  expect(inviteCalls()).toHaveLength(1);
  close().click();
  expect(panel.root.isConnected).toBe(false);
  expect(field().value).toBe('');
  expect(board.inert).toBeFalsy();

  await panel.open();
  expect(panel.root.querySelector('[data-create-invite] button').disabled).toBe(true);
  submit('Duplicate attempt');
  expect(inviteCalls()).toHaveLength(1);
  call.mockResolvedValueOnce(roster('New player'));
  waiting.resolve({ id: 'player-0', name: 'New player', invite: 'fixture-secret' });
  await settle();
  expect(names()).toEqual(['New player']);
  expect(link().value).toBe('');
  expect(link().closest('[hidden]')).not.toBeNull();
  expect(panel.root.querySelector('[data-create-invite] button').disabled).toBe(false);
});

test.each([
  ['a rejection', Object.assign(new Error('Player name rejected'), { status: 400 }), /rejected/i],
  ['an uncertain response', new TypeError('Connection lost'), /could not confirm/i],
])(
  'a new invite clears the old link and reports %s without retrying',
  async (_, error, message) => {
    jest.spyOn(GameErrors, 'input').mockImplementation(() => {});
    await panel.open();
    call.mockResolvedValueOnce({
      id: 'player-0',
      name: 'First player',
      invite: 'fixture-first-secret',
    });
    submit('First player');
    await settle();
    expect(link().value).toContain('#invite=fixture-first-secret');
    expect(document.activeElement).toBe(link());

    const waiting = deferred();
    call.mockImplementationOnce(() => waiting.promise);
    submit('Second player');
    expect(link().value).toBe('');
    expect(link().closest('[hidden]')).not.toBeNull();
    waiting.reject(error);
    await settle();
    expect(field().value).toBe('Second player');
    expect(field().disabled).toBe(false);
    expect(link().value).toBe('');
    expect(panel.status.textContent).toMatch(message);
    expect(inviteCalls()).toHaveLength(2);
  }
);

test('a failed roster refresh does not erase a confirmed invitation, and refreshing only reads', async () => {
  jest.spyOn(GameErrors, 'input').mockImplementation(() => {});
  await panel.open();
  call
    .mockResolvedValueOnce({ id: 'player-0', name: 'New player', invite: 'fixture-secret' })
    .mockRejectedValueOnce(new Error('The player list is unavailable'));
  submit('New player');
  await settle();
  expect(panel.status.textContent).toContain('New player');
  expect(link().value).toContain('#invite=fixture-secret');
  expect(panel.root.querySelector('[aria-label="Player list status"]').textContent).toMatch(
    /the player list is unavailable/i
  );
  const refresh = panel.root.querySelector('[data-refresh-sharing]');
  call.mockResolvedValueOnce(roster('New player'));
  refresh.click();
  await settle();
  expect(names()).toEqual(['New player']);
  expect(inviteCalls()).toHaveLength(1);
});
