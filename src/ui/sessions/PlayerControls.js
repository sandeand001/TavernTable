import { GameErrors } from '../../utils/error/ErrorHandler.js';
import { hasCharacterAppearanceProvider } from '../../config/CharacterCatalog.js';
import { persistPlayerDiceColor, readPlayerDiceColor } from '../../config/PlayerDiceCatalog.js';
import DiceSettings from '../dice/DiceSettings.js';
import { dicePreferenceParticipant } from '../../config/DicePreferences.js';
import { escapeHtml as escape } from '../characters/escapeHtml.js';
import { reconcileContent } from '../characters/reconcileContent.js';
import { interiorConnectionLabel } from '../campaigns/InteriorConnectionLabels.js';
import {
  SAVED_CHARACTER_DRAG_MIME,
  renderCharacterGroups,
  renderCharacterCard,
  rememberCharacterGroups,
} from '../characters/CharacterRosterContent.js';

function setOptions(select, rows, value) {
  const signature = JSON.stringify(rows);
  if (select.dataset.options !== signature) {
    select.replaceChildren(
      ...rows.map(([id, name]) => {
        const option = document.createElement('option');
        option.value = id;
        option.textContent = name;
        return option;
      })
    );
    select.dataset.options = signature;
  }
  select.value = value || '';
  select.disabled = rows.length === 0;
}

