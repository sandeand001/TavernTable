export const MAX_QUEUED_ATTACKS = 40;

const id = (value) =>
  typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9:._-]{0,299}$/.test(value);
const axes = ['x', 'y', 'z'];
const finitePosition = (point) =>
  point && axes.every((axis) => Number.isFinite(point[axis]) && Math.abs(point[axis]) <= 1000000);

export function newAttackSeriesMarker(token) {
  const { world } = token;
  return {
    tokenId: token.id,
    ...(finitePosition(world)
      ? { origin: { x: world.x, y: world.y, z: world.z, mapId: token.mapId ?? 'map-main' } }
      : {}),
  };
}

export function canReplayAttackFrom(entry, token) {
  const point = entry.attackSeries.origin;
  return (
    !point ||
    ((token.mapId ?? 'map-main') === point.mapId &&
      finitePosition(token.world) &&
      axes.every((axis) => Math.abs(token.world[axis] - point[axis]) < 1e-6))
  );
}

export function isAttackSeriesMarker(value) {
  return (
    value &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.keys(value).every((key) => ['tokenId', 'releasedBy', 'origin'].includes(key)) &&
    id(value.tokenId) &&
    (value.origin === undefined ||
      (typeof value.origin === 'object' &&
        finitePosition(value.origin) &&
        Object.keys(value.origin).length === 4 &&
        id(value.origin.mapId))) &&
    (value.releasedBy === undefined || id(value.releasedBy))
  );
}

export function turnAttacks(session, token) {
  if (!token || session.activeToken !== token) return [];
  return (session.histories.get(token.characterSheetId) || [])
    .filter(
      (entry) =>
        entry.turn === session.turn && entry.attackSeries?.tokenId === token.id && !entry.undone
    )
    .reverse();
}

export function queuedAttacks(session, token) {
  return turnAttacks(session, token).filter(({ attackSeries }) => !attackSeries.releasedBy);
}

export function isConfirmedHit(entry) {
  return Boolean(
    entry?.attackSeries?.releasedBy &&
    !entry.defenceCancelled &&
    entry.visual?.resolution?.result === 'hit'
  );
}

export function attackDamagePart(entry, part) {
  const roll = entry?.followups[part];
  if (!roll || roll.check || roll.attack || !isConfirmedHit(entry)) return null;
  const natural = entry.targetRolls?.[0]?.summary?.naturalD20 ?? entry.rollResult?.naturalD20;
  if (natural !== 20) return roll;
  const expression = roll.expression.replace(
    /(\d*)d(\d+)/gi,
    (_, count, sides) => `${2 * Number(count || 1)}d${sides}`
  );
  return { ...roll, expression, label: `${roll.label} (critical hit)` };
}

export function attackDamageWasRolled(entries, attack, part) {
  return entries.some(
    (entry) =>
      entry.parentSequence === attack.sequence &&
      Number.isInteger(entry.parentPart) &&
      (entry.parentPart === part || (attack.kind === 'weapon' && attack.itemId))
  );
}

export function releasedAttacks(session, token) {
  if (!token) return { attacked: [], history: [] };
  const history = session.histories.get(token.characterSheetId) || [];
  const latest = history.find(
    ({ attackSeries }) => attackSeries?.tokenId === token.id && attackSeries.releasedBy
  );
  if (!latest) return { attacked: [], history };
  const attacked = history
    .filter(
      ({ attackSeries, turn }) =>
        attackSeries?.tokenId === token.id && attackSeries.releasedBy && turn === latest.turn
    )
    .slice(0, MAX_QUEUED_ATTACKS)
    .reverse();
  return { attacked, history };
}

export function availableAttackDamage(session, token) {
  const { attacked, history } = releasedAttacks(session, token);
  return attacked.flatMap((entry, index) =>
    entry.undone
      ? []
      : entry.followups.flatMap((_, part) => {
          const roll = attackDamagePart(entry, part);
          if (!roll || attackDamageWasRolled(history, entry, part)) return [];
          return [
            {
              sequence: entry.sequence,
              part,
              expression: roll.expression,
              label: `Attack ${index + 1}: ${roll.label}`,
            },
          ];
        })
  );
}
