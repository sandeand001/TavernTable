import { TerrainGeometry } from '../../../src/terrain/TerrainGeometry.js';
import { buildSurfaceRange, getSurfaceRoute } from '../../../src/terrain/SurfaceNavigation.js';

test.each([
  [false, 5, 5],
  [false, 5.1, 10],
  [true, 5, 10],
  [true, 5.1, 15],
])(
  'precise movement rounds the total cost up to five feet (prone=%s, distance=%s)',
  (prone, distance, cost) => {
    const geometry = new TerrainGeometry({
      widthFeet: 20,
      depthFeet: 10,
      getTerrainHeightFeet: () => 0,
    });
    const range = buildSurfaceRange({
      geometry,
      start: { gridX: 0, gridY: 0, heightFeet: 0 },
      speedFeet: 30,
      prone,
    });
    const route = getSurfaceRoute(range, 1, 0, {
      heightFeet: 0,
      nearFeet: { x: 2.5 + distance, y: 0, z: 2.5 },
    });
    expect(route.at(-1).cost).toBe(cost);
  }
);

test('an approach whose rounded cost exceeds the allowance is unreachable', () => {
  const geometry = new TerrainGeometry({
    widthFeet: 20,
    depthFeet: 10,
    getTerrainHeightFeet: () => 0,
  });
  const range = buildSurfaceRange({
    geometry,
    start: { gridX: 0, gridY: 0, heightFeet: 0 },
    speedFeet: 9,
  });
  expect(
    getSurfaceRoute(range, 1, 0, {
      heightFeet: 0,
      nearFeet: { x: 7.6, y: 0, z: 2.5 },
    })
  ).toBeNull();
});

test('redirected clearance movement can use the remainder of its already-paid five-foot block', () => {
  const geometry = new TerrainGeometry({
    widthFeet: 20,
    depthFeet: 10,
    getTerrainHeightFeet: () => 0,
  });
  const range = buildSurfaceRange({
    geometry,
    start: { gridX: 0, gridY: 0, heightFeet: 0 },
    speedFeet: 0,
    roundingOffsetFeet: 2,
  });
  const route = getSurfaceRoute(range, 0, 0, {
    heightFeet: 0,
    nearFeet: { x: 4, y: 0, z: 2.5 },
  });
  expect(route).not.toBeNull();
  expect(route.at(-1).cost).toBe(0);
});

test('a precise stop still respects creature occupancy', () => {
  const geometry = new TerrainGeometry({
    widthFeet: 20,
    depthFeet: 10,
    getTerrainHeightFeet: () => 0,
  });
  const range = buildSurfaceRange({
    geometry,
    start: { gridX: 0, gridY: 0, heightFeet: 0 },
    speedFeet: 30,
    isOccupied: (x, z) => x === 1 && z === 0,
  });
  expect(
    getSurfaceRoute(range, 1, 0, {
      heightFeet: 0,
      nearFeet: { x: 6, y: 0, z: 2.5 },
    })
  ).toBeNull();
});

test('surface navigation can reach a bridge deck via stairs and the ground beneath it separately', () => {
  const geometry = new TerrainGeometry({
    widthFeet: 50,
    depthFeet: 25,
    getTerrainHeightFeet: () => 0,
  });
  geometry.addSolid({
    id: 'bridge',
    layerId: 'bridge',
    bounds: { min: { x: 25, y: 8, z: 5 }, max: { x: 45, y: 9, z: 15 } },
  });
  for (let i = 0; i < 6; i++)
    geometry.addSolid({
      id: `step-${i}`,
      layerId: 'bridge',
      bounds: {
        min: { x: i * 5, y: 0, z: 5 },
        max: { x: (i + 1) * 5, y: (i + 1) * 1.5, z: 10 },
      },
    });
  const range = buildSurfaceRange({
    geometry,
    start: { gridX: 0, gridY: 0, heightFeet: 0 },
    speedFeet: 100,
  });
  const ground = getSurfaceRoute(range, 6, 2, { surfaceId: 'terrain' });
  const deck = getSurfaceRoute(range, 6, 2, { surfaceId: 'bridge' });
  expect(ground.at(-1)).toMatchObject({ heightFeet: 0, surfaceId: 'terrain' });
  expect(deck.at(-1)).toMatchObject({ heightFeet: 9, surfaceId: 'bridge' });
  expect(deck.some((cell) => cell.surfaceId.startsWith('step-'))).toBe(true);
  expect(ground.every((cell) => cell.heightFeet === 0)).toBe(true);
  expect(deck.at(-1).cost).toBe(deck.length * 5);
  expect(ground.at(-1).cost).toBe(ground.length * 5);
});

test('ordinary ledges still permit a deliberate drop when there is no stair route', () => {
  const geometry = new TerrainGeometry({
    widthFeet: 20,
    depthFeet: 10,
    getTerrainHeightFeet: () => 0,
  });
  geometry.addSolid({
    id: 'ledge',
    bounds: { min: { x: 0, y: 0, z: 0 }, max: { x: 5, y: 10, z: 10 } },
  });
  const range = buildSurfaceRange({
    geometry,
    start: { gridX: 0, gridY: 0, heightFeet: 10 },
    speedFeet: 30,
  });
  expect(getSurfaceRoute(range, 1, 0, { heightFeet: 0 })).not.toBeNull();
});
