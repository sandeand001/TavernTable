import { castleWard } from './HearthfoldBaileyAssets.js';
import {
  alderGrandDoorProfile,
  alderIronDoorProfile,
  lancetProfile,
  nativeCut,
} from './HearthfoldAlderHallAssets.js';
import { ALDER_TURRET_MODELS } from './HearthfoldAlderTurretAssets.js';
import {
  SPIRE_DOORS,
  SPIRE_DRUMS,
  SPIRE_GATE,
  SPIRE_RANGES,
  SPIRE_STEPS,
  SPIRE_WARD,
  SPIRE_WINDOWS,
} from './HearthfoldSpirePlan.js';

export const SPIRE_LANCET = 'hearthfold-spire-hall-glass';

export const SPIRE_OPENINGS = [
  ...SPIRE_DOORS.filter(({ from }) => !from).map(({ to, x, z, dx, dz, kind, locked }) => ({
    room: to,
    x,
    z,
    dx: -dx,
    dz: -dz,
    y: 0,
    sill: 0,
    grand: kind === 'pair',
    iron: kind === 'iron',
    locked,
    width: kind === 'pair' ? 2.22 : 1.68,
    height: kind === 'pair' ? 2.94 : kind === 'iron' ? 2.66 : 2.48,
  })),
  ...SPIRE_WINDOWS.map((w) => ({
    ...w,
    window: true,
    ...(w.lancet ? { fittedGlass: SPIRE_LANCET } : {}),
  })),
].map((bay) => ({
  ...bay,
  side: bay.dx ? (bay.dx > 0 ? 'east' : 'west') : bay.dz > 0 ? 'south' : 'north',
  drum: Object.keys(SPIRE_DRUMS).find(
    (k) => Math.hypot(bay.x - SPIRE_DRUMS[k][0], bay.z - SPIRE_DRUMS[k][1]) < 2.9
  ),
}));

export function spireProfile(bay, lip = 0) {
  const { width, height, y, sill } = bay;
  const low = y + sill,
    half = width / 2;
  if (bay.grand) return alderGrandDoorProfile(width, height);
  if (bay.lancet) return lancetProfile(half + lip, low - lip, low + height - 0.52, 0.52 + lip);
  if (bay.iron) return alderIronDoorProfile(width + 2 * lip, height + lip);
  return [
    [-half, low],
    [half, low],
    [half, low + height],
    [-half, low + height],
  ];
}

const body = 'HF_Cas_Body_Straight_01';
const mid = 'HF_Cas_Tower_Round_Mid_01';
const cone = 'HF_Cas_Tower_Round_Roof_Cone_01';
const plane = (x, y, z, d) => ({ normal: { x, y, z }, distance: d / 2 });

// All mesh trims are applied after the original's 1:2 import transform.
function drumCuts(x, z, yaw, reach) {
  const c = Math.cos(yaw),
    s = Math.sin(yaw);
  const cuts = [];
  for (const [a, b] of Object.values(SPIRE_DRUMS)) {
    if (Math.hypot(a - x, b - z) > reach + 2.85) continue;
    const u = ((a - x) * c - (b - z) * s) / 2,
      v = ((a - x) * s + (b - z) * c) / 2;
    cuts.push({
      min: { x: u - 1.45, y: -1, z: v - 1.45 },
      max: { x: u + 1.45, y: 3, z: v + 1.45 },
      planes: Array.from({ length: 16 }, (_, i) => {
        const angle = ((i + 0.5) * Math.PI) / 8;
        const normal = { x: Math.cos(angle), y: 0, z: Math.sin(angle) };
        return { normal, distance: normal.x * u + normal.z * v + 1.35 };
      }),
    });
  }
  return cuts;
}

function radialOpening(bay, y) {
  const { dx, dz } = bay;
  const cut = nativeCut(
    spireProfile(bay).map(([u, h]) => [u, h - y]),
    1.45,
    3
  );
  return {
    min: { x: -1.5, y: cut.min.y, z: -1.5 },
    max: { x: 1.5, y: cut.max.y, z: 1.5 },
    planes: cut.planes.map(({ normal: { x, y, z }, distance }) => ({
      normal: { x: x * dz + z * dx, y, z: z * dz - x * dx },
      distance,
    })),
  };
}

