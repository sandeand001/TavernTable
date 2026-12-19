import {
  BAILEY_HOUSEHOLD,
  BAILEY_INSIDE,
  BAILEY_SUPPLY,
  BAILEY_WATCH,
  BAILEY_WATCH_EXIT,
  baileyLancetProfile,
} from '../config/assets/HearthfoldBaileyAssets.js';
import { ALDER_TURRET_ROOF } from '../config/assets/HearthfoldAlderTurretAssets.js';
import { COMPACT_SPIRAL_STAIR } from '../config/terrain/TerrainConstants.js';
import {
  ALDER_GRAND_DOOR,
  alderGrandDoorProfile,
  alderIronDoorProfile,
} from '../config/assets/HearthfoldAlderHallAssets.js';
import {
  addCastleStair,
  castleArea,
  castleContains,
  castlePoint,
  castleRect as rect,
  castleVolume as volume,
  castleWall,
  castleStairLanding,
} from './HearthfoldCastleAssembly.js';
import {
  alderTurretCircle,
  alderTurretDoorFootprint,
  alderTurretDoorPoint,
} from './HearthfoldAlderExterior.js';
import { windowProfileShape } from './HearthfoldAlderWindows.js';
import {
  ALDER_KEEP_DOORS,
  ALDER_TURRET_DOOR,
  alderMappedDoorView,
} from './HearthfoldAlderFittings.js';
import { HEARTHFOLD_HALL_DOOR_PROFILE } from './HearthfoldHallDoor.js';
import { installAlderRoofHatch } from './HearthfoldCellarHatch.js';

const masonry = { layerId: 'ground', materialStyle: 'stone', materialColor: 0x9b907d };
const lining = { ...masonry, materialColor: 0xb9ad95 };
const wood = { layerId: 'castle', materialStyle: 'timber', materialColor: 0x604832 };
const feet = (value) => value / 0.3;
const expand = (point) => point.map((n) => n * BAILEY_INSIDE);
const native = (point) => point;
const watch = (point) =>
  point.map((n, i) => BAILEY_WATCH[i] + (n - BAILEY_WATCH[i]) * BAILEY_INSIDE);
const opposite = { north: 'south', south: 'north', east: 'west', west: 'east' };
const slot = (n) => Math.floor(n / 5) * 5;
const alongX = (side) => side === 'south' || side === 'north';
const axisOf = (side) => (alongX(side) ? 'z' : 'x');
const quarter = Math.PI / 2;
const circle = ([x, z], r) => alderTurretCircle({ x, z }, r);
const watchRadius = 2.85;
const postDoor = alderTurretDoorPoint(
  { x: BAILEY_WATCH[0], z: BAILEY_WATCH[1] },
  BAILEY_WATCH_EXIT,
  watchRadius
);
const watchDoor = [-10.02, 19.37];
const frameClearance = 1.35;
const wellRadius = COMPACT_SPIRAL_STAIR.radiusFeet * 0.3;
const vertical = (x, z, side) => (alongX(side) ? [x, z] : [z, x]);

// ── Sheet 2–5 footprints ────────────────────────────────────────

