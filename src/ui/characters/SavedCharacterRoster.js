import {
  CHARACTER_DEFINITIONS,
  DEFAULT_CHARACTER_ID,
  getCharacterDefinition,
  hasCharacterAppearanceProvider,
} from '../../config/CharacterCatalog.js';
import { escapeHtml as escape } from './escapeHtml.js';
import { notifyCharacterChanged } from './characterServices.js';
import { SavedCharacterSheets } from '../sessions/PlayerCharacterSheets.js';
import { CHARACTER_BACKUP_LIMIT } from '../../config/characters/CharacterImages.js';
import { GameErrors } from '../../utils/error/ErrorHandler.js';
import { reconcileContent } from './reconcileContent.js';
import { showConfirmation } from '../components/ConfirmationDialog.js';
import {
  SAVED_CHARACTER_DRAG_MIME,
  renderCharacterGroups,
  renderCharacterCard,
  rememberCharacterGroups,
} from './CharacterRosterContent.js';

export { SAVED_CHARACTER_DRAG_MIME };

export default class SavedCharacterRoster {
  constructor({ gameManager, services, onOpenPlaced, onSelectionChanged = () => {} }) {
    if (services.sessionRole === 'player' || services.library.store?.identity?.role === 'player')
      throw new Error('The campaign character roster is available only in the DM workspace');
    this.gm = gameManager;
    this.services = services;
    this.library = services.library;
    this.onOpenPlaced = onOpenPlaced;
    this.onSelectionChanged = onSelectionChanged;
    this.players = [];
    this.placementAreas = new Map();
    this.groupState = new Map();
    this.creationDialog = null;
    this.pending = false;
    this.disposed = false;
    this.root = document.createElement('div');
    this.root.className = 'saved-character-roster';
    this.root.innerHTML = `
      <div class="section-title">Existing Characters</div>
      <label>Find character<input type="search" aria-label="Search saved characters"></label>
      <button type="button" data-cancel-character-placement hidden>Cancel placement</button>
      <output role="status" aria-live="polite" aria-label="Saved character roster status"></output>
      <div data-saved-character-list></div>
      <div class="saved-character-authoring">
        <button type="button" class="primary-button" data-create-character>Create Character</button>
        <button type="button" data-import-character>Import JSON</button>
      </div>
      <input type="file" accept=".json,application/json" aria-label="Import saved character JSON" hidden>`;
    this.createForm = document.createElement('form');
    this.createForm.setAttribute('aria-label', 'Create character');
    this.createForm.innerHTML = `
          <label>Name<input name="name" aria-label="New saved character name" maxlength="160" required autocomplete="off"></label>
          <label>Creature type<select name="tokenAppearance" aria-label="Creature type" required></select></label>
          <label>Character<select name="characterKind" aria-label="Character type">
            <option value="pc">Player character</option><option value="npc">NPC</option>
          </select></label>
          <label data-npc-disposition hidden>Disposition<select name="disposition" aria-label="NPC disposition">
            <option value="neutral">Neutral</option><option value="friendly">Friendly</option><option value="hostile">Hostile</option>
          </select></label>
          <fieldset data-create-assignments><legend>Assign players</legend><div data-create-player-list></div></fieldset>
          <label>Player placement area<select name="placementMap" aria-label="New character placement area"></select></label>
          <output role="status" aria-live="polite" aria-label="Character creation status"></output>
          <button type="submit">Create</button>`;
    this.status = this.root.querySelector('output');
    this.list = this.root.querySelector('[data-saved-character-list]');
    this.search = this.root.querySelector('[type="search"]');
    this.importFile = this.root.querySelector('[type="file"]');
    this.createStatus = this.createForm.querySelector('output');
    this.search.addEventListener('input', () => this._refresh());
    this.createForm.addEventListener('submit', (event) => {
      event.preventDefault();
      this.createStatus.textContent = 'Creating...';
      this.status.textContent = 'Creating character...';
      void this._perform(async () => {
        const field = this.createForm.elements.namedItem('name');
        const choice = this.createForm.elements.namedItem('tokenAppearance').value.trim();
        const tokenAppearance = await this._prepareAppearance(choice);
        const id = await this.library.create(field.value, {
          tokenAppearance,
          characterKind: this.createForm.elements.namedItem('characterKind').value,
          disposition: this.createForm.elements.namedItem('disposition').value,
        });
        field.value = '';
        this._revealCharacter(id);
        notifyCharacterChanged(this.gm, id);
        try {
          for (const control of this.createForm.querySelectorAll('[data-create-player]:checked'))
            await this._assign(
              id,
              control.dataset.createPlayer,
              true,
              this.createForm.elements.namedItem('placementMap').value
            );
          await this._loadPlayers();
        } catch (error) {
          throw new Error('Character saved, but player assignment failed. Use Assign to retry.', {
            cause: error,
          });
        }
        this.status.textContent = 'Character created.';
      }).then((created) => {
        if (created) this.creationDialog?.finish(true);
      });
    });
    this.createForm.addEventListener('change', (event) => {
      if (event.target.name === 'characterKind')
        this.createForm.querySelector('[data-npc-disposition]').hidden =
          event.target.value !== 'npc';
    });
    this.root.addEventListener('click', (event) => {
      const button = event.target.closest('button');
      if (!button) return;
      if (button.hasAttribute('data-create-character')) {
        try {
          this._openCreation();
        } catch (error) {
          this._failure(error);
        }
        return;
      }
      if (button.hasAttribute('data-import-character')) {
        this.importFile.click();
        return;
      }
      if (button.hasAttribute('data-cancel-character-placement')) {
        this.gm.tokenManager.cancelSavedCharacterPlacement();
        this.status.textContent = 'Character placement canceled.';
        return;
      }
      const id = button.closest('[data-roster-character]')?.dataset.rosterCharacter;
      if (!id) return;
      if (button.dataset.rosterAction === 'open' || button.dataset.rosterAction === 'focus')
        void this._perform(() => this.open(id));
      else if (button.dataset.rosterAction === 'place') {
        void this._perform(async () => {
          const current = this.gm.placedTokens.find((token) => token.characterSheetId === id);
          if (current) {
            await this.onOpenPlaced(current);
            return;
          }
          const appearance = this._appearanceFor(id);
          if (!appearance) throw new Error('Choose a creature type before placement');
          this.gm.tokenManager.selectSavedCharacter(id, appearance);
          await this.gm.token3DAdapter.setSelectedToken(null);
          this.status.textContent = `Click a supported floor to place ${this.library.get(id).name}.`;
        });
      } else if (button.dataset.rosterAction === 'remove') {
        void this._perform(async () => {
          if (!this.gm.inputCoordinator?.removeToken)
            throw new Error('Character removal is not ready');
          await this.gm.sceneAutosave?.flush({ waitForScene: false });
          const token = this.gm.placedTokens.find((entry) => entry.characterSheetId === id);
          if (!token) throw new Error('This character is not placed on a map');
          // An older sheet may have its only model reference on the placed token.
          if (!this.library.get(id).tokenAppearance) {
            const tokenAppearance = this._appearanceFor(id);
            if (!tokenAppearance) throw new Error('This token has no creature type to save');
            await this.library.edit(id, { tokenAppearance });
            if (!this.gm.placedTokens.includes(token) || token.characterSheetId !== id)
              throw new Error('The character placement changed before removal');
          }
          this.gm.inputCoordinator.removeToken(token);
          await this.gm.sceneAutosave?.flush({ waitForScene: false });
          this.status.textContent = 'Removed from map.';
        });
      }
    });
    this.root.addEventListener('change', (event) => {
      const control = event.target;
      if (control.dataset.rosterAppearance)
        void this._perform(async () => {
          const id = control.dataset.rosterAppearance;
          const choice = control.value;
          control.value = '';
          const tokenAppearance = await this._prepareAppearance(choice);
          if (this._appearanceFor(id))
            throw new Error('This character already has a creature type');
          await this.library.edit(id, { tokenAppearance });
          notifyCharacterChanged(this.gm, id);
          this.status.textContent = 'Creature type saved. Choose Place or drag the character.';
        });
      else if (control.dataset.rosterDisposition)
        void this._perform(async () => {
          await this.library.edit(control.dataset.rosterDisposition, {
            disposition: control.value,
          });
          notifyCharacterChanged(this.gm, control.dataset.rosterDisposition);
        });
      else if (control.dataset.rosterPlayer)
        void this._perform(async () => {
          const id = control.closest('[data-roster-character]').dataset.rosterCharacter;
          await this._assign(
            id,
            control.dataset.rosterPlayer,
            control.checked,
            this.placementAreas.get(id) || ''
          );
          await this._loadPlayers();
          this.status.textContent = 'Assignment saved.';
        });
      else if (control.dataset.rosterPlacementArea) {
        const id = control.dataset.rosterPlacementArea;
        this.placementAreas.set(id, control.value);
        void this._perform(async () => {
          for (const player of this.players.filter(
            (entry) => !entry.revoked && entry.characterIds.includes(id)
          ))
            await this._setPlacementArea(id, player.id, control.value);
          this.status.textContent = control.value
            ? 'Player placement area saved.'
            : 'The DM will place this character.';
        });
      }
    });
    this.root.addEventListener('dragstart', (event) => {
      const card = event.target.closest('[data-roster-character]');
      if (!card?.draggable || this.pending || !event.dataTransfer) return;
      const id = card.dataset.rosterCharacter;
      this.gm.tokenManager.cancelSavedCharacterPlacement();
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData(
        SAVED_CHARACTER_DRAG_MIME,
        JSON.stringify({ characterId: id, appearance: this._appearanceFor(id) })
      );
    });
    this.importFile.addEventListener('change', () => {
      const file = this.importFile.files?.[0];
      if (!file) return;
      void this._perform(async () => {
        if (file.size > CHARACTER_BACKUP_LIMIT)
          throw new Error('Choose a character JSON backup smaller than 4 MB');
        const id = await this.library.import(await file.text());
        this._revealCharacter(id);
        notifyCharacterChanged(this.gm, id);
        await this.open(id);
        this.status.textContent = 'Character imported as a separate saved record.';
      }).finally(() => {
        this.importFile.value = '';
      });
    });
    this._sceneChanged = (event) => {
      if (event.detail?.gameManager !== this.gm) return;
      if (event.type === 'taverntable:characterChanged' && event.detail.origin !== this.savedSheets)
        this._refreshSheets();
      this._refresh();
    };
    this._selectionChanged = (event) => {
      if (event.detail?.gameManager !== this.gm) return;
      this.onSelectionChanged();
      this._refresh();
    };
    this._placementChanged = (event) => {
      if (event.detail?.gameManager !== this.gm) return;
      this.status.textContent = event.detail.message;
      this._refresh();
    };
    this._keyDown = (event) => {
      if (
        this.creationDialog ||
        event.key !== 'Escape' ||
        !this.gm.tokenManager.selectedSavedCharacterId
      )
        return;
      event.preventDefault();
      if (this.gm.inputCoordinator?.savedCharacterPending || this.gm.campaignViewBusy) {
        this.status.textContent = 'Placement is already in progress; wait for its save receipt.';
        return;
      }
      this.gm.tokenManager.cancelSavedCharacterPlacement();
      this.status.textContent = 'Character placement canceled.';
    };
  }

