import { FEET_PER_GRID_SQUARE } from '../../../config/TokenMovementConfig.js';
import { SURFACE_BODY_RADIUS_FEET } from '../../../terrain/SurfaceNavigation.js';

const MIN_CURVE_LENGTH_FEET = 1e-5;
const MAX_CURVE_DEVIATION_FEET = SURFACE_BODY_RADIUS_FEET / 2;
const length = (a, b) => Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
const offset = (point, direction, distance) => ({
  x: point.x + direction.x * distance,
  y: point.y + direction.y * distance,
  z: point.z + direction.z * distance,
});
const middle = (a, b) => ({
  x: (a.x + b.x) / 2,
  y: (a.y + b.y) / 2,
  z: (a.z + b.z) / 2,
});

export function createWalkingCurveGeometry(
  start,
  target,
  {
    geometry,
    feetPerWorld,
    bodyHeightFeet = 5,
    bodyRadiusFeet = SURFACE_BODY_RADIUS_FEET,
    isOccupied,
    incomingDirection = null,
  }
) {
  if (
    ![start, target].every((point) =>
      ['x', 'y', 'z'].every((axis) => Number.isFinite(point?.[axis]))
    ) ||
    Math.abs(start.y - target.y) * feetPerWorld > 1e-6 ||
    !(feetPerWorld > 0) ||
    !Number.isFinite(feetPerWorld) ||
    !(bodyHeightFeet > 0) ||
    !Number.isFinite(bodyHeightFeet) ||
    !(bodyRadiusFeet > 0) ||
    !Number.isFinite(bodyRadiusFeet)
  )
    throw new Error('Walking interpolation requires a flat route and valid physical pace');
  const distance = length(start, target);
  if (!Number.isFinite(distance) || distance === 0)
    throw new Error('Walking interpolation requires finite, distinct waypoints');
  const direction = {
    x: (target.x - start.x) / distance,
    y: (target.y - start.y) / distance,
    z: (target.z - start.z) / distance,
  };
  const straight = (incoming = null) => ({
    curve: { kind: 'line', from: { ...start }, to: { ...target } },
    direction,
    rounded: false,
    incoming,
  });
  if (!incomingDirection) return straight();
  const magnitude = Math.hypot(incomingDirection.x, incomingDirection.z);
  if (
    !Number.isFinite(incomingDirection.x) ||
    !Number.isFinite(incomingDirection.z) ||
    !Number.isFinite(magnitude) ||
    magnitude === 0
  )
    throw new Error('The walking entry direction is invalid');
  const incoming = {
    x: incomingDirection.x / magnitude,
    y: 0,
    z: incomingDirection.z / magnitude,
  };
  const alignment = incoming.x * direction.x + incoming.z * direction.z;
  if (alignment > 1 - 1e-6) return straight();
  if (alignment < -0.5 || distance * feetPerWorld < MIN_CURVE_LENGTH_FEET)
    return straight(incoming);
  const lateral = Math.abs(incoming.x * direction.z - incoming.z * direction.x);
  const handle = Math.min(
    distance * 0.4,
    2 / feetPerWorld,
    (MAX_CURVE_DEVIATION_FEET * 9) / (4 * lateral * feetPerWorld)
  );
  for (const scale of [1, 0.5, 0.25]) {
    const points = [
      { ...start },
      offset(start, incoming, handle * scale),
      offset(target, direction, -handle * scale),
      { ...target },
    ];
    if (fitsCurve(points, geometry, feetPerWorld, bodyHeightFeet, bodyRadiusFeet, isOccupied))
      return {
        curve: {
          kind: 'cubic',
          from: points[0],
          control1: points[1],
          control2: points[2],
          to: points[3],
        },
        direction,
        rounded: true,
        incoming: null,
      };
  }
  return straight(incoming);
}

function fitsCurve(points, geometry, scale, height, radius, isOccupied, depth = 0) {
  const floor = points[0].y * scale;
  const bounds = {
    min: {
      x: Math.min(...points.map((point) => point.x)) * scale - radius,
      y: floor + 1e-6,
      z: Math.min(...points.map((point) => point.z)) * scale - radius,
    },
    max: {
      x: Math.max(...points.map((point) => point.x)) * scale + radius,
      y: floor + height - 1e-6,
      z: Math.max(...points.map((point) => point.z)) * scale + radius,
    },
  };
  let clear = geometry.isSpaceClear(bounds);
  if (clear)
    clear = points.every((point) => {
      const support = geometry.findSupport(point.x * scale, point.z * scale, {
        belowFeet: floor + 1e-6,
        clearanceFeet: height,
      });
      return support && Math.abs(support.heightFeet - floor) < 1e-5;
    });
  if (clear && isOccupied)
    for (
      let x = Math.floor(bounds.min.x / FEET_PER_GRID_SQUARE);
      x <= Math.floor((bounds.max.x - 1e-6) / FEET_PER_GRID_SQUARE);
      x++
    )
      for (
        let z = Math.floor(bounds.min.z / FEET_PER_GRID_SQUARE);
        z <= Math.floor((bounds.max.z - 1e-6) / FEET_PER_GRID_SQUARE);
        z++
      )
        if (isOccupied(x, z, floor, height)) clear = false;
  if (clear) return true;
  if (depth >= 8) return false;
  const a = middle(points[0], points[1]);
  const b = middle(points[1], points[2]);
  const c = middle(points[2], points[3]);
  const d = middle(a, b);
  const e = middle(b, c);
  const center = middle(d, e);
  return (
    fitsCurve([points[0], a, d, center], geometry, scale, height, radius, isOccupied, depth + 1) &&
    fitsCurve([center, e, c, points[3]], geometry, scale, height, radius, isOccupied, depth + 1)
  );
}
