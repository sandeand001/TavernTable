import { ABILITIES, SKILLS } from '../../../../entities/characters/CharacterLibrary.js';
import { escapeHtml as escape } from '../../../characters/escapeHtml.js';
import { characterActionOptions } from '../../../../entities/characters/combat/actions.js';
import {
  equippedWeaponItems,
  weaponAppearanceForEntry,
} from '../../../../config/WeaponVisualCatalog.js';
import { weaponChoiceLabel } from '../../../characters/WeaponDrawChoice.js';
import { DAMAGE_TYPES } from '../../../../config/CombatProjectileCatalog.js';
import {
  FALL_TRAITS_DEFAULTS,
  MOVEMENT_CONDITIONS,
  MOVEMENT_MODIFIER_DEFAULTS,
} from '../../../../config/TokenMovementConfig.js';
import {
  TARGET_ALLEGIANCES,
  TARGET_CREATURE_TYPES,
  TARGET_CREATURE_SIZES,
} from '../../../../config/targeting/SpellProfiles.js';

// -- Shared sheet markup --
export const signed = (value) => `${value >= 0 ? '+' : ''}${value}`;

export const title = (value) => value[0].toUpperCase() + value.slice(1);

export const checked = (value) => (value ? 'checked' : '');

export const selected = (value) => (value ? 'selected' : '');

export function field(label, path, value, type = 'text', limits = '') {
  return `<label class="sheet-field">${escape(label)}<input type="${type}"
    aria-label="${escape(label)}" data-character-field="${escape(path)}"
    value="${escape(value)}" ${limits}></label>`;
}

// -- Sheet sections --
export function renderIdentitySection(context, character) {
  const className =
    context.services.library.classes.get(character.classId)?.name || 'Custom / no class';
  return `<section class="sheet-identity-card" aria-label="Character information">
    ${
      character.portraitImage
        ? `<img class="sheet-identity-portrait" src="${escape(character.portraitImage)}" alt="${escape(character.name)} portrait">`
        : ''
    }
    <div class="sheet-identity-fields">
      <div class="sheet-identity-field"><span>Class:</span><output aria-label="Class">${escape(className)}</output></div>
      ${[
        ['Level', 'level', 'number', 'min="1" max="20" step="1" required'],
        ['Ancestry', 'ancestry', 'text', 'maxlength="160"'],
        ['Background', 'background', 'text', 'maxlength="160"'],
        ['Alignment', 'alignment', 'text', 'maxlength="160"'],
      ]
        .map(
          ([
            label,
            key,
            type,
            limits,
          ]) => `<label class="sheet-identity-field"><span>${label}:</span>
        <input type="${type}" aria-label="${label}" data-character-field="${key}" data-sheet-identity-value
          value="${escape(character[key])}" placeholder="Not set" title="Click to edit. Enter saves; Escape cancels." ${limits}>
      </label>`
        )
        .join('')}
    </div>
  </section>`;
}

