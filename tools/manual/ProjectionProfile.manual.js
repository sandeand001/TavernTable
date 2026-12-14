const { test } = require('node:test');

const assert = require('node:assert/strict');

const { TerrainEngine } = require('../../src/terrain/TerrainEngine.js');

const { reconcileBuildingScene } = require('../../src/campaigns/BuildingAssembly.js');

const { encodeScene } = require('../../src/campaigns/CampaignScene.js');

const { participantState } = require('../cloud/participant-state.js');

const { sceneState } = require('../../tests/helpers/sceneState.js');

const { fixture } = require('../../tests/helpers/participantProjectionFixtures.js');

test('a generated multi-floor castle with eight actors stays within the native projection CPU gate', async (t) => {
  const f = await fixture(t);
  const characterIds = [f.first, f.second];
  while (characterIds.length < 8)
    characterIds.push(await f.library.create(`Castle actor ${characterIds.length + 1}`));
  for (const id of characterIds.slice(0, 4)) {
    await f.library.edit(id, { classId: 'wizard', level: 5 });
    for (const entry of ['spell:fly', 'spell:scorching-ray', 'spell:magic-missile']) {
      const spellId = await f.library.add(id, entry);
      await f.library.prepare(id, spellId, true);
    }
  }
  const engine = new TerrainEngine(60, 60);
  engine.generateBiomeElevation('cliffsideCastle', { seed: 42 });
  const raw = sceneState();
  raw.version = 2;
  raw.grid = { cols: 60, rows: 60, tileWorldSize: 1 };
  raw.terrain.heights = engine.save().heights;
  raw.terrain.geometry = engine.geometry.save();
  raw.terrain.biome = engine.biomeKey;
  raw.terrain.worldElevationUnit = 0.5;
  const template = raw.creatures[0];
  raw.creatures = characterIds.map((id, index) => {
    const gridX = index + 1;
    const gridY = 55;
    const support = engine.geometry.findSupport((gridX + 0.5) * 5, (gridY + 0.5) * 5, {
      belowFeet: 1000,
      clearanceFeet: 5,
    });
    assert.ok(support, 'Each generated actor needs actual supported terrain');
    return {
      ...structuredClone(template),
      id: `token-${index + 1}`,
      instanceNumber: index + 1,
      name: f.library.get(id).name,
      nameMode: 'character',
      characterId: id,
      gridX,
      gridY,
      movement: { mode: 'walk', type: 'default' },
      pose: {
        kind: 'ground',
        world: { x: gridX + 0.5, y: support.heightFeet / 5, z: gridY + 0.5 },
      },
    };
  });
  raw.tokenCounters = { nextId: 8, types: [[template.type, 8]] };
  const validation = { ruleset: '2014', library: f.library };
  const scene = reconcileBuildingScene(raw, validation);
  assert.ok(scene.maps.length >= 20, 'Exercise real multi-floor maps, not a single small board');
  assert.ok(scene.connections.length >= 40, 'Exercise real doors, windows and stairs');
  await f.store.commitScene(f.campaign.id, {
    ruleset: '2014',
    revision: f.state.sceneRevision,
    charactersRevision: f.library.revision,
    scene: encodeScene(scene, validation),
  });
  Object.assign(f.state, await f.store.readCharacters(f.campaign.id));
  const before = structuredClone(f.state);
  const times = [];
  let latest;
  for (let index = 0; index < 3; index++) {
    const started = performance.now();
    latest = await participantState({
      state: f.state,
      catalog: f.catalog,
      campaign: f.state.campaign,
      characterIds: characterIds.slice(0, 4),
      options: {
        observerTokenId: 'token-1',
        mapId: 'map-main',
        assetKey: latest?.state.publicScene.assetKey ?? null,
      },
      images: [],
    });
    times.push(performance.now() - started);
  }
  assert.ok(Math.max(...times) < 2000, `Full-world projection exceeded 2 seconds: ${times}`);
  t.diagnostic(
    JSON.stringify({
      maps: scene.maps.length,
      connections: scene.connections.length,
      actors: scene.creatures.length,
      projectionMs: times,
    })
  );
  assert.equal(latest.state.records.length, 4);
  assert.equal(latest.state.publicScene.assets, null);
  assert.ok(latest.state.gameplay.ownedTokens[0].availableActions.length > 3);
  assert.deepEqual(f.state, before);
});
