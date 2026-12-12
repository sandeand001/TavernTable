import { characterActionOptions } from './actions.js';
import { equippedWeaponVisual } from '../../../config/WeaponVisualCatalog.js';
import { copyRollSummary } from '../../../systems/dice/rollSummary.js';

export function isAttackResolution(value) {
  return !!(
    value &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.keys(value).length === 2 &&
    typeof value.targetId === 'string' &&
    /^[a-zA-Z0-9][a-zA-Z0-9:._-]{0,299}$/.test(value.targetId) &&
    ['hit', 'miss', 'pending'].includes(value.result)
  );
}

export function copyAttackResolution(value) {
  if (!isAttackResolution(value)) throw new Error('The attack resolution is invalid');
  return { targetId: value.targetId, result: value.result };
}

export function resolveMeleeAttack({
  action,
  library,
  actor,
  target,
  reactionsRemaining = 1,
  readied = false,
}) {
  const selection = action.targetingSelection;
  if (
    !action.roll?.attack ||
    !selection ||
    selection.manual ||
    (selection.mode && selection.mode !== 'melee') ||
    selection.targets.length !== 1 ||
    selection.targets[0].count !== 1
  )
    return null;
  const targetId = selection.targets[0].tokenId;
  const pending = { resolution: { targetId, result: 'pending' } };
  const roll =
    action.targetRolls?.find((entry) => entry.tokenId === targetId)?.summary ?? action.rollResult;
  if (!roll || !target || target.id !== targetId || !target.characterSheetId) return pending;
  const summary = copyRollSummary(roll);
  if (summary.naturalD20 === undefined) return pending;
  const defender = library.get(target.characterSheetId);
  const armorClass = library.stats(defender).armorClass;
  if (!Number.isFinite(armorClass))
    throw new Error('The target has no valid effective armor class');
  const hit =
    summary.naturalD20 !== 1 && (summary.naturalD20 === 20 || summary.total >= armorClass);
  if (!hit) return { resolution: { targetId, result: 'miss' } };
  if (
    reactionsRemaining > 0 &&
    !library.rules.cannotTakeActions(defender) &&
    (readied ||
      characterActionOptions(library, target).some(
        (option) =>
          option.cost === 'reaction' &&
          typeof option.kind === 'string' &&
          option.kind !== 'weapon' &&
          option.spellReady !== false
      ))
  )
    return pending;
  const result = { resolution: { targetId, result: 'hit' } };
  const mapId = actor.mapId ?? 'map-main';
  const attacker = library.get(actor.characterSheetId);
  const weapon = equippedWeaponVisual(attacker, library.catalog);
  if (
    (target.mapId ?? 'map-main') !== mapId ||
    actor.flightActive ||
    target.flightActive ||
    actor.openingHold ||
    target.openingHold ||
    actor.surfaceHold ||
    target.surfaceHold ||
    defender.hp.current === 0 ||
    defender.conditions.some((condition) =>
      ['prone', 'unconscious', 'petrified', 'paralyzed'].includes(condition)
    ) ||
    !['sword', 'axe', 'handaxe', 'dagger'].includes(weapon)
  )
    return result;
  if (!target.world || !['x', 'y', 'z'].every((axis) => Number.isFinite(target.world[axis])))
    return pending;
  return {
    ...result,
    contact: {
      targetId,
      result: 'hit',
      origin: { ...target.world },
      mapId,
      facingAngle: target.facingAngle ?? 0,
      weapon,
    },
  };
}
