import DmTurnTracker from '../../../src/ui/combat/DmTurnTracker.js';
import PlayerTurnTracker from '../../../src/ui/combat/PlayerTurnTracker.js';
import CombatSession from '../../../src/entities/characters/CombatSession.js';
import { CharacterLibrary } from '../../../src/entities/characters/CharacterLibrary.js';
import { notifyCombatChanged } from '../../../src/ui/characters/characterServices.js';
import { rollForSheet } from '../../../src/ui/characters/playActions.js';

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const button = (root, label) =>
  [...root.querySelectorAll('button')].find((candidate) => candidate.textContent.trim() === label);
const cleanups = [];

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  jest.restoreAllMocks();
  document.body.replaceChildren();
});

function dmTable() {
  localStorage.clear();
  const library = new CharacterLibrary({ ruleset: '2014', catalog: [], storage: localStorage });
  const creature = (id, name, mapId, options = {}) => ({
    id,
    name,
    type: 'mannequin',
    mapId,
    allegiance: options.characterKind === 'npc' ? 'hostile' : 'neutral',
    characterSheetId: library.create(name, options),
  });
  const hero = creature('hero', 'Hero', 'map-a');
  const goblin = creature('goblin', 'Goblin', 'map-a', { characterKind: 'npc' });
  const ogre = creature('ogre', 'Ogre', 'map-b', { characterKind: 'npc' });
  const gameManager = {
    placedTokens: [hero, goblin, ogre],
    campaignMapId: 'map-a',
    campaignWorld: {
      listMaps: () => [
        { id: 'map-a', name: 'Courtyard' },
        { id: 'map-b', name: 'Cellar' },
      ],
    },
    token3DAdapter: { isMovementInProgress: () => false, setTurnIndicator: jest.fn() },
  };
  const combat = new CombatSession({
    library,
    hasToken: (token) => gameManager.placedTokens.includes(token),
  });
  combat.subscribe(() => notifyCombatChanged(gameManager));
  gameManager.characterServices = { library, combat };
  const openCreature = jest.fn();
  const tracker = new DmTurnTracker({ gameManager, openCreature }).attach();
  cleanups.push(() => tracker.dispose());
  return {
    gameManager,
    combat,
    tracker,
    strip: tracker.strip.root,
    openCreature,
    hero,
    goblin,
    ogre,
  };
}

function digitalRoll(natural) {
  return async ({ expression, label }) => ({
    text: `${label}: ${expression} [${natural}] = ${natural}`,
    total: natural,
    summary: {
      label,
      total: natural,
      naturalD20: natural,
      breakdown: `${expression} = ${natural}`,
    },
  });
}

test('the DM strip starts combat with viewed-map creatures, rolls NPCs privately and begins in order', async () => {
  const dice = await import('../../../src/systems/dice/dice.js');
  const roll = jest.spyOn(dice, 'rollDiceExpression').mockImplementation(digitalRoll(14));
  const { gameManager, combat, strip, openCreature, hero, goblin } = dmTable();
  const ring = gameManager.token3DAdapter.setTurnIndicator;
  button(strip, 'Start combat').click();
  await flush();
  const setup = document.querySelector('[data-combat-setup]');
  expect(
    [...setup.querySelectorAll('[data-combatant]')].map((box) => [
      box.dataset.combatant,
      box.checked,
    ])
  ).toEqual([
    ['hero', true],
    ['goblin', true],
    ['ogre', false],
  ]);
  expect(setup.textContent).toContain('Cellar');
  setup.querySelector('[data-start-combat]').click();
  await flush();
  expect(strip.querySelector('.turn-tracker-heading').textContent).toBe('Initiative');
  expect(button(strip, 'Start round 1')).toBeUndefined();
  button(strip, 'Roll NPCs (1)').click();
  await flush();
  expect(roll).toHaveBeenCalledWith(
    { expression: '1d20+0', label: 'Goblin: Initiative' },
    { physical: false, publish: false }
  );
  combat.recordInitiative(combat.captureRoll(hero), {
    label: 'Hero: Initiative',
    expression: '1d20+0',
    rollText: 'Hero: Initiative = 9',
    rollResult: { label: 'Hero: Initiative', total: 9, breakdown: '1d20+0 = 9' },
  });
  await flush();
  expect(combat.activeToken).toBe(goblin);
  expect(ring).toHaveBeenLastCalledWith('goblin');
  expect(strip.querySelector('.turn-tracker-heading').textContent).toBe('Round 1');
  expect(strip.querySelector('[aria-current="step"]').textContent).toContain('Goblin');
  expect(
    [...strip.querySelectorAll('.turn-tracker-value')].map((node) => node.textContent)
  ).toEqual(['14', '9']);
  button(strip, 'Next turn').click();
  await flush();
  expect(combat.activeToken).toBe(hero);
  expect(ring).toHaveBeenLastCalledWith('hero');
  strip.querySelector('[data-tracker-token="goblin"]').click();
  expect(openCreature).toHaveBeenCalledWith(goblin);
});

