import { escapeHtml as escape } from '../characters/escapeHtml.js';
import { GameErrors } from '../../utils/error/ErrorHandler.js';

export default class CampaignSharingPanel {
  constructor({ workspace, campaignId }) {
    this.campaignId = campaignId;
    this.store = workspace.store;
    this.view = null;
    this.writing = false;
    this.arrivalMaps = [];
    this.closeOnPageHide = () => this.destroy();
    this.root = document.createElement('section');
    this.root.className = 'campaign-picker campaign-sharing';
    this.root.setAttribute('role', 'dialog');
    this.root.setAttribute('aria-modal', 'true');
    this.root.setAttribute('aria-label', 'Players and sharing');
    this.root.innerHTML = `<div class="campaign-shell">
      <header class="campaign-sharing-header">
        <div class="campaign-sharing-heading">
          <h2>Players and sharing</h2>
          <button type="button" data-close-sharing>Close</button>
        </div>
        <output role="status" aria-label="Player sharing status"></output>
        <output role="status" aria-label="Player list status"></output>
        <button type="button" data-refresh-sharing hidden>Refresh player list</button>
      </header>
      <div class="campaign-sharing-body">
        <section class="campaign-sharing-card">
          <h3>Private invitations</h3>
          <form data-create-invite>
            <label>Player name<input aria-label="Player name" maxlength="80" required autocomplete="off"></label>
            <button type="submit">Create private invitation</button>
          </form>
          <label class="campaign-sharing-result" data-invite-result hidden>
            Private player link for <strong data-invite-name></strong>
            <input aria-label="Private player link" readonly>
          </label>
          <p>Copy the private link before closing. If you have closed it, use New private link for that player.</p>
        </section>
        <section>
          <h3>Campaign players</h3>
          <div class="campaign-sharing-list" data-player-list></div>
        </section>
        <section>
          <h3>Location access</h3>
          <p>Placing or moving an assigned character grants that player access to the character's location and its connected areas.
          Internal rooms and floors do not need individual publication. Separate locations do not interact physically.</p>
          <p>The host checks assigned-character commands. The DM grants arrival destinations and starts or advances turns;
          players may end their own active turn. Sprite placement and retrieval by players are available only outside combat.</p>
        </section>
      </div>
    </div>`;
    this.status = this.root.querySelector('[aria-label="Player sharing status"]');
    this.listStatus = this.root.querySelector('[aria-label="Player list status"]');
    this.list = this.root.querySelector('[data-player-list]');
    this.closeButton = this.root.querySelector('[data-close-sharing]');
    this.refreshButton = this.root.querySelector('[data-refresh-sharing]');
    this.createForm = this.root.querySelector('[data-create-invite]');
    this.name = this.createForm.querySelector('input');
    this.linkResult = this.root.querySelector('[data-invite-result]');
    this.linkName = this.linkResult.querySelector('[data-invite-name]');
    this.link = this.linkResult.querySelector('input');

    this.createForm.addEventListener('submit', (event) => {
      event.preventDefault();
      void this._issueInvitation(this.name.value);
    });
    this.root.addEventListener('change', (event) => {
      const control = event.target;
      if (control.matches('input[data-assign-character]:enabled'))
        void this._write(
          'assignCharacter',
          [control.dataset.playerId, control.dataset.assignCharacter, control.checked],
          'Updating character assignment...',
          () => {
            this.status.textContent = 'Character assignment updated.';
          }
        );
    });
    this.root.addEventListener('submit', (event) => {
      const form = event.target.closest('[data-arrival-character]');
      if (!form) return;
      event.preventDefault();
      void this._grantArrival(form);
    });
    this.root.addEventListener('click', (event) => {
      const button = event.target.closest('button');
      if (!button || button.disabled) return;
      if (button === this.closeButton) this.destroy();
      else if (button === this.refreshButton) void this._refresh();
      else if (button.dataset.revokePlayer && this._canWrite()) {
        const id = button.dataset.revokePlayer;
        if (id === this.invitedPlayerId) this._clearLink();
        void this._write('revokeInvite', [id], 'Revoking player access...', () => {
          this.status.textContent = 'Player access revoked.';
        });
      } else if (button.dataset.reissuePlayer)
        void this._issueInvitation(button.dataset.playerName, button.dataset.reissuePlayer);
    });
    this.root.addEventListener('keydown', (event) => {
      event.stopPropagation();
      if (event.key === 'Escape') {
        event.preventDefault();
        this.destroy();
      } else if (event.key === 'Tab') {
        const controls = [
          ...this.root.querySelectorAll('button:enabled,input:enabled,select:enabled'),
        ].filter((control) => !control.closest('[hidden]'));
        const active = document.activeElement;
        const first = controls[0];
        const last = controls.at(-1);
        if (event.shiftKey ? active === first : active === last) {
          event.preventDefault();
          (event.shiftKey ? last : first).focus();
        }
      }
    });
  }

