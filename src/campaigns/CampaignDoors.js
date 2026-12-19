import { clipCell, createConvexCell } from '../terrain/ConvexGeometry.js';
import { volumeCell } from '../terrain/TerrainVolumeShape.js';
import { isHearthfoldBuilding } from '../terrain/generation/HearthfoldCottage.js';
import { connectionEndpointFeet } from './CampaignConnectionGeometry.js';
import { logicalPassageEndpoint, logicalPassageWallPlane } from './CampaignLogicalPassageTravel.js';
import { logicalBuildingDoorView } from './CampaignLogicalPassages.js';
import { hearthfoldGateControls, hearthfoldPortcullis } from './HearthfoldGatehouse.js';
import { hatchMapBounds } from './InteriorShaftGeometry.js';
import {
  HEARTHFOLD_HALL_DOOR_PROFILE,
  hearthfoldHallDoorCells,
  hearthfoldHallDoorView,
} from './HearthfoldHallDoor.js';
import {
  castleHatchPanel,
  hearthfoldCastleHatch,
  isHearthfoldCastleHatch,
} from './HearthfoldCellarHatch.js';
import {
  ALDER_GATE,
  alderGateCells,
  alderMappedDoorView,
  alderSingleDoorCells,
  alderSingleDoorView,
  alderTurretRevealCells,
} from './HearthfoldAlderFittings.js';

const EPSILON = 1e-6;
const AXES = ['x', 'y', 'z'];
const dot = (a, b) => AXES.reduce((total, axis) => total + a[axis] * b[axis], 0);
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

export function alderMappedDoorPanel(map, passage) {
  const end = passage.ends.find(({ mapId }) => mapId === map.id);
  const fitted = alderMappedDoorView(map, end, passage.open);
  if (!fitted) return null;
  const { pointFeet, angleRadians, widthFeet, heightFeet, style, open } = fitted;
  const door = { pointFeet, angleRadians, widthFeet, heightFeet, style, open };
  if (passage.doorProfile === HEARTHFOLD_HALL_DOOR_PROFILE) {
    const hallDoor = { pointFeet, angleRadians, widthFeet, heightFeet, open };
    const { leaves, trim } = hearthfoldHallDoorCells(hallDoor);
    return { id: passage.id, map, hallDoor, cells: [...leaves, ...trim] };
  }
  return { id: passage.id, map, turretDoor: door, cells: [alderSingleDoorCells(door).leaf] };
}

function logicalDoorSurface(map, end, world, passage) {
  const scale = 5 / map.grid.tileWorldSize;
  const entry = logicalPassageEndpoint(map, end).world;
  const view = logicalBuildingDoorView(world, passage, map.id);
  const horizontal = ['north', 'south'].includes(end.side);
  const center = view?.center[horizontal ? 'x' : 'z'] ?? end.offsetFeet + 2.5;
  const floor = view?.center.y ?? entry.y * scale;
  return {
    scale,
    horizontal,
    plane: view?.center[horizontal ? 'z' : 'x'] ?? logicalPassageWallPlane(map, end),
    floor,
    left: center - (view?.widthFeet ?? 5) / 2,
    right: center + (view?.widthFeet ?? 5) / 2,
    top: floor + (view?.heightFeet ?? 8),
  };
}

