import {
  CAVERN_BIOME_KEYS,
  PLANNED_CONSTRUCTED_INTERIOR_BIOMES,
  PLANNED_INTERIOR_BIOMES,
} from '../config/biome/BiomeConstants.js';
import {
  createPlannedCavernInterior,
  createCavernInterior,
  normalizeCavernRecipe,
  CAVERN_FLOOR_LEVEL,
  CAVERN_FLOOR_MAX_LEVEL,
  SHAPED_CAVERN_FLOOR_VERSION,
  SHAPED_CAVERN_EXTERIOR_VERSION,
  SHAPED_CAVERN_RECIPE_VERSION,
  PLANNED_CAVERN_HEIGHTFIELD_VERSION,
  cavernFloorElevation,
  cavernRidgeElevation,
  cavernRockColor,
} from '../terrain/generation/CavernInteriors.js';
import { MAX_STEP_HEIGHT_FEET } from '../config/TokenMovementConfig.js';
import { getConstructionAppearance } from '../config/biome/ConstructionPalettes.js';
import { PROTECTED_SCENERY_PACKS } from '../config/assets/BiomeSceneryAssets.js';
import { HEARTHFOLD_DUNGEON_TORCH } from '../config/assets/HearthfoldAssets.js';
import { planBiomePopulation } from '../terrain/flora/BiomePopulation.js';
import { TerrainGeometry } from '../terrain/TerrainGeometry.js';
import { buildSurfaceRange, getSurfaceRoute } from '../terrain/SurfaceNavigation.js';
import { createSeededRNG } from '../utils/SeededRNG.js';
import { darkenColor, lightenColor } from '../utils/color/ColorUtils.js';
import { createShapedInteriorAreaWalls } from './InteriorDungeonWalls.js';
import { validateInteriorLayout } from './InteriorLayoutPlan.js';
import { interiorShaftOpening } from './InteriorShaftGeometry.js';
import { interiorStairLayout } from './InteriorStairGeometry.js';
import {
  interiorAreaCellMask,
  interiorAreaContains,
  interiorMaskRectangles,
  interiorAreaParts,
  interiorWallCell,
  interiorWallGridLocation,
} from './InteriorAreaShape.js';

function constructedMaskGeometry(plan, area, mask, biomeKey, seed) {
  if (mask.every((row) => row.every(Boolean))) return { version: 1, volumes: [] };
  const geometry = new TerrainGeometry({
    widthFeet: area.widthFeet,
    depthFeet: area.depthFeet,
    getTerrainHeightFeet: () => 0,
  });
  const appearance = getConstructionAppearance(biomeKey, seed);
  geometry.addSolid({
    id: `${area.id}:outside:block`,
    layerId: 'ground',
    bounds: {
      min: { x: 0, y: 0, z: 0 },
      max: { x: area.widthFeet, y: 10, z: area.depthFeet },
    },
    materialRole: 'masonry',
    materialColor: appearance.wallColor,
    materialStyle: appearance.wallMaterial,
    source: 'generated',
  });
  for (const [index, rectangle] of interiorMaskRectangles(mask).entries())
    geometry.carve({
      id: `${area.id}:outside:floor:${index}`,
      layerId: 'ground',
      bounds: {
        min: { x: rectangle.minX * 5, y: 0, z: rectangle.minZ * 5 },
        max: { x: rectangle.maxX * 5, y: 10, z: rectangle.maxZ * 5 },
      },
      source: 'generated',
    });
  for (const connection of plan.connections)
    for (const end of connection.ends.filter((entry) => entry.areaId === area.id && entry.side)) {
      const [dx, dz] = {
        north: [0, -1],
        east: [1, 0],
        south: [0, 1],
        west: [-1, 0],
      }[end.side];
      const { x, z } = interiorWallGridLocation(
        { cols: area.widthFeet / 5, rows: area.depthFeet / 5, interiorMask: mask },
        end
      );
      for (let distance = 1; distance <= 2; distance++) {
        const px = x + dx * distance;
        const pz = z + dz * distance;
        if (px < 0 || pz < 0 || px >= area.widthFeet / 5 || pz >= area.depthFeet / 5) continue;
        geometry.carve({
          id: `${area.id}:outside:opening:${connection.id}:${distance}`,
          layerId: 'ground',
          bounds: {
            min: { x: px * 5, y: 0, z: pz * 5 },
            max: { x: (px + 1) * 5, y: 8, z: (pz + 1) * 5 },
          },
          source: 'generated',
        });
      }
    }
  return geometry.save();
}

