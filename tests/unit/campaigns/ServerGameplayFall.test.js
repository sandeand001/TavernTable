import { executePlayerCommand } from '../../../src/campaigns/ServerGameplay.js';
import { CharacterLibrary } from '../../../src/entities/characters/CharacterLibrary.js';
import CombatSession from '../../../src/entities/characters/CombatSession.js';
import { linkTokenCharacter } from '../../../src/entities/creatures/TokenMovement.js';
import CampaignWorld from '../../../src/campaigns/CampaignWorld.js';
import { prepareDungeonInteriorScene } from '../../../src/campaigns/InteriorDungeonAssembly.js';
import { TerrainEngine } from '../../../src/terrain/TerrainEngine.js';
import { sceneState } from '../../helpers/sceneState.js';
import revised from '../../../assets/data/resources/srd-2024-5.2.1-seed.1.json';

test('a grounded Physical ledge fall requires a deliberate choice and charges only the exit walk', async () => {
  localStorage.clear();
  const library = new CharacterLibrary({
    ruleset: '2024',
    catalog: revised.entries,
    classes: revised.classes,
    storage: localStorage,
  });
  const characterId = await library.create('Ledge scout');
  library.flush = jest.fn(async () => {});
  await library.edit(characterId, { hp: { max: 30, current: 30 } });
  const initial = sceneState({ ruleset: '2024', characterId, name: 'Ledge scout' });
  const engine = new TerrainEngine(5, 5);
  engine.geometry.addSolid({
    id: 'raised-walk',
    bounds: { min: { x: 5, y: 0, z: 5 }, max: { x: 15, y: 15, z: 15 } },
  });
  initial.version = 2;
  initial.terrain.heights = engine.save().heights;
  initial.terrain.geometry = engine.geometry.save();
  const actor = initial.creatures[0];
  Object.assign(actor, {
    gridX: 2,
    gridY: 2,
    pose: { kind: 'ground', surfaceId: 'raised-walk', world: { x: 2.5, y: 3, z: 2.5 } },
  });
  const world = CampaignWorld.fromScene(initial, { ruleset: '2024', library });
  world.setWalkingMetric('physical');
  const scene = world.save();
  const command = {
    kind: 'move',
    tokenId: actor.id,
    commandId: 'walk-off-ledge',
    payload: {
      target: {
        mapId: scene.view.mapId,
        gridX: 3,
        gridY: 2,
        surface: { id: 'terrain', x: 18.75, y: 0, z: 12.5 },
      },
    },
  };
  const dice = { roll: jest.fn().mockResolvedValue({ expression: '1d6', total: 4 }) };
  await expect(executePlayerCommand(scene, library, command, { dice })).rejects.toThrow(
    /separate climb or fall/i
  );
  expect(dice.roll).not.toHaveBeenCalled();
  expect(library.get(characterId).hp.current).toBe(30);
  const result = await executePlayerCommand(
    scene,
    library,
    { ...command, payload: { ...command.payload, fallFromEdge: true } },
    { dice }
  );
  const { motion, costFeet } = result.receipt;
  const exit = motion.route.at(-2).pose.world;
  const landing = motion.route.at(-1).pose.world;
  expect(motion).toMatchObject({ kind: 'fall', stepOff: true });
  expect(exit.y).toBe(3);
  expect(landing.y).toBe(0);
  expect(Math.hypot(landing.x - exit.x, landing.z - exit.z) * 5).toBeLessThan(1e-8);
  expect(costFeet).toBeCloseTo((exit.x - actor.pose.world.x) * 5, 8);
  expect(dice.roll).toHaveBeenCalledTimes(1);
  expect(library.get(characterId).hp.current).toBe(26);
  expect(library.get(characterId).conditions).toContain('prone');
});

test('a cocked falling-damage die leaves the creature and Slow Fall reaction unchanged', async () => {
  localStorage.clear();
  const library = new CharacterLibrary({
    ruleset: '2024',
    catalog: revised.entries,
    classes: revised.classes,
    storage: localStorage,
  });

  const characterId = await library.create('Falling monk');
  await library.edit(characterId, {
    classId: 'monk',
    level: 4,
    hp: { max: 40, current: 40 },
    fallTraits: { flySpeed: 60, hover: true },
  });
  const scene = sceneState({ ruleset: '2024', characterId, name: 'Falling monk' });
  scene.terrain.heights = Array.from({ length: 5 }, () => Array(5).fill(0));
  scene.creatures[0].pose = { kind: 'flight', world: { x: 1.5, y: 4, z: 1.5 } };
  const actor = {
    id: 'token-1',
    world: { ...scene.creatures[0].pose.world },
    movementSettings: { mode: 'walk', type: 'default' },
    flightActive: true,
  };
  linkTokenCharacter(actor, library, characterId);
  const combat = new CombatSession({ library, hasToken: (token) => token === actor });
  await combat.startTurn(actor);
  scene.combat = combat.snapshot();
  const originalScene = JSON.parse(JSON.stringify(scene));
  const originalCharacter = JSON.parse(JSON.stringify(library.get(characterId)));
  const dice = {
    roll: jest.fn().mockResolvedValue({
      rerollRequired: true,
      cancelled: true,
      physics: [{ cocked: true }],
    }),
  };
  const result = await executePlayerCommand(
    scene,
    library,
    {
      kind: 'flight.drop',
      tokenId: actor.id,
      commandId: 'fall-command',
      payload: { useSlowFall: true, diceColor: 'amber' },
    },
    { dice }
  );
  expect(result.scene).toEqual(originalScene);
  expect(library.get(characterId)).toEqual(originalCharacter);
  expect(result.receipt).toMatchObject({
    type: 'flight.drop',
    tokenId: actor.id,
    rerollRequired: true,
    roll: { cancelled: true, mapId: 'map-main' },
  });
  expect(dice.roll).toHaveBeenCalledWith(
    expect.objectContaining({ expression: '2d6', diceColor: 'amber' }),
    expect.objectContaining({
      metrics: { cols: 5, rows: 5, tileSize: 1 },
      groundHeights: scene.terrain.heights,
    })
  );
});

