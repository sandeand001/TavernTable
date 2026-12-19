import { HEARTHFOLD_MINSTER } from '../config/assets/HearthfoldAssets.js';
import { BAILEY_SHED_ROOF } from '../config/assets/HearthfoldBaileyAssets.js';
import { MINSTER_OPENINGS } from '../config/assets/HearthfoldMinsterPlan.js';
import { hearthfoldAuthoredPlacement } from '../terrain/generation/HearthfoldPlacements.js';
import { mapFeetToLocalWorld } from './CampaignCoordinates.js';
import { alderTurretCircle } from './HearthfoldAlderExterior.js';
import { windowProfileShape } from './HearthfoldAlderWindows.js';
import { castlePaths } from './HearthfoldBaileyExterior.js';
import { castleRect as rect, castleVolume as volume } from './HearthfoldCastleAssembly.js';

// Street widths followed by successive site X,Z pairs. End the wide paving
// short of each vault: the eight 3.18 m necks pass between the two drums.
const approaches = [
  [4, 66, -28, 59.1, -28],
  [3.18, 59.1, -28, 52.9, -28],
  [4, 52.9, -28, 3.1, -28],
  [3.18, 3.1, -28, -3.1, -28],
  [4, -3.1, -28, -22, -28],
  [4, 28, -51, 28, -3.1],
  [3.18, 28, -3.1, 28, 3.1],
  [4, 28, 3.1, 28, 52.9],
  [3.18, 28, 52.9, 28, 59.1],
  [4, 28, 59.1, 28, 66],
  [4, -28, -66, -28, -59.1],
  [3.18, -28, -59.1, -28, -52.9],
  [4, -28, -52.9, -28, -50.6, -22, -50.6, -22, -5.4, -28, -5.4, -28, -3.1],
  [3.18, -28, -3.1, -28, 3.1],
  [4, -28, 3.1, -28, 5.3, -18, 5.3, -18, 28, -3.1, 28],
  [3.18, -3.1, 28, 3.1, 28],
  [4, 3.1, 28, 28, 28],
  [4, -66, 28, -59.1, 28],
  [3.18, -59.1, 28, -52.9, 28],
  [4, -52.9, 28, -40.5, 28, -40.5, 22.5, -39.5, 22.5],
  [2.6, -39.5, 22.5, -18, 22.5],
  [3, -18, 28, -18, 50, -45, 50],
  [3, 28, 27, 39, 27, 39, 34.5],
  [3, 28, 28, 28, 31.5, 11, 31.5],
  [2.4, -48.2, -50.6, -7, -50.6, -7, -39.25],
  [2.4, -48.2, -50.6, -48.2, -44],
  [2.4, -36, -50.6, -36, -31, -22, -31],
  [2.4, -22, -28, -22, -28.8, -5.4, -28.8, -5.4, -30.8],
  [2.4, -7, -30.8, -5.4, -30.8],
  [2.4, -22, -20, -45, -20],
  [2.4, -39, -20, -39, -15.2],
  [2.4, -22, -25.6, -15, -25.6],
  [2.4, -22, -10, -15.2, -10],
  [2.4, -9, -19.4, -4.65, -19.4, -4.65, -25.6, -15, -25.6],
  [2.4, 10, -51, 28, -51],
  [2.4, 19, -28, 19, -33.35, 18, -33.35],
  [2.4, 28, -38, 33.8, -38, 33.8, -44, 39.8, -44],
  [2.4, 28, -18.75, 16, -18.75, 15.2, -20],
  [2.4, 16, -18.75, 16, -17.2],
  [2.4, 28, -13, 33, -13, 33, -7, 39.5, -7],
  [2.4, 43, -28, 43, -25.6, 47, -25.6],
  [2.4, 39, -28, 39, -25.6],
  [2.4, 28, -5.2, 5.2, -5.2, 3.2, -3.2],
  [2.4, -46, 21.2, -46, 33.8],
  [2.4, -46, 33.6, -39.2, 33.6],
  [2.4, -18, 36.2, -30, 36.2],
  [2.4, -18, 34, -12.6, 34],
  [2.4, -18, 46, -12.6, 46],
  [2.4, -18, 11, -10.2, 11],
  [2.4, -18, 17, -16.2, 17],
  [2.4, -18, 16.03, -20.8, 16.03],
  [2.4, 13, 6, 45, 6, 45, 10.8],
  [2.4, 20.5, 16, 28, 16],
  [2.4, 39, 30, 43.6, 30, 43.6, 40.8],
  [2.4, 11, -28, 11, -25.2],
  [2.4, 22, -51, 22, -45.2],
  [2.4, 66, -28, 66, 36, 64.5, 38.2],
];

