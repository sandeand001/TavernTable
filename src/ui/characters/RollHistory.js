import { reconcileContent } from './reconcileContent.js';
import { escapeHtml as escape } from './escapeHtml.js';
import { rollSummaryMarkup } from '../dice/rollSummary.js';

const CLEARED_HISTORY_PREFIX = 'taverntable.character-sheet.cleared-history.v1:';

function historyViewKey({ character, campaignId, viewerId }) {
  return CLEARED_HISTORY_PREFIX + JSON.stringify([campaignId, viewerId, character.id]);
}

function withoutCharacterName(text, name) {
  const prefix = `${name}: `;
  return text.startsWith(prefix) ? text.slice(prefix.length) : text;
}

function resultMarkup(result, label, name) {
  return result
    ? rollSummaryMarkup(
        { ...result, breakdown: withoutCharacterName(result.breakdown, name) },
        label
      )
    : escape(label);
}

export default class RollHistory {
  constructor({ onError }) {
    this.onError = onError;
    this.filter = 'all';
    this.context = null;
    this.storageKey = null;
    this.cleared = new Set();
    this.pending = new Set();
    this.root = document.createElement('aside');
    this.root.className = 'sheet-history-rail';
    this.root.setAttribute('aria-label', 'Recent action rolls');
    this.root.hidden = true;
    this.root.innerHTML = `
      <details class="sheet-history-disclosure" data-sheet-disclosure="history" open>
      <summary><h4>Recent uses &amp; follow-up rolls</h4></summary>
      <header class="sheet-history-header">
        <div class="sheet-history-filters" role="group" aria-label="History filter">
          <button type="button" data-history-filter="all" aria-pressed="true">All rolls</button>
          <button type="button" data-history-filter="turn" aria-pressed="false">This turn</button>
        </div>
        <div class="sheet-history-actions" role="group" aria-label="Manage roll history" hidden>
          <button type="button" data-history-clear title="Hide existing entries in this browser without deleting them">Clear history</button>
          <button type="button" data-history-restore hidden>Show cleared history</button>
        </div>
        <output class="sheet-history-meta sheet-history-status" role="status"></output>
      </header>
      <div class="sheet-history-list"></div></details>`;
    this.list = this.root.querySelector('.sheet-history-list');
    this.filters = this.root.querySelectorAll('[data-history-filter]');
    this.actions = this.root.querySelector('.sheet-history-actions');
    this.clearButton = this.root.querySelector('[data-history-clear]');
    this.restoreButton = this.root.querySelector('[data-history-restore]');
    this.status = this.root.querySelector('.sheet-history-status');
    this.root.addEventListener('click', (event) => {
      if (!this.context || this.context.unavailable) return;
      const filter = event.target.closest('[data-history-filter]')?.dataset.historyFilter;
      try {
        if (filter) {
          if (!['all', 'turn'].includes(filter))
            throw new Error('Choose a supported history filter');
          this.filter = filter;
        } else if (event.target === this.clearButton && !this.clearButton.disabled) {
          const { session, token, character } = this.context;
          this._saveCleared(
            session.history(token, 'all', character).map(({ sequence }) => sequence)
          );
        } else if (event.target === this.restoreButton && !this.restoreButton.hidden) {
          this._saveCleared([]);
        } else return;
        this._render();
        this.list.scrollTop = 0;
        if (event.target === this.clearButton) this.restoreButton.focus();
        if (event.target === this.restoreButton) this.clearButton.focus();
      } catch (error) {
        this.onError(error);
      }
    });
    this.storageChanged = ({ key }) => {
      if (!this.storageKey || (key !== null && key !== this.storageKey)) return;
      this._loadCleared();
      this._render();
    };
    window.addEventListener('storage', this.storageChanged);
  }

  // -- Context and lifecycle --
  update(context) {
    this.context = context;
    this.root.hidden = false;
    const key = context.unavailable ? null : historyViewKey(context);
    if (key !== this.storageKey) {
      this.storageKey = key;
      this._loadCleared();
    }
    this._render();
  }

  setPending(characterId, sequence, part, pending) {
    const key = `${characterId}:${sequence}:${part}`;
    if (pending && this.pending.has(key)) throw new Error('This follow-up is already rolling');
    if (pending) this.pending.add(key);
    else this.pending.delete(key);
    this._render();
  }

  clear() {
    this.context = null;
    this.storageKey = null;
    this.cleared.clear();
    this.root.hidden = true;
    this.list.replaceChildren();
  }

  destroy() {
    window.removeEventListener('storage', this.storageChanged);
    this.clear();
    this.pending.clear();
    this.root.remove();
  }

  _loadCleared() {
    this.cleared = new Set();
    if (!this.storageKey) return;
    try {
      const saved = globalThis.localStorage.getItem(this.storageKey);
      if (saved === null) return;
      const sequences = JSON.parse(saved);
      if (
        !Array.isArray(sequences) ||
        sequences.some((sequence) => typeof sequence !== 'string' || !sequence)
      )
        throw new Error('Invalid cleared roll history');
      this.cleared = new Set(sequences);
    } catch (error) {
      this.onError(new Error('Could not read your roll history view preference', { cause: error }));
    }
  }

