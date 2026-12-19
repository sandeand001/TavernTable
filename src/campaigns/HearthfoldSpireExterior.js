import { HEARTHFOLD_SPIRE } from '../config/assets/HearthfoldAssets.js';
import { SPIRE_OPENINGS, spireProfile } from '../config/assets/HearthfoldSpireAssets.js';
import {
  SPIRE_DRUMS,
  SPIRE_GATE,
  SPIRE_RANGES,
  SPIRE_WARD,
  spireDrum,
} from '../config/assets/HearthfoldSpirePlan.js';
import { hearthfoldAuthoredPlacement } from '../terrain/generation/HearthfoldPlacements.js';
import {
  addMasonry,
  alderTurretCircle,
  alderTurretDoorPoint,
  openTurretShell,
} from './HearthfoldAlderExterior.js';
import { windowProfileShape } from './HearthfoldAlderWindows.js';
import {
  castleCurtain,
  castleFoundation,
  castleGatehouse,
  castlePaths,
} from './HearthfoldBaileyExterior.js';
import {
  castleRect as rect,
  castleVolume as volume,
  scaleCastlePlacement,
} from './HearthfoldCastleAssembly.js';

const stone = { layerId: 'castle', materialStyle: 'stone', materialColor: 0x998d78 };
const trim = { ...stone, materialColor: 0xc1ac8c };
const timber = { layerId: 'castle', materialStyle: 'timber', materialColor: 0x704b33 };
const pose = (name, x, y, z, yaw = 0) => ({
  name,
  position: [x, y, z],
  quaternion: [0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2)],
});
const add = (state, key, x, y, z, yaw = 0, type = 'path') =>
  state.map.terrain.placeables.push(
    hearthfoldAuthoredPlacement(state.map, `hearthfold-${key}`, state.point(x, y, z), yaw, type)
  );

function court(state) {
  const paths = [
    [
      3,
      [
        [0, -26],
        [0, 0],
      ],
    ],
    [
      3,
      [
        [0, -12],
        [-12, -12],
        [-19, -5],
        [-19, 13],
      ],
    ],
    [
      2.6,
      [
        [-19, 13],
        [-14, 13],
      ],
    ],
    [
      1.8,
      [
        [-19, 13],
        [-19, 18.2],
      ],
    ],
    [
      2,
      [
        [0, -10],
        [10, -10],
        [17, -3],
        [17, 18],
        [14, 18],
      ],
    ],
    [
      1.8,
      [
        [-19, 13],
        [-22, 16],
        [-22, 28],
        [-17, 33],
        [0, 33],
        [0, 31],
      ],
    ],
    [
      1.8,
      [
        [17, 18],
        [17, 29],
        [13, 33],
        [0, 33],
      ],
    ],
  ];
  for (const site of HEARTHFOLD_SPIRE.sites) {
    const s = Math.sign(site.x);
    const route =
      site.z > 0
        ? s < 0
          ? [[-20, 30]]
          : [
              [15, 31],
              [21, 31],
            ]
        : Math.abs(site.x) > 6
          ? [
              [0, -15.5],
              [s * 21.5, -15.5],
            ]
          : [[site.x, -15.5]];
    paths.push([1.8, [...route, alderTurretDoorPoint(site, site.doors[0], 3.04)]]);
  }
  const pave = castlePaths(state, paths);
  pave('loading', rect(-21, 10, -16.7, 15));
  pave('well', alderTurretCircle({ x: -19, z: 20.2 }, 2.3));
  pave('garden', rect(17, 7.55, 23.5, 16.45), 0.006);
  pave('porch', rect(-2, -4, 2, 0));
  pave('gate-lever', rect(1.4, -17.99, 3.05, -15.35));
  add(state, 'castles-vil-well-stone-01-d3004dda', -19, 0.012, 20.2, 0, 'structure');
  add(state, 'commerce-hand-cart-push-01', -17.56, 0.012, 11.34, -Math.PI / 2, 'structure');
  add(state, 'commerce-crate-stack-four-01', -17.6, 0.012, 14.58, Math.PI, 'structure');
  add(state, 'commerce-crate-delivery-unpacked-01', -20.2, 0.012, 11.25, 0, 'structure');
  add(state, 'outdoor-plank-bench', 20.78, 0.006, 8.58, 0, 'structure');
  add(state, 'outdoor-plank-bench', 20.78, 0.006, 15.42, Math.PI, 'structure');
  for (const [name, x, y, z] of [
    ['HF_Vil_Fountain_Square_01', 20.7, 0.006, 12],
    ...[-1, 1].map((k) => ['HF_Cas_Statue_Knight_01', k * 4, 0, -5]),
    ...[
      [20.64, 6],
      [20.64, 18],
      [22.33, 8.4],
      [22.33, 15.6],
    ].map(([x, z]) => ['HF_Mkt_Planter_Stone_01', x, z > 7 && z < 17 ? 0.006 : 0, z]),
  ])
    state.place(pose(name, x, y, z, Math.PI));
}