function drawRoom(owner, ward, rooms, id, name, bounds, options = {}) {
  const { elevation = 0, transform = expand, well, privateFloor = false } = options;
  const points = (options.outline ?? rect(...bounds)).map(transform);
  const state = castleArea(
    transform === expand ? owner : ward,
    id,
    name,
    elevation,
    [...points, ...(options.recess ?? [])],
    true,
    'bailey'
  );
  const holes = well ? [circle(transform(well), wellRadius)] : [];
  const room = { id, name, points, holes };
  const prefix = `${state.map.id}:${id}`;
  const height = id === 'hall' ? 12 : elevation < 0 ? 3.78 : (options.height ?? 3.82);
  const floor = {
    ...masonry,
    materialColor: elevation < 0 ? 0x807970 : privateFloor ? 0x996a47 : 0xa29782,
    ...(privateFloor ? { materialStyle: 'timber' } : {}),
  };
  const floors = options.floors?.map((box) => rect(...box).map(transform)) ?? [points];
  for (const [i, part] of floors.entries()) {
    const finish = id === 'delivery' && i === 1 ? { ...floor, materialColor: 0x857e72 } : floor;
    volume(state, `${prefix}:${i}:floor`, part, elevation - 0.18, elevation, finish);
  }
  if (options.landing) {
    const inner = circle(options.landing, wellRadius);
    const outer = circle(options.landing, 1.9);
    volume(state, `${prefix}:landing-recess`, outer, elevation - 0.2, elevation + 0.002, {}, true);
    if (!well) volume(state, `${prefix}:foot:floor`, inner, elevation - 0.18, elevation, floor);
    castleStairLanding(state, prefix, outer, inner, 0.18, floor);
  } else if (well)
    volume(state, `${prefix}:well:0`, holes[0], elevation - 0.2, elevation + 0.002, {}, true);
  for (const [i, a] of points.entries()) {
    const b = points[(i + 1) % points.length];
    volume(
      state,
      `${prefix}:wall:${i}`,
      castleWall(a, b, 0.13, points),
      elevation,
      elevation + height,
      masonry
    );
  }
  const record = { state, room, transform };
  rooms.set(id, record);
  return record;
}

function keepRooms(add) {
  const hall = add('hall', 'Great Hall', [-8, 8, 4, 20]);
  const post = add('post', 'West guard post', [-16, 16, -8, 20]);
  const [cx, cz] = expand(BAILEY_WATCH);
  const radius = watchRadius * BAILEY_INSIDE;
  const [doorX, doorZ] = expand(postDoor);
  for (const [side, { state }] of [
    [1, hall],
    [-1, post],
  ]) {
    const prefix = state.map.id;
    const arc = (i) => [
      cx + side * radius * Math.cos((i * quarter) / 6),
      cz - radius * Math.sin((i * quarter) / 6),
    ];
    // The west face takes a straight frame. Cut the same outline out of the
    // floor as the walls follow, so neither jamb overhangs the tower recess.
    const face =
      side > 0
        ? Array.from({ length: 7 }, (_, i) => arc(i))
        : [[doorX, cz], [doorX, doorZ - frameClearance], arc(5), arc(6)];
    volume(state, `${prefix}:tower-recess`, [[cx, cz], ...face], -0.2, 12.02, {}, true);
    for (let i = 1; i < face.length; i++)
      volume(
        state,
        `${prefix}:wall:${9 + i}`,
        castleWall(face[i - 1], face[i], 0.26),
        0,
        side > 0 ? 12 : 3.82,
        masonry
      );
  }
  add('receiving', 'Receiving and provision stair', [-16, 8, -12, 12], { well: BAILEY_SUPPLY });
  const kitchen = add('kitchen', 'Kitchen and bakehouse', [-16, 12, -8, 16]);
  const [a, b] = expand([-16, 14.22]);
  volume(
    kitchen.state,
    `${kitchen.state.map.id}:rack-tie`,
    rect(a, b - 0.13, -8 * BAILEY_INSIDE, b + 0.13),
    3.56,
    3.82,
    wood
  );
  add('pantry', 'Serving pantry', [-12, 8, -8, 12]);
  add('east-passage', 'East passage', [4, 8, 6.8, 16]);
  add('clerks', 'Clerks and dispatch', [6.8, 8, 12, 12]);
  add('council', 'Council chamber', [6.8, 12, 12, 16]);
  add('charters', 'Charters and seals', [8, 16, 12, 20]);
  // Keep the rear landing on the actual 4 m bay: the guest casement and
  // the roof hatch share its physical location even when the door is open.
  add('household-stair', 'Household stair', [4, 16, 8, 20], {
    transform: native,
    landing: BAILEY_HOUSEHOLD,
  });
  add('linen-gallery', 'Household stair and linen gallery', null, {
    outline: [
      [4, 8],
      [8.375, 8],
      [8.375, 16],
      [8, 16],
      [8, 20],
      [4, 20],
    ],
    floors: [
      [4, 8, 8.375, 16],
      [4, 16, 8, 20],
    ],
    elevation: 4,
    height: 3.8,
    transform: native,
    privateFloor: true,
    well: BAILEY_HOUSEHOLD,
    landing: BAILEY_HOUSEHOLD,
  });
  const home = { elevation: 4, privateFloor: true };
  add('lord', 'Lord’s chamber', [6.5, 8, 12, 12.45], home);
  add('solar', 'Solar and study', [6.5, 12.45, 12, 16], home);
  add('guest', 'Guest chamber', [8, 16, 12, 20], home);
  hallStructure(hall.state);
}

