import { clipPolygonAxis } from './TerrainVolumeMeshBuilder.js';
import { getBiomeSceneryAsset } from '../../config/assets/BiomeSceneryAssets.js';

const CELL_FEET = 5;
const EPSILON = 1e-6;
const WALL_MODEL =
  /^hearthfold-cave-(?:wall-(?:[ab](?:-recess)?(?:-relief-[123])?(?:-(?:full|left|right))?|corner-(?:inner|outer)(?:-[xz])?)|ledge-(?:straight(?:-(?:full|left|right))?|corner(?:-[xz])?))$/;

export function isHearthfoldCaveWallTile(modelKey) {
  return WALL_MODEL.test(modelKey || '');
}

export function matchingHearthfoldCaveOpening(entry, geometry, tileWorldSize) {
  const modelKey = entry?.source?.modelKey;
  const base = modelKey === 'hearthfold-cave-wall-opening-aligned';
  const cap = modelKey === 'hearthfold-cave-wall-opening-aligned-cap';
  if ((!base && !cap) || entry.source.alignedCaveModules !== true) return null;
  const angle = entry.source.angleRadians;
  const turns = Math.round(angle / (Math.PI / 2));
  if (
    !Number.isFinite(tileWorldSize) ||
    tileWorldSize <= 0 ||
    !Number.isFinite(angle) ||
    Math.abs(angle - turns * (Math.PI / 2)) > EPSILON ||
    !['x', 'y', 'z'].every(
      (axis) => Number.isFinite(entry.position?.[axis]) && Number.isFinite(entry.scale?.[axis])
    )
  )
    throw new Error('A cave opening has invalid placement metadata');
  if (['x', 'y', 'z'].some((axis) => Math.abs(entry.scale[axis] - tileWorldSize) > EPSILON))
    return null;
  const side = ['north', 'west', 'south', 'east'][((turns % 4) + 4) % 4];
  const lintel = geometry?.getVolume?.(`generated-hearthfold-cave-opening-${side}-lintel`);
  const jamb = geometry?.getVolume?.(`generated-hearthfold-cave-opening-${side}-left`);
  if (lintel?.source !== 'generated' || jamb?.source !== 'generated') return null;
  const { min, max } = lintel.bounds;
  const horizontal = side === 'north' || side === 'south';
  const expected = horizontal
    ? {
        x: (min.x + max.x) / 2,
        z: side === 'north' ? max.z : min.z,
      }
    : {
        x: side === 'west' ? max.x : min.x,
        z: (min.z + max.z) / 2,
      };
  const scale = tileWorldSize / CELL_FEET;
  const tolerance = tileWorldSize * 1e-5;
  const height = entry.position.y - jamb.bounds.min.y * scale;
  const storey = Math.round(height / (2 * tileWorldSize));
  const storeys = (max.y - jamb.bounds.min.y) / (2 * CELL_FEET);
  if (
    Math.abs(entry.position.x - expected.x * scale) > tolerance ||
    Math.abs(entry.position.z - expected.z * scale) > tolerance ||
    Math.abs(height - storey * 2 * tileWorldSize) > tolerance ||
    !Number.isInteger(storeys) ||
    storeys < 1 ||
    storey < 0 ||
    storey >= storeys ||
    (base && storey !== 0) ||
    (cap && storey === 0)
  )
    return null;
  return { side, storey, storeys };
}

export function hearthfoldCaveOpeningSides(entries, geometry, tileWorldSize) {
  if (!Array.isArray(entries)) throw new Error('Cave openings require valid model entries');
  const frames = new Map();
  for (const entry of entries) {
    const match = matchingHearthfoldCaveOpening(entry, geometry, tileWorldSize);
    if (!match) continue;
    if (!frames.has(match.side))
      frames.set(match.side, { storeys: match.storeys, levels: new Set() });
    const frame = frames.get(match.side);
    if (frame.storeys !== match.storeys) throw new Error('A cave opening has inconsistent storeys');
    frame.levels.add(match.storey);
  }
  return new Set(
    [...frames].filter(([, frame]) => frame.levels.size === frame.storeys).map(([side]) => side)
  );
}

