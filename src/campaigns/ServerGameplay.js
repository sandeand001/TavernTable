import CampaignWorld, { focusCampaignSceneView } from './CampaignWorld.js';
import CombatSession from '../entities/characters/CombatSession.js';
import { setCharacterCondition } from '../entities/characters/CharacterConditions.js';
import { createMovementMediaContext, waterRequiresSwimming } from '../terrain/MovementMedia.js';
import { planSurfaceClimb, openingSurfaceGrip } from './CampaignSurfaceClimb.js';
import { planSurfaceClimbApproach } from './CampaignSurfaceApproach.js';
import {
  postureChangeAvailability,
  proneConditionClearance,
} from '../entities/creatures/movement/postureClearance.js';
import {
  createMediumMovementContext,
  planMediumTransition,
  planPhysicalMediumMovement,
} from '../entities/creatures/movement/physicalMediumMovement.js';
import {
  getTokenConditions,
  getTokenMovementSettings,
  linkTokenCharacter,
  facingAngleFromDirection,
  buildMovementRange,
  getMovementRoute,
  setTokenMovementSettings,
  closestMovementCandidate,
  creatureBodyDimensions,
  getTokenBodyDimensions,
  groundMovementCostMultiplier,
  movementTerrainPolicy,
  getTokenMovementBudgetMode,
  getTokenTravelMode,
  squeezingMovementTax,
} from '../entities/creatures/TokenMovement.js';
import { encodeScene } from './CampaignScene.js';
import { buildSurfaceRange, getSurfaceRoute } from '../terrain/SurfaceNavigation.js';
import {
  planPhysicalSurfaceMovement,
  PhysicalRouteUnavailableError,
  physicalSurfaceRoute,
  physicalTrajectory,
} from '../entities/creatures/movement/physicalSurfaceMovement.js';
import {
  MAX_STEP_HEIGHT_FEET,
  FLIGHT_TAKEOFF_FEET,
  FLIGHT_ELEVATION_STEPS,
} from '../config/TokenMovementConfig.js';
import { movementSpeed } from '../rules/flight.js';
import { boundsIntersectSolid } from '../terrain/ConvexGeometry.js';
import { playerCreatureVisibility } from './CreatureVisibility.js';
import ServerTargeting from './ServerTargeting.js';
import { getCharacterDefinition, supportsVisualAction } from '../config/CharacterCatalog.js';
import { stowedWeaponMount } from '../config/WeaponVisualCatalog.js';
import { PLAYER_DICE_DEFAULT_COLOR } from '../config/PlayerDiceCatalog.js';
import { PLAYER_COMMAND_KINDS } from './PlayerCommandProtocol.js';
import { fallingDice } from '../rules/falling.js';
import { ConnectionUnavailableError } from './CampaignConnections.js';
import { doorwayView } from './CampaignConnectionGeometry.js';
import {
  movementOccupants,
  navigationGeometry,
  unmeasuredMovementCells,
} from '../entities/creatures/movement/surfaceGeometry.js';
import {
  physicalFlightRoute,
  planPhysicalFlightMovement,
} from '../entities/creatures/movement/physicalFlightMovement.js';
import {
  campaignLandingForSupport,
  combatTargetMatchesScene,
  receiptVisualPresentation,
  sceneActorPlacement,
} from '../scene/token-adapter/SavedPlacements.js';
import { getManualAction } from '../config/HumanoidActionCatalog.js';
import { nearbyDoors } from './CampaignDoors.js';
import { findCoverWall, coverDestination } from './CampaignCover.js';
import { COVER_POSES } from '../config/token-adapter/CoverMetrics.js';
import { connectionTravelCost } from './CampaignTravel.js';
import { mapLocationId } from './CampaignLocations.js';
import { combatVisualForUse } from '../entities/characters/combat/ActionVisuals.js';
import { postActionRolls } from '../entities/characters/combat/HitDamage.js';
import { spellSaveRequest, spellSaveRoll } from '../entities/characters/combat/SpellImpacts.js';
import { canReplayAttackFrom } from '../entities/characters/combat/AttackSeries.js';
import {
  defenceRequestFor,
  pendingBladeDefence,
} from '../entities/characters/combat/DefensiveDecisions.js';
import { blocksCreatureMovement, movementCellBlocker } from '../terrain/PlaceableCollision.js';
import {
  furnitureAtFloor,
  furnitureTraversal,
  placedFurniture,
} from '../entities/creatures/FurnitureNavigation.js';
import {
  availableBunks,
  placedBunk,
  sameBunkBed,
  validBunk,
} from '../entities/creatures/BunkOccupancy.js';
import { placementPose } from './CharacterPlacementGeometry.js';
import {
  logicalPassageLandingOccupied,
  requiresLogicalLandingClearance,
} from './CampaignLogicalPassageTravel.js';
import {
  movementDifficultTerrainAreas,
  createMovementTerrainResolver,
} from '../entities/creatures/movement/movementTerrain.js';
import { isOutdoorWalkReached } from './OutdoorWallAccess.js';

const copy = (value) => JSON.parse(JSON.stringify(value));

function followMovedCreature(scene, moved, doorway = undefined) {
  if (
    scene.version === 3 &&
    scene.view.focusTokenId === moved.id &&
    scene.view.mapId !== moved.mapId
  )
    scene.view = focusCampaignSceneView(
      scene.view,
      moved.id,
      moved.mapId,
      moved.pose.world,
      doorway
    );
}

function canPlayerEmote(saved, character, library, world) {
  const map = world.getMap(saved.mapId ?? 'map-main');
  const tile = map.grid.tileWorldSize;
  const usingFurniture =
    saved.pose.bunk ||
    placedFurniture(map).some(
      (target) =>
        Math.floor(target.floor.x / tile) === saved.gridX &&
        Math.floor(target.floor.z / tile) === saved.gridY &&
        Math.abs(target.floor.y - saved.pose.world.y) <= tile * 0.05
    );
  return (
    saved.pose.kind === 'ground' &&
    !usingFurniture &&
    !library.rules.movementImpaired(character) &&
    !character.conditions.includes('prone')
  );
}

function conditionAvailability(actor, combat, activeAssigned, status = null) {
  if (!activeAssigned)
    return {
      allowed: false,
      code: 'actor-forbidden',
      reason: 'Choose your active assigned creature',
    };
  status ??= combat.status(actor);
  if (status.active && !status.isTurn)
    return { allowed: false, code: 'not-your-turn', reason: "Wait for this creature's turn" };
  if (status.busy || status.queuedAttacks || combat.hasPendingDefence())
    return {
      allowed: false,
      code: 'condition-busy',
      reason: 'Finish the current action, movement or save before editing conditions',
    };
  if (['wall', 'grip', 'ledge'].includes(actor.pose.kind))
    return {
      allowed: false,
      code: 'condition-pose',
      reason: 'Leave the wall or ledge before editing conditions',
    };
  return { allowed: true, code: 'allowed', reason: null };
}

export function gameplayError(message, code, status = 422) {
  return Object.assign(new Error(message), { code, status });
}

export function gameplayRuntime(
  scene,
  library,
  undo = new Map(),
  world = CampaignWorld.fromScene(scene, { ruleset: library.ruleset, library })
) {
  const runtime = {
    world,
    ...combatRuntime(scene, library, undo, (actor) => world.getLocationId(actor.mapId)),
  };
  runtime.combat.standingClearance = (actor, character) =>
    postureChangeAvailability(postureGeometryContext(runtime, actor), actor, {
      standing: true,
      character,
    });
  return runtime;
}

function postureGeometryContext(runtime, actor) {
  const map = runtime.world.getMapSnapshot(actor.mapId);
  return {
    campaignWorld: runtime.world,
    campaignMapId: actor.mapId,
    placedTokens: runtime.actors,
    spatial: { tileWorldSize: map.grid.tileWorldSize },
    terrainEngine: { geometry: runtime.world.getMapGeometry(actor.mapId) },
  };
}

function combatRuntime(scene, library, undo, getLocationId) {
  const actors = scene.creatures.map((saved) => {
    const actor = {
      id: saved.id,
      name: saved.name,
      type: saved.type,
      allegiance: saved.allegiance || 'neutral',
      creatureType: saved.creatureType || 'humanoid',
      creatureSize: saved.creatureSize || 'medium',
      mapId: scene.version === 3 ? saved.mapId : 'map-main',
      gridX: saved.gridX,
      gridY: saved.gridY,
      world: { ...saved.pose.world },
      facingAngle: saved.facingAngle,
      pose: saved.pose,
      movementSettings: { ...saved.movement },
      flightActive: saved.pose.kind === 'flight',
      swimActive: saved.pose.kind === 'swim',
      burrowActive: saved.pose.kind === 'burrow',
      ...(saved.pose.kind === 'grip' ? { surfaceHold: copy(saved.pose.grip) } : {}),
      ...(saved.pose.bunk ? { bunk: copy(saved.pose.bunk) } : {}),
    };
    if (saved.characterId) linkTokenCharacter(actor, library, saved.characterId);
    return actor;
  });
  const combat = new CombatSession({
    library,
    hasToken: (actor) => actors.includes(actor),
    getTokens: () => actors,
    getLocationId,
  });
  combat.restore(scene.combat, actors);
  for (const actor of actors) {
    const entries = undo.get(actor.id);
    if (!entries?.length) continue;
    const history = combat.histories.get(actor.characterSheetId) || [];
    if (entries.some((entry) => entry.characterId !== actor.characterSheetId))
      throw new Error('The server Undo receipts no longer match the assigned character');
    const retained = entries.filter((entry) =>
      history.some((row) => row.sequence === entry.sequence && !row.undone)
    );
    if (retained.length) combat._state(actor).undo = copy(retained);
  }
  return { actors, combat };
}

function playerMovementBudget(combat, actor, travelMode) {
  const status = combat.status(actor, travelMode);
  return status.active
    ? status.movement
    : {
        spent: status.movement.spent,
        remaining: combat.freeMovementAllowance(actor, travelMode),
        total: status.movement.base,
      };
}

function playerTurnOrder(combat, owned, visibleIds) {
  const status = combat.turnOrderStatus();
  if (!status) return null;
  return {
    phase: status.phase,
    round: status.round,
    entries: status.entries
      .filter(
        ({ token, skipped }) =>
          owned.has(token.characterSheetId) ||
          (!skipped && (visibleIds === undefined || visibleIds.has(token.id)))
      )
      .map(({ token, initiative, current }) => ({
        tokenId: token.id,
        name: token.name,
        ...(owned.has(token.characterSheetId) ? { own: true } : {}),
        ...(initiative === null ? { awaiting: true } : {}),
        ...(current ? { current: true } : {}),
      })),
  };
}

