import * as three from 'three';
import CampaignTraversalPopup from '../../../src/ui/campaigns/CampaignTraversalPopup.js';
import { TOKEN_3D_MODELS } from '../../../src/config/token-adapter/MannequinConfig.js';
import {
  addPointerView,
  clickFeature,
  createConnectedTravelBoard,
  disposeConnectedTravelBoard,
  settleConnectionTravel,
} from '../../helpers/connectedTravelBoard.js';
import { installHumanoidAssetFiles, stepHumanoid } from '../../helpers/humanoid-fixture.js';
import { CharacterLibrary } from '../../../src/entities/characters/CharacterLibrary.js';
import { TerrainEngine } from '../../../src/terrain/TerrainEngine.js';
import CampaignWorld from '../../../src/campaigns/CampaignWorld.js';
import { prepareHearthfoldCityResidencesLayout } from '../../../src/campaigns/HearthfoldCityResidencesReview.js';
import { captureCampaignScene } from '../../../src/campaigns/SceneWorld.js';
import { sceneState } from '../../helpers/sceneState.js';
import { getConnectionTravelOption } from '../../../src/campaigns/CampaignTravel.js';

let restoreFiles;
beforeAll(() => {
  restoreFiles = installHumanoidAssetFiles();
});
afterAll(() => restoreFiles());

async function fixture({
  mapId = 'map-main',
  position = { x: 5.5, y: 0, z: 10.5 },
  allowance = 30,
  physical = false,
} = {}) {
  const gm = await createConnectedTravelBoard({ mapId, position });
  const actor = gm.placedTokens[0];
  const adapter = gm.token3DAdapter;
  adapter.releaseTokenVisual(actor);
  const config = TOKEN_3D_MODELS[actor.type];
  const mesh = await adapter._create3DToken(actor, gm.threeSceneManager.scene, {
    ...config,
    animations: { idle: config.animations.idle, walk: config.animations.walk },
  });
  expect(mesh).toBeTruthy();
  const canvas = addPointerView(
    gm,
    new three.Vector3(11.1, 1.2, 10.5),
    new three.Vector3(5, 4, 11.5)
  );
  const session = gm.characterServices.combat;
  if (physical) gm.campaignWorld.setWalkingMetric('physical');
  session.startTurn(actor);
  session.adjustMovement(actor, allowance);
  const popup = new CampaignTraversalPopup({ gameManager: gm }).attach();
  return { gm, actor, adapter, mesh, canvas, session, popup };
}

function finishWalking(context) {
  const { gm, actor, adapter, mesh } = context;
  for (let frame = 0; frame < 6000 && adapter.isMovementInProgress(actor); frame++) {
    stepHumanoid({ adapter, token: actor, mesh }, 1 / 60);
    gm.advanceFrame();
  }
  gm.advanceFrame();
  expect(adapter.isMovementInProgress(actor)).toBe(false);
}

function dispose({ gm, popup, canvas }) {
  popup.dispose();
  canvas.remove();
  disposeConnectedTravelBoard(gm);
}

