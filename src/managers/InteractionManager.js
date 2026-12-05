// Prettier enabled: previously disabled for iterative edits; restored for standard formatting
/**
 * InteractionManager.js - Manages user interactions with the grid
 *
 * Extracted from GameManager to follow single responsibility principle
 * Handles all user input interactions including mouse, keyboard, and zoom
 */

import { logger, LOG_LEVEL, LOG_CATEGORY } from '../utils/logger/Logger.js';
import { ErrorHandler, ERROR_SEVERITY, ERROR_CATEGORY } from '../utils/error/ErrorHandler.js';
import { CoordinateUtils } from '../utils/coordinates/CoordinateUtils.js';
import { TerrainHeightUtils } from '../utils/terrain/TerrainHeightUtils.js';
import {
  FEET_PER_GRID_SQUARE,
  KEYBOARD_TOKEN_CONTROLS_ENABLED,
} from '../config/TokenMovementConfig.js';
import {
  hasHearthfoldStraightStair,
  isWithinStairFlight,
} from '../campaigns/InteriorStairGeometry.js';
import { TokenFacingGesture } from './interaction-manager/internals/facing.js';
import { queueCampaignOperation } from '../campaigns/SceneWorld.js';
import {
  isPointInCellDiamond as _isPointInCellDiamond,
  pickTopmostGridCellAt as _pickTopmost,
} from './interaction-manager/internals/picking.js';
import {
  startGridDragging as _startDrag,
  updateGridDragPosition as _updateDrag,
  stopGridDragging as _stopDrag,
  handlePanKeyDown,
  handlePanPointerDown,
  releasePanKey,
} from './interaction-manager/internals/pan.js';
import {
  handleZoomWheel as _handleZoomWheel,
  applyZoom as _applyZoom,
  resetZoom as _resetZoom,
} from './interaction-manager/internals/zoom.js';
import {
  handleTokenRotationKeyDown as _handleRotationDown,
  handleTokenRotationKeyUp as _handleRotationUp,
  handleTokenMovementKeyDown as _handleMovementDown,
  handleTokenMovementKeyUp as _handleMovementUp,
  shouldIgnoreKeyTarget as _shouldIgnoreKey,
} from './interaction-manager/internals/keyboard.js';
import {
  start3DRotation as _start3DRotation,
  update3DRotation as _update3DRotation,
  stop3DRotation as _stop3DRotation,
} from './interaction-manager/internals/rotation.js';
import {
  resolvePointerTarget as _resolveTarget,
  tryCaptureRadialTrigger as _captureRadial,
  dispatchRadialMenuRequest as _dispatchRadial,
} from './interaction-manager/internals/target-resolution.js';

function isAuthoredStairFlightSurface(gm, surface, actor) {
  const world = gm.campaignWorld;
  const mapId = gm.campaignMapId;
  const geometry = gm.terrainEngine?.geometry;
  const volume = geometry?.getVolume?.(surface?.surfaceId);
  if (
    !world ||
    !geometry ||
    !surface?.point ||
    (surface.mapId && surface.mapId !== mapId) ||
    (volume?.layerId !== 'stairs' && surface.kind !== 'wall')
  )
    return false;
  const map = world.getMap(mapId);
  const unit = FEET_PER_GRID_SQUARE / map.grid.tileWorldSize;
  const point = { x: surface.point.x * unit, z: surface.point.z * unit };
  const inAuthoredFlight = world.getLogicalPassages(mapId).some((passage) => {
    if (passage.kind !== 'stairs') return false;
    const flight = world.getPlannedStairLayout?.(passage.id);
    if (flight && flight.lowerMapId !== mapId) return false;
    if (!flight && passage.direction !== 'up') return false;
    const lower = flight ? flight.lowerPath[0] : passage.stairEntry;
    const upper = flight ? flight.lowerPath.at(-2) : passage.stairTop;
    return (
      isWithinStairFlight(point, lower, upper) && hasHearthfoldStraightStair(map, lower, upper)
    );
  });
  if (!inAuthoredFlight) return false;
  const stairVolume = (entry) =>
    entry?.layerId === 'stairs' && !geometry.isCurvedSupport?.(entry.id);
  let onStairs = stairVolume(volume);
  if (!onStairs && surface.kind === 'wall' && surface.normal) {
    const height = surface.point.y * unit;
    onStairs = [-1, 1].some((direction) => {
      const x = surface.point.x * unit + direction * surface.normal.x * 0.01;
      const z = surface.point.z * unit + direction * surface.normal.z * 0.01;
      if (
        x < 0 ||
        z < 0 ||
        (Number.isFinite(geometry.widthFeet) && x > geometry.widthFeet) ||
        (Number.isFinite(geometry.depthFeet) && z > geometry.depthFeet)
      )
        return false;
      return geometry
        .getSolidSpansAt?.(x, z)
        .some(
          (span) => stairVolume(span) && height >= span.bottom - 0.01 && height <= span.top + 0.01
        );
    });
  }
  if (!onStairs) return false;
  const position = actor.world;
  if (position && [position.x, position.y, position.z].every(Number.isFinite)) {
    const support = geometry.findSupport?.(position.x * unit, position.z * unit, {
      belowFeet: position.y * unit + 1e-6,
    });
    if (support?.layerId === 'stairs') return false;
  }
  return true;
}

