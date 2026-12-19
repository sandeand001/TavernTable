import { readFileSync } from 'node:fs';
import path from 'node:path';
import { CylinderGeometry, Mesh } from 'three';
import PlayerGameApplication from '../../../src/ui/sessions/PlayerGameApplication.js';
import CloudSaveFeedback from '../../../src/ui/campaigns/CloudSaveFeedback.js';
import { createCampaignBoard } from '../../helpers/campaignBoard.js';
import { publicPlayerState } from '../../helpers/publicPlayerState.js';
import { TokenFacingGesture } from '../../../src/managers/interaction-manager/internals/facing.js';
import { InteractionManager } from '../../../src/managers/InteractionManager.js';
import CharacterSheetWindow from '../../../src/ui/components/CharacterSheetWindow.js';
import GameManager from '../../../src/core/GameManager.js';
import { TerrainEngine } from '../../../src/terrain/TerrainEngine.js';
import { getSurfaceRoute } from '../../../src/terrain/SurfaceNavigation.js';
import { characterActionOptions } from '../../../src/entities/characters/combat/actions.js';
import { installHumanoidAssetFiles } from '../../helpers/humanoid-fixture.js';
import { GameErrors } from '../../../src/utils/error/ErrorHandler.js';
import { HEARTHFOLD_WEAPON_ASSETS } from '../../../src/config/assets/HearthfoldWeaponAssets.js';

