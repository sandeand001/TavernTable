import {
  field,
  signed,
  title,
  renderIdentitySection,
  renderCoreSection,
  renderEquipmentSection,
  renderSpellsSection,
} from './character-sheet/internals/sections.js';
import { SKILLS } from '../../entities/characters/CharacterLibrary.js';
import {
  getTokenCharacter,
  connectCharacterServices,
  loadCharacterServices,
  notifyCharacterChanged,
} from '../characters/characterServices.js';
import { getTokenDisplayName } from '../../entities/creatures/creatureHelpers.js';
import { renameCreature, notifyCreatureNames } from '../../entities/creatures/CreatureNames.js';
import { ErrorHandler, ERROR_SEVERITY, ERROR_CATEGORY } from '../../utils/error/ErrorHandler.js';
import { COMPENDIUM_DRAG_TYPE, readCompendiumDrag } from './CompendiumPanel.js';
import {
  getTokenMovementSettings,
  linkTokenCharacter,
  setTokenMovementSettings,
  getTokenConditions,
  getTokenFallTraits,
  getTokenTravelMode,
} from '../../entities/creatures/TokenMovement.js';
import { reconcileContent } from '../characters/reconcileContent.js';
import HealthBar from '../characters/HealthBar.js';
import RestControls from '../characters/RestControls.js';
import { REST_STORAGE_PREFIX } from '../../entities/characters/CharacterRest.js';
import { ACTION_STORAGE_PREFIX } from '../../entities/characters/CharacterActions.js';
import { escapeHtml as escape } from '../characters/escapeHtml.js';
import { renderPlayView } from '../characters/playViews.js';
import { queuedAttacks } from '../../entities/characters/combat/AttackSeries.js';
import CombatActionWindow from '../characters/CombatActionWindow.js';
import {
  finishAttackSeries,
  performPlayAction,
  rollForSheet,
  rollRecentAction,
} from '../characters/playActions.js';
import CustomActionsEditor from '../characters/CustomActionsEditor.js';
import PlayLayoutControls from '../characters/PlayLayoutControls.js';
import {
  weaponAttackBlockReason,
  weaponUsesCarry,
} from '../../entities/characters/combat/WeaponCarry.js';
import { equippedWeaponItems, stowedWeaponMount } from '../../config/WeaponVisualCatalog.js';
import { openWeaponDrawChoice } from '../characters/WeaponDrawChoice.js';
import { PLAY_LAYOUT_STORAGE_PREFIX } from '../../entities/characters/CharacterPlayLayout.js';
import RollHistory from '../characters/RollHistory.js';
import { afterCharacterCommit } from '../../entities/characters/storageChanges.js';
import { characterActionOptions } from '../../entities/characters/combat/actions.js';
import { initiativeRoll } from '../../entities/characters/combat/TurnOrder.js';
import {
  TARGET_ALLEGIANCES,
  TARGET_CREATURE_TYPES,
  TARGET_CREATURE_SIZES,
} from '../../config/targeting/SpellProfiles.js';
import { CHARACTER_BACKUP_LIMIT } from '../../config/characters/CharacterImages.js';
import CharacterImagesEditor from '../characters/CharacterImagesEditor.js';
import { queueCampaignOperation } from '../../campaigns/SceneWorld.js';
import { sameJsonValue } from '../../utils/JsonValue.js';
import SheetDisclosures, { sheetDisclosure } from '../characters/SheetDisclosures.js';

const MOVEMENT_LABELS = {
  walk: 'Walking',
  fly: 'Flying',
  swim: 'Swimming',
  climb: 'Climbing',
  burrow: 'Burrowing',
};

export default class CharacterSheetContent {
  constructor({ gameManager, services = null, onOpenCompendium = null }) {
    this.gameManager = gameManager;
    const provided = services || gameManager.characterServices || null;
    this.services = provided ? connectCharacterServices(gameManager, provided) : null;
    this.onOpenCompendium = onOpenCompendium;
    this.section = 'core';
    this.rollMode = 'normal';
    this.slotLevels = new Map();
    this.playChoices = {};
    this.dmMovementDraft = null;
    this.dmEconomyDraft = {};
    this._libraryOptions = new Map();
    this._libraryOptionsLibrary = null;
    this._libraryOptionsVersion = null;
    this._derivedSheet = null;
    this._renderCharacter = null;
    this._identityEdit = null;
    this._cancelingIdentityEdit = null;
    this.token = null;
    this.disposed = false;
    this.root = document.createElement('div');
    this.root.className = 'character-sheet-editor';
    this.root.dataset.settingsOpen = 'false';
    this.root.innerHTML = `
      <div class="sheet-editor-primary">
      <section class="sheet-settings" id="character-sheet-settings" aria-label="Character settings" hidden>
      <header class="sheet-settings-header"><h4>Character settings</h4>
        <button type="button" data-sheet-settings-close aria-label="Close character settings">Close</button>
      </header>
      <div class="sheet-library-toolbar">
        <label>Saved character <select aria-label="Saved characters"></select></label>
        <button type="button" data-sheet-action="new">New</button>
        <button type="button" data-sheet-action="export">Export JSON</button>
        <button type="button" data-sheet-action="import">Import JSON</button>
        <button type="button" data-sheet-action="delete">Delete</button>
        <button type="button" data-sheet-action="compendium">Compendium</button>
        <input type="file" accept=".json,application/json" aria-label="Import character JSON" hidden>
      </div>
      <section class="sheet-card" data-sheet-backup hidden aria-label="Character backup export">
        <h4></h4>
        <label class="sheet-field">Portable backup
          <textarea aria-label="Character JSON backup" rows="6" readonly spellcheck="false"></textarea>
        </label>
        <button type="button" data-sheet-action="close-backup">Close backup</button>
      </section>
      </section>
      <p class="sheet-save-status" id="character-sheet-save-status" role="status">Open a creature to load its saved character.</p>
      <div class="sheet-workspace">
        <main class="sheet-character-main"></main>
      </div>
      <output class="sheet-roll-status" aria-label="Character roll result" aria-live="polite"></output>
      </div>`;
    this.main = this.root.querySelector('main');
    this.settingsPanel = this.root.querySelector('.sheet-settings');
    this.librarySelect = this.root.querySelector('[aria-label="Saved characters"]');
    this.status = this.root.querySelector('[role="status"]');
    this.rollStatus = this.root.querySelector('[aria-label="Character roll result"]');
    this.fileInput = this.root.querySelector('[aria-label="Import character JSON"]');
    this.backupPanel = this.root.querySelector('[data-sheet-backup]');
    this.backupText = this.root.querySelector('[aria-label="Character JSON backup"]');
    this.healthBar = new HealthBar({
      onApply: (id, kind, value) =>
        this._run(() => {
          if (id !== this.characterId)
            throw new Error('Reopen the health controls for this character');
          return kind === 'edit'
            ? this.services.library.edit(id, { hp: value })
            : this.services.library.adjustHitPoints(id, kind, value);
        }, 'Hit points updated.'),
    });
    this.restControls = new RestControls({
      canRest: () => this.services?.sheetContext !== 'library' && !this.services?.combat?.active,
      canEditNpcMaximum: () => this.services?.sessionRole !== 'player',
      roll: (request) => rollForSheet(this, request),
      onChanged: (id, message) => {
        if (id === this.token?.characterSheetId && !this.disposed) {
          this._run(() => {}, message);
        }
      },
    });
    this.customActions = new CustomActionsEditor({
      onChanged: (id) => {
        if (id === this.token?.characterSheetId) this._run(() => {}, 'Ability settings saved.');
      },
    });
    this.layoutControls = new PlayLayoutControls(this);
    this.historyPanel = new RollHistory({ onError: (error) => this._failure(error, 'history') });
    this.imageEditor = new CharacterImagesEditor({
      onSave: (id, field, image) =>
        this._run(
          () => {
            if (id !== this.characterId)
              throw new Error('Reopen this character before changing its images');
            return afterCharacterCommit(this.services.library.edit(id, { [field]: image }), () => {
              notifyCharacterChanged(this.gameManager, id, null, this);
            });
          },
          'Character image saved.',
          false
        ),
      onError: (error) => this._failure(error, 'characterImage'),
    });
    this.root
      .querySelector('.sheet-library-toolbar')
      .insertAdjacentElement('afterend', this.imageEditor.root);
    this.root.append(this.historyPanel.root);
    this.disclosures = new SheetDisclosures(this.root);
    this.root.addEventListener('change', (event) => this._change(event));
    this.root.addEventListener('focusin', (event) => this._startIdentityEdit(event.target));
    this.root.addEventListener('focusout', (event) => {
      if (this._identityEdit?.element === event.target) this._identityEdit = null;
    });
    this.root.addEventListener('keydown', (event) => this._identityKeyDown(event));
    this.root.addEventListener('input', (event) => {
      this._startIdentityEdit(event.target);
      if (event.target.dataset.playAmount) {
        const id = event.target.dataset.playAmount;
        this.playChoices[id] = { ...this.playChoices[id], amount: event.target.value };
      }
      if (event.target.dataset.playVariant) {
        const id = event.target.dataset.playVariant;
        this.playChoices[id] = { ...this.playChoices[id], variant: event.target.value };
      }
      if (event.target.hasAttribute('data-play-dm-movement'))
        this.dmMovementDraft = event.target.value;
      if (event.target.dataset.playDmEconomy) {
        this.dmEconomyDraft[event.target.dataset.playDmEconomy] = event.target.value;
      }
    });
    this.root.addEventListener('click', (event) => this._click(event));
    this.root.addEventListener('dragover', (event) => {
      if (Array.from(event.dataTransfer?.types || []).includes(COMPENDIUM_DRAG_TYPE)) {
        event.preventDefault();
        event.dataTransfer.dropEffect = 'copy';
      }
    });
    this.root.addEventListener('drop', (event) => this._drop(event));
    this._storageChanged = (event) => {
      if (
        !this.token ||
        ![
          `taverntable.character.v1.${this.token.characterSheetId}`,
          `${REST_STORAGE_PREFIX}${this.token.characterSheetId}`,
          `${ACTION_STORAGE_PREFIX}${this.token.characterSheetId}`,
          `${PLAY_LAYOUT_STORAGE_PREFIX}${this.token.characterSheetId}`,
        ].includes(event.key)
      ) {
        return;
      }
      if (
        this._deferRefresh(
          'Character changed in another tab. Finish this field to save your edit and refresh.'
        )
      )
        return;
      this._run(() => {}, 'Character updated in another tab.', false);
    };
    window.addEventListener('storage', this._storageChanged);
    this._characterChanged = (event) => {
      const { gameManager: source, characterId, entryKind } = event.detail || {};
      if (event.detail?.origin === this) return;
      if (source !== this.gameManager || characterId !== this.token?.characterSheetId) return;
      if (entryKind) this.section = entryKind === 'spell' ? 'spells' : 'equipment';
      if (this._deferRefresh('Character updated. Finish this field to refresh the sheet.')) return;
      this._run(() => {}, 'Character updated from the compendium.', false);
    };
    window.addEventListener('taverntable:characterChanged', this._characterChanged);
    this._combatChanged = (event) => {
      if (
        event.detail?.gameManager !== this.gameManager ||
        !this.token ||
        !this.gameManager.placedTokens.includes(this.token)
      )
        return;
      if (this._deferRefresh('Combat state updated; finish this field to refresh.')) return;
      this._run(() => {}, '', false);
    };
    window.addEventListener('taverntable:combatChanged', this._combatChanged);
    this._carryChanged = (event) => {
      if (event.detail?.gameManager === this.gameManager && event.detail.token === this.token)
        this._combatChanged(event);
    };
    window.addEventListener('taverntable:weaponCarryChanged', this._carryChanged);
  }