export class InteractionManager {
  // ── Constructor ─────────────────────────────────────────────
  constructor(gameManager) {
    // Core refs
    this.gameManager = gameManager;

    // Grid panning variables
    this.isDragging = false;
    this.dragStartX = 0;
    this.dragStartY = 0;
    this.gridStartX = 0;
    this.gridStartY = 0;
    this.isSpacePressed = false;
    this.isSpaceKeyHeld = false;

    // 3D rotation (when Three scene active)
    this.isRotating3D = false;
    this.rotateStartX = 0;
    this.rotateStartY = 0;
    this.startYaw = 0;
    this.startPitchDeg = 0;
    this.rotationSensitivity = 0.35; // degrees per pixel vertical
    this.yawSensitivity = 0.5; // degrees per pixel horizontal

    // Grid zoom variables
    this.gridScale = 1.0;
    this.minScale = 0.2;
    this.maxScale = 3.0;
    this.zoomSpeed = 0.1;

    // Track active pointer drag state so right-drag panning persists outside the canvas
    this._activeDragButton = null;
    this._globalMouseMoveListening = false;
    this._globalMouseUpListening = false;
    this._boundGlobalMouseMove = this._handleGlobalMouseMove.bind(this);
    this._boundGlobalMouseUp = this._handleGlobalMouseUp.bind(this);
    this._pointerScratch = { x: 0, y: 0 };
    this._pendingRadialContext = null;
    this._radialDragThresholdSq = 81; // ~9px of pointer travel cancels radial capture
    this._radialProjectVector = null;
    this._listenerDisposers = [];
  }

  // ── Lifecycle ─────────────────────────────────────────────
  /**
   * Set up all grid interactions
   */
  setupGridInteraction() {
    this._detachGridInteractionListeners();
    this.setupContextMenu();
    this.setupMouseInteractions();
    this.setupKeyboardInteractions();
    this.setupZoomInteraction();
  }

  dispose() {
    this._detachGridInteractionListeners();
    this._pendingRadialContext = null;
  }

  _listen(target, type, listener, options) {
    if (!target?.addEventListener) return;
    target.addEventListener(type, listener, options);
    this._listenerDisposers.push(() => target.removeEventListener(type, listener, options));
  }

  _detachGridInteractionListeners() {
    if (this.isRotating3D) this.stop3DRotation();
    releasePanKey(this);
    this._removeGlobalDragListeners();
    this._facingGesture?.detach();
    for (const dispose of this._listenerDisposers.splice(0).reverse()) dispose();
    this._keyboardInteractionsAttached = false;
    this._panPointerCaptureAttached = false;
    this._savedPlacementCanvas = null;
    this._facingGesture = null;
  }

  // ── Event Setup ─────────────────────────────────────────────
  /**
   * Disable browser context menu
   */
  setupContextMenu() {
    this._listen(this.gameManager.getEventCanvas(), 'contextmenu', (event) => {
      event.preventDefault();
    });
  }

  /**
   * Set up mouse interaction handlers
   */
  setupMouseInteractions() {
    this._facingGesture?.detach();
    const view = this.gameManager.getEventCanvas();
    this._savedPlacementCanvas?.removeEventListener(
      'mousedown',
      this._savedPlacementPointerDown,
      true
    );
    this._savedPlacementPointerDown ||= (event) => {
      const gm = this.gameManager;
      if (
        event.button !== 0 ||
        this.isSpacePressed ||
        (!gm.tokenManager?.selectedSavedCharacterId &&
          !gm.playerInput?.pendingPlacement &&
          !gm.campaignViewBusy &&
          !gm.campaignMapFailure &&
          !gm.inputCoordinator?.savedCharacterPending)
      )
        return;
      event.stopImmediatePropagation();
      this.handleLeftClick(event);
    };
    this._savedPlacementCanvas = view;
    this._listen(view, 'mousedown', this._savedPlacementPointerDown, true);
    this._facingGesture = new TokenFacingGesture(this).attach(view);
    this.setupMouseDown();
    this.setupMouseMove();
    this.setupMouseUp();
    this.setupMouseLeave();
  }