  attach(parent) {
    parent.append(this.root);
    for (const type of [
      'characterChanged',
      'tokenRemoved',
      'tokenNamesChanged',
      'campaignViewStateChanged',
    ])
      window.addEventListener(`taverntable:${type}`, this._sceneChanged);
    window.addEventListener('taverntable:tokenTypeChanged', this._selectionChanged);
    window.addEventListener('taverntable:savedCharacterPlacement', this._placementChanged);
    document.addEventListener('keydown', this._keyDown);
    this.unsubscribe = this.gm.sceneAutosave?.subscribe(() => this._refresh());
    this._refresh();
    void this._loadPlayers()
      .then(() => this._refresh())
      .catch((error) => this._failure(error));
    return this;
  }

  _openCreation() {
    if (this.disposed) throw new Error('The saved character roster is closed');
    if (this.pending) throw new Error('Finish the current character operation first');
    if (this.creationDialog?.root.isConnected) {
      this.createForm.elements.namedItem('name').focus();
      return;
    }
    this.createStatus.textContent = '';
    const modal = showConfirmation(
      `<section class="campaign-shell character-create-dialog">
        <header><h2 id="character-create-title">Create Character</h2>
          <button type="button" data-cancel>Close</button></header>
        <div data-character-create-form></div>
      </section>`,
      false,
      { attribute: 'data-character-create-dialog', titleId: 'character-create-title' }
    );
    this.creationDialog = modal;
    modal.root.querySelector('[data-character-create-form]').append(this.createForm);
    void modal.pending.then(() => {
      if (this.creationDialog !== modal) return;
      this.createForm.remove();
      this.creationDialog = null;
    });
    this._refresh();
    this.createForm.elements.namedItem('name').focus();
  }

