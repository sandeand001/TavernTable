import { clipCell, createBoxCell, createConvexCell } from '../terrain/ConvexGeometry.js';
import { connectionEndpointFeet } from './CampaignConnectionGeometry.js';

export const HEARTHFOLD_HALL_DOOR_PROFILE = 'hearthfold-hall-double';
export const HEARTHFOLD_HALL_DOOR_MODELS = Object.freeze({
  leaves: 'hearthfold-castles-dun-door-double-01-6d2d9a4f',
  surround: 'hearthfold-castles-dun-doorframe-stone-01-4b3d4a14',
  crest: 'hearthfold-civic-heraldic-crest-wall-01',
});
export const HALL_DOOR_LEAF_DEPTH_FEET = 1.12;
export const HALL_DOOR_SURROUND_DEPTH_FEET = 1.6;
const ARCH = [
  [-1, 0.66],
  [-0.9, 0.8],
  [-0.71, 0.9],
  [-0.42, 0.97],
  [0, 1],
  [0.42, 0.97],
  [0.71, 0.9],
  [0.9, 0.8],
  [1, 0.66],
];

export function hearthfoldHallDoorView(world, connection, options = {}) {
  if (connection.doorProfile !== HEARTHFOLD_HALL_DOOR_PROFILE) return null;
  const { mapId, volumeIds } = connection.feature;
  const geometry =
    options.mapId === mapId && options.geometry ? options.geometry : world.getMapGeometry(mapId);
  const opening = geometry.getVolume(volumeIds[0]);
  const [outside, inside] = connection.ends.map((end) =>
    world.toMapPosition(mapId, connectionEndpointFeet(world, end))
  );
  const dx = inside.x - outside.x;
  const dz = inside.z - outside.z;
  const along = Math.abs(dx) < 1e-6 ? 'x' : 'z';
  if (
    opening?.operation !== 'subtract' ||
    opening.shape ||
    volumeIds.length !== 1 ||
    Math.min(Math.abs(dx), Math.abs(dz)) >= 1e-6 ||
    Math.hypot(dx, dz) < 1e-6 ||
    Math.abs(inside.y - outside.y) >= 1e-6
  )
    throw new Error('The Great Hall double door requires a level rectangular opening');
  const { min, max } = opening.bounds;
  return {
    pointFeet: { x: (min.x + max.x) / 2, y: min.y, z: (min.z + max.z) / 2 },
    widthFeet: max[along] - min[along],
    heightFeet: max.y - min.y,
    angleRadians: Math.atan2(dx, dz),
    open: options.open ?? connection.open === true,
  };
}

export function hearthfoldHallDoorCells(view) {
  const { pointFeet, angleRadians, widthFeet, heightFeet, open } = view;
  const halfWidth = widthFeet / 2;
  const surroundDepth = HALL_DOOR_SURROUND_DEPTH_FEET / 2;
  const leafDepth = HALL_DOOR_LEAF_DEPTH_FEET / 2;
  const trim = [];
  let clear = createBoxCell({
    min: { x: -halfWidth, y: 0, z: -surroundDepth },
    max: { x: halfWidth, y: heightFeet, z: surroundDepth },
  });
  const pose = (cell, part, hinge = 0, turn = 0) => {
    if (!cell) throw new Error(`The Great Hall ${part} does not fit its opening`);
    const c = Math.cos(angleRadians);
    const s = Math.sin(angleRadians);
    const placed = createConvexCell(
      cell.faces.map((face) =>
        face.vertices.map(({ x, y, z }) => {
          const u = turn ? hinge + z * turn : x;
          const v = turn ? (hinge - x) * turn : z;
          return {
            x: pointFeet.x + u * c + v * s,
            y: pointFeet.y + y,
            z: pointFeet.z - u * s + v * c,
          };
        })
      ),
      { id: part, materialStyle: part.startsWith('leaf') ? 'timber' : 'stone' }
    );
    if (!placed) throw new Error(`The Great Hall ${part} has invalid geometry`);
    return placed;
  };
  // Follow the measured stone spring and crown, leaving a clear full-width walking passage.
  for (let i = 1; i < ARCH.length; i++) {
    const [a, low] = ARCH[i - 1];
    const [b, high] = ARCH[i];
    const slope = ((high - low) * heightFeet) / ((b - a) * halfWidth);
    const distance = low * heightFeet - slope * a * halfWidth;
    const bevel = clipCell(clear, { normal: { x: slope, y: -1, z: 0 }, distance: -distance });
    if (bevel) trim.push(pose(bevel, `shoulder:${i}`));
    clear = clipCell(clear, { normal: { x: -slope, y: 1, z: 0 }, distance });
  }
  for (const z of [-1, 1])
    clear = clipCell(clear, { normal: { x: 0, y: 0, z }, distance: leafDepth });
  const leaves = [-1, 1].map((side) =>
    pose(
      clipCell(clear, { normal: { x: -side, y: 0, z: 0 }, distance: 0 }),
      `leaf:${side}`,
      side * halfWidth,
      open ? side : 0
    )
  );
  return { leaves, trim };
}
