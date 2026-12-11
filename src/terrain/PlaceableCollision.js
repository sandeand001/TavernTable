import { getBiomeSceneryAsset } from '../config/assets/BiomeSceneryAssets.js';
import { FURNITURE_POSES } from '../config/FurniturePoseCatalog.js';

const DECORATIVE_SCENERY = new Set([
  'source-cave-stalagmite',
  'source-cave-column',
  'mushroom-glow',
  'mushroom-giant-cap',
]);

export function blocksCreatureMovement(placeable) {
  const type = placeable?.placeableType ?? placeable?.type;
  const model = placeable?.modelKey ?? placeable?.placeableId ?? placeable?.variantKey;
  if (Object.hasOwn(FURNITURE_POSES, model)) return false;
  if (type === 'structure') return true;
  if (type !== 'plant') return false;
  if (
    [
      'formation',
      'crystal',
      'fungus',
      'ore',
      'treasure',
      'light',
      'grass',
      'pebble',
      'surface',
      'wall-surface',
    ].includes(getBiomeSceneryAsset(model)?.kind)
  )
    return false;
  return !DECORATIVE_SCENERY.has(model);
}

export function movementCellBlocker(terrain) {
  const measuredModels = new Set(
    terrain.coverBounds?.length
      ? (terrain.sceneryVisibility?.models ?? []).map(({ modelKey }) => modelKey)
      : []
  );
  return (placeable) => {
    const type = placeable?.placeableType ?? placeable?.type;
    const model = placeable?.modelKey ?? placeable?.placeableId ?? placeable?.variantKey;
    return (
      blocksCreatureMovement(placeable) &&
      !(['structure', 'building'].includes(type) && measuredModels.has(model))
    );
  };
}

export function requiresCavernRouteClearance(placeable) {
  const model = placeable?.modelKey ?? placeable?.placeableId ?? placeable?.variantKey;
  return (
    blocksCreatureMovement(placeable) ||
    DECORATIVE_SCENERY.has(model) ||
    ['formation', 'crystal', 'fungus', 'ore', 'light'].includes(getBiomeSceneryAsset(model)?.kind)
  );
}
