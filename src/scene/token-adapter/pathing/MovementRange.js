import {
  buildMovementRange,
  getMovementRoute,
  getTokenMovementSettings,
  getWallMovementTarget,
  getTokenConditions,
  groundMovementCostMultiplier,
  movementTerrainPolicy,
} from '../../../entities/creatures/TokenMovement.js';
import {
  MAX_STANDARD_CLIMB_LEVELS,
  TOKEN_3D_MODELS,
} from '../../../config/token-adapter/MannequinConfig.js';
import { GameErrors } from '../../../utils/error/ErrorHandler.js';
import { blocksCreatureMovement } from '../../../terrain/PlaceableCollision.js';
import { sameBunkBed } from '../../../entities/creatures/BunkOccupancy.js';
import {
  furnitureAtFloor,
  furnitureTraversal,
} from '../../../entities/creatures/FurnitureNavigation.js';
import { MovementRangeOverlay, groundOverlayHeight } from '../MovementRangeOverlay.js';
import { createPhysicalMovementArea } from '../../../entities/creatures/movement/physicalMovementArea.js';
import { physicalAreaSnapshot } from '../../../entities/creatures/movement/physicalAreaContext.js';
import { buildSurfaceRange } from '../../../terrain/SurfaceNavigation.js';
import { PhysicalAreaWorker } from './PhysicalAreaWorker.js';
import { movementMetricFor } from '../../../entities/creatures/movement/movementRules.js';
import { createMovementTerrainResolver } from '../../../entities/creatures/movement/movementTerrain.js';
import {
  createMediumMovementContext,
  createPhysicalMediumRange,
} from '../../../entities/creatures/movement/physicalMediumMovement.js';
import { difficultTerrainCellCost } from '../../../terrain/DifficultTerrain.js';
import { travelCampaignConnection } from '../../../campaigns/SceneWorld.js';
import {
  movementOccupants,
  navigationGeometry,
  unmeasuredMovementCells,
} from '../../../entities/creatures/movement/surfaceGeometry.js';
import { createPhysicalFlightRange } from '../../../entities/creatures/movement/physicalFlightMovement.js';
import {
  FEET_PER_GRID_SQUARE,
  MAX_STEP_HEIGHT_FEET,
  MAX_LOW_LEDGE_HEIGHT_FEET,
} from '../../../config/TokenMovementConfig.js';

// ── Movement Allowance & Reachable Tiles ──────────────────────
function isMovementInProgress(token) {
  const state = this._movementStates.get(token);
  return (
    this._isManualMotionInProgress(token) ||
    this._pendingLocomotionMoves.has(token) ||
    this._movementRoutes.has(token) ||
    !!(state && ((state.phase !== 'idle' && state.phase !== 'climb-hold') || state.pathActive))
  );
}

function applyMovementStyle(token) {
  try {
    const job = this._movementRoutes.get(token);
    if (!job) {
      this._movementRangeDirty = true;
      return;
    }
    const settings = getTokenMovementSettings(token);
    if (job.flight || job.layered) {
      job.settings.mode = job.range.prone ? 'run' : settings.mode;
      job.settings.type = settings.type;
      this._movementRangeDirty = true;
      return;
    }
    const previousMode = job.settings.mode;
    job.settings.mode = settings.mode;
    job.settings.type = settings.type;
    const state = this._movementStates.get(token);
    if (!state) return;
    state.pathSpeedMode = settings.mode;
    state.pathMovementType = settings.type;
    if (state.traversal) {
      this._movementRangeDirty = true;
      return;
    }
    for (const goal of [
      state.lastRequestedGoal,
      state.climbContinuationGoal,
      state.__resumeProbe?.goal,
    ]) {
      if (goal)
        goal.options = {
          ...goal.options,
          __preferredSpeedMode: settings.mode,
          movementType: settings.type,
        };
    }
    if (state.__fallResumeContext) {
      state.__fallResumeContext.pathSpeedMode = settings.mode;
      state.__fallResumeContext.pathMovementType = settings.type;
      state.__fallResumeContext.runDuration = 0;
      state.__fallResumeContext.wasSprinting = false;
    }
    this._syncMovementVariant(
      state,
      state.movementSign || state.lastMoveSign || state.activeDirectionSign || 1
    );
    if (state.wallMotion) this._applyWallMovementStyle(state);
    else if (
      previousMode === 'run' &&
      settings.mode === 'walk' &&
      state.phase !== 'fall' &&
      job.currentWall &&
      job.current.height * this.gameManager.spatial.elevationUnit <
        this._resolveTokenWorldPosition(token).y - 1e-8
    )
      this._startWallMovement(token, job.currentWall, job.current);
  } catch (error) {
    GameErrors.gameState(error, {
      component: 'TokenMovement',
      operation: 'applyMovementStyle',
      tokenId: token?.id,
    });
  }
}

