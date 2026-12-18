// @ts-check

/** @typedef {{ x: number, y: number, z: number }} PhysicalPoint */
/** @typedef {{ kind: 'ground' | 'grip' | 'flight' | 'swim' | 'burrow', mapId?: string, surfaceId?: string, traversalId?: string }} PhysicalStopState */
/**
 * @typedef {Object} PhysicalSegmentInput
 * @property {'line' | 'cubic'} kind
 * @property {PhysicalPoint} from
 * @property {PhysicalPoint} to
 * @property {PhysicalPoint} [control1]
 * @property {PhysicalPoint} [control2]
 * @property {number} [costMultiplier]
 * @property {'continuous' | 'endpoint'} [stopping]
 * @property {PhysicalStopState} stopState
 */

const POINT_AXES = ['x', 'y', 'z'];
const CURVE_ACCURACY_FEET = 0.0001;
const CONNECTION_TOLERANCE_FEET = 1e-8;
const CLIP_ACCURACY_FEET = 1e-9;

export { splitCubic as splitPhysicalCurve };

// -- Public API --

/**
 * @param {object} options
 * @param {PhysicalSegmentInput[]} options.segments
 * @param {number} options.allowanceFeet
 * @param {PhysicalStopState} options.startState
 * @param {(point: PhysicalPoint) => PhysicalStopState} [options.resolveClippedStop]
 */
export function createPhysicalMovementPlan({
  segments,
  allowanceFeet,
  startState,
  resolveClippedStop,
}) {
  if (!Number.isFinite(allowanceFeet) || allowanceFeet < 0)
    throw new Error('Physical movement requires a finite, non-negative allowance');
  if (!Array.isArray(segments) || !segments.length)
    throw new Error('Physical movement requires a connected path');
  const initialState = copyStopState(startState);
  const requested = segments.map(normalizeSegment);
  for (let index = 1; index < requested.length; index++)
    if (pointDistance(requested[index - 1].to, requested[index].from) > CONNECTION_TOLERANCE_FEET)
      throw new Error('Physical movement segments must form a continuous connected path');
  const requestedDistanceFeet = requested.reduce((total, segment) => total + segment.lengthFeet, 0);
  const requestedCostFeet = requested.reduce(
    (total, segment) => total + segment.lengthFeet * segment.costMultiplier,
    0
  );
  if (![requestedDistanceFeet, requestedCostFeet].every(Number.isFinite))
    throw new Error('Physical movement requires finite path distance and cost');
  const approved = [];
  let costFeet = 0;
  let distanceFeet = 0;
  let complete = true;
  for (const segment of requested) {
    const cost = segment.lengthFeet * segment.costMultiplier;
    const remaining = Math.max(0, allowanceFeet - costFeet);
    if (cost <= remaining) {
      approved.push(segment);
      costFeet += cost;
      distanceFeet += segment.lengthFeet;
      continue;
    }
    if (segment.stopping === 'continuous' && remaining > 0) {
      const prefix = clipSegment(segment, remaining / segment.costMultiplier);
      if (prefix) {
        if (resolveClippedStop) prefix.stopState = copyStopState(resolveClippedStop(prefix.to));
        approved.push(prefix);
        costFeet += prefix.lengthFeet * prefix.costMultiplier;
        distanceFeet += prefix.lengthFeet;
      }
    }
    complete = false;
    break;
  }
  const last = approved.at(-1);
  const status = complete ? 'complete' : approved.length ? 'partial' : 'blocked';
  const plan = {
    status,
    ...(status === 'blocked'
      ? { code: allowanceFeet === 0 ? 'no-movement' : 'no-affordable-safe-stop' }
      : {}),
    origin: { ...requested[0].from },
    endpoint: { ...(last?.to ?? requested[0].from) },
    startState: initialState,
    stopState: last?.stopState ?? initialState,
    segments: approved,
    allowanceFeet,
    requestedDistanceFeet,
    requestedCostFeet,
    distanceFeet,
    costFeet,
    remainingFeet: Math.max(0, allowanceFeet - costFeet),
  };
  return freezeData(plan);
}

/**
 * @param {ReturnType<typeof createPhysicalMovementPlan>} plan
 * @param {number} distanceFeet
 */
