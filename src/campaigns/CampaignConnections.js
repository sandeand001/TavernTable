import { MAX_STEP_HEIGHT_FEET } from '../config/TokenMovementConfig.js';
import { isCastleExterior } from '../config/assets/HearthfoldCastleMaps.js';
import {
  COMPACT_STAIR_PROFILE,
  ConnectionUnavailableError,
  connectionEndpointIndex,
  connectionEndpointFeet as endpoint,
  connectionFeatureBounds,
  connectionOpeningAxis,
  connectionGroundEntry,
  physicalDoorwayAlignment,
  connectionWideCoordinate,
  windowCreatureDimensions,
  windowCreatureFitsSize,
} from './CampaignConnectionGeometry.js';
import { planWindowClimb } from './CampaignOpeningClimb.js';
import { boundsIntersectSolid, sweptBodyIntersectsSolid } from '../terrain/ConvexGeometry.js';
import { buildingLevels } from '../terrain/BuildingModel.js';
import { campaignToMapFeet } from './CampaignCoordinates.js';
import { HEARTHFOLD_HALL_DOOR_PROFILE } from './HearthfoldHallDoor.js';
import {
  creatureOccupancyRadius,
  facingAngleFromDirection,
} from '../entities/creatures/TokenMovement.js';
import { planPhysicalLadder } from './CampaignLadderClimb.js';
import {
  HEARTHFOLD_CELLAR_HATCH,
  HEARTHFOLD_ROOF_HATCH,
  isHearthfoldCastleHatch,
} from './HearthfoldCellarHatch.js';
import { ALDER_GATE, ALDER_KEEP_DOORS, ALDER_TURRET_DOOR } from './HearthfoldAlderFittings.js';

export {
  ConnectionUnavailableError,
  connectionFeatureBounds,
  connectionGroundEntry,
} from './CampaignConnectionGeometry.js';

const EPSILON = 1e-6;
const point = (value) => value && ['x', 'y', 'z'].every((axis) => Number.isFinite(value[axis]));
const identifier = (value) =>
  typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9:._-]{0,299}$/.test(value);
const distance = (a, b) => Math.max(...['x', 'y', 'z'].map((axis) => Math.abs(a[axis] - b[axis])));

function unavailable(message) {
  throw new ConnectionUnavailableError(message);
}

