/**
 * Biome-driven population planning. All randomness is derived from the biome
 * seed and key; the adapter applies the resulting placements separately.
 */
import { createSeededRNG, rngInt, makeWeightedPicker } from '../../utils/SeededRNG.js';
import {
  discardedProfileWeights,
  getBiomeFloraProfile,
} from '../../config/terrain/FloraProfiles.js';
import { SETTLEMENT_BIOME_KEYS } from '../../config/biome/BiomeConstants.js';
import { isAssetAllowedInBiome } from '../../config/assets/BiomeAssetMatrix.js';
import {
  getBiomeSceneryAsset,
  isBiomeSceneryFormation,
} from '../../config/assets/BiomeSceneryAssets.js';
import {
  HEARTHFOLD_CAVE_BIOMES,
  HEARTHFOLD_CAVE_FLOOR_OFFSET,
} from '../../config/assets/HearthfoldAssets.js';
import { TERRAIN_PLACEABLES } from '../../config/terrain/TerrainPlaceables.js';
import { logger, LOG_CATEGORY } from '../../utils/logger/Logger.js';
import { structureBounds } from '../ConstructionBlueprints.js';
import {
  cavernRecipeEntrances,
  cavernEntranceCells,
  cavernSceneryRouteCells,
  CAVERN_FLOOR_LEVEL,
  CAVERN_FLOOR_MAX_LEVEL,
  cavernRidgeElevation,
} from '../generation/CavernInteriors.js';
import { requiresCavernRouteClearance } from '../PlaceableCollision.js';
import {
  candidateFilters,
  isSpectralPlaceable,
  isTropicalCluster,
  getTropicalDensityModifier,
  hash32,
  stripSpectralWeights,
  relocateTropicalCandidate,
  isCoastlineTile,
} from './floraHelpers.js';

function manhattan(a, b) {
  return Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]);
}

function getBiomeRNG(baseSeed, biomeKey, salt) {
  const mix = (baseSeed >>> 0) ^ hash32(String(biomeKey || '')) ^ (salt * 0x9e3779b1);
  return createSeededRNG(mix >>> 0, salt >>> 0);
}

function formationLimit(density) {
  return Math.min(800, Math.max(1, Math.floor(400 * density)));
}

function addHearthfoldFloorTiles({
  placements,
  engine,
  cols,
  rows,
  seed,
  biomeKey,
  mask,
  isExcluded,
}) {
  for (let gridY = 0; gridY < rows; gridY += 2)
    for (let gridX = 0; gridX < cols; gridX += 2) {
      const cells = [
        [gridX, gridY],
        [gridX + 1, gridY],
        [gridX, gridY + 1],
        [gridX + 1, gridY + 1],
      ].filter(
        ([x, y]) =>
          x < cols &&
          y < rows &&
          (!mask || mask[y][x]) &&
          (biomeKey === 'dungeon'
            ? Number.isFinite(engine.getHeightAt(x, y)) && engine.getHeightAt(x, y) >= 0
            : engine.getHeightAt(x, y) <= CAVERN_FLOOR_MAX_LEVEL) &&
          !isExcluded(x, y)
      );
      if (!cells.length) continue;
      const identity = `hearthfold-cave-floor:${seed}:${gridX}:${gridY}`;
      const variant = hash32(`${identity}:variant`) % 100;
      const baseModel =
        biomeKey === 'dungeon'
          ? 'hearthfold-dungeon-floor'
          : variant < 85
            ? 'hearthfold-cave-floor-a-plain'
            : variant < 98
              ? 'hearthfold-cave-floor-a'
              : 'hearthfold-cave-floor-b';
      const turns = hash32(`${identity}:rotation`) % 4;
      const angleRadians = (turns * Math.PI) / 2;
      const full =
        cells.length === 4 &&
        cells.every(([x, y]) => engine.getHeightAt(x, y) === engine.getHeightAt(gridX, gridY));
      const addTile = (x, y, modelKey, gridOffsetX, gridOffsetY) => {
        if (!isAssetAllowedInBiome(modelKey, biomeKey))
          throw new Error(`Terrain asset "${modelKey}" is not allowed in biome "${biomeKey}"`);
        placements.push({
          generatedBiome: true,
          biomeKey,
          biomeSeed: seed,
          type: 'plant',
          variantKey: modelKey,
          modelKey,
          placeableId: modelKey,
          gridX: x,
          gridY: y,
          gridOffsetX,
          gridOffsetY,
          angleRadians,
        });
      };
      if (full) {
        addTile(gridX, gridY, baseModel, 0.5, 0.5);
        continue;
      }
      for (const [x, y] of cells) {
        const dx = x === gridX ? -1 : 1;
        const dz = y === gridY ? -1 : 1;
        const [localX, localZ] = [
          [dx, dz],
          [-dz, dx],
          [-dx, -dz],
          [dz, -dx],
        ][turns];
        const quadrant = `${localZ < 0 ? 'n' : 's'}${localX < 0 ? 'w' : 'e'}`;
        addTile(x, y, `${baseModel}-${quadrant}`, -dx * 0.5, -dz * 0.5);
      }
    }
}

