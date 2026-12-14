import { COMBAT_EVASION, getManualAction } from '../../../config/HumanoidActionCatalog.js';
import {
  equippedWeaponVisual,
  unarmedStrikeLimb,
  weaponVisualForEntry,
} from '../../../config/WeaponVisualCatalog.js';
import { copyAttackResolution, isAttackResolution } from './AttackResolution.js';

const BLADE_ACTIONS = [
  'combat-blade-cycle-a',
  'combat-blade-cycle-b',
  'combat-blade-b',
  'combat-blade-c',
];
const CONTACT_ACTIONS = [...BLADE_ACTIONS, 'combat-blade-a'];
const ONE_HANDED_BLADES = new Set(['sword', 'axe', 'handaxe', 'dagger']);
const UNARMED_ACTIONS = ['combat-unarmed-left', 'combat-unarmed-right', 'combat-unarmed-kick'];
const COMBAT_ACTIONS = new Set([
  ...CONTACT_ACTIONS,
  'combat-unarmed-left',
  'combat-unarmed-right',
  'combat-unarmed-kick',
  'action-punch',
  'action-sword-strike',
  'action-ranged-attack',
  'action-cast-quick',
]);

function isMeleePlacement(contact, result, additionalKeys = []) {
  const identifier = (value) =>
    typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9:._-]{0,299}$/.test(value);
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
        ...additionalKeys,
      ].includes(key)
    ) &&
    identifier(contact.targetId) &&
    identifier(contact.mapId) &&
    contact.result === result &&
    (contact.limb === undefined
      ? ONE_HANDED_BLADES.has(contact.weapon)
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
  return isMeleePlacement(contact, 'hit');
}

export function copyCombatContact(contact) {
  if (!isCombatContact(contact)) throw new Error('The committed melee contact is invalid');
  return { ...contact, origin: { ...contact.origin } };
}

export function isCombatDefence(defence) {
  return (
    isMeleePlacement(defence, 'miss', ['actionId', 'profile']) &&
    (defence.actionId === 'action-dodge'
      ? defence.profile === undefined
      : defence.actionId === COMBAT_EVASION.id &&
        ['upper', 'low', 'whiff'].includes(defence.profile))
  );
}

export function matchesCombatDefence(defence, definition) {
  return (
    definition.strike?.defence === COMBAT_EVASION.id &&
    (defence.actionId === 'action-dodge' ||
      (defence.actionId === COMBAT_EVASION.id &&
        (defence.profile === 'whiff' || defence.profile === definition.strike.evasion)))
  );
}

export function copyCombatDefence(defence) {
  if (!isCombatDefence(defence)) throw new Error('The committed melee defence is invalid');
  return { ...defence, origin: { ...defence.origin } };
}

export function supportsMeleeContact(visual) {
  return CONTACT_ACTIONS.includes(visual?.actionId) || UNARMED_ACTIONS.includes(visual?.actionId);
}

export function isCombatVisual(visual) {
  const definition = getManualAction(visual?.actionId);
  return !!(
    visual &&
    typeof visual === 'object' &&
    !Array.isArray(visual) &&
    Object.keys(visual).every((key) =>
      ['actionId', 'animationKey', 'contact', 'defence', 'resolution'].includes(key)
    ) &&
    COMBAT_ACTIONS.has(visual.actionId) &&
    definition?.animation?.key &&
    definition.animation.key === visual.animationKey &&
    (visual.resolution === undefined ||
      (supportsMeleeContact(visual) && isAttackResolution(visual.resolution))) &&
    (visual.contact === undefined ||
      (supportsMeleeContact(visual) &&
        isCombatContact(visual.contact) &&
        (UNARMED_ACTIONS.includes(visual.actionId)
          ? visual.contact.limb === definition.strike?.limb
          : visual.contact.limb === undefined) &&
        visual.resolution?.result === 'hit' &&
        visual.resolution.targetId === visual.contact.targetId)) &&
    (visual.defence === undefined ||
      (visual.contact === undefined &&
        supportsMeleeContact(visual) &&
        isCombatDefence(visual.defence) &&
        matchesCombatDefence(visual.defence, definition) &&
        (UNARMED_ACTIONS.includes(visual.actionId)
          ? visual.defence.limb === definition.strike?.limb
          : visual.defence.limb === undefined) &&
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
  };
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

export function combatVisualForUse(action, character, catalog, previousVisual = null) {
  if (action.defenceFor || action.visual?.resolution?.result === 'pending') return null;
  if (action.visual !== undefined) return copyCombatVisual(action.visual);
  let commandId;
  if (action.kind === 'spell' || action.isSpell) commandId = 'action-cast-quick';
  else if (action.npcAttack && action.roll?.attack)
    commandId = action.npcTargeting?.modes?.some((mode) => mode.id === 'melee')
      ? 'action-sword-strike'
      : 'action-ranged-attack';
  else if (action.kind === 'weapon' && action.roll?.attack) {
    if (!action.itemId) commandId = `combat-unarmed-${unarmedStrikeLimb(character, catalog)}`;
    else {
      const item = character.equipment.find(
        (entry) => entry.id === action.itemId && entry.equipped
      );
      const entry = item && catalog.get(item.entryId);
      const weapon = entry?.weapon;
      if (!weapon) throw new Error('The committed attack no longer has an equipped weapon');
      const mode = action.targetingSelection?.mode;
      const ranged = mode ? mode !== 'melee' : weapon.range === 'ranged';
      commandId = ranged ? 'action-ranged-attack' : 'action-sword-strike';
      if (
        !ranged &&
        !weapon.properties.includes('two-handed') &&
        ONE_HANDED_BLADES.has(weaponVisualForEntry(entry)) &&
        ONE_HANDED_BLADES.has(equippedWeaponVisual(character, catalog))
      ) {
        if (typeof action.sequence !== 'string' || !action.sequence.length)
          throw new Error('A committed blade strike requires a stable sequence');
        let hash = 0x811c9dc5;
        for (const part of action.sequence) hash = Math.imul(hash ^ part.charCodeAt(0), 0x01000193);
        const style = equippedWeaponVisual(character, catalog);
        const pool = ['dagger', 'handaxe'].includes(style)
          ? BLADE_ACTIONS.slice(0, 1)
          : BLADE_ACTIONS;
        const alternatives = pool.filter((id) => id !== previousVisual?.actionId);
        const eligible = alternatives.length ? alternatives : pool;
        commandId = eligible[(hash >>> 0) % eligible.length];
      }
    }
  }
  if (!commandId) return null;
  const definition = getManualAction(commandId);
  if (!definition?.animation?.key) throw new Error('The combat visual is not configured');
  return { actionId: definition.id, animationKey: definition.animation.key };
}
