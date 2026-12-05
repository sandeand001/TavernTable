import { CharacterLibrary } from '../../../src/entities/characters/CharacterLibrary.js';
import { executePlayerCommand, movePlayerActor } from '../../../src/campaigns/ServerGameplay.js';
import { encodeScene } from '../../../src/campaigns/CampaignScene.js';
import { validatePlayerCommand } from '../../../src/campaigns/PlayerCommandProtocol.js';
import { sceneState } from '../../helpers/sceneState.js';

function fixture() {
  localStorage.clear();
  const library = new CharacterLibrary({ ruleset: '2014', catalog: [], storage: localStorage });
  const scene = sceneState();
  scene.terrain.heights = Array.from({ length: 5 }, () => Array(5).fill(0));
  scene.terrain.placeables.push({
    type: 'structure',
    modelKey: 'hearthfold-inn-bunk-bed',
    placeableId: 'hearthfold-inn-bunk-bed',
    renderProfile: 'model',
    gridX: 3,
    gridY: 3,
    angleRadians: 0,
    heightOffset: 0,
    persistedScale: { x: 4 / 3, y: 4 / 3, z: 4 / 3 },
  });
  scene.terrain.coverBounds = [{ min: { x: 3.1, y: 0, z: 2.8 }, max: { x: 3.9, y: 1.3, z: 4.2 } }];
  const bunk = { level: 'lower', world: { x: 3.5, y: 0, z: 3.5 } };
  const first = scene.creatures[0];
  first.gridX = 3;
  first.gridY = 3;
  first.pose = { kind: 'ground', world: { ...bunk.world }, bunk };
  const second = {
    ...first,
    id: 'token-2',
    instanceNumber: 2,
    name: 'Second sleeper',
    gridX: 1,
    gridY: 1,
    pose: { kind: 'ground', world: { x: 1.5, y: 0, z: 1.5 } },
  };
  scene.creatures.push(second);
  scene.tokenCounters = { nextId: 2, types: [[first.type, 2]] };
  return { scene, library, bunk };
}

test('an authoritative facing change keeps the selected bunk and its placement', async () => {
  const { scene, library, bunk } = fixture();
  const result = await executePlayerCommand(scene, library, {
    kind: 'facing',
    tokenId: 'token-1',
    payload: { angle: 1.2 },
  });
  expect(result.scene.creatures[0].facingAngle).toBe(1.2);
  expect(result.scene.creatures[0].pose.bunk).toEqual(bunk);
});

test.each(['hearthfold-inn-bunk-bed', 'hearthfold-cottage-chair'])(
  'a full-body action does not automatically leave %s',
  async (modelKey) => {
    const { scene, library } = fixture();
    const actor = scene.creatures[0];
    actor.characterId = library.create('Furniture tester');
    actor.name = 'Furniture tester';
    actor.nameMode = 'character';
    Object.assign(scene.terrain.placeables[0], { modelKey, placeableId: modelKey });
    if (modelKey.endsWith('chair')) delete actor.pose.bunk;
    const command = { kind: 'emote', tokenId: actor.id, payload: { actionId: 'action-wave' } };
    await expect(executePlayerCommand(scene, library, command)).rejects.toMatchObject({
      code: 'emote-unavailable',
    });
    actor.gridX = 2;
    actor.gridY = 2;
    actor.pose = { kind: 'ground', world: { x: 2.5, y: 0, z: 2.5 } };
    await expect(executePlayerCommand(scene, library, command)).resolves.toMatchObject({
      receipt: { type: 'emote', animationKey: 'actionWave' },
    });
  }
);

