import { hash32 } from '../../utils/SeededRNG.js';
import { ABILITIES } from '../../resources/ResourceSchema.js';

const COUNTS = {
  a: 1,
  an: 1,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
};
const COUNT_PATTERN = '(a|an|one|two|three|four|five|six|seven|eight|nine|ten|\\d+)';
const signed = (value) => `${value >= 0 ? '+' : ''}${value}`;
const plain = (value = '') =>
  String(value)
    .replace(/<[^>]*>/g, ' ')
    .replace(/[*_`]/g, '')
    .replace(/[\u2013\u2014\u2212]/g, '-')
    .trim();
const nameKey = (value) =>
  plain(value)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
const escapePattern = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const count = (value) => COUNTS[value.toLowerCase()] ?? Number(value);
const boundedNote = (value) =>
  value.length <= 1900
    ? value
    : `${value.slice(0, 1800)} See the retained statblock for the complete rules.`;

// -- Source profiles --
export function isNpcResourceId(value) {
  return /^npc:[a-f0-9]{8}:[a-z0-9-]{1,70}$/.test(value);
}

export function npcCombat(character, catalog = new Map()) {
  const source = character.characterKind === 'npc' ? character.npcStatBlock : null;
  if (!source) return { attacks: [], actions: [], traits: [], resources: [], casting: null };
  const prefix = `npc:${hash32(source.id).toString(16).padStart(8, '0')}:`;
  const actions = [];
  const attacks = [];
  const traits = [];
  const resources = [];
  const resource = (key, name, maximum, reset, note = '') => {
    const id = prefix + key;
    if (!Number.isInteger(maximum) || maximum < 1 || maximum > 10000)
      throw new Error(`The NPC resource ${name} has an unsupported maximum`);
    const entry = { id, name, maximum, reset, shortRecovery: 0, note };
    resources.push(entry);
    return id;
  };
  const children = source.statBlock.children;
  const legendary = children.filter((entry) => entry.fields.action_type === 'LEGENDARY_ACTION');
  const legendaryId = legendary.length
    ? resource(
        'legendary',
        'Legendary actions',
        3,
        'turn',
        "The standard pool is 3; confirm any statblock/lair exception with Maximum. Regains uses at the start of this creature's turn. Use only at the end of another creature's turn."
      )
    : null;
  const casting = spellcasting(source, catalog, resource);
  for (const [index, child] of children.entries()) {
    const fields = child.fields;
    const text = plain(fields.desc);
    const label = plain(fields.name || `Statblock option ${index + 1}`);
    const id = `${prefix}action-${index}`;
    if (/spellcasting/i.test(label)) continue;
    const usage = useLimit(fields, label);
    const resourceId = usage
      ? resource(`use-${index}`, label, usage.maximum, usage.reset, usage.note)
      : null;
    const type = fields.action_type;
    const bonus = /bonus action/i.test(text);
    const active = child.collection === 'CreatureAction' || usage || bonus;
    if (!active) {
      if (child.collection === 'CreatureTrait') traits.push({ id, label, note: boundedNote(text) });
      continue;
    }
    const cost =
      type === 'REACTION'
        ? 'reaction'
        : type === 'BONUS_ACTION' || (!type && bonus)
          ? 'bonus'
          : type === 'LEGENDARY_ACTION' || !type
            ? 'free'
            : 'action';
    const followups = damageRolls(text, label);
    const base = {
      id,
      label,
      cost,
      kind: 'ability',
      note: boundedNote(
        `${text} Resolve hits, saves, damage application and other effects manually.`
      ),
      roll: null,
      followups: followups.map(({ expression, label }) => ({ expression, label })),
      combatOnly: followups.some((roll) => roll.damageType !== 'healing'),
      npcLegendary: type === 'LEGENDARY_ACTION' || /^legendary resistance\b/i.test(label),
      ...(resourceId ? { resourceId, resourceCost: 1 } : {}),
      ...(type === 'LEGENDARY_ACTION'
        ? {
            resourceId: legendaryId,
            resourceCost: fields.legendary_action_cost ?? 1,
            offTurnOnly: true,
            requiresCombat: true,
            costLabel: `Legendary action (${fields.legendary_action_cost ?? 1})`,
          }
        : {}),
      ...(type === 'LEGENDARY_ACTION' && resourceId
        ? { additionalResourceCosts: [{ resourceId, resourceCost: 1 }] }
        : {}),
    };
    if (
      type === 'LEGENDARY_ACTION' &&
      /can.t take this action again until the start of its next turn/i.test(text)
    ) {
      base.npcOwnTurnLimit = 1;
    }
    if (/bonus action/i.test(text) && /disengage or hide/i.test(text)) {
      for (const option of ['Disengage', 'Hide'])
        actions.push({
          ...base,
          id: `${id}-${option.toLowerCase()}`,
          label: `${label}: ${option}`,
          cost: 'bonus',
          ...(option === 'Hide' ? { npcSkill: 'stealth' } : {}),
        });
      continue;
    }
    if (/^multiattack$/i.test(label)) {
      actions.push({ ...base, npcMultiattackText: text });
      continue;
    }
    const attackChildren = child.children.filter(
      (entry) => entry.collection === 'CreatureActionAttack'
    );
    const printedAttack =
      /(?:melee|ranged)(?: or ranged)?(?: weapon| spell)? attack(?: roll)?:?\s*([+-]\d+)\s*(?:to hit)?/i.exec(
        text
      );
    if (attackChildren.length || printedAttack) {
      const attack = attackProfile(source, fields, attackChildren[0]?.fields, id, text, cost);
      if (attack) {
        attacks.push(attack);
        actions.push({
          ...base,
          id: `attack:${id}`,
          cost: cost === 'action' ? 'attack' : cost,
          roll: {
            expression: `1d20${signed(attack.attackBonus)}`,
            label: `${label} attack`,
            check: true,
            attack: true,
          },
          followups: attack.followups,
          npcTargeting: attack.targeting,
          npcAttack: true,
        });
        continue;
      }
    }
    const repeated =
      /(?:makes?|uses?)\s+(?:(?:one|a|an)\s+)?(?:attack\s+with\s+(?:its|the)\s+)?(.+?)\s+attacks?[.!]?$/i.exec(
        text
      );
    if (repeated) base.npcRepeatedAttack = nameKey(repeated[1]);
    actions.push(base);
  }
  for (const action of actions) {
    if (action.npcRepeatedAttack) {
      const attack = attacks.find((entry) => nameKey(entry.name) === action.npcRepeatedAttack);
      if (attack) {
        action.roll = {
          expression: `1d20${signed(attack.attackBonus)}`,
          label: `${action.label} attack`,
          check: true,
          attack: true,
        };
        action.followups = attack.followups;
        action.npcTargeting = attack.targeting;
      }
      delete action.npcRepeatedAttack;
    }
    if (action.npcMultiattackText) {
      action.activationOptions = multiattackPlans(action.npcMultiattackText, attacks);
      action.note = boundedNote(
        `${action.note} Multiattack spends one action, not extra full actions. Confirm its sequence and conditional requirements, then roll the listed attacks and damage from history.`
      );
    }
  }
  for (const pool of resources.filter((entry) => entry.reset === 'recharge')) {
    const threshold = Number(pool.note.match(/Recharge (\d)/)?.[1]);
    actions.push({
      id: `${pool.id}-recharge`,
      label: `Recharge ${pool.name}`,
      kind: 'ability',
      cost: 'free',
      costLabel: 'Recharge check (once at turn start)',
      ownTurnOnly: true,
      requiresCombat: true,
      npcOwnTurnLimit: 1,
      npcRecharge: { resourceId: pool.id, threshold },
      note: `${pool.note} The DM initiates this check at the start of the creature's turn. A successful d6 roll restores one use; effects remain manual.`,
      roll: { expression: '1d6', label: `${pool.name} recharge`, check: false },
      followups: [],
    });
  }
  return { attacks, actions, traits, resources, casting };
}

