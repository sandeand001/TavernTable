import { CAVERN_BIOME_KEYS } from '../../config/biome/BiomeConstants.js';
import { TERRAIN_CONFIG } from '../../config/terrain/TerrainConstants.js';
import { createSeededRNG, hash32 } from '../../utils/SeededRNG.js';
import { createStructure, structureVolumes } from '../ConstructionBlueprints.js';
import { getConstructionAppearance } from '../../config/biome/ConstructionPalettes.js';
import { GRID_CONFIG } from '../../config/GameConstants.js';
import { TerrainGeometry } from '../TerrainGeometry.js';

export const CAVERN_SIDES = ['north', 'east', 'south', 'west'];
export const CAVERN_FLOOR_LEVEL = -8;
export const CAVERN_FLOOR_MAX_LEVEL = -5;
export const SHAPED_CAVERN_FLOOR_VERSION = 11;
export const SHAPED_CAVERN_EXTERIOR_VERSION = 12;
export const SHAPED_CAVERN_NATURAL_WALL_VERSION = 13;
export const SHAPED_CAVERN_RECIPE_VERSION = SHAPED_CAVERN_NATURAL_WALL_VERSION;
export const PLANNED_CAVERN_HEIGHTFIELD_VERSION = 14;
export const cavernFloorElevation = (x, z, seed) =>
  CAVERN_FLOOR_LEVEL + Math.round(Math.sin(x * 0.19 + seed) * Math.cos(z * 0.17 - seed) * 0.7);
export const cavernRidgeElevation = (x, z, seed) =>
  8 + Math.round(Math.sin(x * 0.37 + seed) + Math.cos(z * 0.29 - seed));
const CAVERN_LAYOUTS = {
  cavern: {
    exits: ['north', 'east'],
    rooms: [
      [0.5, 0.5, 0.36, 0.34],
      [0.28, 0.31, 0.26, 0.23],
      [0.72, 0.32, 0.23, 0.26],
      [0.68, 0.72, 0.27, 0.23],
      [0.29, 0.7, 0.24, 0.26],
    ],
  },
  fungalGrove: {
    exits: ['north', 'south'],
    rooms: [
      [0.5, 0.5, 0.3, 0.32],
      [0.3, 0.28, 0.25, 0.21],
      [0.7, 0.72, 0.25, 0.22],
      [0.7, 0.28, 0.18, 0.2],
      [0.3, 0.72, 0.2, 0.18],
    ],
  },
  crystalFields: {
    exits: ['north', 'east', 'west'],
    rooms: [
      [0.5, 0.5, 0.3, 0.3],
      [0.25, 0.25, 0.19, 0.2],
      [0.75, 0.25, 0.19, 0.2],
      [0.25, 0.75, 0.19, 0.2],
      [0.75, 0.75, 0.19, 0.2],
      [0.5, 0.2, 0.16, 0.22],
      [0.5, 0.8, 0.16, 0.22],
    ],
  },
  crystalSpires: {
    exits: ['south', 'west'],
    rooms: [
      [0.5, 0.5, 0.27, 0.4],
      [0.3, 0.2, 0.2, 0.24],
      [0.7, 0.2, 0.2, 0.24],
      [0.3, 0.8, 0.2, 0.24],
      [0.7, 0.8, 0.2, 0.24],
    ],
  },
  eldritchRift: {
    exits: ['north', 'east', 'south'],
    rooms: [
      [0.24, 0.3, 0.22, 0.28],
      [0.72, 0.3, 0.25, 0.21],
      [0.48, 0.5, 0.28, 0.23],
      [0.28, 0.72, 0.24, 0.2],
      [0.74, 0.72, 0.22, 0.27],
    ],
  },
};

export function defaultCavernExits(biomeKey, seed) {
  const layout = CAVERN_LAYOUTS[biomeKey];
  if (!layout || !Number.isInteger(seed) || seed < 0 || seed > 0xffffffff)
    throw new Error('Choose a valid underground biome and cavern seed');
  const rotation = (seed >>> 0) % CAVERN_SIDES.length;
  return layout.exits.map(
    (side) => CAVERN_SIDES[(CAVERN_SIDES.indexOf(side) + rotation) % CAVERN_SIDES.length]
  );
}

// -- Saved recipes --