function gateAndCurtain(state, scene, source) {
  for (const run of HEARTHFOLD_SPIRE.runs) castleCurtain(state, run);
  const z = SPIRE_WARD.corners[0][1];
  const part = source.recipe.exterior.find((p) => p.name === 'HF_Cas_Gate_Passage_Vault_01');
  // Sink the vault sill to the road and restore the crossing with a stone wearing course.
  const { vaultY, track, halfWidth, halfDepth, head, top } = SPIRE_GATE;
  castleGatehouse(
    state,
    scene,
    SPIRE_WARD,
    { ...part, position: [0, vaultY, z] },
    { track, model: HEARTHFOLD_SPIRE.vault }
  );
  const bed = vaultY + 6.08;
  volume(state, `${state.map.id}:crossing`, rect(-2.85, z - 1.25, 2.85, z + 1.25), bed, 6.2, stone);
  volume(
    state,
    `${state.prefix}gate-face`,
    rect(-3.04, z - 2.04, 3.04, z - 1.24),
    bed,
    top - 0.16,
    stone
  );
  volume(
    state,
    `${state.map.id}:gate-coping`,
    rect(-3.09, z - 2.12, 3.09, z - 1.18),
    top - 0.16,
    top,
    trim
  );
  volume(
    state,
    `${state.map.id}:gate-rail`,
    rect(-2.86, z + 1.23, 2.86, z + 1.7),
    bed,
    7.23,
    stone
  );
  volume(
    state,
    `${state.prefix}gate-chase`,
    rect(-halfWidth, z - track - halfDepth, halfWidth, z - track + halfDepth),
    vaultY + 0.2,
    head,
    {},
    true
  );
  add(state, 'civic-heraldic-crest-wall-01', 0, 6.92, z - 2.07, Math.PI);
  for (const site of HEARTHFOLD_SPIRE.sites) {
    for (const [name, y, yaw, model] of [
      ['HF_Cas_Tower_Round_Base_01', 0, site.baseYaw],
      ['HF_Cas_Tower_Round_Mid_01', 4, site.midYaw, site.midModel],
    ]) {
      const part = pose(name, site.x, y, site.z, yaw);
      state.place(part, model);
      addMasonry(state, part, state.models.get(name), `${site.id}:${y}`, []);
    }
    if (site.coneBase > 8)
      volume(
        state,
        `${state.prefix}${site.id}:collar`,
        alderTurretCircle(site, 2.68),
        8,
        site.coneBase,
        stone
      );
    openTurretShell(state, site);
    cone(state, site.id, site, site.coneBase);
  }
}

function cone(state, id, site, y) {
  const circle = alderTurretCircle(site, 3.38, 16);
  const vertices = [
    ...circle.map(([x, z]) => state.point(x, y, z)),
    state.point(site.x, y + 7.2, site.z),
  ];
  const ring = circle.map((_, i) => i);
  state.geometry.addSolid({
    id: `${state.prefix}${id}:cone`,
    ...stone,
    bounds: {
      min: state.point(site.x - 3.38, y, site.z - 3.38),
      max: state.point(site.x + 3.38, y + 7.2, site.z + 3.38),
    },
    shape: {
      kind: 'polyhedron',
      vertices,
      faces: [ring, ...ring.map((i) => [i, (i + 1) % ring.length, ring.length])],
    },
  });
}

function hangStandard(state, x, top, z, scale) {
  // Seat both brackets on a straight timber rail let into the uneven ashlar.
  const half = 0.81 * scale;
  volume(
    state,
    `${state.map.id}:banner-rail:${x}`,
    rect(x - half, z, x + half, z + 0.24),
    top - 0.18 * scale,
    top,
    timber
  );
  const banner = hearthfoldAuthoredPlacement(
    state.map,
    'hearthfold-castles-cas-tapestry-heraldic-01-14815b9b',
    state.point(x, top - 2.995 * scale, z),
    Math.PI,
    'path'
  );
  scaleCastlePlacement(banner, scale);
  state.map.terrain.placeables.push(banner);
}

