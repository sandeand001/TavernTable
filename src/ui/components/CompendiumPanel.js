import { RESOURCE_KINDS } from '../../resources/ResourceSchema.js';

export const COMPENDIUM_DRAG_TYPE = 'application/taverntable-compendium';
const KIND_LABELS = {
  item: 'Items & equipment',
  spell: 'Spells',
  monster: 'Creatures',
  species: 'Species / ancestry',
  background: 'Backgrounds',
  feat: 'Feats',
  class: 'Classes',
  subclass: 'Subclasses',
  feature: 'Features',
  condition: 'Conditions',
  rule: 'Rules & skills',
  property: 'Weapon properties / Mastery',
};

export function readCompendiumDrag(text, catalog) {
  let data;
  try {
    data = JSON.parse(text);
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    throw new Error('Invalid compendium drag data; start a new drag', { cause: error });
  }
  if (data?.version !== 2 || typeof data.entryId !== 'string') {
    throw new Error('Unsupported compendium drag data; start a new drag');
  }
  if (data.ruleset !== catalog.ruleset)
    throw new Error('This content drag belongs to another campaign ruleset');
  const entry = catalog.get(data.entryId);
  if (data.sourcePack !== entry.sourcePack || data.sourceVersion !== entry.sourceVersion) {
    throw new Error('This content drag belongs to another pinned source version');
  }
  if (!catalog.canAdd(entry.id) || !['item', 'spell'].includes(entry.kind))
    throw new Error('Enable this source and choose an item or spell before adding content');
  return entry.id;
}

const automationLabel = (entry) => {
  if (entry.kind === 'spell') return 'Casting values/slots automatic; spell effects manual';
  if (entry.kind === 'monster') return 'NPC stats can be applied; traits and actions are manual';
  if (entry.kind !== 'item') return 'Reference only; character choices and effects are manual';
  if (entry.automation === 'equipment') return 'Automatic AC / weapon calculations when equipped';
  if (entry.automation === 'effects') return 'Automatic listed stat effects when equipped/attuned';
  return 'Reference item: inventory only; other effects manual';
};

export default class CompendiumPanel {
  constructor({ catalog, onAdd, onError }) {
    this.catalog = catalog;
    this.onAdd = onAdd;
    this.onError = onError;
    this.limit = 40;
    this.rows = new Map();
    this.explicitEntry = null;
    this.addEnabled = true;
    this.npcAddEnabled = false;
    this.root = document.createElement('aside');
    this.root.className = 'sheet-compendium';
    this.root.setAttribute('aria-label', `${catalog.ruleset} campaign compendium`);
    this.root.innerHTML = `
      <header><h4>Compendium</h4><span class="sheet-source-badge">${catalog.ruleset} rules</span></header>
      <label class="sheet-search-label">Search
        <input type="search" aria-label="Search compendium" placeholder="Items, spells, creatures, rules...">
      </label>
      <label class="sheet-search-label">Show
        <select aria-label="Compendium category">
          <option value="all">Everything</option>
          ${RESOURCE_KINDS.map((kind) => `<option value="${kind}">${KIND_LABELS[kind]}</option>`).join('')}
        </select>
      </label>
      <p class="sheet-compendium-count" role="status"></p>
      <div class="sheet-compendium-results"></div>
      <button type="button" class="sheet-more-results">Show more</button>
      <footer>
        <a href="assets/data/resources/NOTICES.txt" target="_blank" rel="noopener">Sources &amp; licenses</a>
      </footer>`;
    this.searchInput = this.root.querySelector('input');
    this.filter = this.root.querySelector('select');
    this.count = this.root.querySelector('[role="status"]');
    this.results = this.root.querySelector('.sheet-compendium-results');
    this.more = this.root.querySelector('.sheet-more-results');
    for (const [element, event] of [
      [this.searchInput, 'input'],
      [this.filter, 'change'],
    ]) {
      element.addEventListener(event, () => {
        this.limit = 40;
        this.explicitEntry = null;
        this.render();
      });
    }
    this.more.addEventListener('click', () => {
      this.limit += 40;
      this.render();
    });
    this.render();
  }