  _revealCharacter(id) {
    this.search.value = '';
    const record = this.library.get(id);
    const groups =
      record.characterKind === 'npc' ? ['npc', `npc-${record.disposition ?? 'neutral'}`] : ['pc'];
    for (const group of groups) {
      this.groupState.set(group, true);
      const current = this.list.querySelector(`[data-character-group="${group}"]`);
      if (current) current.open = true;
    }
  }

  async open(id) {
    if (this.disposed) throw new Error('The saved character roster is closed');
    this.library.get(id);
    const placed = this.gm.placedTokens.find((token) => token.characterSheetId === id);
    if (placed) {
      const result = await this.onOpenPlaced(placed);
      this.status.textContent = `Opened ${this.library.get(id).name} on its existing sprite.`;
      return result;
    }
    if (!this.savedSheets)
      this.savedSheets = new SavedCharacterSheets({
        library: this.library,
        gameManager: this.gm,
        onChanged: (characterId) => {
          if (characterId) notifyCharacterChanged(this.gm, characterId, null, this.savedSheets);
          this._refresh();
        },
      });
    else this.savedSheets.refresh();
    const result = await this.savedSheets.open(id);
    this.status.textContent = `Opened saved character ${this.library.get(id).name}; no sprite was created.`;
    return result;
  }

