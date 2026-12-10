const EPS = 1e-7;
const WALL_FEET = 1;
const CIRCLE_SEGMENTS = 96;
const footprints = new WeakMap();

function part(vertices) {
  const planes = vertices.map((first, index) => {
    const second = vertices[(index + 1) % vertices.length];
    const x = second.z - first.z;
    const z = first.x - second.x;
    const length = Math.hypot(x, z);
    if (length <= EPS) throw new Error('An interior footprint has an invalid boundary');
    return { x: x / length, z: z / length, distance: (x * first.x + z * first.z) / length };
  });
  return {
    planes,
    minX: Math.min(...vertices.map(({ x }) => x)),
    maxX: Math.max(...vertices.map(({ x }) => x)),
    minZ: Math.min(...vertices.map(({ z }) => z)),
    maxZ: Math.max(...vertices.map(({ z }) => z)),
  };
}

export function interiorOpeningFootprint({ bounds, shape }) {
  const vertices =
    shape?.kind === 'prism'
      ? shape.points.map(({ x, z }) => ({ x, z }))
      : [
          { x: bounds.min.x, z: bounds.min.z },
          { x: bounds.max.x, z: bounds.min.z },
          { x: bounds.max.x, z: bounds.max.z },
          { x: bounds.min.x, z: bounds.max.z },
        ];
  const area = vertices.reduce((sum, point, index) => {
    const next = vertices[(index + 1) % vertices.length];
    return sum + point.x * next.z - next.x * point.z;
  }, 0);
  if (area < 0) vertices.reverse();
  return { parts: [part(vertices)] };
}

export function clipPlannedInteriorFace(map, footprint, source, points) {
  if (map?.grid?.exteriorWalls === true) {
    if (source?.id?.endsWith(':outside:block')) return [];
    if ((map.terrain.cavern || map.terrain.renderStyle === 'cavern') && source?.id === 'terrain') {
      const feetPerLevel = (map.terrain.worldElevationUnit * 5) / map.grid.tileWorldSize;
      const top = source.top ?? source.bounds?.max.y;
      if (Number.isFinite(top) && top > CAVERN_FLOOR_MAX_LEVEL * feetPerLevel) return [];
    }
  }
  return footprint ? clipInteriorFootprint(footprint, points) : [points];
}

export function interiorFootprint(map, geometry) {
  if (map?.grid?.plannedInterior !== true || !geometry) return null;
  const cacheable = Number.isSafeInteger(geometry.revision) && geometry.revision >= 0;
  const mask = map.grid.interiorMask;
  const maskSignature = mask ? JSON.stringify(mask) : null;
  const cached = cacheable ? footprints.get(geometry) : null;
  if (
    cached &&
    cached.revision === geometry.revision &&
    (cached.maskSignature ?? null) === maskSignature
  )
    return cached.value;
  const volumes = geometry.save().volumes;
  const standaloneShape = volumes.some(({ id }) => id.includes(':shape:exterior:'));
  if (mask && !standaloneShape) {
    const rectangles = interiorMaskRectangles(mask);
    const value = {
      signature: `cells:${maskSignature}`,
      parts: rectangles.map(({ minX, maxX, minZ, maxZ }) =>
        part([
          { x: minX * 5, z: minZ * 5 },
          { x: maxX * 5, z: minZ * 5 },
          { x: maxX * 5, z: maxZ * 5 },
          { x: minX * 5, z: maxZ * 5 },
        ])
      ),
    };
    if (cacheable) footprints.set(geometry, { revision: geometry.revision, maskSignature, value });
    return value;
  }
  const walls = volumes.filter(
    (volume) =>
      volume.operation === 'add' &&
      volume.source === 'generated' &&
      volume.id.endsWith(':shape:wall')
  );
  if (!walls.length) {
    if (cacheable) footprints.set(geometry, { revision: geometry.revision, value: null });
    return null;
  }
  if (walls.length !== 1) throw new Error('A planned room has multiple shape boundaries');
  const wall = walls[0];
  const prefix = `${wall.id.slice(0, -'wall'.length)}part:`;
  const carved = volumes.filter(
    (volume) =>
      volume.operation === 'subtract' &&
      volume.id.startsWith(prefix) &&
      /^\d+$/.test(volume.id.slice(prefix.length))
  );
  if (!carved.length) throw new Error('A planned room is missing its shape footprint');
  const close = (a, b) => Math.abs(a - b) <= EPS;
  const shapes = carved.map(({ bounds, shape }) => {
    if (shape) {
      if (shape.kind !== 'cylinder' || shape.axis !== 'y')
        throw new Error('A planned room has an unsupported curved footprint');
      const x = (bounds.min.x + bounds.max.x) / 2;
      const z = (bounds.min.z + bounds.max.z) / 2;
      const radius = (bounds.max.x - bounds.min.x) / 2 + WALL_FEET;
      if (!close(bounds.max.z - bounds.min.z, bounds.max.x - bounds.min.x) || radius <= WALL_FEET)
        throw new Error('A planned room has an invalid circular footprint');
      return { kind: 'circle', x, z, radius };
    }
    return {
      kind: 'rectangle',
      minX: close(bounds.min.x, wall.bounds.min.x + WALL_FEET) ? wall.bounds.min.x : bounds.min.x,
      maxX: close(bounds.max.x, wall.bounds.max.x - WALL_FEET) ? wall.bounds.max.x : bounds.max.x,
      minZ: close(bounds.min.z, wall.bounds.min.z + WALL_FEET) ? wall.bounds.min.z : bounds.min.z,
      maxZ: close(bounds.max.z, wall.bounds.max.z - WALL_FEET) ? wall.bounds.max.z : bounds.max.z,
    };
  });
  const value = {
    signature: JSON.stringify(shapes),
    shapes,
    parts: shapes.map((shape) => {
      if (shape.kind === 'circle')
        return part(
          Array.from({ length: CIRCLE_SEGMENTS }, (_, index) => {
            const angle = (index * Math.PI * 2) / CIRCLE_SEGMENTS;
            return {
              x: shape.x + Math.cos(angle) * shape.radius,
              z: shape.z + Math.sin(angle) * shape.radius,
            };
          })
        );
      return part([
        { x: shape.minX, z: shape.minZ },
        { x: shape.maxX, z: shape.minZ },
        { x: shape.maxX, z: shape.maxZ },
        { x: shape.minX, z: shape.maxZ },
      ]);
    }),
  };
  if (cacheable) footprints.set(geometry, { revision: geometry.revision, value });
  return value;
}

