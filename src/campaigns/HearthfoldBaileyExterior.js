import {
  BAILEY_CURTAINS,
  BAILEY_HOUSEHOLD,
  BAILEY_RANGES,
  BAILEY_RANGE_FACES,
  BAILEY_TURRETS,
  BAILEY_LANCET,
  BAILEY_LANCET_WALLS,
  baileyLancetProfile,
  BAILEY_KEEP_STONE,
  BAILEY_SHED_ROOF,
  BAILEY_WARDS,
  BAILEY_WATCH,
  BAILEY_WATCH_EXIT,
  BAILEY_WATCH_MIDDLE,
  baileySlateKey,
} from '../config/assets/HearthfoldBaileyAssets.js';
import {
  ALDER_GRATE_FIT,
  ALDER_TURRET_MODELS,
  ALDER_TURRET_ROOF,
} from '../config/assets/HearthfoldAlderTurretAssets.js';
import {
  ALDER_GRAND_DOOR,
  ALDER_GRAND_DOOR_WALL,
  ALDER_STOCK_CASEMENT,
  alderGrandDoorProfile,
} from '../config/assets/HearthfoldAlderHallAssets.js';
import { ALDER_POSTERN } from '../config/assets/HearthfoldAlderEntryAssets.js';
import {
  HEARTHFOLD_HERBALIST_KIT,
  HEARTHFOLD_COTTAGE_KIT,
} from '../config/assets/HearthfoldAssets.js';
import { castleSolidPrefix } from '../config/assets/HearthfoldCastleMaps.js';
import { TerrainGeometry } from '../terrain/TerrainGeometry.js';
import { hearthfoldAuthoredPlacement } from '../terrain/generation/HearthfoldPlacements.js';
import { mapFeetToCampaign } from './CampaignCoordinates.js';
import { ALDER_GATE, ALDER_GATE_LEVER } from './HearthfoldAlderFittings.js';
import {
  addMasonry,
  addTurretBattlement,
  alderTurretCircle,
  alderTurretDoorFootprint,
  carveAlderGateArch,
  nativePlacement,
  openTurretShell,
} from './HearthfoldAlderExterior.js';
import { windowProfileShape } from './HearthfoldAlderWindows.js';
import {
  castleRect as rect,
  castleWall,
  castleVolume as volume,
} from './HearthfoldCastleAssembly.js';

const feet = (m) => m / 0.3;
const stone = { layerId: 'castle', materialStyle: 'stone', materialColor: 0x938776 };
const paving = { ...stone, layerId: 'ground', materialRole: 'paving', materialColor: 0xb1a087 };
const timber = { layerId: 'castle', materialStyle: 'timber', materialColor: 0x624332 };
const body = 'HF_Cas_Body_Straight_01';
const cap = 'HF_Cas_Top_Straight_01';
const base = 'HF_Cas_Tower_Round_Base_01';
const mid = 'HF_Cas_Tower_Round_Mid_01';
const crown = 'HF_Cas_Tower_Round_Top_Battlement_01';
const gate = 'HF_Cas_Gate_Passage_Vault_01';
const casement = 'HF_Cas_Body_Window_Arched_01';
const postern = 'HF_Cas_Body_Postern_01';
const halfTurn = Math.PI;
const quarter = Math.PI / 2;
const pose = (name, x, y, z, yaw = 0) => ({
  name,
  position: [x, y, z],
  quaternion: [0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2)],
});

function baileyPlacement(state, key, x, y, z, yaw = 0, type = 'path') {
  state.map.terrain.placeables.push(
    hearthfoldAuthoredPlacement(state.map, key, state.point(x, y, z), yaw, type)
  );
}