  _refreshSheets() {
    if (!this.savedSheets || this.library.isSaving) return;
    try {
      this.savedSheets.refresh();
    } catch (error) {
      this._failure(error);
    }
  }

  async _prepareAppearance(choice) {
    const definition =
      getCharacterDefinition(choice) ||
      CHARACTER_DEFINITIONS.find((entry) => entry.label.toLowerCase() === choice.toLowerCase());
    if (!definition || !hasCharacterAppearanceProvider(definition.id, this.gm.modelAssetCache))
      throw new Error('Choose an available creature type');
    await this.gm.token3DAdapter?.prepareTokenAppearance?.(definition.id);
    return definition.id;
  }

  _appearanceFor(id) {
    const token = this.gm.placedTokens.find((entry) => entry.characterSheetId === id);
    const type = this.library.get(id).tokenAppearance || token?.type;
    if (!type) return null;
    const appearance = getCharacterDefinition(type)?.id;
    if (!appearance) throw new Error('This sprite has an unavailable token appearance');
    return appearance;
  }

  async _loadPlayers() {
    if (!this.library.store?.sessionCall) return;
    const state = await this.library.store.sessionCall('sessionInfo', [this.library.campaign.id]);
    if (this.disposed) return;
    this.players = state.players;
    for (const character of this.library.list()) {
      const areas = this.players
        .flatMap((player) => player.placementGrants || [])
        .filter((grant) => grant.characterId === character.id && grant.area)
        .map((grant) => grant.mapId);
      if (areas.length && areas.every((mapId) => mapId === areas[0]))
        this.placementAreas.set(character.id, areas[0]);
      else this.placementAreas.delete(character.id);
    }
  }

  async _assign(characterId, playerId, assigned, mapId) {
    await this.library.store.sessionCall('assignCharacter', [
      this.library.campaign.id,
      playerId,
      characterId,
      assigned,
    ]);
    if (
      assigned &&
      mapId &&
      !this.gm.placedTokens.some((token) => token.characterSheetId === characterId)
    )
      await this._setPlacementArea(characterId, playerId, mapId);
  }

  async _setPlacementArea(characterId, playerId, mapId) {
    if (mapId) {
      await this.gm.sceneAutosave?.flush();
      await this.library.store.sessionCall('grantPlacement', [
        this.library.campaign.id,
        playerId,
        characterId,
        { mapId, area: true },
      ]);
    } else {
      await this.library.store.sessionCall('revokePlacement', [
        this.library.campaign.id,
        playerId,
        characterId,
      ]);
    }
  }

  _assignmentControls(characterId) {
    return (
      this.players
        .filter((player) => !player.revoked)
        .map(
          (player) =>
            `<label><input type="checkbox" data-roster-player="${escape(player.id)}"
        ${player.characterIds.includes(characterId) ? 'checked' : ''}>${escape(player.name)}</label>`
        )
        .join('') || '<small>Add players in Settings.</small>'
    );
  }