  /**
   * Handle mouse down events with 3D-aware context menu logic
   */
  setupMouseDown() {
    const view = this.gameManager.getEventCanvas();
    if (!this._panPointerCaptureAttached) {
      this._panPointerCaptureAttached = true;
      const capturePan = (event) => {
        const canvas = this.gameManager.getEventCanvas();
        if (!canvas || (event.target !== canvas && !canvas.contains?.(event.target))) return;
        if (handlePanPointerDown(this, event) && event.type === 'pointerdown')
          event.stopPropagation();
      };
      // Claim map drags before terrain/build handlers, retaining compatibility mouse events.
      this._listen(document, 'pointerdown', capturePan, true);
      this._listen(document, 'mousedown', capturePan, true);
    }
    this._listen(
      view,
      'mousedown',
      (event) => {
        if (event.button === 0 && this.isSpacePressed) {
          this.startGridDragging(event);
          event.stopImmediatePropagation();
          return;
        }
        if (event.button === 2) {
          if (this._tryCaptureRadialTrigger(event)) {
            return;
          }
          this._startRightButtonDrag(event);
          return;
        }

        if (event.button !== 0) {
          return;
        }

        // Regular left click = token placement
        this.handleLeftClick(event);
      },
      true
    );
  }

  /**
   * Handle mouse move events
   */
  setupMouseMove() {
    const view = this.gameManager.getEventCanvas();
    this._listen(view, 'mousemove', (event) => {
      if (this._pendingRadialContext) {
        this._pendingRadialContext.lastScreenX = event.clientX;
        this._pendingRadialContext.lastScreenY = event.clientY;
        if (event.buttons === 2) {
          const dx = event.clientX - this._pendingRadialContext.originX;
          const dy = event.clientY - this._pendingRadialContext.originY;
          if (dx * dx + dy * dy > this._radialDragThresholdSq) {
            const resumeEvent = this._pendingRadialContext.initialEvent || event;
            this._pendingRadialContext = null;
            this._startRightButtonDrag(resumeEvent);
            return;
          }
        }
      }
      if (this.isRotating3D) {
        this.update3DRotation(event);
        return;
      }

      if (this.isDragging) {
        this.updateGridDragPosition(event);
      }
    });
  }

  /**
   * Handle mouse up events
   */
  setupMouseUp() {
    const view = this.gameManager.getEventCanvas();
    this._listen(view, 'mouseup', (event) => {
      if (event.button === 2) {
        if (this._pendingRadialContext) {
          this._dispatchRadialMenuRequest(this._pendingRadialContext);
          this._pendingRadialContext = null;
          event.preventDefault();
          return;
        }
        if (this.isRotating3D) {
          this.stop3DRotation();
        } else if (this.isDragging) {
          this.stopGridDragging();
        }
        event.preventDefault();
        return;
      }

      if (event.button === 0) {
        if (this.isRotating3D) {
          this.stop3DRotation();
        } else if (this.isDragging) {
          this.stopGridDragging();
        }
      }
    });
  }

  /**
   * Handle mouse leave events
   */
  setupMouseLeave() {
    const view = this.gameManager.getEventCanvas();
    this._listen(view, 'mouseleave', () => {
      if (this.isDragging || this.isRotating3D) {
        this._ensureGlobalDragListeners();
      }
    });
  }

