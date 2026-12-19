import {
  attackDamagePart,
  attackDamageWasRolled,
  releasedAttacks,
  isConfirmedHit,
} from './AttackSeries.js';
import { magicMissileTargets } from './ActionVisuals.js';
import { TARGETING_LIMITS } from '../../../config/targeting/SpellProfiles.js';

export const MAX_FOLLOWUP_ROLLS = TARGETING_LIMITS.allocations;
export const MISSILE_DART_EXPRESSION = '1d4+1';

const expression = /^[\d+\-dD\s]{1,160}$/;

export function isManualBonusDamage(value) {
  return (
    value &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.keys(value).length === 2 &&
    typeof value.label === 'string' &&
    value.label.trim().length > 0 &&
    value.label.length <= 160 &&
    typeof value.expression === 'string' &&
    expression.test(value.expression) &&
    /\d/.test(value.expression)
  );
}

export function missileDamageRolls(entry, ruleset) {
  const missiles = ruleset === '2024' ? magicMissileTargets(entry) : null;
  let dart = 0;
  return (missiles ?? []).flatMap(({ tokenId, count }) =>
    Array.from({ length: count }, () => ({
      label: `${entry.label} dart ${++dart} (Force)`,
      expression: MISSILE_DART_EXPRESSION,
      targetTokenId: tokenId,
    }))
  );
}

export function postActionRolls(entry, ruleset) {
  const outcome = entry?.visual?.resolution?.result;
  if (
    entry?.type !== 'use' ||
    entry.undone ||
    entry.attackSeries ||
    entry.visualDeferred ||
    entry.defenceFor ||
    entry.defenceCancelled ||
    outcome === 'miss' ||
    outcome === 'pending' ||
    (entry.kind !== 'spell' && outcome !== 'hit')
  )
    return [];
  const darts = missileDamageRolls(entry, ruleset);
  return entry.followups.flatMap(({ label, expression, attack, check }, part) => {
    if (attack || check) return [];
    const dart = darts[part];
    return [
      {
        part,
        label,
        expression,
        ...(dart?.label === label && dart.expression === expression
          ? { targetTokenId: dart.targetTokenId }
          : {}),
      },
    ];
  });
}

function doubleDice(notation) {
  return notation.replace(/(\d*)d(\d+)/gi, (_, count, die) => `${2 * Number(count || 1)}d${die}`);
}

function suggestions(session, token, character, stats, entry) {
  const { library } = session;
  const edition = library.ruleset;
  const equipment = character.equipment.find(({ id }) => id === entry.itemId);
  const weapon = equipment && library.catalog.get(equipment.entryId)?.weapon;
  const melee = entry.kind === 'weapon' && entry.targetingSelection?.mode === 'melee';
  const critical =
    (entry.targetRolls?.[0]?.summary?.naturalD20 ?? entry.rollResult?.naturalD20) === 20;
  const result = [];
  const add = (label, notation) => {
    if (typeof notation === 'string' && expression.test(notation))
      result.push({ label, expression: critical ? doubleDice(notation) : notation });
  };
  if (
    character.classId === 'rogue' &&
    (weapon?.range === 'ranged' || weapon?.properties.includes('finesse'))
  )
    add('Sneak Attack (verify trigger and once per turn)', `${Math.ceil(character.level / 2)}d6`);
  const paladin = character.classId === 'paladin' && character.level >= 2;
  for (const { level, remaining } of stats.spellSlots) {
    if (!(remaining > 0) || !melee) continue;
    if (edition === '2014' && paladin && weapon)
      add(`Divine Smite (level ${level} slot)`, `${Math.min(5, level + 1)}d8`);
    if (edition !== '2024') continue;
    const known = new Set(
      character.spells
        .filter((spell) => !stats.preparesSpells || spell.prepared)
        .map(({ entryId }) => entryId)
    );
    if (paladin) known.add('spell:divine-smite');
    for (const id of known) {
      if (!/^spell:[a-z-]+-smite$/.test(id)) continue;
      const spell = library.catalog.get(id);
      if (!spell || level < spell.level) continue;
      const damage = spell.damage?.find((part) => part.damage_at_slot_level?.[level]);
      add(`${spell.name} (level ${level} slot)`, damage?.damage_at_slot_level?.[level]);
    }
  }
  for (const effect of session.effects) {
    if (
      effect.casterTokenId !== token.id ||
      !effect.targetTokenIds?.includes(entry.visual.resolution.targetId)
    )
      continue;
    if (effect.sourceId === 'spell:hex') add('Hex (active)', '1d6');
    if (effect.sourceId === 'spell:hunters-mark' && (edition === '2024' || Boolean(weapon)))
      add("Hunter's Mark (active)", '1d6');
  }
  return result;
}

export function hitDamageView(session, token) {
  const { attacked, history } = releasedAttacks(session, token);
  const hits = attacked.filter((entry) => !entry.undone && isConfirmedHit(entry));
  if (!hits.length) return [];
  const character = session.library.get(token.characterSheetId);
  const stats = session.library.stats(character);
  return hits.map((entry) => {
    const target = entry.targetingSelection?.targets.find(
      ({ tokenId }) => tokenId === entry.visual.resolution.targetId
    );
    return {
      sequence: entry.sequence,
      label: `${entry.label}${target?.name ? ` vs ${target.name}` : ''}`,
      parts: entry.followups.flatMap((_, part) => {
        const request = attackDamagePart(entry, part);
        return request && !attackDamageWasRolled(history, entry, part)
          ? [{ part, label: request.label, expression: request.expression }]
          : [];
      }),
      bonuses: suggestions(session, token, character, stats, entry),
      rolled: history
        .filter((roll) => roll.parentSequence === entry.sequence)
        .reverse()
        .map(({ label, rollText, rollResult }) => ({
          label,
          text: rollResult ? String(rollResult.total) : rollText,
        })),
    };
  });
}
