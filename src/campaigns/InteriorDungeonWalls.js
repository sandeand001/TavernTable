import { getConstructionAppearance } from '../config/biome/ConstructionPalettes.js';
import {
  CAVERN_BIOME_KEYS,
  PLANNED_CONSTRUCTED_INTERIOR_BIOMES,
} from '../config/biome/BiomeConstants.js';
import { TerrainGeometry } from '../terrain/TerrainGeometry.js';
import { createStructure } from '../terrain/ConstructionBlueprints.js';
import {
  cavernRidgeElevation,
  cavernRockColor,
  SHAPED_CAVERN_EXTERIOR_VERSION,
  SHAPED_CAVERN_NATURAL_WALL_VERSION,
  SHAPED_CAVERN_RECIPE_VERSION,
} from '../terrain/generation/CavernInteriors.js';
import { hash32 } from '../utils/SeededRNG.js';
import { validateInteriorLayout } from './InteriorLayoutPlan.js';
import {
  interiorAreaBoundary,
  interiorAreaContains,
  interiorAreaParts,
} from './InteriorAreaShape.js';

const WALL_THICKNESS_FEET = 1;
const WALL_HEIGHT_FEET = 10;
const OPENING_HEIGHT_FEET = 8;
const CELL_FEET = 5;
export const EXTERIOR_CAVERN_WALL_PADDING_FEET = 5;
const NATURAL_CARVE_FACES = [
  [0, 3, 2, 1],
  [4, 5, 6, 7],
  [0, 1, 5, 4],
  [1, 2, 6, 5],
  [2, 3, 7, 6],
  [3, 0, 4, 7],
];
const NATURAL_TRIANGLE_FACES = [
  [0, 2, 1],
  [3, 4, 5],
  [0, 1, 4, 3],
  [1, 2, 5, 4],
  [2, 0, 3, 5],
];

export function publicCavernLayout({ areaId, shape, grid, openings }) {
  const area = {
    id: areaId,
    floorId: 'public-floor',
    xFeet: 0,
    zFeet: 0,
    widthFeet: grid.cols * CELL_FEET,
    depthFeet: grid.rows * CELL_FEET,
    shape,
  };
  return {
    version: 1,
    floors: [{ id: 'public-floor', elevationFeet: 0 }],
    areas: [area],
    connections: openings
      .filter((opening) => opening.side && opening.offsetFeet !== undefined)
      .map((opening, index) => ({
        id: `public-opening-${index}`,
        kind: 'outside',
        ends: [
          {
            areaId,
            side: opening.side,
            offsetFeet: opening.offsetFeet,
            ...(opening.wallFeet === undefined ? {} : { wallFeet: opening.wallFeet }),
          },
        ],
      })),
  };
}

function carveRockFacet(geometry, id, vertices, faces = NATURAL_CARVE_FACES) {
  const bounds = {
    min: {
      x: Math.max(0, Math.min(...vertices.map((point) => point.x))),
      y: Math.min(...vertices.map((point) => point.y)),
      z: Math.max(0, Math.min(...vertices.map((point) => point.z))),
    },
    max: {
      x: Math.min(geometry.widthFeet, Math.max(...vertices.map((point) => point.x))),
      y: Math.max(...vertices.map((point) => point.y)),
      z: Math.min(geometry.depthFeet, Math.max(...vertices.map((point) => point.z))),
    },
  };
  if (bounds.min.x >= bounds.max.x || bounds.min.z >= bounds.max.z) return;
  geometry.carve({
    id,
    layerId: 'ground',
    bounds,
    shape: { kind: 'polyhedron', vertices, faces },
    source: 'generated',
  });
}

