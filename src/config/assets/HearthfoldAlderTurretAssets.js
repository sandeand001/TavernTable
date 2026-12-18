import { HEARTHFOLD_CASTLE_ORIGINALS } from './HearthfoldCastleOriginals.js';
import { HEARTHFOLD_DEFENCE_ASSETS } from './HearthfoldDefenceAssets.js';

export const ALDER_TURRET_DOORWAYS = Object.freeze({
  ward: { sill: 0.2, head: 3.15, halfWidth: 0.975, approach: 3.04 },
  wall: { sill: 4.2, head: 6.35, halfWidth: 0.6, approach: 3.15 },
  gate: { sill: 6.2, head: 7.96, halfWidth: 0.6, approach: 3.2 },
});

export const ALDER_TURRET_MODELS = Object.freeze({
  corner: 'hearthfold-alder-turret-corner-exits',
  gateTower: 'hearthfold-alder-turret-gate-exits',
  gateVault: 'hearthfold-alder-gate-vault-side-exits',
  roof: 'hearthfold-alder-turret-stone-roof',
});

export const ALDER_TURRET_ROOF = Object.freeze({
  deck: 8.2,
  clearRadius: 2.22,
  hatchHalfFeet: 3.15,
  entrySoffit: { halfWidth: 1.81, halfDepth: 0.65, top: 8.1 },
});

export const ALDER_TURRET_REVEAL = Object.freeze({
  hinge: 2.04,
  inner: 1.77,
  outer: 2.65,
  jamb: 0.13,
  head: 0.07,
});

export const ALDER_GRATE_FIT = Object.freeze({
  modelKey: 'hearthfold-alder-fitted-portcullis',
  sill: 0.2,
  beam: 4.61,
  rise: 1.55,
  track: 0.32,
  roof: 6.2,
  sourceBeam: 4.5,
});

function cutout(x0, y0, z0, x1, y1, z1) {
  // The protected native models are already at half scale when placeable geometry is cut.
  return {
    min: { x: x0 / 2, y: y0 / 2, z: z0 / 2 },
    max: { x: x1 / 2, y: y1 / 2, z: z1 / 2 },
  };
}

function derivative(id, source, meshCutouts) {
  const asset = HEARTHFOLD_CASTLE_ORIGINALS.find((entry) => entry.source === source);
  if (!asset) throw new Error(`Missing Alder turret original: ${source}`);
  return Object.freeze({
    ...asset,
    id,
    geometrySource: asset.id,
    protectedAssetId: asset.id,
    meshCutouts,
  });
}

const wall = ALDER_TURRET_DOORWAYS.wall;
const gate = ALDER_TURRET_DOORWAYS.gate;
const mid = 'HF_Cas_Tower_Round_Mid_01';
const wallX = cutout(1.35, wall.sill - 4, -wall.halfWidth, 3, wall.head - 4, wall.halfWidth);
const wallZ = cutout(-wall.halfWidth, wall.sill - 4, 1.35, wall.halfWidth, wall.head - 4, 3);
const grate = HEARTHFOLD_DEFENCE_ASSETS.find(
  ({ id }) => id === 'hearthfold-defences-portcullis-large-01'
);
const body = HEARTHFOLD_DEFENCE_ASSETS.find(({ source }) => source === 'HF_Cas_Body_Straight_01');
if (!grate || !body) throw new Error('Missing the original Alder gate or curtain masonry');
const hatchHalf = ALDER_TURRET_ROOF.hatchHalfFeet * 0.3;
const soffit = ALDER_TURRET_ROOF.entrySoffit;

