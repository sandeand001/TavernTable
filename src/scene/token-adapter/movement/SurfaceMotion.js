import {
  facingAngleFromDirection,
  getTokenConditions,
  getTokenMovementSettings,
} from '../../../entities/creatures/TokenMovement.js';
import {
  buildSurfaceRange,
  getSurfaceRoute,
  isFloorSurface,
  SURFACE_BODY_RADIUS_FEET,
} from '../../../terrain/SurfaceNavigation.js';
import { FEET_PER_GRID_SQUARE, MAX_STEP_HEIGHT_FEET } from '../../../config/TokenMovementConfig.js';
import {
  boundsIntersectSolid,
  sweptBodyCell,
  cellIntersectsSolid,
} from '../../../terrain/ConvexGeometry.js';
import { campaignLandingForSupport } from '../SavedPlacements.js';
import { FootprintIndex } from '../../../terrain/FootprintIndex.js';
import { createWalkingSegment, sampleWalkingSegment } from './WalkingPath.js';
import { sameBunkBed } from '../../../entities/creatures/BunkOccupancy.js';
import {
  furnitureAtFloor,
  furnitureTraversal,
} from '../../../entities/creatures/FurnitureNavigation.js';

export function navigationGeometry(gm, departingFurniture = null) {
  const world = gm.campaignWorld;
  const mapId = gm.campaignMapId;
  const unit = gm.spatial.tileWorldSize / 5;
  const activeCover = () => {
    const bounds =
      world?.getMapSnapshot?.(mapId)?.terrain.coverBounds ??
      gm.placeableMeshPool?.targetingCoverBounds?.() ??
      [];
    const departingBounds = departingFurniture?.bounds;
    const departureIndex = departingBounds
      ? bounds.findIndex((bound) =>
          ['min', 'max'].every((side) =>
            ['x', 'y', 'z'].every(
              (axis) => Math.abs(bound[side][axis] - departingBounds[side][axis]) < 1e-4
            )
          )
        )
      : -1;
    return new FootprintIndex(
      bounds
        .filter((_bound, index) => index !== departureIndex)
        .map(({ min, max }) => ({
          min: { x: min.x / unit, y: min.y / unit, z: min.z / unit },
          max: { x: max.x / unit, y: max.y / unit, z: max.z / unit },
        }))
    );
  };
  let cover = activeCover();
  let pool = gm.placeableMeshPool;
  let poolRevision = pool?._revision;
  let foreign = new FootprintIndex(world ? world.getObstacles({ mapId, excludeMapId: mapId }) : []);
  let worldRevision = world?.mapRevision;
  let activeGeometry = gm.terrainEngine.geometry;
  let activeRevision = activeGeometry.revision;
  const foreignGeometries = () =>
    world
      ? world
          .listLocationMaps(mapId)
          .filter(({ id }) => id !== mapId)
          .map(({ id }) => {
            const geometry = world.getMapGeometry(id);
            return { geometry, revision: geometry.revision };
          })
      : [];
  let sources = foreignGeometries();
  const supports = new Map();
  const refresh = () => {
    if (gm.campaignWorld !== world || gm.campaignMapId !== mapId)
      throw new Error('The active map changed before movement could finish');
    const geometry = gm.terrainEngine.geometry;
    if (
      geometry === activeGeometry &&
      geometry.revision === activeRevision &&
      world?.mapRevision === worldRevision &&
      gm.placeableMeshPool === pool &&
      gm.placeableMeshPool?._revision === poolRevision &&
      sources.every(({ geometry: source, revision }) => source.revision === revision)
    )
      return;
    foreign = new FootprintIndex(world ? world.getObstacles({ mapId, excludeMapId: mapId }) : []);
    cover = activeCover();
    pool = gm.placeableMeshPool;
    poolRevision = pool?._revision;
    worldRevision = world?.mapRevision;
    activeGeometry = geometry;
    activeRevision = geometry.revision;
    sources = foreignGeometries();
    supports.clear();
  };
  const local = (point) => ({ x: point.x * unit, y: point.y * unit, z: point.z * unit });
  const obstaclesClear = (bounds) => {
    if (cover.inBounds(bounds).some((obstacle) => boundsIntersectSolid(bounds, obstacle, 1e-6)))
      return false;
    if (!world) return true;
    const body = world.toCampaignBounds(mapId, { min: local(bounds.min), max: local(bounds.max) });
    return !foreign.inBounds(body).some((obstacle) => boundsIntersectSolid(body, obstacle, 1e-6));
  };
  const sweptObstaclesClear = (start, end, radius, bottom, top) => {
    const localBody = sweptBodyCell(start, end, radius, bottom + 1e-6, top - 1e-6);
    if (
      cover.inBounds(localBody.bounds).some((obstacle) => cellIntersectsSolid(localBody, obstacle))
    )
      return false;
    if (!world) return true;
    const a = world.toCampaignPosition(mapId, local({ ...start, y: bottom }));
    const b = world.toCampaignPosition(mapId, local({ ...end, y: top }));
    const body = sweptBodyCell(a, b, radius, a.y + 1e-6, b.y - 1e-6);
    return !foreign.inBounds(body.bounds).some((obstacle) => cellIntersectsSolid(body, obstacle));
  };
  return {
    get widthFeet() {
      return gm.terrainEngine.geometry.widthFeet;
    },
    get depthFeet() {
      return gm.terrainEngine.geometry.depthFeet;
    },
    get hasCurves() {
      refresh();
      return gm.terrainEngine.geometry.hasCurves;
    },
    getPartition() {
      refresh();
      return gm.terrainEngine.geometry.getPartition();
    },
    isCurvedSupport(id) {
      refresh();
      return gm.terrainEngine.geometry.isCurvedSupport(id);
    },
    getNavigationPoints() {
      refresh();
      const points = [
        ...gm.terrainEngine.geometry.getNavigationPoints(),
        ...(world?.getPlannedStairNavigationPoints?.(mapId) || []),
      ];
      const seen = new Set(points.map((point) => `${point.x}:${point.y}:${point.z}`));
      const radius = SURFACE_BODY_RADIUS_FEET;
      const geometry = gm.terrainEngine.geometry;
      for (const bounds of cover.inBounds({
        min: { x: 0, z: 0 },
        max: { x: geometry.widthFeet, z: geometry.depthFeet },
      })) {
        const corners = [
          [bounds.min.x - radius, bounds.min.z - radius],
          [bounds.max.x + radius, bounds.min.z - radius],
          [bounds.max.x + radius, bounds.max.z + radius],
          [bounds.min.x - radius, bounds.max.z + radius],
        ];
        for (let edge = 0; edge < corners.length; edge++) {
          const a = corners[edge],
            b = corners[(edge + 1) % corners.length];
          const divisions = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 5));
          for (let i = 0; i < divisions; i++) {
            const x = a[0] + ((b[0] - a[0]) * i) / divisions;
            const z = a[1] + ((b[1] - a[1]) * i) / divisions;
            if (
              x < radius ||
              z < radius ||
              x > geometry.widthFeet - radius ||
              z > geometry.depthFeet - radius
            )
              continue;
            const support = geometry.findSupport(x, z, {
              belowFeet: bounds.min.y + MAX_STEP_HEIGHT_FEET,
              clearanceFeet: 0,
            });
            if (
              !support ||
              bounds.min.y >= support.heightFeet + 5 ||
              bounds.max.y <= support.heightFeet
            )
              continue;
            const key = `${x}:${support.heightFeet}:${z}`;
            if (
              seen.has(key) ||
              !obstaclesClear({
                min: { x: x - radius, y: support.heightFeet + 1e-6, z: z - radius },
                max: { x: x + radius, y: support.heightFeet + 5 - 1e-6, z: z + radius },
              })
            )
              continue;
            seen.add(key);
            points.push({ x, y: support.heightFeet, z, clearance: true });
          }
        }
      }
      return points;
    },
    isGroundSpaceClear(bounds, belowFeet) {
      refresh();
      return (
        gm.terrainEngine.geometry.isGroundSpaceClear(bounds, belowFeet) && obstaclesClear(bounds)
      );
    },
    findSupport(x, z, options) {
      refresh();
      const map = world?.getMapSnapshot?.(mapId);
      if (
        map?.grid.exteriorWalls === true &&
        !map.grid.interiorMask[Math.floor(z / 5)]?.[Math.floor(x / 5)]
      )
        return null;
      const key = `${x}:${z}:${options.belowFeet}:${options.clearanceFeet ?? 0}:${options.surfaceId ?? ''}`;
      if (supports.has(key)) return supports.get(key);
      let support = gm.terrainEngine.geometry.findSupport(x, z, options);
      const point =
        world && Number.isFinite(options.belowFeet)
          ? world.toCampaignPosition(mapId, {
              x: x * unit,
              y: options.belowFeet * unit,
              z: z * unit,
            })
          : null;
      const higherForeign =
        point &&
        (!support ||
          foreign
            .atPoint(point.x, point.z)
            .some(
              (obstacle) =>
                obstacle.min.x <= point.x + 1e-6 &&
                obstacle.max.x >= point.x - 1e-6 &&
                obstacle.min.z <= point.z + 1e-6 &&
                obstacle.max.z >= point.z - 1e-6 &&
                obstacle.min.y <= point.y + 1e-6 &&
                obstacle.max.y > point.y - options.belowFeet + support.heightFeet + 1e-6
            ));
      const physical =
        point && higherForeign
          ? world.findSupportBelow(point, { mapId, geometry: gm.terrainEngine.geometry })
          : null;
      if (!support && physical) {
        const local = world.toMapPosition(mapId, physical.positionFeet);
        support = {
          id: physical.surfaceId || 'terrain',
          heightFeet: local.y / unit,
          layerId: 'ground',
          requiresTransfer: physical.mapId !== mapId,
        };
      }
      if (support && options.surfaceId != null && support.id !== options.surfaceId) support = null;
      if (
        support &&
        physical &&
        world.toMapPosition(mapId, physical.positionFeet).y / unit > support.heightFeet + 1e-6
      )
        support = null;
      supports.set(key, support);
      return support;
    },
    isSpaceClear(bounds) {
      refresh();
      return gm.terrainEngine.geometry.isSpaceClear(bounds) && obstaclesClear(bounds);
    },
    isSweptSpaceClear(start, end, radius, bottom, top) {
      refresh();
      return (
        gm.terrainEngine.geometry.isSweptSpaceClear(start, end, radius, bottom, top) &&
        sweptObstaclesClear(start, end, radius, bottom, top)
      );
    },
    isSweptGroundSpaceClear(start, end, radius, bottom, top, belowFeet) {
      refresh();
      const clearance = gm.terrainEngine.geometry.getSweptGroundClearance(
        start,
        end,
        radius,
        bottom,
        top,
        belowFeet
      );
      return (
        clearance !== null &&
        sweptObstaclesClear(start, end, radius, clearance.bottom, clearance.top)
      );
    },
  };
}

