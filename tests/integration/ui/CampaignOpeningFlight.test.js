import * as three from 'three';
import CampaignTraversalPopup from '../../../src/ui/campaigns/CampaignTraversalPopup.js';
import {
  addPointerView,
  clickFeature,
  createConnectedTravelBoard,
  disposeConnectedTravelBoard,
} from '../../helpers/connectedTravelBoard.js';
import { installHumanoidAssetFiles, stepHumanoid } from '../../helpers/humanoid-fixture.js';
import CampaignStore from '../../../src/campaigns/CampaignStore.js';
import CampaignCharacters from '../../../src/campaigns/CampaignCharacters.js';
import CampaignAutosave from '../../../src/campaigns/CampaignAutosave.js';
import { decodeScene } from '../../../src/campaigns/CampaignScene.js';
import { testIndexedDB } from '../../helpers/indexedDB.js';
import classic from '../../../assets/data/resources/srd-2014-5.1-seed.1.json';
import * as dice from '../../../src/systems/dice/dice.js';
import { createOpeningsTravelScene } from '../../../src/campaigns/examples/ConnectedOpeningsExample.js';
import { InteractionManager } from '../../../src/managers/InteractionManager.js';
import CampaignWorld from '../../../src/campaigns/CampaignWorld.js';
import { prepareDungeonInteriorScene } from '../../../src/campaigns/InteriorDungeonAssembly.js';
import { changeCampaignDoor } from '../../../src/campaigns/CampaignDoorActions.js';
import { sceneState } from '../../helpers/sceneState.js';
import { GameErrors } from '../../../src/utils/error/ErrorHandler.js';
import { installControlledFlightAnimations } from '../../helpers/controlledFlightAnimations.js';

let restoreFiles;
beforeAll(() => {
  restoreFiles = installHumanoidAssetFiles();
});
afterAll(() => restoreFiles());
const realRoll = dice.rollDiceExpression;
let diceSpy;
beforeEach(() => {
  diceSpy = jest
    .spyOn(dice, 'rollDiceExpression')
    .mockImplementation((request) => realRoll(request, { random: () => 0.5 }));
});
afterEach(() => diceSpy.mockRestore());

async function advanceUntil(gm, actor, complete) {
  const adapter = gm.token3DAdapter;
  for (let frame = 0; frame < 1200 && !complete(); frame++) {
    if (!gm.campaignViewBusy || gm.campaignFallSettling)
      stepHumanoid({ adapter, token: actor, mesh: adapter.getTokenVisual(actor) }, 1 / 60);
    gm.advanceFrame();
    await Promise.resolve();
    if (frame % 30 === 0) await new Promise((resolve) => setTimeout(resolve, 0));
  }
  gm.advanceFrame();
  expect(complete()).toBe(true);
}

async function finishMotion(gm, actor) {
  const adapter = gm.token3DAdapter;
  await advanceUntil(gm, actor, () => !adapter.isMovementInProgress(actor) && !gm.campaignViewBusy);
  expect(adapter.isMovementInProgress(actor)).toBe(false);
  expect(gm.campaignViewBusy).not.toBe(true);
}

test('a failed physical hatch save leaves the closed hatch intact and can be retried', async () => {
  const store = new CampaignStore({
    indexedDB: testIndexedDB(),
    packs: [{ id: 'srd-2014', ruleset: '2014', version: '5.1', core: true }],
  });
  const catalog = {
    ...classic,
    entries: classic.entries.map((entry) => ({ ...entry, sourcePack: 'srd-2014' })),
    enabledEntryIds: classic.entries.map((entry) => entry.id),
  };
  let gm;
  try {
    const campaign = await store.create({ name: 'Hatch save retry', ruleset: '2014' });
    const library = await CampaignCharacters.open({ store, campaignId: campaign.id, catalog });
    const original = sceneState();
    original.creatures = [];
    original.terrain.heights = original.terrain.heights.map((row) => row.map(() => 0));
    const context = { ruleset: '2014', library };
    const plan = {
      version: 1,
      floors: [
        { id: 'lower', elevationFeet: 0 },
        { id: 'upper', elevationFeet: 10 },
      ],
      areas: ['lower', 'upper'].map((floorId) => ({
        id: floorId,
        floorId,
        xFeet: 0,
        zFeet: 0,
        widthFeet: 15,
        depthFeet: 15,
      })),
      connections: [
        {
          id: 'hatch',
          kind: 'trap-door',
          ends: ['lower', 'upper'].map((areaId) => ({ areaId, xFeet: 5, zFeet: 5 })),
        },
      ],
    };
    const prepared = prepareDungeonInteriorScene(
      CampaignWorld.fromScene(original, context).save(),
      context,
      plan,
      {
        mapId: 'map-main',
        seed: 42,
      }
    );
    const upperId = prepared.areas[1].mapId;
    const hatchId = prepared.connections[0].passageId;
    prepared.scene.view.mapId = upperId;
    gm = await createConnectedTravelBoard({ library, scene: prepared.scene });
    const autosave = new CampaignAutosave({
      gameManager: gm,
      library,
      combat: gm.characterServices.combat,
    });
    await autosave.start();
    await autosave.flush();
    const terrain = gm.campaignWorld.getMap(upperId).terrain.geometry;
    const commit = jest
      .spyOn(store, 'commitScene')
      .mockRejectedValueOnce(new Error('Hatch save failed'));
    try {
      await expect(changeCampaignDoor(gm, hatchId, { open: true })).rejects.toThrow(
        'Hatch save failed'
      );
      expect(gm.campaignWorld.getLogicalPassages()[0].open).toBe(false);
      expect(gm.campaignWorld.getInteriorHatches()[0].open).toBe(false);
      expect(gm.campaignWorld.getMap(upperId).terrain.geometry).toEqual(terrain);
      const before = await CampaignCharacters.open({ store, campaignId: campaign.id, catalog });
      expect(
        decodeScene(before.savedScene, { ruleset: '2014', library: before }).logicalPassages[0].open
      ).toBe(false);
      await changeCampaignDoor(gm, hatchId, { open: true });
      expect(gm.campaignWorld.getInteriorHatches()[0].open).toBe(true);
      const after = await CampaignCharacters.open({ store, campaignId: campaign.id, catalog });
      expect(
        decodeScene(after.savedScene, { ruleset: '2014', library: after }).logicalPassages[0].open
      ).toBe(true);
      expect(gm.campaignWorld.getMap(upperId).terrain.geometry).toEqual(terrain);
    } finally {
      commit.mockRestore();
    }
  } finally {
    if (gm) disposeConnectedTravelBoard(gm);
    store.close();
  }
}, 60000);