export default class PlayerControls {
  constructor({
    identity,
    diceParticipantId = dicePreferenceParticipant(identity),
    library,
    gameManager = null,
    onObserver = () => {},
    onArea = () => {},
    onSheet = () => {},
    onReconnect = () => {},
    onSignOut = () => {},
    onRetry = () => {},
    onDice = null,
    onArrival = null,
    onPlace = null,
    onRetrieve = null,
    onDoor = null,
    onPassage = null,
  }) {
    if (identity.role !== 'player')
      throw new Error('Player controls require an authenticated player');
    this.library = library;
    this.groupState = new Map();
    this.gameManager = gameManager;
    document.body.dataset.sessionRole = 'player';
    this.diceColorSelect = document.querySelector('[data-dice-color]');
    if (this.diceColorSelect) {
      this.diceColorSelect.value = readPlayerDiceColor();
      this.diceColorChange = () => persistPlayerDiceColor(this.diceColorSelect.value);
      if (!this.diceColorSelect.dataset.boundDiceColor) {
        this.diceColorSelect.addEventListener('change', this.diceColorChange);
        this.diceColorSelect.dataset.boundDiceColor = 'player';
      } else {
        this.diceColorChange = null;
      }
    }
    this.hidden = [];
    const restricted = [
      ...document.querySelectorAll('[data-tab="biomes"],#biomes-panel'),
      document.getElementById('creature-content')?.closest('.section'),
    ].filter(Boolean);
    for (const element of restricted) {
      this.hidden.push([element, element.hidden, element.inert]);
      element.hidden = true;
      element.inert = true;
    }
    this.roster = document.getElementById('saved-character-roster');
    const settings = document.getElementById('settings-panel');
    if (!this.roster || !settings) throw new Error('The shared game player controls are missing');
    this.root = document.createElement('section');
    this.root.className = 'section player-session-controls';
    this.root.innerHTML = `<div class="section-title">Campaign &amp; session</div>
      <strong data-player-campaign></strong>
      <output aria-label="Player session status" role="status"></output>
      <label>Active character<select aria-label="Active character"></select></label>
      <output aria-label="Current location"></output>
      <label>Area<select aria-label="Location area"></select></label>
      <p data-player-observer-notice></p>
      <p data-player-passage-notice hidden>Use a doorway, stair or other access point, or the controls below, to travel with your active character.</p>
      <p data-player-sight-notice hidden>Zoom out to view authorized connected areas.</p>
      <div aria-label="Cavern passages" data-player-passages></div>
      <div aria-label="Nearby doors" data-player-doors></div>
      <div class="player-session-actions">
        <button type="button" data-player-reconnect>Reconnect</button>
        <button type="button" data-player-signout>Sign out</button>
        <button type="button" data-player-retry hidden>Retry uncertain command</button>
      </div>`;
    settings.prepend(this.root);
    this.diceSettings = new DiceSettings({
      participantId: diceParticipantId,
    });
    this.root.after(this.diceSettings.root);
    this.observer = this.root.querySelector('[aria-label="Active character"]');
    this.area = this.root.querySelector('[aria-label="Location area"]');
    this.status = this.root.querySelector('[aria-label="Player session status"]');
    this.retry = this.root.querySelector('[data-player-retry]');
    this.doors = this.root.querySelector('[data-player-doors]');
    this.passages = this.root.querySelector('[data-player-passages]');
    this.onDoor = onDoor;
    this.onPassage = onPassage;
    this.passageClick = (event) => {
      const button = event.target.closest('[data-player-passage]');
      if (!button || button.disabled || !this.onPassage) return;
      const rect = button.getBoundingClientRect();
      this.onPassage(button.dataset.playerPassage, { clientX: rect.left, clientY: rect.bottom });
    };
    this.passages.addEventListener('click', this.passageClick);
    this.doorClick = async (event) => {
      const button = event.target.closest('[data-player-door]');
      if (!button || button.disabled) return;
      try {
        const door = this.state.doors?.find(({ id }) => id === button.dataset.playerDoor);
        if (!door || !this.onDoor) throw new Error('The nearby door controls are unavailable');
        await this.onDoor(door.id, !door.open);
      } catch (error) {
        if (this.destroyed || this.accessEnded) return;
        this.status.textContent = error.message;
        GameErrors.input(error, { component: 'PlayerControls', operation: 'doorState' });
      }
    };
    this.doors.addEventListener('click', this.doorClick);
    this.root.querySelector('[data-player-reconnect]').addEventListener('click', onReconnect);
    this.root.querySelector('[data-player-signout]').addEventListener('click', onSignOut);
    this.retry.addEventListener('click', onRetry);
    this.observer.addEventListener('change', () => onObserver(this.observer.value));
    this.area.addEventListener('change', () => onArea(this.area.value));
    this.rosterClick = async (event) => {
      const id = event.target.closest('[data-assigned-character]')?.dataset.assignedCharacter;
      if (id) {
        onSheet(id);
        return;
      }
      const button = event.target.closest(
        '[data-player-arrival],[data-player-place],[data-player-retrieve],[data-player-activate]'
      );
      if (!button) return;
      try {
        const characterId = button.closest('[data-player-character]').dataset.playerCharacter;
        const grant = this.state.placementGrants?.find(
          (entry) => entry.characterId === characterId
        );
        const observer = this.state.observers.find((entry) => entry.characterId === characterId);
        if (button.hasAttribute('data-player-activate')) {
          if (!observer) throw new Error('This character has no authorized real observer');
          await onObserver(observer.id);
        } else if (button.hasAttribute('data-player-arrival')) {
          if (!grant || !onArrival)
            throw new Error('Ask the DM for an arrival grant for this character');
          await onArrival(grant.id);
        } else if (button.hasAttribute('data-player-place')) {
          if (!grant || !onPlace) throw new Error('The arrival placement controls are unavailable');
          await onPlace(characterId, this.library.get(characterId).tokenAppearance, grant.id);
        } else {
          if (!observer || !onRetrieve)
            throw new Error('Choose the real active assigned character before retrieval');
          await onRetrieve(observer.id);
        }
      } catch (error) {
        if (this.destroyed || this.accessEnded) return;
        this.status.textContent = error.message;
        GameErrors.input(error, { component: 'PlayerControls', operation: 'rosterCommand' });
      }
    };
    this.roster.addEventListener('click', this.rosterClick);
    this.rosterDrag = (event) => {
      const card = event.target.closest('[data-player-character]');
      if (!card?.draggable || !event.dataTransfer || this.accessEnded) return;
      const id = card.dataset.playerCharacter;
      const character = this.library.get(id);
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData(
        SAVED_CHARACTER_DRAG_MIME,
        JSON.stringify({
          characterId: id,
          appearance: character.tokenAppearance,
        })
      );
    };
    this.roster.addEventListener('dragstart', this.rosterDrag);
    this.placementResult = (event) => {
      if (event.detail?.gameManager !== this.gameManager || this.accessEnded) return;
      const status = this.roster.querySelector('[data-player-roster-status]');
      if (status) status.textContent = event.detail.message;
    };
    window.addEventListener('taverntable:savedCharacterPlacement', this.placementResult);
    this.diceButtons = [...document.querySelectorAll('[data-dice]')].map((button) => ({
      button,
      disabled: button.disabled,
      title: button.title,
    }));
    this.diceResult = document.querySelector('[data-dice-result]');
    this.diceNotice = document.createElement('p');
    this.diceNotice.setAttribute('role', 'status');
    this.diceResult?.insertAdjacentElement('afterend', this.diceNotice);
    this.onDice = onDice;
    this.diceClick = async (event) => {
      event.preventDefault();
      event.stopImmediatePropagation();
      try {
        if (!this.onDice) throw new Error('Host dice controls are not available');
        if (this.diceResult) this.diceResult.textContent = 'Waiting for the host roll...';
        await this.onDice(
          Number(event.currentTarget.dataset.sides),
          Number(document.querySelector('[data-dice-count]')?.value)
        );
      } catch (error) {
        if (this.diceResult) this.diceResult.textContent = error.message;
        GameErrors.input(error, { component: 'PlayerControls', operation: 'rollDice' });
      }
    };
    for (const { button } of this.diceButtons)
      button.addEventListener('click', this.diceClick, true);
  }

