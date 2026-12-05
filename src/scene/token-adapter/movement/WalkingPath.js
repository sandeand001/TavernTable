import { CubicBezierCurve3, LineCurve3, Vector3 } from 'three';

import { FEET_PER_GRID_SQUARE } from '../../../config/TokenMovementConfig.js';
import { SURFACE_BODY_RADIUS_FEET } from '../../../terrain/SurfaceNavigation.js';
import { facingAngleFromDirection } from '../../../entities/creatures/TokenMovement.js';

const MAX_TURN_RATE = Math.PI * 2;
const MAX_PROFILE_TURN = Math.PI / 90;
const MIN_CURVE_LENGTH_FEET = 1e-5;
const MAX_CURVE_DEVIATION_FEET = SURFACE_BODY_RADIUS_FEET / 2;

export function createWalkingSegment(
  start,
  target,
  { geometry, feetPerWorld, speed, bodyHeightFeet = 5, isOccupied, incomingDirection = null }
) {
  if (
    ![start, target].every((point) =>
      ['x', 'y', 'z'].every((axis) => Number.isFinite(point?.[axis]))
    ) ||
    Math.abs(start.y - target.y) * feetPerWorld > 1e-6 ||
    !(feetPerWorld > 0) ||
    !Number.isFinite(feetPerWorld) ||
    !(speed > 0) ||
    !Number.isFinite(speed) ||
    !(bodyHeightFeet > 0) ||
    !Number.isFinite(bodyHeightFeet)
  )
    throw new Error('Walking interpolation requires a flat route and valid physical pace');
  const a = new Vector3(start.x, start.y, start.z);
  const b = new Vector3(target.x, target.y, target.z);
  const length = a.distanceTo(b);
  if (!Number.isFinite(length) || length === 0)
    throw new Error('Walking interpolation requires finite, distinct waypoints');
  const direction = b.clone().sub(a).normalize();
  const straight = (entry = null) =>
    timedSegment(new LineCurve3(a, b), direction, speed, feetPerWorld, false, entry);
  if (!incomingDirection) return straight();
  const magnitude = Math.hypot(incomingDirection.x, incomingDirection.z);
  if (
    !Number.isFinite(incomingDirection.x) ||
    !Number.isFinite(incomingDirection.z) ||
    !Number.isFinite(magnitude) ||
    magnitude === 0
  )
    throw new Error('The walking entry direction is invalid');
  const incoming = new Vector3(incomingDirection.x / magnitude, 0, incomingDirection.z / magnitude);
  const alignment = incoming.dot(direction);
  if (alignment > 1 - 1e-6) return straight();
  if (alignment < -0.5 || length * feetPerWorld < MIN_CURVE_LENGTH_FEET) return straight(incoming);
  const lateral = Math.abs(incoming.x * direction.z - incoming.z * direction.x);
  // The first handle's maximum perpendicular contribution is 4/9 of its offset.
  const handle = Math.min(
    length * 0.4,
    2 / feetPerWorld,
    (MAX_CURVE_DEVIATION_FEET * 9) / (4 * lateral * feetPerWorld)
  );
  for (const scale of [1, 0.5, 0.25]) {
    const curve = new CubicBezierCurve3(
      a,
      a.clone().addScaledVector(incoming, handle * scale),
      b.clone().addScaledVector(direction, -handle * scale),
      b
    );
    if (fitsCurve(curve, geometry, feetPerWorld, bodyHeightFeet, isOccupied))
      return timedSegment(curve, direction, speed, feetPerWorld, true);
  }
  return straight(incoming);
}

export function sampleWalkingSegment(segment, elapsed) {
  let time = Math.max(0, Math.min(elapsed, segment.duration));
  const complete = time === segment.duration;
  if (segment.pivot) {
    const pivot = segment.pivot;
    if (time < pivot.duration) {
      const point = segment.curve.getPointAt(0);
      return {
        world: { x: point.x, y: point.y, z: point.z },
        facingAngle: pivot.from + pivot.angle * (time / pivot.duration),
        timeScale: 0,
      };
    }
    time -= pivot.duration;
  }
  let low = 0,
    high = segment.times.length - 2;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (segment.times[middle + 1] < time) low = middle + 1;
    else high = middle;
  }
  const duration = segment.times[low + 1] - segment.times[low];
  const ratio = complete ? 1 : (time - segment.times[low]) / duration;
  const distance = segment.progresses[low + 1] - segment.progresses[low];
  const progress = Math.min(1, Math.max(0, segment.progresses[low] + distance * ratio));
  const point = segment.curve.getPointAt(progress);
  const difference = segment.facings[low + 1] - segment.facings[low];
  const turn = Math.atan2(Math.sin(difference), Math.cos(difference));
  const facing = segment.facings[low] + turn * ratio;
  return {
    world: { x: point.x, y: point.y, z: point.z },
    facingAngle: Math.atan2(Math.sin(facing), Math.cos(facing)),
    timeScale: (segment.length * distance) / segment.speed / duration,
  };
}