export function doorLeafCells(world, connection, options = {}) {
  if (connection.kind !== 'door') throw new Error('Choose a door to change its state');
  if (connection.doorProfile === ALDER_GATE) return alderGateCells(world, connection, options);
  const fitted = alderSingleDoorView(world, connection, options);
  if (fitted) return [alderSingleDoorCells(fitted).leaf];
  if (isHearthfoldCastleHatch(connection)) {
    const { mapId } = connection.feature;
    const geometry = (options.mapId === mapId && options.geometry) || world.getMapGeometry(mapId);
    const hatch = hearthfoldCastleHatch(connection, geometry);
    return [castleHatchPanel({ ...hatch, open: options.open ?? hatch.open })];
  }
  const hall = hearthfoldHallDoorView(world, connection, options);
  if (hall) return hearthfoldHallDoorCells(hall).leaves;
  const map = world.getMapSnapshot(connection.feature.mapId);
  const unit = map.grid.tileWorldSize / 5;
  const ends = connection.ends.map((end) =>
    world.toMapPosition(map.id, connectionEndpointFeet(world, end))
  );
  const direction = Object.fromEntries(AXES.map((axis) => [axis, ends[1][axis] - ends[0][axis]]));
  // A stepped entry changes elevation, not the vertical door's wall normal.
  if (connection.building?.kind === 'entry') direction.y = 0;
  const length = Math.hypot(direction.x, direction.y, direction.z);
  if (length <= EPSILON) throw new Error('The door needs distinct physical entrance positions');
  const normal = Object.fromEntries(AXES.map((axis) => [axis, direction[axis] / length]));
  const geometry =
    options.mapId === map.id && options.geometry ? options.geometry : world.getMapGeometry(map.id);
  const nativeEntry =
    connection.building?.kind === 'entry' &&
    map.terrain.geometry?.structures?.some(
      (spec) => spec.id === connection.building.structureId && isHearthfoldBuilding(spec)
    );
  return connection.feature.volumeIds.map((id) => {
    const volume = geometry.getVolume(id);
    if (!volume || volume.operation !== 'subtract')
      throw new Error('The door no longer has its physical opening');
    const center = Object.fromEntries(
      AXES.map((axis) => [axis, (volume.bounds.min[axis] + volume.bounds.max[axis]) / 2])
    );
    let cell = volumeCell({
      ...volume,
      id: `door:${connection.id}:${id}`,
      materialColor: 0x795438,
      materialStyle: 'timber',
    });
    // The native wall meets the outside face of the deeper physical cut.
    const distance = nativeEntry
      ? Math.min(
          ...cell.faces.flatMap((face) => face.vertices.map((point) => dot(normal, point)))
        ) + 0.125
      : dot(normal, center);
    cell = clipCell(cell, { normal, distance: distance + 0.125 });
    if (cell)
      cell = clipCell(cell, {
        normal: Object.fromEntries(AXES.map((axis) => [axis, -normal[axis]])),
        distance: -distance + 0.125,
      });
    if (!cell) throw new Error('The door panel does not fit its physical opening');
    if (options.open ?? connection.open === true) {
      const tangent = { x: -normal.z, y: 0, z: normal.x };
      const horizontal = Math.hypot(tangent.x, tangent.z);
      if (horizontal > EPSILON) {
        tangent.x /= horizontal;
        tangent.z /= horizontal;
      } else tangent.z = 1;
      const edge = Math.min(
        ...cell.faces.flatMap((face) => face.vertices.map((point) => dot(tangent, point)))
      );
      const panelCenter = Object.fromEntries(
        AXES.map((axis) => [axis, center[axis] + normal[axis] * (distance - dot(normal, center))])
      );
      const hinge = Object.fromEntries(
        AXES.map((axis) => [
          axis,
          panelCenter[axis] + tangent[axis] * (edge - dot(tangent, panelCenter)),
        ])
      );
      const rotate = (point) => {
        const x = point.x - hinge.x,
          y = point.y - hinge.y,
          z = point.z - hinge.z;
        return horizontal > EPSILON
          ? { x: hinge.x + z, y: point.y, z: hinge.z - x }
          : { x: point.x, y: hinge.y - z, z: hinge.z + y };
      };
      cell = createConvexCell(
        cell.faces.map((face) => face.vertices.map(rotate)),
        cell
      );
      if (!cell) throw new Error('The open door panel has invalid geometry');
    }
    return { ...cell, doorNormal: normal, worldUnitsPerFoot: unit };
  });
}

export function physicalDoorCells(world, connection, options = {}) {
  const fitted = alderSingleDoorView(world, connection, options);
  if (fitted) {
    const { leaf, trim } = alderSingleDoorCells(fitted);
    return [leaf, ...trim, ...alderTurretRevealCells(fitted)];
  }
  const hall = hearthfoldHallDoorView(world, connection, options);
  if (!hall) return doorLeafCells(world, connection, options);
  const { leaves, trim } = hearthfoldHallDoorCells(hall);
  return [...leaves, ...trim];
}

