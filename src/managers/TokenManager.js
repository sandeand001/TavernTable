/**
 * TokenManager.js - Manages token creation, placement, and interactions
 *
 * Extracted from GameManager to follow single responsibility principle
 * Handles all token-related operations while preserving existing functionality
 */

import { logger, LOG_CATEGORY } from '../utils/logger/Logger.js';
import { ErrorHandler, ERROR_SEVERITY, ERROR_CATEGORY } from '../utils/error/ErrorHandler.js';
// Validation and creature creation are handled in internals now
// Internals for selection helpers
import {
  findExistingTokenAt as _findExistingTokenAt,
  selectToken as _selectToken,
} from './token-manager/internals/selection.js';
// Internals for positioning helpers
import { snapTokenToGrid as _snapTokenToGrid } from './token-manager/internals/positioning.js';
// Internals for collection management
import { addTokenToCollection as _addTokenToCollection } from './token-manager/internals/collection.js';
// Internals for creature creation
import { createCreatureByType as _createCreatureByType } from './token-manager/internals/creatures.js';
// Internals for validation
import { validateTokenPositions as _validateTokenPositions } from './token-manager/internals/validation.js';
// Internals for simple state toggles and removal
import { toggleFacing as _toggleFacing } from './token-manager/internals/facing.js';
import { removeToken as _removeToken } from './token-manager/internals/removal.js';
// Internals for placement
import { placeNewToken as _placeNewToken } from './token-manager/internals/placement.js';
// Orientation helpers
import { rotateToken as _rotateToken } from './token-manager/internals/orientation.js';
import {
  DEFAULT_CHARACTER_ID,
  getCharacterDefinition,
  normalizeCreatureType,
} from '../config/CharacterCatalog.js';

// ── Token Type Normalization ────────────────────────────
const DEFAULT_TOKEN_TYPE = DEFAULT_CHARACTER_ID;

function normalizeTokenType(tokenType) {
  if (tokenType === 'remove') return 'remove';
  if (typeof tokenType !== 'string') return DEFAULT_TOKEN_TYPE;
  const trimmed = tokenType.trim();
  if (!trimmed) return DEFAULT_TOKEN_TYPE;
  return normalizeCreatureType(trimmed);
}

// ── TokenManager Class ─────────────────────────────────
export class TokenManager {
  // ── Constructor & State Accessors ───────────────────────
  constructor(gameManager) {
    this.gameManager = gameManager;
    this.selectedTokenType = DEFAULT_TOKEN_TYPE;
    this.selectedSavedCharacterId = null;
    this.selectedSavedCharacterAppearance = null;
    this.tokenFacingRight = true;
    this.placedTokens = [];
    this._tokenTypeCounts = new Map();
    this._nextTokenId = 0;

    if (typeof window !== 'undefined') {
      window.selectedTokenType = this.selectedTokenType;
    }
  }

  // Getters for backward compatibility
  getSelectedTokenType() {
    return this.selectedTokenType;
  }

  getTokenFacingRight() {
    return this.tokenFacingRight;
  }

  getPlacedTokens() {
    return this.placedTokens;
  }

  // Setters for proper state management
  setSelectedTokenType(tokenType) {
    const normalizedType = normalizeTokenType(tokenType);
    this.selectedSavedCharacterId = null;
    this.selectedSavedCharacterAppearance = null;
    this.selectedTokenType = normalizedType;
    // Sync with global variable for backward compatibility
    if (typeof window !== 'undefined') {
      window.selectedTokenType = normalizedType;
    }
    this._notifyPlacementSelection();
  }

  selectSavedCharacter(characterId, appearance) {
    const services = this.gameManager.characterServices;
    if (services?.sessionRole === 'player' || services?.library.store?.identity?.role === 'player')
      throw new Error('Only the DM can place saved campaign characters');
    services.library.get(characterId);
    const definition = getCharacterDefinition(appearance);
    if (!definition) throw new Error('Choose an available token appearance');
    _selectToken(this, definition.id);
    this.selectedSavedCharacterId = characterId;
    this.selectedSavedCharacterAppearance = definition.id;
    this._notifyPlacementSelection();
  }

  cancelSavedCharacterPlacement() {
    if (!this.selectedSavedCharacterId) return;
    this.selectedSavedCharacterId = null;
    this.selectedSavedCharacterAppearance = null;
    this._notifyPlacementSelection();
  }

