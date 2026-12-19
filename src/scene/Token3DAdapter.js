// Token3DAdapter.js - Orchestrator for 3D token rendering, movement, and interaction.
// Method groups are installed via mixins from ./token-adapter/*.

import {
  DEFAULT_MOVEMENT_PROFILE,
  CONTINUOUS_ROTATION_SPEED,
  TOKEN_WORLD_LOCK_PROP,
} from '../config/token-adapter/MannequinConfig.js';
import { installAnimationMethods } from './token-adapter/AnimationController.js';
import { installManualActionMotionMethods } from './token-adapter/ManualActionMotion.js';
import { installFurniturePoseMethods } from './token-adapter/FurniturePoses.js';
import { installFurnitureDestinationMethods } from './token-adapter/FurnitureDestinations.js';
import { installFurnitureTransitionMethods } from './token-adapter/FurnitureTransitions.js';
import { installTraversalMotionMethods } from './token-adapter/movement/TraversalMotion.js';
import { installSelectionMethods } from './token-adapter/SelectionEffects.js';
import { installTurnIndicatorMethods } from './token-adapter/TurnIndicator.js';
import { installMeshFactoryMethods } from './token-adapter/MeshFactory.js';
import { installWeaponVisualMethods } from './token-adapter/WeaponVisuals.js';
import { installMeleeContactMethods } from './token-adapter/MeleeContact.js';
import { installCombatStanceMethods } from './token-adapter/CombatStances.js';
import { hitMaterial, pickVisibleTokenHit } from './picking/VisibleHits.js';

import { installClimbMethods } from './token-adapter/movement/ClimbPhases.js';
import { installWallMovementMethods } from './token-adapter/movement/WallMovement.js';
import { installFallMethods } from './token-adapter/movement/FallPhases.js';
import { installProneMotionMethods } from './token-adapter/movement/ProneMotion.js';
import { installPostureMotionMethods } from './token-adapter/movement/PostureMotion.js';
import { installMediumMotionMethods } from './token-adapter/movement/MediumMotion.js';
import { installFallingRulesMotionMethods } from './token-adapter/movement/FallingRulesMotion.js';
import { installFlightMotionMethods } from './token-adapter/movement/FlightMotion.js';
import { installSurfaceMotionMethods } from './token-adapter/movement/SurfaceMotion.js';
import { installMovementStyleMethods } from './token-adapter/movement/MovementStyle.js';
import { installMovementPhaseMethods } from './token-adapter/movement/MovementPhases.js';
import { installStepFactoryMethods } from './token-adapter/movement/StepFactory.js';

import { installNavigationMethods } from './token-adapter/pathing/Navigation.js';
import { installMovementRangeMethods } from './token-adapter/pathing/MovementRange.js';
import { installPathingLoggerMethods } from './token-adapter/pathing/PathingLogger.js';
import { installResumeProbeMethods } from './token-adapter/pathing/ResumeProbe.js';

import { installRootMotionMethods } from './token-adapter/spatial/RootMotion.js';
import { installSpatialUtilsMethods } from './token-adapter/spatial/SpatialUtils.js';
import { installWorldAuthorityMethods } from './token-adapter/spatial/WorldAuthority.js';
import { GameErrors } from '../utils/error/ErrorHandler.js';
import { installSavedPlacementMethods } from './token-adapter/SavedPlacements.js';
import { installOpeningHoldVisualMethods } from './token-adapter/OpeningHoldVisual.js';
import { installSurfaceClimbMethods } from './token-adapter/movement/SurfaceClimbMotion.js';
import { installOpeningCrossingMethods } from './token-adapter/movement/OpeningCrossingMotion.js';
import { installMapProjectionMethods } from './token-adapter/MapProjections.js';
import { installTacticalTokenMethods } from './token-adapter/TacticalTokens.js';
import { installStatusBadgeMethods } from './token-adapter/TokenStatusBadges.js';
import { installApprovedMotionMethods } from './token-adapter/movement/ApprovedMotion.js';
import { installMovementRedirectMethods } from './token-adapter/pathing/MovementRedirects.js';

export class Token3DAdapter {
  // ── Constructor & Initialization ─────────────────────────────────────────────