function hallStructure(state) {
  const [l, b] = expand([-8, 8]),
    [r, t] = expand([4, 20]);
  const middle = (l + r) / 2;
  for (const n of [10.2, 12.8, 15.4]) {
    const z = n * BAILEY_INSIDE;
    volume(state, `${state.map.id}:tie:${n}`, rect(l, z - 0.21, r, z + 0.21), 10.4, 10.84, wood);
    for (const x of [l + 0.32, r - 0.32]) {
      const lintel = n === 10.2 && x < middle ? 2.48 : 0;
      volume(
        state,
        `${state.map.id}:pier:${x}:${z}`,
        rect(x - 0.22, z - 0.26, x + 0.22, z + 0.26),
        lintel,
        10.4,
        masonry
      );
    }
    volume(
      state,
      `${state.map.id}:chain:${n}`,
      rect(middle - 0.022, z - 0.022, middle + 0.022, z + 0.022),
      6.16,
      10.4,
      { layerId: 'castle', materialColor: 0x413931 }
    );
  }
  for (const [i, profile] of [
    [
      [l, 11.8],
      [middle, 17.8],
      [middle, 18],
      [l, 12],
    ],
    [
      [middle, 17.8],
      [r, 11.8],
      [r, 12],
      [middle, 18],
    ],
  ].entries()) {
    const shape = windowProfileShape(profile, b, t, (x, y, z) => castlePoint(state, [x, z], y));
    state.geometry.addSolid({
      id: `${state.map.id}:roof:${i}`,
      shape,
      ...wood,
      layerId: 'roof',
      bounds: {
        min: castlePoint(state, [i ? middle : l, b], 11.8),
        max: castlePoint(state, [i ? r : middle, t], 18),
      },
    });
  }
}

function serviceRooms(add) {
  const height = { height: 2.94 };
  add('ready', 'Watch change and ready room', [-33, -4, -27, -1], height);
  add('bunks', 'Garrison barracks', [-33, -1, -27, 8], height);
  // A change in paving, not a partition, marks the end of the 8 m stock bay.
  add('delivery', 'Delivery stores and repair workshop', [26, -9, 32, 5], {
    ...height,
    floors: [
      [26, -9, 32, -1],
      [26, -1, 32, 5],
    ],
  });
  add('armoury', 'Armoury', [26, 5, 32, 9], height);
  const common = add('staff-entry', 'Staff common room', [26, 13, 32, 17], height);
  washScreen(common);
  add('staff', 'Household staff lodging', [26, 17, 32, 21], { ...height, privateFloor: true });
}

