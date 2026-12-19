import CharacterSheetWindow from '../../../src/ui/components/CharacterSheetWindow.js';
import { CharacterLibrary } from '../../../src/entities/characters/CharacterLibrary.js';
import { CompendiumCatalog } from '../../../src/entities/characters/CompendiumCatalog.js';
import snapshot from '../../../assets/data/srd2014.json';
import npcPack from '../../../assets/data/resources/srd-2014-5.1-seed.2.json';
import { ErrorHandler } from '../../../src/utils/error/ErrorHandler.js';
import {
  targetingAvailability,
  validateTargetSelection,
} from '../../../src/rules/targeting/assessment.js';

let sheets;
let token;
let services;

beforeEach(() => {
  localStorage.clear();
  const catalog = new CompendiumCatalog({
    ...snapshot,
    ruleset: '2014',
    entries: [...snapshot.entries, ...npcPack.entries.filter((entry) => entry.kind === 'monster')],
  });
  services = {
    catalog,
    library: new CharacterLibrary({
      ruleset: '2014',
      storage: globalThis.localStorage,
      catalog: catalog.entries,
      classes: catalog.classes,
    }),
  };
  token = { id: 'hero', type: 'knight', name: 'Nora' };
  const gameManager = {
    placedTokens: [token],
    token3DAdapter: {
      setSelectedToken: jest.fn(),
      getSelectedToken: () => token,
      refreshMovementRange: jest.fn(),
      isMovementInProgress: () => false,
    },
  };
  sheets = new CharacterSheetWindow({ gameManager, characterServices: services }).attach();
});

afterEach(() => {
  jest.restoreAllMocks();
  sheets.destroy();
  document.body.replaceChildren();
});

async function pendingDefenceFixture({ queueAttack = false } = {}) {
  await sheets.open(token);
  const library = services.library;
  token.world = { x: 1.5, y: 0, z: 1.5 };
  const sword = library.add(token.characterSheetId, 'item:longsword', { equip: true });
  if (queueAttack) library.edit(token.characterSheetId, { classId: 'fighter', level: 5 });
  const defender = {
    id: 'defender',
    name: 'Defender',
    type: 'mannequin',
    characterSheetId: library.create('Defender'),
    world: { x: 2.5, y: 0, z: 1.5 },
  };
  library.edit(defender.characterSheetId, { classId: 'wizard', level: 1 });
  const shield = library.add(defender.characterSheetId, 'spell:shield');
  library.prepare(defender.characterSheetId, shield, true);
  sheets.gameManager.placedTokens.push(defender);
  const combat = sheets.gameManager.characterServices.combat;
  const targeting = {
    beginQuery: () => {},
    availability: () => ({ allowed: true }),
    validate: (_, __, selection) => selection,
    getAttackTarget: (id) => sheets.gameManager.placedTokens.find((token) => token.id === id),
    hasTokenId: (id) => sheets.gameManager.placedTokens.some((token) => token.id === id),
    choose: async () => ({
      manual: false,
      targets: [{ tokenId: defender.id, count: 1, name: 'Defender' }],
    }),
    finish: () => {},
    cancelFor: () => {},
  };
  combat.targeting = targeting;
  sheets.gameManager.characterServices.targeting = targeting;
  sheets.gameManager.token3DAdapter.playTokenAction = jest.fn().mockResolvedValue(undefined);
  combat.startTurn(token);
  const summary = { label: 'Longsword', total: 12, naturalD20: 12, breakdown: 'Attack rolled' };
  const used = combat.commitAction(
    combat.prepareAction(token, `attack:${sword}`),
    '',
    summary,
    {
      manual: false,
      mode: 'melee',
      targets: [{ tokenId: defender.id, count: 1, name: 'Defender' }],
    },
    [{ tokenId: defender.id, label: 'Attack', expression: '1d20', text: 'Attack rolled', summary }],
    { queueAttack }
  );
  return { library, combat, defender, used };
}

test('Finish & Play waits for the defender and shows damage after playback without spending the second attack', async () => {
  const { combat, defender, used } = await pendingDefenceFixture({ queueAttack: true });
  sheets.root.querySelector('[data-sheet-section="combat"]').click();
  const finish = () => sheets.root.querySelector('[data-sheet-action="attack-series-finish"]');
  const damage = () => document.querySelector('[aria-label="Damage for confirmed hits"]');
  const play = sheets.gameManager.token3DAdapter.playTokenAction;
  expect(finish().disabled).toBe(true);
  expect(damage()).toBeNull();
  const pass = combat
    .availableActions(defender)
    .find((action) => action.defenceFor?.decision === 'pass');
  combat.respondToDefence(defender, pass.id);
  expect(finish().disabled).toBe(false);
  expect(play).not.toHaveBeenCalled();
  let recover;
  play.mockImplementationOnce(() => new Promise((resolve) => (recover = resolve)));
  finish().click();
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(play).toHaveBeenCalledWith(
    token,
    used.visual.actionId,
    expect.objectContaining({
      waitForFinish: true,
      resolution: { targetId: defender.id, result: 'hit' },
    })
  );
  expect(damage()).toBeNull();
  recover(true);
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(damage().textContent).toContain('Longsword damage');
  expect(finish()).toBeNull();
  expect(combat.status(token)).toMatchObject({ isTurn: true, attacksRemaining: 1 });
});

test('Finish & Play does not open a Damage window for an attack that missed', async () => {
  const { combat, defender } = await pendingDefenceFixture({ queueAttack: true });
  sheets.root.querySelector('[data-sheet-section="combat"]').click();
  const shield = combat
    .availableActions(defender)
    .find((action) => action.defenceFor?.decision === 'shield');
  await combat.respondToDefence(defender, shield.id);
  sheets.root.querySelector('[data-sheet-action="attack-series-finish"]').click();
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(document.querySelector('[aria-label="Damage for confirmed hits"]')).toBeNull();
  expect(sheets.root.textContent).toContain('No confirmed hits to roll damage for.');
});