test('a physical stair top continues from a saved middle tread across turns without a legacy prompt', async () => {
  localStorage.clear();
  const library = new CharacterLibrary({ ruleset: '2014', catalog: [], storage: localStorage });
  const characterId = library.create('Stair Scout');
  const input = sceneState({ characterId, name: 'Stair Scout' });
  const saved = input.creatures[0];
  input.creatures = [];
  input.version = 2;
  input.grid = { cols: 25, rows: 25, tileWorldSize: 1 };
  input.terrain.heights = Array.from({ length: 25 }, () => Array(25).fill(0));
  input.terrain.geometry = new TerrainEngine(25, 25).geometry.save();
  const context = { ruleset: '2014', library };
  const scene = prepareHearthfoldCityResidencesLayout(input, context);
  scene.movementRules = { version: 1, walking: 'physical' };
  const world = CampaignWorld.fromScene(scene, context);
  const passage = world
    .getLogicalPassages()
    .find((entry) => world.getPlannedStairLayout(entry.id)?.stairProfile === 'hearthfold-straight');
  const flight = world.getPlannedStairLayout(passage.id);
  const map = world.getMap(flight.lowerMapId);
  const mid = flight.lowerPath[7];
  saved.mapId = map.id;
  saved.gridX = Math.floor(mid.x / 5);
  saved.gridY = Math.floor(mid.z / 5);
  saved.pose = {
    kind: 'ground',
    world: Object.fromEntries(
      ['x', 'y', 'z'].map((axis) => [axis, (mid[axis] * map.grid.tileWorldSize) / 5])
    ),
  };
  scene.creatures.push(saved);
  scene.view.mapId = map.id;
  scene.view.focusTokenId = saved.id;
  for (const entry of scene.maps) entry.terrain.placeables = [];
  const gm = await createConnectedTravelBoard({ library, scene });
  const actor = gm.placedTokens[0];
  const adapter = gm.token3DAdapter;
  adapter.releaseTokenVisual(actor);
  const config = TOKEN_3D_MODELS[actor.type];
  await adapter._create3DToken(actor, gm.threeSceneManager.scene, {
    ...config,
    animations: { idle: config.animations.idle, walk: config.animations.walk },
  });
  const popup = new CampaignTraversalPopup({ gameManager: gm }).attach();
  const session = gm.characterServices.combat;
  const initialHeight = actor.world.y;
  const walkingWeights = [];
  const observeWalking = () => {
    const motion = adapter._movementStates.get(actor)?.openingCrossing;
    const phase = motion?.phases[motion.index];
    if (motion?.plan.physicalMovement && motion.started && phase?.loop) {
      const data = adapter._tokenAnimationData.get(actor);
      walkingWeights.push(data.actions[phase.key].getEffectiveWeight());
    }
  };
  try {
    session.startTurn(actor);
    session.adjustMovement(actor, 3.25);
    const option = getConnectionTravelOption(gm, actor, passage.id);
    expect(option.allowed).toBe(true);
    expect(option.approach).toBeUndefined();
    expect(option.costFeet).toBeLessThanOrEqual(3.25);
    popup.open(passage.id);
    await settleConnectionTravel(gm, actor, popup.ready, () => {
      observeWalking();
      expect(popup.root.hidden).toBe(true);
      if (actor.mapId === flight.lowerMapId)
        expect(actor.world.y).toBeGreaterThanOrEqual(initialHeight - 1e-6);
    });
    expect(actor.mapId).toBe(flight.lowerMapId);
    expect(actor.world.y).toBeGreaterThan(initialHeight);
    expect(session.status(actor).movement.spent).toBeGreaterThan(0);
    expect(session.status(actor).movement.spent).toBeLessThanOrEqual(3.25);
    const checkpoint = await captureCampaignScene(gm, library, {});
    expect(checkpoint.creatures.find((entry) => entry.id === actor.id).pose.world).toEqual(
      actor.world
    );
    session.endTurn();
    session.startTurn(actor);
    const nextHeight = actor.world.y;
    popup.open(passage.id);
    await settleConnectionTravel(gm, actor, popup.ready, () => {
      observeWalking();
      expect(popup.root.hidden).toBe(true);
      if (actor.mapId === flight.lowerMapId)
        expect(actor.world.y).toBeGreaterThanOrEqual(nextHeight - 1e-6);
    });
    expect(actor.mapId).toBe(flight.upperMapId);
    expect(session.status(actor).movement.spent).toBeGreaterThan(0);
    expect(session.status(actor).movement.spent).toBeLessThan(20);
    expect(gm.campaignMapFailure).toBeFalsy();
    expect(walkingWeights.length).toBeGreaterThan(10);
    expect(Math.min(...walkingWeights)).toBeGreaterThan(0.99);
    for (let cycle = 0; cycle < 2; cycle++) {
      const spent = session.status(actor).movement.spent;
      popup.open(passage.id);
      let lowerViewDuringEntry = false;
      await settleConnectionTravel(gm, actor, popup.ready, () => {
        if (
          adapter._movementStates.get(actor)?.openingCrossing &&
          gm.campaignTraversalAnimating &&
          actor.mapId === flight.lowerMapId
        )
          lowerViewDuringEntry ||= gm.campaignMapId === flight.lowerMapId;
      });
      expect(lowerViewDuringEntry).toBe(true);
      expect(actor.mapId).toBe(flight.lowerMapId);
      expect(actor.world).toEqual(
        Object.fromEntries(
          ['x', 'y', 'z'].map((axis) => [
            axis,
            (flight.lowerPath.at(-2)[axis] * map.grid.tileWorldSize) / 5,
          ])
        )
      );
      expect(session.status(actor).movement.spent - spent).toBeCloseTo(2.5, 8);
      expect(adapter.getTokenMovementRange(actor).speed).toBeCloseTo(
        session.status(actor).movement.remaining,
        8
      );
      const stopped = { ...actor.world };
      for (let frame = 0; frame < 60; frame++) {
        stepHumanoid({ adapter, token: actor, mesh: actor.__threeMesh }, 1 / 30);
        gm.advanceFrame();
      }
      expect(actor.world).toEqual(stopped);
      popup.open(passage.id);
      await settleConnectionTravel(gm, actor, popup.ready);
      expect(actor.mapId).toBe(flight.upperMapId);
    }
    session.endCombat();
    popup.open(passage.id);
    await settleConnectionTravel(gm, actor, popup.ready);
    const topWorld = { ...actor.world };
    jest.spyOn(adapter, 'refreshMovementRange').mockImplementation(() => {});
    const foot = Object.fromEntries(
      ['x', 'y', 'z'].map((axis) => [
        axis,
        (flight.lowerPath[0][axis] * map.grid.tileWorldSize) / 5,
      ])
    );
    expect(
      adapter._requestPlannedMovement(
        actor,
        { surface: { point: foot, normal: { x: 0, y: 1, z: 0 } } },
        { allowance: 3.25 }
      )
    ).toBeTruthy();
    expect(adapter._movementRoutes.get(actor).settings.speed).toBe(3.25);
    for (let frame = 0; frame < 120 && actor.world.y >= topWorld.y - 0.05; frame++) {
      stepHumanoid({ adapter, token: actor, mesh: actor.__threeMesh }, 1 / 30);
      gm.advanceFrame();
      await Promise.resolve();
    }
    expect(adapter.isMovementInProgress(actor)).toBe(true);
    expect(actor.world.y).toBeLessThan(topWorld.y - 0.05);
    popup.open(passage.id);
    await settleConnectionTravel(gm, actor, popup.ready);
    for (
      let frame = 0;
      frame < 6000 &&
      (adapter.isMovementInProgress(actor) ||
        gm.campaignViewBusy ||
        gm.campaignRequests?.has('travel'));
      frame++
    ) {
      if (!gm.campaignViewBusy || gm.campaignTraversalAnimating)
        stepHumanoid({ adapter, token: actor, mesh: actor.__threeMesh }, 1 / 30);
      gm.advanceFrame();
      await Promise.resolve();
      if (frame % 30 === 0) await new Promise((resolve) => setTimeout(resolve, 0));
    }
    expect(gm.campaignViewBusy).toBe(false);
    expect(adapter.isMovementInProgress(actor)).toBe(false);
    expect(actor.mapId).toBe(flight.lowerMapId);
    expect(actor.world).toEqual(topWorld);
  } finally {
    popup.dispose();
    disposeConnectedTravelBoard(gm);
  }
}, 30000);