  get busy() {
    return this.writing || !!this.view?.reading;
  }

  _canWrite() {
    return !!this.view?.rosterReady && !this.busy;
  }

  _issueInvitation(playerName, playerId = null) {
    if (!this._canWrite()) return;
    this._clearLink();
    const name = playerName.trim();
    if (!name || name.length > 80) {
      this._inputError(new Error('Enter a player name of at most 80 characters.'), 'playerName');
      if (!playerId) this.name.focus();
      return;
    }
    return this._write(
      'createInvite',
      [{ name, ...(playerId ? { playerId } : {}) }],
      playerId ? 'Replacing the private link...' : 'Creating the player and private link...',
      (invitation) => {
        this._showInvite(invitation);
        if (!playerId) this.name.value = '';
      }
    );
  }

  _grantArrival(form) {
    if (!this._canWrite()) return;
    if (this.store.identity?.role !== 'dm') {
      this._inputError(new Error('Only the authenticated DM can issue arrival grants'), 'arrival');
      return;
    }
    const mapId = form.querySelector('[data-arrival-map]').value;
    const map = this.arrivalMaps.find((entry) => entry.id === mapId);
    const gridX = form.querySelector('[data-arrival-x]').valueAsNumber;
    const gridY = form.querySelector('[data-arrival-y]').valueAsNumber;
    if (
      !map ||
      !Number.isInteger(gridX) ||
      !Number.isInteger(gridY) ||
      gridX < 0 ||
      gridY < 0 ||
      gridX >= map.grid.cols ||
      gridY >= map.grid.rows
    ) {
      this._inputError(
        new Error('Choose an existing arrival area and a valid zero-based column/row'),
        'arrival'
      );
      return;
    }
    return this._write(
      'grantPlacement',
      [form.dataset.arrivalPlayer, form.dataset.arrivalCharacter, { mapId, gridX, gridY }],
      'Granting the arrival destination...',
      () => {
        this.status.textContent =
          'Arrival destination granted. The player can preview and place the saved character outside combat.';
      }
    );
  }

  _showInvite(invitation) {
    const { id, name, invite } = invitation ?? {};
    if (![id, name, invite].every((value) => typeof value === 'string' && value.trim()))
      throw new Error('The local host returned an incomplete invitation receipt');
    const host = this.store.publicOrigin || location.origin;
    const link = new URL('player.html', host + '/');
    link.hash = `invite=${invite}`;
    this.invitedPlayerId = id;
    this.linkName.textContent = name;
    this.link.value = link.href;
    this.linkResult.hidden = false;
    this.status.textContent = `Private link created for ${name}. Reissuing or revoking invalidates earlier access.`;
    this.link.focus();
    this.link.select();
  }

  _clearLink() {
    this.invitedPlayerId = null;
    this.linkResult.hidden = true;
    this.linkName.textContent = '';
    this.link.value = '';
  }

  open() {
    if (this.view) {
      if (!this.root.contains(document.activeElement)) this.closeButton.focus();
      return;
    }
    this.view = {
      previousFocus: document.activeElement,
      previousInert: new Map(
        [...document.body.children].map((element) => [element, !!element.inert])
      ),
      rosterReady: false,
      reading: false,
    };
    for (const element of this.view.previousInert.keys()) element.inert = true;
    document.body.append(this.root);
    window.addEventListener('pagehide', this.closeOnPageHide, { once: true });
    this.closeButton.focus();
    if (this.writing) {
      this.status.textContent = 'Waiting for the previous sharing request to finish...';
      this._controls();
    } else return this._refresh();
  }

  async _refresh() {
    const view = this.view;
    if (!view || this.busy) return;
    view.reading = true;
    view.rosterReady = false;
    this.refreshButton.hidden = true;
    this.listStatus.textContent = 'Refreshing player list...';
    this._controls();
    try {
      const [state, board] = await Promise.all([
        this.store.sessionCall('sessionInfo', [this.campaignId]),
        this.store.sessionCall('readCharacters', [this.campaignId]),
      ]);
      if (this.view !== view) return;
      const scene = board.scene === null ? null : JSON.parse(board.scene);
      this.arrivalMaps = !scene
        ? []
        : scene.version === 3
          ? scene.maps
          : [{ id: 'map-main', name: 'Main map', grid: scene.grid }];
      this._renderPlayers(state);
      view.rosterReady = true;
      this.listStatus.textContent = '';
    } catch (error) {
      if (this.view !== view) return;
      this.listStatus.textContent = `Could not refresh the player list: ${error.message}`;
      this.refreshButton.hidden = false;
      GameErrors.input(error, { component: 'CampaignSharingPanel', operation: 'refresh' });
    } finally {
      view.reading = false;
      if (this.view === view) this._controls();
    }
  }

