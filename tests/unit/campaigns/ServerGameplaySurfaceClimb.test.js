import {
  executePlayerCommand,
  playerGameplayState,
  playerCommandReceipt,
} from '../../../src/campaigns/ServerGameplay.js';
import { CharacterLibrary } from '../../../src/entities/characters/CharacterLibrary.js';
import CombatSession from '../../../src/entities/characters/CombatSession.js';
import { linkTokenCharacter } from '../../../src/entities/creatures/TokenMovement.js';
import CampaignWorld from '../../../src/campaigns/CampaignWorld.js';
import {
  validatePlayerMotion,
  validatePlayerCommandAcknowledgement,
} from '../../../src/campaigns/PlayerPublicProtocol.js';
import { sceneState } from '../../helpers/sceneState.js';

function fixture(climbSpeed = 20) {
  localStorage.clear();
  const library = new CharacterLibrary({ ruleset: '2014', catalog: [], storage: localStorage });
  const characterId = library.create('Wall climber');
  library.edit(characterId, { climbSpeed });
  const initial = sceneState({ characterId, name: 'Wall climber' });
  initial.version = 2;
  initial.grid = { cols: 12, rows: 8, tileWorldSize: 1 };
  initial.movementRules = { version: 1, walking: 'physical' };
  initial.terrain.heights = Array.from({ length: 8 }, () => Array(12).fill(0));
  initial.terrain.geometry = {
    version: 1,
    volumes: [
      {
        id: 'authored-wall',
        operation: 'add',
        bounds: { min: { x: 30, y: 0, z: 0 }, max: { x: 35, y: 15, z: 40 } },
      },
    ],
  };
  Object.assign(initial.creatures[0], {
    gridX: 5,
    gridY: 4,
    pose: { kind: 'ground', world: { x: 5.5, y: 0, z: 4.5 } },
  });
  const actor = {
    id: 'token-1',
    world: initial.creatures[0].pose.world,
    movementSettings: initial.creatures[0].movement,
  };
  linkTokenCharacter(actor, library, characterId);
  const combat = new CombatSession({ library, hasToken: (token) => token === actor });
  combat.startTurn(actor);
  initial.combat = combat.snapshot();
  return {
    library,
    characterId,
    scene: CampaignWorld.fromScene(initial, { ruleset: '2014', library }).save(),
  };
}

const ascend = {
  kind: 'surface.climb',
  tokenId: 'token-1',
  commandId: 'climb-authored-wall',
  payload: {
    surface: { kind: 'wall', point: { x: 6, y: 2, z: 4.5 }, normal: { x: -1, y: 0, z: 0 } },
  },
};

test('player authored wall climbing uses declared speed, persists a safe grip and permits a paid descent', async () => {
  const { library, scene } = fixture();
  const result = await executePlayerCommand(scene, library, ascend);
  const pose = result.scene.creatures[0].pose;
  expect(pose.kind).toBe('grip');
  expect(pose.world.y).toBeCloseTo(1, 7);
  expect(result.scene.combat.states[0].movementSpent).toBeCloseTo(result.receipt.costFeet, 8);
  expect(() => validatePlayerMotion(result.receipt.motion)).not.toThrow();
  expect(() =>
    validatePlayerCommandAcknowledgement({
      version: 1,
      campaignId: 'campaign-1',
      actorId: 'player-1',
      commandId: 'climb-authored-wall',
      outcome: 'applied',
      applied: { sceneRevision: 1, charactersRevision: 1 },
      receipt: playerCommandReceipt(result, scene, library),
    })
  ).not.toThrow();
  const down = await executePlayerCommand(result.scene, library, {
    ...ascend,
    commandId: 'descend-authored-wall',
    payload: {
      surface: { kind: 'floor', point: { ...pose.world, y: 0 }, normal: { x: 0, y: 1, z: 0 } },
    },
  });
  expect(down.scene.creatures[0].pose.kind).toBe('ground');
  expect(down.scene.creatures[0].pose.world.y).toBe(0);
  expect(down.scene.combat.states[0].movementSpent).toBeCloseTo(
    result.receipt.costFeet + down.receipt.costFeet,
    8
  );
});

test('exhausted players retain Drop and cannot forge a wall on an empty floor', async () => {
  const { library, characterId, scene } = fixture();
  const before = JSON.parse(JSON.stringify(scene));
  await expect(
    executePlayerCommand(scene, library, {
      ...ascend,
      payload: { surface: { ...ascend.payload.surface, point: { x: 2, y: 2, z: 4.5 } } },
    })
  ).rejects.toMatchObject({ code: 'climb-unavailable' });
  expect(scene).toEqual(before);
  const climbed = await executePlayerCommand(scene, library, ascend);
  climbed.scene.combat.states[0].movementSpent = 30;
  const state = playerGameplayState(climbed.scene, library, [characterId]);
  expect(state.ownedTokens[0].availability['surface.climb'].allowed).toBe(false);
  expect(state.ownedTokens[0].availability['flight.drop'].allowed).toBe(true);
  expect(state.ownedTokens[0].availability['condition.set']).toMatchObject({
    allowed: false,
    code: 'condition-pose',
  });
  await expect(
    executePlayerCommand(
      climbed.scene,
      library,
      {
        kind: 'condition.set',
        tokenId: 'token-1',
        observerTokenId: 'token-1',
        payload: { condition: 'prone', active: true },
      },
      { ownedIds: [characterId] }
    )
  ).rejects.toMatchObject({ code: 'condition-pose' });
  expect(library.get(characterId).conditions).toEqual([]);
});