export function renderCoreSection(context, character, stats, snapshot = null) {
  const traits = { ...FALL_TRAITS_DEFAULTS, ...character.fallTraits };
  const modifiers = { ...MOVEMENT_MODIFIER_DEFAULTS, ...character.movementModifiers };
  const activeFlight = (snapshot?.movementTraits ?? traits).flySpeed > 0;
  const movementFields = [
    ['Character', 'speed', character.speed],
    ['Flying', 'fallTraits.flySpeed', traits.flySpeed],
    ['Swimming', 'swimSpeed', character.swimSpeed],
    ['Climbing', 'climbSpeed', character.climbSpeed],
    ['Burrowing', 'burrowSpeed', character.burrowSpeed],
  ]
    .map(([label, path, value]) =>
      field(`${label} speed (feet)`, path, value, 'number', 'min="0" max="1000" step="1"')
    )
    .join('');
  return `
      ${
        character.npcStatBlock
          ? `<section class="sheet-card"><details data-sheet-disclosure="core-statblock">
        <summary>${escape(character.npcStatBlock.name)} statblock</summary>
        ${(stats.npcCombat?.casting?.warnings || []).map((warning) => `<p role="status">${escape(warning)}</p>`).join('')}
        ${character.npcStatBlock.description.map((text) => `<p>${escape(text)}</p>`).join('')}
      </details></section>`
          : ''
      }
      <section class="sheet-card sheet-class-selection" aria-label="Class selection">
        <details data-sheet-disclosure="core-class" open><summary><h4>Class</h4></summary>
        <label class="sheet-field">Class (single-class)<select aria-label="Character class" data-character-field="classId">
          <option value="" ${selected(character.classId === '')}>Custom / no class</option>
          ${context.services.catalog.classes.map((entry) => `<option value="${escape(entry.id)}" ${selected(entry.id === character.classId)}>${escape(entry.name)}</option>`).join('')}
        </select></label>
        </details></section>
      <div class="sheet-core-grid">
        <section class="sheet-card"><details data-sheet-disclosure="core-abilities" open>
          <summary><h4>Ability scores</h4></summary>
          ${ABILITIES.map(
            (ability) => `<div class="sheet-ability">
            ${field(`${title(ability)} score`, `abilities.${ability}`, character.abilities[ability], 'number', 'min="1" max="30" step="1"')}
            <button type="button" data-sheet-action="roll" data-roll-kind="ability" data-key="${ability}" aria-label="Roll ${title(ability)} check">${signed(stats.abilityModifiers[ability])}</button>
            ${stats.abilityScores[ability] !== character.abilities[ability] ? `<small>Effective ${stats.abilityScores[ability]} from equipment</small>` : ''}
          </div>`
          ).join('')}
        </details></section>
        <section class="sheet-card"><details data-sheet-disclosure="core-movement" open>
          <summary><h4>Movement</h4></summary>
          ${movementFields}
          <details data-sheet-disclosure="core-movement-modifiers">
            <summary>Movement feature adjustments</summary>
            <p class="sheet-muted">Explicit feature adjustments apply to existing speeds without changing their base values. Terrain immunity does not allow movement through walls.</p>
            ${field('Movement speed bonus (feet)', 'movementModifiers.speedBonusFeet', modifiers.speedBonusFeet, 'number', 'min="-1000" max="1000" step="1"')}
            ${field('Movement speed multiplier', 'movementModifiers.speedMultiplier', modifiers.speedMultiplier, 'number', 'min="0" max="10" step="0.05"')}
            ${[
              ['ignoreDifficultTerrain', 'Ignore all difficult terrain'],
              ['ignoreNonmagicalDifficultTerrain', 'Ignore nonmagical difficult terrain'],
            ]
              .map(
                ([key, label]) =>
                  `<label class="sheet-check-row"><input type="checkbox" data-character-field="movementModifiers.${key}" aria-label="${label}" ${checked(modifiers[key])}> ${label}</label>`
              )
              .join('')}
          </details>
          </details><details data-sheet-disclosure="core-targeting-tags" open>
          <summary><h4>Creature targeting tags</h4></summary>
          <div class="sheet-target-tags" data-sheet-key="targeting-tags" role="group" aria-label="Targeting tags">
            <label>Allegiance<select aria-label="Creature allegiance" data-targeting-tag="allegiance">
              ${TARGET_ALLEGIANCES.map((tag) => `<option value="${tag}" ${selected((context.token.allegiance || 'neutral') === tag)}>${title(tag)}</option>`).join('')}
            </select></label>
            <label>Creature type<select aria-label="Targeting creature type" data-targeting-tag="creatureType">
              ${TARGET_CREATURE_TYPES.map((type) => `<option value="${type}" ${selected((context.token.creatureType || 'humanoid') === type)}>${title(type)}</option>`).join('')}
            </select></label>
            <label>Size<select aria-label="Targeting creature size" data-targeting-tag="creatureSize">
              ${TARGET_CREATURE_SIZES.map((size) => `<option value="${size}" ${selected((context.token.creatureSize || 'medium') === size)}>${title(size)}</option>`).join('')}
            </select></label>
          </div>
          </details><details data-sheet-disclosure="core-conditions" open>
          <summary><h4>Conditions and falling</h4></summary>
          <div class="sheet-movement-conditions">
            ${MOVEMENT_CONDITIONS.map(
              (condition) => `<label><input type="checkbox"
              aria-label="${title(condition)} condition" data-character-condition="${condition}"
              ${checked((character.conditions || []).includes(condition))}> ${title(condition)}</label>`
            ).join('')}
          </div>
          ${field('Other fall damage reduction', 'fallTraits.fallDamageReduction', traits.fallDamageReduction, 'number', 'min="0" max="1000" step="1"')}
          ${activeFlight ? '<div class="sheet-check-row"><label><input type="checkbox" aria-label="Can hover" checked disabled> Can hover</label></div>' : ''}
          ${[
            ['featherFall', 'Feather Fall active'],
            ['proneImmune', 'Immune to Prone'],
          ]
            .map(
              ([
                key,
                label,
              ]) => `<div class="sheet-check-row"><label><input type="checkbox" data-character-field="fallTraits.${key}"
            aria-label="${label}" ${checked(traits[key])}> ${label}</label></div>`
            )
            .join('')}
          </details><details data-sheet-disclosure="core-targeting-profiles" open>
          <summary><h4>Targeting configuration</h4></summary>
          <label class="sheet-field">Action<select aria-label="Action targeting configuration">
            ${characterActionOptions(context.services.library, context.token, {}, snapshot)
              .filter(
                (action) =>
                  action.cost === 'attack' ||
                  ['weapon', 'spell', 'custom', 'ability'].includes(action.kind)
              )
              .map(
                (action) => `<option value="${escape(action.id)}">${escape(action.label)}</option>`
              )
              .join('')}
          </select></label>
          <button type="button" data-sheet-action="configure-targeting">Edit targeting profile</button>
          </details><details data-sheet-disclosure="core-saves" open>
          <summary><h4>Saving throws</h4></summary>
          ${ABILITIES.map(
            (ability) => `<div class="sheet-check-row">
            <label><input type="checkbox" aria-label="${title(ability)} save proficiency" data-character-field="saveOverrides.${ability}" ${checked(stats.saveProficiencies[ability])}>${title(ability)}</label>
            <button type="button" data-sheet-action="roll" data-roll-kind="save" data-key="${ability}" aria-label="Roll ${title(ability)} save">${signed(stats.saves[ability])}</button>
          </div>`
          ).join('')}
          </details><details data-sheet-disclosure="core-damage-immunities">
          <summary><h4>Damage immunities</h4></summary>
          <p>These damage types do not cause spell hit reactions. Imported NPC immunities are shown unless changed here.</p>
          <div class="sheet-movement-conditions">
            ${DAMAGE_TYPES.map(
              (type) => `<label><input type="checkbox" aria-label="Immune to ${type} damage"
              data-character-field="damageImmunityOverrides.${type}"
              ${checked(stats.damageImmunities?.includes(type))}> ${title(type)}</label>`
            ).join('')}
          </div>
          </details><details data-sheet-disclosure="core-adjustments" open>
          <summary><h4>Adjustments</h4></summary>
          ${field('AC adjustment', 'acBonus', character.acBonus, 'number', 'min="-30" max="30" step="1"')}
          ${field('Initiative adjustment', 'initiativeBonus', character.initiativeBonus, 'number', 'min="-30" max="30" step="1"')}
          <label><input type="checkbox" data-character-field="inspiration" ${checked(character.inspiration)}> Inspiration</label>
        </details></section>
        <section class="sheet-card"><details data-sheet-disclosure="core-skills" open>
          <summary><h4>Skills</h4></summary>
          ${SKILLS.map(
            ({ id, name }) => `<div class="sheet-check-row">
            <label>${name}<select aria-label="${name} proficiency" data-character-field="skills.${id}" data-number>
              ${[
                [0, 'None'],
                [1, 'Proficient'],
                [2, 'Expertise'],
              ]
                .map(
                  ([value, text]) =>
                    `<option value="${value}" ${selected((character.skills[id] || 0) === value)}>${text}</option>`
                )
                .join('')}
            </select></label>
            <button type="button" data-sheet-action="roll" data-roll-kind="skill" data-key="${id}" aria-label="Roll ${name}">${signed(stats.skills[id])}</button>
          </div>`
          ).join('')}
        </details></section>
      </div>`;
}

