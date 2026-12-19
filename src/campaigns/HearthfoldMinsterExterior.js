import { HEARTHFOLD_MINSTER } from '../config/assets/HearthfoldAssets.js';
import { minsterProfile } from '../config/assets/HearthfoldMinsterAssets.js';
import { MINSTER_OPENINGS, MINSTER_PLOTS } from '../config/assets/HearthfoldMinsterPlan.js';
import { ALDER_TURRET_ROOF } from '../config/assets/HearthfoldAlderTurretAssets.js';
import { addTurretBattlement, alderTurretCircle } from './HearthfoldAlderExterior.js';
import { windowProfileShape } from './HearthfoldAlderWindows.js';
import { castleRect as rect, castleVolume as volume } from './HearthfoldCastleAssembly.js';
import { buildMinsterStreets } from './HearthfoldMinsterStreets.js';

const stone = { layerId: 'castle', materialStyle: 'stone', materialColor: 0x998d78 };
const pose = (name, x, y, z, yaw = 0) => ({
  name,
  position: [x, y, z],
  quaternion: [0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2)],
});

function gable(state, { id, first, last, left, right, rise, peak, across, gallery }) {
  const point = (u, y, v) => (across ? state.point(v, y, u) : state.point(u, y, v));
  // One convex envelope for the wall and its two pitches. Open galleries
  // carry only the triangular roof volume above their colonnades.
  const profile = gallery
    ? [[left, rise]]
    : [
        [left, 0],
        [right, 0],
      ];
  profile.push([right, rise], [(left + right) / 2, peak]);
  if (!gallery) profile.push([left, rise]);
  state.geometry.addSolid({
    id: state.prefix + id,
    ...stone,
    shape: windowProfileShape(profile, first, last, point),
    bounds: { min: point(left, gallery ? rise : 0, first), max: point(right, peak, last) },
  });
}

function pointedRoof(state, id, points, rise, top, x, z) {
  const base = points.map(([a, b]) => state.point(a, rise, b));
  const ring = base.map((_, i) => i);
  state.geometry.addSolid({
    id: `${state.prefix}${id}:roof`,
    ...stone,
    shape: {
      kind: 'polyhedron',
      vertices: [...base, state.point(x, top, z)],
      faces: [ring, ...ring.map((i) => [i, (i + 1) % ring.length, ring.length])],
    },
    bounds: {
      min: state.point(
        Math.min(...points.map((p) => p[0])),
        rise,
        Math.min(...points.map((p) => p[1]))
      ),
      max: state.point(
        Math.max(...points.map((p) => p[0])),
        top,
        Math.max(...points.map((p) => p[1]))
      ),
    },
  });
}

function chapel(state, { poly, rise, id }) {
  const [l, s] = poly[0],
    [r, end] = poly[2];
  const x = (l + r) / 2;
  // Separate the narrow shoulders from the convex sanctuary half-round.
  const apse = poly.slice(3, -1);
  gable(state, { id, first: s, last: end, left: l, right: r, rise, peak: 11.27 });
  volume(
    state,
    `${state.prefix}shoulders`,
    [poly.at(-1), poly[2], apse[0], apse.at(-1)],
    0,
    rise,
    stone
  );
  volume(state, `${state.prefix}sanctuary`, apse, 0, rise, stone);
  pointedRoof(state, 'sanctuary', apse, rise, 9.8, x, apse[0][1]);
}

function tower(state, { id, x, z, rise, drum, poly, spring }) {
  const upper = drum
    ? alderTurretCircle({ x, z }, 2.85, 32)
    : rect(x - 2.67, z - 2.67, x + 2.67, z + 2.67);
  volume(state, state.prefix + id, poly, 0, spring, stone);
  volume(state, `${state.prefix}${id}:upper`, upper, spring, rise, stone);
  if (id === 'watch') {
    const site = { x, z };
    // Keep the stair shaft empty all the way up to the actual stone annulus.
    // The deck supplies its own fractional landing points and a 1.89 m well.
    volume(
      state,
      `${state.prefix}watch:shaft`,
      alderTurretCircle(site, ALDER_TURRET_ROOF.clearRadius),
      0,
      rise + 0.01,
      {},
      true
    );
    addTurretBattlement(
      state,
      pose('HF_Cas_Tower_Round_Top_Battlement_01', x, rise, z),
      `${state.prefix}watch:lookout`
    );
    const half = ALDER_TURRET_ROOF.hatchHalfFeet * 0.3;
    volume(
      state,
      `${state.map.id}:well:craft`,
      rect(x - half, z - half, x + half, z + half),
      rise - 0.22,
      rise + 0.22,
      { throughTerrain: true },
      true
    );
    return;
  }
  const base = drum
    ? alderTurretCircle({ x, z }, 3.388, 16)
    : rect(x - 3.16, z - 3.16, x + 3.16, z + 3.16);
  pointedRoof(state, id, base, rise, rise + (drum ? 7.2 : 6.9), x, z);
}

function smithy(state, { box: [l, s, r, n], rise }) {
  volume(state, `${state.prefix}forge`, rect(l, s, r, n), 0, rise, stone);
  // Bed the flat infill against the inner edges of the original coping.
  const edge = HEARTHFOLD_MINSTER.parapets.find((p) => p.dx === 1);
  const join = edge.z - edge.start;
  volume(
    state,
    `${state.map.id}:forge:flags`,
    rect(l + 0.82, s + 0.82, r - 0.82, join),
    rise,
    rise + 0.2,
    stone
  );
  volume(
    state,
    `${state.map.id}:forge:flags:arms`,
    rect(l + 0.82, join, r, n - 0.82),
    rise,
    rise + 0.2,
    stone
  );
  for (const [index, { x, z, dx, dz, start, length }] of HEARTHFOLD_MINSTER.parapets.entries()) {
    const id = `${state.prefix}forge:rim:${index}`;
    const strip = (a, b, depth) =>
      rect(a, -depth, b, 0).map(([u, v]) => [x + dz * u + dx * v, z - dx * u + dz * v]);
    volume(state, id, strip(start, length, 0.5), rise, rise + 1.2, stone);
    for (let at = start + 1; at < length; at += 2)
      volume(state, `${id}:${at}`, strip(at - 0.4, at + 0.4, 0.5), rise + 1.2, rise + 2.32, stone);
  }
}

