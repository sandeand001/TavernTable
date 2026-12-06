// Contact heights measured in the prepared models, before instance scaling.
export const FURNITURE_POSES = Object.freeze({
  'hearthfold-cottage-chair': { kind: 'sit', surfaceY: 0.23811 },
  'hearthfold-inn-padded-chair': { kind: 'sit', surfaceY: 0.24943 },
  'hearthfold-tavern-bar-stool': { kind: 'sit', surfaceY: 0.37812 },
  'hearthfold-townhouse-settle': { kind: 'sit', surfaceY: 0.2598 },
  'hearthfold-camp-officer-chair': { kind: 'sit', surfaceY: 0.21378 },
  'hearthfold-outdoor-plank-bench': { kind: 'sit', surfaceY: 0.22720322 },
  'hearthfold-commerce-stool-round-01': { kind: 'sit', surfaceY: 0.23012072 },
  'hearthfold-commerce-bench-cutout-store-01': { kind: 'sit', surfaceY: 0.2255 },
  'hearthfold-commerce-chair-cushioned-alchemy-01': { kind: 'sit', surfaceY: 0.22550895 },
  'hearthfold-commerce-stool-three-leg-01': { kind: 'sit', surfaceY: 0.23667036 },
  'hearthfold-cottage-bed': {
    kind: 'sleep',
    surfaceY: 0.24276,
    halfWidth: 0.26879,
    seatXs: [-0.20343, 0.20344],
    head: { x: 0.01009, z: -0.38129 },
  },
  'hearthfold-townhouse-double-bed': {
    kind: 'sleep',
    surfaceY: 0.25477,
    halfWidth: 0.43286,
    seatXs: [-0.35488, 0.35488],
    head: { x: 0, z: -0.38654 },
  },
  'hearthfold-inn-bunk-bed': {
    kind: 'sleep',
    halfWidth: 0.28375,
    seatXs: [-0.17516, 0.21865],
    head: { x: 0.00669, z: -0.36095 },
    upperFloorBottomY: 0.59049,
    ladder: { x: -0.22503, y: 0.75097, z: 0.31 },
    bunks: [
      { level: 'lower', surfaceY: 0.25012 },
      { level: 'upper', surfaceY: 0.66504 },
    ],
  },
});
