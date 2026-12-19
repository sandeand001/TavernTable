import { HEARTHFOLD_SPIRE } from '../config/assets/HearthfoldAssets.js';
import {
  castleSolidPrefix,
  isSpireReceivingGallery,
} from '../config/assets/HearthfoldCastleMaps.js';
import { alderIronDoorProfile } from '../config/assets/HearthfoldAlderHallAssets.js';
import { spireProfile } from '../config/assets/HearthfoldSpireAssets.js';
import {
  SPIRE_ROOMS,
  SPIRE_DOORS,
  SPIRE_INSIDE,
  SPIRE_STEPS,
  SPIRE_STRAIGHT,
  SPIRE_SPIRALS,
  SPIRE_HALL_ROWS,
} from '../config/assets/HearthfoldSpirePlan.js';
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
  castleStairLanding,
} from './HearthfoldCastleAssembly.js';
import { HEARTHFOLD_HALL_DOOR_PROFILE } from './HearthfoldHallDoor.js';

const stone = { layerId: 'castle', materialStyle: 'stone', materialColor: 0xa39681 };
const timber = { layerId: 'castle', materialStyle: 'timber', materialColor: 0x714e34 };
const wallDepth = 0.13;
const transform = ([x, z]) => [x * SPIRE_INSIDE, z * SPIRE_INSIDE];
const privateFloors = new Set([
  'bed',
  'guestW',
  'guestE',
  'guest',
  'ante',
  'robe',
  'study',
  'dine',
  'salon',
  'sw2',
  'audience',
]);

function drawRoom(owner, { id, name, elevation, floors }) {
  const parts = floors.map((poly) => poly.map(transform));
  const state = castleArea(owner, id, name, elevation, parts.flat(), true, 'spire');
  const prefix = state.map.id;
  const material = privateFloors.has(id)
    ? { ...timber, materialColor: 0xa47750 }
    : { ...stone, materialColor: 0xb6a887 };
  const floor = { ...material, layerId: 'ground' };
  const walls =
    id === 'guest'
      ? [
          [-6, 0],
          [-4, 0],
          [-4, 6],
          [4, 6],
          [4, 0],
          [6, 0],
          [6, 10],
          [-6, 10],
        ].map(transform)
      : parts[0];
  for (const [i, poly] of parts.entries())
    volume(state, `${prefix}:${i}:floor`, poly, elevation - 0.18, elevation, floor);
  const holes = [];
  const down = SPIRE_SPIRALS.find((f) => f.upper === id);
  const spiral = down ?? SPIRE_SPIRALS.find((f) => f.lower === id);
  if (spiral) {
    const [x, z] = transform(spiral.center);
    const inner = alderTurretCircle({ x, z }, COMPACT_SPIRAL_STAIR.radiusFeet * 0.3);
    const outer = alderTurretCircle({ x, z }, 1.9);
    // Narrow only the north half of the ring below the partition. Keep one convex
    // paving slab per tread, even on the narrow side of the offset Crown stair.
    if (id === 'c1' || id === 'c2' || id === 'c3') {
      const space = 28.8 * SPIRE_INSIDE - 0.14 - z;
      for (const p of outer) if (p[1] > z) p[1] = z + ((p[1] - z) * space) / 1.9;
    }
    if (down) {
      holes.push(inner);
      volume(state, `${prefix}:well:0`, inner, elevation - 0.2, elevation + 0.002, {}, true);
    } else {
      volume(
        state,
        `${prefix}:landing-recess`,
        outer,
        elevation - 0.2,
        elevation + 0.002,
        {},
        true
      );
      volume(state, `${prefix}:foot:floor`, inner, elevation - 0.18, elevation, floor);
      castleStairLanding(state, prefix, outer, inner, 0.18, floor);
    }
  }
  for (const [i, a] of walls.entries()) {
    volume(
      state,
      `${prefix}:wall:${i}`,
      castleWall(a, walls[(i + 1) % walls.length], wallDepth, walls),
      elevation,
      id === 'hall' ? 12 : elevation + 3.82,
      stone
    );
  }
  if (id === 'hall') greatHall(state);
  return { room: { id, name, points: walls, holes }, state, transform };
}

