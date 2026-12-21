import { CHARACTER_CATEGORIES, DEFAULT_CHARACTER_ID } from '../../config/CharacterCatalog.js';
import { escapeHtml as escape } from './escapeHtml.js';

export default class AppearancePicker {
  constructor(root) {
    root.className = 'appearance-picker';
    root.innerHTML = `
      <label for="create-appearance-search">Creature type</label>
      <div class="appearance-picker-field">
        <input id="create-appearance-search" type="text" role="combobox" aria-autocomplete="list"
          aria-expanded="false" aria-controls="create-appearance-list" aria-describedby="create-appearance-matches create-appearance-notice"
          autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="Search by name or category" required>
        <button type="button" aria-label="Toggle creature types" tabindex="-1">&#9662;</button>
      </div>
      <input type="hidden" name="tokenAppearance">
      <div id="create-appearance-list" role="listbox" aria-label="Available appearances" hidden></div>
      <small role="status" id="create-appearance-matches"></small>
      <small role="status" id="create-appearance-notice"></small>`;
    this.input = root.querySelector('[role="combobox"]');
    this.field = root.querySelector('[name="tokenAppearance"]');
    this.list = root.querySelector('[role="listbox"]');
    this.matches = root.querySelector('#create-appearance-matches');
    this.notice = root.querySelector('#create-appearance-notice');
    this.selected = DEFAULT_CHARACTER_ID;
    this.query = null;
    this.choices = [];
    this.visible = [];
    this.input.addEventListener('focus', () => this.input.select());
    this.input.addEventListener('click', () => this.open());
    this.input.addEventListener('input', () => {
      this.query = this.input.value;
      this.field.value = '';
      this.input.setCustomValidity('Choose an appearance from the list.');
      this.open(true);
    });
    this.input.addEventListener('keydown', (event) => this.keydown(event));
    const toggle = root.querySelector('button');
    // Keep focus on the combobox for pointer selection; touch scrolling remains native.
    for (const element of [toggle, this.list])
      element.addEventListener('mousedown', (event) => event.preventDefault());
    toggle.addEventListener('click', () => {
      this.input.focus();
      if (this.list.hidden) this.open();
      else this.cancel();
    });
    this.list.addEventListener('click', (event) => {
      const option = event.target.closest('[role="option"]');
      if (option && !this.input.disabled) this.choose(option.dataset.id);
    });
    root.addEventListener('focusout', (event) => {
      if (!root.contains(event.relatedTarget)) this.close();
    });
  }

  setChoices(choices, packError) {
    const signature = choices.map(({ id }) => id).join(',');
    if (signature !== this.signature) {
      this.signature = signature;
      this.choices = [...choices].sort((a, b) => a.label.localeCompare(b.label, 'en'));
      if (this.selected && !choices.some(({ id }) => id === this.selected)) {
        this.selected = '';
        this.selectionNotice = 'The selected appearance is no longer available. Choose another.';
      }
      if (this.query === null) this.showSelection();
      if (!this.list.hidden) this.render();
    }
    this.packError = packError;
    const notice = this.packError || this.selectionNotice || '';
    if (this.notice.textContent !== notice) this.notice.textContent = notice;
  }

  showSelection() {
    this.field.value = this.selected;
    this.input.value = this.choices.find(({ id }) => id === this.selected)?.label ?? '';
    this.input.setCustomValidity(this.selected ? '' : 'Choose an available creature type.');
  }

  open(filterChanged = false) {
    if (this.input.disabled || (!this.list.hidden && !filterChanged)) return;
    this.list.hidden = false;
    this.input.setAttribute('aria-expanded', 'true');
    this.render();
    if (this.query === null) this.input.select();
  }

  render() {
    const term = (this.query ?? '').trim().toLowerCase();
    this.visible = [];
    this.list.innerHTML = CHARACTER_CATEGORIES.map((category) => {
      const matchesCategory =
        category.toLowerCase().includes(term) || (category === 'Enemies' && term === 'enemy');
      const group = this.choices.filter(
        (choice) =>
          choice.category === category &&
          (matchesCategory || choice.label.toLowerCase().includes(term))
      );
      if (!group.length) return '';
      this.visible.push(...group);
      return `<div role="group" aria-label="${category}"><strong aria-hidden="true">${category}</strong>${group
        .map(
          ({ id, label }) =>
            `<div role="option" data-id="${escape(id)}" id="create-option-${escape(id)}" aria-label="${escape(label)}" aria-selected="${id === this.field.value}">${escape(label)}</div>`
        )
        .join('')}</div>`;
    }).join('');
    this.matches.textContent = this.visible.length
      ? `${this.visible.length} ${this.visible.length === 1 ? 'appearance' : 'appearances'}${term ? '' : '. Type a name or category to filter.'}`
      : 'No matching appearances.';
    this.list.scrollTop = 0;
    const current = this.visible.findIndex(({ id }) => id === this.field.value);
    this.highlight(current < 0 && this.visible.length ? 0 : current, false);
  }

  highlight(index, scroll) {
    this.list.querySelector('[data-active]')?.removeAttribute('data-active');
    this.index = index;
    const entry = this.visible[index];
    if (!entry) {
      this.input.removeAttribute('aria-activedescendant');
      return;
    }
    const option = this.list.querySelector(`#create-option-${entry.id}`);
    option.setAttribute('data-active', '');
    this.input.setAttribute('aria-activedescendant', option.id);
    if (scroll) option.scrollIntoView?.({ block: 'nearest' });
  }

  keydown(event) {
    if (event.isComposing) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (this.list.hidden) {
        this.open();
        this.highlight(this.index, true);
      } else if (this.visible.length) {
        this.highlight(
          Math.min(
            this.visible.length - 1,
            Math.max(0, this.index + (event.key === 'ArrowDown' ? 1 : -1))
          ),
          true
        );
      }
    } else if (!this.list.hidden && event.key === 'Enter') {
      event.preventDefault();
      if (this.visible[this.index]) this.choose(this.visible[this.index].id);
    } else if (!this.list.hidden && event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      this.cancel();
    }
  }

  choose(id) {
    this.selected = id;
    this.selectionNotice = '';
    this.notice.textContent = this.packError || '';
    this.cancel();
    this.input.focus();
    this.input.select();
  }

  cancel() {
    this.query = null;
    this.showSelection();
    this.close();
  }

  close() {
    this.list.hidden = true;
    this.list.replaceChildren();
    this.visible = [];
    this.input.setAttribute('aria-expanded', 'false');
    this.input.removeAttribute('aria-activedescendant');
    this.matches.textContent = '';
  }
}