export function validateConnections(connections, maps) {
  if (connections === undefined) return;
  const invalid = () => {
    throw new Error('The saved campaign has invalid physical map connections');
  };
  if (!Array.isArray(connections) || connections.length > 2000) invalid();
  const byId = new Map(maps.map((map) => [map.id, map]));
  const ids = new Set();
  for (const connection of connections) {
    const sameMap =
      Array.isArray(connection?.ends) &&
      connection.ends.length === 2 &&
      connection.ends[0]?.mapId === connection.ends[1]?.mapId;
    if (
      !identifier(connection?.id) ||
      ids.has(connection.id) ||
      typeof connection.name !== 'string' ||
      !connection.name.trim() ||
      connection.name.length > 100 ||
      !['door', 'stairs', 'ladder', 'window', 'opening'].includes(connection.kind) ||
      (connection.stairProfile !== undefined &&
        (connection.kind !== 'stairs' || connection.stairProfile !== COMPACT_STAIR_PROFILE)) ||
      (connection.enabled !== undefined && typeof connection.enabled !== 'boolean') ||
      (connection.open !== undefined &&
        (connection.kind !== 'door' || typeof connection.open !== 'boolean')) ||
      (connection.locked !== undefined &&
        (connection.kind !== 'door' || typeof connection.locked !== 'boolean')) ||
      (connection.open === true && connection.locked === true) ||
      (connection.walkThrough !== undefined &&
        (!sameMap || connection.kind !== 'door' || connection.walkThrough !== true)) ||
      !Array.isArray(connection.ends) ||
      connection.ends.length !== 2 ||
      (sameMap &&
        (connection.kind !== 'door' ||
          connection.feature?.mapId !== connection.ends[0]?.mapId ||
          connection.building !== undefined ||
          connection.cavern !== undefined ||
          connection.outsideMapId !== undefined ||
          connection.pathFeet?.length !== 0)) ||
      !Array.isArray(connection.pathFeet) ||
      (connection.stairProfile === COMPACT_STAIR_PROFILE && !connection.pathFeet.length) ||
      connection.pathFeet.length > 256 ||
      connection.pathFeet.some((value) => !point(value))
    )
      invalid();
    for (const end of connection.ends) {
      const map = byId.get(end?.mapId);
      if (
        !map ||
        !point(end.positionFeet) ||
        end.positionFeet.x < 0 ||
        end.positionFeet.z < 0 ||
        end.positionFeet.x >= map.grid.cols * 5 ||
        end.positionFeet.z >= map.grid.rows * 5
      )
        invalid();
    }
    if (
      (connection.kind === 'window' && connection.outsideMapId === undefined) ||
      (connection.outsideMapId !== undefined &&
        !connection.ends.some((end) => end.mapId === connection.outsideMapId))
    )
      invalid();
    const feature = connection.feature;
    const owner = byId.get(feature?.mapId);
    const volumes = new Set(owner?.terrain.geometry?.volumes.map((volume) => volume.id));
    const terrainFeature = feature?.terrainCells !== undefined;
    if (
      !owner ||
      (connection.doorProfile !== undefined &&
        (![
          HEARTHFOLD_HALL_DOOR_PROFILE,
          HEARTHFOLD_CELLAR_HATCH,
          HEARTHFOLD_ROOF_HATCH,
          ALDER_GATE,
          ALDER_TURRET_DOOR,
          ...Object.values(ALDER_KEEP_DOORS),
        ].includes(connection.doorProfile) ||
          connection.kind !== 'door' ||
          (connection.doorProfile === ALDER_GATE
            ? !sameMap
            : sameMap &&
              !(
                owner.castleRoom && Object.values(ALDER_KEEP_DOORS).includes(connection.doorProfile)
              )) ||
          (connection.doorProfile !== ALDER_GATE &&
            (connection.doorProfile === ALDER_TURRET_DOOR
              ? !connection.ends.some(({ mapId }) => byId.get(mapId).castleRoom)
              : connection.ends.some(
                  ({ mapId }) =>
                    !byId.get(mapId).castleRoom &&
                    !(
                      Object.values(ALDER_KEEP_DOORS).includes(connection.doorProfile) &&
                      connection.ends.some((end) => byId.get(end.mapId).castleRoom)
                    ) &&
                    !(
                      connection.doorProfile === HEARTHFOLD_ROOF_HATCH &&
                      mapId === feature.mapId &&
                      isCastleExterior(mapId)
                    )
                ))) ||
          !connection.ends.some(({ mapId }) => mapId === feature.mapId) ||
          feature.volumeIds?.length !== 1 ||
          (isHearthfoldCastleHatch(connection) &&
            (feature.mapId !== connection.ends[1].mapId ||
              byId.get(connection.ends[0].mapId).originFeet.y + connection.ends[0].positionFeet.y >=
                owner.originFeet.y + connection.ends[1].positionFeet.y)))) ||
      (terrainFeature
        ? connection.kind !== 'opening' ||
          feature.volumeIds !== undefined ||
          !Array.isArray(feature.terrainCells) ||
          !feature.terrainCells.length ||
          feature.terrainCells.length > 25 ||
          new Set(feature.terrainCells.map((cell) => `${cell?.x}:${cell?.z}`)).size !==
            feature.terrainCells.length ||
          feature.terrainCells.some(
            (cell) =>
              !Number.isInteger(cell?.x) ||
              !Number.isInteger(cell?.z) ||
              cell.x < 0 ||
              cell.z < 0 ||
              cell.x >= owner.grid.cols ||
              cell.z >= owner.grid.rows
          )
        : !Array.isArray(feature.volumeIds) ||
          !feature.volumeIds.length ||
          feature.volumeIds.length > 256 ||
          new Set(feature.volumeIds).size !== feature.volumeIds.length ||
          feature.volumeIds.some((id) => !volumes.has(id)))
    )
      invalid();
    if (connection.building !== undefined) {
      const ref = connection.building,
        buildingOwner = byId.get(ref?.ownerMapId);
      const spec = buildingOwner?.terrain.geometry?.structures?.find(
        (entry) => entry.id === ref?.structureId
      );
      if (
        !spec?.building ||
        !Number.isInteger(ref.floor) ||
        !buildingLevels(spec).some((level) => level.id === ref.floor) ||
        !['entry', 'window', 'stairs', 'balcony', 'access'].includes(ref.kind) ||
        typeof ref.featureId !== 'string'
      )
        invalid();
    }
    if (connection.cavern !== undefined) {
      const ref = connection.cavern,
        parent = byId.get(ref?.parentMapId),
        target = byId.get(connection.ends.find((end) => end.mapId !== ref?.parentMapId)?.mapId);
      if (
        !parent?.terrain.cavern ||
        !target?.terrain.cavern ||
        !byId.get(ref.ownerMapId)?.terrain.cavern ||
        feature.mapId !== parent.id ||
        target.cavern?.parentMapId !== parent.id ||
        target.cavern?.side !== ref.side ||
        !['north', 'east', 'south', 'west'].includes(ref.side) ||
        !['generated', 'manual'].includes(ref.source) ||
        connection.kind !== 'opening' ||
        (!terrainFeature &&
          feature.volumeIds.some(
            (id) =>
              parent.terrain.geometry.volumes.find((volume) => volume.id === id).operation !==
              'subtract'
          ))
      )
        invalid();
    }
    if (
      (connection.kind === 'window' && feature.volumeIds.length !== 1) ||
      (['window', 'door'].includes(connection.kind) &&
        feature.volumeIds.some(
          (id) =>
            owner.terrain.geometry.volumes.find((volume) => volume.id === id).operation !==
            'subtract'
        ))
    )
      invalid();
    if (sameMap) {
      if (feature.volumeIds.length !== 1) invalid();
      const opening = owner.terrain.geometry.volumes.find(
        (volume) => volume.id === feature.volumeIds[0]
      );
      const [first, second] = connection.ends.map((end) => end.positionFeet);
      const xSpan = opening.bounds.max.x - opening.bounds.min.x;
      const zSpan = opening.bounds.max.z - opening.bounds.min.z;
      if (Math.abs(xSpan - zSpan) <= EPSILON) invalid();
      const normal = xSpan < zSpan ? 'x' : 'z';
      const along = normal === 'x' ? 'z' : 'x';
      if (
        Math.abs(first.y - second.y) > EPSILON ||
        Math.abs(first[along] - second[along]) > EPSILON ||
        first[along] < opening.bounds.min[along] + 0.5 - EPSILON ||
        first[along] > opening.bounds.max[along] - 0.5 + EPSILON ||
        first.y < opening.bounds.min.y - EPSILON ||
        first.y + 5 > opening.bounds.max.y + EPSILON ||
        !(
          (first[normal] <= opening.bounds.min[normal] + EPSILON &&
            second[normal] >= opening.bounds.max[normal] - EPSILON) ||
          (second[normal] <= opening.bounds.min[normal] + EPSILON &&
            first[normal] >= opening.bounds.max[normal] - EPSILON)
        )
      )
        invalid();
    }
    ids.add(connection.id);
  }
}

