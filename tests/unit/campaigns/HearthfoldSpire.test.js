import source from '../../../assets/data/native-castles/v1/chateau.json';
import * as three from 'three';
import {
  mapFeetToCampaign,
  mapFeetToLocalWorld,
} from '../../../src/campaigns/CampaignCoordinates.js';
import { nearbyDoors } from '../../../src/campaigns/CampaignDoors.js';
import { decodeScene, encodeScene } from '../../../src/campaigns/CampaignScene.js';
import CampaignWorld from '../../../src/campaigns/CampaignWorld.js';
import {
  alderDoorSwing,
  alderMappedDoorView,
  alderSingleDoorView,
  ALDER_GATE,
  alderGateView,
  alderDoorArchPlanes,
} from '../../../src/campaigns/HearthfoldAlderFittings.js';
import { alderCasementFlightPoint } from '../../../src/campaigns/HearthfoldAlderWindows.js';
import { hearthfoldGateControls } from '../../../src/campaigns/HearthfoldGatehouse.js';
import { HEARTHFOLD_HALL_DOOR_PROFILE } from '../../../src/campaigns/HearthfoldHallDoor.js';
import { prepareSpireLayout } from '../../../src/campaigns/HearthfoldSpire.js';
import { furnishSpire } from '../../../src/campaigns/HearthfoldSpireFurnishings.js';
import { SPIRE_DOORS } from '../../../src/config/assets/HearthfoldSpirePlan.js';
import { PickingService } from '../../../src/scene/picking/PickingService.js';
import { updateLogicalPassageMarkers } from '../../../src/scene/terrain/LogicalPassageMarkers.js';
import MapProjectionTerrain from '../../../src/scene/token-adapter/MapProjectionTerrain.js';
import { planPhysicalSurfaceMovement } from '../../../src/entities/creatures/movement/physicalSurfaceMovement.js';
import { navigationGeometry } from '../../../src/entities/creatures/movement/surfaceGeometry.js';
import { TerrainEngine } from '../../../src/terrain/TerrainEngine.js';
import { fixture } from '../../helpers/buildingDesignFixtures.js';

let saved;
let world;
let context;
let layout;
let links;
const label = (id) => (id.endsWith(':spire-exterior') ? 'yard' : id.split(':spire:')[1]);
const pair = (c) =>
  c.ends
    .map((e) => label(e.mapId))
    .sort()
    .join('/');
const room = (name) => saved.maps.find((m) => label(m.id) === name);
beforeAll(() => {
  const input = fixture();
  context = input.context;
  input.scene.terrain.geometry = new TerrainEngine(25, 25).geometry.save();
  layout = prepareSpireLayout(input.scene, context, source);
  saved = decodeScene(encodeScene(layout.scene, context), context);
  world = CampaignWorld.fromScene(saved, context);
  links = [...saved.connections, ...saved.logicalPassages].filter((c) => c.kind !== 'window');
  furnishSpire(layout);
});