function gridShapedRoutes(plan, area) {
  const mask = interiorAreaCellMask(area);
  const cols = area.widthFeet / 5;
  const rows = area.depthFeet / 5;
  const targets = interiorAreaParts(area).map((part) => ({
    x: Math.floor((part.xFeet + part.widthFeet / 2) / 5),
    z: Math.floor((part.zFeet + part.depthFeet / 2) / 5),
  }));
  for (const part of interiorAreaParts(area)) {
    if (part.widthFeet !== 5 && part.depthFeet !== 5) continue;
    for (let z = part.zFeet / 5; z < (part.zFeet + part.depthFeet) / 5; z++)
      for (let x = part.xFeet / 5; x < (part.xFeet + part.widthFeet) / 5; x++)
        if (mask[z][x]) targets.push({ x, z });
  }
  for (const connection of plan.connections)
    for (const end of connection.ends.filter((entry) => entry.areaId === area.id)) {
      const cell = end.side ? interiorWallCell(area, end) : { x: end.xFeet / 5, z: end.zFeet / 5 };
      targets.push(cell);
      if (end.side) {
        const [dx, dz] = {
          north: [0, -1],
          east: [1, 0],
          south: [0, 1],
          west: [-1, 0],
        }[end.side];
        const adjacent = { x: cell.x + dx, z: cell.z + dz };
        if (mask[adjacent.z]?.[adjacent.x]) targets.push(adjacent);
      }
    }
  const start = targets[0];
  if (!mask[start.z]?.[start.x]) throw new Error('The room shape has no usable grid center');
  const key = ({ x, z }) => `${x}:${z}`;
  const parents = new Map([[key(start), null]]);
  const queue = [start];
  for (let index = 0; index < queue.length; index++) {
    const current = queue[index];
    for (const [dx, dz] of [
      [1, 0],
      [0, 1],
      [-1, 0],
      [0, -1],
    ]) {
      const next = { x: current.x + dx, z: current.z + dz };
      const id = key(next);
      if (
        next.x < 0 ||
        next.z < 0 ||
        next.x >= cols ||
        next.z >= rows ||
        !mask[next.z][next.x] ||
        parents.has(id)
      )
        continue;
      parents.set(id, current);
      queue.push(next);
    }
  }
  const routes = new Map();
  for (const target of targets) {
    if (!parents.has(key(target)))
      throw new Error('The room pieces and connections need a continuous five-foot grid route');
    let current = target;
    while (current && !routes.has(key(current))) {
      routes.set(key(current), current);
      current = parents.get(key(current));
    }
  }
  return [...routes.values()].map(({ x, z }) => ({
    min: { x: x * 5, z: z * 5 },
    max: { x: (x + 1) * 5, z: (z + 1) * 5 },
  }));
}

export function shapedInteriorRoutes(plan, area, terrain) {
  if (terrain.interiorMask || terrain.cavern?.version === PLANNED_CAVERN_HEIGHTFIELD_VERSION)
    return gridShapedRoutes(plan, area);
  const wall = terrain.geometry.volumes.find((volume) => volume.id === `${area.id}:shape:wall`);
  if (!wall) throw new Error('The shaped room is missing its physical walls');
  const floor = wall.bounds.min.y;
  const geometry = new TerrainGeometry({
    widthFeet: area.widthFeet,
    depthFeet: area.depthFeet,
    getTerrainHeightFeet: () => floor,
  });
  geometry.load({
    version: 2,
    volumes: terrain.geometry.volumes.filter(
      (volume) =>
        volume.id.startsWith(`${area.id}:shape:`) || volume.id.startsWith(`${area.id}:opening:`)
    ),
  });
  const partCells = interiorAreaParts(area).map((part) => ({
    x: Math.floor((part.xFeet + part.widthFeet / 2) / 5),
    z: Math.floor((part.zFeet + part.depthFeet / 2) / 5),
  }));
  const endpoints = plan.connections.flatMap((connection) => {
    return connection.ends
      .filter((entry) => entry.areaId === area.id)
      .map((end) =>
        end.side ? interiorWallCell(area, end) : { x: end.xFeet / 5, z: end.zFeet / 5 }
      );
  });
  const start = partCells[0];
  const support = geometry.findSupport((start.x + 0.5) * 5, (start.z + 0.5) * 5, {
    belowFeet: floor + 1e-6,
    clearanceFeet: 5,
  });
  if (!support || Math.abs(support.heightFeet - floor) > 1e-6)
    throw new Error('The room shape needs a clear, walkable floor');
  const range = buildSurfaceRange({
    geometry,
    start: { gridX: start.x, gridY: start.z, heightFeet: floor },
    speedFeet: Math.max(5, (area.widthFeet * area.depthFeet * 2) / 5),
  });
  const cells = new Map([[`${start.x}:${start.z}`, start]]);
  for (const point of [...partCells, ...endpoints]) {
    const route = getSurfaceRoute(range, point.x, point.z, { heightFeet: floor });
    if (!route)
      throw new Error('The joined room pieces and connections need a clear, walkable route');
    for (const cell of route)
      cells.set(`${cell.gridX}:${cell.gridY}`, { x: cell.gridX, z: cell.gridY });
  }
  return [...cells.values()].map(({ x, z }) => ({
    min: { x: x * 5, z: z * 5 },
    max: { x: (x + 1) * 5, z: (z + 1) * 5 },
  }));
}