  constructor(gameManager) {
    this.gameManager = gameManager;
    this._attached = false;
    this._verticalBias = 0;
    this._hoverToken = null;
    this._selectedToken = null;
    this._originalMaterials = new WeakMap();
    this._threePromise = null;
    this._fbxCtorPromise = null;
    this._skeletonUtilsPromise = null;
    this._modelCache = new Map();
    this._animationMixers = new Map();
    this._animationClipCache = new Map();
    this._animationSourceCache = new Map();
    this._tokenAnimationData = new Map();
    this._movementStates = new Map();
    this._movementRoutes = new Map();
    this._pendingLocomotionMoves = new Map();
    this._movementRange = null;
    this._movementRangeOverlay = null;
    this._movementRangeDirty = true;
    this._movementRangeSpatialKey = null;
    this._movementRangeScene = null;
    this._movementRangeWorld = null;
    this._rootBones = new Map();
    this._lastFrameTime = null;
    this._lastFacingRight = null;
    this._selectionColor = 0xffcc55;
    this._modifiers = { shift: false };
    this._raycastScratch = [];
    this._pathingLoggingEnabledOverride = undefined;
    this._pathingLogArchive = [];
    this._manualAnimationRevertTimers = new WeakMap();
    this._manualAnimationStates = new WeakMap();
    this._tacticalTokens = new Map();
    this._statusBadges = new Map();
    this._tacticalTokenFailures = new WeakSet();
    this._tacticalView = false;
    this._tacticalViewSynced = false;
    this._turnTokenId = null;
    this._turnRing = null;
    this._turnRingOwner = null;
    this._turnRingPromise = null;
  }

  // ── Pathing & Debug Logging (installed via PathingLogger mixin) ──────────

  // ── Resume Probe Management (installed via ResumeProbe mixin) ─────────────────

  // ── Lifecycle & Scene Attachment ─────────────────────────────────────────────

  attach() {
    if (this._attached) return;
    this._attached = true;
    try {
      this.syncAll();
    } catch (_) {
      /* ignore */
    }
    try {
      const gm = this.gameManager;
      if (gm?.threeSceneManager?.addAnimationCallback && !this._frameCallback) {
        this._frameCallback = () => {
          const activePresentation =
            !!this._approvedMovements?.size ||
            !!this._movementRoutes?.size ||
            !!this.gameManager.placedTokens.some((token) => this.isMovementInProgress(token));
          const continuingDuringViewUpdate =
            this.gameManager.campaignViewBusy &&
            !this.gameManager.campaignMapTransition &&
            activePresentation;
          if (
            (this.gameManager.campaignViewBusy || this.gameManager.campaignMapTransition) &&
            !this.gameManager.campaignFallSettling &&
            !this.gameManager.campaignTraversalAnimating &&
            !continuingDuringViewUpdate
          ) {
            this._syncStatusBadges(false);
            return;
          }
          const gmRef = this.gameManager;
          const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
          let delta = 0;
          if (this._lastFrameTime != null) {
            delta = Math.max(0, (now - this._lastFrameTime) / 1000);
            if (delta > 0.1) delta = 0.1;
          }
          this._lastFrameTime = now;

          try {
            void this.syncCombatStances();
          } catch (error) {
            GameErrors.rendering(error, {
              component: 'Token3DAdapter',
              operation: 'syncCombatStances',
            });
          }

          if (delta > 0 && this._animationMixers.size) {
            for (const [tokenEntry, mixer] of this._animationMixers.entries()) {
              try {
                mixer.update(delta);
              } catch (error) {
                GameErrors.rendering(error, {
                  component: 'Token3DAdapter',
                  operation: 'updateAnimation',
                  tokenId: tokenEntry.id,
                });
              }
            }
          }

          if (delta > 0) {
            this.advanceApprovedMovement(delta);
            this._updateForwardMovements(delta);
            this._updatePlannedMovements();
            this.syncFurniturePoses();
            this.gameManager?.characterServices?.combat?.syncMovementStatus?.();
            for (const tokenEntry of this._animationMixers.keys()) {
              try {
                this._neutralizeRootMotion(tokenEntry);
              } catch (error) {
                GameErrors.rendering(error, {
                  component: 'Token3DAdapter',
                  operation: 'neutralizeRootMotion',
                  tokenId: tokenEntry.id,
                });
              }
            }
            const selected = this._selectedToken;
            if (
              this._movementStates.get(selected)?.wallMotion?.holding &&
              selected?.__ttSelectionIndicator?.visible
            ) {
              try {
                this._updateSelectionIndicatorTransform(selected);
              } catch (error) {
                GameErrors.rendering(error, {
                  component: 'Token3DAdapter',
                  operation: 'updateSelectionIndicator',
                  tokenId: selected.id,
                });
              }
            }
            try {
              this._syncTurnIndicator(delta);
            } catch (error) {
              GameErrors.rendering(error, {
                component: 'Token3DAdapter',
                operation: 'syncTurnIndicator',
              });
            }
          }

          try {
            for (const token of gmRef.placedTokens || []) {
              this._syncTokenSize(token);
              const data = this._tokenAnimationData.get(token);
              if (
                token.surfaceHold?.pointFeet &&
                data &&
                data.gripSceneryRevision !== (gmRef.placeableMeshPool?._revision ?? 0)
              )
                this.syncSurfaceGripVisual(token);
            }
            void this.requestMapProjectionSync().catch((error) => {
              GameErrors.rendering(error, {
                component: 'MapProjections',
                operation: 'loadCreature',
              });
            });
            this._syncTacticalTokens();
            this._syncStatusBadges();
          } catch (error) {
            GameErrors.rendering(error, {
              component: 'Token3DAdapter',
              operation: 'updateTacticalTokens',
            });
          }

          try {
            this._syncFacingDirection();
          } catch (_) {
            /* ignore */
          }

          try {
            const camera = gmRef?.threeSceneManager?.camera;
            if (!camera) return;
            const tokens = gmRef?.placedTokens || [];
            for (const t of tokens) {
              const mesh = t.__threeMesh;
              if (!mesh || typeof mesh.lookAt !== 'function') continue;
              if (mesh.userData?.__ttBillboard === false) continue;
              try {
                mesh.lookAt(camera.position);
              } catch (_) {
                /* ignore */
              }
            }
          } catch (_) {
            /* ignore */
          }
        };
        gm.threeSceneManager.addAnimationCallback(this._frameCallback);
      }
    } catch (_) {
      /* ignore */
    }
  }