function greatHall(state) {
  const prefix = state.map.id;
  const [l, s] = transform([-6, 10]),
    [r, n] = transform([6, 22]);
  const truss = (id, profile, a, b, material) => {
    const shape = windowProfileShape(profile, a, b, (x, y, z) => castlePoint(state, [x, z], y));
    const extremes = (op) =>
      Object.fromEntries(
        ['x', 'y', 'z'].map((axis) => [axis, op(...shape.vertices.map((v) => v[axis]))])
      );
    state.geometry.addSolid({
      id: `${prefix}:${id}`,
      shape,
      bounds: { min: extremes(Math.min), max: extremes(Math.max) },
      ...material,
    });
  };
  for (const d of [-1, 1]) {
    const edge = d * r;
    const slope = [
      [edge, 11.78],
      [0, 17.78],
      [0, 18],
      [edge, 12],
    ];
    truss(`roof:${d}`, slope, s, n, { ...timber, layerId: 'roof' });
    truss(
      `wall:${d < 0 ? 4 : 5}`,
      [
        [l, 12],
        [r, 12],
        [0, 18],
      ],
      d < 0 ? s : n - wallDepth,
      d < 0 ? s + wallDepth : n,
      stone
    );
  }
  for (const row of SPIRE_HALL_ROWS) {
    const z = row * SPIRE_INSIDE;
    volume(state, `${prefix}:tie:${row}`, rect(l, z - 0.19, r, z + 0.19), 11.45, 11.84, timber);
    for (const d of [-1, 1]) {
      truss(
        `brace:${row}:${d}`,
        [
          [d * r, 11.52],
          [0, 17.52],
          [0, 17.83],
          [d * r, 11.83],
        ],
        z - 0.16,
        z + 0.16,
        timber
      );
      const x = d * 2.9 * SPIRE_INSIDE;
      volume(
        state,
        `${prefix}:chain:${row}:${d}`,
        rect(x - 0.024, z - 0.024, x + 0.024, z + 0.024),
        10.16,
        11.45,
        { layerId: 'castle', materialColor: 0x403832 }
      );
    }
  }
}

function door(scene, rooms, { from, to, x, z, dx, dz, right, kind, locked }) {
  const first = rooms.get(from),
    second = rooms.get(to);
  const id = `${first.state.map.id}:door:${to}`;
  const grand = kind === 'pair',
    iron = kind === 'iron';
  const width = grand ? 2.22 : 1.68,
    height = grand ? 2.94 : iron ? 2.66 : 2.48;
  // The physical double-door kit supplies the stone arch inside its rectangular jambs.
  const profile = iron ? alderIronDoorProfile(width, height) : null;
  const center = transform([x, z]);
  const ends = [first, second].map((r, i) => {
    const { state } = r;
    // A shared sill bridges the exact edge where both independent floors end.
    const hw = dx ? 0.16 : width / 2,
      hd = dz ? 0.16 : width / 2;
    volume(
      state,
      `${id}:sill:${i}`,
      rect(center[0] - hw, center[1] - hd, center[0] + hw, center[1] + hd),
      state.elevation - 0.18,
      state.elevation,
      { ...stone, layerId: 'ground' }
    );
    aperture(r, i ? `${id}:other` : id, center, dx ? 'east' : 'south', width, height, profile);
    const advance = (i ? 1 : -1) * 1.02;
    const p = [center[0] + advance * dx, center[1] + advance * dz];
    return { mapId: state.map.id, positionFeet: castlePoint(state, p, state.elevation) };
  });
  scene.connections.push({
    id,
    kind: 'door',
    name: `${first.room.name} - ${second.room.name}`,
    doorProfile: grand
      ? HEARTHFOLD_HALL_DOOR_PROFILE
      : iron
        ? ALDER_KEEP_DOORS.iron
        : right
          ? ALDER_KEEP_DOORS['service-entry']
          : ALDER_KEEP_DOORS.service,
    locked,
    open: false,
    feature: { mapId: first.state.map.id, volumeIds: [id] },
    ends,
    pathFeet: [],
  });
}

function straight(scene, rooms, spec) {
  const { state: lower } = rooms.get(spec.lower),
    { state: upper } = rooms.get(spec.upper);
  const [x, z] = transform([spec.x, spec.z]);
  const id = `${lower.map.id}:stair:${spec.upper}`;
  const well = rect(x - 2, z - 4, x + 2, z + 4);
  volume(upper, `${upper.map.id}:well:0`, well, 3.8, 4.01, {}, true);
  for (const s of [-1, 1]) {
    const edge = x + s * 2;
    volume(upper, `${id}:rail:${s}`, rect(edge - 0.05, z - 4, edge + 0.05, z + 4), 4, 4.92, timber);
  }
  volume(upper, `${id}:rail:foot`, rect(x - 2, z - 4.04, x + 2, z - 3.96), 4, 4.92, timber);
  // The original rises toward local -Z. Its 4.2 m top tread seats on the 4 m landing.
  const { grandStair } = HEARTHFOLD_SPIRE;
  const { depth, heights, recess } = SPIRE_STEPS;
  lower.map.terrain.placeables.push(
    hearthfoldAuthoredPlacement(
      lower.map,
      isSpireReceivingGallery(lower.map.id) ? grandStair.id : grandStair.geometrySource,
      castlePoint(lower, [x, z], -recess),
      Math.PI,
      'path'
    )
  );
  const volumeIds = [],
    pathFeet = [];
  for (const [i, top] of heights.entries()) {
    const at = z - 4 + i * depth;
    volumeIds.push(
      volume(
        lower,
        `${castleSolidPrefix(lower.map.id)}straight:step-${i}`,
        rect(x - 2, at, x + 2, at + depth),
        0,
        top,
        { ...stone, layerId: 'stairs' }
      )
    );
    pathFeet.push(mapFeetToCampaign(lower.map, castlePoint(lower, [x, at + depth / 2], top)));
  }
  // Start and finish on level paving 1.5 feet beyond the run. The rest of
  // each approach is normal walking, not part of the single stair action.
  const landing = 4 + 0.45;
  const ends = [lower, upper].map((state, i) => ({
    mapId: state.map.id,
    positionFeet: castlePoint(state, [x, z + (i ? landing : -landing)], state.elevation),
  }));
  scene.connections.push({
    id,
    name: spec.name,
    kind: 'stairs',
    ends,
    pathFeet,
    feature: { mapId: lower.map.id, volumeIds },
  });
}

