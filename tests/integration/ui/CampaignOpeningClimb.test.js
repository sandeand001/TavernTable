import { createOpeningsTravelScene } from '../../../src/campaigns/examples/ConnectedOpeningsExample.js';
import {
  captureCampaignScene,
  changeCampaignView,
  restoreCampaignScene,
} from '../../../src/campaigns/SceneWorld.js';
import {
  addPointerView,
  addPhysicalTerrain,
  clickFeature,
  createConnectedTravelBoard,
  disposeConnectedTravelBoard,
  completeConnectionTravel as travelCampaignConnection,
  settleConnectionTravel,
} from '../../helpers/connectedTravelBoard.js';
import {
  humanoidBounds,
  installHumanoidAssetFiles,
  stepHumanoid,
} from '../../helpers/humanoid-fixture.js';
import * as dice from '../../../src/systems/dice/dice.js';
import { InteractionManager } from '../../../src/managers/InteractionManager.js';
import {
  getConnectionTravelOption,
  getConnectionTraversalActions,
} from '../../../src/campaigns/CampaignTravel.js';
import { createCellarLadderScene } from '../../helpers/cellarLadderScene.js';
import {
  getTokenMovementSettings,
  setTokenMovementSettings,
} from '../../../src/entities/creatures/TokenMovement.js';
import { GameErrors } from '../../../src/utils/error/ErrorHandler.js';
import { Vector3 } from 'three';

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

async function fixture({
  withObserver = false,
  mapId = 'high-floor',
  position = { x: 0.5, y: 0, z: 2.5 },
  sceneFactory = createOpeningsTravelScene,
} = {}) {
  const gm = await createConnectedTravelBoard({
    sceneFactory,
    mapId,
    position,
  });
  const actor = gm.placedTokens[0];
  const observer = withObserver ? gm.placedTokens[1] : null;
  for (const npc of [...gm.placedTokens].slice(1))
    if (npc !== observer) gm.tokenManager.removeToken(npc);
  delete gm.__threeTestDouble;
  const adapter = gm.token3DAdapter;
  for (const token of observer ? [actor, observer] : [actor]) {
    adapter.releaseTokenVisual(token);
    await adapter.onTokenAdded(token);
    await token.__threeMeshPromise;
  }
  if (observer)
    await adapter.restoreStablePlacement(observer, {
      gridX: 0,
      gridY: 3,
      facingAngle: 0,
      pose: { kind: 'ground', world: { x: 0.5, y: 0, z: 3.5 } },
    });
  const library = gm.characterServices.library;
  await library.edit(actor.characterSheetId, { hp: { max: 40, current: 40 } });
  const session = gm.characterServices.combat;
  session.startTurn(actor);
  return { gm, actor, adapter, library, session, observer };
}

async function finishPhysicalClimb({ gm, actor, adapter }, onFrame = null) {
  for (let frame = 0; frame < 3600 && adapter.isMovementInProgress(actor); frame++) {
    if (onFrame) onFrame();
    stepHumanoid({ adapter, token: actor, mesh: adapter.getTokenVisual(actor) }, 1 / 60);
    gm.advanceFrame();
    await Promise.resolve();
  }
  expect(adapter.isMovementInProgress(actor)).toBe(false);
}

function physicalOpeningsScene(options) {
  return {
    ...createOpeningsTravelScene(options),
    movementRules: { version: 1, walking: 'physical' },
  };
}

test('a real rig saves an exhausted partial ladder hold and waits for manual next-turn continuation', async () => {
  const context = await fixture({ sceneFactory: createCellarLadderScene, position: null });
  const { gm, adapter, session, library } = context;
  let actor = context.actor;
  try {
    const ladder = gm.campaignWorld.getConnections().find(({ kind }) => kind === 'ladder');
    const start = { ...actor.world };
    const sourceMapId = actor.mapId;
    session.adjustMovement(actor, 3.25);
    let movingFrames = 0;
    let paceSamples = 0;
    let previousClimb = null;
    const first = await travelCampaignConnection(gm, actor, ladder.id, {}, () => {
      if (gm.campaignTraversalAnimating && actor.world.y > start.y + 1e-8) {
        movingFrames++;
        expect(gm.campaignMapId).toBe(sourceMapId);
      }
      const motion = adapter._movementStates.get(actor)?.openingCrossing;
      const phase = motion?.phases[motion.index];
      if (
        phase?.key === 'climbWall' &&
        previousClimb?.phase === phase &&
        motion.elapsed > previousClimb.elapsed &&
        actor.world.y > previousClimb.y
      ) {
        const speed = (actor.world.y - previousClimb.y) / (motion.elapsed - previousClimb.elapsed);
        expect(speed).toBeCloseTo(adapter._tokenAnimationData.get(actor).profile.walkSpeed, 6);
        paceSamples++;
      }
      previousClimb =
        phase?.key === 'climbWall' ? { phase, elapsed: motion.elapsed, y: actor.world.y } : null;
    });
    expect(movingFrames).toBeGreaterThan(0);
    expect(paceSamples).toBeGreaterThan(0);
    expect(first.costFeet).toBeCloseTo(3.25, 8);
    expect((actor.world.y - start.y) * 5).toBeCloseTo(3.25, 8);
    expect(adapter.isWallAttached(actor)).toBe(true);
    expect(adapter.isMovementInProgress(actor)).toBe(false);
    expect(session.status(actor).movement.remaining).toBe(0);
    expect(session.moves.size).toBe(0);
    const saved = await captureCampaignScene(gm, library, { combat: session });
    expect(saved.creatures[0].pose.grip.connectionId).toBe(ladder.id);
    await restoreCampaignScene(gm, saved, library, session);
    actor = gm.placedTokens[0];
    expect(adapter.getStablePlacement(actor).pose).toEqual(saved.creatures[0].pose);
    for (let frame = 0; frame < 10; frame++) {
      stepHumanoid({ adapter, token: actor, mesh: actor.__threeMesh }, 1 / 60);
      gm.advanceFrame();
    }
    expect(actor.world).toEqual(saved.creatures[0].pose.world);
    expect(adapter.isMovementInProgress(actor)).toBe(false);
    session.endTurn();
    session.startTurn(actor);
    const actions = getConnectionTraversalActions(gm, actor, ladder.id);
    expect(actions.map(({ action }) => action)).toEqual(['up', 'down']);
    expect(actions.every(({ allowed }) => allowed)).toBe(true);
    const continued = await travelCampaignConnection(gm, actor, ladder.id, { action: 'up' });
    expect(continued.costFeet + first.costFeet).toBeCloseTo(13, 6);
    expect(actor.mapId).toBe(ladder.ends[1].mapId);
    expect(adapter.getStablePlacement(actor).pose.kind).toBe('ground');
    expect(session.moves.size).toBe(0);
  } finally {
    disposeConnectedTravelBoard(gm);
  }
}, 60000);

test('ladder ascent recovery is visibly planted on the destination floor', async () => {
  const { gm, actor, adapter, session } = await fixture({
    sceneFactory: createCellarLadderScene,
    position: null,
  });
  try {
    const ladder = gm.campaignWorld.getConnections().find(({ kind }) => kind === 'ladder');
    const upperId = ladder.ends[1].mapId;
    const upperMap = gm.campaignWorld.getMap(upperId);
    const floor = gm.campaignWorld.toCampaignPosition(upperId, { x: 0, y: 0, z: 0 }).y;
    let recoveries = 0;
    let upperMounts = 0;
    await travelCampaignConnection(gm, actor, ladder.id, {}, () => {
      const state = adapter._movementStates.get(actor);
      const phase = state?.openingCrossing?.phases[state.openingCrossing.index];
      const position = gm.campaignWorld.toCampaignPosition(actor.mapId, actor.world);
      if (phase?.key === 'climbShort' && Math.abs(position.y - floor) < 1e-5) {
        upperMounts++;
        expect(gm.campaignMapId).toBe(upperId);
      }
      if (phase?.key !== 'recoverShort' || phase.terminal) return;
      recoveries++;
      expect(gm.campaignMapId).toBe(upperId);
      const planted = adapter._rootBones.get(actor)[0].footBones.some((bone) => {
        const view = bone.getWorldPosition(new Vector3());
        const point = gm.campaignWorld.toCampaignPosition(gm.campaignMapId, view);
        const local = gm.campaignWorld.toMapPosition(upperId, { ...point, y: floor });
        const support = gm.campaignWorld.findLocalSupport(upperId, local);
        return (
          support &&
          Math.abs(support.heightWorld - local.y) < 1e-5 &&
          Math.abs(point.y - floor) < upperMap.grid.tileWorldSize * 0.04
        );
      });
      expect(upperMounts).toBeGreaterThan(5);
      expect(planted).toBe(true);
    });
    expect(recoveries).toBeGreaterThan(5);
    expect(session.status(actor).movement.spent).toBeCloseTo(13, 6);
    expect(session.moves.size).toBe(0);
  } finally {
    disposeConnectedTravelBoard(gm);
  }
}, 60000);

test('a failed upper ladder landing restores the source pose and refunds its movement', async () => {
  const { gm, actor, adapter, session } = await fixture({
    sceneFactory: createCellarLadderScene,
    position: null,
  });
  const before = adapter.getStablePlacement(actor);
  const sourceMapId = actor.mapId;
  const present = adapter.playConnectionRoute.bind(adapter);
  const failure = new Error('Upper ladder presentation failed');
  const presentation = jest
    .spyOn(adapter, 'playConnectionRoute')
    .mockImplementation((token, plan, source, options) => {
      if (options?.ladderLanding) throw failure;
      return present(token, plan, source, options);
    });
  try {
    const ladder = gm.campaignWorld.getConnections().find(({ kind }) => kind === 'ladder');
    await expect(travelCampaignConnection(gm, actor, ladder.id)).rejects.toBe(failure);
    expect(adapter.getStablePlacement(actor)).toEqual(before);
    expect(gm.campaignMapId).toBe(sourceMapId);
    expect(gm.campaignViewBusy).toBe(false);
    expect(session.status(actor).movement.spent).toBe(0);
    expect(session.moves.size).toBe(0);
    presentation.mockRestore();
    await travelCampaignConnection(gm, actor, ladder.id);
    expect(actor.mapId).toBe(ladder.ends[1].mapId);
    expect(session.status(actor).movement.spent).toBeCloseTo(13, 6);
  } finally {
    presentation.mockRestore();
    disposeConnectedTravelBoard(gm);
  }
}, 60000);

