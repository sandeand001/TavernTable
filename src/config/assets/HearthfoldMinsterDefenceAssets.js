import { nativeCut } from './HearthfoldAlderHallAssets.js';
import {
  ALDER_GRATE_FIT,
  ALDER_TURRET_DOORWAYS as exits,
  ALDER_TURRET_MODELS,
} from './HearthfoldAlderTurretAssets.js';
import { MINSTER_HUB_DOORS } from './HearthfoldMinsterPlan.js';
import { SPIRE_GATE } from './HearthfoldSpirePlan.js';

// Native metres. Follow each span with its protected side on the left, including
// the two cross-walls. The centre is a run endpoint, not a ninth ward post.
const anchors = {
  sw: [-56, -56, 'Southwest'],
  s: [0, -56, 'South'],
  se: [56, -56, 'Southeast'],
  e: [56, 0, 'East'],
  ne: [56, 56, 'Northeast'],
  n: [0, 56, 'North'],
  nw: [-56, 56, 'Northwest'],
  w: [-56, 0, 'West'],
};
const spans = [
  ['sw', 's', 'P', 'Pilgrim'],
  ['se', 'e', 'M', 'Market'],
  ['ne', 'n', 'C', 'Cart'],
  ['nw', 'w', 'W', 'Manor'],
  ['s', 'hub', '1', 'Scholars'],
  ['hub', 'e', '2', 'Foundry'],
  ['hub', 'n', '3', 'Household'],
  ['w', 'hub', '4', 'Orchard'],
  ['s', 'se'],
  ['e', 'ne'],
  ['n', 'nw'],
  ['w', 'sw'],
];

const body = 'HF_Cas_Body_Straight_01';
const cap = 'HF_Cas_Top_Straight_01';
const mid = 'HF_Cas_Tower_Round_Mid_01';
const vault = 'HF_Cas_Gate_Passage_Vault_01';
const direction = (x, z) => (x ? (x > 0 ? 'east' : 'west') : z > 0 ? 'north' : 'south');
const plane = (x, y, z, distance) => ({ normal: { x, y, z }, distance: distance / 2 });
const ward = (dx, dz) => ({ id: 'ward', kind: 'ward', ...exits.ward, dx, dz });

// The same deep grille chase as Honour Spire, with the vault sunk to the road.
export const MINSTER_GATE = {
  ...SPIRE_GATE,
  sill: SPIRE_GATE.vaultY + ALDER_GRATE_FIT.sill,
  bed: SPIRE_GATE.vaultY + 6.08,
};

function gateModels(assets, fit) {
  const { track, halfDepth, halfWidth, vaultY, sill, head, bed, top } = MINSTER_GATE;
  const chase = (x, y, z) =>
    nativeCut(
      [
        [x - halfWidth, sill - y],
        [x + halfWidth, sill - y],
        [x + halfWidth, head - y],
        [x - halfWidth, head - y],
      ],
      track - z - halfDepth,
      track - z + halfDepth
    );
  const sides = assets.find(({ id }) => id === ALDER_TURRET_MODELS.gateVault);
  return {
    vault: fit(vault, 'vault', [...sides.meshCutouts, chase(0, vaultY, 0)]),
    courses: [-2, 2].map((x) => ({
      x,
      model: fit(
        body,
        `chase-${x < 0 ? 'left' : 'right'}`,
        [chase(x, bed, 0.84)],
        [
          plane(0, 0, -1, -0.4),
          plane(0, 0, 1, 1.21),
          plane(0, 1, 0, top - 0.16 - bed),
          plane(-Math.sign(x), 0, 0, 1.04),
        ]
      ),
    })),
  };
}

function post(id, [x, z, label], junction) {
  const dx = x ? -Math.sign(x) : 1;
  const dz = z ? -Math.sign(z) : -1;
  const entry = ward(dx * Math.SQRT1_2, dz * Math.SQRT1_2);
  return {
    id,
    name: `${label} ${x && z ? 'tower' : 'junction'}`,
    x,
    z,
    guarded: true,
    baseYaw: Math.atan2(-dx, -dz),
    midYaw: x && z ? Math.atan2(dx - dz, dx + dz) : Math.atan2(-x, -z),
    midModel: x && z ? ALDER_TURRET_MODELS.corner : junction,
    doors: [entry],
  };
}

function flank({ id, name, p, u, v }, side) {
  const dx = side * u[0],
    dz = side * u[1];
  const label = direction(dx, dz);
  // Turn the two southern entrances away from the Guildhall and rectory.
  const angle = (25 * Math.PI) / 180;
  const entry =
    dz < 0 && (id === 'M' || id === '1') ? ward(-Math.cos(angle), Math.sin(angle)) : ward(...v);
  return {
    id: `${id.toLowerCase()}-${label}`,
    name: `${name} Gate ${label}`,
    x: p[0] + 4.9 * dx,
    z: p[1] + 4.9 * dz,
    guarded: true,
    baseYaw: Math.atan2(-entry.dx, -entry.dz),
    midYaw: Math.atan2(-dz, dx),
    // Always turn a quarter to the next flight, including on north-south walls.
    gateYaw: Math.atan2(dx, dz),
    midModel: ALDER_TURRET_MODELS.gateTower,
    doors: [entry, { id: 'gate', kind: 'gate', ...exits.gate, dx: -dx, dz: -dz }],
  };
}

