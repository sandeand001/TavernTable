import source from '../../../assets/data/native-castles/v1/manor.json';
import { mapFeetToLocalWorld } from '../../../src/campaigns/CampaignCoordinates.js';
import { physicalDoorCells } from '../../../src/campaigns/CampaignDoors.js';
import { ensureCampaignLocations } from '../../../src/campaigns/CampaignLocations.js';
import CampaignWorld from '../../../src/campaigns/CampaignWorld.js';
import {
  ALDER_KEEP_DOORS,
  alderSingleDoorView,
} from '../../../src/campaigns/HearthfoldAlderFittings.js';
import { castlePoint, castleRect } from '../../../src/campaigns/HearthfoldCastleAssembly.js';
import { buildMinsterUnderground } from '../../../src/campaigns/HearthfoldMinsterUnderground.js';
import { TerrainEngine } from '../../../src/terrain/TerrainEngine.js';
import { fixture } from '../../helpers/buildingDesignFixtures.js';

const plans = source.recipe.underground;
const { sewerLayout: layout } = plans[0];
const shafts = [
  ['A', [-44.1, -45.7], [-42.28, -45.7]],
  ['B', [49, -43], [47.18, -43]],
  ['C', [-43.6, 41], [-43.6, 39.18]],
  ['D', [31, 30], [29.18, 30]],
  ['E', [64.5, 40.5], [62.68, 40.5]],
];
const stops = {
  ...Object.fromEntries(layout.rooms.map((r) => [r.id, r.anchor])),
  'outfall-node': [62, 43.5],
  'minster-crypt': [-42, -37],
  'manor-cellar': [-45, 38],
  'guild-cellar': [44, -44],
  'civic-stair': [29.82, -16],
  'manor-stair': [-29.92, 31.2],
  'hall-stair': [3.18, 11],
  'lower-west-stair': [6.82, 11],
  'lower-east-stair': [28.18, -8],
};
const survey = plans.map(({ rooms }) => rooms.slice());
survey[0].push(
  { id: 'minster-crypt', points: castleRect(-38.7, -33.6, -36.6, -30.4) },
  { id: 'guild-cellar', points: castleRect(44.4, -41.2, 47.6, -39.1) },
  { id: 'manor-cellar', points: castleRect(-42.2, 38.1, -39.1, 41.3) }
);
for (const { id, level, points } of layout.rooms) {
  if (!id.endsWith('-stair')) continue;
  const [[x, z], , [u, v]] = points;
  survey[level - 1].push({ id, points: castleRect(x - 0.3, z - 0.3, u + 0.3, v + 0.3) });
}
let levels, scene, world;
beforeAll(() => {
  const input = fixture();
  input.scene.terrain.geometry = new TerrainEngine(25, 25).geometry.save();
  scene = CampaignWorld.fromScene(input.scene, input.context).save();
  ensureCampaignLocations(scene);
  const ward = scene.maps.pop();
  scene.connections = [];
  const original = JSON.stringify(plans);
  levels = buildMinsterUnderground(scene, ward, source);
  expect(JSON.stringify(plans) === original).toBe(true);
  scene.view.mapId = scene.maps[0].id;
  world = CampaignWorld.fromScene(
    {
      ...scene,
      connections: scene.connections.map((c) =>
        c.kind === 'door' ? { ...c, locked: false, open: true } : c
      ),
    },
    input.context
  );
});