function getTokenMovementRange(
  token,
  allowance = null,
  roundingOffsetFeet = 0,
  bunk = null,
  furniture = {}
) {
  if (!token || this.isMovementInProgress(token)) return null;
  if (token.openingHold || token.surfaceHold) return null;
  const gm = this.gameManager;
  if (gm.campaignViewBusy || gm.campaignMapFailure) return null;
  if (gm.campaignWorld && token.mapId !== gm.campaignMapId) return null;
  const publicAllowance = gm.playerInput?.movementAllowance(token);
  if (gm.playerInput && publicAllowance === null) return null;
  const combat = gm.characterServices?.combat;
  if (combat?.isActionBusy(token)) return null;
  if (combat?.active && combat.activeToken !== token) return null;
  if (token.swimActive || token.burrowActive) return this.getTokenMediumRange(token, allowance);
  if (token.flightActive) return this.getTokenFlightRange(token, allowance);
  if (gm.terrainEngine?.geometry && movementMetricFor(gm, token) === 'physical')
    return this.getTokenSurfaceRange(token, allowance, 0, bunk, furniture);
  if (gm.terrainEngine?.geometry.hasVolumes)
    return this.getTokenSurfaceRange(token, allowance, roundingOffsetFeet, bunk, furniture);
  const map = gm.campaignWorld?.getMapSnapshot?.(gm.campaignMapId);
  if (map?.grid.plannedInterior || map?.building || map?.floorContext)
    return this.getTokenSurfaceRange(token, allowance, roundingOffsetFeet, bunk, furniture);
  const world = this._resolveTokenWorldPosition(token);
  const start = this._mapWorldToGrid(world) || token;
  const settings = getTokenMovementSettings(token);
  const available = gm.playerInput
    ? publicAllowance
    : combat?.active
      ? combat.movementAllowance(token)
      : combat && token.characterSheetId
        ? combat.freeMovementAllowance(token)
        : settings.speed;
  const threshold = this._getWallClimbThreshold();
  const anchor = this._movementStates.get(token)?.wallMotion;
  const occupied = new Set();
  for (const other of gm.placedTokens || []) {
    if (gm.campaignWorld && !gm.campaignWorld.sharesLocation(other.mapId, gm.campaignMapId))
      continue;
    if (other !== token) {
      if (sameBunkBed(other.bunk, bunk) && other.bunk.level !== bunk.level) continue;
      const remote = gm.campaignWorld && other.mapId !== gm.campaignMapId;
      let gridX = other.gridX,
        gridY = other.gridY;
      if (remote) {
        const position = this.getTokenViewPosition(other);
        ({ gridX, gridY } = gm.spatial.worldToGrid(position.x, position.z));
        if (gridX < 0 || gridY < 0 || gridX >= gm.cols || gridY >= gm.rows) continue;
        const floor = gm.getTerrainHeight(gridX, gridY) * gm.spatial.elevationUnit;
        if (!Number.isFinite(floor)) throw new Error('Creature occupancy requires a valid floor');
        const body = gm.spatial.tileWorldSize;
        if (position.y >= floor + body - 1e-7 || position.y + body <= floor + 1e-7) continue;
      }
      occupied.add(`${gridX},${gridY}`);
      const face = this._movementStates.get(other)?.wallMotion?.face;
      if (face && !remote) occupied.add(`${face.low.gridX},${face.low.gridY}`);
    }
  }
  const blocked = new Set();
  for (const [key, entries] of gm.terrainManager?.placeables || []) {
    if (entries.some(blocksCreatureMovement)) blocked.add(key);
  }
  return buildMovementRange({
    movementTerrain: gm.terrainEngine?.geometry
      ? createMovementTerrainResolver(
          gm,
          movementTerrainPolicy(token, {
            ruleset: gm.characterServices?.library?.ruleset ?? '2014',
          })
        )()
      : null,
    cols: gm.cols,
    rows: gm.rows,
    startGridX: start.gridX,
    startGridY: start.gridY,
    speed: Math.min(available, allowance ?? Infinity),
    prone: getTokenConditions(token).includes('prone'),
    costMultiplier: groundMovementCostMultiplier(
      token,
      gm.characterServices?.library?.ruleset ?? '2014'
    ),
    mode: settings.mode,
    tileWorldSize: gm.spatial.tileWorldSize,
    elevationUnit: gm.spatial.elevationUnit,
    bunk,
    getHeight: (x, y) => gm.getTerrainHeight(x, y),
    blocked,
    occupied,
    canTraverse: furnitureTraversal(gm.placeableMeshPool?.furnitureTargets?.() ?? [], {
      start: { ...start, world },
      tileWorldSize: gm.spatial.tileWorldSize,
      elevationUnit: gm.spatial.elevationUnit,
    }),
    // A cliff needs a face-on approach; do not cut across its corner.
    maxDiagonalHeightDifference: threshold + 1e-8,
    minClimbHeightDifference: threshold,
    getWallRestHeight: (face) => this._getWallRestHeight(token, face),
    maxVaultHeightDifference: this._tokenAnimationData.get(token)?.traversal
      ? (MAX_LOW_LEDGE_HEIGHT_FEET * gm.spatial.tileWorldSize) /
        (FEET_PER_GRID_SQUARE * gm.spatial.elevationUnit)
      : 0,
    wallStart: anchor?.holding
      ? { face: anchor.face, height: world.y / gm.spatial.elevationUnit }
      : null,
  });
}

function _getWallRestHeight(token, face) {
  const elevationUnit = this.gameManager.spatial.elevationUnit;
  const data = this._tokenAnimationData.get(token);
  if (
    !(elevationUnit > 0) ||
    !data?.actions?.climbWall ||
    face.high.height - face.low.height < MAX_STANDARD_CLIMB_LEVELS
  )
    return face.low.height;
  return Math.max(
    face.low.height,
    face.high.height - this._resolveClimbMantleHeight(data, elevationUnit) / elevationUnit
  );
}

function _getWallClimbThreshold() {
  const { tileWorldSize, elevationUnit } = this.gameManager.spatial;
  return elevationUnit > 0
    ? (MAX_STEP_HEIGHT_FEET * tileWorldSize) / (FEET_PER_GRID_SQUARE * elevationUnit)
    : Infinity;
}

function refreshMovementRange() {
  this._movementRangeDirty = false;
  const gm = this.gameManager;
  const manager = gm.threeSceneManager;
  if (!manager?.scene?.isScene || !manager.three || !gm.is3DModeActive?.()) return null;
  try {
    const token = this.getSelectedToken();
    const job = this._movementRoutes.get(token);
    const range = gm.placedTokens.includes(token)
      ? job?.physical
        ? job.range
        : this.getTokenMovementRange(token)
      : null;
    this._movementRange = range;
    if (!range) {
      this._physicalAreaState = null;
      this._physicalAreaLastQuery = null;
      this._physicalRangeBuild = null;
      this._physicalAreaWorker?.cancel();
      this._movementRangeOverlay?.hide();
      return null;
    }
    const capacity = gm.cols * gm.rows;
    const tileSize = gm.spatial.tileWorldSize;
    const current = this._movementRangeOverlay;
    if (
      !current ||
      current.scene !== manager.scene ||
      current.capacity !== capacity ||
      current.tileSize !== tileSize
    ) {
      current?.dispose();
      this._movementRangeOverlay = new MovementRangeOverlay(
        manager.three,
        manager.scene,
        capacity,
        tileSize,
        (x, y, z) => groundOverlayHeight(gm, x, y, z)
      );
    }
    const gridOffset = manager._gridOverlayLineOffset;
    const floorOffset = Number.isFinite(gridOffset)
      ? Math.max(tileSize * 0.008, gridOffset + tileSize * 0.002)
      : tileSize * 0.008;
    if (range.distanceMetric === 'physical') {
      if (this._physicalAreaGeometry !== gm.terrainEngine.geometry) {
        this._physicalAreaGeometry = gm.terrainEngine.geometry;
        this._physicalAreaGeometryEpoch = (this._physicalAreaGeometryEpoch ?? 0) + 1;
      }
      if (this._physicalAreaState?.token !== token) {
        this._movementRangeOverlay.hide();
        this._physicalRangeBuild = null;
        this._physicalAreaLastQuery = null;
        this._physicalAreaWorker?.cancel();
      }
      const departure = furnitureAtFloor(
        gm.placeableMeshPool?.furnitureTargets?.() ?? [],
        job?.segmentStartWorld ?? this._resolveTokenWorldPosition(token)
      );
      const previousArea = this._physicalAreaState;
      this._physicalAreaState = {
        range,
        token,
        floorOffset,
        job,
        motionStartedAt:
          job?.physical && previousArea?.job !== job
            ? performance.now()
            : previousArea?.motionStartedAt,
        hasCompleteOutline:
          this._physicalAreaState?.token === token &&
          this._physicalAreaState.hasCompleteOutline === true &&
          this._movementRangeOverlay.mesh.visible,
        departureKey: departure
          ? JSON.stringify([departure.kind, departure.floor, departure.bounds])
          : '',
      };
      updatePhysicalMovementArea.call(this, true);
      return range;
    }
    this._physicalAreaState = null;
    this._physicalAreaLastQuery = null;
    this._physicalRangeBuild = null;
    this._physicalAreaWorker?.cancel();
    this._movementRangeOverlay.update(
      range,
      gm.spatial,
      (x, y) => gm.getTerrainHeight(x, y),
      floorOffset
    );
    return range;
  } catch (error) {
    this._movementRange = null;
    this._movementRangeOverlay?.hide();
    GameErrors.gameState(error, { component: 'TokenMovement', operation: 'refreshRange' });
    return null;
  }
}