async function waitFor(condition, message = 'Condition was not reached') {
  const deadline = Date.now() + 1000;
  while (!condition()) {
    if (Date.now() >= deadline) throw new Error(message);
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
}

const copy = (value) => JSON.parse(JSON.stringify(value));

function fixture(connectionOptions = {}) {
  const html = readFileSync(path.resolve(__dirname, '..', '..', '..', 'index.html'), 'utf8');
  document.body.innerHTML = new DOMParser().parseFromString(html, 'text/html').body.innerHTML;
  const { state, source, catalog, wizardId } = publicPlayerState();
  if (connectionOptions.access?.campaignId) state.campaign.id = connectionOptions.access.campaignId;
  const gameManager = createCampaignBoard(source);
  const opened = [];
  const requests = [];
  const connection = {
    call: async (...args) => {
      requests.push(args);
      return state;
    },
    subscribe: () => () => {},
    close: () => {},
    ...connectionOptions,
  };
  const app = new PlayerGameApplication({
    gameManager,
    connection,
    identity: { role: 'player' },
    catalog,
    initialState: state,
    openSheet: (id) => opened.push(id),
  });
  return { gameManager, state, app, requests, opened, wizardId };
}

afterEach(() => {
  document.body.replaceChildren();
  delete document.body.dataset.sessionRole;
});

test('an assigned off-view target gets a reaction popout and switches control only after confirmation', async () => {
  const { app, state, wizardId } = fixture();
  const targetId = 'owned-defender-off-view';
  state.observers.push({
    ...state.observers[0],
    id: targetId,
    characterId: wizardId,
    name: 'Other owned defender',
  });
  state.gameplay.defenceRequests = [
    {
      sequence: 'pending-owner-hit',
      tokenId: targetId,
      characterId: wizardId,
      name: 'Other owned defender',
      options: [
        {
          actionId: 'defence:pending-owner-hit:pass',
          decision: 'pass',
          label: 'Pass',
          slotLevel: null,
          slots: [],
        },
      ],
    },
  ];
  const choose = jest.spyOn(app, 'chooseObserver').mockImplementation(async (id) => {
    app.observerId = id;
  });
  const send = jest.spyOn(app.commands, 'send').mockResolvedValue({});
  try {
    await app.start();
    expect(choose).not.toHaveBeenCalled();
    const popup = document.querySelector('[data-defence-prompt]');
    expect(popup.textContent).toContain('Other owned defender');
    popup.querySelector('[data-reaction="pass"]').click();
    await waitFor(() => send.mock.calls.length > 0);
    expect(choose).toHaveBeenCalledWith(targetId);
    expect(send).toHaveBeenCalledWith('action.use', targetId, {
      actionId: 'defence:pending-owner-hit:pass',
      choice: {},
    });
  } finally {
    await app.destroy();
  }
});

test('a compact committed command starts own motion without waiting for full projection hydration', async () => {
  let notify;
  let command;
  const transport = new Promise(() => {});
  const { app, state, gameManager } = fixture({
    subscribe: (listener) => {
      notify = listener;
      return () => {};
    },
    call: async (operation, [, intent]) => {
      if (operation !== 'playerCommand') throw new Error(`Unexpected operation: ${operation}`);
      command = JSON.parse(JSON.stringify(intent));
      return transport;
    },
  });
  state.profile.id = 'player-session';
  let finishPresentation;
  const presentation = new Promise((resolve) => {
    finishPresentation = resolve;
  });
  const play = jest
    .spyOn(gameManager.token3DAdapter, 'playApprovedMovement')
    .mockReturnValue(presentation);
  try {
    await app.start();
    const actor = state.publicScene.actors[0];
    const moving = app.input.requestMove(gameManager.placedTokens[0], {
      mapId: actor.mapId,
      gridX: actor.gridX + 1,
      gridY: actor.gridY,
    });
    await waitFor(() => command);
    const destination = {
      ...copy(actor),
      gridX: actor.gridX + 1,
      facingAngle: 0,
      pose: {
        ...copy(actor.pose),
        world: { ...actor.pose.world, x: actor.pose.world.x + 1 },
      },
    };
    const motion = {
      kind: 'walk',
      completed: true,
      from: {
        mapId: actor.mapId,
        gridX: actor.gridX,
        gridY: actor.gridY,
        facingAngle: actor.facingAngle,
        pose: copy(actor.pose),
      },
      route: [
        {
          mapId: destination.mapId,
          gridX: destination.gridX,
          gridY: destination.gridY,
          facingAngle: destination.facingAngle,
          pose: copy(destination.pose),
        },
      ],
    };
    notify({
      type: 'command-accepted',
      campaignId: state.campaign.id,
      actorId: state.profile.id,
      version: 1,
      commandId: command.commandId,
      outcome: 'applied',
      applied: {
        sceneRevision: state.sceneRevision + 1,
        charactersRevision: state.revision,
      },
      receipt: {
        kind: 'move',
        tokenId: actor.id,
        costFeet: 5,
        budget: {
          movementSpentFeet: 5,
          movementRemainingFeet: 25,
          movementAllowanceFeet: 30,
        },
        route: motion.route,
        placement: motion.route.at(-1),
        motion,
      },
    });
    const accepted = await moving;
    expect(accepted).toMatchObject({
      commandId: command.commandId,
      outcome: 'applied',
    });
    expect(app.commands.pending).toBe(false);
    expect(accepted.presentation).toBe(presentation);
    let presented = false;
    accepted.presentation.then(() => {
      presented = true;
    });
    await Promise.resolve();
    expect(presented).toBe(false);
    finishPresentation({ completed: true });
    await accepted.presentation;
    expect(presented).toBe(true);
    expect(play).toHaveBeenCalledTimes(1);
    // A traversal offer waits for the sprite, not just the live acknowledgement.
    expect(Object.keys(accepted)).not.toContain('presentation');
    await expect(accepted.presentation).resolves.toEqual({ completed: true });
    expect(app.state.sceneRevision).toBe(state.sceneRevision + 1);
    expect(app.state.publicScene.actors[0]).toMatchObject({
      id: actor.id,
      gridX: destination.gridX,
      pose: destination.pose,
    });
  } finally {
    finishPresentation({ completed: false });
    play.mockRestore();
    await app.destroy();
  }
});

test('a fall acknowledgement waits for its full receipt before refreshing the actor', async () => {
  let notify;
  const { app, state } = fixture({
    subscribe: (listener) => {
      notify = listener;
      return () => {};
    },
  });
  state.profile.id = 'player-session';
  await app.start();
  const actor = state.publicScene.actors[0];
  const destination = {
    mapId: actor.mapId,
    gridX: actor.gridX + 1,
    gridY: actor.gridY,
    facingAngle: actor.facingAngle,
    pose: { kind: 'ground', world: { ...actor.pose.world, x: actor.pose.world.x + 1 } },
  };
  const motion = {
    kind: 'fall',
    completed: true,
    from: {
      mapId: actor.mapId,
      gridX: actor.gridX,
      gridY: actor.gridY,
      facingAngle: actor.facingAngle,
      pose: copy(actor.pose),
    },
    route: [destination],
  };
  const commandId = '00000000-0000-4000-8000-0000000000b0';
  app.commands.pending = true;
  app.commands.lastRequest = {
    campaignId: state.campaign.id,
    command: { commandId, tokenId: actor.id, kind: 'flight.drop' },
    acceptLive: jest.fn(),
  };
  const refresh = jest.spyOn(app, 'refresh').mockResolvedValue({ applied: true });
  try {
    notify({
      type: 'command-accepted',
      version: 1,
      campaignId: state.campaign.id,
      actorId: state.profile.id,
      commandId,
      outcome: 'applied',
      applied: { sceneRevision: state.sceneRevision + 1, charactersRevision: state.revision },
      receipt: {
        kind: 'flight.drop',
        tokenId: actor.id,
        costFeet: 0,
        budget: { movementSpentFeet: 0, movementRemainingFeet: 30, movementAllowanceFeet: 30 },
        route: motion.route,
        placement: destination,
        motion,
        roll: { expression: '1d6' },
      },
    });
    expect(app.commands.lastRequest.awaitingFullReceipt).toBe(true);
    notify({
      type: 'campaign',
      version: 1,
      campaignId: state.campaign.id,
      actorId: state.profile.id,
      kind: 'playerCommand',
      sceneRevision: state.sceneRevision + 1,
      charactersRevision: state.revision,
      hasPresentations: true,
    });
    expect(refresh).not.toHaveBeenCalled();
  } finally {
    app.commands.pending = false;
    refresh.mockRestore();
    await app.destroy();
  }
});

test('a confirmed Free Roam run keeps moving through an older snapshot and its saved endpoint', async () => {
  const { app, state, gameManager } = fixture();
  const restoreFiles = installHumanoidAssetFiles();
  delete gameManager.__threeTestDouble;
  try {
    await app.start();
    const actor = state.publicScene.actors[0];
    const token = gameManager.placedTokens[0];
    const adapter = gameManager.token3DAdapter;
    const { mapId, gridX, gridY, facingAngle, pose } = actor;
    const from = { mapId, gridX, gridY, facingAngle, pose: copy(pose) };
    const destination = {
      ...from,
      gridX: gridX + 1,
      pose: { ...pose, world: { ...pose.world, x: pose.world.x + 1 } },
    };
    await app.receiveLivePresentations({
      campaignId: state.campaign.id,
      confirmed: true,
      sceneRevision: state.sceneRevision + 2,
      presentations: [
        {
          commandId: 'free-roam-own-move',
          tokenId: actor.id,
          kind: 'move',
          motion: { kind: 'walk', completed: true, from, route: [destination] },
        },
      ],
    });
    await waitFor(() => adapter.isMovementInProgress(token));
    adapter.advanceApprovedMovement(1 / 12);
    const between = token.world.x;
    expect(between).toBeGreaterThan(pose.world.x);
    expect(between).toBeLessThan(destination.pose.world.x);
    const peerSave = copy(state);
    peerSave.sceneRevision++;
    peerSave.publicScene.assets = null;
    await app.showState(peerSave);
    expect(token.world.x).toBe(between);
    const ownSave = copy(peerSave);
    ownSave.sceneRevision++;
    Object.assign(ownSave.publicScene.actors[0], destination);
    await app.showState(ownSave);
    expect(token.world.x).toBe(between);
    for (let frame = 0; frame < 300 && adapter.isMovementInProgress(token); frame++)
      adapter.advanceApprovedMovement(1 / 60);
    await Promise.all(app.presentationTasks);
    expect(token.world.x).toBe(destination.pose.world.x);
  } finally {
    await app.destroy();
    restoreFiles();
  }
});

test('a finished live Knight move survives an unrelated saved update until its own checkpoint arrives', async () => {
  const { app, state, gameManager } = fixture();
  const restoreFiles = installHumanoidAssetFiles();
  delete gameManager.__threeTestDouble;
  const actor = {
    ...copy(state.publicScene.actors[0]),
    id: 'visible-dm-knight',
    name: 'Knight',
    owned: false,
    characterId: null,
    gridX: 2,
    pose: { kind: 'ground', world: { x: 2.5, y: 0, z: 1.5 } },
  };
  state.publicScene.actors.push(actor);
  try {
    await app.start();
    const adapter = gameManager.token3DAdapter;
    const knight = gameManager.placedTokens.find(({ id }) => id === actor.id);
    const from = {
      mapId: actor.mapId,
      gridX: actor.gridX,
      gridY: actor.gridY,
      facingAngle: 0,
      pose: copy(actor.pose),
    };
    const destination = {
      ...from,
      gridX: 3,
      pose: { ...from.pose, world: { ...from.pose.world, x: 3.5 } },
    };
    const receipt = {
      commandId: 'live-knight-journey',
      tokenId: actor.id,
      kind: 'move',
      motion: { kind: 'walk', completed: false, continuing: true, from, route: [destination] },
    };
    const deliver = (presentation) =>
      app.receiveLivePresentations({
        campaignId: state.campaign.id,
        presentations: [presentation],
      });
    await deliver(receipt);
    await waitFor(() => adapter.isMovementInProgress(knight));
    await deliver({
      commandId: 'live-knight-finish',
      tokenId: actor.id,
      kind: 'move-finish',
      placement: destination,
    });
    for (let frame = 0; frame < 300 && adapter.isMovementInProgress(knight); frame++)
      adapter.advanceApprovedMovement(1 / 60);
    await Promise.all(app.presentationTasks);
    expect(knight.world.x).toBe(3.5);

    const unrelated = copy(state);
    unrelated.sceneRevision++;
    unrelated.publicScene.assets = null;
    await app.showState(unrelated);
    expect(knight.world.x).toBe(3.5);

    const committed = copy(unrelated);
    committed.sceneRevision++;
    Object.assign(committed.publicScene.actors[1], destination);
    committed.publicScene.updates = [
      {
        ...receipt,
        sceneRevision: committed.sceneRevision,
        charactersRevision: committed.revision,
        motion: { ...receipt.motion, completed: true, continuing: false },
      },
    ];
    await app.showState(committed);
    expect(knight.world.x).toBe(3.5);
    expect(adapter.isMovementInProgress(knight)).toBe(false);
    const correction = copy(committed);
    correction.sceneRevision++;
    correction.publicScene.updates = [];
    Object.assign(correction.publicScene.actors[1], from);
    await app.showState(correction);
    expect(knight.world.x).toBe(2.5);
  } finally {
    await app.destroy();
    restoreFiles();
  }
});

test('selecting a visible unowned creature exposes no player gameplay actions', async () => {
  const { app, state } = fixture();
  const token = { id: 'visible-dm-knight' };
  state.publicScene.actors.push({
    ...copy(state.publicScene.actors[0]),
    id: token.id,
    name: 'Knight',
    owned: false,
    characterId: 'dm-only',
  });
  expect(app.input.availableActions(token)).toEqual([]);
  await app.destroy();
});

test('a live peer movement does not block the assigned character command path', async () => {
  let notify;
  let command;
  let finishPeer;
  const peerPresentation = new Promise((resolve) => {
    finishPeer = resolve;
  });
  const { app, state, gameManager } = fixture({
    subscribe: (listener) => {
      notify = listener;
      return () => {};
    },
    call: async (operation, [, intent]) => {
      if (operation !== 'playerCommand') throw new Error(`Unexpected operation: ${operation}`);
      command = intent;
      return new Promise(() => {});
    },
  });
  state.profile.id = 'player-session';
  const play = jest
    .spyOn(gameManager.token3DAdapter, 'playApprovedMovement')
    .mockImplementation((token) =>
      token.id === 'visible-dm-knight' ? peerPresentation : Promise.resolve({ completed: true })
    );
  try {
    await app.start();
    const next = copy(state);
    next.publicScene.actors.push({
      ...copy(state.publicScene.actors[0]),
      id: 'visible-dm-knight',
      name: 'Knight',
      owned: false,
      characterId: null,
      gridX: 3,
      pose: { kind: 'ground', world: { x: 3.5, y: 0, z: 1.5 } },
    });
    await app.showState(next);
    const from = {
      mapId: 'main',
      gridX: 3,
      gridY: 1,
      facingAngle: 0,
      pose: { kind: 'ground', world: { x: 3.5, y: 0, z: 1.5 } },
    };
    const destination = {
      ...from,
      gridX: 4,
      pose: { kind: 'ground', world: { x: 4.5, y: 0, z: 1.5 } },
    };
    notify({
      type: 'live-presentations',
      campaignId: state.campaign.id,
      presentations: [
        {
          commandId: 'dm-live-peer-motion',
          tokenId: 'visible-dm-knight',
          kind: 'move',
          motion: {
            kind: 'walk',
            completed: false,
            continuing: true,
            from,
            route: [destination],
          },
        },
      ],
    });
    await waitFor(() => play.mock.calls.some(([token]) => token.id === 'visible-dm-knight'));
    const moving = app.input.requestMove(
      gameManager.placedTokens.find(({ owned }) => owned),
      {
        mapId: 'main',
        gridX: 2,
        gridY: 1,
      }
    );
    await waitFor(() => command);
    const own = app.state.publicScene.actors.find(({ owned }) => owned);
    const ownDestination = {
      mapId: own.mapId,
      gridX: 2,
      gridY: own.gridY,
      facingAngle: 0,
      pose: { kind: 'ground', world: { x: 2.5, y: 0, z: own.pose.world.z } },
    };
    notify({
      type: 'command-accepted',
      campaignId: state.campaign.id,
      actorId: state.profile.id,
      version: 1,
      commandId: command.commandId,
      outcome: 'applied',
      applied: { sceneRevision: 2, charactersRevision: state.revision },
      receipt: {
        kind: 'move',
        tokenId: own.id,
        costFeet: 5,
        budget: {
          movementSpentFeet: 5,
          movementRemainingFeet: 25,
          movementAllowanceFeet: 30,
        },
        route: [ownDestination],
        placement: ownDestination,
        motion: {
          kind: 'walk',
          completed: true,
          from: {
            mapId: own.mapId,
            gridX: own.gridX,
            gridY: own.gridY,
            facingAngle: own.facingAngle,
            pose: copy(own.pose),
          },
          route: [ownDestination],
        },
      },
    });
    await expect(moving).resolves.toMatchObject({ outcome: 'applied' });
    expect(app.commands.pending).toBe(false);
  } finally {
    finishPeer({ completed: false, reason: 'test-complete' });
    play.mockRestore();
    await app.destroy();
  }
});

test('a disconnected native player visibly retains an unconfirmed command and protects its same-ID online recovery from navigation', async () => {
  let notify;
  let recovered = false;
  const commands = [];
  const { app, state, gameManager } = fixture({
    kind: 'cloud-player',
    phase: 'ready',
    commandReady: true,
    assetsStatus: { phase: 'ready' },
    subscribe: (listener) => {
      notify = listener;
      return () => {};
    },
    call: async (_operation, [campaignId, command]) => {
      commands.push({ campaignId, command: JSON.parse(JSON.stringify(command)) });
      if (!recovered) throw Object.assign(new Error('Unconfirmed network reply'), { status: 503 });
      const next = JSON.parse(JSON.stringify(current));
      next.sceneRevision++;
      next.publicScene.assets = null;
      return {
        version: 1,
        commandId: command.commandId,
        outcome: 'duplicate',
        applied: { sceneRevision: next.sceneRevision, charactersRevision: next.revision },
        receipt: { kind: command.kind, tokenId: command.tokenId },
        state: next,
      };
    },
  });
  const current = state;
  const online = jest.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
  const feedback = new CloudSaveFeedback({
    store: {
      storageInfo: { kind: 'cloud' },
      subscribeSave: (listener) => {
        listener({ phase: 'idle', error: null });
        return () => {};
      },
    },
    hasUnconfirmedCommand: () => app.commands.pending || app.commands.canRetry,
  }).attach();
  gameManager.cloudSaveFeedback = feedback;
  try {
    await app.start();
    const actor = state.publicScene.actors.find(({ id }) => id === state.observerTokenId);
    await expect(
      app.commands.move(actor.id, {
        mapId: actor.mapId,
        gridX: actor.gridX + 1,
        gridY: actor.gridY,
      })
    ).rejects.toMatchObject({ status: 503 });
    app.connection.phase = 'reconnecting';
    app.connection.commandReady = false;
    online.mockReturnValue(false);
    window.dispatchEvent(new Event('offline'));
    notify({ type: 'live-status', status: { phase: 'reconnecting' } });
    expect(app.controls.status.textContent).toMatch(/unconfirmed.*original|original.*unconfirmed/i);
    const leaving = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(leaving);
    expect(leaving.defaultPrevented).toBe(true);
    await expect(app.reconnect()).rejects.toThrow(/original command/i);
    await expect(app.signOut()).rejects.toThrow(/original command/i);
    await expect(app.chooseObserver(state.observerTokenId)).rejects.toThrow(/original command/i);
    await expect(app.chooseArea(state.maps[0].id)).rejects.toThrow(/original command/i);
    expect(app.commands.canRetry).toBe(true);
    expect(app.commands.availability('move', actor.id).allowed).toBe(false);
    expect(commands).toHaveLength(1);
    recovered = true;
    online.mockReturnValue(true);
    window.dispatchEvent(new Event('online'));
    expect(feedback.blocked).toBe(true);
    expect(feedback.reopen.hidden).toBe(true);
    app.connection.phase = 'ready';
    app.connection.commandReady = true;
    notify({ type: 'live-status', status: { phase: 'ready' } });
    expect(feedback.blocked).toBe(false);
    await app.commands.retry();
    expect(commands).toHaveLength(2);
    expect(commands[1]).toEqual(commands[0]);
    expect(app.commands.canRetry).toBe(false);
  } finally {
    feedback.dispose();
    delete gameManager.cloudSaveFeedback;
    online.mockRestore();
    await app.destroy();
  }
});

test('an ended private view recovers only the original account command receipt without reviving the old view or its editor', async () => {
  let notify;
  let identity = { uid: 'original-uid', emailVerified: true };
  const account = {
    identity: () => identity,
    tokenContext: jest.fn(async () => ({})),
  };
  const store = {
    uid: identity.uid,
    storageInfo: { kind: 'cloud' },
    connection: { account },
    subscribeSave: (listener) => {
      listener({ phase: 'idle', error: null });
      return () => {};
    },
    retryWorldCommand: jest.fn(async () => {
      const { command, campaignId } = app.commands.lastRequest;
      return {
        version: 1,
        campaignId,
        commandId: command.commandId,
        sessionId: app.connection.sessionId,
        access: app.connection.access,
        kind: command.kind,
        applied: {
          generation: 1,
          sceneRevision: command.sceneRevision + 1,
          charactersRevision: command.charactersRevision,
        },
        outcome: 'duplicate',
        presentation: null,
      };
    }),
  };
  const { app, state, gameManager } = fixture({
    kind: 'cloud-player',
    commandReady: true,
    assetsStatus: { phase: 'ready' },
    access: {
      version: 1,
      uid: identity.uid,
      campaignId: '11111111-1111-4111-8111-111111111111',
      role: 'member',
      seatId: '22222222-2222-4222-8222-222222222222',
      accessGeneration: 1,
    },
    sessionId: '33333333-3333-4333-8333-333333333333',
    store,
    subscribe: (listener) => {
      notify = listener;
      return () => {};
    },
    call: async () => {
      throw Object.assign(new Error('Unconfirmed command reply'), { status: 503 });
    },
  });
  const feedback = new CloudSaveFeedback({
    store,
    hasUnconfirmedCommand: () =>
      (app.commands.pending || app.commands.canRetry) && !app.pendingRecovered,
    retryUnconfirmedCommand: () => app.recoverPendingCommand(),
  }).attach();
  gameManager.cloudSaveFeedback = feedback;
  try {
    await app.start();
    gameManager.modelAssetCache = { setProtectedAssetKeyProvider: jest.fn() };
    const actor = state.publicScene.actors.find(({ id }) => id === state.observerTokenId);
    await expect(
      app.commands.move(actor.id, {
        mapId: actor.mapId,
        gridX: actor.gridX + 1,
        gridY: actor.gridY,
      })
    ).rejects.toMatchObject({ status: 503 });
    identity = { ...identity, uid: 'other-uid' };
    feedback.invalidateIdentity();
    notify({
      type: 'access-ended',
      error: { status: 409, code: 'account-changed', message: 'Account changed' },
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(gameManager.modelAssetCache.setProtectedAssetKeyProvider).toHaveBeenCalledWith(null);
    expect(app.controls.root.textContent).not.toContain(state.campaign.name);
    expect(gameManager.placedTokens).toHaveLength(0);
    await expect(app.recoverPendingCommand()).rejects.toMatchObject({ code: 'account-changed' });
    expect(store.retryWorldCommand).not.toHaveBeenCalled();
    identity = { uid: store.uid, emailVerified: true };
    feedback.render();
    expect(feedback.retry.hidden).toBe(false);
    feedback.retry.click();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(store.retryWorldCommand).toHaveBeenCalledTimes(1);
    expect(account.tokenContext).toHaveBeenCalledWith(true);
    expect(feedback.status.textContent).toMatch(/confirmed.*reopen/i);
    expect(feedback.reopen.hidden).toBe(false);
    expect(feedback.blocked).toBe(true);
    expect(gameManager.placedTokens).toHaveLength(0);
    const leaving = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(leaving);
    expect(leaving.defaultPrevented).toBe(false);
  } finally {
    feedback.dispose();
    delete gameManager.cloudSaveFeedback;
    await app.destroy();
  }
});

test('late cloud artwork refreshes the native actor without rehydrating its in-flight placement or replaying routes', async () => {
  let notify;
  const { app, gameManager, state } = fixture({
    kind: 'cloud-player',
    commandReady: true,
    assetsStatus: { phase: 'ready' },
    subscribe: (listener) => {
      notify = listener;
      return () => {};
    },
  });
  const restoreFiles = installHumanoidAssetFiles();
  delete gameManager.__threeTestDouble;
  try {
    await app.start();
    const token = gameManager.placedTokens[0];
    const mesh = token.__threeMesh;
    const terrain = gameManager.terrainEngine;
    token.world.x = 1.75;
    mesh.position.x = 1.75;
    const update = jest.spyOn(app.runtime, 'update');
    const play = jest.spyOn(gameManager.token3DAdapter, 'playApprovedMovement');
    const artwork = JSON.parse(JSON.stringify(state));
    artwork.publicScene.actors[0].portraitImage = 'data:image/png;base64,cG9ydHJhaXQ=';
    notify({ type: 'artwork', state: artwork });
    await Promise.resolve();
    expect(token.publicPortraitImage).toBe(artwork.publicScene.actors[0].portraitImage);
    expect(gameManager.placedTokens[0]).toBe(token);
    expect(token.__threeMesh).toBe(mesh);
    expect(token.world.x).toBe(1.75);
    expect(mesh.position.x).toBe(1.75);
    expect(gameManager.terrainEngine).toBe(terrain);
    expect(update).not.toHaveBeenCalled();
    expect(play).not.toHaveBeenCalled();
    const next = JSON.parse(JSON.stringify(state));
    next.sceneRevision++;
    next.publicScene.assets = null;
    const showing = app.showState(next);
    const earlyArtwork = JSON.parse(JSON.stringify(next));
    earlyArtwork.publicScene.actors[0].portraitImage = 'data:image/png;base64,bmV4dC1wb3J0cmFpdA==';
    notify({ type: 'artwork', state: earlyArtwork });
    await showing;
    expect(token.publicPortraitImage).toBe(earlyArtwork.publicScene.actors[0].portraitImage);
    expect(update).toHaveBeenCalledTimes(1);
    expect(play).not.toHaveBeenCalled();
    expect(token.__threeMesh).toBe(mesh);
  } finally {
    await app.destroy();
    restoreFiles();
  }
}, 30000);

test('fresh cloud state cannot enable commands or erase the loading reason before required view artwork is ready', async () => {
  let notify;
  let fresh;
  const { app, state } = fixture({
    kind: 'cloud-player',
    phase: 'ready',
    commandReady: false,
    assetsStatus: { phase: 'loading' },
    readLiveState: () => fresh,
    acknowledgeState: () => {},
    subscribe: (listener) => {
      notify = listener;
      return () => {};
    },
  });
  try {
    await app.start();
    expect(app.commands.availability('move', state.observerTokenId).allowed).toBe(false);
    expect(app.controls.status.textContent).toMatch(/artwork/i);
    fresh = JSON.parse(JSON.stringify(state));
    fresh.sceneRevision++;
    fresh.publicScene.assets = null;
    notify({ type: 'state', state: fresh, reconcile: false });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(app.state.sceneRevision).toBe(fresh.sceneRevision);
    expect(app.commands.availability('move', state.observerTokenId).allowed).toBe(false);
    expect(app.controls.status.textContent).toMatch(/artwork/i);
    app.connection.commandReady = true;
    app.connection.assetsStatus = { phase: 'ready' };
    notify({ type: 'assets-status', status: app.connection.assetsStatus });
    expect(app.commands.availability('move', state.observerTokenId).allowed).toBe(true);
    expect(app.controls.status.textContent).toContain('Connected');
  } finally {
    await app.destroy();
  }
});

test('cloud assigned-sheet images load only on explicit open and decorate display without changing canonical records', async () => {
  const images = new Map();
  let release;
  const load = jest.fn(
    (id) =>
      new Promise((resolve) => {
        release = () => {
          images.set(id, { artworkImage: 'data:image/png;base64,YXJ0d29yaw==' });
          resolve(images.get(id));
        };
      })
  );
  const { app, wizardId, opened, state } = fixture({
    kind: 'cloud-player',
    commandReady: true,
    characterImages: (id) => images.get(id) || null,
    loadCharacterImages: load,
  });
  const canonical = state.records.find(
    ({ key }) => key === `taverntable.character.v1.${wizardId}`
  ).value;
  let showing;
  try {
    await app.start();
    expect(load).not.toHaveBeenCalled();
    showing = app.showSheet(wizardId);
    expect(load).toHaveBeenCalledWith(wizardId);
    expect(opened).toEqual([]);
    release();
    await showing;
    expect(opened).toEqual([wizardId]);
    expect(app.sheets.library.get(wizardId).artworkImage).toBe(images.get(wizardId).artworkImage);
    expect(
      state.records.find(({ key }) => key === `taverntable.character.v1.${wizardId}`).value
    ).toBe(canonical);
    await expect(app.showSheet('unassigned')).rejects.toThrow(/no longer assigned/);
    expect(load).toHaveBeenCalledTimes(1);
  } finally {
    release?.();
    await showing?.catch(() => {});
    await app.destroy();
  }
});

test('player Settings bind the private cache, surface recovery warnings, and clear before current-authority reopen without artwork scene replay', async () => {
  let notify;
  let current;
  const order = [];
  const uid = 'cache-player';
  const usage = {
    bytes: 4,
    limitBytes: 256 * 1024 * 1024,
    assetStorageAvailable: true,
    crossTabCoordinated: true,
  };
  const cache = {
    available: true,
    getUsage: async () => ({ ...usage }),
    protectView: async () => async () => {},
    clear: async () => {
      order.push('clear');
      usage.bytes = 0;
    },
  };
  const setup = fixture({
    kind: 'cloud-player',
    phase: 'ready',
    commandReady: true,
    assetsStatus: { phase: 'ready' },
    cache,
    access: { uid },
    store: { connection: { account: { identity: () => ({ uid }) } } },
    subscribe: (listener) => {
      notify = listener;
      return () => {};
    },
    invalidateAssets: () => {
      order.push('invalidate');
      app.connection.commandReady = false;
      app.connection.assetsStatus = { phase: 'idle' };
      notify({ type: 'assets-status', status: app.connection.assetsStatus });
    },
    open: async () => {
      order.push('open');
      current = JSON.parse(JSON.stringify(setup.state));
      current.sceneRevision++;
      current.publicScene.assets = null;
      current.publicScene.actors[0].gridX = 2;
      current.publicScene.actors[0].pose.world.x = 2.5;
      notify({ type: 'state', state: current, reconcile: true });
      app.connection.commandReady = true;
      app.connection.assetsStatus = { phase: 'ready' };
      notify({ type: 'assets-status', status: app.connection.assetsStatus });
      const artwork = JSON.parse(JSON.stringify(current));
      artwork.publicScene.actors[0].portraitImage = 'data:image/png;base64,cG9ydHJhaXQ=';
      return artwork;
    },
    readLiveState: () => current,
    acknowledgeState: () => {},
  });
  const app = setup.app;
  try {
    await app.start();
    expect(app.cacheControls).toBeDefined();
    expect(app.cacheControls?.root.closest('#settings-panel')).not.toBeNull();
    await app.cacheControls.ready;
    notify({
      type: 'assets-status',
      status: {
        phase: 'ready',
        cache: {
          phase: 'warning',
          code: 'cache-unavailable',
          message: 'Private artwork caching is unavailable; current online artwork is verified.',
        },
      },
    });
    expect(app.cacheControls.availabilityOutput.textContent).toContain(
      'Private artwork caching is unavailable'
    );
    expect(app.commands.availability('move', setup.state.observerTokenId).allowed).toBe(true);
    const update = jest.spyOn(app.runtime, 'update');
    app.cacheControls.root.querySelector('[data-cache-clear]').click();
    await app.cacheControls.idle;
    expect(order).toEqual(['invalidate', 'clear', 'open']);
    expect(app.state.sceneRevision).toBe(2);
    expect(setup.gameManager.placedTokens[0].world.x).toBe(2.5);
    expect(setup.gameManager.placedTokens[0].publicPortraitImage).toMatch(/^data:image\/png/);
    expect(update).toHaveBeenCalledTimes(1);
    expect(app.commands.availability('move', setup.state.observerTokenId).allowed).toBe(true);
  } finally {
    await app.destroy();
  }
});

test('native nearby-door controls serialize the host mutation and reveal only its refreshed authorized snapshot', async () => {
  const { app, state, gameManager, requests } = fixture();
  state.doors = [
    { id: 'entry', name: 'Courtyard door', open: false, locked: false },
    { id: 'locked', name: 'Locked gate', open: false, locked: true },
  ];
  await app.start();
  const button = app.controls.root.querySelector('[data-player-door="entry"]');
  expect(button).not.toBeNull();
  expect(button.textContent).toContain('Open');
  expect(app.controls.root.querySelector('[data-player-door="locked"]').disabled).toBe(true);
  const fresh = JSON.parse(JSON.stringify(state));
  fresh.sceneRevision++;
  fresh.doors[0].open = true;
  fresh.publicScene.assetKey = 'opened-door-assets';
  let release;
  app.connection.call = async (operation, args) => {
    requests.push([operation, args]);
    if (operation === 'doorState')
      return new Promise((resolve) => {
        release = () =>
          resolve({
            revision: fresh.sceneRevision,
            door: { id: 'entry', open: true, locked: false },
          });
      });
    if (operation === 'playerState') return fresh;
    throw new Error(`Unexpected operation: ${operation}`);
  };
  button.click();
  const idle = app.commands.idle;
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(requests).toEqual([
    [
      'doorState',
      [
        state.campaign.id,
        {
          doorId: 'entry',
          observerTokenId: state.observerTokenId,
          sceneRevision: state.sceneRevision,
          open: true,
        },
      ],
    ],
  ]);
  expect(app.commands.pending).toBe(true);
  expect(gameManager.threeSceneManager.scene.visible).toBe(false);
  expect(app.controls.root.querySelector('[data-player-door="entry"]').disabled).toBe(true);
  await expect(
    app.commands.move(state.observerTokenId, {
      mapId: app.mapId,
      gridX: 2,
      gridY: 1,
    })
  ).rejects.toThrow('current host command');
  release();
  await idle;
  expect(requests[1][0]).toBe('playerState');
  expect(app.state.sceneRevision).toBe(fresh.sceneRevision);
  expect(app.controls.root.querySelector('[data-player-door="entry"]').textContent).toContain(
    'Close'
  );
  expect(gameManager.threeSceneManager.scene.visible).toBe(true);
  await app.destroy();
});

test('a visible traversal control follows DM lock changes and disappears when withdrawn', async () => {
  const { app, state, requests } = fixture();
  state.doors = [{ id: 'gate', name: 'Courtyard gate', open: false, locked: true }];
  try {
    await app.start();
    const popup = app.traversalPopup;
    popup.open('gate', { controlOnly: true });
    const open = () => popup.root.querySelector('[data-door-action="open"]');
    expect(open().disabled).toBe(true);
    for (const locked of [false, true]) {
      state.sceneRevision++;
      state.doors[0].locked = locked;
      await app.showState(state);
      expect(popup.root.hidden).toBe(false);
      expect(open().disabled).toBe(locked);
      expect(popup.root.querySelector('[data-door-action="unlock"]')).toBeNull();
    }
    state.sceneRevision++;
    state.doors = [];
    await app.showState(state);
    expect(popup.root.hidden).toBe(true);
    expect(requests).toEqual([]);
  } finally {
    await app.destroy();
  }
});

test('native doors reject locked, unknown and uncertain requests without changing the observer or making a host call', async () => {
  const { app, state, requests, gameManager } = fixture();
  state.doors = [{ id: 'locked', name: 'Gate', open: false, locked: true }];
  await app.start();
  await expect(app.changeDoor('locked', true)).rejects.toThrow(/locked/i);
  await expect(app.changeDoor('unlisted', true)).rejects.toThrow(/nearby/i);
  state.doors[0].locked = false;
  app.commands.lastRequest = { command: { observerTokenId: state.observerTokenId } };
  app.commands.failure = new TypeError('Lost gameplay acknowledgement');
  app.controls.updateCommandState(app.commands);
  await expect(app.changeDoor('locked', true)).rejects.toThrow(/uncertain/i);
  expect(requests).toEqual([]);
  expect(app.observerId).toBe(state.observerTokenId);
  expect(gameManager.threeSceneManager.scene.visible).toBe(true);
  await app.destroy();
});

test('a failed door mutation stays fail-closed until a fresh authorized snapshot restores gameplay', async () => {
  const { app, state, gameManager } = fixture();
  state.doors = [{ id: 'entry', name: 'Door', open: false, locked: false }];
  await app.start();
  app.connection.call = async (operation) => {
    if (operation === 'doorState') throw new TypeError('Door acknowledgement was lost');
    return state;
  };
  await expect(app.changeDoor('entry', true)).rejects.toThrow('acknowledgement was lost');
  expect(gameManager.threeSceneManager.scene.visible).toBe(false);
  expect(app.commands.availability('move', state.observerTokenId)).toMatchObject({
    allowed: false,
    code: 'player-state-unavailable',
  });
  expect(app.controls.root.querySelector('[data-player-door="entry"]').disabled).toBe(true);
  await app.refresh();
  expect(gameManager.threeSceneManager.scene.visible).toBe(true);
  expect(app.commands.availability('move', state.observerTokenId).allowed).toBe(true);
  expect(app.controls.root.querySelector('[data-player-door="entry"]').disabled).toBe(false);
  await app.destroy();
});

test('bursts of authorized revision notices coalesce into one read and one fresh follow-up without concurrent hydration', async () => {
  const { app, state, gameManager } = fixture();
  let notify;
  app.connection.subscribe = (listener) => {
    notify = listener;
    return () => {};
  };
  await app.start();
  const reads = [];
  app.connection.call = () => new Promise((resolve) => reads.push(resolve));
  const refreshing = app.refresh();
  await new Promise((resolve) => setTimeout(resolve, 0));
  for (let index = 0; index < 20; index++)
    notify({
      type: 'campaign',
      campaignId: state.campaign.id,
      kind: 'playerCommand',
      version: 1,
      sceneRevision: state.sceneRevision + 1,
      charactersRevision: state.revision,
    });
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(reads).toHaveLength(1);
  reads[0](state);
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(reads).toHaveLength(2);
  const fresh = JSON.parse(JSON.stringify(state));
  fresh.sceneRevision++;
  fresh.publicScene.assets = null;
  fresh.publicScene.actors[0].gridX = 2;
  fresh.publicScene.actors[0].pose.world.x = 2.5;
  reads[1](fresh);
  await refreshing;
  expect(reads).toHaveLength(2);
  expect(gameManager.placedTokens[0].world.x).toBe(2.5);
  expect(app.state.sceneRevision).toBe(fresh.sceneRevision);
  await app.destroy();
});

test('a refresh promise waits for a revision queued during its final allowed follow-up', async () => {
  const { app, state, gameManager } = fixture();
  await app.start();
  const reads = [];
  app.connection.call = () => new Promise((resolve) => reads.push(resolve));
  const refreshing = app.refresh();
  let settled = false;
  void refreshing.finally(() => {
    settled = true;
  });
  await new Promise((resolve) => setTimeout(resolve, 0));
  void app.refresh();
  reads[0](state);
  await new Promise((resolve) => setTimeout(resolve, 0));
  void app.refresh();
  const intermediate = JSON.parse(JSON.stringify(state));
  intermediate.sceneRevision++;
  intermediate.publicScene.assets = null;
  intermediate.publicScene.actors[0].gridX = 2;
  intermediate.publicScene.actors[0].pose.world.x = 2.5;
  reads[1](intermediate);
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(settled).toBe(false);
  expect(reads).toHaveLength(3);
  const fresh = JSON.parse(JSON.stringify(intermediate));
  fresh.sceneRevision++;
  fresh.publicScene.actors[0].gridX = 3;
  fresh.publicScene.actors[0].pose.world.x = 3.5;
  reads[2](fresh);
  await refreshing;
  expect(gameManager.placedTokens[0].world.x).toBe(3.5);
  expect(app.state.sceneRevision).toBe(fresh.sceneRevision);
  await app.destroy();
});

test('a live peer snapshot refreshes while the local player command is still pending', async () => {
  let notify;
  const { app, state } = fixture({
    subscribe: (listener) => {
      notify = listener;
      return () => {};
    },
  });
  await app.start();
  const fresh = JSON.parse(JSON.stringify(state));
  fresh.sceneRevision++;
  fresh.publicScene.assets = null;
  let release;
  let reads = 0;
  app.connection.call = async (operation) => {
    if (operation === 'playerState') {
      reads++;
      return fresh;
    }
    if (operation === 'playerCommand')
      return new Promise((_resolve, reject) => {
        release = () => reject(Object.assign(new Error('Lost acknowledgement'), { status: 503 }));
      });
    throw new Error(`Unexpected operation: ${operation}`);
  };
  const command = app.commands.move(state.observerTokenId, {
    mapId: state.publicScene.presentation.mapId,
    gridX: 2,
    gridY: 1,
  });
  await new Promise((resolve) => setTimeout(resolve, 0));
  notify({
    type: 'campaign',
    campaignId: state.campaign.id,
    kind: 'playerCommand',
    version: 1,
    sceneRevision: fresh.sceneRevision,
    charactersRevision: fresh.revision,
    hasPresentations: true,
  });
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(reads).toBe(1);
  expect(app.state.sceneRevision).toBe(fresh.sceneRevision);
  release();
  await expect(command).rejects.toThrow('Lost acknowledgement');
  await app.destroy();
});

test('an acknowledged player command releases input while its native movement is still presenting', async () => {
  const { app, state, gameManager } = fixture();
  state.gameplay.commands.push('facing');
  state.gameplay.ownedTokens[0].availability.facing = { allowed: true, code: 'allowed' };
  await app.start();
  const next = JSON.parse(JSON.stringify(state));
  next.sceneRevision++;
  next.publicScene.assets = null;
  const actor = next.publicScene.actors[0];
  actor.gridX = 2;
  actor.pose.world.x = 2.5;
  next.gameplay.ownedTokens[0].movement = {
    spentFeet: 5,
    remainingFeet: 25,
    allowanceFeet: 30,
  };
  const motion = {
    kind: 'walk',
    completed: true,
    from: {
      mapId: state.publicScene.actors[0].mapId,
      gridX: state.publicScene.actors[0].gridX,
      gridY: state.publicScene.actors[0].gridY,
      facingAngle: state.publicScene.actors[0].facingAngle,
      pose: JSON.parse(JSON.stringify(state.publicScene.actors[0].pose)),
    },
    route: [
      {
        mapId: actor.mapId,
        gridX: actor.gridX,
        gridY: actor.gridY,
        facingAngle: actor.facingAngle,
        pose: JSON.parse(JSON.stringify(actor.pose)),
      },
    ],
  };
  let commands = 0;
  app.connection.call = async (operation, [, command]) => {
    if (operation !== 'playerCommand') throw new Error(`Unexpected operation: ${operation}`);
    commands++;
    if (command.kind === 'facing') {
      const faced = JSON.parse(JSON.stringify(next));
      faced.sceneRevision++;
      faced.publicScene.actors[0].facingAngle = command.payload.angle;
      return {
        version: 1,
        commandId: command.commandId,
        outcome: 'applied',
        applied: { sceneRevision: faced.sceneRevision, charactersRevision: faced.revision },
        receipt: {
          kind: 'facing',
          tokenId: command.tokenId,
          facingAngle: command.payload.angle,
        },
        state: faced,
      };
    }
    return {
      version: 1,
      commandId: command.commandId,
      outcome: 'applied',
      applied: { sceneRevision: next.sceneRevision, charactersRevision: next.revision },
      receipt: {
        kind: 'move',
        tokenId: actor.id,
        costFeet: 5,
        budget: {
          movementSpentFeet: 5,
          movementRemainingFeet: 25,
          movementAllowanceFeet: 30,
        },
        route: motion.route,
        placement: motion.route[0],
        motion,
      },
      state: next,
    };
  };
  let finishPresentation;
  const presentation = new Promise((resolve) => {
    finishPresentation = resolve;
  });
  const play = jest
    .spyOn(gameManager.token3DAdapter, 'playApprovedMovement')
    .mockReturnValue(presentation);
  let acknowledged = false;
  const command = app.commands
    .move(state.observerTokenId, { mapId: actor.mapId, gridX: 2, gridY: 1 })
    .then(() => {
      acknowledged = true;
    });
  for (let check = 0; check < 20 && !play.mock.calls.length; check++)
    await new Promise((resolve) => setTimeout(resolve, 0));
  await new Promise((resolve) => setTimeout(resolve, 0));
  try {
    expect(acknowledged).toBe(true);
    expect(app.commands.pending).toBe(false);
    expect(app.state.sceneRevision).toBe(next.sceneRevision);
    await app.input.requestFacing(gameManager.placedTokens[0], Math.PI / 2);
    expect(commands).toBe(2);
    expect(app.commands.pending).toBe(false);
  } finally {
    finishPresentation({ completed: true });
    await command;
    play.mockRestore();
    await app.destroy();
  }
});

test('a changed authorized map scope applies the host destination without replaying motion in the replacement terrain', async () => {
  const { app, state, gameManager } = fixture();
  await app.start();
  const next = JSON.parse(JSON.stringify(state));
  next.sceneRevision++;
  next.publicScene.assetKey = 'changed-room-assets';
  const motion = {
    kind: 'walk',
    completed: true,
    from: {
      mapId: state.publicScene.presentation.mapId,
      gridX: 1,
      gridY: 1,
      facingAngle: 0,
      pose: { kind: 'ground', world: { x: 1.5, y: 0, z: 1.5 } },
    },
    route: [
      {
        mapId: state.publicScene.presentation.mapId,
        gridX: 2,
        gridY: 1,
        facingAngle: 0,
        pose: { kind: 'ground', world: { x: 2.5, y: 0, z: 1.5 } },
      },
    ],
  };
  Object.assign(next.publicScene.actors[0], motion.route[0]);
  const play = jest
    .spyOn(gameManager.token3DAdapter, 'playApprovedMovement')
    .mockResolvedValue({ completed: true });
  await app.receiveReceipt(
    {
      state: next,
      applied: { sceneRevision: next.sceneRevision, charactersRevision: next.revision },
      receipt: { kind: 'move', tokenId: state.observerTokenId, motion },
    },
    {
      animate: true,
      command: {
        kind: 'move',
        tokenId: state.observerTokenId,
        observerTokenId: state.observerTokenId,
        sceneRevision: state.sceneRevision,
      },
    }
  );
  expect(play).not.toHaveBeenCalled();
  expect(gameManager.placedTokens[0].world).toEqual({ x: 2.5, y: 0, z: 1.5 });
  expect(gameManager.threeSceneManager.scene.visible).toBe(true);
  await app.destroy();
});

test.each([
  [false, { doorwayTurn: -Math.PI / 2 }, Math.PI / 2],
  [true, { doorwayTurn: -Math.PI / 2 }, Math.PI / 2],
  [false, { doorwayYaw: -Math.PI / 2 }, -Math.PI / 2],
  [true, { doorwayYaw: -Math.PI / 2 }, -Math.PI / 2],
])(
  'an authorized doorway frames the observer once (already rendered: %s, view: %j)',
  async (roomAlreadyRendered, doorway, yaw) => {
    const { app, state, gameManager } = fixture();
    try {
      await app.start();
      const manager = gameManager.threeSceneManager;
      const camera = { ...manager.snapshotView(), yaw: Math.PI, zoom: 1.7 };
      manager.restoreView(camera);
      const next = copy(state);
      next.sceneRevision++;
      next.maps = [{ id: 'room', name: 'Room' }];
      next.observers[0].mapId = 'room';
      next.gameplay.ownedTokens[0].mapId = 'room';
      next.publicScene.assetKey = 'room-assets';
      const map = next.publicScene.assets.maps[0];
      Object.assign(map, next.maps[0]);
      next.publicScene.presentation.mapId = 'room';
      const arrival = next.publicScene.actors[0];
      Object.assign(arrival, {
        mapId: 'room',
        gridX: 2,
        facingAngle: Math.PI / 2,
        pose: { kind: 'ground', world: { x: 2.5, y: 0, z: 1.5 } },
      });
      if (roomAlreadyRendered) await app.showState(next);
      const crossing = {
        state: next,
        outcome: 'applied',
        applied: { sceneRevision: next.sceneRevision, charactersRevision: next.revision },
        receipt: { kind: 'traverse', tokenId: state.observerTokenId, ...doorway },
      };
      const context = {
        animate: !roomAlreadyRendered,
        command: {
          kind: 'traverse',
          tokenId: state.observerTokenId,
          observerTokenId: state.observerTokenId,
          view: { mapId: state.publicScene.presentation.mapId },
        },
      };
      await app.receiveReceipt(crossing, context);
      expect(gameManager.placedTokens[0]).toMatchObject({
        mapId: 'room',
        facingAngle: Math.PI / 2,
      });
      expect(manager.snapshotView()).toMatchObject({
        yaw,
        zoom: camera.zoom,
        target: arrival.pose.world,
      });
      manager.restoreView({ ...manager.snapshotView(), yaw: 0.6 });
      await app.receiveReceipt(
        { ...crossing, outcome: 'duplicate' },
        { ...context, animate: false }
      );
      expect(manager.snapshotView().yaw).toBeCloseTo(0.6);
    } finally {
      await app.destroy();
    }
  }
);

test('a rebased receipt animates when the assigned actor origin and destination still match', async () => {
  const { app, state, gameManager } = fixture();
  await app.start();
  const next = JSON.parse(JSON.stringify(state));
  next.sceneRevision += 2;
  next.publicScene.assets = null;
  const motion = {
    kind: 'walk',
    completed: true,
    from: {
      mapId: state.publicScene.presentation.mapId,
      gridX: 1,
      gridY: 1,
      facingAngle: 0,
      pose: { kind: 'ground', world: { x: 1.5, y: 0, z: 1.5 } },
    },
    route: [
      {
        mapId: state.publicScene.presentation.mapId,
        gridX: 2,
        gridY: 1,
        facingAngle: 0,
        pose: { kind: 'ground', world: { x: 2.5, y: 0, z: 1.5 } },
      },
    ],
  };
  Object.assign(next.publicScene.actors[0], motion.route[0]);
  const play = jest
    .spyOn(gameManager.token3DAdapter, 'playApprovedMovement')
    .mockResolvedValue({ completed: true });
  await app.receiveReceipt(
    {
      state: next,
      applied: { sceneRevision: next.sceneRevision, charactersRevision: next.revision },
      receipt: { kind: 'move', tokenId: state.observerTokenId, motion },
    },
    {
      animate: true,
      command: {
        kind: 'move',
        tokenId: state.observerTokenId,
        observerTokenId: state.observerTokenId,
        sceneRevision: state.sceneRevision + 1,
      },
    }
  );
  expect(play).toHaveBeenCalledTimes(1);
  expect(play.mock.calls[0][1]).toEqual({
    tokenId: state.observerTokenId,
    commandId: undefined,
    ...motion,
  });
  await app.destroy();
});

test('a rebased emote still plays when its final assigned placement matches', async () => {
  const { app, state, gameManager } = fixture();
  await app.start();
  const next = JSON.parse(JSON.stringify(state));
  next.sceneRevision += 2;
  next.publicScene.assets = null;
  const placement = {
    mapId: state.publicScene.actors[0].mapId,
    gridX: state.publicScene.actors[0].gridX,
    gridY: state.publicScene.actors[0].gridY,
    facingAngle: state.publicScene.actors[0].facingAngle,
    pose: state.publicScene.actors[0].pose,
  };
  const play = jest
    .spyOn(gameManager.token3DAdapter, 'playApprovedVisual')
    .mockResolvedValue({ completed: true });
  await app.receiveReceipt(
    {
      state: next,
      applied: {
        sceneRevision: next.sceneRevision - 1,
        charactersRevision: next.revision,
      },
      receipt: {
        kind: 'emote',
        tokenId: state.observerTokenId,
        actionId: 'action-wave',
        animationKey: 'actionWave',
        placement,
      },
    },
    {
      animate: true,
      command: {
        commandId: '00000000-0000-4000-8000-0000000000ac',
        kind: 'emote',
        tokenId: state.observerTokenId,
        observerTokenId: state.observerTokenId,
        sceneRevision: state.sceneRevision + 1,
      },
    }
  );
  expect(play).toHaveBeenCalledTimes(1);
  await app.destroy();
});

test('a finalized missed attack forwards its committed defender response to native shared playback', async () => {
  const { app, state, gameManager } = fixture();
  const target = {
    ...copy(state.publicScene.actors[0]),
    id: 'visible-dodge-defender',
    name: 'Defender',
    owned: false,
    characterId: null,
    gridX: 2,
    pose: { kind: 'ground', world: { x: 2.5, y: 0, z: 1.5 } },
  };
  state.publicScene.actors.push(target);
  await app.start();
  const defence = {
    targetId: target.id,
    result: 'miss',
    origin: { ...target.pose.world },
    mapId: target.mapId,
    facingAngle: target.facingAngle,
    weapon: 'sword',
    actionId: 'combat-evasion',
    profile: 'upper',
  };
  const visual = {
    actionId: 'combat-blade-cycle-a',
    animationKey: 'combatBladeCycleStep',
    resolution: { targetId: target.id, result: 'miss' },
    defence,
  };
  const play = jest
    .spyOn(gameManager.token3DAdapter, 'playApprovedVisual')
    .mockResolvedValue({ completed: true });
  const next = copy(state);
  next.sceneRevision++;
  try {
    await app.receiveReceipt(
      {
        state: next,
        applied: { sceneRevision: next.sceneRevision, charactersRevision: next.revision },
        receipt: { kind: 'action.use', tokenId: state.observerTokenId, visual },
      },
      {
        animate: true,
        command: {
          commandId: 'committed-dodge-playback',
          kind: 'action.use',
          tokenId: state.observerTokenId,
          observerTokenId: state.observerTokenId,
        },
      }
    );
    expect(play).toHaveBeenCalledWith(
      expect.objectContaining({ id: state.observerTokenId }),
      expect.objectContaining({ defence, resolution: visual.resolution })
    );
  } finally {
    await app.destroy();
  }
});

test('a queued attack presents its dice first and a finished series waits for each preceding motion', async () => {
  const { app, state, gameManager } = fixture();
  await app.start();
  const tokenId = state.observerTokenId;
  const actor = state.publicScene.actors[0];
  const next = copy(state);
  next.publicScene.assets = null;
  next.sceneRevision++;
  const applied = { sceneRevision: next.sceneRevision, charactersRevision: next.revision };
  const play = jest
    .spyOn(gameManager.token3DAdapter, 'playApprovedVisual')
    .mockResolvedValue({ completed: true });
  const dice = jest.spyOn(app.dice, 'play').mockResolvedValue({ completed: true });
  const command = { commandId: 'manual-attack-series', tokenId, observerTokenId: tokenId };
  const visuals = [
    { actionId: 'combat-unarmed-hook', animationKey: 'combatUnarmedHook' },
    { actionId: 'combat-unarmed-kick', animationKey: 'combatUnarmedKick' },
  ].map((visual, index) => ({
    ...visual,
    kind: 'emote',
    commandId: `series-motion-${index}`,
    tokenId,
    attackSeries: true,
    placement: {
      mapId: actor.mapId,
      gridX: actor.gridX,
      gridY: actor.gridY,
      facingAngle: actor.facingAngle,
      pose: actor.pose,
    },
  }));
  try {
    await app.receiveReceipt(
      {
        state: next,
        applied,
        receipt: {
          kind: 'action.use',
          tokenId,
          visualDeferred: true,
          visual: { actionId: 'combat-unarmed-hook', animationKey: 'combatUnarmedHook' },
          roll: {
            version: 1,
            expression: '1d20',
            values: [14],
            total: 14,
            summary: 'd20 14',
            text: '14',
          },
        },
      },
      { animate: true, command: { ...command, kind: 'action.use' } }
    );
    expect(dice).toHaveBeenCalledTimes(1);
    expect(play).not.toHaveBeenCalled();
    let started;
    let recover;
    const firstStarted = new Promise((resolve) => (started = resolve));
    const recovered = new Promise((resolve) => (recover = resolve));
    play.mockImplementationOnce(() => {
      started();
      return recovered;
    });
    const receipt = {
      state: next,
      applied,
      receipt: { kind: 'attack.finish', tokenId, attackVisuals: visuals },
    };
    const playing = app.receiveReceipt(receipt, {
      animate: true,
      command: { ...command, kind: 'attack.finish' },
    });
    await firstStarted;
    expect(play.mock.calls.map(([, visual]) => visual.actionId)).toEqual(['combat-unarmed-hook']);
    recover({ completed: true });
    await playing;
    expect(play.mock.calls.map(([, visual]) => visual.actionId)).toEqual([
      'combat-unarmed-hook',
      'combat-unarmed-kick',
    ]);
    await app.receiveReceipt(receipt, {
      animate: false,
      command: { ...command, kind: 'attack.finish' },
    });
    expect(play).toHaveBeenCalledTimes(2);
  } finally {
    await app.destroy();
  }
});

test('missing weapon art does not revoke the scene or dismount another weapon', async () => {
  const { app, state, gameManager } = fixture();
  const restoreFiles = installHumanoidAssetFiles();
  delete gameManager.__threeTestDouble;
  const report = jest.spyOn(GameErrors, 'rendering').mockImplementation(() => {});
  const missing = Object.assign(new Error('The protected model download failed'), { status: 401 });
  const template = new Mesh(new CylinderGeometry(0.035, 0.035, 1));
  let daggerAvailable = false;
  gameManager.modelAssetCache = {
    hasProtectedAssetKeyProvider: () => true,
    protectedAccessVersion: 1,
    getModelDescriptor: (asset) => HEARTHFOLD_WEAPON_ASSETS.find(({ id }) => id === asset),
    getModel: async (id) => {
      if (id === 'hearthfold-weapon-dagger' && !daggerAvailable) throw missing;
      return template;
    },
  };
  const [actor] = state.publicScene.actors;
  actor.weaponLoadout = [{ slot: 'back', appearance: 'longsword', active: true, drawn: true }];
  const connected = {
    id: 'adjoining-guard',
    name: 'Guard',
    type: 'mannequin',
    allegiance: 'neutral',
    world: { x: 7, y: 0, z: 1 },
    facingAngle: 0,
    poseKind: 'ground',
    prone: false,
    sizeMultiplier: 1,
    weaponLoadout: actor.weaponLoadout,
  };
  state.publicScene.glimpses = [
    { positions: '', colors: '', normals: '', constructionMaterials: '', actors: [connected] },
  ];
  try {
    await app.start();
    const tokens = [gameManager.placedTokens[0], [...app.runtime.logicalActors.values()][0].token];
    const swords = tokens.map((token) => token.__threeMesh.getObjectByName('EquippedWeapon'));
    for (const sword of swords) expect(sword?.userData.weaponAppearance).toBe('longsword');
    const next = copy(state);
    const dagger = { slot: 'hip', appearance: 'dagger', active: false, drawn: false };
    next.publicScene.actors[0].weaponLoadout.push(dagger);
    next.publicScene.glimpses[0].actors[0].weaponLoadout.push(dagger);
    next.sceneRevision++;
    expect((await app.showState(next)).applied).toBe(true);
    expect(app.accessEnded).toBeFalsy();
    expect(gameManager.threeSceneManager.scene.visible).toBe(true);
    for (const [index, token] of tokens.entries()) {
      expect(report).toHaveBeenCalledWith(
        missing,
        expect.objectContaining({ component: 'PublicPlayerRuntime', tokenId: token.id })
      );
      expect(token.__threeMesh.getObjectByName('EquippedWeapon')).toBe(swords[index]);
      expect(token.__threeMesh.getObjectByName('CarriedWeapon:hip')).toBeUndefined();
    }
    daggerAvailable = true;
    next.sceneRevision++;
    expect((await app.showState(next)).applied).toBe(true);
    for (const token of tokens)
      expect(
        token.__threeMesh.getObjectByName('CarriedWeapon:hip')?.userData.weaponAppearance
      ).toBe('dagger');
  } finally {
    await app.destroy();
    template.geometry.dispose();
    template.material.dispose();
    report.mockRestore();
    restoreFiles();
  }
});

test('ending combat releases a visible weapon only after the final queued attack plays', async () => {
  const { app, state, gameManager } = fixture();
  const [actor] = state.publicScene.actors;
  const guard = {
    ...copy(actor),
    id: 'visible-guard',
    name: 'Guard',
    owned: false,
    characterId: null,
    gridX: 2,
    pose: { kind: 'ground', world: { x: 2.5, y: 0, z: 1.5 } },
    weaponLoadout: [
      { slot: 'back', appearance: 'longsword', active: false, drawn: false },
      { slot: 'hip', appearance: 'dagger', active: true, drawn: true },
    ],
  };
  state.publicScene.actors.push(guard);
  actor.weaponVisual = 'sword';
  actor.weaponDrawn = true;
  const next = copy(state);
  next.sceneRevision++;
  next.gameplay.turn = null;
  next.publicScene.actors[0].weaponDrawn = false;
  next.publicScene.actors[1].weaponLoadout[1].drawn = false;
  next.publicScene.updates.push({
    commandId: 'final-queued-cut',
    tokenId: actor.id,
    kind: 'emote',
    sceneRevision: next.sceneRevision,
    charactersRevision: next.revision,
    actionId: 'combat-blade-cycle-a',
    animationKey: 'combatBladeCycleStep',
    attackSeries: true,
    placement: {
      mapId: actor.mapId,
      gridX: actor.gridX,
      gridY: actor.gridY,
      facingAngle: actor.facingAngle,
      pose: actor.pose,
    },
  });
  const adapter = gameManager.token3DAdapter;
  const release = jest.fn();
  const hold = jest.spyOn(adapter, 'holdWeaponDrawn').mockReturnValueOnce(release);
  let recover;
  const recovering = new Promise((resolve) => (recover = resolve));
  const play = jest.spyOn(adapter, 'playApprovedVisual').mockReturnValue(recovering);
  try {
    await app.start();
    const result = await app.showState(next);
    expect(result.applied).toBe(true);
    await waitFor(() => play.mock.calls.length > 0);
    expect(hold).toHaveBeenNthCalledWith(1, [actor.id, guard.id]);
    expect(release).not.toHaveBeenCalled();
    expect(gameManager.placedTokens[0].publicWeaponDrawn).toBe(false);
    recover({ completed: true });
    await result.presentation;
    expect(release).toHaveBeenCalledTimes(1);
  } finally {
    recover({ completed: false });
    await app.destroy();
  }
});

test('a committed attack presents both its animation and authoritative roll, but not on retry', async () => {
  const { app, state, gameManager } = fixture();
  await app.start();
  const next = JSON.parse(JSON.stringify(state));
  next.sceneRevision++;
  next.publicScene.assets = null;
  const visual = jest
    .spyOn(gameManager.token3DAdapter, 'playApprovedVisual')
    .mockResolvedValue({ completed: true });
  const dice = jest.spyOn(app.dice, 'play').mockResolvedValue({ completed: true });
  const report = jest.spyOn(GameErrors, 'rendering').mockImplementation(() => {});
  const receipt = {
    state: next,
    applied: { sceneRevision: next.sceneRevision, charactersRevision: next.revision },
    receipt: {
      kind: 'action.use',
      tokenId: state.observerTokenId,
      visual: { actionId: 'action-punch', animationKey: 'actionPunch' },
      roll: {
        version: 1,
        expression: '1d20',
        values: [14],
        total: 14,
        summary: 'd20 14',
        text: '14',
      },
    },
  };
  const command = {
    commandId: '00000000-0000-4000-8000-0000000000ab',
    kind: 'action.use',
    tokenId: state.observerTokenId,
    observerTokenId: state.observerTokenId,
  };
  try {
    await app.receiveReceipt(receipt, { animate: true, command });
    expect(visual).toHaveBeenCalledWith(
      expect.objectContaining({ id: state.observerTokenId }),
      expect.objectContaining({ commandId: command.commandId, actionId: 'action-punch' })
    );
    expect(dice).toHaveBeenCalledTimes(1);
    await app.receiveReceipt(receipt, { animate: false, command });
    expect(visual).toHaveBeenCalledTimes(1);
    expect(dice).toHaveBeenCalledTimes(1);
    visual.mockRejectedValueOnce(new Error('Model unavailable'));
    await app.receiveReceipt(receipt, {
      animate: true,
      command: { ...command, commandId: '00000000-0000-4000-8000-0000000000aa' },
    });
    expect(dice).toHaveBeenCalledTimes(2);
    expect(report).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'Model unavailable' }),
      expect.objectContaining({ operation: 'combatVisual' })
    );
    expect(app.controls.status.textContent).toContain('Action saved');
  } finally {
    report.mockRestore();
    await app.destroy();
  }
});

