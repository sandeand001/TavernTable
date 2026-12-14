import { normalizeBiomeKey } from '../config/biome/BiomePalettes.js';
import { createBoxCell, subtractCell, boundsIntersectSolid } from './ConvexGeometry.js';

export const WATER_BIOMES = new Set([
  'coast',
  'beach',
  'riverLake',
  'ocean',
  'swamp',
  'wetlands',
  'floodplain',
  'bloodMarsh',
  'mangrove',
  'oasis',
]);
export function waterRequiresSwimming(media, point, height) {
  return (
    media?.regions.some(
      ({ kind, bounds }) =>
        kind === 'water' &&
        point.x >= bounds.min.x &&
        point.x <= bounds.max.x &&
        point.z >= bounds.min.z &&
        point.z <= bounds.max.z &&
        point.y >= bounds.min.y - 1e-7 &&
        bounds.max.y - point.y >= height / 2 - 1e-7
    ) ?? false
  );
}
const axes = ['x', 'y', 'z'];
const epsilon = 1e-7;

export function normalizeMovementMedia(value, { widthFeet, depthFeet }) {
  if (value === undefined || value === null) return null;
  if (
    value.version !== 1 ||
    !Array.isArray(value.regions) ||
    value.regions.length > 512 ||
    Object.keys(value).some((key) => !['version', 'regions'].includes(key))
  )
    throw new Error('Movement media require a supported version and bounded region list');
  const ids = new Set();
  const regions = value.regions.map((region) => {
    if (
      !region ||
      typeof region.id !== 'string' ||
      !/^[a-zA-Z0-9][a-zA-Z0-9:._-]{0,99}$/.test(region.id) ||
      ids.has(region.id) ||
      !['water', 'diggable'].includes(region.kind) ||
      Object.keys(region).some((key) => !['id', 'kind', 'bounds'].includes(key)) ||
      !axes.every(
        (axis) =>
          Number.isFinite(region.bounds?.min?.[axis]) &&
          Number.isFinite(region.bounds?.max?.[axis]) &&
          region.bounds.max[axis] - region.bounds.min[axis] > epsilon
      ) ||
      region.bounds.min.x < 0 ||
      region.bounds.max.x > widthFeet ||
      region.bounds.min.z < 0 ||
      region.bounds.max.z > depthFeet ||
      region.bounds.min.y < -10000 ||
      region.bounds.max.y > 10000
    )
      throw new Error('Movement media require unique IDs, known kinds and valid map-owned bounds');
    ids.add(region.id);
    return Object.freeze({
      id: region.id,
      kind: region.kind,
      bounds: Object.freeze({
        min: Object.freeze({ ...region.bounds.min }),
        max: Object.freeze({ ...region.bounds.max }),
      }),
    });
  });
  for (let index = 0; index < regions.length; index++)
    if (
      regions
        .slice(index + 1)
        .some(
          (other) =>
            other.kind !== regions[index].kind &&
            boundsIntersectSolid(other.bounds, regions[index].bounds, epsilon)
        )
    )
      throw new Error('Water and diggable earth cannot occupy the same region');
  return regions.length ? Object.freeze({ version: 1, regions: Object.freeze(regions) }) : null;
}

function remainingBounds(bounds, cover) {
  if (!boundsIntersectSolid(bounds, cover, epsilon)) return [bounds];
  const rest = { min: { ...bounds.min }, max: { ...bounds.max } };
  const pieces = [];
  for (const axis of axes) {
    if (rest.min[axis] < cover.min[axis] - epsilon) {
      pieces.push({ min: { ...rest.min }, max: { ...rest.max, [axis]: cover.min[axis] } });
      rest.min[axis] = cover.min[axis];
    }
    if (rest.max[axis] > cover.max[axis] + epsilon) {
      pieces.push({ min: { ...rest.min, [axis]: cover.max[axis] }, max: { ...rest.max } });
      rest.max[axis] = cover.max[axis];
    }
  }
  return pieces;
}

function covered(bounds, regions) {
  let remaining = [bounds];
  for (const region of regions) {
    remaining = remaining.flatMap((part) => remainingBounds(part, region));
    if (!remaining.length) return true;
    if (remaining.length > 4096)
      throw new Error('Movement media overlap is too complex to validate');
  }
  return false;
}

