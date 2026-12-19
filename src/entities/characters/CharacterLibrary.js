import CharacterRest, { REST_STORAGE_PREFIX } from './CharacterRest.js';
import CharacterActions from './CharacterActions.js';
import CharacterPlayLayout from './CharacterPlayLayout.js';
import { rulesFor } from '../../rules/rulesets.js';
import { validateMovementEffects } from '../../rules/falling.js';
import { movementSpeeds, validateMovementModifiers } from '../../rules/flight.js';
import { FALL_TRAITS_DEFAULTS } from '../../config/TokenMovementConfig.js';
import { DAMAGE_TYPES, isSpellProjectileDamage } from '../../config/CombatProjectileCatalog.js';
import {
  CHARACTER_BACKUP_LIMIT,
  CHARACTER_IMAGE_FIELDS,
} from '../../config/characters/CharacterImages.js';
import { validateCharacterImage } from './characterImages.js';
import { getCharacterDefinition } from '../../config/CharacterCatalog.js';
import { weaponCarrySlot } from '../../config/WeaponVisualCatalog.js';
import { copyNpc, nextNpcCopyName, validateNpcCopyGroup } from './NpcCopies.js';
import { npcCombat } from './NpcCombat.js';
import { commitStorageChanges } from './storageChanges.js';
import {
  applyNpcStatBlock,
  npcAbilityModifier,
  npcProficiencyBonus,
  npcProficiencyRank,
  validateNpcStatBlock,
} from './NpcStatBlock.js';

const STORAGE_PREFIX = 'taverntable.character.v1.';
export const ABILITIES = [
  'strength',
  'dexterity',
  'constitution',
  'intelligence',
  'wisdom',
  'charisma',
];
export const SKILLS = [
  ['acrobatics', 'Acrobatics', 'dexterity'],
  ['animal-handling', 'Animal Handling', 'wisdom'],
  ['arcana', 'Arcana', 'intelligence'],
  ['athletics', 'Athletics', 'strength'],
  ['deception', 'Deception', 'charisma'],
  ['history', 'History', 'intelligence'],
  ['insight', 'Insight', 'wisdom'],
  ['intimidation', 'Intimidation', 'charisma'],
  ['investigation', 'Investigation', 'intelligence'],
  ['medicine', 'Medicine', 'wisdom'],
  ['nature', 'Nature', 'intelligence'],
  ['perception', 'Perception', 'wisdom'],
  ['performance', 'Performance', 'charisma'],
  ['persuasion', 'Persuasion', 'charisma'],
  ['religion', 'Religion', 'intelligence'],
  ['sleight-of-hand', 'Sleight of Hand', 'dexterity'],
  ['stealth', 'Stealth', 'dexterity'],
  ['survival', 'Survival', 'wisdom'],
].map(([id, name, ability]) => ({ id, name, ability }));

export class CharacterLibrary {
  constructor({ catalog, classes = [], storage, ruleset, enabledEntryIds }) {
    Object.defineProperty(this, 'rules', { value: rulesFor(ruleset) });
    Object.defineProperty(this, 'ruleset', { value: ruleset, enumerable: true });
    if (
      !storage ||
      ['getItem', 'setItem', 'removeItem', 'key'].some(
        (method) => typeof storage[method] !== 'function'
      )
    ) {
      throw new Error('An explicit character storage adapter is required');
    }
    this.catalog = new Map(catalog.map((entry) => [entry.id, entry]));
    this.classes = new Map(classes.map((entry) => [entry.id, entry]));
    this.enabledEntryIds = new Set(enabledEntryIds ?? catalog.map((entry) => entry.id));
    this.storage = storage;
    this.rest = new CharacterRest(this, STORAGE_PREFIX);
    this.actions = new CharacterActions(this, STORAGE_PREFIX);
    this.layouts = new CharacterPlayLayout(this);
  }

  list() {
    const characters = [];
    for (let index = 0; index < this.storage.length; index++) {
      const key = this.storage.key(index);
      if (!key?.startsWith(STORAGE_PREFIX)) continue;
      const character = this.get(key.slice(STORAGE_PREFIX.length));
      characters.push({
        id: character.id,
        name: character.name,
        classId: character.classId,
        level: character.level,
        characterKind: character.characterKind ?? 'pc',
        tokenAppearance: character.tokenAppearance ?? '',
        disposition: character.disposition ?? 'neutral',
      });
    }
    return characters.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  }

  listVersion() {
    const keys = [];
    for (let index = 0; index < this.storage.length; index++) {
      const key = this.storage.key(index);
      if (key?.startsWith(STORAGE_PREFIX)) keys.push(key);
    }
    return keys.sort().join('\n');
  }

  export(id) {
    return JSON.stringify(
      {
        format: 'taverntable-character',
        version: 4,
        character: this.get(id),
        rest: this.rest.snapshot(id),
        actions: this.actions.snapshot(id),
        layout: this.layouts.snapshot(id),
      },
      null,
      2
    );
  }