function addNaturalCavernRockCuts(geometry, area, seed, floorFeet, top, padding) {
  const segments = [];
  const boundary = interiorAreaBoundary(area);
  const perimeter = boundary.reduce(
    (total, [x1, z1, x2, z2]) => total + Math.hypot(x2 - x1, z2 - z1),
    0
  );
  const maxLength = Math.max(15, perimeter / 160);
  for (const [x1, z1, x2, z2] of boundary) {
    const dx = x2 - x1;
    const dz = z2 - z1;
    const length = Math.hypot(dx, dz);
    const previous = segments.at(-1);
    const previousX = previous?.x2 - previous?.x1;
    const previousZ = previous?.z2 - previous?.z1;
    const previousLength = Math.hypot(previousX, previousZ);
    if (
      previous &&
      Math.hypot(previous.x2 - x1, previous.z2 - z1) < 1e-6 &&
      previous.length + length <= maxLength &&
      (previousX * dx + previousZ * dz) / (previousLength * length) > 0.985
    ) {
      previous.x2 = x2;
      previous.z2 = z2;
      previous.length += length;
    } else segments.push({ x1, z1, x2, z2, length });
  }
  const phase = (hash32(`${seed}:cavern-wall`) / 0xffffffff) * Math.PI * 2;
  const depth = (x, z, layer) =>
    layer === 0
      ? 0
      : Math.max(
          0.3,
          Math.min(
            3.2,
            1.75 +
              1.2 * Math.sin(x * 0.13 + z * 0.083 + phase + layer * 1.7) +
              0.85 * Math.sin(x * 0.29 - z * 0.19 - phase * 0.6 + layer * 2.3)
          )
        );
  const levels = segments.length > 200 ? [0, 4] : [0, 2, 4];
  for (const [index, segment] of segments.entries()) {
    const originalX = segment.x2 - segment.x1;
    const originalZ = segment.z2 - segment.z1;
    const length = Math.hypot(originalX, originalZ);
    const { x1, z1, x2, z2 } = segment;
    const dx = x2 - x1;
    const dz = z2 - z1;
    let nx = originalZ / length;
    let nz = -originalX / length;
    const middle = { x: (segment.x1 + segment.x2) / 2, z: (segment.z1 + segment.z2) / 2 };
    const forward = interiorAreaContains(area, middle.x + nx * 1.5, middle.z + nz * 1.5);
    const backward = interiorAreaContains(area, middle.x - nx * 1.5, middle.z - nz * 1.5);
    if (forward === backward) continue;
    if (forward) {
      nx = -nx;
      nz = -nz;
    }
    let floorInset = 0;
    while (
      floorInset < 1 &&
      interiorAreaContains(area, middle.x + nx * floorInset, middle.z + nz * floorInset)
    )
      floorInset += 0.025;
    floorInset += 0.025;
    let backed = true;
    for (let step = 0; step <= 8; step++) {
      const ratio = step / 8;
      const x = x1 + dx * ratio + nx * 4 + padding;
      const z = z1 + dz * ratio + nz * 4 + padding;
      if (
        x < 0 ||
        z < 0 ||
        x >= geometry.widthFeet ||
        z >= geometry.depthFeet ||
        !geometry
          .getSolidSpansAt(x, z)
          .some(
            (span) =>
              span.materialRole === 'rock' &&
              span.bottom < floorFeet + 9 &&
              span.top > floorFeet + 9
          )
      ) {
        backed = false;
        break;
      }
    }
    if (!backed) continue;
    const point = (x, z, distance, y) => ({
      x: x + nx * distance + padding,
      y,
      z: z + nz * distance + padding,
    });
    const nodes = [x1, x2].map((x, end) => {
      const z = end ? z2 : z1;
      const middle =
        floorFeet + (top - floorFeet) * (0.4 + 0.06 * Math.sin(x * 0.11 - z * 0.09 + phase));
      return levels.map((layer) => ({
        x,
        z,
        y: layer === 0 ? floorFeet : layer === 2 ? middle : top,
        depth: Math.max(floorInset, depth(x, z, layer)),
      }));
    });
    for (let layer = 0; layer < levels.length - 1; layer++) {
      const [a, b, c, d] = [
        nodes[0][layer],
        nodes[1][layer],
        nodes[1][layer + 1],
        nodes[0][layer + 1],
      ];
      const diagonal = hash32(`${seed}:${segment.x1}:${segment.z1}:${layer}`) % 2;
      const triangles = diagonal
        ? [
            [a, b, d],
            [b, c, d],
          ]
        : [
            [a, b, c],
            [a, c, d],
          ];
      for (const [part, triangle] of triangles.entries()) {
        const vertices = [
          ...triangle.map(({ x, z, y }) => point(x, z, -2, y)),
          ...triangle.map(({ x, z, y, depth: distance }) => point(x, z, distance, y)),
        ];
        carveRockFacet(
          geometry,
          `${area.id}:shape:natural:${index}:${layer}:${part}`,
          vertices,
          NATURAL_TRIANGLE_FACES
        );
      }
    }
  }
}