  _areaOptions(selected = '') {
    const maps = this._maps();
    return `<option value="">DM places character</option>${maps
      .map(
        (map) =>
          `<option value="${escape(map.id)}" ${map.id === selected ? 'selected' : ''}>${escape(map.name)}</option>`
      )
      .join('')}`;
  }

  _maps() {
    if (this.gm.campaignWorld) return this.gm.campaignWorld.listMaps();
    if (this.library.savedScene == null) return [];
    const scene = JSON.parse(this.library.savedScene);
    if (scene.version === 3) return scene.maps.map(({ id, name }) => ({ id, name }));
    if (scene.grid) return [{ id: 'map-main', name: 'Main map' }];
    throw new Error('The saved campaign map is unavailable');
  }

  _refresh() {
    if (this.disposed) return;
    try {
      this.render();
    } catch (error) {
      this._failure(error);
    }
  }

  render() {
    const selected = this.gm.tokenManager.selectedSavedCharacterId;
    const term = this.search.value.trim().toLocaleLowerCase();
    const choices = CHARACTER_DEFINITIONS.filter((entry) =>
      hasCharacterAppearanceProvider(entry.id, this.gm.modelAssetCache)
    );
    const choiceSignature = choices.map((entry) => entry.id).join(',');
    const rows = this.library
      .list()
      .filter((character) =>
        `${character.name} ${character.classId}`.toLocaleLowerCase().includes(term)
      )
      .map((character) => {
        const placed = this.gm.placedTokens.filter(
          (token) => token.characterSheetId === character.id
        );
        const appearance = this._appearanceFor(character.id);
        const location = placed.length
          ? placed
              .map(
                (token) =>
                  this.gm.campaignWorld?.getMap(token.mapId || this.gm.campaignMapId || 'map-main')
                    .name || 'Current board'
              )
              .join(', ')
          : 'Not placed';
        const record = this.library.get(character.id);
        return {
          ...record,
          placed: placed.length,
          appearance,
          location,
        };
      });
    const maps = this._maps();
    const signature = JSON.stringify([
      rows,
      selected,
      choiceSignature,
      this.players,
      maps,
      [...this.placementAreas],
    ]);
    if (signature !== this.signature) {
      this.signature = signature;
      rememberCharacterGroups(this.list, this.groupState);
      const expanded = new Set(
        [...this.list.querySelectorAll('.saved-character-card[open]')].map(
          (card) => card.dataset.rosterCharacter
        )
      );
      const assigning = new Set(
        [...this.list.querySelectorAll('[data-character-assign][open]')].map(
          (details) => details.closest('[data-roster-character]').dataset.rosterCharacter
        )
      );
      const focused = this.list.contains(document.activeElement) ? document.activeElement : null;
      const markup = renderCharacterGroups(
        rows,
        (character) => {
          const ready =
            !!character.appearance &&
            hasCharacterAppearanceProvider(character.appearance, this.gm.modelAssetCache);
          const missing = !character.placed && !character.appearance;
          const picker = missing
            ? `<label>Creature type<select data-roster-appearance="${escape(character.id)}">
                <option value="" disabled selected>Choose a model to place</option>
                ${choices.map(({ id, label }) => `<option value="${escape(id)}">${escape(label)}</option>`).join('')}
              </select></label>`
            : '';
          return renderCharacterCard(character, {
            attributes: `data-roster-character="${escape(character.id)}" data-sheet-key="roster-character:${escape(character.id)}" data-placement-ready="${ready}"`,
            expanded: expanded.has(character.id),
            draggable: ready,
            content: `${character.placed ? `<small>${escape(character.location)}</small>` : picker}
          <div class="saved-character-actions">
            <button type="button" data-roster-action="open">Open sheet</button>
            <button type="button" data-roster-action="${character.placed ? 'focus' : 'place'}"
              ${ready ? '' : `data-static-disabled disabled title="${missing ? 'Choose a creature type first' : 'Token appearance unavailable'}"`}
              aria-pressed="${selected === character.id}">${character.placed ? 'Focus' : 'Place'}</button>
            ${character.placed ? '<button type="button" data-roster-action="remove">Remove from map</button>' : ''}
            <details data-character-assign ${assigning.has(character.id) ? 'open' : ''}><summary>Assign</summary>${this._assignmentControls(character.id)}
              <label>Placement area<select data-roster-placement-area="${escape(character.id)}">${this._areaOptions(this.placementAreas.get(character.id))}</select></label>
              ${
                character.characterKind === 'npc'
                  ? `<label>Disposition<select data-roster-disposition="${escape(character.id)}">
                ${['friendly', 'neutral', 'hostile'].map((value) => `<option value="${value}" ${value === character.disposition ? 'selected' : ''}>${value[0].toUpperCase() + value.slice(1)}</option>`).join('')}
              </select></label>`
                  : ''
              }
            </details>
          </div>`,
          });
        },
        this.groupState
      );
      reconcileContent(this.list, markup, focused);
    }
    const picker = this.createForm.elements.namedItem('tokenAppearance');
    if (picker.dataset.choices !== choiceSignature) {
      const current = picker.dataset.choices === undefined ? DEFAULT_CHARACTER_ID : picker.value;
      picker.innerHTML = `<option value="" disabled hidden>Choose a creature type</option>${choices
        .map((entry) => `<option value="${escape(entry.id)}">${escape(entry.label)}</option>`)
        .join('')}`;
      picker.value = choices.some((entry) => entry.id === current) ? current : '';
      picker.dataset.choices = choiceSignature;
    }
    const playersMarkup =
      this.players
        .filter((player) => !player.revoked)
        .map(
          (player) =>
            `<label><input type="checkbox" data-create-player="${escape(player.id)}">${escape(player.name)}</label>`
        )
        .join('') || '<small>Add players in Settings.</small>';
    const playerList = this.createForm.querySelector('[data-create-player-list]');
    if (playerList.dataset.players !== playersMarkup) {
      playerList.innerHTML = playersMarkup;
      playerList.dataset.players = playersMarkup;
    }
    const area = this.createForm.elements.namedItem('placementMap');
    const areaSignature = JSON.stringify(maps.map(({ id, name }) => [id, name]));
    if (area.dataset.maps !== areaSignature) {
      area.innerHTML = this._areaOptions(area.value);
      area.dataset.maps = areaSignature;
    }
    this.root.querySelector('[data-cancel-character-placement]').hidden = !selected;
    this._controls();
  }

