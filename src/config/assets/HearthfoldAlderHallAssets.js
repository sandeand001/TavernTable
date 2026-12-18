import { HEARTHFOLD_CASTLE_ORIGINALS } from './HearthfoldCastleOriginals.js';
import { HEARTHFOLD_DEFENCE_ASSETS } from './HearthfoldDefenceAssets.js';

export const ALDER_GRAND_DOOR = Object.freeze({ width: 2.22, height: 2.94 });
export const ALDER_GRAND_DOOR_ARCH = Object.freeze([
  [-1, 0.66],
  [-0.9, 0.8],
  [-0.71, 0.9],
  [-0.42, 0.97],
  [0, 1],
  [0.42, 0.97],
  [0.71, 0.9],
  [0.9, 0.8],
  [1, 0.66],
]);
export const ALDER_IRON_ARCH = Object.freeze([
  [-1, 0.67],
  [-0.9, 0.85],
  [-0.72, 0.93],
  [-0.44, 0.982],
  [0, 1],
  [0.44, 0.982],
  [0.72, 0.93],
  [0.9, 0.85],
  [1, 0.67],
]);
export const ALDER_GRAND_DOOR_WALL = 'hearthfold-alder-grand-door-wall';
export const ALDER_STOCK_CASEMENT = 'hearthfold-alder-open-stock-casement';
export const ALDER_STOCK_CASEMENT_SLOTS = Object.freeze([
  [-0.44, 0.44, 1.5, 2.41],
  [-0.3, 0.3, 2.41, 2.65],
]);

function doorProfile(arch, width, height, sill) {
  return [
    [-width / 2, sill],
    [width / 2, sill],
    ...arch
      .slice()
      .reverse()
      .map(([x, y]) => [(x * width) / 2, sill + y * height]),
  ];
}

export function alderGrandDoorProfile(width, height) {
  return doorProfile(ALDER_GRAND_DOOR_ARCH, width, height, 0);
}

export function alderIronDoorProfile(width, height, sill = 0) {
  return doorProfile(ALDER_IRON_ARCH, width, height, sill);
}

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

export function nativeCut(profile, back, front) {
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
const stock = HEARTHFOLD_CASTLE_ORIGINALS.find(
  ({ source }) => source === 'HF_Cas_Body_Window_Arched_01'
);
const top = HEARTHFOLD_DEFENCE_ASSETS.find(({ source }) => source === 'HF_Cas_Top_Straight_01');
if (!body || !buttress || !stock || !top)
  throw new Error('The Alder Hall facade needs its original stone bays');

export const ALDER_HALL_ROSE_WALL = 'hearthfold-alder-hall-rose-wall';
export function alderHallLancetModel(source, offset) {
  const masonry = source === buttress.source ? 'buttress' : 'wall';
  return `hearthfold-alder-hall-${masonry}-lancet-${offset > 0 ? 'right' : 'left'}`;
}

function fittedWall(source, id, ...meshCutouts) {
  return Object.freeze({
    ...source,
    id,
    geometrySource: source.id,
    protectedAssetId: source.id,
    meshCutouts,
  });
}

const { offset, halfWidth, sill, spring, rise } = ALDER_HALL_LANCET;
const rect = (left, right, bottom, top) => [
  [left, bottom],
  [right, bottom],
  [right, top],
  [left, top],
];
export const ALDER_LANCET_PARAPETS = Object.freeze([
  {
    modelKey: 'hearthfold-alder-east-lancet-parapet',
    positions: [
      [12, 8, 14],
      [12, 8, 18],
      [12, 8, 22],
    ],
    offset: -0.6,
  },
  {
    modelKey: 'hearthfold-alder-library-lancet-parapet',
    positions: [
      [-1.5358983851641428, 8, 20],
      [-2.535898385123697, 8, 16.267949192582066],
    ],
    offset: -1.4,
  },
]);

export const HEARTHFOLD_ALDER_HALL_ASSETS = Object.freeze([
  fittedWall(
    body,
    ALDER_GRAND_DOOR_WALL,
    nativeCut(alderGrandDoorProfile(ALDER_GRAND_DOOR.width, ALDER_GRAND_DOOR.height), -1.43, 1.45)
  ),
  fittedWall(
    stock,
    ALDER_STOCK_CASEMENT,
    ...ALDER_STOCK_CASEMENT_SLOTS.map(([left, right, bottom, top]) =>
      nativeCut(rect(left, right, bottom, top), -1.45, 1.45)
    )
  ),
  ...ALDER_LANCET_PARAPETS.map(({ modelKey, offset }) =>
    fittedWall(
      top,
      modelKey,
      nativeCut(rect(offset - 0.49, offset + 0.49, sill - 0.02, 2.36), -1.35, 1.35)
    )
  ),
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
