import { logger, LOG_CATEGORY } from '../../../utils/logger/Logger.js';
import { TOKEN_MOVEMENT_DEFAULTS } from '../../../config/TokenMovementConfig.js';
import { normalizeCreatureType } from '../../../entities/creatures/creatureHelpers.js';
import { getAutomaticCreatureName } from '../../../entities/creatures/CreatureNames.js';
import { GameErrors } from '../../../utils/error/ErrorHandler.js';

// ── Token Registration ─────────────────────────────────────────

export function addTokenToCollection(
  c,
  creature,
  gridX,
  gridY,
  selectedTokenType = null,
  placedTokens = null,
  checkpoint = null,
  placement = null
) {
  const game = c.gameManager;
  if (
    game?.playerInput ||
    game?.characterServices?.sessionRole === 'player' ||
    game?.characterServices?.sheetContext === 'library'
  )
    throw new Error(
      'Sprite registration requires a host-authorized arrival grant and canonical player state'
    );
  if (
    placement &&
    (checkpoint ||
      placement.kind !== 'ground' ||
      !['x', 'y', 'z'].every((axis) => Number.isFinite(placement.world?.[axis])))
  )
    throw new Error('A new creature requires a valid floor placement');
  // Use provided parameters or fall back to instance properties
  const tokenType = selectedTokenType || c.selectedTokenType;
  const tokens = placedTokens || c.placedTokens;
  const canonicalType = normalizeCreatureType(tokenType);
  c._tokenTypeCounts ||= new Map();
  const previousTypeCount = c._tokenTypeCounts.get(canonicalType);
  const previousNextId = c._nextTokenId;
  const instanceNumber = (previousTypeCount || 0) + 1;
  const previousNames =
    instanceNumber > 1
      ? new Map(
          tokens
            .filter(
              (token) =>
                normalizeCreatureType(token.type) === canonicalType &&
                !token.characterSheetId &&
                (!token.nameMode || token.nameMode === 'automatic')
            )
            .map((token) => [token, token.name])
        )
      : new Map();
  c._tokenTypeCounts.set(canonicalType, instanceNumber);
  c._nextTokenId = (c._nextTokenId || 0) + 1;

  const newTokenData = {
    id: checkpoint ? checkpoint.id : `token-${c._nextTokenId}`,
    instanceNumber: checkpoint ? checkpoint.instanceNumber : instanceNumber,
    name: checkpoint ? checkpoint.name : getAutomaticCreatureName(canonicalType, instanceNumber),
    nameMode: checkpoint ? checkpoint.nameMode : 'automatic',
    ...(checkpoint?.characterId ? { characterSheetId: checkpoint.characterId } : {}),
    movementSettings: { ...TOKEN_MOVEMENT_DEFAULTS },
    creature: creature,
    gridX: gridX,
    gridY: gridY,
    type: tokenType,
    facingAngle: 0,
    // Persist original placement grid (for stable reprojection cycles)
    __originGridX: gridX,
    __originGridY: gridY,
    // Phase 0 (3D Transition): canonical world position snapshot
    // We derive elevation from terrain data store (if present) so future 3D scene can place the mesh/billboard.
    world: (() => {
      if (checkpoint) return { ...checkpoint.pose.world };
      if (placement) return { ...placement.world };
      try {
        const gm = c.gameManager;
        const height = gm?.getTerrainHeight?.(gridX, gridY) ?? 0;
        if (gm?.spatial && typeof gm.spatial.gridToWorld === 'function') {
          return gm.spatial.gridToWorld(gridX + 0.5, gridY + 0.5, height);
        }
      } catch (_) {
        /* ignore */
      }
      return { x: 0, y: 0, z: 0 };
    })(),
  };
  if (c.gameManager?.campaignWorld)
    newTokenData.mapId = checkpoint ? checkpoint.mapId : c.gameManager.campaignMapId;
  tokens.push(newTokenData);
  c.gameManager?.sceneAutosave?.changed('creature placed');
  if (instanceNumber > 1) {
    const duplicates = tokens.filter(
      (token) => normalizeCreatureType(token.type) === canonicalType
    );
    for (const token of duplicates) {
      if (!token.characterSheetId && (!token.nameMode || token.nameMode === 'automatic')) {
        token.name = getAutomaticCreatureName(canonicalType, token.instanceNumber, instanceNumber);
      }
    }
    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('taverntable:tokenNamesChanged', {
          detail: { tokens: duplicates, gameManager: c.gameManager },
        })
      );
    }
  }

  // Establish baseIsoY if creature sprite present (prevents cumulative drift when toggling view modes)
  try {
    const sprite = creature?.sprite;
    if (sprite && typeof sprite.baseIsoY !== 'number') {
      sprite.baseIsoY = sprite.y;
    }
  } catch (_) {
    /* ignore */
  }

  // Phase 3 hook: if in hybrid mode and adapter present, request 3D billboard creation
  try {
    const gm = c.gameManager;
    if (
      gm?.is3DModeActive?.() &&
      gm.token3DAdapter &&
      typeof gm.token3DAdapter.onTokenAdded === 'function'
    ) {
      gm.token3DAdapter.onTokenAdded(newTokenData, checkpoint);
      if (!checkpoint && typeof gm.token3DAdapter.setSelectedToken === 'function') {
        const selected = gm.token3DAdapter.getSelectedToken?.();
        c._pendingPlacementSelection = newTokenData.id;
        const select = async () => {
          if (gm.campaignWorld) {
            if (!gm.sceneAutosave?.flush)
              throw new Error('The campaign is not ready to save the placed creature');
            await gm.sceneAutosave.flush();
            if (
              c._pendingPlacementSelection !== newTokenData.id ||
              !tokens.includes(newTokenData) ||
              gm.campaignMapId !== newTokenData.mapId ||
              gm.token3DAdapter.getSelectedToken?.() !== selected
            )
              return;
          }
          await gm.token3DAdapter.setSelectedToken(newTokenData);
        };
        void select().catch((error) =>
          GameErrors.gameState(error, {
            component: 'TokenManager',
            operation: 'selectPlacedCreature',
            tokenId: newTokenData.id,
          })
        );
      }
    }
  } catch (error) {
    const index = tokens.indexOf(newTokenData);
    if (index >= 0) tokens.splice(index, 1);
    if (previousTypeCount === undefined) c._tokenTypeCounts.delete(canonicalType);
    else c._tokenTypeCounts.set(canonicalType, previousTypeCount);
    if (previousNextId === undefined) delete c._nextTokenId;
    else c._nextTokenId = previousNextId;
    for (const [token, name] of previousNames) token.name = name;
    if (previousNames.size && typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('taverntable:tokenNamesChanged', {
          detail: { tokens: [...previousNames.keys()], gameManager: c.gameManager },
        })
      );
    }
    game?.sceneAutosave?.changed('creature placement rolled back');
    try {
      game?.token3DAdapter?.onTokenRemoved?.(newTokenData);
    } catch (cleanupError) {
      throw new AggregateError(
        [error, cleanupError],
        'The failed creature placement could not be cleaned up'
      );
    }
    throw error;
  }

  logger.debug(
    'Token added to collection',
    {
      type: tokenType,
      grid: { x: gridX, y: gridY },
      total: tokens.length,
    },
    LOG_CATEGORY.SYSTEM
  );
}