  _controls() {
    const busy =
      this.pending ||
      this.library.isSaving ||
      this.gm.campaignViewBusy ||
      this.gm.campaignMapFailure ||
      this.gm.inputCoordinator?.savedCharacterPending ||
      this.gm.sceneAutosave?.ready === false;
    this.root.setAttribute('aria-busy', String(!!busy));
    for (const control of [
      ...this.root.querySelectorAll('button,select,input'),
      ...this.createForm.querySelectorAll('button,select,input'),
    ])
      control.disabled = !!busy || control.hasAttribute('data-static-disabled');
    for (const card of this.list.querySelectorAll('[data-roster-character]'))
      card.draggable = !busy && card.dataset.placementReady === 'true';
  }

  async _perform(operation) {
    if (this.disposed) {
      this._failure(new Error('The saved character roster is closed'));
      return false;
    }
    if (this.pending) {
      this._failure(new Error('Finish the current character operation first'));
      return false;
    }
    this.pending = true;
    this._controls();
    try {
      await operation();
      return true;
    } catch (error) {
      this._failure(error);
      return false;
    } finally {
      this.pending = false;
      this._refresh();
    }
  }

  _failure(error) {
    this.status.textContent = error.message;
    if (this.creationDialog) this.createStatus.textContent = error.message;
    GameErrors.input(error, { component: 'SavedCharacterRoster', operation: 'character' });
  }

  destroy() {
    if (this.disposed) return;
    this.disposed = true;
    this.creationDialog?.finish(false);
    this.createForm.remove();
    this.unsubscribe?.();
    for (const type of [
      'characterChanged',
      'tokenRemoved',
      'tokenNamesChanged',
      'campaignViewStateChanged',
    ])
      window.removeEventListener(`taverntable:${type}`, this._sceneChanged);
    window.removeEventListener('taverntable:tokenTypeChanged', this._selectionChanged);
    window.removeEventListener('taverntable:savedCharacterPlacement', this._placementChanged);
    document.removeEventListener('keydown', this._keyDown);
    this.savedSheets?.destroy();
    this.root.remove();
  }
}