  /**
   * Set up keyboard interactions
   */
  setupKeyboardInteractions() {
    if (this._keyboardInteractionsAttached) return;
    this._keyboardInteractionsAttached = true;
    this._listen(document, 'keydown', (event) => {
      if (handlePanKeyDown(this, event)) {
        event.preventDefault();
        return;
      }
      if (!KEYBOARD_TOKEN_CONTROLS_ENABLED) return;
      if (event.code === 'ShiftLeft' || event.code === 'ShiftRight') {
        this.gameManager?.token3DAdapter?.setShiftModifier?.(true);
      }

      if (this._handleTokenRotationKeyDown(event) || this._handleTokenMovementKeyDown(event)) {
        event.preventDefault();
      }
    });

    this._listen(document, 'keyup', (event) => {
      if (event.code === 'Space') this.isSpaceKeyHeld = false;
      if (event.code === 'Space' && this.isSpacePressed) {
        releasePanKey(this);
        event.preventDefault();
        return;
      }
      if (!KEYBOARD_TOKEN_CONTROLS_ENABLED) return;
      if (event.code === 'ShiftLeft' || event.code === 'ShiftRight') {
        this.gameManager?.token3DAdapter?.setShiftModifier?.(false);
      }

      if (this._handleTokenRotationKeyUp(event) || this._handleTokenMovementKeyUp(event)) {
        event.preventDefault();
      }
    });
    this._listen(window, 'blur', () => releasePanKey(this));
    this._listen(document, 'visibilitychange', () => {
      if (document.visibilityState === 'hidden') releasePanKey(this);
    });
    this._listen(document, 'focusin', (event) => {
      if (this.isSpacePressed && this._shouldIgnoreKeyTarget(event.target)) {
        const held = this.isSpaceKeyHeld;
        releasePanKey(this);
        this.isSpaceKeyHeld = held;
      }
    });
  }

  /**
   * Set up zoom interaction handlers
   */
  setupZoomInteraction() {
    this._listen(this.gameManager.getEventCanvas(), 'wheel', (event) => {
      event.preventDefault();
      this.handleZoomWheel(event);
    });
  }