export function playerGameplayState(
  scene,
  library,
  ownedIds,
  undo = new Map(),
  { visibleIds, world, observerSight } = {}
) {
  if (!scene)
    return {
      version: 1,
      commands: [...PLAYER_COMMAND_KINDS],
      ownedTokens: [],
      defenceRequests: [],
      turn: null,
      tracker: null,
    };
  const runtime = gameplayRuntime(scene, library, undo, world);
  const owned = new Set(ownedIds);
  const pending = pendingBladeDefence(runtime.combat);
  const defender = runtime.actors.find(
    (actor) => actor.id === pending?.visual.resolution.targetId && owned.has(actor.characterSheetId)
  );
  const defence = defender ? defenceRequestFor(runtime.combat, defender) : null;
  const saves = runtime.combat.pendingSpell
    ? runtime.actors.flatMap((actor) => {
        if (
          !owned.has(actor.characterSheetId) ||
          library.get(actor.characterSheetId).characterKind === 'npc'
        )
          return [];
        const request = spellSaveRequest(runtime.combat, actor);
        return request ? [request] : [];
      })
    : [];
  return {
    version: 1,
    commands: [...PLAYER_COMMAND_KINDS],
    defenceRequests: defence ? [defence] : [],
    ...(runtime.combat.pendingSpell ? { spellSavesPending: true, spellSaveRequests: saves } : {}),
    turn: runtime.combat.active
      ? {
          active: true,
          number: runtime.combat.turn,
          tokenId: owned.has(runtime.combat.activeToken?.characterSheetId)
            ? runtime.combat.activeToken.id
            : null,
        }
      : null,
    tracker: playerTurnOrder(runtime.combat, owned, observerSight?.tokenIds ?? visibleIds),
    ownedTokens: runtime.actors
      .filter(
        (actor) =>
          owned.has(actor.characterSheetId) &&
          (visibleIds === undefined || visibleIds.has(actor.id))
      )
      .map((actor) => {
        runtime.combat.targeting = new ServerTargeting({
          runtime,
          scene,
          library,
          actor,
          ownedIds,
          visibleIds: observerSight?.tokenIds,
          connectedActors: observerSight
            ? observerSight.tokenId === actor.id
              ? observerSight.connectedActors
              : []
            : undefined,
          connectedObserver: !observerSight || observerSight.tokenId === actor.id,
        });
        const status = runtime.combat.status(actor);
        const attackRolls = runtime.combat.attackRolls(
          actor,
          observerSight?.tokenIds ?? visibleIds
        );
        const damage = runtime.combat.attackDamage(actor);
        const hitDamage = runtime.combat.hitDamage(actor);
        const movement = playerMovementBudget(
          runtime.combat,
          actor,
          getTokenMovementBudgetMode(actor)
        );
        const defencePending = runtime.combat.hasPendingDefence();
        const savesPending = !!runtime.combat.pendingSpell;
        const permittedTurn = (!status.active || status.isTurn) && !defencePending;
        const saved = scene.creatures.find((entry) => entry.id === actor.id);
        const climbing = runtime.combat.climbingMovementBudget(actor);
        const canEmote = canPlayerEmote(
          saved,
          library.get(actor.characterSheetId),
          library,
          runtime.world
        );
        const availableActions = runtime.combat.availableActions(actor);
        const weapon = runtime.combat.weaponCarry(actor);
        const carry = weapon && stowedWeaponMount(weapon.style) ? weapon : null;
        const standing = runtime.combat.standingAvailability(actor);
        const flightCharacter = runtime.combat.movementCharacter(
          actor,
          library.get(actor.characterSheetId)
        );
        const flight = library.rules.flightAvailability(flightCharacter);
        const flying = saved.pose.kind === 'flight';
        const canRelease = flying || ['ledge', 'grip'].includes(saved.pose.kind);
        const flightMovement = playerMovementBudget(runtime.combat, actor, 'fly');
        const canFly = permittedTurn && !status.busy && flight.allowed;
        const canTakeOff =
          saved.pose.kind === 'ground' &&
          canFly &&
          flightMovement.remaining + 1e-7 >= FLIGHT_TAKEOFF_FEET;
        const canChangeElevation =
          flying &&
          canFly &&
          flightMovement.remaining + 1e-7 >= Math.min(...FLIGHT_ELEVATION_STEPS);
        const flightCode = !permittedTurn
          ? 'not-your-turn'
          : status.busy
            ? 'busy'
            : 'flight-unavailable';
        const flightReason = !permittedTurn
          ? 'Wait for your active turn'
          : status.busy
            ? 'Finish the current action or movement'
            : flight.reason || 'Choose a supported pose with enough flying movement';
        const elevationAvailability = {
          visible: flying,
          allowed: canChangeElevation,
          code: canChangeElevation ? 'allowed' : flightCode,
          reason: canChangeElevation ? null : flightReason,
        };
        const landing = canRelease
          ? runtime.world.findSupportBelow(runtime.world.getCampaignPosition(actor.id), {
              mapId: actor.mapId,
            })
          : null;
        const clearLanding =
          landing &&
          (!requiresLogicalLandingClearance(landing) ||
            !logicalPassageLandingOccupied(
              runtime.world,
              landing,
              runtime.actors.filter((entry) => entry !== actor)
            ));
        const supportedPose =
          saved.pose.kind === 'ground' ||
          (flying && flight.allowed) ||
          ['swim', 'burrow'].includes(saved.pose.kind);
        const canMove =
          permittedTurn &&
          !status.busy &&
          !status.downed &&
          movement.remaining > 0 &&
          supportedPose;
        const canStepOff =
          saved.pose.kind === 'ground' &&
          canMove &&
          runtime.world
            .getOutdoorWalkAccesses(actor.mapId)
            .some(
              (access) =>
                access.stepOffFeet &&
                isOutdoorWalkReached(
                  actor,
                  access,
                  runtime.world.getMap(actor.mapId).grid.tileWorldSize
                ) &&
                Math.abs(
                  (actor.world.y * 5) / runtime.world.getMap(actor.mapId).grid.tileWorldSize -
                    access.pointFeet.y
                ) < 1e-5
            );
        const canTraverse =
          permittedTurn &&
          !status.busy &&
          !status.downed &&
          ((supportedPose && !['swim', 'burrow'].includes(saved.pose.kind)) ||
            ['ledge', 'grip'].includes(saved.pose.kind));
        const moveCode = canMove
          ? 'allowed'
          : !permittedTurn
            ? 'not-your-turn'
            : !supportedPose
              ? 'unsupported-pose'
              : status.busy
                ? 'busy'
                : status.downed
                  ? 'downed'
                  : 'movement-unavailable';
        const difficultTerrainAreas = movementDifficultTerrainAreas({
          campaignWorld: runtime.world,
          campaignMapId: actor.mapId,
          spatial: { tileWorldSize: runtime.world.getMapSnapshot(actor.mapId).grid.tileWorldSize },
          placedTokens: runtime.actors,
        });
        return {
          tokenId: actor.id,
          ...(difficultTerrainAreas.length ? { difficultTerrainAreas } : {}),
          ...(runtime.world.getMovementRules().walking === 'physical'
            ? { walkingMetric: 'physical' }
            : {}),
          mapId: actor.mapId,
          ...(carry ? { weaponCarry: { itemId: carry.itemId, drawn: carry.drawn } } : {}),
          availability: {
            'condition.set': conditionAvailability(
              actor,
              runtime.combat,
              !observerSight || observerSight.tokenId === actor.id,
              status
            ),
            'weapon.draw': runtime.combat.weaponCarryAvailability(actor, true),
            'weapon.stow': runtime.combat.weaponCarryAvailability(actor, false),
            'action.undo': {
              allowed: status.canUndo && permittedTurn,
              code: status.canUndo && permittedTurn ? 'allowed' : 'undo-unavailable',
              reason:
                status.canUndo && permittedTurn
                  ? null
                  : 'No matching use can be undone in this sign-in and turn',
            },
            'action.use': {
              allowed: availableActions.length > 0,
              code: availableActions.length
                ? 'allowed'
                : permittedTurn
                  ? 'action-unavailable'
                  : 'not-your-turn',
              reason: availableActions.length
                ? null
                : permittedTurn
                  ? 'No current action has available costs and requirements'
                  : 'Wait for an eligible turn or reaction',
            },
            emote: {
              allowed: canEmote,
              code: canEmote ? 'allowed' : 'emote-unavailable',
              reason: canEmote ? null : 'Choose a grounded, standing creature able to move',
            },
            facing: { allowed: true, code: 'allowed' },
            'movement.settings': { allowed: true, code: 'allowed' },
            'medium.enter': {
              allowed: permittedTurn && !status.busy && saved.pose.kind === 'ground',
              code: 'medium-availability',
              reason:
                'The host checks adjacent water, marked earth, body clearance and exact movement costs',
            },
            'medium.move': {
              allowed:
                permittedTurn &&
                !status.busy &&
                ['swim', 'burrow'].includes(saved.pose.kind) &&
                movement.remaining > 0,
              code: 'medium-availability',
            },
            'medium.depth': {
              allowed:
                permittedTurn &&
                !status.busy &&
                ['swim', 'burrow'].includes(saved.pose.kind) &&
                movement.remaining > 0,
              code: 'medium-availability',
            },
            'medium.exit': {
              allowed:
                permittedTurn && !status.busy && ['swim', 'burrow'].includes(saved.pose.kind),
              code: 'medium-availability',
            },
            'surface.climb': {
              allowed:
                permittedTurn &&
                !status.busy &&
                !status.downed &&
                ['ground', 'grip', 'ledge'].includes(saved.pose.kind) &&
                !getTokenConditions(actor).includes('prone') &&
                climbing.allowanceFeet > 0,
              code: 'climb-availability',
              reason:
                'The host checks the authored wall, body clearance and declared climbing allowance',
            },
            roll: { allowed: true, code: 'allowed' },
            'initiative.roll': { allowed: true, code: 'allowed' },
            'spell.save': saves.some(({ tokenId }) => tokenId === actor.id)
              ? { allowed: true, code: 'allowed' }
              : { allowed: false, code: 'spell-save-unavailable' },
            'flight.takeoff': {
              visible: !flying && movementSpeed(flightCharacter, 'fly') > 0,
              allowed: canTakeOff,
              code: canTakeOff ? 'allowed' : flightCode,
              reason: canTakeOff ? null : flightReason,
              costFeet: FLIGHT_TAKEOFF_FEET,
            },
            'flight.raise': { ...elevationAvailability },
            'flight.lower': { ...elevationAvailability },
            'flight.drop': {
              visible: canRelease,
              allowed: (canRelease && !!clearLanding) || canStepOff,
              code:
                (canRelease && clearLanding) || canStepOff
                  ? 'allowed'
                  : canRelease
                    ? 'landing-unavailable'
                    : 'flight-unavailable',
              reason:
                (canRelease && clearLanding) || canStepOff
                  ? null
                  : canRelease
                    ? 'There is no clear landing below'
                    : 'Only an airborne or held creature can drop',
              costFeet: 0,
            },
            stand: {
              allowed: standing.allowed,
              code: standing.allowed ? 'allowed' : 'stand-unavailable',
              reason: standing.reason || null,
              costFeet: standing.cost,
            },
            move: {
              allowed: canMove,
              code: moveCode,
              reason: canMove
                ? null
                : !permittedTurn
                  ? 'Wait for your active turn'
                  : !supportedPose
                    ? 'This movement pose is not supported yet'
                    : status.busy
                      ? 'Finish the current action or movement'
                      : 'No movement is available',
            },
            traverse: {
              allowed: canTraverse,
              code: canTraverse ? 'allowed' : moveCode,
              reason: canTraverse ? null : 'Choose a supported actor pose on an eligible turn',
            },
            'turn.end': {
              allowed: status.isTurn && !status.busy && !defencePending && !savesPending,
              code: savesPending
                ? 'spell-saves-pending'
                : defencePending
                  ? 'defence-pending'
                  : status.isTurn && !status.busy
                    ? 'allowed'
                    : 'not-your-turn',
              ...(savesPending
                ? { reason: 'Resolve the pending spell saving throws first.' }
                : status.queuedAttacks
                  ? { reason: 'End your turn and play the resolved attacks.' }
                  : {}),
            },
            'attack.finish': {
              allowed:
                status.isTurn &&
                !!status.queuedAttacks &&
                !status.busy &&
                !defencePending &&
                !savesPending,
              code: savesPending
                ? 'spell-saves-pending'
                : defencePending
                  ? 'defence-pending'
                  : status.queuedAttacks
                    ? status.busy
                      ? 'busy'
                      : 'allowed'
                    : 'no-attacks',
            },
            remove: {
              allowed:
                !status.active &&
                !status.busy &&
                !defencePending &&
                saved.pose.kind === 'ground' &&
                !library.get(actor.characterSheetId).concentration &&
                !runtime.combat.effects.some(
                  (effect) =>
                    effect.characterId === actor.characterSheetId ||
                    effect.targetTokenIds?.includes(actor.id)
                ),
              code: status.active ? 'combat-dm-only' : 'safe-removal-required',
              reason: status.active
                ? 'Only the DM may remove sprites during combat'
                : 'Remove only a grounded creature after resolving active effects',
            },
          },
          economy: {
            actions: status.actions,
            bonusActions: status.bonusActions,
            reactions: status.reactions,
            restrictedActions: status.restrictedActions,
            attacksRemaining: status.attacksRemaining,
            attacksAvailable: status.attacksAvailable,
            bonusAttacksRemaining: status.bonusAttacksRemaining,
          },
          availableActions: copy(
            availableActions.map((action) => runtime.combat.targeting.publicAction(actor, action))
          ),
          canUndo: status.canUndo,
          ...(status.queuedAttacks ? { queuedAttacks: status.queuedAttacks } : {}),
          ...(attackRolls.length ? { attackRolls } : {}),
          ...(damage.length ? { attackDamage: damage } : {}),
          ...(hitDamage.length ? { hitDamage } : {}),
          armorClass: runtime.combat.effectiveArmorClass(actor),
          movement: {
            spentFeet: movement.spent,
            remainingFeet: movement.remaining,
            allowanceFeet: movement.total,
            ...(runtime.world.getMovementRules().walking === 'physical' &&
            ['ground', 'grip', 'ledge'].includes(saved.pose.kind)
              ? {
                  groundAllowanceFeet: climbing.groundAllowanceFeet,
                  climbAllowanceFeet: climbing.climbAllowanceFeet,
                }
              : {}),
            ...(['swim', 'burrow'].includes(saved.pose.kind)
              ? (() => {
                  const budget = runtime.combat.specialMovementBudget(actor, saved.pose.kind);
                  return {
                    groundAllowanceFeet: budget.groundAllowanceFeet,
                    specialAllowanceFeet: budget.specialAllowanceFeet,
                  };
                })()
              : {}),
          },
        };
      }),
  };
}

