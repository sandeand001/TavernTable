import {
  createDungeonAreaWalls,
  createExteriorCavernAreaWalls,
} from '../../../src/campaigns/InteriorDungeonWalls.js';
import { interiorAreaContains } from '../../../src/campaigns/InteriorAreaShape.js';
import { TerrainGeometry } from '../../../src/terrain/TerrainGeometry.js';

test('Dungeon room walls preserve multiple five-foot openings and their overhead lintels', () => {
  const plan = {
    version: 1,
    floors: [{ id: 'ground', elevationFeet: 0 }],
    areas: [
      { id: 'room', floorId: 'ground', xFeet: 0, zFeet: 0, widthFeet: 5, depthFeet: 15 },
      { id: 'north', floorId: 'ground', xFeet: 10, zFeet: 0, widthFeet: 5, depthFeet: 5 },
      { id: 'south', floorId: 'ground', xFeet: 10, zFeet: 10, widthFeet: 5, depthFeet: 5 },
    ],
    connections: [
      {
        id: 'north-door',
        kind: 'door',
        ends: [
          { areaId: 'room', side: 'east', offsetFeet: 0 },
          { areaId: 'north', side: 'west', offsetFeet: 0 },
        ],
      },
      {
        id: 'south-door',
        kind: 'door',
        ends: [
          { areaId: 'room', side: 'east', offsetFeet: 10 },
          { areaId: 'south', side: 'west', offsetFeet: 0 },
        ],
      },
    ],
  };
  const geometry = new TerrainGeometry({
    widthFeet: 5,
    depthFeet: 15,
    getTerrainHeightFeet: () => 0,
  });

  geometry.load(createDungeonAreaWalls(plan, 'room'));
  const solid = (x, z, y) =>
    geometry.getSolidSpansAt(x, z).some((span) => span.bottom < y && span.top > y);
  expect(solid(4.5, 2.5, 4)).toBe(false);
  expect(solid(4.5, 7.5, 4)).toBe(true);
  expect(solid(4.5, 12.5, 4)).toBe(false);
  expect(solid(4.5, 2.5, 9)).toBe(true);
  expect(solid(2.5, 0.5, 4)).toBe(true);
  expect(solid(4.5, 0.5, 4)).toBe(false);
  expect(() => createDungeonAreaWalls(plan, 'missing')).toThrow(/room/i);
});

test('exterior cavern rock is physically outside the drawn room and leaves its entrance open', () => {
  const area = {
    id: 'room',
    floorId: 'ground',
    xFeet: 0,
    zFeet: 0,
    widthFeet: 30,
    depthFeet: 30,
    shape: {
      parts: [
        { kind: 'rectangle', xFeet: 0, zFeet: 0, widthFeet: 30, depthFeet: 15 },
        { kind: 'rectangle', xFeet: 0, zFeet: 15, widthFeet: 15, depthFeet: 15 },
      ],
    },
  };
  const plan = {
    version: 1,
    floors: [{ id: 'ground', elevationFeet: 0 }],
    areas: [area],
    connections: [
      { id: 'exit', kind: 'outside', ends: [{ areaId: 'room', side: 'north', offsetFeet: 10 }] },
    ],
  };
  const floor = -12;
  const geometry = new TerrainGeometry({
    widthFeet: 40,
    depthFeet: 40,
    getTerrainHeightFeet: () => floor,
  });
  geometry.load(
    createExteriorCavernAreaWalls(plan, area.id, { biomeKey: 'cavern', floorFeet: floor })
  );
  const solid = (x, z, y = floor + 5) =>
    geometry.getSolidSpansAt(x, z).some((span) => span.bottom < y && span.top > y);
  for (let z = 2.5; z < area.depthFeet; z += 5)
    for (let x = 2.5; x < area.widthFeet; x += 5)
      if (interiorAreaContains(area, x, z)) expect(solid(x + 5, z + 5)).toBe(false);
  expect(solid(2.5, 12.5)).toBe(true);
  expect(solid(7.5, 2.5)).toBe(true);
  expect(solid(17.5, 2.5)).toBe(false);
  expect(solid(17.5, 2.5, floor + 9)).toBe(true);
  expect(solid(32.5, 32.5)).toBe(false);
  const wallTops = [7.5, 12.5, 17.5, 22.5, 27.5, 32.5].map((z) =>
    Math.max(...geometry.getSolidSpansAt(2.5, z).map((span) => span.top))
  );
  expect(new Set(wallTops).size).toBeGreaterThan(1);
  for (const z of [10, 15, 20, 25, 30]) {
    const height = (position) =>
      Math.max(...geometry.getSolidSpansAt(2.5, position).map((span) => span.top));
    expect(Math.abs(height(z - 0.001) - height(z + 0.001))).toBeLessThan(0.05);
  }
  const legacy = new TerrainGeometry({
    widthFeet: 40,
    depthFeet: 40,
    getTerrainHeightFeet: () => floor,
  });
  legacy.load(
    createExteriorCavernAreaWalls(plan, area.id, {
      biomeKey: 'cavern',
      floorFeet: floor,
      recipeVersion: 12,
    })
  );
  const previousStep = [10, 15, 20, 25, 30].some((z) => {
    const height = (position) =>
      Math.max(...legacy.getSolidSpansAt(2.5, position).map((span) => span.top));
    return Math.abs(height(z - 0.001) - height(z + 0.001)) > 1;
  });
  expect(previousStep).toBe(true);
});