test('the host admits the other bunk in the same cell without overwriting its occupant', async () => {
  const { scene, library, bunk } = fixture();
  const result = await movePlayerActor(
    scene,
    library,
    'token-2',
    { mapId: 'map-main', gridX: 3, gridY: 3, bunk },
    { ownerFreeRoam: true }
  );
  expect(result.scene.creatures[0].pose.bunk.level).toBe('lower');
  expect(result.scene.creatures[1].pose.bunk.level).toBe('upper');
  expect(result.scene.creatures[1].pose.world).toEqual(bunk.world);
  expect(result.receipt.route.at(-1).pose.bunk.level).toBe('upper');
  expect(scene.creatures[1].pose.bunk).toBeUndefined();
  expect(() => encodeScene(result.scene, { ruleset: '2014', library })).not.toThrow();
});

test('an approved offset chair destination preserves the clicked floor anchor', async () => {
  const { scene, library } = fixture();
  const first = scene.creatures[0];
  Object.assign(first, {
    gridX: 0,
    gridY: 0,
    pose: { kind: 'ground', world: { x: 0.5, y: 0, z: 0.5 } },
  });
  Object.assign(scene.terrain.placeables[0], {
    modelKey: 'hearthfold-cottage-chair',
    placeableId: 'hearthfold-cottage-chair',
    gridOffsetX: 0.26,
    gridOffsetY: -0.1,
  });
  const floor = { x: 3.76, y: 0, z: 3.4 };
  const result = await movePlayerActor(
    scene,
    library,
    'token-2',
    {
      mapId: 'map-main',
      gridX: 3,
      gridY: 3,
      surface: { id: 'terrain', x: floor.x * 5, y: 0, z: floor.z * 5 },
    },
    { ownerFreeRoam: true }
  );
  expect(result.scene.creatures[1].pose.world).toEqual(floor);
  expect(result.receipt.route.at(-1).pose.world).toEqual(floor);
});

test('a full bed or a fabricated bed location cannot acquire another berth', async () => {
  const { scene, library, bunk } = fixture();
  scene.creatures[1].gridX = 3;
  scene.creatures[1].gridY = 3;
  scene.creatures[1].pose = {
    kind: 'ground',
    world: { ...bunk.world },
    bunk: { ...bunk, level: 'upper' },
  };
  const third = {
    ...scene.creatures[1],
    id: 'token-3',
    instanceNumber: 3,
    gridX: 1,
    gridY: 1,
    pose: { kind: 'ground', world: { x: 1.5, y: 0, z: 1.5 } },
  };
  scene.creatures.push(third);
  scene.tokenCounters = { nextId: 3, types: [[third.type, 3]] };
  await expect(
    movePlayerActor(
      scene,
      library,
      third.id,
      { mapId: 'map-main', gridX: 3, gridY: 3, bunk },
      { ownerFreeRoam: true }
    )
  ).rejects.toMatchObject({ code: 'bunk-occupied' });
  await expect(
    movePlayerActor(
      scene,
      library,
      third.id,
      {
        mapId: 'map-main',
        gridX: 2,
        gridY: 3,
        bunk: { ...bunk, world: { ...bunk.world, x: 2.5 } },
      },
      { ownerFreeRoam: true }
    )
  ).rejects.toMatchObject({ code: 'invalid-destination' });
});

test('saved scenes and commands reject duplicate or malformed berth assignments', () => {
  const { scene, library, bunk } = fixture();
  Object.assign(scene.creatures[1], {
    gridX: 3,
    gridY: 3,
    pose: { kind: 'ground', world: { ...bunk.world }, bunk: { ...bunk } },
  });
  expect(() => encodeScene(scene, { ruleset: '2014', library })).toThrow(/occupied bunk/i);
  expect(() =>
    validatePlayerCommand({
      version: 1,
      commandId: 'bunk-command-1',
      sceneRevision: 1,
      charactersRevision: 1,
      observerTokenId: 'token-1',
      tokenId: 'token-1',
      kind: 'move',
      payload: {
        target: {
          mapId: 'map-main',
          gridX: 3,
          gridY: 3,
          bunk: { ...bunk, level: 'middle' },
        },
      },
    })
  ).toThrow(/invalid player gameplay command/i);
});