test.each([
  ['west', { x: 1.5, y: 0, z: 2.5 }],
  ['east', { x: 3.3, y: 0, z: 2.5 }],
  ['north', { x: 2.5, y: 0, z: 1.7 }],
  ['south', { x: 2.5, y: 0, z: 3.3 }],
])(
  'cellar descent uses the ladder-side rim from a %s hatch approach',
  async (side, position) => {
    const { gm, actor, session } = await fixture({
      sceneFactory: createCellarLadderScene,
      mapId: 'map-main',
      position,
    });
    try {
      session.adjustMovement(actor, 30);
      const ladder = gm.campaignWorld.getConnections().find(({ kind }) => kind === 'ladder');
      const option = getConnectionTravelOption(gm, actor, ladder.id);
      if (side === 'east') {
        expect(option.allowed).toBe(true);
      } else {
        expect(option.allowed).toBe(false);
        expect(option.approach).toBeDefined();
        const target = gm.campaignWorld.toCampaignPosition(actor.mapId, option.approach.point);
        const opening = gm.campaignWorld
          .getMapGeometry(ladder.feature.mapId)
          .getVolume(ladder.feature.volumeIds[0]).bounds;
        expect(target.x).toBeGreaterThan(opening.max.x);
      }
    } finally {
      disposeConnectedTravelBoard(gm);
    }
  },
  60000
);

test('the opposite-side ladder approach really walks around the opening rather than over it', async () => {
  const context = await fixture({
    sceneFactory: createCellarLadderScene,
    mapId: 'map-main',
    position: { x: 1.5, y: 0, z: 2.5 },
  });
  const { gm, actor, adapter, session } = context;
  try {
    session.adjustMovement(actor, 30);
    const ladder = gm.campaignWorld.getConnections().find(({ kind }) => kind === 'ladder');
    const opening = gm.campaignWorld
      .getMapGeometry(ladder.feature.mapId)
      .getVolume(ladder.feature.volumeIds[0]).bounds;
    const option = getConnectionTravelOption(gm, actor, ladder.id);
    expect(option.approach).toBeDefined();
    expect(adapter.requestMoveToSurface(actor, option.approach, { closest: true })).toBeTruthy();
    let frames = 0;
    for (let frame = 0; frame < 3600 && adapter.isMovementInProgress(actor); frame++) {
      stepHumanoid({ adapter, token: actor, mesh: actor.__threeMesh }, 1 / 60);
      gm.advanceFrame();
      await Promise.resolve();
      const point = gm.campaignWorld.toCampaignPosition(actor.mapId, actor.world);
      expect(
        point.x <= opening.min.x ||
          point.x >= opening.max.x ||
          point.z <= opening.min.z ||
          point.z >= opening.max.z
      ).toBe(true);
      expect(point.y).toBeCloseTo(0, 6);
      frames++;
    }
    expect(frames).toBeGreaterThan(0);
    expect(adapter.isMovementInProgress(actor)).toBe(false);
    expect(gm.campaignWorld.toCampaignPosition(actor.mapId, actor.world).x).toBeGreaterThan(
      opening.max.x
    );
    expect(getConnectionTravelOption(gm, actor, ladder.id).allowed).toBe(true);
  } finally {
    disposeConnectedTravelBoard(gm);
  }
}, 60000);

test('cellar descent keeps the rig on the rails and hands control to the lower-room view at a partial stop', async () => {
  const { gm, actor, adapter, session } = await fixture({
    sceneFactory: createCellarLadderScene,
    mapId: 'map-main',
    position: { x: 3.3, y: 0, z: 2.5 },
  });
  try {
    const ladder = gm.campaignWorld.getConnections().find(({ kind }) => kind === 'ladder');
    const geometry = gm.campaignWorld.getMapGeometry(ladder.feature.mapId);
    const rails = ladder.feature.volumeIds
      .map((id) => geometry.getVolume(id))
      .filter((volume) => volume.operation === 'add');
    const scale = gm.spatial.tileWorldSize / 5;
    const plane = Math.min(...rails.map((rail) => rail.bounds.min.x)) * scale;
    const top = Math.max(...rails.map((rail) => rail.bounds.max.y)) * scale;
    const hands = new Map();
    adapter._rootBones.get(actor)[0].bone.traverse((node) => {
      if (node.isBone && /(LeftHand|RightHand)$/.test(node.name) && !hands.has(node.name))
        hands.set(node.name, node);
    });
    let frames = 0,
      maximumSupportingGap = 0,
      maximumAbove = 0;
    session.adjustMovement(actor, 10);
    await travelCampaignConnection(gm, actor, ladder.id, {}, () => {
      const state = adapter._movementStates.get(actor);
      const phase = state?.openingCrossing?.phases[state.openingCrossing.index];
      if (phase?.key !== 'climbWallDown' || phase.terminal) return;
      frames++;
      let supportingGap = Infinity;
      for (const hand of hands.values()) {
        const point = hand.getWorldPosition(new Vector3());
        supportingGap = Math.min(supportingGap, Math.abs(point.x - plane) / scale);
        expect((point.x - plane) / scale).toBeLessThan(0.01);
        maximumAbove = Math.max(maximumAbove, (point.y - top) / scale);
      }
      maximumSupportingGap = Math.max(maximumSupportingGap, supportingGap);
    });
    expect(frames).toBeGreaterThan(5);
    expect(maximumSupportingGap).toBeLessThan(0.05);
    expect(maximumAbove).toBeLessThan(0.05);
    expect(actor.mapId).toBe(ladder.ends[0].mapId);
    expect(gm.campaignMapId).toBe(actor.mapId);
    expect(adapter.getSelectedToken()).toBe(actor);
    expect(adapter.getStablePlacement(actor).pose.kind).toBe('grip');
    expect(session.status(actor).movement.remaining).toBe(0);
    expect(session.moves.size).toBe(0);
    session.endTurn();
    session.startTurn(actor);
    expect(
      getConnectionTraversalActions(gm, actor, ladder.id).find(({ action }) => action === 'down')
        .allowed
    ).toBe(true);
    await travelCampaignConnection(gm, actor, ladder.id, { action: 'down' });
    expect(adapter.getStablePlacement(actor).pose.kind).toBe('ground');
    expect(session.moves.size).toBe(0);
  } finally {
    disposeConnectedTravelBoard(gm);
  }
}, 60000);

test('a running creature retains its selected ground pace when approaching a wall climb', async () => {
  const { gm, actor, adapter, session } = await fixture({
    mapId: 'map-main',
    position: { x: 9.5, y: 0, z: 5.4 },
  });
  try {
    session.endCombat();
    gm.campaignWorld.setWalkingMetric('physical');
    setTokenMovementSettings(actor, { mode: 'run' });
    expect(
      adapter.requestMoveToSurface(actor, {
        point: { x: 11, y: 2.5, z: 5.4 },
        normal: { x: -1, y: 0, z: 0 },
      })
    ).toBeTruthy();
    expect(adapter._movementStates.get(actor).surfaceClimb.clip).toBe('run');
    expect(getTokenMovementSettings(actor).mode).toBe('run');
    for (let frame = 0; frame < 3600 && adapter.isMovementInProgress(actor); frame++) {
      stepHumanoid({ adapter, token: actor, mesh: adapter.getTokenVisual(actor) }, 1 / 60);
      gm.advanceFrame();
      await Promise.resolve();
    }
    expect(adapter.isMovementInProgress(actor)).toBe(false);
    expect(getTokenMovementSettings(actor).mode).toBe('run');
  } finally {
    disposeConnectedTravelBoard(gm);
  }
}, 60000);

test('a Small creature can visibly climb out of and back through a small upper window', async () => {
  const sceneFactory = (options) => {
    const scene = createOpeningsTravelScene(options);
    const opening = scene.maps[0].terrain.geometry.volumes.find(({ id }) => id === 'high-window');
    opening.bounds.max.y = opening.bounds.min.y + 2.5;
    scene.creatures[0].creatureSize = 'small';
    return scene;
  };
  const { gm, actor, adapter, session, library } = await fixture({ sceneFactory });
  try {
    await travelCampaignConnection(gm, actor, 'high-window');
    expect(actor.mapId).toBe('map-main');
    expect(adapter.isWallAttached(actor)).toBe(true);
    expect(
      adapter.getSurfaceClimbOption(actor, {
        kind: 'floor',
        point: { ...actor.world, y: 0 },
        normal: { x: 0, y: 1, z: 0 },
      }).allowed
    ).toBe(true);
    await travelCampaignConnection(gm, actor, 'high-window');
    expect(actor.mapId).toBe('high-floor');
    expect(adapter.isWallAttached(actor)).toBe(false);
    session.endTurn();
    session.startTurn(actor);
    await travelCampaignConnection(gm, actor, 'high-window');
    session.endTurn();
    session.startTurn(actor);
    const height = actor.world.y;
    expect(
      adapter.requestClimbToSurface(
        actor,
        { point: { ...actor.world, y: 0 }, normal: { x: 0, y: 1, z: 0 } },
        { confirmGapDrops: true }
      )
    ).toBeTruthy();
    for (let frame = 0; frame < 3600 && adapter.isMovementInProgress(actor); frame++) {
      stepHumanoid({ adapter, token: actor, mesh: adapter.getTokenVisual(actor) }, 1 / 60);
      gm.advanceFrame();
      await Promise.resolve();
    }
    expect(adapter.isMovementInProgress(actor)).toBe(false);
    expect(actor.world.y).toBeLessThan(height);
    expect(actor.world.y).toBe(0);
    expect((await captureCampaignScene(gm, library)).creatures[0].pose.kind).toBe('ground');
  } finally {
    disposeConnectedTravelBoard(gm);
  }
}, 60000);

test('a render-only connected creature can hold a real climbing pose outside the active grid', async () => {
  const { gm, actor, adapter } = await fixture();
  const root = new three.Group();
  gm.threeSceneManager.scene.add(root);
  const projection = {
    id: 'connected-climber',
    type: actor.type,
    creature: actor.creature,
    mapId: gm.campaignMapId,
    gridX: -5,
    gridY: 2,
    world: { x: -4.5, y: 1, z: 2.5 },
    facingAngle: 0,
    movementSettings: { mode: 'walk', type: 'default' },
    conditions: [],
    presentationOnly: true,
  };
  try {
    const mesh = await adapter.onTokenAdded(projection, {}, { parent: root });
    expect(mesh).toBeTruthy();
    await adapter.updatePresentationToken(projection, {
      world: projection.world,
      facingAngle: 0,
      poseKind: 'grip',
      prone: false,
      hold: { clip: 'climbWall', time: 0 },
    });
    const animation = adapter._tokenAnimationData.get(projection);
    expect(animation.current).toBe('climbWall');
    expect(animation.actions.climbWall.paused).toBe(true);
    const hands = new Map();
    mesh.traverse((node) => {
      if (node.isBone && /(LeftHand|RightHand)$/.test(node.name) && !hands.has(node.name))
        hands.set(node.name, node.getWorldPosition(new three.Vector3()).y);
    });
    expect(hands.size).toBe(2);
    expect([...hands.values()].reduce((sum, y) => sum + y, 0) / 2).toBeCloseTo(
      projection.world.y + gm.spatial.tileWorldSize,
      3
    );
    await adapter.updatePresentationToken(projection, {
      world: projection.world,
      facingAngle: 0,
      poseKind: 'ground',
      prone: false,
    });
    expect(projection.surfaceHold).toBeUndefined();
    expect(adapter._savedPlacements?.has(projection)).not.toBe(true);
  } finally {
    const mesh = projection.__threeMesh;
    adapter.releaseTokenVisual(projection);
    mesh?.removeFromParent();
    root.removeFromParent();
    disposeConnectedTravelBoard(gm);
  }
}, 60000);