function envelope(state) {
  for (const { model, ...part } of HEARTHFOLD_SPIRE.parts) state.place(part, model);
  for (const [key, [l, b, r, t, eave]] of Object.entries(SPIRE_RANGES)) {
    const id = state.prefix + key;
    const across = key === 'rear';
    if (key !== 'porch') volume(state, id, rect(l, b, r, t), 0, eave, stone);
    const [a, d] = across ? [b, t] : [l, r];
    const peak = eave + (d - a) / 2;
    const gable = windowProfileShape(
      [
        [a, eave],
        [d, eave],
        [(a + d) / 2, peak],
      ],
      across ? l : b,
      across ? r : t,
      (u, h, v) => (across ? state.point(v, h, u) : state.point(u, h, v))
    );
    state.geometry.addSolid({
      id: `${id}:gable`,
      ...stone,
      shape: gable,
      bounds: { min: state.point(l, eave, b), max: state.point(r, peak, t) },
    });
  }
  for (const [key, [x, z]] of Object.entries(SPIRE_DRUMS)) {
    const y = key === 'c' ? 20 : 12;
    volume(state, state.prefix + key, spireDrum(key), 0, y, stone);
    cone(state, key, { x, z }, y);
  }
  for (const s of [-1, 1]) {
    const x = s * 1.81;
    hangStandard(state, s * 2.49, 6.34, -0.03, 0.69);
    hangStandard(state, s * 8.4, 11, 0.77, 1);
    for (const z of [-3.69, -0.4]) {
      volume(
        state,
        `${state.map.id}:porch-foot:${s}:${z}`,
        rect(x - 0.26, z - 0.26, x + 0.26, z + 0.26),
        0,
        0.32,
        trim
      );
      volume(
        state,
        `${state.map.id}:porch-post:${s}:${z}`,
        rect(x - 0.18, z - 0.18, x + 0.18, z + 0.18),
        0.32,
        4,
        stone
      );
    }
    volume(
      state,
      `${state.map.id}:porch-beam:${s}`,
      rect(x - 0.16, -4, x + 0.16, 0),
      3.66,
      4,
      timber
    );
    add(state, 'hospitality-lantern-wall-bracket-01', x, 2.38, -3.88, Math.PI);
  }
  volume(state, `${state.map.id}:porch-tie`, rect(-2, -3.86, 2, -3.54), 3.65, 4, timber);
  state.place(pose('HF_Mod_Wall_Stone_Gable_4m_01', -2, 4, -3.73));
  add(state, 'civic-heraldic-crest-wall-01', 0, 3.87, -3.91, Math.PI);
  for (const [x, z, y, n] of [
    [-13.47, 19.18, 8, 4],
    [5.52, 11.88, 12, 4],
    [6.48, 11.88, 12, 4],
  ]) {
    for (let i = 0; i < n; i++) add(state, 'cottage-chimney-stack', x, y + i, z);
    add(state, 'cottage-chimney-cap', x, y + n, z);
    volume(
      state,
      `${state.prefix}flue:${x}`,
      rect(x - 0.45, z - 0.45, x + 0.45, z + 0.45),
      y,
      y + n + 1,
      stone
    );
  }
}

function opening(state, bay, index) {
  const { x, y, z, dx, dz, width, height, sill, drum } = bay;
  const half = width / 2;
  const id = `${state.prefix}${bay.room}:${index}`;
  const cut = `${id}:opening:0`;
  const across = (u, v) => [x + dz * u + dx * v, z - dx * u + dz * v];
  const box = (a, b, c, d) => rect(a, b, c, d).map(([u, v]) => across(u, v));
  const near = drum ? -1.45 : -1.25,
    far = drum ? 0.42 : 0.27;
  const low = y + sill,
    high = low + height;
  volume(state, id, box(-half - 0.14, near, half + 0.14, 0), y, Math.max(y + 4, high), stone);
  const profile = (lip, front) => {
    const spanX = dx ? 0 : half + lip,
      spanZ = dz ? 0 : half + lip;
    return {
      shape: windowProfileShape(spireProfile(bay, lip), near, front, (u, h, v) => {
        const [a, b] = across(u, v);
        return state.point(a, h, b);
      }),
      bounds: {
        min: state.point(
          x - spanX + Math.min(dx * near, dx * front),
          low - lip,
          z - spanZ + Math.min(dz * near, dz * front)
        ),
        max: state.point(
          x + spanX + Math.max(dx * near, dx * front),
          high + lip,
          z + spanZ + Math.max(dz * near, dz * front)
        ),
      },
    };
  };
  if (bay.lancet || bay.iron)
    state.geometry.addSolid({
      id: `${state.map.id}:surround:${index}`,
      ...(bay.iron ? profile(0.24, 0.32) : profile(0.125, 0.16)),
      ...trim,
    });
  if (bay.window && !bay.lancet) {
    const face = drum ? 0.21 : 0.13;
    for (const s of [-1, 1]) {
      const u = (half + 0.065) * s;
      volume(
        state,
        `${state.map.id}:jamb:${index}:${s}`,
        box(u - 0.065, -0.1, u + 0.065, face),
        low,
        high,
        trim
      );
      const h = s > 0 ? high + 0.075 : low - 0.075;
      volume(
        state,
        `${state.map.id}:lintel:${index}:${s}`,
        box(-half - 0.18, -0.1, half + 0.18, face + 0.03),
        h - 0.075,
        h + 0.075,
        trim
      );
    }
  }
  if (bay.lancet || bay.grand || bay.iron) state.geometry.carve({ id: cut, ...profile(0, far) });
  else volume(state, cut, box(-half, near, half, far), low, high, {}, true);
  state.openings.push({ ...bay, id, cut, bay: bay.room, depth: far });
}

export function buildSpireExterior(scene, owner, source) {
  const state = castleFoundation(owner, source, {
    castle: 'spire',
    name: 'Honour Spire - Royal court',
    frame: { x: -112.5, y: 0, z: -100 },
    cols: 45,
    rows: 49,
  });
  court(state);
  gateAndCurtain(state, scene, source);
  envelope(state);
  SPIRE_OPENINGS.forEach((bay, i) => opening(state, bay, i));
  return state;
}