test('the defender gets an incoming React/Pass panel and confirms Shield before the original attack plays', async () => {
  const { combat, defender, used } = await pendingDefenceFixture();
  document.querySelector('[data-defence-prompt] [data-cancel]').click();
  await Promise.resolve();
  await sheets.open(defender);
  sheets.root.querySelector('[data-sheet-section="combat"]').click();
  const panel = sheets.root.querySelector('[aria-label="Incoming attack defence"]');
  expect(panel.textContent).toContain('React or Pass');
  panel.querySelector('[aria-label="Use React: Shield (+5 AC)"]').click();
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(combat.effectiveArmorClass(defender)).toBe(15);
  expect(combat.historyEntry(token, used.sequence).visual.resolution.result).toBe('miss');
  expect(sheets.root.querySelector('[aria-label="Incoming attack defence"]')).toBeNull();
  expect(sheets.gameManager.token3DAdapter.playTokenAction).toHaveBeenCalledTimes(1);
  expect(sheets.gameManager.token3DAdapter.playTokenAction).toHaveBeenCalledWith(
    token,
    used.visual.actionId,
    expect.objectContaining({ resolution: { targetId: defender.id, result: 'miss' } })
  );
});

test('the DM can confirm the target reaction from an automatic popout without changing character sheets', async () => {
  const { combat, defender, used } = await pendingDefenceFixture();
  const popup = document.querySelector('[data-defence-prompt]');
  expect(popup.getAttribute('role')).toBe('alertdialog');
  expect(popup.textContent).toContain('Defender');
  popup.querySelector('[data-reaction="shield"]').click();
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(combat.effectiveArmorClass(defender)).toBe(15);
  expect(combat.historyEntry(token, used.sequence).visual.resolution.result).toBe('miss');
  expect(sheets.activeToken).toBe(token);
  expect(document.querySelector('[data-defence-prompt]')).toBeNull();
  expect(sheets.gameManager.token3DAdapter.playTokenAction).toHaveBeenCalledTimes(1);
});

test('imported NPC attacks render and an explicit Multiattack sequence pays one action', async () => {
  const source = services.catalog.entries.find(
    (entry) => entry.kind === 'monster' && entry.name === 'Veteran'
  );
  token.characterSheetId = services.library.create('My veteran', { characterKind: 'npc' });
  services.library.add(token.characterSheetId, source.id, { replaceNpc: true });
  await sheets.open(token);
  sheets.root.querySelector('[data-sheet-section="equipment"]').click();
  expect(sheets.root.querySelector('[aria-label="Attack with Longsword"]')).toBeNull();
  const dagger = services.library.add(token.characterSheetId, 'item:dagger', { equip: true });
  await sheets.open(token);
  expect(sheets.root.querySelector('[aria-label="Attack with Dagger"]')).not.toBeNull();
  expect(services.library.get(token.characterSheetId).equipment[0].id).toBe(dagger);
  sheets.root.querySelector('[data-sheet-section="combat"]').click();
  sheets.root.querySelector('[aria-label="Start turn"]').click();
  const sequence = sheets.root.querySelector('[aria-label="Sequence for Multiattack"]');
  expect(sequence.options).toHaveLength(2);
  sequence.value = 'conditional';
  sequence.dispatchEvent(new Event('input', { bubbles: true }));
  sheets.root.querySelector('[aria-label="Use Multiattack"]').click();
  await new Promise((resolve) => setTimeout(resolve, 0));
  const combat = sheets.gameManager.characterServices.combat;
  expect(combat.history(token)[0].followups.filter((roll) => roll.attack)).toHaveLength(3);
  expect(sheets.root.querySelector('[aria-label="Actions remaining"]').textContent).toBe('0');
});

test('legendary actions and recharge checks precede Actions even with a legacy saved section order', async () => {
  const source = services.catalog.entries.find(
    (entry) => entry.kind === 'monster' && entry.name === 'Adult Black Dragon'
  );
  token.characterSheetId = services.library.create('Dragon', { characterKind: 'npc' });
  services.library.add(token.characterSheetId, source.id, { replaceNpc: true });
  services.library.layouts.savePage(token.characterSheetId, 'combat', {
    sectionOrder: ['favorites', 'action', 'bonus', 'reaction', 'free'],
    cardOrder: {},
    favorites: [],
  });
  await sheets.open(token);
  sheets.root.querySelector('[data-sheet-section="combat"]').click();
  const sections = [...sheets.root.querySelectorAll('[data-play-section]')].map(
    (section) => section.dataset.playSection
  );
  expect(sections.indexOf('legendary')).toBeGreaterThanOrEqual(0);
  expect(sections.indexOf('recharge')).toBeGreaterThanOrEqual(0);
  expect(sections.indexOf('legendary')).toBeLessThan(sections.indexOf('action'));
  expect(sections.indexOf('recharge')).toBeLessThan(sections.indexOf('action'));
  expect(sheets.root.querySelector('[data-play-section="bonus"]').textContent).toContain('None.');
  expect(
    sheets.root.querySelector('[data-play-section="legendary"] [aria-label="Use Wing Attack"]')
  ).not.toBeNull();
  const resistance = sheets.root.querySelector(
    '[data-play-section="legendary"] [aria-label="Use Legendary Resistance (3/Day)"]'
  );
  expect(resistance).not.toBeNull();
  expect(resistance.textContent).not.toContain('Legendary action (');
  expect(
    sheets.root.querySelector(
      '[data-play-section="recharge"] [aria-label="Use Recharge Acid Breath"]'
    )
  ).not.toBeNull();
  const combat = sheets.gameManager.characterServices.combat;
  const option = combat
    .availableActions(token)
    .find((action) => action.label.startsWith('Legendary Resistance'));
  combat.useAction(token, option.id);
  const pools = services.library.rest.status(token.characterSheetId).resources;
  expect(pools.find((pool) => pool.name === 'Legendary actions').remaining).toBe(3);
  expect(pools.find((pool) => pool.name.startsWith('Legendary Resistance')).remaining).toBe(2);
  expect(combat.status(token)).toMatchObject({ actions: 1, bonusActions: 1, reactions: 1 });
});

