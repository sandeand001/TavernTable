import { copyRollSummary } from '../../../systems/dice/rollSummary.js';
import { restoreTargetingEffects } from './targetingEffects.js';
import { validateTargetingProfile } from '../../../rules/targeting/profiles.js';
import { finitePoint, validateAreaGeometry } from '../../../rules/targeting/geometry.js';
import { copyAttackResponse, copyCombatVisual } from './ActionVisuals.js';
import { attackDamagePart, isAttackSeriesMarker, isConfirmedHit } from './AttackSeries.js';
import { isManualBonusDamage, MAX_FOLLOWUP_ROLLS } from './HitDamage.js';
import { restoreTurnOrder, snapshotTurnOrder } from './TurnOrder.js';
import { pruneWeaponCarry, restoreWeaponCarry, snapshotWeaponCarry } from './WeaponCarry.js';
import { sameJsonValue } from '../../../utils/JsonValue.js';
import { isPendingSpell } from './SpellImpacts.js';

const record = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const integer = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;
const finite = (value, min, max) => Number.isFinite(value) && value >= min && value <= max;
const identifier = (value) =>
  typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9:._-]{0,299}$/.test(value);
const clone = (value) => JSON.parse(JSON.stringify(value));
const text = (value, max = 10000) =>
  typeof value === 'string' && value.length > 0 && value.length <= max;
const expression = (value) => text(value, 160) && /^[\d+\-dD\s]+$/.test(value);
const fail = () => {
  throw new Error('Saved combat state has invalid budgets, rolls or creature references');
};
const COUNTS = [
  'actions',
  'restrictedActions',
  'bonusActions',
  'reactions',
  'attacksRemaining',
  'bonusAttacksRemaining',
];
const FLAGS = ['attackActionTaken', 'readied', 'actionSurgeUsed'];

export function snapshotCombat(
  session,
  {
    movementCosts = new Map(),
    movementSession = session,
    library = session.library,
    weaponTokens = session.weaponTokens().filter(session.hasToken),
  } = {}
) {
  const states = [];
  for (const [token, state] of session.states) {
    if (!session.hasToken(token) || !token.characterSheetId) continue;
    let movementSpent = movementSession.states.get(token)?.movementSpent ?? state.movementSpent;
    if (session._movementSnapshot?.has(token)) {
      movementSpent += state.movementSpent - session._movementSnapshot.get(token);
    }
    for (const ticket of movementSession.moves.values()) {
      if (ticket.token === token) movementSpent += (movementCosts.get(token.id) ?? 0) - ticket.cost;
    }
    states.push({
      tokenId: token.id,
      characterId: token.characterSheetId,
      budget: session._actionSnapshot(state),
      movementSpent: Math.max(0, movementSpent),
      recent: state.recent
        .filter((entry) => entry.characterId === token.characterSheetId)
        .map((entry) => entry.sequence),
    });
  }
  const saved = {
    version: 1,
    active: session.active,
    turn: session.turn,
    activeTokenId: session.activeToken?.id ?? null,
    states,
    histories: [...session.histories].map(([characterId, entries]) => ({ characterId, entries })),
    effects: session.effects || [],
    ...(session.pendingSpell ? { pendingSpell: session.pendingSpell } : {}),
    ...(session.tracker
      ? {
          tracker: snapshotTurnOrder(
            session.tracker,
            (token) => session.hasToken(token) && !!token.characterSheetId
          ),
        }
      : {}),
    weaponCarry: snapshotWeaponCarry(session),
  };
  pruneWeaponCarry(saved, weaponTokens, library);
  return clone(saved);
}

