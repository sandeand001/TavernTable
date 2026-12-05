export const BUNK_LEVELS = Object.freeze(['lower', 'upper']);

export function validBunk(bunk) {
  return (
    bunk !== null &&
    typeof bunk === 'object' &&
    Object.keys(bunk).every((key) => ['level', 'world'].includes(key)) &&
    BUNK_LEVELS.includes(bunk.level) &&
    bunk.world !== null &&
    typeof bunk.world === 'object' &&
    Object.keys(bunk.world).length === 3 &&
    ['x', 'y', 'z'].every((axis) => Number.isFinite(bunk.world[axis]))
  );
}

export function sameBunkBed(first, second) {
  return (
    validBunk(first) &&
    validBunk(second) &&
    ['x', 'y', 'z'].every((axis) => Math.abs(first.world[axis] - second.world[axis]) <= 1e-4)
  );
}

export function sameBunk(first, second) {
  return sameBunkBed(first, second) && first.level === second.level;
}

export function availableBunks(occupants, bed, ignoredId = null) {
  return BUNK_LEVELS.filter(
    (level) =>
      !occupants.some(
        (occupant) =>
          occupant.id !== ignoredId &&
          sameBunk(occupant.bunk ?? occupant.pose?.bunk, { level, world: bed.world })
      )
  );
}

export function placedBunk(map, bunk) {
  if (!validBunk(bunk)) return null;
  return (
    map.terrain.placeables.find((entry) => {
      if (entry.modelKey !== 'hearthfold-inn-bunk-bed') return false;
      const world = {
        x: (entry.gridX + 0.5 + (entry.gridOffsetX ?? 0)) * map.grid.tileWorldSize,
        y:
          map.terrain.heights[entry.gridY][entry.gridX] * map.terrain.worldElevationUnit +
          (entry.heightOffset ?? 0),
        z: (entry.gridY + 0.5 + (entry.gridOffsetY ?? 0)) * map.grid.tileWorldSize,
      };
      return sameBunkBed(bunk, { level: bunk.level, world });
    }) ?? null
  );
}
