import { CharacterLibrary } from '../../../../../src/entities/characters/CharacterLibrary.js';
import { linkTokenCharacter } from '../../../../../src/entities/creatures/TokenMovement.js';
import { connectCharacterServices } from '../../../../../src/ui/characters/characterServices.js';
import { TerrainEngine } from '../../../../../src/terrain/TerrainEngine.js';
import CampaignWorld from '../../../../../src/campaigns/CampaignWorld.js';
import { sceneState } from '../../../../helpers/sceneState.js';
import { executePlayerCommand } from '../../../../../src/campaigns/ServerGameplay.js';
import { validatePlayerMotion } from '../../../../../src/campaigns/PlayerPublicProtocol.js';
import { sceneActorPlacement } from '../../../../../src/scene/token-adapter/SavedPlacements.js';
import {
  createHumanoidFixture,
  installHumanoidAssetFiles,
  stepHumanoid,
} from '../../../../helpers/humanoid-fixture.js';

let restoreFiles;
const fixtures = [];
beforeAll(() => {
  restoreFiles = installHumanoidAssetFiles();
});
afterEach(() => {
  for (const fixture of fixtures.splice(0)) {
    fixture.services.falling.dispose();
    fixture.adapter.disposeMovementRange();
  }
});
afterAll(() => restoreFiles());

async function fixture(mode) {
  localStorage.clear();
  const f = await createHumanoidFixture({ height: 0 });
  const library = new CharacterLibrary({ ruleset: '2014', catalog: [], storage: localStorage });
  const characterId = library.create('Medium actor');
  library.edit(characterId, { swimSpeed: 20, burrowSpeed: 20 });
  linkTokenCharacter(f.token, library, characterId);
  f.token.mapId = 'map-main';
  const initial = sceneState({ characterId, name: 'Medium actor' });
  initial.version = 2;
  initial.grid = { cols: f.gm.cols, rows: f.gm.rows, tileWorldSize: 1 };
  initial.movementRules = { version: 1, walking: 'physical' };
  initial.terrain.heights = Array.from({ length: f.gm.rows }, () => Array(f.gm.cols).fill(0));
  initial.terrain.geometry = { version: 1, volumes: [] };
  initial.terrain.movementMedia = {
    version: 1,
    regions: [
      {
        id: 'medium',
        kind: mode === 'swim' ? 'water' : 'diggable',
        bounds: {
          min: { x: 0, y: mode === 'swim' ? 0 : -10, z: 0 },
          max: { x: f.gm.cols * 5, y: mode === 'swim' ? 20 : 0, z: f.gm.rows * 5 },
        },
      },
    ],
  };
  Object.assign(initial.creatures[0], {
    id: f.token.id,
    type: f.token.type,
    gridX: f.token.gridX,
    gridY: f.token.gridY,
    pose: { kind: 'ground', world: { ...f.token.world } },
  });
  f.gm.terrainEngine = new TerrainEngine(f.gm.cols, f.gm.rows);
  f.gm.terrainEngine.setMovementMedia(initial.terrain.movementMedia);
  f.gm.campaignMapId = 'map-main';
  f.gm.campaignWorld = CampaignWorld.fromScene(initial, { ruleset: '2014', library });
  f.services = connectCharacterServices(f.gm, {
    library,
    catalog: { ruleset: '2014', classes: [] },
  });
  f.services.combat.startTurn(f.token);
  fixtures.push(f);
  return f;
}

function finish(f) {
  const keys = new Set();
  for (let frame = 0; frame < 600 && f.adapter.isMovementInProgress(f.token); frame++) {
    stepHumanoid(f, 1 / 60);
    keys.add(f.data.current);
  }
  expect(f.adapter.isMovementInProgress(f.token)).toBe(false);
  for (let frame = 0; frame < 30; frame++) stepHumanoid(f, 1 / 60);
  return keys;
}

test('native swimming moves with the swim loop and restores its saved exact depth without replay', async () => {
  const f = await fixture('swim');
  const start = { ...f.token.world };
  await f.adapter.requestMediumAction(f.token, 'enter', { mode: 'swim' });
  expect(f.token.world).toEqual(start);
  expect(f.data.current).toBe('swimIdle');
  const request = await f.adapter.requestMoveInMedium(f.token, { ...start, x: start.x + 1 });
  expect(request.cost).toBeCloseTo(5, 8);
  expect(finish(f).has('swim')).toBe(true);
  expect(f.data.current).toBe('swimIdle');
  const saved = f.adapter.getStablePlacement(f.token);
  expect(saved.pose.kind).toBe('swim');
  expect(saved.pose.world).toEqual({ ...start, x: start.x + 1 });
  await f.adapter.restoreStablePlacement(f.token, saved);
  expect(f.token.swimActive).toBe(true);
  expect(f.token.flightActive === true).toBe(false);
  expect(f.adapter.isMovementInProgress(f.token)).toBe(false);
  expect(f.services.combat.status(f.token).movement.spent).toBeCloseTo(5, 8);
}, 60000);

