import { GRID_CONFIG } from '../config/GameConstants.js';
import {
  CAVERN_BIOME_KEYS,
  DUNGEON_ROOM_COUNT,
  PLANNED_INTERIOR_BIOMES,
  dungeonRoomCapacity,
} from '../config/biome/BiomeConstants.js';
import {
  createDungeonLayout,
  sharedRectangleBoundary,
} from '../terrain/generation/DungeonLayouts.js';
import { createSeededRNG, hash32 } from '../utils/SeededRNG.js';
import {
  INTERIOR_DIRECTIONAL_CONNECTION_KINDS,
  INTERIOR_VERTICAL_CONNECTION_KINDS,
  isInteriorFloorGridSize,
  validateInteriorLayout,
} from './InteriorLayoutPlan.js';
import { canFitInteriorStairs } from './InteriorStairGeometry.js';

const CELL_FEET = 5;

function wallEnds(a, b, edge) {
  const slot = edge.start + Math.floor((edge.end - edge.start) / 2);
  const sides =
    edge.axis === 'vertical'
      ? a.xFeet + a.widthFeet === b.xFeet
        ? ['east', 'west']
        : ['west', 'east']
      : a.zFeet + a.depthFeet === b.zFeet
        ? ['south', 'north']
        : ['north', 'south'];
  return [a, b].map((area, index) => {
    const side = sides[index];
    const start = ['north', 'south'].includes(side) ? area.xFeet : area.zFeet;
    return { areaId: area.id, side, offsetFeet: slot * CELL_FEET - start };
  });
}

function connectFloor(areas, links, addConnection, passageOnly = false) {
  for (const edge of links) {
    const a = areas[edge.a];
    const b = areas[edge.b];
    addConnection(
      passageOnly || (a.kind === 'corridor' && b.kind === 'corridor') ? 'passage' : 'door',
      wallEnds(a, b, edge)
    );
  }
}

function connectFloors(plan, lower, upper, used, random, addConnection, kind = 'stairs') {
  const candidates = [];
  for (const a of lower)
    for (const b of upper) {
      const left = Math.max(a.xFeet, b.xFeet);
      const right = Math.min(a.xFeet + a.widthFeet, b.xFeet + b.widthFeet);
      const top = Math.max(a.zFeet, b.zFeet);
      const bottom = Math.min(a.zFeet + a.depthFeet, b.zFeet + b.depthFeet);
      for (let z = top; z < bottom; z += CELL_FEET)
        for (let x = left; x < right; x += CELL_FEET) {
          if (used.has(`${a.id}:${x}:${z}`) || used.has(`${b.id}:${x}:${z}`)) continue;
          candidates.push({
            a,
            b,
            x,
            z,
            priority: Number(a.kind !== 'room') + Number(b.kind !== 'room'),
          });
        }
    }
  let selected = null;
  for (const priority of [0, 1, 2]) {
    const suitable = candidates.filter((candidate) => candidate.priority === priority);
    for (let index = suitable.length - 1; index > 0; index--) {
      const other = Math.floor(random() * (index + 1));
      [suitable[index], suitable[other]] = [suitable[other], suitable[index]];
    }
    for (const candidate of suitable) {
      const { a, b, x, z } = candidate;
      const ends = [a, b].map((area) => ({
        areaId: area.id,
        xFeet: x - area.xFeet,
        zFeet: z - area.zFeet,
      }));
      const directions = INTERIOR_DIRECTIONAL_CONNECTION_KINDS.includes(kind)
        ? ['north', 'east', 'south', 'west']
        : [null];
      if (directions.length > 1) {
        const offset = Math.floor(random() * directions.length);
        directions.push(...directions.splice(0, offset));
      }
      for (const downDirection of directions) {
        const attributes = downDirection === null ? {} : { downDirection };
        const trial = {
          ...plan,
          connections: [
            ...plan.connections,
            { id: `candidate-${plan.connections.length + 1}`, kind, ends, ...attributes },
          ],
        };
        if (!canFitInteriorStairs(trial)) continue;
        selected = { ...candidate, ends, attributes };
        break;
      }
      if (selected) break;
    }
    if (selected) break;
  }
  if (!selected && !candidates.length && !['stairs', 'spiral-stairs', 'ramp'].includes(kind))
    throw new Error('There is no shared space for a floor connection');
  if (!selected)
    throw new Error(
      'There is not enough room for physical stairs or ramps; enlarge the grid, reduce room counts, or choose another connector'
    );
  const { a, b, ends, attributes } = selected;
  for (const [area, end] of [
    [a, ends[0]],
    [b, ends[1]],
  ])
    used.add(`${area.id}:${area.xFeet + end.xFeet}:${area.zFeet + end.zFeet}`);
  addConnection(kind, ends, attributes);
}

