import { CubicBezierCurve3, LineCurve3, Vector3 } from 'three';

import { facingAngleFromDirection } from '../TokenMovement.js';
import { samplePhysicalSegment } from '../physicalMovementPath.js';
import { createWalkingCurveGeometry } from './walkingCurve.js';

const MAX_TURN_RATE = Math.PI * 2;
const MAX_PROFILE_TURN = Math.PI / 90;

// Finite-difference tangents amplify coordinate roundoff on microscopic clipped paths.
class WalkingCubicCurve extends CubicBezierCurve3 {
  getTangent(t, target = new Vector3()) {
    const inverse = 1 - t;
    const a = 3 * inverse * inverse,
      b = 6 * inverse * t,
      c = 3 * t * t;
    const derivative = (p0, p1, p2, p3) => a * (p1 - p0) + b * (p2 - p1) + c * (p3 - p2);
    target.set(
      derivative(this.v0.x, this.v1.x, this.v2.x, this.v3.x),
      derivative(this.v0.y, this.v1.y, this.v2.y, this.v3.y),
      derivative(this.v0.z, this.v1.z, this.v2.z, this.v3.z)
    );
    return target.lengthSq() > 0 ? target.normalize() : super.getTangent(t, target);
  }
}

export function createWalkingSegment(start, target, options) {
  const { speed, feetPerWorld } = options;
  if (!Number.isFinite(speed) || speed <= 0)
    throw new Error('Walking interpolation requires a flat route and valid physical pace');
  const path = createWalkingCurve(start, target, options);
  return timedSegment(path.curve, path.direction, speed, feetPerWorld, path.rounded, path.incoming);
}

export function createWalkingCurve(start, target, options) {
  const path = createWalkingCurveGeometry(start, target, options);
  const vector = (point) => new Vector3(point.x, point.y, point.z);
  return {
    ...path,
    curve:
      path.curve.kind === 'cubic'
        ? new WalkingCubicCurve(
            vector(path.curve.from),
            vector(path.curve.control1),
            vector(path.curve.control2),
            vector(path.curve.to)
          )
        : new LineCurve3(vector(path.curve.from), vector(path.curve.to)),
    direction: vector(path.direction),
    incoming: path.incoming ? vector(path.incoming) : null,
  };
}

export function createApprovedWalkingSegment(
  physical,
  { feetPerWorld, speed, incomingDirection = null }
) {
  if (
    !physical?.from ||
    !physical?.to ||
    !Number.isFinite(feetPerWorld) ||
    feetPerWorld <= 0 ||
    !Number.isFinite(speed) ||
    speed <= 0 ||
    Math.abs(physical.from.y - physical.to.y) > 1e-6
  )
    throw new Error('Approved walking requires a flat physical path and valid pace');
  samplePhysicalSegment(physical, 0);
  const vector = (point) =>
    new Vector3(point.x / feetPerWorld, point.y / feetPerWorld, point.z / feetPerWorld);
  const curve =
    physical.kind === 'cubic'
      ? new WalkingCubicCurve(
          vector(physical.from),
          vector(physical.control1),
          vector(physical.control2),
          vector(physical.to)
        )
      : new LineCurve3(vector(physical.from), vector(physical.to));
  const origins =
    physical.kind === 'cubic'
      ? [physical.control2, physical.control1, physical.from]
      : [physical.from];
  const origin = origins.find((point) => vector(physical.to).distanceTo(vector(point)) > 1e-12);
  if (!origin) throw new Error('The approved walking path has no endpoint direction');
  const direction = vector(physical.to).sub(vector(origin)).normalize();
  let incoming = null;
  if (physical.kind === 'line' && incomingDirection) {
    const length = Math.hypot(incomingDirection.x, incomingDirection.z);
    if (!Number.isFinite(length) || length <= 0)
      throw new Error('The approved walking entry direction is invalid');
    const entry = new Vector3(incomingDirection.x / length, 0, incomingDirection.z / length);
    if (entry.dot(direction) < 1 - 1e-6) incoming = entry;
  }
  const result = timedSegment(
    curve,
    direction,
    speed,
    feetPerWorld,
    physical.kind === 'cubic',
    incoming,
    physical.lengthFeet / feetPerWorld
  );
  result.physical = { segment: physical, feetPerWorld };
  return result;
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
        distanceWorld: 0,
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
  const physical = segment.physical
    ? samplePhysicalSegment(
        segment.physical.segment,
        progress * segment.physical.segment.lengthFeet
      ).world
    : null;
  const point = physical
    ? {
        x: physical.x / segment.physical.feetPerWorld,
        y: physical.y / segment.physical.feetPerWorld,
        z: physical.z / segment.physical.feetPerWorld,
      }
    : segment.curve.getPointAt(progress);
  const difference = segment.facings[low + 1] - segment.facings[low];
  const turn = Math.atan2(Math.sin(difference), Math.cos(difference));
  const facing = segment.facings[low] + turn * ratio;
  return {
    world: { x: point.x, y: point.y, z: point.z },
    distanceWorld: segment.length * progress,
    facingAngle: complete
      ? facingAngleFromDirection(segment.direction.x, segment.direction.z)
      : Math.atan2(Math.sin(facing), Math.cos(facing)),
    timeScale: (segment.length * distance) / segment.speed / duration,
  };
}

function timedSegment(
  curve,
  direction,
  speed,
  feetPerWorld,
  rounded,
  incoming = null,
  approvedLength = null
) {
  const length = approvedLength ?? curve.getLength();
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