test('window crossings show the destination view first and animate out and back in without partial saves', async () => {
  const { gm, actor, adapter, session, library } = await fixture();
  const turn = session.turn;
  try {
    const outward = [];
    let checkedCapture = false;
    await travelCampaignConnection(gm, actor, 'high-window', {}, async () => {
      const state = adapter._movementStates.get(actor);
      if (!state?.openingCrossing) return;
      const toes = adapter._rootBones.get(actor)[0].footBones;
      const footY = Math.min(...toes.map((bone) => bone.getWorldPosition(new three.Vector3()).y));
      expect(Math.abs(footY - actor.world.y)).toBeLessThan(gm.spatial.tileWorldSize * 0.15);
      outward.push({
        map: gm.campaignMapId,
        world: { ...actor.world },
        clip: adapter._tokenAnimationData.get(actor).current,
      });
      if (!checkedCapture) {
        checkedCapture = true;
        await expect(captureCampaignScene(gm, library)).rejects.toThrow(/map view.*changing/i);
      }
    });
    expect(outward.length).toBeGreaterThan(20);
    expect(outward.every((sample) => sample.map === 'map-main')).toBe(true);
    expect(new Set(outward.map((sample) => sample.clip))).toEqual(
      new Set(['recoverShort', 'climbShort', 'ledgeHang'])
    );
    expect(Math.max(...outward.map((sample) => sample.world.y))).toBeGreaterThan(4.3);
    expect(outward.some((sample) => sample.world.y > 3.4 && sample.world.y < 4)).toBe(true);
    expect(actor.world.y).toBeCloseTo(3.4);
    expect(adapter.isWallAttached(actor)).toBe(true);
    expect(session.status(actor).movement.spent).toBe(5);
    const inward = [];
    await travelCampaignConnection(gm, actor, 'high-window', {}, () => {
      if (adapter._movementStates.get(actor)?.openingCrossing)
        inward.push({
          map: gm.campaignMapId,
          world: { ...actor.world },
          clip: adapter._tokenAnimationData.get(actor).current,
        });
    });
    expect(inward.length).toBeGreaterThan(20);
    expect(inward.every((sample) => sample.map === 'high-floor')).toBe(true);
    expect(inward.some((sample) => sample.clip === 'climbShort')).toBe(true);
    expect(inward.some((sample) => sample.clip === 'recoverShort')).toBe(true);
    expect(inward.some((sample) => sample.world.y < 0)).toBe(true);
    expect(actor.world).toEqual({ x: 0.5, y: 0, z: 2.5 });
    expect(adapter.isMovementInProgress(actor)).toBe(false);
    expect(session.turn).toBe(turn);
    expect(session.status(actor).movement.spent).toBe(10);
    expect(library.get(actor.characterSheetId).hp.current).toBe(40);
    expect((await captureCampaignScene(gm, library)).creatures[0].pose.kind).toBe('ground');
  } finally {
    disposeConnectedTravelBoard(gm);
  }
}, 60000);

test('a failed window animation restores the source pose and refunds its crossing cost', async () => {
  const { gm, actor, adapter, session, library } = await fixture();
  const data = adapter._tokenAnimationData.get(actor);
  const clip = data.actions.climbShort;
  try {
    delete data.actions.climbShort;
    await expect(travelCampaignConnection(gm, actor, 'high-window')).rejects.toThrow(
      /window climbing animations/i
    );
    expect(actor.mapId).toBe('high-floor');
    expect(actor.world).toEqual({ x: 0.5, y: 0, z: 2.5 });
    expect(gm.campaignMapId).toBe('high-floor');
    expect(gm.campaignViewBusy).toBe(false);
    expect(gm.campaignTraversalAnimating).toBe(false);
    expect(session.moves.size).toBe(0);
    expect(session.status(actor).movement.spent).toBe(0);
    expect(adapter._tokenAnimationData.get(actor).current).toBe('idle');
    expect((await captureCampaignScene(gm, library)).creatures[0].mapId).toBe('high-floor');
    data.actions.climbShort = clip;
    await travelCampaignConnection(gm, actor, 'high-window');
    expect(actor.mapId).toBe('map-main');
    expect(session.status(actor).movement.spent).toBe(5);
  } finally {
    data.actions.climbShort = clip;
    disposeConnectedTravelBoard(gm);
  }
}, 60000);

test('a failed save after the window animation rolls back the view, pose and movement and can retry', async () => {
  const { gm, actor, adapter, session, library } = await fixture();
  gm.sceneAutosave = {
    ready: true,
    changed: jest.fn(),
    dispose: () => {},
    flush: jest
      .fn()
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('Window storage full'))
      .mockResolvedValue(undefined),
  };
  try {
    await expect(travelCampaignConnection(gm, actor, 'high-window')).rejects.toThrow(
      'Window storage full'
    );
    expect(actor.mapId).toBe('high-floor');
    expect(actor.world).toEqual({ x: 0.5, y: 0, z: 2.5 });
    expect(gm.campaignMapId).toBe('high-floor');
    expect(gm.campaignViewBusy).toBe(false);
    expect(gm.campaignMapFailure).toBeUndefined();
    expect(session.moves.size).toBe(0);
    expect(session.status(actor).movement.spent).toBe(0);
    expect(adapter._tokenAnimationData.get(actor).current).toBe('idle');
    expect((await captureCampaignScene(gm, library)).creatures[0].pose.kind).toBe('ground');
    await travelCampaignConnection(gm, actor, 'high-window');
    expect(actor.mapId).toBe('map-main');
    expect(session.status(actor).movement.spent).toBe(5);
  } finally {
    disposeConnectedTravelBoard(gm);
  }
}, 60000);

test('window clicks only offer crossing; a ground click offers animated Climb down or Drop', async () => {
  const { gm, actor, adapter, session } = await fixture();
  const canvas = addPointerView(gm, new three.Vector3(0.1, 1, 2.9), new three.Vector3(4, 4, 4));
  const popup = new CampaignTraversalPopup({ gameManager: gm }).attach();
  let disposeTerrain, groundCanvas;
  try {
    clickFeature(canvas);
    expect(popup.confirm.textContent).toBe('Exit (5 ft)');
    popup.confirm.click();
    await settleConnectionTravel(gm, actor, popup.ready);
    expect(actor.mapId).toBe('map-main');
    expect(adapter.isWallAttached(actor)).toBe(true);
    expect(popup.root.hidden).toBe(true);
    disposeTerrain = addPhysicalTerrain(gm);
    groundCanvas = addPointerView(gm, new three.Vector3(10.8, 0, 6.5), new three.Vector3(5, 6, 9));
    clickFeature(groundCanvas);
    expect(popup.root.hidden).toBe(false);
    const down = popup.confirm;
    const drop = popup.root.querySelector('[data-travel-action="drop"]');
    expect(down.disabled).toBe(false);
    expect(drop.disabled).toBe(false);
    expect(drop.textContent).toBe('Drop (17 ft fall)');
    down.click();
    await popup.ready;
    expect(adapter.isMovementInProgress(actor)).toBe(true);
    for (let frame = 0; frame < 3000 && adapter.isMovementInProgress(actor); frame++) {
      stepHumanoid({ adapter, token: actor, mesh: adapter.getTokenVisual(actor) }, 1 / 60);
      gm.advanceFrame();
      await Promise.resolve();
    }
    expect(session.status(actor).movement.remaining).toBe(5);
    expect(adapter.isWallAttached(actor)).toBe(false);
    expect(actor.world.y).toBe(0);
  } finally {
    popup.dispose();
    canvas.remove();
    groundCanvas?.remove();
    disposeTerrain?.();
    disposeConnectedTravelBoard(gm);
  }
}, 60000);

test('a physical Drop choice during descent releases at the next grip without charging the fall', async () => {
  const context = await fixture({
    sceneFactory: physicalOpeningsScene,
    mapId: 'map-main',
    position: { x: 9.5, y: 0, z: 5.4 },
  });
  const { gm, actor, adapter, session, library } = context;
  const popup = new CampaignTraversalPopup({ gameManager: gm }).attach();
  const errors = jest.spyOn(GameErrors, 'gameState');
  let canvas, removeTerrain;
  try {
    session.endTurn();
    await library.edit(actor.characterSheetId, { speed: 100 });
    const world = { x: 10.8, y: 3.4, z: 6.5 };
    const grip = gm.campaignWorld.openingSurfaceGrip(actor.mapId, world, 'high-window');
    await adapter.restoreStablePlacement(actor, {
      gridX: 10,
      gridY: 6,
      facingAngle: actor.facingAngle,
      pose: { kind: 'grip', world, grip },
    });
    await adapter.setSelectedToken(actor);
    session.startTurn(actor);
    adapter.requestClimbToSurface(actor, {
      kind: 'floor',
      point: { x: 10.8, y: 0, z: 5.4 },
      normal: { x: 0, y: 1, z: 0 },
    });
    for (let frame = 0; frame < 1200 && actor.world.y >= world.y - 0.05; frame++) {
      stepHumanoid({ adapter, token: actor, mesh: actor.__threeMesh }, 1 / 60);
      gm.advanceFrame();
      await Promise.resolve();
    }
    expect(actor.world.y).toBeLessThan(world.y - 0.05);
    expect(adapter.isMovementInProgress(actor)).toBe(true);
    expect(actor.surfaceHold).toBeDefined();
    const job = adapter._movementRoutes.get(actor);
    const checkpoint = job.current;
    removeTerrain = addPhysicalTerrain(gm);
    canvas = addPointerView(
      gm,
      new Vector3(checkpoint.world.x, 0, checkpoint.world.z),
      new Vector3(6, 5, 8)
    );
    clickFeature(canvas);
    expect(popup.root.hidden).toBe(false);
    const drop = popup.root.querySelector('[data-travel-action="drop"]');
    expect(drop.disabled).toBe(false);
    expect(drop.textContent).toBe(`Drop (${Math.round(actor.world.y * 5)} ft fall)`);
    drop.click();
    await popup.ready;
    expect(job.redirect.dropHold).toBe(true);
    await finishPhysicalClimb(context);
    expect(errors).not.toHaveBeenCalled();
    expect(actor.surfaceHold).toBeUndefined();
    expect(actor.world.y).toBeCloseTo(0, 7);
    expect(session.status(actor).movement.spent).toBeCloseTo(checkpoint.cost, 7);
    expect(diceSpy).toHaveBeenCalledTimes(1);
    expect(library.get(actor.characterSheetId).hp.current).toBeLessThan(40);
    expect((await captureCampaignScene(gm, library)).creatures[0].pose.kind).toBe('ground');
  } finally {
    errors.mockRestore();
    popup.dispose();
    canvas?.remove();
    removeTerrain?.();
    disposeConnectedTravelBoard(gm);
  }
}, 60000);