export function samplePhysicalMovement(plan, distanceFeet) {
  if (
    !plan ||
    !Array.isArray(plan.segments) ||
    !Number.isFinite(plan.distanceFeet) ||
    !Number.isFinite(distanceFeet) ||
    distanceFeet < 0 ||
    distanceFeet > plan.distanceFeet
  )
    throw new Error('Choose a finite travel distance within the approved physical path');
  if (distanceFeet === 0)
    return { world: { ...plan.origin }, costFeet: 0, canStop: true, stopState: plan.startState };
  let remaining = distanceFeet;
  let costFeet = 0;
  for (let index = 0; index < plan.segments.length; index++) {
    const segment = plan.segments[index];
    if (remaining <= segment.lengthFeet || index === plan.segments.length - 1) {
      const travel = Math.min(remaining, segment.lengthFeet);
      const canStop = segment.stopping === 'continuous' || travel === segment.lengthFeet;
      return {
        world: samplePhysicalSegment(segment, travel).world,
        costFeet: costFeet + travel * segment.costMultiplier,
        canStop,
        stopState: canStop ? segment.stopState : null,
        segmentIndex: index,
      };
    }
    remaining -= segment.lengthFeet;
    costFeet += segment.lengthFeet * segment.costMultiplier;
  }
  throw new Error('The approved physical path is inconsistent');
}

/**
 * @param {ReturnType<typeof createPhysicalMovementPlan>['segments'][number]} segment
 * @param {number} distanceFeet
 */
export function samplePhysicalSegment(segment, distanceFeet) {
  if (
    !segment ||
    !['line', 'cubic'].includes(segment.kind) ||
    !Number.isFinite(segment.lengthFeet) ||
    segment.lengthFeet <= 0 ||
    !Array.isArray(segment.arcLengths) ||
    !Number.isFinite(distanceFeet) ||
    distanceFeet < 0 ||
    distanceFeet > segment.lengthFeet
  )
    throw new Error('Choose a distance within a measured physical movement segment');
  return {
    world: pointAtDistance(segment, distanceFeet),
    distanceFeet,
    costFeet: distanceFeet * segment.costMultiplier,
  };
}

// -- Path measurements --

/** @param {PhysicalSegmentInput} input */
function normalizeSegment(input) {
  if (!input || !['line', 'cubic'].includes(input.kind))
    throw new Error('Physical movement supports line and cubic path segments');
  const costMultiplier = input.costMultiplier ?? 1;
  if (!Number.isFinite(costMultiplier) || costMultiplier <= 0)
    throw new Error('A physical movement cost multiplier must be finite and positive');
  const stopping = input.stopping ?? 'continuous';
  if (!['continuous', 'endpoint'].includes(stopping))
    throw new Error('Physical movement requires a valid safe-stopping policy');
  const segment = {
    kind: input.kind,
    from: copyPoint(input.from),
    to: copyPoint(input.to),
    costMultiplier,
    stopping,
    stopState: copyStopState(input.stopState),
    ...(input.kind === 'cubic'
      ? { control1: copyPoint(input.control1), control2: copyPoint(input.control2) }
      : {}),
  };
  const measured = measureSegment(segment);
  if (!Number.isFinite(measured.lengthFeet) || measured.lengthFeet <= 0)
    throw new Error('Physical movement segments require positive finite distance');
  return { ...segment, ...measured };
}

function measureSegment(segment) {
  if (segment.kind === 'line') {
    const lengthFeet = pointDistance(segment.from, segment.to);
    return {
      lengthFeet,
      arcLengths: [
        [0, 0],
        [1, lengthFeet],
      ],
    };
  }
  const pending = [
    {
      points: [segment.from, segment.control1, segment.control2, segment.to],
      from: 0,
      to: 1,
      depth: 0,
      tolerance: CURVE_ACCURACY_FEET,
    },
  ];
  const arcLengths = [[0, 0]];
  let lengthFeet = 0;
  while (pending.length) {
    const interval = pending.pop();
    const points = interval.points;
    const chord = pointDistance(points[0], points[3]);
    const polygon =
      pointDistance(points[0], points[1]) +
      pointDistance(points[1], points[2]) +
      pointDistance(points[2], points[3]);
    if (![chord, polygon].every(Number.isFinite))
      throw new Error('The physical movement curve has non-finite distance');
    if (polygon - chord <= interval.tolerance) {
      // The control polygon bounds the real arc; total excess stays below the path tolerance.
      lengthFeet += polygon;
      arcLengths.push([interval.to, lengthFeet]);
      continue;
    }
    if (interval.depth >= 20)
      throw new Error('The physical movement curve could not be measured accurately');
    const halves = splitCubic(points, 0.5);
    const middle = (interval.from + interval.to) / 2;
    pending.push(
      {
        points: halves[1],
        from: middle,
        to: interval.to,
        depth: interval.depth + 1,
        tolerance: interval.tolerance / 2,
      },
      {
        points: halves[0],
        from: interval.from,
        to: middle,
        depth: interval.depth + 1,
        tolerance: interval.tolerance / 2,
      }
    );
  }
  return { lengthFeet, arcLengths };
}