test('Non-combat excludes natural attacks, Multiattack, breath damage, legendary actions and recharge checks', async () => {
  const source = services.catalog.entries.find(
    (entry) => entry.kind === 'monster' && entry.name === 'Adult Black Dragon'
  );
  token.characterSheetId = services.library.create('Dragon', { characterKind: 'npc' });
  services.library.add(token.characterSheetId, source.id, { replaceNpc: true });
  await sheets.open(token);
  const combat = sheets.gameManager.characterServices.combat;
  combat.startTurn(token);
  const breath = combat.availableActions(token).find((action) => action.label === 'Acid Breath');
  combat.useAction(token, breath.id);
  combat.endTurn();
  combat.startTurn(token);
  sheets.root.querySelector('[data-sheet-section="noncombat"]').click();
  const excluded = [
    'Bite',
    'Claw',
    'Tail',
    'Multiattack',
    'Acid Breath',
    'Recharge Acid Breath',
    'Detect',
    'Tail Attack',
    'Wing Attack',
  ];
  const check = () => {
    for (const name of excluded)
      expect(sheets.root.querySelector(`[data-play-label="${name}"]`)).toBeNull();
    expect(sheets.root.querySelector('[data-play-label="Amphibious"]')).not.toBeNull();
  };
  check();
  combat.endTurn();
  const other = { id: 'other', characterSheetId: services.library.create('Other') };
  sheets.gameManager.placedTokens.push(other);
  combat.startTurn(other);
  check();
});

test('Non-combat retains utility spells but excludes damaging spells without attack rolls', async () => {
  await sheets.open(token);
  const library = services.library;
  library.edit(token.characterSheetId, { classId: 'wizard', level: 5 });
  for (const id of ['spell:magic-missile', 'spell:fly']) {
    const owned = library.add(token.characterSheetId, id);
    library.prepare(token.characterSheetId, owned, true);
  }
  await sheets.open(token);
  sheets.root.querySelector('[data-sheet-section="noncombat"]').click();
  expect(sheets.root.querySelector('[data-play-label="Magic Missile"]')).toBeNull();
  expect(sheets.root.querySelector('[data-play-label="Fly"]')).not.toBeNull();
  sheets.root.querySelector('[data-sheet-section="spells"]').click();
  expect(sheets.root.querySelector('[aria-label="Remove Magic Missile"]')).not.toBeNull();
});

test('Core shows automatic hover protection for a natural flyer', async () => {
  const source = services.catalog.entries.find(
    (entry) => entry.kind === 'monster' && entry.name === 'Adult Black Dragon'
  );
  token.characterSheetId = services.library.create('Dragon', { characterKind: 'npc' });
  services.library.add(token.characterSheetId, source.id, { replaceNpc: true });
  await sheets.open(token);
  const hover = sheets.root.querySelector('[aria-label="Can hover"]');
  expect(hover.checked).toBe(true);
  expect(hover.disabled).toBe(true);
});

test('Core reflects temporary Fly protection and removes it when concentration ends without changing base traits', async () => {
  await sheets.open(token);
  const library = services.library;
  library.edit(token.characterSheetId, { classId: 'wizard', level: 5 });
  const fly = library.add(token.characterSheetId, 'spell:fly');
  library.prepare(token.characterSheetId, fly, true);
  await sheets.open(token);
  const before = library.get(token.characterSheetId).fallTraits;
  expect(sheets.root.querySelector('[aria-label="Can hover"]')?.checked ?? false).toBe(false);
  const combat = sheets.gameManager.characterServices.combat;
  const actor = {
    id: token.id,
    name: 'Caster',
    world: { x: 0, y: 0, z: 0 },
    allegiance: 'friendly',
    creatureType: 'humanoid',
    conditions: [],
    abilities: {},
  };
  const board = {
    tokens: [actor],
    tileSize: 1,
    clearPath: () => true,
    clearPoint: () => true,
    clearArea: () => true,
    inside: () => true,
  };
  combat.targeting = {
    beginQuery: () => {},
    hasTokenId: (id) => id === token.id,
    availability: (_, action) => targetingAvailability(board, actor, action.targeting),
    validate: (_, action, selection) =>
      validateTargetSelection(board, actor, action.targeting, selection),
  };
  combat.commitAction(combat.prepareAction(token, `spell:${fly}`), '', null, {
    targets: [{ tokenId: token.id, count: 1 }],
    willingConfirmed: true,
  });
  expect(sheets.root.querySelector('[aria-label="Can hover"]').checked).toBe(true);
  expect(sheets.root.querySelector('[aria-label="Flying speed"]').textContent).toBe('60 ft');
  library.endConcentration(token.characterSheetId);
  combat.syncEffects();
  expect(sheets.root.querySelector('[aria-label="Can hover"]')?.checked ?? false).toBe(false);
  expect(sheets.root.querySelector('[aria-label="Flying speed"]')).toBeNull();
  expect(library.get(token.characterSheetId).fallTraits).toEqual(before);
});