  syncAll() {
    const gm = this.gameManager;
    if (!gm || !gm.is3DModeActive?.()) return;
    const scene = gm.threeSceneManager?.scene;
    if (!scene) return;
    const tokens = gm.placedTokens || [];
    for (const t of tokens) {
      this._ensureTokenMesh(t, scene);
      this._syncTokenSize(t);
    }
  }

  onTokenAdded(tokenEntry, checkpoint = null, { parent = null } = {}) {
    const gm = this.gameManager;
    if (!gm || !gm.is3DModeActive?.()) return;
    const scene = parent || gm.threeSceneManager?.scene;
    if (!scene) return;
    if (gm.campaignWorld && tokenEntry.mapId !== gm.campaignMapId) return;
    if (!checkpoint) this.recordStablePlacement(tokenEntry);
    return this._ensureTokenMesh(tokenEntry, scene, { recordOrientation: !checkpoint });
  }

  async updatePresentationToken(
    token,
    { world, facingAngle, poseKind, prone, squeezing = false, hold = null }
  ) {
    const attached = ['wall', 'ledge', 'grip'].includes(poseKind);
    if (
      token?.presentationOnly !== true ||
      !token.__threeMesh ||
      !world ||
      !['x', 'y', 'z'].every((axis) => Number.isFinite(world[axis])) ||
      !Number.isFinite(facingAngle) ||
      !['ground', 'flight', 'wall', 'ledge', 'grip', 'swim', 'burrow'].includes(poseKind) ||
      typeof prone !== 'boolean' ||
      typeof squeezing !== 'boolean' ||
      (!attached && hold !== null) ||
      (attached &&
        (!hold ||
          !['climbWall', 'climbWallDown', 'ledgeHang'].includes(hold.clip) ||
          !Number.isFinite(hold.time) ||
          hold.time < 0))
    )
      throw new Error('A projected creature requires a valid render-only position and pose');
    this.clearOpeningHoldVisual(token);
    delete token.surfaceHold;
    token.world = { ...world };
    if (squeezing) await this._ensurePostureAnimations(token);
    token.movementSettings = {
      ...token.movementSettings,
      ...(squeezing ? { squeezing: true } : {}),
    };
    if (!squeezing) delete token.movementSettings.squeezing;
    token.facingAngle = facingAngle;
    token.flightActive = poseKind === 'flight';
    token.swimActive = poseKind === 'swim';
    token.burrowActive = poseKind === 'burrow';
    token.conditions = prone ? ['prone'] : [];
    this.refreshTokenStatus(token);
    this._applyMeshWorldPosition(token.__threeMesh, world);
    this._applyOrientationImmediate(token, facingAngle);
    if (attached) {
      token.surfaceHold = { presentationOnly: true };
      this.syncSurfaceGripVisual(token, hold.clip, hold.time);
    } else {
      if (token.flightActive) await this._ensureFlightAnimations(token);
      if (token.swimActive || token.burrowActive)
        await this._ensureMediumAnimations(token, poseKind);
      this.syncProneState(token);
    }
    token.__threeMesh.updateMatrixWorld(true);
  }

