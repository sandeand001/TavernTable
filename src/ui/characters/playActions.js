import {
  getTokenConditions,
  getTokenMovementSettings,
} from '../../entities/creatures/TokenMovement.js';
import { combatVisualForUse } from '../../entities/characters/combat/ActionVisuals.js';
import {
  canReplayAttackFrom,
  queuedAttacks,
} from '../../entities/characters/combat/AttackSeries.js';
import { postActionRolls } from '../../entities/characters/combat/HitDamage.js';
import {
  holdAttackWeapons,
  playAttackVisuals,
} from '../../scene/token-adapter/AttackCombination.js';
import { GameErrors } from '../../utils/error/ErrorHandler.js';
import { repeatAttackLimit } from './attackTargetSelection.js';
import { previewTargetingFacing } from '../../coordinators/TargetingBoard.js';

export async function rollForSheet(
  context,
  request,
  { recordHistory = true, parentSequence, parentPart, bonusDamage, showResult = true } = {}
) {
  const advantage =
    request.check && (context.rollMode === 'advantage' || request.advantage === true);
  const disadvantage =
    request.check &&
    (context.rollMode === 'disadvantage' ||
      request.disadvantage === true ||
      (request.attack && getTokenConditions(context.token).includes('prone')) ||
      ((request.attack || request.saveAbility === 'dex') &&
        getTokenMovementSettings(context.token).squeezing === true &&
        context.services.library.ruleset === '2014'));
  const mode = advantage === disadvantage ? 'normal' : advantage ? 'advantage' : 'disadvantage';
  const token = context.token;
  const characterId = context.characterId;
  if (context.services.playerGameplay) {
    if (context.services.sheetContext === 'library')
      throw new Error('Place this character before using world dice actions');
    context.rollStatus.textContent = `Waiting for the host: ${request.label}...`;
    const gameplay = context.services.playerGameplay;
    const result = await (parentSequence
      ? gameplay.rollFollowupDamage(token, parentSequence, parentPart)
      : request.initiative
        ? gameplay.rollInitiative(token, { mode })
        : gameplay.roll(token, {
            expression: request.expression,
            label: request.label,
            mode,
          }));
    const roll = result.receipt.roll;
    if (!context.disposed && context.token === token && context.characterId === characterId)
      context.rollStatus.textContent = roll.text;
    return roll;
  }
  const session = context.services.combat;
  const scope = recordHistory ? session.captureRoll(token) : null;
  context.rollStatus.textContent = `Rolling ${request.label}...`;
  const { rollDiceExpression } = await import('../../systems/dice/dice.js');
  const result = await rollDiceExpression(
    {
      expression: request.expression,
      mode,
      label: request.label,
    },
    { showResult }
  );
  if (recordHistory && !result.cancelled) {
    const entry = {
      label: request.label,
      expression: request.expression,
      rollText: result.text,
      ...(result.summary !== undefined ? { rollResult: result.summary } : {}),
      ...(parentSequence ? { parentSequence } : {}),
      ...(parentPart !== undefined ? { parentPart } : {}),
      ...(bonusDamage ? { bonusDamage: true } : {}),
    };
    if (request.initiative) session.recordInitiative(scope, entry);
    else session.recordRoll(scope, entry);
  }
  if (!context.disposed && context.token === token && context.characterId === characterId) {
    context.rollStatus.textContent = result.text;
  }
  return result;
}

function setQueueStatus(context, message) {
  context.rollStatus.textContent = message;
  if (context.combatPopup) context.combatPopup.queueStatus = message;
}

export async function performPlayAction(context, actionId, choice = {}) {
  if (context.selectedAttackBatch || context.rollingSelectedAttacks) {
    setQueueStatus(
      context,
      'Finish or discard the unrolled selections in the attack window first.'
    );
    context.combatPopup?.queued();
    return null;
  }
  const { token, characterId } = context;
  const turn = attackSelectionTurn(context, token);
  const popup = context.combatPopup;
  const closeVersion = popup?.closeVersion;
  const result = await performSinglePlayAction(context, actionId, choice);
  if (
    popup &&
    popup.closeVersion === closeVersion &&
    context.token === token &&
    context.characterId === characterId &&
    !context.disposed
  ) {
    const use = result?.use;
    const rolls = context.services.playerGameplay
      ? use?.followupRolls
      : postActionRolls(use, context.services.library.ruleset);
    popup.completeTargeting(use, rolls);
  }
  if (result?.attackSelections?.length && context.token === token && !context.disposed) {
    context.selectedAttackBatch = {
      token,
      characterId,
      turn,
      actionId,
      choice,
      selections: result.attackSelections,
    };
    await continueSelectedAttacks(context);
  }
  return result?.use ?? null;
}

