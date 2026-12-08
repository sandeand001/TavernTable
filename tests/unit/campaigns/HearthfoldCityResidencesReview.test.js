import { TerrainEngine } from '../../../src/terrain/TerrainEngine.js';
import CampaignWorld from '../../../src/campaigns/CampaignWorld.js';
import { encodeScene, decodeScene, validateScene } from '../../../src/campaigns/CampaignScene.js';
import {
  prepareHearthfoldCityResidencesLayout,
  hearthfoldCityResidencePlacements,
} from '../../../src/campaigns/HearthfoldCityResidencesReview.js';
import {
  buildingExteriorDoorLocalPoint,
  buildingLocalToFeet,
} from '../../../src/terrain/BuildingModel.js';
import {
  logicalPassageEndpoint,
  logicalPassageMapEndpoint,
  logicalStairLowerEntry,
} from '../../../src/campaigns/CampaignLogicalPassageTravel.js';
import { logicalDoorwayOccupied } from '../../../src/campaigns/CampaignDoors.js';
import { mappedWindowView } from '../../../src/campaigns/CampaignLogicalPassages.js';
import { localMapSupport } from '../../../src/campaigns/PhysicalMapQueries.js';
import { boundsIntersectSolid } from '../../../src/terrain/ConvexGeometry.js';
import CampaignTraversalPopup from '../../../src/ui/campaigns/CampaignTraversalPopup.js';
import {
  getConnectionTravelOption,
  prepareConnectionTravel,
} from '../../../src/campaigns/CampaignTravel.js';
import { planPhysicalSurfaceMovement } from '../../../src/entities/creatures/movement/physicalSurfaceMovement.js';
import { navigationGeometry } from '../../../src/entities/creatures/movement/surfaceGeometry.js';
import { fixture } from '../../helpers/buildingDesignFixtures.js';

let scene, context;
beforeAll(() => {
  const input = fixture();
  context = input.context;
  input.scene.terrain.geometry = new TerrainEngine(25, 25).geometry.save();
  scene = prepareHearthfoldCityResidencesLayout(input.scene, context);
});

test('the city review saves four distinct source residences and every planned floor and entrance', () => {
  const owner = scene.maps.find((map) => map.id === scene.view.mapId);
  expect(owner.terrain.geometry.structures.map((spec) => spec.name)).toEqual([
    'Compact Row House',
    'Tenement',
    'Apartment Building',
    'Merchant Courtyard Residence',
  ]);
  expect(scene.interiorLayouts.map((layout) => layout.areas.length)).toEqual([2, 3, 3, 2]);
  expect(scene.logicalPassages.filter((passage) => passage.version === 5)).toHaveLength(13);
  expect(scene.logicalPassages.filter((passage) => passage.version === 6)).toHaveLength(95);
  const reopened = decodeScene(encodeScene(scene, context), context);
  expect(reopened.logicalPassages).toEqual(scene.logicalPassages);
});

test('the eight rented rooms and six flats have independently saved, closable entrances', () => {
  const rented = scene.connections.filter((connection) =>
    connection.name.startsWith('Rented room ')
  );
  const flats = scene.connections.filter((connection) => /^Flat \d+$/.test(connection.name));
  expect(rented.map((connection) => connection.name).sort()).toEqual(
    Array.from({ length: 8 }, (_, index) => `Rented room ${index + 1}`)
  );
  expect(flats.map((connection) => connection.name).sort()).toEqual(
    Array.from({ length: 6 }, (_, index) => `Flat ${index + 1}`)
  );
  expect(
    [...rented, ...flats].every(
      (connection) =>
        connection.kind === 'door' &&
        connection.open === false &&
        connection.feature.volumeIds.length === 1
    )
  ).toBe(true);
});