test('sheet pages retain character notes and source rules without instructional boilerplate', async () => {
  const source = services.catalog.entries.find(
    (entry) => entry.kind === 'monster' && entry.name === 'Adult Black Dragon'
  );
  token.characterSheetId = services.library.create('Dragon', { characterKind: 'npc' });
  services.library.add(token.characterSheetId, source.id, { replaceNpc: true });
  services.library.edit(token.characterSheetId, { notes: 'Keep my campaign notes.' });
  await sheets.open(token);
  for (const section of ['combat', 'noncombat', 'core', 'equipment', 'spells', 'notes']) {
    sheets.root.querySelector(`[data-sheet-section="${section}"]`).click();
    expect(sheets.root.querySelector('.sheet-rules-coverage')).toBeNull();
    expect(sheets.root.querySelector('.sheet-reference')).toBeNull();
    expect(sheets.root.querySelector('[aria-label="Bio and notes"]').value).toBe(
      'Keep my campaign notes.'
    );
  }
  sheets.root.querySelector('[data-sheet-section="noncombat"]').click();
  expect(sheets.root.querySelector('[data-play-label="Amphibious"]').textContent).toContain(
    'breathe air and water'
  );
});

test('Adult Black Dragon applied to an existing NPC exposes attacks before combat and tracks its Multiattack', async () => {
  const source = services.catalog.entries.find(
    (entry) => entry.kind === 'monster' && entry.name === 'Adult Black Dragon'
  );
  token.characterSheetId = services.library.create('Neutral Trader', { characterKind: 'npc' });
  await sheets.open(token);
  services.library.add(token.characterSheetId, source.id, { replaceNpc: true });
  await sheets.open(token);
  sheets.root.querySelector('[data-sheet-section="combat"]').click();
  for (const name of ['Bite', 'Claw', 'Tail', 'Acid Breath', 'Multiattack'])
    expect(sheets.root.querySelector(`[aria-label="Use ${name}"]`)).not.toBeNull();
  const combat = sheets.gameManager.characterServices.combat;
  expect(combat.active).toBe(false);
  expect(combat.history(token)).toHaveLength(0);
  sheets.root.querySelector('[aria-label="Start turn"]').click();
  sheets.root.querySelector('[aria-label="Use Multiattack"]').click();
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(combat.history(token)[0].followups.filter((roll) => roll.attack)).toHaveLength(3);
  expect(sheets.root.querySelector('[aria-label="Actions remaining"]').textContent).toBe('0');
});

test('unavailable NPC attacks stay visible without permitting uses', async () => {
  const source = services.catalog.entries.find(
    (entry) => entry.kind === 'monster' && entry.name === 'Adult Black Dragon'
  );
  token.characterSheetId = services.library.create('Neutral Trader', { characterKind: 'npc' });
  services.library.add(token.characterSheetId, source.id, { replaceNpc: true });
  await sheets.open(token);
  const combat = sheets.gameManager.characterServices.combat;
  jest.spyOn(combat, 'availableActions').mockReturnValue([]);
  sheets.root.querySelector('[data-sheet-section="combat"]').click();
  const bite = sheets.root.querySelector('[aria-label="Use Bite"]');
  expect(bite).not.toBeNull();
  expect(bite.disabled).toBe(true);
  expect(bite.closest('article').textContent).toContain('Unavailable');
  bite.click();
  expect(combat.history(token)).toHaveLength(0);
});

test('NPC passive traits appear in Non-combat without becoming activations or disappearing during combat', async () => {
  const source = services.catalog.entries.find(
    (entry) => entry.kind === 'monster' && entry.name === 'Adult Black Dragon'
  );
  token.characterSheetId = services.library.create('Neutral Trader', { characterKind: 'npc' });
  services.library.add(token.characterSheetId, source.id, { replaceNpc: true });
  await sheets.open(token);
  for (const active of [false, true]) {
    if (active) {
      sheets.root.querySelector('[data-sheet-section="combat"]').click();
      sheets.root.querySelector('[aria-label="Start turn"]').click();
    }
    sheets.root.querySelector('[data-sheet-section="noncombat"]').click();
    const trait = sheets.root.querySelector('[data-play-label="Amphibious"]');
    expect(trait).not.toBeNull();
    expect(trait.textContent).toContain('breathe air and water');
    expect(trait.querySelector('[data-sheet-action="use-action"]')).toBeNull();
  }
});

test.each([
  [
    'Adult Black Dragon',
    { 'Walking speed': '40 ft', 'Flying speed': '80 ft', 'Swimming speed': '40 ft' },
  ],
  ['Brown Bear', { 'Walking speed': '40 ft', 'Climbing speed': '30 ft' }],
  ['Giant Shark', { 'Swimming speed': '50 ft' }],
  ['Purple Worm', { 'Walking speed': '50 ft', 'Burrowing speed': '30 ft' }],
])('%s shows only its applicable movement modes across the sheet', async (name, speeds) => {
  const source = services.catalog.entries.find(
    (entry) => entry.kind === 'monster' && entry.name === name
  );
  token.characterSheetId = services.library.create('Movement test', { characterKind: 'npc' });
  services.library.add(token.characterSheetId, source.id, { replaceNpc: true });
  await sheets.open(token);
  for (const section of ['combat', 'noncombat', 'core']) {
    sheets.root.querySelector(`[data-sheet-section="${section}"]`).click();
    const movement = sheets.root.querySelector('[aria-label="Movement speeds"]');
    expect(movement).not.toBeNull();
    expect(
      Object.fromEntries(
        [...movement.querySelectorAll('output')].map((output) => [
          output.getAttribute('aria-label'),
          output.textContent,
        ])
      )
    ).toEqual(speeds);
  }
  for (const [mode, label] of [
    ['swim', 'Swimming'],
    ['climb', 'Climbing'],
    ['burrow', 'Burrowing'],
  ])
    expect(sheets.root.querySelector(`[aria-label="${label} speed (feet)"]`).value).toBe(
      String(source.statBlock.fields[mode] ?? 0)
    );
});