  setAddEnabled(enabled, { npc = false } = {}) {
    this.addEnabled = enabled;
    this.npcAddEnabled = npc;
    for (const button of this.root.querySelectorAll('[data-compendium-add]')) {
      button.disabled = !enabled;
      if (button.dataset.compendiumKind === 'monster') button.hidden = !npc;
    }
  }

  render() {
    const matches = this.catalog.search(this.searchInput.value, { kind: this.filter.value });
    if (this.explicitEntry) {
      const index = matches.findIndex((entry) => entry.id === this.explicitEntry);
      const selected =
        index < 0 ? this.catalog.get(this.explicitEntry) : matches.splice(index, 1)[0];
      matches.unshift(selected);
    }
    const shown = matches.slice(0, this.limit);
    this.count.textContent = `${matches.length} results${shown.length < matches.length ? `; showing ${shown.length}. Narrow the search or show more.` : ''}`;
    const rows = new Map();
    for (const entry of shown) {
      const previous = this.rows.get(entry.id);
      const canAdd = this.catalog.canAdd(entry.id);
      const current =
        previous?.entry === entry && previous.canAdd === canAdd ? previous : this._row(entry);
      if (previous?.row.open) {
        current.populate();
        current.row.open = true;
      }
      rows.set(entry.id, current);
    }
    this.rows = rows;
    this.results.replaceChildren(...[...rows.values()].map((value) => value.row));
    this.more.hidden = shown.length === matches.length;
  }

  _row(entry) {
    const row = document.createElement('details');
    row.className = 'sheet-compendium-entry';
    row.dataset.entryId = entry.id;
    row.draggable = this.catalog.canAdd(entry.id) && ['item', 'spell'].includes(entry.kind);
    const title = document.createElement('summary');
    title.textContent = entry.name;
    title.title = entry.name;
    const content = document.createElement('div');
    content.className = 'sheet-compendium-entry-content';
    const populate = () => {
      if (!content.childNodes.length) content.append(...this._content(entry));
    };
    title.addEventListener('click', populate);
    row.addEventListener('toggle', () => {
      if (row.open) populate();
      else if (this.explicitEntry === entry.id) {
        this.explicitEntry = null;
        this.render();
      }
    });
    row.addEventListener('dragstart', (event) => {
      if (!this.catalog.canAdd(entry.id) || !['item', 'spell'].includes(entry.kind)) {
        event.preventDefault();
        this.onError(new Error('This entry is reference-only or its source is disabled'));
        return;
      }
      if (!event.dataTransfer) {
        this.onError(new Error('Drag data is unavailable. Use the Add button instead.'));
        return;
      }
      event.dataTransfer.setData(
        COMPENDIUM_DRAG_TYPE,
        JSON.stringify({
          version: 2,
          ruleset: this.catalog.ruleset,
          entryId: entry.id,
          sourcePack: entry.sourcePack,
          sourceVersion: entry.sourceVersion,
        })
      );
      event.dataTransfer.setData('text/plain', entry.name);
      event.dataTransfer.effectAllowed = 'copy';
    });
    row.append(title, content);
    return { entry, row, populate, canAdd: this.catalog.canAdd(entry.id) };
  }

