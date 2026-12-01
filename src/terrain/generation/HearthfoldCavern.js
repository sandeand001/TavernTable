import { hash32 } from '../../utils/SeededRNG.js';
import { TerrainGeometry } from '../TerrainGeometry.js';
import {
  CAVERN_FLOOR_LEVEL,
  CAVERN_FLOOR_MAX_LEVEL,
  cavernEntranceCells,
  cavernRecipeEntrances,
  cavernRecipeRoutes,
  normalizeCavernRecipe,
} from './CavernInteriors.js';

const DIRECTIONS = [
  { side: 'north', dx: 0, dz: -1, angle: 0 },
  { side: 'south', dx: 0, dz: 1, angle: Math.PI },
  { side: 'west', dx: -1, dz: 0, angle: Math.PI / 2 },
  { side: 'east', dx: 1, dz: 0, angle: -Math.PI / 2 },
];

function edgeKey(x, z, side) {
  return {
    north: `h:${x}:${z}`,
    south: `h:${x}:${z + 1}`,
    west: `v:${x}:${z}`,
    east: `v:${x + 1}:${z}`,
  }[side];
}

export function createHearthfoldCaveInterior({ seed, cols, rows, kind, exits }) {
  if (!Number.isInteger(cols) || !Number.isInteger(rows) || cols < 5 || rows < 5)
    throw new Error('A Hearthfold cave requires at least a 5-square map');
  const cavern = normalizeCavernRecipe({ version: 7, kind, seed, exits, entranceWidth: 2 });
  const heights = Array.from({ length: rows }, () => Array(cols).fill(8));
  const width = Math.floor((cols - 2) / 2);
  const depth = Math.floor((rows - 2) / 2);
  const trims =
    Math.min(width, depth) < 5
      ? [0, 0, 0, 0]
      : Array.from({ length: 4 }, (_, corner) => 1 + (hash32(`${seed}:${corner}:cave-corner`) % 2));
  for (let z = 0; z < depth; z++)
    for (let x = 0; x < width; x++) {
      if (
        x + z < trims[0] ||
        width - 1 - x + z < trims[1] ||
        x + depth - 1 - z < trims[2] ||
        width - 1 - x + depth - 1 - z < trims[3]
      )
        continue;
      for (let dz = 0; dz < 2; dz++)
        for (let dx = 0; dx < 2; dx++) heights[1 + z * 2 + dz][1 + x * 2 + dx] = CAVERN_FLOOR_LEVEL;
    }
  if (Math.min(width, depth) >= 8) {
    const sides = [...DIRECTIONS].sort(
      (a, b) => hash32(`${seed}:${a.side}:cave-inset`) - hash32(`${seed}:${b.side}:cave-inset`)
    );
    const count = 2 + (hash32(`${seed}:cave-inset-count`) % 2);
    for (const { side } of sides.slice(0, count)) {
      const horizontal = side === 'north' || side === 'south';
      const length = horizontal ? width : depth;
      const entrances = exits.includes(side)
        ? cavernEntranceCells(side, cols, rows, undefined, cavern.entranceWidth)
        : [];
      const reserved = entrances.map((cell) => (horizontal ? cell.x : cell.z));
      const candidates = [];
      for (
        let along = Math.floor(length / 4) + 1;
        along <= Math.ceil((length * 3) / 4) - 1;
        along++
      ) {
        const x = horizontal ? along : side === 'west' ? 0 : width - 1;
        const z = horizontal ? (side === 'north' ? 0 : depth - 1) : along;
        const cells = [
          [1 + x * 2, 1 + z * 2],
          [2 + x * 2, 1 + z * 2],
          [1 + x * 2, 2 + z * 2],
          [2 + x * 2, 2 + z * 2],
        ];
        if (
          cells.some(([gx, gz]) => heights[gz][gx] !== CAVERN_FLOOR_LEVEL) ||
          cells.some(([gx, gz]) =>
            reserved.some((entry) => Math.abs((horizontal ? gx : gz) - entry) <= 2)
          )
        )
          continue;
        candidates.push({ cells, rank: hash32(`${seed}:${side}:${along}:cave-inset`) });
      }
      candidates.sort((a, b) => a.rank - b.rank);
      if (candidates.length) for (const [x, z] of candidates[0].cells) heights[z][x] = 8;
    }
  }
  for (const { x, z } of cavernRecipeEntrances(cavern, cols, rows))
    heights[z][x] = CAVERN_FLOOR_LEVEL;
  return { heights, cavern, geometry: { version: 1, volumes: [] } };
}