// -- Attack and use metadata --
function useLimit(fields, label) {
  const perDay = /(?:^|\()(\d+)\s*\/\s*day\b/i.exec(label);
  const recharge = /recharge\s*(\d)(?:\s*-\s*6)?/i.exec(label);
  const maximum = fields.uses_param;
  if (
    fields.uses_type === 'PER_DAY' &&
    Number.isInteger(maximum) &&
    maximum > 0 &&
    maximum <= 10000
  )
    return {
      maximum,
      reset: 'long',
      note: `${maximum}/day; regains expended uses after a long rest.`,
    };
  if (perDay)
    return {
      maximum: Number(perDay[1]),
      reset: 'long',
      note: 'Regains expended uses after a long rest; confirm conditional/lair exceptions manually.',
    };
  const threshold =
    fields.uses_type === 'RECHARGE_ON_ROLL' ? maximum : recharge ? Number(recharge[1]) : null;
  if (Number.isInteger(threshold) && threshold >= 1 && threshold <= 6)
    return {
      maximum: 1,
      reset: 'recharge',
      note: `Recharge ${threshold}${threshold < 6 ? '-6' : ''} on 1d6.`,
    };
  if (/RECHARGE_ON_(?:SHORT|LONG)_REST/.test(fields.uses_type || ''))
    return { maximum: 1, reset: fields.uses_type.includes('SHORT') ? 'short' : 'long', note: '' };
  return null;
}

function damageRolls(text, label) {
  const rolls = [];
  for (const match of text.matchAll(
    /\((\d+d(?:4|6|8|10|12|20|100)(?:\s*[+-]\s*\d+)?)\)\s*([a-z]+)?/gi
  )) {
    const expression = match[1].replace(/\s/g, '').toLowerCase();
    const type =
      match[2] && !['hit', 'temporary'].includes(match[2].toLowerCase())
        ? match[2].toLowerCase()
        : 'healing';
    if (!rolls.some((entry) => entry.expression === expression && entry.damageType === type))
      rolls.push({
        expression,
        label: `${label} ${type === 'healing' ? 'healing' : `damage (${type})`}`,
        damageType: type,
      });
  }
  return rolls.slice(0, 20);
}

function attackProfile(source, fields, attack, id, text, cost) {
  const printed =
    /(?:attack(?: roll)?:?\s*)?([+-]\d+)\s*to hit/i.exec(text) ||
    /attack roll:\s*([+-]\d+)/i.exec(text);
  const attackBonus = printed ? Number(printed[1]) : attack?.to_hit_mod;
  if (!Number.isInteger(attackBonus) || Math.abs(attackBonus) > 100) return null;
  let followups = damageRolls(text.split(/\bHit:/i).at(-1), plain(fields.name));
  const fixed = /\bHit:\s*(\d+)\s+([a-z]+)\s+damage\b/i.exec(text);
  if (!followups.length && fixed)
    followups = [
      { expression: fixed[1], label: `${fields.name} damage (${fixed[2].toLowerCase()})` },
    ];
  if (
    !followups.length &&
    Number.isInteger(attack?.damage_bonus) &&
    Number.isInteger(attack?.damage_die_count) &&
    attack.damage_die_count > 0 &&
    attack.damage_die_count <= 100 &&
    /^D(?:4|6|8|10|12|20|100)$/i.test(attack.damage_die_type || '')
  ) {
    followups = [
      {
        expression: `${attack.damage_die_count}${attack.damage_die_type.toLowerCase()}${attack.damage_bonus ? signed(attack.damage_bonus) : ''}`,
        label: `${fields.name} damage (${attack.damage_type || 'manual type'})`,
      },
    ];
  }
  if (!followups.length) return null;
  const reach = Number(/reach\s+(\d+)\s*(?:ft\.?|feet)/i.exec(text)?.[1] ?? attack?.reach);
  const range = /range\s+(\d+)(?:\s*\/\s*(\d+))?\s*(?:ft\.?|feet)/i.exec(text);
  const normal = Number(range?.[1] ?? attack?.range);
  const long = Number(range?.[2] ?? attack?.long_range ?? normal);
  const modes = [];
  if (reach > 0) modes.push({ id: 'melee', normal: reach, long: reach });
  if (normal > 0 && long >= normal) modes.push({ id: 'ranged', normal, long });
  const targeting = modes.length
    ? {
        version: 1,
        kind: 'tokens',
        rangeFeet: Math.max(...modes.map((mode) => mode.long)),
        maxTargets: 1,
        minTargets: 1,
        attack: true,
        preferred: 'hostile',
        modes,
        closeDisadvantage: 0,
      }
    : {
        version: 1,
        kind: 'manual',
        reason: 'Confirm the printed statblock attack range and target rules manually.',
      };
  return {
    itemId: id,
    entryId: source.id,
    name: plain(fields.name),
    ability: '',
    proficient: true,
    attackBonus,
    damage: followups[0].expression,
    versatileDamage: '',
    damageType: /\(([^)]+)\)$/.exec(followups[0].label)?.[1] || '',
    properties: [],
    npc: true,
    cost,
    targeting,
    followups: followups.map(({ expression, label }) => ({ expression, label })),
  };
}