function updatePhysicalMovementArea(force = false) {
  const area = this._physicalAreaState;
  if (!area) return;
  const { token, range } = area;
  const gm = this.gameManager;
  try {
    if (this.getSelectedToken() !== token || !gm.placedTokens.includes(token)) {
      this._physicalAreaState = null;
      this._physicalAreaLastQuery = null;
      this._physicalRangeBuild = null;
      this._physicalAreaWorker?.cancel();
      this._movementRangeOverlay?.hide();
      return;
    }
    const job = this._movementRoutes.get(token);
    const state = this._movementStates.get(token);
    const segmentSpent =
      job?.medium && state?.mediumMotion
        ? job.segmentCost * Math.min(state.mediumMotion.elapsed / state.mediumMotion.duration, 1)
        : job?.flight && state?.flightMotion
          ? job.segmentCost * Math.min(state.flightMotion.elapsed / state.flightMotion.duration, 1)
          : (state?.surfaceMotion?.spentFeet ?? 0);
    const remaining = job?.physical
      ? Math.max(0, job.settings.speed - job.spent - segmentSpent)
      : range.speed;
    this._physicalAreaRemaining = remaining;
    if (remaining <= 1e-7) {
      this._physicalRangeBuild = null;
      this._movementRangeOverlay.hide();
      return;
    }
    const world = this._resolveTokenWorldPosition(token);
    const scale = FEET_PER_GRID_SQUARE / gm.spatial.tileWorldSize;
    const query = {
      tokenId: token.id,
      creatureSize: token.creatureSize ?? 'medium',
      appearanceType: token.type,
      squeezing: getTokenMovementSettings(token).squeezing === true,
      bodyHeightFeet: range.bodyHeightFeet,
      bodyRadiusFeet: range.bodyRadiusFeet,
      costMultiplier: range.costMultiplier,
      movementPolicy: range.movementPolicy,
      ...(range.mediumBudget
        ? {
            mediumBudget: {
              allowanceFeet: remaining,
              groundAllowanceFeet: Math.max(
                0,
                range.mediumBudget.groundAllowanceFeet - (range.speed - remaining)
              ),
              specialAllowanceFeet: Math.max(
                0,
                range.mediumBudget.specialAllowanceFeet - (range.speed - remaining)
              ),
            },
          }
        : {}),
      start: { x: world.x * scale, y: world.y * scale, z: world.z * scale },
      allowanceFeet: remaining,
      prone: range.prone,
      travelMode: range.travelMode ?? 'ground',
      incomingDirection:
        range.travelMode === 'fly'
          ? null
          : {
              x: Math.cos(token.facingAngle ?? 0),
              z: -Math.sin(token.facingAngle ?? 0),
            },
      occupied: movementOccupants(gm, token, (other) => this.getTokenViewPosition(other)),
    };
    const supportedOrigin = () => {
      if (range.mediumContext) return range.mediumContext.clear(query.start);
      const support = range.geometry.findSupport(query.start.x, query.start.z, {
        belowFeet: query.start.y + 1e-6,
        clearanceFeet: range.bodyHeightFeet,
      });
      return support && Math.abs(support.heightFeet - query.start.y) <= 1e-5;
    };
    if (range.travelMode !== 'fly' && !supportedOrigin()) {
      if (!job?.physical) return;
      const surface = state?.surfaceMotion;
      const crossing = state?.openingCrossing;
      const phase = crossing?.physicalJob === job ? crossing.phases[crossing.index] : null;
      let target, spentAtStop;
      if (surface && !surface.walking && !surface.fall && !surface.followSurface) {
        target = surface.target;
        spentAtStop = job.spent + job.segmentCost;
      } else if (phase && !phase.terminal) {
        target = phase.points.at(-1);
        spentAtStop = crossing.physicalSpent + phase.costFeet;
      } else return;
      if (!target || !Number.isFinite(spentAtStop) || spentAtStop < 0)
        throw new Error('The physical movement preview lost its measured supported stop');
      // An interpolated riser is not a standing position; reserve the trip to the next tread.
      query.start = { x: target.x * scale, y: target.y * scale, z: target.z * scale };
      query.allowanceFeet = Math.max(0, job.settings.speed - spentAtStop);
      if (!supportedOrigin()) return;
    }
    const key = [
      token.id,
      query.travelMode,
      query.creatureSize,
      query.appearanceType,
      query.squeezing,
      query.bodyHeightFeet,
      query.bodyRadiusFeet,
      query.costMultiplier,
      JSON.stringify(query.mediumBudget ?? null),
      JSON.stringify(query.movementPolicy ?? null),
      gm.campaignMapId,
      gm.terrainEngine.geometry.revision,
      range.geometry.movementTerrain?.areaKey,
      this._physicalAreaGeometryEpoch,
      area.departureKey,
      gm.characterServices?.library?.campaign?.id,
      gm.campaignWorld?.mapRevision,
      gm.publicPlayerPresentation?.assetKey,
      gm.cols,
      gm.rows,
      gm.spatial.tileWorldSize,
      gm.spatial.elevationUnit,
      gm.placeableMeshPool?._revision,
      gm.terrainEngine.visibleLayers?.join(','),
    ].join(':');
    const previous = this._physicalAreaLastQuery;
    const changed =
      !previous ||
      previous.key !== key ||
      JSON.stringify(previous.query.occupied) !== JSON.stringify(query.occupied) ||
      Math.abs((previous.query.incomingDirection?.x ?? 0) - (query.incomingDirection?.x ?? 0)) >
        0.02 ||
      Math.abs((previous.query.incomingDirection?.z ?? 0) - (query.incomingDirection?.z ?? 0)) >
        0.02 ||
      Math.abs(previous.query.allowanceFeet - query.allowanceFeet) > 0.02 ||
      Math.hypot(
        previous.query.start.x - query.start.x,
        previous.query.start.y - query.start.y,
        previous.query.start.z - query.start.z
      ) > 0.02;
    const now = performance.now();
    if (changed && (force || !previous || now - previous.at >= 60)) {
      if (typeof Worker === 'function') {
        // Coalesce startup frames instead of rebuilding an almost unchanged idle perimeter.
        if (
          job?.physical &&
          area.hasCompleteOutline &&
          previous?.key === key &&
          now - area.motionStartedAt < 60
        )
          return;
        this._physicalAreaWorker ??= new PhysicalAreaWorker({
          onResult: (positions, completedQuery, complete) => {
            const current = this._physicalAreaState;
            if (
              !current ||
              current.token.id !== completedQuery.tokenId ||
              this._physicalAreaRemaining <= 1e-7
            )
              return;
            if (!complete) return;
            current.range.outlineSegmentsFeet = positions;
            this._movementRangeOverlay.update(current.range, gm.spatial, null, current.floorOffset);
            if (complete) current.hasCompleteOutline = true;
          },
          onError: (error) => {
            this._movementRangeOverlay?.hide();
            GameErrors.gameState(error, {
              component: 'TokenMovement',
              operation: 'physicalRangeWorker',
              tokenId: token.id,
            });
          },
        });
        this._physicalAreaWorker.request(key, () => physicalAreaSnapshot(gm, token), query);
        this._physicalAreaLastQuery = { key, query, at: now };
      } else if (!this._physicalRangeBuild) {
        const geometry = navigationGeometry(
          gm,
          furnitureAtFloor(
            gm.placeableMeshPool?.furnitureTargets?.() ?? [],
            job?.segmentStartWorld ?? world
          ),
          {
            bodyHeightFeet: range.bodyHeightFeet,
            bodyRadiusFeet: range.bodyRadiusFeet,
            occupied: query.occupied,
            origin: query.start,
            movementPolicy: query.movementPolicy,
            avoidDeepWater: (query.travelMode ?? 'ground') === 'ground',
            avoidWater: query.travelMode === 'fly',
            blockedCells:
              query.travelMode === 'fly'
                ? unmeasuredMovementCells(
                    gm.campaignWorld?.getMapSnapshot?.(gm.campaignMapId),
                    gm.terrainManager?.placeables
                  )
                : [],
          }
        );
        const currentRange = ['swim', 'burrow'].includes(query.travelMode)
          ? createPhysicalMediumRange(
              createMediumMovementContext(gm, token, query.travelMode, {
                occupied: query.occupied,
                movementPolicy: query.movementPolicy,
              }),
              query.start,
              query.mediumBudget
            )
          : query.travelMode === 'fly'
            ? createPhysicalFlightRange(geometry, query.start, query.allowanceFeet, {
                bodyHeightFeet: range.bodyHeightFeet,
                bodyRadiusFeet: range.bodyRadiusFeet,
                costMultiplier: range.costMultiplier,
              })
            : buildSurfaceRange({
                geometry,
                start: {
                  gridX: Math.floor(query.start.x / 5),
                  gridY: Math.floor(query.start.z / 5),
                  xFeet: query.start.x,
                  zFeet: query.start.z,
                  heightFeet: query.start.y,
                },
                speedFeet: query.allowanceFeet,
                prone: range.prone,
                distanceMetric: 'physical',
                bodyHeightFeet: range.bodyHeightFeet,
                bodyRadiusFeet: range.bodyRadiusFeet,
                isOccupied: range.isOccupied,
                canTraverse: range.canTraverse,
                costMultiplier: range.costMultiplier,
              });
        currentRange.visibleLayers = ['fly', 'swim', 'burrow'].includes(query.travelMode)
          ? null
          : range.visibleLayers;
        this._physicalRangeBuild = {
          range: currentRange,
          builder: createPhysicalMovementArea(currentRange, {
            mapId: token.mapId ?? gm.campaignMapId ?? 'map-main',
            incomingDirection: query.incomingDirection,
          }),
        };
        this._physicalAreaLastQuery = { key, query, at: now };
      }
    }
    const build = this._physicalRangeBuild;
    if (!build) return;
    const deadline = performance.now() + 4;
    for (let count = 0; count < 256 && performance.now() < deadline; count++) {
      const result = build.builder.next();
      if (!result.done) continue;
      range.outlineSegmentsFeet = result.value;
      this._physicalRangeBuild = null;
      this._movementRangeOverlay.update(range, this.gameManager.spatial, null, area.floorOffset);
      area.hasCompleteOutline = true;
      return;
    }
  } catch (error) {
    this._physicalRangeBuild = null;
    this._movementRangeOverlay?.hide();
    GameErrors.gameState(error, {
      component: 'TokenMovement',
      operation: 'physicalRangeOutline',
      tokenId: token.id,
    });
  }
}