function addEntranceSolids(interior, feetPerLevel) {
  const { cavern, heights } = interior;
  if (!cavern.exits.length) return interior;
  const rows = heights.length;
  const cols = heights[0].length;
  const floor = CAVERN_FLOOR_LEVEL * feetPerLevel;
  const top = floor + Math.ceil(((8 - CAVERN_FLOOR_LEVEL) * feetPerLevel) / 10) * 10;
  const geometry = new TerrainGeometry({
    widthFeet: cols * 5,
    depthFeet: rows * 5,
    getTerrainHeightFeet: (x, z) => heights[Math.floor(z / 5)][Math.floor(x / 5)] * feetPerLevel,
  });
  geometry.load(interior.geometry);
  for (const side of cavern.exits) {
    const horizontal = side === 'north' || side === 'south';
    const cells = cavernEntranceCells(side, cols, rows, undefined, cavern.entranceWidth);
    const start = Math.min(...cells.map((cell) => (horizontal ? cell.x : cell.z))) * 5;
    const line = 1 + 2 * Math.floor(((horizontal ? rows : cols) - 2) / 2);
    const acrossMin = side === 'north' || side === 'west' ? 0 : line * 5;
    const acrossMax = side === 'north' || side === 'west' ? 5 : (horizontal ? rows : cols) * 5;
    const add = (name, alongMin, alongMax, bottom) =>
      geometry.addSolid({
        id: `generated-hearthfold-cave-opening-${side}-${name}`,
        layerId: 'ground',
        source: 'generated',
        materialRole: 'rock',
        bounds: horizontal
          ? {
              min: { x: alongMin, y: bottom, z: acrossMin },
              max: { x: alongMax, y: top, z: acrossMax },
            }
          : {
              min: { x: acrossMin, y: bottom, z: alongMin },
              max: { x: acrossMax, y: top, z: alongMax },
            },
      });
    add('left', start, start + 1.75, floor);
    add('right', start + 8.25, start + 10, floor);
    add('lintel', start + 1.75, start + 8.25, floor + 7.1);
  }
  return { ...interior, geometry: geometry.save() };
}

