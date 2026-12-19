import * as three from 'three';
import source from '../../../assets/data/native-castles/v1/manor.json';
import {
  campaignToMapFeet,
  mapFeetToLocalWorld,
  mapFeetToCampaign,
} from '../../../src/campaigns/CampaignCoordinates.js';
import { nearbyDoors } from '../../../src/campaigns/CampaignDoors.js';
import { validateLogicalPassages } from '../../../src/campaigns/CampaignLogicalPassages.js';
import { decodeScene, encodeScene } from '../../../src/campaigns/CampaignScene.js';
import { getConnectionTravelOption } from '../../../src/campaigns/CampaignTravel.js';
import CampaignWorld from '../../../src/campaigns/CampaignWorld.js';
import {
  playerCreatureVisibility,
  visiblePlayerMapIds,
} from '../../../src/campaigns/CreatureVisibility.js';
import { hearthfoldGateControls } from '../../../src/campaigns/HearthfoldGatehouse.js';
import { prepareMinsterLayout } from '../../../src/campaigns/HearthfoldMinster.js';
import { playerRenderAssets } from '../../../src/campaigns/PlayerPresentation.js';
import { validatePlayerAssets } from '../../../src/campaigns/PlayerPublicProtocol.js';
import PublicPlayerLocation from '../../../src/campaigns/PublicPlayerLocation.js';
import { PickingService } from '../../../src/scene/picking/PickingService.js';
import MapProjectionTerrain from '../../../src/scene/token-adapter/MapProjectionTerrain.js';
import { TerrainEngine } from '../../../src/terrain/TerrainEngine.js';
import { fixture } from '../../helpers/buildingDesignFixtures.js';
import { sceneState } from '../../helpers/sceneState.js';

let context, saved, initial, open, shafts;
const point = (end) =>
  mapFeetToLocalWorld(initial.getMapSnapshot(end.mapId), end.positionFeet ?? end.landingFeet);
const unlocked = (c) =>
  ['door', 'trap-door'].includes(c.kind) ? { ...c, open: true, locked: false } : c;

beforeAll(() => {
  const input = fixture();
  context = input.context;
  input.scene.terrain.geometry = new TerrainEngine(25, 25).geometry.save();
  const { scene } = prepareMinsterLayout(input.scene, context, source);
  scene.movementRules = { version: 1, walking: 'physical' };
  saved = decodeScene(encodeScene(scene, context), context);
  initial = CampaignWorld.fromScene(saved, context);
  open = CampaignWorld.fromScene(
    {
      ...saved,
      connections: saved.connections.map(unlocked),
      logicalPassages: saved.logicalPassages.map(unlocked),
    },
    context
  );
  shafts = saved.logicalPassages.filter((p) => p.castleStair);
});

test('area and travel names use local floor numbers, not construction heights', () => {
  const names = [...saved.maps, ...saved.locations, ...saved.connections, ...saved.logicalPassages]
    .map((item) => item.name)
    .filter((name) => /\d\s*(?:m|ft|feet)\b/i.test(name));
  expect(names).toEqual([]);
  const area = (id) => saved.maps.find((m) => m.id.endsWith(`:minster:${id}`)).name;
  expect(area('hub4')).toBe('Central watch - Floor 2: Duty clerk');
  expect(area('hub16')).toBe('Central watch - Floor 5: Lookout');
  expect(area('guest6')).toBe('Guest mews - Floor 3');
  expect(area('count6')).toBe('Counting house - Floor 3');
});