  show(token) {
    if (token !== this.token) {
      this.cancelWeaponChoice();
      this.combatPopup?.close();
      this._identityEdit?.element.blur();
      this._identityEdit = null;
      this.playChoices = {};
      this.dmMovementDraft = null;
      this.dmEconomyDraft = {};
      this._renderCharacter = null;
    }
    this.token = token;
    if (this.services) {
      try {
        this.ready = Promise.resolve(this._initialize()).catch((error) => {
          if (!this.disposed) this._failure(error, 'openCharacter');
          return false;
        });
        return this.ready;
      } catch (error) {
        this._failure(error, 'openCharacter');
        return Promise.resolve(false);
      }
    }
    this.main.textContent = 'Loading this campaign and its local resource database...';
    this.ready = loadCharacterServices(this.gameManager)
      .then((services) => {
        if (this.disposed || !this.token) return false;
        this.services = services;
        return this._initialize();
      })
      .catch((error) => {
        if (!this.disposed) this._failure(error, 'loadCharacterData');
        return false;
      });
    return this.ready;
  }

  setSettingsOpen(open) {
    this.settingsPanel.hidden = !open;
    this.root.dataset.settingsOpen = String(open);
  }

  rename(token, name, characterId = token.characterSheetId) {
    return this._run(
      () => {
        if (!characterId) throw new Error('Wait for the saved character before renaming');
        if (token.characterSheetId !== characterId)
          throw new Error('The loaded character changed; reopen its name before renaming');
        return afterCharacterCommit(renameCreature(this.gameManager, token, name), () => {
          notifyCharacterChanged(this.gameManager, characterId, null, this);
        });
      },
      'Character name saved.',
      false
    );
  }

  clear() {
    this.cancelWeaponChoice();
    this.combatPopup?.close();
    this.services?.targeting?.cancelFor(this.token);
    this._identityEdit = null;
    this.token = null;
    this._renderCharacter = null;
    this.movementView = null;
    this.healthBar.clear();
    this.restControls.clear();
    this.customActions.clear();
    this.layoutControls.clear();
    this.historyPanel.clear();
    this.imageEditor.clear();
    this._derivedSheet = null;
    this.root.classList.remove('sheet-with-history');
  }

  destroy() {
    this.cancelWeaponChoice();
    this.combatPopup?.close();
    this.disclosures.destroy();
    this.services?.targeting?.cancelFor(this.token);
    this._identityEdit = null;
    this.disposed = true;
    this.token = null;
    this.movementView = null;
    this.healthBar.clear();
    this.restControls.destroy();
    this.customActions.destroy();
    this.layoutControls.destroy();
    this.historyPanel.destroy();
    this.imageEditor.destroy();
    window.removeEventListener('storage', this._storageChanged);
    window.removeEventListener('taverntable:characterChanged', this._characterChanged);
    window.removeEventListener('taverntable:combatChanged', this._combatChanged);
    window.removeEventListener('taverntable:weaponCarryChanged', this._carryChanged);
  }

  _initialize() {
    const token = this.token;
    if (!this.gameManager.placedTokens.includes(token)) {
      throw new Error('The creature was removed before its character could open');
    }
    const character = getTokenCharacter(this.gameManager, token, this.services);
    if (typeof character?.then === 'function') {
      this.main.textContent = 'Saving the new campaign character...';
      this._syncSavingControls();
    }
    return afterCharacterCommit(character, () => {
      if (this.disposed || this.token !== token) return false;
      this.render();
      this.status.textContent = 'Saved in this campaign. Export JSON for a portable backup.';
      notifyCharacterChanged(this.gameManager, this.characterId, null, this);
      return true;
    });
  }

  get characterId() {
    if (!this.token || !this.gameManager.placedTokens.includes(this.token)) {
      throw new Error('Select a creature before editing a character');
    }
    return this.token.characterSheetId;
  }

