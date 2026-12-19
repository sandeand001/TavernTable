import { readFileSync } from 'node:fs';
import path from 'node:path';
import PlayerTargetingController from '../../../src/ui/sessions/PlayerTargetingController.js';
import { preparePlayerApplication } from '../../../src/ui/sessions/PlayerApplication.js';
import { createPlayerAuthorityTable } from '../../helpers/playerAuthority.js';
import { createCampaignBoard } from '../../helpers/campaignBoard.js';
import { performPlayAction } from '../../../src/ui/characters/playActions.js';

test('the real projected Fly action selects visible canonical targets without guessing foreign tags or requesting willingness consent', async () => {
  const table = await createPlayerAuthorityTable({
    characterUpdates: { classId: 'wizard', level: 5 },
    spells: ['spell:fly'],
    visibleNPC: true,
  });
  let app;
  let picker;
  try {
    const root = path.resolve(__dirname, '..', '..', '..');
    document.body.innerHTML = new DOMParser().parseFromString(
      readFileSync(path.join(root, 'index.html'), 'utf8'),
      'text/html'
    ).body.innerHTML;
    const gameManager = createCampaignBoard(null);
    app = await preparePlayerApplication({
      gameManager,
      connection: table.connection,
      identity: { role: 'player' },
      resources: { catalog: async () => table.catalog, close() {} },
    });
    await app.start();
    const own = gameManager.placedTokens.find(({ id }) => id === 'token-1');
    const foreign = gameManager.placedTokens.find(({ id }) => id === 'token-2');
    expect(foreign).not.toHaveProperty('characterSheetId');
    expect(foreign).not.toHaveProperty('allegiance');
    const action = app.state.gameplay.ownedTokens[0].availableActions.find(
      (entry) => entry.targeting?.requiresWilling
    );
    expect(action).toBeDefined();
    const previewFacing = (gameManager.token3DAdapter.previewCombatFacing = jest.fn());
    picker = new PlayerTargetingController({ gameManager, getState: () => app.state });
    const choosing = picker.choose(own, action, { slotLevel: 3 });
    expect(document.querySelector('[data-target-willing]')).toBeNull();
    document.querySelector('[data-target-token="token-2"]').click();
    expect(previewFacing).toHaveBeenLastCalledWith(own, foreign, null);
    document.querySelector('[data-target-action="confirm"]').click();
    const intent = await choosing;
    expect(intent).toMatchObject({
      choice: { slotLevel: 3 },
      targeting: { targets: [{ tokenId: 'token-2', count: 1 }] },
    });
    expect(intent.targeting).not.toHaveProperty('willingConfirmed');
    expect(previewFacing).toHaveBeenLastCalledWith(own, foreign, null);
    picker.finish();
    expect(previewFacing).toHaveBeenLastCalledWith(own);
    expect(app.input.movementBudget(own).spentFeet).toBe(0);
    expect(own.id).toBe('token-1');
    expect(app.state.observerTokenId).toBe('token-1');
    expect(
      gameManager.threeSceneManager.scene.getObjectByName('TargetingAndSpellAreas')
    ).toBeTruthy();
  } finally {
    picker?.destroy();
    if (app) await app.destroy();
    await table.close();
    document.body.replaceChildren();
    delete document.body.dataset.sessionRole;
  }
}, 30000);