export function nearbyDoors(world, observer, options = {}) {
  const position = world.toCampaignPosition(observer.mapId, observer.world);
  const eye = { ...position, y: position.y + 4 };
  const sight = { ...options, mapId: observer.mapId };
  const canReachLeaf = (map, { bounds: leaf }) => {
    const unit = map.grid.tileWorldSize / 5;
    const local = (point) => Object.fromEntries(AXES.map((axis) => [axis, point[axis] * unit]));
    const bounds = world.toCampaignBounds(map.id, { min: local(leaf.min), max: local(leaf.max) });
    const nearest = Object.fromEntries(
      AXES.map((axis) => [axis, clamp(eye[axis], bounds.min[axis], bounds.max[axis])])
    );
    return (
      Math.max(...AXES.map((axis) => Math.abs(nearest[axis] - eye[axis]))) <= 5 + EPSILON &&
      world.hasSurfaceLineOfSight(position, nearest, sight)
    );
  };
  const physical = world.getConnections().filter((connection) => {
    if (
      connection.kind !== 'door' ||
      connection.doorProfile === ALDER_GATE ||
      connection.enabled === false ||
      !world.sharesLocation(observer.mapId, connection.feature.mapId)
    )
      return false;
    const map = world.getMapSnapshot(connection.feature.mapId);
    return doorLeafCells(world, connection, { ...options, open: false }).some((cell) =>
      canReachLeaf(map, cell)
    );
  });
  const logical = (world.getLogicalPassages?.(observer.mapId) || [])
    .filter((passage) => {
      if (!['door', 'trap-door'].includes(passage.kind)) return false;
      if (hearthfoldPortcullis(world, passage)) return false;
      const map = world.getMapSnapshot(observer.mapId);
      const end = passage.ends?.find((entry) => entry.mapId === observer.mapId) || passage;
      if (end.apertureId)
        return alderMappedDoorPanel(map, { ...passage, open: false }).cells.some((cell) =>
          canReachLeaf(map, cell)
        );
      if (passage.kind === 'trap-door') {
        if (end.landingFeet) {
          const hatch = world
            .getInteriorHatches?.({ mapId: map.id })
            .find((entry) => entry.id === passage.id);
          if (hatch) return canReachLeaf(map, hatch);
        }
        const hatch = world
          .getInteriorHatches()
          .find((hatch) => hatch.id === passage.id && hatch.projection);
        if (hatch) {
          const bounds = hatchMapBounds(hatch, world.getMapSnapshot(hatch.mapId), map);
          const local = Object.fromEntries(
            AXES.map((axis) => [
              axis,
              (clamp(
                (observer.world[axis] * 5) / map.grid.tileWorldSize + (axis === 'y' ? 4 : 0),
                bounds.min[axis],
                bounds.max[axis]
              ) *
                map.grid.tileWorldSize) /
                5,
            ])
          );
          const target = world.toCampaignPosition(observer.mapId, local);
          if (Math.max(...AXES.map((axis) => Math.abs(target[axis] - eye[axis]))) > 5 + EPSILON)
            return false;
          return world.hasSurfaceLineOfSight(position, target, sight);
        }
        const entry = logicalPassageEndpoint(map, end).world;
        const scale = 5 / map.grid.tileWorldSize;
        const local = {
          x: clamp(observer.world.x * scale, end.xFeet, end.xFeet + 5) / scale,
          y: entry.y,
          z: clamp(observer.world.z * scale, end.zFeet, end.zFeet + 5) / scale,
        };
        const target = world.toCampaignPosition(observer.mapId, local);
        if (Math.max(...AXES.map((axis) => Math.abs(target[axis] - eye[axis]))) > 5 + EPSILON)
          return false;
        return world.hasSurfaceLineOfSight(position, { ...target, y: target.y + EPSILON }, sight);
      }
      const { scale, horizontal, plane, floor, left, right, top } = logicalDoorSurface(
        map,
        end,
        world,
        passage
      );
      const local = {
        x: observer.world.x * scale,
        y: observer.world.y * scale + 4,
        z: observer.world.z * scale,
      };
      const normal = horizontal ? 'z' : 'x';
      const along = horizontal ? 'x' : 'z';
      local[normal] = plane;
      local[along] = clamp(local[along], left, right);
      local.y = clamp(local.y, floor, top);
      const target = world.toCampaignPosition(
        observer.mapId,
        Object.fromEntries(AXES.map((axis) => [axis, local[axis] / scale]))
      );
      if (Math.max(...AXES.map((axis) => Math.abs(target[axis] - eye[axis]))) > 5 + EPSILON)
        return false;
      return world.hasSurfaceLineOfSight(position, target, sight);
    })
    .map((passage) => ({ ...passage, name: passage.kind === 'trap-door' ? 'Trap door' : 'Door' }));
  const controls = hearthfoldGateControls(world, observer.mapId)
    .filter(({ control }) => {
      const map = world.getMapSnapshot(observer.mapId),
        scale = 5 / map.grid.tileWorldSize;
      const local = {
        x: observer.world.x * scale,
        y: observer.world.y * scale + 4,
        z: observer.world.z * scale,
      };
      const nearest = Object.fromEntries(
        AXES.map((axis) => [
          axis,
          clamp(local[axis], control.bounds.min[axis], control.bounds.max[axis]),
        ])
      );
      if (Math.max(...AXES.map((axis) => Math.abs(local[axis] - nearest[axis]))) > 5 + EPSILON)
        return false;
      const target = world.toCampaignPosition(
        observer.mapId,
        Object.fromEntries(AXES.map((axis) => [axis, nearest[axis] / scale]))
      );
      return world.hasSurfaceLineOfSight(position, target, sight);
    })
    .map(({ door, name, control }) => ({ ...door, name, control }));
  return [
    ...new Map([...physical, ...logical, ...controls].map((door) => [door.id, door])).values(),
  ];
}

