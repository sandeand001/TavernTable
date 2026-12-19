import { executePlayerCommand } from '../../../src/campaigns/ServerGameplay.js';
import { CharacterLibrary } from '../../../src/entities/characters/CharacterLibrary.js';
import { encodeScene, decodeScene } from '../../../src/campaigns/CampaignScene.js';
import CampaignWorld from '../../../src/campaigns/CampaignWorld.js';
import { sceneState } from '../../helpers/sceneState.js';
import CombatSession from '../../../src/entities/characters/CombatSession.js';
import { linkTokenCharacter } from '../../../src/entities/creatures/TokenMovement.js';

function fixture({ ceiling, prone = false, squeezing = false, type }) {
  localStorage.clear();
  const library = new CharacterLibrary({ ruleset: '2014', catalog: [], storage: localStorage });
  const characterId = library.create('Posture actor');
  if (prone) library.edit(characterId, { conditions: ['prone'] });
  const initial = sceneState({ characterId, name: 'Posture actor' });
  if (type) {
    initial.creatures[0].type = type;
    initial.tokenCounters.types = [[type, 1]];
  }
  initial.version = 2;
  initial.movementRules = { version: 1, walking: 'physical' };
  initial.terrain.heights = Array.from({ length: 5 }, () => Array(5).fill(0));
  initial.terrain.geometry = {
    version: 1,
    volumes: [
      {
        id: 'low-roof',
        operation: 'add',
        bounds: { min: { x: 5, y: ceiling, z: 5 }, max: { x: 10, y: ceiling + 1, z: 10 } },
      },
    ],
  };
  if (squeezing) initial.creatures[0].movement.squeezing = true;
  const world = CampaignWorld.fromScene(initial, { ruleset: '2014', library });
  return { library, characterId, scene: world.save() };
}

test.each([
  ['2014', false, 10],
  ['2024', false, 10],
  ['2024', true, 5],
])(
  '%s flight elevation uses posture/terrain price without changing its five-foot distance',
  async (ruleset, ignore, cost) => {
    localStorage.clear();
    const library = new CharacterLibrary({ ruleset, catalog: [], storage: localStorage });
    const id = library.create('Airborne actor');
    library.edit(id, {
      fallTraits: { flySpeed: 40 },
      movementModifiers: { ignoreNonmagicalDifficultTerrain: ignore },
    });
    const initial = sceneState({ ruleset, characterId: id, name: 'Airborne actor' });
    initial.movementRules = { version: 1, walking: 'physical' };
    initial.terrain.heights = Array.from({ length: 5 }, () => Array(5).fill(0));
    initial.creatures[0].movement.squeezing = true;
    initial.creatures[0].pose = { kind: 'flight', world: { x: 1.5, y: 2, z: 1.5 } };
    const actor = {
      id: 'token-1',
      world: initial.creatures[0].pose.world,
      movementSettings: initial.creatures[0].movement,
      flightActive: true,
    };
    linkTokenCharacter(actor, library, id);
    const combat = new CombatSession({ library, hasToken: (token) => token === actor });
    combat.startTurn(actor);
    initial.combat = combat.snapshot();
    const scene = CampaignWorld.fromScene(initial, { ruleset, library }).save();
    const raised = await executePlayerCommand(scene, library, {
      kind: 'flight.raise',
      tokenId: 'token-1',
      commandId: 'priced-vertical-flight',
      payload: { feet: 5 },
    });
    expect(raised.receipt.costFeet).toBeCloseTo(cost, 8);
    expect(raised.scene.creatures[0].pose.world.y).toBe(3);
    expect(raised.scene.combat.states[0].movementSpent).toBeCloseTo(cost, 8);
  }
);

test('the host preserves saved squeezing and refuses unsafe release without changing state', async () => {
  const { library, scene } = fixture({ ceiling: 3.3, squeezing: true });
  const context = { ruleset: '2014', library };
  expect(decodeScene(encodeScene(scene, context), context).creatures[0].movement.squeezing).toBe(
    true
  );
  const before = JSON.parse(JSON.stringify(scene));
  await expect(
    executePlayerCommand(scene, library, {
      kind: 'movement.settings',
      tokenId: 'token-1',
      commandId: 'unsafe-release',
      payload: { squeezing: false },
    })
  ).rejects.toMatchObject({ code: 'posture-unavailable' });
  expect(scene).toEqual(before);
});

test('the host refuses standing beneath a low ceiling before changing Prone or movement', async () => {
  const { library, characterId, scene } = fixture({ ceiling: 2, prone: true });
  const before = JSON.parse(JSON.stringify(scene));
  const character = JSON.parse(JSON.stringify(library.get(characterId)));
  await expect(
    executePlayerCommand(
      scene,
      library,
      {
        kind: 'condition.set',
        tokenId: 'token-1',
        observerTokenId: 'token-1',
        payload: { condition: 'prone', active: false },
      },
      { ownedIds: [characterId] }
    )
  ).rejects.toMatchObject({ code: 'stand-unavailable' });
  await expect(
    executePlayerCommand(scene, library, {
      kind: 'stand',
      tokenId: 'token-1',
      commandId: 'unsafe-standing',
      payload: {},
    })
  ).rejects.toMatchObject({ code: 'stand-unavailable' });
  expect(library.get(characterId)).toEqual(character);
  expect(scene).toEqual(before);
});

test('setting Prone must still fit a squeezing sprite whose prone body is taller', async () => {
  const { library, characterId, scene } = fixture({
    ceiling: 4,
    squeezing: true,
    type: 'quaternius-puglin',
  });
  await expect(
    executePlayerCommand(
      scene,
      library,
      {
        kind: 'condition.set',
        observerTokenId: 'token-1',
        tokenId: 'token-1',
        payload: { condition: 'prone', active: true },
      },
      { ownedIds: [characterId] }
    )
  ).rejects.toMatchObject({ code: 'condition-pose' });
  expect(library.get(characterId).conditions).toEqual([]);
});