export function connectionEntryDistance(world, connection, mapId, localWorld, options = {}) {
  if (!point(localWorld)) throw new Error('Connection proximity requires a valid position');
  const end = connection.ends.find((entry) => entry.mapId === mapId);
  if (!end) throw new Error('The connection is not attached to this map');
  const entry =
    options.travelMode === 'fly'
      ? world.toCampaignPosition(
          mapId,
          connectionFlightEntry(world, connection, mapId, localWorld, options)
        )
      : world.toCampaignPosition(
          mapId,
          connectionGroundEntry(world, connection, mapId, localWorld, options)
        );
  return distance(world.toCampaignPosition(mapId, localWorld), entry);
}

export function connectionFlightEntry(world, connection, mapId, localWorld, options = {}) {
  const body =
    connection.kind === 'window'
      ? windowCreatureDimensions(options.creatureSize)
      : { height: 5, width: 1 };
  const index =
    options.endpointIndex ?? connectionEndpointIndex(world, connection, mapId, localWorld);
  const end = connection.ends[index];
  if (!end || end.mapId !== mapId) throw new Error('The connection is not attached to this map');
  const position = endpoint(world, end);
  const current = world.toCampaignPosition(mapId, localWorld);
  if (connection.kind === 'stairs')
    return world.toMapPosition(mapId, { ...position, y: current.y });
  const featureMap = world.getMapSnapshot(connection.feature.mapId);
  let closest = null;
  for (const bounds of connectionFeatureBounds(world, connection, options)) {
    if (bounds.max.y - bounds.min.y < body.height - EPSILON) continue;
    const wide = connectionOpeningAxis(featureMap, connection, bounds) === 'x' ? 'z' : 'x';
    if (bounds.max[wide] - bounds.min[wide] < body.width - EPSILON) continue;
    const center = connectionWideCoordinate(
      featureMap,
      connection,
      bounds,
      current,
      body.width / 2
    );
    const ceiling = bounds.max.y - body.height;
    const floors = connection.ends.map((side) => {
      const point = endpoint(world, side);
      const support = world.findSupportBelow({ ...point, [wide]: center, y: ceiling }, options);
      return support ? support.positionFeet.y : -Infinity;
    });
    const floor = Math.max(...floors);
    if (ceiling <= floor + EPSILON) continue;
    let height = Math.max(bounds.min.y, Math.min(ceiling, current.y));
    if (height <= floor + EPSILON) height = ceiling;
    const delta = Math.abs(current.y - height);
    if (!closest || delta < closest.delta) closest = { height, delta, bounds };
  }
  if (!closest) unavailable('This opening has insufficient clearance for flight');
  const widthAxis =
    connectionOpeningAxis(featureMap, connection, closest.bounds) === 'x' ? 'z' : 'x';
  position[widthAxis] = connectionWideCoordinate(
    featureMap,
    connection,
    closest.bounds,
    current,
    body.width / 2
  );
  return world.toMapPosition(mapId, { ...position, y: closest.height });
}