  _saveCleared(sequences) {
    try {
      if (sequences.length)
        globalThis.localStorage.setItem(this.storageKey, JSON.stringify(sequences));
      else globalThis.localStorage.removeItem(this.storageKey);
      this.cleared = new Set(sequences);
    } catch (error) {
      throw new Error('Could not save your roll history view preference', { cause: error });
    }
  }

  // -- Filtered, independently scrolling history --
  _render() {
    if (!this.context) return;
    this.actions.hidden = !!this.context.unavailable;
    if (this.context.unavailable) {
      this.list.textContent = this.context.unavailable;
      this.status.textContent = '';
      for (const button of this.filters) button.disabled = true;
      return;
    }
    const { session, token, character, editing } = this.context;
    const all = session.history(token, 'all', character);
    const isShown = ({ sequence }) => !this.cleared.has(sequence);
    const shown = all.filter(isShown);
    const clearedCount = all.length - shown.length;
    this.clearButton.disabled = shown.length === 0;
    this.restoreButton.hidden = clearedCount === 0;
    const status = clearedCount
      ? `${clearedCount} ${clearedCount === 1 ? 'entry' : 'entries'} hidden in this browser.`
      : '';
    if (this.status.textContent !== status) this.status.textContent = status;
    const entries =
      this.filter === 'all' ? shown : session.history(token, 'turn', character).filter(isShown);
    const visible = new Set(entries.map((entry) => entry.sequence));
    const followups = new Map();
    for (const entry of all) {
      if (!entry.parentSequence || !Number.isInteger(entry.parentPart)) continue;
      const key = `${entry.parentSequence}:${entry.parentPart}`;
      if (!followups.has(key)) followups.set(key, []);
      followups.get(key).push(entry);
    }
    for (const button of this.filters) {
      button.disabled = false;
      button.setAttribute('aria-pressed', String(button.dataset.historyFilter === this.filter));
    }
    const empty =
      this.filter === 'turn'
        ? session.active
          ? 'No rolls this turn.'
          : 'No active turn.'
        : clearedCount
          ? 'No visible rolls.'
          : 'No rolls.';
    reconcileContent(
      this.list,
      entries
        .filter(
          (entry) => !Number.isInteger(entry.parentPart) || !visible.has(entry.parentSequence)
        )
        .map((entry) => {
          const name = entry.characterName ?? character.name;
          const label =
            entry.type === 'roll'
              ? withoutCharacterName(entry.label, name)
              : entry.rollResult && entry.roll
                ? entry.roll.label
                : entry.label;
          const summary = resultMarkup(entry.rollResult, label, name);
          return `
      <article data-history-entry="${entry.sequence}" data-sheet-key="history:${entry.sequence}">
        <strong>${summary}${entry.undone ? ' (costs undone)' : ''}</strong>
        <small class="sheet-history-meta">${entry.turn === null ? 'Free play' : `Turn ${entry.turn}`} | ${entry.type === 'roll' ? 'Roll' : 'Use'}</small>
        ${entry.visual?.resolution ? `<p class="sheet-history-meta">${escape(entry.defenceCancelled ? 'Defensive exchange cancelled: a creature was removed' : { hit: 'Hit', miss: 'Miss', pending: entry.attackTokenId ? 'Awaiting React/Pass on the defender sheet' : 'Attack/defence resolution pending' }[entry.visual.resolution.result])}</p>` : ''}
        ${entry.rollText && !entry.rollResult ? `<p>${escape(withoutCharacterName(entry.rollText, name))}</p>` : ''}
        <div class="sheet-history-followups">${entry.followups
          .map((roll, index) => {
            const key = `${entry.sequence}:${index}`;
            const results = followups.get(key) || [];
            const shownResults = results.filter(isShown);
            if (results.length && !shownResults.length) return '';
            if (!results.length && entry.attackSeries) return '';
            const pending = this.pending.has(`${entry.characterId}:${key}`);
            return `<div data-sheet-key="followup:${key}">${
              results.length
                ? shownResults
                    .map((result) => {
                      const owner = result.characterName ?? name;
                      const label = withoutCharacterName(
                        result.rollResult ? result.label : result.rollText,
                        owner
                      );
                      return `<output class="sheet-history-followup-result" data-history-result="${index}">
                      ${resultMarkup(result.rollResult, label, owner)}
                      ${result.turn !== entry.turn ? `<small>${result.turn === null ? 'Free play' : `Turn ${result.turn}`}</small>` : ''}
                    </output>`;
                    })
                    .join('')
                : `<button type="button" data-sheet-action="recent-roll" data-sequence="${entry.sequence}"
                  data-part="${index}" aria-busy="${pending}" ${editing || pending ? 'disabled' : ''}>${escape(roll.label)}: ${escape(roll.expression)}</button>`
            }</div>`;
          })
          .join('')}</div>
      </article>`;
        })
        .join('') || `<p class="sheet-history-empty">${empty}</p>`
    );
  }
}
