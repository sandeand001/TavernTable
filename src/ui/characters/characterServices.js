import { afterCharacterCommit } from '../../entities/characters/storageChanges.js';
import { syncLinkedCreatureNames } from '../../entities/creatures/CreatureNames.js';
import { getTokenDisplayName } from '../../entities/creatures/creatureHelpers.js';
import {
  getTokenMovementSettings,
  linkTokenCharacter,
  getTokenFallTraits,
  getTokenConditions,
} from '../../entities/creatures/TokenMovement.js';
import CombatSession from '../../entities/characters/CombatSession.js';
import FallingController from './FallingController.js';
import TargetingController from './TargetingController.js';
import { chooseFurnitureBunk } from './FurnitureChoice.js';
import DefencePrompt from './DefencePrompt.js';
import {
  defenceRequestFor,
  pendingBladeDefence,
} from '../../entities/characters/combat/DefensiveDecisions.js';
import { spellSaveRequest, spellSaveRoll } from '../../entities/characters/combat/SpellImpacts.js';
import { presentCommittedCombatVisual } from './playActions.js';
import { GameErrors } from '../../utils/error/ErrorHandler.js';
import { postureChangeAvailability } from '../../entities/creatures/movement/postureClearance.js';
import { setCharacterCondition } from '../../entities/characters/CharacterConditions.js';
import { MOVEMENT_CONDITIONS } from '../../config/TokenMovementConfig.js';
import { queueCampaignOperation } from '../../campaigns/SceneWorld.js';

const pendingCharacters = new WeakMap();

async function assignedCharacterIds(services) {
  const store = services.workspace?.store;
  const campaignId = services.campaign?.id ?? services.library.campaign?.id;
  if (store?.identity?.role === 'dm') {
    const { players } = await store.sessionCall('sessionInfo', [campaignId]);
    return new Set(
      players.filter((player) => !player.revoked).flatMap(({ characterIds }) => characterIds)
    );
  }
  if (store?.capabilities?.invitations === true) {
    const seats = await store.listSeats(campaignId);
    return new Set(seats.flatMap(({ characterIds }) => characterIds));
  }
  return new Set();
}

export function notifyCombatChanged(gameManager) {
  window.dispatchEvent(new CustomEvent('taverntable:combatChanged', { detail: { gameManager } }));
}