function enclosedCavernVoids(area, padding) {
  const cols = area.widthFeet / CELL_FEET;
  const rows = area.depthFeet / CELL_FEET;
  const filled = Array.from({ length: rows }, (_, z) =>
    Array.from({ length: cols }, (_, x) =>
      interiorAreaContains(area, (x + 0.5) * CELL_FEET, (z + 0.5) * CELL_FEET)
    )
  );
  const outside = new Set();
  const queue = [];
  const markOutside = (x, z) => {
    const key = `${x}:${z}`;
    if (x < 0 || z < 0 || x >= cols || z >= rows || filled[z][x] || outside.has(key)) return;
    outside.add(key);
    queue.push({ x, z });
  };
  for (let x = 0; x < cols; x++) {
    markOutside(x, 0);
    markOutside(x, rows - 1);
  }
  for (let z = 0; z < rows; z++) {
    markOutside(0, z);
    markOutside(cols - 1, z);
  }
  for (let index = 0; index < queue.length; index++)
    for (let dz = -1; dz <= 1; dz++)
      for (let dx = -1; dx <= 1; dx++)
        if (dx || dz) markOutside(queue[index].x + dx, queue[index].z + dz);
  const seen = new Set(outside);
  const voids = [];
  for (let z = 0; z < rows; z++)
    for (let x = 0; x < cols; x++) {
      if (filled[z][x] || seen.has(`${x}:${z}`)) continue;
      const cells = [{ x, z }];
      seen.add(`${x}:${z}`);
      for (let index = 0; index < cells.length; index++)
        for (const [dx, dz] of [
          [1, 0],
          [-1, 0],
          [0, 1],
          [0, -1],
        ]) {
          const nextX = cells[index].x + dx;
          const nextZ = cells[index].z + dz;
          const key = `${nextX}:${nextZ}`;
          if (
            nextX < 0 ||
            nextZ < 0 ||
            nextX >= cols ||
            nextZ >= rows ||
            filled[nextZ][nextX] ||
            seen.has(key)
          )
            continue;
          seen.add(key);
          cells.push({ x: nextX, z: nextZ });
        }
      const minX = Math.min(...cells.map((cell) => cell.x));
      const maxX = Math.max(...cells.map((cell) => cell.x));
      const minZ = Math.min(...cells.map((cell) => cell.z));
      const maxZ = Math.max(...cells.map((cell) => cell.z));
      const rectangle = cells.length === (maxX - minX + 1) * (maxZ - minZ + 1);
      if (!rectangle) {
        const members = new Set(cells.map(({ x, z }) => `${x}:${z}`));
        const inset = (x, z) => (members.has(`${x}:${z}`) ? 0 : (CELL_FEET - 3) / 2);
        let previous = new Map();
        for (let row = minZ; row <= maxZ; row++) {
          const current = new Map();
          for (let column = minX; column <= maxX;) {
            if (!members.has(`${column}:${row}`)) {
              column++;
              continue;
            }
            const first = column;
            const north = inset(column, row - 1);
            const south = inset(column, row + 1);
            while (
              column < maxX &&
              members.has(`${column + 1}:${row}`) &&
              inset(column + 1, row - 1) === north &&
              inset(column + 1, row + 1) === south
            )
              column++;
            const bounds = {
              minX: first * CELL_FEET + inset(first - 1, row) + padding,
              maxX: (column + 1) * CELL_FEET - inset(column + 1, row) + padding,
              minZ: row * CELL_FEET + north + padding,
              maxZ: (row + 1) * CELL_FEET - south + padding,
            };
            const key = `${bounds.minX}:${bounds.maxX}`;
            const adjacent = previous.get(key);
            if (adjacent && adjacent.maxZ === bounds.minZ) {
              adjacent.maxZ = bounds.maxZ;
              current.set(key, adjacent);
            } else {
              voids.push(bounds);
              current.set(key, bounds);
            }
            column++;
          }
          previous = current;
        }
        continue;
      }
      const left = minX * CELL_FEET;
      const right = (maxX + 1) * CELL_FEET;
      const north = minZ * CELL_FEET;
      const south = (maxZ + 1) * CELL_FEET;
      const insetX = Math.min(padding, (right - left - 3) / 2);
      const insetZ = Math.min(padding, (south - north - 3) / 2);
      voids.push({
        minX: left + insetX + padding,
        maxX: right - insetX + padding,
        minZ: north + insetZ + padding,
        maxZ: south - insetZ + padding,
      });
    }
  return voids;
}