function addShapedCavernRelief(area, terrain, routes, seed, feetPerLevel, recipeVersion) {
  if (!(feetPerLevel > 0))
    throw new Error('Natural cavern relief requires a positive terrain elevation scale');
  const rows = terrain.heights.length;
  const cols = terrain.heights[0].length;
  const reserved = new Set(
    routes.map(({ min }) => `${Math.round(min.x / 5)}:${Math.round(min.z / 5)}`)
  );
  const contains = (x, z) =>
    x >= 0 &&
    z >= 0 &&
    x < cols &&
    z < rows &&
    interiorAreaContains(area, (x + 0.5) * 5, (z + 0.5) * 5);
  const directions = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ];
  const amplitude = Math.min(1, MAX_STEP_HEIGHT_FEET / feetPerLevel);
  const random = createSeededRNG(seed, 1957);
  const phaseX = random() * Math.PI * 2;
  const phaseZ = random() * Math.PI * 2;
  if (recipeVersion >= SHAPED_CAVERN_FLOOR_VERSION) {
    // Keep the floor against the room shell and its connection routes level.
    const levelCells = new Set(reserved);
    for (let z = 0; z < rows; z++)
      for (let x = 0; x < cols; x++)
        if (!contains(x, z) || directions.some(([dx, dz]) => !contains(x + dx, z + dz)))
          levelCells.add(`${x}:${z}`);
    const wave = terrain.heights.map((row, z) =>
      row.map((_, x) =>
        Math.round(
          (Math.sin((x + 0.5) * 0.45 + phaseX) + Math.cos((z + 0.5) * 0.45 + phaseZ)) * 0.6
        )
      )
    );
    const free = wave.flatMap((row, z) => row.filter((_, x) => !levelCells.has(`${x}:${z}`)));
    const invert = !free.some((value) => value < 0) && free.some((value) => value > 0);
    for (let z = 0; z < rows; z++)
      for (let x = 0; x < cols; x++) {
        if (levelCells.has(`${x}:${z}`)) {
          terrain.heights[z][x] = CAVERN_FLOOR_LEVEL;
          continue;
        }
        // The shaped wall carve clips terrain above its nominal floor.
        const variation = Math.min(0, invert ? -wave[z][x] : wave[z][x]);
        terrain.heights[z][x] = CAVERN_FLOOR_LEVEL + variation * amplitude;
      }
    return;
  }
  for (let z = 0; z < rows; z++)
    for (let x = 0; x < cols; x++) {
      const variation = Math.round(
        (Math.sin((x + 0.5) * 0.45 + phaseX) + Math.cos((z + 0.5) * 0.45 + phaseZ)) * 0.6
      );
      terrain.heights[z][x] = CAVERN_FLOOR_LEVEL + variation * amplitude;
      if (!contains(x, z) || reserved.has(`${x}:${z}`)) continue;
      const outside = directions.filter(([dx, dz]) => !contains(x + dx, z + dz));
      if (
        outside.length === 1 &&
        outside.every(([dx, dz]) => contains(x - dx, z - dz) && contains(x - dx * 2, z - dz * 2))
      )
        terrain.heights[z][x] = cavernRidgeElevation(x, z, seed);
    }
  for (const { min } of routes)
    terrain.heights[Math.round(min.z / 5)][Math.round(min.x / 5)] = CAVERN_FLOOR_LEVEL;
}