  update(state, { placementGrantId = null } = {}) {
    this.state = state;
    this.diceSettings.update(state.campaign);
    this.activeGrantId = placementGrantId;
    this.root.querySelector('[data-player-campaign]').textContent = state.campaign.name;
    this.root.querySelector('[aria-label="Current location"]').textContent =
      state.location?.name || 'No placed assigned character';
    setOptions(
      this.observer,
      state.observers.map(({ id, name }) => [id, name]),
      state.observerTokenId
    );
    setOptions(
      this.area,
      state.maps.map(({ id, name }) => [id, name]),
      state.view?.mode === 'placement-preview'
        ? state.view.id
        : state.publicScene?.presentation.mapId
    );
    if (state.view?.mode === 'placement-preview' || state.observerTokenId)
      this.area.disabled = true;
    if (this.commandPending || this.commandUncertain) {
      this.observer.disabled = true;
      this.area.disabled = true;
    }
    this.root.querySelector('[data-player-observer-notice]').textContent = state.observerTokenId
      ? 'Sight and camera follow the active assigned character. Select another assigned sprite or sheet to switch viewpoints.'
      : state.view?.mode === 'placement-preview'
        ? 'DM-granted arrival preview only. No character vision or movement budget is created.'
        : 'Assigned sheets remain available. Ask the DM for an arrival grant before placement.';
    this.root.querySelector('[data-player-passage-notice]').hidden =
      !state.observerTokenId ||
      !this.gameManager?.campaignWorld?.getLogicalPassages?.(this.gameManager.campaignMapId)
        ?.length;
    this.root.querySelector('[data-player-sight-notice]').hidden =
      !state.observerTokenId || !(state.publicScene?.glimpses?.length > 0);
    this.updateRoster();
    this.status.textContent = this.commandPending
      ? 'Waiting for the host command and its visual checkpoint...'
      : this.commandStateError?.message || `${state.profile.name} - Connected`;
    this.updateDiceControls();
    this.updateDoorControls();
    this.updatePassageControls();
  }

  updatePassageControls() {
    const world = this.gameManager?.campaignWorld;
    const mapId = this.gameManager?.campaignMapId;
    const passages = mapId ? world?.getLogicalPassages?.(mapId) || [] : [];
    const disabled =
      this.commandPending ||
      this.commandUncertain ||
      this.library.isSaving ||
      this.accessEnded ||
      !this.state?.observerTokenId ||
      !this.onPassage;
    const markup = passages
      .map((passage) => {
        const label = interiorConnectionLabel(passage);
        return `<button type="button" data-player-passage="${escape(passage.id)}" ${disabled ? 'disabled' : ''}>${escape(label)}</button>`;
      })
      .join('');
    reconcileContent(
      this.passages,
      markup,
      this.passages.contains(document.activeElement) ? document.activeElement : null
    );
  }