function addTerraceLedges(placements, cells, heights, seed, biomeKey) {
  const occupied = new Set(cells.map(([x, z]) => `${x}:${z}`));
  const edges = new Map();
  for (const [x, z] of cells)
    for (const direction of DIRECTIONS) {
      const nx = x + direction.dx;
      const nz = z + direction.dz;
      if (occupied.has(`${nx}:${nz}`) || (heights[nz]?.[nx] ?? 10) > CAVERN_FLOOR_MAX_LEVEL)
        continue;
      const horizontal = direction.dz !== 0;
      const line = horizontal ? z + (direction.dz > 0 ? 1 : 0) : x + (direction.dx > 0 ? 1 : 0);
      const along = horizontal ? x : z;
      edges.set(edgeKey(x, z, direction.side), { x, z, line, along, direction });
    }

  const add = (edge, modelKey, offsetX, offsetZ, angleRadians) =>
    placements.push({
      generatedBiome: true,
      biomeKey,
      biomeSeed: seed,
      type: 'plant',
      variantKey: modelKey,
      modelKey,
      placeableId: modelKey,
      gridX: edge.x,
      gridY: edge.z,
      gridOffsetX: offsetX,
      gridOffsetY: offsetZ,
      angleRadians,
      authoredWallScale: true,
      heightOffsetLevels: CAVERN_FLOOR_LEVEL - heights[edge.z][edge.x],
      alignCaveFloor: true,
    });

  const used = new Set();
  const vertices = new Set();
  for (const [x, z] of cells)
    for (const [vx, vz] of [
      [x, z],
      [x + 1, z],
      [x, z + 1],
      [x + 1, z + 1],
    ])
      vertices.add(`${vx}:${vz}`);
  for (const vertex of vertices) {
    const [vx, vz] = vertex.split(':').map(Number);
    const quadrants = [
      { x: vx - 1, z: vz - 1, dx: -1, dz: -1 },
      { x: vx, z: vz - 1, dx: 1, dz: -1 },
      { x: vx - 1, z: vz, dx: -1, dz: 1 },
      { x: vx, z: vz, dx: 1, dz: 1 },
    ].filter(({ x, z }) => occupied.has(`${x}:${z}`));
    if (quadrants.length !== 1) continue;
    const target = quadrants[0];
    const horizontal = `h:${target.x}:${vz}`;
    const vertical = `v:${vx}:${target.z}`;
    const edge = edges.get(horizontal);
    if (!edge || !edges.has(vertical)) continue;
    const turns = [
      [1, -1],
      [-1, -1],
      [-1, 1],
      [1, 1],
    ].findIndex(([dx, dz]) => dx === target.dx && dz === target.dz);
    if (turns < 0) throw new Error('A cave ledge corner has an invalid orientation');
    for (const axis of ['x', 'z'])
      add(
        edge,
        `hearthfold-cave-ledge-corner-${axis}`,
        vx - edge.x - 0.5,
        vz - edge.z - 0.5,
        (turns * Math.PI) / 2
      );
    used.add(horizontal);
    used.add(vertical);
  }

  const runs = new Map();
  for (const [key, edge] of edges) {
    if (used.has(key)) continue;
    const first = Math.floor(edge.along / 2) * 2;
    const run = `${edge.direction.side}:${edge.line}:${first}`;
    if (!runs.has(run)) runs.set(run, []);
    runs.get(run).push(edge);
  }
  for (const cells of runs.values()) {
    cells.sort((a, b) => a.along - b.along);
    const original = cells[0];
    const direction = DIRECTIONS.find(
      ({ dx, dz }) => dx === -original.direction.dx && dz === -original.direction.dz
    );
    const edge = {
      ...original,
      x: original.x + original.direction.dx,
      z: original.z + original.direction.dz,
    };
    const full = cells.length === 2;
    const right = (edge.along % 2 === 1) !== ['south', 'west'].includes(direction.side);
    const part = full ? 'full' : right ? 'right' : 'left';
    const alongOffset = full || edge.along % 2 === 0 ? 0.5 : -0.5;
    const horizontal = direction.dz !== 0;
    add(
      edge,
      `hearthfold-cave-ledge-straight-${part}`,
      horizontal ? alongOffset : direction.dx * 0.5,
      horizontal ? direction.dz * 0.5 : alongOffset,
      direction.angle
    );
  }
}

