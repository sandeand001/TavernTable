import { escapeHtml } from '../characters/escapeHtml.js';
import { reconcileContent } from '../characters/reconcileContent.js';
import { attachPanelToggle } from '../controls/PanelVisibilityControls.js';

// ── Constants ───────────────────────────────────────────────

const TONES = ['party', 'friendly', 'neutral', 'hostile'];
const REGIONS = ['summary', 'order', 'actions', 'more', 'alerts'];
const EDGE = 10;
// The small-screen layout already moves the DM map controls to the bottom edge.
const SMALL_SCREEN = 720;
// With less room than this between the side panels, the tracker moves to the bottom edge.
const TOP_MIN_WIDTH = 250;
// With less room than this, the order takes its own row and rarer actions fold behind a button.
const ONE_ROW_MIN_WIDTH = 560;

export default class TurnTrackerStrip {
  // ── Constructor ───────────────────────────────────────────

  constructor({ variant, onAction }) {
    this.onAction = onAction;
    const id = `turn-tracker-${variant}`;
    this.root = document.createElement('section');
    this.root.id = id;
    this.root.className = `turn-tracker turn-tracker-${variant}`;
    this.root.setAttribute('aria-label', 'Combat turn order');
    this.root.setAttribute('data-collapsible-panel', '');
    this.root.dataset.overflow = 'closed';
    this.root.hidden = true;
    // Collapse state lives on these fixed containers; renders only reconcile their contents.
    this.root.innerHTML = `<div class="turn-tracker-summary" data-tracker-region="summary"></div>
      <div id="${id}-order" class="turn-tracker-details collapsible-panel-content"
        data-tracker-region="order"></div>
      <div class="turn-tracker-actions" data-tracker-region="actions"></div>
      <div id="${id}-more" class="turn-tracker-more collapsible-panel-content">
        <button type="button" class="turn-tracker-overflow" aria-expanded="false"
          aria-controls="${id}-more-actions" aria-label="More combat actions"
          title="More combat actions"><span aria-hidden="true">&hellip;</span></button>
        <div id="${id}-more-actions" class="turn-tracker-actions turn-tracker-more-actions"
          data-tracker-region="more"></div>
      </div>
      <button type="button" class="turn-tracker-toggle" aria-controls="${id}-order ${id}-more"
        aria-expanded="true" data-panel-toggle data-panel-label="turn tracker"
        ><span data-panel-indicator aria-hidden="true">-</span></button>
      <div class="turn-tracker-alerts" data-tracker-region="alerts"></div>`;
    this.regions = Object.fromEntries(
      REGIONS.map((name) => [name, this.root.querySelector(`[data-tracker-region="${name}"]`)])
    );
    this.toggle = this.root.querySelector('[data-panel-toggle]');
    this.overflow = this.root.querySelector('.turn-tracker-overflow');
    this.click = (event) => {
      if (event.target.closest('.turn-tracker-overflow')) {
        this._setOverflow(this.root.dataset.overflow !== 'open');
        return;
      }
      const control = event.target.closest('[data-tracker-action]');
      if (!control || control.disabled || !this.root.contains(control)) return;
      if (this.regions.more.contains(control)) this._setOverflow(false);
      this.onAction(control.dataset.trackerAction, control.dataset.trackerToken ?? null);
    };
    this.keydown = (event) => {
      if (event.key !== 'Escape' || this.root.dataset.overflow !== 'open') return;
      this._setOverflow(false);
      this.overflow.focus();
    };
    // The order hides its scrollbar, so a vertical wheel scrolls it sideways instead.
    this.wheel = (event) => {
      const list = this.regions.order.querySelector('.turn-tracker-order');
      if (!list || list.scrollWidth <= list.clientWidth) return;
      if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
      list.scrollLeft += event.deltaY * (event.deltaMode === 1 ? 16 : 1);
      event.preventDefault();
    };
    this.root.addEventListener('click', this.click);
    this.root.addEventListener('keydown', this.keydown);
    this.regions.order.addEventListener('wheel', this.wheel, { passive: false });
    this.layout = () => this._layout();
    this.resize =
      typeof ResizeObserver === 'function'
        ? new ResizeObserver(() => {
            this._layout();
            this._revealCurrent(true);
          })
        : null;
    this.currentId = null;
    this.revealedId = null;
  }

