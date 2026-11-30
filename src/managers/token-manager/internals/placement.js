import { CoordinateUtils } from '../../../utils/coordinates/CoordinateUtils.js';
import { TerrainHeightUtils } from '../../../utils/terrain/TerrainHeightUtils.js';
import { logger, LOG_CATEGORY } from '../../../utils/logger/Logger.js';
import { blocksCreatureMovement } from '../../../terrain/PlaceableCollision.js';
// Depth utils no longer used for rendering order; we align to tile depth bands.
import { ErrorHandler, ERROR_SEVERITY, ERROR_CATEGORY } from '../../../utils/error/ErrorHandler.js';

// ── Token Placement ────────────────────────────────────────────

export function placeNewToken(c, gridX, gridY, _gridContainer, placement = null) {
  try {
    const hasBlockingPlaceable = (gx, gy) => {
      try {
        const tm = c?.gameManager?.terrainManager;
        const map = tm?.placeables;
        if (!map || !map.size) return false;
        const key = `${gx},${gy}`;
        if (!map.has(key)) return false;
        const list = map.get(key);
        if (!Array.isArray(list)) return false;
        return list.some(blocksCreatureMovement);
      } catch (_) {
        return false;
      }
    };
    // Prevent placing a new token on a cell that's already occupied
    try {
      const existing =
        typeof c.findExistingTokenAt === 'function' ? c.findExistingTokenAt(gridX, gridY) : null;
      if (existing || hasBlockingPlaceable(gridX, gridY)) {
        logger.debug(
          'Attempted to place token on occupied/blocked tile; aborting placement',
          { gridX, gridY },
          LOG_CATEGORY.USER
        );
        return false; // do not place when occupied
      }

      // Also prevent placing tokens on tiles that contain blocking placeables (trees/plants or structures)
      const placeables = c.gameManager?.terrainManager?.placeables;
      if (placeables && placeables.has(`${gridX},${gridY}`)) {
        const list = placeables.get(`${gridX},${gridY}`) || [];
        const blocked = list.some(blocksCreatureMovement);
        if (blocked) {
          logger.debug(
            'Attempted to place token on tile with a blocking placeable; aborting placement',
            { gridX, gridY },
            LOG_CATEGORY.USER
          );
          return false; // disallow overlapping trees/structures
        }
      }
    } catch (_) {
      /* ignore selection errors and proceed */
    }

    const creature = c.createCreatureByType(c.selectedTokenType);
    if (!creature) {
      return false;
    }

    const iso = CoordinateUtils.gridToIsometric(
      gridX,
      gridY,
      c.gameManager.tileWidth,
      c.gameManager.tileHeight
    );

    let elevationOffset = 0;
    try {
      const height = c.gameManager?.getTerrainHeight?.(gridX, gridY) ?? 0;
      elevationOffset = TerrainHeightUtils.calculateElevationOffset(height);
    } catch (_) {
      /* ignore */
    }

    if (creature.sprite) {
      creature.sprite.x = iso.x;
      creature.sprite.y = iso.y + elevationOffset;
      // 2D sprite attachment removed; Token3DAdapter handles 3D mesh placement.
    }

    c.addTokenToCollection(creature, gridX, gridY, null, null, null, placement);
    return true;
  } catch (error) {
    const errorHandler = new ErrorHandler();
    errorHandler.handle(error, ERROR_SEVERITY.ERROR, ERROR_CATEGORY.TOKEN, {
      stage: 'placeNewToken',
      coordinates: { gridX, gridY },
    });
    return false;
  }
}