// Where a diagonal door meets a curtain, trim the original end bay in its own
// frame. The native bay's +X points back towards the start of the run.
function reveal(door, dx, dz, offset) {
  const u = -door.dx * dx - door.dz * dz;
  const v = door.dx * dz - door.dz * dx;
  const edge = (a, b, d) => plane(a, 0, b, d + a * offset);
  return {
    min: { x: -1, y: door.sill / 2, z: -0.75 },
    max: { x: 1, y: door.head / 2, z: 0.75 },
    planes: [
      edge(u, v, 3.3),
      edge(-u, -v, -1.36),
      edge(-v, u, door.halfWidth),
      edge(v, -u, door.halfWidth),
      plane(0, -1, 0, -door.sill),
      plane(0, 1, 0, door.head),
    ],
  };
}

function curtain(a, b, fit) {
  const dx = Math.sign(b.x - a.x),
    dz = Math.sign(b.z - a.z);
  const inset = 2.4;
  const length = Math.hypot(b.x - a.x, b.z - a.z);
  const end = length - inset;
  const bays = [];
  const id = `${a.id}-${b.id}`;
  for (const [site, side] of [
    [a, 1],
    [b, -1],
  ]) {
    const x = side * dx,
      z = side * dz;
    site.doors.push({ id: direction(x, z), kind: 'wall', ...exits.wall, dx: x, dz: z });
  }
  for (let at = inset; at < end; at += 4) {
    const width = Math.min(4, end - at);
    const planes = width < 4 ? [plane(-1, 0, 0, width - 2)] : [];
    const cuts = [];
    for (const [site, offset] of [
      [a, 0],
      [b, length],
    ]) {
      const door = site.doors[0];
      const distance = at + 2 - offset;
      if (Math.abs(distance) <= inset + 2 && (door.dx * dx + door.dz * dz) * distance > 0)
        cuts.push(reveal(door, dx, dz, distance));
    }
    bays.push({
      x: a.x + (at + 2) * dx,
      z: a.z + (at + 2) * dz,
      at,
      width,
      body: fit(body, `${id}-${bays.length}`, cuts, planes),
      top: fit(cap, `${id}-cap`, [], planes),
    });
  }
  return { id, x: a.x, z: a.z, dx, dz, yaw: Math.atan2(dz, -dx), inset, end, bays };
}

export function minsterDefenceKit(assets) {
  const originals = new Map(assets.filter((a) => !a.geometrySource).map((a) => [a.source, a]));
  const models = [];
  const variants = new Map();
  const fit = (name, label, cuts, planes = []) => {
    const asset = originals.get(name);
    if (!asset) throw new Error(`Missing Minster Ward original: ${name}`);
    if (!cuts.length && !planes.length) return asset.id;
    const key = JSON.stringify([name, cuts, planes]);
    if (variants.has(key)) return variants.get(key);
    const id = `hearthfold-minster-${label}`;
    models.push(
      Object.freeze({
        ...asset,
        id,
        geometrySource: asset.id,
        protectedAssetId: asset.id,
        ...(cuts.length ? { meshCutouts: cuts } : {}),
        ...(planes.length ? { meshClipPlanes: planes } : {}),
      })
    );
    variants.set(key, id);
    return id;
  };
  const corner = assets.find(({ id }) => id === ALDER_TURRET_MODELS.corner);
  const { halfWidth, sill, head } = exits.wall;
  const junction = fit(mid, 'junction', [
    ...corner.meshCutouts,
    {
      min: { x: -1.5, y: (sill - 4) / 2, z: -halfWidth / 2 },
      max: { x: -1.35 / 2, y: (head - 4) / 2, z: halfWidth / 2 },
    },
  ]);
  const posts = Object.fromEntries(
    Object.entries(anchors).map(([id, anchor]) => [id, post(id, anchor, junction)])
  );
  const sites = Object.values(posts);
  // Only the two curtain ends adjacent to the watch's diagonal entrance need its profile.
  const { dx, dz, width, y, height } = MINSTER_HUB_DOORS[0];
  posts.hub = {
    id: 'hub',
    x: 0,
    z: 0,
    doors: [{ dx, dz, halfWidth: width / 2, sill: y, head: y + height }],
  };
  const gates = [],
    runs = [];
  for (const [from, to, id, name] of spans) {
    const a = posts[from],
      b = posts[to];
    if (!id) {
      runs.push(curtain(a, b, fit));
      continue;
    }
    const p = [(a.x + b.x) / 2, (a.z + b.z) / 2];
    const u = [Math.sign(b.x - a.x), Math.sign(b.z - a.z)];
    const v = [-u[1], u[0]];
    const gate = { id, name, p, u, v, open: id !== 'W' };
    gates.push(gate);
    const left = flank(gate, -1),
      right = flank(gate, 1);
    sites.push(left, right);
    runs.push(curtain(a, left, fit), curtain(right, b, fit));
  }
  return { models, sites, gates, runs, ...gateModels(assets, fit) };
}