export function connectCharacterServices(gameManager, services) {
  if (
    !services?.library?.ruleset ||
    services.library.ruleset !== services.catalog?.ruleset ||
    (services.campaign && services.campaign.ruleset !== services.library.ruleset)
  ) {
    throw new Error('Character services require a matching campaign ruleset and catalog');
  }
  if (services.sessionRole === 'player' && gameManager.playerInput) {
    gameManager.characterServices?.defencePrompt?.dispose();
    gameManager.characterServices?.falling?.dispose();
    gameManager.characterServices?.targeting?.dispose();
    const connected = {
      ...services,
      combat: null,
      falling: null,
      targeting: null,
      playerGameplay: gameManager.playerInput,
      chooseFurnitureBunk: (token, levels) => chooseFurnitureBunk({ gameManager, token, levels }),
    };
    gameManager.characterServices = connected;
    return connected;
  }
  if (
    gameManager.characterServices?.library === services.library &&
    gameManager.characterServices.combat
  )
    return gameManager.characterServices;
  gameManager.characterServices?.falling?.dispose();
  gameManager.characterServices?.targeting?.dispose();
  gameManager.characterServices?.combat?.dispose();
  gameManager.characterServices?.defencePrompt?.dispose();
  gameManager.campaignRequests?.dispose();
  gameManager.campaignRequests = null;
  const combat = new CombatSession({
    library: services.library,
    standingClearance: (token, character) =>
      postureChangeAvailability(gameManager, token, { standing: true, character }),
    getLocationId: (token) => gameManager.campaignWorld?.getLocationId(token.mapId) ?? null,
    hasToken: (token) => gameManager.placedTokens.includes(token),
    getTokens: () => gameManager.placedTokens,
    canHandleWeapon: (token) =>
      !gameManager.token3DAdapter?.isWallAttached?.(token) &&
      !gameManager.token3DAdapter?._getManualAnimationState?.(token)?.furniturePlacement,
    isMoving: (token) =>
      gameManager.campaignViewBusy ||
      !!gameManager.campaignMapFailure ||
      gameManager.sceneAutosave?.ready === false ||
      !!gameManager.inputCoordinator?.savedCharacterPending ||
      !!gameManager.terrainEngine?.hasPendingStroke ||
      gameManager.token3DAdapter?.isMovementInProgress?.(token) ||
      false,
    isSceneMoving: () =>
      gameManager.campaignViewBusy ||
      !!gameManager.campaignMapFailure ||
      gameManager.placedTokens.some(
        (token) => gameManager.token3DAdapter?.isMovementInProgress?.(token) || false
      ),
  });
  const connected = {
    ...services,
    combat,
    setCondition: (token, condition, active) =>
      queueCampaignOperation(gameManager, 'pointer', () =>
        afterCharacterCommit(
          editTokenCondition(gameManager, connected, token, condition, active),
          () => {
            notifyCharacterChanged(gameManager, token.characterSheetId);
            return true;
          }
        )
      ),
    chooseFurnitureBunk: (token, levels) => chooseFurnitureBunk({ gameManager, token, levels }),
  };
  gameManager.characterServices = connected;
  connected.falling = new FallingController({
    gameManager,
    library: services.library,
    combat,
    getCharacter: (token) => getTokenCharacter(gameManager, token, connected),
    onChanged: (id) => notifyCharacterChanged(gameManager, id),
  });
  if (gameManager.spatial && typeof gameManager.getTerrainHeight === 'function') {
    connected.targeting = new TargetingController({
      gameManager,
      library: services.library,
      session: combat,
      onChanged: (id) => notifyCharacterChanged(gameManager, id),
    });
    combat.targeting = connected.targeting;
  }
  combat.subscribe(() => {
    gameManager.campaignRequests?.flush();
    // Reservations publish before their playback job is installed.
    if (gameManager.token3DAdapter) gameManager.token3DAdapter._movementRangeDirty = true;
    notifyCombatChanged(gameManager);
    connected.defencePrompt?.refresh();
  });
  let assignmentCheck;
  let checkedCast;
  let assignments;
  let assignmentError;
  const checkAssignments = () => {
    const cast = combat.pendingSpell;
    if (!cast || assignmentCheck === cast) return;
    assignmentCheck = cast;
    void assignedCharacterIds(connected)
      .then((ids) => {
        if (assignmentCheck !== cast) return;
        assignments = ids;
        checkedCast = cast;
        assignmentError = null;
      })
      .catch((error) => {
        if (assignmentCheck !== cast) return;
        assignmentError = error;
        checkedCast = null;
        GameErrors.input(error, { component: 'DefencePrompt', operation: 'spellSaveOwners' });
      })
      .finally(() => connected.defencePrompt?.refresh());
  };
  connected.defencePrompt = new DefencePrompt({
    isReady: () => !gameManager.campaignViewBusy && gameManager.sceneAutosave?.ready !== false,
    getRequest: () => {
      const pending = pendingBladeDefence(combat);
      const target = gameManager.placedTokens.find(
        (token) => token.id === pending?.visual.resolution.targetId
      );
      if (target) return defenceRequestFor(combat, target);
      if (!combat.pendingSpell) return null;
      checkAssignments();
      if (checkedCast !== combat.pendingSpell) return null;
      for (const token of gameManager.placedTokens) {
        const request = spellSaveRequest(combat, token);
        if (
          request &&
          !combat.isActionBusy(token) &&
          (combat.library.get(token.characterSheetId).characterKind === 'npc' ||
            !assignments.has(token.characterSheetId))
        )
          return request;
      }
      return null;
    },
    getWaiting: () =>
      !combat.pendingSpell
        ? ''
        : assignmentError
          ? 'Could not check spell save owners — retry'
          : `Waiting for ${combat.pendingSpell.targets.filter(({ outcome }) => outcome === 'pending').length} spell saving throw(s)`,
    retry: () => {
      assignmentCheck = null;
      assignmentError = null;
      checkAssignments();
    },
    respond: async (request, option, choice) => {
      const token = gameManager.placedTokens.find(
        (token) => token.id === request.tokenId && token.characterSheetId === request.characterId
      );
      if (request.kind === 'spell-save') {
        const find = (id) => gameManager.placedTokens.find((token) => token.id === id);
        const confirmOwner = async () => {
          if (!token || spellSaveRequest(combat, token)?.sequence !== request.sequence)
            throw new Error('This spell save is no longer pending');
          if (
            combat.library.get(token.characterSheetId).characterKind !== 'npc' &&
            (await assignedCharacterIds(connected)).has(token.characterSheetId)
          )
            throw new Error('The assigned player must answer this saving throw');
        };
        await confirmOwner();
        const { rollDiceExpression } = await import('../../systems/dice/dice.js');
        const roll = await rollDiceExpression(
          { ...spellSaveRoll(combat, token, request.sequence), mode: choice.mode },
          { publish: false }
        );
        if (roll.cancelled) return null;
        await confirmOwner();
        const result = await combat.resolveSpellSave(token, request.sequence, roll, find);
        notifyCharacterChanged(gameManager, token.characterSheetId);
        const caster = find(result.casterId);
        if (result.pending) return null;
        if (!caster || !result.use?.visual?.spellImpact)
          return {
            warning: ' The cast was resolved but its original placement is no longer available.',
          };
        const warning = await presentCommittedCombatVisual(
          { gameManager, services: connected, token: caster, characterId: caster.characterSheetId },
          result.use
        );
        return { warning };
      }
      if (!token || pendingBladeDefence(combat)?.sequence !== request.sequence)
        throw new Error('This defensive decision has already ended');
      const used = await combat.runWhenReady(token, () =>
        combat.respondToDefence(token, option.actionId, choice)
      );
      const warning = await presentCommittedCombatVisual(
        { gameManager, services: connected, token, characterId: token.characterSheetId },
        used
      );
      notifyCharacterChanged(gameManager, token.characterSheetId);
      return { warning };
    },
    onError: (error) =>
      GameErrors.input(error, { component: 'DefencePrompt', operation: 'respond' }),
  }).attach();
  return connected;
}

