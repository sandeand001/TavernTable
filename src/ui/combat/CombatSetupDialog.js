import { showConfirmation } from '../components/ConfirmationDialog.js';
import { escapeHtml } from '../characters/escapeHtml.js';
import { reconcileContent } from '../characters/reconcileContent.js';

import { getTokenDisplayName } from '../../entities/creatures/creatureHelpers.js';

// ── Constants ───────────────────────────────────────────────

const REFRESH_EVENTS = ['taverntable:combatChanged', 'taverntable:characterChanged'];

// ── Public API ──────────────────────────────────────────────

export function describeCombatant(gameManager, library, token) {
  let character = null;
  try {
    character = token.characterSheetId ? library.get(token.characterSheetId) : null;
  } catch {
    character = null;
  }
  const world = gameManager.campaignWorld;
  const mapName = world?.listMaps().find((map) => map.id === token.mapId)?.name ?? '';
  return {
    character,
    name: character?.name ?? getTokenDisplayName(token),
    npc: character?.characterKind === 'npc',
    kind: !character ? 'Creature' : character.characterKind === 'npc' ? 'NPC' : 'PC',
    here: !world || token.mapId === gameManager.campaignMapId,
    mapName,
  };
}

export function chooseCombatants({ gameManager, library }) {
  const rows = gameManager.placedTokens.map((token) => ({
    token,
    ...describeCombatant(gameManager, library, token),
  }));
  const here = rows.filter((row) => row.here);
  const elsewhere = rows.filter((row) => !row.here);
  const { root, pending, finish } = showConfirmation(
    `<section class="biome-generation-review combat-setup">
      <header>
        <h2 id="combat-setup-title">Start combat</h2>
        <p id="combat-setup-description">Choose who takes part. Creatures on this map start
          selected; each combatant then rolls initiative from its character sheet.</p>
      </header>
      ${rows.length ? '' : '<p>Place creatures on the board before starting combat.</p>'}
      ${combatantGroup('On this map', here, true)}
      ${combatantGroup('Other maps', elsewhere, false)}
      <p role="alert" data-combat-setup-error></p>
      <footer>
        <button type="button" data-cancel>Cancel</button>
        <button type="button" data-start-combat ${rows.length ? '' : 'disabled'}>Start combat</button>
      </footer>
    </section>`,
    null,
    {
      attribute: 'data-combat-setup',
      titleId: 'combat-setup-title',
      descriptionId: 'combat-setup-description',
    }
  );
  root.querySelector('[data-start-combat]').addEventListener('click', () => {
    const chosen = new Set(
      [...root.querySelectorAll('[data-combatant]:checked')].map((box) => box.dataset.combatant)
    );
    const tokens = gameManager.placedTokens.filter((token) => chosen.has(token.id));
    if (tokens.length) finish(tokens);
    else
      root.querySelector('[data-combat-setup-error]').textContent = 'Choose at least one creature.';
  });
  return pending;
}

export function openTurnOrderManager({ gameManager, getCombat, onAction }) {
  const { root, pending, finish } = showConfirmation(
    managerMarkup(gameManager, getCombat(), ''),
    null,
    {
      attribute: 'data-turn-order-manager',
      titleId: 'turn-order-manager-title',
      descriptionId: 'turn-order-manager-description',
    }
  );
  const panel = root.firstElementChild;
  let error = '';
  const refresh = () => {
    const combat = getCombat();
    if (!combat?.tracker) {
      finish(null);
      return;
    }
    reconcileContent(
      panel,
      managerContent(gameManager, combat, error),
      root.contains(document.activeElement) ? document.activeElement : null
    );
  };
  const run = (action, tokenId, value) => {
    const token = gameManager.placedTokens.find(({ id }) => id === tokenId);
    if (!token) return;
    error = '';
    Promise.resolve(onAction(action, token, value))
      .catch((failure) => {
        error = failure.message;
      })
      .finally(refresh);
  };
  root.addEventListener('click', (event) => {
    const button = event.target.closest('[data-manage-action]');
    if (button && !button.disabled) run(button.dataset.manageAction, button.dataset.manageToken);
  });
  root.addEventListener('change', (event) => {
    const input = event.target.closest('[data-initiative-input]');
    if (input && input.value !== '') run('set', input.dataset.initiativeInput, input.valueAsNumber);
  });
  for (const name of REFRESH_EVENTS) window.addEventListener(name, refresh);
  pending.finally(() => {
    for (const name of REFRESH_EVENTS) window.removeEventListener(name, refresh);
  });
  return { close: () => finish(null), closed: pending };
}

