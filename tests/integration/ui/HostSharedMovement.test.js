import { readFileSync } from 'node:fs';
import path from 'node:path';
import CampaignStore from '../../../src/campaigns/CampaignStore.js';
import CampaignCharacters from '../../../src/campaigns/CampaignCharacters.js';
import CampaignAutosave from '../../../src/campaigns/CampaignAutosave.js';
import CampaignWorld from '../../../src/campaigns/CampaignWorld.js';
import { decodeScene, encodeScene } from '../../../src/campaigns/CampaignScene.js';
import { connectCharacterServices } from '../../../src/ui/characters/characterServices.js';
import { attachHostSessionUpdates } from '../../../src/ui/sessions/HostSessionUpdates.js';
import { sceneActorPlacement } from '../../../src/scene/token-adapter/SavedPlacements.js';
import { createCampaignBoard } from '../../helpers/campaignBoard.js';
import { installHumanoidAssetFiles } from '../../helpers/humanoid-fixture.js';
import { testIndexedDB } from '../../helpers/indexedDB.js';
import { sceneState } from '../../helpers/sceneState.js';

let restoreFiles;
beforeAll(() => {
  restoreFiles = installHumanoidAssetFiles();
});
afterAll(() => restoreFiles());

async function fixture({ connected = false, separateLocation = false } = {}) {
  const html = readFileSync(path.resolve(__dirname, '..', '..', '..', 'index.html'), 'utf8');
  document.body.innerHTML = new DOMParser().parseFromString(html, 'text/html').body.innerHTML;
  const store = new CampaignStore({
    indexedDB: testIndexedDB(),
    packs: [{ id: 'srd-2014', ruleset: '2014', version: '5.1', core: true }],
  });
  const campaign = await store.create({ name: 'DM receiving movement', ruleset: '2014' });
  const catalog = { ruleset: '2014', entries: [], classes: [], enabledEntryIds: [] };
  const library = await CampaignCharacters.open({ store, campaignId: campaign.id, catalog });
  const characterId = await library.create('Scout');
  const saved = sceneState({ characterId, name: 'Scout' });
  saved.terrain.heights = Array.from({ length: 5 }, () => Array(5).fill(0));
  const world = CampaignWorld.fromScene(saved, { ruleset: '2014', library });
  if (connected) {
    const map = {
      ...world.getMap('map-main'),
      id: 'inside',
      name: 'Connected area',
      originFeet: { x: 25, y: 0, z: 0 },
    };
    if (separateLocation) world.addLocation({ id: 'house', name: 'House', map });
    else world.addMap(map);
  }
  const scene = world.save();
  if (connected) scene.view.focusTokenId = 'token-1';
  const gm = createCampaignBoard(library);
  delete gm.__threeTestDouble;
  let milliseconds = 0;
  const clock = jest.spyOn(performance, 'now').mockImplementation(() => milliseconds);
  gm.token3DAdapter.attach();
  connectCharacterServices(gm, { library, catalog });
  const autosave = new CampaignAutosave({
    gameManager: gm,
    library,
    combat: gm.characterServices.combat,
  });
  await autosave.start(scene);
  const parent = document.createElement('section');
  document.body.append(parent);
  let notify;
  const dispose = attachHostSessionUpdates({
    gameManager: gm,
    parent,
    services: {
      campaign,
      library,
      autosave,
      workspace: {
        store: {
          identity: { id: 'dm-session' },
          readCharacters: (id) => store.readCharacters(id),
          subscribeChanges: (listener) => {
            notify = listener;
            return () => {};
          },
        },
      },
    },
  });
  gm.advanceFrame();
  return {
    store,
    campaign,
    library,
    gm,
    autosave,
    notify: (event) => notify(event),
    tick: (seconds) => {
      milliseconds += seconds * 1000;
      gm.advanceFrame();
    },
    close: () => {
      dispose();
      autosave.dispose();
      gm.characterServices.targeting?.dispose();
      gm.characterServices.falling?.dispose();
      for (const token of [...gm.placedTokens]) gm.tokenManager.removeToken(token);
      gm.token3DAdapter.disposeMovementRange();
      gm.token3DAdapter.disposeMapProjectionTerrain();
      store.close();
      clock.mockRestore();
      document.body.replaceChildren();
    },
  };
}