// -- Sampling and clipping --

function clipSegment(segment, limit) {
  let low = 0;
  let high = 1;
  let best = null;
  for (let attempt = 0; attempt < 48; attempt++) {
    const fraction = attempt === 0 ? limit / segment.lengthFeet : (low + high) / 2;
    const points =
      segment.kind === 'cubic'
        ? splitCubic([segment.from, segment.control1, segment.control2, segment.to], fraction)[0]
        : [segment.from, interpolate(segment.from, segment.to, fraction)];
    const prefix = {
      ...segment,
      to: points.at(-1),
      ...(segment.kind === 'cubic' ? { control1: points[1], control2: points[2] } : {}),
    };
    const measured = measureSegment(prefix);
    if (measured.lengthFeet <= limit) {
      if (measured.lengthFeet > 0) best = { ...prefix, ...measured };
      low = fraction;
      if (best && limit - measured.lengthFeet <= CLIP_ACCURACY_FEET) break;
    } else high = fraction;
  }
  return best;
}

function pointAtDistance(segment, distanceFeet) {
  if (distanceFeet === 0) return { ...segment.from };
  if (distanceFeet === segment.lengthFeet) return { ...segment.to };
  const table = segment.arcLengths;
  let low = 0;
  let high = table.length - 2;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (table[middle + 1][1] < distanceFeet) low = middle + 1;
    else high = middle;
  }
  const span = table[low + 1][1] - table[low][1];
  const fraction = span ? (distanceFeet - table[low][1]) / span : 0;
  const parameter = table[low][0] + (table[low + 1][0] - table[low][0]) * fraction;
  if (segment.kind === 'line') return interpolate(segment.from, segment.to, parameter);
  return splitCubic(
    [segment.from, segment.control1, segment.control2, segment.to],
    parameter
  )[0][3];
}

function splitCubic(points, fraction) {
  const a = interpolate(points[0], points[1], fraction);
  const b = interpolate(points[1], points[2], fraction);
  const c = interpolate(points[2], points[3], fraction);
  const d = interpolate(a, b, fraction);
  const e = interpolate(b, c, fraction);
  const middle = interpolate(d, e, fraction);
  return [
    [points[0], a, d, middle],
    [middle, e, c, points[3]],
  ];
}

function interpolate(from, to, fraction) {
  return {
    x: from.x + (to.x - from.x) * fraction,
    y: from.y + (to.y - from.y) * fraction,
    z: from.z + (to.z - from.z) * fraction,
  };
}

// -- Validation --

function pointDistance(from, to) {
  return Math.hypot(to.x - from.x, to.y - from.y, to.z - from.z);
}

function copyPoint(point) {
  if (!point || !POINT_AXES.every((axis) => Number.isFinite(point[axis])))
    throw new Error('Physical movement requires finite three-dimensional points');
  return { x: point.x, y: point.y, z: point.z };
}

/** @param {PhysicalStopState} state */
function copyStopState(state) {
  if (!state || !['ground', 'grip', 'flight', 'swim', 'burrow'].includes(state.kind))
    throw new Error('Physical movement requires a valid safe-stop state');
  for (const key of ['mapId', 'surfaceId', 'traversalId'])
    if (state[key] !== undefined && (typeof state[key] !== 'string' || !state[key]))
      throw new Error('Physical movement safe-stop references must be non-empty identifiers');
  if (
    Object.keys(state).some((key) => !['kind', 'mapId', 'surfaceId', 'traversalId'].includes(key))
  )
    throw new Error('Physical movement safe-stop state contains unsupported fields');
  return { ...state };
}

function freezeData(value) {
  for (const child of Object.values(value))
    if (child && typeof child === 'object' && !Object.isFrozen(child)) freezeData(child);
  return Object.freeze(value);
}