test.each([
  ['ordinary', undefined, '14'],
  ['popout', false, 'Previous roll'],
])(
  'a rebased %s roll replays its dice and respects the result destination',
  async (_, showResult, text) => {
    const { app, state } = fixture();
    await app.start();
    app.controls.diceResult.textContent = 'Previous roll';
    const next = JSON.parse(JSON.stringify(state));
    next.sceneRevision += 2;
    next.publicScene.assets = null;
    const roll = {
      version: 1,
      expression: '1d20',
      values: [14],
      total: 14,
      summary: 'd20 14',
      text: '14',
      ...(showResult === false ? { showResult } : {}),
    };
    const play = jest.spyOn(app.dice, 'play').mockResolvedValue({ completed: true });
    await app.receiveReceipt(
      {
        state: next,
        applied: {
          sceneRevision: next.sceneRevision - 1,
          charactersRevision: next.revision,
        },
        receipt: { kind: 'roll', tokenId: state.observerTokenId, roll },
      },
      {
        animate: true,
        command: {
          commandId: '00000000-0000-4000-8000-0000000000ad',
          kind: 'roll',
          tokenId: state.observerTokenId,
          observerTokenId: state.observerTokenId,
          sceneRevision: state.sceneRevision + 1,
        },
      }
    );
    expect(play).toHaveBeenCalledTimes(1);
    expect(app.controls.diceResult.textContent).toBe(text);
    await app.destroy();
  }
);

