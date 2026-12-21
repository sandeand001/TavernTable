import fs from 'node:fs';
import path from 'node:path';
import SavedCharacterRoster, {
  SAVED_CHARACTER_DRAG_MIME,
} from '../../../src/ui/characters/SavedCharacterRoster.js';
import { SavedCharacterSheets } from '../../../src/ui/sessions/PlayerCharacterSheets.js';
import { GameErrors } from '../../../src/utils/error/ErrorHandler.js';

jest.mock('../../../src/ui/sessions/PlayerCharacterSheets.js', () => ({
  SavedCharacterSheets: jest.fn(),
}));
jest.mock('../../../src/ui/characters/characterServices.js', () => ({
  notifyCharacterChanged: jest.fn(),
}));
jest.mock('../../../src/utils/error/ErrorHandler.js', () => ({ GameErrors: { input: jest.fn() } }));

let records, library, gm, roster, sheets, onOpenPlaced, unsubscribe;
const settle = async () => {
  for (let index = 0; index < 25; index++) await Promise.resolve();
};

beforeEach(() => {
  jest.clearAllMocks();
  records = new Map([
    [
      'hero',
      {
        id: 'hero',
        name: 'Saved hero',
        classId: 'fighter',
        level: 3,
        hp: { current: 4 },
        characterKind: 'pc',
        tokenAppearance: 'knight',
      },
    ],
    [
      'npc',
      {
        id: 'npc',
        name: 'Saved NPC',
        classId: '',
        level: 1,
        hp: { current: 7 },
        characterKind: 'npc',
        disposition: 'friendly',
        tokenAppearance: 'mutant',
      },
    ],
  ]);
  library = {
    campaign: { id: 'campaign', name: 'Table', ruleset: '2024' },
    store: { identity: { role: 'dm' } },
    classes: new Map(),
    list: () => [...records.values()],
    get: (id) => {
      if (!records.has(id)) throw new Error('Character missing');
      return { ...records.get(id) };
    },
    create: jest.fn(async (name, options) => {
      records.set('new-character', {
        id: 'new-character',
        name,
        classId: '',
        level: 1,
        ...options,
      });
      return 'new-character';
    }),
    edit: jest.fn(async (id, updates) => records.set(id, { ...records.get(id), ...updates })),
    import: jest.fn(async () => {
      records.set('imported', {
        id: 'imported',
        name: 'Imported',
        classId: '',
        level: 1,
        characterKind: 'pc',
        tokenAppearance: 'knight',
      });
      return 'imported';
    }),
  };
  unsubscribe = jest.fn();
  gm = {
    characterServices: { library },
    placedTokens: [{ id: 'npc-token', characterSheetId: 'npc', name: 'Saved NPC', type: 'mutant' }],
    tokenManager: {
      selectedSavedCharacterId: null,
      selectSavedCharacter: jest.fn((id) => {
        gm.tokenManager.selectedSavedCharacterId = id;
      }),
      cancelSavedCharacterPlacement: jest.fn(() => {
        gm.tokenManager.selectedSavedCharacterId = null;
      }),
    },
    token3DAdapter: { setSelectedToken: jest.fn(async () => {}) },
    sceneAutosave: { ready: true, subscribe: () => unsubscribe, flush: jest.fn(async () => {}) },
    inputCoordinator: {
      removeToken: jest.fn((token) => {
        gm.placedTokens = gm.placedTokens.filter((entry) => entry !== token);
      }),
    },
  };
  sheets = { open: jest.fn(async () => true), refresh: jest.fn(), destroy: jest.fn() };
  SavedCharacterSheets.mockImplementation(() => sheets);
  onOpenPlaced = jest.fn(async () => true);
  roster = new SavedCharacterRoster({
    gameManager: gm,
    services: { library },
    onOpenPlaced,
  }).attach(document.body);
});
afterEach(() => {
  roster.destroy();
  document.body.replaceChildren();
});

test('the actual page puts campaign characters first without the old token palette', () => {
  const html = fs.readFileSync(path.resolve(__dirname, '..', '..', '..', 'index.html'), 'utf8');
  const page = new DOMParser().parseFromString(html, 'text/html');
  expect(page.getElementById('creatures-panel').querySelector('.section').id).toBe(
    'saved-character-roster'
  );
  expect(page.getElementById('creature-content')).toBeNull();
  expect(
    roster.list.compareDocumentPosition(roster.root.querySelector('[data-create-character]')) &
      Node.DOCUMENT_POSITION_FOLLOWING
  ).toBeTruthy();
  expect(roster.root.querySelector('form')).toBeNull();
  expect(page.getElementById('token-remove')).toBeNull();
});