const yards = [
  [-50, -50.8, -38, -48],
  [-38, -34, -26, -28],
  [-50, -22, -34, -18],
  [-18, -27, -5, -24],
  [7, -52, 25, -48],
  [30, -47, 35, -34],
  [14, -24, 26, -16],
  [18, -16, 26, -8],
  [36, -10, 50, -3],
  [-49, 20, -30, 23],
  [-50, 32, -38, 35],
  [-38, 34, -33, 35],
  [-49, 47, -41, 51.5],
  [-16, 30, -11.4, 50],
  [8, 4, 22, 8],
  [32, 4, 49, 8],
  [34, 23, 50, 34],
  [7, 30, 24, 34],
  [14, 34, 24, 48],
];
const soil = { layerId: 'ground', materialStyle: 'grass', materialColor: 0xaf8e66 };
const wood = { layerId: 'castle', materialStyle: 'timber', materialColor: 0x68442b };

function streetPlan(state) {
  for (const [i, box] of yards.entries())
    volume(state, `${state.map.id}:yard:${i}`, rect(...box), -0.04, 0.006, soil);
  const paths = approaches.map(([w, ...pairs]) => {
    const points = [];
    for (let i = 0; i < pairs.length; i += 2) points.push([pairs[i], pairs[i + 1]]);
    return [w, points];
  });
  for (const { window, host, x, z, dx, dz, grand } of MINSTER_OPENINGS) {
    if (window) continue;
    const run = host === 'grain' && dx ? 4.55 : host === 'court' || host === 'nave' ? 3 : 1.8;
    paths.push([
      grand ? 2.5 : 1.84,
      [
        [x, z],
        [x + dx * run, z + dz * run],
      ],
    ]);
  }
  return castlePaths(state, paths);
}

function extent({ points }) {
  const xs = points.map(([x]) => x),
    zs = points.map(([, z]) => z);
  return [Math.min(...xs), Math.min(...zs), Math.max(...xs), Math.max(...zs)];
}

// These five stock originals belong to the existing commerce and village kits
// rather than manor.json. Keep their measured, off-centre pivots.
const extra = {
  cart: ['commerce-hand-cart-push-01', -1.32296, -0.56, 0.70015, 0.56, 0.99435],
  log: ['carpenter-sawhorse', -0.66, -0.40962, 1.14088, 0.42958, 0.80106],
  bale: ['barn-hay-bale', -0.59258, -0.5482, 0.53565, 0.54843, 0.85165],
  water: ['crafts-barrel-water-03', -0.40842, -0.39576, 0.37647, 0.40009, 1.0578],
  crates: ['commerce-crate-stack-four-01', -0.63033, -0.25966, 0.63094, 0.29906, 1.157],
};