  /** Teleport a token to a new grid cell immediately (used by token-drag in InteractionManager). */
  // ── Root Bone & Root Motion (installed via RootMotion mixin) ──────────

  // ── World Authority & Motion Transfer (installed via WorldAuthority mixin) ──────────

  // ── Movement State Management ─────────────────────────────────────────────

  _ensureMovementState(tokenEntry) {
    if (!tokenEntry) return null;
    let state = this._movementStates.get(tokenEntry);
    const mesh = tokenEntry.__threeMesh;
    const animationData = this._tokenAnimationData.get(tokenEntry);
    if (state && mesh && state.mesh !== mesh) {
      state = null;
    }
    if (!state) {
      state = {
        token: tokenEntry,
        mesh: mesh || null,
        profile: animationData?.profile || DEFAULT_MOVEMENT_PROFILE,
        phase: 'idle',
        phaseElapsed: 0,
        activeStep: null,
        stepFinalized: true,
        hasLoopStarted: false,
        pendingFacingAngle: undefined,
        forwardKeys: new Set(),
        backwardKeys: new Set(),
        rotationLeftKeys: new Set(),
        rotationRightKeys: new Set(),
        movementSign: 0,
        lastMoveSign: 0,
        intentHold: false,
        pendingStop: false,
        stopTriggered: false,
        stopElapsed: 0,
        stopMovementElapsed: 0,
        stopMovementTime: 0,
        stopSpeed: 0,
        stopBlendedToIdle: false,
        stopMovementDuration: 0,
        freeStartWorld: null,
        freeLastWorld: null,
        freeDistance: 0,
        lastMoveSpeed: 0,
        rotationDirection: 0,
        rotationSpeed: CONTINUOUS_ROTATION_SPEED,
        fallMode: null,
        fallSpeed: 0,
        fallDuration: 0,
        fallLandingKey: null,
        fallLandingDuration: 0,
        fallLandingThreshold: 0,
        runDuration: 0,
        isSprinting: false,
        movementStyle: 'standard',
        isRunning: false,
        loopActionKey: 'walk',
        startActionKey: null,
        stopActionKey: null,
        startDuration: 0,
        loopDuration: 0,
        stopDuration: 0,
        startMoveDelay:
          animationData?.profile?.startMoveDelay ?? DEFAULT_MOVEMENT_PROFILE.startMoveDelay,
        startBlendLead:
          animationData?.profile?.startToWalkBlendLead ??
          DEFAULT_MOVEMENT_PROFILE.startToWalkBlendLead,
        stopBlendLead:
          animationData?.profile?.stopBlendLead ?? DEFAULT_MOVEMENT_PROFILE.stopBlendLead,
        activeSpeed: animationData?.profile?.walkSpeed ?? DEFAULT_MOVEMENT_PROFILE.walkSpeed,
        activeDirectionSign: 1,
        stopTravelPortionCurrent:
          animationData?.profile?.stopTravelPortion ?? DEFAULT_MOVEMENT_PROFILE.stopTravelPortion,
        pathActive: false,
        pathGoal: null,
        pathSpeedMode: null,
        pathMovementType: null,
        pathKey: null,
        pathTolerance: 0,
        pathReached: false,
        pathStallTime: 0,
        lastRequestedGoal: null,
        climbQueued: null,
        climbKeyboardApproach: null,
        climbKeyboardActive: false,
        climbPendingInfo: null,
        climbActive: false,
        climbElapsed: 0,
        climbDuration: 0,
        climbStartWorld: null,
        climbTargetWorld: null,
        climbFinalWorld: null,
        climbData: null,
        climbWallQueue: null,
        climbWallActive: false,
        climbWallElapsed: 0,
        climbWallDuration: 0,
        climbWallStartWorld: null,
        climbWallTargetWorld: null,
        climbWallBaseDuration: 0,
        climbWallAnimationPlaying: false,
        climbRecoverActive: false,
        climbRecoverElapsed: 0,
        climbRecoverDuration: 0,
        climbRecoverStartWorld: null,
        climbRecoverAnchorPosition: null,
        climbLastWorld: null,
        climbAdvanceActive: false,
        climbAdvanceTargetWorld: null,
        climbContinuationGoal: null,
        __pathingLogFlags: new Set(),
        __resumeProbe: null,
      };
      this._movementStates.set(tokenEntry, state);
    } else {
      if (!state.mesh && mesh) {
        state.mesh = mesh;
      }
      if (!state.profile || state.profile === DEFAULT_MOVEMENT_PROFILE) {
        state.profile = animationData?.profile || DEFAULT_MOVEMENT_PROFILE;
      }
    }

    if (typeof state.pathStallTime !== 'number') {
      state.pathStallTime = 0;
    }
    if (!Object.prototype.hasOwnProperty.call(state, 'lastRequestedGoal')) {
      state.lastRequestedGoal = null;
    }

    return state;
  }

