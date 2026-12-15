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
if (!grate) throw new Error('Missing the original Alder portcullis');
const hatchHalf = ALDER_TURRET_ROOF.hatchHalfFeet * 0.3;
const soffit = ALDER_TURRET_ROOF.entrySoffit;

export const HEARTHFOLD_ALDER_TURRET_ASSETS = Object.freeze([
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
