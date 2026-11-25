import { prepareSharedDoorScene } from '../../../src/campaigns/CampaignDoorActions.js';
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
