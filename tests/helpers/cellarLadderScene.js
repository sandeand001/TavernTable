import { sceneState } from './sceneState.js';
import { TerrainEngine } from '../../src/terrain/TerrainEngine.js';
import { reconcileBuildingScene } from '../../src/campaigns/BuildingAssembly.js';

export function createCellarLadderScene({ ruleset = '2014', characters = [] } = {}) {
  const terrain = new TerrainEngine(5, 5);
  terrain.placeStructure({
    id: 'cellar',
    kind: 'cellar',
    xFeet: 12.5,
    zFeet: 12.5,
    lengthFeet: 20,
    widthFeet: 20,
    heightFeet: 10,
    building: { access: { kind: 'ladder', structureId: null, xFeet: 0, zFeet: 0 } },
  });
  const scene = sceneState({
    ruleset,
    characterId: characters[0]?.id ?? null,
    name: characters[0]?.name ?? 'Rook',
  });
  scene.version = 2;
  scene.terrain = { ...scene.terrain, ...terrain.save() };
  scene.movementRules = { version: 1, walking: 'physical' };
  const prepared = reconcileBuildingScene(scene, {
    ruleset,
    library: {
      ruleset,
      list: () => characters,
      get: (id) => characters.find((character) => character.id === id),
    },
  });
  const ladder = prepared.connections.find(({ kind }) => kind === 'ladder');
  const end = ladder.ends[0];
  const map = prepared.maps.find(({ id }) => id === end.mapId);
  const world = Object.fromEntries(
    ['x', 'y', 'z'].map((axis) => [axis, (end.positionFeet[axis] * map.grid.tileWorldSize) / 5])
  );
  Object.assign(prepared.creatures[0], {
    mapId: map.id,
    gridX: Math.floor(world.x / map.grid.tileWorldSize),
    gridY: Math.floor(world.z / map.grid.tileWorldSize),
    pose: { kind: 'ground', world },
  });
  prepared.view.mapId = map.id;
  prepared.view.focusTokenId = prepared.creatures[0].id;
  prepared.view.camera.target = { ...world };
  return prepared;
}