test('physical door approaches reach a supported doorstep and explain an invalid authored landing', async () => {
  const context = await fixture({ allowance: 40 });
  const { gm, actor, adapter, session, popup } = context;
  try {
    session.endCombat();
    gm.campaignWorld.setWalkingMetric('physical');
    gm.terrainEngine.addVolume({
      id: 'doorstep',
      layerId: 'stairs',
      bounds: { min: { x: 50, y: 0, z: 50 }, max: { x: 55, y: 1, z: 55 } },
    });
    popup.open('building-door', { clientX: 400, clientY: 300 }, actor);
    expect(adapter.isMovementInProgress(actor)).toBe(true);
    finishWalking(context);
    await popup.ready;
    expect(actor.world).toEqual({ x: 10.5, y: 0.2, z: 10.5 });
    expect(popup.root.hidden).toBe(false);
    expect(popup.status.textContent).toMatch(/unsupported step or landing/i);
    expect(popup.confirm.disabled).toBe(true);
  } finally {
    dispose(context);
  }
}, 30000);

test('automatic approach stops at a physical barrier instead of walking through it', async () => {
  const context = await fixture({ allowance: 40 });
  const { gm, actor, canvas, session, popup } = context;
  try {
    gm.terrainEngine.addVolume({
      id: 'approach-barrier',
      bounds: { min: { x: 40, y: 0, z: 0 }, max: { x: 45, y: 4, z: 125 } },
    });
    clickFeature(canvas);
    finishWalking(context);
    await popup.ready;
    expect(actor.world).toEqual({ x: 7.5, y: 0, z: 10.5 });
    expect(actor.mapId).toBe('map-main');
    expect(session.status(actor).movement.remaining).toBe(30);
    expect(popup.root.hidden).toBe(true);
    expect(session.moves.size).toBe(0);
  } finally {
    dispose(context);
  }
}, 30000);

