import source from '../../../assets/data/native-castles/v1/bailey.json';
import CampaignWorld from '../../../src/campaigns/CampaignWorld.js';
import { nearbyDoors } from '../../../src/campaigns/CampaignDoors.js';
import { mapFeetToLocalWorld } from '../../../src/campaigns/CampaignCoordinates.js';
import { logicalPassageEndpoint } from '../../../src/campaigns/CampaignLogicalPassageTravel.js';
import { alderMappedDoorView } from '../../../src/campaigns/HearthfoldAlderFittings.js';
import { decodeScene, encodeScene } from '../../../src/campaigns/CampaignScene.js';
import { alderCasementFlightPoint } from '../../../src/campaigns/HearthfoldAlderWindows.js';
import { prepareBaileyLayout } from '../../../src/campaigns/HearthfoldBailey.js';
import { hearthfoldGateControls } from '../../../src/campaigns/HearthfoldGatehouse.js';
import { playerRenderAssets } from '../../../src/campaigns/PlayerPresentation.js';
import { samplePhysicalMovement } from '../../../src/entities/creatures/physicalMovementPath.js';
import { planPhysicalSurfaceMovement } from '../../../src/entities/creatures/movement/physicalSurfaceMovement.js';
import { navigationGeometry } from '../../../src/entities/creatures/movement/surfaceGeometry.js';
import { pointInsideSolid } from '../../../src/terrain/ConvexGeometry.js';
import { TerrainEngine } from '../../../src/terrain/TerrainEngine.js';
import { fixture } from '../../helpers/buildingDesignFixtures.js';

let layout;
let context;
let world;
let outside;
beforeAll(() => {
  const input = fixture();
  context = input.context;
  input.scene.terrain.geometry = new TerrainEngine(25, 25).geometry.save();
  const assembled = prepareBaileyLayout(input.scene, context, source);
  outside = assembled.outside;
  layout = decodeScene(encodeScene(assembled.scene, context), context);
  const open = (entry) => (entry.kind === 'door' ? { ...entry, open: true, locked: false } : entry);
  world = CampaignWorld.fromScene(
    {
      ...layout,
      connections: layout.connections.map(open),
      logicalPassages: layout.logicalPassages.map(open),
    },
    context
  );
});

function walkingGeometry(mapId) {
  const map = world.getMapSnapshot(mapId);
  return navigationGeometry(
    {
      campaignWorld: world,
      campaignMapId: mapId,
      spatial: { tileWorldSize: map.grid.tileWorldSize },
      terrainEngine: { geometry: world.getMapGeometry(mapId) },
    },
    null,
    { immutable: true }
  );
}

function walkingOn(mapId) {
  const geometry = walkingGeometry(mapId);
  return (a, b) => {
    for (const [start, goal] of [
      [a, b],
      [b, a],
    ]) {
      expect(
        planPhysicalSurfaceMovement({ mapId, geometry, start, goal, allowanceFeet: 60 }).status
      ).toBe('complete');
    }
  };
}

test('walking around the household and watch spirals connects each door to the next landing', () => {
  for (const name of ['household-stair', 'linen-gallery', 'watch-base', 'watch-landing']) {
    const map = layout.maps.find((m) => m.id.endsWith(`:${name}`));
    const walk = walkingOn(map.id);
    const landings = world
      .getConnections(map.id)
      .filter((c) => !c.id.endsWith(':hatch'))
      .map((c) => c.ends.find((e) => e.mapId === map.id).positionFeet);
    const doors = world
      .getLogicalPassages(map.id)
      .filter((c) => c.kind === 'door')
      .map((c) => {
        const p = logicalPassageEndpoint(
          map,
          c.ends.find((e) => e.mapId === map.id)
        ).world;
        const feet = 5 / map.grid.tileWorldSize;
        return { x: p.x * feet, y: p.y * feet, z: p.z * feet };
      });
    const [first, ...others] = [...doors, ...landings];
    expect(others.length).toBeGreaterThan(0);
    for (const goal of others) walk(first, goal);
  }
});