  render() {
    this.disclosures.capture();
    const { library } = this.services;
    const id = this.characterId;
    const previousName = this.token.name;
    const previousNameMode = this.token.nameMode;
    const character = linkTokenCharacter(this.token, library, id);
    this._renderCharacter = character;
    if (this.token.name !== previousName || this.token.nameMode !== previousNameMode)
      notifyCreatureNames(this.gameManager, [this.token]);
    this.gameManager.token3DAdapter?.refreshTokenAppearance?.(this.token, character);
    const derived = this._characterDerivedSections(library, id, character);
    const { stats } = derived;
    const readRestStatus = this._restStatusReader(library, character, derived);
    const renderSnapshot = { character, stats, actions: derived.actions, readRestStatus };
    const movement = getTokenMovementSettings(this.token, character);
    const policyKey = JSON.stringify([
      character.movementModifiers ?? null,
      character.conditions,
      movement.squeezing === true,
      this.token.type,
    ]);
    const previous = this.movementView;
    this.movementView = { token: this.token, id, ...movement, policyKey };
    if (
      !previous ||
      previous.token !== this.token ||
      previous.id !== id ||
      previous.speed !== movement.speed ||
      previous.mode !== movement.mode ||
      previous.type !== movement.type ||
      previous.policyKey !== policyKey
    ) {
      if (
        previous?.token === this.token &&
        (previous.mode !== movement.mode || previous.type !== movement.type)
      ) {
        this.gameManager.token3DAdapter?.applyMovementStyle?.(this.token);
      }
      this.gameManager.token3DAdapter?.refreshMovementRange?.();
    }
    this._syncLibraryOptions(library, id, character);
    this.layoutControls.sync();
    const carry = this._weaponCarry(character);
    if (
      this.weaponChoice &&
      (!carry ||
        carry.drawn ||
        !this.weaponChoice.matches(character) ||
        !this._weaponCarryAvailability(true).allowed)
    )
      this.cancelWeaponChoice();
    const markup = `
      <div class="sheet-identity-row" data-sheet-key="identity">
        ${derived.identity}
        <div class="sheet-initiative">${this._stat('Initiative', signed(stats.initiative), 'Initiative', 'initiative')}</div>
      </div>
      <div class="sheet-summary">
        ${this._stat('Armor class', stats.armorClass, 'AC')}
        ${this._stat('Proficiency bonus', signed(stats.proficiencyBonus), 'Proficiency')}
        ${this._stat('Passive perception', stats.passivePerception, 'Passive perception')}
      </div>
      <p class="sheet-ac-source">${escape(stats.armorName)}${stats.shieldName ? ` + ${escape(stats.shieldName)}` : ''}${stats.equipmentACBonus ? ` + ${stats.equipmentACBonus} equipment` : ''}${character.acBonus ? ` + ${character.acBonus} adjustment` : ''}</p>
      ${
        Object.keys(stats.movementSpeeds).length
          ? `<div class="sheet-summary" role="group" aria-label="Movement speeds">
        ${Object.entries(stats.movementSpeeds)
          .map(([mode, speed]) =>
            this._stat(`${MOVEMENT_LABELS[mode]} speed`, `${speed} ft`, `${MOVEMENT_LABELS[mode]}`)
          )
          .join('')}
      </div>`
          : ''
      }
      <div data-sheet-key="health" data-sheet-island="health"></div>
      ${this._fallingControls(character)}
      <div class="sheet-movement-controls" role="group" aria-label="Movement controls">
        <div class="sheet-movement-pace" role="group" aria-label="Travel pace">
          <span>Pace</span>
          <div>${['walk', 'run']
            .map(
              (mode) => `<button type="button" data-sheet-action="movement-mode"
            data-mode="${mode}" aria-label="${title(mode)} movement" aria-pressed="${movement.mode === mode}">${title(mode)}</button>`
            )
            .join('')}</div>
        </div>
        <label class="sheet-movement-pace">
          <span>Style</span>
          <select aria-label="Movement style" data-sheet-action="movement-style">
          ${['default', 'drunk']
            .map(
              (style) =>
                `<option value="${style}" ${movement.type === style ? 'selected' : ''}>${title(style)}</option>`
            )
            .join('')}
          </select>
        </label>
        <label class="sheet-movement-pace">
          <span>Squeeze</span>
          <input type="checkbox" aria-label="Squeeze through a smaller space"
            data-sheet-action="movement-squeezing" ${movement.squeezing === true ? 'checked' : ''}
            title="Manual squeezing: one size smaller, without changing creature size. Movement and combat penalties follow the selected rules edition.">
        </label>
        <div class="sheet-movement-pace" role="group" aria-label="Movement medium">
          <span>Medium</span>
          <div>${[
            ['enter', 'swim', 'Swim'],
            ['enter', 'burrow', 'Burrow'],
            ['depth', 'surface', 'Surface'],
            ['depth', 'up', 'Up 5 ft'],
            ['depth', 'down', 'Down 5 ft'],
            ['exit', '', 'Exit medium'],
          ]
            .map(
              ([
                action,
                option,
                label,
              ]) => `<button type="button" data-sheet-action="movement-medium"
            data-medium-action="${action}" data-medium-option="${option}"
            ${
              action === 'enter'
                ? getTokenTravelMode(this.token) !== 'ground'
                  ? 'disabled'
                  : ''
                : !['swim', 'burrow'].includes(getTokenTravelMode(this.token))
                  ? 'disabled'
                  : ''
            }>${label}</button>`
            )
            .join('')}</div>
        </div>
        ${
          getTokenTravelMode(this.token) === 'burrow' && this.services.playerGameplay
            ? '<small>Underground routes are host-validated; hidden terrain is not outlined.</small>'
            : ''
        }
        <div class="sheet-movement-pace" role="group" aria-label="Character roll mode">
          <span>Roll</span>
          <div>${['normal', 'advantage', 'disadvantage']
            .map(
              (mode) => `<button type="button" data-sheet-action="roll-mode"
            data-roll-mode="${mode}" aria-label="${title(mode)} rolls" aria-pressed="${this.rollMode === mode}"
            title="Manual roll mode; automatic target advantage/disadvantage still applies.">${title(mode)}</button>`
            )
            .join('')}</div>
        </div>
      </div>
      ${carry ? this._renderWeaponCarry(carry) : ''}
      <nav class="sheet-section-nav" aria-label="Character sections">
        ${[
          ['combat', 'Combat'],
          ['noncombat', 'Non-combat'],
          ['core', 'Core'],
          ['equipment', 'Equipment'],
          ['spells', 'Spells'],
          ['notes', 'Bio & notes'],
        ]
          .map(
            ([value, name]) =>
              `<button type="button" data-sheet-section="${value}" aria-pressed="${this.section === value}">${name}</button>`
          )
          .join('')}
      </nav>
      ${
        ['combat', 'noncombat'].includes(this.section)
          ? renderPlayView({
              library,
              session: this.services.combat,
              playerGameplay: this.services.playerGameplay,
              attackSeriesPlaying: this.attackSeriesPlaying,
              rollingSelectedAttacks: this.rollingSelectedAttacks,
              pendingAttackDamage: this.pendingAttackDamage,
              token: this.token,
              character,
              snapshot: renderSnapshot,
              mode: this.section,
              choices: this.playChoices,
              opened: this.disclosures.values,
              dmDraft: this.dmMovementDraft,
              dmEconomyDraft: this.dmEconomyDraft,
              editingLayout: this.layoutControls.editing,
              weaponAttackReason: (itemId) => this._weaponAttackReason(character, carry, itemId),
              weaponUsesCarry: (itemId) => weaponUsesCarry(character, library.catalog, itemId),
            })
          : ''
      }
      <section class="sheet-section" data-sheet-key="section:core" ${this.section !== 'core' ? 'hidden' : ''}>
        ${derived.core}
        <div data-sheet-key="custom-editor" data-sheet-island="custom-editor"></div>
      </section>
      <section class="sheet-section" data-sheet-key="section:equipment" ${this.section !== 'equipment' ? 'hidden' : ''}>
        ${derived.equipment}
      </section>
      <section class="sheet-section" data-sheet-key="section:spells" ${this.section !== 'spells' ? 'hidden' : ''}>
        ${derived.spells}
      </section>
      <section class="sheet-section" data-sheet-key="section:notes" ${this.section !== 'notes' ? 'hidden' : ''}>
        ${derived.notes}
      </section>
`;
    const draft = this._identityEdit?.characterId === id ? this._identityEdit.element : null;
    reconcileContent(this.main, markup, draft);
    const healthHost = this.main.querySelector('[data-sheet-island="health"]');
    if (this.healthBar.root.parentNode !== healthHost) healthHost.append(this.healthBar.root);
    if (this.restControls.root.parentNode !== healthHost) healthHost.append(this.restControls.root);
    this.healthBar.update(character);
    this.imageEditor.update(character);
    this.restControls.update(character, this.services.library, readRestStatus);
    const customHost = this.main.querySelector('[data-sheet-island="custom-editor"]');
    if (this.customActions.root.parentNode !== customHost)
      customHost.append(this.customActions.root);
    this.customActions.update(character, this.services.library, {
      actions: derived.actions,
      readRestStatus,
    });
    this._updateHistory(character);
    this.disclosures.sync();
    this._syncSavingControls();
    this.combatPopup?.render();
  }

  _updateHistory(character) {
    this.historyPanel.update({
      session: this.services.combat,
      token: this.token,
      character,
      editing: this.layoutControls.editing || this.attackSeriesPlaying,
      unavailable: this.services.playerGameplay ? 'History unavailable for this player.' : null,
    });
    this.root.classList.add('sheet-with-history');
  }

