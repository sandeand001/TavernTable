import {
  getTokenCharacterRecord,
  getTokenConditions,
} from '../entities/creatures/TokenMovement.js';
import {
  clearSegment,
  finitePoint,
  creatureEye,
  creatureCenter,
} from '../rules/targeting/geometry.js';
import {
  TARGET_ALLEGIANCES,
  TARGET_CREATURE_TYPES,
  TARGET_CREATURE_SIZES,
} from '../config/targeting/SpellProfiles.js';

export function previewTargetingFacing(gameManager, actor, targets, point = null, attack = null) {
  const other = ({ tokenId }) => tokenId !== actor.id;
  const selected = attack
    ? attack.targetId
      ? { tokenId: attack.targetId }
      : targets.find(other)
    : targets.findLast(other);
  const target = selected
    ? gameManager.placedTokens.find(({ id }) => id === selected.tokenId)
    : null;
  const viewPoint =
    point && gameManager.campaignWorld
      ? gameManager.campaignWorld.toMapPosition(gameManager.campaignMapId, point)
      : point;
  gameManager.token3DAdapter?.previewCombatFacing?.(actor, target ?? null, viewPoint);
}

export function spellAreaInMap(world, mapId, area) {
  if (!area || !world) return { mapId, area };
  const origin = world.toMapPosition(mapId, area.origin);
  const end = world.toMapPosition(mapId, {
    x: area.origin.x + area.direction.x,
    y: area.origin.y + area.direction.y,
    z: area.origin.z + area.direction.z,
  });
  const x = end.x - origin.x,
    y = end.y - origin.y,
    z = end.z - origin.z;
  const distance = Math.hypot(x, y, z);
  if (!distance) throw new Error('The confirmed spell area has no direction in its map');
  return {
    mapId,
    area: { ...area, origin, direction: { x: x / distance, y: y / distance, z: z / distance } },
  };
}

export function targetingPositions(gameManager, groundTokenIds = []) {
  const gm = gameManager,
    spatial = gm.spatial;
  if (!spatial || !Number.isFinite(spatial.tileWorldSize) || spatial.tileWorldSize <= 0)
    throw new Error('Targeting needs the board’s physical grid scale');
  const tileSize = gm.campaignWorld ? 5 : spatial.tileWorldSize;
  const projected = new Set(groundTokenIds);
  const localTokens = gm.campaignWorld
    ? gm.placedTokens.filter((token) =>
        gm.campaignWorld.sharesLocation(token.mapId, gm.campaignMapId)
      )
    : gm.placedTokens;
  const tokens = localTokens.map((token) => {
    const local =
      token.world ||
      (gm.campaignWorld
        ? (() => {
            const map = gm.campaignWorld.getMap(token.mapId);
            return {
              x: (token.gridX + 0.5) * map.grid.tileWorldSize,
              y: map.terrain.heights[token.gridY][token.gridX] * map.terrain.worldElevationUnit,
              z: (token.gridY + 0.5) * map.grid.tileWorldSize,
            };
          })()
        : spatial.gridToWorld(
            token.gridX + 0.5,
            token.gridY + 0.5,
            gm.getTerrainHeight(token.gridX, token.gridY)
          ));
    const world = gm.campaignWorld
      ? gm.campaignWorld.toCampaignPosition(token.mapId, local)
      : local;
    if (!finitePoint(world)) throw new Error('A target creature has no valid position');
    const position = { id: token.id, world: { ...world } };
    if (projected.has(token.id)) {
      const ground = gm.token3DAdapter?.getTokenGroundPosition?.(token);
      if (ground === null && gm.publicPlayerPresentation) {
        position.groundWorld = null;
        return position;
      }
      if (!finitePoint(ground))
        throw new Error('A flight indicator needs a valid ground projection');
      position.groundWorld = gm.campaignWorld
        ? gm.campaignWorld.toCampaignPosition(gm.campaignMapId, ground)
        : { ...ground };
    }
    return position;
  });
  return { tokens, tileSize };
}

