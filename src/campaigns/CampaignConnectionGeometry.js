import {
  buildingWindows,
  buildingWindowSections,
  buildingWallPoint,
  buildingLocalToFeet,
} from '../terrain/BuildingModel.js';
import { campaignToMapFeet, mapFeetToCampaign } from './CampaignCoordinates.js';
import { MAX_STEP_HEIGHT_FEET } from '../config/TokenMovementConfig.js';
import { TARGET_CREATURE_SIZES } from '../config/targeting/SpellProfiles.js';
import { creatureBodyDimensions as windowCreatureDimensions } from '../entities/creatures/TokenMovement.js';
import { facingAngleFromDirection } from '../entities/creatures/TokenMovement.js';
import { isHearthfoldCastleHatch } from './HearthfoldCellarHatch.js';
import { minsterEntrance } from '../config/assets/HearthfoldCastleMaps.js';

export class ConnectionUnavailableError extends Error {}

export const COMPACT_STAIR_PROFILE = 'hearthfold-compact-spiral';

const inward = {
  north: { x: 0, z: 1 },
  east: { x: -1, z: 0 },
  south: { x: 0, z: -1 },
  west: { x: 1, z: 0 },
};

function exitsBuilding(door, from, to) {
  const ownerId = door.building?.ownerMapId ?? from.building?.ownerMapId;
  if (ownerId) return to.id === ownerId;
  if (from.terrain.cavern || to.terrain.cavern) return false;
  // The standalone castle courtyard is paved (floor), but not an indoor room.
  if (from.castleRoom) return !to.castleRoom && !to.building;
  return from.base === 'floor' && to.base === 'ground';
}

function doorwayAlignment(departure, arrival, exiting) {
  const targetFacingAngle = facingAngleFromDirection(arrival.x, arrival.z);
  // Outside, put the camera ahead of the creature, looking back at its door.
  if (exiting) return { doorwayYaw: Math.atan2(arrival.z, arrival.x), targetFacingAngle };
  // Token facing is clockwise; camera yaw is measured in the opposite direction.
  const turn = facingAngleFromDirection(departure.x, departure.z) - targetFacingAngle;
  return { doorwayTurn: Math.atan2(Math.sin(turn), Math.cos(turn)), targetFacingAngle };
}

export function logicalPassageInwardDirection(side) {
  if (!Object.hasOwn(inward, side)) throw new Error('The passage has no horizontal wall side');
  return inward[side];
}

export function logicalDoorwayAlignment(passage, source, destination, from, to) {
  const door = minsterEntrance(source.mapId, source);
  if (door?.dx && door.dz) {
    const sign = from.castleRoom ? 1 : -1;
    const direction = { x: sign * door.dx, z: sign * door.dz };
    return doorwayAlignment(direction, direction, exitsBuilding(passage, from, to));
  }
  const inside = logicalPassageInwardDirection(source.side);
  return doorwayAlignment(
    { x: -inside.x, z: -inside.z },
    logicalPassageInwardDirection(destination.side),
    exitsBuilding(passage, from, to)
  );
}

export function physicalDoorwayAlignment(world, connection, source, destination) {
  if (
    connection.kind !== 'door' ||
    isHearthfoldCastleHatch(connection) ||
    source.mapId === destination.mapId
  )
    return null;
  const a = connectionEndpointFeet(world, source);
  const b = connectionEndpointFeet(world, destination);
  if (Math.hypot(b.x - a.x, b.z - a.z) < 1e-6) return null;
  const direction = (map) => {
    const from = campaignToMapFeet(map, a);
    const to = campaignToMapFeet(map, b);
    return { x: to.x - from.x, z: to.z - from.z };
  };
  const from = world.getMapSnapshot(source.mapId);
  const to = world.getMapSnapshot(destination.mapId);
  return doorwayAlignment(direction(from), direction(to), exitsBuilding(connection, from, to));
}

export function doorwayView({ doorwayTurn, doorwayYaw }) {
  if (doorwayYaw !== undefined) return { doorwayYaw };
  if (doorwayTurn !== undefined) return { doorwayTurn };
}

export function validDoorwayView({ doorwayTurn, doorwayYaw }) {
  const angle = doorwayTurn === undefined ? doorwayYaw : doorwayTurn;
  return (
    (doorwayTurn === undefined || doorwayYaw === undefined) &&
    Number.isFinite(angle) &&
    Math.abs(angle) <= Math.PI
  );
}

export function doorwayArrivalCamera(source, target, { doorwayTurn, doorwayYaw }) {
  const bearing = (yaw) => doorwayYaw ?? yaw + doorwayTurn;
  const camera = {
    ...source,
    target: { ...target },
    yaw: bearing(source.yaw),
    orbit: source.orbit ? { ...source.orbit, yaw: bearing(source.orbit.yaw) } : null,
  };
  if (doorwayYaw !== undefined) camera.frameExit = true;
  else delete camera.frameExit;
  return camera;
}