test('continuous native floors keep clear surface shafts and supported two-way crossings', () => {
  expect(layout.rooms).toHaveLength(19);
  expect(layout.routes).toHaveLength(18);
  expect([...levels.keys()]).toEqual(['b1', 'b2', 'b3']);
  expect(
    scene.maps.map((m) => [m.grid.cols, m.grid.rows, Math.round(m.originFeet.y * 0.3)])
  ).toEqual([
    [84, 68, -4],
    [50, 40, -8],
    [44, 33, -12],
  ]);
  const { state } = levels.get('b1');
  for (const [, [x, z]] of shafts)
    expect(
      state.geometry.isSpaceClear({
        min: castlePoint(state, [x - 1.2, z - 1.2], -4),
        max: castlePoint(state, [x + 1.2, z + 1.2], 0),
      })
    ).toBe(true);
  expect(scene.connections.filter((c) => c.locked).map((c) => c.name[0])).toEqual([
    'A',
    'B',
    'C',
    'E',
  ]);
  expect(scene.connections).toHaveLength(8);
  for (const c of scene.connections) {
    if (c.kind === 'door') {
      expect(c.ends.every((e) => e.mapId === state.map.id)).toBe(true);
      expect(c.doorProfile).toBe(
        c.name[0] === 'E' ? ALDER_KEEP_DOORS.cell : ALDER_KEEP_DOORS.archive
      );
      expect(c.pathFeet).toEqual([]);
      expect(c.feature.volumeIds).toHaveLength(1);
      const cut = state.geometry.getVolume(c.feature.volumeIds[0]);
      expect(cut.operation).toBe('subtract');
      expect(cut.shape).toBeUndefined();
      const view = alderSingleDoorView(world, c);
      const direction = { A: -1, B: 0, C: 1, E: 1 }[c.name[0]];
      expect(view.angleRadians).toBeCloseTo((direction * Math.PI) / 2);
      expect(view.widthFeet).toBeCloseTo(6);
    } else {
      const stair = layout.stairs.find((s) => c.id.endsWith(s.marker));
      const { state: upper } = levels.get(c.ends[1].mapId.slice(-2));
      const p = castlePoint(upper, stair.point, upper.elevation);
      expect(upper.geometry.findSupport(p.x, p.z, { belowFeet: 0 })).toBeNull();
    }
    for (const [i, end] of c.ends.entries()) {
      const from = mapFeetToLocalWorld(world.getMapSnapshot(end.mapId), end.positionFeet);
      const route = world.planConnection(c.id, end.mapId, from);
      expect(route.targetMapId).toBe(c.ends[1 - i].mapId);
      expect(route.costFeet).toBeGreaterThan(0);
    }
  }
});

test('the dry rooms retain the original stock except for submerged drains, with all solid corners supported', () => {
  const models = new Map(source.models.map((m) => [m.source, m.modelKey]));
  for (const [i, { sourceRecipe }] of plans.entries()) {
    const { state } = levels.get(`b${i + 1}`);
    const { grid, terrain } = state.map;
    const drain = models.get('HF_Dun_Drain_Stone_01');
    expect(terrain.placeables.some((p) => p.modelKey === drain)).toBe(false);
    const stock = sourceRecipe
      .filter((p) => p.room)
      .map((p) => models.get(p.name))
      .filter((key) => key !== drain);
    const actual = terrain.placeables.filter((p) => stock.includes(p.modelKey));
    expect(actual.map((p) => p.modelKey).sort()).toEqual(stock.sort());
    for (const { persistedScale } of actual)
      for (const s of Object.values(persistedScale))
        expect(s).toBeCloseTo((grid.tileWorldSize * 4) / 3);
    expect(terrain.coverBounds).toHaveLength(actual.filter((p) => p.type === 'structure').length);
    const feet = 5 / grid.tileWorldSize;
    for (const { min, max } of terrain.coverBounds)
      for (const x of [min.x, max.x])
        for (const z of [min.z, max.z]) {
          const support = state.geometry.findSupport(x * feet, z * feet, {
            belowFeet: 0,
            clearanceFeet: 5,
          });
          expect(support?.heightFeet).toBeCloseTo(0);
        }
  }
});