test('arrival still explains a blocked door instead of silently treating it as insufficient movement', async () => {
  const context = await fixture({ allowance: 40 });
  const { gm, actor, canvas, session, popup } = context;
  try {
    clickFeature(canvas);
    gm.terrainEngine.addVolume({
      id: 'closed-door',
      bounds: { min: { x: 55, y: 0, z: 50 }, max: { x: 56, y: 7, z: 55 } },
    });
    finishWalking(context);
    await popup.ready;
    expect(actor.mapId).toBe('map-main');
    expect(session.status(actor).movement.remaining).toBe(15);
    expect(popup.root.hidden).toBe(false);
    expect(popup.confirm.disabled).toBe(true);
    expect(popup.status.textContent).toMatch(/wall|closed opening/i);
  } finally {
    dispose(context);
  }
}, 30000);

test('selecting another creature prevents the previous walker from opening a traversal popup', async () => {
  const context = await fixture({ allowance: 40 });
  const { gm, actor, adapter, canvas, session, popup } = context;
  try {
    clickFeature(canvas);
    const pending = popup.ready;
    const selection = adapter.setSelectedToken(gm.placedTokens[1]);
    finishWalking(context);
    await selection;
    expect(await pending).toBe(false);
    expect(actor.world).toEqual({ x: 10.5, y: 0, z: 10.5 });
    expect(session.status(actor).movement.remaining).toBe(15);
    expect(popup.root.hidden).toBe(true);
    expect(adapter.getSelectedToken()).toBe(gm.placedTokens[1]);
  } finally {
    dispose(context);
  }
}, 30000);

test('choosing another movement destination cancels the queued traversal offer', async () => {
  const context = await fixture({ allowance: 40 });
  const { gm, actor, adapter, canvas, session, popup } = context;
  try {
    clickFeature(canvas);
    const pending = popup.ready;
    const point = new three.Vector3(9.5, 0, 10.5).project(gm.threeSceneManager.camera);
    clickFeature(canvas, { clientX: (point.x + 1) * 400, clientY: (1 - point.y) * 300 });
    expect(adapter.requestMoveToGrid(actor, 9, 10)).toMatchObject({ queued: true });
    finishWalking(context);
    expect(await pending).toBe(false);
    expect(actor.world).toEqual({ x: 9.5, y: 0, z: 10.5 });
    expect(session.status(actor).movement.remaining).toBe(20);
    expect(popup.root.hidden).toBe(true);
    expect(actor.mapId).toBe('map-main');
  } finally {
    dispose(context);
  }
}, 30000);

test('Escape dismisses the pending traversal offer without refunding the walk', async () => {
  const context = await fixture({ allowance: 40 });
  const { actor, canvas, session, popup } = context;
  try {
    clickFeature(canvas);
    const pending = popup.ready;
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    finishWalking(context);
    expect(await pending).toBe(false);
    expect(actor.world).toEqual({ x: 10.5, y: 0, z: 10.5 });
    expect(session.status(actor).movement.remaining).toBe(15);
    expect(popup.root.hidden).toBe(true);
    expect(actor.mapId).toBe('map-main');
  } finally {
    dispose(context);
  }
}, 30000);

test('free play retains its normal per-move refresh before offering stair traversal', async () => {
  const context = await fixture({
    mapId: 'ground-floor',
    position: { x: 3.5, y: 0, z: 6.5 },
  });
  const { gm, actor, canvas, session, popup } = context;
  session.endCombat();
  const camera = gm.threeSceneManager.camera;
  camera.position.set(4, 6, 9.5);
  camera.lookAt(6.5, 1.25, 5.75);
  camera.updateMatrixWorld(true);
  try {
    clickFeature(canvas);
    finishWalking(context);
    await popup.ready;
    expect(actor.world).toEqual({ x: 6.5, y: 0, z: 8.5 });
    expect(session.active).toBe(false);
    expect(session.freeMovementAllowance(actor)).toBe(30);
    expect(popup.root.hidden).toBe(false);
    expect(popup.confirm.textContent).toBe('Use stairs (20 ft)');
    popup.confirm.click();
    await popup.ready;
    expect(actor.mapId).toBe('upper-floor');
    expect(session.freeMovementAllowance(actor)).toBe(30);
  } finally {
    dispose(context);
  }
}, 30000);

