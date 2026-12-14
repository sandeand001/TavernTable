import { Box3, Matrix4, Quaternion, Vector3 } from 'three';
import { TerrainGeometry } from '../../../src/terrain/TerrainGeometry.js';
import { buildSurfaceRange, getSurfaceRoute } from '../../../src/terrain/SurfaceNavigation.js';
import {
  furnitureTraversal,
  placedFurniture,
} from '../../../src/entities/creatures/FurnitureNavigation.js';

test.each([0, Math.PI / 2, -0.83])(
  'furniture navigation bounds match rendered Float32 transforms (rotation=%s)',
  (angle) => {
    const model = {
      modelKey: 'hearthfold-inn-bunk-bed',
      supportMinY: -0.18,
      bounds: { min: { x: -0.7, y: -0.25, z: -0.3 }, max: { x: 0.6, y: 1.5, z: 0.8 } },
    };
    const scale = { x: 0.83, y: 1.75, z: 1.33 };
    const [target] = placedFurniture({
      grid: { tileWorldSize: 1.75 },
      terrain: {
        heights: [[1.25]],
        worldElevationUnit: 0.3,
        sceneryVisibility: { models: [model] },
        placeables: [
          {
            modelKey: model.modelKey,
            gridX: 0,
            gridY: 0,
            gridOffsetX: 0.13,
            gridOffsetY: -0.22,
            heightOffset: 0.08,
            angleRadians: angle,
            persistedScale: scale,
          },
        ],
      },
    });
    const matrix = new Matrix4().compose(
      new Vector3(target.floor.x, target.floor.y - model.supportMinY * scale.y, target.floor.z),
      new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), angle),
      new Vector3(scale.x, scale.y, scale.z)
    );
    matrix.fromArray(new Float32Array(matrix.elements));
    const rendered = new Box3(
      new Vector3(model.bounds.min.x, model.bounds.min.y, model.bounds.min.z),
      new Vector3(model.bounds.max.x, model.bounds.max.y, model.bounds.max.z)
    ).applyMatrix4(matrix);
    expect(target.bounds).toEqual({ min: { ...rendered.min }, max: { ...rendered.max } });
  }
);

test('physical navigation prices a diagonal by its real length without changing legacy defaults', () => {
  const geometry = new TerrainGeometry({
    widthFeet: 30,
    depthFeet: 30,
    getTerrainHeightFeet: () => 0,
  });
  const options = { geometry, start: { gridX: 1, gridY: 1, heightFeet: 0 }, speedFeet: 30 };
  const physical = buildSurfaceRange({ ...options, distanceMetric: 'physical' });
  const legacy = buildSurfaceRange(options);
  expect(getSurfaceRoute(physical, 2, 2).at(-1).cost).toBeCloseTo(Math.hypot(5, 5), 8);
  expect(getSurfaceRoute(legacy, 2, 2).at(-1).cost).toBe(5);
});

test('physical navigation retains a fractional allowance smaller than one grid square', () => {
  const geometry = new TerrainGeometry({
    widthFeet: 30,
    depthFeet: 30,
    getTerrainHeightFeet: () => 0,
  });
  const range = buildSurfaceRange({
    geometry,
    start: { gridX: 1, gridY: 1, heightFeet: 0 },
    speedFeet: 4.5,
    distanceMetric: 'physical',
  });
  const route = getSurfaceRoute(range, 2, 1, { nearFeet: { x: 11.75, y: 0, z: 7.5 } });
  expect(route).not.toBeNull();
  expect(route.at(-1).cost).toBe(4.25);
  expect(getSurfaceRoute(range, 2, 1, { nearFeet: { x: 12.1, y: 0, z: 7.5 } })).toBeNull();
});