test('market day protects the tower network, staff rooms, private bedrooms and cellar branches independently', () => {
  const links = [...saved.connections, ...saved.logicalPassages];
  const locked = links.filter((c) => c.locked);
  const patrol = locked.filter((c) => c.id.endsWith(':door:ward'));
  expect(saved.maps).toHaveLength(122);
  expect(saved.locations).toHaveLength(3);
  expect(hearthfoldGateControls(initial, saved.view.mapId)).toHaveLength(8);
  expect(
    links.filter((c) => c.id.endsWith(':portcullis') && !c.open).map((c) => c.id.split(':').at(-2))
  ).toEqual(['manor']);
  expect(links.filter((c) => c.kind === 'window')).toHaveLength(135);
  expect(patrol).toHaveLength(24);
  expect(
    locked
      .filter((c) => !patrol.includes(c))
      .map((c) => c.id.split(':').at(-1))
      .sort()
  ).toEqual(
    [
      'A',
      'B',
      'C',
      'E',
      'bell-nave',
      'script-rectory',
      'reader-alms',
      'sRef-sWalk',
      'sCat-sWalk',
      'sWalk-rStudy',
      'rStudy-rBed',
      'tWalk-alms3',
      'court-clerk',
      'court-civic',
      'receive-guild',
      'market-count',
      'mWalk-count3',
      'keeper-cash6',
      'hot-hall',
      'return-hall',
      'hall-solar',
      'house-solar',
      'dress-lord',
      'staff-guest',
      'inn3-west3',
      'inn3-east3',
      'inn6-west6',
      'inn6-east6',
      'patterns-weaver',
      'cart-parts',
      'watch-parts',
      'bell-entry-2',
      'rectory-entry-4',
      'soup-entry-6',
      'clerk-entry-11',
      'civic-entry-12',
      'receive-entry-14',
      'store-entry-19',
      'return-entry-21',
      'solar-entry-22',
      'bulk-entry-23',
      'laundry-entry-24',
      'staff-entry-26',
      'grain-entry-28',
      'grain-entry-29',
      'parts-entry-33',
      'guard-entry-34',
      'hub-entry-0',
    ].sort()
  );
  for (const c of locked.filter((c) => c.ends[0].mapId === c.ends[1].mapId)) {
    const end = c.ends[0];
    expect(() => initial.planConnection(c.id, end.mapId, point(end))).toThrow(/locked/i);
  }
});

test('the alarm ladder, short flights, continuing watch landings and diagonal watch entrance work in both directions', () => {
  const stairs = saved.connections.filter((c) => /:(?:stair|ladder):MU\d+$/.test(c.id));
  expect(stairs).toHaveLength(29);
  for (const c of stairs)
    for (const [i, end] of c.ends.entries()) {
      const plan = open.planConnection(c.id, end.mapId, point(end));
      expect(plan.targetMapId).toBe(c.ends[1 - i].mapId);
      expect(plan.costFeet).toBeGreaterThan(5);
      if (c.kind === 'ladder') {
        // Both ends must be walkable floors. A 30-foot Scout cannot stop in
        // midair or spend another turn on an unsupported rung.
        expect(plan.costFeet).toBe(30);
        expect(plan.connectionMotion).toBe('ladder');
      }
    }
  const door = saved.logicalPassages.find((c) => c.id.endsWith(':hub-entry-0'));
  const assets = playerRenderAssets(open, door.ends[1].mapId);
  const entry = assets.logicalPassages.find((p) => p.id === door.id).door.approachFeet;
  const room = open.getMapSnapshot(door.ends[1].mapId);
  const plan = open.planLogicalPassage(door.id, room.id, mapFeetToLocalWorld(room, entry));
  expect(plan.doorwayYaw).toBeCloseTo(-Math.PI / 4);
  expect(plan.targetMapId).toBe(saved.view.mapId);
});

test('a player at either ladder mount can see the other landing and use the same physical ladder', () => {
  const ladder = saved.connections.find((c) => c.kind === 'ladder');
  for (const end of ladder.ends) {
    const visibleMapIds = visiblePlayerMapIds(initial, { mapId: end.mapId, world: point(end) });
    const assets = playerRenderAssets(initial, end.mapId, { visibleMapIds });
    expect(() => validatePlayerAssets(assets)).not.toThrow();
    expect(assets.connections).toContainEqual(
      expect.objectContaining({ id: ladder.id, kind: 'ladder' })
    );
  }
});