test('a creature can mantle from a real wall grip onto a clicked supported roof', async () => {
  const { gm, actor, adapter, session, library } = await fixture();
  try {
    await travelCampaignConnection(gm, actor, 'high-window');
    const world = { x: 10.8, y: 5, z: 5.4 };
    const grip = gm.campaignWorld.openingSurfaceGrip('map-main', world, 'high-window', {
      mapId: 'map-main',
      geometry: gm.terrainEngine.geometry,
    });
    await adapter.restoreStablePlacement(actor, {
      gridX: 10,
      gridY: 5,
      facingAngle: actor.facingAngle,
      pose: { kind: 'grip', world, grip },
    });
    session.endTurn();
    session.startTurn(actor);
    const request = adapter.requestClimbToSurface(actor, {
      kind: 'floor',
      point: { x: 11.5, y: 6, z: 5.4 },
      normal: { x: 0, y: 1, z: 0 },
    });
    expect(request?.cost).toBe(15);
    const clips = new Set();
    let recoveries = 0;
    let plantedFrames = 0;
    for (let frame = 0; frame < 3000 && adapter.isMovementInProgress(actor); frame++) {
      stepHumanoid({ adapter, token: actor, mesh: adapter.getTokenVisual(actor) }, 1 / 60);
      gm.advanceFrame();
      clips.add(adapter._tokenAnimationData.get(actor).current);
      if (adapter._tokenAnimationData.get(actor).current === 'recoverShort') {
        recoveries++;
        const supported = adapter._rootBones.get(actor)[0].footBones.some((bone) => {
          const point = bone.getWorldPosition(new Vector3());
          const floor = gm.campaignWorld.findLocalSupport(actor.mapId, { ...point, y: 6.01 });
          return (
            floor &&
            Math.abs(floor.heightWorld - 6) < 1e-5 &&
            Math.abs(point.y - floor.heightWorld) < gm.spatial.tileWorldSize * 0.04
          );
        });
        // The mantle blends into the planted foot over at most 240 ms.
        if (supported) plantedFrames++;
        else {
          expect(plantedFrames).toBe(0);
          expect(recoveries).toBeLessThanOrEqual(Math.ceil(0.24 * 60));
        }
      }
      await Promise.resolve();
    }
    expect(clips.has('climb')).toBe(true);
    expect(clips.has('recoverShort')).toBe(true);
    expect(plantedFrames).toBeGreaterThan(5);
    expect(actor.world).toEqual({ x: 11.5, y: 6, z: 5.4 });
    expect(adapter.isWallAttached(actor)).toBe(false);
    expect(session.status(actor).movement.spent).toBe(15);
    expect((await captureCampaignScene(gm, library)).creatures[0].pose).toMatchObject({
      kind: 'ground',
      surfaceId: 'roof',
    });
  } finally {
    disposeConnectedTravelBoard(gm);
  }
}, 60000);

test('a same-map physical floor click approaches, climbs and recovers onto the roof automatically', async () => {
  const context = await fixture({
    sceneFactory: physicalOpeningsScene,
    mapId: 'map-main',
    position: { x: 9.5, y: 0, z: 5.4 },
  });
  const { gm, actor, adapter, session, library } = context;
  const errors = jest.spyOn(GameErrors, 'input').mockImplementation(() => {});
  try {
    session.endTurn();
    await library.edit(actor.characterSheetId, { speed: 100 });
    session.startTurn(actor);
    const surface = {
      kind: 'floor',
      point: { x: 11.5, y: 6, z: 5.4 },
      normal: { x: 0, y: 1, z: 0 },
    };
    const request = adapter.requestMoveToSurface(actor, surface);
    expect(request?.goal).toBeTruthy();
    await finishPhysicalClimb(context);
    expect(errors).not.toHaveBeenCalled();
    expect(actor.world).toEqual(surface.point);
    expect(adapter.isWallAttached(actor)).toBe(false);
    expect(session.status(actor).movement.spent).toBeGreaterThan(60);
    expect(session.status(actor).movement.spent).toBeLessThan(100);
    expect((await captureCampaignScene(gm, library)).creatures[0].pose.kind).toBe('ground');
  } finally {
    errors.mockRestore();
    disposeConnectedTravelBoard(gm);
  }
}, 60000);

test.each([0, 1 / 3])(
  'choosing Climb down from a roof uses the real wall without falling (coping %s ft above deck)',
  async (copingFeet) => {
    const context = await fixture({
      sceneFactory: (options) => {
        const scene = physicalOpeningsScene(options);
        const roof = scene.maps
          .find(({ id }) => id === 'map-main')
          .terrain.geometry.volumes.find(({ id }) => id === 'roof');
        roof.bounds.max.y -= copingFeet;
        return scene;
      },
      mapId: 'map-main',
      position: { x: 9.5, y: 0, z: 5.4 },
    });
    const { gm, actor, adapter, session, library } = context;
    const errors = jest.spyOn(GameErrors, 'input').mockImplementation(() => {});
    const stateErrors = jest.spyOn(GameErrors, 'gameState');
    try {
      session.endTurn();
      await library.edit(actor.characterSheetId, { speed: 100 });
      await adapter.restoreStablePlacement(actor, {
        gridX: 11,
        gridY: 5,
        facingAngle: actor.facingAngle,
        pose: {
          kind: 'ground',
          surfaceId: 'roof',
          world: { x: 11.5, y: 6 - copingFeet / 5, z: 5.4 },
        },
      });
      session.startTurn(actor);
      const surface = {
        kind: 'floor',
        point: { x: 9.5, y: 0, z: 6.5 },
        normal: { x: 0, y: 1, z: 0 },
      };
      expect(adapter.needsSurfaceDescentChoice(actor, surface)).toBe(true);
      const request = adapter.requestClimbToSurface(actor, surface);
      expect(errors.mock.calls.map(([error]) => error.message)).toEqual([]);
      expect(request?.goal).toBeTruthy();
      const clips = new Set();
      for (let frame = 0; frame < 6000 && adapter.isMovementInProgress(actor); frame++) {
        stepHumanoid({ adapter, token: actor, mesh: adapter.getTokenVisual(actor) }, 1 / 60);
        gm.advanceFrame();
        clips.add(adapter._tokenAnimationData.get(actor).current);
        await Promise.resolve();
      }
      expect(adapter.isMovementInProgress(actor)).toBe(false);
      expect(stateErrors).not.toHaveBeenCalled();
      expect(clips.has('climbWallDown')).toBe(true);
      expect(diceSpy).not.toHaveBeenCalled();
      expect(errors).not.toHaveBeenCalled();
      expect(actor.world).toEqual(surface.point);
      expect(library.get(actor.characterSheetId).hp.current).toBe(40);
      expect(library.get(actor.characterSheetId).conditions).not.toContain('prone');
      expect(session.status(actor).movement.spent).toBeGreaterThan(60);
      expect(session.status(actor).movement.spent).toBeLessThan(100);
      expect((await captureCampaignScene(gm, library)).creatures[0].pose.kind).toBe('ground');
    } finally {
      errors.mockRestore();
      stateErrors.mockRestore();
      disposeConnectedTravelBoard(gm);
    }
  },
  60000
);

test('a fractional controlled descent saves a safe grip and resumes only on a new request', async () => {
  const context = await fixture({
    sceneFactory: physicalOpeningsScene,
    mapId: 'map-main',
    position: { x: 9.5, y: 0, z: 5.4 },
  });
  const { gm, adapter, session, library } = context;
  let actor = context.actor;
  try {
    session.endTurn();
    await library.edit(actor.characterSheetId, { speed: 100 });
    await adapter.restoreStablePlacement(actor, {
      gridX: 11,
      gridY: 5,
      facingAngle: actor.facingAngle,
      pose: { kind: 'ground', surfaceId: 'roof', world: { x: 11.5, y: 6, z: 5.4 } },
    });
    session.startTurn(actor);
    session.adjustMovement(actor, 18.25);
    const surface = {
      kind: 'floor',
      point: { x: 9.5, y: 0, z: 6.5 },
      normal: { x: 0, y: 1, z: 0 },
    };
    expect(adapter.requestClimbToSurface(actor, surface)?.goal).toBeTruthy();
    await finishPhysicalClimb(context);
    expect(adapter.isWallAttached(actor)).toBe(true);
    expect(session.status(actor).movement.spent).toBeCloseTo(18.25, 7);
    expect(session.status(actor).movement.remaining).toBeLessThan(1e-7);
    const saved = await captureCampaignScene(gm, library, { combat: session });
    expect(saved.creatures[0].pose.kind).toBe('grip');
    await restoreCampaignScene(gm, saved, library, session);
    actor = gm.placedTokens[0];
    context.actor = actor;
    const position = { ...actor.world };
    for (let frame = 0; frame < 10; frame++) {
      stepHumanoid({ adapter, token: actor, mesh: adapter.getTokenVisual(actor) }, 1 / 60);
      gm.advanceFrame();
    }
    expect(actor.world).toEqual(position);
    expect(adapter.isMovementInProgress(actor)).toBe(false);
    session.endTurn();
    session.startTurn(actor);
    expect(adapter.requestMoveToSurface(actor, surface)?.goal).toBeTruthy();
    await finishPhysicalClimb(context);
    expect(actor.world).toEqual(surface.point);
    expect(adapter.isWallAttached(actor)).toBe(false);
    expect(diceSpy).not.toHaveBeenCalled();
  } finally {
    disposeConnectedTravelBoard(gm);
  }
}, 60000);

