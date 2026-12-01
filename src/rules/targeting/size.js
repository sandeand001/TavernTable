import { TARGET_CREATURE_SIZES } from '../../config/targeting/SpellProfiles.js';

// -- Size effect definitions --

export function validateSizeChange(change) {
  if (
    !change ||
    typeof change !== 'object' ||
    Array.isArray(change) ||
    Object.keys(change).length !== 1 ||
    (Object.hasOwn(change, 'multiplier')
      ? !Number.isFinite(change.multiplier) || change.multiplier < 1 / 64 || change.multiplier > 64
      : !['size', 'minimumSize'].some(
          (key) => Object.hasOwn(change, key) && TARGET_CREATURE_SIZES.includes(change[key])
        ))
  )
    throw new Error('Choose a size multiplier from 1/64 to 64 or a valid creature size');
  return change;
}

export function sizeChangeLabel(change) {
  if (change.minimumSize) return `Grow to at least ${change.minimumSize}`;
  if (change.size) return `Become ${change.size}`;
  return `${change.multiplier}x normal sprite size`;
}

export function sizeEffectMultiplier(token, effects) {
  if (!effects.length) return 1;
  const baseSize = TARGET_CREATURE_SIZES.indexOf(token.creatureSize || 'medium');
  if (baseSize < 0) throw new Error('Size effects require a valid base creature size');
  const sources = new Map();
  for (const effect of effects) {
    if (!effect.sizeChange || !effect.targetTokenIds.includes(token.id)) continue;
    // Recasts of one source do not stack, and the latest use keeps its place in effect order.
    sources.delete(effect.sourceId);
    sources.set(effect.sourceId, effect);
  }
  let steps = 0;
  for (const { sizeChange } of sources.values()) {
    if (sizeChange.multiplier !== undefined) steps += Math.log2(sizeChange.multiplier);
    else {
      const targetSize = TARGET_CREATURE_SIZES.indexOf(sizeChange.size || sizeChange.minimumSize);
      steps = sizeChange.minimumSize
        ? Math.max(steps, targetSize - baseSize)
        : targetSize - baseSize;
    }
  }
  const multiplier = 2 ** steps;
  if (!Number.isFinite(multiplier) || multiplier <= 0)
    throw new Error('Combined size effects exceed the supported rendering range');
  return multiplier;
}