export async function loadCharacterServices(gameManager) {
  if (gameManager.characterServices)
    return connectCharacterServices(gameManager, gameManager.characterServices);
  if (!gameManager.campaignContext?.campaign)
    throw new Error('Choose a campaign before opening character data');
  return connectCharacterServices(gameManager, gameManager.campaignContext);
}

export function getTokenCharacter(gameManager, token, services) {
  if (!gameManager.placedTokens.includes(token)) {
    throw new Error('Select a creature in the current scene');
  }
  if (gameManager.playerInput && (!token.owned || !token.characterSheetId))
    throw new Error('Only assigned character sheets are available to this player');
  const previousSpeed = getTokenMovementSettings(token).speed;
  const link = (id) => {
    if (!gameManager.placedTokens.includes(token)) {
      throw new Error('The character was saved, but its creature was removed before linking');
    }
    token.characterSheetId = id;
    const character = linkTokenCharacter(token, services.library, id);
    if (previousSpeed !== character.speed) gameManager.token3DAdapter?.refreshMovementRange?.();
    return character;
  };
  if (token.characterSheetId) return link(token.characterSheetId);
  if (pendingCharacters.has(token)) return pendingCharacters.get(token);
  const result = afterCharacterCommit(
    services.library.create(getTokenDisplayName(token), {
      linkTokenId: token.id,
      fallTraits: getTokenFallTraits(token),
      conditions: [...getTokenConditions(token)],
    }),
    link
  );
  if (typeof result?.then !== 'function') return result;
  const pending = result.finally(() => {
    if (pendingCharacters.get(token) === pending) pendingCharacters.delete(token);
  });
  pendingCharacters.set(token, pending);
  return pending;
}

export function conditionEditAvailability(
  gm,
  services,
  token,
  condition,
  active,
  character = null
) {
  const unavailable = (reason) => ({ allowed: false, reason });
  if (!services?.library || !token) return unavailable('Wait for the character data to load.');
  if (services.sessionRole === 'player' || services.playerGameplay) {
    if (!services.playerGameplay || ['library', 'assigned'].includes(services.sheetContext))
      return unavailable('Use the active assigned creature on the board to edit statuses.');
    return services.playerGameplay.conditionAvailability(token, condition, active);
  }
  if (services.sheetContext !== 'library' && !gm.placedTokens?.includes(token))
    return unavailable('Choose a creature on this board.');
  if (gm.campaignMapFailure || gm.sceneAutosave?.error)
    return unavailable((gm.campaignMapFailure || gm.sceneAutosave.error).message);
  if (
    gm.campaignViewBusy ||
    services.library.isSaving ||
    services.combat?.hasPendingDefence?.() ||
    services.combat?.isActorBusy?.(token) ||
    gm.token3DAdapter?.isMovementInProgress?.(token) ||
    gm.token3DAdapter?.isWallAttached?.(token)
  )
    return unavailable('Finish the current action, movement, or save before changing statuses.');
  if (condition === 'prone' && !active) {
    if (services.sheetContext === 'library')
      return unavailable('Place this character on the board to stand using its movement.');
    if (token.characterSheetId) return services.combat.standingAvailability(token, character);
  }
  return { allowed: true, reason: null };
}

export function editTokenCondition(gm, services, token, condition, active) {
  if (!MOVEMENT_CONDITIONS.includes(condition) || typeof active !== 'boolean')
    throw new Error('Choose a supported status and whether to apply or remove it.');
  const allowed = conditionEditAvailability(gm, services, token, condition, active);
  if (!allowed.allowed) throw new Error(allowed.reason);
  if (services.playerGameplay)
    return services.playerGameplay.setCondition(token, condition, active);
  const { library } = services;
  return afterCharacterCommit(
    token.characterSheetId
      ? library.get(token.characterSheetId)
      : getTokenCharacter(gm, token, services),
    (character) => {
      if (character.conditions.includes(condition) === active) return false;
      if (condition === 'prone' && !active) return services.falling.stand(token);
      return setCharacterCondition(library, character.id, condition, active);
    }
  );
}

export function notifyCharacterChanged(gameManager, characterId, entryKind = null, origin = null) {
  gameManager.characterServices?.targeting?.beginQuery();
  gameManager.characterServices?.combat?.syncEffects();
  gameManager.characterServices?.defencePrompt?.refresh();
  syncLinkedCreatureNames(gameManager, characterId);
  for (const token of gameManager.placedTokens) {
    if (token.characterSheetId === characterId) {
      gameManager.characterServices?.combat?.syncWeaponEquipment?.(token);
      gameManager.token3DAdapter?.refreshTokenAppearance?.(token);
      gameManager.token3DAdapter?.syncProneState?.(token);
    }
  }
  gameManager.token3DAdapter?.refreshMovementRange?.();
  window.dispatchEvent(
    new CustomEvent('taverntable:characterChanged', {
      detail: { gameManager, characterId, entryKind, origin },
    })
  );
}