test.each(['walk', 'run'])(
  'multiplayer regression: the DM renders a received player %s route without spending movement or changing the camera',
  async (pace) => {
    const { store, campaign, library, gm, autosave, notify, tick, close } = await fixture();
    try {
      const token = gm.placedTokens[0];
      const model = token.__threeMesh;
      const camera = gm.threeSceneManager.snapshotView();
      const before = await store.readCharacters(campaign.id);
      const scene = decodeScene(before.scene, { ruleset: library.ruleset, library });
      const actor = scene.creatures[0];
      const from = {
        mapId: actor.mapId,
        gridX: actor.gridX,
        gridY: actor.gridY,
        facingAngle: actor.facingAngle,
        pose: JSON.parse(JSON.stringify(actor.pose)),
      };
      actor.gridX = 2;
      actor.pose.world.x = 2.5;
      actor.movement.mode = pace;
      const saved = await store.commitScene(campaign.id, {
        ruleset: library.ruleset,
        revision: before.sceneRevision,
        charactersRevision: before.revision,
        scene: encodeScene(scene, { ruleset: library.ruleset, library }),
      });
      notify({
        type: 'campaign',
        version: 1,
        campaignId: campaign.id,
        actorId: 'player-session',
        kind: 'playerCommand',
        sceneRevision: saved.revision,
        charactersRevision: before.revision,
        presentations: [
          {
            commandId: `received-${pace}-0001`,
            tokenId: token.id,
            kind: 'move',
            sceneRevision: saved.revision,
            charactersRevision: before.revision,
            motion: {
              kind: 'walk',
              completed: true,
              from,
              route: [{ ...from, gridX: 2, pose: actor.pose }],
            },
          },
        ],
      });
      for (let check = 0; check < 100 && !gm.token3DAdapter.isMovementInProgress(token); check++)
        await new Promise((resolve) => setTimeout(resolve, 0));
      expect(gm.token3DAdapter.isMovementInProgress(token)).toBe(true);
      expect(token.world.x).toBe(1.5);
      tick(0.1);
      expect(token.world.x).toBeGreaterThan(1.5);
      expect(token.world.x).toBeLessThan(2.5);
      for (let frame = 0; frame < 600 && gm.token3DAdapter.isMovementInProgress(token); frame++) {
        tick(1 / 120);
        if (frame % 16 === 0) await new Promise((resolve) => setTimeout(resolve, 0));
      }
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(token.__threeMesh).toBe(model);
      expect(token.world.x).toBe(2.5);
      expect(gm.threeSceneManager.snapshotView()).toEqual(camera);
      expect(gm.characterServices.combat.status(token).movement.spent).toBe(0);
      expect(autosave.dirty).toBe(false);
      expect(library.sceneRevision).toBe(saved.revision);
    } finally {
      close();
    }
  }
);

test.each([false, true])(
  'a focused DM follows an in-flight player transfer after the movement finishes (separate location: %s)',
  async (separateLocation) => {
    const { store, campaign, library, gm, autosave, notify, tick, close } = await fixture({
      connected: true,
      separateLocation,
    });
    try {
      const token = gm.placedTokens[0];
      const before = await store.readCharacters(campaign.id);
      const scene = decodeScene(before.scene, { ruleset: library.ruleset, library });
      const actor = scene.creatures[0];
      const from = sceneActorPlacement(scene, actor);
      actor.mapId = 'inside';
      actor.pose.world = { x: 1.5, y: 0, z: 1.5 };
      scene.view.mapId = 'inside';
      scene.view.camera.target = { ...actor.pose.world };
      const saved = await store.commitScene(campaign.id, {
        ruleset: library.ruleset,
        revision: before.sceneRevision,
        charactersRevision: before.revision,
        scene: encodeScene(scene, { ruleset: library.ruleset, library }),
      });
      notify({
        type: 'campaign',
        version: 1,
        campaignId: campaign.id,
        actorId: 'player-session',
        kind: 'playerCommand',
        sceneRevision: saved.revision,
        charactersRevision: before.revision,
        presentations: [
          {
            commandId: 'received-transfer-0001',
            tokenId: token.id,
            kind: 'move',
            sceneRevision: saved.revision,
            charactersRevision: before.revision,
            motion: {
              kind: 'traverse',
              completed: true,
              from,
              route: [sceneActorPlacement(scene, actor)],
            },
          },
        ],
      });
      for (let check = 0; check < 100 && !gm.token3DAdapter.isMovementInProgress(token); check++)
        await new Promise((resolve) => setTimeout(resolve, 0));
      expect(gm.token3DAdapter.isMovementInProgress(token)).toBe(true);
      for (
        let check = 0;
        check < 100 && (library.sceneRevision !== saved.revision || gm.campaignViewBusy);
        check++
      )
        await new Promise((resolve) => setTimeout(resolve, 0));
      expect(library.sceneRevision).toBe(saved.revision);
      expect(gm.campaignViewBusy).toBe(false);
      expect(gm.token3DAdapter.isMovementInProgress(token)).toBe(true);
      expect(gm.campaignMapId).toBe('map-main');
      tick(1 / 60);
      // Only connected boards share a walking surface between their two origins.
      if (separateLocation) {
        expect(token.mapId).toBe('inside');
        expect(token.world).toEqual(actor.pose.world);
        expect(token.__threeMesh.visible).toBe(false);
      } else {
        expect(token.mapId).toBe(from.mapId);
        expect(token.world.x).toBeGreaterThan(from.pose.world.x);
      }
      for (let frame = 0; frame < 1200 && gm.campaignMapId !== 'inside'; frame++) {
        tick(1 / 120);
        if (frame % 16 === 0) await new Promise((resolve) => setTimeout(resolve, 0));
      }
      expect(gm.campaignMapId).toBe('inside');
      expect(gm.campaignView.focusTokenId).toBe(token.id);
      expect(gm.token3DAdapter.getSelectedToken()).toBe(token);
      expect(token.world).toEqual(actor.pose.world);
      expect(token.__threeMesh.visible).toBe(true);
      expect(autosave.sharedConflict).toBeFalsy();
    } finally {
      close();
    }
  },
  30000
);