test('a rejected wall-catch save keeps a valid source hold and retries damage plus the caught grip atomically', async () => {
  const store = new CampaignStore({
    indexedDB: testIndexedDB(),
    packs: [{ id: 'srd-2014', ruleset: '2014', version: '5.1', core: true }],
  });
  const catalog = {
    ...classic,
    entries: classic.entries.map((entry) => ({ ...entry, sourcePack: 'srd-2014' })),
    enabledEntryIds: classic.entries.map((entry) => entry.id),
  };
  let gm;
  try {
    const campaign = await store.create({ name: 'Persistent gap catch', ruleset: '2014' });
    const library = await CampaignCharacters.open({ store, campaignId: campaign.id, catalog });
    gm = await createConnectedTravelBoard({ library, sceneFactory: createOpeningsTravelScene });
    const actor = gm.placedTokens[0];
    for (const npc of [...gm.placedTokens].slice(1)) gm.tokenManager.removeToken(npc);
    delete gm.__threeTestDouble;
    const adapter = gm.token3DAdapter;
    adapter.releaseTokenVisual(actor);
    await adapter.onTokenAdded(actor);
    await actor.__threeMeshPromise;
    await library.edit(actor.characterSheetId, { hp: { max: 40, current: 40 } });
    gm.terrainEngine.geometry.carve({
      id: 'persistent-catch-gap',
      bounds: { min: { x: 54.5, y: 10, z: 26 }, max: { x: 56.5, y: 20, z: 27.5 } },
    });
    const world = { x: 10.8, y: 4, z: 5.4 };
    const grip = gm.campaignWorld.openingSurfaceGrip('map-main', world, 'high-window', {
      mapId: 'map-main',
      geometry: gm.terrainEngine.geometry,
    });
    await adapter.restoreStablePlacement(actor, {
      gridX: 10,
      gridY: 5,
      facingAngle: 0,
      pose: { kind: 'grip', world, grip },
    });
    const session = gm.characterServices.combat;
    gm.campaignView.showMap('upper-floor');
    await adapter.setSelectedToken(actor);
    expect(gm.campaignView.focusTokenId).toBe(actor.id);
    const autosave = new CampaignAutosave({ gameManager: gm, library, combat: session });
    await autosave.start();
    session.startTurn(actor);
    await autosave.flush();
    const commit = jest
      .spyOn(store, 'commitCharacters')
      .mockRejectedValueOnce(new Error('Catch storage unavailable'));
    const climb = adapter.requestClimbToSurface(
      actor,
      {
        point: { x: 11, y: 2, z: 5.4 },
        normal: { x: -1, y: 0, z: 0 },
      },
      { confirmGapDrops: true }
    );
    // Physical climbing stops just inside the last supported edge before the gap.
    expect(climb.cost).toBeCloseTo(10, 4);
    const retry = () =>
      [...document.querySelectorAll('[role="dialog"] button')].find(
        (button) => button.textContent === 'Retry fall resolution'
      );
    await advanceUntil(gm, actor, () => !!retry());
    expect(retry().closest('[role="dialog"]').textContent).toContain('Catch storage unavailable');
    const paused = await CampaignCharacters.open({ store, campaignId: campaign.id, catalog });
    const safe = decodeScene(paused.savedScene, { ruleset: '2014', library: paused });
    expect(safe.creatures[0].pose.kind).toBe('grip');
    expect(safe.creatures[0].pose.world.y).toBeGreaterThanOrEqual(3);
    expect(paused.get(actor.characterSheetId).hp.current).toBe(40);
    retry().click();
    await finishMotion(gm, actor);
    await autosave.flush();
    const reopened = await CampaignCharacters.open({ store, campaignId: campaign.id, catalog });
    const saved = decodeScene(reopened.savedScene, { ruleset: '2014', library: reopened });
    expect(saved.creatures[0].pose.kind).toBe('grip');
    expect(saved.creatures[0].pose.world.y).toBeCloseTo(1);
    expect(reopened.get(actor.characterSheetId)).toMatchObject({
      hp: { current: 36 },
      conditions: [],
      lastFall: { damage: 4, prone: false },
    });
    expect(session.status(actor).movement.spent).toBeCloseTo(climb.cost, 6);
    expect(diceSpy).toHaveBeenCalledTimes(1);
    expect(commit).toHaveBeenCalledTimes(2);
  } finally {
    if (gm) disposeConnectedTravelBoard(gm);
    store.close();
  }
}, 60000);

