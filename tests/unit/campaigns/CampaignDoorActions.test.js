import {
  changeCampaignDoor,
  prepareSharedDoorScene,
} from '../../../src/campaigns/CampaignDoorActions.js';
import CampaignWorld from '../../../src/campaigns/CampaignWorld.js';
import { CharacterLibrary } from '../../../src/entities/characters/CharacterLibrary.js';
import { prepareDungeonInteriorScene } from '../../../src/campaigns/InteriorDungeonAssembly.js';
import { reconcileCampaignScene } from '../../../src/campaigns/SceneWorld.js';
import { sceneState } from '../../helpers/sceneState.js';
import {
  createConnectedTravelBoard,
  disposeConnectedTravelBoard,
} from '../../helpers/connectedTravelBoard.js';

test('a shared door update preserves the local camera, creature positions and combat ledger', async () => {
  const gm = await createConnectedTravelBoard();
  try {
    const before = gm.campaignWorld.save();
    const incoming = JSON.parse(JSON.stringify(before));
    incoming.connections[0].open = false;
    incoming.connections[0].locked = true;
    incoming.view.camera.target.x += 10;
    const merged = prepareSharedDoorScene(gm, incoming);
    expect(merged.view).toEqual(before.view);
    expect(merged.creatures).toEqual(before.creatures);
    expect(merged.combat).toEqual(before.combat);
    expect(merged.maps).toEqual(before.maps);
    expect(merged.connections[0]).toMatchObject({ open: false, locked: true });
    expect(gm.campaignWorld.save()).toEqual(before);
  } finally {
    disposeConnectedTravelBoard(gm);
  }
});

test('a shared update that also moves a creature is rejected instead of overwriting local gameplay', async () => {
  const gm = await createConnectedTravelBoard();
  try {
    const before = gm.campaignWorld.save();
    const incoming = JSON.parse(JSON.stringify(before));
    incoming.creatures[0].pose.world.x += 1;
    expect(() => prepareSharedDoorScene(gm, incoming)).toThrow(/board changed/i);
    expect(gm.campaignWorld.save()).toEqual(before);
  } finally {
    disposeConnectedTravelBoard(gm);
  }
});

test('shared logical door state updates retain the local view and reject topology changes', () => {
  const scene = {
    version: 3,
    view: { mapId: 'local', camera: { target: { x: 0, y: 0, z: 0 } } },
    creatures: [],
    connections: [],
    logicalPassages: [
      {
        version: 2,
        id: 'door',
        kind: 'door',
        open: false,
        locked: false,
        ends: [
          { mapId: 'local', side: 'east', offsetFeet: 0 },
          { mapId: 'remote', side: 'west', offsetFeet: 0 },
        ],
      },
    ],
  };
  const gm = { campaignWorld: { save: () => JSON.parse(JSON.stringify(scene)) } };
  const incoming = JSON.parse(JSON.stringify(scene));
  incoming.logicalPassages[0].open = true;
  incoming.view.camera.target.x = 10;
  const merged = prepareSharedDoorScene(gm, incoming);
  expect(merged.logicalPassages[0].open).toBe(true);
  expect(merged.view).toEqual(scene.view);
  incoming.logicalPassages[0].ends[0].offsetFeet = 5;
  expect(() => prepareSharedDoorScene(gm, incoming)).toThrow(/board changed/i);
});

test('local and shared planned-room doors refresh markers without rebuilding terrain', async () => {
  localStorage.clear();
  const library = new CharacterLibrary({ ruleset: '2014', catalog: [], storage: localStorage });
  const context = { ruleset: '2014', library };
  const original = sceneState();
  original.creatures = [];
  original.terrain.heights = original.terrain.heights.map((row) => row.map(() => 0));
  const scene = CampaignWorld.fromScene(original, context).save();
  const plan = {
    version: 1,
    floors: [{ id: 'ground', elevationFeet: 0 }],
    areas: [
      { id: 'entry', floorId: 'ground', xFeet: 0, zFeet: 0, widthFeet: 5, depthFeet: 10 },
      { id: 'annex', floorId: 'ground', xFeet: 15, zFeet: 0, widthFeet: 10, depthFeet: 10 },
    ],
    connections: [
      {
        id: 'door',
        kind: 'door',
        ends: [
          { areaId: 'entry', side: 'east', offsetFeet: 0 },
          { areaId: 'annex', side: 'west', offsetFeet: 0 },
        ],
      },
    ],
  };
  const prepared = prepareDungeonInteriorScene(scene, context, plan, {
    mapId: 'map-main',
    seed: 42,
  });
  const gm = await createConnectedTravelBoard({ library, scene: prepared.scene });
  try {
    const door = gm.campaignWorld
      .getLogicalPassages('map-main')
      .find(({ kind }) => kind === 'door');
    gm.campaignWorld.setDoorState(door.id, { open: false });
    const refresh = jest.fn();
    gm.terrainRebuilder = { refreshLogicalPassageMarkers: refresh, request: jest.fn() };
    library.flush = jest.fn(async () => {});
    library.saveScene = jest.fn(async (capture) => capture(library));
    await changeCampaignDoor(gm, door.id, { open: true });
    expect(refresh).toHaveBeenCalledTimes(1);
    const shared = gm.campaignWorld.save();
    shared.logicalPassages.find(({ id }) => id === door.id).open = false;
    await reconcileCampaignScene(gm, shared, library, gm.characterServices.combat);
    expect(refresh).toHaveBeenCalledTimes(2);
    expect(gm.terrainRebuilder.request).not.toHaveBeenCalled();
  } finally {
    disposeConnectedTravelBoard(gm);
  }
});