function addHearthfoldCaveWalls({
  placements,
  engine,
  cols,
  rows,
  seed,
  biomeKey,
  mask,
  routes,
  entrances,
  openingEdges = [],
  isExcluded,
}) {
  const inside = (x, z) =>
    x >= 0 &&
    z >= 0 &&
    x < cols &&
    z < rows &&
    (!mask || mask[z][x]) &&
    engine.getHeightAt(x, z) <= CAVERN_FLOOR_MAX_LEVEL;
  const reserved = new Set([...routes, ...entrances]);
  const nearEntrance = (x, z) =>
    [-1, 0, 1].some((dz) => [-1, 0, 1].some((dx) => reserved.has(`${x + dx}:${z + dz}`)));
  const directions = [
    { side: 'north', dx: 0, dz: -1, angle: 0 },
    { side: 'south', dx: 0, dz: 1, angle: Math.PI },
    { side: 'west', dx: -1, dz: 0, angle: Math.PI / 2 },
    { side: 'east', dx: 1, dz: 0, angle: -Math.PI / 2 },
  ];
  const edgeKey = (x, z, side) =>
    ({
      north: `h:${x}:${z}`,
      south: `h:${x}:${z + 1}`,
      west: `v:${x}:${z}`,
      east: `v:${x + 1}:${z}`,
    })[side];
  const mouths = new Set(openingEdges.map(({ x, z, side }) => edgeKey(x, z, side)));
  const recipe = engine.cavern;
  const openings = recipe.version >= 8 ? recipe.openings : recipe.exits.map((side) => ({ side }));
  const openingTiles = [];
  if (recipe.version < 8)
    for (const { side } of openings) {
      const direction = directions.find((entry) => entry.side === side);
      const modular = recipe.entranceWidth === 2;
      const horizontal = direction.dz !== 0;
      const cells = cavernEntranceCells(side, cols, rows, undefined, recipe.entranceWidth ?? 3);
      const along = Math.min(...cells.map((cell) => (horizontal ? cell.x : cell.z)));
      const line =
        side === 'north' || side === 'west'
          ? 1
          : 1 + 2 * Math.floor(((horizontal ? rows : cols) - 2) / 2);
      const x = modular
        ? horizontal
          ? along
          : side === 'west'
            ? line
            : line - 1
        : side === 'west'
          ? 0
          : side === 'east'
            ? cols - 1
            : Math.floor(cols / 2);
      const z = modular
        ? horizontal
          ? side === 'north'
            ? line
            : line - 1
          : along
        : side === 'north'
          ? 0
          : side === 'south'
            ? rows - 1
            : Math.floor(rows / 2);
      const modelKey = modular
        ? 'hearthfold-cave-wall-opening-aligned'
        : 'hearthfold-cave-wall-opening';
      if (!isAssetAllowedInBiome(modelKey, biomeKey))
        throw new Error(`Terrain asset "${modelKey}" is not allowed in biome "${biomeKey}"`);
      openingTiles.push({
        generatedBiome: true,
        biomeKey,
        biomeSeed: seed,
        type: 'plant',
        variantKey: modelKey,
        modelKey,
        placeableId: modelKey,
        gridX: x,
        gridY: z,
        gridOffsetX: modular && horizontal ? 0.5 : direction.dx * 0.5,
        gridOffsetY: modular && !horizontal ? 0.5 : direction.dz * 0.5,
        angleRadians: direction.angle,
        ...(modular ? { alignedCaveModules: true } : {}),
      });
    }
  for (const { side, offsetFeet } of openings) {
    const direction = directions.find((entry) => entry.side === side);
    for (const { x, z } of cavernEntranceCells(
      side,
      cols,
      rows,
      offsetFeet,
      recipe.entranceWidth ?? 3
    )) {
      const nx = x + direction.dx;
      const nz = z + direction.dz;
      if (nx < 0 || nz < 0 || nx >= cols || nz >= rows) mouths.add(edgeKey(x, z, side));
    }
  }
  const edges = new Map();
  for (let z = 0; z < rows; z++)
    for (let x = 0; x < cols; x++) {
      if (!inside(x, z) || isExcluded(x, z)) continue;
      const height = engine.getHeightAt(x, z);
      for (const direction of directions) {
        const nx = x + direction.dx;
        const nz = z + direction.dz;
        if (inside(nx, nz)) continue;
        const horizontal = direction.dz !== 0;
        const line = horizontal ? z + (direction.dz > 0 ? 1 : 0) : x + (direction.dx > 0 ? 1 : 0);
        const along = horizontal ? x : z;
        const key = edgeKey(x, z, direction.side);
        if (mouths.has(key)) continue;
        const outside =
          nx >= 0 && nz >= 0 && nx < cols && nz < rows ? engine.getHeightAt(nx, nz) : height;
        edges.set(key, {
          x,
          z,
          along,
          line,
          direction,
          height,
          nearRoute: nearEntrance(x, z),
          heightLevels: Math.max(1, outside - height, cavernRidgeElevation(nx, nz, seed) - height),
        });
      }
    }
  if (!edges.size) return;
  let wallBaseLevel = Infinity;
  let wallTopLevel = -Infinity;
  for (const edge of edges.values()) {
    wallBaseLevel = Math.min(wallBaseLevel, edge.height);
    wallTopLevel = Math.max(wallTopLevel, edge.height + edge.heightLevels);
  }
  for (const opening of openingTiles) placements.push({ ...opening, wallBaseLevel, wallTopLevel });
  const addTile = (edge, modelKey, gridOffsetX, gridOffsetY, angleRadians, tileSpan) => {
    if (!isAssetAllowedInBiome(modelKey, biomeKey))
      throw new Error(`Terrain asset "${modelKey}" is not allowed in biome "${biomeKey}"`);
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
      gridOffsetX,
      gridOffsetY,
      angleRadians,
      tileSpan,
      wallBaseLevel,
      wallTopLevel,
      wallHeightLevels: wallTopLevel - wallBaseLevel,
      ...(recipe.entranceWidth === 2 ? { alignedCaveModules: true } : {}),
    });
  };
  const used = new Set();
  for (let vz = 0; vz <= rows; vz++)
    for (let vx = 0; vx <= cols; vx++) {
      const quadrants = [
        { x: vx - 1, z: vz - 1, dx: -1, dz: -1 },
        { x: vx, z: vz - 1, dx: 1, dz: -1 },
        { x: vx - 1, z: vz, dx: -1, dz: 1 },
        { x: vx, z: vz, dx: 1, dz: 1 },
      ];
      const open = quadrants.filter(({ x, z }) => inside(x, z));
      if (open.length !== 1 && open.length !== 3) continue;
      if (
        quadrants.some(
          ({ x, z }) =>
            x >= 0 &&
            z >= 0 &&
            x < cols &&
            z < rows &&
            (reserved.has(`${x}:${z}`) || isExcluded(x, z))
        )
      )
        continue;
      const inner = open.length === 1;
      const target = inner ? open[0] : quadrants.find((quadrant) => !open.includes(quadrant));
      const horizontal = `h:${target.x}:${vz}`;
      const vertical = `v:${vx}:${target.z}`;
      const edge = edges.get(horizontal);
      if (!edge || !edges.has(vertical) || used.has(horizontal) || used.has(vertical)) continue;
      const [x, z] = inner ? [-1, 1] : [1, -1];
      const rotations = [
        [x, z],
        [z, -x],
        [-x, -z],
        [-z, x],
      ];
      const turns = rotations.findIndex(([dx, dz]) => dx === target.dx && dz === target.dz);
      if (turns < 0) throw new Error('A cave corner has an invalid orientation');
      addTile(
        edge,
        `hearthfold-cave-wall-corner-${inner ? 'inner' : 'outer'}`,
        vx - edge.x - 0.5,
        vz - edge.z - 0.5,
        (turns * Math.PI) / 2,
        2
      );
      used.add(horizontal);
      used.add(vertical);
    }

  const runs = new Map();
  for (const [key, edge] of edges) {
    if (used.has(key)) continue;
    const first = Math.floor(edge.along / 2) * 2;
    const run = `${edge.direction.side}:${edge.line}:${first}`;
    if (!runs.has(run)) runs.set(run, { first, edges: [] });
    runs.get(run).edges.push(edge);
  }
  for (const { first, edges: cells } of runs.values()) {
    cells.sort((a, b) => a.along - b.along);
    const edge = cells[0];
    const { direction } = edge;
    const horizontal = direction.dz !== 0;
    const identity = `hearthfold-cave-wall:${seed}:${direction.side}:${edge.line}:${first}`;
    const base = hash32(identity) % 2 ? 'hearthfold-cave-wall-a' : 'hearthfold-cave-wall-b';
    const full = cells.length === 2;
    const right = (edge.along % 2 === 1) !== ['south', 'west'].includes(direction.side);
    const recessed = recipe.entranceWidth !== 2 && cells.some((cell) => cell.nearRoute);
    const modelKey = `${base}${recessed ? '-recess' : ''}-${full ? 'full' : right ? 'right' : 'left'}`;
    const alongOffset = full || edge.along % 2 === 0 ? 0.5 : -0.5;
    addTile(
      edge,
      modelKey,
      horizontal ? alongOffset : direction.dx * 0.5,
      horizontal ? direction.dz * 0.5 : alongOffset,
      direction.angle,
      full ? 2 : 1
    );
  }
}