  _fallingControls(character) {
    const prone = getTokenConditions(this.token, character).includes('prone');
    const standing = this.services.playerGameplay
      ? this.services.playerGameplay.commands.availability('stand', this.token.id)
      : this.services.combat.standingAvailability(this.token, character);
    const standingCost = this.services.playerGameplay ? standing.costFeet : standing.cost;
    const recent = character.lastFall;
    const freeAllowance =
      this.services.playerGameplay || this.services.combat.active
        ? null
        : this.services.combat.freeMovementAllowance(this.token, undefined, character);
    return `<section class="sheet-condition-controls" aria-label="Falling and prone">
      <strong aria-label="Prone condition">${prone ? 'Prone' : this.token.flightActive ? 'Airborne' : 'Standing'}</strong>
      ${
        prone
          ? `<button type="button" data-sheet-action="stand-up" aria-label="Stand up"
          title="${escape(standing.reason || (Number.isFinite(standingCost) ? `Spend ${standingCost} feet; no action, bonus action or reaction` : standing.code || 'Host standing eligibility is required'))}"
          ${standing.allowed ? '' : 'disabled'}>Stand Up${Number.isFinite(standingCost) ? ` (${standingCost} ft)` : ''}</button>
          ${standing.reason ? `<small>${escape(standing.reason)}</small>` : ''}`
          : ''
      }
      ${
        recent
          ? `<small aria-label="Last fall result">Last fall: ${Number(recent.distanceFeet.toFixed(2))} ft,
        ${recent.damage} bludgeoning damage${recent.reduction ? ` (${recent.reduction} reduction)` : ''}.</small>`
          : ''
      }
      ${
        freeAllowance !== null
          ? `<small aria-label="Free-play movement allowance">Next move: ${freeAllowance}/${standing.maxSpeed} ft</small>`
          : ''
      }
    </section>`;
  }

  _syncLibraryOptions(library, id, character) {
    const version = library.listVersion?.() ?? null;
    const needsList =
      this._libraryOptionsLibrary !== library ||
      this._libraryOptionsVersion !== version ||
      !this._libraryOptions.has(id);
    if (needsList) {
      const entries = library.list();
      this._libraryOptions = new Map(entries.map((entry) => [entry.id, entry]));
      this._libraryOptionsLibrary = library;
      this._libraryOptionsVersion = version;
      this.librarySelect.replaceChildren(...entries.map((entry) => this._libraryOption(entry)));
    } else {
      const previous = this._libraryOptions.get(id);
      if (
        previous.name !== character.name ||
        previous.classId !== character.classId ||
        previous.level !== character.level
      ) {
        const next = {
          id: character.id,
          name: character.name,
          classId: character.classId,
          level: character.level,
        };
        this._libraryOptions.set(id, next);
        const option = Array.from(this.librarySelect.options).find((entry) => entry.value === id);
        if (option) option.replaceWith(this._libraryOption(next));
        else this.librarySelect.append(this._libraryOption(next));
      }
    }
    this.librarySelect.value = id;
  }

  _libraryOption(entry) {
    const option = this.root.ownerDocument.createElement('option');
    option.value = entry.id;
    option.textContent = `${entry.name} - ${entry.classId || 'Custom'} ${entry.level}`;
    return option;
  }

  _stat(label, value, caption, roll = '') {
    return `<div class="sheet-stat"><span>${caption}</span><output aria-label="${label}">${value}</output>
      ${roll ? `<button type="button" data-sheet-action="roll" data-roll-kind="${roll}" aria-label="Roll ${caption}">Roll</button>` : ''}</div>`;
  }

  _core(character, stats, snapshot) {
    return renderCoreSection(this, character, stats, snapshot);
  }

  _equipment(character, stats) {
    return renderEquipmentSection(this, character, stats);
  }

  _spells(character, stats, snapshot) {
    return renderSpellsSection(this, character, stats, snapshot);
  }

  _characterDerivedSections(library, id, character) {
    const actions = library.actions.snapshot(character);
    const movementTraits = getTokenFallTraits(
      this.token,
      this.services.combat?.movementCharacter(this.token, character) ?? character
    );
    const armorClass =
      this.services.sheetContext === 'library'
        ? null
        : (this.services.playerGameplay?.effectiveArmorClass?.(this.token) ?? null);
    const armorBonus =
      this.services.sheetContext === 'library' || armorClass !== null
        ? 0
        : (this.services.combat?.defenceArmorBonus?.(this.token) ?? 0);
    const source = {
      id,
      tokenId: this.token.id,
      character,
      actions,
      movementTraits,
      armorClass,
      armorBonus,
      allegiance: this.token.allegiance || 'neutral',
      creatureType: this.token.creatureType || 'humanoid',
      creatureSize: this.token.creatureSize || 'medium',
      slotLevels: Array.from(this.slotLevels.entries()).sort(([left], [right]) =>
        left.localeCompare(right)
      ),
    };
    if (
      this._derivedSheet?.library === library &&
      sameJsonValue(this._derivedSheet.source, source)
    ) {
      return this._derivedSheet.sections;
    }
    const stats = library.stats(character);
    stats.armorClass = armorClass ?? stats.armorClass + armorBonus;
    if (movementTraits.flySpeed > 0) stats.movementSpeeds.fly = movementTraits.flySpeed;
    const snapshot = { character, stats, actions, movementTraits };
    const sections = {
      stats,
      actions,
      identity: renderIdentitySection(this, character),
      core: this._core(character, stats, snapshot),
      equipment: this._equipment(character, stats),
      spells: this._spells(character, stats, snapshot),
      notes: `${
        character.artworkImage
          ? sheetDisclosure(
              'artwork',
              'Artwork',
              `<figure class="sheet-character-art"><img src="${escape(character.artworkImage)}" alt="${escape(character.name)} character artwork" loading="lazy"></figure>`
            )
          : ''
      }
        ${sheetDisclosure(
          'biography',
          'Bio and notes',
          `
        ${field('Experience', 'experience', character.experience, 'number', 'min="0" max="1000000000" step="1"')}
        <label class="sheet-field">Bio and notes<textarea aria-label="Bio and notes" data-character-field="notes" rows="10">${escape(character.notes)}</textarea></label>`
        )}`,
    };
    this._derivedSheet = {
      library,
      source: {
        ...source,
        slotLevels: Array.from(this.slotLevels.entries()).sort(([left], [right]) =>
          left.localeCompare(right)
        ),
      },
      sections,
    };
    return sections;
  }

  _restStatusReader(library, character, snapshot) {
    let settled = false;
    let status;
    let failure;
    return () => {
      if (!settled) {
        settled = true;
        try {
          status = library.rest.status(character, snapshot);
        } catch (error) {
          failure = error;
        }
      }
      if (failure) throw failure;
      return status;
    };
  }

  _add(entryId, equip = false) {
    const token = this.token;
    this._run(() => {
      const entry = this.services.library.catalog.get(entryId);
      if (!entry) throw new Error('Unknown compendium entry');
      return afterCharacterCommit(
        this.services.library.add(this.characterId, entryId, { equip }),
        () => {
          if (this.token === token) this.section = entry.kind === 'spell' ? 'spells' : 'equipment';
        }
      );
    }, 'Added to the saved character.');
  }

  _drop(event) {
    if (!Array.from(event.dataTransfer?.types || []).includes(COMPENDIUM_DRAG_TYPE)) return;
    event.preventDefault();
    event.stopPropagation();
    try {
      if (!this.services) throw new Error('Wait for campaign resources before dropping content');
      const entryId = readCompendiumDrag(
        event.dataTransfer.getData(COMPENDIUM_DRAG_TYPE),
        this.services.catalog
      );
      const target = event.target.closest('[data-drop-kind]')?.dataset.dropKind;
      const entry = this.services.library.catalog.get(entryId);
      if (
        (target === 'spells' && entry.kind !== 'spell') ||
        (target === 'equip' && entry.kind !== 'item')
      )
        throw new Error('Drop equipment in Equipment and spells in the Spellbook');
      this._add(entryId, target === 'equip');
    } catch (error) {
      this._failure(error, 'dropEntry');
    }
  }

  _startIdentityEdit(element) {
    if (
      element.matches?.('[data-sheet-identity-value]') &&
      this._identityEdit?.element !== element
    ) {
      this._identityEdit = { element, characterId: this.characterId };
    }
  }

  _identityKeyDown(event) {
    const element = event.target;
    if (event.isComposing || !element.matches?.('[data-sheet-identity-value]')) return;
    if (event.key === 'Enter') {
      event.preventDefault();
      element.blur();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      try {
        const id = this._identityEdit?.characterId || this.characterId;
        const value = this.services.library.get(id)[element.dataset.characterField];
        if (typeof value !== 'string' && typeof value !== 'number')
          throw new Error('The saved character information field is invalid');
        this._identityEdit = null;
        this._cancelingIdentityEdit = element;
        element.value = String(value);
        element.blur();
      } catch (error) {
        this._failure(error, 'cancelIdentityEdit');
      } finally {
        this._cancelingIdentityEdit = null;
      }
    }
  }