test('the apartment stair and its landing guards do not intersect the hall partitions', () => {
  const layout = scene.interiorLayouts.find((entry) =>
    entry.areas.some((area) => area.areaId === 'apartments-room-0')
  );
  const intersections = [];
  for (const [floor, area] of layout.areas.slice(0, 2).entries()) {
    const map = scene.maps.find((entry) => entry.id === area.mapId);
    const stairs = map.terrain.geometry.volumes.filter(
      (volume) => volume.operation === 'add' && volume.id.includes('apartments-stairs-0')
    );
    const walls = map.terrain.geometry.volumes.filter(
      (volume) =>
        volume.operation === 'add' &&
        (volume.id.startsWith(`apartments-${floor}-west-hall-solid`) ||
          volume.id.startsWith(`apartments-${floor}-east-hall-solid`))
    );
    expect(stairs.length).toBeGreaterThan(0);
    expect(walls.length).toBeGreaterThan(0);
    for (const stair of stairs)
      for (const wall of walls)
        if (boundsIntersectSolid(stair.bounds, wall.bounds, 1e-6))
          intersections.push(`${stair.id} intersects ${wall.id}`);
  }
  expect(intersections).toEqual([]);
  const world = CampaignWorld.fromScene(scene, context);
  for (const connection of layout.connections.filter((entry) =>
    entry.connectionId.startsWith('apartments-stairs-')
  )) {
    const passage = scene.logicalPassages.find((entry) => entry.id === connection.passageId);
    const flight = world.getPlannedStairLayout(passage.id);
    for (const end of passage.ends) {
      const map = world.getMap(end.mapId);
      let entry = logicalPassageMapEndpoint(world, passage, map, end);
      if (flight.lowerMapId === map.id) entry = logicalStairLowerEntry(map, flight, entry.world.y);
      expect(world.planLogicalPassage(passage.id, map.id, entry.world).targetMapId).toBe(
        passage.ends.find((other) => other.mapId !== map.id).mapId
      );
    }
  }
});

test('same-floor doors offer only state controls without hiding travel on an exterior door', () => {
  const world = CampaignWorld.fromScene(scene, context);
  const door = scene.connections.find((entry) => entry.id === 'apartments-0-west-flat-door');
  const gm = {
    campaignWorld: world,
    campaignMapId: door.ends[0].mapId,
    placedTokens: [],
    token3DAdapter: { getSelectedToken: () => null },
    sceneAutosave: { ready: true },
  };
  const popup = new CampaignTraversalPopup({ gameManager: gm }).attach();
  try {
    popup.open(door.id);
    expect(popup.confirm.hidden).toBe(true);
    expect(popup.extra.querySelector('[data-travel-action]')).toBeNull();
    expect(
      [...popup.extra.querySelectorAll('[data-door-action]')].map(
        (button) => button.dataset.doorAction
      )
    ).toEqual(['open', 'lock']);
    world.setDoorState(door.id, { open: true });
    popup.open(door.id);
    expect(popup.confirm.hidden).toBe(true);
    expect(popup.extra.querySelector('[data-door-action="close"]')).not.toBeNull();
    world.setDoorState(door.id, { open: false, locked: true });
    popup.open(door.id);
    expect(popup.extra.querySelector('[data-door-action="unlock"]')).not.toBeNull();
    expect(popup.extra.querySelector('[data-door-action="open"]').disabled).toBe(true);
    popup.open('playable-city-apartments-door');
    expect(popup.confirm.hidden).toBe(false);
    expect(popup.confirm.disabled).toBe(false);
  } finally {
    popup.dispose();
  }
});

test('the row-house storage unit leaves the entire bedroom doorway clear, not only its centreline', () => {
  const door = scene.connections.find((entry) => entry.id === 'rowHouse-1-children-entry-door');
  const map = scene.maps.find((entry) => entry.id === door.feature.mapId);
  const wardrobe = hearthfoldCityResidencePlacements('rowHouse', 1, map).find(
    (entry) => entry.modelKey === 'hearthfold-townhouse-wardrobe' && entry.angleRadians === 0
  );
  const x = (wardrobe.gridX + 0.5 + wardrobe.gridOffsetX) * 5;
  const z = (wardrobe.gridY + 0.5 + wardrobe.gridOffsetY) * 5;
  const scale = (wardrobe.persistedScale.x * 5) / map.grid.tileWorldSize;
  // Prepared wardrobe bounds measured from the source model.
  const storage = {
    min: { x: x - 0.36 * scale, y: 0, z: z - 0.16 * scale },
    max: { x: x + 0.36 * scale, y: 1.0935 * scale, z: z + 0.1875 * scale },
  };
  const opening = map.terrain.geometry.volumes.find((volume) =>
    door.feature.volumeIds.includes(volume.id)
  ).bounds;
  const clearance = {
    min: { ...opening.min, z: Math.min(...door.ends.map((end) => end.positionFeet.z)) - 0.5 },
    max: { ...opening.max, z: Math.max(...door.ends.map((end) => end.positionFeet.z)) + 0.5 },
  };
  expect(boundsIntersectSolid(storage, clearance, 1e-6)).toBe(false);
});