  import(text) {
    if (typeof text !== 'string' || text.length > CHARACTER_BACKUP_LIMIT) {
      throw new Error('Choose a TavernTable character JSON backup smaller than 4 MB');
    }
    const data = JSON.parse(text);
    if (
      data?.format !== 'taverntable-character' ||
      data.version !== 4 ||
      !data.character ||
      !data.rest ||
      !data.actions ||
      !data.layout
    ) {
      throw new Error('Unsupported character backup format');
    }
    const character = { ...data.character, id: globalThis.crypto.randomUUID() };
    validateNpcCopyGroup(character);
    delete character.duplicateGroup;
    this._validate(character);
    this._reconcileCarrySlots(character);
    this.rest.restore(character, data.rest, data.character.id, data.actions, data.layout);
    return character.id;
  }

  delete(id) {
    this.rest.remove(id);
  }

  copyNpc(id) {
    return copyNpc(this, id);
  }

  nextNpcCopyName(id) {
    return nextNpcCopyName(this, id);
  }

  create(
    name,
    {
      fallTraits,
      conditions,
      characterKind = 'pc',
      tokenAppearance = '',
      disposition = 'neutral',
    } = {}
  ) {
    const character = this._newCharacter(name);
    Object.assign(character, { characterKind, tokenAppearance, disposition });
    if (characterKind === 'npc') character.classId = '';
    if (fallTraits !== undefined) character.fallTraits = fallTraits;
    if (conditions !== undefined) character.conditions = conditions;
    this._save(character);
    return character.id;
  }

  replace(id, name) {
    this.get(id);
    const character = this._newCharacter(name);
    this._validate(character);
    this.rest.remove(id, [[`${STORAGE_PREFIX}${character.id}`, JSON.stringify(character)]]);
    return character.id;
  }

  _newCharacter(name) {
    if (typeof name !== 'string' || !name.trim()) throw new Error('A character needs a name');
    return {
      version: 1,
      id: globalThis.crypto.randomUUID(),
      name: name.trim(),
      classId: this.classes.has('fighter') ? 'fighter' : '',
      level: 1,
      ancestry: '',
      background: '',
      alignment: '',
      experience: 0,
      abilities: Object.fromEntries(ABILITIES.map((ability) => [ability, 10])),
      hp: { max: 10, current: 10, temp: 0 },
      speed: 30,
      swimSpeed: 0,
      climbSpeed: 0,
      burrowSpeed: 0,
      conditions: [],
      fallTraits: { ...FALL_TRAITS_DEFAULTS },
      initiativeBonus: 0,
      acBonus: 0,
      inspiration: false,
      skills: {},
      saveOverrides: {},
      castingAbility: 'auto',
      slotsUsed: Array(9).fill(0),
      slotOverrides: {},
      concentration: '',
      spells: [],
      notes: '',
      equipment: [],
      visualWeaponId: '',
    };
  }

  get(id) {
    const raw = this.storage.getItem(`${STORAGE_PREFIX}${id}`);
    if (raw === null) throw new Error('The saved character was not found');
    let character;
    try {
      character = JSON.parse(raw);
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      throw new Error('The saved character contains invalid JSON', { cause: error });
    }
    if (character?.id !== id) {
      throw new Error('The saved character has an unsupported or invalid format');
    }
    this._validate(character);
    this._reconcileCarrySlots(character);
    return character;
  }

  edit(id, updates) {
    const character = this.get(id);
    const fields = [
      'name',
      'classId',
      'level',
      'ancestry',
      'background',
      'alignment',
      'experience',
      'abilities',
      'hp',
      'speed',
      'swimSpeed',
      'climbSpeed',
      'burrowSpeed',
      'movementModifiers',
      'conditions',
      'fallTraits',
      'initiativeBonus',
      'acBonus',
      'inspiration',
      'skills',
      'saveOverrides',
      'damageImmunityOverrides',
      'castingAbility',
      'slotsUsed',
      'slotOverrides',
      'notes',
      'visualWeaponId',
      'characterKind',
      'tokenAppearance',
      'disposition',
      'npcStatBlock',
      ...CHARACTER_IMAGE_FIELDS,
    ];
    const merged = [
      'abilities',
      'hp',
      'skills',
      'saveOverrides',
      'damageImmunityOverrides',
      'slotOverrides',
      'fallTraits',
      'movementModifiers',
    ];
    for (const [field, value] of Object.entries(updates)) {
      if (!fields.includes(field))
        throw new Error(`Unknown or read-only character field: ${field}`);
      if (merged.includes(field)) {
        if (!value || typeof value !== 'object' || Array.isArray(value)) {
          throw new Error(`Invalid character field: ${field}`);
        }
        character[field] = { ...character[field], ...value };
      } else {
        character[field] = value;
      }
    }
    this._save(character);
  }

  adjustHitPoints(id, kind, amount) {
    if (!['damage', 'heal'].includes(kind)) throw new Error('Choose Damage or Heal');
    if (!Number.isInteger(amount) || amount < 0 || amount > 1000000) {
      throw new RangeError('HP amount must be a whole number from 0 to 1000000');
    }
    const character = this.get(id);
    if (kind === 'damage') {
      this._damage(character, amount);
    } else {
      character.hp.current = Math.min(character.hp.max, character.hp.current + amount);
    }
    this._save(character);
    return character.hp;
  }