function washScreen({ state, transform }) {
  // The return conceals the basins from the bedroom but leaves a walk-in
  // gap beside the east window. The frame stops well below the ceiling.
  const posts = [
    [30.2, 13.12],
    [30.2, 13.87],
    [30.2, 14.62],
    [30.98, 14.62],
  ].map(transform);
  const prefix = `${state.map.id}:screen`;
  for (const [i, [x, z]] of posts.entries()) {
    volume(
      state,
      `${prefix}:post:${i}`,
      rect(x - 0.07, z - 0.07, x + 0.07, z + 0.07),
      0,
      1.94,
      wood
    );
    if (!i) continue;
    const span = (depth) => castleWall(posts[i - 1], posts[i], depth);
    volume(state, `${prefix}:panel:${i}`, span(0.055), 0.14, 1.78, {
      ...wood,
      materialColor: 0xbb9866,
    });
    volume(state, `${prefix}:rail:${i}`, span(0.11), 1.78, 1.88, wood);
  }
}

function watchRooms(add) {
  const [x, z] = BAILEY_WATCH;
  const outline = circle([x, z], 2.18);
  const nativeTower = { outline, transform: native, well: BAILEY_WATCH, landing: BAILEY_WATCH };
  // Square only the west entry bay at grade; keep the circular stair landing
  // and the upper storeys concentric with the tower.
  const [doorX, doorZ] = watchDoor;
  add('watch-base', 'Watch and custody stair', null, {
    ...nativeTower,
    height: 4.02,
    outline: [
      ...outline.slice(0, 11),
      [doorX, doorZ + frameClearance],
      [doorX, doorZ - frameClearance],
      ...outline.slice(18),
    ],
  });
  const landing = add('watch-landing', 'Kitchen roof landing', null, {
    ...nativeTower,
    elevation: 4.2,
  });
  volume(
    landing.state,
    `${landing.state.map.id}:sill:floor`,
    alderTurretDoorFootprint({ x, z }, BAILEY_WATCH_EXIT, 1.45, 2.7),
    4.02,
    4.2,
    masonry
  );
  add('watch', 'Upper watch room', null, { ...nativeTower, elevation: 8.2, height: 3.6 });
  add('supply', 'B1 - Receiving cellar', [-16, 8, -8, 12], { elevation: -4 });
  add('bulk', 'B1 - Casks and grain', [-8, 8, -2, 16], { elevation: -4 });
  const b1 = { transform: watch, elevation: -4 },
    b2 = { transform: watch, elevation: -8 };
  add('treasury', 'B1 - Strongroom and treasury', [-2, 8, 4, 12], b1);
  add('holding-a', 'B1 - Holding A', [0, 12, 4, 16], b1);
  add('holding-b', 'B1 - Holding B', [0, 16, 4, 20], b1);
  add('cell-gallery', 'B2 - Cell gallery', [-4, 8, 0, 20], b2);
  add('effects', 'B2 - Washing and personal effects', [0, 16, 4, 20], b2);
  for (const [a, side] of [
    [-8, 'West'],
    [0, 'East'],
  ])
    for (const [b, letter] of [
      [8, 'A'],
      [12, 'B'],
    ])
      add(`cell-${side}-${letter}`, `B2 - ${side} cell ${letter}`, [a, b, a + 4, b + 4], b2);
  for (const [i, level] of [b1, b2].entries()) {
    const radius = watchRadius * BAILEY_INSIDE;
    const tower = circle([x, z], radius);
    const chamber = add(
      i ? 'intake' : 'guard-passage',
      i ? 'B2 - Gaoler and intake' : 'B1 - Guard passage',
      null,
      {
        ...level,
        recess: tower,
        outline: i
          ? rect(-8, 16, -4, 20)
          : [
              [-8, 16],
              [-2, 16],
              [-2, 12],
              [0, 12],
              [0, 20],
              [-8, 20],
            ],
        floors: i
          ? [[-8, 16, -4, 20]]
          : [
              [-8, 16, 0, 20],
              [-2, 12, 0, 16],
            ],
      }
    );
    const { state } = chamber;
    const y = level.elevation;
    const prefix = state.map.id;
    // The guard side of the passage is open to the foot of the watch stair.
    // Retain its full round recess and a single controlled door into the cells.
    const opening = circle([x, z], radius - 0.14);
    state.geometry.carve({
      id: `${prefix}:tower-join`,
      bounds: {
        min: castlePoint(state, [x - radius, z - radius], y),
        max: castlePoint(state, [x + radius, z + radius], y + 3.8),
      },
      shape: {
        kind: 'prism',
        points: opening.map(([a, b]) => ({
          x: feet(a) - state.frame.x,
          z: feet(b) - state.frame.z,
        })),
      },
    });
    volume(state, `${prefix}:tower:floor`, tower, y - 0.18, y, masonry);
    for (let j = 0; j < 18; j++)
      volume(
        state,
        `${prefix}:wall:${10 + j}`,
        castleWall(tower[j], tower[j + 1], 0.13, tower),
        y,
        y + 3.78,
        masonry
      );
    if (!i) {
      const hole = circle([x, z], wellRadius);
      chamber.room.holes.push(hole);
      volume(state, `${prefix}:tower:well:0`, hole, y - 0.19, y + 0.002, {}, true);
    }
    chamber.recess = tower;
  }
}