test('a fall replays its physical damage roll after the approved movement finishes', async () => {
  const { app, state, gameManager } = fixture();
  await app.start();
  const next = JSON.parse(JSON.stringify(state));
  next.sceneRevision++;
  next.publicScene.assets = null;
  const motion = {
    kind: 'fall',
    completed: true,
    from: {
      mapId: state.publicScene.presentation.mapId,
      gridX: 1,
      gridY: 1,
      facingAngle: 0,
      pose: { kind: 'ground', world: { x: 1.5, y: 0, z: 1.5 } },
    },
    route: [
      {
        mapId: state.publicScene.presentation.mapId,
        gridX: 2,
        gridY: 1,
        facingAngle: 0,
        pose: { kind: 'ground', world: { x: 2.5, y: 0, z: 1.5 } },
      },
    ],
  };
  Object.assign(next.publicScene.actors[0], motion.route[0]);
  let finishMovement;
  const movement = jest
    .spyOn(gameManager.token3DAdapter, 'playApprovedMovement')
    .mockImplementation(
      () =>
        new Promise((resolve) => {
          finishMovement = resolve;
        })
    );
  const roll = { text: '1d6 = 4', summary: 'd6 4' };
  const play = jest.spyOn(app.dice, 'play').mockResolvedValue({ completed: true });
  try {
    const receipt = {
      state: next,
      applied: { sceneRevision: next.sceneRevision, charactersRevision: next.revision },
      receipt: { kind: 'move', tokenId: state.observerTokenId, motion, roll },
    };
    const receiving = app.receiveReceipt(receipt, {
      animate: true,
      command: {
        commandId: '00000000-0000-4000-8000-0000000000ae',
        kind: 'move',
        tokenId: state.observerTokenId,
        observerTokenId: state.observerTokenId,
        sceneRevision: state.sceneRevision,
      },
    });
    await waitFor(() => finishMovement, 'The fall presentation did not start');
    expect(movement).toHaveBeenCalledTimes(1);
    expect(play).not.toHaveBeenCalled();
    await receiving;
    finishMovement({ completed: true });
    await receipt.presentation;
    expect(play).toHaveBeenCalledWith(
      roll,
      expect.objectContaining({ commandId: '00000000-0000-4000-8000-0000000000ae' })
    );
    expect(app.controls.diceResult.textContent).toBe('1d6 = 4');
  } finally {
    finishMovement?.({ completed: false });
    await app.destroy();
  }
});