test('multiplayer regression: queued player notices do not skip the first step of a DM-view route', async () => {
  const { store, campaign, library, gm, notify, tick, close } = await fixture();
  try {
    const token = gm.placedTokens[0];
    let before = await store.readCharacters(campaign.id);
    const scene = decodeScene(before.scene, { ruleset: library.ruleset, library });
    const actor = scene.creatures[0];
    const notices = [];
    for (const gridX of [2, 3]) {
      const from = {
        mapId: actor.mapId,
        gridX: actor.gridX,
        gridY: actor.gridY,
        facingAngle: actor.facingAngle,
        pose: JSON.parse(JSON.stringify(actor.pose)),
      };
      actor.gridX = gridX;
      actor.pose.world.x = gridX + 0.5;
      const saved = await store.commitScene(campaign.id, {
        ruleset: library.ruleset,
        revision: before.sceneRevision,
        charactersRevision: before.revision,
        scene: encodeScene(scene, { ruleset: library.ruleset, library }),
      });
      notices.push({
        type: 'campaign',
        version: 1,
        campaignId: campaign.id,
        actorId: 'player-session',
        kind: 'playerCommand',
        sceneRevision: saved.revision,
        charactersRevision: before.revision,
        presentations: [
          {
            commandId: `queued-player-${gridX}`,
            tokenId: token.id,
            kind: 'move',
            sceneRevision: saved.revision,
            charactersRevision: before.revision,
            motion: {
              kind: 'walk',
              completed: true,
              from,
              route: [{ ...from, gridX, pose: JSON.parse(JSON.stringify(actor.pose)) }],
            },
          },
        ],
      });
      before = await store.readCharacters(campaign.id);
    }
    for (const event of notices) notify(event);
    for (let check = 0; check < 100 && !gm.token3DAdapter.isMovementInProgress(token); check++)
      await new Promise((resolve) => setTimeout(resolve, 0));
    expect(gm.token3DAdapter.isMovementInProgress(token)).toBe(true);
    expect(token.world.x).toBe(1.5);
    expect(gm.token3DAdapter._approvedMovements.get(token).route.map(({ gridX }) => gridX)).toEqual(
      [2, 3]
    );
    for (let frame = 0; frame < 600 && gm.token3DAdapter.isMovementInProgress(token); frame++) {
      tick(1 / 120);
      if (frame % 16 === 0) await new Promise((resolve) => setTimeout(resolve, 0));
    }
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(token.world.x).toBe(3.5);
  } finally {
    close();
  }
});