test('the former collectors and pools have uninterrupted paving, with no run outside the service wall', () => {
  for (const { terrain } of scene.maps) {
    expect(
      terrain.geometry.volumes
        .filter(
          (v) => v.materialColor === 0x487c83 || /:(utility|collector|pool|water):/.test(v.id)
        )
        .map((v) => v.id)
    ).toEqual([]);
  }
  const { state } = levels.get('b1');
  expect(
    state.geometry.isSpaceClear({
      min: castlePoint(state, [28.5, 27.5], -4),
      max: castlePoint(state, [29.5, 28.5], 0),
    })
  ).toBe(true);
  const support = (s, at) => {
    const p = castlePoint(s, at, s.elevation);
    return s.geometry.findSupport(p.x, p.z, { belowFeet: 0, clearanceFeet: 5 })?.heightFeet;
  };
  expect(support(state, [28.8, 28])).toBeCloseTo(0);
  expect(support(state, [70, 46])).toBeUndefined();
  for (const p of [
    [40, 28],
    [62, 46],
  ])
    expect(support(state, p)).toBeCloseTo(0);
  const middle = levels.get('b2').state;
  for (const p of [
    [11, 9.5],
    [-24, 10],
  ])
    expect(support(middle, p)).toBeCloseTo(0);
});

// Project the saved, disjoint CSG faces onto a 5 cm grid. Erode the dry union
// only after subtracting the actual doors, fittings and stair reservations.
function dryFloor(level, open) {
  const { state } = levels.get(`b${level}`);
  const { map } = state;
  const width = map.grid.cols * 30;
  const size = width * map.grid.rows * 30;
  const dry = new Uint8Array(size);
  const local = ({ x, z }) => [x * 6, z * 6];
  const site = (p) => local(castlePoint(state, p, state.elevation));
  const index = (p) => {
    const [x, z] = site(p);
    return Math.floor(z) * width + Math.floor(x);
  };
  const pixel = (v) => Math.ceil(v - 0.5 - 1e-7);
  function paint(field, poly, value) {
    const zs = poly.map((p) => p[1]);
    const end = pixel(Math.max(...zs));
    for (let row = pixel(Math.min(...zs)); row < end; row++) {
      const cuts = [];
      const z = row + 0.5;
      for (let i = 0; i < poly.length; i++) {
        const [x, a] = poly[i];
        const [u, b] = poly.at(i - 1);
        if (a > z !== b > z) cuts.push(pixel(x + ((z - a) * (u - x)) / (b - a)));
      }
      cuts.sort((a, b) => a - b);
      for (let i = 1; i < cuts.length; i += 2)
        field.fill(value, row * width + cuts[i - 1], row * width + cuts[i]);
    }
  }
  const cells = world.getMapGeometry(map.id).getSolidCells();
  for (const c of cells) {
    if (Math.abs(c.bounds.max.y) > 1e-6) continue;
    const top = c.faces.find((f) => f.plane.normal.y > 0.999999);
    if (top) paint(dry, top.vertices.map(local), 1);
  }
  const plan = survey[level - 1];
  if (open) {
    const expected = new Uint8Array(size);
    for (const r of plan) paint(expected, r.points.map(site), 1);
    for (const p of levels.get(`b${level}`).room.holes) paint(expected, p.map(site), 0);
    let mismatches = 0;
    for (let i = 0; i < size; i++) if (dry[i] !== expected[i]) mismatches++;
    expect(mismatches).toBe(0);
  }
  const box = ({ min, max }, scale = 6) =>
    paint(dry, castleRect(min.x * scale, min.z * scale, max.x * scale, max.z * scale), 0);
  for (const c of cells) {
    if (c.bounds.max.y <= 1e-6 || c.bounds.min.y >= 5) continue;
    if (c.id.includes(':wall:')) {
      const bottom = c.faces.find((f) => f.plane.normal.y < -0.999999);
      if (bottom) paint(dry, bottom.vertices.map(local), 0);
    } else box(c.bounds);
  }
  for (const b of map.terrain.coverBounds) box(b, 30 / map.grid.tileWorldSize);
  if (level === 1) {
    for (const [, [x, z]] of shafts)
      paint(
        dry,
        Array.from({ length: 32 }, (_, i) => {
          const t = (i * Math.PI) / 16;
          return site([x + 0.94 * Math.cos(t), z + 0.94 * Math.sin(t)]);
        }),
        0
      );
    for (const door of scene.connections.filter((c) => c.kind === 'door'))
      for (const c of physicalDoorCells(world, door, { open }))
        if (c.bounds.min.y < 5) box(c.bounds);
  }
  const seen = new Uint8Array(size);
  const queue = new Int32Array(size);
  const ring = Array.from({ length: 31 }, (_, i) =>
    Math.floor(Math.sqrt((15 + Math.SQRT1_2) ** 2 - (i - 15) ** 2))
  );
  function erode(route) {
    seen.fill(route ? 0 : 1);
    if (route)
      for (const r of plan)
        if (
          r.id === route.from ||
          r.id === route.to ||
          r.id.startsWith(`${route.from}-to-${route.to}-`)
        )
          paint(seen, r.points.map(site), 1);
    // Restrict before erosion: a parallel gallery cannot lend width at a bend.
    for (let i = 0; i < size; i++) seen[i] &= dry[i];
    const clear = seen.slice();
    for (let i = width; i < size - width; i++) {
      if (seen[i] || !(seen[i - 1] || seen[i + 1] || seen[i - width] || seen[i + width])) continue;
      for (let j = 0; j < ring.length; j++) {
        const at = i + width * (j - 15);
        clear.fill(0, at - ring[j], at + ring[j] + 1);
      }
    }
    return clear;
  }
  let previous;
  let clear = erode();
  return (start, route) => {
    if (route !== previous) clear = erode(route);
    previous = route;
    seen.fill(0);
    let count = 0;
    const add = (i) => {
      if (clear[i] && !seen[i]) {
        seen[i] = 1;
        queue[count++] = i;
      }
    };
    add(index(start));
    for (let i = 0; i < count; i++) {
      const at = queue[i];
      add(at + 1);
      add(at - 1);
      add(at + width);
      add(at - width);
    }
    return (p) => seen[index(p)] === 1;
  };
}