  _content(entry) {
    const actions = document.createElement('div');
    actions.className = 'sheet-entry-actions';
    const buttons = [
      ...(this.catalog.canAdd(entry.id)
        ? [[entry.kind === 'monster' ? 'Apply to NPC' : 'Add', () => this.onAdd(entry.id, false)]]
        : []),
    ];
    for (const [label, action] of buttons) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = label;
      button.setAttribute('aria-label', `${label} ${entry.name}`);
      if (label === 'Add' || label === 'Apply to NPC') {
        button.dataset.compendiumAdd = '';
        button.dataset.compendiumKind = entry.kind;
        button.hidden = entry.kind === 'monster' && !this.npcAddEnabled;
        button.disabled = !this.addEnabled;
      }
      button.addEventListener('click', action);
      actions.append(button);
    }
    if (entry.kind === 'item' && entry.equipmentType !== 'gear' && this.catalog.canAdd(entry.id)) {
      const equip = document.createElement('button');
      equip.type = 'button';
      equip.textContent = 'Add & equip';
      equip.setAttribute('aria-label', `Add and equip ${entry.name}`);
      equip.dataset.compendiumAdd = '';
      equip.disabled = !this.addEnabled;
      equip.addEventListener('click', () => this.onAdd(entry.id, true));
      actions.append(equip);
    }
    const summary = document.createElement('p');
    summary.textContent =
      entry.kind === 'spell'
        ? `${entry.level === 0 ? 'Cantrip' : `Level ${entry.level}`} · ${entry.school}; ${entry.castingTime}; ${entry.range}; ${entry.duration}${entry.concentration ? '; concentration' : ''}${entry.ritual ? '; ritual' : ''}. Components: ${entry.components}${entry.material ? ` (${entry.material})` : ''}.`
        : entry.kind === 'item'
          ? `${entry.category}${entry.cost ? `; ${entry.cost}` : ''}${Number.isFinite(entry.weight) ? `; ${entry.weight} lb` : '; weight not listed'}.`
          : entry.category || KIND_LABELS[entry.kind];
    const coverage = document.createElement('p');
    coverage.className = 'sheet-reference';
    coverage.textContent = automationLabel(entry);
    const paragraphs = [...entry.description, ...(entry.automationNotes || [])].map((text) => {
      const paragraph = document.createElement('p');
      paragraph.className = 'sheet-reference-text';
      paragraph.textContent = text;
      return paragraph;
    });
    if (entry.armor) {
      const armor = document.createElement('p');
      const value = entry.armor.base;
      const rules = [
        entry.equipmentType === 'shield'
          ? `+${value} AC while equipped`
          : `AC ${value}; ${entry.armor.dexterity ? 'add Dexterity modifier' : 'no Dexterity modifier'}`,
      ];
      if (entry.armor.dexterity && Number.isFinite(entry.armor.maxDexterity)) {
        rules.push(`Dexterity bonus capped at +${entry.armor.maxDexterity}`);
      }
      if (entry.armor.strengthMinimum > 0) {
        rules.push(`Strength ${entry.armor.strengthMinimum} to avoid the armor speed penalty`);
      }
      if (entry.armor.stealthDisadvantage) rules.push('Disadvantage on Stealth checks');
      armor.textContent = `${rules.join('; ')}.`;
      paragraphs.unshift(armor);
    }
    if (entry.weapon) {
      const weapon = document.createElement('p');
      weapon.textContent = `${entry.weapon.damage} ${entry.weapon.damageType}; ${entry.weapon.properties.join(', ')}${entry.weapon.versatile ? `; versatile ${entry.weapon.versatile}` : ''}.`;
      paragraphs.unshift(weapon);
    }
    const source = this.catalog.packs.find(
      (pack) => pack.id === entry.sourcePack && pack.version === entry.sourceVersion
    );
    if (source) {
      const citation = document.createElement('p');
      citation.textContent = `Source: ${source.name} / ${source.version}${source.enabled ? '' : ' (disabled for new additions)'}`;
      paragraphs.push(citation);
    }
    return [summary, coverage, actions, ...paragraphs];
  }

  show(id) {
    this.catalog.get(id);
    this.explicitEntry = id;
    this.render();
    const current = this.rows.get(id);
    current.populate();
    current.row.open = true;
    current.row.querySelector('summary').focus();
  }
}
