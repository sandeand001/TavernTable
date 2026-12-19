import { HEARTHFOLD_CASTLE_ORIGINALS } from './HearthfoldCastleOriginals.js';
import { HEARTHFOLD_DEFENCE_ASSETS } from './HearthfoldDefenceAssets.js';
import { lancetProfile, nativeCut } from './HearthfoldAlderHallAssets.js';
import {
  ALDER_TURRET_DOORWAYS as exits,
  ALDER_TURRET_MODELS,
} from './HearthfoldAlderTurretAssets.js';

// Sheet 1, in native metres. The first edge of each circuit contains a gate.
export const BAILEY_WARDS = [
  {
    gate: 'cart',
    name: 'Cart',
    corners: [
      [-34, -26],
      [30, -26],
      [38, -14],
      [38, 20],
      [24, 38],
      [-24, 38],
      [-38, 18],
      [-38, -10],
    ],
  },
  {
    gate: 'well',
    name: 'Well',
    corners: [
      [-20, -10],
      [20, -10],
      [20, 22],
      [8, 30],
      [-18, 30],
      [-24, 14],
    ],
  },
];
export const BAILEY_WATCH = [-8, 20];
export const BAILEY_HOUSEHOLD = [6, 18];
export const BAILEY_SUPPLY = [-14.2, 10.35];
export const BAILEY_INSIDE = 1.75;
export const BAILEY_CURTAINS = [];
export const BAILEY_TURRETS = [];
export const HEARTHFOLD_BAILEY_ASSETS = [];

const body = HEARTHFOLD_DEFENCE_ASSETS.find((o) => o.source === 'HF_Cas_Body_Straight_01');
const top = HEARTHFOLD_DEFENCE_ASSETS.find((o) => o.source === 'HF_Cas_Top_Straight_01');
const mid = HEARTHFOLD_CASTLE_ORIGINALS.find((o) => o.source === 'HF_Cas_Tower_Round_Mid_01');

function fit(asset, suffix, cuts, planes = []) {
  if (!cuts.length && !planes.length) return asset.id;
  const id = `hearthfold-bailey-${suffix}`;
  HEARTHFOLD_BAILEY_ASSETS.push(
    Object.freeze({
      ...asset,
      id,
      geometrySource: asset.id,
      protectedAssetId: asset.id,
      ...(cuts.length ? { meshCutouts: cuts } : {}),
      ...(planes.length ? { meshClipPlanes: planes } : {}),
    })
  );
  return id;
}

const plane = (x, y, z, d) => ({ normal: { x, y, z }, distance: d / 2 });

// Keep the original thatch above its pitched soffit, but not the trough,
// gate or partitions moulded into the three-stall display model.
export const BAILEY_SHED_ROOF = fit(
  HEARTHFOLD_CASTLE_ORIGINALS.find((o) => o.source === 'HF_Cas_LeanTo_Stable_01'),
  'open-shed',
  [],
  [plane(0, -1, 0.5, -4.64)]
);

export const BAILEY_KEEP_STONE = Object.freeze({
  left: fit(body, 'return-left', [], [plane(1, 0, 0, 0)]),
  right: fit(body, 'return-right', [], [plane(-1, 0, 0, 0)]),
  watchCap: fit(top, 'return-cap', [], [plane(1, 0, 0, -0.33)]),
  // Thin the back of the upper wall and coping, not the outside face.
  stepped: fit(body, 'clerestory-side', [], [plane(0, 0, -1, 0.57)]),
  coping: fit(top, 'terrace-rear', [], [plane(0, 0, -1, 0.61)]),
  rising: fit(body, 'gable-left', [], [plane(-1, 1, 0, 2)]),
  falling: fit(body, 'gable-right', [], [plane(1, 1, 0, 2)]),
  ridge: fit(body, 'gable-peak', [], [plane(-1, 1, 0, 2), plane(1, 1, 0, 2)]),
  watchGable: fit(body, 'gable-watch', [], [plane(-1, 1, 0, 2), plane(-1, 0, 0, -0.47)]),
});

// Cut the two faces of each round storey perpendicular to its own wall walks.
// The collision openings use the same unit vectors, not a rounded compass angle.
function radialCut({ dx, dz, halfWidth, sill, head }, y, inner = 1.35, outer = 3) {
  return {
    min: { x: -1.7, y: (sill - y) / 2, z: -1.7 },
    max: { x: 1.7, y: (head - y) / 2, z: 1.7 },
    planes: [
      plane(dx, 0, dz, outer),
      plane(-dx, 0, -dz, -inner),
      plane(-dz, 0, dx, halfWidth),
      plane(dz, 0, -dx, halfWidth),
      plane(0, -1, 0, y - sill),
      plane(0, 1, 0, head - y),
    ],
  };
}

export const BAILEY_WATCH_EXIT = {
  dx: -Math.sqrt(3) / 2,
  dz: -0.5,
  ...exits.wall,
};
export const BAILEY_WATCH_MIDDLE = fit(mid, 'watch-exit', [radialCut(BAILEY_WATCH_EXIT, 4)]);