test.each([0, 1])(
  'the visible alarm rungs on level %i are selectable but not through other scenery',
  (level) => {
    const ladder = saved.connections.find((c) => c.kind === 'ladder');
    const end = ladder.ends[level];
    const scene = new three.Scene();
    const camera = new three.PerspectiveCamera(45, 1, 0.1, 100);
    const rung = new three.Mesh(new three.BoxGeometry(0.36, 0.04, 0.04));
    rung.name = `Placeables:hearthfold-minster-alarm-ladder-${level}`;
    rung.position.copy(point(end)).add(new three.Vector3(0, 0.9, level ? -0.18 : 0.09));
    scene.add(rung);
    camera.position.copy(rung.position).z += 2;
    camera.lookAt(rung.position);
    camera.updateMatrixWorld(true);
    scene.updateMatrixWorld(true);
    const picking = new PickingService({
      gameManager: {
        campaignWorld: initial,
        campaignMapId: end.mapId,
        spatial: { tileWorldSize: initial.getMapSnapshot(end.mapId).grid.tileWorldSize },
        terrainEngine: { geometry: initial.getMapGeometry(end.mapId) },
        is3DModeActive: () => true,
        threeSceneManager: {
          three,
          scene,
          camera,
          canvas: { getBoundingClientRect: () => ({ left: 0, top: 0, width: 200, height: 200 }) },
        },
      },
    });
    expect(picking.pickConnectionSync(100, 100)?.connection.id).toBe(ladder.id);
    rung.visible = false;
    expect(picking.pickConnectionSync(100, 100)).toBeNull();
    rung.visible = true;
    const screen = rung.clone();
    screen.name = 'Placeables:screen';
    screen.position.z += 1;
    scene.add(screen);
    scene.updateMatrixWorld(true);
    expect(picking.pickConnectionSync(100, 100)).toBeNull();
    rung.geometry.dispose();
    rung.material.dispose();
  }
);

test.each(['bell4', 'b1', 'b2'])(
  'each open well on %s shows its own descending flight and no hidden floor',
  (name) => {
    const map = saved.maps.find((m) => m.id.endsWith(`:minster:${name}`));
    const geometry = initial.getMapGeometry(map.id);
    const projection = new MapProjectionTerrain({
      campaignWorld: initial,
      campaignMapId: map.id,
      spatial: { tileWorldSize: map.grid.tileWorldSize },
      terrainEngine: { geometry, onChanged: () => () => {} },
      threeSceneManager: { three, scene: new three.Scene() },
    });
    try {
      projection._updateInteriorWalls(true);
      const wells = map.terrain.geometry.volumes.filter(
        (v) => v.operation === 'subtract' && v.id.includes(':well:')
      );
      expect(wells).toHaveLength(name === 'bell4' ? 1 : 2);
      for (const {
        bounds: { min, max },
      } of wells) {
        const center = mapFeetToLocalWorld(map, {
          x: (min.x + max.x) / 2,
          y: 0,
          z: (min.z + max.z) / 2,
        });
        const heights = Array.from({ length: 16 }, (_, i) => {
          const a = ((i + 0.5) * Math.PI) / 8;
          const origin = new three.Vector3(
            center.x + 0.36 * Math.cos(a),
            1,
            center.z + 0.36 * Math.sin(a)
          );
          const ray = new three.Raycaster(origin, new three.Vector3(0, -1, 0));
          const hit = ray.intersectObject(projection.walls, true)[0];
          expect(hit).toBeDefined();
          return hit.point.y;
        });
        expect(Math.min(...heights)).toBeLessThan(-1);
        expect(Math.max(...heights)).toBeGreaterThan(-0.15);
        const edge = mapFeetToLocalWorld(map, { x: min.x, y: 0, z: (min.z + max.z) / 2 });
        const outside = new three.Raycaster(
          new three.Vector3(edge.x - 1.05, 1, center.z),
          new three.Vector3(1, -1, 0).normalize()
        );
        expect(outside.intersectObject(projection.walls, true)).toHaveLength(0);
      }
      projection.gm.playerVisibleMapIds = new Set([map.id]);
      projection._updateInteriorWalls(true);
      expect(projection.walls.visible).toBe(false);
    } finally {
      projection.dispose();
    }
  }
);

test('the two sides of a shared bedroom partition lead to the opposite landing on the same floor', () => {
  const { id, ends } = saved.connections.find((c) => c.id.endsWith(':inn3-east3'));
  for (const [i, end] of ends.entries()) {
    expect(open.planConnection(id, end.mapId, point(end))).toMatchObject({
      targetMapId: end.mapId,
      targetWorld: point(ends[1 - i]),
    });
  }
});