export function normalizeCavernRecipe(value) {
  const planned = [
    8,
    9,
    10,
    SHAPED_CAVERN_FLOOR_VERSION,
    SHAPED_CAVERN_EXTERIOR_VERSION,
    SHAPED_CAVERN_RECIPE_VERSION,
    PLANNED_CAVERN_HEIGHTFIELD_VERSION,
  ].includes(value?.version);
  const validFeet = (feet) =>
    Number.isSafeInteger(feet) && feet >= 0 && feet < 500 && feet % 5 === 0;
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.keys(value).some(
      (key) =>
        !(
          planned
            ? ['version', 'kind', 'seed', 'exits', 'openings', 'landings']
            : ['version', 'kind', 'seed', 'exits', 'entranceWidth']
        ).includes(key)
    ) ||
    ![
      1,
      2,
      3,
      4,
      5,
      6,
      7,
      8,
      9,
      10,
      SHAPED_CAVERN_FLOOR_VERSION,
      SHAPED_CAVERN_EXTERIOR_VERSION,
      SHAPED_CAVERN_RECIPE_VERSION,
      PLANNED_CAVERN_HEIGHTFIELD_VERSION,
    ].includes(value.version) ||
    !['main', 'chamber', 'tunnel'].includes(value.kind) ||
    !Number.isInteger(value.seed) ||
    value.seed < 0 ||
    value.seed > 0xffffffff ||
    !Array.isArray(value.exits) ||
    value.exits.length > 4 ||
    new Set(value.exits).size !== value.exits.length ||
    value.exits.some((side) => !CAVERN_SIDES.includes(side)) ||
    (value.entranceWidth !== undefined &&
      (planned || value.version !== 7 || value.entranceWidth !== 2)) ||
    (planned &&
      (!Array.isArray(value.openings) ||
        value.openings.length > 400 ||
        value.openings.some(
          (entry) =>
            !entry ||
            typeof entry !== 'object' ||
            Object.keys(entry).some((key) => !['side', 'offsetFeet'].includes(key)) ||
            !CAVERN_SIDES.includes(entry.side) ||
            !validFeet(entry.offsetFeet)
        ) ||
        new Set(value.openings.map((entry) => `${entry.side}:${entry.offsetFeet}`)).size !==
          value.openings.length ||
        !Array.isArray(value.landings) ||
        value.landings.length > 2000 ||
        value.landings.some(
          (entry) =>
            !entry ||
            typeof entry !== 'object' ||
            Object.keys(entry).some((key) => !['xFeet', 'zFeet'].includes(key)) ||
            !validFeet(entry.xFeet) ||
            !validFeet(entry.zFeet)
        ) ||
        new Set(value.landings.map((entry) => `${entry.xFeet}:${entry.zFeet}`)).size !==
          value.landings.length ||
        JSON.stringify(value.exits) !==
          JSON.stringify([...new Set(value.openings.map(({ side }) => side))])))
  )
    throw new Error('The saved cavern interior recipe is invalid');
  return {
    version: value.version,
    kind: value.kind,
    seed: value.seed,
    exits: [...value.exits],
    ...(value.entranceWidth !== undefined ? { entranceWidth: value.entranceWidth } : {}),
    ...(planned
      ? {
          openings: value.openings.map((entry) => ({ ...entry })),
          landings: value.landings.map((entry) => ({ ...entry })),
        }
      : {}),
  };
}

export function oppositeCavernSide(side) {
  if (!CAVERN_SIDES.includes(side)) throw new Error('Choose a valid cavern entrance side');
  return CAVERN_SIDES[(CAVERN_SIDES.indexOf(side) + 2) % 4];
}

export function cavernExitsForCount(biomeKey, seed, count) {
  if (!Number.isInteger(count) || count < 1 || count > CAVERN_SIDES.length)
    throw new Error('Choose between one and four cavern entrances');
  const preferred = defaultCavernExits(biomeKey, seed);
  return [...preferred, ...CAVERN_SIDES.filter((side) => !preferred.includes(side))].slice(
    0,
    count
  );
}

// -- Elevation sculpting --