test('Core configures every movement mode while the overview omits modes set to zero', async () => {
  await sheets.open(token);
  const movement = sheets.root.querySelector('[data-sheet-disclosure="core-movement"]');
  for (const label of ['Character', 'Flying', 'Swimming', 'Climbing', 'Burrowing'])
    expect(
      sheets.root.querySelector(`[aria-label="${label} speed (feet)"]`).closest('details')
    ).toBe(movement);
  const modes = [
    ['Swimming', 'swimSpeed', 30],
    ['Climbing', 'climbSpeed', 20],
    ['Burrowing', 'burrowSpeed', 10],
  ];
  for (const [label, key, speed] of modes) {
    const input = sheets.root.querySelector(`[aria-label="${label} speed (feet)"]`);
    expect(input.value).toBe('0');
    expect(sheets.root.querySelector(`[aria-label="${label} speed"]`)).toBeNull();
    input.value = String(speed);
    input.dispatchEvent(new Event('change', { bubbles: true }));
    expect(services.library.get(token.characterSheetId)[key]).toBe(speed);
    expect(sheets.root.querySelector(`[aria-label="${label} speed"]`).textContent).toBe(
      `${speed} ft`
    );
  }
  for (const [label] of modes) {
    const input = sheets.root.querySelector(`[aria-label="${label} speed (feet)"]`);
    input.value = '0';
    input.dispatchEvent(new Event('change', { bubbles: true }));
    expect(sheets.root.querySelector(`[aria-label="${label} speed"]`)).toBeNull();
    expect(sheets.root.querySelector(`[aria-label="${label} speed (feet)"]`).value).toBe('0');
  }
});

test('replacing a flying NPC removes its old movement modes without removing manual flight configuration', async () => {
  token.characterSheetId = services.library.create('Changing NPC', { characterKind: 'npc' });
  for (const name of ['Adult Black Dragon', 'Goblin']) {
    const source = services.catalog.entries.find(
      (entry) => entry.kind === 'monster' && entry.name === name
    );
    services.library.add(token.characterSheetId, source.id, { replaceNpc: true });
  }
  await sheets.open(token);
  expect(sheets.root.querySelector('[aria-label="Flying speed"]')).toBeNull();
  expect(sheets.root.querySelector('[aria-label="Swimming speed"]')).toBeNull();
  const flying = sheets.root.querySelector('[aria-label="Flying speed (feet)"]');
  expect(flying.closest('details')).toBe(
    sheets.root.querySelector('[data-sheet-disclosure="core-movement"]')
  );
  flying.value = '60';
  flying.dispatchEvent(new Event('change', { bubbles: true }));
  expect(services.library.get(token.characterSheetId).fallTraits.flySpeed).toBe(60);
  expect(sheets.root.querySelector('[aria-label="Flying speed"]').textContent).toBe('60 ft');
});

test('NPC resource controls show recharge/own-turn recovery and save explicit maximum adjustments', async () => {
  const source = services.catalog.entries.find(
    (entry) => entry.kind === 'monster' && entry.name === 'Adult Red Dragon'
  );
  token.characterSheetId = services.library.create('My dragon', { characterKind: 'npc' });
  services.library.add(token.characterSheetId, source.id, { replaceNpc: true });
  await sheets.open(token);
  sheets.root.querySelector('[data-rest-action="resources"]').click();
  const maximum = sheets.root.querySelector('[aria-label="Maximum Legendary actions"]');
  expect(maximum.value).toBe('3');
  maximum.value = '4';
  maximum.dispatchEvent(new Event('change', { bubbles: true }));
  expect(
    services.library.rest
      .status(token.characterSheetId)
      .resources.find((entry) => entry.name === 'Legendary actions').maximum
  ).toBe(4);
  expect(sheets.root.textContent).toContain('Explicit recharge check');
  expect(sheets.root.textContent).toContain('Start of own turn');
});

test('opening assigned NPC resource panels never exposes DM maximum controls', async () => {
  const source = services.catalog.entries.find(
    (entry) => entry.kind === 'monster' && entry.name === 'Adult Red Dragon'
  );
  token.characterSheetId = services.library.create('Assigned dragon', { characterKind: 'npc' });
  services.library.add(token.characterSheetId, source.id, { replaceNpc: true });
  const gm = { ...sheets.gameManager, characterServices: null };
  sheets.destroy();
  sheets = new CharacterSheetWindow({
    gameManager: gm,
    characterServices: { ...services, sessionRole: 'player' },
  }).attach();
  await sheets.open(token);
  const resources = () => sheets.root.querySelector('[data-rest-action="resources"]').click();
  resources();
  expect(sheets.root.querySelector('[aria-label="Remaining Fire Breath"]')).not.toBeNull();
  expect(sheets.root.querySelector('[data-npc-resource-maximum]')).toBeNull();
  sheets.root.querySelector('[data-rest-action="close"]').click();
  resources();
  expect(sheets.root.querySelector('[data-npc-resource-maximum]')).toBeNull();
});

test.each([
  ['fighter', 1, 1],
  ['rogue', 5, 1],
  ['barbarian', 5, 2],
  ['monk', 5, 2],
  ['paladin', 5, 2],
  ['ranger', 5, 2],
  ['fighter', 11, 3],
  ['fighter', 20, 4],
])(
  'a new %s level %i turn displays %i available attacks without committing the action',
  async (classId, level, attacks) => {
    await sheets.open(token);
    services.library.edit(token.characterSheetId, { classId, level });
    await sheets.open(token);
    sheets.root.querySelector('[data-sheet-section="combat"]').click();
    sheets.root.querySelector('[aria-label="Start turn"]').click();
    expect(sheets.root.querySelector('[aria-label="Attacks remaining"]').textContent).toBe(
      String(attacks)
    );
    expect(sheets.root.querySelector('[aria-label="Actions remaining"]').textContent).toBe('1');
    expect(sheets.root.querySelector('[data-action-id="dash"]')).not.toBeNull();
    expect(sheets.root.querySelector('[data-sheet-action="attack-finish"]')).toBeNull();
  }
);

