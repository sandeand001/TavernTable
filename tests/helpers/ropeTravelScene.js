import CampaignWorld from '../../src/campaigns/CampaignWorld.js';
import { prepareDungeonInteriorScene } from '../../src/campaigns/InteriorDungeonAssembly.js';
import { logicalPassageEndpoint } from '../../src/campaigns/CampaignLogicalPassageTravel.js';
import { sceneState } from './sceneState.js';

export function createRopeTravelScene({
  ruleset = '2014',
  characters = [],
  walking = 'physical',
} = {}) {
  const scene = sceneState({
    ruleset,
    characterId: characters[0]?.id ?? null,
    name: characters[0]?.name ?? 'Rope Scout',
  });
  const [actor] = scene.creatures.splice(0);
  scene.version = 2;
  scene.terrain.heights = scene.terrain.heights.map((row) => row.map(() => 0));
  scene.terrain.geometry = { version: 1, volumes: [] };
  scene.movementRules = { version: 1, walking };
  const context = {
    ruleset,
    library: {
      ruleset,
      list: () => characters,
      get: (id) => characters.find((character) => character.id === id),
    },
  };
  const input = CampaignWorld.fromScene(scene, context).save();
  const prepared = prepareDungeonInteriorScene(
    input,
    context,
    {
      version: 1,
      floors: [
        { id: 'lower', elevationFeet: 0 },
        { id: 'upper', elevationFeet: 10 },
      ],
      areas: ['lower', 'upper'].map((floorId) => ({
        id: floorId,
        name: `${floorId} rope landing`,
        floorId,
        xFeet: 0,
        zFeet: 0,
        widthFeet: 15,
        depthFeet: 15,
      })),
      connections: [
        {
          id: 'rope',
          kind: 'rope',
          ends: ['lower', 'upper'].map((areaId) => ({ areaId, xFeet: 5, zFeet: 5 })),
        },
      ],
    },
    { mapId: 'map-main', seed: 1 }
  ).scene;
  const rope = prepared.logicalPassages.find(({ kind }) => kind === 'rope');
  const end = rope.ends[0];
  const map = prepared.maps.find(({ id }) => id === end.mapId);
  const { world, gridX, gridY } = logicalPassageEndpoint(map, end);
  Object.assign(actor, {
    mapId: map.id,
    gridX,
    gridY,
    pose: { kind: 'ground', world },
  });
  prepared.creatures.push(actor);
  prepared.view.mapId = map.id;
  prepared.view.focusTokenId = actor.id;
  prepared.view.camera.target = { ...world };
  return prepared;
}