test('a fresh review leaves the Hall accessible without unlocking a single private route', () => {
  const controlled = links.filter((c) => c.locked);
  expect(controlled.map(pair).sort()).toEqual([
    'ante/bed',
    'ante/ne2',
    'audience/c1',
    'c0/post',
    'c0/yard',
    'c1/guard',
    'c2/treasury',
    'c3/maps',
    'casks/pass',
    'china/hall',
    'clear/hall',
    'dine/private',
    'dine/salon',
    'dock/yard',
    'garden/lower',
    'garden/yard',
    'guard/hall',
    'guard/ne1',
    'hall/serve',
    'issue/post',
    'landing/se1',
    'lower/ne0',
    'ne0/post',
    'ne1/private',
    'pass/post',
    'pass/receive',
    'ready/receive',
    'receive/se0',
    'staff/staffLobby',
  ]);
  expect(links.filter((c) => c.open).map((c) => c.doorProfile)).toEqual([ALDER_GATE]);
  expect(hearthfoldGateControls(world, saved.view.mapId)).toHaveLength(1);
  expect(
    links
      .filter((c) => c.doorProfile === HEARTHFOLD_HALL_DOOR_PROFILE)
      .map(pair)
      .sort()
  ).toEqual(['hall/landing', 'receive/yard']);
  const reachable = (canUse) => {
    const seen = new Set(['yard']);
    for (const key of seen)
      for (const c of links) {
        const ends = c.ends.map((e) => label(e.mapId));
        if (ends.includes(key) && canUse(c)) for (const end of ends) seen.add(end);
      }
    return [...seen].filter((s) => !s.startsWith('turret-')).sort();
  };
  expect(reachable((c) => !c.locked)).toEqual([
    'chapel',
    'hall',
    'landing',
    'receive',
    'salon',
    'sw0',
    'sw1',
    'yard',
  ]);
  expect(reachable(() => true)).toHaveLength(56);
  for (const target of [
    'staff',
    'bunks',
    'guestE',
    'guestW',
    'bed',
    'audience',
    'treasury',
    'maps',
  ])
    expect(links.filter((c) => c.ends.some((e) => label(e.mapId) === target))).toHaveLength(1);
});

test('both sides of each entrance and each internal leaf swing into the scheduled room', () => {
  for (const { from, to, dx, dz, right, kind } of SPIRE_DOORS) {
    const door = links.find(
      (c) => label(c.ends[0].mapId) === (from ?? 'yard') && label(c.ends[1].mapId) === to
    );
    const views = from
      ? kind === 'pair'
        ? []
        : [alderSingleDoorView(world, door)]
      : door.ends.map((end) => alderMappedDoorView(world.getMapSnapshot(end.mapId), end, true));
    for (const v of views) {
      expect(Math.cos(v.angleRadians)).toBeCloseTo(dz);
      expect(Math.sin(v.angleRadians)).toBeCloseTo(dx);
      if (kind !== 'pair') expect(alderDoorSwing(v.widthFeet, v.style).side).toBe(right ? 1 : -1);
    }
    if (!from) {
      const [outer, inner] = views;
      expect(outer.widthFeet).toBeCloseTo(inner.widthFeet);
      expect(outer.heightFeet).toBeCloseTo(inner.heightFeet);
      if (kind === 'iron')
        for (const [i, end] of door.ends.entries()) {
          const v = views[i];
          const planes = alderDoorArchPlanes(v.widthFeet, v.heightFeet, v.style);
          const cut = world.getMapGeometry(end.mapId).getVolume(end.apertureId);
          for (const { x, y } of cut.shape.vertices.filter((p) => p.y > cut.bounds.min.y)) {
            const u = x - v.pointFeet.x;
            const head = Math.min(...planes.map((p) => p.distance - p.normal.x * u));
            expect(y - v.pointFeet.y).toBeCloseTo(head, 4);
          }
        }
    }
  }
  const corrupt = {
    ...saved,
    logicalPassages: saved.logicalPassages.map((c) =>
      c.doorProfile === HEARTHFOLD_HALL_DOOR_PROFILE ? { ...c, doorProfile: undefined } : c
    ),
  };
  expect(() => encodeScene(corrupt, context)).toThrow(/logical map passages/);
});

