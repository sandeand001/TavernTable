import {
  ConnectionUnavailableError,
  connectionEntryDistance,
  connectionFlightEntry,
  connectionGroundEntry,
} from './CampaignConnections.js';
import {
  getTokenConditions,
  getTokenFallTraits,
  getTokenMovementSettings,
  getTokenTravelMode,
} from '../entities/creatures/TokenMovement.js';
import {
  logicalPassageEndpoint,
  logicalPassageMapEndpoint,
  logicalStairLowerEntry,
  logicalStairTopEntry,
} from './CampaignLogicalPassageTravel.js';
import { INTERIOR_VERTICAL_CONNECTION_KINDS } from './InteriorLayoutPlan.js';
import { mappedWindowView } from './CampaignLogicalPassages.js';
import {
  COMPACT_STAIR_PROFILE,
  doorwayView,
  logicalDoorwayAlignment,
  physicalDoorwayAlignment,
  windowCreatureDimensions,
  windowCreatureFitsSize,
} from './CampaignConnectionGeometry.js';
import { mapFeetToLocalWorld } from './CampaignCoordinates.js';
import { isOutdoorWalkReached } from './OutdoorWallAccess.js';
import { MAX_STEP_HEIGHT_FEET } from '../config/TokenMovementConfig.js';
import { movementMetricFor } from '../entities/creatures/movement/movementRules.js';
import { createMovementTerrainResolver } from '../entities/creatures/movement/movementTerrain.js';

function denied(message, code = 'unavailable', details = {}) {
  const error = new ConnectionUnavailableError(message);
  Object.assign(error, details);
  error.code = code;
  throw error;
}

export function isPlayerCampaignView(gm) {
  const services = gm.characterServices;
  return !!(
    gm.playerInput ||
    gm.publicPlayerPresentation ||
    services?.sessionRole === 'player' ||
    services?.library?.store?.identity?.role === 'player' ||
    services?.workspace?.store?.identity?.role === 'player'
  );
}

function viewWithoutCreature(gm, option, destination, action) {
  if (isPlayerCampaignView(gm))
    return { ...option, allowed: false, reason: 'Select a creature before using this entrance.' };
  if (action !== 'cross') throw new Error('Viewing an area supports only crossing');
  if (!destination) throw new Error('The destination area is unavailable');
  return {
    ...option,
    actionLabel: 'View area',
    allowed: true,
    viewOnly: true,
    targetMapId: destination.mapId,
  };
}

function assertConnectionActor(gm, token, stationary = true, openingId = null) {
  if (!gm.campaignWorld || !gm.placedTokens.includes(token))
    throw new Error('Connection travel requires a placed campaign creature');
  if (gm.campaignMapFailure) throw gm.campaignMapFailure;
  const session = gm.characterServices.combat;
  if (
    gm.sceneAutosave?.ready === false ||
    gm.campaignViewBusy ||
    gm.characterServices.library.isSaving ||
    session?.pending ||
    session?.committing ||
    gm.terrainEngine.hasPendingStroke ||
    (stationary &&
      (session?.moves.size ||
        gm.placedTokens.some((actor) => gm.token3DAdapter.isMovementInProgress(actor))))
  )
    denied('Finish the current movement, action or map change before travelling');
  if (token.mapId !== gm.campaignMapId)
    denied('Focus this creature on its own map before travelling');
  if (
    gm.token3DAdapter.isWallAttached?.(token) &&
    token.openingHold?.openingId !== openingId &&
    !token.surfaceHold
  )
    denied('Finish the wall or ledge hold before travelling');
  if (gm.playerInput) {
    const capability = gm.playerInput.commands.availability('traverse', token.id);
    if (gm.playerInput.commands.pending) denied('Finish the current host command first');
    if (!capability.allowed)
      denied(
        capability.reason || capability.code,
        capability.code === 'movement-unavailable' ? 'insufficient-movement' : capability.code
      );
    return null;
  }
  if (!session) throw new Error('Connection travel requires a character rules service');
  if (session.active && session.activeToken !== token)
    denied('Only the creature taking its turn can travel during combat');
  if (
    token.characterSheetId &&
    gm.characterServices.library.rules.movementImpaired(
      gm.characterServices.library.get(token.characterSheetId)
    )
  )
    denied('This creature cannot move');
  if (token.flightActive) {
    const base = token.characterSheetId
      ? gm.characterServices.library.get(token.characterSheetId)
      : {
          speed: getTokenMovementSettings(token).speed,
          hp: token.hp || { current: 1 },
          conditions: getTokenConditions(token),
          fallTraits: getTokenFallTraits(token),
        };
    const permission = gm.characterServices.library.rules.flightAvailability(
      session.movementCharacter(token, base)
    );
    if (!permission.allowed) denied(permission.reason);
  }
  return session;
}