export function expandHearthfoldWallStoreys(
  placements,
  { tileWorldSize, elevationUnit, getHeight } = {}
) {
  if (!Array.isArray(placements)) throw new Error('Cave wall placements must be an array');
  if (
    !placements.some(
      (placement) =>
        placement.wallBaseLevel !== undefined || placement.heightOffsetLevels !== undefined
    )
  )
    return placements;
  if (
    !Number.isFinite(tileWorldSize) ||
    tileWorldSize <= 0 ||
    !Number.isFinite(elevationUnit) ||
    elevationUnit < 0 ||
    typeof getHeight !== 'function'
  )
    throw new Error('Cave wall storeys require valid terrain dimensions');
  return placements.flatMap((placement) => {
    if (placement.heightOffsetLevels !== undefined) {
      if (!Number.isFinite(placement.heightOffsetLevels))
        throw new Error('A cave tile has an invalid elevation');
      return [
        {
          ...placement,
          heightOffset:
            placement.heightOffsetLevels * elevationUnit +
            (placement.alignCaveFloor ? HEARTHFOLD_CAVE_FLOOR_OFFSET * tileWorldSize : 0),
        },
      ];
    }
    if (placement.wallBaseLevel === undefined) return [placement];
    const { wallBaseLevel, wallTopLevel } = placement;
    const ground = getHeight(placement.gridX, placement.gridY);
    if (
      getBiomeSceneryAsset(placement.modelKey)?.kind !== 'wall-surface' ||
      !Number.isFinite(wallBaseLevel) ||
      !Number.isFinite(wallTopLevel) ||
      wallTopLevel <= wallBaseLevel ||
      !Number.isFinite(ground)
    )
      throw new Error('A cave wall has invalid storey dimensions');
    const storeyHeight = tileWorldSize * 2;
    const count = Math.max(
      1,
      Math.ceil(((wallTopLevel - wallBaseLevel) * elevationUnit) / storeyHeight)
    );
    if (count > 128) throw new Error('The cave wall requires too many modular storeys');
    const straight = /^(hearthfold-cave-wall-[ab])(-recess)?-(full|left|right)$/.exec(
      placement.modelKey
    );
    const direction = ((Math.round(placement.angleRadians / (Math.PI / 2)) % 4) + 4) % 4;
    const line =
      direction === 0
        ? placement.gridY
        : direction === 2
          ? placement.gridY + 1
          : direction === 1
            ? placement.gridX
            : placement.gridX + 1;
    const tiered =
      straight &&
      !straight[2] &&
      straight[3] === 'full' &&
      count > 1 &&
      hash32(`${placement.biomeSeed ?? 0}:${direction}:${line}:cave-ledge`) % 3 !== 0;
    const corner = /^hearthfold-cave-wall-corner-(?:inner|outer)$/.test(placement.modelKey);
    return Array.from({ length: count }, (_, index) => index).flatMap((index) =>
      (corner ? ['x', 'z'] : [null]).map((part) => {
        const modelKey = straight
          ? tiered && index === 0
            ? 'hearthfold-cave-ledge-straight-full'
            : placement.alignedCaveModules
              ? `hearthfold-cave-wall-${index % 2 ? (straight[1].endsWith('-a') ? 'b' : 'a') : straight[1].slice(-1)}-${straight[3]}`
              : `${straight[1]}${straight[2] || (tiered ? '-recess' : '')}-${straight[3]}`
          : /^hearthfold-cave-wall-opening(?:-aligned)?$/.test(placement.modelKey) && index > 0
            ? `${placement.modelKey}-cap`
            : part
              ? `${placement.modelKey}-${part}`
              : placement.modelKey;
        return {
          ...placement,
          modelKey,
          variantKey: modelKey,
          placeableId: modelKey,
          authoredWallScale: true,
          heightOffset: (wallBaseLevel - ground) * elevationUnit + index * storeyHeight,
        };
      })
    );
  });
}