  // ── Mouse Handlers ─────────────────────────────────────────────
  /**
   * Handle left mouse click for token interactions
   * @param {MouseEvent} event - Mouse click event
   */
  handleLeftClick(event, intent = null) {
    try {
      if (event.button !== 0) {
        return;
      }
      const gm = this.gameManager;
      intent ||= {
        token: gm.token3DAdapter?.getSelectedToken?.() || null,
        mapId: gm.campaignMapId,
        characterId:
          gm.playerInput?.pendingPlacement?.characterId ||
          gm.tokenManager?.selectedSavedCharacterId,
        appearance:
          gm.playerInput?.pendingPlacement?.appearance ||
          gm.tokenManager?.selectedSavedCharacterAppearance,
      };
      if (gm.campaignMapFailure) throw gm.campaignMapFailure;
      if (gm.campaignViewBusy || gm.inputCoordinator?.savedCharacterPending) {
        return Promise.resolve(
          queueCampaignOperation(gm, 'pointer', () => {
            if (gm.campaignMapId !== intent.mapId)
              throw new Error('The viewed map changed before this click could be applied');
            return this.handleLeftClick(event, intent);
          })
        ).catch((error) =>
          new ErrorHandler().handle(error, ERROR_SEVERITY.ERROR, ERROR_CATEGORY.INPUT, {
            stage: 'queuedPointer',
          })
        );
      }
      if (intent.characterId) {
        if (!gm.inputCoordinator?.handleSavedCharacterPlacement)
          throw new Error('Saved character placement is not ready');
        void gm.inputCoordinator.handleSavedCharacterPlacement(
          intent.characterId,
          intent.appearance,
          event.clientX,
          event.clientY
        );
        return;
      }

      // Check if terrain mode is active OR a placeable is actively selected (and panel visible)
      const terrainActive =
        this.gameManager.isTerrainModeActive && this.gameManager.isTerrainModeActive();
      // Only treat placeables as blocking when a placeable is actually selected AND the Placeable Tiles panel is visible.
      const terrain = this.gameManager?.terrainEngine;
      const placeableSelected =
        typeof terrain?.getSelectedPlaceable === 'function'
          ? !!terrain.getSelectedPlaceable()
          : false;
      const panelVisible =
        typeof terrain?.isPlaceablesPanelVisible === 'function'
          ? !!terrain.isPlaceablesPanelVisible()
          : false;

      if (terrainActive || (placeableSelected && panelVisible)) {
        // Terrain mode active or a placeable is selected, token placement is disabled
        logger.log('Token placement blocked - state', LOG_LEVEL.INFO, LOG_CATEGORY.INTERACTION, {
          terrainActive: !!terrainActive,
          placeableSelected: !!placeableSelected,
          placeablesPanelVisible: !!panelVisible,
        });
        try {
          this.gameManager.getEventCanvas().style.cursor = 'not-allowed';
        } catch (_) {
          /* ignore */
        }
        const t = setTimeout(() => {
          try {
            this.gameManager.getEventCanvas().style.cursor = terrainActive
              ? 'crosshair'
              : 'default';
          } catch (_) {
            /* ignore */
          }
        }, 200);
        if (typeof t?.unref === 'function') t.unref();
        return;
      }

      const selectedTokenType =
        typeof gm?.selectedTokenType === 'string' ? gm.selectedTokenType : null;
      const isRemoveMode = selectedTokenType === 'remove';

      return Promise.resolve(this._resolvePointerTarget(event))
        .then(async (target) => {
          let safeTarget = target || {};
          const gridX = Number.isFinite(safeTarget.gridX) ? safeTarget.gridX : null;
          const gridY = Number.isFinite(safeTarget.gridY) ? safeTarget.gridY : null;
          const tokenEntry = safeTarget.token || null;

          if (isRemoveMode) {
            if (tokenEntry) {
              gm.removeToken(tokenEntry);
            } else if (gridX != null && gridY != null) {
              gm.handleTokenInteraction(gridX, gridY);
            }
            return;
          }

          if (tokenEntry) {
            await this._selectTokenEntry(tokenEntry);
            return;
          }

          const adapter = gm?.token3DAdapter;
          const selectedToken = intent.token;
          const is3D = gm?.is3DModeActive?.();
          if (is3D && (gridX == null || gridY == null)) return;
          const actor =
            selectedToken ||
            (gm.playerInput &&
              gm.placedTokens?.find((token) => token.id === gm.campaignView?.focusTokenId));
          if (
            is3D &&
            actor &&
            !actor.flightActive &&
            isAuthoredStairFlightSurface(gm, safeTarget.wallSurface, actor)
          ) {
            logger.log(
              'Stair selection is limited to the lower landing',
              LOG_LEVEL.INFO,
              LOG_CATEGORY.INTERACTION,
              { tokenId: actor.id, mapId: gm.campaignMapId }
            );
            return;
          }
          if (is3D && actor && adapter?.prepareFurnitureDestination) {
            safeTarget = await adapter.prepareFurnitureDestination(actor, safeTarget);
            if (!safeTarget) return;
          }
          if (gm.playerInput && is3D) return gm.playerInput.requestMove(selectedToken, safeTarget);
          const canNavigate =
            selectedToken &&
            typeof adapter?.requestMoveToGrid === 'function' &&
            is3D &&
            gridX != null &&
            gridY != null;

          if (canNavigate) {
            const sharedMove = gm.requestCloudOwnerMove?.(selectedToken, {
              ...safeTarget,
              gridX,
              gridY,
            });
            if (sharedMove && (await sharedMove)) return;
            const tokenDescriptor = this._describeTokenForLogs(selectedToken);
            logger.log('Token navigation requested', LOG_LEVEL.INFO, LOG_CATEGORY.INTERACTION, {
              source: 'grid-click',
              token: tokenDescriptor,
              target: { gridX, gridY },
            });

            const move = () => {
              if (
                gm.campaignMapId !== intent.mapId ||
                (gm.placedTokens && !gm.placedTokens.includes(selectedToken))
              )
                throw new Error('The creature or map changed before the queued movement could run');
              const moveOptions =
                safeTarget.bunk || safeTarget.furnitureId
                  ? [
                      {
                        ...(safeTarget.bunk ? { bunk: safeTarget.bunk } : {}),
                        ...(safeTarget.furnitureId ? { furnitureId: safeTarget.furnitureId } : {}),
                      },
                    ]
                  : [];
              return safeTarget.wallSurface
                ? adapter.requestMoveToSurface?.(
                    selectedToken,
                    safeTarget.wallSurface,
                    ...moveOptions
                  )
                : adapter.requestMoveToGrid(selectedToken, gridX, gridY, ...moveOptions);
            };
            const session = gm.characterServices?.combat;
            const result =
              session?.isActorBusy(selectedToken) && !adapter.isMovementInProgress?.(selectedToken)
                ? await session.runWhenReady(selectedToken, move)
                : await move();
            if (result) {
              logger.log('Token navigation accepted', LOG_LEVEL.INFO, LOG_CATEGORY.INTERACTION, {
                source: 'grid-click',
                token: tokenDescriptor,
                target: { gridX, gridY },
                goal: result.goal ? { gridX: result.goal.gridX, gridY: result.goal.gridY } : null,
                speedMode: result.speedMode || null,
                distance: Number.isFinite(result.distance) ? result.distance : null,
              });
              return;
            }

            logger.log('Token navigation rejected', LOG_LEVEL.DEBUG, LOG_CATEGORY.INTERACTION, {
              source: 'grid-click',
              token: tokenDescriptor,
              target: { gridX, gridY },
            });
            return;
          }

          await this._clearTokenSelection();
        })
        .catch((error) => {
          try {
            new ErrorHandler().handle(error, ERROR_SEVERITY.ERROR, ERROR_CATEGORY.INPUT, {
              stage: 'resolvePointerTarget',
              event: { button: event.button, x: event.clientX, y: event.clientY },
            });
          } catch (_) {
            /* ignore secondary errors */
          }
        });
    } catch (error) {
      const errorHandler = new ErrorHandler();
      errorHandler.handle(error, ERROR_SEVERITY.ERROR, ERROR_CATEGORY.INPUT, {
        stage: 'handleLeftClick',
        event: { button: event.button, x: event.clientX, y: event.clientY },
      });
    }
  }