export function createShapedInteriorAreaWalls(
  plan,
  areaId,
  {
    biomeKey,
    seed = 0,
    floorFeet = 0,
    feetPerLevel = 1.5,
    recipeVersion = SHAPED_CAVERN_RECIPE_VERSION,
    requireComplete = true,
    wallHeightFeet = WALL_HEIGHT_FEET,
  }
) {
  validateInteriorLayout(plan, { requireComplete });
  const area = plan.areas.find(({ id }) => id === areaId);
  const cavern = CAVERN_BIOME_KEYS.includes(biomeKey);
  if (
    !area?.shape ||
    (!cavern && !PLANNED_CONSTRUCTED_INTERIOR_BIOMES.includes(biomeKey)) ||
    !Number.isFinite(floorFeet) ||
    !Number.isFinite(wallHeightFeet) ||
    wallHeightFeet < 5 ||
    wallHeightFeet > 100
  )
    throw new Error('Choose a valid shaped interior room and biome');
  const width = area.widthFeet;
  const depth = area.depthFeet;
  const geometry = new TerrainGeometry({
    widthFeet: width,
    depthFeet: depth,
    getTerrainHeightFeet: () => floorFeet,
  });
  const appearance = cavern ? null : getConstructionAppearance(biomeKey, seed);
  geometry.addSolid({
    id: `${area.id}:shape:wall`,
    layerId: 'ground',
    bounds: {
      min: { x: 0, y: floorFeet, z: 0 },
      max: { x: width, y: floorFeet + wallHeightFeet, z: depth },
    },
    materialRole: cavern ? 'rock' : 'masonry',
    materialColor: cavern ? cavernRockColor(biomeKey) : appearance.wallColor,
    materialStyle: cavern ? 'rock' : appearance.wallMaterial,
    source: 'generated',
  });
  for (const [index, part] of interiorAreaParts(area).entries()) {
    let bounds;
    let shape;
    if (part.kind === 'circle') {
      const radius = part.widthFeet / 2 - WALL_THICKNESS_FEET;
      const x = part.xFeet + part.widthFeet / 2;
      const z = part.zFeet + part.depthFeet / 2;
      bounds = {
        min: { x: x - radius, y: floorFeet, z: z - radius },
        max: { x: x + radius, y: floorFeet + wallHeightFeet, z: z + radius },
      };
      shape = { kind: 'cylinder', axis: 'y', segments: 32 };
    } else {
      bounds = {
        min: {
          x: Math.max(WALL_THICKNESS_FEET, part.xFeet),
          y: floorFeet,
          z: Math.max(WALL_THICKNESS_FEET, part.zFeet),
        },
        max: {
          x: Math.min(width - WALL_THICKNESS_FEET, part.xFeet + part.widthFeet),
          y: floorFeet + wallHeightFeet,
          z: Math.min(depth - WALL_THICKNESS_FEET, part.zFeet + part.depthFeet),
        },
      };
    }
    geometry.carve({
      id: `${area.id}:shape:part:${index + 1}`,
      layerId: 'ground',
      bounds,
      ...(shape ? { shape } : {}),
      source: 'generated',
    });
  }
  for (const connection of plan.connections) {
    if (!['door', 'passage', 'outside'].includes(connection.kind)) continue;
    const end = connection.ends.find((entry) => entry.areaId === area.id);
    if (!end) continue;
    const horizontal = ['north', 'south'].includes(end.side);
    const extent = horizontal ? depth : width;
    const wall = end.wallFeet ?? (['north', 'west'].includes(end.side) ? 0 : extent);
    const start = Math.max(0, wall - CELL_FEET);
    const finish = Math.min(extent, wall + CELL_FEET);
    const bounds = horizontal
      ? {
          min: { x: end.offsetFeet, y: floorFeet, z: start },
          max: {
            x: end.offsetFeet + CELL_FEET,
            y: floorFeet + OPENING_HEIGHT_FEET,
            z: finish,
          },
        }
      : {
          min: { x: start, y: floorFeet, z: end.offsetFeet },
          max: {
            x: finish,
            y: floorFeet + OPENING_HEIGHT_FEET,
            z: end.offsetFeet + CELL_FEET,
          },
        };
    geometry.carve({
      id: `${area.id}:opening:${connection.id}`,
      layerId: 'ground',
      bounds,
      source: 'generated',
    });
  }
  if (cavern && recipeVersion >= SHAPED_CAVERN_NATURAL_WALL_VERSION) {
    const exterior = createExteriorCavernAreaWalls(plan, areaId, {
      biomeKey,
      seed,
      floorFeet,
      feetPerLevel,
      recipeVersion,
      requireComplete,
    });
    for (const volume of exterior.volumes)
      if (volume.id.startsWith(`${area.id}:shape:natural:`))
        carveRockFacet(
          geometry,
          volume.id,
          volume.shape.vertices.map((point) => ({
            ...point,
            x: point.x - EXTERIOR_CAVERN_WALL_PADDING_FEET,
            z: point.z - EXTERIOR_CAVERN_WALL_PADDING_FEET,
          })),
          volume.shape.faces
        );
  }
  return geometry.save();
}