export function castleFoundation(owner, source, { castle, name, frame, cols, rows }) {
  const map = {
    ...owner,
    id: `${owner.id}:${castle}-exterior`,
    name,
    locationId: `${owner.locationId}:${castle}-exterior`,
    originFeet: mapFeetToCampaign(owner, frame),
    grid: { ...owner.grid, cols, rows },
    terrain: {
      ...owner.terrain,
      heights: Array.from({ length: rows }, () => Array(cols).fill(0)),
      biome: 'castle',
      structureGenerationEnabled: false,
      placeables: [],
      coverBounds: [],
    },
  };
  const geometry = new TerrainGeometry({
    widthFeet: cols * 5,
    depthFeet: rows * 5,
    getTerrainHeightFeet: () => 0,
  });
  const models = new Map(source.models.map((o) => [o.source, o]));
  const state = {
    frame,
    map,
    geometry,
    elevation: 0,
    models,
    openings: [],
    prefix: castleSolidPrefix(map.id),
    point: (x, y, z) => ({ x: feet(x) - frame.x, y: feet(y), z: feet(z) - frame.z }),
    place(part, key) {
      const original = models.get(part.name);
      if (!original) throw new Error(`Missing original ${source.name} masonry: ${part.name}`);
      nativePlacement(state, part, original, key);
    },
  };
  return state;
}

function foundation(owner, source) {
  const state = castleFoundation(owner, source, {
    castle: 'bailey',
    name: 'Three-Gate Bailey - Wards',
    frame: { x: -157.5, y: 0, z: -135 },
    cols: 63,
    rows: 60,
  });
  const { geometry } = state;
  // Clear only the buried volume of the custody stack, leaving the yard at grade.
  geometry.carve({
    id: `${state.prefix}cellars`,
    throughTerrain: true,
    bounds: { min: state.point(-13.3, -8.3, -1.4), max: state.point(13.3, -0.18, 25.3) },
  });
  return state;
}

// ── Native gatehouses and patrol circuit ────────────────────────

export function castleGatehouse(
  state,
  scene,
  ward,
  part,
  { track = ALDER_GRATE_FIT.track, model = ALDER_TURRET_MODELS.gateVault } = {}
) {
  const z = ward.corners[0][1];
  if (!part || part.position[0] !== 0 || part.position[2] !== z)
    throw new Error(`Missing original vault at ${ward.name} Gate`);
  const name = ward.gate;
  const vault = state.models.get(gate);
  state.place(part, model);
  addMasonry(state, part, vault, name, []);
  const id = state.prefix + name;
  carveAlderGateArch(state, `${id}:gate-arch`, part, vault.min[2] - 0.025, vault.max[2] + 0.025);
  const { sill } = ALDER_GRATE_FIT;
  const slot = `${id}:portcullis-slot`;
  carveAlderGateArch(state, slot, part, track - 0.13, track + 0.13);
  baileyPlacement(state, ALDER_GATE_LEVER, 2.15, 1.06, z + 2.04);
  const mapId = state.map.id;
  scene.connections.push({
    id: `${mapId}:${name}:portcullis`,
    name: `${ward.name} Gate portcullis`,
    kind: 'door',
    doorProfile: ALDER_GATE,
    open: true,
    locked: false,
    feature: { mapId, volumeIds: [slot] },
    ends: [-1.76, 1.76].map((d) => ({
      mapId,
      positionFeet: state.point(0, part.position[1] + sill, z + d),
    })),
    pathFeet: [],
  });
}

export function castleCurtain(state, { id, x, z, dx, dz, inset, end, bays, yaw }) {
  const prefix = state.prefix + id;
  const strip = (a, b, c, d) =>
    rect(a, b, c, d).map(([u, v]) => [x + dx * u + dz * v, z + dz * u - dx * v]);
  volume(state, prefix, strip(inset, -1.2, end, 1.2), 0, 4.2, stone);
  volume(state, `${prefix}:parapet`, strip(inset, 0.735, end, 1.2), 4.2, 5.2, stone);
  // One continuous walk, including across the cropped end of the last four-metre bay.
  volume(state, `${prefix}:walk`, strip(inset, -1.2, end, 0.73), 4.18, 4.2, paving);
  for (const [i, bay] of bays.entries()) {
    state.place(pose(body, bay.x, 0, bay.z, yaw), bay.body);
    state.place(pose(cap, bay.x, 4, bay.z, yaw), bay.top);
    for (const offset of [1, 3]) {
      const left = bay.at + offset - 0.4,
        right = Math.min(end, left + 0.8);
      if (right - left > 0.001)
        volume(
          state,
          `${prefix}:merlon:${i}-${offset}`,
          strip(left, 0.735, right, 1.2),
          5.2,
          6.2,
          stone
        );
    }
  }
}