export function prepareSurfacePoint(cell, spatial) {
  const unit = spatial.tileWorldSize / FEET_PER_GRID_SQUARE;
  cell.world = {
    x: (cell.xFeet ?? (cell.gridX + 0.5) * 5) * unit,
    y: cell.heightFeet * unit,
    z: (cell.zFeet ?? (cell.gridY + 0.5) * 5) * unit,
  };
  cell.height = spatial.elevationUnit > 0 ? cell.world.y / spatial.elevationUnit : 0;
}

function getTokenSurfaceRange(token, allowance = null, roundingOffsetFeet = 0, bunk = null) {
  const gm = this.gameManager;
  const publicAllowance = gm.playerInput?.movementAllowance(token);
  if (gm.playerInput && publicAllowance === null) return null;
  const world = this._resolveTokenWorldPosition(token);
  const feetPerWorld = 5 / gm.spatial.tileWorldSize;
  gm.terrainEngine.configureGeometryScale(gm.spatial.elevationUnit * feetPerWorld);
  const combat = gm.characterServices?.combat;
  const settings = getTokenMovementSettings(token);
  const available = gm.playerInput
    ? publicAllowance
    : combat?.active
      ? combat.movementAllowance(token)
      : combat && token.characterSheetId
        ? combat.freeMovementAllowance(token)
        : settings.speed;
  if (roundingOffsetFeet > 0) {
    if (available === 0 && settings.speed === 0) return null;
    if (combat && token.characterSheetId) {
      const character = combat.movementCharacter(token, combat.library.get(token.characterSheetId));
      if (combat.library.rules.movementImpaired(character)) return null;
    }
  }
  const occupied = (gm.placedTokens || [])
    .filter(
      (other) =>
        other !== token &&
        !(sameBunkBed(other.bunk, bunk) && other.bunk.level !== bunk.level) &&
        (!gm.campaignWorld || gm.campaignWorld.sharesLocation(other.mapId, gm.campaignMapId))
    )
    .map((other) => {
      const position = this.getTokenViewPosition(other);
      const remote = gm.campaignWorld && other.mapId !== gm.campaignMapId;
      return {
        gridX: remote ? Math.floor(position.x / gm.spatial.tileWorldSize) : other.gridX,
        gridY: remote ? Math.floor(position.z / gm.spatial.tileWorldSize) : other.gridY,
        heightFeet: position.y * feetPerWorld,
      };
    });
  const furniture = gm.placeableMeshPool?.furnitureTargets?.() ?? [];
  const range = buildSurfaceRange({
    geometry: navigationGeometry(gm, furnitureAtFloor(furniture, world)),
    start: {
      gridX: token.gridX,
      gridY: token.gridY,
      heightFeet: world.y * feetPerWorld,
      xFeet: world.x * feetPerWorld,
      zFeet: world.z * feetPerWorld,
    },
    speedFeet: Math.min(available, allowance ?? Infinity),
    roundingOffsetFeet,
    prone: getTokenConditions(token).includes('prone'),
    canTraverse: furnitureTraversal(furniture, {
      start: { gridX: token.gridX, gridY: token.gridY, world },
      tileWorldSize: gm.spatial.tileWorldSize,
      bunk,
    }),
    isOccupied: (x, y, height, bodyHeight) =>
      occupied.some(
        (other) =>
          other.gridX === x &&
          other.gridY === y &&
          height < other.heightFeet + bodyHeight - 1e-7 &&
          height + bodyHeight > other.heightFeet + 1e-7
      ),
  });
  for (const cell of range.tiles.values()) {
    prepareSurfacePoint(cell, gm.spatial);
  }
  range.mode = settings.mode;
  range.visibleLayers = gm.terrainEngine.visibleLayers;
  return range;
}