export function createExteriorCavernAreaWalls(
  plan,
  areaId,
  {
    biomeKey,
    seed = 0,
    floorFeet = 0,
    feetPerLevel = 1.5,
    recipeVersion = SHAPED_CAVERN_RECIPE_VERSION,
    requireComplete = true,
  } = {}
) {
  validateInteriorLayout(plan, { requireComplete });
  const area = plan.areas.find(({ id }) => id === areaId);
  if (
    !area?.shape ||
    !CAVERN_BIOME_KEYS.includes(biomeKey) ||
    !Number.isInteger(seed) ||
    seed < 0 ||
    seed > 0xffffffff ||
    ![SHAPED_CAVERN_EXTERIOR_VERSION, SHAPED_CAVERN_RECIPE_VERSION].includes(recipeVersion) ||
    !Number.isFinite(floorFeet) ||
    !Number.isFinite(feetPerLevel) ||
    feetPerLevel <= 0
  )
    throw new Error('Choose a valid shaped cavern room and elevation scale');
  const padding = EXTERIOR_CAVERN_WALL_PADDING_FEET;
  const width = area.widthFeet + padding * 2;
  const depth = area.depthFeet + padding * 2;
  const top = floorFeet + Math.max(WALL_HEIGHT_FEET, 18 * feetPerLevel);
  const geometry = new TerrainGeometry({
    widthFeet: width,
    depthFeet: depth,
    getTerrainHeightFeet: () => floorFeet,
  });
  const parts = interiorAreaParts(area);
  for (const [index, part] of parts.entries()) {
    const circle = part.kind === 'circle';
    const bounds = {
      min: { x: part.xFeet, y: floorFeet, z: part.zFeet },
      max: {
        x: part.xFeet + part.widthFeet + padding * 2,
        y: top,
        z: part.zFeet + part.depthFeet + padding * 2,
      },
    };
    geometry.addSolid({
      id: `${area.id}:shape:wall:${index + 1}`,
      layerId: 'ground',
      bounds,
      ...(circle ? { shape: { kind: 'cylinder', axis: 'y', segments: 64 } } : {}),
      materialRole: 'rock',
      materialColor: cavernRockColor(biomeKey),
      materialStyle: recipeVersion >= SHAPED_CAVERN_NATURAL_WALL_VERSION ? 'naturalRock' : 'rock',
      source: 'generated',
    });
  }
  for (const [index, part] of parts.entries()) {
    const circle = part.kind === 'circle';
    const radius = circle ? part.widthFeet / (2 * Math.cos(Math.PI / 64)) : 0;
    const centerX = part.xFeet + padding + part.widthFeet / 2;
    const centerZ = part.zFeet + padding + part.depthFeet / 2;
    const bounds = circle
      ? {
          min: { x: centerX - radius, y: floorFeet, z: centerZ - radius },
          max: { x: centerX + radius, y: top, z: centerZ + radius },
        }
      : {
          min: { x: part.xFeet + padding, y: floorFeet, z: part.zFeet + padding },
          max: {
            x: part.xFeet + part.widthFeet + padding,
            y: top,
            z: part.zFeet + part.depthFeet + padding,
          },
        };
    geometry.carve({
      id: `${area.id}:shape:part:${index + 1}`,
      layerId: 'ground',
      bounds,
      ...(circle ? { shape: { kind: 'cylinder', axis: 'y', segments: 64 } } : {}),
      source: 'generated',
    });
  }
  for (const [index, bounds] of enclosedCavernVoids(area, padding).entries())
    geometry.carve({
      id: `${area.id}:shape:void:${index + 1}`,
      layerId: 'ground',
      bounds: {
        min: { x: bounds.minX, y: floorFeet, z: bounds.minZ },
        max: { x: bounds.maxX, y: top, z: bounds.maxZ },
      },
      source: 'generated',
    });
  let neighboringPart = 0;
  for (const neighbor of plan.areas) {
    if (neighbor.id === area.id || neighbor.floorId !== area.floorId) continue;
    for (const part of interiorAreaParts(neighbor)) {
      const x = neighbor.xFeet - area.xFeet + part.xFeet + padding;
      const z = neighbor.zFeet - area.zFeet + part.zFeet + padding;
      const circle = part.kind === 'circle';
      const radius = circle ? part.widthFeet / (2 * Math.cos(Math.PI / 64)) : 0;
      const centerX = x + part.widthFeet / 2;
      const centerZ = z + part.depthFeet / 2;
      const minX = Math.max(0, circle ? centerX - radius : x);
      const maxX = Math.min(width, circle ? centerX + radius : x + part.widthFeet);
      const minZ = Math.max(0, circle ? centerZ - radius : z);
      const maxZ = Math.min(depth, circle ? centerZ + radius : z + part.depthFeet);
      if (minX >= maxX || minZ >= maxZ) continue;
      geometry.carve({
        id: `${area.id}:shape:neighbor:${++neighboringPart}`,
        layerId: 'ground',
        bounds: {
          min: { x: minX, y: floorFeet, z: minZ },
          max: { x: maxX, y: top, z: maxZ },
        },
        ...(circle
          ? {
              shape: {
                kind: 'cylinder',
                axis: 'y',
                center: { x: centerX, y: (floorFeet + top) / 2, z: centerZ },
                radii: { x: radius, y: (top - floorFeet) / 2, z: radius },
                segments: 64,
              },
            }
          : {}),
        source: 'generated',
      });
    }
  }
  for (const [axis, extent] of [
    ['x', width],
    ['z', depth],
  ])
    for (let offset = 0; offset < extent; offset += CELL_FEET) {
      const index = offset / CELL_FEET - padding / CELL_FEET;
      const ridge = cavernRidgeElevation(axis === 'x' ? index : 0, axis === 'z' ? index : 0, seed);
      const height = floorFeet + Math.max(WALL_HEIGHT_FEET, (ridge + 8) * feetPerLevel);
      const nextRidge = cavernRidgeElevation(
        axis === 'x' ? index + 1 : 0,
        axis === 'z' ? index + 1 : 0,
        seed
      );
      const nextHeight = floorFeet + Math.max(WALL_HEIGHT_FEET, (nextRidge + 8) * feetPerLevel);
      if (
        height >= top &&
        (recipeVersion < SHAPED_CAVERN_NATURAL_WALL_VERSION || nextHeight >= top)
      )
        continue;
      const bounds = {
        min: {
          x: 0,
          y:
            recipeVersion >= SHAPED_CAVERN_NATURAL_WALL_VERSION
              ? Math.min(height, nextHeight)
              : height,
          z: 0,
        },
        max: { x: width, y: top, z: depth },
      };
      bounds.min[axis] = offset;
      bounds.max[axis] = Math.min(extent, offset + CELL_FEET);
      const id = `${area.id}:shape:ridge:${axis}:${offset / CELL_FEET}`;
      if (recipeVersion >= SHAPED_CAVERN_NATURAL_WALL_VERSION) {
        const cross = axis === 'x' ? depth : width;
        const point = (along, across, y) =>
          axis === 'x' ? { x: along, y, z: across } : { x: across, y, z: along };
        const end = Math.min(extent, offset + CELL_FEET);
        carveRockFacet(geometry, id, [
          point(offset, 0, height),
          point(end, 0, nextHeight),
          point(end, cross, nextHeight),
          point(offset, cross, height),
          point(offset, 0, top + 0.01),
          point(end, 0, top + 0.01),
          point(end, cross, top + 0.01),
          point(offset, cross, top + 0.01),
        ]);
      } else geometry.carve({ id, layerId: 'ground', bounds, source: 'generated' });
    }
  for (const connection of plan.connections) {
    if (!['door', 'passage', 'outside'].includes(connection.kind)) continue;
    const end = connection.ends.find((entry) => entry.areaId === area.id);
    if (!end) continue;
    const horizontal = ['north', 'south'].includes(end.side);
    const extent = horizontal ? area.depthFeet : area.widthFeet;
    const wall = padding + (end.wallFeet ?? (['north', 'west'].includes(end.side) ? 0 : extent));
    const start = Math.max(0, wall - padding);
    const finish = Math.min(horizontal ? depth : width, wall + padding);
    const along = end.offsetFeet + padding;
    const bounds = horizontal
      ? {
          min: { x: along, y: floorFeet, z: start },
          max: { x: along + CELL_FEET, y: floorFeet + OPENING_HEIGHT_FEET, z: finish },
        }
      : {
          min: { x: start, y: floorFeet, z: along },
          max: { x: finish, y: floorFeet + OPENING_HEIGHT_FEET, z: along + CELL_FEET },
        };
    geometry.carve({
      id: `${area.id}:opening:${connection.id}`,
      layerId: 'ground',
      bounds,
      source: 'generated',
    });
  }
  if (recipeVersion >= SHAPED_CAVERN_NATURAL_WALL_VERSION)
    addNaturalCavernRockCuts(geometry, area, seed, floorFeet, top, padding);
  return geometry.save();
}