  applyFall(id, fall) {
    const character = this.get(id);
    if (
      !fall ||
      typeof fall.id !== 'string' ||
      !/^[a-zA-Z0-9][a-zA-Z0-9:._-]{0,299}$/.test(fall.id) ||
      typeof fall.featherFall !== 'boolean'
    ) {
      throw new Error('A fall needs a valid, unique result and explicit spell state');
    }
    if (character.lastFall?.id === fall.id) {
      return { ...character.lastFall, hp: { ...character.hp } };
    }
    const result = this.rules.resolveFall(fall);
    this._damage(character, result.damage);
    if (result.prone && !(character.conditions || []).includes('prone')) {
      character.conditions = [...(character.conditions || []), 'prone'];
    }
    if (fall.featherFall) {
      character.fallTraits = { ...character.fallTraits, featherFall: false };
    }
    character.lastFall = {
      id: fall.id,
      ...result,
      featherFall: fall.featherFall,
      avoidDamage: fall.avoidDamage,
    };
    this._save(character);
    return { ...character.lastFall, hp: { ...character.hp } };
  }

  _damage(character, amount) {
    const absorbed = Math.min(character.hp.temp, amount);
    character.hp.temp -= absorbed;
    character.hp.current = Math.max(0, character.hp.current - (amount - absorbed));
  }

  add(id, entryId, { equip = false, replaceNpc = false } = {}) {
    if (typeof equip !== 'boolean') throw new Error('Invalid Add and equip option');
    const character = this.get(id);
    const entry = this.catalog.get(entryId);
    if (!entry) throw new Error('Unknown compendium entry');
    if (!this.enabledEntryIds.has(entryId)) {
      throw new Error('Enable this source pack before adding new content');
    }
    if (entry.kind === 'monster') {
      if (character.characterKind !== 'npc')
        throw new Error('Statblocks can only be applied to NPCs');
      if (!replaceNpc) throw new Error('Confirm replacing NPC stats and HP');
      applyNpcStatBlock(character, entry, this.ruleset);
      const combat = npcCombat(
        character,
        new Map([...this.catalog].filter(([key]) => this.enabledEntryIds.has(key)))
      );
      const declaredSpells = new Set((combat.casting?.spells || []).map((spell) => spell.entryId));
      character.spells = character.spells.filter(
        (spell) => !spell.npcGranted || declaredSpells.has(spell.entryId)
      );
      if (
        character.concentration &&
        !character.spells.some((spell) => spell.id === character.concentration)
      )
        character.concentration = '';
      for (const spell of combat.casting?.spells || []) {
        const owned = character.spells.find((entry) => entry.entryId === spell.entryId);
        if (owned) owned.prepared = true;
        else
          character.spells.push({
            id: globalThis.crypto.randomUUID(),
            entryId: spell.entryId,
            prepared: true,
            npcGranted: true,
          });
      }
      character.slotsUsed.fill(0);
      const fields = entry.statBlock.fields;
      const proficiency = npcProficiencyBonus(fields);
      character.saveOverrides = Object.fromEntries(
        ABILITIES.map((ability) => [
          ability,
          fields[`saving_throw_${ability}`] != null &&
            npcProficiencyRank(fields, ability, fields[`saving_throw_${ability}`], proficiency) > 0,
        ])
      );
      character.skills = Object.fromEntries(
        SKILLS.map(({ id: skill, ability }) => [
          skill,
          fields[`skill_bonus_${skill.replace(/-/g, '_')}`] == null
            ? 0
            : npcProficiencyRank(
                fields,
                ability,
                fields[`skill_bonus_${skill.replace(/-/g, '_')}`],
                proficiency
              ),
        ])
      );
      this._validate(character);
      const rest = this.rest.snapshot(id);
      rest.resources = Object.fromEntries(
        Object.entries(rest.resources).filter(([key]) => !key.startsWith('npc:'))
      );
      commitStorageChanges(this.storage, [
        [`${STORAGE_PREFIX}${id}`, JSON.stringify(character)],
        [`${REST_STORAGE_PREFIX}${id}`, JSON.stringify(rest)],
      ]);
      return entry.id;
    }
    if (entry.kind === 'spell') {
      const existing = character.spells.find((spell) => spell.entryId === entryId);
      if (existing) return existing.id;
      const spell = {
        id: globalThis.crypto.randomUUID(),
        entryId,
        prepared: entry.level === 0 || !this._preparesSpells(character),
      };
      character.spells.push(spell);
      this._save(character);
      return spell.id;
    }
    if (entry.kind !== 'item') throw new Error('Unsupported compendium entry');
    const item = {
      id: globalThis.crypto.randomUUID(),
      entryId,
      quantity: 1,
      equipped: false,
      attuned: false,
    };
    character.equipment.push(item);
    if (equip) this._equip(character, item.id, true);
    this._save(character);
    return item.id;
  }