test('choosing Fall from a roof while running lands prone before requesting damage dice', async () => {
  const context = await fixture({
    sceneFactory: physicalOpeningsScene,
    mapId: 'map-main',
    position: { x: 9.5, y: 0, z: 5.4 },
  });
  const { gm, actor, adapter, session, library } = context;
  const errors = jest.spyOn(GameErrors, 'input').mockImplementation(() => {});
  let rolledAt;
  try {
    await adapter.restoreStablePlacement(actor, {
      gridX: 11,
      gridY: 5,
      facingAngle: actor.facingAngle,
      pose: { kind: 'ground', surfaceId: 'roof', world: { x: 11.5, y: 6, z: 5.4 } },
    });
    setTokenMovementSettings(actor, { mode: 'run' });
    diceSpy.mockImplementation((request) => {
      const state = adapter._movementStates.get(actor);
      expect(actor.world.y).toBeCloseTo(0, 6);
      expect(state.phase).toBe('fall-resolve');
      expect(state.fallMode).toBe('landing');
      expect(adapter._tokenAnimationData.get(actor).current).toBe('proneLanding');
      expect(library.get(actor.characterSheetId).hp.current).toBe(40);
      rolledAt = { ...actor.world };
      return realRoll(request, { random: () => 0.5 });
    });
    const request = adapter.requestClimbToSurface(
      actor,
      {
        kind: 'floor',
        point: { x: 9.5, y: 0, z: 6.5 },
        normal: { x: 0, y: 1, z: 0 },
      },
      { fallFromEdge: true }
    );
    expect(request?.goal).toBeTruthy();
    await finishPhysicalClimb(context);
    expect(errors).not.toHaveBeenCalled();
    expect(diceSpy).toHaveBeenCalledTimes(1);
    expect(actor.world.y).toBeCloseTo(0, 6);
    expect(actor.world).toEqual(rolledAt);
    expect(library.get(actor.characterSheetId).hp.current).toBeLessThan(40);
    expect(library.get(actor.characterSheetId).conditions).toContain('prone');
    expect(session.status(actor).movement.spent).toBeGreaterThan(0);
    expect(session.status(actor).movement.spent).toBeLessThan(30);
    expect((await captureCampaignScene(gm, library)).creatures[0].pose.kind).toBe('ground');
  } finally {
    errors.mockRestore();
    disposeConnectedTravelBoard(gm);
  }
}, 60000);

test.each(['solid', 'heightfield'])(
  'short %s ledges support a mantle up and a chosen controlled descent',
  async (shape) => {
    const sceneFactory = (options) => {
      const scene = physicalOpeningsScene(options);
      const map = scene.maps.find(({ id }) => id === 'map-main');
      if (shape === 'solid')
        map.terrain.geometry.volumes.push({
          id: 'short-ledge',
          operation: 'add',
          layerId: 'ground',
          bounds: { min: { x: 25, y: 0, z: 10 }, max: { x: 35, y: 2.5, z: 20 } },
        });
      else
        for (const x of [5, 6])
          for (const y of [2, 3])
            map.terrain.heights[y][x] =
              (2.5 * map.grid.tileWorldSize) / (5 * map.terrain.worldElevationUnit);
      return scene;
    };
    const context = await fixture({
      sceneFactory,
      mapId: 'map-main',
      position: { x: 4.5, y: 0, z: 2.5 },
    });
    const { gm, actor, adapter, session, library } = context;
    const errors = jest.spyOn(GameErrors, 'input').mockImplementation(() => {});
    try {
      for (const point of [
        { x: 5.5, y: 0.5, z: 2.5 },
        { x: 4.5, y: 0, z: 2.5 },
      ]) {
        const surface = {
          kind: 'floor',
          point,
          normal: { x: 0, y: 1, z: 0 },
        };
        const request =
          point.y > actor.world.y
            ? adapter.requestMoveToSurface(actor, surface)
            : adapter.requestClimbToSurface(actor, surface);
        expect(errors.mock.calls.map(([error]) => error.message)).toEqual([]);
        expect(request?.goal).toBeTruthy();
        await finishPhysicalClimb(context);
        expect(actor.world).toEqual(point);
        expect(adapter.isWallAttached(actor)).toBe(false);
      }
      expect(diceSpy).not.toHaveBeenCalled();
      expect(library.get(actor.characterSheetId).hp.current).toBe(40);
      expect(session.status(actor).movement.spent).toBeGreaterThan(10);
      expect(session.status(actor).movement.spent).toBeLessThan(30);
    } finally {
      errors.mockRestore();
      disposeConnectedTravelBoard(gm);
    }
  },
  60000
);

test('empty interiors retain physical floors in exterior views without needing a visible creature', async () => {
  const gm = await createConnectedTravelBoard({ sceneFactory: createOpeningsTravelScene });
  try {
    for (const token of [...gm.placedTokens]) gm.tokenManager.removeToken(token);
    await gm.token3DAdapter.syncMapProjections();
    const floors = gm.threeSceneManager.scene.getObjectByName('MapPhysicalFloors');
    expect(floors.visible).toBe(true);
    expect(floors.children).toHaveLength(1);
    expect(floors.children[0].name).toBe('MapPhysicalFloors:batch');
    gm.threeSceneManager.scene.updateMatrixWorld(true);
    const ray = new three.Raycaster(new three.Vector3(12.5, 5, 6.5), new three.Vector3(0, -1, 0));
    expect(ray.intersectObject(floors, true).some((hit) => Math.abs(hit.point.y - 4) < 1e-5)).toBe(
      true
    );
  } finally {
    disposeConnectedTravelBoard(gm);
  }
});

test.each([10.5, 7.5])(
  'a real wall click from the ground at x=%s approaches and animates a partial climb using the same movement ledger',
  async (x) => {
    const { gm, actor, adapter, session, library } = await fixture({
      mapId: 'map-main',
      position: { x, y: 0, z: 5.4 },
    });
    const disposeTerrain = addPhysicalTerrain(gm);
    const canvas = addPointerView(gm, new three.Vector3(11, 3.8, 5.4), new three.Vector3(5, 6, 8));
    try {
      await adapter.setSelectedToken(actor);
      new InteractionManager(gm).handleLeftClick({ button: 0, clientX: 400, clientY: 300 });
      for (let tick = 0; tick < 12; tick++) await Promise.resolve();
      expect(adapter.isMovementInProgress(actor)).toBe(true);
      const clips = new Set();
      for (let frame = 0; frame < 3000 && adapter.isMovementInProgress(actor); frame++) {
        stepHumanoid({ adapter, token: actor, mesh: adapter.getTokenVisual(actor) }, 1 / 60);
        gm.advanceFrame();
        clips.add(adapter._tokenAnimationData.get(actor).current);
        await Promise.resolve();
      }
      expect(clips.has('walk')).toBe(true);
      expect(clips.has('climbWall')).toBe(true);
      expect(actor.world.y).toBeGreaterThan(0);
      expect(actor.world.y).toBeLessThan(2.8);
      expect(adapter.isMovementInProgress(actor)).toBe(false);
      expect(session.status(actor).movement.spent).toBe(30);
      expect((await captureCampaignScene(gm, library)).creatures[0].pose.kind).toBe('grip');
    } finally {
      disposeTerrain();
      canvas.remove();
      disposeConnectedTravelBoard(gm);
    }
  },
  60000
);

test('a new wall destination redirects at a paid safe hold instead of requiring a return to the original window', async () => {
  const { gm, actor, adapter, session } = await fixture();
  try {
    await travelCampaignConnection(gm, actor, 'high-window');
    session.endTurn();
    session.startTurn(actor);
    adapter.requestMoveToSurface(actor, {
      point: { x: 11, y: 3.8, z: 6.5 },
      normal: { x: -1, y: 0, z: 0 },
    });
    for (let frame = 0; frame < 12; frame++)
      stepHumanoid({ adapter, token: actor, mesh: adapter.getTokenVisual(actor) }, 1 / 60);
    expect(
      adapter.requestMoveToSurface(actor, {
        point: { x: 11, y: 4, z: 6.5 },
        normal: { x: -1, y: 0, z: 0 },
      })?.queued
    ).toBe(true);
    for (let frame = 0; frame < 3000 && adapter.isMovementInProgress(actor); frame++) {
      stepHumanoid({ adapter, token: actor, mesh: adapter.getTokenVisual(actor) }, 1 / 60);
      gm.advanceFrame();
      await Promise.resolve();
    }
    expect(adapter.isMovementInProgress(actor)).toBe(false);
    expect(actor.world.y).toBeCloseTo(3);
    expect(session.status(actor).movement.spent).toBe(10);
    expect(adapter.isWallAttached(actor)).toBe(true);
  } finally {
    disposeConnectedTravelBoard(gm);
  }
}, 60000);

test('an independent wall hold can enter a nearby window without going back to ground', async () => {
  const { gm, actor, adapter, session } = await fixture();
  try {
    await travelCampaignConnection(gm, actor, 'high-window');
    session.endTurn();
    session.startTurn(actor);
    expect(
      adapter.requestMoveToSurface(actor, {
        point: { x: 11, y: 4.4, z: 6.9 },
        normal: { x: -1, y: 0, z: 0 },
      })?.cost
    ).toBe(5);
    for (let frame = 0; frame < 1800 && adapter.isMovementInProgress(actor); frame++) {
      stepHumanoid({ adapter, token: actor, mesh: adapter.getTokenVisual(actor) }, 1 / 60);
      gm.advanceFrame();
      await Promise.resolve();
    }
    expect(actor.openingHold).toBeUndefined();
    expect(getConnectionTravelOption(gm, actor, 'high-window')).toMatchObject({
      allowed: true,
      actionLabel: 'Climb in',
      costFeet: 5,
    });
    await travelCampaignConnection(gm, actor, 'high-window');
    expect(actor.mapId).toBe('high-floor');
    expect(adapter.isWallAttached(actor)).toBe(false);
    expect(session.status(actor).movement.spent).toBe(10);
  } finally {
    disposeConnectedTravelBoard(gm);
  }
}, 60000);

test('a creature with flying speed can take flight directly from a physical hold', async () => {
  const { gm, actor, adapter, session, library } = await fixture();
  try {
    await library.edit(actor.characterSheetId, { fallTraits: { flySpeed: 60 } });
    await travelCampaignConnection(gm, actor, 'high-window');
    session.endTurn();
    session.startTurn(actor);
    expect(adapter.getFlightCommandAvailability(actor, 'takeoff').allowed).toBe(true);
    await adapter.applyFlightCommand(actor, 'takeoff');
    for (let frame = 0; frame < 1800 && adapter.isMovementInProgress(actor); frame++) {
      stepHumanoid({ adapter, token: actor, mesh: adapter.getTokenVisual(actor) }, 1 / 60);
      gm.advanceFrame();
      await Promise.resolve();
    }
    expect(actor.flightActive).toBe(true);
    expect(actor.world.y).toBeCloseTo(4.4);
    expect(adapter.isWallAttached(actor)).toBe(false);
    expect(session.status(actor).movement.spent).toBe(5);
    expect((await captureCampaignScene(gm, library)).creatures[0].pose.kind).toBe('flight');
  } finally {
    disposeConnectedTravelBoard(gm);
  }
}, 60000);