export function createCavernInterior({
  biomeKey,
  seed,
  cols,
  rows,
  kind = 'main',
  exits = null,
  feetPerLevel = 1.5,
  recipeVersion = 7,
}) {
  if (
    !CAVERN_BIOME_KEYS.includes(biomeKey) ||
    !Number.isInteger(cols) ||
    !Number.isInteger(rows) ||
    cols < 5 ||
    rows < 5
  )
    throw new Error('Cavern interiors need an underground biome and at least a 5-square map');
  const selectedExits =
    exits ?? (recipeVersion >= 6 ? defaultCavernExits(biomeKey, seed) : ['north', 'east']);
  const cavern = normalizeCavernRecipe({
    version: recipeVersion,
    kind,
    seed,
    exits: selectedExits,
  });
  const candidates = [];
  const random = createSeededRNG((Math.imul(seed, 0x9e3779b1) ^ 0x48d1a52b) >>> 0, 347);
  const roomLayout =
    recipeVersion >= 6
      ? CAVERN_LAYOUTS[biomeKey].rooms
      : [
          [0.5, 0.5, 0.36, 0.34],
          [0.28, 0.31, 0.26, 0.23],
          [0.72, 0.32, 0.23, 0.26],
          [0.68, 0.72, 0.27, 0.23],
          [0.29, 0.7, 0.24, 0.26],
        ];
  const rooms = roomLayout.map(([x, z, rx, rz], index) => ({
    x: index ? x + (random() - 0.5) * 0.06 : x,
    z: index ? z + (random() - 0.5) * 0.06 : z,
    rx: rx * (0.93 + random() * 0.14),
    rz: rz * (0.93 + random() * 0.14),
  }));
  let heights = Array.from({ length: rows }, (_, z) =>
    Array.from({ length: cols }, (_, x) => {
      const px = (x + 0.5) / cols,
        pz = (z + 0.5) / rows;
      let distance;
      if (kind === 'tunnel') {
        const horizontal = cols >= rows;
        const along = horizontal ? px : pz,
          across = horizontal ? pz : px;
        const center = 0.5 + Math.sin(along * 7 + seed) * 0.12;
        distance = Math.abs(across - center) / (0.21 + Math.sin(along * 11 + seed) * 0.035);
      } else {
        distance = Math.min(
          ...rooms.map((room) => Math.hypot((px - room.x) / room.rx, (pz - room.z) / room.rz))
        );
        distance += Math.sin(x * 0.57 + z * 0.31 + seed) * 0.045;
      }
      const floor = cavernFloorElevation(x, z, seed);
      const ridge = cavernRidgeElevation(x, z, seed);
      const level =
        x === 0 || z === 0 || x === cols - 1 || z === rows - 1
          ? ridge
          : distance <= 1
            ? floor
            : distance < 1.12
              ? -2 + Math.round((distance - 1) * 70)
              : ridge;
      return Math.max(TERRAIN_CONFIG.MIN_HEIGHT, Math.min(TERRAIN_CONFIG.MAX_HEIGHT, level));
    })
  );
  if (kind !== 'tunnel' && recipeVersion < 5) {
    const positions = [
      [0.31, 0.34],
      [0.72, recipeVersion === 2 ? 0.4 : 0.3],
      [0.43, 0.73],
      [0.7, 0.7],
    ];
    const count = Math.min(positions.length, Math.max(1, Math.floor(Math.min(cols, rows) / 8)));
    for (let i = 0; i < count; i++) {
      const cx = Math.floor(cols * (positions[i][0] + (random() - 0.5) * 0.06)),
        cz = Math.floor(rows * (positions[i][1] + (random() - 0.5) * 0.06));
      if (heights[cz][cx] > CAVERN_FLOOR_MAX_LEVEL) continue;
      const radius = Math.min(3.5, Math.max(1.4, Math.min(cols, rows) / 10)),
        peak = 5 + Math.floor(random() * 5);
      if (recipeVersion >= 3) {
        candidates.push({ cx, cz, peak });
        continue;
      }
      for (
        let z = Math.max(1, Math.floor(cz - radius));
        z < Math.min(rows - 1, cz + radius + 1);
        z++
      )
        for (
          let x = Math.max(1, Math.floor(cx - radius));
          x < Math.min(cols - 1, cx + radius + 1);
          x++
        ) {
          const distance = Math.hypot((x - cx) / radius, (z - cz) / (radius * 0.8));
          if (distance >= 1) continue;
          heights[z][x] = Math.max(
            heights[z][x],
            Math.round(
              CAVERN_FLOOR_LEVEL + (peak - CAVERN_FLOOR_LEVEL) * Math.pow(1 - distance, 0.55)
            )
          );
        }
    }
  }
  for (
    let z = Math.max(1, Math.floor(rows / 2) - 1);
    z <= Math.min(rows - 2, Math.floor(rows / 2) + 1);
    z++
  )
    for (
      let x = Math.max(1, Math.floor(cols / 2) - 1);
      x <= Math.min(cols - 2, Math.floor(cols / 2) + 1);
      x++
    )
      heights[z][x] = CAVERN_FLOOR_LEVEL;
  for (const side of selectedExits)
    heights = sculptCavernPassage(heights, side, { seed, recipeVersion });
  const reserved = new Set(
    selectedExits.flatMap((side) =>
      cavernPassageCells(side, cols, rows).map(({ x, z }) => `${x}:${z}`)
    )
  );
  const formationsRandom = createSeededRNG(seed, 839);
  const structures = candidates
    .filter(({ cx, cz }) => {
      for (let z = Math.max(0, cz - 2); z <= Math.min(rows - 1, cz + 2); z++)
        for (let x = Math.max(0, cx - 2); x <= Math.min(cols - 1, cx + 2); x++)
          if (reserved.has(`${x}:${z}`)) return false;
      return heights[cz][cx] <= CAVERN_FLOOR_MAX_LEVEL;
    })
    .map(({ cx, cz, peak }, index) => {
      const heightFeet = Math.min(
        60,
        Math.max(
          18,
          (peak - heights[cz][cx]) *
            feetPerLevel *
            (recipeVersion >= 4 ? 0.85 + formationsRandom() * 0.4 : 1)
        )
      );
      return createStructure({
        id: `generated-${biomeKey}-${seed}-stalagmite-${index + 1}`,
        name: `Cavern Stalagmite ${index + 1}`,
        kind: 'stalagmite',
        source: 'generated',
        xFeet: (cx + 0.5) * 5,
        zFeet: (cz + 0.5) * 5,
        baseFeet: heights[cz][cx] * feetPerLevel,
        heightFeet,
        diameterFeet:
          recipeVersion >= 4
            ? Math.round(heightFeet * (0.18 + formationsRandom() * 0.06) * 2) / 2
            : 15,
        rockProfileVersion: recipeVersion >= 4 ? 2 : 1,
        appearance: getConstructionAppearance(
          biomeKey,
          recipeVersion >= 4 ? index + 2 : 2,
          seed % 4
        ),
      });
    });
  return {
    heights,
    cavern,
    geometry: structures.length
      ? { version: 3, structures, volumes: structures.flatMap(structureVolumes) }
      : { version: 1, volumes: [] },
  };
}