  setSlotUsed(id, level, used) {
    if (!Number.isInteger(level) || level < 1 || level > 9)
      throw new Error('Choose a spell-slot level from 1 to 9');
    const character = this.get(id);
    character.slotsUsed[level - 1] = used;
    this._save(character);
  }

  prepare(id, spellId, prepared) {
    const character = this.get(id);
    const spell = character.spells.find((entry) => entry.id === spellId);
    if (!spell || typeof prepared !== 'boolean') throw new Error('Invalid prepared spell change');
    spell.prepared = prepared;
    this._save(character);
  }

  spell(idOrCharacter, spellId, slotLevel, derivedStats = null) {
    const character = typeof idOrCharacter === 'string' ? this.get(idOrCharacter) : idOrCharacter;
    if (typeof idOrCharacter !== 'string' && !derivedStats) this._validate(character);
    const owned = character.spells.find((entry) => entry.id === spellId);
    if (!owned) throw new Error('The character does not know this spell');
    const entry = this.catalog.get(owned.entryId);
    const level = slotLevel ?? entry.level;
    if (
      !Number.isInteger(level) ||
      level < entry.level ||
      level > 9 ||
      (entry.level === 0 && level !== 0)
    ) {
      throw new RangeError('Choose a valid spell slot level');
    }
    const stats = derivedStats || this.stats(character);
    const casterLevel = stats.spellcastingLevel ?? character.level;
    const atLevel = (table, target) => {
      if (!table) return null;
      const keys = Object.keys(table)
        .map(Number)
        .filter((key) => key <= target)
        .sort((a, b) => b - a);
      return keys.length ? table[keys[0]] : null;
    };
    const notation = (value) => {
      if (!value) return null;
      if (/\bMOD\b/.test(value) && !stats.castingAbility) return null;
      return value
        .replace(/\bMOD\b/g, String(stats.abilityModifiers[stats.castingAbility]))
        .replace(/\s+/g, '')
        .replace(/\+-/g, '-');
    };
    const manualRolls =
      (entry.manualRollFromSlotLevel !== undefined && level >= entry.manualRollFromSlotLevel) ||
      (entry.manualRollFromCharacterLevel !== undefined &&
        casterLevel >= entry.manualRollFromCharacterLevel);
    const damage = manualRolls
      ? []
      : entry.damage.map((part) => ({
          notation: notation(
            atLevel(part.damage_at_slot_level, level) ||
              atLevel(part.damage_at_character_level, casterLevel)
          ),
          type: part.damage_type?.name || 'Damage',
        }));
    return {
      entry,
      slotLevel: level,
      attackBonus: entry.attackType ? stats.spellAttack : null,
      saveDC: entry.saveAbility ? stats.spellSaveDC : null,
      saveAbility: entry.saveAbility,
      damage,
      healing: manualRolls ? null : notation(atLevel(entry.healing, level)),
      manualRolls,
      prepared: owned.prepared,
    };
  }

  cast(id, spellId, slotLevel) {
    const character = this.get(id);
    const owned = character.spells.find((entry) => entry.id === spellId);
    const npcSpell = npcCombat(character, this.catalog).casting?.spells.find(
      (entry) => entry.entryId === owned?.entryId
    );
    if (npcSpell?.resourceId) {
      const casting = this.spell(character, spellId, slotLevel);
      this.actions.consume(id, {
        spellId,
        slotLevel,
        resourceId: npcSpell.resourceId,
        resourceCost: 1,
      });
      return casting;
    }
    const casting = this._applyCast(character, spellId, slotLevel);
    this._save(character);
    return casting;
  }

  _applyCast(character, spellId, slotLevel) {
    const stats = this.stats(character);
    const casting = this.spell(character, spellId, slotLevel, stats);
    const npcSpell = npcCombat(character, this.catalog).casting?.spells.find(
      (entry) => entry.entryId === casting.entry.id
    );
    if (!stats.castingAbility) throw new Error('Choose a spellcasting ability before casting');
    if (npcSpell && !npcSpell.usesSlot && casting.slotLevel !== casting.entry.level)
      throw new Error('This innate spell cannot use an undeclared casting level');
    if (casting.entry.level > 0 && (!npcSpell || npcSpell.usesSlot)) {
      if (this._preparesSpells(character) && !casting.prepared) {
        throw new Error('Prepare this spell before casting it');
      }
      const slot = this._slots(character)[casting.slotLevel - 1];
      if (!slot || slot.remaining < 1) throw new Error('No spell slot remains at that level');
      character.slotsUsed[casting.slotLevel - 1]++;
    }
    if (casting.entry.concentration) character.concentration = spellId;
    return casting;
  }

  longRest(id) {
    return this.rest.longRest(id);
  }

  endConcentration(id) {
    const character = this.get(id);
    character.concentration = '';
    this._save(character);
  }

  equip(id, itemId, equipped) {
    const character = this.get(id);
    this._equip(character, itemId, equipped);
    this._save(character);
  }

