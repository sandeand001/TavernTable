import { HEARTHFOLD_COTTAGE_KIT } from '../../config/assets/HearthfoldAssets.js';
import { HEARTHFOLD_COMPACT_STAIR_FLOOR_CUTS } from '../../config/assets/HearthfoldVillageAssets.js';
import { COMPACT_SPIRAL_STAIR } from '../../config/terrain/TerrainConstants.js';

export function hearthfoldTimberFloorPlacements(map) {
  const placements = [];
  const openings = (map.terrain.geometry?.volumes ?? []).filter(
    (volume) => volume.operation === 'subtract' && volume.throughTerrain === true
  );
  for (let x = 0; x < map.grid.cols; x++)
    for (let z = 0; z < map.grid.rows; z++) {
      const lowX = x * 5;
      const lowZ = (map.grid.rows - z - 1) * 5;
      if (map.grid.interiorMask) {
        const allowed = map.grid.interiorMask[map.grid.rows - z - 1]?.[x];
        if (typeof allowed !== 'boolean')
          throw new Error('Timber flooring needs a valid interior mask');
        if (!allowed) continue;
      }
      if (
        openings.some(
          ({ bounds, shape }) =>
            !shape &&
            bounds.min.x <= lowX + 1e-6 &&
            bounds.max.x >= lowX + 5 - 1e-6 &&
            bounds.min.z <= lowZ + 1e-6 &&
            bounds.max.z >= lowZ + 5 - 1e-6
        )
      )
        continue;
      const cutouts = openings.filter(({ bounds, shape }) => {
        if (!shape) return false;
        const radius = COMPACT_SPIRAL_STAIR.radiusFeet;
        if (
          shape.kind !== 'prism' ||
          shape.points.length !== COMPACT_SPIRAL_STAIR.openingSegments ||
          Math.abs(bounds.max.x - bounds.min.x - radius * 2) > 1e-5 ||
          Math.abs(bounds.max.z - bounds.min.z - radius * 2) > 1e-5
        )
          throw new Error('Native timber shaft skins require the approved compact circular well');
        const cx = (bounds.min.x + bounds.max.x) / 2,
          cz = (bounds.min.z + bounds.max.z) / 2;
        return (
          Math.hypot(
            cx - Math.max(lowX, Math.min(lowX + 5, cx)),
            cz - Math.max(lowZ, Math.min(lowZ + 5, cz))
          ) <
          radius - 1e-6
        );
      });
      if (cutouts.length > 1)
        throw new Error('Separate the compact stair openings across native floor tiles');
      let modelKey = HEARTHFOLD_COTTAGE_KIT.floor;
      if (cutouts.length) {
        const { bounds } = cutouts[0];
        const cx = ((bounds.min.x + bounds.max.x) / 2 - lowX) / 5;
        const cz = ((bounds.min.z + bounds.max.z) / 2 - lowZ - 5) / 5;
        const variant = HEARTHFOLD_COMPACT_STAIR_FLOOR_CUTS.find(
          (part) => Math.abs(part.x - cx) < 1e-5 && Math.abs(part.z - cz) < 1e-5
        );
        if (!variant)
          throw new Error('The compact well must retain its approved five-foot landing alignment');
        modelKey = variant.id;
      }
      const floor = hearthfoldAuthoredPlacement(
        map,
        modelKey,
        { x: x * 5, y: -0.03, z: (map.grid.rows - z) * 5 },
        0,
        'path'
      );
      for (const axis of ['x', 'y', 'z']) floor.persistedScale[axis] *= 0.75;
      placements.push(floor);
    }
  return placements;
}

export function hearthfoldAuthoredPlacement(map, modelKey, point, angleRadians, type) {
  const cellAt = (value, count) => {
    if (
      !Number.isInteger(count) ||
      count < 1 ||
      !Number.isFinite(value) ||
      value < -1e-6 ||
      value > count * 5 + 1e-6
    )
      throw new Error('A cottage model must fit on its map');
    const position = Math.max(0, Math.min(count * 5, value)) / 5;
    const index = Math.min(count - 1, Math.floor(position));
    return { index, offset: position - index - 0.5 };
  };
  const x = cellAt(point.x, map.grid.cols);
  const z = cellAt(point.z, map.grid.rows);
  const height = map.terrain.heights[z.index]?.[x.index];
  if (
    !Number.isFinite(height) ||
    !Number.isFinite(map.grid.tileWorldSize) ||
    map.grid.tileWorldSize <= 0 ||
    !Number.isFinite(map.terrain.worldElevationUnit)
  )
    throw new Error('A cottage model must fit on its map');
  const scale = (map.grid.tileWorldSize * 4) / 3;
  return {
    type,
    modelKey,
    placeableId: modelKey,
    renderProfile: 'model',
    gridX: x.index,
    gridY: z.index,
    gridOffsetX: x.offset,
    gridOffsetY: z.offset,
    angleRadians,
    heightOffset: (point.y * map.grid.tileWorldSize) / 5 - height * map.terrain.worldElevationUnit,
    persistedScale: { x: scale, y: scale, z: scale },
  };
}