test('Combat movement bar follows the shared allowance, Dash and DM corrections without changing base speed', async () => {
  await sheets.open(token);
  const speed = sheets.root.querySelector('[data-character-field="speed"]');
  speed.value = '40';
  speed.dispatchEvent(new Event('change', { bubbles: true }));
  sheets.root.querySelector('[data-sheet-section="combat"]').click();
  const meter = () =>
    sheets.root.querySelector('[role="progressbar"][aria-label="Remaining movement"]');
  const width = () => meter().firstElementChild.style.width;
  expect(meter()).not.toBeNull();
  expect(meter().getAttribute('aria-valuenow')).toBe('40');
  expect(width()).toBe('100%');
  sheets.root.querySelector('[aria-label="Start turn"]').click();
  const session = sheets.gameManager.characterServices.combat;
  const move = session.beginMovement(token, 10);
  session.finishMovement(move, 10);
  expect(meter().getAttribute('aria-valuenow')).toBe('30');
  expect(meter().getAttribute('aria-valuemax')).toBe('40');
  expect(width()).toBe('75%');
  sheets.root.querySelector('[data-action-id="dash"]').click();
  expect(meter().getAttribute('aria-valuenow')).toBe('70');
  expect(meter().getAttribute('aria-valuemax')).toBe('80');
  expect(width()).toBe('87.5%');
  sheets.root.querySelector('[aria-label="Run movement"]').click();
  expect(meter().getAttribute('aria-valuenow')).toBe('70');
  session.adjustMovement(token, 5);
  expect(meter().getAttribute('aria-valuenow')).toBe('5');
  expect(meter().getAttribute('aria-valuemax')).toBe('15');
  expect(parseFloat(width())).toBeCloseTo(100 / 3, 4);
  session.adjustMovement(token, 0);
  expect(width()).toBe('0%');
  sheets.root.querySelector('[data-sheet-section="core"]').click();
  expect(sheets.root.querySelector('[data-character-field="speed"]').value).toBe('40');
  expect(
    new CharacterLibrary({
      ruleset: '2014',
      storage: globalThis.localStorage,
      catalog: snapshot.entries,
      classes: snapshot.classes,
    }).get(token.characterSheetId).speed
  ).toBe(40);
});

test('movement pace and style explicitly dirty the board only when their saved values change', async () => {
  const changed = jest.fn();
  sheets.gameManager.sceneAutosave = { changed };
  await sheets.open(token);
  sheets.root.querySelector('[data-sheet-section="combat"]').click();
  changed.mockClear();
  const click = (action, attribute, value) =>
    sheets.root
      .querySelector(`[data-sheet-action="${action}"][data-${attribute}="${value}"]`)
      .click();
  click('movement-mode', 'mode', 'run');
  expect(changed).toHaveBeenCalledTimes(1);
  expect(changed).toHaveBeenLastCalledWith('movement pace');
  click('movement-mode', 'mode', 'run');
  expect(changed).toHaveBeenCalledTimes(1);
  const style = () => sheets.root.querySelector('select[aria-label="Movement style"]');
  expect(style()).not.toBeNull();
  style().value = 'drunk';
  style().dispatchEvent(new Event('change', { bubbles: true }));
  expect(changed).toHaveBeenCalledTimes(2);
  expect(changed).toHaveBeenLastCalledWith('movement style');
  style().value = 'drunk';
  style().dispatchEvent(new Event('change', { bubbles: true }));
  expect(changed).toHaveBeenCalledTimes(2);
});

test('the movement bar distinguishes waiting for a turn, zero speed and a downed character', async () => {
  await sheets.open(token);
  sheets.root.querySelector('[data-sheet-section="combat"]').click();
  sheets.root.querySelector('[aria-label="Start turn"]').click();
  const session = sheets.gameManager.characterServices.combat;
  const meter = () =>
    sheets.root.querySelector('[role="progressbar"][aria-label="Remaining movement"]');
  session.endTurn();
  expect(meter().getAttribute('aria-valuenow')).toBe('0');
  expect(meter().getAttribute('aria-valuetext')).toContain('Waiting for your turn');
  sheets.root.querySelector('[data-sheet-section="core"]').click();
  const speed = sheets.root.querySelector('[data-character-field="speed"]');
  speed.value = '0';
  speed.dispatchEvent(new Event('change', { bubbles: true }));
  sheets.root.querySelector('[data-sheet-section="combat"]').click();
  sheets.root.querySelector('[aria-label="Start turn"]').click();
  expect(meter().getAttribute('aria-valuenow')).toBe('0');
  expect(meter().getAttribute('aria-valuemax')).toBe('1');
  expect(meter().firstElementChild.style.width).toBe('0%');
  expect(meter().getAttribute('aria-valuetext')).toContain('0 of 0 feet');
  services.library.edit(token.characterSheetId, { speed: 30, hp: { current: 0 } });
  await sheets.open(token);
  expect(meter().getAttribute('aria-valuenow')).toBe('0');
  expect(meter().getAttribute('aria-valuemax')).toBe('30');
  expect(meter().firstElementChild.style.width).toBe('0%');
  expect(meter().getAttribute('aria-valuetext')).toContain('0 HP');
});