  // ── Movement Intent, Style & Sprint (installed via MovementStyle mixin) ──────────

  // ── World Position & Spatial Utilities (installed via SpatialUtils mixin) ──────────

  // ── Public Movement & Navigation API ─────────────────────────────────────────────

  _isMapInputBlocked(token) {
    const gm = this.gameManager;
    return (
      gm.sceneAutosave?.ready === false ||
      gm.campaignViewBusy ||
      !!gm.campaignMapFailure ||
      (gm.campaignWorld && token?.mapId !== gm.campaignMapId)
    );
  }

  beginForwardMovement(tokenEntry, sourceKey = '__forward') {
    if (
      this.gameManager.playerInput ||
      this.gameManager.characterServices?.sheetContext === 'library'
    )
      throw new Error(
        'Player movement requires a completed host intent, not a local directional controller'
      );
    if (this._isMapInputBlocked(tokenEntry)) return;
    this._releaseManualAnimationForMovement(tokenEntry);
    this._beginDirectionalMovement(tokenEntry, 1, sourceKey);
  }

  endForwardMovement(tokenEntry, sourceKey = '__forward') {
    this._endDirectionalMovement(tokenEntry, 1, sourceKey);
  }

  beginBackwardMovement(tokenEntry, sourceKey = '__backward') {
    if (
      this.gameManager.playerInput ||
      this.gameManager.characterServices?.sheetContext === 'library'
    )
      throw new Error(
        'Player movement requires a completed host intent, not a local directional controller'
      );
    if (this._isMapInputBlocked(tokenEntry)) return;
    this._releaseManualAnimationForMovement(tokenEntry);
    this._beginDirectionalMovement(tokenEntry, -1, sourceKey);
  }

  endBackwardMovement(tokenEntry, sourceKey = '__backward') {
    this._endDirectionalMovement(tokenEntry, -1, sourceKey);
  }

  setShiftModifier(isActive) {
    if (!this._modifiers) {
      this._modifiers = { shift: false };
    }
    const active = !!isActive;
    if (this._modifiers.shift === active) return;
    this._modifiers.shift = active;
    for (const state of this._movementStates.values()) {
      if (
        !state ||
        state.token?.flightActive ||
        state.token?.swimActive ||
        state.token?.burrowActive
      )
        continue;
      const direction = state.movementSign || state.lastMoveSign || state.activeDirectionSign || 1;
      this._syncMovementVariant(state, direction, { force: false });
    }
  }

  // ── Navigation & Path Orchestration (installed via Navigation mixin) ──

  beginRotation(tokenEntry, direction = 1, sourceKey = '__rotate') {
    if (
      this.gameManager.playerInput ||
      this.gameManager.characterServices?.sheetContext === 'library'
    )
      throw new Error('Player facing requires a host intent, not a local rotation controller');
    if (this._isMapInputBlocked(tokenEntry)) return;
    try {
      if (!tokenEntry) return;
      this._releaseManualAnimationForMovement(tokenEntry);
      const gm = this.gameManager;
      if (!gm || !gm.is3DModeActive?.()) return;
      const state = this._ensureMovementState(tokenEntry);
      if (!state) return;
      const key = sourceKey || `rotate_${direction}`;
      if (direction >= 0) {
        state.rotationRightKeys.add(key);
      } else {
        state.rotationLeftKeys.add(key);
      }
      state.rotationDirection = this._computeRotationIntent(state);
    } catch (_) {
      /* ignore rotation begin errors */
    }
  }

  endRotation(tokenEntry, direction = 1, sourceKey = '__rotate') {
    try {
      const state = this._movementStates.get(tokenEntry);
      if (!state) return;
      const key = sourceKey || `rotate_${direction}`;
      if (direction >= 0) {
        state.rotationRightKeys.delete(key);
      } else {
        state.rotationLeftKeys.delete(key);
      }
      state.rotationDirection = this._computeRotationIntent(state);
      if (
        state.phase === 'idle' &&
        !this._hasActiveIntents(state) &&
        !this._shouldHoldMovementState(state)
      ) {
        this._movementStates.delete(tokenEntry);
      }
    } catch (_) {
      /* ignore rotation end errors */
    }
  }