// ── Internal doors ──────────────────────────────────────────────

export function aperture(record, id, at, side, width, height, profile = null, depth = 0.24) {
  const { state } = record;
  const y = state.elevation;
  const [u, v] = vertical(...at, side);
  const points = rect(u - width / 2, v - depth, u + width / 2, v + depth).map(([a, b]) =>
    vertical(a, b, side)
  );
  if (!profile) return volume(state, id, points, y, y + height, {}, true);
  const shape = windowProfileShape(profile, -depth, depth, (span, h, d) =>
    castlePoint(state, vertical(u + span, v + d, side), y + h)
  );
  state.geometry.carve({
    id,
    shape,
    bounds: {
      min: castlePoint(state, points[0], y),
      max: castlePoint(state, points[2], y + height),
    },
  });
  return id;
}

function internalDoors(scene, rooms) {
  const connect = (from, to, x, z, side, style = 'service', locked = false) => {
    const first = rooms.get(from),
      second = rooms.get(to);
    const center = first.transform([x, z]);
    const width = style === 'cell' ? 1.72 : 1.85;
    const arch = style === 'archive' || style === 'cell';
    const height = arch ? 2.66 : 2.48;
    const profile = arch ? alderIronDoorProfile(width, height) : null;
    const id = `${first.state.map.id}:door:${to}`;
    const ends = [first, second].map((record, i) => {
      const { state, room } = record;
      aperture(record, i ? `${id}:other` : id, center, side, width, height, profile);
      const [u, v] = vertical(...center, side);
      const delta = castleContains(room.points, vertical(u, v + 0.1, side)) ? 0.68 : -0.68;
      const position = vertical(u, v + delta, side);
      if (!castleContains(room.points, position)) throw new Error(`Missing landing for ${id}`);
      return { mapId: state.map.id, positionFeet: castlePoint(state, position, state.elevation) };
    });
    scene.connections.push({
      id,
      kind: 'door',
      name: `${second.room.name} door`,
      doorProfile: ALDER_KEEP_DOORS[style],
      open: false,
      locked,
      feature: { mapId: first.state.map.id, volumeIds: [id] },
      ends,
      pathFeet: [],
    });
  };
  connect('receiving', 'kitchen', -13.55, 12, 'north');
  connect('kitchen', 'pantry', -10, 12, 'north');
  connect('hall', 'pantry', -8, 10, 'west');
  connect('east-passage', 'clerks', 6.8, 10, 'west', 'guarded');
  connect('east-passage', 'council', 6.8, 14, 'west', 'guarded');
  connect('council', 'charters', 10, 16, 'north', 'archive', true);
  connect('bunks', 'ready', -30, -1, 'north', 'guarded');
  connect('delivery', 'armoury', 29, 5, 'north', 'guarded', true);
  connect('staff-entry', 'staff', 29, 17, 'north', 'private');
  connect('supply', 'bulk', -8, 10, 'west');
  connect('guard-passage', 'treasury', -1, 12, 'north', 'archive', true);
  connect('guard-passage', 'holding-a', 0, 14, 'west', 'cell', true);
  connect('guard-passage', 'holding-b', 0, 18, 'west', 'cell', true);
  connect('intake', 'cell-gallery', -4, 18, 'west', 'archive', true);
  connect('cell-gallery', 'effects', 0, 18, 'west', 'guarded');
  for (const [x, side] of [
    [-4, 'West'],
    [0, 'East'],
  ])
    for (const [z, letter] of [
      [10, 'A'],
      [14, 'B'],
    ])
      connect('cell-gallery', `cell-${side}-${letter}`, x, z, 'west', 'cell', true);
}