test('the level well court reaches the raised west gate tower sill without a jump', () => {
  const ward = layout.view.mapId;
  const entry = world
    .getConnections(ward)
    .find((c) => c.id.endsWith(':turret-gate-well-west-0:door:ward'));
  const target = entry.ends.find((e) => e.mapId === ward).positionFeet;
  walkingOn(ward)(outside.point(-4.9, 0, -5.2), target);
});

test('the workshop turn stays on the paving throughout the stride, not only at its ends', () => {
  const mapId = layout.view.mapId;
  const geometry = walkingGeometry(mapId);
  const start = outside.point(25.5, 0.012, -12.75);
  for (const goal of [outside.point(27, 0.012, -15), outside.point(29, 0.012, -12)]) {
    const plan = planPhysicalSurfaceMovement({ mapId, geometry, start, goal, allowanceFeet: 30 });
    expect(plan.status).toBe('complete');
    for (let feet = 0; feet < plan.distanceFeet; feet += 0.25) {
      const { world: point } = samplePhysicalMovement(plan, feet);
      const floor = geometry.findSupport(point.x, point.z, {
        belowFeet: point.y + 1e-6,
        clearanceFeet: 5,
      });
      expect(floor?.heightFeet).toBeCloseTo(start.y, 5);
    }
  }
});

function yardRoom(entrance) {
  const door = layout.logicalPassages.find((c) => c.id.endsWith(`:${entrance}:entrance`));
  const end = door.ends.find((e) => e.mapId !== layout.view.mapId);
  const map = world.getMapSnapshot(end.mapId);
  const p = logicalPassageEndpoint(map, end).world;
  const feet = 5 / map.grid.tileWorldSize;
  const doors = layout.connections.filter(
    (c) => c.kind === 'door' && c.ends.some((e) => e.mapId === map.id)
  );
  const windows = layout.logicalPassages.filter(
    (c) => c.kind === 'window' && c.ends.some((e) => e.mapId === map.id)
  );
  return { map, doors, windows, approach: { x: p.x * feet, y: p.y * feet, z: p.z * feet } };
}

test('both yard doors serve one full-width stores and repair floor with a locked rear room', () => {
  const { map, doors, windows, approach } = yardRoom('delivery');
  const issue = yardRoom('issue');
  expect(issue.map.id).toBe(map.id);
  expect(windows).toHaveLength(2);
  expect(doors).toHaveLength(1);
  expect(doors[0]).toMatchObject({ locked: true, open: false });
  const rear = doors[0].ends.find((e) => e.mapId !== map.id);
  expect(world.getMapSnapshot(rear.mapId).name).toBe('Armoury');
  const floors = map.terrain.geometry.volumes.filter((v) => v.id.endsWith(':floor'));
  const [{ bounds: stores }, { bounds: repairs }] = floors.sort(
    (a, b) => a.bounds.min.z - b.bounds.min.z
  );
  for (const [floor, depth] of [
    [stores, 8],
    [repairs, 6],
  ]) {
    expect((floor.max.x - floor.min.x) * 0.3).toBeCloseTo(6 * 1.75);
    expect((floor.max.z - floor.min.z) * 0.3).toBeCloseTo(depth * 1.75);
  }
  const middle = { x: (stores.min.x + stores.max.x) / 2, y: 0, z: stores.max.z };
  const walk = walkingOn(map.id);
  walk(approach, issue.approach);
  walk(approach, middle);
  walk(middle, doors[0].ends.find((e) => e.mapId === map.id).positionFeet);
});

test('both staff side windows open into the common room with just one private door', () => {
  const { map, doors, windows, approach } = yardRoom('staff-entry');
  expect(windows.map((c) => c.ends.find((e) => e.mapId === map.id).side).sort()).toEqual([
    'east',
    'west',
  ]);
  expect(doors).toHaveLength(1);
  const bedroom = doors[0].ends.find((e) => e.mapId !== map.id);
  expect(world.getMapSnapshot(bedroom.mapId).name).toBe('Household staff lodging');
  const walk = walkingOn(map.id);
  walk(approach, doors[0].ends.find((e) => e.mapId === map.id).positionFeet);
  for (const window of windows) walk(approach, window.window.interior);
});