  _change(event) {
    const element = event.target;
    if (this._cancelingIdentityEdit === element) return;
    if (element === this.librarySelect) {
      this._run(() => {
        if (this.services.sheetContext === 'library')
          throw new Error('Open another saved character from the campaign roster');
        if (this.services.playerGameplay)
          throw new Error(
            'The DM manages canonical sprite/character links. Open another assigned sheet without rebinding this actor.'
          );
        this.services.library.get(element.value);
        this.token.characterSheetId = element.value;
      }, 'Loaded saved character.');
    } else if (element === this.fileInput) {
      void this._importFile();
    } else if (element.matches('[data-sheet-action="movement-squeezing"]')) {
      this._run(async () => {
        if (this.services.sheetContext === 'library')
          throw new Error('Place this character on the board before changing posture');
        if (this.services.playerGameplay)
          return this.services.playerGameplay.setMovementSettings(this.token, {
            squeezing: element.checked,
          });
        return this.gameManager.token3DAdapter.setSqueezing(this.token, element.checked);
      }, 'Squeezing posture saved.');
    } else if (element.matches('[data-sheet-action="movement-style"]')) {
      if (this.services.playerGameplay && this.services.sheetContext !== 'library') {
        this._run(
          () =>
            this.services.playerGameplay.setMovementSettings(this.token, { type: element.value }),
          'Movement style saved.',
          false
        );
      } else {
        this._run(() => {
          if (getTokenMovementSettings(this.token, this._renderCharacter).type === element.value)
            return;
          setTokenMovementSettings(this.token, { type: element.value });
          this.gameManager.sceneAutosave?.changed('movement style');
        }, 'Movement style saved.');
      }
    } else if (element.dataset.targetingTag) {
      this._run(async () => {
        if (this.services.sheetContext === 'library')
          throw new Error('Place this character on the board to edit its creature targeting tags');
        const token = this.token,
          key = element.dataset.targetingTag;
        const allowed =
          key === 'allegiance'
            ? TARGET_ALLEGIANCES
            : key === 'creatureType'
              ? TARGET_CREATURE_TYPES
              : key === 'creatureSize'
                ? TARGET_CREATURE_SIZES
                : [];
        if (!allowed.includes(element.value)) throw new Error('Choose a valid targeting tag');
        if (
          key === 'allegiance' &&
          this.services.library.get(this.characterId).characterKind === 'npc'
        ) {
          await this.services.library.edit(this.characterId, { disposition: element.value });
          token.allegiance = element.value;
          return;
        }
        const previous = token[key];
        token[key] = element.value;
        this.gameManager.sceneAutosave?.changed('targeting tags');
        try {
          await this.gameManager.sceneAutosave?.flush();
        } catch (error) {
          if (previous === undefined) delete token[key];
          else token[key] = previous;
          this.gameManager.sceneAutosave?.changed('targeting tag rollback');
          throw error;
        }
        this.services.targeting?.beginQuery();
      }, 'Targeting tags saved.');
    } else if (element.dataset.characterCondition) {
      const token = this.token;
      const condition = element.dataset.characterCondition;
      const wasChecked = getTokenConditions(token, this._renderCharacter).includes(condition);
      const result = this._run(() => {
        if (condition === 'prone' && !element.checked) {
          if (this.services.sheetContext === 'library')
            throw new Error('Place this character on the board to stand using its movement');
          return this.services.falling.stand(token);
        }
        const adapter = this.gameManager.token3DAdapter;
        if (adapter?.isMovementInProgress?.(this.token) || adapter?.isWallAttached?.(this.token)) {
          throw new Error('Finish movement and return to ground before editing conditions');
        }
        const character = this.services.library.get(this.characterId);
        const conditions = (character.conditions || []).filter((entry) => entry !== condition);
        if (element.checked) conditions.push(condition);
        return this.services.library.edit(character.id, { conditions });
      }, 'Condition updated.');
      const restore = (saved) => {
        if (!saved && this.token === token && element.isConnected) element.checked = wasChecked;
      };
      if (typeof result?.then === 'function') result.then(restore);
      else restore(result);
    } else if (element.dataset.characterField) {
      const characterId =
        this._identityEdit?.element === element ? this._identityEdit.characterId : this.characterId;
      if (this._identityEdit?.element === element) this._identityEdit = null;
      this._run(() => {
        const [fieldName, key] = element.dataset.characterField.split('.');
        const value =
          element.type === 'checkbox'
            ? element.checked
            : element.type === 'number'
              ? element.valueAsNumber
              : element.hasAttribute('data-number')
                ? Number(element.value)
                : element.value;
        return this.services.library.edit(
          characterId,
          key ? { [fieldName]: { [key]: value } } : { [fieldName]: value }
        );
      });
    } else if (element.dataset.itemAction) {
      this._run(() => {
        const library = this.services.library;
        const item = element.dataset.itemId;
        if (element.dataset.itemAction === 'equip')
          return library.equip(this.characterId, item, element.checked);
        if (element.dataset.itemAction === 'attune')
          return library.attune(this.characterId, item, element.checked);
        if (element.dataset.itemAction === 'quantity')
          return library.setItem(this.characterId, item, { quantity: element.valueAsNumber });
        if (element.dataset.itemAction === 'proficiency') {
          return library.setItem(this.characterId, item, {
            proficiencyOverride: element.value === 'auto' ? null : element.value === 'yes',
          });
        }
      });
    } else if (element.dataset.spellAction === 'prepare') {
      this._run(() =>
        this.services.library.prepare(this.characterId, element.dataset.spellId, element.checked)
      );
    } else if (element.dataset.usedSlot) {
      this._run(() =>
        this.services.library.setSlotUsed(
          this.characterId,
          Number(element.dataset.usedSlot),
          element.valueAsNumber
        )
      );
    }
  }

  _weaponCarry(character) {
    const { library, combat, playerGameplay, sheetContext } = this.services;
    if (sheetContext === 'library' || sheetContext === 'assigned') return null;
    if (playerGameplay) {
      const state = playerGameplay.commands.getState();
      const owned = state.gameplay.ownedTokens.find(({ tokenId }) => tokenId === this.token.id);
      if (!owned?.weaponCarry) return null;
      const item = character.equipment.find(({ id }) => id === owned.weaponCarry.itemId);
      if (!item?.equipped) return null;
      return { ...owned.weaponCarry, name: library.catalog.get(item.entryId).name };
    }
    const carry = combat?.weaponCarry?.(this.token, character);
    return carry && stowedWeaponMount(carry.style) ? carry : null;
  }

  _weaponAttackReason(character, carry, itemId) {
    if (!itemId) return null;
    const { library, sheetContext, playerGameplay } = this.services;
    if (sheetContext === 'library' || sheetContext === 'assigned') return null;
    if (
      playerGameplay &&
      !playerGameplay.commands.getState().gameplay.commands.includes('weapon.draw')
    )
      return null;
    const reason = weaponAttackBlockReason(
      character,
      library.catalog,
      itemId,
      carry?.drawn ? carry.itemId : null
    );
    if (reason) return reason;
    return itemId &&
      carry?.itemId === itemId &&
      this.gameManager.token3DAdapter?.weaponCarryPending?.(this.token)
      ? 'Wait for the weapon handoff to finish.'
      : null;
  }

  _weaponCarryAvailability(draw) {
    const { combat, playerGameplay } = this.services;
    return playerGameplay
      ? playerGameplay.commands.availability(draw ? 'weapon.draw' : 'weapon.stow', this.token.id)
      : combat.weaponCarryAvailability(this.token, draw);
  }

  _renderWeaponCarry(carry) {
    const { library, playerGameplay } = this.services;
    const pending = this.gameManager.token3DAdapter?.weaponCarryPending?.(this.token);
    const saving = library.isSaving || playerGameplay?.commands.pending;
    return `<div class="sheet-movement-controls" role="group" aria-label="Weapon carry" data-sheet-key="weapon-carry">
      <span>${escape(carry.name)}: ${pending ? 'Changing grip' : carry.drawn ? 'Drawn' : 'Stowed'}</span>
      ${[true, false]
        .map((draw) => {
          const label = draw ? 'Draw weapon' : 'Stow weapon';
          const status = this._weaponCarryAvailability(draw);
          const reason = pending
            ? 'Wait for the weapon handoff to finish.'
            : saving
              ? 'Wait for the current change to finish.'
              : status.reason;
          const blocked =
            saving ||
            pending ||
            !status.allowed ||
            this.layoutControls.editing ||
            this.attackSeriesPlaying;
          return `<button type="button" data-sheet-action="weapon-carry" data-weapon-draw="${draw}" title="${escape(reason || label)}" ${blocked ? 'disabled' : ''}>${label}</button>`;
        })
        .join('')}
    </div>`;
  }

