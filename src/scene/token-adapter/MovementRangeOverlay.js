const EDGES = [
  { dx: 0, dy: -1, from: [0, 0], to: [1, 0] },
  { dx: 1, dy: 0, from: [1, 0], to: [1, 1] },
  { dx: 0, dy: 1, from: [1, 1], to: [0, 1] },
  { dx: -1, dy: 0, from: [0, 1], to: [0, 0] },
];

function exteriorCells(cells) {
  const occupied = new Set(cells.map((cell) => `${cell.gridX},${cell.gridY}`));
  let minX = Infinity,
    maxX = -Infinity,
    minY = Infinity,
    maxY = -Infinity;
  for (const cell of cells) {
    minX = Math.min(minX, cell.gridX - 1);
    maxX = Math.max(maxX, cell.gridX + 1);
    minY = Math.min(minY, cell.gridY - 1);
    maxY = Math.max(maxY, cell.gridY + 1);
  }
  const queue = [[minX, minY]];
  const outside = new Set([`${minX},${minY}`]);
  for (let cursor = 0; cursor < queue.length; cursor++)
    for (const { dx, dy } of EDGES) {
      const x = queue[cursor][0] + dx,
        y = queue[cursor][1] + dy;
      const key = `${x},${y}`;
      if (x < minX || x > maxX || y < minY || y > maxY || occupied.has(key) || outside.has(key))
        continue;
      outside.add(key);
      queue.push([x, y]);
    }
  return outside;
}

export class MovementRangeOverlay {
  constructor(three, scene, capacity, tileSize, groundHeight = null) {
    this.three = three;
    this.scene = scene;
    this.capacity = capacity;
    this.tileSize = tileSize;
    this.groundHeight = groundHeight;
    const geometry = new three.BufferGeometry();
    const material = new three.LineBasicMaterial({
      color: 0x64b5f6,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
      toneMapped: false,
    });
    this.mesh = new three.LineSegments(geometry, material);
    this.mesh.name = 'TokenMovementRange';
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 4;
    this.mesh.raycast = () => {};
    scene.add(this.mesh);
  }