  _beginDirectionalMovement(tokenEntry, directionSign, sourceKey) {
    if (tokenEntry?.flightActive || tokenEntry?.swimActive || tokenEntry?.burrowActive) {
      GameErrors.input(new Error('Use click-to-move and the radial menu while flying'), {
        component: 'Token3DAdapter',
        operation: 'beginDirectionalMovement',
        tokenId: tokenEntry.id,
      });
      return;
    }
    try {
      if (!tokenEntry || !directionSign) return;
      const gm = this.gameManager;
      if (!gm || !gm.is3DModeActive?.()) return;
      const mesh = tokenEntry.__threeMesh;
      if (!mesh) return;
      const animationData = this._tokenAnimationData.get(tokenEntry);
      if (!animationData) return;

      const state = this._ensureMovementState(tokenEntry);
      if (!state) return;

      const key = sourceKey || `move_${directionSign}`;
      if (directionSign > 0) {
        state.forwardKeys.add(key);
      } else {
        state.backwardKeys.add(key);
      }

      if (state.phase && state.phase !== 'idle') {
        this._syncMovementVariant(state, directionSign);
      }

      const netIntent = this._recalculateMovementIntent(state);
      if (netIntent === 0) return;

      if (state.phase === 'idle') {
        this._startMovementPhase(state, netIntent);
        return;
      }

      if (state.phase === 'stop') {
        this._abortStopPhase(state);
        this._startMovementPhase(state, netIntent);
        return;
      }

      state.movementSign = netIntent;
      state.lastMoveSign = netIntent;
      state.intentHold = true;
      state.pendingStop = false;
      state.stopTriggered = false;
    } catch (_) {
      /* ignore directional begin errors */
    }
  }

  _endDirectionalMovement(tokenEntry, directionSign, sourceKey) {
    if (tokenEntry?.flightActive || tokenEntry?.swimActive || tokenEntry?.burrowActive) return;
    try {
      const state = this._movementStates.get(tokenEntry);
      if (!state) return;
      const key = sourceKey || `move_${directionSign}`;
      if (directionSign > 0) {
        state.forwardKeys.delete(key);
      } else {
        state.backwardKeys.delete(key);
      }

      if (state.phase && state.phase !== 'idle') {
        this._syncMovementVariant(state, directionSign);
      }

      const netIntent = this._recalculateMovementIntent(state);
      if (netIntent === 0) {
        state.intentHold = false;
        state.pendingStop = true;
        state.movementSign = 0;
        if (
          state.phase === 'idle' &&
          !this._hasActiveIntents(state) &&
          !this._shouldHoldMovementState(state)
        ) {
          this._movementStates.delete(tokenEntry);
        }
        return;
      }

      if (state.phase === 'stop') {
        this._abortStopPhase(state);
      }

      if (netIntent !== state.movementSign) {
        state.freeStartWorld = this._resolveTokenWorldPosition(tokenEntry);
        state.freeLastWorld = this._cloneWorld(state.freeStartWorld);
        state.freeDistance = 0;
        state.phaseElapsed = 0;
      }

      state.movementSign = netIntent;
      state.lastMoveSign = netIntent;
      state.intentHold = true;
      state.pendingStop = false;
    } catch (_) {
      /* ignore directional end errors */
    }
  }

  // ── Movement Update Loop & Phase Advancement (installed via MovementPhases mixin) ──────────

  // ── Free Movement & Step Factory (installed via StepFactory mixin) ──────────
  // ── Utility Helpers (installed via SpatialUtils mixin) ──────────

  // ── Vertical Bias, Cleanup & Visual Effects ─────────────────────────────────────────────

  setVerticalBias(v) {
    if (!Number.isFinite(v)) return;
    this._verticalBias = v;
    this.resyncHeights();
  }

  resyncHeights() {
    try {
      const gm = this.gameManager;
      if (!gm || !gm.is3DModeActive?.()) return;
      const tokens = gm.placedTokens || [];
      for (const t of tokens) {
        if (gm.campaignWorld && t.mapId !== gm.campaignMapId) continue;
        const mesh = t.__threeMesh;
        if (!mesh || this.isMovementInProgress(t)) continue;
        const state = this._movementStates.get(t);
        if (state?.wallMotion?.holding && this._resyncHeldWall(state)) continue;
        const world = this._resolveTokenWorldPosition(t);
        if (!t.flightActive && !t.swimActive && !t.burrowActive && !t.openingHold && !t.surfaceHold)
          world.y = this._sampleWorldHeight(world.x, world.z, world.y);
        this._syncTokenAndMeshWorld({ token: t, mesh }, world);
      }
      this._movementRangeDirty = true;
    } catch (_) {
      /* ignore */
    }
  }

