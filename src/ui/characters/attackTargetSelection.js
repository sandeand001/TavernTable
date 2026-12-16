import { MAX_QUEUED_ATTACKS } from '../../entities/characters/combat/AttackSeries.js';
import { escapeHtml as escape } from './escapeHtml.js';

export function repeatAttackLimit(
  action,
  budget,
  isTurn = budget?.isTurn,
  queued = budget?.queuedAttacks
) {
  const profile = action.targeting;
  if (
    !budget ||
    !isTurn ||
    !action.roll?.attack ||
    profile?.kind !== 'tokens' ||
    profile.maxTargets !== 1
  )
    return 0;
  const count =
    action.cost === 'attack'
      ? budget.attacksAvailable
      : action.cost === 'bonus-attack'
        ? budget.bonusAttacksRemaining
        : 0;
  return Math.min(count ?? 0, MAX_QUEUED_ATTACKS - (queued ?? 0));
}

export function changeAttackTargets(targets, tokenId, increment, limit) {
  if (increment < 0) {
    const index = targets.findLastIndex((target) => target.tokenId === tokenId);
    if (index >= 0) targets.splice(index, 1);
  } else {
    if (targets.length >= limit) throw new Error(`Only ${limit} attacks are available`);
    targets.push({ tokenId, count: 1 });
  }
}

export function attackTargetCounts(targets) {
  const counts = new Map();
  for (const { tokenId, count } of targets) counts.set(tokenId, (counts.get(tokenId) ?? 0) + count);
  return counts;
}

export function individualAttackSelections(targets, mode) {
  return targets.map((target) => ({
    targets: [{ ...target }],
    ...(mode ? { mode } : {}),
  }));
}

export function attackOrderMarkup(targets, limit, nameFor) {
  return `<p>${targets.length} of ${limit} attacks selected. Click a target to add another attack, or roll the attacks you've selected.</p>
    ${targets.length ? `<ol aria-label="Attack order">${targets.map(({ tokenId }) => `<li>${escape(nameFor(tokenId) ?? 'Unavailable target')}</li>`).join('')}</ol>` : ''}`;
}
