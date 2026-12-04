import { HEARTHFOLD_INTERIOR_WINDOWS } from '../../config/assets/HearthfoldAssets.js';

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
