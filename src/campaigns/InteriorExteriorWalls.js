import { CAVERN_BIOME_KEYS, PLANNED_INTERIOR_BIOMES } from '../config/biome/BiomeConstants.js';
import { getConstructionAppearance } from '../config/biome/ConstructionPalettes.js';
import { HEARTHFOLD_INTERIOR_WALLS } from '../config/assets/HearthfoldAssets.js';
import { PROTECTED_SCENERY_PACKS } from '../config/assets/BiomeSceneryAssets.js';
import { cavernRidgeElevation, cavernRockColor } from '../terrain/generation/CavernInteriors.js';
import { createBoxCell, createConvexCell, subtractCell } from '../terrain/ConvexGeometry.js';
import { interiorWallGridLocation } from './InteriorAreaShape.js';
import { windowCreatureDimensions } from './CampaignConnectionGeometry.js';

const CELL_FEET = 5;
const PADDING_CELLS = 2;
const DIRECTIONS = {
  north: [0, -1],
  east: [1, 0],
  south: [0, 1],
  west: [-1, 0],
};

export function createInteriorExteriorWalls(
  map,
  openings,
  {
    assetPack = 'standard',
    wallHeightFeet: requestedHeightFeet,
    wallHeightZones = [],
    parapet = false,
  } = {}
) {
  const { grid, terrain } = map;
  const mask = grid.interiorMask;
  if (
    grid.exteriorWalls !== true ||
    !PLANNED_INTERIOR_BIOMES.includes(terrain.biome) ||
    !Array.isArray(mask) ||
    !Array.isArray(openings) ||
    typeof parapet !== 'boolean' ||
    (parapet && CAVERN_BIOME_KEYS.includes(terrain.biome)) ||
    !['standard', ...Object.keys(PROTECTED_SCENERY_PACKS)].includes(assetPack)
  )
    throw new Error('Exterior walls require a planned room footprint and its openings');
  const inside = (x, z) => mask[z]?.[x] === true;
  const key = (x, z) => `${x}:${z}`;
  const tunnel = new Set();
  const openingEdges = new Map();
  const area = { widthFeet: grid.cols * CELL_FEET, depthFeet: grid.rows * CELL_FEET };
  for (const end of openings) {
    if (!end.side) continue;
    const direction = DIRECTIONS[end.side];
    if (!direction) throw new Error('An exterior wall opening has an invalid direction');
    const { x, z } = interiorWallGridLocation(grid, end);
    const horizontal = ['north', 'south'].includes(end.side);
    const center = end.door && (horizontal ? end.door.center.x : end.door.center.z);
    const aperture =
      (end.window ? { ...end.window, wallFeet: end.wallFeet } : null) ??
      (end.door
        ? {
            centerFeet: center,
            wallFeet: end.wallFeet,
            widthFeet: end.door.widthFeet,
            sillFeet: end.door.center.y,
            heightFeet: end.door.heightFeet,
            ...(end.door.outlineFeet
              ? {
                  openingOutlineFeet: end.door.outlineFeet.map(([along, height]) => [
                    center + along,
                    end.door.center.y + height,
                  ]),
                }
              : {}),
          }
        : null);
    const first = aperture
      ? Math.floor((aperture.centerFeet - aperture.widthFeet / 2) / CELL_FEET)
      : horizontal
        ? x
        : z;
    const last = aperture
      ? Math.floor((aperture.centerFeet + aperture.widthFeet / 2 - 1e-6) / CELL_FEET)
      : first;
    for (let cell = first; cell <= last; cell++) {
      const gx = horizontal ? cell : x;
      const gz = horizontal ? z : cell;
      if (gx < 0 || gz < 0 || gx >= grid.cols || gz >= grid.rows)
        throw new Error('The exterior doorway must fit within its room wall');
      const edge = `${gx}:${gz}:${end.side}`;
      if (openingEdges.has(edge)) {
        const windows = openingEdges.get(edge);
        if (
          !windows ||
          !aperture ||
          windows.some(
            (window) =>
              window.sillFeet < aperture.sillFeet + aperture.heightFeet - 1e-5 &&
              window.sillFeet + window.heightFeet > aperture.sillFeet + 1e-5
          )
        )
          throw new Error('Exterior wall openings cannot overlap');
        windows.push(aperture);
      } else openingEdges.set(edge, aperture ? [aperture] : null);
      for (let distance = 1; ; distance++) {
        const px = gx + direction[0] * distance;
        const pz = gz + direction[1] * distance;
        if (
          px < -PADDING_CELLS ||
          pz < -PADDING_CELLS ||
          px >= grid.cols + PADDING_CELLS ||
          pz >= grid.rows + PADDING_CELLS ||
          inside(px, pz)
        )
          break;
        tunnel.add(key(px, pz));
      }
    }
  }
  const windowColumns = [...openingEdges.values()].filter(Boolean);
  for (const windows of windowColumns) windows.sort((a, b) => a.sillFeet - b.sillFeet);
  const tallestWindow = Math.max(
    0,
    ...windowColumns.flat().map((window) => window.sillFeet + window.heightFeet)
  );
  if (
    requestedHeightFeet !== undefined &&
    (!Number.isFinite(requestedHeightFeet) ||
      requestedHeightFeet < (parapet ? 1 : 10) ||
      requestedHeightFeet > 100 ||
      requestedHeightFeet < tallestWindow)
  )
    throw new Error('An interior wall height must contain all of its window openings');
  const wallHeightFeet = requestedHeightFeet ?? Math.max(10, Math.ceil(tallestWindow / 10) * 10);
  if (
    !Array.isArray(wallHeightZones) ||
    wallHeightZones.some(
      (zone, index) =>
        !zone ||
        !['xFeet', 'zFeet', 'widthFeet', 'depthFeet', 'heightFeet'].every((key) =>
          Number.isFinite(zone[key])
        ) ||
        zone.xFeet < 0 ||
        zone.zFeet < 0 ||
        zone.widthFeet <= 0 ||
        zone.depthFeet <= 0 ||
        zone.xFeet + zone.widthFeet > area.widthFeet ||
        zone.zFeet + zone.depthFeet > area.depthFeet ||
        zone.heightFeet < 10 ||
        zone.heightFeet > wallHeightFeet ||
        wallHeightZones
          .slice(0, index)
          .some(
            (other) =>
              zone.xFeet < other.xFeet + other.widthFeet &&
              zone.xFeet + zone.widthFeet > other.xFeet &&
              zone.zFeet < other.zFeet + other.depthFeet &&
              zone.zFeet + zone.depthFeet > other.zFeet
          )
    )
  )
    throw new Error('Interior wall-height zones require separate valid room bounds and ceilings');
  const natural = CAVERN_BIOME_KEYS.includes(terrain.biome);
  const shapedWalls =
    !natural && terrain.geometry?.volumes.some(({ id }) => id.endsWith(':shape:wall'));
  const feetPerLevel = (terrain.worldElevationUnit * CELL_FEET) / grid.tileWorldSize;
  const floorFeet = natural
    ? Math.min(...terrain.heights.flatMap((row, z) => row.filter((_, x) => inside(x, z)))) *
      feetPerLevel
    : 0;
  const paddingFeet = PADDING_CELLS * CELL_FEET;
  const appearance = natural
    ? null
    : getConstructionAppearance(terrain.biome, terrain.constructionVariant ?? terrain.seed);
  const material = natural
    ? { materialRole: 'rock', materialColor: cavernRockColor(terrain.biome), materialStyle: 'none' }
    : {
        materialRole: 'masonry',
        materialColor: appearance.wallColor,
        materialStyle: appearance.wallMaterial,
      };
  const cells = [];
  const specs = [];
  const add = (bounds, id, gridX, gridZ, lintel = false, side = null) => {
    const translated = {
      min: { ...bounds.min, x: bounds.min.x + paddingFeet, z: bounds.min.z + paddingFeet },
      max: { ...bounds.max, x: bounds.max.x + paddingFeet, z: bounds.max.z + paddingFeet },
    };
    const cell = createBoxCell(translated, {
      id: natural ? 'terrain' : id,
      layerId: 'ground',
      source: 'generated',
      gridX,
      gridZ,
      lintel,
      ...material,
    });
    if (!cell) throw new Error('An exterior wall has invalid physical dimensions');
    cells.push(cell);
    const facadeModelKey =
      assetPack === 'hearthfold'
        ? HEARTHFOLD_INTERIOR_WALLS[terrain.biome]
        : terrain.biome === 'dungeon'
          ? 'source-dungeon-wall'
          : null;
    if (!facadeModelKey) return;
    const horizontal = ['north', 'south'].includes(side);
    specs.push({
      id,
      kind: 'wall',
      style: 'plain',
      source: 'generated',
      xFeet: (bounds.min.x + bounds.max.x) / 2,
      zFeet: (bounds.min.z + bounds.max.z) / 2,
      baseFeet: bounds.min.y,
      heightFeet: bounds.max.y - bounds.min.y,
      lengthFeet: horizontal ? bounds.max.x - bounds.min.x : bounds.max.z - bounds.min.z,
      widthFeet: 1.02,
      angleRadians: horizontal ? 0 : Math.PI / 2,
      appearance: { ...appearance, facadeModelKey },
    });
  };
  if (natural) {
    const rock = new Map();
    for (let z = 0; z < grid.rows; z++)
      for (let x = 0; x < grid.cols; x++) {
        if (!inside(x, z)) continue;
        for (let dz = -PADDING_CELLS; dz <= PADDING_CELLS; dz++)
          for (let dx = -PADDING_CELLS; dx <= PADDING_CELLS; dx++) {
            const px = x + dx;
            const pz = z + dz;
            if (!inside(px, pz) && !tunnel.has(key(px, pz)))
              rock.set(key(px, pz), { x: px, z: pz });
          }
      }
    for (const { x, z } of rock.values()) {
      const top = Math.max(floorFeet + 10, cavernRidgeElevation(x, z, terrain.seed) * feetPerLevel);
      add(
        {
          min: { x: x * CELL_FEET, y: floorFeet, z: z * CELL_FEET },
          max: { x: (x + 1) * CELL_FEET, y: top, z: (z + 1) * CELL_FEET },
        },
        `exterior:rock:${x + PADDING_CELLS}:${z + PADDING_CELLS}`,
        x,
        z
      );
    }
  } else {
    for (let z = 0; z < grid.rows; z++)
      for (let x = 0; x < grid.cols; x++) {
        if (!inside(x, z)) continue;
        for (const [side, [dx, dz]] of Object.entries(DIRECTIONS)) {
          if (inside(x + dx, z + dz)) continue;
          const edge = `${x}:${z}:${side}`;
          if (shapedWalls && !openingEdges.has(edge)) continue;
          const windows = openingEdges.get(edge);
          const zone = wallHeightZones.find(
            (zone) =>
              (x + 0.5) * CELL_FEET >= zone.xFeet &&
              (x + 0.5) * CELL_FEET < zone.xFeet + zone.widthFeet &&
              (z + 0.5) * CELL_FEET >= zone.zFeet &&
              (z + 0.5) * CELL_FEET < zone.zFeet + zone.depthFeet
          );
          const heightFeet = zone?.heightFeet ?? wallHeightFeet;
          if (windows?.some((window) => window.sillFeet + window.heightFeet > heightFeet))
            throw new Error('An interior wall-height zone must contain its window openings');
          const segments = windows
            ? [
                ...windows.map((window, index) => [
                  index ? windows[index - 1].sillFeet + windows[index - 1].heightFeet : 0,
                  window.sillFeet,
                  index ? `between-${index}` : 'sill',
                ]),
                [windows.at(-1).sillFeet + windows.at(-1).heightFeet, heightFeet, 'lintel'],
              ]
            : [[openingEdges.has(edge) ? 8 : 0, heightFeet, 'wall']];
          const wallBounds = (bottom, top, start, finish) => {
            const min = { x: x * CELL_FEET, y: bottom, z: z * CELL_FEET };
            const max = { x: (x + 1) * CELL_FEET, y: top, z: (z + 1) * CELL_FEET };
            if (side === 'north') [min.z, max.z] = [min.z - 1, min.z];
            if (side === 'south') [min.z, max.z] = [max.z, max.z + 1];
            if (side === 'west') [min.x, max.x] = [min.x - 1, min.x];
            if (side === 'east') [min.x, max.x] = [max.x, max.x + 1];
            const face = windows?.[0].wallFeet;
            if (Number.isFinite(face)) {
              const normal = ['north', 'south'].includes(side) ? 'z' : 'x';
              const inward = ['north', 'west'].includes(side);
              min[normal] = face - (inward ? 1 : 0);
              max[normal] = face + (inward ? 0 : 1);
            }
            if (['north', 'south'].includes(side)) [min.x, max.x] = [start, finish];
            else [min.z, max.z] = [start, finish];
            return { min, max };
          };
          const along = ['north', 'south'].includes(side) ? x : z;
          const start = along * CELL_FEET;
          const finish = start + CELL_FEET;
          const id = `exterior:wall:${side}:${x}:${z}`;
          for (const [bottom, top, part] of segments) {
            if (top <= bottom) continue;
            add(
              wallBounds(bottom, top, start, finish),
              windows ? `${id}:${part}` : id,
              x,
              z,
              windows ? part !== 'sill' : openingEdges.has(edge),
              side
            );
          }
          for (const [windowIndex, window] of (windows ?? []).entries()) {
            const windowId = windows.length === 1 ? id : `${id}:window-${windowIndex}`;
            if (
              !Number.isFinite(window.centerFeet) ||
              !Number.isFinite(window.widthFeet) ||
              window.widthFeet <= 0
            )
              throw new Error('An exterior window requires its physical width and position');
            const low = Math.max(start, window.centerFeet - window.widthFeet / 2);
            const high = Math.min(finish, window.centerFeet + window.widthFeet / 2);
            if (low >= high) throw new Error('An exterior window does not meet its wall');
            for (const [first, last, name] of [
              [start, low, 'left'],
              [high, finish, 'right'],
            ])
              if (last > first)
                add(
                  wallBounds(window.sillFeet, window.sillFeet + window.heightFeet, first, last),
                  `${windowId}:jamb-${name}`,
                  x,
                  z,
                  false,
                  side
                );
            if (window.openingOutlineFeet !== undefined) {
              const outline = window.openingOutlineFeet;
              if (
                !Array.isArray(outline) ||
                outline.length < 3 ||
                outline.length > 64 ||
                outline.some(
                  (point) =>
                    !Array.isArray(point) || point.length !== 2 || !point.every(Number.isFinite)
                )
              )
                throw new Error('An arched exterior window requires a valid opening outline');
              const bounds = wallBounds(
                window.sillFeet,
                window.sillFeet + window.heightFeet,
                low,
                high
              );
              const normal = ['north', 'south'].includes(side) ? 'z' : 'x';
              const face = (coordinate) =>
                outline.map(([alongFeet, heightFeet]) => ({
                  x: (normal === 'z' ? alongFeet : coordinate) + paddingFeet,
                  y: heightFeet,
                  z: (normal === 'x' ? alongFeet : coordinate) + paddingFeet,
                }));
              const front = face(bounds.min[normal]);
              const back = face(bounds.max[normal]);
              const center = Object.fromEntries(
                ['x', 'y', 'z'].map((axis) => [
                  axis,
                  [...front, ...back].reduce((sum, point) => sum + point[axis], 0) /
                    (outline.length * 2),
                ])
              );
              const opening = createConvexCell(
                [
                  front,
                  [...back].reverse(),
                  ...front.map((point, index) => {
                    const next = (index + 1) % front.length;
                    return [point, front[next], back[next], back[index]];
                  }),
                ],
                {},
                center
              );
              const aperture = createBoxCell(
                {
                  min: {
                    ...bounds.min,
                    x: bounds.min.x + paddingFeet,
                    z: bounds.min.z + paddingFeet,
                  },
                  max: {
                    ...bounds.max,
                    x: bounds.max.x + paddingFeet,
                    z: bounds.max.z + paddingFeet,
                  },
                },
                { layerId: 'ground', source: 'generated', ...material }
              );
              if (!opening || !aperture)
                throw new Error('An arched exterior window has invalid physical dimensions');
              const body = windowCreatureDimensions(window.maxCreatureSize ?? 'medium');
              const alongAxis = normal === 'z' ? 'x' : 'z';
              // Retain the centred climbing-body reveal underneath the stone frame.
              const clearance = createBoxCell({
                min: {
                  ...aperture.bounds.min,
                  [alongAxis]: window.centerFeet + paddingFeet - body.width / 2,
                },
                max: {
                  ...aperture.bounds.max,
                  [alongAxis]: window.centerFeet + paddingFeet + body.width / 2,
                  y: Math.min(aperture.bounds.max.y, window.sillFeet + body.height),
                },
              });
              if (!clearance)
                throw new Error('An arched exterior window has invalid climbing clearance');
              const infill = subtractCell(aperture, opening).flatMap((cell) =>
                subtractCell(cell, clearance)
              );
              for (const [index, cell] of infill.entries())
                cells.push({
                  ...cell,
                  id: `${windowId}:arch:${index}`,
                  gridX: x,
                  gridZ: z,
                  lintel: false,
                });
            }
          }
        }
      }
  }
  return {
    kind: 'grid',
    ...(requestedHeightFeet === undefined ? {} : { wallHeightFeet }),
    ...(wallHeightZones.length ? { wallHeightZones } : {}),
    cells,
    specs,
    paddingFeet,
    passageDepthFeet: natural ? paddingFeet : 0,
    floorFeet,
    widthFeet: area.widthFeet + paddingFeet * 2,
    depthFeet: area.depthFeet + paddingFeet * 2,
  };
}