  _equip(character, itemId, equipped) {
    const item = character.equipment.find((entry) => entry.id === itemId);
    if (!item || typeof equipped !== 'boolean') throw new Error('Invalid equipment change');
    const entry = this.catalog.get(item.entryId);
    const slot = weaponCarrySlot(entry);
    if (equipped && (slot || ['armor', 'shield'].includes(entry.equipmentType))) {
      for (const other of character.equipment) {
        if (other === item || !other.equipped) continue;
        const previous = this.catalog.get(other.entryId);
        if (
          slot ? weaponCarrySlot(previous) !== slot : previous.equipmentType !== entry.equipmentType
        )
          continue;
        other.equipped = false;
        if (character.visualWeaponId === other.id) character.visualWeaponId = item.id;
      }
    }
    item.equipped = equipped;
    if (!equipped && character.visualWeaponId === item.id) character.visualWeaponId = '';
  }

  _reconcileCarrySlots(character) {
    const occupants = new Map();
    for (const item of character.equipment) {
      if (!item.equipped) continue;
      const slot = weaponCarrySlot(this.catalog.get(item.entryId));
      if (!slot) continue;
      const previous = occupants.get(slot);
      if (!previous) occupants.set(slot, item);
      else if (item.id === character.visualWeaponId) {
        previous.equipped = false;
        occupants.set(slot, item);
      } else item.equipped = false;
    }
  }

  attune(id, itemId, attuned) {
    const character = this.get(id);
    const item = character.equipment.find((entry) => entry.id === itemId);
    if (
      !item ||
      typeof attuned !== 'boolean' ||
      !this.catalog.get(item.entryId)?.requiresAttunement
    ) {
      throw new Error('This item cannot be attuned');
    }
    if (
      attuned &&
      !item.attuned &&
      character.equipment.filter((entry) => entry.attuned).length >= 3
    ) {
      throw new Error('A character can attune to at most three items');
    }
    item.attuned = attuned;
    this._save(character);
  }

  setItem(id, itemId, updates) {
    const character = this.get(id);
    const item = character.equipment.find((entry) => entry.id === itemId);
    if (
      !item ||
      Object.keys(updates).some((field) => !['quantity', 'proficiencyOverride'].includes(field))
    ) {
      throw new Error('Invalid inventory change');
    }
    Object.assign(item, updates);
    this._save(character);
  }

  remove(id, instanceId) {
    const character = this.get(id);
    if (![...character.equipment, ...character.spells].some((entry) => entry.id === instanceId)) {
      throw new Error('The character does not own this entry');
    }
    character.equipment = character.equipment.filter((entry) => entry.id !== instanceId);
    character.spells = character.spells.filter((entry) => entry.id !== instanceId);
    if (character.visualWeaponId === instanceId) character.visualWeaponId = '';
    if (character.concentration === instanceId) character.concentration = '';
    this._save(character);
  }