test.each([
  ['successful save', false],
  ['retry after a rejected landing save', true],
])(
  'dropping through an upper-floor hole commits damage and the actual lower-map landing together: %s',
  async (_label, failFirstSave) => {
    const store = new CampaignStore({
      indexedDB: testIndexedDB(),
      packs: [{ id: 'srd-2014', ruleset: '2014', version: '5.1', core: true }],
    });
    const catalog = {
      ...classic,
      entries: classic.entries.map((entry) => ({ ...entry, sourcePack: 'srd-2014' })),
      enabledEntryIds: classic.entries.map((entry) => entry.id),
    };
    let gm;
    try {
      const campaign = await store.create({ name: 'Physical cross-floor fall', ruleset: '2014' });
      const library = await CampaignCharacters.open({ store, campaignId: campaign.id, catalog });
      gm = await createConnectedTravelBoard({
        library,
        mapId: 'upper-floor',
        position: { x: 6.5, y: 0, z: 4.5 },
      });
      const actor = gm.placedTokens[0];
      for (const npc of [...gm.placedTokens].slice(1)) gm.tokenManager.removeToken(npc);
      delete gm.__threeTestDouble;
      const adapter = gm.token3DAdapter;
      adapter.releaseTokenVisual(actor);
      await adapter.onTokenAdded(actor);
      await actor.__threeMeshPromise;
      await library.edit(actor.characterSheetId, {
        hp: { max: 40, current: 40 },
        fallTraits: { flySpeed: 60 },
      });
      await adapter.restoreStablePlacement(actor, {
        gridX: 6,
        gridY: 8,
        facingAngle: 0,
        pose: { kind: 'flight', world: { x: 6.5, y: 0.4, z: 8.5 } },
      });
      const session = gm.characterServices.combat;
      const autosave = new CampaignAutosave({ gameManager: gm, library, combat: session });
      await autosave.start();
      session.startTurn(actor);
      const turn = session.turn;
      await autosave.flush();
      const commit = failFirstSave
        ? jest
            .spyOn(store, 'commitCharacters')
            .mockRejectedValueOnce(new Error('Landing storage full'))
        : null;
      await adapter.applyFlightCommand(actor, 'drop');
      if (failFirstSave) {
        const retryButton = () =>
          [...document.querySelectorAll('[role="dialog"] button')].find(
            (button) => button.textContent === 'Retry fall resolution'
          );
        await advanceUntil(gm, actor, () => !!retryButton());
        expect(retryButton().closest('[role="dialog"]').textContent).toContain(
          'Landing storage full'
        );
        expect(actor.mapId).toBe('upper-floor');
        expect(library.get(actor.characterSheetId).hp.current).toBe(40);
        const paused = await CampaignCharacters.open({ store, campaignId: campaign.id, catalog });
        const checkpoint = decodeScene(paused.savedScene, { ruleset: '2014', library: paused });
        expect(checkpoint.creatures[0]).toMatchObject({
          mapId: 'upper-floor',
          pose: { kind: 'flight', world: { y: 0.4 } },
        });
        expect(paused.get(actor.characterSheetId).hp.current).toBe(40);
        retryButton().click();
      }
      await finishMotion(gm, actor);
      if (commit) expect(commit).toHaveBeenCalledTimes(2);
      expect(diceSpy).toHaveBeenCalledTimes(1);
      expect(actor.mapId).toBe('ground-floor');
      expect(actor.world).toEqual({ x: 6.5, y: 0, z: 8.5 });
      expect(gm.campaignMapId).toBe('ground-floor');
      expect(session.turn).toBe(turn);
      expect(session.status(actor).movement.spent).toBe(0);
      expect(library.get(actor.characterSheetId)).toMatchObject({
        hp: { current: 36 },
        conditions: ['prone'],
        lastFall: { distanceFeet: 12, damage: 4 },
      });
      await autosave.flush();
      const reopened = await CampaignCharacters.open({ store, campaignId: campaign.id, catalog });
      const saved = decodeScene(reopened.savedScene, { ruleset: '2014', library: reopened });
      expect(saved.creatures[0].mapId).toBe('ground-floor');
      expect(saved.creatures[0].pose.kind).toBe('ground');
      expect(saved.view.mapId).toBe('ground-floor');
      expect(saved.view.focusTokenId).toBe(actor.id);
      expect(reopened.get(actor.characterSheetId).hp.current).toBe(36);
      expect(session.history(actor)).toHaveLength(1);
    } finally {
      if (gm) disposeConnectedTravelBoard(gm);
      store.close();
    }
  },
  60000
);

