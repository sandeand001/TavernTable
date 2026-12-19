import { MOVEMENT_CONDITIONS } from '../../config/TokenMovementConfig.js';

export function setCharacterCondition(library, characterId, condition, active) {
  if (!MOVEMENT_CONDITIONS.includes(condition) || typeof active !== 'boolean')
    throw new Error('Choose a supported condition and an explicit on or off state');
  if (library.isSaving)
    throw new Error('Finish the current character save before editing conditions');
  const conditions = library.get(characterId).conditions ?? [];
  if (conditions.includes(condition) === active) return;
  if (condition === 'prone' && !active)
    throw Object.assign(new Error('Use Stand Up to clear Prone'), {
      code: 'stand-unavailable',
      status: 422,
    });
  return library.edit(characterId, {
    conditions: active
      ? [...conditions, condition]
      : conditions.filter((entry) => entry !== condition),
  });
}