function supported(world, position, options, minimumHeight = position.y) {
  return world.listLocationMaps(options.mapId).some(({ id }) => {
    // A stair tests every half-foot against the same immutable boards. Do not
    // deep-copy the entire native ward for each sample.
    const map = world.getMapSnapshot(id);
    const local = world.toMapPosition(id, position);
    const scale = 5 / map.grid.tileWorldSize;
    const x = local.x * scale;
    const z = local.z * scale;
    if (x < 0 || z < 0 || x >= map.grid.cols * 5 || z >= map.grid.rows * 5) return false;
    const geometry =
      id === options.mapId && options.geometry ? options.geometry : world.getMapGeometry(id);
    const support = geometry.findSupport(x, z, { belowFeet: local.y * scale + EPSILON });
    const height = support ? support.heightFeet + map.originFeet.y : -Infinity;
    return height >= minimumHeight - EPSILON && height <= position.y + EPSILON;
  });
}

function stairAttachment(world, start, route, options) {
  let best = null;
  for (let i = 1; i < route.length; i++) {
    const a = route[i - 1],
      b = route[i];
    const delta = { x: b.x - a.x, y: b.y - a.y, z: b.z - a.z };
    const square = delta.x * delta.x + delta.y * delta.y + delta.z * delta.z;
    const ratio = square
      ? Math.max(
          0,
          Math.min(
            1,
            ((start.x - a.x) * delta.x + (start.y - a.y) * delta.y + (start.z - a.z) * delta.z) /
              square
          )
        )
      : 0;
    const point = { x: a.x + delta.x * ratio, y: a.y + delta.y * ratio, z: a.z + delta.z * ratio };
    if (Math.abs(point.y - start.y) > MAX_STEP_HEIGHT_FEET + EPSILON) continue;
    const support = world.findSupportBelow(
      { ...point, y: Math.max(point.y, start.y) + MAX_STEP_HEIGHT_FEET },
      options
    );
    if (!support) continue;
    point.y = support.positionFeet.y;
    const gap = distance(start, point);
    if (gap > 5 + EPSILON || Math.abs(point.y - start.y) > MAX_STEP_HEIGHT_FEET + EPSILON) continue;
    if (!best || gap < best.gap - EPSILON) best = { point, index: i, gap };
  }
  return best;
}

