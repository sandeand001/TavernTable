// @ts-check

import { FEET_PER_GRID_SQUARE } from '../../../config/TokenMovementConfig.js';
import {
  clearFloorSegment,
  surfaceMovementMultiplier,
} from '../../../terrain/SurfaceNavigation.js';
import { createPhysicalSurfaceReachability } from './physicalSurfaceMovement.js';
import { createPhysicalMediumReachability } from './physicalMediumMovement.js';

const SAMPLE_SPACING_FEET = 4;
const PERIMETER_SPACING_FEET = 2;
const BOUNDARY_ACCURACY_FEET = 0.01;
const EDGES = [
  [0, 1],
  [1, 2],
  [2, 3],
  [3, 0],
];

function coordinates(min, max, origin) {
  const values = new Set([min, max]);
  for (
    let point = Math.ceil(min / SAMPLE_SPACING_FEET) * SAMPLE_SPACING_FEET;
    point < max;
    point += SAMPLE_SPACING_FEET
  )
    values.add(point);
  for (const point of [origin]) if (point > min && point < max) values.add(point);
  return [...values].sort((a, b) => a - b);
}

/**
 * @param {ReturnType<typeof import('../../../terrain/SurfaceNavigation.js').buildSurfaceRange> & { visibleLayers?: string[] | null, travelMode?: string, mediumContext?: ReturnType<typeof import('./physicalMediumMovement.js').createMediumMovementContext>, mediumBudget?: {allowanceFeet: number, groundAllowanceFeet: number, specialAllowanceFeet: number} }} range
 * @param {{ mapId: string, incomingDirection?: { x: number, z: number } | null }} options
 * @returns {Generator<number[] | undefined, number[], unknown>}
 */
