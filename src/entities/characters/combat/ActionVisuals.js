import {
  COMBAT_EVASION,
  getManualAction,
  HEAVY_BLADE_ACTIONS,
  LIGHT_SWORD_ACTIONS,
  matchesStrikePlacement,
  UNARMED_STRIKE_ACTIONS,
} from '../../../config/HumanoidActionCatalog.js';
import {
  equippedWeaponVisual,
  HEAVY_BLADE_VISUALS,
  isMeleeWeaponVisual,
  ONE_HANDED_BLADE_VISUALS,
  unarmedStrikeLimb,
  weaponVisualForEntry,
} from '../../../config/WeaponVisualCatalog.js';
import { copyAttackResolution, isAttackResolution } from './AttackResolution.js';
import { isSpellImpact } from './SpellImpacts.js';
import {
  isSpellProjectileDamage,
  isThrownProjectileStyle,
} from '../../../config/CombatProjectileCatalog.js';
import { TARGETING_LIMITS } from '../../../config/targeting/SpellProfiles.js';

const BLADE_ACTIONS = [
  'combat-blade-cycle-a',
  'combat-blade-cycle-b',
  'combat-blade-b',
  'combat-blade-c',
];
const SWORD_ACTIONS = [...BLADE_ACTIONS, ...LIGHT_SWORD_ACTIONS.map(({ id }) => id)];
const HEAVY_ACTIONS = HEAVY_BLADE_ACTIONS.map(({ id }) => id);
const CONTACT_ACTIONS = [...SWORD_ACTIONS, ...HEAVY_ACTIONS, 'combat-blade-a', 'combat-cast-touch'];
const UNARMED_ACTIONS = ['combat-unarmed-left', 'combat-unarmed-right', ...UNARMED_STRIKE_ACTIONS];
const COMBAT_ACTIONS = new Set([
  ...CONTACT_ACTIONS,
  ...UNARMED_ACTIONS,
  'action-punch',
  'action-sword-strike',
  'action-ranged-attack',
  'action-cast-quick',
  'combat-cast-double',
  'combat-ranged-bow',
  'combat-ranged-throw',
  'action-shove-attempt',
  'action-shove-braced',
]);

const identifier = (value) =>
  typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9:._-]{0,299}$/.test(value);

export function isMissileVolley(missiles, { allowHidden = false } = {}) {
  if (
    !Array.isArray(missiles) ||
    !missiles.length ||
    missiles.length > TARGETING_LIMITS.allocations
  )
    return false;
  const seen = new Set();
  let total = 0;
  for (const target of missiles) {
    if (
      !target ||
      typeof target !== 'object' ||
      Array.isArray(target) ||
      Object.keys(target).length !== 2 ||
      !Object.hasOwn(target, 'tokenId') ||
      !Object.hasOwn(target, 'count') ||
      (!(allowHidden && target.tokenId === null) && !identifier(target.tokenId)) ||
      (target.tokenId !== null && seen.has(target.tokenId)) ||
      !Number.isInteger(target.count) ||
      target.count < 1 ||
      (total += target.count) > TARGETING_LIMITS.allocations
    )
      return false;
    seen.add(target.tokenId);
  }
  return true;
}

export function magicMissileTargets(action) {
  const selection = action?.targetingSelection;
  return action?.spellEntryId === 'spell:magic-missile' &&
    !selection?.manual &&
    selection?.targets?.length
    ? selection.targets.map(({ tokenId, count }) => ({ tokenId, count }))
    : null;
}

function isStrikePlacement(contact, result, additionalKeys = []) {
  return !!(
    contact &&
    typeof contact === 'object' &&
    !Array.isArray(contact) &&
    Object.keys(contact).every((key) =>
      [
        'targetId',
        'result',
        'origin',
        'mapId',
        'facingAngle',
        'weapon',
        'limb',
        'projectile',
        'projectileWeapon',
        'damageType',
        'suppressReaction',
        ...additionalKeys,
      ].includes(key)
    ) &&
    identifier(contact.targetId) &&
    identifier(contact.mapId) &&
    contact.result === result &&
    (contact.projectileWeapon === undefined ||
      (contact.projectile === 'thrown' && isThrownProjectileStyle(contact.projectileWeapon))) &&
    (contact.damageType === undefined ||
      (contact.projectile === 'bolt' && isSpellProjectileDamage(contact.damageType))) &&
    (contact.suppressReaction === undefined ||
      (contact.suppressReaction === true && result === 'hit')) &&
    (contact.projectile !== undefined
      ? contact.weapon === undefined &&
        contact.limb === undefined &&
        ['arrow', 'bolt', 'thrown'].includes(contact.projectile)
      : contact.limb === undefined
        ? isMeleeWeaponVisual(contact.weapon)
        : contact.weapon === undefined &&
          ['left-hand', 'right-hand', 'right-foot'].includes(contact.limb)) &&
    Number.isFinite(contact.facingAngle) &&
    contact.origin &&
    typeof contact.origin === 'object' &&
    !Array.isArray(contact.origin) &&
    Object.keys(contact.origin).length === 3 &&
    ['x', 'y', 'z'].every(
      (axis) => Number.isFinite(contact.origin[axis]) && Math.abs(contact.origin[axis]) <= 1000000
    )
  );
}