test('native doorway approaches use the measured centre rather than a nearby tile centre', () => {
  const world = CampaignWorld.fromScene(scene, context);
  const owner = scene.maps.find((map) => map.id === scene.view.mapId);
  const spec = owner.terrain.geometry.structures.find(
    (entry) => entry.id === 'playable-city-tenement'
  );
  const passage = scene.logicalPassages.find((entry) => entry.id === `${spec.id}-door`);
  const end = passage.ends[0];
  const exact = buildingLocalToFeet(spec, buildingExteriorDoorLocalPoint(spec, 'main', 2.5));
  const point = logicalPassageMapEndpoint(world, passage, owner, end);
  expect(point.world.x).toBeCloseTo((exact.x * owner.grid.tileWorldSize) / 5, 8);
  expect(point.world.z).toBeCloseTo((exact.z * owner.grid.tileWorldSize) / 5, 8);
  expect(point.world.x).not.toBe(logicalPassageEndpoint(owner, end).world.x);
  const doorway = buildingLocalToFeet(spec, buildingExteriorDoorLocalPoint(spec, 'main'));
  const actor = (x) => ({
    mapId: owner.id,
    pose: {
      world: {
        x: (x * owner.grid.tileWorldSize) / 5,
        y: (doorway.y * owner.grid.tileWorldSize) / 5,
        z: (doorway.z * owner.grid.tileWorldSize) / 5,
      },
    },
  });
  expect(logicalDoorwayOccupied(world, passage, [actor(doorway.x - 1.3)])).toBe(true);
  expect(logicalDoorwayOccupied(world, passage, [actor(doorway.x + 3.5)])).toBe(false);
});

test.each([
  'playable-city-rowHouse-door',
  'playable-city-rowHouse-rear-door',
  'playable-city-merchantHouse-court-door',
  'playable-city-merchantHouse-service-east-door',
])('the full creature can traverse both directions through %s', (id) => {
  const world = CampaignWorld.fromScene(scene, context);
  const passage = scene.logicalPassages.find((entry) => entry.id === id);
  world.setDoorState(id, { open: true });
  for (const end of passage.ends) {
    const map = world.getMap(end.mapId);
    const point = logicalPassageMapEndpoint(world, passage, map, end).world;
    const support = localMapSupport(map, world.getMapGeometry(map.id), point, {
      clearanceFeet: 5,
    });
    expect(support).not.toBeNull();
    const plan = world.planLogicalPassage(
      id,
      map.id,
      { ...point, y: support.heightWorld },
      { creatureSize: 'medium' }
    );
    expect(plan.targetMapId).toBe(passage.ends.find((other) => other.mapId !== map.id).mapId);
  }
});