function requestSurfaceMovement(token, destination, range) {
  const gm = this.gameManager;
  const picked = destination.surface;
  let gridX = destination.gridX,
    gridY = destination.gridY;
  if (picked) {
    if (
      !picked.point ||
      !picked.normal ||
      !isFloorSurface(picked) ||
      ![picked.point.x, picked.point.y, picked.point.z].every(Number.isFinite)
    ) {
      throw new Error('Choose a walkable floor or stair top on the layered map');
    }
    const mapped = gm.spatial.worldToGrid(picked.point.x, picked.point.z);
    gridX = mapped.gridX;
    gridY = mapped.gridY;
  }
  const route = getSurfaceRoute(
    range,
    gridX,
    gridY,
    picked
      ? {
          surfaceId: range.geometry.isCurvedSupport?.(picked.surfaceId) ? picked.surfaceId : null,
          heightFeet: range.geometry.isCurvedSupport?.(picked.surfaceId)
            ? null
            : (picked.point.y * 5) / gm.spatial.tileWorldSize,
          nearFeet: Object.fromEntries(
            ['x', 'y', 'z'].map((axis) => [
              axis,
              (picked.point[axis] * 5) / gm.spatial.tileWorldSize,
            ])
          ),
        }
      : {}
  );
  if (!route) {
    if (gm.campaignWorld && picked?.point.y > token.world.y + 1e-6)
      return this._requestSurfaceClimb(token, destination);
    throw new Error('That floor is outside the reachable supported movement range');
  }
  this._reserveBunkDestination(token, destination.bunk);
  const furnitureTransfer = !route.length && this._isFurnitureTransfer(token, destination);
  if (!route.length && !furnitureTransfer) {
    this._commitFurnitureArrival(token, { bunkDestination: destination.bunk });
    this.recordStablePlacement?.(token);
    return { goal: null, cost: 0, distance: 0, speedMode: range.mode };
  }
  for (const cell of route) prepareSurfacePoint(cell, gm.spatial);
  if (furnitureTransfer)
    route.push({
      ...range.start,
      world: { ...this._resolveTokenWorldPosition(token) },
      cost: 0,
    });
  const data = this._tokenAnimationData.get(token);
  if (!token.__threeMesh || !data?.actions.walk || !data?.profile) {
    throw new Error('Wait for the creature movement animations to finish loading');
  }
  let previousHeight = range.start.heightFeet;
  for (const cell of route) {
    if (
      previousHeight - cell.heightFeet > MAX_STEP_HEIGHT_FEET + 1e-7 &&
      ((!data.actions.fall && !data.actions.fallLoop) ||
        typeof gm.characterServices?.falling?.begin !== 'function')
    ) {
      throw new Error('Wait for falling animations and rules before stepping off a ledge');
    }
    previousHeight = cell.heightFeet;
  }
  this.recordStablePlacement(token);
  const combat = gm.characterServices?.combat;
  const cost = route.at(-1).cost;
  const job = {
    token,
    layered: true,
    points: route,
    index: 0,
    current: null,
    settings: { ...getTokenMovementSettings(token), speed: range.speed },
    range,
    spent: 0,
    rawSpent: 0,
    plannedCost: cost,
    combat,
    bunkDestination: destination.bunk,
    combatMove: null,
  };
  this._attachFurnitureApproach(token, destination, job);
  job.combatMove = combat?.active ? combat.beginMovement(token, cost) : null;
  this._movementRoutes.set(token, job);
  const begin = () => {
    this._releaseManualAnimationForMovement(token);
    const state = this._ensureMovementState(token);
    this._clearPathState(state);
    state.forwardKeys.clear();
    state.backwardKeys.clear();
    this._lockTokenWorldAuthority(state);
    this._beginSurfaceSegment(state, job);
    this._movementRangeDirty = true;
    return { goal: route.at(-1), cost, distance: cost, speedMode: job.settings.mode };
  };
  return this._getManualAnimationState(token)?.furniturePlacement
    ? this._leaveFurnitureForMovement(token, job, begin)
    : begin();
}