// ── Paired native and enlarged thresholds ───────────────────────

function endAt(state, at, side) {
  const p = castlePoint(state, at, state.elevation);
  const axis = axisOf(side);
  return {
    mapId: state.map.id,
    side,
    offsetFeet: slot(p[axis === 'z' ? 'x' : 'z']),
    wallFeet: p[axis],
    heightFeet: 0,
  };
}

function joinDoor(scene, first, second, grand = false, locked = false) {
  scene.logicalPassages.push({
    version: 2,
    id: second.apertureId,
    kind: 'door',
    open: false,
    locked,
    ...(grand ? { doorProfile: HEARTHFOLD_HALL_DOOR_PROFILE } : {}),
    ends: [first, second],
  });
}

function stairDoors(scene, rooms) {
  const link = (a, b, first, second, side, locked = false) => {
    const from = rooms.get(a),
      to = rooms.get(b);
    const id = `${from.state.map.id}:threshold:${b}`;
    const passage = `${to.state.map.id}:door:${a}`;
    const pos = to.transform(second);
    const cut = aperture(from, id, first, side, 1.68, 2.42, null, 0.22);
    joinDoor(
      scene,
      { ...endAt(from.state, first, side), apertureId: cut },
      {
        ...endAt(to.state, pos, opposite[side]),
        apertureId: aperture(to, passage, pos, side, 1.68, 2.42, null, 0.22),
      },
      false,
      locked
    );
  };
  link('household-stair', 'hall', [4, 18], [4, 18], 'west', true);
  link('household-stair', 'east-passage', [6, 16], [6, 16], 'north');
  link('linen-gallery', 'lord', [8.375, 9.7], [6.5, 9.7], 'east');
  link('linen-gallery', 'solar', [8.375, 14.12], [6.5, 14.12], 'east');
  link('linen-gallery', 'guest', [8, 18], [8, 18], 'east');
  link('watch-base', 'post', watchDoor, postDoor, 'west');
}

export function courtyardDoor(scene, outside, record, bay, door) {
  const { state, transform } = record;
  const { x, z, side, dx, dz, grand, range, cut } = bay;
  const center = transform([x, z]);
  const { width, height } = bay.entry ?? (grand ? ALDER_GRAND_DOOR : { width: 1.85, height: 2.48 });
  aperture(
    record,
    door,
    center,
    side,
    width,
    height,
    grand ? alderGrandDoorProfile(width, height) : bay.entry?.profile
  );
  const inset = bay.entry?.inset ?? (range ? 0 : grand ? 1.21 : 0.65);
  const first = {
    ...endAt(outside, [x + dx * inset, z + dz * inset], opposite[side]),
    apertureId: cut,
  };
  const { approachFeet } = alderMappedDoorView(outside.map, first, false);
  const support = outside.geometry.findSupport(approachFeet.x, approachFeet.z, {
    belowFeet: 0.5,
    clearanceFeet: 5,
  });
  if (!support) throw new Error(`No supported yard approach to ${state.map.name}`);
  first.heightFeet = support.heightFeet;
  joinDoor(scene, first, { ...endAt(state, center, side), apertureId: door }, grand, bay.locked);
}

