import {
  executePlayerCommand,
  playerGameplayState,
} from '../../../src/campaigns/ServerGameplay.js';
import { CharacterLibrary } from '../../../src/entities/characters/CharacterLibrary.js';
import CombatSession from '../../../src/entities/characters/CombatSession.js';
import { linkTokenCharacter } from '../../../src/entities/creatures/TokenMovement.js';
import { sceneState } from '../../helpers/sceneState.js';

function rollingDice(natural) {
  return {
    roll: jest.fn(async ({ expression, label, mode }) => {
      const total = natural + Number(expression.slice(4));
      return {
        expression,
        label,
        mode,
        values: [natural],
        total,
        physical: false,
        text: `${label}: ${expression} [${natural}] = ${total}`,
        summary: { label, total, naturalD20: natural, breakdown: `${expression} = ${total}` },
      };
    }),
  };
}

function command(kind, payload = {}) {
  return { kind, tokenId: 'token-1', commandId: `${kind}-command`, payload };
}

function combatTable() {
  localStorage.clear();
  const library = new CharacterLibrary({ ruleset: '2014', catalog: [], storage: localStorage });
  library.flush = () => Promise.resolve();
  const heroId = library.create('Hero');
  library.edit(heroId, { initiativeBonus: 3 });
  const goblinId = library.create('Goblin', { characterKind: 'npc' });
  const scene = sceneState({ characterId: heroId, name: 'Hero' });
  scene.creatures.push({
    ...JSON.parse(JSON.stringify(scene.creatures[0])),
    id: 'token-2',
    instanceNumber: 2,
    characterId: goblinId,
    name: 'Goblin',
    gridX: 3,
    pose: { kind: 'ground', world: { x: 3.5, y: 0, z: 1.5 } },
  });
  scene.tokenCounters = { nextId: 2, types: [[scene.creatures[0].type, 2]] };
  const actors = scene.creatures.map((creature) => {
    const actor = {
      id: creature.id,
      world: { ...creature.pose.world },
      movementSettings: { mode: 'walk', type: 'default' },
      flightActive: false,
    };
    linkTokenCharacter(actor, library, creature.characterId);
    return actor;
  });
  const combat = new CombatSession({ library, hasToken: (token) => actors.includes(token) });
  combat.startCombat(actors);
  combat.setInitiative(actors[1], 12);
  scene.combat = combat.snapshot();
  return { library, scene, heroId };
}

test('a player initiative roll derives its modifier on the host, counts once and begins the completed order', async () => {
  const { library, scene, heroId } = combatTable();
  const dice = rollingDice(14);
  const rolled = await executePlayerCommand(
    scene,
    library,
    command('initiative.roll', { mode: 'normal' }),
    { dice }
  );
  expect(dice.roll).toHaveBeenCalledWith(
    expect.objectContaining({ expression: '1d20+3', label: 'Hero: Initiative', mode: 'normal' }),
    expect.any(Object)
  );
  expect(rolled.receipt).toMatchObject({
    type: 'initiative.roll',
    tokenId: 'token-1',
    roll: { total: 17 },
  });
  expect(rolled.scene.combat).toMatchObject({
    active: true,
    activeTokenId: 'token-1',
    tracker: {
      phase: 'turns',
      round: 1,
      cursorTokenId: 'token-1',
      entries: [
        { tokenId: 'token-1', initiative: 17, modifier: 3 },
        { tokenId: 'token-2', initiative: 12, modifier: 0 },
      ],
    },
  });
  const again = await executePlayerCommand(
    rolled.scene,
    library,
    command('initiative.roll', { mode: 'normal' }),
    { dice: rollingDice(1) }
  );
  expect(again.scene.combat.tracker).toEqual(rolled.scene.combat.tracker);
  expect(
    again.scene.combat.histories.find(({ characterId }) => characterId === heroId).entries
  ).toHaveLength(2);
});

test('ending a player turn starts the next combatant and players see only visible order names', async () => {
  const { library, scene, heroId } = combatTable();
  const rolled = await executePlayerCommand(
    scene,
    library,
    command('initiative.roll', { mode: 'normal' }),
    { dice: rollingDice(14) }
  );
  const ended = await executePlayerCommand(rolled.scene, library, command('turn.end'), {
    dice: rollingDice(1),
  });
  expect(ended.scene.combat).toMatchObject({
    activeTokenId: 'token-2',
    tracker: { round: 1, cursorTokenId: 'token-2' },
  });
  const view = (tokenIds) =>
    playerGameplayState(ended.scene, library, [heroId], new Map(), {
      visibleIds: new Set(['token-1']),
      observerSight: { tokenId: 'token-1', tokenIds: new Set(tokenIds), connectedActors: [] },
    });
  expect(view(['token-1']).tracker).toEqual({
    phase: 'turns',
    round: 1,
    entries: [{ tokenId: 'token-1', name: 'Hero', own: true }],
  });
  expect(view(['token-1', 'token-2']).tracker.entries).toEqual([
    { tokenId: 'token-1', name: 'Hero', own: true },
    { tokenId: 'token-2', name: 'Goblin', current: true },
  ]);
  expect(view(['token-1']).ownedTokens[0].availability['initiative.roll']).toEqual({
    allowed: true,
    code: 'allowed',
  });
});