export function addHearthfoldCaveTerrace(interior, { seed, feetPerLevel, biomeKey }) {
  if (!Number.isFinite(feetPerLevel) || feetPerLevel <= 0)
    throw new Error('A Hearthfold cave terrace requires a valid elevation scale');
  interior = addEntranceSolids(interior, feetPerLevel);
  if ((hash32(`${seed}:hearthfold-cave-tier`) & 1) !== 0) return interior;
  const heights = interior.heights.map((row) => [...row]);
  const rows = heights.length;
  const cols = heights[0].length;
  const routes = [
    ...cavernRecipeRoutes(interior.cavern, cols, rows, (x, z) => heights[z][x]).flatMap(
      ({ cells }) => cells
    ),
    ...cavernRecipeEntrances(interior.cavern, cols, rows),
  ];
  const reserved = new Set(routes.map(({ x, z }) => `${x}:${z}`));
  const existing = interior.geometry.volumes.filter((volume) => volume.operation === 'add');
  const styles = [
    [
      [4, 4],
      [4, 6],
      [6, 4],
      [2, 4],
      [4, 2],
      [6, 6],
    ],
    [6, 8, 10, 12, 14].flatMap((length) => [
      [length, 2],
      [2, length],
      [length, 4],
      [4, length],
    ]),
  ];
  const preferred = hash32(`${seed}:hearthfold-cave-tier-style`) & 1;
  const desiredLength = 6 + 2 * (hash32(`${seed}:hearthfold-cave-tier-length`) % 5);
  const candidates = [];
  for (const style of [preferred, 1 - preferred]) {
    for (const [width, depth] of styles[style])
      for (let z = 1; z + depth < rows; z++)
        for (let x = 1; x + width < cols; x++) {
          const platform = Array.from({ length: width * depth }, (_, index) => [
            x + (index % width),
            z + Math.floor(index / width),
          ]);
          if (
            platform.some(
              ([gx, gz]) =>
                heights[gz][gx] > CAVERN_FLOOR_MAX_LEVEL ||
                reserved.has(`${gx}:${gz}`) ||
                existing.some(
                  ({ bounds }) =>
                    gx * 5 < bounds.max.x &&
                    (gx + 1) * 5 > bounds.min.x &&
                    gz * 5 < bounds.max.z &&
                    (gz + 1) * 5 > bounds.min.z
                )
            )
          )
            continue;
          const sides = [
            Array.from({ length: width }, (_, offset) => [x + offset, z - 1]),
            Array.from({ length: width }, (_, offset) => [x + offset, z + depth]),
            Array.from({ length: depth }, (_, offset) => [x - 1, z + offset]),
            Array.from({ length: depth }, (_, offset) => [x + width, z + offset]),
          ];
          const rock = ([gx, gz]) => (heights[gz]?.[gx] ?? 10) > CAVERN_FLOOR_MAX_LEVEL;
          if (
            style === 0
              ? sides.some((side) => side.some(rock)) ||
                Math.abs(x + width / 2 - cols / 2) >= 8 ||
                Math.abs(z + depth / 2 - rows / 2) >= 8
              : !sides.some((side) => side.length >= 6 && side.every(rock))
          )
            continue;
          candidates.push({
            x,
            z,
            width,
            depth,
            platform,
            lengthDistance: style === 1 ? Math.abs(Math.max(width, depth) - desiredLength) : 0,
            rank: hash32(`${seed}:${x}:${z}:${width}:${depth}:hearthfold-terrace`),
          });
        }
    if (candidates.length) break;
  }
  if (!candidates.length) return interior;
  candidates.sort((a, b) => a.lengthDistance - b.lengthDistance || a.rank - b.rank);
  const { x, z, width, depth, platform } = candidates[0];
  const floor = CAVERN_FLOOR_LEVEL * feetPerLevel;
  const geometry = new TerrainGeometry({
    widthFeet: cols * 5,
    depthFeet: rows * 5,
    getTerrainHeightFeet: (px, pz) =>
      heights[Math.floor(pz / 5)][Math.floor(px / 5)] * feetPerLevel,
  });
  geometry.load(interior.geometry);
  geometry.addSolid({
    id: 'generated-hearthfold-cave-terrace-platform',
    layerId: 'ground',
    source: 'generated',
    materialRole: 'rock',
    bounds: {
      min: { x: x * 5, y: floor - 0.5, z: z * 5 },
      max: { x: (x + width) * 5, y: floor + 10, z: (z + depth) * 5 },
    },
  });
  const placements = [];
  for (let dz = 0; dz < depth; dz += 2)
    for (let dx = 0; dx < width; dx += 2) {
      const modelKey = 'hearthfold-cave-floor-a-plain';
      placements.push({
        generatedBiome: true,
        biomeKey,
        biomeSeed: seed,
        type: 'plant',
        variantKey: modelKey,
        modelKey,
        placeableId: modelKey,
        gridX: x + dx,
        gridY: z + dz,
        gridOffsetX: 0.5,
        gridOffsetY: 0.5,
        angleRadians: 0,
        heightOffsetLevels: 10 / feetPerLevel,
        alignCaveFloor: true,
      });
    }
  addTerraceLedges(placements, platform, heights, seed, biomeKey);
  return { ...interior, heights, geometry: geometry.save(), placements };
}