test('a distant staircase click walks to its landing and preserves the remaining stair cost', async () => {
  const context = await fixture({
    mapId: 'ground-floor',
    position: { x: 0.5, y: 0, z: 6.5 },
    allowance: 50,
  });
  const { gm, actor, canvas, session, popup } = context;
  const camera = gm.threeSceneManager.camera;
  camera.position.set(4, 6, 9.5);
  camera.lookAt(6.5, 1.25, 5.75);
  camera.updateMatrixWorld(true);
  const turn = session.turn;
  try {
    clickFeature(canvas);
    finishWalking(context);
    await popup.ready;
    expect(actor.world).toEqual({ x: 6.5, y: 0, z: 8.5 });
    expect(session.status(actor).movement.remaining).toBe(20);
    expect(popup.confirm.textContent).toBe('Use stairs (20 ft)');
    expect(popup.root.hidden).toBe(false);
    popup.confirm.click();
    await popup.ready;
    expect(actor.mapId).toBe('upper-floor');
    expect(session.status(actor).movement.remaining).toBe(0);
    expect(session.turn).toBe(turn);
  } finally {
    dispose(context);
  }
}, 30000);

test('reaching an entrance without enough movement to use it stops without a traversal popup', async () => {
  const context = await fixture({ allowance: 25 });
  const { actor, canvas, session, popup } = context;
  try {
    clickFeature(canvas);
    finishWalking(context);
    await popup.ready;
    expect(actor.world).toEqual({ x: 10.5, y: 0, z: 10.5 });
    expect(actor.mapId).toBe('map-main');
    expect(session.status(actor).movement.remaining).toBe(0);
    expect(popup.root.hidden).toBe(true);
    expect(session.moves.size).toBe(0);
  } finally {
    dispose(context);
  }
}, 30000);

test('a distant entrance click spends only the available walking movement and stops short', async () => {
  const context = await fixture({ allowance: 10 });
  const { actor, adapter, canvas, session, popup } = context;
  const turn = session.turn;
  try {
    clickFeature(canvas);
    expect(adapter.isMovementInProgress(actor)).toBe(true);
    finishWalking(context);
    await popup.ready;
    expect(actor.world).toEqual({ x: 7.5, y: 0, z: 10.5 });
    expect(actor.mapId).toBe('map-main');
    expect(session.status(actor).movement.remaining).toBe(0);
    expect(session.moves.size).toBe(0);
    expect(session.turn).toBe(turn);
    expect(popup.root.hidden).toBe(true);
  } finally {
    dispose(context);
  }
}, 30000);

test.each([false, true])(
  'a distant doorway click offers paid Enter after a supported approach (physical=%s)',
  async (physical) => {
    const context = await fixture({ physical });
    const { gm, actor, adapter, canvas, session, popup } = context;
    const turn = session.turn;
    try {
      clickFeature(canvas);
      expect(adapter.isMovementInProgress(actor)).toBe(true);
      expect(popup.root.hidden).toBe(true);
      expect(actor.mapId).toBe('map-main');
      finishWalking(context);
      await popup.ready;
      expect(actor.world).toEqual({ x: 10.5, y: 0, z: 10.5 });
      expect(session.status(actor).movement.remaining).toBe(5);
      expect(session.turn).toBe(turn);
      expect(popup.root.hidden).toBe(false);
      expect(popup.confirm.textContent).toBe('Enter (5 ft)');
      expect(popup.confirm.disabled).toBe(false);
      popup.confirm.click();
      await popup.ready;
      expect(actor.mapId).toBe('ground-floor');
      expect(session.status(actor).movement.remaining).toBe(0);
      expect(session.turn).toBe(turn);
      expect(gm.placedTokens[0]).toBe(actor);
    } finally {
      dispose(context);
    }
  },
  30000
);