test('a ten-foot gap catch applies real damage but leaves the creature attached instead of Prone', async () => {
  const { gm, actor, adapter, library, session } = await fixture();
  try {
    await travelCampaignConnection(gm, actor, 'high-window');
    gm.terrainEngine.geometry.carve({
      id: 'catch-proof-gap',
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
      facingAngle: actor.facingAngle,
      pose: { kind: 'grip', world, grip },
    });
    session.endTurn();
    session.startTurn(actor);
    expect(
      adapter.requestClimbToSurface(
        actor,
        {
          point: { x: 11, y: 2, z: 5.4 },
          normal: { x: -1, y: 0, z: 0 },
        },
        { confirmGapDrops: true }
      )?.cost
    ).toBe(10);
    for (let frame = 0; frame < 3000 && adapter.isMovementInProgress(actor); frame++) {
      stepHumanoid({ adapter, token: actor, mesh: adapter.getTokenVisual(actor) }, 1 / 60);
      gm.advanceFrame();
      await Promise.resolve();
    }
    expect(adapter.isMovementInProgress(actor)).toBe(false);
    expect(actor.world.y).toBeCloseTo(1);
    expect(adapter.isWallAttached(actor)).toBe(true);
    expect(library.get(actor.characterSheetId)).toMatchObject({
      hp: { current: 36 },
      conditions: [],
      lastFall: { damage: 4, prone: false, dice: 1 },
    });
    expect(session.status(actor).movement.spent).toBe(10);
    expect(diceSpy).toHaveBeenCalledTimes(1);
    expect((await captureCampaignScene(gm, library)).creatures[0].pose.kind).toBe('grip');
  } finally {
    disposeConnectedTravelBoard(gm);
  }
}, 60000);

test('a complete ground descent charges exactly the rounded climb cost before its final free drop', async () => {
  const { gm, actor, adapter, session, library } = await fixture();
  try {
    await travelCampaignConnection(gm, actor, 'high-window');
    session.endTurn();
    session.startTurn(actor);
    const turn = session.turn;
    expect(
      adapter.requestClimbToSurface(
        actor,
        {
          point: { x: 10.8, y: 0, z: 6.5 },
          normal: { x: 0, y: 1, z: 0 },
        },
        { confirmGapDrops: true }
      )?.cost
    ).toBe(20);
    for (
      let frame = 0;
      frame < 3600 &&
      (adapter.isMovementInProgress(actor) || adapter._landingMovementRedirects?.has(actor));
      frame++
    ) {
      stepHumanoid({ adapter, token: actor, mesh: adapter.getTokenVisual(actor) }, 1 / 60);
      gm.advanceFrame();
      await Promise.resolve();
    }
    expect(adapter.isMovementInProgress(actor)).toBe(false);
    expect(actor.world.y).toBe(0);
    expect(adapter.isWallAttached(actor)).toBe(false);
    expect(session.status(actor).movement.spent).toBe(20);
    expect(session.turn).toBe(turn);
    expect(library.get(actor.characterSheetId)).toMatchObject({
      hp: { current: 40 },
      conditions: [],
    });
    expect((await captureCampaignScene(gm, library)).creatures[0].pose.kind).toBe('ground');
  } finally {
    disposeConnectedTravelBoard(gm);
  }
}, 60000);

test('a failed climbing frame restores its safe hold and releases movement and saving readiness', async () => {
  const { gm, actor, adapter, session, library } = await fixture();
  try {
    await travelCampaignConnection(gm, actor, 'high-window');
    session.endTurn();
    session.startTurn(actor);
    adapter.requestMoveToSurface(actor, {
      point: { x: 11, y: 3.8, z: 6.5 },
      normal: { x: -1, y: 0, z: 0 },
    });
    const advance = jest.spyOn(adapter, '_advanceSurfaceClimb').mockImplementationOnce(() => {
      throw new Error('Climbing animation failed');
    });
    stepHumanoid({ adapter, token: actor, mesh: adapter.getTokenVisual(actor) }, 1 / 60);
    advance.mockRestore();
    expect(actor.world.y).toBeCloseTo(3.4);
    expect(adapter.isMovementInProgress(actor)).toBe(false);
    expect(adapter.isWallAttached(actor)).toBe(true);
    expect(session.moves.size).toBe(0);
    expect(session.status(actor).movement.spent).toBe(0);
    expect(gm.campaignViewBusy).not.toBe(true);
    expect((await captureCampaignScene(gm, library)).creatures[0].pose.kind).toBe('ledge');
  } finally {
    disposeConnectedTravelBoard(gm);
  }
}, 60000);

test('a partial window approach animates instead of relocating the climber to its next hold', async () => {
  const { gm, actor, adapter, session, library } = await fixture({
    mapId: 'map-main',
    position: { x: 10.5, y: 0, z: 5.4 },
  });
  try {
    const result = await travelCampaignConnection(gm, actor, 'high-window');
    expect(result.movementStarted).toBe(true);
    expect(adapter.isMovementInProgress(actor)).toBe(true);
    expect(actor.world.y).toBe(0);
    for (let frame = 0; frame < 3000 && adapter.isMovementInProgress(actor); frame++) {
      stepHumanoid({ adapter, token: actor, mesh: adapter.getTokenVisual(actor) }, 1 / 60);
      gm.advanceFrame();
      await Promise.resolve();
    }
    expect(actor.world.y).toBeGreaterThan(0);
    expect(adapter.isMovementInProgress(actor)).toBe(false);
    expect(session.status(actor).movement.spent).toBe(30);
    expect((await captureCampaignScene(gm, library)).creatures[0].pose.kind).toBe('grip');
  } finally {
    disposeConnectedTravelBoard(gm);
  }
}, 60000);

test('a view staying inside sees the same held creature gripping the exterior sill in interior coordinates', async () => {
  const { gm, actor, adapter, library, observer } = await fixture({ withObserver: true });
  try {
    gm.campaignView.focus(observer.id);
    await adapter.setSelectedToken(observer);
    await travelCampaignConnection(gm, actor, 'high-window');
    expect(gm.campaignMapId).toBe('high-floor');
    expect(actor.mapId).toBe('map-main');
    expect(adapter.isTokenProjectionVisible(actor)).toBe(true);
    const skins = [];
    adapter.getTokenVisual(actor).traverse((node) => {
      if (node.isSkinnedMesh) skins.push(node);
    });
    const hands = skins[0].skeleton.bones.filter((bone) => /(LeftHand|RightHand)$/.test(bone.name));
    const gripY = () =>
      hands.reduce((total, bone) => total + bone.getWorldPosition(new three.Vector3()).y, 0) /
      hands.length;
    expect(gripY()).toBeCloseTo(0.4, 2);
    await captureCampaignScene(gm, library);
    for (let frame = 0; frame < 12; frame++)
      stepHumanoid({ adapter, token: actor, mesh: adapter.getTokenVisual(actor) }, 1 / 60);
    await adapter.syncMapProjections();
    expect(gripY()).toBeCloseTo(0.4, 2);
    expect(actor.world.y).toBeCloseTo(3.4);
    expect(adapter.isWallAttached(actor)).toBe(true);
  } finally {
    disposeConnectedTravelBoard(gm);
  }
}, 60000);

test.each([
  ['available flying speed does not cancel deliberate release', false],
  ['active Feather Fall prevents damage and Prone', true],
])(
  'Let go animates the real fall without extra movement: %s',
  async (_label, featherFall) => {
    const { gm, actor, adapter, library, session } = await fixture();
    try {
      await library.edit(actor.characterSheetId, { fallTraits: { flySpeed: 60, featherFall } });
      await travelCampaignConnection(gm, actor, 'high-window');
      const remaining = session.status(actor).movement.remaining;
      const turn = session.turn;
      await travelCampaignConnection(gm, actor, 'high-window', { action: 'drop' });
      expect(adapter.isMovementInProgress(actor)).toBe(true);
      expect(actor.world.y).toBeGreaterThan(0);
      for (let frame = 0; frame < 6000 && adapter.isMovementInProgress(actor); frame++) {
        stepHumanoid({ adapter, token: actor, mesh: adapter.getTokenVisual(actor) }, 1 / 60);
        gm.advanceFrame();
        await Promise.resolve();
      }
      expect(adapter.isMovementInProgress(actor)).toBe(false);
      expect(actor.world.y).toBe(0);
      expect(actor.openingHold).toBeUndefined();
      expect(library.get(actor.characterSheetId)).toMatchObject({
        hp: { current: featherFall ? 40 : 36 },
        conditions: featherFall ? [] : ['prone'],
        lastFall: { distanceFeet: 17, damage: featherFall ? 0 : 4, dice: 1 },
        fallTraits: { flySpeed: 60, featherFall: false },
      });
      expect(diceSpy).toHaveBeenCalledTimes(featherFall ? 0 : 1);
      expect(session.status(actor).movement.remaining).toBe(remaining);
      expect(session.turn).toBe(turn);
      const saved = await captureCampaignScene(gm, library);
      expect(saved.creatures[0].pose.kind).toBe('ground');
    } finally {
      disposeConnectedTravelBoard(gm);
    }
  },
  60000
);

test('climbing down preserves a partial hold and completes on a later turn without rebuilding the map', async () => {
  const { gm, actor, adapter, library, session } = await fixture();
  const character = library.get(actor.characterSheetId);
  try {
    await travelCampaignConnection(gm, actor, 'high-window');
    session.endTurn();
    session.startTurn(actor);
    const geometry = gm.terrainEngine.geometry;
    await travelCampaignConnection(gm, actor, 'high-window', { action: 'down' });
    expect(actor.mapId).toBe('map-main');
    expect(actor.world.y).toBeCloseTo(1.5);
    expect(adapter.isWallAttached(actor)).toBe(true);
    expect(session.status(actor).movement.remaining).toBe(0);
    expect(gm.terrainEngine.geometry).toBe(geometry);
    session.endTurn();
    session.startTurn(actor);
    await travelCampaignConnection(gm, actor, 'high-window', { action: 'down' });
    expect(actor.world.y).toBe(0);
    expect(adapter.isWallAttached(actor)).toBe(false);
    adapter.resyncHeights();
    for (let frame = 0; frame < 12; frame++)
      stepHumanoid({ adapter, token: actor, mesh: adapter.getTokenVisual(actor) }, 1 / 60);
    const skins = [];
    adapter.getTokenVisual(actor).traverse((node) => {
      if (node.isSkinnedMesh) skins.push(node);
    });
    expect(humanoidBounds({ skins }).min.y).toBeCloseTo(0, 1);
    expect(session.status(actor).movement.remaining).toBe(10);
    expect(library.get(actor.characterSheetId)).toEqual(character);
  } finally {
    disposeConnectedTravelBoard(gm);
  }
}, 60000);

