import { TerrainEngine } from '../../src/terrain/TerrainEngine.js';

import { CharacterLibrary } from '../../src/entities/characters/CharacterLibrary.js';

import { sceneState } from './sceneState.js';

function fixture(roof = 'gable', kind = 'building') {
  localStorage.clear();
  const library = new CharacterLibrary({ ruleset: '2014', catalog: [], storage: localStorage });
  const context = { ruleset: '2014', library };
  const engine = new TerrainEngine(25, 25);
  engine.placeStructure({
    id: 'house',
    kind,
    xFeet: 60,
    zFeet: 60,
    heightFeet: 30,
    lengthFeet: 30,
    widthFeet: 25,
    building: { roof },
  });
  const scene = sceneState();
  scene.version = 2;
  scene.grid = { cols: 25, rows: 25, tileWorldSize: 1 };
  scene.terrain.heights = engine.save().heights;
  scene.terrain.geometry = engine.geometry.save();
  scene.creatures = [];
  return { engine, scene, context };
}

export { fixture };