function patrol(state, scene, source) {
  for (const run of BAILEY_CURTAINS) castleCurtain(state, run);
  for (const ward of BAILEY_WARDS)
    castleGatehouse(
      state,
      scene,
      ward,
      source.recipe.exterior.find((o) => o.name === gate && o.position[2] === ward.corners[0][1])
    );
  for (const site of BAILEY_TURRETS) {
    for (const [key, y, yaw, model] of [
      [base, 0, site.baseYaw],
      [mid, 4, site.midYaw, site.midModel],
      [crown, 8, 0, ALDER_TURRET_MODELS.roof],
    ]) {
      const part = pose(key, site.x, y, site.z, yaw);
      state.place(part, model);
      addMasonry(state, part, state.models.get(key), `${site.id}:${y}`, []);
    }
    openTurretShell(state, site);
  }
  for (const part of source.recipe.exterior.filter((o) => o.name === 'HF_Cas_Flag_Wall_Bracket_01'))
    state.place(part);
}

// ── Paving and open working bays ────────────────────────────────

function approaches(state) {
  const cartWidth = 2.85;
  const issueWidth = 1.75;
  const loadingWest = 24.7 - issueWidth / 2;
  const routes = [
    [
      3.35,
      [
        [0, -39],
        [0, -28],
      ],
    ],
    [
      3.35,
      [
        [0, -24],
        [0, -12],
      ],
    ],
    [
      3.35,
      [
        [0, -8],
        [0, -4],
        [-2, 2],
        [-2, 8],
      ],
    ],
    [
      2.3,
      [
        [0, -5],
        [-6, -3],
        [-12, -3],
        [-14, 2],
        [-14, 8],
      ],
    ],
    [
      1.85,
      [
        [-12, -3],
        [-16, -3],
        [-18.4, 2],
        [-18.4, 18],
        [-16, 18],
      ],
    ],
    [
      2.1,
      [
        [0, -4],
        [6, -2],
        [6, 8],
      ],
    ],
    [
      cartWidth,
      [
        [-30, -4],
        [-30, -9],
        [-24.5, -15],
        [loadingWest, -15],
      ],
    ],
    [
      cartWidth,
      [
        [29, -12],
        [29, -9],
      ],
    ],
    [
      issueWidth,
      [
        [24.7, -12],
        [24.7, -6],
        [26, -6],
      ],
    ],
    [
      1.7,
      [
        [27, -15],
        [34, -12],
        [34, 11],
        [29, 11],
        [29, 13],
      ],
    ],
    ...[-20, -16, 13, 17].map((x) => [
      2.3,
      [
        [x, -15],
        [x, -18],
      ],
    ]),
  ];
  const pave = castlePaths(state, routes);
  // One cart turning apron joins the two shop approaches without a dip between them.
  pave('loading', rect(loadingWest, -15 - cartWidth / 2, 29 + cartWidth / 2, -12));
  pave('apron', rect(-7.6, 4.5, 2.8, 7.9));
  pave('well', alderTurretCircle({ x: -8.98, z: 0 }, 2.3));
  pave('drill', rect(8.6, -3.2, 17.2, 4.8), 0.006);
  // At grade, a return on either side of the gate leads to the lever and
  // provides a full last stride before the raised threshold of each tower.
  for (const { corners, gate } of BAILEY_WARDS) {
    const z = corners[0][1];
    for (const s of [-1, 1]) {
      const side = (a, b) => rect(a, z + 3.18, b, z + 4.68).map(([x, z]) => [x * s, z]);
      pave(`${gate}:${s}`, side(1.675, 4.15));
      volume(state, `${state.map.id}:${gate}:step:${s}`, side(4.15, 5.65), -0.04, 0.012, {
        ...paving,
        layerId: 'stairs',
      });
    }
  }
  workingBays(state, pave);
}