test('the DM can edit initiative, add a late creature and end combat after confirming', async () => {
  const { gameManager, combat, strip, hero, goblin, ogre } = dmTable();
  combat.startCombat([hero, goblin]);
  button(strip, 'Manage').click();
  const manager = document.querySelector('[data-turn-order-manager]');
  const value = manager.querySelector('[data-initiative-input="hero"]');
  value.value = '18';
  value.dispatchEvent(new Event('change', { bubbles: true }));
  await flush();
  expect(combat.turnOrderStatus().entries[0]).toMatchObject({ token: hero, initiative: 18 });
  manager.querySelector('[data-manage-action="add"][data-manage-token="ogre"]').click();
  await flush();
  expect(combat.turnOrderStatus().entries.at(-1)).toMatchObject({ token: ogre, initiative: null });
  manager.querySelector('[data-cancel]').click();
  button(strip, 'End combat').click();
  await flush();
  document.querySelector('[data-end-combat]').click();
  await flush();
  expect(combat.tracker).toBeNull();
  expect(combat.active).toBe(false);
  expect(gameManager.token3DAdapter.setTurnIndicator).toHaveBeenLastCalledWith(null);
  expect(button(strip, 'Start combat')).toBeTruthy();
});

test('the DM strip minimizes to its summary and main action and remembers the choice', async () => {
  const { gameManager, combat, tracker, strip, openCreature, hero, goblin } = dmTable();
  const toggle = strip.querySelector('[data-panel-toggle]');
  expect(toggle.hidden).toBe(true);
  expect(document.body.classList.contains('turn-tracker-top')).toBe(true);
  combat.startCombat([hero, goblin]);
  combat.setInitiative(hero, 12);
  combat.setInitiative(goblin, 8);
  await flush();
  expect(combat.activeToken).toBe(hero);
  expect(toggle.hidden).toBe(false);
  toggle.click();
  expect(toggle.getAttribute('aria-expanded')).toBe('false');
  expect(strip.querySelector('.turn-tracker-order').closest('[hidden]')).not.toBeNull();
  expect(button(strip, 'Manage').closest('[hidden]')).not.toBeNull();
  expect(button(strip, 'Next turn').closest('[hidden]')).toBeNull();
  expect(strip.querySelector('[role="status"]').textContent).toBe("Hero's turn");
  tracker.dispose();
  expect(document.body.classList.contains('turn-tracker-top')).toBe(false);
  const restored = new DmTurnTracker({ gameManager, openCreature }).attach();
  cleanups.push(() => restored.dispose());
  expect(restored.strip.root.classList.contains('is-collapsed')).toBe(true);
  expect(button(restored.strip.root, 'Next turn').closest('[hidden]')).toBeNull();
});