async function createOffsetShaftFixture(landing, { realRig = false } = {}) {
  const hatch = landing.startsWith('hatch');
  const occupied =
    landing === 'occupied' || landing === 'controlled occupied' || landing === 'hatch occupied';
  const narrow = landing === 'narrow';
  const hasBlocker =
    occupied ||
    landing === 'occupied during fall' ||
    landing === 'hatch occupied during fall' ||
    landing === 'controlled interrupted';
  const shaftX = narrow ? 0 : 5;
  const gridX = narrow ? 0 : 1;
  const store = new CampaignStore({
    indexedDB: testIndexedDB(),
    packs: [{ id: 'srd-2014', ruleset: '2014', version: '5.1', core: true }],
  });
  const catalog = {
    ...classic,
    entries: classic.entries.map((entry) => ({ ...entry, sourcePack: 'srd-2014' })),
    enabledEntryIds: classic.entries.map((entry) => entry.id),
  };
  let gm;

  try {
    const campaign = await store.create({ name: 'Offset shaft fall', ruleset: '2014' });
    const library = await CampaignCharacters.open({ store, campaignId: campaign.id, catalog });
    const characterId = await library.create('Shaft flyer');
    await library.edit(characterId, {
      hp: { max: 40, current: 40 },
      fallTraits: { flySpeed: 60 },
    });
    const blockerId = hasBlocker ? await library.create('Shaft blocker') : null;
    const original = sceneState({ characterId, name: 'Shaft flyer' });
    original.terrain.heights = original.terrain.heights.map((row) => row.map(() => 0));
    const context = { ruleset: '2014', library };
    const input = CampaignWorld.fromScene(original, context).save();
    const creature = input.creatures.pop();
    input.view.focusTokenId = null;
    const plan = {
      version: 1,
      floors: [
        { id: 'lower', elevationFeet: 0 },
        { id: 'upper', elevationFeet: 10 },
      ],
      areas: [
        {
          id: 'a',
          floorId: 'lower',
          xFeet: 0,
          zFeet: 0,
          widthFeet: narrow ? 5 : 15,
          depthFeet: 15,
        },
        {
          id: 'b',
          floorId: 'upper',
          xFeet: 0,
          zFeet: 0,
          widthFeet: narrow ? 5 : 15,
          depthFeet: 15,
        },
      ],
      connections: [
        {
          id: 'shaft',
          kind: hatch ? 'trap-door' : 'rope',
          ends: [
            { areaId: 'a', xFeet: shaftX, zFeet: 5 },
            { areaId: 'b', xFeet: shaftX, zFeet: 5 },
          ],
        },
      ],
    };
    const prepared = prepareDungeonInteriorScene(input, context, plan, {
      mapId: 'map-main',
      seed: 42,
    });
    expect(prepared.scene.interiorLayouts[0].connectorFixtureVersion).toBe(4);
    const lowerId = prepared.areas[0].mapId;
    const upperId = prepared.areas[1].mapId;
    const lower = prepared.scene.maps.find(({ id }) => id === lowerId);
    lower.originFeet.x += 50;
    lower.originFeet.z += 30;
    const upper = prepared.scene.maps.find(({ id }) => id === upperId);
    const hole = upper.terrain.geometry.volumes.find(({ throughTerrain }) => throughTerrain);
    const x = (hole.bounds.min.x + hole.bounds.max.x) / 10;
    const z = (hole.bounds.min.z + hole.bounds.max.z) / 10;
    Object.assign(creature, {
      mapId: upperId,
      gridX,
      gridY: 1,
      pose: { kind: 'ground', world: { x: gridX + 0.5, y: 0, z: 1.5 } },
    });
    prepared.scene.creatures.push(creature);
    if (hasBlocker) {
      prepared.scene.creatures.push({
        ...creature,
        id: 'token-2',
        instanceNumber: 2,
        characterId: blockerId,
        name: 'Shaft blocker',
        mapId: hatch ? upperId : lowerId,
        gridX: occupied ? 1 : 2,
        gridY: occupied ? 1 : 2,
        pose: {
          kind: 'ground',
          world: occupied ? { x, y: 0, z } : { x: 2.5, y: 0, z: 2.5 },
        },
      });
      prepared.scene.tokenCounters = { nextId: 2, types: [[creature.type, 2]] };
    }
    prepared.scene.view.mapId = upperId;
    prepared.scene.view.focusTokenId = landing === 'controlled unfocused' ? null : creature.id;
    prepared.scene.view.camera.target = { x, y: 1, z };
    gm = await createConnectedTravelBoard({ library, scene: prepared.scene });
    if (landing === 'hatch clear (grid)') gm.campaignWorld.setWalkingMetric('grid');
    const actor = gm.placedTokens[0];

    const adapter = gm.token3DAdapter;
    if (realRig) {
      delete gm.__threeTestDouble;
      adapter.releaseTokenVisual(actor);
      await adapter.onTokenAdded(actor);
      await actor.__threeMeshPromise;
    } else installControlledFlightAnimations(adapter, actor);
    await adapter.restoreStablePlacement(actor, {
      gridX,
      gridY: 1,
      facingAngle: 0,
      pose: { kind: 'flight', world: { x, y: 1, z } },
    });
    const session = gm.characterServices.combat;
    const autosave = new CampaignAutosave({ gameManager: gm, library, combat: session });
    await autosave.start();
    if (landing !== 'controlled free roam') session.startTurn(actor);
    await autosave.flush();

    const ground = adapter.getTokenGroundPosition(actor);
    expect(ground.x).toBeCloseTo(x);
    expect(ground.y).toBeCloseTo(hatch ? 0 : -2);
    expect(ground.z).toBeCloseTo(z);
    return {
      gm,
      actor,
      adapter,
      session,
      autosave,
      store,
      catalog,
      campaign,
      library,
      characterId,
      prepared,
      upperId,
      lowerId,
      x,
      z,
      hatch,
      hasBlocker,
      dispose() {
        if (gm) disposeConnectedTravelBoard(gm);
        store.close();
      },
    };
  } catch (error) {
    if (gm) disposeConnectedTravelBoard(gm);
    store.close();
    throw error;
  }
}
test.each(['occupied', 'hatch occupied', 'controlled occupied', 'controlled scenery'])(
  'an offset shaft refuses a %s command without spending movement or replacing the actor',
  async (landing) => {
    const fixture = await createOffsetShaftFixture(landing);
    const { gm, actor, adapter, session, upperId, library, characterId } = fixture;
    const feet = 15;
    try {
      if (landing === 'controlled scenery') {
        const previous = gm.terrainManager;
        gm.terrainManager = {
          ...previous,
          placeables: new Map([['1,1', [{ placeableType: 'plant', modelKey: 'tree-oak' }]]]),
        };
        try {
          expect(adapter.getFlightCommandAvailability(actor, 'lower', feet).allowed).toBe(false);
          expect(adapter.getFlightCommandAvailability(actor, 'drop').allowed).toBe(false);
          await expect(adapter.applyFlightCommand(actor, 'lower', feet)).rejects.toThrow(/clear/i);
          expect(actor.mapId).toBe(upperId);
          expect(session.status(actor).movement.spent).toBe(0);
        } finally {
          gm.terrainManager = previous;
        }
      } else if (landing === 'controlled occupied') {
        expect(adapter.getFlightCommandAvailability(actor, 'lower', feet)).toMatchObject({
          allowed: false,
          reason: expect.stringMatching(/landing/i),
        });
        await expect(adapter.applyFlightCommand(actor, 'lower', feet)).rejects.toThrow(/landing/i);
        expect(actor.mapId).toBe(upperId);
        expect(session.status(actor).movement.spent).toBe(0);
      } else {
        expect(adapter.getFlightCommandAvailability(actor, 'drop').allowed).toBe(false);
        await expect(adapter.applyFlightCommand(actor, 'drop')).rejects.toThrow(/landing/i);
        expect(actor.mapId).toBe(upperId);
        expect(library.get(characterId).hp.current).toBe(40);
      }
    } finally {
      fixture.dispose();
    }
  },
  60000
);
test.each([
  'controlled descent',
  'controlled partial descent',
  'controlled ascent',
  'controlled interrupted',
  'controlled save failure',
  'controlled view failure',
  'controlled free roam',
  'controlled unfocused',
])(
  'controlled offset-shaft flight preserves the %s transaction and reopened state',
  async (landing) => {
    const fixture = await createOffsetShaftFixture(landing, {
      realRig: ['controlled descent', 'controlled ascent', 'controlled interrupted'].includes(
        landing
      ),
    });
    const {
      gm,
      actor,
      adapter,
      session,
      autosave,
      store,
      catalog,
      campaign,
      library,
      characterId,
      upperId,
      lowerId,
      x,
      z,
      hatch,
    } = fixture;
    const ascent = landing === 'controlled ascent';
    const partial = landing === 'controlled partial descent' || ascent;
    const fails = landing === 'controlled save failure';
    const viewFailure = landing === 'controlled view failure';
    const interrupted = landing === 'controlled interrupted';
    const free = landing === 'controlled free roam';
    const unfocused = landing === 'controlled unfocused';
    const feet = partial ? 10 : 15;
    try {
      const errors =
        fails || interrupted || viewFailure ? jest.spyOn(GameErrors, 'gameState') : null;
      const commit = fails
        ? jest.spyOn(store, 'commitScene').mockRejectedValueOnce(new Error('Landing save failed'))
        : null;
      const projection = viewFailure
        ? jest
            .spyOn(adapter, 'syncMapProjections')
            .mockRejectedValueOnce(new Error('Landing view failed'))
        : null;
      try {
        expect(adapter.getFlightCommandAvailability(actor, 'lower', feet)).toMatchObject({
          allowed: true,
          cost: feet,
        });
        await adapter.applyFlightCommand(actor, 'lower', feet);
        if (interrupted) {
          const blocker = gm.placedTokens.find(({ id }) => id === 'token-2');
          Object.assign(blocker, { gridX: 1, gridY: 1, world: { x, y: 0, z } });
        }
        await finishMotion(gm, actor);
        if (viewFailure) {
          expect(gm.campaignMapFailure.message).toMatch(/landing was committed/i);
          expect(actor.mapId).toBe(hatch ? upperId : lowerId);
          expect(session.status(actor).movement.spent).toBe(15);
          expect(errors.mock.calls.some(([error]) => error === gm.campaignMapFailure)).toBe(true);
          const reopened = await CampaignCharacters.open({
            store,
            campaignId: campaign.id,
            catalog,
          });
          const saved = decodeScene(reopened.savedScene, {
            ruleset: '2014',
            library: reopened,
          });
          expect(saved.creatures[0]).toMatchObject({
            mapId: lowerId,
            pose: { kind: 'ground' },
          });
          expect(
            saved.combat.states.find(({ tokenId }) => tokenId === actor.id).movementSpent
          ).toBe(15);
        } else if (fails || interrupted) {
          expect(actor.mapId).toBe(upperId);
          expect(actor.world).toEqual({ x, y: 1, z });
          expect(session.status(actor).movement.spent).toBe(0);
          expect(
            errors.mock.calls.some(
              ([error]) =>
                error.message ===
                (fails ? 'Landing save failed' : 'The shaft descent is no longer clear')
            )
          ).toBe(true);
          const reopened = await CampaignCharacters.open({
            store,
            campaignId: campaign.id,
            catalog,
          });
          const saved = decodeScene(reopened.savedScene, {
            ruleset: '2014',
            library: reopened,
          });
          expect(saved.creatures[0]).toMatchObject({
            mapId: upperId,
            pose: { kind: 'flight', world: { x, y: 1, z } },
          });
        } else {
          if (partial) {
            expect(actor.mapId).toBe(upperId);
            expect(actor.world.y).toBeCloseTo(-1);
            expect(session.status(actor).movement.spent).toBe(10);
            await autosave.flush();
            const reopened = await CampaignCharacters.open({
              store,
              campaignId: campaign.id,
              catalog,
            });
            const saved = decodeScene(reopened.savedScene, {
              ruleset: '2014',
              library: reopened,
            });
            expect(saved.creatures[0]).toMatchObject({
              mapId: upperId,
              pose: { kind: 'flight', world: { y: -1 } },
            });
            await adapter.applyFlightCommand(actor, ascent ? 'raise' : 'lower', ascent ? 10 : 5);
            await finishMotion(gm, actor);
          }
          expect(actor.mapId).toBe(ascent ? upperId : lowerId);
          expect(actor.world.x).toBeCloseTo(x);
          expect(actor.world.y).toBeCloseTo(ascent ? 1 : 0);
          expect(actor.world.z).toBeCloseTo(z);
          expect(gm.campaignMapId).toBe(unfocused || ascent ? upperId : lowerId);
          expect(session.status(actor).movement.spent).toBe(free ? 0 : ascent ? 20 : 15);
          expect(library.get(characterId).hp.current).toBe(40);
          expect(diceSpy).not.toHaveBeenCalled();
          await autosave.flush();
          const reopened = await CampaignCharacters.open({
            store,
            campaignId: campaign.id,
            catalog,
          });
          const saved = decodeScene(reopened.savedScene, {
            ruleset: '2014',
            library: reopened,
          });
          expect(saved.creatures[0]).toMatchObject({
            mapId: ascent ? upperId : lowerId,
            pose: { kind: ascent ? 'flight' : 'ground' },
          });
          if (!free)
            expect(
              saved.combat.states.find(({ tokenId }) => tokenId === actor.id).movementSpent
            ).toBe(ascent ? 20 : 15);
        }
      } finally {
        commit?.mockRestore();
        projection?.mockRestore();
        errors?.mockRestore();
      }
    } finally {
      fixture.dispose();
    }
  },
  60000
);
test.each([
  'clear',
  'narrow',
  'occupied during fall',
  'hatch clear',
  'hatch clear (grid)',
  'hatch occupied during fall',
  'hatch opened during fall',
])(
  'a real animated offset-shaft drop preserves source frames and resolves a %s landing',
  async (landing) => {
    const fixture = await createOffsetShaftFixture(landing, { realRig: true });
    const {
      gm,
      actor,
      adapter,
      autosave,
      store,
      catalog,
      campaign,
      library,
      characterId,
      prepared,
      upperId,
      lowerId,
      x,
      z,
      hatch,
      hasBlocker,
    } = fixture;
    try {
      if (landing.startsWith('hatch clear')) {
        const expectClearAscent = (obstacles) => {
          expect(adapter.getFlightCommandAvailability(actor, 'raise', 5).allowed).toBe(true);
          if (landing === 'hatch clear (grid)')
            expect(adapter._campaignFlightObstacles.obstacles).toHaveLength(obstacles);
        };
        const canDescendThroughHatch = () =>
          adapter.getFlightCommandAvailability(actor, 'lower', 10).allowed;
        expectClearAscent(1);
        expect(canDescendThroughHatch()).toBe(false);
        adapter._updatePlannedMovements();
        const refresh = jest.spyOn(adapter, 'refreshMovementRange');
        const hatchId = prepared.connections[0].passageId;
        gm.campaignWorld.setDoorState(hatchId, { open: true });
        adapter._updatePlannedMovements();
        expect(refresh).toHaveBeenCalled();
        refresh.mockRestore();
        await adapter.restoreStablePlacement(actor, {
          gridX: 1,
          gridY: 1,
          facingAngle: 0,
          pose: { kind: 'flight', world: { x: 1.5, y: 1, z: 1.5 } },
        });
        expectClearAscent(0);
        await adapter.restoreStablePlacement(actor, {
          gridX: 1,
          gridY: 1,
          facingAngle: 0,
          pose: { kind: 'flight', world: { x, y: 1, z } },
        });
        expect(canDescendThroughHatch()).toBe(true);
        gm.campaignWorld.setDoorState(hatchId, { open: false });
        expectClearAscent(1);
        expect(canDescendThroughHatch()).toBe(false);
      }
      await adapter.applyFlightCommand(actor, 'drop');
      await advanceUntil(gm, actor, () => actor.world.y < 1);
      expect(actor.mapId).toBe(upperId);
      expect(actor.world.y).toBeGreaterThan(hatch ? 0 : -2);
      expect(library.get(characterId).hp.current).toBe(40);
      expect(diceSpy).not.toHaveBeenCalled();
      if (hasBlocker || landing === 'hatch opened during fall') {
        const blocker = gm.placedTokens.find(({ id }) => id === 'token-2');
        const hatchId = prepared.connections[0].passageId;
        if (blocker) Object.assign(blocker, { gridX: 1, gridY: 1, world: { x, y: 0, z } });
        else gm.campaignWorld.setDoorState(hatchId, { open: true });
        const retry = () =>
          [...document.querySelectorAll('[role="dialog"] button')].find(
            (button) => button.textContent === 'Retry fall resolution'
          );
        await advanceUntil(
          gm,
          actor,
          () => !!retry() || (!adapter.isMovementInProgress(actor) && !gm.campaignViewBusy)
        );
        expect(retry()).toBeDefined();
        expect(retry().closest('[role="dialog"]').textContent).toMatch(/landing|hatch/i);
        const paused = await CampaignCharacters.open({ store, campaignId: campaign.id, catalog });
        const checkpoint = decodeScene(paused.savedScene, { ruleset: '2014', library: paused });
        expect(checkpoint.creatures[0]).toMatchObject({
          mapId: upperId,
          pose: { kind: 'flight', world: { x, y: 1, z } },
        });
        expect(paused.get(characterId).hp.current).toBe(40);
        expect(diceSpy).not.toHaveBeenCalled();
        if (blocker)
          Object.assign(blocker, {
            gridX: 2,
            gridY: 2,
            world: { x: 2.5, y: 0, z: 2.5 },
          });
        else gm.campaignWorld.setDoorState(hatchId, { open: false });
        retry().click();
      }
      await finishMotion(gm, actor);
      expect(actor.mapId).toBe(hatch ? upperId : lowerId);
      expect(actor.flightActive).not.toBe(true);
      expect(actor.world.x).toBeCloseTo(x);
      expect(actor.world.y).toBeCloseTo(0);
      expect(actor.world.z).toBeCloseTo(z);
      expect(gm.campaignMapId).toBe(hatch ? upperId : lowerId);
      expect(library.get(characterId)).toMatchObject(
        hatch
          ? { hp: { current: 40 }, lastFall: { distanceFeet: 5, damage: 0 } }
          : { hp: { current: 36 }, lastFall: { distanceFeet: 15, damage: 4 } }
      );
      expect(diceSpy).toHaveBeenCalledTimes(hatch ? 0 : 1);
      await autosave.flush();
      const reopened = await CampaignCharacters.open({ store, campaignId: campaign.id, catalog });
      const saved = decodeScene(reopened.savedScene, { ruleset: '2014', library: reopened });
      expect(reopened.get(characterId).conditions).toEqual(hatch ? [] : ['prone']);
      expect(saved.creatures[0]).toMatchObject({
        mapId: hatch ? upperId : lowerId,
        pose: { kind: 'ground' },
      });
      if (hatch) expect(saved.creatures[0].pose.surfaceId).toMatch(/^hatch:/);
      expect(saved.creatures[0].pose.world.x).toBeCloseTo(x);
      expect(saved.creatures[0].pose.world.y).toBeCloseTo(0);
      expect(saved.creatures[0].pose.world.z).toBeCloseTo(z);
    } finally {
      fixture.dispose();
    }
  },
  60000
);