function attackSelectionTurn(context, token) {
  const { playerGameplay, combat } = context.services;
  if (playerGameplay) {
    const turn = playerGameplay.commands.getState().gameplay.turn;
    return turn?.tokenId === token.id ? turn.number : null;
  }
  return combat && combat.activeToken === token ? combat.turn : null;
}

export async function continueSelectedAttacks(context) {
  const batch = context.selectedAttackBatch;
  if (!batch || context.rollingSelectedAttacks) return;
  const { playerGameplay, combat } = context.services;
  const current = () =>
    !context.disposed &&
    context.token === batch.token &&
    context.characterId === batch.characterId &&
    attackSelectionTurn(context, batch.token) === batch.turn &&
    batch.turn !== null;
  const awaitingDefence = () =>
    playerGameplay
      ? playerGameplay.commands.availability('attack.finish', batch.token.id).code ===
        'defence-pending'
      : combat.hasPendingDefence();
  context.rollingSelectedAttacks = true;
  if (context.combatPopup) context.combatPopup.queueStatus = '';
  context.combatPopup?.show('queue');
  try {
    while (context.selectedAttackBatch === batch && batch.selections.length) {
      if (!current()) {
        context.selectedAttackBatch = null;
        if (!context.disposed)
          setQueueStatus(context, 'The active turn changed. The unrolled attacks were not used.');
        break;
      }
      if (awaitingDefence()) break;
      const result = await performSinglePlayAction(
        context,
        batch.actionId,
        batch.choice,
        batch.selections[0]
      );
      if (context.selectedAttackBatch !== batch) break;
      if (!result?.use) {
        context.selectedAttackBatch = null;
        setQueueStatus(
          context,
          `${context.rollStatus.textContent} The remaining selections were not rolled.`
        );
        break;
      }
      batch.selections.shift();
    }
    if (!batch.selections.length && context.selectedAttackBatch === batch)
      context.selectedAttackBatch = null;
  } catch (error) {
    context.selectedAttackBatch = null;
    if (!context.disposed) setQueueStatus(context, error.message);
    context._failure(error, 'rollSelectedAttacks');
  } finally {
    context.rollingSelectedAttacks = false;
    if (!context.disposed) context.render();
  }
}

async function performSinglePlayAction(context, actionId, choice, targetSelection = null) {
  const token = context.token;
  const characterId = context.characterId;
  if (context.services.playerGameplay) {
    try {
      if (context.services.sheetContext === 'library')
        throw new Error('Place this character before using world actions');
      context.rollStatus.textContent = 'Waiting for the host to resolve this action...';
      let closeVersion;
      const result = await context.services.playerGameplay.useAction(
        token,
        actionId,
        choice,
        (targeting) => {
          const mount = context.combatPopup?.targetHost(targeting);
          closeVersion = context.combatPopup?.closeVersion;
          return mount;
        },
        targetSelection
      );
      if (result.cancelled) {
        context.rollStatus.textContent = result.reason || 'Cancelled; no costs spent.';
        return null;
      }
      if (result.receipt.rerollRequired) {
        context.rollStatus.textContent = 'The attack roll was cocked. No attack was spent.';
        return null;
      }
      if (!context.disposed && context.token === token && context.characterId === characterId) {
        context.rollStatus.textContent =
          result.outcome === 'duplicate'
            ? 'Already applied.'
            : result.receipt.roll?.text ||
              (result.receipt.spellSavesPending
                ? 'Cast saved. Waiting for the targets’ saving throws.'
                : 'Action saved.');
        if (
          result.receipt.visualDeferred &&
          !result.receipt.spellSavesPending &&
          !result.receipt.attackResponse
        )
          context.combatPopup?.queued();
        context._run(() => {}, 'Host action and resources updated.', false);
      }
      const attackSelections =
        closeVersion === context.combatPopup?.closeVersion ? result.attackSelections : undefined;
      return {
        use: result.receipt,
        attackSelections,
      };
    } catch (error) {
      context.rollStatus.textContent = error.message;
      context._failure(error, 'playerAction');
      return null;
    }
  }
  const session = context.services.combat;
  const world = context.gameManager.campaignWorld;
  if (session.isActorBusy(token) || session.actionRequests.has(token))
    context.rollStatus.textContent = 'Action queued...';
  try {
    return await session.runWhenReady(token, () => {
      if (
        context.disposed ||
        context.token !== token ||
        context.characterId !== characterId ||
        context.gameManager.campaignWorld !== world
      )
        throw new Error('The creature or campaign changed before the queued action could run');
      return executePlayAction(context, actionId, { ...choice }, targetSelection);
    });
  } catch (error) {
    context._failure(error, 'queuedPlayAction');
    return null;
  }
}

