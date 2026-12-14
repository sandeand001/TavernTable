import { movementImpaired, canRemainAirborne } from './falling.js';
import { edition } from './editions.js';
import { MOVEMENT_MODIFIER_DEFAULTS } from '../config/TokenMovementConfig.js';

export function validateMovementModifiers(value) {
  if (value === undefined) return MOVEMENT_MODIFIER_DEFAULTS;
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.keys(value).some((key) => !Object.hasOwn(MOVEMENT_MODIFIER_DEFAULTS, key))
  )
    throw new Error('Movement modifiers contain unsupported fields');
  const modifiers = { ...MOVEMENT_MODIFIER_DEFAULTS, ...value };
  if (
    !Number.isInteger(modifiers.speedBonusFeet) ||
    Math.abs(modifiers.speedBonusFeet) > 1000 ||
    !Number.isFinite(modifiers.speedMultiplier) ||
    modifiers.speedMultiplier < 0 ||
    modifiers.speedMultiplier > 10 ||
    typeof modifiers.ignoreDifficultTerrain !== 'boolean' ||
    typeof modifiers.ignoreNonmagicalDifficultTerrain !== 'boolean'
  )
    throw new Error(
      'Movement modifiers require valid speed adjustments and explicit terrain flags'
    );
  return Object.freeze(modifiers);
}

export function movementSpeeds(character) {
  const modifiers = validateMovementModifiers(character.movementModifiers);
  const effective = (base, special = false) => {
    if (!Number.isFinite(base) || base < 0)
      throw new Error('Movement speed must be a finite, non-negative number of feet');
    if (special && base === 0) return 0;
    return Math.floor(Math.max(0, (base + modifiers.speedBonusFeet) * modifiers.speedMultiplier));
  };
  return {
    ground: effective(character.speed),
    fly: effective(character.fallTraits?.flySpeed ?? 0, true),
    climb: effective(character.climbSpeed ?? 0, true),
    swim: effective(character.swimSpeed ?? 0, true),
    burrow: effective(character.burrowSpeed ?? 0, true),
  };
}

export function movementSpeed(character, travelMode = 'ground') {
  if (!['ground', 'fly', 'climb', 'swim', 'burrow'].includes(travelMode))
    throw new Error('Travel mode must be Ground, Fly, Climb, Swim or Burrow');
  const speeds = movementSpeeds(character);
  // Climbing and swimming may use walking as fallback; routes price each allowance separately.
  if (travelMode === 'climb') return Math.max(speeds.ground, speeds.climb);
  if (travelMode === 'swim') return Math.max(speeds.ground, speeds.swim);
  if (travelMode === 'fly') return speeds.fly;
  if (travelMode === 'burrow') return speeds.burrow;
  return speeds.ground;
}

export function flightAvailability(character, { ruleset = '2014' } = {}) {
  edition(ruleset);
  const speed = movementSpeed(character, 'fly');
  if (speed === 0) return { allowed: false, reason: 'This creature has no active flying speed.' };
  if (movementImpaired(character, { ruleset })) {
    return { allowed: false, reason: 'This creature cannot move in its current condition.' };
  }
  if ((character.conditions || []).includes('prone')) {
    return { allowed: false, reason: 'Stand up before using flying movement.' };
  }
  if (!canRemainAirborne(character, { ruleset })) {
    return { allowed: false, reason: 'This creature cannot stay aloft in its current condition.' };
  }
  return { allowed: true, speed };
}