test('browsing a shaft or an undercity flight frames the landing, not the middle of the board', () => {
  const flights = saved.connections.filter((c) => c.kind === 'stairs' && /:stair:S\d$/.test(c.id));
  expect(flights).toHaveLength(4);
  for (const c of [...shafts, ...flights])
    for (const [i, end] of c.ends.entries()) {
      const gm = { campaignWorld: initial, campaignMapId: end.mapId };
      const destination = c.ends[1 - i];
      expect(getConnectionTravelOption(gm, null, c.id)).toMatchObject({
        viewOnly: true,
        targetMapId: destination.mapId,
        targetWorld: point(destination),
      });
    }
});

test('all seven hatches charge for the climb, keep affordable stops on real treads and carry both directions', () => {
  expect(shafts).toHaveLength(7);
  for (const p of shafts) {
    const [lower, upper] = p.ends;
    for (const end of p.ends) {
      const start = point(end);
      expect(() => initial.planLogicalPassage(p.id, end.mapId, start)).toThrow(/closed/i);
      expect(
        nearbyDoors(initial, { mapId: end.mapId, world: start }).some((d) => d.id === p.id)
      ).toBe(true);
      const result = open.planLogicalPassage(p.id, end.mapId, start);
      expect(result.targetMapId).toBe(end === lower ? upper.mapId : lower.mapId);
      expect(result.costFeet).toBeGreaterThan(30);
      expect(result.partial).toBe(false);
      expect(() =>
        open.planLogicalPassage(p.id, end.mapId, start, {
          occupants: [{ mapId: result.targetMapId, world: result.targetWorld }],
        })
      ).toThrow(/creature|no longer has clear supported floor/i);
    }
    const partial = open.planLogicalPassage(p.id, lower.mapId, point(lower), { allowanceFeet: 12 });
    expect(partial).toMatchObject({ partial: true, targetMapId: lower.mapId });
    expect(partial.costFeet).toBeLessThanOrEqual(12);
    expect(partial.targetPose.surfaceId).toContain(`${p.id}:step-`);
    const resumed = open.planLogicalPassage(p.id, lower.mapId, partial.targetWorld, {
      allowanceFeet: 30,
    });
    expect(resumed).toMatchObject({ partial: false, targetMapId: upper.mapId });
    expect(resumed.costFeet + partial.costFeet).toBeCloseTo(
      open.planLogicalPassage(p.id, lower.mapId, point(lower)).costFeet
    );
  }
});

function undercityView(world, level, at, other) {
  const map = saved.maps.find((m) => m.id.endsWith(`:minster:b${level}`));
  const feet = ([x, z]) => campaignToMapFeet(map, { x: x / 0.3, y: map.originFeet.y, z: z / 0.3 });
  const creatures = [at, other].map((site, i) => ({
    id: `token-${i}`,
    characterId: `character-${i}`,
    mapId: map.id,
    pose: { kind: 'ground', world: mapFeetToLocalWorld(map, feet(site)) },
  }));
  const view = playerCreatureVisibility({
    world,
    creatures,
    ownedIds: ['character-0'],
    publishedIds: [map.id],
  });
  const assets = playerRenderAssets(world, map.id, view);
  validatePlayerAssets(assets);
  const publicFloor = new PublicPlayerLocation(assets).getMapGeometry(map.id);
  const support = (site, geometry = publicFloor) => {
    const { x, z } = feet(site);
    return geometry.findSupport(x, z, { belowFeet: 0 })?.id;
  };
  const full = world.getMapGeometry(map.id);
  expect(support(other, full)).toBeDefined();
  expect(support(at)).toBe(support(at, full));
  const hasWall = (site) => {
    const { x, z } = feet(site);
    return publicFloor.getSolidSpansAt(x, z).some((s) => s.top > 6);
  };
  return { assets, support, hasWall, actors: view.visible.map((t) => t.id) };
}