export function connectionTravelCost(plan, token) {
  if (plan.physicalMovement || plan.distanceMetric === 'physical') return plan.costFeet;
  return (
    plan.costFeet *
    (getTokenTravelMode(token) === 'ground' && getTokenConditions(token).includes('prone') ? 2 : 1)
  );
}

export function prepareConnectionTravel(
  gm,
  token,
  id,
  { action = 'cross', allowanceFeet = null } = {}
) {
  const session = assertConnectionActor(gm, token, true, id);
  const travelMode = getTokenTravelMode(token);
  const connection =
    gm.campaignWorld.getConnections().find((entry) => entry.id === id) ??
    gm.campaignWorld.getLogicalPassages?.(token.mapId)?.find((entry) => entry.id === id);
  const ladder = connection?.kind === 'ladder' && travelMode !== 'fly';
  const budgetMode = ladder ? 'climb' : travelMode;
  const climbing =
    ladder && token.characterSheetId && !gm.playerInput
      ? session.climbingMovementBudget(token)
      : null;
  let allowance =
    travelMode === 'fly'
      ? getTokenFallTraits(token).flySpeed
      : getTokenMovementSettings(token).speed;
  if (gm.playerInput) {
    allowance = gm.playerInput.movementBudget(token).remainingFeet;
  } else if (token.characterSheetId) {
    allowance = climbing
      ? climbing.allowanceFeet
      : session.active
        ? session.movementAllowance(token, travelMode)
        : session.freeMovementAllowance(token, travelMode);
  }
  if (allowanceFeet !== null) {
    if (!Number.isFinite(allowanceFeet) || allowanceFeet < 0)
      throw new Error('Connection movement requires a finite, non-negative allowance');
    allowance = Math.min(allowance, allowanceFeet);
  }
  const options = {
    mapId: gm.campaignMapId,
    geometry: gm.terrainEngine.geometry,
    creatureSize: token.creatureSize || 'medium',
    distanceMetric: movementMetricFor(gm, token),
    coverBounds: gm.placeableMeshPool?.targetingCoverBounds() ?? null,
    sourcePlaceables: gm.terrainManager?.placeables ?? null,
    occupants: gm.placedTokens.filter((actor) => actor !== token),
    travelMode,
    prone: getTokenConditions(token).includes('prone'),
    action,
    openingHold: token.openingHold?.openingId,
    surfaceGrip: token.surfaceHold,
    allowanceFeet: allowance,
    ...(climbing ? { groundAllowanceFeet: Math.min(climbing.groundAllowanceFeet, allowance) } : {}),
    ...(ladder ? { movementTerrain: createMovementTerrainResolver(gm)() } : {}),
  };
  const logical = gm.campaignWorld
    .getLogicalPassages?.(token.mapId)
    ?.some((entry) => entry.id === id);
  const outdoor = gm.campaignWorld
    .getOutdoorWalkAccesses?.(token.mapId)
    .some((entry) => entry.id === id);
  const plan = outdoor
    ? gm.campaignWorld.planOutdoorWalkAccess(id, token, options)
    : logical
      ? gm.campaignWorld.planLogicalPassage(id, token.mapId, token.world, {
          ...options,
          getTerrainHeight: (x, y) => gm.terrainEngine.getHeightAt(x, y),
          elevationUnit: gm.spatial?.elevationUnit,
        })
      : gm.campaignWorld.planConnection(id, token.mapId, token.world, options);
  if (
    plan.kind === 'window' &&
    travelMode === 'ground' &&
    action !== 'drop' &&
    getTokenConditions(token).includes('prone')
  )
    denied('Stand up before climbing through an opening.');
  const costFeet = connectionTravelCost(plan, token);
  if (costFeet > allowance + 1e-6)
    denied(
      `This route needs ${costFeet} ft; only ${allowance} ft remains`,
      'insufficient-movement',
      { costFeet, allowanceFeet: allowance }
    );
  return {
    ...plan,
    costFeet,
    travelMode,
    budgetMode,
    free: gm.playerInput
      ? !gm.playerInput.commands.getState().gameplay.turn?.active
      : !session.active,
  };
}