  // ── Lifecycle ─────────────────────────────────────────────

  attach(parent = document.body) {
    parent.append(this.root);
    attachPanelToggle(this.root);
    window.addEventListener('resize', this.layout);
    for (const element of [this.root, ...sidePanels()]) if (element) this.resize?.observe(element);
    this._layout();
    return this;
  }

  dispose() {
    this.resize?.disconnect();
    window.removeEventListener('resize', this.layout);
    this.root.removeEventListener('click', this.click);
    this.root.removeEventListener('keydown', this.keydown);
    this.regions.order.removeEventListener('wheel', this.wheel);
    this.root.remove();
    document.body.classList.remove(`${this.root.id}-collapsed`);
    this._layout();
  }

  // ── Public API ────────────────────────────────────────────

  render(view) {
    this.root.hidden = !view;
    if (view) {
      const entries = view.entries ?? [];
      const more = view.more ?? [];
      this.root.dataset.mode = view.mode;
      this.root.dataset.hasOrder = String(entries.length > 0);
      this.root.dataset.attention = String(!!view.attention);
      this.root.dataset.hasMore = String(more.length > 0);
      if (!more.length) this._setOverflow(false);
      this.toggle.hidden = !entries.length && !more.length;
      const markup = {
        summary: view.heading
          ? `<strong class="turn-tracker-heading">${escapeHtml(view.heading)}</strong>
            <span class="turn-tracker-status" role="status">${escapeHtml(view.status)}</span>`
          : '',
        order: entries.length
          ? `<ol class="turn-tracker-order" aria-label="Initiative order" data-sheet-key="tracker-order">
              ${entries.map(entryItem).join('')}
            </ol>`
          : '',
        actions: (view.actions ?? []).map(actionButton).join(''),
        more: more.map(actionButton).join(''),
        alerts: view.notice
          ? `<p class="turn-tracker-notice" role="alert" data-sheet-key="tracker-notice">${escapeHtml(view.notice)}</p>`
          : '',
      };
      const focus = this.root.contains(document.activeElement) ? document.activeElement : null;
      for (const name of REGIONS) reconcileContent(this.regions[name], markup[name], focus);
      this.currentId = entries.find((entry) => entry.current)?.id ?? null;
    } else this.currentId = null;
    if (!this.currentId) this.revealedId = null;
    this._layout();
    this._revealCurrent();
  }

  // ── Private Helpers ───────────────────────────────────────

  // A long order scrolls, so keep the active combatant's chip in view when the turn or layout changes.
  _revealCurrent(force = false) {
    const list = this.regions.order.querySelector('.turn-tracker-order');
    if (!this.currentId || !list?.clientWidth || (!force && this.currentId === this.revealedId))
      return;
    this.revealedId = this.currentId;
    const chip = list.querySelector('[aria-current="step"]');
    if (!chip || list.scrollWidth <= list.clientWidth) return;
    const box = list.getBoundingClientRect();
    const target = chip.getBoundingClientRect();
    list.scrollLeft += target.left - box.left - (box.width - target.width) / 2;
  }

  _setOverflow(open) {
    this.root.dataset.overflow = open ? 'open' : 'closed';
    this.overflow.setAttribute('aria-expanded', String(open));
  }

