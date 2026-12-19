import CampaignStore from '../../../src/campaigns/CampaignStore.js';
import CampaignCharacters from '../../../src/campaigns/CampaignCharacters.js';
import { setCharacterCondition } from '../../../src/entities/characters/CharacterConditions.js';
import { testIndexedDB } from '../../helpers/indexedDB.js';
import CombatSession from '../../../src/entities/characters/CombatSession.js';
import snapshot from '../../../assets/data/srd2014.json';
import npcPack from '../../../assets/data/resources/srd-2014-5.1-seed.2.json';

const packs = [
  { id: 'srd-2014', ruleset: '2014', version: '5.1', core: true },
  { id: 'srd-2024', ruleset: '2024', version: '5.2.1', core: true },
];
const catalog = {
  version: 1,
  ruleset: '2014',
  entries: [],
  classes: [],
  enabledEntryIds: [],
};

test('one condition edit preserves the rest, waits for its save and cannot silently clear Prone', async () => {
  const store = new CampaignStore({ indexedDB: testIndexedDB(), packs });
  try {
    const campaign = await store.create({ name: 'Condition bookkeeping', ruleset: '2014' });
    const library = await CampaignCharacters.open({ store, campaignId: campaign.id, catalog });
    const id = await library.create('Hero', { conditions: ['prone', 'blinded'] });
    const saving = setCharacterCondition(library, id, 'grappled', true);
    expect(library.get(id).conditions).toEqual(['prone', 'blinded']);
    expect(() => setCharacterCondition(library, id, 'stunned', true)).toThrow(/save/i);
    await saving;
    await setCharacterCondition(library, id, 'blinded', false);
    const revision = library.revision;
    expect(setCharacterCondition(library, id, 'grappled', true)).toBeUndefined();
    expect(setCharacterCondition(library, id, 'blinded', false)).toBeUndefined();
    expect(() => setCharacterCondition(library, id, 'prone', false)).toThrow(/stand/i);
    expect(() => setCharacterCondition(library, id, 'exhausted', true)).toThrow(/condition/i);
    expect(() => setCharacterCondition(library, id, 'prone', 'false')).toThrow(/condition/i);
    expect(library.revision).toBe(revision);
    const reopened = await CampaignCharacters.open({ store, campaignId: campaign.id, catalog });
    expect(reopened.get(id).conditions).toEqual(['prone', 'grappled']);
    store.close();
    await expect(setCharacterCondition(library, id, 'petrified', true)).rejects.toThrow('closed');
    expect(library.get(id).conditions).toEqual(['prone', 'grappled']);
  } finally {
    store.close();
  }
});

test('NPC statblock imports and spent resource pools require acknowledged writes and survive reopening', async () => {
  const store = new CampaignStore({ indexedDB: testIndexedDB(), packs });
  const source = npcPack.entries.find(
    (entry) => entry.kind === 'monster' && entry.name === 'Adult Red Dragon'
  );
  const npcCatalog = { ...catalog, entries: [source], enabledEntryIds: [source.id] };
  try {
    const campaign = await store.create({ name: 'NPC import durability', ruleset: '2014' });
    const library = await CampaignCharacters.open({
      store,
      campaignId: campaign.id,
      catalog: npcCatalog,
    });
    const id = await library.create('Saved dragon', { characterKind: 'npc' });
    const before = library.get(id);
    const failing = jest
      .spyOn(store, 'commitCharacters')
      .mockRejectedValueOnce(new Error('NPC save unavailable'));
    try {
      await expect(library.add(id, source.id, { replaceNpc: true })).rejects.toThrow(
        'NPC save unavailable'
      );
      expect(library.get(id)).toEqual(before);
      expect(library.rest.status(id).resources).toEqual([]);
    } finally {
      failing.mockRestore();
    }
    const saving = library.add(id, source.id, { replaceNpc: true });
    expect(library.get(id).npcStatBlock).toBeUndefined();
    await saving;
    const token = { id: 'durable-npc', characterSheetId: id };
    const combat = new CombatSession({ library });
    const breath = combat.availableActions(token).find((entry) => entry.label === 'Fire Breath');
    await combat.useAction(token, breath.id);
    const reopened = await CampaignCharacters.open({
      store,
      campaignId: campaign.id,
      catalog: npcCatalog,
    });
    expect(reopened.stats(id).attacks.some((entry) => entry.name === 'Bite')).toBe(true);
    expect(
      reopened.rest.status(id).resources.find((entry) => entry.id === breath.resourceId).remaining
    ).toBe(0);
    const imported = await reopened.import(reopened.export(id));
    expect(
      reopened.rest.status(imported).resources.find((entry) => entry.id === breath.resourceId)
        .remaining
    ).toBe(0);
  } finally {
    store.close();
  }
});

