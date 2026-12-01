import { openBiomeGenerationReview } from '../../../src/ui/terrain/BiomeGenerationReview.js';
import { BIOME_GENERATION_FAMILIES } from '../../../src/config/biome/BiomeGenerationFamilies.js';

const review = (options) =>
  openBiomeGenerationReview({
    hearthfoldAssetsAvailable: true,
    interiorPlanningAvailable: true,
    ...options,
  });
const root = () => document.querySelector('[data-biome-generation-review]');
const change = (input, value) => {
  input.value = value;
  input.dispatchEvent(new Event('change', { bubbles: true }));
};
afterEach(() => root()?.querySelector('[data-cancel]').click());

test.each(BIOME_GENERATION_FAMILIES.map((family) => [family.label, family.variants[0].key]))(
  '%s generation preserves the explicitly chosen map dimensions',
  async (_label, biomeKey) => {
    const pending = review({ biomeKey, gridSize: { cols: 31, rows: 22 } });
    expect(root().querySelector('[name="gridCols"]').value).toBe('31');
    change(root().querySelector('[name="gridCols"]'), '18');
    change(root().querySelector('[name="gridRows"]'), '13');
    root().querySelector('form').requestSubmit();
    await expect(pending).resolves.toMatchObject({ gridSize: { cols: 18, rows: 13 } });
  }
);

test.each(['cavern', 'forestConifer', 'desertHot', 'town', 'dungeon'])(
  '%s generation uses Hearthfold without a scenery-source selector',
  async (biomeKey) => {
    const pending = review({ biomeKey });
    expect(root().querySelector('[name="assetPack"]')).toBeNull();
    root().querySelector('form').requestSubmit();
    await expect(pending).resolves.toMatchObject({ biomeKey, assetPack: 'hearthfold' });
  }
);

test('new generation replaces the old scenery choice without changing the saved recipe', async () => {
  const recipe = { version: 1, biomeKey: 'forestConifer', values: { assetPack: 'pure-poly' } };
  const pending = review({ biomeKey: 'forestConifer', generationRecipe: recipe });
  root().querySelector('form').requestSubmit();
  await expect(pending).resolves.toMatchObject({ assetPack: 'hearthfold' });
  expect(recipe.values.assetPack).toBe('pure-poly');
});

test('unavailable Hearthfold scenery is reported rather than replaced with legacy assets', async () => {
  const pending = review({ biomeKey: 'cavern', hearthfoldAssetsAvailable: false });
  expect(root().querySelector('button[type="submit"]').disabled).toBe(true);
  expect(root().querySelector('[data-scenery-availability]').textContent).toContain(
    'Hearthfold scenery unavailable'
  );
  root().querySelector('form').requestSubmit();
  expect(root().isConnected).toBe(true);
  root().querySelector('[data-cancel]').click();
  await expect(pending).resolves.toBeNull();
});

test.each(['castle', 'town'])(
  'native %s automatic layouts are unavailable, while Manual remains usable',
  async (biomeKey) => {
    const pending = review({ biomeKey });
    const mode = root().querySelector('[name="interiorMode"]');
    expect([...mode.options].map((option) => option.value)).toEqual(['automatic', 'manual']);
    expect(mode.querySelector('[value="automatic"]').disabled).toBe(true);
    expect(mode.value).toBe('manual');
    expect(root().textContent).toContain('Automatic building layouts are not ready.');
    root().querySelector('form').requestSubmit();
    await expect(pending).resolves.toMatchObject({ interiorPlanning: { mode: 'manual' } });
  }
);

test('automatic Dungeon planning retains per-floor room counts and connection choices', async () => {
  const pending = review({ biomeKey: 'dungeon' });
  const mode = root().querySelector('[name="interiorMode"]');
  expect(mode.value).toBe('automatic');
  change(root().querySelector('[name="interiorFloorCount"]'), '2');
  const counts = root().querySelectorAll('[name="interiorRoomCount"]');
  counts[0].value = '4';
  counts[1].value = '3';
  change(root().querySelector('[name="interiorConnector"]'), 'rope');
  root().querySelector('form').requestSubmit();
  await expect(pending).resolves.toMatchObject({
    interiorPlanning: {
      mode: 'automatic',
      connectorKind: 'rope',
      floors: [
        { roomCount: 4, elevationFeet: 0 },
        { roomCount: 3, elevationFeet: 10 },
      ],
    },
  });
});

test('Manual hides room counts and retains separate floor sizes', async () => {
  const pending = review({ biomeKey: 'cavern' });
  change(root().querySelector('[name="interiorMode"]'), 'manual');
  change(root().querySelector('[name="interiorFloorCount"]'), '2');
  const custom = root().querySelector('[name="customFloorSizes"]');
  custom.checked = true;
  custom.dispatchEvent(new Event('change', { bubbles: true }));
  const widths = root().querySelectorAll('[name="interiorFloorCols"]');
  const heights = root().querySelectorAll('[name="interiorFloorRows"]');
  widths[0].value = '10';
  heights[0].value = '8';
  widths[1].value = '6';
  heights[1].value = '5';
  expect(root().querySelector('[name="interiorRoomCount"]')).toBeNull();
  root().querySelector('form').requestSubmit();
  await expect(pending).resolves.toMatchObject({
    gridSize: { cols: 10, rows: 8 },
    interiorPlanning: {
      mode: 'manual',
      floors: [{ gridSize: { cols: 10, rows: 8 } }, { gridSize: { cols: 6, rows: 5 } }],
    },
  });
});

test('switching between Automatic and Manual retains the chosen chamber count', () => {
  review({ biomeKey: 'cavern' });
  change(root().querySelector('[name="interiorRoomCount"]'), '4');
  change(root().querySelector('[name="interiorMode"]'), 'manual');
  expect(root().querySelector('[name="interiorRoomCount"]')).toBeNull();
  change(root().querySelector('[name="interiorMode"]'), 'automatic');
  expect(root().querySelector('[name="interiorRoomCount"]').value).toBe('4');
});

test('room capacity errors stay visible and block generation', async () => {
  const pending = review({ biomeKey: 'dungeon', gridSize: { cols: 12, rows: 12 } });
  const count = root().querySelector('[name="interiorRoomCount"]');
  change(count, '16');
  expect(count.checkValidity()).toBe(false);
  expect(count.validationMessage).toContain('up to 6 rooms');
  root().querySelector('[data-cancel]').click();
  await expect(pending).resolves.toBeNull();
});

test('canceling a review leaves no generation options or modal behind', async () => {
  const pending = review({ biomeKey: 'grassland' });
  root().querySelector('[data-cancel]').click();
  await expect(pending).resolves.toBeNull();
  expect(root()).toBeNull();
});