test('native burrowing uses an explicit marker, charges travel and restores normal visibility on exit', async () => {
  const f = await fixture('burrow');
  const start = { ...f.token.world };
  const entry = await f.adapter.requestMediumAction(f.token, 'enter', { mode: 'burrow' });
  finish(f);
  expect(f.token.world.y).toBeCloseTo(-entry.cost / 5, 6);
  expect(f.skins.every((skin) => !skin.visible)).toBe(true);
  expect(f.data.mediumMarker.visible).toBe(true);
  const marker = f.data.mediumMarker;
  const before = marker.getWorldPosition(marker.position.clone());
  expect(before.y).toBeCloseTo(start.y + 0.012, 5);
  const radius = () =>
    marker.getWorldScale(marker.scale.clone()).x * marker.geometry.parameters.outerRadius;
  const originalRadius = radius();
  f.token.publicSizeMultiplier = 2;
  f.adapter._syncTokenSize(f.token);
  expect(radius()).toBeCloseTo(originalRadius * 2);
  expect(marker.getWorldPosition(marker.position.clone()).y).toBeCloseTo(before.y);
  delete f.token.publicSizeMultiplier;
  f.adapter._syncTokenSize(f.token);
  await f.adapter.requestMoveInMedium(f.token, { ...f.token.world, x: start.x + 1 });
  expect(finish(f).has('crawl')).toBe(true);
  await f.adapter.requestMediumAction(f.token, 'exit');
  finish(f);
  expect(f.token.world).toEqual({ ...start, x: start.x + 1 });
  expect(f.skins.every((skin) => skin.visible)).toBe(true);
  expect(f.token.burrowActive === true).toBe(false);
  expect(f.services.combat.status(f.token).movement.spent).toBeCloseTo(5 + 2 * entry.cost, 6);
}, 60000);

test.each(['swim', 'burrow'])(
  'approved player %s motion uses native playback without spending the host cost twice',
  async (mode) => {
    const f = await fixture(mode);
    const library = f.services.library;
    const scene = f.gm.campaignWorld.save();
    scene.combat = f.services.combat.snapshot();
    const entered = await executePlayerCommand(scene, library, {
      kind: 'medium.enter',
      tokenId: f.token.id,
      commandId: 'player-medium-enter',
      payload: { mode },
    });
    f.gm.campaignWorld.acceptCheckpoint(entered.scene);
    f.gm.publicPlayerPresentation = true;
    f.gm.campaignWorld = null;
    f.gm.terrainEngine.setMovementMedia(null);
    await f.adapter.restoreStablePlacement(
      f.token,
      sceneActorPlacement(entered.scene, entered.scene.creatures[0])
    );
    const moved = await executePlayerCommand(entered.scene, library, {
      kind: 'medium.move',
      tokenId: f.token.id,
      commandId: 'player-medium-move',
      payload: { point: { ...f.token.world, x: f.token.world.x + 1 } },
    });
    expect(() => validatePlayerMotion(moved.receipt.motion)).not.toThrow();
    const pending = f.adapter.playApprovedMovement(f.token, {
      ...moved.receipt.motion,
      commandId: 'player-medium-move',
    });
    for (let tick = 0; tick < 20; tick++) await Promise.resolve();
    const clips = new Set();
    for (let frame = 0; frame < 600 && f.adapter.isMovementInProgress(f.token); frame++) {
      f.adapter.advanceApprovedMovement(1 / 60);
      stepHumanoid(f, 1 / 60);
      clips.add(f.data.current);
    }
    await pending;
    expect(clips.has(mode === 'swim' ? 'swim' : 'crawl')).toBe(true);
    expect(f.token.world).toEqual(moved.scene.creatures[0].pose.world);
    expect(f.services.combat.status(f.token).movement.spent).toBe(0);
    expect(moved.scene.combat.states[0].movementSpent).toBeCloseTo(
      entered.receipt.costFeet + moved.receipt.costFeet,
      8
    );
  },
  60000
);

test('approved player wall climbing plays the authored climb and restores the canonical safe grip', async () => {
  const f = await fixture('swim');
  f.services.library.edit(f.token.characterSheetId, { climbSpeed: 20 });
  f.gm.terrainEngine.setMovementMedia(null);
  f.gm.terrainEngine.addVolume({
    id: 'authored-wall',
    bounds: { min: { x: 30, y: 0, z: 0 }, max: { x: 35, y: 15, z: 40 } },
  });
  const scene = f.gm.campaignWorld.save();
  delete scene.maps[0].terrain.movementMedia;
  scene.maps[0].terrain.geometry = f.gm.terrainEngine.geometry.save();
  scene.combat = f.services.combat.snapshot();
  f.gm.campaignWorld.acceptCheckpoint(scene);
  const climbed = await executePlayerCommand(scene, f.services.library, {
    kind: 'surface.climb',
    tokenId: f.token.id,
    commandId: 'player-authored-climb',
    payload: {
      surface: { kind: 'wall', point: { x: 6, y: 2, z: 4.5 }, normal: { x: -1, y: 0, z: 0 } },
    },
  });
  const pending = f.adapter.playApprovedMovement(f.token, {
    ...climbed.receipt.motion,
    commandId: 'player-authored-climb',
  });
  for (let tick = 0; tick < 20; tick++) await Promise.resolve();
  const clips = new Set();
  for (let frame = 0; frame < 600 && f.adapter.isMovementInProgress(f.token); frame++) {
    f.adapter.advanceApprovedMovement(1 / 60);
    stepHumanoid(f, 1 / 60);
    clips.add(f.data.current);
  }
  await pending;
  expect(clips.has('climbWall')).toBe(true);
  expect(f.token.world).toEqual(climbed.scene.creatures[0].pose.world);
  expect(f.adapter.isWallAttached(f.token)).toBe(true);
  expect(f.services.combat.status(f.token).movement.spent).toBe(0);
}, 60000);