export function createPlannedCavernInterior({
  biomeKey,
  seed,
  cols,
  rows,
  kind = 'chamber',
  openings = [],
  landings = [],
  recipeVersion = 8,
  feetPerLevel = 1.5,
}) {
  if (
    !CAVERN_BIOME_KEYS.includes(biomeKey) ||
    !Number.isInteger(cols) ||
    !Number.isInteger(rows) ||
    cols < 1 ||
    rows < 1 ||
    cols > GRID_CONFIG.MAX_COLS ||
    rows > GRID_CONFIG.MAX_ROWS ||
    !Array.isArray(openings) ||
    !Array.isArray(landings) ||
    ![
      8,
      9,
      10,
      SHAPED_CAVERN_FLOOR_VERSION,
      SHAPED_CAVERN_EXTERIOR_VERSION,
      SHAPED_CAVERN_RECIPE_VERSION,
      PLANNED_CAVERN_HEIGHTFIELD_VERSION,
    ].includes(recipeVersion) ||
    !Number.isFinite(feetPerLevel) ||
    feetPerLevel < 0
  )
    throw new Error('Choose a valid planned cavern grid and biome');
  const cavern = normalizeCavernRecipe({
    version: recipeVersion,
    kind,
    seed,
    exits: [...new Set(openings.map(({ side }) => side))],
    openings,
    landings,
  });
  if (
    cavern.openings.some(
      ({ side, offsetFeet }) => offsetFeet >= 5 * (['north', 'south'].includes(side) ? cols : rows)
    ) ||
    cavern.landings.some(({ xFeet, zFeet }) => xFeet >= cols * 5 || zFeet >= rows * 5)
  )
    throw new Error('A planned cavern connection lies outside its room');
  const base =
    cols >= 5 && rows >= 5
      ? createCavernInterior({ biomeKey, seed, cols, rows, kind, exits: [], recipeVersion: 7 })
      : {
          heights: Array.from({ length: rows }, () => Array(cols).fill(CAVERN_FLOOR_LEVEL)),
          geometry: { version: 1, volumes: [] },
        };
  const heights = base.heights.map((row) => [...row]);
  const centerX = Math.floor(cols / 2);
  const centerZ = Math.floor(rows / 2);
  heights[centerZ][centerX] = CAVERN_FLOOR_LEVEL;
  const carve = (startX, startZ, key) => {
    let x = startX;
    let z = startZ;
    const random = createSeededRNG(hash32(`${seed}:${key}`), 947);
    while (x !== centerX || z !== centerZ) {
      heights[z][x] = CAVERN_FLOOR_LEVEL;
      if (x !== centerX && (z === centerZ || random() < 0.5)) x += Math.sign(centerX - x);
      else z += Math.sign(centerZ - z);
    }
  };
  for (const opening of cavern.openings) {
    const cells = cavernEntranceCells(opening.side, cols, rows, opening.offsetFeet);
    for (const { x, z } of cells) heights[z][x] = CAVERN_FLOOR_LEVEL;
    const start = cells.at(-1);
    carve(start.x, start.z, `${opening.side}:${opening.offsetFeet}`);
  }
  for (const landing of cavern.landings)
    carve(landing.xFeet / 5, landing.zFeet / 5, `landing:${landing.xFeet}:${landing.zFeet}`);
  if (recipeVersion >= 9 && (cols < 5 || rows < 5))
    base.geometry = createNarrowCavernWalls({
      biomeKey,
      cols,
      rows,
      floorFeet: CAVERN_FLOOR_LEVEL * feetPerLevel,
      openings: cavern.openings,
    });
  return { heights, cavern, geometry: base.geometry };
}