export function renderEquipmentSection(context, character, stats) {
  const { library } = context.services;
  const equippedWeapons = equippedWeaponItems(character, library.catalog);
  return `
      <details data-sheet-disclosure="inventory" open><summary><h4>Inventory</h4></summary>
      <div class="sheet-drop-zone" data-drop-kind="inventory" role="region" aria-label="Equipment drop area">
        <div class="sheet-drop-equip" data-drop-kind="equip">Drop to equip</div>
      </div>
      <p>${stats.carriedWeight.toFixed(2)} lb${stats.unknownWeightItems ? ` | Unknown weight: ${stats.unknownWeightItems}` : ''} |
        Attuned: ${character.equipment.filter((item) => item.attuned).length}/3</p>
      ${
        equippedWeapons.length
          ? `<label class="sheet-field">Weapon to draw
              <select aria-label="Weapon to draw" data-character-field="visualWeaponId">
                <option value="" ${selected(!character.visualWeaponId)}>Automatic (first equipped)</option>
                ${equippedWeapons
                  .map((item) => {
                    const entry = library.catalog.get(item.entryId);
                    return `<option value="${escape(item.id)}" ${weaponAppearanceForEntry(entry) ? '' : 'disabled'} ${selected(character.visualWeaponId === item.id)}>${escape(weaponChoiceLabel(entry))}</option>`;
                  })
                  .join('')}
              </select>
            </label><p>This is the default. With multiple weapons equipped, Draw weapon lets you choose for that draw. Equipping another weapon in the same slot puts the old one back in inventory.</p>`
          : ''
      }
      <div class="sheet-inventory">
        ${
          character.equipment
            .map((item) => {
              const entry = library.catalog.get(item.entryId);
              return `<article class="sheet-inventory-row" data-sheet-key="item:${item.id}">
            <div><strong>${escape(entry.name)}</strong><small>${escape(entry.automation === 'reference' ? 'Reference only' : entry.requiresAttunement ? 'Attunement required' : '')}</small></div>
            <label>Qty <input type="number" min="1" max="9999" step="1" aria-label="Quantity of ${escape(entry.name)}" data-item-action="quantity" data-item-id="${item.id}" value="${item.quantity}"></label>
            <label><input type="checkbox" aria-label="Equip ${escape(entry.name)}" data-item-action="equip" data-item-id="${item.id}" ${checked(item.equipped)}> Equip</label>
            ${entry.requiresAttunement ? `<label><input type="checkbox" aria-label="Attune ${escape(entry.name)}" data-item-action="attune" data-item-id="${item.id}" ${checked(item.attuned)}> Attune</label>` : ''}
            ${
              entry.weapon
                ? `<label>Proficiency <select aria-label="Proficiency for ${escape(entry.name)}" data-item-action="proficiency" data-item-id="${item.id}">
              <option value="auto" ${selected(item.proficiencyOverride == null)}>Class rules</option>
              <option value="yes" ${selected(item.proficiencyOverride === true)}>Proficient</option>
              <option value="no" ${selected(item.proficiencyOverride === false)}>Not proficient</option>
            </select></label>`
                : ''
            }
            <button type="button" data-sheet-action="details" data-entry-id="${escape(entry.id)}">Details</button>
            <button type="button" data-sheet-action="remove" data-instance-id="${item.id}" aria-label="Remove ${escape(entry.name)}">Remove</button>
          </article>`;
            })
            .join('') || '<p>No equipment.</p>'
        }
      </div>
      </details>
      <section class="sheet-card"><details data-sheet-disclosure="equipped-attacks" open>
      <summary><h4>Equipped attacks</h4></summary>
        ${
          stats.attacks
            .filter((attack) => !attack.npc)
            .map(
              (attack) => `<div class="sheet-attack-row">
          <strong>${escape(attack.name)}</strong>
          <span>${attack.npc ? 'Printed statblock values' : `${title(attack.ability)}${attack.proficient ? ' + proficiency' : ' (not proficient)'}`}</span>
          <button type="button" data-sheet-action="roll" data-roll-kind="attack" data-key="${attack.itemId}" aria-label="Attack with ${escape(attack.name)}">Attack ${signed(attack.attackBonus)}</button>
          <button type="button" data-sheet-action="roll" data-roll-kind="damage" data-key="${attack.itemId}">${escape(attack.damage)} ${escape(attack.damageType)}</button>
          ${attack.versatileDamage ? `<button type="button" data-sheet-action="roll" data-roll-kind="versatile" data-key="${attack.itemId}">Two-handed ${escape(attack.versatileDamage)}</button>` : ''}
        </div>`
            )
            .join('') || '<p>No equipped weapons.</p>'
        }
      </details></section>`;
}