test('the assigned player selects repeated targets once and submits separate ordered attack uses', async () => {
  const table = await createPlayerAuthorityTable({
    characterUpdates: { classId: 'fighter', level: 20 },
    visibleNPC: true,
    playerCount: 2,
  });
  let app;
  try {
    const root = path.resolve(__dirname, '..', '..', '..');
    document.body.innerHTML = new DOMParser().parseFromString(
      readFileSync(path.join(root, 'index.html'), 'utf8'),
      'text/html'
    ).body.innerHTML;
    const gameManager = createCampaignBoard(null);
    app = await preparePlayerApplication({
      gameManager,
      connection: table.connection,
      identity: { role: 'player' },
      resources: { catalog: async () => table.catalog, close() {} },
    });
    await app.start();
    const token = gameManager.placedTokens.find(({ id }) => id === 'token-1');
    const target = gameManager.placedTokens.find(({ id }) => id === 'token-2');
    app.input.ownedToken(token).attackRolls = [
      { sequence: 'previous-roll', label: 'Unarmed strike', targetId: 'token-3', result: 'hit' },
    ];
    const previewFacing = jest.spyOn(gameManager.token3DAdapter, 'previewCombatFacing');
    const picker = app.input.targeting;
    const send = jest.spyOn(app.input.commands, 'send').mockResolvedValue({
      outcome: 'applied',
      receipt: { visualDeferred: true },
    });
    const context = {
      token,
      characterId: token.characterSheetId,
      gameManager,
      services: { playerGameplay: app.input },
      rollStatus: document.createElement('p'),
      render: jest.fn(),
      _run: jest.fn(),
      _failure: jest.fn(),
    };
    const run = performPlayAction(context, 'attack:unarmed');
    expect(picker.root.textContent).toContain('0 of 4 attacks selected');
    expect(picker.root.querySelector('[data-target-token="token-1"]')).toBeNull();
    expect(app.state.publicScene.actors.some(({ id }) => id === 'token-3')).toBe(true);
    expect(picker.root.querySelector('[data-target-token="token-3"]')).toBeNull();
    picker.root.querySelector('[data-target-token="token-2"]').click();
    expect(previewFacing).toHaveBeenLastCalledWith(token, target, null);
    picker.root.querySelector('[data-target-token="token-2"]').click();
    expect(send).not.toHaveBeenCalled();
    picker.root.querySelector('[data-target-action="confirm"]').click();
    await run;
    expect(send).toHaveBeenCalledTimes(2);
    for (const [kind, actor, payload] of send.mock.calls) {
      expect([kind, actor]).toEqual(['action.use', 'token-1']);
      expect(payload).toMatchObject({
        actionId: 'attack:unarmed',
        targeting: { targets: [{ tokenId: 'token-2', count: 1 }] },
        queueAttack: true,
      });
    }
    expect(context._failure).not.toHaveBeenCalled();
  } finally {
    if (app) await app.destroy();
    await table.close();
    document.body.replaceChildren();
    delete document.body.dataset.sessionRole;
  }
}, 30000);

test('the native player area picker converts an authorized map-local destination to campaign targeting coordinates without local action costs', async () => {
  const table = await createPlayerAuthorityTable({
    characterUpdates: { classId: 'wizard', level: 5 },
    spells: ['spell:fireball', 'spell:lightning-bolt'],
  });
  let app;
  let picker;
  try {
    const root = path.resolve(__dirname, '..', '..', '..');
    document.body.innerHTML = new DOMParser().parseFromString(
      readFileSync(path.join(root, 'index.html'), 'utf8'),
      'text/html'
    ).body.innerHTML;
    const gameManager = createCampaignBoard(null);
    app = await preparePlayerApplication({
      gameManager,
      connection: table.connection,
      identity: { role: 'player' },
      resources: { catalog: async () => table.catalog, close() {} },
    });
    await app.start();
    const token = gameManager.placedTokens[0];
    const action = app.state.gameplay.ownedTokens[0].availableActions.find(
      (entry) => entry.label === 'Fireball'
    );
    expect(action).toBeDefined();
    picker = new PlayerTargetingController({ gameManager, getState: () => app.state });
    const choosing = picker.choose(token, action, { slotLevel: 3 });
    expect(picker.root.textContent).toContain(
      'Area effects can reach connected rooms along straight paths'
    );
    const canvas = document.createElement('canvas');
    document.body.append(canvas);
    gameManager.threeSceneManager.canvas = canvas;
    gameManager.pickingService = {
      pickAreaGroundSync: jest.fn(() => ({
        world: { x: 2.5, y: 0, z: 1.5 },
        grid: { gx: 2, gy: 1 },
        surface: { kind: 'floor' },
      })),
    };
    canvas.dispatchEvent(
      new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 })
    );
    expect(picker.active.placed).toBe(true);
    document.querySelector('[data-target-action="confirm"]').click();
    const intent = await choosing;
    expect(intent.targeting.origin).toEqual({ x: 12.5, y: 0, z: 7.5 });
    expect(intent.choice).toEqual({ slotLevel: 3 });
    expect(intent.targeting).not.toHaveProperty('willingConfirmed');
    expect(app.input.movementBudget(token).spentFeet).toBe(0);
    expect(
      gameManager.threeSceneManager.scene.getObjectByName('TargetingAndSpellAreas').children.length
    ).toBeGreaterThan(0);
    gameManager.pickingService.pickAreaGroundSync.mockReturnValue({
      world: { x: 2.5, y: 1, z: 1.5 },
      grid: { gx: 2, gy: 1 },
      surface: { kind: 'wall' },
    });
    const invalid = picker.choose(token, action, { slotLevel: 3 });
    canvas.dispatchEvent(
      new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 })
    );
    expect(picker.active.placed).toBe(false);
    expect(picker.root.textContent).toContain('Choose a supported native floor destination');
    picker.cancel();
    await invalid;
    gameManager.pickingService.pickAreaGroundSync.mockReturnValue({
      world: { x: 4.5, y: 0, z: 1.5 },
      connectedOrigin: true,
      surface: { kind: 'floor' },
    });
    const remote = picker.choose(token, action, { slotLevel: 3 });
    canvas.dispatchEvent(
      new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 })
    );
    document.querySelector('[data-target-action="confirm"]').click();
    expect((await remote).targeting).toEqual({
      origin: { x: 22.5, y: 0, z: 7.5 },
      connectedOrigin: true,
    });
    const lightning = app.state.gameplay.ownedTokens[0].availableActions.find(
      (entry) => entry.label === 'Lightning Bolt'
    );
    const direction = picker.choose(token, lightning, { slotLevel: 3 });
    picker.placeOrigin(token.mapId, { x: 1.5, y: 0, z: 3.5 });
    document.querySelector('[data-target-action="confirm"]').click();
    expect((await direction).targeting).toEqual({ aim: { x: 7.5, y: 0, z: 17.5 } });
  } finally {
    picker?.destroy();
    if (app) await app.destroy();
    await table.close();
    document.body.replaceChildren();
    delete document.body.dataset.sessionRole;
  }
}, 30000);