export function createNarrowCavernWalls({ biomeKey, cols, rows, floorFeet, openings }) {
  if (
    !CAVERN_BIOME_KEYS.includes(biomeKey) ||
    !Number.isInteger(cols) ||
    cols < 1 ||
    !Number.isInteger(rows) ||
    rows < 1 ||
    !Number.isFinite(floorFeet) ||
    !Array.isArray(openings) ||
    openings.some(
      ({ side, offsetFeet }) =>
        !CAVERN_SIDES.includes(side) ||
        !Number.isSafeInteger(offsetFeet) ||
        offsetFeet < 0 ||
        offsetFeet % 5 !== 0 ||
        offsetFeet >= 5 * (['north', 'south'].includes(side) ? cols : rows)
    )
  )
    throw new Error('Choose a valid narrow cavern boundary and openings');
  const width = cols * 5;
  const depth = rows * 5;
  const geometry = new TerrainGeometry({
    widthFeet: width,
    depthFeet: depth,
    getTerrainHeightFeet: () => floorFeet,
  });
  const bounds = (side, start, end, top) => {
    const horizontal = ['north', 'south'].includes(side);
    const normal = ['north', 'west'].includes(side) ? 0 : (horizontal ? depth : width) - 1;
    return horizontal
      ? { min: { x: start, y: floorFeet, z: normal }, max: { x: end, y: top, z: normal + 1 } }
      : { min: { x: normal, y: floorFeet, z: start }, max: { x: normal + 1, y: top, z: end } };
  };
  for (const side of CAVERN_SIDES)
    geometry.addSolid({
      id: `planned-cavern:wall:${side}`,
      layerId: 'ground',
      bounds: bounds(side, 0, ['north', 'south'].includes(side) ? width : depth, floorFeet + 10),
      materialRole: 'rock',
      materialColor: cavernRockColor(biomeKey),
      materialStyle: 'rock',
      source: 'generated',
    });
  for (const [index, opening] of openings.entries())
    geometry.carve({
      id: `planned-cavern:opening:${index + 1}`,
      layerId: 'ground',
      bounds: bounds(opening.side, opening.offsetFeet, opening.offsetFeet + 5, floorFeet + 8),
      source: 'generated',
    });
  return geometry.save();
}

export function cavernPassageCells(side, cols, rows) {
  if (
    !CAVERN_SIDES.includes(side) ||
    !Number.isInteger(cols) ||
    !Number.isInteger(rows) ||
    cols < 5 ||
    rows < 5
  )
    throw new Error('Choose a valid cavern passage side and map dimensions');
  const cx = Math.floor(cols / 2),
    cz = Math.floor(rows / 2);
  const half = Math.min(1, Math.floor((Math.min(cols, rows) - 3) / 4));
  const cells = [];
  for (let z = 0; z < rows; z++)
    for (let x = 0; x < cols; x++)
      if (
        {
          north: Math.abs(x - cx) <= half && z <= cz + 1,
          east: Math.abs(z - cz) <= half && x >= cx - 1,
          south: Math.abs(x - cx) <= half && z >= cz - 1,
          west: Math.abs(z - cz) <= half && x <= cx + 1,
        }[side]
      )
        cells.push({ x, z });
  return cells;
}

