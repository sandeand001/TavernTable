const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const three = require('three');
const { setImmediate: yieldToIO } = require('node:timers/promises');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { IDBFactory } = require('fake-indexeddb');
const { default: CampaignStore } = require('../../src/campaigns/CampaignStore.js');
const { default: CampaignCharacters } = require('../../src/campaigns/CampaignCharacters.js');
const { default: CampaignWorld } = require('../../src/campaigns/CampaignWorld.js');
const { TerrainGeometry } = require('../../src/terrain/TerrainGeometry.js');
const { TerrainEngine } = require('../../src/terrain/TerrainEngine.js');
const { reconcileBuildingScene } = require('../../src/campaigns/BuildingAssembly.js');
const { encodeScene } = require('../../src/campaigns/CampaignScene.js');
const { decodeScene } = require('../../src/campaigns/CampaignScene.js');
const { HostResources } = require('../../tools/host-resources.js');
const {
  participantState,
  participantDelta,
  reuseParticipantGeometry,
  participantProjectionSource,
} = require('../../tools/cloud/participant-state.js');
const { applyCloudParticipantDelta } = require('../../src/campaigns/CloudParticipantProtocol.js');
const { visibleMovementPresentations } = require('../../tools/movement-presentations.js');
const { ParticipantChanges } = require('../../tools/cloud/participant-changes.js');
const { CloudError } = require('../../tools/cloud/cloud-error.js');
const { sceneActorPlacement } = require('../../src/scene/token-adapter/SavedPlacements.js');
const { sceneState } = require('../helpers/sceneState.js');
const {
  sealPlayerAssets,
  validatePlayerAssets,
} = require('../../src/campaigns/PlayerPublicProtocol.js');
const { PublishedMaps } = require('../../tools/published-maps.js');
const { prepareDungeonInteriorScene } = require('../../src/campaigns/InteriorDungeonAssembly.js');
const { playerGameplayState } = require('../../src/campaigns/ServerGameplay.js');
const { applySceneryVisibilityMask } = require('../../src/scene/terrain/SceneryVisibilityMask.js');
const { default: PublicPlayerLocation } = require('../../src/ui/sessions/PublicPlayerLocation.js');