function gatehouse(assets, fit, place) {
  const { track, halfWidth, halfDepth, head, vaultY, top } = SPIRE_GATE;
  const z = SPIRE_WARD.corners[0][1];
  const vault = assets.find((a) => a.id === ALDER_TURRET_MODELS.gateVault);
  const original = assets.find((a) => a.id === vault.geometrySource);
  // One continuous chase through the vault and the extra course above the crossing.
  const slot = (u, y, v) =>
    nativeCut(
      [
        [u - halfWidth, -y],
        [u + halfWidth, -y],
        [u + halfWidth, head - y],
        [u - halfWidth, head - y],
      ],
      track - v - halfDepth,
      track - v + halfDepth
    );
  const model = fit(original, 'gate-vault', [...vault.meshCutouts, slot(0, vaultY, 0)]);
  for (const x of [-2, 2]) {
    place(
      body,
      x,
      5.89,
      z - 0.84,
      Math.PI,
      [slot(x, 5.89, 0.84)],
      [
        plane(0, 0, -1, -0.4),
        plane(0, 0, 1, 1.21),
        plane(0, 1, 0, top - 0.14 - 5.89),
        plane(-Math.sign(x), 0, 0, 1.04),
      ]
    );
  }
  return model;
}

function stonework(place) {
  for (const [key, [x, z]] of Object.entries(SPIRE_DRUMS)) {
    const cap = key === 'c' ? 20 : 12;
    for (let y = 0; y < cap; y += 4) {
      const cuts = SPIRE_OPENINGS.filter((b) => b.drum === key && b.y === y).map((b) =>
        radialOpening(b, y)
      );
      place(mid, x, y, z, 0, cuts);
    }
    place(cone, x, cap, z);
  }

  // Along and across are respectively the tangent and outward normal of each face.
  const face = (dx, dz, level, start, end, base, top, peak = false) => {
    const width = end - start;
    const peakHeight = top + (peak ? width / 2 : 0);
    for (let at = 0; at < width; at += 4) {
      const center = start + at + 2;
      const x = dx ? level : center,
        z = dz ? level : center;
      const a = x - 1.2 * dx,
        b = z - 1.2 * dz;
      const yaw = Math.atan2(dx, dz);
      const sign = dx ? -dx : dz;
      for (let y = base; y < peakHeight; y += 4) {
        const planes = [plane(0, 0, -1, -0.53)];
        // Keep the native moss verge at grade only.
        if (y > 0) planes.push(plane(0, 0, 1, 1.21));
        if (at + 4 > width) planes.push(plane(sign, 0, 0, width - at - 2));
        if (y >= top) {
          if (Math.abs(center - (start + end) / 2) - 2 >= peakHeight - y) continue;
          for (const k of [-1, 1])
            planes.push(plane(sign * k, 1, 0, peakHeight - y - k * (center - (start + end) / 2)));
        }
        const cuts = drumCuts(a, b, yaw, 2.5);
        for (const bay of SPIRE_OPENINGS) {
          if (bay.drum || bay.dx !== dx || bay.dz !== dz || (dx ? bay.x : bay.z) !== level)
            continue;
          const u = ((dx ? bay.z : bay.x) - center) * sign;
          const low = bay.y + bay.sill;
          if (Math.abs(u) >= 2 + bay.width / 2 || low >= y + 4 || low + bay.height <= y) continue;
          cuts.push(
            nativeCut(
              spireProfile(bay).map(([cu, h]) => [cu + u, h - y]),
              0.42,
              1.55
            )
          );
        }
        place(body, a, y, b, yaw, cuts, planes);
      }
    }
  };
  face(0, -1, 0, -6, 6, 0, 12, true);
  face(0, 1, 22, -6, 6, 8, 12, true);
  face(0, 1, 26, -6, 6, 0, 8);
  for (const d of [-1, 1]) {
    face(d, 0, d * 6, 0, 6, 0, 12);
    face(d, 0, d * 6, 22, 26, 0, 8, true);
    const l = d < 0 ? -14 : 6,
      h = d < 0 ? 8 : 12;
    face(d, 0, d * 14, 6, 22, 0, h);
    face(0, -1, 6, l, l + 8, 0, h, true);
    face(0, 1, 22, l, l + 8, 0, h, true);
  }
  face(-1, 0, -6, 6, 22, 8, 12);
}