async function executePlayAction(context, actionId, choice, targetSelection) {
  const token = context.token;
  const characterId = context.characterId;
  const session = context.services.combat;
  let ticket;
  let rollScope;
  let rollRequest;
  let rolled = null;
  let selection = null;
  let attackSelections;
  let closeVersion;
  let committed = false;
  let recordedUncommitted = false;
  const targetRolls = [];
  const targetRollScopes = [];
  const finishTargeting = () => {
    if (targetSelection) context.gameManager.token3DAdapter?.previewCombatFacing?.(token);
    else context.services.targeting?.finish();
  };
  const recordUncommitted = () => {
    if (recordedUncommitted) return;
    recordedUncommitted = true;
    for (const [index, roll] of targetRolls.entries())
      session.recordRoll(targetRollScopes[index], {
        label: `${roll.label} (use not committed)`,
        expression: roll.expression,
        rollText: roll.text,
        ...(roll.summary ? { rollResult: roll.summary } : {}),
      });
  };
  try {
    rollScope = session.captureRoll(token);
    ticket = session.prepareAction(token, actionId, choice);
    if (ticket.action.targeting && context.services.targeting) {
      const attackFacing =
        ticket.action.roll?.attack &&
        ticket.action.cost !== 'reaction' &&
        session.activeToken === token
          ? {
              targetId: queuedAttacks(session, token)[0]?.targetingSelection?.targets?.[0]?.tokenId,
            }
          : null;
      const targeting = context.services.targeting;
      selection = targetSelection
        ? targeting.validate(token, ticket.action, targetSelection)
        : await targeting.choose(
            token,
            ticket,
            context.combatPopup?.targetHost(targeting),
            repeatAttackLimit(ticket.action, session.status(token)),
            attackFacing
          );
      if (selection.attackSelections) {
        const [first, ...remaining] = selection.attackSelections;
        if (!first) throw new Error('Choose at least one attack target');
        selection = targeting.validate(token, ticket.action, first);
        attackSelections = remaining;
        closeVersion = context.combatPopup?.closeVersion;
      }
      if (selection.cancelled) {
        if (session.isActionPending(ticket)) session.cancelAction(ticket);
        context.rollStatus.textContent = 'Cancelled; no costs spent.';
        return null;
      }
      if (attackFacing || targetSelection || attackSelections)
        previewTargetingFacing(context.gameManager, token, selection.targets, null, attackFacing);
      if (
        ticket.action.kind === 'spell' &&
        ((selection.slotLevel !== undefined && selection.slotLevel !== ticket.action.slotLevel) ||
          (selection.variant !== undefined &&
            selection.variant !== ticket.action.targeting.variant))
      ) {
        ticket = await session.changeSpellChoices(ticket, {
          ...ticket.choice,
          ...(selection.slotLevel !== undefined ? { slotLevel: selection.slotLevel } : {}),
          ...(selection.variant !== undefined ? { variant: selection.variant } : {}),
        });
      }
    }
    const character = context.services.library.get(characterId);
    rollRequest = ticket.action.roll
      ? { ...ticket.action.roll, label: `${character.name}: ${ticket.action.roll.label}` }
      : null;
    if (rollRequest?.attack && selection?.targets.length && !selection.manual) {
      for (const target of selection.targets) {
        for (let index = 0; index < target.count; index++) {
          if (
            context.disposed ||
            context.token !== token ||
            token.characterSheetId !== characterId ||
            !context.gameManager.placedTokens.includes(token) ||
            !session.isActionPending(ticket)
          )
            throw new Error('Creature changed while resolving the use; no costs were spent');
          const targetRollScope = session.captureRoll(token);
          rolled = await rollForSheet(
            context,
            {
              ...rollRequest,
              label:
                `${rollRequest.label} vs ${target.name}${target.count > 1 ? ` (${index + 1}/${target.count})` : ''}`.slice(
                  0,
                  240
                ),
              advantage: target.advantage?.length > 0,
              disadvantage: target.disadvantage?.length > 0,
            },
            { recordHistory: false }
          );
          if (rolled.cancelled) break;
          targetRollScopes.push(targetRollScope);
          targetRolls.push({
            tokenId: target.tokenId,
            label: `${ticket.action.label} vs ${target.name}`,
            expression: rollRequest.expression,
            text: rolled.text,
            ...(rolled.summary ? { summary: rolled.summary } : {}),
          });
        }
        if (rolled?.cancelled) break;
      }
    } else {
      rolled = rollRequest
        ? await rollForSheet(context, rollRequest, { recordHistory: false })
        : null;
    }
    if (rolled?.cancelled) {
      if (session.isActionPending(ticket)) session.cancelAction(ticket);
      finishTargeting();
      recordUncommitted();
      context.rollStatus.textContent = 'Cancelled; no costs spent.';
      return null;
    }
    if (
      context.disposed ||
      context.token !== token ||
      token.characterSheetId !== characterId ||
      !context.gameManager.placedTokens.includes(token) ||
      !session.isActionPending(ticket)
    ) {
      throw new Error('Creature changed while resolving the use; no costs were spent');
    }
    const rollText = (
      targetRolls.length ? targetRolls.map((roll) => roll.text).join('\n') : rolled?.text || ''
    ).slice(0, 10000);
    const used = await session.commitAction(
      ticket,
      rollText,
      targetRolls.length > 1 ? null : (rolled?.summary ?? null),
      selection,
      targetRolls,
      { queueAttack: true }
    );
    committed = true;
    const visualWarning = await presentCommittedCombatVisual(context, used);
    if (used.kind === 'spell') context.slotLevels?.set(used.spellId, used.slotLevel);
    const remaining =
      closeVersion === context.combatPopup?.closeVersion ? attackSelections : undefined;
    if (!context.disposed && context.token === token) {
      const adapter = context.gameManager.token3DAdapter;
      if (session.pendingSpell?.sequence === used.sequence)
        adapter?.retainPendingSpellFacing?.(token, session.pendingSpell);
      else if (used.attackSeries) adapter?.retainCombatFacing?.(token);
    }
    finishTargeting();
    if (used.attackSeries && !used.attackResponse) context.combatPopup?.queued();
    context.rollStatus.textContent =
      rolled?.text ||
      `${used.label}${selection?.targets.length ? `: ${selection.targets.map((target) => target.name).join(', ')}` : ''}`;
    context.rollStatus.textContent += visualWarning;
    context._run(() => {}, 'Use and resource costs saved.');
    return {
      use: used,
      attackSelections: remaining,
    };
  } catch (error) {
    if (ticket && session.isActionPending(ticket) && !session.isActionCommitting(ticket))
      session.cancelAction(ticket);
    let failure = error;
    if (!committed && targetRolls.length && !recordedUncommitted) {
      try {
        recordUncommitted();
      } catch (historyError) {
        failure = new AggregateError(
          [error, historyError],
          'Use failed and its attack-roll history could not be updated'
        );
      }
    } else if (!committed && !targetRolls.length && rolled && !rolled.cancelled) {
      try {
        session.recordRoll(rollScope, {
          label: `${rollRequest.label} (use not committed)`,
          expression: rollRequest.expression,
          rollText: rolled.text,
          ...(rolled.summary !== undefined ? { rollResult: rolled.summary } : {}),
        });
      } catch (historyError) {
        failure = new AggregateError(
          [error, historyError],
          'Use failed and its roll history could not be updated'
        );
      }
    }
    if (!context.disposed && context.token === token && context.characterId === characterId) {
      context.rollStatus.textContent = `${committed ? 'Use saved, but the view failed to update' : 'Use failed'}: ${failure.message}`;
    }
    context._failure(failure, 'playAction');
    finishTargeting();
    return null;
  }
}