// ── Constrained User Requests ────────────────────────────────
function requestMoveToGrid(token, gridX, gridY, { bunk, furnitureId } = {}) {
  const destination = {
    gridX,
    gridY,
    ...(bunk ? { bunk } : {}),
    ...(furnitureId ? { furnitureId } : {}),
  };
  if (!bunk && this._findDestinationBunk(token, destination))
    return this.prepareFurnitureDestination(token, destination).then((selected) =>
      selected ? this._requestPlannedMovement(token, selected) : null
    );
  return this._requestPlannedMovement(token, destination);
}

function requestMoveToSurface(token, surface, { closest = false, bunk, furnitureId } = {}) {
  if (token.swimActive || token.burrowActive)
    return this.requestMoveInMedium(token, {
      ...surface.point,
      y: this.getTokenViewPosition(token).y,
    });
  const destination = {
    surface,
    ...(bunk ? { bunk } : {}),
    ...(furnitureId ? { furnitureId } : {}),
  };
  if (!bunk && !closest && this._findDestinationBunk(token, destination))
    return this.prepareFurnitureDestination(token, destination).then((selected) =>
      selected ? this._requestPlannedMovement(token, selected, { closest }) : null
    );
  return this._requestPlannedMovement(token, destination, { closest });
}

function _queueLocomotionMove(token, destination, options, contextReady = null) {
  if (destination.bunk) {
    destination = { ...destination, bunk: this._resolveBunkDestination(token, destination.bunk) };
    this._reserveBunkDestination(token, destination.bunk);
  } else this._bunkDestinations?.delete(token);
  const pending = this._pendingLocomotionMoves.get(token);
  if (pending && pending.loading === token.__threeMeshPromise) {
    pending.destination = destination;
    pending.options = options;
    return pending.contextReady ? { goal: null, queued: true } : pending.promise;
  }
  const gm = this.gameManager;
  const request = {
    loading: token.__threeMeshPromise,
    mapId: gm.campaignMapId,
    tokenMapId: token.mapId,
    destination,
    options,
    contextReady,
    promise: null,
  };
  this._pendingLocomotionMoves.set(token, request);
  request.promise = Promise.all([request.loading ?? token.__threeMesh, contextReady])
    .then(async ([mesh]) => {
      if (this._pendingLocomotionMoves.get(token) !== request) return null;
      if (
        !gm.placedTokens.includes(token) ||
        gm.campaignMapId !== request.mapId ||
        token.mapId !== request.tokenMapId ||
        token.__threeMeshPromise !== request.loading
      )
        throw new Error('The creature or map changed while its movement was waiting to start');
      const animation = this._tokenAnimationData.get(token);
      if (!mesh || !animation?.actions?.walk || !animation.profile)
        throw new Error('The creature locomotion animations could not be loaded');
      for (;;) {
        const target = [
          this._getManualAnimationState(token)?.furniturePlacement?.target,
          request.destination.connectionId
            ? null
            : this._findDestinationFurniture(token, request.destination),
        ].find((target) => target && !this._areFurnitureTransitionsReady(token, target));
        if (!target) break;
        const metrics = await this._prepareFurniturePose(token, target.kind);
        await this._prepareFurnitureTransitions(token, target.kind, metrics, target);
      }
      if (
        !gm.placedTokens.includes(token) ||
        gm.campaignMapId !== request.mapId ||
        token.mapId !== request.tokenMapId ||
        this._tokenAnimationData.get(token) !== animation
      )
        throw new Error('The creature or map changed while preparing its furniture animation');
      this._pendingLocomotionMoves.delete(token);
      return this._requestPlannedMovement(token, request.destination, request.options);
    })
    .catch((error) => {
      if (this._pendingLocomotionMoves.get(token) !== request) return null;
      this._pendingLocomotionMoves.delete(token);
      GameErrors.input(error, {
        component: 'TokenMovement',
        operation: 'queuedLocomotion',
        tokenId: token.id,
      });
      return null;
    })
    .finally(() => {
      if (!this._pendingLocomotionMoves.has(token) && !this._movementRoutes.has(token))
        this._bunkDestinations?.delete(token);
    });
  return contextReady ? { goal: null, queued: true } : request.promise;
}