export function logicalDoorwayOccupied(world, door, creatures) {
  for (const end of door.ends) {
    const map = world.getMapSnapshot(end.mapId);
    if (door.kind === 'trap-door') {
      const scale = 5 / map.grid.tileWorldSize;
      const floor = logicalPassageEndpoint(map, end).world.y * scale;
      for (const creature of creatures) {
        if (!world.sharesLocation(creature.mapId, end.mapId)) continue;
        const campaign = world.toCampaignPosition(creature.mapId, creature.pose.world);
        const local = world.toMapPosition(end.mapId, campaign);
        const x = local.x * scale;
        const y = local.y * scale;
        const z = local.z * scale;
        if (
          x + 0.5 > end.xFeet + EPSILON &&
          x - 0.5 < end.xFeet + 5 - EPSILON &&
          z + 0.5 > end.zFeet + EPSILON &&
          z - 0.5 < end.zFeet + 5 - EPSILON &&
          y <= floor + EPSILON &&
          y + 5 > floor + EPSILON
        )
          return true;
      }
      continue;
    }
    const { scale, horizontal, plane, floor, left, right, top } = logicalDoorSurface(
      map,
      end,
      world,
      door
    );
    for (const creature of creatures) {
      if (!world.sharesLocation(creature.mapId, end.mapId)) continue;
      const campaign = world.toCampaignPosition(creature.mapId, creature.pose.world);
      const local = world.toMapPosition(end.mapId, campaign);
      const normal = (horizontal ? local.z : local.x) * scale;
      const along = (horizontal ? local.x : local.z) * scale;
      const height = local.y * scale;
      if (
        Math.abs(normal - plane) < 0.625 - EPSILON &&
        along + 0.5 > left + EPSILON &&
        along - 0.5 < right - EPSILON &&
        height + 5 > floor + EPSILON &&
        height < top - EPSILON
      )
        return true;
    }
  }
  return false;
}
