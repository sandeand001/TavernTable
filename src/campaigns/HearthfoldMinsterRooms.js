import {
  MINSTER_FLOORS,
  MINSTER_INSIDE,
  MINSTER_JOINS,
  MINSTER_PLOTS,
  MINSTER_SPIRALS,
  MINSTER_SHAFTS,
} from '../config/assets/HearthfoldMinsterPlan.js';
import {
  MINSTER_ALARM_LADDER,
  minsterLadderModel,
} from '../config/assets/HearthfoldMinsterWatchAssets.js';
import { COMPACT_SPIRAL_STAIR } from '../config/terrain/TerrainConstants.js';
import { hearthfoldAuthoredPlacement } from '../terrain/generation/HearthfoldPlacements.js';
import { mapFeetToCampaign } from './CampaignCoordinates.js';
import { alderTurretCircle } from './HearthfoldAlderExterior.js';
import { ALDER_KEEP_DOORS } from './HearthfoldAlderFittings.js';
import { windowProfileShape } from './HearthfoldAlderWindows.js';
import { aperture, casement, courtyardDoor } from './HearthfoldBaileyRooms.js';
import {
  castleArea,
  castleVolume as volume,
  castleWall,
  castleRect as rect,
  castlePoint,
  addCastleStair,
  castleContains,
} from './HearthfoldCastleAssembly.js';
import { mappedCastleStair } from './HearthfoldMappedStair.js';

const stone = { layerId: 'castle', materialStyle: 'stone', materialColor: 0x998b76 };
const timber = { layerId: 'castle', materialStyle: 'timber', materialColor: 0x734d34 };
const plank = { ...timber, layerId: 'ground', materialColor: 0xa77a50 };
const paving = { ...stone, layerId: 'ground', materialColor: 0xb5a88f };
const transform = ([x, z]) => [x * MINSTER_INSIDE, z * MINSTER_INSIDE];
const plots = new Map(MINSTER_PLOTS.map((plot) => [plot.id, plot]));
const eps = 1e-6;
const timberRanges = new Set([
  'pilgrim',
  'soup',
  'school',
  'reader',
  'alms',
  'guest',
  'staff',
  'loom',
  'cart',
  'parts',
  'grain',
  'solar',
  'laundry',
]);

function height(host, bottom) {
  const next = MINSTER_FLOORS.find((f) => f.hosts.includes(host) && f.elevation > bottom);
  return next ? next.elevation - 0.18 : plots.get(host).rise;
}

// Break collinear runs at every return. A long room can adjoin two smaller
// ones: the common stretch gets one partition, the rest an inward lining.
function buildWalls(state, zones) {
  const lines = new Map();
  const y = state.elevation;
  let n = 0;
  const add = (a, b, head, material, inside) => {
    volume(
      state,
      `${state.map.id}:wall:${n++}`,
      castleWall(a, b, inside ? 0.13 : 0.16, inside),
      y,
      head,
      material
    );
  };
  for (const { points, host } of zones) {
    const head = height(host, y);
    const material = timberRanges.has(host) ? timber : stone;
    for (const [index, a] of points.entries()) {
      const b = points[(index + 1) % points.length];
      const along = Math.abs(a[0] - b[0]) < eps ? 1 : 0;
      if (Math.abs(a[1 - along] - b[1 - along]) > eps) {
        add(a, b, head, material, points);
        continue;
      }
      const wall = a[1 - along];
      const key = `${along}:${wall.toFixed(6)}`;
      if (!lines.has(key)) lines.set(key, []);
      lines.get(key).push({
        along,
        wall,
        min: Math.min(a[along], b[along]),
        max: Math.max(a[along], b[along]),
        head,
        points,
        material,
      });
    }
  }
  for (const runs of lines.values()) {
    const { along, wall } = runs[0];
    const p = (u) => (along ? [wall, u] : [u, wall]);
    const breaks = [...new Set(runs.flatMap(({ min, max }) => [min, max]))].sort((a, b) => a - b);
    for (let i = 1; i < breaks.length; i++) {
      const lo = breaks[i - 1],
        hi = breaks[i];
      if (hi - lo < eps) continue;
      const active = runs.filter((r) => r.min <= lo + eps && r.max >= hi - eps);
      if (!active.length) continue;
      const first = active[0];
      const shared = active.length > 1;
      add(
        p(lo),
        p(hi),
        Math.min(...active.map((r) => r.head)),
        shared ? timber : first.material,
        shared ? null : first.points
      );
      if (shared && Math.abs(first.head - active[1].head) > eps) {
        const [low, high] = active.sort((a, b) => a.head - b.head);
        volume(
          state,
          `${state.map.id}:wall:${n++}`,
          castleWall(p(lo), p(hi), 0.13, high.points),
          low.head,
          high.head,
          high.material
        );
      }
    }
  }
}

