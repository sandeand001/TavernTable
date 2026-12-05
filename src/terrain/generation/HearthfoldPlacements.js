import {
  HEARTHFOLD_INTERIOR_WINDOWS,
  HEARTHFOLD_COTTAGE_KIT,
} from '../../config/assets/HearthfoldAssets.js';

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
          ({ bounds }) =>
            bounds.min.x <= lowX + 1e-6 &&
            bounds.max.x >= lowX + 5 - 1e-6 &&
            bounds.min.z <= lowZ + 1e-6 &&
            bounds.max.z >= lowZ + 5 - 1e-6
        )
      )
        continue;
      const floor = hearthfoldAuthoredPlacement(
        map,
        HEARTHFOLD_COTTAGE_KIT.floor,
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
  if (HEARTHFOLD_INTERIOR_WINDOWS.includes(modelKey)) {
    if (Math.abs(Math.sin(angleRadians)) < 0.5) x.offset = 0;
    else z.offset = 0;
  }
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
