import {
  createAutomaticInteriorPlan,
  createDungeonInteriorPlan,
} from '../../../src/campaigns/InteriorLayoutGeneration.js';
import { validateInteriorLayout } from '../../../src/campaigns/InteriorLayoutPlan.js';
import {
  interiorStairLayout,
  validateInteriorStairLayouts,
} from '../../../src/campaigns/InteriorStairGeometry.js';

const floors = [
  { id: 'ground', elevationFeet: 0, roomCount: 6 },
  { id: 'upper', elevationFeet: 12.5, roomCount: 3 },
  { id: 'lower', elevationFeet: -10, roomCount: 1 },
];

test('generates connected per-floor Dungeon rooms, explicit corridors and aligned stairs', () => {
  const input = { cols: 25, rows: 25, seed: 42, floors };
  const before = JSON.parse(JSON.stringify(input));
  const plan = createDungeonInteriorPlan(input);
  expect(validateInteriorLayout(plan)).toBe(plan);
  expect(() => validateInteriorStairLayouts(plan)).not.toThrow();
  expect(input).toEqual(before);
  expect(plan.floors.map(({ id }) => id)).toEqual(['lower', 'ground', 'upper']);
  for (const floor of floors) {
    const areas = plan.areas.filter(({ floorId }) => floorId === floor.id);
    expect(areas.filter(({ kind }) => kind === 'room')).toHaveLength(floor.roomCount);
    expect(areas.some(({ kind }) => kind === 'corridor')).toBe(true);
  }
  const stairs = plan.connections.filter(({ kind }) => kind === 'stairs');
  expect(stairs).toHaveLength(2);
  for (const { ends } of stairs) {
    const positions = ends.map((end) => {
      const area = plan.areas.find(({ id }) => id === end.areaId);
      return [area.xFeet + end.xFeet, area.zFeet + end.zFeet];
    });
    expect(positions[0]).toEqual(positions[1]);
  }
  expect(plan.connections.filter(({ kind }) => kind === 'outside')).toHaveLength(1);
  expect(createDungeonInteriorPlan(input)).toEqual(plan);
});

test('Dungeon plans remain connected and vary across seeds and room counts', () => {
  const signatures = new Set();
  for (let seed = 0; seed < 20; seed++) {
    const plan = createDungeonInteriorPlan({
      cols: 12,
      rows: 12,
      seed,
      floors: [{ id: 'main', elevationFeet: 0, roomCount: 1 + (seed % 6) }],
    });
    expect(() => validateInteriorLayout(plan)).not.toThrow();
    signatures.add(JSON.stringify(plan.areas));
  }
  expect(signatures.size).toBeGreaterThan(10);
});

test.each([
  ['dungeon', { cols: 12, rows: 12 }, { cols: 16, rows: 14 }],
  ['cavern', { cols: 5, rows: 5 }, { cols: 8, rows: 6 }],
])('automatic %s uses and retains individual floor dimensions', (biomeKey, lower, upper) => {
  const floors = [
    { id: 'lower', elevationFeet: 0, roomCount: 2, gridSize: lower },
    { id: 'upper', elevationFeet: 10, roomCount: 3, gridSize: upper },
  ];
  const input = {
    biomeKey,
    ...lower,
    seed: 42,
    connectorKind: 'ladder',
    floors,
  };
  const plan = createAutomaticInteriorPlan(input);
  expect(plan.floors.map(({ gridSize }) => gridSize)).toEqual([lower, upper]);
  for (const floor of floors) {
    const areas = plan.areas.filter(({ floorId }) => floorId === floor.id);
    expect(Math.max(...areas.map(({ xFeet, widthFeet }) => xFeet + widthFeet))).toBe(
      floor.gridSize.cols * 5
    );
    expect(Math.max(...areas.map(({ zFeet, depthFeet }) => zFeet + depthFeet))).toBe(
      floor.gridSize.rows * 5
    );
  }
  expect(createAutomaticInteriorPlan(input)).toEqual(plan);
});

test('automatic room counts use the selected size of each floor', () => {
  expect(() =>
    createAutomaticInteriorPlan({
      biomeKey: 'dungeon',
      cols: 25,
      rows: 25,
      seed: 1,
      floors: [{ id: 'floor', elevationFeet: 0, roomCount: 7, gridSize: { cols: 12, rows: 12 } }],
    })
  ).toThrow(/room/i);
});