export function compactStairApproach(world, connection, mapId) {
  if (connection.stairProfile !== COMPACT_STAIR_PROFILE || connection.enabled === false)
    return null;
  const index = connection.ends.findIndex((entry) => entry.mapId === mapId);
  if (index < 0) return null;
  const tread = connection.pathFeet.at(index === 0 ? 0 : -1);
  if (!tread) throw new Error('The compact staircase has no measured tread');
  return {
    id: connection.id,
    mapId,
    kind: 'spiral-stairs',
    stairProfile: COMPACT_STAIR_PROFILE,
    pointFeet: { ...connection.ends[index].positionFeet },
    markerFeet: campaignToMapFeet(world.getMapSnapshot(mapId), tread),
  };
}

export { windowCreatureDimensions };

export function windowCreatureFitsSize(size = 'medium', maximum = null) {
  const index = TARGET_CREATURE_SIZES.indexOf(size);
  const limit =
    maximum === null ? TARGET_CREATURE_SIZES.length - 1 : TARGET_CREATURE_SIZES.indexOf(maximum);
  if (index < 0 || limit < 0) throw new Error('Window traversal requires valid creature sizes');
  return index <= limit;
}

function managedWindow(owner, connection) {
  if (connection.building?.kind !== 'window') return null;
  const spec = owner.terrain.geometry?.structures?.find(
    (entry) => entry.id === connection.building.structureId
  );
  const window =
    spec &&
    buildingWindows(spec).find((entry) => `window-${entry.id}` === connection.building.featureId);
  if (!window)
    throw new ConnectionUnavailableError('This window no longer has its building definition');
  return { spec, window };
}

function wideRectangularWindow(owner, connection) {
  const managed = managedWindow(owner, connection);
  return (
    managed?.spec.kind === 'building' &&
    managed.spec.building.version >= 2 &&
    managed.window.widthFeet > 5
  );
}

export function connectionWideCoordinate(owner, connection, bounds, point, radius = 0.5) {
  const wide = connectionOpeningAxis(owner, connection, bounds) === 'x' ? 'z' : 'x';
  return wideRectangularWindow(owner, connection)
    ? Math.max(bounds.min[wide] + radius, Math.min(bounds.max[wide] - radius, point[wide]))
    : (bounds.min[wide] + bounds.max[wide]) / 2;
}

export function connectionGroundEntry(world, connection, mapId, localWorld, options = {}) {
  options = { mapId, ...options };
  const end = connection.ends[connectionEndpointIndex(world, connection, mapId, localWorld)];
  const position = connectionEndpointFeet(world, end);
  if (connection.kind === 'window') {
    const owner = world.getMapSnapshot(connection.feature.mapId);
    if (wideRectangularWindow(owner, connection)) {
      const bounds = connectionFeatureBounds(world, connection, options)[0],
        current = world.toCampaignPosition(mapId, localWorld);
      const wide = connectionOpeningAxis(owner, connection, bounds) === 'x' ? 'z' : 'x';
      position[wide] = connectionWideCoordinate(
        owner,
        connection,
        bounds,
        current,
        windowCreatureDimensions(options.creatureSize).width / 2
      );
      if (mapId === connection.outsideMapId) {
        const support = world.findSupportBelow(
          { ...position, y: current.y + MAX_STEP_HEIGHT_FEET },
          options
        );
        if (!support)
          throw new ConnectionUnavailableError(
            'There is no supported approach to this part of the window'
          );
        position.y = support.positionFeet.y;
      }
    }
  }
  return world.toMapPosition(mapId, position);
}

export function connectionEndpointIndex(world, connection, mapId, localWorld) {
  const candidates = connection.ends
    .map((end, index) => ({ end, index }))
    .filter(({ end }) => end.mapId === mapId);
  if (!candidates.length) throw new Error('The connection is not attached to this map');
  if (candidates.length === 1) return candidates[0].index;
  const current = world.toCampaignPosition(mapId, localWorld);
  return candidates
    .map(({ end, index }) => {
      const position = connectionEndpointFeet(world, end);
      return {
        index,
        distance: Math.max(
          ...['x', 'y', 'z'].map((axis) => Math.abs(position[axis] - current[axis]))
        ),
      };
    })
    .sort((a, b) => a.distance - b.distance || a.index - b.index)[0].index;
}

