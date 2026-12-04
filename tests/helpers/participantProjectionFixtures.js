const fs = require('node:fs/promises');

const path = require('node:path');

const { IDBFactory } = require('fake-indexeddb');

const { default: CampaignStore } = require('../../src/campaigns/CampaignStore.js');

const { default: CampaignCharacters } = require('../../src/campaigns/CampaignCharacters.js');

const { default: CampaignWorld } = require('../../src/campaigns/CampaignWorld.js');

const { TerrainGeometry } = require('../../src/terrain/TerrainGeometry.js');

const { encodeScene } = require('../../src/campaigns/CampaignScene.js');

const { HostResources } = require('../../tools/host-resources.js');

const { participantState } = require('../../tools/cloud/participant-state.js');

const { sceneState } = require('./sceneState.js');

const fixtureSourceDirectory = require('node:path').resolve(__dirname, '../node');

async function fixture(t) {
  const root = path.resolve(fixtureSourceDirectory, '..', '..');
  const manifest = JSON.parse(
    await fs.readFile(path.join(root, 'assets', 'data', 'resources', 'manifest.json'), 'utf8')
  );
  const store = new CampaignStore({ indexedDB: new IDBFactory(), packs: manifest.packs });
  t.after(() => store.close());
  const campaign = await store.create({ name: 'Scoped projection fixture', ruleset: '2014' });
  const catalog = await new HostResources({ root, manifest }).catalog(campaign);
  let library = await CampaignCharacters.open({ store, campaignId: campaign.id, catalog });
  const first = await library.create('First observer');
  const second = await library.create('Second observer');
  await library.edit(first, { notes: 'FIRST PRIVATE SHEET' });
  await library.edit(second, { notes: 'SECOND PRIVATE SHEET' });
  const raw = sceneState({ characterId: first, name: 'First observer' });
  raw.version = 2;
  raw.terrain.heights = raw.terrain.heights.map((row) => row.map(() => 0));
  const geometry = new TerrainGeometry({
    widthFeet: 25,
    depthFeet: 25,
    getTerrainHeightFeet: () => 0,
  });
  geometry.addSolid({
    id: 'opaque-wall',
    bounds: { min: { x: 12, y: 0, z: 0 }, max: { x: 13, y: 15, z: 25 } },
  });
  raw.terrain.geometry = geometry.save();
  raw.creatures.push({
    ...structuredClone(raw.creatures[0]),
    id: 'token-2',
    instanceNumber: 2,
    name: 'Second observer',
    characterId: second,
    gridX: 3,
    pose: { kind: 'ground', world: { x: 3.5, y: 0, z: 1.5 } },
  });
  raw.tokenCounters = { nextId: 2, types: [[raw.creatures[0].type, 2]] };
  const validation = { ruleset: '2014', library };
  await store.commitScene(campaign.id, {
    ruleset: '2014',
    revision: 0,
    charactersRevision: library.revision,
    scene: encodeScene(CampaignWorld.fromScene(raw, validation).save(), validation),
  });
  library = await CampaignCharacters.open({ store, campaignId: campaign.id, catalog });
  const state = await store.readCharacters(campaign.id);
  const project = (characterIds, observerTokenId, assetKey = null) =>
    participantState({
      state,
      catalog,
      campaign: state.campaign,
      characterIds,
      options: { observerTokenId, mapId: 'map-main', assetKey },
      images: [first, second].map((characterId, index) => ({
        characterId,
        field: 'portraitImage',
        sha256: String(index + 1).repeat(64),
        mimeType: 'image/png',
      })),
    });
  return { store, campaign, catalog, library, state, first, second, project };
}

module.exports = { fixture };