  // Keep the tracker directly above the DM map controls: between the side panels at the top
  // when they leave room, otherwise at the bottom edge, where those controls then move too.
  _layout() {
    const body = document.body.classList;
    const style = document.documentElement.style;
    if (!this.root.isConnected || this.root.hidden) {
      body.remove('turn-tracker-top', 'turn-tracker-bottom');
      style.removeProperty('--turn-tracker-height');
      return;
    }
    const width = document.documentElement.clientWidth || window.innerWidth;
    const [dice, sidebar] = sidePanels().map((panel) => panel?.getBoundingClientRect());
    const left = dice?.width ? dice.right + EDGE : EDGE;
    // The small-screen sidebar overlays the board instead of leaving a column beside it.
    const right = sidebar?.width && sidebar.left > width / 2 ? width - sidebar.left + EDGE : EDGE;
    const top = width > SMALL_SCREEN && width - left - right >= TOP_MIN_WIDTH;
    const start = top ? left : EDGE;
    this.root.dataset.placement = top ? 'top' : 'bottom';
    this.root.dataset.fit = width - start - right >= ONE_ROW_MIN_WIDTH ? 'wide' : 'compact';
    this.root.style.setProperty('--turn-tracker-left', `${start}px`);
    this.root.style.setProperty('--turn-tracker-right', `${right}px`);
    body.toggle('turn-tracker-top', top);
    body.toggle('turn-tracker-bottom', !top);
    // Center over the DM menu (the window center) whenever the bar fits there.
    this.root.style.marginLeft = '';
    const bar = this.root.offsetWidth;
    const centered = Math.min(Math.max((width - bar) / 2, start), width - right - bar);
    this.root.style.marginLeft = `${Math.max(0, centered - start)}px`;
    style.setProperty('--turn-tracker-height', `${this.root.offsetHeight}px`);
  }
}

// ── Private Helpers ─────────────────────────────────────────

function sidePanels() {
  return ['dice-panel', 'right-sidebar'].map((id) => document.getElementById(id));
}

function entryItem(entry) {
  const tone = TONES.includes(entry.tone) ? entry.tone : 'neutral';
  const classes = [
    'turn-tracker-entry',
    `turn-tracker-tone-${tone}`,
    entry.current && 'is-current',
    entry.own && 'is-own',
    entry.skipped && 'is-skipped',
    entry.awaiting && 'is-awaiting',
  ]
    .filter(Boolean)
    .join(' ');
  const value = entry.awaiting
    ? '<span class="turn-tracker-pending" aria-hidden="true">?</span>'
    : entry.value === null
      ? ''
      : `<span class="turn-tracker-value">${escapeHtml(entry.value)}</span>`;
  const content = `<span class="turn-tracker-portrait" aria-hidden="true">${
    entry.portrait
      ? `<img src="${escapeHtml(entry.portrait)}" alt="">`
      : escapeHtml(initials(entry.name))
  }</span>
    <span class="turn-tracker-name">${escapeHtml(entry.name)}</span>${value}
    ${entry.badges.map((badge) => `<span class="turn-tracker-badge">${escapeHtml(badge)}</span>`).join('')}`;
  const id = escapeHtml(entry.id);
  const label = escapeHtml(entry.label);
  return `<li class="${classes}" data-sheet-key="tracker-entry:${id}" ${entry.current ? 'aria-current="step"' : ''}>${
    entry.action
      ? `<button type="button" class="turn-tracker-chip" data-sheet-key="tracker-open:${id}"
          data-tracker-action="${escapeHtml(entry.action)}" data-tracker-token="${id}"
          aria-label="${label}" title="${label}">${content}</button>`
      : `<span class="turn-tracker-chip" title="${label}">${content}</span>`
  }</li>`;
}

function actionButton(action) {
  return `<button type="button" class="${action.primary ? 'turn-tracker-primary' : ''}"
    data-sheet-key="tracker-action:${escapeHtml(action.id)}" data-tracker-action="${escapeHtml(action.id)}"
    ${action.token ? `data-tracker-token="${escapeHtml(action.token)}"` : ''}
    ${action.title ? `title="${escapeHtml(action.title)}"` : ''} ${action.disabled ? 'disabled' : ''}>${escapeHtml(action.label)}</button>`;
}

function initials(name) {
  return (
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((word) => word[0].toUpperCase())
      .join('') || '?'
  );
}
