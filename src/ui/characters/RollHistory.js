import { reconcileContent } from './reconcileContent.js';
import { escapeHtml as escape } from './escapeHtml.js';
import { rollSummaryMarkup } from '../dice/rollSummary.js';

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
      </header>
      <div class="sheet-history-list"></div></details>`;
    this.list = this.root.querySelector('.sheet-history-list');
    this.root.addEventListener('click', (event) => {
      const filter = event.target.closest('[data-history-filter]')?.dataset.historyFilter;
      if (!filter) return;
      try {
        if (!['all', 'turn'].includes(filter)) throw new Error('Choose a supported history filter');
        this.filter = filter;
        this._render();
        this.list.scrollTop = 0;
      } catch (error) {
        this.onError(error);
      }
    });
  }

  // -- Context and lifecycle --
  update(context) {
    this.context = context;
    this.root.hidden = false;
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
    this.root.hidden = true;
    this.list.replaceChildren();
  }

  destroy() {
    this.clear();
    this.pending.clear();
    this.root.remove();
  }

  // -- Filtered, independently scrolling history --
  _render() {
    if (!this.context) return;
    if (this.context.unavailable) {
      this.list.textContent = this.context.unavailable;
      for (const button of this.root.querySelectorAll('[data-history-filter]'))
        button.disabled = true;
      return;
    }
    for (const button of this.root.querySelectorAll('[data-history-filter]'))
      button.disabled = false;
    const { session, token, editing } = this.context;
    const entries = session.history(token, this.filter, this.context.character);
    const all =
      this.filter === 'all' ? entries : session.history(token, 'all', this.context.character);
    const visible = new Set(entries.map((entry) => entry.sequence));
    const followups = new Map();
    for (const entry of all) {
      if (!entry.parentSequence || !Number.isInteger(entry.parentPart)) continue;
      const key = `${entry.parentSequence}:${entry.parentPart}`;
      if (!followups.has(key)) followups.set(key, []);
      followups.get(key).push(entry);
    }
    for (const button of this.root.querySelectorAll('[data-history-filter]')) {
      button.setAttribute('aria-pressed', String(button.dataset.historyFilter === this.filter));
    }
    const empty =
      this.filter === 'turn'
        ? session.active
          ? 'No rolls this turn.'
          : 'No active turn.'
        : 'No rolls.';
    reconcileContent(
      this.list,
      entries
        .filter(
          (entry) => !Number.isInteger(entry.parentPart) || !visible.has(entry.parentSequence)
        )
        .map((entry) => {
          const name = entry.characterName ?? this.context.character.name;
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
            if (!results.length && entry.attackSeries) return '';
            const pending = this.pending.has(`${entry.characterId}:${key}`);
            return `<div data-sheet-key="followup:${key}">${
              results.length
                ? results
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