function requestConnectionMovement(token, connectionId) {
  if (typeof connectionId !== 'string' || !connectionId)
    throw new Error('Choose a valid staircase connection');
  return this._requestPlannedMovement(token, { connectionId });
}

function _requestPlannedMovement(token, destination, options = {}) {
  const previousJob = this._movementRoutes.get(token);
  try {
    const gm = this.gameManager;
    if (
      destination.frameMapId &&
      destination.frameMapId !== gm.campaignMapId &&
      gm.campaignWorld &&
      destination.surface
    ) {
      const { point, normal } = destination.surface;
      const convert = (value) =>
        gm.campaignWorld.toMapPosition(
          gm.campaignMapId,
          gm.campaignWorld.toCampaignPosition(destination.frameMapId, value)
        );
      const target = convert(point);
      const outward = convert({
        x: point.x + normal.x,
        y: point.y + normal.y,
        z: point.z + normal.z,
      });
      const distance = Math.hypot(outward.x - target.x, outward.y - target.y, outward.z - target.z);
      if (!(distance > 0))
        throw new Error('The saved movement destination has no valid surface normal');
      destination = {
        ...destination,
        frameMapId: gm.campaignMapId,
        surface: {
          ...destination.surface,
          point: target,
          normal: {
            x: (outward.x - target.x) / distance,
            y: (outward.y - target.y) / distance,
            z: (outward.z - target.z) / distance,
          },
        },
      };
    }
    if (destination.flightApproach && !token.flightActive)
      throw new Error('Take flight before approaching an airborne opening');
    if (!this.gameManager.placedTokens.includes(token))
      throw new Error('Movement token is no longer in this session');
    if (this.gameManager.campaignMapFailure) throw this.gameManager.campaignMapFailure;
    if (this.gameManager.campaignViewBusy)
      throw new Error('Wait for the map view to finish changing before moving');
    if (this.gameManager.campaignWorld && token.mapId !== this.gameManager.campaignMapId)
      throw new Error('Focus the creature on its own grid before requesting movement');
    if (this.gameManager.sceneAutosave?.ready === false)
      throw new Error('Wait for the campaign to finish opening before moving');
    const type = (token.type || token.creature?.type || '').toLowerCase();
    if (
      TOKEN_3D_MODELS[type] &&
      token.__threeMeshPromise?.then &&
      !this._tokenAnimationData.has(token)
    )
      return this._queueLocomotionMove(token, destination, options);
    if (this._pendingLocomotionMoves.has(token))
      return this._queueLocomotionMove(token, destination, options);
    const services = this.gameManager.characterServices;
    const furniture = this._getManualAnimationState(token)?.furniturePlacement;
    if (furniture?.transition) {
      const departingFurniture =
        furniture.transition.direction === 'exit' ? furniture.target : options.departingFurniture;
      return furniture.transition.done.then((completed) =>
        completed
          ? this._requestPlannedMovement(token, destination, { ...options, departingFurniture })
          : null
      );
    }
    if (this.isMovementInProgress(token)) {
      const queued = this._queueMovementRedirect(token, destination);
      if (queued) return queued;
      this._logPathing('movement:range-rejected', { reason: 'already-moving', tokenId: token.id });
      return null;
    }
    if (services?.combat?.isActionBusy(token))
      return Promise.resolve(
        services.combat.runWhenReady(token, () =>
          this._requestPlannedMovement(token, destination, options)
        )
      ).catch((error) => {
        GameErrors.gameState(error, {
          component: 'TokenMovement',
          operation: 'queuedMovement',
          tokenId: token.id,
        });
        return null;
      });
    const pendingTurn = gm.sceneAutosave?.flushCombatTurn?.();
    if (pendingTurn) return this._queueLocomotionMove(token, destination, options, pendingTurn);
    if (destination.dropHold) return this.requestSurfaceDrop(token, destination.surface);
    if (destination.connectionId)
      return travelCampaignConnection(this.gameManager, token, destination.connectionId, {
        allowanceFeet: options.allowance,
      }).catch((error) => {
        GameErrors.input(error, {
          component: 'TokenMovement',
          operation: 'physicalStairMovement',
          tokenId: token.id,
        });
        return null;
      });
    const animationData = this._tokenAnimationData.get(token);
    if (destination.bunk)
      destination = { ...destination, bunk: this._resolveBunkDestination(token, destination.bunk) };
    const furnitureTarget = this._findDestinationFurniture(token, destination);
    const currentFurniture = this._getManualAnimationState(token)?.furniturePlacement?.target;
    if (
      animationData &&
      [furnitureTarget, currentFurniture].some(
        (target) => target && !this._areFurnitureTransitionsReady(token, target)
      )
    )
      return this._queueLocomotionMove(token, destination, options);
    if (currentFurniture && movementMetricFor(this.gameManager, token) === 'physical') {
      const gm = this.gameManager;
      const point =
        destination.surface?.point ??
        destination.bunk?.world ??
        gm.spatial.gridToWorld(
          destination.gridX + 0.5,
          destination.gridY + 0.5,
          gm.getTerrainHeight(destination.gridX, destination.gridY)
        );
      if (!['x', 'y', 'z'].every((axis) => Number.isFinite(point[axis])))
        throw new Error('Choose a valid supported destination before leaving furniture');
      const placement = this.getStablePlacement(token);
      const mapId = token.mapId;
      return this.leaveFurniture(token, { destination: point })
        .then(async (completed) => {
          if (!completed) return null;
          const result = await this._requestPlannedMovement(token, destination, {
            ...options,
            departingFurniture: currentFurniture,
          });
          if (
            !result &&
            token.mapId === mapId &&
            gm.placedTokens.includes(token) &&
            !this.isMovementInProgress(token)
          )
            await this.restoreStablePlacement(token, placement);
          return result;
        })
        .catch((error) => {
          GameErrors.input(error, {
            component: 'FurnitureMovement',
            operation: 'leaveBeforePhysicalMove',
            tokenId: token.id,
          });
          return null;
        });
    }
    if (animationData) {
      animationData.furnitureSyncKey = null;
      animationData.furnitureRestore = false;
      animationData.furnitureSuppressedAt = null;
      animationData.pendingFurniturePose = null;
      animationData.furnitureArrival = null;
    }
    this.recordStablePlacement?.(token);
    if (
      this.gameManager.campaignWorld &&
      destination.surface &&
      (token.openingHold ||
        token.surfaceHold ||
        destination.surfaceClimb ||
        (!token.flightActive &&
          this.gameManager.terrainEngine?.geometry.hasVolumes &&
          Math.abs(destination.surface.normal?.y) < 0.45))
    ) {
      if (this._getManualAnimationState(token)?.furniturePlacement)
        return this.leaveFurniture(token).then((completed) =>
          completed ? this._requestPlannedMovement(token, destination, options) : null
        );
      return this._requestSurfaceClimb(token, destination, options);
    }
    const range = this.getTokenMovementRange(
      token,
      options.allowance,
      options.roundingOffsetFeet,
      destination.bunk,
      { arrivingFurniture: furnitureTarget, departingFurniture: options.departingFurniture }
    );
    if (!range) {
      this._logPathing('movement:range-rejected', {
        reason: 'turn-unavailable',
        tokenId: token.id,
      });
      return null;
    }
    if (
      options.closest &&
      range.distanceMetric !== 'physical' &&
      !destination.flightApproach &&
      !destination.bunk
    )
      destination = this._closestMovementDestination(token, destination, range);
    if (token.flightActive) return this._requestFlyingMovement(token, destination, range, options);
    if (range.layered) return this._requestSurfaceMovement(token, destination, range);
    let route;
    let wallTarget = null;
    if (destination.surface) {
      const { point, normal } = destination.surface;
      if (
        !point ||
        !normal ||
        ![point.x, point.y, point.z, normal.x, normal.y, normal.z].every(Number.isFinite) ||
        Math.abs(normal.y) >= 0.45
      )
        throw new Error('Wall movement requires a valid vertical terrain-face intersection');
      const spatial = this.gameManager.spatial;
      const dx = Math.round(normal.x);
      const dy = Math.round(normal.z);
      if (Math.abs(dx) + Math.abs(dy) !== 1)
        throw new Error('Wall movement requires an axis-aligned terrain face');
      const inset = spatial.tileWorldSize * 1e-4;
      const high = spatial.worldToGrid(point.x - dx * inset, point.z - dy * inset);
      const faceId = `${high.gridX + dx},${high.gridY + dy}>${high.gridX},${high.gridY}`;
      wallTarget = getWallMovementTarget(range, faceId, point.y / spatial.elevationUnit);
      if (wallTarget?.exit) {
        const cell = wallTarget.face[wallTarget.exit];
        route = getMovementRoute(range, cell.gridX, cell.gridY);
        wallTarget = null;
      } else if (wallTarget) {
        const entry = range.tiles.get(wallTarget.entryKey);
        route =
          wallTarget.entryKey === range.startKey
            ? []
            : getMovementRoute(range, entry.gridX, entry.gridY);
      }
    } else {
      route = range && getMovementRoute(range, destination.gridX, destination.gridY);
    }
    if (!route) {
      this._logPathing('movement:range-rejected', {
        reason: 'out-of-range',
        tokenId: token.id,
        destination,
      });
      return null;
    }
    const combat = this.gameManager.characterServices?.combat;
    const settings = { ...getTokenMovementSettings(token), speed: range.speed };
    if (range.prone) settings.mode = 'run';
    const world = this._resolveTokenWorldPosition(token);
    this._reserveBunkDestination(token, destination.bunk);
    const furnitureTransfer = !route.length && this._isFurnitureTransfer(token, destination);
    if (
      !route.length &&
      !furnitureTransfer &&
      (!wallTarget ||
        (Math.abs(wallTarget.height * this.gameManager.spatial.elevationUnit - world.y) < 1e-8 &&
          (!wallTarget.ledgeHang ||
            this._movementStates.get(token)?.wallMotion?.clip === 'ledgeHang')))
    ) {
      this._commitFurnitureArrival(token, { bunkDestination: destination.bunk });
      this.recordStablePlacement?.(token);
      return { goal: null, cost: 0, distance: 0, speedMode: settings.mode };
    }
    const points = compressRoute(range.start, route);
    if (furnitureTransfer) points.push({ ...range.start, cost: 0 });
    if (wallTarget) points.push(wallTarget);
    const cost = wallTarget?.cost ?? route.at(-1)?.cost ?? 0;
    const job = {
      token,
      points,
      index: 0,
      current: null,
      settings,
      range,
      spent: 0,
      plannedCost: cost,
      combat,
      bunkDestination: destination.bunk,
      combatMove: null,
      furnitureTransfer: Boolean(furnitureTransfer),
    };
    this._attachFurnitureApproach(token, destination, job);
    job.combatMove = combat?.active ? combat.beginMovement(token, cost) : null;
    this._movementRoutes.set(token, job);
    if (this._getManualAnimationState(token)?.furniturePlacement)
      return this._leaveFurnitureForMovement(token, job, () => {
        const result = this._beginPlannedMovementSegment(token, job);
        this.refreshMovementRange();
        return { ...result, cost, distance: cost };
      });
    const result = this._beginPlannedMovementSegment(token, job);
    this.refreshMovementRange();
    return { ...result, cost, distance: cost };
  } catch (error) {
    const state = this._movementStates.get(token);
    const hadRoute = this._movementRoutes.has(token);
    if (!previousJob || this._movementRoutes.get(token) !== previousJob) {
      this._finishPlannedMovement(token);
      if (hadRoute && state?.wallMotion && !state.wallMotion.holding)
        this._cancelWallMovement(state);
    }
    GameErrors.input(error, {
      component: 'TokenMovement',
      operation: 'requestMove',
      tokenId: token?.id,
    });
    return null;
  }
}