export function castlePaths(state, routes) {
  const pave = (id, points, top = 0.012) =>
    volume(state, `${state.map.id}:road:${id}`, points, -0.04, top, paving);
  for (const [i, [width, points]] of routes.entries()) {
    for (let j = 1; j < points.length; j++) {
      const [x, z] = points[j];
      pave(`${i}:${j}`, castleWall(points[j - 1], points[j], width));
      if (j < points.length - 1)
        pave(`${i}:${j}:joint`, alderTurretCircle({ x, z }, width / 2, 12));
    }
  }
  return pave;
}

function workingBays(state, pave) {
  for (const [x, z, n] of [
    [-18, -22, 'stable'],
    [15, -22, 'tally'],
  ]) {
    baileyPlacement(state, BAILEY_SHED_ROOF, x + 2, 0, z - 1.29, halfTurn);
    const id = `${state.map.id}:${n}`;
    pave(n, rect(x - 4, z, x + 4, z + 4));
    const roof = windowProfileShape(
      [
        [0, 4.02],
        [4, 2.02],
        [4, 2.3],
        [0, 4.36],
      ],
      -4,
      4,
      (d, h, w) => state.point(x + w, h, z + d)
    );
    state.geometry.addSolid({
      id: `${state.prefix}${n}:roof`,
      shape: roof,
      ...timber,
      bounds: { min: state.point(x - 4, 2.02, z), max: state.point(x + 4, 4.36, z + 4) },
    });
    volume(state, `${id}:beam`, rect(x - 4, z + 3.65, x + 4, z + 3.96), 1.99, 2.24, timber);
    for (const k of [-1, 0, 1]) {
      const a = x + k * 3.86;
      volume(state, `${id}:post:${k}`, rect(a - 0.12, z + 3.68, a + 0.12, z + 3.93), 0, 2, timber);
      volume(
        state,
        `${id}:base:${k}`,
        rect(a - 0.16, z + 3.65, a + 0.16, z + 3.96),
        0,
        0.26,
        stone
      );
    }
    volume(state, `${id}:back`, rect(x - 4, z - 0.09, x + 4, z + 0.08), 0, 4.06, timber);
    for (const s of [-1, 1]) {
      const a = x + s * 3.93;
      volume(
        state,
        `${id}:side:${s}`,
        rect(a - 0.06, z, a + 0.06, z + 3.8),
        0,
        n === 'stable' ? 2 : 1.18,
        timber
      );
    }
  }
  volume(state, `${state.map.id}:stall`, rect(-18.06, -21.98, -17.94, -19.5), 0, 1.2, timber);
}

// ── Openings on both the native and expanded footprints ─────────

