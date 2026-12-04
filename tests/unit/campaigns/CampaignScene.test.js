import { encodeScene, decodeScene } from '../../../src/campaigns/CampaignScene.js';
import { CharacterLibrary } from '../../../src/entities/characters/CharacterLibrary.js';
import { sceneState } from '../../helpers/sceneState.js';

test('scene data roundtrips names, terrain and linked identities while rejecting another edition or missing character', () => {
  localStorage.clear();
  const library = new CharacterLibrary({ catalog: [], ruleset: '2014', storage: localStorage });
  const id = library.create('Rook');
  const scene = sceneState({ characterId: id });
  const context = { ruleset: '2014', library };
  expect(decodeScene(encodeScene(scene, context), context)).toEqual(scene);
  expect(() => decodeScene(JSON.stringify(scene), { ruleset: '2024', library })).toThrow('ruleset');
  const missing = sceneState({ characterId: 'missing-character' });
  expect(() => encodeScene(missing, context)).toThrow('character');
  const corrupt = sceneState({ characterId: id });
  corrupt.camera.zoom = NaN;
  expect(() => encodeScene(corrupt, context)).toThrow('camera');
});

test('two canonical tokens cannot share one saved character sheet', () => {
  localStorage.clear();
  const library = new CharacterLibrary({ catalog: [], ruleset: '2014', storage: localStorage });
  const id = library.create('Guard', { characterKind: 'npc', tokenAppearance: 'knight' });
  const scene = sceneState({ characterId: id, name: 'Guard' });
  scene.creatures.push({
    ...scene.creatures[0],
    id: 'token-2',
    instanceNumber: 2,
    gridX: 3,
    gridY: 3,
    pose: { kind: 'ground', world: { x: 3.5, y: 0, z: 3.5 } },
  });
  scene.tokenCounters.nextId = 2;
  scene.tokenCounters.types[0][1] = 2;
  expect(() => encodeScene(scene, { ruleset: '2014', library })).toThrow(
    /duplicate character placement/
  );
});

test('flight poses roundtrip at their absolute altitude and cannot be restored inside terrain', () => {
  localStorage.clear();
  const library = new CharacterLibrary({ catalog: [], ruleset: '2014', storage: localStorage });
  const id = library.create('Rook');
  library.edit(id, { fallTraits: { flySpeed: 60 } });
  const scene = sceneState({ characterId: id });
  scene.creatures[0].pose = { kind: 'flight', world: { x: 1.5, y: 3, z: 1.5 } };
  const context = { ruleset: '2014', library };
  expect(decodeScene(encodeScene(scene, context), context).creatures[0].pose).toEqual(
    scene.creatures[0].pose
  );
  scene.creatures[0].pose.world.y = 0;
  expect(() => encodeScene(scene, context)).toThrow('flight altitude');
});

test('formation offsets survive scene serialization and reject invalid positions', () => {
  localStorage.clear();
  const library = new CharacterLibrary({ catalog: [], ruleset: '2014', storage: localStorage });
  const scene = sceneState();
  const context = { ruleset: '2014', library };
  const formation = {
    type: 'plant',
    modelKey: 'source-cave-stalagmite',
    gridX: 1,
    gridY: 1,
    persistedScale: { x: 0.4, y: 1, z: 0.4 },
    gridOffsetX: 0.12,
    gridOffsetY: -0.2,
  };
  scene.terrain.placeables.push(formation);
  expect(decodeScene(encodeScene(scene, context), context).terrain.placeables).toContainEqual(
    formation
  );
  formation.gridOffsetX = 0.6;
  expect(() => encodeScene(scene, context)).toThrow('placeable references');
  formation.gridOffsetX = 0;
  delete formation.gridOffsetY;
  expect(() => encodeScene(scene, context)).toThrow('placeable references');
});

test('scenery visibility metadata roundtrips and rejects duplicate or malformed model bounds', () => {
  const library = new CharacterLibrary({ catalog: [], ruleset: '2014', storage: localStorage });
  const context = { ruleset: '2014', library };
  const scene = sceneState();
  const model = {
    modelKey: 'fixture-prop',
    supportMinY: -1,
    bounds: { min: { x: -1, y: -1, z: -1 }, max: { x: 1, y: 1, z: 1 } },
  };
  scene.terrain.placeables.push({
    type: 'rock',
    modelKey: 'fixture-prop',
    gridX: 1,
    gridY: 1,
    persistedScale: { x: 1, y: 1, z: 1 },
  });
  scene.terrain.sightBounds = [{ min: { x: 1, y: 0, z: 1 }, max: { x: 2, y: 2, z: 2 } }];
  scene.terrain.sceneryVisibility = { version: 2, models: [model], sightOwners: [0] };
  expect(decodeScene(encodeScene(scene, context), context).terrain.sceneryVisibility).toEqual(
    scene.terrain.sceneryVisibility
  );
  scene.terrain.sceneryVisibility.models.push({ ...model });
  expect(() => encodeScene(scene, context)).toThrow('scenery visibility');
  scene.terrain.sceneryVisibility.models.pop();
  model.bounds.max.x = -2;
  expect(() => encodeScene(scene, context)).toThrow('scenery visibility');
  model.bounds.max.x = 1;
  expect(() => encodeScene(scene, context)).not.toThrow();
  scene.terrain.sceneryVisibility.version = 1;
  expect(() => encodeScene(scene, context)).toThrow('scenery visibility');
  scene.terrain.sceneryVisibility.version = 2;
  scene.terrain.sceneryVisibility.sightOwners = [1];
  expect(() => encodeScene(scene, context)).toThrow('scenery visibility');
  delete scene.terrain.sceneryVisibility;
  expect(() => encodeScene(scene, context)).not.toThrow();
});