test('a cocked fall does not expose a foreign landing map before the creature arrives', async () => {
  localStorage.clear();
  const library = new CharacterLibrary({
    ruleset: '2024',
    catalog: revised.entries,
    classes: revised.classes,
    storage: localStorage,
  });
  const characterId = await library.create('Falling scout');
  await library.edit(characterId, { fallTraits: { flySpeed: 60, hover: true } });
  const initial = sceneState({ ruleset: '2024', characterId, name: 'Falling scout' });
  initial.terrain.heights = Array.from({ length: 5 }, () => Array(5).fill(0));
  initial.creatures[0].pose = { kind: 'flight', world: { x: 1.5, y: 4, z: 1.5 } };
  const world = CampaignWorld.fromScene(initial, { ruleset: '2024', library });
  world.addMap({
    id: 'hidden-landing',
    name: 'Foreign floor',
    originFeet: { x: 0, y: 10, z: 0 },
    quarterTurns: 0,
    base: 'floor',
    grid: initial.grid,
    terrain: { ...initial.terrain, geometry: { version: 1, volumes: [] } },
  });
  const scene = world.save();
  const result = await executePlayerCommand(
    scene,
    library,
    {
      kind: 'flight.drop',
      tokenId: 'token-1',
      commandId: 'fall-command',
      payload: { useSlowFall: false },
    },
    {
      dice: {
        roll: jest.fn().mockResolvedValue({
          rerollRequired: true,
          cancelled: true,
          physics: [{ cocked: true }],
        }),
      },
    }
  );
  expect(result.scene).toEqual(scene);
  expect(result.receipt).toMatchObject({ type: 'flight.drop', rerollRequired: true });
  expect(result.receipt.roll).toBeUndefined();
  expect(JSON.stringify(result.receipt)).not.toContain('hidden-landing');
});

test('a cocked shaft fall leaves the original floor and character unchanged without exposing the destination', async () => {
  localStorage.clear();
  const library = new CharacterLibrary({
    ruleset: '2024',
    catalog: revised.entries,
    classes: revised.classes,
    storage: localStorage,
  });
  const characterId = await library.create('Shaft scout');
  await library.edit(characterId, { fallTraits: { flySpeed: 60, hover: true } });
  const initial = sceneState({ ruleset: '2024', characterId, name: 'Shaft scout' });
  initial.terrain.heights = Array.from({ length: 5 }, () => Array(5).fill(0));
  const context = { ruleset: '2024', library };
  const empty = CampaignWorld.fromScene(initial, context).save();
  const creature = empty.creatures.pop();
  const plan = {
    version: 1,
    floors: [
      { id: 'lower', elevationFeet: 0 },
      { id: 'upper', elevationFeet: 10 },
    ],
    areas: ['lower', 'upper'].map((floorId) => ({
      id: floorId,
      floorId,
      xFeet: 0,
      zFeet: 0,
      widthFeet: 15,
      depthFeet: 15,
    })),
    connections: [
      {
        id: 'shaft',
        kind: 'rope',
        ends: ['lower', 'upper'].map((areaId) => ({ areaId, xFeet: 5, zFeet: 5 })),
      },
    ],
  };
  const prepared = prepareDungeonInteriorScene(empty, context, plan, {
    mapId: 'map-main',
    seed: 1,
  });
  const upperId = prepared.areas[1].mapId;
  const upper = prepared.scene.maps.find(({ id }) => id === upperId);
  const hole = upper.terrain.geometry.volumes.find(({ throughTerrain }) => throughTerrain);
  Object.assign(creature, {
    mapId: upperId,
    gridX: 1,
    gridY: 1,
    pose: {
      kind: 'flight',
      world: {
        x: (hole.bounds.min.x + hole.bounds.max.x) / 10,
        y: 1,
        z: (hole.bounds.min.z + hole.bounds.max.z) / 10,
      },
    },
  });
  prepared.scene.creatures.push(creature);
  const before = JSON.parse(JSON.stringify(prepared.scene));
  const character = JSON.parse(JSON.stringify(library.get(characterId)));
  const dice = {
    roll: jest.fn().mockResolvedValue({
      rerollRequired: true,
      cancelled: true,
      physics: [{ cocked: true }],
    }),
  };
  const result = await executePlayerCommand(
    prepared.scene,
    library,
    {
      kind: 'flight.drop',
      tokenId: creature.id,
      commandId: 'shaft-fall',
      payload: { useSlowFall: false },
    },
    { dice }
  );
  expect(result.scene).toEqual(before);
  expect(library.get(characterId)).toEqual(character);
  expect(result.receipt).toMatchObject({ type: 'flight.drop', rerollRequired: true });
  expect(result.receipt.roll).toBeUndefined();
  expect(JSON.stringify(result.receipt)).not.toContain('map-main');
  expect(dice.roll).toHaveBeenCalledWith(
    expect.objectContaining({ expression: '1d6' }),
    expect.objectContaining({ metrics: { cols: 3, rows: 3, tileSize: 1 } })
  );
});