function multiattackPlans(text, attacks) {
  const clauses = text.split(/\bIf\b/i);
  const build = (clause) => {
    const entries = [];
    for (const attack of attacks) {
      const key = escapePattern(nameKey(attack.name));
      for (const pattern of [
        `\\b${COUNT_PATTERN}\\s+${key}(?:s|es)?\\s+attacks?\\b`,
        `\\b${COUNT_PATTERN}\\s+with\\s+(?:its|their|his|her|the)\\s+${key}(?:s|es)?\\b`,
        `\\b${COUNT_PATTERN}\\s+attacks?\\s+with\\s+(?:its|their|his|her|the)\\s+${key}(?:s|es)?\\b`,
      ]) {
        for (const match of clause.matchAll(new RegExp(pattern, 'gi'))) {
          const amount = count(match[1]);
          if (amount > 0 && amount <= 10) entries.push({ attack, amount });
        }
      }
    }
    return entries;
  };
  const base = build(clauses[0]);
  if (!base.length || /\bor\b/i.test(clauses[0])) return [];
  const option = (id, entries, conditional = false) => {
    if (entries.reduce((sum, entry) => sum + entry.amount, 0) > 10) return null;
    return {
      id,
      label: `${entries.map(({ attack, amount }) => `${amount} ${attack.name}`).join(' + ')}${conditional ? ' (confirm condition)' : ''}`,
      followups: entries.flatMap(({ attack, amount }) =>
        Array.from({ length: amount }, (_, index) => [
          {
            expression: `1d20${signed(attack.attackBonus)}`,
            label: `${attack.name} attack ${index + 1}/${amount}`,
            check: true,
            attack: true,
          },
          ...attack.followups.map((roll) => ({
            ...roll,
            label: `${roll.label} ${index + 1}/${amount}`,
          })),
        ]).flat()
      ),
    };
  };
  const result = [option('base', base)];
  if (clauses.length === 2 && /\balso\b/i.test(clauses[1])) {
    const extra = build(clauses[1]);
    if (extra.length) result.push(option('conditional', [...base, ...extra], true));
  }
  return result.filter(Boolean).filter((entry) => entry.followups.length <= 30);
}