export function hearthfoldCaveWallCoverage(placements, tileWorldSize) {
  if (!Array.isArray(placements) || !Number.isFinite(tileWorldSize) || tileWorldSize <= 0)
    throw new Error('Cave wall coverage requires valid placements and scale');
  const edges = new Set();
  for (const placement of placements) {
    if (!isHearthfoldCaveWallTile(placement.modelKey)) continue;
    const angle = placement.angleRadians;
    const scale = placement.persistedScale?.x;
    const turns = Math.round(angle / (Math.PI / 2));
    if (
      !Number.isInteger(placement.gridX) ||
      !Number.isInteger(placement.gridY) ||
      !Number.isFinite(angle) ||
      Math.abs(angle - turns * (Math.PI / 2)) > EPSILON ||
      !Number.isFinite(scale)
    )
      throw new Error('A cave wall tile has invalid coverage metadata');
    const direction = ((turns % 4) + 4) % 4;
    const corner = /-corner-(inner|outer)(?:-([xz]))?$/.exec(placement.modelKey);
    const ledgeCorner = /-ledge-corner(?:-([xz]))?$/.exec(placement.modelKey);
    if (corner || ledgeCorner) {
      const x = placement.gridX + 0.5 + placement.gridOffsetX;
      const z = placement.gridY + 0.5 + placement.gridOffsetY;
      if (!Number.isInteger(x) || !Number.isInteger(z) || Math.abs(scale - tileWorldSize) > EPSILON)
        throw new Error('A cave wall corner has invalid coverage metadata');
      const arms =
        corner?.[1] === 'inner'
          ? [
              [-1, 0],
              [0, 1],
            ]
          : [
              [1, 0],
              [0, -1],
            ];
      for (const [index, [dx, dz]] of arms.entries()) {
        const part = corner?.[2] ?? ledgeCorner?.[1];
        if (part && part !== (index === 0 ? 'x' : 'z')) continue;
        const [rx, rz] = [
          [dx, dz],
          [dz, -dx],
          [-dx, -dz],
          [-dz, dx],
        ][direction];
        if (rx) edges.add(`h:${Math.min(x, x + rx)}:${z}`);
        else edges.add(`v:${x}:${Math.min(z, z + rz)}`);
      }
      continue;
    }
    const part = /-(full|left|right)$/.exec(placement.modelKey)?.[1];
    const span = part ? (part === 'full' ? 2 : 1) : Math.round((scale * 2) / tileWorldSize);
    if (
      ![1, 2].includes(span) ||
      (part
        ? Math.abs(scale - tileWorldSize) > EPSILON
        : Math.abs((scale * 2) / tileWorldSize - span) > EPSILON)
    )
      throw new Error('A cave wall tile has invalid coverage metadata');
    for (let offset = 0; offset < span; offset++) {
      if (direction === 0) edges.add(`h:${placement.gridX + offset}:${placement.gridY}`);
      else if (direction === 2) edges.add(`h:${placement.gridX + offset}:${placement.gridY + 1}`);
      else if (direction === 1) edges.add(`v:${placement.gridX}:${placement.gridY + offset}`);
      else edges.add(`v:${placement.gridX + 1}:${placement.gridY + offset}`);
    }
  }
  return edges;
}

export function hearthfoldCaveWallCovered(coverage, x, z, side) {
  const edge = {
    west: `v:${x}:${z}`,
    east: `v:${x + 1}:${z}`,
    north: `h:${x}:${z}`,
    south: `h:${x}:${z + 1}`,
  }[side];
  if (!edge) throw new Error('A cave terrain wall side is invalid');
  return coverage.has(edge);
}