function actionLabel(connection, token, mapId, action) {
  if (action === 'up') return 'Climb up';
  if (action === 'down') return 'Climb down';
  if (action === 'drop') return 'Let go';
  if (token?.flightActive) return 'Fly through';
  if (connection.kind === 'window')
    return mapId === connection.outsideMapId ? 'Climb in' : 'Climb out';
  return connection.kind === 'stairs'
    ? 'Use stairs'
    : connection.kind === 'ladder'
      ? 'Use ladder'
      : connection.kind === 'opening'
        ? 'Go through'
        : 'Enter';
}

function supportedGroundApproach(gm, point) {
  const mapId = gm.campaignMapId;
  const unit = gm.campaignWorld.getMapSnapshot(mapId).grid.tileWorldSize / 5;
  const support = gm.campaignWorld.findLocalSupport(
    mapId,
    { ...point, y: point.y + MAX_STEP_HEIGHT_FEET * unit },
    { geometry: gm.terrainEngine.geometry, clearanceFeet: 5 }
  );
  if (!support)
    throw new ConnectionUnavailableError('The entrance has no clear supported approach');
  return { ...point, y: support.heightWorld };
}

function onCompactFlight(gm, token, connection) {
  if (connection.stairProfile !== COMPACT_STAIR_PROFILE || token.flightActive) return false;
  const support = gm.campaignWorld.findLocalSupport(token.mapId, token.world, {
    geometry: gm.terrainEngine.geometry,
    clearanceFeet: 5,
  });
  return (
    !!support &&
    Math.abs(support.heightWorld - token.world.y) < 1e-5 &&
    (support.id.startsWith(`${connection.id}:step-`) || support.id === `${connection.id}:landing`)
  );
}

