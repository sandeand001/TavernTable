import { FEET_PER_GRID_SQUARE } from '../config/TokenMovementConfig.js';
import { inArea, validateAreaGeometry } from '../rules/targeting/geometry.js';
import { splitPhysicalCurve } from '../entities/creatures/physicalMovementPath.js';
import { FootprintIndex } from './FootprintIndex.js';

const ROOT_EPSILON = 1e-12;
const MAX_CELLS = 65536;
const MAX_AREAS = 2048;
const axes = ['x', 'y', 'z'];
const finitePoint = (point) => point && axes.every((axis) => Number.isFinite(point[axis]));
const copy = (value) => JSON.parse(JSON.stringify(value));
const cellKey = (x, y) => `${x},${y}`;

export function difficultTerrainCellCost(terrain, cell, heightFeet) {
  return terrain?.active &&
    terrain.isDifficult({
      x: (cell.gridX + 0.5) * FEET_PER_GRID_SQUARE,
      y: heightFeet,
      z: (cell.gridY + 0.5) * FEET_PER_GRID_SQUARE,
    })
    ? FEET_PER_GRID_SQUARE
    : 0;
}

export function normalizeDifficultTerrain(value, cols, rows) {
  if (!Number.isSafeInteger(cols) || cols <= 0 || !Number.isSafeInteger(rows) || rows <= 0)
    throw new Error('Difficult terrain requires valid map dimensions');
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > Math.min(MAX_CELLS, cols * rows))
    throw new Error('Saved difficult terrain has too many or invalid cells');
  const seen = new Set();
  return value
    .map((cell) => {
      if (
        !cell ||
        !Number.isInteger(cell.gridX) ||
        !Number.isInteger(cell.gridY) ||
        cell.gridX < 0 ||
        cell.gridY < 0 ||
        cell.gridX >= cols ||
        cell.gridY >= rows ||
        Object.keys(cell).some((key) => !['gridX', 'gridY'].includes(key)) ||
        seen.has(cellKey(cell.gridX, cell.gridY))
      )
        throw new Error('Saved difficult terrain has duplicate, out-of-map or invalid cells');
      seen.add(cellKey(cell.gridX, cell.gridY));
      return { gridX: cell.gridX, gridY: cell.gridY };
    })
    .sort((a, b) => a.gridY - b.gridY || a.gridX - b.gridX);
}

export function normalizeDifficultTerrainAreas(value) {
  if (!Array.isArray(value) || value.length > MAX_AREAS)
    throw new Error('Difficult terrain has too many or invalid spell areas');
  const ids = new Set();
  return value.map((source) => {
    if (
      !source ||
      typeof source.id !== 'string' ||
      !source.id ||
      source.id.length > 300 ||
      ids.has(source.id) ||
      Object.keys(source).some((key) => !['id', 'area'].includes(key))
    )
      throw new Error('Difficult terrain requires unique valid spell-area references');
    validateAreaGeometry(source.area);
    ids.add(source.id);
    return { id: source.id, area: copy(source.area) };
  });
}