test('Combat hides spent action choices, retains the second attack and keeps damage rolls accessible across views', async () => {
  await sheets.open(token);
  const id = token.characterSheetId;
  services.library.edit(id, { classId: 'barbarian', level: 5 });
  const sword = services.library.add(id, 'item:longsword');
  services.library.equip(id, sword, true);
  await sheets.open(token);
  const combatTab = sheets.root.querySelector('[data-sheet-section="combat"]');
  expect(combatTab).not.toBeNull();
  combatTab.click();
  sheets.root.querySelector('[aria-label="Start turn"]').click();
  sheets.root.querySelector('[aria-label="Advantage rolls"]').click();
  jest.spyOn(Math, 'random').mockReturnValue(0.5);
  const selector = `[data-sheet-action="use-action"][data-action-id="attack:${sword}"]`;
  sheets.root.querySelector(selector).click();
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(sheets.root.querySelector('[aria-label="Actions remaining"]').textContent).toBe('0');
  expect(sheets.root.querySelector('[aria-label="Attacks remaining"]').textContent).toBe('1');
  expect(
    sheets.root.querySelector('[data-sheet-action="use-action"][data-action-id="dash"]')
  ).toBeNull();
  expect(sheets.root.querySelector(selector)).not.toBeNull();
  sheets.root.querySelector('[data-sheet-section="noncombat"]').click();
  expect(
    sheets.root.querySelector('[aria-label="Non-combat play"] [aria-label="Roll Stealth"]')
  ).not.toBeNull();
  sheets.root.querySelector('[data-sheet-section="combat"]').click();
  expect(sheets.root.querySelector('[aria-label="Attacks remaining"]').textContent).toBe('1');
  sheets.root.querySelector(selector).click();
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(sheets.root.querySelector(selector)).toBeNull();
  expect(sheets.root.querySelector('[data-sheet-action="recent-roll"]')).not.toBeNull();
  expect(sheets.gameManager.characterServices.combat.status(token).actions).toBe(0);
});

test('an airborne spell keeps flight and reports an unavailable grounded animation without playing it', async () => {
  const error = jest.spyOn(ErrorHandler.prototype, 'handle').mockImplementation(() => {});
  await sheets.open(token);
  const id = token.characterSheetId;
  services.library.edit(id, {
    classId: 'wizard',
    level: 7,
    abilities: { intelligence: 16 },
    fallTraits: { flySpeed: 40 },
  });
  const darkness = services.library.add(id, 'spell:darkness');
  services.library.prepare(id, darkness, true);
  token.flightActive = true;
  token.world = { x: 1.5, y: 3, z: 1.5 };
  const adapter = sheets.gameManager.token3DAdapter;
  adapter.getManualActionAvailability = jest.fn(() => ({
    allowed: false,
    reason: 'Reach the ground before playing a grounded visual action.',
  }));
  adapter.playTokenAction = jest
    .fn()
    .mockRejectedValue(new Error('Reach the ground before playing a grounded visual action.'));
  await sheets.open(token);
  sheets.root.querySelector('[data-sheet-section="spells"]').click();
  sheets.root.querySelector(`[data-sheet-action="cast"][data-instance-id="${darkness}"]`).click();
  await new Promise((resolve) => setTimeout(resolve, 0));

  expect(services.library.get(id).slotsUsed[1]).toBe(1);
  expect(services.library.get(id).concentration).toBe(darkness);
  expect(token.flightActive).toBe(true);
  expect(token.world.y).toBe(3);
  expect(adapter.playTokenAction).not.toHaveBeenCalled();
  expect(error).not.toHaveBeenCalled();
  expect(sheets.root.textContent).toContain('Animation unavailable');
});

test('Spells, Equipment and Non-combat cannot bypass the active turn or restore resources by resting', async () => {
  const error = jest.spyOn(ErrorHandler.prototype, 'handle').mockImplementation(() => {});
  await sheets.open(token);
  const id = token.characterSheetId;
  services.library.edit(id, { classId: 'wizard', level: 7, abilities: { intelligence: 16 } });
  const fireball = services.library.add(id, 'spell:fireball');
  services.library.prepare(id, fireball, true);
  const sword = services.library.add(id, 'item:longsword');
  services.library.equip(id, sword, true);
  await sheets.open(token);
  sheets.root.querySelector('[data-sheet-section="combat"]').click();
  sheets.root.querySelector('[aria-label="Start turn"]').click();
  expect(sheets.root.querySelector('[aria-label="Short rest"]').disabled).toBe(true);
  sheets.root.querySelector('[data-sheet-section="spells"]').click();
  sheets.root.querySelector(`[data-sheet-action="cast"][data-instance-id="${fireball}"]`).click();
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(sheets.gameManager.characterServices.combat.status(token).actions).toBe(0);
  expect(services.library.get(id).slotsUsed[2]).toBe(1);
  sheets.root.querySelector('[data-sheet-section="equipment"]').click();
  sheets.root.querySelector(`[data-roll-kind="attack"][data-key="${sword}"]`).click();
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(error).toHaveBeenCalled();
  expect(sheets.gameManager.characterServices.combat.status(token).actions).toBe(0);
  sheets.root.querySelector('[data-sheet-section="noncombat"]').click();
  expect(
    sheets.root.querySelector(
      `[data-sheet-action="use-action"][data-action-id="spell:${fireball}"]`
    )
  ).toBeNull();
});

test('Core can configure a limited bonus ability that the play view spends and short rest restores', async () => {
  await sheets.open(token);
  const editor = sheets.root.querySelector('[aria-label="Custom ability editor"]');
  expect(editor).not.toBeNull();
  editor.querySelector('[data-custom-action="new"]').click();
  editor.querySelector('[aria-label="Custom ability name"]').value = 'Shadow <step>';
  editor.querySelector('[aria-label="Custom ability activation"]').value = 'bonus';
  editor.querySelector('[aria-label="Limit custom ability uses"]').click();
  editor.querySelector('[aria-label="Custom ability maximum uses"]').value = '2';
  editor.querySelector('[aria-label="Custom ability reset"]').value = 'short';
  editor.querySelector('[data-custom-action="save"]').click();
  const saved = services.library.actions.list(token.characterSheetId)[0];
  expect(saved).toMatchObject({ name: 'Shadow <step>', remaining: 2, cost: 'bonus' });
  sheets.root.querySelector('[data-sheet-section="combat"]').click();
  sheets.root.querySelector('[aria-label="Start turn"]').click();
  expect(sheets.root.querySelector(`[data-action-id="custom:${saved.id}"]`).textContent).toContain(
    '2/2 uses'
  );
  sheets.root.querySelector(`[data-action-id="custom:${saved.id}"]`).click();
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(services.library.actions.list(token.characterSheetId)[0].remaining).toBe(1);
  expect(sheets.root.querySelector('[aria-label="Bonus actions remaining"]').textContent).toBe('0');
  expect(sheets.root.querySelector('step')).toBeNull();
  sheets.root.querySelector('[data-sheet-action="combat-end"]').click();
  sheets.root.querySelector('[aria-label="Short rest"]').click();
  sheets.root.querySelector('[data-rest-action="complete-short"]').click();
  expect(services.library.actions.list(token.characterSheetId)[0].remaining).toBe(2);
});