test('a cocked fall without an authorized replay tells the player to retry', async () => {
  const { app, state } = fixture();
  await app.start();
  try {
    const next = copy(state);
    next.sceneRevision++;
    next.publicScene.assets = null;
    await app.receiveReceipt(
      {
        state: next,
        applied: { sceneRevision: next.sceneRevision, charactersRevision: next.revision },
        receipt: { kind: 'flight.drop', tokenId: state.observerTokenId, rerollRequired: true },
      },
      {
        animate: true,
        command: {
          commandId: '00000000-0000-4000-8000-0000000000af',
          kind: 'flight.drop',
          tokenId: state.observerTokenId,
          observerTokenId: state.observerTokenId,
        },
      }
    );
    expect(app.controls.status.textContent).toMatch(/cocked.*try the fall again/i);
  } finally {
    await app.destroy();
  }
});

test('an own rebased move starts alongside a visible peer movement', async () => {
  const { app, state, gameManager } = fixture();
  const own = state.publicScene.actors[0];
  const peer = {
    ...JSON.parse(JSON.stringify(own)),
    id: 'visible-peer',
    name: 'Peer',
    owned: false,
    characterId: null,
    gridX: 3,
    pose: { kind: 'ground', world: { x: 3.5, y: 0, z: 1.5 } },
  };
  state.publicScene.actors.push(peer);
  await app.start();
  const next = JSON.parse(JSON.stringify(state));
  next.sceneRevision += 2;
  next.publicScene.assets = null;
  const ownMotion = {
    kind: 'walk',
    completed: true,
    from: JSON.parse(
      JSON.stringify({
        mapId: own.mapId,
        gridX: own.gridX,
        gridY: own.gridY,
        facingAngle: own.facingAngle,
        pose: own.pose,
      })
    ),
    route: [
      {
        mapId: own.mapId,
        gridX: 2,
        gridY: 1,
        facingAngle: 0,
        pose: { kind: 'ground', world: { x: 2.5, y: 0, z: 1.5 } },
      },
    ],
  };
  const peerMotion = {
    kind: 'walk',
    completed: true,
    from: {
      mapId: peer.mapId,
      gridX: peer.gridX,
      gridY: peer.gridY,
      facingAngle: peer.facingAngle,
      pose: JSON.parse(JSON.stringify(peer.pose)),
    },
    route: [
      {
        mapId: peer.mapId,
        gridX: 4,
        gridY: 1,
        facingAngle: 0,
        pose: { kind: 'ground', world: { x: 4.5, y: 0, z: 1.5 } },
      },
    ],
  };
  Object.assign(next.publicScene.actors[0], ownMotion.route[0]);
  Object.assign(next.publicScene.actors[1], peerMotion.route[0]);
  next.publicScene.updates = [
    {
      commandId: '00000000-0000-4000-8000-0000000000aa',
      tokenId: peer.id,
      kind: 'move',
      sceneRevision: state.sceneRevision + 1,
      charactersRevision: state.revision,
      motion: peerMotion,
    },
  ];
  let releasePeer;
  const peerFinished = new Promise((resolve) => {
    releasePeer = resolve;
  });
  const play = jest
    .spyOn(gameManager.token3DAdapter, 'playApprovedMovement')
    .mockImplementation((token) =>
      token.id === peer.id ? peerFinished : Promise.resolve({ completed: true })
    );
  const receiving = app.receiveReceipt(
    {
      state: next,
      applied: { sceneRevision: next.sceneRevision, charactersRevision: next.revision },
      receipt: { kind: 'move', tokenId: own.id, motion: ownMotion },
    },
    {
      animate: true,
      command: {
        commandId: '00000000-0000-4000-8000-0000000000ab',
        kind: 'move',
        tokenId: own.id,
        observerTokenId: own.id,
        sceneRevision: state.sceneRevision + 1,
      },
    }
  );
  for (let check = 0; check < 20 && play.mock.calls.length < 2; check++)
    await new Promise((resolve) => setTimeout(resolve, 0));
  try {
    expect(play.mock.calls.map(([token]) => token.id).sort()).toEqual([own.id, peer.id].sort());
  } finally {
    releasePeer({ completed: true });
    await receiving;
    await app.destroy();
  }
});