function _beginPlannedMovementSegment(token, job) {
  let cell = job.points[job.index++];
  job.current = cell;
  job.segmentStartWorld = { ...this._resolveTokenWorldPosition(token) };
  job.segmentCharged = false;
  job.segmentCost = 0;
  job.currentWall = null;
  if (cell.vault && job.settings.mode !== 'run') {
    const landing = { ...cell };
    delete landing.vault;
    const obstacle = { ...cell.vault };
    const index = job.index - 1;
    job.points.splice(index, 1, obstacle, landing);
    job.index = index;
    return this._beginPlannedMovementSegment(token, job);
  }
  if (cell.vault) {
    const spatial = this.gameManager.spatial;
    job.segmentCost =
      2 * FEET_PER_GRID_SQUARE +
      cell.vault.rise * job.range.verticalCostPerLevel +
      difficultTerrainCellCost(
        job.range.movementTerrain,
        cell,
        (cell.height * spatial.elevationUnit * FEET_PER_GRID_SQUARE) / spatial.tileWorldSize
      );
    return this._startShortTraversal(token, cell, 'vault');
  }
  if (cell.kind === 'wall' || cell.wallExit) {
    return this._startWallMovement(token, cell.face || cell.wall, cell);
  }
  const world = this._resolveTokenWorldPosition(token);
  const from = this._mapWorldToGrid(world);
  const elevationUnit = this.gameManager.spatial.elevationUnit;
  const fromHeight =
    elevationUnit > 0
      ? world.y / elevationUnit
      : this._getTerrainHeight(from?.gridX ?? token.gridX, from?.gridY ?? token.gridY);
  const steps = Math.max(
    Math.abs(cell.gridX - (from?.gridX ?? token.gridX)),
    Math.abs(cell.gridY - (from?.gridY ?? token.gridY))
  );
  const stepCost = FEET_PER_GRID_SQUARE * (job.range.prone ? 2 : 1);
  const affordableSteps = Math.floor((job.settings.speed - job.spent + 1e-9) / stepCost);
  if (!job.furnitureTransfer && affordableSteps < steps) {
    if (affordableSteps <= 0) return this._stopPlannedMovement(token);
    cell = {
      ...cell,
      gridX: from.gridX + Math.sign(cell.gridX - from.gridX) * affordableSteps,
      gridY: from.gridY + Math.sign(cell.gridY - from.gridY) * affordableSteps,
    };
    job.current = cell;
    job.points = [cell];
    job.index = 1;
  }
  job.segmentCost = Math.min(cell.cost - job.spent, job.settings.speed - job.spent);
  if (
    from &&
    Math.abs(from.gridX - cell.gridX) + Math.abs(from.gridY - cell.gridY) === 1 &&
    Math.abs(cell.height - fromHeight) > this._getWallClimbThreshold() + 1e-9
  ) {
    const low = cell.height > fromHeight ? from : cell;
    const high = cell.height > fromHeight ? cell : from;
    const face = job.range.walls.get(`${low.gridX},${low.gridY}>${high.gridX},${high.gridY}`);
    if (!face) throw new Error('The approved climbing route has no terrain wall');
    job.currentWall = face;
    const heightFeet =
      (Math.abs(cell.height - fromHeight) * elevationUnit * FEET_PER_GRID_SQUARE) /
      this.gameManager.spatial.tileWorldSize;
    const data = this._tokenAnimationData.get(token);
    const shortClimbFeet = data
      ? (this._resolveClimbMantleHeight(data, elevationUnit) * FEET_PER_GRID_SQUARE) /
        this.gameManager.spatial.tileWorldSize
      : 0;
    const shortLimit =
      cell.height > fromHeight || job.settings.mode === 'walk'
        ? Math.max(MAX_LOW_LEDGE_HEIGHT_FEET, shortClimbFeet)
        : MAX_LOW_LEDGE_HEIGHT_FEET;
    if (!job.range.prone && data?.traversal && heightFeet <= shortLimit + 1e-8) {
      const spatial = this.gameManager.spatial;
      job.segmentCost =
        FEET_PER_GRID_SQUARE +
        (cell.height > fromHeight || job.settings.mode === 'walk' ? 2 * heightFeet : 0) +
        difficultTerrainCellCost(
          job.range.movementTerrain,
          cell,
          (cell.height * spatial.elevationUnit * FEET_PER_GRID_SQUARE) / spatial.tileWorldSize
        );
      return this._startShortTraversal(
        token,
        cell,
        cell.height > fromHeight
          ? 'climb-low'
          : job.settings.mode === 'run'
            ? 'hop-down'
            : 'lower-low'
      );
    }
    if (cell.height > fromHeight || job.settings.mode === 'walk')
      return this._startWallMovement(token, face, cell);
  }
  const result = this.navigateToGrid(token, cell.gridX, cell.gridY, {
    __preferredSpeedMode: job.settings.mode,
    movementType: job.settings.type,
    ...(cell.world ? { __targetWorld: cell.world } : {}),
  });
  if (!result?.goal) throw new Error('The reachable movement route could not be started');
  this.publishPlannedSharedMovement?.(token, result.goal);
  return result;
}

