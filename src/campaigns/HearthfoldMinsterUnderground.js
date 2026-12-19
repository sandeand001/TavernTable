import { COMPACT_SPIRAL_STAIR } from '../config/terrain/TerrainConstants.js';
import { hearthfoldAuthoredPlacement } from '../terrain/generation/HearthfoldPlacements.js';
import { mapFeetToLocalWorld } from './CampaignCoordinates.js';
import { alderTurretCircle } from './HearthfoldAlderExterior.js';
import { ALDER_KEEP_DOORS, alderDoorSwing, alderDoorThickness } from './HearthfoldAlderFittings.js';
import {
  addCastleStair,
  castleArea,
  castlePoint,
  castleRect as rect,
  castleVolume as volume,
} from './HearthfoldCastleAssembly.js';

const stone = { layerId: 'castle', materialStyle: 'stone', materialColor: 0x887e70 };
const floors = [
  { title: 'B1 - Cellars and service galleries', paving: 0xa59881 },
  { title: 'B2 - Old depot and lower halls', paving: 0x948f80 },
  { title: 'B3 - Abandoned lower works', paving: 0x908472 },
];
const barriers = [
  { marker: 'A', name: 'Minster crypt', x: -38.5, z: -32, span: 3.1 },
  { marker: 'B', name: 'Guild receiving cellar', x: 46, z: -41, span: 2.45, north: true },
  { marker: 'C', name: 'Provision cellar', x: -41, z: 39.7, span: 2.1 },
  { marker: 'E', name: 'Outer service gate', x: 56, z: 44, span: 2.4 },
];

function threshold({ x, z, north }, start, end, halfWidth) {
  return north
    ? rect(x - halfWidth, z + start, x + halfWidth, z + end)
    : rect(x + start, z - halfWidth, x + end, z + halfWidth);
}

// The packet's convex plans wind counterclockwise. Intersect adjacent offset
// edges so a diagonal gallery has the same masonry thickness as a square room.
function outset(points, depth) {
  const normals = points.map(([x, z], i) => {
    const [u, v] = points[(i + 1) % points.length];
    const d = Math.hypot(u - x, v - z);
    return [(v - z) / d, (x - u) / d];
  });
  return points.map(([x, z], i) => {
    const [a, b] = normals.at(i - 1);
    const [c, d] = normals[i];
    const scale = depth / (1 + a * c + b * d);
    return [x + scale * (a + c), z + scale * (b + d)];
  });
}

function footprint({ id, points }) {
  if (id.endsWith('-stair')) return [outset(points, 0.3)];
  if (id !== 'buried-hall') return [points];
  // The L at the buried foundations is the only non-convex source room.
  const [a, b, c, d, e, f] = points;
  const corner = [a[0], d[1]];
  return [
    [a, b, c, corner],
    [corner, d, e, f],
  ];
}

function drawLevel(ward, plan, level, layout) {
  const { index, floor } = level;
  const { title, paving } = floors[index - 1];
  const id = `b${index}`;
  const parts = plan.rooms.flatMap(footprint);
  if (index === 1)
    for (const lock of barriers)
      if (lock.marker !== 'E')
        parts.push(threshold(lock, lock.marker === 'C' ? -1.2 : -0.2, 1.9, 1.6));
  const envelope = parts.flat();
  // The old outfall defines the saved B1 grid extent, not a walkable surface.
  const bounds = [
    ...envelope,
    ...layout.watercourses.filter((w) => w.level === index).flatMap((w) => w.points),
  ];
  const state = castleArea(ward, id, title, floor, bounds, true, 'minster');
  const prefix = state.map.id;
  const height = layout.routes[0].headroom;
  const floorStone = { ...stone, layerId: 'ground', materialColor: paving };

  // CSG order matters: hollow the *whole* enlarged shell before laying the
  // slabs. TerrainGeometry unions overlaps into disjoint cells, including the
  // twelve-sided bends. No wall segments survive inside adjoining passages.
  for (const [i, p] of parts.entries())
    volume(state, `${prefix}:wall:${i}`, outset(p, 0.18), floor, floor + height, stone);
  for (const [i, p] of parts.entries())
    volume(state, `${prefix}:void:${i}`, p, floor, floor + height, {}, true);
  for (const [i, p] of parts.entries())
    volume(state, `${prefix}:floor:${i}`, p, floor - 0.18, floor, floorStone);

  // addCastleStair uses this envelope for its initial bounds check, then
  // verifies the actual floor under the entire landing on the live geometry.
  const x = envelope.map((p) => p[0]);
  const z = envelope.map((p) => p[1]);
  const points = rect(Math.min(...x), Math.min(...z), Math.max(...x), Math.max(...z));
  return { state, room: { id, name: title, elevation: floor, points, holes: [] } };
}