test('the gate vault supports both parapets without blocking the raised grate', () => {
  const gate = links.find((c) => c.doorProfile === ALDER_GATE);
  const { center, positionFeet } = alderGateView(world, gate);
  const outside = world.getMapGeometry(gate.feature.mapId);
  const yard = world.getMapSnapshot(gate.feature.mapId);
  const at = (p) =>
    nearbyDoors(world, { mapId: yard.id, world: mapFeetToLocalWorld(yard, p) }).some(
      (d) => d.id === gate.id
    );
  for (const e of gate.ends) expect(at(e.positionFeet)).toBe(false);
  expect(at(layout.outside.point(2.15, 0.012, -16.8))).toBe(true);
  const spans = (offset) => outside.getSolidSpansAt(center.x, center.z + offset / 0.3);
  // The front and back faces must bear on the same lowered vault, not float at deck height.
  for (const dz of [-0.32, 3.08]) {
    const top = spans(dz).find((s) => s.top * 0.3 > 7);
    expect(top.bottom * 0.3).toBeLessThan(4.5);
  }
  expect(positionFeet.y * 0.3).toBeCloseTo(4.05);
  expect(
    spans(0).some((s) => s.top > center.y + 0.01 && s.bottom < positionFeet.y + 4.41 / 0.3)
  ).toBe(false);
});

test('the open Hall has high glazing and four complete eight-seat tables, never a bedroom slab', () => {
  const hall = room('hall');
  for (const m of saved.maps.filter(
    (m) => m.locationId === hall.locationId && m.originFeet.y > hall.originFeet.y
  )) {
    for (const slab of m.terrain.geometry.volumes.filter((v) => v.id.endsWith(':floor'))) {
      const a = mapFeetToCampaign(m, slab.bounds.min),
        b = mapFeetToCampaign(m, slab.bounds.max);
      expect(a.x >= 30 - 1e-5 || b.x <= -30 + 1e-5 || b.z <= 50 + 1e-5 || a.z >= 110 - 1e-5).toBe(
        true
      );
    }
  }
  const stock = (id, model) =>
    layout.rooms
      .get(id)
      .state.map.terrain.placeables.filter((p) => p.modelKey === `hearthfold-${model}`);
  const tables = stock('hall', 'civic-table-feast-long-01');
  const chairs = stock('hall', 'cottage-chair');
  expect(chairs).toHaveLength(32);
  expect(tables).toHaveLength(4);
  for (const t of tables) {
    const row = chairs.filter(
      (p) => Math.abs(p.gridX + p.gridOffsetX - t.gridX - t.gridOffsetX) * 1.5 < 2.59
    );
    for (const direction of [-1, 1]) {
      const seats = row.filter((p) => {
        const distance = (p.gridY + p.gridOffsetY - t.gridY - t.gridOffsetY) * 1.5 * direction;
        return distance > 0.8 && distance < 1.15;
      });
      expect(seats).toHaveLength(4);
      for (const seat of seats) expect(Math.cos(seat.angleRadians)).toBeCloseTo(-direction);
    }
  }
  expect(stock('staff', 'inn-bunk-bed')).toHaveLength(3);
  expect(stock('bunks', 'inn-bunk-bed')).toHaveLength(4);
  const windows = saved.logicalPassages.filter((c) => c.kind === 'window');
  expect(windows.filter((c) => c.ends[1].mapId === hall.id)).toHaveLength(5);
  expect(windows).toHaveLength(51);
  for (const id of ['hall', 'guestE']) {
    const w = windows.find((c) => c.ends[1].mapId === room(id).id);
    const map = world.getMapSnapshot(w.ends[0].mapId);
    const fly = (creatureSize) =>
      world.planLogicalPassage(
        w.id,
        map.id,
        mapFeetToLocalWorld(map, alderCasementFlightPoint(w, 0)),
        { travelMode: 'fly', creatureSize }
      );
    if (id === 'hall') expect(fly('medium').targetMapId).toBe(hall.id);
    else {
      expect(() => fly('medium')).toThrow(/too small|does not fit/);
      expect(fly('small').targetMapId).toBe(room(id).id);
    }
  }
});