function greatHall(state) {
  const prefix = state.map.id;
  const [l, s, r, n] = plots.get('hall').box.map((v) => v * MINSTER_INSIDE);
  const mid = (l + r) / 2;
  const truss = (id, profile, a, b, material) => {
    const shape = windowProfileShape(profile, a, b, (x, y, z) => castlePoint(state, [x, z], y));
    const bound = (op) =>
      Object.fromEntries(
        ['x', 'y', 'z'].map((axis) => [axis, op(...shape.vertices.map((p) => p[axis]))])
      );
    state.geometry.addSolid({
      id: `${prefix}:${id}`,
      shape,
      bounds: { min: bound(Math.min), max: bound(Math.max) },
      ...material,
    });
  };
  for (const [i, edge] of [l, r].entries()) {
    truss(
      `roof:${i}`,
      [
        [edge, 8],
        [mid, 13.8],
        [mid, 14],
        [edge, 8.2],
      ],
      s,
      n,
      { ...timber, layerId: 'roof' }
    );
    truss(
      `wall:${i + 4}`,
      [
        [l, 8],
        [r, 8],
        [mid, 13.8],
      ],
      i ? n - 0.13 : s,
      i ? n : s + 0.13,
      stone
    );
  }
  for (const [i, row] of [13.146666666666665, 16.23333333333333].entries()) {
    const z = row * MINSTER_INSIDE;
    volume(state, `${prefix}:tie:${i}`, rect(l, z - 0.18, r, z + 0.18), 7.6, 7.98, timber);
    for (const [j, edge] of [l, r].entries())
      truss(
        `brace:${i}:${j}`,
        [
          [edge, 7.68],
          [mid, 13.48],
          [mid, 13.8],
          [edge, 8],
        ],
        z - 0.15,
        z + 0.15,
        timber
      );
  }
}

function floorName({ hosts, elevation, zones }) {
  const building = hosts.map((id) => plots.get(id).name).join(' & ');
  // A building's lower storeys can share a board with a different neighbour.
  const below = MINSTER_FLOORS.filter((f) => f.hosts.includes(hosts[0]) && f.elevation < elevation);
  if (!below.length && hosts[0] !== 'hub') return building;
  const purpose = zones.length === 1 && zones[0].name !== building ? `: ${zones[0].name}` : '';
  return `${building} - Floor ${below.length + 1}${purpose}`;
}

export function minsterFloor(owner, floor) {
  const { elevation: y, id } = floor;
  const zones = floor.zones.map(({ id, name, host, poly }) => ({
    id,
    name,
    host,
    points: poly.map(transform),
    holes: [],
  }));
  const state = castleArea(
    owner,
    id,
    floorName(floor),
    y,
    zones.flatMap((r) => r.points),
    true,
    'minster'
  );
  for (const host of floor.hosts) {
    const plot = plots.get(host);
    const material = timberRanges.has(host) || (y > 0.2 && plot.rise <= 9) ? plank : paving;
    const slabs =
      host === 'nave'
        ? [
            rect(-46, -48, -38, -28),
            [
              [-46, -28],
              [-38, -28],
              [-38.5, -27.8],
              [-45.5, -27.8],
            ],
            plot.poly.slice(3, -1),
          ]
        : [plot.poly];
    for (const [index, poly] of slabs.entries())
      volume(
        state,
        `${state.map.id}:${host}:${index}:floor`,
        poly.map(transform),
        y - 0.18,
        y,
        material
      );
  }
  buildWalls(state, zones);
  if (id === 'hall') greatHall(state);
  for (const room of zones) {
    const down = MINSTER_SPIRALS.find((link) => link.upper === room.id);
    if (!down) continue;
    const [x, z] = transform(down.point);
    const hole = alderTurretCircle({ x, z }, COMPACT_SPIRAL_STAIR.radiusFeet * 0.3);
    room.holes.push(hole);
    volume(state, `${state.map.id}:${room.id}:well:0`, hole, y - 0.2, y + 0.002, {}, true);
  }
  return zones.map((room) => [room.id, { state, room, transform }]);
}