test('showing the gates and hatches to a visitor does not copy the ward per fixture', () => {
  const ward = layout.view.mapId;
  const copies = jest.spyOn(world, 'getMap');
  try {
    const assets = playerRenderAssets(world, ward);
    expect(assets.maps.map((map) => map.id)).toEqual([ward]);
    expect(assets.doorPanels.filter((panel) => panel.hatch)).toHaveLength(20);
    expect(copies.mock.calls.filter(([id]) => id === ward).length).toBeLessThanOrEqual(1);
  } finally {
    copies.mockRestore();
  }
});

test('all Hall lancets have corresponding high arches and require flight to the sill', () => {
  const lights = layout.logicalPassages.filter((c) => c.id.includes(':hall:window:'));
  expect(lights).toHaveLength(4);
  for (const light of lights) {
    const { apertureId, nicheId } = light.building;
    for (const [index, id] of [apertureId, nicheId].entries()) {
      const map = world.getMapSnapshot(light.ends[index].mapId);
      const aperture = world.getMapGeometry(map.id).getVolume(id);
      expect(aperture.shape.kind).toBe('polyhedron');
      expect(aperture.bounds.min.y * 0.3).toBeCloseTo(7.3);
      expect(aperture.bounds.max.y * 0.3).toBeCloseTo(10.08);
      const point = mapFeetToLocalWorld(map, alderCasementFlightPoint(light, index));
      world.planLogicalPassage(light.id, map.id, point, {
        travelMode: 'fly',
        creatureSize: 'medium',
      });
      expect(() =>
        world.planLogicalPassage(
          light.id,
          map.id,
          { ...point, y: 0 },
          { travelMode: 'walk', creatureSize: 'medium' }
        )
      ).toThrow();
    }
  }
});

test('the watch alone controls access to both custody levels; supplies never join the cells', () => {
  const internal = [...layout.connections, ...layout.logicalPassages].filter(
    (c) => !c.ends.some((e) => e.mapId === layout.view.mapId)
  );
  const exits = (name) => internal.filter((c) => c.ends.some((e) => e.mapId.endsWith(`:${name}`)));
  for (const cell of [
    'holding-a',
    'holding-b',
    'cell-West-A',
    'cell-West-B',
    'cell-East-A',
    'cell-East-B',
  ]) {
    const doors = exits(cell);
    expect(doors).toHaveLength(1);
    expect(doors[0]).toMatchObject({ kind: 'door', open: false, locked: true });
    const hall = cell.startsWith('holding') ? 'guard-passage' : 'cell-gallery';
    expect(doors[0].ends[0].mapId.endsWith(`:${hall}`)).toBe(true);
  }
  const fromPost = new Set([layout.maps.find((m) => m.id.endsWith(':post')).id]);
  for (const id of fromPost)
    for (const c of internal) {
      if (c.ends.some((e) => e.mapId === id)) for (const end of c.ends) fromPost.add(end.mapId);
    }
  expect([...fromPost].map((id) => id.split(':').at(-1))).toEqual(
    expect.arrayContaining(['intake', 'treasury', 'cell-gallery'])
  );
  expect(
    [...fromPost].some((id) => /:(hall|kitchen|receiving|bulk|supply|east-passage)$/.test(id))
  ).toBe(false);
});

