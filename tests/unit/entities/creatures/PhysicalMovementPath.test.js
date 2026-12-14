import {
  createPhysicalMovementPlan,
  samplePhysicalMovement,
} from '../../../../src/entities/creatures/physicalMovementPath.js';

const ground = { kind: 'ground', mapId: 'map-main', surfaceId: 'terrain' };
const line = (from, to, options = {}) => ({
  kind: 'line',
  from,
  to,
  stopState: ground,
  ...options,
});

test('a diagonal route uses physical distance and stops at exactly its fractional allowance', () => {
  const from = { x: 50.9, y: 0, z: 53.3 };
  const plan = createPhysicalMovementPlan({
    segments: [line(from, { x: 80.9, y: 0, z: 83.3 })],
    allowanceFeet: 30,
    startState: ground,
  });
  expect(plan.status).toBe('partial');
  expect(plan.requestedDistanceFeet).toBeCloseTo(Math.hypot(30, 30), 8);
  expect(plan.costFeet).toBeCloseTo(30, 8);
  expect(plan.distanceFeet).toBeCloseTo(30, 8);
  expect(plan.endpoint.x - from.x).toBeCloseTo(30 / Math.SQRT2, 8);
  expect(plan.endpoint.z - from.z).toBeCloseTo(30 / Math.SQRT2, 8);
});

test('fractional movement is charged without rounding to a grid step or whole foot', () => {
  const plan = createPhysicalMovementPlan({
    segments: [line({ x: 0, y: 0, z: 0 }, { x: 5.125, y: 0, z: 0 })],
    allowanceFeet: 10,
    startState: ground,
  });
  expect(plan.status).toBe('complete');
  expect(plan.costFeet).toBe(5.125);
  expect(plan.remainingFeet).toBe(4.875);
});

test('a bent approved route spends its actual length rather than its endpoint displacement', () => {
  const plan = createPhysicalMovementPlan({
    segments: [
      line({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 8 }),
      line({ x: 0, y: 0, z: 8 }, { x: 10, y: 0, z: 8 }),
      line({ x: 10, y: 0, z: 8 }, { x: 10, y: 0, z: 0 }),
    ],
    allowanceFeet: 20,
    startState: ground,
  });
  expect(plan.requestedDistanceFeet).toBe(26);
  expect(plan.costFeet).toBe(20);
  expect(plan.endpoint).toEqual({ x: 10, y: 0, z: 6 });
});

test('curve length and the sampled endpoint agree with the affordable approved path', () => {
  const plan = createPhysicalMovementPlan({
    segments: [
      {
        kind: 'cubic',
        from: { x: 0, y: 0, z: 0 },
        control1: { x: 0, y: 0, z: 5.5228474983 },
        control2: { x: 4.4771525017, y: 0, z: 10 },
        to: { x: 10, y: 0, z: 10 },
        stopState: ground,
      },
    ],
    allowanceFeet: 14,
    startState: ground,
  });
  expect(plan.requestedDistanceFeet).toBeCloseTo(15.71, 2);
  expect(plan.requestedDistanceFeet).toBeGreaterThan(Math.hypot(10, 10));
  expect(plan.status).toBe('partial');
  expect(plan.costFeet).toBeLessThanOrEqual(14);
  expect(plan.costFeet).toBeGreaterThan(13.999);
  expect(samplePhysicalMovement(plan, plan.distanceFeet).world).toEqual(plan.endpoint);
  expect(plan.endpoint).not.toEqual({ x: 10, y: 0, z: 10 });
});

test('3D flight is measured along the path rather than as separate horizontal and vertical charges', () => {
  const flight = { kind: 'flight', mapId: 'map-main' };
  const plan = createPhysicalMovementPlan({
    segments: [line({ x: 0, y: 0, z: 0 }, { x: 3, y: 4, z: 0 }, { stopState: flight })],
    allowanceFeet: 5,
    startState: flight,
  });
  expect(plan.status).toBe('complete');
  expect(plan.costFeet).toBe(5);
  expect(plan.stopState).toEqual(flight);
});

test('a long ladder can stop at an affordable grip while retaining double-cost climbing', () => {
  const grip = { kind: 'grip', mapId: 'map-main', traversalId: 'ladder-1' };
  const plan = createPhysicalMovementPlan({
    segments: [
      line(
        { x: 0, y: 0, z: 0 },
        { x: 0, y: 1000, z: 0 },
        {
          costMultiplier: 2,
          stopState: grip,
        }
      ),
    ],
    allowanceFeet: 30,
    startState: grip,
  });
  expect(plan.status).toBe('partial');
  expect(plan.endpoint).toEqual({ x: 0, y: 15, z: 0 });
  expect(plan.costFeet).toBe(30);
  expect(plan.stopState).toEqual(grip);
});

test('mixed rule costs are accumulated by segment and do not reset the allowance', () => {
  const plan = createPhysicalMovementPlan({
    segments: [
      line({ x: 0, y: 0, z: 0 }, { x: 4.25, y: 0, z: 0 }),
      line({ x: 4.25, y: 0, z: 0 }, { x: 10, y: 0, z: 0 }, { costMultiplier: 2 }),
    ],
    allowanceFeet: 10,
    startState: ground,
  });
  expect(plan.costFeet).toBe(10);
  expect(plan.distanceFeet).toBe(7.125);
  expect(plan.endpoint).toEqual({ x: 7.125, y: 0, z: 0 });
});