async function fixture(t) {
  const root = path.resolve(__dirname, '..', '..');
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

test('shared snapshot geometry keeps sheets, image slots and hidden owned gameplay scoped per view', async (t) => {
  const f = await fixture(t);
  const original = structuredClone(f.state);
  const first = await f.project([f.first], 'token-1');
  const second = await f.project([f.second], 'token-2');
  const party = await f.project([f.first, f.second], 'token-1');
  await assert.rejects(
    f.project([f.first], 'token-2'),
    (error) => error.code === 'participant-view-forbidden'
  );
  const warm = await f.project([f.first], 'token-1', first.state.publicScene.assetKey);
  assert.deepEqual(
    first.state.publicScene.actors.map(({ id }) => id),
    ['token-1']
  );
  assert.deepEqual(
    second.state.publicScene.actors.map(({ id }) => id),
    ['token-2']
  );
  assert.deepEqual(
    party.state.gameplay.ownedTokens.map(({ tokenId }) => tokenId),
    ['token-1']
  );
  assert.equal(first.state.records.length, 1);
  assert.equal(second.state.records.length, 1);
  assert.equal(party.state.records.length, 2);
  assert.ok(JSON.stringify(first).includes('FIRST PRIVATE SHEET'));
  assert.ok(!JSON.stringify(first).includes('SECOND PRIVATE SHEET'));
  assert.ok(JSON.stringify(second).includes('SECOND PRIVATE SHEET'));
  assert.ok(!JSON.stringify(second).includes('FIRST PRIVATE SHEET'));
  assert.ok(first.imageSlots.every(({ id }) => id === f.first || id === 'token-1'));
  assert.ok(second.imageSlots.every(({ id }) => id === f.second || id === 'token-2'));
  assert.equal(warm.state.publicScene.assets, null);
  assert.deepEqual(warm.assets, first.assets);
  assert.deepEqual(warm.state.gameplay, first.state.gameplay);
  assert.deepEqual(f.state, original);
});

test('visible actors expose only the selected equipped weapon appearance, never private inventory', async (t) => {
  const f = await fixture(t);
  const sword = await f.library.add(f.second, 'item:longsword', { equip: true });
  const axe = await f.library.add(f.second, 'item:battleaxe', { equip: true });
  await f.library.edit(f.second, { visualWeaponId: axe });
  const scene = decodeScene(f.state.scene, { ruleset: '2014', library: f.library });
  const other = scene.creatures.find(({ id }) => id === 'token-2');
  other.gridX = 1;
  other.gridY = 2;
  other.pose.world = { x: 1.5, y: 0, z: 2.5 };
  const published = new PublishedMaps(path.resolve(__dirname, '..', '..'));
  const options = {
    scene,
    library: f.library,
    ownedIds: [f.first],
    mapId: 'map-main',
    observerTokenId: 'token-1',
    presentationVersion: 1,
  };
  const actor = (view) => view.publicScene.actors.find(({ id }) => id === 'token-2');
  const first = actor(await published.view(options));
  assert.equal(first.weaponVisual, 'axe');
  assert.equal(first.characterId, null);
  assert.ok(!JSON.stringify(first).includes(axe));
  assert.ok(!JSON.stringify(first).includes(sword));
  assert.ok(!JSON.stringify(first).includes('equipment'));
  await f.library.equip(f.second, axe, false);
  assert.equal(actor(await published.view(options)).weaponVisual, 'sword');
  await f.library.equip(f.second, sword, false);
  assert.equal(actor(await published.view(options)).weaponVisual, undefined);
});

test('host projection reuses static map assets across actor-only scene changes and invalidates map edits', async (t) => {
  const f = await fixture(t);
  const root = path.resolve(__dirname, '..', '..');
  const published = new PublishedMaps(root);
  const scene = decodeScene(f.state.scene, { ruleset: '2014', library: f.library });
  const options = {
    scene,
    library: f.library,
    ownedIds: [f.first],
    mapId: 'map-main',
    observerTokenId: 'token-1',
    presentationVersion: 1,
  };
  const first = await published.view(options);
  assert.equal(published.graphics.size, 1);
  const cached = [...published.graphics.values()][0];
  scene.creatures[0].facingAngle = Math.PI / 2;
  const actorChanged = await published.view({
    ...options,
    assetKey: first.publicScene.assetKey,
  });
  assert.equal(actorChanged.publicScene.assetKey, first.publicScene.assetKey);
  assert.equal(actorChanged.publicScene.assets, null);
  assert.equal([...published.graphics.values()][0], cached);
  scene.maps[0].terrain.biome = 'forestTemperate';
  const changed = await published.view({
    ...options,
    assetKey: actorChanged.publicScene.assetKey,
  });
  assert.notEqual(changed.publicScene.assetKey, actorChanged.publicScene.assetKey);
  assert.notEqual(changed.publicScene.assets, null);
  assert.equal(published.graphics.size, 2);
});

test('cloud portal projection keeps the destination and its occupants private', async (t) => {
  const f = await fixture(t);
  const context = { ruleset: '2014', library: f.library };
  const original = decodeScene(f.state.scene, context);
  const creatures = original.creatures;
  original.creatures = [];
  original.view.focusTokenId = null;
  original.maps[0].terrain.biome = null;
  original.maps[0].terrain.heights = Array.from({ length: 5 }, () => Array(5).fill(0));
  delete original.maps[0].terrain.geometry;
  const plan = {
    version: 1,
    floors: [{ id: 'floor', elevationFeet: 0 }],
    areas: [
      { id: 'entry', floorId: 'floor', xFeet: 0, zFeet: 0, widthFeet: 15, depthFeet: 15 },
      {
        id: 'secret',
        name: 'SECRET PORTAL VAULT',
        floorId: 'floor',
        xFeet: 30,
        zFeet: 0,
        widthFeet: 15,
        depthFeet: 15,
      },
    ],
    connections: [
      {
        id: 'portal',
        kind: 'portal',
        oneWay: false,
        ends: [
          { areaId: 'entry', xFeet: 5, zFeet: 5 },
          { areaId: 'secret', xFeet: 5, zFeet: 5 },
        ],
      },
    ],
  };
  const prepared = prepareDungeonInteriorScene(original, context, plan, {
    mapId: 'map-main',
    seed: 42,
  });
  const targetId = prepared.areas[1].mapId;
  Object.assign(creatures[0], {
    mapId: 'map-main',
    gridX: 1,
    gridY: 1,
    pose: { kind: 'ground', world: { x: 1.5, y: 0, z: 1.5 } },
  });
  Object.assign(creatures[1], {
    mapId: targetId,
    gridX: 1,
    gridY: 1,
    pose: { kind: 'ground', world: { x: 1.5, y: 0, z: 1.5 } },
  });
  prepared.scene.creatures = creatures;
  const state = { ...f.state, scene: encodeScene(prepared.scene, context) };
  const projected = await participantState({
    state,
    catalog: f.catalog,
    campaign: state.campaign,
    characterIds: [f.first],
    options: { observerTokenId: 'token-1', mapId: 'map-main' },
    images: [],
  });
  const wire = JSON.stringify(projected);
  assert.ok(!wire.includes(targetId));
  assert.ok(!wire.includes('SECRET PORTAL VAULT'));
  assert.ok(!wire.includes('Second observer'));
  assert.ok(!wire.includes('SECOND PRIVATE SHEET'));
  assert.deepEqual(projected.state.publicScene.glimpses ?? [], []);
  assert.deepEqual(projected.state.publicScene.assets.logicalPassages, [
    {
      id: `${prepared.connections[0].passageId}:portal:0`,
      mapId: 'map-main',
      kind: 'portal',
      xFeet: 5,
      zFeet: 5,
    },
  ]);
});

test('cloud shaped cavern footprints do not disclose a neighboring room', async (t) => {
  const f = await fixture(t);
  const context = { ruleset: '2014', library: f.library };
  const original = decodeScene(f.state.scene, context);
  const creatures = original.creatures;
  original.creatures = [];
  original.view.focusTokenId = null;
  original.maps[0].terrain.biome = null;
  delete original.maps[0].terrain.geometry;
  const plan = {
    version: 1,
    floors: [{ id: 'floor', elevationFeet: 0 }],
    areas: [
      {
        id: 'entry',
        floorId: 'floor',
        xFeet: 0,
        zFeet: 0,
        widthFeet: 20,
        depthFeet: 20,
        shape: {
          parts: [
            { kind: 'rectangle', xFeet: 0, zFeet: 0, widthFeet: 20, depthFeet: 10 },
            { kind: 'rectangle', xFeet: 0, zFeet: 10, widthFeet: 10, depthFeet: 10 },
          ],
        },
      },
      {
        id: 'secret-neighbor',
        name: 'SECRET CLOUD ROOM',
        floorId: 'floor',
        xFeet: 20,
        zFeet: 0,
        widthFeet: 20,
        depthFeet: 20,
      },
    ],
    connections: [
      {
        id: 'door',
        kind: 'door',
        ends: [
          { areaId: 'entry', side: 'east', offsetFeet: 5 },
          { areaId: 'secret-neighbor', side: 'west', offsetFeet: 5 },
        ],
      },
    ],
  };
  const prepared = prepareDungeonInteriorScene(original, context, plan, {
    mapId: 'map-main',
    biomeKey: 'cavern',
    seed: 42,
  });
  const targetId = prepared.areas[1].mapId;
  const heightAt = (mapId, x, z) => {
    const terrain = prepared.scene.maps.find(({ id }) => id === mapId).terrain;
    return terrain.heights[z][x] * terrain.worldElevationUnit;
  };
  Object.assign(creatures[0], {
    mapId: 'map-main',
    gridX: 2,
    gridY: 1,
    pose: { kind: 'ground', world: { x: 2.5, y: heightAt('map-main', 2, 1), z: 1.5 } },
  });
  Object.assign(creatures[1], {
    mapId: targetId,
    gridX: 1,
    gridY: 1,
    pose: { kind: 'ground', world: { x: 1.5, y: heightAt(targetId, 1, 1), z: 1.5 } },
  });
  prepared.scene.creatures = creatures;
  const state = { ...f.state, scene: encodeScene(prepared.scene, context) };
  const projected = await participantState({
    state,
    catalog: f.catalog,
    campaign: state.campaign,
    characterIds: [f.first],
    options: { observerTokenId: 'token-1', mapId: 'map-main' },
    images: [],
  });
  const wire = JSON.stringify(projected);
  assert.ok(!wire.includes(targetId));
  assert.ok(!wire.includes('secret-neighbor'));
  assert.ok(!wire.includes('SECRET CLOUD ROOM'));
  assert.ok(!wire.includes('SECOND PRIVATE SHEET'));
  const assets = projected.state.publicScene.assets;
  validatePlayerAssets(assets);
  assert.deepEqual(assets.maps[0].grid.interiorMask, [
    [true, true, true, true],
    [true, true, true, true],
    [true, true, false, false],
    [true, true, false, false],
  ]);
  assert.equal(assets.maps[0].terrain.exteriorCavern, undefined);
  const playerWorld = new PublicPlayerLocation(assets);
  assert.equal(playerWorld.getExteriorCavernWalls('map-main'), null);
});

test('cloud upper stair relief never publishes the lower map or hidden occupants', async (t) => {
  const f = await fixture(t);
  const context = { ruleset: '2014', library: f.library };
  const original = decodeScene(f.state.scene, context);
  const creatures = original.creatures;
  original.creatures = [];
  original.view.focusTokenId = null;
  original.maps[0].terrain.biome = null;
  original.maps[0].terrain.heights = Array.from({ length: 5 }, () => Array(5).fill(0));
  delete original.maps[0].terrain.geometry;
  const plan = {
    version: 1,
    floors: [
      { id: 'lower', elevationFeet: 0 },
      { id: 'upper', elevationFeet: 10 },
    ],
    areas: [
      {
        id: 'lower-room',
        name: 'SECRET LOWER STAIR ROOM',
        floorId: 'lower',
        xFeet: 0,
        zFeet: 0,
        widthFeet: 60,
        depthFeet: 60,
      },
      { id: 'upper-room', floorId: 'upper', xFeet: 0, zFeet: 0, widthFeet: 60, depthFeet: 60 },
    ],
    connections: [
      {
        id: 'stairs',
        kind: 'stairs',
        downDirection: 'north',
        ends: ['lower-room', 'upper-room'].map((areaId) => ({ areaId, xFeet: 25, zFeet: 25 })),
      },
    ],
  };
  const prepared = prepareDungeonInteriorScene(original, context, plan, {
    mapId: 'map-main',
    seed: 1,
  });
  const upperId = prepared.areas[1].mapId;
  Object.assign(creatures[0], {
    mapId: upperId,
    gridX: 1,
    gridY: 1,
    pose: { kind: 'ground', world: { x: 1.5, y: 0, z: 1.5 } },
  });
  Object.assign(creatures[1], {
    mapId: 'map-main',
    gridX: 10,
    gridY: 10,
    pose: { kind: 'ground', world: { x: 10.5, y: 0, z: 10.5 } },
  });
  prepared.scene.creatures = creatures;
  const state = { ...f.state, scene: encodeScene(prepared.scene, context) };
  const projected = await participantState({
    state,
    catalog: f.catalog,
    campaign: state.campaign,
    characterIds: [f.first],
    options: { observerTokenId: 'token-1', mapId: upperId },
    images: [],
  });
  const passage = projected.state.publicScene.assets.logicalPassages.find(
    ({ kind }) => kind === 'stairs'
  );
  assert.ok(passage.stairRelief.positions.length > 0);
  const wire = JSON.stringify(projected);
  assert.ok(!wire.includes('"map-main"'));
  assert.ok(!wire.includes('SECRET LOWER STAIR ROOM'));
  assert.ok(!wire.includes('Second observer'));
  assert.ok(!wire.includes('SECOND PRIVATE SHEET'));
});

test('cloud shaft geometry exposes the opening without publishing the hidden floor or occupant', async (t) => {
  const f = await fixture(t);
  const context = { ruleset: '2014', library: f.library };
  const original = decodeScene(f.state.scene, context);
  const creatures = original.creatures;
  original.creatures = [];
  original.view.focusTokenId = null;
  original.maps[0].terrain.biome = null;
  original.maps[0].terrain.heights = Array.from({ length: 5 }, () => Array(5).fill(0));
  delete original.maps[0].terrain.geometry;
  const plan = {
    version: 1,
    floors: [
      { id: 'lower', elevationFeet: 0 },
      { id: 'upper', elevationFeet: 10 },
    ],
    areas: [
      {
        id: 'a',
        name: 'HIDDEN LOWER FLOOR',
        floorId: 'lower',
        xFeet: 0,
        zFeet: 0,
        widthFeet: 15,
        depthFeet: 15,
      },
      { id: 'b', floorId: 'upper', xFeet: 0, zFeet: 0, widthFeet: 15, depthFeet: 15 },
    ],
    connections: [
      {
        id: 'shaft',
        kind: 'rope',
        ends: ['a', 'b'].map((areaId) => ({ areaId, xFeet: 5, zFeet: 5 })),
      },
    ],
  };
  const prepared = prepareDungeonInteriorScene(original, context, plan, {
    mapId: 'map-main',
    seed: 42,
  });
  const upperId = prepared.areas[1].mapId;
  Object.assign(creatures[0], {
    mapId: upperId,
    gridX: 1,
    gridY: 1,
    pose: { kind: 'ground', world: { x: 1.5, y: 0, z: 1.5 } },
  });
  Object.assign(creatures[1], {
    mapId: 'map-main',
    gridX: 1,
    gridY: 1,
    pose: { kind: 'ground', world: { x: 1.5, y: 0, z: 1.5 } },
  });
  prepared.scene.creatures = creatures;
  const state = { ...f.state, scene: encodeScene(prepared.scene, context) };
  const projected = await participantState({
    state,
    catalog: f.catalog,
    campaign: state.campaign,
    characterIds: [f.first],
    options: { observerTokenId: 'token-1', mapId: upperId },
    images: [],
  });
  const maps = projected.state.publicScene.assets.maps;
  assert.equal(maps.length, 1);
  assert.equal(maps[0].id, upperId);
  assert.equal(maps[0].terrain.geometry.version, 4);
  assert.ok(maps[0].terrain.geometry.volumes.some(({ throughTerrain }) => throughTerrain));
  const wire = JSON.stringify(projected);
  assert.ok(!wire.includes('"map-main"'));
  assert.ok(!wire.includes('HIDDEN LOWER FLOOR'));
  assert.ok(!wire.includes('Second observer'));
  assert.ok(!wire.includes('SECOND PRIVATE SHEET'));

  const hole = maps[0].terrain.geometry.volumes.find(({ throughTerrain }) => throughTerrain);
  creatures[1].pose.world.x = (hole.bounds.min.x + hole.bounds.max.x) / 10;
  creatures[1].pose.world.z = (hole.bounds.min.z + hole.bounds.max.z) / 10;
  const openScene = encodeScene(prepared.scene, context);
  const visibleState = { ...state, scene: openScene };
  const visible = await participantState({
    state: visibleState,
    catalog: f.catalog,
    campaign: state.campaign,
    characterIds: [f.first],
    options: { observerTokenId: 'token-1', mapId: upperId },
    images: [],
  });
  assert.deepEqual(
    visible.state.publicScene.glimpses.flatMap(({ actors }) => actors.map(({ id }) => id)),
    ['token-2']
  );
  assert.ok(!JSON.stringify(visible).includes('"map-main"'));
  assert.ok(!JSON.stringify(visible).includes('HIDDEN LOWER FLOOR'));
  assert.ok(!JSON.stringify(visible).includes('SECOND PRIVATE SHEET'));

  await f.library.edit(f.first, { fallTraits: { flySpeed: 60, hover: true } });
  const descendingScene = structuredClone(prepared.scene);
  descendingScene.creatures[0].pose = {
    kind: 'flight',
    world: {
      x: (hole.bounds.min.x + hole.bounds.max.x) / 10,
      y: -1,
      z: (hole.bounds.min.z + hole.bounds.max.z) / 10,
    },
  };
  const descendingState = {
    ...(await f.store.readCharacters(f.campaign.id)),
    scene: encodeScene(descendingScene, context),
  };
  const descending = await participantState({
    state: descendingState,
    catalog: f.catalog,
    campaign: descendingState.campaign,
    characterIds: [f.first],
    options: { observerTokenId: 'token-1', mapId: upperId },
    images: [],
  });
  assert.deepEqual(
    descending.state.publicScene.glimpses.flatMap(({ actors }) => actors.map(({ id }) => id)),
    ['token-2']
  );
  assert.equal(descending.state.gameplay.ownedTokens[0].availability['flight.drop'].allowed, false);
  assert.ok(!JSON.stringify(descending).includes('"map-main"'));
  assert.ok(!JSON.stringify(descending).includes('SECOND PRIVATE SHEET'));

  const legacyScene = structuredClone(prepared.scene);
  legacyScene.interiorLayouts[0].connectorFixtureVersion = 1;
  const legacyState = {
    ...visibleState,
    sceneRevision: visibleState.sceneRevision + 1,
    scene: encodeScene(legacyScene, context),
  };
  reuseParticipantGeometry(legacyState, visibleState);
  const legacy = await participantState({
    state: legacyState,
    catalog: f.catalog,
    campaign: legacyState.campaign,
    characterIds: [f.first],
    options: { observerTokenId: 'token-1', mapId: upperId },
    images: [],
  });
  assert.deepEqual(legacy.state.publicScene.glimpses ?? [], []);
  assert.ok(!JSON.stringify(legacy).includes('Second observer'));
  assert.ok(!JSON.stringify(legacy).includes('"map-main"'));

  const blockedScene = structuredClone(prepared.scene);
  blockedScene.maps.find(({ id }) => id === upperId).terrain.sightBounds = [
    {
      min: { x: (hole.bounds.min.x - 1) / 5, y: 0.1, z: (hole.bounds.min.z - 1) / 5 },
      max: { x: (hole.bounds.max.x + 1) / 5, y: 0.3, z: (hole.bounds.max.z + 1) / 5 },
    },
  ];
  const blocked = await participantState({
    state: { ...state, scene: encodeScene(blockedScene, context) },
    catalog: f.catalog,
    campaign: state.campaign,
    characterIds: [f.first],
    options: { observerTokenId: 'token-1', mapId: upperId },
    images: [],
  });
  assert.ok(!JSON.stringify(blocked).includes('Second observer'));
  assert.ok(!JSON.stringify(blocked).includes('"map-main"'));

  await f.library.edit(f.second, { conditions: ['invisible'] });
  const invisibleState = {
    ...(await f.store.readCharacters(f.campaign.id)),
    scene: encodeScene(prepared.scene, context),
  };
  const invisible = await participantState({
    state: invisibleState,
    catalog: f.catalog,
    campaign: invisibleState.campaign,
    characterIds: [f.first],
    options: { observerTokenId: 'token-1', mapId: upperId },
    images: [],
  });
  assert.ok(!JSON.stringify(invisible).includes('Second observer'));
  assert.ok(!JSON.stringify(invisible).includes('"map-main"'));
  await f.library.edit(f.first, { conditions: ['blinded'] });
  const blindedState = {
    ...(await f.store.readCharacters(f.campaign.id)),
    scene: encodeScene(prepared.scene, context),
  };
  const blinded = await participantState({
    state: blindedState,
    catalog: f.catalog,
    campaign: blindedState.campaign,
    characterIds: [f.first],
    options: { observerTokenId: 'token-1', mapId: upperId },
    images: [],
  });
  assert.deepEqual(blinded.state.publicScene.glimpses ?? [], []);
  assert.ok(!JSON.stringify(blinded).includes('"map-main"'));
});

test('a cloud hatch blocks sight across its closed panel but permits it below the panel', async (t) => {
  const f = await fixture(t);
  const context = { ruleset: '2014', library: f.library };
  const original = decodeScene(f.state.scene, context);
  const creatures = original.creatures;
  original.creatures = [];
  original.view.focusTokenId = null;
  original.maps[0].terrain.biome = null;
  original.maps[0].terrain.heights = Array.from({ length: 5 }, () => Array(5).fill(0));
  delete original.maps[0].terrain.geometry;
  const plan = {
    version: 1,
    floors: [
      { id: 'lower', elevationFeet: 0 },
      { id: 'upper', elevationFeet: 10 },
    ],
    areas: [
      {
        id: 'a',
        name: 'PRIVATE HATCH FLOOR',
        floorId: 'lower',
        xFeet: 0,
        zFeet: 0,
        widthFeet: 15,
        depthFeet: 15,
      },
      { id: 'b', floorId: 'upper', xFeet: 0, zFeet: 0, widthFeet: 15, depthFeet: 15 },
    ],
    connections: [
      {
        id: 'hatch',
        kind: 'trap-door',
        ends: ['a', 'b'].map((areaId) => ({ areaId, xFeet: 5, zFeet: 5 })),
      },
    ],
  };
  const prepared = prepareDungeonInteriorScene(original, context, plan, {
    mapId: 'map-main',
    seed: 42,
  });
  assert.equal(prepared.scene.interiorLayouts[0].connectorFixtureVersion, 4);
  const upperId = prepared.areas[1].mapId;
  const hatchId = prepared.connections[0].passageId;
  const upper = prepared.scene.maps.find(({ id }) => id === upperId);
  const hole = upper.terrain.geometry.volumes.find(({ throughTerrain }) => throughTerrain);
  Object.assign(creatures[0], {
    mapId: upperId,
    gridX: 1,
    gridY: 1,
    pose: { kind: 'ground', world: { x: 1.5, y: 0, z: 1.5 } },
  });
  Object.assign(creatures[1], {
    mapId: 'map-main',
    gridX: 1,
    gridY: 1,
    pose: {
      kind: 'ground',
      world: {
        x: (hole.bounds.min.x + hole.bounds.max.x) / 10,
        y: 0,
        z: (hole.bounds.min.z + hole.bounds.max.z) / 10,
      },
    },
  });
  prepared.scene.creatures = creatures;
  const project = (scene) =>
    participantState({
      state: { ...f.state, scene: encodeScene(scene, context) },
      catalog: f.catalog,
      campaign: f.state.campaign,
      characterIds: [f.first],
      options: { observerTokenId: 'token-1', mapId: upperId },
      images: [],
    });
  const world = CampaignWorld.fromScene(prepared.scene, context);
  const closed = await project(world.save());
  assert.deepEqual(closed.state.publicScene.glimpses ?? [], []);
  assert.equal(closed.state.publicScene.assets.doorPanels[0].id, hatchId);
  assert.ok(!JSON.stringify(closed).includes('Second observer'));
  const belowHatch = world.save();
  Object.assign(belowHatch.creatures[0].pose, {
    kind: 'flight',
    world: {
      x: (hole.bounds.min.x + hole.bounds.max.x) / 10,
      y: -1.1,
      z: (hole.bounds.min.z + hole.bounds.max.z) / 10,
    },
  });
  const below = await project(belowHatch);
  assert.deepEqual(
    below.state.publicScene.glimpses.flatMap(({ actors }) => actors.map(({ id }) => id)),
    ['token-2']
  );
  assert.ok(!JSON.stringify(below).includes('"map-main"'));
  assert.ok(!JSON.stringify(below).includes('PRIVATE HATCH FLOOR'));
  world.setDoorState(hatchId, { open: true });
  const opened = await project(world.save());
  assert.deepEqual(opened.state.publicScene.assets.doorPanels, []);
  assert.deepEqual(
    opened.state.publicScene.glimpses.flatMap(({ actors }) => actors.map(({ id }) => id)),
    ['token-2']
  );
  assert.ok(!JSON.stringify(opened).includes('"map-main"'));
  assert.ok(!JSON.stringify(opened).includes('PRIVATE HATCH FLOOR'));
  assert.ok(!JSON.stringify(opened).includes('SECOND PRIVATE SHEET'));
});

test('cloud targeting offers only visible adjacent creatures across planned doorways', async (t) => {
  const f = await fixture(t);
  const context = { ruleset: '2014', library: f.library };
  const original = decodeScene(f.state.scene, context);
  const creatures = original.creatures;
  original.creatures = [];
  original.view.focusTokenId = null;
  original.maps[0].terrain.heights = Array.from({ length: 5 }, () => Array(5).fill(0));
  delete original.maps[0].terrain.geometry;
  const plan = {
    version: 1,
    floors: [{ id: 'floor', elevationFeet: 0 }],
    areas: [
      { id: 'entry', floorId: 'floor', xFeet: 0, zFeet: 0, widthFeet: 20, depthFeet: 20 },
      {
        id: 'private',
        name: 'PRIVATE TARGET ROOM',
        floorId: 'floor',
        xFeet: 35,
        zFeet: 0,
        widthFeet: 20,
        depthFeet: 20,
      },
    ],
    connections: [
      {
        id: 'door',
        kind: 'door',
        ends: [
          { areaId: 'entry', side: 'east', offsetFeet: 5 },
          { areaId: 'private', side: 'west', offsetFeet: 5 },
        ],
      },
    ],
  };
  const prepared = prepareDungeonInteriorScene(original, context, plan, {
    mapId: 'map-main',
    seed: 42,
  });
  const targetId = prepared.areas[1].mapId;
  const scenery = (modelKey, gridY) => ({
    type: 'plant',
    modelKey,
    placeableId: modelKey,
    gridX: 0,
    gridY,
    heightOffset: 0.2,
    persistedScale: { x: 1, y: 1, z: 1 },
  });
  const targetTerrain = prepared.scene.maps.find(({ id }) => id === targetId).terrain;
  targetTerrain.placeables = [
    scenery('source-dungeon-torch', 1),
    scenery('private-hidden-prop', 3),
    scenery('partial-occluded-prop', 1),
    { ...scenery('visible-rock', 1), type: 'rock', gridX: 1 },
  ];
  targetTerrain.sceneryVisibility = {
    version: 2,
    sightOwners: [3],
    models: [
      'source-dungeon-torch',
      'private-hidden-prop',
      'partial-occluded-prop',
      'visible-rock',
    ].map((modelKey) => ({
      modelKey,
      supportMinY: 0,
      bounds: {
        min: { x: -0.2, y: 0, z: -0.2 },
        max: { x: 0.2, y: 0.5, z: modelKey === 'partial-occluded-prop' ? 2.2 : 0.2 },
      },
      ...(modelKey === 'visible-rock'
        ? {
            sightBounds: {
              min: { x: -0.1, y: 0, z: -0.1 },
              max: { x: 0.1, y: 0.4, z: 0.1 },
            },
          }
        : {}),
    })),
  };
  targetTerrain.sightBounds = [
    { min: { x: 1.4, y: 0.2, z: 1.4 }, max: { x: 1.6, y: 0.6, z: 1.6 } },
  ];
  Object.assign(creatures[0], {
    mapId: 'map-main',
    gridX: 3,
    gridY: 1,
    pose: { kind: 'ground', world: { x: 3.5, y: 0, z: 1.5 } },
  });
  Object.assign(creatures[1], {
    mapId: targetId,
    gridX: 0,
    gridY: 1,
    pose: { kind: 'ground', world: { x: 0.5, y: 0, z: 1.5 } },
  });
  prepared.scene.creatures = creatures;
  const world = CampaignWorld.fromScene(prepared.scene, context);
  const project = async (currentWorld = world, sceneryModels = null) => {
    const state = {
      ...(await f.store.readCharacters(f.campaign.id)),
      scene: encodeScene(currentWorld.save(), context),
    };
    return participantState({
      state,
      catalog: f.catalog,
      campaign: state.campaign,
      characterIds: [f.first],
      options: { observerTokenId: 'token-1', mapId: 'map-main' },
      images: [],
      sceneryModels,
    });
  };
  const hasAttack = (projection) =>
    projection.state.gameplay.ownedTokens[0].availableActions.some(
      ({ id }) => id === 'attack:unarmed'
    );
  const closed = await project();
  assert.equal(hasAttack(closed), false);
  world.setDoorState(prepared.connections[0].passageId, { open: true });
  const open = await project();
  assert.equal(hasAttack(open), true);
  assert.deepEqual(
    open.state.publicScene.glimpses.flatMap(({ actors }) => actors.map(({ id }) => id)),
    ['token-2']
  );
  assert.deepEqual(
    open.state.publicScene.glimpses.flatMap(({ scenery }) =>
      (scenery || []).map(({ modelKey }) => modelKey)
    ),
    ['source-dungeon-torch', 'visible-rock']
  );
  assert.ok(!JSON.stringify(open).includes(targetId));
  assert.ok(!JSON.stringify(open).includes('PRIVATE TARGET ROOM'));
  assert.ok(!JSON.stringify(open).includes('private-hidden-prop'));
  assert.ok(!JSON.stringify(open).includes('partial-occluded-prop'));
  assert.ok(!JSON.stringify(open).includes('sceneryVisibility'));
  assert.ok(!JSON.stringify(open).includes('SECOND PRIVATE SHEET'));
  const partialGeometry = new three.BoxGeometry(0.4, 0.5, 2.4).translate(0, 0.25, 1);
  const partialMaterial = new three.MeshBasicMaterial({ side: three.DoubleSide });
  const smallGeometry = new three.BoxGeometry(0.4, 0.5, 0.4).translate(0, 0.25, 0);
  const smallMaterial = new three.MeshBasicMaterial({ side: three.DoubleSide });
  const sceneryModels = {
    async get(key) {
      if (key === 'partial-occluded-prop')
        return { geometry: partialGeometry, material: partialMaterial };
      assert.ok(['source-dungeon-torch', 'visible-rock'].includes(key));
      return { geometry: smallGeometry, material: smallMaterial };
    },
  };
  try {
    const partiallyVisible = await project(world, sceneryModels);
    const entries = partiallyVisible.state.publicScene.glimpses.flatMap(
      ({ scenery }) => scenery || []
    );
    const partial = entries.find(({ modelKey }) => modelKey === 'partial-occluded-prop');
    assert.ok(partial?.mask);
    assert.deepEqual(Object.keys(partial.mask).sort(), [
      'barycentric',
      'geometryKey',
      'materials',
      'triangles',
    ]);
    assert.ok(!JSON.stringify(partiallyVisible).includes(targetId));
    assert.ok(!JSON.stringify(partiallyVisible).includes('private-hidden-prop'));
    assert.ok(!JSON.stringify(partial.mask).includes('positions'));
  } finally {
    partialGeometry.dispose();
    partialMaterial.dispose();
    smallGeometry.dispose();
    smallMaterial.dispose();
  }
  const transparentScene = world.save();
  const transparentTerrain = transparentScene.maps.find(({ id }) => id === targetId).terrain;
  transparentTerrain.placeables = [scenery('fully-transparent-prop', 1)];
  transparentTerrain.sceneryVisibility = {
    version: 2,
    sightOwners: [],
    models: [
      {
        modelKey: 'fully-transparent-prop',
        supportMinY: 0,
        bounds: { min: { x: -0.2, y: 0, z: -0.2 }, max: { x: 0.2, y: 0.5, z: 0.2 } },
      },
    ],
  };
  transparentTerrain.sightBounds = [];
  const transparentGeometry = new three.BoxGeometry(0.4, 0.5, 0.4).translate(0, 0.25, 0);
  const transparentMaterial = new three.MeshBasicMaterial({ transparent: true, opacity: 0 });
  try {
    const hidden = await project(CampaignWorld.fromScene(transparentScene, context), {
      get: async () => ({ geometry: transparentGeometry, material: transparentMaterial }),
    });
    assert.ok(!JSON.stringify(hidden).includes('fully-transparent-prop'));
  } finally {
    transparentGeometry.dispose();
    transparentMaterial.dispose();
  }
  const hollowScene = world.save();
  const hollowTerrain = hollowScene.maps.find(({ id }) => id === targetId).terrain;
  hollowTerrain.placeables = [scenery('hidden-hollow-prop', 1)];
  hollowTerrain.sceneryVisibility = {
    version: 2,
    sightOwners: [],
    models: [
      {
        modelKey: 'hidden-hollow-prop',
        supportMinY: 0,
        bounds: { min: { x: -0.2, y: 0, z: -0.2 }, max: { x: 0.2, y: 0.5, z: 2.2 } },
      },
    ],
  };
  hollowTerrain.sightBounds = [];
  const hollowGeometry = new three.BufferGeometry();
  hollowGeometry.setAttribute(
    'position',
    new three.Float32BufferAttribute(
      [-0.2, 0, -0.2, 0.2, 0, -0.2, -0.2, 0.5, -0.2, -0.2, 0, 2.2, 0.2, 0, 2.2, 0.2, 0.5, 2.2],
      3
    )
  );
  hollowGeometry.addGroup(0, 3, 0);
  hollowGeometry.addGroup(3, 3, 1);
  const hollowMaterials = [
    new three.MeshBasicMaterial({ side: three.DoubleSide, transparent: true, opacity: 0 }),
    new three.MeshBasicMaterial({ side: three.DoubleSide }),
  ];
  try {
    const hidden = await project(CampaignWorld.fromScene(hollowScene, context), {
      get: async () => ({ geometry: hollowGeometry, material: hollowMaterials }),
    });
    assert.ok(!JSON.stringify(hidden).includes('hidden-hollow-prop'));
  } finally {
    hollowGeometry.dispose();
    hollowMaterials.forEach((material) => material.dispose());
  }
  const crystalScene = world.save();
  const crystalTerrain = crystalScene.maps.find(({ id }) => id === targetId).terrain;
  crystalTerrain.placeables = [
    { ...scenery('source-cave-stalagmite', 1), biomeKey: 'crystalSpires', appearanceVariant: 0 },
  ];
  crystalTerrain.sceneryVisibility = {
    version: 2,
    sightOwners: [],
    models: [
      {
        modelKey: 'source-cave-stalagmite',
        supportMinY: 0,
        bounds: { min: { x: -0.2, y: 0, z: -0.2 }, max: { x: 0.2, y: 0.5, z: 0.2 } },
      },
    ],
  };
  crystalTerrain.sightBounds = [];
  const crystalGeometry = new three.BoxGeometry(0.4, 0.5, 0.4).translate(0, 0.25, 0);
  const crystalImage = {};
  Object.defineProperty(crystalImage, 'sceneryAlpha', {
    value: { width: 1, height: 1, minimum: 0.65, maximum: 0.65, values: null },
  });
  const crystalTexture = new three.Texture(crystalImage);
  const crystalMaterial = new three.MeshStandardMaterial({
    side: three.DoubleSide,
    map: crystalTexture,
    alphaTest: 0.8,
  });
  try {
    const visibleCrystal = await project(CampaignWorld.fromScene(crystalScene, context), {
      get: async () => ({ geometry: crystalGeometry, material: crystalMaterial }),
    });
    assert.ok(JSON.stringify(visibleCrystal).includes('source-cave-stalagmite'));
  } finally {
    crystalGeometry.dispose();
    crystalMaterial.dispose();
    crystalTexture.dispose();
  }
  const resizedScene = world.save();
  resizedScene.combat.effects = [
    {
      version: 1,
      id: 'size-effect',
      kind: 'targets',
      casterTokenId: 'token-1',
      characterId: f.first,
      label: 'PRIVATE SIZE LABEL',
      sourceId: 'private-size-source',
      remainingTurns: 10,
      expiry: 'start',
      createdTurn: 0,
      lastTickTurn: 0,
      concentrationSpellId: null,
      targetTokenIds: ['token-2'],
      sizeChange: { multiplier: 2 },
    },
  ];
  const resized = await project(CampaignWorld.fromScene(resizedScene, context));
  assert.equal(
    resized.state.publicScene.glimpses.flatMap(({ actors }) => actors)[0].sizeMultiplier,
    2
  );
  assert.ok(!JSON.stringify(resized).includes(targetId));
  assert.ok(!JSON.stringify(resized).includes('PRIVATE SIZE LABEL'));
  const savedCreatures = world.save().creatures;
  const published = new PublishedMaps(path.resolve(__dirname, '..', '..'));
  for (const [kind, details, expected] of [
    [
      'wall',
      { wall: { clip: 'climbWallDown', loopClock: 3.5, wallDuration: 2 } },
      { clip: 'climbWallDown', time: 1.5 },
    ],
    [
      'grip',
      { grip: { mapId: targetId, secret: 'PRIVATE ATTACHMENT' } },
      { clip: 'climbWall', time: 0 },
    ],
  ]) {
    const target = structuredClone(savedCreatures[1]);
    target.pose = { kind, world: target.pose.world, ...details };
    const glimpses = await published.logicalGlimpses(
      world,
      savedCreatures[0],
      [savedCreatures[0], target],
      null,
      f.library,
      () => 1
    );
    const visible = glimpses.flatMap(({ actors }) => actors).find(({ id }) => id === target.id);
    assert.deepEqual(visible.hold, expected);
    assert.ok(!JSON.stringify(glimpses).includes(targetId));
    assert.ok(!JSON.stringify(glimpses).includes('PRIVATE ATTACHMENT'));
  }
  const legacyScene = world.save();
  delete legacyScene.maps.find(({ id }) => id === targetId).terrain.sceneryVisibility;
  const legacy = await project(CampaignWorld.fromScene(legacyScene, context));
  assert.ok(!JSON.stringify(legacy).includes('source-dungeon-torch'));
  assert.deepEqual(
    legacy.state.publicScene.glimpses.flatMap(({ actors }) => actors.map(({ id }) => id)),
    ['token-2']
  );
  const oldMetadata = world.save();
  const visibility = oldMetadata.maps.find(({ id }) => id === targetId).terrain.sceneryVisibility;
  visibility.version = 1;
  delete visibility.sightOwners;
  const conservative = await project(CampaignWorld.fromScene(oldMetadata, context));
  assert.ok(JSON.stringify(conservative).includes('source-dungeon-torch'));
  assert.ok(!JSON.stringify(conservative).includes('visible-rock'));
  const blockedScene = world.save();
  blockedScene.maps.find(({ id }) => id === targetId).terrain.sightBounds = [
    { min: { x: 0.1, y: 0, z: 1.45 }, max: { x: 0.2, y: 1, z: 1.55 } },
  ];
  const blocked = await project(CampaignWorld.fromScene(blockedScene, context));
  assert.ok(!JSON.stringify(blocked).includes('source-dungeon-torch'));
  assert.ok(!JSON.stringify(blocked).includes('private-hidden-prop'));
  const overlappingScene = world.save();
  const overlappingTerrain = overlappingScene.maps.find(({ id }) => id === targetId).terrain;
  overlappingTerrain.sceneryVisibility.models.find(
    ({ modelKey }) => modelKey === 'source-dungeon-torch'
  ).sightBounds = {
    min: { x: -0.2, y: 0, z: -0.2 },
    max: { x: 0.2, y: 0.5, z: 0.2 },
  };
  overlappingTerrain.sightBounds = [
    { min: { x: 0.3, y: 0.2, z: 1.3 }, max: { x: 0.7, y: 0.7, z: 1.7 } },
  ];
  const overlapping = await project(CampaignWorld.fromScene(overlappingScene, context));
  assert.ok(!JSON.stringify(overlapping).includes('source-dungeon-torch'));
  const denseScene = world.save();
  const denseTerrain = denseScene.maps.find(({ id }) => id === targetId).terrain;
  denseTerrain.placeables = Array.from({ length: 1000 }, () => scenery('source-dungeon-torch', 1));
  denseTerrain.sceneryVisibility.models = denseTerrain.sceneryVisibility.models.filter(
    ({ modelKey }) => modelKey === 'source-dungeon-torch'
  );
  denseTerrain.sightBounds = [];
  denseTerrain.sceneryVisibility.sightOwners = [];
  const started = performance.now();
  const dense = await project(CampaignWorld.fromScene(denseScene, context));
  const elapsed = performance.now() - started;
  t.diagnostic(JSON.stringify({ scenery: 1000, projectionMs: elapsed }));
  assert.ok(elapsed < 6000, `Dense scenery projection exceeded 6 seconds: ${elapsed} ms`);
  assert.equal(
    dense.state.publicScene.glimpses.flatMap(({ scenery }) => scenery || []).length,
    1000
  );
  assert.ok(!JSON.stringify(dense).includes(targetId));
  const denseGeometry = new three.BoxGeometry(0.4, 0.5, 0.4, 8, 8, 8).translate(0, 0.25, 0);
  const denseMaterial = new three.MeshBasicMaterial({ side: three.DoubleSide });
  try {
    const started = performance.now();
    const authorized = await project(CampaignWorld.fromScene(denseScene, context), {
      get: async () => ({ geometry: denseGeometry, material: denseMaterial }),
    });
    const elapsed = performance.now() - started;
    t.diagnostic(
      JSON.stringify({ visibleModels: 1000, trianglesPerModel: 768, projectionMs: elapsed })
    );
    assert.ok(elapsed < 6000, `Visible scenery verification exceeded 6 seconds: ${elapsed} ms`);
    assert.equal(
      authorized.state.publicScene.glimpses.flatMap(({ scenery }) => scenery || []).length,
      1000
    );
  } finally {
    denseGeometry.dispose();
    denseMaterial.dispose();
  }
  await f.library.edit(f.second, { conditions: ['invisible'] });
  const invisible = await project();
  assert.equal(hasAttack(invisible), false);
  assert.ok(!JSON.stringify(invisible).includes('Second observer'));
});

test('partial scenery combines separate door views without revealing the wall between them', async (t) => {
  const f = await fixture(t);
  const context = { ruleset: '2014', library: f.library };
  const original = decodeScene(f.state.scene, context);
  const creatures = original.creatures;
  original.creatures = [];
  original.view.focusTokenId = null;
  original.maps[0].terrain.heights = Array.from({ length: 5 }, () => Array(5).fill(0));
  delete original.maps[0].terrain.geometry;
  const plan = {
    version: 1,
    floors: [{ id: 'floor', elevationFeet: 0 }],
    areas: [
      { id: 'entry', floorId: 'floor', xFeet: 0, zFeet: 0, widthFeet: 20, depthFeet: 20 },
      { id: 'private', floorId: 'floor', xFeet: 35, zFeet: 0, widthFeet: 20, depthFeet: 20 },
    ],
    connections: [5, 15].map((offsetFeet, index) => ({
      id: `door-${index}`,
      kind: 'door',
      ends: [
        { areaId: 'entry', side: 'east', offsetFeet },
        { areaId: 'private', side: 'west', offsetFeet },
      ],
    })),
  };
  const prepared = prepareDungeonInteriorScene(original, context, plan, {
    mapId: 'map-main',
    seed: 42,
  });
  const targetId = prepared.areas[1].mapId;
  const terrain = prepared.scene.maps.find(({ id }) => id === targetId).terrain;
  terrain.placeables = [
    {
      type: 'plant',
      modelKey: 'fixture-wide-prop',
      gridX: 0,
      gridY: 1,
      gridOffsetX: 0,
      gridOffsetY: 0.5,
      heightOffset: 0.2,
      persistedScale: { x: 1, y: 1, z: 1 },
    },
  ];
  terrain.sightBounds = [];
  terrain.sceneryVisibility = {
    version: 2,
    sightOwners: [],
    models: [
      {
        modelKey: 'fixture-wide-prop',
        supportMinY: -0.25,
        bounds: {
          min: { x: -0.2, y: -0.25, z: -1.75 },
          max: { x: 0.2, y: 0.25, z: 1.75 },
        },
      },
    ],
  };
  Object.assign(creatures[0], {
    mapId: 'map-main',
    gridX: 3,
    gridY: 2,
    pose: { kind: 'ground', world: { x: 3.5, y: 0, z: 2.7 } },
  });
  Object.assign(creatures[1], {
    mapId: targetId,
    gridX: 2,
    gridY: 2,
    pose: { kind: 'ground', world: { x: 2.5, y: 0, z: 2.5 } },
  });
  prepared.scene.creatures = creatures;
  const world = CampaignWorld.fromScene(prepared.scene, context);
  for (const { passageId } of prepared.connections) world.setDoorState(passageId, { open: true });
  const geometry = new three.BoxGeometry(0.4, 0.5, 3.5);
  const material = new three.MeshBasicMaterial({ side: three.DoubleSide });
  const sceneryModels = { get: async () => ({ geometry, material }) };
  const project = async (currentWorld = world, currentModels = sceneryModels) => {
    const state = {
      ...(await f.store.readCharacters(f.campaign.id)),
      scene: encodeScene(currentWorld.save(), context),
    };
    return participantState({
      state,
      catalog: f.catalog,
      campaign: state.campaign,
      characterIds: [f.first],
      options: { observerTokenId: 'token-1', mapId: 'map-main' },
      images: [],
      sceneryModels: currentModels,
    });
  };
  let visible;
  try {
    const both = await project();
    const entry = both.state.publicScene.glimpses
      .flatMap(({ scenery }) => scenery || [])
      .find(({ modelKey }) => modelKey === 'fixture-wide-prop');
    assert.ok(entry?.mask);
    visible = await applySceneryVisibilityMask({ three, geometry, material, mask: entry.mask });
    assert.ok(visible.boundingBox.min.z < -1.5);
    assert.ok(visible.boundingBox.max.z > 1.5);
    const positions = visible.getAttribute('position');
    for (let index = 0; index < positions.count; index += 3) {
      const z = [0, 1, 2].map((offset) => positions.getZ(index + offset));
      assert.ok(Math.max(...z) < -0.5 || Math.min(...z) > 0.5);
    }
    assert.ok(!JSON.stringify(both).includes(targetId));
    visible.dispose();
    visible = null;
    world.setDoorState(prepared.connections[1].passageId, { open: false });
    const one = await project();
    const remaining = one.state.publicScene.glimpses
      .flatMap(({ scenery }) => scenery || [])
      .find(({ modelKey }) => modelKey === 'fixture-wide-prop');
    visible = await applySceneryVisibilityMask({ three, geometry, material, mask: remaining.mask });
    assert.ok(visible.boundingBox.min.z < -1.5);
    assert.ok(visible.boundingBox.max.z < -0.5);
    visible.dispose();
    visible = null;
    world.setDoorState(prepared.connections[1].passageId, { open: true });
    const denseScene = world.save();
    const denseTerrain = denseScene.maps.find(({ id }) => id === targetId).terrain;
    denseTerrain.placeables = Array.from({ length: 25 }, (_, index) => ({
      ...terrain.placeables[0],
      gridOffsetX: ((index % 3) - 1) * 0.1,
      gridOffsetY: 0.1 + (index % 5) * 0.1,
    }));
    const denseGeometry = new three.BoxGeometry(0.4, 0.5, 3.5, 8, 8, 8);
    try {
      const started = performance.now();
      const dense = await project(CampaignWorld.fromScene(denseScene, context), {
        get: async () => ({ geometry: denseGeometry, material }),
      });
      const elapsed = performance.now() - started;
      t.diagnostic(
        JSON.stringify({ partialModels: 25, trianglesPerModel: 768, projectionMs: elapsed })
      );
      assert.ok(elapsed < 6000, `Partial scenery projection exceeded 6 seconds: ${elapsed} ms`);
      assert.equal(
        dense.state.publicScene.glimpses.flatMap(({ scenery }) => scenery || []).length,
        25
      );
    } finally {
      denseGeometry.dispose();
    }
  } finally {
    visible?.dispose();
    geometry.dispose();
    material.dispose();
  }
});

test('a non-observer party member does not reveal connected-room targets through action availability', async (t) => {
  const f = await fixture(t);
  const context = { ruleset: '2014', library: f.library };
  const original = decodeScene(f.state.scene, context);
  const creatures = original.creatures;
  original.creatures = [];
  original.view.focusTokenId = null;
  original.maps[0].terrain.heights = Array.from({ length: 5 }, () => Array(5).fill(0));
  delete original.maps[0].terrain.geometry;
  const plan = {
    version: 1,
    floors: [{ id: 'floor', elevationFeet: 0 }],
    areas: [
      { id: 'entry', floorId: 'floor', xFeet: 0, zFeet: 0, widthFeet: 20, depthFeet: 20 },
      { id: 'private', floorId: 'floor', xFeet: 35, zFeet: 0, widthFeet: 20, depthFeet: 20 },
    ],
    connections: [
      {
        id: 'door',
        kind: 'door',
        ends: [
          { areaId: 'entry', side: 'east', offsetFeet: 5 },
          { areaId: 'private', side: 'west', offsetFeet: 5 },
        ],
      },
    ],
  };
  const prepared = prepareDungeonInteriorScene(original, context, plan, {
    mapId: 'map-main',
    seed: 42,
  });
  const targetId = prepared.areas[1].mapId;
  Object.assign(creatures[0], {
    mapId: 'map-main',
    gridX: 0,
    gridY: 0,
    pose: { kind: 'ground', world: { x: 0.5, y: 0, z: 0.5 } },
  });
  Object.assign(creatures[1], {
    mapId: 'map-main',
    gridX: 3,
    gridY: 1,
    pose: { kind: 'ground', world: { x: 3.5, y: 0, z: 1.5 } },
  });
  creatures.push({
    ...structuredClone(creatures[1]),
    id: 'token-3',
    instanceNumber: 3,
    characterId: null,
    name: 'UNSEEN PARTY TARGET',
    nameMode: 'custom',
    movement: { mode: 'walk', type: 'default', speed: 30 },
    mapId: targetId,
    gridX: 0,
    pose: { kind: 'ground', world: { x: 0.5, y: 0, z: 1.5 } },
  });
  prepared.scene.creatures = creatures;
  prepared.scene.tokenCounters = { nextId: 3, types: [['mannequin', 3]] };
  const world = CampaignWorld.fromScene(prepared.scene, context);
  world.setDoorState(prepared.connections[0].passageId, { open: true });
  await f.library.edit(f.first, { conditions: ['blinded'] });
  const state = {
    ...(await f.store.readCharacters(f.campaign.id)),
    scene: encodeScene(world.save(), context),
  };
  const project = (observerTokenId) =>
    participantState({
      state,
      catalog: f.catalog,
      campaign: state.campaign,
      characterIds: [f.first, f.second],
      options: { observerTokenId, mapId: 'map-main' },
      images: [],
    });
  const first = await project('token-1');
  assert.ok(!JSON.stringify(first).includes('UNSEEN PARTY TARGET'));
  const secondActions = first.state.gameplay.ownedTokens.find(
    ({ tokenId }) => tokenId === 'token-2'
  );
  assert.ok(secondActions);
  assert.ok(!secondActions.availableActions.some(({ id }) => id === 'attack:unarmed'));
  const second = await project('token-2');
  assert.ok(JSON.stringify(second).includes('UNSEEN PARTY TARGET'));
  assert.ok(
    second.state.gameplay.ownedTokens
      .find(({ tokenId }) => tokenId === 'token-2')
      .availableActions.some(({ id }) => id === 'attack:unarmed')
  );
});

test('cloud participant sight updates without publishing the adjoining room or private sheets', async (t) => {
  const f = await fixture(t);
  const context = { ruleset: '2014', library: f.library };
  const original = decodeScene(f.state.scene, context);
  const creatures = original.creatures;
  original.creatures = [];
  original.view.focusTokenId = null;
  original.maps[0].terrain.biome = null;
  original.maps[0].terrain.heights = Array.from({ length: 5 }, () => Array(5).fill(0));
  delete original.maps[0].terrain.geometry;
  const plan = {
    version: 1,
    floors: [{ id: 'floor', elevationFeet: 0 }],
    areas: [
      { id: 'entry', floorId: 'floor', xFeet: 0, zFeet: 0, widthFeet: 20, depthFeet: 20 },
      {
        id: 'private',
        name: 'PRIVATE ADJOINING ROOM',
        floorId: 'floor',
        xFeet: 40,
        zFeet: 0,
        widthFeet: 20,
        depthFeet: 20,
      },
      {
        id: 'third',
        name: 'PRIVATE THIRD ROOM',
        floorId: 'floor',
        xFeet: 80,
        zFeet: 0,
        widthFeet: 20,
        depthFeet: 20,
      },
    ],
    connections: [
      {
        id: 'door',
        kind: 'door',
        ends: [
          { areaId: 'entry', side: 'east', offsetFeet: 5 },
          { areaId: 'private', side: 'west', offsetFeet: 5 },
        ],
      },
      {
        id: 'second-door',
        kind: 'door',
        ends: [
          { areaId: 'private', side: 'east', offsetFeet: 5 },
          { areaId: 'third', side: 'west', offsetFeet: 5 },
        ],
      },
    ],
  };
  const prepared = prepareDungeonInteriorScene(original, context, plan, {
    mapId: 'map-main',
    seed: 42,
  });
  const middleId = prepared.areas[1].mapId;
  const targetId = prepared.areas[2].mapId;
  Object.assign(creatures[0], {
    mapId: 'map-main',
    gridX: 2,
    gridY: 1,
    pose: { kind: 'ground', world: { x: 2.5, y: 0, z: 1.5 } },
  });
  Object.assign(creatures[1], {
    mapId: targetId,
    gridX: 1,
    gridY: 1,
    pose: { kind: 'ground', world: { x: 1.5, y: 0, z: 1.5 } },
  });
  prepared.scene.creatures = creatures;
  const world = CampaignWorld.fromScene(prepared.scene, context);
  world.setDoorState(prepared.connections[0].passageId, { open: true });
  world.setDoorState(prepared.connections[1].passageId, { open: true });
  const scene = world.save();
  const initialState = { ...f.state, scene: encodeScene(scene, context) };
  const project = (state, assetKey = null) =>
    participantState({
      state,
      catalog: f.catalog,
      campaign: state.campaign,
      characterIds: [f.first],
      options: { observerTokenId: 'token-1', mapId: 'map-main', assetKey },
      images: [],
    });
  const initial = await project(initialState);
  assert.equal(initial.state.publicScene.glimpses.length, 2);
  assert.deepEqual(
    initial.state.publicScene.glimpses.flatMap(({ actors }) => actors.map(({ id }) => id)),
    ['token-2']
  );
  assert.ok(!JSON.stringify(initial).includes(middleId));
  assert.ok(!JSON.stringify(initial).includes(targetId));
  assert.ok(!JSON.stringify(initial).includes('PRIVATE ADJOINING ROOM'));
  assert.ok(!JSON.stringify(initial).includes('PRIVATE THIRD ROOM'));
  assert.ok(!JSON.stringify(initial).includes('SECOND PRIVATE SHEET'));
  await f.library.edit(f.second, { conditions: ['invisible'] });
  const invisibleState = {
    ...(await f.store.readCharacters(f.campaign.id)),
    scene: encodeScene(scene, context),
  };
  reuseParticipantGeometry(invisibleState, initialState);
  const invisible = await project(invisibleState);
  assert.deepEqual(
    invisible.state.publicScene.glimpses.flatMap(({ actors }) => actors),
    []
  );
  assert.ok(!JSON.stringify(invisible).includes('Second observer'));
  await f.library.edit(f.first, { conditions: ['blinded'] });
  const blindedState = {
    ...(await f.store.readCharacters(f.campaign.id)),
    scene: encodeScene(scene, context),
  };
  reuseParticipantGeometry(blindedState, invisibleState);
  const blinded = await project(blindedState);
  assert.deepEqual(blinded.state.publicScene.glimpses ?? [], []);
  assert.ok(!JSON.stringify(blinded).includes(targetId));
  Object.assign(scene.creatures[0], {
    gridX: 0,
    gridY: 3,
    pose: { kind: 'ground', world: { x: 0.5, y: 0, z: 3.5 } },
  });
  const movedState = {
    ...initialState,
    sceneRevision: initialState.sceneRevision + 1,
    scene: encodeScene(scene, context),
  };
  reuseParticipantGeometry(movedState, initialState);
  const moved = await project(movedState, initial.state.publicScene.assetKey);
  assert.equal(moved.state.publicScene.assetKey, initial.state.publicScene.assetKey);
  assert.equal(moved.state.publicScene.assets, null);
  assert.notDeepEqual(moved.state.publicScene.glimpses, initial.state.publicScene.glimpses);
  assert.ok(!JSON.stringify(moved).includes('SECOND PRIVATE SHEET'));
  const access = {
    version: 1,
    uid: 'participant',
    campaignId: f.campaign.id,
    role: 'member',
    seatId: randomUUID(),
    accessGeneration: 0,
  };
  const sessionId = randomUUID();
  const snapshot = (projection, generation) => ({
    version: 1,
    access,
    sessionId,
    generation,
    viewKey: 'a'.repeat(64),
    state: {
      ...projection.state,
      campaign: {
        ...projection.state.campaign,
        sceneRevision: projection.state.sceneRevision,
        sceneSavedAt: projection.state.sceneSavedAt,
      },
    },
    manifest: { version: 1, images: [] },
  });
  const before = snapshot(initial, 1);
  const after = snapshot(moved, 2);
  const delta = participantDelta(before, after, { cachedAssets: initial.assets });
  assert.equal(delta.kind, 'replace');
  const applied = applyCloudParticipantDelta(before, delta, { cachedAssets: initial.assets });
  assert.deepEqual(applied.state.publicScene.glimpses, moved.state.publicScene.glimpses);
  const invisibleSnapshot = snapshot(invisible, 3);
  const blindedSnapshot = snapshot(blinded, 4);
  const conditionDelta = participantDelta(invisibleSnapshot, blindedSnapshot, {
    cachedAssets: invisible.assets,
  });
  assert.equal(conditionDelta.kind, 'replace');
  const appliedCondition = applyCloudParticipantDelta(invisibleSnapshot, conditionDelta, {
    cachedAssets: invisible.assets,
  });
  assert.deepEqual(appliedCondition.state.publicScene.glimpses ?? [], []);
});

for (const kind of ['rope', 'trap-door']) {
  test(`a deep ${kind} sightline reaches a visible lower creature without exposing floor identities`, async (t) => {
    const f = await fixture(t);
    const context = { ruleset: '2014', library: f.library };
    await f.library.edit(f.first, { fallTraits: { flySpeed: 60, hover: true } });
    const original = decodeScene(f.state.scene, context);
    const creatures = original.creatures;
    original.creatures = [];
    original.view.focusTokenId = null;
    original.maps[0].terrain.heights = Array.from({ length: 5 }, () => Array(5).fill(0));
    delete original.maps[0].terrain.geometry;
    const count = 128;
    const plan = {
      version: 1,
      floors: Array.from({ length: count }, (_, index) => ({
        id: `floor-${index}`,
        elevationFeet: index * 10,
      })),
      areas: Array.from({ length: count }, (_, index) => ({
        id: `room-${index}`,
        name: `PRIVATE FLOOR ${index}`,
        floorId: `floor-${index}`,
        xFeet: 0,
        zFeet: 0,
        widthFeet: 15,
        depthFeet: 15,
      })),
      connections: Array.from({ length: count - 1 }, (_, index) => ({
        id: `shaft-${index}`,
        kind,
        ends: [index, index + 1].map((number) => ({
          areaId: `room-${number}`,
          xFeet: 5,
          zFeet: 5,
        })),
      })),
    };
    const prepared = prepareDungeonInteriorScene(original, context, plan, {
      mapId: 'map-main',
      seed: 42,
    });
    if (kind === 'trap-door')
      for (const passage of prepared.scene.logicalPassages) passage.open = true;
    const upperId = prepared.areas.at(-1).mapId;
    const upper = prepared.scene.maps.find(({ id }) => id === upperId);
    const hole = upper.terrain.geometry.volumes.find(({ throughTerrain }) => throughTerrain);
    const x = (hole.bounds.min.x + hole.bounds.max.x) / 10;
    const z = (hole.bounds.min.z + hole.bounds.max.z) / 10;
    Object.assign(creatures[0], {
      mapId: upperId,
      gridX: 1,
      gridY: 1,
      pose: { kind: 'flight', world: { x, y: 1, z } },
    });
    Object.assign(creatures[1], {
      mapId: 'map-main',
      gridX: 1,
      gridY: 1,
      pose: { kind: 'ground', world: { x, y: 0, z } },
    });
    prepared.scene.creatures = creatures;
    const current = await f.store.readCharacters(f.campaign.id);
    const state = { ...current, scene: encodeScene(prepared.scene, context) };
    const started = performance.now();
    const projection = await participantState({
      state,
      catalog: f.catalog,
      campaign: state.campaign,
      characterIds: [f.first],
      options: { observerTokenId: 'token-1', mapId: upperId },
      images: [],
    });
    const elapsed = performance.now() - started;
    t.diagnostic(JSON.stringify({ floors: count, projectionMs: elapsed }));
    assert.ok(elapsed < 6000, `Deep shaft sight projection exceeded 6 seconds: ${elapsed} ms`);
    assert.deepEqual(
      projection.state.publicScene.glimpses.flatMap(({ actors }) => actors.map(({ id }) => id)),
      ['token-2']
    );
    assert.ok(!JSON.stringify(projection).includes('"map-main"'));
    assert.ok(!JSON.stringify(projection).includes('PRIVATE FLOOR 0'));
    const inside = structuredClone(prepared.scene);
    inside.creatures[0].pose.world.y = -((count - 1) * 10 - 5) / 5;
    const insideState = { ...state, scene: encodeScene(inside, context) };
    const insideStarted = performance.now();
    const insideProjection = await participantState({
      state: insideState,
      catalog: f.catalog,
      campaign: insideState.campaign,
      characterIds: [f.first],
      options: { observerTokenId: 'token-1', mapId: upperId },
      images: [],
    });
    const insideElapsed = performance.now() - insideStarted;
    t.diagnostic(JSON.stringify({ floors: count, insideProjectionMs: insideElapsed }));
    assert.ok(
      insideElapsed < 6000,
      `Inside-shaft sight projection exceeded 6 seconds: ${insideElapsed} ms`
    );
    assert.deepEqual(
      insideProjection.state.publicScene.glimpses.flatMap(({ actors }) =>
        actors.map(({ id }) => id)
      ),
      ['token-2']
    );
    assert.ok(!JSON.stringify(insideProjection).includes('"map-main"'));
    assert.ok(!JSON.stringify(insideProjection).includes('PRIVATE FLOOR 0'));
    if (kind === 'trap-door') {
      const closed = structuredClone(prepared.scene);
      const middleHatch = prepared.connections.find(
        ({ connectionId }) => connectionId === 'shaft-63'
      ).passageId;
      closed.logicalPassages.find(({ id }) => id === middleHatch).open = false;
      const project = (scene) =>
        participantState({
          state: { ...state, scene: encodeScene(scene, context) },
          catalog: f.catalog,
          campaign: state.campaign,
          characterIds: [f.first],
          options: { observerTokenId: 'token-1', mapId: upperId },
          images: [],
        });
      const blocked = await project(closed);
      assert.ok(
        !(blocked.state.publicScene.glimpses ?? [])
          .flatMap(({ actors }) => actors)
          .some(({ id }) => id === 'token-2')
      );
      closed.creatures[0].pose.world.y = (640 - 5.5 - (count - 1) * 10) / 5;
      const below = await project(closed);
      assert.deepEqual(
        below.state.publicScene.glimpses.flatMap(({ actors }) => actors.map(({ id }) => id)),
        ['token-2']
      );
      assert.ok(!JSON.stringify(below).includes('"map-main"'));
    }
  });
}

test('a long planned-room sightline reaches its visible end without exposing room identities', async (t) => {
  const f = await fixture(t);
  const context = { ruleset: '2014', library: f.library };
  const original = decodeScene(f.state.scene, context);
  const creatures = original.creatures;
  original.creatures = [];
  original.view.focusTokenId = null;
  original.maps[0].terrain.heights = Array.from({ length: 5 }, () => Array(5).fill(0));
  delete original.maps[0].terrain.geometry;
  const count = 128;
  const plan = {
    version: 1,
    floors: [{ id: 'floor', elevationFeet: 0 }],
    areas: Array.from({ length: count }, (_, index) => ({
      id: `room-${index}`,
      name: `PRIVATE ROOM ${index}`,
      floorId: 'floor',
      xFeet: (index % 20) * 15,
      zFeet: Math.floor(index / 20) * 15,
      widthFeet: 10,
      depthFeet: 10,
    })),
    connections: Array.from({ length: count - 1 }, (_, index) => ({
      id: `connection-${index}`,
      kind: 'passage',
      ends: [
        { areaId: `room-${index}`, side: 'east', offsetFeet: 0 },
        { areaId: `room-${index + 1}`, side: 'west', offsetFeet: 0 },
      ],
    })),
  };
  const prepared = prepareDungeonInteriorScene(original, context, plan, {
    mapId: 'map-main',
    seed: 42,
  });
  Object.assign(creatures[0], {
    mapId: 'map-main',
    gridX: 0,
    gridY: 0,
    pose: { kind: 'ground', world: { x: 0.5, y: 0, z: 0.5 } },
  });
  Object.assign(creatures[1], {
    mapId: prepared.areas.at(-1).mapId,
    gridX: 1,
    gridY: 0,
    pose: { kind: 'ground', world: { x: 1.5, y: 0, z: 0.5 } },
  });
  prepared.scene.creatures = creatures;
  const state = { ...f.state, scene: encodeScene(prepared.scene, context) };
  const started = performance.now();
  const projection = await participantState({
    state,
    catalog: f.catalog,
    campaign: state.campaign,
    characterIds: [f.first],
    options: { observerTokenId: 'token-1', mapId: 'map-main' },
    images: [],
  });
  const elapsed = performance.now() - started;
  t.diagnostic(JSON.stringify({ rooms: count, projectionMs: elapsed }));
  assert.ok(elapsed < 6000, `Maximum-room sight projection exceeded 6 seconds: ${elapsed} ms`);
  assert.equal(projection.state.publicScene.glimpses.length, count - 1);
  assert.deepEqual(
    projection.state.publicScene.glimpses.flatMap(({ actors }) => actors.map(({ id }) => id)),
    ['token-2']
  );
  assert.ok(!JSON.stringify(projection).includes(prepared.areas.at(-1).mapId));
  assert.ok(!JSON.stringify(projection).includes(`PRIVATE ROOM ${count - 1}`));
  const targetingStart = performance.now();
  const gameplay = playerGameplayState(prepared.scene, f.library, [f.first], new Map(), {
    world: CampaignWorld.fromScene(prepared.scene, context),
  });
  const targetingMs = performance.now() - targetingStart;
  t.diagnostic(JSON.stringify({ rooms: count, targetingMs }));
  assert.ok(targetingMs < 6000, `Connected-room targeting exceeded 6 seconds: ${targetingMs} ms`);
  assert.equal(gameplay.ownedTokens.length, 1);
});

test('parallel openings do not truncate a long connected-room view', async (t) => {
  const f = await fixture(t);
  const context = { ruleset: '2014', library: f.library };
  const original = decodeScene(f.state.scene, context);
  const creatures = original.creatures;
  original.creatures = [];
  original.view.focusTokenId = null;
  original.maps[0].terrain.heights = Array.from({ length: 5 }, () => Array(5).fill(0));
  delete original.maps[0].terrain.geometry;
  const count = 70;
  const areas = Array.from({ length: count }, (_, index) => ({
    id: `room-${index}`,
    floorId: 'floor',
    xFeet: (index % 10) * 15,
    zFeet: Math.floor(index / 10) * 15,
    widthFeet: 10,
    depthFeet: 10,
  }));
  const connections = Array.from({ length: count - 1 }, (_, index) =>
    [0, 5].map((offsetFeet) => ({
      id: `connection-${index}-${offsetFeet}`,
      kind: 'door',
      ends: [
        { areaId: `room-${index}`, side: 'east', offsetFeet },
        { areaId: `room-${index + 1}`, side: 'west', offsetFeet },
      ],
    }))
  ).flat();
  const prepared = prepareDungeonInteriorScene(
    original,
    context,
    { version: 1, floors: [{ id: 'floor', elevationFeet: 0 }], areas, connections },
    { mapId: 'map-main', seed: 42 }
  );
  for (const passage of prepared.scene.logicalPassages) passage.open = true;
  Object.assign(creatures[0], {
    mapId: 'map-main',
    gridX: 0,
    gridY: 0,
    pose: { kind: 'ground', world: { x: 0.5, y: 0, z: 0.5 } },
  });
  Object.assign(creatures[1], {
    mapId: prepared.areas.at(-1).mapId,
    gridX: 1,
    gridY: 0,
    pose: { kind: 'ground', world: { x: 1.5, y: 0, z: 0.5 } },
  });
  prepared.scene.creatures = creatures;
  const state = { ...f.state, scene: encodeScene(prepared.scene, context) };
  const started = performance.now();
  const projection = await participantState({
    state,
    catalog: f.catalog,
    campaign: state.campaign,
    characterIds: [f.first],
    options: { observerTokenId: 'token-1', mapId: 'map-main' },
    images: [],
  });
  const glimpses = projection.state.publicScene.glimpses;
  const elapsed = performance.now() - started;
  t.diagnostic(
    JSON.stringify({
      rooms: count,
      glimpses: glimpses.length,
      projectionMs: elapsed,
    })
  );
  assert.ok(elapsed < 6000, `Parallel-doorway sight exceeded 6 seconds: ${elapsed} ms`);
  assert.equal(glimpses.length, count - 1);
  assert.deepEqual(
    glimpses.flatMap(({ actors }) => actors.map(({ id }) => id)),
    ['token-2']
  );
  const targetingStart = performance.now();
  const gameplay = playerGameplayState(prepared.scene, f.library, [f.first], new Map(), {
    world: CampaignWorld.fromScene(prepared.scene, context),
  });
  const targetingMs = performance.now() - targetingStart;
  t.diagnostic(JSON.stringify({ rooms: count, targetingMs }));
  assert.ok(targetingMs < 6000, `Parallel-doorway targeting exceeded 6 seconds: ${targetingMs} ms`);
  assert.equal(gameplay.ownedTokens.length, 1);
  const doorId = prepared.connections.find(
    ({ connectionId }) => connectionId === 'connection-10-0'
  ).passageId;
  const closedScene = structuredClone(prepared.scene);
  closedScene.logicalPassages.find(({ id }) => id === doorId).open = false;
  const closedState = {
    ...state,
    sceneRevision: state.sceneRevision + 1,
    scene: encodeScene(closedScene, context),
  };
  reuseParticipantGeometry(closedState, state);
  const closed = await participantState({
    state: closedState,
    catalog: f.catalog,
    campaign: closedState.campaign,
    characterIds: [f.first],
    options: { observerTokenId: 'token-1', mapId: 'map-main' },
    images: [],
  });
  assert.ok(
    !(closed.state.publicScene.glimpses ?? [])
      .flatMap(({ actors }) => actors)
      .some(({ id }) => id === 'token-2')
  );
});

test('cyclic planned-room networks terminate and retain visible sightlines', async (t) => {
  const f = await fixture(t);
  const context = { ruleset: '2014', library: f.library };
  const original = decodeScene(f.state.scene, context);
  const creatures = original.creatures;
  original.creatures = [];
  original.view.focusTokenId = null;
  original.maps[0].terrain.heights = Array.from({ length: 5 }, () => Array(5).fill(0));
  delete original.maps[0].terrain.geometry;
  const size = 6;
  const areas = [];
  const connections = [];
  for (let z = 0; z < size; z++)
    for (let x = 0; x < size; x++) {
      const id = `room-${x}-${z}`;
      areas.push({
        id,
        floorId: 'floor',
        xFeet: x * 15,
        zFeet: z * 15,
        widthFeet: 10,
        depthFeet: 10,
      });
      if (x + 1 < size)
        connections.push({
          id: `east-${x}-${z}`,
          kind: 'passage',
          ends: [
            { areaId: id, side: 'east', offsetFeet: 0 },
            { areaId: `room-${x + 1}-${z}`, side: 'west', offsetFeet: 0 },
          ],
        });
      if (z + 1 < size)
        connections.push({
          id: `south-${x}-${z}`,
          kind: 'passage',
          ends: [
            { areaId: id, side: 'south', offsetFeet: 0 },
            { areaId: `room-${x}-${z + 1}`, side: 'north', offsetFeet: 0 },
          ],
        });
    }
  const prepared = prepareDungeonInteriorScene(
    original,
    context,
    { version: 1, floors: [{ id: 'floor', elevationFeet: 0 }], areas, connections },
    { mapId: 'map-main', seed: 42 }
  );
  Object.assign(creatures[0], {
    mapId: 'map-main',
    gridX: 0,
    gridY: 0,
    pose: { kind: 'ground', world: { x: 0.5, y: 0, z: 0.5 } },
  });
  Object.assign(creatures[1], {
    mapId: prepared.areas.find(({ areaId }) => areaId === `room-${size - 1}-0`).mapId,
    gridX: 1,
    gridY: 0,
    pose: { kind: 'ground', world: { x: 1.5, y: 0, z: 0.5 } },
  });
  prepared.scene.creatures = creatures;
  const state = { ...f.state, scene: encodeScene(prepared.scene, context) };
  const started = performance.now();
  const projection = await participantState({
    state,
    catalog: f.catalog,
    campaign: state.campaign,
    characterIds: [f.first],
    options: { observerTokenId: 'token-1', mapId: 'map-main' },
    images: [],
  });
  const elapsed = performance.now() - started;
  const glimpses = projection.state.publicScene.glimpses;
  t.diagnostic(
    JSON.stringify({ rooms: areas.length, glimpses: glimpses.length, projectionMs: elapsed })
  );
  assert.ok(glimpses.flatMap(({ actors }) => actors).some(({ id }) => id === 'token-2'));
});

for (const stage of ['presentation', 'snapshot'])
  test(
    `a pending scoped ${stage} does not hold another current native observer behind it`,
    { timeout: 10000 },
    async (t) => {
      const f = await fixture(t);
      const sessionId = randomUUID();
      const access = {
        version: 1,
        uid: 'native-observation-owner',
        campaignId: f.campaign.id,
        role: 'owner',
        seatId: null,
        accessGeneration: 0,
      };
      const delayed = { uid: access.uid };
      const current = { uid: access.uid };
      const entered = Promise.withResolvers();
      const release = Promise.withResolvers();
      t.after(() => release.resolve());
      let head = { version: 1, generation: 1 };
      let notifyHead;
      const idleWatch = () => () => {};
      const reference = {
        onSnapshot(listener) {
          notifyHead = listener;
          return () => {
            notifyHead = null;
          };
        },
        collection: () => ({ onSnapshot: idleWatch, doc: () => ({ onSnapshot: idleWatch }) }),
      };
      const changes = new ParticipantChanges({
        firestore: { collection: () => ({ doc: () => reference }) },
        _accessExpectation: (scope) => scope,
        getLiveAccess: async () => ({ participant: { access } }),
        _loadSnapshot: async () => f.state,
        async _ownerWorldSnapshot(principal, id, command, scope, load) {
          const captured = head;
          await yieldToIO();
          if (stage === 'snapshot' && captured.generation > 1 && principal === delayed) {
            entered.resolve();
            await release.promise;
          }
          return {
            version: 1,
            access,
            sessionId,
            generation: captured.generation,
            origin: null,
            state: await load(captured),
          };
        },
        _participantCommittedChanges: async (principal, id, command, scope, afterGeneration) => ({
          headGeneration: head.generation,
          resync: afterGeneration < head.generation - 1,
        }),
        async _ownerWorldPresentations(principal, id, command, scope, previous, next) {
          if (stage === 'presentation' && principal === delayed) {
            entered.resolve();
            await release.promise;
          }
          if (head.generation !== next.generation)
            throw new CloudError(409, 'participant-state-changed', 'The live world advanced');
          return [];
        },
      });
      const observe = (principal) => {
        const events = [];
        const errors = [];
        const failed = Promise.withResolvers();
        const advanced = new Map([2, 3].map((generation) => [generation, Promise.withResolvers()]));
        const subscription = changes.subscribe(
          principal,
          f.campaign.id,
          { sessionId, observerTokenId: null, mapId: null, assetKey: null },
          access,
          {
            onEvent(event) {
              events.push(event);
              const generation = event.delta?.generation ?? event.checkpoint?.generation;
              advanced.get(generation)?.resolve(event);
            },
            onError(error) {
              errors.push(error.code);
              failed.resolve(error.code);
            },
          },
          true
        );
        t.after(() => subscription.close());
        return { events, errors, failed, advanced, subscription };
      };
      const slow = observe(delayed);
      await slow.subscription.ready;
      const ready = observe(current);
      await ready.subscription.ready;
      const failOnObserverError = (observer) =>
        observer.failed.promise.then((code) => {
          throw new Error(`Unexpected observer error: ${code}`);
        });
      head = { version: 1, generation: 2, presentationRef: {} };
      notifyHead({ data: () => head });
      await Promise.race([entered.promise, failOnObserverError(slow), failOnObserverError(ready)]);
      try {
        const delivered = await Promise.race([
          ready.advanced.get(2).promise.then(() => true),
          yieldToIO().then(() => false),
        ]);
        assert.deepEqual(ready.errors, []);
        assert.equal(delivered, true, 'An independently authorized observer must advance now');
        assert.equal(slow.events.length, 1, 'The unconfirmed observer must still wait');
        head = { version: 1, generation: 3, presentationRef: {} };
        notifyHead({ data: () => head });
        const continued = await Promise.race([
          ready.advanced.get(3).promise.then((event) => event.kind),
          yieldToIO().then(() => null),
        ]);
        assert.equal(
          continued,
          'owner-delta',
          'Later commands must keep flowing without inheriting the slow observer cursor'
        );
        assert.equal(slow.events.length, 1, 'The unconfirmed observer must still wait');
      } finally {
        release.resolve();
      }
      assert.equal(
        (await Promise.race([slow.advanced.get(3).promise, failOnObserverError(slow)])).kind,
        'owner-resync'
      );
      assert.equal((await ready.advanced.get(2).promise).delta.generation, 2);
      assert.equal((await ready.advanced.get(3).promise).delta.generation, 3);
      assert.deepEqual(slow.errors, []);
      head = { version: 1, generation: 2 };
      notifyHead({ data: () => head });
      assert.deepEqual(
        await Promise.race([
          Promise.all([slow.failed.promise, ready.failed.promise]),
          yieldToIO().then(() => null),
        ]),
        ['invalid-change-history', 'invalid-change-history'],
        'An actually backwards head must fail, not retry forever as a superseded capture'
      );
    }
  );

test('a reused capture refreshes native geometry and sheets when its canonical contents change', async (t) => {
  const f = await fixture(t);
  const initial = await f.project([f.first, f.second], 'token-1');
  await f.library.edit(f.first, { name: 'Renamed observer', notes: 'UPDATED PRIVATE SHEET' });
  const scene = JSON.parse(f.state.scene);
  scene.maps[0].terrain.geometry.volumes = [];
  scene.creatures[0].name = 'Renamed observer';
  await f.store.commitScene(f.campaign.id, {
    ruleset: '2014',
    revision: f.state.sceneRevision,
    charactersRevision: f.library.revision,
    scene: encodeScene(scene, { ruleset: '2014', library: f.library }),
  });
  Object.assign(f.state, await f.store.readCharacters(f.campaign.id));
  const changed = await f.project(
    [f.first, f.second],
    'token-1',
    initial.state.publicScene.assetKey
  );
  assert.deepEqual(
    changed.state.publicScene.actors.map(({ id }) => id),
    ['token-1', 'token-2']
  );
  assert.deepEqual(
    changed.state.gameplay.ownedTokens.map(({ tokenId }) => tokenId),
    ['token-1', 'token-2']
  );
  assert.notEqual(changed.state.publicScene.assetKey, initial.state.publicScene.assetKey);
  assert.notEqual(changed.state.publicScene.assets, null);
  assert.ok(JSON.stringify(changed.state.records).includes('UPDATED PRIVATE SHEET'));
  assert.ok(!JSON.stringify(changed.state.records).includes('FIRST PRIVATE SHEET'));
});

test('successive actor checkpoints reuse immutable artwork without hiding current poses or location metadata', async (t) => {
  const f = await fixture(t);
  const scene = JSON.parse(f.state.scene);
  scene.locations = [{ id: 'location-main', name: 'Initial region' }];
  for (const map of scene.maps) map.locationId = 'location-main';
  const initialState = {
    ...f.state,
    scene: encodeScene(scene, { ruleset: '2014', library: f.library }),
  };
  const project = (state, assetKey = null) =>
    participantState({
      state,
      catalog: f.catalog,
      campaign: state.campaign,
      characterIds: [f.first],
      options: { observerTokenId: 'token-1', mapId: 'map-main', assetKey },
      images: [],
    });
  const initial = await project(initialState);
  scene.creatures[0].pose.world.x += 0.1;
  const movedState = {
    ...initialState,
    sceneRevision: initialState.sceneRevision + 1,
    scene: encodeScene(scene, { ruleset: '2014', library: f.library }),
  };
  reuseParticipantGeometry(movedState, initialState);
  const moved = await project(movedState, initial.state.publicScene.assetKey);
  assert.equal(moved.assets, initial.assets);
  assert.equal(moved.state.publicScene.assets, null);
  assert.notDeepEqual(moved.state.publicScene.actors, initial.state.publicScene.actors);
  assert.ok(!JSON.stringify(moved).includes('SECOND PRIVATE SHEET'));
  scene.locations[0].name = 'Updated region';
  const renamedState = {
    ...movedState,
    sceneRevision: movedState.sceneRevision + 1,
    scene: encodeScene(scene, { ruleset: '2014', library: f.library }),
  };
  reuseParticipantGeometry(renamedState, movedState);
  const renamed = await project(renamedState, moved.state.publicScene.assetKey);
  assert.equal(renamed.assets.location.name, 'Updated region');
  assert.notEqual(renamed.state.publicScene.assetKey, moved.state.publicScene.assetKey);
  assert.notEqual(renamed.state.publicScene.assets, null);
});

test('shared motion geometry preserves per-observer visibility without changing the legacy projection', async (t) => {
  const f = await fixture(t);
  const first = await f.project([f.first], 'token-1');
  const second = await f.project([f.second], 'token-2');
  const { scene, library, world } = participantProjectionSource(
    f.state,
    f.catalog,
    f.state.campaign
  );
  const placement = sceneActorPlacement(scene, scene.creatures[0]);
  const from = structuredClone(placement);
  from.pose.world.x -= 0.1;
  const update = {
    commandId: 'scoped_motion_reuse',
    tokenId: 'token-1',
    kind: 'move',
    sceneRevision: f.state.sceneRevision,
    charactersRevision: f.state.revision,
    motion: { kind: 'walk', completed: true, from, route: [placement] },
  };
  const input = {
    root: path.resolve(__dirname, '..', '..'),
    scene,
    library,
    state: f.state,
    updates: [update],
    sinceSceneRevision: 0,
  };
  const legacy = await visibleMovementPresentations({ ...input, view: first.state });
  const shared = await visibleMovementPresentations({ ...input, world, view: first.state });
  assert.deepEqual(shared, legacy);
  assert.deepEqual(
    shared.map(({ commandId }) => commandId),
    [update.commandId]
  );
  assert.deepEqual(await visibleMovementPresentations({ ...input, world, view: second.state }), []);
});

test('logical passages refresh cached artwork while keeping separate observers and crossing routes private', async (t) => {
  const f = await fixture(t);
  const context = { ruleset: '2014', library: f.library };
  const original = decodeScene(f.state.scene, context);
  const world = CampaignWorld.fromScene(original, context);
  const main = world.getMap('map-main');
  world.addLocation({
    id: 'secret-depths',
    name: 'Secret depths',
    map: { ...main, id: 'secret-chamber', name: 'Secret chamber' },
  });
  const unlinked = world.save();
  unlinked.creatures[1].mapId = 'secret-chamber';
  const before = {
    ...f.state,
    scene: encodeScene(unlinked, context),
  };
  const project = (state, characterId, observerTokenId, mapId, assetKey = null) =>
    participantState({
      state,
      catalog: f.catalog,
      campaign: state.campaign,
      characterIds: [characterId],
      options: { observerTokenId, mapId, assetKey },
      images: [],
    });
  const beforeMain = await project(before, f.first, 'token-1', 'map-main');
  const beforeChamber = await project(before, f.second, 'token-2', 'secret-chamber');
  const linked = structuredClone(unlinked);
  linked.logicalPassages = [
    {
      version: 1,
      id: 'private-passage',
      kind: 'chamber',
      ends: [
        { mapId: 'map-main', side: 'east' },
        { mapId: 'secret-chamber', side: 'west' },
      ],
    },
  ];
  const changed = {
    ...before,
    sceneRevision: before.sceneRevision + 1,
    scene: encodeScene(linked, context),
  };
  reuseParticipantGeometry(changed, before);
  const afterMain = await project(
    changed,
    f.first,
    'token-1',
    'map-main',
    beforeMain.state.publicScene.assetKey
  );
  const afterChamber = await project(
    changed,
    f.second,
    'token-2',
    'secret-chamber',
    beforeChamber.state.publicScene.assetKey
  );
  for (const [beforeView, afterView, mapId, side, hidden] of [
    [beforeMain, afterMain, 'map-main', 'east', 'secret-chamber'],
    [beforeChamber, afterChamber, 'secret-chamber', 'west', 'map-main'],
  ]) {
    assert.notEqual(afterView.state.publicScene.assetKey, beforeView.state.publicScene.assetKey);
    assert.deepEqual(afterView.state.publicScene.assets.logicalPassages, [
      { id: 'private-passage', mapId, side },
    ]);
    assert.ok(!JSON.stringify(afterView.state).includes(hidden));
  }

  const from = sceneActorPlacement(linked, linked.creatures[0]);
  linked.creatures[0].mapId = 'secret-chamber';
  linked.creatures[0].gridX = 0;
  linked.creatures[0].gridY = 2;
  linked.creatures[0].pose.world = { x: 0.5, y: 0, z: 2.5 };
  linked.creatures[1].mapId = 'map-main';
  const placement = sceneActorPlacement(linked, linked.creatures[0]);
  const moved = {
    ...changed,
    sceneRevision: changed.sceneRevision + 1,
    scene: encodeScene(linked, context),
  };
  reuseParticipantGeometry(moved, changed);
  const owner = await project(moved, f.first, 'token-1', 'secret-chamber');
  const other = await project(moved, f.second, 'token-2', 'map-main');
  const source = participantProjectionSource(moved, f.catalog, moved.campaign);
  const updates = [
    {
      commandId: 'private_crossing',
      tokenId: 'token-1',
      kind: 'move',
      sceneRevision: moved.sceneRevision,
      charactersRevision: moved.revision,
      motion: { kind: 'walk', completed: true, from, route: [placement] },
    },
  ];
  const input = {
    root: path.resolve(__dirname, '..', '..'),
    scene: source.scene,
    library: source.library,
    world: source.world,
    state: moved,
    updates,
    sinceSceneRevision: changed.sceneRevision,
  };
  assert.deepEqual(await visibleMovementPresentations({ ...input, view: owner.state }), []);
  assert.deepEqual(await visibleMovementPresentations({ ...input, view: other.state }), []);
  assert.ok(!JSON.stringify(owner.state.publicScene).includes('map-main'));
  assert.ok(!JSON.stringify(other.state.publicScene).includes('secret-chamber'));
});

test('certified public terrain is deeply immutable without trusting merely frozen or previously valid inputs', async (t) => {
  const f = await fixture(t);
  const projected = await f.project([f.first], 'token-1');
  const source = structuredClone(projected.assets);
  const sealed = sealPlayerAssets(Object.freeze(source));
  assert.throws(
    () => Object.defineProperty(sealed.maps[0].terrain.heights[0], '0', { value: 999 }),
    TypeError
  );
  assert.equal(validatePlayerAssets(sealed), sealed);
  const mutable = structuredClone(projected.assets);
  validatePlayerAssets(mutable);
  mutable.maps[0].terrain.geometry.privateBlueprints = [];
  assert.throws(
    () => validatePlayerAssets(mutable),
    (error) => error.code === 'invalid-player-state'
  );
  assert.throws(
    () => sealPlayerAssets(mutable),
    (error) => error.code === 'invalid-player-state'
  );
  delete mutable.maps[0].terrain.geometry.privateBlueprints;
  assert.equal(validatePlayerAssets(sealPlayerAssets(mutable)), mutable);
});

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