// Sheet 6: one high light crosses the joint between two 4 m masonry courses.
// The same profile cuts both original meshes and both playable wall faces.
export const BAILEY_LANCET = Object.freeze({
  halfWidth: 0.55,
  sill: 7.3,
  spring: 9.56,
  rise: 0.52,
});
export function baileyLancetProfile(lip = 0) {
  const { halfWidth, sill, spring, rise } = BAILEY_LANCET;
  return lancetProfile(halfWidth + lip, sill - lip, spring, rise + lip);
}
export const BAILEY_LANCET_WALLS = Object.fromEntries(
  [4, 8].map((y) => [
    y,
    fit(body, `hall-lancet-${y}`, [
      nativeCut(
        baileyLancetProfile().map(([u, h]) => [u, h - y]),
        -1.45,
        1.45
      ),
    ]),
  ])
);

const direction = (x, z) => ({ dx: x / Math.hypot(x, z), dz: z / Math.hypot(x, z) });
function turret(ward, points, i, fitBay) {
  const [x, z] = points[i];
  const side = i === 1 ? -1 : i === 2 ? 1 : 0;
  const name = side < 0 ? 'west' : 'east';
  const id = side ? `gate-${ward.gate}-${name}` : `${ward.gate}-${i || 1}`;
  const [previous, next] = [-1, 1].map((delta) => {
    const [a, b] = points[(i + delta + points.length) % points.length];
    return direction(a - x, b - z);
  });
  const inward = side ? { dx: 0, dz: 1 } : direction(previous.dx + next.dx, previous.dz + next.dz);
  const wardDoor = { id: 'ward', kind: 'ward', ...exits.ward, ...inward };
  const wall = (id, vector) => ({ id, kind: 'wall', ...exits.wall, ...vector });
  const walks = side
    ? [
        wall('walk', { dx: side, dz: 0 }),
        { id: 'gate', kind: 'gate', dx: -side, dz: 0, ...exits.gate },
      ]
    : [wall('previous', previous), wall('next', next)];
  return {
    id,
    x,
    z,
    name: side ? `${ward.name} Gate ${name}` : `${ward.name} ward tower ${i ? i - 1 : 1}`,
    baseYaw: Math.atan2(-wardDoor.dx, -wardDoor.dz),
    midYaw: side < 0 ? Math.PI : 0,
    midModel: side
      ? ALDER_TURRET_MODELS.gateTower
      : fitBay(
          mid,
          `${id}-walks`,
          walks.map((d) => radialCut(d, 4))
        ),
    doors: [wardDoor, ...walks],
  };
}

// ── Curtain masonry ────────────────────────────────────────────

function curtain(a, b, fitBay) {
  const id = `${a.id}-to-${b.id}`;
  const length = Math.hypot(b.x - a.x, b.z - a.z);
  const { dx, dz } = direction(b.x - a.x, b.z - a.z);
  const yaw = Math.atan2(dz, -dx);
  const inset = 2.3;
  const end = length - inset;
  const bays = [];
  for (let at = inset; at < end - 1e-6; at += 4) {
    const width = Math.min(4, end - at);
    const cuts =
      width < 4 - 1e-6
        ? [
            {
              min: { x: -1.1, y: -0.1, z: -1 },
              max: { x: (2 - width) / 2, y: 2.1, z: 1 },
            },
          ]
        : [];
    const suffix = `${id}-${bays.length}`;
    const flank = [...cuts];
    for (const [site, offset] of [
      [a, 0],
      [b, length],
    ]) {
      const gap = offset === 0 ? at : length - at - width;
      if (gap > 3.3) continue;
      const door = site.doors[0];
      const ux = -door.dx * dx - door.dz * dz;
      const uz = door.dx * dz - door.dz * dx;
      if (Math.abs(uz) * gap > 1.42 * Math.abs(ux) + door.halfWidth) continue;
      const cut = radialCut({ ...door, dx: ux, dz: uz }, 0, 1.36, 3.3);
      const shift = (at + 2 - offset) / 2;
      cut.min.x += shift;
      cut.max.x += shift;
      for (const p of cut.planes) p.distance += shift * p.normal.x;
      flank.push(cut);
    }
    bays.push({
      x: a.x + (at + 2) * dx,
      z: a.z + (at + 2) * dz,
      at,
      width,
      body: fitBay(body, `${suffix}-base`, flank),
      top: fitBay(top, `${suffix}-cap`, cuts),
    });
  }
  return { id, x: a.x, z: a.z, dx, dz, yaw, inset, end, bays };
}

export function castleWard(ward, fitBay) {
  const [first, ...rest] = ward.corners;
  const points = [first, [-4.9, first[1]], [4.9, first[1]], ...rest];
  const sites = points.map((_, i) => turret(ward, points, i, fitBay));
  const runs = [];
  for (const [i, site] of sites.entries())
    if (i !== 1) runs.push(curtain(site, sites[(i + 1) % sites.length], fitBay));
  return { sites, runs };
}