export async function movePlayerActor(
  scene,
  library,
  tokenId,
  target,
  {
    dice,
    id,
    useSlowFall,
    diceColor,
    closest = false,
    fallFromEdge = false,
    world,
    ownerFreeRoam = false,
    groundBatch = false,
  } = {}
) {
  const runtime = gameplayRuntime(scene, library, undefined, world);
  const actor = runtime.actors.find((entry) => entry.id === tokenId);
  const saved = scene.creatures.find((entry) => entry.id === tokenId);
  if (
    !actor ||
    !target ||
    target.mapId !== actor.mapId ||
    !Number.isInteger(target.gridX) ||
    !Number.isInteger(target.gridY)
  )
    throw gameplayError('Choose a valid destination on this actor map', 'invalid-destination');
  if (groundBatch && (runtime.combat.active || saved.pose.kind !== 'ground'))
    throw gameplayError('This route requires a separate world command', 'ground-batch-unavailable');
  if (
    fallFromEdge &&
    (ownerFreeRoam ||
      groundBatch ||
      saved.pose.kind !== 'ground' ||
      runtime.world.getMovementRules().walking !== 'physical' ||
      !target.surface ||
      target.bunk)
  )
    throw gameplayError('Choose a lower floor from a grounded Physical pose', 'edge-unavailable');
  if (
    target.bunk !== undefined &&
    (!validBunk(target.bunk) || saved.pose.kind !== 'ground' || closest)
  )
    throw gameplayError('Choose a valid upper or lower bunk', 'invalid-destination');
  if (
    saved.pose.kind === 'flight' &&
    target.surface !== undefined &&
    runtime.world.getMovementRules().walking !== 'physical'
  )
    throw gameplayError(
      'Choose a flying elevation rather than a ground surface',
      'invalid-destination'
    );
  if (saved.pose.kind === 'flight')
    return moveFlyingActor(scene, library, runtime, actor, target, { closest });
  if (target.elevationFeet !== undefined)
    throw gameplayError(
      'Only a flying creature can request a destination elevation',
      'invalid-destination'
    );
  if (saved.pose.kind !== 'ground')
    throw gameplayError('This movement pose is not supported yet', 'unsupported-movement');
  const selectedSurface = target.surface;
  if (
    selectedSurface &&
    (typeof selectedSurface.id !== 'string' ||
      !['x', 'y', 'z'].every((axis) => Number.isFinite(selectedSurface[axis])) ||
      closest)
  )
    throw gameplayError('Choose a valid supported floor surface', 'invalid-destination');
  const map = runtime.world.getMap(actor.mapId);
  const furniture = placedFurniture(map);
  const bunk = target.bunk ? copy(target.bunk) : null;
  if (bunk) {
    if (
      !placedBunk(map, bunk) ||
      Math.floor(bunk.world.x / map.grid.tileWorldSize) !== target.gridX ||
      Math.floor(bunk.world.z / map.grid.tileWorldSize) !== target.gridY
    )
      throw gameplayError('That bunk bed is no longer available', 'invalid-destination');
    const levels = availableBunks(
      scene.creatures.filter(
        (entry) => (scene.version === 3 ? entry.mapId : 'map-main') === actor.mapId
      ),
      bunk,
      actor.id
    );
    if (!levels.length)
      throw gameplayError('Both bunks are occupied. Choose another bed.', 'bunk-occupied');
    if (levels.length === 1) bunk.level = levels[0];
  }
  const distanceMetric = runtime.world.getMovementRules().walking;
  const dimensions = getTokenBodyDimensions(actor, null, {
    size: distanceMetric === 'physical' ? (actor.creatureSize ?? 'medium') : 'medium',
  });
  const policy = movementTerrainPolicy(actor, { ruleset: library.ruleset });
  const occupied = [];
  const unit = map.grid.tileWorldSize / 5;
  for (const other of runtime.actors) {
    if (other === actor || !runtime.world.sharesLocation(other.mapId, actor.mapId)) continue;
    if (
      other.mapId === actor.mapId &&
      sameBunkBed(other.bunk, bunk) &&
      other.bunk.level !== bunk.level
    )
      continue;
    const position = runtime.world.toMapPosition(
      actor.mapId,
      runtime.world.toCampaignPosition(other.mapId, other.world)
    );
    occupied.push({
      gridX: Math.floor(position.x / map.grid.tileWorldSize),
      gridY: Math.floor(position.z / map.grid.tileWorldSize),
      xFeet: position.x / unit,
      zFeet: position.z / unit,
      heightFeet: position.y / unit,
      creatureSize: other.creatureSize ?? 'medium',
    });
  }

  const blocked = new Set(
    map.terrain.placeables
      .filter(movementCellBlocker(map.terrain))
      .map((entry) => `${entry.gridX},${entry.gridY}`)
  );
  const unlinked = ownerFreeRoam && !runtime.combat.active && !actor.characterSheetId;
  const status = unlinked ? null : runtime.combat.status(actor);
  if (status && ((status.active && !status.isTurn) || status.busy || status.downed))
    throw gameplayError('Movement requires your active, available turn', 'not-your-turn');
  const furniturePoint =
    bunk?.world ??
    (selectedSurface
      ? {
          x: selectedSurface.x * unit,
          y: selectedSurface.y * unit,
          z: selectedSurface.z * unit,
        }
      : null);
  const requestedFurniture = furnitureAtFloor(furniture, furniturePoint);
  const range = buildSurfaceRange({
    geometry: navigationGeometry(
      {
        campaignWorld: runtime.world,
        campaignMapId: actor.mapId,
        spatial: { tileWorldSize: map.grid.tileWorldSize },
        terrainEngine: { geometry: runtime.world.getMapGeometry(actor.mapId) },
        placedTokens: runtime.actors,
      },
      furnitureAtFloor(furniture, actor.world),
      {
        arrivingFurniture: requestedFurniture,
        bodyHeightFeet: dimensions.height,
        bodyRadiusFeet: dimensions.width / 2,
        movementPolicy: policy,
        avoidDeepWater: distanceMetric === 'physical',
        ...(distanceMetric === 'physical'
          ? {
              occupied,
              origin: { x: actor.world.x / unit, y: actor.world.y / unit, z: actor.world.z / unit },
            }
          : {}),
      }
    ),
    start: {
      gridX: actor.gridX,
      gridY: actor.gridY,
      xFeet: actor.world.x / unit,
      zFeet: actor.world.z / unit,
      heightFeet: actor.world.y / unit,
      surfaceId: saved.pose.surfaceId,
    },
    speedFeet: unlinked
      ? getTokenMovementSettings(actor).speed
      : playerMovementBudget(runtime.combat, actor).remaining,
    prone: getTokenConditions(actor).includes('prone'),
    costMultiplier: groundMovementCostMultiplier(actor, library.ruleset),
    distanceMetric,
    bodyHeightFeet: dimensions.height,
    bodyRadiusFeet: dimensions.width / 2,
    goal:
      distanceMetric === 'physical' && requestedFurniture
        ? Object.fromEntries(
            ['x', 'y', 'z'].map((axis) => [axis, requestedFurniture.floor[axis] / unit])
          )
        : null,
    canTraverse: furnitureTraversal(furniture, {
      distanceMetric,
      start: { gridX: actor.gridX, gridY: actor.gridY, world: actor.world },
      tileWorldSize: map.grid.tileWorldSize,
      bunk,
    }),
    isOccupied: (x, y, height, bodyHeight) =>
      blocked.has(`${x},${y}`) ||
      (distanceMetric !== 'physical' &&
        occupied.some(
          (other) =>
            other.gridX === x &&
            other.gridY === y &&
            other.heightFeet < height + bodyHeight - 1e-7 &&
            other.heightFeet + 5 > height + 1e-7
        )),
  });
  if (selectedSurface) {
    const { x, y, z, id } = selectedSurface;
    if (
      target.gridX < 0 ||
      target.gridY < 0 ||
      target.gridX >= map.grid.cols ||
      target.gridY >= map.grid.rows ||
      x < 0 ||
      x >= map.grid.cols * 5 ||
      z < 0 ||
      z >= map.grid.rows * 5 ||
      x < target.gridX * 5 - 1e-6 ||
      x > (target.gridX + 1) * 5 + 1e-6 ||
      z < target.gridY * 5 - 1e-6 ||
      z > (target.gridY + 1) * 5 + 1e-6
    )
      throw gameplayError('Choose a valid supported floor surface', 'invalid-destination');
    const support = range.geometry.findSupport(x, z, {
      belowFeet: y + 1e-5,
      clearanceFeet: range.bodyHeightFeet,
      surfaceId: id,
    });
    if (!support || Math.abs(support.heightFeet - y) > 1e-4)
      throw gameplayError('Choose a valid supported floor surface', 'invalid-destination');
  }
  const goal = closest
    ? closestMovementCandidate(
        [...range.tiles.values()].map((cell) => ({
          world: {
            x: (cell.xFeet ?? (cell.gridX + 0.5) * 5) * unit,
            y: cell.heightFeet * unit,
            z: (cell.zFeet ?? (cell.gridY + 0.5) * 5) * unit,
          },
          cost: cell.cost,
          target: cell,
        })),
        {
          x: (target.gridX + 0.5) * map.grid.tileWorldSize,
          y: actor.world.y,
          z: (target.gridY + 0.5) * map.grid.tileWorldSize,
        }
      ).target
    : target;
  const physical = range.distanceMetric === 'physical' && !requestedFurniture && !bunk;
  let route;
  if (fallFromEdge && physical) {
    const goal = {
      x: selectedSurface.x * unit,
      y: selectedSurface.y * unit,
      z: selectedSurface.z * unit,
    };
    if ((actor.world.y - goal.y) / unit <= MAX_STEP_HEIGHT_FEET)
      throw gameplayError('Choose a floor below the ledge to fall', 'edge-unavailable');
    let plan;
    try {
      plan = planSurfaceClimbApproach(
        runtime.world,
        actor,
        { kind: 'floor', point: goal, normal: { x: 0, y: 1, z: 0 } },
        {
          range,
          spatial: {
            tileWorldSize: map.grid.tileWorldSize,
            elevationUnit: map.terrain.worldElevationUnit,
            worldToGrid: (x, z) => ({
              gridX: Math.floor(x / map.grid.tileWorldSize),
              gridY: Math.floor(z / map.grid.tileWorldSize),
            }),
          },
          mapId: actor.mapId,
          geometry: runtime.world.getMapGeometry(actor.mapId),
          allowanceFeet: range.speed,
          creatureSize: actor.creatureSize,
          fallFromEdge: true,
        }
      );
    } catch (error) {
      if (!(error instanceof ConnectionUnavailableError)) throw error;
      throw gameplayError(error.message, 'edge-unavailable');
    }
    route = plan.points.map(({ world, cost, pose }) => ({
      gridX: Math.floor(world.x / map.grid.tileWorldSize),
      gridY: Math.floor(world.z / map.grid.tileWorldSize),
      xFeet: world.x / unit,
      heightFeet: world.y / unit,
      zFeet: world.z / unit,
      surfaceId: pose.surfaceId,
      cost,
    }));
  } else if (fallFromEdge) {
    throw gameplayError('Leave furniture before stepping off a ledge', 'edge-unavailable');
  } else if (physical) {
    if (range.speed <= 0) throw gameplayError('No movement remains', 'unreachable');
    const x = selectedSurface?.x ?? (goal.gridX + 0.5) * 5;
    const z = selectedSurface?.z ?? (goal.gridY + 0.5) * 5;
    const support = selectedSurface
      ? null
      : range.geometry.findSupport(x, z, {
          belowFeet: range.start.heightFeet + MAX_STEP_HEIGHT_FEET,
          clearanceFeet: range.bodyHeightFeet,
        });
    const y = selectedSurface?.y ?? support?.heightFeet;
    if (!Number.isFinite(y))
      throw gameplayError('The destination has no supported floor', 'unreachable');
    let plan;
    try {
      plan = planPhysicalSurfaceMovement({
        geometry: range.geometry,
        start: { x: actor.world.x / unit, y: actor.world.y / unit, z: actor.world.z / unit },
        goal: { x, y, z },
        allowanceFeet: range.speed,
        mapId: actor.mapId,
        bodyHeightFeet: range.bodyHeightFeet,
        bodyRadiusFeet: range.bodyRadiusFeet,
        prone: range.prone,
        costMultiplier: range.costMultiplier,
        isOccupied: range.isOccupied,
        canTraverse: range.canTraverse,
        incomingDirection: { x: Math.cos(actor.facingAngle), z: -Math.sin(actor.facingAngle) },
      });
    } catch (error) {
      if (!(error instanceof PhysicalRouteUnavailableError)) throw error;
      throw gameplayError(error.message, 'unreachable');
    }
    if (plan.status === 'blocked')
      throw gameplayError('No affordable supported stop remains', 'unreachable');
    route = physicalSurfaceRoute(plan);
  } else
    route = getSurfaceRoute(
      range,
      goal.gridX,
      goal.gridY,
      closest
        ? {
            surfaceId: goal.surfaceId,
            heightFeet: goal.heightFeet,
          }
        : requestedFurniture
          ? {
              surfaceId: selectedSurface?.id ?? null,
              heightFeet: requestedFurniture.floor.y / unit,
            }
          : selectedSurface
            ? { surfaceId: selectedSurface.id, nearFeet: selectedSurface }
            : {}
    );
  if (!route || (!route.length && !bunk))
    throw gameplayError('That destination is blocked or beyond your movement', 'unreachable');
  if (!route.length) route.push({ ...range.start, cost: 0 });
  if (
    selectedSurface &&
    !physical &&
    Math.abs(route.at(-1).heightFeet - selectedSurface.y) > MAX_STEP_HEIGHT_FEET + 1e-5
  )
    throw gameplayError('That supported floor is blocked or beyond your movement', 'unreachable');
  let height = actor.world.y / unit;
  let last = route.at(-1);
  let distanceFeet = 0;
  for (const step of route) {
    if (height - step.heightFeet > MAX_STEP_HEIGHT_FEET + 1e-6) {
      last = step;
      distanceFeet = height - step.heightFeet;
      break;
    }
    height = step.heightFeet;
  }
  const next = groundBatch
    ? {
        ...scene,
        creatures: scene.creatures.map((entry) => (entry.id === actor.id ? { ...entry } : entry)),
      }
    : copy(scene);
  const moved = next.creatures.find((entry) => entry.id === actor.id);
  // Furniture entry follows the clear standing route but retains its registered rest anchor.
  const selectedFurniture =
    distanceFeet === 0 &&
    last === route.at(-1) &&
    last.gridX === target.gridX &&
    last.gridY === target.gridY
      ? requestedFurniture
      : null;
  const destination = selectedFurniture
    ? { ...selectedFurniture.floor }
    : {
        x: (last.xFeet ?? (last.gridX + 0.5) * 5) * unit,
        y: last.heightFeet * unit,
        z: (last.zFeet ?? (last.gridY + 0.5) * 5) * unit,
      };
  let routeOrigin = actor.world;
  let routeFacing = actor.facingAngle;
  const approvedRoute = route.slice(0, route.indexOf(last) + 1).map((step) => {
    const world =
      step === last
        ? { ...destination }
        : {
            x: (step.xFeet ?? (step.gridX + 0.5) * 5) * unit,
            y: step.heightFeet * unit,
            z: (step.zFeet ?? (step.gridY + 0.5) * 5) * unit,
          };
    const dx = world.x - routeOrigin.x;
    const dz = world.z - routeOrigin.z;
    if (Math.hypot(dx, dz) > 1e-6) routeFacing = facingAngleFromDirection(dx, dz);
    if (step.physicalSegment?.kind === 'cubic') {
      const segment = step.physicalSegment;
      routeFacing = facingAngleFromDirection(
        segment.to.x - segment.control2.x,
        segment.to.z - segment.control2.z
      );
    }
    routeOrigin = world;
    return {
      mapId: actor.mapId,
      gridX: step.gridX,
      gridY: step.gridY,
      facingAngle: routeFacing,
      pose: {
        kind: 'ground',
        world,
        ...(step.surfaceId !== 'terrain' ? { surfaceId: step.surfaceId } : {}),
      },
      ...(step.physicalSegment
        ? { trajectory: physicalTrajectory(step.physicalSegment, 1 / unit) }
        : {}),
    };
  });
  if ((ownerFreeRoam || groundBatch) && distanceFeet > 0)
    throw gameplayError(
      'This fall requires a separate world command',
      ownerFreeRoam ? 'owner-movement-unavailable' : 'ground-batch-unavailable'
    );
  if (physical && distanceFeet > 0 && !fallFromEdge)
    throw gameplayError(
      'Choose Climb down or Fall before leaving the edge',
      'edge-choice-required'
    );
  if (!unlinked && last.cost > 0) {
    const ticket = runtime.combat.beginConnectionMovement(actor, last.cost);
    runtime.combat.finishMovement(ticket, last.cost);
  }
  moved.gridX = last.gridX;
  moved.gridY = last.gridY;
  moved.facingAngle = routeFacing;
  moved.pose = {
    kind: 'ground',
    world: destination,
    ...(last.surfaceId !== 'terrain' ? { surfaceId: last.surfaceId } : {}),
    ...(bunk && selectedFurniture ? { bunk } : {}),
  };
  if (moved.pose.bunk) approvedRoute.at(-1).pose.bunk = copy(moved.pose.bunk);
  const fall =
    distanceFeet > 0
      ? await applyPlayerFall(
          runtime,
          scene,
          library,
          actor,
          { id, distanceFeet, useSlowFall, diceColor },
          dice
        )
      : null;
  if (fall?.rerollRequired)
    return {
      scene,
      receipt: {
        type: 'move',
        tokenId,
        rerollRequired: true,
        ...(fall.roll ? { roll: fall.roll } : {}),
      },
    };
  if (!unlinked) runtime.combat.completeFreeMovement(actor);
  next.combat = runtime.combat.snapshot();
  if (!groundBatch) encodeScene(next, { ruleset: library.ruleset, library });
  return {
    scene: next,
    receipt: {
      type: 'move',
      tokenId,
      costFeet: last.cost,
      route: approvedRoute,
      ...(fall ? { fall: fall.outcome, roll: fall.roll } : {}),
      ...(fallFromEdge
        ? {
            motion: {
              kind: 'fall',
              completed: true,
              from: sceneActorPlacement(scene, saved),
              route: approvedRoute,
              stepOff: true,
            },
          }
        : {}),
      placement: {
        mapId: actor.mapId,
        gridX: moved.gridX,
        gridY: moved.gridY,
        facingAngle: moved.facingAngle,
        pose: moved.pose,
      },
    },
  };
}