  _renderPlayers(state) {
    this.list.innerHTML =
      state.players
        .map(
          (player) =>
            `<article class="campaign-sharing-card"><h3>${escape(player.name)}${player.revoked ? ' (revoked)' : ''}</h3>
      <div class="campaign-row-actions">
      <button type="button" data-reissue-player="${escape(player.id)}" data-player-name="${escape(player.name)}">New private link</button>
      <button type="button" data-revoke-player="${escape(player.id)}">Revoke access</button>
      </div>
      <fieldset><legend>Assigned saved characters</legend>${
        state.characters
          .map(
            (character) =>
              `<label><input type="checkbox" data-assign-character="${escape(character.id)}"
        data-player-id="${escape(player.id)}" ${player.characterIds.includes(character.id) ? 'checked' : ''}
        ${player.revoked ? 'data-static-disabled disabled' : ''}>${escape(character.name)}</label>`
          )
          .join('') || '<p>Create or load a saved character before assigning it.</p>'
      }</fieldset>
      <section><h4>DM arrival grants</h4>
      <p>The host checks floor support and occupancy. Grants do not place sprites or reset character data.</p>
      ${state.characters
        .filter((character) => player.characterIds.includes(character.id))
        .map((character) =>
          this.arrivalMaps.length && !player.revoked
            ? `
        <form data-arrival-player="${escape(player.id)}" data-arrival-character="${escape(character.id)}">
          <strong>${escape(character.name)}</strong>
          <label>Arrival area<select data-arrival-map aria-label="Arrival area for ${escape(character.name)}">
            ${this.arrivalMaps.map((map) => `<option value="${escape(map.id)}">${escape(map.name)}</option>`).join('')}
          </select></label>
          <label>Column (zero-based)<input type="number" min="0" step="1" value="0" required data-arrival-x></label>
          <label>Row (zero-based)<input type="number" min="0" step="1" value="0" required data-arrival-y></label>
          <button type="submit">Grant arrival destination</button>
        </form>`
            : '<p>Open and save the campaign board and keep the assignment active before granting an arrival.</p>'
        )
        .join('')}</section></article>`
        )
        .join('') || '<p>No player invitations yet.</p>';
  }

  async _write(operation, args, progress, onSaved) {
    if (!this._canWrite()) return;
    const view = this.view;
    this.writing = true;
    this.status.textContent = progress;
    this._controls();
    let acknowledged = false;
    try {
      const result = await this.store.sessionCall(operation, [this.campaignId, ...args]);
      acknowledged = true;
      if (this.view === view) onSaved(result);
      else if (this.view)
        this.status.textContent = 'The previous change was saved. Check the player list.';
    } catch (error) {
      if (this.view) {
        const rejected = error.status >= 400 && error.status < 500 && error.status !== 408;
        this.status.textContent = acknowledged
          ? 'The host accepted the change, but its result could not be displayed. Check the player list before trying again.'
          : rejected
            ? this.view === view
              ? error.message
              : 'The host rejected the previous sharing request.'
            : 'Could not confirm the change. Check the refreshed player list before trying again.';
      }
      GameErrors.input(error, { component: 'CampaignSharingPanel', operation });
    } finally {
      this.writing = false;
      // Reconcile the current view, never the dismissed request's draft or link.
      if (this.view) await this._refresh();
    }
  }

  _inputError(error, operation) {
    this.status.textContent = error.message;
    GameErrors.input(error, { component: 'CampaignSharingPanel', operation });
  }

  _controls() {
    for (const control of this.root.querySelectorAll('input,button,select')) {
      if (control === this.closeButton || control === this.link) continue;
      control.disabled =
        control === this.refreshButton
          ? this.busy
          : !this._canWrite() || control.hasAttribute('data-static-disabled');
    }
    this.list.setAttribute('aria-busy', String(!!this.view?.reading));
    if (
      this.view &&
      (!this.root.contains(document.activeElement) || document.activeElement.disabled)
    )
      this.closeButton.focus();
  }

  destroy() {
    if (!this.view) return;
    const { previousInert, previousFocus } = this.view;
    this.view = null;
    this._clearLink();
    this.createForm.reset();
    this.status.textContent = '';
    this.listStatus.textContent = '';
    this.list.replaceChildren();
    this.arrivalMaps = [];
    this.refreshButton.hidden = true;
    window.removeEventListener('pagehide', this.closeOnPageHide);
    this.root.remove();
    for (const [element, inert] of previousInert) element.inert = inert;
    if (previousFocus?.isConnected) previousFocus.focus();
  }
}
