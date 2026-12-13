import { showConfirmation } from '../components/ConfirmationDialog.js';
import { escapeHtml as escape } from './escapeHtml.js';

export default class DefencePrompt {
  constructor({ getRequest, respond, onError, isReady = () => true }) {
    this.getRequest = getRequest;
    this.respond = respond;
    this.onError = onError;
    this.isReady = isReady;
    this.notice = document.createElement('button');
    this.notice.type = 'button';
    this.notice.className = 'reaction-pending-notice';
    this.notice.hidden = true;
    this.notice.setAttribute('aria-live', 'assertive');
    this.notice.addEventListener('click', () => {
      this.snoozed = false;
      this.refresh();
    });
  }

  attach() {
    document.body.append(this.notice);
    this.refresh();
    return this;
  }

  refresh() {
    if (this.disposed) return;
    const request = this.getRequest();
    if (request && !this.isReady()) {
      if (!this.readyFrame)
        this.readyFrame = requestAnimationFrame(() => {
          this.readyFrame = null;
          this.refresh();
        });
      return;
    }
    this.request = request;
    this.notice.hidden = !request;
    this.notice.disabled = this.submitting === true;
    if (!request) {
      this.signature = null;
      this.snoozed = false;
      this.dialog?.finish(null);
      this.dialog = null;
      return;
    }
    this.notice.textContent = `Reaction pending: ${request.name}`;
    const signature = JSON.stringify(request);
    if (signature !== this.signature) {
      this.dialog?.finish(null);
      this.dialog = null;
      this.snoozed = false;
      this.signature = signature;
    }
    if (!this.dialog && !this.snoozed && !this.submitting) this._open(request);
  }

  _open(request) {
    const shield = request.options.find((option) => option.decision === 'shield');
    const dialog = showConfirmation(
      `<section class="confirmation-panel">
        <h2 id="defence-prompt-title">${shield ? 'Reaction available' : 'Defensive decision'}: ${escape(request.name)}</h2>
        <p id="defence-prompt-description">A melee attack is waiting for your defensive decision.
        No reaction is taken automatically. The DM and assigned owner may both see this prompt.</p>
        ${
          shield?.slots.length
            ? `<label>Shield spell slot <select aria-label="Shield spell slot">${shield.slots
                .map(
                  (slot) =>
                    `<option value="${slot.level}" ${slot.level === shield.slotLevel ? 'selected' : ''}>Level ${slot.level} (${slot.remaining} remaining)</option>`
                )
                .join('')}</select></label>`
            : ''
        }
        <p>${shield ? `Shield uses its normal Reaction and ${shield.slots.length ? 'selected spell slot' : 'ability resources'}. ` : ''}
        Pass spends no Reaction. Other defensive effects remain manual.</p>
        <div class="confirmation-actions">${request.options
          .map(
            (option) =>
              `<button type="button" data-reaction="${option.decision}">${escape(option.label)}</button>`
          )
          .join('')}
          <button type="button" data-cancel>Later / let the other controller decide</button>
        </div><output role="alert"></output>
      </section>`,
      null,
      {
        attribute: 'data-defence-prompt',
        titleId: 'defence-prompt-title',
        descriptionId: 'defence-prompt-description',
      }
    );
    this.dialog = dialog;
    dialog.root.setAttribute('role', 'alertdialog');
    for (const button of dialog.root.querySelectorAll('[data-reaction]')) {
      button.addEventListener('click', () => {
        const option = request.options.find(
          (option) => option.decision === button.dataset.reaction
        );
        const slot = dialog.root.querySelector('[aria-label="Shield spell slot"]');
        dialog.finish({
          option,
          choice: option.decision === 'shield' && slot ? { slotLevel: Number(slot.value) } : {},
        });
      });
    }
    void dialog.pending.then((selected) => this._selected(dialog, request, selected));
  }

  async _selected(dialog, request, selected) {
    if (this.disposed || this.dialog !== dialog) return;
    this.dialog = null;
    if (!selected) {
      this.snoozed = true;
      this.refresh();
      return;
    }
    if (this.getRequest()?.sequence !== request.sequence) {
      this.refresh();
      return;
    }
    this.submitting = true;
    this.notice.disabled = true;
    try {
      const result = await this.respond(request, selected.option, selected.choice);
      if (result?.warning) this.onError(new Error(`Defence saved.${result.warning}`));
    } catch (error) {
      this.onError(error);
      if (!this.disposed) {
        this.submitting = false;
        this.refresh();
        const output = this.dialog?.root.querySelector('[role="alert"]');
        if (output) output.textContent = error.message;
      }
    } finally {
      this.submitting = false;
      this.refresh();
    }
  }

  dispose() {
    this.disposed = true;
    this.dialog?.finish(null);
    this.dialog = null;
    this.notice.remove();
    if (this.readyFrame) cancelAnimationFrame(this.readyFrame);
  }
}