test('the chapel picks the Vestry door and local panes, not the separate court facade', () => {
  const map = room('chapel');
  const scene = new three.Scene();
  const camera = new three.PerspectiveCamera(45, 1, 0.1, 100);
  const geometry = world.getMapGeometry(map.id);
  const gm = {
    campaignWorld: world,
    campaignMapId: map.id,
    spatial: { tileWorldSize: map.grid.tileWorldSize },
    terrainEngine: { geometry, getHeightAt: (x, z) => map.terrain.heights[z][x] },
    is3DModeActive: () => true,
    threeSceneManager: {
      three,
      scene,
      camera,
      canvas: { getBoundingClientRect: () => ({ left: 0, top: 0, width: 200, height: 200 }) },
    },
  };
  updateLogicalPassageMarkers(scene, gm, three);
  scene.updateMatrixWorld(true);
  const picking = new PickingService({ gameManager: gm });
  const aim = (point) => {
    camera.lookAt(point.x, point.y, point.z);
    camera.updateMatrixWorld(true);
    return picking.pickConnectionSync(100, 100)?.connection.id;
  };
  const door = links.find((c) => pair(c) === 'chapel/sw1');
  const { min, max } = geometry.getVolume(door.feature.volumeIds[0]).bounds;
  const center = new three.Box3(min, max).getCenter(new three.Vector3());
  // From above the aisle the court's west opening would lie directly in front of this leaf.
  camera.position.set(6, 6.4, 14.5);
  expect(aim(mapFeetToLocalWorld(map, center))).toBe(door.id);
  camera.position.set(6.8, 1.3, 4);
  expect(aim({ x: 6.8, y: 1.3, z: 2 })).toBeUndefined();
  camera.position.set(6, 1.3, 6);
  for (const pane of world.getLogicalPassages(map.id).filter((p) => p.kind === 'window')) {
    const target = scene.getObjectByName(`LogicalPassageOpeningHit:${pane.id}`);
    expect(aim(target.position)).toBe(pane.id);
  }
});

test('each flight can be climbed and descended with the next flight, guards and floors in place', () => {
  const flights = saved.connections.filter((c) => c.kind === 'stairs');
  expect(flights.filter((c) => !c.id.includes('turret-'))).toHaveLength(12);
  for (const c of flights) {
    if (c.ends[0].mapId === room('receive').id || c.ends[0].mapId === room('cook').id) {
      const upper = world.getMapGeometry(c.ends[1].mapId);
      const well = upper.getVolume(`${c.ends[1].mapId}:well:0`);
      const centre = (axis) => (well.bounds.min[axis] + well.bounds.max[axis]) / 2;
      expect(upper.findSupport(centre('x'), centre('z'), { belowFeet: 0.01 })).toBeFalsy();
      expect(c.pathFeet.at(-1).y * 0.3).toBeCloseTo(4);
    }
    for (const [i, end] of c.ends.entries()) {
      const start = mapFeetToLocalWorld(world.getMapSnapshot(end.mapId), end.positionFeet);
      const route = world.planConnection(c.id, end.mapId, start);
      expect(route.targetMapId).toBe(c.ends[1 - i].mapId);
      expect(route.costFeet).toBeLessThanOrEqual(30);
    }
  }
});