function _hasReachedPlannedMovementGoal(token, job) {
  const world = this._resolveTokenWorldPosition(token);
  const goal =
    job.current.world ||
    this.gameManager.spatial.gridToWorld(
      job.current.gridX + 0.5,
      job.current.gridY + 0.5,
      job.current.height
    );
  return Math.hypot(world.x - goal.x, world.y - goal.y, world.z - goal.z) <= 1e-4;
}

function _extendPlannedLandingGoal(state) {
  const job = this._movementRoutes.get(state.token);
  const step = state.activeStep;
  if (!job || job.redirect || !state.pathActive || !state.pathGoal || !step) return false;
  const original = job.current;
  if (!original || original.kind === 'wall' || original.wallExit || original.vault) return false;
  const directionX = Math.sign(step.targetWorld.x - step.startWorld.x);
  const directionY = Math.sign(step.targetWorld.z - step.startWorld.z);
  if (!directionX && !directionY) return false;
  let extended = false;
  while (job.index < job.points.length) {
    const current = job.current;
    const next = job.points[job.index];
    if (
      next.kind === 'wall' ||
      next.wallExit ||
      next.vault ||
      next.height !== current.height ||
      Math.sign(next.gridX - current.gridX) !== directionX ||
      Math.sign(next.gridY - current.gridY) !== directionY
    )
      break;
    const steps = Math.max(
      Math.abs(next.gridX - current.gridX),
      Math.abs(next.gridY - current.gridY)
    );
    const cost = job.range.movementTerrain?.active
      ? next.cost - current.cost
      : steps * FEET_PER_GRID_SQUARE * (job.range.prone ? 2 : 1);
    if (job.spent + job.segmentCost + cost > job.settings.speed + 1e-9) break;
    job.current = next;
    job.index++;
    job.segmentCost += cost;
    extended = true;
  }
  if (!extended) return false;
  const target = job.current;
  const world =
    target.world ||
    this.gameManager.spatial.gridToWorld(target.gridX + 0.5, target.gridY + 0.5, target.height);
  for (const goal of [
    state.pathGoal,
    state.lastRequestedGoal,
    state.climbContinuationGoal,
    state.__resumeProbe?.goal,
  ]) {
    if (goal?.gridX !== original.gridX || goal?.gridY !== original.gridY) continue;
    goal.gridX = target.gridX;
    goal.gridY = target.gridY;
    if (goal.world) goal.world = { ...world };
  }
  return true;
}

function _advancePlannedMovement(state) {
  const job = this._movementRoutes.get(state.token);
  if (!job || !this._hasReachedPlannedMovementGoal(state.token, job)) return false;
  this._commitPlannedMovementCost(job);
  if (this._applyMovementRedirect(state.token)) return true;
  if (job.index < job.points.length) {
    this._beginPlannedMovementSegment(state.token, job);
    return true;
  }
  this._finishPlannedMovement(state.token);
  this._movementRangeDirty = true;
  return false;
}

function _updatePlannedMovements() {
  this._resumeLandingMovementRedirects();
  const gm = this.gameManager;
  const spatialKey = [
    gm.cols,
    gm.rows,
    gm.spatial?.tileWorldSize,
    gm.spatial?.elevationUnit,
    gm.campaignMapId,
    gm.campaignWorld?.mapRevision,
  ].join(':');
  const scene = gm.threeSceneManager?.scene;
  if (
    this._movementRangeSpatialKey !== spatialKey ||
    this._movementRangeScene !== scene ||
    this._movementRangeWorld !== gm.campaignWorld
  ) {
    this._movementRangeSpatialKey = spatialKey;
    this._movementRangeScene = scene;
    this._movementRangeWorld = gm.campaignWorld;
    this._movementRangeDirty = true;
  }
  for (const [token, job] of this._movementRoutes) {
    if (job.redirectReady) {
      this._applyMovementRedirect(token);
      continue;
    }
    if (job.flight || job.physicalClimb || job.exitingFurniture || job.medium) continue;
    if (job.layered) {
      this._completeSurfaceFall(token, job);
      continue;
    }
    const cellKey = `${token.gridX},${token.gridY}`;
    if (job.cellKey !== cellKey) {
      job.cellKey = cellKey;
      this._movementRangeDirty = true;
    }
    const state = this._movementStates.get(token);
    if (state && ((state.phase !== 'idle' && state.phase !== 'climb-hold') || state.pathActive))
      continue;
    try {
      if (!this._hasReachedPlannedMovementGoal(token, job)) {
        throw new Error('Movement stopped before reaching its approved route waypoint');
      }
      this._commitPlannedMovementCost(job);
      if (this._applyMovementRedirect(token)) continue;
      if (job.index < job.points.length) this._beginPlannedMovementSegment(token, job);
      else {
        this._finishPlannedMovement(token);
        if (state?.phase !== 'climb-hold')
          this._resetMovementState(state || this._ensureMovementState(token));
        this._movementRangeDirty = true;
      }
    } catch (error) {
      this._finishPlannedMovement(token, true);
      this._movementRangeDirty = true;
      GameErrors.gameState(error, {
        component: 'TokenMovement',
        operation: 'advanceRoute',
        tokenId: token.id,
      });
    }
  }
  if (this._movementRangeDirty) {
    this.resyncHeights();
    this.refreshMovementRange();
  }
  updatePhysicalMovementArea.call(this);
}

