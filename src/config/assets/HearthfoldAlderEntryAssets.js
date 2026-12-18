import { HEARTHFOLD_DEFENCE_ASSETS } from './HearthfoldDefenceAssets.js';

export const ALDER_POSTERN = Object.freeze({
  halfWidth: 0.99,
  height: 2.95,
  arch: [
    [-1, 2.2],
    [-0.95, 2.31],
    [-0.89, 2.43],
    [-0.84, 2.52],
    [-0.74, 2.66],
    [-0.65, 2.76],
    [-0.56, 2.84],
    [-0.3, 2.925],
    [0, 2.95],
    [0.3, 2.925],
    [0.56, 2.84],
    [0.65, 2.76],
    [0.74, 2.66],
    [0.84, 2.52],
    [0.89, 2.43],
    [0.95, 2.31],
    [1, 2.2],
  ],
});

export const ALDER_INTAKE_RELIEF = Object.freeze({
  min: { x: -3.06, y: -0.02, z: 13.75 },
  // Stop beyond the inner landing, before the next keep bay.
  max: { x: -0.94, y: 3.08, z: 18.8 },
  hingeRecess: 0.74,
});

// Only the native wall modules that intersect the intake passage get clipped.
export const ALDER_INTAKE_WALLS = Object.freeze(
  [
    {
      side: 'library',
      position: [-2.535898385123697, 0, 16.267949192582066],
      yaw: (2 * Math.PI) / 3,
    },
    { side: 'keep', position: [0, 0, 16], yaw: -Math.PI / 2 },
    { side: 'intake', position: [0, 0, 18], yaw: Math.PI / 2 },
    { side: 'return', position: [-4, 0, 18], yaw: -Math.PI / 2 },
    { side: 'back', position: [-1.5358983851641428, 0, 20], yaw: Math.PI / 2 },
  ].map((wall) =>
    Object.freeze({ ...wall, modelKey: `hearthfold-alder-intake-${wall.side}-reveal` })
  )
);

function intakeMeshCut({ position: [px, py, pz], yaw }) {
  const { min, max } = ALDER_INTAKE_RELIEF;
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  const corners = [min.x, max.x].flatMap((x) =>
    [min.z, max.z].map((z) => [
      ((x - px) * c - (z - pz) * s) / 2,
      ((x - px) * s + (z - pz) * c) / 2,
    ])
  );
  const planes = [
    [{ x: c, y: 0, z: s }, (max.x - px) / 2],
    [{ x: -c, y: 0, z: -s }, (px - min.x) / 2],
    [{ x: -s, y: 0, z: c }, (max.z - pz) / 2],
    [{ x: s, y: 0, z: -c }, (pz - min.z) / 2],
    [{ x: 0, y: 1, z: 0 }, (max.y - py) / 2],
    [{ x: 0, y: -1, z: 0 }, (py - min.y) / 2],
  ];
  return {
    min: {
      x: Math.min(...corners.map(([x]) => x)),
      y: (min.y - py) / 2,
      z: Math.min(...corners.map(([, z]) => z)),
    },
    max: {
      x: Math.max(...corners.map(([x]) => x)),
      y: (max.y - py) / 2,
      z: Math.max(...corners.map(([, z]) => z)),
    },
    planes: planes.map(([normal, distance]) => ({ normal, distance })),
  };
}

const wall = HEARTHFOLD_DEFENCE_ASSETS.find(({ source }) => source === 'HF_Cas_Body_Straight_01');
if (!wall) throw new Error('The Alder intake needs its original round library wall');
export const ALDER_INTAKE_REVEAL_ASSETS = Object.freeze(
  ALDER_INTAKE_WALLS.map((part) =>
    Object.freeze({
      ...wall,
      id: part.modelKey,
      protectedAssetId: wall.id,
      geometrySource: wall.id,
      meshCutouts: [intakeMeshCut(part)],
    })
  )
);
