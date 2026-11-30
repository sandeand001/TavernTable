import CompendiumPanel, { readCompendiumDrag } from '../../../src/ui/components/CompendiumPanel.js';
import { CompendiumCatalog } from '../../../src/entities/characters/CompendiumCatalog.js';
import snapshot from '../../../assets/data/srd2014.json';

afterEach(() => document.body.replaceChildren());

test.each([
  {
    name: 'Chain Mail',
    query: 'chain mail',
    rules: ['AC 16', 'no Dexterity modifier', 'Strength 13', 'Disadvantage on Stealth'],
  },
  { name: 'Shield', query: 'shield', rules: ['+2 AC'] },
  { name: 'Chain Mail +1', query: 'chain mail +1', rules: ['AC 17'] },
])(
  'expanding $name shows its armor mechanics without a Details button',
  ({ name, query, rules }) => {
    const panel = new CompendiumPanel({
      catalog: new CompendiumCatalog({ ...snapshot, ruleset: '2014' }),
      onAdd: jest.fn(),
      onError: jest.fn(),
    });
    document.body.append(panel.root);
    const search = panel.root.querySelector('[aria-label="Search compendium"]');
    search.value = query;
    search.dispatchEvent(new Event('input', { bubbles: true }));
    expect(
      [...panel.root.querySelectorAll('.sheet-compendium-entry > summary')].map(
        (node) => node.textContent
      )
    ).toContain(name);
    const row = [...panel.results.children].find(
      (node) => node.querySelector('summary').textContent === name
    );
    expect(row.open).toBe(false);
    expect(row.querySelector('.sheet-compendium-entry-content').textContent).toBe('');
    row.querySelector('summary').click();
    expect(row.open).toBe(true);
    expect(panel.root.querySelector(`[aria-label="Details ${name}"]`)).toBeNull();
    for (const rule of rules) expect(row.textContent).toContain(rule);
  }
);

test('compendium drags reject another ruleset or source pin instead of reinterpreting a matching ID', () => {
  const entry = {
    id: 'spell:shared',
    kind: 'spell',
    name: 'Shared spell',
    description: [],
    sourcePack: 'srd-2024',
    sourceVersion: 'seed.1',
  };
  const revised = new CompendiumCatalog({
    version: 1,
    ruleset: '2024',
    entries: [entry],
    classes: [],
  });
  const classic = new CompendiumCatalog({
    version: 1,
    ruleset: '2014',
    entries: [{ ...entry, sourcePack: 'srd-2014' }],
    classes: [],
  });
  const payload = JSON.stringify({
    version: 2,
    ruleset: '2024',
    entryId: entry.id,
    sourcePack: entry.sourcePack,
    sourceVersion: entry.sourceVersion,
  });
  expect(readCompendiumDrag(payload, revised)).toBe(entry.id);
  expect(() => readCompendiumDrag(payload, classic)).toThrow('ruleset');
  expect(() => readCompendiumDrag(payload.replace('seed.1', 'seed.2'), revised)).toThrow('source');
});

test('expanded reference categories are searchable but do not pretend to apply character effects', () => {
  const catalog = new CompendiumCatalog({
    version: 1,
    ruleset: '2024',
    classes: [],
    entries: [
      {
        id: 'reference:alert',
        kind: 'feat',
        name: 'Alert',
        category: 'Feat',
        description: ['Reference feat rules.'],
        automation: 'reference',
      },
    ],
  });
  const panel = new CompendiumPanel({ catalog, onAdd: jest.fn(), onError: jest.fn() });
  const category = panel.root.querySelector('[aria-label="Compendium category"]');
  category.value = 'feat';
  category.dispatchEvent(new Event('change'));
  const row = panel.root.querySelector('[data-entry-id="reference:alert"]');
  expect(row).not.toBeNull();
  expect(row.draggable).toBe(false);
  expect(row.querySelector('[data-compendium-add]')).toBeNull();
  row.querySelector('summary').click();
  expect(row.textContent).toContain('Reference feat rules.');
});

test('expanded rows remain open when showing more entries, and selecting a title never adds content', () => {
  const onAdd = jest.fn();
  const catalog = new CompendiumCatalog({
    version: 1,
    ruleset: '2014',
    classes: [],
    entries: Array.from({ length: 45 }, (_, index) => ({
      id: `feat:${index}`,
      name: `Feat ${index}`,
      kind: 'feat',
      category: 'Feat',
      description: ['Reference rules.'],
      automation: 'reference',
    })),
  });
  const panel = new CompendiumPanel({ catalog, onAdd, onError: jest.fn() });
  const first = panel.results.firstElementChild;
  first.querySelector('summary').click();
  panel.more.click();
  expect(panel.results.firstElementChild).toBe(first);
  expect(first.open).toBe(true);
  expect(onAdd).not.toHaveBeenCalled();
});

test('explicit sheet navigation expands disabled owned content without granting Add or drag permission', () => {
  const catalog = new CompendiumCatalog({
    version: 1,
    ruleset: '2014',
    classes: [],
    enabledEntryIds: [],
    entries: [
      {
        id: 'item:disabled',
        name: 'Disabled item',
        kind: 'item',
        category: 'Item',
        description: ['Owned reference.'],
        equipmentType: 'gear',
      },
    ],
  });
  const panel = new CompendiumPanel({ catalog, onAdd: jest.fn(), onError: jest.fn() });
  panel.show('item:disabled');
  const row = panel.results.firstElementChild;
  expect(row.open).toBe(true);
  expect(row.textContent).toContain('Owned reference.');
  expect(row.draggable).toBe(false);
  expect(row.querySelector('[data-compendium-add]')).toBeNull();
});

test('sheet navigation preserves the current search and removes an unmatched entry when collapsed', () => {
  const panel = new CompendiumPanel({
    catalog: new CompendiumCatalog({ ...snapshot, ruleset: '2014' }),
    onAdd: jest.fn(),
    onError: jest.fn(),
  });
  const search = panel.root.querySelector('[aria-label="Search compendium"]');
  search.value = 'chain mail';
  search.dispatchEvent(new Event('input', { bubbles: true }));
  expect(panel.results.querySelector('[data-entry-id="item:shield"]')).toBeNull();

  panel.show('item:shield');
  const row = panel.results.querySelector('[data-entry-id="item:shield"]');
  expect(search.value).toBe('chain mail');
  expect(row.open).toBe(true);
  expect(row.textContent).toContain('+2 AC');

  row.open = false;
  row.dispatchEvent(new Event('toggle'));
  expect(search.value).toBe('chain mail');
  expect(panel.results.querySelector('[data-entry-id="item:shield"]')).toBeNull();
  expect(panel.results.firstElementChild.querySelector('summary').textContent).toContain(
    'Chain Mail'
  );
});