function beginSurfaceSegment(state, job) {
  const point = job.points[job.index++];
  const start = this._resolveTokenWorldPosition(state.token);
  const data = this._tokenAnimationData.get(state.token);
  const run = job.settings.mode === 'run';
  const drunk = job.settings.type === 'drunk';
  const clip = job.range.prone
    ? 'prone'
    : drunk
      ? run
        ? 'drunkRunForward'
        : 'drunkWalk'
      : run
        ? 'run'
        : 'walk';
  if (!data.actions[clip])
    throw new Error(`The required ${clip} movement animation is unavailable`);
  const speed = job.range.prone
    ? data.profile.walkSpeed
    : drunk
      ? run
        ? data.profile.drunkRunSpeed
        : data.profile.drunkWalkSpeed
      : run
        ? data.profile.runSpeed
        : data.profile.walkSpeed;
  if (!Number.isFinite(speed) || speed <= 0)
    throw new Error('The movement animation pace is invalid');
  job.current = point;
  job.segmentStartWorld = { ...start };
  job.segmentCost = point.cost - job.spent;
  job.segmentCharged = false;
  const dx = point.world.x - start.x,
    dz = point.world.z - start.z;
  const riseFeet =
    ((point.world.y - start.y) * FEET_PER_GRID_SQUARE) / this.gameManager.spatial.tileWorldSize;
  const stepLimit = MAX_STEP_HEIGHT_FEET + 1e-7;
  const followSurface =
    job.range.geometry.isCurvedSupport?.(point.surfaceId) ||
    job.range.geometry.isCurvedSupport?.(
      job.index === 1 ? job.range.start.surfaceId : job.points[job.index - 2].surfaceId
    );
  const walking =
    !followSurface && Math.abs(riseFeet) < 1e-6
      ? createWalkingSegment(start, point.world, {
          geometry: job.range.geometry,
          feetPerWorld: FEET_PER_GRID_SQUARE / this.gameManager.spatial.tileWorldSize,
          speed: speed / (job.range.prone ? 2 : 1),
          bodyHeightFeet: job.range.bodyHeightFeet,
          isOccupied: job.range.isOccupied,
          incomingDirection: job.walkingDirection,
        })
      : null;
  job.walkingDirection = walking?.direction ?? null;
  const initial = walking ? sampleWalkingSegment(walking, 0) : null;
  state.token.facingAngle = initial?.facingAngle ?? facingAngleFromDirection(dx, dz);
  this._applyOrientationImmediate(state.token, state.token.facingAngle);
  state.surfaceMotion = {
    start,
    target: point.world,
    elapsed: 0,
    duration:
      walking?.duration ?? Math.max((Math.hypot(dx, dz) / speed) * (job.range.prone ? 2 : 1), 0.16),
    walking,
    animationKey: clip,
    followSurface,
    fall: riseFeet < -stepLimit,
  };
  state.phase = 'surface';
  this._setAnimation(state.token, clip, { fadeIn: 0.2, fadeOut: 0.2 });
  if (initial) this._setAnimationTimeScale(state.token, clip, initial.timeScale);
  if (!state.surfaceMotion.followSurface && Math.abs(riseFeet) <= stepLimit)
    this.publishPlannedSharedMovement?.(state.token, point, { surfaceId: point.surfaceId });
}