test('the guard post and stair have straight stone jambs and a lintel in the plane of the door', () => {
  const door = layout.logicalPassages.find((p) => p.id.endsWith(':post:door:watch-base'));
  for (const end of door.ends) {
    const map = world.getMapSnapshot(end.mapId);
    const { pointFeet, widthFeet, heightFeet } = alderMappedDoorView(map, end, false);
    const cells = world.getMapGeometry(map.id).getSolidCells();
    const intoRoom = end.side === 'east' ? -1 : 1;
    const stone = (depth, along, above) =>
      cells.some(({ bounds, planes }) =>
        pointInsideSolid(
          { x: pointFeet.x + intoRoom * depth, y: pointFeet.y + above, z: pointFeet.z + along },
          { ...bounds, planes }
        )
      );
    for (const side of [-1, 1]) {
      const jamb = side * (widthFeet / 2 + 0.35);
      expect(stone(0.15, jamb, 4)).toBe(true);
      expect(stone(0.6, jamb, 4)).toBe(false);
      expect(stone(0.15, side * (widthFeet / 2 - 0.1), 4)).toBe(false);
      expect(stone(0.15, side * widthFeet * 0.4, heightFeet + 0.3)).toBe(true);
    }
    expect(stone(0.15, 0, -0.1)).toBe(true);
  }
});

test('the watch stair crosses grade in both directions, with its guard post door open', () => {
  const watch = layout.maps.find(({ id }) => id.endsWith(':watch-base'));
  const stairs = world.getConnections(watch.id).filter(({ kind }) => kind === 'stairs');
  expect(stairs).toHaveLength(2);
  for (const flight of stairs)
    for (const { mapId, positionFeet } of flight.ends) {
      const map = world.getMapSnapshot(mapId);
      world.planConnection(flight.id, mapId, mapFeetToLocalWorld(map, positionFeet));
    }
  const door = world.getLogicalPassages(watch.id).find(({ kind }) => kind === 'door');
  for (const end of door.ends) {
    const map = world.getMapSnapshot(end.mapId);
    world.planLogicalPassage(door.id, map.id, logicalPassageEndpoint(map, end).world);
  }
});

test('a small flier can use the guest window without hitting the open gallery door', () => {
  const window = layout.logicalPassages.find(({ id }) => id.includes(':guest:window:'));
  for (const [i, end] of window.ends.entries()) {
    const map = world.getMapSnapshot(end.mapId);
    const point = mapFeetToLocalWorld(map, alderCasementFlightPoint(window, i));
    world.planLogicalPassage(window.id, map.id, point, {
      travelMode: 'fly',
      creatureSize: 'small',
    });
    expect(() =>
      world.planLogicalPassage(window.id, map.id, point, {
        travelMode: 'fly',
        creatureSize: 'large',
      })
    ).toThrow(/too small/);
  }
});

test('ordinary gate actions are in reach at each inside lever, never at the grating', () => {
  const map = world.getMapSnapshot(layout.view.mapId);
  const gatesAt = (point) =>
    nearbyDoors(world, { mapId: map.id, world: mapFeetToLocalWorld(map, point) }).filter(({ id }) =>
      id.endsWith(':portcullis')
    );
  for (const gate of world.getConnections(map.id).filter(({ id }) => id.endsWith(':portcullis'))) {
    for (const end of gate.ends) expect(gatesAt(end.positionFeet)).toEqual([]);
    const inside = gate.ends[1].positionFeet;
    expect(gatesAt({ x: inside.x + 4.5, y: 0.04, z: inside.z + 3 })).toMatchObject([
      { id: gate.id, control: { kind: 'portcullis' } },
    ]);
  }
});

test('each lever belongs to the gate immediately outside it, regardless of placement order', () => {
  const map = world.getMapSnapshot(layout.view.mapId);
  const reversed = {
    ...map,
    terrain: { ...map.terrain, placeables: [...map.terrain.placeables].reverse() },
  };
  const controls = hearthfoldGateControls(
    {
      getMapSnapshot: () => reversed,
      getMap: (id) => world.getMap(id),
      getLogicalPassages: () => world.getLogicalPassages(),
      getConnections: (id) => world.getConnections(id),
    },
    layout.view.mapId
  );
  expect(controls.map(({ door }) => door.name).sort()).toEqual([
    'Cart Gate portcullis',
    'Well Gate portcullis',
  ]);
  for (const { door, control } of controls) {
    const inside = door.ends[1].positionFeet;
    expect(control.bounds.min.z).toBeGreaterThan(inside.z);
    expect(control.bounds.max.z - inside.z).toBeLessThan(5);
  }
});