function _isPlannedLandingPositionAllowed(state, world) {
  const job = this._movementRoutes.get(state.token);
  if (!job) return true;
  const start = state.activeStep.targetWorld;
  const goal =
    job.current.world ||
    this.gameManager.spatial.gridToWorld(
      job.current.gridX + 0.5,
      job.current.gridY + 0.5,
      job.current.height
    );
  const dx = goal.x - start.x;
  const dz = goal.z - start.z;
  const length = Math.hypot(dx, dz);
  if (length < 1e-5) return Math.hypot(world.x - goal.x, world.z - goal.z) < 1e-4;
  const along = ((world.x - start.x) * dx + (world.z - start.z) * dz) / length;
  const across = Math.abs((world.x - start.x) * dz - (world.z - start.z) * dx) / length;
  return (
    along >= -1e-4 &&
    along <= length + 1e-4 &&
    across <= this.gameManager.spatial.tileWorldSize * 0.1
  );
}

function disposeMovementRange() {
  this._bunkDestinations?.clear();
  this._pendingLocomotionMoves?.clear();
  this._landingMovementRedirects?.clear();
  this._movementRangeOverlay?.dispose();
  this._movementRangeOverlay = null;
  this._physicalRangeBuild = null;
  this._physicalAreaState = null;
  this._physicalAreaLastQuery = null;
  this._physicalAreaGeometry = null;
  this._physicalAreaWorker?.dispose();
  this._physicalAreaWorker = null;
  this._movementRange = null;
  for (const token of this._movementRoutes.keys()) this._finishPlannedMovement(token, true);
  this._movementRangeSpatialKey = null;
  this._movementRangeScene = null;
  this._movementRangeWorld = null;
  this._movementRangeDirty = true;
}

function _commitPlannedMovementCost(job) {
  if (job.segmentCharged) return;
  if (job.layered) {
    if (!Number.isFinite(job.current.rawCost))
      throw new Error('Surface movement has no measured checkpoint cost');
    job.rawSpent = job.current.rawCost;
  }
  job.spent = (job.spent || 0) + (job.segmentCost || 0);
  job.segmentCharged = true;
  if (job.spent > job.settings.speed + 1e-7)
    throw new Error('Movement exceeded its original distance allowance');
}

function _getFallMovementCost(job) {
  if (job.segmentCharged) return job.spent;
  if (job.current.wallExit || job.current.kind === 'wall') return job.spent + job.segmentCost;
  const start = this._mapWorldToGrid(job.segmentStartWorld);
  if (!start) throw new Error('A completed fall has no valid movement origin');
  const steps = Math.max(
    Math.abs(job.token.gridX - start.gridX),
    Math.abs(job.token.gridY - start.gridY)
  );
  const spatial = this.gameManager.spatial;
  const difficult =
    steps > 0 && job.range.movementTerrain?.active
      ? difficultTerrainCellCost(
          job.range.movementTerrain,
          job.token,
          (this._getTerrainHeight(job.token.gridX, job.token.gridY) *
            spatial.elevationUnit *
            FEET_PER_GRID_SQUARE) /
            spatial.tileWorldSize
        )
      : 0;
  return (
    job.spent +
    Math.min(job.segmentCost, steps * FEET_PER_GRID_SQUARE * (job.range.prone ? 2 : 1) + difficult)
  );
}

function _finishPlannedMovement(token, interrupted = false, { recordPlacement = true } = {}) {
  const job = this._movementRoutes.get(token);
  this._movementRoutes.delete(token);
  if (job?.combatMove) {
    const ticket = job.combatMove;
    job.combatMove = null;
    const cost = interrupted
      ? Math.min(ticket.allowance, Math.max(job.spent, job.plannedCost))
      : job.spent;
    job.combat.finishMovement(ticket, cost);
  }
  try {
    this._commitFurnitureArrival(token, job, interrupted);
    if (job && !interrupted && recordPlacement) this.recordStablePlacement?.(token);
  } finally {
    if (job) this.publishSharedMovementFinish?.(token);
    if (job && !job.continuing && !job.combat?.active && token.characterSheetId)
      job.combat?.completeFreeMovement(token);
  }
}

function _stopPlannedMovement(token) {
  if (this._movementRoutes.get(token)?.medium) return this.stopMediumMovement(token);
  this._finishPlannedMovement(token);
  const state = this._movementStates.get(token);
  if (state && state.phase !== 'climb-hold') this._resetMovementState(state);
  this._movementRangeDirty = true;
  return { goal: null };
}

// ── Route Compression & Installation ─────────────────────────
function compressRoute(start, route) {
  const points = [];
  let previous = start;
  for (let i = 0; i < route.length; i++) {
    const cell = route[i];
    const next = route[i + 1];
    const directionChanged =
      next &&
      (Math.sign(cell.gridX - previous.gridX) !== Math.sign(next.gridX - cell.gridX) ||
        Math.sign(cell.gridY - previous.gridY) !== Math.sign(next.gridY - cell.gridY));
    if (
      !next ||
      cell.vault ||
      next.vault ||
      cell.wallExit ||
      next.wallExit ||
      directionChanged ||
      previous.height !== cell.height ||
      next.height !== cell.height
    ) {
      points.push({ ...cell });
    }
    previous = cell;
  }
  return points;
}

export function installMovementRangeMethods(prototype) {
  prototype.applyMovementStyle = applyMovementStyle;
  prototype.isMovementInProgress = isMovementInProgress;
  prototype.getTokenMovementRange = getTokenMovementRange;
  prototype.refreshMovementRange = refreshMovementRange;
  prototype.requestMoveToGrid = requestMoveToGrid;
  prototype.requestMoveToSurface = requestMoveToSurface;
  prototype.requestConnectionMovement = requestConnectionMovement;
  prototype._queueLocomotionMove = _queueLocomotionMove;
  prototype._requestPlannedMovement = _requestPlannedMovement;
  prototype._getWallClimbThreshold = _getWallClimbThreshold;
  prototype._getWallRestHeight = _getWallRestHeight;
  prototype._commitPlannedMovementCost = _commitPlannedMovementCost;
  prototype._getFallMovementCost = _getFallMovementCost;
  prototype._finishPlannedMovement = _finishPlannedMovement;
  prototype._stopPlannedMovement = _stopPlannedMovement;
  prototype._beginPlannedMovementSegment = _beginPlannedMovementSegment;
  prototype._hasReachedPlannedMovementGoal = _hasReachedPlannedMovementGoal;
  prototype._extendPlannedLandingGoal = _extendPlannedLandingGoal;
  prototype._advancePlannedMovement = _advancePlannedMovement;
  prototype._updatePlannedMovements = _updatePlannedMovements;
  prototype._isPlannedLandingPositionAllowed = _isPlannedLandingPositionAllowed;
  prototype.disposeMovementRange = disposeMovementRange;
}