test('a physical destination is connected at its exact point without an artificial grid bend', () => {
  const geometry = new TerrainGeometry({
    widthFeet: 100,
    depthFeet: 100,
    getTerrainHeightFeet: () => 0,
  });
  const start = { gridX: 4, gridY: 4, heightFeet: 0, xFeet: 20.9, zFeet: 23.3 };
  const goal = { x: 50.9, y: 0, z: 36.41 };
  const range = buildSurfaceRange({
    geometry,
    start,
    speedFeet: 100,
    distanceMetric: 'physical',
    goal,
  });
  const route = getSurfaceRoute(range, 10, 7, { nearFeet: goal });
  expect(route).not.toBeNull();
  expect(route.at(-1)).toMatchObject({ xFeet: goal.x, zFeet: goal.z });
  expect(route.at(-1).cost).toBeCloseTo(Math.hypot(30, 13.11), 8);
  for (const point of route) {
    const x = point.xFeet ?? (point.gridX + 0.5) * 5;
    const z = point.zFeet ?? (point.gridY + 0.5) * 5;
    expect(z - start.zFeet).toBeCloseTo(((x - start.xFeet) * 13.11) / 30, 8);
  }
});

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

test.each([
  ['not-a-surface', 0, 0],
  ['terrain', 1, 1],
])('a precise stop cannot substitute another floor for %s', (surfaceId, gridY, heightFeet) => {
  const geometry = new TerrainGeometry({
    widthFeet: 20,
    depthFeet: 10,
    getTerrainHeightFeet: () => 0,
  });
  geometry.addSolid({
    id: 'platform',
    bounds: { min: { x: 0, y: 0, z: 5 }, max: { x: 20, y: 1, z: 10 } },
  });
  const range = buildSurfaceRange({
    geometry,
    start: { gridX: 0, gridY: 0, heightFeet: 0 },
    speedFeet: 30,
  });
  expect(
    getSurfaceRoute(range, 1, gridY, {
      surfaceId,
      heightFeet,
      nearFeet: { x: 7.5, y: heightFeet, z: (gridY + 0.5) * 5 },
    })
  ).toBeNull();
});

test.each([
  [1, true],
  [2, false],
  [2, true],
])(
  'walking refinement and smoothing respect furniture gates (goal=%s, precise=%s)',
  (gridX, precise) => {
    const geometry = new TerrainGeometry({
      widthFeet: 20,
      depthFeet: 10,
      getTerrainHeightFeet: () => 0,
    });
    const canTraverse = furnitureTraversal(
      [{ kind: 'sit', floor: { x: 1.5, y: 0, z: 0.5 }, heading: 0 }],
      {
        start: { gridX: 0, gridY: 0, world: { x: 0.5, y: 0, z: 0.5 } },
        tileWorldSize: 1,
      }
    );
    const range = buildSurfaceRange({
      geometry,
      start: { gridX: 0, gridY: 0, heightFeet: 0 },
      speedFeet: 30,
      canTraverse,
    });
    const route = getSurfaceRoute(range, gridX, 0, {
      heightFeet: 0,
      ...(precise ? { nearFeet: { x: (gridX + 0.5) * 5, y: 0, z: 2.5 } } : {}),
    });
    expect(route).not.toBeNull();
    let previous = range.start;
    for (const point of route) {
      expect(canTraverse(previous, point)).toBe(true);
      previous = point;
    }
    expect(route.at(-1).cost).toBe(10);
    if (gridX === 2)
      expect(route.some((point) => point.gridX === 1 && point.gridY === 0)).toBe(false);
  }
);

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

test.each(['grid', 'physical'])(
  '%s stair movement descends through treads without offering a fall off their exposed edges',
  (distanceMetric) => {
    const geometry = new TerrainGeometry({
      widthFeet: 40,
      depthFeet: 15,
      getTerrainHeightFeet: () => 0,
    });
    for (let index = 0; index < 6; index++)
      geometry.addSolid({
        id: `step-${index}`,
        layerId: 'stairs',
        bounds: {
          min: { x: index * 5, y: 0, z: 5 },
          max: { x: (index + 1) * 5, y: (index + 1) * 1.5, z: 10 },
        },
      });
    const range = buildSurfaceRange({
      geometry,
      start: { gridX: 5, gridY: 1, heightFeet: 9 },
      speedFeet: 100,
      distanceMetric,
    });
    expect(getSurfaceRoute(range, 0, 0, { heightFeet: 0 })).not.toBeNull();
    for (const [key, point] of range.tiles) {
      const previous = range.tiles.get(range.previous.get(key));
      if (previous) expect(previous.heightFeet - point.heightFeet).toBeLessThanOrEqual(2.5);
    }
  }
);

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