  update(range, spatial, getTerrainHeight = null, floorOffset = this.tileSize * 0.008) {
    if (!Number.isFinite(floorOffset) || floorOffset < 0)
      throw new Error('Movement outline floor clearance is invalid');
    if (
      range.travelMode === 'fly' &&
      range.distanceMetric !== 'physical' &&
      typeof getTerrainHeight !== 'function'
    ) {
      throw new Error('A ground-projected flight outline requires terrain heights');
    }
    const anchor = !['fly', 'swim', 'burrow'].includes(range.travelMode) ? this.groundHeight : null;
    if (range.distanceMetric === 'physical') {
      const contour = range.outlineSegmentsFeet;
      if (!contour) {
        this.hide();
        return;
      }
      if (!Array.isArray(contour) || contour.length % 6 || !contour.every(Number.isFinite))
        throw new Error('The physical movement perimeter has invalid coordinates');
      const unit = this.tileSize / FEET_PER_GRID_SQUARE;
      const positions = [];
      for (let i = 0; i < contour.length; i += 3) {
        const x = contour[i] * unit,
          y = contour[i + 1] * unit,
          z = contour[i + 2] * unit;
        positions.push(x, (anchor ? anchor(x, y, z) : y) + floorOffset, z);
      }
      this._updatePositions(positions);
      return;
    }
    const positions = [];
    const stairStep = (cell) =>
      range.layered &&
      cell.layerId === 'stairs' &&
      !range.geometry?.isCurvedSupport?.(cell.surfaceId);
    const surfaceNeighbors = new Map();
    if (range.layered) {
      for (const cell of range.tiles.values()) {
        if (stairStep(cell)) continue;
        const key = `${cell.gridX},${cell.gridY}`;
        if (!surfaceNeighbors.has(key)) surfaceNeighbors.set(key, []);
        surfaceNeighbors.get(key).push(cell);
      }
    }
    const levelKey = (cell) => (range.layered ? Math.round(cell.heightFeet * 1e6) : 'ground');
    const levels = new Map();
    for (const cell of range.tiles.values()) {
      if (stairStep(cell)) continue;
      const key = levelKey(cell);
      if (!levels.has(key)) levels.set(key, []);
      levels.get(key).push(cell);
    }
    const exterior = new Map([...levels].map(([key, cells]) => [key, exteriorCells(cells)]));
    const corners = new Map();
    const wallEdges = new Map();
    const wallCorners = new Set();
    const planes = new Map();
    for (const face of range.walls?.values() || []) {
      const dx = face.high.gridX - face.low.gridX;
      const dy = face.high.gridY - face.low.gridY;
      const x = (face.low.gridX + face.high.gridX + 1) * 0.5;
      const y = (face.low.gridY + face.high.gridY + 1) * 0.5;
      const from = dx ? [x, face.low.gridY] : [face.low.gridX, y];
      const to = dx ? [x, face.low.gridY + 1] : [face.low.gridX + 1, y];
      const along = dx ? face.low.gridY : face.low.gridX;
      const plane = `${dx},${dy}:${dx ? x : y}`;
      const intervals = mergeIntervals(face.bands.map((band) => [band.minHeight, band.maxHeight]));
      const wall = { face, dx, dy, from, to, along, plane, intervals };
      wallEdges.set(
        `${face.low.gridX},${face.low.gridY}>${face.high.gridX},${face.high.gridY}`,
        wall
      );
      wallEdges.set(
        `${face.high.gridX},${face.high.gridY}>${face.low.gridX},${face.low.gridY}`,
        wall
      );
      for (const point of [from, to]) wallCorners.add(point.join(','));
      if (!planes.has(plane)) planes.set(plane, new Map());
      planes.get(plane).set(along, wall);
    }
    const addPoint = (gridX, gridY, height) => {
      const world = spatial.gridToWorld(gridX, gridY, height);
      const y = (anchor ? anchor(world.x, world.y, world.z) : world.y) + floorOffset;
      positions.push(world.x, y, world.z);
      const key = range.layered ? `${gridX},${gridY}@${height}` : `${gridX},${gridY}`;
      if (!corners.has(key)) corners.set(key, { x: world.x, z: world.z, heights: new Set() });
      corners.get(key).heights.add(y);
    };
    const drawnCells = new Set();
    for (const cell of range.tiles.values()) {
      if (
        range.layered &&
        (stairStep(cell) ||
          (range.visibleLayers !== null &&
            range.visibleLayers !== undefined &&
            !range.visibleLayers.includes(cell.layerId)))
      )
        continue;
      const cellKey = `${cell.gridX},${cell.gridY}@${levelKey(cell)}`;
      if (drawnCells.has(cellKey)) continue;
      drawnCells.add(cellKey);
      const height =
        range.travelMode === 'fly' ? getTerrainHeight(cell.gridX, cell.gridY) : cell.height;
      if (!Number.isFinite(height)) throw new Error('Movement outline terrain height is invalid');
      for (const edge of EDGES) {
        const neighborKey = `${cell.gridX + edge.dx},${cell.gridY + edge.dy}`;
        if (
          range.layered &&
          surfaceNeighbors
            .get(neighborKey)
            ?.some((neighbor) => Math.abs(neighbor.heightFeet - cell.heightFeet) < 1e-6)
        )
          continue;
        const wall = wallEdges.get(`${cell.gridX},${cell.gridY}>${neighborKey}`);
        if (!wall && !exterior.get(levelKey(cell))?.has(neighborKey)) continue;
        if (
          wall?.intervals.some(
            ([low, high]) => cell.height >= low - 1e-9 && cell.height <= high + 1e-9
          )
        )
          continue;
        if (range.tiles.has(neighborKey) && !wall) continue;
        addPoint(cell.gridX + edge.from[0], cell.gridY + edge.from[1], height);
        addPoint(cell.gridX + edge.to[0], cell.gridY + edge.to[1], height);
      }
    }
    // Join perimeter sections where their terrain heights meet a vertical ledge.
    for (const [key, corner] of corners) {
      if (wallCorners.has(key)) continue;
      const heights = [...corner.heights].sort((a, b) => a - b);
      for (let i = 1; i < heights.length; i++) {
        if (heights[i] - heights[i - 1] <= 1e-6) continue;
        positions.push(corner.x, heights[i - 1], corner.z, corner.x, heights[i], corner.z);
      }
    }
    const addWallPoint = (wall, point, height) => {
      const world = spatial.gridToWorld(point[0], point[1], height);
      const offset = this.tileSize * 0.008;
      positions.push(world.x - wall.dx * offset, world.y, world.z - wall.dy * offset);
    };
    for (const strip of planes.values()) {
      for (const wall of strip.values()) {
        const { face, from, to } = wall;
        for (const [low, high] of wall.intervals) {
          const joinsLow =
            Math.abs(low - face.low.height) < 1e-9 &&
            range.tiles.has(`${face.low.gridX},${face.low.gridY}`);
          const joinsHigh =
            Math.abs(high - face.high.height) < 1e-9 &&
            range.tiles.has(`${face.high.gridX},${face.high.gridY}`);
          if (!joinsLow) {
            addWallPoint(wall, from, low);
            addWallPoint(wall, to, low);
          }
          if (!joinsHigh && high - low > 1e-9) {
            addWallPoint(wall, from, high);
            addWallPoint(wall, to, high);
          }
          for (const [point, neighbor] of [
            [from, strip.get(wall.along - 1)],
            [to, strip.get(wall.along + 1)],
          ]) {
            for (const [start, end] of subtractIntervals([low, high], neighbor?.intervals || [])) {
              addWallPoint(wall, point, start);
              addWallPoint(wall, point, end);
            }
          }
        }
      }
    }
    this._updatePositions(positions);
  }