test('authorized display images update sheets without entering canonical edits or portable backups', async () => {
  const store = new CampaignStore({ indexedDB: testIndexedDB(), packs });
  try {
    const campaign = await store.create({ name: 'Referenced portraits', ruleset: '2014' });
    let images = { portraitImage: 'data:image/png;base64,cG9ydHJhaXQ=' };
    const library = new CampaignCharacters({
      store,
      catalog,
      ...(await store.readCharacters(campaign.id)),
      displayImages: () => images,
    });
    const id = await library.create('Assigned character');
    expect(library.get(id).portraitImage).toBe(images.portraitImage);
    await library.edit(id, { name: 'Acknowledged edit' });
    const reopened = await CampaignCharacters.open({ store, campaignId: campaign.id, catalog });
    expect(reopened.get(id).portraitImage).toBeUndefined();
    expect(JSON.parse(library.export(id)).character.portraitImage).toBeUndefined();
    images = null;
    expect(library.get(id).portraitImage).toBeUndefined();
  } finally {
    store.close();
  }
});

test('scene presentations are sent only while the store has live native-motion capability', async () => {
  const store = new CampaignStore({ indexedDB: testIndexedDB(), packs });
  try {
    const campaign = await store.create({ name: 'Native motion readiness', ruleset: '2014' });
    const state = await store.readCharacters(campaign.id);
    const changes = [];
    let nativeMotion = false;
    const cloud = {
      capabilities: { roomVisits: true, nativeMotion: true },
      wantsSharedPresentations: (id) => id === campaign.id && nativeMotion,
      readScene: (id) => store.readScene(id),
      commitScene: async (_id, change) => {
        changes.push(change);
        return {
          revision: change.revision + 1,
          savedAt: new Date().toISOString(),
        };
      },
    };
    const library = new CampaignCharacters({ ...state, store: cloud, catalog });

    await library.saveScene(() => ({
      scene: { version: 3 },
      value: '{"version":3,"frame":"unbound"}',
      presentations: [{ fixture: 'not live' }],
    }));
    expect(changes[0]).not.toHaveProperty('presentations');

    nativeMotion = true;
    await library.saveScene(() => ({
      scene: { version: 3 },
      value: '{"version":3,"frame":"live"}',
      presentations: [{ fixture: 'live' }],
    }));
    expect(changes[1].presentations).toEqual([{ fixture: 'live' }]);
  } finally {
    store.close();
  }
});

test('large portrait and artwork data commit atomically and survive character and campaign backups', async () => {
  const store = new CampaignStore({ indexedDB: testIndexedDB(), packs });
  try {
    const campaign = await store.create({ name: 'Image backups', ruleset: '2014' });
    const library = await CampaignCharacters.open({ store, campaignId: campaign.id, catalog });
    const id = await library.create('Portable portrait');
    const portraitImage = `data:image/jpeg;base64,/9j/${'A'.repeat(600000)}`;
    const artworkImage = `data:image/jpeg;base64,/9j/${'B'.repeat(600000)}`;
    const saving = library.edit(id, { portraitImage, artworkImage });
    expect(library.get(id).portraitImage).toBeUndefined();
    await saving;
    const reopened = await CampaignCharacters.open({ store, campaignId: campaign.id, catalog });
    expect(reopened.get(id)).toMatchObject({ portraitImage, artworkImage });
    const characterBackup = library.export(id);
    expect(characterBackup.length).toBeGreaterThan(1000000);
    const copyId = await library.import(characterBackup);
    expect(library.get(copyId)).toMatchObject({ portraitImage, artworkImage });
    const campaignBackup = await store.exportBackup(campaign.id);
    const importedCampaign = await store.importBackup(campaignBackup);
    const imported = await CampaignCharacters.open({
      store,
      campaignId: importedCampaign.id,
      catalog,
    });
    expect(imported.get(id)).toMatchObject({ portraitImage, artworkImage });
    store.close();
    await expect(library.edit(id, { portraitImage: null })).rejects.toThrow('closed');
    expect(library.get(id).portraitImage).toBe(portraitImage);
  } finally {
    store.close();
  }
});

test('campaign characters expose only acknowledged writes, queue changes, and survive reopening', async () => {
  const store = new CampaignStore({ indexedDB: testIndexedDB(), packs });
  const campaign = await store.create({ name: 'Characters', ruleset: '2014' });
  const library = await CampaignCharacters.open({ store, campaignId: campaign.id, catalog });
  const creating = library.create('First');
  expect(library.list()).toEqual([]);
  const id = await creating;
  await Promise.all([library.edit(id, { name: 'Saved' }), library.edit(id, { speed: 40 })]);
  const reopened = await CampaignCharacters.open({ store, campaignId: campaign.id, catalog });
  expect(reopened.get(id)).toMatchObject({ name: 'Saved', speed: 40 });
  const other = await store.create({ name: 'Other campaign', ruleset: '2014' });
  const separate = await CampaignCharacters.open({ store, campaignId: other.id, catalog });
  expect(() => separate.get(id)).toThrow('not found');
  store.close();
  await expect(library.edit(id, { speed: 50 })).rejects.toThrow('closed');
  expect(library.get(id).speed).toBe(40);
});