function logicalPassageOption(gm, token, passage, action) {
  const mapId = gm.campaignMapId;
  const portal = passage.kind === 'portal';
  const manualMovementCost = passage.kind === 'rope';
  const source =
    (portal ? passage.ends?.[0] : passage.ends?.find((end) => end.mapId === mapId)) || passage;
  const destination = portal ? passage.ends?.[1] : passage.ends?.find((end) => end.mapId !== mapId);
  const vertical = INTERIOR_VERTICAL_CONNECTION_KINDS.includes(passage.kind);
  const window =
    passage.version === 6 && passage.kind === 'window'
      ? mappedWindowView(gm.campaignWorld, passage, mapId)
      : passage.kind === 'window'
        ? passage.window
        : null;
  const labels = {
    stairs: ['stairs', 'Use'],
    'spiral-stairs': ['spiral stairs', 'Use'],
    ladder: ['ladder', 'Climb'],
    rope: ['rope', 'Use'],
    ramp: ['ramp', 'Use'],
    'trap-door': ['trap door', 'Use'],
  };
  const [name, label] = vertical
    ? labels[passage.kind]
    : window
      ? ['window', token?.flightActive ? 'Fly through' : window.exterior ? 'Climb in' : 'Climb out']
      : portal
        ? ['portal', 'Use']
        : [passage.kind === 'door' ? 'door' : 'passage', 'Go through'];
  const option = {
    name,
    kind: window
      ? 'window'
      : passage.stairProfile === COMPACT_STAIR_PROFILE
        ? 'stairs'
        : 'logical-passage',
    targetName: destination
      ? gm.campaignWorld.getMapSnapshot(destination.mapId).name
      : 'another area',
    actionLabel: label,
    ...(manualMovementCost ? { manualMovementCost: true } : {}),
  };
  if (!token) {
    const view = viewWithoutCreature(gm, option, destination, action);
    if (!view.allowed) return view;
    const map = gm.campaignWorld.getMapSnapshot(destination.mapId);
    if (portal || destination.landingFeet)
      return { ...view, targetWorld: logicalPassageEndpoint(map, destination).world };
    if (passage.kind === 'door')
      return {
        ...view,
        doorway: doorwayView(
          logicalDoorwayAlignment(
            passage,
            source,
            destination,
            gm.campaignWorld.getMapSnapshot(mapId),
            map
          )
        ),
        targetWorld: logicalPassageMapEndpoint(gm.campaignWorld, passage, map, destination).world,
      };
    return view;
  }
  if (['door', 'trap-door'].includes(passage.kind) && passage.open !== true)
    return { ...option, allowed: false, reason: 'The door is closed.' };
  try {
    assertConnectionActor(gm, token, false, passage.id);
    if (
      window &&
      action !== 'drop' &&
      !token.flightActive &&
      getTokenConditions(token).includes('prone')
    )
      denied('Stand up before climbing through an opening.');
    if (['down', 'drop'].includes(action)) {
      if (!window?.exterior || (token.openingHold?.openingId !== passage.id && !token.surfaceHold))
        denied('Climbing down or letting go requires an exterior window hold.');
      if (gm.playerInput && action === 'drop') {
        const capability = gm.playerInput.commands.availability('flight.drop', token.id);
        if (!capability.allowed) denied(capability.reason || capability.code);
      }
      const plan = gm.playerInput
        ? gm.campaignWorld.planConnection(passage.id, mapId, token.world, {
            mapId,
            geometry: gm.terrainEngine.geometry,
            creatureSize: token.creatureSize || 'medium',
            action,
            openingHold: token.openingHold?.openingId,
            surfaceGrip: token.surfaceHold,
            allowanceFeet: gm.playerInput.movementBudget(token).remainingFeet,
            occupants: gm.placedTokens.filter((actor) => actor !== token),
          })
        : prepareConnectionTravel(gm, token, passage.id, { action });
      return {
        ...option,
        allowed: true,
        costFeet: plan.costFeet,
        actionLabel: plan.actionLabel,
        ...(plan.fall ? { fallDistanceFeet: plan.fall.distanceFeet } : {}),
      };
    }
    if (action !== 'cross') denied('This passage supports only crossing');
    if (passage.stairProfile === COMPACT_STAIR_PROFILE || passage.openingFeet) {
      const map = gm.campaignWorld.getMapSnapshot(mapId);
      const point = mapFeetToLocalWorld(map, passage.pointFeet);
      const distanceFeet =
        (Math.max(...['x', 'y', 'z'].map((axis) => Math.abs(token.world[axis] - point[axis]))) *
          5) /
        map.grid.tileWorldSize;
      if (distanceFeet > 5 + 1e-6 && !onCompactFlight(gm, token, passage))
        return {
          ...option,
          allowed: false,
          reason: 'Approach the entrance first.',
          approach: { point, normal: { x: 0, y: 1, z: 0 } },
        };
      return {
        ...option,
        allowed: true,
        hostValidated: true,
        actionLabel: passage.openingFeet ? 'Enter' : 'Use stairs',
      };
    }
    if (
      (source.landingFeet || ['stairs', 'spiral-stairs', 'ramp'].includes(passage.kind)) &&
      !token.flightActive &&
      movementMetricFor(gm, token) === 'physical'
    ) {
      if (gm.playerInput)
        return { ...option, allowed: true, hostValidated: true, actionLabel: 'Walk stairs' };
      const plan = prepareConnectionTravel(gm, token, passage.id, { action });
      return { ...option, allowed: true, costFeet: plan.costFeet, actionLabel: 'Walk stairs' };
    }
    const map = gm.campaignWorld.getMapSnapshot(mapId);
    const body = window ? windowCreatureDimensions(token.creatureSize) : null;
    if (
      window &&
      (!windowCreatureFitsSize(token.creatureSize, window.maxCreatureSize) ||
        window.heightFeet < body.height - 1e-6 ||
        window.widthFeet < body.width - 1e-6)
    )
      denied('This window is too small for the creature.');
    let entry = logicalPassageMapEndpoint(
      gm.campaignWorld,
      passage,
      map,
      source,
      (x, y) => gm.terrainEngine.getHeightAt(x, y),
      gm.spatial?.elevationUnit
    ).world;
    if (window) {
      entry.x = (window.approachFeet.x * map.grid.tileWorldSize) / 5;
      entry.z = (window.approachFeet.z * map.grid.tileWorldSize) / 5;
    }
    const flight = gm.campaignWorld.getPlannedStairLayout?.(passage.id);
    if (flight?.lowerMapId === mapId) entry = logicalStairLowerEntry(map, flight, entry.y).world;
    else if (passage.stairEntry) {
      entry.x = (passage.stairEntry.x * map.grid.tileWorldSize) / 5;
      entry.z = (passage.stairEntry.z * map.grid.tileWorldSize) / 5;
    }
    const top =
      passage.stairTop ||
      (flight?.lowerMapId === mapId
        ? {
            ...flight.lowerPath.at(-2),
            y: flight.lowerPath.at(-2).y + (entry.y * 5) / map.grid.tileWorldSize,
          }
        : null);
    const topEntry =
      !token.flightActive && top ? logicalStairTopEntry(map, token.world, top, entry.y) : null;
    const fromTop = !!topEntry;
    if (topEntry) entry = topEntry.world;
    if (token.flightActive) entry.y = token.world.y;
    else if (!window) entry = supportedGroundApproach(gm, entry);
    const scale = 5 / map.grid.tileWorldSize;
    const axes =
      source.heightFeet !== undefined && !token.flightActive ? ['x', 'z'] : ['x', 'y', 'z'];
    let distance = Math.max(
      ...axes.map((axis) => Math.abs(token.world[axis] - entry[axis]) * scale)
    );
    if (window && !window.exterior && !token.flightActive) {
      const normal = ['north', 'south'].includes(source.side) ? 'z' : 'x';
      const along = normal === 'x' ? 'z' : 'x';
      const startAlong = token.world[along] * scale;
      const targetAlong = Math.max(
        window.centerFeet - window.widthFeet / 2 + body.width / 2,
        Math.min(window.centerFeet + window.widthFeet / 2 - body.width / 2, startAlong)
      );
      distance = Math.max(
        Math.abs(token.world[normal] - entry[normal]) * scale,
        Math.abs(startAlong - targetAlong),
        Math.abs(token.world.y - entry.y) * scale
      );
    }
    let directSupportedApproach = false;
    if (window?.exterior && !token.flightActive && !token.openingHold && !token.surfaceHold) {
      const normal = ['north', 'south'].includes(source.side) ? 'z' : 'x';
      const nearFace =
        Math.abs(token.world[normal] * scale - window.faceFeet) <= body.width / 2 + 0.1 + 1e-6;
      const elevated = token.world.y * scale > source.heightFeet + 1e-6;
      if ((nearFace || elevated) && distance <= 5 + 1e-6) {
        const physical = gm.campaignWorld.toCampaignPosition(mapId, token.world);
        const support = gm.campaignWorld.findSupportBelow(physical, {
          mapId,
          geometry: gm.terrainEngine.geometry,
        });
        if (support && Math.abs(support.positionFeet.y - physical.y) <= 1e-6) {
          distance = 0;
          directSupportedApproach = true;
        }
      }
    }
    if (
      distance > 5 + 1e-6 ||
      (!token.flightActive &&
        !window &&
        !fromTop &&
        Math.abs(token.world.y - entry.y) * scale > 1e-5)
    )
      return {
        ...option,
        allowed: false,
        reason: 'Approach the entrance first.',
        approach: { point: entry, normal: { x: 0, y: 1, z: 0 } },
      };
    if (!gm.playerInput) {
      const plan = prepareConnectionTravel(gm, token, passage.id, { action });
      if (
        window &&
        plan.targetMapId === token.mapId &&
        ['ledge', 'grip'].includes(plan.targetPose?.kind)
      ) {
        const climb = gm.token3DAdapter.getClimbTowardOpeningOption(
          token,
          passage.id,
          plan.targetPose
        );
        if (!climb.allowed) denied(climb.reason);
        return {
          ...option,
          allowed: true,
          costFeet: climb.costFeet,
          actionLabel: plan.actionLabel,
        };
      }
      return {
        ...option,
        allowed: true,
        costFeet: plan.costFeet,
        actionLabel: plan.actionLabel || option.actionLabel,
      };
    }
    if (vertical && !Number.isSafeInteger(passage.floorDistanceFeet))
      throw new Error('The floor connection movement cost is unavailable');
    const crossing =
      portal || manualMovementCost
        ? 0
        : fromTop
          ? 5
          : vertical && getTokenTravelMode(token) === 'ground' && passage.kind === 'ladder'
            ? passage.floorDistanceFeet * 2
            : vertical
              ? (passage.travelCostFeet ?? passage.floorDistanceFeet)
              : 5;
    let baseCost = manualMovementCost
      ? 0
      : crossing + Math.max(0, Math.ceil(distance / 5 - 1e-6) * 5);
    let actionLabel = option.actionLabel;
    if (window && !window.exterior && !token.flightActive) {
      const rise = Math.max(0, window.sillFeet - body.height - source.heightFeet);
      if (rise > 1e-6) {
        const normal = ['north', 'south'].includes(source.side) ? 'z' : 'x';
        const sign = ['north', 'west'].includes(source.side) ? 1 : -1;
        const face = window.insideFaceFeet ?? window.faceFeet + sign * 0.5;
        const footDistance = Math.abs(window.approachFeet[normal] - face - (sign * body.width) / 2);
        baseCost = Math.ceil((distance + footDistance + 2 * rise + crossing) / 5 - 1e-6) * 5;
      }
    }
    if (window?.exterior && !token.flightActive) {
      const currentHeight = (token.world.y * 5) / map.grid.tileWorldSize;
      const gripHeight = window.sillFeet - body.height;
      const climb = Math.max(0, gripHeight - currentHeight);
      const normal = ['north', 'south'].includes(source.side) ? 'z' : 'x';
      const along = normal === 'x' ? 'z' : 'x';
      const scale = 5 / map.grid.tileWorldSize;
      const startAlong = token.world[along] * scale;
      const targetAlong = Math.max(
        window.centerFeet - window.widthFeet / 2 + body.width / 2,
        Math.min(window.centerFeet + window.widthFeet / 2 - body.width / 2, startAlong)
      );
      let prefix = 0;
      if (token.openingHold || token.surfaceHold) {
        const startNormal = token.world[normal] * scale;
        const sign = Math.sign(window.approachFeet[normal] - window.faceFeet);
        const gripNormal = window.faceFeet + sign * (body.width / 2);
        const withinOpening =
          startAlong >= window.centerFeet - window.widthFeet / 2 + body.width / 2 - 1e-6 &&
          startAlong <= window.centerFeet + window.widthFeet / 2 - body.width / 2 + 1e-6;
        const contact = {
          [normal]: window.centerNormalFeet,
          [along]: startAlong,
        };
        const hand = currentHeight + body.height - 1e-6;
        const directWall =
          contact.x >= 0 &&
          contact.z >= 0 &&
          contact.x < map.grid.cols * 5 &&
          contact.z < map.grid.rows * 5 &&
          gm.terrainEngine.geometry
            .getSolidSpansAt(contact.x, contact.z)
            .some((span) => span.bottom <= hand && span.top >= window.sillFeet - 1e-6);
        if (
          withinOpening &&
          Math.abs(startNormal - gripNormal) <= 2 &&
          currentHeight <= gripHeight + 1e-6 &&
          directWall
        )
          prefix = 2 * climb;
        else if (currentHeight < gripHeight - 1e-6)
          prefix =
            2 * Math.abs(startAlong - window.approachFeet[along]) +
            2 * climb +
            2 * Math.abs(window.approachFeet[along] - targetAlong);
        else
          prefix =
            2 *
            Math.max(
              Math.abs(startNormal - gripNormal),
              Math.abs(startAlong - targetAlong),
              Math.abs(currentHeight - gripHeight)
            );
        baseCost = Math.ceil((prefix + 5) / 5 - 1e-6) * 5;
      } else if (climb > 1e-6) {
        const outsideNormal = directSupportedApproach
          ? token.world[normal] * scale
          : window.approachFeet[normal];
        const outsideAlong = directSupportedApproach ? startAlong : window.approachFeet[along];
        const wallDistance = Math.abs(outsideNormal - window.faceFeet);
        const alignment = Math.max(0, wallDistance - body.width / 2);
        const lateral = 2 * Math.abs(outsideAlong - targetAlong);
        prefix = distance + alignment + 2 * climb + lateral;
        baseCost = Math.ceil((prefix + 5) / 5 - 1e-6) * 5;
      }
      if (prefix > 1e-6) {
        const remaining = gm.playerInput.movementBudget(token).remainingFeet;
        if (baseCost > remaining + 1e-6 && remaining >= 5) {
          baseCost = Math.floor(remaining / 5) * 5;
          actionLabel = 'Climb toward window';
        }
      }
    }
    const costFeet =
      getTokenTravelMode(token) === 'ground' && getTokenConditions(token).includes('prone')
        ? baseCost * 2
        : baseCost;
    if (!Number.isSafeInteger(costFeet))
      throw new Error('The floor connection movement cost is invalid');
    const allowanceFeet = gm.playerInput.movementBudget(token).remainingFeet;
    if (costFeet > allowanceFeet + 1e-6)
      denied('Not enough movement.', 'insufficient-movement', { costFeet, allowanceFeet });
    return { ...option, allowed: true, costFeet, actionLabel };
  } catch (error) {
    if (!(error instanceof ConnectionUnavailableError)) throw error;
    return {
      ...option,
      allowed: false,
      reason: error.message,
      insufficientMovement: error.code === 'insufficient-movement',
      ...(Number.isFinite(error.costFeet) ? { costFeet: error.costFeet } : {}),
    };
  }
}