export function isCombatContact(contact) {
  return isStrikePlacement(contact, 'hit');
}

export function copyCombatContact(contact) {
  if (!isCombatContact(contact)) throw new Error('The committed melee contact is invalid');
  return { ...contact, origin: { ...contact.origin } };
}

export function isCombatDefence(defence) {
  return (
    isStrikePlacement(defence, 'miss', ['actionId', 'profile']) &&
    (defence.actionId === 'action-dodge'
      ? defence.profile === undefined
      : defence.actionId === COMBAT_EVASION.id &&
        ['upper', 'low', 'shield', 'ward', 'whiff'].includes(defence.profile))
  );
}

export function matchesCombatDefence(defence, definition) {
  return (
    definition.strike?.defence === COMBAT_EVASION.id &&
    (defence.actionId === 'action-dodge' ||
      (defence.actionId === COMBAT_EVASION.id &&
        (['shield', 'ward', 'whiff'].includes(defence.profile) ||
          defence.profile === definition.strike.evasion)))
  );
}

export function copyCombatDefence(defence) {
  if (!isCombatDefence(defence)) throw new Error('The committed melee defence is invalid');
  return { ...defence, origin: { ...defence.origin } };
}

export function supportsPairedAttack(visual) {
  const actionId = visual?.actionId;
  return (
    CONTACT_ACTIONS.includes(actionId) ||
    UNARMED_ACTIONS.includes(actionId) ||
    !!getManualAction(actionId)?.strike?.projectile
  );
}

export function isCombatVisual(visual) {
  const definition = getManualAction(visual?.actionId);
  return !!(
    visual &&
    typeof visual === 'object' &&
    !Array.isArray(visual) &&
    Object.keys(visual).every((key) =>
      [
        'actionId',
        'animationKey',
        'contact',
        'defence',
        'resolution',
        'missiles',
        'spellImpact',
      ].includes(key)
    ) &&
    COMBAT_ACTIONS.has(visual.actionId) &&
    definition?.animation?.key &&
    definition.animation.key === visual.animationKey &&
    (visual.missiles === undefined ||
      (visual.actionId === 'action-cast-quick' &&
        visual.contact === undefined &&
        visual.defence === undefined &&
        visual.resolution === undefined &&
        isMissileVolley(visual.missiles) &&
        (visual.spellImpact === undefined ||
          (isSpellImpact(visual.spellImpact) &&
            visual.spellImpact.kind === 'direct' &&
            visual.spellImpact.cues.every(({ targetId }) =>
              visual.missiles.some(({ tokenId }) => tokenId === targetId)
            ))))) &&
    (visual.spellImpact === undefined ||
      (definition.strike?.projectile === 'bolt' &&
        visual.resolution === undefined &&
        isSpellImpact(visual.spellImpact))) &&
    (visual.resolution === undefined ||
      (supportsPairedAttack(visual) && isAttackResolution(visual.resolution))) &&
    (visual.contact === undefined ||
      (supportsPairedAttack(visual) &&
        isCombatContact(visual.contact) &&
        (!visual.contact.suppressReaction ||
          definition.strike?.projectile === 'bolt' ||
          definition.id === 'combat-cast-touch') &&
        matchesStrikePlacement(definition.strike, visual.contact) &&
        visual.resolution?.result === 'hit' &&
        visual.resolution.targetId === visual.contact.targetId)) &&
    (visual.defence === undefined ||
      (visual.contact === undefined &&
        supportsPairedAttack(visual) &&
        isCombatDefence(visual.defence) &&
        matchesCombatDefence(visual.defence, definition) &&
        matchesStrikePlacement(definition.strike, visual.defence) &&
        visual.resolution?.result === 'miss' &&
        visual.resolution.targetId === visual.defence.targetId))
  );
}

export function copyCombatVisual(visual) {
  if (!isCombatVisual(visual)) throw new Error('The committed combat visual is invalid');
  return {
    actionId: visual.actionId,
    animationKey: visual.animationKey,
    ...(visual.resolution ? { resolution: copyAttackResolution(visual.resolution) } : {}),
    ...(visual.contact ? { contact: copyCombatContact(visual.contact) } : {}),
    ...(visual.defence ? { defence: copyCombatDefence(visual.defence) } : {}),
    ...(visual.missiles
      ? { missiles: visual.missiles.map(({ tokenId, count }) => ({ tokenId, count })) }
      : {}),
    ...(visual.spellImpact ? { spellImpact: JSON.parse(JSON.stringify(visual.spellImpact)) } : {}),
  };
}

export function scopeVisualMissiles(visual, visibleIds) {
  if (!visual.missiles) return visual;
  const { missiles, ...gesture } = visual;
  const visible = missiles.filter(({ tokenId }) => visibleIds.has(tokenId));
  return visible.length ? { ...gesture, missiles: visible } : gesture;
}