  _startRightButtonDrag(event) {
    this._activeDragButton = 2;
    const gm = this.gameManager;
    const threeMgr = gm?.threeSceneManager;
    if (threeMgr && threeMgr.camera) {
      this.start3DRotation(event, threeMgr);
    } else {
      this.startGridDragging(event);
    }
    this._ensureGlobalDragListeners();
  }

  _handleGlobalMouseMove(event) {
    if (event.target === this.gameManager.getEventCanvas()) return;
    if (this.isRotating3D) {
      this.update3DRotation(event);
      return;
    }
    if (this.isDragging) {
      this.updateGridDragPosition(event);
    }
  }

  _handleGlobalMouseUp(event) {
    if (this._pendingRadialContext && event.button === 2) {
      this._dispatchRadialMenuRequest(this._pendingRadialContext);
      this._pendingRadialContext = null;
      if (typeof event.preventDefault === 'function') {
        event.preventDefault();
      }
      return;
    }

    if (this._activeDragButton === null) {
      this._removeGlobalDragListeners();
      return;
    }

    const matchingButton = event.button === this._activeDragButton;
    const noButtonsPressed = event.buttons === 0;
    if (!matchingButton && !noButtonsPressed) {
      return;
    }

    if (this._activeDragButton === 0) {
      if (this.isRotating3D) {
        this.stop3DRotation();
      } else if (this.isDragging) {
        this.stopGridDragging();
      } else {
        this._activeDragButton = null;
        this._removeGlobalDragListeners();
      }
      return;
    }

    if (this._activeDragButton === 2 && this.isDragging) {
      this.stopGridDragging();
      return;
    }

    if (this._activeDragButton === 2 && this.isRotating3D) {
      this.stop3DRotation();
      return;
    }

    this._activeDragButton = null;
    this._removeGlobalDragListeners();
  }

  // ── Delegating Methods ─────────────────────────────────────────────
  /** Begin 3D camera rotation (right mouse drag) */
  start3DRotation(event, threeMgr) {
    return _start3DRotation(this, event, threeMgr);
  }

  /** Update 3D rotation given current mouse */
  update3DRotation(event) {
    return _update3DRotation(this, event);
  }

  /** End 3D rotation */
  stop3DRotation() {
    return _stop3DRotation(this);
  }

  /**
   * Start grid dragging interaction
   * @param {MouseEvent} event - Mouse event
   */
  startGridDragging(event) {
    return _startDrag(this, event);
  }

  /**
   * Update grid position during drag
   * @param {MouseEvent} event - Mouse event
   */
  updateGridDragPosition(event) {
    return _updateDrag(this, event);
  }

  /**
   * Stop grid dragging interaction
   */
  stopGridDragging() {
    const result = _stopDrag(this);
    this._activeDragButton = null;
    this._removeGlobalDragListeners();
    return result;
  }

  /**
   * Handle zoom wheel events
   * @param {WheelEvent} event - Wheel event
   */
  handleZoomWheel(event) {
    return _handleZoomWheel(this, event);
  }

  /**
   * Apply zoom transformation
   * @param {number} newScale - New scale value
   * @param {number} mouseX - Mouse X position
   * @param {number} mouseY - Mouse Y position
   */
  applyZoom(newScale, mouseX, mouseY) {
    return _applyZoom(this, newScale, mouseX, mouseY);
  }

  /**
   * Reset zoom to default scale and center grid
   */
  resetZoom() {
    return _resetZoom(this);
  }

  _handleTokenRotationKeyDown(event) {
    return _handleRotationDown(this, event);
  }

  _handleTokenRotationKeyUp(event) {
    return _handleRotationUp(this, event);
  }