export function cavernEntranceCells(side, cols, rows, offsetFeet = undefined, entranceWidth = 3) {
  if (![2, 3].includes(entranceWidth) || (offsetFeet !== undefined && entranceWidth !== 3))
    throw new Error('Choose a valid cavern entrance width');
  if (offsetFeet !== undefined) {
    const horizontal = ['north', 'south'].includes(side);
    const length = horizontal ? cols : rows;
    if (
      !CAVERN_SIDES.includes(side) ||
      !Number.isInteger(cols) ||
      !Number.isInteger(rows) ||
      cols < 1 ||
      rows < 1 ||
      !Number.isSafeInteger(offsetFeet) ||
      offsetFeet < 0 ||
      offsetFeet % 5 !== 0 ||
      offsetFeet >= length * 5
    )
      throw new Error('Choose a valid positioned cavern entrance');
    const slot = offsetFeet / 5;
    const depth = horizontal ? rows : cols;
    return Array.from({ length: Math.min(2, depth) }, (_, index) => {
      const inward = ['north', 'west'].includes(side) ? index : depth - 1 - index;
      return horizontal ? { x: slot, z: inward } : { x: inward, z: slot };
    });
  }
  const passage = cavernPassageCells(side, cols, rows);
  const horizontal = side === 'north' || side === 'south';
  const length = horizontal ? cols : rows;
  const start = Math.round((length / 2 - 1) / 2) * 2;
  return passage.filter(
    ({ x, z }) =>
      (entranceWidth === 3 ||
        ((horizontal ? x : z) >= start && (horizontal ? x : z) < start + entranceWidth)) &&
      (side === 'north'
        ? z < 2
        : side === 'south'
          ? z >= rows - 2
          : side === 'west'
            ? x < 2
            : x >= cols - 2)
  );
}

export function cavernRecipeEntrances(cavern, cols, rows) {
  return cavern.version >= 8
    ? cavern.openings.flatMap(({ side, offsetFeet }) =>
        cavernEntranceCells(side, cols, rows, offsetFeet)
      )
    : cavern.exits.flatMap((side) =>
        cavernEntranceCells(side, cols, rows, undefined, cavern.entranceWidth ?? 3)
      );
}

export function cavernRecipeRoutes(cavern, cols, rows, getHeight) {
  return naturalCavernRoutes({
    cols,
    rows,
    getHeight,
    exits: cavern.exits,
    seed: cavern.seed,
    ...(cavern.version >= 8 ? { openings: cavern.openings, landings: cavern.landings } : {}),
  });
}

export function cavernSceneryRouteCells(cavern, cols, rows, getHeight, supplied = undefined) {
  if (supplied === undefined)
    return cavernRecipeRoutes(cavern, cols, rows, getHeight).flatMap(({ cells }) => cells);
  if (
    !Array.isArray(supplied) ||
    supplied.length > cols * rows ||
    supplied.some(
      (cell) =>
        !cell ||
        !Number.isInteger(cell.x) ||
        !Number.isInteger(cell.z) ||
        cell.x < 0 ||
        cell.z < 0 ||
        cell.x >= cols ||
        cell.z >= rows
    )
  )
    throw new Error('Cavern scenery requires valid reserved route cells');
  return supplied.map(({ x, z }) => ({ x, z }));
}