test.each([
  [1, [29.18, 30], [-42, -37], 'D'],
  [2, [-24, 6.5], [33.5, -8], null],
  [3, [-3, 7], [20, 22], null],
])(
  'a B%i observer gets the occupied area, not the rest of the continuous board',
  (level, at, other, stair) => {
    const { assets, actors, support } = undercityView(initial, level, at, other);
    expect(support(other)).toBeUndefined();
    expect(actors).toEqual(['token-0']);
    expect(assets.connections).toEqual([]);
    expect(assets.doorPanels).toEqual([]);
    expect((assets.logicalPassages || []).map((p) => p.id.split(':').at(-1))).toEqual(
      stair ? [stair] : []
    );
    if (stair === 'D') {
      const [map] = assets.maps;
      expect(map.terrain.placeables.some((p) => p.modelKey.includes('sarcophagus'))).toBe(false);
      expect(map.stairNavigationPoints).toEqual(
        initial.getPlannedStairLayout(`${map.id}:stair:D`).lowerPath.slice(0, -1)
      );
      expect(support([28, 26.5])).toBeDefined();
      expect(support([23, 23])).toBeDefined();
    }
  }
);

test.each([
  [1, [40, 28], [-42, -37]],
  [1, [62, 46], [-42, -37]],
  [2, [11, 9.5], [-24, 10]],
  [2, [-24, 10], [11, 9.5]],
])(
  'a guest can stand on the restored B%i paving at %j without seeing a distant room',
  (level, at, other) => {
    const { support, actors } = undercityView(initial, level, at, other);
    expect(support(at)).toMatch(/:floor:\d+$/);
    expect(support(other)).toBeUndefined();
    expect(actors).toEqual(['token-0']);
  }
);

test.each([
  ['S1', [28, 0], [30, -12.5], [26.18, -16]],
  ['S2', [-30.75, 26.25], [-29, 26], [-26.28, 31.2]],
])(
  '%s appears only once the gallery opens onto its usable landing',
  (stair, at, entrance, landing) => {
    const gallery = undercityView(initial, 1, at, landing);
    expect(gallery.support(entrance)).toBeDefined();
    expect(gallery.support(landing)).toBeUndefined();
    expect(gallery.assets.logicalPassages).toEqual([]);
    const room = undercityView(initial, 1, entrance, at);
    expect(room.support(landing)).toBeDefined();
    expect(room.assets.logicalPassages.map((p) => p.id.split(':').at(-1))).toEqual([stair]);
    if (stair === 'S1') expect(room.support(at)).toBeUndefined();
  }
);

test.each([
  [
    [-42, -37],
    [-38.41, -38],
  ],
  [
    [44, -44],
    [43, -40.91],
  ],
])('a closed door keeps the adjacent masonry intact from inside %j', (at, wall) => {
  const room = undercityView(initial, 1, at, [28, 26.5]);
  expect(room.hasWall(wall)).toBe(true);
});

test('a closed same-board door ends sight on either side; opening it reveals a supported crossing', () => {
  for (const door of saved.connections.filter(
    (c) => c.kind === 'door' && c.feature.mapId.endsWith(':minster:b1')
  )) {
    const sites = door.ends.map(({ mapId, positionFeet }) => {
      const p = mapFeetToCampaign(initial.getMapSnapshot(mapId), positionFeet);
      return [p.x * 0.3, p.z * 0.3];
    });
    for (const [i, at] of sites.entries()) {
      const other = sites[1 - i];
      const closed = undercityView(initial, 1, at, other);
      expect(closed.assets.doorPanels.map((p) => p.id)).toEqual([door.id]);
      expect(closed.actors).toEqual(['token-0']);
      expect(closed.support(other)).toBeUndefined();
      const opened = undercityView(open, 1, at, other);
      expect(opened.assets.connections.map((c) => c.id)).toEqual([door.id]);
      expect(opened.support(other)).toBeDefined();
      expect(opened.actors).toEqual(['token-0', 'token-1']);
    }
  }
});