test('the normal shared d20 button sends an owned host roll intent and never rolls a local face while awaiting acknowledgement', async () => {
  const { app, state, gameManager } = fixture();
  state.gameplay.commands.push('roll');
  state.gameplay.ownedTokens[0].availability.roll = { allowed: true, code: 'allowed' };
  await app.start();
  const sent = [];
  let release;
  app.connection.call = async (...args) => {
    sent.push(args);
    return new Promise((_resolve, reject) => {
      release = () => reject(new TypeError('Connection closed after page shutdown'));
    });
  };
  const actor = gameManager.placedTokens[0];
  const origin = { ...actor.world };
  document.querySelector('[data-sides="20"]').click();
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(sent).toHaveLength(1);
  expect(sent[0][0]).toBe('playerCommand');
  expect(sent[0][1][1]).toMatchObject({
    version: 1,
    observerTokenId: 'canonical-scout',
    tokenId: 'canonical-scout',
    kind: 'roll',
    payload: { expression: '1d20', mode: 'normal' },
  });
  expect(sent[0][1][1].payload).not.toHaveProperty('value');
  expect(document.querySelector('[data-dice-result]').textContent).toMatch(/host/i);
  expect(actor.world).toEqual(origin);
  await app.destroy();
  release();
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(gameManager.placedTokens).toEqual([]);
});

test('the interactive player application keeps the shared game UI and opens owned sheets without creating an unplaced world actor', async () => {
  const { gameManager, app, state, opened, wizardId } = fixture();
  await app.start(state);
  expect(gameManager.characterServices.sessionRole).toBe('player');
  expect(gameManager.placedTokens.map(({ id }) => id)).toEqual(['canonical-scout']);
  expect(document.querySelectorAll('[data-dice]')).toHaveLength(6);
  document.querySelector(`[data-assigned-character="${wizardId}"]`).click();
  expect(opened).toEqual([wizardId]);
  expect(document.querySelector('[aria-label="Active character"]').value).toBe('canonical-scout');
  expect(gameManager.placedTokens.map(({ id }) => id)).toEqual(['canonical-scout']);
  await app.destroy();
});

test('a host turn update enables attacks on the already-open player combat sheet', async () => {
  const { app, state, gameManager } = fixture();
  state.gameplay.turn = null;
  state.gameplay.commands.push('action.use', 'turn.end');
  const own = state.gameplay.ownedTokens[0];
  own.availability['action.use'] = { allowed: false, code: 'action-unavailable' };
  own.availability['turn.end'] = { allowed: false, code: 'not-your-turn' };
  own.economy.attacksAvailable = 0;
  await app.start();
  const token = gameManager.placedTokens[0];
  const sheet = new CharacterSheetWindow({ gameManager }).attach();
  const turnLabel = () => sheet.root.querySelector('.sheet-play-turn').textContent.trim();
  const attack = () => sheet.root.querySelector('[data-action-id="attack:unarmed"]');
  const endTurn = () => sheet.root.querySelector('[data-sheet-action="turn-end"]');
  try {
    await sheet.open(token);
    sheet.root.querySelector('[data-sheet-section="combat"]').click();
    expect(turnLabel()).toBe('No active turn');
    expect(attack().disabled).toBe(true);

    const started = copy(state);
    started.sceneRevision++;
    started.publicScene.assets = null;
    started.gameplay.turn = { active: true, number: 1, tokenId: token.id };
    const current = started.gameplay.ownedTokens[0];
    current.availability['action.use'] = { allowed: true, code: 'allowed' };
    current.availability['turn.end'] = { allowed: true, code: 'allowed' };
    current.economy.attacksAvailable = 1;
    current.availableActions = characterActionOptions(app.sheets.library, token).filter(
      ({ id }) => id === 'attack:unarmed'
    );
    await expect(app.showState(started)).resolves.toMatchObject({ applied: true });

    expect(gameManager.placedTokens[0]).toBe(token);
    expect(turnLabel()).toBe('Your turn');
    expect(attack().disabled).toBe(false);
    expect(endTurn().disabled).toBe(false);
  } finally {
    sheet.destroy();
    await app.destroy();
  }
});

test('the native owned sheet ends only its advertised active turn and preserves actor, camera and focused draft references', async () => {
  const { app, state, gameManager } = fixture();
  state.gameplay.commands.push('turn.end');
  state.gameplay.ownedTokens[0].availability['turn.end'] = { allowed: true, code: 'allowed' };
  await app.start();
  const token = gameManager.placedTokens[0];
  const sheet = new CharacterSheetWindow({ gameManager }).attach();
  await sheet.open(token);
  sheet.root.querySelector('[data-sheet-section="combat"]').click();
  await new Promise((resolve) => setTimeout(resolve, 0));
  const end = sheet.root.querySelector('[data-sheet-action="turn-end"]');
  expect(end).not.toBeNull();
  expect(end.disabled).toBe(false);
  expect(sheet.root.querySelector('[data-sheet-action="turn-start"]')).toBeNull();
  const draft = sheet.root.querySelector(
    '[data-sheet-identity-value][data-character-field="ancestry"]'
  );
  draft.focus();
  draft.value = 'Uncommitted draft';
  const camera = gameManager.threeSceneManager.snapshotView();
  const sent = [];
  app.connection.call = async (operation, [, command]) => {
    sent.push({ operation, command });
    const accepted = JSON.parse(JSON.stringify(state));
    accepted.sceneRevision++;
    accepted.publicScene.assets = null;
    accepted.gameplay.turn.tokenId = null;
    accepted.gameplay.ownedTokens[0].availability['turn.end'] = {
      allowed: false,
      code: 'not-your-turn',
    };
    return {
      version: 1,
      commandId: command.commandId,
      outcome: 'applied',
      applied: { sceneRevision: accepted.sceneRevision, charactersRevision: accepted.revision },
      receipt: { kind: 'turn.end', tokenId: token.id },
      state: accepted,
    };
  };
  end.click();
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({
    operation: 'playerCommand',
    command: { kind: 'turn.end', tokenId: token.id, payload: {} },
  });
  expect(gameManager.placedTokens[0]).toBe(token);
  expect(gameManager.threeSceneManager.snapshotView()).toBe(camera);
  expect(
    sheet.root.querySelector('[data-sheet-identity-value][data-character-field="ancestry"]')
  ).toBe(draft);
  expect(draft.value).toBe('Uncommitted draft');
  expect(sheet.root.querySelector('[data-sheet-action="turn-end"]').disabled).toBe(true);
  sheet.destroy();
  await app.destroy();
});

test('native player ability checks send the selected host roll mode and show a denial without a client-side roll or budget change', async () => {
  const { app, state, gameManager } = fixture();
  state.gameplay.commands.push('roll');
  state.gameplay.ownedTokens[0].availability.roll = { allowed: true, code: 'allowed' };
  await app.start();
  const sheet = new CharacterSheetWindow({ gameManager }).attach();
  await sheet.open(gameManager.placedTokens[0]);
  sheet.root.querySelector('[data-sheet-section="noncombat"]').click();
  await new Promise((resolve) => setTimeout(resolve, 0));
  sheet.root.querySelector('[data-roll-mode="advantage"]').click();
  const button = sheet.root.querySelector('[data-sheet-action="roll"][data-roll-kind="ability"]');
  expect(button.disabled).toBe(false);
  const sent = [];
  app.connection.call = async (_operation, [, command]) => {
    sent.push(command);
    throw Object.assign(new Error('The host denied this check'), { status: 422, code: 'blocked' });
  };
  button.click();
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({
    kind: 'roll',
    tokenId: 'canonical-scout',
    payload: { mode: 'advantage', expression: expect.stringMatching(/^1d20/) },
  });
  expect(sent[0].payload).not.toHaveProperty('value');
  expect(sheet.root.textContent).toContain('The host denied this check');
  expect(app.input.movementBudget(gameManager.placedTokens[0]).remainingFeet).toBe(30);
  expect(gameManager.characterServices.combat).toBeNull();
  sheet.destroy();
  await app.destroy();
});

