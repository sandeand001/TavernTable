import { targetingProfile, validateTargetingProfile } from '../../../rules/targeting/profiles.js';
import { sizeChangeLabel } from '../../../rules/targeting/size.js';
import { weaponVisualForEntry } from '../../../config/WeaponVisualCatalog.js';

const signed = (value) => `${value >= 0 ? '+' : ''}${value}`;

export function attacksPerAction(character, override = null) {
  if (override !== null) return override;
  if (character.classId === 'fighter') {
    return character.level >= 20 ? 4 : character.level >= 11 ? 3 : character.level >= 5 ? 2 : 1;
  }
  return ['barbarian', 'monk', 'paladin', 'ranger'].includes(character.classId) &&
    character.level >= 5
    ? 2
    : 1;
}

export function characterActionOptions(library, token, choices = {}, snapshot = null) {
  const character = snapshot?.character ?? library.get(token.characterSheetId);
  const stats = snapshot?.stats ?? library.stats(character);
  const actionState = snapshot?.actions ?? library.actions.snapshot(character);
  const rules = library.rules;
  const unarmored = !character.equipment.some(
    (item) =>
      item.equipped && ['armor', 'shield'].includes(library.catalog.get(item.entryId).equipmentType)
  );
  const unarmedAbility =
    character.classId === 'monk' && unarmored
      ? Math.max(stats.abilityModifiers.strength, stats.abilityModifiers.dexterity)
      : stats.abilityModifiers.strength;
  const actions = rules.standardActions.map((action) => ({
    ...action,
    note: action.unarmedSave
      ? `Target chooses a Strength or Dexterity saving throw, DC ${8 + unarmedAbility + stats.proficiencyBonus}. ${action.note} Confirm Martial Arts eligibility if using Dexterity.`
      : action.note,
    roll: action.skill
      ? {
          expression: `1d20${signed(stats.skills[action.skill])}`,
          label: action.label,
          check: true,
        }
      : null,
    followups: [],
  }));
  const weapons = stats.attacks.filter((entry) => !entry.npc);
  for (const attack of weapons) {
    const option = {
      id: `attack:${attack.itemId}`,
      label: attack.name,
      cost: 'attack',
      kind: 'weapon',
      itemId: attack.itemId,
      roll: {
        expression: `1d20${signed(attack.attackBonus)}`,
        label: `${attack.name} attack`,
        check: true,
        attack: true,
      },
      followups: [
        { expression: attack.damage, label: `${attack.name} damage (${attack.damageType})` },
        ...(attack.versatileDamage
          ? [{ expression: attack.versatileDamage, label: `${attack.name} two-handed damage` }]
          : []),
      ],
    };
    actions.push(option);
    if (
      weapons.length === 1 &&
      attack.versatileDamage &&
      weaponVisualForEntry(library.catalog.get(attack.entryId)) === 'axe' &&
      !stats.armorClassBreakdown.shield
    ) {
      actions.push({
        ...option,
        id: `${option.id}:two-handed`,
        label: `${attack.name} (two-handed)`,
        twoHandedUse: true,
        followups: [
          { expression: attack.versatileDamage, label: `${attack.name} two-handed damage` },
        ],
      });
    }
  }
  actions.push({
    id: 'attack:unarmed',
    label: 'Unarmed strike',
    cost: 'attack',
    kind: 'weapon',
    roll: {
      expression: `1d20${signed(stats.abilityModifiers.strength + stats.proficiencyBonus)}`,
      label: 'Unarmed strike attack',
      check: true,
      attack: true,
    },
    followups: [
      {
        expression: String(Math.max(0, 1 + stats.abilityModifiers.strength)),
        label: 'Unarmed strike damage',
      },
    ],
  });
  const melee = actions.filter(
    (action) =>
      action.kind === 'weapon' &&
      (!action.itemId ||
        library.catalog.get(stats.attacks.find((attack) => attack.itemId === action.itemId).entryId)
          .weapon.range !== 'ranged')
  );
  const unarmed = actions.find((action) => action.id === 'attack:unarmed');
  if (character.classId === 'monk') {
    if (unarmored) {
      const ability = Math.max(stats.abilityModifiers.strength, stats.abilityModifiers.dexterity);
      const die = rules.martialDie(character.level);
      unarmed.roll.expression = `1d20${signed(ability + stats.proficiencyBonus)}`;
      unarmed.followups = [
        { expression: `1d${die}${signed(ability)}`, label: 'Martial Arts unarmed damage' },
      ];
      actions.push({
        ...unarmed,
        id: 'bonus:martial-arts',
        label: 'Martial Arts bonus strike',
        roll: { ...unarmed.roll, label: 'Martial Arts bonus strike' },
        cost: 'bonus',
        attackRequired: rules.martialArtsNeedsAttack,
        note: rules.martialArtsNeedsAttack
          ? 'Confirm the unarmed/monk-weapon Attack-action requirements.'
          : 'Confirm the unarmored/Monk-weapon Martial Arts requirements.',
      });
    }
    actions.push({
      ...unarmed,
      id: 'bonus:flurry-strike',
      label: 'Flurry unarmed strike',
      roll: { ...unarmed.roll, label: 'Flurry unarmed strike' },
      cost: 'bonus-attack',
    });
  }
  actions.push(
    ...melee.map((action) => ({
      ...action,
      id: action.itemId ? `opportunity:${action.itemId}` : 'opportunity:unarmed',
      label: `Opportunity attack: ${action.label}`,
      roll: { ...action.roll, label: `Opportunity attack: ${action.label}` },
      cost: 'reaction',
      note: 'Confirm a legal opportunity-attack trigger. Extra Attack does not apply.',
    }))
  );
  for (const definition of stats.npcCombat?.actions || []) {
    const { npcMultiattackText, ...action } = definition;
    if (action.npcSkill)
      action.roll = {
        expression: `1d20${signed(stats.skills[action.npcSkill])}`,
        label: action.label,
        check: true,
      };
    if (npcMultiattackText) {
      action.npcMultiattack = true;
      const variant = choices[action.id]?.variant ?? action.activationOptions[0]?.id;
      const option = action.activationOptions.find((entry) => entry.id === variant);
      if (variant !== undefined && !option)
        throw new Error('Choose a declared Multiattack sequence');
      if (option) {
        action.activationVariant = variant;
        action.followups = option.followups;
      } else {
        action.note +=
          ' This sequence needs manual interpretation; the retained statblock is authoritative.';
      }
    }
    actions.push(action);
    if (
      action.npcAttack &&
      action.cost === 'attack' &&
      action.npcTargeting?.modes?.some((mode) => mode.id === 'melee')
    ) {
      const melee = action.npcTargeting.modes.filter((mode) => mode.id === 'melee');
      actions.push({
        ...action,
        id: `opportunity:${action.id}`,
        label: `Opportunity attack: ${action.label}`,
        cost: 'reaction',
        npcTargeting: {
          ...action.npcTargeting,
          modes: melee,
          rangeFeet: Math.max(...melee.map((mode) => mode.long)),
        },
        note: `Confirm a legal opportunity-attack trigger. ${action.note}`,
      });
    }
  }
  for (const definition of rules.classActions) {
    if (definition.classId !== character.classId || character.level < definition.level) continue;
    const resourceCost = definition.variableCost ? (choices[definition.id]?.amount ?? 1) : 1;
    if (!Number.isInteger(resourceCost) || resourceCost < 1 || resourceCost > 10000) {
      throw new Error('Choose a valid ability resource amount');
    }
    const healing = definition.healing === 'second-wind' ? `1d10+${character.level}` : null;
    actions.push({
      ...definition,
      kind: 'ability',
      resourceCost,
      ...(definition.effect === 'bonus-attacks'
        ? { bonusAttacks: rules.flurryAttacks(character.level) }
        : {}),
      spellReady: definition.isSpell ? !!stats.castingAbility : true,
      note:
        definition.note ||
        (definition.isSpell
          ? 'Choose the assigned spell and apply targets/effects manually; no ordinary slot is spent.'
          : 'Tracked costs are automatic; resolve other feature conditions and effects manually.'),
      roll: definition.skill
        ? {
            expression: `1d20${signed(stats.skills[definition.skill])}`,
            label: definition.label,
            check: true,
          }
        : healing
          ? { expression: healing, label: 'Second Wind healing', check: false }
          : null,
      followups: healing ? [{ expression: healing, label: 'Second Wind healing' }] : [],
    });
  }
  for (const owned of character.spells) {
    const entry = library.catalog.get(owned.entryId);
    const npcSpell = stats.npcCombat?.casting?.spells.find((spell) => spell.entryId === entry.id);
    const innate = npcSpell && !npcSpell.usesSlot;
    const id = `spell:${owned.id}`;
    const slots =
      entry.level === 0 || innate
        ? [entry.level]
        : stats.spellSlots
            .filter((slot) => slot.level >= entry.level && slot.max > 0)
            .map((slot) => slot.level);
    const slotLevel =
      choices[id]?.slotLevel ??
      (entry.level === 0 || innate
        ? entry.level
        : (stats.spellSlots.find((slot) => slot.level >= entry.level && slot.remaining > 0)
            ?.level ?? entry.level));
    const spell = library.spell(character, owned.id, slotLevel, stats);
    const time = entry.castingTime.toLowerCase();
    const cost =
      npcSpell?.activationCost ??
      (/^(?:1\s+)?bonus action\b/.test(time)
        ? 'bonus'
        : /^(?:1\s+)?reaction\b/.test(time)
          ? 'reaction'
          : /^(?:1\s+)?action\b/.test(time)
            ? 'action'
            : 'long');
    const spellReady =
      !!stats.castingAbility &&
      (entry.level === 0 ||
        innate ||
        ((!stats.preparesSpells || owned.prepared) &&
          (stats.spellSlots[slotLevel - 1]?.remaining ?? 0) > 0));
    actions.push({
      id,
      label: entry.name,
      cost,
      kind: 'spell',
      combatOnly: spell.damage.length > 0,
      spellId: owned.id,
      spellEntryId: entry.id,
      spellConcentration: entry.concentration,
      spellLevel: entry.level,
      usesSlot: entry.level > 0 && !innate,
      slotLevel,
      targetingVariant: choices[id]?.variant ?? null,
      slotLevels: slots,
      spellReady,
      ...(npcSpell?.resourceId ? { resourceId: npcSpell.resourceId, resourceCost: 1 } : {}),
      ...(npcSpell?.selfOnly ? { npcSelfOnly: true } : {}),
      ...(npcSpell?.qualifier && !npcSpell.selfOnly
        ? {
            npcTargeting: {
              version: 1,
              kind: 'manual',
              reason: `Statblock variant: ${npcSpell.qualifier}. Confirm targets and effects from the retained NPC block.`,
            },
          }
        : {}),
      note: `${npcSpell?.qualifier ? `Statblock restriction: ${npcSpell.qualifier}. ` : ''}${npcSpell?.activationCost ? `Statblock activation: ${npcSpell.activationCost}. Spell reference time: ` : ''}${entry.castingTime}; ${entry.range}; ${entry.duration}. ${(entry.automationNotes || []).join(' ')}`,
      roll:
        spell.attackBonus === null
          ? null
          : {
              expression: `1d20${signed(spell.attackBonus)}`,
              label: `${entry.name} spell attack`,
              check: true,
              attack: true,
            },
      followups: [
        ...spell.damage
          .filter((part) => part.notation)
          .map((part) => ({
            expression: part.notation,
            label: `${entry.name} damage (${part.type})`,
          })),
        ...(spell.healing ? [{ expression: spell.healing, label: `${entry.name} healing` }] : []),
      ],
    });
  }
  for (const entry of actionState.entries) {
    actions.push({
      id: `custom:${entry.id}`,
      customId: entry.id,
      label: entry.name,
      cost: entry.cost,
      kind: 'custom',
      note: entry.note,
      magicAction: entry.magicAction === true,
      roll: null,
      followups: [],
      resourceId: entry.resourceId,
      resourceCost: entry.resourceCost,
      maximum: entry.maximum,
      reset: entry.reset,
    });
  }
  const overrides = actionState.targetingOverrides || {};
  return actions.map((action) => {
    const caster =
      action.kind === 'spell' &&
      stats.spellcastingLevel !== undefined &&
      stats.spellcastingLevel !== character.level
        ? { ...character, level: stats.spellcastingLevel }
        : character;
    let targeting = targetingProfile(library, caster, action, overrides);
    if (action.npcSelfOnly && targeting) {
      targeting =
        targeting.kind === 'tokens'
          ? validateTargetingProfile({
              ...targeting,
              maxTargets: 1,
              minTargets: 1,
              requireCasterTarget: true,
              excludeSelf: false,
            })
          : {
              version: 1,
              kind: 'manual',
              reason: 'This NPC spell is self only; confirm its source variant manually.',
            };
    }
    return {
      ...action,
      targeting,
      ...(action.kind === 'spell' &&
      action.roll?.attack &&
      targeting.kind !== 'manual' &&
      !targeting.attack
        ? { roll: null }
        : {}),
      ...(action.kind === 'spell'
        ? {
            note: `${action.note} ${
              targeting?.flightGrant
                ? `Flight ${targeting.flightGrant.flySpeed} ft; Hover; willing targets.`
                : targeting?.sizeChange
                  ? `Automatically resizes selected creature sprites: ${sizeChangeLabel(targeting.sizeChange)}. Resolve saves, statistics and grid footprint manually.`
                  : 'Resolve damage, saves and mechanical effects manually.'
            }`,
          }
        : {}),
    };
  });
}