export function createDifficultTerrainContext({
  widthFeet,
  depthFeet,
  cells = [],
  areas = [],
  forceDifficult = false,
  policyKey = '',
}) {
  if (![widthFeet, depthFeet].every((value) => Number.isFinite(value) && value > 0))
    throw new Error('Difficult terrain requires finite positive map extents');
  if (
    typeof forceDifficult !== 'boolean' ||
    typeof policyKey !== 'string' ||
    policyKey.length > 1024
  )
    throw new Error('Difficult terrain requires a valid runtime movement policy');
  const marked = normalizeDifficultTerrain(
    cells,
    Math.ceil(widthFeet / FEET_PER_GRID_SQUARE),
    Math.ceil(depthFeet / FEET_PER_GRID_SQUARE)
  );
  const sources = normalizeDifficultTerrainAreas(areas);
  const spellAreas = sources.map(({ id, area }) => {
    const radius = area.size + area.width + area.height;
    const min = { x: area.origin.x - radius, y: area.origin.y - radius, z: area.origin.z - radius };
    const max = { x: area.origin.x + radius, y: area.origin.y + radius, z: area.origin.z + radius };
    if (![min, max].every(finitePoint))
      throw new Error('Difficult terrain spell-area extents are not finite');
    return { id, area, min, max };
  });
  const keys = new Set(marked.map(({ gridX, gridY }) => cellKey(gridX, gridY)));
  const regions = marked.map(({ gridX, gridY }) => ({
    min: { x: gridX * 5, y: -1000000, z: gridY * 5 },
    max: { x: (gridX + 1) * 5, y: 1000000, z: (gridY + 1) * 5 },
  }));
  if (forceDifficult)
    regions.push({
      min: { x: 0, y: -1000000, z: 0 },
      max: { x: widthFeet, y: 1000000, z: depthFeet },
    });
  const index = new FootprintIndex(regions);
  const active = forceDifficult || marked.length > 0 || spellAreas.length > 0;
  const isDifficult = (point) => {
    if (!finitePoint(point)) throw new Error('Difficult terrain requires a finite query position');
    if (point.x < 0 || point.z < 0 || point.x >= widthFeet || point.z >= depthFeet) return false;
    if (forceDifficult) return true;
    if (keys.has(cellKey(Math.floor(point.x / 5), Math.floor(point.z / 5)))) return true;
    return spellAreas.some(({ area }) => inArea(point, area));
  };
  const portions = (segment) => {
    const points = segmentPoints(segment);
    if (!active) return [{ from: 0, to: 1, difficult: false }];
    const bounds = {
      min: Object.fromEntries(
        axes.map((axis) => [axis, Math.min(...points.map((point) => point[axis]))])
      ),
      max: Object.fromEntries(
        axes.map((axis) => [axis, Math.max(...points.map((point) => point[axis]))])
      ),
    };
    const polynomials = Object.fromEntries(
      axes.map((axis) => [axis, coefficients(points.map((point) => point[axis]))])
    );
    const cuts = [0, 1];
    for (const region of index.inBounds(bounds))
      for (const axis of ['x', 'z'])
        for (const edge of [region.min[axis], region.max[axis]])
          cuts.push(...roots(offset(polynomials[axis], edge)));
    for (const source of spellAreas) {
      if (
        axes.some(
          (axis) => source.max[axis] < bounds.min[axis] || source.min[axis] > bounds.max[axis]
        )
      )
        continue;
      for (const boundary of areaBoundaries(polynomials, source.area))
        cuts.push(...roots(boundary));
    }
    const sorted = unique(cuts);
    const result = [];
    for (let i = 1; i < sorted.length; i++) {
      const from = sorted[i - 1],
        to = sorted[i];
      if (to - from <= ROOT_EPSILON) continue;
      const difficult = isDifficult(pointAt(points, (from + to) / 2));
      const previous = result.at(-1);
      if (previous && previous.difficult === difficult) previous.to = to;
      else result.push({ from, to, difficult });
    }
    return result;
  };
  return {
    active,
    forceDifficult,
    policyKey,
    areaKey:
      forceDifficult || policyKey
        ? JSON.stringify({ sources, forceDifficult, policyKey })
        : JSON.stringify(sources),
    cells: Object.freeze(marked.map((cell) => Object.freeze({ ...cell }))),
    isDifficult,
    boundaryPoints({
      heightFeet = 0,
      minX = 0,
      minZ = 0,
      maxX = widthFeet,
      maxZ = depthFeet,
    } = {}) {
      if (![heightFeet, minX, minZ, maxX, maxZ].every(Number.isFinite))
        throw new Error('Difficult terrain navigation requires finite bounds and elevation');
      const points = [];
      const seen = new Set();
      const add = (x, z) => {
        if (
          x < Math.max(0, minX) ||
          z < Math.max(0, minZ) ||
          x >= Math.min(widthFeet, maxX) ||
          z >= Math.min(depthFeet, maxZ)
        )
          return;
        const key = `${x}:${z}`;
        if (seen.has(key) || isDifficult({ x, y: heightFeet, z })) return;
        seen.add(key);
        points.push({ x, y: heightFeet, z, clearance: true, distanceCost: true });
      };
      const edge = 1e-5;
      const perimeter = (corners) => {
        for (let i = 0; i < corners.length; i++) {
          const a = corners[i],
            b = corners[(i + 1) % corners.length];
          if (
            Math.max(a.x, b.x) < minX ||
            Math.min(a.x, b.x) > maxX ||
            Math.max(a.z, b.z) < minZ ||
            Math.min(a.z, b.z) > maxZ
          )
            continue;
          // Outward corner offsets must not separate adjacent anchors by two grid cells.
          const steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 4.5));
          for (let step = 0; step < steps; step++)
            add(a.x + ((b.x - a.x) * step) / steps, a.z + ((b.z - a.z) * step) / steps);
        }
      };
      for (const region of index.inBounds({
        min: { x: minX, y: heightFeet, z: minZ },
        max: { x: maxX, y: heightFeet, z: maxZ },
      })) {
        const x0 = region.min.x - edge,
          x1 = region.max.x + edge;
        const z0 = region.min.z - edge,
          z1 = region.max.z + edge;
        perimeter([
          { x: x0, z: z0 },
          { x: x1, z: z0 },
          { x: x1, z: z1 },
          { x: x0, z: z1 },
        ]);
      }
      for (const { area } of spellAreas) {
        if (area.shape === 'square') {
          const half = area.size / 2 + edge;
          perimeter(
            [
              [-1, -1],
              [1, -1],
              [1, 1],
              [-1, 1],
            ].map(([x, z]) => ({ x: area.origin.x + x * half, z: area.origin.z + z * half }))
          );
        } else if (['cube', 'wall'].includes(area.shape)) {
          const flat = Math.hypot(area.direction.x, area.direction.z);
          const dx = area.direction.x / flat,
            dz = area.direction.z / flat;
          const width = area.shape === 'wall' ? area.width : area.size;
          perimeter(
            [
              [-edge, -width / 2 - edge],
              [-edge, width / 2 + edge],
              [area.size + edge, width / 2 + edge],
              [area.size + edge, -width / 2 - edge],
            ].map(([along, side]) => ({
              x: area.origin.x + dx * along - dz * side,
              z: area.origin.z + dz * along + dx * side,
            }))
          );
        } else {
          const count = Math.min(256, Math.max(24, Math.ceil((2 * Math.PI * area.size) / 4.5)));
          for (let i = 0; i < count; i++) {
            const angle = (2 * Math.PI * i) / count;
            add(
              area.origin.x + Math.cos(angle) * (area.size + edge),
              area.origin.z + Math.sin(angle) * (area.size + edge)
            );
          }
        }
      }
      return points;
    },
    split(segment) {
      const multiplier = segment.costMultiplier ?? 1;
      validateMultiplier(multiplier);
      return portions(segment).map((part) => ({
        ...slice(segment, part.from, part.to),
        costMultiplier: multiplier + (part.difficult ? 1 : 0),
      }));
    },
    lineCost(
      from,
      to,
      distanceFeet = Math.hypot(to.x - from.x, to.y - from.y, to.z - from.z),
      multiplier = 1
    ) {
      validateMultiplier(multiplier);
      if (!Number.isFinite(distanceFeet) || distanceFeet < 0)
        throw new Error('Difficult terrain requires a finite non-negative travel distance');
      return portions({ kind: 'line', from, to }).reduce(
        (cost, part) =>
          cost + distanceFeet * (part.to - part.from) * (multiplier + (part.difficult ? 1 : 0)),
        0
      );
    },
  };
}

