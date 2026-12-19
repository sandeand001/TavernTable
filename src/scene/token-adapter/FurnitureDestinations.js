import { availableBunks, sameBunkBed, validBunk } from '../../entities/creatures/BunkOccupancy.js';
import { movementMetricFor } from '../../entities/creatures/movement/movementRules.js';
import { GameErrors } from '../../utils/error/ErrorHandler.js';

function getBunkAvailability(token, bunk) {
  const occupants = this.gameManager.placedTokens
    .filter((other) => other.mapId === token.mapId)
    .flatMap((other) =>
      [other.bunk, this._bunkDestinations?.get(other)]
        .filter(Boolean)
        .map((bunk) => ({ id: other.id, bunk }))
    );
  return availableBunks(occupants, bunk, token.id);
}

function _findDestinationFurniture(token, destination, { exact = false } = {}) {
  if (token.flightActive || this._tokenAnimationData?.get(token)?.nativeCreature) return null;
  const gm = this.gameManager;
  const point = destination.wallSurface?.point ?? destination.surface?.point;
  if (
    destination.wallSurface ||
    (destination.surface?.normal && destination.surface.normal.y < 0.9)
  )
    return null;
  const cell = point ? gm.spatial.worldToGrid(point.x, point.z) : destination;
  const exactPoint = exact || movementMetricFor(gm, token) === 'physical';
  const candidates =
    gm.placeableMeshPool?.furnitureTargets?.().filter((target) => {
      const grid = gm.spatial.worldToGrid(target.floor.x, target.floor.z);
      return (
        grid.gridX === cell.gridX &&
        grid.gridY === cell.gridY &&
        (!destination.furnitureId || destination.furnitureId === target.bedId) &&
        (!exactPoint ||
          destination.furnitureId ||
          destination.bunk ||
          (point &&
            Math.abs(point.x - target.floor.x) <= 1e-4 &&
            Math.abs(point.z - target.floor.z) <= 1e-4)) &&
        (!destination.bunk ||
          (sameBunkBed(target.bunk, destination.bunk) &&
            target.bunk.level === destination.bunk.level)) &&
        (!point || Math.abs(point.y - target.floor.y) <= gm.spatial.tileWorldSize * 0.05)
      );
    }) ?? [];
  const origin = point ?? {
    x: (cell.gridX + 0.5) * gm.spatial.tileWorldSize,
    z: (cell.gridY + 0.5) * gm.spatial.tileWorldSize,
  };
  const target = candidates.sort(
    (first, second) =>
      Math.hypot(first.floor.x - origin.x, first.floor.z - origin.z) -
      Math.hypot(second.floor.x - origin.x, second.floor.z - origin.z)
  )[0];
  if (destination.furnitureId && !target) throw new Error('That furniture is no longer available.');
  return target;
}

function _findDestinationBunk(token, destination) {
  const target = this._findDestinationFurniture(token, destination);
  return target?.bunk ? target : null;
}

function _isFurnitureTransfer(token, destination) {
  const held = this._getManualAnimationState(token)?.furniturePlacement;
  const target = this._findDestinationFurniture(token, destination);
  return Boolean(held && target && held.target.id !== target.id);
}

function _attachFurnitureApproach(token, destination, job) {
  const target = this._findDestinationFurniture(token, destination);
  if (!target) return;
  const from = job.points.at(-2);
  const fromWorld = from
    ? (from.world ??
      this.gameManager.spatial.gridToWorld(from.gridX + 0.5, from.gridY + 0.5, from.height))
    : this.getTokenViewPosition(token);
  const approach = this._furnitureApproach(token, target, fromWorld);
  if (!approach) return;
  const gm = this.gameManager;
  const cell = gm.spatial.worldToGrid(approach.startWorld.x, approach.startWorld.z);
  if (!this._isGridWithinBounds(cell.gridX, cell.gridY))
    throw new Error('There is no room to approach this furniture');
  const scale = 5 / gm.spatial.tileWorldSize;
  const support = job.layered
    ? job.range.geometry.findSupport(approach.startWorld.x * scale, approach.startWorld.z * scale, {
        belowFeet: approach.startWorld.y * scale + 1e-5,
        clearanceFeet: 5,
      })
    : {
        heightFeet: gm.getTerrainHeight(cell.gridX, cell.gridY) * gm.spatial.elevationUnit * scale,
      };
  if (!support || Math.abs(support.heightFeet - approach.startWorld.y * scale) > 1e-4)
    throw new Error('The furniture needs a clear, level standing approach');
  const point = job.points.at(-1);
  const world =
    point.world ?? gm.spatial.gridToWorld(point.gridX + 0.5, point.gridY + 0.5, point.height);
  job.furnitureArrival = {
    ...approach,
    world: { ...(destination.furnitureId ? target.floor : world) },
  };
  job.points[job.points.length - 1] = {
    ...point,
    world: { ...approach.startWorld },
    ...(job.layered
      ? { xFeet: approach.startWorld.x * scale, zFeet: approach.startWorld.z * scale }
      : {}),
  };
}