test('a live high-window climb ends in a persistent animated hold without falling or refreshing the turn', async () => {
  const { gm, actor, adapter, library, session } = await fixture();
  const turn = session.turn;
  const character = library.get(actor.characterSheetId);
  try {
    await travelCampaignConnection(gm, actor, 'high-window');
    const held = { ...actor.world };
    adapter.resyncHeights();
    expect(actor.world).toEqual(held);
    const skins = [];
    adapter.getTokenVisual(actor).traverse((node) => {
      if (node.isSkinnedMesh) skins.push(node);
    });
    for (let frame = 0; frame < 12; frame++)
      stepHumanoid({ adapter, token: actor, mesh: adapter.getTokenVisual(actor) }, 1 / 60);
    const hands = skins[0].skeleton.bones.filter((bone) => /(LeftHand|RightHand)$/.test(bone.name));
    const gripY =
      hands.reduce((total, bone) => total + bone.getWorldPosition(new three.Vector3()).y, 0) /
      hands.length;
    expect(gripY).toBeCloseTo(actor.world.y + gm.spatial.tileWorldSize, 2);
    expect(humanoidBounds({ skins }).min.y).toBeLessThan(actor.world.y + 0.1);
    expect(humanoidBounds({ skins }).min.y).toBeGreaterThan(actor.world.y - 0.5);
    expect(actor.mapId).toBe('map-main');
    expect(actor.world.y).toBeCloseTo(3.4);
    expect(adapter.isWallAttached(actor)).toBe(true);
    expect(adapter.isMovementInProgress(actor)).toBe(false);
    expect(session.status(actor).movement.remaining).toBe(25);
    expect(session.turn).toBe(turn);
    expect(library.get(actor.characterSheetId)).toEqual(character);
    const saved = await captureCampaignScene(gm, library);
    expect(saved.creatures[0].pose.kind).toBe('ledge');
    expect(saved.creatures[0].pose.openingId).toBe('high-window');
    await changeCampaignView(gm, { mapId: 'high-floor' });
    await changeCampaignView(gm, { focusTokenId: actor.id });
    expect(adapter.isWallAttached(actor)).toBe(true);
    expect(actor.world.y).toBeCloseTo(3.4);
    expect(session.status(actor).movement.remaining).toBe(25);
  } finally {
    disposeConnectedTravelBoard(gm);
  }
}, 60000);

test('a wall destination animates a held creature through intermediate positions and saves an independent grip', async () => {
  const { gm, actor, adapter, library, session } = await fixture();
  try {
    await travelCampaignConnection(gm, actor, 'high-window');
    session.endTurn();
    session.startTurn(actor);
    const request = adapter.requestMoveToSurface(actor, {
      kind: 'wall',
      point: { x: 11, y: 3.8, z: 6.5 },
      normal: { x: -1, y: 0, z: 0 },
    });
    expect(request?.cost).toBe(10);
    expect(actor.world.y).toBeCloseTo(3.4);
    expect(adapter.isMovementInProgress(actor)).toBe(true);
    for (let frame = 0; frame < 12; frame++)
      stepHumanoid({ adapter, token: actor, mesh: adapter.getTokenVisual(actor) }, 1 / 60);
    const down = adapter._tokenAnimationData.get(actor).actions.climbWallDown;
    expect(down.time).toBeGreaterThan(0);
    const cycleFrames = Math.ceil(down.getClip().duration * 60);
    for (let frame = 0; frame < cycleFrames && actor.world.y >= 3.4 - 1e-5; frame++)
      stepHumanoid({ adapter, token: actor, mesh: adapter.getTokenVisual(actor) }, 1 / 60);
    expect(actor.world.y).toBeLessThan(3.4);
    expect(actor.world.y).toBeGreaterThan(2.8);
    expect(adapter._tokenAnimationData.get(actor).current).toBe('climbWallDown');
    for (let frame = 0; frame < 1800 && adapter.isMovementInProgress(actor); frame++) {
      stepHumanoid({ adapter, token: actor, mesh: adapter.getTokenVisual(actor) }, 1 / 60);
      gm.advanceFrame();
      await Promise.resolve();
    }
    expect(adapter.isMovementInProgress(actor)).toBe(false);
    expect(actor.world.y).toBeCloseTo(2.8);
    expect(session.status(actor).movement.spent).toBe(10);
    const saved = await captureCampaignScene(gm, library);
    expect(saved.creatures[0].pose.kind).toBe('grip');
    await changeCampaignView(gm, { mapId: 'high-floor' });
    await changeCampaignView(gm, { focusTokenId: actor.id });
    expect(actor.world.y).toBeCloseTo(2.8);
    expect(adapter.isWallAttached(actor)).toBe(true);
    const offered = getConnectionTravelOption(gm, actor, 'high-window');
    expect(offered).toMatchObject({ allowed: true, costFeet: 15 });
    const towardsWindow = await travelCampaignConnection(gm, actor, 'high-window');
    expect(towardsWindow.costFeet).toBe(offered.costFeet);
    for (let frame = 0; frame < 3000 && adapter.isMovementInProgress(actor); frame++) {
      stepHumanoid({ adapter, token: actor, mesh: adapter.getTokenVisual(actor) }, 1 / 60);
      gm.advanceFrame();
      await Promise.resolve();
    }
    expect(session.status(actor).movement.spent).toBe(25);
  } finally {
    disposeConnectedTravelBoard(gm);
  }
}, 60000);

test('physical partial wall holds retain exact costs across view restore and manual next-turn continuation', async () => {
  const context = await fixture({ sceneFactory: physicalOpeningsScene });
  const { gm, actor, adapter, library, session } = context;
  try {
    await travelCampaignConnection(gm, actor, 'high-window');
    session.endTurn();
    session.startTurn(actor);
    session.adjustMovement(actor, 3.25);
    const destination = {
      kind: 'wall',
      point: { x: 11, y: 3.8, z: 6.5 },
      normal: { x: -1, y: 0, z: 0 },
    };
    const first = adapter.requestMoveToSurface(actor, destination);
    expect(first?.cost).toBeCloseTo(3.25, 8);
    await finishPhysicalClimb(context);
    expect(actor.world.y).toBeCloseTo(3.075, 8);
    expect(session.status(actor).movement.spent).toBeCloseTo(3.25, 8);
    expect(session.status(actor).movement.remaining).toBe(0);
    expect(session.moves.size).toBe(0);
    const stopped = { ...actor.world };
    expect((await captureCampaignScene(gm, library)).creatures[0].pose.kind).toBe('grip');
    await changeCampaignView(gm, { mapId: 'high-floor' });
    await changeCampaignView(gm, { focusTokenId: actor.id });
    for (let frame = 0; frame < 12; frame++)
      stepHumanoid({ adapter, token: actor, mesh: adapter.getTokenVisual(actor) }, 1 / 60);
    expect(actor.world).toEqual(stopped);
    expect(adapter.isMovementInProgress(actor)).toBe(false);
    expect(adapter.isWallAttached(actor)).toBe(true);
    session.endTurn();
    session.startTurn(actor);
    const next = adapter.requestMoveToSurface(actor, destination);
    expect(next?.cost).toBeCloseTo(2.75, 8);
    await finishPhysicalClimb(context);
    expect(actor.world.y).toBeCloseTo(2.8, 8);
    expect(session.status(actor).movement.spent).toBeCloseTo(2.75, 8);
    expect(session.moves.size).toBe(0);
  } finally {
    disposeConnectedTravelBoard(gm);
  }
}, 60000);

test.each([
  { startX: 10.7, expectedY: 0.225 },
  { startX: 10.9, expectedY: 0.325 },
])(
  'physical climbing approaches an exact wall entry with a sub-five-foot allowance from $startX',
  async ({ startX, expectedY }) => {
    const context = await fixture({
      mapId: 'map-main',
      position: { x: startX, y: 0, z: 5.4 },
      sceneFactory: physicalOpeningsScene,
    });
    const { gm, actor, adapter, library, session } = context;
    const frameErrors = jest.spyOn(GameErrors, 'gameState');
    try {
      session.adjustMovement(actor, 3.25);
      const first = { ...actor.world };
      const request = adapter.requestMoveToSurface(actor, {
        kind: 'wall',
        point: { x: 11, y: 2.5, z: 5.4 },
        normal: { x: -1, y: 0, z: 0 },
      });
      expect(request?.cost).toBeCloseTo(3.25, 8);
      expect(request.goal.world.y).toBeCloseTo(expectedY, 8);
      expect(actor.world).toEqual(first);
      await finishPhysicalClimb(context);
      expect(frameErrors).not.toHaveBeenCalled();
      expect(actor.world.x).toBeCloseTo(10.9, 8);
      expect(actor.world.y).toBeCloseTo(expectedY, 8);
      expect(session.status(actor).movement.spent).toBeCloseTo(3.25, 8);
      expect(session.moves.size).toBe(0);
      expect((await captureCampaignScene(gm, library)).creatures[0].pose.kind).toBe('grip');
    } finally {
      frameErrors.mockRestore();
      disposeConnectedTravelBoard(gm);
    }
  },
  60000
);

test('a declared Climb speed pays the exact ground approach and wall distance without borrowing walking movement', async () => {
  const context = await fixture({
    mapId: 'map-main',
    position: { x: 10.7, y: 0, z: 5.4 },
    sceneFactory: physicalOpeningsScene,
  });
  const { gm, actor, adapter, library, session } = context;
  const frameErrors = jest.spyOn(GameErrors, 'gameState');
  try {
    await library.edit(actor.characterSheetId, { speed: 3, climbSpeed: 20 });
    const destination = {
      kind: 'wall',
      point: { x: 11, y: 2.5, z: 5.4 },
      normal: { x: -1, y: 0, z: 0 },
    };
    const first = { ...actor.world };
    const option = adapter.getSurfaceClimbOption(actor, destination);
    expect(option.allowed).toBe(true);
    expect(option.costFeet).toBeCloseTo(8.5, 8);
    const request = adapter.requestMoveToSurface(actor, destination);
    expect(request?.cost).toBeCloseTo(8.5, 8);
    expect(request.goal.world.y).toBeCloseTo(1.5, 8);
    expect(actor.world).toEqual(first);
    await finishPhysicalClimb(context);
    expect(frameErrors).not.toHaveBeenCalled();
    expect(actor.world.x).toBeCloseTo(10.9, 8);
    expect(actor.world.y).toBeCloseTo(1.5, 8);
    expect(session.status(actor, 'ground').movement.remaining).toBe(0);
    expect(session.status(actor).movement.remaining).toBeCloseTo(11.5, 8);
    expect(session.moves.size).toBe(0);
    expect((await captureCampaignScene(gm, library)).creatures[0].pose.kind).toBe('grip');
    const clips = new Set();
    adapter.requestSurfaceDrop(actor, {
      kind: 'floor',
      point: { ...first, y: 0 },
      normal: { x: 0, y: 1, z: 0 },
    });
    await finishPhysicalClimb(context, () => {
      clips.add(adapter._tokenAnimationData.get(actor).current);
    });
    expect(frameErrors).not.toHaveBeenCalled();
    expect(clips.has('walk') || clips.has('run')).toBe(false);
    expect(actor.world.y).toBeCloseTo(0, 8);
    expect(session.status(actor, 'ground').movement.remaining).toBe(0);
    expect(session.status(actor).movement.spent).toBeCloseTo(8.5, 8);
  } finally {
    frameErrors.mockRestore();
    disposeConnectedTravelBoard(gm);
  }
}, 60000);