  _handleTokenMovementKeyDown(event) {
    return _handleMovementDown(this, event);
  }

  _handleTokenMovementKeyUp(event) {
    return _handleMovementUp(this, event);
  }

  _shouldIgnoreKeyTarget(target) {
    return _shouldIgnoreKey(target);
  }

  /**
   * Pick the topmost grid cell under local pointer, considering elevation and depth order.
   * Returns { gridX, gridY } or null.
   */
  pickTopmostGridCellAt(localX, localY) {
    return _pickTopmost(this, localX, localY);
  }

  /**
   * Hit test an isometric diamond at grid cell (gx, gy) against a local point (lx, ly)
   * Accounts for elevation offset so the test matches the visually shifted tile.
   */
  _isPointInCellDiamond(gx, gy, lx, ly) {
    return _isPointInCellDiamond(this, gx, gy, lx, ly);
  }

  // ── Target Resolution ─────────────────────────────────────────────
  async _resolvePointerTarget(event) {
    return _resolveTarget(this, event);
  }

  _tryCaptureRadialTrigger(event) {
    return _captureRadial(this, event);
  }

  _dispatchRadialMenuRequest(context) {
    return _dispatchRadial(this, context);
  }

  // ── Token Selection ─────────────────────────────────────────────
  _selectTokenEntry(tokenEntry) {
    if (!tokenEntry) return;
    const adapter = this.gameManager?.token3DAdapter;
    if (adapter?.setSelectedToken) {
      return adapter.setSelectedToken(tokenEntry);
    }
  }

  _clearTokenSelection() {
    const adapter = this.gameManager?.token3DAdapter;
    if (adapter?.setSelectedToken) {
      return adapter.setSelectedToken(null);
    }
  }

  // ── Coordinate Helpers ─────────────────────────────────────────────
  /**
   * Get grid coordinates from mouse click event
   * @param {MouseEvent} event - Mouse click event
   * @returns {Object|null} Grid coordinates or null if invalid
   */
  getGridCoordinatesFromClick(event) {
    try {
      const gm = this.gameManager;
      const canUse3D =
        !!gm?.pickingService?.pickGroundSync &&
        typeof gm?.is3DModeActive === 'function' &&
        gm.is3DModeActive();
      const clientX = event?.clientX ?? event?.x ?? null;
      const clientY = event?.clientY ?? event?.y ?? null;
      if (canUse3D) {
        if (clientX == null || clientY == null)
          throw new Error('3D picking requires pointer coordinates');
        const targetElement = gm.threeSceneManager?.canvas || event?.target || null;
        const ground = gm.pickingService.pickGroundSync(clientX, clientY, targetElement);
        if (ground?.grid) {
          const gx = Math.round(ground.grid.gx);
          const gy = Math.round(ground.grid.gy);
          if (Number.isFinite(gx) && Number.isFinite(gy)) {
            const candidate = { gridX: gx, gridY: gy };
            if (this.isValidGridPosition(candidate)) {
              return candidate;
            }
          }
        }
        return null;
      }

      const mouseCoords = this.getMousePosition(event);
      const localCoords = this.convertToLocalCoordinates(mouseCoords);

      // Enhanced picking: prefer visually topmost tile at pointer, honoring elevation
      const picked = this.pickTopmostGridCellAt(localCoords.localX, localCoords.localY);
      if (!picked) {
        return null;
      }

      if (!this.isValidGridPosition(picked)) {
        return null;
      }
      return picked;
    } catch (error) {
      new ErrorHandler().handle(error, ERROR_SEVERITY.MEDIUM, ERROR_CATEGORY.INPUT, {
        context: 'getGridCoordinatesFromClick',
        stage: 'coordinate_conversion',
        event: event ? { x: event.clientX, y: event.clientY } : null,
      });
      return null;
    }
  }

  /**
   * Get mouse position relative to canvas
   * @param {MouseEvent} event - Mouse event
   * @returns {Object} Mouse coordinates
   */
  getMousePosition(event) {
    const rect = this.gameManager.getEventCanvas().getBoundingClientRect();
    return {
      mouseX: event.clientX - rect.left,
      mouseY: event.clientY - rect.top,
    };
  }

  /**
   * Convert to local grid coordinates
   * @returns {Object} Local coordinates
   */
  convertToLocalCoordinates() {
    // gridContainer no longer exists in 3D mode; this 2D path is only reached
    // when the 3D pickGroundSync path in getGridCoordinatesFromClick already failed.
    // Return a sentinel that will produce an invalid grid position and be filtered out.
    return { localX: 0, localY: 0 };
  }