function addFormationClusters({ placements, placePlant, biomeKey, seed, density, cols, rows }) {
  const anchors = placements.filter(({ modelKey }) => isBiomeSceneryFormation(modelKey));
  const limit = formationLimit(density);
  let remaining = Math.max(0, limit - anchors.length);
  if (!remaining) return;
  const occupied = new Set(placements.map(({ gridX, gridY }) => `${gridX}:${gridY}`));
  const random = getBiomeRNG(seed, biomeKey, 913);
  const offsets = [];
  for (let dz = -2; dz <= 2; dz++)
    for (let dx = -2; dx <= 2; dx++)
      if (dx * dx + dz * dz > 0 && dx * dx + dz * dz <= 4) offsets.push([dx, dz]);
  const clusters = anchors.map((anchor) => {
    const candidates = [...offsets];
    for (let index = candidates.length - 1; index > 0; index--) {
      const other = Math.floor(random() * (index + 1));
      [candidates[index], candidates[other]] = [candidates[other], candidates[index]];
    }
    return {
      anchor,
      candidates,
      next: 0,
      placed: 0,
      target: Math.floor(3 + 3.5 * density + random() * 2),
    };
  });
  let progress = true;
  while (remaining > 0 && progress) {
    progress = false;
    for (const cluster of clusters) {
      if (!remaining || cluster.placed >= cluster.target) continue;
      while (cluster.next < cluster.candidates.length) {
        const [dx, dz] = cluster.candidates[cluster.next++];
        const gridX = cluster.anchor.gridX + dx;
        const gridY = cluster.anchor.gridY + dz;
        const key = `${gridX}:${gridY}`;
        if (gridX < 0 || gridX >= cols || gridY < 0 || gridY >= rows || occupied.has(key)) continue;
        const before = placements.length;
        placePlant({ ...cluster.anchor, gridX, gridY });
        if (placements.length === before) continue;
        occupied.add(key);
        cluster.placed++;
        remaining--;
        progress = true;
        break;
      }
    }
  }
}

// ── Main Population Entry Point ───────────────────────────────────