function connectOutside(scene, rooms, outside) {
  for (const [i, bay] of outside.openings.entries()) {
    const record = rooms.get(bay.room);
    if (bay.window) {
      casement(
        scene,
        outside,
        record,
        { ...bay, inwardLining: true, profile: (lip) => spireProfile(bay, lip) },
        `${record.state.map.id}:window:${i}`
      );
    } else {
      const entry = {
        width: bay.width,
        height: bay.height,
        inset: 0,
        profile: bay.iron ? spireProfile(bay) : null,
      };
      courtyardDoor(scene, outside, record, { ...bay, entry }, `${record.state.map.id}:entrance`);
    }
  }
}

function builtIns(rooms) {
  const fit = (id, name, box, bottom, top, material) => {
    const { state } = rooms.get(id);
    volume(
      state,
      `${state.map.id}:${name}`,
      rect(...box).map(transform),
      state.elevation + bottom,
      state.elevation + top,
      material
    );
  };
  // The bath and the screened seat have separate approaches from the dressing room.
  const bath = [12.865, 15.47, 13.695, 16.97];
  const marble = { ...stone, materialColor: 0xdacba9 };
  fit('robe', 'bath', bath, 0, 0.74, marble);
  const { state } = rooms.get('robe');
  volume(
    state,
    `${state.map.id}:bowl`,
    rect(12.965, 15.57, 13.595, 16.87).map(transform),
    8.14,
    8.75,
    {},
    true
  );
  fit('robe', 'water', [12.965, 15.57, 13.595, 16.87], 0.14, 0.53, {
    layerId: 'castle',
    materialColor: 0x598b98,
  });
  fit('serve', 'kitchen-flue', [-13.75, 18.85, -13.19, 19.51], 0, 4, stone);
  for (const [id, x0, z0, x1, z1, side] of [
    ['wash', -8.81, 6.25, -7.95, 7.29, false],
    ['ready', 12.73, 6.2, 13.83, 7.2, false],
    ['guest', -5.73, 0.195, -4.27, 1.345, false],
    ['robe', 12.76, 17.035, 13.8, 17.725, true],
  ]) {
    // Turn the royal cubicle west, away from the bath. Other returns open north.
    const width = side ? z1 - z0 : x1 - x0,
      depth = side ? x1 - x0 : z1 - z0;
    const panel = (name, [l, s, r, n], lo, hi, material = timber) =>
      fit(
        id,
        `closet:${name}`,
        side ? [x1 - n, z0 + l, x1 - s, z0 + r] : [x0 + l, z0 + s, x0 + r, z0 + n],
        lo,
        hi,
        material
      );
    panel('back', [0, 0, width, 0.06], 0, 1.96);
    for (const [label, x] of [
      ['left', 0],
      ['right', width - 0.06],
    ])
      panel(label, [x, 0.06, x + 0.06, depth], 0, 1.96);
    panel('return', [0.06, depth - 0.06, width - 0.49, depth], 0, 1.92);
    panel('lintel', [0, depth - 0.06, width, depth], 1.92, 2.02);
    panel('plinth', [0.06, 0.06, width - 0.06, 0.35], 0, 0.42, stone);
    panel('seat', [0.06, 0.06, width - 0.06, 0.38], 0.42, 0.49);
  }
}

export function buildSpireRooms(scene, owner, ward, outside) {
  const rooms = new Map(SPIRE_ROOMS.map((r) => [r.id, drawRoom(owner, r)]));
  builtIns(rooms);
  for (const spec of SPIRE_DOORS) if (spec.from) door(scene, rooms, spec);
  connectOutside(scene, rooms, outside);
  for (const spec of SPIRE_STRAIGHT) straight(scene, rooms, spec);
  for (const { lower, upper, center, yaw, sharedLanding } of SPIRE_SPIRALS) {
    const nextYaw = SPIRE_SPIRALS.find((f) => f.lower === upper)?.yaw;
    scene.connections.push(
      addCastleStair(
        {
          id: upper,
          lower,
          upper,
          point: transform(center),
          yaw,
          nextYaw,
          guarded: true,
          sharedLanding,
          landingFeet: 6,
        },
        rooms
      )
    );
  }
  for (const { state } of rooms.values()) {
    state.map.terrain.geometry = state.geometry.save();
    scene.maps.push(state.map);
  }
  return rooms;
}