  _notifyPlacementSelection() {
    if (typeof window !== 'undefined')
      window.dispatchEvent(
        new CustomEvent('taverntable:tokenTypeChanged', {
          detail: { gameManager: this.gameManager },
        })
      );
  }

  setTokenFacingRight(facing) {
    this.tokenFacingRight = facing;
    // Sync with global variable for backward compatibility
    if (typeof window !== 'undefined') {
      window.tokenFacingRight = facing;
    }
  }

  // ── Token Validation & Selection ───────────────────────
  /**
   * Validate positions of all placed tokens
   * @param {number} cols - Number of grid columns
   * @param {number} rows - Number of grid rows
   */
  validateTokenPositions(cols, rows) {
    return _validateTokenPositions(this, cols, rows);
  }

  /**
   * Select a token type for placement
   * @param {string} tokenType - Type of token to select
   */
  selectToken(tokenType) {
    try {
      logger.debug('selectToken called with:', tokenType);
      _selectToken(this, tokenType);
      logger.info(
        `Token type selected: ${tokenType}`,
        {
          tokenType,
          previousType: this.selectedTokenType,
        },
        LOG_CATEGORY.USER
      );
    } catch (error) {
      const errorHandler = new ErrorHandler();
      errorHandler.handle(error, ERROR_SEVERITY.WARNING, ERROR_CATEGORY.VALIDATION, {
        stage: 'selectToken',
        tokenType,
      });
    }
  }

  /**
   * Toggle token facing direction
   */
  toggleFacing() {
    return _toggleFacing(this);
  }

  rotateToken(tokenEntry, deltaRadians) {
    return _rotateToken(this, tokenEntry, deltaRadians);
  }

  // ── Token Placement & Removal ──────────────────────────
  /**
   * Find existing token at grid coordinates
   * @param {number} gridX - Grid X coordinate
   * @param {number} gridY - Grid Y coordinate
   * @returns {Object|null} Found token or null
   */
  findExistingTokenAt(gridX, gridY) {
    return _findExistingTokenAt(this, gridX, gridY);
  }

  /**
   * Remove a token from the game
   * @param {Object} token - Token to remove
   */
  removeToken(token) {
    return _removeToken(this, token);
  }

  /**
   * Place a new token at the specified grid coordinates
   * @param {number} gridX - Grid X coordinate
   * @param {number} gridY - Grid Y coordinate
   * @param {Object} gridContainer - Grid container to add token to
   */
  placeNewToken(gridX, gridY, gridContainer, placement = null) {
    return _placeNewToken(this, gridX, gridY, gridContainer, placement);
  }

  placeTokenOfType(tokenType, gridX, gridY, gridContainer, placement = null) {
    const normalizedType = normalizeTokenType(tokenType);
    const previousType = this.selectedTokenType;
    const hadWindow = typeof window !== 'undefined';
    const previousWindowType = hadWindow ? window.selectedTokenType : undefined;

    this.selectedTokenType = normalizedType;
    if (hadWindow) {
      window.selectedTokenType = normalizedType;
    }

    try {
      return _placeNewToken(this, gridX, gridY, gridContainer, placement);
    } finally {
      this.selectedTokenType = previousType;
      if (hadWindow) {
        window.selectedTokenType = previousWindowType;
      }
    }
  }

  // ── Creature Creation & Snapping ───────────────────────
  createCreatureByType(type) {
    return _createCreatureByType(this, type);
  }

  /**
   * Snap a token to the nearest grid center
   * @param {Object} token - Token sprite to snap
   */
  snapToGrid(token, pointerLocalX = null, pointerLocalY = null) {
    return _snapTokenToGrid(this, token, pointerLocalX, pointerLocalY);
  }

  // ── Collection & Interactions ──────────────────────────
  /**
   * Add a token to the collection and set up interaction handlers
   * @param {Object} creature - Creature to add
   * @param {number} gridX - Grid X coordinate
   * @param {number} gridY - Grid Y coordinate
   * @param {string} selectedTokenType - Currently selected token type
   * @param {Array} placedTokens - Array to add token to
   * @param {Object|null} checkpoint - Validated campaign placement, before rendering begins
   * @param {Object|null} placement - Validated floor pose for a new token
   */
  addTokenToCollection(
    creature,
    gridX,
    gridY,
    selectedTokenType = null,
    placedTokens = null,
    checkpoint = null,
    placement = null
  ) {
    return _addTokenToCollection(
      this,
      creature,
      gridX,
      gridY,
      selectedTokenType,
      placedTokens,
      checkpoint,
      placement
    );
  }
}