test('a player can choose a marker-only connected-room target from the list but not the map', async () => {
  const table = await createPlayerAuthorityTable({
    characterUpdates: { classId: 'wizard', level: 5 },
    spells: ['spell:fly'],
    visibleNPC: true,
  });
  let app;
  let picker;
  try {
    const root = path.resolve(__dirname, '..', '..', '..');
    document.body.innerHTML = new DOMParser().parseFromString(
      readFileSync(path.join(root, 'index.html'), 'utf8'),
      'text/html'
    ).body.innerHTML;
    const gameManager = createCampaignBoard(null);
    app = await preparePlayerApplication({
      gameManager,
      connection: table.connection,
      identity: { role: 'player' },
      resources: { catalog: async () => table.catalog, close() {} },
    });
    await app.start();
    const state = structuredClone(app.state);
    state.publicScene.glimpses = [
      {
        actors: [{ id: 'connected-target', name: 'Lookout', world: { x: 5.5, y: 0, z: 1.5 } }],
      },
    ];
    const canvas = document.createElement('canvas');
    document.body.append(canvas);
    gameManager.threeSceneManager.canvas = canvas;
    gameManager.pickingService = {
      pickLogicalTargetSync: jest.fn(() => null),
      pickGroundSync: jest.fn(() => ({ grid: { gx: 5, gy: 1 }, world: { x: 5.5, y: 0, z: 1.5 } })),
    };
    const own = gameManager.placedTokens.find(({ id }) => id === 'token-1');
    const action = state.gameplay.ownedTokens[0].availableActions.find(
      (entry) => entry.targeting?.requiresWilling
    );
    picker = new PlayerTargetingController({ gameManager, getState: () => state });
    const choosing = picker.choose(own, action, { slotLevel: 3 });
    expect(document.querySelector('[data-target-token="connected-target"]')?.textContent).toContain(
      'Lookout'
    );
    const pointerDown = new MouseEvent('pointerdown', {
      bubbles: true,
      cancelable: true,
      button: 0,
      clientX: 10,
      clientY: 10,
    });
    canvas.dispatchEvent(pointerDown);
    expect(pointerDown.defaultPrevented).toBe(false);
    const mouseDown = new MouseEvent('mousedown', {
      bubbles: true,
      cancelable: true,
      button: 0,
      clientX: 10,
      clientY: 10,
    });
    canvas.dispatchEvent(mouseDown);
    expect(mouseDown.defaultPrevented).toBe(true);
    expect(picker.active.targets).toEqual([]);
    document.querySelector('[data-target-token="connected-target"]').click();
    document.querySelector('[data-target-action="confirm"]').click();
    expect((await choosing).targeting.targets).toEqual([{ tokenId: 'connected-target', count: 1 }]);
    expect(gameManager.pickingService.pickGroundSync).toHaveBeenCalledTimes(1);
    expect(gameManager.placedTokens.some(({ id }) => id === 'connected-target')).toBe(false);
    state.publicScene.glimpses = [];
    const cancelled = picker.choose(own, action, { slotLevel: 3 });
    expect(document.querySelector('[data-target-token="connected-target"]')).toBeNull();
    picker.cancel();
    await cancelled;
  } finally {
    picker?.destroy();
    if (app) await app.destroy();
    await table.close();
    document.body.replaceChildren();
    delete document.body.dataset.sessionRole;
  }
}, 30000);
