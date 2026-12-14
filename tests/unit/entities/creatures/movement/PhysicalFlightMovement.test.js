import { TerrainGeometry } from '../../../../../src/terrain/TerrainGeometry.js';
import { navigationGeometry } from '../../../../../src/entities/creatures/movement/surfaceGeometry.js';
import {
  physicalFlightRoute,
  planPhysicalFlightMovement,
} from '../../../../../src/entities/creatures/movement/physicalFlightMovement.js';
import { samplePhysicalMovement } from '../../../../../src/entities/creatures/physicalMovementPath.js';
import { PhysicalRouteUnavailableError } from '../../../../../src/entities/creatures/movement/physicalSurfaceMovement.js';
import { createDifficultTerrainContext } from '../../../../../src/terrain/DifficultTerrain.js';

function fixture() {
  const terrain = new TerrainGeometry({
    widthFeet: 100,
    depthFeet: 100,
    getTerrainHeightFeet: () => 0,
  });
  return {
    terrain,
    geometry: navigationGeometry({
      spatial: { tileWorldSize: 1 },
      terrainEngine: { geometry: terrain },
    }),
  };
}

test.each([
  { x: 0.9, y: 10, z: 10 },
  { x: 99.1, y: 10, z: 10 },
  { x: 10, y: 10, z: 0.9 },
  { x: 10, y: 10, z: 99.1 },
])('physical flight cannot put its body beyond the map at %p', (goal) => {
  expect(() =>
    planPhysicalFlightMovement({
      geometry: fixture().geometry,
      start: { x: 10, y: 10, z: 10 },
      goal,
      allowanceFeet: 100,
      mapId: 'map-main',
      bodyHeightFeet: 10,
      bodyRadiusFeet: 1,
    })
  ).toThrow(PhysicalRouteUnavailableError);
});

test('flight prices aerial terrain and squeezing once, including an exact affordable stop', () => {
  const { geometry } = fixture();
  const movementTerrain = createDifficultTerrainContext({
    widthFeet: 100,
    depthFeet: 100,
    forceDifficult: true,
  });
  const flight = { ...geometry, movementTerrain };
  const options = {
    geometry: flight,
    start: { x: 10, y: 10, z: 10 },
    goal: { x: 15, y: 10, z: 10 },
    mapId: 'map-main',
    costMultiplier: 2,
  };
  const funded = planPhysicalFlightMovement({ ...options, allowanceFeet: 15 });
  expect(funded.status).toBe('complete');
  expect(funded.costFeet).toBeCloseTo(15, 8);
  const clipped = planPhysicalFlightMovement({ ...options, allowanceFeet: 14.5 });
  expect(clipped.status).toBe('partial');
  expect(clipped.costFeet).toBeCloseTo(14.5, 8);
  expect(clipped.endpoint.x).toBeCloseTo(10 + 14.5 / 3, 8);
});

test('physical flight measures and clips the complete three-dimensional line', () => {
  const { geometry } = fixture();
  const options = {
    geometry,
    start: { x: 10, y: 10, z: 10 },
    goal: { x: 22, y: 15, z: 10 },
    mapId: 'map-main',
  };
  const complete = planPhysicalFlightMovement({ ...options, allowanceFeet: 13 });
  expect(complete.status).toBe('complete');
  expect(complete.distanceFeet).toBeCloseTo(13, 9);
  const partial = planPhysicalFlightMovement({ ...options, allowanceFeet: 6.5 });
  expect(partial.status).toBe('partial');
  expect(partial.costFeet).toBeCloseTo(6.5, 8);
  expect(partial.endpoint.x).toBeCloseTo(16, 8);
  expect(partial.endpoint.y).toBeCloseTo(12.5, 8);
  const points = physicalFlightRoute(partial, 5);
  expect(points.at(-1).cost).toBeCloseTo(partial.costFeet, 8);
  expect(points.at(-1).world.y * 5).toBeCloseTo(partial.endpoint.y, 8);
});

test('physical flight routes around solid geometry without charging a cheaper straight chord', () => {
  const { terrain, geometry } = fixture();
  terrain.addSolid({
    id: 'wall',
    bounds: { min: { x: 25, y: 0, z: 20 }, max: { x: 30, y: 25, z: 30 } },
  });
  const plan = planPhysicalFlightMovement({
    geometry,
    start: { x: 15, y: 10, z: 25 },
    goal: { x: 40, y: 10, z: 25 },
    allowanceFeet: 40,
    mapId: 'map-main',
  });
  expect(plan.status).toBe('complete');
  expect(plan.costFeet).toBeGreaterThan(25);
  for (let distance = 0; distance <= plan.distanceFeet; distance += 0.1) {
    const point = samplePhysicalMovement(plan, distance).world;
    expect(
      geometry.isSpaceClear({
        min: { x: point.x - 0.5, y: point.y, z: point.z - 0.5 },
        max: { x: point.x + 0.5, y: point.y + 5, z: point.z + 0.5 },
      })
    ).toBe(true);
  }
});

test('an altitude-aligned flight charges its actual ascent and horizontal legs', () => {
  const { terrain, geometry } = fixture();
  terrain.addSolid({
    id: 'tall-wall',
    bounds: { min: { x: 20, y: 0, z: 0 }, max: { x: 25, y: 25, z: 100 } },
  });
  const plan = planPhysicalFlightMovement({
    geometry,
    start: { x: 10, y: 10, z: 50 },
    goal: { x: 40, y: 30, z: 50 },
    allowanceFeet: 60,
    mapId: 'map-main',
  });
  expect(plan.status).toBe('complete');
  expect(plan.costFeet).toBeCloseTo(50, 8);
  expect(plan.segments[0].to).toEqual({ x: 10, y: 30, z: 50 });
});