const outward = { north: [0, -1], south: [0, 1], west: [-1, 0], east: [1, 0] };
function opening(state, bay, x, y, z, side, type, range = false, room = bay) {
  const [dx, dz] = outward[side];
  const window = type === 'window';
  const grand = type === 'hall';
  const lancet = window && room === 'hall';
  const { halfWidth, height: posternHeight, arch } = ALDER_POSTERN;
  const width = lancet
    ? 2 * BAILEY_LANCET.halfWidth
    : range
      ? window
        ? 0.82
        : 1.52
      : window
        ? 0.88
        : grand
          ? ALDER_GRAND_DOOR.width
          : 2 * halfWidth;
  const height = lancet
    ? BAILEY_LANCET.spring + BAILEY_LANCET.rise - BAILEY_LANCET.sill
    : range
      ? window
        ? 1.1
        : 2.38
      : window
        ? 0.91
        : grand
          ? ALDER_GRAND_DOOR.height
          : posternHeight;
  const sill = lancet ? BAILEY_LANCET.sill - y : window ? (range ? 1.1 : 1.5) : 0;
  const depth = range ? 0.245 : 1.44;
  const id = `${state.prefix}${bay}:${state.openings.length}`;
  const across = (u, v) => [x + dz * u + dx * v, z - dx * u + dz * v];
  const box = (a, b, c, d) => rect(a, b, c, d).map(([u, v]) => across(u, v));
  const cut = `${id}:opening:0`;
  const low = y + sill,
    high = low + height;
  const back = room === 'household-stair' || room === 'linen-gallery' ? -0.02 : -depth;
  volume(
    state,
    id,
    box(-width / 2 - 0.1, Math.max(back, -0.12), width / 2 + 0.1, range ? 0.15 : 1.2),
    y,
    y + (range ? 3 : 4),
    stone
  );
  if (lancet) {
    const face = (id, lip, front) => {
      const shape = windowProfileShape(baileyLancetProfile(lip), -depth, front, (u, h, v) =>
        state.point(x + dz * u, h, z + dz * v)
      );
      return {
        id,
        shape,
        bounds: {
          min: state.point(x - width / 2 - lip, low - lip, z - depth),
          max: state.point(x + width / 2 + lip, high + lip, z + depth),
        },
      };
    };
    state.geometry.addSolid({
      ...face(`${state.map.id}:hall-surround:${x}:${z}`, 0.135, 1.32),
      ...stone,
      materialColor: 0xb5a78c,
    });
    state.geometry.carve(face(cut, 0, depth));
  } else if (window || range) {
    volume(state, cut, box(-width / 2, back, width / 2, depth), low, high, {}, true);
    if (!range)
      volume(state, `${id}:head`, box(-0.3, back, 0.3, depth), high, high + 0.24, {}, true);
    if (range) {
      const trim = (key, a, b, c, d) =>
        volume(
          state,
          `${state.map.id}:trim:${bay}:${state.openings.length}:${key}`,
          box(a, 0.14, b, 0.24),
          c,
          d,
          timber
        );
      for (const s of [-1, 1]) trim(s, (s * width) / 2, s * (width / 2 + 0.105), low, high);
      trim('head', -width / 2 - 0.15, width / 2 + 0.15, high, high + 0.14);
      if (window) trim('sill', -width / 2 - 0.13, width / 2 + 0.13, low - 0.1, low);
    }
  } else {
    const shape = windowProfileShape(
      grand
        ? alderGrandDoorProfile(width, height)
        : [
            [-halfWidth, 0],
            [halfWidth, 0],
            ...arch
              .slice()
              .reverse()
              .map(([span, h]) => [span * halfWidth, h]),
          ],
      back,
      depth,
      (u, h, v) => {
        const [a, b] = across(u, v);
        return state.point(a, y + h, b);
      }
    );
    const spanX = dx ? depth : width / 2,
      spanZ = dz ? depth : width / 2;
    state.geometry.carve({
      id: cut,
      shape,
      bounds: {
        min: state.point(x - spanX, y, z - spanZ),
        max: state.point(x + spanX, y + height, z + spanZ),
      },
    });
  }
  state.openings.push({
    bay,
    room,
    x,
    y,
    z,
    side,
    dx,
    dz,
    window,
    grand,
    lancet,
    width,
    height,
    sill,
    depth,
    id,
    cut,
    range,
  });
}

function workingRanges(state, source) {
  for (const { x, z, yaw, key } of BAILEY_RANGE_FACES)
    state.place(
      pose('HF_Mod_Wall_Stone_2m_01', x, 0, z, yaw),
      key ?? HEARTHFOLD_HERBALIST_KIT.wall
    );
  const roof = source.recipe.exterior.filter((p) =>
    /^HF_Mod_(Roof_Tile_|Wall_Timber_Gable_)/.test(p.name)
  );
  for (const {
    id,
    box: [l, b, r, t],
    openings,
  } of BAILEY_RANGES) {
    const points = rect(l, b, r, t);
    for (const [i, p] of points.entries())
      volume(
        state,
        `${state.prefix}${id}:face:${i}`,
        castleWall(p, points[(i + 1) % 4], 0.3),
        0,
        3,
        stone
      );
    volume(state, `${state.prefix}${id}:roof`, points, 2.9, 3, stone);
    for (const [bay, x, z, side, type = 'window', room] of openings)
      opening(state, bay, x, 0, z, side, type, true, room);
    for (const part of roof) {
      const [x, y, z] = part.position;
      if (id === 'workshop' ? x < 0 : x > 0) continue;
      const end = Math.round(z);
      let zz = z;
      if (id === 'staff') {
        // Both verge sets belong on the gables. Each slope starts at the
        // opposite end of its bay, so select whole tiles by their midpoint.
        if (/_Verge_|_Gable_/.test(part.name)) zz = end === -4 ? b : t;
        else {
          const middle = end - Math.sign(part.quaternion[1]);
          if (middle < 0 || middle >= t - b) continue;
          zz = b + end;
        }
      }
      const eave = part.name === 'HF_Mod_Roof_Tile_Slope_Eave_2m_01';
      state.place(
        { ...part, position: [x + (id === 'workshop' ? 4 : id === 'staff' ? 57 : -2), y, zz] },
        eave ? 'hearthfold-village-shop-tile-eave' : undefined
      );
    }
  }
}