export function isAttackResponse(value) {
  return !!(
    value &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.keys(value).length === 2 &&
    typeof value.tokenId === 'string' &&
    /^[a-zA-Z0-9][a-zA-Z0-9:._-]{0,299}$/.test(value.tokenId) &&
    isCombatVisual(value.visual) &&
    ['hit', 'miss'].includes(value.visual.resolution?.result) &&
    value.visual.resolution.targetId !== value.tokenId
  );
}

export function copyAttackResponse(value) {
  if (!isAttackResponse(value)) throw new Error('The finalized attack presentation is invalid');
  return { tokenId: value.tokenId, visual: copyCombatVisual(value.visual) };
}

function pickStrike(pool, sequence, previousVisual) {
  if (typeof sequence !== 'string' || !sequence.length)
    throw new Error('A committed blade strike requires a stable sequence');
  let hash = 0x811c9dc5;
  for (const part of sequence) hash = Math.imul(hash ^ part.charCodeAt(0), 0x01000193);
  const alternatives = pool.filter((id) => id !== previousVisual?.actionId);
  const eligible = alternatives.length ? alternatives : pool;
  return eligible[(hash >>> 0) % eligible.length];
}

export function combatVisualForUse(action, character, catalog, previousVisual = null, drawnStyle) {
  if (action.defenceFor || action.visual?.resolution?.result === 'pending') return null;
  if (action.visual !== undefined) return copyCombatVisual(action.visual);
  let commandId;
  if (action.id === 'shove')
    commandId =
      unarmedStrikeLimb(character, catalog) === 'kick'
        ? 'action-shove-braced'
        : 'action-shove-attempt';
  else if (action.kind === 'spell' || action.isSpell) {
    const touch = /^touch$/i.test(catalog.get(action.spellEntryId)?.range ?? '');
    commandId =
      touch && action.roll?.attack
        ? 'combat-cast-touch'
        : (action.spellLevel ?? 0) >= 3
          ? 'combat-cast-double'
          : 'action-cast-quick';
  } else if (action.npcAttack && action.roll?.attack)
    commandId = action.npcTargeting?.modes?.some((mode) => mode.id === 'melee')
      ? 'action-sword-strike'
      : 'action-ranged-attack';
  else if (action.kind === 'weapon' && action.roll?.attack) {
    if (!action.itemId) {
      const limb = unarmedStrikeLimb(character, catalog);
      commandId =
        limb === 'right' && action.sequence
          ? pickStrike(UNARMED_STRIKE_ACTIONS, action.sequence, previousVisual)
          : `combat-unarmed-${limb}`;
    } else {
      const item = character.equipment.find(
        (entry) => entry.id === action.itemId && entry.equipped
      );
      const entry = item && catalog.get(item.entryId);
      const weapon = entry?.weapon;
      if (!weapon) throw new Error('The committed attack no longer has an equipped weapon');
      const mode = action.targetingSelection?.mode;
      const ranged = mode ? mode !== 'melee' : weapon.range === 'ranged';
      const style = drawnStyle ?? equippedWeaponVisual(character, catalog);
      const weaponStyle = weaponVisualForEntry(entry);
      commandId = ranged ? 'action-ranged-attack' : 'action-sword-strike';
      if (mode === 'thrown' && weapon.properties.includes('thrown')) {
        commandId = 'combat-ranged-throw';
      } else if (ranged && weaponStyle === 'bow' && style === 'bow') {
        commandId = 'combat-ranged-bow';
      } else if (!ranged && weaponStyle === 'pick' && style === 'pick') {
        commandId = 'combat-blade-cycle-a';
      } else if (
        !ranged &&
        weaponStyle === style &&
        ((weapon.properties.includes('two-handed') && HEAVY_BLADE_VISUALS.includes(style)) ||
          (action.twoHandedUse === true && style === 'axe'))
      ) {
        commandId = pickStrike(HEAVY_ACTIONS, action.sequence, previousVisual);
      } else if (
        !ranged &&
        !weapon.properties.includes('two-handed') &&
        ONE_HANDED_BLADE_VISUALS.includes(weaponStyle) &&
        ONE_HANDED_BLADE_VISUALS.includes(style)
      ) {
        const pool = ['dagger', 'handaxe'].includes(style)
          ? BLADE_ACTIONS.slice(0, 1)
          : style === 'sword' && weaponStyle === 'sword'
            ? SWORD_ACTIONS
            : BLADE_ACTIONS;
        commandId = pickStrike(pool, action.sequence, previousVisual);
      }
    }
  }
  if (!commandId) return null;
  const definition = getManualAction(commandId);
  if (!definition?.animation?.key) throw new Error('The combat visual is not configured');
  const visual = { actionId: definition.id, animationKey: definition.animation.key };
  const missiles = magicMissileTargets(action);
  return missiles ? copyCombatVisual({ ...visual, missiles }) : visual;
}
