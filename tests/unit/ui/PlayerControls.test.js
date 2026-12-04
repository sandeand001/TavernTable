import { readFileSync } from 'node:fs';
import path from 'node:path';
import PlayerControls from '../../../src/ui/sessions/PlayerControls.js';
import { CharacterLibrary } from '../../../src/entities/characters/CharacterLibrary.js';
import { SAVED_CHARACTER_DRAG_MIME } from '../../../src/ui/characters/CharacterRosterContent.js';

let controls, library, hero, npc, hidden, state;
beforeEach(() => {
  localStorage.clear();
  const html = readFileSync(path.resolve(__dirname, '..', '..', '..', 'index.html'), 'utf8');
  document.body.innerHTML = new DOMParser().parseFromString(html, 'text/html').body.innerHTML;
  library = new CharacterLibrary({ ruleset: '2014', catalog: [], storage: localStorage });
  hero = library.create('Scout', { tokenAppearance: 'knight' });
  npc = library.create('Guide', {
    characterKind: 'npc',
    tokenAppearance: 'mutant',
    disposition: 'friendly',
  });
  hidden = library.create('Unassigned secret', { tokenAppearance: 'knight' });
  state = {
    campaign: { id: 'table', name: 'Test table' },
    profile: { name: 'Player', characterIds: [hero, npc] },
    observerTokenId: null,
    observers: [],
    maps: [{ id: 'main', name: 'Courtyard' }],
    location: { id: 'location', name: 'Village' },
    view: { id: 'main', mode: 'placement-preview' },
    placementGrants: [{ id: 'grant', characterId: hero, mapId: 'main', area: true }],
    publicScene: { presentation: { mapId: 'main' } },
    gameplay: { version: 1, commands: ['place'], ownedTokens: [], turn: null },
  };
});
afterEach(() => {
  controls?.destroy();
  controls = null;
  document.body.replaceChildren();
  delete document.body.dataset.sessionRole;
});

test('a participant keeps a personal dice preference across sessions and a temporary campaign override', () => {
  controls = new PlayerControls({
    identity: { role: 'player', id: 'old-session', playerId: 'dice-participant' },
    library,
  });
  controls.update(state);
  const checkbox = controls.diceSettings.preference;
  checkbox.checked = false;
  checkbox.dispatchEvent(new Event('change'));
  state.campaign.diceMode = 'on';
  controls.update(state);
  expect(checkbox.checked).toBe(false);
  expect(controls.diceSettings.status.textContent).toBe('Campaign: 3D on');
  controls.destroy();
  controls = new PlayerControls({
    identity: { role: 'player', id: 'new-session', playerId: 'dice-participant' },
    library,
  });
  state.campaign.diceMode = 'choice';
  controls.update(state);
  expect(controls.diceSettings.preference.checked).toBe(false);
  expect(controls.diceSettings.status.textContent).toBe('');
});

test('players see only assigned PC and NPC cards, with no creation or next-sprite controls', () => {
  controls = new PlayerControls({
    identity: { role: 'player' },
    library,
    gameManager: { campaignMapId: 'main' },
  });
  controls.update(state);
  const roster = document.getElementById('saved-character-roster');
  expect(roster.textContent).toContain('Scout');
  expect(roster.textContent).toContain('Guide');
  expect(roster.textContent).not.toContain('Unassigned secret');
  expect(roster.querySelector('[data-character-group="npc-friendly"]')).not.toBeNull();
  expect(roster.querySelector('form')).toBeNull();
  expect(roster.querySelector('[data-player-appearance]')).toBeNull();
  expect(document.querySelector('[data-tab="terrain"]')).toBeNull();
  expect(document.querySelector('[data-tab="biomes"]').hidden).toBe(true);
  expect(document.querySelectorAll('[data-dice]')).toHaveLength(6);
});

test('player card selection expands only its permitted controls and survives live refresh', () => {
  const onSheet = jest.fn();
  controls = new PlayerControls({
    identity: { role: 'player' },
    library,
    gameManager: { campaignMapId: 'main' },
    onSheet,
  });
  controls.update(state);
  const card = document.querySelector(`[data-player-character="${hero}"]`);
  expect(card.tagName).toBe('DETAILS');
  expect(card.open).toBe(false);
  const name = card.querySelector(':scope > summary');
  expect(name.textContent).toBe('Scout');
  name.click();
  expect(card.open).toBe(true);
  expect(onSheet).not.toHaveBeenCalled();
  expect(card.querySelector('[data-roster-player]')).toBeNull();
  controls.update(state);
  expect(document.querySelector(`[data-player-character="${hero}"]`)).toBe(card);
  expect(card.open).toBe(true);
  card.querySelector('[data-assigned-character]').click();
  expect(onSheet).toHaveBeenCalledWith(hero);
});

