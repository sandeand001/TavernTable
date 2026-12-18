import { GameErrors } from '../../utils/error/ErrorHandler.js';
import { stylePopout } from '../components/popoutAppearance.js';
import { rollSummaryMarkup } from '../dice/rollSummary.js';
import { escapeHtml as escape } from './escapeHtml.js';
import { continueSelectedAttacks, finishAttackSeries, rollAttackDamage } from './playActions.js';
import { reconcileContent } from './reconcileContent.js';

export default class CombatActionWindow {
  constructor(context) {
    this.context = context;
    this.closeVersion = 0;
    this.root = document.createElement('section');
    this.root.className = 'targeting-panel combat-action-window';
    this.root.hidden = true;
    this.root.setAttribute('role', 'dialog');
    this.root.addEventListener('click', (event) => this.click(event));
    this.root.addEventListener('change', (event) => {
      const effect = event.target.closest('[data-hit-bonus]');
      if (!effect?.value) return;
      const choice = this.hits().find(({ sequence }) => sequence === effect.dataset.hitBonus)
        ?.bonuses[Number(effect.value) - 1];
      if (!choice) return;
      const form = effect.closest('[data-hit]');
      form.querySelector('[data-bonus-label]').value = choice.label;
      form.querySelector('[data-bonus-expression]').value = choice.expression;
    });
    this.onClose = () => this.close();
  }

  targetHost(controller) {
    this.controller = controller;
    this.queueStatus = '';
    this.root.hidden = true;
    const owner = this.context.root.ownerDocument.defaultView;
    if (!this.popup && owner && owner !== window) {
      try {
        const popup = owner.open(
          '',
          '_blank',
          'popup=yes,width=465,height=595,resizable=yes,scrollbars=yes'
        );
        if (!popup || popup.closed)
          throw new Error('The attack window was blocked. Choose targets in the board window.');
        this.popup = popup;
        this.body = popup.document.body;
        this.disconnectAppearance = stylePopout(popup, 'character-sheet-popout combat-popup');
        popup.addEventListener('pagehide', this.onClose);
        this.body.append(this.root);
      } catch (error) {
        this.close();
        GameErrors.input(error, { component: 'CombatActionWindow', operation: 'open' });
      }
    }
    if (this.popup && !this.popup.closed) {
      this.popup.document.title = 'Choose attack targets - TavernTable';
      this.popup.focus();
      return this.body;
    }
    return null;
  }

  hits() {
    const { token, services } = this.context;
    if (!token?.characterSheetId) return [];
    if (!services.playerGameplay) return services.combat.hitDamage(token);
    return (
      services.playerGameplay.commands
        .getState()
        .gameplay.ownedTokens.find(({ tokenId }) => tokenId === token.id)?.hitDamage ?? []
    );
  }

  queued() {
    if (!this.popup) return;
    this.show('queue');
  }

  show(mode) {
    this.mode = mode;
    if (this.popup && !this.popup.closed)
      this.popup.document.title = `${mode === 'damage' ? 'Attack damage' : 'Queued attacks'} - TavernTable`;
    if (!this.root.isConnected) (this.body ?? document.body).append(this.root);
    this.root.hidden = false;
    this.render();
  }