export function naturalCavernRoutes({ cols, rows, getHeight, exits, openings, landings, seed }) {
  const planned = openings !== undefined || landings !== undefined;
  if (
    !Number.isInteger(cols) ||
    !Number.isInteger(rows) ||
    cols < (planned ? 1 : 5) ||
    rows < (planned ? 1 : 5) ||
    typeof getHeight !== 'function' ||
    !Array.isArray(exits) ||
    exits.some((side) => !CAVERN_SIDES.includes(side)) ||
    new Set(exits).size !== exits.length ||
    (planned &&
      (!Array.isArray(openings) ||
        !Array.isArray(landings) ||
        openings.some(
          (entry) =>
            !CAVERN_SIDES.includes(entry?.side) ||
            !Number.isSafeInteger(entry.offsetFeet) ||
            entry.offsetFeet < 0 ||
            entry.offsetFeet % 5 !== 0 ||
            entry.offsetFeet >= 5 * (['north', 'south'].includes(entry.side) ? cols : rows)
        ) ||
        landings.some(
          (entry) =>
            !Number.isSafeInteger(entry?.xFeet) ||
            !Number.isSafeInteger(entry?.zFeet) ||
            entry.xFeet < 0 ||
            entry.zFeet < 0 ||
            entry.xFeet % 5 !== 0 ||
            entry.zFeet % 5 !== 0 ||
            entry.xFeet >= cols * 5 ||
            entry.zFeet >= rows * 5
        ))) ||
    !Number.isInteger(seed) ||
    seed < 0 ||
    seed > 0xffffffff
  )
    throw new Error('Natural cavern routes require a valid grid, seed and entrances');
  const centerX = Math.floor(cols / 2);
  const centerZ = Math.floor(rows / 2);
  const center = centerZ * cols + centerX;
  const starts = {
    north: centerX,
    east: centerZ * cols + cols - 1,
    south: (rows - 1) * cols + centerX,
    west: centerZ * cols,
  };
  const search = (start, random) => {
    const parents = new Int32Array(cols * rows).fill(-1);
    const queue = new Int32Array(cols * rows);
    let tail = 0;
    queue[tail++] = start;
    parents[start] = start;
    for (let head = 0; head < tail; head++) {
      const current = queue[head];
      const x = current % cols;
      const z = Math.floor(current / cols);
      const neighbors = [
        [x - 1, z],
        [x + 1, z],
        [x, z - 1],
        [x, z + 1],
      ];
      for (let index = neighbors.length - 1; index > 0; index--) {
        const other = Math.floor(random() * (index + 1));
        [neighbors[index], neighbors[other]] = [neighbors[other], neighbors[index]];
      }
      for (const [nextX, nextZ] of neighbors) {
        if (nextX < 0 || nextZ < 0 || nextX >= cols || nextZ >= rows) continue;
        const next = nextZ * cols + nextX;
        if (parents[next] !== -1 || getHeight(nextX, nextZ) !== CAVERN_FLOOR_LEVEL) continue;
        parents[next] = current;
        queue[tail++] = next;
      }
    }
    return parents;
  };
  const endpoints = planned
    ? [
        ...openings.map((entry) => {
          const cell = cavernEntranceCells(entry.side, cols, rows, entry.offsetFeet)[0];
          return { ...entry, start: cell.z * cols + cell.x };
        }),
        ...landings.map((entry) => ({
          ...entry,
          start: (entry.zFeet / 5) * cols + entry.xFeet / 5,
        })),
      ]
    : exits.map((side) => ({ side, start: starts[side] }));
  return endpoints.map((endpoint) => {
    const { side, start } = endpoint;
    if (
      getHeight(start % cols, Math.floor(start / cols)) !== CAVERN_FLOOR_LEVEL ||
      getHeight(centerX, centerZ) !== CAVERN_FLOOR_LEVEL
    )
      throw new Error('A cavern entrance has no level, supported route to its center');
    const random = createSeededRNG(
      planned
        ? hash32(
            `${seed}:${side || 'landing'}:${endpoint.offsetFeet ?? endpoint.xFeet}:${endpoint.zFeet ?? ''}`
          )
        : (seed ^ Math.imul(CAVERN_SIDES.indexOf(side) + 1, 0x9e3779b1)) >>> 0,
      941
    );
    const fromStart = search(start, random);
    const fromCenter = search(center, random);
    if (fromStart[center] === -1) throw new Error('A cavern entrance has no connected level floor');
    const shift = Math.min(4, Math.max(1, Math.floor(Math.min(cols, rows) / 8)));
    const sign = random() < 0.5 ? -1 : 1;
    const startX = start % cols;
    const startZ = Math.floor(start / cols);
    const desiredX = (startX + centerX) / 2 + (startX === centerX ? sign * shift : 0);
    const desiredZ = (startZ + centerZ) / 2 + (startZ === centerZ ? sign * shift : 0);
    let waypoint = center;
    let best = Infinity;
    for (let index = 0; index < cols * rows; index++) {
      if (fromStart[index] === -1 || fromCenter[index] === -1) continue;
      const x = index % cols;
      const z = Math.floor(index / cols);
      const score = Math.hypot(x - desiredX, z - desiredZ);
      if (score < best) {
        best = score;
        waypoint = index;
      }
    }
    const first = [];
    for (let index = waypoint; ; index = fromStart[index]) {
      first.push(index);
      if (index === start) break;
    }
    first.reverse();
    for (let index = waypoint; index !== center;) {
      index = fromCenter[index];
      first.push(index);
    }
    return {
      ...(side ? { side } : {}),
      ...(endpoint.offsetFeet === undefined ? {} : { offsetFeet: endpoint.offsetFeet }),
      ...(endpoint.xFeet === undefined ? {} : { xFeet: endpoint.xFeet, zFeet: endpoint.zFeet }),
      cells: first.map((index) => ({ x: index % cols, z: Math.floor(index / cols) })),
    };
  });
}