function moveFlyingActor(scene, library, runtime, actor, target, { closest = false } = {}) {
  const character = runtime.combat.movementCharacter(actor, library.get(actor.characterSheetId));
  const permission = library.rules.flightAvailability(character);
  const status = runtime.combat.status(actor, 'fly');
  if (!permission.allowed) throw gameplayError(permission.reason, 'flight-unavailable');
  if ((status.active && !status.isTurn) || status.busy || status.downed)
    throw gameplayError('Movement requires your active, available turn', 'not-your-turn');
  const map = runtime.world.getMap(actor.mapId);
  const tile = map.grid.tileWorldSize;
  const unit = tile / 5;
  const requestedY =
    target.elevationFeet === undefined ? actor.world.y : target.elevationFeet * unit;
  const vertical = Math.abs(requestedY - actor.world.y) / unit;
  const allowance = playerMovementBudget(runtime.combat, actor, 'fly').remaining;
  if (runtime.world.getMovementRules().walking === 'physical')
    return movePhysicalFlyingActor(scene, library, runtime, actor, target, allowance);
  if (!closest && vertical > allowance + 1e-7)
    throw gameplayError('That elevation is beyond your flying movement', 'unreachable');
  const verticalCost = Math.min(vertical, allowance);
  const reachedElevation = verticalCost >= vertical - 1e-7;
  const height = reachedElevation
    ? requestedY
    : actor.world.y + Math.sign(requestedY - actor.world.y) * verticalCost * unit;
  const obstacles = runtime.world.getObstacles({ mapId: actor.mapId });
  const occupied = runtime.actors
    .filter((entry) => entry !== actor && runtime.world.sharesLocation(entry.mapId, actor.mapId))
    .map((entry) => {
      const at = runtime.world.getCampaignPosition(entry.id);
      return {
        min: { x: at.x - 2, y: at.y + 1e-6, z: at.z - 2 },
        max: { x: at.x + 2, y: at.y + 5 - 1e-6, z: at.z + 2 },
      };
    });
  if (verticalCost > 1e-7) {
    const body = runtime.world.toCampaignBounds(actor.mapId, {
      min: {
        x: actor.world.x - tile / 2 + 1e-6,
        y: Math.min(actor.world.y, height) + 1e-6,
        z: actor.world.z - tile / 2 + 1e-6,
      },
      max: {
        x: actor.world.x + tile / 2 - 1e-6,
        y: Math.max(actor.world.y, height) + tile - 1e-6,
        z: actor.world.z + tile / 2 - 1e-6,
      },
    });
    const support = runtime.world.findSupportBelow(runtime.world.getCampaignPosition(actor.id), {
      mapId: actor.mapId,
    });
    const destination = runtime.world.toCampaignPosition(actor.mapId, {
      ...actor.world,
      y: height,
    });
    if (
      (support && destination.y < support.positionFeet.y - 1e-6) ||
      [...obstacles, ...occupied].some((entry) => boundsIntersectSolid(body, entry, 1e-6))
    )
      throw gameplayError(
        'That flight approach crosses a solid or supported floor',
        'flight-blocked'
      );
  }
  const blocked = new Set(
    map.terrain.placeables
      .filter(blocksCreatureMovement)
      .map((entry) => `${entry.gridX},${entry.gridY}`)
  );
  for (let y = 0; y < map.grid.rows; y++)
    for (let x = 0; x < map.grid.cols; x++) {
      const body = runtime.world.toCampaignBounds(actor.mapId, {
        min: { x: x * tile + 1e-6, y: height + 1e-6, z: y * tile + 1e-6 },
        max: { x: (x + 1) * tile - 1e-6, y: height + tile - 1e-6, z: (y + 1) * tile - 1e-6 },
      });
      if ([...obstacles, ...occupied].some((entry) => boundsIntersectSolid(body, entry, 1e-6)))
        blocked.add(`${x},${y}`);
    }
  const range = buildMovementRange({
    cols: map.grid.cols,
    rows: map.grid.rows,
    startGridX: actor.gridX,
    startGridY: actor.gridY,
    speed: allowance - verticalCost,
    tileWorldSize: tile,
    elevationUnit: 0,
    getHeight: () => 0,
    blocked,
  });
  const goal = !reachedElevation
    ? actor
    : closest
      ? closestMovementCandidate(
          [...range.tiles.values()].map((cell) => ({
            world: { x: (cell.gridX + 0.5) * tile, y: height, z: (cell.gridY + 0.5) * tile },
            cost: cell.cost,
            target: cell,
          })),
          { x: (target.gridX + 0.5) * tile, y: height, z: (target.gridY + 0.5) * tile }
        ).target
      : target;
  const route = getMovementRoute(range, goal.gridX, goal.gridY);
  if (!route || (!route.length && verticalCost <= 1e-7))
    throw gameplayError('That destination is blocked or beyond your movement', 'unreachable');
  const last = route.length ? route.at(-1) : actor;
  const costFeet = verticalCost + (route.length ? last.cost : 0);
  const position = { x: (last.gridX + 0.5) * tile, y: height, z: (last.gridY + 0.5) * tile };
  const ticket = runtime.combat.beginConnectionMovement(actor, costFeet, 'fly');
  const next = copy(scene);
  const moved = next.creatures.find((entry) => entry.id === actor.id);
  let routeOrigin = actor.world;
  let routeFacing = actor.facingAngle;
  for (const step of route) {
    const world = {
      x: (step.gridX + 0.5) * tile,
      y: height,
      z: (step.gridY + 0.5) * tile,
    };
    const dx = world.x - routeOrigin.x;
    const dz = world.z - routeOrigin.z;
    if (Math.hypot(dx, dz) > 1e-6) routeFacing = facingAngleFromDirection(dx, dz);
    routeOrigin = world;
  }
  moved.gridX = last.gridX;
  moved.gridY = last.gridY;
  moved.facingAngle = routeFacing;
  moved.pose = { kind: 'flight', world: position };
  if (target.elevationFeet !== undefined) {
    const goalFeet = runtime.world.toCampaignPosition(actor.mapId, position);
    const support = runtime.world.findSupportBelow(goalFeet, { mapId: actor.mapId });
    if (support && Math.abs(goalFeet.y - support.positionFeet.y) <= 1e-6) {
      const transfer = campaignLandingForSupport(
        runtime.world,
        { ...actor, facingAngle: moved.facingAngle },
        support
      );
      if (transfer) Object.assign(moved, transfer.placement, { mapId: transfer.mapId });
      else
        moved.pose = {
          kind: 'ground',
          world: { ...support.world },
          ...(support.surfaceId !== 'terrain' ? { surfaceId: support.surfaceId } : {}),
        };
    }
  }
  const routeFeet = [
    runtime.world.toCampaignPosition(actor.mapId, actor.world),
    ...(verticalCost > 1e-7
      ? [runtime.world.toCampaignPosition(actor.mapId, { ...actor.world, y: height })]
      : []),
    ...route.map((step) =>
      runtime.world.toCampaignPosition(actor.mapId, {
        x: (step.gridX + 0.5) * tile,
        y: height,
        z: (step.gridY + 0.5) * tile,
      })
    ),
  ];
  actor.world = { ...moved.pose.world };
  actor.mapId = moved.mapId ?? actor.mapId;
  actor.flightActive = moved.pose.kind === 'flight';
  actor.gridX = moved.gridX;
  actor.gridY = moved.gridY;
  actor.facingAngle = moved.facingAngle;
  runtime.combat.finishMovement(ticket, costFeet);
  runtime.combat.completeFreeMovement(actor);
  next.combat = runtime.combat.snapshot();
  followMovedCreature(next, moved);
  encodeScene(next, { ruleset: library.ruleset, library });
  return {
    scene: next,
    receipt: {
      type: 'move',
      tokenId: actor.id,
      costFeet,
      routeFeet,
      placement: {
        mapId: actor.mapId,
        gridX: moved.gridX,
        gridY: moved.gridY,
        facingAngle: moved.facingAngle,
        pose: moved.pose,
      },
    },
  };
}

function movePhysicalFlyingActor(scene, library, runtime, actor, target, allowanceFeet) {
  const mapId = actor.mapId;
  const map = runtime.world.getMap(mapId);
  const unit = map.grid.tileWorldSize / 5;
  const dimensions = creatureBodyDimensions(actor.creatureSize ?? 'medium');
  const goal = {
    x: target.surface?.x ?? (target.gridX + 0.5) * 5,
    y:
      target.elevationFeet ??
      (target.surface?.id === 'flight'
        ? target.surface.y
        : Math.max(actor.world.y / unit, target.surface?.y ?? -Infinity)),
    z: target.surface?.z ?? (target.gridY + 0.5) * 5,
  };
  if (
    target.bunk !== undefined ||
    goal.x < 0 ||
    goal.z < 0 ||
    goal.x >= map.grid.cols * 5 ||
    goal.z >= map.grid.rows * 5 ||
    Math.floor(goal.x / 5) !== target.gridX ||
    Math.floor(goal.z / 5) !== target.gridY
  )
    throw gameplayError('Choose a valid precise flight point', 'invalid-destination');
  if (allowanceFeet <= 1e-7) throw gameplayError('No flying movement remains', 'unreachable');
  const gm = {
    campaignWorld: runtime.world,
    campaignMapId: mapId,
    placedTokens: runtime.actors,
    spatial: { tileWorldSize: map.grid.tileWorldSize },
    terrainEngine: { geometry: runtime.world.getMapGeometry(mapId) },
  };
  const origin = { x: actor.world.x / unit, y: actor.world.y / unit, z: actor.world.z / unit };
  const occupied = movementOccupants(gm, actor, (other) =>
    runtime.world.toMapPosition(mapId, runtime.world.toCampaignPosition(other.mapId, other.world))
  );
  const geometry = navigationGeometry(gm, null, {
    bodyHeightFeet: dimensions.height,
    bodyRadiusFeet: dimensions.width / 2,
    origin,
    occupied,
    blockedCells: unmeasuredMovementCells(runtime.world.getMapSnapshot(mapId)),
    movementPolicy: movementTerrainPolicy(actor, {
      ruleset: runtime.combat.library.ruleset,
      travelMode: 'fly',
    }),
    avoidWater: true,
  });
  let plan;
  try {
    plan = planPhysicalFlightMovement({
      geometry,
      start: origin,
      goal,
      allowanceFeet,
      mapId,
      bodyHeightFeet: dimensions.height,
      bodyRadiusFeet: dimensions.width / 2,
      costMultiplier: 1 + squeezingMovementTax(actor, runtime.combat.library.ruleset),
    });
  } catch (error) {
    if (!(error instanceof PhysicalRouteUnavailableError)) throw error;
    throw gameplayError(error.message, 'unreachable');
  }
  if (plan.status === 'blocked')
    throw gameplayError('No affordable flight point remains', 'unreachable');
  const points = physicalFlightRoute(plan, 1 / unit);
  const next = copy(scene);
  const moved = next.creatures.find((entry) => entry.id === actor.id);
  const position = { ...points.at(-1).world };
  let previous = actor.world;
  let facing = actor.facingAngle;
  for (const point of points) {
    const dx = point.world.x - previous.x;
    const dz = point.world.z - previous.z;
    if (Math.hypot(dx, dz) > 1e-7) facing = facingAngleFromDirection(dx, dz);
    previous = point.world;
  }
  moved.gridX = Math.floor(position.x / map.grid.tileWorldSize);
  moved.gridY = Math.floor(position.z / map.grid.tileWorldSize);
  moved.facingAngle = facing;
  moved.pose = { kind: 'flight', world: position };
  const endpoint = runtime.world.toCampaignPosition(mapId, position);
  const support = runtime.world.findSupportBelow(endpoint, { mapId });
  if (!support) throw gameplayError('The flight has no physical support below', 'unreachable');
  if (Math.abs(endpoint.y - support.positionFeet.y) <= 1e-6) {
    const transfer = campaignLandingForSupport(
      runtime.world,
      { ...actor, facingAngle: facing },
      support
    );
    if (transfer) Object.assign(moved, transfer.placement, { mapId: transfer.mapId });
    else
      moved.pose = {
        kind: 'ground',
        world: { ...support.world },
        ...(support.surfaceId !== 'terrain' ? { surfaceId: support.surfaceId } : {}),
      };
  }
  const routeFeet = [
    runtime.world.toCampaignPosition(mapId, actor.world),
    ...points.map((point) => runtime.world.toCampaignPosition(mapId, point.world)),
  ];
  const ticket = runtime.combat.beginConnectionMovement(actor, plan.costFeet, 'fly');
  Object.assign(actor, {
    mapId: moved.mapId ?? mapId,
    gridX: moved.gridX,
    gridY: moved.gridY,
    world: { ...moved.pose.world },
    facingAngle: moved.facingAngle,
    flightActive: moved.pose.kind === 'flight',
  });
  runtime.combat.finishMovement(ticket, plan.costFeet);
  runtime.combat.completeFreeMovement(actor);
  next.combat = runtime.combat.snapshot();
  followMovedCreature(next, moved);
  encodeScene(next, { ruleset: library.ruleset, library });
  return {
    scene: next,
    receipt: {
      type: 'move',
      tokenId: actor.id,
      costFeet: plan.costFeet,
      routeFeet,
      placement: {
        mapId: actor.mapId,
        gridX: moved.gridX,
        gridY: moved.gridY,
        facingAngle: moved.facingAngle,
        pose: moved.pose,
      },
    },
  };
}