test('a flying character aligns with a doorway and confirms Fly through without landing', async () => {
  const gm = await createConnectedTravelBoard();
  const actor = gm.placedTokens[0];
  for (const npc of [...gm.placedTokens].slice(1)) gm.tokenManager.removeToken(npc);
  delete gm.__threeTestDouble;
  const adapter = gm.token3DAdapter;
  adapter.releaseTokenVisual(actor);
  await adapter.onTokenAdded(actor);
  await actor.__threeMeshPromise;
  await gm.characterServices.library.edit(actor.characterSheetId, { fallTraits: { flySpeed: 60 } });
  const session = gm.characterServices.combat;
  session.startTurn(actor);
  const turn = session.turn;
  await adapter.applyFlightCommand(actor, 'takeoff');
  await finishMotion(gm, actor);
  const canvas = addPointerView(
    gm,
    new three.Vector3(11.1, 1.2, 10.9),
    new three.Vector3(5, 4, 11.5)
  );
  const popup = new CampaignTraversalPopup({ gameManager: gm }).attach();
  try {
    expect(session.status(actor).movement.remaining).toBe(55);
    clickFeature(canvas);
    expect(adapter.isMovementInProgress(actor)).toBe(true);
    await finishMotion(gm, actor);
    await popup.ready;
    expect(actor.world.y).toBeCloseTo(0.4);
    expect(session.status(actor).movement.remaining).toBeCloseTo(52);
    expect(popup.root.hidden).toBe(false);
    expect(popup.confirm.textContent).toBe('Fly through (5 ft)');
    popup.confirm.click();
    await popup.ready;
    expect(actor.mapId).toBe('ground-floor');
    expect(actor.flightActive).toBe(true);
    expect(actor.world.y).toBeCloseTo(0.4);
    expect(session.status(actor).movement.remaining).toBeCloseTo(47);
    expect(session.turn).toBe(turn);
    expect(gm.token3DAdapter.getSelectedToken()).toBe(actor);
  } finally {
    popup.dispose();
    canvas.remove();
    disposeConnectedTravelBoard(gm);
  }
}, 60000);