export async function presentCommittedCombatVisual(
  context,
  used,
  { attackSeriesId, flow, skipSharedVisual } = {}
) {
  let warning =
    used.visualDeferred &&
    !used.attackSeries &&
    used.kind === 'spell' &&
    context.services.combat?.pendingSpell?.sequence === used.sequence
      ? ' Waiting for the targets’ saving throws.'
      : used.visual?.resolution?.result === 'pending'
        ? ' Attack awaits the defender React/Pass decision.'
        : '';
  if (used.visualDeferred && !attackSeriesId) return warning;
  const { gameManager, services, token, characterId } = context;
  const visualToken = used.attackResponse
    ? gameManager.placedTokens.find((entry) => entry.id === used.attackResponse.tokenId)
    : token;
  const adapter = gameManager.token3DAdapter;
  if (!adapter?.playTokenAction || !visualToken)
    return attackSeriesId ? ' Animation unavailable: no visible attacker.' : warning;
  try {
    const visual =
      used.attackResponse?.visual ??
      combatVisualForUse(used, services.library.get(characterId), services.library.catalog);
    if (!visual) return warning;
    await visualToken.__threeMeshPromise;
    const availability = adapter.getManualActionAvailability?.(visualToken, visual.actionId);
    if (availability && !availability.allowed)
      return ` Animation unavailable: ${availability.reason}`;
    const completed = await adapter.playTokenAction(visualToken, visual.actionId, {
      animationKey: visual.animationKey,
      ...(visual.contact ? { contact: visual.contact } : {}),
      ...(visual.defence ? { defence: visual.defence } : {}),
      ...(visual.resolution ? { resolution: visual.resolution } : {}),
      ...(visual.missiles ? { missiles: visual.missiles } : {}),
      ...(visual.spellImpact ? { spellImpact: visual.spellImpact } : {}),
      ...(attackSeriesId ? { attackSeriesId, waitForFinish: true } : {}),
      ...(flow ? { flow } : {}),
      ...(skipSharedVisual ? { skipSharedVisual: true } : {}),
    });
    if (attackSeriesId && completed === false) return ' Attack animation was interrupted.';
    if (visual.resolution?.result === 'hit' && !visual.contact)
      warning = ' No compatible paired contact is available for this pose or location.';
  } catch (error) {
    warning = ` Animation unavailable: ${error.message}`;
    GameErrors.rendering(error, {
      component: 'CharacterPlayActions',
      operation: 'combatVisual',
      tokenId: token.id,
    });
  }
  return warning;
}