function roofs(place) {
  for (const [key, [l, b, r, t, eaves]] of Object.entries(SPIRE_RANGES)) {
    const across = key === 'rear';
    const material = key === 'porch' ? 'Tile' : 'Slate';
    const first = across ? l : b,
      last = across ? r : t;
    const left = across ? b : l,
      right = across ? t : r;
    const run = (right - left) / 2;
    const ridge = (left + right) / 2;
    const part = (name, u, y, v, yaw, planes = []) => {
      const [x, z] = across ? [v, u] : [u, v];
      place(
        `HF_Mod_Roof_${material}_${name}_2m_01`,
        x,
        y,
        z,
        yaw,
        drumCuts(x, z, yaw, 3.1),
        planes
      );
    };
    for (let at = first; at < last; at += 2) {
      const ridgeYaw = across ? 0 : -Math.PI / 2;
      part('Ridge', ridge, eaves + run, at, ridgeYaw);
      for (const sign of [-1, 1]) {
        const yaw = across ? (sign < 0 ? Math.PI : 0) : (sign * Math.PI) / 2;
        const edge = sign < 0 ? left : right;
        // Both abutting eaves stop at the house wall, clear of the high west lancets.
        const inner =
          (key === 'west' && sign === 1) ||
          (key === 'east' && sign === -1) ||
          (across && sign === -1) ||
          (key === 'main' && at >= 6);
        for (let offset = 0; offset < run; offset += offset ? 1 : 2) {
          const cuts = inner && !offset ? [plane(0, 0, 1, 0)] : [];
          if (key === 'porch' && at + 2 === last) cuts.push(plane(-sign, 0, 0, sign > 0 ? 0 : 2));
          part(
            offset ? 'Slope_Mid' : 'Slope_Eave',
            edge - sign * offset,
            eaves + offset,
            at + ((across ? sign < 0 : sign > 0) ? 2 : 0),
            yaw,
            cuts
          );
        }
      }
    }
  }
}

export function spireKit(assets) {
  const originals = new Map(assets.filter((o) => !o.geometrySource).map((o) => [o.source, o]));
  const stair = originals.get('HF_Dun_Stairs_Straight_01');
  const grandStair = Object.freeze({
    ...stair,
    id: 'hearthfold-spire-grand-stair',
    geometrySource: stair.id,
    protectedAssetId: stair.id,
    meshDressedStair: SPIRE_STEPS,
  });
  const models = [grandStair],
    parts = [];
  // The Hall provides its own masonry. Keep the chapel's glass and tracery
  // together, with the sill at the origin and the edges bedded into the reveal.
  const chapel = originals.get('HF_Tmp_Chapel_Wall_Window_01');
  models.push(
    Object.freeze({
      ...chapel,
      id: SPIRE_LANCET,
      geometrySource: chapel.id,
      protectedAssetId: chapel.id,
      meshComponentBounds: Object.freeze({
        minX: -0.33,
        maxX: 0.33,
        minY: 0.525,
        maxY: 1.95,
        minZ: -0.006,
        maxZ: 0.076,
      }),
      meshOffsetY: -0.54,
      meshOffsetZ: -0.035,
      meshRotationY: Math.PI,
      meshScaleX: 1.34 / 1.3,
      meshScaleY: 2.51 / 2.8151,
      meshScaleZ: 0.5,
    })
  );
  const ids = new Map();
  const fit = (asset, label, cuts, planes = []) => {
    if (!cuts.length && !planes.length) return asset.id;
    const pose = JSON.stringify([asset.id, cuts, planes]);
    if (ids.has(pose)) return ids.get(pose);
    const id = `hearthfold-spire-${label}`;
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
    ids.set(pose, id);
    return id;
  };
  const place = (name, x, y, z, yaw = 0, cuts = [], planes = []) => {
    const asset = originals.get(name);
    if (!asset) throw new Error(`Missing Honour Spire original: ${name}`);
    const model = fit(asset, `house-${parts.length}`, cuts, planes);
    parts.push({
      name,
      position: [x, y, z],
      quaternion: [0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2)],
      model,
    });
  };
  const { sites, runs } = castleWard(SPIRE_WARD, fit);
  const vault = gatehouse(assets, fit, place);
  for (const site of sites) {
    const flank = site.doors.some((d) => d.kind === 'gate');
    site.coneBase = flank ? 9.6 : 8;
    if (flank) place(mid, site.x, 8, site.z, 0, [], [plane(0, 1, 0, 1.6)]);
    place(cone, site.x, site.coneBase, site.z);
  }
  stonework(place);
  roofs(place);
  return { models, parts, sites, runs, vault, grandStair };
}