// -- Declared spellcasting --
function spellcasting(source, catalog, resource) {
  const blocks = source.statBlock.children.filter((child) =>
    /spellcasting/i.test(child.fields.name || '')
  );
  if (!blocks.length) return null;
  const result = {
    ability: '',
    level: null,
    attackBonus: null,
    saveDC: null,
    slots: Array(9).fill(0),
    spells: [],
    warnings: [],
  };
  for (const block of blocks) {
    const text = plain(block.fields.desc);
    const ability =
      /spellcasting ability is (\w+)/i.exec(text)?.[1] ||
      /using (\w+) as (?:the |its )?spellcasting ability/i.exec(text)?.[1];
    if (ability && ABILITIES.includes(ability.toLowerCase()))
      result.ability = ability.toLowerCase();
    result.level ??= Number(/(\d+)(?:st|nd|rd|th)-level spellcaster/i.exec(text)?.[1]) || null;
    result.attackBonus ??= /([+-]\d+) to hit with spell attacks/i.test(text)
      ? Number(/([+-]\d+) to hit with spell attacks/i.exec(text)[1])
      : null;
    result.saveDC ??= /spell save DC (\d+)/i.test(text)
      ? Number(/spell save DC (\d+)/i.exec(text)[1])
      : null;
    for (const line of text.split(/\r?\n/)) {
      const row = line.replace(/^\s*[-+]\s*/, '').trim();
      const slots = /^([1-9])(?:st|nd|rd|th) level\s*\((\d+) slots?\):\s*(.+)$/i.exec(row);
      const atWill = /^(?:cantrips\s*\(at will\)|at will):\s*(.+)$/i.exec(row);
      const limited = /^(\d+)\s*\/\s*day(?: each)?:\s*(.+)$/i.exec(row);
      if (!slots && !atWill && !limited) continue;
      if (slots) result.slots[Number(slots[1]) - 1] = Number(slots[2]);
      const names = (slots ? slots[3] : atWill ? atWill[1] : limited[2]).split(',');
      for (const name of names) {
        const qualifier = [...name.matchAll(/\(([^)]*)\)/g)]
          .map((match) => match[1].trim())
          .join('; ');
        const cleanName = name.replace(/\([^)]*\)/g, '').trim();
        const candidates = [...catalog.values()].filter(
          (entry) => entry.kind === 'spell' && nameKey(entry.name) === nameKey(cleanName)
        );
        const core = candidates.filter((candidate) => candidate.id.startsWith('spell:'));
        const entry = core.length === 1 ? core[0] : candidates.length === 1 ? candidates[0] : null;
        if (!entry) {
          result.warnings.push(
            `No unambiguous enabled spell entry for ${cleanName}; resolve it from the retained statblock.`
          );
          continue;
        }
        const key = `spell-${hash32(entry.id).toString(16)}`;
        if (qualifier && !/^self only$/i.test(qualifier))
          result.warnings.push(
            `${entry.name}: confirm the statblock variant (${qualifier}) manually.`
          );
        const resourceId = limited
          ? resource(
              key,
              entry.name,
              Number(limited[1]),
              'long',
              'Declared uses per day; recovers on a long rest. No ordinary spell slot is spent.'
            )
          : '';
        result.spells.push({
          entryId: entry.id,
          usesSlot: !!slots,
          resourceId,
          level: entry.level,
          qualifier,
          selfOnly: /^self only$/i.test(qualifier),
          activationCost:
            {
              ACTION: 'action',
              BONUS_ACTION: 'bonus',
              REACTION: 'reaction',
            }[block.fields.action_type] ?? null,
        });
      }
    }
  }
  if (!result.spells.length && !result.warnings.length)
    result.warnings.push(
      'This spell list needs manual interpretation; refer to the complete retained statblock.'
    );
  if (!result.ability)
    result.warnings.push(
      'The declared spellcasting ability could not be read; set it explicitly before casting.'
    );
  return result;
}