export async function finishAttackSeries(context, { end = null } = {}) {
  const { characterId, services, gameManager } = context;
  const token =
    end && !services.playerGameplay
      ? (services.combat.activeToken ?? context.token)
      : context.token;
  if (context.attackSeriesPlaying || context.rollingSelectedAttacks) return;
  const stillOpen = () => !context.disposed && context.characterId === characterId;
  context.attackSeriesPlaying = true;
  let message =
    end === 'combat'
      ? 'Combat ended.'
      : end === 'turn'
        ? 'Turn ended.'
        : 'Attack sequence finished.';
  let released = false;
  const releaseWeapons =
    end === 'combat' && token && services.combat.status(token).queuedAttacks
      ? holdAttackWeapons(gameManager, services.combat.drawnWeapons.keys())
      : null;
  try {
    if (context.combatPopup) context.combatPopup.queueStatus = '';
    context.rollStatus.textContent = 'Preparing attack playback...';
    context.render();
    if (services.playerGameplay) {
      const count =
        services.playerGameplay.commands
          .getState()
          .gameplay.ownedTokens.find(({ tokenId }) => tokenId === token.id)?.queuedAttacks ?? 0;
      const result =
        end === 'turn'
          ? await services.playerGameplay.endTurn(token)
          : await services.playerGameplay.finishAttackSeries(token);
      released = !!result.receipt.attackVisuals;
      if (result.outcome === 'duplicate') message = 'These attacks were already released.';
      else if (released && result.receipt.attackVisuals.length < count)
        message += ' Some recorded attacks no longer had a compatible animation.';
    } else {
      const finished = await (end === 'turn'
        ? services.combat.endTurn()
        : end === 'combat'
          ? services.combat.endCombat()
          : services.combat.finishAttackSeries(token));
      released = finished.length > 0;
      const warnings = [];
      const bySequence = new Map(finished.map((entry) => [entry.sequence, entry]));
      const batch = finished.at(-1)?.sequence;
      const entries = finished.flatMap((used, index) => {
        if (
          !used.visual ||
          used.defenceCancelled ||
          used.visual.resolution?.result === 'pending' ||
          !canReplayAttackFrom(used, token)
        ) {
          warnings.push('Some recorded attacks no longer had a compatible animation.');
          return [];
        }
        return [
          {
            ...used.visual,
            commandId: used.sequence,
            tokenId: token.id,
            combo: { batch, index, size: finished.length },
          },
        ];
      });
      const adapter = gameManager.token3DAdapter;
      if (adapter?.recordSharedVisual && token.__threeMesh) {
        adapter.recordStablePlacement(token);
        for (const entry of entries)
          adapter.recordSharedVisual(token, { ...entry, attackSeriesId: entry.commandId });
      }
      await gameManager.sceneAutosave?.flush();
      await playAttackVisuals(gameManager, entries, async (entry, flow) => {
        const used = bySequence.get(entry.commandId);
        const warning = await presentCommittedCombatVisual(
          { gameManager, services, token, characterId: token.characterSheetId },
          used,
          {
            attackSeriesId: used.sequence,
            flow,
            skipSharedVisual: Boolean(adapter?.recordSharedVisual && token.__threeMesh),
          }
        );
        if (warning) warnings.push(warning.trim());
        return { completed: !warning };
      });
      if (warnings.length) message += ` ${[...new Set(warnings)].join(' ')}`;
    }
    const damage = services.playerGameplay
      ? services.playerGameplay.commands
          .getState()
          .gameplay.ownedTokens.find(({ tokenId }) => tokenId === token.id)?.attackDamage
      : services.combat.attackDamage(token);
    if (damage?.length) message += ' Roll damage for confirmed hits.';
    if (released) context.selectedAttackBatch = null;
    if (stillOpen()) {
      if (released) context.rollStatus.textContent = message;
      else setQueueStatus(context, message);
    }
  } catch (error) {
    if (stillOpen()) setQueueStatus(context, error.message);
    context._failure(error, 'finishAttackSeries');
  } finally {
    releaseWeapons?.();
    context.attackSeriesPlaying = false;
    if (stillOpen()) {
      if (released && context.token === token) {
        if (context.combatPopup?.hits().length) context.combatPopup.show('damage');
        else {
          context.combatPopup?.close();
          context.rollStatus.textContent += ' No confirmed hits to roll damage for.';
        }
      }
      context.render();
    }
  }
}

