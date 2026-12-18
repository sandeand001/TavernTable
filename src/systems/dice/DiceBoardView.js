import { getBoardMetrics, createGroundSampler } from './DiceState.js';
import { clipDicePolygon, diceBoardPolygon, diceGroundAt, diceRegion } from './DiceBoard.js';

export function readDiceBoard(manager) {
  const metrics = getBoardMetrics(manager);
  const sample = createGroundSampler(manager, metrics, 0);
  const { rows, cols, tileSize } = metrics;
  const groundHeights = Array.from({ length: rows }, (_, z) =>
    Array.from({ length: cols }, (_, x) => sample((x + 0.5) * tileSize, (z + 0.5) * tileSize))
  );
  return { metrics, groundHeights };
}

export function diceModelFitsView(manager, mesh, geometry) {
  const { camera, three } = manager;
  const point = new three.Vector3();
  mesh.updateMatrixWorld(true);
  const projection = new three.Matrix4()
    .multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
    .multiply(mesh.matrixWorld);
  return geometry.vertices.every((vertex) => {
    point.copy(vertex).applyMatrix4(projection);
    return Math.max(Math.abs(point.x), Math.abs(point.y), Math.abs(point.z)) <= 0.99;
  });
}

export function visibleDiceRegion(manager, board, lift = 0) {
  const { camera, three } = manager;
  if (!camera?.isCamera || !three) throw new Error('The board camera is unavailable for dice');
  camera.updateMatrixWorld(true);
  const projection = camera.projectionMatrix.clone();
  // Leave a narrow gutter so rounding at an invisible wall does not clip the die.
  for (const row of [0, 1]) {
    for (let col = row; col < 16; col += 4) projection.elements[col] /= 0.98;
  }
  const frustum = new three.Frustum().setFromProjectionMatrix(
    projection.multiply(camera.matrixWorldInverse)
  );
  const { metrics, groundHeights } = board;
  const focus = manager.getCameraTarget();
  const floor = Math.max(focus.y, diceGroundAt(groundHeights, metrics, focus.x, focus.z));
  const clip = (polygon, minY, maxY) => {
    for (const { normal, constant } of frustum.planes) {
      polygon = clipDicePolygon(polygon, {
        x: normal.x,
        z: normal.z,
        constant: constant + normal.y * (normal.y < 0 ? maxY : minY),
      });
    }
    return polygon;
  };
  const fullBoard = diceBoardPolygon(metrics);
  const atFloor = clip(fullBoard, floor, floor);
  if (atFloor.length < 3) return null;
  if (!lift) return diceRegion(atFloor);
  const x0 = Math.max(0, Math.floor(Math.min(...atFloor.map(({ x }) => x)) / metrics.tileSize));
  const x1 = Math.min(
    metrics.cols - 1,
    Math.floor(Math.max(...atFloor.map(({ x }) => x)) / metrics.tileSize)
  );
  const z0 = Math.max(0, Math.floor(Math.min(...atFloor.map(({ z }) => z)) / metrics.tileSize));
  const z1 = Math.min(
    metrics.rows - 1,
    Math.floor(Math.max(...atFloor.map(({ z }) => z)) / metrics.tileSize)
  );
  let low = floor;
  let high = floor;
  for (let z = z0; z <= z1; z++) {
    for (let x = x0; x <= x1; x++) {
      low = Math.min(low, groundHeights[z][x]);
      high = Math.max(high, groundHeights[z][x]);
    }
  }
  return diceRegion(clip(atFloor, low, high + lift));
}
