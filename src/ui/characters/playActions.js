import {
  getTokenConditions,
  getTokenMovementSettings,
} from '../../entities/creatures/TokenMovement.js';
import { combatVisualForUse } from '../../entities/characters/combat/ActionVisuals.js';
import { GameErrors } from '../../utils/error/ErrorHandler.js';

export async function rollForSheet(
  context,
  request,
  { recordHistory = true, parentSequence, parentPart } = {}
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
    const result = await context.services.playerGameplay.roll(token, {
      expression: request.expression,
      label: request.label,
      mode,
    });
    const roll = result.receipt.roll;
    if (!context.disposed && context.token === token && context.characterId === characterId)
      context.rollStatus.textContent = roll.text;
    return roll;
  }
  const session = context.services.combat;
  const scope = recordHistory ? session.captureRoll(token) : null;
  context.rollStatus.textContent = `Rolling ${request.label}...`;
  const { rollDiceExpression } = await import('../../systems/dice/dice.js');
  const result = await rollDiceExpression({
    expression: request.expression,
    mode,
    label: request.label,
  });
  if (recordHistory && !result.cancelled) {
    session.recordRoll(scope, {
      label: request.label,
      expression: request.expression,
      rollText: result.text,
      ...(result.summary !== undefined ? { rollResult: result.summary } : {}),
      ...(parentSequence ? { parentSequence } : {}),
      ...(parentPart !== undefined ? { parentPart } : {}),
    });
  }
  if (!context.disposed && context.token === token && context.characterId === characterId) {
    context.rollStatus.textContent = result.text;
  }
  return result;
}

export async function performPlayAction(context, actionId, choice = {}) {
  const token = context.token;
  const characterId = context.characterId;
  if (context.services.playerGameplay) {
    try {
      if (context.services.sheetContext === 'library')
        throw new Error('Place this character before using world actions');
      context.rollStatus.textContent = 'Waiting for the host to resolve this action...';
      const result = await context.services.playerGameplay.useAction(token, actionId, choice);
      if (result.cancelled) {
        context.rollStatus.textContent = result.reason || 'Cancelled; no costs spent.';
        return null;
      }
      if (!context.disposed && context.token === token && context.characterId === characterId) {
        context.rollStatus.textContent =
          result.outcome === 'duplicate'
            ? 'Already applied.'
            : result.receipt.roll?.text || 'Action saved.';
        context._run(() => {}, 'Host action and resources updated.', false);
      }
      return result.receipt;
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
      return executePlayAction(context, actionId, { ...choice });
    });
  } catch (error) {
    context._failure(error, 'queuedPlayAction');
    return null;
  }
}

async function executePlayAction(context, actionId, choice) {
  const token = context.token;
  const characterId = context.characterId;
  const session = context.services.combat;
  let ticket;
  let rollScope;
  let rollRequest;
  let rolled = null;
  let selection = null;
  let committed = false;
  let recordedUncommitted = false;
  const targetRolls = [];
  const targetRollScopes = [];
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
      selection = await context.services.targeting.choose(token, ticket);
      if (selection.cancelled) {
        if (session.isActionPending(ticket)) session.cancelAction(ticket);
        context.rollStatus.textContent = 'Cancelled; no costs spent.';
        return null;
      }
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
      context.services.targeting?.finish();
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
      targetRolls
    );
    committed = true;
    const visualWarning = await presentCommittedCombatVisual(context, used);
    if (used.kind === 'spell') context.slotLevels?.set(used.spellId, used.slotLevel);
    context.services.targeting?.finish();
    context.rollStatus.textContent =
      rolled?.text ||
      `${used.label}${selection?.targets.length ? `: ${selection.targets.map((target) => target.name).join(', ')}` : ''}`;
    context.rollStatus.textContent += visualWarning;
    context._run(() => {}, 'Use and resource costs saved.');
    return used;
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
    context.services.targeting?.finish();
    return null;
  }
}

export async function presentCommittedCombatVisual(context, used) {
  let warning =
    used.visual?.resolution?.result === 'pending'
      ? ' Attack awaits the defender React/Pass decision.'
      : '';
  const { gameManager, services, token, characterId } = context;
  const visualToken = used.attackResponse
    ? gameManager.placedTokens.find((entry) => entry.id === used.attackResponse.tokenId)
    : token;
  const adapter = gameManager.token3DAdapter;
  if (!adapter?.playTokenAction || !visualToken) return warning;
  try {
    const visual =
      used.attackResponse?.visual ??
      combatVisualForUse(used, services.library.get(characterId), services.library.catalog);
    if (!visual) return warning;
    await visualToken.__threeMeshPromise;
    const availability = adapter.getManualActionAvailability?.(visualToken, visual.actionId);
    if (availability && !availability.allowed)
      return ` Animation unavailable: ${availability.reason}`;
    await adapter.playTokenAction(visualToken, visual.actionId, {
      animationKey: visual.animationKey,
      ...(visual.contact ? { contact: visual.contact } : {}),
      ...(visual.defence ? { defence: visual.defence } : {}),
      ...(visual.resolution ? { resolution: visual.resolution } : {}),
    });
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

export async function rollRecentAction(context, sequence, part) {
  let pending = null;
  try {
    const session = context.services.combat;
    const entry = session.historyEntry(context.token, sequence);
    const index = Number(part);
    const request = entry?.followups[index];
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
      { parentSequence: sequence, parentPart: index }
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
