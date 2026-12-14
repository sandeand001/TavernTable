import { characterActionOptions } from './actions.js';
import { equippedWeaponVisual } from '../../../config/WeaponVisualCatalog.js';
import { copyRollSummary } from '../../../systems/dice/rollSummary.js';
import { getManualAction } from '../../../config/HumanoidActionCatalog.js';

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

export function defenceArmorBonus(target, effects = []) {
  const shield = effects.some(
    (effect) =>
      effect.kind === 'targets' &&
      effect.defence === 'shield' &&
      effect.characterId === target.characterSheetId &&
      effect.targetTokenIds.includes(target.id)
  );
  return shield ? 5 : 0;
}

export function effectiveArmorClass(library, target, effects = []) {
  const defender = library.get(target.characterSheetId);
  return library.stats(defender).armorClass + defenceArmorBonus(target, effects);
}

export function resolveMeleeAttack({
  action,
  library,
  actor,
  target,
  reactionsRemaining = 1,
  readied = false,
  effects = [],
  ignoreReactions = false,
  visual = action.visual,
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
  const armorClass = effectiveArmorClass(library, target, effects);
  if (!Number.isFinite(armorClass))
    throw new Error('The target has no valid effective armor class');
  const hit =
    summary.naturalD20 !== 1 && (summary.naturalD20 === 20 || summary.total >= armorClass);
  const result = { resolution: { targetId, result: hit ? 'hit' : 'miss' } };
  const definition = getManualAction(visual?.actionId);
  let evasionProfile = definition?.strike?.evasion;
  if (!hit) {
    if (!definition?.strike?.defence) return result;
    const stats = library.stats(defender);
    const breakdown = stats.armorClassBreakdown;
    if (
      summary.naturalD20 === 1 ||
      breakdown.source === 'statblock' ||
      summary.total >= Math.min(stats.armorClass, 10 + breakdown.dexterity) ||
      library.rules.cannotTakeActions(defender) ||
      !(stats.movementSpeeds.walk > 0) ||
      defender.conditions.some((condition) => ['restrained', 'grappled'].includes(condition))
    )
      evasionProfile = 'whiff';
  }
  if (
    hit &&
    !ignoreReactions &&
    reactionsRemaining > 0 &&
    !library.rules.cannotTakeActions(defender) &&
    (readied ||
      characterActionOptions(library, target).some(
        (option) =>
          option.cost === 'reaction' &&
          (option.customId ||
            (option.spellEntryId === 'spell:shield' &&
              !effects.some(
                (effect) => effect.defence === 'shield' && effect.targetTokenIds.includes(target.id)
              ))) &&
          option.spellReady !== false
      ))
  )
    return { ...pending, defencePending: true };
  const mapId = actor.mapId ?? 'map-main';
  const attacker = library.get(actor.characterSheetId);
  const limb = definition?.strike?.limb;
  const weapon = limb ? null : equippedWeaponVisual(attacker, library.catalog);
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
    (!limb && !['sword', 'axe', 'handaxe', 'dagger'].includes(weapon))
  )
    return result;
  if (!target.world || !['x', 'y', 'z'].every((axis) => Number.isFinite(target.world[axis])))
    return hit ? pending : result;
  const placement = {
    targetId,
    result: hit ? 'hit' : 'miss',
    origin: { ...target.world },
    mapId,
    facingAngle: target.facingAngle ?? 0,
    ...(limb ? { limb } : { weapon }),
  };
  return {
    ...result,
    ...(hit
      ? { contact: placement }
      : {
          defence: {
            ...placement,
            actionId: definition.strike.defence,
            profile: evasionProfile,
          },
        }),
  };
}