async function applyPlayerFall(
  runtime,
  scene,
  library,
  actor,
  {
    id,
    distanceFeet,
    useSlowFall,
    diceColor = PLAYER_DICE_DEFAULT_COLOR,
    rollMapId = actor.mapId,
    ignoreFlight = false,
  },
  dice
) {
  const character = runtime.combat.movementCharacter(actor, library.get(actor.characterSheetId));
  const protection = library.rules.fallProtection(character, { ignoreFlight });
  const count = protection.avoidDamage ? 0 : fallingDice(distanceFeet);
  const availability = runtime.combat.slowFallAvailability(actor);
  if (useSlowFall === undefined && count > 0 && availability.allowed)
    throw gameplayError(
      'Choose whether to use your Slow Fall reaction before falling',
      'confirmation-required'
    );
  if (useSlowFall && !availability.allowed)
    throw gameplayError('Slow Fall requires an available Monk reaction', 'reaction-unavailable');
  const expression = count ? `${count}d6` : '0';
  const targeting = new ServerTargeting({
    runtime,
    scene,
    library,
    actor,
    ownedIds: [actor.characterSheetId],
  });
  const roll = await dice.roll(
    { expression, label: `${character.name}: falling damage`, mode: 'normal', diceColor },
    targeting.rollContext(rollMapId)
  );
  roll.mapId = rollMapId;
  if (roll.rerollRequired)
    return {
      roll: rollMapId === actor.mapId ? roll : null,
      rerollRequired: true,
      outcome: null,
    };
  if (roll.cancelled || !Number.isFinite(roll.total))
    throw new Error('Falling damage requires a completed physical roll');
  const slowReduction = useSlowFall ? await runtime.combat.useSlowFall(actor, id) : 0;
  const outcome = library.rules.resolveFall({
    distanceFeet,
    rawDamage: roll.total,
    reduction: protection.reduction + slowReduction,
    avoidDamage: protection.avoidDamage,
    proneImmune: protection.proneImmune,
  });
  await runtime.combat.applyFall(actor, {
    id,
    characterId: character.id,
    ...outcome,
    avoidDamage: protection.avoidDamage,
    proneImmune: protection.proneImmune,
    featherFall: protection.featherFall,
    reason: protection.reason,
    slowFall: useSlowFall === true,
    wasProne: character.conditions.includes('prone'),
    roll: { ...roll, expression },
  });
  await library.flush();
  return { outcome, roll, rerollRequired: false };
}

function outdoorAccessRoute(world, plan, placement, facingAngle) {
  let previous = plan.sourceWorld;
  return plan.outdoorAccess.points.map((point, index, points) => {
    if (index === points.length - 1) return copy(placement);
    const mapId = point.mapId ?? plan.sourceMapId,
      map = world.getMapSnapshot(mapId);
    const dx = point.world.x - previous.x,
      dz = point.world.z - previous.z;
    if (Math.hypot(dx, dz) > 1e-6) facingAngle = facingAngleFromDirection(dx, dz);
    previous = point.world;
    return {
      mapId,
      gridX: Math.floor(point.world.x / map.grid.tileWorldSize),
      gridY: Math.floor(point.world.z / map.grid.tileWorldSize),
      facingAngle,
      pose: point.pose
        ? copy(point.pose)
        : {
            kind: 'ground',
            world: { ...point.world },
            ...(point.surfaceId ? { surfaceId: point.surfaceId } : {}),
          },
    };
  });
}

export function playerCommandReceipt(result, previousScene, library) {
  const { type, routeFeet, ...receipt } = copy(result.receipt);
  receipt.kind = type;
  const maps = new Map(
    result.scene.version === 3
      ? result.scene.maps.map((map) => [map.id, map])
      : [['map-main', { id: 'map-main' }]]
  );
  const runtime = combatRuntime(result.scene, library, new Map(), (actor) =>
    mapLocationId(maps.get(actor.mapId))
  );
  let world;
  const actor = runtime.actors.find((entry) => entry.id === receipt.tokenId);
  if (type.startsWith('medium.')) {
    delete receipt.mode;
    delete receipt.from;
    if (!receipt.motion) {
      delete receipt.route;
      const saved = result.scene.creatures.find((entry) => entry.id === receipt.tokenId);
      receipt.placement = sceneActorPlacement(result.scene, saved);
    }
  }
  if (receipt.motion) {
    receipt.route = receipt.motion.route;
    const endpoint = copy(receipt.route.at(-1));
    delete endpoint.trajectory;
    delete endpoint.pace;
    receipt.placement = endpoint;
  }
  if (actor?.characterSheetId) {
    const status = runtime.combat.status(actor);
    const movement = playerMovementBudget(runtime.combat, actor, getTokenMovementBudgetMode(actor));
    receipt.budget = {
      movementSpentFeet: movement.spent,
      movementRemainingFeet: movement.remaining,
      movementAllowanceFeet: movement.total,
      actions: status.actions,
      bonusActions: status.bonusActions,
      reactions: status.reactions,
      attacksRemaining: status.attacksRemaining,
    };
  }
  const previous = previousScene.creatures.find((entry) => entry.id === receipt.tokenId);
  if (previous && receipt.placement && receipt.kind !== 'emote' && !receipt.motion) {
    const from = {
      mapId: previousScene.version === 3 ? previous.mapId : 'map-main',
      gridX: previous.gridX,
      gridY: previous.gridY,
      facingAngle: previous.facingAngle,
      pose: copy(previous.pose),
    };
    if (!receipt.route) {
      let previousPosition = routeFeet?.[0];
      let previousFacing = from.facingAngle;
      receipt.route = routeFeet?.length
        ? routeFeet.slice(1).map((position, index, points) => {
            if (index === points.length - 1) return copy(receipt.placement);
            world ??= CampaignWorld.fromScene(result.scene, { ruleset: library.ruleset, library });
            const source = world.getMap(from.mapId);
            const target = world.getMap(receipt.placement.mapId);
            const local = world.toMapPosition(source.id, position);
            const inside =
              local.x >= 0 &&
              local.z >= 0 &&
              local.x < source.grid.cols * source.grid.tileWorldSize &&
              local.z < source.grid.rows * source.grid.tileWorldSize;
            const map = inside ? source : target;
            const point = world.toMapPosition(map.id, position);
            const previous = world.toMapPosition(map.id, previousPosition);
            const dx = point.x - previous.x;
            const dz = point.z - previous.z;
            const facingAngle =
              Math.hypot(dx, dz) > 1e-6 ? facingAngleFromDirection(dx, dz) : previousFacing;
            previousPosition = position;
            previousFacing = facingAngle;
            return {
              mapId: map.id,
              gridX: Math.floor(point.x / map.grid.tileWorldSize),
              gridY: Math.floor(point.z / map.grid.tileWorldSize),
              facingAngle,
              pose: {
                kind: receipt.placement.pose.kind === 'flight' ? 'flight' : 'ground',
                world: point,
              },
            };
          })
        : [copy(receipt.placement)];
    }
    receipt.motion = {
      kind:
        receipt.fall || type === 'flight.drop'
          ? 'fall'
          : type === 'traverse'
            ? 'traverse'
            : previous.pose.kind === 'flight' || receipt.placement.pose.kind === 'flight'
              ? 'fly'
              : 'walk',
      completed: true,
      from,
      route: receipt.route,
      ...(receipt.stepOff ? { stepOff: true } : {}),
    };
    if (type === 'flight.drop' && !receipt.stepOff) receipt.costFeet = 0;
  }
  return receipt;
}

export function validatePlayerArrival(scene, library, characterId, destination) {
  library.get(characterId);
  const world = CampaignWorld.fromScene(scene, { ruleset: library.ruleset, library });
  const map = world.listMaps().some((entry) => entry.id === destination?.mapId)
    ? world.getMap(destination.mapId)
    : null;
  if (map && destination.area === true) return;
  if (
    !map ||
    !Number.isInteger(destination.gridX) ||
    !Number.isInteger(destination.gridY) ||
    destination.gridX < 0 ||
    destination.gridY < 0 ||
    destination.gridX >= map.grid.cols ||
    destination.gridY >= map.grid.rows
  )
    throw gameplayError(
      'Choose an explicit placement cell inside the map',
      'invalid-placement',
      400
    );
}

export function playerDoorState(scene, library, ownedIds, command) {
  const world = CampaignWorld.fromScene(scene, { ruleset: library.ruleset, library });
  const visibility = playerCreatureVisibility({
    world,
    library,
    creatures: scene.creatures,
    ownedIds,
    publishedIds: world.listMaps().map(({ id }) => id),
    observerTokenId: command.observerTokenId,
  });
  const door =
    world.getConnections().find((entry) => entry.id === command.doorId) ||
    (visibility.observer &&
      world.getLogicalPassages().find((entry) => entry.id === command.doorId));
  if (!door || !['door', 'trap-door'].includes(door.kind))
    throw gameplayError('The requested door is not available', 'door-unavailable', 403);
  if (
    !visibility.observer ||
    !nearbyDoors(
      world,
      { mapId: visibility.observer.mapId, world: visibility.observer.pose.world },
      visibility.sightGeometry
    ).some((entry) => entry.id === door.id)
  )
    throw gameplayError(
      'Move your active assigned character within 5 feet of the visible door first',
      'door-forbidden',
      403
    );
  if (command.open && door.locked)
    throw gameplayError('This door is locked. Ask the DM to unlock it', 'door-locked', 403);
  const changed = world.setDoorState(door.id, { open: command.open });
  return { scene: world.save(), door: changed };
}