function stock(state, name, x, z, yaw = 0) {
  const original = state.models.get(name);
  const [key, l, s, r, n, height] = extra[name] ?? [];
  const { modelKey, min, max } = original ?? {
    modelKey: `hearthfold-${key}`,
    min: [l, 0, s],
    max: [r, height, n],
  };
  const c = Math.cos(yaw),
    d = Math.sin(yaw);
  const u = (min[0] + max[0]) / 2,
    v = (min[2] + max[2]) / 2;
  const center = state.point(x, 0, z);
  const support = state.geometry.findSupport(center.x, center.z, { belowFeet: 0.1 });
  if (!support) throw new Error(`Unsupported Minster stock: ${name} at ${x},${z}`);
  const y = support.heightFeet * 0.3;
  const pivot = state.point(x - u * c - v * d, y - min[1], z + u * d - v * c);
  state.map.terrain.placeables.push(
    hearthfoldAuthoredPlacement(state.map, modelKey, pivot, yaw, 'structure')
  );
  const w = (max[0] - min[0]) / 2,
    h = (max[2] - min[2]) / 2;
  const dx = Math.abs(w * c) + Math.abs(h * d);
  const dz = Math.abs(h * c) + Math.abs(w * d);
  state.map.terrain.coverBounds.push({
    min: mapFeetToLocalWorld(state.map, state.point(x - dx, y, z - dz)),
    max: mapFeetToLocalWorld(state.map, state.point(x + dx, y + max[1] - min[1], z + dz)),
  });
}

function gardens(state, source, pave) {
  const plants = source.recipe.exterior.filter((p) =>
    ['HF_Mkt_Planter_Stone_01', 'HF_Mkt_FlowerBucket_PinkYellow_01'].includes(p.name)
  );
  for (const garden of source.recipe.rooms.filter((r) => r.kind === 'garden')) {
    const [l, s, r, n] = extent(garden);
    const x = (l + r) / 2,
      z = (s + n) / 2;
    const id = `${state.map.id}:${garden.id}`;
    const fountain = garden.focal === 'fountain';
    const grass = { ...soil, materialRole: 'grass', materialColor: 0x799057 };
    volume(state, id, rect(l, s, r, n), -0.04, 0.006, grass);
    pave(`${garden.id}:east`, rect(l, z - 0.56, r, z + 0.56));
    pave(`${garden.id}:north`, rect(x - 0.56, s, x + 0.56, n));
    const plinth = fountain ? 2.6 : 1.7;
    pave(`${garden.id}:plinth`, alderTurretCircle({ x, z }, plinth, 16));
    stock(state, fountain ? 'HF_Vil_Fountain_Square_01' : 'HF_Vil_Well_Stone_01', x, z);
    for (const side of [-1, 1]) {
      for (const end of [-1, 1]) {
        const a = side < 0 ? l + 0.65 : x + 0.7,
          b = end < 0 ? s + 0.65 : z + 0.7;
        const c = side < 0 ? x - 0.7 : r - 0.65,
          d = end < 0 ? z - 0.7 : n - 0.65;
        volume(state, `${id}:bed:${side}:${end}`, rect(a, b, c, d), 0, 0.01, {
          ...grass,
          materialColor: 0x556f41,
        });
        for (let u = a + 0.62; u < c; u += 1.25) {
          for (let v = b + 0.68; v < d; v += 1.28) {
            if (
              Math.hypot(u - x, v - z) < plinth + 0.3 ||
              plants.some(({ position: [px, , pz] }) => Math.hypot(u - px, v - pz) < 0.94)
            )
              continue;
            state.map.terrain.placeables.push(
              hearthfoldAuthoredPlacement(
                state.map,
                'hearthfold-herbalist-lavender',
                state.point(u, 0.01, v),
                side * end,
                'path'
              )
            );
          }
        }
      }
      stock(
        state,
        'HF_Fur_Bench_Plank_01',
        side < 0 ? l + 0.29 : r - 0.29,
        z + side * (fountain ? 2.2 : 4),
        (side * Math.PI) / 2
      );
    }
  }
  for (const {
    name,
    position: [x, , z],
  } of plants)
    stock(state, name, x, z);
}

function galleries(state, source, pave) {
  const column = source.recipe.exterior.find((a) => a.name === 'HF_Cas_Pillar_Marble_01');
  for (const {
    id,
    box: [l, s, r, n],
    rise,
  } of HEARTHFOLD_MINSTER.roofs.filter((a) => a.gallery)) {
    pave(id, rect(l, s, r, n), 0.009);
    // The grain door occupies the centre of the original colonnade. Span
    // that entrance and carry the outer beam on twin posts off the apron.
    for (const x of [l, r]) {
      const stations =
        id === 'cloister' ? [s, s + 4, s + 8, n] : x === l ? [s, n] : [s, s + 2, n - 2, n];
      for (const z of stations) state.place({ ...column, position: [x, 0, z] });
      volume(
        state,
        `${state.map.id}:${id}:beam:${x}`,
        rect(x - 0.13, s, x + 0.13, n),
        3.92,
        rise + 0.04,
        wood
      );
    }
  }
}