  _updatePositions(positions) {
    const geometry = new this.three.BufferGeometry();
    geometry.setAttribute('position', new this.three.Float32BufferAttribute(positions, 3));
    if (positions.length) geometry.computeBoundingSphere();
    this.mesh.geometry.dispose();
    this.mesh.geometry = geometry;
    this.mesh.visible = positions.length > 0;
  }

  hide() {
    this.mesh.visible = false;
  }

  dispose() {
    this.scene.remove(this.mesh);
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}

function mergeIntervals(intervals) {
  const merged = [];
  for (const [low, high] of intervals.sort((a, b) => a[0] - b[0])) {
    const last = merged.at(-1);
    if (last && low <= last[1] + 1e-9) last[1] = Math.max(last[1], high);
    else merged.push([low, high]);
  }
  return merged;
}

function subtractIntervals([low, high], intervals) {
  const result = [];
  let cursor = low;
  for (const [start, end] of intervals) {
    if (start > cursor + 1e-9) result.push([cursor, Math.min(start, high)]);
    cursor = Math.max(cursor, end);
    if (cursor >= high - 1e-9) break;
  }
  if (cursor < high - 1e-9) result.push([cursor, high]);
  return result.filter(([start, end]) => end > start + 1e-9);
}
import { FEET_PER_GRID_SQUARE } from '../../config/TokenMovementConfig.js';
import { HEARTHFOLD_GATEHOUSE_ROOF as GATEHOUSE_ROOF } from '../../config/assets/HearthfoldGatehouseRoof.js';
import { gatehouseRoofPoint } from '../../terrain/HearthfoldGatehouseRoof.js';

const deckOverlayFloors = new WeakMap();

export function groundOverlayHeight(gm, x, y, z) {
  const geometry = gm.terrainEngine?.geometry;
  if (!geometry?.getStructures) return y;
  let cached = deckOverlayFloors.get(geometry);
  if (!cached || cached.revision !== geometry.revision) {
    const floors = [];
    for (const spec of geometry.getStructures()) {
      if (spec.building?.nativeRoofAccess !== GATEHOUSE_ROOF.version) continue;
      // The stone skin meets the parapet above the saved patrol deck and vault top.
      const renderFeet = gatehouseRoofPoint(spec, {
        x: 0,
        y: GATEHOUSE_ROOF.parapet.bottom,
        z: 0,
      }).y;
      for (const suffix of [
        'native-vault-top',
        'native-east-patrol-floor',
        'native-west-patrol-floor',
        'native-tower--1-patrol-floor',
        'native-tower-1-patrol-floor',
      ]) {
        const volume = geometry.getVolume(`${spec.id}-${suffix}`);
        if (volume) floors.push({ id: volume.id, bounds: volume.bounds, renderFeet });
      }
    }
    cached = { revision: geometry.revision, floors };
    deckOverlayFloors.set(geometry, cached);
  }
  if (!cached.floors.length) return y;
  const scale = FEET_PER_GRID_SQUARE / gm.spatial.tileWorldSize;
  const height = y * scale,
    feetX = x * scale,
    feetZ = z * scale;
  if (
    !cached.floors.some(
      ({ bounds }) =>
        Math.abs(bounds.max.y - height) <= 1e-6 &&
        feetX >= bounds.min.x &&
        feetX <= bounds.max.x &&
        feetZ >= bounds.min.z &&
        feetZ <= bounds.max.z
    )
  )
    return y;
  const support = geometry.findSupport(feetX, feetZ, { belowFeet: height + 1e-6 });
  const floor = cached.floors.find(({ id }) => id === support?.id);
  return floor && Math.abs(support.heightFeet - height) <= 1e-6
    ? Math.max(y, floor.renderFeet / scale)
    : y;
}