function cavernPartitions(cols, rows, count, random) {
  const rectangles = [{ x0: 0, z0: 0, x1: cols, z1: rows }];
  while (rectangles.length < count) {
    let chosen = -1;
    let score = -Infinity;
    for (const [index, rectangle] of rectangles.entries()) {
      const width = rectangle.x1 - rectangle.x0;
      const depth = rectangle.z1 - rectangle.z0;
      if (width * depth < 2) continue;
      const candidate = width * depth * (0.75 + random() * 0.5);
      if (candidate > score) {
        chosen = index;
        score = candidate;
      }
    }
    if (chosen < 0) throw new Error('The requested chambers do not fit this grid');
    const rectangle = rectangles[chosen];
    const width = rectangle.x1 - rectangle.x0;
    const depth = rectangle.z1 - rectangle.z0;
    const splitX = depth === 1 || (width > 1 && random() < width / (width + depth));
    const length = splitX ? width : depth;
    const offset = Math.max(1, Math.min(length - 1, Math.floor(length * (0.25 + random() * 0.5))));
    const cut = (splitX ? rectangle.x0 : rectangle.z0) + offset;
    rectangles.splice(
      chosen,
      1,
      splitX ? { ...rectangle, x1: cut } : { ...rectangle, z1: cut },
      splitX ? { ...rectangle, x0: cut } : { ...rectangle, z0: cut }
    );
  }
  return rectangles;
}

function connectCavernFloor(areas, rectangles, random, addConnection) {
  const edges = [];
  for (let a = 0; a < rectangles.length; a++)
    for (let b = a + 1; b < rectangles.length; b++) {
      const edge = sharedRectangleBoundary(rectangles[a], rectangles[b]);
      if (edge) edges.push({ ...edge, a, b });
    }
  for (let index = edges.length - 1; index > 0; index--) {
    const other = Math.floor(random() * (index + 1));
    [edges[index], edges[other]] = [edges[other], edges[index]];
  }
  const parents = areas.map((_, index) => index);
  const root = (index) => {
    while (parents[index] !== index) index = parents[index];
    return index;
  };
  const links = [];
  for (const edge of edges) {
    const a = root(edge.a);
    const b = root(edge.b);
    if (a === b) continue;
    parents[b] = a;
    links.push(edge);
  }
  if (areas.some((_, index) => root(index) !== root(0)))
    throw new Error('The cavern chambers could not be connected on this grid');
  connectFloor(areas, links, addConnection, true);
}