function shelters(state, source) {
  for (const room of source.recipe.rooms.filter((o) => o.kind === 'open-structure')) {
    const [l, s, r, n] = extent(room);
    const repair = room.id === 'repair-shelter';
    const id = `${state.map.id}:${room.id}`;
    const roof = source.recipe.exterior.find(
      (a) => a.name === room.source && a.position[2] === s + 2
    );
    // Retain only the thatch and its pitched soffit. The display stable's
    // horses, partitions and trough would occupy the working coach bays.
    state.place(roof, repair ? HEARTHFOLD_MINSTER.repairRoof : BAILEY_SHED_ROOF);
    const peak = repair ? 4.16 : 4.36;
    const toe = repair ? 2.23 : 2.3;
    state.geometry.addSolid({
      ...wood,
      id: `${state.prefix}${room.id}:roof`,
      shape: windowProfileShape(
        [
          [l, 4.02],
          [r, 2.02],
          [r, toe],
          [l, peak],
        ],
        s,
        n,
        state.point
      ),
      bounds: { min: state.point(l, 2.02, s), max: state.point(r, peak, n) },
    });
    volume(state, `${id}:floor`, rect(l, s, r, n), -0.04, 0.006, soil);
    volume(state, `${id}:back`, rect(r - 0.19, s, r - 0.03, n), 0, 2.23, wood);
    volume(state, `${id}:plate`, rect(l + 0.08, s, l + 0.34, n), 3.65, 4.12, wood);
    for (const z of [s + 0.16, s + 4, n - 0.16])
      volume(state, `${id}:post:${z}`, rect(l + 0.1, z - 0.1, l + 0.32, z + 0.1), 0, 3.85, wood);
    for (const z of [s, n - 0.12])
      volume(state, `${id}:rail:${z}`, rect(l + 0.18, z, r - 0.1, z + 0.12), 0, 1.12, wood);
  }
}

function market(state, source) {
  for (const stall of source.recipe.rooms.filter((r) => r.kind === 'stall')) {
    const [l, s, r, n] = extent(stall);
    const { quaternion } = source.recipe.exterior.find((a) => a.name === stall.source);
    stock(
      state,
      stall.source,
      (l + r) / 2,
      (s + n) / 2,
      2 * Math.atan2(quaternion[1], quaternion[3])
    );
  }
  stock(state, 'HF_Vil_Well_Stone_01', 42, -7);
  stock(state, 'cart', -14, 43);
  stock(state, 'cart', 22, 20);
  stock(state, 'log', 36, 32);
  stock(state, 'crates', 44, 22);
  stock(state, 'crates', 32, -46);
  stock(state, 'HF_Int_Cask_Standing_Large_01', -48, 33);
  stock(state, 'HF_Mkt_Grain_Sack_Open_01', 18, 20.8);
  for (const z of [33, 34.5, 45.75, 47.25]) stock(state, 'bale', -8.4, z);
  for (const z of [38.7, 41.1]) stock(state, 'water', -8.4, z);
  for (const z of [36.6, 43.2]) stock(state, 'HF_Cft_ToolChest_Open_01', 21.83, z);
  for (const z of [38.5, 41]) stock(state, 'log', 20.6, z);
  for (const x of [-47.85, -46.2, -43.5]) stock(state, 'crates', x, 48);
  stock(state, 'crates', 17.5, 13.6);
}

export function buildMinsterStreets(state, source) {
  const pave = streetPlan(state);
  gardens(state, source, pave);
  galleries(state, source, pave);
  shelters(state, source);
  market(state, source);
}