export async function executePlayerCommand(
  scene,
  library,
  command,
  {
    dice,
    ownedIds = [],
    placementGrant,
    undo = new Map(),
    world,
    ownerFreeRoam = false,
    groundBatch = false,
  } = {}
) {
  if (command.kind === 'place')
    return placePlayerCharacter(scene, library, command.payload, placementGrant);
  if (command.kind === 'move')
    return movePlayerActor(scene, library, command.tokenId, command.payload.target, {
      dice,
      id: command.commandId,
      useSlowFall: command.payload.useSlowFall,
      diceColor: command.payload.diceColor,
      closest: command.payload.closest,
      fallFromEdge: command.payload.fallFromEdge,
      world,
      ownerFreeRoam,
      groundBatch,
    });
  const runtime = gameplayRuntime(scene, library, undo);
  const actor = runtime.actors.find((entry) => entry.id === command.tokenId);
  if (command.kind === 'surface.climb') {
    if (runtime.world.getMovementRules().walking !== 'physical')
      throw gameplayError(
        'Enable physical walking before using authored surface climbing',
        'climb-unavailable'
      );
    if (!actor)
      throw gameplayError('The assigned creature is no longer placed', 'actor-unavailable');
    const saved = scene.creatures.find((entry) => entry.id === actor.id);
    if (
      !['ground', 'grip', 'ledge'].includes(saved.pose.kind) ||
      getTokenConditions(actor).includes('prone')
    )
      throw gameplayError(
        'Stand on a floor or use the current physical wall hold',
        'climb-unavailable'
      );
    const budget = runtime.combat.climbingMovementBudget(actor);
    const gm = postureGeometryContext(runtime, actor),
      map = runtime.world.getMapSnapshot(actor.mapId);
    const unit = map.grid.tileWorldSize / 5,
      dimensions = getTokenBodyDimensions(actor);
    const water = createMovementMediaContext(map, gm.terrainEngine.geometry);
    const feet = (point) => ({ x: point.x / unit, y: point.y / unit, z: point.z / unit });
    if (
      waterRequiresSwimming(water, feet(actor.world), dimensions.height) ||
      (command.payload.surface.kind === 'floor' &&
        waterRequiresSwimming(water, feet(command.payload.surface.point), dimensions.height))
    )
      throw gameplayError('Switch to Swim before entering deep water', 'climb-unavailable');
    const groundPolicy = movementTerrainPolicy(actor, { ruleset: library.ruleset });
    const geometry = navigationGeometry(gm, null, {
      bodyHeightFeet: dimensions.height,
      bodyRadiusFeet: dimensions.width / 2,
      movementPolicy: groundPolicy,
      occupied: movementOccupants(gm, actor, (other) =>
        runtime.world.toMapPosition(
          actor.mapId,
          runtime.world.toCampaignPosition(other.mapId, other.world)
        )
      ),
    });
    const query = {
      mapId: actor.mapId,
      geometry: runtime.world.getMapGeometry(actor.mapId),
      allowanceFeet: budget.allowanceFeet,
      groundAllowanceFeet: budget.groundAllowanceFeet,
      climbAllowanceFeet: budget.climbAllowanceFeet,
      occupants: runtime.actors.filter((entry) => entry !== actor),
      creatureSize: actor.creatureSize,
      avoidGapDrops: true,
      movementTerrain: createMovementTerrainResolver(gm, groundPolicy)(),
      climbMovementTerrain: createMovementTerrainResolver(
        gm,
        movementTerrainPolicy(actor, { ruleset: library.ruleset, travelMode: 'climb' })
      )(),
      groundCostMultiplier: groundMovementCostMultiplier(actor, library.ruleset),
      climbExtraCost: squeezingMovementTax(actor, library.ruleset),
    };
    const surface = command.payload.surface;
    let plan;
    try {
      const grip =
        actor.surfaceHold ??
        (saved.pose.kind === 'ledge'
          ? openingSurfaceGrip(runtime.world, actor.mapId, actor.world, saved.pose.openingId, query)
          : null);
      plan = grip
        ? planSurfaceClimb(runtime.world, actor.mapId, actor.world, grip, surface, query)
        : planSurfaceClimbApproach(runtime.world, actor, surface, {
            ...query,
            spatial: {
              tileWorldSize: map.grid.tileWorldSize,
              elevationUnit: map.terrain.worldElevationUnit,
              worldToGrid: (x, z) => ({
                gridX: Math.floor(x / map.grid.tileWorldSize),
                gridY: Math.floor(z / map.grid.tileWorldSize),
              }),
            },
            range: buildSurfaceRange({
              geometry,
              start: {
                gridX: actor.gridX,
                gridY: actor.gridY,
                xFeet: actor.world.x / unit,
                zFeet: actor.world.z / unit,
                heightFeet: actor.world.y / unit,
              },
              speedFeet: budget.groundAllowanceFeet,
              bodyHeightFeet: dimensions.height,
              bodyRadiusFeet: dimensions.width / 2,
              distanceMetric: runtime.world.getMovementRules().walking,
              costMultiplier: groundMovementCostMultiplier(actor, library.ruleset),
            }),
          });
      if (plan.points.some((point) => point.fallFeet > 0))
        throw new ConnectionUnavailableError('Use Drop to release across an unsupported gap');
    } catch (error) {
      if (
        !(error instanceof ConnectionUnavailableError) &&
        !(error instanceof PhysicalRouteUnavailableError)
      )
        throw error;
      throw gameplayError(error.message, 'climb-unavailable');
    }
    const endpoint = plan.points.at(-1);
    if (!endpoint || endpoint.transient)
      throw gameplayError('The climb has no affordable safe hold', 'climb-unavailable');
    const ticket = runtime.combat.beginConnectionMovement(actor, plan.costFeet, 'climb');
    runtime.combat.finishMovement(ticket, plan.costFeet);
    if (!runtime.combat.active) runtime.combat.completeFreeMovement(actor);
    const next = copy(scene),
      moved = next.creatures.find((entry) => entry.id === actor.id);
    moved.pose = copy(endpoint.pose);
    moved.gridX = Math.floor(endpoint.world.x / map.grid.tileWorldSize);
    moved.gridY = Math.floor(endpoint.world.z / map.grid.tileWorldSize);
    next.combat = runtime.combat.snapshot();
    encodeScene(next, { ruleset: library.ruleset, library });
    const from = sceneActorPlacement(scene, saved);
    const route = plan.points.map((point) => ({
      mapId: actor.mapId,
      gridX: Math.floor(point.world.x / map.grid.tileWorldSize),
      gridY: Math.floor(point.world.z / map.grid.tileWorldSize),
      facingAngle: actor.facingAngle,
      pose: copy(point.pose),
    }));
    return {
      scene: next,
      receipt: {
        type: 'surface.climb',
        tokenId: actor.id,
        costFeet: plan.costFeet,
        motion: { kind: 'traverse', completed: true, from, route },
      },
    };
  }
  if (command.kind.startsWith('medium.')) {
    if (runtime.world.getMovementRules().walking !== 'physical')
      throw gameplayError(
        'Enable physical walking before using movement media',
        'medium-unavailable'
      );
    if (!actor)
      throw gameplayError('The assigned creature is no longer placed', 'actor-unavailable');
    const mode = command.kind === 'medium.enter' ? command.payload.mode : getTokenTravelMode(actor);
    if (!['swim', 'burrow'].includes(mode))
      throw gameplayError('Enter water or diggable earth first', 'medium-unavailable');
    const saved = scene.creatures.find((entry) => entry.id === actor.id);
    if (command.kind === 'medium.enter' && saved.pose.kind !== 'ground')
      throw gameplayError(
        'Leave flight, climbing or the current medium first',
        'medium-unavailable'
      );
    const character = library.get(actor.characterSheetId);
    if (library.rules.movementImpaired(character))
      throw gameplayError(
        'This creature cannot move in its current condition',
        'medium-unavailable'
      );
    const budget = runtime.combat.specialMovementBudget(actor, mode);
    if (mode === 'burrow' && budget.specialAllowanceFeet <= 0)
      throw gameplayError('This creature has no remaining burrowing speed', 'medium-unavailable');
    const gm = postureGeometryContext(runtime, actor);
    const context = createMediumMovementContext(gm, actor, mode, { ruleset: library.ruleset });
    const start = Object.fromEntries(
      ['x', 'y', 'z'].map((axis) => [axis, actor.world[axis] * context.scale])
    );
    let plan;
    try {
      if (command.kind === 'medium.enter' || command.kind === 'medium.exit')
        plan = planMediumTransition({
          context,
          start,
          budget,
          exiting: command.kind === 'medium.exit',
        });
      else {
        let goal;
        if (command.kind === 'medium.move')
          goal = Object.fromEntries(
            ['x', 'y', 'z'].map((axis) => [axis, command.payload.point[axis] * context.scale])
          );
        else {
          const top = context.media.surfaceHeight(
            start,
            mode,
            context.body.height,
            context.body.width / 2
          );
          if (top === null)
            throw new PhysicalRouteUnavailableError('The current medium has no safe surface');
          goal = {
            ...start,
            y:
              command.payload.surface === true
                ? top - (mode === 'swim' ? context.body.height / 2 : context.body.height) - 1e-7
                : start.y + command.payload.feet,
          };
        }
        plan = planPhysicalMediumMovement({ context, start, goal, budget });
      }
    } catch (error) {
      if (!(error instanceof PhysicalRouteUnavailableError)) throw error;
      throw gameplayError(error.message, 'medium-unavailable');
    }
    const from = sceneActorPlacement(scene, saved);
    const ticket =
      plan.costFeet > 0 ? runtime.combat.beginConnectionMovement(actor, plan.costFeet, mode) : null;
    if (ticket) runtime.combat.finishMovement(ticket, plan.costFeet);
    if (!runtime.combat.active) runtime.combat.completeFreeMovement(actor);
    const next = copy(scene);
    const moved = next.creatures.find((entry) => entry.id === actor.id);
    const finalMode = command.kind === 'medium.exit' ? 'ground' : mode;
    moved.pose = {
      kind: finalMode,
      world: Object.fromEntries(
        ['x', 'y', 'z'].map((axis) => [axis, plan.endpoint[axis] / context.scale])
      ),
    };
    moved.gridX = Math.floor(moved.pose.world.x / context.map.grid.tileWorldSize);
    moved.gridY = Math.floor(moved.pose.world.z / context.map.grid.tileWorldSize);
    next.combat = runtime.combat.snapshot();
    encodeScene(next, { ruleset: library.ruleset, library });
    const result = {
      scene: next,
      receipt: {
        type: command.kind,
        tokenId: actor.id,
        mode,
        costFeet: plan.costFeet,
        from,
        route: plan.segments.map((segment, index) => ({
          mapId: actor.mapId,
          gridX: Math.floor(segment.to.x / 5),
          gridY: Math.floor(segment.to.z / 5),
          facingAngle: actor.facingAngle,
          pace: segment.costMultiplier,
          trajectory: physicalTrajectory(segment, context.scale),
          pose: {
            kind: index === plan.segments.length - 1 ? finalMode : mode,
            world: {
              x: segment.to.x / context.scale,
              y: segment.to.y / context.scale,
              z: segment.to.z / context.scale,
            },
          },
        })),
      },
    };
    if (result.receipt.route.length)
      result.receipt.motion = {
        kind: mode,
        completed: true,
        from,
        route: result.receipt.route,
      };
    return result;
  }
  if (command.kind === 'condition.set') {
    const availability = conditionAvailability(
      actor,
      runtime.combat,
      actor?.characterSheetId &&
        ownedIds.includes(actor.characterSheetId) &&
        actor.id === command.observerTokenId
    );
    if (!availability.allowed)
      throw gameplayError(
        availability.reason,
        availability.code,
        availability.code === 'actor-forbidden' ? 403 : 422
      );
    const { condition, active } = command.payload;
    if (condition === 'prone' && active) {
      const clearance = proneConditionClearance(
        postureGeometryContext(runtime, actor),
        actor,
        library.get(actor.characterSheetId)
      );
      if (!clearance.allowed) throw gameplayError(clearance.reason, 'condition-pose');
    }
    await setCharacterCondition(library, actor.characterSheetId, condition, active);
    return { scene, receipt: { type: command.kind, tokenId: actor.id, costFeet: 0 } };
  }
  if (command.kind === 'weapon.draw' || command.kind === 'weapon.stow') {
    if (
      !actor?.characterSheetId ||
      !ownedIds.includes(actor.characterSheetId) ||
      actor.id !== command.observerTokenId
    )
      throw gameplayError(
        'Choose an active assigned character before handling a weapon',
        'actor-forbidden',
        403
      );
    runtime.combat.setWeaponDrawn(actor, command.kind === 'weapon.draw', command.payload.itemId);
    const next = { ...scene, combat: runtime.combat.snapshot() };
    encodeScene(next, { ruleset: library.ruleset, library });
    return { scene: next, receipt: { type: command.kind, tokenId: actor.id } };
  }
  if (command.kind === 'action.undo') {
    const status = runtime.combat.status(actor);
    if (!status.canUndo || (status.active && !status.isTurn))
      throw gameplayError('No matching use can be undone on this turn', 'undo-unavailable');
    await runtime.combat.undoLastUse(actor);
    await library.flush();
    const next = copy(scene);
    next.combat = runtime.combat.snapshot();
    encodeScene(next, { ruleset: library.ruleset, library });
    return {
      scene: next,
      receipt: { type: 'action.undo', tokenId: actor.id },
      undoReceipts: copy(runtime.combat.states.get(actor).undo),
    };
  }
  if (command.kind === 'emote') {
    const { actionId } = command.payload;
    const action = getManualAction(actionId);
    const saved = scene.creatures.find((entry) => entry.id === actor.id);
    const character = library.get(actor.characterSheetId);
    if (
      !action ||
      action.id !== actionId ||
      !supportsVisualAction(saved.type, action) ||
      !canPlayerEmote(saved, character, library, runtime.world)
    )
      throw gameplayError(
        'Choose an available visual action for a grounded, standing creature',
        'emote-unavailable'
      );
    const animationKey =
      action.animation?.key ||
      ('choices' in action && action.choices?.find((key) => key === command.payload.animationKey));
    if (!animationKey || (action.animation && command.payload.animationKey !== undefined))
      throw gameplayError('Choose a canonical visual animation', 'invalid-emote');
    let next = scene;
    if (action.id === 'action-cover') {
      const map = runtime.world.getMap(actor.mapId);
      const tile = map.grid.tileWorldSize;
      const metrics = COVER_POSES.metrics[getCharacterDefinition(saved.type)?.id];
      if (!metrics)
        throw gameplayError('This model has no verified native Cover pose', 'invalid-model', 400);
      const wall = findCoverWall({
        position: actor.world,
        gridX: actor.gridX,
        gridY: actor.gridY,
        cols: map.grid.cols,
        rows: map.grid.rows,
        tileWorldSize: tile,
        minimumHeight: metrics.height * tile,
        getHeight: (x, z) => map.terrain.heights[z][x] * map.terrain.worldElevationUnit,
      });
      if (!wall)
        throw gameplayError('Take Cover requires a supporting adjacent wall', 'cover-unavailable');
      const placement = coverDestination(actor.world, wall, metrics.back * tile, tile);
      if (next === scene) next = copy(scene);
      const covered = next.creatures.find((entry) => entry.id === actor.id);
      covered.pose.world = placement.goal;
      covered.facingAngle = placement.facingAngle;
    }
    if (next !== scene) encodeScene(next, { ruleset: library.ruleset, library });
    return {
      scene: next,
      receipt: {
        type: 'emote',
        tokenId: actor.id,
        actionId: action.id,
        animationKey,
        ...(action.id === 'action-cover'
          ? {
              from: sceneActorPlacement(scene, saved),
              placement: sceneActorPlacement(
                next,
                next.creatures.find((entry) => entry.id === actor.id)
              ),
            }
          : {}),
      },
    };
  }
  if (command.kind === 'movement.settings') {
    if (command.payload.squeezing !== undefined) {
      const saved = scene.creatures.find((entry) => entry.id === actor.id);
      if (['wall', 'grip', 'ledge'].includes(saved.pose.kind))
        throw gameplayError('Finish climbing before changing posture', 'posture-unavailable');
      const posture = postureChangeAvailability(postureGeometryContext(runtime, actor), actor, {
        squeezing: command.payload.squeezing,
      });
      if (!posture.allowed) throw gameplayError(posture.reason, 'posture-unavailable');
    }
    setTokenMovementSettings(actor, command.payload);
    const next = copy(scene);
    const moved = next.creatures.find((entry) => entry.id === actor.id);
    moved.movement = { ...actor.movementSettings };
    encodeScene(next, { ruleset: library.ruleset, library });
    return {
      scene: next,
      receipt: { type: 'movement.settings', tokenId: actor.id, movement: moved.movement },
    };
  }
  if (command.kind === 'facing') {
    const next = copy(scene);
    const moved = next.creatures.find((entry) => entry.id === actor.id);
    moved.facingAngle = command.payload.angle;
    encodeScene(next, { ruleset: library.ruleset, library });
    return {
      scene: next,
      receipt: { type: 'facing', tokenId: actor.id, facingAngle: moved.facingAngle },
    };
  }
  if (command.kind === 'traverse') {
    const status = runtime.combat.status(actor);
    if ((status.active && !status.isTurn) || status.busy || status.downed)
      throw gameplayError('Movement requires your active, available turn', 'not-your-turn');
    const physical = runtime.world
      .getConnections(actor.mapId)
      .find((entry) => entry.id === command.payload.connectionId);
    const logical = runtime.world
      .getLogicalPassages(actor.mapId)
      .find((entry) => entry.id === command.payload.connectionId);
    const outdoor = runtime.world
      .getOutdoorWalkAccesses(actor.mapId)
      .some((entry) => entry.id === command.payload.connectionId);
    if (!physical && !logical && !outdoor)
      throw gameplayError('This connection is not available here', 'unreachable');
    const ladder =
      !actor.flightActive && (physical?.kind === 'ladder' || logical?.kind === 'ladder');
    const budgetMode = ladder ? 'climb' : actor.flightActive ? 'fly' : 'ground';
    const climbing = ladder ? runtime.combat.climbingMovementBudget(actor) : null;
    let plan;
    try {
      const pose = scene.creatures.find((entry) => entry.id === actor.id).pose;
      const travelMode = actor.flightActive ? 'fly' : 'ground';
      const map = runtime.world.getMapSnapshot(actor.mapId);
      const options = {
        travelMode,
        prone: getTokenConditions(actor).includes('prone'),
        creatureSize: actor.creatureSize,
        action: command.payload.action,
        occupants: runtime.actors.filter((entry) => entry !== actor),
        allowanceFeet: climbing
          ? climbing.allowanceFeet
          : playerMovementBudget(runtime.combat, actor, travelMode).remaining,
        ...(climbing ? { groundAllowanceFeet: climbing.groundAllowanceFeet } : {}),
        ...(climbing
          ? {
              movementTerrain: createMovementTerrainResolver({
                campaignWorld: runtime.world,
                campaignMapId: actor.mapId,
                placedTokens: runtime.actors,
                spatial: { tileWorldSize: map.grid.tileWorldSize },
                terrainEngine: { geometry: runtime.world.getMapGeometry(actor.mapId) },
                characterServices: { combat: runtime.combat },
              })(),
            }
          : {}),
        ...(pose.kind === 'ledge' ? { openingHold: pose.openingId } : {}),
        ...(pose.kind === 'grip' ? { surfaceGrip: pose.grip } : {}),
      };
      plan = outdoor
        ? runtime.world.planOutdoorWalkAccess(command.payload.connectionId, actor, options)
        : logical
          ? runtime.world.planLogicalPassage(
              command.payload.connectionId,
              actor.mapId,
              actor.world,
              options
            )
          : runtime.world.planConnection(
              command.payload.connectionId,
              actor.mapId,
              actor.world,
              options
            );
    } catch (error) {
      if (!(error instanceof ConnectionUnavailableError)) throw error;
      throw gameplayError(error.message, 'unreachable');
    }
    if (
      plan.kind === 'window' &&
      plan.travelMode === 'ground' &&
      getTokenConditions(actor).includes('prone')
    )
      throw gameplayError('Stand up before climbing through an opening', 'unreachable');
    if (plan.fall)
      throw gameplayError(
        'Release requires an authoritative physical landing',
        'unsupported-traversal'
      );
    const target = runtime.world.getMap(plan.targetMapId);
    const costFeet = connectionTravelCost(plan, actor);
    const ticket = runtime.combat.beginConnectionMovement(actor, costFeet, budgetMode);
    runtime.combat.finishMovement(ticket, costFeet);
    const next = copy(scene);
    const moved = next.creatures.find((entry) => entry.id === actor.id);
    moved.mapId = plan.targetMapId;
    moved.gridX = Math.floor(plan.targetWorld.x / target.grid.tileWorldSize);
    moved.gridY = Math.floor(plan.targetWorld.z / target.grid.tileWorldSize);
    moved.facingAngle = plan.targetFacingAngle ?? moved.facingAngle + plan.facingDelta;
    moved.pose = { ...(plan.targetPose || { kind: 'ground' }), world: { ...plan.targetWorld } };
    actor.mapId = moved.mapId;
    actor.world = { ...moved.pose.world };
    actor.flightActive = moved.pose.kind === 'flight';
    if (moved.pose.kind === 'grip') actor.surfaceHold = copy(moved.pose.grip);
    else delete actor.surfaceHold;
    if (costFeet > 0) runtime.combat.completeFreeMovement(actor);
    next.combat = runtime.combat.snapshot();
    const doorway = doorwayView(plan);
    followMovedCreature(next, moved, doorway);
    encodeScene(next, { ruleset: library.ruleset, library });
    return {
      scene: next,
      receipt: {
        type: 'traverse',
        tokenId: actor.id,
        costFeet,
        routeFeet: plan.routeFeet,
        placement: sceneActorPlacement(next, moved),
        ...doorway,
        ...(plan.outdoorAccess?.points.length
          ? {
              route: outdoorAccessRoute(
                runtime.world,
                plan,
                sceneActorPlacement(next, moved),
                actor.facingAngle
              ),
            }
          : {}),
      },
    };
  }
  if (command.kind === 'flight.drop') {
    const saved = scene.creatures.find((entry) => entry.id === actor.id);
    const stepOff = command.payload.stepOff;
    if (stepOff && saved.pose.kind !== 'ground')
      throw gameplayError('Stand on the wall crown before stepping off', 'flight-unavailable');
    if (!stepOff && !['flight', 'ledge', 'grip'].includes(saved.pose.kind))
      throw gameplayError('Only an airborne or held creature can drop', 'flight-unavailable');
    const from = runtime.world.getCampaignPosition(actor.id);
    const stepPlan = stepOff
      ? runtime.world.planOutdoorWalkAccess(stepOff.accessId, actor, {
          stepOffSide: stepOff.side,
          allowanceFeet: runtime.combat.active
            ? runtime.combat.movementAllowance(actor)
            : runtime.combat.freeMovementAllowance(actor),
          distanceMetric: runtime.world.getMovementRules().walking,
          occupants: runtime.actors.filter((other) => other !== actor),
        })
      : null;
    const landing =
      stepPlan?.landing || runtime.world.findSupportBelow(from, { mapId: actor.mapId });
    if (
      !landing ||
      (requiresLogicalLandingClearance(landing) &&
        logicalPassageLandingOccupied(
          runtime.world,
          landing,
          runtime.actors.filter((entry) => entry !== actor)
        ))
    )
      throw gameplayError('There is no clear landing below', 'landing-unavailable');
    const distanceFeet = stepPlan
      ? stepPlan.fallDistanceFeet
      : Math.max(0, from.y - landing.positionFeet.y);
    if (stepPlan) {
      const ticket = runtime.combat.beginConnectionMovement(actor, stepPlan.costFeet);
      runtime.combat.finishMovement(ticket, stepPlan.costFeet);
      runtime.combat.completeFreeMovement(actor);
    }
    const fall = await applyPlayerFall(
      runtime,
      scene,
      library,
      actor,
      {
        id: command.commandId,
        distanceFeet,
        useSlowFall: command.payload.useSlowFall,
        diceColor: command.payload.diceColor,
        rollMapId: landing.mapId,
        ignoreFlight: true,
      },
      dice
    );
    if (fall.rerollRequired)
      return {
        scene,
        receipt: {
          type: 'flight.drop',
          tokenId: actor.id,
          rerollRequired: true,
          ...(fall.roll ? { roll: fall.roll } : {}),
        },
      };
    const transfer = campaignLandingForSupport(runtime.world, actor, landing);
    const targetMap = runtime.world.getMap(landing.mapId);
    actor.mapId = landing.mapId;
    actor.world = { ...landing.world };
    actor.gridX = Math.floor(actor.world.x / targetMap.grid.tileWorldSize);
    actor.gridY = Math.floor(actor.world.z / targetMap.grid.tileWorldSize);
    if (transfer) actor.facingAngle = transfer.placement.facingAngle;
    if (stepPlan) {
      actor.facingAngle = stepPlan.targetFacingAngle;
    }
    actor.flightActive = false;
    const next = copy(scene);
    const moved = next.creatures.find((entry) => entry.id === actor.id);
    if (next.version === 3) moved.mapId = actor.mapId;
    moved.gridX = actor.gridX;
    moved.gridY = actor.gridY;
    moved.facingAngle = actor.facingAngle;
    moved.pose = {
      kind: 'ground',
      world: { ...actor.world },
      ...(landing.surfaceId ? { surfaceId: landing.surfaceId } : {}),
    };
    next.combat = runtime.combat.snapshot();
    followMovedCreature(next, moved);
    encodeScene(next, { ruleset: library.ruleset, library });
    return {
      scene: next,
      receipt: {
        type: 'flight.drop',
        tokenId: actor.id,
        distanceFeet,
        result: fall.outcome,
        roll: fall.roll,
        placement: {
          mapId: actor.mapId,
          gridX: actor.gridX,
          gridY: actor.gridY,
          facingAngle: actor.facingAngle,
          pose: moved.pose,
        },
        ...(stepPlan
          ? {
              stepOff: true,
              costFeet: stepPlan.costFeet,
              route: [
                ...stepPlan.route.slice(0, -1),
                {
                  mapId: actor.mapId,
                  world: stepPlan.exitWorld,
                  gridX: Math.floor(stepPlan.exitWorld.x / targetMap.grid.tileWorldSize),
                  gridY: Math.floor(stepPlan.exitWorld.z / targetMap.grid.tileWorldSize),
                },
                stepPlan.route.at(-1),
              ].map((point) => ({
                mapId: actor.mapId,
                gridX: point.gridX,
                gridY: point.gridY,
                facingAngle: actor.facingAngle,
                pose: {
                  kind: 'ground',
                  world: point.world,
                  ...(point.surfaceId ? { surfaceId: point.surfaceId } : {}),
                },
              })),
            }
          : {}),
      },
    };
  }
  if (['flight.takeoff', 'flight.raise', 'flight.lower'].includes(command.kind)) {
    const takeoff = command.kind === 'flight.takeoff';
    const lower = command.kind === 'flight.lower';
    const saved = scene.creatures.find((entry) => entry.id === actor.id);
    const character = runtime.combat.movementCharacter(actor, library.get(actor.characterSheetId));
    const available = library.rules.flightAvailability(character);
    if (!available.allowed || saved.pose.kind !== (takeoff ? 'ground' : 'flight'))
      throw gameplayError(
        available.reason ||
          (takeoff ? 'Take off from a supported floor' : 'Change elevation while airborne'),
        'flight-unavailable'
      );
    const map = runtime.world.getMap(actor.mapId);
    const unit = map.grid.tileWorldSize / 5;
    const distanceFeet = takeoff ? FLIGHT_TAKEOFF_FEET : command.payload.feet;
    let costFeet = distanceFeet;
    const position = {
      ...actor.world,
      y: actor.world.y + (lower ? -distanceFeet : distanceFeet) * unit,
    };
    const physical = runtime.world.getMovementRules().walking === 'physical';
    const dimensions = creatureBodyDimensions(physical ? actor.creatureSize : 'medium');
    if (physical) {
      const gm = postureGeometryContext(runtime, actor);
      const geometry = navigationGeometry(gm, null, {
        movementPolicy: movementTerrainPolicy(actor, {
          ruleset: library.ruleset,
          travelMode: 'fly',
        }),
        bodyHeightFeet: dimensions.height,
        bodyRadiusFeet: dimensions.width / 2,
        avoidWater: true,
      });
      const from = { x: actor.world.x / unit, y: actor.world.y / unit, z: actor.world.z / unit };
      const to = { ...from, y: position.y / unit };
      const multiplier = 1 + squeezingMovementTax(actor, library.ruleset);
      costFeet = geometry.movementTerrain?.active
        ? geometry.movementTerrain.lineCost(from, to, distanceFeet, multiplier)
        : distanceFeet * multiplier;
      if (
        !geometry.isSweptSpaceClear(
          from,
          to,
          dimensions.width / 2,
          Math.min(from.y, to.y),
          Math.max(from.y, to.y) + dimensions.height
        )
      )
        throw gameplayError('There is no clear air for this elevation change', 'flight-blocked');
    }
    const fromFeet = runtime.world.toCampaignPosition(actor.mapId, actor.world);
    const targetFeet = runtime.world.toCampaignPosition(actor.mapId, position);
    const support = !takeoff
      ? runtime.world.findSupportBelow(fromFeet.y >= targetFeet.y ? fromFeet : targetFeet, {
          mapId: actor.mapId,
        })
      : null;
    if (lower && support && targetFeet.y < support.positionFeet.y - 1e-6)
      throw gameplayError('That descent would go below the supported floor', 'flight-blocked');
    const landed = lower && support && Math.abs(targetFeet.y - support.positionFeet.y) <= 1e-6;
    if (
      (support?.sourcePositionFeet || (landed && requiresLogicalLandingClearance(support))) &&
      logicalPassageLandingOccupied(
        runtime.world,
        support,
        runtime.actors.filter((entry) => entry !== actor),
        Math.min(fromFeet.y, targetFeet.y)
      )
    )
      throw gameplayError('There is no clear shaft path or landing', 'landing-unavailable');
    const body = runtime.world.toCampaignBounds(actor.mapId, {
      min: {
        x: actor.world.x - (dimensions.width / 2) * unit,
        y: Math.min(actor.world.y, position.y) + 1e-6,
        z: actor.world.z - (dimensions.width / 2) * unit,
      },
      max: {
        x: actor.world.x + (dimensions.width / 2) * unit,
        y: Math.max(actor.world.y, position.y) + dimensions.height * unit,
        z: actor.world.z + (dimensions.width / 2) * unit,
      },
    });
    if (
      runtime.world
        .getObstacles({ mapId: actor.mapId })
        .some((obstacle) => boundsIntersectSolid(body, obstacle, 1e-6))
    )
      throw gameplayError('There is no clear space for takeoff', 'flight-blocked');
    const ticket = runtime.combat.beginConnectionMovement(actor, costFeet, 'fly');
    runtime.combat.finishMovement(ticket, costFeet);
    runtime.combat.completeFreeMovement(actor);
    actor.world = position;
    actor.flightActive = !landed;
    const next = copy(scene);
    const moved = next.creatures.find((entry) => entry.id === actor.id);
    if (landed) {
      const targetMap = runtime.world.getMap(support.mapId);
      const sourceMap = runtime.world.getMap(actor.mapId);
      if (next.version === 3) moved.mapId = support.mapId;
      moved.gridX = Math.floor(support.world.x / targetMap.grid.tileWorldSize);
      moved.gridY = Math.floor(support.world.z / targetMap.grid.tileWorldSize);
      moved.facingAngle += ((targetMap.quarterTurns - sourceMap.quarterTurns) * Math.PI) / 2;
      moved.pose = {
        kind: 'ground',
        world: support.world,
        ...(support.surfaceId !== 'terrain' ? { surfaceId: support.surfaceId } : {}),
      };
      actor.mapId = support.mapId;
      actor.world = { ...support.world };
    } else moved.pose = { kind: 'flight', world: position };
    next.combat = runtime.combat.snapshot();
    followMovedCreature(next, moved);
    encodeScene(next, { ruleset: library.ruleset, library });
    return {
      scene: next,
      receipt: {
        type: command.kind,
        tokenId: actor.id,
        costFeet,
        placement: {
          mapId: actor.mapId,
          gridX: moved.gridX,
          gridY: moved.gridY,
          facingAngle: moved.facingAngle,
          pose: moved.pose,
        },
      },
    };
  }
  if (command.kind === 'remove') {
    const character = library.get(actor.characterSheetId);
    const saved = scene.creatures.find((entry) => entry.id === actor.id);
    if (
      runtime.combat.active ||
      character.concentration ||
      saved.pose.kind !== 'ground' ||
      runtime.combat.effects.some(
        (effect) => effect.characterId === character.id || effect.targetTokenIds?.includes(actor.id)
      )
    )
      throw gameplayError(
        'Remove a grounded character outside combat after resolving active effects',
        'removal-unavailable'
      );
    runtime.combat.forget(actor);
    const next = copy(scene);
    next.creatures = next.creatures.filter((entry) => entry.id !== actor.id);
    next.combat = runtime.combat.snapshot();
    if (next.version === 3 && next.view.focusTokenId === actor.id) next.view.focusTokenId = null;
    if (next.version !== 3 && next.selection === actor.id) next.selection = null;
    encodeScene(next, { ruleset: library.ruleset, library });
    return { scene: next, receipt: { type: 'remove', tokenId: actor.id } };
  }
  if (command.kind === 'action.use') {
    const targeting = new ServerTargeting({ runtime, scene, library, actor, ownedIds });
    runtime.combat.targeting = targeting;
    const ticket = runtime.combat.prepareAction(
      actor,
      command.payload.actionId,
      command.payload.choice || {}
    );
    const selection = ticket.action.targeting
      ? targeting.validate(actor, ticket.action, command.payload.targeting)
      : null;
    let roll = null;
    const targetRolls = [];
    const rolls = [];
    if (ticket.action.roll) {
      const request = ticket.action.roll;
      const allocations =
        request.attack && selection?.targets.length && !selection.manual
          ? selection.targets.flatMap((target) =>
              Array.from({ length: target.count }, () => target)
            )
          : [null];
      for (const target of allocations) {
        const advantage =
          request.check && (request.advantage === true || target?.advantage?.length > 0);
        const disadvantage =
          request.check &&
          (request.disadvantage === true ||
            target?.disadvantage?.length > 0 ||
            (request.attack && getTokenConditions(actor).includes('prone')));
        const mode =
          !!advantage === !!disadvantage ? 'normal' : advantage ? 'advantage' : 'disadvantage';
        roll = await dice.roll(
          { ...request, mode, diceColor: command.payload.diceColor },
          targeting.rollContext()
        );
        roll.mapId = actor.mapId;
        rolls.push(roll);
        if (roll.rerollRequired) {
          runtime.combat.cancelAction(ticket);
          return {
            scene,
            receipt: {
              type: 'action.use',
              tokenId: actor.id,
              actionId: ticket.action.id,
              rerollRequired: true,
              roll,
              rolls,
            },
          };
        }
        if (target)
          targetRolls.push({
            tokenId: target.tokenId,
            label: `${ticket.action.label} vs ${target.name}`,
            expression: roll.expression,
            text: roll.text,
            summary: roll.summary,
          });
      }
    }
    const result = await runtime.combat.commitAction(
      ticket,
      (targetRolls.length
        ? targetRolls.map((entry) => entry.text).join('\n')
        : roll?.text || ''
      ).slice(0, 10000),
      targetRolls.length > 1 ? null : roll?.summary || null,
      selection,
      targetRolls,
      { queueAttack: command.payload.queueAttack }
    );
    await library.flush();
    const next = copy(scene);
    next.combat = runtime.combat.snapshot();
    encodeScene(next, { ruleset: library.ruleset, library });
    const savedActor = next.creatures.find((entry) => entry.id === actor.id);
    const character = library.get(actor.characterSheetId);
    const visual =
      savedActor.pose.kind === 'ground' && !character.conditions.includes('prone')
        ? (result.visual ?? combatVisualForUse(result, character, library.catalog))
        : null;
    const followupRolls = postActionRolls(result, library.ruleset);
    return {
      scene: next,
      receipt: {
        type: 'action.use',
        tokenId: actor.id,
        actionId: result.id,
        cost: result.cost,
        sequence: result.sequence,
        ...(visual ? { visual } : {}),
        ...(followupRolls.length ? { followupRolls } : {}),
        ...(result.attackResponse ? { attackResponse: result.attackResponse } : {}),
        ...(result.visualDeferred ? { visualDeferred: true } : {}),
        ...(runtime.combat.pendingSpell?.sequence === result.sequence
          ? { spellSavesPending: true }
          : {}),
        ...(roll ? { roll, rolls } : {}),
      },
      undoReceipts: copy(runtime.combat.states.get(actor).undo),
    };
  }
  if (command.kind === 'spell.save') {
    if (
      !actor ||
      !ownedIds.includes(actor.characterSheetId) ||
      library.get(actor.characterSheetId).characterKind === 'npc'
    )
      throw gameplayError(
        'Only the assigned player can answer this save',
        'spell-save-forbidden',
        403
      );
    if (spellSaveRequest(runtime.combat, actor)?.sequence !== command.payload.sequence)
      throw gameplayError('This spell save is no longer pending', 'spell-save-unavailable', 409);
    const request = spellSaveRoll(runtime.combat, actor, command.payload.sequence);
    const targeting = new ServerTargeting({ runtime, scene, library, actor, ownedIds });
    const roll = await dice.roll(
      { ...request, mode: command.payload.mode, diceColor: command.payload.diceColor },
      targeting.rollContext()
    );
    roll.mapId = actor.mapId;
    const receipt = { type: 'spell.save', tokenId: actor.id, roll };
    if (roll.rerollRequired) return { scene, receipt: { ...receipt, rerollRequired: true } };
    const result = await runtime.combat.resolveSpellSave(
      actor,
      command.payload.sequence,
      roll,
      (id) => targeting.getAttackTarget(id)
    );
    await library.flush();
    const next = copy(scene);
    next.combat = runtime.combat.snapshot();
    encodeScene(next, { ruleset: library.ruleset, library });
    const visual = result.use?.visual;
    const caster = visual?.spellImpact && next.creatures.find(({ id }) => id === result.casterId);
    const spellVisual =
      caster?.pose.kind === 'ground'
        ? receiptVisualPresentation(
            visual.spellImpact.castId,
            { kind: 'action.use', tokenId: result.casterId, visual },
            next
          )
        : null;
    return { scene: next, receipt: { ...receipt, ...(spellVisual ? { spellVisual } : {}) } };
  }
  if (command.kind === 'attack.finish') {
    const finished = runtime.combat.finishAttackSeries(actor);
    const next = copy(scene);
    next.combat = runtime.combat.snapshot();
    encodeScene(next, { ruleset: library.ruleset, library });
    const attackVisuals = queuedAttackVisuals(next, actor, finished);
    return { scene: next, receipt: { type: 'attack.finish', tokenId: actor.id, attackVisuals } };
  }
  if (command.kind === 'roll') {
    const targeting = new ServerTargeting({
      runtime,
      scene,
      library,
      actor,
      ownedIds: [actor.characterSheetId],
    });
    const scope = runtime.combat.captureRoll(actor);
    const damage = command.payload.attackDamage;
    const followup = command.payload.followupDamage;
    const parent = damage ?? followup;
    const request = parent
      ? {
          ...(followup
            ? runtime.combat.followupDamageRequest(actor, followup.sequence, followup.part)
            : damage.bonus
              ? runtime.combat.bonusDamageRequest(actor, damage.sequence, damage.bonus)
              : runtime.combat.attackDamageRequest(actor, damage.sequence, damage.part)),
          mode: 'normal',
          diceColor: command.payload.diceColor,
        }
      : command.payload;
    const roll = await dice.roll(request, targeting.rollContext());
    roll.mapId = actor.mapId;
    if (parent) roll.showResult = false;
    if (parent && roll.rerollRequired)
      return { scene, receipt: { type: 'roll', tokenId: actor.id, roll, rerollRequired: true } };
    await runtime.combat.recordRoll(scope, {
      label: roll.label,
      expression: parent && !parent.bonus ? request.expression : roll.expression,
      rollText: roll.text,
      ...(roll.summary ? { rollResult: roll.summary } : {}),
      ...(parent
        ? {
            parentSequence: parent.sequence,
            ...(parent.bonus ? { bonusDamage: true } : { parentPart: parent.part }),
          }
        : {}),
    });
    await library.flush();
    const next = copy(scene);
    next.combat = runtime.combat.snapshot();
    encodeScene(next, { ruleset: library.ruleset, library });
    return { scene: next, receipt: { type: 'roll', tokenId: actor.id, roll } };
  }
  if (command.kind === 'stand') {
    const standing = runtime.combat.standingAvailability(actor);
    if (!standing.allowed) throw gameplayError(standing.reason, 'stand-unavailable');
    await runtime.combat.standUp(actor);
    await library.flush();
    const next = copy(scene);
    next.combat = runtime.combat.snapshot();
    encodeScene(next, { ruleset: library.ruleset, library });
    return { scene: next, receipt: { type: 'stand', tokenId: actor.id } };
  }
  if (command.kind === 'initiative.roll') {
    const { expression, label } = runtime.combat.initiativeRequest(actor);
    const targeting = new ServerTargeting({
      runtime,
      scene,
      library,
      actor,
      ownedIds: [actor.characterSheetId],
    });
    const scope = runtime.combat.captureRoll(actor);
    const roll = await dice.roll(
      {
        expression,
        label,
        mode: command.payload.mode,
        ...(command.payload.diceColor ? { diceColor: command.payload.diceColor } : {}),
      },
      targeting.rollContext()
    );
    roll.mapId = actor.mapId;
    if (roll.rerollRequired)
      return {
        scene,
        receipt: { type: 'initiative.roll', tokenId: actor.id, roll, rerollRequired: true },
      };
    const recorded = runtime.combat.recordInitiative(scope, {
      label: roll.label,
      expression: roll.expression,
      rollText: roll.text,
      ...(roll.summary ? { rollResult: roll.summary } : {}),
    });
    if (recorded.initiativeApplied) {
      try {
        await runtime.combat.beginTurns();
      } catch {
        // A busy combat keeps the completed order; the DM workspace begins it once settled.
      }
    }
    await library.flush();
    const next = copy(scene);
    next.combat = runtime.combat.snapshot();
    encodeScene(next, { ruleset: library.ruleset, library });
    return { scene: next, receipt: { type: 'initiative.roll', tokenId: actor.id, roll } };
  }
  if (command.kind !== 'turn.end')
    throw gameplayError('This player command is not supported', 'unsupported-command', 400);
  if (runtime.combat.activeToken !== actor)
    throw gameplayError('Only your own active turn can be ended', 'not-your-turn');
  const finished = await runtime.combat.endTurn();
  await library.flush();
  const next = copy(scene);
  next.combat = runtime.combat.snapshot();
  encodeScene(next, { ruleset: library.ruleset, library });
  return {
    scene: next,
    receipt: {
      type: 'turn.end',
      tokenId: actor.id,
      ...(finished.length ? { attackVisuals: queuedAttackVisuals(next, actor, finished) } : {}),
    },
  };
}