test('exterior cavern rock keeps circular floors clear and preserves a narrow ring void', () => {
  const floor = -12;
  const circle = {
    id: 'circle',
    floorId: 'ground',
    xFeet: 0,
    zFeet: 0,
    widthFeet: 25,
    depthFeet: 25,
    shape: {
      parts: [{ kind: 'circle', xFeet: 0, zFeet: 0, widthFeet: 25, depthFeet: 25 }],
    },
  };
  const ring = {
    id: 'ring',
    floorId: 'ground',
    xFeet: 0,
    zFeet: 0,
    widthFeet: 15,
    depthFeet: 15,
    shape: {
      parts: [
        { kind: 'rectangle', xFeet: 0, zFeet: 0, widthFeet: 15, depthFeet: 5 },
        { kind: 'rectangle', xFeet: 10, zFeet: 5, widthFeet: 5, depthFeet: 5 },
        { kind: 'rectangle', xFeet: 0, zFeet: 10, widthFeet: 15, depthFeet: 5 },
        { kind: 'rectangle', xFeet: 0, zFeet: 5, widthFeet: 5, depthFeet: 5 },
      ],
    },
  };
  const make = (area, offsetFeet) => {
    const plan = {
      version: 1,
      floors: [{ id: 'ground', elevationFeet: 0 }],
      areas: [area],
      connections: [
        { id: 'exit', kind: 'outside', ends: [{ areaId: area.id, side: 'north', offsetFeet }] },
      ],
    };
    const geometry = new TerrainGeometry({
      widthFeet: area.widthFeet + 10,
      depthFeet: area.depthFeet + 10,
      getTerrainHeightFeet: () => floor,
    });
    geometry.load(
      createExteriorCavernAreaWalls(plan, area.id, { biomeKey: 'cavern', floorFeet: floor })
    );
    return (x, z) =>
      geometry
        .getSolidSpansAt(x, z)
        .some((span) => span.bottom < floor + 5 && span.top > floor + 5);
  };
  const circleSolid = make(circle, 10);
  expect(circleSolid(17.5 + 12.4, 17.5)).toBe(false);
  expect(circleSolid(17.5 + 15, 17.5)).toBe(true);
  expect(make(ring, 5)(12.5, 12.5)).toBe(false);
});

test('exterior cavern rock keeps every part of an irregular enclosed gap open', () => {
  const area = {
    id: 'irregular-ring',
    floorId: 'ground',
    xFeet: 0,
    zFeet: 0,
    widthFeet: 20,
    depthFeet: 20,
    shape: {
      parts: [
        { kind: 'rectangle', xFeet: 0, zFeet: 0, widthFeet: 20, depthFeet: 5 },
        { kind: 'rectangle', xFeet: 0, zFeet: 5, widthFeet: 5, depthFeet: 10 },
        { kind: 'rectangle', xFeet: 15, zFeet: 5, widthFeet: 5, depthFeet: 10 },
        { kind: 'rectangle', xFeet: 0, zFeet: 15, widthFeet: 20, depthFeet: 5 },
        { kind: 'rectangle', xFeet: 10, zFeet: 10, widthFeet: 5, depthFeet: 5 },
      ],
    },
  };
  const plan = {
    version: 1,
    floors: [{ id: 'ground', elevationFeet: 0 }],
    areas: [area],
    connections: [
      { id: 'exit', kind: 'outside', ends: [{ areaId: area.id, side: 'north', offsetFeet: 5 }] },
    ],
  };
  const geometry = new TerrainGeometry({
    widthFeet: 30,
    depthFeet: 30,
    getTerrainHeightFeet: () => -12,
  });
  geometry.load(
    createExteriorCavernAreaWalls(plan, area.id, { biomeKey: 'cavern', floorFeet: -12 })
  );
  for (const [x, z] of [
    [7.5, 7.5],
    [12.5, 7.5],
    [7.5, 12.5],
    [10, 7.5],
    [7.5, 10],
  ])
    expect(
      geometry.getSolidSpansAt(x + 5, z + 5).some((span) => span.bottom < -7 && span.top > -7)
    ).toBe(false);
});