test('rejects invalid room counts and grids rather than silently changing the requested plan', () => {
  expect(() =>
    createDungeonInteriorPlan({
      cols: 12,
      rows: 12,
      seed: 1,
      floors: [{ id: 'main', elevationFeet: 0, roomCount: 7 }],
    })
  ).toThrow(/room/i);
  expect(() =>
    createDungeonInteriorPlan({
      cols: 10,
      rows: 10,
      seed: 1,
      floors: [{ id: 'main', elevationFeet: 0, roomCount: 1 }],
    })
  ).toThrow(/grid|board/i);
  expect(() =>
    createDungeonInteriorPlan({
      cols: 12,
      rows: 12,
      seed: 1,
      floors: Array.from({ length: 65 }, (_, index) => ({
        id: `floor-${index}`,
        elevationFeet: index * 10,
        roomCount: 1,
      })),
    })
  ).toThrow(/area limit/i);
});

test('automatic cavern plans support small grids with a selected ladder', () => {
  const input = {
    biomeKey: 'cavern',
    cols: 5,
    rows: 5,
    seed: 42,
    connectorKind: 'ladder',
    floors: [
      { id: 'floor-1', elevationFeet: 0, roomCount: 1 },
      { id: 'floor-2', elevationFeet: 10, roomCount: 6 },
    ],
  };
  const plan = createAutomaticInteriorPlan(input);
  expect(validateInteriorLayout(plan)).toBe(plan);
  expect(plan.areas.filter(({ floorId }) => floorId === 'floor-1')).toHaveLength(1);
  expect(plan.areas.filter(({ floorId }) => floorId === 'floor-2')).toHaveLength(6);
  expect(plan.connections.some(({ kind }) => kind === 'door')).toBe(false);
  expect(plan.connections.some(({ kind }) => kind === 'ladder')).toBe(true);
  expect(createAutomaticInteriorPlan(input)).toEqual(plan);
  expect(createAutomaticInteriorPlan({ ...input, seed: 43 }).areas).not.toEqual(plan.areas);
  expect(() => createAutomaticInteriorPlan({ ...input, connectorKind: 'ramp' })).toThrow(
    /room|space/i
  );
  expect(() =>
    createAutomaticInteriorPlan({
      ...input,
      floors: [{ id: 'floor', elevationFeet: 0, roomCount: 26 }],
    })
  ).toThrow(/chamber/i);
});

test('automatic cavern ramps align their physical flights beneath the upper landing', () => {
  const plan = createAutomaticInteriorPlan({
    biomeKey: 'cavern',
    cols: 10,
    rows: 10,
    seed: 0,
    connectorKind: 'ramp',
    floors: [
      { id: 'lower', elevationFeet: 0, roomCount: 4 },
      { id: 'upper', elevationFeet: 10, roomCount: 4 },
    ],
  });
  const connection = plan.connections.find(({ kind }) => kind === 'ramp');
  const flight = interiorStairLayout(plan, connection);
  const lower = plan.areas.find(({ id }) => id === flight.lowerAreaId);
  const upper = plan.areas.find(({ id }) => id === flight.upperAreaId);
  expect(connection.downDirection).toMatch(/^(north|east|south|west)$/);
  expect({
    x: lower.xFeet + flight.lowerPath.at(-1).x,
    z: lower.zFeet + flight.lowerPath.at(-1).z,
  }).toEqual({
    x: upper.xFeet + flight.upperPath.at(-1).x,
    z: upper.zFeet + flight.upperPath.at(-1).z,
  });
});

test('seeded cavern partitions stay connected at small-grid capacity with ropes', () => {
  for (let seed = 0; seed < 30; seed++) {
    const counts = [1 + (seed % 25), 25 - (seed % 25), 1];
    const plan = createAutomaticInteriorPlan({
      biomeKey: 'fungalGrove',
      cols: 5,
      rows: 5,
      seed,
      connectorKind: 'rope',
      floors: counts.map((roomCount, index) => ({
        id: `floor-${index}`,
        elevationFeet: index * 10,
        roomCount,
      })),
    });
    expect(validateInteriorLayout(plan)).toBe(plan);
    for (const [index, count] of counts.entries())
      expect(plan.areas.filter(({ floorId }) => floorId === `floor-${index}`)).toHaveLength(count);
    expect(plan.connections.filter(({ kind }) => kind === 'rope')).toHaveLength(2);
  }
});