  updateDoorControls() {
    if (!this.state) return;
    const busy = this.commandPending || this.commandUncertain || this.library.isSaving;
    const disabled = busy || this.accessEnded || !this.state.observerTokenId || !this.onDoor;
    const markup = (this.state.doors || [])
      .map(
        (door) =>
          `<button type="button" data-player-door="${escape(door.id)}"
        ${disabled || door.locked ? 'disabled' : ''}
        title="${escape(door.locked ? 'Locked by the DM. Ask the DM to unlock it.' : this.commandUncertain ? this.commandStateError?.message || 'Resolve the uncertain host command before using a door.' : busy ? 'Wait for the current host change to finish.' : 'Use this nearby visible door.')}">
        ${
          door.control?.kind === 'portcullis'
            ? `${door.open ? 'Lower' : 'Raise'} gate`
            : `${door.open ? 'Close' : 'Open'} ${escape(door.name)}`
        }${door.locked ? ' (locked)' : ''}
      </button>`
      )
      .join('');
    reconcileContent(
      this.doors,
      markup,
      this.doors.contains(document.activeElement) ? document.activeElement : null
    );
  }

  updateRoster() {
    if (!this.state || this.accessEnded) return;
    const state = this.state;
    const busy = this.commandPending || this.commandUncertain || this.library.isSaving;
    const combat = !!state.gameplay.turn?.active;
    if (!Array.isArray(state.profile.characterIds))
      throw new Error('Refresh the player character assignments');
    const assigned = new Set(state.profile.characterIds);
    const characters = this.library
      .list()
      .filter((character) => assigned.has(character.id))
      .map((character) => this.library.get(character.id));
    const expanded = new Set(
      [...this.roster.querySelectorAll('.saved-character-card[open]')].map(
        (card) => card.dataset.playerCharacter
      )
    );
    rememberCharacterGroups(this.roster, this.groupState);
    const markup = `<div class="section-title">Existing Characters</div>
      <output data-player-roster-status role="status"></output>
      ${renderCharacterGroups(
        characters,
        (character) => {
          const observer = state.observers.find((entry) => entry.characterId === character.id);
          const grant = state.placementGrants?.find((entry) => entry.characterId === character.id);
          const appearance = character.tokenAppearance;
          const appearanceAvailable = hasCharacterAppearanceProvider(
            appearance,
            this.gameManager?.modelAssetCache
          );
          const active = observer?.id === state.observerTokenId;
          const removal = state.gameplay.ownedTokens.find((token) => token.tokenId === observer?.id)
            ?.availability.remove;
          const ready =
            !busy &&
            !combat &&
            state.gameplay.commands.includes('place') &&
            !!grant &&
            appearanceAvailable &&
            !observer &&
            this.gameManager?.campaignMapId === grant.mapId;
          const reason =
            this.commandStateError?.message ||
            (combat
              ? 'Only the DM may place or retrieve sprites during combat.'
              : !grant
                ? 'The DM must designate a placement area.'
                : !appearance
                  ? 'This character needs a saved token type.'
                  : !appearanceAvailable
                    ? this.gameManager?.modelAssetCache?.characterPackError ||
                      'Protected character models require account or local access.'
                    : 'Open the designated area.');
          return renderCharacterCard(character, {
            attributes: `data-player-character="${escape(character.id)}" data-sheet-key="player-character:${escape(character.id)}" title="${ready ? 'Drag onto the map' : escape(reason)}"`,
            expanded: expanded.has(character.id),
            draggable: ready,
            content: `<div class="saved-character-actions">
          <button type="button" data-assigned-character="${escape(character.id)}">Open sheet</button>
          ${
            observer
              ? `
            <button type="button" data-player-activate="${escape(character.id)}" ${busy || active ? 'disabled' : ''}>Focus</button>
            <button type="button" data-player-retrieve="${escape(character.id)}" ${busy || !active || !removal?.allowed ? 'disabled' : ''}
              title="${escape(removal?.reason || (active ? removal?.code || 'Host retrieval eligibility unavailable' : 'Focus this character first'))}">Remove from map</button>`
              : `<button type="button" data-player-arrival="${escape(character.id)}" ${busy || combat || !grant ? 'disabled' : ''} title="${escape(reason)}">View area</button>
            <button type="button" data-player-place="${escape(character.id)}" ${ready ? '' : 'disabled'} title="${escape(reason)}">Place</button>`
          }
        </div>`,
          });
        },
        this.groupState
      )}`;
    const focused = this.roster.contains(document.activeElement) ? document.activeElement : null;
    reconcileContent(this.roster, markup, focused);
  }