export function renderSpellsSection(context, character, stats, snapshot = null) {
  const library = context.services.library;
  const prepared = character.spells.filter(
    (spell) => spell.prepared && library.catalog.get(spell.entryId).level > 0
  ).length;
  const maximum = stats.castingAbility
    ? Math.max(
        1,
        (character.classId === 'paladin' ? Math.floor(character.level / 2) : character.level) +
          stats.abilityModifiers[stats.castingAbility]
      )
    : 0;
  return `
      <details data-sheet-disclosure="spellcasting" open>
      <summary><h4>Spellcasting</h4></summary>
      <label class="sheet-field">Spellcasting ability<select aria-label="Spellcasting ability" data-character-field="castingAbility">
        <option value="auto" ${selected(character.castingAbility === 'auto')}>${character.npcStatBlock ? 'From statblock / class' : 'From class'}</option>
        <option value="" ${selected(character.castingAbility === '')}>None</option>
        ${ABILITIES.map((ability) => `<option value="${ability}" ${selected(character.castingAbility === ability)}>${title(ability)}</option>`).join('')}
      </select></label>
      <div class="sheet-summary">
        ${context._stat('Spell attack bonus', stats.spellAttack == null ? '-' : signed(stats.spellAttack), 'Spell attack')}
        ${context._stat('Spell save DC', stats.spellSaveDC ?? '-', 'Save DC')}
      </div>
      ${stats.preparesSpells ? `<p>Prepared: ${prepared} | Suggested: ${maximum}</p>` : ''}
      <details data-sheet-disclosure="spell-slots" open><summary><h4>Spell slots</h4></summary>
      <div class="sheet-slots">${
        stats.spellSlots
          .filter((slot) => slot.max > 0)
          .map(
            (slot) =>
              `<label>Level ${slot.level}: ${slot.remaining}/${slot.max} left
          <input type="number" min="0" max="${slot.max}" step="1" aria-label="Used level ${slot.level} spell slots" data-used-slot="${slot.level}" value="${slot.used}"> used
        </label>`
          )
          .join('') || '<p>No spell slots.</p>'
      }</div></details>
      ${
        character.concentration
          ? `<p class="sheet-concentration">Concentrating on ${escape(library.catalog.get(character.spells.find((spell) => spell.id === character.concentration).entryId).name)}
        <button type="button" data-sheet-action="end-concentration">End concentration</button></p>`
          : ''
      }
      </details>
      <details data-sheet-disclosure="spellbook" open><summary><h4>Spellbook</h4></summary>
      <div class="sheet-drop-zone" data-drop-kind="spells" role="region" aria-label="Spellbook drop area">Drop spells</div>
      <div class="sheet-spell-list">
        ${
          character.spells
            .map((owned) => {
              const entry = library.catalog.get(owned.entryId);
              const npcSpell = stats.npcCombat?.casting?.spells.find(
                (spell) => spell.entryId === entry.id
              );
              const innate = npcSpell && !npcSpell.usesSlot;
              const available =
                entry.level === 0 || innate
                  ? [entry.level]
                  : stats.spellSlots
                      .filter((slot) => slot.level >= entry.level && slot.max > 0)
                      .map((slot) => slot.level);
              const level = available.includes(context.slotLevels.get(owned.id))
                ? context.slotLevels.get(owned.id)
                : (available[0] ?? entry.level);
              context.slotLevels.set(owned.id, level);
              const spell = library.spell(
                snapshot?.character ?? character,
                owned.id,
                level,
                snapshot?.stats ?? stats
              );
              const canCast =
                !!stats.castingAbility &&
                (entry.level === 0 ||
                  innate ||
                  ((!stats.preparesSpells || owned.prepared) &&
                    available.some(
                      (slotLevel) => stats.spellSlots[slotLevel - 1]?.remaining > 0
                    ))) &&
                (!npcSpell?.resourceId ||
                  library.rest
                    .status(character, { stats, actions: snapshot?.actions })
                    .resources.some(
                      (resource) => resource.id === npcSpell.resourceId && resource.remaining > 0
                    ));
              return `<article class="sheet-spell-row" data-sheet-key="spell:${owned.id}">
            <details data-sheet-disclosure="spell:${escape(owned.id)}" open><summary>
            <h5>${escape(entry.name)} <small>${entry.level ? `Level ${entry.level}` : 'Cantrip'} / ${escape(entry.school)}</small></h5></summary>
            <p>${escape(entry.castingTime)} / ${escape(entry.range)} / ${escape(entry.duration)}${entry.concentration ? ' / concentration' : ''}</p>
            ${npcSpell?.qualifier ? `<small>Statblock restriction: ${escape(npcSpell.qualifier)}</small>` : ''}
            ${entry.level > 0 && stats.preparesSpells ? `<label><input type="checkbox" data-spell-id="${owned.id}" data-spell-action="prepare" aria-label="Prepare ${escape(entry.name)}" ${checked(owned.prepared)}> Prepared</label>` : ''}
            <button type="button" data-sheet-action="cast" data-instance-id="${owned.id}" ${canCast ? '' : 'disabled'} title="${canCast ? 'Confirm targeting, pay the declared slot or use-pool cost and track concentration; apply mechanical effects manually' : 'Check casting ability, preparation, slots, use pools and viable targets'}">Cast${entry.level && !innate ? ' / use slot' : innate ? ' / no spell slot' : ''}</button>
            ${spell.attackBonus != null ? `<button type="button" data-sheet-action="roll" data-roll-kind="spell-attack" data-key="${owned.id}" title="Roll only: does not cast, spend a slot or use another action. Use Cast first.">Roll-only attack ${signed(spell.attackBonus)}</button>` : ''}
            ${spell.saveDC != null ? `<span>${title(spell.saveAbility)} save DC ${spell.saveDC}</span>` : ''}
            ${spell.damage.map((part, index) => (part.notation ? `<button type="button" data-sheet-action="roll" data-roll-kind="spell-damage" data-key="${owned.id}" data-part="${index}">${escape(part.notation)} ${escape(part.type)}</button>` : '')).join('')}
            ${spell.healing ? `<button type="button" data-sheet-action="roll" data-roll-kind="healing" data-key="${owned.id}">Heal ${escape(spell.healing)}</button>` : ''}
            <button type="button" data-sheet-action="details" data-entry-id="${escape(entry.id)}">Details</button>
            <button type="button" data-sheet-action="remove" data-instance-id="${owned.id}" aria-label="Remove ${escape(entry.name)}">Remove</button>
          </details></article>`;
            })
            .join('') || '<p>No spells.</p>'
        }
      </div></details>`;
}