export function restoreCombat(data, tokens, library) {
  if (
    !record(data) ||
    data.version !== 1 ||
    typeof data.active !== 'boolean' ||
    !integer(data.turn, 0, Number.MAX_SAFE_INTEGER) ||
    !Array.isArray(data.states) ||
    data.states.length > 2000 ||
    !Array.isArray(data.histories) ||
    data.histories.length > 10000 ||
    (data.activeTokenId !== null && !identifier(data.activeTokenId)) ||
    (!data.active && data.activeTokenId !== null) ||
    Object.keys(data).some(
      (key) =>
        ![
          'version',
          'active',
          'turn',
          'activeTokenId',
          'states',
          'histories',
          'effects',
          'tracker',
          'weaponCarry',
          'pendingSpell',
        ].includes(key)
    )
  )
    fail();
  const byId = new Map(tokens.map((token) => [token.id, token]));
  if (byId.size !== tokens.length) fail();
  const histories = new Map();
  const entries = new Map();
  for (const group of data.histories) {
    if (
      !record(group) ||
      !identifier(group.characterId) ||
      histories.has(group.characterId) ||
      !Array.isArray(group.entries) ||
      group.entries.length > 10000
    )
      fail();
    const saved = [];
    for (const source of group.entries) {
      if (
        !record(source) ||
        source.characterId !== group.characterId ||
        !identifier(source.sequence) ||
        entries.has(source.sequence) ||
        !['roll', 'use'].includes(source.type) ||
        !text(source.label) ||
        typeof source.rollText !== 'string' ||
        source.rollText.length > 10000 ||
        (source.turn !== null && !integer(source.turn, 0, data.turn)) ||
        !Array.isArray(source.followups) ||
        source.followups.length > MAX_FOLLOWUP_ROLLS ||
        (source.expression !== undefined && !expression(source.expression)) ||
        (source.undone !== undefined && typeof source.undone !== 'boolean')
      )
        fail();
      for (const roll of source.followups) {
        if (
          !record(roll) ||
          !text(roll.label) ||
          !expression(roll.expression) ||
          (roll.check !== undefined && typeof roll.check !== 'boolean')
        )
          fail();
      }
      const entry = clone(source);
      if (
        entry.attackSeries !== undefined &&
        (!isAttackSeriesMarker(entry.attackSeries) ||
          entry.type !== 'use' ||
          entry.turn === null ||
          entry.roll?.attack !== true)
      )
        fail();
      if (entry.attackTokenId !== undefined && !identifier(entry.attackTokenId)) fail();
      if (entry.defenceCancelled !== undefined && typeof entry.defenceCancelled !== 'boolean')
        fail();
      if (
        entry.defenceFor !== undefined &&
        (!record(entry.defenceFor) ||
          Object.keys(entry.defenceFor).length !== 2 ||
          !identifier(entry.defenceFor.sequence) ||
          !['pass', 'shield'].includes(entry.defenceFor.decision))
      )
        fail();
      if (entry.attackResponse !== undefined) {
        if (!entry.defenceFor) fail();
        entry.attackResponse = copyAttackResponse(entry.attackResponse);
      }
      if (entry.rollResult !== undefined) entry.rollResult = copyRollSummary(entry.rollResult);
      if (entry.visual !== undefined) {
        if (entry.type !== 'use') fail();
        entry.visual = copyCombatVisual(entry.visual);
      }
      if (entry.targetingSelection !== undefined) validateTargetingRecord(entry.targetingSelection);
      if (entry.targetRolls !== undefined) {
        entry.targetRolls = validateTargetRolls(entry.targetRolls, entry.targetingSelection);
      }
      entries.set(entry.sequence, entry);
      saved.push(entry);
    }
    for (const entry of saved) {
      if (
        entry.bonusDamage !== undefined &&
        (entry.bonusDamage !== true ||
          entry.type !== 'roll' ||
          entry.parentPart !== undefined ||
          !isConfirmedHit(entries.get(entry.parentSequence)) ||
          !isManualBonusDamage({ label: entry.label, expression: entry.expression }))
      )
        fail();
      if (entry.parentPart === undefined) continue;
      const parent = entries.get(entry.parentSequence);
      const part = parent?.attackSeries
        ? attackDamagePart(parent, entry.parentPart)
        : parent?.followups[entry.parentPart];
      if (
        entry.type !== 'roll' ||
        !identifier(entry.parentSequence) ||
        !integer(entry.parentPart, 0, MAX_FOLLOWUP_ROLLS - 1) ||
        parent?.type !== 'use' ||
        parent.characterId !== group.characterId ||
        part?.expression !== entry.expression
      )
        fail();
    }
    histories.set(group.characterId, saved);
  }
  for (const entry of entries.values()) {
    if (entry.spellSaveFor !== undefined) {
      const use = entries.get(entry.spellSaveFor);
      if (entry.type !== 'roll' || use?.kind !== 'spell' || !entry.rollResult) fail();
    }
    if (entry.attackSeries?.releasedBy) {
      const last = entries.get(entry.attackSeries.releasedBy);
      if (
        !last?.attackSeries ||
        last.characterId !== entry.characterId ||
        last.turn !== entry.turn ||
        last.attackSeries.tokenId !== entry.attackSeries.tokenId ||
        last.attackSeries.releasedBy !== last.sequence
      )
        fail();
    }
    if (
      entry.attackTokenId &&
      entry.visual?.resolution?.result === 'pending' &&
      !entry.defenceCancelled &&
      (!byId.has(entry.attackTokenId) || !byId.has(entry.visual.resolution.targetId))
    )
      fail();
    if (!entry.defenceFor) continue;
    const attack = entries.get(entry.defenceFor.sequence);
    if (
      entry.type !== 'use' ||
      !entry.attackResponse ||
      attack?.type !== 'use' ||
      attack.attackTokenId !== entry.attackResponse.tokenId ||
      !sameJsonValue(attack.visual, entry.attackResponse.visual)
    )
      fail();
  }
  const states = new Map();
  for (const row of data.states) {
    const token = byId.get(row?.tokenId);
    if (!token || states.has(token) || token.characterSheetId !== row.characterId) fail();
    library.get(row.characterId);
    const budget = row.budget;
    if (
      !record(budget) ||
      COUNTS.some((key) => !integer(budget[key], 0, 20)) ||
      budget.restrictedActions > budget.actions ||
      FLAGS.some((key) => typeof budget[key] !== 'boolean') ||
      !finite(budget.movementBonus, -10000, 10000) ||
      !integer(budget.dashes, 0, 20) ||
      !finite(row.movementSpent, 0, 1000000) ||
      !record(budget.customTurnUses) ||
      Object.entries(budget.customTurnUses).some(
        ([id, count]) => !identifier(id) || !integer(count, 0, 10000)
      ) ||
      !Array.isArray(budget.spellsCast) ||
      budget.spellsCast.length > 100 ||
      budget.spellsCast.some(
        (spell) =>
          !record(spell) ||
          !['action', 'bonus', 'reaction', 'free'].includes(spell.cost) ||
          !integer(spell.level, 0, 9) ||
          typeof spell.usesSlot !== 'boolean'
      ) ||
      !Array.isArray(row.recent) ||
      row.recent.length > 10 ||
      new Set(row.recent).size !== row.recent.length ||
      row.recent.some((id) => entries.get(id)?.characterId !== row.characterId) ||
      Object.keys(budget).some(
        (key) =>
          ![
            ...COUNTS,
            ...FLAGS,
            'movementBonus',
            'dashes',
            'customTurnUses',
            'spellsCast',
          ].includes(key)
      )
    )
      fail();
    states.set(token, {
      ...clone(budget),
      movementSpent: row.movementSpent,
      recent: row.recent.map((id) => entries.get(id)),
      undo: [],
    });
  }
  const activeToken = data.activeTokenId === null ? null : byId.get(data.activeTokenId);
  if (data.activeTokenId !== null && (!activeToken || !states.has(activeToken))) fail();
  const cast = data.pendingSpell;
  if (cast !== undefined) {
    if (!isPendingSpell(cast)) fail();
    const use = entries.get(cast.sequence);
    if (
      byId.get(cast.casterId)?.characterSheetId !== cast.casterCharacterId ||
      use?.kind !== 'spell' ||
      use.characterId !== cast.casterCharacterId ||
      use.undone ||
      !use.visualDeferred ||
      cast.targets.some(
        ({ targetId, characterId }) =>
          byId.get(targetId)?.characterSheetId !== characterId ||
          !use.targetingSelection?.targets.some(({ tokenId }) => tokenId === targetId)
      )
    )
      fail();
  }
  return {
    active: data.active,
    activeToken,
    turn: data.turn,
    states,
    histories,
    pendingSpell: cast === undefined ? null : clone(cast),
    effects: restoreTargetingEffects(data.effects, data.turn, library, byId),
    tracker:
      data.tracker === undefined
        ? null
        : restoreTurnOrder(data.tracker, byId, {
            active: data.active,
            activeTokenId: data.activeTokenId,
          }),
    ...restoreWeaponCarry(data.weaponCarry, byId, data.active),
  };
}

