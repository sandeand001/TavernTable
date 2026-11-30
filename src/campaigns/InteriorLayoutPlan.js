import { GRID_CONFIG } from '../config/GameConstants.js';
import { PLANNED_INTERIOR_BIOMES } from '../config/biome/BiomeConstants.js';
import {
  CAVERN_SIDES as SIDES,
  oppositeCavernSide as oppositeSide,
} from '../terrain/generation/CavernInteriors.js';
import {
  interiorAreaContains,
  interiorAreasOverlap,
  interiorWallPosition,
  validInteriorAreaShape,
  validInteriorWallCoordinate,
} from './InteriorAreaShape.js';

const CELL_FEET = 5;
const MAX_AREAS = 128;
const MAX_CONNECTIONS = 2000;
const MAX_COORDINATE = 1000000;
const HORIZONTAL = ['door', 'passage'];
export const INTERIOR_VERTICAL_CONNECTION_KINDS = Object.freeze([
  'stairs',
  'spiral-stairs',
  'ladder',
  'rope',
  'ramp',
  'trap-door',
]);
export const INTERIOR_ALIGNED_SHAFT_KINDS = Object.freeze(['ladder', 'rope', 'trap-door']);
export const INTERIOR_DIRECTIONAL_CONNECTION_KINDS = Object.freeze([
  'stairs',
  'spiral-stairs',
  'ramp',
]);

const record = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const only = (value, keys) =>
  record(value) && Object.keys(value).every((key) => keys.includes(key));
const identifier = (value) =>
  typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9:._-]{0,299}$/.test(value);
const optionalName = (value) =>
  value === undefined || (typeof value === 'string' && !!value.trim() && value.length <= 100);
const increment = (value, min, max) =>
  Number.isSafeInteger(value) && value >= min && value <= max && value % CELL_FEET === 0;
const fail = (message) => {
  throw new Error(`Interior layout: ${message}`);
};

export function isInteriorFloorGridSize(value) {
  return (
    only(value, ['cols', 'rows']) &&
    Number.isInteger(value.cols) &&
    Number.isInteger(value.rows) &&
    value.cols >= GRID_CONFIG.MIN_COLS &&
    value.cols <= GRID_CONFIG.MAX_COLS &&
    value.rows >= GRID_CONFIG.MIN_ROWS &&
    value.rows <= GRID_CONFIG.MAX_ROWS
  );
}

export function interiorAreaBiome(plan, area, defaultBiome) {
  const floor = plan.floors.find((entry) => entry.id === area.floorId);
  const biomeKey = area.biomeKey ?? floor?.biomeKey ?? defaultBiome;
  if (!PLANNED_INTERIOR_BIOMES.includes(biomeKey))
    fail('choose a supported interior biome for each room');
  return biomeKey;
}

export function preserveLegacyInteriorBiomes(plan, layout, maps) {
  const result = JSON.parse(JSON.stringify(plan));
  if (layout.defaultBiome !== undefined) return result;
  const defaultBiome = maps.find(({ id }) => id === layout.areas[0].mapId).terrain.biome;
  for (const { areaId, mapId } of layout.areas) {
    const previous = layout.plan.areas.find(({ id }) => id === areaId);
    const next = result.areas.find(({ id }) => id === areaId);
    if (!previous || !next) continue;
    const oldFloor = layout.plan.floors.find(({ id }) => id === previous.floorId);
    const newFloor = result.floors.find(({ id }) => id === next.floorId);
    const biome = maps.find(({ id }) => id === mapId).terrain.biome;
    if (
      previous.biomeKey === undefined &&
      oldFloor.biomeKey === undefined &&
      next.biomeKey === undefined &&
      newFloor.biomeKey === undefined &&
      biome !== defaultBiome
    )
      next.biomeKey = biome;
  }
  return result;
}

export function isAlignedInteriorFloorConnection(plan, connection) {
  if (!INTERIOR_VERTICAL_CONNECTION_KINDS.includes(connection.kind)) return true;
  const [first, second] = connection.ends;
  const a = plan.areas.find((area) => area.id === first?.areaId);
  const b = plan.areas.find((area) => area.id === second?.areaId);
  return !!(
    a &&
    b &&
    a.xFeet + first.xFeet === b.xFeet + second.xFeet &&
    a.zFeet + first.zFeet === b.zFeet + second.zFeet
  );
}

export function isAlignedShaftConnection(plan, connection) {
  return (
    !INTERIOR_ALIGNED_SHAFT_KINDS.includes(connection.kind) ||
    isAlignedInteriorFloorConnection(plan, connection)
  );
}

export function validateShaftAlignment(plan, connections = plan.connections) {
  if (connections.some((connection) => !isAlignedShaftConnection(plan, connection)))
    fail('align ladder, rope and trap-door positions on the same five-foot square across floors');
}

export function validateAlignedFloorConnections(plan, connections = plan.connections) {
  if (connections.some((connection) => !isAlignedInteriorFloorConnection(plan, connection)))
    fail('align floor connection positions on the same five-foot square across floors');
}