test('explicit DM corrections restore a turn choice without changing the saved character', async () => {
  await sheets.open(token);
  sheets.root.querySelector('[data-sheet-section="combat"]').click();
  sheets.root.querySelector('[aria-label="Start turn"]').click();
  sheets.root.querySelector('[data-action-id="attack:unarmed"]').click();
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(sheets.root.querySelector('[aria-label="Actions remaining"]').textContent).toBe('0');
  const input = sheets.root.querySelector('[aria-label="DM actions remaining"]');
  expect(input).not.toBeNull();
  input.value = '1';
  input.dispatchEvent(new Event('input', { bubbles: true }));
  sheets.root.querySelector('[data-sheet-action="economy-adjust"]').click();
  expect(sheets.root.querySelector('[aria-label="Actions remaining"]').textContent).toBe('1');
  expect(sheets.root.querySelector('[data-action-id="attack:unarmed"]')).not.toBeNull();
  expect(services.library.get(token.characterSheetId).speed).toBe(30);
});

test('cancelled and failed dice requests release reservations without spending the bonus action or Second Wind', async () => {
  jest.spyOn(ErrorHandler.prototype, 'handle').mockImplementation(() => {});
  const dice = await import('../../../src/systems/dice/dice.js');
  const roll = jest
    .spyOn(dice, 'rollDiceExpression')
    .mockResolvedValueOnce({ cancelled: true, text: 'Cancelled' })
    .mockRejectedValueOnce(new Error('Dice unavailable'))
    .mockResolvedValueOnce({ cancelled: false, text: 'Second Wind: 8', total: 8 });
  await sheets.open(token);
  const id = token.characterSheetId;
  services.library.edit(id, { classId: 'fighter', level: 5 });
  await sheets.open(token);
  sheets.root.querySelector('[data-sheet-section="combat"]').click();
  sheets.root.querySelector('[aria-label="Start turn"]').click();
  const session = sheets.gameManager.characterServices.combat;
  const use = async () => {
    sheets.root.querySelector('[data-action-id="ability:second-wind"]').click();
    await new Promise((resolve) => setTimeout(resolve, 0));
  };
  await use();
  expect(session.pending).toBeNull();
  expect(session.status(token).bonusActions).toBe(1);
  await use();
  expect(session.pending).toBeNull();
  expect(session.status(token).bonusActions).toBe(1);
  expect(
    services.library.rest.status(id).resources.find((resource) => resource.id === 'second-wind')
      .remaining
  ).toBe(1);
  await use();
  expect(session.status(token).bonusActions).toBe(0);
  expect(
    services.library.rest.status(id).resources.find((resource) => resource.id === 'second-wind')
      .remaining
  ).toBe(0);
  expect(roll).toHaveBeenCalledTimes(3);
});

test('starting combat while a rest Hit Die is rolling cannot grant healing or spend a die', async () => {
  const dice = await import('../../../src/systems/dice/dice.js');
  let finishRoll;
  jest.spyOn(dice, 'rollDiceExpression').mockImplementation(
    () =>
      new Promise((resolve) => {
        finishRoll = resolve;
      })
  );
  await sheets.open(token);
  const id = token.characterSheetId;
  services.library.edit(id, { classId: 'fighter', level: 5, hp: { max: 30, current: 2 } });
  await sheets.open(token);
  sheets.root.querySelector('[aria-label="Short rest"]').click();
  sheets.root.querySelector('[data-rest-action="complete-short"]').click();
  sheets.root.querySelector('[data-rest-action="hit-die"]').click();
  await new Promise((resolve) => setTimeout(resolve, 0));
  sheets.root.querySelector('[data-sheet-section="combat"]').click();
  sheets.root.querySelector('[aria-label="Start turn"]').click();
  finishRoll({ cancelled: false, text: 'Hit Die: 8', total: 8 });
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(services.library.get(id).hp.current).toBe(2);
  expect(services.library.rest.status(id).hitDice.spent).toBe(0);
  expect(sheets.root.querySelector('[aria-label="Short rest"]').disabled).toBe(true);
});

test('rolling initiative from the DM Combat tab fills the awaiting turn-order slot', async () => {
  const dice = await import('../../../src/systems/dice/dice.js');
  jest.spyOn(dice, 'rollDiceExpression').mockImplementation(async ({ expression, label }) => ({
    text: `${label}: ${expression} [13] = 13`,
    total: 13,
    summary: { label, total: 13, naturalD20: 13, breakdown: `${expression} = 13` },
  }));
  await sheets.open(token);
  const combat = sheets.gameManager.characterServices.combat;
  combat.startCombat([token]);
  sheets.root.querySelector('[data-sheet-section="combat"]').click();
  const prompt = () => sheets.root.querySelector('[data-sheet-key="play-initiative-roll"]');
  expect(sheets.root.querySelector('[data-sheet-action="turn-start"]')).toBeNull();
  prompt().click();
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(combat.turnOrderStatus().entries).toMatchObject([{ token, initiative: 13 }]);
  expect(combat.history(token)[0].rollText).toBe('Nora: Initiative: 1d20+0 [13] = 13');
  expect(prompt()).toBeNull();
});