function timedSegment(curve, direction, speed, feetPerWorld, rounded, incoming = null) {
  const length = curve.getLength();
  const steps = rounded
    ? Math.min(1024, Math.max(32, Math.ceil((length * feetPerWorld) / 0.2)))
    : 1;
  const times = [0];
  const progresses = [0];
  const initial = rounded ? curve.getTangentAt(0) : direction;
  const facings = [facingAngleFromDirection(initial.x, initial.z)];
  for (let step = 1; step <= steps; step++) {
    const pending = [{ from: (step - 1) / steps, to: step / steps, depth: 0 }];
    while (pending.length) {
      const interval = pending.pop();
      const fromFacing = facings.at(-1);
      const tangent = rounded ? curve.getTangentAt(interval.to) : direction;
      const toFacing = facingAngleFromDirection(tangent.x, tangent.z);
      const difference = toFacing - fromFacing;
      const turn = Math.atan2(Math.sin(difference), Math.cos(difference));
      if (rounded && interval.depth < 12) {
        const middle = (interval.from + interval.to) / 2;
        const midTangent = curve.getTangentAt(middle);
        const midFacing = facingAngleFromDirection(midTangent.x, midTangent.z);
        const turns = [difference, midFacing - fromFacing, toFacing - midFacing].map((angle) =>
          Math.abs(Math.atan2(Math.sin(angle), Math.cos(angle)))
        );
        // Small heading intervals keep interpolation aligned even in a clearance-shrunken bend.
        if (Math.max(...turns) > MAX_PROFILE_TURN) {
          pending.push(
            { from: middle, to: interval.to, depth: interval.depth + 1 },
            { from: interval.from, to: middle, depth: interval.depth + 1 }
          );
          continue;
        }
      }
      const stepDuration = (length * (interval.to - interval.from)) / speed;
      times.push(times.at(-1) + Math.max(stepDuration, (Math.abs(turn) * 1.1) / MAX_TURN_RATE));
      progresses.push(interval.to);
      facings.push(toFacing);
    }
  }
  let pivot = null;
  if (incoming) {
    const from = facingAngleFromDirection(incoming.x, incoming.z);
    const difference = facingAngleFromDirection(direction.x, direction.z) - from;
    const angle = Math.atan2(Math.sin(difference), Math.cos(difference));
    pivot = { from, angle, duration: (Math.abs(angle) * 1.1) / MAX_TURN_RATE };
  }
  return {
    curve,
    direction,
    times,
    progresses,
    facings,
    length,
    speed,
    pivot,
    duration: times.at(-1) + (pivot?.duration ?? 0),
  };
}

function fitsCurve(curve, geometry, scale, height, isOccupied, depth = 0) {
  const points = [curve.v0, curve.v1, curve.v2, curve.v3];
  const floor = points[0].y * scale;
  const radius = SURFACE_BODY_RADIUS_FEET;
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
  // Subdivided control hulls bound the whole curve, not just a few sampled positions.
  let clear = geometry.isSpaceClear(bounds);
  if (clear) {
    clear = points.every((point) => {
      const support = geometry.findSupport(point.x * scale, point.z * scale, {
        belowFeet: floor + 1e-6,
        clearanceFeet: height,
      });
      return support && Math.abs(support.heightFeet - floor) < 1e-5;
    });
  }
  if (clear && isOccupied) {
    for (
      let x = Math.floor(bounds.min.x / FEET_PER_GRID_SQUARE);
      x <= Math.floor((bounds.max.x - 1e-6) / FEET_PER_GRID_SQUARE);
      x++
    ) {
      for (
        let z = Math.floor(bounds.min.z / FEET_PER_GRID_SQUARE);
        z <= Math.floor((bounds.max.z - 1e-6) / FEET_PER_GRID_SQUARE);
        z++
      ) {
        if (isOccupied(x, z, floor, height)) clear = false;
      }
    }
  }
  if (clear) return true;
  if (depth >= 8) return false;
  const a = points[0].clone().lerp(points[1], 0.5);
  const b = points[1].clone().lerp(points[2], 0.5);
  const c = points[2].clone().lerp(points[3], 0.5);
  const d = a.clone().lerp(b, 0.5);
  const e = b.clone().lerp(c, 0.5);
  const middle = d.clone().lerp(e, 0.5);
  return (
    fitsCurve(
      new CubicBezierCurve3(points[0], a, d, middle),
      geometry,
      scale,
      height,
      isOccupied,
      depth + 1
    ) &&
    fitsCurve(
      new CubicBezierCurve3(middle, e, c, points[3]),
      geometry,
      scale,
      height,
      isOccupied,
      depth + 1
    )
  );
}