test('native player action cards spend no local resources and reconcile the exact host action budget', async () => {
  const { app, state, gameManager } = fixture();
  state.gameplay.commands.push('action.use');
  state.gameplay.ownedTokens[0].availability['action.use'] = { allowed: true, code: 'allowed' };
  state.gameplay.ownedTokens[0].availableActions = [
    characterActionOptions(app.sheets.library, {
      characterSheetId: state.publicScene.actors[0].characterId,
    }).find((action) => action.id === 'dash'),
  ];
  await app.start();
  const token = gameManager.placedTokens[0];
  const origin = { ...token.world };
  const sheet = new CharacterSheetWindow({ gameManager }).attach();
  await sheet.open(token);
  sheet.root.querySelector('[data-sheet-section="combat"]').click();
  const button = sheet.root.querySelector(
    '[data-sheet-action="use-action"][data-action-id="dash"]'
  );
  expect(button.disabled).toBe(false);
  const sent = [];
  app.connection.call = async (_operation, [, command]) => {
    sent.push(command);
    const accepted = JSON.parse(JSON.stringify(state));
    accepted.sceneRevision++;
    accepted.publicScene.assets = null;
    const own = accepted.gameplay.ownedTokens[0];
    own.availableActions = [];
    own.economy.actions = 0;
    own.movement = { spentFeet: 0, remainingFeet: 60, allowanceFeet: 60 };
    return {
      version: 1,
      commandId: command.commandId,
      outcome: 'applied',
      applied: { sceneRevision: accepted.sceneRevision, charactersRevision: accepted.revision },
      receipt: {
        kind: 'action.use',
        tokenId: token.id,
        actionId: 'dash',
        cost: 'action',
        budget: { movementSpentFeet: 0, movementRemainingFeet: 60, movementAllowanceFeet: 60 },
      },
      state: accepted,
    };
  };
  button.click();
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({
    kind: 'action.use',
    payload: { actionId: 'dash', choice: {} },
  });
  expect(sent[0].payload).not.toHaveProperty('costFeet');
  expect(token.world).toEqual(origin);
  expect(app.input.movementBudget(token).remainingFeet).toBe(60);
  expect(
    sheet.root.querySelector('[data-sheet-action="use-action"][data-action-id="dash"]').disabled
  ).toBe(true);
  expect(gameManager.characterServices.combat).toBeNull();
  sheet.destroy();
  await app.destroy();
});

test('a native player attack opens the native target overlay and submits only visible target allocation intent', async () => {
  const { app, state, gameManager } = fixture();
  state.gameplay.commands.push('action.use');
  state.gameplay.ownedTokens[0].availability['action.use'] = { allowed: true, code: 'allowed' };
  state.gameplay.ownedTokens[0].availableActions = [
    characterActionOptions(app.sheets.library, {
      characterSheetId: state.publicScene.actors[0].characterId,
    }).find(({ id }) => id === 'attack:unarmed'),
  ];
  state.publicScene.actors.push({
    ...state.publicScene.actors[0],
    id: 'visible-guard',
    name: 'Visible guard',
    owned: false,
    characterId: null,
    type: 'knight',
    gridX: 2,
    pose: { kind: 'ground', world: { x: 2.5, y: 0, z: 1.5 } },
  });
  await app.start();
  const sheet = new CharacterSheetWindow({ gameManager }).attach();
  await sheet.open(gameManager.placedTokens[0]);
  sheet.root.querySelector('[data-sheet-section="combat"]').click();
  const sent = [];
  app.connection.call = async (_operation, [, command]) => {
    sent.push(command);
    throw Object.assign(new Error('Host rejected the action without spending resources'), {
      status: 422,
      code: 'blocked',
    });
  };
  sheet.root.querySelector('[data-action-id="attack:unarmed"]').click();
  await new Promise((resolve) => setTimeout(resolve, 0));
  const target = document.querySelector('[data-target-token="visible-guard"]');
  expect(target).not.toBeNull();
  target.click();
  document.querySelector('[data-target-action="confirm"]').click();
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({
    kind: 'action.use',
    tokenId: 'canonical-scout',
    payload: {
      actionId: 'attack:unarmed',
      targeting: { targets: [{ tokenId: 'visible-guard', count: 1 }] },
    },
  });
  expect(sent[0].payload.targeting).not.toHaveProperty('willingConfirmed');
  expect(sheet.root.textContent).toContain('Host rejected the action without spending resources');
  expect(app.input.movementBudget(gameManager.placedTokens[0]).spentFeet).toBe(0);
  expect(gameManager.placedTokens[1].characterSheetId).toBeUndefined();
  sheet.destroy();
  await app.destroy();
});

test('an expired host gameplay session clears native actors and sheets instead of leaving actionable stale player data', async () => {
  const { app, gameManager } = fixture();
  await app.start();
  const token = gameManager.placedTokens[0];
  const sheet = new CharacterSheetWindow({ gameManager }).attach();
  await sheet.open(token);
  app.connection.call = async () => {
    throw Object.assign(new Error('Player session expired'), { status: 401 });
  };
  await expect(app.input.requestMove(token, { gridX: 2, gridY: 1 })).rejects.toThrow('expired');
  expect(gameManager.placedTokens).toEqual([]);
  expect(gameManager.threeSceneManager.scene.visible).toBe(false);
  expect(sheet.root.hidden).toBe(true);
  expect(document.querySelector('[aria-label="Active character"]').disabled).toBe(true);
  expect(document.querySelector('[data-sides="20"]').disabled).toBe(true);
  expect(app.state.profile.role).toBe('player');
  sheet.destroy();
  await app.destroy();
});

test('native player rotation submits facing intent and changes the visual only after a validated host acknowledgement', async () => {
  const { app, state, gameManager } = fixture();
  state.gameplay.commands.push('facing');
  state.gameplay.ownedTokens[0].availability.facing = { allowed: true, code: 'allowed' };
  await app.start();
  const token = gameManager.placedTokens[0];
  const gesture = new TokenFacingGesture(new InteractionManager(gameManager));
  expect(gesture.canFace(token)).toBe(true);
  const sent = [];
  let release;
  app.connection.call = async (_operation, [, command]) => {
    sent.push(command);
    return new Promise((resolve) => {
      release = resolve;
    });
  };
  const rotated = gameManager.tokenManager.rotateToken(token, Math.PI / 4);
  expect(token.facingAngle).toBe(0);
  expect(sent[0]).toMatchObject({
    kind: 'facing',
    tokenId: token.id,
    payload: { angle: Math.PI / 4 },
  });
  const accepted = JSON.parse(JSON.stringify(state));
  accepted.sceneRevision++;
  accepted.publicScene.assets = null;
  accepted.publicScene.actors[0].facingAngle = Math.PI / 4;
  release({
    version: 1,
    commandId: sent[0].commandId,
    outcome: 'applied',
    applied: { sceneRevision: accepted.sceneRevision, charactersRevision: accepted.revision },
    receipt: { kind: 'facing', tokenId: token.id, facingAngle: Math.PI / 4 },
    state: accepted,
  });
  await rotated;
  expect(gameManager.placedTokens[0]).toBe(token);
  expect(token.facingAngle).toBe(Math.PI / 4);
  expect(app.input.movementBudget(token).spentFeet).toBe(0);
  await app.destroy();
});

test('native player movement settings remain unchanged until the host accepts the selected pace', async () => {
  const { app, state, gameManager } = fixture();
  state.gameplay.commands.push('movement.settings');
  state.gameplay.ownedTokens[0].availability['movement.settings'] = {
    allowed: true,
    code: 'allowed',
  };
  await app.start();
  const token = gameManager.placedTokens[0];
  const sheet = new CharacterSheetWindow({ gameManager }).attach();
  await sheet.open(token);
  const button = sheet.root.querySelector('[data-sheet-action="movement-mode"][data-mode="run"]');
  expect(button.disabled).toBe(false);
  let release;
  const sent = [];
  app.connection.call = async (_operation, [, command]) => {
    sent.push(command);
    return new Promise((resolve) => {
      release = resolve;
    });
  };
  button.click();
  await Promise.resolve();
  expect(token.movementSettings.mode).toBe('walk');
  expect(sent[0]).toMatchObject({ kind: 'movement.settings', payload: { mode: 'run' } });
  const accepted = JSON.parse(JSON.stringify(state));
  accepted.sceneRevision++;
  accepted.publicScene.assets = null;
  accepted.publicScene.actors[0].movement.mode = 'run';
  release({
    version: 1,
    commandId: sent[0].commandId,
    outcome: 'applied',
    applied: { sceneRevision: accepted.sceneRevision, charactersRevision: accepted.revision },
    receipt: {
      kind: 'movement.settings',
      tokenId: token.id,
      movement: { mode: 'run', type: 'default' },
    },
    state: accepted,
  });
  await app.commands.idle;
  expect(token.movementSettings.mode).toBe('run');
  expect(app.input.movementBudget(token).spentFeet).toBe(0);
  sheet.destroy();
  await app.destroy();
});

test('native player Stand Up uses the host capability and reconciles its exact cost without changing HP or locally spending movement', async () => {
  const { app, state, gameManager } = fixture();
  state.gameplay.commands.push('stand');
  state.gameplay.ownedTokens[0].availability.stand = {
    allowed: true,
    code: 'allowed',
    costFeet: 15,
  };
  state.publicScene.actors[0].flags.prone = true;
  const record = state.records.find(
    ({ key }) => key === `taverntable.character.v1.${state.publicScene.actors[0].characterId}`
  );
  record.value = JSON.stringify({ ...JSON.parse(record.value), conditions: ['prone'] });
  state.revision++;
  state.sceneRevision++;
  await app.start();
  const token = gameManager.placedTokens[0];
  const hp = { ...app.sheets.library.get(token.characterSheetId).hp };
  const sheet = new CharacterSheetWindow({ gameManager }).attach();
  await sheet.open(token);
  const stand = sheet.root.querySelector('[data-sheet-action="stand-up"]');
  expect(stand.disabled).toBe(false);
  app.connection.call = async (_operation, [, command]) => {
    expect(command).toMatchObject({ kind: 'stand', tokenId: token.id, payload: {} });
    const accepted = JSON.parse(JSON.stringify(state));
    accepted.sceneRevision++;
    accepted.revision++;
    accepted.publicScene.assets = null;
    accepted.publicScene.actors[0].flags.prone = false;
    accepted.gameplay.ownedTokens[0].movement = {
      spentFeet: 15,
      remainingFeet: 15,
      allowanceFeet: 30,
    };
    const saved = accepted.records.find(({ key }) => key === record.key);
    saved.value = JSON.stringify({ ...JSON.parse(saved.value), conditions: [] });
    return {
      version: 1,
      commandId: command.commandId,
      outcome: 'applied',
      applied: { sceneRevision: accepted.sceneRevision, charactersRevision: accepted.revision },
      receipt: {
        kind: 'stand',
        tokenId: token.id,
        costFeet: 15,
        budget: { movementSpentFeet: 15, movementRemainingFeet: 15, movementAllowanceFeet: 30 },
      },
      state: accepted,
    };
  };
  stand.click();
  await app.commands.idle;
  expect(app.input.movementBudget(token).spentFeet).toBe(15);
  expect(app.sheets.library.get(token.characterSheetId).conditions).toEqual([]);
  expect(app.sheets.library.get(token.characterSheetId).hp).toEqual(hp);
  sheet.destroy();
  await app.destroy();
});

test('native player flight commands send host intent and reconcile the saved airborne pose without local takeoff or spending', async () => {
  const { app, state, gameManager } = fixture();
  const restoreFiles = installHumanoidAssetFiles();
  delete gameManager.__threeTestDouble;
  state.gameplay.commands.push('flight.takeoff');
  state.gameplay.ownedTokens[0].availability['flight.takeoff'] = {
    allowed: true,
    code: 'allowed',
    costFeet: 5,
  };
  try {
    await app.start();
    const token = gameManager.placedTokens[0];
    expect(app.input.radialAvailability(token)['take-flight'].allowed).toBe(true);
    app.connection.call = async (_operation, [, command]) => {
      expect(command).toMatchObject({ kind: 'flight.takeoff', payload: {} });
      expect(token.world.y).toBe(0);
      const accepted = JSON.parse(JSON.stringify(state));
      accepted.sceneRevision++;
      accepted.publicScene.assets = null;
      accepted.publicScene.actors[0].pose = { kind: 'flight', world: { x: 1.5, y: 1, z: 1.5 } };
      accepted.publicScene.actors[0].flags.flightActive = true;
      accepted.gameplay.ownedTokens[0].movement = {
        spentFeet: 5,
        remainingFeet: 25,
        allowanceFeet: 30,
      };
      return {
        version: 1,
        commandId: command.commandId,
        outcome: 'applied',
        applied: { sceneRevision: accepted.sceneRevision, charactersRevision: accepted.revision },
        receipt: {
          kind: 'flight.takeoff',
          tokenId: token.id,
          costFeet: 5,
          budget: { movementSpentFeet: 5, movementRemainingFeet: 25, movementAllowanceFeet: 30 },
        },
        state: accepted,
      };
    };
    await GameManager.prototype.applyTokenCommand.call(gameManager, token, 'take-flight');
    expect(token.world.y).toBe(1);
    expect(token.flightActive).toBe(true);
    expect(app.input.movementBudget(token).spentFeet).toBe(5);
  } finally {
    await app.destroy();
    restoreFiles();
  }
}, 30000);

test('opening an owned world sheet cannot rebind the canonical actor to a different saved record through the native library selector', async () => {
  const { app, gameManager, wizardId } = fixture();
  await app.start();
  const token = gameManager.placedTokens[0];
  const original = token.characterSheetId;
  const sheet = new CharacterSheetWindow({ gameManager }).attach();
  await sheet.open(token);
  const select = sheet.characterContent.librarySelect;
  expect(select.disabled).toBe(true);
  select.value = wizardId;
  select.dispatchEvent(new Event('change', { bubbles: true }));
  await Promise.resolve();
  expect(token.characterSheetId).toBe(original);
  expect(app.state.observerTokenId).toBe(token.id);
  expect(gameManager.placedTokens).toHaveLength(1);
  sheet.destroy();
  await app.destroy();
});

test('direct native token registration cannot create phantom actors or canonical counters in the public player world', async () => {
  const { app, gameManager } = fixture();
  await app.start();
  const actor = gameManager.placedTokens[0];
  const nextId = gameManager.tokenManager._nextTokenId;
  const counters = [...gameManager.tokenManager._tokenTypeCounts];
  const creature = gameManager.tokenManager.createCreatureByType('knight');
  expect(() => gameManager.tokenManager.addTokenToCollection(creature, 2, 2, 'knight')).toThrow(
    /host|grant|authorized/i
  );
  expect(gameManager.placedTokens).toEqual([actor]);
  expect(gameManager.tokenManager._nextTokenId).toBe(nextId);
  expect([...gameManager.tokenManager._tokenTypeCounts]).toEqual(counters);
  await app.destroy();
});