test('Create Character opens the in-app form and closing returns focus without creating a record', () => {
  const button = roster.root.querySelector('[data-create-character]');
  button.focus();
  button.click();
  const modal = document.querySelector('[data-character-create-dialog]');
  expect(modal.getAttribute('role')).toBe('dialog');
  expect(modal.contains(roster.createForm)).toBe(true);
  expect(document.activeElement).toBe(roster.createForm.elements.namedItem('name'));
  modal.querySelector('[data-cancel]').click();
  expect(document.querySelector('[data-character-create-dialog]')).toBeNull();
  expect(document.activeElement).toBe(button);
  expect(library.create).not.toHaveBeenCalled();
});

test('a fresh creature dropdown groups available models and defaults to Mannequin', () => {
  roster.root.querySelector('[data-create-character]').click();
  const picker = roster.createForm.querySelector('[role="combobox"]');
  expect(picker.value).toBe('Mannequin');
  picker.click();
  expect(
    [...roster.createForm.querySelectorAll('[role="group"]')].map((group) => [
      group.getAttribute('aria-label'),
      [...group.querySelectorAll('[role="option"]')].map((o) => o.textContent),
    ])
  ).toEqual([
    ['Heroes', ['Armored Knight', 'Female Archer', 'Knight', 'Mannequin']],
    ['Enemies', ['Mutant', 'Zombie']],
  ]);
});

test('search survives refresh, uses display names instead of legacy IDs and clears a revoked choice', () => {
  roster.root.querySelector('[data-create-character]').click();
  const input = roster.createForm.querySelector('[role="combobox"]'),
    field = roster.createForm.elements.tokenAppearance;
  const hasCharacterModelPack = jest.fn().mockReturnValue(true);
  gm.modelAssetCache = { hasCharacterModelPack };
  roster.render();
  input.value = '  MoNk ';
  input.dispatchEvent(new Event('input'));
  roster.render();
  const options = () => [...roster.createForm.querySelectorAll('[role="option"]')];
  expect(options().map((e) => e.textContent)).toEqual(['Monk']);
  expect(field.value).toBe('');
  options()[0].click();
  expect(field.value).toBe('hearthfold-monk');
  hasCharacterModelPack.mockReturnValue(false);
  roster.render();
  expect(field.value).toBe('');
  expect(input.validity.valueMissing).toBe(true);
  expect(roster.createForm.textContent).toContain('no longer available');
  input.click();
  expect(options().some((e) => e.dataset.id === 'hearthfold-monk')).toBe(false);
});

test('filtering by group, no results and Escape do not submit or overwrite the chosen model', () => {
  roster.root.querySelector('[data-create-character]').click();
  gm.modelAssetCache = { hasCharacterModelPack: () => true };
  roster.render();
  const input = roster.createForm.querySelector('[role="combobox"]');
  const filter = (value) => {
    input.value = value;
    input.dispatchEvent(new Event('input'));
  };
  const key = (value) =>
    input.dispatchEvent(
      new KeyboardEvent('keydown', { key: value, bubbles: true, cancelable: true })
    );
  filter('boss');
  expect(roster.createForm.querySelectorAll('[role="option"]')).toHaveLength(10);
  filter('misspelled dragon');
  expect(roster.createForm.textContent).toContain('No matching appearances.');
  expect(roster.createForm.elements.tokenAppearance.value).toBe('');
  key('Enter');
  expect(input.validity.valid).toBe(false);
  key('Escape');
  expect(input.value).toBe('Mannequin');
  expect(roster.createForm.isConnected).toBe(true);
  expect(library.create).not.toHaveBeenCalled();
});

test('collapsed PC, NPC and disposition groups survive refreshes and filtering', () => {
  const group = (id) => roster.list.querySelector(`[data-character-group="${id}"]`);
  for (const id of ['pc', 'npc', 'npc-friendly']) {
    expect(group(id).open).toBe(true);
    group(id).open = false;
  }
  records.get('npc').name = 'Renamed NPC';
  roster.render();
  for (const id of ['pc', 'npc', 'npc-friendly']) expect(group(id).open).toBe(false);
  roster.search.value = 'hero';
  roster.search.dispatchEvent(new Event('input'));
  expect(group('npc-friendly')).toBeNull();
  roster.search.value = '';
  roster.search.dispatchEvent(new Event('input'));
  for (const id of ['pc', 'npc', 'npc-friendly']) expect(group(id).open).toBe(false);
});