export function planBiomePopulation(c, biomeKey, seed) {
  if (!c?.gameManager) throw new Error('Biome population planning requires a terrain context');
  const placements = [];
  const cavernEngine =
    c.gameManager.terrainEngine?.cavern?.version >= 2 ? c.gameManager.terrainEngine : null;
  const settlementScenery = biomeKey !== 'town' && SETTLEMENT_BIOME_KEYS.includes(biomeKey);
  if (c.cavernRouteCells !== undefined && !cavernEngine)
    throw new Error('Cavern scenery requires valid reserved route cells');
  const cavernRoutes = new Set(
    cavernEngine
      ? cavernSceneryRouteCells(
          cavernEngine.cavern,
          cavernEngine.cols,
          cavernEngine.rows,
          (x, z) => cavernEngine.getHeightAt(x, z),
          c.cavernRouteCells
        ).map(({ x, z }) => `${x}:${z}`)
      : []
  );
  const cavernEntrances = new Set(
    cavernEngine
      ? cavernRecipeEntrances(cavernEngine.cavern, cavernEngine.cols, cavernEngine.rows).map(
          ({ x, z }) => `${x}:${z}`
        )
      : []
  );
  if (cavernEngine)
    c = {
      ...c,
      getTerrainHeight: (x, z) => cavernEngine.getHeightAt(x, z) - CAVERN_FLOOR_LEVEL + 2,
    };
  const structures =
    c.gameManager.terrainEngine?.geometry.getStructures().map(structureBounds) || [];
  const volumes = c.gameManager.terrainEngine?.geometry.save().volumes ?? [];
  const reservedVolumes = volumes.filter(
    (volume) =>
      volume.source === 'generated' &&
      ([
        'street',
        'plaza',
        'market',
        'landmark',
        'garden-fence',
        'mountain',
        'excavation',
        'approach',
        'stairs',
      ].includes(volume.layerId) ||
        volume.id === 'generated-hearthfold-cave-terrace-platform' ||
        (volume.throughTerrain && volume.id.includes(':stairs:opening:')))
  );
  const reserved = reservedVolumes.map((volume) => volume.bounds);
  const invalidReservations = (bounds) =>
    !Array.isArray(bounds) ||
    bounds.some(
      (bounds) =>
        !bounds?.min ||
        !bounds?.max ||
        ['x', 'z'].some(
          (axis) =>
            !Number.isFinite(bounds.min[axis]) ||
            !Number.isFinite(bounds.max[axis]) ||
            bounds.min[axis] > bounds.max[axis]
        )
    );
  if (
    (c.reservedSceneryBounds !== undefined && invalidReservations(c.reservedSceneryBounds)) ||
    (c.reservedFloorTileBounds !== undefined && invalidReservations(c.reservedFloorTileBounds))
  )
    throw new Error('Biome scenery requires valid reserved bounds');
  if (
    c.interiorCellMask !== undefined &&
    (!Array.isArray(c.interiorCellMask) ||
      c.interiorCellMask.length !== c.gameManager.rows ||
      c.interiorCellMask.some(
        (row) =>
          !Array.isArray(row) ||
          row.length !== c.gameManager.cols ||
          row.some((value) => typeof value !== 'boolean')
      ))
  )
    throw new Error('Cavern scenery requires a valid interior footprint');
  if (
    c.cavernWallOpenings !== undefined &&
    (!Array.isArray(c.cavernWallOpenings) ||
      c.cavernWallOpenings.some(
        (entry) =>
          !entry ||
          typeof entry !== 'object' ||
          !Number.isInteger(entry.x) ||
          !Number.isInteger(entry.z) ||
          entry.x < 0 ||
          entry.z < 0 ||
          entry.x >= c.gameManager.cols ||
          entry.z >= c.gameManager.rows ||
          !['north', 'south', 'west', 'east'].includes(entry.side)
      ))
  )
    throw new Error('Cavern wall openings require valid boundary cells');
  const excluded = [...structures, ...reserved, ...(c.reservedSceneryBounds || [])];
  const floorExcluded = [
    ...structures,
    ...reserved,
    ...(c.reservedFloorTileBounds ?? c.reservedSceneryBounds ?? []),
  ];
  const wallExcluded = [
    ...structures,
    ...reservedVolumes
      .filter(({ id }) => !id.startsWith('generated-hearthfold-cave-terrace-'))
      .map(({ bounds }) => bounds),
    ...(c.reservedFloorTileBounds ?? c.reservedSceneryBounds ?? []),
  ];
  const overlaps = (boundsList, gridX, gridY, footprint = 2.5) => {
    const x = (gridX + 0.5) * 5,
      z = (gridY + 0.5) * 5;
    return boundsList.some(
      (bounds) =>
        x >= bounds.min.x - footprint &&
        x <= bounds.max.x + footprint &&
        z >= bounds.min.z - footprint &&
        z <= bounds.max.z + footprint
    );
  };
  const isExcluded = (gridX, gridY, footprint = 2.5) => overlaps(excluded, gridX, gridY, footprint);
  const cellOverlaps = (boundsList, gridX, gridY) =>
    boundsList.some(
      (bounds) =>
        gridX * 5 < bounds.max.x - 1e-6 &&
        (gridX + 1) * 5 > bounds.min.x + 1e-6 &&
        gridY * 5 < bounds.max.z - 1e-6 &&
        (gridY + 1) * 5 > bounds.min.z + 1e-6
    );
  const isFloorExcluded = (gridX, gridY) => cellOverlaps(floorExcluded, gridX, gridY);
  const dungeonFloorExcluded = [
    ...reserved,
    ...volumes.filter(({ throughTerrain }) => throughTerrain).map(({ bounds }) => bounds),
    ...(c.reservedFloorTileBounds ?? c.reservedSceneryBounds ?? []),
  ];
  const isWallExcluded = (gridX, gridY) =>
    wallExcluded.some(
      (bounds) =>
        gridX * 5 < bounds.max.x - 1e-6 &&
        (gridX + 1) * 5 > bounds.min.x + 1e-6 &&
        gridY * 5 < bounds.max.z - 1e-6 &&
        (gridY + 1) * 5 > bounds.min.z + 1e-6
    );
  const isCavernFloor = (gridX, gridY) =>
    cavernEngine.getHeightAt(gridX, gridY) <= -5 && !cavernEntrances.has(`${gridX}:${gridY}`);
  const placePlant = (placement) => {
    if (!isAssetAllowedInBiome(placement.placeableId, biomeKey))
      throw new Error(
        `Terrain asset "${placement.placeableId}" is not allowed in biome "${biomeKey}"`
      );
    if (cavernEngine) {
      if (!isCavernFloor(placement.gridX, placement.gridY)) return false;
      if (
        requiresCavernRouteClearance(placement) &&
        cavernRoutes.has(`${placement.gridX}:${placement.gridY}`)
      )
        return false;
    }
    const footprint =
      getBiomeSceneryAsset(placement.modelKey)?.kind === 'rock'
        ? 7.5
        : placement.modelKey === 'mushroom-giant-cap'
          ? 5
          : 2.5;
    if (isExcluded(placement.gridX, placement.gridY, footprint)) return false;
    if (cavernEngine && isBiomeSceneryFormation(placement.modelKey)) {
      const identity = `${biomeKey}:${seed}:${placement.modelKey}:${placement.gridX}:${placement.gridY}`;
      placement.gridOffsetX = (2 * (hash32(`${identity}:x`) / 0x100000000) - 1) * 0.32;
      placement.gridOffsetY = (2 * (hash32(`${identity}:z`) / 0x100000000) - 1) * 0.32;
    }
    placements.push(placement);
    return true;
  };
  const profile = getBiomeFloraProfile(biomeKey, c.assetPack);
  const {
    density: profileDensity,
    spacing,
    weights: profileWeights,
    elevationFilter,
    coastlinePalms,
    candidateFilter,
    strategy,
    grid,
  } = profile;
  if (biomeKey === 'dungeon' && c.assetPack === 'hearthfold') {
    addHearthfoldFloorTiles({
      placements,
      engine: c.gameManager.terrainEngine,
      cols: c.gameManager.cols,
      rows: c.gameManager.rows,
      seed: seed ?? c._biomeSeed ?? 0,
      biomeKey,
      mask: c.interiorCellMask,
      isExcluded: (x, y) => cellOverlaps(dungeonFloorExcluded, x, y),
    });
  }
  if (cavernEngine && HEARTHFOLD_CAVE_BIOMES.includes(biomeKey) && c.assetPack === 'hearthfold') {
    addHearthfoldFloorTiles({
      placements,
      engine: cavernEngine,
      cols: c.gameManager.cols,
      rows: c.gameManager.rows,
      seed: seed ?? c._biomeSeed ?? 0,
      biomeKey,
      mask: c.interiorCellMask,
      isExcluded: isFloorExcluded,
    });
    addHearthfoldCaveWalls({
      placements,
      engine: cavernEngine,
      cols: c.gameManager.cols,
      rows: c.gameManager.rows,
      seed: seed ?? c._biomeSeed ?? 0,
      biomeKey,
      mask: c.interiorCellMask,
      routes: cavernRoutes,
      entrances: cavernEntrances,
      openingEdges: c.cavernWallOpenings,
      isExcluded: isWallExcluded,
    });
    if (biomeKey === 'cavern') return placements;
  }

  const allowSpectral = profile.allowSpectral === true;
  const weights = allowSpectral ? profileWeights : stripSpectralWeights(profileWeights);

  let densityMultiplier = 1;
  try {
    if (c && typeof c.getTreeDensityMultiplier === 'function') {
      const val = c.getTreeDensityMultiplier();
      if (Number.isFinite(val) && val >= 0) densityMultiplier = val;
    } else if (Number.isFinite(c?.treeDensityMultiplier) && c.treeDensityMultiplier >= 0) {
      densityMultiplier = c.treeDensityMultiplier;
    } else if (
      typeof window !== 'undefined' &&
      Number.isFinite(window.treeDensityMultiplier) &&
      window.treeDensityMultiplier >= 0
    ) {
      densityMultiplier = window.treeDensityMultiplier;
    }
  } catch (_) {
    /* ignore multiplier resolution failure */
  }
  if (!Number.isFinite(densityMultiplier) || densityMultiplier < 0) {
    densityMultiplier = 1;
  }

  const baseDensity = Number.isFinite(profileDensity) ? profileDensity : 0;
  const effectiveDensity = Math.max(0, baseDensity * densityMultiplier);
  if (!effectiveDensity) return placements;
  const discarded = discardedProfileWeights(profileWeights);
  if (discarded.length)
    logger.warn(
      'Biome generation omitted unavailable weighted assets',
      { biomeKey, discarded },
      LOG_CATEGORY.RENDERING
    );
  const rows = c.gameManager.rows;
  const cols = c.gameManager.cols;
  const densityScale = densityMultiplier;
  // ── Grid Strategy ─────────────────────────────────────────────────
  // Strategy: grid (orchard deterministic rows)
  if (strategy === 'grid' && grid) {
    const gx = Math.max(2, grid.x | 0);
    const baseGy = Math.max(2, grid.y | 0);
    const rowSpacings =
      Array.isArray(grid.rowSpacings) && grid.rowSpacings.length > 0
        ? grid.rowSpacings.map((v) => Math.max(1, v | 0))
        : [baseGy];
    const rowDensity =
      Array.isArray(grid.rowDensity) && grid.rowDensity.length > 0 ? grid.rowDensity : [1];
    // Deterministic offset unless fixedOrigin directive present
    let offX = 0;
    let offY = 0;
    if (!grid.fixedOrigin) {
      const offRng = getBiomeRNG(seed || c._biomeSeed || 0, biomeKey, 101);
      offX = Math.floor(offRng() * gx);
      offY = Math.floor(offRng() * baseGy);
    }
    const plantRng = getBiomeRNG(seed || c._biomeSeed || 0, biomeKey, 103);
    const pick = makeWeightedPicker(weights, getBiomeRNG(seed || c._biomeSeed || 0, biomeKey, 102));
    if (grid.uniformRowCounts) {
      // Uniform row mode: every planted row attempts to use identical column positions;
      // perceived density differences arise from horizontal jitter scaled by rowDensity factors.
      const colsAvailable = Math.floor((cols - offX) / gx);
      const jitterX = Math.max(0, grid.jitterX | 0);
      if (colsAvailable > 0) {
        let y = offY;
        let rowIndex = 0;
        const [minSpace, maxSpace] =
          Array.isArray(grid.rowSpacingRange) && grid.rowSpacingRange.length === 2
            ? [Math.max(1, grid.rowSpacingRange[0] | 0), Math.max(1, grid.rowSpacingRange[1] | 0)]
            : [baseGy, baseGy];
        while (y < rows) {
          const densityFactor = rowDensity[rowIndex % rowDensity.length];
          const rowRng = getBiomeRNG(seed || c._biomeSeed || 0, biomeKey, 400 + rowIndex);
          for (let ci = 0; ci < colsAvailable; ci++) {
            let x = offX + ci * gx;
            if (x >= cols) break;
            if (densityScale < 1) {
              const sliderRand = rowRng();
              if (sliderRand > densityScale) continue;
            }
            if (jitterX > 0) {
              // Jitter scaled inversely by densityFactor so sparser rows look more irregular.
              const scale = densityFactor < 1 ? 1 + (1 - densityFactor) : 1;
              const j = Math.round((rowRng() - 0.5) * 2 * jitterX * scale);
              x = Math.min(cols - 1, Math.max(0, x + j));
            }
            const h = c.getTerrainHeight?.(x, y) ?? 0;
            if (h <= 0) continue;
            if (elevationFilter && !elevationFilter(c, h)) continue;
            const id = pick();
            if (!allowSpectral && isSpectralPlaceable(id)) continue;
            let placeX = x;
            let placeY = y;
            let placeHeight = h;
            if (isTropicalCluster(id)) {
              const relocated = relocateTropicalCandidate(c, x, y, h);
              if (!relocated) continue;
              placeX = relocated.x;
              placeY = relocated.y;
              placeHeight = relocated.height;
              if (placeHeight <= 0) continue;
              if (elevationFilter && !elevationFilter(c, placeHeight)) continue;
            }
            const _def0 = TERRAIN_PLACEABLES[id] || {};
            placePlant({
              generatedBiome: true,
              biomeKey,
              biomeSeed: seed ?? c._biomeSeed,
              type: 'plant',
              variantKey: id,
              modelKey: _def0.modelKey,
              placeableId: id,
              gridX: placeX,
              gridY: placeY,
            });
          }
          const span = Math.abs(maxSpace - minSpace);
          const jitter = span > 0 ? Math.floor(rowRng() * (span + 1)) : 0;
          y += Math.min(minSpace, maxSpace) + jitter;
          rowIndex++;
        }
      }
    } else {
      let y = offY;
      let rowIndex = 0;
      while (y < rows) {
        const densityFactor = rowDensity[rowIndex % rowDensity.length];
        for (let x = offX; x < cols; x += gx) {
          if (densityScale < 1) {
            const sliderRand = plantRng();
            if (sliderRand > densityScale) continue;
          }
          if (densityFactor < 1 && plantRng() > densityFactor) continue; // thin within row
          const h = c.getTerrainHeight?.(x, y) ?? 0;
          if (h <= 0) continue;
          if (elevationFilter && !elevationFilter(c, h)) continue;
          const id = pick();
          if (!allowSpectral && isSpectralPlaceable(id)) continue;
          let placeX = x;
          let placeY = y;
          let placeHeight = h;
          if (isTropicalCluster(id)) {
            const relocated = relocateTropicalCandidate(c, x, y, h);
            if (!relocated) continue;
            placeX = relocated.x;
            placeY = relocated.y;
            placeHeight = relocated.height;
            if (placeHeight <= 0) continue;
            if (elevationFilter && !elevationFilter(c, placeHeight)) continue;
          }
          placePlant({
            generatedBiome: true,
            biomeKey,
            biomeSeed: seed ?? c._biomeSeed,
            type: 'plant',
            variantKey: id,
            modelKey: (TERRAIN_PLACEABLES[id] || {}).modelKey,
            placeableId: id,
            gridX: placeX,
            gridY: placeY,
          });
        }
        const spacing = rowSpacings[rowIndex % rowSpacings.length];
        y += spacing;
        rowIndex++;
      }
    }
    return placements;
  }

  // ── Generic Candidate Collection & Placement ───────────────────

  // Generic candidate collection (with optional filters)
  const filterFn =
    typeof candidateFilter === 'string' ? candidateFilters[candidateFilter] : candidateFilter;
  const candidates = [];
  const coordRng = getBiomeRNG(seed || c._biomeSeed || 0, biomeKey, 555);
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const h = c.getTerrainHeight?.(x, y) ?? 0;
      // Depth gating rules:
      if (candidateFilter === 'swampDeep') {
        // Accept depths down to -3.2 via filter itself; no pre-skip except hard floor
        if (h < -3.2 || h > 2.6) continue;
      } else if (candidateFilter === 'swampEdge') {
        if (h <= 0 && !(h >= -1.0)) continue; // legacy edge allowance
      } else {
        if (h <= 0 && !elevationFilter) continue;
      }
      if (elevationFilter && !elevationFilter(c, h)) continue;
      if (filterFn && !filterFn(c, x, y, h, coordRng)) continue;
      if (cavernEngine && (!isCavernFloor(x, y) || isExcluded(x, y))) continue;
      candidates.push([x, y, h]);
    }
  }
  if (!candidates.length) return placements;
  const baseTargetRaw = candidates.length * effectiveDensity;
  const tropicalModifier = getTropicalDensityModifier(weights);
  const adjustedTargetRaw =
    tropicalModifier === 1 ? baseTargetRaw : baseTargetRaw * tropicalModifier;
  let target = Math.floor(adjustedTargetRaw);
  if (tropicalModifier === 1 && baseTargetRaw > 0 && target === 0) {
    target = 1;
  }
  // A small positive target otherwise makes sparse and dense scenery indistinguishable.
  if (
    !cavernEngine &&
    biomeKey !== 'town' &&
    tropicalModifier === 1 &&
    densityMultiplier > 1 &&
    candidates.length > 1
  )
    target = Math.max(target, 2);
  if (cavernEngine && ['cavern', 'crystalFields', 'crystalSpires'].includes(biomeKey)) {
    target = Math.max(1, Math.floor(target * 0.55));
    target = Math.min(target, formationLimit(densityMultiplier));
  }
  if (target <= 0) return placements;
  const placed = [];
  let attempts = 0;
  const maxAttempts = target * 20;
  const rng = getBiomeRNG(seed || c._biomeSeed || 0, biomeKey, 201);
  const pick = makeWeightedPicker(weights, getBiomeRNG(seed || c._biomeSeed || 0, biomeKey, 202));
  while (placed.length < target && attempts < maxAttempts) {
    attempts++;
    const cand = candidates[rngInt(rng, candidates.length)];
    if (!cand) continue;
    const [baseX, baseY, baseHeight] = cand;
    let placeX = baseX;
    let placeY = baseY;
    let placeHeight = baseHeight;
    let chosenWeights = weights;
    if (coastlinePalms) {
      const onCoast = isCoastlineTile(c, baseX, baseY);
      chosenWeights = boostPalmWeights(weights, onCoast ? 3 : 0.4);
    }
    // If coastline palm boost applied we need a new picker for that variation (deterministic via coordinate salt)
    let id;
    if (chosenWeights !== weights) {
      const coordSalt = (baseX * 73856093) ^ (baseY * 19349663);
      const localPick = makeWeightedPicker(
        chosenWeights,
        getBiomeRNG(seed || c._biomeSeed || 0, biomeKey, 300 + (coordSalt & 0xff))
      );
      id = localPick();
    } else {
      id = pick();
    }
    if (!id) continue;
    if (!allowSpectral && isSpectralPlaceable(id)) continue;
    if (isTropicalCluster(id)) {
      const relocated = relocateTropicalCandidate(c, placeX, placeY, placeHeight);
      if (!relocated) continue;
      placeX = relocated.x;
      placeY = relocated.y;
      placeHeight = relocated.height;
      if (placeHeight <= 0) continue;
      if (elevationFilter && !elevationFilter(c, placeHeight)) continue;
    }
    if (spacing > 0 && placed.some((p) => manhattan(p, [placeX, placeY]) < spacing)) continue;
    const accepted = placePlant({
      generatedBiome: true,
      biomeKey,
      biomeSeed: seed ?? c._biomeSeed,
      type: 'plant',
      variantKey: id,
      modelKey: (TERRAIN_PLACEABLES[id] || {}).modelKey,
      placeableId: id,
      gridX: placeX,
      gridY: placeY,
    });
    // Keep other established surface-biome distributions until they are recalibrated.
    if (accepted || (!cavernEngine && !settlementScenery)) placed.push([placeX, placeY]);
  }
  if (
    cavernEngine &&
    c.assetPack !== 'hearthfold' &&
    ['cavern', 'crystalFields', 'crystalSpires'].includes(biomeKey)
  )
    addFormationClusters({
      placements,
      placePlant,
      biomeKey,
      seed: seed ?? c._biomeSeed ?? 0,
      density: densityMultiplier,
      cols,
      rows,
    });
  return placements;
}

export function autoPopulateBiomeFlora(c, biomeKey, seed) {
  const gm = c?.gameManager;
  const pool = gm?.placeableMeshPool;
  if (!pool) return;
  const placements = expandHearthfoldWallStoreys(planBiomePopulation(c, biomeKey, seed), {
    tileWorldSize: gm.spatial?.tileWorldSize,
    elevationUnit: gm.spatial?.elevationUnit,
    getHeight: (x, y) => gm.getTerrainHeight(x, y),
  });
  for (const placement of placements) pool.addPlaceable(placement);
}

function boostPalmWeights(weights, factor) {
  const out = {};
  for (const [id, w] of Object.entries(weights)) {
    out[id] = /palm/i.test(id) ? w * factor : w;
  }
  return out;
}