test('an unaffordable stair ascent stops on the previous supported tread, not in midair', () => {
  const nextTread = { kind: 'ground', mapId: 'map-main', surfaceId: 'step-2' };
  const plan = createPhysicalMovementPlan({
    segments: [
      line({ x: 0, y: 0, z: 0 }, { x: 2, y: 0, z: 0 }),
      line(
        { x: 2, y: 0, z: 0 },
        { x: 2, y: 0.5, z: 0 },
        {
          stopping: 'endpoint',
          stopState: nextTread,
        }
      ),
      line({ x: 2, y: 0.5, z: 0 }, { x: 4, y: 0.5, z: 0 }, { stopState: nextTread }),
    ],
    allowanceFeet: 2.2,
    startState: ground,
  });
  expect(plan.status).toBe('partial');
  expect(plan.endpoint).toEqual({ x: 2, y: 0, z: 0 });
  expect(plan.costFeet).toBe(2);
  expect(plan.remainingFeet).toBeCloseTo(0.2, 8);
  expect(plan.stopState).toEqual(ground);
});

test.each([0, 0.25])(
  'an unavailable safe start is a typed blocked result (allowance=%s)',
  (allowanceFeet) => {
    const plan = createPhysicalMovementPlan({
      segments: [line({ x: 0, y: 0, z: 0 }, { x: 0, y: 1, z: 0 }, { stopping: 'endpoint' })],
      allowanceFeet,
      startState: ground,
    });
    expect(plan.status).toBe('blocked');
    expect(plan.costFeet).toBe(0);
    expect(plan.distanceFeet).toBe(0);
    expect(plan.remainingFeet).toBe(allowanceFeet);
    expect(samplePhysicalMovement(plan, 0).world).toEqual({ x: 0, y: 0, z: 0 });
  }
);

test('sampled travel remains within the measured path and rejects invalid distances', () => {
  const plan = createPhysicalMovementPlan({
    segments: [line({ x: 1, y: 2, z: 3 }, { x: 11, y: 2, z: 3 })],
    allowanceFeet: 4.5,
    startState: ground,
  });
  expect(samplePhysicalMovement(plan, 2).world).toEqual({ x: 3, y: 2, z: 3 });
  expect(() => samplePhysicalMovement(plan, 4.5001)).toThrow(/distance/i);
  expect(() => samplePhysicalMovement(plan, NaN)).toThrow(/distance/i);
});

test('an ascent starts and ends safely but its intermediate animation is not a saved stop', () => {
  const nextTread = { kind: 'ground', mapId: 'map-main', surfaceId: 'step-2' };
  const plan = createPhysicalMovementPlan({
    segments: [
      line(
        { x: 0, y: 0, z: 0 },
        { x: 0, y: 1, z: 0 },
        {
          stopping: 'endpoint',
          stopState: nextTread,
        }
      ),
    ],
    allowanceFeet: 1,
    startState: ground,
  });
  expect(samplePhysicalMovement(plan, 0)).toMatchObject({ canStop: true, stopState: ground });
  expect(samplePhysicalMovement(plan, 0.5)).toMatchObject({ canStop: false, stopState: null });
  expect(samplePhysicalMovement(plan, 1)).toMatchObject({ canStop: true, stopState: nextTread });
});

test('planning retains immutable approved data without modifying its input', () => {
  const segments = [line({ x: 0, y: 0, z: 0 }, { x: 10, y: 0, z: 0 })];
  const before = JSON.parse(JSON.stringify(segments));
  const plan = createPhysicalMovementPlan({ segments, allowanceFeet: 5, startState: ground });
  expect(segments).toEqual(before);
  expect(Object.isFrozen(plan)).toBe(true);
  expect(Object.isFrozen(plan.segments)).toBe(true);
  expect(Object.isFrozen(plan.endpoint)).toBe(true);
  segments[0].to.x = 100;
  expect(plan.endpoint.x).toBe(5);
});

test.each([-1, Infinity, NaN])('invalid movement allowances are rejected (%s)', (allowanceFeet) => {
  expect(() =>
    createPhysicalMovementPlan({
      segments: [line({ x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 0 })],
      allowanceFeet,
      startState: ground,
    })
  ).toThrow(/allowance/i);
});

test('disconnected paths and invalid rule costs cannot produce an approved movement plan', () => {
  expect(() =>
    createPhysicalMovementPlan({
      segments: [
        line({ x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 0 }),
        line({ x: 2, y: 0, z: 0 }, { x: 3, y: 0, z: 0 }),
      ],
      allowanceFeet: 10,
      startState: ground,
    })
  ).toThrow(/continuous|connected/i);
  expect(() =>
    createPhysicalMovementPlan({
      segments: [line({ x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 0 }, { costMultiplier: 0 })],
      allowanceFeet: 10,
      startState: ground,
    })
  ).toThrow(/cost/i);
});