export function planConnection(world, connection, mapId, localWorld, options = {}) {
  options = { mapId, ...options };
  if (!world.sharesLocation(mapId, options.mapId))
    throw new Error('Connection travel cannot cross independent locations');
  if (!point(localWorld)) throw new Error('Connection travel requires a valid creature position');
  if (options.travelMode !== undefined && !['ground', 'fly'].includes(options.travelMode))
    throw new Error('Connection travel requires a ground or flying movement mode');
  const flying = options.travelMode === 'fly';
  const ladder = connection.kind === 'ladder';
  // Inclined rails use the authored floor-to-floor path, not vertical grip stops.
  const inclinedLadder =
    ladder &&
    connection.pathFeet.some((point, i, path) => {
      if (!i) return false;
      const previous = path[i - 1];
      return (
        Math.abs(point.y - previous.y) > EPSILON &&
        Math.hypot(point.x - previous.x, point.z - previous.z) > EPSILON
      );
    });
  const physicalLadderMode =
    ladder && !inclinedLadder && !flying && world.getMovementRules().walking === 'physical';
  const dimensions =
    connection.kind === 'window' || physicalLadderMode
      ? windowCreatureDimensions(options.creatureSize)
      : { height: 5, width: 1 };
  if (connection.enabled === false) unavailable('This connection is unavailable');
  if (isHearthfoldCastleHatch(connection)) unavailable('Use the stairs to pass through the hatch');
  if (connection.kind === 'door' && connection.open !== true)
    unavailable(connection.locked ? 'This door is locked' : 'Open the closed door before crossing');
  const featureBounds = connectionFeatureBounds(world, connection, options);
  if (connection.kind === 'window' && (options.action || 'cross') === 'cross') {
    const bounds = featureBounds[0];
    const axis = connectionOpeningAxis(
      world.getMapSnapshot(connection.feature.mapId),
      connection,
      bounds
    );
    const wide = axis === 'x' ? 'z' : 'x';
    if (
      !windowCreatureFitsSize(options.creatureSize, connection.mappedWindow?.maxCreatureSize) ||
      bounds.max.y - bounds.min.y < dimensions.height - EPSILON ||
      bounds.max[wide] - bounds.min[wide] < dimensions.width - EPSILON
    )
      unavailable('This window is too small for the creature');
  }
  if (connection.kind === 'window' && !flying)
    return planWindowClimb(world, connection, mapId, localWorld, options);
  const physicalLadder = physicalLadderMode
    ? planPhysicalLadder(world, connection, mapId, localWorld, options)
    : null;
  const index = connectionEndpointIndex(world, connection, mapId, localWorld);
  let entry = endpoint(world, connection.ends[index]);
  let exit = endpoint(world, connection.ends[1 - index]);
  const start = world.toCampaignPosition(mapId, localWorld);
  let middle = index === 0 ? connection.pathFeet : [...connection.pathFeet].reverse();
  if (connection.kind === 'stairs' && !flying) {
    const route = [entry, ...middle, exit],
      attachment = stairAttachment(world, start, route, options);
    if (attachment) {
      entry = attachment.point;
      middle = route.slice(attachment.index, -1);
    }
  }
  if (flying && connection.kind !== 'stairs' && !ladder) {
    entry = world.toCampaignPosition(
      mapId,
      connectionFlightEntry(world, connection, mapId, localWorld, options)
    );
    const destinationMapId = connection.ends[1 - index].mapId;
    exit = world.toCampaignPosition(
      destinationMapId,
      connectionFlightEntry(
        world,
        connection,
        destinationMapId,
        world.toMapPosition(destinationMapId, start),
        { ...options, endpointIndex: 1 - index }
      )
    );
    if (Math.abs(entry.y - start.y) > EPSILON)
      unavailable('Fly into the clear opening elevation before crossing');
  }
  if (!physicalLadder && distance(start, entry) > 5 + EPSILON)
    unavailable('Move within 5 feet of this entrance first');
  if (
    flying &&
    connection.kind !== 'stairs' &&
    !ladder &&
    !featureBounds.some(
      (bounds) =>
        start.y >= bounds.min.y - EPSILON && start.y + dimensions.height <= bounds.max.y + EPSILON
    )
  )
    unavailable('Fly to an elevation where the creature fits through this opening');
  const flightPoint = (position) => ({
    ...position,
    y: connection.kind === 'stairs' || ladder ? position.y + start.y - entry.y : start.y,
  });
  const routeFeet =
    physicalLadder?.routeFeet ??
    [
      start,
      ...[entry, ...middle, exit].map((position) => (flying ? flightPoint(position) : position)),
    ].filter((value, i, all) => i === 0 || distance(value, all[i - 1]) > EPSILON);
  const obstacles = world.getObstacles(options);
  const compact = !flying && connection.stairProfile === COMPACT_STAIR_PROFILE;
  const stairMap = compact ? world.getMapSnapshot(connection.feature.mapId) : null;
  const stairGeometry = compact
    ? options.mapId === stairMap.id && options.geometry
      ? options.geometry
      : world.getMapGeometry(stairMap.id)
    : null;
  const occupants = (options.occupants || [])
    .filter((actor) => world.sharesLocation(actor.mapId, mapId))
    .map((actor) => {
      const position = world.toCampaignPosition(actor.mapId, actor.world);
      const other =
        connection.kind === 'window'
          ? windowCreatureDimensions(actor.creatureSize)
          : { height: 5, width: 1 };
      const radius = creatureOccupancyRadius(actor.creatureSize ?? 'medium', {
        bodyWidthFeet: other.width,
        moverWidthFeet: dimensions.width,
      });
      return {
        min: { x: position.x - radius, y: position.y + EPSILON, z: position.z - radius },
        max: {
          x: position.x + radius,
          y: position.y + other.height - EPSILON,
          z: position.z + radius,
        },
      };
    });
  let cost = 0;
  for (let i = 0; i < routeFeet.length; i++) {
    const current = routeFeet[i];
    if (!flying && !ladder && !supported(world, current, options))
      unavailable('This connection has an unsupported step or landing');
    const previous = routeFeet[Math.max(0, i - 1)];
    if (!flying && !ladder && Math.abs(current.y - previous.y) > MAX_STEP_HEIGHT_FEET + EPSILON)
      unavailable('This connection needs real stair steps rather than a free elevation jump');
    const samples = Math.max(1, Math.ceil(distance(previous, current) / 0.5));
    for (let sample = 0; !flying && !ladder && sample <= samples; sample++) {
      const ratio = sample / samples;
      if (
        !supported(
          world,
          {
            x: previous.x + (current.x - previous.x) * ratio,
            y: Math.max(previous.y, current.y),
            z: previous.z + (current.z - previous.z) * ratio,
          },
          options,
          Math.min(previous.y, current.y)
        )
      )
        unavailable('This connection crosses unsupported space');
    }
    const bottom =
      (flying || ladder ? Math.min(previous.y, current.y) : Math.max(previous.y, current.y)) +
      EPSILON;
    const body = {
      min: {
        x: Math.min(previous.x, current.x) - dimensions.width / 2,
        y: bottom,
        z: Math.min(previous.z, current.z) - dimensions.width / 2,
      },
      max: {
        x: Math.max(previous.x, current.x) + dimensions.width / 2,
        y: Math.max(previous.y, current.y) + dimensions.height - EPSILON,
        z: Math.max(previous.z, current.z) + dimensions.width / 2,
      },
    };
    let intersects = (bounds) => boundsIntersectSolid(body, bounds, 0);
    if (
      !flying &&
      connection.kind === 'door' &&
      Math.abs(previous.x - current.x) > EPSILON &&
      Math.abs(previous.z - current.z) > EPSILON
    ) {
      // The unused corners of a diagonal doorway's box are not part of the walking path.
      intersects = (solid) =>
        sweptBodyIntersectsSolid(
          previous,
          current,
          dimensions.width / 2,
          bottom,
          body.max.y,
          solid
        );
    }
    if (compact) {
      const standing = Math.max(previous.y, current.y);
      const from = campaignToMapFeet(stairMap, { ...previous, y: standing });
      const to = campaignToMapFeet(stairMap, { ...current, y: standing });
      const clearance = stairGeometry.getSweptGroundClearance(
        from,
        to,
        dimensions.width / 2,
        from.y,
        from.y + dimensions.height,
        from.y + MAX_STEP_HEIGHT_FEET
      );
      if (!clearance) unavailable('A wall or low ceiling blocks the compact staircase');
      intersects = (solid) =>
        sweptBodyIntersectsSolid(
          previous,
          current,
          dimensions.width / 2,
          stairMap.originFeet.y + clearance.bottom + EPSILON,
          stairMap.originFeet.y + clearance.top - EPSILON,
          solid
        );
    }
    if (obstacles.some(intersects))
      unavailable('A wall, closed opening or low ceiling blocks this connection');
    if (occupants.some(intersects)) unavailable('Another creature blocks this connection');
    // The run of an inclined ladder is not a separate horizontal walk.
    // Charge twice the length along the rails, and normal cost on the decks.
    cost +=
      inclinedLadder && !flying && Math.abs(previous.y - current.y) > EPSILON
        ? 2 * Math.hypot(current.x - previous.x, current.y - previous.y, current.z - previous.z)
        : distance(previous, current);
  }
  const targetMapId = physicalLadder?.targetMapId ?? connection.ends[1 - index].mapId;
  const targetWorld =
    physicalLadder?.targetWorld ??
    world.toMapPosition(targetMapId, flying ? flightPoint(exit) : exit);
  const doorway = physicalDoorwayAlignment(
    world,
    connection,
    connection.ends[index],
    connection.ends[1 - index]
  );
  let ladderFacing = null;
  if (ladder && !physicalLadder) {
    const height = Math.max(...featureBounds.map((bounds) => bounds.max.y - bounds.min.y));
    const rails = featureBounds.filter((bounds) => bounds.max.y - bounds.min.y >= height - EPSILON);
    const column = connection.pathFeet[0];
    const ahead = world.toMapPosition(targetMapId, {
      x: rails.reduce((total, rail) => total + (rail.min.x + rail.max.x) / 2, 0) / rails.length,
      y: exit.y,
      z: rails.reduce((total, rail) => total + (rail.min.z + rail.max.z) / 2, 0) / rails.length,
    });
    const origin = world.toMapPosition(targetMapId, { ...column, y: exit.y });
    ladderFacing = facingAngleFromDirection(ahead.x - origin.x, ahead.z - origin.z);
  }
  if (!flying && physicalLadder?.targetPose.kind !== 'grip') {
    const support = world.findLocalSupport(targetMapId, targetWorld, { clearanceFeet: 5 });
    if (!support || Math.abs(support.heightWorld - targetWorld.y) > EPSILON)
      unavailable('The destination grid has no safe landing');
  }
  if (physicalLadder) return physicalLadder;
  return {
    connectionId: connection.id,
    kind: connection.kind,
    targetMapId,
    targetWorld,
    routeFeet,
    ...(ladder ? { connectionMotion: 'ladder' } : {}),
    ...(ladderFacing !== null ? { targetFacingAngle: ladderFacing } : {}),
    ...doorway,
    costFeet: Math.max(0, Math.ceil(cost / 5 - EPSILON) * 5),
    ...(flying ? { travelMode: 'fly', targetPose: { kind: 'flight', world: targetWorld } } : {}),
    facingDelta:
      ((world.getMapSnapshot(targetMapId).quarterTurns - world.getMapSnapshot(mapId).quarterTurns) *
        Math.PI) /
      2,
  };
}