function createCavernInteriorPlan({ cols, rows, seed, floors, connectorKind = 'ramp' }) {
  if (
    !Number.isInteger(cols) ||
    !Number.isInteger(rows) ||
    cols < GRID_CONFIG.MIN_COLS ||
    rows < GRID_CONFIG.MIN_ROWS ||
    cols > GRID_CONFIG.MAX_COLS ||
    rows > GRID_CONFIG.MAX_ROWS
  )
    throw new Error('Choose a valid cavern planning grid');
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff)
    throw new Error('Choose a valid cavern generation seed');
  if (!INTERIOR_VERTICAL_CONNECTION_KINDS.includes(connectorKind))
    throw new Error('Choose a supported automatic floor connector');
  if (
    !Array.isArray(floors) ||
    !floors.length ||
    floors.some(
      (floor) =>
        !floor ||
        typeof floor !== 'object' ||
        Array.isArray(floor) ||
        Object.keys(floor).some(
          (key) => !['id', 'name', 'elevationFeet', 'roomCount', 'gridSize'].includes(key)
        ) ||
        (floor.gridSize !== undefined && !isInteriorFloorGridSize(floor.gridSize)) ||
        !Number.isInteger(floor.roomCount) ||
        floor.roomCount < 1 ||
        floor.roomCount >
          Math.min(128, (floor.gridSize?.cols ?? cols) * (floor.gridSize?.rows ?? rows))
    )
  )
    throw new Error('Choose a supported chamber count for every cavern floor');
  if (floors.reduce((sum, floor) => sum + floor.roomCount, 0) + 1 > 128)
    throw new Error('The requested chambers and outside entrance exceed the area limit');
  const ordered = [...floors].sort((a, b) => a.elevationFeet - b.elevationFeet);
  const plan = {
    version: 1,
    floors: ordered.map(({ id, name, elevationFeet, gridSize }) => ({
      id,
      ...(name === undefined ? {} : { name }),
      elevationFeet,
      ...(gridSize === undefined ? {} : { gridSize: { ...gridSize } }),
    })),
    areas: [],
    connections: [],
  };
  validateInteriorLayout(plan, { requireComplete: false });
  const byFloor = new Map();
  const addConnection = (kind, ends, attributes = {}) =>
    plan.connections.push({
      id: `connection-${plan.connections.length + 1}`,
      kind,
      ends,
      ...attributes,
    });
  for (const [floorIndex, floor] of ordered.entries()) {
    const random = createSeededRNG(hash32(`interior-cavern:${seed}:${floor.id}`), 1253);
    const size = floor.gridSize ?? { cols, rows };
    const rectangles = cavernPartitions(size.cols, size.rows, floor.roomCount, random);
    const areas = rectangles.map((rectangle, index) => ({
      id: `chamber-${floorIndex + 1}-${index + 1}`,
      name: `Chamber ${floorIndex + 1}-${index + 1}`,
      floorId: floor.id,
      kind: 'room',
      xFeet: rectangle.x0 * CELL_FEET,
      zFeet: rectangle.z0 * CELL_FEET,
      widthFeet: (rectangle.x1 - rectangle.x0) * CELL_FEET,
      depthFeet: (rectangle.z1 - rectangle.z0) * CELL_FEET,
    }));
    plan.areas.push(...areas);
    byFloor.set(floor.id, areas);
    connectCavernFloor(areas, rectangles, random, addConnection);
  }
  const entranceFloor = ordered.reduce((closest, floor) =>
    Math.abs(floor.elevationFeet) < Math.abs(closest.elevationFeet) ? floor : closest
  );
  const entrance = byFloor.get(entranceFloor.id).find((area) => area.xFeet === 0);
  if (!entrance) throw new Error('The cavern layout has no outside entrance');
  addConnection('outside', [
    {
      areaId: entrance.id,
      side: 'west',
      offsetFeet: Math.floor((entrance.depthFeet / CELL_FEET - 1) / 2) * CELL_FEET,
    },
  ]);
  const used = new Set();
  const random = createSeededRNG(seed, 1679);
  for (let index = 1; index < ordered.length; index++)
    connectFloors(
      plan,
      byFloor.get(ordered[index - 1].id),
      byFloor.get(ordered[index].id),
      used,
      random,
      addConnection,
      connectorKind
    );
  return validateInteriorLayout(plan);
}

export function createAutomaticInteriorPlan({ biomeKey, ...options } = {}) {
  if (!PLANNED_INTERIOR_BIOMES.includes(biomeKey))
    throw new Error('Choose a supported interior biome');
  return CAVERN_BIOME_KEYS.includes(biomeKey)
    ? createCavernInteriorPlan(options)
    : createDungeonInteriorPlan(options);
}