export function createDungeonAreaWalls(plan, areaId, { biomeKey = 'dungeon', seed = 0 } = {}) {
  validateInteriorLayout(plan);
  if (!PLANNED_CONSTRUCTED_INTERIOR_BIOMES.includes(biomeKey))
    throw new Error('Choose a supported constructed interior');
  const area = plan.areas.find(({ id }) => id === areaId);
  if (!area) throw new Error('Choose a room from the interior layout');
  if (area.shape) return createShapedInteriorAreaWalls(plan, areaId, { biomeKey, seed });
  const width = area.widthFeet;
  const depth = area.depthFeet;
  const geometry = new TerrainGeometry({
    widthFeet: width,
    depthFeet: depth,
    getTerrainHeightFeet: () => 0,
  });
  const appearance = getConstructionAppearance(biomeKey, seed);
  const wallBounds = (side, start, end, height) => {
    const horizontal = ['north', 'south'].includes(side);
    const normal =
      side === 'north' || side === 'west' ? 0 : (horizontal ? depth : width) - WALL_THICKNESS_FEET;
    return horizontal
      ? {
          min: { x: start, y: 0, z: normal },
          max: { x: end, y: height, z: normal + WALL_THICKNESS_FEET },
        }
      : {
          min: { x: normal, y: 0, z: start },
          max: { x: normal + WALL_THICKNESS_FEET, y: height, z: end },
        };
  };
  for (const side of ['north', 'east', 'south', 'west']) {
    const length = ['north', 'south'].includes(side) ? width : depth;
    geometry.addSolid({
      id: `${area.id}:wall:${side}`,
      layerId: 'ground',
      bounds: wallBounds(side, 0, length, WALL_HEIGHT_FEET),
      materialRole: 'masonry',
      materialColor: appearance.wallColor,
      materialStyle: appearance.wallMaterial,
      source: 'generated',
    });
  }
  for (const connection of plan.connections) {
    if (!['door', 'passage', 'outside'].includes(connection.kind)) continue;
    const end = connection.ends.find((entry) => entry.areaId === area.id);
    if (!end) continue;
    geometry.carve({
      id: `${area.id}:opening:${connection.id}`,
      layerId: 'ground',
      bounds: wallBounds(end.side, end.offsetFeet, end.offsetFeet + CELL_FEET, OPENING_HEIGHT_FEET),
      source: 'generated',
    });
  }
  const saved = geometry.save();
  if (biomeKey !== 'dungeon') return saved;
  const structures = ['north', 'east', 'south', 'west'].map((side) => {
    const horizontal = ['north', 'south'].includes(side);
    const lengthFeet = horizontal ? width : depth;
    const bounds = wallBounds(side, 0, lengthFeet, WALL_HEIGHT_FEET);
    return createStructure({
      id: `${area.id}:wall:${side}`,
      kind: 'wall',
      source: 'generated',
      xFeet: (bounds.min.x + bounds.max.x) / 2,
      zFeet: (bounds.min.z + bounds.max.z) / 2,
      lengthFeet,
      widthFeet: WALL_THICKNESS_FEET,
      heightFeet: WALL_HEIGHT_FEET,
      angleRadians: horizontal ? 0 : Math.PI / 2,
      appearance: { ...appearance, facadeModelKey: 'source-dungeon-wall' },
    });
  });
  const ids = new Set(structures.map(({ id }) => id));
  return {
    version: 3,
    structures,
    volumes: saved.volumes.map((volume) =>
      ids.has(volume.id) ? { ...volume, structureId: volume.id } : volume
    ),
  };
}