function outdoorWalkOption(gm, token, access, action) {
  const option = {
    kind: 'outdoor-access',
    name: access.name,
    targetName: access.name,
    actionLabel: 'Climb',
  };
  if (!token || action === 'view') {
    if (isPlayerCampaignView(gm))
      return { ...option, allowed: false, reason: 'Select your active assigned creature' };
    const map = gm.campaignWorld.getMap(access.viewMapId),
      unit = map.grid.tileWorldSize / 5;
    return {
      ...option,
      allowed: true,
      viewOnly: true,
      actionLabel: 'View',
      targetMapId: access.viewMapId,
      targetWorld: Object.fromEntries(
        ['x', 'y', 'z'].map((axis) => [axis, access.viewPointFeet[axis] * unit])
      ),
    };
  }
  if (action === 'step-off-inside' || action === 'step-off-outside') {
    const side = action === 'step-off-inside' ? 'inside' : 'outside';
    const step = gm.token3DAdapter.getWallStepOffOption(token, access.id, side);
    return {
      ...option,
      ...step,
      actionLabel: side === 'inside' ? 'Step off inside' : 'Step off outside',
    };
  }
  try {
    assertConnectionActor(gm, token, false, access.id);
    if (gm.playerInput && access.detail) {
      const arrived = isOutdoorWalkReached(token, access, gm.spatial.tileWorldSize);
      if (arrived) {
        const remaining = gm.playerInput.movementBudget(token).remainingFeet;
        if (remaining < 5)
          denied('At least 5 feet of movement remains required', 'insufficient-movement');
        return { ...option, allowed: true, actionLabel: 'Enter', costFeet: 5 };
      }
    }
    const plan = prepareConnectionTravel(gm, token, access.id);
    return {
      ...option,
      allowed: true,
      costFeet: plan.costFeet,
      actionLabel: {
        climb: 'Climb',
        fly: 'Fly to',
        walk: 'Walk to',
        enter: 'Enter',
      }[plan.outdoorAccess.operation],
    };
  } catch (error) {
    if (!(error instanceof ConnectionUnavailableError)) throw error;
    return {
      ...option,
      allowed: false,
      reason: error.message,
      insufficientMovement: error.code === 'insufficient-movement',
    };
  }
}