test.each([1, 2, 3])(
  'a 1.5 m body reaches all B%i chambers and every gallery independently in both directions',
  (level) => {
    const halls = [
      [-24, 10],
      [11, 9.5],
      [-29.5, 6.5],
      [-18.5, 6.5],
      [-18.5, 13.5],
      [-29.5, 13.5],
      [16, 14],
      [7, 15],
      [6, 5],
      [15, 5],
    ];
    const walk = dryFloor(level, true);
    const rooms = layout.rooms.filter((r) => r.level === level);
    const reaches = walk(stops[rooms[0].id]);
    expect(rooms.filter((r) => !reaches(stops[r.id])).map((r) => r.id)).toEqual([]);
    const { map, frame } = levels.get(`b${level}`).state;
    for (const { ends } of scene.connections)
      for (const { mapId, positionFeet: p } of ends)
        if (mapId === map.id)
          expect(reaches([(p.x + frame.x) * 0.3, (p.z + frame.z) * 0.3])).toBe(true);
    if (level === 1) {
      expect(shafts.filter((s) => !reaches(s[2]))).toEqual([]);
      const service = [
        [-42, -32.2],
        [-42, -42.8],
        [-45, 44.5],
        [62.5, 40.5],
        [47.55, -44.5],
      ];
      expect(service.filter((p) => !reaches(p))).toEqual([]);
    }
    if (level === 2) expect(halls.filter((p) => !reaches(p))).toEqual([]);
    for (const route of layout.routes.filter((r) => rooms.some((m) => m.id === r.from))) {
      for (const [a, b] of [
        [route.from, route.to],
        [route.to, route.from],
      ]) {
        const has = walk(stops[a], route);
        expect([a, b, [...route.via, stops[b]].filter((p) => !has(p))]).toEqual([a, b, []]);
      }
    }
  }
);

test('only the craft entry connects to both public descents with the four barriers locked', () => {
  const locked = dryFloor(1, false);
  const fromCraft = locked(shafts[3][2]);
  expect(shafts.filter((s) => fromCraft(s[2])).map((s) => s[0])).toEqual(['D']);
  for (const p of [
    [26.18, -16],
    [-26.28, 31.2],
  ])
    expect(fromCraft(p)).toBe(true);
  for (const [marker, , foot] of shafts) {
    const entry = plans[0].accesses.find((a) => a.marker === marker);
    expect(locked(foot)(stops[entry.roomId])).toBe(true);
  }
});