  render() {
    if (this.root.hidden || !this.mode || !this.context.token) return;
    const { services, token, attackSeriesPlaying, pendingAttackDamage } = this.context;
    const owned = services.playerGameplay?.commands
      .getState()
      .gameplay.ownedTokens.find(({ tokenId }) => tokenId === token.id);
    const queued = services.playerGameplay
      ? (owned?.queuedAttacks ?? 0)
      : services.combat.status(token).queuedAttacks;
    const ready = services.playerGameplay
      ? owned?.availability['attack.finish']?.allowed
      : !services.combat.hasPendingDefence() && !services.combat.isActorBusy(token);
    const hits = this.mode === 'damage' ? this.hits() : [];
    const rolls =
      this.mode === 'queue'
        ? services.playerGameplay
          ? (owned?.attackRolls ?? [])
          : services.combat.attackRolls(token)
        : [];
    const remaining = this.context.selectedAttackBatch?.selections.length ?? 0;
    const rolling = this.context.rollingSelectedAttacks;
    const busy = attackSeriesPlaying || rolling || services.playerGameplay?.commands.pending;
    const awaitingDefence = owned
      ? owned.availability['attack.finish']?.code === 'defence-pending'
      : services.combat?.hasPendingDefence();
    const title = this.mode === 'damage' ? 'Damage for confirmed hits' : 'Queued attacks';
    this.root.setAttribute('aria-label', title);
    reconcileContent(
      this.root,
      `
      <header><h3>${title}</h3><button type="button" data-combat-window="close">Close</button></header>
      ${
        this.mode === 'queue'
          ? `<p>${queued} ${queued === 1 ? 'attack' : 'attacks'} queued. ${
              remaining
                ? `${remaining} selected ${remaining === 1 ? 'attack is' : 'attacks are'} not yet rolled.`
                : 'Roll another from the sheet or finish to play the sequence.'
            }</p>
        ${
          remaining
            ? `<button type="button" data-combat-window="continue" ${busy || !ready ? 'disabled' : ''}>${rolling ? 'Rolling selected attacks…' : `Roll ${remaining} remaining ${remaining === 1 ? 'attack' : 'attacks'}`}</button>
        <button type="button" data-combat-window="discard" ${busy ? 'disabled' : ''}>Discard unrolled selections</button>
        ${awaitingDefence ? '<p>Resolve the pending defense before rolling again.</p>' : ''}`
            : ''
        }
        ${
          rolls.length
            ? `<h4>Attack rolls this turn</h4><ol class="combat-rolls" aria-label="Attack rolls this turn">
            ${rolls
              .map(({ sequence, label, rolls: details, result }) => {
                const outcome =
                  result === 'hit'
                    ? 'Hit'
                    : result === 'miss'
                      ? 'Miss'
                      : result === 'pending'
                        ? 'Awaiting defense'
                        : '';
                const totals = details
                  .map(({ total, breakdown }) =>
                    total === undefined
                      ? breakdown
                        ? `<span class="roll-total" tabindex="0" title="${escape(breakdown)}" aria-description="${escape(breakdown)}">Total unavailable</span>`
                        : 'Total unavailable'
                      : rollSummaryMarkup({ label: '', total, breakdown })
                  )
                  .join(' / ');
                return `<li data-sheet-key="attack:${escape(sequence)}">
                  <strong>${escape(label)}</strong>
                  <div>${totals}</div>${outcome ? `<span>${outcome}</span>` : ''}
                </li>`;
              })
              .join('')}</ol>`
            : ''
        }
        <div role="status">${escape(attackSeriesPlaying ? 'Preparing attack playback...' : (this.queueStatus ?? ''))}</div>
        <button type="button" data-combat-window="finish" ${busy || !ready || !queued ? 'disabled' : ''}>Finish &amp; Play Attacks</button>`
          : `<p>Roll damage for each hit. Confirm extra effects and spend their resources manually; apply HP changes yourself.</p>
        <p role="status">${escape(this.context.rollStatus.textContent)}</p>
        ${
          hits
            .map((hit) => {
              const disabled = busy || pendingAttackDamage?.has(hit.sequence) ? 'disabled' : '';
              return `<section data-hit="${escape(hit.sequence)}" data-sheet-key="hit:${escape(hit.sequence)}">
            <h4>${escape(hit.label)}</h4>
            ${hit.parts.map(({ part, label, expression }) => `<button type="button" data-combat-window="roll" data-part="${part}" ${disabled}>${escape(label)}: ${escape(expression)}</button>`).join('')}
            ${hit.rolled.map(({ label, text }) => `<div>${escape(label)}: <output>${escape(text)}</output></div>`).join('')}
            <details data-sheet-disclosure="hit-bonus:${escape(hit.sequence)}">
              <summary>Add an eligible damage effect</summary>
              ${hit.bonuses.length ? `<label>Available effects <select data-hit-bonus="${escape(hit.sequence)}"><option value="">Choose an effect or enter your own</option>${hit.bonuses.map(({ label, expression }, index) => `<option value="${index + 1}">${escape(label)}: ${escape(expression)}</option>`).join('')}</select></label>` : ''}
              <label>Effect name <input data-bonus-label maxlength="160"></label>
              <label>Extra damage dice <input data-bonus-expression maxlength="160" placeholder="e.g. 2d6"></label>
              <button type="button" data-combat-window="bonus" ${disabled}>Roll extra damage</button>
            </details>
          </section>`;
            })
            .join('') || '<p>No confirmed hits to roll damage for.</p>'
        }
        `
      }
    `
    );
  }

  click(event) {
    const button = event.target.closest('[data-combat-window]');
    if (!button || button.disabled) return;
    const { context } = this;
    switch (button.dataset.combatWindow) {
      case 'close':
        this.close();
        break;
      case 'finish':
        if (this.popup) window.focus();
        void finishAttackSeries(context);
        break;
      case 'continue':
        void continueSelectedAttacks(context);
        break;
      case 'discard':
        context.selectedAttackBatch = null;
        this.queueStatus = context.rollStatus.textContent =
          'Unrolled selections discarded. Resolved attacks are still queued.';
        this.render();
        break;
      case 'roll':
        void rollAttackDamage(
          context,
          button.closest('[data-hit]').dataset.hit,
          button.dataset.part
        );
        break;
      case 'bonus': {
        const hit = button.closest('[data-hit]');
        void rollAttackDamage(context, hit.dataset.hit, undefined, {
          label: hit.querySelector('[data-bonus-label]').value,
          expression: hit.querySelector('[data-bonus-expression]').value,
        });
        break;
      }
    }
  }

  close() {
    this.closeVersion++;
    this.queueStatus = '';
    this.context.selectedAttackBatch = null;
    const popup = this.popup;
    this.popup = null;
    this.disconnectAppearance?.();
    this.disconnectAppearance = null;
    if (this.body?.contains(this.controller?.root)) this.controller.cancel();
    this.body = null;
    this.root.hidden = true;
    this.root.remove();
    this.mode = null;
    if (popup) {
      popup.removeEventListener('pagehide', this.onClose);
      if (!popup.closed) popup.close();
    }
  }
}