function fitDoor(state, lock) {
  const { x, z, north, marker, name, span } = lock;
  const { map, elevation: y } = state;
  const id = `${map.id}:door:${marker}`;
  const barred = marker === 'E';
  const style = barred ? 'cell' : 'arched';
  const width = 1.8;
  volume(state, `${id}:wall`, threshold(lock, -0.12, 0.12, span), y, y + 3.75, stone);
  volume(state, id, threshold(lock, -0.14, 0.14, width / 2), y, y + 2.66, {}, true);
  // Approach down the centre of the free space beside the open iron leaf.
  const { hinge } = alderDoorSwing(width / 0.3, style);
  const shift = (width / 2 + (hinge + alderDoorThickness(style) / 2) * 0.3) / 2;
  // A must swing back into the crypt. Into the diagonal passage its tip
  // would leave just 1.15 m to the first return, despite the 1.8 m opening.
  const swing = marker === 'A' ? -1 : 1;
  const ends = [-1.02, 1.02].map((d) => ({
    mapId: map.id,
    positionFeet: castlePoint(
      state,
      north ? [x + shift, z + d] : [x + d * swing, z - shift * swing],
      y
    ),
  }));
  return {
    id,
    name: `${marker} - ${name}`,
    kind: 'door',
    doorProfile: barred ? ALDER_KEEP_DOORS.cell : ALDER_KEEP_DOORS.archive,
    locked: true,
    open: false,
    feature: { mapId: map.id, volumeIds: [id] },
    ends,
    pathFeet: [],
  };
}

function joinLevels(levels, chambers, { marker, from, to, point }) {
  const upper = `b${chambers.get(from).level}`;
  const lower = `b${chambers.get(to).level}`;
  const { state, room } = levels.get(upper);
  const [x, z] = point;
  const well = alderTurretCircle({ x, z }, COMPACT_SPIRAL_STAIR.radiusFeet * 0.3);
  room.holes.push(well);
  const y = state.elevation;
  volume(state, `${state.map.id}:well:${marker}`, well, y - 0.2, y + 0.002, {}, true);
  const yaw = marker === 'S1' || marker === 'S3' ? Math.PI : 0;
  const flight = addCastleStair(
    { id: marker, upper, lower, point, yaw, guarded: true, landingFeet: 1.82 / 0.3 },
    levels
  );
  flight.name = `${marker} - ${chambers.get(from).label} to ${chambers.get(to).label}`;
  return flight;
}

// Survey centres of the few moved originals, keyed by their packet stations.
// The two grates beside relocated barrels sit flush in the adjacent flagstone.
const refits = {
  '-27,-23.25': [-27.05, -23.25],
  '25.96,-15.46': [26.18, -18.1],
  '26,-17.6': [26.1, -14.55],
  '-29.04,29.04': [-23, 32.25],
  '-23,31.7': [-24.4, 31.7],
  '32.96,28.54': [33.12, 25.14],
  '59.13,46.97': [59.13, 47.15],
  '-39.51,-30.54': [-39.58, -30.1],
  '-45.4,36.19': [-45.24, 36.19],
  '-46.8,41': [-47.12, 41],
  '-46.79,41.03': [-47.12, 41.03],
  '-24.5,-0.16': [-24.5, -0.85],
};