export function createDungeonInteriorPlan({
  cols,
  rows,
  seed,
  floors,
  connectorKind = 'stairs',
} = {}) {
  if (
    !Number.isInteger(cols) ||
    !Number.isInteger(rows) ||
    cols < DUNGEON_ROOM_COUNT.minimumGrid ||
    rows < DUNGEON_ROOM_COUNT.minimumGrid ||
    cols > GRID_CONFIG.MAX_COLS ||
    rows > GRID_CONFIG.MAX_ROWS
  )
    throw new Error('Choose a Dungeon grid of at least 12 by 12 squares within the map limits');
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff)
    throw new Error('Choose a valid Dungeon generation seed');
  if (!INTERIOR_VERTICAL_CONNECTION_KINDS.includes(connectorKind))
    throw new Error('Choose a supported automatic floor connector');
  if (
    !Array.isArray(floors) ||
    !floors.length ||
    floors.some(
      (floor) =>
        !floor ||
        typeof floor !== 'object' ||
        Array.isArray(floor) ||
        Object.keys(floor).some(
          (key) => !['id', 'name', 'elevationFeet', 'roomCount', 'gridSize'].includes(key)
        ) ||
        (floor.gridSize !== undefined &&
          (!isInteriorFloorGridSize(floor.gridSize) ||
            floor.gridSize.cols < DUNGEON_ROOM_COUNT.minimumGrid ||
            floor.gridSize.rows < DUNGEON_ROOM_COUNT.minimumGrid)) ||
        !Number.isInteger(floor.roomCount) ||
        floor.roomCount < DUNGEON_ROOM_COUNT.min ||
        floor.roomCount >
          dungeonRoomCapacity(floor.gridSize?.cols ?? cols, floor.gridSize?.rows ?? rows)
    )
  )
    throw new Error('Choose a supported room count for every Dungeon floor');
  if (floors.reduce((total, floor) => total + floor.roomCount + 1, 0) > 128)
    throw new Error('The requested Dungeon rooms and hallways exceed the area limit');
  const ordered = [...floors].sort((a, b) => a.elevationFeet - b.elevationFeet);
  const plan = {
    version: 1,
    floors: ordered.map(({ id, name, elevationFeet, gridSize }) => ({
      id,
      ...(name === undefined ? {} : { name }),
      elevationFeet,
      ...(gridSize === undefined ? {} : { gridSize: { ...gridSize } }),
    })),
    areas: [],
    connections: [],
  };
  validateInteriorLayout(plan, { requireComplete: false });
  const byFloor = new Map();
  const addConnection = (kind, ends, attributes = {}) =>
    plan.connections.push({
      id: `connection-${plan.connections.length + 1}`,
      kind,
      ends,
      ...attributes,
    });
  for (const [floorIndex, floor] of ordered.entries()) {
    const floorSeed = hash32(`interior-dungeon:${seed}:${floor.id}`);
    const size = floor.gridSize ?? { cols, rows };
    const layout = createDungeonLayout({ ...size, seed: floorSeed, roomCount: floor.roomCount });
    const areas = [
      ...layout.rooms.map((rectangle, index) => ({ rectangle, kind: 'room', index })),
      ...layout.corridors.map((rectangle, index) => ({ rectangle, kind: 'corridor', index })),
    ].map(({ rectangle, kind, index }) => ({
      id: `${kind}-${floorIndex + 1}-${index + 1}`,
      name: `${kind === 'room' ? 'Room' : 'Hallway'} ${floorIndex + 1}-${index + 1}`,
      floorId: floor.id,
      kind,
      xFeet: rectangle.x0 * CELL_FEET,
      zFeet: rectangle.z0 * CELL_FEET,
      widthFeet: (rectangle.x1 - rectangle.x0) * CELL_FEET,
      depthFeet: (rectangle.z1 - rectangle.z0) * CELL_FEET,
    }));
    plan.areas.push(...areas);
    if (plan.areas.length > 128)
      throw new Error('The requested Dungeon rooms and hallways exceed the area limit');
    byFloor.set(floor.id, areas);
    connectFloor(areas, layout.links, addConnection);
  }
  const entranceFloor = ordered.reduce((closest, floor) =>
    Math.abs(floor.elevationFeet) < Math.abs(closest.elevationFeet) ? floor : closest
  );
  const entranceSize = entranceFloor.gridSize ?? { cols, rows };
  const entrances = [];
  for (const area of byFloor.get(entranceFloor.id).filter(({ kind }) => kind === 'corridor')) {
    if (area.xFeet === 0) entrances.push({ area, side: 'west', length: area.depthFeet });
    if (area.xFeet + area.widthFeet === entranceSize.cols * CELL_FEET)
      entrances.push({ area, side: 'east', length: area.depthFeet });
    if (area.zFeet === 0) entrances.push({ area, side: 'north', length: area.widthFeet });
    if (area.zFeet + area.depthFeet === entranceSize.rows * CELL_FEET)
      entrances.push({ area, side: 'south', length: area.widthFeet });
  }
  entrances.sort((a, b) => a.length - b.length);
  const entrance = entrances[0];
  if (!entrance) throw new Error('The Dungeon layout has no outside entrance');
  addConnection('outside', [
    {
      areaId: entrance.area.id,
      side: entrance.side,
      offsetFeet: Math.floor((entrance.length / CELL_FEET - 1) / 2) * CELL_FEET,
    },
  ]);
  const used = new Set();
  const random = createSeededRNG(seed, 1679);
  for (let index = 1; index < ordered.length; index++)
    connectFloors(
      plan,
      byFloor.get(ordered[index - 1].id),
      byFloor.get(ordered[index].id),
      used,
      random,
      addConnection,
      connectorKind
    );
  return validateInteriorLayout(plan);
}