test('character copies carry their edition and reject imports into another ruleset', async () => {
  const store = new CampaignStore({ indexedDB: testIndexedDB(), packs });
  const classic = await store.create({ name: 'Classic', ruleset: '2014' });
  const revised = await store.create({ name: 'Revised', ruleset: '2024' });
  const library = await CampaignCharacters.open({ store, campaignId: classic.id, catalog });
  const modern = await CampaignCharacters.open({
    store,
    campaignId: revised.id,
    catalog: { ...catalog, ruleset: '2024' },
  });
  const id = await library.create('Portable');
  await library.layouts.savePage(id, 'combat', {
    sectionOrder: ['favorites'],
    cardOrder: {},
    favorites: ['attack:unarmed'],
  });
  const backup = library.export(id);
  expect(JSON.parse(backup)).toMatchObject({
    version: 5,
    ruleset: '2014',
    sourcePacks: [{ id: 'srd-2014', ruleset: '2014', version: '5.1' }],
  });
  await expect(modern.import(backup)).rejects.toThrow('ruleset');
  expect(modern.list()).toEqual([]);
  const copy = await library.import(backup);
  expect(copy).not.toBe(id);
  expect(library.layouts.page(copy, 'combat')).toEqual(library.layouts.page(id, 'combat'));
  store.close();
});

test('combat economy changes only after persistent resource costs commit and failures spend nothing', async () => {
  const store = new CampaignStore({ indexedDB: testIndexedDB(), packs });
  const campaign = await store.create({ name: 'Combat', ruleset: '2014' });
  const library = await CampaignCharacters.open({
    store,
    campaignId: campaign.id,
    catalog: { ...catalog, classes: snapshot.classes },
  });
  const token = { id: 'hero', characterSheetId: await library.create('Fighter') };
  const combat = new CombatSession({ library });
  combat.startTurn(token);
  const saving = combat.useAction(token, 'ability:second-wind');
  expect(combat.status(token).bonusActions).toBe(1);
  expect(() => combat.endTurn()).toThrow('Finish');
  await saving;
  expect(combat.status(token).bonusActions).toBe(0);
  expect(
    library.rest
      .status(token.characterSheetId)
      .resources.find((resource) => resource.id === 'second-wind').remaining
  ).toBe(0);
  const editing = library.edit(token.characterSheetId, { abilities: { strength: 16 } });
  expect(() => combat.captureRoll(token)).toThrow('Finish saving');
  expect(() => combat.beginMovement(token, 5)).toThrow('Finish');
  expect(combat.status(token).canUndo).toBe(false);
  await editing;
  store.close();
  const failed = combat.useAction(token, 'dash');
  expect(combat.status(token).actions).toBe(1);
  await expect(failed).rejects.toThrow('closed');
  expect(combat.status(token).actions).toBe(1);
  expect(combat.pending).toBeNull();
});

test('resource costs, action budgets and completed history commit together, including Undo', async () => {
  const store = new CampaignStore({ indexedDB: testIndexedDB(), packs });
  const campaign = await store.create({ name: 'Atomic combat scene', ruleset: '2014' });
  const library = await CampaignCharacters.open({
    store,
    campaignId: campaign.id,
    catalog: { ...catalog, classes: snapshot.classes },
  });

  const token = { id: 'hero', characterSheetId: await library.create('Fighter') };
  const combat = new CombatSession({ library });
  library.bindScene({
    capture: (engine, context) => ({
      value: JSON.stringify({
        resource: engine.rest
          .status(token.characterSheetId)
          .resources.find((row) => row.id === 'second-wind').remaining,
        combat: (context.combat || combat).snapshot(),
      }),
    }),
  });
  combat.startTurn(token);
  await combat.useAction(token, 'ability:second-wind');
  let saved = JSON.parse((await store.readScene(campaign.id)).scene);
  expect(saved.resource).toBe(0);
  expect(saved.combat.states[0].budget.bonusActions).toBe(0);
  expect(saved.combat.histories[0].entries).toHaveLength(1);
  await combat.undoLastUse(token);
  saved = JSON.parse((await store.readScene(campaign.id)).scene);
  expect(saved.resource).toBe(1);
  expect(saved.combat.states[0].budget.bonusActions).toBe(1);
  expect(saved.combat.histories[0].entries[0].undone).toBe(true);
  store.close();
});