  endAccess({ clearPrivate = false } = {}) {
    this.accessEnded = true;
    if (clearPrivate) {
      this.root.querySelector('[data-player-campaign]').textContent = 'Player access ended';
      this.root.querySelector('[aria-label="Current location"]').textContent = '';
      this.state = null;
    }
    this.roster.textContent = 'Player access ended. Reconnect with a valid invitation.';
    this.observer.replaceChildren();
    this.area.replaceChildren();
    this.observer.disabled = true;
    this.area.disabled = true;
    this.root.querySelector('[data-player-observer-notice]').textContent =
      'Character viewpoints are unavailable until you reconnect.';
    this.root.querySelector('[data-player-passage-notice]').hidden = true;
    this.root.querySelector('[data-player-sight-notice]').hidden = true;
    this.updateDiceControls();
    this.updateRoster();
    this.doors.replaceChildren();
    this.passages.replaceChildren();
  }

  updateCommandState(commands) {
    this.commandPending = commands.pending;
    this.commandStateError = commands.stateError;
    this.commandUncertain = commands.canRetry || !!commands.stateError;
    this.retry.hidden = !commands.canRetry;
    this.retry.disabled = commands.pending;
    this.root.querySelector('[data-player-reconnect]').disabled =
      commands.pending || this.library.isSaving;
    this.root.querySelector('[data-player-signout]').disabled =
      commands.pending || this.library.isSaving;
    this.observer.disabled =
      commands.pending ||
      this.commandUncertain ||
      !this.state?.observers.length ||
      this.accessEnded;
    this.area.disabled =
      commands.pending ||
      this.commandUncertain ||
      !this.state?.maps.length ||
      this.state.view?.mode === 'placement-preview' ||
      this.accessEnded;
    if (commands.pending)
      this.status.textContent = 'Waiting for the host command and its visual checkpoint...';
    else if (commands.failure) this.status.textContent = commands.failure.message;
    else if (commands.stateError) this.status.textContent = commands.stateError.message;
    this.updateDiceControls();
    this.updateRoster();
    this.updateDoorControls();
    this.updatePassageControls();
  }

  updateDiceControls() {
    const state = this.state;
    const owned = state?.gameplay.ownedTokens.find(
      (token) => token.tokenId === state.observerTokenId
    );
    const capability = owned?.availability.roll;
    const supported = !!state?.gameplay.commands.includes('roll') && !!this.onDice;
    const allowed =
      supported && capability?.allowed === true && !this.accessEnded && !this.commandUncertain;
    const reason = this.accessEnded
      ? 'Player access ended. Reconnect before rolling.'
      : this.commandUncertain
        ? this.commandStateError?.message ||
          'Resolve the uncertain host command with same-ID retry or reconnect before rolling.'
        : !state?.observerTokenId
          ? 'Choose a placed assigned character before rolling.'
          : !supported || !capability
            ? 'The host has not provided roll eligibility yet.'
            : capability.reason || capability.code.replaceAll('-', ' ');
    for (const { button } of this.diceButtons) {
      button.disabled = this.commandPending || !allowed;
      button.title = allowed ? 'The host resolves the roll.' : reason;
      button.setAttribute('aria-disabled', String(button.disabled));
    }
    this.diceNotice.textContent = allowed ? '' : reason;
  }

  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    this.roster.removeEventListener('click', this.rosterClick);
    this.roster.removeEventListener('dragstart', this.rosterDrag);
    window.removeEventListener('taverntable:savedCharacterPlacement', this.placementResult);
    this.doors.removeEventListener('click', this.doorClick);
    this.passages.removeEventListener('click', this.passageClick);
    for (const { button, disabled, title } of this.diceButtons) {
      button.removeEventListener('click', this.diceClick, true);
      button.disabled = disabled;
      button.title = title;
    }
    this.diceNotice.remove();
    this.diceSettings.destroy();
    if (this.diceColorChange)
      this.diceColorSelect.removeEventListener('change', this.diceColorChange);
    for (const [element, hidden, inert] of this.hidden) {
      element.hidden = hidden;
      element.inert = inert;
    }
    this.root.remove();
  }
}
