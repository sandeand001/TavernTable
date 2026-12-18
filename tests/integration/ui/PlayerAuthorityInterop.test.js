import { readFileSync } from 'node:fs';
import path from 'node:path';
import { preparePlayerApplication } from '../../../src/ui/sessions/PlayerApplication.js';
import {
  validatePlayerState,
  validatePlayerCommandResult,
} from '../../../src/campaigns/PlayerPublicProtocol.js';
import { validatePlayerCommand } from '../../../src/campaigns/PlayerCommandProtocol.js';
import PlayerCommandAdapter from '../../../src/ui/sessions/PlayerCommandAdapter.js';
import PlayerInputController from '../../../src/ui/sessions/PlayerInputController.js';
import { createCampaignBoard } from '../../helpers/campaignBoard.js';
import { createPlayerAuthorityTable } from '../../helpers/playerAuthority.js';
import { installHumanoidAssetFiles } from '../../helpers/humanoid-fixture.js';
import CampaignCharacters from '../../../src/campaigns/CampaignCharacters.js';
import CampaignAutosave from '../../../src/campaigns/CampaignAutosave.js';
import { decodeScene } from '../../../src/campaigns/CampaignScene.js';
import { gameplayRuntime, playerGameplayState } from '../../../src/campaigns/ServerGameplay.js';
import RadialMenu from '../../../src/ui/components/RadialMenu.js';
import CampaignWorld from '../../../src/campaigns/CampaignWorld.js';
import { TerrainGeometry } from '../../../src/terrain/TerrainGeometry.js';
import { CompendiumCatalog } from '../../../src/entities/characters/CompendiumCatalog.js';
import { connectCharacterServices } from '../../../src/ui/characters/characterServices.js';
import { attachHostSessionUpdates } from '../../../src/ui/sessions/HostSessionUpdates.js';
import { disposeConnectedTravelBoard } from '../../helpers/connectedTravelBoard.js';
import { validateAuthoritativeRoll } from '../../../src/systems/dice/AuthoritativeDiceReplay.js';
import {
  setTokenMovementSettings,
  getMovementRoute,
} from '../../../src/entities/creatures/TokenMovement.js';
import { placedFurniture } from '../../../src/entities/creatures/FurnitureNavigation.js';
import { createOpeningsTravelScene } from '../../../src/campaigns/examples/ConnectedOpeningsExample.js';
import * as dice from '../../../src/systems/dice/dice.js';
import { installControlledFlightAnimations } from '../../helpers/controlledFlightAnimations.js';
import { prepareHearthfoldCityResidencesLayout } from '../../../src/campaigns/HearthfoldCityResidencesReview.js';
import { createCellarLadderScene } from '../../helpers/cellarLadderScene.js';
import { createRopeTravelScene } from '../../helpers/ropeTravelScene.js';
import {
  getConnectionTraversalActions,
  getConnectionTravelOption,
} from '../../../src/campaigns/CampaignTravel.js';
import { planPhysicalSurfaceMovement } from '../../../src/entities/creatures/movement/physicalSurfaceMovement.js';
import { getSurfaceRoute } from '../../../src/terrain/SurfaceNavigation.js';

const WAIT_TIMEOUT_MS = 10000;

test('a bare painted heightfield uses the same rounded grid costs on the player and host', async () => {
  const table = await createPlayerAuthorityTable();
  let app;
  try {
    const saved = await table.dm.connection.call('readCharacters', [table.campaign.id]);
    const scene = JSON.parse(saved.scene);
    scene.terrain.difficultTerrain = Array.from({ length: 5 }, (_, gridY) => ({ gridX: 2, gridY }));
    await table.dm.connection.call('commitScene', [
      table.campaign.id,
      {
        ruleset: saved.campaign.ruleset,
        revision: saved.sceneRevision,
        charactersRevision: saved.revision,
        scene: JSON.stringify(scene),
      },
    ]);
    const html = readFileSync(path.resolve(__dirname, '..', '..', '..', 'index.html'), 'utf8');
    document.body.innerHTML = new DOMParser().parseFromString(html, 'text/html').body.innerHTML;
    const gm = createCampaignBoard(null);
    gm.token3DAdapter.attach();
    app = await preparePlayerApplication({
      gameManager: gm,
      connection: table.connection,
      identity: { role: 'player' },
      resources: { catalog: async () => table.catalog, close() {} },
    });
    await app.start();
    const token = gm.placedTokens[0];
    expect(gm.terrainEngine.geometry.hasVolumes).toBe(false);
    const range = gm.token3DAdapter.getTokenMovementRange(token);
    expect(range.distanceMetric).toBe('grid');
    const expected = (
      range.layered ? getSurfaceRoute(range, 2, 1) : getMovementRoute(range, 2, 1)
    ).at(-1).cost;
    expect(expected).toBe(10);
    const commands = new PlayerCommandAdapter({
      connection: table.connection,
      getState: () => app.state,
    });
    const result = await commands.move(token.id, {
      mapId: token.mapId,
      gridX: 2,
      gridY: 1,
      surface: { id: 'terrain', x: 12.5, y: 0, z: 7.5 },
    });
    expect(result.receipt.costFeet).toBe(expected);
  } finally {
    if (app) await app.destroy();
    await table.close();
    document.body.replaceChildren();
    delete document.body.dataset.sessionRole;
  }
}, 30000);

test.each(['spell', 'paint-and-dash'])(
  'real player and host agree on difficult-terrain affordable stops and reopening (%s)',
  async (source) => {
    const table = await createPlayerAuthorityTable({
      characterUpdates: { classId: 'wizard', level: 3, speed: 30 },
      spells: source === 'spell' ? ['spell:grease'] : [],
    });
    let app, gm;
    const startApplication = async () => {
      const html = readFileSync(path.resolve(__dirname, '..', '..', '..', 'index.html'), 'utf8');
      document.body.innerHTML = new DOMParser().parseFromString(html, 'text/html').body.innerHTML;
      gm = createCampaignBoard(null);
      gm.token3DAdapter.attach();
      app = await preparePlayerApplication({
        gameManager: gm,
        connection: table.connection,
        identity: { role: 'player' },
        resources: { catalog: async () => table.catalog, close() {} },
      });
      await app.start();
      return gm.placedTokens[0];
    };
    try {
      let saved = await table.dm.connection.call('readCharacters', [table.campaign.id]);
      const scene = JSON.parse(saved.scene);
      scene.version = 2;
      scene.grid = { cols: 20, rows: 5, tileWorldSize: 1 };
      scene.terrain.heights = Array.from({ length: 5 }, () => Array(20).fill(0));
      scene.terrain.geometry = {
        version: 1,
        volumes: [
          {
            id: 'corridor-north',
            operation: 'add',
            layerId: 'ground',
            bounds: { min: { x: 0, y: 0, z: 0 }, max: { x: 100, y: 10, z: 10 } },
          },
          {
            id: 'corridor-south',
            operation: 'add',
            layerId: 'ground',
            bounds: { min: { x: 0, y: 0, z: 15 }, max: { x: 100, y: 10, z: 25 } },
          },
        ],
      };
      scene.terrain.difficultTerrain =
        source === 'spell'
          ? [{ gridX: 3, gridY: 2 }]
          : Array.from({ length: 19 }, (_, index) => ({ gridX: index + 1, gridY: 2 }));
      scene.movementRules = { version: 1, walking: 'physical' };
      const actor = scene.creatures[0];
      actor.gridX = source === 'spell' ? 1 : 0;
      actor.gridY = 2;
      actor.pose = { kind: 'ground', world: { x: actor.gridX + 0.5, y: 0, z: 2.5 } };
      if (source === 'spell')
        scene.combat.states.find(({ tokenId }) => tokenId === actor.id).budget.movementBonus =
          -11.75;
      await table.dm.connection.call('commitScene', [
        table.campaign.id,
        {
          ruleset: saved.campaign.ruleset,
          revision: saved.sceneRevision,
          charactersRevision: saved.revision,
          scene: JSON.stringify(scene),
        },
      ]);
      if (source === 'spell') {
        saved = await table.dm.connection.call('readCharacters', [table.campaign.id]);
        const library = new CampaignCharacters({ ...saved, catalog: table.catalog });
        await table.connection.call('playerCommand', [
          table.campaign.id,
          {
            version: 1,
            commandId: crypto.randomUUID(),
            sceneRevision: saved.sceneRevision,
            charactersRevision: saved.revision,
            observerTokenId: actor.id,
            tokenId: actor.id,
            kind: 'action.use',
            payload: {
              actionId: `spell:${library.get(table.characterId).spells[0].id}`,
              choice: { slotLevel: 1 },
              targeting: { origin: { x: 15, y: 0, z: 12.5 }, targets: [] },
            },
          },
        ]);
      }
      let token = await startApplication();
      const goal = { x: source === 'spell' ? 22.5 : 82.5, y: 0, z: 12.5 };
      const clientPlan = () => {
        const range = gm.token3DAdapter.getTokenMovementRange(token);
        return planPhysicalSurfaceMovement({
          geometry: range.geometry,
          start: { x: token.world.x * 5, y: 0, z: token.world.z * 5 },
          goal,
          allowanceFeet: range.speed,
          mapId: token.mapId,
          surfaceRange: range,
          prone: range.prone,
          bodyHeightFeet: range.bodyHeightFeet,
          isOccupied: range.isOccupied,
          canTraverse: range.canTraverse,
        });
      };
      if (source === 'paint-and-dash') {
        expect(clientPlan().endpoint.x).toBeCloseTo(18.75, 7);
        await app.input.useAction(token, 'dash');
      } else {
        const sources = app.state.gameplay.ownedTokens[0].difficultTerrainAreas;
        expect(sources).toHaveLength(1);
        expect(Object.keys(sources[0]).sort()).toEqual(['area', 'id']);
        expect(gm.campaignWorld.getDifficultTerrainAreas(token.mapId)).toEqual(sources);
      }
      const plan = clientPlan();
      const expectedCost = source === 'spell' ? 18.25 : 60;
      expect(plan.status).toBe('partial');
      expect(plan.costFeet).toBeCloseTo(expectedCost, 7);
      expect(plan.endpoint.x).toBeCloseTo(source === 'spell' ? 17.875 : 33.75, 7);
      const commands = new PlayerCommandAdapter({
        connection: table.connection,
        getState: () => app.state,
      });
      const result = await commands.move(actor.id, {
        mapId: token.mapId,
        gridX: Math.floor(goal.x / 5),
        gridY: 2,
        surface: { id: 'terrain', ...goal },
      });
      validatePlayerCommandResult(result);
      expect(result.receipt.costFeet).toBeCloseTo(plan.costFeet, 7);
      saved = await table.dm.connection.call('readCharacters', [table.campaign.id]);
      const checkpoint = JSON.parse(saved.scene);
      const moved = checkpoint.creatures.find(({ id }) => id === actor.id);
      expect(moved.pose.world.x * 5).toBeCloseTo(plan.endpoint.x, 7);
      expect((checkpoint.terrain ?? checkpoint.maps[0].terrain).difficultTerrain).toEqual(
        scene.terrain.difficultTerrain
      );
      expect(
        checkpoint.combat.states.find(({ tokenId }) => tokenId === actor.id).movementSpent
      ).toBeCloseTo(expectedCost, 7);
      await app.destroy();
      app = null;
      token = await startApplication();
      expect(token.world.x * 5).toBeCloseTo(plan.endpoint.x, 7);
      expect(app.input.movementBudget(token).remainingFeet).toBeLessThan(1e-7);
      expect(gm.token3DAdapter.isMovementInProgress(token)).toBe(false);
    } finally {
      if (app) await app.destroy();
      await table.close();
      document.body.replaceChildren();
      delete document.body.dataset.sessionRole;
    }
  },
  60000
);

test.each([
  [true, 30],
  [false, 3.25],
])(
  'host-approved rope transport retains manually charged movement (combat: %s)',
  async (active, spent) => {
    const table = await createPlayerAuthorityTable({ characterUpdates: { speed: 30 } });
    let app;
    let gm;
    const startApplication = async () => {
      const html = readFileSync(path.resolve(__dirname, '..', '..', '..', 'index.html'), 'utf8');
      document.body.innerHTML = new DOMParser().parseFromString(html, 'text/html').body.innerHTML;
      gm = createCampaignBoard(null);
      gm.token3DAdapter.attach();
      app = await preparePlayerApplication({
        gameManager: gm,
        connection: table.connection,
        identity: { role: 'player' },
        resources: { catalog: async () => table.catalog, close() {} },
      });
      await app.start();
      return gm.placedTokens[0];
    };
    try {
      let saved = await table.dm.connection.call('readCharacters', [table.campaign.id]);
      const original = JSON.parse(saved.scene);
      const actor = original.creatures[0];
      const scene = createRopeTravelScene({
        ruleset: table.campaign.ruleset,
        characters: [{ id: actor.characterId, name: actor.name }],
      });
      scene.combat = original.combat;
      scene.combat.active = active;
      if (!active) delete scene.combat.weaponCarry;
      scene.combat.activeTokenId = active ? actor.id : null;
      const movement = scene.combat.states.find(({ tokenId }) => tokenId === actor.id);
      movement.movementSpent = spent;
      const budget = structuredClone(movement.budget);
      await table.dm.connection.call('commitScene', [
        table.campaign.id,
        {
          ruleset: saved.campaign.ruleset,
          revision: saved.sceneRevision,
          charactersRevision: saved.revision,
          scene: JSON.stringify(scene),
        },
      ]);
      const rope = scene.logicalPassages.find(({ kind }) => kind === 'rope');
      for (const target of [rope.ends[1], rope.ends[0]]) {
        const token = await startApplication();
        expect(getConnectionTravelOption(gm, token, rope.id)).toMatchObject({
          allowed: true,
          costFeet: 0,
          manualMovementCost: true,
          actionLabel: 'Use',
        });
        await app.input.traverse(token, rope.id);
        saved = await table.dm.connection.call('readCharacters', [table.campaign.id]);
        const reopened = JSON.parse(saved.scene);
        expect(reopened.creatures[0].mapId).toBe(target.mapId);
        expect(reopened.creatures[0].pose.kind).toBe('ground');
        const after = reopened.combat.states.find(({ tokenId }) => tokenId === actor.id);
        expect(after.movementSpent).toBe(spent);
        expect(after.budget).toEqual(budget);
        await app.destroy();
        app = null;
      }
    } finally {
      if (app) await app.destroy();
      await table.close();
      document.body.replaceChildren();
      delete document.body.dataset.sessionRole;
    }
  },
  60000
);