test('a large irregular enclosed gap fits within the geometry budget', () => {
  const area = {
    id: 'large-ring',
    floorId: 'ground',
    xFeet: 0,
    zFeet: 0,
    widthFeet: 500,
    depthFeet: 500,
    shape: {
      parts: [
        { kind: 'rectangle', xFeet: 0, zFeet: 0, widthFeet: 500, depthFeet: 5 },
        { kind: 'rectangle', xFeet: 0, zFeet: 5, widthFeet: 5, depthFeet: 490 },
        { kind: 'rectangle', xFeet: 495, zFeet: 5, widthFeet: 5, depthFeet: 490 },
        { kind: 'rectangle', xFeet: 0, zFeet: 495, widthFeet: 500, depthFeet: 5 },
        { kind: 'rectangle', xFeet: 5, zFeet: 5, widthFeet: 10, depthFeet: 10 },
      ],
    },
  };
  const plan = {
    version: 1,
    floors: [{ id: 'ground', elevationFeet: 0 }],
    areas: [area],
    connections: [
      { id: 'exit', kind: 'outside', ends: [{ areaId: area.id, side: 'north', offsetFeet: 20 }] },
    ],
  };
  const geometry = new TerrainGeometry({
    widthFeet: 510,
    depthFeet: 510,
    getTerrainHeightFeet: () => -12,
  });
  expect(() =>
    geometry.load(
      createExteriorCavernAreaWalls(plan, area.id, { biomeKey: 'cavern', floorFeet: -12 })
    )
  ).not.toThrow();
  expect(geometry.getSolidSpansAt(255, 255).some((span) => span.bottom < -7 && span.top > -7)).toBe(
    false
  );
});

test('a large connected comb-shaped cavern fits within the geometry budget', () => {
  const area = {
    id: 'comb',
    floorId: 'ground',
    xFeet: 0,
    zFeet: 0,
    widthFeet: 300,
    depthFeet: 300,
    shape: {
      parts: [
        { kind: 'rectangle', xFeet: 0, zFeet: 0, widthFeet: 300, depthFeet: 5 },
        ...Array.from({ length: 30 }, (_, index) => ({
          kind: 'rectangle',
          xFeet: index * 10,
          zFeet: 5,
          widthFeet: 5,
          depthFeet: 295,
        })),
        { kind: 'rectangle', xFeet: 295, zFeet: 5, widthFeet: 5, depthFeet: 295 },
      ],
    },
  };
  const plan = {
    version: 1,
    floors: [{ id: 'ground', elevationFeet: 0 }],
    areas: [area],
    connections: [
      { id: 'exit', kind: 'outside', ends: [{ areaId: area.id, side: 'north', offsetFeet: 10 }] },
    ],
  };
  const geometry = new TerrainGeometry({
    widthFeet: 310,
    depthFeet: 310,
    getTerrainHeightFeet: () => -12,
  });
  expect(() =>
    geometry.load(
      createExteriorCavernAreaWalls(plan, area.id, { biomeKey: 'cavern', seed: 42, floorFeet: -12 })
    )
  ).not.toThrow();
  expect(geometry.getSolidCells().some((cell) => cell.materialRole === 'rock')).toBe(true);
});

test.each(['rectangle', 'circle'])(
  'exterior cavern rock does not occupy a neighboring %s room',
  (kind) => {
    const neighbor =
      kind === 'circle'
        ? {
            id: 'second',
            floorId: 'ground',
            xFeet: 30,
            zFeet: 10,
            widthFeet: 25,
            depthFeet: 25,
            shape: {
              parts: [{ kind: 'circle', xFeet: 0, zFeet: 0, widthFeet: 25, depthFeet: 25 }],
            },
          }
        : { id: 'second', floorId: 'ground', xFeet: 30, zFeet: 15, widthFeet: 10, depthFeet: 10 };
    const plan = {
      version: 1,
      floors: [{ id: 'ground', elevationFeet: 0 }],
      areas: [
        {
          id: 'first',
          floorId: 'ground',
          xFeet: 0,
          zFeet: 0,
          widthFeet: 30,
          depthFeet: 30,
          shape: {
            parts: [
              { kind: 'rectangle', xFeet: 0, zFeet: 0, widthFeet: 30, depthFeet: 15 },
              { kind: 'rectangle', xFeet: 0, zFeet: 15, widthFeet: 15, depthFeet: 15 },
            ],
          },
        },
        neighbor,
      ],
      connections: [
        {
          id: 'passage',
          kind: 'passage',
          ends: [
            { areaId: 'first', side: 'east', offsetFeet: 10 },
            { areaId: 'second', side: 'west', offsetFeet: kind === 'circle' ? 10 : 0 },
          ],
        },
      ],
    };
    const floor = -12;
    const geometry = new TerrainGeometry({
      widthFeet: 40,
      depthFeet: 40,
      getTerrainHeightFeet: () => floor,
    });
    geometry.load(
      createExteriorCavernAreaWalls(plan, 'first', { biomeKey: 'cavern', floorFeet: floor })
    );
    expect(
      geometry
        .getSolidSpansAt(37.5, 22.5)
        .some((span) => span.bottom < floor + 5 && span.top > floor + 5)
    ).toBe(false);
  }
);