test.each(['beginForwardMovement', 'beginBackwardMovement', 'beginRotation'])(
  'native %s cannot start a local rules/timing controller for a public player actor',
  async (method) => {
    const { app, gameManager } = fixture();
    await app.start();
    const token = gameManager.placedTokens[0];
    const placement = { ...token.world };
    expect(() => gameManager.token3DAdapter[method](token)).toThrow(/host|completed|intent/i);
    expect(token.world).toEqual(placement);
    expect(app.input.movementBudget(token).spentFeet).toBe(0);
    await app.destroy();
  }
);

test('an older authorized response cannot rewind saved character records or the rendered actor', async () => {
  const { gameManager, app, state } = fixture();
  await app.start();
  const newer = JSON.parse(JSON.stringify(state));
  const characterId = newer.publicScene.actors[0].characterId;
  const record = newer.records.find(({ key }) => key === `taverntable.character.v1.${characterId}`);
  record.value = JSON.stringify({ ...JSON.parse(record.value), name: 'Ranger' });
  newer.revision++;
  newer.sceneRevision++;
  newer.publicScene.assets = null;
  newer.publicScene.actors[0].name = 'Ranger';
  newer.publicScene.actors[0].gridX = 2;
  newer.publicScene.actors[0].pose.world.x = 2.5;
  await app.showState(newer);
  expect(await app.showState(state)).toEqual({ applied: false, reason: 'stale-snapshot' });
  expect(app.sheets.library.get(characterId).name).toBe('Ranger');
  expect(
    document.querySelector(`[data-player-character="${characterId}"] > summary`).textContent
  ).toBe('Ranger');
  expect(gameManager.placedTokens[0].world.x).toBe(2.5);
  await app.destroy();
});

test('switching the active character clears old sightings and ignores a late response for a superseded observer', async () => {
  const { gameManager, app, state, wizardId } = fixture();
  state.observers.push({
    id: 'canonical-wizard',
    name: 'Wizard',
    characterId: wizardId,
    mapId: 'main',
  });
  await app.start();
  const responses = [];
  app.connection.call = () => new Promise((resolve) => responses.push(resolve));
  const oldRequest = app.chooseObserver('canonical-wizard');
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(gameManager.placedTokens).toEqual([]);
  const currentRequest = app.chooseObserver('canonical-scout');
  await new Promise((resolve) => setTimeout(resolve, 0));
  responses[1](state);
  await currentRequest;
  const wizardState = JSON.parse(JSON.stringify(state));
  wizardState.observerTokenId = 'canonical-wizard';
  wizardState.publicScene.presentation.focusTokenId = 'canonical-wizard';
  Object.assign(wizardState.publicScene.actors[0], {
    id: 'canonical-wizard',
    characterId: wizardId,
    name: 'Wizard',
  });
  responses[0](wizardState);
  expect(await oldRequest).toEqual({ applied: false, reason: 'superseded-selection' });
  expect(app.state.observerTokenId).toBe('canonical-scout');
  expect(gameManager.placedTokens.map(({ id }) => id)).toEqual(['canonical-scout']);
  await app.destroy();
});

test('unadvertised facing cannot mutate the player creature locally, while ordinary creature selection remains available', async () => {
  const { app, gameManager } = fixture();
  await app.start();
  const token = gameManager.placedTokens[0];
  const before = token.facingAngle;
  const gesture = new TokenFacingGesture(new InteractionManager(gameManager));
  expect(gesture.canFace(token)).toBe(false);
  expect(() => gameManager.tokenManager.rotateToken(token, Math.PI / 4)).toThrow('host-authorized');
  expect(token.facingAngle).toBe(before);
  expect(gameManager.token3DAdapter.getSelectedToken()).toBe(token);
  await app.destroy();
});

test('a placed owned character keeps normal sheet sections and camera focus without becoming a DM or changing observers', async () => {
  const { app, gameManager } = fixture();
  await app.start();
  const token = gameManager.placedTokens[0];
  gameManager.threeSceneManager.setCameraTarget = (x, z, y) =>
    gameManager.threeSceneManager.restoreView({
      ...gameManager.threeSceneManager.snapshotView(),
      target: { x, y, z },
    });
  const sheet = new CharacterSheetWindow({ gameManager }).attach();
  await sheet.open(token);
  expect(sheet.root.querySelector('main').textContent).not.toContain('could not be displayed');
  expect(sheet.root.querySelector('[data-sheet-section="combat"]').disabled).toBe(false);
  expect(sheet.root.querySelector('[data-sheet-section="noncombat"]').disabled).toBe(false);
  expect(sheet.root.textContent).not.toContain('could not be displayed');
  expect(gameManager.threeSceneManager.snapshotView().target).toEqual(token.world);
  expect(app.state.observerTokenId).toBe('canonical-scout');
  expect(gameManager.characterServices.sessionRole).toBe('player');
  expect(gameManager.sceneAutosave).toBeUndefined();
  sheet.destroy();
  await app.destroy();
});

test('player play sections show the native action cards and authoritative movement without exposing DM turn corrections', async () => {
  const { app, gameManager, state } = fixture();
  state.gameplay.ownedTokens[0].movement = { spentFeet: 25, remainingFeet: 5 };
  await app.start();
  const sheet = new CharacterSheetWindow({ gameManager }).attach();
  await sheet.open(gameManager.placedTokens[0]);
  sheet.root.querySelector('[data-sheet-section="combat"]').click();
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(sheet.root.querySelector('[aria-label="Combat play"]')).not.toBeNull();
  expect(sheet.root.querySelector('[aria-label="Movement remaining"]').textContent).toBe('5');
  expect(sheet.root.querySelector('[aria-label="DM remaining movement"]')).toBeNull();
  const action = sheet.root.querySelector('[data-sheet-action="use-action"]');
  expect(action).not.toBeNull();
  expect(action.disabled).toBe(true);
  sheet.root.querySelector('[data-sheet-section="noncombat"]').click();
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(sheet.root.querySelector('[aria-label="Non-combat play"]')).not.toBeNull();
  expect(sheet.root.querySelectorAll('.sheet-play-roll-card').length).toBeGreaterThan(20);
  expect(gameManager.characterServices.combat).toBeNull();
  sheet.destroy();
  await app.destroy();
});

test('a revoked observer recovers only through a fresh authorized default, not a borrowed local viewpoint', async () => {
  const { app, gameManager, state, wizardId } = fixture();
  state.observers.push({
    id: 'canonical-wizard',
    name: 'Wizard',
    characterId: wizardId,
    mapId: 'main',
  });
  await app.start();
  const calls = [];
  app.connection.call = async (_operation, [options]) => {
    calls.push(options);
    if (Object.hasOwn(options, 'observerTokenId'))
      throw Object.assign(new Error('Observer unavailable'), { status: 403 });
    return { ...state, observers: [state.observers[0]] };
  };
  await app.chooseObserver('canonical-wizard');
  expect(calls).toEqual([
    { observerTokenId: 'canonical-wizard', presentationVersion: 1 },
    { observerTokenId: 'canonical-wizard', presentationVersion: 1 },
    { presentationVersion: 1 },
  ]);
  expect(app.state.observerTokenId).toBe('canonical-scout');
  expect(document.querySelector('[aria-label="Active character"]').options).toHaveLength(1);
  expect(gameManager.placedTokens.map(({ id }) => id)).toEqual(['canonical-scout']);
  await app.destroy();
});

test('an invalid observer projection fails visibly and clears old sightings before any unauthorized actor can render', async () => {
  const { app, gameManager, state } = fixture();
  await app.start();
  const invalid = JSON.parse(JSON.stringify(state));
  invalid.sceneRevision++;
  invalid.observerTokenId = 'not-an-assigned-observer';
  invalid.publicScene.presentation.focusTokenId = invalid.observerTokenId;
  await expect(app.showState(invalid)).rejects.toThrow('observer');
  expect(gameManager.placedTokens).toEqual([]);
  expect(gameManager.threeSceneManager.scene.visible).toBe(false);
  await app.destroy();
});

test('expired player access closes sheets and clears the map instead of leaving an interactive cached scene', async () => {
  const { app, gameManager } = fixture();
  let notice;
  app.connection.subscribe = (listener) => {
    notice = listener;
    return () => {};
  };
  await app.start();
  app.connection.call = async () => {
    throw Object.assign(new Error('Player access expired'), { status: 401 });
  };
  notice({ type: 'campaign', campaignId: 'campaign' });
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(gameManager.placedTokens).toEqual([]);
  expect(gameManager.threeSceneManager.scene.visible).toBe(false);
  expect(document.querySelector('[aria-label="Active character"]').disabled).toBe(true);
  expect(document.querySelector('[aria-label="Player session status"]').textContent).toContain(
    'expired'
  );
  expect(document.getElementById('saved-character-roster').textContent).toContain('Reconnect');
  await expect(app.showSheet(app.state.publicScene.actors[0].characterId)).rejects.toThrow('ended');
  await app.destroy();
});

test('overlapping accepted snapshots keep the newest command revisions and budget as well as the rendered pose', async () => {
  const { app, gameManager, state } = fixture();
  await app.start();
  const second = JSON.parse(JSON.stringify(state));
  second.sceneRevision = 2;
  second.publicScene.assets = null;
  second.publicScene.actors[0].gridX = 2;
  second.publicScene.actors[0].pose.world.x = 2.5;
  const latest = JSON.parse(JSON.stringify(second));
  latest.sceneRevision = 3;
  latest.publicScene.actors[0].gridX = 3;
  latest.publicScene.actors[0].pose.world.x = 3.5;
  latest.gameplay.ownedTokens[0].movement = { spentFeet: 20, remainingFeet: 10 };
  await Promise.all([app.showState(second), app.showState(latest)]);
  expect(app.state.sceneRevision).toBe(3);
  expect(gameManager.placedTokens[0].world.x).toBe(3.5);
  expect(app.input.movementAllowance(gameManager.placedTokens[0])).toBe(10);
  await app.destroy();
});

test('player creature actions are host-gated instead of falling back to local pose or condition changes', async () => {
  const { app, gameManager } = fixture();
  await app.start();
  const token = gameManager.placedTokens[0];
  const manager = new GameManager({ cols: 5, rows: 5 });
  manager.characterServices = gameManager.characterServices;
  manager.playerInput = app.input;
  await expect(manager.applyTokenCommand(token, 'take-flight')).rejects.toThrow('host-authorized');
  expect(token.conditions).toEqual([]);
  const availability = app.input.radialAvailability(token);
  expect(app.input.canOpenRadial(token)).toBe(true);
  expect(availability['character-sheet'].allowed).toBe(true);
  expect(availability['take-flight'].allowed).toBe(false);
  await app.destroy();
});

test('opening another assigned sheet switches the active player viewpoint instead of roaming to an unassigned sprite', async () => {
  const { app, gameManager } = fixture();
  await app.start();
  const current = gameManager.placedTokens[0];
  const second = {
    ...current,
    id: 'hero-2',
    owned: true,
    characterSheetId: 'hero-character-2',
    world: { x: 7, y: 0, z: 8 },
  };
  gameManager.placedTokens.push(second);
  app.state.observers.push({
    id: second.id,
    name: 'Second hero',
    characterId: second.characterSheetId,
    mapId: current.mapId,
  });
  gameManager.publicPlayerPresentation.visibleIds.add(second.id);
  const chooseObserver = jest.spyOn(app, 'chooseObserver').mockResolvedValue(true);

  await app.input.focus(second);
  expect(chooseObserver).toHaveBeenCalledWith(second.id);

  const unassigned = { ...second, id: 'dragon', owned: false };
  await expect(app.input.focus(unassigned)).rejects.toThrow(/assigned/i);
  await app.destroy();
});

test('a player cannot browse a different authorized map away from the active character', async () => {
  const { app, state } = fixture();
  state.maps.push({ id: 'adjacent', name: 'Adjacent chamber' });
  await app.start();

  await expect(app.chooseArea('adjacent')).rejects.toThrow(/active assigned character/i);
  await app.destroy();
});

test('layered-floor movement previews use the exact host budget, not the owned sheet speed', async () => {
  const { app, gameManager, state } = fixture();
  const terrain = new TerrainEngine(5, 5);
  terrain.addVolume({
    id: 'platform',
    layerId: 'platform',
    bounds: { min: { x: 15, y: 0, z: 15 }, max: { x: 25, y: 5, z: 25 } },
  });
  state.publicScene.assets.maps[0].terrain.geometry = terrain.geometry.save();
  state.gameplay.ownedTokens[0].movement = { spentFeet: 25, remainingFeet: 5 };
  await app.start();
  const range = gameManager.token3DAdapter.getTokenMovementRange(gameManager.placedTokens[0]);
  expect(getSurfaceRoute(range, 2, 1, { heightFeet: 0 })).not.toBeNull();
  expect(getSurfaceRoute(range, 3, 1, { heightFeet: 0 })).toBeNull();
  await app.destroy();
});

test('a DM relocation follows the same active character into its new area without borrowing another observer', async () => {
  const { app, gameManager, state } = fixture();
  await app.start();
  const moved = JSON.parse(JSON.stringify(state));
  moved.sceneRevision++;
  const upper = JSON.parse(JSON.stringify(moved.publicScene.assets.maps[0]));
  upper.id = 'upper';
  upper.name = 'Upper floor';
  upper.originFeet.y = 10;
  moved.publicScene.assets.maps.push(upper);
  moved.publicScene.assetKey = 'two-map-assets';
  moved.maps.push({ id: 'upper', name: 'Upper floor' });
  moved.observers[0].mapId = 'upper';
  moved.publicScene.actors[0].mapId = 'upper';
  const calls = [];
  app.connection.call = async (_operation, [options]) => {
    calls.push(options);
    return {
      ...moved,
      publicScene: {
        ...moved.publicScene,
        presentation: {
          ...moved.publicScene.presentation,
          mapId: Object.hasOwn(options, 'mapId') ? 'main' : 'upper',
        },
      },
    };
  };
  await app.refresh();
  expect(calls.at(-1)).toEqual({ observerTokenId: 'canonical-scout', presentationVersion: 1 });
  expect(app.state.observerTokenId).toBe('canonical-scout');
  expect(gameManager.campaignMapId).toBe('upper');
  expect(document.querySelector('[aria-label="Location area"]').value).toBe('upper');
  await app.destroy();
});