export const ALDER_TURRET_WARD_REVEALS = Object.freeze(
  [
    {
      corner: [-19, -15],
      direction: [1, 1],
      bays: [
        [-17, -15, Math.PI],
        [-19, -11, -Math.PI / 2],
      ],
    },
    {
      corner: [39, -15],
      direction: [-1, 1],
      bays: [
        [39, -13, Math.PI / 2],
        [36.9, -15, Math.PI],
      ],
    },
    {
      corner: [39, 39],
      direction: [-1, -1],
      bays: [
        [37, 39, 0],
        [39, 35, Math.PI / 2],
      ],
    },
    {
      corner: [-19, 39],
      direction: [1, -1],
      bays: [
        [-19, 37, -Math.PI / 2],
        [-15, 39, 0],
      ],
    },
  ].flatMap(({ corner, direction, bays }, index) =>
    bays.map(([x, z, yaw], bay) => ({
      corner,
      direction,
      position: [x, 0, z],
      yaw,
      modelKey: `hearthfold-alder-ward-reveal-${index + 1}-${bay + 1}`,
    }))
  )
);

function wardReveal({ corner: [cx, cz], direction: [sx, sz], position: [x, , z], yaw }) {
  const { halfWidth, sill, head } = ALDER_TURRET_DOORWAYS.ward;
  const dx = sx * Math.SQRT1_2;
  const dz = sz * Math.SQRT1_2;
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  const rotate = (u, v) => [u * c - v * s, u * s + v * c];
  const inner = 1.36;
  const outer = 3.28;
  const points = [inner, outer].flatMap((depth) =>
    [-halfWidth, halfWidth].map((span) =>
      rotate(cx - x + depth * dx - span * dz, cz - z + depth * dz + span * dx)
    )
  );
  const plane = (u, v, distance) => {
    const [nx, nz] = rotate(u, v);
    return {
      normal: { x: nx, y: 0, z: nz },
      distance: (distance - u * (x - cx) - v * (z - cz)) / 2,
    };
  };
  return {
    ...cutout(
      Math.min(...points.map(([u]) => u)),
      sill,
      Math.min(...points.map(([, v]) => v)),
      Math.max(...points.map(([u]) => u)),
      head,
      Math.max(...points.map(([, v]) => v))
    ),
    planes: [
      plane(dx, dz, outer),
      plane(-dx, -dz, -inner),
      plane(-dz, dx, halfWidth),
      plane(dz, -dx, halfWidth),
      { normal: { x: 0, y: -1, z: 0 }, distance: -sill / 2 },
      { normal: { x: 0, y: 1, z: 0 }, distance: head / 2 },
    ],
  };
}

export const HEARTHFOLD_ALDER_TURRET_ASSETS = Object.freeze([
  ...ALDER_TURRET_WARD_REVEALS.map((fit) =>
    Object.freeze({
      ...body,
      id: fit.modelKey,
      geometrySource: body.id,
      protectedAssetId: body.id,
      meshCutouts: [wardReveal(fit)],
    })
  ),
  derivative(ALDER_TURRET_MODELS.corner, mid, [wallX, wallZ]),
  derivative(ALDER_TURRET_MODELS.gateTower, mid, [
    wallX,
    cutout(-3, gate.sill - 4, -gate.halfWidth, -1.35, gate.head - 4, gate.halfWidth),
  ]),
  derivative(ALDER_TURRET_MODELS.gateVault, 'HF_Cas_Gate_Passage_Vault_01', [
    cutout(-3.1, gate.sill, -gate.halfWidth, -2.35, gate.head, gate.halfWidth),
    cutout(2.35, gate.sill, -gate.halfWidth, 3.1, gate.head, gate.halfWidth),
  ]),
  derivative(ALDER_TURRET_MODELS.roof, 'HF_Cas_Tower_Round_Top_Battlement_01', [
    cutout(-hatchHalf, -0.02, -hatchHalf, hatchHalf, 0.22, hatchHalf),
    // The short gate flights need the higher of the cap's two underside surfaces.
    cutout(
      -soffit.halfWidth,
      -0.02,
      -soffit.halfDepth,
      soffit.halfWidth,
      soffit.top - 8 - 1e-5,
      soffit.halfDepth
    ),
  ]),
  Object.freeze({
    ...grate,
    id: ALDER_GRATE_FIT.modelKey,
    geometrySource: grate.id,
    protectedAssetId: grate.id,
    meshClipY: { side: 'below', height: ALDER_GRATE_FIT.sourceBeam * grate.unitScale },
  }),
]);