export function* createPhysicalMovementArea(range, options) {
  if (range?.distanceMetric !== 'physical')
    throw new Error('A physical movement area requires physical routed-distance navigation');
  if (range.speed === 0) return [];
  const field = range.mediumContext
    ? createPhysicalMediumReachability(range)
    : createPhysicalSurfaceReachability(range, options);
  const start = {
    x: range.start.xFeet ?? (range.start.gridX + 0.5) * FEET_PER_GRID_SQUARE,
    z: range.start.zFeet ?? (range.start.gridY + 0.5) * FEET_PER_GRID_SQUARE,
  };
  const radius = range.speed / surfaceMovementMultiplier(range);
  const levels = new Map();
  for (const cell of range.tiles.values()) {
    if (
      range.geometry.isCurvedSupport?.(cell.surfaceId) ||
      (range.visibleLayers && !range.visibleLayers.includes(cell.layerId))
    )
      continue;
    const key = Math.round(cell.heightFeet * 1e6);
    const level = levels.get(key) ?? {
      height: cell.heightFeet,
      terrain: false,
    };
    level.terrain ||= cell.surfaceId === 'terrain';
    levels.set(key, level);
  }
  const positions = [];
  const outlineHeight = (point) =>
    ['fly', 'swim', 'burrow'].includes(range.travelMode)
      ? range.geometry.outlineHeightFeet(point.x, point.z)
      : point.y;
  for (const level of levels.values()) {
    const bounds =
      level.terrain || ['fly', 'swim', 'burrow'].includes(range.travelMode)
        ? null
        : range.geometry.getSupportSearchBounds?.(level.height);
    // Continuous destinations can extend beyond navigation seeds; include an outside sample.
    const xs = coordinates(
      Math.max(0, start.x - radius - 1, (bounds?.min.x ?? 0) - BOUNDARY_ACCURACY_FEET),
      Math.min(
        range.geometry.widthFeet,
        start.x + radius + 1,
        (bounds?.max.x ?? range.geometry.widthFeet) + BOUNDARY_ACCURACY_FEET
      ),
      start.x
    );
    const zs = coordinates(
      Math.max(0, start.z - radius - 1, (bounds?.min.z ?? 0) - BOUNDARY_ACCURACY_FEET),
      Math.min(
        range.geometry.depthFeet,
        start.z + radius + 1,
        (bounds?.max.z ?? range.geometry.depthFeet) + BOUNDARY_ACCURACY_FEET
      ),
      start.z
    );
    const samples = new Map();
    const intersections = new Map();
    const edgeRoots = new Map();
    const crossings = new Map();
    const pointKey = (point) => `${point.x.toFixed(8)}:${point.z.toFixed(8)}`;
    const leaves = new Set();
    const levelStart = positions.length;
    const append = (segments) => {
      for (const [a, b] of segments)
        positions.push(a.x, outlineHeight(a), a.z, b.x, outlineHeight(b), b.z);
    };
    const leaf = (minX, maxX, minZ, maxZ, segments = []) => {
      leaves.add({ minX, maxX, minZ, maxZ, segments });
      append(segments);
    };
    const sample = function* (x, z) {
      const key = `${x}:${z}`;
      if (samples.has(key)) return samples.get(key);
      const world = { x, y: level.height, z };
      const inBounds =
        x >= 0 &&
        z >= 0 &&
        x < range.geometry.widthFeet &&
        z < range.geometry.depthFeet &&
        range.geometry.mayOccupy?.(world, range.bodyHeightFeet) !== false;
      const support =
        inBounds && range.visibleLayers
          ? range.geometry.findSupport(x, z, {
              belowFeet: level.height + 1e-6,
              clearanceFeet: range.bodyHeightFeet,
            })
          : null;
      const inside =
        inBounds &&
        (!range.visibleLayers || (support && range.visibleLayers.includes(support.layerId))) &&
        field.contains(world);
      const value = { key, world, inside: Boolean(inside) };
      samples.set(key, value);
      yield;
      return value;
    };
    const intersection = function* (first, second) {
      const key = [first.key, second.key].sort().join('|');
      if (intersections.has(key)) return intersections.get(key);
      let inside = first.inside ? first : second;
      let outside = first.inside ? second : first;
      const axis = first.world.x === second.world.x ? 'z' : 'x';
      const line = `${axis}:${axis === 'x' ? first.world.z : first.world.x}`;
      const direction = Math.sign(outside.world[axis] - inside.world[axis]);
      const minimum = Math.min(first.world[axis], second.world[axis]);
      const maximum = Math.max(first.world[axis], second.world[axis]);
      const shared = edgeRoots
        .get(line)
        ?.find(
          (root) =>
            root.direction === direction &&
            root.world[axis] >= minimum - BOUNDARY_ACCURACY_FEET &&
            root.world[axis] <= maximum + BOUNDARY_ACCURACY_FEET
        );
      if (shared) {
        intersections.set(key, shared.world);
        return shared.world;
      }
      const rememberRoot = (world, outsideWorld = outside.world) => {
        intersections.set(key, world);
        if (!edgeRoots.has(line)) edgeRoots.set(line, []);
        edgeRoots.get(line).push({ direction, world });
        const vertex = pointKey(world);
        if (!crossings.has(vertex)) crossings.set(vertex, []);
        crossings.get(vertex).push({ axis, outside: outsideWorld });
        return world;
      };
      const length = Math.hypot(outside.world.x - inside.world.x, outside.world.z - inside.world.z);
      if (length > BOUNDARY_ACCURACY_FEET) {
        const fraction = BOUNDARY_ACCURACY_FEET / length;
        const adjacent = yield* sample(
          inside.world.x + (outside.world.x - inside.world.x) * fraction,
          inside.world.z + (outside.world.z - inside.world.z) * fraction
        );
        if (!adjacent.inside) {
          return rememberRoot(inside.world, adjacent.world);
        }
        inside = adjacent;
      }
      while (
        Math.hypot(inside.world.x - outside.world.x, inside.world.z - outside.world.z) >
        BOUNDARY_ACCURACY_FEET
      ) {
        const middle = yield* sample(
          (inside.world.x + outside.world.x) / 2,
          (inside.world.z + outside.world.z) / 2
        );
        if (middle.inside) inside = middle;
        else outside = middle;
      }
      return rememberRoot(inside.world);
    };
    const cell = function* (minX, maxX, minZ, maxZ) {
      const nearX = Math.max(minX, Math.min(maxX, start.x));
      const nearZ = Math.max(minZ, Math.min(maxZ, start.z));
      if (
        Math.hypot(nearX - start.x, level.height - range.start.heightFeet, nearZ - start.z) > radius
      )
        return;
      const bounds = {
        min: { x: minX, y: level.height + 1e-6, z: minZ },
        max: { x: maxX, y: level.height + range.bodyHeightFeet, z: maxZ },
      };
      const axes = range.geometry.getPartition?.(bounds);
      const cutsX = axes?.x.filter((cut) => cut > minX + 1e-8 && cut < maxX - 1e-8) ?? [];
      const cutsZ = axes?.z.filter((cut) => cut > minZ + 1e-8 && cut < maxZ - 1e-8) ?? [];
      if (cutsX.length || cutsZ.length) {
        const subX = [minX, ...cutsX, maxX];
        const subZ = [minZ, ...cutsZ, maxZ];
        for (let x = 0; x < subX.length - 1; x++)
          for (let z = 0; z < subZ.length - 1; z++)
            yield* cell(subX[x], subX[x + 1], subZ[z], subZ[z + 1]);
        yield;
        return;
      }
      const corners = [
        yield* sample(minX, minZ),
        yield* sample(maxX, minZ),
        yield* sample(maxX, maxZ),
        yield* sample(minX, maxZ),
      ];
      const crossed = EDGES.flatMap(([a, b], index) =>
        corners[a].inside !== corners[b].inside ? [index] : []
      );
      const middleX = (minX + maxX) / 2;
      const middleZ = (minZ + maxZ) / 2;
      if (Math.max(maxX - minX, maxZ - minZ) > PERIMETER_SPACING_FEET) {
        const supportBoundary = !range.geometry.isSpaceClear(bounds);
        const center = crossed.length || supportBoundary ? null : yield* sample(middleX, middleZ);
        if (crossed.length || supportBoundary || center.inside !== corners[0].inside) {
          yield* cell(minX, middleX, minZ, middleZ);
          yield* cell(middleX, maxX, minZ, middleZ);
          yield* cell(minX, middleX, middleZ, maxZ);
          yield* cell(middleX, maxX, middleZ, maxZ);
        } else leaf(minX, maxX, minZ, maxZ);
        yield;
        return;
      }
      if (!crossed.length) {
        const center = yield* sample(middleX, middleZ);
        if (
          center.inside !== corners[0].inside &&
          Math.max(maxX - minX, maxZ - minZ) > BOUNDARY_ACCURACY_FEET * 2
        ) {
          yield* cell(minX, middleX, minZ, middleZ);
          yield* cell(middleX, maxX, minZ, middleZ);
          yield* cell(minX, middleX, middleZ, maxZ);
          yield* cell(middleX, maxX, middleZ, maxZ);
        } else leaf(minX, maxX, minZ, maxZ);
        yield;
        return;
      }
      let pairs = crossed.length === 2 ? [crossed] : [];
      if (crossed.length === 4) {
        const center = yield* sample(middleX, middleZ);
        pairs =
          center.inside === corners[0].inside
            ? [
                [0, 1],
                [2, 3],
              ]
            : [
                [0, 3],
                [1, 2],
              ];
      }
      const segments = [];
      let refine = false;
      for (const [first, second] of pairs) {
        const a = yield* intersection(corners[EDGES[first][0]], corners[EDGES[first][1]]);
        const b = yield* intersection(corners[EDGES[second][0]], corners[EDGES[second][1]]);
        if (Math.hypot(a.x - b.x, a.z - b.z) < 1e-8) continue;
        if (!axes?.occupiedCorners?.length || clearFloorSegment(range, a, b)) {
          segments.push([a, b]);
          continue;
        }
        let corner = null;
        for (const point of axes?.occupiedCorners ?? []) {
          if (
            Math.abs(a.x - b.x) < 1e-8 ||
            Math.abs(a.z - b.z) < 1e-8 ||
            !(
              (Math.abs(a.x - point.x) < 1e-8 && Math.abs(b.z - point.z) < 1e-8) ||
              (Math.abs(b.x - point.x) < 1e-8 && Math.abs(a.z - point.z) < 1e-8)
            )
          )
            continue;
          const candidate = yield* sample(point.x, point.z);
          if (
            candidate.inside &&
            clearFloorSegment(range, a, candidate.world) &&
            clearFloorSegment(range, candidate.world, b)
          ) {
            corner = candidate.world;
            break;
          }
        }
        if (corner) {
          segments.push([a, corner], [corner, b]);
        } else {
          segments.push([a, b]);
          refine ||= Math.max(maxX - minX, maxZ - minZ) > BOUNDARY_ACCURACY_FEET * 2;
        }
      }
      if (refine) {
        yield* cell(minX, middleX, minZ, middleZ);
        yield* cell(middleX, maxX, minZ, middleZ);
        yield* cell(minX, middleX, middleZ, maxZ);
        yield* cell(middleX, maxX, middleZ, maxZ);
        return;
      }
      leaf(minX, maxX, minZ, maxZ, segments);
      yield positions;
    };
    for (let x = 0; x < xs.length - 1; x++)
      for (let z = 0; z < zs.length - 1; z++) yield* cell(xs[x], xs[x + 1], zs[z], zs[z + 1]);
    while (true) {
      const endpoints = new Map();
      for (const entry of leaves)
        for (const segment of entry.segments)
          for (const point of segment) {
            const key = pointKey(point);
            const node = endpoints.get(key) ?? { point, count: 0, owners: new Set() };
            node.count++;
            node.owners.add(entry);
            endpoints.set(key, node);
          }
      const open = [...endpoints.values()].find(({ count }) => count % 2 !== 0);
      if (!open) break;
      const { point, owners } = open;
      let refinement = null;
      for (const entry of leaves) {
        if (owners.has(entry)) continue;
        const axes = [];
        if (
          (Math.abs(point.x - entry.minX) < 1e-8 || Math.abs(point.x - entry.maxX) < 1e-8) &&
          point.z >= entry.minZ - 1e-8 &&
          point.z <= entry.maxZ + 1e-8
        )
          axes.push('z');
        if (
          (Math.abs(point.z - entry.minZ) < 1e-8 || Math.abs(point.z - entry.maxZ) < 1e-8) &&
          point.x >= entry.minX - 1e-8 &&
          point.x <= entry.maxX + 1e-8
        )
          axes.push('x');
        for (const axis of axes) {
          const min = entry[axis === 'x' ? 'minX' : 'minZ'];
          const max = entry[axis === 'x' ? 'maxX' : 'maxZ'];
          for (const root of crossings.get(pointKey(point)) ?? []) {
            if (root.axis !== axis) continue;
            const cuts = [...new Set([point[axis], root.outside[axis]])]
              .filter((cut) => cut > min + 1e-8 && cut < max - 1e-8)
              .sort((a, b) => a - b);
            if (!cuts.length) continue;
            refinement = { entry, axis, cuts };
            break;
          }
          if (refinement) break;
        }
        if (refinement) break;
      }
      if (!refinement)
        throw new Error('The physical movement outline has an unresolved adaptive boundary');
      const { entry: neighbor, axis, cuts } = refinement;
      leaves.delete(neighbor);
      const { minX, maxX, minZ, maxZ } = neighbor;
      // Preserve both sampled states of a crossing in the coarse neighbor, not a synthetic edge.
      if (axis === 'z') {
        const values = [minZ, ...cuts, maxZ];
        for (let index = 0; index < values.length - 1; index++)
          yield* cell(minX, maxX, values[index], values[index + 1]);
      } else {
        const values = [minX, ...cuts, maxX];
        for (let index = 0; index < values.length - 1; index++)
          yield* cell(values[index], values[index + 1], minZ, maxZ);
      }
      positions.length = levelStart;
      for (const entry of leaves) append(entry.segments);
    }
  }
  return positions;
}