  onTokenRemoved(tokenEntry) {
    if (!tokenEntry) return;
    this._bunkDestinations?.delete(tokenEntry);
    this._pendingLocomotionMoves.delete(tokenEntry);
    this.cancelApprovedMovement(tokenEntry);
    this.cancelOpeningCrossing(tokenEntry, new Error('The crossing creature was removed'));
    this._mapProjectionVisible?.delete(tokenEntry);
    this.disposeMapProjectionTerrain();
    if (this.gameManager.campaignView?.focusTokenId === tokenEntry.id)
      this.gameManager.campaignView.focus(null);
    this._landingMovementRedirects?.delete(tokenEntry);
    this.gameManager.characterServices?.falling?.cancel(tokenEntry);
    this._cancelCombatContact(tokenEntry);
    this.gameManager.characterServices?.combat?.forget(tokenEntry);
    this._movementRoutes.delete(tokenEntry);
    this._savedPlacements?.delete(tokenEntry);
    this._movementRangeDirty = true;
    if (this._selectedToken === tokenEntry) this._selectedToken = null;
    this.releaseTokenVisual(tokenEntry);
    delete tokenEntry.flightActive;
    delete tokenEntry.swimActive;
    delete tokenEntry.burrowActive;
    delete tokenEntry.surfaceHold;
    delete tokenEntry[TOKEN_WORLD_LOCK_PROP];
  }

  releaseTokenVisual(tokenEntry) {
    if (!tokenEntry) return;
    this._cancelCombatContact(tokenEntry);
    this.releaseTokenWeapon(tokenEntry);
    this._discardStatusBadge(tokenEntry);
    this._discardTacticalToken(tokenEntry);
    if (!tokenEntry.__threeMesh) {
      delete tokenEntry.__threeMeshPromise;
      return;
    }
    const mesh = tokenEntry.__threeMesh;
    if (this._hoverToken === tokenEntry) this._hoverToken = null;
    this._clearManualAnimationRevert(tokenEntry);
    this._clearManualAnimationState(tokenEntry);
    this._cancelHitRecovery(tokenEntry);
    this._discardSelectionIndicator(tokenEntry);

    const mixer = this._animationMixers.get(tokenEntry);
    if (mixer) {
      try {
        mixer.stopAllAction();
      } catch (_) {
        /* ignore */
      }
      this._animationMixers.delete(tokenEntry);
    }

    this._rootBones.delete(tokenEntry);
    this._movementStates.delete(tokenEntry);
    this._tokenAnimationData.delete(tokenEntry);

    const gm = this.gameManager;
    const scene = gm?.threeSceneManager?.scene;
    if (scene && typeof scene.remove === 'function') {
      try {
        scene.remove(mesh);
      } catch (_) {
        /* ignore */
      }
    }

    try {
      mesh.traverse?.((child) => {
        if (child.geometry && typeof child.geometry.dispose === 'function') {
          child.geometry.dispose();
        }
        if (child.material) {
          const mats = Array.isArray(child.material) ? child.material : [child.material];
          mats.forEach((mat) => {
            if (mat && typeof mat.dispose === 'function') {
              mat.dispose();
            }
          });
        }
      });
    } catch (_) {
      /* ignore */
    }

    try {
      mesh.geometry && typeof mesh.geometry.dispose === 'function' && mesh.geometry.dispose();
    } catch (_) {
      /* ignore */
    }
    try {
      mesh.material && typeof mesh.material.dispose === 'function' && mesh.material.dispose();
    } catch (_) {
      /* ignore */
    }

    delete tokenEntry.__threeMesh;
    delete tokenEntry.__threeMeshPromise;
  }

  pickTokenByRay(raycaster) {
    if (!raycaster) return null;
    const scratch = (this._raycastScratch ??= []);
    const scene = this.gameManager?.threeSceneManager?.scene;
    let closest = null;
    let closestObject;
    for (const token of this.gameManager?.placedTokens || []) {
      const mesh = this.getTokenVisual(token);
      if (!mesh) continue;
      const hit = pickVisibleTokenHit(raycaster, mesh, scratch, scene);
      if (!hit) continue;
      const tactical = mesh.userData.__ttTacticalToken === true;
      const overlaysBoard = tactical && !hitMaterial(hit).depthTest;
      if (closest) {
        if (closest.overlaysBoard && !overlaysBoard) continue;
        if (overlaysBoard === closest.overlaysBoard) {
          // Depthless portrait tokens are painted in render order, then by depth.
          const order =
            (overlaysBoard && hit.object.renderOrder - closestObject.renderOrder) ||
            closest.distance - hit.distance ||
            (tactical && hit.object.id - closestObject.id);
          if (order <= 0) continue;
        }
      }
      closest = { token, distance: hit.distance, point: hit.point, overlaysBoard };
      closestObject = hit.object;
    }
    return closest;
  }