export async function rollAttackDamage(context, sequence, part, bonus = null) {
  const { token, characterId } = context;
  context.pendingAttackDamage ??= new Set();
  if (context.pendingAttackDamage.has(sequence)) return;
  context.pendingAttackDamage.add(sequence);
  try {
    context.render();
    if (!context.services.playerGameplay) {
      if (!bonus) return await rollRecentAction(context, sequence, part, { showResult: false });
      const request = context.services.combat.bonusDamageRequest(token, sequence, bonus);
      return await rollForSheet(context, request, {
        parentSequence: sequence,
        bonusDamage: true,
        showResult: false,
      });
    }
    const result = await context.services.playerGameplay.rollAttackDamage(
      token,
      sequence,
      bonus ? undefined : Number(part),
      bonus
    );
    if (!context.disposed && context.token === token && context.characterId === characterId)
      context.rollStatus.textContent = result.receipt.roll.text;
  } catch (error) {
    if (!context.disposed && context.token === token && context.characterId === characterId)
      context.rollStatus.textContent = error.message;
    context._failure(error, 'attackDamage');
  } finally {
    context.pendingAttackDamage.delete(sequence);
    if (!context.disposed && context.token === token && context.characterId === characterId)
      context.render();
  }
}

export async function rollRecentAction(context, sequence, part, { showResult = true } = {}) {
  let pending = null;
  try {
    const session = context.services.combat;
    const entry = session.historyEntry(context.token, sequence);
    const index = Number(part);
    const request = entry.attackSeries
      ? session.attackDamageRequest(context.token, sequence, index)
      : entry.followups[index];
    if (!Number.isInteger(index) || index < 0 || !request)
      throw new Error('The recent follow-up roll is no longer available');
    if (
      session
        .history(context.token)
        .some((roll) => roll.parentSequence === sequence && roll.parentPart === index)
    )
      throw new Error('This follow-up roll is already completed');
    const character = context.services.library.get(context.characterId);
    context.historyPanel.setPending(character.id, sequence, index, true);
    pending = { characterId: character.id, index };
    return await rollForSheet(
      context,
      {
        ...request,
        check: request.check === true || request.attack === true,
        label: `${character.name}: ${request.label}`,
      },
      { parentSequence: sequence, parentPart: index, showResult }
    );
  } catch (error) {
    context.rollStatus.textContent = `Roll failed: ${error.message}`;
    context._failure(error, 'recentRoll');
    return null;
  } finally {
    if (pending) {
      try {
        context.historyPanel.setPending(pending.characterId, sequence, pending.index, false);
      } catch (error) {
        context._failure(error, 'historyRefresh');
      }
    }
  }
}