  stats(idOrCharacter) {
    const character = typeof idOrCharacter === 'string' ? this.get(idOrCharacter) : idOrCharacter;
    if (typeof idOrCharacter !== 'string') this._validate(character);
    const active = new Map(
      character.equipment
        .filter(
          (item) =>
            item.equipped && (!this.catalog.get(item.entryId).requiresAttunement || item.attuned)
        )
        .map((item) => [item.entryId, this.catalog.get(item.entryId)])
    );
    const abilityScores = { ...character.abilities };
    for (const entry of active.values()) {
      for (const [ability, minimum] of Object.entries(entry.effects?.abilityMinimum || {})) {
        abilityScores[ability] = Math.max(abilityScores[ability], minimum);
      }
    }
    const abilityModifiers = Object.fromEntries(
      ABILITIES.map((ability) => [ability, Math.floor((abilityScores[ability] - 10) / 2)])
    );
    const dexterity = abilityModifiers.dexterity;
    const classData = this.classes.get(character.classId);
    const npc = character.npcStatBlock?.statBlock.fields;
    const proficiencyBonus = npc
      ? npcProficiencyBonus(npc)
      : 2 + Math.floor((character.level - 1) / 4);
    const armorItem = character.equipment.find(
      (item) => item.equipped && this.catalog.get(item.entryId)?.equipmentType === 'armor'
    );
    const armor = armorItem ? this.catalog.get(armorItem.entryId).armor : null;
    const armorDexterity = armor?.dexterity
      ? Math.min(dexterity, armor.maxDexterity ?? Infinity)
      : 0;
    const shield = character.equipment.find(
      (item) => item.equipped && this.catalog.get(item.entryId)?.equipmentType === 'shield'
    );
    let bonus = 0;
    let saveBonus = 0;
    for (const entry of active.values()) {
      if (entry.effects?.unarmoredOnly && (armor || shield)) continue;
      bonus += entry.effects?.ac || 0;
      saveBonus += entry.effects?.saves || 0;
    }
    const armorClassBreakdown = {
      source: armor ? 'armor' : npc ? 'statblock' : 'unarmored',
      base: armor ? armor.base : (npc?.armor_class ?? 10),
      dexterity: armor ? armorDexterity : npc ? 0 : dexterity,
      shield: shield ? this.catalog.get(shield.entryId).armor.base : 0,
      equipment: bonus,
      adjustment: character.acBonus,
    };
    const saveProficiencies = Object.fromEntries(
      ABILITIES.map((ability) => [
        ability,
        character.saveOverrides[ability] ?? !!classData?.saves.includes(ability),
      ])
    );
    const saves = Object.fromEntries(
      ABILITIES.map((ability) => [
        ability,
        npc?.[`saving_throw_${ability}`] != null
          ? npc[`saving_throw_${ability}`] +
            abilityModifiers[ability] -
            npcAbilityModifier(npc, ability) +
            ((saveProficiencies[ability] ? 1 : 0) -
              (npcProficiencyRank(npc, ability, npc[`saving_throw_${ability}`], proficiencyBonus) >
              0
                ? 1
                : 0)) *
              proficiencyBonus +
            saveBonus
          : abilityModifiers[ability] +
            (saveProficiencies[ability] ? proficiencyBonus : 0) +
            saveBonus,
      ])
    );
    const skills = Object.fromEntries(
      SKILLS.map(({ id: skill, ability }) => [
        skill,
        npc?.[`skill_bonus_${skill.replace(/-/g, '_')}`] != null
          ? npc[`skill_bonus_${skill.replace(/-/g, '_')}`] +
            abilityModifiers[ability] -
            npcAbilityModifier(npc, ability) +
            ((character.skills[skill] || 0) -
              npcProficiencyRank(
                npc,
                ability,
                npc[`skill_bonus_${skill.replace(/-/g, '_')}`],
                proficiencyBonus
              )) *
              proficiencyBonus
          : abilityModifiers[ability] + (character.skills[skill] || 0) * proficiencyBonus,
      ])
    );
    const npcData = npcCombat(character, this.catalog);
    const castingAbility =
      character.castingAbility === 'auto'
        ? npcData.casting?.ability || classData?.castingAbility || ''
        : character.castingAbility;
    const attacks = character.equipment
      .filter((item) => item.equipped && this.catalog.get(item.entryId).weapon)
      .map((item) => {
        const entry = this.catalog.get(item.entryId);
        const weapon = entry.weapon;
        const ability =
          weapon.range === 'ranged' ||
          (weapon.properties.includes('finesse') &&
            abilityModifiers.dexterity > abilityModifiers.strength)
            ? 'dexterity'
            : 'strength';
        const proficient =
          typeof item.proficiencyOverride === 'boolean'
            ? item.proficiencyOverride
            : !!classData?.proficiencies.some(
                (proficiency) =>
                  proficiency === `${weapon.category}-weapons` || proficiency === weapon.proficiency
              );
        const modifier = abilityModifiers[ability] + (entry.bonus || 0);
        const expression = (dice) =>
          `${dice}${modifier ? `${modifier > 0 ? '+' : ''}${modifier}` : ''}`;
        return {
          itemId: item.id,
          entryId: entry.id,
          name: entry.name,
          ability,
          proficient,
          attackBonus: modifier + (proficient ? proficiencyBonus : 0),
          damage: expression(weapon.damage),
          versatileDamage: weapon.versatile ? expression(weapon.versatile) : '',
          damageType: weapon.damageType,
          properties: weapon.properties,
        };
      });
    attacks.push(...npcData.attacks);
    const travelSpeeds = movementSpeeds(character);
    return {
      abilityScores,
      abilityModifiers,
      proficiencyBonus,
      initiative: dexterity + character.initiativeBonus,
      saves,
      saveProficiencies,
      damageImmunities: DAMAGE_TYPES.filter(
        (type) =>
          character.damageImmunityOverrides?.[type] ??
          (Array.isArray(npc?.damage_immunities) && npc.damage_immunities.includes(type))
      ),
      skills,
      passivePerception: 10 + skills.perception,
      castingAbility,
      spellAttack: castingAbility
        ? (npcData.casting?.attackBonus ?? abilityModifiers[castingAbility] + proficiencyBonus)
        : null,
      spellSaveDC: castingAbility
        ? (npcData.casting?.saveDC ?? 8 + abilityModifiers[castingAbility] + proficiencyBonus)
        : null,
      spellcastingLevel: npcData.casting?.level ?? character.level,
      npcCombat: npcData,
      movementSpeeds: Object.fromEntries(
        Object.entries({
          walk: travelSpeeds.ground,
          fly: travelSpeeds.fly,
          swim: travelSpeeds.swim,
          climb: travelSpeeds.climb,
          burrow: travelSpeeds.burrow,
        }).filter(([, speed]) => speed > 0)
      ),
      spellSlots: this._slots(character),
      preparesSpells: this._preparesSpells(character),
      attacks,
      carriedWeight: character.equipment.reduce((sum, item) => {
        const weight = this.catalog.get(item.entryId).weight;
        return sum + (Number.isFinite(weight) ? weight * item.quantity : 0);
      }, 0),
      unknownWeightItems: character.equipment.filter(
        (item) => !Number.isFinite(this.catalog.get(item.entryId).weight)
      ).length,
      armorClass:
        armorClassBreakdown.base +
        armorClassBreakdown.dexterity +
        armorClassBreakdown.shield +
        armorClassBreakdown.equipment +
        armorClassBreakdown.adjustment,
      armorClassBreakdown,
      armorName: armorItem
        ? this.catalog.get(armorItem.entryId).name
        : npc
          ? 'NPC statblock'
          : 'Unarmored',
      shieldName: shield ? this.catalog.get(shield.entryId).name : '',
      equipmentACBonus: bonus,
    };
  }