export function sculptCavernPassage(
  heights,
  side,
  { seed = 0, recipeVersion = 6, entranceWidth = 3 } = {}
) {
  if (!Number.isInteger(recipeVersion) || recipeVersion < 1 || recipeVersion > 7)
    throw new Error('Choose a supported cavern passage recipe');
  const result = heights.map((row) => [...row]);
  const rows = result.length;
  const cols = result[0].length;
  if (recipeVersion < 7) {
    for (const { x, z } of cavernPassageCells(side, cols, rows)) result[z][x] = CAVERN_FLOOR_LEVEL;
    return result;
  }
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff)
    throw new Error('A natural cavern passage requires a valid seed');
  const entrance = cavernEntranceCells(side, cols, rows, undefined, entranceWidth);
  const horizontal = side === 'east' || side === 'west';
  const centerAlong = Math.floor((horizontal ? cols : rows) / 2);
  const centerAcross = Math.floor((horizontal ? rows : cols) / 2);
  const edgeAlong = side === 'north' || side === 'west' ? 0 : (horizontal ? cols : rows) - 1;
  const distance = Math.abs(centerAlong - edgeAlong);
  const direction = Math.sign(centerAlong - edgeAlong);
  const crossLimit = (horizontal ? rows : cols) - 2;
  const random = createSeededRNG(
    (seed ^ Math.imul(CAVERN_SIDES.indexOf(side) + 1, 0x85ebca6b)) >>> 0,
    947
  );
  const amplitude = Math.min(4, Math.max(1, Math.floor(Math.min(cols, rows) / 8)));
  const sign = random() < 0.5 ? -1 : 1;
  const phase = random() * Math.PI * 2;
  const route = [];
  let across = centerAcross;
  const append = (along, cross) =>
    route.push(horizontal ? { x: along, z: cross } : { x: cross, z: along });
  for (let step = 0; step <= distance; step++) {
    const along = edgeAlong + direction * step;
    const t = step / distance;
    const bend = Math.sin(Math.PI * t) * (0.78 + 0.22 * Math.sin(2 * Math.PI * t + phase));
    const target = Math.max(
      1,
      Math.min(crossLimit, centerAcross + Math.round(sign * amplitude * bend))
    );
    append(along, across);
    while (across !== target) {
      across += Math.sign(target - across);
      append(along, across);
    }
  }
  for (const { x, z } of entrance) result[z][x] = CAVERN_FLOOR_LEVEL;
  for (const { x, z } of route) {
    result[z][x] = CAVERN_FLOOR_LEVEL;
    // Per-cell decisions keep repeated passage carving idempotent.
    for (const [dx, dz] of [
      [-1, 0],
      [1, 0],
      [0, -1],
      [0, 1],
    ]) {
      const nx = x + dx;
      const nz = z + dz;
      if (
        nx > 0 &&
        nz > 0 &&
        nx < cols - 1 &&
        nz < rows - 1 &&
        result[nz][nx] > CAVERN_FLOOR_MAX_LEVEL &&
        hash32(`${seed}:${side}:${nx}:${nz}:cavern-passage`) / 0x100000000 < 0.45
      )
        result[nz][nx] = CAVERN_FLOOR_LEVEL;
    }
  }
  return result;
}

export function cavernEndpoint(side, width, depth) {
  if (!CAVERN_SIDES.includes(side)) throw new Error('Choose a valid cavern entrance side');
  const [x, z] = {
    north: [width / 2, 2.5],
    east: [width - 2.5, depth / 2],
    south: [width / 2, depth - 2.5],
    west: [2.5, depth / 2],
  }[side];
  return { x, y: 0, z };
}

// -- Rock palette --

export function cavernRockColor(key) {
  const color = {
    cavern: 0x716b60,
    fungalGrove: 0x62705b,
    crystalFields: 0x657187,
    crystalSpires: 0x626c87,
    eldritchRift: 0x725e79,
  }[key];
  if (color === undefined) throw new Error('Choose an underground biome for cavern rock');
  return color;
}

export function getCavernSurfaceColor(x, z, y, span) {
  const base = span.materialColor ?? 0x716b60;
  const shade =
    0.87 + Math.sin(x * 0.23 + z * 0.31) * 0.055 + Math.sin(y * 0.41 + z * 0.17 - x * 0.13) * 0.055;
  const channel = (shift) => Math.min(255, Math.round(((base >> shift) & 255) * shade));
  return (channel(16) << 16) | (channel(8) << 8) | channel(0);
}
