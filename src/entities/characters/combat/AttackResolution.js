import { characterActionOptions } from './actions.js';
import {
  combatStanceForCharacter,
  equippedWeaponVisual,
  isMeleeWeaponVisual,
  weaponVisualForEntry,
} from '../../../config/WeaponVisualCatalog.js';
import { copyRollSummary } from '../../../systems/dice/rollSummary.js';
import { getManualAction } from '../../../config/HumanoidActionCatalog.js';
import {
  spellDamageTypes,
  spellProjectileDamage,
  thrownProjectileForEntry,
} from '../../../config/CombatProjectileCatalog.js';

export function immuneToSpellDamage(library, target, entry) {
  const types = spellDamageTypes(entry);
  if (!types.length) return false;
  const immunities = library.stats(target.characterSheetId).damageImmunities ?? [];
  return types.every((type) => immunities.includes(type));
}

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
  getDefenderCarry,
  reactionsRemaining = 1,
  readied = false,
  effects = [],
  ignoreReactions = false,
  visual = action.visual,
}) {
  const selection = action.targetingSelection;
  const definition = getManualAction(visual?.actionId);
  const projectile = definition?.strike?.projectile;
  if (
    !action.roll?.attack ||
    !selection ||
    selection.manual ||
    (!projectile &&
      definition?.id !== 'combat-cast-touch' &&
      selection.mode &&
      selection.mode !== 'melee') ||
    (projectile === 'bolt' &&
      !/^\d+\s+(?:feet|foot)\b/i.test(library.catalog.get(action.spellEntryId)?.range ?? '')) ||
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
  let evasionProfile = definition?.strike?.evasion;
  if (!hit) {
    if (!definition?.strike?.defence) return result;
    const stats = library.stats(defender);
    const breakdown = stats.armorClassBreakdown;
    const defenderCarry = breakdown.shield > 0 && getDefenderCarry?.(target, defender);
    const unable =
      library.rules.cannotTakeActions(defender) ||
      defender.conditions.some((condition) => condition === 'restrained');
    if (summary.naturalD20 === 1) evasionProfile = 'whiff';
    else if (summary.total >= stats.armorClass && armorClass > stats.armorClass)
      evasionProfile = 'ward';
    else if (unable) evasionProfile = 'whiff';
    else if (
      breakdown.shield > 0 &&
      summary.total >= stats.armorClass - breakdown.shield &&
      summary.total < stats.armorClass &&
      combatStanceForCharacter(defender, library, {
        weaponDrawn: defenderCarry?.drawn,
        itemId: defenderCarry?.itemId,
      }) === 'shield'
    )
      evasionProfile = 'shield';
    else if (
      breakdown.source === 'statblock' ||
      summary.total >= Math.min(stats.armorClass, 10 + breakdown.dexterity) ||
      !(stats.movementSpeeds.walk > 0) ||
      defender.conditions.includes('grappled')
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
  const attackItem =
    action.itemId &&
    attacker.equipment.find(({ id, equipped }) => id === action.itemId && equipped);
  const entry = attackItem && library.catalog.get(attackItem.entryId);
  const weapon = limb
    ? null
    : action.itemId
      ? weaponVisualForEntry(entry)
      : equippedWeaponVisual(attacker, library.catalog);
  const projectileWeapon = projectile === 'thrown' && entry && thrownProjectileForEntry(entry);
  const damageType =
    projectile === 'bolt' ? spellProjectileDamage(library.catalog.get(action.spellEntryId)) : null;
  const immune =
    hit &&
    action.spellEntryId &&
    immuneToSpellDamage(library, target, library.catalog.get(action.spellEntryId));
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
    (!projectile && !limb && !isMeleeWeaponVisual(weapon)) ||
    (projectile === 'thrown' && !projectileWeapon) ||
    (projectile === 'arrow' && weapon !== 'bow') ||
    (definition?.strike?.weapons && !definition.strike.weapons.includes(weapon))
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
    ...(projectile ? { projectile } : limb ? { limb } : { weapon }),
    ...(projectileWeapon ? { projectileWeapon } : {}),
    ...(damageType ? { damageType } : {}),
    ...(immune ? { suppressReaction: true } : {}),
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