// ── Keep, two terraces and the tall rear watch ─────────────────

function keep(state, source) {
  const entries = [
    ['receiving', -14, 0, 8, 'north', 'door'],
    ['hall', -2, 0, 8, 'north', 'hall'],
    ['east-passage', 6, 0, 8, 'north', 'door'],
    ['post', -16, 0, 18, 'west', 'door'],
    ['post', -12, 0, 20, 'south'],
    ['pantry', -10, 0, 8, 'north'],
    ['receiving', -16, 0, 10, 'west'],
    ['clerks', 10, 0, 8, 'north'],
    ['council', 12, 0, 14, 'east'],
    ['clerks', 12, 0, 10, 'east'],
    ['household-stair', 6, 0, 20, 'south'],
    ['linen-gallery', 6, 4, 20, 'south'],
    ['guest', 10, 4, 20, 'south'],
    ['linen-gallery', 6, 4, 8, 'north'],
    ['lord', 10, 4, 8, 'north'],
    ['lord', 12, 4, 10, 'east'],
    ['solar', 12, 4, 14, 'east'],
    ...[-6, -2, 2].map((x) => ['hall', x, 4, 8, 'north']),
    ['hall', -2, 4, 20, 'south'],
  ];
  const bay = (x, y, z, side) => {
    const [dx, dz] = outward[side];
    const yaw = Math.atan2(dx, dz);
    const entry = entries.find((o) => o[1] === x && o[2] === y && o[3] === z && o[4] === side);
    const lancet =
      y >= 4 &&
      entries.some(
        (o) => o[0] === 'hall' && o[1] === x && o[2] === 4 && o[3] === z && o[4] === side
      );
    const name =
      !entry || entry[5] === 'hall' || lancet ? body : entry[5] === 'door' ? postern : casement;
    const stepped = y === 8 && (side === 'west' || side === 'east');
    const model = stepped
      ? BAILEY_KEEP_STONE.stepped
      : lancet
        ? BAILEY_LANCET_WALLS[y]
        : entry?.[5] === 'hall'
          ? ALDER_GRAND_DOOR_WALL
          : name === casement
            ? ALDER_STOCK_CASEMENT
            : undefined;
    state.place(pose(name, x, y, z, yaw), model);
    const depth = side === 'north' || side === 'south' ? 1.2 : 1.19;
    const a = [x - dz * 2, z + dx * 2],
      b = [x + dz * 2, z - dx * 2];
    const nativeStair = entry?.[0] === 'linen-gallery' || entry?.[0] === 'household-stair';
    const wall = castleWall(a, b, 2 * depth);
    if (nativeStair) {
      wall[0] = a;
      wall[1] = b;
    } else if (stepped) {
      wall[0][0] = wall[1][0] = x - dx * 0.57;
    }
    volume(state, `${state.prefix}keep:${x}:${y}:${z}:${side}`, wall, y, y + 4, stone);
  };
  for (const y of [0, 4, 8]) {
    for (const x of [-14, -10, -6, -2, 2, 6, 10]) {
      if ((y > 0 && x < -8) || (y === 8 && x > 4)) continue;
      bay(x, y, 8, 'north');
      if (x >= -2) bay(x, y, 20, 'south');
    }
    for (const z of [10, 14, 18]) {
      if (y === 0) bay(-16, y, z, 'west');
      else if (z !== 18) bay(y === 8 ? -7.3 : -8, y, z, 'west');
      bay(y === 8 ? 3.3 : 12, y, z, 'east');
    }
  }
  // The guard casement needs a whole bay centred between a short return and W.
  bay(-12, 0, 20, 'south');
  state.place(pose(body, -14, 0, 20), BAILEY_KEEP_STONE.left);
  volume(state, `${state.prefix}return:post`, rect(-16, 18.8, -14, 21.2), 0, 4, stone);
  for (const y of [0, 4, 8]) {
    state.place(pose(body, -6, y, 20), BAILEY_KEEP_STONE.right);
    if (y) state.place(pose(body, y === 8 ? -7.3 : -8, y, 18, -quarter), BAILEY_KEEP_STONE.left);
  }
  volume(state, `${state.prefix}return:rear`, rect(-6, 18.8, -4, 21.2), 0, 12, stone);
  volume(state, `${state.prefix}return:west`, rect(-9.19, 16, -6.81, 18), 4, 8, stone);
  volume(state, `${state.prefix}return:upper`, rect(-8.49, 16, -6.11, 18), 8, 12, stone);
  for (const [room, x, y, z, side, type] of entries)
    opening(state, room, x, y, z, side, type ?? 'window');
  for (const part of source.recipe.exterior.filter((p) =>
    p.name.startsWith('HF_Mod_Roof_Slate_')
  )) {
    const [x, , z] = part.position;
    state.place(part, x < -5.5 && z > 15.9 ? baileySlateKey(x, z) : undefined);
  }
  for (const z of [8, 20]) {
    const front = z === 8;
    const face = front ? 9.33 : 18.67;
    const { rising, falling, watchGable, ridge } = BAILEY_KEEP_STONE;
    for (const [x, y, fit] of [
      [-6, 12, front ? falling : watchGable],
      [-2, 12],
      [2, 12, front ? rising : falling],
      [-2, 16, ridge],
    ])
      state.place(pose(body, x, y, face, front ? halfTurn : 0), fit);
    const shape = windowProfileShape(
      [
        [-6, 12],
        [6, 12],
        [0, 18],
      ],
      face - 1.2,
      face + 1.2,
      (x, y, depth) => state.point(x - 2, y, depth)
    );
    state.geometry.addSolid({
      id: `${state.prefix}hall-gable:${z}`,
      bounds: { min: state.point(-8, 12, face - 1.2), max: state.point(4, 18, face + 1.2) },
      shape,
      ...stone,
    });
  }
  volume(state, `${state.prefix}slate-plate`, rect(-8, 8, 4, 20), 11.78, 12, stone);
  volume(
    state,
    `${state.map.id}:watch-return`,
    alderTurretCircle({ x: -8, z: 20 }, 2.75),
    11.7,
    15,
    {},
    true
  );
  for (const x of [-6, 2])
    baileyPlacement(
      state,
      'hearthfold-castles-cas-tapestry-heraldic-01-14815b9b',
      x,
      3.96,
      6.65,
      halfTurn
    );
  state.place(pose('HF_Cas_Heraldic_Crest_Wall_01', -2, 4.24, 21.34));
  for (const x of [-14, -2, 6])
    for (const d of [-1.45, 1.45])
      state.place(pose('HF_Vil_Part_Lantern_Wall_01', x + d, 2.18, 6.63, halfTurn));
}