test('Remove from map removes only the placement and saves without deleting the character', async () => {
  records.get('npc').tokenAppearance = 'knight';
  roster.list.querySelector('[data-roster-character="npc"] [data-roster-action="remove"]').click();
  await settle();
  expect(gm.inputCoordinator.removeToken).toHaveBeenCalledWith(
    expect.objectContaining({ id: 'npc-token' })
  );
  expect(gm.sceneAutosave.flush).toHaveBeenCalledTimes(2);
  expect(gm.placedTokens).toHaveLength(0);
  expect(records.get('npc')).toMatchObject({ hp: { current: 7 }, tokenAppearance: 'knight' });
  expect(
    roster.list.querySelector('[data-roster-character="npc"] [data-roster-action="place"]')
  ).toHaveProperty('disabled', false);
});

test('removing a token preserves its model when the sheet has no appearance, even after reopening', async () => {
  records.get('hero').tokenAppearance = '';
  gm.placedTokens.push({ id: 'scout', characterSheetId: 'hero', type: 'knight' });
  const before = library.get('hero');
  roster.render();
  roster.list.querySelector('[data-roster-character="hero"] [data-roster-action="remove"]').click();
  await settle();
  expect(gm.placedTokens.some((token) => token.id === 'scout')).toBe(false);
  roster.destroy();
  roster = new SavedCharacterRoster({
    gameManager: gm,
    services: { library },
    onOpenPlaced,
  }).attach(document.body);
  const card = roster.list.querySelector('[data-roster-character="hero"]');
  const place = card.querySelector('[data-roster-action="place"]');
  expect(place.disabled).toBe(false);
  expect(card.draggable).toBe(true);
  place.click();
  await settle();
  expect(gm.tokenManager.selectSavedCharacter).toHaveBeenCalledWith('hero', 'knight');
  expect(library.get('hero')).toEqual({ ...before, tokenAppearance: 'knight' });
});

test('a failed appearance save does not discard the only token with the model', async () => {
  records.get('npc').tokenAppearance = '';
  library.edit.mockRejectedValueOnce(new Error('Save rejected'));
  roster.render();
  roster.list.querySelector('[data-roster-character="npc"] [data-roster-action="remove"]').click();
  await settle();
  expect(gm.inputCoordinator.removeToken).not.toHaveBeenCalled();
  expect(roster.status.textContent).toContain('Save rejected');
});

test('an unplaced sheet without a model can be repaired without replacing a protected appearance', async () => {
  records.get('hero').tokenAppearance = '';
  records.get('npc').tokenAppearance = 'quaternius-imp';
  gm.placedTokens = [];
  roster.render();
  const hero = roster.list.querySelector('[data-roster-character="hero"]');
  const npc = roster.list.querySelector('[data-roster-character="npc"]');
  expect(hero.draggable).toBe(false);
  expect(npc.draggable).toBe(false);
  expect(npc.querySelector('[data-roster-appearance]')).toBeNull();
  const choice = hero.querySelector('[data-roster-appearance]');
  expect(choice).not.toBeNull();
  expect(choice.value).toBe('');
  expect(choice.querySelector('[value="quaternius-imp"]')).toBeNull();
  choice.value = 'knight';
  choice.dispatchEvent(new Event('change', { bubbles: true }));
  await settle();
  expect(library.edit).toHaveBeenCalledWith('hero', { tokenAppearance: 'knight' });
  expect(hero.querySelector('[data-roster-action="place"]').disabled).toBe(false);
  expect(hero.draggable).toBe(true);
  expect(hero.querySelector('[data-roster-appearance]')).toBeNull();
  expect(library.create).not.toHaveBeenCalled();
  expect(gm.placedTokens).toHaveLength(0);
});

test('a failed appearance save leaves the only known sprite on the map', async () => {
  records.get('npc').tokenAppearance = '';
  const error = new Error('Character appearance could not be saved');
  library.edit.mockRejectedValueOnce(error);
  roster.list.querySelector('[data-roster-character="npc"] [data-roster-action="remove"]').click();
  await settle();
  expect(gm.inputCoordinator.removeToken).not.toHaveBeenCalled();
  expect(gm.placedTokens).toHaveLength(1);
  expect(roster.status.textContent).toBe(error.message);
});