test('concurrent free-play uses persist both characters resources and completed histories without lost updates', async () => {
  const store = new CampaignStore({ indexedDB: testIndexedDB(), packs });
  try {
    const campaign = await store.create({ name: 'Independent free play', ruleset: '2014' });
    const library = await CampaignCharacters.open({
      store,
      campaignId: campaign.id,
      catalog: { ...catalog, classes: snapshot.classes },
    });
    const first = { id: 'first', characterSheetId: await library.create('First fighter') };
    const second = { id: 'second', characterSheetId: await library.create('Second fighter') };
    const combat = new CombatSession({ library });
    library.bindScene({
      capture: (_, context) => ({ value: JSON.stringify((context.combat || combat).snapshot()) }),
    });
    const a = combat.prepareAction(first, 'ability:second-wind');
    const b = combat.prepareAction(second, 'ability:second-wind');
    const commitA = combat.commitAction(a);
    const commitB = combat.commitAction(b);
    expect(combat.isActionPending(a)).toBe(true);
    expect(combat.isActionPending(b)).toBe(true);
    await Promise.all([commitA, commitB]);
    const reopened = await CampaignCharacters.open({
      store,
      campaignId: campaign.id,
      catalog: { ...catalog, classes: snapshot.classes },
    });
    for (const token of [first, second])
      expect(
        reopened.rest
          .status(token.characterSheetId)
          .resources.find((row) => row.id === 'second-wind').remaining
      ).toBe(0);
    const saved = JSON.parse((await store.readScene(campaign.id)).scene);
    expect(saved.histories).toHaveLength(2);
    expect(saved.histories.every((history) => history.entries.length === 1)).toBe(true);
    expect(combat.pending).toBeNull();
    combat.dispose();
  } finally {
    store.close();
  }
});

test('a prospective action save uses movement committed while awaiting scene assets', async () => {
  const store = new CampaignStore({ indexedDB: testIndexedDB(), packs });
  const campaign = await store.create({ name: 'Moving commit', ruleset: '2014' });
  const library = await CampaignCharacters.open({ store, campaignId: campaign.id, catalog });
  const token = { id: 'hero', characterSheetId: await library.create('Fighter') };
  const combat = new CombatSession({ library });
  combat.startTurn(token);
  const movement = combat.beginMovement(token, 20);
  library.bindScene({
    capture: async (engine, context) => {
      await Promise.resolve();
      combat.finishMovement(movement, 5);
      return { value: JSON.stringify(context.combat.snapshot({ movementSession: combat })) };
    },
  });
  await combat.useAction(token, 'dash');
  const saved = JSON.parse((await store.readScene(campaign.id)).scene);
  expect(saved.states[0].movementSpent).toBe(5);
  expect(saved.states[0].budget).toMatchObject({ actions: 0, movementBonus: 0, dashes: 1 });
  const reopened = new CombatSession({ library });
  reopened.restore(saved, [token]);
  expect(reopened.status(token).movement).toMatchObject({
    total: 60,
    spent: 5,
    remaining: 55,
  });
  store.close();
});

test('Add and equip and replacement characters are single acknowledged domain changes', async () => {
  const store = new CampaignStore({ indexedDB: testIndexedDB(), packs });
  const campaign = await store.create({ name: 'Atomic edits', ruleset: '2014' });
  const library = await CampaignCharacters.open({
    store,
    campaignId: campaign.id,
    catalog: {
      ...catalog,
      classes: snapshot.classes,
      entries: snapshot.entries,
      enabledEntryIds: snapshot.entries.map((entry) => entry.id),
    },
  });
  const id = await library.create('Original');
  await library.add(id, 'item:chain-mail', { equip: true });
  expect(library.stats(id).armorClass).toBe(16);
  const replacing = library.replace(id, 'Replacement');
  expect(library.get(id).name).toBe('Original');
  const replacement = await replacing;
  expect(() => library.get(id)).toThrow('not found');
  expect(library.get(replacement).name).toBe('Replacement');
  expect(library.list()).toHaveLength(1);
  store.close();
});

test('queued spell-slot adjustments read their state inside the acknowledged transaction', async () => {
  const store = new CampaignStore({ indexedDB: testIndexedDB(), packs });
  const campaign = await store.create({ name: 'Slots', ruleset: '2014' });
  const library = await CampaignCharacters.open({
    store,
    campaignId: campaign.id,
    catalog: { ...catalog, classes: snapshot.classes },
  });
  const id = await library.create('Wizard');
  await library.edit(id, { classId: 'wizard', level: 3 });
  await Promise.all([library.setSlotUsed(id, 1, 1), library.setSlotUsed(id, 2, 1)]);
  expect(library.get(id).slotsUsed.slice(0, 2)).toEqual([1, 1]);
  store.close();
});