test('the DM strip stays above the DM menu, folding its rarer actions when the side panels crowd it', async () => {
  const panel = (id, rect) => {
    const element = Object.assign(document.createElement('div'), { id });
    element.getBoundingClientRect = () => ({ top: 0, bottom: 200, ...rect });
    document.body.append(element);
    return element;
  };
  panel('dice-panel', { left: 10, right: 410, width: 400 });
  const sidebar = panel('right-sidebar', { left: 724, right: 1024, width: 300 });
  const viewport = window.innerWidth;
  cleanups.push(() => (window.innerWidth = viewport));
  window.innerWidth = 1024;
  const { combat, strip, hero, goblin } = dmTable();
  combat.startCombat([hero, goblin]);
  await flush();
  expect(strip.dataset).toMatchObject({ placement: 'top', fit: 'compact' });
  expect(strip.style.getPropertyValue('--turn-tracker-left')).toBe('420px');
  expect(strip.style.getPropertyValue('--turn-tracker-right')).toBe('310px');
  const more = strip.querySelector('.turn-tracker-overflow');
  more.click();
  expect(strip.dataset.overflow).toBe('open');
  expect(more.getAttribute('aria-expanded')).toBe('true');
  button(strip, 'Manage').click();
  expect(strip.dataset.overflow).toBe('closed');
  expect(document.querySelector('[data-turn-order-manager]')).not.toBeNull();
  window.innerWidth = 900;
  sidebar.getBoundingClientRect = () => ({
    top: 0,
    bottom: 200,
    left: 620,
    right: 900,
    width: 280,
  });
  window.dispatchEvent(new Event('resize'));
  expect(strip.dataset.placement).toBe('bottom');
  expect(document.body.classList.contains('turn-tracker-bottom')).toBe(true);
  expect(document.body.classList.contains('turn-tracker-top')).toBe(false);
  expect(strip.style.getPropertyValue('--turn-tracker-left')).toBe('10px');
});

test('the player strip shows the projected order without values and opens the owned sheet to roll', () => {
  const openSheet = jest.fn();
  const showTurn = jest.fn();
  const tracker = new PlayerTurnTracker({ openSheet, showTurn }).attach();
  cleanups.push(() => tracker.dispose());
  const strip = tracker.strip.root;
  const state = (phase, entries) => ({
    observers: [{ id: 'token-1', characterId: 'hero-id', name: 'Hero' }],
    publicScene: { actors: [] },
    gameplay: { tracker: { phase, round: phase === 'turns' ? 2 : 0, entries } },
  });
  tracker.update(
    state('initiative', [
      { tokenId: 'token-1', name: 'Hero', own: true, awaiting: true },
      { tokenId: 'token-2', name: 'Goblin' },
    ])
  );
  expect(strip.hidden).toBe(false);
  expect(strip.querySelector('.turn-tracker-value')).toBeNull();
  expect(strip.querySelector('[role="status"]').textContent).toBe('Roll initiative for Hero');
  expect(strip.dataset.attention).toBe('true');
  expect(showTurn).toHaveBeenLastCalledWith(null);
  button(strip, 'Open sheet').click();
  expect(openSheet).toHaveBeenCalledWith('hero-id');
  tracker.update(
    state('turns', [
      { tokenId: 'token-2', name: 'Goblin', current: true },
      { tokenId: 'token-1', name: 'Hero', own: true },
    ])
  );
  expect(showTurn).toHaveBeenLastCalledWith('token-2');
  expect(strip.querySelector('.turn-tracker-heading').textContent).toBe('Round 2');
  expect(strip.querySelector('[role="status"]').textContent).toBe("Goblin's turn");
  expect(strip.dataset.attention).toBe('false');
  expect(button(strip, 'Open sheet')).toBeUndefined();
  tracker.update({ ...state('turns', []), gameplay: { tracker: null } });
  expect(strip.hidden).toBe(true);
  expect(showTurn).toHaveBeenLastCalledWith(null);
  tracker.update({
    ...state('turns', []),
    gameplay: { tracker: null, turn: { tokenId: 'token-1' } },
  });
  expect(showTurn).toHaveBeenLastCalledWith('token-1');
});

test('a player initiative roll from the sheet asks the host to derive the roll', async () => {
  const rollInitiative = jest
    .fn()
    .mockResolvedValue({ receipt: { roll: { text: 'Hero: Initiative = 12' } } });
  const roll = jest.fn();
  const context = {
    token: { id: 'token-1' },
    characterId: 'hero-id',
    rollMode: 'advantage',
    rollStatus: document.createElement('output'),
    services: { playerGameplay: { rollInitiative, roll } },
  };
  await rollForSheet(context, {
    expression: '1d20+2',
    label: 'Hero: Initiative',
    check: true,
    initiative: true,
  });
  expect(rollInitiative).toHaveBeenCalledWith(context.token, { mode: 'advantage' });
  expect(roll).not.toHaveBeenCalled();
  expect(context.rollStatus.textContent).toBe('Hero: Initiative = 12');
});