function envelope(state) {
  for (const { model, ...part } of HEARTHFOLD_MINSTER.parts) state.place(part, model);
  chapel(
    state,
    MINSTER_PLOTS.find((p) => p.id === 'nave')
  );
  smithy(
    state,
    MINSTER_PLOTS.find((p) => p.id === 'forge')
  );
  for (const t of HEARTHFOLD_MINSTER.towers) tower(state, t);
  for (const roof of HEARTHFOLD_MINSTER.roofs)
    gable(state, { ...roof, peak: roof.rise + roof.run + 0.3 });
}

function flues(state) {
  // Carry the stacks through the pitches above their hearths and ovens.
  for (const [id, x, z] of [
    ['soup', -39, -6.8],
    ['bake', 45.2, -14.8],
    ['hall', -41.3, 10],
    ['hot', -49.2, 12.3],
    ['bulk', -46.8, 46.2],
    ['laundry', -37.5, 40.3],
    ['solar', -22.7, 19.3],
    ['guest', -13.4, 19.3],
    ['forge', 35, 16],
    ['guard', 9.3, 45.2],
  ]) {
    const roof = HEARTHFOLD_MINSTER.roofs.find((r) => r.id === id);
    const u = roof?.across ? z : x;
    const surface = roof ? roof.rise + Math.min(u - roof.left, roof.right - u) : 4.2;
    const base = id === 'forge' ? 3 : surface - 0.85;
    const top = base + (id === 'forge' ? 4 : 3);
    for (let y = base; y < top - 1e-6; y++)
      state.place(pose('HF_Mod_Chimney_Stone_Stack_1m_01', x, y, z));
    state.place(pose('HF_Mod_Chimney_Stone_Cap_01', x, top, z));
    volume(
      state,
      `${state.prefix}flue:${id}`,
      rect(x - 0.46, z - 0.46, x + 0.46, z + 0.46),
      base,
      top + 1.08,
      stone
    );
  }
}

function porchLights(state, bay) {
  const { x, z, dx, dz, grand, host } = bay;
  const yaw = Math.atan2(dx, dz);
  const depth = ['bell', 'civic'].includes(host)
    ? -0.18
    : ['nave', 'hall', 'court', 'forge', 'return'].includes(host)
      ? -0.08
      : 0.105;
  const place = (key, u, y) =>
    state.place(pose(key, x + dz * u + dx * depth, y, z - dx * u + dz * depth, yaw));
  if (grand) place('HF_Cas_Heraldic_Crest_Wall_01', 0, 3.28);
  for (const side of [-1, 1]) {
    const u = side * (grand ? 1.5 : 1.18);
    if (
      MINSTER_OPENINGS.some((other) => {
        if (!other.window || other.y + other.sill >= 3.1) return false;
        const a = x + dz * u + dx * (depth + 0.23) - other.x;
        const b = z - dx * u + dz * (depth + 0.23) - other.z;
        return (
          Math.abs(a * other.dz - b * other.dx) < other.width / 2 + 0.32 &&
          Math.abs(a * other.dx + b * other.dz) < 1.13
        );
      })
    )
      continue;
    place('HF_Vil_Part_Lantern_Wall_01', u, grand ? 2.3 : 1.94);
  }
}

function opening(state, bay) {
  const { x, z, dx, dz, y, sill, height, width, slit, grand, tag } = bay;
  const id = state.prefix + tag,
    cut = `${id}:opening:0`;
  const low = y + sill,
    high = low + height;
  const near = slit ? -1.45 : -1.25,
    far = slit ? 0.42 : 0.27;
  const across = (u, v) => [x + dz * u + dx * v, z - dx * u + dz * v];
  const box = (half, front) => rect(-half, near, half, front).map(([u, v]) => across(u, v));
  const lip = grand ? 0.18 : 0.09;
  // The Hall clerestory sits directly over the great arch. Start each sill
  // at its own surround, never at the floor of the room beneath it.
  volume(state, id, box(width / 2 + lip, 0.18), bay.window ? low - lip : low, high + lip, stone);
  if (grand) {
    const shape = windowProfileShape(minsterProfile(bay), near, far, (u, h, v) => {
      const [a, b] = across(u, v);
      return state.point(a, h, b);
    });
    const corners = box(width / 2, far);
    const xs = corners.map(([a]) => a),
      zs = corners.map(([, b]) => b);
    state.geometry.carve({
      id: cut,
      shape,
      bounds: {
        min: state.point(Math.min(...xs), low, Math.min(...zs)),
        max: state.point(Math.max(...xs), high, Math.max(...zs)),
      },
    });
  } else volume(state, cut, box(width / 2, far), low, high, {}, true);
  if (!bay.window) porchLights(state, bay);
  state.openings.push({ ...bay, id, cut, depth: far });
}

export function buildMinsterTown(state, source) {
  envelope(state);
  flues(state);
  for (const bay of MINSTER_OPENINGS) opening(state, bay);
  buildMinsterStreets(state, source);
  return state;
}