function distance(point, plane) {
  return point.x * plane.x + point.z * plane.z - plane.distance;
}

function split(polygon, plane) {
  const distances = polygon.map((point) => distance(point, plane));
  if (distances.every((value) => value <= EPS)) return { inside: polygon, outside: [] };
  if (distances.every((value) => value >= -EPS)) return { inside: [], outside: polygon };
  const inside = [];
  const outside = [];
  for (let index = 0; index < polygon.length; index++) {
    const first = polygon[index];
    const second = polygon[(index + 1) % polygon.length];
    const a = distances[index];
    const b = distances[(index + 1) % polygon.length];
    if (a <= 0) inside.push(first);
    if (a >= 0) outside.push(first);
    if ((a < 0 && b > 0) || (a > 0 && b < 0)) {
      const ratio = a / (a - b);
      const point = {
        x: first.x + (second.x - first.x) * ratio,
        y: first.y + (second.y - first.y) * ratio,
        z: first.z + (second.z - first.z) * ratio,
      };
      inside.push(point);
      outside.push(point);
    }
  }
  return { inside, outside };
}

function overlaps(polygon, shape) {
  return (
    Math.max(...polygon.map(({ x }) => x)) >= shape.minX - EPS &&
    Math.min(...polygon.map(({ x }) => x)) <= shape.maxX + EPS &&
    Math.max(...polygon.map(({ z }) => z)) >= shape.minZ - EPS &&
    Math.min(...polygon.map(({ z }) => z)) <= shape.maxZ + EPS
  );
}

function partitionInteriorFootprint(footprint, points) {
  const polygon = points.map((point) =>
    Array.isArray(point) ? { x: point[0], y: point[1], z: point[2] } : point
  );
  if (
    footprint.parts.some((shape) =>
      shape.planes.every((plane) => polygon.every((point) => distance(point, plane) <= EPS))
    )
  )
    return { inside: [polygon], outside: [] };
  const result = [];
  let remainder = [polygon];
  for (const shape of footprint.parts) {
    const next = [];
    for (const piece of remainder) {
      if (!overlaps(piece, shape)) {
        next.push(piece);
        continue;
      }
      let inside = piece;
      for (const plane of shape.planes) {
        const divided = split(inside, plane);
        if (divided.outside.length >= 3) next.push(divided.outside);
        inside = divided.inside;
        if (inside.length < 3) break;
      }
      if (inside.length >= 3) result.push(inside);
    }
    remainder = next;
    if (!remainder.length) break;
  }
  return { inside: result, outside: remainder };
}

export function clipInteriorFootprint(footprint, points) {
  return partitionInteriorFootprint(footprint, points).inside;
}

export function subtractInteriorFootprint(footprint, points) {
  return partitionInteriorFootprint(footprint, points).outside;
}

function footprintLinePieces(footprint, first, second) {
  const intervals = [];
  for (const shape of footprint.parts) {
    let start = 0;
    let end = 1;
    for (const plane of shape.planes) {
      const a = distance(first, plane);
      const b = distance(second, plane);
      const delta = b - a;
      if (Math.abs(delta) <= EPS) {
        if (a > EPS) {
          start = 1;
          end = 0;
          break;
        }
        continue;
      }
      const crossing = -a / delta;
      if (delta > 0) end = Math.min(end, crossing);
      else start = Math.max(start, crossing);
      if (end < start - EPS) break;
    }
    if (end - start > EPS) intervals.push([Math.max(0, start), Math.min(1, end)]);
  }
  intervals.sort((a, b) => a[0] - b[0]);
  const merged = [];
  for (const [start, end] of intervals) {
    if (end - start <= EPS) continue;
    const last = merged.at(-1);
    if (last && start <= last[1] + EPS) last[1] = Math.max(last[1], end);
    else merged.push([start, end]);
  }
  const at = (fraction) => ({
    x: first.x + (second.x - first.x) * fraction,
    y: first.y + (second.y - first.y) * fraction,
    z: first.z + (second.z - first.z) * fraction,
  });
  const outside = [];
  let cursor = 0;
  for (const [start, end] of merged) {
    if (start > cursor + EPS) outside.push([at(cursor), at(start)]);
    cursor = end;
  }
  if (cursor < 1 - EPS) outside.push([at(cursor), at(1)]);
  return { inside: merged.map(([start, end]) => [at(start), at(end)]), outside };
}

export function clipInteriorFootprintLine(footprint, first, second) {
  return footprintLinePieces(footprint, first, second).inside;
}

export function subtractInteriorFootprintLine(footprint, first, second) {
  return footprintLinePieces(footprint, first, second).outside;
}
import { interiorMaskRectangles } from '../../campaigns/InteriorAreaShape.js';
import { CAVERN_FLOOR_MAX_LEVEL } from '../../terrain/generation/CavernInteriors.js';