function advanceSurfaceMotion(state, delta) {
  let remaining = delta;
  while (remaining > 0 && state.phase === 'surface') {
    const motion = state.surfaceMotion;
    if (!motion) throw new Error('Surface movement has no active segment');
    const elapsed = Math.min(remaining, motion.duration - motion.elapsed);
    advanceSurfaceSegment.call(this, state, elapsed);
    remaining -= elapsed;
    if (state.surfaceMotion === motion) break;
  }
}

function advanceSurfaceSegment(state, delta) {
  const job = this._movementRoutes.get(state.token);
  const motion = state.surfaceMotion;
  if (!job?.layered || !motion) throw new Error('Surface movement has no approved route');
  const geometry = job.range.geometry;
  const point = job.current;
  const support = geometry.findSupport(
    point.xFeet ?? (point.gridX + 0.5) * 5,
    point.zFeet ?? (point.gridY + 0.5) * 5,
    {
      belowFeet: point.heightFeet + 1e-6,
      clearanceFeet: 5,
      surfaceId: point.surfaceId,
    }
  );
  if (!support || Math.abs(support.heightFeet - point.heightFeet) > 1e-5) {
    throw new Error('The approved floor changed before the creature could arrive');
  }
  motion.elapsed += delta;
  const progress = Math.min(motion.elapsed / motion.duration, 1);
  const sample = motion.walking ? sampleWalkingSegment(motion.walking, motion.elapsed) : null;
  const world = sample?.world ?? this._lerp3(motion.start, motion.target, progress);
  if (sample) {
    const scale = FEET_PER_GRID_SQUARE / this.gameManager.spatial.tileWorldSize;
    const previous = this._resolveTokenWorldPosition(state.token);
    const underfoot = geometry.findSupport(world.x * scale, world.z * scale, {
      belowFeet: world.y * scale + 1e-6,
      clearanceFeet: job.range.bodyHeightFeet,
    });
    if (
      !underfoot ||
      Math.abs(underfoot.heightFeet - world.y * scale) > 1e-5 ||
      !geometry.isSweptSpaceClear(
        { x: previous.x * scale, y: previous.y * scale, z: previous.z * scale },
        { x: world.x * scale, y: world.y * scale, z: world.z * scale },
        SURFACE_BODY_RADIUS_FEET,
        world.y * scale,
        world.y * scale + job.range.bodyHeightFeet
      )
    )
      throw new Error('The walking route no longer has clear, supported floor space');
    state.token.facingAngle = sample.facingAngle;
    this._applyOrientationImmediate(state.token, sample.facingAngle);
    this._setAnimationTimeScale(state.token, motion.animationKey, sample.timeScale);
  }
  if (motion.fall) world.y = motion.start.y;
  else if (motion.followSurface) {
    const scale = 5 / this.gameManager.spatial.tileWorldSize;
    const underfoot = geometry.findSupport(world.x * scale, world.z * scale, {
      belowFeet: Math.max(motion.start.y, motion.target.y) * scale + MAX_STEP_HEIGHT_FEET,
      clearanceFeet: 5,
    });
    if (!underfoot) throw new Error('The curved route no longer has clear floor support');
    world.y = underfoot.heightFeet / scale;
  }
  this._syncTokenAndMeshWorld(state, world);
  this._applyTokenGridFromWorld(state.token, world);
  if (progress < 1) return;
  state.surfaceMotion = null;
  if (motion.fall) {
    job.surfaceFalling = true;
    state.__fallResumeContext = null;
    state.lastRequestedGoal = null;
    state.climbContinuationGoal = null;
    const target = { ...motion.target };
    const drop = world.y - target.y;
    const gm = this.gameManager;
    const support = gm.campaignWorld?.findSupportBelow(
      gm.campaignWorld.toCampaignPosition(state.token.mapId, { ...target, y: world.y }),
      { mapId: gm.campaignMapId, geometry: gm.terrainEngine.geometry }
    );
    const campaignLanding = campaignLandingForSupport(gm.campaignWorld, state.token, support);
    const hatchLanding =
      !campaignLanding && support?.surfaceId?.startsWith('hatch:')
        ? campaignLandingForSupport(gm.campaignWorld, state.token, support, {
            includeCurrentMap: true,
          })
        : null;
    state.activeStep = {
      tokenEntry: state.token,
      mesh: state.mesh,
      startWorld: { ...world },
      targetWorld: target,
      startPosition: this._composeMeshPosition(world, state.mesh),
      targetPosition: this._composeMeshPosition(target, state.mesh),
      gridStartX: point.gridX,
      gridStartY: point.gridY,
      gridTargetX: point.gridX,
      gridTargetY: point.gridY,
      totalDistance: drop,
      traveled: 0,
      horizontalDistance: 0,
      horizontalTraveled: 0,
      heightDrop: drop,
      requiresFall: true,
      fallTriggered: false,
      fallTriggerProgress: 0,
      landingVariant: 'fall',
      ...(campaignLanding ? { campaignLanding } : {}),
      ...(hatchLanding ? { hatchLanding } : {}),
    };
    state.stepFinalized = false;
    state.phaseElapsed = 0;
    state.phase = 'walk';
    if (!this._maybeEnterFallPhase(state)) throw new Error('The ledge fall could not begin');
    return;
  }
  state.phase = 'idle';
  this._commitPlannedMovementCost(job);
  this.recordStablePlacement(state.token);
  if (this._applyMovementRedirect(state.token)) return;
  if (job.index < job.points.length) this._beginSurfaceSegment(state, job);
  else {
    this._finishPlannedMovement(state.token);
    this._unlockTokenWorldAuthority(state);
    this._setAnimation(state.token, 'idle', { fadeIn: 0.2, fadeOut: 0.2 });
  }
  this._movementRangeDirty = true;
}