  cancelWeaponChoice() {
    this.weaponChoice?.close();
    this.weaponChoice = null;
  }

  async _changeWeaponCarry(draw) {
    const token = this.token;
    const characterId = this.characterId;
    const { library, playerGameplay, combat } = this.services;
    let itemId;
    if (draw) {
      const character = library.get(characterId);
      const items = equippedWeaponItems(character, library.catalog);
      if (items.length > 1) {
        const mapId = this.gameManager.campaignMapId;
        const dialog = openWeaponDrawChoice(
          this.root.ownerDocument,
          character,
          library.catalog,
          items
        );
        this.weaponChoice = dialog;
        itemId = await dialog.pending;
        if (this.weaponChoice !== dialog) return;
        this.weaponChoice = null;
        if (
          !itemId ||
          this.disposed ||
          this.token !== token ||
          token.characterSheetId !== characterId ||
          !this.gameManager.placedTokens.includes(token) ||
          this.gameManager.campaignMapId !== mapId
        )
          return;
        if (!dialog.matches(library.get(characterId))) {
          this.status.textContent = 'Equipment changed. Choose Draw weapon again.';
          return;
        }
      }
    }
    return this._run(
      async () => {
        if (library.isSaving || playerGameplay?.commands.pending)
          throw new Error('Wait for the current change to finish.');
        if (this.gameManager.token3DAdapter?.weaponCarryPending?.(token))
          throw new Error('Wait for the weapon handoff to finish.');
        if (playerGameplay) await playerGameplay.setWeaponDrawn(token, draw, itemId);
        else {
          combat.setWeaponDrawn(token, draw, itemId);
          await this.gameManager.sceneAutosave?.flush();
        }
      },
      draw ? 'Weapon drawn.' : 'Weapon stowed.',
      false
    );
  }

  _click(event) {
    const section = event.target.closest('[data-sheet-section]');
    if (section) {
      this.section = section.dataset.sheetSection;
      this._run(() => {}, '', false);
      return;
    }
    const button = event.target.closest('[data-sheet-action]');
    if (!button || button.tagName === 'SELECT') return;
    const action = button.dataset.sheetAction;
    if (action === 'weapon-carry') {
      if (!button.disabled)
        this._changeWeaponCarry(button.dataset.weaponDraw === 'true').catch((error) =>
          this._failure(error, 'weaponCarry')
        );
      return;
    }
    if (
      action === 'use-undo' &&
      this.services.playerGameplay &&
      this.services.sheetContext !== 'library'
    ) {
      this._run(
        () => this.services.playerGameplay.undo(this.token),
        'Host action and resources restored.',
        false
      );
      return;
    }
    if (
      action === 'stand-up' &&
      this.services.playerGameplay &&
      this.services.sheetContext !== 'library'
    ) {
      this._run(
        () => this.services.playerGameplay.stand(this.token),
        'Host standing cost applied.',
        false
      );
      return;
    }
    if (
      this.services.playerGameplay &&
      this.services.sheetContext !== 'library' &&
      action === 'movement-mode'
    ) {
      this._run(
        () =>
          this.services.playerGameplay.setMovementSettings(this.token, {
            mode: button.dataset.mode,
          }),
        'Host movement settings updated.',
        false
      );
      return;
    }
    if (
      action === 'roll' &&
      this.services.playerGameplay &&
      this.services.sheetContext !== 'library'
    ) {
      void this._roll(button.dataset);
      return;
    }
    if (
      action === 'turn-end' &&
      this.services.playerGameplay &&
      this.services.sheetContext !== 'library'
    ) {
      this.combatPopup ??= new CombatActionWindow(this);
      void finishAttackSeries(this, { end: 'turn' });
      return;
    }
    if (
      ['turn-end', 'combat-end'].includes(action) &&
      this.services.sessionRole !== 'player' &&
      this.services.sheetContext !== 'library'
    ) {
      const session = this.services.combat;
      const end = action === 'combat-end' ? 'combat' : 'turn';
      this._run(
        () =>
          queueCampaignOperation(this.gameManager, 'combat', () => {
            this.dmMovementDraft = null;
            this.dmEconomyDraft = {};
            if (!queuedAttacks(session, session.activeToken).length)
              return end === 'combat' ? session.endCombat() : session.endTurn();
            this.combatPopup ??= new CombatActionWindow(this);
            return finishAttackSeries(this, { end });
          }),
        end === 'combat' ? 'Combat ended.' : 'Turn ended.'
      );
      return;
    }
    if (
      ['attack-series-finish', 'attack-damage'].includes(action) &&
      this.services.sheetContext !== 'library' &&
      (this.services.sessionRole !== 'player' || this.services.playerGameplay)
    ) {
      this.combatPopup ??= new CombatActionWindow(this);
      if (action === 'attack-damage') this.combatPopup.show('damage');
      else void finishAttackSeries(this);
      return;
    }
    if (
      (this.services.sessionRole === 'player' || this.services.sheetContext === 'library') &&
      !(
        this.services.playerGameplay &&
        this.services.sheetContext !== 'library' &&
        ['use-action', 'cast'].includes(action)
      ) &&
      [
        'new',
        'delete',
        'import',
        'cast',
        'use-action',
        'stand-up',
        'roll',
        'recent-roll',
        'turn-start',
        'turn-jump',
        'turn-end',
        'combat-end',
        'use-undo',
        'attack-finish',
        'attack-series-finish',
        'attack-damage',
        'movement-adjust',
        'economy-adjust',
        'configure-targeting',
        ...(this.services.playerGameplay ? ['movement-mode'] : []),
      ].includes(action)
    ) {
      this._failure(
        new Error(
          this.services.sheetContext === 'library'
            ? 'Place this character on the board to use movement, rolls or gameplay actions.'
            : 'The host has not enabled this player gameplay command yet.'
        ),
        'playerAccess'
      );
      return;
    }
    if (action === 'configure-targeting') {
      const actionId =
        button.dataset.actionId ||
        this.main.querySelector('[aria-label="Action targeting configuration"]').value;
      const definition = characterActionOptions(this.services.library, this.token).find(
        (entry) => entry.id === actionId
      );
      if (!definition) {
        this._failure(new Error('Choose an action to configure'), 'targeting');
        return;
      }
      if (!this.services.targeting) {
        this._failure(new Error('Open the 3D board to configure targeting'), 'targeting');
        return;
      }
      const token = this.token;
      void this.services.targeting
        .configure(token, definition)
        .then((saved) => {
          if (saved && this.token === token) this._run(() => {}, 'Targeting profile saved.');
        })
        .catch((error) => this._failure(error, 'targeting'));
      return;
    }
    if (action === 'stand-up') {
      const token = this.token;
      this._run(
        () => this.services.combat.runWhenReady(token, () => this.services.falling.stand(token)),
        'Standing up: half maximum movement spent; no action used.'
      );
      return;
    }
    if (action === 'cast') {
      this.combatPopup ??= new CombatActionWindow(this);
      void performPlayAction(this, `spell:${button.dataset.instanceId}`);
      return;
    }
    if (action === 'use-action') {
      this.combatPopup ??= new CombatActionWindow(this);
      const card = button.closest('.sheet-play-action');
      const choice = {};
      const amount = card?.querySelector('[data-play-amount]');
      if (amount) choice.amount = amount.valueAsNumber;
      const variant = card?.querySelector('[data-play-variant]');
      if (variant) choice.variant = variant.value;
      void performPlayAction(this, button.dataset.actionId, choice);
      return;
    }
    if (action === 'recent-roll') {
      void rollRecentAction(this, button.dataset.sequence, button.dataset.part);
      return;
    }
    const session = this.services?.combat;
    if (
      [
        'turn-start',
        'turn-jump',
        'use-undo',
        'attack-finish',
        'movement-adjust',
        'economy-adjust',
      ].includes(action)
    ) {
      this._run(
        () =>
          queueCampaignOperation(this.gameManager, 'combat', () => {
            if (['turn-start', 'turn-jump'].includes(action)) {
              this.dmMovementDraft = null;
              this.dmEconomyDraft = {};
            }
            if (action === 'turn-start') return session.startTurn(this.token);
            if (action === 'turn-jump') return session.jumpToTurn(this.token);
            if (action === 'use-undo') return session.undoLastUse(this.token);
            if (action === 'attack-finish') session.finishAttackAction(this.token);
            if (action === 'movement-adjust') {
              session.adjustMovement(
                this.token,
                this.main.querySelector('[data-play-dm-movement]').valueAsNumber
              );
              this.dmMovementDraft = null;
            }
            if (action === 'economy-adjust') {
              session.adjustEconomy(
                this.token,
                Object.fromEntries(
                  Array.from(this.main.querySelectorAll('[data-play-dm-economy]'), (input) => [
                    input.dataset.playDmEconomy,
                    input.valueAsNumber,
                  ])
                )
              );
              this.dmEconomyDraft = {};
            }
          }),
        'Combat state updated.',
        action === 'use-undo'
      );
      return;
    }
    if (action === 'movement-mode') {
      this._run(() => {
        if (
          getTokenMovementSettings(this.token, this._renderCharacter).mode === button.dataset.mode
        )
          return;
        setTokenMovementSettings(this.token, { mode: button.dataset.mode });
        this.gameManager.sceneAutosave?.changed('movement pace');
      }, 'Movement pace updated.');
      return;
    }
    if (action === 'movement-medium') {
      this._run(async () => {
        if (this.services.sheetContext === 'library')
          throw new Error('Place this character before using movement media');
        const mediumAction = button.dataset.mediumAction;
        const option = button.dataset.mediumOption;
        const payload =
          mediumAction === 'enter'
            ? { mode: option }
            : mediumAction === 'depth'
              ? option === 'surface'
                ? { surface: true }
                : { feet: option === 'up' ? 5 : -5 }
              : {};
        return this.services.playerGameplay
          ? this.services.playerGameplay.requestMediumAction(this.token, mediumAction, payload)
          : this.gameManager.token3DAdapter.requestMediumAction(this.token, mediumAction, payload);
      }, 'Movement-medium action started.');
      return;
    }
    if (action === 'roll-mode') {
      this._run(
        () => {
          const mode = button.dataset.rollMode;
          if (!['normal', 'advantage', 'disadvantage'].includes(mode))
            throw new Error('Choose Normal, Advantage or Disadvantage for rolls');
          this.rollMode = mode;
        },
        'Roll mode selected.',
        false
      );
      return;
    }
    if (action === 'roll') {
      void this._roll(button.dataset);
      return;
    }
    if (action === 'close-backup') {
      this.backupPanel.hidden = true;
      this.backupText.value = '';
      this.root.querySelector('[data-sheet-action="export"]').focus();
      return;
    }
    if (action === 'compendium' || action === 'details') {
      void this._openCompendium(button.dataset.entryId || null);
      return;
    }
    if (action === 'import') {
      this.fileInput.click();
      return;
    }
    this._run(
      () => {
        const library = this.services.library;
        const token = this.token;
        if (action === 'new')
          return afterCharacterCommit(
            library.create(getTokenDisplayName(token), { linkTokenId: token.id }),
            (id) => {
              token.characterSheetId = id;
            }
          );
        if (
          action === 'delete' &&
          this.root.ownerDocument.defaultView.confirm(
            'Delete this saved character? Export a JSON backup first if you may want it later.'
          )
        ) {
          return afterCharacterCommit(
            library.replace(this.characterId, getTokenDisplayName(token)),
            (id) => {
              token.characterSheetId = id;
            }
          );
        }
        if (action === 'export') this._exportFile();
        if (action === 'remove') return library.remove(this.characterId, button.dataset.instanceId);
        if (action === 'end-concentration') return library.endConcentration(this.characterId);
      },
      action === 'export'
        ? 'Backup ready. Copy the JSON if your host does not offer a download.'
        : 'Saved locally.'
    );
  }