test('the creature picker names the model Zombie while retaining legacy saved appearance compatibility', async () => {
  roster.createForm.querySelector('[role="combobox"]').click();
  const option = roster.createForm.querySelector('[role="option"][data-id="monk"]');
  expect(option.textContent).toBe('Zombie');
  roster.createForm.elements.name.value = 'Walker';
  option.click();
  roster.createForm.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  await settle();
  expect(library.create).toHaveBeenCalledWith(
    'Walker',
    expect.objectContaining({ tokenAppearance: 'monk' })
  );
  expect(records.get('new-character').name).toBe('Walker');
});

test('saved cards use their persisted appearance and are grouped without a next-sprite workflow', () => {
  const hero = roster.list.querySelector('[data-roster-character="hero"]');
  expect(hero.draggable).toBe(true);
  expect(hero.closest('[data-character-group]').dataset.characterGroup).toBe('pc');
  expect(
    roster.list.querySelector('[data-roster-character="npc"]').closest('[data-character-group]')
      .dataset.characterGroup
  ).toBe('npc-friendly');
  expect(roster.list.querySelector('[data-character-appearance]')).toBeNull();
  const transfer = { setData: jest.fn() };
  const event = new Event('dragstart', { bubbles: true });
  Object.defineProperty(event, 'dataTransfer', { value: transfer });
  hero.dispatchEvent(event);
  expect(transfer.setData).toHaveBeenCalledWith(
    SAVED_CHARACTER_DRAG_MIME,
    JSON.stringify({ characterId: 'hero', appearance: 'knight' })
  );
  expect(records.get('hero').hp.current).toBe(4);
});

test('character tiles start name-only and expand without opening or moving the character', () => {
  const card = roster.list.querySelector('[data-roster-character="npc"]');
  expect(card.tagName).toBe('DETAILS');
  expect(card.open).toBe(false);
  const name = card.querySelector(':scope > summary');
  expect(name.textContent).toBe('Saved NPC');
  name.click();
  expect(card.open).toBe(true);
  expect(card.querySelector('[data-roster-action="focus"]').textContent).toBe('Focus');
  expect(card.querySelector('[data-roster-action="open"]').textContent).toBe('Open sheet');
  expect(onOpenPlaced).not.toHaveBeenCalled();
  expect(library.create).not.toHaveBeenCalled();
  name.click();
  expect(card.open).toBe(false);
});

test('expanded character and assignment controls survive a roster refresh', () => {
  const card = roster.list.querySelector('[data-roster-character="npc"]');
  card.querySelector(':scope > summary').click();
  card.querySelector('[data-character-assign] > summary').click();
  records.get('npc').name = 'Renamed NPC';
  roster.render();
  expect(roster.list.querySelector('[data-roster-character="npc"]')).toBe(card);
  expect(card.open).toBe(true);
  expect(card.querySelector('[data-character-assign]').open).toBe(true);
  expect(card.querySelector(':scope > summary').textContent).toBe('Renamed NPC');
});

test('DM creation saves the chosen token and NPC group before the new card can be dragged', async () => {
  roster.list.querySelector('[data-character-group="npc"]').open = false;
  roster.root.querySelector('[data-create-character]').click();
  roster.createForm.elements.name.value = 'New guard';
  roster.createForm.elements.tokenAppearance.value = 'knight';
  roster.createForm.elements.characterKind.value = 'npc';
  roster.createForm.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  await settle();
  expect(library.create).toHaveBeenCalledWith('New guard', {
    tokenAppearance: 'knight',
    characterKind: 'npc',
    disposition: 'neutral',
  });
  expect(roster.list.querySelector('[data-roster-character="new-character"]').draggable).toBe(true);
  expect(gm.placedTokens).toHaveLength(1);
  expect(sheets.open).not.toHaveBeenCalled();
  expect(document.querySelector('[data-character-create-dialog]')).toBeNull();
  expect(roster.list.querySelector('[data-character-group="npc"]').open).toBe(true);
});

test('saved appearances survive a fresh roster and existing tokens remain draggable for the DM', () => {
  roster.destroy();
  roster = new SavedCharacterRoster({
    gameManager: gm,
    services: { library },
    onOpenPlaced,
  }).attach(document.body);
  expect(roster.list.querySelector('[data-roster-character="hero"]').draggable).toBe(true);
  expect(roster.list.querySelector('[data-roster-character="npc"]').draggable).toBe(true);
});

test('invalid or inaccessible token choices do not create partial character records', async () => {
  const hasCharacterModelPack = jest.fn().mockReturnValue(true);
  gm.modelAssetCache = { hasCharacterModelPack };
  roster.render();
  roster.createForm.elements.name.value = 'Unavailable';
  roster.createForm.elements.tokenAppearance.value = 'quaternius-elf-female';
  hasCharacterModelPack.mockReturnValue(false);
  roster.createForm.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  await settle();
  expect(library.create).not.toHaveBeenCalled();
  expect(roster.status.textContent).toContain('available creature type');
  expect(GameErrors.input).toHaveBeenCalled();
});