function queuedAttackVisuals(scene, actor, finished) {
  const saved = scene.creatures.find((entry) => entry.id === actor.id);
  if (saved.pose.kind !== 'ground' || getTokenConditions(actor).includes('prone')) return [];
  const batch = finished.at(-1)?.sequence;
  return finished.flatMap((attack, index) => {
    const { sequence, visual, defenceCancelled } = attack;
    if (
      !visual ||
      defenceCancelled ||
      !canReplayAttackFrom(attack, actor) ||
      !combatTargetMatchesScene(scene, visual)
    )
      return [];
    const entry = receiptVisualPresentation(
      sequence,
      { kind: 'action.use', tokenId: actor.id, visual },
      scene
    );
    return entry
      ? [{ ...entry, attackSeries: true, combo: { batch, index, size: finished.length } }]
      : [];
  });
}

function placePlayerCharacter(scene, library, payload, grant) {
  if (!grant || grant.characterId !== payload.characterId)
    throw gameplayError('This placement destination is not authorized', 'placement-forbidden', 403);
  if (scene.combat.active) throw gameplayError('Place characters outside combat', 'combat-active');
  if (scene.creatures.some((actor) => actor.characterId === payload.characterId))
    throw gameplayError('This character already has a placed actor', 'already-placed', 409);
  if (grant.area && !payload.target)
    throw gameplayError('Choose a floor in the designated placement area', 'invalid-placement');
  const definition = getCharacterDefinition(payload.appearance);
  if (!definition)
    throw gameplayError('Choose an explicit supported character model', 'invalid-model');
  const character = library.get(payload.characterId);
  if (character.tokenAppearance && character.tokenAppearance !== definition.id)
    throw gameplayError("Use this character's saved token appearance", 'appearance-forbidden', 403);
  const runtime = gameplayRuntime(scene, library);
  if (!runtime.world.listMaps().some((entry) => entry.id === grant.mapId))
    throw gameplayError(
      'The designated placement area is no longer available',
      'placement-forbidden',
      403
    );
  const map = runtime.world.getMap(grant.mapId);
  const unit = map.grid.tileWorldSize / 5;
  const target = payload.target || { mapId: grant.mapId, gridX: grant.gridX, gridY: grant.gridY };
  if (
    target.mapId !== grant.mapId ||
    (!grant.area && (target.gridX !== grant.gridX || target.gridY !== grant.gridY))
  )
    throw gameplayError(
      'Place this character only in the DM-designated area',
      'placement-forbidden',
      403
    );
  const elevation = grant.area ? target.elevationFeet : undefined;
  const surface =
    elevation === undefined
      ? null
      : {
          kind: 'floor',
          mapId: grant.mapId,
          point: { y: elevation * unit },
        };
  const pose = placementPose(
    {},
    scene,
    runtime.world,
    grant.mapId,
    target.gridX,
    target.gridY,
    surface
  );
  const next = copy(scene);
  const counts = new Map(next.tokenCounters.types);
  const instanceNumber = (counts.get(definition.id) || 0) + 1;
  counts.set(definition.id, instanceNumber);
  const actor = {
    id: `token-${next.tokenCounters.nextId + 1}`,
    instanceNumber,
    type: definition.id,
    name: character.name,
    nameMode: 'character',
    characterId: character.id,
    ...(scene.version === 3 ? { mapId: grant.mapId } : {}),
    gridX: target.gridX,
    gridY: target.gridY,
    facingAngle: 0,
    movement: { mode: 'walk', type: 'default' },
    allegiance:
      character.characterKind === 'npc' ? (character.disposition ?? 'neutral') : 'neutral',
    creatureType: 'humanoid',
    creatureSize: 'medium',
    pose,
  };
  next.creatures.push(actor);
  next.tokenCounters = { nextId: next.tokenCounters.nextId + 1, types: [...counts] };
  encodeScene(next, { ruleset: library.ruleset, library });
  return {
    scene: next,
    receipt: {
      type: 'place',
      tokenId: actor.id,
      characterId: character.id,
      placement: {
        mapId: grant.mapId,
        gridX: actor.gridX,
        gridY: actor.gridY,
        facingAngle: actor.facingAngle,
        pose: actor.pose,
      },
    },
  };
}