function validateMultiplier(value) {
  if (!Number.isFinite(value) || value <= 0)
    throw new Error('Difficult terrain requires a finite positive base movement cost');
}

function segmentPoints(segment) {
  if (!segment || !['line', 'cubic'].includes(segment.kind))
    throw new Error('Difficult terrain requires a line or cubic route');
  const points =
    segment.kind === 'cubic'
      ? [segment.from, segment.control1, segment.control2, segment.to]
      : [segment.from, segment.to];
  if (!points.every(finitePoint))
    throw new Error('Difficult terrain requires finite route geometry');
  return points;
}

function pointAt(points, parameter) {
  if (points.length === 4) return splitPhysicalCurve(points, parameter)[0][3];
  return Object.fromEntries(
    axes.map((axis) => [axis, points[0][axis] + (points[1][axis] - points[0][axis]) * parameter])
  );
}

function slice(segment, from, to) {
  const points = segmentPoints(segment);
  if (points.length === 2)
    return { ...segment, from: pointAt(points, from), to: pointAt(points, to) };
  const prefix = to === 1 ? points : splitPhysicalCurve(points, to)[0];
  const part = from === 0 ? prefix : splitPhysicalCurve(prefix, from / to)[1];
  return {
    ...segment,
    from: { ...part[0] },
    control1: { ...part[1] },
    control2: { ...part[2] },
    to: { ...part[3] },
  };
}

function coefficients(values) {
  if (values.length === 2) return [values[0], values[1] - values[0]];
  const [a, b, c, d] = values;
  return [a, 3 * (b - a), 3 * (a - 2 * b + c), -a + 3 * b - 3 * c + d];
}

function offset(poly, amount) {
  const result = [...poly];
  result[0] -= amount;
  return result;
}

function combine(a, b, factor = 1) {
  return Array.from(
    { length: Math.max(a.length, b.length) },
    (_, i) => (a[i] ?? 0) + factor * (b[i] ?? 0)
  );
}

function multiply(a, b) {
  const result = Array(a.length + b.length - 1).fill(0);
  a.forEach((value, i) =>
    b.forEach((other, j) => {
      result[i + j] += value * other;
    })
  );
  return result;
}