export function validateTargetingRecord(selection) {
  if (
    !record(selection) ||
    typeof selection.manual !== 'boolean' ||
    !Array.isArray(selection.targets) ||
    selection.targets.length > 2000 ||
    selection.targets.some(
      (target) =>
        !record(target) ||
        !identifier(target.tokenId) ||
        !integer(target.count, 1, 100) ||
        !text(target.name, 500)
    )
  )
    fail();
  if (selection.profile !== undefined) validateTargetingProfile(selection.profile);
  if (
    (selection.variant !== undefined &&
      (typeof selection.variant !== 'string' ||
        selection.variant !== selection.profile?.variant)) ||
    (selection.willingConfirmed !== undefined && typeof selection.willingConfirmed !== 'boolean') ||
    (selection.connectedOrigin !== undefined && typeof selection.connectedOrigin !== 'boolean') ||
    (selection.profile?.requiresWilling && selection.willingConfirmed !== true)
  )
    fail();
  if (selection.area !== null && selection.area !== undefined) {
    validateAreaGeometry(selection.area);
  }
  if (selection.origin !== undefined && !finitePoint(selection.origin)) fail();
  if (selection.aim !== undefined && selection.aim !== null && !finitePoint(selection.aim)) fail();
}

export function validateTargetRolls(rolls, selection) {
  if (!Array.isArray(rolls) || rolls.length > 100) fail();
  const allocations = selection
    ? new Map(selection.targets.map((target) => [target.tokenId, target.count]))
    : null;
  return rolls.map((roll) => {
    if (
      !record(roll) ||
      !identifier(roll.tokenId) ||
      !text(roll.label, 500) ||
      !expression(roll.expression) ||
      !text(roll.text) ||
      Object.keys(roll).some(
        (key) => !['tokenId', 'label', 'expression', 'text', 'summary'].includes(key)
      )
    )
      fail();
    if (allocations) {
      if (!(allocations.get(roll.tokenId) > 0)) fail();
      allocations.set(roll.tokenId, allocations.get(roll.tokenId) - 1);
    }
    return {
      ...clone(roll),
      ...(roll.summary !== undefined ? { summary: copyRollSummary(roll.summary) } : {}),
    };
  });
}