test('physical wall redirects charge only the measured completed hold before continuing', async () => {
  const context = await fixture({ sceneFactory: physicalOpeningsScene });
  const { gm, actor, adapter, session } = context;
  try {
    await travelCampaignConnection(gm, actor, 'high-window');
    session.endTurn();
    session.startTurn(actor);
    session.adjustMovement(actor, 7.25);
    expect(
      adapter.requestMoveToSurface(actor, {
        kind: 'wall',
        point: { x: 11, y: 3.8, z: 6.5 },
        normal: { x: -1, y: 0, z: 0 },
      })?.cost
    ).toBeCloseTo(6, 8);
    for (let frame = 0; frame < 6; frame++)
      stepHumanoid({ adapter, token: actor, mesh: adapter.getTokenVisual(actor) }, 1 / 60);
    expect(
      adapter.requestMoveToSurface(actor, {
        kind: 'wall',
        point: { x: 11, y: 3.9, z: 6.5 },
        normal: { x: -1, y: 0, z: 0 },
      })
    ).toMatchObject({ queued: true });
    await finishPhysicalClimb(context);
    expect(actor.world.y).toBeCloseTo(2.9, 8);
    expect(session.status(actor).movement.spent).toBeCloseTo(5, 8);
    expect(session.status(actor).movement.remaining).toBeCloseTo(2.25, 8);
    expect(session.moves.size).toBe(0);
  } finally {
    disposeConnectedTravelBoard(gm);
  }
}, 60000);

test('a native solid-wall click selects the clicked handhold rather than an unsupported grip five feet above it', async () => {
  const { gm, actor, adapter, session, library } = await fixture();
  let canvas, disposeTerrain, popup;
  try {
    await travelCampaignConnection(gm, actor, 'high-window');
    session.endTurn();
    session.startTurn(actor);
    disposeTerrain = addPhysicalTerrain(gm);
    canvas = addPointerView(gm, new three.Vector3(11, 3.8, 8), new three.Vector3(5, 6, 9));
    const manager = new InteractionManager(gm);
    manager.setupMouseDown();
    popup = new CampaignTraversalPopup({ gameManager: gm }).attach();
    expect(clickFeature(canvas).defaultPrevented).toBe(false);
    canvas.dispatchEvent(
      new MouseEvent('mousedown', {
        bubbles: true,
        cancelable: true,
        button: 0,
        clientX: 400,
        clientY: 300,
      })
    );
    for (let tick = 0; tick < 12; tick++) await Promise.resolve();
    expect(adapter.isMovementInProgress(actor)).toBe(true);
    expect(popup.root.hidden).toBe(true);
    for (let frame = 0; frame < 3000 && adapter.isMovementInProgress(actor); frame++) {
      stepHumanoid({ adapter, token: actor, mesh: adapter.getTokenVisual(actor) }, 1 / 60);
      gm.advanceFrame();
      await Promise.resolve();
    }
    expect(actor.world.y).toBeCloseTo(2.8);
    expect(actor.world.z).toBeCloseTo(8);
    expect(session.status(actor).movement.spent).toBe(25);
    expect(adapter.isWallAttached(actor)).toBe(true);
    const saved = await captureCampaignScene(gm, library);
    expect(saved.creatures[0].pose.grip.pointFeet.y).toBeCloseTo(19);
  } finally {
    popup?.dispose();
    disposeTerrain?.();
    canvas?.remove();
    disposeConnectedTravelBoard(gm);
  }
}, 60000);

test.each([
  ['up', 1, 3, 'climbWall'],
  ['down', 3.4, 1.4, 'climbWallDown'],
])(
  'the authored %s climbing cycle stays continuous across paid safe waypoints',
  async (_direction, startY, targetY, clip) => {
    const { gm, actor, adapter, session } = await fixture();
    try {
      await travelCampaignConnection(gm, actor, 'high-window');
      const world = { x: 10.8, y: startY, z: 5.4 };
      const grip = gm.campaignWorld.openingSurfaceGrip('map-main', world, 'high-window', {
        mapId: 'map-main',
        geometry: gm.terrainEngine.geometry,
      });
      await adapter.restoreStablePlacement(actor, {
        gridX: 10,
        gridY: 5,
        facingAngle: actor.facingAngle,
        pose: { kind: 'grip', world, grip },
      });
      session.endTurn();
      session.startTurn(actor);
      expect(
        adapter.requestMoveToSurface(actor, {
          point: { x: 11, y: targetY + 1, z: 5.4 },
          normal: { x: -1, y: 0, z: 0 },
        })?.cost
      ).toBe(20);
      const action = adapter._tokenAnimationData.get(actor).actions[clip];
      const duration = action.getClip().duration;
      const hands = new Map();
      adapter._rootBones.get(actor)[0].bone.traverse((bone) => {
        if (bone.isBone && /(LeftHand|RightHand)$/.test(bone.name) && !hands.has(bone.name))
          hands.set(bone.name, bone);
      });
      const positions = () =>
        [...hands.values()].map((bone) => bone.getWorldPosition(new three.Vector3()));
      let previousHands = positions(),
        largestBoundaryHandStep = 0;
      let previousTime = action.time,
        boundaries = 0,
        largestAdvance = 0;
      for (let frame = 0; frame < 3600 && adapter.isMovementInProgress(actor); frame++) {
        const before = adapter._movementRoutes.get(actor)?.index;
        stepHumanoid({ adapter, token: actor, mesh: adapter.getTokenVisual(actor) }, 1 / 60);
        gm.advanceFrame();
        await Promise.resolve();
        const advance = (action.time - previousTime + duration) % duration;
        largestAdvance = Math.max(largestAdvance, advance);
        const currentHands = positions();
        if (adapter._movementRoutes.get(actor)?.index > before) {
          boundaries++;
          largestBoundaryHandStep = Math.max(
            largestBoundaryHandStep,
            ...currentHands.map((position, index) => position.distanceTo(previousHands[index]))
          );
        }
        previousHands = currentHands;
        previousTime = action.time;
      }
      expect(boundaries).toBeGreaterThanOrEqual(3);
      expect(largestAdvance).toBeLessThanOrEqual(1 / 60 + 1e-5);
      expect(largestBoundaryHandStep).toBeLessThan(gm.spatial.tileWorldSize * 0.08);
      expect(actor.world.y).toBeCloseTo(targetY);
      expect(session.status(actor).movement.spent).toBe(20);
      const heldTime = action.time,
        heldHands = positions();
      session.endTurn();
      session.startTurn(actor);
      const continuationY = targetY + (_direction === 'up' ? 0.5 : -0.5);
      expect(
        adapter.requestMoveToSurface(actor, {
          point: { x: 11, y: continuationY + 1, z: 5.4 },
          normal: { x: -1, y: 0, z: 0 },
        })?.cost
      ).toBe(5);
      expect(action.time).toBeCloseTo(heldTime, 8);
      positions().forEach((position, index) =>
        expect(position.distanceTo(heldHands[index])).toBeLessThan(1e-6)
      );
      for (let frame = 0; frame < 1800 && adapter.isMovementInProgress(actor); frame++) {
        stepHumanoid({ adapter, token: actor, mesh: adapter.getTokenVisual(actor) }, 1 / 60);
        gm.advanceFrame();
        await Promise.resolve();
      }
      expect(actor.world.y).toBeCloseTo(continuationY);
      expect(session.status(actor).movement.spent).toBe(5);
      const pausedTime = action.time;
      expect(
        adapter.requestMoveToSurface(actor, {
          point: { x: 11, y: continuationY + 1, z: actor.world.z + 0.001 },
          normal: { x: -1, y: 0, z: 0 },
        })?.cost
      ).toBe(5);
      expect(adapter._tokenAnimationData.get(actor).current).toBe(clip);
      expect(action.time).toBeCloseTo(pausedTime, 8);
      for (let frame = 0; frame < 60 && adapter.isMovementInProgress(actor); frame++) {
        stepHumanoid({ adapter, token: actor, mesh: adapter.getTokenVisual(actor) }, 1 / 60);
        gm.advanceFrame();
        await Promise.resolve();
      }
      expect(adapter.isMovementInProgress(actor)).toBe(false);
      expect(session.status(actor).movement.spent).toBe(10);
    } finally {
      disposeConnectedTravelBoard(gm);
    }
  },
  60000
);

test('a confirmed vertical gap descent falls only across the real opening and re-grabs the wall below', async () => {
  const { gm, actor, adapter, library, session } = await fixture();
  try {
    const beginFall = jest.spyOn(gm.characterServices.falling, 'begin');
    await travelCampaignConnection(gm, actor, 'high-window');
    session.endTurn();
    session.startTurn(actor);
    const surface = { point: { x: 10.8, y: 2.4, z: 6.5 }, normal: { x: -1, y: 0, z: 0 } };
    expect(adapter.requestMoveToSurface(actor, surface)).toBeNull();
    expect(actor.world.y).toBeCloseTo(3.4);
    expect(adapter.requestClimbToSurface(actor, surface, { confirmGapDrops: true })?.cost).toBe(10);
    const phases = new Set();
    let sawIntermediateFall = false;
    for (let frame = 0; frame < 3000 && adapter.isMovementInProgress(actor); frame++) {
      stepHumanoid({ adapter, token: actor, mesh: adapter.getTokenVisual(actor) }, 1 / 60);
      gm.advanceFrame();
      const phase = adapter._movementStates.get(actor)?.phase;
      phases.add(phase);
      if (phase === 'fall' && actor.world.y < 2.4 && actor.world.y > 1.4)
        sawIntermediateFall = true;
      await Promise.resolve();
    }
    expect(sawIntermediateFall).toBe(true);
    expect(phases.has('surface-climb')).toBe(true);
    expect(actor.world.y).toBeCloseTo(1.4);
    expect(adapter.isMovementInProgress(actor)).toBe(false);
    expect(adapter.isWallAttached(actor)).toBe(true);
    expect(library.get(actor.characterSheetId)).toMatchObject({
      hp: { current: 40 },
      conditions: [],
      lastFall: { damage: 0, prone: false },
    });
    expect(beginFall).toHaveBeenCalledTimes(1);
    expect(beginFall.mock.calls[0][1]).toBeCloseTo(5, 3);
    expect(library.get(actor.characterSheetId).lastFall.distanceFeet).toBeCloseTo(5, 3);
    expect(session.status(actor).movement.spent).toBe(10);
    expect((await captureCampaignScene(gm, library)).creatures[0].pose.kind).toBe('grip');
  } finally {
    disposeConnectedTravelBoard(gm);
  }
}, 60000);
import * as three from 'three';
import CampaignTraversalPopup from '../../../src/ui/campaigns/CampaignTraversalPopup.js';