export function validateInteriorLayout(plan, { requireComplete = true } = {}) {
  if (typeof requireComplete !== 'boolean') fail('choose whether the layout must be complete');
  if (
    !only(plan, ['version', 'floors', 'areas', 'connections']) ||
    plan.version !== 1 ||
    !Array.isArray(plan.floors) ||
    !plan.floors.length ||
    plan.floors.length > MAX_AREAS ||
    !Array.isArray(plan.areas) ||
    plan.areas.length > MAX_AREAS ||
    !Array.isArray(plan.connections) ||
    plan.connections.length > MAX_CONNECTIONS
  )
    fail('choose a valid versioned layout');

  const floors = new Map();
  const elevations = new Set();
  for (const floor of plan.floors) {
    if (
      !only(floor, ['id', 'name', 'elevationFeet', 'gridSize', 'biomeKey']) ||
      !identifier(floor.id) ||
      floors.has(floor.id) ||
      !optionalName(floor.name) ||
      (floor.biomeKey !== undefined && !PLANNED_INTERIOR_BIOMES.includes(floor.biomeKey)) ||
      !Number.isFinite(floor.elevationFeet) ||
      Math.abs(floor.elevationFeet) > MAX_COORDINATE ||
      elevations.has(floor.elevationFeet)
    )
      fail('choose distinct floors with valid elevations');
    if (floor.gridSize !== undefined && !isInteriorFloorGridSize(floor.gridSize))
      fail('choose a valid floor size in whole grid squares');
    floors.set(floor.id, floor);
    elevations.add(floor.elevationFeet);
  }

  const areas = new Map();
  const maxWidth = GRID_CONFIG.MAX_COLS * CELL_FEET;
  const maxDepth = GRID_CONFIG.MAX_ROWS * CELL_FEET;
  for (const area of plan.areas) {
    if (
      !only(area, [
        'id',
        'name',
        'kind',
        'floorId',
        'xFeet',
        'zFeet',
        'widthFeet',
        'depthFeet',
        'biomeKey',
        'shape',
      ]) ||
      !identifier(area.id) ||
      areas.has(area.id) ||
      !optionalName(area.name) ||
      (area.biomeKey !== undefined &&
        area.biomeKey !== null &&
        !PLANNED_INTERIOR_BIOMES.includes(area.biomeKey)) ||
      (area.kind !== undefined && !['room', 'corridor'].includes(area.kind)) ||
      !floors.has(area.floorId)
    )
      fail('choose a valid room and floor');
    if (
      !increment(area.xFeet, -MAX_COORDINATE, MAX_COORDINATE) ||
      !increment(area.zFeet, -MAX_COORDINATE, MAX_COORDINATE) ||
      !increment(area.widthFeet, CELL_FEET, maxWidth) ||
      !increment(area.depthFeet, CELL_FEET, maxDepth) ||
      area.xFeet + area.widthFeet > MAX_COORDINATE ||
      area.zFeet + area.depthFeet > MAX_COORDINATE
    )
      fail('room position and size must use valid five-foot increments');
    if (!validInteriorAreaShape(area))
      fail('room shapes must be connected and use valid five-foot dimensions');
    const gridSize = floors.get(area.floorId).gridSize;
    if (
      gridSize &&
      (area.xFeet < 0 ||
        area.zFeet < 0 ||
        area.xFeet + area.widthFeet > gridSize.cols * CELL_FEET ||
        area.zFeet + area.depthFeet > gridSize.rows * CELL_FEET)
    )
      fail('rooms must fit within their floor size');
    if (
      [...areas.values()].some(
        (other) => other.floorId === area.floorId && interiorAreasOverlap(area, other)
      )
    )
      fail('rooms on the same floor cannot overlap');
    areas.set(area.id, area);
  }

  const adjacency = new Map([...areas.keys()].map((id) => [id, new Set()]));
  const connectionIds = new Set();
  const openings = new Set();
  let outsideEntrances = 0;
  const wallEnd = (end) => {
    const area = areas.get(end?.areaId);
    if (
      !only(end, ['areaId', 'side', 'offsetFeet', 'wallFeet']) ||
      !area ||
      !SIDES.includes(end.side)
    )
      fail('choose a valid room wall');
    const length = ['north', 'south'].includes(end.side) ? area.widthFeet : area.depthFeet;
    const extent = ['north', 'south'].includes(end.side) ? area.depthFeet : area.widthFeet;
    if (!increment(end.offsetFeet, 0, length - CELL_FEET))
      fail('wall openings must use five-foot increments within the room');
    if (
      !validInteriorWallCoordinate(area, end) ||
      ((area.shape || end.wallFeet !== undefined) && interiorWallPosition(area, end) === null)
    )
      fail('choose an exposed room wall for the opening');
    const wall = end.wallFeet ?? (['north', 'west'].includes(end.side) ? 0 : extent);
    const key = `${end.areaId}:${end.side}:${wall}:${end.offsetFeet}`;
    if (openings.has(key)) fail('a wall opening is already connected');
    openings.add(key);
    return area;
  };
  const floorEnd = (end) => {
    const area = areas.get(end?.areaId);
    if (!only(end, ['areaId', 'xFeet', 'zFeet']) || !area)
      fail('choose a valid room for the floor connection');
    if (
      !increment(end.xFeet, 0, area.widthFeet - CELL_FEET) ||
      !increment(end.zFeet, 0, area.depthFeet - CELL_FEET) ||
      !interiorAreaContains(area, end.xFeet + CELL_FEET / 2, end.zFeet + CELL_FEET / 2)
    )
      fail('floor connection locations must use five-foot increments inside each room');
    return area;
  };

  for (const connection of plan.connections) {
    if (
      !only(connection, ['id', 'kind', 'ends', 'downDirection', 'oneWay', 'stairProfile']) ||
      !identifier(connection.id) ||
      connectionIds.has(connection.id) ||
      (connection.downDirection !== undefined &&
        (!INTERIOR_DIRECTIONAL_CONNECTION_KINDS.includes(connection.kind) ||
          !SIDES.includes(connection.downDirection))) ||
      (connection.stairProfile !== undefined &&
        (connection.kind !== 'stairs' || connection.stairProfile !== 'hearthfold-straight')) ||
      (connection.kind === 'portal'
        ? typeof connection.oneWay !== 'boolean'
        : connection.oneWay !== undefined) ||
      !Array.isArray(connection.ends)
    )
      fail('choose a valid connection');
    connectionIds.add(connection.id);
    if (connection.kind === 'outside') {
      if (connection.ends.length !== 1) fail('an outside entrance needs one room wall');
      wallEnd(connection.ends[0]);
      outsideEntrances++;
      continue;
    }
    if (connection.ends.length !== 2) fail('each connection needs two rooms');
    const [first, second] = connection.ends;
    let a;
    let b;
    if (connection.kind === 'portal') {
      const portalEnd = (end) => {
        if (end?.areaId !== undefined) return floorEnd(end);
        const external = only(end, ['mapId', 'xFeet', 'zFeet']) && identifier(end.mapId);
        const outside =
          only(end, ['outside', 'gridSize', 'xFeet', 'zFeet']) &&
          end.outside === true &&
          isInteriorFloorGridSize(end.gridSize);
        if (
          (!external && !outside) ||
          !increment(end?.xFeet, 0, MAX_COORDINATE) ||
          !increment(end?.zFeet, 0, MAX_COORDINATE) ||
          (outside &&
            (end.xFeet >= end.gridSize.cols * CELL_FEET ||
              end.zFeet >= end.gridSize.rows * CELL_FEET))
        )
          fail('choose a valid five-foot portal destination on a campaign or outside map');
        return null;
      };
      a = portalEnd(first);
      b = portalEnd(second);
      if (!a && !b) fail('a planned portal needs at least one interior room');
      if (!a || !b) outsideEntrances++;
      else if (a.id === b.id && first.xFeet === second.xFeet && first.zFeet === second.zFeet)
        fail('portal entrances and exits must use distinct positions');
      else if (a.id !== b.id) {
        adjacency.get(a.id).add(b.id);
        adjacency.get(b.id).add(a.id);
      }
      continue;
    } else if (HORIZONTAL.includes(connection.kind)) {
      a = wallEnd(first);
      b = wallEnd(second);
      if (a.id === b.id || a.floorId !== b.floorId)
        fail('a wall connection must join two rooms on the same floor');
      if (oppositeSide(first.side) !== second.side)
        fail('connected walls must face opposite directions');
    } else if (INTERIOR_VERTICAL_CONNECTION_KINDS.includes(connection.kind)) {
      a = floorEnd(first);
      b = floorEnd(second);
      if (a.id === b.id || a.floorId === b.floorId)
        fail('a floor connection must join rooms on different floors');
      if (
        connection.downDirection !== undefined &&
        !isAlignedInteriorFloorConnection(plan, connection)
      )
        fail('align floor connection positions on the same five-foot square across floors');
    } else {
      fail('choose a supported connection type');
    }
    adjacency.get(a.id).add(b.id);
    adjacency.get(b.id).add(a.id);
  }

  if (!requireComplete) return plan;
  if (!areas.size) fail('add at least one room before generating');
  for (const floor of floors.values()) {
    if (![...areas.values()].some((area) => area.floorId === floor.id))
      fail('each floor needs at least one room');
  }
  if (areas.size === 1 && outsideEntrances === 0) fail('a single room needs an outside entrance');
  const visited = new Set();
  const queue = [areas.keys().next().value];
  for (let index = 0; index < queue.length; index++) {
    const id = queue[index];
    if (visited.has(id)) continue;
    visited.add(id);
    for (const neighbor of adjacency.get(id)) if (!visited.has(neighbor)) queue.push(neighbor);
  }
  if (visited.size !== areas.size) fail('connect all rooms and floors before generating');
  return plan;
}