function dot(polys, vector) {
  return axes.reduce(
    (result, axis) =>
      combine(
        result,
        polys[axis].map((value) => value * vector[axis])
      ),
    [0]
  );
}

function areaBoundaries(world, area) {
  const p = Object.fromEntries(axes.map((axis) => [axis, offset(world[axis], area.origin[axis])]));
  const squared = axes.reduce((result, axis) => combine(result, multiply(p[axis], p[axis])), [0]);
  const horizontal = combine(multiply(p.x, p.x), multiply(p.z, p.z));
  const y = [p.y, offset(p.y, area.height)];
  const circle = (radius) => offset(horizontal, radius ** 2);
  if (['sphere', 'emanation', 'hemisphere'].includes(area.shape))
    return [offset(squared, area.size ** 2), ...(area.shape === 'hemisphere' ? [p.y] : [])];
  if (area.shape === 'cylinder') return [circle(area.size), ...y];
  if (area.shape === 'ring') return [circle(area.size), circle(area.size - area.width), ...y];
  if (area.shape === 'square')
    return [
      offset(p.x, -area.size / 2),
      offset(p.x, area.size / 2),
      offset(p.z, -area.size / 2),
      offset(p.z, area.size / 2),
      offset(p.y, -area.height),
      offset(p.y, area.height),
    ];
  const forward = dot(p, area.direction);
  if (area.shape === 'cone')
    return [
      forward,
      offset(forward, area.size),
      combine(squared, multiply(forward, forward), -1.25),
    ];
  if (area.shape === 'line') {
    const { x, y: dy, z } = area.direction;
    const divisor = 1 + z;
    const right =
      divisor < 1e-7
        ? p.x.map((value) => -value)
        : dot(p, { x: 1 - (x * x) / divisor, y: (-x * dy) / divisor, z: -x });
    const up =
      divisor < 1e-7 ? p.y : dot(p, { x: (-x * dy) / divisor, y: 1 - (dy * dy) / divisor, z: -dy });
    return [
      forward,
      offset(forward, area.size),
      offset(right, -area.width / 2),
      offset(right, area.width / 2),
      offset(up, -area.width / 2),
      offset(up, area.width / 2),
    ];
  }
  const length = Math.hypot(area.direction.x, area.direction.z);
  const along = dot(p, { x: area.direction.x / length, y: 0, z: area.direction.z / length });
  const side = dot(p, { x: -area.direction.z / length, y: 0, z: area.direction.x / length });
  const width = area.shape === 'wall' ? area.width : area.size;
  return [
    along,
    offset(along, area.size),
    offset(side, -width / 2),
    offset(side, width / 2),
    p.y,
    offset(p.y, area.shape === 'wall' ? area.height : area.size),
  ];
}

function valueAt(poly, parameter) {
  let value = 0;
  for (let i = poly.length - 1; i >= 0; i--) value = value * parameter + poly[i];
  return value;
}

function unique(values) {
  return values
    .sort((a, b) => a - b)
    .filter((value, i, sorted) => i === 0 || value - sorted[i - 1] > ROOT_EPSILON * 8);
}

function roots(input) {
  if (!input.every(Number.isFinite))
    throw new Error('Difficult terrain intersections are not finite');
  const poly = [...input];
  const tolerance = Math.max(1, ...poly.map(Math.abs)) * 1e-12;
  while (poly.length > 1 && Math.abs(poly.at(-1)) <= tolerance) poly.pop();
  if (poly.length === 1) return [];
  if (poly.length === 2) {
    const root = -poly[0] / poly[1];
    return root >= -ROOT_EPSILON && root <= 1 + ROOT_EPSILON
      ? [Math.max(0, Math.min(1, root))]
      : [];
  }
  const stationary = roots(poly.slice(1).map((value, i) => value * (i + 1)));
  const points = unique([0, ...stationary, 1]);
  const result = points.filter((point) => Math.abs(valueAt(poly, point)) <= tolerance);
  for (let i = 1; i < points.length; i++) {
    let low = points[i - 1],
      high = points[i];
    let a = valueAt(poly, low);
    const b = valueAt(poly, high);
    if (Math.abs(a) <= tolerance || Math.abs(b) <= tolerance || Math.sign(a) === Math.sign(b))
      continue;
    for (let attempt = 0; attempt < 48 && high - low > ROOT_EPSILON; attempt++) {
      const middle = (low + high) / 2;
      const value = valueAt(poly, middle);
      if (Math.sign(value) === Math.sign(a)) {
        low = middle;
        a = value;
      } else high = middle;
    }
    result.push((low + high) / 2);
  }
  return unique(result);
}