export function targetingToken(gameManager, token, position) {
  const gm = gameManager;
  const character =
    getTokenCharacterRecord(token) ||
    (token.characterSheetId ? gm.characterServices.library.get(token.characterSheetId) : null);
  const allegiance = token.allegiance || 'neutral';
  const creatureType = token.creatureType || 'humanoid';
  const creatureSize = token.creatureSize || 'medium';
  if (
    !TARGET_ALLEGIANCES.includes(allegiance) ||
    !TARGET_CREATURE_TYPES.includes(creatureType) ||
    !TARGET_CREATURE_SIZES.includes(creatureSize)
  )
    throw new Error('Creature targeting tags are invalid');
  return {
    ...position,
    ...(gm.campaignWorld ? { mapId: token.mapId } : {}),
    name: character?.name || token.name || token.type,
    allegiance,
    creatureType,
    creatureSize,
    facingAngle: gm.campaignWorld
      ? gm.campaignWorld.toCampaignFacing(token.mapId, token.facingAngle ?? 0)
      : (token.facingAngle ?? 0),
    hpCurrent: character?.hp.current ?? null,
    conditions: [...getTokenConditions(token)],
    squeezing: token.movementSettings?.squeezing === true,
    burrowActive: token.burrowActive === true,
    ruleset: gm.characterServices?.library?.ruleset ?? null,
    abilities: character ? gm.characterServices.library.stats(character.id).abilityScores : {},
    gridX: token.gridX,
    gridY: token.gridY,
  };
}

export function targetingBoard(gameManager, groundTokenIds = []) {
  const gm = gameManager,
    spatial = gm.spatial;
  const positions = targetingPositions(gm, groundTokenIds);
  const tileSize = positions.tileSize;
  const indexed = new Map(positions.tokens.map((token) => [token.id, token]));
  const tokens = gm.placedTokens
    .filter((token) => indexed.has(token.id))
    .map((token) => targetingToken(gm, token, indexed.get(token.id)));
  const liveCover = gm.placeableMeshPool ? gm.placeableMeshPool.targetingCoverBounds() : null;
  const obstacles = gm.campaignWorld
    ? gm.campaignWorld.getObstacles({
        mapId: gm.campaignMapId,
        geometry: gm.terrainEngine?.geometry ?? null,
        coverBounds: liveCover,
      })
    : [];
  if (!gm.campaignWorld)
    for (let y = 0; y < gm.rows; y++)
      for (let x = 0; x < gm.cols; x++) {
        const height = gm.getTerrainHeight(x, y);
        if (!Number.isFinite(height)) throw new Error('Targeting terrain height is invalid');
        const low = spatial.gridToWorld(x, y, height),
          high = spatial.gridToWorld(x + 1, y + 1, height);
        obstacles.push({
          min: { x: Math.min(low.x, high.x), y: -1000000, z: Math.min(low.z, high.z) },
          max: {
            x: Math.max(low.x, high.x),
            y: low.y - tileSize * 0.002,
            z: Math.max(low.z, high.z),
          },
        });
      }
  if (!gm.campaignWorld && liveCover) obstacles.push(...liveCover);
  const eye = (token) => creatureEye(token.world, tileSize);
  const center = (token) => creatureCenter(token.world, tileSize);
  const clearPoint = (actor, point) => {
    const start = eye(actor);
    const tolerance = tileSize * 0.01;
    const end = { ...point, y: point.y + tolerance };
    if (clearSegment(start, end, obstacles)) return true;

    // A ground click can graze a shallow lip. Check the air above it too,
    // but keep the chosen origin and require a clear drop to that point.
    const above = creatureCenter(point, tileSize);
    if (!clearSegment(start, above, obstacles) || !clearSegment(above, end, obstacles))
      return false;
    if (gm.campaignWorld) {
      const support = gm.campaignWorld.findSupportBelow(end, {
        mapId: gm.campaignMapId,
        geometry: gm.terrainEngine?.geometry ?? null,
      });
      return !!support && Math.abs(support.positionFeet.y - point.y) <= tolerance;
    }
    const { gridX, gridY } = spatial.worldToGrid(point.x, point.z);
    const height = gm.getTerrainHeight(gridX, gridY);
    return Math.abs(spatial.gridToWorld(gridX, gridY, height).y - point.y) <= tolerance;
  };
  return {
    tokens,
    tileSize,
    coverKey: JSON.stringify(obstacles),
    inside: (point) => {
      if (gm.campaignWorld) return gm.campaignWorld.contains(point, gm.campaignMapId);
      const grid = spatial.worldToGrid(point.x, point.z);
      return grid.gridX >= 0 && grid.gridY >= 0 && grid.gridX < gm.cols && grid.gridY < gm.rows;
    },
    clearPath: (actor, target) =>
      gm.campaignWorld
        ? gm.campaignWorld.hasLineOfSight(actor.world, target.world, {
            obstacles,
            mapId: actor.mapId,
            targetMapId: target.mapId,
          })
        : clearSegment(eye(actor), center(target), obstacles),
    clearPoint,
    clearArea: (origin, target) =>
      clearSegment({ ...origin, y: origin.y + tileSize * 0.5 }, center(target), obstacles),
  };
}