function _leaveFurnitureForMovement(token, job, begin) {
  job.exitingFurniture = true;
  const point = job.points[0];
  const destination =
    point.world ??
    this.gameManager.spatial.gridToWorld(point.gridX + 0.5, point.gridY + 0.5, point.height);
  return this.leaveFurniture(token, { destination })
    .then((completed) => {
      if (this._movementRoutes.get(token) !== job) return null;
      job.exitingFurniture = false;
      if (!completed) {
        this._finishPlannedMovement(token, true);
        return null;
      }
      job.furnitureDeparture = {
        world: { ...this._resolveTokenWorldPosition(token) },
        facingAngle: token.facingAngle,
      };
      return begin();
    })
    .catch((error) => {
      if (this._movementRoutes.get(token) === job) {
        job.continuing = true;
        this._finishPlannedMovement(token, false, { recordPlacement: false });
      }
      GameErrors.input(error, {
        component: 'FurnitureMovement',
        operation: 'leaveFurniture',
        tokenId: token.id,
      });
      return null;
    });
}

async function prepareFurnitureDestination(token, destination) {
  const target = this._findDestinationBunk(token, destination);
  if (!target) return destination;
  const gm = this.gameManager;
  const mapId = gm.campaignMapId;
  const tokenMapId = token.mapId;
  let levels = this.getBunkAvailability(token, target.bunk);
  if (!levels.length) throw new Error('Both bunks are occupied. Choose another bed.');
  let level = levels[0];
  if (levels.length > 1) {
    const choose = gm.characterServices?.chooseFurnitureBunk;
    if (!choose) throw new Error('The upper/lower bunk choice is not available yet.');
    level = await choose(token, levels);
    if (level === null) return null;
  }
  if (
    gm.campaignMapId !== mapId ||
    token.mapId !== tokenMapId ||
    !gm.placedTokens.includes(token) ||
    !gm.placeableMeshPool.furnitureTargets().some((entry) => sameBunkBed(entry.bunk, target.bunk))
  )
    throw new Error('The creature, bed or map changed while choosing a bunk.');
  levels = this.getBunkAvailability(token, target.bunk);
  if (!levels.length) throw new Error('Both bunks are occupied. Choose another bed.');
  if (levels.length === 1) level = levels[0];
  if (!levels.includes(level)) throw new Error('Choose an available upper or lower bunk.');
  return { ...destination, bunk: { level, world: { ...target.bunk.world } } };
}

function _resolveBunkDestination(token, bunk) {
  if (!validBunk(bunk)) throw new Error('Choose a valid upper or lower bunk.');
  const target = this.gameManager.placeableMeshPool
    ?.furnitureTargets?.()
    .find((entry) => sameBunkBed(entry.bunk, bunk));
  if (!target) throw new Error('That bunk bed is no longer available.');
  const levels = this.getBunkAvailability(token, target.bunk);
  if (!levels.length) throw new Error('Both bunks are occupied. Choose another bed.');
  const level = levels.length === 1 ? levels[0] : bunk.level;
  return { level, world: { ...target.bunk.world } };
}

function _reserveBunkDestination(token, bunk) {
  if (!bunk) return;
  this._bunkDestinations ??= new Map();
  this._bunkDestinations.set(token, bunk);
}

function _commitFurnitureArrival(token, job, interrupted = false) {
  const bunk = job?.bunkDestination;
  try {
    if (job?.furnitureArrival && !interrupted && !job.continuing && !job.redirect) {
      const arrival = job.furnitureArrival;
      const target = this.gameManager.placeableMeshPool
        .furnitureTargets()
        .find(
          (entry) =>
            entry.id === arrival.target.id &&
            ['floor', 'point'].every((key) =>
              ['x', 'y', 'z'].every((axis) => entry[key][axis] === arrival.target[key][axis])
            )
        );
      if (!target) throw new Error('The furniture moved before the creature could arrive');
      const actual = this._resolveTokenWorldPosition(token);
      token.__threeMesh.userData.__ttFurnitureOffset = {
        x: actual.x - arrival.world.x,
        y: actual.y - arrival.world.y,
        z: actual.z - arrival.world.z,
      };
      this._syncTokenAndMeshWorld(this._ensureMovementState(token), arrival.world);
      this._applyTokenGridFromWorld(token, arrival.world);
      this._tokenAnimationData.get(token).furnitureArrival = { ...arrival, target };
    }
    if (bunk && !interrupted && !job.continuing && !job.redirect) {
      const gm = this.gameManager;
      const cell = gm.spatial.worldToGrid(bunk.world.x, bunk.world.z);
      if (
        token.gridX === cell.gridX &&
        token.gridY === cell.gridY &&
        Math.abs(token.world.y - bunk.world.y) <= gm.spatial.tileWorldSize * 0.05
      )
        token.bunk = this._resolveBunkDestination(token, bunk);
    }
  } finally {
    this._bunkDestinations?.delete(token);
  }
}

export function installFurnitureDestinationMethods(prototype) {
  Object.assign(prototype, {
    getBunkAvailability,
    prepareFurnitureDestination,
    _findDestinationFurniture,
    _findDestinationBunk,
    _isFurnitureTransfer,
    _attachFurnitureApproach,
    _leaveFurnitureForMovement,
    _resolveBunkDestination,
    _reserveBunkDestination,
    _commitFurnitureArrival,
  });
}