test('moving a landing inside the same grid square breaks the registered column or well', () => {
  const entry = shafts.find((p) => p.castleStair === 'D');
  for (const [index, end] of entry.ends.entries()) {
    const shifted = JSON.parse(JSON.stringify(entry));
    shifted.ends[index].landingFeet.x += 0.25;
    expect(() => validateLogicalPassages([shifted], saved.maps)).toThrow(/logical map passages/);
    const assets = playerRenderAssets(initial, end.mapId);
    expect(() => validatePlayerAssets(assets)).not.toThrow();
    assets.logicalPassages.find((p) => p.id === entry.id).landingFeet.x += 0.25;
    expect(() => validatePlayerAssets(assets)).toThrow(/floor connection/);
  }
  expect(() => validateLogicalPassages([{ ...entry, castleStair: 'E' }], saved.maps)).toThrow(
    /logical map passages/
  );
});

test('a closed lid supports the Scout; an open well exposes only its own registered lower treads', () => {
  for (const hatch of initial.getInteriorHatches().filter((h) => h.mapped)) {
    const map = initial.getMapSnapshot(hatch.mapId);
    const flight = open.getPlannedStairLayout(hatch.id);
    const top = flight.lowerPath.at(-2);
    const position = mapFeetToCampaign(map, {
      x: hatch.upper.xFeet + top.x - hatch.lower.xFeet,
      z: hatch.upper.zFeet + top.z - hatch.lower.zFeet,
      y: hatch.bounds.max.y + 3,
    });
    expect(initial.findSupportBelow(position, { mapId: map.id })).toMatchObject({
      surfaceId: `hatch:${hatch.id}`,
      mapId: map.id,
    });
    const below = open.findSupportBelow(position, { mapId: map.id });
    expect(below?.mapId).toBe(hatch.lowerMapId);
    expect(below.surfaceId).toContain(`${hatch.id}:step-`);
    expect(below.shaftColumns.map((s) => s.mapId)).toEqual([map.id, hatch.lowerMapId]);
    expect(below.positionFeet.y).toBeCloseTo(map.originFeet.y + hatch.bounds.max.y - 0.4);
  }
});

test('the lid cannot be lifted under a creature or closed through a creature on a tread', () => {
  const h = initial.getInteriorHatches().find((h) => h.id.endsWith(':stair:D'));
  const occupied = (world, mapId, p, surfaceId) => {
    const creature = {
      ...sceneState().creatures[0],
      mapId,
      gridX: Math.floor(p.x / 5),
      gridY: Math.floor(p.z / 5),
      pose: {
        kind: 'ground',
        world: mapFeetToLocalWorld(world.getMapSnapshot(mapId), p),
        surfaceId,
      },
    };
    return CampaignWorld.fromScene({ ...world.save(), creatures: [creature] }, context);
  };
  const onLid = occupied(
    initial,
    h.mapId,
    { x: h.upper.xFeet, y: h.bounds.max.y, z: h.upper.zFeet },
    `hatch:${h.id}`
  );
  expect(() => onLid.setDoorState(h.id, { open: true })).toThrow(/off the hatch/i);
  const p = open.getPlannedStairLayout(h.id).lowerPath.at(-2);
  const top = open.getMapGeometry(h.lowerMapId).findSupport(p.x, p.z, { belowFeet: p.y + 1e-5 });
  const onStep = occupied(open, h.lowerMapId, p, top.id);
  expect(() => onStep.setDoorState(h.id, { open: false })).toThrow(/in the hatch/i);
});

test('player previews clip to the actual open watch decks, not to street level', () => {
  const closed = playerRenderAssets(initial, saved.view.mapId);
  expect(closed.logicalPassages.some((p) => p.stairRelief)).toBe(false);
  const assets = playerRenderAssets(open, saved.view.mapId);
  const wells = assets.logicalPassages.filter((p) => p.stairRelief);
  expect(wells).toHaveLength(4);
  expect(() => validatePlayerAssets(assets)).not.toThrow();
  expect(assets.maps.some((m) => m.id.endsWith(':b1'))).toBe(false);
  const bad = JSON.parse(JSON.stringify(assets));
  bad.logicalPassages.find((p) => p.stairRelief).stairRelief.positions[1] += 100;
  expect(() => validatePlayerAssets(bad)).toThrow(/floor connection/i);
});