export function getConnectionTravelOption(gm, token, id, { action = 'cross' } = {}) {
  const outdoor = gm.campaignWorld
    .getOutdoorWalkAccesses?.(gm.campaignMapId)
    .find((entry) => entry.id === id);
  if (outdoor) return outdoorWalkOption(gm, token, outdoor, action);
  const passage = gm.campaignWorld
    .getLogicalPassages?.(gm.campaignMapId)
    ?.find((entry) => entry.id === id);
  if (passage) return logicalPassageOption(gm, token, passage, action);
  const connection = gm.campaignWorld.getConnections().find((entry) => entry.id === id);
  if (!connection) throw new Error('The map connection no longer exists');
  const source = connection.ends.find((end) => end.mapId === gm.campaignMapId);
  if (!source) throw new Error('The connection is not on the viewed map');
  const destination = connection.ends.find((end) => end !== source);
  const target = gm.campaignWorld.getMapSnapshot(destination.mapId);
  const option = {
    name: connection.name,
    kind: connection.kind,
    targetName: target.name,
    actionLabel: actionLabel(connection, token, source.mapId, action),
  };
  if (!token) {
    const view = viewWithoutCreature(gm, option, destination, action);
    if (!view.allowed) return view;
    const doorway = physicalDoorwayAlignment(gm.campaignWorld, connection, source, destination);
    if (!doorway && !['stairs', 'ladder'].includes(connection.kind)) return view;
    return {
      ...view,
      ...(doorway ? { doorway: doorwayView(doorway) } : {}),
      targetWorld: mapFeetToLocalWorld(target, destination.positionFeet),
    };
  }
  try {
    assertConnectionActor(gm, token, false, id);
    if (connection.enabled === false) denied('This connection is unavailable');
    if (gm.playerInput && connection.kind === 'ladder')
      return { ...option, allowed: true, hostValidated: true };
    if (
      connection.kind === 'ladder' &&
      !token.flightActive &&
      movementMetricFor(gm, token) === 'physical'
    ) {
      const plan = prepareConnectionTravel(gm, token, connection.id, { action });
      return {
        ...option,
        allowed: true,
        costFeet: plan.costFeet,
        actionLabel: plan.actionLabel || option.actionLabel,
        targetName: gm.campaignWorld.getMap(plan.targetMapId).name,
      };
    }
    let approachPoint = token.flightActive
      ? connectionFlightEntry(gm.campaignWorld, connection, source.mapId, token.world, {
          mapId: gm.campaignMapId,
          geometry: gm.terrainEngine.geometry,
          creatureSize: token.creatureSize || 'medium',
        })
      : connectionGroundEntry(gm.campaignWorld, connection, source.mapId, token.world, {
          mapId: gm.campaignMapId,
          geometry: gm.terrainEngine.geometry,
          creatureSize: token.creatureSize || 'medium',
        });
    if (!token.flightActive && connection.kind !== 'window')
      approachPoint = supportedGroundApproach(gm, approachPoint);
    if (
      !token.openingHold &&
      !token.surfaceHold &&
      !onCompactFlight(gm, token, connection) &&
      (connectionEntryDistance(gm.campaignWorld, connection, source.mapId, token.world, {
        travelMode: getTokenTravelMode(token),
        mapId: gm.campaignMapId,
        geometry: gm.terrainEngine.geometry,
        creatureSize: token.creatureSize || 'medium',
      }) >
        (connection.kind === 'ladder' &&
        !token.flightActive &&
        movementMetricFor(gm, token) === 'physical'
          ? 0.05
          : 5) +
          1e-6 ||
        Math.abs(approachPoint.y - token.world.y) > 1e-6)
    ) {
      return {
        ...option,
        allowed: false,
        reason: 'Approach the entrance first.',
        approach: {
          point: approachPoint,
          normal: { x: 0, y: 1, z: 0 },
        },
      };
    }
    const plan = prepareConnectionTravel(gm, token, connection.id, { action });
    let costFeet = plan.costFeet;
    if (
      plan.kind === 'window' &&
      plan.targetMapId === token.mapId &&
      ['ledge', 'grip'].includes(plan.targetPose?.kind) &&
      action !== 'down'
    ) {
      const climb = gm.token3DAdapter.getClimbTowardOpeningOption(
        token,
        connection.id,
        plan.targetPose
      );
      if (!climb.allowed) denied(climb.reason);
      costFeet = climb.costFeet;
    }
    return {
      ...option,
      costFeet,
      allowed: true,
      actionLabel: plan.actionLabel || option.actionLabel,
      targetName: gm.campaignWorld.getMapSnapshot(plan.targetMapId).name,
      ...(plan.fall ? { fallDistanceFeet: plan.fall.distanceFeet } : {}),
    };
  } catch (error) {
    if (!(error instanceof ConnectionUnavailableError)) throw error;
    return {
      ...option,
      allowed: false,
      reason: error.message,
      insufficientMovement: error.code === 'insufficient-movement',
      ...(Number.isFinite(error.costFeet) ? { costFeet: error.costFeet } : {}),
      ...(error.approach ? { approach: error.approach } : {}),
    };
  }
}

export function getConnectionTraversalActions(gm, token, id) {
  const actions = token?.surfaceHold?.connectionId === id ? ['up', 'down'] : ['cross'];
  const outdoor = gm.campaignWorld
    .getOutdoorWalkAccesses?.(gm.campaignMapId)
    .find((access) => access.id === id);
  if (token && outdoor?.stepOffFeet) actions.push('step-off-inside', 'step-off-outside');
  if (
    token &&
    !isPlayerCampaignView(gm) &&
    gm.campaignWorld.getOutdoorWalkAccesses?.(gm.campaignMapId).some((entry) => entry.id === id)
  )
    actions.push('view');
  const passage = gm.campaignWorld
    .getLogicalPassages?.(gm.campaignMapId)
    ?.find((entry) => entry.id === id);
  const connection = gm.campaignWorld.getConnections().find((entry) => entry.id === id);
  if (
    (passage?.kind === 'window' || connection?.kind === 'window') &&
    (token?.openingHold?.openingId === id || token?.surfaceHold)
  )
    actions.push('down', 'drop');
  return actions.map((action) => ({
    ...getConnectionTravelOption(gm, token, id, { action }),
    action,
  }));
}
