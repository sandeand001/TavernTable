import {
  executePlayerCommand,
  playerCommandReceipt,
} from '../../../src/campaigns/ServerGameplay.js';
import { validatePlayerCommandAcknowledgement } from '../../../src/campaigns/PlayerPublicProtocol.js';
import { CharacterLibrary } from '../../../src/entities/characters/CharacterLibrary.js';
import CombatSession from '../../../src/entities/characters/CombatSession.js';
import { linkTokenCharacter } from '../../../src/entities/creatures/TokenMovement.js';
import { encodeScene, decodeScene } from '../../../src/campaigns/CampaignScene.js';
import CampaignWorld from '../../../src/campaigns/CampaignWorld.js';
import { sceneState } from '../../helpers/sceneState.js';

function fixture(mode, burrowSpeed = 10) {
  localStorage.clear();
  const library = new CharacterLibrary({ ruleset: '2014', catalog: [], storage: localStorage });
  const characterId = library.create('Medium actor');
  library.edit(characterId, { swimSpeed: 10, burrowSpeed });
  const initial = sceneState({ characterId, name: 'Medium actor' });
  initial.version = 2;
  initial.movementRules = { version: 1, walking: 'physical' };
  initial.terrain.heights = Array.from({ length: 5 }, () => Array(5).fill(0));
  initial.terrain.geometry = { version: 1, volumes: [] };
  initial.terrain.movementMedia = {
    version: 1,
    regions: [
      {
        id: 'medium',
        kind: mode === 'swim' ? 'water' : 'diggable',
        bounds: {
          min: { x: 0, y: mode === 'swim' ? 0 : -10, z: 0 },
          max: { x: 25, y: mode === 'swim' ? 20 : 0, z: 25 },
        },
      },
    ],
  };
  const actor = {
    id: 'token-1',
    world: initial.creatures[0].pose.world,
    movementSettings: initial.creatures[0].movement,
  };
  linkTokenCharacter(actor, library, characterId);
  const combat = new CombatSession({ library, hasToken: (token) => token === actor });
  combat.startTurn(actor);
  initial.combat = combat.snapshot();
  return { library, scene: CampaignWorld.fromScene(initial, { ruleset: '2014', library }).save() };
}

test('canonical swimming saves exact positions, uses one ledger and rejects invalid destinations', async () => {
  const { library, scene } = fixture('swim');
  const entered = await executePlayerCommand(scene, library, {
    kind: 'medium.enter',
    tokenId: 'token-1',
    commandId: 'enter-water',
    payload: { mode: 'swim' },
  });
  expect(entered.receipt.costFeet).toBe(0);
  expect(() =>
    validatePlayerCommandAcknowledgement({
      version: 1,
      campaignId: 'campaign-1',
      actorId: 'player-1',
      commandId: 'enter-water',
      outcome: 'applied',
      applied: { sceneRevision: 1, charactersRevision: 1 },
      receipt: playerCommandReceipt(entered, scene, library),
    })
  ).not.toThrow();
  expect(entered.scene.creatures[0].pose).toEqual({
    kind: 'swim',
    world: { x: 1.5, y: 0, z: 1.5 },
  });
  const moved = await executePlayerCommand(entered.scene, library, {
    kind: 'medium.move',
    tokenId: 'token-1',
    commandId: 'move-water',
    payload: { point: { x: 2.5, y: 0, z: 1.5 } },
  });
  expect(moved.receipt.costFeet).toBeCloseTo(5, 8);
  expect(() =>
    validatePlayerCommandAcknowledgement({
      version: 1,
      campaignId: 'campaign-1',
      actorId: 'player-1',
      commandId: 'move-water',
      outcome: 'applied',
      applied: { sceneRevision: 2, charactersRevision: 1 },
      receipt: playerCommandReceipt(moved, entered.scene, library),
    })
  ).not.toThrow();
  expect(moved.scene.combat.states[0].movementSpent).toBeCloseTo(5, 8);
  const raised = await executePlayerCommand(moved.scene, library, {
    kind: 'medium.depth',
    tokenId: 'token-1',
    commandId: 'raise-water',
    payload: { feet: 5 },
  });
  expect(raised.receipt.costFeet).toBeCloseTo(5, 8);
  expect(raised.scene.creatures[0].pose.world.y).toBe(1);
  expect(raised.scene.combat.states[0].movementSpent).toBeCloseTo(10, 8);
  const context = { ruleset: '2014', library };
  expect(decodeScene(encodeScene(raised.scene, context), context)).toEqual(raised.scene);
  const before = JSON.parse(JSON.stringify(raised.scene));
  await expect(
    executePlayerCommand(raised.scene, library, {
      kind: 'medium.move',
      tokenId: 'token-1',
      commandId: 'invalid-water',
      payload: { point: { x: 2.5, y: 100, z: 1.5 } },
    })
  ).rejects.toMatchObject({ code: 'medium-unavailable' });
  expect(raised.scene).toEqual(before);
});

test('canonical burrowing pays entry, travel and exit without changing earth or walls', async () => {
  const { library, scene } = fixture('burrow');
  const terrain = JSON.parse(JSON.stringify(scene.maps[0].terrain));
  const entered = await executePlayerCommand(scene, library, {
    kind: 'medium.enter',
    tokenId: 'token-1',
    commandId: 'enter-earth',
    payload: { mode: 'burrow' },
  });
  const height = -entered.scene.creatures[0].pose.world.y * 5;
  expect(() =>
    validatePlayerCommandAcknowledgement({
      version: 1,
      campaignId: 'campaign-1',
      actorId: 'player-1',
      commandId: 'enter-earth',
      outcome: 'applied',
      applied: { sceneRevision: 1, charactersRevision: 1 },
      receipt: playerCommandReceipt(entered, scene, library),
    })
  ).not.toThrow();
  expect(entered.receipt.costFeet).toBeCloseTo(height, 8);
  const moved = await executePlayerCommand(entered.scene, library, {
    kind: 'medium.move',
    tokenId: 'token-1',
    commandId: 'move-earth',
    payload: { point: { ...entered.scene.creatures[0].pose.world, x: 2.5 } },
  });
  expect(moved.receipt.costFeet).toBeCloseTo(5, 8);
  const exited = await executePlayerCommand(moved.scene, library, {
    kind: 'medium.exit',
    tokenId: 'token-1',
    commandId: 'exit-earth',
    payload: {},
  });
  expect(exited.scene.creatures[0].pose).toEqual({
    kind: 'ground',
    world: { x: 2.5, y: 0, z: 1.5 },
  });
  expect(exited.scene.combat.states[0].movementSpent).toBeCloseTo(5 + 2 * height, 8);
  expect(exited.scene.maps[0].terrain).toEqual(terrain);
});

test('a bonus cannot invent a missing burrowing ability', async () => {
  const { library, scene } = fixture('burrow', 0);
  library.edit(scene.creatures[0].characterId, { movementModifiers: { speedBonusFeet: 10 } });
  await expect(
    executePlayerCommand(scene, library, {
      kind: 'medium.enter',
      tokenId: 'token-1',
      commandId: 'missing-burrow',
      payload: { mode: 'burrow' },
    })
  ).rejects.toMatchObject({ code: 'medium-unavailable' });
  expect(scene.creatures[0].pose.kind).toBe('ground');
});
