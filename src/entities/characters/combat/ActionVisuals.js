import { getManualAction } from '../../../config/HumanoidActionCatalog.js';

export function combatVisualForUse(action, character, catalog) {
  let commandId;
  if (action.kind === 'spell' || action.isSpell) commandId = 'action-cast-quick';
  else if (action.npcAttack && action.roll?.attack)
    commandId = action.npcTargeting?.modes?.some((mode) => mode.id === 'melee')
      ? 'action-sword-strike'
      : 'action-ranged-attack';
  else if (action.kind === 'weapon' && action.roll?.attack) {
    if (!action.itemId) commandId = 'action-punch';
    else {
      const item = character.equipment.find(
        (entry) => entry.id === action.itemId && entry.equipped
      );
      const weapon = item && catalog.get(item.entryId)?.weapon;
      if (!weapon) throw new Error('The committed attack no longer has an equipped weapon');
      commandId = weapon.range === 'ranged' ? 'action-ranged-attack' : 'action-sword-strike';
    }
  }
  if (!commandId) return null;
  const definition = getManualAction(commandId);
  if (!definition?.animation?.key) throw new Error('The combat visual is not configured');
  return { actionId: definition.id, animationKey: definition.animation.key };
}