export function createMovementMediaContext(map, geometry) {
  const { terrain, grid } = map;
  const widthFeet = grid.cols * 5,
    depthFeet = grid.rows * 5;
  const authored = normalizeMovementMedia(terrain.movementMedia, { widthFeet, depthFeet });
  const regions = [...(authored?.regions ?? [])];
  if (WATER_BIOMES.has(normalizeBiomeKey(terrain.biome))) {
    const scale = 5 / grid.tileWorldSize;
    for (let z = 0; z < grid.rows; z++)
      for (let x = 0; x < grid.cols; x++) {
        const bed = terrain.heights[z][x] * terrain.worldElevationUnit * scale;
        if (bed < -epsilon)
          regions.push({
            id: `biome-water:${x}:${z}`,
            kind: 'water',
            bounds: {
              min: { x: x * 5, y: bed, z: z * 5 },
              max: { x: (x + 1) * 5, y: 0, z: (z + 1) * 5 },
            },
          });
      }
  }
  const matching = (mode) => {
    if (!['swim', 'burrow'].includes(mode))
      throw new Error('Choose Swim or Burrow for movement media');
    return regions.filter((region) => region.kind === (mode === 'swim' ? 'water' : 'diggable'));
  };
  const solidFloor = Math.min(0, ...matching('burrow').map(({ bounds }) => bounds.min.y)) - 5;
  const containsBody = (point, mode, height, radius) => {
    if (
      !axes.every((axis) => Number.isFinite(point?.[axis])) ||
      !Number.isFinite(height) ||
      height <= 0 ||
      !Number.isFinite(radius) ||
      radius <= 0
    )
      throw new Error('Movement media require a finite body position and dimensions');
    const bounds = {
      min: { x: point.x - radius, y: point.y, z: point.z - radius },
      max: { x: point.x + radius, y: point.y + height, z: point.z + radius },
    };
    return containsBounds(bounds, mode, height, point.y);
  };
  const containsBounds = (bounds, mode, height, highestFoot) => {
    const media = matching(mode);
    if (mode === 'swim') {
      if (!media.some(({ bounds }) => highestFoot <= bounds.max.y - height / 2 + epsilon))
        return false;
      return covered(
        bounds,
        media.map(({ bounds }) => ({
          min: bounds.min,
          max: { ...bounds.max, y: bounds.max.y + height / 2 },
        }))
      );
    }
    if (
      !covered(
        bounds,
        media.map(({ bounds }) => bounds)
      )
    )
      return false;
    if (!geometry) throw new Error('Burrowing requires native solid-earth geometry');
    let unfilled = [createBoxCell(bounds)];
    for (const solid of geometry.getSolidCells(solidFloor)) {
      if (!boundsIntersectSolid(bounds, solid.bounds, epsilon)) continue;
      unfilled = unfilled.flatMap((part) => subtractCell(part, solid));
      if (!unfilled.length) return true;
      if (unfilled.length > 4096) throw new Error('The diggable solid is too complex to validate');
    }
    return false;
  };
  return {
    regions,
    widthFeet,
    depthFeet,
    containsBody,
    containsEarthBounds(bounds) {
      return containsBounds(bounds, 'burrow', bounds.max.y - bounds.min.y, bounds.min.y);
    },
    containsSweptBody(start, end, mode, height, radius) {
      return containsBounds(
        {
          min: {
            x: Math.min(start.x, end.x) - radius,
            y: Math.min(start.y, end.y),
            z: Math.min(start.z, end.z) - radius,
          },
          max: {
            x: Math.max(start.x, end.x) + radius,
            y: Math.max(start.y, end.y) + height,
            z: Math.max(start.z, end.z) + radius,
          },
        },
        mode,
        height,
        Math.max(start.y, end.y)
      );
    },
    surfaceHeight(point, mode, height, radius) {
      const choices = matching(mode).filter(
        ({ bounds }) =>
          point.x + radius >= bounds.min.x - epsilon &&
          point.x - radius <= bounds.max.x + epsilon &&
          point.z + radius >= bounds.min.z - epsilon &&
          point.z - radius <= bounds.max.z + epsilon &&
          bounds.max.y - bounds.min.y >= (mode === 'swim' ? height / 2 : height) - epsilon
      );
      if (!choices.length) return null;
      const heights = [...new Set(choices.map(({ bounds }) => bounds.max.y))].sort((a, b) => b - a);
      return (
        heights.find((y) =>
          containsBody(
            {
              ...point,
              y: y - (mode === 'swim' ? height / 2 : height) - epsilon,
            },
            mode,
            height,
            radius
          )
        ) ?? null
      );
    },
  };
}