  _deferRefresh(message) {
    if (['combat', 'noncombat'].includes(this.section)) return false;
    const active = this.root.ownerDocument.activeElement;
    if (!this.main.contains(active) || !active.matches('input,select,textarea')) return false;
    try {
      this.gameManager.token3DAdapter?.refreshMovementRange?.();
      this.healthBar.update(this.services.library.get(this.characterId));
      this.restControls.update(this.services.library.get(this.characterId), this.services.library);
      this._updateHistory(this.services.library.get(this.characterId));
      this.status.textContent = message;
      this.status.classList.remove('sheet-error');
    } catch (error) {
      this._failure(error, 'refreshCharacter');
    }
    return true;
  }

  _run(operation, message = 'Saved locally.', notify = true) {
    const token = this.token;
    const failure = (error) => {
      this._failure(error, 'changeCharacter');
      this._syncSavingControls();
      return false;
    };
    try {
      if (!this.services) throw new Error('Wait for character data to finish loading');
      if (notify && this.gameManager.campaignMapFailure) throw this.gameManager.campaignMapFailure;
      const execute = () => {
        if (this.disposed || this.token !== token)
          throw new Error('The character changed before the queued operation could run');
        return operation();
      };
      const result = notify
        ? queueCampaignOperation(this.gameManager, 'pointer', execute)
        : execute();
      const complete = () => {
        if (this.disposed || this.token !== token) return false;
        this.render();
        this.status.textContent = this.services.library.isSaving
          ? 'Saving remaining changes...'
          : message;
        this.status.classList.remove('sheet-error');
        if (notify) notifyCharacterChanged(this.gameManager, this.characterId, null, this);
        return true;
      };
      if (typeof result?.then === 'function') {
        this.status.textContent = 'Saving campaign character...';
        this._syncSavingControls();
        return result.then(complete).catch(failure);
      }
      return complete();
    } catch (error) {
      return failure(error);
    }
  }

  _syncSavingControls() {
    const combat = this.services?.combat;
    const busy =
      !!this.services?.library.isSaving ||
      !!(combat?.committing && (combat.active || combat.committing.token === this.token)) ||
      !!this.attackSeriesPlaying ||
      !!this.services?.playerGameplay?.commands.pending ||
      !!this.gameManager.campaignViewBusy ||
      !!this.gameManager.campaignMapFailure ||
      !!this.gameManager.inputCoordinator?.savedCharacterPending;
    this.imageEditor.setSaving(busy);
    this.root.setAttribute('aria-busy', String(busy));
    this.librarySelect.disabled =
      busy || this.services.sheetContext === 'library' || !!this.services.playerGameplay;
    for (const action of ['new', 'delete', 'import', 'export']) {
      this.root.querySelector(`[data-sheet-action="${action}"]`).disabled = busy;
    }
    this.healthBar.root.querySelector('[aria-label="Apply HP change"]').disabled = busy;
    const movementBusy = this.gameManager.token3DAdapter?.isMovementInProgress?.(this.token);
    const conditions = this.token ? getTokenConditions(this.token, this._renderCharacter) : [];
    for (const input of this.main.querySelectorAll(
      '[data-character-condition], [data-character-field^="fallTraits."]'
    )) {
      input.disabled =
        busy || !!movementBusy || !!this.gameManager.token3DAdapter?.isWallAttached?.(this.token);
      if (
        input.dataset.characterCondition === 'prone' &&
        conditions.includes('prone') &&
        (this.services.playerGameplay ||
          this.services.sheetContext === 'library' ||
          !this.services.combat.standingAvailability(this.token, this._renderCharacter).allowed)
      )
        input.disabled = true;
    }
    this._restrictContextControls();
    if (this._renderCharacter) {
      const carry = this._weaponCarry(this._renderCharacter);
      const weaponSelect = this.root.querySelector('[data-character-field="visualWeaponId"]');
      if (weaponSelect) weaponSelect.disabled = busy || carry?.drawn === true;
      for (const button of this.root.querySelectorAll(
        '[data-sheet-action="roll"][data-roll-kind="attack"],[data-weapon-item-id]'
      )) {
        const reason = this._weaponAttackReason(
          this._renderCharacter,
          carry,
          button.dataset.weaponItemId ?? button.dataset.key
        );
        if (reason) {
          button.disabled = true;
          button.title = reason;
        }
      }
    }
  }