export function createInteriorAreaTerrain(
  plan,
  areaId,
  { biomeKey, seed, recipeVersion, feetPerLevel = 1.5, connectorFixtureVersion = 0 } = {}
) {
  validateInteriorLayout(plan);
  const area = plan.areas.find(({ id }) => id === areaId);
  if (
    !area ||
    !PLANNED_INTERIOR_BIOMES.includes(biomeKey) ||
    !Number.isInteger(seed) ||
    seed < 0 ||
    seed > 0xffffffff ||
    !Number.isFinite(feetPerLevel) ||
    feetPerLevel < 0 ||
    ![0, 1, 2, 3, 4].includes(connectorFixtureVersion)
  )
    throw new Error('Choose a valid planned interior area, biome and seed');
  const cols = area.widthFeet / 5;
  const rows = area.depthFeet / 5;
  const selectedRecipe = recipeVersion ?? PLANNED_CAVERN_HEIGHTFIELD_VERSION;
  let terrain;
  let shapeValidated = false;
  if (!CAVERN_BIOME_KEYS.includes(biomeKey)) {
    const mask = interiorAreaCellMask(area);
    terrain = {
      heights: Array.from({ length: rows }, () => Array(cols).fill(0)),
      geometry: constructedMaskGeometry(plan, area, mask, biomeKey, seed),
      interiorMask: mask,
    };
    gridShapedRoutes(plan, area);
    shapeValidated = true;
  } else {
    const openings = [];
    const landings = new Map();
    for (const connection of plan.connections) {
      for (const end of connection.ends.filter((entry) => entry.areaId === areaId))
        if (end.side) openings.push({ side: end.side, offsetFeet: end.offsetFeet });
        else landings.set(`${end.xFeet}:${end.zFeet}`, { xFeet: end.xFeet, zFeet: end.zFeet });
    }
    const kind = area.kind === 'corridor' ? 'tunnel' : 'chamber';
    if (selectedRecipe === PLANNED_CAVERN_HEIGHTFIELD_VERSION) {
      const original = createCavernInterior({
        biomeKey,
        seed,
        cols: Math.max(5, cols),
        rows: Math.max(5, rows),
        kind,
        exits: [],
        recipeVersion: 7,
        feetPerLevel,
      });
      const offsetX = Math.floor((Math.max(5, cols) - cols) / 2);
      const offsetZ = Math.floor((Math.max(5, rows) - rows) / 2);
      const mask = interiorAreaCellMask(area);
      terrain = {
        heights: original.heights
          .slice(offsetZ, offsetZ + rows)
          .map((row) => row.slice(offsetX, offsetX + cols)),
        geometry: original.geometry,
        cavern: normalizeCavernRecipe({
          version: selectedRecipe,
          kind,
          seed,
          exits: [...new Set(openings.map(({ side }) => side))],
          openings,
          landings: [...landings.values()],
        }),
        interiorMask: mask,
      };
      for (let z = 0; z < rows; z++)
        for (let x = 0; x < cols; x++)
          if (!mask[z][x]) terrain.heights[z][x] = cavernRidgeElevation(x, z, seed);
          else if (terrain.heights[z][x] > CAVERN_FLOOR_MAX_LEVEL)
            terrain.heights[z][x] = cavernFloorElevation(x + offsetX, z + offsetZ, seed);
      const routes = shapedInteriorRoutes(plan, area, terrain);
      for (const { min } of routes) terrain.heights[min.z / 5][min.x / 5] = CAVERN_FLOOR_LEVEL;
      const reserved = new Set(routes.map(({ min }) => `${min.x / 5}:${min.z / 5}`));
      const floorCells = mask.flatMap((row, z) =>
        row.flatMap((inside, x) => (inside ? [{ x, z }] : []))
      );
      if (new Set(floorCells.map(({ x, z }) => terrain.heights[z][x])).size === 1) {
        const free = floorCells.filter(({ x, z }) => !reserved.has(`${x}:${z}`));
        for (let attempt = 1; attempt <= 8 && free.length > 1; attempt++) {
          const alternate = (seed + Math.imul(attempt, 0x9e3779b9)) >>> 0;
          const levels = free.map(({ x, z }) =>
            cavernFloorElevation(x + offsetX, z + offsetZ, alternate)
          );
          if (!levels.some((level) => level !== CAVERN_FLOOR_LEVEL)) continue;
          free.forEach(({ x, z }, index) => {
            terrain.heights[z][x] = levels[index];
          });
          break;
        }
      }
      for (const connection of plan.connections)
        for (const end of connection.ends.filter(
          (entry) => entry.areaId === areaId && entry.side
        )) {
          const cell = interiorWallCell(area, end);
          const [dx, dz] = {
            north: [0, -1],
            east: [1, 0],
            south: [0, 1],
            west: [-1, 0],
          }[end.side];
          const x = cell.x + dx;
          const z = cell.z + dz;
          if (x >= 0 && z >= 0 && x < cols && z < rows) terrain.heights[z][x] = CAVERN_FLOOR_LEVEL;
        }
      shapeValidated = true;
    } else {
      terrain = createPlannedCavernInterior({
        biomeKey,
        seed,
        cols,
        rows,
        kind,
        openings,
        landings: [...landings.values()],
        recipeVersion: selectedRecipe,
        feetPerLevel,
      });
    }
    if (area.shape && selectedRecipe !== PLANNED_CAVERN_HEIGHTFIELD_VERSION) {
      terrain.heights = Array.from({ length: rows }, () => Array(cols).fill(CAVERN_FLOOR_LEVEL));
      terrain.geometry = createShapedInteriorAreaWalls(plan, areaId, {
        biomeKey,
        seed,
        floorFeet: CAVERN_FLOOR_LEVEL * feetPerLevel,
        feetPerLevel,
        recipeVersion: selectedRecipe,
      });
      const routes = shapedInteriorRoutes(plan, area, terrain);
      shapeValidated = true;
      if (selectedRecipe >= 10)
        addShapedCavernRelief(area, terrain, routes, seed, feetPerLevel, selectedRecipe);
    }
  }
  if (area.shape && !shapeValidated) shapedInteriorRoutes(plan, area, terrain);
  if (!connectorFixtureVersion) return terrain;
  const floors = new Map(plan.floors.map((floor) => [floor.id, floor.elevationFeet]));
  const fixtures = plan.connections.flatMap((connection) => {
    if (
      !['ladder', 'rope'].includes(connection.kind) &&
      !(connectorFixtureVersion >= 3 && connection.kind === 'trap-door')
    )
      return [];
    const end = connection.ends.find((entry) => entry.areaId === areaId);
    const otherEnd = connection.ends.find((entry) => entry.areaId !== areaId);
    const other = otherEnd && plan.areas.find(({ id }) => id === otherEnd.areaId);
    if (!end || !other) return [];
    const upper = floors.get(area.floorId) > floors.get(other.floorId);
    if (connection.kind === 'trap-door' && !upper) return [];
    if (upper && connectorFixtureVersion === 1) return [];
    return [
      {
        connection,
        end,
        upper,
        rise: Math.min(10, Math.abs(floors.get(other.floorId) - floors.get(area.floorId))),
      },
    ];
  });
  const stairs =
    connectorFixtureVersion >= 4
      ? plan.connections
          .filter(
            (connection) =>
              ['stairs', 'spiral-stairs', 'ramp'].includes(connection.kind) &&
              connection.ends.some((end) => end.areaId === areaId)
          )
          .map((connection) => ({ connection, layout: interiorStairLayout(plan, connection) }))
      : [];
  if (!fixtures.length && !stairs.length) return terrain;
  if (CAVERN_BIOME_KEYS.includes(biomeKey)) {
    for (const { layout } of stairs) {
      const end = layout.lowerAreaId === areaId ? layout.lower : layout.upper;
      const level = terrain.heights[end.zFeet / 5][end.xFeet / 5];
      const bounds =
        layout.lowerAreaId === areaId
          ? layout.steps.map((step) => step.bounds)
          : [layout.upperOpening];
      const path = layout.lowerAreaId === areaId ? layout.lowerPath : layout.upperPath;
      const clearance = path.map(({ x, z }) => ({
        min: { x: x - 2.5, z: z - 2.5 },
        max: { x: x + 2.5, z: z + 2.5 },
      }));
      for (const box of [...bounds, ...clearance])
        for (
          let z = Math.max(0, Math.floor(box.min.z / 5));
          z <= Math.min(rows - 1, Math.floor((box.max.z - 1e-6) / 5));
          z++
        )
          for (
            let x = Math.max(0, Math.floor(box.min.x / 5));
            x <= Math.min(cols - 1, Math.floor((box.max.x - 1e-6) / 5));
            x++
          )
            terrain.heights[z][x] = level;
    }
  }
  const geometry = new TerrainGeometry({
    widthFeet: area.widthFeet,
    depthFeet: area.depthFeet,
    getTerrainHeightFeet: (x, z) =>
      terrain.heights[Math.floor(z / 5)][Math.floor(x / 5)] * feetPerLevel,
  });
  geometry.load(terrain.geometry);
  for (const { connection, end, upper, rise } of fixtures) {
    const floor = terrain.heights[end.zFeet / 5][end.xFeet / 5] * feetPerLevel;
    const opening =
      connectorFixtureVersion >= 2 ? interiorShaftOpening(plan, connection, areaId) : null;
    if (upper) {
      geometry.carve({
        id: `${area.id}:shaft:opening:${connection.id}`,
        layerId: 'ground',
        throughTerrain: true,
        bounds: {
          min: { ...opening.min, y: floor - 1 },
          max: { ...opening.max, y: floor + 0.1 },
        },
        source: 'generated',
      });
      continue;
    }
    const x = opening
      ? (opening.min.x + opening.max.x) / 2 < end.xFeet + 2.5
        ? opening.min.x + 0.05
        : opening.max.x - 0.95
      : end.xFeet + (end.xFeet === 0 ? 1.02 : 0.6);
    const thickness = opening ? 0.1 : 0.2;
    const z = opening
      ? (opening.min.z + opening.max.z) / 2 < end.zFeet + 2.5
        ? opening.min.z + 0.01
        : opening.max.z - thickness - 0.01
      : end.zFeet + (end.zFeet === 0 ? 1.02 : 0.6);
    const id = `${area.id}:shaft:${connection.kind}:${connection.id}`;
    const add = (suffix, min, max) =>
      geometry.addSolid({
        id: `${id}:${suffix}`,
        layerId: 'ground',
        bounds: { min, max },
        materialRole: 'timber',
        materialColor: connection.kind === 'rope' ? 0x8c7852 : 0x725039,
        materialStyle: 'timber',
        source: 'generated',
      });
    if (connection.kind === 'rope') {
      add('rope', { x: x + 0.35, y: floor, z }, { x: x + 0.55, y: floor + rise, z: z + thickness });
      continue;
    }
    const farRailEnd = x + 0.75 + 0.15;
    const rungEnd = opening ? farRailEnd : x + 0.9;
    for (const [index, [minX, maxX]] of [
      [x, x + 0.15],
      [x + 0.75, farRailEnd],
    ].entries())
      add(
        `rail-${index + 1}`,
        { x: minX, y: floor, z },
        { x: maxX, y: floor + rise, z: z + thickness }
      );
    for (let height = 1; height + 0.2 < rise; height += 2)
      add(
        `rung-${height}`,
        { x, y: floor + height, z },
        { x: rungEnd, y: floor + height + 0.2, z: z + thickness }
      );
  }
  const cavern = CAVERN_BIOME_KEYS.includes(biomeKey);
  const appearance = cavern ? null : getConstructionAppearance(biomeKey, seed);
  for (const { connection, layout } of stairs) {
    const end = layout.lowerAreaId === areaId ? layout.lower : layout.upper;
    const floor = terrain.heights[end.zFeet / 5][end.xFeet / 5] * feetPerLevel;
    if (layout.upperAreaId === areaId) {
      geometry.carve({
        id: `${area.id}:stairs:opening:${connection.id}`,
        layerId: 'ground',
        throughTerrain: true,
        bounds: {
          min: { ...layout.upperOpening.min, y: floor - 1 },
          max: { ...layout.upperOpening.max, y: floor + 0.1 },
        },
        source: 'generated',
      });
    } else {
      const material = {
        materialRole: cavern ? 'rock' : 'masonry',
        materialColor: cavern ? cavernRockColor(biomeKey) : appearance.wallColor,
        materialStyle: cavern ? 'rock' : appearance.wallMaterial,
      };
      for (const step of layout.steps)
        geometry.addSolid({
          id: `${area.id}:stairs:${connection.id}:${step.id}`,
          layerId: 'stairs',
          bounds: {
            min: { ...step.bounds.min, y: floor + step.bounds.min.y },
            max: { ...step.bounds.max, y: floor + step.bounds.max.y },
          },
          ...(step.shape?.kind === 'polyhedron'
            ? {
                shape: {
                  ...step.shape,
                  vertices: step.shape.vertices.map((point) => ({ ...point, y: point.y + floor })),
                },
              }
            : step.shape
              ? { shape: step.shape }
              : {}),
          ...material,
          ...(connection.downDirection !== undefined && step.id.startsWith('step-')
            ? { materialColor: lightenColor(material.materialColor, 0.35) }
            : {}),
          source: 'generated',
        });
      if (connection.downDirection !== undefined && connection.kind === 'stairs') {
        for (const step of layout.steps) {
          if (!step.id.startsWith('step-')) continue;
          const { min, max } = step.bounds;
          const narrowX = max.x - min.x < max.z - min.z;
          geometry.addSolid({
            id: `${area.id}:stairs:${connection.id}:trim:${step.id}`,
            layerId: 'stairs',
            bounds: {
              min: { x: min.x, y: floor + max.y - 0.02, z: min.z },
              max: {
                x: narrowX ? min.x + 0.12 : max.x,
                y: floor + max.y,
                z: narrowX ? max.z : min.z + 0.12,
              },
            },
            ...material,
            materialColor: darkenColor(material.materialColor, 0.35),
            materialStyle: 'none',
            source: 'generated',
          });
          if (min.y <= 0) continue;
          for (const side of ['min', 'max']) {
            const x = narrowX
              ? [min.x, max.x]
              : side === 'min'
                ? [min.x, min.x + 0.35]
                : [max.x - 0.35, max.x];
            const z = narrowX
              ? side === 'min'
                ? [min.z, min.z + 0.35]
                : [max.z - 0.35, max.z]
              : [min.z, max.z];
            geometry.addSolid({
              id: `${area.id}:stairs:${connection.id}:support:${step.id}:${side}`,
              layerId: 'stairs',
              bounds: {
                min: { x: x[0], y: floor, z: z[0] },
                max: { x: x[1], y: floor + min.y, z: z[1] },
              },
              ...material,
              source: 'generated',
            });
          }
        }
      }
      if (connection.downDirection !== undefined && connection.kind === 'spiral-stairs') {
        const column = layout.steps.find(({ id }) => id === 'column').bounds;
        const center = {
          x: (column.min.x + column.max.x) / 2,
          z: (column.min.z + column.max.z) / 2,
        };
        for (const step of layout.steps) {
          if (step.shape?.kind !== 'prism') continue;
          const points = [center, step.shape.points[0], step.shape.points[3]];
          geometry.addSolid({
            id: `${area.id}:stairs:${connection.id}:support:${step.id}`,
            layerId: 'stairs',
            bounds: {
              min: {
                x: Math.min(...points.map(({ x }) => x)),
                y: floor + step.bounds.min.y,
                z: Math.min(...points.map(({ z }) => z)),
              },
              max: {
                x: Math.max(...points.map(({ x }) => x)),
                y: floor + step.bounds.max.y,
                z: Math.max(...points.map(({ z }) => z)),
              },
            },
            shape: { kind: 'prism', points },
            ...material,
            source: 'generated',
          });
          const [innerA, outerA, outerB, innerB] = step.shape.points;
          const toward = (a, b) => ({
            x: a.x + (b.x - a.x) * 0.08,
            z: a.z + (b.z - a.z) * 0.08,
          });
          const edge = [innerA, outerA, toward(outerA, outerB), toward(innerA, innerB)];
          geometry.addSolid({
            id: `${area.id}:stairs:${connection.id}:trim:${step.id}`,
            layerId: 'stairs',
            bounds: {
              min: {
                x: Math.min(...edge.map(({ x }) => x)),
                y: floor + step.bounds.max.y - 0.02,
                z: Math.min(...edge.map(({ z }) => z)),
              },
              max: {
                x: Math.max(...edge.map(({ x }) => x)),
                y: floor + step.bounds.max.y,
                z: Math.max(...edge.map(({ z }) => z)),
              },
            },
            shape: { kind: 'prism', points: edge },
            ...material,
            materialColor: darkenColor(material.materialColor, 0.35),
            materialStyle: 'none',
            source: 'generated',
          });
        }
      }
    }
  }
  return { ...terrain, geometry: geometry.save() };
}