test('a sprite-selected flyer follows a window crossing without character-sheet focus', async () => {
  const gm = await createConnectedTravelBoard({ sceneFactory: createOpeningsTravelScene });
  const actor = gm.placedTokens[0];
  for (const npc of [...gm.placedTokens].slice(1)) gm.tokenManager.removeToken(npc);
  delete gm.__threeTestDouble;
  const adapter = gm.token3DAdapter;
  adapter.releaseTokenVisual(actor);
  await adapter.onTokenAdded(actor);
  await actor.__threeMeshPromise;
  await gm.characterServices.library.edit(actor.characterSheetId, { fallTraits: { flySpeed: 60 } });
  gm.campaignView.showMap('map-main');
  await adapter.setSelectedToken(null);
  new InteractionManager(gm)._selectTokenEntry(actor);
  for (let tick = 0; tick < 12; tick++) await Promise.resolve();
  const session = gm.characterServices.combat;
  session.startTurn(actor);
  const turn = session.turn;
  await adapter.applyFlightCommand(actor, 'takeoff');
  await finishMotion(gm, actor);
  const canvas = addPointerView(gm, new three.Vector3(11.1, 2.8, 6.5), new three.Vector3(5, 5, 7));
  const popup = new CampaignTraversalPopup({ gameManager: gm }).attach();
  try {
    expect(adapter.getSelectedToken()).toBe(actor);
    expect(gm.campaignView.focusTokenId).toBe(actor.id);
    clickFeature(canvas);
    await finishMotion(gm, actor);
    await popup.ready;
    expect(popup.confirm.textContent).toBe('Fly through (5 ft)');
    const spent = session.status(actor).movement.spent;
    popup.confirm.click();
    await popup.ready;
    expect(actor.mapId).toBe('upper-floor');
    expect(gm.campaignMapId).toBe('upper-floor');
    expect(gm.campaignView.focusTokenId).toBe(actor.id);
    expect(adapter.getSelectedToken()).toBe(actor);
    expect(actor.flightActive).toBe(true);
    expect(actor.world.y).toBeCloseTo(0.4);
    expect(session.status(actor).movement.spent).toBe(spent + 5);
    expect(session.turn).toBe(turn);
  } finally {
    popup.dispose();
    canvas.remove();
    disposeConnectedTravelBoard(gm);
  }
}, 60000);
