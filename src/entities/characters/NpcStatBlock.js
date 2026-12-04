import { ABILITIES, validateResourceEntry } from '../../resources/ResourceSchema.js';
import { CHARACTER_BACKUP_LIMIT } from '../../config/characters/CharacterImages.js';

export function npcProficiencyBonus(fields) {
  if (fields.proficiency_bonus != null) {
    if (
      !Number.isInteger(fields.proficiency_bonus) ||
      fields.proficiency_bonus < 1 ||
      fields.proficiency_bonus > 12
    )
      throw new Error('Invalid NPC proficiency bonus');
    return fields.proficiency_bonus;
  }
  if (fields.challenge_rating == null || fields.challenge_rating === '')
    throw new Error('Invalid NPC challenge rating');
  const rating = Number(fields.challenge_rating);
  if (!Number.isFinite(rating) || rating < 0 || rating > 30)
    throw new Error('Invalid NPC challenge rating');
  return 2 + Math.floor((Math.max(1, rating) - 1) / 4);
}

export function npcAbilityModifier(fields, ability) {
  return Math.floor((fields[`ability_score_${ability}`] - 10) / 2);
}

export function npcProficiencyRank(fields, ability, bonus, proficiencyBonus) {
  return Math.max(
    0,
    Math.min(2, Math.floor((bonus - npcAbilityModifier(fields, ability)) / proficiencyBonus))
  );
}

export function validateNpcStatBlock(entry, ruleset) {
  validateResourceEntry(entry, ruleset);
  const fields = entry.statBlock?.fields;
  if (entry.kind !== 'monster' || !fields)
    throw new Error('This creature has no structured statblock. Reload the current compendium.');
  for (const [key, min, max] of [
    ['armor_class', 0, 100],
    ['hit_points', 0, 9999],
    ...ABILITIES.map((ability) => [`ability_score_${ability}`, 1, 30]),
  ])
    if (!Number.isInteger(fields[key]) || fields[key] < min || fields[key] > max)
      throw new Error(`Invalid NPC stat: ${key}`);
  for (const key of ['walk', 'fly', 'swim', 'climb', 'burrow'])
    if (
      fields[key] != null &&
      (!Number.isInteger(fields[key]) || fields[key] < 0 || fields[key] > 1000)
    )
      throw new Error(`Invalid NPC speed: ${key}`);
  npcProficiencyBonus(fields);
  for (const [key, value] of Object.entries(fields))
    if (
      (key.startsWith('saving_throw_') ||
        key.startsWith('skill_bonus_') ||
        key === 'initiative_bonus') &&
      value != null &&
      !Number.isInteger(value)
    )
      throw new Error(`Invalid NPC stat: ${key}`);
  if (JSON.stringify(entry).length > CHARACTER_BACKUP_LIMIT)
    throw new Error('The NPC statblock exceeds the character backup limit');
  return fields;
}

export function applyNpcStatBlock(character, entry, ruleset) {
  if (character.characterKind !== 'npc') throw new Error('Statblocks can only be applied to NPCs');
  const fields = validateNpcStatBlock(entry, ruleset);
  character.abilities = Object.fromEntries(
    Object.keys(character.abilities).map((ability) => [ability, fields[`ability_score_${ability}`]])
  );
  character.hp = { max: fields.hit_points, current: fields.hit_points, temp: 0 };
  character.speed = fields.walk ?? 0;
  character.swimSpeed = fields.swim ?? 0;
  character.climbSpeed = fields.climb ?? 0;
  character.burrowSpeed = fields.burrow ?? 0;
  character.alignment = fields.alignment ?? '';
  character.initiativeBonus =
    fields.initiative_bonus == null
      ? 0
      : fields.initiative_bonus - npcAbilityModifier(fields, 'dexterity');
  character.fallTraits = {
    ...character.fallTraits,
    flySpeed: fields.fly ?? 0,
    hover: fields.hover ?? false,
    proneImmune: (fields.condition_immunities || []).includes('prone'),
  };
  character.npcStatBlock = JSON.parse(JSON.stringify(entry));
}
