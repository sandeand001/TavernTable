import CompendiumSidebar from '../../../src/ui/characters/CompendiumSidebar.js';
import { CharacterLibrary } from '../../../src/entities/characters/CharacterLibrary.js';
import { CompendiumCatalog } from '../../../src/entities/characters/CompendiumCatalog.js';
import snapshot from '../../../assets/data/srd2014.json';
import npcPack from '../../../assets/data/resources/srd-2014-5.1-seed.2.json';

let sidebar;
let services;
let token;
let gameManager;

beforeEach(() => {
  localStorage.clear();
  const catalog = new CompendiumCatalog({ ...snapshot, ruleset: '2014' });
  services = {
    catalog,
    library: new CharacterLibrary({
      ruleset: '2014',
      storage: globalThis.localStorage,
      catalog: catalog.entries,
      classes: catalog.classes,
    }),
  };
  token = { id: 'hero', type: 'knight', name: 'Aster' };
  gameManager = {
    placedTokens: [token],
    token3DAdapter: { getSelectedToken: () => token },
  };
  sidebar = new CompendiumSidebar({ gameManager, services }).attach(document.body);
});

afterEach(() => {
  sidebar?.destroy();
  document.body.replaceChildren();
});

test('the DM can apply a complete NPC block to an explicit saved NPC while a PC is selected', async () => {
  sidebar.destroy();
  const catalog = new CompendiumCatalog({ ...npcPack, version: 1 });
  services = {
    catalog,
    library: new CharacterLibrary({
      ruleset: '2014',
      catalog: catalog.entries,
      classes: catalog.classes,
      storage: localStorage,
    }),
  };
  const pc = services.library.create('Selected player', { tokenAppearance: 'knight' });
  const npc = services.library.create('Saved guard', {
    characterKind: 'npc',
    tokenAppearance: 'knight',
  });
  token = { id: 'player-token', name: 'Selected player', type: 'knight', characterSheetId: pc };
  gameManager = { placedTokens: [token], token3DAdapter: { getSelectedToken: () => token } };
  sidebar = new CompendiumSidebar({ gameManager, services }).attach(document.body);
  await sidebar.open();
  sidebar.panel.searchInput.value = 'Goblin';
  sidebar.panel.searchInput.dispatchEvent(new Event('input'));
  const destination = sidebar.root.querySelector('[aria-label="Compendium destination"]');
  destination.value = npc;
  destination.dispatchEvent(new Event('change'));
  [...sidebar.panel.results.children]
    .find((row) => row.querySelector('summary').textContent === 'Goblin')
    .querySelector('summary')
    .click();
  const button = sidebar.root.querySelector('[aria-label="Apply to NPC Goblin"]');
  expect(button.hidden).toBe(false);
  const confirm = jest.spyOn(window, 'confirm').mockReturnValue(false);
  try {
    const before = services.library.get(npc);
    button.click();
    expect(services.library.get(npc)).toEqual(before);
    confirm.mockReturnValue(true);
    button.click();
    const source = catalog.entries.find(
      (entry) => entry.kind === 'monster' && entry.name === 'Goblin'
    );
    expect(services.library.get(npc).npcStatBlock).toEqual(source);
    expect(services.library.get(npc).hp.max).toBe(source.statBlock.fields.hit_points);
    expect(services.library.get(pc).npcStatBlock).toBeUndefined();
  } finally {
    confirm.mockRestore();
  }
});

test('the independent compendium can add to the selected creature without opening a sheet', async () => {
  await sidebar.open();
  const search = sidebar.root.querySelector('[aria-label="Search compendium"]');
  search.value = 'shield';
  search.dispatchEvent(new Event('input', { bubbles: true }));
  sidebar.root.querySelector('[data-entry-id="item:shield"] > summary').click();
  sidebar.root.querySelector('[aria-label="Add Shield"]').click();
  expect(document.querySelector('.character-sheet-window')).toBeNull();
  const saved = services.library.get(token.characterSheetId);
  expect(saved.name).toBe('Aster');
  expect(saved.equipment).toEqual([
    expect.objectContaining({ entryId: 'item:shield', equipped: false }),
  ]);
  expect(sidebar.root.querySelector('[aria-label="Compendium status"]').textContent).toContain(
    'Shield'
  );
  expect(sidebar.root.querySelector('[aria-label="Compendium status"]').textContent).toContain(
    'Aster'
  );
});

test('the selected destination shows its canonical saved name once, even if the token label is stale', async () => {
  token.characterSheetId = services.library.create('Mira');
  await sidebar.open();
  const destination = sidebar.root.querySelector('[aria-label="Compendium destination"]');
  expect(destination.selectedOptions[0].textContent).toBe('Selected creature: Mira');
});

test('browsing needs no selection, and the picker can add to a saved character without a token link', async () => {
  gameManager.token3DAdapter.getSelectedToken = () => null;
  const id = services.library.create('Mira');
  await sidebar.open();
  const search = sidebar.root.querySelector('[aria-label="Search compendium"]');
  search.value = 'shield';
  search.dispatchEvent(new Event('input', { bubbles: true }));
  sidebar.root.querySelector('[data-entry-id="item:shield"] > summary').click();
  expect(sidebar.root.querySelector('[aria-label="Add Shield"]').disabled).toBe(true);
  expect(sidebar.root.querySelector('[data-entry-id="item:shield"]').open).toBe(true);
  const destination = sidebar.root.querySelector('[aria-label="Compendium destination"]');
  destination.value = id;
  destination.dispatchEvent(new Event('change', { bubbles: true }));
  sidebar.root.querySelector('[aria-label="Add Shield"]').click();
  expect(services.library.get(id).equipment[0].entryId).toBe('item:shield');
  expect(token.characterSheetId).toBeUndefined();
});