function casementOpening(state, center, bay, niche) {
  const { y, side, width, height, sill, lancet, range } = bay;
  const [u, v] = vertical(...center, side);
  const at = (a, d, h) => castlePoint(state, vertical(u + a, v + d, side), h);
  const low = y + sill,
    high = low + height,
    half = width / 2;
  const id = `${niche}:casement-opening`;
  // A wall built entirely inward from the floor edge has no masonry in
  // the neighboring cutaway cell. Fit its trim to the same side of the face.
  const trimDepth = (depth) =>
    bay.inwardLining ? (bay.dx + bay.dz > 0 ? [-depth, 0] : [0, depth]) : [-depth, depth];
  if (lancet) {
    const light = (id, lip, [near, far]) => ({
      id,
      shape: windowProfileShape((bay.profile ?? baileyLancetProfile)(lip), near, far, (a, h, d) =>
        at(a, d, h)
      ),
      bounds: { min: at(-half - lip, near, low - lip), max: at(half + lip, far, high + lip) },
    });
    state.geometry.addSolid({ ...light(`${niche}:surround`, 0.16, trimDepth(0.24)), ...lining });
    state.geometry.carve(light(id, 0, [-0.25, 0.25]));
  } else {
    const material = range ? wood : lining;
    const box = (a, b, [near, far]) =>
      rect(u + a, v + near, u + b, v + far).map(([x, z]) => vertical(x, z, side));
    const extent = trimDepth(0.19);
    const index = niche.split(':').at(-1);
    for (const [part, a, b, bottom, top] of [
      ['head', -half - 0.1, half + 0.1, high, high + 0.1],
      ['sill', -half - 0.1, half + 0.1, low - 0.1, low],
      ['left', -half - 0.1, -half, low, high],
      ['right', half, half + 0.1, low, high],
    ])
      volume(
        state,
        `${state.map.id}:wall:${40 + Number(index)}:casement-lining-${part}`,
        box(a, b, extent),
        bottom,
        top,
        material
      );
    volume(state, id, box(-half, half, [-0.19, 0.19]), low, high, {}, true);
  }
  return id;
}

export function casement(scene, outside, record, bay, niche) {
  const { state, transform } = record;
  const { x, y, z, side, dx, dz, height, sill, depth, id, cut } = bay;
  const center = transform([x, z]);
  const low = y + sill;
  const nicheId = casementOpening(state, center, bay, niche);
  const interior = castlePoint(
    state,
    [center[0] - dx * 0.88, center[1] - dz * 0.88],
    state.elevation
  );
  const exterior = outside.point(x + dx * (depth + 0.24), 0, z + dz * (depth + 0.24));
  if (state.map.locationId === outside.map.locationId) {
    scene.connections.push({
      id: niche,
      name: `${state.map.name} window`,
      kind: 'window',
      outsideMapId: outside.map.id,
      feature: { mapId: outside.map.id, volumeIds: [cut] },
      ends: [
        { mapId: outside.map.id, positionFeet: exterior },
        { mapId: state.map.id, positionFeet: interior },
      ],
      pathFeet: [],
    });
    return;
  }
  scene.logicalPassages.push({
    version: 6,
    id: niche,
    kind: 'window',
    building: {
      castleRoom: true,
      ownerMapId: outside.map.id,
      structureId: id,
      floor: 0,
      apertureId: cut,
      nicheId,
    },
    ends: [
      endAt(outside, [x + dx * depth, z + dz * depth], opposite[side]),
      endAt(state, center, side),
    ],
    window: {
      exterior,
      interior,
      facade: outside.point(x - dx * (depth + 0.75), state.elevation, z - dz * (depth + 0.75)),
      quarterTurns: 0,
      sillFeet: feet(low - state.elevation),
      heightFeet: feet(height),
      maxCreatureSize: bay.lancet ? 'medium' : 'small',
    },
  });
}