  _applyTint(mesh, colorHex) {
    if (!mesh) return;
    const mats = mesh.userData?.__ttTintMaterials || this._collectTintTargets(mesh);
    mesh.userData = mesh.userData || {};
    mesh.userData.__ttTintMaterials = mats;
    if (!mats || !mats.length) return;
    for (const mat of mats) {
      if (!mat) continue;
      if (!this._originalMaterials.has(mat)) {
        this._originalMaterials.set(mat, {
          color: mat.color?.clone?.() || null,
          emissive: mat.emissive?.clone?.() || null,
        });
      }
      try {
        if (mat.color) mat.color.setHex(colorHex);
        if (mat.emissive) mat.emissive.setHex(colorHex);
        mat.needsUpdate = true;
      } catch (_) {
        /* ignore */
      }
    }
  }

  _restoreMaterial(mesh) {
    if (!mesh) return;
    const mats = mesh.userData?.__ttTintMaterials || [];
    for (const mat of mats) {
      if (!mat) continue;
      const snap = this._originalMaterials.get(mat);
      if (!snap) continue;
      try {
        if (snap.color && mat.color) mat.color.copy(snap.color);
        if (snap.emissive && mat.emissive) mat.emissive.copy(snap.emissive);
        mat.needsUpdate = true;
      } catch (_) {
        /* ignore */
      }
    }
  }
}

// Install mixin methods onto prototype.
installAnimationMethods(Token3DAdapter.prototype);
installManualActionMotionMethods(Token3DAdapter.prototype);
installFurniturePoseMethods(Token3DAdapter.prototype);
installFurnitureDestinationMethods(Token3DAdapter.prototype);
installFurnitureTransitionMethods(Token3DAdapter.prototype);
installTraversalMotionMethods(Token3DAdapter.prototype);
installSelectionMethods(Token3DAdapter.prototype);
installTurnIndicatorMethods(Token3DAdapter.prototype);
installMeshFactoryMethods(Token3DAdapter.prototype);
installWeaponVisualMethods(Token3DAdapter.prototype);
installMeleeContactMethods(Token3DAdapter.prototype);
installCombatStanceMethods(Token3DAdapter.prototype);
installPathingLoggerMethods(Token3DAdapter.prototype);
installClimbMethods(Token3DAdapter.prototype);
installWallMovementMethods(Token3DAdapter.prototype);
installFallMethods(Token3DAdapter.prototype);
installProneMotionMethods(Token3DAdapter.prototype);
installPostureMotionMethods(Token3DAdapter.prototype);
installMediumMotionMethods(Token3DAdapter.prototype);
installFallingRulesMotionMethods(Token3DAdapter.prototype);
installFlightMotionMethods(Token3DAdapter.prototype);
installSurfaceMotionMethods(Token3DAdapter.prototype);
installNavigationMethods(Token3DAdapter.prototype);
installMovementRangeMethods(Token3DAdapter.prototype);
installMovementStyleMethods(Token3DAdapter.prototype);
installMovementPhaseMethods(Token3DAdapter.prototype);
installRootMotionMethods(Token3DAdapter.prototype);
installWorldAuthorityMethods(Token3DAdapter.prototype);
installStepFactoryMethods(Token3DAdapter.prototype);
installSpatialUtilsMethods(Token3DAdapter.prototype);
installResumeProbeMethods(Token3DAdapter.prototype);
installSavedPlacementMethods(Token3DAdapter.prototype);
installOpeningHoldVisualMethods(Token3DAdapter.prototype);
installSurfaceClimbMethods(Token3DAdapter.prototype);
installOpeningCrossingMethods(Token3DAdapter.prototype);
installMapProjectionMethods(Token3DAdapter.prototype);
installTacticalTokenMethods(Token3DAdapter.prototype);
installStatusBadgeMethods(Token3DAdapter.prototype);
installApprovedMotionMethods(Token3DAdapter.prototype);
installMovementRedirectMethods(Token3DAdapter.prototype);