test('a committed continuation can finish while its host snapshot is still loading', async () => {
  const { store, campaign, library, gm, notify, tick, close } = await fixture();
  let releaseRead;
  let readSpy;
  try {
    const token = gm.placedTokens[0];
    const initial = await store.readCharacters(campaign.id);
    const scene = decodeScene(initial.scene, { ruleset: library.ruleset, library });
    const actor = scene.creatures[0];
    const firstFrom = sceneActorPlacement(scene, actor);
    actor.gridX = 2;
    actor.pose.world.x = 2.5;
    const firstTo = sceneActorPlacement(scene, actor);
    actor.gridX = 3;
    actor.pose.world.x = 3.5;
    const secondTo = sceneActorPlacement(scene, actor);
    const saved = await store.commitScene(campaign.id, {
      ruleset: library.ruleset,
      revision: initial.sceneRevision,
      charactersRevision: initial.revision,
      scene: encodeScene(scene, { ruleset: library.ruleset, library }),
    });
    const snapshot = await store.readCharacters(campaign.id);
    const firstMotion = gm.token3DAdapter.playApprovedMovement(token, {
      commandId: 'earlier-player-move',
      kind: 'walk',
      completed: true,
      from: firstFrom,
      route: [firstTo],
    });
    for (let check = 0; check < 100 && !gm.token3DAdapter.isMovementInProgress(token); check++)
      await new Promise((resolve) => setTimeout(resolve, 0));
    expect(gm.token3DAdapter.isMovementInProgress(token)).toBe(true);
    readSpy = jest.spyOn(store, 'readCharacters').mockImplementation(
      () =>
        new Promise((resolve) => {
          releaseRead = () => resolve(snapshot);
        })
    );
    notify({
      type: 'campaign',
      version: 1,
      campaignId: campaign.id,
      actorId: 'player-session',
      kind: 'playerCommand',
      sceneRevision: saved.revision,
      charactersRevision: initial.revision,
      presentations: [
        {
          commandId: 'committed-continuation',
          tokenId: token.id,
          kind: 'move',
          sceneRevision: saved.revision,
          charactersRevision: initial.revision,
          motion: { kind: 'walk', completed: true, from: firstTo, route: [secondTo] },
        },
      ],
    });
    for (let check = 0; check < 100 && !releaseRead; check++)
      await new Promise((resolve) => setTimeout(resolve, 0));
    expect(releaseRead).toBeDefined();
    for (let frame = 0; frame < 1200 && gm.token3DAdapter.isMovementInProgress(token); frame++) {
      tick(1 / 120);
      if (frame % 16 === 0) await new Promise((resolve) => setTimeout(resolve, 0));
    }
    expect(gm.token3DAdapter.isMovementInProgress(token)).toBe(false);
    await firstMotion;
    releaseRead();
    for (let check = 0; check < 100 && library.sceneRevision !== saved.revision; check++)
      await new Promise((resolve) => setTimeout(resolve, 0));
    expect(library.sceneRevision).toBe(saved.revision);
    expect(token.world.x).toBe(3.5);
  } finally {
    releaseRead?.();
    readSpy?.mockRestore();
    close();
  }
});

test('a committed copy releases an already-rendered live movement', async () => {
  const { store, campaign, library, gm, notify, tick, close } = await fixture();
  let releaseRead;
  let readSpy;
  try {
    const token = gm.placedTokens[0];
    const initial = await store.readCharacters(campaign.id);
    const scene = decodeScene(initial.scene, { ruleset: library.ruleset, library });
    const actor = scene.creatures[0];
    const from = sceneActorPlacement(scene, actor);
    actor.gridX = 2;
    actor.pose.world.x = 2.5;
    const target = sceneActorPlacement(scene, actor);
    const saved = await store.commitScene(campaign.id, {
      ruleset: library.ruleset,
      revision: initial.sceneRevision,
      charactersRevision: initial.revision,
      scene: encodeScene(scene, { ruleset: library.ruleset, library }),
    });
    const snapshot = await store.readCharacters(campaign.id);
    readSpy = jest.spyOn(store, 'readCharacters').mockImplementation(
      () =>
        new Promise((resolve) => {
          releaseRead = () => resolve(snapshot);
        })
    );
    const presentation = {
      commandId: 'live-then-committed',
      tokenId: token.id,
      kind: 'move',
      motion: { kind: 'walk', completed: true, from, route: [target] },
    };
    notify({
      type: 'live-presentations',
      campaignId: campaign.id,
      actorId: 'player-session',
      presentations: [presentation],
    });
    for (let check = 0; check < 100 && !gm.token3DAdapter.isMovementInProgress(token); check++)
      await new Promise((resolve) => setTimeout(resolve, 0));
    expect(gm.token3DAdapter.isMovementInProgress(token)).toBe(true);
    notify({
      type: 'campaign',
      version: 1,
      campaignId: campaign.id,
      actorId: 'player-session',
      kind: 'playerCommand',
      sceneRevision: saved.revision,
      charactersRevision: initial.revision,
      presentations: [
        {
          ...presentation,
          sceneRevision: saved.revision,
          charactersRevision: initial.revision,
        },
      ],
    });
    for (let check = 0; check < 100 && !releaseRead; check++)
      await new Promise((resolve) => setTimeout(resolve, 0));
    expect(releaseRead).toBeDefined();
    for (let frame = 0; frame < 1200 && gm.token3DAdapter.isMovementInProgress(token); frame++) {
      tick(1 / 120);
      if (frame % 16 === 0) await new Promise((resolve) => setTimeout(resolve, 0));
    }
    expect(gm.token3DAdapter.isMovementInProgress(token)).toBe(false);
    releaseRead();
    for (let check = 0; check < 100 && library.sceneRevision !== saved.revision; check++)
      await new Promise((resolve) => setTimeout(resolve, 0));
    expect(library.sceneRevision).toBe(saved.revision);
    expect(token.world.x).toBe(2.5);
  } finally {
    releaseRead?.();
    readSpy?.mockRestore();
    close();
  }
});