export function joinMinsterRooms(scene, rooms, join) {
  const { a, b, x, z, dx, dz, inB, hinge, arch, locked } = join;
  const first = rooms.get(a),
    second = rooms.get(b);
  const id = `${first.state.map.id}:door:${a}-${b}`;
  const center = transform([x, z]);
  const width = arch ? 2.4 : 1.68;
  const same = first.state === second.state;
  const ends = [first, second].map((record, i) => {
    const { state, room } = record;
    if (!same) {
      const [cx, cz] = center,
        w = dx ? 0.16 : width / 2,
        d = dz ? 0.16 : width / 2;
      volume(
        state,
        `${id}:sill:${i}`,
        rect(cx - w, cz - d, cx + w, cz + d),
        state.elevation - 0.18,
        state.elevation,
        paving
      );
    }
    if (!i || !same)
      aperture(
        record,
        i ? `${id}:other` : id,
        center,
        dx ? 'east' : 'south',
        width,
        arch ? 2.7 : 2.42
      );
    const step = i ? 1.09 : -1.09;
    const p = [center[0] + dx * step, center[1] + dz * step];
    if (!castleContains(room.points, p)) throw new Error(`Missing ${room.name} landing for ${id}`);
    return { mapId: state.map.id, positionFeet: castlePoint(state, p, state.elevation) };
  });
  if (arch) return;
  if (!inB) ends.reverse();
  scene.connections.push({
    id,
    kind: 'door',
    name: `${first.room.name} - ${second.room.name}`,
    doorProfile:
      hinge === (inB ? 1 : -1) ? ALDER_KEEP_DOORS.service : ALDER_KEEP_DOORS['service-entry'],
    open: false,
    locked,
    feature: { mapId: first.state.map.id, volumeIds: [id] },
    ends,
    pathFeet: [],
  });
}

function alarmLadder(scene, rooms) {
  const { state: lower } = rooms.get('bell4'),
    { state: upper } = rooms.get('bell8');
  const [cx, cz] = transform([-48, -40]);
  const x = cx - 1.52,
    z = cz - 1.12360271438956;
  const id = `${lower.map.id}:${MINSTER_ALARM_LADDER}`;
  const hole = rect(x - 0.51, z + 0.48, x + 0.51, z + 1.97);
  volume(upper, `${upper.map.id}:alarm:well:0`, hole, 7.8, 8.002, {}, true);
  const rails = [];
  for (const [i, state] of [lower, upper].entries()) {
    state.map.terrain.placeables.push(
      hearthfoldAuthoredPlacement(
        state.map,
        minsterLadderModel(i),
        castlePoint(state, [x, z], 4),
        0,
        'path'
      )
    );
    for (const sign of [-1, 1]) {
      const rx = x + sign * 0.282;
      const h = i ? 1.41 : 0,
        top = i ? 10.36 : 8,
        end = i ? 2.25 : 1.41;
      const rail = `${id}:${i}:${sign}`;
      const profile = [
        [z + h - 0.025, state.elevation],
        [z + h + 0.025, state.elevation],
        [z + end + 0.025, top],
        [z + end - 0.025, top],
      ];
      state.geometry.addSolid({
        id: rail,
        ...timber,
        bounds: {
          min: castlePoint(state, [rx - 0.032, z + h - 0.025], state.elevation),
          max: castlePoint(state, [rx + 0.032, z + end + 0.025], top),
        },
        shape: windowProfileShape(profile, rx - 0.032, rx + 0.032, (v, y, u) =>
          castlePoint(state, [u, v], y)
        ),
      });
      if (!i) rails.push(rail);
    }
  }
  const rung = (y) => [x, z + 0.34 + (y - 4) * 0.354];
  // Walk to the foot before climbing. At the head, step clear of the
  // cut-out onto the deck; the rest of the landing is normal walking.
  const top = [x, rung(8)[1] + 0.4];
  scene.connections.push({
    id,
    name: 'Belfry alarm ladder',
    kind: 'ladder',
    feature: { mapId: lower.map.id, volumeIds: rails },
    ends: [
      { mapId: lower.map.id, positionFeet: castlePoint(lower, rung(4), 4) },
      { mapId: upper.map.id, positionFeet: castlePoint(upper, top, 8) },
    ],
    pathFeet: Array.from({ length: 8 }, (_, i) => {
      const y = 4 + (i + 1) / 2;
      return mapFeetToCampaign(lower.map, castlePoint(lower, rung(y), y));
    }),
  });
}

export function connectMinsterFacade(scene, outside, record, bay, i) {
  const { state } = record;
  if (bay.window) {
    casement(scene, outside, record, { ...bay, inwardLining: true }, `${state.map.id}:window:${i}`);
    return;
  }
  const { x, z, dx, dz, width, height, side, cut } = bay;
  const id = `${state.map.id}:door:${bay.tag}`;
  if (bay.host !== 'hub') {
    courtyardDoor(scene, outside, record, { ...bay, entry: { width, height, inset: 0 } }, id);
    return;
  }
  const [cx, cz] = transform([x, z]);
  const points = rect(-width / 2, -0.26, width / 2, 0.26).map(([u, v]) => [
    cx + u * dz + v * dx,
    cz - u * dx + v * dz,
  ]);
  volume(state, id, points, state.elevation, state.elevation + height, {}, true);
  const end = (s, at, side, apertureId, y) => {
    const point = castlePoint(s, at, y);
    const alongZ = ['east', 'west'].includes(side);
    return {
      mapId: s.map.id,
      side,
      offsetFeet: 5 * Math.floor((alongZ ? point.z : point.x) / 5),
      wallFeet: alongZ ? point.x : point.z,
      heightFeet: point.y,
      apertureId,
    };
  };
  const opposite = { north: 'south', south: 'north', east: 'west', west: 'east' };
  scene.logicalPassages.push({
    version: 2,
    id,
    kind: 'door',
    locked: bay.locked,
    open: false,
    ends: [
      end(outside, [x, z], opposite[side], cut, bay.y),
      end(state, [cx, cz], side, id, state.elevation),
    ],
  });
}