for (const ward of BAILEY_WARDS) {
  const { sites, runs } = castleWard(ward, fit);
  BAILEY_TURRETS.push(...sites);
  BAILEY_CURTAINS.push(...runs);
}

// ── Working ranges: one schedule for both sides of every opening ──

// The first field identifies the permanent exterior bay. The last, when
// different, names the room shared by several bays behind the facade.
export const BAILEY_RANGES = [
  {
    id: 'barracks',
    box: [-33, -4, -27, 8],
    openings: [
      ['ready', -30, -4, 'north', 'door'],
      ['ready', -28.35, -4, 'north'],
      ['bunks', -30, 8, 'south'],
      ...[3.5 - 2.68 / BAILEY_INSIDE, 3.5 + 5.36 / BAILEY_INSIDE].flatMap((z) => [
        ['bunks', -33, z, 'west'],
        ['bunks', -27, z, 'east'],
      ]),
    ],
  },
  {
    id: 'workshop',
    box: [26, -9, 32, 9],
    openings: [
      ['delivery', 29, -9, 'north', 'door'],
      ['issue', 26, -6, 'west', 'door', 'delivery'],
      ['delivery', 32, -6, 'east'],
      ['repairs', 32, 0, 'east', 'window', 'delivery'],
      ['armoury', 32, 6, 'east'],
      ['issue', 27, 9, 'south', 'window', 'armoury'],
    ],
  },
  {
    id: 'staff',
    box: [26, 13, 32, 21],
    openings: [
      ['staff-entry', 29, 13, 'north', 'door'],
      ['staff', 29, 21, 'south'],
      ['laundry', 26, 15, 'west', 'window', 'staff-entry'],
      ['wash', 32, 15, 'east', 'window', 'staff-entry'],
      ['staff', 26, 19, 'west'],
      ['staff', 32, 19, 'east'],
    ],
  },
];

// The end of the slate pitch wraps around W rather than crossing its roof walk.
export const baileySlateKey = (x, z) =>
  `hearthfold-bailey-slate-${Math.round(-x)}-${Math.round(z)}`;
export function baileySlateAssets(assets) {
  return [-8, -6].flatMap((x) =>
    [16, 18].map((z) => {
      const key = x === -8 ? 'hearthfold-log-home-slate-eave' : 'hearthfold-weaver-slate-mid';
      const asset = assets.find((o) => o.id === key);
      const a = (BAILEY_WATCH[1] - z) / 2,
        b = (x - BAILEY_WATCH[0]) / 2;
      const planes = Array.from({ length: 16 }, (_, i) => {
        const angle = ((i + 0.5) * Math.PI) / 8;
        const normal = { x: Math.cos(angle), y: 0, z: Math.sin(angle) };
        return { normal, distance: normal.x * a + normal.z * b + 1.365 };
      });
      return Object.freeze({
        ...asset,
        id: baileySlateKey(x, z),
        protectedAssetId: asset.id,
        geometrySource: asset.id,
        meshCutouts: [
          {
            min: { x: a - 1.45, y: -1, z: b - 1.45 },
            max: { x: a + 1.45, y: 2, z: b + 1.45 },
            planes,
          },
        ],
      });
    })
  );
}

function rangeSchedule() {
  const fitted = new Map();
  const faces = [];
  for (const {
    box: [l, b, r, t],
    openings,
  } of BAILEY_RANGES) {
    for (const [side, x, z, dx, dz, count] of [
      ['north', r, b, -1, 0, r - l],
      ['east', r, t, 0, -1, t - b],
      ['south', l, t, 1, 0, r - l],
      ['west', l, b, 0, 1, t - b],
    ]) {
      for (let n = 0; n < count; n += 2) {
        const ax = x + dx * n,
          az = z + dz * n;
        const cuts = [];
        for (const [, cx, cz, face, type] of openings) {
          if (side !== face) continue;
          const u = (cx - ax) * dx + (cz - az) * dz;
          const door = type === 'door';
          const half = door ? 0.76 : 0.41;
          if (u + half <= 0 || u - half >= 2) continue;
          cuts.push({
            min: { x: (u - half) / 2, y: door ? -0.05 : 0.55, z: -0.2 },
            max: { x: (u + half) / 2, y: door ? 1.19 : 1.1, z: 0.2 },
          });
        }
        let key;
        if (cuts.length) {
          const signature = JSON.stringify(cuts);
          if (!fitted.has(signature)) {
            const id = `hearthfold-bailey-range-${fitted.size}`;
            fitted.set(signature, { id, meshCutouts: cuts });
          }
          key = fitted.get(signature).id;
        }
        faces.push({ key, x: ax, z: az, yaw: Math.atan2(-dz, dx) });
      }
    }
  }
  return { faces, variants: [...fitted.values()] };
}

const ranges = rangeSchedule();
export const BAILEY_RANGE_FACES = ranges.faces;
export function baileyRangeAssets(stone) {
  return ranges.variants.map((variant) =>
    Object.freeze({
      ...stone,
      ...variant,
      geometrySource: stone.id,
    })
  );
}
