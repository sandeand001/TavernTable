import { escapeHtml as escape } from './escapeHtml.js';
import { GameErrors } from '../../utils/error/ErrorHandler.js';

const STORAGE_KEY = 'taverntable.character-sheet.sections.v1';
const identifier = (value) =>
  typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9:._-]{0,199}$/.test(value);

export function sheetDisclosure(id, title, content) {
  if (!identifier(id)) throw new Error('The character-sheet section has an invalid identifier');
  return `<details class="sheet-section-disclosure"
    data-sheet-disclosure="${escape(id)}" data-sheet-key="disclosure:${escape(id)}" open>
    <summary><h4>${escape(title)}</h4></summary>${content}</details>`;
}

export default class SheetDisclosures {
  constructor(root) {
    this.root = root;
    this.values = {};
    this.nodes = new WeakSet();
    try {
      const raw = globalThis.localStorage.getItem(STORAGE_KEY);
      if (raw !== null) {
        const values = JSON.parse(raw);
        if (
          !values ||
          typeof values !== 'object' ||
          Array.isArray(values) ||
          Object.keys(values).length > 10000 ||
          Object.entries(values).some(([id, open]) => !identifier(id) || typeof open !== 'boolean')
        )
          throw new Error('The saved character-sheet section preferences are invalid');
        this.values = values;
      }
    } catch (error) {
      GameErrors.input(error, { component: 'SheetDisclosures', operation: 'restorePreference' });
    }
    this.toggle = (event) => {
      const details = event.target;
      const id = details.dataset?.sheetDisclosure;
      if (
        !id ||
        !this.nodes.has(details) ||
        !this.root.contains(details) ||
        this.values[id] === details.open
      )
        return;
      this.values[id] = details.open;
      this._save();
    };
    root.addEventListener('toggle', this.toggle, true);
  }

  capture() {
    let changed = false;
    for (const details of this.root.querySelectorAll('details[data-sheet-disclosure]')) {
      const id = details.dataset.sheetDisclosure;
      if (!this.nodes.has(details) || this.values[id] === details.open) continue;
      this.values[id] = details.open;
      changed = true;
    }
    if (changed) this._save();
  }

  sync() {
    for (const details of this.root.querySelectorAll('details[data-sheet-disclosure]')) {
      if (this.nodes.has(details)) continue;
      const id = details.dataset.sheetDisclosure;
      const open = Object.hasOwn(this.values, id) ? this.values[id] : details.open;
      this.values[id] = open;
      this.nodes.add(details);
      details.open = open;
    }
  }

  destroy() {
    this.capture();
    this.root.removeEventListener('toggle', this.toggle, true);
  }

  _save() {
    try {
      globalThis.localStorage.setItem(STORAGE_KEY, JSON.stringify(this.values));
    } catch (error) {
      GameErrors.input(error, { component: 'SheetDisclosures', operation: 'savePreference' });
    }
  }
}