export function planInteriorAreaScenery(
  terrain,
  { biomeKey, seed, densityMultiplier, assetPack = 'standard', plan, areaId } = {}
) {
  const rows = terrain?.heights?.length;
  const cols = terrain?.heights?.[0]?.length;
  if (
    !PLANNED_INTERIOR_BIOMES.includes(biomeKey) ||
    (CAVERN_BIOME_KEYS.includes(biomeKey) &&
      ![
        8,
        9,
        10,
        SHAPED_CAVERN_FLOOR_VERSION,
        SHAPED_CAVERN_EXTERIOR_VERSION,
        SHAPED_CAVERN_RECIPE_VERSION,
        PLANNED_CAVERN_HEIGHTFIELD_VERSION,
      ].includes(terrain?.cavern?.version)) ||
    !Array.isArray(terrain?.heights) ||
    !Number.isInteger(rows) ||
    rows < 1 ||
    !Number.isInteger(cols) ||
    cols < 1 ||
    terrain.heights.some(
      (row) =>
        !Array.isArray(row) || row.length !== cols || row.some((height) => !Number.isFinite(height))
    ) ||
    !terrain.geometry ||
    !Array.isArray(terrain.geometry.volumes) ||
    !Number.isInteger(seed) ||
    seed < 0 ||
    seed > 0xffffffff ||
    !Number.isFinite(densityMultiplier) ||
    densityMultiplier < 0 ||
    densityMultiplier > 100 ||
    !['standard', ...Object.keys(PROTECTED_SCENERY_PACKS)].includes(assetPack)
  )
    throw new Error('Choose a valid planned interior scenery configuration');
  const shaped =
    terrain.geometry.volumes.some((volume) => volume.id.endsWith(':shape:wall')) ||
    (terrain.interiorMask && plan?.areas.some((area) => area.id === areaId && area.shape)) ||
    (terrain.cavern?.version === PLANNED_CAVERN_HEIGHTFIELD_VERSION &&
      plan?.areas.some((area) => area.id === areaId && area.shape));
  let shapedArea = null;
  if (shaped) {
    validateInteriorLayout(plan);
    shapedArea = plan.areas.find((area) => area.id === areaId);
    if (
      !shapedArea?.shape ||
      shapedArea.widthFeet !== cols * 5 ||
      shapedArea.depthFeet !== rows * 5
    )
      throw new Error('Choose a matching shaped room for interior scenery');
  }
  const sceneryReservations = [];
  if (
    terrain.geometry.volumes.some(
      (volume) => volume.source === 'generated' && volume.id.includes(':stairs:')
    )
  ) {
    validateInteriorLayout(plan);
    if (!plan.areas.some((area) => area.id === areaId))
      throw new Error('Choose a matching room for stairway scenery');
    for (const connection of plan.connections) {
      if (
        !['stairs', 'spiral-stairs', 'ramp'].includes(connection.kind) ||
        !connection.ends.some((end) => end.areaId === areaId)
      )
        continue;
      const layout = interiorStairLayout(plan, connection);
      const path = layout.lowerAreaId === areaId ? layout.lowerPath : layout.upperPath;
      for (const { x, z } of path)
        sceneryReservations.push({
          min: { x: x - 0.5, z: z - 0.5 },
          max: { x: x + 0.5, z: z + 0.5 },
        });
    }
  }
  let constructedDressing = [];
  let constructedArea = null;
  if (PLANNED_CONSTRUCTED_INTERIOR_BIOMES.includes(biomeKey)) {
    if (!['standard', 'hearthfold'].includes(assetPack))
      throw new Error('Choose built-in constructed interior scenery');
    validateInteriorLayout(plan);
    const area = plan.areas.find(({ id }) => id === areaId);
    if (!area || area.widthFeet !== cols * 5 || area.depthFeet !== rows * 5)
      throw new Error('Choose a matching room for interior scenery');
    constructedArea = area;
    const reserved = new Set();
    const shapeGeometry = shapedArea
      ? new TerrainGeometry({
          widthFeet: cols * 5,
          depthFeet: rows * 5,
          getTerrainHeightFeet: () => 0,
        })
      : null;
    if (shapeGeometry) shapeGeometry.load(terrain.geometry);
    for (const connection of plan.connections) {
      for (const end of connection.ends.filter((entry) => entry.areaId === areaId)) {
        const { x, z } = end.side
          ? interiorWallCell(area, end)
          : { x: end.xFeet / 5, z: end.zFeet / 5 };
        reserved.add(`${x}:${z}`);
      }
    }
    const reserveBounds = (bounds) => {
      for (let z = Math.max(0, Math.floor(bounds.min.z / 5)); z < rows; z++) {
        if (z * 5 >= bounds.max.z - 1e-6) break;
        for (let x = Math.max(0, Math.floor(bounds.min.x / 5)); x < cols; x++) {
          if (x * 5 >= bounds.max.x - 1e-6) break;
          reserved.add(`${x}:${z}`);
        }
      }
    };
    for (const volume of terrain.geometry.volumes) {
      if (
        volume.source !== 'generated' ||
        (volume.layerId !== 'stairs' &&
          !(volume.throughTerrain && volume.id.includes(':stairs:opening:')))
      )
        continue;
      reserveBounds(volume.bounds);
    }
    for (const bounds of sceneryReservations) reserveBounds(bounds);
    const candidates = [];
    for (let z = 0; z < rows; z++)
      for (let x = 0; x < cols; x++) {
        if (x !== 0 && z !== 0 && x !== cols - 1 && z !== rows - 1) continue;
        if (reserved.has(`${x}:${z}`)) continue;
        const cell = {
          gridX: x,
          gridY: z,
          gridOffsetX: x === 0 ? -0.28 : x === cols - 1 ? 0.28 : 0,
          gridOffsetY: z === 0 ? -0.28 : z === rows - 1 ? 0.28 : 0,
        };
        if (shapeGeometry) {
          const px = (x + 0.5 + cell.gridOffsetX) * 5;
          const pz = (z + 0.5 + cell.gridOffsetY) * 5;
          if (
            !interiorAreaContains(shapedArea, px, pz) ||
            shapeGeometry.getSolidSpansAt(px, pz).some((span) => span.top > 0.1)
          )
            continue;
        }
        candidates.push(cell);
      }
    const random = createSeededRNG(seed, 1831);
    for (let index = candidates.length - 1; index > 0; index--) {
      const other = Math.floor(random() * (index + 1));
      [candidates[index], candidates[other]] = [candidates[other], candidates[index]];
    }
    const torchModel =
      assetPack === 'hearthfold' ? HEARTHFOLD_DUNGEON_TORCH : 'source-dungeon-torch';
    constructedDressing = candidates
      .slice(0, Math.ceil((candidates.length * densityMultiplier) / 12))
      .map((cell) => ({
        generatedBiome: true,
        biomeKey,
        biomeSeed: seed,
        type: 'plant',
        variantKey: torchModel,
        modelKey: torchModel,
        placeableId: torchModel,
        ...cell,
      }));
    if (assetPack === 'standard' || biomeKey !== 'dungeon') return constructedDressing;
  }
  const getHeightAt = (x, z) => terrain.heights[z][x];
  const floorTileReservations = [...sceneryReservations];
  for (const volume of terrain.geometry.volumes)
    if (volume.operation === 'subtract' && volume.throughTerrain)
      floorTileReservations.push(volume.bounds);
  if (shapedArea)
    for (let z = 0; z < rows; z++) {
      let start = null;
      for (let x = 0; x <= cols; x++) {
        const inside =
          x < cols &&
          [0.01, 4.99].every((dx) =>
            [0.01, 4.99].every((dz) => interiorAreaContains(shapedArea, x * 5 + dx, z * 5 + dz))
          );
        if (!inside && start === null) start = x;
        if ((inside || x === cols) && start !== null) {
          if (start < x) {
            const bounds = {
              min: { x: start * 5, z: z * 5 },
              max: { x: x * 5, z: (z + 1) * 5 },
            };
            sceneryReservations.push(bounds);
            floorTileReservations.push(bounds);
          }
          start = null;
        }
      }
    }
  const shapedRoutes = shapedArea
    ? shapedInteriorRoutes(plan, shapedArea, terrain)
    : constructedArea
      ? gridShapedRoutes(plan, constructedArea)
      : [];
  sceneryReservations.push(...shapedRoutes);
  const wallOpenings = shapedArea
    ? plan.connections.flatMap((connection) =>
        connection.ends
          .filter((end) => end.areaId === areaId && end.side)
          .map((end) => {
            const { x, z } = interiorWallGridLocation(
              {
                cols,
                rows,
                interiorMask: terrain.interiorMask || interiorAreaCellMask(shapedArea),
              },
              end
            );
            return { x, z, side: end.side };
          })
      )
    : [];
  const plannedTerrain = {
    cols,
    rows,
    cavern: terrain.cavern,
    getHeightAt,
    geometry: {
      getStructures: () => terrain.geometry.structures || [],
      save: () => terrain.geometry,
    },
  };
  return [
    ...constructedDressing,
    ...planBiomePopulation(
      {
        gameManager: { cols, rows, terrainEngine: plannedTerrain },
        getTerrainHeight: getHeightAt,
        getTreeDensityMultiplier: () => densityMultiplier,
        _biomeSeed: seed,
        assetPack,
        reservedSceneryBounds: sceneryReservations,
        reservedFloorTileBounds: floorTileReservations,
        ...(terrain.interiorMask || shapedArea
          ? { interiorCellMask: terrain.interiorMask || interiorAreaCellMask(shapedArea) }
          : {}),
        ...(wallOpenings.length ? { cavernWallOpenings: wallOpenings } : {}),
        ...(shapedArea && terrain.cavern?.version >= 10
          ? {
              cavernRouteCells: shapedRoutes.map(({ min }) => ({
                x: Math.round(min.x / 5),
                z: Math.round(min.z / 5),
              })),
            }
          : {}),
      },
      biomeKey,
      seed
    ),
  ];
}