  /**
   * Convert to grid coordinates
   * @param {Object} localCoords - Local coordinates
   * @returns {Object} Grid coordinates
   */
  convertToGridCoordinates({ localX, localY }) {
    // If in top-down view mode, apply orthographic inversion (center-aligned)
    if (this.gameManager.getViewMode && this.gameManager.getViewMode() === 'topdown') {
      const gx = Math.round(localX / this.gameManager.tileWidth - 0.5);
      const gy = Math.round(localY / this.gameManager.tileHeight - 0.5);
      return { gridX: gx, gridY: gy };
    }

    // Isometric path: Convert to continuous (fractional) grid coordinates first. This avoids
    // premature rounding which can flip tiles when the pointer is near diamond boundaries.
    let gridCoords = CoordinateUtils.isometricToGrid(
      localX,
      localY,
      this.gameManager.tileWidth,
      this.gameManager.tileHeight
    );

    // If a fractional result was provided, prefer it for nearby-candidate tests.
    const gridXf = typeof gridCoords.gridXf === 'number' ? gridCoords.gridXf : gridCoords.gridX;
    const gridYf = typeof gridCoords.gridYf === 'number' ? gridCoords.gridYf : gridCoords.gridY;

    // Elevation-aware refinement: if the candidate cell has elevation, adjust
    // the localY before converting so the fractional coords align with visual.
    try {
      const candidateX = Math.round(gridXf);
      const candidateY = Math.round(gridYf);
      const height = this.gameManager?.getTerrainHeight?.(candidateX, candidateY);
      if (Number.isFinite(height) && height !== 0) {
        const elevOffset = TerrainHeightUtils.calculateElevationOffset(height);
        if (elevOffset !== 0) {
          const refined = CoordinateUtils.isometricToGrid(
            localX,
            localY - elevOffset, // remove visual shift to recover baseline before inversion
            this.gameManager.tileWidth,
            this.gameManager.tileHeight
          );
          // prefer fractional refined values when available
          gridCoords = refined;
        }
      }
    } catch (_) {
      /* graceful fallback if terrain not initialized */
    }

    return gridCoords;
  }

  /**
   * Validate if grid position is within bounds
   * @param {Object} gridCoords - Grid coordinates
   * @returns {boolean} True if position is valid
   */
  isValidGridPosition({ gridX, gridY }) {
    // Consolidated validation: coordinates must be integers within grid bounds
    return CoordinateUtils.isValidGridPosition(
      gridX,
      gridY,
      this.gameManager.cols,
      this.gameManager.rows
    );
  }

  // ── Drag Listener Helpers ─────────────────────────────────────────────
  _ensureGlobalDragListeners() {
    if (!this._globalMouseMoveListening) {
      document.addEventListener('mousemove', this._boundGlobalMouseMove);
      this._globalMouseMoveListening = true;
    }
    if (!this._globalMouseUpListening) {
      document.addEventListener('mouseup', this._boundGlobalMouseUp);
      this._globalMouseUpListening = true;
    }
  }

  _removeGlobalDragListeners() {
    if (this._globalMouseMoveListening) {
      document.removeEventListener('mousemove', this._boundGlobalMouseMove);
      this._globalMouseMoveListening = false;
    }
    if (this._globalMouseUpListening) {
      document.removeEventListener('mouseup', this._boundGlobalMouseUp);
      this._globalMouseUpListening = false;
    }
  }

  // ── Backward-Compat Accessors ─────────────────────────────────────────────
  getGridScale() {
    return this.gridScale;
  }

  setGridScale(scale) {
    this.gridScale = scale;
  }

  getIsDragging() {
    return this.isDragging;
  }

  getIsSpacePressed() {
    return this.isSpacePressed;
  }

  // ── Logging ─────────────────────────────────────────────
  _describeTokenForLogs(tokenEntry) {
    if (!tokenEntry) {
      return { id: null, label: null, type: null };
    }
    const typeKey =
      (tokenEntry.type || tokenEntry.creature?.type || tokenEntry.kind || '').toLowerCase() || null;
    const label =
      tokenEntry.name ?? tokenEntry.label ?? tokenEntry.creature?.name ?? tokenEntry.kind ?? null;
    return {
      id: tokenEntry.id ?? tokenEntry.creature?.id ?? null,
      label,
      type: typeKey,
    };
  }
}