test('a real player saves and reopens a host-validated partial cellar ladder hold before continuing', async () => {
  const table = await createPlayerAuthorityTable({ characterUpdates: { speed: 30 } });
  const restoreFiles = installHumanoidAssetFiles();
  let app;
  let gm;
  let milliseconds = 0;
  const clock = jest.spyOn(performance, 'now').mockImplementation(() => milliseconds);
  const startApplication = async () => {
    const html = readFileSync(path.resolve(__dirname, '..', '..', '..', 'index.html'), 'utf8');
    document.body.innerHTML = new DOMParser().parseFromString(html, 'text/html').body.innerHTML;
    gm = createCampaignBoard(null);
    delete gm.__threeTestDouble;
    gm.token3DAdapter.attach();
    app = await preparePlayerApplication({
      gameManager: gm,
      connection: table.connection,
      identity: { role: 'player' },
      resources: { catalog: async () => table.catalog, close() {} },
    });
    await app.start();
    gm.advanceFrame();
    return gm.placedTokens[0];
  };
  const finish = async (token, operation) => {
    await waitForCondition(
      () => gm.token3DAdapter.isMovementInProgress(token),
      'The player ladder animation did not start'
    );
    for (let frame = 0; frame < 1800 && gm.token3DAdapter.isMovementInProgress(token); frame++) {
      milliseconds += 1000 / 120;
      gm.advanceFrame();
      await Promise.resolve();
    }
    await operation;
  };
  try {
    let saved = await table.dm.connection.call('readCharacters', [table.campaign.id]);
    const original = JSON.parse(saved.scene);
    const actor = original.creatures[0];
    const scene = createCellarLadderScene({
      ruleset: table.campaign.ruleset,
      characters: [{ id: actor.characterId, name: actor.name, speed: 30 }],
    });
    scene.combat = original.combat;
    scene.combat.states.find((state) => state.tokenId === actor.id).budget.movementBonus = -26.75;
    await table.dm.connection.call('commitScene', [
      table.campaign.id,
      {
        ruleset: saved.campaign.ruleset,
        revision: saved.sceneRevision,
        charactersRevision: saved.revision,
        scene: JSON.stringify(scene),
      },
    ]);
    const ladder = scene.connections.find(({ kind }) => kind === 'ladder');
    let token = await startApplication();
    await finish(token, app.input.traverse(token, ladder.id));
    expect(app.input.movementBudget(token).remainingFeet).toBe(0);
    saved = await table.dm.connection.call('readCharacters', [table.campaign.id]);
    const checkpoint = JSON.parse(saved.scene);
    const held = checkpoint.creatures.find((entry) => entry.id === actor.id);
    expect(held.pose).toMatchObject({
      kind: 'grip',
      grip: { connectionId: ladder.id, targetEnd: 1 },
    });
    const budget = checkpoint.combat.states.find((state) => state.tokenId === actor.id);
    expect(budget.movementSpent).toBeCloseTo(3.25, 8);
    await app.destroy();
    app = null;
    token = await startApplication();
    expect(gm.token3DAdapter.getStablePlacement(token).pose).toEqual(held.pose);
    expect(gm.token3DAdapter.isMovementInProgress(token)).toBe(false);
    budget.budget.movementBonus = budget.movementSpent;
    await table.dm.connection.call('commitScene', [
      table.campaign.id,
      {
        ruleset: saved.campaign.ruleset,
        revision: saved.sceneRevision,
        charactersRevision: saved.revision,
        scene: JSON.stringify(checkpoint),
      },
    ]);
    await app.refresh();
    expect(
      getConnectionTraversalActions(gm, token, ladder.id).map(({ action, allowed }) => ({
        action,
        allowed,
      }))
    ).toEqual([
      { action: 'up', allowed: true },
      { action: 'down', allowed: true },
    ]);
    const sourceAssetKey = app.state.publicScene.assetKey;
    await app.input.traverse(token, ladder.id, { action: 'up' });
    expect(app.state.publicScene.assetKey).not.toBe(sourceAssetKey);
    saved = await table.dm.connection.call('readCharacters', [table.campaign.id]);
    const complete = JSON.parse(saved.scene);
    expect(complete.creatures[0].mapId).toBe(ladder.ends[1].mapId);
    expect(complete.creatures[0].pose.kind).toBe('ground');
    expect(
      complete.combat.states.find((state) => state.tokenId === actor.id).movementSpent
    ).toBeCloseTo(13, 6);
    const currentBudget = complete.combat.states.find((state) => state.tokenId === actor.id);
    currentBudget.budget.movementBonus = currentBudget.movementSpent + 8.5 - 30;
    await table.dm.connection.call('commitScene', [
      table.campaign.id,
      {
        ruleset: saved.campaign.ruleset,
        revision: saved.sceneRevision,
        charactersRevision: saved.revision,
        scene: JSON.stringify(complete),
      },
    ]);
    await app.refresh();
    token = gm.placedTokens.find(({ id }) => id === actor.id);
    await app.input.traverse(token, ladder.id, { action: 'down' });
    expect(gm.campaignMapId).toBe(ladder.ends[0].mapId);
    token = gm.placedTokens.find(({ id }) => id === actor.id);
    expect(app.input.movementBudget(token).remainingFeet).toBe(0);
    expect(gm.token3DAdapter.getStablePlacement(token).pose.kind).toBe('grip');
    saved = await table.dm.connection.call('readCharacters', [table.campaign.id]);
    const descending = JSON.parse(saved.scene);
    const descendingActor = descending.creatures.find((entry) => entry.id === actor.id);
    expect(descendingActor.mapId).toBe(ladder.ends[0].mapId);
    expect(descendingActor.pose.grip.targetEnd).toBe(0);
  } finally {
    if (app) await app.destroy();
    clock.mockRestore();
    restoreFiles();
    await table.close();
    document.body.replaceChildren();
    delete document.body.dataset.sessionRole;
  }
}, 60000);

test('the real host continues physical native stairs from a middle tread with exact partial costs', async () => {
  const table = await createPlayerAuthorityTable({ characterUpdates: { speed: 30 } });
  try {
    let saved = await table.dm.connection.call('readCharacters', [table.campaign.id]);
    const input = JSON.parse(saved.scene);
    const actor = input.creatures[0];
    const combat = input.combat;
    input.version = 2;
    input.creatures = [];
    input.combat = {
      version: 1,
      active: false,
      turn: 0,
      activeTokenId: null,
      states: [],
      histories: [],
      effects: [],
    };
    input.grid = { cols: 25, rows: 25, tileWorldSize: 1 };
    input.terrain.heights = Array.from({ length: 25 }, () => Array(25).fill(0));
    input.terrain.geometry = { version: 1, volumes: [] };
    const context = { ruleset: table.campaign.ruleset, library: { list: () => [] } };
    const scene = prepareHearthfoldCityResidencesLayout(input, context);
    scene.movementRules = { version: 1, walking: 'physical' };
    const world = CampaignWorld.fromScene(scene, context);
    const passage = world
      .getLogicalPassages()
      .find(
        (entry) => world.getPlannedStairLayout(entry.id)?.stairProfile === 'hearthfold-straight'
      );
    const flight = world.getPlannedStairLayout(passage.id);
    const map = world.getMap(flight.lowerMapId);
    const mid = {
      ...flight.lowerPath[7],
      x: flight.lowerPath[7].x + 0.25,
      z: flight.lowerPath[7].z - 0.2,
    };
    actor.mapId = map.id;
    actor.gridX = Math.floor(mid.x / 5);
    actor.gridY = Math.floor(mid.z / 5);
    actor.pose = {
      kind: 'ground',
      world: Object.fromEntries(
        ['x', 'y', 'z'].map((axis) => [axis, (mid[axis] * map.grid.tileWorldSize) / 5])
      ),
    };
    scene.creatures.push(actor);
    scene.combat = combat;
    scene.combat.states.find((state) => state.tokenId === actor.id).budget.movementBonus = -26.75;
    scene.view.mapId = map.id;
    scene.view.focusTokenId = actor.id;
    await table.dm.connection.call('commitScene', [
      table.campaign.id,
      {
        ruleset: saved.campaign.ruleset,
        revision: saved.sceneRevision,
        charactersRevision: saved.revision,
        scene: JSON.stringify(scene),
      },
    ]);
    let state = await table.connection.call('playerState', [{ presentationVersion: 1 }]);
    let commands = new PlayerCommandAdapter({
      connection: table.connection,
      getState: () => state,
    });
    const partial = await commands.send('traverse', actor.id, { connectionId: passage.id });
    validatePlayerCommandResult(partial);
    expect(partial.receipt.costFeet).toBeGreaterThan(0);
    expect(partial.receipt.costFeet).toBeLessThanOrEqual(3.25);
    expect(partial.receipt.placement.mapId).toBe(map.id);
    expect(partial.receipt.placement.pose.world.y).toBeGreaterThan(actor.pose.world.y);
    for (const point of partial.receipt.motion.route)
      expect(point.pose.world.y).toBeGreaterThanOrEqual(actor.pose.world.y);
    saved = await table.dm.connection.call('readCharacters', [table.campaign.id]);
    const checkpoint = JSON.parse(saved.scene);
    const movement = checkpoint.combat.states.find((entry) => entry.tokenId === actor.id);
    movement.budget.movementBonus = movement.movementSpent;
    await table.dm.connection.call('commitScene', [
      table.campaign.id,
      {
        ruleset: saved.campaign.ruleset,
        revision: saved.sceneRevision,
        charactersRevision: saved.revision,
        scene: JSON.stringify(checkpoint),
      },
    ]);
    state = await table.connection.call('playerState', [{ presentationVersion: 1 }]);
    commands = new PlayerCommandAdapter({ connection: table.connection, getState: () => state });
    const complete = await commands.send('traverse', actor.id, { connectionId: passage.id });
    validatePlayerCommandResult(complete);
    expect(complete.receipt.kind).toBe('traverse');
    expect(complete.receipt.costFeet).toBeGreaterThan(0);
    expect(complete.receipt.costFeet).toBeLessThan(20);
    const committed = await table.dm.connection.call('readCharacters', [table.campaign.id]);
    const finished = JSON.parse(committed.scene);
    expect(finished.creatures[0].mapId).toBe(flight.upperMapId);
    expect(
      finished.combat.states.find((entry) => entry.tokenId === actor.id).movementSpent
    ).toBeCloseTo(partial.receipt.costFeet + complete.receipt.costFeet, 8);
    let spent = partial.receipt.costFeet + complete.receipt.costFeet;
    for (let cycle = 0; cycle < 2; cycle++) {
      state = await table.connection.call('playerState', [{ presentationVersion: 1 }]);
      commands = new PlayerCommandAdapter({ connection: table.connection, getState: () => state });
      const down = await commands.send('traverse', actor.id, { connectionId: passage.id });
      validatePlayerCommandResult(down);
      expect(down.receipt.costFeet).toBeCloseTo(2.5, 8);
      spent += down.receipt.costFeet;
      const staged = JSON.parse(
        (await table.dm.connection.call('readCharacters', [table.campaign.id])).scene
      );
      expect(staged.creatures[0].mapId).toBe(flight.lowerMapId);
      expect(staged.creatures[0].pose.world).toEqual(
        Object.fromEntries(
          ['x', 'y', 'z'].map((axis) => [
            axis,
            (flight.lowerPath.at(-2)[axis] * map.grid.tileWorldSize) / 5,
          ])
        )
      );
      state = await table.connection.call('playerState', [{ presentationVersion: 1 }]);
      commands = new PlayerCommandAdapter({ connection: table.connection, getState: () => state });
      const up = await commands.send('traverse', actor.id, { connectionId: passage.id });
      validatePlayerCommandResult(up);
      expect(up.receipt.costFeet).toBeCloseTo(2.5, 8);
      spent += up.receipt.costFeet;
    }
    const savedLanding = await table.dm.connection.call('readCharacters', [table.campaign.id]);
    const landingScene = JSON.parse(savedLanding.scene);
    const landed = landingScene.creatures[0];
    landed.mapId = flight.lowerMapId;
    landed.pose = {
      kind: 'ground',
      world: Object.fromEntries(
        ['x', 'y', 'z'].map((axis) => [
          axis,
          (flight.lowerPath.at(-1)[axis] * map.grid.tileWorldSize) / 5,
        ])
      ),
    };
    landed.gridX = Math.floor(landed.pose.world.x / map.grid.tileWorldSize);
    landed.gridY = Math.floor(landed.pose.world.z / map.grid.tileWorldSize);
    landingScene.view.mapId = landed.mapId;
    await table.dm.connection.call('commitScene', [
      table.campaign.id,
      {
        ruleset: savedLanding.campaign.ruleset,
        revision: savedLanding.sceneRevision,
        charactersRevision: savedLanding.revision,
        scene: JSON.stringify(landingScene),
      },
    ]);
    state = await table.connection.call('playerState', [{ presentationVersion: 1 }]);
    commands = new PlayerCommandAdapter({ connection: table.connection, getState: () => state });
    const handoff = await commands.send('traverse', actor.id, { connectionId: passage.id });
    validatePlayerCommandResult(handoff);
    expect(handoff.receipt.costFeet).toBe(0);
    const recovered = JSON.parse(
      (await table.dm.connection.call('readCharacters', [table.campaign.id])).scene
    );
    expect(recovered.creatures[0].mapId).toBe(flight.upperMapId);
    expect(
      recovered.combat.states.find((entry) => entry.tokenId === actor.id).movementSpent
    ).toBeCloseTo(spent, 8);
  } finally {
    await table.close();
  }
}, 30000);

