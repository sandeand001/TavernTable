import { HEARTHFOLD_CASTLE_ORIGINALS } from './HearthfoldCastleOriginals.js';
import { HEARTHFOLD_DEFENCE_ASSETS } from './HearthfoldDefenceAssets.js';

export const ALDER_HALL_LANCET = Object.freeze({
  offset: 1.4,
  halfWidth: 0.47,
  sill: 1.48,
  spring: 3.37,
  rise: 0.42,
  rim: 0.105,
  face: 1.24,
  back: -1.23,
  smallClearance: 1.24,
});
export const ALDER_HALL_ROSE = Object.freeze({
  module: Object.freeze([6, 8, 26]),
  centerHeight: 2.635,
  recessRadius: 1.1,
  recessBack: 1.09,
  pivot: 1.218,
  scale: 0.82,
});

export function lancetProfile(halfWidth, sill, spring, rise) {
  return [
    [-halfWidth, sill],
    [halfWidth, sill],
    ...Array.from({ length: 9 }, (_, i) => {
      const angle = (i * Math.PI) / 8;
      return [halfWidth * Math.cos(angle), spring + rise * Math.sin(angle)];
    }),
  ];
}

export function alderHallRoseProfile() {
  const { centerHeight, recessRadius } = ALDER_HALL_ROSE;
  return Array.from({ length: 32 }, (_, i) => {
    const angle = (i * Math.PI) / 16;
    return [recessRadius * Math.cos(angle), centerHeight + recessRadius * Math.sin(angle)];
  });
}

function nativeCut(profile, back, front) {
  const ring = profile.map(([x, y]) => [x / 2, y / 2]);
  return {
    min: {
      x: Math.min(...ring.map(([x]) => x)),
      y: Math.min(...ring.map(([, y]) => y)),
      z: back / 2,
    },
    max: {
      x: Math.max(...ring.map(([x]) => x)),
      y: Math.max(...ring.map(([, y]) => y)),
      z: front / 2,
    },
    planes: [
      ...ring.map(([x, y], i) => {
        const [u, v] = ring[(i + 1) % ring.length];
        const length = Math.hypot(u - x, v - y);
        const normal = { x: (v - y) / length, y: (x - u) / length, z: 0 };
        return { normal, distance: normal.x * x + normal.y * y };
      }),
      { normal: { x: 0, y: 0, z: -1 }, distance: -back / 2 },
      { normal: { x: 0, y: 0, z: 1 }, distance: front / 2 },
    ],
  };
}

const body = HEARTHFOLD_DEFENCE_ASSETS.find(({ source }) => source === 'HF_Cas_Body_Straight_01');
const buttress = HEARTHFOLD_CASTLE_ORIGINALS.find(
  ({ source }) => source === 'HF_Cas_Body_Buttress_01'
);
if (!body || !buttress) throw new Error('The Alder Hall facade needs its original stone bays');

export const ALDER_HALL_ROSE_WALL = 'hearthfold-alder-hall-rose-wall';
export function alderHallLancetModel(source, offset) {
  const masonry = source === buttress.source ? 'buttress' : 'wall';
  return `hearthfold-alder-hall-${masonry}-lancet-${offset > 0 ? 'right' : 'left'}`;
}

function fittedWall(source, id, cut) {
  return Object.freeze({
    ...source,
    id,
    geometrySource: source.id,
    protectedAssetId: source.id,
    meshCutouts: [cut],
  });
}

const { offset, halfWidth, sill, spring, rise } = ALDER_HALL_LANCET;
export const HEARTHFOLD_ALDER_HALL_ASSETS = Object.freeze([
  ...[body, buttress].flatMap((asset) =>
    [-offset, offset].map((shift) =>
      fittedWall(
        asset,
        alderHallLancetModel(asset.source, shift),
        nativeCut(
          lancetProfile(halfWidth, sill, spring, rise).map(([x, y]) => [x + shift, y]),
          -1.27,
          1.42
        )
      )
    )
  ),
  fittedWall(
    body,
    ALDER_HALL_ROSE_WALL,
    nativeCut(alderHallRoseProfile(), ALDER_HALL_ROSE.recessBack, 1.42)
  ),
]);