export function hearthfoldCaveGripVisualStandOff(pool, grip, position, tileWorldSize) {
  if (!pool?._metadata || !grip?.pointFeet || !grip?.normal) return 0;
  if (
    !Number.isFinite(tileWorldSize) ||
    tileWorldSize <= 0 ||
    !Number.isFinite(position?.y) ||
    !['x', 'y', 'z'].every((axis) => Number.isFinite(grip.pointFeet[axis])) ||
    !Number.isFinite(grip.normal.x) ||
    !Number.isFinite(grip.normal.z)
  )
    throw new Error('A cave climbing visual requires valid grip coordinates and scale');
  const normal = grip.normal;
  const vertical = Math.abs(Math.abs(normal.x) - 1) < EPSILON && Math.abs(normal.z) < EPSILON;
  const horizontal = Math.abs(Math.abs(normal.z) - 1) < EPSILON && Math.abs(normal.x) < EPSILON;
  if (!vertical && !horizontal) return 0;
  const line = grip.pointFeet[vertical ? 'x' : 'z'] / CELL_FEET;
  if (Math.abs(line - Math.round(line)) > EPSILON) return 0;
  const along = grip.pointFeet[vertical ? 'z' : 'x'] / CELL_FEET;
  const edges = new Set(
    [Math.floor(along), Math.floor(along - EPSILON)].map((cell) =>
      vertical ? `v:${Math.round(line)}:${cell}` : `h:${cell}:${Math.round(line)}`
    )
  );
  let standOff = 0;
  for (const [key, entries] of pool._metadata) {
    const geometry = pool._groups.get(key)?.instancedMesh?.geometry;
    if (!geometry) continue;
    for (const entry of entries.values()) {
      const source = entry.source;
      const ratio = getBiomeSceneryAsset(source?.modelKey)?.climbVisualStandOffTiles;
      if (ratio === undefined) continue;
      if (!Number.isFinite(ratio) || ratio <= 0)
        throw new Error('A cave ledge has an invalid climbing visual stand-off');
      const angle = source.angleRadians;
      if (
        !Number.isFinite(angle) ||
        Math.sin(angle) * normal.x + Math.cos(angle) * normal.z < 1 - EPSILON
      )
        continue;
      const coverage = hearthfoldCaveWallCoverage(
        [{ ...source, persistedScale: entry.scale }],
        tileWorldSize
      );
      if (![...edges].some((edge) => coverage.has(edge))) continue;
      if (!geometry.boundingBox) geometry.computeBoundingBox();
      const bounds = geometry.boundingBox;
      if (
        !bounds ||
        !Number.isFinite(entry.position?.y) ||
        !Number.isFinite(entry.scale?.y) ||
        !Number.isFinite(bounds.min.y) ||
        !Number.isFinite(bounds.max.y)
      )
        throw new Error('A cave ledge has invalid climbing visual bounds');
      const bottom =
        entry.position.y + Math.min(bounds.min.y * entry.scale.y, bounds.max.y * entry.scale.y);
      const top =
        entry.position.y + Math.max(bounds.min.y * entry.scale.y, bounds.max.y * entry.scale.y);
      if (position.y + tileWorldSize < bottom - EPSILON || position.y > top + EPSILON) continue;
      standOff = Math.max(standOff, ratio * tileWorldSize);
    }
  }
  return standOff;
}

export function clipHearthfoldCaveWallFace(
  coverage,
  source,
  points,
  mapBounds = null,
  openingSides = null
) {
  const opening =
    /^generated-hearthfold-cave-opening-(north|east|south|west)-(?:left|right|lintel)$/.exec(
      source?.id || ''
    );
  if (opening && source.source === 'generated')
    return coverage?.size && openingSides?.has(opening[1]) ? [] : [points];
  if (
    !coverage?.size ||
    (source?.id !== 'terrain' &&
      !(
        source?.id === 'generated-hearthfold-cave-terrace-platform' && source.source === 'generated'
      ))
  )
    return [points];
  const polygon = points.map((point) =>
    Array.isArray(point) ? { x: point[0], y: point[1], z: point[2] } : point
  );
  const extent = (axis) => ({
    min: Math.min(...polygon.map((point) => point[axis])),
    max: Math.max(...polygon.map((point) => point[axis])),
  });
  const x = extent('x');
  const y = extent('y');
  const z = extent('z');
  if (y.max - y.min <= EPSILON) return [points];
  const vertical = x.max - x.min <= EPSILON;
  const horizontal = z.max - z.min <= EPSILON;
  if (vertical === horizontal) return [points];
  if (mapBounds) {
    if (
      !Number.isFinite(mapBounds.widthFeet) ||
      mapBounds.widthFeet <= 0 ||
      !Number.isFinite(mapBounds.depthFeet) ||
      mapBounds.depthFeet <= 0
    )
      throw new Error('A cave exterior requires valid map dimensions');
    if (
      source.id === 'terrain' &&
      ((vertical &&
        (Math.abs(x.min) <= EPSILON || Math.abs(x.min - mapBounds.widthFeet) <= EPSILON)) ||
        (horizontal &&
          (Math.abs(z.min) <= EPSILON || Math.abs(z.min - mapBounds.depthFeet) <= EPSILON)))
    )
      return [];
  }
  const line = vertical ? x.min : z.min;
  const gridLine = Math.round(line / CELL_FEET);
  if (Math.abs(line - gridLine * CELL_FEET) > EPSILON) return [points];
  const along = vertical ? z : x;
  const axis = vertical ? 'z' : 'x';
  const first = Math.floor((along.min + EPSILON) / CELL_FEET);
  const last = Math.floor((along.max - EPSILON) / CELL_FEET);
  const result = [];
  for (let index = first; index <= last; index++) {
    const edge = vertical ? `v:${gridLine}:${index}` : `h:${index}:${gridLine}`;
    if (coverage.has(edge)) continue;
    let part = clipPolygonAxis(polygon, axis, index * CELL_FEET, true);
    part = clipPolygonAxis(part, axis, (index + 1) * CELL_FEET, false);
    if (part.length >= 3) result.push(part);
  }
  return result;
}