test('player PC, NPC and disposition disclosures keep their state during host updates', () => {
  controls = new PlayerControls({
    identity: { role: 'player' },
    library,
    gameManager: { campaignMapId: 'main' },
  });
  controls.update(state);
  for (const id of ['pc', 'npc', 'npc-friendly'])
    document.querySelector(`[data-character-group="${id}"]`).open = false;
  library.edit(hero, { name: 'Updated Scout' });
  controls.update(state);
  for (const id of ['pc', 'npc', 'npc-friendly'])
    expect(document.querySelector(`[data-character-group="${id}"]`).open).toBe(false);
  expect(document.querySelector(`[data-player-character="${hidden}"]`)).toBeNull();
});

test('an assigned unplaced card drags its saved appearance, but placed characters cannot be dragged', () => {
  controls = new PlayerControls({
    identity: { role: 'player' },
    library,
    gameManager: { campaignMapId: 'main' },
  });
  controls.update(state);
  const card = document.querySelector(`[data-player-character="${hero}"]`);
  expect(card.draggable).toBe(true);
  const transfer = { setData: jest.fn() };
  const event = new Event('dragstart', { bubbles: true });
  Object.defineProperty(event, 'dataTransfer', { value: transfer });
  card.dispatchEvent(event);
  expect(transfer.setData).toHaveBeenCalledWith(
    SAVED_CHARACTER_DRAG_MIME,
    JSON.stringify({ characterId: hero, appearance: 'knight' })
  );
  state.observers = [{ id: 'real-scout', name: 'Scout', characterId: hero, mapId: 'main' }];
  state.observerTokenId = 'real-scout';
  controls.update(state);
  expect(document.querySelector(`[data-player-character="${hero}"]`).draggable).toBe(false);
});

test('unassigned, unapproved and busy character placements stay disabled', () => {
  controls = new PlayerControls({
    identity: { role: 'player' },
    library,
    gameManager: { campaignMapId: 'main' },
  });
  controls.update(state);
  expect(document.querySelector(`[data-player-character="${npc}"]`).draggable).toBe(false);
  expect(document.querySelector(`[data-player-character="${hidden}"]`)).toBeNull();
  controls.updateCommandState({ pending: true, canRetry: false, failure: null });
  expect(document.querySelector(`[data-player-character="${hero}"]`).draggable).toBe(false);
});

test('protected saved appearances are unavailable without their access provider', () => {
  library.edit(hero, { tokenAppearance: 'quaternius-elf-female' });
  let available = false;
  controls = new PlayerControls({
    identity: { role: 'player' },
    library,
    gameManager: {
      campaignMapId: 'main',
      modelAssetCache: { hasProtectedAssetKeyProvider: () => available },
    },
  });
  controls.update(state);
  expect(document.querySelector(`[data-player-character="${hero}"]`).draggable).toBe(false);
  available = true;
  controls.updateRoster();
  expect(document.querySelector(`[data-player-character="${hero}"]`).draggable).toBe(true);
});

test('Place passes the saved character appearance and area grant rather than creating another record', async () => {
  const onPlace = jest.fn(async () => {});
  controls = new PlayerControls({
    identity: { role: 'player' },
    library,
    gameManager: { campaignMapId: 'main' },
    onPlace,
  });
  controls.update(state);
  document.querySelector(`[data-player-place="${hero}"]`).click();
  await Promise.resolve();
  expect(onPlace).toHaveBeenCalledWith(hero, 'knight', 'grant');
  expect(library.list()).toHaveLength(3);
});

test('ending access clears the roster and destroying controls releases handlers', () => {
  const onSheet = jest.fn();
  controls = new PlayerControls({
    identity: { role: 'player' },
    library,
    gameManager: { campaignMapId: 'main' },
    onSheet,
  });
  controls.update(state);
  const card = document.querySelector(`[data-assigned-character="${hero}"]`);
  controls.endAccess({ clearPrivate: true });
  expect(document.getElementById('saved-character-roster').textContent).not.toContain('Scout');
  controls.destroy();
  card.click();
  expect(onSheet).not.toHaveBeenCalled();
});

test('DM controls remain hidden under the real application CSS', () => {
  const root = path.resolve(__dirname, '..', '..', '..');
  const styles = document.createElement('style');
  styles.textContent = `${readFileSync(path.join(root, 'src', 'ui', 'styles.css'), 'utf8')}\n${readFileSync(path.join(root, 'src', 'ui', 'sessions', 'player.css'), 'utf8')}`;
  document.head.append(styles);
  controls = new PlayerControls({ identity: { role: 'player' }, library });
  expect(getComputedStyle(document.querySelector('[data-tab="biomes"]')).display).toBe('none');
  expect(document.getElementById('token-remove')).toBeNull();
  styles.remove();
});