export function confirmEndCombat() {
  const { root, pending, finish } = showConfirmation(
    `<section class="biome-generation-review biome-replacement-warning">
      <header>
        <h2 id="end-combat-title">End combat?</h2>
        <p id="end-combat-description">The turn order, round count and turn budgets are cleared.
          Spell slots, limited uses and roll history are kept.</p>
      </header>
      <footer>
        <button type="button" data-cancel>Keep fighting</button>
        <button type="button" data-end-combat>End combat</button>
      </footer>
    </section>`,
    false,
    {
      attribute: 'data-end-combat-confirmation',
      titleId: 'end-combat-title',
      descriptionId: 'end-combat-description',
    }
  );
  root.querySelector('[data-end-combat]').addEventListener('click', () => finish(true));
  return pending;
}

// ── Private Helpers ─────────────────────────────────────────

function combatantGroup(title, rows, checked) {
  if (!rows.length) return '';
  return `<fieldset class="combat-setup-group">
    <legend>${escapeHtml(title)}</legend>
    ${rows
      .map(
        (row) => `<label class="combat-setup-option">
          <input type="checkbox" data-combatant="${escapeHtml(row.token.id)}" ${checked ? 'checked' : ''}>
          <span>${escapeHtml(row.name)}</span>
          <small>${escapeHtml(row.kind)}${row.here || !row.mapName ? '' : ` · ${escapeHtml(row.mapName)}`}</small>
        </label>`
      )
      .join('')}
  </fieldset>`;
}

function managerMarkup(gameManager, combat, error) {
  return `<section class="biome-generation-review combat-manage">${managerContent(
    gameManager,
    combat,
    error
  )}</section>`;
}

function managerContent(gameManager, combat, error) {
  const library = gameManager.characterServices.library;
  const entries = combat.turnOrderStatus().entries;
  const participants = new Set(entries.map(({ token }) => token));
  const others = gameManager.placedTokens.filter((token) => !participants.has(token));
  const rows = entries.map((entry, index) => {
    const { token, initiative, current } = entry;
    const details = describeCombatant(gameManager, library, token);
    const id = escapeHtml(token.id);
    const name = escapeHtml(details.name);
    const tied = (other) => other && initiative !== null && other.initiative === initiative;
    const modifier = details.character ? combat.initiativeRequest(token).modifier : null;
    const facts = [
      details.kind,
      ...(modifier === null ? [] : [`${modifier >= 0 ? '+' : ''}${modifier}`]),
      ...(current ? ['taking its turn'] : []),
    ].join(' · ');
    return `<li class="combat-manage-entry${current ? ' is-current' : ''}" data-sheet-key="manage-entry:${id}">
      <span class="combat-manage-name">${name} <small>${escapeHtml(facts)}</small></span>
      <input type="number" min="-999" max="999" step="1" inputmode="numeric" placeholder="—"
        data-initiative-input="${id}" data-sheet-key="manage-value:${id}"
        aria-label="Initiative for ${name}" value="${initiative ?? ''}">
      <button type="button" data-manage-action="earlier" data-manage-token="${id}"
        data-sheet-key="manage-earlier:${id}" aria-label="Move ${name} before the tied creature"
        title="Move before the tied creature" ${tied(entries[index - 1]) ? '' : 'disabled'}>&uarr;</button>
      <button type="button" data-manage-action="later" data-manage-token="${id}"
        data-sheet-key="manage-later:${id}" aria-label="Move ${name} after the tied creature"
        title="Move after the tied creature" ${tied(entries[index + 1]) ? '' : 'disabled'}>&darr;</button>
      <button type="button" data-manage-action="remove" data-manage-token="${id}"
        data-sheet-key="manage-remove:${id}" aria-label="Remove ${name} from the turn order"
        ${current ? `disabled title="End this creature's turn before removing it"` : ''}>Remove</button>
    </li>`;
  });
  const additions = others.map((token) => {
    const details = describeCombatant(gameManager, library, token);
    const id = escapeHtml(token.id);
    return `<li data-sheet-key="manage-add:${id}">
      <span>${escapeHtml(details.name)} <small>${escapeHtml(details.kind)}${details.here || !details.mapName ? '' : ` · ${escapeHtml(details.mapName)}`}</small></span>
      <button type="button" data-manage-action="add" data-manage-token="${id}"
        data-sheet-key="manage-add-button:${id}" aria-label="Add ${escapeHtml(details.name)} to the turn order">Add</button>
    </li>`;
  });
  return `<header data-sheet-key="manage-header">
      <h2 id="turn-order-manager-title">Manage turn order</h2>
      <p id="turn-order-manager-description">Type initiative values, move exactly tied creatures or
        change who takes part. Changes apply immediately.</p>
    </header>
    <ol class="combat-manage-order" data-sheet-key="manage-order">${rows.join('')}</ol>
    ${
      additions.length
        ? `<details class="combat-manage-add" data-sheet-disclosure="manage-add">
          <summary>Add creatures (${additions.length})</summary>
          <ul>${additions.join('')}</ul>
        </details>`
        : ''
    }
    <p role="alert" data-sheet-key="manage-error">${escapeHtml(error)}</p>
    <footer data-sheet-key="manage-footer">
      <button type="button" data-cancel data-sheet-key="manage-close">Close</button>
    </footer>`;
}