async function waitForCondition(condition, message, timeout = WAIT_TIMEOUT_MS) {
  const deadline = Date.now() + timeout;
  while (!condition()) {
    if (Date.now() >= deadline) throw new Error(message);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

async function expectPublishedBeforeBody(
  table,
  commandId,
  channel,
  audienceKey = table.audienceKey
) {
  await waitForCondition(
    () =>
      table.deliveries.some((entry) => entry.channel === 'body' && entry.commandId === commandId),
    'The isolated host did not record its completed command response'
  );
  const deliveries = table.deliveries.filter((entry) => entry.commandId === commandId);
  const event = deliveries.findIndex(
    (entry) => entry.channel === channel && entry.audienceKey === audienceKey
  );
  const body = deliveries.findIndex((entry) => entry.channel === 'body');
  expect(event).toBeGreaterThanOrEqual(0);
  expect(body).toBeGreaterThan(event);
}

test.each([false, true])(
  'a live physical wall descent saves opening-gap landings without conflicts (damage=%s)',
  async (damaged) => {
    const table = await createPlayerAuthorityTable({
      activeTurn: false,
      characterUpdates: { hp: { max: 40, current: 40 } },
    });
    const restoreFiles = installHumanoidAssetFiles();
    let milliseconds = 0;
    const clock = jest.spyOn(performance, 'now').mockImplementation(() => milliseconds);
    const realRoll = dice.rollDiceExpression;
    const rolls = jest
      .spyOn(dice, 'rollDiceExpression')
      .mockImplementation((request) => realRoll(request, { random: () => 0.5 }));
    let gm;
    const failures = [];
    try {
      let saved = await table.dm.connection.call('readCharacters', [table.campaign.id]);
      const snapshot = new CampaignCharacters({ ...saved, catalog: table.catalog });
      const character = snapshot.get(table.characterId);
      const scene = createOpeningsTravelScene({
        ruleset: snapshot.ruleset,
        characters: [character, character, character],
      });
      scene.creatures = scene.creatures.slice(0, 1);
      scene.movementRules = { version: 1, walking: 'physical' };
      const actor = scene.creatures[0];
      if (damaged)
        scene.maps[0].terrain.geometry.volumes.push({
          id: 'catch-proof-gap',
          operation: 'subtract',
          layerId: 'ground',
          bounds: { min: { x: 54.5, y: 10, z: 26 }, max: { x: 56.5, y: 20, z: 27.5 } },
        });
      const world = CampaignWorld.fromScene(scene, {
        ruleset: snapshot.ruleset,
        library: snapshot,
      });
      const position = damaged ? { x: 10.8, y: 4, z: 5.4 } : { x: 10.8, y: 3.4, z: 6.5 };
      const grip = world.openingSurfaceGrip('map-main', position, 'high-window');
      actor.gridX = 10;
      actor.gridY = Math.floor(position.z);
      actor.pose = { kind: 'grip', world: position, grip };
      scene.view.focusTokenId = actor.id;
      await table.dm.connection.call('commitScene', [
        table.campaign.id,
        {
          ruleset: snapshot.ruleset,
          revision: saved.sceneRevision,
          charactersRevision: saved.revision,
          scene: JSON.stringify(scene),
        },
      ]);
      saved = await table.dm.connection.call('readCharacters', [table.campaign.id]);
      const store = {
        storageInfo: { kind: 'host' },
        identity: table.dm.identity,
        readCharacters: (id) => table.dm.connection.call('readCharacters', [id]),
        readScene: (id) => table.dm.connection.call('readScene', [id]),
        commitScene: async (id, change) => {
          try {
            return await table.dm.connection.call('commitScene', [id, change]);
          } catch (error) {
            failures.push({ operation: 'save', message: error.message, code: error.code });
            throw error;
          }
        },
        commitCharacters: (id, change) =>
          table.dm.connection.call('commitCharacters', [id, change]),
        publishLivePresentations: async (id, packet) => {
          try {
            return await table.dm.connection.call('publishLivePresentations', [id, packet]);
          } catch (error) {
            failures.push({ operation: 'live', message: error.message, code: error.code, packet });
            throw error;
          }
        },
      };
      const library = new CampaignCharacters({ ...saved, store, catalog: table.catalog });
      gm = createCampaignBoard(library);
      delete gm.__threeTestDouble;
      gm.characterServices = null;
      connectCharacterServices(gm, { library, catalog: new CompendiumCatalog(table.catalog) });
      const adapter = gm.token3DAdapter;
      adapter.attach();
      const autosave = new CampaignAutosave({
        gameManager: gm,
        library,
        combat: gm.characterServices.combat,
      });
      await autosave.start(decodeScene(saved.scene, { ruleset: library.ruleset, library }));
      gm.advanceFrame();
      const token = gm.placedTokens[0];
      setTokenMovementSettings(token, { mode: 'run' });
      autosave.changed('movement pace');
      await autosave.flush();
      expect(
        adapter.requestClimbToSurface(
          token,
          damaged
            ? { point: { x: 11, y: 2, z: 5.4 }, normal: { x: -1, y: 0, z: 0 } }
            : { point: { x: 10.8, y: 0, z: 6.5 }, normal: { x: 0, y: 1, z: 0 } },
          { confirmGapDrops: true }
        )
      ).toBeTruthy();
      for (let frame = 0; frame < 3600 && adapter.isMovementInProgress(token); frame++) {
        milliseconds += 1000 / 60;
        gm.advanceFrame();
        await Promise.resolve();
        if (frame % 30 === 0) await new Promise((resolve) => setTimeout(resolve, 0));
      }
      expect(adapter.isMovementInProgress(token)).toBe(false);
      await waitForCondition(() => !autosave.liveTask, 'Climbing publications did not settle');
      expect(failures).toEqual([]);
      await autosave.flush();
      const persisted = await table.dm.connection.call('readCharacters', [table.campaign.id]);
      const final = JSON.parse(persisted.scene).creatures[0];
      expect(final.pose.kind).toBe(damaged ? 'grip' : 'ground');
      expect(final.pose.world.y).toBeCloseTo(damaged ? 1 : 0, 6);
      expect(final.movement.mode).toBe('run');
      expect(library.get(token.characterSheetId).hp.current).toBe(damaged ? 36 : 40);
      expect(library.get(token.characterSheetId).conditions).not.toContain('prone');
    } finally {
      if (gm) disposeConnectedTravelBoard(gm);
      clock.mockRestore();
      rolls.mockRestore();
      restoreFiles();
      await table.close();
    }
  },
  60000
);

test('an opt-in real host limits physical walking and publishes its approved trajectory', async () => {
  const table = await createPlayerAuthorityTable({
    activeTurn: false,
    characterUpdates: { speed: 30 },
  });
  try {
    const saved = await table.dm.connection.call('readCharacters', [table.campaign.id]);
    const scene = JSON.parse(saved.scene);
    scene.version = 2;
    scene.grid = { ...scene.grid, cols: 20, rows: 20 };
    scene.terrain.heights = Array.from({ length: 20 }, () => Array(20).fill(0));
    scene.terrain.geometry = { version: 1, volumes: [] };
    scene.movementRules = { version: 1, walking: 'physical' };
    const actor = scene.creatures[0];
    actor.gridX = 8;
    actor.gridY = 8;
    actor.pose = { kind: 'ground', world: { x: 8.18, y: 0, z: 8.66 } };
    await table.dm.connection.call('commitScene', [
      table.campaign.id,
      {
        ruleset: saved.campaign.ruleset,
        revision: saved.sceneRevision,
        charactersRevision: saved.revision,
        scene: JSON.stringify(scene),
      },
    ]);
    const state = await table.connection.call('playerState', [{ presentationVersion: 1 }]);
    validatePlayerState(state);
    expect(state.gameplay.ownedTokens[0].walkingMetric).toBe('physical');
    const commands = new PlayerCommandAdapter({
      connection: table.connection,
      getState: () => state,
    });
    const result = await commands.move(actor.id, {
      mapId: 'map-main',
      gridX: 16,
      gridY: 12,
      surface: { id: 'terrain', x: 80.9, y: 0, z: 63.3 },
    });
    validatePlayerCommandResult(result);
    expect(result.receipt.motion.route.every((point) => point.trajectory)).toBe(true);
    const committed = await table.dm.connection.call('readCharacters', [table.campaign.id]);
    const moved = JSON.parse(committed.scene).creatures.find((value) => value.id === actor.id);
    expect(result.receipt.costFeet).toBeLessThanOrEqual(30);
    expect(result.receipt.costFeet).toBeGreaterThan(29.999);
    expect(
      Math.hypot(moved.pose.world.x - actor.pose.world.x, moved.pose.world.z - actor.pose.world.z) *
        5
    ).toBeLessThanOrEqual(30 + 1e-6);
    expect(moved.pose.world).not.toEqual({ x: 16.18, y: 0, z: 12.66 });
  } finally {
    await table.close();
  }
});

test('the real host reaches an offset bed around a divider within the exact physical allowance', async () => {
  const table = await createPlayerAuthorityTable({ characterUpdates: { speed: 30 } });
  try {
    const saved = await table.dm.connection.call('readCharacters', [table.campaign.id]);
    const scene = JSON.parse(saved.scene);
    scene.version = 2;
    scene.grid = { ...scene.grid, cols: 14, rows: 10 };
    scene.terrain.heights = Array.from({ length: 10 }, () => Array(14).fill(0));
    scene.terrain.geometry = {
      version: 1,
      volumes: [
        {
          id: 'room-divider',
          operation: 'add',
          layerId: 'ground',
          bounds: { min: { x: 40, y: 0, z: 0 }, max: { x: 41, y: 2, z: 24 } },
        },
      ],
    };
    scene.terrain.placeables = [
      {
        type: 'structure',
        modelKey: 'hearthfold-cottage-bed',
        gridX: 10,
        gridY: 4,
        gridOffsetX: -0.2,
        gridOffsetY: 0.2,
        angleRadians: -Math.PI / 2,
        persistedScale: { x: 4 / 3, y: 4 / 3, z: 4 / 3 },
      },
    ];
    scene.terrain.sceneryVisibility = {
      version: 2,
      models: [
        {
          modelKey: 'hearthfold-cottage-bed',
          supportMinY: 0,
          bounds: {
            min: { x: -0.2, y: 0, z: -0.4 },
            max: { x: 0.2, y: 0.6, z: 0.4 },
          },
        },
      ],
      sightOwners: [],
    };
    scene.terrain.coverBounds = placedFurniture(scene).map((target) => target.bounds);
    scene.movementRules = { version: 1, walking: 'physical' };
    const actor = scene.creatures[0];
    actor.gridX = 7;
    actor.gridY = 4;
    actor.pose = { kind: 'ground', world: { x: 7.44, y: 0, z: 4.7 } };
    scene.combat.states.find((state) => state.tokenId === actor.id).budget.movementBonus = -13;
    await table.dm.connection.call('commitScene', [
      table.campaign.id,
      {
        ruleset: saved.campaign.ruleset,
        revision: saved.sceneRevision,
        charactersRevision: saved.revision,
        scene: JSON.stringify(scene),
      },
    ]);
    const state = await table.connection.call('playerState', [{ presentationVersion: 1 }]);
    const commands = new PlayerCommandAdapter({
      connection: table.connection,
      getState: () => state,
    });
    const result = await commands.move(actor.id, {
      mapId: 'map-main',
      gridX: 10,
      gridY: 4,
      surface: { id: 'terrain', x: 51.5, y: 0, z: 23.5 },
    });
    validatePlayerCommandResult(result);
    expect(result.receipt.costFeet).toBeGreaterThan(16);
    expect(result.receipt.costFeet).toBeLessThanOrEqual(17);
    const committed = await table.dm.connection.call('readCharacters', [table.campaign.id]);
    expect(JSON.parse(committed.scene).creatures[0].pose.world).toEqual({
      x: 10.3,
      y: 0,
      z: 4.7,
    });
  } finally {
    await table.close();
  }
}, 30000);

test.each([
  {
    name: 'clipped diagonal',
    point: { x: 14.18, y: 0, z: 14.66 },
    cost: 40,
    xFeet: 40.9 + 40 / Math.sqrt(2),
    height: 3,
  },
  {
    name: 'three-dimensional line',
    point: { x: 10.58, y: 4, z: 8.66 },
    cost: 13,
    xFeet: 52.9,
    height: 4,
  },
  {
    name: 'subcell wall clearance',
    point: { x: 9.3, y: 0, z: 8.66 },
    cost: 5.6,
    xFeet: 46.5,
    height: 3,
    wall: true,
  },
])(
  'an opt-in real host measures physical flight to precise points ($name)',
  async ({ point, cost, xFeet, height, wall = false }) => {
    const table = await createPlayerAuthorityTable({
      activeTurn: false,
      characterUpdates: { fallTraits: { flySpeed: 40 } },
    });
    let input;
    try {
      const saved = await table.dm.connection.call('readCharacters', [table.campaign.id]);
      const scene = JSON.parse(saved.scene);
      scene.version = 2;
      scene.grid = { ...scene.grid, cols: 20, rows: 20 };
      scene.terrain.heights = Array.from({ length: 20 }, () => Array(20).fill(0));
      scene.terrain.geometry = { version: 1, volumes: [] };
      scene.movementRules = { version: 1, walking: 'physical' };
      if (wall)
        scene.terrain.geometry.volumes.push({
          id: 'precise-flight-wall',
          operation: 'add',
          layerId: 'ground',
          bounds: { min: { x: 48, y: 0, z: 40 }, max: { x: 49, y: 25, z: 45 } },
        });
      const actor = scene.creatures[0];
      actor.gridX = 8;
      actor.gridY = 8;
      actor.pose = { kind: 'flight', world: { x: 8.18, y: 3, z: 8.66 } };
      await table.dm.connection.call('commitScene', [
        table.campaign.id,
        {
          ruleset: saved.campaign.ruleset,
          revision: saved.sceneRevision,
          charactersRevision: saved.revision,
          scene: JSON.stringify(scene),
        },
      ]);
      const state = await table.connection.call('playerState', [{ presentationVersion: 1 }]);
      const commands = new PlayerCommandAdapter({
        connection: table.connection,
        getState: () => state,
      });
      const token = { id: actor.id, flightActive: true, world: { ...actor.pose.world } };
      input = new PlayerInputController({
        gameManager: {
          campaignMapId: 'map-main',
          placedTokens: [token],
          spatial: { tileWorldSize: 1 },
        },
        commands,
      });
      const result = await input.requestMove(token, {
        gridX: Math.floor(point.x),
        gridY: Math.floor(point.z),
        wallSurface: { kind: 'floor', point, normal: { x: 0, y: 1, z: 0 }, surfaceId: 'terrain' },
      });
      validatePlayerCommandResult(result);
      expect(result.receipt.costFeet).toBeCloseTo(cost, 7);
      const committed = await table.dm.connection.call('readCharacters', [table.campaign.id]);
      const moved = JSON.parse(committed.scene).creatures.find((entry) => entry.id === actor.id);
      expect(moved.pose.kind).toBe('flight');
      expect(moved.pose.world.y).toBeCloseTo(height, 8);
      expect(
        Math.hypot(
          moved.pose.world.x - actor.pose.world.x,
          moved.pose.world.y - actor.pose.world.y,
          moved.pose.world.z - actor.pose.world.z
        ) * 5
      ).toBeCloseTo(cost, 7);
      expect(moved.pose.world.x * 5).toBeCloseTo(xFeet, 7);
    } finally {
      input?.targeting.destroy();
      await table.close();
    }
  }
);

test.each([
  {
    name: 'Medium blocker',
    originX: 21.1,
    moverSize: 'medium',
    blockerSize: 'medium',
    rejectedX: 28.81,
    destinationX: 28.8,
  },
  {
    name: 'Large mover with Medium blocker',
    originX: 21.1,
    moverSize: 'large',
    blockerSize: 'medium',
    rejectedX: 28.81,
    destinationX: 28.8,
  },
  {
    name: 'Large blocker',
    originX: 21.1,
    moverSize: 'medium',
    blockerSize: 'large',
    rejectedX: 26.31,
    destinationX: 26.3,
  },
  {
    name: 'incremental separation',
    originX: 29.5,
    moverSize: 'medium',
    blockerSize: 'large',
    rejectedX: 30.5,
    destinationX: 28.5,
  },
])(
  'the real host uses the other creature footprint ($name)',
  async ({ originX, moverSize, blockerSize, rejectedX, destinationX }) => {
    const table = await createPlayerAuthorityTable({
      activeTurn: false,
      visibleNPC: true,
      characterUpdates: { speed: 30 },
    });
    try {
      const saved = await table.dm.connection.call('readCharacters', [table.campaign.id]);
      const scene = JSON.parse(saved.scene);
      scene.version = 2;
      scene.grid = { ...scene.grid, cols: 20, rows: 20 };
      scene.terrain.heights = Array.from({ length: 20 }, () => Array(20).fill(0));
      scene.terrain.geometry = { version: 1, volumes: [] };
      scene.movementRules = { version: 1, walking: 'physical' };
      const [actor, blocker] = scene.creatures;
      actor.creatureSize = moverSize;
      actor.gridX = Math.floor(originX / 5);
      actor.gridY = 5;
      actor.pose = { kind: 'ground', world: { x: originX / 5, y: 0, z: 5.27 } };
      blocker.creatureSize = blockerSize;
      blocker.gridX = 6;
      blocker.gridY = 5;
      blocker.pose = { kind: 'ground', world: { x: 6.26, y: 0, z: 5.27 } };
      await table.dm.connection.call('commitScene', [
        table.campaign.id,
        {
          ruleset: saved.campaign.ruleset,
          revision: saved.sceneRevision,
          charactersRevision: saved.revision,
          scene: JSON.stringify(scene),
        },
      ]);
      const state = await table.connection.call('playerState', [{ presentationVersion: 1 }]);
      const commands = new PlayerCommandAdapter({
        connection: table.connection,
        getState: () => state,
      });
      await expect(
        commands.move(actor.id, {
          mapId: 'map-main',
          gridX: Math.floor(rejectedX / 5),
          gridY: 5,
          surface: { id: 'terrain', x: rejectedX, y: 0, z: 26.35 },
        })
      ).rejects.toMatchObject({ code: 'unreachable' });
      const result = await commands.move(actor.id, {
        mapId: 'map-main',
        gridX: Math.floor(destinationX / 5),
        gridY: 5,
        surface: { id: 'terrain', x: destinationX, y: 0, z: 26.35 },
      });
      validatePlayerCommandResult(result);
      expect(result.receipt.costFeet).toBeCloseTo(Math.abs(destinationX - originX), 7);
      const committed = await table.dm.connection.call('readCharacters', [table.campaign.id]);
      const moved = JSON.parse(committed.scene).creatures.find((entry) => entry.id === actor.id);
      expect(moved.pose.world.x * 5).toBeCloseTo(destinationX, 8);
      expect(moved.pose.world.z * 5).toBeCloseTo(26.35, 8);
    } finally {
      await table.close();
    }
  }
);

test('the shared player entry requests the actual versioned authority projection and renders only assigned native actors', async () => {
  const table = await createPlayerAuthorityTable();
  let app;
  try {
    const html = readFileSync(path.resolve(__dirname, '..', '..', '..', 'index.html'), 'utf8');
    document.body.innerHTML = new DOMParser().parseFromString(html, 'text/html').body.innerHTML;
    const gameManager = createCampaignBoard(null);
    app = await preparePlayerApplication({
      gameManager,
      connection: table.connection,
      identity: { role: 'player' },
      resources: { catalog: async () => table.catalog, close() {} },
    });
    await app.start();
    expect(table.calls[0]).toEqual({
      operation: 'playerState',
      args: [{ presentationVersion: 1 }],
    });
    expect(validatePlayerState(app.state)).toBe(app.state);
    expect(gameManager.placedTokens.map(({ id }) => id)).toEqual(['token-1']);
    expect(gameManager.placedTokens[0].characterSheetId).toBe(table.characterId);
    expect(gameManager.characterServices.library.list()).toHaveLength(1);
    expect(JSON.stringify(app.state)).not.toContain('PRIVATE AUTHORITY FIXTURE NOTES');
    expect(gameManager.sceneAutosave).toBeUndefined();
  } finally {
    if (app) await app.destroy();
    await table.close();
    document.body.replaceChildren();
    delete document.body.dataset.sessionRole;
  }
}, 30000);

test('assigned NPC statblock actions spend the host resource pool and cannot enlarge their DM-defined maximums', async () => {
  const table = await createPlayerAuthorityTable({
    characterUpdates: { characterKind: 'npc', classId: '' },
    npcEntryId: 'reference:srd-2024:monster:srd-2024_adult-red-dragon',
  });
  try {
    const state = await table.connection.call('playerState', [{ presentationVersion: 1 }]);
    const action = state.gameplay.ownedTokens[0].availableActions.find((entry) =>
      entry.label.startsWith('Legendary Resistance')
    );
    expect(action).toBeDefined();
    const result = await new PlayerCommandAdapter({
      connection: table.connection,
      getState: () => state,
    }).send('action.use', 'token-1', { actionId: action.id, choice: {} });
    expect(validatePlayerCommandResult(result)).toBe(result);
    const rest = JSON.parse(
      result.state.records.find(
        (row) => row.key === `taverntable.character-rest.v1.${table.characterId}`
      ).value
    );
    expect(rest.resources[action.resourceId]).toBe(1);
    const records = structuredClone(result.state.records);
    const key = `taverntable.character-actions.v1.${table.characterId}`;
    const row = records.find((entry) => entry.key === key);
    const configuration = row
      ? JSON.parse(row.value)
      : { version: 1, characterId: table.characterId, entries: [], attackCountOverride: null };
    configuration.npcMaximums = { [action.resourceId]: 9999 };
    if (row) row.value = JSON.stringify(configuration);
    else records.push({ key, value: JSON.stringify(configuration) });
    await expect(
      table.connection.call('playerCommit', [
        table.campaign.id,
        { ruleset: '2024', revision: result.state.revision, records },
      ])
    ).rejects.toThrow('NPC resource maximums require DM control');
    expect(JSON.stringify(result.state)).not.toContain('PRIVATE AUTHORITY FIXTURE NOTES');
  } finally {
    await table.close();
  }
}, 30000);

test('live DM motion reaches an authorized player before the durable scene checkpoint', async () => {
  const table = await createPlayerAuthorityTable({ liveUpdates: true });
  const received = [];
  const unsubscribe = table.players[0].connection.subscribe((event) => {
    if (event.type === 'live-presentations') received.push(event);
  });
  try {
    await table.players[0].connection.call('playerState', [
      { presentationVersion: 1, observerTokenId: table.players[0].tokenId },
    ]);
    const state = await table.dm.connection.call('readCharacters', [table.campaign.id]);
    const scene = JSON.parse(state.scene);
    const actor = scene.creatures[0];
    const from = {
      mapId: actor.mapId ?? 'map-main',
      gridX: actor.gridX,
      gridY: actor.gridY,
      facingAngle: actor.facingAngle,
      pose: structuredClone(actor.pose),
    };
    const destination = {
      ...from,
      gridX: from.gridX + 1,
      facingAngle: 0,
      pose: {
        ...structuredClone(from.pose),
        world: { ...from.pose.world, x: from.pose.world.x + 1 },
      },
    };
    await table.dm.connection.call('publishLivePresentations', [
      table.campaign.id,
      {
        sceneRevision: state.sceneRevision,
        charactersRevision: state.revision,
        presentations: [
          {
            commandId: 'dm-live-motion-1',
            tokenId: actor.id,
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
      },
    ]);
    await waitForCondition(
      () => received.length === 1,
      'The authorized player did not receive live DM motion'
    );
    expect(received[0]).toMatchObject({
      campaignId: table.campaign.id,
      presentations: [
        {
          tokenId: actor.id,
          motion: { from, route: [destination], continuing: true },
        },
      ],
    });
    const durable = await table.dm.connection.call('readCharacters', [table.campaign.id]);
    expect(durable.sceneRevision).toBe(state.sceneRevision);
    expect(durable.scene).toBe(state.scene);
  } finally {
    unsubscribe();
    await table.close();
  }
}, 30000);

test('same-journey live DM chunks are coalesced before host authority and fanout', async () => {
  const table = await createPlayerAuthorityTable({ liveUpdates: true });
  const received = [];
  const unsubscribe = table.players[0].connection.subscribe((event) => {
    if (event.type === 'live-presentations') received.push(event);
  });
  try {
    await table.players[0].connection.call('playerState', [
      { presentationVersion: 1, observerTokenId: table.players[0].tokenId },
    ]);
    const state = await table.dm.connection.call('readCharacters', [table.campaign.id]);
    const scene = JSON.parse(state.scene);
    const actor = scene.creatures[0];
    const from = {
      mapId: actor.mapId ?? 'map-main',
      gridX: actor.gridX,
      gridY: actor.gridY,
      facingAngle: actor.facingAngle,
      pose: structuredClone(actor.pose),
    };
    const first = {
      ...from,
      gridX: from.gridX + 1,
      pose: {
        ...structuredClone(from.pose),
        world: { ...from.pose.world, x: from.pose.world.x + 1 },
      },
    };
    const second = {
      ...first,
      gridX: first.gridX + 1,
      pose: {
        ...structuredClone(first.pose),
        world: { ...first.pose.world, x: first.pose.world.x + 1 },
      },
    };
    const published = await table.dm.connection.call('publishLivePresentations', [
      table.campaign.id,
      {
        sceneRevision: state.sceneRevision,
        charactersRevision: state.revision,
        presentations: [
          {
            commandId: 'dm-live-coalesced-1',
            tokenId: actor.id,
            kind: 'move',
            motion: {
              kind: 'walk',
              completed: false,
              continuing: true,
              from,
              route: [first],
            },
          },
          {
            commandId: 'dm-live-coalesced-1',
            tokenId: actor.id,
            kind: 'move',
            motion: {
              kind: 'walk',
              completed: false,
              continuing: true,
              from: first,
              route: [second],
            },
          },
        ],
      },
    ]);
    expect(published.presentations).toHaveLength(1);
    expect(published.presentations[0].motion.route.map(({ gridX }) => gridX)).toEqual([2, 3]);
    await waitForCondition(
      () => received.length === 1,
      'The coalesced DM route did not reach the player'
    );
    expect(received[0].presentations).toHaveLength(1);
    expect(received[0].presentations[0].motion.route).toHaveLength(2);
  } finally {
    unsubscribe();
    await table.close();
  }
}, 30000);

test('live DM continuations accept a durable checkpoint inside the streamed segment', async () => {
  const table = await createPlayerAuthorityTable({ liveUpdates: true });
  try {
    const state = await table.dm.connection.call('readCharacters', [table.campaign.id]);
    const scene = JSON.parse(state.scene);
    const actor = scene.creatures[0];
    const placement = (x) => ({
      mapId: actor.mapId ?? 'map-main',
      gridX: x,
      gridY: actor.gridY,
      facingAngle: actor.facingAngle,
      pose: {
        kind: actor.pose.kind,
        world: { ...actor.pose.world, x: x + 0.5 },
      },
    });
    const from = placement(actor.gridX);
    const first = placement(actor.gridX + 1);
    const second = placement(actor.gridX + 2);
    const third = placement(actor.gridX + 3);
    await table.dm.connection.call('publishLivePresentations', [
      table.campaign.id,
      {
        sceneRevision: state.sceneRevision,
        charactersRevision: state.revision,
        presentations: [
          {
            commandId: 'dm-live-checkpoint-prefix',
            tokenId: actor.id,
            kind: 'move',
            motion: {
              kind: 'walk',
              completed: false,
              continuing: true,
              from,
              route: [second],
            },
          },
        ],
      },
    ]);
    Object.assign(actor, {
      gridX: first.gridX,
      gridY: first.gridY,
      facingAngle: first.facingAngle,
      pose: structuredClone(first.pose),
    });
    const checkpoint = await table.dm.connection.call('commitScene', [
      table.campaign.id,
      {
        ruleset: state.campaign.ruleset,
        revision: state.sceneRevision,
        charactersRevision: state.revision,
        scene: JSON.stringify(scene),
      },
    ]);

    const continued = await table.dm.connection.call('publishLivePresentations', [
      table.campaign.id,
      {
        sceneRevision: checkpoint.revision,
        charactersRevision: state.revision,
        presentations: [
          {
            commandId: 'dm-live-checkpoint-prefix',
            tokenId: actor.id,
            kind: 'move',
            motion: {
              kind: 'walk',
              completed: false,
              continuing: true,
              from: second,
              route: [third],
            },
          },
        ],
      },
    ]);
    expect(continued.sequence).toBe(2);
  } finally {
    await table.close();
  }
}, 30000);

test.each(['position', 'action resources', 'turn'])(
  'live DM continuations reject conflicting %s updates',
  async (change) => {
    const table = await createPlayerAuthorityTable({ liveUpdates: true });
    try {
      const state = await table.dm.connection.call('readCharacters', [table.campaign.id]);
      const scene = JSON.parse(state.scene);
      const actor = scene.creatures[0];
      const from = {
        mapId: actor.mapId ?? 'map-main',
        gridX: actor.gridX,
        gridY: actor.gridY,
        facingAngle: actor.facingAngle,
        pose: structuredClone(actor.pose),
      };
      const endpoint = {
        ...from,
        gridX: from.gridX + 2,
        pose: {
          ...structuredClone(from.pose),
          world: { ...from.pose.world, x: from.pose.world.x + 2 },
        },
      };
      await table.dm.connection.call('publishLivePresentations', [
        table.campaign.id,
        {
          sceneRevision: state.sceneRevision,
          charactersRevision: state.revision,
          presentations: [
            {
              commandId: 'dm-live-off-route-conflict',
              tokenId: actor.id,
              kind: 'move',
              motion: {
                kind: 'walk',
                completed: false,
                continuing: true,
                from,
                route: [endpoint],
              },
            },
          ],
        },
      ]);
      Object.assign(actor, {
        gridX: from.gridX + 1,
        gridY: from.gridY + (change === 'position' ? 1 : 0),
        facingAngle: endpoint.facingAngle,
        pose: {
          ...structuredClone(from.pose),
          world: {
            x: from.pose.world.x + 1,
            y: from.pose.world.y,
            z: from.pose.world.z + (change === 'position' ? 1 : 0),
          },
        },
      });
      if (change === 'action resources') scene.combat.states[0].budget.actions = 0;
      if (change === 'turn') scene.combat.turn++;
      const checkpoint = await table.dm.connection.call('commitScene', [
        table.campaign.id,
        {
          ruleset: state.campaign.ruleset,
          revision: state.sceneRevision,
          charactersRevision: state.revision,
          scene: JSON.stringify(scene),
        },
      ]);

      await expect(
        table.dm.connection.call('publishLivePresentations', [
          table.campaign.id,
          {
            sceneRevision: checkpoint.revision,
            charactersRevision: state.revision,
            presentations: [
              {
                commandId: 'dm-live-off-route-conflict',
                tokenId: actor.id,
                kind: 'move',
                motion: {
                  kind: 'walk',
                  completed: false,
                  continuing: true,
                  from: endpoint,
                  route: [
                    {
                      ...endpoint,
                      gridX: endpoint.gridX + 1,
                      pose: {
                        ...structuredClone(endpoint.pose),
                        world: { ...endpoint.pose.world, x: endpoint.pose.world.x + 1 },
                      },
                    },
                  ],
                },
              },
            ],
          },
        ])
      ).rejects.toMatchObject({ status: 409, code: 'live-actor-conflict' });
    } finally {
      await table.close();
    }
  },
  30000
);

test('live DM continuations tolerate old packet revisions and a rounded saved endpoint', async () => {
  const table = await createPlayerAuthorityTable({ liveUpdates: true });
  try {
    const state = await table.dm.connection.call('readCharacters', [table.campaign.id]);
    const scene = JSON.parse(state.scene);
    const actor = scene.creatures[0];
    const from = {
      mapId: actor.mapId ?? 'map-main',
      gridX: actor.gridX,
      gridY: actor.gridY,
      facingAngle: actor.facingAngle,
      pose: structuredClone(actor.pose),
    };
    const first = {
      ...from,
      gridX: from.gridX + 1,
      pose: {
        ...structuredClone(from.pose),
        world: { ...from.pose.world, x: from.pose.world.x + 1 },
      },
    };
    const second = {
      ...first,
      gridX: first.gridX + 1,
      pose: {
        ...structuredClone(first.pose),
        world: { ...first.pose.world, x: first.pose.world.x + 1 },
      },
    };
    const presentation = (origin, destination) => ({
      commandId: 'dm-live-stale-revisions',
      tokenId: actor.id,
      kind: 'move',
      motion: {
        kind: 'walk',
        completed: false,
        continuing: true,
        from: origin,
        route: [destination],
      },
    });
    await table.dm.connection.call('publishLivePresentations', [
      table.campaign.id,
      {
        sceneRevision: state.sceneRevision,
        charactersRevision: state.revision,
        presentations: [presentation(from, first)],
      },
    ]);
    const savedPose = structuredClone(first.pose);
    // Saving a step through the physical scale conversion can round its world position.
    savedPose.world.x += 1e-8;
    Object.assign(actor, {
      gridX: first.gridX,
      gridY: first.gridY,
      facingAngle: first.facingAngle,
      pose: savedPose,
    });
    await table.dm.connection.call('commitScene', [
      table.campaign.id,
      {
        ruleset: state.campaign.ruleset,
        revision: state.sceneRevision,
        charactersRevision: state.revision,
        scene: JSON.stringify(scene),
      },
    ]);

    const continued = await table.dm.connection.call('publishLivePresentations', [
      table.campaign.id,
      {
        sceneRevision: state.sceneRevision,
        charactersRevision: state.revision,
        presentations: [presentation(first, second)],
      },
    ]);
    expect(continued.sequence).toBe(2);
  } finally {
    await table.close();
  }
}, 30000);

test('a fresh DM journey starts at the saved actor after the preceding live route ends', async () => {
  const table = await createPlayerAuthorityTable();
  try {
    const state = await table.dm.connection.call('readCharacters', [table.campaign.id]);
    const scene = JSON.parse(state.scene);
    const actor = scene.creatures[0];
    const { gridX, gridY, facingAngle, pose } = actor;
    const from = { mapId: 'map-main', gridX, gridY, facingAngle, pose };
    const step = (origin) => ({
      ...origin,
      gridX: origin.gridX + 1,
      pose: { ...origin.pose, world: { ...origin.pose.world, x: origin.pose.world.x + 1 } },
    });
    const publish = (revision, ...presentations) =>
      table.dm.connection.call('publishLivePresentations', [
        table.campaign.id,
        { sceneRevision: revision, charactersRevision: state.revision, presentations },
      ]);
    const move = (commandId, origin) => ({
      commandId,
      tokenId: actor.id,
      kind: 'move',
      motion: {
        kind: 'walk',
        completed: false,
        continuing: true,
        from: origin,
        route: [step(origin)],
      },
    });
    const first = move('dm-live-finished-route', from);
    const endpoint = first.motion.route.at(-1);
    await publish(state.sceneRevision, first, {
      commandId: 'dm-live-finish-notice',
      tokenId: actor.id,
      kind: 'move-finish',
      placement: endpoint,
    });
    const saved = { ...endpoint, facingAngle: Math.PI / 2 };
    Object.assign(actor, {
      gridX: saved.gridX,
      gridY: saved.gridY,
      facingAngle: saved.facingAngle,
      pose: saved.pose,
    });
    scene.combat.states.find(({ tokenId }) => tokenId === actor.id).movementSpent = 5;
    const checkpoint = await table.dm.connection.call('commitScene', [
      table.campaign.id,
      {
        ruleset: state.campaign.ruleset,
        revision: state.sceneRevision,
        charactersRevision: state.revision,
        scene: JSON.stringify(scene),
      },
    ]);

    await expect(
      publish(checkpoint.revision, move(first.commandId, endpoint))
    ).rejects.toMatchObject({ status: 409, code: 'live-actor-conflict' });
    await expect(
      publish(state.sceneRevision, move('dm-live-stale-restart', saved))
    ).rejects.toMatchObject({ status: 409, code: 'live-actor-conflict' });
    const next = move('dm-live-next-journey', saved);
    await expect(publish(checkpoint.revision, next)).resolves.toMatchObject({
      presentations: [next],
    });
  } finally {
    await table.close();
  }
}, 30000);

test('the host publishes a committed route to its visible peer before writing the full command response', async () => {
  const table = await createPlayerAuthorityTable({
    activeTurn: false,
    liveUpdates: true,
    playerCount: 2,
    recordDeliveryOrder: true,
  });
  const received = [];
  const unsubscribe = table.players[1].connection.subscribe((event) => {
    if (event.type === 'live-presentations') received.push(event);
  });
  try {
    const states = await Promise.all(
      table.players.map((player) =>
        player.connection.call('playerState', [
          { presentationVersion: 1, observerTokenId: player.tokenId },
        ])
      )
    );
    const response = table.players[0].connection.call('playerCommand', [
      table.campaign.id,
      {
        version: 1,
        commandId: crypto.randomUUID(),
        sceneRevision: states[0].sceneRevision,
        charactersRevision: states[0].revision,
        observerTokenId: table.players[0].tokenId,
        tokenId: table.players[0].tokenId,
        kind: 'move',
        payload: { target: { mapId: 'map-main', gridX: 1, gridY: 2 } },
      },
    ]);
    await waitForCondition(
      () => received.length === 1,
      'The visible peer did not receive the committed player route'
    );
    const moved = await response;
    await expectPublishedBeforeBody(table, moved.commandId, 'motion', table.players[1].audienceKey);
    expect(received[0]).toMatchObject({
      campaignId: table.campaign.id,
      presentations: [
        {
          commandId: moved.commandId,
          tokenId: table.players[0].tokenId,
          kind: 'move',
          motion: { completed: true },
        },
      ],
    });
    expect(received[0].presentations[0].motion).not.toHaveProperty('continuing');
  } finally {
    unsubscribe();
    await table.close();
  }
}, 30000);

test('the host publishes its authoritative acknowledgement before writing the full command response', async () => {
  const table = await createPlayerAuthorityTable({
    activeTurn: false,
    liveUpdates: true,
    recordDeliveryOrder: true,
  });
  let notify;
  const accepted = new Promise((resolve) => {
    notify = resolve;
  });
  const unsubscribe = table.connection.subscribe((event) => {
    if (event.type === 'command-accepted') notify(event);
  });
  try {
    const state = await table.connection.call('playerState', [{ presentationVersion: 1 }]);
    const response = table.connection.call('playerCommand', [
      table.campaign.id,
      {
        version: 1,
        commandId: crypto.randomUUID(),
        sceneRevision: state.sceneRevision,
        charactersRevision: state.revision,
        observerTokenId: table.tokenId,
        tokenId: table.tokenId,
        kind: 'move',
        payload: { target: { mapId: 'map-main', gridX: 2, gridY: 1 } },
      },
    ]);
    const acknowledgement = await accepted;
    expect(acknowledgement).toMatchObject({
      campaignId: table.campaign.id,
      actorId: table.identity.id,
      commandId: expect.any(String),
      outcome: 'applied',
      receipt: { kind: 'move', tokenId: table.tokenId },
    });
    expect((await response).commandId).toBe(acknowledgement.commandId);
    await expectPublishedBeforeBody(table, acknowledgement.commandId, 'ack');
  } finally {
    unsubscribe();
    await table.close();
  }
}, 30000);

test('an overlapping command that changed the same assigned actor remains a stale conflict', async () => {
  const table = await createPlayerAuthorityTable({ activeTurn: false });
  try {
    const state = await table.connection.call('playerState', [{ presentationVersion: 1 }]);
    const outcomes = await Promise.allSettled(
      [2, 3].map((gridX) =>
        new PlayerCommandAdapter({
          connection: table.connection,
          getState: () => state,
        }).move('token-1', { mapId: 'map-main', gridX, gridY: 1 })
      )
    );
    expect(outcomes.filter(({ status }) => status === 'fulfilled')).toHaveLength(1);
    const rejected = outcomes.find(({ status }) => status === 'rejected');
    expect(rejected.reason).toMatchObject({ status: 409, code: 'stale-revision' });
    const committed = await table.dm.connection.call('readCharacters', [table.campaign.id]);
    expect(committed.sceneRevision).toBe(state.sceneRevision + 1);
  } finally {
    await table.close();
  }
}, 30000);

test('a player-first completed move survives a stale DM scene-save attempt without an extra cost or pose overwrite', async () => {
  const table = await createPlayerAuthorityTable();
  try {
    const before = await table.dm.connection.call('readCharacters', [table.campaign.id]);
    const state = await table.connection.call('playerState', [{ presentationVersion: 1 }]);
    const adapter = new PlayerCommandAdapter({
      connection: table.connection,
      getState: () => state,
    });
    await adapter.move('token-1', { mapId: 'map-main', gridX: 2, gridY: 1 });
    const stale = JSON.parse(before.scene);
    stale.creatures[0].gridX = 3;
    stale.creatures[0].pose.world.x = 3.5;
    await expect(
      table.dm.connection.call('commitScene', [
        table.campaign.id,
        {
          ruleset: '2024',
          revision: before.sceneRevision,
          charactersRevision: before.revision,
          scene: JSON.stringify(stale),
        },
      ])
    ).rejects.toMatchObject({
      status: 409,
    });
    const current = await table.connection.call('playerState', [{ presentationVersion: 1 }]);
    expect(current.publicScene.actors[0].pose.world.x).toBe(2.5);
    expect(current.gameplay.ownedTokens[0].movement).toMatchObject({
      spentFeet: 5,
      remainingFeet: 25,
    });
  } finally {
    await table.close();
  }
}, 30000);

test('multiplayer regression: DM freeplay reaches real player input, sprite animation and fresh host budgets end to end', async () => {
  const table = await createPlayerAuthorityTable();
  const restoreFiles = installHumanoidAssetFiles();
  let milliseconds = 0;
  const clock = jest.spyOn(performance, 'now').mockImplementation(() => milliseconds);
  let app;
  try {
    const saved = await table.dm.connection.call('readCharacters', [table.campaign.id]);
    const scene = JSON.parse(saved.scene);
    scene.combat = { ...scene.combat, active: false, activeTokenId: null, states: [] };
    delete scene.combat.weaponCarry;
    await table.dm.connection.call('commitScene', [
      table.campaign.id,
      {
        ruleset: '2024',
        revision: saved.sceneRevision,
        charactersRevision: saved.revision,
        scene: JSON.stringify(scene),
      },
    ]);
    const html = readFileSync(path.resolve(__dirname, '..', '..', '..', 'index.html'), 'utf8');
    document.body.innerHTML = new DOMParser().parseFromString(html, 'text/html').body.innerHTML;
    const gameManager = createCampaignBoard(null);
    delete gameManager.__threeTestDouble;
    gameManager.token3DAdapter.attach();
    app = await preparePlayerApplication({
      gameManager,
      connection: table.connection,
      identity: { role: 'player' },
      resources: { catalog: async () => table.catalog, close() {} },
    });
    await app.start();
    gameManager.advanceFrame();
    const token = gameManager.placedTokens[0];
    const model = token.__threeMesh;
    expect(app.state.gameplay.turn).toBeNull();
    expect(app.input.movementAllowance(token)).toBe(30);
    for (const gridX of [2, 3]) {
      const moving = app.input.requestMove(token, { gridX, gridY: 1 });
      await waitForCondition(
        () => gameManager.token3DAdapter.isMovementInProgress(token),
        'The accepted player movement did not start'
      );
      expect(gameManager.token3DAdapter.isMovementInProgress(token)).toBe(true);
      const origin = token.world.x;
      milliseconds += 100;
      gameManager.advanceFrame();
      expect(token.world.x).toBeGreaterThan(origin);
      expect(token.world.x).toBeLessThan(gridX + 0.5);
      for (
        let frame = 0;
        frame < 600 && gameManager.token3DAdapter.isMovementInProgress(token);
        frame++
      ) {
        milliseconds += 1000 / 120;
        gameManager.advanceFrame();
      }
      await moving;
      expect(token.__threeMesh).toBe(model);
      expect(token.world.x).toBe(gridX + 0.5);
      expect(app.input.movementBudget(token)).toEqual({
        spentFeet: 0,
        remainingFeet: 30,
        allowanceFeet: 30,
      });
    }
    const committed = await table.dm.connection.call('readCharacters', [table.campaign.id]);
    const canonical = JSON.parse(committed.scene);
    expect(canonical.creatures.find(({ id }) => id === token.id).gridX).toBe(3);
    expect(canonical.combat.active).toBe(false);
  } finally {
    if (app) await app.destroy();
    clock.mockRestore();
    restoreFiles();
    await table.close();
    document.body.replaceChildren();
    delete document.body.dataset.sessionRole;
  }
}, 30000);

test('real player action controls spend an offered Dash once and display the canonical action and movement budget', async () => {
  const table = await createPlayerAuthorityTable();
  let app;
  try {
    const html = readFileSync(path.resolve(__dirname, '..', '..', '..', 'index.html'), 'utf8');
    document.body.innerHTML = new DOMParser().parseFromString(html, 'text/html').body.innerHTML;
    const gm = createCampaignBoard(null);
    app = await preparePlayerApplication({
      gameManager: gm,
      connection: table.connection,
      identity: { role: 'player' },
      resources: { catalog: async () => table.catalog, close() {} },
    });
    await app.start();
    const token = gm.placedTokens[0];
    expect(app.input.availableActions(token).some((action) => action.id === 'dash')).toBe(true);
    const accepted = await app.input.useAction(token, 'dash');
    expect(accepted.outcome).toBe('applied');
    const own = app.state.gameplay.ownedTokens.find((actor) => actor.tokenId === token.id);
    expect(own.economy.actions).toBe(0);
    expect(own.movement).toEqual({ spentFeet: 0, remainingFeet: 60, allowanceFeet: 60 });
    expect(app.input.availableActions(token).some((action) => action.id === 'dash')).toBe(false);
    const committed = await table.dm.connection.call('readCharacters', [table.campaign.id]);
    const stored = playerGameplayState(JSON.parse(committed.scene), gm.characterServices.library, [
      table.characterId,
    ]).ownedTokens.find((actor) => actor.tokenId === token.id);
    expect(stored.economy.actions).toBe(0);
    expect(stored.movement).toEqual({ spentFeet: 0, remainingFeet: 60, allowanceFeet: 60 });
    expect(table.calls.filter((call) => call.operation === 'playerCommand')).toHaveLength(1);
  } finally {
    if (app) await app.destroy();
    await table.close();
    document.body.replaceChildren();
    delete document.body.dataset.sessionRole;
  }
}, 30000);

test('real player facing and movement preferences remain available between turns without altering base Speed or budgets', async () => {
  const table = await createPlayerAuthorityTable();
  let app;
  try {
    const html = readFileSync(path.resolve(__dirname, '..', '..', '..', 'index.html'), 'utf8');
    document.body.innerHTML = new DOMParser().parseFromString(html, 'text/html').body.innerHTML;
    const gm = createCampaignBoard(null);
    app = await preparePlayerApplication({
      gameManager: gm,
      connection: table.connection,
      identity: { role: 'player' },
      resources: { catalog: async () => table.catalog, close() {} },
    });
    await app.start();
    const token = gm.placedTokens[0];
    await app.input.endTurn(token);
    expect(app.commands.availability('move', token.id).allowed).toBe(false);
    const before = JSON.parse(JSON.stringify(app.state.gameplay.ownedTokens[0]));
    const records = (await table.dm.connection.call('readCharacters', [table.campaign.id])).records;
    await app.input.requestFacing(token, Math.PI / 2);
    await app.input.setMovementSettings(token, { mode: 'run', type: 'drunk' });
    const actor = app.state.publicScene.actors.find((actor) => actor.id === token.id);
    expect(actor.facingAngle).toBe(Math.PI / 2);
    expect(actor.movement).toEqual({ mode: 'run', type: 'drunk' });
    const own = app.state.gameplay.ownedTokens.find((actor) => actor.tokenId === token.id);
    expect(own.economy).toEqual(before.economy);
    expect(own.movement).toEqual(before.movement);
    expect(app.sheets.library.get(table.characterId).speed).toBe(30);
    const saved = await table.dm.connection.call('readCharacters', [table.campaign.id]);
    expect(saved.records).toEqual(records);
    expect(JSON.parse(saved.scene).creatures.find((actor) => actor.id === token.id)).toMatchObject({
      facingAngle: Math.PI / 2,
      movement: { mode: 'run', type: 'drunk' },
    });
    expect(
      table.calls
        .filter((call) => call.operation === 'playerCommand')
        .map((call) => call.args[1].kind)
    ).toEqual(['turn.end', 'facing', 'movement.settings']);
  } finally {
    if (app) await app.destroy();
    await table.close();
    document.body.replaceChildren();
    delete document.body.dataset.sessionRole;
  }
}, 30000);

test('real player flight radial honors a scene-granted Fly speed, affordable elevation and no-cost off-turn Drop', async () => {
  const table = await createPlayerAuthorityTable({
    characterUpdates: { classId: 'wizard', level: 5 },
    spells: ['spell:fly'],
  });
  const restoreFiles = installHumanoidAssetFiles();
  let milliseconds = 0;
  const clock = jest.spyOn(performance, 'now').mockImplementation(() => milliseconds);
  let app;
  let menu;
  const confirm = jest.spyOn(window, 'confirm').mockReturnValue(true);
  try {
    const saved = await table.dm.connection.call('readCharacters', [table.campaign.id]);
    const library = new CampaignCharacters({ ...saved, catalog: table.catalog });
    const spellId = library.get(table.characterId).spells[0].id;
    await table.connection.call('playerCommand', [
      table.campaign.id,
      {
        version: 1,
        commandId: crypto.randomUUID(),
        sceneRevision: saved.sceneRevision,
        charactersRevision: saved.revision,
        observerTokenId: 'token-1',
        tokenId: 'token-1',
        kind: 'action.use',
        payload: {
          actionId: `spell:${spellId}`,
          choice: { slotLevel: 3 },
          targeting: { targets: [{ tokenId: 'token-1', count: 1 }], willingConfirmed: true },
        },
      },
    ]);
    const html = readFileSync(path.resolve(__dirname, '..', '..', '..', 'index.html'), 'utf8');
    document.body.innerHTML = new DOMParser().parseFromString(html, 'text/html').body.innerHTML;
    const gm = createCampaignBoard(null);
    delete gm.__threeTestDouble;
    gm.token3DAdapter.attach();
    app = await preparePlayerApplication({
      gameManager: gm,
      connection: table.connection,
      identity: { role: 'player' },
      resources: { catalog: async () => table.catalog, close() {} },
    });
    await app.start();
    const token = gm.placedTokens[0];
    expect(app.sheets.library.get(table.characterId).fallTraits.flySpeed).toBe(0);
    const model = token.__threeMesh;
    menu = new RadialMenu().attach();
    let submitted;
    menu.onAction(({ actionId }) => {
      submitted = app.input.applyRadial(token, actionId).then(
        (receipt) => ({ receipt }),
        (error) => ({ error })
      );
    });
    const show = () => {
      submitted = null;
      menu.setActionAvailability(app.input.radialAvailability(token));
      menu.show({ token, screenX: 400, screenY: 300 });
    };
    const finish = async () => {
      expect(submitted).not.toBeNull();
      const outcome = await submitted;
      if (outcome.error) throw outcome.error;
      expect(outcome.receipt.outcome).toBe('applied');
      expect(app.commands.pending).toBe(false);
      let animated = false;
      let presenting = true;
      const presentation = outcome.receipt.presentation;
      void presentation.finally(() => {
        presenting = false;
      });
      const deadline = Date.now() + WAIT_TIMEOUT_MS;
      while (presenting && Date.now() < deadline) {
        const beforeY = token.world.y;
        milliseconds += 1000 / 60;
        gm.advanceFrame(1 / 60);
        if (token.world.y !== beforeY && gm.token3DAdapter.isMovementInProgress(token))
          animated = true;
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
      await presentation;
      expect(animated).toBe(true);
      expect(token.__threeMesh).toBe(model);
    };
    show();
    const takeoff = menu.root.querySelector('path[data-action-id="take-flight"]');
    expect(takeoff).not.toBeNull();
    expect(takeoff.getAttribute('aria-disabled')).not.toBe('true');
    takeoff.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await finish();
    expect(app.state.gameplay.ownedTokens[0].movement).toEqual({
      spentFeet: 5,
      remainingFeet: 55,
      allowanceFeet: 60,
    });
    for (const kind of ['raise', 'lower']) {
      show();
      menu.root
        .querySelector(`path[data-action-id="flight-${kind}"]`)
        .dispatchEvent(new MouseEvent('click', { bubbles: true }));
      menu.root
        .querySelector(`path[data-sub-action-id="flight-${kind}-20"]`)
        .dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await finish();
    }
    expect(app.state.gameplay.ownedTokens[0].movement).toEqual({
      spentFeet: 45,
      remainingFeet: 15,
      allowanceFeet: 60,
    });
    show();
    menu.root
      .querySelector('path[data-action-id="flight-raise"]')
      .dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(
      menu.root
        .querySelector('path[data-sub-action-id="flight-raise-20"]')
        .getAttribute('aria-disabled')
    ).toBe('true');
    expect(
      menu.root
        .querySelector('path[data-sub-action-id="flight-raise-15"]')
        .getAttribute('aria-disabled')
    ).not.toBe('true');
    await app.input.endTurn(token);
    const beforeDrop = structuredClone(app.state.gameplay.ownedTokens[0].economy);
    show();
    expect(
      menu.root.querySelector('path[data-action-id="flight-raise"]').getAttribute('aria-disabled')
    ).toBe('true');
    const drop = menu.root.querySelector('path[data-action-id="flight-drop"]');
    expect(drop.getAttribute('aria-disabled')).not.toBe('true');
    drop.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await finish();
    expect(app.state.publicScene.actors.find((actor) => actor.id === token.id).pose).toMatchObject({
      kind: 'ground',
      world: { y: 0 },
    });
    expect(app.state.gameplay.ownedTokens[0].movement.spentFeet).toBe(45);
    expect(app.state.gameplay.ownedTokens[0].economy).toEqual(beforeDrop);
    expect(app.sheets.library.get(table.characterId).concentration).toBe(spellId);
    show();
    expect(
      menu.root.querySelector('path[data-action-id="take-flight"]').getAttribute('aria-disabled')
    ).toBe('true');
    expect(
      table.calls
        .filter((call) => call.operation === 'playerCommand')
        .map((call) => call.args[1].kind)
    ).toEqual([
      'action.use',
      'flight.takeoff',
      'flight.raise',
      'flight.lower',
      'turn.end',
      'flight.drop',
    ]);
  } finally {
    menu?.hide();
    menu?.root.remove();
    confirm.mockRestore();
    if (app) await app.destroy();
    clock.mockRestore();
    restoreFiles();
    await table.close();
    document.body.replaceChildren();
    delete document.body.dataset.sessionRole;
  }
}, 30000);

test('real player dice buttons work between turns and display the server-recorded result without spending budgets', async () => {
  const table = await createPlayerAuthorityTable();
  let app;
  try {
    const html = readFileSync(path.resolve(__dirname, '..', '..', '..', 'index.html'), 'utf8');
    document.body.innerHTML = new DOMParser().parseFromString(html, 'text/html').body.innerHTML;
    const gm = createCampaignBoard(null);
    app = await preparePlayerApplication({
      gameManager: gm,
      connection: table.connection,
      identity: { role: 'player' },
      resources: { catalog: async () => table.catalog, close() {} },
    });
    const replay = jest.spyOn(app.dice, 'play').mockImplementation(async (roll) => {
      validateAuthoritativeRoll(roll);
      return { completed: true };
    });
    await app.start();
    const token = gm.placedTokens[0];
    await app.input.endTurn(token);
    const before = structuredClone(app.state.gameplay.ownedTokens[0]);
    const dice = document.querySelector('[data-dice][data-sides="6"]');
    expect(dice.disabled).toBe(false);
    document.querySelector('[data-dice-count]').value = '1';
    for (let attempt = 0; attempt < 12; attempt++) {
      dice.click();
      await app.commands.idle;
      if (!replay.mock.calls.at(-1)?.[0]?.rerollRequired) break;
    }
    const own = app.state.gameplay.ownedTokens[0];
    expect(own.economy).toEqual(before.economy);
    expect(own.movement).toEqual(before.movement);
    const saved = await table.dm.connection.call('readCharacters', [table.campaign.id]);
    const native = gameplayRuntime(JSON.parse(saved.scene), gm.characterServices.library);
    const history = native.combat.history(native.actors.find((actor) => actor.id === token.id));
    const recorded = history.find((entry) => entry.rollResult);
    expect(recorded.expression).toBe('1d6');
    expect(recorded.rollResult.total).toBeGreaterThanOrEqual(1);
    expect(recorded.rollResult.total).toBeLessThanOrEqual(6);
    expect(app.controls.diceResult.textContent).toBe(recorded.rollText);
    expect(
      table.calls
        .filter((call) => call.operation === 'playerCommand')
        .map((call) => call.args[1].kind)
    ).toEqual(['turn.end', ...replay.mock.calls.map(() => 'roll')]);
    expect(gm.characterServices.combat).toBeNull();
  } finally {
    if (app) await app.destroy();
    await table.close();
    document.body.replaceChildren();
    delete document.body.dataset.sessionRole;
  }
}, 30000);

test.each([
  { mode: 'crawling at the entrance', prone: true, startX: 4, spent: 10, commands: ['traverse'] },
  {
    mode: 'walking up before entering',
    prone: false,
    startX: 2,
    spent: 15,
    commands: ['move', 'traverse'],
  },
  {
    mode: 'physical walking up before entering',
    physical: true,
    prone: false,
    startX: 2,
    spent: 15,
    commands: ['move', 'traverse'],
  },
  {
    mode: 'dismissing the offer during approach',
    prone: false,
    startX: 2,
    spent: 10,
    commands: ['move'],
    cancel: true,
  },
  {
    mode: 'flying through a non-five-foot opening elevation',
    prone: false,
    flying: true,
    startX: 2,
    spent: 19,
    commands: ['move', 'traverse'],
  },
  {
    mode: 'using only the last flying feet without crossing',
    prone: false,
    flying: true,
    exhausted: true,
    startX: 2,
    spent: 60,
    commands: ['move'],
  },
])(
  'the real player traversal popup uses native costs and server authority for $mode',
  async ({
    prone,
    startX,
    spent,
    commands,
    cancel = false,
    flying = false,
    exhausted = false,
    physical = false,
  }) => {
    const table = await createPlayerAuthorityTable({
      characterUpdates: {
        conditions: prone ? ['prone'] : [],
        ...(flying ? { fallTraits: { flySpeed: 60, hover: true } } : {}),
      },
    });
    const restoreFiles = installHumanoidAssetFiles();
    let milliseconds = 0;
    const clock = jest.spyOn(performance, 'now').mockImplementation(() => milliseconds);
    let app;
    try {
      const saved = await table.dm.connection.call('readCharacters', [table.campaign.id]);
      const library = new CampaignCharacters({ ...saved, catalog: table.catalog });
      const geometry = new TerrainGeometry({
        widthFeet: 25,
        depthFeet: 25,
        getTerrainHeightFeet: () => 0,
      });
      geometry.addSolid({
        id: 'door-wall',
        bounds: { min: { x: 24, y: 0, z: 0 }, max: { x: 25, y: 10, z: 25 } },
      });
      geometry.carve({
        id: 'door-cut',
        bounds: { min: { x: 24, y: 0, z: 10 }, max: { x: 25, y: 6, z: 15 } },
      });
      const scene = JSON.parse(saved.scene);
      scene.version = 2;
      if (physical) scene.movementRules = { version: 1, walking: 'physical' };
      scene.terrain.geometry = geometry.save();
      Object.assign(scene.creatures[0], {
        gridX: startX,
        gridY: 2,
        pose: {
          kind: flying ? 'flight' : 'ground',
          world: { x: startX + 0.5, y: flying ? 1 : 0, z: 2.5 },
        },
      });
      if (exhausted) {
        const native = gameplayRuntime(scene, library);
        const actor = native.actors.find((actor) => actor.id === 'token-1');
        const ticket = native.combat.beginConnectionMovement(actor, 58, 'fly');
        native.combat.finishMovement(ticket, 58);
        scene.combat = native.combat.snapshot();
      }
      const world = CampaignWorld.fromScene(scene, { ruleset: '2024', library });
      world.addMap({
        id: 'inside',
        name: 'Inside',
        originFeet: { x: 25, y: 0, z: 0 },
        quarterTurns: 0,
        base: 'ground',
        grid: scene.grid,
        terrain: { ...scene.terrain, geometry: { version: 1, volumes: [] } },
      });
      world.addConnection({
        id: 'doorway',
        name: 'Doorway',
        kind: 'door',
        open: true,
        ends: [
          { mapId: 'map-main', positionFeet: { x: 22.5, y: 0, z: 12.5 } },
          { mapId: 'inside', positionFeet: { x: 2.5, y: 0, z: 12.5 } },
        ],
        feature: { mapId: 'map-main', volumeIds: ['door-cut'] },
        pathFeet: [],
      });
      await table.dm.connection.call('commitScene', [
        table.campaign.id,
        {
          ruleset: '2024',
          revision: saved.sceneRevision,
          charactersRevision: saved.revision,
          scene: JSON.stringify(world.save()),
        },
      ]);
      const html = readFileSync(path.resolve(__dirname, '..', '..', '..', 'index.html'), 'utf8');
      document.body.innerHTML = new DOMParser().parseFromString(html, 'text/html').body.innerHTML;
      const gm = createCampaignBoard(null);
      delete gm.__threeTestDouble;
      gm.token3DAdapter.attach();
      app = await preparePlayerApplication({
        gameManager: gm,
        connection: table.connection,
        identity: { role: 'player' },
        resources: { catalog: async () => table.catalog, close() {} },
      });
      await app.start();
      const token = gm.placedTokens[0];
      const popup = app.traversalPopup;
      expect(popup).toBeDefined();
      popup.open('doorway', {}, token);
      if (cancel)
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      let approachSettled = false;
      const approaching = popup.ready.then((value) => {
        approachSettled = true;
        return value;
      });
      const approachDeadline = Date.now() + WAIT_TIMEOUT_MS;
      while (!approachSettled && Date.now() < approachDeadline) {
        milliseconds += 1000 / 60;
        gm.advanceFrame(1 / 60);
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
      if (!approachSettled) throw new Error('The traversal approach did not settle');
      const offered = await approaching;
      if (physical) {
        const command = table.calls.find(
          (call) => call.operation === 'playerCommand' && call.args[1].kind === 'move'
        ).args[1];
        expect(command.payload.target.surface).toMatchObject({ x: 22.5, y: 0, z: 12.5 });
        expect(command.payload.closest).not.toBe(true);
      }
      if (cancel || exhausted) {
        expect(offered).toBe(false);
        expect(popup.root.hidden).toBe(true);
        expect(token.mapId).toBe('map-main');
        expect(token.world.x).toBe(exhausted ? 2.5 : 4.5);
        expect(token.world.y).toBeCloseTo(exhausted ? 0.6 : 0, 6);
        expect(token.world.z).toBe(2.5);
        expect(app.state.gameplay.ownedTokens[0].movement.spentFeet).toBe(spent);
        expect(
          table.calls
            .filter((call) => call.operation === 'playerCommand')
            .map((call) => call.args[1].kind)
        ).toEqual(commands);
        return;
      }
      expect(popup.root.hidden).toBe(false);
      expect(popup.confirm.disabled).toBe(false);
      expect(popup.confirm.textContent).toContain(`(${prone || flying ? 10 : 5} ft)`);
      expect(popup.root.querySelector('[data-door-action="lock"]')).toBeNull();
      popup.confirm.click();
      let crossingSettled = false;
      const crossing = popup.ready.then((value) => {
        crossingSettled = true;
        return value;
      });
      const crossingDeadline = Date.now() + WAIT_TIMEOUT_MS * 2;
      while (!crossingSettled && Date.now() < crossingDeadline) {
        milliseconds += 1000 / 60;
        gm.advanceFrame(1 / 60);
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
      if (!crossingSettled) throw new Error('The traversal crossing did not settle');
      expect(await crossing).toMatchObject({ outcome: 'applied' });
      expect(popup.root.hidden).toBe(true);
      expect(app.state.publicScene.actors.find((actor) => actor.id === token.id)).toMatchObject({
        mapId: 'inside',
        gridX: 0,
        gridY: 2,
      });
      expect(app.state.gameplay.ownedTokens[0].movement).toEqual({
        spentFeet: spent,
        remainingFeet: (flying ? 60 : 30) - spent,
        allowanceFeet: flying ? 60 : 30,
        ...(physical ? { groundAllowanceFeet: 30 - spent, climbAllowanceFeet: 0 } : {}),
      });
      if (flying) {
        expect(token.flightActive).toBe(true);
        expect(token.world.y).toBeCloseTo(0.2, 6);
      }
      expect(app.state.gameplay.ownedTokens[0].economy.actions).toBe(1);
      expect(app.sheets.library.get(table.characterId).conditions.includes('prone')).toBe(prone);
      expect(
        table.calls
          .filter((call) => call.operation === 'playerCommand')
          .map((call) => call.args[1].kind)
      ).toEqual(commands);
      expect(
        table.calls.some((call) => ['commitScene', 'playerCommit'].includes(call.operation))
      ).toBe(false);
      expect(gm.characterServices.combat).toBeNull();
    } finally {
      if (app) await app.destroy();
      clock.mockRestore();
      restoreFiles();
      await table.close();
      document.body.replaceChildren();
      delete document.body.dataset.sessionRole;
    }
  },
  30000
);

test('real player radial cosmetics use authoritative availability and replay the exact accepted variant without rule costs', async () => {
  const table = await createPlayerAuthorityTable({ activeTurn: false });
  const restoreFiles = installHumanoidAssetFiles();
  let app;
  try {
    const html = readFileSync(path.resolve(__dirname, '..', '..', '..', 'index.html'), 'utf8');
    document.body.innerHTML = new DOMParser().parseFromString(html, 'text/html').body.innerHTML;
    const gm = createCampaignBoard(null);
    delete gm.__threeTestDouble;
    gm.token3DAdapter.attach();
    app = await preparePlayerApplication({
      gameManager: gm,
      connection: table.connection,
      identity: { role: 'player' },
      resources: { catalog: async () => table.catalog, close() {} },
    });
    await app.start();
    gm.advanceFrame();
    const token = gm.placedTokens[0];
    const model = token.__threeMesh;
    const position = { ...token.world };
    const before = structuredClone(app.state.gameplay.ownedTokens[0]);
    const wave = await app.input.applyRadial(token, 'action-wave');
    expect(wave.receipt).toMatchObject({
      kind: 'emote',
      actionId: 'action-wave',
      animationKey: 'actionWave',
    });
    await wave.presentation;
    const data = gm.token3DAdapter._tokenAnimationData.get(token);
    expect(data.current).toBe('actionWave');
    const waveTime = data.actions.actionWave.time;
    gm.advanceFrame(0.25);
    expect(data.actions.actionWave.time).toBeGreaterThan(waveTime);
    const idle = await app.input.applyRadial(token, 'emote-idle');
    await idle.presentation;
    const request = table.calls.filter((call) => call.operation === 'playerCommand').at(-1).args[1];
    expect(request.payload.animationKey).toMatch(/^idle(?:Variant[2-5])?$/);
    expect(data.current).toBe(request.payload.animationKey);
    expect(token.__threeMesh).toBe(model);
    expect(token.world).toEqual(position);
    expect(app.state.gameplay.ownedTokens[0].economy).toEqual(before.economy);
    expect(app.state.gameplay.ownedTokens[0].movement).toEqual(before.movement);
  } finally {
    if (app) await app.destroy();
    restoreFiles();
    await table.close();
    document.body.replaceChildren();
    delete document.body.dataset.sessionRole;
  }
}, 30000);

test.each(['private restore fields', 'invalid flight-control visibility'])(
  '%s in a real player projection are rejected before changing native actors or assigned records',
  async (flaw) => {
    const table = await createPlayerAuthorityTable();
    let app;
    try {
      const html = readFileSync(path.resolve(__dirname, '..', '..', '..', 'index.html'), 'utf8');
      document.body.innerHTML = new DOMParser().parseFromString(html, 'text/html').body.innerHTML;
      const gameManager = createCampaignBoard(null);
      app = await preparePlayerApplication({
        gameManager,
        connection: table.connection,
        identity: { role: 'player' },
        resources: { catalog: async () => table.catalog, close() {} },
      });
      await app.start();
      const popup = app.traversalPopup;
      const invalid = JSON.parse(JSON.stringify(app.state));
      if (flaw === 'private restore fields')
        invalid.publicScene.combat = { activeTokenId: 'private-hidden-token' };
      else invalid.gameplay.ownedTokens[0].availability['flight.takeoff'].visible = 'yes';
      invalid.sceneRevision++;
      await expect(app.showState(invalid)).rejects.toThrow(/public|private/i);
      expect(gameManager.placedTokens).toEqual([]);
      expect(popup.root.isConnected).toBe(false);
      expect(app.traversalPopup).toBeNull();
      expect(app.sheets.library.list()).toHaveLength(1);
      expect(app.state.sceneRevision).toBeLessThan(invalid.sceneRevision);
    } finally {
      if (app) await app.destroy();
      await table.close();
      document.body.replaceChildren();
      delete document.body.dataset.sessionRole;
    }
  },
  30000
);

test.each([
  { name: 'committed checkpoints', pendingCheckpoints: false, redirect: false },
  { name: 'pending checkpoints', pendingCheckpoints: true, redirect: false },
  { name: 'mid-run redirects', pendingCheckpoints: true, redirect: true },
  { name: 'layered redirects', pendingCheckpoints: true, redirect: true, layered: true },
  {
    name: 'physical mid-run redirects',
    pendingCheckpoints: true,
    redirect: true,
    physical: true,
  },
  {
    name: 'physical mid-run redirects with supported volumes',
    pendingCheckpoints: true,
    redirect: true,
    physical: true,
    layered: true,
  },
  {
    name: 'physical combat redirects',
    pendingCheckpoints: true,
    redirect: true,
    physical: true,
    layered: true,
    activeTurn: true,
  },
  {
    name: 'physical first move after starting combat',
    pendingCheckpoints: true,
    redirect: true,
    physical: true,
    layered: true,
    startTurn: true,
  },
  {
    name: 'physical flight redirects',
    pendingCheckpoints: true,
    redirect: true,
    physical: true,
    flight: true,
  },
  {
    name: 'physical flight cross-floor landing',
    pendingCheckpoints: true,
    redirect: true,
    physical: true,
    flight: true,
    crossFloor: true,
  },
])(
  'DM run turns preserve facing and live poses with $name',
  async ({
    pendingCheckpoints,
    redirect,
    layered = false,
    physical = false,
    activeTurn = false,
    startTurn = false,
    flight = false,
    crossFloor = false,
  }) => {
    const table = await createPlayerAuthorityTable({
      activeTurn,
      characterUpdates: flight
        ? { speed: 100, fallTraits: { flySpeed: 100 } }
        : activeTurn || startTurn
          ? { speed: 100 }
          : {},
    });
    const restoreFiles = installHumanoidAssetFiles();
    let milliseconds = 0;
    const clock = jest.spyOn(performance, 'now').mockImplementation(() => milliseconds);
    let gm;
    const failures = [];
    let published = 0;
    try {
      const state = await table.dm.connection.call('readCharacters', [table.campaign.id]);
      const store = {
        identity: table.dm.identity,
        storageInfo: { kind: 'host' },
        readCharacters: (id) => table.dm.connection.call('readCharacters', [id]),
        readScene: (id) => table.dm.connection.call('readScene', [id]),
        commitCharacters: (id, changes) =>
          table.dm.connection.call('commitCharacters', [id, changes]),
        commitScene: (id, changes) => table.dm.connection.call('commitScene', [id, changes]),
        publishLivePresentations: async (id, packet) => {
          try {
            const result = await table.dm.connection.call('publishLivePresentations', [id, packet]);
            published++;
            return result;
          } catch (error) {
            const canonical = await table.dm.connection.call('readCharacters', [id]);
            failures.push({
              message: error.message,
              code: error.code,
              packet,
              canonical: JSON.parse(canonical.scene).creatures[0],
            });
            throw error;
          }
        },
      };
      const library = new CampaignCharacters({ ...state, store, catalog: table.catalog });
      gm = createCampaignBoard(library);
      delete gm.__threeTestDouble;
      gm.characterServices = null;
      connectCharacterServices(gm, { library, catalog: new CompendiumCatalog(table.catalog) });
      const adapter = gm.token3DAdapter;
      adapter.attach();
      if (flight)
        jest.spyOn(adapter, '_ensureFlightAnimations').mockImplementation(async (token) => {
          installControlledFlightAnimations(adapter, token);
        });
      const autosave = new CampaignAutosave({
        gameManager: gm,
        library,
        combat: gm.characterServices.combat,
      });
      let restored = decodeScene(state.scene, { ruleset: library.ruleset, library });
      if (physical) {
        const world = CampaignWorld.fromScene(restored, { ruleset: library.ruleset, library });
        restored = { ...world.save(), movementRules: { version: 1, walking: 'physical' } };
      }
      if (flight)
        restored.creatures[0].pose = {
          kind: 'flight',
          world: { ...restored.creatures[0].pose.world, y: 3 },
        };
      if (crossFloor) {
        const upper = JSON.parse(JSON.stringify(restored.maps[0]));
        upper.id = 'flight-upper-map';
        upper.name = 'Flight landing floor';
        upper.originFeet.y += 10;
        restored.maps.push(upper);
      }
      await autosave.start(restored);
      gm.advanceFrame();
      const token = gm.placedTokens[0];
      token.publicSizeMultiplier = 2;
      setTokenMovementSettings(token, { mode: 'run' });
      if (layered)
        gm.terrainEngine.addVolume({
          id: 'raised-corner',
          layerId: 'ground',
          bounds: { min: { x: 20, y: 0, z: 20 }, max: { x: 25, y: 10, z: 25 } },
        });
      autosave.changed('run test');
      await autosave.flush();
      let turnDurableBeforeLive = null;
      if (startTurn) {
        jest.spyOn(autosave, '_schedule').mockImplementation(() => {});
        gm.characterServices.combat.startTurn(token);
      }

      for (const [gridX, gridY] of [
        [3, 1],
        [3, 3],
        [1, 3],
        [1, 1],
      ]) {
        if (pendingCheckpoints) {
          token.facingAngle += 0.4;
          adapter.updateTokenOrientation(token);
        }
        const initialX = gridX + (redirect ? Math.sign(gridX - token.gridX) : 0);
        const initialY = gridY + (redirect ? Math.sign(gridY - token.gridY) : 0);
        const requested = adapter.requestMoveToGrid(token, initialX, initialY);
        expect(requested).toBeTruthy();
        if (startTurn && turnDurableBeforeLive === null)
          expect(requested).toMatchObject({ goal: null, queued: true });
        if (startTurn && turnDurableBeforeLive === null) {
          await waitForCondition(() => published > 0, 'The first combat move was not published');
          const canonical = await table.dm.connection.call('readCharacters', [table.campaign.id]);
          turnDurableBeforeLive = JSON.parse(canonical.scene).combat.active;
          await autosave._save({ allowMovementCheckpoint: true });
        }
        for (let frame = 0; frame < 1200 && adapter.isMovementInProgress(token); frame++) {
          const previous = { ...token.world };
          if (redirect && frame === (flight ? 15 : 60))
            expect(adapter.requestMoveToGrid(token, gridX, gridY)).toMatchObject({ queued: true });
          milliseconds += 1000 / 120;
          gm.advanceFrame();
          if (physical && frame === (flight ? 15 : 90))
            await autosave._save({ allowMovementCheckpoint: true });
          const dx = token.world.x - previous.x;
          const dz = token.world.z - previous.z;
          const distance = Math.hypot(dx, dz);
          if (distance > 0.001 && adapter._movementStates.get(token)?.phase === 'walk') {
            const direction = new gm.threeSceneManager.three.Vector3(0, 0, 1).applyQuaternion(
              token.__threeMesh.quaternion
            );
            const dot =
              (direction.x * dx + direction.z * dz) /
              (Math.hypot(direction.x, direction.z) * distance);
            expect(dot).toBeGreaterThan(0.995);
          }
          await Promise.resolve();
          if (frame % 30 === 0) await new Promise((resolve) => setTimeout(resolve, 0));
        }
        expect(adapter.isMovementInProgress(token)).toBe(false);
        await waitForCondition(() => !autosave.liveTask, 'Live run publications did not settle');
        if (startTurn) expect(turnDurableBeforeLive).toBe(true);
        expect(failures).toEqual([]);
        if (!pendingCheckpoints) await autosave.flush();
      }
      if (flight && !crossFloor) {
        for (const [kind, feet] of [
          ['raise', 5],
          ['lower', 20],
          ['takeoff', 5],
          ['raise', 10],
        ]) {
          await adapter.applyFlightCommand(token, kind, feet);
          for (let frame = 0; frame < 1200 && adapter.isMovementInProgress(token); frame++) {
            milliseconds += 1000 / 120;
            gm.advanceFrame();
            await Promise.resolve();
            if (frame % 30 === 0) await new Promise((resolve) => setTimeout(resolve, 0));
          }
          expect(adapter.isMovementInProgress(token)).toBe(false);
          await waitForCondition(() => !autosave.liveTask, 'Live vertical flight did not settle');
          await autosave.flush();
          expect(failures).toEqual([]);
        }
      }
      if (crossFloor) {
        await adapter.setSelectedToken(token);
        await adapter.applyFlightCommand(token, 'lower', 5);
        for (let frame = 0; frame < 2400 && adapter.isMovementInProgress(token); frame++) {
          milliseconds += 1000 / 120;
          gm.advanceFrame();
          await Promise.resolve();
          if (frame % 30 === 0) await new Promise((resolve) => setTimeout(resolve, 0));
        }
        expect(adapter.isMovementInProgress(token)).toBe(false);
        await waitForCondition(() => !autosave.liveTask, 'Cross-floor flight did not settle');
        expect(failures).toEqual([]);
        expect(token.mapId).toBe('flight-upper-map');
        expect(token.flightActive).toBeUndefined();
        const persisted = await table.dm.connection.call('readCharacters', [table.campaign.id]);
        const actor = JSON.parse(persisted.scene).creatures[0];
        expect(actor.mapId).toBe('flight-upper-map');
        expect(actor.pose.kind).toBe('ground');
      }
      await autosave.flush();
      expect(published).toBeGreaterThan(0);
      expect(token.world).toEqual({ x: 1.5, y: crossFloor ? 0 : flight ? 3 : 0, z: 1.5 });
    } finally {
      try {
        if (gm) disposeConnectedTravelBoard(gm);
      } finally {
        clock.mockRestore();
        restoreFiles();
        await table.close();
      }
    }
  },
  30000
);

test("multiplayer regression: native DM and player animate each other's real saved moves without echo saves or costs", async () => {
  const table = await createPlayerAuthorityTable({ liveUpdates: true });
  const restoreFiles = installHumanoidAssetFiles();
  let milliseconds = 0;
  const clock = jest.spyOn(performance, 'now').mockImplementation(() => milliseconds);
  let gameManager;
  let playerApp;
  let disposeUpdates;
  const parent = document.createElement('section');
  document.body.append(parent);
  try {
    const state = await table.dm.connection.call('readCharacters', [table.campaign.id]);
    const store = {
      identity: table.dm.identity,
      storageInfo: { kind: 'host' },
      readCharacters: (id) => table.dm.connection.call('readCharacters', [id]),
      commitCharacters: (id, changes) =>
        table.dm.connection.call('commitCharacters', [id, changes]),
      commitScene: (id, changes) => table.dm.connection.call('commitScene', [id, changes]),
      publishLivePresentations: (id, packet) =>
        table.dm.connection.call('publishLivePresentations', [id, packet]),
      subscribeChanges: (listener) => table.dm.connection.subscribe(listener),
    };
    const library = new CampaignCharacters({ ...state, store, catalog: table.catalog });
    gameManager = createCampaignBoard(library);
    delete gameManager.__threeTestDouble;
    gameManager.characterServices = null;
    connectCharacterServices(gameManager, {
      library,
      catalog: new CompendiumCatalog(table.catalog),
    });
    gameManager.token3DAdapter.attach();
    const autosave = new CampaignAutosave({
      gameManager,
      library,
      combat: gameManager.characterServices.combat,
    });
    await autosave.start(decodeScene(state.scene, { ruleset: library.ruleset, library }));
    gameManager.advanceFrame();
    const token = gameManager.placedTokens[0];
    const model = token.__threeMesh;
    const camera = gameManager.threeSceneManager.snapshotView();
    disposeUpdates = attachHostSessionUpdates({
      gameManager,
      services: {
        campaign: library.campaign,
        library,
        autosave,
        workspace: { store },
      },
      parent,
    });
    await waitForCondition(
      () => parent.textContent.includes('up to date'),
      'The DM session did not become current before the player command'
    );
    expect(parent.textContent).toMatch(/up to date/);
    const playerState = await table.connection.call('playerState', [{ presentationVersion: 1 }]);
    const commands = new PlayerCommandAdapter({
      connection: table.connection,
      getState: () => playerState,
    });
    const moved = await commands.move('token-1', { mapId: 'map-main', gridX: 2, gridY: 1 });
    await waitForCondition(
      () => gameManager.token3DAdapter.isMovementInProgress(token),
      'The DM did not receive the player movement presentation'
    );
    expect(parent.textContent).not.toMatch(/conflict|reopen|invalid/i);
    expect(gameManager.token3DAdapter.isMovementInProgress(token)).toBe(true);
    expect(token.world.x).toBe(1.5);
    milliseconds += 100;
    gameManager.advanceFrame();
    expect(token.world.x).toBeGreaterThan(1.5);
    expect(token.world.x).toBeLessThan(2.5);
    for (
      let frame = 0;
      frame < 600 && gameManager.token3DAdapter.isMovementInProgress(token);
      frame++
    ) {
      milliseconds += 1000 / 120;
      gameManager.advanceFrame();
    }
    await waitForCondition(
      () => parent.textContent.includes('up to date'),
      'The DM did not acknowledge the player movement checkpoint'
    );
    expect(parent.textContent).toMatch(/up to date/);
    expect(token.__threeMesh).toBe(model);
    expect(token.world.x).toBe(2.5);
    expect(gameManager.threeSceneManager.snapshotView()).toEqual(camera);
    expect(autosave.dirty).toBe(false);
    const current = await store.readCharacters(table.campaign.id);
    expect(current.sceneRevision).toBe(moved.applied.sceneRevision);
    expect(JSON.parse(current.scene).creatures[0].pose.world.x).toBe(2.5);
    expect(gameManager.characterServices.combat.status(token).movement).toMatchObject({
      spent: 5,
      remaining: 25,
    });
    const html = readFileSync(path.resolve(__dirname, '..', '..', '..', 'index.html'), 'utf8');
    document.body.innerHTML = new DOMParser().parseFromString(html, 'text/html').body.innerHTML;
    const playerManager = createCampaignBoard(null);
    delete playerManager.__threeTestDouble;
    playerManager.token3DAdapter.attach();
    playerApp = await preparePlayerApplication({
      gameManager: playerManager,
      connection: table.connection,
      identity: { role: 'player' },
      resources: { catalog: async () => table.catalog, close() {} },
    });
    await playerApp.start();
    playerManager.advanceFrame();
    const playerToken = playerManager.placedTokens[0];
    const playerModel = playerToken.__threeMesh;
    const playerCamera = playerManager.threeSceneManager.snapshotView();
    expect(gameManager.token3DAdapter.requestMoveToGrid(token, 3, 1)).not.toBeNull();
    for (
      let frame = 0;
      frame < 600 && gameManager.token3DAdapter.isMovementInProgress(token);
      frame++
    ) {
      milliseconds += 1000 / 120;
      gameManager.advanceFrame();
      playerManager.advanceFrame();
      await Promise.resolve();
    }
    expect(token.world.x).toBe(3.5);
    await waitForCondition(
      () => playerManager.token3DAdapter.isMovementInProgress(playerToken),
      'The player did not receive the DM movement presentation promptly',
      1000
    );
    expect(playerManager.token3DAdapter.isMovementInProgress(playerToken)).toBe(true);
    expect(playerToken.world.x).toBe(2.5);
    milliseconds += 100;
    playerManager.advanceFrame();
    expect(playerToken.world.x).toBeGreaterThan(2.5);
    expect(playerToken.world.x).toBeLessThan(3.5);
    for (
      let frame = 0;
      frame < 600 && playerManager.token3DAdapter.isMovementInProgress(playerToken);
      frame++
    ) {
      milliseconds += 1000 / 120;
      playerManager.advanceFrame();
    }
    await autosave.flush();
    await playerApp.refresh();
    expect(playerToken.__threeMesh).toBe(playerModel);
    expect(playerToken.world.x).toBe(3.5);
    expect(playerManager.threeSceneManager.snapshotView()).toEqual(playerCamera);
    expect(playerApp.input.movementBudget(playerToken)).toEqual({
      spentFeet: 10,
      remainingFeet: 20,
      allowanceFeet: 30,
    });
    const afterDM = await store.readCharacters(table.campaign.id);
    expect(afterDM.sceneRevision).toBe(playerApp.state.sceneRevision);
    expect(afterDM.sceneRevision).toBe(moved.applied.sceneRevision + 1);
    expect(autosave.dirty).toBe(false);
  } finally {
    try {
      if (playerApp) await playerApp.destroy();
      disposeUpdates?.();
      if (gameManager) disposeConnectedTravelBoard(gameManager);
    } finally {
      table.connection.close();
      table.dm.connection.close();
      clock.mockRestore();
      restoreFiles();
      parent.remove();
      document.body.replaceChildren();
      delete document.body.dataset.sessionRole;
      await table.close();
    }
  }
}, 30000);

test('a real validated intent cannot consume a receipt with an unauthorized FROM or mismatched approved route', async () => {
  const table = await createPlayerAuthorityTable();
  try {
    const state = await table.connection.call('playerState', [{ presentationVersion: 1 }]);
    let applied = false;
    const adapter = new PlayerCommandAdapter({
      getState: () => state,
      connection: {
        call: async (operation, [campaignId, command]) => {
          expect(validatePlayerCommand(command)).toBe(command);
          const result = await table.connection.call(operation, [campaignId, command]);
          expect(
            validatePlayerCommandResult(result, { cachedAssets: state.publicScene.assets })
          ).toBe(result);
          result.receipt.motion.from.mapId = 'private-unauthorized-map';
          return result;
        },
      },
      onReceipt: () => {
        applied = true;
      },
    });
    await expect(
      adapter.move('token-1', { mapId: 'map-main', gridX: 2, gridY: 1 })
    ).rejects.toThrow();
    expect(applied).toBe(false);
    expect(state.publicScene.actors[0].pose.world.x).toBe(1.5);
  } finally {
    await table.close();
  }
}, 30000);

test('a DM-first canonical commit rejects the stale player intent and refreshes its actual pose without replacing the native actor or camera', async () => {
  const table = await createPlayerAuthorityTable();
  let app;
  try {
    const html = readFileSync(path.resolve(__dirname, '..', '..', '..', 'index.html'), 'utf8');
    document.body.innerHTML = new DOMParser().parseFromString(html, 'text/html').body.innerHTML;
    const gameManager = createCampaignBoard(null);
    app = await preparePlayerApplication({
      gameManager,
      connection: table.connection,
      identity: { role: 'player' },
      resources: { catalog: async () => table.catalog, close() {} },
    });
    await app.start();
    const actor = gameManager.placedTokens[0];
    const camera = gameManager.threeSceneManager.snapshotView();
    const saved = await table.dm.connection.call('readCharacters', [table.campaign.id]);
    const scene = JSON.parse(saved.scene);
    scene.creatures[0].gridX = 3;
    scene.creatures[0].pose.world.x = 3.5;
    await table.dm.connection.call('commitScene', [
      table.campaign.id,
      {
        ruleset: '2024',
        revision: saved.sceneRevision,
        charactersRevision: saved.revision,
        scene: JSON.stringify(scene),
      },
    ]);
    await expect(app.input.requestMove(actor, { gridX: 2, gridY: 1 })).rejects.toMatchObject({
      status: 409,
      code: 'stale-revision',
    });
    expect(gameManager.placedTokens[0]).toBe(actor);
    expect(actor.world.x).toBe(3.5);
    expect(gameManager.threeSceneManager.snapshotView()).toBe(camera);
    expect(app.input.movementBudget(actor).spentFeet).toBe(0);
    expect(app.state.sceneRevision).toBeGreaterThan(saved.sceneRevision);
  } finally {
    if (app) await app.destroy();
    await table.close();
    document.body.replaceChildren();
    delete document.body.dataset.sessionRole;
  }
}, 30000);