  _preparesSpells(character) {
    return this.rules.preparesSpells(character.classId);
  }

  _slots(character) {
    const classData = this.classes.get(character.classId);
    const casting = npcCombat(character, this.catalog).casting;
    const base = casting?.slots.some((value) => value > 0)
      ? casting.slots
      : classData
        ? classData.slots[character.level]
        : Array(9).fill(0);
    if (!Array.isArray(base) || base.length !== 9)
      throw new Error('The class spell-slot data is incomplete');
    return base.map((value, index) => {
      const max = character.slotOverrides[index + 1] ?? value;
      const used = character.slotsUsed[index];
      return { level: index + 1, max, used, remaining: max - used };
    });
  }

  _save(character) {
    this._validate(character);
    this.storage.setItem(`${STORAGE_PREFIX}${character.id}`, JSON.stringify(character));
  }

  _validate(character) {
    const integer = (value, min, max, label) => {
      if (!Number.isInteger(value) || value < min || value > max) {
        throw new RangeError(`${label} must be a whole number from ${min} to ${max}`);
      }
    };
    if (character?.version !== 1 || typeof character.id !== 'string') {
      throw new Error('Unsupported character format');
    }
    const allowed = [
      'version',
      'id',
      'name',
      'classId',
      'level',
      'ancestry',
      'background',
      'alignment',
      'experience',
      'abilities',
      'hp',
      'speed',
      'swimSpeed',
      'climbSpeed',
      'burrowSpeed',
      'movementModifiers',
      'conditions',
      'fallTraits',
      'lastFall',
      'initiativeBonus',
      'acBonus',
      'inspiration',
      'skills',
      'saveOverrides',
      'damageImmunityOverrides',
      'castingAbility',
      'slotsUsed',
      'slotOverrides',
      'concentration',
      'spells',
      'notes',
      'equipment',
      'visualWeaponId',
      'characterKind',
      'tokenAppearance',
      'disposition',
      'npcStatBlock',
      'duplicateGroup',
      ...CHARACTER_IMAGE_FIELDS,
    ];
    if (Object.keys(character).some((field) => !allowed.includes(field))) {
      throw new Error('Character data contains unsupported fields');
    }
    validateNpcCopyGroup(character);
    if (!['pc', 'npc'].includes(character.characterKind ?? 'pc'))
      throw new Error('Choose Player character or NPC');
    if (!['friendly', 'neutral', 'hostile'].includes(character.disposition ?? 'neutral'))
      throw new Error('Choose Friendly, Neutral or Hostile');
    if (
      character.tokenAppearance !== undefined &&
      (typeof character.tokenAppearance !== 'string' ||
        (character.tokenAppearance !== '' &&
          getCharacterDefinition(character.tokenAppearance)?.id !== character.tokenAppearance))
    )
      throw new Error('Choose an available token appearance');
    if (character.npcStatBlock != null) {
      if (
        character.characterKind !== 'npc' ||
        character.npcStatBlock.kind !== 'monster' ||
        !character.npcStatBlock.statBlock?.fields
      )
        throw new Error('Invalid NPC statblock');
      validateNpcStatBlock(character.npcStatBlock, this.ruleset);
    }
    validateMovementEffects(character);
    validateMovementModifiers(character.movementModifiers);
    const immunities = character.damageImmunityOverrides;
    if (
      immunities !== undefined &&
      (!immunities ||
        typeof immunities !== 'object' ||
        Array.isArray(immunities) ||
        Object.entries(immunities).some(
          ([type, immune]) => !isSpellProjectileDamage(type) || typeof immune !== 'boolean'
        ))
    )
      throw new Error('Choose a valid damage type and immunity for this character');
    for (const field of CHARACTER_IMAGE_FIELDS) validateCharacterImage(character[field]);
    for (const field of ['skills', 'saveOverrides', 'slotOverrides']) {
      if (
        !character[field] ||
        typeof character[field] !== 'object' ||
        Array.isArray(character[field])
      ) {
        throw new Error(`Invalid character ${field}`);
      }
    }
    for (const field of ['name', 'ancestry', 'background', 'alignment', 'notes']) {
      if (
        typeof character[field] !== 'string' ||
        character[field].length > (field === 'notes' ? 20000 : 160)
      ) {
        throw new Error(`Invalid character ${field}`);
      }
    }
    if (!character.name.trim()) throw new Error('A character needs a name');
    if (character.classId !== '' && !this.classes.has(character.classId)) {
      throw new Error('Unknown character class');
    }
    integer(character.level, 1, 20, 'Level');
    integer(character.experience, 0, 1000000000, 'Experience');
    integer(character.speed, 0, 1000, 'Speed');
    for (const [mode, label] of [
      ['swim', 'Swimming'],
      ['climb', 'Climbing'],
      ['burrow', 'Burrowing'],
    ]) {
      const key = `${mode}Speed`;
      if (character[key] === undefined)
        character[key] = character.npcStatBlock?.statBlock.fields[mode] ?? 0;
      integer(character[key], 0, 1000, `${label} speed`);
    }
    integer(character.initiativeBonus, -30, 30, 'Initiative adjustment');
    integer(character.acBonus, -30, 30, 'AC adjustment');
    if (typeof character.inspiration !== 'boolean') throw new Error('Invalid inspiration state');
    if (!character.abilities || Object.keys(character.abilities).length !== ABILITIES.length) {
      throw new Error('All six ability scores are required');
    }
    for (const ability of ABILITIES) integer(character.abilities[ability], 1, 30, ability);
    for (const field of ['max', 'current', 'temp'])
      integer(character.hp?.[field], 0, 9999, `HP ${field}`);
    if (character.hp.current > character.hp.max)
      throw new RangeError('Current HP cannot exceed maximum HP');
    if (!['auto', '', ...ABILITIES].includes(character.castingAbility)) {
      throw new Error('Invalid spellcasting ability');
    }
    if (!Array.isArray(character.slotsUsed) || character.slotsUsed.length !== 9) {
      throw new Error('All nine spell-slot levels are required');
    }
    character.slotsUsed.forEach((value) => integer(value, 0, 99, 'Used spell slots'));
    if (!Array.isArray(character.equipment) || !Array.isArray(character.spells)) {
      throw new Error('Invalid equipment or spell list');
    }
    const ids = new Set();
    for (const item of character.equipment) {
      if (
        typeof item.id !== 'string' ||
        ids.has(item.id) ||
        this.catalog.get(item.entryId)?.kind !== 'item' ||
        typeof item.equipped !== 'boolean' ||
        typeof item.attuned !== 'boolean'
      ) {
        throw new Error('Invalid or unknown equipment in character data');
      }
      ids.add(item.id);
      integer(item.quantity, 1, 9999, 'Item quantity');
      if (item.proficiencyOverride != null && typeof item.proficiencyOverride !== 'boolean') {
        throw new Error('Invalid weapon proficiency override');
      }
      if (item.attuned && !this.catalog.get(item.entryId).requiresAttunement) {
        throw new Error(
          'An item that does not require attunement cannot occupy an attunement slot'
        );
      }
    }
    if (
      character.visualWeaponId !== undefined &&
      (typeof character.visualWeaponId !== 'string' ||
        (character.visualWeaponId !== '' &&
          !character.equipment.some(
            (item) =>
              item.id === character.visualWeaponId &&
              item.equipped &&
              this.catalog.get(item.entryId)?.weapon
          )))
    )
      throw new Error('Choose an equipped weapon for the sprite appearance');
    if (character.equipment.filter((item) => item.attuned).length > 3) {
      throw new Error('A character can attune to at most three items');
    }
    for (const type of ['armor', 'shield']) {
      if (
        character.equipment.filter(
          (item) => item.equipped && this.catalog.get(item.entryId).equipmentType === type
        ).length > 1
      ) {
        throw new Error(`Only one ${type} can be equipped`);
      }
    }
    for (const [ability, value] of Object.entries(character.saveOverrides || {})) {
      if (!ABILITIES.includes(ability) || typeof value !== 'boolean')
        throw new Error('Invalid saving throw proficiency');
    }
    for (const [skill, value] of Object.entries(character.skills || {})) {
      if (!SKILLS.some((entry) => entry.id === skill)) throw new Error('Unknown skill');
      integer(value, 0, 2, 'Skill proficiency (0 none, 1 proficient, 2 expertise)');
    }
    for (const [level, value] of Object.entries(character.slotOverrides || {})) {
      integer(Number(level), 1, 9, 'Spell slot level');
      integer(value, 0, 99, 'Spell slot maximum');
    }
    for (const spell of character.spells) {
      if (
        typeof spell.id !== 'string' ||
        ids.has(spell.id) ||
        this.catalog.get(spell.entryId)?.kind !== 'spell' ||
        typeof spell.prepared !== 'boolean' ||
        (spell.npcGranted !== undefined && typeof spell.npcGranted !== 'boolean')
      ) {
        throw new Error('Invalid or unknown spell in character data');
      }
      ids.add(spell.id);
    }
    if (
      typeof character.concentration !== 'string' ||
      (character.concentration &&
        !character.spells.some((spell) => spell.id === character.concentration))
    ) {
      throw new Error('Invalid concentration spell');
    }
    if (this._slots(character).some((slot) => slot.used > slot.max)) {
      throw new Error(
        'Used slots exceed the available slots; restore them before reducing casting levels'
      );
    }
  }
}