function shaftGuard(state, shaft, at) {
  const { dx, dz, deck, id } = shaft;
  const point = ([a, b]) => [at[0] + dx * a - dz * b, at[1] + dz * a + dx * b];
  const prefix = `${state.map.id}:rim:${id}`;
  const posts = [
    [-1, -1],
    [-1, 1],
    [1, -1],
    [1, 1],
    [1, -0.47],
    [1, 0.47],
  ];
  for (const [i, [x, z]] of posts.entries())
    volume(
      state,
      `${prefix}:post:${i}`,
      rect(x - 0.025, z - 0.025, x + 0.025, z + 0.025).map(point),
      deck,
      deck + 0.93,
      timber
    );
  for (const [i, box] of [
    [-1, -1.025, 1, -0.975],
    [-1, 0.975, 1, 1.025],
    [-1.025, -1, -0.975, 1],
    [0.975, -1, 1.025, -0.47],
    [0.975, 0.47, 1.025, 1],
  ].entries())
    volume(state, `${prefix}:rail:${i}`, rect(...box).map(point), deck + 0.87, deck + 0.93, timber);
}

export function installMinsterShaft(scene, shaft, lower, upper) {
  const { id, point, deck, upperFloor, yaw, name } = shaft;
  const head = upperFloor === 'street' ? point : transform(point);
  const foot = deck ? transform(point) : point;
  const [x, z] = head;
  const { state, room } = upper;
  if (!deck) {
    const hole = rect(x - 0.945, z - 0.945, x + 0.945, z + 0.945);
    room.holes.push(hole);
    volume(
      state,
      `${state.map.id}:well:${id}`,
      hole,
      upperFloor === 'street' ? -4 : -0.2,
      0,
      { throughTerrain: true },
      true
    );
    shaftGuard(state, shaft, head);
  }
  const stair = addCastleStair(
    {
      id,
      lower: 'foot',
      upper: 'head',
      point: foot,
      exitPoint: head,
      yaw,
      guarded: true,
      roof: deck > 0,
      sharedLanding: deck > 0,
      hatchedCellar: !deck,
      landingFeet: 1.82 / 0.3,
    },
    new Map([
      ['foot', lower],
      ['head', upper],
    ])
  );
  if (!stair.pathFeet.length) throw new Error(`No flight to ${name}`);
  scene.logicalPassages.push(mappedCastleStair(stair, shaft));
}

export function buildMinsterRooms(scene, owner, outside, below) {
  const rooms = new Map(MINSTER_FLOORS.flatMap((floor) => minsterFloor(owner, floor)));
  for (const join of MINSTER_JOINS) joinMinsterRooms(scene, rooms, join);
  for (const [i, bay] of outside.openings.entries())
    connectMinsterFacade(scene, outside, rooms.get(bay.room), bay, i);
  alarmLadder(scene, rooms);
  for (const link of MINSTER_SPIRALS) {
    const roof = MINSTER_SHAFTS.find((s) => s.lower === link.upper);
    const nextYaw = MINSTER_SPIRALS.find((f) => f.lower === link.upper)?.yaw ?? roof?.yaw;
    scene.connections.push(
      addCastleStair(
        {
          ...link,
          point: transform(link.point),
          nextYaw,
          guarded: true,
          landingAbove: !!roof,
          landingFeet: 1.82 / 0.3,
        },
        rooms
      )
    );
  }
  for (const shaft of MINSTER_SHAFTS) {
    const {
      lower,
      upper,
      point: [x, z],
      name,
      deck,
    } = shaft;
    const landing = rooms.get(upper) ?? {
      state: outside,
      room: { name, deck, holes: [], points: rect(x - 2.2, z - 2.2, x + 2.2, z + 2.2) },
    };
    installMinsterShaft(scene, shaft, rooms.get(lower) ?? below.get(lower), landing);
  }
  for (const state of new Set([...rooms.values()].map((r) => r.state))) {
    state.map.terrain.geometry = state.geometry.save();
    scene.maps.push(state.map);
  }
  const cellar = below.get('b1').state;
  for (const state of [outside, cellar]) state.map.terrain.geometry = state.geometry.save();
  return rooms;
}