// ── Physical stair stacks ───────────────────────────────────────

function addFlights(scene, rooms, outside) {
  const landingRooms = new Map(rooms);
  for (const [id, entry] of rooms)
    if (entry.recess)
      landingRooms.set(id, { ...entry, room: { ...entry.room, points: entry.recess } });
  const stair = (lower, upper, point, yaw, nextYaw, well) => {
    const link = addCastleStair(
      { id: upper, lower, upper, point, yaw, nextYaw, guarded: true, roof: !!well },
      landingRooms
    );
    scene.connections.push(link);
    if (well)
      installAlderRoofHatch(scene, link, well, `${landingRooms.get(upper).room.name} hatch`);
  };
  const deck = (id, name, points, height) =>
    landingRooms.set(id, { state: outside, room: { name, deck: height, points, holes: [] } });
  deck('east-roof', 'East terrace', rect(4, 8, 12, 20), 8);
  deck('lookout', 'Watch lookout', circle(BAILEY_WATCH, ALDER_TURRET_ROOF.clearRadius), 12.2);
  stair('supply', 'receiving', expand(BAILEY_SUPPLY), Math.PI);
  stair('household-stair', 'linen-gallery', BAILEY_HOUSEHOLD, -quarter, 0);
  stair('linen-gallery', 'east-roof', BAILEY_HOUSEHOLD, 0, undefined, outside.eastWell);
  stair('intake', 'guard-passage', BAILEY_WATCH, -Math.PI, -quarter);
  stair('guard-passage', 'watch-base', BAILEY_WATCH, -quarter, 0);
  stair('watch-base', 'watch-landing', BAILEY_WATCH, 0, quarter);
  stair('watch-landing', 'watch', BAILEY_WATCH, quarter, Math.PI);
  stair('watch', 'lookout', BAILEY_WATCH, Math.PI, undefined, outside.watchWell);
  const { state } = rooms.get('watch-landing');
  const door = BAILEY_WATCH_EXIT;
  const site = { x: BAILEY_WATCH[0], z: BAILEY_WATCH[1] };
  const id = `${state.map.id}:west-roof`;
  volume(
    state,
    id,
    alderTurretDoorFootprint(site, door, 1.42, 2.4),
    door.sill,
    door.head,
    {},
    true
  );
  scene.connections.push({
    id,
    name: 'Kitchen roof door',
    kind: 'door',
    doorProfile: ALDER_TURRET_DOOR,
    feature: { mapId: outside.map.id, volumeIds: [outside.watchDoor] },
    open: false,
    locked: false,
    pathFeet: [],
    ends: [outside, state].map((end, i) => ({
      mapId: end.map.id,
      positionFeet: castlePoint(
        end,
        alderTurretDoorPoint(site, door, i ? 1.55 : door.approach),
        door.sill
      ),
    })),
  });
}

export function buildBaileyRooms(scene, owner, ward, outside) {
  const rooms = new Map();
  const add = (...args) => drawRoom(owner, ward, rooms, ...args);
  keepRooms(add);
  serviceRooms(add);
  watchRooms(add);
  internalDoors(scene, rooms);
  stairDoors(scene, rooms);
  for (const [index, opening] of outside.openings.entries()) {
    const record = rooms.get(opening.room);
    if (opening.window)
      casement(scene, outside, record, opening, `${record.state.map.id}:window:${index}`);
    else
      courtyardDoor(scene, outside, record, opening, `${owner.id}:bailey:${opening.bay}:entrance`);
  }
  addFlights(scene, rooms, outside);
  for (const { state } of rooms.values()) {
    state.map.terrain.geometry = state.geometry.save();
    scene.maps.push(state.map);
  }
  return rooms;
}