test('a failed protected model preflight leaves creation open without a partial record', async () => {
  gm.modelAssetCache = { hasCharacterModelPack: (id) => id === 'hearthfold-v1' };
  gm.token3DAdapter.prepareTokenAppearance = jest
    .fn()
    .mockRejectedValue(new Error('Character model could not be loaded'));
  roster.root.querySelector('[data-create-character]').click();
  roster.createForm.elements.name.value = 'Failed model';
  const search = roster.createForm.querySelector('[role="combobox"]');
  search.value = 'hero';
  search.dispatchEvent(new Event('input'));
  roster.createForm.querySelector('[data-id="hearthfold-cleric"]').click();
  roster.createForm.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  await settle();
  expect(gm.token3DAdapter.prepareTokenAppearance).toHaveBeenCalledWith('hearthfold-cleric');
  expect(library.create).not.toHaveBeenCalled();
  expect(roster.createStatus.textContent).toContain('could not be loaded');
  expect(roster.createForm.isConnected).toBe(true);
});

test('the DM can assign one NPC to several players without changing its character data', async () => {
  const players = [
    { id: 'one', name: 'One', characterIds: [], placementGrants: [] },
    { id: 'two', name: 'Two', characterIds: [], placementGrants: [] },
  ];
  library.store.sessionCall = jest.fn(async (operation, args) => {
    if (operation === 'assignCharacter')
      players.find((player) => player.id === args[1]).characterIds.push(args[2]);
    return { players };
  });
  roster.players = players;
  roster.render();
  for (const id of ['one', 'two']) {
    const control = roster.list.querySelector(
      `[data-roster-character="npc"] [data-roster-player="${id}"]`
    );
    control.checked = true;
    control.dispatchEvent(new Event('change', { bubbles: true }));
    await settle();
  }
  expect(library.store.sessionCall).toHaveBeenCalledWith('assignCharacter', [
    'campaign',
    'one',
    'npc',
    true,
  ]);
  expect(library.store.sessionCall).toHaveBeenCalledWith('assignCharacter', [
    'campaign',
    'two',
    'npc',
    true,
  ]);
  expect(records.get('npc').hp.current).toBe(7);
});

test('the initial single-board map is available for player placement before adding connected maps', () => {
  library.savedScene = JSON.stringify({ version: 1, grid: { cols: 25, rows: 25 } });
  roster.render();
  expect(
    [...roster.createForm.elements.placementMap.options].map((option) => option.value)
  ).toContain('map-main');
});

test('opening a card reuses its saved sheet or its existing canonical token', async () => {
  await roster.open('hero');
  expect(sheets.open).toHaveBeenCalledWith('hero');
  await roster.open('npc');
  expect(onOpenPlaced).toHaveBeenCalledWith(gm.placedTokens[0]);
  expect(library.create).not.toHaveBeenCalled();
});

test('Place remains a click alternative and Escape cancels without altering the record', async () => {
  roster.list.querySelector('[data-roster-character="hero"] [data-roster-action="place"]').click();
  await settle();
  expect(gm.tokenManager.selectSavedCharacter).toHaveBeenCalledWith('hero', 'knight');
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
  expect(gm.tokenManager.cancelSavedCharacterPlacement).toHaveBeenCalled();
  expect(records.get('hero').hp.current).toBe(4);
});

test('save failures stay visible and destroying the roster releases subscriptions', async () => {
  roster.root.querySelector('[data-create-character]').click();
  library.create.mockRejectedValueOnce(new Error('Host unavailable'));
  roster.createForm.elements.name.value = 'New hero';
  roster.createForm.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  await settle();
  expect(roster.status.textContent).toContain('Host unavailable');
  expect(roster.createStatus.textContent).toContain('Host unavailable');
  expect(GameErrors.input).toHaveBeenCalled();
  roster.destroy();
  expect(unsubscribe).toHaveBeenCalledTimes(1);
  expect(document.querySelector('[data-character-create-dialog]')).toBeNull();
});

test('players cannot construct the DM creation and assignment menu', () => {
  expect(
    () =>
      new SavedCharacterRoster({
        gameManager: gm,
        services: { library, sessionRole: 'player' },
        onOpenPlaced,
      })
  ).toThrow('DM');
});