function completeSurfaceFall(token, job) {
  const state = this._movementStates.get(token);
  if (!job.surfaceFalling || (state && state.phase !== 'idle')) return;
  if (!this._hasReachedPlannedMovementGoal(token, job)) {
    throw new Error('The layered fall did not reach its approved landing surface');
  }
  job.surfaceFalling = false;
  this._commitPlannedMovementCost(job);
  this.recordStablePlacement(token);
  if (this._applyMovementRedirect(token)) return;
  if (job.index < job.points.length) {
    const nextState = state || this._ensureMovementState(token);
    this._lockTokenWorldAuthority(nextState);
    this._beginSurfaceSegment(nextState, job);
  } else this._finishPlannedMovement(token);
}

function stopSurfaceMovement(state) {
  const token = state.token;
  const saved = this._savedPlacements?.get(token)?.placement;
  if (!saved) throw new Error('The interrupted surface movement has no safe checkpoint');
  this._syncTokenAndMeshWorld(state, saved.pose.world);
  token.gridX = saved.gridX;
  token.gridY = saved.gridY;
  state.surfaceMotion = null;
  state.phase = 'idle';
  this._finishPlannedMovement(token);
  this._unlockTokenWorldAuthority(state);
  this._setAnimation(token, 'idle', { fadeIn: 0.2, fadeOut: 0.2 });
  this._movementRangeDirty = true;
}

export function installSurfaceMotionMethods(prototype) {
  prototype.getTokenSurfaceRange = getTokenSurfaceRange;
  prototype._requestSurfaceMovement = requestSurfaceMovement;
  prototype._beginSurfaceSegment = beginSurfaceSegment;
  prototype._advanceSurfaceMotion = advanceSurfaceMotion;
  prototype._completeSurfaceFall = completeSurfaceFall;
  prototype._stopSurfaceMovement = stopSurfaceMovement;
}
