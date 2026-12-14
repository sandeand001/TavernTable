import { TerrainGeometry } from '../../../../../src/terrain/TerrainGeometry.js';
import {
  createMediumMovementContext,
  createPhysicalMediumRange,
  planPhysicalMediumMovement,
  planMediumTransition,
} from '../../../../../src/entities/creatures/movement/physicalMediumMovement.js';
import { createPhysicalMovementArea } from '../../../../../src/entities/creatures/movement/physicalMovementArea.js';
import {
  physicalAreaSnapshot,
  createPhysicalAreaContext,
} from '../../../../../src/entities/creatures/movement/physicalAreaContext.js';

const budget = (allowanceFeet, specialAllowanceFeet = 0) => ({
  allowanceFeet,
  groundAllowanceFeet: allowanceFeet,
  specialAllowanceFeet,
});
function fixture(
  mode,
  { minY = mode === 'swim' ? 0 : -10, maxY = mode === 'swim' ? 20 : 0, volumes = [] } = {}
) {
  const geometry = new TerrainGeometry({
    widthFeet: 25,
    depthFeet: 25,
    getTerrainHeightFeet: () => 0,
  });
  geometry.load({ version: 1, volumes });
  const saved = {
    geometry: geometry.save(),
    heights: Array.from({ length: 5 }, () => Array(5).fill(0)),
    movementMedia: {
      version: 1,
      regions: [
        {
          id: 'medium',
          kind: mode === 'swim' ? 'water' : 'diggable',
          bounds: { min: { x: 0, y: minY, z: 0 }, max: { x: 25, y: maxY, z: 25 } },
        },
      ],
    },
  };
  const token = {
    type: 'mannequin',
    world: { x: 1, y: mode === 'swim' ? 1 : -0.6, z: 1 },
    movementSettings: { speed: 30, mode: 'walk', type: 'default' },
  };
  const gm = {
    cols: 5,
    rows: 5,
    spatial: { tileWorldSize: 1, elevationUnit: 0.3 },
    placedTokens: [token],
    terrainEngine: { geometry, save: () => saved },
  };
  return { context: createMediumMovementContext(gm, token, mode), geometry, token };
}

test('swimming uses walking fallback and the best legal dedicated allowance on one ledger', () => {
  const { context } = fixture('swim');
  const start = { x: 5, y: 5, z: 5 },
    goal = { x: 13, y: 5, z: 5 };
  const fallback = planPhysicalMediumMovement({ context, start, goal, budget: budget(16) });
  expect(fallback.status).toBe('complete');
  expect(fallback.costFeet).toBeCloseTo(16, 8);
  const mixed = planPhysicalMediumMovement({ context, start, goal, budget: budget(12, 4) });
  expect(mixed.status).toBe('complete');
  expect(mixed.costFeet).toBeCloseTo(12, 8);
  const partial = planPhysicalMediumMovement({ context, start, goal, budget: budget(11.5, 4) });
  expect(partial.status).toBe('partial');
  expect(partial.endpoint.x).toBeCloseTo(12.75, 8);
  expect(partial.costFeet).toBeCloseTo(11.5, 8);
});

test('underwater vertical movement has real three-dimensional cost and cannot become flight', () => {
  const { context } = fixture('swim');
  const plan = planPhysicalMediumMovement({
    context,
    start: { x: 5, y: 5, z: 5 },
    goal: { x: 5, y: 2, z: 5 },
    budget: budget(6),
  });

  expect(plan.costFeet).toBeCloseTo(6, 8);
  expect(plan.stopState.kind).toBe('swim');
  expect(() =>
    planPhysicalMediumMovement({
      context,
      start: plan.endpoint,
      goal: { x: 5, y: 20, z: 5 },
      budget: budget(30),
    })
  ).toThrow(/inside/);
});

test('the native and worker swimming outline use the exact mixed-speed affordability boundary', () => {
  const { context, token } = fixture('swim');
  const start = { x: 5, y: 5, z: 5 },
    allowances = budget(12, 4);
  const range = createPhysicalMediumRange(context, start, allowances);
  const consume = (generator) => {
    let next = generator.next();
    while (!next.done) next = generator.next();
    return next.value;
  };
  const area = consume(createPhysicalMovementArea(range, { mapId: 'map-main' }));
  expect(area.length).toBeGreaterThan(0);
  expect(
    Math.abs(Math.max(...area.filter((_value, index) => index % 3 === 0)) - 13)
  ).toBeLessThanOrEqual(0.01);
  const snapshot = physicalAreaSnapshot(context.gm, token);
  const worker = consume(
    createPhysicalAreaContext(snapshot).outline({
      start,
      allowanceFeet: 12,
      mediumBudget: allowances,
      travelMode: 'swim',
      appearanceType: 'mannequin',
      creatureSize: 'medium',
      occupied: [],
      prone: false,
      movementPolicy: range.movementPolicy,
    })
  );
  expect(worker).toEqual(area);
});

test('burrowing cannot pass an authored hard barrier or carve away its geometry', () => {
  const volumes = [
    {
      id: 'rock',
      operation: 'add',
      bounds: { min: { x: 8, y: -10, z: 0 }, max: { x: 12, y: 0, z: 25 } },
    },
  ];
  const { context, geometry } = fixture('burrow', { volumes });
  const before = geometry.save();
  expect(() =>
    planPhysicalMediumMovement({
      context,
      start: { x: 5, y: -3, z: 5 },
      goal: { x: 15, y: -3, z: 5 },
      budget: budget(30, 30),
    })
  ).toThrow(/safe route/);
  expect(geometry.save()).toEqual(before);
});

test('a burrow route can pass beneath a hard obstacle only within enough actual soft earth', () => {
  const volumes = [
    {
      id: 'rock',
      operation: 'add',
      bounds: { min: { x: 8, y: -7, z: 0 }, max: { x: 12, y: 0, z: 25 } },
    },
  ];
  const { context } = fixture('burrow', { volumes });
  const plan = planPhysicalMediumMovement({
    context,
    start: { x: 5, y: -3, z: 5 },
    goal: { x: 15, y: -3, z: 5 },
    budget: budget(30, 30),
  });
  expect(plan.status).toBe('complete');
  expect(plan.segments.some(({ to }) => to.y < -8.6)).toBe(true);
  expect(plan.costFeet).toBeGreaterThan(10);
});

test('burrow entry and exit are paid vertical travel without changing the requested ground anchor', () => {
  const { context, token } = fixture('burrow');
  const original = { ...token.world };
  const entry = planMediumTransition({
    context,
    start: { x: 5, y: 0, z: 5 },
    budget: budget(10, 10),
  });
  expect(entry.endpoint.y).toBeCloseTo(-context.body.height, 6);
  expect(entry.costFeet).toBeCloseTo(context.body.height, 6);
  const exit = planMediumTransition({
    context,
    start: entry.endpoint,
    budget: budget(10, 10),
    exiting: true,
  });
  expect(exit.endpoint).toEqual({ x: 5, y: 0, z: 5 });
  expect(exit.costFeet).toBeCloseTo(entry.costFeet, 6);
  expect(token.world).toEqual(original);
  expect(() =>
    planMediumTransition({ context, start: { x: 5, y: 0, z: 5 }, budget: budget(1, 1) })
  ).toThrow(/affordable|remaining/);
});

test('a buried marker cannot authorize burrowing through unmarked earth above it', () => {
  const { context } = fixture('burrow', { maxY: -5 });
  expect(() =>
    planMediumTransition({ context, start: { x: 5, y: 0, z: 5 }, budget: budget(20, 20) })
  ).toThrow(/marked soft earth/);
});