test('a nearby Merchant Courtyard service-door click first reaches the actual supported step', () => {
  const world = CampaignWorld.fromScene(scene, context);
  const id = 'playable-city-merchantHouse-service-east-door';
  world.setDoorState(id, { open: true });
  const map = world.getMap(scene.view.mapId);
  const token = {
    id: 'doorway-walker',
    mapId: map.id,
    world: { x: 25.836049590476506, y: 0, z: 23.17583571808582 },
    gridX: 25,
    gridY: 23,
    movementSettings: { speed: 30, mode: 'run', type: 'default' },
  };
  const gm = {
    campaignWorld: world,
    campaignMapId: map.id,
    spatial: { tileWorldSize: map.grid.tileWorldSize, elevationUnit: 0.5 },
    terrainEngine: {
      geometry: world.getMapGeometry(map.id),
      getHeightAt: (x, z) => map.terrain.heights[z][x],
    },
    characterServices: {
      library: context.library,
      combat: { active: false, pending: null, committing: null, moves: new Map() },
    },
    placedTokens: [token],
    token3DAdapter: { isMovementInProgress: () => false, isWallAttached: () => false },
  };
  const option = getConnectionTravelOption(gm, token, id);
  expect(option.approach).toBeDefined();
  expect(option.approach.point.y).toBeCloseTo(1 / 9, 8);
  const approach = planPhysicalSurfaceMovement({
    geometry: navigationGeometry(gm),
    start: { x: token.world.x * 5, y: token.world.y * 5, z: token.world.z * 5 },
    goal: {
      x: option.approach.point.x * 5,
      y: option.approach.point.y * 5,
      z: option.approach.point.z * 5,
    },
    allowanceFeet: 30,
    mapId: map.id,
  });
  expect(approach.status).toBe('complete');
  token.world = {
    x: approach.endpoint.x / 5,
    y: approach.endpoint.y / 5,
    z: approach.endpoint.z / 5,
  };
  token.gridX = Math.floor(token.world.x);
  token.gridY = Math.floor(token.world.z);
  expect(getConnectionTravelOption(gm, token, id)).toMatchObject({ allowed: true, costFeet: 5 });
  const crossing = prepareConnectionTravel(gm, token, id);
  expect(crossing.targetMapId).not.toBe(map.id);
  expect(
    world.findLocalSupport(crossing.targetMapId, crossing.targetWorld, {
      clearanceFeet: 5,
    })
  ).not.toBeNull();
});

test('a city window admits a Small creature but rejects a Medium creature', () => {
  const world = CampaignWorld.fromScene(scene, context);
  const passage = scene.logicalPassages.find((entry) => entry.version === 6);
  const map = world.getMap(passage.ends[1].mapId);
  const view = mappedWindowView(world, passage, map.id);
  const unit = map.grid.tileWorldSize / 5;
  const point = { x: view.approachFeet.x * unit, y: 0, z: view.approachFeet.z * unit };
  expect(
    world.planLogicalPassage(passage.id, map.id, point, { creatureSize: 'small' }).targetMapId
  ).toBe(passage.ends[0].mapId);
  expect(() =>
    world.planLogicalPassage(passage.id, map.id, point, { creatureSize: 'medium' })
  ).toThrow(/window/i);
});

test('raised gallery entrances retain their actual level and cannot be relinked to the ground room', () => {
  const galleries = scene.logicalPassages.filter(
    (passage) => passage.version === 5 && passage.building.entryId?.startsWith('gallery-')
  );
  expect(
    galleries.map(
      (passage) => scene.maps.find((map) => map.id === passage.ends[1].mapId).originFeet.y
    )
  ).toEqual([10, 20]);
  const edited = JSON.parse(JSON.stringify(scene));
  const upper = edited.logicalPassages.find((passage) => passage.id === galleries[0].id);
  const main = edited.logicalPassages.find(
    (passage) =>
      passage.version === 5 &&
      passage.building.structureId === upper.building.structureId &&
      passage.building.entryId === undefined
  );
  upper.ends[1].mapId = main.ends[1].mapId;
  upper.ends[1].offsetFeet = 20;
  expect(() => validateScene(edited, context)).toThrow('separate building doorway destinations');
});

test('the merchant upper stair guard follows its own smaller map, not the ground floor offset', () => {
  const layout = scene.interiorLayouts.find((entry) =>
    entry.areas.some((area) => area.areaId === 'merchantHouse-room-1')
  );
  const upper = scene.maps.find(
    (map) => map.id === layout.areas.find((area) => area.areaId === 'merchantHouse-room-1').mapId
  );
  const rails = upper.terrain.geometry.volumes.filter((volume) =>
    volume.id.includes('upper-stair-')
  );
  expect(upper.originFeet.z).toBe(35);
  expect(rails.length).toBeGreaterThan(0);
  expect(
    rails.every((volume) => volume.bounds.min.z >= 0 && volume.bounds.max.z <= upper.grid.rows * 5)
  ).toBe(true);
});
