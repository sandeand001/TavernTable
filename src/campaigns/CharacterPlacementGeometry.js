import { boundsIntersectSolid } from '../terrain/ConvexGeometry.js';
import { blocksCreatureMovement } from '../terrain/PlaceableCollision.js';

export class CharacterPlacementError extends Error {
  constructor(message, code = 'invalid-placement') {
    super(message);
    this.name = 'CharacterPlacementError';
    this.code = code;
    this.status = 422;
  }
}

export function placementFloor({ grid, geometry, gridX, gridY, surface, mapId, terrainWorldY }) {
  if (
    !Number.isInteger(gridX) ||
    !Number.isInteger(gridY) ||
    gridX < 0 ||
    gridY < 0 ||
    gridX >= grid.cols ||
    gridY >= grid.rows
  )
    throw new CharacterPlacementError('Choose a placement cell inside the current area');
  if (grid.exteriorWalls === true && !grid.interiorMask[gridY][gridX])
    throw new CharacterPlacementError('Choose a placement cell inside the drawn room');
  if (
    surface &&
    (surface.kind !== 'floor' ||
      !Number.isFinite(surface.point?.y) ||
      (surface.mapId && surface.mapId !== mapId))
  )
    throw new CharacterPlacementError(
      'Switch to the desired area and choose a walkable floor for placement'
    );
  const unit = grid.tileWorldSize / 5;
  if (!Number.isFinite(unit) || unit <= 0) throw new Error('The placement grid is not ready');
  const x = gridX * 5 + 2.5;
  const z = gridY * 5 + 2.5;
  const below = (surface ? surface.point.y : terrainWorldY) / unit;
  if (!Number.isFinite(below))
    throw new CharacterPlacementError('The placement floor is not ready');
  const support = geometry.findSupport(x, z, { belowFeet: below + 1e-5, clearanceFeet: 5 });
  if (!support)
    throw new CharacterPlacementError('A creature needs a supported floor with standing clearance');
  if (surface && Math.abs(support.heightFeet - below) > 1e-3)
    throw new CharacterPlacementError('The chosen floor cannot support a character in this cell');
  const body = {
    min: { x: x - 0.49, y: support.heightFeet + 1e-5, z: z - 0.49 },
    max: { x: x + 0.49, y: support.heightFeet + 5 - 1e-5, z: z + 0.49 },
  };
  if (!geometry.isGroundSpaceClear(body, support.heightFeet + 2.5))
    throw new CharacterPlacementError('A wall or solid structure blocks this placement');
  return {
    body,
    pose: {
      kind: 'ground',
      world: { x: x * unit, y: support.heightFeet * unit, z: z * unit },
      ...(support.id !== 'terrain' ? { surfaceId: support.id } : {}),
    },
  };
}

export function placementPose(
  gm,
  scene,
  world,
  mapId,
  gridX,
  gridY,
  surface,
  { geometry: activeGeometry = null, ignoredCreatureId = null, terrainWorldY = null } = {}
) {
  const map = world.getMap(mapId);
  const unit = map.grid.tileWorldSize / 5;
  const { body, pose } = placementFloor({
    grid: map.grid,
    geometry: activeGeometry ?? world.getMapGeometry(mapId),
    gridX,
    gridY,
    surface,
    mapId,
    terrainWorldY:
      terrainWorldY ?? map.terrain.heights[gridY]?.[gridX] * map.terrain.worldElevationUnit,
  });
  const point = pose.world;
  const physicalBody = world.toCampaignBounds(mapId, {
    min: Object.fromEntries(Object.entries(body.min).map(([axis, value]) => [axis, value * unit])),
    max: Object.fromEntries(Object.entries(body.max).map(([axis, value]) => [axis, value * unit])),
  });
  const obstacles = world.getObstacles({ mapId, excludeMapId: mapId });
  for (const bounds of gm.placeableMeshPool?.targetingCoverBounds?.() || [])
    obstacles.push(world.toCampaignBounds(mapId, bounds));
  if (obstacles.some((solid) => boundsIntersectSolid(physicalBody, solid, 1e-6)))
    throw new CharacterPlacementError('Another floor or structure blocks this placement');
  const placeables =
    gm.terrainManager?.placeables?.get(`${gridX},${gridY}`) ??
    map.terrain.placeables.filter((entry) => entry.gridX === gridX && entry.gridY === gridY);
  if (placeables.some(blocksCreatureMovement))
    throw new CharacterPlacementError('A blocking placeable occupies this placement cell');
  for (const actor of scene.creatures) {
    if (actor.id === ignoredCreatureId) continue;
    const sourceMapId = scene.version === 3 ? actor.mapId : 'map-main';
    if (!world.sharesLocation(sourceMapId, mapId)) continue;
    const other = world.toMapPosition(
      mapId,
      world.toCampaignPosition(sourceMapId, actor.pose.world)
    );
    if (
      Math.floor(other.x / map.grid.tileWorldSize) === gridX &&
      Math.floor(other.z / map.grid.tileWorldSize) === gridY &&
      other.y < point.y + map.grid.tileWorldSize - 1e-7 &&
      other.y + map.grid.tileWorldSize > point.y + 1e-7
    )
      throw new CharacterPlacementError(
        'This placement cell is occupied by another creature',
        'occupied-placement'
      );
  }
  return pose;
}