export function connectionOpeningAxis(owner, connection, bounds) {
  const managed = managedWindow(owner, connection);
  if (!managed) {
    const exterior = connection.ends.find(
      (end) => end.mapId === owner.id && end.mapId === connection.outsideMapId
    );
    if (exterior) {
      const position = mapFeetToCampaign(owner, exterior.positionFeet);
      const outside = ['x', 'z'].filter(
        (axis) =>
          position[axis] < bounds.min[axis] - 1e-6 || position[axis] > bounds.max[axis] + 1e-6
      );
      if (outside.length === 1) return outside[0];
      if (connection.mappedWindow) {
        const facade = mapFeetToCampaign(owner, connection.mappedWindow.facade);
        const x = Math.abs(position.x - facade.x);
        const z = Math.abs(position.z - facade.z);
        if (Math.abs(x - z) < 1e-6)
          throw new Error('The mapped window needs an unambiguous exterior wall direction');
        return x > z ? 'x' : 'z';
      }
    }
    return bounds.max.x - bounds.min.x < bounds.max.z - bounds.min.z ? 'x' : 'z';
  }
  const physical = (offset) =>
    mapFeetToCampaign(
      owner,
      buildingLocalToFeet(
        managed.spec,
        buildingWallPoint(managed.spec, managed.window.side, managed.window.u, offset)
      )
    );
  const a = physical(0),
    b = physical(1);
  return Math.abs(b.x - a.x) > Math.abs(b.z - a.z) ? 'x' : 'z';
}

export function connectionApertureBounds(owner, connection, bounds) {
  const managed = managedWindow(owner, connection);
  if (!managed) return bounds;
  const { spec, window } = managed;
  const section = buildingWindowSections(spec, window).find(
    (entry) => entry.floor === connection.building.floor
  );
  if (!section) throw new ConnectionUnavailableError('This window does not reach that storey');
  const result = { min: { ...bounds.min }, max: { ...bounds.max } };
  result.min.y = Math.max(result.min.y, owner.originFeet.y + spec.baseFeet + section.bottomFeet);
  result.max.y = Math.min(result.max.y, owner.originFeet.y + spec.baseFeet + section.topFeet);
  if (spec.kind === 'turret' && spec.building.version >= 2) {
    const axis = connectionOpeningAxis(owner, connection, bounds);
    const physical = (offset) =>
      mapFeetToCampaign(
        owner,
        buildingLocalToFeet(spec, buildingWallPoint(spec, window.side, window.u, offset))
      );
    const a = physical(-3),
      b = physical(0.1);
    result.min[axis] = Math.min(a[axis], b[axis]);
    result.max[axis] = Math.max(a[axis], b[axis]);
  }
  return result;
}

export function connectionEndpointFeet(world, end) {
  const unit = world.getMapSnapshot(end.mapId).grid.tileWorldSize / 5;
  return world.toCampaignPosition(end.mapId, {
    x: end.positionFeet.x * unit,
    y: end.positionFeet.y * unit,
    z: end.positionFeet.z * unit,
  });
}

export function connectionFeatureBounds(world, connection, options = {}) {
  const { mapId, volumeIds, terrainCells } = connection.feature;
  const map = world.getMapSnapshot(mapId);
  const geometry =
    mapId === options.mapId && options.geometry ? options.geometry : world.getMapGeometry(mapId);
  const unit = map.grid.tileWorldSize / 5;
  const local = (point) => ({ x: point.x * unit, y: point.y * unit, z: point.z * unit });
  if (terrainCells) {
    const scale = (map.terrain.worldElevationUnit * 5) / map.grid.tileWorldSize;
    const top = Math.max(...map.terrain.heights.flat()) * scale + 5;
    return terrainCells.map(({ x, z }) => {
      const height = map.terrain.heights[z][x] * scale;
      const support = geometry.findSupport(x * 5 + 2.5, z * 5 + 2.5, {
        belowFeet: height + 1e-5,
        clearanceFeet: 5,
      });
      if (!support || Math.abs(support.heightFeet - height) > 1e-4)
        throw new ConnectionUnavailableError(
          'The terrain entrance no longer has a clear supported floor'
        );
      return world.toCampaignBounds(mapId, {
        min: local({ x: x * 5, y: height, z: z * 5 }),
        max: local({ x: (x + 1) * 5, y: Math.max(height + 5, top), z: (z + 1) * 5 }),
      });
    });
  }
  return volumeIds.map((id) => {
    const volume = geometry.getVolume(id);
    if (!volume)
      throw new ConnectionUnavailableError(
        'This entrance no longer has its physical opening or staircase'
      );
    return connectionApertureBounds(
      map,
      connection,
      world.toCampaignBounds(mapId, {
        min: local(volume.bounds.min),
        max: local(volume.bounds.max),
      })
    );
  });
}