function furnish(state, plan, models) {
  const { map, elevation } = state;
  const add = (key, p, height, yaw, solid) => {
    const at = castlePoint(state, p, height);
    map.terrain.placeables.push(
      hearthfoldAuthoredPlacement(map, key, at, yaw, solid ? 'structure' : 'path')
    );
  };
  for (const { room, name, position, quaternion } of plan.sourceRecipe) {
    // Unowned wall, door and trapdoor models are replaced by working geometry.
    if (!room || name === 'HF_Dun_Drain_Stone_01') continue;
    const { modelKey, min, max } = models.get(name);
    const [a, , b] = position;
    const [x, z] = refits[`${+a.toFixed(2)},${+b.toFixed(2)}`] ?? [a, b];
    const yaw = 2 * Math.atan2(quaternion[1], quaternion[3]);
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    const u = (min[0] + max[0]) / 2;
    const v = (min[2] + max[2]) / 2;
    const pivot = [x - u * c - v * s, z + u * s - v * c];
    const solid = !/Grain|Lever|Grate/.test(name);
    let y = elevation - min[1];
    if (name.includes('Grain')) y += models.get('HF_Int_Table_Sales_Planked_01').max[1];
    if (name.includes('Grate')) y -= max[1] - 0.006;
    if (name.includes('Lever')) {
      const host = plan.rooms.find((r) => r.key === room);
      pivot[1] = host.points[0][1] - min[2];
      y = position[1];
    }
    add(modelKey, pivot, y, yaw, solid);
    if (!solid) continue;
    const w = (max[0] - min[0]) / 2;
    const d = (max[2] - min[2]) / 2;
    const dx = w * Math.abs(c) + d * Math.abs(s);
    const dz = d * Math.abs(c) + w * Math.abs(s);
    const corner = (sign, h) =>
      mapFeetToLocalWorld(map, castlePoint(state, [x + sign * dx, z + sign * dz], y + h));
    map.terrain.coverBounds.push({ min: corner(-1, min[1]), max: corner(1, max[1]) });
  }

  // Only mount lamps on surviving faces, not across a gallery mouth.
  for (const r of plan.rooms) {
    const [points] = footprint(r);
    const longRun = r.id.includes('-run-');
    if (r.purpose === 'gallery' && !longRun) continue;
    for (const [i, [x, z]] of points.entries()) {
      const [u, v] = points[(i + 1) % points.length];
      const length = Math.hypot(u - x, v - z);
      if (length < (longRun ? 12 : 2)) continue;
      const dx = (u - x) / length;
      const dz = (v - z) / length;
      const at = (t, d) => [(x + u) / 2 + dx * t - dz * d, (z + v) / 2 + dz * t + dx * d];
      const wall = (t, d) => {
        const p = castlePoint(state, at(t, d), elevation);
        return state.geometry.getSolidSpansAt(p.x, p.z).some((s) => s.bottom <= 0 && s.top > 9);
      };
      if (![-0.2, 0, 0.2].every((t) => wall(t, -0.02) && !wall(t, 0.2))) continue;
      add(
        'hearthfold-hospitality-sconce-wall-brass-01',
        at(0, 0.009),
        elevation + 2.2,
        Math.atan2(-dz, dx),
        false
      );
      break;
    }
  }
}

export function buildMinsterUnderground(scene, ward, source) {
  const plans = source.recipe.underground;
  const { sewerLayout: layout } = plans[0];
  const chambers = new Map(layout.rooms.map((r) => [r.id, r]));
  const models = new Map(source.models.map((m) => [m.source, m]));
  const levels = new Map();
  for (const [i, plan] of plans.entries()) {
    const level = drawLevel(ward, plan, layout.levels[i], layout);
    furnish(level.state, plan, models);
    levels.set(level.room.id, level);
  }
  for (const lock of barriers) scene.connections.push(fitDoor(levels.get('b1').state, lock));
  for (const stair of layout.stairs) scene.connections.push(joinLevels(levels, chambers, stair));
  for (const { state } of levels.values()) {
    state.map.terrain.geometry = state.geometry.save();
    scene.maps.push(state.map);
  }
  return levels;
}