function terraces(state) {
  for (const [l, r, y] of [
    [-16, -8, 4.2],
    [4, 12, 8],
  ]) {
    const name = l < 0 ? 'kitchen' : 'east';
    const id = `${state.map.id}:${name}-terrace`;
    const deck = rect(l, 8, r, 20);
    volume(state, id, deck, y - 0.2, y, { ...paving, layerId: 'stairs', materialColor: 0x918a7c });
    const side = l < 0 ? l : r;
    for (const z of [10, 14, 18])
      state.place(pose(cap, side, y - 0.2, z, l < 0 ? -quarter : quarter));
    for (const z of [8, 20])
      for (const x of [l + 2, l + 6]) {
        const trim =
          z === 20 && x === -10
            ? BAILEY_KEEP_STONE.watchCap
            : z === 20 && x === 6
              ? BAILEY_KEEP_STONE.coping
              : undefined;
        state.place(pose(cap, x, y - 0.2, z, z === 8 ? halfTurn : 0), trim);
      }
    for (const [edge, box] of [
      ['front', [l - 0.1, 6.8, r + 0.1, 7.27]],
      ['back', [l - 0.1, 20.73, r + 0.1, 21.2]],
      ['side', [l < 0 ? l - 1.2 : r + 0.73, 8, l < 0 ? l - 0.73 : r + 1.2, 20]],
    ])
      volume(state, `${state.prefix}${name}:${edge}`, rect(...box), y - 0.2, y + 1, stone);
  }
  for (const [x, z, deck] of [
    [-15.33, 13.12, 4.2],
    [11.4, 15.25, 8],
  ]) {
    const stack = deck - 0.36;
    for (let i = 0; i < 3; i++)
      baileyPlacement(state, HEARTHFOLD_COTTAGE_KIT.chimneyStack, x, stack + i, z);
    baileyPlacement(state, HEARTHFOLD_COTTAGE_KIT.chimneyCap, x, stack + 3, z);
    volume(
      state,
      `${state.prefix}flue:${x}`,
      rect(x - 0.46, z - 0.46, x + 0.46, z + 0.46),
      deck,
      stack + 4.08,
      stone
    );
  }
  const half = ALDER_TURRET_ROOF.hatchHalfFeet * 0.3;
  const [hx, hz] = BAILEY_HOUSEHOLD;
  state.eastWell = volume(
    state,
    `${state.map.id}:east-well`,
    rect(hx - half, hz - half, hx + half, hz + half),
    7.7,
    8.02,
    {},
    true
  );
  const [x, z] = BAILEY_WATCH;
  const watch = { x, z };
  const id = state.prefix + 'watch';
  const outward = BAILEY_WATCH_EXIT;
  state.place(pose(base, x, 0, z, Math.atan2(-outward.dx, -outward.dz)));
  state.place(pose(mid, x, 4, z), BAILEY_WATCH_MIDDLE);
  state.place(pose('HF_Cas_Tower_Round_Mid_Window_01', x, 8, z));
  const roof = pose(crown, x, 12, z);
  state.place(roof, ALDER_TURRET_MODELS.roof);
  volume(state, id, alderTurretCircle(watch, 2.68), 0, 12, stone);
  volume(state, `${id}:shaft`, alderTurretCircle(watch, 2.31), -0.22, 12.01, {}, true);
  // Square the inside of the curved shell at the post's west-facing threshold.
  volume(state, `${id}:post-reveal`, rect(-10.25, 18.53, -9.44, 20.21), 0, 2.42, {}, true);
  state.watchDoor = volume(
    state,
    `${id}:roof-door`,
    alderTurretDoorFootprint(watch, outward, 1.42, 3.38),
    outward.sill,
    outward.head,
    {},
    true
  );
  addTurretBattlement(state, roof, `${id}:lookout`);
  state.watchWell = volume(
    state,
    `${id}:well`,
    rect(x - half, z - half, x + half, z + half),
    11.78,
    12.22,
    {},
    true
  );
}

export function buildBaileyExterior(scene, owner, source) {
  const state = foundation(owner, source);
  approaches(state);
  patrol(state, scene, source);
  workingRanges(state, source);
  keep(state, source);
  terraces(state);
  for (const part of source.recipe.exterior) {
    if (part.name === 'HF_Vil_Well_Stone_01')
      state.place({ ...part, position: [part.position[0], 0.012, part.position[2]] });
    if (part.name === 'HF_Cas_Bell_Alarm_Frame_01') state.place({ ...part, position: [9, 0, -6] });
    if (part.name === 'HF_Cmp_Dummy_Armored_01')
      state.place({ ...part, position: [part.position[0], 0.006, part.position[2]] });
  }
  return state;
}