  _restrictContextControls() {
    const libraryContext = this.services.sheetContext === 'library';
    const player = this.services.sessionRole === 'player';
    const worldPlayer = player && !!this.services.playerGameplay;
    if (!player && !libraryContext) return;
    for (const control of this.root.querySelectorAll(
      '[data-sheet-action="new"],[data-sheet-action="delete"],[data-sheet-action="import"],' +
        '[data-sheet-action="cast"],[data-sheet-action="use-action"],[data-sheet-action="stand-up"],' +
        '[data-sheet-action="roll"],[data-sheet-action="recent-roll"],[data-sheet-action="use-undo"],' +
        '[data-sheet-action="movement-squeezing"],' +
        '[data-sheet-action="movement-medium"],' +
        (worldPlayer
          ? ''
          : '[data-sheet-action="attack-series-finish"],[data-sheet-action="attack-damage"],') +
        (worldPlayer
          ? '[data-sheet-action="movement-mode"],[data-sheet-action="movement-style"]'
          : '[data-sheet-section="combat"],[data-sheet-section="noncombat"]') +
        (libraryContext ? ',[data-targeting-tag]' : '') +
        (player ? ',[data-character-condition],[data-character-field^="fallTraits."]' : '')
    )) {
      control.disabled = true;
      control.title = libraryContext
        ? 'Use the campaign roster to place this character before using gameplay actions.'
        : 'The host has not enabled this player gameplay command yet.';
    }
    if (worldPlayer) {
      const capability = this.services.playerGameplay.commands.availability('roll', this.token.id);
      const initiativeCapability = this.services.playerGameplay.commands.availability(
        'initiative.roll',
        this.token.id
      );
      const busy = this.root.getAttribute('aria-busy') === 'true';
      const editingLayout = !!this.main.querySelector('.sheet-layout-editing');
      for (const control of this.root.querySelectorAll(
        '[data-sheet-action="roll"]:not([data-roll-kind="attack"])'
      )) {
        const allowed =
          control.dataset.rollKind === 'initiative' ? initiativeCapability : capability;
        control.disabled = busy || editingLayout || !allowed.allowed;
        control.title = allowed.reason || allowed.code.replaceAll('-', ' ');
      }
      const actionCapability = this.services.playerGameplay.commands.availability(
        'action.use',
        this.token.id
      );
      const settingsCapability = this.services.playerGameplay.commands.availability(
        'movement.settings',
        this.token.id
      );
      const standCapability = this.services.playerGameplay.commands.availability(
        'stand',
        this.token.id
      );
      const undoCapability = this.services.playerGameplay.commands.availability(
        'action.undo',
        this.token.id
      );
      for (const control of this.root.querySelectorAll('[data-sheet-action="use-undo"]')) {
        control.disabled = busy || editingLayout || !undoCapability.allowed;
        control.title = undoCapability.reason || undoCapability.code.replaceAll('-', ' ');
      }
      for (const control of this.root.querySelectorAll('[data-sheet-action="stand-up"]')) {
        control.disabled = busy || !standCapability.allowed;
        control.title = standCapability.reason || standCapability.code.replaceAll('-', ' ');
      }
      for (const control of this.root.querySelectorAll(
        '[data-sheet-action="movement-mode"],[data-sheet-action="movement-style"],' +
          '[data-sheet-action="movement-squeezing"]'
      )) {
        control.disabled = busy || !settingsCapability.allowed;
        control.title = settingsCapability.reason || settingsCapability.code.replaceAll('-', ' ');
      }
      for (const control of this.root.querySelectorAll('[data-sheet-action="movement-medium"]')) {
        const capability = this.services.playerGameplay.commands.availability(
          `medium.${control.dataset.mediumAction}`,
          this.token.id
        );
        control.disabled = busy || !capability.allowed;
        control.title = capability.reason || capability.code.replaceAll('-', ' ');
      }
      const actions = new Set(
        this.services.playerGameplay.availableActions(this.token).map(({ id }) => id)
      );
      for (const control of this.root.querySelectorAll(
        '[data-sheet-action="use-action"],[data-sheet-action="cast"],[data-sheet-action="roll"][data-roll-kind="attack"]'
      )) {
        const actionId =
          control.dataset.actionId ||
          (control.dataset.instanceId
            ? `spell:${control.dataset.instanceId}`
            : `attack:${control.dataset.key}`);
        const allowed = actionCapability.allowed && actions.has(actionId);
        control.disabled = busy || editingLayout || !allowed;
        control.title = !actionCapability.allowed
          ? actionCapability.reason || actionCapability.code.replaceAll('-', ' ')
          : allowed
            ? 'The host verifies this action, its targets and resource costs.'
            : 'The host has not offered this action for the active character.';
      }
    }
  }

  async _openCompendium(entryId) {
    try {
      if (!this.onOpenCompendium) throw new Error('The compendium sidebar is not available');
      const opened = await this.onOpenCompendium(entryId);
      this.status.textContent =
        opened === false
          ? 'Could not open the compendium. See the sidebar for the error.'
          : 'Compendium opened in the sidebar.';
      this.status.classList.toggle('sheet-error', opened === false);
    } catch (error) {
      this._failure(error, 'openCompendium');
    }
  }

  _failure(error, operation) {
    this.status.textContent = error.message || 'Character operation failed';
    this.status.classList.add('sheet-error');
    new ErrorHandler().handle(error, ERROR_SEVERITY.WARNING, ERROR_CATEGORY.INPUT, {
      component: 'CharacterSheet',
      operation,
    });
    if (this.services && this.token?.characterSheetId) {
      try {
        this.render();
      } catch (renderError) {
        this.main.textContent = `Character data could not be displayed: ${renderError.message}. Stored data was not reset.`;
      }
    }
  }

  _exportFile() {
    const library = this.services.library;
    const character = library.get(this.characterId);
    const json = library.export(character.id);
    this.backupPanel.querySelector('h4').textContent = `JSON snapshot: ${character.name}`;
    this.backupPanel.hidden = false;
    this.backupText.value = json;
    this.backupText.focus();
    this.backupText.select();
    const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
    const link = this.root.ownerDocument.createElement('a');
    link.href = url;
    link.download = `${character.name.replace(/[^a-z0-9._-]/gi, '-') || 'character'}.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }

  async _importFile() {
    const file = this.fileInput.files?.[0];
    if (!file) return;
    try {
      if (file.size > CHARACTER_BACKUP_LIMIT)
        throw new Error('Character backups must be smaller than 4 MB');
      const text =
        typeof file.text === 'function'
          ? await file.text()
          : await new Promise((resolve, reject) => {
              const reader = new FileReader();
              reader.onload = () => resolve(reader.result);
              reader.onerror = () => reject(reader.error);
              reader.readAsText(file);
            });
      if (this.disposed || !this.token) return;
      const token = this.token;
      await this._run(
        () =>
          afterCharacterCommit(
            this.services.library.import(text, { linkTokenId: token.id }),
            (id) => {
              token.characterSheetId = id;
            }
          ),
        'Imported as a new saved character.'
      );
    } catch (error) {
      this._failure(error, 'importCharacter');
    } finally {
      this.fileInput.value = '';
    }
  }

  async _roll(data) {
    if (data.rollKind === 'attack') return performPlayAction(this, `attack:${data.key}`);
    try {
      const library = this.services.library;
      const character = library.get(this.characterId);
      const stats = library.stats(character.id);
      const key = data.key;
      let label = '';
      let expression = '';
      let check = true;
      if (data.rollKind === 'death') {
        label = 'Death saving throw (resolve successes and failures manually)';
        expression = '1d20';
      }
      if (data.rollKind === 'ability') {
        label = `${title(key)} check`;
        expression = `1d20${signed(stats.abilityModifiers[key])}`;
      }
      if (data.rollKind === 'save') {
        label = `${title(key)} save`;
        expression = `1d20${signed(stats.saves[key])}`;
      }
      if (data.rollKind === 'skill') {
        label = SKILLS.find((skill) => skill.id === key).name;
        expression = `1d20${signed(stats.skills[key])}`;
      }
      if (data.rollKind === 'initiative') {
        const request = initiativeRoll(library, character.id);
        return await rollForSheet(this, {
          expression: request.expression,
          label: request.label,
          check: true,
          initiative: true,
        });
      }
      if (['attack', 'damage', 'versatile'].includes(data.rollKind)) {
        const attack = stats.attacks.find((entry) => entry.itemId === key);
        if (!attack) throw new Error('Equip this weapon before rolling it');
        label = `${attack.name} ${data.rollKind}`;
        check = data.rollKind === 'attack';
        expression = check
          ? `1d20${signed(attack.attackBonus)}`
          : data.rollKind === 'damage'
            ? attack.damage
            : attack.versatileDamage;
      }
      if (data.rollKind.startsWith('spell-') || data.rollKind === 'healing') {
        const spell = library.spell(character.id, key, this.slotLevels.get(key));
        label = spell.entry.name;
        check = data.rollKind === 'spell-attack';
        expression = check
          ? `1d20${signed(spell.attackBonus)}`
          : data.rollKind === 'healing'
            ? spell.healing
            : spell.damage[Number(data.part)].notation;
      }
      if (!expression) throw new Error('This effect requires a manual roll');
      return await rollForSheet(this, {
        expression,
        check,
        ...(data.rollKind === 'save' ? { saveAbility: key } : {}),
        attack: data.rollKind === 'attack' || data.rollKind === 'spell-attack',
        label: `${character.name}: ${label}`,
      });
    } catch (error) {
      this.rollStatus.textContent = `Roll failed: ${error.message}`;
      this._failure(error, 'characterRoll');
      return null;
    }
  }
}