test.each(['landing', 'serve', 'c4'])(
  'the open well in %s shows the descending treads only through the floor opening',
  (name) => {
    const map = room(name);
    const geometry = world.getMapGeometry(map.id);
    const projection = new MapProjectionTerrain({
      campaignWorld: world,
      campaignMapId: map.id,
      spatial: { tileWorldSize: map.grid.tileWorldSize },
      terrainEngine: { geometry, onChanged: () => () => {} },
      threeSceneManager: { three, scene: new three.Scene() },
    });
    try {
      projection._updateInteriorWalls(true);
      const stair = saved.connections.find(
        (c) => c.kind === 'stairs' && c.ends[1].mapId === map.id
      );
      const { min, max } = geometry.getVolume(`${map.id}:well:0`).bounds;
      const centre = mapFeetToLocalWorld(map, {
        x: (min.x + max.x) / 2,
        y: stair.ends[1].positionFeet.y,
        z: (min.z + max.z) / 2,
      });
      const cast = (x, z, dx = 0, dz = 0) => {
        const direction = new three.Vector3(dx, -1, dz).normalize();
        const origin = new three.Vector3(centre.x + x, centre.y, centre.z + z).addScaledVector(
          direction,
          -5
        );
        return new three.Raycaster(origin, direction).intersectObject(projection.walls, true);
      };
      // Rays entering anywhere around the turn must meet a real lower step, not a painted cap.
      const heights = Array.from({ length: 16 }, (_, i) => {
        const a = ((i + 0.5) * Math.PI) / 8;
        const [x, z] =
          name === 'c4' ? [0.36 * Math.cos(a), 0.36 * Math.sin(a)] : [0, (i - 7.5) / 3];
        const hit = cast(x, z)[0];
        expect(hit?.object.userData.campaignMapId).toBe(stair.ends[0].mapId);
        return hit.point.y;
      });
      expect(Math.min(...heights)).toBeLessThan(centre.y - 1);
      expect(Math.max(...heights)).toBeCloseTo(centre.y, 4);
      // A shallow sight line below the cutaway edge must not pick through the side of the well.
      const edge = ((max.x - min.x) * map.grid.tileWorldSize) / 10;
      expect(cast(-edge - 0.05, 0, 2, 0).length).toBe(0);
      projection.gm.playerVisibleMapIds = new Set([map.id]);
      projection._updateInteriorWalls(true);
      expect(projection.walls.visible).toBe(false);
    } finally {
      projection.dispose();
    }
  }
);

test('the Hall gables and window stonework occupy the same cutaway cells as their walls', () => {
  const hall = room('hall');
  const solids = hall.terrain.geometry.volumes.filter((v) => v.operation === 'add');
  const floor = solids.find((v) => v.id.endsWith(':floor')).bounds;
  const trim = solids.filter((v) => /:wall:[45]$|:surround$/.test(v.id));
  expect(trim).toHaveLength(7);
  for (const { bounds } of trim)
    for (const axis of ['x', 'z']) {
      expect(bounds.min[axis]).toBeGreaterThanOrEqual(floor.min[axis] - 1e-6);
      expect(bounds.max[axis]).toBeLessThanOrEqual(floor.max[axis] + 1e-6);
    }
});

test('all six conical watch towers meet a continuous wall circuit, including the higher deck', () => {
  expect(world.getInteriorHatches()).toHaveLength(0);
  expect(saved.maps.filter((m) => m.id.includes(':turret-'))).toHaveLength(14);
  const mapId = saved.view.mapId;
  const map = world.getMapSnapshot(mapId);
  const geometry = navigationGeometry(
    {
      campaignWorld: world,
      campaignMapId: mapId,
      spatial: { tileWorldSize: map.grid.tileWorldSize },
      terrainEngine: { geometry: world.getMapGeometry(mapId) },
    },
    null,
    { immutable: true }
  );
  const approach = (key) =>
    links.find((c) => c.id.endsWith(`:${key}`)).ends.find((e) => e.mapId === mapId).positionFeet;
  const corner = (k, side) => `turret-honour-${k}-1:door:${side}`;
  const gate = (side, deck = false) =>
    `turret-gate-honour-${side}-${deck ? '2:door:gate' : '1:door:walk'}`;
  for (const [a, b] of [
    [gate('west', true), gate('east', true)],
    [gate('west'), corner(1, 'next')],
    [gate('east'), corner(3, 'previous')],
    ...[
      [3, 4],
      [4, 5],
      [5, 1],
    ].map(([a, b]) => [corner(a, 'next'), corner(b, 'previous')]),
  ]) {
    const start = approach(a),
      goal = approach(b);
    expect(
      planPhysicalSurfaceMovement({ mapId, geometry, start, goal, allowanceFeet: 200 }).status
    ).toBe('complete');
  }
});
